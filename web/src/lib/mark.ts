/** The mark: Navid is "divan" read backwards, so the divã (a chaise with one raised end) is drawn
 *  mirrored, the raised end on the right, with the cushion in the consultório's colour.
 *  The designer's refined drawing ("Noite azul"), in a 160 x 96 box; the micro version (16 x 16)
 *  drops the feet and grows the dot for the browser tab. */
export const COUCH = "M12 69V59Q12 49 22 49H106V30Q106 15 120 11L136 7Q148 4 148 17V69Z M20 69H27V81H20Z M132 69H139V81H132Z";
export const CUSHION = { cx: 87, cy: 35, r: 11 };
export const VIEWBOX = "0 0 160 96";

const MICRO = '<path d="M2 12V10Q2 9 3 9H10V5Q10 3 12 2L13 1.5Q14 1 14 3V12Z"/><circle cx="7.5" cy="6" r="1.8"/>';

/** The tab icon: the micro mark, dark on a light tab and light on a dark one. */
export function markSvg(): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><style>path{fill:#22304A}circle{fill:#3D6FE6}@media (prefers-color-scheme: dark){path{fill:#DDE4EE}circle{fill:#6F9CFF}}</style>${MICRO}</svg>`;
}

export function markIcon(): string {
  return `data:image/svg+xml,${encodeURIComponent(markSvg())}`;
}
