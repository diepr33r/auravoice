import EventEmitter from 'node:events';

const FATIGUE_PROFILES = Object.freeze({
  fresh: { intervalMs: 4200, blinkDurationMs: 190, breathJitter: 0.05, pulse: 72, hrv: 46, brRate: 15.5 },
  mild:  { intervalMs: 2500, blinkDurationMs: 310, breathJitter: 0.25, pulse: 79, hrv: 37, brRate: 18.0 },
  high:  { intervalMs: 1750, blinkDurationMs: 420, breathJitter: 0.55, pulse: 86, hrv: 28, brRate: 21.0 },
});

const EXPRESSION_PRESETS = Object.freeze({
  neutral:  { NEUTRAL: 86, HAPPY: 5,  SURPRISE: 3,  SAD: 6 },
  happy:    { NEUTRAL: 5,  HAPPY: 91, SURPRISE: 2,  SAD: 2 },
  surprise: { NEUTRAL: 8,  HAPPY: 4,  SURPRISE: 84, SAD: 4 },
});

/**
 * Synthetic 30 Hz signal source for Mock Mode (no webcam or API key required).
 * Supports interactive simulation of:
 *   - Eye closure hold (0.70s select, 3.0s pause) and natural blinks
 *   - Eye fatigue levels (fresh / mild / high) to verify Comfort Pace live
 *   - Facial expressions (neutral / happy / surprise) to verify F4 expressive tones
 *   - Optional synthetic Full Vitals stream (breathing wave, pulse, HRV)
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
    this._autoBlinkUntilMs = 0;
    this._nextAutoBlinkMs = 0;
    this._tick = 0;

    this._fatigueLevel = 'fresh';
    this._expressionPreset = 'neutral';
    this._includeVitals = Boolean(options.includeVitals);
    this._breathPhase = 0;
  }

  get isRunning() {
    return this._running;
  }

  get metricsMode() {
    return this._includeVitals ? 'all' : 'face';
  }

  setFatigueLevel(level) {
    if (FATIGUE_PROFILES[level]) {
      this._fatigueLevel = level;
      // Schedule next synthetic natural blink promptly so tester sees Comfort Pace react quickly.
      this._nextAutoBlinkMs = Date.now() + 450;
    }
  }

  setExpressionPreset(preset) {
    if (EXPRESSION_PRESETS[preset]) {
      this._expressionPreset = preset;
    }
  }

  setIncludeVitals(enabled) {
    this._includeVitals = Boolean(enabled);
    this.emit('status', {
      source: 'mock',
      status: 3,
      statusName: 'kRunning',
      cameraActive: false,
      metricsMode: this.metricsMode,
    });
  }

  start() {
    if (this._running) return;
    this._running = true;
    this._manualEyeClosed = false;
    this._timedCloseUntilMs = 0;
    this._autoBlinkUntilMs = 0;
    this._nextAutoBlinkMs = Date.now() + 1800;
    this._tick = 0;
    this._breathPhase = 0;

    this.emit('status', {
      source: 'mock',
      status: 3,
      statusName: 'kRunning',
      cameraActive: false,
      metricsMode: this.metricsMode,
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

      const profile = FATIGUE_PROFILES[this._fatigueLevel] || FATIGUE_PROFILES.fresh;

      // Auto-emit realistic natural blinks matching the simulated fatigue profile
      // (paused while the user is manually holding a deliberate blink).
      if (!this._manualEyeClosed && now >= this._timedCloseUntilMs && now >= this._nextAutoBlinkMs) {
        this._autoBlinkUntilMs = now + profile.blinkDurationMs;
        this._nextAutoBlinkMs = now + profile.intervalMs;
      }

      const closed =
        this._manualEyeClosed || now < this._timedCloseUntilMs || now < this._autoBlinkUntilMs;
      const jitter = Math.sin(this._tick * 0.7) * 0.004;
      const ear = Math.max(0.02, (closed ? this.closedEarBase : this.openEarBase) + jitter);

      // Synthetic breathing trace when Full Vitals simulation is enabled
      let breathingTrace = null;
      let breathingRate = null;
      let pulseRate = null;
      let hrv = null;

      if (this._includeVitals) {
        const freqHz = profile.brRate / 60;
        const irreg = 1 + Math.sin(this._tick * 0.09) * profile.breathJitter;
        this._breathPhase += (2 * Math.PI * freqHz * irreg) / this.fps;
        const amp = 1.0 + Math.cos(this._tick * 0.05) * (profile.breathJitter * 0.5);
        breathingTrace = {
          value: Number((Math.sin(this._breathPhase) * amp).toFixed(3)),
          stable: true,
        };
        breathingRate = { value: profile.brRate, confidence: 78, stable: true };
        pulseRate = { value: profile.pulse, confidence: 92, stable: true };
        hrv = { rmssd: profile.hrv, sdnn: profile.hrv * 0.85, confidence: 84, stable: true };
      }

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
          scores: { ...(EXPRESSION_PRESETS[this._expressionPreset] || EXPRESSION_PRESETS.neutral) },
        },
        breathingRate,
        breathingTrace,
        pulseRate,
        hrv,
      });
    }, intervalMs);
  }

  setEyeClosed(isClosed) {
    this._manualEyeClosed = Boolean(isClosed);
  }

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
    this._autoBlinkUntilMs = 0;

    this.emit('status', {
      source: 'mock',
      status: 1,
      statusName: 'kIdle',
      cameraActive: false,
      metricsMode: this.metricsMode,
    });
  }
}
