import {
  SpeechController,
  playScanTick,
  playSelectChime,
  playPauseChime,
  playHelpBell,
} from './speech.js';

const speech = new SpeechController();

const TILE_RING_RADIUS = 22;
const TILE_RING_CIRCUMFERENCE = 2 * Math.PI * TILE_RING_RADIUS;
const MINI_RING_RADIUS = 15;
const MINI_RING_CIRCUMFERENCE = 2 * Math.PI * MINI_RING_RADIUS;

const state = {
  screen: 'consent', // 'consent' | 'workspace'
  mode: 'off',       // 'off' | 'live' | 'mock' | 'replay'
  paused: false,
  recording: false,
  blinkConsentArmed: false,
  boards: [],
  activeBoardId: 'essentials',
  scanIndex: 0,      // 0..8 = tiles, 9 = hands-free Next Board switch
  includeBoardSwitchInScan: true,
  settings: null,
  lastSpoken: null,
  recentPhrases: [],
  scanTimer: null,
  toastTimer: null,
  isEyeHeld: false,
  holdKeyDown: false,
};

// DOM references
const el = {
  consentScreen: document.getElementById('consentScreen'),
  appWorkspace: document.getElementById('appWorkspace'),
  consentMetricsMode: document.getElementById('consentMetricsMode'),
  apiKeyStatusBadge: document.getElementById('apiKeyStatusBadge'),
  sdkVersionBadge: document.getElementById('sdkVersionBadge'),
  agreeLiveBtn: document.getElementById('agreeLiveBtn'),
  agreeMockBtn: document.getElementById('agreeMockBtn'),
  replayFileSelect: document.getElementById('replayFileSelect'),
  agreeReplayBtn: document.getElementById('agreeReplayBtn'),
  armBlinkConsentBtn: document.getElementById('armBlinkConsentBtn'),
  blinkConsentHint: document.getElementById('blinkConsentHint'),
  consentError: document.getElementById('consentError'),

  cameraLedBadge: document.getElementById('cameraLedBadge'),
  cameraLedText: document.getElementById('cameraLedText'),
  earValue: document.getElementById('earValue'),
  validationText: document.getElementById('validationText'),
  voiceSelect: document.getElementById('voiceSelect'),
  pauseBtn: document.getElementById('pauseBtn'),
  recordBtn: document.getElementById('recordBtn'),
  stopCameraBtn: document.getElementById('stopCameraBtn'),
  deleteDataBtn: document.getElementById('deleteDataBtn'),

  listenerText: document.getElementById('listenerText'),
  speakAgainBtn: document.getElementById('speakAgainBtn'),
  recentPhrases: document.getElementById('recentPhrases'),

  boardTabs: document.getElementById('boardTabs'),
  handsFreeNextBoardBtn: document.getElementById('handsFreeNextBoardBtn'),
  scanBoardSwitchToggle: document.getElementById('scanBoardSwitchToggle'),
  holdBanner: document.getElementById('holdBanner'),
  holdBannerText: document.getElementById('holdBannerText'),
  holdProgressFill: document.getElementById('holdProgressFill'),
  pausedBanner: document.getElementById('pausedBanner'),
  resumeNowBtn: document.getElementById('resumeNowBtn'),
  phraseGrid: document.getElementById('phraseGrid'),

  simBar: document.getElementById('simBar'),
  simModeBadge: document.getElementById('simModeBadge'),
  simHintText: document.getElementById('simHintText'),
  mockButtons: document.getElementById('mockButtons'),
  mockHoldBtn: document.getElementById('mockHoldBtn'),
  mockShortBtn: document.getElementById('mockShortBtn'),
  mockLongBtn: document.getElementById('mockLongBtn'),
  mockPauseBtn: document.getElementById('mockPauseBtn'),
  replayProgressWrap: document.getElementById('replayProgressWrap'),
  replayProgressText: document.getElementById('replayProgressText'),
  replayBarFill: document.getElementById('replayBarFill'),

  scanSpeedSlider: document.getElementById('scanSpeedSlider'),
  scanSpeedVal: document.getElementById('scanSpeedVal'),
  blinkMsSlider: document.getElementById('blinkMsSlider'),
  blinkMsVal: document.getElementById('blinkMsVal'),
  soundCuesToggle: document.getElementById('soundCuesToggle'),
  storageStatsText: document.getElementById('storageStatsText'),
  toast: document.getElementById('toast'),
};

function showToast(message, durationMs = 2600) {
  el.toast.textContent = message;
  el.toast.classList.remove('hidden');
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => el.toast.classList.add('hidden'), durationMs);
}

function showConsentError(message) {
  if (!message) {
    el.consentError.classList.add('hidden');
    el.consentError.textContent = '';
    return;
  }
  el.consentError.textContent = message;
  el.consentError.classList.remove('hidden');
}

function getActiveBoard() {
  return state.boards.find((b) => b.id === state.activeBoardId) || state.boards[0];
}

function getScanSlotCount() {
  return state.includeBoardSwitchInScan ? 10 : 9;
}

function updateStorageStats(stats) {
  if (!stats) return;
  const kb = (stats.totalBytes / 1024).toFixed(1);
  el.storageStatsText.textContent =
    `Local log: ${stats.eventCount} events (${kb} KB) · 0 video frames stored · Telemetry OFF`;
}

function populateRecordingsDropdown(recordings = []) {
  el.replayFileSelect.innerHTML = '';
  if (recordings.length === 0) {
    const opt = document.createElement('option');
    opt.value = '';
    opt.textContent = 'No JSONL recordings available';
    el.replayFileSelect.appendChild(opt);
    el.agreeReplayBtn.disabled = true;
    return;
  }

  for (const rec of recordings) {
    const opt = document.createElement('option');
    opt.value = rec.path;
    const kb = Math.max(1, Math.round(rec.sizeBytes / 1024));
    opt.textContent = `${rec.name} (${kb} KB)`;
    el.replayFileSelect.appendChild(opt);
  }
  el.agreeReplayBtn.disabled = false;
}

function populateVoiceSelect(voices) {
  const preferred = state.settings?.voiceName || 'Microsoft Zira';
  el.voiceSelect.innerHTML = '';

  if (!voices || voices.length === 0) {
    const opt = document.createElement('option');
    opt.value = '';
    opt.textContent = 'System Default';
    el.voiceSelect.appendChild(opt);
    return;
  }

  let matchedValue = '';
  for (const v of voices) {
    const opt = document.createElement('option');
    opt.value = v.name;
    opt.textContent = `${v.name} (${v.lang})`;
    el.voiceSelect.appendChild(opt);
    if (!matchedValue && v.name.toLowerCase().includes(preferred.toLowerCase())) {
      matchedValue = v.name;
    }
  }

  if (matchedValue) {
    el.voiceSelect.value = matchedValue;
    speech.setPreferredVoice(matchedValue);
  } else {
    speech.setPreferredVoice(voices[0].name);
  }
}

function renderRecentPhrases() {
  el.recentPhrases.innerHTML = '';
  if (!state.recentPhrases || state.recentPhrases.length === 0) {
    el.recentPhrases.innerHTML = '<span class="recent-empty">None yet</span>';
    return;
  }

  for (const item of state.recentPhrases.slice(0, 3)) {
    const btn = document.createElement('button');
    btn.className = 'recent-chip';
    btn.textContent = `${item.emoji || '💬'} ${item.text}`;
    btn.title = 'Click to speak again';
    btn.addEventListener('click', () => {
      speakPhrase(item.text, item.emoji, 'recent_replay');
    });
    el.recentPhrases.appendChild(btn);
  }
}

function renderBoardTabs() {
  el.boardTabs.innerHTML = '';
  state.boards.forEach((board, idx) => {
    const btn = document.createElement('button');
    btn.className = 'board-tab' + (board.id === state.activeBoardId ? ' active' : '');
    btn.setAttribute('role', 'tab');
    btn.setAttribute('aria-selected', String(board.id === state.activeBoardId));
    btn.textContent = `${idx + 1}. ${board.emoji} ${board.name}`;
    btn.addEventListener('click', () => switchBoard(board.id, 'click'));
    el.boardTabs.appendChild(btn);
  });

  const nextIdx = (state.boards.findIndex((b) => b.id === state.activeBoardId) + 1) % state.boards.length;
  const nextBoard = state.boards[nextIdx];
  const labelSpan = el.handsFreeNextBoardBtn.querySelector('.switch-label');
  if (labelSpan && nextBoard) {
    labelSpan.textContent = `🔄 Next Board: ${nextBoard.emoji} ${nextBoard.name}`;
  }
}

function renderPhraseGrid() {
  const board = getActiveBoard();
  if (!board) return;

  el.phraseGrid.innerHTML = '';
  board.tiles.forEach((tile, idx) => {
    const card = document.createElement('button');
    card.className = `tile action-${tile.action}`;
    card.dataset.index = String(idx);
    card.innerHTML = `
      <div class="tile-ring-wrap" aria-hidden="true">
        <svg class="tile-ring" viewBox="0 0 54 54">
          <circle class="ring-track" cx="27" cy="27" r="${TILE_RING_RADIUS}"></circle>
          <circle class="ring-fill" cx="27" cy="27" r="${TILE_RING_RADIUS}"
            stroke-dasharray="${TILE_RING_CIRCUMFERENCE.toFixed(1)}"
            stroke-dashoffset="${TILE_RING_CIRCUMFERENCE.toFixed(1)}"></circle>
        </svg>
        <span class="ring-pct"></span>
      </div>
      <div class="tile-emoji">${tile.emoji}</div>
      <div class="tile-label">${tile.label}</div>
      ${tile.action === 'spell' ? '<div class="tile-sub">Phase 3 Preview</div>' : ''}
    `;
    card.addEventListener('click', () => {
      state.scanIndex = idx;
      highlightActiveScanSlot();
      activateTile(tile, 'click');
    });
    el.phraseGrid.appendChild(card);
  });

  const miniFill = el.handsFreeNextBoardBtn.querySelector('.ring-fill');
  if (miniFill) {
    miniFill.setAttribute('stroke-dasharray', MINI_RING_CIRCUMFERENCE.toFixed(1));
    miniFill.setAttribute('stroke-dashoffset', MINI_RING_CIRCUMFERENCE.toFixed(1));
  }

  highlightActiveScanSlot();
}

function highlightActiveScanSlot() {
  const tiles = el.phraseGrid.querySelectorAll('.tile');
  tiles.forEach((tileEl, idx) => {
    tileEl.classList.toggle('scan-active', !state.paused && state.scanIndex === idx);
    if (state.scanIndex !== idx) {
      tileEl.classList.remove('ready-select', 'charging-pause');
      resetRingOnElement(tileEl, TILE_RING_CIRCUMFERENCE);
    }
  });

  const isBoardSwitchActive = !state.paused && state.includeBoardSwitchInScan && state.scanIndex === 9;
  el.handsFreeNextBoardBtn.classList.toggle('scan-active', isBoardSwitchActive);
  if (!isBoardSwitchActive) {
    el.handsFreeNextBoardBtn.classList.remove('ready-select', 'charging-pause');
    const miniFill = el.handsFreeNextBoardBtn.querySelector('.ring-fill');
    if (miniFill) miniFill.setAttribute('stroke-dashoffset', MINI_RING_CIRCUMFERENCE.toFixed(1));
  }
}

function resetRingOnElement(tileEl, circumference) {
  const fill = tileEl.querySelector('.ring-fill');
  if (fill) fill.setAttribute('stroke-dashoffset', circumference.toFixed(1));
  const pct = tileEl.querySelector('.ring-pct');
  if (pct) pct.textContent = '';
}

function updateHoldVisuals(sig) {
  const isCharging = sig.closed && sig.stage !== 'idle' && sig.stage !== 'cooldown';
  const isPauseStage = sig.stage === 'charging_pause' || sig.stage === 'pause_triggered';
  const progress = isPauseStage ? sig.pauseProgress : sig.selectProgress;

  // Update active tile or Next Board ring (only if not paused, or always show top hold banner for 3s resume).
  if (!state.paused) {
    if (state.scanIndex < 9) {
      const activeTile = el.phraseGrid.querySelector(`.tile[data-index="${state.scanIndex}"]`);
      if (activeTile) {
        activeTile.classList.toggle('ready-select', sig.stage === 'ready_select');
        activeTile.classList.toggle('charging-pause', isPauseStage);
        const fill = activeTile.querySelector('.ring-fill');
        const pct = activeTile.querySelector('.ring-pct');
        if (fill) {
          const offset = TILE_RING_CIRCUMFERENCE * (1 - (isCharging ? progress : 0));
          fill.setAttribute('stroke-dashoffset', offset.toFixed(1));
        }
        if (pct) {
          pct.textContent = isCharging ? `${Math.round(progress * 100)}%` : '';
        }
      }
    } else if (state.scanIndex === 9) {
      el.handsFreeNextBoardBtn.classList.toggle('ready-select', sig.stage === 'ready_select');
      el.handsFreeNextBoardBtn.classList.toggle('charging-pause', isPauseStage);
      const miniFill = el.handsFreeNextBoardBtn.querySelector('.ring-fill');
      if (miniFill) {
        const offset = MINI_RING_CIRCUMFERENCE * (1 - (isCharging ? progress : 0));
        miniFill.setAttribute('stroke-dashoffset', offset.toFixed(1));
      }
    }
  }

  // Update Hold Status Banner
  if (!isCharging) {
    el.holdBanner.classList.add('hidden');
    el.holdBanner.classList.remove('ready', 'pause-charge');
    return;
  }

  el.holdBanner.classList.remove('hidden');
  el.holdBanner.classList.toggle('ready', sig.stage === 'ready_select');
  el.holdBanner.classList.toggle('pause-charge', isPauseStage);
  el.holdProgressFill.style.width = `${Math.round(progress * 100)}%`;

  if (state.paused) {
    el.holdBannerText.textContent =
      sig.stage === 'pause_triggered'
        ? 'Resuming now — you may open your eyes!'
        : `Keep eyes closed to RESUME (${(sig.holdMs / 1000).toFixed(1)}s / 3.0s)...`;
    el.holdProgressFill.style.width = `${Math.min(100, Math.round((sig.holdMs / 3000) * 100))}%`;
    return;
  }

  if (sig.stage === 'charging_select') {
    const targetSec = ((state.settings?.detector?.minSelectMs || 600) / 1000).toFixed(1);
    el.holdBannerText.textContent = `Hold eyes closed to select (${(sig.holdMs / 1000).toFixed(2)}s / ${targetSec}s)...`;
  } else if (sig.stage === 'ready_select') {
    el.holdBannerText.textContent = 'Ready! Open eyes now to select highlighted tile (or keep holding 3s to pause).';
  } else if (sig.stage === 'charging_pause') {
    el.holdBannerText.textContent = `Hold 3s to PAUSE (${(sig.holdMs / 1000).toFixed(1)}s / 3.0s)...`;
  } else if (sig.stage === 'pause_triggered') {
    el.holdBannerText.textContent = 'Pause toggled — you may open your eyes!';
  }
}

function startScanLoop() {
  stopScanLoop();
  const intervalMs = state.settings?.scanIntervalMs || 1800;
  state.scanTimer = setInterval(() => {
    if (state.screen !== 'workspace' || state.paused || state.mode === 'off') return;
    // Freeze scan highlight while user is actively holding eyes closed so tile does not move away!
    if (state.isEyeHeld) return;

    state.scanIndex = (state.scanIndex + 1) % getScanSlotCount();
    highlightActiveScanSlot();
    if (state.settings?.soundCuesEnabled) {
      playScanTick();
    }
  }, intervalMs);
}

function stopScanLoop() {
  if (state.scanTimer) {
    clearInterval(state.scanTimer);
    state.scanTimer = null;
  }
}

function updateCameraLed({ mode = state.mode, paused = state.paused } = {}) {
  el.cameraLedBadge.className = 'camera-led';
  if (mode === 'live') {
    if (paused) {
      el.cameraLedBadge.classList.add('paused');
      el.cameraLedText.textContent = 'CAMERA LIVE · PAUSED';
    } else {
      el.cameraLedBadge.classList.add('live');
      el.cameraLedText.textContent = 'CAMERA LIVE (LOCAL RAM)';
    }
  } else if (mode === 'mock') {
    el.cameraLedBadge.classList.add(paused ? 'paused' : 'mock');
    el.cameraLedText.textContent = paused ? 'MOCK MODE · PAUSED' : 'MOCK MODE (NO CAMERA)';
  } else if (mode === 'replay') {
    el.cameraLedBadge.classList.add(paused ? 'paused' : 'replay');
    el.cameraLedText.textContent = paused ? 'REPLAY · PAUSED' : 'REPLAY MODE (NO CAMERA)';
  } else {
    el.cameraLedBadge.classList.add('off');
    el.cameraLedText.textContent = 'CAMERA OFF';
  }
}

function updatePauseUi() {
  el.pausedBanner.classList.toggle('hidden', !state.paused);
  el.phraseGrid.classList.toggle('is-paused', state.paused);
  el.pauseBtn.innerHTML = state.paused ? '▶ Resume <kbd>Space</kbd>' : '⏸ Pause <kbd>Space</kbd>';
  updateCameraLed();
  highlightActiveScanSlot();
}

function updateSimBarForMode(mode) {
  if (mode === 'mock') {
    el.simBar.classList.remove('hidden');
    el.simModeBadge.textContent = 'MOCK MODE';
    el.simHintText.innerHTML =
      'Hold <kbd>B</kbd> (or Hold Blink) for real-time 0.6s select / 3s pause · <kbd>N</kbd> natural blink · <kbd>L</kbd> long blink · <kbd>P</kbd> 3s pause';
    el.mockButtons.classList.remove('hidden');
    el.replayProgressWrap.classList.add('hidden');
  } else if (mode === 'replay') {
    el.simBar.classList.remove('hidden');
    el.simModeBadge.textContent = 'REPLAY MODE';
    el.simHintText.textContent = 'Replaying recorded Phase 0 / AuraVoice numeric signal file in real time.';
    el.mockButtons.classList.add('hidden');
    el.replayProgressWrap.classList.remove('hidden');
  } else {
    el.simBar.classList.add('hidden');
  }
}

async function speakPhrase(text, emoji = '💬', trigger = 'long_blink') {
  if (!text) return;
  state.lastSpoken = { text, emoji };
  el.listenerText.textContent = `${emoji} ${text}`;
  el.speakAgainBtn.disabled = false;

  speech.speak(text, { voiceName: el.voiceSelect.value, tone: 'neutral' });

  const res = await window.auraVoice.recordEvent({
    type: 'phrase_spoken',
    text,
    emoji,
    boardId: state.activeBoardId,
    trigger,
    mode: state.mode,
  });
  if (res?.ok) {
    state.recentPhrases = res.recentPhrases;
    renderRecentPhrases();
    updateStorageStats(res.storageStats);
  }
}

async function activateTile(tile, trigger = 'long_blink') {
  const tileEl = el.phraseGrid.querySelector(`.tile[data-index="${state.scanIndex}"]`);
  if (tileEl) {
    tileEl.classList.remove('just-selected');
    void tileEl.offsetWidth;
    tileEl.classList.add('just-selected');
  }

  if (tile.action === 'alert') {
    playHelpBell();
    setTimeout(() => {
      void speakPhrase(tile.speakText, tile.emoji, trigger);
    }, 350);
    showToast('🔔 Alert bell sounded: "I need help!"', 3200);
    return;
  }

  if (tile.action === 'spell') {
    if (state.settings?.soundCuesEnabled) playSelectChime();
    el.listenerText.textContent = '🔤 Spelling Board — coming in Phase 3';
    showToast('Spell board will be unlocked in Phase 3 (F8).', 3000);
    await window.auraVoice.recordEvent({
      type: 'spell_placeholder_selected',
      boardId: state.activeBoardId,
      trigger,
    });
    return;
  }

  if (tile.action === 'undo') {
    if (state.settings?.soundCuesEnabled) playSelectChime();
    speech.stop();
    if (state.activeBoardId !== 'essentials') {
      await switchBoard('essentials', 'undo_back');
      showToast('↩️ Returned to Essentials board.');
    } else {
      el.listenerText.textContent = '↩️ Last selection undone';
      showToast('↩️ Undo logged (used by Comfort Pace in Phase 2).');
    }
    const res = await window.auraVoice.recordEvent({
      type: 'undo',
      boardId: state.activeBoardId,
      trigger,
      mode: state.mode,
    });
    if (res?.storageStats) updateStorageStats(res.storageStats);
    return;
  }

  // Standard speak tile
  if (state.settings?.soundCuesEnabled) playSelectChime();
  await speakPhrase(tile.speakText, tile.emoji, trigger);
}

async function switchBoard(boardId, trigger = 'manual') {
  if (!state.boards.some((b) => b.id === boardId)) return;
  state.activeBoardId = boardId;
  state.scanIndex = 0;
  renderBoardTabs();
  renderPhraseGrid();
  const board = getActiveBoard();
  showToast(`Switched board: ${board.emoji} ${board.name}`);
  await window.auraVoice.updateSettings({ activeBoardId: boardId });
  const res = await window.auraVoice.recordEvent({
    type: 'board_switched',
    boardId,
    trigger,
  });
  if (res?.storageStats) updateStorageStats(res.storageStats);
}

async function cycleNextBoard(trigger = 'long_blink') {
  const idx = state.boards.findIndex((b) => b.id === state.activeBoardId);
  const next = state.boards[(idx + 1) % state.boards.length];
  if (state.settings?.soundCuesEnabled) playSelectChime();
  await switchBoard(next.id, trigger);
}

function enterWorkspace(mode) {
  state.screen = 'workspace';
  state.mode = mode;
  state.paused = false;
  state.blinkConsentArmed = false;
  state.scanIndex = 0;

  el.consentScreen.classList.add('hidden');
  el.appWorkspace.classList.remove('hidden');

  updateCameraLed({ mode, paused: false });
  updatePauseUi();
  updateSimBarForMode(mode);
  renderBoardTabs();
  renderPhraseGrid();
  startScanLoop();
}

async function returnToConsentScreen() {
  stopScanLoop();
  speech.stop();
  await window.auraVoice.stopSession();
  state.screen = 'consent';
  state.mode = 'off';
  state.paused = false;
  state.recording = false;
  state.blinkConsentArmed = false;

  el.appWorkspace.classList.add('hidden');
  el.consentScreen.classList.remove('hidden');
  el.blinkConsentHint.textContent =
    'Optional 2-step flow: caregiver clicks once to arm camera so the user can confirm with a 0.6s long blink.';
  showConsentError('');
}

async function startSessionFlow(mode) {
  showConsentError('');
  const options = {
    mode,
    metricsMode: el.consentMetricsMode.value,
  };

  if (mode === 'replay') {
    const selectedPath = el.replayFileSelect.value;
    if (!selectedPath) {
      showConsentError('Please select a JSONL recording file first.');
      return;
    }
    options.replayPath = selectedPath;
    options.speed = 1.0;
  }

  const res = await window.auraVoice.startSession(options);
  if (!res?.ok) {
    showConsentError(res?.error || 'Could not start session.');
    return;
  }

  enterWorkspace(mode);
  if (mode === 'live') {
    showToast('Camera started locally. Hold eyes closed 0.6s to select a tile.');
  } else if (mode === 'mock') {
    showToast('Mock Mode active — hold B or click Hold Blink to test!');
  } else if (mode === 'replay') {
    showToast(`Replaying ${res.fileName}`);
  }
}

async function togglePauseManual() {
  if (state.screen !== 'workspace') return;
  const nextPaused = !state.paused;
  await window.auraVoice.setPaused(nextPaused);
  state.paused = nextPaused;
  updatePauseUi();
  if (state.settings?.soundCuesEnabled) playPauseChime(state.paused);
  showToast(state.paused ? '⏸ Paused scanning.' : '▶ Resumed scanning.');
}

// ================= IPC SUBSCRIPTIONS =================
window.auraVoice.onSignalState((sig) => {
  state.isEyeHeld = Boolean(sig.closed);

  if (state.screen === 'consent' && state.blinkConsentArmed) {
    if (sig.closed) {
      el.blinkConsentHint.textContent =
        `Blink-to-confirm holding: ${Math.round(sig.selectProgress * 100)}% (open eyes at 100% to agree)...`;
    } else {
      el.blinkConsentHint.textContent =
        `Camera armed (EAR=${sig.ear ? sig.ear.toFixed(3) : '--'}). User: hold eyes closed for 0.6s to confirm consent.`;
    }
    return;
  }

  if (state.screen !== 'workspace') return;

  el.earValue.textContent = typeof sig.ear === 'number' ? sig.ear.toFixed(3) : '--';
  if (typeof sig.replayProgress === 'number') {
    const pct = Math.round(sig.replayProgress * 100);
    el.replayProgressText.textContent = `Replay: ${pct}%`;
    el.replayBarFill.style.width = `${pct}%`;
  }
  updateHoldVisuals(sig);
});

window.auraVoice.onDetectorEvent((ev) => {
  if (state.screen === 'consent' && state.blinkConsentArmed && ev.type === 'select') {
    if (state.settings?.soundCuesEnabled) playSelectChime();
    enterWorkspace('live');
    showToast('✅ Consent confirmed via long blink!');
    return;
  }

  if (state.screen !== 'workspace') return;

  if (ev.type === 'pause_toggle') {
    state.paused = Boolean(ev.paused);
    updatePauseUi();
    if (state.settings?.soundCuesEnabled) playPauseChime(state.paused);
    showToast(
      state.paused
        ? '⏸ Paused via 3-second eye hold.'
        : '▶ Resumed via 3-second eye hold.',
      3000
    );
    return;
  }

  if (ev.type === 'select' && !state.paused) {
    if (state.scanIndex === 9 && state.includeBoardSwitchInScan) {
      void cycleNextBoard('long_blink');
    } else {
      const board = getActiveBoard();
      const tile = board?.tiles[state.scanIndex];
      if (tile) void activateTile(tile, 'long_blink');
    }
  }
});

window.auraVoice.onSessionStatus((status) => {
  if (typeof status.paused === 'boolean' && status.paused !== state.paused) {
    state.paused = status.paused;
    updatePauseUi();
  }
  if (typeof status.recording === 'boolean') {
    state.recording = status.recording;
    el.recordBtn.classList.toggle('recording-active', state.recording);
    el.recordBtn.textContent = state.recording ? '⏹ Stop Recording' : '⏺ Record Signals';
  }
  if (status.validation) {
    const v = status.validation;
    el.validationText.textContent = v.ok ? 'kOk · Ready' : `${v.codeName}${v.hint ? ` — ${v.hint}` : ''}`;
  }
  if (status.error) {
    showToast(`SDK: ${status.error.codeName} (${status.error.message})`, 4000);
  }
  if (status.replayEnded) {
    showToast(`Replay finished: ${status.replayEnded.fileName}`, 3500);
    updateCameraLed({ mode: 'off', paused: false });
  }
});

// ================= UI & KEYBOARD EVENT BINDINGS =================
el.agreeLiveBtn.addEventListener('click', () => void startSessionFlow('live'));
el.agreeMockBtn.addEventListener('click', () => void startSessionFlow('mock'));
el.agreeReplayBtn.addEventListener('click', () => void startSessionFlow('replay'));

el.armBlinkConsentBtn.addEventListener('click', async () => {
  showConsentError('');
  const res = await window.auraVoice.startSession({
    mode: 'live',
    metricsMode: el.consentMetricsMode.value,
  });
  if (!res?.ok) {
    showConsentError(res?.error || 'Could not arm camera.');
    return;
  }
  state.blinkConsentArmed = true;
  el.blinkConsentHint.textContent =
    'Camera armed! User: hold eyes closed for 0.6s and reopen to confirm consent and enter AuraVoice.';
});

el.pauseBtn.addEventListener('click', () => void togglePauseManual());
el.resumeNowBtn.addEventListener('click', () => void togglePauseManual());
el.stopCameraBtn.addEventListener('click', () => void returnToConsentScreen());

el.speakAgainBtn.addEventListener('click', () => {
  if (state.lastSpoken) {
    void speakPhrase(state.lastSpoken.text, state.lastSpoken.emoji, 'speak_again');
  }
});

el.handsFreeNextBoardBtn.addEventListener('click', () => void cycleNextBoard('click'));

el.scanBoardSwitchToggle.addEventListener('change', () => {
  state.includeBoardSwitchInScan = el.scanBoardSwitchToggle.checked;
  if (!state.includeBoardSwitchInScan && state.scanIndex >= 9) {
    state.scanIndex = 0;
  }
  highlightActiveScanSlot();
});

el.voiceSelect.addEventListener('change', async () => {
  const voiceName = el.voiceSelect.value;
  speech.setPreferredVoice(voiceName);
  await window.auraVoice.updateSettings({ voiceName });
  showToast(`Voice set to ${voiceName}`);
});

el.recordBtn.addEventListener('click', async () => {
  const res = await window.auraVoice.toggleRecording();
  if (res?.ok) {
    if (res.recording) {
      showToast('Recording numeric EAR signals only (NO video/frames).');
    } else {
      showToast(`Saved ${res.count} numeric frames to data/recordings/.`);
      if (res.recordings) populateRecordingsDropdown(res.recordings);
    }
  }
});

el.deleteDataBtn.addEventListener('click', async () => {
  const confirmed = window.confirm(
    'Delete ALL locally stored AuraVoice logs, recent phrases, numeric recordings, and custom settings?'
  );
  if (!confirmed) return;

  const res = await window.auraVoice.deleteAllData();
  if (res?.ok) {
    state.settings = res.settings;
    state.recentPhrases = [];
    state.lastSpoken = null;
    el.listenerText.textContent = 'All local data deleted. Ready when you are.';
    el.speakAgainBtn.disabled = true;
    renderRecentPhrases();
    updateStorageStats(res.storageStats);
    populateRecordingsDropdown(res.recordings);
    syncSlidersFromSettings();
    showToast('🗑 All local data permanently deleted.');
  }
});

el.scanSpeedSlider.addEventListener('input', async () => {
  const ms = Number(el.scanSpeedSlider.value);
  el.scanSpeedVal.textContent = `${(ms / 1000).toFixed(1)}s`;
  state.settings.scanIntervalMs = ms;
  startScanLoop();
  await window.auraVoice.updateSettings({ scanIntervalMs: ms });
});

el.blinkMsSlider.addEventListener('input', async () => {
  const ms = Number(el.blinkMsSlider.value);
  el.blinkMsVal.textContent = `${(ms / 1000).toFixed(2)}s`;
  state.settings.detector.minSelectMs = ms;
  await window.auraVoice.updateSettings({ detector: { minSelectMs: ms } });
});

el.soundCuesToggle.addEventListener('change', async () => {
  state.settings.soundCuesEnabled = el.soundCuesToggle.checked;
  await window.auraVoice.updateSettings({ soundCuesEnabled: state.settings.soundCuesEnabled });
});

// Mock simulation buttons
el.mockHoldBtn.addEventListener('pointerdown', () => void window.auraVoice.mockSetEyeClosed(true));
el.mockHoldBtn.addEventListener('pointerup', () => void window.auraVoice.mockSetEyeClosed(false));
el.mockHoldBtn.addEventListener('pointerleave', () => void window.auraVoice.mockSetEyeClosed(false));
el.mockShortBtn.addEventListener('click', () => void window.auraVoice.mockTriggerClosure(180));
el.mockLongBtn.addEventListener('click', () => void window.auraVoice.mockTriggerClosure(800));
el.mockPauseBtn.addEventListener('click', () => void window.auraVoice.mockTriggerClosure(3150));

// Keyboard shortcuts
window.addEventListener('keydown', (e) => {
  if (e.target && ['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName)) return;

  if (state.screen === 'consent') {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (!el.agreeLiveBtn.disabled) void startSessionFlow('live');
      else void startSessionFlow('mock');
    } else if (e.key.toLowerCase() === 'm') {
      e.preventDefault();
      void startSessionFlow('mock');
    } else if (e.key.toLowerCase() === 'r' && !el.agreeReplayBtn.disabled) {
      e.preventDefault();
      void startSessionFlow('replay');
    }
    return;
  }

  // Workspace hotkeys
  if (e.code === 'Space' || (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'p')) {
    e.preventDefault();
    void togglePauseManual();
    return;
  }

  if (e.key === '1' && state.boards[0]) {
    void switchBoard(state.boards[0].id, 'hotkey');
    return;
  }
  if (e.key === '2' && state.boards[1]) {
    void switchBoard(state.boards[1].id, 'hotkey');
    return;
  }
  if (e.key === '3' && state.boards[2]) {
    void switchBoard(state.boards[2].id, 'hotkey');
    return;
  }

  if (state.mode === 'mock') {
    const k = e.key.toLowerCase();
    if (k === 'b' && !state.holdKeyDown) {
      state.holdKeyDown = true;
      void window.auraVoice.mockSetEyeClosed(true);
    } else if (k === 'n') {
      void window.auraVoice.mockTriggerClosure(180);
    } else if (k === 'l') {
      void window.auraVoice.mockTriggerClosure(800);
    } else if (k === 'p') {
      void window.auraVoice.mockTriggerClosure(3150);
    }
  }
});

window.addEventListener('keyup', (e) => {
  if (state.mode === 'mock' && e.key.toLowerCase() === 'b' && state.holdKeyDown) {
    state.holdKeyDown = false;
    void window.auraVoice.mockSetEyeClosed(false);
  }
});

function syncSlidersFromSettings() {
  if (!state.settings) return;
  const scanMs = state.settings.scanIntervalMs || 1800;
  const blinkMs = state.settings.detector?.minSelectMs || 600;
  el.scanSpeedSlider.value = String(scanMs);
  el.scanSpeedVal.textContent = `${(scanMs / 1000).toFixed(1)}s`;
  el.blinkMsSlider.value = String(blinkMs);
  el.blinkMsVal.textContent = `${(blinkMs / 1000).toFixed(2)}s`;
  el.soundCuesToggle.checked = Boolean(state.settings.soundCuesEnabled);
}

// ================= BOOTSTRAP =================
async function bootstrap() {
  speech.onVoicesUpdated = (voices) => populateVoiceSelect(voices);

  const info = await window.auraVoice.getBootstrap();
  state.boards = info.boards || [];
  state.settings = info.settings;
  state.activeBoardId = info.settings?.activeBoardId || 'essentials';
  state.recentPhrases = info.recentPhrases || [];

  el.sdkVersionBadge.textContent = `SmartSpectra SDK v${info.sdkVersion} · Telemetry OFF`;
  if (info.hasApiKey) {
    el.apiKeyStatusBadge.textContent = `API Key Ready · ${info.cameras.length} camera(s) detected`;
    el.apiKeyStatusBadge.classList.add('ok');
    el.agreeLiveBtn.disabled = false;
  } else {
    el.apiKeyStatusBadge.textContent = 'No API key in .env — Live disabled (Mock/Replay ready)';
    el.apiKeyStatusBadge.classList.add('warn');
    el.agreeLiveBtn.disabled = true;
    el.armBlinkConsentBtn.disabled = true;
  }

  if (info.startInMockArg) {
    el.agreeMockBtn.focus();
  }

  populateRecordingsDropdown(info.recordings);
  populateVoiceSelect(speech.refreshVoices());
  syncSlidersFromSettings();
  renderRecentPhrases();
  updateStorageStats(info.storageStats);
}

bootstrap().catch((err) => {
  showConsentError(`Bootstrap failed: ${err.message}`);
});
