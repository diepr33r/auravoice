/**
 * Speech synthesis & Web Audio feedback helper for AuraVoice renderer.
 *
 * Calibrated from Phase 0 Test B on Windows:
 *   - Prioritizes Microsoft Zira (clear English voice), allowing David / Mark override.
 *   - Widens pitch & rate separation across expressive tone presets (used in Phase 2).
 */

export const TONE_PROFILES = Object.freeze({
  neutral: { label: 'Clear', emoji: '🔊', pitch: 1.0, rate: 1.0 },
  warm:    { label: 'Warm', emoji: '😊', pitch: 1.18, rate: 1.02 },
  curious: { label: 'Curious', emoji: '❓', pitch: 1.65, rate: 1.24 },
  calm:    { label: 'Calm', emoji: '😐', pitch: 0.72, rate: 0.78 },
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
  osc.stop(start + durationSec + 0.02);
}

export function playScanTick() {
  playBeep(520, 0.045, 0.04, 'sine');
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

export function playHelpBell() {
  playBeep(880, 0.18, 0.24, 'triangle', 0);
  playBeep(1174, 0.20, 0.24, 'triangle', 0.18);
  playBeep(880, 0.18, 0.24, 'triangle', 0.38);
  playBeep(1174, 0.28, 0.24, 'triangle', 0.56);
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
    // Sort English voices first, with Microsoft Zira at the top.
    this.voices = [...list].sort((a, b) => {
      const aZira = a.name.toLowerCase().includes('zira') ? 0 : 1;
      const bZira = b.name.toLowerCase().includes('zira') ? 0 : 1;
      if (aZira !== bZira) return aZira - bZira;
      const aEn = (a.lang || '').toLowerCase().startsWith('en') ? 0 : 1;
      const bEn = (b.lang || '').toLowerCase().startsWith('en') ? 0 : 1;
      if (aEn !== bEn) return aEn - bEn;
      return a.name.localeCompare(b.name);
    });

    if (typeof this.onVoicesUpdated === 'function') {
      this.onVoicesUpdated(this.voices);
    }
    return this.voices;
  }

  setPreferredVoice(voiceName) {
    if (voiceName) this.preferredVoiceName = voiceName;
  }

  resolveVoice(voiceName) {
    const target = (voiceName || this.preferredVoiceName || '').toLowerCase();
    if (target) {
      const exact = this.voices.find((v) => v.name.toLowerCase() === target);
      if (exact) return exact;
      const partial = this.voices.find((v) => v.name.toLowerCase().includes(target));
      if (partial) return partial;
    }
    return (
      this.voices.find((v) => v.name.toLowerCase().includes('zira')) ||
      this.voices.find((v) => (v.lang || '').toLowerCase().startsWith('en')) ||
      this.voices[0] ||
      null
    );
  }

  speak(text, { voiceName = null, tone = 'neutral' } = {}) {
    if (!text || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const profile = TONE_PROFILES[tone] || TONE_PROFILES.neutral;
    window.speechSynthesis.cancel();

    const utter = new SpeechSynthesisUtterance(text);
    const voice = this.resolveVoice(voiceName);
    if (voice) {
      utter.voice = voice;
      utter.lang = voice.lang;
    }
    utter.pitch = profile.pitch;
    utter.rate = profile.rate;
    window.speechSynthesis.speak(utter);
  }

  stop() {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  }
}
