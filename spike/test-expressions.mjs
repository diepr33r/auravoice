import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

const FOCUS_EXPRESSIONS = ['HAPPY', 'SURPRISE', 'NEUTRAL'];
const ALL_EXPRESSIONS = [
  'HAPPY',
  'SURPRISE',
  'NEUTRAL',
  'ANGRY',
  'CONTEMPT',
  'DISGUST',
  'FEAR',
  'SAD',
];

function parseArgs(argv) {
  const opts = {
    files: [],
    bucketSec: 5,
    happyThreshold: 35,
    surpriseThreshold: 35,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      opts.help = true;
    } else if (arg === '--bucket-sec' && argv[i + 1]) {
      opts.bucketSec = Number(argv[++i]);
    } else if (arg === '--happy-threshold' && argv[i + 1]) {
      opts.happyThreshold = Number(argv[++i]);
    } else if (arg === '--surprise-threshold' && argv[i + 1]) {
      opts.surpriseThreshold = Number(argv[++i]);
    } else if (!arg.startsWith('-')) {
      opts.files.push(arg);
    }
  }
  return opts;
}

function printUsage() {
  console.log(`
AuraVoice Phase 0 — Facial Expression Analyzer (Test C)

Usage:
  node spike/test-expressions.mjs [recording1.jsonl ...] [options]

  If no file is given, the newest .jsonl in spike/recordings/ is analyzed.

Options:
  --bucket-sec <sec>          Timeline bucket width in seconds (default: 5)
  --happy-threshold <0-100>   Confidence threshold for Warm tone (default: 35)
  --surprise-threshold <0-100> Confidence threshold for Curious tone (default: 35)
  -h, --help                  Show this help
`.trim());
}

function findLatestRecording() {
  const dir = path.resolve('spike', 'recordings');
  if (!fs.existsSync(dir)) return null;
  const files = fs
    .readdirSync(dir)
    .filter((f) => f.endsWith('.jsonl'))
    .map((f) => {
      const full = path.join(dir, f);
      return { full, mtimeMs: fs.statSync(full).mtimeMs };
    })
    .sort((a, b) => b.mtimeMs - a.mtimeMs);
  return files[0]?.full || null;
}

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((p / 100) * (sorted.length - 1))));
  return sorted[idx];
}

function summarize(values) {
  if (values.length === 0) return { mean: 0, median: 0, p90: 0, max: 0 };
  const sorted = [...values].sort((a, b) => a - b);
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  return {
    mean: sum / sorted.length,
    median: percentile(sorted, 50),
    p90: percentile(sorted, 90),
    max: sorted[sorted.length - 1],
  };
}

function mapAuraVoiceTone(avgScores, { happyThreshold, surpriseThreshold }) {
  const happy = avgScores.HAPPY || 0;
  const surprise = avgScores.SURPRISE || 0;
  if (happy >= happyThreshold && happy >= surprise) return 'Warm';
  if (surprise >= surpriseThreshold && surprise > happy) return 'Curious';
  return 'Calm';
}

async function analyzeFile(filePath, opts) {
  console.log(`\n============================================================`);
  console.log(`File: ${filePath}`);
  console.log(`============================================================`);

  const rl = readline.createInterface({
    input: fs.createReadStream(filePath, { encoding: 'utf8' }),
    crlfDelay: Infinity,
  });

  const samples = [];
  for await (const line of rl) {
    if (!line.trim()) continue;
    let rec;
    try {
      rec = JSON.parse(line);
    } catch {
      continue;
    }
    if (rec.type !== 'metrics' || !rec.face || !Array.isArray(rec.face.expression)) continue;

    for (const ex of rec.face.expression) {
      const map = {};
      let topName = 'UNSPECIFIED';
      let topConf = -1;
      for (const s of ex.scores || []) {
        const name = s.name || `TYPE_${s.type}`;
        const conf = Number(s.confidence ?? 0);
        map[name] = conf;
        if (conf > topConf) {
          topConf = conf;
          topName = name;
        }
      }
      const timeMs =
        typeof ex.timestamp === 'number' && ex.timestamp > 0
          ? ex.timestamp / 1000
          : rec.wallTimeMs;

      samples.push({
        timeMs,
        stable: Boolean(ex.stable),
        scores: map,
        topName,
        topConf,
      });
    }
  }

  if (samples.length === 0) {
    console.log('No expression samples found in this recording.');
    return;
  }

  samples.sort((a, b) => a.timeMs - b.timeMs);
  const startMs = samples[0].timeMs;
  const durationSec = (samples[samples.length - 1].timeMs - startMs) / 1000;
  const stableCount = samples.filter((s) => s.stable).length;
  const hz = durationSec > 0 ? samples.length / durationSec : 0;

  console.log(
    `Samples: ${samples.length} | Duration: ${durationSec.toFixed(1)}s | ` +
    `Rate: ${hz.toFixed(1)} Hz | Stable: ${stableCount}/${samples.length} (${((stableCount / samples.length) * 100).toFixed(1)}%)`
  );

  // Overall distribution table
  console.log(`\n--- Expression Confidence Distribution (0 - 100%) ---`);
  console.log(
    `${'Expression'.padEnd(12)} | ${'Mean'.padStart(6)} | ${'Median'.padStart(6)} | ` +
    `${'P90'.padStart(6)} | ${'Max'.padStart(6)} | ${'Top-1 %'.padStart(7)}`
  );
  console.log('-'.repeat(58));

  for (const name of ALL_EXPRESSIONS) {
    const vals = samples.map((s) => s.scores[name] ?? 0);
    const st = summarize(vals);
    const top1Pct = (samples.filter((s) => s.topName === name).length / samples.length) * 100;
    const marker = FOCUS_EXPRESSIONS.includes(name) ? '*' : ' ';
    console.log(
      `${(marker + name).padEnd(12)} | ${st.mean.toFixed(1).padStart(6)} | ${st.median.toFixed(1).padStart(6)} | ` +
      `${st.p90.toFixed(1).padStart(6)} | ${st.max.toFixed(1).padStart(6)} | ${top1Pct.toFixed(1).padStart(6)}%`
    );
  }

  // Timeline bucket table
  const bucketMs = Math.max(1, opts.bucketSec) * 1000;
  const buckets = new Map();
  for (const s of samples) {
    const idx = Math.floor((s.timeMs - startMs) / bucketMs);
    if (!buckets.has(idx)) buckets.set(idx, []);
    buckets.get(idx).push(s);
  }

  console.log(`\n--- Timeline (${opts.bucketSec}s buckets) — HAPPY / SURPRISE / NEUTRAL -> AuraVoice Tone ---`);
  console.log(
    `${'Window'.padEnd(11)} | ${'N'.padStart(3)} | ${'Stab%'.padStart(5)} | ` +
    `${'HAPPY'.padStart(6)} | ${'SURPR'.padStart(6)} | ${'NEUTR'.padStart(6)} | ${'Top-1'.padEnd(9)} | Mapped Tone`
  );
  console.log('-'.repeat(76));

  const sortedBucketKeys = [...buckets.keys()].sort((a, b) => a - b);
  for (const idx of sortedBucketKeys) {
    const list = buckets.get(idx);
    const t0 = idx * opts.bucketSec;
    const t1 = t0 + opts.bucketSec;
    const stabPct = (list.filter((s) => s.stable).length / list.length) * 100;

    const avg = {};
    for (const name of ALL_EXPRESSIONS) {
      avg[name] = list.reduce((acc, s) => acc + (s.scores[name] ?? 0), 0) / list.length;
    }

    const topName = ALL_EXPRESSIONS.reduce((best, name) => (avg[name] > (avg[best] ?? -1) ? name : best), 'NEUTRAL');
    const tone = mapAuraVoiceTone(avg, opts);

    console.log(
      `${`${t0}-${t1}s`.padEnd(11)} | ${String(list.length).padStart(3)} | ${stabPct.toFixed(0).padStart(4)}% | ` +
      `${avg.HAPPY.toFixed(1).padStart(6)} | ${avg.SURPRISE.toFixed(1).padStart(6)} | ${avg.NEUTRAL.toFixed(1).padStart(6)} | ` +
      `${topName.padEnd(9)} | ${tone}`
    );
  }

  // 1-second rolling window summary (mirrors AuraVoice F4 behavior)
  const toneCounts = { Warm: 0, Curious: 0, Calm: 0 };
  const secBuckets = new Map();
  for (const s of samples) {
    const secIdx = Math.floor((s.timeMs - startMs) / 1000);
    if (!secBuckets.has(secIdx)) secBuckets.set(secIdx, []);
    secBuckets.get(secIdx).push(s);
  }
  for (const list of secBuckets.values()) {
    const avg = {
      HAPPY: list.reduce((a, s) => a + (s.scores.HAPPY ?? 0), 0) / list.length,
      SURPRISE: list.reduce((a, s) => a + (s.scores.SURPRISE ?? 0), 0) / list.length,
    };
    toneCounts[mapAuraVoiceTone(avg, opts)] += 1;
  }

  console.log(
    `\n1s-window tone distribution (happy>=${opts.happyThreshold}, surprise>=${opts.surpriseThreshold}): ` +
    `Warm=${toneCounts.Warm}s | Curious=${toneCounts.Curious}s | Calm=${toneCounts.Calm}s`
  );
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printUsage();
    process.exit(0);
  }

  let files = opts.files.map((f) => path.resolve(f));
  if (files.length === 0) {
    const latest = findLatestRecording();
    if (!latest) {
      console.error('No recording file found. Run `npm run spike:signals -- --label expressions` first.');
      process.exit(1);
    }
    files = [latest];
  }

  for (const file of files) {
    if (!fs.existsSync(file)) {
      console.error(`File not found: ${file}`);
      continue;
    }
    await analyzeFile(file, opts);
  }
}

main().catch((err) => {
  console.error('Fatal error:', err);
  process.exit(1);
});
