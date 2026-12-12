/**
 * Comfort Pace Engine (F5 — Fatigue-Aware Pacing).
 *
 * Explicit Signal-to-Parameter Mapping:
 * =========================================================================
 * FAST SIGNALS (Primary — act before accidental selections happen):
 *   1. Blink Duration vs F2 Baseline (blinkStats.durationDeltaPct)
 *      -> Directly increases `minSelectMs` (600ms -> 1000ms) so slower tired
 *         natural blinks do not cross the selection threshold, and slows
 *         `scanIntervalMs` (1200ms -> 3000ms).
 *   2. Blink Rate vs F2 Baseline (blinkStats.rateDeltaPct)
 *      -> Increases fatigue index -> smoothly slows `scanIntervalMs`.
 *   3. Recent Back / Undo Count (blinkStats.recentUndoCount, 120s window)
 *      -> Gently slows `scanIntervalMs` and adds a small safety margin to `minSelectMs`.
 *   4. Breathing Wave Irregularity (breathingIrregularity.irregularityScore)
 *      -> ONLY included when Full Vitals Mode is active AND breathing is READY;
 *         contributes to slowing `scanIntervalMs`.
 *
 * SLOW SIGNALS (Secondary — gradual Session Drift vs user's own session start):
 *   5. Breathing Rate Drift (ONLY when readiness.breathing.ready === true)
 *   6. Pulse Rate Drift     (ONLY when readiness.pulse.ready === true)
 *   7. HRV RMSSD Drift      (ONLY when readiness.hrv.ready === true)
 *      -> Combined into a bounded Session Drift factor (max weight 25%) that
 *         gently eases `scanIntervalMs` over long sessions; never triggers
 *         abrupt reactions and strictly excluded whenever not READY.
 *
 * Non-medical positioning:
 *   This module performs fatigue-aware pacing for communication comfort only.
 *   It makes no medical, diagnostic, or clinical claims.
 * =========================================================================
 */

export const DEFAULT_COMFORT_PACE_CONFIG = Object.freeze({
  mode: 'comfort', // 'comfort' | 'fixed'
  baseScanIntervalMs: 1600,
  minScanIntervalMs: 1200,
  maxScanIntervalMs: 3000,
  baseMinSelectMs: 600,
  minSelectFloorMs: 600,
  maxSelectCeilingMs: 1000,
  emaAlpha: 0.25,
  scanHysteresisMs: 80,
  selectHysteresisMs: 35,
});

function clamp(v, lo, hi) {
  return Math.min(hi, Math.max(lo, v));
}

function clamp01(v) {
  return clamp(v, 0, 1);
}

export class ComfortPaceEngine {
  constructor(config = {}) {
    this.config = { ...DEFAULT_COMFORT_PACE_CONFIG, ...config };
    this.reset();
  }

  updateConfig(patch = {}) {
    if (!patch || typeof patch !== 'object') return;
    this.config = { ...this.config, ...patch };
    this.config.baseScanIntervalMs = clamp(
      Number(this.config.baseScanIntervalMs) || DEFAULT_COMFORT_PACE_CONFIG.baseScanIntervalMs,
      this.config.minScanIntervalMs,
      this.config.maxScanIntervalMs
    );
    this.config.baseMinSelectMs = clamp(
      Number(this.config.baseMinSelectMs) || DEFAULT_COMFORT_PACE_CONFIG.baseMinSelectMs,
      400,
      1200
    );
    if (this.config.mode === 'fixed') {
      this._currentScanMs = this.config.baseScanIntervalMs;
      this._currentSelectMs = this.config.baseMinSelectMs;
    }
  }

  setMode(mode) {
    this.config.mode = mode === 'fixed' ? 'fixed' : 'comfort';
    if (this.config.mode === 'fixed') {
      this._currentScanMs = this.config.baseScanIntervalMs;
      this._currentSelectMs = this.config.baseMinSelectMs;
    }
  }

  reset() {
    this._emaFastScore = 0;
    this._emaDurationScore = 0;
    this._emaSlowDrift = 0;
    this._currentScanMs = this.config.baseScanIntervalMs;
    this._currentSelectMs = this.config.baseMinSelectMs;
    this._sessionStartVitals = {
      breathingRate: null,
      pulseRate: null,
      hrvRmssd: null,
    };
  }

  /**
   * Optionally seed slow-signal session-start anchors from F2 calibration.
   */
  setSessionStartVitals({ breathingRate = null, pulseRate = null, hrvRmssd = null } = {}) {
    if (typeof breathingRate === 'number' && breathingRate > 4) {
      this._sessionStartVitals.breathingRate = breathingRate;
    }
    if (typeof pulseRate === 'number' && pulseRate > 35) {
      this._sessionStartVitals.pulseRate = pulseRate;
    }
    if (typeof hrvRmssd === 'number' && hrvRmssd > 5) {
      this._sessionStartVitals.hrvRmssd = hrvRmssd;
    }
  }

  /**
   * Evaluate Comfort Pace outputs from currently READY signals only.
   *
   * @param {object} inputs
   * @param {object} inputs.blinkStats Output of BlinkStatsTracker.getStats()
   * @param {object} [inputs.breathingIrregularity] Output of BreathingIrregularityDetector.getMetrics()
   * @param {object} [inputs.readiness] Output of ReadinessTracker.getSnapshot()
   */
  evaluate({ blinkStats = null, breathingIrregularity = null, readiness = null } = {}) {
    const cfg = this.config;

    if (cfg.mode === 'fixed') {
      this._currentScanMs = cfg.baseScanIntervalMs;
      this._currentSelectMs = cfg.baseMinSelectMs;
      return {
        mode: 'fixed',
        scanIntervalMs: Math.round(this._currentScanMs),
        minSelectMs: Math.round(this._currentSelectMs),
        comfortIndex: 0,
        activeSignals: [],
        excludedSignals: this._collectExcludedSignals(readiness, blinkStats),
        drivers: [],
        explanation: `Fixed Pace locked manually · Scan ${(this._currentScanMs / 1000).toFixed(1)}s · Long-blink ${(this._currentSelectMs / 1000).toFixed(2)}s`,
      };
    }

    const activeSignals = [];
    const drivers = [];

    // -------- 1. FAST SIGNALS (Primary) --------
    let fastWeightedSum = 0;
    let fastWeightTotal = 0;
    let durationRawScore = 0;
    let undoSelectMargin = 0;

    if (blinkStats?.durationReady && typeof blinkStats.durationDeltaPct === 'number') {
      // +10% -> starts easing; +80% -> full protective slowdown
      durationRawScore = clamp01((blinkStats.durationDeltaPct - 8) / 72);
      fastWeightedSum += durationRawScore * 0.45;
      fastWeightTotal += 0.45;
      activeSignals.push('blink_duration');
      if (blinkStats.durationDeltaPct >= 12) {
        drivers.push(`blink duration +${Math.round(blinkStats.durationDeltaPct)}% vs baseline`);
      }
    }

    if (blinkStats?.rateReady && typeof blinkStats.rateDeltaPct === 'number') {
      // +15% -> starts easing; +90% -> full contribution
      const rateScore = clamp01((blinkStats.rateDeltaPct - 12) / 78);
      fastWeightedSum += rateScore * 0.30;
      fastWeightTotal += 0.30;
      activeSignals.push('blink_rate');
      if (blinkStats.rateDeltaPct >= 18) {
        drivers.push(`blink rate +${Math.round(blinkStats.rateDeltaPct)}% vs baseline`);
      }
    }

    if (typeof blinkStats?.recentUndoCount === 'number' && blinkStats.recentUndoCount > 0) {
      const undoScore = clamp01(blinkStats.recentUndoCount / 3);
      fastWeightedSum += undoScore * 0.25;
      fastWeightTotal += 0.25;
      undoSelectMargin = undoScore * 0.25;
      activeSignals.push('recent_undo');
      drivers.push(`${blinkStats.recentUndoCount} recent undo(s)`);
    }

    if (
      readiness?.breathing?.ready &&
      breathingIrregularity?.ready &&
      typeof breathingIrregularity.irregularityScore === 'number'
    ) {
      const brScore = clamp01(breathingIrregularity.irregularityScore);
      fastWeightedSum += brScore * 0.20;
      fastWeightTotal += 0.20;
      activeSignals.push('breathing_irregularity');
      if (brScore >= 0.3) {
        drivers.push(`breathing rhythm variability ${Math.round(brScore * 100)}%`);
      }
    }

    const rawFastScore = fastWeightTotal > 0 ? fastWeightedSum / fastWeightTotal : 0;

    // -------- 2. SLOW SIGNALS (Secondary — Session Drift only when stable) --------
    let slowWeightedSum = 0;
    let slowWeightTotal = 0;

    if (readiness?.breathing?.ready && typeof readiness.breathing.rate === 'number') {
      const val = readiness.breathing.rate;
      if (this._sessionStartVitals.breathingRate === null) {
        this._sessionStartVitals.breathingRate = val;
      } else {
        const pct = Math.abs(val - this._sessionStartVitals.breathingRate) / Math.max(8, this._sessionStartVitals.breathingRate);
        const drift = clamp01((pct - 0.12) / 0.35);
        slowWeightedSum += drift * 0.35;
        slowWeightTotal += 0.35;
        activeSignals.push('breathing_rate_drift');
        if (drift >= 0.35) drivers.push('breathing session drift');
      }
    }

    if (readiness?.pulse?.ready && typeof readiness.pulse.value === 'number') {
      const val = readiness.pulse.value;
      if (this._sessionStartVitals.pulseRate === null) {
        this._sessionStartVitals.pulseRate = val;
      } else {
        const pct = Math.abs(val - this._sessionStartVitals.pulseRate) / Math.max(45, this._sessionStartVitals.pulseRate);
        const drift = clamp01((pct - 0.10) / 0.25);
        slowWeightedSum += drift * 0.30;
        slowWeightTotal += 0.30;
        activeSignals.push('pulse_drift');
        if (drift >= 0.35) drivers.push('pulse session drift');
      }
    }

    if (readiness?.hrv?.ready && typeof readiness.hrv.rmssd === 'number') {
      const val = readiness.hrv.rmssd;
      if (this._sessionStartVitals.hrvRmssd === null) {
        this._sessionStartVitals.hrvRmssd = val;
      } else {
        // Track downward HRV drift relative to the user's own session start.
        const dropPct = (this._sessionStartVitals.hrvRmssd - val) / Math.max(10, this._sessionStartVitals.hrvRmssd);
        const drift = clamp01((dropPct - 0.12) / 0.35);
        slowWeightedSum += drift * 0.35;
        slowWeightTotal += 0.35;
        activeSignals.push('hrv_drift');
        if (drift >= 0.35) drivers.push('HRV session drift');
      }
    }

    const rawSlowDrift = slowWeightTotal > 0 ? slowWeightedSum / slowWeightTotal : 0;

    // -------- 3. EMA SMOOTHING --------
    const alpha = cfg.emaAlpha;
    this._emaFastScore = alpha * rawFastScore + (1 - alpha) * this._emaFastScore;
    this._emaDurationScore = alpha * durationRawScore + (1 - alpha) * this._emaDurationScore;
    this._emaSlowDrift = (alpha * 0.5) * rawSlowDrift + (1 - alpha * 0.5) * this._emaSlowDrift;

    // Combined fatigue-aware pacing index (0 = fresh baseline, 1 = maximum gentle slowdown).
    const combinedScore =
      slowWeightTotal > 0
        ? clamp01(this._emaFastScore * 0.78 + this._emaSlowDrift * 0.22)
        : clamp01(this._emaFastScore);

    // -------- 4. TARGET OUTPUTS + HYSTERESIS DEADBAND --------
    const scanHeadroom = Math.max(0, cfg.maxScanIntervalMs - cfg.baseScanIntervalMs);
    const targetScanMs = clamp(
      cfg.baseScanIntervalMs + combinedScore * scanHeadroom,
      cfg.minScanIntervalMs,
      cfg.maxScanIntervalMs
    );

    // minSelectMs is specifically driven by blink duration + undo safety margin (600 -> 1000ms).
    const selectDriver = clamp01(this._emaDurationScore * 0.85 + undoSelectMargin);
    const selectBase = Math.max(cfg.minSelectFloorMs, cfg.baseMinSelectMs);
    const selectHeadroom = Math.max(0, cfg.maxSelectCeilingMs - selectBase);
    const targetSelectMs = clamp(
      selectBase + selectDriver * selectHeadroom,
      cfg.minSelectFloorMs,
      cfg.maxSelectCeilingMs
    );

    if (Math.abs(targetScanMs - this._currentScanMs) >= cfg.scanHysteresisMs) {
      this._currentScanMs = targetScanMs;
    }
    if (Math.abs(targetSelectMs - this._currentSelectMs) >= cfg.selectHysteresisMs) {
      this._currentSelectMs = targetSelectMs;
    }

    const scanSec = (this._currentScanMs / 1000).toFixed(1);
    const selectSec = (this._currentSelectMs / 1000).toFixed(2);
    const excludedSignals = this._collectExcludedSignals(readiness, blinkStats);

    let explanation;
    if (activeSignals.length === 0) {
      explanation = `Comfort Pace warming up · Scan ${scanSec}s · Long-blink ${selectSec}s (collecting natural blink baseline)`;
    } else if (drivers.length > 0 && combinedScore >= 0.15) {
      explanation = `Comfort Pace active · Scan ${scanSec}s · Long-blink ${selectSec}s (${drivers.slice(0, 2).join(', ')})`;
    } else {
      explanation = `Comfort Pace steady · Scan ${scanSec}s · Long-blink ${selectSec}s (within personal baseline)`;
    }

    return {
      mode: 'comfort',
      scanIntervalMs: Math.round(this._currentScanMs),
      minSelectMs: Math.round(this._currentSelectMs),
      comfortIndex: Number(combinedScore.toFixed(3)),
      fastScore: Number(this._emaFastScore.toFixed(3)),
      slowDriftScore: Number(this._emaSlowDrift.toFixed(3)),
      activeSignals,
      excludedSignals,
      drivers,
      explanation,
    };
  }

  _collectExcludedSignals(readiness, blinkStats) {
    const excluded = [];
    if (!blinkStats?.rateReady) excluded.push('blink_rate');
    if (!blinkStats?.durationReady) excluded.push('blink_duration');
    if (!readiness?.breathing?.ready) excluded.push('breathing');
    if (!readiness?.pulse?.ready) excluded.push('pulse');
    if (!readiness?.hrv?.ready) excluded.push('hrv');
    return excluded;
  }
}
