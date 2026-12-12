import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { app, BrowserWindow, ipcMain } from 'electron';
import { LongBlinkDetector } from '../detectors/longBlink.js';
import { SmartSpectraAdapter } from '../signals/sdkAdapter.js';
import { MockSignalSource } from '../signals/mockSource.js';
import { SignalRecorder } from '../signals/recorder.js';
import { SignalReplayer, listRecordings } from '../signals/replayer.js';
import { LocalStore } from '../storage/localStore.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..', '..');

const START_IN_MOCK_ARG = process.argv.includes('--mock');
const DATA_DIR = app.isPackaged
  ? path.join(app.getPath('userData'), 'data')
  : path.join(PROJECT_ROOT, 'data');

const store = new LocalStore(DATA_DIR);
const recorder = new SignalRecorder(store.recordingsDir);
const boardsData = JSON.parse(
  fs.readFileSync(path.join(PROJECT_ROOT, 'src', 'board', 'boards.json'), 'utf8')
);

let mainWindow = null;
let activeSource = null;
let activeMode = 'off'; // 'off' | 'live' | 'mock' | 'replay'
let isPaused = false;
let lastFramePushMs = 0;

let currentSettings = store.loadSettings();
const detector = new LongBlinkDetector(currentSettings.detector);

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
  return listRecordings([
    path.join(PROJECT_ROOT, 'spike', 'recordings'),
    store.recordingsDir,
  ]);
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
  detector.reset();
  sendToRenderer('auravoice:session-status', {
    mode: 'off',
    cameraActive: false,
    paused: false,
    recording: false,
    statusName: 'kIdle',
    validation: { codeName: 'OFF', hint: 'Camera is off.', ok: false },
  });
}

function wireSignalSource(source, mode) {
  activeSource = source;
  activeMode = mode;
  isPaused = false;
  detector.reset();

  source.on('status', (statusPayload) => {
    sendToRenderer('auravoice:session-status', {
      mode,
      paused: isPaused,
      recording: recorder.isRecording,
      ...statusPayload,
    });
  });

  source.on('validation', (validationPayload) => {
    sendToRenderer('auravoice:session-status', {
      mode,
      paused: isPaused,
      recording: recorder.isRecording,
      validation: validationPayload,
    });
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
    sendToRenderer('auravoice:session-status', {
      mode: 'off',
      cameraActive: false,
      paused: false,
      recording: false,
      replayEnded: info,
    });
  });

  source.on('frame', (frame) => {
    if (recorder.isRecording) {
      recorder.recordFrame(frame);
    }

    const det = detector.update(frame.ear, frame.timestampMs);

    if (det.event) {
      if (det.event.type === 'pause_toggle') {
        isPaused = !isPaused;
        store.appendEvent({
          type: isPaused ? 'session_paused' : 'session_resumed',
          trigger: 'long_hold_3s',
          durationMs: Math.round(det.event.durationMs),
        });
        sendToRenderer('auravoice:detector-event', {
          ...det.event,
          paused: isPaused,
        });
      } else if (det.event.type === 'select') {
        // Suppress tile selections while paused (user can still resume via 3s hold).
        if (!isPaused) {
          sendToRenderer('auravoice:detector-event', det.event);
        }
      } else if (det.event.type === 'short_blink') {
        sendToRenderer('auravoice:detector-event', det.event);
      }
    }

    // Throttle live UI state frames to ~25 Hz for smooth SVG countdown rings without IPC bloat.
    const now = Date.now();
    if (det.event || now - lastFramePushMs >= 38) {
      lastFramePushMs = now;
      sendToRenderer('auravoice:signal-state', {
        mode,
        paused: isPaused,
        ear: frame.ear,
        landmarksCount: frame.landmarksCount,
        landmarksStable: frame.landmarksStable,
        sdkBlinking: frame.sdkBlinking,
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
    detector.updateConfig(currentSettings.detector);
    return {
      hasApiKey: Boolean(getApiKey()),
      sdkVersion: SmartSpectraAdapter.sdkVersion,
      cameras: SmartSpectraAdapter.listCameras(),
      recordings: getAvailableRecordings(),
      settings: currentSettings,
      recentPhrases: store.getRecentPhrases(3),
      storageStats: store.getStats(),
      boards: boardsData.boards,
      startInMockArg: START_IN_MOCK_ARG,
    };
  });

  ipcMain.handle('auravoice:start-session', async (_event, options = {}) => {
    const mode = options.mode || 'mock';
    await stopActiveSource();

    store.appendEvent({
      type: 'consent_accepted_session_start',
      mode,
      metricsMode: options.metricsMode || currentSettings.metricsMode,
    });

    if (mode === 'live') {
      const apiKey = getApiKey();
      if (!apiKey) {
        return { ok: false, error: 'Missing valid SMARTSPECTRA_API_KEY in .env.' };
      }
      const metricsMode = options.metricsMode === 'all' ? 'all' : 'face';
      const adapter = new SmartSpectraAdapter({
        apiKey,
        metricsMode,
        cameraId: options.cameraId || null,
      });
      wireSignalSource(adapter, 'live');
      try {
        adapter.start();
      } catch (err) {
        await stopActiveSource();
        return { ok: false, error: err.message };
      }
      return { ok: true, mode: 'live', metricsMode };
    }

    if (mode === 'replay') {
      if (!options.replayPath || !fs.existsSync(options.replayPath)) {
        return { ok: false, error: 'Selected recording file does not exist.' };
      }
      const replayer = new SignalReplayer(options.replayPath, {
        speed: options.speed || 1.0,
        loop: Boolean(options.loop),
      });
      wireSignalSource(replayer, 'replay');
      try {
        await replayer.start();
      } catch (err) {
        await stopActiveSource();
        return { ok: false, error: err.message };
      }
      return { ok: true, mode: 'replay', fileName: path.basename(options.replayPath) };
    }

    // Default: Mock Mode (zero camera / zero API key required).
    const mock = new MockSignalSource();
    wireSignalSource(mock, 'mock');
    mock.start();
    return { ok: true, mode: 'mock' };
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
    detector.updateConfig(currentSettings.detector);
    return { ok: true, settings: currentSettings };
  });

  ipcMain.handle('auravoice:record-event', (_event, event) => {
    const saved = store.appendEvent(event);
    return {
      ok: true,
      event: saved,
      recentPhrases: store.getRecentPhrases(3),
      storageStats: store.getStats(),
    };
  });

  ipcMain.handle('auravoice:delete-all-data', async () => {
    if (recorder.isRecording) {
      await recorder.stop();
    }
    store.deleteAllData();
    currentSettings = store.loadSettings();
    detector.updateConfig(currentSettings.detector);
    return {
      ok: true,
      settings: currentSettings,
      recentPhrases: [],
      storageStats: store.getStats(),
      recordings: getAvailableRecordings(),
    };
  });

  ipcMain.handle('auravoice:toggle-recording', async () => {
    if (recorder.isRecording) {
      const info = await recorder.stop();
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
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 960,
    minHeight: 700,
    show: true,
    backgroundColor: '#0b1220',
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

  mainWindow.loadFile(path.join(PROJECT_ROOT, 'src', 'renderer', 'index.html'));
  mainWindow.on('closed', () => {
    mainWindow = null;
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
