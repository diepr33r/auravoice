import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_LONG_BLINK_CONFIG } from '../detectors/longBlink.js';

export const DEFAULT_CUSTOM_BOARD_TILES = Object.freeze([
  { id: 'c1', label: 'Adjust pillow', speakText: 'Could you please adjust my pillow?', emoji: '🛏️', action: 'speak' },
  { id: 'c2', label: 'Turn lights on', speakText: 'Please turn the lights on.', emoji: '💡', action: 'speak' },
  { id: 'c3', label: 'I am cold', speakText: 'I feel cold. Could I have a blanket?', emoji: '🧣', action: 'speak' },
  { id: 'c4', label: 'Play music', speakText: 'Could you please play some music?', emoji: '🎵', action: 'speak' },
  { id: 'c5', label: 'Call family', speakText: 'Please call my family for me.', emoji: '📞', action: 'speak' },
  { id: 'c6', label: 'Need glasses', speakText: 'Could you hand me my glasses?', emoji: '👓', action: 'speak' },
  { id: 'c7', label: 'Rest now', speakText: 'I would like to rest for a while.', emoji: '😴', action: 'speak' },
  { id: 'c8', label: 'Spell', speakText: '', emoji: '🔤', action: 'spell' },
  { id: 'c9', label: 'Back / Undo', speakText: 'Undo.', emoji: '↩️', action: 'undo' },
]);

export const DEFAULT_SETTINGS = Object.freeze({
  scanIntervalMs: 1600,
  voiceName: 'Microsoft Zira',
  speechRate: 1.0,
  speechPitch: 1.0,
  metricsMode: 'face',
  paceMode: 'comfort',   // 'comfort' | 'fixed'
  toneOverride: 'auto',  // 'auto' | 'warm' | 'curious' | 'calm'
  bioHudVisible: false,  // Default Focus View: hide peripheral waveforms until toggled on
  fillLightEnabled: false,
  earSensitivity: 'auto_adaptive', // 'standard' | 'low_light' | 'auto_adaptive'
  singleSwitchEnabled: true,
  highContrast: false,
  fontSize: 'normal',    // 'normal' | 'large' | 'xlarge'
  activeBoardId: 'essentials',
  soundCuesEnabled: true,
  detector: { ...DEFAULT_LONG_BLINK_CONFIG },
  baseline: null,
  customBoardTiles: null,
});

/**
 * Local-only JSON storage for AuraVoice settings, personal F2 baselines,
 * Test Mode sessions, Caregiver custom boards, and communication event logs.
 * Privacy guarantee: NEVER stores video frames, photos, or cloud-synced personal data.
 */
export class LocalStore {
  constructor(baseDir) {
    this.baseDir = baseDir;
    this.settingsPath = path.join(baseDir, 'settings.json');
    this.eventsPath = path.join(baseDir, 'events.jsonl');
    this.testSessionsPath = path.join(baseDir, 'test-sessions.jsonl');
    this.recordingsDir = path.join(baseDir, 'recordings');
    this.exportsDir = path.join(baseDir, 'exports');
  }

  _ensureDir() {
    fs.mkdirSync(this.baseDir, { recursive: true });
  }

  loadSettings() {
    try {
      if (!fs.existsSync(this.settingsPath)) {
        return {
          ...DEFAULT_SETTINGS,
          detector: { ...DEFAULT_SETTINGS.detector },
        };
      }
      const raw = JSON.parse(fs.readFileSync(this.settingsPath, 'utf8'));
      return {
        ...DEFAULT_SETTINGS,
        ...raw,
        detector: {
          ...DEFAULT_SETTINGS.detector,
          ...(raw.detector || {}),
        },
        baseline: raw.baseline || null,
        customBoardTiles: Array.isArray(raw.customBoardTiles) ? raw.customBoardTiles : null,
      };
    } catch {
      return {
        ...DEFAULT_SETTINGS,
        detector: { ...DEFAULT_SETTINGS.detector },
      };
    }
  }

  saveSettings(patch = {}) {
    this._ensureDir();
    const current = this.loadSettings();
    const merged = {
      ...current,
      ...patch,
      detector: {
        ...current.detector,
        ...(patch.detector || {}),
      },
      baseline: patch.baseline !== undefined ? patch.baseline : current.baseline,
      customBoardTiles:
        patch.customBoardTiles !== undefined ? patch.customBoardTiles : current.customBoardTiles,
    };
    fs.writeFileSync(this.settingsPath, `${JSON.stringify(merged, null, 2)}\n`, 'utf8');
    return merged;
  }

  appendEvent(event) {
    this._ensureDir();
    const record = {
      timestampIso: new Date().toISOString(),
      ...event,
    };
    fs.appendFileSync(this.eventsPath, `${JSON.stringify(record)}\n`, 'utf8');
    return record;
  }

  saveTestSession(session) {
    this._ensureDir();
    fs.appendFileSync(this.testSessionsPath, `${JSON.stringify(session)}\n`, 'utf8');
    return session;
  }

  loadTestSessions() {
    if (!fs.existsSync(this.testSessionsPath)) return [];
    const lines = fs.readFileSync(this.testSessionsPath, 'utf8').trim().split('\n').filter(Boolean);
    const sessions = [];
    for (const line of lines) {
      try {
        sessions.push(JSON.parse(line));
      } catch {
        // Skip malformed entries
      }
    }
    return sessions;
  }

  getRecentPhrases(limit = 3) {
    if (!fs.existsSync(this.eventsPath)) return [];
    const lines = fs.readFileSync(this.eventsPath, 'utf8').trim().split('\n').filter(Boolean);
    const seen = new Set();
    const recent = [];
    for (let i = lines.length - 1; i >= 0 && recent.length < limit; i -= 1) {
      try {
        const rec = JSON.parse(lines[i]);
        if (rec.type === 'phrase_spoken' && rec.text && !seen.has(rec.text)) {
          seen.add(rec.text);
          recent.push({
            text: rec.text,
            emoji: rec.emoji || '💬',
            tone: rec.tone || 'calm',
            boardId: rec.boardId || 'essentials',
            timestampIso: rec.timestampIso,
          });
        }
      } catch {
        // Skip malformed lines.
      }
    }
    return recent;
  }

  getStats() {
    let eventCount = 0;
    let totalBytes = 0;

    const addFileSize = (p) => {
      if (fs.existsSync(p)) totalBytes += fs.statSync(p).size;
    };
    addFileSize(this.settingsPath);
    addFileSize(this.testSessionsPath);

    if (fs.existsSync(this.eventsPath)) {
      const stat = fs.statSync(this.eventsPath);
      totalBytes += stat.size;
      const text = fs.readFileSync(this.eventsPath, 'utf8').trim();
      eventCount = text ? text.split('\n').length : 0;
    }

    for (const dir of [this.recordingsDir, this.exportsDir]) {
      if (fs.existsSync(dir)) {
        for (const f of fs.readdirSync(dir)) {
          const full = path.join(dir, f);
          if (fs.statSync(full).isFile()) totalBytes += fs.statSync(full).size;
        }
      }
    }

    return {
      baseDir: this.baseDir,
      eventCount,
      testSessionCount: this.loadTestSessions().length,
      totalBytes,
    };
  }

  /**
   * Permanently delete all locally saved logs, settings, calibration baselines,
   * Test Mode sessions, CSV exports, and numeric recordings.
   */
  deleteAllData() {
    if (fs.existsSync(this.baseDir)) {
      fs.rmSync(this.baseDir, { recursive: true, force: true });
    }
    return { deleted: true, baseDir: this.baseDir };
  }
}
