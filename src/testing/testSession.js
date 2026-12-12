/**
 * F9 — Self-Scoring Test Mode Engine, A/B Comparison Aggregator, and RFC-4180 CSV Exporter.
 *
 * Designed directly for Phase 4 controlled A/B validation:
 *   Fixed Pace vs Comfort Pace × Fresh vs Fatigued conditions × 10 / 25 / 50 trials.
 */

export const CSV_COLUMNS = Object.freeze([
  'sessionId',
  'trialIndex',
  'mode',
  'condition',
  'targetPhrase',
  'selectedPhrase',
  'correct',
  'selectionTimeMs',
  'undoCount',
  'scanIntervalMs',
  'minSelectMs',
  'blinkRatePerMin',
  'avgBlinkDurationMs',
  'timestamp',
]);

/**
 * Compute aggregate accuracy, latency, and undo metrics over a list of trials.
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
      totalUndos: 0,
    };
  }

  let correctCount = 0;
  let totalTimeMs = 0;
  let totalUndos = 0;

  for (const t of trials) {
    if (t.correct) correctCount += 1;
    totalTimeMs += Number(t.selectionTimeMs) || 0;
    totalUndos += Number(t.undoCount) || 0;
  }

  const errorCount = totalTrials - correctCount;
  const errorRatePct = Number(((errorCount / totalTrials) * 100).toFixed(1));
  const accuracyPct = Number(((correctCount / totalTrials) * 100).toFixed(1));
  const avgSelectionTimeMs = Math.round(totalTimeMs / totalTrials);

  return {
    totalTrials,
    correctCount,
    errorCount,
    errorRatePct,
    accuracyPct,
    avgSelectionTimeMs,
    totalUndos,
  };
}

/**
 * Aggregate saved Test Mode sessions into a Fixed Pace vs Comfort Pace A/B summary
 * for the Canvas comparison charts.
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
        rows.push({ sessionId: item.id || '', ...trial });
      }
    } else if (item && typeof item === 'object') {
      rows.push({ sessionId: item.sessionId || '', ...item });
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
    totalTrials = 10,
    candidateTiles = [],
    rng = Math.random,
  } = {}) {
    this.id = `test_${Date.now()}`;
    this.mode = mode === 'fixed' ? 'fixed' : 'comfort';
    this.condition = condition === 'fatigued' ? 'fatigued' : 'fresh';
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
    this.undoCountThisTrial = 0;
  }

  recordUndo() {
    if (!this.completed) {
      this.undoCountThisTrial += 1;
    }
  }

  /**
   * Record one tile selection attempt against the current target phrase.
   */
  recordSelection(selectedTile, telemetry = {}, nowMs = Date.now()) {
    if (this.completed || !this.currentTarget || !selectedTile) {
      return { recorded: false, completed: this.completed, trial: null, session: null };
    }

    const trialIndex = this.trials.length + 1;
    const selectionTimeMs = Math.max(0, Math.round(nowMs - this.trialStartedAtMs));
    const correct = selectedTile.id === this.currentTarget.id;

    const trial = {
      trialIndex,
      mode: this.mode,
      condition: this.condition,
      targetPhrase: this.currentTarget.label,
      selectedPhrase: selectedTile.label,
      correct,
      selectionTimeMs,
      undoCount: this.undoCountThisTrial,
      scanIntervalMs: telemetry.scanIntervalMs ?? null,
      minSelectMs: telemetry.minSelectMs ?? null,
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

  toSessionRecord() {
    return {
      id: this.id,
      startedAtIso: this.startedAtIso,
      completedAtIso: this.completedAtIso || new Date().toISOString(),
      mode: this.mode,
      condition: this.condition,
      totalTrials: this.totalTrials,
      trials: [...this.trials],
      summary: summarizeTrials(this.trials),
    };
  }
}
