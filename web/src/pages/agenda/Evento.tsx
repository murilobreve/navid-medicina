/** An event of the psychologist's own on the agenda: personal, the consultório's or a reminder; a time of day or the
 *  whole day; repeating or not. One that "ocupa o horário" takes the time away from the free lists (the patients' and
 *  the site's too) and warns when a session is booked over it. */
import { useEffect, useState } from "react";
import { flushSync } from "react-dom";
import { Bell, Building2, User } from "lucide-react";
import { useAcesso } from "../../App";
import { api } from "../../lib/api";
import { dm, isoDate } from "../../lib/format";
import { navigate } from "../../lib/router";
import { Drawer, Field, Loading, useAction, useData, useToast } from "../../components/ui";
import type { EventoSalvo, Repete, TipoEvento } from "../../lib/types";
import { DIAS_SEG, SessoesSob, TipoNovo, diaSeg, useDescartar, useSessoesSob, type TextoNovo } from "./comum";

export const TIPOS: [TipoEvento, string][] = [["pessoal", "Pessoal"], ["consultorio", "Da clínica"], ["lembrete", "Lembrete"]];
const REPETE: [Repete, string][] = [["", "Não repete"], ["semanal", "Toda semana"], ["quinzenal", "A cada 15 dias"], ["mensal", "Todo mês"]];
const REPETE_TXT: Record<string, string> = { semanal: "repete toda semana", quinzenal: "repete a cada 15 dias", mensal: "repete todo mês" };

export function IconeEvento({ tipo, size = 13 }: { tipo: TipoEvento; size?: number }) {
  if (tipo === "lembrete") return <Bell size={size} aria-hidden />;
  if (tipo === "consultorio") return <Building2 size={size} aria-hidden />;
  return <User size={size} aria-hidden />;
}

type Form = { titulo: string; tipo: TipoEvento; dia_todo: boolean; dia: string; ate_dia: string; das: string; ate: string; bloqueia: boolean;
  bloqueiaMexido: boolean; repete: Repete; repete_ate: string; local: string; notas: string };
type Escopo = "dia" | "seguintes" | "todos";

const mais1h = (h: string) => `${String(Math.min(23, Number(h.slice(0, 2)) + 1)).padStart(2, "0")}:${h.slice(3, 5)}`;
const somaDias = (d: string, k: number) => { const x = new Date(`${d}T12:00`); x.setDate(x.getDate() + k); return isoDate(x); };
const entreDias = (a: string, b: string) => Math.round((new Date(`${b}T12:00`).getTime() - new Date(`${a}T12:00`).getTime()) / 86400000);

/** `id`: edit that event; else a new one at `inicio` (YYYY-MM-DDTHH:MM). `dia`: the occurrence clicked: the window shows
 *  that day, and a change or a delete of a repeating one asks whether it is only that day, that one and the next, or all.
 *  `onTrocar`: a new one shows the Sessão/Evento/Bloqueio tabs and goes back to the session's window with the time chosen.
 *  `texto`: a new one's name, place and notes, kept by the week while the tabs switch windows. */
export function EventoDrawer({ id, inicio, dia, onClose, onTrocar, texto }: { id?: number; inicio?: string; dia?: string; onClose: () => void;
  onTrocar?: (modo: "sessao" | "bloqueio", inicio: string) => void; texto?: { current: TextoNovo } }) {
  const { data: ev } = useData<EventoSalvo>(id ? `/eventos/${id}` : null);
  const act = useAction();
  const toast = useToast();
  const editar = useAcesso().pode("agenda_editar");  // a member who only sees the agenda reads the event
  const ini = inicio ?? "";
  const t0 = !id ? texto?.current : undefined;
  const [f, setF] = useState<Form>({ titulo: t0?.titulo ?? "", tipo: "pessoal", dia_todo: false, dia: ini.slice(0, 10), ate_dia: ini.slice(0, 10),
    das: ini.slice(11, 16) || "09:00", ate: mais1h(ini.slice(11, 16) || "09:00"), bloqueia: true, bloqueiaMexido: false, repete: "", repete_ate: "", local: t0?.local ?? "", notas: t0?.notas ?? "" });
  // a new one's words go along when the tabs switch to the session's or the block's window
  useEffect(() => { if (!id && texto) Object.assign(texto.current, { titulo: f.titulo, local: f.local, notas: f.notas }); }, [id, texto, f.titulo, f.local, f.notas]);
  const [salvo, setSalvo] = useState<Form | null>(null);
  const [apagar, setApagar] = useState(false);
  const [escopo, setEscopo] = useState(false);  // saving a repeating one: only this day, this and the next ones, or all?
  useEffect(() => {
    if (!ev) return;
    // the day clicked, not the series' first one: a repeat on 04/11 shows 04/11
    const d0 = dia && ev.repete ? dia : ev.inicio.slice(0, 10);
    const span = entreDias(ev.inicio.slice(0, 10), (ev.fim ?? ev.inicio).slice(0, 10));
    const x: Form = { titulo: ev.titulo, tipo: ev.tipo, dia_todo: ev.dia_todo, dia: d0, ate_dia: somaDias(d0, span),
      das: ev.dia_todo ? "09:00" : ev.inicio.slice(11, 16), ate: ev.dia_todo ? "10:00" : (ev.fim ?? "").slice(11, 16) || mais1h(ev.inicio.slice(11, 16)),
      bloqueia: ev.bloqueia, bloqueiaMexido: true, repete: ev.repete, repete_ate: ev.repete_ate ?? "", local: ev.local, notas: ev.notas };
    setF(x);
    setSalvo(x);
  }, [ev, dia]);
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((x) => ({ ...x, [k]: v }));
  const setTipo = (t: TipoEvento) => setF((x) => ({ ...x, tipo: t, bloqueia: x.bloqueiaMexido ? x.bloqueia : t !== "lembrete" }));
  const fimAntes = f.dia_todo ? !!f.ate_dia && f.ate_dia < f.dia : !!f.das && !!f.ate && f.ate <= f.das;
  const valido = !!f.titulo.trim() && !!f.dia && !fimAntes && (f.dia_todo || (!!f.das && !!f.ate));
  const sujo = id ? !!salvo && JSON.stringify({ ...f, bloqueiaMexido: true }) !== JSON.stringify({ ...salvo, bloqueiaMexido: true }) : !!f.titulo.trim() || !!f.local.trim() || !!f.notas.trim();
  // the sessions it would sit on, before saving (one that repeats: the server says after saving, date by date)
  const sob = useSessoesSob(f.dia_todo ? f.dia : `${f.dia}T${f.das}`, f.dia_todo ? f.ate_dia : `${f.dia}T${f.ate}`, editar && valido && f.bloqueia && !f.repete && (!id || sujo));
  const ocorrencia = !!id && !!ev?.repete && !!dia;  // opened on one day of a series
  const cancelar = useDescartar(editar && sujo, onClose);
  const corpo = (e?: Escopo) => ({ titulo: f.titulo, tipo: f.tipo, dia_todo: f.dia_todo, bloqueia: f.bloqueia, repete: f.repete, repete_ate: f.repete ? f.repete_ate || null : null,
    local: f.local, notas: f.notas, inicio: f.dia_todo ? f.dia : `${f.dia}T${f.das}`, fim: f.dia_todo ? f.ate_dia : `${f.dia}T${f.ate}`,
    ...(ocorrencia ? { dia, escopo: e ?? "todos" } : {}) });

  const salvar = async (e?: Escopo) => {
    if (!valido) return;
    if (ocorrencia && !e) { setEscopo(true); return; }
    const r = await act(async () => {
      const r = id ? await api.put<{ sessoes: { nome: string; inicio: string }[] }>(`/eventos/${id}`, corpo(e)) : await api.post<{ sessoes: { nome: string; inicio: string }[] }>("/eventos", corpo());
      flushSync(onClose);
      return r;
    });
    if (!r) return;
    if (r.sessoes.length) {
      const nomes = r.sessoes.slice(0, 3).map((s) => `${s.nome.split(" ")[0]} em ${dm(s.inicio)}`).join(", ");
      toast(`Evento salvo. ${r.sessoes.length === 1 ? "Uma sessão já marcada cai" : `${r.sessoes.length} sessões já marcadas caem`} nele: ${nomes}. As sugestões da agenda mostram como remarcar.`, true,
        { rotulo: "Ver sugestões", fazer: () => navigate("/agenda?aba=sugestoes") });
    } else toast(!id ? "Evento na agenda." : e === "dia" ? `Pronto, só o dia ${dm(dia!)} mudou.` : e === "seguintes" ? `Pronto, o evento mudou de ${dm(dia!)} em diante.` : "Evento atualizado.");
  };
  const remover = async (como: "dia" | "seguintes" | "todos") => {
    const q = como === "todos" || !dia ? "" : `?dia=${dia}${como === "seguintes" ? "&seguintes=true" : ""}`;
    const ok = como === "dia" ? "Esse dia saiu da agenda." : como === "seguintes" ? `O evento saiu da agenda a partir de ${dm(dia!)}.` : "Evento excluído.";
    if (await act(() => api.del(`/eventos/${id}${q}`), ok)) onClose();
  };

  if (id && !ev) return <Drawer title="Evento" onClose={onClose}><Loading /></Drawer>;
  const sub = f.dia ? `${DIAS_SEG[diaSeg(f.dia)]}, ${dm(f.dia)}${ev?.repete ? ` · ${REPETE_TXT[ev.repete]}${ocorrencia && ev.inicio.slice(0, 10) !== dia ? ` desde ${dm(ev.inicio)}` : ""}` : ""}` : undefined;
  return (
    <Drawer title={id ? ev?.titulo || "Evento" : "Novo evento"} sub={sub ? sub[0].toUpperCase() + sub.slice(1) : undefined} onClose={onClose} sujo={editar && sujo}
      footer={editar ? <>
        {id && !apagar && !escopo && <button type="button" className="btn danger" style={{ marginRight: "auto" }} onClick={() => setApagar(true)}>Excluir</button>}
        <button type="button" className="btn ghost" onClick={cancelar}>Cancelar</button>
        <button type="button" className="btn primary" disabled={!valido || (!!id && !sujo) || escopo} onClick={() => salvar()}>{id ? "Salvar" : "Salvar evento"}</button></> : undefined}>
      {apagar && (
        <div className="confirm ag-excluir" role="alert">
          <b className="small">Tem certeza da exclusão?</b>
          <span className="small">{ocorrencia ? `${f.titulo} se repete: dá para tirar só o dia ${dm(dia!)}, este e os próximos, ou a série inteira.` : `${f.titulo} sai da agenda.`}</span>
          <div className="row wrap">
            {ocorrencia && <button type="button" className="btn sm danger" onClick={() => remover("dia")}>Só este dia</button>}
            {ocorrencia && dia !== ev?.inicio.slice(0, 10) && <button type="button" className="btn sm danger" onClick={() => remover("seguintes")}>Este e os próximos</button>}
            <button type="button" className="btn sm danger" onClick={() => remover("todos")}>{ev?.repete ? "A série inteira" : "Excluir"}</button>
            <button type="button" className="btn sm ghost" onClick={() => setApagar(false)}>Cancelar</button>
          </div>
        </div>
      )}
      {escopo && (
        <div className="confirm neutro">
          <span className="small">{f.titulo} se repete. Mudar só em {dm(dia!)}, deste dia em diante, ou em todas as repetições?</span>
          <div className="row wrap">
            <button type="button" className="btn sm primary" onClick={() => salvar("dia")}>Só este dia</button>
            {dia !== ev?.inicio.slice(0, 10) && <button type="button" className="btn sm" onClick={() => salvar("seguintes")}>Este e os próximos</button>}
            <button type="button" className="btn sm" onClick={() => salvar("todos")}>Todos</button>
            <button type="button" className="btn sm ghost" onClick={() => setEscopo(false)}>Cancelar</button>
          </div>
        </div>
      )}
      {!id && onTrocar && <TipoNovo modo="evento" onEscolher={(m) => { if (m !== "evento") onTrocar(m, `${f.dia}T${f.dia_todo ? ini.slice(11, 16) || "09:00" : f.das}`); }} />}
      <fieldset className="form ag-sem-borda" disabled={!editar}>
        <Field label="Nome"><input className="input" value={f.titulo} maxLength={120} autoFocus={!id} placeholder="Pilates, supervisão, buscar as crianças" onChange={(e) => set("titulo", e.target.value)} /></Field>
        <div className="field">
          <span>Tipo</span>
          <div className="toggle-row" role="radiogroup" aria-label="Tipo">
            {TIPOS.map(([k, l]) => (
              <button key={k} type="button" role="radio" aria-checked={f.tipo === k} className={`opt ag-tipo-${k} ${f.tipo === k ? "on" : ""}`} onClick={() => setTipo(k)}>
                <IconeEvento tipo={k} />{l}
              </button>
            ))}
          </div>
        </div>
        <label className="row" style={{ gap: 10, fontSize: 14 }}>
          <input type="checkbox" className="switch" checked={f.dia_todo} onChange={(e) => set("dia_todo", e.target.checked)} />
          <span>Dia todo</span>
        </label>
        {f.dia_todo ? (
          <div className="two">
            <Field label="Primeiro dia"><input className="input" type="date" value={f.dia} onChange={(e) => setF((x) => ({ ...x, dia: e.target.value, ate_dia: x.ate_dia < e.target.value ? e.target.value : x.ate_dia }))} /></Field>
            <Field label="Último dia"><input className="input" type="date" min={f.dia} value={f.ate_dia} onChange={(e) => set("ate_dia", e.target.value)} /></Field>
          </div>
        ) : (
          <>
            <Field label="Dia"><input className="input" type="date" value={f.dia} onChange={(e) => set("dia", e.target.value)} /></Field>
            <div className="two">
              <Field label="Das"><input className="input" type="time" step={900} value={f.das} onChange={(e) => setF((x) => ({ ...x, das: e.target.value, ate: x.ate > e.target.value ? x.ate : mais1h(e.target.value) }))} /></Field>
              <Field label="Até"><input className="input" type="time" step={900} value={f.ate} aria-invalid={fimAntes || undefined} onChange={(e) => set("ate", e.target.value)} /></Field>
            </div>
          </>
        )}
        {fimAntes && <p className="small ag-ruim" role="alert" style={{ margin: 0 }}>{f.dia_todo ? "O último dia precisa ser depois do primeiro." : "O fim precisa ser depois do começo."}</p>}
        <div className="two">
          <Field label="Repetir">
            <select className="input" value={f.repete} onChange={(e) => set("repete", e.target.value as Repete)}>
              {REPETE.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </Field>
          {f.repete && <Field label="Até quando (opcional)"><input className="input" type="date" min={f.dia} value={f.repete_ate} onChange={(e) => set("repete_ate", e.target.value)} /></Field>}
        </div>
        <label className="row" style={{ gap: 10, fontSize: 14, alignItems: "flex-start" }}>
          <input type="checkbox" className="switch" checked={f.bloqueia} onChange={(e) => setF((x) => ({ ...x, bloqueia: e.target.checked, bloqueiaMexido: true }))} />
          <span>Ocupa o horário<span className="hint" style={{ display: "block" }}>{f.bloqueia
            ? "Esse horário some dos horários livres: na agenda, para os pacientes e na sua página."
            : "Fica só como lembrete. Dá para marcar sessão por cima."}</span></span>
        </label>
        <Field label="Local (opcional)"><input className="input" value={f.local} maxLength={160} onChange={(e) => set("local", e.target.value)} /></Field>
        <Field label="Notas (opcional)"><textarea className="input" rows={2} maxLength={2000} value={f.notas} onChange={(e) => set("notas", e.target.value)} /></Field>
        <SessoesSob lista={sob} oque="o evento" />
      </fieldset>
    </Drawer>
  );
}
