import EventEmitter from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { computeEyeOpenness } from '../detectors/eyeOpenness.js';

/**
 * Discover available JSONL recordings from spike/recordings and data/recordings.
 *
 * @param {string[]} searchDirs
 * @returns {Array<{ name: string, path: string, sizeBytes: number, mtimeMs: number }>}
 */
export function listRecordings(searchDirs = []) {
  const results = [];
  for (const dir of searchDirs) {
    if (!dir || !fs.existsSync(dir)) continue;
    for (const entry of fs.readdirSync(dir)) {
      if (!entry.endsWith('.jsonl')) continue;
      const fullPath = path.join(dir, entry);
      const stat = fs.statSync(fullPath);
      if (stat.isFile() && stat.size > 0) {
        results.push({
          name: entry,
          path: fullPath,
          sizeBytes: stat.size,
          mtimeMs: stat.mtimeMs,
        });
      }
    }
  }
  return results.sort((a, b) => b.mtimeMs - a.mtimeMs);
}

/**
 * Load normalized EAR signal frames from either:
 *   - Phase 0 spike/log-signals.mjs JSONL recordings (raw 478-point face landmarks), or
 *   - AuraVoice SignalRecorder JSONL recordings (pre-computed EAR frames).
 *
 * @param {string} filePath
 * @returns {Promise<Array<object>>}
 */
export async function loadRecordingFrames(filePath) {
  const frames = [];
  const rl = readline.createInterface({
    input: fs.createReadStream(filePath, { encoding: 'utf8' }),
    crlfDelay: Infinity,
  });

  let latestSdkBlink = false;
  let latestSdkTalk = false;

  for await (const line of rl) {
    if (!line.trim()) continue;
    let rec;
    try {
      rec = JSON.parse(line);
    } catch {
      continue;
    }

    if (rec.type === 'signal_frame' && typeof rec.ear === 'number') {
      frames.push({
        source: 'replay',
        timestampMs: rec.timestampMs,
        ear: rec.ear,
        leftEar: rec.leftEar ?? rec.ear,
        rightEar: rec.rightEar ?? rec.ear,
        landmarksCount: rec.landmarksCount ?? 478,
        landmarksStable: Boolean(rec.landmarksStable ?? true),
        sdkBlinking: Boolean(rec.sdkBlinking),
        sdkTalking: Boolean(rec.sdkTalking),
        expressions: rec.expressions ?? null,
        breathingTrace: rec.breathingTrace ?? null,
        breathingRate: rec.breathingRate ?? null,
        pulseRate: rec.pulseRate ?? null,
        hrv: rec.hrv ?? null,
        metricsMode: rec.metricsMode ?? null,
      });
      continue;
    }

    if (rec.type !== 'metrics') continue;

    // Only attach fresh samples that actually arrived in THIS metrics packet
    // (never cache/duplicate vitals across subsequent 30 Hz frames, matching SmartSpectraAdapter).
    let packetExpressions = null;
    let packetBreathingTrace = null;
    let packetBreathingRate = null;
    let packetPulseRate = null;
    let packetHrv = null;
    let packetMetricTsMs = null;

    const recordMetricTs = (rawTs) => {
      if (typeof rawTs === 'number' && rawTs > 0) {
        const ms = rawTs / 1000;
        if (packetMetricTsMs === null || ms > packetMetricTsMs) packetMetricTsMs = ms;
      }
    };

    if (rec.breathing) {
      if (Array.isArray(rec.breathing.upperTrace) && rec.breathing.upperTrace.length > 0) {
        const t = rec.breathing.upperTrace[rec.breathing.upperTrace.length - 1];
        recordMetricTs(t.timestamp);
        packetBreathingTrace = {
          value: Number(t.value ?? 0),
          stable: Boolean(t.stable),
        };
      }
      if (Array.isArray(rec.breathing.rate) && rec.breathing.rate.length > 0) {
        const r = rec.breathing.rate[rec.breathing.rate.length - 1];
        recordMetricTs(r.timestamp);
        packetBreathingRate = {
          value: Number(r.value ?? 0),
          stable: Boolean(r.stable),
          confidence: Number(r.confidence ?? 0),
        };
      }
    }

    if (rec.cardio) {
      if (Array.isArray(rec.cardio.pulseRate) && rec.cardio.pulseRate.length > 0) {
        const p = rec.cardio.pulseRate[rec.cardio.pulseRate.length - 1];
        recordMetricTs(p.timestamp);
        packetPulseRate = {
          value: Number(p.value ?? 0),
          stable: Boolean(p.stable),
          confidence: Number(p.confidence ?? 0),
        };
      }
      if (Array.isArray(rec.cardio.hrv) && rec.cardio.hrv.length > 0) {
        const h = rec.cardio.hrv[rec.cardio.hrv.length - 1];
        recordMetricTs(h.timestamp);
        packetHrv = {
          rmssd: Number(h.rmssd ?? h.value ?? 0),
          stable: Boolean(h.stable),
          confidence: Number(h.confidence ?? 0),
        };
      }
    }

    if (rec.face) {
      if (Array.isArray(rec.face.blinking) && rec.face.blinking.length > 0) {
        latestSdkBlink = Boolean(rec.face.blinking[rec.face.blinking.length - 1].detected);
      }
      if (Array.isArray(rec.face.talking) && rec.face.talking.length > 0) {
        latestSdkTalk = Boolean(rec.face.talking[rec.face.talking.length - 1].detected);
      }
      if (Array.isArray(rec.face.expression) && rec.face.expression.length > 0) {
        const ex = rec.face.expression[rec.face.expression.length - 1];
        recordMetricTs(ex.timestamp);
        const scores = {};
        for (const s of ex.scores || []) {
          scores[s.name || `TYPE_${s.type}`] = Number(s.confidence ?? 0);
        }
        packetExpressions = { stable: Boolean(ex.stable), scores };
      }
    }

    const validLandmarks = [];
    if (Array.isArray(rec.face?.landmarks)) {
      for (const lm of rec.face.landmarks) {
        const pts = lm.value || [];
        const openness = computeEyeOpenness(pts);
        if (!openness.valid) continue;
        const tsMs =
          typeof lm.timestamp === 'number' && lm.timestamp > 0
            ? lm.timestamp / 1000
            : rec.wallTimeMs;
        validLandmarks.push({ lm, pts, openness, tsMs });
      }
    }

    if (validLandmarks.length > 0) {
      for (let i = 0; i < validLandmarks.length; i += 1) {
        const { lm, pts, openness, tsMs } = validLandmarks[i];
        const isLastInPacket = i === validLandmarks.length - 1;
        frames.push({
          source: 'replay',
          timestampMs: tsMs,
          ear: openness.ear,
          leftEar: openness.leftEar,
          rightEar: openness.rightEar,
          landmarksCount: pts.length,
          landmarksStable: Boolean(lm.stable),
          sdkBlinking: latestSdkBlink,
          sdkTalking: latestSdkTalk,
          expressions: isLastInPacket ? packetExpressions : null,
          breathingTrace: isLastInPacket ? packetBreathingTrace : null,
          breathingRate: isLastInPacket ? packetBreathingRate : null,
          pulseRate: isLastInPacket ? packetPulseRate : null,
          hrv: isLastInPacket ? packetHrv : null,
        });
      }
    } else if (
      packetExpressions ||
      packetBreathingTrace ||
      packetBreathingRate ||
      packetPulseRate ||
      packetHrv
    ) {
      const tsMs = packetMetricTsMs ?? rec.wallTimeMs;
      if (typeof tsMs === 'number' && Number.isFinite(tsMs)) {
        frames.push({
          source: 'replay',
          timestampMs: tsMs,
          ear: null,
          leftEar: null,
          rightEar: null,
          landmarksCount: 0,
          landmarksStable: false,
          sdkBlinking: latestSdkBlink,
          sdkTalking: latestSdkTalk,
          expressions: packetExpressions,
          breathingTrace: packetBreathingTrace,
          breathingRate: packetBreathingRate,
          pulseRate: packetPulseRate,
          hrv: packetHrv,
        });
      }
    }
  }

  frames.sort((a, b) => a.timestampMs - b.timestampMs);
  return frames;
}

/**
 * Replays recorded numeric JSONL signals in real time through the same
 * EventEmitter interface as SmartSpectraAdapter and MockSignalSource.
 */
export class SignalReplayer extends EventEmitter {
  constructor(filePath, options = {}) {
    super();
    this.filePath = filePath;
    this.speed = Math.max(0.25, Number(options.speed) || 1.0);
    this.loop = Boolean(options.loop);

    this._frames = [];
    this._index = 0;
    this._timer = null;
    this._running = false;
    this._baseOriginMs = 0;
    this._wallStartMs = 0;
  }

  get isRunning() {
    return this._running;
  }

  async start() {
    if (this._running) return;
    this._frames = await loadRecordingFrames(this.filePath);
    if (this._frames.length === 0) {
      throw new Error(`No valid EAR/landmark frames found in ${path.basename(this.filePath)}`);
    }

    this._running = true;
    this._index = 0;
    this._baseOriginMs = this._frames[0].timestampMs;
    this._wallStartMs = Date.now();
    this.hasVitals = this._frames.some(
      (f) => f.breathingTrace || f.breathingRate || f.pulseRate || f.hrv
    );
    this.metricsMode = this.hasVitals ? 'all' : 'face';

    this.emit('status', {
      source: 'replay',
      status: 3,
      statusName: 'kRunning',
      cameraActive: false,
      metricsMode: this.metricsMode,
      fileName: path.basename(this.filePath),
      totalFrames: this._frames.length,
    });

    this.emit('validation', {
      source: 'replay',
      code: 0,
      codeName: 'kOk',
      hint: `Replaying ${path.basename(this.filePath)} (${this._frames.length} frames)`,
      ok: true,
      timestampMs: Date.now(),
    });

    this._scheduleNext();
  }

  _scheduleNext() {
    if (!this._running) return;
    if (this._index >= this._frames.length) {
      if (this.loop) {
        this._index = 0;
        this._wallStartMs = Date.now();
      } else {
        this.emit('replay_ended', { fileName: path.basename(this.filePath) });
        void this.stop();
        return;
      }
    }

    const frame = this._frames[this._index];
    const nextOffsetMs = Math.max(0, (frame.timestampMs - this._baseOriginMs) / this.speed);
    const delayMs = Math.max(0, Math.min(250, this._wallStartMs + nextOffsetMs - Date.now()));

    this._timer = setTimeout(() => {
      if (!this._running) return;
      const relMs = frame.timestampMs - this._baseOriginMs;
      this.emit('frame', {
        ...frame,
        timestampMs: this._wallStartMs + relMs,
        replayProgress: (this._index + 1) / this._frames.length,
        replayIndex: this._index + 1,
        replayTotal: this._frames.length,
      });
      this._index += 1;
      this._scheduleNext();
    }, delayMs);
  }

  async stop() {
    if (this._timer) {
      clearTimeout(this._timer);
      this._timer = null;
    }
    this._running = false;
    this.emit('status', {
      source: 'replay',
      status: 1,
      statusName: 'kIdle',
      cameraActive: false,
      metricsMode: this.metricsMode || 'face',
    });
  }
}
