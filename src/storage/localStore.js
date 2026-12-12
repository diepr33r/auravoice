import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_LONG_BLINK_CONFIG } from '../detectors/longBlink.js';

export const DEFAULT_SETTINGS = Object.freeze({
  scanIntervalMs: 1600,
  voiceName: 'Microsoft Zira',
  speechRate: 1.0,
  speechPitch: 1.0,
  metricsMode: 'face',
  paceMode: 'comfort',   // 'comfort' | 'fixed'
  toneOverride: 'auto',  // 'auto' | 'warm' | 'curious' | 'calm'
  bioHudVisible: true,
  activeBoardId: 'essentials',
  soundCuesEnabled: true,
  detector: { ...DEFAULT_LONG_BLINK_CONFIG },
  baseline: null,
});

/**
 * Local-only JSON storage for AuraVoice settings, personal F2 baselines, and event logs.
 * Privacy guarantee: NEVER stores video frames, photos, or cloud-synced personal data.
 */
export class LocalStore {
  constructor(baseDir) {
    this.baseDir = baseDir;
    this.settingsPath = path.join(baseDir, 'settings.json');
    this.eventsPath = path.join(baseDir, 'events.jsonl');
    this.recordingsDir = path.join(baseDir, 'recordings');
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

    if (fs.existsSync(this.settingsPath)) {
      totalBytes += fs.statSync(this.settingsPath).size;
    }
    if (fs.existsSync(this.eventsPath)) {
      const stat = fs.statSync(this.eventsPath);
      totalBytes += stat.size;
      const text = fs.readFileSync(this.eventsPath, 'utf8').trim();
      eventCount = text ? text.split('\n').length : 0;
    }
    if (fs.existsSync(this.recordingsDir)) {
      for (const f of fs.readdirSync(this.recordingsDir)) {
        const full = path.join(this.recordingsDir, f);
        if (fs.statSync(full).isFile()) totalBytes += fs.statSync(full).size;
      }
    }

    return {
      baseDir: this.baseDir,
      eventCount,
      totalBytes,
    };
  }

  /**
   * Permanently delete all locally saved logs, settings, calibration baselines, and numeric recordings.
   */
  deleteAllData() {
    if (fs.existsSync(this.baseDir)) {
      fs.rmSync(this.baseDir, { recursive: true, force: true });
    }
    return { deleted: true, baseDir: this.baseDir };
  }
}
