/** Pieces the agenda's screens share: the words for a time ("terça, 13/10 às 14h"), a suggested time with its reasons,
 *  the WhatsApp link that opens the psychologist's own account, and small preferences kept in this browser. */
import { useState, type ReactNode } from "react";
import { Info } from "lucide-react";
import { dm, parse } from "../../lib/format";
import { linkWhatsapp } from "../../components/WhatsApp";
import type { Horario } from "../../lib/types";

/** Monday first, as the server counts (Python's weekday()). */
export const DIAS_SEG = ["segunda", "terça", "quarta", "quinta", "sexta", "sábado", "domingo"];
export const DIAS_SEG_PLURAL = ["segundas", "terças", "quartas", "quintas", "sextas", "sábados", "domingos"];
export const DIAS_SEG_CURTOS = ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"];
export const diaSeg = (iso: string) => (parse(iso).getDay() + 6) % 7;

/** 14h, 14h30. */
export function horaTxt(iso: string): string {
  const h = Number(iso.slice(11, 13)), m = iso.slice(14, 16);
  return `${h}h${m !== "00" ? m : ""}`;
}

/** terça, 13/10 às 14h. */
export const quandoTxt = (iso: string) => `${DIAS_SEG[diaSeg(iso)]}, ${dm(iso)} às ${horaTxt(iso)}`;
/** terças às 14h. */
export const fixoTxt = (iso: string) => `${DIAS_SEG_PLURAL[diaSeg(iso)]} às ${horaTxt(iso)}`;

export function reais(v: number): string {
  return v.toLocaleString("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: v % 1 ? 2 : 0 });
}

/** The reasons of a suggested time, and what to watch out for. */
export function Motivos({ h, compacto }: { h: Horario; compacto?: boolean }) {
  if (!h.motivos.length && !h.avisos.length) return null;
  return (
    <ul className={`ag-motivos ${compacto ? "compacto" : ""}`}>
      {h.motivos.map((m) => <li key={m}>{m}</li>)}
      {h.avisos.map((a) => <li key={a} className="aviso"><Info size={13} aria-hidden />{a}</li>)}
    </ul>
  );
}

/** A suggested time as a button: the time, and the first reason under it. */
export function HorarioBotao({ h, on, onClick, rotulo, rank }: { h: Horario; on?: boolean; onClick: () => void; rotulo?: string; rank?: number }) {
  return (
    <button type="button" className={`ag-hora ${on ? "on" : ""}`} aria-pressed={on} onClick={onClick}
      title={[...h.motivos, ...h.avisos].join(". ")}>
      {rank !== undefined && <i className="rank" aria-hidden>{rank}</i>}
      <b>{rotulo ?? quandoTxt(h.inicio)}</b>
      {h.motivos[0] && <span>{h.motivos[0]}</span>}
    </button>
  );
}

/** Opens the conversation on the psychologist's own WhatsApp with the text ready (wa.me on a phone, WhatsApp Web on a computer). */
export function ZapLink({ tel, texto, children, onAbrir, className = "btn sm" }: { tel: string; texto: string; children: ReactNode; onAbrir?: () => void; className?: string }) {
  return <a className={className} href={linkWhatsapp(tel, texto)} target="_blank" rel="noopener noreferrer" onClick={() => onAbrir?.()}>{children}</a>;
}

/** A choice kept in this browser only (a filter, a panel left open). Private windows and blocked storage just forget it. */
export function useLocal<T>(chave: string, inicial: T): [T, (v: T) => void] {
  const [v, setV] = useState<T>(() => {
    try {
      const s = localStorage.getItem(chave);
      return s ? { ...inicial, ...JSON.parse(s) } as T : inicial;
    } catch { return inicial; }
  });
  const set = (nv: T) => {
    setV(nv);
    try { localStorage.setItem(chave, JSON.stringify(nv)); } catch { /* the choice lasts this visit only */ }
  };
  return [v, set];
}

/** "há 3 h", "há 2 dias": how long ago, from the server's clock. */
export function haQuanto(iso: string, agora: string): string {
  const min = Math.round((parse(agora).getTime() - parse(iso).getTime()) / 60000);
  if (min < 60) return min <= 1 ? "agora" : `há ${min} min`;
  const h = Math.round(min / 60);
  if (h < 24) return `há ${h} h`;
  const d = Math.round(h / 24);
  return d === 1 ? "ontem" : `há ${d} dias`;
}
