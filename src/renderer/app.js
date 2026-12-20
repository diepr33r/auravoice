import {
  SpeechController,
  TONE_PROFILES,
  isLocalVoice,
  playScanTick,
  playReadyTick,
  playSelectChime,
  playPauseChime,
  playHelpBell,
} from './speech.js';
import { BioHudRenderer } from './bioHud.js';
import { renderComparisonCharts } from './testCharts.js';
import {
  renderIcon,
  iconForBoard,
  iconForTone,
  iconForTile,
  iconForSpellCommand,
  CUSTOM_TILE_ICON_OPTIONS,
} from './icons.js';
import { suggestWords, applyWordSuggestion } from '../board/wordPredictor.js';
import { RowColScanner, buildSpellingRows } from '../board/rowColScanner.js';
import {
  TestSessionRunner,
  compareFixedVsComfort,
  formatConditionLabel,
} from '../testing/testSession.js';

const speech = new SpeechController();

const TILE_RING_RADIUS = 18;
const TILE_RING_CIRCUMFERENCE = 2 * Math.PI * TILE_RING_RADIUS;
const MINI_RING_RADIUS = 15;
const MINI_RING_CIRCUMFERENCE = 2 * Math.PI * MINI_RING_RADIUS;
const BLINK_CONSENT_TIMEOUT_MS = 60_000;
const DEFAULT_ARM_BTN_LABEL = 'Caregiver: Enable Camera for Blink-to-Confirm';
const DEFAULT_BLINK_CONSENT_HINT =
  'Optional 2-step flow: caregiver clicks once to arm camera so the user can confirm with a 0.70s long blink.';

const state = {
  screen: 'consent', // 'consent' | 'workspace'
  view: 'grid',      // 'grid' | 'spelling'
  mode: 'off',       // 'off' | 'live' | 'mock' | 'replay'
  paused: false,
  recording: false,
  calibrating: false,
  blinkConsentArmed: false,
  blinkConsentTimer: null,
  helpAlertActive: false,
  helpCallSpeakTimer: null,
  paceMode: 'comfort',
  toneOverride: 'auto',
  bioHudVisible: false,
  fillLightLevel: 'off', // 'off' | 'soft' | 'bright'
  autoFillTriggeredForDarkStreak: false,
  tooDarkSinceMs: null,
  noFaceSinceMs: null,
  lowLightDismissed: false,
  lastValidationCode: 'Waiting',
  effectiveScanMs: 1600,
  effectiveSelectMs: 700,
  baseBoards: [],
  defaultCustomBoardTiles: [],
  boards: [],
  activeBoardId: 'essentials',
  scanIndex: 0,
  includeBoardSwitchInScan: true,
  settings: null,
  lastSpoken: null,
  recentPhrases: [],
  testSessions: [],
  activeTestRunner: null,
  latestTelemetry: {
    metricsMode: 'face',
    scanIntervalMs: 1600,
    minSelectMs: 700,
    comfortAdjusted: false,
    blinkRatePerMin: null,
    avgBlinkDurationMs: null,
  },
  wordList: [],
  composedText: '',
  spellingScanner: new RowColScanner([], { maxColLoops: 2 }),
  scanTimer: null,
  toastTimer: null,
  isEyeHeld: false,
  holdKeyDown: false,
  readyTickPlayedThisHold: false,
  lastEarStr: '',
  lastBlinkStatsStr: '',
  lastExplainStr: '',
  lastDiagStr: '',
  badgeNodes: {},
  badgeCache: {},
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
  testModeBtn: document.getElementById('testModeBtn'),
  toggleHudBtn: document.getElementById('toggleHudBtn'),
  fillLightBtn: document.getElementById('fillLightBtn'),
  fillLightBtnLabel: document.getElementById('fillLightBtnLabel'),
  guideBtn: document.getElementById('guideBtn'),
  settingsBtn: document.getElementById('settingsBtn'),
  pauseBtn: document.getElementById('pauseBtn'),
  recordBtn: document.getElementById('recordBtn'),
  stopCameraBtn: document.getElementById('stopCameraBtn'),

  helpAlertBanner: document.getElementById('helpAlertBanner'),
  ringAgainBtn: document.getElementById('ringAgainBtn'),
  dismissHelpBtn: document.getElementById('dismissHelpBtn'),

  listenerToneBadge: document.getElementById('listenerToneBadge'),
  listenerToneEmoji: document.getElementById('listenerToneEmoji'),
  listenerToneLabel: document.getElementById('listenerToneLabel'),
  listenerToneSource: document.getElementById('listenerToneSource'),
  listenerText: document.getElementById('listenerText'),
  speakAgainBtn: document.getElementById('speakAgainBtn'),
  recentPhrases: document.getElementById('recentPhrases'),

  testActiveBanner: document.getElementById('testActiveBanner'),
  testTrialCounter: document.getElementById('testTrialCounter'),
  testModeMetaPill: document.getElementById('testModeMetaPill'),
  testTargetPhrase: document.getElementById('testTargetPhrase'),
  testLiveAccuracy: document.getElementById('testLiveAccuracy'),
  stopTestRunBtn: document.getElementById('stopTestRunBtn'),

  boardBar: document.getElementById('boardBar'),
  boardTabs: document.getElementById('boardTabs'),
  handsFreeNextBoardBtn: document.getElementById('handsFreeNextBoardBtn'),
  scanBoardSwitchToggle: document.getElementById('scanBoardSwitchToggle'),
  lowLightBanner: document.getElementById('lowLightBanner'),
  lowLightBannerText: document.getElementById('lowLightBannerText'),
  lowLightFillBtn: document.getElementById('lowLightFillBtn'),
  lowLightQuickTuneBtn: document.getElementById('lowLightQuickTuneBtn'),
  lowLightRecalBtn: document.getElementById('lowLightRecalBtn'),
  lowLightDismissBtn: document.getElementById('lowLightDismissBtn'),
  holdBanner: document.getElementById('holdBanner'),
  holdBannerText: document.getElementById('holdBannerText'),
  holdProgressFill: document.getElementById('holdProgressFill'),
  pausedBanner: document.getElementById('pausedBanner'),
  resumeNowBtn: document.getElementById('resumeNowBtn'),

  phraseGrid: document.getElementById('phraseGrid'),
  spellingView: document.getElementById('spellingView'),
  composedTextDisplay: document.getElementById('composedTextDisplay'),
  spellingPhasePill: document.getElementById('spellingPhasePill'),
  spellingRowsContainer: document.getElementById('spellingRowsContainer'),

  bioHudPanel: document.getElementById('bioHudPanel'),
  comfortExplainText: document.getElementById('comfortExplainText'),
  readinessBadges: document.getElementById('readinessBadges'),
  hudBlinkStatsText: document.getElementById('hudBlinkStatsText'),
  hudDiagText: document.getElementById('hudDiagText'),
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

  quickPaceSummary: document.getElementById('quickPaceSummary'),
  storageStatsText: document.getElementById('storageStatsText'),

  calibrationModal: document.getElementById('calibrationModal'),
  calModalTitle: document.getElementById('calModalTitle'),
  calPromptText: document.getElementById('calPromptText'),
  calProgressFill: document.getElementById('calProgressFill'),
  calStageBadge: document.getElementById('calStageBadge'),
  calRemainingText: document.getElementById('calRemainingText'),
  calLiveEar: document.getElementById('calLiveEar'),
  calCancelBtn: document.getElementById('calCancelBtn'),

  testModeModal: document.getElementById('testModeModal'),
  closeTestModalBtn: document.getElementById('closeTestModalBtn'),
  testSetupMode: document.getElementById('testSetupMode'),
  testSetupTrials: document.getElementById('testSetupTrials'),
  testSetupCondition: document.getElementById('testSetupCondition'),
  startTestRunBtn: document.getElementById('startTestRunBtn'),
  abSummaryHeadline: document.getElementById('abSummaryHeadline'),
  kpiErrorRate: document.getElementById('kpiErrorRate'),
  kpiTimeToSpeak: document.getElementById('kpiTimeToSpeak'),
  kpiTotalUndos: document.getElementById('kpiTotalUndos'),
  kpiPaceAdjRate: document.getElementById('kpiPaceAdjRate'),
  modalStopRecBtn: document.getElementById('modalStopRecBtn'),
  exportCsvBtn: document.getElementById('exportCsvBtn'),
  chartErrorRate: document.getElementById('chartErrorRate'),
  chartAvgTime: document.getElementById('chartAvgTime'),
  chartUndos: document.getElementById('chartUndos'),
  testHistoryList: document.getElementById('testHistoryList'),

  settingsModal: document.getElementById('settingsModal'),
  closeSettingsBtn: document.getElementById('closeSettingsBtn'),
  setBlinkMsSlider: document.getElementById('setBlinkMsSlider'),
  setBlinkMsVal: document.getElementById('setBlinkMsVal'),
  setScanMsSlider: document.getElementById('setScanMsSlider'),
  setScanMsVal: document.getElementById('setScanMsVal'),
  setPauseMsSlider: document.getElementById('setPauseMsSlider'),
  setPauseMsVal: document.getElementById('setPauseMsVal'),
  voiceSelect: document.getElementById('voiceSelect'),
  voiceLocalityNote: document.getElementById('voiceLocalityNote'),
  setPaceModeSelect: document.getElementById('setPaceModeSelect'),
  setMetricsModeSelect: document.getElementById('setMetricsModeSelect'),
  setSensitivitySelect: document.getElementById('setSensitivitySelect'),
  setHighContrastToggle: document.getElementById('setHighContrastToggle'),
  setFillLightLevelSelect: document.getElementById('setFillLightLevelSelect'),
  setAutoFillLightToggle: document.getElementById('setAutoFillLightToggle'),
  setSingleSwitchToggle: document.getElementById('setSingleSwitchToggle'),
  setFontSizeSelect: document.getElementById('setFontSizeSelect'),
  soundCuesToggle: document.getElementById('soundCuesToggle'),
  settingsQuickTuneBtn: document.getElementById('settingsQuickTuneBtn'),
  settingsRecalibrateBtn: document.getElementById('settingsRecalibrateBtn'),
  settingsDiagText: document.getElementById('settingsDiagText'),
  deleteDataBtn: document.getElementById('deleteDataBtn'),
  customBoardRows: document.getElementById('customBoardRows'),
  resetCustomBoardBtn: document.getElementById('resetCustomBoardBtn'),
  saveCustomBoardBtn: document.getElementById('saveCustomBoardBtn'),

  guideModal: document.getElementById('guideModal'),
  closeGuideBtn: document.getElementById('closeGuideBtn'),
  guideOpenHudBtn: document.getElementById('guideOpenHudBtn'),
  guideDoneBtn: document.getElementById('guideDoneBtn'),

  toast: document.getElementById('toast'),
};

const bioHud = new BioHudRenderer(el.earCanvas, el.breathingCanvas);

const SPELL_COMMAND_LABELS = Object.freeze({
  speak: 'Speak',
  space: 'Space',
  delete: 'Delete',
  clear: 'Clear',
  back: 'Back to board',
});

function clamp01(value) {
  return Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
}

function formatBaseSelectSec() {
  const ms = state.settings?.detector?.minSelectMs || 700;
  return `${(ms / 1000).toFixed(2)}s`;
}

function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function formatReadinessStatus(status) {
  if (status === 'FACE_ONLY_MODE') return 'Face-only';
  if (status === 'NO_FACE') return 'No face';
  if (status === 'STALE') return 'Stale';
  if (status === 'WARMING_UP') return 'Warming up';
  if (status === 'READY') return 'Ready';
  return 'Waiting';
}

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

function clearBlinkConsentTimer() {
  if (state.blinkConsentTimer) {
    clearTimeout(state.blinkConsentTimer);
    state.blinkConsentTimer = null;
  }
}

function resetArmBlinkConsentUi(hintText = DEFAULT_BLINK_CONSENT_HINT) {
  clearBlinkConsentTimer();
  state.blinkConsentArmed = false;
  if (el.armBlinkConsentBtn) {
    el.armBlinkConsentBtn.textContent = DEFAULT_ARM_BTN_LABEL;
    el.armBlinkConsentBtn.classList.remove('btn-danger');
    el.armBlinkConsentBtn.classList.add('btn-outline');
  }
  if (el.blinkConsentHint && hintText !== null) {
    el.blinkConsentHint.textContent = hintText;
  }
}

async function disarmBlinkConsent(reasonMsg = 'Caregiver Arm canceled — camera turned off.') {
  resetArmBlinkConsentUi();
  await window.auraVoice.stopSession();
  if (reasonMsg) {
    el.blinkConsentHint.textContent = reasonMsg;
    showToast(reasonMsg, 3500);
  }
}

function getMockSelectDurationMs() {
  const baseMs = state.effectiveSelectMs || state.settings?.detector?.minSelectMs || 700;
  return Math.max(850, Math.round(baseMs + 150));
}

function getMockPauseDurationMs() {
  const pauseMs = state.settings?.detector?.pauseHoldMs || 3000;
  return Math.round(pauseMs + 250);
}

function rebuildBoardsList() {
  const customTiles =
    Array.isArray(state.settings?.customBoardTiles) && state.settings.customBoardTiles.length === 9
      ? state.settings.customBoardTiles
      : state.defaultCustomBoardTiles;

  state.boards = [
    ...state.baseBoards,
    {
      id: 'custom',
      name: 'Custom',
      emoji: '⭐',
      description: 'Caregiver customizable 3x3 board',
      tiles: customTiles.map((t) => ({ ...t })),
    },
  ];
}

function getActiveBoard() {
  return state.boards.find((b) => b.id === state.activeBoardId) || state.boards[0];
}

function getScanSlotCount() {
  if (state.activeTestRunner) return 9; // Keep scan focused strictly on the 9 tiles during Test Mode
  return state.includeBoardSwitchInScan ? 10 : 9;
}

function applyAccessibilityTheme() {
  const highContrast = Boolean(state.settings?.highContrast);
  const fontSize = state.settings?.fontSize || 'normal';
  const level = ['off', 'soft', 'bright'].includes(state.fillLightLevel) ? state.fillLightLevel : 'off';
  const fillOn = level !== 'off';
  document.body.classList.toggle('theme-high-contrast', highContrast);
  document.body.classList.toggle('font-large', fontSize === 'large');
  document.body.classList.toggle('font-xlarge', fontSize === 'xlarge');
  document.body.classList.toggle('fill-light-on', fillOn);
  document.body.classList.toggle('fill-light-soft', level === 'soft');
  document.body.classList.toggle('fill-light-bright', level === 'bright');
  if (el.fillLightBtn) {
    el.fillLightBtn.classList.toggle('active-toggle', level === 'soft');
    el.fillLightBtn.classList.toggle('fill-bright', level === 'bright');
    el.fillLightBtn.setAttribute('aria-pressed', String(fillOn));
  }
  if (el.fillLightBtnLabel) {
    el.fillLightBtnLabel.textContent =
      level === 'bright' ? 'Fill: Bright' : level === 'soft' ? 'Fill: Soft' : 'Fill Light';
  }
  if (el.setFillLightLevelSelect) {
    el.setFillLightLevelSelect.value = level;
  }
  if (level === 'bright' && el.lowLightBanner && !state.autoFillTriggeredForDarkStreak) {
    el.lowLightBanner.classList.add('hidden');
  }
}

function updateStorageStats(stats) {
  if (!stats) return;
  const kb = (stats.totalBytes / 1024).toFixed(1);
  el.storageStatsText.textContent =
    `Local log: ${stats.eventCount} events · ${stats.testSessionCount ?? state.testSessions.length} test run(s) (${kb} KB) · 0 video frames · Telemetry off`;
}

function updateBaselineSummary(baseline) {
  if (!baseline) {
    el.hudBaselineText.textContent = 'Baseline: Phase 0 default (0.110 / 0.140)';
    return;
  }
  el.hudBaselineText.textContent =
    `Baseline: open ${baseline.openEarMedian.toFixed(2)} · thr ${baseline.closeThreshold.toFixed(3)} · ${baseline.baselineBlinkRatePerMin}/m (${baseline.baselineBlinkDurationMs}ms)`;
}

function updateToneBadge(toneId, sourceLabel = 'Auto expression') {
  const profile = TONE_PROFILES[toneId] || TONE_PROFILES.calm;
  el.listenerToneBadge.className = `listener-tone-badge tone-${profile.id}`;
  el.listenerToneEmoji.innerHTML = renderIcon(iconForTone(profile.id), { size: 22, stroke: 1.6 });
  el.listenerToneLabel.textContent = profile.label;
  el.listenerToneSource.textContent = sourceLabel;
}

function updatePaceModeUi() {
  const isFixed = state.paceMode === 'fixed';
  el.paceModeBtn.classList.toggle('fixed-mode', isFixed);
  el.paceModeBtn.setAttribute('aria-pressed', String(!isFixed));
  el.paceModeBtn.innerHTML = isFixed
    ? `${renderIcon('lock', { size: 15 })}<span>Fixed Pace</span>`
    : `${renderIcon('activity', { size: 15 })}<span>Comfort Pace</span>`;
  el.setPaceModeSelect.value = state.paceMode;
}

function updateToneOverrideButtons() {
  document.querySelectorAll('.tone-pill[data-tone-override]').forEach((btn) => {
    const active = btn.dataset.toneOverride === state.toneOverride;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', String(active));
  });
}

function updateBioHudVisibility() {
  el.bioHudPanel.classList.toggle('hidden', !state.bioHudVisible);
  el.toggleHudBtn.classList.toggle('active-toggle', state.bioHudVisible);
  el.toggleHudBtn.setAttribute('aria-pressed', String(state.bioHudVisible));
  bioHud.setVisible(state.bioHudVisible);
}

function setBadge(sigKey, status, detailText) {
  const cacheKey = `${status}|${detailText}`;
  if (state.badgeCache[sigKey] === cacheKey) return;
  state.badgeCache[sigKey] = cacheKey;

  let node = state.badgeNodes[sigKey];
  if (!node) {
    node = el.readinessBadges.querySelector(`.r-badge[data-sig="${sigKey}"]`);
    if (!node) return;
    state.badgeNodes[sigKey] = node;
  }
  const cls =
    status === 'READY'
      ? 'r-badge ready'
      : status === 'NO_FACE'
        ? 'r-badge no-face'
        : status === 'FACE_ONLY_MODE'
          ? 'r-badge face-only'
          : 'r-badge waiting';
  if (node.className !== cls) node.className = cls;
  if (node.textContent !== detailText) node.textContent = detailText;
}

function updateReadinessBadges(readiness, liveTone) {
  if (!readiness) return;
  setBadge(
    'ear',
    readiness.ear.status,
    readiness.ear.ready && typeof readiness.ear.value === 'number'
      ? `EAR: ${readiness.ear.value.toFixed(3)}`
      : `EAR: ${formatReadinessStatus(readiness.ear.status)}`
  );
  const toneLabel = liveTone?.tone ? TONE_PROFILES[liveTone.tone]?.label || liveTone.tone : 'Ready';
  setBadge(
    'expressions',
    readiness.expressions.status,
    readiness.expressions.ready ? `Expr: ${toneLabel}` : `Expr: ${formatReadinessStatus(readiness.expressions.status)}`
  );
  setBadge(
    'breathing',
    readiness.breathing.status,
    readiness.breathing.ready && typeof readiness.breathing.rate === 'number'
      ? `Breath: ${readiness.breathing.rate.toFixed(1)}`
      : `Breath: ${formatReadinessStatus(readiness.breathing.status)}`
  );
  setBadge(
    'pulse',
    readiness.pulse.status,
    readiness.pulse.ready && typeof readiness.pulse.value === 'number'
      ? `Pulse: ${Math.round(readiness.pulse.value)}`
      : `Pulse: ${formatReadinessStatus(readiness.pulse.status)}`
  );
  setBadge(
    'hrv',
    readiness.hrv.status,
    readiness.hrv.ready && typeof readiness.hrv.rmssd === 'number'
      ? `HRV: ${Math.round(readiness.hrv.rmssd)}`
      : `HRV: ${formatReadinessStatus(readiness.hrv.status)}`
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

function updateVoiceLocalityNote() {
  if (!el.voiceLocalityNote) return;
  const resolved = speech.resolveVoice(el.voiceSelect.value);
  if (resolved && isLocalVoice(resolved)) {
    el.voiceLocalityNote.textContent = 'Using 100% local OS voice — no text sent to cloud services.';
  } else if (speech.voices.length > 0) {
    el.voiceLocalityNote.textContent = 'System voice (no local OS voice detected on this machine).';
  } else {
    el.voiceLocalityNote.textContent = 'Using system default speech synthesis.';
  }
}

function populateVoiceSelect(voices) {
  const preferred = state.settings?.voiceName || 'Microsoft Zira';
  el.voiceSelect.innerHTML = '';
  if (!voices || voices.length === 0) {
    const opt = document.createElement('option');
    opt.value = '';
    opt.textContent = 'System Default';
    el.voiceSelect.appendChild(opt);
    updateVoiceLocalityNote();
    return;
  }

  let matchedValue = '';
  for (const v of voices) {
    const opt = document.createElement('option');
    opt.value = v.name;
    const locality = isLocalVoice(v) ? 'Local' : 'Remote';
    opt.textContent = `${v.name} (${v.lang} · ${locality})`;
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
  updateVoiceLocalityNote();
}

function renderRecentPhrases() {
  el.recentPhrases.innerHTML = '';
  if (!state.recentPhrases || state.recentPhrases.length === 0) {
    el.recentPhrases.innerHTML = '<span class="recent-empty">None yet</span>';
    return;
  }
  for (const item of state.recentPhrases.slice(0, 3)) {
    const btn = document.createElement('button');
    const toneId = item.tone || 'calm';
    btn.className = 'recent-chip';
    btn.innerHTML = `${renderIcon(iconForTone(toneId), { size: 13 })}<span>${escapeHtml(item.text)}</span>`;
    btn.title = 'Click to speak again';
    btn.addEventListener('click', () => {
      void speakPhrase(item.text, item.emoji, toneId, 'recent_replay', 'Recent phrase');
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
    btn.innerHTML = `${renderIcon(iconForBoard(board.id), { size: 15 })}<span>${idx + 1}. ${escapeHtml(board.name)}</span>`;
    btn.disabled = Boolean(state.activeTestRunner);
    btn.addEventListener('click', () => void switchBoard(board.id, 'click'));
    el.boardTabs.appendChild(btn);
  });

  const nextIdx = (state.boards.findIndex((b) => b.id === state.activeBoardId) + 1) % state.boards.length;
  const nextBoard = state.boards[nextIdx];
  const labelSpan = el.handsFreeNextBoardBtn.querySelector('.switch-label');
  if (labelSpan && nextBoard) {
    labelSpan.innerHTML = `${renderIcon('repeat', { size: 15 })}<span>Next: ${escapeHtml(nextBoard.name)}</span>`;
  }
}

function renderPhraseGrid() {
  const board = getActiveBoard();
  if (!board) return;
  const targetId = state.activeTestRunner?.currentTarget?.id || null;

  el.phraseGrid.innerHTML = '';
  board.tiles.forEach((tile, idx) => {
    const card = document.createElement('button');
    card.className = `tile action-${tile.action}${targetId === tile.id ? ' test-target-hint' : ''}`;
    card.dataset.index = String(idx);
    card.dataset.tileId = tile.id;
    card.innerHTML = `
      <div class="tile-ring-wrap" aria-hidden="true">
        <svg class="tile-ring" viewBox="0 0 44 44">
          <circle class="ring-track" cx="22" cy="22" r="${TILE_RING_RADIUS}"></circle>
          <circle class="ring-fill" cx="22" cy="22" r="${TILE_RING_RADIUS}"
            stroke-dasharray="${TILE_RING_CIRCUMFERENCE.toFixed(1)}"
            stroke-dashoffset="${TILE_RING_CIRCUMFERENCE.toFixed(1)}"></circle>
        </svg>
        <span class="ring-pct"></span>
      </div>
      <div class="tile-icon">${renderIcon(iconForTile(tile), { size: 36, stroke: 1.75 })}</div>
      <div class="tile-label">${escapeHtml(tile.label)}</div>
    `;
    card.addEventListener('click', () => {
      state.scanIndex = idx;
      highlightActiveScanSlot();
      const tone = state.toneOverride !== 'auto' ? state.toneOverride : 'calm';
      const sourceLabel = state.toneOverride !== 'auto' ? 'Manual override' : 'Direct click (Calm)';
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

/**
 * Lightweight target highlight swap during Test Mode — toggles only the old & new
 * target tiles without wiping/rebuilding phraseGrid DOM (zero flicker, zero layout thrash).
 */
function updateTestTargetHighlight() {
  const targetId = state.activeTestRunner?.currentTarget?.id || null;
  el.phraseGrid.querySelectorAll('.tile').forEach((tileEl) => {
    tileEl.classList.toggle('test-target-hint', Boolean(targetId && tileEl.dataset.tileId === targetId));
  });
}

function highlightActiveScanSlot() {
  if (state.view === 'spelling') {
    highlightSpellingScan();
    return;
  }

  const tiles = el.phraseGrid.querySelectorAll('.tile');
  tiles.forEach((tileEl, idx) => {
    tileEl.classList.toggle('scan-active', !state.paused && !state.calibrating && state.scanIndex === idx);
    if (state.scanIndex !== idx) {
      tileEl.classList.remove('ready-select', 'charging-pause');
      resetRingOnElement(tileEl, TILE_RING_CIRCUMFERENCE);
    }
  });

  const isBoardSwitchActive =
    !state.paused && !state.calibrating && !state.activeTestRunner && state.includeBoardSwitchInScan && state.scanIndex === 9;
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

// ================= F7: CALL SOMEONE ALERT =================
function triggerHelpCallAlert(trigger = 'long_blink') {
  state.helpAlertActive = true;
  el.helpAlertBanner.classList.remove('hidden');
  el.appWorkspace.classList.add('help-alert-active');
  playHelpBell();
  if (state.helpCallSpeakTimer) {
    clearTimeout(state.helpCallSpeakTimer);
    state.helpCallSpeakTimer = null;
  }
  state.helpCallSpeakTimer = setTimeout(() => {
    state.helpCallSpeakTimer = null;
    if (!state.helpAlertActive || state.screen !== 'workspace') return;
    void speakPhrase('I need help!', '', 'urgent', trigger, 'Help call (F7)');
  }, 420);
}

function dismissHelpAlert(silent = false) {
  if (state.helpCallSpeakTimer) {
    clearTimeout(state.helpCallSpeakTimer);
    state.helpCallSpeakTimer = null;
  }
  if (!state.helpAlertActive) return;
  state.helpAlertActive = false;
  el.helpAlertBanner.classList.add('hidden');
  el.appWorkspace.classList.remove('help-alert-active');
  speech.stop();
  if (!silent) showToast('Help call dismissed');
}

// ================= F8: ROW-COLUMN SPELLING BOARD =================
function openSpellingBoard() {
  if (state.activeTestRunner) {
    showToast('Finish or end Test Mode before opening Spelling Board');
    return;
  }
  state.view = 'spelling';
  el.phraseGrid.classList.add('hidden');
  el.boardBar.classList.add('hidden');
  el.spellingView.classList.remove('hidden');
  refreshSpellingModel(true);
  showToast('Spelling Board active — row-column hands-free scanning');
}

function closeSpellingBoard() {
  state.view = 'grid';
  el.spellingView.classList.add('hidden');
  el.boardBar.classList.remove('hidden');
  el.phraseGrid.classList.remove('hidden');
  renderPhraseGrid();
}

function refreshSpellingModel(resetScanner = false) {
  const suggestions = suggestWords(state.composedText, state.wordList, 5);
  const rows = buildSpellingRows(suggestions);
  state.spellingScanner.setRows(rows);
  if (resetScanner) state.spellingScanner.reset();

  if (state.composedText) {
    el.composedTextDisplay.textContent = `${state.composedText}|`;
  } else {
    el.composedTextDisplay.innerHTML = '<span class="compose-placeholder">Start spelling...</span>';
  }

  el.spellingRowsContainer.innerHTML = '';
  rows.forEach((row, rIdx) => {
    const rowEl = document.createElement('div');
    rowEl.className = 'spell-row';
    rowEl.dataset.row = String(rIdx);
    row.forEach((cell, cIdx) => {
      const btn = document.createElement('button');
      btn.className = `spell-key type-${cell.type}`;
      btn.dataset.row = String(rIdx);
      btn.dataset.col = String(cIdx);
      if (cell.type === 'command') {
        const cleanLabel = SPELL_COMMAND_LABELS[cell.value] || cell.label;
        btn.innerHTML = `${renderIcon(iconForSpellCommand(cell.value), { size: 15 })}<span>${escapeHtml(cleanLabel)}</span>`;
      } else {
        btn.textContent = cell.label;
      }
      btn.addEventListener('click', () => {
        const tone = state.toneOverride !== 'auto' ? state.toneOverride : 'calm';
        void applySpellingCell(cell, 'click', {
          tone,
          sourceLabel: state.toneOverride !== 'auto' ? 'Manual override' : 'Spelling board',
        });
      });
      rowEl.appendChild(btn);
    });
    el.spellingRowsContainer.appendChild(rowEl);
  });

  highlightSpellingScan();
}

function highlightSpellingScan() {
  const st = state.spellingScanner.getState();
  el.spellingPhasePill.classList.toggle('col-phase', st.phase === 'col');
  el.spellingPhasePill.textContent =
    st.phase === 'col'
      ? `Column scan (Row ${st.rowIndex + 1}) — long-blink to pick key`
      : 'Row scan — long-blink to lock row';

  el.spellingRowsContainer.querySelectorAll('.spell-row').forEach((rowEl) => {
    const r = Number(rowEl.dataset.row);
    rowEl.classList.toggle('row-active', !state.paused && st.phase === 'row' && r === st.rowIndex);
    rowEl.classList.toggle('row-locked', !state.paused && st.phase === 'col' && r === st.rowIndex);
  });

  el.spellingRowsContainer.querySelectorAll('.spell-key').forEach((keyEl) => {
    const r = Number(keyEl.dataset.row);
    const c = Number(keyEl.dataset.col);
    const isColActive = !state.paused && st.phase === 'col' && r === st.rowIndex && c === st.colIndex;
    keyEl.classList.toggle('col-active', isColActive);
    if (!isColActive) keyEl.classList.remove('ready-select');
  });
}

async function applySpellingCell(cell, trigger = 'long_blink', toneMeta = { tone: 'calm', sourceLabel: 'Auto expression' }) {
  if (!cell) return;
  if (state.settings?.soundCuesEnabled) playSelectChime();

  if (cell.type === 'suggestion') {
    state.composedText = applyWordSuggestion(state.composedText, cell.value);
    refreshSpellingModel(true);
    return;
  }

  if (cell.type === 'letter') {
    const isStart = state.composedText.trim().length === 0;
    state.composedText += isStart ? cell.value.toUpperCase() : cell.value.toLowerCase();
    refreshSpellingModel(true);
    return;
  }

  // Command row
  if (cell.value === 'space') {
    if (state.composedText && !state.composedText.endsWith(' ')) state.composedText += ' ';
    refreshSpellingModel(true);
  } else if (cell.value === 'delete') {
    state.composedText = state.composedText.slice(0, -1);
    refreshSpellingModel(true);
  } else if (cell.value === 'clear') {
    state.composedText = '';
    refreshSpellingModel(true);
  } else if (cell.value === 'back') {
    closeSpellingBoard();
  } else if (cell.value === 'speak') {
    const phrase = state.composedText.trim();
    if (!phrase) {
      showToast('Type or choose a word first before speaking');
      return;
    }
    await speakPhrase(phrase, '', toneMeta.tone, trigger, toneMeta.sourceLabel);
    state.composedText = '';
    refreshSpellingModel(true);
  }
}

function syncRecordingButtonsUi() {
  el.recordBtn.classList.toggle('recording-active', state.recording);
  el.recordBtn.setAttribute('aria-pressed', String(state.recording));
  el.recordBtn.innerHTML = state.recording
    ? `${renderIcon('stop', { size: 14 })}<span>Stop recording</span>`
    : `${renderIcon('record', { size: 14 })}<span>Record signals</span>`;
  if (el.modalStopRecBtn) {
    el.modalStopRecBtn.classList.toggle('hidden', !state.recording);
  }
}

// ================= F9: SELF-SCORING TEST MODE =================
function openTestModeModal() {
  syncRecordingButtonsUi();
  el.testModeModal.classList.remove('hidden');
  refreshTestSummaryUi();
  requestAnimationFrame(() => {
    if (!el.testModeModal.classList.contains('hidden')) refreshTestSummaryUi();
  });
  el.startTestRunBtn.focus();
}

function closeTestModeModal() {
  el.testModeModal.classList.add('hidden');
  if (state.screen === 'workspace') el.testModeBtn.focus();
}

function refreshTestSummaryUi() {
  const comparison = compareFixedVsComfort(state.testSessions);
  el.abSummaryHeadline.textContent =
    `Saved sessions: ${comparison.sessionCounts.fixed} Fixed (${comparison.fixed.totalTrials} trials) · ${comparison.sessionCounts.comfort} Comfort (${comparison.comfort.totalTrials} trials)`;

  const fmtPair = (fixedText, comfortText) => {
    const f = comparison.fixed.totalTrials > 0 ? fixedText : '--';
    const c = comparison.comfort.totalTrials > 0 ? comfortText : '--';
    return `F ${f} / C ${c}`;
  };
  el.kpiErrorRate.textContent = fmtPair(`${comparison.fixed.errorRatePct}%`, `${comparison.comfort.errorRatePct}%`);
  el.kpiTimeToSpeak.textContent = fmtPair(`${comparison.fixed.avgTimeToSpeakSec}s`, `${comparison.comfort.avgTimeToSpeakSec}s`);
  el.kpiTotalUndos.textContent = fmtPair(`${comparison.fixed.totalUndos}`, `${comparison.comfort.totalUndos}`);
  el.kpiPaceAdjRate.textContent =
    comparison.comfort.totalTrials > 0
      ? `${comparison.comfort.paceAdjustmentRatePct}% (${comparison.comfort.slowdownTriggers}/${comparison.comfort.totalTrials})`
      : '--';

  renderComparisonCharts(
    {
      errorCanvas: el.chartErrorRate,
      timeCanvas: el.chartAvgTime,
      undoCanvas: el.chartUndos,
    },
    comparison
  );

  el.testHistoryList.innerHTML = '';
  if (state.testSessions.length === 0) {
    el.testHistoryList.innerHTML =
      '<div class="micro-note">No completed test runs yet. Start a 10-trial check or 25/50-trial Phase 4 ABBA block above.</div>';
    return;
  }

  for (const s of [...state.testSessions].reverse()) {
    const row = document.createElement('div');
    row.className = 'history-row';
    const dt = new Date(s.completedAtIso || s.startedAtIso).toLocaleString();
    const modeIcon = renderIcon(s.mode === 'comfort' ? 'activity' : 'lock', { size: 13 });
    const modeText = s.mode === 'comfort' ? 'Comfort' : 'Fixed';
    const condLabel = formatConditionLabel(s.condition);
    const metricsTag = s.metricsMode === 'all' ? 'Full Vitals' : 'Face-Only';
    const avgSec = ((s.summary.avgSelectionTimeMs || 0) / 1000).toFixed(2);
    const adjSuffix =
      s.mode === 'comfort' && typeof s.summary.paceAdjustmentRatePct === 'number'
        ? ` · Adj: <strong>${s.summary.paceAdjustmentRatePct}%</strong>`
        : '';
    row.innerHTML = `
      <span style="display:inline-flex;align-items:center;gap:6px;">${modeIcon}<strong>${modeText}</strong> · ${escapeHtml(condLabel)} · ${metricsTag} · ${s.summary.totalTrials} trials</span>
      <span>Err: <strong>${s.summary.errorRatePct}%</strong> · Speak: <strong>${avgSec}s</strong> · Undos: <strong>${s.summary.totalUndos}</strong>${adjSuffix}</span>
      <span class="micro-note">${escapeHtml(dt)}</span>
    `;
    el.testHistoryList.appendChild(row);
  }
}

async function startTestModeRun() {
  const mode = el.testSetupMode.value;
  const totalTrials = Number(el.testSetupTrials.value) || 10;
  const condition = el.testSetupCondition.value;

  // Prepare clean per-block state (clears prior Undos & Comfort EMA, auto-unpauses,
  // while preserving live camera, 75s vitals warmup, rolling blink window, and active recorder).
  const prepRes = await window.auraVoice.prepareTestBlock({ mode, condition });
  if (prepRes?.ok) {
    state.paceMode = prepRes.mode;
    state.paused = Boolean(prepRes.paused);
    if (prepRes.metricsMode) state.latestTelemetry.metricsMode = prepRes.metricsMode;
    updatePaceModeUi();
    updatePauseUi();
    if (prepRes.comfortPace) applyComfortPaceSnapshot(prepRes.comfortPace);
  }

  if (state.view === 'spelling') closeSpellingBoard();
  state.activeBoardId = 'essentials';
  state.scanIndex = 0;

  const essentials = state.boards.find((b) => b.id === 'essentials') || state.boards[0];
  state.activeTestRunner = new TestSessionRunner({
    mode,
    condition,
    metricsMode: state.latestTelemetry.metricsMode || state.settings?.metricsMode || 'face',
    baseScanIntervalMs: state.settings?.scanIntervalMs || 1600,
    baseMinSelectMs: state.settings?.detector?.minSelectMs || 700,
    totalTrials,
    candidateTiles: essentials.tiles,
  });

  closeTestModeModal();
  el.testActiveBanner.classList.remove('hidden');
  updateActiveTestBanner();
  renderBoardTabs();
  renderPhraseGrid();
  startScanLoop();
  showToast(`Test Mode started: ${mode === 'comfort' ? 'Comfort Pace' : 'Fixed Pace'} · ${totalTrials} trials (${formatConditionLabel(condition)})`);
}

function updateActiveTestBanner() {
  const runner = state.activeTestRunner;
  if (!runner) {
    el.testActiveBanner.classList.add('hidden');
    return;
  }
  const currentNum = Math.min(runner.totalTrials, runner.trials.length + 1);
  el.testTrialCounter.textContent = `Trial ${currentNum} / ${runner.totalTrials}`;
  el.testModeMetaPill.textContent = `${runner.mode === 'comfort' ? 'Comfort Pace' : 'Fixed Pace'} · ${formatConditionLabel(runner.condition)}`;
  const tgt = runner.currentTarget;
  el.testTargetPhrase.textContent = tgt ? tgt.label : '--';

  const doneCount = runner.trials.length;
  const okCount = runner.trials.filter((t) => t.correct).length;
  el.testLiveAccuracy.textContent =
    doneCount > 0 ? `Accuracy: ${Math.round((okCount / doneCount) * 100)}% (${okCount}/${doneCount})` : 'Accuracy: --';
}

async function endTestModeRun(savePartial = false) {
  const runner = state.activeTestRunner;
  state.activeTestRunner = null;
  el.testActiveBanner.classList.add('hidden');
  renderBoardTabs();
  renderPhraseGrid();

  if (runner && savePartial && runner.trials.length > 0) {
    const rec = runner.toSessionRecord();
    const res = await window.auraVoice.saveTestSession(rec);
    if (res?.ok) {
      state.testSessions = res.testSessions;
      updateStorageStats(res.storageStats);
    }
    openTestModeModal();
  }
}

// ================= SETTINGS & CAREGIVER CUSTOM BOARD =================
function renderCustomBoardEditor() {
  const customBoard = state.boards.find((b) => b.id === 'custom');
  const tiles = customBoard ? customBoard.tiles : state.defaultCustomBoardTiles;
  el.customBoardRows.innerHTML = '';

  tiles.forEach((tile, idx) => {
    const box = document.createElement('div');
    box.className = 'custom-tile-editor';
    const isFixedAction = tile.action === 'spell' || tile.action === 'undo';
    const currentIcon = iconForTile(tile);
    const iconOptionsHtml = isFixedAction
      ? `<option value="${escapeHtml(currentIcon)}" selected>${escapeHtml(tile.action === 'spell' ? 'Keyboard' : 'Undo')}</option>`
      : CUSTOM_TILE_ICON_OPTIONS.map(
          (opt) =>
            `<option value="${escapeHtml(opt.id)}"${opt.id === currentIcon ? ' selected' : ''}>${escapeHtml(opt.label)}</option>`
        ).join('');

    box.innerHTML = `
      <div class="custom-tile-top">
        <select class="cb-icon" data-idx="${idx}" aria-label="Tile ${idx + 1} icon" ${isFixedAction ? 'disabled' : ''}>${iconOptionsHtml}</select>
        <input class="cb-label" type="text" maxlength="32" value="${escapeHtml(tile.label || '')}" placeholder="Label" data-idx="${idx}" ${isFixedAction ? 'disabled' : ''} />
      </div>
      <input class="cb-speak" type="text" maxlength="160" value="${escapeHtml(tile.speakText || '')}" placeholder="${isFixedAction ? 'Built-in action' : 'Spoken sentence'}" data-idx="${idx}" ${isFixedAction ? 'disabled' : ''} />
    `;
    el.customBoardRows.appendChild(box);
  });
}

function openSettingsModal() {
  syncSettingsControls();
  renderCustomBoardEditor();
  el.settingsModal.classList.remove('hidden');
  el.closeSettingsBtn.focus();
}

function closeSettingsModal() {
  el.settingsModal.classList.add('hidden');
  if (state.screen === 'workspace') el.settingsBtn.focus();
}

function openGuideModal() {
  el.guideModal.classList.remove('hidden');
  el.guideDoneBtn.focus();
}

function closeGuideModal() {
  el.guideModal.classList.add('hidden');
  if (state.screen === 'workspace') el.guideBtn.focus();
}

function hasAnyModalOpen() {
  return (
    !el.settingsModal.classList.contains('hidden') ||
    !el.testModeModal.classList.contains('hidden') ||
    !el.guideModal.classList.contains('hidden')
  );
}

function syncSettingsControls() {
  if (!state.settings) return;
  const scanMs = state.settings.scanIntervalMs || 1600;
  const blinkMs = state.settings.detector?.minSelectMs || 700;
  const pauseMs = state.settings.detector?.pauseHoldMs || 3000;

  el.setScanMsSlider.value = String(scanMs);
  el.setScanMsVal.textContent = `${(scanMs / 1000).toFixed(1)}s`;
  el.setBlinkMsSlider.value = String(blinkMs);
  el.setBlinkMsVal.textContent = `${(blinkMs / 1000).toFixed(2)}s`;
  el.setPauseMsSlider.value = String(pauseMs);
  el.setPauseMsVal.textContent = `${(pauseMs / 1000).toFixed(1)}s`;
  el.setPaceModeSelect.value = state.paceMode;
  el.setMetricsModeSelect.value = state.settings.metricsMode || 'face';
  el.setSensitivitySelect.value = state.settings.earSensitivity || 'auto_adaptive';
  el.setHighContrastToggle.checked = Boolean(state.settings.highContrast);
  if (el.setFillLightLevelSelect) el.setFillLightLevelSelect.value = state.fillLightLevel || 'off';
  if (el.setAutoFillLightToggle) el.setAutoFillLightToggle.checked = state.settings.autoFillLight !== false;
  el.setSingleSwitchToggle.checked = state.settings.singleSwitchEnabled !== false;
  el.setFontSizeSelect.value = state.settings.fontSize || 'normal';
  el.soundCuesToggle.checked = Boolean(state.settings.soundCuesEnabled);
  el.quickPaceSummary.textContent = `Base scan: ${(scanMs / 1000).toFixed(1)}s · Base blink: ${(blinkMs / 1000).toFixed(2)}s`;
}

// ================= CORE SCANNING & HOLD VISUALS =================
function updateHoldVisuals(sig) {
  const isCharging = sig.closed && sig.stage !== 'idle' && sig.stage !== 'cooldown';
  const isPauseStage = sig.stage === 'charging_pause' || sig.stage === 'pause_triggered';
  const progress = isPauseStage ? sig.pauseProgress : sig.selectProgress;

  // Ready-lock audio cue: play once when deliberate hold hits 100% (ready_select)
  // so users with eyes closed hear the exact moment it is safe to reopen & select.
  if (!sig.closed || sig.stage === 'idle' || sig.stage === 'cooldown') {
    state.readyTickPlayedThisHold = false;
  } else if (
    sig.stage === 'ready_select' &&
    !state.readyTickPlayedThisHold &&
    !state.paused &&
    !state.calibrating
  ) {
    state.readyTickPlayedThisHold = true;
    if (state.settings?.soundCuesEnabled) playReadyTick();
  }

  if (!state.paused && !state.calibrating) {
    if (state.view === 'spelling') {
      const st = state.spellingScanner.getState();
      if (st.phase === 'col') {
        const keyEl = el.spellingRowsContainer.querySelector(
          `.spell-key[data-row="${st.rowIndex}"][data-col="${st.colIndex}"]`
        );
        if (keyEl) keyEl.classList.toggle('ready-select', sig.stage === 'ready_select');
      }
    } else if (state.scanIndex < 9) {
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
  el.holdProgressFill.style.transform = `scaleX(${clamp01(progress)})`;

  if (state.paused) {
    const pauseHoldMs = state.settings?.detector?.pauseHoldMs || 3000;
    const pauseSec = (pauseHoldMs / 1000).toFixed(1);
    el.holdBannerText.textContent =
      sig.stage === 'pause_triggered'
        ? 'Resuming now — you may open your eyes'
        : `Keep eyes closed to resume (${(sig.holdMs / 1000).toFixed(1)}s / ${pauseSec}s)`;
    el.holdProgressFill.style.transform = `scaleX(${clamp01(sig.holdMs / pauseHoldMs)})`;
    return;
  }

  if (sig.stage === 'charging_select') {
    const targetSec = (state.effectiveSelectMs / 1000).toFixed(2);
    el.holdBannerText.textContent = `Hold eyes closed to select (${(sig.holdMs / 1000).toFixed(2)}s / ${targetSec}s)`;
  } else if (sig.stage === 'ready_select') {
    el.holdBannerText.textContent = 'Ready — open eyes now to select highlighted item (or keep holding 3s to pause)';
  } else if (sig.stage === 'charging_pause') {
    el.holdBannerText.textContent = `Hold to pause (${(sig.holdMs / 1000).toFixed(1)}s)`;
  } else if (sig.stage === 'pause_triggered') {
    el.holdBannerText.textContent = 'Pause toggled — you may open your eyes';
  }
}

function scheduleNextScanStep() {
  stopScanLoop();
  const intervalMs = state.effectiveScanMs || state.settings?.scanIntervalMs || 1600;
  state.scanTimer = setTimeout(() => {
    state.scanTimer = null;
    if (state.screen !== 'workspace' || state.mode === 'off') return;

    if (!state.paused && !state.calibrating && !hasAnyModalOpen() && !state.isEyeHeld) {
      if (state.view === 'spelling') {
        state.spellingScanner.advance();
        highlightSpellingScan();
      } else {
        state.scanIndex = (state.scanIndex + 1) % getScanSlotCount();
        highlightActiveScanSlot();
      }
      if (state.settings?.soundCuesEnabled) playScanTick();
    }

    scheduleNextScanStep();
  }, intervalMs);
}

function startScanLoop() {
  scheduleNextScanStep();
}

function stopScanLoop() {
  if (state.scanTimer) {
    clearTimeout(state.scanTimer);
    state.scanTimer = null;
  }
}

function updateCameraLed({ mode = state.mode, paused = state.paused, error = false } = {}) {
  el.cameraLedBadge.className = 'camera-led';
  if (error) {
    el.cameraLedBadge.classList.add('error');
    el.cameraLedText.textContent = 'CAMERA ERROR';
  } else if (mode === 'live') {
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
  el.spellingView.classList.toggle('is-paused', state.paused);
  el.pauseBtn.classList.toggle('is-active', state.paused);
  el.pauseBtn.setAttribute('aria-pressed', String(state.paused));
  el.pauseBtn.innerHTML = state.paused
    ? `${renderIcon('play', { size: 15 })}<span>Resume</span><kbd>Space</kbd>`
    : `${renderIcon('pause', { size: 15 })}<span>Pause</span><kbd>Space</kbd>`;
  updateCameraLed();
  highlightActiveScanSlot();
}

function updateSimBarForMode(mode) {
  if (mode === 'mock') {
    el.simBar.classList.remove('hidden');
    el.simModeBadge.textContent = 'Mock mode';
    el.mockButtons.classList.remove('hidden');
    el.replayProgressWrap.classList.add('hidden');
  } else if (mode === 'replay') {
    el.simBar.classList.remove('hidden');
    el.simModeBadge.textContent = 'Replay mode';
    el.mockButtons.classList.add('hidden');
    el.replayProgressWrap.classList.remove('hidden');
  } else {
    el.simBar.classList.add('hidden');
  }
}

async function speakPhrase(text, emoji = '', tone = 'calm', trigger = 'long_blink', sourceLabel = 'Auto expression') {
  if (!text) return;
  const profile = TONE_PROFILES[tone] || TONE_PROFILES.calm;
  state.lastSpoken = { text, emoji, tone: profile.id, sourceLabel };

  el.listenerText.textContent = text;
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

async function activateTile(tile, trigger = 'long_blink', toneMeta = { tone: 'calm', sourceLabel: 'Auto expression' }) {
  const tileEl = el.phraseGrid.querySelector(`.tile[data-index="${state.scanIndex}"]`);
  if (tileEl) {
    tileEl.classList.remove('just-selected');
    clearTimeout(tileEl._justSelectedTimer);
    requestAnimationFrame(() => {
      tileEl.classList.add('just-selected');
      tileEl._justSelectedTimer = setTimeout(() => {
        tileEl.classList.remove('just-selected');
      }, 550);
    });
  }

  // Handle F9 active Test Mode scoring first
  if (state.activeTestRunner) {
    if (tile.action === 'undo') {
      const targetSlot = state.activeTestRunner.recordUndo(Date.now());
      if (state.settings?.soundCuesEnabled) playSelectChime();
      const res = await window.auraVoice.recordEvent({ type: 'undo', boardId: state.activeBoardId, trigger, mode: state.mode });
      if (res?.comfortPace) applyComfortPaceSnapshot(res.comfortPace);
      showToast(
        targetSlot === 'previous'
          ? 'Undo attributed to previous error trial'
          : 'Undo counted for current test trial'
      );
      return;
    }
    if (tile.action === 'spell') {
      showToast('Spell tile disabled during Test Mode');
      return;
    }

    const outcome = state.activeTestRunner.recordSelection(tile, state.latestTelemetry);
    if (outcome.recorded) {
      if (state.settings?.soundCuesEnabled) playSelectChime();
      showToast(
        outcome.trial.correct
          ? `Correct (${outcome.trial.selectionTimeMs}ms)`
          : `Selected "${tile.label}" (target was "${outcome.trial.targetPhrase}")`,
        1800
      );

      if (outcome.completed && outcome.session) {
        const saveRes = await window.auraVoice.saveTestSession(outcome.session);
        if (saveRes?.ok) {
          state.testSessions = saveRes.testSessions;
          updateStorageStats(saveRes.storageStats);
        }
        state.activeTestRunner = null;
        el.testActiveBanner.classList.add('hidden');
        renderBoardTabs();
        renderPhraseGrid();
        openTestModeModal();
        showToast('Test Mode run complete — view comparison charts or export CSV', 4000);
        return;
      }

      updateActiveTestBanner();
      updateTestTargetHighlight();
      return;
    }
  }

  // Standard Communication Mode
  if (tile.action === 'alert') {
    triggerHelpCallAlert(trigger);
    return;
  }

  if (tile.action === 'spell') {
    if (state.settings?.soundCuesEnabled) playSelectChime();
    openSpellingBoard();
    return;
  }

  if (tile.action === 'undo') {
    if (state.settings?.soundCuesEnabled) playSelectChime();
    speech.stop();
    const undoBoardId = state.activeBoardId;
    const res = await window.auraVoice.recordEvent({
      type: 'undo',
      boardId: undoBoardId,
      trigger,
      mode: state.mode,
    });
    if (res?.storageStats) updateStorageStats(res.storageStats);
    if (res?.comfortPace) applyComfortPaceSnapshot(res.comfortPace);
    if (undoBoardId !== 'essentials') {
      await switchBoard('essentials', 'undo_back');
      showToast('Returned to Essentials board (Undo logged)');
    } else {
      el.listenerText.textContent = 'Last selection undone';
      showToast('Undo logged — Comfort Pace updated');
    }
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
  showToast(`Switched board: ${board.name}`);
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
  if (pace.explanation !== state.lastExplainStr) {
    state.lastExplainStr = pace.explanation;
    el.comfortExplainText.textContent = pace.explanation;
  }
  state.effectiveSelectMs = pace.minSelectMs;
  state.latestTelemetry.scanIntervalMs = pace.scanIntervalMs;
  state.latestTelemetry.minSelectMs = pace.minSelectMs;
  state.latestTelemetry.comfortAdjusted = Boolean(pace.comfortAdjusted);

  // Only update state.effectiveScanMs — chained setTimeout applies it smoothly on the
  // next scan step without cancelling or stalling the currently highlighted tile!
  state.effectiveScanMs = pace.scanIntervalMs;
}

function enterWorkspace(mode) {
  state.screen = 'workspace';
  state.view = 'grid';
  state.mode = mode;
  state.paused = false;
  state.calibrating = false;
  resetArmBlinkConsentUi();
  state.tooDarkSinceMs = null;
  state.noFaceSinceMs = null;
  state.autoFillTriggeredForDarkStreak = false;
  state.lowLightDismissed = false;
  state.lastValidationCode = 'Waiting';
  state.scanIndex = 0;
  state.effectiveScanMs = state.settings?.scanIntervalMs || 1600;
  state.effectiveSelectMs = state.settings?.detector?.minSelectMs || 700;
  if (!state.lastSpoken) {
    el.listenerText.textContent = `Hold eyes closed for ${formatBaseSelectSec()} on any highlighted tile to speak`;
  }

  el.consentScreen.classList.add('hidden');
  el.appWorkspace.classList.remove('hidden');
  el.calibrationModal.classList.add('hidden');
  el.lowLightBanner.classList.add('hidden');
  el.spellingView.classList.add('hidden');
  el.phraseGrid.classList.remove('hidden');
  el.boardBar.classList.remove('hidden');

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
  dismissHelpAlert(true);
  state.activeTestRunner = null;
  el.testActiveBanner.classList.add('hidden');
  await window.auraVoice.cancelCalibration();
  await window.auraVoice.stopSession();
  state.screen = 'consent';
  state.mode = 'off';
  state.paused = false;
  state.recording = false;
  state.calibrating = false;
  resetArmBlinkConsentUi();

  el.appWorkspace.classList.add('hidden');
  el.calibrationModal.classList.add('hidden');
  el.testModeModal.classList.add('hidden');
  el.settingsModal.classList.add('hidden');
  el.guideModal.classList.add('hidden');
  el.consentScreen.classList.remove('hidden');
  showConsentError('');
}

async function startSessionFlow(mode) {
  showConsentError('');
  if (state.blinkConsentArmed) {
    resetArmBlinkConsentUi();
  }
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

  const resolvedMetricsMode = res.metricsMode || options.metricsMode || 'face';
  if (state.settings && mode !== 'replay') state.settings.metricsMode = resolvedMetricsMode;
  state.latestTelemetry.metricsMode = resolvedMetricsMode;
  if (mode === 'mock') el.mockVitalsToggle.checked = resolvedMetricsMode === 'all';

  enterWorkspace(mode);
  if (mode === 'live') showToast(`Camera started locally — hold eyes closed ${formatBaseSelectSec()} to select`);
  else if (mode === 'mock') showToast('Mock Mode active — try Spell, Call someone, Test Mode, or Settings');
  else if (mode === 'replay') showToast(`Replaying ${res.fileName}`);
}

async function startCalibrationFlow(mode = 'full') {
  if (state.screen !== 'workspace') return;
  closeSettingsModal();
  const isQuick = mode === 'quick';
  const durationMs = isQuick ? 5000 : state.mode === 'mock' ? 15_000 : 60_000;
  const res = await window.auraVoice.startCalibration({ durationMs, mode: isQuick ? 'quick' : 'full' });
  if (!res?.ok) return;

  state.calibrating = true;
  if (el.calModalTitle) {
    el.calModalTitle.textContent = isQuick
      ? 'Quick 5-Second Lighting Tune'
      : 'Calibrating Your Natural Baseline';
  }
  el.calibrationModal.classList.remove('hidden');
  updateCalibrationProgressUi(res.progress);
  highlightActiveScanSlot();
  el.calCancelBtn.focus();
}

function updateCalibrationProgressUi(progress) {
  if (!progress) return;
  el.calPromptText.textContent = progress.prompt;
  el.calProgressFill.style.transform = `scaleX(${clamp01(progress.progress)})`;
  const isQuick = progress.mode === 'quick';
  el.calStageBadge.textContent = isQuick
    ? progress.stage === 'closed_eye'
      ? 'Quick Tune 2 / 2 · 2 firm closures'
      : 'Quick Tune 1 / 2 · Eyes open'
    : progress.stage === 'closed_eye'
      ? 'Stage 2 / 2 · Closed-eye calibration'
      : 'Stage 1 / 2 · Natural baseline';
  el.calRemainingText.textContent = `${progress.remainingSec}s remaining`;
}

async function togglePauseManual() {
  if (state.screen !== 'workspace' || state.calibrating) return;
  const nextPaused = !state.paused;
  await window.auraVoice.setPaused(nextPaused);
  state.paused = nextPaused;
  if (state.activeTestRunner) {
    if (state.paused) state.activeTestRunner.pauseTrial(Date.now());
    else state.activeTestRunner.resumeTrial(Date.now());
  }
  updatePauseUi();
  if (state.settings?.soundCuesEnabled) playPauseChime(state.paused);
  showToast(state.paused ? 'Paused scanning' : 'Resumed scanning');
}

// ================= IPC SUBSCRIPTIONS =================
window.auraVoice.onSignalState((sig) => {
  state.isEyeHeld = Boolean(sig.closed);

  if (state.screen === 'consent' && state.blinkConsentArmed) {
    el.blinkConsentHint.textContent = sig.closed
      ? `Blink-to-confirm holding: ${Math.round(sig.selectProgress * 100)}% (open eyes at 100% to agree)...`
      : `Camera armed (EAR=${sig.ear ? sig.ear.toFixed(3) : '--'}). User: hold eyes closed for ${formatBaseSelectSec()} to confirm consent.`;
    return;
  }

  if (state.screen !== 'workspace') return;

  const earStr = typeof sig.ear === 'number' ? sig.ear.toFixed(3) : '--';
  if (earStr !== state.lastEarStr) {
    state.lastEarStr = earStr;
    el.earValue.textContent = earStr;
  }
  if (state.calibrating) el.calLiveEar.textContent = earStr;

  if (sig.metricsMode) state.latestTelemetry.metricsMode = sig.metricsMode;
  if (sig.comfortPace) applyComfortPaceSnapshot(sig.comfortPace);
  if (sig.blinkStats) {
    state.latestTelemetry.blinkRatePerMin = sig.blinkStats.blinkRatePerMin;
    state.latestTelemetry.avgBlinkDurationMs = sig.blinkStats.avgBlinkDurationMs;
  }

  // Update live diagnostics line on Bio-HUD (when open) and Settings modal (when open)
  const settingsOpen = !el.settingsModal.classList.contains('hidden');
  if (state.bioHudVisible || settingsOpen) {
    const openStr = typeof sig.liveOpenEar === 'number' ? sig.liveOpenEar.toFixed(3) : '--';
    const thrStr = typeof sig.closeThreshold === 'number' ? sig.closeThreshold.toFixed(3) : '--';
    const diagStr = `Live EAR: ${earStr} · Open: ${openStr} · Close Thr: ${thrStr} · SDK Blink: ${sig.sdkBlinking ? 'ON' : 'OFF'} · Light: ${state.lastValidationCode}`;
    if (diagStr !== state.lastDiagStr) {
      state.lastDiagStr = diagStr;
      if (el.hudDiagText) el.hudDiagText.textContent = diagStr;
      if (el.settingsDiagText) el.settingsDiagText.textContent = diagStr;
    }
  }

  // Skip Bio-HUD Canvas rendering & DOM writes when hidden (Focus View CPU savings)
  if (state.bioHudVisible) {
    bioHud.pushSample(sig);
    updateReadinessBadges(sig.readiness, sig.liveTone);
    if (sig.blinkStats) {
      const rateStr =
        sig.blinkStats.blinkRatePerMin !== null
          ? `${sig.blinkStats.blinkRatePerMin.toFixed(1)}/m`
          : 'warm';
      const durStr =
        sig.blinkStats.avgBlinkDurationMs !== null
          ? `${Math.round(sig.blinkStats.avgBlinkDurationMs)}ms`
          : '--';
      const statsStr = `${rateStr} · ${durStr} · U:${sig.blinkStats.recentUndoCount}`;
      if (statsStr !== state.lastBlinkStatsStr) {
        state.lastBlinkStatsStr = statsStr;
        el.hudBlinkStatsText.textContent = statsStr;
      }
    }
  }

  if (typeof sig.replayProgress === 'number') {
    const pct = Math.round(sig.replayProgress * 100);
    el.replayProgressText.textContent = `Replay: ${pct}%`;
    el.replayBarFill.style.transform = `scaleX(${clamp01(sig.replayProgress)})`;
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
    if (update.comfortPace) applyComfortPaceSnapshot(update.comfortPace);
    updateBaselineSummary(update.result);
    highlightActiveScanSlot();
    if (state.settings?.soundCuesEnabled) playSelectChime();
    showToast(
      `Calibrated — open EAR ${update.result.openEarMedian.toFixed(2)}, close thr ${update.result.closeThreshold.toFixed(3)}`,
      4200
    );
  }
});

window.auraVoice.onDetectorEvent((ev) => {
  if (state.screen === 'consent' && state.blinkConsentArmed && ev.type === 'select') {
    if (ev.storageStats) updateStorageStats(ev.storageStats);
    resetArmBlinkConsentUi();
    if (state.settings?.soundCuesEnabled) playSelectChime();
    enterWorkspace('live');
    showToast('Consent confirmed via long blink');
    return;
  }

  if (state.screen !== 'workspace' || state.calibrating) return;

  // Always process pause_toggle BEFORE modal guard so Renderer state.paused stays 100% synced with Main.
  if (ev.type === 'pause_toggle') {
    state.paused = Boolean(ev.paused);
    if (state.activeTestRunner) {
      if (state.paused) state.activeTestRunner.pauseTrial(Date.now());
      else state.activeTestRunner.resumeTrial(Date.now());
    }
    updatePauseUi();
    if (state.settings?.soundCuesEnabled) playPauseChime(state.paused);
    showToast(
      state.paused ? 'Paused via 3-second eye hold' : 'Resumed via 3-second eye hold',
      3000
    );
    return;
  }

  if (hasAnyModalOpen()) return;

  if (ev.type === 'select' && !state.paused) {
    const tone = ev.toneInfo?.tone || 'calm';
    const sourceLabel =
      ev.toneInfo?.source === 'manual'
        ? 'Manual override'
        : ev.toneInfo?.source === 'auto'
          ? '1s pre-blink expression'
          : 'Default calm';

    if (state.view === 'spelling') {
      const outcome = state.spellingScanner.select();
      if (outcome.action === 'enter_row') {
        if (state.settings?.soundCuesEnabled) playScanTick();
        highlightSpellingScan();
        startScanLoop(); // Reset dwell timer so Column 0 gets a full scan interval after blink cooldown
      } else if (outcome.action === 'pick_cell') {
        startScanLoop();
        void applySpellingCell(outcome.cell, 'long_blink', { tone, sourceLabel });
      }
      return;
    }

    if (state.scanIndex === 9 && state.includeBoardSwitchInScan && !state.activeTestRunner) {
      void cycleNextBoard('long_blink');
    } else {
      const board = getActiveBoard();
      const tile = board?.tiles[state.scanIndex];
      if (tile) void activateTile(tile, 'long_blink', { tone, sourceLabel });
    }
  }
});

window.auraVoice.onSessionStatus((status) => {
  if (typeof status.paused === 'boolean' && status.paused !== state.paused) {
    state.paused = status.paused;
    if (state.activeTestRunner) {
      if (state.paused) state.activeTestRunner.pauseTrial(Date.now());
      else state.activeTestRunner.resumeTrial(Date.now());
    }
    updatePauseUi();
  }
  if (typeof status.recording === 'boolean') {
    state.recording = status.recording;
    syncRecordingButtonsUi();
  }
  if (status.metricsMode === 'all' || status.metricsMode === 'face') {
    state.latestTelemetry.metricsMode = status.metricsMode;
  }
  if (status.validation) {
    const v = status.validation;
    state.lastValidationCode = v.ok ? 'kOk' : v.codeName || 'Waiting';
    el.validationText.textContent = v.ok ? 'kOk · Ready' : `${v.codeName}${v.hint ? ` — ${v.hint}` : ''}`;
    if (v.codeName === 'kTooDark' && !v.ok) {
      state.noFaceSinceMs = null;
      const now = Date.now();
      if (!state.tooDarkSinceMs) state.tooDarkSinceMs = now;
      const darkDurationMs = now - state.tooDarkSinceMs;
      const autoEnabled = state.settings?.autoFillLight !== false;

      if (darkDurationMs >= 2500 && autoEnabled && state.fillLightLevel !== 'bright' && !state.autoFillTriggeredForDarkStreak) {
        state.autoFillTriggeredForDarkStreak = true;
        void setFillLightLevel('bright', false);
        if (el.lowLightBannerText) {
          el.lowLightBannerText.textContent =
            'Low light detected — Bright Fill Light enabled automatically. Still dim? Run Quick Tune (5s) or press Enter (Single-Switch).';
        }
        el.lowLightBanner.classList.remove('hidden');
      } else if (darkDurationMs >= 4500 && state.fillLightLevel === 'bright' && !state.lowLightDismissed) {
        if (el.lowLightBannerText) {
          el.lowLightBannerText.textContent =
            'Room is too dark for the webcam even with Bright Fill Light (0 lux). Auto-scan stays active — press Enter (Single-Switch) or click to select.';
        }
        el.lowLightBanner.classList.remove('hidden');
      } else if (darkDurationMs >= 2500 && !state.lowLightDismissed && state.fillLightLevel !== 'bright') {
        if (el.lowLightBannerText) {
          el.lowLightBannerText.textContent =
            'Low light detected — enable Bright Fill Light, run Quick Tune (5s), or use Single-Switch (Enter).';
        }
        el.lowLightBanner.classList.remove('hidden');
      }
    } else if (v.codeName === 'kNoFaceFound' && !v.ok) {
      const now = Date.now();
      if (!state.noFaceSinceMs) state.noFaceSinceMs = now;
      if (now - state.noFaceSinceMs >= 3500 && !state.lowLightDismissed) {
        if (el.lowLightBannerText) {
          el.lowLightBannerText.textContent =
            'No face detected — if the room is dim, enable Bright Fill Light, center your face, or press Enter (Single-Switch).';
        }
        el.lowLightBanner.classList.remove('hidden');
      }
    } else {
      state.tooDarkSinceMs = null;
      state.noFaceSinceMs = null;
      if (v.ok) {
        state.autoFillTriggeredForDarkStreak = false;
        el.lowLightBanner.classList.add('hidden');
      }
    }
  }
  if (status.statusName === 'kError' || (status.error && !status.error.retryable)) {
    updateCameraLed({ mode: 'off', paused: false, error: true });
  } else if (status.cameraActive === false && state.mode === 'live' && status.source === 'live') {
    updateCameraLed({ mode: 'off', paused: false });
  } else if (status.cameraActive === true && state.mode === 'live') {
    updateCameraLed({ mode: 'live', paused: state.paused });
  }
  if (status.error) showToast(`SDK: ${status.error.codeName} (${status.error.message})`, 4000);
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
  if (state.blinkConsentArmed) {
    await disarmBlinkConsent('Caregiver Arm canceled — camera turned off.');
    return;
  }

  const selectedMetricsMode = el.consentMetricsMode.value === 'all' ? 'all' : 'face';
  const res = await window.auraVoice.startSession({
    mode: 'live',
    metricsMode: selectedMetricsMode,
    armedConsent: true,
  });
  if (!res?.ok) {
    showConsentError(res?.error || 'Could not arm camera.');
    return;
  }
  if (res.storageStats) updateStorageStats(res.storageStats);
  if (state.settings) state.settings.metricsMode = selectedMetricsMode;
  state.latestTelemetry.metricsMode = selectedMetricsMode;
  el.setMetricsModeSelect.value = selectedMetricsMode;
  state.blinkConsentArmed = true;
  el.armBlinkConsentBtn.textContent = 'Cancel / Disarm Camera';
  el.armBlinkConsentBtn.classList.remove('btn-outline');
  el.armBlinkConsentBtn.classList.add('btn-danger');
  el.blinkConsentHint.textContent =
    `Camera armed — user can hold eyes closed for ${formatBaseSelectSec()} and reopen to confirm. Auto-off in 60s (or press Esc / Cancel).`;
  clearBlinkConsentTimer();
  state.blinkConsentTimer = setTimeout(() => {
    if (state.screen === 'consent' && state.blinkConsentArmed) {
      void disarmBlinkConsent('Caregiver Arm timed out after 60s — camera turned off.');
    }
  }, BLINK_CONSENT_TIMEOUT_MS);
});

el.paceModeBtn.addEventListener('click', async () => {
  const nextMode = state.paceMode === 'comfort' ? 'fixed' : 'comfort';
  const res = await window.auraVoice.setPaceMode(nextMode);
  if (res?.ok) {
    state.paceMode = res.mode;
    updatePaceModeUi();
    if (res.comfortPace) applyComfortPaceSnapshot(res.comfortPace);
    showToast(state.paceMode === 'comfort' ? 'Comfort Pace enabled' : 'Fixed Pace locked manually');
  }
});

el.calibrateBtn.addEventListener('click', () => void startCalibrationFlow('full'));
if (el.settingsQuickTuneBtn) el.settingsQuickTuneBtn.addEventListener('click', () => void startCalibrationFlow('quick'));
el.settingsRecalibrateBtn.addEventListener('click', () => void startCalibrationFlow('full'));
el.calCancelBtn.addEventListener('click', async () => {
  await window.auraVoice.cancelCalibration();
  state.calibrating = false;
  el.calibrationModal.classList.add('hidden');
  highlightActiveScanSlot();
  showToast('Calibration skipped — using current thresholds');
});

el.testModeBtn.addEventListener('click', openTestModeModal);
el.closeTestModalBtn.addEventListener('click', closeTestModeModal);
el.startTestRunBtn.addEventListener('click', () => void startTestModeRun());
el.stopTestRunBtn.addEventListener('click', () => {
  const runner = state.activeTestRunner;
  if (!runner) {
    void endTestModeRun(false);
    return;
  }
  if (runner.isFinished()) {
    void endTestModeRun(true);
    return;
  }
  if (runner.trials.length === 0) {
    void endTestModeRun(false);
    showToast('Test run cancelled — no trials saved');
    return;
  }
  const shouldSave = window.confirm(
    `Save partial test run (${runner.trials.length}/${runner.totalTrials} trials) to local history? Click Cancel to discard without saving.`
  );
  void endTestModeRun(shouldSave);
  if (!shouldSave) showToast('Partial test run discarded — not saved');
});
el.exportCsvBtn.addEventListener('click', async () => {
  const res = await window.auraVoice.exportTestCsv(state.testSessions);
  if (!res?.ok) {
    showToast(res?.error || 'No test data to export');
    return;
  }
  if (!res.canceled) {
    if (res.storageStats) updateStorageStats(res.storageStats);
    const label = res.fileName || 'auravoice-test.csv';
    showToast(`Exported ${res.rowCount} trial(s) to ${label}`, 4500);
  }
});

el.settingsBtn.addEventListener('click', openSettingsModal);
el.closeSettingsBtn.addEventListener('click', closeSettingsModal);

el.guideBtn.addEventListener('click', openGuideModal);
el.closeGuideBtn.addEventListener('click', closeGuideModal);
el.guideDoneBtn.addEventListener('click', closeGuideModal);
el.guideOpenHudBtn.addEventListener('click', async () => {
  state.bioHudVisible = !state.bioHudVisible;
  updateBioHudVisibility();
  if (state.bioHudVisible) bioHud.redraw();
  await window.auraVoice.updateSettings({ bioHudVisible: state.bioHudVisible });
  closeGuideModal();
});

el.toggleHudBtn.addEventListener('click', async () => {
  state.bioHudVisible = !state.bioHudVisible;
  updateBioHudVisibility();
  if (state.bioHudVisible) bioHud.redraw();
  await window.auraVoice.updateSettings({ bioHudVisible: state.bioHudVisible });
});

async function setFillLightLevel(level, announce = true) {
  const normalized = ['off', 'soft', 'bright'].includes(level) ? level : 'off';
  state.fillLightLevel = normalized;
  if (state.settings) {
    state.settings.fillLightLevel = normalized;
    state.settings.fillLightEnabled = normalized !== 'off';
  }
  applyAccessibilityTheme();
  if (state.bioHudVisible) bioHud.redraw();
  await window.auraVoice.updateSettings({ fillLightLevel: normalized, fillLightEnabled: normalized !== 'off' });
  if (announce) {
    const labels = {
      off: 'Screen Fill Light off',
      soft: 'Screen Fill Light: Soft warm rim',
      bright: 'Screen Fill Light: Bright Ring',
    };
    showToast(labels[normalized]);
  }
}

el.fillLightBtn.addEventListener('click', () => {
  const next = state.fillLightLevel === 'off' ? 'soft' : state.fillLightLevel === 'soft' ? 'bright' : 'off';
  void setFillLightLevel(next, true);
});
el.lowLightFillBtn.addEventListener('click', () => void setFillLightLevel('bright', true));
if (el.lowLightQuickTuneBtn) {
  el.lowLightQuickTuneBtn.addEventListener('click', () => {
    el.lowLightBanner.classList.add('hidden');
    void startCalibrationFlow('quick');
  });
}
el.lowLightRecalBtn.addEventListener('click', () => {
  el.lowLightBanner.classList.add('hidden');
  void startCalibrationFlow('full');
});
el.lowLightDismissBtn.addEventListener('click', () => {
  state.lowLightDismissed = true;
  el.lowLightBanner.classList.add('hidden');
});

el.ringAgainBtn.addEventListener('click', () => triggerHelpCallAlert('ring_again'));
el.dismissHelpBtn.addEventListener('click', dismissHelpAlert);

document.querySelectorAll('.tone-pill[data-tone-override]').forEach((btn) => {
  btn.addEventListener('click', async () => {
    const val = btn.dataset.toneOverride;
    const res = await window.auraVoice.setToneOverride(val);
    if (res?.ok) {
      state.toneOverride = res.toneOverride;
      updateToneOverrideButtons();
      if (val !== 'auto') updateToneBadge(val, 'Manual override');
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
      state.toneOverride !== 'auto' ? 'Manual override' : state.lastSpoken.sourceLabel
    );
  }
});

el.handsFreeNextBoardBtn.addEventListener('click', () => void cycleNextBoard('click'));

el.scanBoardSwitchToggle.addEventListener('change', () => {
  state.includeBoardSwitchInScan = el.scanBoardSwitchToggle.checked;
  if (!state.includeBoardSwitchInScan && state.scanIndex >= 9) state.scanIndex = 0;
  highlightActiveScanSlot();
});

// Settings controls
el.setBlinkMsSlider.addEventListener('input', async () => {
  const ms = Number(el.setBlinkMsSlider.value);
  el.setBlinkMsVal.textContent = `${(ms / 1000).toFixed(2)}s`;
  state.settings.detector.minSelectMs = ms;
  syncSettingsControls();
  const res = await window.auraVoice.updateSettings({ detector: { minSelectMs: ms } });
  if (res?.comfortPace) applyComfortPaceSnapshot(res.comfortPace);
});

el.setScanMsSlider.addEventListener('input', async () => {
  const ms = Number(el.setScanMsSlider.value);
  el.setScanMsVal.textContent = `${(ms / 1000).toFixed(1)}s`;
  state.settings.scanIntervalMs = ms;
  syncSettingsControls();
  const res = await window.auraVoice.updateSettings({ scanIntervalMs: ms });
  if (res?.comfortPace) applyComfortPaceSnapshot(res.comfortPace);
});

el.setPauseMsSlider.addEventListener('input', async () => {
  const ms = Number(el.setPauseMsSlider.value);
  el.setPauseMsVal.textContent = `${(ms / 1000).toFixed(1)}s`;
  state.settings.detector.pauseHoldMs = ms;
  await window.auraVoice.updateSettings({ detector: { pauseHoldMs: ms } });
});

el.voiceSelect.addEventListener('change', async () => {
  const voiceName = el.voiceSelect.value;
  speech.setPreferredVoice(voiceName);
  updateVoiceLocalityNote();
  await window.auraVoice.updateSettings({ voiceName });
  showToast(`Voice set to ${voiceName}`);
});

el.setPaceModeSelect.addEventListener('change', async () => {
  const res = await window.auraVoice.setPaceMode(el.setPaceModeSelect.value);
  if (res?.ok) {
    state.paceMode = res.mode;
    updatePaceModeUi();
    if (res.comfortPace) applyComfortPaceSnapshot(res.comfortPace);
  }
});

el.setMetricsModeSelect.addEventListener('change', async () => {
  const mode = el.setMetricsModeSelect.value;
  const res = await window.auraVoice.switchMetricsMode(mode);
  if (res?.ok) {
    state.settings.metricsMode = res.metricsMode;
    state.latestTelemetry.metricsMode = res.metricsMode;
    el.consentMetricsMode.value = res.metricsMode;
    el.mockVitalsToggle.checked = res.metricsMode === 'all';
    showToast(`Posture mode switched to: ${res.metricsMode === 'all' ? 'Full Vitals' : 'Relaxed Face-Only'}`);
  } else {
    showToast(res?.error || 'Could not switch posture mode.');
  }
});

el.setSensitivitySelect.addEventListener('change', async () => {
  const mode = el.setSensitivitySelect.value;
  state.settings.earSensitivity = mode;
  await window.auraVoice.updateSettings({ earSensitivity: mode });
  const labels = {
    standard: 'Standard (0.110 / 0.140)',
    low_light: 'Low-Light (0.125 / 0.150)',
    auto_adaptive: 'Auto-Adaptive',
  };
  showToast(`Eye-closure sensitivity: ${labels[mode] || mode}`);
});

if (el.setFillLightLevelSelect) {
  el.setFillLightLevelSelect.addEventListener('change', () => {
    void setFillLightLevel(el.setFillLightLevelSelect.value, true);
  });
}
if (el.setAutoFillLightToggle) {
  el.setAutoFillLightToggle.addEventListener('change', async () => {
    state.settings.autoFillLight = el.setAutoFillLightToggle.checked;
    await window.auraVoice.updateSettings({ autoFillLight: state.settings.autoFillLight });
    showToast(
      state.settings.autoFillLight
        ? 'Auto Fill-Light enabled for low-light rooms'
        : 'Auto Fill-Light disabled'
    );
  });
}

el.setSingleSwitchToggle.addEventListener('change', async () => {
  state.settings.singleSwitchEnabled = el.setSingleSwitchToggle.checked;
  await window.auraVoice.updateSettings({ singleSwitchEnabled: state.settings.singleSwitchEnabled });
  showToast(
    state.settings.singleSwitchEnabled
      ? 'Zero-Light Single-Switch (Enter) enabled'
      : 'Zero-Light Single-Switch (Enter) disabled'
  );
});

el.setHighContrastToggle.addEventListener('change', async () => {
  state.settings.highContrast = el.setHighContrastToggle.checked;
  applyAccessibilityTheme();
  if (state.bioHudVisible) {
    bioHud.redraw();
  }
  if (!el.testModeModal.classList.contains('hidden')) {
    refreshTestSummaryUi();
  }
  await window.auraVoice.updateSettings({ highContrast: state.settings.highContrast });
});

el.setFontSizeSelect.addEventListener('change', async () => {
  state.settings.fontSize = el.setFontSizeSelect.value;
  applyAccessibilityTheme();
  await window.auraVoice.updateSettings({ fontSize: state.settings.fontSize });
});

el.soundCuesToggle.addEventListener('change', async () => {
  state.settings.soundCuesEnabled = el.soundCuesToggle.checked;
  await window.auraVoice.updateSettings({ soundCuesEnabled: state.settings.soundCuesEnabled });
});

el.saveCustomBoardBtn.addEventListener('click', async () => {
  const baseTiles = state.defaultCustomBoardTiles.map((t) => ({ ...t }));
  const iconSelects = el.customBoardRows.querySelectorAll('select.cb-icon');
  const labelInputs = el.customBoardRows.querySelectorAll('input.cb-label');
  const speakInputs = el.customBoardRows.querySelectorAll('input.cb-speak');

  const updated = baseTiles.map((tile, idx) => {
    const isFixedAction = tile.action === 'spell' || tile.action === 'undo';
    const selectedIcon = iconSelects[idx]?.value || tile.icon || null;
    return {
      ...tile,
      icon: isFixedAction ? undefined : selectedIcon,
      label: isFixedAction ? tile.label : (labelInputs[idx]?.value.trim() || tile.label),
      speakText: isFixedAction ? tile.speakText : (speakInputs[idx]?.value.trim() || labelInputs[idx]?.value.trim() || tile.speakText),
    };
  });

  const res = await window.auraVoice.updateSettings({ customBoardTiles: updated });
  if (res?.ok) {
    state.settings = res.settings;
    rebuildBoardsList();
    renderCustomBoardEditor();
    renderBoardTabs();
    if (state.activeBoardId === 'custom') renderPhraseGrid();
    showToast('Saved Caregiver Custom Board (Custom tab)');
  }
});

el.resetCustomBoardBtn.addEventListener('click', async () => {
  const res = await window.auraVoice.updateSettings({ customBoardTiles: null });
  if (res?.ok) {
    state.settings = res.settings;
    rebuildBoardsList();
    renderCustomBoardEditor();
    if (state.activeBoardId === 'custom') renderPhraseGrid();
    showToast('Custom board reset to defaults');
  }
});

async function handleToggleRecording() {
  const res = await window.auraVoice.toggleRecording();
  if (res?.ok) {
    state.recording = Boolean(res.recording);
    syncRecordingButtonsUi();
    if (res.recording) showToast('Recording numeric EAR signals only (no video/frames)');
    else {
      showToast(`Saved ${res.count} numeric frames to data/recordings/`);
      if (res.recordings) populateRecordingsDropdown(res.recordings);
      if (res.storageStats) updateStorageStats(res.storageStats);
    }
  }
}

el.recordBtn.addEventListener('click', () => void handleToggleRecording());
el.modalStopRecBtn.addEventListener('click', () => {
  if (state.recording) void handleToggleRecording();
});

el.deleteDataBtn.addEventListener('click', async () => {
  const confirmed = window.confirm(
    'Delete ALL locally stored AuraVoice logs, recent phrases, personal baselines, Test Mode sessions, custom board edits, and CSV exports?'
  );
  if (!confirmed) return;

  const res = await window.auraVoice.deleteAllData();
  if (res?.ok) {
    state.settings = res.settings;
    state.paceMode = res.settings.paceMode || 'comfort';
    state.toneOverride = res.settings.toneOverride || 'auto';
    state.fillLightLevel = res.settings.fillLightLevel || 'off';
    state.recentPhrases = [];
    state.testSessions = [];
    state.lastSpoken = null;
    rebuildBoardsList();
    applyAccessibilityTheme();
    el.listenerText.textContent = 'All local data deleted. Ready when you are.';
    el.speakAgainBtn.disabled = true;
    updateToneBadge('calm', 'Reset');
    updatePaceModeUi();
    updateToneOverrideButtons();
    updateBaselineSummary(null);
    renderRecentPhrases();
    renderBoardTabs();
    renderPhraseGrid();
    renderCustomBoardEditor();
    syncSettingsControls();
    updateStorageStats(res.storageStats);
    populateRecordingsDropdown(res.recordings);
    showToast('All local data permanently deleted');
  }
});

// Mock simulation controls
el.mockHoldBtn.addEventListener('pointerdown', () => void window.auraVoice.mockSetEyeClosed(true));
el.mockHoldBtn.addEventListener('pointerup', () => void window.auraVoice.mockSetEyeClosed(false));
el.mockHoldBtn.addEventListener('pointerleave', () => void window.auraVoice.mockSetEyeClosed(false));
el.mockShortBtn.addEventListener('click', () => void window.auraVoice.mockTriggerClosure(180));
el.mockLongBtn.addEventListener('click', () => void window.auraVoice.mockTriggerClosure(getMockSelectDurationMs()));
el.mockPauseBtn.addEventListener('click', () => void window.auraVoice.mockTriggerClosure(getMockPauseDurationMs()));

document.querySelectorAll('.sim-fatigue').forEach((btn) => {
  btn.addEventListener('click', async () => {
    const level = btn.dataset.fatigue;
    document.querySelectorAll('.sim-fatigue').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    await window.auraVoice.mockSetFatigue(level);
    showToast(`Mock blink-timing shift set to: ${level}`);
  });
});

document.querySelectorAll('.sim-expr').forEach((btn) => {
  btn.addEventListener('click', async () => {
    const preset = btn.dataset.expr;
    document.querySelectorAll('.sim-expr').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    await window.auraVoice.mockSetExpression(preset);
    showToast(`Mock face expression: ${preset}`);
  });
});

el.mockVitalsToggle.addEventListener('change', async () => {
  const res = await window.auraVoice.mockSetVitals(el.mockVitalsToggle.checked);
  const nextMode = res?.metricsMode || (el.mockVitalsToggle.checked ? 'all' : 'face');
  if (state.settings) state.settings.metricsMode = nextMode;
  state.latestTelemetry.metricsMode = nextMode;
  el.setMetricsModeSelect.value = nextMode;
  el.consentMetricsMode.value = nextMode;
  showToast(
    nextMode === 'all'
      ? 'Simulated Full Vitals on (breathing wave, pulse, HRV active)'
      : 'Simulated Full Vitals off (Face-Only mode)'
  );
});

// Keyboard shortcuts
window.addEventListener('keydown', (e) => {
  if (e.target && ['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName)) return;

  if (e.key === 'Escape') {
    if (state.screen === 'consent' && state.blinkConsentArmed) {
      void disarmBlinkConsent('Caregiver Arm canceled — camera turned off.');
      return;
    }
    const hadModalOpen = hasAnyModalOpen();
    if (!el.settingsModal.classList.contains('hidden')) closeSettingsModal();
    if (!el.testModeModal.classList.contains('hidden')) closeTestModeModal();
    if (!el.guideModal.classList.contains('hidden')) closeGuideModal();
    if (state.helpAlertActive) dismissHelpAlert();
    if (!hadModalOpen && state.view === 'spelling') closeSpellingBoard();
    return;
  }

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

  const activeEl = document.activeElement;
  const isFocusedChromeBtn = Boolean(
    activeEl &&
    activeEl.tagName === 'BUTTON' &&
    activeEl.closest('.top-bar, #helpAlertBanner, #lowLightBanner, .board-tabs')
  );

  if (
    (e.code === 'Space' && !hasAnyModalOpen() && !isFocusedChromeBtn) ||
    (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'p')
  ) {
    e.preventDefault();
    if (e.repeat) return;
    void togglePauseManual();
    return;
  }

  // Layer 3 Zero-Light Fallback: Single-Switch (Enter) works in 0-lux rooms & with USB AAC switches
  if (
    e.key === 'Enter' &&
    state.settings?.singleSwitchEnabled !== false &&
    !state.paused &&
    !state.calibrating &&
    !hasAnyModalOpen() &&
    !isFocusedChromeBtn
  ) {
    e.preventDefault();
    if (e.repeat) return;
    const tone = state.toneOverride !== 'auto' ? state.toneOverride : 'calm';
    const sourceLabel = state.toneOverride !== 'auto' ? 'Manual override' : 'Single-switch (Enter)';

    if (state.view === 'spelling') {
      const outcome = state.spellingScanner.select();
      if (outcome.action === 'enter_row') {
        if (state.settings?.soundCuesEnabled) playScanTick();
        highlightSpellingScan();
        startScanLoop();
      } else if (outcome.action === 'pick_cell') {
        startScanLoop();
        void applySpellingCell(outcome.cell, 'single_switch', { tone, sourceLabel });
      }
      return;
    }

    if (state.scanIndex === 9 && state.includeBoardSwitchInScan && !state.activeTestRunner) {
      void cycleNextBoard('single_switch');
    } else {
      const board = getActiveBoard();
      const tile = board?.tiles[state.scanIndex];
      if (tile) void activateTile(tile, 'single_switch', { tone, sourceLabel });
    }
    return;
  }

  if (state.view === 'grid' && !state.activeTestRunner) {
    const idx = Number(e.key) - 1;
    if (idx >= 0 && idx < state.boards.length && e.key >= '1' && e.key <= '4') {
      void switchBoard(state.boards[idx].id, 'hotkey');
      return;
    }
  }

  if (state.mode === 'mock') {
    const k = e.key.toLowerCase();
    if (k === 'b' && !state.holdKeyDown) {
      state.holdKeyDown = true;
      void window.auraVoice.mockSetEyeClosed(true);
    } else if (k === 'n') {
      void window.auraVoice.mockTriggerClosure(180);
    } else if (k === 'l') {
      void window.auraVoice.mockTriggerClosure(getMockSelectDurationMs());
    } else if (k === 'p') {
      void window.auraVoice.mockTriggerClosure(getMockPauseDurationMs());
    }
  }
});

window.addEventListener('keyup', (e) => {
  if (state.mode === 'mock' && e.key.toLowerCase() === 'b' && state.holdKeyDown) {
    state.holdKeyDown = false;
    void window.auraVoice.mockSetEyeClosed(false);
  }
});

// ================= BOOTSTRAP =================
async function bootstrap() {
  speech.onVoicesUpdated = (voices) => populateVoiceSelect(voices);

  const [info, words] = await Promise.all([
    window.auraVoice.getBootstrap(),
    fetch('./assets/common-words-1000.json').then((r) => r.json()).catch(() => []),
  ]);

  state.wordList = Array.isArray(words) ? words : [];
  state.baseBoards = info.boards || [];
  state.defaultCustomBoardTiles = info.defaultCustomBoardTiles || [];
  state.settings = info.settings;
  state.activeBoardId = info.settings?.activeBoardId || 'essentials';
  state.paceMode = info.settings?.paceMode || 'comfort';
  state.toneOverride = info.settings?.toneOverride || 'auto';
  state.bioHudVisible = Boolean(info.settings?.bioHudVisible);
  state.fillLightLevel = ['off', 'soft', 'bright'].includes(info.settings?.fillLightLevel)
    ? info.settings.fillLightLevel
    : info.settings?.fillLightEnabled
      ? 'soft'
      : 'off';
  state.recentPhrases = info.recentPhrases || [];
  state.testSessions = info.testSessions || [];
  el.consentMetricsMode.value = info.settings?.metricsMode === 'all' ? 'all' : 'face';

  rebuildBoardsList();
  applyAccessibilityTheme();

  el.sdkVersionBadge.textContent = `SmartSpectra SDK v${info.sdkVersion} · Telemetry off`;
  const cameraCount = Array.isArray(info.cameras) ? info.cameras.length : 0;
  el.apiKeyStatusBadge.classList.remove('ok', 'warn');
  if (info.hasApiKey && cameraCount > 0) {
    el.apiKeyStatusBadge.textContent = `API key ready · ${cameraCount} camera(s)`;
    el.apiKeyStatusBadge.classList.add('ok');
    el.agreeLiveBtn.disabled = false;
    el.armBlinkConsentBtn.disabled = false;
  } else if (info.hasApiKey && cameraCount === 0) {
    el.apiKeyStatusBadge.textContent = 'API key ready · 0 cameras detected — use Mock or Replay';
    el.apiKeyStatusBadge.classList.add('warn');
    el.agreeLiveBtn.disabled = true;
    el.armBlinkConsentBtn.disabled = true;
  } else {
    el.apiKeyStatusBadge.textContent = 'No API key in .env — Mock/Replay ready';
    el.apiKeyStatusBadge.classList.add('warn');
    el.agreeLiveBtn.disabled = true;
    el.armBlinkConsentBtn.disabled = true;
  }

  if (info.startInMockArg) el.agreeMockBtn.focus();

  populateRecordingsDropdown(info.recordings);
  populateVoiceSelect(speech.refreshVoices());
  syncSettingsControls();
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
