import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadRecordingFrames } from '../src/signals/replayer.js';
import { LongBlinkDetector, DEFAULT_LONG_BLINK_CONFIG } from '../src/detectors/longBlink.js';
import { ReadinessTracker } from '../src/detectors/readinessTracker.js';
import { BlinkStatsTracker } from '../src/detectors/blinkStats.js';
import { BreathingIrregularityDetector } from '../src/detectors/breathingIrregularity.js';
import { ComfortPaceEngine } from '../src/pace/comfortPace.js';
import { normalizeCondition } from '../src/testing/testSession.js';

/**
 * AuraVoice Phase 4 — Controlled Self-Benchmark (N=1) Analyzer, Ablation Runner & SVG Chart Generator.
 *
 * Reads one or more CSV exports (from Test Mode F9) or data/test-sessions.jsonl,
 * groups trials by (condition: fresh | extended) x (mode: fixed | comfort),
 * reports all 4 core metrics (Error Rate, Avg Time to Speak, Total Undos,
 * Pace Adjustment Rate / Slowdown Triggers), emits a 3-arm Ablation table when
 * both Face-Only and Full Vitals data exist, and supports `--replay-ablation <file.jsonl>`
 * to quantify Presage Breathing/Pulse/HRV contributions directly on recorded numeric streams.
 */

function parseArgs(argv) {
  const opts = {
    inputs: [],
    replayAblation: null,
    baselinePath: null,
    baseSelectMs: DEFAULT_LONG_BLINK_CONFIG.minSelectMs,
    includePartial: false,
    outSvg: path.resolve('docs', 'charts', 'ab-results.svg'),
    outMd: null,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') {
      opts.help = true;
    } else if (arg === '--out-svg' && argv[i + 1]) {
      opts.outSvg = path.resolve(argv[++i]);
    } else if (arg === '--out-md' && argv[i + 1]) {
      opts.outMd = path.resolve(argv[++i]);
    } else if (arg === '--replay-ablation' && argv[i + 1]) {
      opts.replayAblation = path.resolve(argv[++i]);
    } else if (arg === '--baseline' && argv[i + 1]) {
      opts.baselinePath = path.resolve(argv[++i]);
    } else if (arg === '--base-select-ms' && argv[i + 1]) {
      const parsed = Number(argv[++i]);
      if (Number.isFinite(parsed) && parsed >= 400 && parsed <= 1200) {
        opts.baseSelectMs = Math.round(parsed);
      }
    } else if (arg === '--include-partial') {
      opts.includePartial = true;
    } else if (!arg.startsWith('-')) {
      opts.inputs.push(path.resolve(arg));
    }
  }
  return opts;
}

function printUsage() {
  console.log(`
AuraVoice Phase 4 — Controlled Self-Benchmark (N=1) & Ablation Analyzer

Usage:
  node scripts/analyze-experiment.mjs [file1.csv|test-sessions.jsonl ...] [options]

  If no input files are specified (and --replay-ablation is not set), reads:
    1. data/test-sessions.jsonl (if present), or
    2. all *.csv files in data/exports/

Options:
  --replay-ablation <file.jsonl>  Simulate Face-Only vs Full Vitals ComfortPaceEngine
                                  side-by-side on a recorded numeric JSONL file
  --baseline <settings.json>      Optional baseline JSON (default: auto-loads data/settings.json
                                  if present, otherwise falls back to Phase 0 defaults)
  --base-select-ms <ms>           Base minSelectMs for replay ablation (default: ${DEFAULT_LONG_BLINK_CONFIG.minSelectMs})
  --include-partial               Include incomplete Test Mode sessions (completed: false) from JSONL
  --out-svg <path>                Output SVG chart path (default: docs/charts/ab-results.svg)
  --out-md <path>                 Optional Markdown report output path
  -h, --help                      Show this help
`.trim());
}

/**
 * Parse RFC-4180 CSV text into an array of row objects.
 */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i += 1;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  if (rows.length < 2) return [];
  const headers = rows[0].map((h) => h.trim());
  const records = [];
  for (let r = 1; r < rows.length; r += 1) {
    const cells = rows[r];
    if (cells.length === 1 && cells[0].trim() === '') continue;
    const obj = {};
    for (let c = 0; c < headers.length; c += 1) {
      obj[headers[c]] = cells[c] ?? '';
    }
    records.push(obj);
  }
  return records;
}

function toOptNum(val) {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

function toBool(val) {
  if (typeof val === 'boolean') return val;
  return String(val ?? '').trim().toLowerCase() === 'true';
}

function normalizeTrial(raw) {
  const mode = String(raw.mode || '').toLowerCase() === 'fixed' ? 'fixed' : 'comfort';
  const condition = normalizeCondition(raw.condition);
  const metricsMode = String(raw.metricsMode || '').toLowerCase() === 'all' ? 'all' : 'face';
  const scanIntervalMs = toOptNum(raw.scanIntervalMs);
  const minSelectMs = toOptNum(raw.minSelectMs);

  let comfortAdjusted = false;
  if (raw.comfortAdjusted !== undefined && raw.comfortAdjusted !== '') {
    comfortAdjusted = toBool(raw.comfortAdjusted);
  } else if (mode === 'comfort') {
    const scanShifted = scanIntervalMs !== null && Math.abs(scanIntervalMs - 1600) >= 80;
    const selectShifted = minSelectMs !== null && Math.abs(minSelectMs - 700) >= 25;
    comfortAdjusted = scanShifted || selectShifted;
  }

  return {
    sessionId: String(raw.sessionId || ''),
    trialIndex: toOptNum(raw.trialIndex) ?? 0,
    mode,
    condition,
    metricsMode,
    targetPhrase: String(raw.targetPhrase || ''),
    selectedPhrase: String(raw.selectedPhrase || ''),
    correct: toBool(raw.correct),
    selectionTimeMs: toOptNum(raw.selectionTimeMs) ?? 0,
    undoCount: toOptNum(raw.undoCount) ?? 0,
    scanIntervalMs,
    minSelectMs,
    comfortAdjusted,
    blinkRatePerMin: toOptNum(raw.blinkRatePerMin),
    avgBlinkDurationMs: toOptNum(raw.avgBlinkDurationMs),
    timestamp: String(raw.timestamp || ''),
  };
}

export function loadTrialsFromFile(filePath, options = {}) {
  const { includePartial = false } = options;
  const ext = path.extname(filePath).toLowerCase();
  const content = fs.readFileSync(filePath, 'utf8');

  if (ext === '.jsonl') {
    const trials = [];
    let skippedPartialSessions = 0;
    let skippedPartialTrials = 0;
    for (const line of content.split(/\r?\n/)) {
      if (!line.trim()) continue;
      try {
        const obj = JSON.parse(line);
        if (Array.isArray(obj.trials)) {
          if (!includePartial && obj.completed === false) {
            skippedPartialSessions += 1;
            skippedPartialTrials += obj.trials.length;
            continue;
          }
          for (const t of obj.trials) {
            trials.push(
              normalizeTrial({
                sessionId: obj.id,
                metricsMode: obj.metricsMode || t.metricsMode,
                ...t,
              })
            );
          }
        } else if (obj.targetPhrase !== undefined) {
          trials.push(normalizeTrial(obj));
        }
      } catch {
        // Ignore malformed lines
      }
    }
    if (skippedPartialSessions > 0) {
      console.warn(
        `Skipped ${skippedPartialSessions} incomplete session(s) (${skippedPartialTrials} trial(s), completed: false) in ${path.basename(filePath)}. Pass --include-partial to include them.`
      );
    }
    return trials;
  }

  return parseCsv(content).map(normalizeTrial);
}

function mean(nums) {
  if (nums.length === 0) return null;
  return nums.reduce((acc, v) => acc + v, 0) / nums.length;
}

function median(nums) {
  if (nums.length === 0) return null;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function computeGroupStats(trials) {
  const n = trials.length;
  if (n === 0) {
    return {
      n: 0,
      errors: 0,
      errorRatePct: null,
      avgTimeMs: null,
      avgTimeSec: null,
      medianTimeMs: null,
      totalUndos: 0,
      slowdownTriggers: 0,
      paceAdjustmentRatePct: null,
      avgScanMs: null,
      avgSelectMs: null,
      avgBlinkRate: null,
      avgBlinkDurMs: null,
    };
  }

  const errors = trials.filter((t) => !t.correct).length;
  const slowdownTriggers = trials.filter((t) => t.comfortAdjusted).length;
  const times = trials.map((t) => t.selectionTimeMs);
  const scans = trials.map((t) => t.scanIntervalMs).filter((v) => v !== null);
  const selects = trials.map((t) => t.minSelectMs).filter((v) => v !== null);
  const rates = trials.map((t) => t.blinkRatePerMin).filter((v) => v !== null);
  const durs = trials.map((t) => t.avgBlinkDurationMs).filter((v) => v !== null);
  const avgTimeMs = Math.round(mean(times));

  return {
    n,
    errors,
    errorRatePct: Number(((errors / n) * 100).toFixed(1)),
    avgTimeMs,
    avgTimeSec: Number((avgTimeMs / 1000).toFixed(2)),
    medianTimeMs: Math.round(median(times)),
    totalUndos: trials.reduce((acc, t) => acc + t.undoCount, 0),
    slowdownTriggers,
    paceAdjustmentRatePct: Number(((slowdownTriggers / n) * 100).toFixed(1)),
    avgScanMs: scans.length ? Math.round(mean(scans)) : null,
    avgSelectMs: selects.length ? Math.round(mean(selects)) : null,
    avgBlinkRate: rates.length ? Number(mean(rates).toFixed(1)) : null,
    avgBlinkDurMs: durs.length ? Math.round(mean(durs)) : null,
  };
}

export function analyzeExperimentTrials(trials) {
  const pick = (cond, mode, metricsMode = null) =>
    trials.filter(
      (t) =>
        (cond === 'all' || t.condition === cond) &&
        t.mode === mode &&
        (metricsMode === null || t.metricsMode === metricsMode)
    );

  const sessionIds = new Set(trials.map((t) => t.sessionId).filter(Boolean));
  const comfortFaceTrials = pick('all', 'comfort', 'face');
  const comfortAllTrials = pick('all', 'comfort', 'all');

  return {
    totalTrials: trials.length,
    sessionCount: sessionIds.size,
    fresh: {
      fixed: computeGroupStats(pick('fresh', 'fixed')),
      comfort: computeGroupStats(pick('fresh', 'comfort')),
    },
    extended: {
      fixed: computeGroupStats(pick('extended', 'fixed')),
      comfort: computeGroupStats(pick('extended', 'comfort')),
    },
    overall: {
      fixed: computeGroupStats(pick('all', 'fixed')),
      comfort: computeGroupStats(pick('all', 'comfort')),
    },
    ablation: {
      hasBothModes: comfortFaceTrials.length > 0 && comfortAllTrials.length > 0,
      fixed: computeGroupStats(pick('all', 'fixed')),
      comfortFaceOnly: computeGroupStats(comfortFaceTrials),
      comfortFullVitals: computeGroupStats(comfortAllTrials),
    },
  };
}

function fmt(val, suffix = '') {
  return val === null || val === undefined ? '—' : `${val}${suffix}`;
}

export function formatMarkdownSummary(summary) {
  const rows = [
    ['Fresh', 'Fixed Pace', summary.fresh.fixed],
    ['Fresh', 'Comfort Pace', summary.fresh.comfort],
    ['Extended Session (Post-25m)', 'Fixed Pace', summary.extended.fixed],
    ['Extended Session (Post-25m)', 'Comfort Pace', summary.extended.comfort],
    ['**Overall**', '**Fixed Pace**', summary.overall.fixed],
    ['**Overall**', '**Comfort Pace**', summary.overall.comfort],
  ];

  const lines = [
    '## Controlled Self-Benchmark (N=1): Fixed Pace vs Comfort Pace',
    '',
    '### Study Disclosure',
    '| Field | Value |',
    '| :--- | :--- |',
    `| Participants | N = 1 (solo author self-benchmark, not a clinical AAC trial) |`,
    `| Completed Sessions / Trials | ${summary.sessionCount || '—'} session(s) · ${summary.totalTrials} total target selections |`,
    `| Error Criterion | \`selectedPhrase !== targetPhrase\` (logged automatically by F9 Test Mode) |`,
    `| Condition Protocol | \`Fresh\` (start of session) vs \`Extended Session (Post-25m)\` (after 25 min continuous screen use, ABBA/BAAB counterbalanced) |`,
    '',
    '### Core 4-Metric Results',
    '| Condition | Mode | Trials | Error Rate | Avg Time to Speak | Median Time | Total Undos | Pace Adj. Rate (Triggers) | Avg Scan (ms) | Avg Hold (ms) |',
    '| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |',
  ];

  for (const [cond, mode, st] of rows) {
    const speakStr = st.avgTimeMs !== null ? `${st.avgTimeSec}s (${st.avgTimeMs} ms)` : '—';
    const adjStr = st.n ? `${st.paceAdjustmentRatePct}% (${st.slowdownTriggers})` : '—';
    lines.push(
      `| ${cond} | ${mode} | ${st.n} | ${fmt(st.errorRatePct, '%')} | ${speakStr} | ${fmt(st.medianTimeMs, ' ms')} | ${st.n ? st.totalUndos : '—'} | ${adjStr} | ${fmt(st.avgScanMs)} | ${fmt(st.avgSelectMs)} |`
    );
  }

  const deltaLine = (label, fixedSt, comfortSt) => {
    if (!fixedSt.n || !comfortSt.n) return `- **${label}:** Incomplete pair (need both Fixed and Comfort trials).`;
    const errDiff = (comfortSt.errorRatePct - fixedSt.errorRatePct).toFixed(1);
    const timeDiff = comfortSt.avgTimeMs - fixedSt.avgTimeMs;
    const undoDiff = comfortSt.totalUndos - fixedSt.totalUndos;
    const sign = (v) => (Number(v) > 0 ? `+${v}` : `${v}`);
    return `- **${label} (Comfort vs Fixed):** Error Rate ${sign(errDiff)} pp · Avg Time to Speak ${sign(timeDiff)} ms · Undos ${sign(undoDiff)} · Comfort Pace Adj. Rate ${comfortSt.paceAdjustmentRatePct}%`;
  };

  lines.push('');
  lines.push('### Key Deltas');
  lines.push(deltaLine('Fresh', summary.fresh.fixed, summary.fresh.comfort));
  lines.push(deltaLine('Extended Session (Post-25m)', summary.extended.fixed, summary.extended.comfort));
  lines.push(deltaLine('Overall', summary.overall.fixed, summary.overall.comfort));

  if (summary.ablation?.hasBothModes) {
    lines.push('');
    lines.push('### 3-Arm Ablation (Fixed vs Comfort Face-Only vs Comfort Full Presage Vitals)');
    lines.push('| Arm | Trials | Error Rate | Avg Time to Speak | Total Undos | Pace Adj. Rate | Avg Scan (ms) | Avg Hold (ms) |');
    lines.push('| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |');
    const arms = [
      ['Fixed Pace (Control)', summary.ablation.fixed],
      ['Comfort Pace — Face-Only', summary.ablation.comfortFaceOnly],
      ['Comfort Pace — Full Presage Vitals', summary.ablation.comfortFullVitals],
    ];
    for (const [label, st] of arms) {
      const speakStr = st.avgTimeMs !== null ? `${st.avgTimeSec}s (${st.avgTimeMs} ms)` : '—';
      lines.push(
        `| ${label} | ${st.n} | ${fmt(st.errorRatePct, '%')} | ${speakStr} | ${st.n ? st.totalUndos : '—'} | ${st.n ? `${st.paceAdjustmentRatePct}%` : '—'} | ${fmt(st.avgScanMs)} | ${fmt(st.avgSelectMs)} |`
      );
    }
  }

  lines.push('');
  lines.push('### Honest Limitations');
  lines.push('- **N=1 author self-benchmark:** Not evaluated with clinical AAC users; real-world eyelid biomechanics, endurance, and motor patterns vary widely.');
  lines.push('- **Eyelid & optical constraints:** Long-blink input is unsuitable for users with severe ptosis or involuntary blepharospasm; heavy glasses glare or poor lighting can degrade EAR stability.');
  lines.push('- **Dual-role blink loop:** Blink timing serves as both input trigger and primary fast pacing proxy, so Comfort Pace is capped conservatively (`minSelectMs <= 850ms` at `700ms` default; `<= 800ms` at `600ms` Phase 4 base) and relies primarily on easing `scanIntervalMs`.');
  lines.push('- **Non-medical scope:** Everyday communication aid only — not a medical, diagnostic, or emergency device.');

  return `${lines.join('\n')}\n`;
}

function loadAblationBaseline(baselinePath = null) {
  const candidate = baselinePath ? path.resolve(baselinePath) : path.resolve('data', 'settings.json');
  if (fs.existsSync(candidate)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(candidate, 'utf8'));
      const b = parsed?.baseline || (parsed?.closeThreshold ? parsed : null);
      if (b && typeof b === 'object') {
        return {
          source: path.relative(process.cwd(), candidate) || candidate,
          closeThreshold: Number(b.closeThreshold) || 0.110,
          openThreshold: Number(b.openThreshold) || 0.140,
          baselineBlinkRatePerMin: Number(b.baselineBlinkRatePerMin) || 15,
          baselineBlinkDurationMs: Number(b.baselineBlinkDurationMs) || 220,
          baselineBreathingAmplitude: b.baselineBreathingAmplitude ?? null,
          sessionVitalsAnchor: b.sessionVitalsAnchor ?? null,
        };
      }
    } catch {
      // Fall back cleanly to Phase 0 defaults
    }
  }
  return {
    source: 'Phase 0 default',
    closeThreshold: 0.110,
    openThreshold: 0.140,
    baselineBlinkRatePerMin: 15,
    baselineBlinkDurationMs: 220,
    baselineBreathingAmplitude: null,
    sessionVitalsAnchor: null,
  };
}

/**
 * Run a deterministic side-by-side ablation simulation of ComfortPaceEngine
 * (`metricsMode = 'face'` vs `metricsMode = 'all'`) on the exact same recorded JSONL file.
 */
export async function runReplayAblation(filePath, { baselinePath = null, baseSelectMs = DEFAULT_LONG_BLINK_CONFIG.minSelectMs } = {}) {
  const frames = await loadRecordingFrames(filePath);
  if (frames.length === 0) {
    throw new Error(`No valid signal frames found in ${path.basename(filePath)}`);
  }

  const baseline = loadAblationBaseline(baselinePath);
  const resolvedBaseSelectMs = Number.isFinite(Number(baseSelectMs))
    ? Math.min(1200, Math.max(400, Math.round(Number(baseSelectMs))))
    : DEFAULT_LONG_BLINK_CONFIG.minSelectMs;

  const simulateArm = (metricsMode) => {
    const detector = new LongBlinkDetector({
      closeThreshold: baseline.closeThreshold,
      openThreshold: baseline.openThreshold,
      minSelectMs: resolvedBaseSelectMs,
    });
    const readiness = new ReadinessTracker({ metricsMode });
    const blinkStats = new BlinkStatsTracker({
      baseline: {
        baselineBlinkRatePerMin: baseline.baselineBlinkRatePerMin,
        baselineBlinkDurationMs: baseline.baselineBlinkDurationMs,
      },
    });
    const breathingDet = new BreathingIrregularityDetector({
      baselineAmplitude: baseline.baselineBreathingAmplitude,
    });
    const pace = new ComfortPaceEngine({
      mode: 'comfort',
      baseScanIntervalMs: 1600,
      baseMinSelectMs: resolvedBaseSelectMs,
    });
    if (baseline.sessionVitalsAnchor) {
      pace.setSessionStartVitals(baseline.sessionVitalsAnchor);
    }

    readiness.updateValidation({ ok: true, codeName: 'kOk', timestampMs: frames[0].timestampMs });

    let lastEvalMs = frames[0].timestampMs;
    const scans = [];
    const selects = [];
    let adjustedCount = 0;
    let breathingReadyFrames = 0;
    let pulseReadyFrames = 0;
    let hrvReadyFrames = 0;
    let vitalsDriverEvals = 0;
    let shortBlinks = 0;
    let longSelects = 0;

    for (const f of frames) {
      const ts = f.timestampMs;
      const snap = readiness.updateFrame(f);
      blinkStats.tick(ts);
      if (snap.breathing.ready) {
        breathingReadyFrames += 1;
        if (f.breathingTrace) breathingDet.update(f.breathingTrace, ts);
      }
      if (snap.pulse.ready) pulseReadyFrames += 1;
      if (snap.hrv.ready) hrvReadyFrames += 1;

      const det = detector.update(f.ear, ts, { sdkBlinking: Boolean(f.sdkBlinking) });
      if (det.event?.type === 'short_blink') {
        shortBlinks += 1;
        blinkStats.recordNaturalBlink(det.event.durationMs, ts);
      } else if (det.event?.type === 'select') {
        longSelects += 1;
      }

      if (det.event?.type === 'short_blink' || ts - lastEvalMs >= 500) {
        lastEvalMs = ts;
        const out = pace.evaluate({
          blinkStats: blinkStats.getStats(ts),
          breathingIrregularity: breathingDet.getMetrics(ts),
          readiness: snap,
        });
        detector.updateConfig({ minSelectMs: out.minSelectMs });
        scans.push(out.scanIntervalMs);
        selects.push(out.minSelectMs);
        if (out.comfortAdjusted) adjustedCount += 1;
        if (
          out.activeSignals.includes('breathing_steadiness') ||
          out.activeSignals.includes('breathing_rate_drift') ||
          out.activeSignals.includes('pulse_drift') ||
          out.activeSignals.includes('hrv_drift')
        ) {
          vitalsDriverEvals += 1;
        }
      }
    }

    const evalCount = scans.length;
    return {
      metricsMode,
      frameCount: frames.length,
      durationSec: Number(((frames[frames.length - 1].timestampMs - frames[0].timestampMs) / 1000).toFixed(1)),
      evalCount,
      shortBlinks,
      longSelects,
      avgScanMs: evalCount ? Math.round(mean(scans)) : 1600,
      maxScanMs: evalCount ? Math.max(...scans) : 1600,
      avgSelectMs: evalCount ? Math.round(mean(selects)) : resolvedBaseSelectMs,
      maxSelectMs: evalCount ? Math.max(...selects) : resolvedBaseSelectMs,
      adjustedRatePct: evalCount ? Number(((adjustedCount / evalCount) * 100).toFixed(1)) : 0,
      breathingReadyPct: Number(((breathingReadyFrames / frames.length) * 100).toFixed(1)),
      pulseReadyPct: Number(((pulseReadyFrames / frames.length) * 100).toFixed(1)),
      hrvReadyPct: Number(((hrvReadyFrames / frames.length) * 100).toFixed(1)),
      vitalsActiveEvalPct: evalCount ? Number(((vitalsDriverEvals / evalCount) * 100).toFixed(1)) : 0,
    };
  };

  return {
    fileName: path.basename(filePath),
    baseSelectMs: resolvedBaseSelectMs,
    baseline,
    faceOnly: simulateArm('face'),
    fullVitals: simulateArm('all'),
  };
}

export function formatReplayAblationMarkdown(res) {
  const f = res.faceOnly;
  const a = res.fullVitals;
  const b = res.baseline;
  const baseSelectMs = res.baseSelectMs ?? DEFAULT_LONG_BLINK_CONFIG.minSelectMs;
  const baselineDesc = b
    ? `${b.source} (close ${b.closeThreshold.toFixed(3)} / open ${b.openThreshold.toFixed(3)} · base hold ${baseSelectMs}ms · ${b.baselineBlinkRatePerMin}/m · ${b.baselineBlinkDurationMs}ms)`
    : `Phase 0 default (base hold ${baseSelectMs}ms)`;
  const fmtPct = (v) => `${Number(v ?? 0).toFixed(1)}%`;
  const lines = [
    `## Replay Ablation Report: Face-Only vs Full Presage Vitals`,
    `- **Recording:** \`${res.fileName}\` (${f.frameCount} numeric frames · ${f.durationSec}s · ${f.shortBlinks} natural ${f.shortBlinks === 1 ? 'blink' : 'blinks'} · ${f.longSelects} deliberate long ${f.longSelects === 1 ? 'blink' : 'blinks'})`,
    `- **Baseline Used:** ${baselineDesc}`,
    '',
    '| Arm | Avg Scan (ms) | Peak Scan (ms) | Avg Hold (ms) | Peak Hold (ms) | Pace Adj. Rate | Breathing READY | Pulse READY | HRV READY | Vitals Active in Pacing |',
    '| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |',
    `| Fixed Pace (Control) | 1600 | 1600 | ${baseSelectMs} | ${baseSelectMs} | 0.0% | n/a | n/a | n/a | 0.0% |`,
    `| Comfort Pace — Face-Only | ${f.avgScanMs} | ${f.maxScanMs} | ${f.avgSelectMs} | ${f.maxSelectMs} | ${fmtPct(f.adjustedRatePct)} | ${fmtPct(f.breathingReadyPct)} | ${fmtPct(f.pulseReadyPct)} | ${fmtPct(f.hrvReadyPct)} | ${fmtPct(f.vitalsActiveEvalPct)} |`,
    `| Comfort Pace — Full Presage Vitals | ${a.avgScanMs} | ${a.maxScanMs} | ${a.avgSelectMs} | ${a.maxSelectMs} | ${fmtPct(a.adjustedRatePct)} | ${fmtPct(a.breathingReadyPct)} | ${fmtPct(a.pulseReadyPct)} | ${fmtPct(a.hrvReadyPct)} | ${fmtPct(a.vitalsActiveEvalPct)} |`,
    '',
    `- **Full Vitals vs Face-Only Delta:** Avg Scan ${a.avgScanMs - f.avgScanMs >= 0 ? '+' : ''}${a.avgScanMs - f.avgScanMs} ms · Peak Scan ${a.maxScanMs - f.maxScanMs >= 0 ? '+' : ''}${a.maxScanMs - f.maxScanMs} ms · Avg Hold ${a.avgSelectMs - f.avgSelectMs >= 0 ? '+' : ''}${a.avgSelectMs - f.avgSelectMs} ms`,
  ];
  return `${lines.join('\n')}\n`;
}

function escapeXml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Render a Warm Dark Graphite + Instrument Teal 4-panel SVG comparison chart matching AuraVoice's UI.
 */
export function buildExperimentSvg(summary) {
  const W = 1240;
  const H = 480;

  const panels = [
    {
      title: 'Error rate (%) — lower is better',
      unit: '%',
      freshFixed: summary.fresh.fixed.errorRatePct,
      freshComfort: summary.fresh.comfort.errorRatePct,
      extFixed: summary.extended.fixed.errorRatePct,
      extComfort: summary.extended.comfort.errorRatePct,
    },
    {
      title: 'Avg time to speak (s)',
      unit: 's',
      freshFixed: summary.fresh.fixed.avgTimeSec,
      freshComfort: summary.fresh.comfort.avgTimeSec,
      extFixed: summary.extended.fixed.avgTimeSec,
      extComfort: summary.extended.comfort.avgTimeSec,
    },
    {
      title: 'Total undos — lower is better',
      unit: '',
      freshFixed: summary.fresh.fixed.n ? summary.fresh.fixed.totalUndos : null,
      freshComfort: summary.fresh.comfort.n ? summary.fresh.comfort.totalUndos : null,
      extFixed: summary.extended.fixed.n ? summary.extended.fixed.totalUndos : null,
      extComfort: summary.extended.comfort.n ? summary.extended.comfort.totalUndos : null,
    },
    {
      title: 'Pace adjustment rate (%)',
      unit: '%',
      freshFixed: summary.fresh.fixed.n ? summary.fresh.fixed.paceAdjustmentRatePct : null,
      freshComfort: summary.fresh.comfort.n ? summary.fresh.comfort.paceAdjustmentRatePct : null,
      extFixed: summary.extended.fixed.n ? summary.extended.fixed.paceAdjustmentRatePct : null,
      extComfort: summary.extended.comfort.n ? summary.extended.comfort.paceAdjustmentRatePct : null,
    },
  ];

  const panelW = 278;
  const panelGap = 20;
  const startX = 32;
  const panelY = 96;
  const panelH = 292;

  const svgParts = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="AuraVoice Controlled Self-Benchmark (N=1) Results">`,
    `<defs>`,
    `  <pattern id="fixedHatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">`,
    `    <rect width="6" height="6" fill="#34322e"/>`,
    `    <line x1="0" y1="0" x2="0" y2="6" stroke="#8d887f" stroke-width="1.5"/>`,
    `  </pattern>`,
    `</defs>`,
    `<rect width="${W}" height="${H}" rx="16" fill="#121211"/>`,
    `<text x="32" y="40" fill="#f0ece4" font-family="Segoe UI, system-ui, sans-serif" font-size="21" font-weight="600">AuraVoice Controlled Self-Benchmark (N=1): Fixed Pace vs Comfort Pace</text>`,
    `<text x="32" y="64" fill="#9c968c" font-family="Segoe UI, system-ui, sans-serif" font-size="13">ABBA / BAAB counterbalanced study · ${summary.totalTrials} total trials · Single local @smartspectra/node-sdk pipeline</text>`,
    // Legend
    `<rect x="${W - 318}" y="22" width="14" height="14" rx="3" fill="url(#fixedHatch)" stroke="#8d887f" stroke-width="1"/>`,
    `<text x="${W - 296}" y="34" fill="#beb8ae" font-family="Segoe UI, system-ui, sans-serif" font-size="13" font-weight="500">Fixed Pace</text>`,
    `<rect x="${W - 190}" y="22" width="14" height="14" rx="3" fill="#34c6b8"/>`,
    `<text x="${W - 168}" y="34" fill="#f0ece4" font-family="Segoe UI, system-ui, sans-serif" font-size="13" font-weight="500">Comfort Pace</text>`,
  ];

  panels.forEach((p, idx) => {
    const x0 = startX + idx * (panelW + panelGap);
    svgParts.push(
      `<rect x="${x0}" y="${panelY}" width="${panelW}" height="${panelH}" rx="12" fill="#181816" stroke="rgba(240,236,228,0.16)" stroke-width="1"/>`,
      `<text x="${x0 + panelW / 2}" y="${panelY + 28}" text-anchor="middle" fill="#f0ece4" font-family="Segoe UI, system-ui, sans-serif" font-size="13" font-weight="500">${escapeXml(p.title)}</text>`
    );

    const vals = [p.freshFixed, p.freshComfort, p.extFixed, p.extComfort].filter(
      (v) => typeof v === 'number' && Number.isFinite(v)
    );
    const maxVal = Math.max(1, ...vals);

    const chartTop = panelY + 58;
    const chartBottom = panelY + panelH - 52;
    const chartH = chartBottom - chartTop;

    for (const frac of [0, 0.5, 1]) {
      const gy = chartBottom - frac * chartH;
      svgParts.push(
        `<line x1="${x0 + 20}" y1="${gy.toFixed(1)}" x2="${x0 + panelW - 20}" y2="${gy.toFixed(1)}" stroke="${frac === 0 ? 'rgba(240,236,228,0.22)' : 'rgba(240,236,228,0.08)'}" stroke-width="1" stroke-dasharray="${frac === 0 ? 'none' : '4,4'}"/>`
      );
    }

    const groups = [
      { label: 'Fresh', center: x0 + panelW * 0.28, fixed: p.freshFixed, comfort: p.freshComfort },
      { label: 'Post-25m', center: x0 + panelW * 0.72, fixed: p.extFixed, comfort: p.extComfort },
    ];

    const barW = 34;
    const barGap = 8;

    for (const g of groups) {
      const bars = [
        { val: g.fixed, x: g.center - barW - barGap / 2, isFixed: true },
        { val: g.comfort, x: g.center + barGap / 2, isFixed: false },
      ];

      for (const b of bars) {
        if (typeof b.val === 'number' && Number.isFinite(b.val)) {
          const bh = Math.max(4, (b.val / maxVal) * chartH);
          const by = chartBottom - bh;
          const fill = b.isFixed ? 'url(#fixedHatch)' : '#34c6b8';
          const stroke = b.isFixed ? ' stroke="#8d887f" stroke-width="1"' : '';
          svgParts.push(
            `<rect x="${b.x.toFixed(1)}" y="${by.toFixed(1)}" width="${barW}" height="${bh.toFixed(1)}" rx="4" fill="${fill}"${stroke}/>`,
            `<text x="${(b.x + barW / 2).toFixed(1)}" y="${(by - 7).toFixed(1)}" text-anchor="middle" fill="#f0ece4" font-family="Cascadia Mono, Consolas, monospace" font-size="11" font-weight="500">${escapeXml(`${b.val}${p.unit}`)}</text>`
          );
        } else {
          svgParts.push(
            `<text x="${(b.x + barW / 2).toFixed(1)}" y="${(chartBottom - 10).toFixed(1)}" text-anchor="middle" fill="#9c968c" font-family="Cascadia Mono, Consolas, monospace" font-size="10">n/a</text>`
          );
        }
      }

      svgParts.push(
        `<text x="${g.center.toFixed(1)}" y="${chartBottom + 24}" text-anchor="middle" fill="#beb8ae" font-family="Segoe UI, system-ui, sans-serif" font-size="12" font-weight="500">${g.label}</text>`
      );
    }
  });

  const stripY = 408;
  const cfFresh = summary.fresh.comfort;
  const cfExt = summary.extended.comfort;
  const adaptText =
    `Comfort Pace Live Adaptation — Fresh: scan ${fmt(cfFresh.avgScanMs, ' ms')} · hold ${fmt(cfFresh.avgSelectMs, ' ms')}   |   ` +
    `Extended (Post-25m): scan ${fmt(cfExt.avgScanMs, ' ms')} · hold ${fmt(cfExt.avgSelectMs, ' ms')}`;

  svgParts.push(
    `<rect x="32" y="${stripY}" width="${W - 64}" height="44" rx="10" fill="#181816" stroke="rgba(52,198,184,0.45)" stroke-width="1"/>`,
    `<text x="${W / 2}" y="${stripY + 27}" text-anchor="middle" fill="#f0ece4" font-family="Cascadia Mono, Consolas, monospace" font-size="12.5" font-weight="500">${escapeXml(adaptText)}</text>`,
    `</svg>`
  );

  return `${svgParts.join('\n')}\n`;
}

function discoverDefaultInputs() {
  const jsonlPath = path.resolve('data', 'test-sessions.jsonl');
  if (fs.existsSync(jsonlPath)) {
    return [jsonlPath];
  }
  const exportsDir = path.resolve('data', 'exports');
  if (fs.existsSync(exportsDir)) {
    const csvs = fs
      .readdirSync(exportsDir)
      .filter((f) => f.toLowerCase().endsWith('.csv'))
      .map((f) => path.join(exportsDir, f));
    if (csvs.length > 0) return csvs;
  }
  return [];
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printUsage();
    process.exit(0);
  }

  if (opts.replayAblation) {
    if (!fs.existsSync(opts.replayAblation)) {
      console.error(`Replay file not found: ${opts.replayAblation}`);
      process.exit(1);
    }
    const ablationRes = await runReplayAblation(opts.replayAblation, {
      baselinePath: opts.baselinePath,
      baseSelectMs: opts.baseSelectMs,
    });
    const md = formatReplayAblationMarkdown(ablationRes);
    console.log(md);
    if (opts.outMd) {
      fs.mkdirSync(path.dirname(opts.outMd), { recursive: true });
      fs.writeFileSync(opts.outMd, md, 'utf8');
      console.log(`Saved ablation Markdown -> ${opts.outMd}`);
    }
    if (opts.inputs.length === 0) return;
  }

  const inputs = opts.inputs.length > 0 ? opts.inputs : discoverDefaultInputs();
  if (inputs.length === 0) {
    console.error(
      'No experiment data found.\n' +
      'Run Test Mode (F9) sessions first, pass explicit .csv / .jsonl paths, or run --replay-ablation <file.jsonl>:\n' +
      '  npm run analyze:experiment -- data/exports/auravoice-test-*.csv\n' +
      '  npm run analyze:experiment -- --replay-ablation data/recordings/<session>.jsonl'
    );
    process.exit(1);
  }

  const allTrials = [];
  for (const filePath of inputs) {
    if (!fs.existsSync(filePath)) {
      console.error(`File not found: ${filePath}`);
      process.exit(1);
    }
    allTrials.push(...loadTrialsFromFile(filePath, { includePartial: opts.includePartial }));
  }

  if (allTrials.length === 0) {
    console.error('No trial rows found in the provided file(s).');
    process.exit(1);
  }

  const summary = analyzeExperimentTrials(allTrials);
  const md = formatMarkdownSummary(summary);
  console.log(md);

  fs.mkdirSync(path.dirname(opts.outSvg), { recursive: true });
  fs.writeFileSync(opts.outSvg, buildExperimentSvg(summary), 'utf8');
  console.log(`Saved SVG chart -> ${opts.outSvg}`);

  if (opts.outMd) {
    fs.mkdirSync(path.dirname(opts.outMd), { recursive: true });
    fs.writeFileSync(opts.outMd, md, 'utf8');
    console.log(`Saved Markdown report -> ${opts.outMd}`);
  }
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  main().catch((err) => {
    console.error(err.message || err);
    process.exit(1);
  });
}
