/**
 * F2 — Personal 60-Second Calibration Controller (15s Quick Mode in Mock).
 *
 * Stage 1 (0% -> 75%): Natural viewing & blinking
 *   Measures open-eye median EAR, baseline blink rate/min, average natural blink duration,
 *   and (in Full Vitals Mode) breathing wave amplitude + initial stable vitals.
 * Stage 2 (75% -> 100%): 2-3 deliberate firm eye closures (~1s each)
 *   Measures closed-eye minimum EAR to derive personalized closeThreshold & openThreshold,
 *   falling back safely to Phase 0 verified defaults (0.110 / 0.140) if separation is weak.
 */

import { DEFAULT_LONG_BLINK_CONFIG } from '../detectors/longBlink.js';
import { DEFAULT_BLINK_BASELINE } from '../detectors/blinkStats.js';

function percentile(sorted, p) {
  if (sorted.length === 0) return null;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((p / 100) * (sorted.length - 1))));
  return sorted[idx];
}

function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}

export class CalibrationSession {
  constructor(options = {}) {
    this.durationMs = options.durationMs || 60_000;
    this.stage2Fraction = 0.75;
    this.reset();
  }

  reset() {
    this._active = false;
    this._mode = 'full';
    this._startedAtMs = 0;
    this._stage1EndMs = 0;
    this._openEarSamples = [];
    this._stage2EarSamples = [];
    this._naturalBlinks = [];
    this._breathingTraceValues = [];
    this._stableBreathingRates = [];
    this._stablePulseRates = [];
    this._stableHrvRmssd = [];
  }

  get isActive() {
    return this._active;
  }

  start(durationMs = null, nowMs = Date.now(), options = {}) {
    this.reset();
    this._mode = options?.mode === 'quick' ? 'quick' : 'full';
    this.stage2Fraction = this._mode === 'quick' ? 0.40 : 0.75;
    if (durationMs && durationMs >= 4000) {
      this.durationMs = durationMs;
    } else {
      this.durationMs = this._mode === 'quick' ? 5000 : 60_000;
    }
    this._active = true;
    this._startedAtMs = nowMs;
    this._stage1EndMs = nowMs + Math.round(this.durationMs * this.stage2Fraction);
    return this.getProgress(nowMs);
  }

  cancel() {
    this._active = false;
  }

  recordNaturalBlink(durationMs, timestampMs = Date.now()) {
    if (!this._active) return;
    if (timestampMs <= this._stage1EndMs && durationMs >= 50 && durationMs <= 800) {
      this._naturalBlinks.push(durationMs);
    }
  }

  /**
   * Ingest one live/mock signal frame during calibration.
   * Returns { progress, completed, result }.
   */
  ingestFrame(frame, nowMs = Date.now()) {
    if (!this._active) {
      return { progress: this.getProgress(nowMs), completed: false, result: null };
    }

    const inStage2 = nowMs >= this._stage1EndMs;

    if (typeof frame.ear === 'number' && Number.isFinite(frame.ear)) {
      if (!inStage2) {
        if (!frame.sdkBlinking && frame.ear >= 0.09) {
          this._openEarSamples.push(frame.ear);
        }
      } else {
        this._stage2EarSamples.push(frame.ear);
      }
    }

    if (frame.breathingTrace?.stable && typeof frame.breathingTrace.value === 'number') {
      this._breathingTraceValues.push(frame.breathingTrace.value);
    }
    if (frame.breathingRate?.stable && typeof frame.breathingRate.value === 'number') {
      this._stableBreathingRates.push(frame.breathingRate.value);
    }
    if (frame.pulseRate?.stable && typeof frame.pulseRate.value === 'number') {
      this._stablePulseRates.push(frame.pulseRate.value);
    }
    if (frame.hrv?.stable && typeof frame.hrv.rmssd === 'number' && frame.hrv.rmssd > 0) {
      this._stableHrvRmssd.push(frame.hrv.rmssd);
    }

    const elapsedMs = Math.max(0, nowMs - this._startedAtMs);
    if (elapsedMs >= this.durationMs) {
      const result = this.finish();
      return {
        progress: {
          active: false,
          mode: this._mode,
          progress: 1,
          elapsedSec: this.durationMs / 1000,
          totalSec: this.durationMs / 1000,
          remainingSec: 0,
          stage: 'complete',
          prompt: this._mode === 'quick' ? 'Quick 5s Tune complete!' : 'Calibration complete!',
        },
        completed: true,
        result,
      };
    }

    return {
      progress: this.getProgress(nowMs),
      completed: false,
      result: null,
    };
  }

  getProgress(nowMs = Date.now()) {
    const elapsedMs = this._active ? Math.max(0, nowMs - this._startedAtMs) : 0;
    const progress = this._active ? clamp(elapsedMs / this.durationMs, 0, 1) : 0;
    const remainingSec = Math.max(0, Math.ceil((this.durationMs - elapsedMs) / 1000));
    const inStage2 = progress >= this.stage2Fraction;

    const prompt =
      this._mode === 'quick'
        ? inStage2
          ? 'Quick Tune 2/2 (3s): Close your eyes firmly 2 times (~0.8s each) to lock your threshold.'
          : 'Quick Tune 1/2 (2s): Look naturally at the screen with eyes open under current lighting.'
        : inStage2
          ? 'Step 2/2: Firmly close your eyes for ~1 second (2–3 times) to calibrate your closed-eye EAR.'
          : 'Step 1/2: Look naturally at the screen and blink normally to measure your personal baseline.';

    return {
      active: this._active,
      mode: this._mode,
      progress,
      elapsedSec: elapsedMs / 1000,
      totalSec: this.durationMs / 1000,
      remainingSec,
      stage: inStage2 ? 'closed_eye' : 'natural_baseline',
      prompt,
    };
  }

  finish() {
    this._active = false;

    const isQuick = this._mode === 'quick';
    const minOpenSamples = isQuick ? 8 : 15;
    const minClosedSamples = isQuick ? 6 : 10;

    const sortedOpen = [...this._openEarSamples].sort((a, b) => a - b);
    const openEarMedian =
      sortedOpen.length >= minOpenSamples ? percentile(sortedOpen, 50) : 0.220;

    const sortedClosed = [...this._stage2EarSamples].sort((a, b) => a - b);
    const candidateClosed =
      sortedClosed.length >= minClosedSamples ? percentile(sortedClosed, 5) : null;

    // Derive personalized thresholds if user actually performed firm closures in Stage 2;
    // otherwise safely fall back to verified Phase 0 thresholds (0.110 / 0.140).
    let closedEarMin = 0.050;
    let closeThreshold = DEFAULT_LONG_BLINK_CONFIG.closeThreshold;
    let openThreshold = DEFAULT_LONG_BLINK_CONFIG.openThreshold;
    let usedPersonalizedEar = false;

    const MIN_HYSTERESIS = isQuick ? 0.022 : 0.025;
    const OPEN_SAFETY_MARGIN = 0.015;
    const MIN_SEPARATION = isQuick ? 0.035 : 0.065;

    if (candidateClosed !== null && openEarMedian - candidateClosed >= MIN_SEPARATION) {
      const candidateClosedRounded = Number(candidateClosed.toFixed(3));
      const rawClose = clamp(
        candidateClosedRounded + 0.35 * (openEarMedian - candidateClosedRounded),
        0.095,
        0.130
      );
      const prefOpenMax = openEarMedian - 0.035;
      const hardOpenMax = openEarMedian - OPEN_SAFETY_MARGIN;

      let nextClose;
      let nextOpen;
      if (prefOpenMax >= rawClose + MIN_HYSTERESIS) {
        nextClose = rawClose;
        nextOpen = clamp(nextClose + 0.030, nextClose + MIN_HYSTERESIS, prefOpenMax);
      } else {
        // Dim-room low openEarMedian: gently lower closeThreshold within safe floor above closedEarMin
        // while strictly preserving >= MIN_HYSTERESIS and safety margin below open eyes.
        const minCloseClearance = isQuick ? 0.010 : 0.020;
        const safeFloor = Math.max(candidateClosedRounded + minCloseClearance, 0.085);
        nextClose = Math.max(safeFloor, Math.min(rawClose, hardOpenMax - MIN_HYSTERESIS));
        nextOpen = Math.min(hardOpenMax, nextClose + 0.030);
      }

      const roundedClose = Number(nextClose.toFixed(3));
      const roundedOpen = Number(nextOpen.toFixed(3));

      if (
        roundedOpen - roundedClose >= MIN_HYSTERESIS - 1e-9 &&
        roundedOpen <= hardOpenMax + 1e-9 &&
        roundedClose > candidateClosedRounded
      ) {
        closedEarMin = candidateClosedRounded;
        closeThreshold = roundedClose;
        openThreshold = roundedOpen;
        usedPersonalizedEar = true;
      }
    }

    const stage1Sec = (this.durationMs * this.stage2Fraction) / 1000;
    const rawBlinkRate =
      stage1Sec > 0 && this._naturalBlinks.length > 0
        ? (this._naturalBlinks.length / stage1Sec) * 60
        : DEFAULT_BLINK_BASELINE.baselineBlinkRatePerMin;
    const baselineBlinkRatePerMin = Number(clamp(rawBlinkRate, 6, 30).toFixed(1));

    const rawBlinkDur =
      this._naturalBlinks.length >= 2
        ? this._naturalBlinks.reduce((a, b) => a + b, 0) / this._naturalBlinks.length
        : DEFAULT_BLINK_BASELINE.baselineBlinkDurationMs;
    const baselineBlinkDurationMs = Math.round(clamp(rawBlinkDur, 120, 420));

    let baselineBreathingAmplitude = null;
    if (this._breathingTraceValues.length >= 60) {
      const sortedBr = [...this._breathingTraceValues].sort((a, b) => a - b);
      baselineBreathingAmplitude = Number(
        (percentile(sortedBr, 95) - percentile(sortedBr, 5)).toFixed(3)
      );
    }

    const avgOf = (arr) =>
      arr.length > 0 ? Number((arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(1)) : null;

    return {
      calibratedAtIso: new Date().toISOString(),
      mode: this._mode,
      durationSec: Math.round(this.durationMs / 1000),
      openEarMedian: Number(openEarMedian.toFixed(3)),
      closedEarMin: Number(closedEarMin.toFixed(3)),
      closeThreshold,
      openThreshold,
      usedPersonalizedEar,
      baselineBlinkRatePerMin,
      baselineBlinkDurationMs,
      baselineBreathingAmplitude,
      sessionVitalsAnchor: {
        breathingRate: avgOf(this._stableBreathingRates),
        pulseRate: avgOf(this._stablePulseRates),
        hrvRmssd: avgOf(this._stableHrvRmssd),
      },
    };
  }
}
