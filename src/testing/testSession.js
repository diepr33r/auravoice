/**
 * F9 — Self-Scoring Test Mode Engine, A/B Comparison Aggregator, and RFC-4180 CSV Exporter.
 *
 * Designed directly for Phase 4 controlled N=1 ABBA validation:
 *   Fixed Pace vs Comfort Pace × Fresh vs Extended Session (Post-25m) × 10 / 25 / 50 trials.
 *   Captures metricsMode ('face' | 'all') and comfortAdjusted (boolean) for ablation & false-slowdown analysis.
 */

export const CSV_COLUMNS = Object.freeze([
  'sessionId',
  'trialIndex',
  'mode',
  'condition',
  'metricsMode',
  'targetPhrase',
  'selectedPhrase',
  'correct',
  'selectionTimeMs',
  'undoCount',
  'scanIntervalMs',
  'minSelectMs',
  'comfortAdjusted',
  'blinkRatePerMin',
  'avgBlinkDurationMs',
  'timestamp',
]);

/**
 * Normalize condition tags while maintaining backward compatibility with legacy 'fatigued' logs.
 * Canonical values: 'fresh' | 'extended'
 */
export function normalizeCondition(condition) {
  const c = String(condition || '').trim().toLowerCase();
  if (c === 'extended' || c === 'fatigued' || c === 'post25m' || c === 'extended_session') {
    return 'extended';
  }
  return 'fresh';
}

export function formatConditionLabel(condition) {
  return normalizeCondition(condition) === 'extended' ? 'Extended Session (Post-25m)' : 'Fresh';
}

/**
 * Compute aggregate accuracy, time-to-speak, undo, and pace-adjustment metrics over a list of trials.
 */
export function summarizeTrials(trials = []) {
  const totalTrials = trials.length;
  if (totalTrials === 0) {
    return {
      totalTrials: 0,
      correctCount: 0,
      errorCount: 0,
      errorRatePct: 0,
      accuracyPct: 0,
      avgSelectionTimeMs: 0,
      avgTimeToSpeakSec: 0,
      totalUndos: 0,
      slowdownTriggers: 0,
      paceAdjustmentRatePct: 0,
    };
  }

  let correctCount = 0;
  let totalTimeMs = 0;
  let totalUndos = 0;
  let slowdownTriggers = 0;

  for (const t of trials) {
    if (t.correct) correctCount += 1;
    totalTimeMs += Number(t.selectionTimeMs) || 0;
    totalUndos += Number(t.undoCount) || 0;
    if (t.comfortAdjusted === true) slowdownTriggers += 1;
  }

  const errorCount = totalTrials - correctCount;
  const errorRatePct = Number(((errorCount / totalTrials) * 100).toFixed(1));
  const accuracyPct = Number(((correctCount / totalTrials) * 100).toFixed(1));
  const avgSelectionTimeMs = Math.round(totalTimeMs / totalTrials);
  const avgTimeToSpeakSec = Number((avgSelectionTimeMs / 1000).toFixed(2));
  const paceAdjustmentRatePct = Number(((slowdownTriggers / totalTrials) * 100).toFixed(1));

  return {
    totalTrials,
    correctCount,
    errorCount,
    errorRatePct,
    accuracyPct,
    avgSelectionTimeMs,
    avgTimeToSpeakSec,
    totalUndos,
    slowdownTriggers,
    paceAdjustmentRatePct,
  };
}

/**
 * Aggregate saved Test Mode sessions into a Fixed Pace vs Comfort Pace A/B summary
 * for the Canvas comparison charts and headline readout.
 */
export function compareFixedVsComfort(sessions = []) {
  const fixedTrials = [];
  const comfortTrials = [];

  for (const s of sessions) {
    if (!s || !Array.isArray(s.trials)) continue;
    if (s.mode === 'fixed') fixedTrials.push(...s.trials);
    else if (s.mode === 'comfort') comfortTrials.push(...s.trials);
  }

  return {
    fixed: summarizeTrials(fixedTrials),
    comfort: summarizeTrials(comfortTrials),
    sessionCounts: {
      fixed: sessions.filter((s) => s?.mode === 'fixed').length,
      comfort: sessions.filter((s) => s?.mode === 'comfort').length,
      total: sessions.length,
    },
  };
}

function escapeCsvCell(value) {
  if (value === null || value === undefined) return '';
  const str = String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Export one or more Test Mode sessions (or a flat array of trial records) to RFC-4180 CSV.
 */
export function exportTrialsToCsv(sessionsOrTrials = []) {
  const rows = [];
  for (const item of sessionsOrTrials) {
    if (item && Array.isArray(item.trials)) {
      for (const trial of item.trials) {
        rows.push({
          sessionId: item.id || '',
          metricsMode: item.metricsMode || trial.metricsMode || 'face',
          ...trial,
        });
      }
    } else if (item && typeof item === 'object') {
      rows.push({
        sessionId: item.sessionId || '',
        metricsMode: item.metricsMode || 'face',
        ...item,
      });
    }
  }

  const lines = [CSV_COLUMNS.join(',')];
  for (const r of rows) {
    lines.push(CSV_COLUMNS.map((col) => escapeCsvCell(r[col])).join(','));
  }
  return `${lines.join('\r\n')}\r\n`;
}

/**
 * Stateful runner for an active Test Mode session.
 */
export class TestSessionRunner {
  constructor({
    mode = 'comfort',
    condition = 'fresh',
    metricsMode = 'face',
    baseScanIntervalMs = 1600,
    baseMinSelectMs = 700,
    totalTrials = 10,
    candidateTiles = [],
    rng = Math.random,
  } = {}) {
    this.id = `test_${Date.now()}`;
    this.mode = mode === 'fixed' ? 'fixed' : 'comfort';
    this.condition = normalizeCondition(condition);
    this.metricsMode = metricsMode === 'all' ? 'all' : 'face';
    this.baseScanIntervalMs = Number(baseScanIntervalMs) || 1600;
    this.baseMinSelectMs = Number(baseMinSelectMs) || 700;
    this.totalTrials = Math.max(1, Number(totalTrials) || 10);
    // Only pick speak/alert tiles as targets (exclude Spell & Back/Undo)
    this.candidateTiles = candidateTiles.filter(
      (t) => t && t.action !== 'spell' && t.action !== 'undo'
    );
    this._rng = rng;

    this.startedAtIso = new Date().toISOString();
    this.completedAtIso = null;
    this.trials = [];
    this.currentTarget = null;
    this.trialStartedAtMs = Date.now();
    this.pausedAccumMs = 0;
    this.pauseStartedAtMs = null;
    this.lastErrorAtMs = null;
    this.undoCountThisTrial = 0;
    this.completed = false;

    this._pickNextTarget(Date.now());
  }

  _pickNextTarget(nowMs) {
    if (this.candidateTiles.length === 0) {
      this.currentTarget = null;
      return;
    }
    let pool = this.candidateTiles;
    if (this.currentTarget && pool.length > 1) {
      pool = pool.filter((t) => t.id !== this.currentTarget.id);
    }
    const idx = Math.floor(this._rng() * pool.length) % pool.length;
    this.currentTarget = pool[idx];
    this.trialStartedAtMs = nowMs;
    this.pausedAccumMs = 0;
    this.pauseStartedAtMs = null;
    this.undoCountThisTrial = 0;
  }

  /**
   * Freeze trial elapsed clock while the user is paused so Pause never
   * creates artificial latency outliers in Avg Time to Speak.
   */
  pauseTrial(nowMs = Date.now()) {
    if (this.completed || this.pauseStartedAtMs !== null) return;
    this.pauseStartedAtMs = nowMs;
  }

  resumeTrial(nowMs = Date.now()) {
    if (this.completed || this.pauseStartedAtMs === null) return;
    this.pausedAccumMs += Math.max(0, nowMs - this.pauseStartedAtMs);
    this.pauseStartedAtMs = null;
  }

  /**
   * Attribute Undo transparently:
   *   - If the immediately preceding trial (k - 1) was an error within the last 8 seconds,
   *     attribute this reflexive Undo to trial k - 1 (and return 'previous').
   *   - Otherwise attribute it to the current trial k (and return 'current').
   */
  recordUndo(nowMs = Date.now()) {
    if (this.completed) return null;
    const prev = this.trials[this.trials.length - 1];
    if (
      prev &&
      prev.correct === false &&
      typeof this.lastErrorAtMs === 'number' &&
      nowMs - this.lastErrorAtMs <= 8000
    ) {
      prev.undoCount = (Number(prev.undoCount) || 0) + 1;
      return 'previous';
    }
    this.undoCountThisTrial += 1;
    return 'current';
  }

  /**
   * Record one tile selection attempt against the current target phrase.
   */
  recordSelection(selectedTile, telemetry = {}, nowMs = Date.now()) {
    if (this.completed || !this.currentTarget || !selectedTile) {
      return { recorded: false, completed: this.completed, trial: null, session: null };
    }

    if (this.pauseStartedAtMs !== null) {
      this.resumeTrial(nowMs);
    }

    const trialIndex = this.trials.length + 1;
    const rawElapsedMs = Math.max(0, nowMs - this.trialStartedAtMs);
    const selectionTimeMs = Math.max(0, Math.round(rawElapsedMs - this.pausedAccumMs));
    const correct = selectedTile.id === this.currentTarget.id;
    this.lastErrorAtMs = correct ? null : nowMs;

    const scanIntervalMs = telemetry.scanIntervalMs ?? null;
    const minSelectMs = telemetry.minSelectMs ?? null;
    const effectiveMetricsMode =
      telemetry.metricsMode === 'all' || telemetry.metricsMode === 'face'
        ? telemetry.metricsMode
        : this.metricsMode;

    // Determine whether Comfort Pace actually deviated from the Fixed baseline on this trial.
    let comfortAdjusted = false;
    if (this.mode === 'comfort') {
      if (typeof telemetry.comfortAdjusted === 'boolean') {
        comfortAdjusted = telemetry.comfortAdjusted;
      } else {
        const scanShifted =
          typeof scanIntervalMs === 'number' && Math.abs(scanIntervalMs - this.baseScanIntervalMs) >= 80;
        const selectShifted =
          typeof minSelectMs === 'number' && Math.abs(minSelectMs - this.baseMinSelectMs) >= 25;
        comfortAdjusted = scanShifted || selectShifted;
      }
    }

    const trial = {
      trialIndex,
      mode: this.mode,
      condition: this.condition,
      metricsMode: effectiveMetricsMode,
      targetPhrase: this.currentTarget.label,
      selectedPhrase: selectedTile.label,
      correct,
      selectionTimeMs,
      undoCount: this.undoCountThisTrial,
      scanIntervalMs,
      minSelectMs,
      comfortAdjusted,
      blinkRatePerMin:
        typeof telemetry.blinkRatePerMin === 'number'
          ? Number(telemetry.blinkRatePerMin.toFixed(1))
          : null,
      avgBlinkDurationMs:
        typeof telemetry.avgBlinkDurationMs === 'number'
          ? Math.round(telemetry.avgBlinkDurationMs)
          : null,
      timestamp: new Date(nowMs).toISOString(),
    };

    this.trials.push(trial);

    if (this.trials.length >= this.totalTrials) {
      this.completed = true;
      this.completedAtIso = new Date(nowMs).toISOString();
      this.currentTarget = null;
      return {
        recorded: true,
        completed: true,
        trial,
        session: this.toSessionRecord(),
      };
    }

    this._pickNextTarget(nowMs);
    return {
      recorded: true,
      completed: false,
      trial,
      session: null,
    };
  }

  isFinished() {
    return Boolean(this.completed);
  }

  toSessionRecord() {
    return {
      id: this.id,
      startedAtIso: this.startedAtIso,
      completedAtIso: this.completedAtIso || new Date().toISOString(),
      mode: this.mode,
      condition: this.condition,
      metricsMode: this.metricsMode,
      completed: this.isFinished(),
      completedTrials: this.trials.length,
      totalTrials: this.totalTrials,
      trials: [...this.trials],
      summary: summarizeTrials(this.trials),
    };
  }
}
