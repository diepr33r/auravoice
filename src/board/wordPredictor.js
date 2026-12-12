/**
 * Offline Word Predictor for F8 Spelling Board.
 * Filters a local ~1,000-word frequency dictionary (prioritizing everyday
 * communication and caregiving terms) by the current trailing word prefix.
 */

const DEFAULT_STARTER_WORDS = ['I', 'please', 'thank', 'help', 'water'];

/**
 * Split composed text into the prefix currently being typed and the text before it.
 *
 * @param {string} composedText
 * @returns {{ beforePrefix: string, prefix: string }}
 */
export function getCurrentWordPrefix(composedText) {
  const text = String(composedText || '');
  const match = text.match(/^(.*?)([a-zA-Z']*)$/);
  if (!match) return { beforePrefix: text, prefix: '' };
  return {
    beforePrefix: match[1] || '',
    prefix: match[2] || '',
  };
}

/**
 * Return up to `limit` (default 5) word suggestions matching the current trailing prefix.
 *
 * @param {string} composedText
 * @param {readonly string[]} wordList
 * @param {number} [limit=5]
 * @returns {string[]}
 */
export function suggestWords(composedText, wordList = [], limit = 5) {
  const { prefix } = getCurrentWordPrefix(composedText);
  const cleanPrefix = prefix.toLowerCase();

  if (!cleanPrefix) {
    return DEFAULT_STARTER_WORDS.slice(0, limit);
  }

  const results = [];
  const seen = new Set();

  for (const raw of wordList) {
    if (results.length >= limit) break;
    const word = String(raw || '').trim();
    if (!word) continue;
    const lower = word.toLowerCase();
    if (lower.startsWith(cleanPrefix) && !seen.has(lower)) {
      seen.add(lower);
      results.push(word);
    }
  }

  return results;
}

/**
 * Replace the trailing partial word with the chosen suggestion and append a trailing space.
 * Automatically capitalizes the first word of the sentence or standalone "I".
 *
 * @param {string} composedText
 * @param {string} suggestion
 * @returns {string}
 */
export function applyWordSuggestion(composedText, suggestion) {
  const { beforePrefix } = getCurrentWordPrefix(composedText);
  const trimmedWord = String(suggestion || '').trim();
  if (!trimmedWord) return String(composedText || '');

  const isSentenceStart = beforePrefix.trim().length === 0 || /[.!?]\s+$/.test(beforePrefix);
  let formatted = trimmedWord;
  if (formatted.toLowerCase() === 'i') {
    formatted = 'I';
  } else if (isSentenceStart) {
    formatted = formatted.charAt(0).toUpperCase() + formatted.slice(1);
  }

  return `${beforePrefix}${formatted} `;
}
