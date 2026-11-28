/**
 * Baseline for comparison: row-column letter scanning on a 6x6 board,
 * most frequent letters top-left (a generous baseline). Used by scripts/eval.ts and the demo view.
 */
const BOARD = " etaoinshrdlcumwfgypbvkjxqz.,?'!0123".split("");

export function letterCost(text: string): { steps: number; selections: number } {
  let steps = 0, selections = 0;
  for (const ch of text.toLowerCase()) {
    const i = BOARD.indexOf(ch);
    if (i < 0) continue;
    steps += Math.floor(i / 6) + 1 + (i % 6) + 1; // scan rows, then columns
    selections += 2;
  }
  steps += 1; selections += 1; // "speak" key
  return { steps, selections };
}
