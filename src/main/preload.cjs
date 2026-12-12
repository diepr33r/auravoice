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
  recordEvent: (event) => ipcRenderer.invoke('auravoice:record-event', event),
  deleteAllData: () => ipcRenderer.invoke('auravoice:delete-all-data'),
  toggleRecording: () => ipcRenderer.invoke('auravoice:toggle-recording'),
  mockSetEyeClosed: (isClosed) => ipcRenderer.invoke('auravoice:mock-eye-closed', isClosed),
  mockTriggerClosure: (durationMs) => ipcRenderer.invoke('auravoice:mock-trigger-closure', durationMs),

  onSignalState: (cb) => subscribe('auravoice:signal-state', cb),
  onDetectorEvent: (cb) => subscribe('auravoice:detector-event', cb),
  onSessionStatus: (cb) => subscribe('auravoice:session-status', cb),
});
