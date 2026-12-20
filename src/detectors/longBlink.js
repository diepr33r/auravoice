/**
 * Hysteresis-based Long-Blink & Pause-Hold Detector with All-Lighting Resilience.
 *
 * Calibrated from Phase 0 real webcam benchmarks:
 *   - Open-eye median EAR: 0.200 - 0.237
 *   - Deliberate closed-eye min EAR: 0.035 - 0.052
 *   - Default operating point (close <= 0.110, open >= 0.140, minSelectMs = 700ms):
 *       18/20 deliberate long blinks detected, 0 false positives in 5 minutes natural use
 *       (also verified at the historical Phase 0 600ms benchmark).
 *
 * Sensitivity Modes:
 *   - 'standard':      Fixed base/calibrated closeThreshold (0.110) & openThreshold (0.140).
 *   - 'low_light':     Gently lifted thresholds (0.125 / 0.150, verified <= 1 FP on Phase 0 5m)
 *                      for dim rooms or soft closures.
 *   - 'auto_adaptive': Tracks `liveOpenEar` via slow EMA from stable open-eye frames only
 *                      (never pulled down during closures) and lifts closeThreshold safely
 *                      when dim-room landmark compression lowers open-eye EAR below 0.200.
 *
 * Separation between 0.70s Selection and 3.0s Pause Hold:
 *   - Selection fires on eye OPEN if hold duration is in [minSelectMs, pauseHoldMs).
 *   - Pause toggle fires IMMEDIATELY once continuous closure reaches pauseHoldMs,
 *     and suppresses selection when eyes subsequently reopen.
 */

export const EAR_SENSITIVITY_MODES = Object.freeze({
  STANDARD: 'standard',
  LOW_LIGHT: 'low_light',
  AUTO_ADAPTIVE: 'auto_adaptive',
});

export const DEFAULT_LONG_BLINK_CONFIG = Object.freeze({
  closeThreshold: 0.110,
  openThreshold: 0.140,
  sensitivityMode: EAR_SENSITIVITY_MODES.AUTO_ADAPTIVE,
  adaptiveThreshold: true,
  lowLightCloseThreshold: 0.125,
  lowLightOpenThreshold: 0.150,
  openEarEmaAlpha: 0.02,
  minSelectMs: 700,
  minCloseConfirmFrames: 2,
  minFirmClosedRatio: 0.70,
  maxHysteresisHoverMs: 220,
  visualDelayMs: 160,
  pauseRampStartMs: 1400,
  pauseHoldMs: 3000,
  cooldownMs: 500,
  maxSampleGapMs: 500,
});

function clamp(value, lo, hi) {
  return Math.min(hi, Math.max(lo, value));
}

function clamp01(value) {
  return clamp(value, 0, 1);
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

    // Keep sensitivityMode and adaptiveThreshold consistent
    if (patch.sensitivityMode !== undefined && patch.adaptiveThreshold === undefined) {
      next.adaptiveThreshold = patch.sensitivityMode === EAR_SENSITIVITY_MODES.AUTO_ADAPTIVE;
    } else if (patch.adaptiveThreshold !== undefined && patch.sensitivityMode === undefined) {
      next.sensitivityMode = patch.adaptiveThreshold
        ? EAR_SENSITIVITY_MODES.AUTO_ADAPTIVE
        : EAR_SENSITIVITY_MODES.STANDARD;
    }

    if (!Object.values(EAR_SENSITIVITY_MODES).includes(next.sensitivityMode)) {
      next.sensitivityMode = EAR_SENSITIVITY_MODES.AUTO_ADAPTIVE;
    }

    // Keep openThreshold strictly above closeThreshold for hysteresis stability.
    if (next.openThreshold <= next.closeThreshold) {
      next.openThreshold = Number((next.closeThreshold + 0.025).toFixed(4));
    }
    if (next.minSelectMs < 200) next.minSelectMs = 200;
    if (!Number.isFinite(next.minCloseConfirmFrames) || next.minCloseConfirmFrames < 1) {
      next.minCloseConfirmFrames = 1;
    }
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
    this._firmClosedMs = 0;
    this._hoverMs = 0;
    this._minEar = Infinity;
    this._pauseTriggered = false;
    this._cooldownUntilMs = -Infinity;
    this._lastTimestampMs = null;
    this._liveOpenEar = null;
    this._pendingCloseFrames = 0;
    this._pendingCloseStartMs = 0;
    this._pendingMinEar = Infinity;
  }

  /**
   * Compute active close/open EAR thresholds for the current sensitivity mode.
   */
  getEffectiveThresholds() {
    const cfg = this.config;
    const mode = cfg.sensitivityMode;

    if (mode === EAR_SENSITIVITY_MODES.LOW_LIGHT) {
      const closeThr = Math.max(cfg.closeThreshold, cfg.lowLightCloseThreshold);
      const openThr = Math.max(cfg.openThreshold, cfg.lowLightOpenThreshold, closeThr + 0.025);
      return {
        closeThreshold: Number(closeThr.toFixed(4)),
        openThreshold: Number(openThr.toFixed(4)),
        liveOpenEar: this._liveOpenEar !== null ? Number(this._liveOpenEar.toFixed(4)) : null,
        sensitivityMode: mode,
      };
    }

    if ((mode === EAR_SENSITIVITY_MODES.AUTO_ADAPTIVE || cfg.adaptiveThreshold) && this._liveOpenEar !== null) {
      const openEar = this._liveOpenEar;
      // Verified against Phase 0 real 5m evening recording (open p50 = 0.201, p10 = 0.171):
      // Stay at base 0.110 when openEar >= 0.200; when dim light compresses openEar < 0.200,
      // gently lift closeThreshold up to 0.128 with tight 0.025 hysteresis so 0.125 closures
      // are caught while keeping <= 1 FP in 5 minutes.
      let adaptedClose = cfg.closeThreshold;
      let adaptedHysteresis = Math.max(0.025, cfg.openThreshold - cfg.closeThreshold);
      if (openEar < 0.200) {
        const lift = (0.200 - openEar) * 1.8;
        adaptedClose = clamp(cfg.closeThreshold + lift, cfg.closeThreshold, 0.128);
        adaptedHysteresis = 0.025;
      }
      // Strict upper safety guard: maintain >= 0.045 margin below open eyes
      adaptedClose = Math.min(adaptedClose, Math.max(0.095, openEar - 0.045));
      const adaptedOpen = clamp(
        adaptedClose + adaptedHysteresis,
        adaptedClose + 0.025,
        Math.max(adaptedClose + 0.025, openEar - 0.020)
      );
      return {
        closeThreshold: Number(adaptedClose.toFixed(4)),
        openThreshold: Number(adaptedOpen.toFixed(4)),
        liveOpenEar: Number(openEar.toFixed(4)),
        sensitivityMode: mode,
      };
    }

    return {
      closeThreshold: Number(cfg.closeThreshold.toFixed(4)),
      openThreshold: Number(cfg.openThreshold.toFixed(4)),
      liveOpenEar: this._liveOpenEar !== null ? Number(this._liveOpenEar.toFixed(4)) : null,
      sensitivityMode: mode,
    };
  }

  /**
   * Process one EAR sample and return live progress + any emitted event.
   *
   * @param {number | null} ear
   * @param {number} timestampMs Monotonic timestamp in milliseconds
   */
  update(ear, timestampMs) {
    if (typeof timestampMs !== 'number' || !Number.isFinite(timestampMs)) {
      return this._snapshot(ear ?? null, 0, null);
    }

    if (typeof ear !== 'number' || !Number.isFinite(ear)) {
      this._pendingCloseFrames = 0;
      this._pendingCloseStartMs = 0;
      this._pendingMinEar = Infinity;
      if (
        this._closed &&
        this._lastTimestampMs !== null &&
        (timestampMs < this._lastTimestampMs || timestampMs - this._lastTimestampMs > this.config.maxSampleGapMs)
      ) {
        this._closed = false;
        this._firmClosedMs = 0;
        this._hoverMs = 0;
        this._pauseTriggered = false;
        this._minEar = Infinity;
      }
      return this._snapshot(null, timestampMs, null);
    }

    // Protect against camera stalls or non-monotonic clock jumps.
    let dt = 0;
    if (this._lastTimestampMs !== null) {
      dt = timestampMs - this._lastTimestampMs;
      if (dt < 0 || dt > this.config.maxSampleGapMs) {
        this._closed = false;
        this._firmClosedMs = 0;
        this._hoverMs = 0;
        this._pauseTriggered = false;
        this._minEar = Infinity;
        this._pendingCloseFrames = 0;
        this._pendingCloseStartMs = 0;
        this._pendingMinEar = Infinity;
        dt = 0;
      }
    }
    this._lastTimestampMs = timestampMs;

    const eff = this.getEffectiveThresholds();
    const { closeThreshold, openThreshold } = eff;
    const {
      minSelectMs,
      minFirmClosedRatio,
      maxHysteresisHoverMs,
      pauseHoldMs,
      cooldownMs,
      openEarEmaAlpha,
    } = this.config;

    // Update liveOpenEar ONLY from clearly open, non-closed frames (never dragged down by blinks)
    if (!this._closed && ear > openThreshold + 0.02 && ear <= 0.42) {
      if (this._liveOpenEar === null) {
        this._liveOpenEar = ear;
      } else {
        this._liveOpenEar = openEarEmaAlpha * ear + (1 - openEarEmaAlpha) * this._liveOpenEar;
      }
    }

    let event = null;

    if (!this._closed) {
      const confirmFrames = Math.max(1, Math.round(this.config.minCloseConfirmFrames || 1));
      if (timestampMs >= this._cooldownUntilMs && ear <= closeThreshold) {
        if (this._pendingCloseFrames === 0) {
          this._pendingCloseStartMs = timestampMs;
          this._pendingMinEar = ear;
        } else if (ear < this._pendingMinEar) {
          this._pendingMinEar = ear;
        }
        this._pendingCloseFrames += 1;

        if (this._pendingCloseFrames >= confirmFrames) {
          this._closed = true;
          this._closedStartMs = this._pendingCloseStartMs;
          this._firmClosedMs = Math.max(0, timestampMs - this._pendingCloseStartMs);
          this._hoverMs = 0;
          this._minEar = this._pendingMinEar;
          this._pauseTriggered = false;
          this._pendingCloseFrames = 0;
          this._pendingCloseStartMs = 0;
          this._pendingMinEar = Infinity;
        }
      } else {
        this._pendingCloseFrames = 0;
        this._pendingCloseStartMs = 0;
        this._pendingMinEar = Infinity;
      }
      return this._snapshot(ear, timestampMs, null);
    }

    // Currently in eye-closed state.
    if (ear < this._minEar) {
      this._minEar = ear;
    }

    const holdMs = Math.max(0, timestampMs - this._closedStartMs);

    // Track whether the eye is firmly closed vs hovering in the hysteresis band
    // (prevents brief blinks followed by downward gaze from accumulating hold time).
    const firmBandCeiling = Math.min(openThreshold - 0.004, closeThreshold + 0.008);
    if (ear <= firmBandCeiling) {
      this._firmClosedMs += dt;
      this._hoverMs = 0;
    } else if (ear < openThreshold) {
      this._hoverMs += dt;
      if (!this._pauseTriggered && this._hoverMs > maxHysteresisHoverMs) {
        // Eyes lingered half-open in the hysteresis band (e.g., downward gaze) -> cancel closure!
        const firmMs = this._firmClosedMs;
        const minEar = this._minEar;
        this._closed = false;
        this._firmClosedMs = 0;
        this._hoverMs = 0;
        this._pauseTriggered = false;
        this._minEar = Infinity;

        if (firmMs >= 60) {
          event = {
            type: 'short_blink',
            durationMs: firmMs,
            minEar,
            timestampMs,
          };
        }
        return this._snapshot(ear, timestampMs, event);
      }
    }

    if (ear >= openThreshold) {
      // Eye reopened.
      const minEar = this._minEar;
      const firmMs = this._firmClosedMs;
      const wasPauseTriggered = this._pauseTriggered;

      this._closed = false;
      this._firmClosedMs = 0;
      this._hoverMs = 0;
      this._pauseTriggered = false;
      this._minEar = Infinity;

      const meetsFirmRequirement = firmMs >= minSelectMs * minFirmClosedRatio;

      if (wasPauseTriggered) {
        // Suppress selection after a 3s pause hold.
        this._cooldownUntilMs = timestampMs + cooldownMs;
      } else if (holdMs >= minSelectMs && meetsFirmRequirement) {
        event = {
          type: 'select',
          durationMs: holdMs,
          firmClosedMs: firmMs,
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

    // Still closed: fire pause_toggle immediately once pauseHoldMs is reached with firm closure.
    if (!this._pauseTriggered && holdMs >= pauseHoldMs && this._firmClosedMs >= pauseHoldMs * 0.70) {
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
    const { minSelectMs, visualDelayMs, pauseRampStartMs, pauseHoldMs } = this.config;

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
    // Keep ring quiet during brief natural blinks (< visualDelayMs)
    const selectSpan = Math.max(1, minSelectMs - visualDelayMs);
    const selectProgress =
      holdMs < visualDelayMs ? 0 : clamp01((holdMs - visualDelayMs) / selectSpan);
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
    } else if (holdMs < visualDelayMs) {
      stage = 'idle';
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
