/** The mark of Navid Medicina do Trabalho: who works, wearing the hard hat. In the wordmark the i of "navid" is that
 *  person (its dot the head, under the hat); alone, the hat with the health cross cut out of it, over the head. The hat is
 *  the amber of safety signs in either theme (--mark-dot); the rest takes the text colour. The micro version (16 x 16)
 *  drops the cross. */
export const VIEWBOX = "0 0 96 96";
/** The hat's three pieces (crest, dome with the cross cut out, brim, longer at the front) and the head under it, in VIEWBOX. */
export const CAPACETE = ["M41 21H55Q60 21 60 26V32H36V26Q36 21 41 21Z",
  "M21 52A27 25 0 0 1 75 52ZM45.7 32.5V37.2H41V41.8H45.7V46.5H50.3V41.8H55V37.2H50.3V32.5Z",
  "M19 47H85Q90 47 90 52.5T85 58H19Q14 58 14 52.5T19 47Z"];
export const CABECA = { cx: 48, cy: 67, r: 20 };
export const SINAL = "#F5B301";

const MICRO = '<circle cx="8" cy="11.4" r="3.6"/><path class="s" d="M6.9 2.4H9.1Q10 2.4 10 3.3V4.6H6V3.3Q6 2.4 6.9 2.4ZM3.2 8.6A4.8 4.8 0 0 1 12.8 8.6ZM2.9 7.7H14.3Q15.3 7.7 15.3 8.7T14.3 9.7H2.9Q1.9 9.7 1.9 8.7T2.9 7.7Z"/>';

/** The tab icon: the micro mark, the head dark on a light tab and light on a dark one. */
export function markSvg(): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><style>.s{fill:${SINAL}}circle{fill:#1B3338}@media (prefers-color-scheme: dark){circle{fill:#DCE5E4}}</style>${MICRO}</svg>`;
}

export function markIcon(): string {
  return `data:image/svg+xml,${encodeURIComponent(markSvg())}`;
}
