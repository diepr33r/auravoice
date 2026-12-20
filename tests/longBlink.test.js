import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  LEFT_EYE_INDICES,
  RIGHT_EYE_INDICES,
  computeEyeOpenness,
} from '../src/detectors/eyeOpenness.js';
import {
  DEFAULT_LONG_BLINK_CONFIG,
  EAR_SENSITIVITY_MODES,
  LongBlinkDetector,
} from '../src/detectors/longBlink.js';
import { CalibrationSession } from '../src/pace/calibration.js';
import { loadRecordingFrames } from '../src/signals/replayer.js';
import { DEFAULT_SETTINGS, LocalStore } from '../src/storage/localStore.js';

function makeSyntheticLandmarks(eyeGap) {
  const pts = Array.from({ length: 478 }, () => ({ x: 0, y: 0 }));

  const setEye = (idx, cx, cy) => {
    // [outer, upper1, upper2, inner, lower2, lower1]
    pts[idx[0]] = { x: cx - 10, y: cy };
    pts[idx[3]] = { x: cx + 10, y: cy };
    pts[idx[1]] = { x: cx - 3, y: cy - eyeGap / 2 };
    pts[idx[5]] = { x: cx - 3, y: cy + eyeGap / 2 };
    pts[idx[2]] = { x: cx + 3, y: cy - eyeGap / 2 };
    pts[idx[4]] = { x: cx + 3, y: cy + eyeGap / 2 };
  };

  setEye(LEFT_EYE_INDICES, 100, 100);
  setEye(RIGHT_EYE_INDICES, 200, 100);
  return pts;
}

function feedSequence(detector, segments, stepMs = 33) {
  let t = 1000;
  const events = [];
  const snapshots = [];

  for (const { ear, durationMs } of segments) {
    const steps = Math.max(1, Math.round(durationMs / stepMs));
    for (let i = 0; i < steps; i += 1) {
      const snap = detector.update(ear, t);
      snapshots.push(snap);
      if (snap.event) events.push(snap.event);
      t += stepMs;
    }
  }
  return { events, snapshots };
}

test('computeEyeOpenness computes accurate EAR and handles invalid inputs', () => {
  const open = computeEyeOpenness(makeSyntheticLandmarks(5)); // 5 / 20 = 0.25
  assert.equal(open.valid, true);
  assert.ok(Math.abs(open.ear - 0.25) < 1e-6);

  const closed = computeEyeOpenness(makeSyntheticLandmarks(1)); // 1 / 20 = 0.05
  assert.equal(closed.valid, true);
  assert.ok(Math.abs(closed.ear - 0.05) < 1e-6);

  const shortArr = computeEyeOpenness([{ x: 0, y: 0 }]);
  assert.equal(shortArr.valid, false);
  assert.equal(shortArr.ear, null);
});

test('LongBlinkDetector triggers select on deliberate >= 700ms default blink and ignores natural short blinks', () => {
  const det = new LongBlinkDetector();
  const { events } = feedSequence(det, [
    { ear: 0.24, durationMs: 300 },
    { ear: 0.05, durationMs: 180 }, // natural blink -> short_blink
    { ear: 0.24, durationMs: 600 },
    { ear: 0.05, durationMs: 420 }, // slower blink still < 700ms -> short_blink
    { ear: 0.24, durationMs: 600 },
    { ear: 0.045, durationMs: 750 }, // deliberate long blink -> select
    { ear: 0.24, durationMs: 400 },
  ]);

  const selects = events.filter((e) => e.type === 'select');
  const shorts = events.filter((e) => e.type === 'short_blink');
  assert.equal(selects.length, 1);
  assert.equal(shorts.length, 2);
  assert.ok(selects[0].durationMs >= 700);
  assert.ok(selects[0].minEar <= 0.05);
});

test('LongBlinkDetector enforces hysteresis band between closeThreshold and openThreshold', () => {
  const det = new LongBlinkDetector({
    closeThreshold: 0.110,
    openThreshold: 0.140,
    minSelectMs: 600,
  });

  // Dipping into hysteresis band (0.125) from open state MUST NOT start closure
  const res1 = feedSequence(det, [
    { ear: 0.22, durationMs: 200 },
    { ear: 0.125, durationMs: 900 },
    { ear: 0.22, durationMs: 200 },
  ]);
  assert.equal(res1.events.length, 0);

  // Once firmly closed (<= 0.110), brief landmark noise rising to 0.130 (< 0.140)
  // for <= 160ms MUST NOT break closure
  det.reset();
  const res2 = feedSequence(det, [
    { ear: 0.22, durationMs: 200 },
    { ear: 0.06, durationMs: 350 },
    { ear: 0.13, durationMs: 130 }, // brief hysteresis jitter -> stays closed!
    { ear: 0.06, durationMs: 250 },
    { ear: 0.22, durationMs: 200 },
  ]);
  const selects = res2.events.filter((e) => e.type === 'select');
  assert.equal(selects.length, 1);
  assert.ok(selects[0].durationMs >= 600);
});

test('LongBlinkDetector rejects brief blink followed by downward-gaze hover in hysteresis band', () => {
  const det = new LongBlinkDetector({
    closeThreshold: 0.110,
    openThreshold: 0.140,
    minSelectMs: 600,
    sensitivityMode: EAR_SENSITIVITY_MODES.STANDARD,
  });

  // Brief 100ms blink then eyes open looking down at 0.132 (inside hysteresis band) for 700ms
  const res = feedSequence(det, [
    { ear: 0.22, durationMs: 300 },
    { ear: 0.06, durationMs: 100 },
    { ear: 0.132, durationMs: 700 },
    { ear: 0.22, durationMs: 300 },
  ]);
  assert.equal(res.events.filter((e) => e.type === 'select').length, 0);
  assert.equal(res.events.filter((e) => e.type === 'short_blink').length, 1);
});

test('LongBlinkDetector enforces cooldown after selection', () => {
  const det = new LongBlinkDetector({
    minSelectMs: 600,
    cooldownMs: 500,
  });

  const { events } = feedSequence(det, [
    { ear: 0.24, durationMs: 200 },
    { ear: 0.05, durationMs: 700 }, // triggers select #1
    { ear: 0.24, durationMs: 120 }, // still inside 500ms cooldown
    { ear: 0.05, durationMs: 200 }, // ignored during cooldown
    { ear: 0.24, durationMs: 500 }, // cooldown expired
    { ear: 0.05, durationMs: 700 }, // triggers select #2
    { ear: 0.24, durationMs: 200 },
  ]);

  const selects = events.filter((e) => e.type === 'select');
  assert.equal(selects.length, 2);
});

test('LongBlinkDetector emits 0..1 selectProgress and fires pause_toggle at 3000ms without accidental select', () => {
  const det = new LongBlinkDetector();
  const { events, snapshots } = feedSequence(det, [
    { ear: 0.24, durationMs: 200 },
    { ear: 0.04, durationMs: 3300 }, // continuous 3.3s hold
    { ear: 0.24, durationMs: 300 },  // reopen after pause_toggle
  ]);

  const pauseEvents = events.filter((e) => e.type === 'pause_toggle');
  const selectEvents = events.filter((e) => e.type === 'select');

  assert.equal(pauseEvents.length, 1, 'Expected exactly one pause_toggle event');
  assert.equal(selectEvents.length, 0, 'Opening eyes after 3s pause hold MUST NOT fire select');

  const sawChargingSelect = snapshots.some((s) => s.stage === 'charging_select' && s.selectProgress > 0 && s.selectProgress < 1);
  const sawReadySelect = snapshots.some((s) => s.stage === 'ready_select' && s.selectProgress === 1);
  const sawChargingPause = snapshots.some((s) => s.stage === 'charging_pause' && s.pauseProgress > 0);
  assert.equal(sawChargingSelect, true);
  assert.equal(sawReadySelect, true);
  assert.equal(sawChargingPause, true);
});

test('LongBlinkDetector resets safely on large camera timestamp gap', () => {
  const det = new LongBlinkDetector({ maxSampleGapMs: 500 });
  det.update(0.24, 1000);
  det.update(0.05, 1033);
  det.update(0.05, 1100);
  // Camera stalls for 1500ms then recovers with open eyes -> must NOT fire select!
  const snap = det.update(0.24, 2600);
  assert.equal(snap.event, null);
  assert.equal(snap.closed, false);
});

test('LocalStore persists settings/events locally and deleteAllData wipes everything', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'auravoice-store-'));
  try {
    const store = new LocalStore(tmpDir);
    store.saveSettings({ scanIntervalMs: 2200, voiceName: 'Microsoft Zira' });
    store.appendEvent({ type: 'phrase_spoken', text: 'Yes.', emoji: '✅' });
    store.appendEvent({ type: 'phrase_spoken', text: 'Thank you.', emoji: '🙏' });

    const loaded = store.loadSettings();
    assert.equal(loaded.scanIntervalMs, 2200);
    assert.equal(store.getRecentPhrases(3).length, 2);
    assert.equal(store.getStats().eventCount, 2);

    store.deleteAllData();
    assert.equal(fs.existsSync(tmpDir), false);
    assert.equal(store.getRecentPhrases(3).length, 0);
    assert.equal(store.loadSettings().scanIntervalMs, DEFAULT_SETTINGS.scanIntervalMs);
  } finally {
    if (fs.existsSync(tmpDir)) fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Regression on real Phase 0 recordings (if present locally): >= 18/20 TP and <= 1 FP in 5m', async (t) => {
  const recDir = path.resolve('spike', 'recordings');
  if (!fs.existsSync(recDir)) {
    t.skip('No local spike/recordings directory in this environment');
    return;
  }

  const files = fs.readdirSync(recDir);
  const longBlinkFile = files.find((f) => f.includes('long-blink-20') && f.endsWith('.jsonl'));
  const naturalFile = files.find((f) => f.includes('natural-5m') && f.endsWith('.jsonl'));

  if (!longBlinkFile || !naturalFile) {
    t.skip('Phase 0 long-blink-20 or natural-5m recording not found locally');
    return;
  }

  const tpFrames = await loadRecordingFrames(path.join(recDir, longBlinkFile));
  const tpDet = new LongBlinkDetector(DEFAULT_LONG_BLINK_CONFIG);
  let tpCount = 0;
  for (const f of tpFrames) {
    const res = tpDet.update(f.ear, f.timestampMs);
    if (res.event?.type === 'select') tpCount += 1;
  }
  assert.ok(tpCount >= 18, `Expected >= 18 long blinks on real recording, got ${tpCount}`);

  const fpFrames = await loadRecordingFrames(path.join(recDir, naturalFile));
  const fpDet = new LongBlinkDetector(DEFAULT_LONG_BLINK_CONFIG);
  let fpCount = 0;
  for (const f of fpFrames) {
    const res = fpDet.update(f.ear, f.timestampMs);
    if (res.event?.type === 'select') fpCount += 1;
  }
  assert.ok(fpCount <= 1, `Expected <= 1 false positive in 5m natural recording, got ${fpCount}`);

  // Also verify Standard mode & Low-Light mode on the same Phase 0 recordings (and largest natural-5m file)
  const largestNatural = files
    .filter((f) => f.includes('natural-5m') && f.endsWith('.jsonl'))
    .map((f) => ({ f, size: fs.statSync(path.join(recDir, f)).size }))
    .sort((a, b) => b.size - a.size)[0]?.f;
  const fullNaturalFrames = largestNatural
    ? await loadRecordingFrames(path.join(recDir, largestNatural))
    : fpFrames;

  for (const minSelectMs of [600, 700]) {
    for (const mode of [
      EAR_SENSITIVITY_MODES.STANDARD,
      EAR_SENSITIVITY_MODES.AUTO_ADAPTIVE,
      EAR_SENSITIVITY_MODES.LOW_LIGHT,
    ]) {
      const dTp = new LongBlinkDetector({ minSelectMs, sensitivityMode: mode });
      let tp = 0;
      for (const f of tpFrames) {
        if (dTp.update(f.ear, f.timestampMs, { sdkBlinking: Boolean(f.sdkBlinking) }).event?.type === 'select') tp += 1;
      }
      assert.ok(
        tp >= 18,
        `[${mode} @ ${minSelectMs}ms] Expected >= 18/20 TP on Phase 0 long-blink-20, got ${tp}`
      );

      const dFp = new LongBlinkDetector({ minSelectMs, sensitivityMode: mode });
      let fp = 0;
      for (const f of fullNaturalFrames) {
        if (dFp.update(f.ear, f.timestampMs, { sdkBlinking: Boolean(f.sdkBlinking) }).event?.type === 'select') fp += 1;
      }
      assert.ok(
        fp <= 1,
        `[${mode} @ ${minSelectMs}ms] Expected <= 1 FP on full 5m natural recording, got ${fp}`
      );
    }
  }
});

test('LongBlinkDetector Low-Light and Auto-Adaptive modes detect dim-room closure (EAR = 0.125) without pulling down liveOpenEar', () => {
  // 1. Low-Light preset (0.135 / 0.165) immediately detects a 0.125 dim-room long blink
  const lowLightDet = new LongBlinkDetector({
    sensitivityMode: EAR_SENSITIVITY_MODES.LOW_LIGHT,
    minSelectMs: 600,
  });
  const lowRes = feedSequence(lowLightDet, [
    { ear: 0.195, durationMs: 400 },
    { ear: 0.125, durationMs: 180 }, // natural blink -> short_blink
    { ear: 0.195, durationMs: 500 },
    { ear: 0.125, durationMs: 750 }, // deliberate dim-room long blink -> select!
    { ear: 0.195, durationMs: 400 },
  ]);
  assert.equal(lowRes.events.filter((e) => e.type === 'select').length, 1);
  assert.equal(lowRes.events.filter((e) => e.type === 'short_blink').length, 1);

  // 2. Auto-Adaptive tracks dim-room open EAR (~0.191) and lifts closeThreshold to catch 0.125
  const adaptDet = new LongBlinkDetector({
    sensitivityMode: EAR_SENSITIVITY_MODES.AUTO_ADAPTIVE,
    minSelectMs: 600,
  });
  // Stabilize liveOpenEar on dim-room open eyes (~0.191)
  feedSequence(adaptDet, [{ ear: 0.191, durationMs: 1500 }]);
  const beforeClose = adaptDet.getEffectiveThresholds();
  assert.ok(beforeClose.liveOpenEar >= 0.188 && beforeClose.liveOpenEar <= 0.194);
  assert.ok(
    beforeClose.closeThreshold >= 0.126 && beforeClose.closeThreshold <= 0.142,
    `Expected adapted closeThreshold to catch 0.125 in dim light, got ${beforeClose.closeThreshold}`
  );

  // Perform a 750ms closure at EAR = 0.125 -> MUST trigger select and NOT drag liveOpenEar down
  let t = 5000;
  let firedSelect = false;
  for (let i = 0; i < 24; i += 1) {
    adaptDet.update(0.125, t);
    t += 33;
  }
  const liveDuringClose = adaptDet.getEffectiveThresholds().liveOpenEar;
  assert.equal(liveDuringClose, beforeClose.liveOpenEar, 'liveOpenEar must NEVER be pulled down during eye closure');

  for (let i = 0; i < 10; i += 1) {
    const snap = adaptDet.update(0.191, t);
    if (snap.event?.type === 'select') firedSelect = true;
    t += 33;
  }
  assert.equal(firedSelect, true, 'Auto-Adaptive must detect dim-room 0.125 long blink');
});

test('LongBlinkDetector minCloseConfirmFrames=2 ignores single-frame landmark spikes below closeThreshold', () => {
  const det = new LongBlinkDetector({
    closeThreshold: 0.110,
    openThreshold: 0.140,
    minSelectMs: 600,
    minCloseConfirmFrames: 2,
    sensitivityMode: EAR_SENSITIVITY_MODES.STANDARD,
  });

  // Open frames with isolated single-frame spikes down to 0.03 -> MUST NEVER enter closed state
  let t = 1000;
  for (let i = 0; i < 6; i += 1) {
    const openSnap = det.update(0.24, t);
    assert.equal(openSnap.closed, false);
    assert.equal(openSnap.event, null);
    t += 33;

    const spikeSnap = det.update(0.03, t); // 1 single frame below closeThreshold
    assert.equal(spikeSnap.closed, false, 'Single-frame landmark spike must not enter closed state');
    assert.equal(spikeSnap.event, null);
    t += 33;

    const recoverSnap = det.update(0.24, t); // immediately back open
    assert.equal(recoverSnap.closed, false);
    assert.equal(recoverSnap.event, null);
    t += 33;
  }

  // Two consecutive closed frames enter cleanly and complete a 700ms selection
  const firstClose = det.update(0.05, t);
  assert.equal(firstClose.closed, false);
  t += 33;
  const secondClose = det.update(0.05, t);
  assert.equal(secondClose.closed, true);
  t += 33;

  for (let i = 0; i < 20; i += 1) {
    det.update(0.05, t);
    t += 33;
  }
  const openRes = det.update(0.24, t);
  assert.equal(openRes.event?.type, 'select');
  assert.ok(openRes.event.durationMs >= 600);
});

test('LocalStore RAM-cached getStats() and getRecentPhrases() stay exact across mutations and deleteAllData()', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'auravoice-cache-'));
  try {
    const store = new LocalStore(tmpDir);
    // Warm up empty cache
    const s0 = store.getStats();
    assert.equal(s0.eventCount, 0);
    assert.equal(s0.testSessionCount, 0);
    assert.equal(s0.totalBytes, 0);
    assert.equal(DEFAULT_SETTINGS.detector.minSelectMs, 700);

    // Mutate settings, events, and test sessions while cache is hot
    store.saveSettings({ scanIntervalMs: 1800 });
    store.appendEvent({ type: 'phrase_spoken', text: 'Yes.', emoji: '✅' });
    store.appendEvent({ type: 'phrase_spoken', text: 'Wait please.', emoji: '✋' });
    store.appendEvent({ type: 'undo', text: 'Undo.' });
    store.saveTestSession({ id: 'blk-1', mode: 'comfort', trials: [{ trialIndex: 1, correct: true }] });
    store.saveTestSession({ id: 'blk-2', mode: 'fixed', trials: [{ trialIndex: 1, correct: false }] });

    const cached = store.getStats();
    assert.equal(cached.eventCount, 3);
    assert.equal(cached.testSessionCount, 2);

    // Compare cached totalBytes against a fresh uncached LocalStore reading disk
    const freshStore = new LocalStore(tmpDir);
    const fromDisk = freshStore.getStats();
    assert.equal(cached.eventCount, fromDisk.eventCount);
    assert.equal(cached.testSessionCount, fromDisk.testSessionCount);
    assert.equal(cached.totalBytes, fromDisk.totalBytes);

    // Verify cached recent phrases reflect newest-first order
    const recent = store.getRecentPhrases(3);
    assert.equal(recent.length, 2);
    assert.equal(recent[0].text, 'Wait please.');
    assert.equal(recent[1].text, 'Yes.');

    // Delete all data -> cache immediately resets to zeros
    store.deleteAllData();
    const afterDelete = store.getStats();
    assert.equal(afterDelete.eventCount, 0);
    assert.equal(afterDelete.testSessionCount, 0);
    assert.equal(afterDelete.totalBytes, 0);
    assert.equal(store.getRecentPhrases(3).length, 0);
  } finally {
    if (fs.existsSync(tmpDir)) fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('computeEyeOpenness rejects landmarks with undefined or NaN coordinates', () => {
  const ptsUndef = makeSyntheticLandmarks(5);
  ptsUndef[LEFT_EYE_INDICES[1]] = { x: undefined, y: undefined };
  const undefRes = computeEyeOpenness(ptsUndef);
  assert.equal(undefRes.valid, false);
  assert.equal(undefRes.ear, null);
  assert.equal(undefRes.leftEar, null);

  const ptsNaN = makeSyntheticLandmarks(5);
  ptsNaN[RIGHT_EYE_INDICES[3]] = { x: NaN, y: 100 };
  const nanRes = computeEyeOpenness(ptsNaN);
  assert.equal(nanRes.valid, false);
  assert.equal(nanRes.ear, null);
  assert.equal(nanRes.rightEar, null);
});

test('LongBlinkDetector tolerates interleaved null EAR packets during deliberate hold without losing firmClosedMs', () => {
  const det = new LongBlinkDetector({ minSelectMs: 700 });
  let t = 1000;
  det.update(0.24, t);
  t += 33;
  det.update(0.05, t);
  t += 33;
  det.update(0.05, t);
  t += 33;

  for (let i = 0; i < 25; i += 1) {
    det.update(i % 2 === 0 ? null : 0.05, t);
    t += 33;
  }

  const reopen = det.update(0.24, t);
  assert.equal(reopen.event?.type, 'select');
  assert.ok(reopen.event.durationMs >= 700);
  assert.ok(reopen.event.firmClosedMs >= 700 * det.config.minFirmClosedRatio);
});

test('LongBlinkDetector resets cleanly when sustained null EAR packets exceed maxSampleGapMs', () => {
  const det = new LongBlinkDetector({ minSelectMs: 700, maxSampleGapMs: 500 });
  let t = 1000;
  det.update(0.24, t);
  t += 33;
  det.update(0.05, t);
  t += 33;
  det.update(0.05, t);
  t += 33;

  let snap = null;
  for (let i = 0; i < 30; i += 1) {
    snap = det.update(null, t);
    t += 100;
  }
  assert.equal(snap.closed, false);
  assert.equal(snap.stage, 'idle');

  const reopen = det.update(0.24, t);
  assert.equal(reopen.event, null);
  assert.equal(reopen.closed, false);
});

test('LongBlinkDetector breaks _liveOpenEar deadlock in dim room (open 0.145 -> closed 0.105) and fuses sdkBlinking', () => {
  // 1. Severely dim room: open EAR = 0.145, closed EAR = 0.105 (previously deadlocked at _liveOpenEar = null)
  const dimDet = new LongBlinkDetector({
    sensitivityMode: EAR_SENSITIVITY_MODES.AUTO_ADAPTIVE,
    minSelectMs: 700,
  });
  let t = 1000;
  for (let i = 0; i < 65; i += 1) {
    dimDet.update(0.145, t, { sdkBlinking: false });
    t += 33;
  }
  const eff = dimDet.getEffectiveThresholds();
  assert.ok(eff.liveOpenEar !== null && eff.liveOpenEar >= 0.140 && eff.liveOpenEar <= 0.150, `Expected liveOpenEar ~0.145, got ${eff.liveOpenEar}`);
  assert.ok(eff.openThreshold - eff.closeThreshold >= 0.022, 'Hysteresis must be >= 0.022');
  assert.ok(eff.closeThreshold >= 0.105, `Expected relative closeThreshold to catch 0.105, got ${eff.closeThreshold}`);

  let dimSelects = 0;
  for (let i = 0; i < 25; i += 1) {
    dimDet.update(0.105, t, { sdkBlinking: false });
    t += 33;
  }
  for (let i = 0; i < 8; i += 1) {
    if (dimDet.update(0.145, t, { sdkBlinking: false }).event?.type === 'select') dimSelects += 1;
    t += 33;
  }
  assert.equal(dimSelects, 1, 'Relative-EAR auto_adaptive must select 0.145 -> 0.105 in dim room');

  // 2. Compressed EAR (0.195 -> 0.135) assisted by Presage sdk.face.blinking === true
  const fusionDet = new LongBlinkDetector({
    sensitivityMode: EAR_SENSITIVITY_MODES.AUTO_ADAPTIVE,
    minSelectMs: 700,
  });
  t = 1000;
  for (let i = 0; i < 65; i += 1) {
    fusionDet.update(0.195, t, { sdkBlinking: false });
    t += 33;
  }
  let noAssistSelects = 0;
  for (let i = 0; i < 25; i += 1) {
    fusionDet.update(0.135, t, { sdkBlinking: false });
    t += 33;
  }
  for (let i = 0; i < 8; i += 1) {
    if (fusionDet.update(0.195, t, { sdkBlinking: false }).event?.type === 'select') noAssistSelects += 1;
    t += 33;
  }
  assert.equal(noAssistSelects, 0, 'Without sdkBlinking, 0.135 above closeThreshold should stay conservative');

  t += 800;
  let assistSelects = 0;
  for (let i = 0; i < 25; i += 1) {
    const snap = fusionDet.update(0.135, t, { sdkBlinking: true });
    if (i >= 2) assert.equal(snap.sdkAssistActive, true);
    t += 33;
  }
  for (let i = 0; i < 8; i += 1) {
    if (fusionDet.update(0.195, t, { sdkBlinking: false }).event?.type === 'select') assistSelects += 1;
    t += 33;
  }
  assert.equal(assistSelects, 1, 'SDK Blinking Assist must detect compressed 0.195 -> 0.135 closure');
});

test('CalibrationSession Quick 5s Lighting Tune derives valid thresholds with >= 0.022 hysteresis in dim light', () => {
  const cal = new CalibrationSession();
  cal.start(5000, 1000, { mode: 'quick' });

  let result = null;
  for (let t = 1000; t <= 6100; t += 100) {
    const inStage2 = t >= 3000;
    const ear = inStage2 && t >= 3500 && t <= 4400 ? 0.095 : 0.145;
    const step = cal.ingestFrame({ ear, sdkBlinking: ear < 0.11 }, t);
    if (step.completed) result = step.result;
  }

  assert.ok(result !== null);
  assert.equal(result.mode, 'quick');
  assert.equal(result.durationSec, 5);
  assert.equal(result.usedPersonalizedEar, true);
  assert.ok(result.openThreshold - result.closeThreshold >= 0.022, 'Quick Tune must maintain >= 0.022 hysteresis');
  assert.ok(result.closeThreshold > 0.095 && result.openThreshold < 0.145);
});
