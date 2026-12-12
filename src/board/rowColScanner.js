/**
 * Hands-Free Row-Column Scanner for F8 Spelling Board.
 *
 * Scanning flow:
 *   1. Phase 'row': highlights entire rows sequentially (skipping empty rows).
 *   2. User performs a long blink -> locks current row and enters phase 'col'.
 *   3. Phase 'col': highlights each cell in the locked row sequentially.
 *   4. User performs a long blink -> picks cell and returns to phase 'row'.
 *   5. Safety exit: if the user lets the column highlight wrap `maxColLoops` times
 *      without selecting, automatically backs out to phase 'row' so they never get stuck.
 */

export const SPELLING_LETTER_ROWS = Object.freeze([
  ['A', 'B', 'C', 'D', 'E', 'F', 'G'],
  ['H', 'I', 'J', 'K', 'L', 'M', 'N'],
  ['O', 'P', 'Q', 'R', 'S', 'T', 'U'],
  ['V', 'W', 'X', 'Y', 'Z'],
]);

export const SPELLING_COMMAND_ROW = Object.freeze([
  { id: 'speak', label: '🔊 Speak', type: 'command', value: 'speak' },
  { id: 'space', label: '␣ Space', type: 'command', value: 'space' },
  { id: 'delete', label: '⌫ Delete', type: 'command', value: 'delete' },
  { id: 'clear', label: '🗑 Clear', type: 'command', value: 'clear' },
  { id: 'back', label: '⬅ Back to Board', type: 'command', value: 'back' },
]);

/**
 * Build the 6-row grid model for the Spelling Board:
 *   Row 0: Word Suggestions (dynamic, 0..5 buttons)
 *   Rows 1..4: A-Z letter rows
 *   Row 5: Commands (Speak, Space, Delete, Clear, Back to Board)
 *
 * @param {string[]} suggestions
 */
export function buildSpellingRows(suggestions = []) {
  const suggestionRow = suggestions.slice(0, 5).map((word, idx) => ({
    id: `sug_${idx}`,
    label: word,
    type: 'suggestion',
    value: word,
  }));

  const letterRows = SPELLING_LETTER_ROWS.map((letters) =>
    letters.map((ch) => ({
      id: `key_${ch}`,
      label: ch,
      type: 'letter',
      value: ch,
    }))
  );

  return [suggestionRow, ...letterRows, SPELLING_COMMAND_ROW.map((c) => ({ ...c }))];
}

export class RowColScanner {
  constructor(rows = [], options = {}) {
    this.maxColLoops = Math.max(1, Number(options.maxColLoops) || 2);
    this.rows = [];
    this.phase = 'row'; // 'row' | 'col'
    this.rowIndex = 0;
    this.colIndex = 0;
    this.colLoops = 0;
    this.setRows(rows);
  }

  setRows(rows = []) {
    this.rows = Array.isArray(rows) ? rows : [];
    // Ensure rowIndex points to a non-empty row if one exists
    if (!this._isRowNonEmpty(this.rowIndex)) {
      this.rowIndex = this._findNextNonEmptyRow(-1);
      this.phase = 'row';
      this.colIndex = 0;
      this.colLoops = 0;
    } else if (this.phase === 'col') {
      const len = this.rows[this.rowIndex]?.length || 0;
      if (len === 0) {
        this.phase = 'row';
        this.colIndex = 0;
      } else if (this.colIndex >= len) {
        this.colIndex = 0;
      }
    }
  }

  reset() {
    this.phase = 'row';
    this.rowIndex = this._findNextNonEmptyRow(-1);
    this.colIndex = 0;
    this.colLoops = 0;
  }

  backToRows() {
    this.phase = 'row';
    this.colIndex = 0;
    this.colLoops = 0;
  }

  _isRowNonEmpty(idx) {
    return idx >= 0 && idx < this.rows.length && Array.isArray(this.rows[idx]) && this.rows[idx].length > 0;
  }

  _findNextNonEmptyRow(fromIdx) {
    if (this.rows.length === 0) return 0;
    for (let step = 1; step <= this.rows.length; step += 1) {
      const idx = (fromIdx + step + this.rows.length) % this.rows.length;
      if (this._isRowNonEmpty(idx)) return idx;
    }
    return 0;
  }

  /**
   * Advance scanner highlight by one tick.
   */
  advance() {
    if (this.rows.length === 0) return this.getState();

    if (this.phase === 'row') {
      this.rowIndex = this._findNextNonEmptyRow(this.rowIndex);
      return this.getState();
    }

    // Column phase
    const activeRow = this.rows[this.rowIndex] || [];
    if (activeRow.length === 0) {
      this.backToRows();
      return this.getState();
    }

    this.colIndex += 1;
    if (this.colIndex >= activeRow.length) {
      this.colIndex = 0;
      this.colLoops += 1;
      if (this.colLoops >= this.maxColLoops) {
        // Automatic escape back to row scan so user is never trapped
        this.backToRows();
      }
    }
    return this.getState();
  }

  /**
   * Handle a deliberate long-blink selection.
   * - In 'row' phase: enters 'col' phase on the active row.
   * - In 'col' phase: selects active cell and resets back to 'row' phase.
   */
  select() {
    if (!this._isRowNonEmpty(this.rowIndex)) {
      return { action: 'none', state: this.getState() };
    }

    if (this.phase === 'row') {
      this.phase = 'col';
      this.colIndex = 0;
      this.colLoops = 0;
      return {
        action: 'enter_row',
        rowIndex: this.rowIndex,
        state: this.getState(),
      };
    }

    const rowIdx = this.rowIndex;
    const colIdx = this.colIndex;
    const cell = this.rows[rowIdx]?.[colIdx] || null;
    this.phase = 'row';
    this.colIndex = 0;
    this.colLoops = 0;

    return {
      action: 'pick_cell',
      rowIndex: rowIdx,
      colIndex: colIdx,
      cell,
      state: this.getState(),
    };
  }

  getState() {
    return {
      phase: this.phase,
      rowIndex: this.rowIndex,
      colIndex: this.colIndex,
      colLoops: this.colLoops,
    };
  }
}
