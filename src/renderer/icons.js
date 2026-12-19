/**
 * Unified Lucide-style inline SVG line icon library for AuraVoice.
 *
 * Rules (per unslop):
 *   - Single coherent stroke-based icon family (stroke-width 1.5 for chrome, 1.65 for large 3x3 tiles)
 *   - Zero OS emojis anywhere in the interface
 *   - Icons inherit currentColor from their text role
 *   - Tile icons remain large, distinct, and recognizable within 0.5s for accessibility
 */

const ICON_PATHS = Object.freeze({
  // UI Chrome (16px)
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z"/><path d="m9 12 2 2 4-4"/>',
  pause: '<rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/>',
  play: '<polygon points="6 4 20 12 6 20 6 4"/>',
  stop: '<rect x="5" y="5" width="14" height="14" rx="2"/>',
  activity: '<polyline points="22 12 18 12 15 21 9 3 6 12 2 12"/>',
  target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.5"/>',
  flask: '<path d="M9 3h6"/><path d="M10 3v6.5L4.8 19a2 2 0 0 0 1.7 3h11a2 2 0 0 0 1.7-3L14 9.5V3"/><path d="M8.5 14h7"/>',
  sliders: '<line x1="4" y1="6" x2="20" y2="6"/><line x1="4" y1="12" x2="20" y2="12"/><line x1="4" y1="18" x2="20" y2="18"/><circle cx="9" cy="6" r="2"/><circle cx="15" cy="12" r="2"/><circle cx="11" cy="18" r="2"/>',
  trash: '<path d="M3 6h18"/><path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/>',
  volume: '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M19 5a10 10 0 0 1 0 14"/>',
  repeat: '<polyline points="17 2 21 6 17 10"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><polyline points="7 22 3 18 7 14"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/>',
  record: '<circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="2" fill="currentColor" stroke="none"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>',
  save: '<path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2Z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/>',
  close: '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>',
  bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
  bellRing: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/><path d="M4 2C2.8 3.7 2 5.7 2 8"/><path d="M22 8c0-2.3-.8-4.3-2-6"/>',
  home: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V20a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9.5"/>',
  message: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2Z"/>',
  monitor: '<rect x="2" y="3" width="20" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/>',
  star: '<polygon points="12 2 15.1 8.3 22 9.3 17 14.1 18.2 21 12 17.8 5.8 21 7 14.1 2 9.3 8.9 8.3 12 2"/>',
  keyboard: '<rect x="2" y="5" width="20" height="14" rx="2"/><line x1="6" y1="9" x2="6.01" y2="9"/><line x1="10" y1="9" x2="10.01" y2="9"/><line x1="14" y1="9" x2="14.01" y2="9"/><line x1="18" y1="9" x2="18.01" y2="9"/><line x1="7" y1="15" x2="17" y2="15"/>',
  undo: '<polyline points="9 14 4 9 9 4"/><path d="M20 20v-7a4 4 0 0 0-4-4H4"/>',
  backspace: '<path d="M21 5H9l-7 7 7 7h12a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2Z"/><line x1="18" y1="9" x2="12" y2="15"/><line x1="12" y1="9" x2="18" y2="15"/>',
  spaceKey: '<path d="M4 14v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/>',
  arrowLeft: '<line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/>',
  arrowRight: '<line x1="5" y1="12" x2="19" y2="12"/><polyline points="12 5 19 12 12 19"/>',

  // Accessible Large Tile & Tone Silhouettes
  checkCircle: '<circle cx="12" cy="12" r="9"/><path d="m9 12 2 2 4-4"/>',
  xCircle: '<circle cx="12" cy="12" r="9"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/>',
  clock: '<circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15.5 14"/>',
  droplet: '<path d="M12 2.7 6.3 9.4a7.5 7.5 0 1 0 11.4 0L12 2.7Z"/>',
  alertTriangle: '<path d="m10.3 3.9-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.7-3.1l-8-14a2 2 0 0 0-3.4 0Z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/>',
  heart: '<path d="M19 14c1.5-1.5 3-3.2 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.8 0-3 .5-4.5 2-1.5-1.5-2.7-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4 3 5.5l7 7Z"/>',
  smile: '<circle cx="12" cy="12" r="9"/><path d="M8 14s1.5 2 4 2 4-2 4-2"/><line x1="9" y1="9" x2="9.01" y2="9"/><line x1="15" y1="9" x2="15.01" y2="9"/>',
  helpCircle: '<circle cx="12" cy="12" r="9"/><path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3"/><line x1="12" y1="17" x2="12.01" y2="17"/>',
  calmFace: '<circle cx="12" cy="12" r="9"/><line x1="9" y1="15" x2="15" y2="15"/><line x1="9" y1="9" x2="9.01" y2="9"/><line x1="15" y1="9" x2="15.01" y2="9"/>',
  thumbsUp: '<path d="M7 10v12"/><path d="M15 5.9 14 10h5.8a2 2 0 0 1 1.9 2.6l-2.3 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.8a2 2 0 0 0 1.8-1.1L12 2a3 3 0 0 1 3 3.9Z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><line x1="12" y1="2" x2="12" y2="4"/><line x1="12" y1="20" x2="12" y2="22"/><line x1="4.9" y1="4.9" x2="6.3" y2="6.3"/><line x1="17.7" y1="17.7" x2="19.1" y2="19.1"/><line x1="2" y1="12" x2="4" y2="12"/><line x1="20" y1="12" x2="22" y2="12"/><line x1="4.9" y1="19.1" x2="6.3" y2="17.7"/><line x1="17.7" y1="6.3" x2="19.1" y2="4.9"/>',
  moon: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8Z"/>',
  music: '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
  phone: '<path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6 19.8 19.8 0 0 1-3.1-8.7A2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1 1 .4 1.9.7 2.8a2 2 0 0 1-.4 2.1L8.1 9.9a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.8.7A2 2 0 0 1 22 16.9Z"/>',
  glasses: '<circle cx="6" cy="14" r="4"/><circle cx="18" cy="14" r="4"/><path d="M10 14h4"/><path d="M2 14V9l2-2"/><path d="M22 14V9l-2-2"/>',
  thermometer: '<path d="M14 14.8V5a2 2 0 0 0-4 0v9.8a4 4 0 1 0 4 0Z"/>',
  bed: '<path d="M2 8v10"/><path d="M2 14h20v4"/><path d="M22 14v-3a2 2 0 0 0-2-2h-7v5"/><circle cx="7" cy="11" r="2"/>',
  pauseCircle: '<circle cx="12" cy="12" r="9"/><line x1="10" y1="9" x2="10" y2="15"/><line x1="14" y1="9" x2="14" y2="15"/>',
  arrowRightCircle: '<circle cx="12" cy="12" r="9"/><polyline points="12 16 16 12 12 8"/><line x1="8" y1="12" x2="16" y2="12"/>',
});

/**
 * Render an inline SVG icon from the unified stroke set.
 *
 * @param {string} name
 * @param {object} [opts]
 * @param {number} [opts.size=16]
 * @param {number} [opts.stroke=1.5]
 * @param {string} [opts.className='ui-icon']
 */
export function renderIcon(name, { size = 16, stroke = 1.5, className = 'ui-icon' } = {}) {
  const inner = ICON_PATHS[name] || ICON_PATHS.message;
  return (
    `<svg class="${className}" width="${size}" height="${size}" viewBox="0 0 24 24" ` +
    `fill="none" stroke="currentColor" stroke-width="${stroke}" ` +
    `stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`
  );
}

/**
 * Map a board ID to its uniform 16px SVG icon name.
 */
export function iconForBoard(boardId) {
  switch (boardId) {
    case 'essentials': return 'home';
    case 'social':     return 'message';
    case 'meeting':    return 'monitor';
    case 'custom':     return 'star';
    default:           return 'home';
  }
}

/**
 * Map a speech tone ID to its clean accessible SVG icon name.
 */
export function iconForTone(toneId) {
  switch (toneId) {
    case 'warm':    return 'smile';
    case 'curious': return 'helpCircle';
    case 'urgent':  return 'bellRing';
    case 'calm':
    default:        return 'calmFace';
  }
}

/**
 * Curated SVG icon options for the Caregiver Custom Board Editor dropdown.
 */
export const CUSTOM_TILE_ICON_OPTIONS = Object.freeze([
  { id: 'bed', label: 'Bed / Pillow' },
  { id: 'sun', label: 'Light / Sun' },
  { id: 'thermometer', label: 'Temp / Cold' },
  { id: 'music', label: 'Music' },
  { id: 'phone', label: 'Phone / Call' },
  { id: 'glasses', label: 'Glasses' },
  { id: 'moon', label: 'Rest / Sleep' },
  { id: 'droplet', label: 'Water / Drink' },
  { id: 'heart', label: 'Care / Thanks' },
  { id: 'clock', label: 'Wait / Time' },
  { id: 'smile', label: 'Happy / Smile' },
  { id: 'checkCircle', label: 'Yes / Check' },
  { id: 'alertTriangle', label: 'Discomfort' },
  { id: 'bellRing', label: 'Chime / Bell' },
  { id: 'message', label: 'Message' },
]);

/**
 * Map any 3x3 phrase tile (preserving boards.json schema untouched) to a large,
 * high-recognition SVG icon silhouette.
 */
export function iconForTile(tile) {
  if (!tile) return 'message';
  if (tile.action === 'alert') return 'bellRing';
  if (tile.action === 'spell') return 'keyboard';
  if (tile.action === 'undo') return 'undo';

  // Explicit caregiver-chosen SVG icon key (Custom Board dropdown)
  if (tile.icon && ICON_PATHS[tile.icon]) return tile.icon;

  const id = String(tile.id || '').toLowerCase();
  const label = String(tile.label || '').toLowerCase();

  if (id === 'yes' || id === 'sounds_good') return 'checkCircle';
  if (id === 'no') return 'xCircle';
  if (id === 'wait' || id === 'moment' || id === 'think') return 'clock';
  if (id === 'thirsty') return 'droplet';
  if (id === 'pain') return 'alertTriangle';
  if (id === 'thanks' || id === 'thank_you_s') return 'heart';
  if (id === 'hello' || id === 'tell_more') return 'message';
  if (id === 'funny' || id === 'happy_see') return 'smile';
  if (id === 'agree_s' || id === 'agree_m') return 'thumbsUp';
  if (id === 'goodbye') return 'arrowRightCircle';
  if (id === 'repeat') return 'repeat';
  if (id === 'next_slide') return 'arrowRightCircle';
  if (id === 'question') return 'helpCircle';
  if (id === 'let_type') return 'keyboard';
  if (id === 'pause_req') return 'pauseCircle';

  // Custom caregiver board heuristic fallback by label keywords
  if (label.includes('pillow') || label.includes('bed')) return 'bed';
  if (label.includes('light') || label.includes('bright')) return 'sun';
  if (label.includes('cold') || label.includes('hot') || label.includes('warm')) return 'thermometer';
  if (label.includes('music') || label.includes('sound')) return 'music';
  if (label.includes('call') || label.includes('phone') || label.includes('family')) return 'phone';
  if (label.includes('glass')) return 'glasses';
  if (label.includes('rest') || label.includes('sleep')) return 'moon';
  if (label.includes('water') || label.includes('drink')) return 'droplet';
  if (label.includes('help')) return 'bellRing';

  return 'message';
}

/**
 * Map F8 Spelling Board command IDs to clean SVG line icons.
 */
export function iconForSpellCommand(cmdValue) {
  switch (cmdValue) {
    case 'speak':  return 'volume';
    case 'space':  return 'spaceKey';
    case 'delete': return 'backspace';
    case 'clear':  return 'trash';
    case 'back':   return 'arrowLeft';
    default:       return 'keyboard';
  }
}
