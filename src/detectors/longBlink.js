/**
 * Hysteresis-based Long-Blink & Pause-Hold Detector.
 *
 * Calibrated from Phase 0 real webcam benchmarks:
 *   - Open-eye median EAR: 0.200 - 0.237
 *   - Deliberate closed-eye min EAR: 0.035 - 0.052
 *   - Operating point (close <= 0.110, open >= 0.140, minSelectMs = 600ms):
 *       18/20 deliberate long blinks detected, 0 false positives in 5 minutes natural use.
 *
 * Separation between 0.6s Selection and 3.0s Pause Hold:
 *   - Selection fires on eye OPEN if hold duration is in [minSelectMs, pauseHoldMs).
 *   - Pause toggle fires IMMEDIATELY once continuous closure reaches pauseHoldMs,
 *     and suppresses selection when eyes subsequently reopen.
 */

export const DEFAULT_LONG_BLINK_CONFIG = Object.freeze({
  closeThreshold: 0.110,
  openThreshold: 0.140,
  minSelectMs: 600,
  pauseRampStartMs: 1400,
  pauseHoldMs: 3000,
  cooldownMs: 500,
  maxSampleGapMs: 500,
});

function clamp01(value) {
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

export class LongBlinkDetector {
  constructor(config = {}) {
    this.config = { ...DEFAULT_LONG_BLINK_CONFIG };
    this.updateConfig(config);
    this.reset();
  }

  updateConfig(patch = {}) {
    if (!patch || typeof patch !== 'object') return;
    const next = { ...this.config, ...patch };

    // Keep openThreshold strictly above closeThreshold for hysteresis stability.
    if (next.openThreshold <= next.closeThreshold) {
      next.openThreshold = Number((next.closeThreshold + 0.025).toFixed(4));
    }
    if (next.minSelectMs < 200) next.minSelectMs = 200;
    if (next.pauseHoldMs <= next.minSelectMs + 400) {
      next.pauseHoldMs = next.minSelectMs + 1500;
    }
    if (next.pauseRampStartMs <= next.minSelectMs) {
      next.pauseRampStartMs = next.minSelectMs + 400;
    }
    if (next.pauseRampStartMs >= next.pauseHoldMs) {
      next.pauseRampStartMs = Math.max(next.minSelectMs + 200, next.pauseHoldMs - 1000);
    }

    this.config = next;
  }

  reset() {
    this._closed = false;
    this._closedStartMs = 0;
    this._minEar = Infinity;
    this._pauseTriggered = false;
    this._cooldownUntilMs = -Infinity;
    this._lastTimestampMs = null;
  }

  /**
   * Process one EAR sample and return live progress + any emitted event.
   *
   * @param {number | null} ear
   * @param {number} timestampMs Monotonic timestamp in milliseconds
   * @returns {{
   *   closed: boolean,
   *   stage: 'idle' | 'cooldown' | 'charging_select' | 'ready_select' | 'charging_pause' | 'pause_triggered',
   *   holdMs: number,
   *   selectProgress: number,
   *   pauseProgress: number,
   *   ear: number | null,
   *   event: null | { type: 'short_blink' | 'select' | 'pause_toggle', durationMs: number, minEar: number, timestampMs: number }
   * }}
   */
  update(ear, timestampMs) {
    if (typeof timestampMs !== 'number' || !Number.isFinite(timestampMs)) {
      return this._snapshot(ear ?? null, 0, null);
    }

    // Protect against camera stalls or non-monotonic clock jumps.
    if (this._lastTimestampMs !== null) {
      const dt = timestampMs - this._lastTimestampMs;
      if (dt < 0 || dt > this.config.maxSampleGapMs) {
        this._closed = false;
        this._pauseTriggered = false;
        this._minEar = Infinity;
      }
    }
    this._lastTimestampMs = timestampMs;

    if (typeof ear !== 'number' || !Number.isFinite(ear)) {
      return this._snapshot(null, timestampMs, null);
    }

    let event = null;
    const {
      closeThreshold,
      openThreshold,
      minSelectMs,
      pauseHoldMs,
      cooldownMs,
    } = this.config;

    if (!this._closed) {
      if (timestampMs >= this._cooldownUntilMs && ear <= closeThreshold) {
        this._closed = true;
        this._closedStartMs = timestampMs;
        this._minEar = ear;
        this._pauseTriggered = false;
      }
      return this._snapshot(ear, timestampMs, null);
    }

    // Currently in eye-closed state.
    if (ear < this._minEar) {
      this._minEar = ear;
    }

    const holdMs = Math.max(0, timestampMs - this._closedStartMs);

    if (ear >= openThreshold) {
      // Eye reopened.
      const minEar = this._minEar;
      const wasPauseTriggered = this._pauseTriggered;

      this._closed = false;
      this._pauseTriggered = false;
      this._minEar = Infinity;

      if (wasPauseTriggered) {
        // Suppress selection after a 3s pause hold.
        this._cooldownUntilMs = timestampMs + cooldownMs;
      } else if (holdMs >= minSelectMs) {
        event = {
          type: 'select',
          durationMs: holdMs,
          minEar,
          timestampMs,
        };
        this._cooldownUntilMs = timestampMs + cooldownMs;
      } else {
        event = {
          type: 'short_blink',
          durationMs: holdMs,
          minEar,
          timestampMs,
        };
      }

      return this._snapshot(ear, timestampMs, event);
    }

    // Still closed: fire pause_toggle immediately once pauseHoldMs is reached.
    if (!this._pauseTriggered && holdMs >= pauseHoldMs) {
      this._pauseTriggered = true;
      this._cooldownUntilMs = timestampMs + cooldownMs;
      event = {
        type: 'pause_toggle',
        durationMs: holdMs,
        minEar: this._minEar,
        timestampMs,
      };
    }

    return this._snapshot(ear, timestampMs, event);
  }

  _snapshot(ear, timestampMs, event) {
    const { minSelectMs, pauseRampStartMs, pauseHoldMs } = this.config;

    if (!this._closed) {
      const inCooldown = timestampMs < this._cooldownUntilMs;
      return {
        closed: false,
        stage: inCooldown ? 'cooldown' : 'idle',
        holdMs: 0,
        selectProgress: 0,
        pauseProgress: 0,
        ear,
        event,
      };
    }

    const holdMs = Math.max(0, timestampMs - this._closedStartMs);
    const selectProgress = clamp01(holdMs / minSelectMs);
    const pauseSpan = Math.max(1, pauseHoldMs - pauseRampStartMs);
    const pauseProgress =
      holdMs < pauseRampStartMs ? 0 : clamp01((holdMs - pauseRampStartMs) / pauseSpan);

    let stage = 'charging_select';
    if (this._pauseTriggered) {
      stage = 'pause_triggered';
    } else if (holdMs >= pauseRampStartMs) {
      stage = 'charging_pause';
    } else if (holdMs >= minSelectMs) {
      stage = 'ready_select';
    }

    return {
      closed: true,
      stage,
      holdMs,
      selectProgress,
      pauseProgress,
      ear,
      event,
    };
  }
}
