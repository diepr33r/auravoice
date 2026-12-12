import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';

// Standard 6-point eye landmark topologies: [p1(outer), p2(upper1), p3(upper2), p4(inner), p5(lower2), p6(lower1)]
const TOPOLOGIES = {
  mediapipe468: {
    name: 'MediaPipe Face Mesh (468 / 478 landmarks)',
    leftEye: [33, 160, 158, 133, 153, 144],
    rightEye: [362, 385, 387, 263, 373, 380],
  },
  dlib68: {
    name: 'dlib 68-point facial landmarks',
    leftEye: [36, 37, 38, 39, 40, 41],
    rightEye: [42, 43, 44, 45, 46, 47],
  },
};

function parseIndexList(raw) {
  const parts = raw.split(',').map((s) => Number(s.trim()));
  if (parts.length !== 6 || parts.some((n) => !Number.isInteger(n) || n < 0)) {
    throw new Error(`Expected 6 non-negative integer indices, got "${raw}"`);
  }
  return parts;
}

function parseArgs(argv) {
  const opts = {
    file: null,
    closeThreshold: null,
    openThreshold: null,
    minMs: 600,
    pauseMs: 2500,
    cooldownMs: 500,
    leftEye: null,
    rightEye: null,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      opts.help = true;
    } else if (arg === '--close-threshold' && argv[i + 1]) {
      opts.closeThreshold = Number(argv[++i]);
    } else if (arg === '--open-threshold' && argv[i + 1]) {
      opts.openThreshold = Number(argv[++i]);
    } else if (arg === '--min-ms' && argv[i + 1]) {
      opts.minMs = Number(argv[++i]);
    } else if (arg === '--pause-ms' && argv[i + 1]) {
      opts.pauseMs = Number(argv[++i]);
    } else if (arg === '--cooldown-ms' && argv[i + 1]) {
      opts.cooldownMs = Number(argv[++i]);
    } else if (arg === '--left-eye' && argv[i + 1]) {
      opts.leftEye = parseIndexList(argv[++i]);
    } else if (arg === '--right-eye' && argv[i + 1]) {
      opts.rightEye = parseIndexList(argv[++i]);
    } else if (!arg.startsWith('-') && !opts.file) {
      opts.file = arg;
    }
  }
  return opts;
}

function printUsage() {
  console.log(`
AuraVoice Phase 0 — Eye Aspect Ratio (EAR) & Long-Blink Analyzer (Test A)

Usage:
  node spike/analyze-ear.mjs [recording.jsonl] [options]

  If recording.jsonl is omitted, the newest file in spike/recordings/ is used.

Options:
  --close-threshold <f>   EAR threshold to enter eye-closed state (auto if omitted)
  --open-threshold <f>    EAR threshold to exit eye-closed state (hysteresis; auto if omitted)
  --min-ms <ms>           Minimum closure duration for a long blink (default: 600)
  --pause-ms <ms>         Duration threshold for a pause hold (default: 2500)
  --cooldown-ms <ms>      Minimum gap after a long-blink trigger (default: 500)
  --left-eye i1..i6       Custom 6 landmark indices for left eye (comma-separated)
  --right-eye i1..i6      Custom 6 landmark indices for right eye (comma-separated)
  -h, --help              Show this help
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

function dist(a, b) {
  const dx = (a.x ?? 0) - (b.x ?? 0);
  const dy = (a.y ?? 0) - (b.y ?? 0);
  return Math.hypot(dx, dy);
}

function computeEyeEar(points, idx) {
  const [p1, p2, p3, p4, p5, p6] = idx.map((i) => points[i]);
  if (!p1 || !p2 || !p3 || !p4 || !p5 || !p6) return null;
  const horiz = dist(p1, p4);
  if (horiz <= 1e-6) return null;
  const vert = dist(p2, p6) + dist(p3, p5);
  return vert / (2 * horiz);
}

function percentile(sorted, p) {
  if (sorted.length === 0) return null;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((p / 100) * (sorted.length - 1))));
  return sorted[idx];
}

function statsOf(values) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const sum = sorted.reduce((acc, v) => acc + v, 0);
  return {
    n: sorted.length,
    min: sorted[0],
    p5: percentile(sorted, 5),
    p10: percentile(sorted, 10),
    p25: percentile(sorted, 25),
    median: percentile(sorted, 50),
    p75: percentile(sorted, 75),
    p90: percentile(sorted, 90),
    max: sorted[sorted.length - 1],
    mean: sum / sorted.length,
  };
}

function detectClosures(samples, { closeThreshold, openThreshold, minMs, pauseMs, cooldownMs }) {
  const events = [];
  let closed = false;
  let startTimeMs = 0;
  let minEar = Infinity;
  let sdkBlinkHits = 0;
  let lastLongBlinkEndMs = -Infinity;

  for (const s of samples) {
    if (!closed) {
      if (s.ear <= closeThreshold) {
        closed = true;
        startTimeMs = s.timeMs;
        minEar = s.ear;
        sdkBlinkHits = s.sdkBlink ? 1 : 0;
      }
    } else {
      if (s.ear < minEar) minEar = s.ear;
      if (s.sdkBlink) sdkBlinkHits += 1;

      if (s.ear >= openThreshold) {
        const durationMs = s.timeMs - startTimeMs;
        let kind = 'SHORT_BLINK';
        let cooledDown = false;
        if (durationMs >= pauseMs) {
          kind = 'PAUSE_HOLD';
        } else if (durationMs >= minMs) {
          if (startTimeMs - lastLongBlinkEndMs < cooldownMs) {
            kind = 'COOLDOWN_SKIPPED';
            cooledDown = true;
          } else {
            kind = 'LONG_BLINK';
            lastLongBlinkEndMs = s.timeMs;
          }
        }
        events.push({
          startOffsetSec: (startTimeMs - samples[0].timeMs) / 1000,
          durationMs,
          minEar,
          sdkBlinkHits,
          kind,
          cooledDown,
        });
        closed = false;
      }
    }
  }

  return events;
}

function fmt(val, digits = 3) {
  return typeof val === 'number' && Number.isFinite(val) ? val.toFixed(digits) : 'n/a';
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printUsage();
    process.exit(0);
  }

  const targetFile = opts.file ? path.resolve(opts.file) : findLatestRecording();
  if (!targetFile || !fs.existsSync(targetFile)) {
    console.error('No recording file found. Run `npm run spike:signals` first or pass a .jsonl file path.');
    process.exit(1);
  }

  console.log(`=== AuraVoice EAR & Long-Blink Analysis ===`);
  console.log(`File: ${targetFile}`);

  const rl = readline.createInterface({
    input: fs.createReadStream(targetFile, { encoding: 'utf8' }),
    crlfDelay: Infinity,
  });

  const pointCountFreq = new Map();
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let totalLandmarkFrames = 0;
  let stableLandmarkFrames = 0;
  let latestSdkBlink = false;
  const rawFrames = [];

  for await (const line of rl) {
    if (!line.trim()) continue;
    let rec;
    try {
      rec = JSON.parse(line);
    } catch {
      continue;
    }
    if (rec.type !== 'metrics' || !rec.face) continue;

    if (Array.isArray(rec.face.blinking) && rec.face.blinking.length > 0) {
      latestSdkBlink = Boolean(rec.face.blinking[rec.face.blinking.length - 1].detected);
    }

    if (Array.isArray(rec.face.landmarks)) {
      for (const lm of rec.face.landmarks) {
        const pts = lm.value || [];
        totalLandmarkFrames += 1;
        if (lm.stable) stableLandmarkFrames += 1;
        pointCountFreq.set(pts.length, (pointCountFreq.get(pts.length) || 0) + 1);

        for (const p of pts) {
          if (p.x < minX) minX = p.x;
          if (p.x > maxX) maxX = p.x;
          if (p.y < minY) minY = p.y;
          if (p.y > maxY) maxY = p.y;
        }

        const timeMs =
          typeof lm.timestamp === 'number' && lm.timestamp > 0
            ? lm.timestamp / 1000
            : rec.wallTimeMs;

        rawFrames.push({
          timeMs,
          pts,
          stable: Boolean(lm.stable),
          reset: Boolean(lm.reset),
          sdkBlink: latestSdkBlink,
        });
      }
    }
  }

  if (rawFrames.length === 0) {
    console.error('No landmark frames found in this recording.');
    process.exit(1);
  }

  rawFrames.sort((a, b) => a.timeMs - b.timeMs);
  const durationSec = (rawFrames[rawFrames.length - 1].timeMs - rawFrames[0].timeMs) / 1000;
  const effectiveHz = durationSec > 0 ? rawFrames.length / durationSec : 0;

  // Determine dominant landmark count
  const sortedCounts = [...pointCountFreq.entries()].sort((a, b) => b[1] - a[1]);
  const dominantCount = sortedCounts[0][0];

  console.log(`\n--- Landmark Telemetry Inspection ---`);
  console.log(`Frames       : ${totalLandmarkFrames} (${stableLandmarkFrames} stable, ${((stableLandmarkFrames / totalLandmarkFrames) * 100).toFixed(1)}%)`);
  console.log(`Duration     : ${durationSec.toFixed(1)}s | Effective rate: ${effectiveHz.toFixed(1)} Hz`);
  console.log(`Point counts : ${sortedCounts.map(([k, v]) => `${k} pts (${v} frames)`).join(', ')}`);
  console.log(`Coord range  : x=[${fmt(minX, 4)} .. ${fmt(maxX, 4)}], y=[${fmt(minY, 4)} .. ${fmt(maxY, 4)}]`);

  let leftIdx = opts.leftEye;
  let rightIdx = opts.rightEye;
  let topologyName = 'Custom CLI indices';

  if (!leftIdx || !rightIdx) {
    if (dominantCount === 468 || dominantCount === 478) {
      topologyName = TOPOLOGIES.mediapipe468.name;
      leftIdx = TOPOLOGIES.mediapipe468.leftEye;
      rightIdx = TOPOLOGIES.mediapipe468.rightEye;
    } else if (dominantCount === 68) {
      topologyName = TOPOLOGIES.dlib68.name;
      leftIdx = TOPOLOGIES.dlib68.leftEye;
      rightIdx = TOPOLOGIES.dlib68.rightEye;
    } else {
      console.error(
        `\nUNRECOGNIZED landmark topology (${dominantCount} points).\n` +
        `Cannot assume eye landmark indices automatically. Inspect the recorded points and re-run with:\n` +
        `  node spike/analyze-ear.mjs <file> --left-eye i1,i2,i3,i4,i5,i6 --right-eye i1,i2,i3,i4,i5,i6`
      );
      process.exit(2);
    }
  }

  console.log(`Eye topology : ${topologyName}`);
  console.log(`Indices      : left=[${leftIdx.join(',')}] right=[${rightIdx.join(',')}]`);

  const samples = [];
  const earWhenSdkBlinkTrue = [];
  const earWhenSdkBlinkFalse = [];

  for (const frame of rawFrames) {
    if (frame.pts.length < Math.max(...leftIdx, ...rightIdx) + 1) continue;
    const leftEar = computeEyeEar(frame.pts, leftIdx);
    const rightEar = computeEyeEar(frame.pts, rightIdx);
    if (leftEar == null || rightEar == null) continue;
    const ear = (leftEar + rightEar) / 2;
    samples.push({
      timeMs: frame.timeMs,
      ear,
      leftEar,
      rightEar,
      stable: frame.stable,
      sdkBlink: frame.sdkBlink,
    });
    if (frame.sdkBlink) earWhenSdkBlinkTrue.push(ear);
    else earWhenSdkBlinkFalse.push(ear);
  }

  const allStats = statsOf(samples.map((s) => s.ear));
  const openStats = statsOf(earWhenSdkBlinkFalse);
  const blinkStats = statsOf(earWhenSdkBlinkTrue);

  console.log(`\n--- EAR Distribution ---`);
  console.log(
    `All frames (n=${allStats.n}): min=${fmt(allStats.min)} p5=${fmt(allStats.p5)} p10=${fmt(allStats.p10)} ` +
    `median=${fmt(allStats.median)} p90=${fmt(allStats.p90)} max=${fmt(allStats.max)}`
  );
  if (openStats) {
    console.log(`When SDK blinking=false (n=${openStats.n}): median=${fmt(openStats.median)} mean=${fmt(openStats.mean)}`);
  }
  if (blinkStats) {
    console.log(`When SDK blinking=true  (n=${blinkStats.n}): median=${fmt(blinkStats.median)} mean=${fmt(blinkStats.mean)} min=${fmt(blinkStats.min)}`);
    const separation = (openStats?.median ?? 0) - blinkStats.median;
    console.log(`EAR drop during SDK blink: ${fmt(separation)} (${separation > 0.04 ? 'GOOD separation' : 'WEAK separation — verify landmark indices!'})`);
  } else {
    console.log('When SDK blinking=true  (n=0): SDK blinking flag did not trigger in this recording.');
  }

  // Auto thresholds if not provided: midpoint between p5 (closed) and median (open) with hysteresis
  const openRef = openStats?.median ?? allStats.median;
  const closedRef = Math.min(allStats.p5, blinkStats?.median ?? allStats.p5);
  const autoClose = Number((closedRef + (openRef - closedRef) * 0.45).toFixed(3));
  const autoOpen = Number((closedRef + (openRef - closedRef) * 0.62).toFixed(3));

  const closeThreshold = opts.closeThreshold ?? autoClose;
  const openThreshold = opts.openThreshold ?? Math.max(closeThreshold + 0.02, autoOpen);

  console.log(`\n--- Long-Blink Detection (Hysteresis) ---`);
  console.log(
    `Thresholds: close <= ${fmt(closeThreshold)} | open >= ${fmt(openThreshold)} | ` +
    `minMs=${opts.minMs}ms | pauseMs=${opts.pauseMs}ms | cooldown=${opts.cooldownMs}ms`
  );

  const events = detectClosures(samples, {
    closeThreshold,
    openThreshold,
    minMs: opts.minMs,
    pauseMs: opts.pauseMs,
    cooldownMs: opts.cooldownMs,
  });

  const longBlinks = events.filter((e) => e.kind === 'LONG_BLINK');
  const shortBlinks = events.filter((e) => e.kind === 'SHORT_BLINK');
  const pauseHolds = events.filter((e) => e.kind === 'PAUSE_HOLD');
  const sdkMissedLongBlinks = longBlinks.filter((e) => e.sdkBlinkHits === 0).length;

  console.log(
    `Detected closures: total=${events.length} | SHORT_BLINK=${shortBlinks.length} | ` +
    `LONG_BLINK=${longBlinks.length} | PAUSE_HOLD=${pauseHolds.length}`
  );
  console.log(`Long blinks where SDK blinking flag never fired: ${sdkMissedLongBlinks}/${longBlinks.length}`);

  if (events.length > 0) {
    console.log(`\nDetailed closure events (showing LONG_BLINK, PAUSE_HOLD, and closures >= 250ms):`);
    const notable = events.filter((e) => e.kind !== 'SHORT_BLINK' || e.durationMs >= 250);
    if (notable.length === 0) {
      console.log('  (none >= 250ms)');
    } else {
      for (let i = 0; i < notable.length; i += 1) {
        const e = notable[i];
        console.log(
          `  #${String(i + 1).padStart(2, ' ')} t=${e.startOffsetSec.toFixed(1).padStart(5, ' ')}s | ` +
          `dur=${String(Math.round(e.durationMs)).padStart(4, ' ')}ms | minEAR=${fmt(e.minEar)} | ` +
          `sdkBlinkHits=${String(e.sdkBlinkHits).padStart(2, ' ')} | ${e.kind}`
        );
      }
    }
  }

  // Quick threshold sweep to assist calibration for Gate A
  console.log(`\n--- Threshold Sweep (LONG_BLINK counts) ---`);
  const sweepThresholds = [
    Number((closeThreshold - 0.03).toFixed(3)),
    closeThreshold,
    Number((closeThreshold + 0.03).toFixed(3)),
  ].filter((t) => t > 0.05);
  const sweepDurations = [450, 550, 600, 700, 800];

  console.log(`closeThr \\ minMs | ${sweepDurations.map((d) => `${d}ms`.padStart(6, ' ')).join(' | ')}`);
  console.log('-'.repeat(18 + sweepDurations.length * 9));
  for (const thr of sweepThresholds) {
    const row = sweepDurations.map((minMs) => {
      const evs = detectClosures(samples, {
        closeThreshold: thr,
        openThreshold: thr + 0.025,
        minMs,
        pauseMs: opts.pauseMs,
        cooldownMs: opts.cooldownMs,
      });
      return String(evs.filter((e) => e.kind === 'LONG_BLINK').length).padStart(6, ' ');
    });
    console.log(`${fmt(thr).padStart(16, ' ')} | ${row.join(' | ')}`);
  }

  console.log(`\n--- Phase 0 Gate A Reference ---`);
  console.log(`Target: >= 18/20 long blinks detected on deliberate test, AND <= 1 false positive in 5 min natural use.`);
}

main().catch((err) => {
  console.error('Fatal error:', err);
  process.exit(1);
});
