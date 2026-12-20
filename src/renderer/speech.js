/**
 * Expressive Speech Synthesis (F4) & Web Audio Feedback / F7 Help Bell.
 *
 * Calibrated from Phase 0 Test B on Windows (Microsoft Zira):
 *   - Calm    😐 : rate 0.80, pitch 0.78  (slow, grounded)
 *   - Warm    😊 : rate 1.02, pitch 1.18  (friendly, natural)
 *   - Curious ❓ : rate 1.26, pitch 1.55  (lively, upward question inflection)
 *   - Urgent  🔔 : rate 1.05, pitch 1.15  (clear urgent call for F7 Call Someone)
 */

export const TONE_PROFILES = Object.freeze({
  calm:    { id: 'calm',    label: 'Calm',    emoji: '😐', pitch: 0.78, rate: 0.80 },
  warm:    { id: 'warm',    label: 'Warm',    emoji: '😊', pitch: 1.18, rate: 1.02 },
  curious: { id: 'curious', label: 'Curious', emoji: '❓', pitch: 1.55, rate: 1.26 },
  urgent:  { id: 'urgent',  label: 'Help Call', emoji: '🔔', pitch: 1.15, rate: 1.05 },
});

let audioCtx = null;

function ensureAudioContext() {
  if (!audioCtx && typeof window !== 'undefined') {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (AudioCtx) audioCtx = new AudioCtx();
  }
  if (audioCtx && audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

function playBeep(freq, durationSec, gainPeak = 0.14, type = 'sine', delaySec = 0) {
  const ctx = ensureAudioContext();
  if (!ctx) return;
  const start = ctx.currentTime + delaySec;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, start);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(gainPeak, start + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + durationSec);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(start);
  osc.stop(start + durationSec + 0.03);
}

export function playScanTick() {
  playBeep(520, 0.045, 0.04, 'sine');
}

/**
 * Gentle, unmistakable low confirmation tick played once when deliberate eye hold
 * hits 100% (`ready_select`) so the user knows with eyes closed: "Ready — open to select".
 */
export function playReadyTick() {
  playBeep(440, 0.055, 0.09, 'sine', 0);
  playBeep(587.3, 0.065, 0.08, 'sine', 0.045);
}

export function playSelectChime() {
  playBeep(660, 0.09, 0.12, 'triangle', 0);
  playBeep(880, 0.14, 0.14, 'triangle', 0.08);
}

export function playPauseChime(isPaused) {
  if (isPaused) {
    playBeep(520, 0.14, 0.14, 'sine', 0);
    playBeep(340, 0.22, 0.14, 'sine', 0.13);
  } else {
    playBeep(390, 0.12, 0.14, 'sine', 0);
    playBeep(620, 0.18, 0.14, 'sine', 0.11);
  }
}

/**
 * F7 — Loud, unmistakable 3-burst harmonic call bell synthesized with Web Audio API
 * (zero external MP3 dependency).
 */
export function playHelpBell() {
  const bursts = [0, 0.42, 0.84];
  for (const offset of bursts) {
    // Rich bell harmonics (fundamental + fifth + high overtone)
    playBeep(880, 0.34, 0.32, 'triangle', offset);
    playBeep(1318.5, 0.30, 0.24, 'sine', offset + 0.01);
    playBeep(1760, 0.22, 0.14, 'sine', offset + 0.02);
  }
}

export function formatTextForTone(text, tone) {
  const trimmed = String(text || '').trim();
  if (!trimmed) return '';
  if (tone === 'curious' && !trimmed.endsWith('?')) {
    return `${trimmed.replace(/[.!]+$/, '')}?`;
  }
  return trimmed;
}

/**
 * Check whether a Web Speech API voice runs 100% locally on the device
 * (no text sent to cloud speech synthesis services).
 */
export function isLocalVoice(voice) {
  return Boolean(voice && voice.localService === true);
}

/**
 * Sort voices strictly preferring local on-device voices (`localService === true`),
 * then Microsoft Zira / English voices.
 */
export function sortPreferredLocalVoices(list = []) {
  return [...list].sort((a, b) => {
    const aLocal = isLocalVoice(a) ? 0 : 1;
    const bLocal = isLocalVoice(b) ? 0 : 1;
    if (aLocal !== bLocal) return aLocal - bLocal;
    const aZira = String(a.name || '').toLowerCase().includes('zira') ? 0 : 1;
    const bZira = String(b.name || '').toLowerCase().includes('zira') ? 0 : 1;
    if (aZira !== bZira) return aZira - bZira;
    const aEn = String(a.lang || '').toLowerCase().startsWith('en') ? 0 : 1;
    const bEn = String(b.lang || '').toLowerCase().startsWith('en') ? 0 : 1;
    if (aEn !== bEn) return aEn - bEn;
    return String(a.name || '').localeCompare(String(b.name || ''));
  });
}

export class SpeechController {
  constructor() {
    this.voices = [];
    this.preferredVoiceName = 'Microsoft Zira';
    this.onVoicesUpdated = null;

    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.onvoiceschanged = () => this.refreshVoices();
      this.refreshVoices();
    }
  }

  refreshVoices() {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return [];
    const list = window.speechSynthesis.getVoices() || [];
    const localOnly = list.filter((v) => isLocalVoice(v));
    // Strictly prefer local on-device voices so spoken phrases stay 100% offline.
    this.voices = sortPreferredLocalVoices(localOnly.length > 0 ? localOnly : list);

    if (typeof this.onVoicesUpdated === 'function') {
      this.onVoicesUpdated(this.voices);
    }
    return this.voices;
  }

  setPreferredVoice(voiceName) {
    if (voiceName) this.preferredVoiceName = voiceName;
  }

  resolveVoice(voiceName) {
    const localPool = this.voices.filter((v) => isLocalVoice(v));
    const pool = localPool.length > 0 ? localPool : this.voices;
    const target = (voiceName || this.preferredVoiceName || '').toLowerCase();
    if (target) {
      const exact = pool.find((v) => v.name.toLowerCase() === target);
      if (exact) return exact;
      const partial = pool.find((v) => v.name.toLowerCase().includes(target));
      if (partial) return partial;
    }
    return (
      pool.find((v) => v.name.toLowerCase().includes('zira')) ||
      pool.find((v) => (v.lang || '').toLowerCase().startsWith('en')) ||
      pool[0] ||
      null
    );
  }

  speak(text, { voiceName = null, tone = 'calm', volume = 1.0 } = {}) {
    if (!text || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    if (this.voices.length === 0) {
      this.refreshVoices();
    }
    const profile = TONE_PROFILES[tone] || TONE_PROFILES.calm;
    const spokenText = formatTextForTone(text, profile.id);
    window.speechSynthesis.cancel();

    const utter = new SpeechSynthesisUtterance(spokenText);
    const voice = this.resolveVoice(voiceName);
    if (voice) {
      utter.voice = voice;
      utter.lang = voice.lang;
    }
    utter.pitch = profile.pitch;
    utter.rate = profile.rate;
    utter.volume = Math.min(1, Math.max(0.2, volume));
    window.speechSynthesis.speak(utter);
  }

  stop() {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  }
}
