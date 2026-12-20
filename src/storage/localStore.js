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
  fillLightLevel: 'off', // 'off' | 'soft' | 'bright'
  autoFillLight: true,
  earSensitivity: 'auto_adaptive', // 'standard' | 'low_light' | 'auto_adaptive'
  singleSwitchEnabled: true,
  highContrast: false,
  fontSize: 'normal',    // 'normal' | 'large' | 'xlarge'
  activeBoardId: 'essentials',
  soundCuesEnabled: true,
  detector: { ...DEFAULT_LONG_BLINK_CONFIG, minSelectMs: 700 },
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
    this._statsCache = null;
    this._recentPhrasesCache = null;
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
      const rawLevel = ['off', 'soft', 'bright'].includes(raw.fillLightLevel)
        ? raw.fillLightLevel
        : raw.fillLightEnabled
          ? 'soft'
          : 'off';
      return {
        ...DEFAULT_SETTINGS,
        ...raw,
        fillLightLevel: rawLevel,
        fillLightEnabled: rawLevel !== 'off',
        autoFillLight: raw.autoFillLight !== false,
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
    if (patch.fillLightLevel && ['off', 'soft', 'bright'].includes(patch.fillLightLevel)) {
      merged.fillLightLevel = patch.fillLightLevel;
      merged.fillLightEnabled = patch.fillLightLevel !== 'off';
    } else if (patch.fillLightEnabled !== undefined && patch.fillLightLevel === undefined) {
      merged.fillLightLevel = patch.fillLightEnabled ? (current.fillLightLevel === 'bright' ? 'bright' : 'soft') : 'off';
    }
    const serialized = `${JSON.stringify(merged, null, 2)}\n`;
    fs.writeFileSync(this.settingsPath, serialized, 'utf8');
    if (this._statsCache) {
      this._statsCache.settingsBytes = Buffer.byteLength(serialized, 'utf8');
    }
    return merged;
  }

  appendEvent(event) {
    this._ensureDir();
    const record = {
      timestampIso: new Date().toISOString(),
      ...event,
    };
    const line = `${JSON.stringify(record)}\n`;
    fs.appendFileSync(this.eventsPath, line, 'utf8');

    if (this._statsCache) {
      this._statsCache.eventCount += 1;
      this._statsCache.eventsBytes += Buffer.byteLength(line, 'utf8');
    }
    if (this._recentPhrasesCache && record.type === 'phrase_spoken' && record.text) {
      const entry = {
        text: record.text,
        emoji: record.emoji || '💬',
        tone: record.tone || 'calm',
        boardId: record.boardId || 'essentials',
        timestampIso: record.timestampIso,
      };
      this._recentPhrasesCache = [
        entry,
        ...this._recentPhrasesCache.filter((item) => item.text !== entry.text),
      ].slice(0, 12);
    }
    return record;
  }

  saveTestSession(session) {
    this._ensureDir();
    const line = `${JSON.stringify(session)}\n`;
    fs.appendFileSync(this.testSessionsPath, line, 'utf8');
    if (this._statsCache) {
      this._statsCache.testSessionCount += 1;
      this._statsCache.testSessionsBytes += Buffer.byteLength(line, 'utf8');
    }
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
    if (this._recentPhrasesCache === null) {
      const recent = [];
      if (fs.existsSync(this.eventsPath)) {
        const lines = fs.readFileSync(this.eventsPath, 'utf8').trim().split('\n').filter(Boolean);
        const seen = new Set();
        for (let i = lines.length - 1; i >= 0 && recent.length < 12; i -= 1) {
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
      }
      this._recentPhrasesCache = recent;
    }
    return this._recentPhrasesCache.slice(0, limit);
  }

  _hydrateStatsCache() {
    let settingsBytes = 0;
    let eventsBytes = 0;
    let testSessionsBytes = 0;
    let extraBytes = 0;
    let eventCount = 0;
    let testSessionCount = 0;

    if (fs.existsSync(this.settingsPath)) {
      settingsBytes = fs.statSync(this.settingsPath).size;
    }

    if (fs.existsSync(this.eventsPath)) {
      eventsBytes = fs.statSync(this.eventsPath).size;
      const text = fs.readFileSync(this.eventsPath, 'utf8').trim();
      eventCount = text ? text.split('\n').length : 0;
    }

    if (fs.existsSync(this.testSessionsPath)) {
      testSessionsBytes = fs.statSync(this.testSessionsPath).size;
      testSessionCount = this.loadTestSessions().length;
    }

    for (const dir of [this.recordingsDir, this.exportsDir]) {
      if (fs.existsSync(dir)) {
        for (const f of fs.readdirSync(dir)) {
          const full = path.join(dir, f);
          if (fs.statSync(full).isFile()) extraBytes += fs.statSync(full).size;
        }
      }
    }

    this._statsCache = {
      eventCount,
      testSessionCount,
      settingsBytes,
      eventsBytes,
      testSessionsBytes,
      extraBytes,
    };
  }

  invalidateStatsCache() {
    this._statsCache = null;
  }

  getStats() {
    if (!this._statsCache) {
      this._hydrateStatsCache();
    }
    const c = this._statsCache;
    return {
      baseDir: this.baseDir,
      eventCount: c.eventCount,
      testSessionCount: c.testSessionCount,
      totalBytes: c.settingsBytes + c.eventsBytes + c.testSessionsBytes + c.extraBytes,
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
    this._statsCache = {
      eventCount: 0,
      testSessionCount: 0,
      settingsBytes: 0,
      eventsBytes: 0,
      testSessionsBytes: 0,
      extraBytes: 0,
    };
    this._recentPhrasesCache = [];
    return { deleted: true, baseDir: this.baseDir };
  }
}
