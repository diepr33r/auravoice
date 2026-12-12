import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * AuraVoice Phase 4 — A/B Experiment Analyzer & Dark-Theme SVG Chart Generator.
 *
 * Reads one or more CSV exports (from Test Mode F9) or data/test-sessions.jsonl,
 * groups trials by (condition: fresh | fatigued) x (mode: fixed | comfort),
 * prints a ready-to-paste Markdown summary table, and writes a crisp SVG chart
 * to docs/charts/ab-results.svg.
 */

function parseArgs(argv) {
  const opts = {
    inputs: [],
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
    } else if (!arg.startsWith('-')) {
      opts.inputs.push(path.resolve(arg));
    }
  }
  return opts;
}

function printUsage() {
  console.log(`
AuraVoice Phase 4 — A/B Experiment Analyzer (Fixed Pace vs Comfort Pace)

Usage:
  node scripts/analyze-experiment.mjs [file1.csv|test-sessions.jsonl ...] [options]

  If no input files are specified, automatically reads:
    1. data/test-sessions.jsonl (if present), or
    2. all *.csv files in data/exports/

Options:
  --out-svg <path>   Output SVG chart path (default: docs/charts/ab-results.svg)
  --out-md <path>    Optional Markdown report output path
  -h, --help         Show this help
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

function normalizeTrial(raw) {
  const mode = String(raw.mode || '').toLowerCase() === 'fixed' ? 'fixed' : 'comfort';
  const condition = String(raw.condition || '').toLowerCase() === 'fatigued' ? 'fatigued' : 'fresh';
  const correct =
    typeof raw.correct === 'boolean'
      ? raw.correct
      : String(raw.correct).trim().toLowerCase() === 'true';

  return {
    sessionId: String(raw.sessionId || ''),
    trialIndex: toOptNum(raw.trialIndex) ?? 0,
    mode,
    condition,
    targetPhrase: String(raw.targetPhrase || ''),
    selectedPhrase: String(raw.selectedPhrase || ''),
    correct,
    selectionTimeMs: toOptNum(raw.selectionTimeMs) ?? 0,
    undoCount: toOptNum(raw.undoCount) ?? 0,
    scanIntervalMs: toOptNum(raw.scanIntervalMs),
    minSelectMs: toOptNum(raw.minSelectMs),
    blinkRatePerMin: toOptNum(raw.blinkRatePerMin),
    avgBlinkDurationMs: toOptNum(raw.avgBlinkDurationMs),
    timestamp: String(raw.timestamp || ''),
  };
}

export function loadTrialsFromFile(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  const content = fs.readFileSync(filePath, 'utf8');

  if (ext === '.jsonl') {
    const trials = [];
    for (const line of content.split(/\r?\n/)) {
      if (!line.trim()) continue;
      try {
        const obj = JSON.parse(line);
        if (Array.isArray(obj.trials)) {
          for (const t of obj.trials) {
            trials.push(normalizeTrial({ sessionId: obj.id, ...t }));
          }
        } else if (obj.targetPhrase !== undefined) {
          trials.push(normalizeTrial(obj));
        }
      } catch {
        // Ignore malformed lines
      }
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
      medianTimeMs: null,
      totalUndos: 0,
      avgScanMs: null,
      avgSelectMs: null,
      avgBlinkRate: null,
      avgBlinkDurMs: null,
    };
  }

  const errors = trials.filter((t) => !t.correct).length;
  const times = trials.map((t) => t.selectionTimeMs);
  const scans = trials.map((t) => t.scanIntervalMs).filter((v) => v !== null);
  const selects = trials.map((t) => t.minSelectMs).filter((v) => v !== null);
  const rates = trials.map((t) => t.blinkRatePerMin).filter((v) => v !== null);
  const durs = trials.map((t) => t.avgBlinkDurationMs).filter((v) => v !== null);

  return {
    n,
    errors,
    errorRatePct: Number(((errors / n) * 100).toFixed(1)),
    avgTimeMs: Math.round(mean(times)),
    medianTimeMs: Math.round(median(times)),
    totalUndos: trials.reduce((acc, t) => acc + t.undoCount, 0),
    avgScanMs: scans.length ? Math.round(mean(scans)) : null,
    avgSelectMs: selects.length ? Math.round(mean(selects)) : null,
    avgBlinkRate: rates.length ? Number(mean(rates).toFixed(1)) : null,
    avgBlinkDurMs: durs.length ? Math.round(mean(durs)) : null,
  };
}

export function analyzeExperimentTrials(trials) {
  const pick = (cond, mode) =>
    trials.filter((t) => (cond === 'all' || t.condition === cond) && t.mode === mode);

  return {
    totalTrials: trials.length,
    fresh: {
      fixed: computeGroupStats(pick('fresh', 'fixed')),
      comfort: computeGroupStats(pick('fresh', 'comfort')),
    },
    fatigued: {
      fixed: computeGroupStats(pick('fatigued', 'fixed')),
      comfort: computeGroupStats(pick('fatigued', 'comfort')),
    },
    overall: {
      fixed: computeGroupStats(pick('all', 'fixed')),
      comfort: computeGroupStats(pick('all', 'comfort')),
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
    ['Fatigued', 'Fixed Pace', summary.fatigued.fixed],
    ['Fatigued', 'Comfort Pace', summary.fatigued.comfort],
    ['**Overall**', '**Fixed Pace**', summary.overall.fixed],
    ['**Overall**', '**Comfort Pace**', summary.overall.comfort],
  ];

  const lines = [
    '## A/B Experiment Summary (Fixed Pace vs Comfort Pace)',
    '',
    '| Condition | Mode | Trials | Error Rate | Avg Time | Median Time | Total Undos | Avg Scan (ms) | Avg Min-Select (ms) |',
    '| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |',
  ];

  for (const [cond, mode, st] of rows) {
    lines.push(
      `| ${cond} | ${mode} | ${st.n} | ${fmt(st.errorRatePct, '%')} | ${fmt(st.avgTimeMs, ' ms')} | ${fmt(st.medianTimeMs, ' ms')} | ${st.n ? st.totalUndos : '—'} | ${fmt(st.avgScanMs)} | ${fmt(st.avgSelectMs)} |`
    );
  }

  const deltaLine = (label, fixedSt, comfortSt) => {
    if (!fixedSt.n || !comfortSt.n) return `- **${label}:** Incomplete pair (need both Fixed and Comfort trials).`;
    const errDiff = (comfortSt.errorRatePct - fixedSt.errorRatePct).toFixed(1);
    const timeDiff = comfortSt.avgTimeMs - fixedSt.avgTimeMs;
    const undoDiff = comfortSt.totalUndos - fixedSt.totalUndos;
    const sign = (v) => (Number(v) > 0 ? `+${v}` : `${v}`);
    return `- **${label} (Comfort vs Fixed):** Error Rate ${sign(errDiff)} pp · Avg Time ${sign(timeDiff)} ms · Undos ${sign(undoDiff)}`;
  };

  lines.push('');
  lines.push('### Key Deltas');
  lines.push(deltaLine('Fresh', summary.fresh.fixed, summary.fresh.comfort));
  lines.push(deltaLine('Fatigued', summary.fatigued.fixed, summary.fatigued.comfort));
  lines.push(deltaLine('Overall', summary.overall.fixed, summary.overall.comfort));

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
 * Render a dark-theme 3-panel SVG comparison chart matching AuraVoice's palette.
 */
export function buildExperimentSvg(summary) {
  const W = 1120;
  const H = 470;

  const panels = [
    {
      title: 'Error Rate (%) — Lower is Better',
      unit: '%',
      freshFixed: summary.fresh.fixed.errorRatePct,
      freshComfort: summary.fresh.comfort.errorRatePct,
      fatiguedFixed: summary.fatigued.fixed.errorRatePct,
      fatiguedComfort: summary.fatigued.comfort.errorRatePct,
    },
    {
      title: 'Avg Selection Time (ms)',
      unit: ' ms',
      freshFixed: summary.fresh.fixed.avgTimeMs,
      freshComfort: summary.fresh.comfort.avgTimeMs,
      fatiguedFixed: summary.fatigued.fixed.avgTimeMs,
      fatiguedComfort: summary.fatigued.comfort.avgTimeMs,
    },
    {
      title: 'Total Undos — Lower is Better',
      unit: '',
      freshFixed: summary.fresh.fixed.n ? summary.fresh.fixed.totalUndos : null,
      freshComfort: summary.fresh.comfort.n ? summary.fresh.comfort.totalUndos : null,
      fatiguedFixed: summary.fatigued.fixed.n ? summary.fatigued.fixed.totalUndos : null,
      fatiguedComfort: summary.fatigued.comfort.n ? summary.fatigued.comfort.totalUndos : null,
    },
  ];

  const panelW = 336;
  const panelGap = 24;
  const startX = 32;
  const panelY = 92;
  const panelH = 290;

  const svgParts = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="AuraVoice A/B Experiment Results">`,
    `<rect width="${W}" height="${H}" rx="16" fill="#0b1220"/>`,
    `<text x="32" y="40" fill="#f8fafc" font-family="Segoe UI, system-ui, sans-serif" font-size="22" font-weight="800">AuraVoice A/B Validation: Fixed Pace vs Comfort Pace</text>`,
    `<text x="32" y="64" fill="#94a3b8" font-family="Segoe UI, system-ui, sans-serif" font-size="13">ABBA counterbalanced within-subject study (n = 1 · ${summary.totalTrials} total trials · Live SmartSpectra SDK)</text>`,
    // Legend
    `<rect x="${W - 310}" y="22" width="14" height="14" rx="3" fill="#f59e0b"/>`,
    `<text x="${W - 290}" y="34" fill="#fde68a" font-family="Segoe UI, system-ui, sans-serif" font-size="13" font-weight="700">Fixed Pace</text>`,
    `<rect x="${W - 185}" y="22" width="14" height="14" rx="3" fill="#22c55e"/>`,
    `<text x="${W - 165}" y="34" fill="#bbf7d0" font-family="Segoe UI, system-ui, sans-serif" font-size="13" font-weight="700">Comfort Pace</text>`,
  ];

  panels.forEach((p, idx) => {
    const x0 = startX + idx * (panelW + panelGap);
    svgParts.push(
      `<rect x="${x0}" y="${panelY}" width="${panelW}" height="${panelH}" rx="12" fill="#131f35" stroke="#2c4166" stroke-width="1.5"/>`,
      `<text x="${x0 + panelW / 2}" y="${panelY + 28}" text-anchor="middle" fill="#e2e8f0" font-family="Segoe UI, system-ui, sans-serif" font-size="14" font-weight="700">${escapeXml(p.title)}</text>`
    );

    const vals = [p.freshFixed, p.freshComfort, p.fatiguedFixed, p.fatiguedComfort].filter(
      (v) => typeof v === 'number' && Number.isFinite(v)
    );
    const maxVal = Math.max(1, ...vals);

    const chartTop = panelY + 58;
    const chartBottom = panelY + panelH - 52;
    const chartH = chartBottom - chartTop;

    // Subtle horizontal gridlines (0%, 50%, 100%)
    for (const frac of [0, 0.5, 1]) {
      const gy = chartBottom - frac * chartH;
      svgParts.push(
        `<line x1="${x0 + 24}" y1="${gy.toFixed(1)}" x2="${x0 + panelW - 24}" y2="${gy.toFixed(1)}" stroke="#243554" stroke-width="1" stroke-dasharray="${frac === 0 ? 'none' : '4,4'}"/>`
      );
    }

    const groups = [
      { label: 'Fresh', center: x0 + panelW * 0.29, fixed: p.freshFixed, comfort: p.freshComfort },
      { label: 'Fatigued', center: x0 + panelW * 0.71, fixed: p.fatiguedFixed, comfort: p.fatiguedComfort },
    ];

    const barW = 42;
    const barGap = 10;

    for (const g of groups) {
      const bars = [
        { val: g.fixed, x: g.center - barW - barGap / 2, color: '#f59e0b' },
        { val: g.comfort, x: g.center + barGap / 2, color: '#22c55e' },
      ];

      for (const b of bars) {
        if (typeof b.val === 'number' && Number.isFinite(b.val)) {
          const bh = Math.max(4, (b.val / maxVal) * chartH);
          const by = chartBottom - bh;
          svgParts.push(
            `<rect x="${b.x.toFixed(1)}" y="${by.toFixed(1)}" width="${barW}" height="${bh.toFixed(1)}" rx="5" fill="${b.color}"/>`,
            `<text x="${(b.x + barW / 2).toFixed(1)}" y="${(by - 7).toFixed(1)}" text-anchor="middle" fill="#f8fafc" font-family="Consolas, monospace" font-size="12" font-weight="700">${escapeXml(`${b.val}${p.unit}`)}</text>`
          );
        } else {
          svgParts.push(
            `<text x="${(b.x + barW / 2).toFixed(1)}" y="${(chartBottom - 10).toFixed(1)}" text-anchor="middle" fill="#64748b" font-family="Segoe UI, system-ui, sans-serif" font-size="11">n/a</text>`
          );
        }
      }

      svgParts.push(
        `<text x="${g.center.toFixed(1)}" y="${chartBottom + 24}" text-anchor="middle" fill="#cbd5e1" font-family="Segoe UI, system-ui, sans-serif" font-size="13" font-weight="700">${g.label}</text>`
      );
    }
  });

  // Bottom adaptation strip showing how Comfort Pace actually shifted scan/select thresholds
  const stripY = 402;
  const cfFresh = summary.fresh.comfort;
  const cfFat = summary.fatigued.comfort;
  const adaptText =
    `Comfort Pace Live Adaptation — Fresh: scan ${fmt(cfFresh.avgScanMs, ' ms')} · min-select ${fmt(cfFresh.avgSelectMs, ' ms')}   |   ` +
    `Fatigued: scan ${fmt(cfFat.avgScanMs, ' ms')} · min-select ${fmt(cfFat.avgSelectMs, ' ms')}`;

  svgParts.push(
    `<rect x="32" y="${stripY}" width="${W - 64}" height="44" rx="10" fill="#131f35" stroke="#38bdf8" stroke-width="1"/>`,
    `<text x="${W / 2}" y="${stripY + 27}" text-anchor="middle" fill="#bae6fd" font-family="Consolas, monospace" font-size="13" font-weight="700">${escapeXml(adaptText)}</text>`,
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

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printUsage();
    process.exit(0);
  }

  const inputs = opts.inputs.length > 0 ? opts.inputs : discoverDefaultInputs();
  if (inputs.length === 0) {
    console.error(
      'No experiment data found.\n' +
      'Run Test Mode (F9) sessions first or pass explicit .csv / .jsonl paths:\n' +
      '  npm run analyze:experiment -- data/exports/auravoice-test-*.csv'
    );
    process.exit(1);
  }

  const allTrials = [];
  for (const filePath of inputs) {
    if (!fs.existsSync(filePath)) {
      console.error(`File not found: ${filePath}`);
      process.exit(1);
    }
    allTrials.push(...loadTrialsFromFile(filePath));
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
  main();
}
