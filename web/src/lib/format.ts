const MESES = ["jan.", "fev.", "mar.", "abr.", "mai.", "jun.", "jul.", "ago.", "set.", "out.", "nov.", "dez."];
export const MESES_LONGOS = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"];
export const DIAS = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];
export const DIAS_CURTOS = ["dom.", "seg.", "ter.", "qua.", "qui.", "sex.", "sáb."];

export const parse = (s: string) => new Date(s.length === 10 ? `${s}T00:00` : s);

/** R$ 180 for a round value, R$ 137,50 when there are cents (never rounded away: the Pix charges the cents). `dec`: always the cents. */
export function money(v: number, dec = false): string {
  const casas = dec || Math.round(v * 100) % 100 !== 0 ? 2 : 0;
  return v.toLocaleString("pt-BR", { style: "currency", currency: "BRL", minimumFractionDigits: casas, maximumFractionDigits: casas });
}

export const hm = (s: string) => s.slice(11, 16);
/** "19h", "9h30": the hour as a sentence says it ("amanhã às 19h"); tables and the agenda's grid keep hm ("19:00"). */
export const hora = (s: string) => `${Number(s.slice(11, 13))}h${s.slice(14, 16) === "00" ? "" : s.slice(14, 16)}`;
/** The hour a session ends: "17:50" for one at 17:00 of 50 minutes. */
export function fimDe(inicio: string, duracao: number): string {
  const d = new Date(parse(inicio).getTime() + duracao * 60000);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}
export const dm = (s: string) => `${s.slice(8, 10)}/${s.slice(5, 7)}`;
/** "24/10 às 14h30": a moment inside a sentence ("Entrou em 24/10 às 14h30"); lists and tables keep dm + hm. */
export const dmHora = (s: string) => `${dm(s)} às ${hora(s)}`;
/** "terça, 27/10 às 19h": a fixed day and hour inside a sentence, as when() says it past tomorrow. */
export const diaHora = (s: string) => `${DIAS[parse(s).getDay()]}, ${dmHora(s)}`;
/** "14/11/2026": a full date (tables, documents, due dates), always with the four digits of the year. */
export const dmy = (s: string) => `${dm(s)}/${s.slice(0, 4)}`;
export const monthName = (m: number) => MESES_LONGOS[m];
export const monthShort = (m: number) => MESES[m];

export function dateLong(s: string): string {
  const d = parse(s);
  return `${DIAS[d.getDay()]}, ${d.getDate()} de ${MESES[d.getMonth()]}`;
}

export function isoDate(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export function isoMin(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${isoDate(d)}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** "hoje às 14h", "amanhã às 9h30", "quinta, 08/10 às 11h" relative to now (the server's texts say it the same way). */
export function when(s: string, now: string): string {
  const d = parse(s), n = parse(now);
  const days = Math.round((parse(isoDate(d)).getTime() - parse(isoDate(n)).getTime()) / 86400000);
  const t = hora(s);
  if (days === 0) return `hoje às ${t}`;
  if (days === 1) return `amanhã às ${t}`;
  if (days === -1) return `ontem às ${t}`;
  return diaHora(s);
}

export function ago(s: string, now: string): string {
  const min = Math.round((parse(now).getTime() - parse(s).getTime()) / 60000);
  if (min < 1) return "agora";
  if (min < 60) return `há ${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `há ${h} h`;
  // by the calendar, as when(): last night at 23h is "ontem" this morning, not "há 0 dias"
  const d = Math.round((parse(isoDate(parse(now))).getTime() - parse(isoDate(parse(s))).getTime()) / 86400000);
  return d <= 1 ? "ontem" : `há ${d} dias`;
}

export function until(s: string, now: string): string {
  const min = Math.round((parse(s).getTime() - parse(now).getTime()) / 60000);
  if (min <= 0) return "agora";
  if (min < 60) return `em ${min} min`;
  if (min >= 24 * 60) { const d = Math.round(min / 1440); return d === 1 ? "amanhã" : `em ${d} dias`; }
  const h = Math.floor(min / 60), m = min % 60;
  return `em ${h} h${m ? ` ${String(m).padStart(2, "0")}` : ""}`;
}

export function initials(nome: string): string {
  const p = nome.trim().split(/\s+/);
  return ((p[0]?.[0] ?? "") + (p.length > 1 ? p[p.length - 1][0] : "")).toUpperCase();
}

/** The first name, past a title written before it ("Dra. Helena Duarte" -> "Helena"). */
const TITULO = /^(dra?|psic?|prof[aª]?|me|ma|sr[aª]?)\.?$/i;
export const first = (nome: string) => { const p = (nome || "").trim().split(/\s+/); return (p.length > 1 && TITULO.test(p[0]) ? p[1] : p[0]) || ""; };

export function signedPct(v: number): string {
  const s = (v * 100).toLocaleString("pt-BR", { maximumFractionDigits: 0 });
  return (v > 0 ? "+" : "") + s + "%";
}

export function plural(n: number, um: string, varios: string): string {
  return `${n.toLocaleString("pt-BR")} ${n === 1 ? um : varios}`;
}

export const FAIXAS: Record<string, [number, string][]> = {
  "PHQ-9": [[4, "mínima"], [9, "leve"], [14, "moderada"], [19, "moderadamente grave"], [27, "grave"]],
  "GAD-7": [[4, "mínima"], [9, "leve"], [14, "moderada"], [21, "grave"]],
};
export const faixa = (tipo: string, p: number) => (FAIXAS[tipo] ?? []).find(([t]) => p <= t)?.[1] ?? "";
export const scaleMax = (tipo: string) => (tipo === "GAD-7" ? 21 : 27);

/** "Registro ABC" -> "registro ABC": lower-case only the first letter, so acronyms survive inside a sentence. */
export const minus = (s: string) => (s ? s[0].toLowerCase() + s.slice(1) : s);
