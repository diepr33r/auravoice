import EventEmitter from 'node:events';

/**
 * Synthetic 30 Hz signal source for Mock Mode (no webcam or API key required).
 * Allows developers and judges to test natural blinks, long-blink selection,
 * and 3-second pause holds via keyboard or UI simulation buttons.
 */
export class MockSignalSource extends EventEmitter {
  constructor(options = {}) {
    super();
    this.fps = options.fps || 30;
    this.openEarBase = options.openEarBase || 0.235;
    this.closedEarBase = options.closedEarBase || 0.045;

    this._timer = null;
    this._running = false;
    this._manualEyeClosed = false;
    this._timedCloseUntilMs = 0;
    this._tick = 0;
  }

  get isRunning() {
    return this._running;
  }

  start() {
    if (this._running) return;
    this._running = true;
    this._manualEyeClosed = false;
    this._timedCloseUntilMs = 0;
    this._tick = 0;

    this.emit('status', {
      source: 'mock',
      status: 3,
      statusName: 'kRunning',
      cameraActive: false,
      metricsMode: 'mock',
    });

    this.emit('validation', {
      source: 'mock',
      code: 0,
      codeName: 'kOk',
      hint: 'Mock mode active — no camera used.',
      ok: true,
      timestampMs: Date.now(),
    });

    const intervalMs = Math.round(1000 / this.fps);
    this._timer = setInterval(() => {
      const now = Date.now();
      this._tick += 1;

      const closed = this._manualEyeClosed || now < this._timedCloseUntilMs;
      const jitter = Math.sin(this._tick * 0.7) * 0.004;
      const ear = Math.max(0.02, (closed ? this.closedEarBase : this.openEarBase) + jitter);

      this.emit('frame', {
        source: 'mock',
        timestampMs: now,
        ear,
        leftEar: ear,
        rightEar: ear,
        landmarksCount: 478,
        landmarksStable: true,
        sdkBlinking: closed,
        sdkTalking: false,
        expressions: {
          stable: true,
          scores: { NEUTRAL: 88, HAPPY: 6, SURPRISE: 2, SAD: 4 },
        },
        breathingRate: null,
        breathingTrace: null,
        pulseRate: null,
        hrv: null,
      });
    }, intervalMs);
  }

  /**
   * Hold or release simulated eye closure (e.g. while user holds key B).
   * @param {boolean} isClosed
   */
  setEyeClosed(isClosed) {
    this._manualEyeClosed = Boolean(isClosed);
  }

  /**
   * Trigger a timed eye closure in milliseconds.
   * - ~180ms simulates a natural short blink (ignored by detector).
   * - ~800ms simulates a deliberate long blink (selects active tile).
   * - ~3150ms simulates a 3-second pause/resume hold.
   *
   * @param {number} durationMs
   */
  triggerTimedClosure(durationMs) {
    const ms = Math.max(60, Number(durationMs) || 800);
    this._timedCloseUntilMs = Date.now() + ms;
  }

  async stop() {
    if (this._timer) {
      clearInterval(this._timer);
      this._timer = null;
    }
    this._running = false;
    this._manualEyeClosed = false;
    this._timedCloseUntilMs = 0;

    this.emit('status', {
      source: 'mock',
      status: 1,
      statusName: 'kIdle',
      cameraActive: false,
      metricsMode: 'mock',
    });
  }
}
