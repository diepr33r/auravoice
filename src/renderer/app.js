import {
  SpeechController,
  TONE_PROFILES,
  playScanTick,
  playSelectChime,
  playPauseChime,
  playHelpBell,
} from './speech.js';
import { BioHudRenderer } from './bioHud.js';

const speech = new SpeechController();

const TILE_RING_RADIUS = 20;
const TILE_RING_CIRCUMFERENCE = 2 * Math.PI * TILE_RING_RADIUS;
const MINI_RING_RADIUS = 15;
const MINI_RING_CIRCUMFERENCE = 2 * Math.PI * MINI_RING_RADIUS;

const state = {
  screen: 'consent', // 'consent' | 'workspace'
  mode: 'off',       // 'off' | 'live' | 'mock' | 'replay'
  paused: false,
  recording: false,
  calibrating: false,
  blinkConsentArmed: false,
  paceMode: 'comfort',
  toneOverride: 'auto',
  bioHudVisible: true,
  effectiveScanMs: 1600,
  effectiveSelectMs: 600,
  boards: [],
  activeBoardId: 'essentials',
  scanIndex: 0,
  includeBoardSwitchInScan: true,
  settings: null,
  lastSpoken: null,
  recentPhrases: [],
  scanTimer: null,
  toastTimer: null,
  isEyeHeld: false,
  holdKeyDown: false,
};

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
  paceModeBtn: document.getElementById('paceModeBtn'),
  calibrateBtn: document.getElementById('calibrateBtn'),
  toggleHudBtn: document.getElementById('toggleHudBtn'),
  voiceSelect: document.getElementById('voiceSelect'),
  pauseBtn: document.getElementById('pauseBtn'),
  recordBtn: document.getElementById('recordBtn'),
  stopCameraBtn: document.getElementById('stopCameraBtn'),
  deleteDataBtn: document.getElementById('deleteDataBtn'),

  listenerToneBadge: document.getElementById('listenerToneBadge'),
  listenerToneEmoji: document.getElementById('listenerToneEmoji'),
  listenerToneLabel: document.getElementById('listenerToneLabel'),
  listenerToneSource: document.getElementById('listenerToneSource'),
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

  bioHudPanel: document.getElementById('bioHudPanel'),
  comfortExplainText: document.getElementById('comfortExplainText'),
  readinessBadges: document.getElementById('readinessBadges'),
  hudBlinkStatsText: document.getElementById('hudBlinkStatsText'),
  hudBaselineText: document.getElementById('hudBaselineText'),
  earCanvas: document.getElementById('earCanvas'),
  breathingCanvas: document.getElementById('breathingCanvas'),

  simBar: document.getElementById('simBar'),
  simModeBadge: document.getElementById('simModeBadge'),
  mockButtons: document.getElementById('mockButtons'),
  mockHoldBtn: document.getElementById('mockHoldBtn'),
  mockShortBtn: document.getElementById('mockShortBtn'),
  mockLongBtn: document.getElementById('mockLongBtn'),
  mockPauseBtn: document.getElementById('mockPauseBtn'),
  mockVitalsToggle: document.getElementById('mockVitalsToggle'),
  replayProgressWrap: document.getElementById('replayProgressWrap'),
  replayProgressText: document.getElementById('replayProgressText'),
  replayBarFill: document.getElementById('replayBarFill'),

  scanSpeedSlider: document.getElementById('scanSpeedSlider'),
  scanSpeedVal: document.getElementById('scanSpeedVal'),
  blinkMsSlider: document.getElementById('blinkMsSlider'),
  blinkMsVal: document.getElementById('blinkMsVal'),
  soundCuesToggle: document.getElementById('soundCuesToggle'),
  storageStatsText: document.getElementById('storageStatsText'),

  calibrationModal: document.getElementById('calibrationModal'),
  calPromptText: document.getElementById('calPromptText'),
  calProgressFill: document.getElementById('calProgressFill'),
  calStageBadge: document.getElementById('calStageBadge'),
  calRemainingText: document.getElementById('calRemainingText'),
  calLiveEar: document.getElementById('calLiveEar'),
  calCancelBtn: document.getElementById('calCancelBtn'),

  toast: document.getElementById('toast'),
};

const bioHud = new BioHudRenderer(el.earCanvas, el.breathingCanvas);

function showToast(message, durationMs = 2800) {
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

function updateBaselineSummary(baseline) {
  if (!baseline) {
    el.hudBaselineText.textContent = 'Baseline: Phase 0 Default (0.110 / 0.140)';
    return;
  }
  el.hudBaselineText.textContent =
    `Baseline: open ${baseline.openEarMedian.toFixed(2)} · thr ${baseline.closeThreshold.toFixed(3)} · ${baseline.baselineBlinkRatePerMin}/m (${baseline.baselineBlinkDurationMs}ms)`;
}

function updateToneBadge(toneId, sourceLabel = 'AUTO EXPRESSION') {
  const profile = TONE_PROFILES[toneId] || TONE_PROFILES.calm;
  el.listenerToneBadge.className = `listener-tone-badge tone-${profile.id}`;
  el.listenerToneEmoji.textContent = profile.emoji;
  el.listenerToneLabel.textContent = profile.label;
  el.listenerToneSource.textContent = sourceLabel;
}

function updatePaceModeUi() {
  const isFixed = state.paceMode === 'fixed';
  el.paceModeBtn.classList.toggle('fixed-mode', isFixed);
  el.paceModeBtn.textContent = isFixed ? '🔒 Fixed Pace' : '⚡ Comfort Pace';
}

function updateToneOverrideButtons() {
  document.querySelectorAll('.tone-pill[data-tone-override]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.toneOverride === state.toneOverride);
  });
}

function updateBioHudVisibility() {
  el.bioHudPanel.classList.toggle('hidden', !state.bioHudVisible);
  el.toggleHudBtn.classList.toggle('active-toggle', state.bioHudVisible);
}

function setBadge(sigKey, status, detailText) {
  const node = el.readinessBadges.querySelector(`.r-badge[data-sig="${sigKey}"]`);
  if (!node) return;
  node.className = 'r-badge';
  if (status === 'READY') node.classList.add('ready');
  else if (status === 'NO_FACE') node.classList.add('no-face');
  else if (status === 'FACE_ONLY_MODE') node.classList.add('face-only');
  else node.classList.add('waiting');
  node.textContent = detailText;
}

function updateReadinessBadges(readiness, liveTone) {
  if (!readiness) return;

  setBadge(
    'ear',
    readiness.ear.status,
    readiness.ear.ready && typeof readiness.ear.value === 'number'
      ? `EAR: ${readiness.ear.value.toFixed(3)}`
      : `EAR: ${readiness.ear.status}`
  );

  const toneLabel = liveTone?.tone ? TONE_PROFILES[liveTone.tone]?.label || liveTone.tone : 'READY';
  setBadge(
    'expressions',
    readiness.expressions.status,
    readiness.expressions.ready ? `EXPR: ${toneLabel}` : `EXPR: ${readiness.expressions.status}`
  );

  setBadge(
    'breathing',
    readiness.breathing.status,
    readiness.breathing.ready && typeof readiness.breathing.rate === 'number'
      ? `BREATH: ${readiness.breathing.rate.toFixed(1)} rpm`
      : `BREATH: ${readiness.breathing.status === 'FACE_ONLY_MODE' ? 'FACE-ONLY' : readiness.breathing.status}`
  );

  setBadge(
    'pulse',
    readiness.pulse.status,
    readiness.pulse.ready && typeof readiness.pulse.value === 'number'
      ? `PULSE: ${Math.round(readiness.pulse.value)} bpm`
      : `PULSE: ${readiness.pulse.status === 'FACE_ONLY_MODE' ? 'FACE-ONLY' : readiness.pulse.status}`
  );

  setBadge(
    'hrv',
    readiness.hrv.status,
    readiness.hrv.ready && typeof readiness.hrv.rmssd === 'number'
      ? `HRV: ${Math.round(readiness.hrv.rmssd)} ms`
      : `HRV: ${readiness.hrv.status === 'FACE_ONLY_MODE' ? 'FACE-ONLY' : readiness.hrv.status}`
  );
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
    opt.textContent = `${v.name.replace('Microsoft ', '')} (${v.lang})`;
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
    const toneEmoji = TONE_PROFILES[item.tone]?.emoji || '';
    btn.className = 'recent-chip';
    btn.textContent = `${item.emoji || '💬'} ${item.text}${toneEmoji ? ` ${toneEmoji}` : ''}`;
    btn.title = 'Click to speak again';
    btn.addEventListener('click', () => {
      void speakPhrase(item.text, item.emoji, item.tone || 'calm', 'recent_replay', 'RECENT');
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
    btn.addEventListener('click', () => void switchBoard(board.id, 'click'));
    el.boardTabs.appendChild(btn);
  });

  const nextIdx = (state.boards.findIndex((b) => b.id === state.activeBoardId) + 1) % state.boards.length;
  const nextBoard = state.boards[nextIdx];
  const labelSpan = el.handsFreeNextBoardBtn.querySelector('.switch-label');
  if (labelSpan && nextBoard) {
    labelSpan.textContent = `🔄 Next: ${nextBoard.emoji} ${nextBoard.name}`;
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
        <svg class="tile-ring" viewBox="0 0 48 48">
          <circle class="ring-track" cx="24" cy="24" r="${TILE_RING_RADIUS}"></circle>
          <circle class="ring-fill" cx="24" cy="24" r="${TILE_RING_RADIUS}"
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
      const tone = state.toneOverride !== 'auto' ? state.toneOverride : 'calm';
      const sourceLabel = state.toneOverride !== 'auto' ? 'MANUAL OVERRIDE' : 'CLICK (CALM)';
      void activateTile(tile, 'click', { tone, sourceLabel });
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
    tileEl.classList.toggle('scan-active', !state.paused && !state.calibrating && state.scanIndex === idx);
    if (state.scanIndex !== idx) {
      tileEl.classList.remove('ready-select', 'charging-pause');
      resetRingOnElement(tileEl, TILE_RING_CIRCUMFERENCE);
    }
  });

  const isBoardSwitchActive =
    !state.paused && !state.calibrating && state.includeBoardSwitchInScan && state.scanIndex === 9;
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

  if (!state.paused && !state.calibrating) {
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
        if (pct) pct.textContent = isCharging ? `${Math.round(progress * 100)}%` : '';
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

  if (!isCharging || state.calibrating) {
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
    const targetSec = (state.effectiveSelectMs / 1000).toFixed(2);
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
  const intervalMs = state.effectiveScanMs || state.settings?.scanIntervalMs || 1600;
  state.scanTimer = setInterval(() => {
    if (state.screen !== 'workspace' || state.paused || state.calibrating || state.mode === 'off') return;
    if (state.isEyeHeld) return;

    state.scanIndex = (state.scanIndex + 1) % getScanSlotCount();
    highlightActiveScanSlot();
    if (state.settings?.soundCuesEnabled) playScanTick();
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
    el.cameraLedBadge.classList.add(paused ? 'paused' : 'live');
    el.cameraLedText.textContent = paused ? 'CAMERA LIVE · PAUSED' : 'CAMERA LIVE (LOCAL RAM)';
  } else if (mode === 'mock') {
    el.cameraLedBadge.classList.add(paused ? 'paused' : 'mock');
    el.cameraLedText.textContent = paused ? 'MOCK · PAUSED' : 'MOCK MODE (NO CAMERA)';
  } else if (mode === 'replay') {
    el.cameraLedBadge.classList.add(paused ? 'paused' : 'replay');
    el.cameraLedText.textContent = paused ? 'REPLAY · PAUSED' : 'REPLAY MODE';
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
    el.mockButtons.classList.remove('hidden');
    el.replayProgressWrap.classList.add('hidden');
  } else if (mode === 'replay') {
    el.simBar.classList.remove('hidden');
    el.simModeBadge.textContent = 'REPLAY MODE';
    el.mockButtons.classList.add('hidden');
    el.replayProgressWrap.classList.remove('hidden');
  } else {
    el.simBar.classList.add('hidden');
  }
}

async function speakPhrase(text, emoji = '💬', tone = 'calm', trigger = 'long_blink', sourceLabel = 'AUTO EXPRESSION') {
  if (!text) return;
  const profile = TONE_PROFILES[tone] || TONE_PROFILES.calm;
  state.lastSpoken = { text, emoji, tone: profile.id, sourceLabel };

  el.listenerText.textContent = `${emoji} ${text}`;
  el.speakAgainBtn.disabled = false;
  updateToneBadge(profile.id, sourceLabel);

  speech.speak(text, { voiceName: el.voiceSelect.value, tone: profile.id });

  const res = await window.auraVoice.recordEvent({
    type: 'phrase_spoken',
    text,
    emoji,
    tone: profile.id,
    toneSource: sourceLabel,
    boardId: state.activeBoardId,
    trigger,
    mode: state.mode,
    paceMode: state.paceMode,
    effectiveScanMs: state.effectiveScanMs,
    effectiveSelectMs: state.effectiveSelectMs,
  });
  if (res?.ok) {
    state.recentPhrases = res.recentPhrases;
    renderRecentPhrases();
    updateStorageStats(res.storageStats);
  }
}

async function activateTile(tile, trigger = 'long_blink', toneMeta = { tone: 'calm', sourceLabel: 'AUTO EXPRESSION' }) {
  const tileEl = el.phraseGrid.querySelector(`.tile[data-index="${state.scanIndex}"]`);
  if (tileEl) {
    tileEl.classList.remove('just-selected');
    void tileEl.offsetWidth;
    tileEl.classList.add('just-selected');
  }

  if (tile.action === 'alert') {
    playHelpBell();
    setTimeout(() => {
      void speakPhrase(tile.speakText, tile.emoji, toneMeta.tone, trigger, toneMeta.sourceLabel);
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
      showToast('↩️ Returned to Essentials board (Undo logged for Comfort Pace).');
    } else {
      el.listenerText.textContent = '↩️ Last selection undone';
      showToast('↩️ Undo logged — Comfort Pace adjusted.');
    }
    const res = await window.auraVoice.recordEvent({
      type: 'undo',
      boardId: state.activeBoardId,
      trigger,
      mode: state.mode,
    });
    if (res?.storageStats) updateStorageStats(res.storageStats);
    if (res?.comfortPace) applyComfortPaceSnapshot(res.comfortPace);
    return;
  }

  if (state.settings?.soundCuesEnabled) playSelectChime();
  await speakPhrase(tile.speakText, tile.emoji, toneMeta.tone, trigger, toneMeta.sourceLabel);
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
  const res = await window.auraVoice.recordEvent({ type: 'board_switched', boardId, trigger });
  if (res?.storageStats) updateStorageStats(res.storageStats);
}

async function cycleNextBoard(trigger = 'long_blink') {
  const idx = state.boards.findIndex((b) => b.id === state.activeBoardId);
  const next = state.boards[(idx + 1) % state.boards.length];
  if (state.settings?.soundCuesEnabled) playSelectChime();
  await switchBoard(next.id, trigger);
}

function applyComfortPaceSnapshot(pace) {
  if (!pace) return;
  el.comfortExplainText.textContent = pace.explanation;
  state.effectiveSelectMs = pace.minSelectMs;

  if (pace.scanIntervalMs !== state.effectiveScanMs) {
    state.effectiveScanMs = pace.scanIntervalMs;
    if (state.screen === 'workspace') {
      startScanLoop();
    }
  }
}

function enterWorkspace(mode) {
  state.screen = 'workspace';
  state.mode = mode;
  state.paused = false;
  state.calibrating = false;
  state.blinkConsentArmed = false;
  state.scanIndex = 0;
  state.effectiveScanMs = state.settings?.scanIntervalMs || 1600;
  state.effectiveSelectMs = state.settings?.detector?.minSelectMs || 600;

  el.consentScreen.classList.add('hidden');
  el.appWorkspace.classList.remove('hidden');
  el.calibrationModal.classList.add('hidden');

  bioHud.reset();
  updateCameraLed({ mode, paused: false });
  updatePauseUi();
  updatePaceModeUi();
  updateToneOverrideButtons();
  updateBioHudVisibility();
  updateSimBarForMode(mode);
  updateBaselineSummary(state.settings?.baseline);
  renderBoardTabs();
  renderPhraseGrid();
  startScanLoop();
}

async function returnToConsentScreen() {
  stopScanLoop();
  speech.stop();
  await window.auraVoice.cancelCalibration();
  await window.auraVoice.stopSession();
  state.screen = 'consent';
  state.mode = 'off';
  state.paused = false;
  state.recording = false;
  state.calibrating = false;
  state.blinkConsentArmed = false;

  el.appWorkspace.classList.add('hidden');
  el.calibrationModal.classList.add('hidden');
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

  if (mode === 'mock') {
    el.mockVitalsToggle.checked = options.metricsMode === 'all';
  }

  enterWorkspace(mode);
  if (mode === 'live') {
    showToast('Camera started locally. Click 🎯 Calibrate (60s) anytime to personalize thresholds.');
  } else if (mode === 'mock') {
    showToast('Mock Mode active — try Fatigue (Mild/High), Face tones, or 🎯 Calibrate (15s)!');
  } else if (mode === 'replay') {
    showToast(`Replaying ${res.fileName}`);
  }
}

async function startCalibrationFlow() {
  if (state.screen !== 'workspace') return;
  const durationMs = state.mode === 'mock' ? 15_000 : 60_000;
  const res = await window.auraVoice.startCalibration(durationMs);
  if (!res?.ok) return;

  state.calibrating = true;
  el.calibrationModal.classList.remove('hidden');
  updateCalibrationProgressUi(res.progress);
  highlightActiveScanSlot();
}

function updateCalibrationProgressUi(progress) {
  if (!progress) return;
  el.calPromptText.textContent = progress.prompt;
  el.calProgressFill.style.width = `${Math.round(progress.progress * 100)}%`;
  el.calStageBadge.textContent =
    progress.stage === 'closed_eye'
      ? 'Stage 2 / 2 · Closed-Eye Calibration'
      : 'Stage 1 / 2 · Natural Baseline';
  el.calRemainingText.textContent = `${progress.remainingSec}s remaining`;
}

async function togglePauseManual() {
  if (state.screen !== 'workspace' || state.calibrating) return;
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

  const earStr = typeof sig.ear === 'number' ? sig.ear.toFixed(3) : '--';
  el.earValue.textContent = earStr;
  if (state.calibrating) {
    el.calLiveEar.textContent = earStr;
  }

  if (sig.comfortPace) {
    applyComfortPaceSnapshot(sig.comfortPace);
  }

  if (state.bioHudVisible) {
    bioHud.pushSample(sig);
    updateReadinessBadges(sig.readiness, sig.liveTone);
    if (sig.blinkStats) {
      const rateStr =
        sig.blinkStats.blinkRatePerMin !== null
          ? `${sig.blinkStats.blinkRatePerMin.toFixed(1)}/min`
          : 'warming up';
      const durStr =
        sig.blinkStats.avgBlinkDurationMs !== null
          ? `${Math.round(sig.blinkStats.avgBlinkDurationMs)}ms`
          : '--';
      el.hudBlinkStatsText.textContent = `Blinks: ${rateStr} · Avg dur: ${durStr} · Undos: ${sig.blinkStats.recentUndoCount}`;
    }
  }

  if (typeof sig.replayProgress === 'number') {
    const pct = Math.round(sig.replayProgress * 100);
    el.replayProgressText.textContent = `Replay: ${pct}%`;
    el.replayBarFill.style.width = `${pct}%`;
  }

  updateHoldVisuals(sig);
});

window.auraVoice.onCalibrationUpdate((update) => {
  if (!update) return;
  updateCalibrationProgressUi(update.progress);

  if (update.completed && update.result) {
    state.calibrating = false;
    el.calibrationModal.classList.add('hidden');
    if (update.settings) state.settings = update.settings;
    if (update.storageStats) updateStorageStats(update.storageStats);
    updateBaselineSummary(update.result);
    highlightActiveScanSlot();
    if (state.settings?.soundCuesEnabled) playSelectChime();
    showToast(
      `🎯 Calibrated! Open EAR ${update.result.openEarMedian.toFixed(2)}, close thr ${update.result.closeThreshold.toFixed(3)}, blink ${update.result.baselineBlinkRatePerMin}/m`,
      4500
    );
  }
});

window.auraVoice.onDetectorEvent((ev) => {
  if (state.screen === 'consent' && state.blinkConsentArmed && ev.type === 'select') {
    if (state.settings?.soundCuesEnabled) playSelectChime();
    enterWorkspace('live');
    showToast('✅ Consent confirmed via long blink!');
    return;
  }

  if (state.screen !== 'workspace' || state.calibrating) return;

  if (ev.type === 'pause_toggle') {
    state.paused = Boolean(ev.paused);
    updatePauseUi();
    if (state.settings?.soundCuesEnabled) playPauseChime(state.paused);
    showToast(
      state.paused ? '⏸ Paused via 3-second eye hold.' : '▶ Resumed via 3-second eye hold.',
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
      if (tile) {
        const tone = ev.toneInfo?.tone || 'calm';
        const sourceLabel =
          ev.toneInfo?.source === 'manual'
            ? 'MANUAL OVERRIDE'
            : ev.toneInfo?.source === 'auto'
              ? '1S PRE-BLINK EXPRESSION'
              : 'DEFAULT CALM';
        void activateTile(tile, 'long_blink', { tone, sourceLabel });
      }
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
    el.recordBtn.textContent = state.recording ? '⏹ Stop Rec' : '⏺ Record';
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

el.paceModeBtn.addEventListener('click', async () => {
  const nextMode = state.paceMode === 'comfort' ? 'fixed' : 'comfort';
  const res = await window.auraVoice.setPaceMode(nextMode);
  if (res?.ok) {
    state.paceMode = res.mode;
    updatePaceModeUi();
    if (res.comfortPace) applyComfortPaceSnapshot(res.comfortPace);
    showToast(
      state.paceMode === 'comfort'
        ? '⚡ Comfort Pace enabled (fatigue-aware pacing).'
        : '🔒 Fixed Pace locked manually.'
    );
  }
});

el.calibrateBtn.addEventListener('click', () => void startCalibrationFlow());
el.calCancelBtn.addEventListener('click', async () => {
  await window.auraVoice.cancelCalibration();
  state.calibrating = false;
  el.calibrationModal.classList.add('hidden');
  highlightActiveScanSlot();
  showToast('Calibration skipped — using current thresholds.');
});

el.toggleHudBtn.addEventListener('click', async () => {
  state.bioHudVisible = !state.bioHudVisible;
  updateBioHudVisibility();
  await window.auraVoice.updateSettings({ bioHudVisible: state.bioHudVisible });
});

document.querySelectorAll('.tone-pill[data-tone-override]').forEach((btn) => {
  btn.addEventListener('click', async () => {
    const val = btn.dataset.toneOverride;
    const res = await window.auraVoice.setToneOverride(val);
    if (res?.ok) {
      state.toneOverride = res.toneOverride;
      updateToneOverrideButtons();
      if (val !== 'auto') {
        updateToneBadge(val, 'MANUAL OVERRIDE');
      }
      showToast(val === 'auto' ? 'Voice tone: Auto (1s pre-blink expression)' : `Voice tone locked: ${val}`);
    }
  });
});

el.pauseBtn.addEventListener('click', () => void togglePauseManual());
el.resumeNowBtn.addEventListener('click', () => void togglePauseManual());
el.stopCameraBtn.addEventListener('click', () => void returnToConsentScreen());

el.speakAgainBtn.addEventListener('click', () => {
  if (state.lastSpoken) {
    const tone = state.toneOverride !== 'auto' ? state.toneOverride : state.lastSpoken.tone;
    void speakPhrase(
      state.lastSpoken.text,
      state.lastSpoken.emoji,
      tone,
      'speak_again',
      state.toneOverride !== 'auto' ? 'MANUAL OVERRIDE' : state.lastSpoken.sourceLabel
    );
  }
});

el.handsFreeNextBoardBtn.addEventListener('click', () => void cycleNextBoard('click'));

el.scanBoardSwitchToggle.addEventListener('change', () => {
  state.includeBoardSwitchInScan = el.scanBoardSwitchToggle.checked;
  if (!state.includeBoardSwitchInScan && state.scanIndex >= 9) state.scanIndex = 0;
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
    if (res.recording) showToast('Recording numeric EAR signals only (NO video/frames).');
    else {
      showToast(`Saved ${res.count} numeric frames to data/recordings/.`);
      if (res.recordings) populateRecordingsDropdown(res.recordings);
    }
  }
});

el.deleteDataBtn.addEventListener('click', async () => {
  const confirmed = window.confirm(
    'Delete ALL locally stored AuraVoice logs, recent phrases, personal calibration baselines, numeric recordings, and settings?'
  );
  if (!confirmed) return;

  const res = await window.auraVoice.deleteAllData();
  if (res?.ok) {
    state.settings = res.settings;
    state.paceMode = res.settings.paceMode || 'comfort';
    state.toneOverride = res.settings.toneOverride || 'auto';
    state.recentPhrases = [];
    state.lastSpoken = null;
    el.listenerText.textContent = 'All local data deleted. Ready when you are.';
    el.speakAgainBtn.disabled = true;
    updateToneBadge('calm', 'RESET');
    updatePaceModeUi();
    updateToneOverrideButtons();
    updateBaselineSummary(null);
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
  const res = await window.auraVoice.updateSettings({ scanIntervalMs: ms });
  if (res?.comfortPace) applyComfortPaceSnapshot(res.comfortPace);
});

el.blinkMsSlider.addEventListener('input', async () => {
  const ms = Number(el.blinkMsSlider.value);
  el.blinkMsVal.textContent = `${(ms / 1000).toFixed(2)}s`;
  state.settings.detector.minSelectMs = ms;
  const res = await window.auraVoice.updateSettings({ detector: { minSelectMs: ms } });
  if (res?.comfortPace) applyComfortPaceSnapshot(res.comfortPace);
});

el.soundCuesToggle.addEventListener('change', async () => {
  state.settings.soundCuesEnabled = el.soundCuesToggle.checked;
  await window.auraVoice.updateSettings({ soundCuesEnabled: state.settings.soundCuesEnabled });
});

// Mock simulation controls
el.mockHoldBtn.addEventListener('pointerdown', () => void window.auraVoice.mockSetEyeClosed(true));
el.mockHoldBtn.addEventListener('pointerup', () => void window.auraVoice.mockSetEyeClosed(false));
el.mockHoldBtn.addEventListener('pointerleave', () => void window.auraVoice.mockSetEyeClosed(false));
el.mockShortBtn.addEventListener('click', () => void window.auraVoice.mockTriggerClosure(180));
el.mockLongBtn.addEventListener('click', () => void window.auraVoice.mockTriggerClosure(800));
el.mockPauseBtn.addEventListener('click', () => void window.auraVoice.mockTriggerClosure(3150));

document.querySelectorAll('.sim-fatigue').forEach((btn) => {
  btn.addEventListener('click', async () => {
    const level = btn.dataset.fatigue;
    document.querySelectorAll('.sim-fatigue').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    await window.auraVoice.mockSetFatigue(level);
    showToast(`Mock eye fatigue set to: ${level.toUpperCase()} (watch Comfort Pace adapt!)`);
  });
});

document.querySelectorAll('.sim-expr').forEach((btn) => {
  btn.addEventListener('click', async () => {
    const preset = btn.dataset.expr;
    document.querySelectorAll('.sim-expr').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    await window.auraVoice.mockSetExpression(preset);
    showToast(`Mock face expression: ${preset.toUpperCase()}`);
  });
});

el.mockVitalsToggle.addEventListener('change', async () => {
  await window.auraVoice.mockSetVitals(el.mockVitalsToggle.checked);
  showToast(
    el.mockVitalsToggle.checked
      ? 'Simulated Full Vitals ON (Breathing Wave, Pulse, HRV active)'
      : 'Simulated Full Vitals OFF (Face-Only Mode)'
  );
});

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

  if (e.code === 'Space' || (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'p')) {
    e.preventDefault();
    void togglePauseManual();
    return;
  }

  if (e.key === '1' && state.boards[0]) { void switchBoard(state.boards[0].id, 'hotkey'); return; }
  if (e.key === '2' && state.boards[1]) { void switchBoard(state.boards[1].id, 'hotkey'); return; }
  if (e.key === '3' && state.boards[2]) { void switchBoard(state.boards[2].id, 'hotkey'); return; }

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
  const scanMs = state.settings.scanIntervalMs || 1600;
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
  state.paceMode = info.settings?.paceMode || 'comfort';
  state.toneOverride = info.settings?.toneOverride || 'auto';
  state.bioHudVisible = info.settings?.bioHudVisible !== false;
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

  if (info.startInMockArg) el.agreeMockBtn.focus();

  populateRecordingsDropdown(info.recordings);
  populateVoiceSelect(speech.refreshVoices());
  syncSlidersFromSettings();
  updatePaceModeUi();
  updateToneOverrideButtons();
  updateBioHudVisibility();
  updateBaselineSummary(info.settings?.baseline);
  renderRecentPhrases();
  updateStorageStats(info.storageStats);
}

bootstrap().catch((err) => {
  showConsentError(`Bootstrap failed: ${err.message}`);
});
