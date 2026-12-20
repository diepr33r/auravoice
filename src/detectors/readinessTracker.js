/**
 * Per-signal Readiness Tracker.
 *
 * Strictly enforces the rule:
 *   "Any signal that is not READY (stable + fresh + enabled in current posture mode)
 *    is EXCLUDED from Comfort Pace calculations and shown explicitly as waiting — never faked."
 */

export const SIGNAL_STATUS = Object.freeze({
  READY: 'READY',
  WARMING_UP: 'WARMING_UP',
  STALE: 'STALE',
  FACE_ONLY_MODE: 'FACE_ONLY_MODE',
  NO_FACE: 'NO_FACE',
});

export class ReadinessTracker {
  constructor(options = {}) {
    this.metricsMode = options.metricsMode || 'face'; // 'face' | 'all' | 'mock' | 'replay'
    this.fastStaleMs = options.fastStaleMs || 4000;
    this.slowStaleMs = options.slowStaleMs || 18000;
    this.reset();
  }

  setMetricsMode(metricsMode) {
    this.metricsMode = metricsMode || 'face';
  }

  reset() {
    this._validationOk = false;
    this._validationCodeName = 'WAITING';
    this._lastValidationMs = 0;

    this._lastEarReadyMs = 0;
    this._lastExprReadyMs = 0;
    this._lastBreathingRateReadyMs = 0;
    this._lastBreathingTraceReadyMs = 0;
    this._lastPulseReadyMs = 0;
    this._lastHrvReadyMs = 0;

    this._latest = {
      ear: null,
      expressions: null,
      breathingRate: null,
      breathingTrace: null,
      pulseRate: null,
      hrv: null,
    };
  }

  resetVitals() {
    this._lastBreathingRateReadyMs = 0;
    this._lastBreathingTraceReadyMs = 0;
    this._lastPulseReadyMs = 0;
    this._lastHrvReadyMs = 0;
    this._latest.breathingRate = null;
    this._latest.breathingTrace = null;
    this._latest.pulseRate = null;
    this._latest.hrv = null;
  }

  updateValidation({ ok, codeName, timestampMs }) {
    this._validationOk = Boolean(ok);
    this._validationCodeName = codeName || (ok ? 'kOk' : 'WAITING');
    this._lastValidationMs = timestampMs || Date.now();
  }

  /**
   * Ingest a normalized signal frame and compute fresh readiness states.
   *
   * @param {object} frame
   * @returns {object} Per-signal readiness summary
   */
  updateFrame(frame) {
    const now = frame.timestampMs || Date.now();

    if (frame.landmarksStable && typeof frame.ear === 'number' && Number.isFinite(frame.ear)) {
      this._lastEarReadyMs = now;
      this._latest.ear = frame.ear;
    }

    if (frame.expressions?.stable && frame.expressions?.scores) {
      this._lastExprReadyMs = now;
      this._latest.expressions = frame.expressions;
    }

    if (this._vitalsEnabled()) {
      if (
        frame.breathingRate?.stable &&
        Number.isFinite(frame.breathingRate.value) &&
        frame.breathingRate.value > 0
      ) {
        this._lastBreathingRateReadyMs = now;
        this._latest.breathingRate = frame.breathingRate;
      }
      if (
        frame.breathingTrace?.stable &&
        Number.isFinite(frame.breathingTrace.value)
      ) {
        this._lastBreathingTraceReadyMs = now;
        this._latest.breathingTrace = frame.breathingTrace;
      }
      if (
        frame.pulseRate?.stable &&
        Number.isFinite(frame.pulseRate.value) &&
        frame.pulseRate.value > 0
      ) {
        this._lastPulseReadyMs = now;
        this._latest.pulseRate = frame.pulseRate;
      }
      if (
        frame.hrv?.stable &&
        Number.isFinite(frame.hrv.rmssd) &&
        frame.hrv.rmssd > 0
      ) {
        this._lastHrvReadyMs = now;
        this._latest.hrv = frame.hrv;
      }
    }

    return this.getSnapshot(now);
  }

  _vitalsEnabled() {
    return this.metricsMode === 'all';
  }

  getSnapshot(nowMs = Date.now()) {
    const faceBlockedCodes = new Set(['kNoFaceFound', 'kMultipleFacesFound', 'kTooDark']);
    const validationFaceBlocked = !this._validationOk && faceBlockedCodes.has(this._validationCodeName);
    const validationChestBlocked = !this._validationOk && this._validationCodeName === 'kChestNotVisible';

    const earStale = this._lastEarReadyMs > 0 && nowMs - this._lastEarReadyMs > this.fastStaleMs;
    const noFace = validationFaceBlocked || earStale;

    const earStatus =
      !validationFaceBlocked && this._lastEarReadyMs > 0 && nowMs - this._lastEarReadyMs <= this.fastStaleMs
        ? SIGNAL_STATUS.READY
        : noFace
          ? SIGNAL_STATUS.NO_FACE
          : SIGNAL_STATUS.WARMING_UP;

    const exprStatus =
      !validationFaceBlocked && this._lastExprReadyMs > 0 && nowMs - this._lastExprReadyMs <= this.fastStaleMs
        ? SIGNAL_STATUS.READY
        : noFace
          ? SIGNAL_STATUS.NO_FACE
          : SIGNAL_STATUS.WARMING_UP;

    let breathingStatus = SIGNAL_STATUS.FACE_ONLY_MODE;
    let breathingRateReady = false;
    let breathingTraceReady = false;
    let pulseStatus = SIGNAL_STATUS.FACE_ONLY_MODE;
    let hrvStatus = SIGNAL_STATUS.FACE_ONLY_MODE;

    const slowStatusFor = (lastMs, vitalsAllowed) => {
      if (vitalsAllowed && lastMs > 0 && nowMs - lastMs <= this.slowStaleMs) {
        return SIGNAL_STATUS.READY;
      }
      if (validationFaceBlocked || noFace) {
        return SIGNAL_STATUS.NO_FACE;
      }
      if (vitalsAllowed && lastMs > 0 && nowMs - lastMs > this.slowStaleMs) {
        return SIGNAL_STATUS.STALE;
      }
      return SIGNAL_STATUS.WARMING_UP;
    };

    if (this._vitalsEnabled()) {
      const vitalsAllowed = !validationFaceBlocked && !validationChestBlocked;
      breathingRateReady =
        vitalsAllowed && this._lastBreathingRateReadyMs > 0 && nowMs - this._lastBreathingRateReadyMs <= this.slowStaleMs;
      breathingTraceReady =
        vitalsAllowed && this._lastBreathingTraceReadyMs > 0 && nowMs - this._lastBreathingTraceReadyMs <= this.slowStaleMs;
      const breathingLastMs = Math.max(this._lastBreathingRateReadyMs, this._lastBreathingTraceReadyMs);
      breathingStatus =
        breathingRateReady || breathingTraceReady
          ? SIGNAL_STATUS.READY
          : validationFaceBlocked || noFace
            ? SIGNAL_STATUS.NO_FACE
            : vitalsAllowed && breathingLastMs > 0 && nowMs - breathingLastMs > this.slowStaleMs
              ? SIGNAL_STATUS.STALE
              : SIGNAL_STATUS.WARMING_UP;

      pulseStatus = slowStatusFor(this._lastPulseReadyMs, vitalsAllowed);
      hrvStatus = slowStatusFor(this._lastHrvReadyMs, vitalsAllowed);
    }

    const pulseReady = pulseStatus === SIGNAL_STATUS.READY;
    const hrvReady = hrvStatus === SIGNAL_STATUS.READY;

    return {
      metricsMode: this.metricsMode,
      ear: {
        status: earStatus,
        ready: earStatus === SIGNAL_STATUS.READY,
        value: earStatus === SIGNAL_STATUS.READY ? this._latest.ear : null,
      },
      expressions: {
        status: exprStatus,
        ready: exprStatus === SIGNAL_STATUS.READY,
      },
      breathing: {
        status: breathingStatus,
        ready: breathingStatus === SIGNAL_STATUS.READY,
        rateReady: breathingRateReady,
        traceReady: breathingTraceReady,
        rate: breathingRateReady ? this._latest.breathingRate?.value ?? null : null,
        confidence: breathingRateReady ? this._latest.breathingRate?.confidence ?? null : null,
      },
      pulse: {
        status: pulseStatus,
        ready: pulseReady,
        value: pulseReady ? this._latest.pulseRate?.value ?? null : null,
        confidence: pulseReady ? this._latest.pulseRate?.confidence ?? null : null,
      },
      hrv: {
        status: hrvStatus,
        ready: hrvReady,
        rmssd: hrvReady ? this._latest.hrv?.rmssd ?? null : null,
        confidence: hrvReady ? this._latest.hrv?.confidence ?? null : null,
      },
    };
  }
}
