/** Money and numbers as people type them in Brazil: "1.234,56", "R$ 1.234,56", "8.000", "2,5", "1234.56" and "150" all
 *  read as numbers; NaN for anything else. A dot every three digits is thousands; a comma is the decimal point. */
export function numero(s: string): number {
  const t = s.trim().replace(/^R\$/i, "").replace(/\s/g, "");
  if (t.includes(",")) return /^-?[\d.]*\d,\d*$|^-?,\d+$/.test(t) ? Number(t.replace(/\./g, "").replace(",", ".")) : NaN;
  if (/^-?\d{1,3}(\.\d{3})+$/.test(t)) return Number(t.replace(/\./g, ""));
  return /^-?\d+(\.\d+)?$/.test(t) ? Number(t) : NaN;
}
