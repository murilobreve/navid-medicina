/** The mark: the divã of the logo the right way up (in the logo it lies upside down over "navid", its backrest
 *  the d's stem and the patient the i's dot): the inclined head on the left, the backrest on the right, the patient
 *  in the consultório's colour. In a 160 x 96 box; the micro version (16 x 16) drops the feet and grows the dot. */
export const COUCH = "M19 71L9.6 45Q8.4 39 14 39H20Q24 39 25.4 43L31 57H131Q136 57 136 52V18Q136 12 142 12H144Q150 12 150 18V71Z M23 70H32V84H23Z M137 70H146V84H137Z";
export const CUSHION = { cx: 113, cy: 45, r: 11 };
export const VIEWBOX = "0 0 160 96";

const MICRO = '<path d="M2.2 13L0.7 8.6Q0.5 7.6 1.5 7.6H2.6Q3.2 7.6 3.5 8.2L4.6 10H11.4V4Q11.4 3 12.4 3H13.4Q14.4 3 14.4 4V13Z"/><circle cx="9.4" cy="7.9" r="1.75"/>';

/** The tab icon: the micro mark, dark on a light tab and light on a dark one. */
export function markSvg(): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><style>path{fill:#22304A}circle{fill:#3D6FE6}@media (prefers-color-scheme: dark){path{fill:#DDE4EE}circle{fill:#6F9CFF}}</style>${MICRO}</svg>`;
}

export function markIcon(): string {
  return `data:image/svg+xml,${encodeURIComponent(markSvg())}`;
}
