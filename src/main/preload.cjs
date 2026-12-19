'use strict';

const { contextBridge, ipcRenderer } = require('electron');

function subscribe(channel, handler) {
  const listener = (_event, payload) => handler(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('auraVoice', {
  getBootstrap: () => ipcRenderer.invoke('auravoice:bootstrap'),
  startSession: (options) => ipcRenderer.invoke('auravoice:start-session', options),
  stopSession: () => ipcRenderer.invoke('auravoice:stop-session'),
  setPaused: (paused) => ipcRenderer.invoke('auravoice:set-paused', paused),
  updateSettings: (patch) => ipcRenderer.invoke('auravoice:update-settings', patch),
  switchMetricsMode: (metricsMode) => ipcRenderer.invoke('auravoice:switch-metrics-mode', metricsMode),
  recordEvent: (event) => ipcRenderer.invoke('auravoice:record-event', event),
  deleteAllData: () => ipcRenderer.invoke('auravoice:delete-all-data'),
  toggleRecording: () => ipcRenderer.invoke('auravoice:toggle-recording'),

  // Phase 2: F2 Calibration, F5 Comfort Pace, F4 Tone Override
  startCalibration: (durationMs) => ipcRenderer.invoke('auravoice:start-calibration', durationMs),
  cancelCalibration: () => ipcRenderer.invoke('auravoice:cancel-calibration'),
  setPaceMode: (mode) => ipcRenderer.invoke('auravoice:set-pace-mode', mode),
  setToneOverride: (override) => ipcRenderer.invoke('auravoice:set-tone-override', override),

  // Phase 3: F9 Test Mode Sessions & CSV Export
  prepareTestBlock: (options) => ipcRenderer.invoke('auravoice:prepare-test-block', options),
  saveTestSession: (session) => ipcRenderer.invoke('auravoice:save-test-session', session),
  exportTestCsv: (sessions) => ipcRenderer.invoke('auravoice:export-test-csv', sessions),

  // Mock Mode interactive controls
  mockSetEyeClosed: (isClosed) => ipcRenderer.invoke('auravoice:mock-eye-closed', isClosed),
  mockTriggerClosure: (durationMs) => ipcRenderer.invoke('auravoice:mock-trigger-closure', durationMs),
  mockSetFatigue: (level) => ipcRenderer.invoke('auravoice:mock-set-fatigue', level),
  mockSetExpression: (preset) => ipcRenderer.invoke('auravoice:mock-set-expression', preset),
  mockSetVitals: (enabled) => ipcRenderer.invoke('auravoice:mock-set-vitals', enabled),

  onSignalState: (cb) => subscribe('auravoice:signal-state', cb),
  onDetectorEvent: (cb) => subscribe('auravoice:detector-event', cb),
  onSessionStatus: (cb) => subscribe('auravoice:session-status', cb),
  onCalibrationUpdate: (cb) => subscribe('auravoice:calibration-update', cb),
});
