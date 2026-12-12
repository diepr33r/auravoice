/**
 * Facial Expression -> Expressive Speech Tone Detector (F4).
 *
 * Key design decision:
 *   Aggregates SDK face.expression scores over the 1-second window IMMEDIATELY
 *   BEFORE the user starts closing their eyes for a long-blink selection
 *   ([eyeCloseStartMs - 1000ms, eyeCloseStartMs]). This prevents eye-closure
 *   motion from distorting smile/surprise readings.
 *
 * Calibrated from Phase 0 Test C:
 *   - HAPPY >= 35% (and >= SURPRISE)  -> 'warm'    (😊 Warm)
 *   - SURPRISE >= 35% (and > HAPPY)   -> 'curious' (❓ Curious)
 *   - Otherwise                       -> 'calm'    (😐 Calm)
 *
 * Always supports Manual Tone Override ('auto' | 'warm' | 'curious' | 'calm')
 * for users with limited facial movement.
 */

export const VALID_TONES = Object.freeze(['warm', 'curious', 'calm']);

export const DEFAULT_EXPRESSION_CONFIG = Object.freeze({
  windowMs: 1000,
  bufferMaxMs: 6000,
  happyThreshold: 35,
  surpriseThreshold: 35,
});

export class ExpressionToneDetector {
  constructor(config = {}) {
    this.config = { ...DEFAULT_EXPRESSION_CONFIG, ...config };
    this.manualOverride = 'auto'; // 'auto' | 'warm' | 'curious' | 'calm'
    this.reset();
  }

  setManualOverride(override) {
    if (override === 'auto' || VALID_TONES.includes(override)) {
      this.manualOverride = override;
    }
  }

  reset() {
    this._buffer = [];
    this._eyeCloseAnchorMs = null;
  }

  /**
   * Push one stable face.expression sample.
   *
   * @param {{ stable: boolean, scores: Record<string, number> } | null} expr
   * @param {number} timestampMs
   */
  pushSample(expr, timestampMs) {
    if (!expr || !expr.stable || !expr.scores || typeof timestampMs !== 'number') {
      return;
    }

    this._buffer.push({
      timestampMs,
      happy: Number(expr.scores.HAPPY ?? 0),
      surprise: Number(expr.scores.SURPRISE ?? 0),
      neutral: Number(expr.scores.NEUTRAL ?? 0),
    });

    const cutoff = timestampMs - this.config.bufferMaxMs;
    while (this._buffer.length > 0 && this._buffer[0].timestampMs < cutoff) {
      this._buffer.shift();
    }
  }

  /**
   * Record the exact timestamp when the user begins closing their eyes so
   * expression aggregation looks strictly at the 1s window BEFORE closure.
   */
  markEyeCloseStart(timestampMs) {
    if (typeof timestampMs === 'number' && Number.isFinite(timestampMs)) {
      this._eyeCloseAnchorMs = timestampMs;
    }
  }

  clearEyeCloseAnchor() {
    this._eyeCloseAnchorMs = null;
  }

  /**
   * Resolve tone for a selection event.
   * Uses the stored pre-closure anchor when available; otherwise uses anchorMs.
   */
  resolveForSelection(fallbackAnchorMs) {
    const anchor = this._eyeCloseAnchorMs ?? fallbackAnchorMs;
    const result = this.getToneAt(anchor);
    this._eyeCloseAnchorMs = null;
    return result;
  }

  /**
   * Compute tone by averaging stable expression samples in [anchorMs - windowMs, anchorMs].
   */
  getToneAt(anchorMs) {
    if (this.manualOverride !== 'auto') {
      return {
        tone: this.manualOverride,
        source: 'manual',
        ready: true,
        sampleCount: 0,
        scores: null,
      };
    }

    const startMs = anchorMs - this.config.windowMs;
    const windowSamples = this._buffer.filter(
      (s) => s.timestampMs >= startMs && s.timestampMs <= anchorMs
    );

    if (windowSamples.length === 0) {
      return {
        tone: 'calm',
        source: 'fallback_calm',
        ready: false,
        sampleCount: 0,
        scores: { HAPPY: 0, SURPRISE: 0, NEUTRAL: 0 },
      };
    }

    const n = windowSamples.length;
    const avgHappy = windowSamples.reduce((a, s) => a + s.happy, 0) / n;
    const avgSurprise = windowSamples.reduce((a, s) => a + s.surprise, 0) / n;
    const avgNeutral = windowSamples.reduce((a, s) => a + s.neutral, 0) / n;

    let tone = 'calm';
    if (avgHappy >= this.config.happyThreshold && avgHappy >= avgSurprise) {
      tone = 'warm';
    } else if (avgSurprise >= this.config.surpriseThreshold && avgSurprise > avgHappy) {
      tone = 'curious';
    }

    return {
      tone,
      source: 'auto',
      ready: true,
      sampleCount: n,
      scores: {
        HAPPY: Number(avgHappy.toFixed(1)),
        SURPRISE: Number(avgSurprise.toFixed(1)),
        NEUTRAL: Number(avgNeutral.toFixed(1)),
      },
    };
  }
}
