/**
 * Rolling Blink Statistics & Recent Undo Tracker (60-second sliding window).
 *
 * Measures natural blink rate (blinks/min) and average natural blink duration (ms)
 * relative to the user's personal F2 baseline. These fast signals serve as the primary
 * selection-difficulty pacing proxies before accidental long-blink selections occur.
 */

export const DEFAULT_BLINK_BASELINE = Object.freeze({
  baselineBlinkRatePerMin: 15,
  baselineBlinkDurationMs: 220,
});

export class BlinkStatsTracker {
  constructor(options = {}) {
    this.windowMs = options.windowMs || 60_000;
    this.undoWindowMs = options.undoWindowMs || 120_000;
    this.minObservationMs = options.minObservationMs || 10_000;
    this.baseline = { ...DEFAULT_BLINK_BASELINE, ...(options.baseline || {}) };
    this.reset();
  }

  setBaseline(baseline = {}) {
    this.baseline = {
      baselineBlinkRatePerMin:
        Number(baseline.baselineBlinkRatePerMin) || DEFAULT_BLINK_BASELINE.baselineBlinkRatePerMin,
      baselineBlinkDurationMs:
        Number(baseline.baselineBlinkDurationMs) || DEFAULT_BLINK_BASELINE.baselineBlinkDurationMs,
    };
  }

  reset() {
    this._startedAtMs = null;
    this._lastTimestampMs = null;
    this._blinks = [];
    this._undos = [];
  }

  _handleBackwardJump(timestampMs) {
    if (this._lastTimestampMs !== null && timestampMs < this._lastTimestampMs - 2000) {
      this._startedAtMs = timestampMs;
      this._blinks = [];
      this._undos = [];
    }
    this._lastTimestampMs = timestampMs;
  }

  /**
   * Clear recent Undo history between ABBA Test Mode blocks while strictly
   * preserving the 60s rolling natural-blink window (`this._blinks`).
   */
  clearUndos() {
    this._undos = [];
  }

  /**
   * Mark observation start so rate calculation has an accurate elapsed denominator.
   */
  tick(timestampMs) {
    if (typeof timestampMs !== 'number' || !Number.isFinite(timestampMs)) return;
    this._handleBackwardJump(timestampMs);
    if (this._startedAtMs === null) {
      this._startedAtMs = timestampMs;
    }
    this._prune(timestampMs);
  }

  /**
   * Record a completed natural blink (short_blink event from LongBlinkDetector).
   * Capped at <= 450ms so aborted deliberate holds (~500-650ms) do not skew pacing averages.
   */
  recordNaturalBlink(durationMs, timestampMs) {
    if (typeof timestampMs !== 'number' || !Number.isFinite(timestampMs)) return;
    this._handleBackwardJump(timestampMs);
    if (this._startedAtMs === null) this._startedAtMs = timestampMs;
    if (typeof durationMs === 'number' && Number.isFinite(durationMs) && durationMs >= 40 && durationMs <= 450) {
      this._blinks.push({ durationMs, timestampMs });
    }
    this._prune(timestampMs);
  }

  /**
   * Record a user Back / Undo event (secondary fast signal for Comfort Pace).
   */
  recordUndo(timestampMs = Date.now()) {
    if (typeof timestampMs !== 'number' || !Number.isFinite(timestampMs)) return;
    this._handleBackwardJump(timestampMs);
    if (this._startedAtMs === null) this._startedAtMs = timestampMs;
    this._undos.push(timestampMs);
    this._prune(timestampMs);
  }

  _prune(nowMs) {
    const blinkCutoff = nowMs - this.windowMs;
    while (this._blinks.length > 0 && this._blinks[0].timestampMs < blinkCutoff) {
      this._blinks.shift();
    }
    const undoCutoff = nowMs - this.undoWindowMs;
    while (this._undos.length > 0 && this._undos[0] < undoCutoff) {
      this._undos.shift();
    }
  }

  getStats(nowMs = Date.now()) {
    this._prune(nowMs);
    const observedMs =
      this._startedAtMs === null ? 0 : Math.min(this.windowMs, Math.max(0, nowMs - this._startedAtMs));
    const rateReady = observedMs >= this.minObservationMs;

    const blinkCount = this._blinks.length;
    const blinkRatePerMin = rateReady ? (blinkCount / (observedMs / 1000)) * 60 : null;

    const durationReady = blinkCount >= 3;
    const avgBlinkDurationMs = durationReady
      ? this._blinks.reduce((acc, b) => acc + b.durationMs, 0) / blinkCount
      : null;

    const baseRate = Math.max(4, this.baseline.baselineBlinkRatePerMin);
    const baseDur = Math.max(80, this.baseline.baselineBlinkDurationMs);

    const rateDeltaPct =
      blinkRatePerMin !== null ? ((blinkRatePerMin - baseRate) / baseRate) * 100 : null;
    const durationDeltaPct =
      avgBlinkDurationMs !== null ? ((avgBlinkDurationMs - baseDur) / baseDur) * 100 : null;

    return {
      ready: rateReady || durationReady,
      rateReady,
      durationReady,
      observedSec: observedMs / 1000,
      blinkCountInWindow: blinkCount,
      blinkRatePerMin,
      avgBlinkDurationMs,
      rateDeltaPct,
      durationDeltaPct,
      recentUndoCount: this._undos.length,
      baseline: { ...this.baseline },
    };
  }
}
