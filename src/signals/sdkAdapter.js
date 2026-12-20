import EventEmitter from 'node:events';
import {
  SmartSpectraSDK,
  CameraSelection,
  ProcessingStatus,
  ValidationCode,
  SmartSpectraErrorCode,
  SmartSpectraLogLevel,
  faceMetrics,
  breathingMetrics,
  cardioMetrics,
} from '@smartspectra/node-sdk';
import { decodeMetrics, presage } from '@smartspectra/node-sdk/messages';
import { computeEyeOpenness } from '../detectors/eyeOpenness.js';

const ExpressionType = presage.smartspectra.ExpressionType;

function invertEnum(obj) {
  const map = new Map();
  for (const [k, v] of Object.entries(obj)) {
    if (typeof v === 'number') map.set(v, k);
  }
  return map;
}

const PROCESSING_STATUS_NAMES = invertEnum(ProcessingStatus);
const VALIDATION_CODE_NAMES = invertEnum(ValidationCode);
const ERROR_CODE_NAMES = invertEnum(SmartSpectraErrorCode);
const EXPRESSION_TYPE_NAMES = invertEnum(ExpressionType);

function toNum(val) {
  if (val == null) return null;
  if (typeof val === 'number') return val;
  if (typeof val === 'object' && typeof val.toNumber === 'function') return val.toNumber();
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

/**
 * Resolve metric bundles. Never requests the 5 Unavailable breathing metrics
 * (BREATHING_AMPLITUDE, APNEA, RESPIRATORY_LINE_LENGTH, BASELINE, INHALE_EXHALE_RATIO).
 *
 * - 'face': Relaxed Posture mode (bypasses kChestNotVisible so users in any posture can communicate).
 * - 'all': Full Vitals mode (face + breathing + cardio; requires upper chest visibility).
 */
export function resolveMetricBundle(metricsMode = 'face') {
  if (metricsMode === 'all') {
    return [...faceMetrics, ...breathingMetrics, ...cardioMetrics];
  }
  return [...faceMetrics];
}

export class SmartSpectraAdapter extends EventEmitter {
  /**
   * @param {Object} options
   * @param {string} options.apiKey
   * @param {'face' | 'all'} [options.metricsMode='face']
   * @param {string | null} [options.cameraId=null]
   */
  constructor(options = {}) {
    super();
    this.apiKey = (options.apiKey || '').trim();
    this.metricsMode = options.metricsMode === 'all' ? 'all' : 'face';
    this.cameraId = options.cameraId || null;

    this._sdk = null;
    this._running = false;
    this._stopping = false;
    this._retryCount = 0;
    this._retryTimer = null;
    this._consecutiveStableFrames = 0;
    this._latestSdkBlink = false;
    this._latestSdkTalk = false;
  }

  static listCameras() {
    try {
      return SmartSpectraSDK.availableCameras();
    } catch {
      return [];
    }
  }

  static get sdkVersion() {
    return SmartSpectraSDK.version;
  }

  get isRunning() {
    return this._running;
  }

  start() {
    if (this._running) return;
    if (!this.apiKey || this.apiKey === 'your_api_key_here') {
      const err = new Error('Missing valid SMARTSPECTRA_API_KEY in .env.');
      err.code = 'MISSING_API_KEY';
      throw err;
    }

    this._stopping = false;
    this._retryCount = 0;
    this._consecutiveStableFrames = 0;

    // Privacy guarantee: enableTelemetry is strictly locked to false.
    const sdk = new SmartSpectraSDK({
      apiKey: this.apiKey,
      requestedMetrics: resolveMetricBundle(this.metricsMode),
      enableTelemetry: false,
      logLevel: SmartSpectraLogLevel.kWarning,
    });

    this._sdk = sdk;

    sdk.on('processingStatus', (status) => {
      const statusName = PROCESSING_STATUS_NAMES.get(status) || `STATUS_${status}`;
      const cameraActive =
        status === ProcessingStatus.kStarting || status === ProcessingStatus.kRunning;
      this.emit('status', {
        source: 'live',
        status,
        statusName,
        cameraActive,
        metricsMode: this.metricsMode,
      });
    });

    sdk.on('validationStatus', (code, timestampUs, hint) => {
      const codeName = VALIDATION_CODE_NAMES.get(code) || `CODE_${code}`;
      this.emit('validation', {
        source: 'live',
        code,
        codeName,
        hint: hint || '',
        ok: code === ValidationCode.kOk,
        timestampMs: (toNum(timestampUs) || Date.now() * 1000) / 1000,
      });
    });

    sdk.on('error', (code, message, retryable) => {
      const codeName = ERROR_CODE_NAMES.get(code) || `ERR_${code}`;
      this.emit('error_event', {
        source: 'live',
        code,
        codeName,
        message: message || '',
        retryable: Boolean(retryable),
      });

      // Automatically recover from transient startup camera timestamp gaps.
      if (retryable && !this._stopping && this._retryCount < 3) {
        this._retryCount += 1;
        if (this._retryTimer) {
          clearTimeout(this._retryTimer);
          this._retryTimer = null;
        }
        this._retryTimer = setTimeout(() => {
          this._retryTimer = null;
          if (this._stopping || !this._sdk) return;
          try {
            this._sdk.reset();
            this._sdk.start();
          } catch (err) {
            this.emit('error_event', {
              source: 'live',
              code: err.code ?? -1,
              codeName: 'RECOVERY_FAILED',
              message: err.message,
              retryable: false,
            });
          }
        }, 500);
      }
    });

    sdk.on('metrics', (buf, timestampUs) => {
      let decoded;
      try {
        decoded = decodeMetrics(buf);
      } catch {
        return;
      }

      const packetTsMs = (toNum(timestampUs) || Date.now() * 1000) / 1000;

      // Only attach fresh samples that actually arrived in THIS metrics packet
      // (never re-emit stale cached vitals so ReadinessTracker.slowStaleMs works accurately).
      let packetExpressions = null;
      let packetBreathingRate = null;
      let packetBreathingTrace = null;
      let packetPulseRate = null;
      let packetHrv = null;

      if (decoded.face) {
        const blinks = decoded.face.blinking || [];
        if (blinks.length > 0) {
          this._latestSdkBlink = Boolean(blinks[blinks.length - 1].detected);
        }

        const talks = decoded.face.talking || [];
        if (talks.length > 0) {
          this._latestSdkTalk = Boolean(talks[talks.length - 1].detected);
        }

        const exprs = decoded.face.expression || [];
        if (exprs.length > 0) {
          const latestExpr = exprs[exprs.length - 1];
          const scores = {};
          for (const s of latestExpr.scores || []) {
            const name = EXPRESSION_TYPE_NAMES.get(s.type ?? 0) || `TYPE_${s.type}`;
            scores[name] = Number(s.confidence ?? 0);
          }
          packetExpressions = {
            stable: Boolean(latestExpr.stable),
            scores,
          };
        }
      }

      if (decoded.breathing) {
        const rates = decoded.breathing.rate || [];
        if (rates.length > 0) {
          const latest = rates[rates.length - 1];
          packetBreathingRate = {
            value: latest.value ?? null,
            confidence: latest.confidence ?? 0,
            stable: Boolean(latest.stable),
          };
        }
        const traces = decoded.breathing.upperTrace || [];
        if (traces.length > 0) {
          const latest = traces[traces.length - 1];
          packetBreathingTrace = {
            value: latest.value ?? null,
            stable: Boolean(latest.stable),
          };
        }
      }

      if (decoded.cardio) {
        const pulses = decoded.cardio.pulseRate || [];
        if (pulses.length > 0) {
          const latest = pulses[pulses.length - 1];
          packetPulseRate = {
            value: latest.value ?? null,
            confidence: latest.confidence ?? 0,
            stable: Boolean(latest.stable),
          };
        }
        const hrvs = decoded.cardio.hrv || [];
        if (hrvs.length > 0) {
          const latest = hrvs[hrvs.length - 1];
          packetHrv = {
            rmssd: latest.rmssd ?? null,
            sdnn: latest.sdnn ?? null,
            confidence: latest.confidence ?? 0,
            stable: Boolean(latest.stable),
          };
        }
      }

      const landmarkList = decoded.face?.landmarks || [];
      if (landmarkList.length > 0) {
        for (let i = 0; i < landmarkList.length; i += 1) {
          const lm = landmarkList[i];
          const pts = lm.value || [];
          const openness = computeEyeOpenness(pts);
          const tsMs = lm.timestamp ? toNum(lm.timestamp) / 1000 : packetTsMs;
          const isLastInPacket = i === landmarkList.length - 1;

          // Reset transient recovery counter after 90 consecutive stable frames (~3s)
          // so long 45-minute sessions never exhaust retry headroom on isolated timestamp gaps.
          if (lm.stable && openness.valid) {
            this._consecutiveStableFrames += 1;
            if (this._consecutiveStableFrames >= 90 && this._retryCount > 0) {
              this._retryCount = 0;
            }
          } else {
            this._consecutiveStableFrames = 0;
          }

          this.emit('frame', {
            source: 'live',
            timestampMs: tsMs,
            ear: openness.ear,
            leftEar: openness.leftEar,
            rightEar: openness.rightEar,
            landmarksCount: pts.length,
            landmarksStable: Boolean(lm.stable),
            sdkBlinking: this._latestSdkBlink,
            sdkTalking: this._latestSdkTalk,
            expressions: isLastInPacket ? packetExpressions : null,
            breathingRate: isLastInPacket ? packetBreathingRate : null,
            breathingTrace: isLastInPacket ? packetBreathingTrace : null,
            pulseRate: isLastInPacket ? packetPulseRate : null,
            hrv: isLastInPacket ? packetHrv : null,
          });
        }
      } else if (
        packetExpressions ||
        packetBreathingRate ||
        packetBreathingTrace ||
        packetPulseRate ||
        packetHrv
      ) {
        // Emit vitals/expression-only packets without fabricating EAR landmarks
        this.emit('frame', {
          source: 'live',
          timestampMs: packetTsMs,
          ear: null,
          leftEar: null,
          rightEar: null,
          landmarksCount: 0,
          landmarksStable: false,
          sdkBlinking: this._latestSdkBlink,
          sdkTalking: this._latestSdkTalk,
          expressions: packetExpressions,
          breathingRate: packetBreathingRate,
          breathingTrace: packetBreathingTrace,
          pulseRate: packetPulseRate,
          hrv: packetHrv,
        });
      }
    });

    // Windows-safe camera selection: never use .front or .back.
    const selection = this.cameraId
      ? CameraSelection.byId(this.cameraId)
      : CameraSelection.default;

    sdk.useCamera(selection);
    sdk.start();
    this._running = true;
  }

  async stop() {
    if (this._retryTimer) {
      clearTimeout(this._retryTimer);
      this._retryTimer = null;
    }
    if (!this._sdk) {
      this._running = false;
      return;
    }

    this._stopping = true;
    const sdk = this._sdk;
    this._sdk = null;
    this._running = false;

    try {
      await sdk.stopAsync();
    } catch {
      // Ignore stop errors during teardown.
    }
    try {
      if (typeof sdk.removeAllListeners === 'function') {
        sdk.removeAllListeners();
      }
    } catch {
      // Ignore listener teardown errors.
    }
    try {
      await sdk.destroy();
    } catch {
      // Ignore destroy errors during teardown.
    }

    this.emit('status', {
      source: 'live',
      status: ProcessingStatus.kIdle,
      statusName: 'kIdle',
      cameraActive: false,
      metricsMode: this.metricsMode,
    });
  }
}
