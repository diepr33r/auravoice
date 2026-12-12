import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import {
  SmartSpectraSDK,
  CameraSelection,
  ProcessingStatus,
  ValidationCode,
  SmartSpectraErrorCode,
  SmartSpectraLogLevel,
  faceMetrics,
  breathingMetrics,
  cardioMetrics,
} from '@smartspectra/node-sdk';
import { decodeMetrics, presage } from '@smartspectra/node-sdk/messages';

const ExpressionType = presage.smartspectra.ExpressionType;

function invertEnum(obj) {
  const out = new Map();
  for (const [k, v] of Object.entries(obj)) {
    if (typeof v === 'number') out.set(v, k);
  }
  return out;
}

const PROCESSING_STATUS_NAMES = invertEnum(ProcessingStatus);
const VALIDATION_CODE_NAMES = invertEnum(ValidationCode);
const ERROR_CODE_NAMES = invertEnum(SmartSpectraErrorCode);
const EXPRESSION_TYPE_NAMES = invertEnum(ExpressionType);

function toNum(val) {
  if (val == null) return null;
  if (typeof val === 'number') return val;
  if (typeof val === 'object' && typeof val.toNumber === 'function') return val.toNumber();
  const n = Number(val);
  return Number.isNaN(n) ? null : n;
}

function parseArgs(argv) {
  const opts = {
    label: 'session',
    metrics: 'all',
    cameraId: null,
    cameraIndex: null,
    durationSec: null,
    record: true,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      opts.help = true;
    } else if (arg === '--label' && argv[i + 1]) {
      opts.label = argv[++i];
    } else if (arg === '--metrics' && argv[i + 1]) {
      opts.metrics = argv[++i];
    } else if (arg === '--camera-id' && argv[i + 1]) {
      opts.cameraId = argv[++i];
    } else if (arg === '--camera-index' && argv[i + 1]) {
      opts.cameraIndex = Number(argv[++i]);
    } else if (arg === '--duration' && argv[i + 1]) {
      opts.durationSec = Number(argv[++i]);
    } else if (arg === '--no-record') {
      opts.record = false;
    }
  }
  return opts;
}

function resolveRequestedMetrics(mode) {
  switch (mode) {
    case 'face':
      return [...faceMetrics];
    case 'face-cardio':
      return [...faceMetrics, ...cardioMetrics];
    case 'all':
    default:
      return [...faceMetrics, ...breathingMetrics, ...cardioMetrics];
  }
}

function printUsage() {
  console.log(`
AuraVoice Phase 0 — Live SmartSpectra Signal Logger

Usage:
  node spike/log-signals.mjs [options]

Options:
  --label <name>         Session label for JSONL filename (e.g. baseline, long-blink, expressions)
  --metrics <preset>     Metric bundle: all (default), face-cardio (no chest check), or face
  --duration <seconds>   Automatically stop after N seconds (optional)
  --camera-index <n>     Select camera by 0-based index from availableCameras()
  --camera-id <id>       Select camera by exact opaque ID
  --no-record            Do not write JSONL output to spike/recordings/
  -h, --help             Show this help
`.trim());
}

function formatTimestampForFile(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return (
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-` +
    `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  );
}

function sanitizeLabel(label) {
  return String(label || 'session')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'session';
}

function serializeMetrics(decoded) {
  const face = decoded.face
    ? {
        landmarks: (decoded.face.landmarks || []).map((lm) => ({
          timestamp: toNum(lm.timestamp),
          stable: Boolean(lm.stable),
          reset: Boolean(lm.reset),
          value: (lm.value || []).map((pt) => ({
            x: pt.x ?? 0,
            y: pt.y ?? 0,
          })),
        })),
        blinking: (decoded.face.blinking || []).map((b) => ({
          timestamp: toNum(b.timestamp),
          detected: Boolean(b.detected),
          stable: Boolean(b.stable),
        })),
        talking: (decoded.face.talking || []).map((t) => ({
          timestamp: toNum(t.timestamp),
          detected: Boolean(t.detected),
          stable: Boolean(t.stable),
        })),
        expression: (decoded.face.expression || []).map((ex) => ({
          timestamp: toNum(ex.timestamp),
          stable: Boolean(ex.stable),
          scores: (ex.scores || []).map((s) => ({
            type: s.type ?? 0,
            name: EXPRESSION_TYPE_NAMES.get(s.type ?? 0) || `TYPE_${s.type}`,
            confidence: s.confidence ?? 0,
          })),
        })),
      }
    : null;

  const breathing = decoded.breathing
    ? {
        rate: (decoded.breathing.rate || []).map((r) => ({
          timestamp: toNum(r.timestamp),
          value: r.value ?? null,
          confidence: r.confidence ?? null,
          stable: Boolean(r.stable),
        })),
        upperTrace: (decoded.breathing.upperTrace || []).map((u) => ({
          timestamp: toNum(u.timestamp),
          value: u.value ?? null,
          stable: Boolean(u.stable),
        })),
        lowerTrace: (decoded.breathing.lowerTrace || []).map((l) => ({
          timestamp: toNum(l.timestamp),
          value: l.value ?? null,
          stable: Boolean(l.stable),
        })),
      }
    : null;

  const cardio = decoded.cardio
    ? {
        pulseRate: (decoded.cardio.pulseRate || []).map((p) => ({
          timestamp: toNum(p.timestamp),
          value: p.value ?? null,
          confidence: p.confidence ?? null,
          stable: Boolean(p.stable),
        })),
        hrv: (decoded.cardio.hrv || []).map((h) => ({
          timestamp: toNum(h.timestamp),
          rmssd: h.rmssd ?? null,
          meanNn: h.meanNn ?? null,
          sdnn: h.sdnn ?? null,
          baevsky: h.baevsky ?? null,
          confidence: h.confidence ?? null,
          stable: Boolean(h.stable),
        })),
      }
    : null;

  return { face, breathing, cardio };
}

function computeLandmarkBounds(points) {
  if (!points || points.length === 0) return null;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const pt of points) {
    if (pt.x < minX) minX = pt.x;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.y < minY) minY = pt.y;
    if (pt.y > maxY) maxY = pt.y;
  }
  return { count: points.length, minX, maxX, minY, maxY };
}

function fmtNum(val, digits = 1) {
  return typeof val === 'number' && Number.isFinite(val) ? val.toFixed(digits) : 'n/a';
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printUsage();
    process.exit(0);
  }

  const apiKey = (process.env.SMARTSPECTRA_API_KEY || '').trim();
  if (!apiKey || apiKey === 'your_api_key_here') {
    console.error(
      'ERROR: Missing valid SMARTSPECTRA_API_KEY in .env.\n' +
      'Please copy .env.example to .env and set SMARTSPECTRA_API_KEY=<your_real_key>.'
    );
    process.exit(1);
  }

  console.log(`=== AuraVoice Phase 0 Signal Logger (SmartSpectra SDK v${SmartSpectraSDK.version}) ===`);

  let cameras = [];
  try {
    cameras = SmartSpectraSDK.availableCameras();
  } catch (err) {
    console.error('Failed to list cameras:', err.message);
  }

  console.log(`Detected cameras (${cameras.length}):`);
  for (let i = 0; i < cameras.length; i += 1) {
    const cam = cameras[i];
    console.log(`  [${i}] ${cam.name || '(unnamed)'} | facing=${cam.facing} | lens=${cam.lensType} | id=${cam.id}`);
  }

  let cameraSelection = CameraSelection.default;
  if (opts.cameraId) {
    cameraSelection = CameraSelection.byId(opts.cameraId);
  } else if (opts.cameraIndex !== null && !Number.isNaN(opts.cameraIndex)) {
    if (!cameras[opts.cameraIndex]) {
      console.error(`ERROR: --camera-index ${opts.cameraIndex} out of range (found ${cameras.length} cameras).`);
      process.exit(1);
    }
    cameraSelection = CameraSelection.byId(cameras[opts.cameraIndex].id);
  }

  const requestedMetrics = resolveRequestedMetrics(opts.metrics);
  console.log(`Requested metrics (${opts.metrics}): [${requestedMetrics.join(', ')}] (enableTelemetry: false)`);

  let outPath = null;
  let writeStream = null;
  if (opts.record) {
    const recordingsDir = path.resolve('spike', 'recordings');
    fs.mkdirSync(recordingsDir, { recursive: true });
    const filename = `${formatTimestampForFile()}_${sanitizeLabel(opts.label)}.jsonl`;
    outPath = path.join(recordingsDir, filename);
    writeStream = fs.createWriteStream(outPath, { encoding: 'utf8' });
    console.log(`Recording numeric signals (NO video/frames) -> ${outPath}`);
  } else {
    console.log('Recording disabled (--no-record).');
  }

  function writeRecord(record) {
    if (writeStream && !writeStream.destroyed) {
      writeStream.write(`${JSON.stringify(record)}\n`);
    }
  }

  const startedAtMs = Date.now();
  writeRecord({
    type: 'session_start',
    sdkVersion: SmartSpectraSDK.version,
    label: opts.label,
    startedAtIso: new Date(startedAtMs).toISOString(),
    cameraSelection,
    cameras,
    requestedMetrics,
    enableTelemetry: false,
  });

  const sdk = new SmartSpectraSDK({
    apiKey,
    requestedMetrics,
    enableTelemetry: false,
    logLevel: SmartSpectraLogLevel.kWarning,
  });

  // Rolling per-second state for live console output
  const state = {
    totalPackets: 0,
    packetsInSec: 0,
    landmarkSamplesInSec: 0,
    blinkTrueInSec: 0,
    upperTraceInSec: 0,
    processingStatus: ProcessingStatus.kUninitialized,
    validation: { code: null, name: 'WAITING', hint: '' },
    landmarks: null,
    blinking: null,
    talking: null,
    expression: null,
    breathingRate: null,
    upperTrace: null,
    pulseRate: null,
    hrv: null,
  };

  sdk.on('processingStatus', (status) => {
    state.processingStatus = status;
    const statusName = PROCESSING_STATUS_NAMES.get(status) || `STATUS_${status}`;
    console.log(`[STATUS] processingStatus = ${statusName} (${status})`);
    writeRecord({
      type: 'processing_status',
      wallTimeMs: Date.now(),
      status,
      statusName,
    });
  });

  sdk.on('validationStatus', (code, timestampUs, hint) => {
    const codeName = VALIDATION_CODE_NAMES.get(code) || `CODE_${code}`;
    state.validation = { code, name: codeName, hint: hint || '' };
    writeRecord({
      type: 'validation_status',
      wallTimeMs: Date.now(),
      timestampUs: toNum(timestampUs),
      code,
      codeName,
      hint: hint || '',
    });
  });

  let retryCount = 0;
  sdk.on('error', (code, message, retryable) => {
    const codeName = ERROR_CODE_NAMES.get(code) || `ERR_${code}`;
    console.error(`[SDK ERROR] ${codeName} (${code}) retryable=${retryable}: ${message}`);
    writeRecord({
      type: 'error',
      wallTimeMs: Date.now(),
      code,
      codeName,
      message,
      retryable: Boolean(retryable),
    });
    if (retryable && !shuttingDown && retryCount < 2) {
      retryCount += 1;
      console.log(`[RECOVERY] Retryable error — resetting and restarting SDK (attempt ${retryCount}/2)...`);
      setTimeout(() => {
        if (shuttingDown) return;
        try {
          sdk.reset();
          sdk.start();
        } catch (err) {
          console.error('[RECOVERY] Restart failed:', err.message);
        }
      }, 500);
    }
  });

  sdk.on('metrics', (buf, timestampUs) => {
    state.totalPackets += 1;
    state.packetsInSec += 1;

    let decoded;
    try {
      decoded = decodeMetrics(buf);
    } catch (err) {
      console.error('[DECODE ERROR]', err.message);
      return;
    }

    const packet = serializeMetrics(decoded);
    const wallTimeMs = Date.now();

    writeRecord({
      type: 'metrics',
      wallTimeMs,
      timestampUs: toNum(timestampUs),
      ...packet,
    });

    if (packet.face) {
      const lms = packet.face.landmarks;
      if (lms.length > 0) {
        state.landmarkSamplesInSec += lms.length;
        const latest = lms[lms.length - 1];
        state.landmarks = {
          bounds: computeLandmarkBounds(latest.value),
          stable: latest.stable,
          reset: latest.reset,
        };
      }

      const blinks = packet.face.blinking;
      if (blinks.length > 0) {
        for (const b of blinks) {
          if (b.detected) state.blinkTrueInSec += 1;
        }
        state.blinking = blinks[blinks.length - 1];
      }

      const talks = packet.face.talking;
      if (talks.length > 0) {
        state.talking = talks[talks.length - 1];
      }

      const exprs = packet.face.expression;
      if (exprs.length > 0) {
        state.expression = exprs[exprs.length - 1];
      }
    }

    if (packet.breathing) {
      const rates = packet.breathing.rate;
      if (rates.length > 0) state.breathingRate = rates[rates.length - 1];

      const traces = packet.breathing.upperTrace;
      if (traces.length > 0) {
        state.upperTraceInSec += traces.length;
        state.upperTrace = traces[traces.length - 1];
      }
    }

    if (packet.cardio) {
      const pulses = packet.cardio.pulseRate;
      if (pulses.length > 0) state.pulseRate = pulses[pulses.length - 1];

      const hrvs = packet.cardio.hrv;
      if (hrvs.length > 0) state.hrv = hrvs[hrvs.length - 1];
    }
  });

  const summaryTimer = setInterval(() => {
    const elapsedSec = ((Date.now() - startedAtMs) / 1000).toFixed(0).padStart(4, ' ');
    const pktHz = state.packetsInSec;
    const lmHz = state.landmarkSamplesInSec;
    const blinkHits = state.blinkTrueInSec;
    const traceCount = state.upperTraceInSec;
    state.packetsInSec = 0;
    state.landmarkSamplesInSec = 0;
    state.blinkTrueInSec = 0;
    state.upperTraceInSec = 0;

    const valStr = state.validation.hint
      ? `${state.validation.name} ("${state.validation.hint}")`
      : state.validation.name;

    const lmStr = state.landmarks?.bounds
      ? `n=${state.landmarks.bounds.count} x=[${fmtNum(state.landmarks.bounds.minX, 3)}..${fmtNum(state.landmarks.bounds.maxX, 3)}] y=[${fmtNum(state.landmarks.bounds.minY, 3)}..${fmtNum(state.landmarks.bounds.maxY, 3)}] stable=${state.landmarks.stable} (${lmHz}/s)`
      : 'waiting';

    const blinkStr = state.blinking
      ? `det=${state.blinking.detected} stable=${state.blinking.stable} (hits/s=${blinkHits})`
      : 'waiting';

    const talkStr = state.talking
      ? `det=${state.talking.detected} stable=${state.talking.stable}`
      : 'waiting';

    let exprStr = 'waiting';
    if (state.expression && state.expression.scores.length > 0) {
      const top3 = [...state.expression.scores]
        .sort((a, b) => b.confidence - a.confidence)
        .slice(0, 3)
        .map((s) => `${s.name}:${fmtNum(s.confidence, 1)}%`)
        .join(' ');
      exprStr = `${top3} (stable=${state.expression.stable})`;
    }

    const brRateStr = state.breathingRate
      ? `${fmtNum(state.breathingRate.value, 1)} rpm (conf=${fmtNum(state.breathingRate.confidence, 0)} stable=${state.breathingRate.stable})`
      : 'waiting';

    const brTraceStr = state.upperTrace
      ? `${fmtNum(state.upperTrace.value, 3)} (stable=${state.upperTrace.stable}, ${traceCount}/s)`
      : 'waiting';

    const pulseStr = state.pulseRate
      ? `${fmtNum(state.pulseRate.value, 1)} bpm (conf=${fmtNum(state.pulseRate.confidence, 0)} stable=${state.pulseRate.stable})`
      : 'waiting';

    const hrvStr = state.hrv
      ? `rmssd=${fmtNum(state.hrv.rmssd, 1)} sdnn=${fmtNum(state.hrv.sdnn, 1)} (conf=${fmtNum(state.hrv.confidence, 0)} stable=${state.hrv.stable})`
      : 'waiting';

    console.log(
      `\n[t=${elapsedSec}s | ${pktHz} pkt/s | total=${state.totalPackets} | val=${valStr}]\n` +
      `  Landmarks : ${lmStr}\n` +
      `  Blink/Talk: blink={${blinkStr}} | talk={${talkStr}}\n` +
      `  Expression: ${exprStr}\n` +
      `  Breathing : rate=${brRateStr} | upperTrace=${brTraceStr}\n` +
      `  Cardio    : pulse=${pulseStr} | hrv=${hrvStr}`
    );
  }, 1000);

  let shuttingDown = false;
  let durationTimer = null;

  async function shutdown(reason) {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`\nStopping SmartSpectra SDK (${reason})...`);
    clearInterval(summaryTimer);
    if (durationTimer) clearTimeout(durationTimer);

    const elapsedSec = Number(((Date.now() - startedAtMs) / 1000).toFixed(2));
    writeRecord({
      type: 'session_end',
      endedAtIso: new Date().toISOString(),
      elapsedSec,
      totalPackets: state.totalPackets,
    });

    try {
      await sdk.stopAsync();
    } catch (err) {
      console.error('stopAsync() warning:', err.message);
    }

    try {
      await sdk.destroy();
    } catch (err) {
      console.error('destroy() warning:', err.message);
    }

    if (writeStream) {
      await new Promise((resolve) => writeStream.end(resolve));
    }

    console.log(`Done. Elapsed=${elapsedSec}s, totalPackets=${state.totalPackets}`);
    if (outPath) {
      console.log(`Saved recording: ${outPath}`);
    }
    process.exit(0);
  }

  process.on('SIGINT', () => {
    void shutdown('SIGINT');
  });
  process.on('SIGTERM', () => {
    void shutdown('SIGTERM');
  });

  if (opts.durationSec && opts.durationSec > 0) {
    console.log(`Auto-stop scheduled after ${opts.durationSec}s. Press Ctrl+C to stop early.`);
    durationTimer = setTimeout(() => {
      void shutdown(`duration ${opts.durationSec}s elapsed`);
    }, opts.durationSec * 1000);
  } else {
    console.log('Streaming live signals... Press Ctrl+C to stop cleanly.');
  }

  try {
    sdk.useCamera(cameraSelection);
    sdk.start();
  } catch (err) {
    console.error(`Failed to start SDK (code=${err.code ?? 'n/a'}): ${err.message}`);
    await shutdown('start_error');
  }
}

main().catch((err) => {
  console.error('Fatal error:', err);
  process.exit(1);
});
