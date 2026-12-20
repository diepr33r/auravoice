import './packagedEnv.js';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { app, BrowserWindow, ipcMain, dialog } from 'electron';
import { LongBlinkDetector } from '../detectors/longBlink.js';
import { ReadinessTracker } from '../detectors/readinessTracker.js';
import { BlinkStatsTracker } from '../detectors/blinkStats.js';
import { BreathingIrregularityDetector } from '../detectors/breathingIrregularity.js';
import { ExpressionToneDetector } from '../detectors/expressionTone.js';
import { ComfortPaceEngine } from '../pace/comfortPace.js';
import { CalibrationSession } from '../pace/calibration.js';
import { SmartSpectraAdapter } from '../signals/sdkAdapter.js';
import { MockSignalSource } from '../signals/mockSource.js';
import { SignalRecorder } from '../signals/recorder.js';
import { SignalReplayer, listRecordings } from '../signals/replayer.js';
import { LocalStore, DEFAULT_CUSTOM_BOARD_TILES } from '../storage/localStore.js';
import { exportTrialsToCsv } from '../testing/testSession.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..', '..');

const START_IN_MOCK_ARG = process.argv.includes('--mock');
const DATA_DIR = process.env.AURAVOICE_DATA_DIR?.trim()
  ? path.resolve(process.env.AURAVOICE_DATA_DIR.trim())
  : app.isPackaged
    ? path.join(app.getPath('userData'), 'data')
    : path.join(PROJECT_ROOT, 'data');

const store = new LocalStore(DATA_DIR);
const recorder = new SignalRecorder(store.recordingsDir);
const boardsData = JSON.parse(
  fs.readFileSync(path.join(PROJECT_ROOT, 'src', 'board', 'boards.json'), 'utf8')
);

const HARD_LOSS_CODES = new Set(['kNoFaceFound', 'kMultipleFacesFound', 'kChestNotVisible']);
const HARD_LOSS_RESET_MS = 250;
const EAR_STALL_RESET_MS = 600;
const VALIDATION_IPC_MIN_INTERVAL_MS = 500;

let mainWindow = null;
let activeSource = null;
let activeMode = 'off'; // 'off' | 'live' | 'mock' | 'replay'
let activeMetricsMode = 'face';
let activeCameraId = null;
let isPaused = false;
let blinkConsentArmed = false;
let lastFramePushMs = 0;
let lastPaceEvalMs = 0;
let lastCalibrationPushMs = 0;
let lastSignalTsMs = null;
let prevEyeClosed = false;
let lastValidationSentCode = null;
let lastValidationSentMs = 0;
let hardLossSinceMs = null;
let hardLossResetSent = false;
let hardLossTimer = null;
let earStallTimer = null;

function currentSignalNowMs() {
  return lastSignalTsMs ?? Date.now();
}

function clearEarStallTimer() {
  if (earStallTimer) {
    clearTimeout(earStallTimer);
    earStallTimer = null;
  }
}

let currentSettings = store.loadSettings();
const detector = new LongBlinkDetector({
  ...currentSettings.detector,
  sensitivityMode: currentSettings.earSensitivity || 'auto_adaptive',
});
const readinessTracker = new ReadinessTracker({ metricsMode: currentSettings.metricsMode });
const blinkStats = new BlinkStatsTracker({ baseline: currentSettings.baseline || undefined });
const breathingDetector = new BreathingIrregularityDetector({
  baselineAmplitude: currentSettings.baseline?.baselineBreathingAmplitude || null,
});
const expressionTone = new ExpressionToneDetector();
expressionTone.setManualOverride(currentSettings.toneOverride || 'auto');

const comfortPace = new ComfortPaceEngine({
  mode: currentSettings.paceMode || 'comfort',
  baseScanIntervalMs: currentSettings.scanIntervalMs || 1600,
  baseMinSelectMs: currentSettings.detector?.minSelectMs || 700,
});
const calibration = new CalibrationSession();

let latestComfortOutput = comfortPace.evaluate();

function applyBaselineToModules(baseline) {
  if (!baseline) return;
  blinkStats.setBaseline(baseline);
  breathingDetector.setBaselineAmplitude(baseline.baselineBreathingAmplitude);
  if (baseline.sessionVitalsAnchor) {
    comfortPace.setSessionStartVitals(baseline.sessionVitalsAnchor);
  }
  detector.updateConfig({
    closeThreshold: baseline.closeThreshold,
    openThreshold: baseline.openThreshold,
  });
}

applyBaselineToModules(currentSettings.baseline);

function getApiKey() {
  const key = (process.env.SMARTSPECTRA_API_KEY || '').trim();
  if (!key || key === 'your_api_key_here') return '';
  return key;
}

function sendToRenderer(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

function getAvailableRecordings() {
  try {
    const dirs = app.isPackaged
      ? [store.recordingsDir]
      : [path.join(PROJECT_ROOT, 'spike', 'recordings'), store.recordingsDir];
    return listRecordings(dirs);
  } catch {
    return [];
  }
}

function resetSignalPipeline(metricsMode = 'face') {
  activeMetricsMode = metricsMode;
  prevEyeClosed = false;
  lastPaceEvalMs = 0;
  lastSignalTsMs = null;
  lastValidationSentCode = null;
  lastValidationSentMs = 0;
  hardLossSinceMs = null;
  hardLossResetSent = false;
  if (hardLossTimer) {
    clearTimeout(hardLossTimer);
    hardLossTimer = null;
  }
  clearEarStallTimer();
  detector.reset();
  readinessTracker.setMetricsMode(metricsMode);
  readinessTracker.reset();
  blinkStats.reset();
  breathingDetector.reset();
  expressionTone.reset();
  comfortPace.reset();
  calibration.cancel();
  if (currentSettings.baseline) {
    applyBaselineToModules(currentSettings.baseline);
  }
  latestComfortOutput = comfortPace.evaluate({
    blinkStats: blinkStats.getStats(),
    breathingIrregularity: breathingDetector.getMetrics(),
    readiness: readinessTracker.getSnapshot(),
  });
}

async function stopActiveSource() {
  if (recorder.isRecording) {
    await recorder.stop();
  }
  if (activeSource) {
    const src = activeSource;
    activeSource = null;
    src.removeAllListeners();
    await src.stop();
  }
  activeMode = 'off';
  isPaused = false;
  blinkConsentArmed = false;
  clearEarStallTimer();
  resetSignalPipeline(currentSettings.metricsMode || 'face');

  sendToRenderer('auravoice:session-status', {
    mode: 'off',
    cameraActive: false,
    paused: false,
    recording: false,
    statusName: 'kIdle',
    validation: { codeName: 'OFF', hint: 'Camera is off.', ok: false },
  });
}

function evaluateComfortPaceNow(nowMs = currentSignalNowMs()) {
  const readiness = readinessTracker.getSnapshot(nowMs);
  const stats = blinkStats.getStats(nowMs);
  const brMetrics = breathingDetector.getMetrics(nowMs);

  latestComfortOutput = comfortPace.evaluate({
    blinkStats: stats,
    breathingIrregularity: brMetrics,
    readiness,
  });

  // Dynamically apply Comfort Pace minSelectMs to the real LongBlinkDetector!
  if (!calibration.isActive) {
    detector.updateConfig({ minSelectMs: latestComfortOutput.minSelectMs });
  }
  return { readiness, stats, brMetrics, pace: latestComfortOutput };
}

function wireSignalSource(source, mode, metricsMode = 'face', { armedConsent = false } = {}) {
  activeSource = source;
  activeMode = mode;
  isPaused = false;
  blinkConsentArmed = Boolean(armedConsent);
  resetSignalPipeline(metricsMode);

  source.on('status', (statusPayload) => {
    if (statusPayload.metricsMode && statusPayload.metricsMode !== activeMetricsMode) {
      activeMetricsMode = statusPayload.metricsMode;
      readinessTracker.setMetricsMode(activeMetricsMode);
    }
    sendToRenderer('auravoice:session-status', {
      mode,
      paused: isPaused,
      recording: recorder.isRecording,
      ...statusPayload,
    });
  });

  const emitIdleSignalState = (tsMs) => {
    detector.reset();
    prevEyeClosed = false;
    expressionTone.clearEyeCloseAnchor();
    const readiness = readinessTracker.getSnapshot(tsMs);
    const statsSnap = blinkStats.getStats(tsMs);
    const liveTone = expressionTone.getToneAt(tsMs);
    const effThr = detector.getEffectiveThresholds();
    sendToRenderer('auravoice:signal-state', {
      mode,
      metricsMode: activeMetricsMode,
      paused: isPaused,
      calibrating: calibration.isActive,
      ear: null,
      closeThreshold: effThr.closeThreshold,
      openThreshold: effThr.openThreshold,
      liveOpenEar: effThr.liveOpenEar,
      landmarksCount: 0,
      landmarksStable: false,
      sdkBlinking: false,
      breathingTraceValue: null,
      readiness,
      blinkStats: statsSnap,
      comfortPace: latestComfortOutput,
      liveTone,
      stage: 'idle',
      closed: false,
      holdMs: 0,
      selectProgress: 0,
      pauseProgress: 0,
      replayProgress: null,
    });
  };

  const triggerHardLossReset = (tsMs) => {
    if (hardLossResetSent || activeSource !== source) return;
    hardLossResetSent = true;
    if (hardLossTimer) {
      clearTimeout(hardLossTimer);
      hardLossTimer = null;
    }
    clearEarStallTimer();
    emitIdleSignalState(tsMs);
  };

  const triggerEarStallReset = () => {
    earStallTimer = null;
    if (activeSource !== source) return;
    emitIdleSignalState(currentSignalNowMs());
  };

  source.on('validation', (validationPayload) => {
    const tsMs = validationPayload.timestampMs || Date.now();
    const nowWall = Date.now();
    readinessTracker.updateValidation(validationPayload);

    const codeName = validationPayload.codeName || (validationPayload.ok ? 'kOk' : 'kUnknown');
    const isHardLoss = !validationPayload.ok && HARD_LOSS_CODES.has(codeName);

    // Only reset an active eye-hold when genuine face/chest loss persists >= 250ms.
    // Transient warnings (kTooDark, kExcessiveMotion, kCameraTuning, kFaceNotCentered)
    // must NEVER interrupt an ongoing deliberate eye closure.
    if (isHardLoss) {
      if (hardLossSinceMs === null) {
        hardLossSinceMs = nowWall;
        hardLossResetSent = false;
        if (hardLossTimer) clearTimeout(hardLossTimer);
        hardLossTimer = setTimeout(() => {
          hardLossTimer = null;
          if (hardLossSinceMs !== null && !hardLossResetSent) {
            triggerHardLossReset(currentSignalNowMs());
          }
        }, HARD_LOSS_RESET_MS + 10);
      }
      if (!hardLossResetSent && nowWall - hardLossSinceMs >= HARD_LOSS_RESET_MS) {
        triggerHardLossReset(tsMs);
      }
    } else {
      hardLossSinceMs = null;
      hardLossResetSent = false;
      if (hardLossTimer) {
        clearTimeout(hardLossTimer);
        hardLossTimer = null;
      }
    }

    // Deduplicate validation IPC: send only on code change or every >= 500ms.
    if (codeName !== lastValidationSentCode || nowWall - lastValidationSentMs >= VALIDATION_IPC_MIN_INTERVAL_MS) {
      lastValidationSentCode = codeName;
      lastValidationSentMs = nowWall;
      sendToRenderer('auravoice:session-status', {
        mode,
        paused: isPaused,
        recording: recorder.isRecording,
        validation: validationPayload,
      });
    }
  });

  source.on('error_event', (errorPayload) => {
    sendToRenderer('auravoice:session-status', {
      mode,
      paused: isPaused,
      recording: recorder.isRecording,
      error: errorPayload,
    });
  });

  source.on('replay_ended', (info) => {
    clearEarStallTimer();
    if (hardLossTimer) {
      clearTimeout(hardLossTimer);
      hardLossTimer = null;
    }
    source.removeAllListeners();
    if (activeSource === source) {
      activeSource = null;
    }
    activeMode = 'off';
    activeMetricsMode = 'face';
    isPaused = false;
    blinkConsentArmed = false;
    sendToRenderer('auravoice:session-status', {
      mode: 'off',
      cameraActive: false,
      paused: false,
      recording: false,
      metricsMode: 'face',
      replayEnded: info,
    });
  });

  source.on('frame', (frame) => {
    const tsMs = frame.timestampMs || Date.now();
    lastSignalTsMs = tsMs;
    if (recorder.isRecording) {
      recorder.recordFrame({ ...frame, metricsMode: activeMetricsMode });
    }

    // 1. Feed readiness, expression buffer, blink timer, and breathing wave detector.
    const readiness = readinessTracker.updateFrame(frame);
    blinkStats.tick(tsMs);
    if (frame.expressions) {
      expressionTone.pushSample(frame.expressions, tsMs);
    }
    if (readiness.breathing.ready && frame.breathingTrace) {
      breathingDetector.update(frame.breathingTrace, tsMs);
    }

    // 2. Run LongBlinkDetector (fusing Presage sdk.face.blinking) & mark pre-closure expression anchor.
    const det = detector.update(frame.ear, tsMs, { sdkBlinking: Boolean(frame.sdkBlinking) });
    const hasFiniteEar = typeof frame.ear === 'number' && Number.isFinite(frame.ear);
    if (hasFiniteEar) {
      clearEarStallTimer();
      if (det.closed) {
        earStallTimer = setTimeout(triggerEarStallReset, EAR_STALL_RESET_MS);
      }
    } else if (!det.closed) {
      clearEarStallTimer();
    }
    if (det.closed && !prevEyeClosed) {
      expressionTone.markEyeCloseStart(tsMs);
    }
    prevEyeClosed = det.closed;

    // 3. Handle F2 Calibration mode if active (suppresses board tile actions during calibration).
    if (calibration.isActive) {
      if (det.event?.type === 'short_blink') {
        calibration.recordNaturalBlink(det.event.durationMs, tsMs);
      }
      const calStep = calibration.ingestFrame(frame, tsMs);
      const nowWall = Date.now();
      if (calStep.completed && calStep.result) {
        const res = calStep.result;
        // Quick 5s Lighting Tune preserves previously calibrated blink-timing & vitals anchors
        const mergedBaseline =
          res.mode === 'quick' && currentSettings.baseline
            ? {
                ...currentSettings.baseline,
                calibratedAtIso: res.calibratedAtIso,
                mode: 'quick',
                openEarMedian: res.openEarMedian,
                closedEarMin: res.closedEarMin,
                closeThreshold: res.closeThreshold,
                openThreshold: res.openThreshold,
                usedPersonalizedEar: res.usedPersonalizedEar,
              }
            : res;
        currentSettings = store.saveSettings({
          baseline: mergedBaseline,
          detector: {
            closeThreshold: mergedBaseline.closeThreshold,
            openThreshold: mergedBaseline.openThreshold,
          },
        });
        applyBaselineToModules(mergedBaseline);
        const evalOut = evaluateComfortPaceNow(tsMs);
        store.appendEvent({
          type: 'calibration_completed',
          mode: res.mode || 'full',
          durationSec: res.durationSec,
          openEarMedian: mergedBaseline.openEarMedian,
          closedEarMin: mergedBaseline.closedEarMin,
          closeThreshold: mergedBaseline.closeThreshold,
          openThreshold: mergedBaseline.openThreshold,
          baselineBlinkRatePerMin: mergedBaseline.baselineBlinkRatePerMin,
          baselineBlinkDurationMs: mergedBaseline.baselineBlinkDurationMs,
        });
        sendToRenderer('auravoice:calibration-update', {
          completed: true,
          progress: calStep.progress,
          result: mergedBaseline,
          settings: currentSettings,
          comfortPace: evalOut.pace,
          storageStats: store.getStats(),
        });
      } else if (nowWall - lastCalibrationPushMs >= 150) {
        lastCalibrationPushMs = nowWall;
        sendToRenderer('auravoice:calibration-update', {
          completed: false,
          progress: calStep.progress,
          result: null,
        });
      }
    } else if (det.event) {
      // 4. Handle Caregiver Blink-to-Confirm consent state before workspace events.
      if (blinkConsentArmed) {
        if (det.event.type === 'select') {
          blinkConsentArmed = false;
          isPaused = false;
          expressionTone.clearEyeCloseAnchor();
          store.appendEvent({
            type: 'consent_accepted_session_start',
            mode,
            metricsMode: activeMetricsMode,
            trigger: 'caregiver_blink_confirm',
          });
          sendToRenderer('auravoice:detector-event', {
            ...det.event,
            consentConfirmed: true,
            storageStats: store.getStats(),
          });
        } else {
          // Ignore short_blink and pause_toggle while armed on Consent screen
          // so user can never accidentally lock isPaused = true before confirming.
          expressionTone.clearEyeCloseAnchor();
        }
      } else if (det.event.type === 'short_blink') {
        blinkStats.recordNaturalBlink(det.event.durationMs, tsMs);
        expressionTone.clearEyeCloseAnchor();
        sendToRenderer('auravoice:detector-event', det.event);
      } else if (det.event.type === 'pause_toggle') {
        isPaused = !isPaused;
        expressionTone.clearEyeCloseAnchor();
        store.appendEvent({
          type: isPaused ? 'session_paused' : 'session_resumed',
          trigger: 'long_hold_3s',
          durationMs: Math.round(det.event.durationMs),
        });
        sendToRenderer('auravoice:detector-event', {
          ...det.event,
          paused: isPaused,
        });
        sendToRenderer('auravoice:session-status', {
          mode,
          paused: isPaused,
          recording: recorder.isRecording,
        });
      } else if (det.event.type === 'select') {
        if (!isPaused) {
          // Resolve expressive tone from the 1-second window BEFORE the eyes closed!
          const toneInfo = expressionTone.resolveForSelection(tsMs);
          sendToRenderer('auravoice:detector-event', {
            ...det.event,
            toneInfo,
          });
        } else {
          expressionTone.clearEyeCloseAnchor();
        }
      }
    }

    // 5. Evaluate Comfort Pace every 500ms (or immediately on short blink).
    const nowWall = Date.now();
    if (det.event?.type === 'short_blink' || nowWall - lastPaceEvalMs >= 500) {
      lastPaceEvalMs = nowWall;
      evaluateComfortPaceNow(tsMs);
    }

    // 6. Smart-throttle live telemetry IPC to renderer:
    //    ~20 Hz (50ms) when eye is closed, Bio-HUD is open, or calibrating;
    //    ~10 Hz (100ms) when eyes are open in Focus View (eliminates IPC spam).
    const pushIntervalMs = det.closed || currentSettings.bioHudVisible || calibration.isActive ? 50 : 100;
    if (det.event || nowWall - lastFramePushMs >= pushIntervalMs) {
      lastFramePushMs = nowWall;
      const liveTone = expressionTone.getToneAt(tsMs);
      const statsSnap = blinkStats.getStats(tsMs);
      const effThr = detector.getEffectiveThresholds();
      sendToRenderer('auravoice:signal-state', {
        mode,
        metricsMode: activeMetricsMode,
        paused: isPaused,
        calibrating: calibration.isActive,
        ear: frame.ear,
        closeThreshold: effThr.closeThreshold,
        openThreshold: effThr.openThreshold,
        liveOpenEar: effThr.liveOpenEar,
        landmarksCount: frame.landmarksCount,
        landmarksStable: frame.landmarksStable,
        sdkBlinking: frame.sdkBlinking,
        breathingTraceValue:
          readiness.breathing.traceReady &&
          frame.breathingTrace?.stable &&
          Number.isFinite(frame.breathingTrace.value)
            ? frame.breathingTrace.value
            : null,
        readiness,
        blinkStats: statsSnap,
        comfortPace: latestComfortOutput,
        liveTone,
        stage: det.stage,
        closed: det.closed,
        holdMs: det.holdMs,
        selectProgress: det.selectProgress,
        pauseProgress: det.pauseProgress,
        replayProgress: frame.replayProgress ?? null,
      });
    }
  });
}

function registerIpcHandlers() {
  ipcMain.handle('auravoice:bootstrap', () => {
    currentSettings = store.loadSettings();
    detector.updateConfig({
      ...currentSettings.detector,
      sensitivityMode: currentSettings.earSensitivity || 'auto_adaptive',
    });
    expressionTone.setManualOverride(currentSettings.toneOverride || 'auto');
    comfortPace.updateConfig({
      mode: currentSettings.paceMode || 'comfort',
      baseScanIntervalMs: currentSettings.scanIntervalMs || 1600,
      baseMinSelectMs: currentSettings.detector?.minSelectMs || 700,
    });
    applyBaselineToModules(currentSettings.baseline);

    return {
      hasApiKey: Boolean(getApiKey()),
      sdkVersion: SmartSpectraAdapter.sdkVersion,
      cameras: SmartSpectraAdapter.listCameras(),
      recordings: getAvailableRecordings(),
      settings: currentSettings,
      recentPhrases: store.getRecentPhrases(3),
      testSessions: store.loadTestSessions(),
      defaultCustomBoardTiles: DEFAULT_CUSTOM_BOARD_TILES,
      storageStats: store.getStats(),
      boards: boardsData.boards,
      startInMockArg: START_IN_MOCK_ARG,
    };
  });

  ipcMain.handle('auravoice:start-session', async (_event, options = {}) => {
    const mode = options.mode || 'mock';
    const armedConsent = Boolean(options.armedConsent) && mode === 'live';
    await stopActiveSource();

    const requestedMetricsMode = options.metricsMode === 'all' ? 'all' : 'face';

    if (mode === 'live') {
      const apiKey = getApiKey();
      if (!apiKey) {
        return { ok: false, error: 'Missing valid SMARTSPECTRA_API_KEY in .env.' };
      }
      const cameras = SmartSpectraAdapter.listCameras();
      if (!Array.isArray(cameras) || cameras.length === 0) {
        return {
          ok: false,
          error: 'No webcam detected on this device. Please use Mock Mode or Replay Session.',
        };
      }
      currentSettings = store.saveSettings({ metricsMode: requestedMetricsMode });
      store.appendEvent({
        type: armedConsent ? 'caregiver_armed_consent' : 'consent_accepted_session_start',
        mode,
        metricsMode: requestedMetricsMode,
      });
      activeCameraId = options.cameraId || null;
      const adapter = new SmartSpectraAdapter({
        apiKey,
        metricsMode: requestedMetricsMode,
        cameraId: activeCameraId,
      });
      wireSignalSource(adapter, 'live', requestedMetricsMode, { armedConsent });
      try {
        adapter.start();
      } catch (err) {
        await stopActiveSource();
        return { ok: false, error: err.message };
      }
      return {
        ok: true,
        mode: 'live',
        metricsMode: requestedMetricsMode,
        armedConsent,
        storageStats: store.getStats(),
      };
    }

    if (mode === 'replay') {
      if (
        typeof options.replayPath !== 'string' ||
        !options.replayPath.toLowerCase().endsWith('.jsonl')
      ) {
        return { ok: false, error: 'Invalid recording file path.' };
      }
      const resolvedTarget = path.resolve(options.replayPath);
      const allowedRecordings = getAvailableRecordings();
      const isAllowed = allowedRecordings.some((r) => path.resolve(r.path) === resolvedTarget);
      if (!isAllowed || !fs.existsSync(resolvedTarget)) {
        return {
          ok: false,
          error: 'Selected recording file is not in an allowed recordings directory.',
        };
      }
      currentSettings = store.saveSettings({ metricsMode: requestedMetricsMode });
      store.appendEvent({
        type: 'consent_accepted_session_start',
        mode,
        metricsMode: requestedMetricsMode,
      });
      const replayer = new SignalReplayer(resolvedTarget, {
        speed: options.speed || 1.0,
        loop: Boolean(options.loop),
      });
      wireSignalSource(replayer, 'replay', 'face');
      try {
        await replayer.start();
        if (replayer.metricsMode && replayer.metricsMode !== activeMetricsMode) {
          activeMetricsMode = replayer.metricsMode;
          readinessTracker.setMetricsMode(activeMetricsMode);
        }
      } catch (err) {
        await stopActiveSource();
        return { ok: false, error: err.message };
      }
      return {
        ok: true,
        mode: 'replay',
        metricsMode: activeMetricsMode,
        fileName: path.basename(resolvedTarget),
      };
    }

    // Default: Mock Mode (zero camera / zero API key required).
    currentSettings = store.saveSettings({ metricsMode: requestedMetricsMode });
    store.appendEvent({
      type: 'consent_accepted_session_start',
      mode: 'mock',
      metricsMode: requestedMetricsMode,
    });
    const mock = new MockSignalSource({ includeVitals: requestedMetricsMode === 'all' });
    wireSignalSource(mock, 'mock', mock.metricsMode);
    mock.start();
    return { ok: true, mode: 'mock', metricsMode: mock.metricsMode };
  });

  ipcMain.handle('auravoice:stop-session', async () => {
    await stopActiveSource();
    return { ok: true };
  });

  ipcMain.handle('auravoice:set-paused', (_event, paused) => {
    isPaused = Boolean(paused);
    detector.reset();
    store.appendEvent({
      type: isPaused ? 'session_paused' : 'session_resumed',
      trigger: 'manual',
    });
    sendToRenderer('auravoice:session-status', {
      mode: activeMode,
      paused: isPaused,
      recording: recorder.isRecording,
    });
    return { ok: true, paused: isPaused };
  });

  ipcMain.handle('auravoice:update-settings', (_event, patch = {}) => {
    currentSettings = store.saveSettings(patch);
    detector.updateConfig({
      ...currentSettings.detector,
      sensitivityMode: currentSettings.earSensitivity || 'auto_adaptive',
    });
    comfortPace.updateConfig({
      mode: currentSettings.paceMode || 'comfort',
      baseScanIntervalMs: currentSettings.scanIntervalMs || 1600,
      baseMinSelectMs: currentSettings.detector?.minSelectMs || 700,
    });
    if (patch.toneOverride) {
      expressionTone.setManualOverride(patch.toneOverride);
    }
    const evalOut = evaluateComfortPaceNow();
    return { ok: true, settings: currentSettings, comfortPace: evalOut.pace };
  });

  ipcMain.handle('auravoice:set-pace-mode', (_event, mode) => {
    const normalized = mode === 'fixed' ? 'fixed' : 'comfort';
    currentSettings = store.saveSettings({ paceMode: normalized });
    comfortPace.setMode(normalized);
    const evalOut = evaluateComfortPaceNow();
    store.appendEvent({ type: 'pace_mode_changed', mode: normalized });
    return { ok: true, mode: normalized, comfortPace: evalOut.pace };
  });

  ipcMain.handle('auravoice:set-tone-override', (_event, override) => {
    expressionTone.setManualOverride(override);
    currentSettings = store.saveSettings({ toneOverride: expressionTone.manualOverride });
    return { ok: true, toneOverride: expressionTone.manualOverride };
  });

  ipcMain.handle('auravoice:start-calibration', (_event, durationOrOptions) => {
    const isObj = durationOrOptions && typeof durationOrOptions === 'object';
    const mode = isObj && durationOrOptions.mode === 'quick' ? 'quick' : 'full';
    const rawDuration = isObj ? durationOrOptions.durationMs : durationOrOptions;
    const targetMs =
      typeof rawDuration === 'number' && rawDuration >= 4000
        ? rawDuration
        : mode === 'quick'
          ? 5000
          : activeMode === 'mock'
            ? 15_000
            : 60_000;
    const progress = calibration.start(targetMs, currentSignalNowMs(), { mode });
    detector.reset();
    store.appendEvent({
      type: 'calibration_started',
      mode,
      durationSec: Math.round(targetMs / 1000),
    });
    return { ok: true, progress };
  });

  ipcMain.handle('auravoice:cancel-calibration', () => {
    calibration.cancel();
    detector.reset();
    return { ok: true };
  });

  ipcMain.handle('auravoice:record-event', (_event, event) => {
    if (event?.type === 'undo') {
      const nowTs = currentSignalNowMs();
      blinkStats.recordUndo(nowTs);
      evaluateComfortPaceNow(nowTs);
    }
    const saved = store.appendEvent(event);
    return {
      ok: true,
      event: saved,
      recentPhrases: store.getRecentPhrases(3),
      storageStats: store.getStats(),
      comfortPace: latestComfortOutput,
    };
  });

  ipcMain.handle('auravoice:switch-metrics-mode', async (_event, metricsMode) => {
    const normalized = metricsMode === 'all' ? 'all' : 'face';
    currentSettings = store.saveSettings({ metricsMode: normalized });

    if (activeMode === 'mock' && activeSource instanceof MockSignalSource) {
      activeMetricsMode = normalized;
      activeSource.setIncludeVitals(normalized === 'all');
      readinessTracker.setMetricsMode(normalized);
      readinessTracker.resetVitals();
      breathingDetector.reset();
      evaluateComfortPaceNow();
      return { ok: true, metricsMode: normalized };
    }

    if (activeMode === 'live') {
      const apiKey = getApiKey();
      if (!apiKey) return { ok: false, error: 'Missing API key.' };
      await stopActiveSource();
      const adapter = new SmartSpectraAdapter({
        apiKey,
        metricsMode: normalized,
        cameraId: activeCameraId,
      });
      wireSignalSource(adapter, 'live', normalized);
      try {
        adapter.start();
      } catch (err) {
        await stopActiveSource();
        return { ok: false, error: err.message };
      }
      return { ok: true, metricsMode: normalized };
    }

    return { ok: true, metricsMode: normalized };
  });

  /**
   * Prepare clean per-block state between ABBA Test Mode blocks:
   *   - Clears recent Undos & resets Comfort Pace EMA smoothing back to base
   *   - Auto-unpauses if paused so Trial 1 clock starts cleanly
   *   - Strictly preserves live camera, ReadinessTracker warmup (75s), rolling blink window,
   *     `_sessionStartVitals`, and any active SignalRecorder stream.
   */
  ipcMain.handle('auravoice:prepare-test-block', (_event, options = {}) => {
    const normalizedMode = options.mode === 'fixed' ? 'fixed' : 'comfort';
    currentSettings = store.saveSettings({ paceMode: normalizedMode });
    blinkStats.clearUndos();
    comfortPace.setMode(normalizedMode);
    comfortPace.resetSmoothing();
    detector.reset();
    prevEyeClosed = false;

    if (isPaused) {
      isPaused = false;
      sendToRenderer('auravoice:session-status', {
        mode: activeMode,
        paused: false,
        recording: recorder.isRecording,
      });
    }

    const evalOut = evaluateComfortPaceNow();
    store.appendEvent({
      type: 'test_block_prepared',
      mode: normalizedMode,
      condition: options.condition || 'fresh',
      metricsMode: activeMetricsMode,
    });
    return {
      ok: true,
      mode: normalizedMode,
      paused: isPaused,
      metricsMode: activeMetricsMode,
      comfortPace: evalOut.pace,
    };
  });

  ipcMain.handle('auravoice:save-test-session', (_event, session) => {
    if (!session || !Array.isArray(session.trials)) {
      return { ok: false, error: 'Invalid test session payload.' };
    }
    store.saveTestSession(session);
    return {
      ok: true,
      testSessions: store.loadTestSessions(),
      storageStats: store.getStats(),
    };
  });

  ipcMain.handle('auravoice:export-test-csv', async (_event, sessions) => {
    const list = Array.isArray(sessions) && sessions.length > 0 ? sessions : store.loadTestSessions();
    if (list.length === 0) {
      return { ok: false, error: 'No Test Mode sessions available to export.' };
    }

    const csv = exportTrialsToCsv(list);
    fs.mkdirSync(store.exportsDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const defaultPath = path.join(store.exportsDir, `auravoice-test-${stamp}.csv`);

    let targetPath = defaultPath;
    if (mainWindow && !mainWindow.isDestroyed()) {
      const saveResult = await dialog.showSaveDialog(mainWindow, {
        title: 'Export AuraVoice Test Mode Results (CSV)',
        defaultPath,
        filters: [{ name: 'CSV Files', extensions: ['csv'] }],
      });
      if (saveResult.canceled || !saveResult.filePath) {
        return { ok: true, canceled: true };
      }
      targetPath = saveResult.filePath;
    }

    fs.writeFileSync(targetPath, csv, 'utf8');
    store.invalidateStatsCache();
    const rowCount = list.reduce((acc, s) => acc + (s.trials?.length || 0), 0);
    return {
      ok: true,
      canceled: false,
      fileName: path.basename(targetPath),
      filePath: targetPath,
      rowCount,
      storageStats: store.getStats(),
    };
  });

  ipcMain.handle('auravoice:delete-all-data', async () => {
    if (recorder.isRecording) {
      await recorder.stop();
    }
    calibration.cancel();
    store.deleteAllData();
    currentSettings = store.loadSettings();
    detector.updateConfig({
      ...currentSettings.detector,
      sensitivityMode: currentSettings.earSensitivity || 'auto_adaptive',
    });
    expressionTone.setManualOverride('auto');
    comfortPace.updateConfig({
      mode: currentSettings.paceMode,
      baseScanIntervalMs: currentSettings.scanIntervalMs,
      baseMinSelectMs: currentSettings.detector.minSelectMs,
    });
    resetSignalPipeline(activeMetricsMode);
    return {
      ok: true,
      settings: currentSettings,
      recentPhrases: [],
      testSessions: [],
      storageStats: store.getStats(),
      recordings: getAvailableRecordings(),
    };
  });

  ipcMain.handle('auravoice:toggle-recording', async () => {
    if (recorder.isRecording) {
      const info = await recorder.stop();
      store.invalidateStatsCache();
      sendToRenderer('auravoice:session-status', {
        mode: activeMode,
        paused: isPaused,
        recording: false,
      });
      return {
        ok: true,
        recording: false,
        filePath: info.filePath,
        count: info.count,
        recordings: getAvailableRecordings(),
        storageStats: store.getStats(),
      };
    }
    const filePath = recorder.start(activeMode || 'session');
    sendToRenderer('auravoice:session-status', {
      mode: activeMode,
      paused: isPaused,
      recording: true,
    });
    return { ok: true, recording: true, filePath };
  });

  ipcMain.handle('auravoice:mock-eye-closed', (_event, isClosed) => {
    if (activeSource instanceof MockSignalSource) {
      activeSource.setEyeClosed(Boolean(isClosed));
      return { ok: true };
    }
    return { ok: false };
  });

  ipcMain.handle('auravoice:mock-trigger-closure', (_event, durationMs) => {
    if (activeSource instanceof MockSignalSource) {
      activeSource.triggerTimedClosure(durationMs);
      return { ok: true };
    }
    return { ok: false };
  });

  ipcMain.handle('auravoice:mock-set-fatigue', (_event, level) => {
    if (activeSource instanceof MockSignalSource) {
      activeSource.setFatigueLevel(level);
      return { ok: true, level };
    }
    return { ok: false };
  });

  ipcMain.handle('auravoice:mock-set-expression', (_event, preset) => {
    if (activeSource instanceof MockSignalSource) {
      activeSource.setExpressionPreset(preset);
      return { ok: true, preset };
    }
    return { ok: false };
  });

  ipcMain.handle('auravoice:mock-set-vitals', (_event, enabled) => {
    if (activeSource instanceof MockSignalSource) {
      const includeVitals = Boolean(enabled);
      activeMetricsMode = includeVitals ? 'all' : 'face';
      activeSource.setIncludeVitals(includeVitals);
      readinessTracker.setMetricsMode(activeMetricsMode);
      readinessTracker.resetVitals();
      breathingDetector.reset();
      evaluateComfortPaceNow();
      return { ok: true, metricsMode: activeMetricsMode };
    }
    return { ok: false };
  });
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 960,
    minHeight: 700,
    show: true,
    backgroundColor: '#121211',
    title: 'AuraVoice — Hands-Free Communication Aid',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.webContents.once('did-finish-load', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.show();
      mainWindow.focus();
    }
  });

  const indexHtmlPath = path.join(PROJECT_ROOT, 'src', 'renderer', 'index.html');
  const allowedAppUrl = pathToFileURL(indexHtmlPath).href;

  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    const cleanTarget = String(targetUrl || '').split('#')[0].split('?')[0];
    if (cleanTarget !== allowedAppUrl) {
      event.preventDefault();
    }
  });

  mainWindow.loadFile(indexHtmlPath);
  mainWindow.on('closed', () => {
    mainWindow = null;
    if (activeSource) {
      void stopActiveSource();
    }
  });
}

app.whenReady().then(() => {
  registerIpcHandlers();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

let quitting = false;
app.on('before-quit', (event) => {
  if (!quitting && activeSource) {
    event.preventDefault();
    quitting = true;
    void stopActiveSource().finally(() => {
      app.quit();
    });
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
