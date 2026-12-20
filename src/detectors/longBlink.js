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

function percentile(values, p) {
  if (!values || values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((p / 100) * (sorted.length - 1))));
  return sorted[idx];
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
    this._openEarWindow = [];
    this._lowOpenStreak = 0;
    this._lastSdkBlinking = false;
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
      let adaptedClose = cfg.closeThreshold;
      let adaptedOpen = cfg.openThreshold;

      if (openEar < 0.165) {
        // Severely dim / compressed eye opening (< 0.165): combine relative drop (~75% of openEar)
        // with absolute safety bounds so closures like 0.145 -> 0.105 trigger reliably without deadlock.
        const relClose = Math.max(openEar * 0.75, openEar - 0.038);
        adaptedClose = clamp(relClose, 0.080, Math.min(0.155, openEar - 0.032));
        adaptedOpen = Math.min(openEar - 0.012, adaptedClose + 0.024);
        if (adaptedOpen < adaptedClose + 0.022) {
          adaptedClose = Math.max(0.075, adaptedOpen - 0.022);
        }
      } else if (openEar < 0.200) {
        // Moderately dim room (0.165..0.199, e.g. evening 0.191): gently lift closeThreshold
        // up to 0.128 while preserving >= 0.042 margin below open eyes.
        const lift = (0.200 - openEar) * 1.8;
        adaptedClose = clamp(cfg.closeThreshold + lift, cfg.closeThreshold, Math.min(0.128, openEar - 0.042));
        adaptedOpen = clamp(
          adaptedClose + 0.025,
          adaptedClose + 0.022,
          Math.max(adaptedClose + 0.022, openEar - 0.018)
        );
      }
      // Bright / normal room (openEar >= 0.200): stay anchored at verified base / calibrated thresholds.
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
   * @param {object} [options] Optional fusion flags (e.g. { sdkBlinking: boolean })
   */
  update(ear, timestampMs, options = {}) {
    const sdkBlinking = Boolean(options?.sdkBlinking);
    this._lastSdkBlinking = sdkBlinking;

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
    } = this.config;

    // Rolling upper-envelope (p75) open-eye tracker — breaks the low-light deadlock where
    // `ear > openThreshold + 0.02` froze `_liveOpenEar = null` in dim rooms (0.13-0.16 open EAR),
    // while keeping downward-gaze dips and active closures from dragging `_liveOpenEar` down.
    if (!this._closed && this._pendingCloseFrames === 0 && !sdkBlinking && ear >= 0.090 && ear <= 0.45) {
      const belowExpectedOpen = this._liveOpenEar !== null && ear < this._liveOpenEar * 0.65;
      const enteringClosure = this._liveOpenEar !== null && ear <= closeThreshold;

      if (belowExpectedOpen) {
        this._lowOpenStreak += 1;
        if (this._lowOpenStreak >= 45) {
          // Sustained ~1.5s dim opening -> re-seed window at new ambient light level
          this._openEarWindow = [ear];
          this._liveOpenEar = 0.08 * ear + 0.92 * this._liveOpenEar;
          this._lowOpenStreak = 0;
        }
      } else if (!enteringClosure) {
        this._lowOpenStreak = 0;
        this._openEarWindow.push(ear);
        if (this._openEarWindow.length > 60) {
          this._openEarWindow.shift();
        }
        if (this._openEarWindow.length >= 12) {
          const p75 = percentile(this._openEarWindow, 75);
          if (p75 !== null) {
            this._liveOpenEar = this._liveOpenEar === null ? p75 : 0.08 * p75 + 0.92 * this._liveOpenEar;
          }
        } else if (this._liveOpenEar === null && ear >= 0.12) {
          this._liveOpenEar = ear;
        }
      }
    }

    // Recompute thresholds if _liveOpenEar just adapted on an open frame
    const activeEff = !this._closed ? this.getEffectiveThresholds() : eff;
    const activeClose = activeEff.closeThreshold;
    const activeOpen = activeEff.openThreshold;

    // Presage SDK Blinking Assist (active in auto_adaptive mode):
    // When dim lighting compresses EAR so it stays above closeThreshold, fuse sdk.face.blinking
    // only if EAR has clearly dropped relative to liveOpenEar.
    const sdkAssistActive =
      this.config.sensitivityMode === EAR_SENSITIVITY_MODES.AUTO_ADAPTIVE &&
      sdkBlinking &&
      this._liveOpenEar !== null &&
      ear <= this._liveOpenEar * 0.78 &&
      ear <= activeClose + 0.025 &&
      ear <= this._liveOpenEar - 0.032;

    let event = null;

    if (!this._closed) {
      const confirmFrames = Math.max(1, Math.round(this.config.minCloseConfirmFrames || 1));
      if (timestampMs >= this._cooldownUntilMs && (ear <= activeClose || sdkAssistActive)) {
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
      return this._snapshot(ear, timestampMs, null, sdkAssistActive);
    }

    // Currently in eye-closed state.
    if (ear < this._minEar) {
      this._minEar = ear;
    }

    const holdMs = Math.max(0, timestampMs - this._closedStartMs);

    // Track whether the eye is firmly closed vs hovering in the hysteresis band
    // (prevents brief blinks followed by downward gaze from accumulating hold time).
    const firmBandCeiling = Math.min(activeOpen - 0.004, activeClose + 0.008);
    const isFirm = ear <= firmBandCeiling || sdkAssistActive;
    const isOpen = ear >= activeOpen && !sdkAssistActive;

    if (isFirm) {
      this._firmClosedMs += dt;
      this._hoverMs = 0;
    } else if (!isOpen) {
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
        return this._snapshot(ear, timestampMs, event, sdkAssistActive);
      }
    }

    if (isOpen) {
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

      return this._snapshot(ear, timestampMs, event, sdkAssistActive);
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

    return this._snapshot(ear, timestampMs, event, sdkAssistActive);
  }

  _snapshot(ear, timestampMs, event, sdkAssistActive = false) {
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
        sdkAssistActive: Boolean(sdkAssistActive),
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
      sdkAssistActive: Boolean(sdkAssistActive),
      event,
    };
  }
}
