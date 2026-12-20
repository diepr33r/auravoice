import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  CSV_COLUMNS,
  TestSessionRunner,
  summarizeTrials,
  compareFixedVsComfort,
  exportTrialsToCsv,
  normalizeCondition,
  formatConditionLabel,
} from '../src/testing/testSession.js';
import { LocalStore } from '../src/storage/localStore.js';
import { renderComparisonCharts } from '../src/renderer/testCharts.js';

const SAMPLE_TILES = [
  { id: 'yes', label: 'Yes', action: 'speak' },
  { id: 'no', label: 'No', action: 'speak' },
  { id: 'thirsty', label: "I'm thirsty", action: 'speak' },
  { id: 'call', label: 'Call someone', action: 'alert' },
  { id: 'spell', label: 'Spell', action: 'spell' },
  { id: 'back', label: 'Back / Undo', action: 'undo' },
];

test('TestSessionRunner runs target trials, counts undos, and summarizes accuracy & latency', () => {
  let seq = 0;
  const detRng = () => {
    seq = (seq + 0.37) % 1;
    return seq;
  };

  const runner = new TestSessionRunner({
    mode: 'comfort',
    condition: 'extended',
    metricsMode: 'all',
    baseScanIntervalMs: 1600,
    baseMinSelectMs: 600,
    totalTrials: 3,
    candidateTiles: SAMPLE_TILES,
    rng: detRng,
  });

  // Backward-compatible condition normalization & UI label
  assert.equal(normalizeCondition('fatigued'), 'extended');
  assert.equal(formatConditionLabel('extended'), 'Extended Session (Post-25m)');
  assert.equal(formatConditionLabel('fresh'), 'Fresh');

  // Spell & Back/Undo must never be chosen as targets
  assert.equal(runner.candidateTiles.length, 4);

  const t1 = runner.currentTarget;
  const r1 = runner.recordSelection(
    t1,
    { metricsMode: 'all', scanIntervalMs: 1600, minSelectMs: 600, comfortAdjusted: false, blinkRatePerMin: 16.0, avgBlinkDurationMs: 210 },
    runner.trialStartedAtMs + 1500
  );
  assert.equal(r1.recorded, true);
  assert.equal(r1.trial.correct, true);
  assert.equal(r1.trial.metricsMode, 'all');
  assert.equal(r1.trial.comfortAdjusted, false);
  assert.equal(r1.trial.selectionTimeMs, 1500);
  assert.equal(r1.completed, false);
  assert.notEqual(runner.currentTarget.id, t1.id, 'Consecutive targets should not repeat');

  // Trial 2: record 1 undo then pick wrong tile with Comfort Pace slowdown active
  const t2 = runner.currentTarget;
  const wrongTile = runner.candidateTiles.find((x) => x.id !== t2.id);
  runner.recordUndo();
  const r2 = runner.recordSelection(
    wrongTile,
    { metricsMode: 'all', scanIntervalMs: 2200, minSelectMs: 740, comfortAdjusted: true },
    runner.trialStartedAtMs + 2500
  );
  assert.equal(r2.trial.correct, false);
  assert.equal(r2.trial.undoCount, 1);
  assert.equal(r2.trial.comfortAdjusted, true);

  // Trial 3: pick correct tile -> completes session
  const t3 = runner.currentTarget;
  const r3 = runner.recordSelection(
    t3,
    { metricsMode: 'all', scanIntervalMs: 2200, minSelectMs: 760, comfortAdjusted: true },
    runner.trialStartedAtMs + 2000
  );
  assert.equal(r3.completed, true);
  assert.ok(r3.session !== null);
  assert.equal(r3.session.metricsMode, 'all');
  assert.equal(r3.session.summary.totalTrials, 3);
  assert.equal(r3.session.summary.correctCount, 2);
  assert.equal(r3.session.summary.errorCount, 1);
  assert.equal(r3.session.summary.errorRatePct, 33.3);
  assert.equal(r3.session.summary.avgSelectionTimeMs, 2000);
  assert.equal(r3.session.summary.avgTimeToSpeakSec, 2);
  assert.equal(r3.session.summary.totalUndos, 1);
  assert.equal(r3.session.summary.slowdownTriggers, 2);
  assert.equal(r3.session.summary.paceAdjustmentRatePct, 66.7);
});

test('compareFixedVsComfort aggregates A/B sessions and exportTrialsToCsv emits valid RFC-4180 CSV', () => {
  const fixedSession = {
    id: 'test_fixed_1',
    mode: 'fixed',
    condition: 'fatigued',
    trials: [
      { trialIndex: 1, mode: 'fixed', condition: 'fatigued', targetPhrase: 'Yes', selectedPhrase: 'No', correct: false, selectionTimeMs: 3200, undoCount: 2, scanIntervalMs: 1600, minSelectMs: 600, blinkRatePerMin: 26, avgBlinkDurationMs: 350, timestamp: '2026-12-12T10:00:00.000Z' },
      { trialIndex: 2, mode: 'fixed', condition: 'fatigued', targetPhrase: 'Wait, please', selectedPhrase: 'Wait, please', correct: true, selectionTimeMs: 2800, undoCount: 0, scanIntervalMs: 1600, minSelectMs: 600, blinkRatePerMin: 26, avgBlinkDurationMs: 350, timestamp: '2026-12-12T10:00:05.000Z' },
    ],
  };

  const comfortSession = {
    id: 'test_comfort_1',
    mode: 'comfort',
    condition: 'fatigued',
    trials: [
      { trialIndex: 1, mode: 'comfort', condition: 'fatigued', targetPhrase: 'Yes', selectedPhrase: 'Yes', correct: true, selectionTimeMs: 2400, undoCount: 0, scanIntervalMs: 2200, minSelectMs: 820, blinkRatePerMin: 25, avgBlinkDurationMs: 340, timestamp: '2026-12-12T10:05:00.000Z' },
      { trialIndex: 2, mode: 'comfort', condition: 'fatigued', targetPhrase: 'No', selectedPhrase: 'No', correct: true, selectionTimeMs: 2600, undoCount: 0, scanIntervalMs: 2200, minSelectMs: 820, blinkRatePerMin: 25, avgBlinkDurationMs: 340, timestamp: '2026-12-12T10:05:05.000Z' },
    ],
  };

  const cmp = compareFixedVsComfort([fixedSession, comfortSession]);
  assert.equal(cmp.fixed.errorRatePct, 50.0);
  assert.equal(cmp.fixed.avgSelectionTimeMs, 3000);
  assert.equal(cmp.fixed.totalUndos, 2);
  assert.equal(cmp.comfort.errorRatePct, 0);
  assert.equal(cmp.comfort.avgSelectionTimeMs, 2500);
  assert.equal(cmp.comfort.totalUndos, 0);

  const csv = exportTrialsToCsv([fixedSession, comfortSession]);
  const lines = csv.trim().split('\r\n');
  assert.equal(lines.length, 5); // 1 header + 4 trials
  assert.equal(lines[0], CSV_COLUMNS.join(','));
  assert.ok(CSV_COLUMNS.includes('metricsMode'));
  assert.ok(CSV_COLUMNS.includes('comfortAdjusted'));
  // Phrase containing comma must be properly RFC-4180 quoted
  assert.ok(lines[2].includes('"Wait, please"'));
});

test('LocalStore saves and deletes Test Mode sessions alongside settings cleanly', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'auravoice-p3-'));
  try {
    const store = new LocalStore(tmpDir);
    const session = {
      id: 'test_1',
      mode: 'comfort',
      condition: 'fresh',
      trials: [{ trialIndex: 1, correct: true, selectionTimeMs: 1200, undoCount: 0 }],
      summary: summarizeTrials([{ correct: true, selectionTimeMs: 1200, undoCount: 0 }]),
    };
    store.saveTestSession(session);
    assert.equal(store.loadTestSessions().length, 1);
    assert.equal(store.getStats().testSessionCount, 1);

    store.deleteAllData();
    assert.equal(store.loadTestSessions().length, 0);
  } finally {
    if (fs.existsSync(tmpDir)) fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('TestSessionRunner subtracts Pause duration from selectionTimeMs and attributes reflexive Undo to trial k-1', () => {
  let seq = 0;
  const detRng = () => {
    seq = (seq + 0.41) % 1;
    return seq;
  };

  const runner = new TestSessionRunner({
    mode: 'comfort',
    condition: 'extended',
    metricsMode: 'all',
    totalTrials: 3,
    candidateTiles: SAMPLE_TILES,
    rng: detRng,
  });

  // Trial 1: start at t0, run 1000ms, pause for 15000ms, resume, then pick WRONG tile 800ms later -> net 1800ms
  const t0 = runner.trialStartedAtMs;
  runner.pauseTrial(t0 + 1000);
  runner.resumeTrial(t0 + 16000);
  const wrong1 = runner.candidateTiles.find((x) => x.id !== runner.currentTarget.id);
  const r1 = runner.recordSelection(wrong1, { scanIntervalMs: 1600, minSelectMs: 600 }, t0 + 16800);
  assert.equal(r1.trial.correct, false);
  assert.equal(r1.trial.selectionTimeMs, 1800, 'Paused time (15s) must be subtracted cleanly');
  assert.equal(r1.trial.undoCount, 0);

  // Reflexive Undo 2 seconds after Trial 1 error -> must be attributed to Trial 1 (k - 1), NOT Trial 2!
  const slot1 = runner.recordUndo(t0 + 18800);
  assert.equal(slot1, 'previous');
  assert.equal(runner.trials[0].undoCount, 1);
  assert.equal(runner.undoCountThisTrial, 0);

  // Trial 2: correct selection (clears lastErrorAtMs)
  const r2 = runner.recordSelection(runner.currentTarget, { scanIntervalMs: 1800, minSelectMs: 640 }, t0 + 20800);
  assert.equal(r2.trial.correct, true);
  assert.equal(r2.trial.undoCount, 0);

  // Non-reflexive Undo during Trial 3 (previous trial was correct) -> attributed to Trial 3 (current)
  const slot3 = runner.recordUndo(t0 + 22000);
  assert.equal(slot3, 'current');
  const r3 = runner.recordSelection(runner.currentTarget, { scanIntervalMs: 1900, minSelectMs: 660 }, t0 + 23000);
  assert.equal(r3.completed, true);
  assert.equal(r3.trial.undoCount, 1);
  assert.equal(r3.session.summary.totalUndos, 2);
});

test('TestSessionRunner defaults baseMinSelectMs to 700 and marks partial vs completed records', () => {
  const runner = new TestSessionRunner({
    mode: 'comfort',
    condition: 'fresh',
    metricsMode: 'face',
    totalTrials: 3,
    candidateTiles: SAMPLE_TILES,
  });

  assert.equal(runner.baseMinSelectMs, 700);
  assert.equal(runner.isFinished(), false);

  runner.recordSelection(runner.currentTarget, { scanIntervalMs: 1600, minSelectMs: 700 }, runner.trialStartedAtMs + 1000);
  const partialRec = runner.toSessionRecord();
  assert.equal(partialRec.completed, false);
  assert.equal(partialRec.completedTrials, 1);
  assert.equal(partialRec.totalTrials, 3);

  runner.recordSelection(runner.currentTarget, { scanIntervalMs: 1600, minSelectMs: 700 }, runner.trialStartedAtMs + 1000);
  runner.recordSelection(runner.currentTarget, { scanIntervalMs: 1600, minSelectMs: 700 }, runner.trialStartedAtMs + 1000);
  assert.equal(runner.isFinished(), true);

  const doneRec = runner.toSessionRecord();
  assert.equal(doneRec.completed, true);
  assert.equal(doneRec.completedTrials, 3);
  assert.equal(doneRec.totalTrials, 3);
});

test('compareFixedVsComfort and renderComparisonCharts treat 0-trial sessions as n/a (not 0%)', () => {
  const cmp = compareFixedVsComfort([{ id: 'empty_f', mode: 'fixed', trials: [] }]);
  assert.equal(cmp.fixed.totalTrials, 0);
  assert.equal(cmp.comfort.totalTrials, 0);

  const prevWindow = globalThis.window;
  const prevDoc = globalThis.document;
  try {
    globalThis.window = { devicePixelRatio: 1 };
    globalThis.document = { body: { classList: { contains: () => false } } };

    const makeCanvas = () => {
      const texts = [];
      const ctx = new Proxy({}, {
        get(_t, prop) {
          if (prop === 'fillText') return (txt) => texts.push(String(txt));
          return () => {};
        },
        set() { return true; },
      });
      return {
        width: 0,
        height: 0,
        attrs: {},
        texts,
        getBoundingClientRect: () => ({ width: 260, height: 168 }),
        getContext: () => ctx,
        setAttribute(k, v) { this.attrs[k] = v; },
      };
    };

    const errCv = makeCanvas();
    const timeCv = makeCanvas();
    const undoCv = makeCanvas();
    renderComparisonCharts({ errorCanvas: errCv, timeCanvas: timeCv, undoCanvas: undoCv }, cmp);

    assert.equal(errCv.attrs['aria-label'], 'Error rate (lower is better): no test sessions recorded yet');
    assert.ok(errCv.texts.includes('Run a test session to populate'));
    assert.ok(!errCv.texts.includes('0%'));
  } finally {
    globalThis.window = prevWindow;
    globalThis.document = prevDoc;
  }
});
