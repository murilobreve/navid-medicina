/** Pieces the agenda's screens share: the words for a time ("terça, 13/10 às 14h"), a suggested time with its reasons,
 *  the WhatsApp link that opens the psychologist's own account, and small preferences kept in this browser. */
import { useEffect, useState, type ReactNode } from "react";
import { Info } from "lucide-react";
import { api } from "../../lib/api";
import { dm, first, isoMin, parse } from "../../lib/format";
import { navigate } from "../../lib/router";
import { linkWhatsapp } from "../../components/WhatsApp";
import { changed, useConfirmar, type useAction, type useToast } from "../../components/ui";
import type { Appointment, Horario, MarcadoDaEspera } from "../../lib/types";

/** A session as the week brings it: its charge too, for whoever sees the money (main.list_appointments). */
export type SessaoAgenda = Appointment & { cobranca?: { valor: number; estado: "aberta" | "pago" | "cancelada"; convenio: boolean } | null };

/** The message a change queued for the patient (main._aviso_paciente): Navid's WhatsApp sends it by itself
 *  (`automatico`), or it waits for the psychologist's own WhatsApp. */
export type AvisoPaciente = { automatico: boolean; texto: string; telefone: string; outbox_id: number | null; nome: string };

/** The notice after a change that tells the patient: says who sends the message, never that it went when it didn't.
 *  Waiting for the psychologist's WhatsApp, the notice opens it with the text ready (and marks it sent). */
export function avisar(toast: ReturnType<typeof useToast>, feito: string, aviso?: AvisoPaciente | null) {
  if (!aviso) { toast(feito); return; }
  const nome = first(aviso.nome);
  if (aviso.automatico) { toast(`${feito} ${nome} recebe o aviso no WhatsApp.`); return; }
  if (!aviso.telefone) { toast(`${feito} O aviso para ${nome} ficou pronto, mas o cadastro está sem WhatsApp.`); return; }
  toast(`${feito} O aviso para ${nome} está pronto para sair do seu WhatsApp.`, false, { rotulo: "Enviar pelo WhatsApp", fazer: () => {
    window.open(linkWhatsapp(aviso.telefone, aviso.texto), "_blank", "noopener");
    if (aviso.outbox_id) api.post(`/outbox/${aviso.outbox_id}/enviada`).then(changed, () => {});
  } });
}

/** A window's own "Cancelar" with something typed and not saved: it asks first, as the window's X and Esc do. */
export function useDescartar(sujo: boolean, onClose: () => void) {
  const confirmar = useConfirmar();
  return async () => {
    if (sujo && !(await confirmar({ titulo: "Descartar o que foi escrito?", texto: "O que você digitou nesta janela ainda não foi salvo.",
      confirmar: "Descartar", cancelar: "Continuar escrevendo", perigo: true }))) return;
    onClose();
  };
}

/** "a sessão de Ana (12/11, 14:00) continua marcada", "as sessões de Ana e Bia continuam marcadas": no gender to guess. */
export function sessoesDe(nomes: string[]): string {
  const lista = nomes.length === 1 ? nomes[0] : `${nomes.slice(0, -1).join(", ")} e ${nomes[nomes.length - 1]}`;
  return nomes.length === 1 ? `a sessão de ${lista} continua marcada` : `as sessões de ${lista} continuam marcadas`;
}

/** "Ana (12/11, 14h)": a session in the lists above. */
export const sessaoTxt = (s: { nome: string; inicio: string }) => `${first(s.nome)} (${dm(s.inicio)}, ${horaTxt(s.inicio)})`;

/** The sessions still on (agendada, confirmada) that a block or an event from `inicio` to `fim` (a day alone: the whole
 *  day) would sit on, while `ativo`. Shown before saving: neither one moves or cancels them. null: not known (yet). */
export function useSessoesSob(inicio: string, fim: string, ativo: boolean) {
  const [lista, setLista] = useState<SessaoAgenda[] | null>(null);
  const de = inicio.length === 10 ? `${inicio}T00:00` : inicio;
  const ate = fim.length === 10 ? isoMin(new Date(parse(fim).getTime() + 86400000)) : fim;
  useEffect(() => {
    if (!ativo || !inicio || !fim || ate <= de) { setLista(null); return; }
    let vivo = true;
    const t = window.setTimeout(() => {
      api.get<{ sessoes: SessaoAgenda[] }>(`/appointments?inicio=${de.slice(0, 10)}&fim=${ate.slice(0, 10)}`).then((r) => {
        if (vivo) setLista(r.sessoes.filter((s) => ["agendada", "confirmada"].includes(s.status)
          && parse(s.inicio).getTime() < parse(ate).getTime() && parse(s.inicio).getTime() + s.duracao * 60000 > parse(de).getTime()));
      }, () => { if (vivo) setLista(null); });
    }, 250);
    return () => { vivo = false; window.clearTimeout(t); };
  }, [de, ate, ativo]);  // eslint-disable-line react-hooks/exhaustive-deps
  return lista;
}

/** The note in a block's or an event's window about the sessions under it, before saving. */
export function SessoesSob({ lista, oque }: { lista: SessaoAgenda[] | null; oque: "o bloqueio" | "o evento" }) {
  if (!lista?.length) return null;
  const n = lista.length;
  return (
    <p className="note small" role="status" style={{ margin: 0 }}>
      Nesse período, {sessoesDe(lista.slice(0, 4).map(sessaoTxt))}{n > 4 ? `, e mais ${n - 4}` : ""}: {oque} não desmarca nem avisa ninguém.
      Depois de salvar, as Sugestões da agenda ajudam a remarcar.</p>
  );
}

/** Booking someone from the waiting list: a new patient opens their sign-up to complete; someone already in care
 *  (a request from the page) keeps their own record, and the toast says so. */
export async function marcarDaEspera(act: ReturnType<typeof useAction>, toast: ReturnType<typeof useToast>, wid: number, inicio: string, repetir?: number) {
  const r = await act(() => api.post<MarcadoDaEspera>(`/waitlist/${wid}/agendar`, { inicio, repetir }));
  if (!r) return;
  if (r.novo === false) { toast("Marcado. Era alguém já em atendimento: o cadastro continua o mesmo."); return; }
  toast("Marcado. A pessoa agora é paciente.");
  navigate(`/pacientes/${r.patient_id}?aba=cadastro`);
}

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
/** "das terças às 14h", "dos sábados às 14h": the article before a fixed time agrees with its weekday (as agenda.art). */
export function art(artigo: "das" | "as" | "nas", fixo: string): string {
  const masc = /^(sábados|domingos)/.test(fixo);
  return `${masc ? { das: "dos", as: "os", nas: "nos" }[artigo] : artigo} ${fixo}`;
}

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

/** What a new entry on the agenda is. The session's window and the event's both show these tabs, so either one
 *  switches to the other without closing (the date and time chosen go along). */
export type Novo = "sessao" | "evento" | "bloqueio";
export function TipoNovo({ modo, onEscolher }: { modo: Novo; onEscolher: (m: Novo) => void }) {
  return (
    <div className="toggle-row" role="group" aria-label="O que marcar">
      {([["sessao", "Sessão"], ["evento", "Evento"], ["bloqueio", "Bloqueio"]] as const).map(([k, l]) => (
        <button key={k} type="button" aria-pressed={modo === k} className={`opt ${modo === k ? "on" : ""}`} onClick={() => { if (modo !== k) onEscolher(k); }}>{l}</button>
      ))}
    </div>
  );
}

/** What was typed or chosen in a new entry's window (an event's name, place and notes, a block's reason, the session's
 *  patient, repeats and length), kept by the week while the Sessão/Evento/Bloqueio tabs switch windows, so going from
 *  one to the other and back loses nothing. */
export type TextoNovo = { titulo: string; local: string; notas: string; motivo: string; paciente: number | ""; repetir?: number; duracao?: number };
export const textoNovo = (): TextoNovo => ({ titulo: "", local: "", notas: "", motivo: "", paciente: "" });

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
