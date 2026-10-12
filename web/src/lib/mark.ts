/** The mark: Navid is "divan" read backwards, so the divã (a chaise with one raised end) is drawn
 *  mirrored, the raised end on the right, in the text colour with the brand-yellow cushion.
 *  Drawn in a 300 x 300 box, like Veraxo's marks, so it sits in the same lockup. */
export const COUCH =
  "M258 196 L258 112 Q258 86 234 90 L220 93 Q204 96 204 114 L204 158 L70 158 Q58 158 58 170 L58 196 Z" +
  "M246 196 L230 196 L230 216 L246 216 Z M86 196 L70 196 L70 216 L86 216 Z";
export const CUSHION = { cx: 166, cy: 138, r: 16 };

export function markSvg(): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 300"><rect width="300" height="300" rx="64" fill="#1C1E21"/><g transform="translate(-8 4)"><path d="${COUCH}" fill="#F1F1EE"/><circle cx="${CUSHION.cx}" cy="${CUSHION.cy}" r="${CUSHION.r + 2}" fill="#FFD21A"/></g></svg>`;
}

export function markIcon(): string {
  return `data:image/svg+xml,${encodeURIComponent(markSvg())}`;
}
