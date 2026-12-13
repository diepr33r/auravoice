import fs from 'node:fs';
import path from 'node:path';

function formatStamp(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return (
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-` +
    `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  );
}

/**
 * Numeric-only signal recorder (JSONL).
 * Privacy guarantee: NEVER stores video frames, raw pixels, or images.
 */
export class SignalRecorder {
  constructor(recordingsDir) {
    this.recordingsDir = recordingsDir;
    this._stream = null;
    this._filePath = null;
    this._count = 0;
  }

  get isRecording() {
    return this._stream !== null && !this._stream.destroyed;
  }

  get filePath() {
    return this._filePath;
  }

  start(label = 'session') {
    if (this.isRecording) return this._filePath;
    fs.mkdirSync(this.recordingsDir, { recursive: true });
    const safe = String(label || 'session').replace(/[^a-zA-Z0-9_-]+/g, '-') || 'session';
    this._filePath = path.join(this.recordingsDir, `${formatStamp()}_${safe}.jsonl`);
    this._stream = fs.createWriteStream(this._filePath, { encoding: 'utf8' });
    this._count = 0;

    this._write({
      type: 'auravoice_recording_start',
      startedAtIso: new Date().toISOString(),
      numericOnly: true,
    });

    return this._filePath;
  }

  recordFrame(frame) {
    if (!this.isRecording || !frame) return;
    this._count += 1;
    this._write({
      type: 'signal_frame',
      timestampMs: frame.timestampMs,
      ear: frame.ear,
      leftEar: frame.leftEar,
      rightEar: frame.rightEar,
      landmarksCount: frame.landmarksCount,
      landmarksStable: frame.landmarksStable,
      sdkBlinking: frame.sdkBlinking,
      sdkTalking: frame.sdkTalking,
      expressions: frame.expressions,
      breathingTrace: frame.breathingTrace ?? null,
      breathingRate: frame.breathingRate ?? null,
      pulseRate: frame.pulseRate ?? null,
      hrv: frame.hrv ?? null,
      metricsMode: frame.metricsMode ?? null,
      source: frame.source,
    });
  }

  async stop() {
    if (!this._stream) return { filePath: this._filePath, count: this._count };
    this._write({
      type: 'auravoice_recording_end',
      endedAtIso: new Date().toISOString(),
      frameCount: this._count,
    });

    const stream = this._stream;
    const result = { filePath: this._filePath, count: this._count };
    this._stream = null;

    await new Promise((resolve) => stream.end(resolve));
    return result;
  }

  _write(obj) {
    if (this._stream && !this._stream.destroyed) {
      this._stream.write(`${JSON.stringify(obj)}\n`);
    }
  }
}
