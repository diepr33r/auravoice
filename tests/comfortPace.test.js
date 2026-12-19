import test from 'node:test';
import assert from 'node:assert/strict';
import { ComfortPaceEngine } from '../src/pace/comfortPace.js';
import { CalibrationSession } from '../src/pace/calibration.js';
import { ReadinessTracker, SIGNAL_STATUS } from '../src/detectors/readinessTracker.js';
import { BlinkStatsTracker } from '../src/detectors/blinkStats.js';
import { BreathingIrregularityDetector } from '../src/detectors/breathingIrregularity.js';

test('ReadinessTracker enforces FACE_ONLY_MODE vs WARMING_UP vs READY vs NO_FACE', () => {
  const tracker = new ReadinessTracker({ metricsMode: 'face', fastStaleMs: 3000 });
  tracker.updateValidation({ ok: true, codeName: 'kOk', timestampMs: 1000 });

  const s1 = tracker.updateFrame({
    timestampMs: 1000,
    ear: 0.23,
    landmarksStable: true,
    expressions: { stable: true, scores: { NEUTRAL: 80 } },
    breathingRate: { value: 16, stable: true, confidence: 60 },
  });

  assert.equal(s1.ear.status, SIGNAL_STATUS.READY);
  assert.equal(s1.expressions.status, SIGNAL_STATUS.READY);
  assert.equal(s1.breathing.status, SIGNAL_STATUS.FACE_ONLY_MODE);
  assert.equal(s1.pulse.status, SIGNAL_STATUS.FACE_ONLY_MODE);
  assert.equal(s1.hrv.status, SIGNAL_STATUS.FACE_ONLY_MODE);

  // Switch to Full Vitals mode: unstable vitals remain WARMING_UP and values are null
  tracker.setMetricsMode('all');
  const s2 = tracker.updateFrame({
    timestampMs: 2000,
    ear: 0.22,
    landmarksStable: true,
    breathingRate: { value: 18, stable: false, confidence: 20 },
    pulseRate: { value: 78, stable: true, confidence: 85 },
    hrv: { rmssd: 42, stable: false, confidence: 10 },
  });
  assert.equal(s2.breathing.status, SIGNAL_STATUS.WARMING_UP);
  assert.equal(s2.breathing.rate, null);
  assert.equal(s2.pulse.status, SIGNAL_STATUS.READY);
  assert.equal(s2.pulse.value, 78);
  assert.equal(s2.hrv.status, SIGNAL_STATUS.WARMING_UP);
  assert.equal(s2.hrv.rmssd, null);

  // Face disappears -> NO_FACE
  tracker.updateValidation({ ok: false, codeName: 'kNoFaceFound', timestampMs: 6000 });
  const s3 = tracker.getSnapshot(6000);
  assert.equal(s3.ear.status, SIGNAL_STATUS.NO_FACE);
});

test('ComfortPaceEngine strictly excludes non-ready signals and keeps outputs steady at baseline', () => {
  const pace = new ComfortPaceEngine({
    mode: 'comfort',
    baseScanIntervalMs: 1600,
    baseMinSelectMs: 600,
  });

  const out = pace.evaluate({
    blinkStats: {
      rateReady: false,
      durationReady: false,
      blinkRatePerMin: null,
      avgBlinkDurationMs: null,
      rateDeltaPct: null,
      durationDeltaPct: null,
      recentUndoCount: 0,
    },
    breathingIrregularity: { ready: false, irregularityScore: 0.99 },
    readiness: {
      breathing: { ready: false, rate: 30 },
      pulse: { ready: false, value: 120 },
      hrv: { ready: false, rmssd: 5 },
    },
  });

  assert.equal(out.scanIntervalMs, 1600);
  assert.equal(out.minSelectMs, 600);
  assert.deepEqual(out.activeSignals, []);
  assert.ok(out.excludedSignals.includes('breathing'));
  assert.ok(out.excludedSignals.includes('pulse'));
  assert.ok(out.excludedSignals.includes('hrv'));
});

test('ComfortPaceEngine smoothly slows scanIntervalMs and bounds minSelectMs <= 800ms with non-medical vocabulary', () => {
  const pace = new ComfortPaceEngine({
    mode: 'comfort',
    baseScanIntervalMs: 1600,
    maxScanIntervalMs: 3000,
    baseMinSelectMs: 600,
    emaAlpha: 0.25,
    scanHysteresisMs: 80,
    selectHysteresisMs: 25,
  });

  // Verify ergonomic 800ms hold ceiling default (leaves >= 2200ms margin below 3000ms pause)
  assert.equal(pace.config.maxSelectCeilingMs, 800);

  const shiftInputs = {
    blinkStats: {
      rateReady: true,
      durationReady: true,
      blinkRatePerMin: 28,
      avgBlinkDurationMs: 360,
      rateDeltaPct: 75,
      durationDeltaPct: 64,
      recentUndoCount: 2,
    },
    readiness: {
      breathing: { ready: false },
      pulse: { ready: false },
      hrv: { ready: false },
    },
  };

  // Evaluate repeatedly to verify smooth EMA ramp rather than an instant jump to max
  const first = pace.evaluate(shiftInputs);
  assert.ok(first.scanIntervalMs < 2400, 'First EMA tick should ramp smoothly, not jump to ceiling');

  let latest = first;
  for (let i = 0; i < 12; i += 1) {
    latest = pace.evaluate(shiftInputs);
  }

  assert.ok(latest.scanIntervalMs >= 2200 && latest.scanIntervalMs <= 3000);
  assert.ok(latest.minSelectMs >= 700 && latest.minSelectMs <= 800);
  assert.equal(latest.comfortAdjusted, true);
  assert.ok(latest.activeSignals.includes('blink_duration'));
  assert.ok(latest.activeSignals.includes('blink_rate'));
  assert.ok(latest.activeSignals.includes('recent_undo'));
  assert.match(latest.explanation, /Comfort Pace active/);
  assert.match(latest.explanation, /blink-timing shift/);
  // Verify strict non-medical vocabulary
  assert.doesNotMatch(
    latest.explanation.toLowerCase(),
    /stress|diagnos|patient|medical|fatigue detection|health status|abnormal/
  );

  // Tiny jitter within hysteresis deadband must NOT oscillate outputs
  const prevScan = latest.scanIntervalMs;
  const jittered = pace.evaluate({
    ...shiftInputs,
    blinkStats: { ...shiftInputs.blinkStats, durationDeltaPct: 62, rateDeltaPct: 73 },
  });
  assert.equal(jittered.scanIntervalMs, prevScan);
});

test('ComfortPaceEngine Fixed Pace lock overrides all fatigue signals immediately', () => {
  const pace = new ComfortPaceEngine({
    mode: 'comfort',
    baseScanIntervalMs: 1500,
    baseMinSelectMs: 600,
  });

  const highFatigue = {
    blinkStats: {
      rateReady: true,
      durationReady: true,
      rateDeltaPct: 100,
      durationDeltaPct: 90,
      recentUndoCount: 3,
    },
  };

  for (let i = 0; i < 8; i += 1) pace.evaluate(highFatigue);
  assert.ok(pace.evaluate(highFatigue).scanIntervalMs > 2000);

  // Lock to Fixed Pace manually
  pace.setMode('fixed');
  const locked = pace.evaluate(highFatigue);
  assert.equal(locked.mode, 'fixed');
  assert.equal(locked.scanIntervalMs, 1500);
  assert.equal(locked.minSelectMs, 600);
  assert.match(locked.explanation, /Fixed Pace locked manually/);
});

test('ComfortPaceEngine incorporates READY slow vitals Session Drift without faking missing signals', () => {
  const pace = new ComfortPaceEngine({
    mode: 'comfort',
    baseScanIntervalMs: 1600,
    baseMinSelectMs: 600,
  });
  pace.setSessionStartVitals({ breathingRate: 14, pulseRate: 70, hrvRmssd: 50 });

  const driftingVitals = {
    blinkStats: {
      rateReady: true,
      durationReady: true,
      rateDeltaPct: 25,
      durationDeltaPct: 20,
      recentUndoCount: 0,
    },
    readiness: {
      breathing: { ready: true, rate: 20 },
      pulse: { ready: true, value: 88 },
      hrv: { ready: true, rmssd: 28 },
    },
  };

  let out;
  for (let i = 0; i < 12; i += 1) out = pace.evaluate(driftingVitals);

  assert.ok(out.slowDriftScore > 0.3);
  assert.ok(out.activeSignals.includes('breathing_rate_drift'));
  assert.ok(out.activeSignals.includes('pulse_drift'));
  assert.ok(out.activeSignals.includes('hrv_drift'));
});

test('BlinkStatsTracker & BreathingIrregularityDetector compute valid rolling metrics', () => {
  const stats = new BlinkStatsTracker({
    baseline: { baselineBlinkRatePerMin: 15, baselineBlinkDurationMs: 200 },
    minObservationMs: 10_000,
  });
  stats.tick(0);
  // 5 blinks of 300ms over 15s -> 20/min (+33%), 300ms (+50%)
  for (let i = 1; i <= 5; i += 1) {
    stats.recordNaturalBlink(300, i * 3000);
  }
  stats.recordUndo(14000);

  const snap = stats.getStats(15_000);
  assert.equal(snap.rateReady, true);
  assert.equal(snap.durationReady, true);
  assert.equal(Math.round(snap.blinkRatePerMin), 20);
  assert.equal(Math.round(snap.avgBlinkDurationMs), 300);
  assert.equal(snap.recentUndoCount, 1);

  const br = new BreathingIrregularityDetector({ minSamples: 30, baselineAmplitude: 2.0 });
  // Unstable samples ignored
  assert.equal(br.update({ value: 1.0, stable: false }, 1000).ready, false);
  // Feed 60 stable oscillating samples
  for (let i = 0; i < 60; i += 1) {
    br.update({ value: Math.sin(i * 0.25), stable: true }, 1000 + i * 100);
  }
  const brMetrics = br.getMetrics(7000);
  assert.equal(brMetrics.ready, true);
  assert.ok(brMetrics.amplitude > 1.5);
});

test('CalibrationSession derives personalized EAR thresholds and falls back safely if Stage 2 lacks closures', () => {
  const cal = new CalibrationSession({ durationMs: 10_000 });
  cal.start(10_000, 1000);

  // Stage 1 (0..7.5s): open eyes ~0.24 + 2 natural blinks
  for (let t = 1000; t < 8500; t += 100) {
    cal.ingestFrame({ ear: 0.24, sdkBlinking: false }, t);
  }
  cal.recordNaturalBlink(210, 3000);
  cal.recordNaturalBlink(230, 6000);

  // Stage 2 (7.5..10s): firm closures down to 0.045
  let done = null;
  for (let t = 8500; t <= 11000; t += 100) {
    const closed = t >= 9000 && t <= 9800;
    const step = cal.ingestFrame({ ear: closed ? 0.045 : 0.24, sdkBlinking: closed }, t);
    if (step.completed) done = step.result;
  }

  assert.ok(done !== null);
  assert.equal(done.usedPersonalizedEar, true);
  assert.ok(done.closeThreshold >= 0.095 && done.closeThreshold <= 0.130);
  assert.ok(done.openThreshold > done.closeThreshold);
  assert.equal(done.baselineBlinkDurationMs, 220);

  // Fallback check: if user kept eyes open throughout Stage 2, fall back to 0.110 / 0.140
  const calFallback = new CalibrationSession({ durationMs: 10_000 });
  calFallback.start(10_000, 1000);
  let fb = null;
  for (let t = 1000; t <= 11000; t += 100) {
    const step = calFallback.ingestFrame({ ear: 0.23, sdkBlinking: false }, t);
    if (step.completed) fb = step.result;
  }
  assert.equal(fb.usedPersonalizedEar, false);
  assert.equal(fb.closeThreshold, 0.110);
  assert.equal(fb.openThreshold, 0.140);
});

test('ABBA block isolation: clearUndos() & resetSmoothing() prevent carryover while preserving blinks & vitals anchor', () => {
  const stats = new BlinkStatsTracker({
    baseline: { baselineBlinkRatePerMin: 15, baselineBlinkDurationMs: 200 },
    minObservationMs: 10_000,
  });
  stats.tick(0);
  stats.recordNaturalBlink(210, 4000);
  stats.recordNaturalBlink(220, 8000);
  stats.recordNaturalBlink(205, 12000);
  stats.recordUndo(12500);
  stats.recordUndo(13000);
  assert.equal(stats.getStats(13500).recentUndoCount, 2);

  const pace = new ComfortPaceEngine({ mode: 'comfort', baseScanIntervalMs: 1600, baseMinSelectMs: 600 });
  pace.setSessionStartVitals({ breathingRate: 14, pulseRate: 70, hrvRmssd: 50 });

  for (let i = 0; i < 10; i += 1) {
    pace.evaluate({ blinkStats: stats.getStats(13500) });
  }
  assert.ok(pace.evaluate({ blinkStats: stats.getStats(13500) }).scanIntervalMs > 1600);

  // Prepare next ABBA block: clear Undos & EMA smoothing ONLY
  stats.clearUndos();
  pace.resetSmoothing();

  const nextSnap = stats.getStats(14000);
  assert.equal(nextSnap.recentUndoCount, 0, 'Undos must be cleared between blocks');
  assert.equal(nextSnap.blinkCountInWindow, 3, 'Rolling 60s natural blinks must be preserved');
  assert.equal(pace._sessionStartVitals.pulseRate, 70, 'Session vitals anchor must be preserved');

  const freshEval = pace.evaluate({ blinkStats: nextSnap });
  assert.equal(freshEval.scanIntervalMs, 1600, 'EMA carryover must be cleared at block start');
  assert.equal(freshEval.minSelectMs, 600);
});

test('ReadinessTracker expires stale vitals after slowStaleMs and drops immediately on kNoFaceFound / kChestNotVisible', () => {
  const tracker = new ReadinessTracker({ metricsMode: 'all', fastStaleMs: 4000, slowStaleMs: 18000 });
  tracker.updateValidation({ ok: true, codeName: 'kOk', timestampMs: 1000 });

  // Receive fresh vitals at t = 1000ms
  const r1 = tracker.updateFrame({
    timestampMs: 1000,
    ear: 0.23,
    landmarksStable: true,
    expressions: { stable: true, scores: { NEUTRAL: 90 } },
    breathingRate: { value: 15, stable: true, confidence: 80 },
    breathingTrace: { value: 0.5, stable: true },
    pulseRate: { value: 72, stable: true, confidence: 90 },
    hrv: { rmssd: 45, stable: true, confidence: 80 },
  });
  assert.equal(r1.breathing.ready, true);
  assert.equal(r1.pulse.ready, true);
  assert.equal(r1.hrv.ready, true);

  // Keep sending face-only frames with NULL vitals (no stale caching) past slowStaleMs (t = 20000ms)
  const rStale = tracker.updateFrame({
    timestampMs: 20000,
    ear: 0.23,
    landmarksStable: true,
    expressions: { stable: true, scores: { NEUTRAL: 90 } },
    breathingRate: null,
    breathingTrace: null,
    pulseRate: null,
    hrv: null,
  });
  assert.equal(rStale.ear.ready, true);
  assert.equal(rStale.breathing.status, SIGNAL_STATUS.WARMING_UP);
  assert.equal(rStale.pulse.status, SIGNAL_STATUS.WARMING_UP);
  assert.equal(rStale.hrv.status, SIGNAL_STATUS.WARMING_UP);

  // Fresh vitals again, then immediate kChestNotVisible & kNoFaceFound checks
  tracker.updateFrame({
    timestampMs: 21000,
    ear: 0.23,
    landmarksStable: true,
    breathingRate: { value: 15, stable: true, confidence: 80 },
    pulseRate: { value: 72, stable: true, confidence: 90 },
    hrv: { rmssd: 45, stable: true, confidence: 80 },
  });
  tracker.updateValidation({ ok: false, codeName: 'kChestNotVisible', timestampMs: 21100 });
  const rNoChest = tracker.getSnapshot(21100);
  assert.equal(rNoChest.ear.status, SIGNAL_STATUS.READY);
  assert.equal(rNoChest.breathing.status, SIGNAL_STATUS.WARMING_UP);
  assert.equal(rNoChest.pulse.status, SIGNAL_STATUS.WARMING_UP);

  tracker.updateValidation({ ok: false, codeName: 'kNoFaceFound', timestampMs: 21200 });
  const rNoFace = tracker.getSnapshot(21200);
  assert.equal(rNoFace.ear.status, SIGNAL_STATUS.NO_FACE);
  assert.equal(rNoFace.expressions.status, SIGNAL_STATUS.NO_FACE);
});

test('ComfortPaceEngine honors custom baseMinSelectMs slider below 600ms (e.g. 450ms -> 800ms)', () => {
  const pace = new ComfortPaceEngine({
    mode: 'comfort',
    baseScanIntervalMs: 1600,
    baseMinSelectMs: 450,
    maxSelectCeilingMs: 800,
  });

  // At baseline, minSelectMs stays at 450ms (NOT forced up to 600ms)
  const steady = pace.evaluate({
    blinkStats: { rateReady: true, durationReady: true, rateDeltaPct: 0, durationDeltaPct: 0, recentUndoCount: 0 },
  });
  assert.equal(steady.minSelectMs, 450);

  // Under elevated blink-timing shift, scales smoothly between 450ms and 800ms
  let adapted = steady;
  for (let i = 0; i < 12; i += 1) {
    adapted = pace.evaluate({
      blinkStats: { rateReady: true, durationReady: true, rateDeltaPct: 60, durationDeltaPct: 70, recentUndoCount: 1 },
    });
  }
  assert.ok(adapted.minSelectMs > 550 && adapted.minSelectMs <= 800);
});

test('ComfortPaceEngine scales 700ms default baseMinSelectMs smoothly up to 850ms ceiling', () => {
  const pace = new ComfortPaceEngine({
    mode: 'comfort',
    baseScanIntervalMs: 1600,
    baseMinSelectMs: 700,
  });

  const steady = pace.evaluate({
    blinkStats: { rateReady: true, durationReady: true, rateDeltaPct: 0, durationDeltaPct: 0, recentUndoCount: 0 },
  });
  assert.equal(steady.minSelectMs, 700);

  let adapted = steady;
  for (let i = 0; i < 14; i += 1) {
    adapted = pace.evaluate({
      blinkStats: { rateReady: true, durationReady: true, rateDeltaPct: 75, durationDeltaPct: 80, recentUndoCount: 2 },
    });
  }
  assert.ok(adapted.minSelectMs > 780 && adapted.minSelectMs <= 850);
});
