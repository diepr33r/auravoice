/**
 * Comfort Pace Engine (F5 — Selection-Difficulty Pacing).
 *
 * Explicit Signal-to-Parameter Mapping (Single @smartspectra/node-sdk pipeline):
 * =========================================================================
 * FAST PACING PROXIES (Primary — act before accidental selections happen):
 *   1. Blink-Timing Shift vs F2 Baseline (blinkStats.durationDeltaPct)
 *      -> Gently raises `minSelectMs` within a safe ergonomic ceiling
 *         (600ms -> 800ms, preserving a >= 2200ms margin below the 3000ms
 *         pause hold) and primarily slows `scanIntervalMs` (1200ms -> 3000ms).
 *   2. Blink-Rate Shift vs F2 Baseline (blinkStats.rateDeltaPct)
 *      -> Increases the pacing index -> smoothly slows `scanIntervalMs`.
 *   3. Undo Cluster (blinkStats.recentUndoCount, 120s rolling window)
 *      -> Slows `scanIntervalMs` and adds a modest safety margin to `minSelectMs`.
 *   4. Breathing Steadiness (breathingIrregularity.irregularityScore)
 *      -> ONLY included when Full Vitals Mode is active AND breathing is READY;
 *         contributes to slowing `scanIntervalMs`.
 *
 * SLOW PACING PROXIES (Secondary — gradual Session Drift vs user's session start):
 *   5. Breathing Rate Session Drift (ONLY when readiness.breathing.ready === true)
 *   6. Pulse Rate Session Drift     (ONLY when readiness.pulse.ready === true)
 *   7. HRV RMSSD Session Drift      (ONLY when readiness.hrv.ready === true)
 *      -> Combined into a bounded Session Drift factor (max weight 22%) that
 *         gently eases `scanIntervalMs` over extended sessions; strictly
 *         excluded whenever not READY (zero fabricated values).
 *
 * Non-medical positioning:
 *   This module performs selection-difficulty pacing for hands-free
 *   communication ergonomics only, and makes no medical or diagnostic claims.
 * =========================================================================
 */

export const DEFAULT_COMFORT_PACE_CONFIG = Object.freeze({
  mode: 'comfort', // 'comfort' | 'fixed'
  baseScanIntervalMs: 1600,
  minScanIntervalMs: 1200,
  maxScanIntervalMs: 3000,
  baseMinSelectMs: 600,
  minSelectFloorMs: 600,
  maxSelectCeilingMs: 800,
  emaAlpha: 0.25,
  scanHysteresisMs: 80,
  selectHysteresisMs: 25,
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
      this.resetSmoothing();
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
   * Reset EMA smoothing & active scan/hold outputs back to base between ABBA
   * Test Mode blocks while strictly preserving `_sessionStartVitals` anchors.
   */
  resetSmoothing() {
    this._emaFastScore = 0;
    this._emaDurationScore = 0;
    this._emaSlowDrift = 0;
    this._currentScanMs = this.config.baseScanIntervalMs;
    this._currentSelectMs = this.config.baseMinSelectMs;
  }

  /**
   * Optionally seed slow-signal session-start anchors from F2 calibration.
   */
  setSessionStartVitals({ breathingRate = null, pulseRate = null, hrvRmssd = null } = {}) {
    if (typeof breathingRate === 'number' && Number.isFinite(breathingRate) && breathingRate > 4) {
      this._sessionStartVitals.breathingRate = breathingRate;
    }
    if (typeof pulseRate === 'number' && Number.isFinite(pulseRate) && pulseRate > 35) {
      this._sessionStartVitals.pulseRate = pulseRate;
    }
    if (typeof hrvRmssd === 'number' && Number.isFinite(hrvRmssd) && hrvRmssd > 5) {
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
      const scanSec = (this._currentScanMs / 1000).toFixed(1);
      const selectSec = (this._currentSelectMs / 1000).toFixed(2);
      return {
        mode: 'fixed',
        scanIntervalMs: Math.round(this._currentScanMs),
        minSelectMs: Math.round(this._currentSelectMs),
        comfortAdjusted: false,
        comfortIndex: 0,
        activeSignals: [],
        excludedSignals: this._collectExcludedSignals(readiness, blinkStats),
        drivers: [],
        explanation: `Fixed Pace locked manually · Scan ${scanSec}s · Hold ${selectSec}s`,
      };
    }

    const activeSignals = [];
    const drivers = [];

    // -------- 1. FAST PACING PROXIES (Primary) --------
    let fastWeightedSum = 0;
    let fastWeightTotal = 0;
    let durationRawScore = 0;
    let undoSelectMargin = 0;

    if (blinkStats?.durationReady && Number.isFinite(blinkStats.durationDeltaPct)) {
      // +8% -> starts easing; +80% -> full scan slowdown contribution
      durationRawScore = clamp01((blinkStats.durationDeltaPct - 8) / 72);
      fastWeightedSum += durationRawScore * 0.45;
      fastWeightTotal += 0.45;
      activeSignals.push('blink_duration');
      if (blinkStats.durationDeltaPct >= 12) {
        drivers.push(`blink-timing shift +${Math.round(blinkStats.durationDeltaPct)}%`);
      }
    }

    if (blinkStats?.rateReady && Number.isFinite(blinkStats.rateDeltaPct)) {
      // +12% -> starts easing; +90% -> full contribution
      const rateScore = clamp01((blinkStats.rateDeltaPct - 12) / 78);
      fastWeightedSum += rateScore * 0.30;
      fastWeightTotal += 0.30;
      activeSignals.push('blink_rate');
      if (blinkStats.rateDeltaPct >= 18) {
        drivers.push(`blink-rate shift +${Math.round(blinkStats.rateDeltaPct)}%`);
      }
    }

    if (Number.isFinite(blinkStats?.recentUndoCount) && blinkStats.recentUndoCount > 0) {
      const undoScore = clamp01(blinkStats.recentUndoCount / 3);
      fastWeightedSum += undoScore * 0.25;
      fastWeightTotal += 0.25;
      undoSelectMargin = undoScore * 0.25;
      activeSignals.push('recent_undo');
      drivers.push(`Undo cluster (${blinkStats.recentUndoCount})`);
    }

    if (
      readiness?.breathing?.ready &&
      breathingIrregularity?.ready &&
      Number.isFinite(breathingIrregularity.irregularityScore)
    ) {
      const brScore = clamp01(breathingIrregularity.irregularityScore);
      fastWeightedSum += brScore * 0.20;
      fastWeightTotal += 0.20;
      activeSignals.push('breathing_steadiness');
      if (brScore >= 0.3) {
        drivers.push(`breathing steadiness ${Math.round(brScore * 100)}%`);
      }
    }

    const rawFastScore = fastWeightTotal > 0 ? clamp01(fastWeightedSum / fastWeightTotal) : 0;

    // -------- 2. SLOW PACING PROXIES (Secondary — Session Drift only when READY) --------
    let slowWeightedSum = 0;
    let slowWeightTotal = 0;

    if (
      readiness?.breathing?.ready &&
      Number.isFinite(readiness.breathing.rate) &&
      readiness.breathing.rate > 0
    ) {
      const val = readiness.breathing.rate;
      const anchor = this._sessionStartVitals.breathingRate;
      if (!Number.isFinite(anchor) || anchor <= 0) {
        this._sessionStartVitals.breathingRate = val;
      } else {
        const pct = Math.abs(val - anchor) / Math.max(8, anchor);
        const drift = clamp01((pct - 0.12) / 0.35);
        if (Number.isFinite(drift)) {
          slowWeightedSum += drift * 0.35;
          slowWeightTotal += 0.35;
          activeSignals.push('breathing_rate_drift');
          if (drift >= 0.35) drivers.push('breathing session drift');
        }
      }
    }

    if (
      readiness?.pulse?.ready &&
      Number.isFinite(readiness.pulse.value) &&
      readiness.pulse.value > 0
    ) {
      const val = readiness.pulse.value;
      const anchor = this._sessionStartVitals.pulseRate;
      if (!Number.isFinite(anchor) || anchor <= 0) {
        this._sessionStartVitals.pulseRate = val;
      } else {
        const pct = Math.abs(val - anchor) / Math.max(45, anchor);
        const drift = clamp01((pct - 0.10) / 0.25);
        if (Number.isFinite(drift)) {
          slowWeightedSum += drift * 0.30;
          slowWeightTotal += 0.30;
          activeSignals.push('pulse_drift');
          if (drift >= 0.35) drivers.push('pulse session drift');
        }
      }
    }

    if (
      readiness?.hrv?.ready &&
      Number.isFinite(readiness.hrv.rmssd) &&
      readiness.hrv.rmssd > 0
    ) {
      const val = readiness.hrv.rmssd;
      const anchor = this._sessionStartVitals.hrvRmssd;
      if (!Number.isFinite(anchor) || anchor <= 0) {
        this._sessionStartVitals.hrvRmssd = val;
      } else {
        // Track downward HRV session drift relative to the user's own session start.
        const dropPct = (anchor - val) / Math.max(10, anchor);
        const drift = clamp01((dropPct - 0.12) / 0.35);
        if (Number.isFinite(drift)) {
          slowWeightedSum += drift * 0.35;
          slowWeightTotal += 0.35;
          activeSignals.push('hrv_drift');
          if (drift >= 0.35) drivers.push('HRV session drift');
        }
      }
    }

    const rawSlowDrift = slowWeightTotal > 0 ? clamp01(slowWeightedSum / slowWeightTotal) : 0;

    // -------- 3. EMA SMOOTHING (NaN-safe) --------
    const alpha = Number.isFinite(cfg.emaAlpha) ? cfg.emaAlpha : 0.25;
    const prevFast = Number.isFinite(this._emaFastScore) ? this._emaFastScore : 0;
    const prevDur = Number.isFinite(this._emaDurationScore) ? this._emaDurationScore : 0;
    const prevSlow = Number.isFinite(this._emaSlowDrift) ? this._emaSlowDrift : 0;

    this._emaFastScore = clamp01(alpha * rawFastScore + (1 - alpha) * prevFast);
    this._emaDurationScore = clamp01(alpha * durationRawScore + (1 - alpha) * prevDur);
    this._emaSlowDrift = clamp01((alpha * 0.5) * rawSlowDrift + (1 - alpha * 0.5) * prevSlow);

    // Combined selection-difficulty pacing index (0 = personal baseline, 1 = gentle maximum slowdown).
    const combinedScore =
      slowWeightTotal > 0
        ? clamp01(this._emaFastScore * 0.78 + this._emaSlowDrift * 0.22)
        : clamp01(this._emaFastScore);

    // -------- 4. TARGET OUTPUTS + HYSTERESIS DEADBAND --------
    // Primary adaptation lives in scanIntervalMs (1200ms -> 3000ms) to keep holds comfortable.
    const scanHeadroom = Math.max(0, cfg.maxScanIntervalMs - cfg.baseScanIntervalMs);
    const targetScanMs = clamp(
      cfg.baseScanIntervalMs + combinedScore * scanHeadroom,
      cfg.minScanIntervalMs,
      cfg.maxScanIntervalMs
    );

    // minSelectMs honors user's baseMinSelectMs slider (400..1200ms) as floor.
    // Default ergonomic ceiling is 800ms for base <= 600ms, or 850ms when base > 600ms
    // (e.g. default 700ms -> 850ms headroom while keeping >= 2150ms margin below 3000ms pause).
    const selectDriver = clamp01(this._emaDurationScore * 0.8 + undoSelectMargin);
    const selectBase = cfg.baseMinSelectMs;
    const dynamicCeiling = selectBase > 600 ? Math.max(cfg.maxSelectCeilingMs, 850) : cfg.maxSelectCeilingMs;
    const selectCeiling = Math.max(selectBase, dynamicCeiling);
    const selectHeadroom = Math.max(0, selectCeiling - selectBase);
    const targetSelectMs = clamp(
      selectBase + selectDriver * selectHeadroom,
      selectBase,
      selectCeiling
    );

    if (!Number.isFinite(this._currentScanMs)) this._currentScanMs = cfg.baseScanIntervalMs;
    if (!Number.isFinite(this._currentSelectMs)) this._currentSelectMs = selectBase;

    // Clean baseline recovery: once inputs return to baseline and EMA settles near zero,
    // snap cleanly to base values instead of sticking inside the hysteresis deadband.
    if (rawFastScore === 0 && rawSlowDrift === 0 && combinedScore < 0.03) {
      this._currentScanMs = cfg.baseScanIntervalMs;
      this._currentSelectMs = selectBase;
    } else if (Math.abs(targetScanMs - this._currentScanMs) >= cfg.scanHysteresisMs) {
      this._currentScanMs = targetScanMs;
    }

    if (durationRawScore === 0 && undoSelectMargin === 0 && selectDriver < 0.03) {
      this._currentSelectMs = selectBase;
    } else if (Math.abs(targetSelectMs - this._currentSelectMs) >= cfg.selectHysteresisMs) {
      this._currentSelectMs = targetSelectMs;
    }

    const roundedScanMs = Math.round(this._currentScanMs);
    const roundedSelectMs = Math.round(this._currentSelectMs);
    const comfortAdjusted =
      Math.abs(roundedScanMs - Math.round(cfg.baseScanIntervalMs)) >= cfg.scanHysteresisMs ||
      Math.abs(roundedSelectMs - Math.round(cfg.baseMinSelectMs)) >= cfg.selectHysteresisMs;

    const scanSec = (roundedScanMs / 1000).toFixed(1);
    const selectSec = (roundedSelectMs / 1000).toFixed(2);
    const excludedSignals = this._collectExcludedSignals(readiness, blinkStats);

    let explanation;
    if (activeSignals.length === 0) {
      explanation = `Comfort Pace warming up · Scan ${scanSec}s · Hold ${selectSec}s (collecting blink-timing baseline)`;
    } else if (drivers.length > 0 && (combinedScore >= 0.15 || comfortAdjusted)) {
      explanation = `Comfort Pace active · Scan ${scanSec}s · Hold ${selectSec}s (${drivers.slice(0, 2).join(', ')})`;
    } else {
      explanation = `Comfort Pace steady · Scan ${scanSec}s · Hold ${selectSec}s (within personal baseline)`;
    }

    return {
      mode: 'comfort',
      scanIntervalMs: roundedScanMs,
      minSelectMs: roundedSelectMs,
      comfortAdjusted,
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
