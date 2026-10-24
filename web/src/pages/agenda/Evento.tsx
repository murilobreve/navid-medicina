/** An event of the psychologist's own on the agenda: personal, the consultório's or a reminder; a time of day or the
 *  whole day; repeating or not. One that "ocupa o horário" takes the time away from the free lists (the patients' and
 *  the site's too) and warns when a session is booked over it. */
import { useEffect, useState } from "react";
import { Bell, Building2, User } from "lucide-react";
import { api } from "../../lib/api";
import { dm } from "../../lib/format";
import { Drawer, Field, Loading, useAction, useData, useToast } from "../../components/ui";
import type { EventoSalvo, Repete, TipoEvento } from "../../lib/types";
import { DIAS_SEG, TipoNovo, diaSeg } from "./comum";

export const TIPOS: [TipoEvento, string][] = [["pessoal", "Pessoal"], ["consultorio", "Da clínica"], ["lembrete", "Lembrete"]];
const REPETE: [Repete, string][] = [["", "Não repete"], ["semanal", "Toda semana"], ["quinzenal", "A cada 15 dias"], ["mensal", "Todo mês"]];

export function IconeEvento({ tipo, size = 13 }: { tipo: TipoEvento; size?: number }) {
  if (tipo === "lembrete") return <Bell size={size} aria-hidden />;
  if (tipo === "consultorio") return <Building2 size={size} aria-hidden />;
  return <User size={size} aria-hidden />;
}

type Form = { titulo: string; tipo: TipoEvento; dia_todo: boolean; dia: string; ate_dia: string; das: string; ate: string; bloqueia: boolean;
  bloqueiaMexido: boolean; repete: Repete; repete_ate: string; local: string; notas: string };

const mais1h = (h: string) => `${String(Math.min(23, Number(h.slice(0, 2)) + 1)).padStart(2, "0")}:${h.slice(3, 5)}`;

/** `id`: edit that event; else a new one at `inicio` (YYYY-MM-DDTHH:MM). `dia`: the occurrence clicked, to take only it out.
 *  `onTrocar`: a new one shows the Sessão/Evento/Bloqueio tabs and goes back to the session's window with the time chosen. */
export function EventoDrawer({ id, inicio, dia, onClose, onTrocar }: { id?: number; inicio?: string; dia?: string; onClose: () => void;
  onTrocar?: (modo: "sessao" | "bloqueio", inicio: string) => void }) {
  const { data: ev } = useData<EventoSalvo>(id ? `/eventos/${id}` : null);
  const act = useAction();
  const toast = useToast();
  const ini = inicio ?? "";
  const [f, setF] = useState<Form>({ titulo: "", tipo: "pessoal", dia_todo: false, dia: ini.slice(0, 10), ate_dia: ini.slice(0, 10),
    das: ini.slice(11, 16) || "09:00", ate: mais1h(ini.slice(11, 16) || "09:00"), bloqueia: true, bloqueiaMexido: false, repete: "", repete_ate: "", local: "", notas: "" });
  const [apagar, setApagar] = useState(false);
  useEffect(() => {
    if (!ev) return;
    setF({ titulo: ev.titulo, tipo: ev.tipo, dia_todo: ev.dia_todo, dia: ev.inicio.slice(0, 10), ate_dia: (ev.fim ?? ev.inicio).slice(0, 10),
      das: ev.dia_todo ? "09:00" : ev.inicio.slice(11, 16), ate: ev.dia_todo ? "10:00" : (ev.fim ?? "").slice(11, 16) || mais1h(ev.inicio.slice(11, 16)),
      bloqueia: ev.bloqueia, bloqueiaMexido: true, repete: ev.repete, repete_ate: ev.repete_ate ?? "", local: ev.local, notas: ev.notas });
  }, [ev]);
  if (id && !ev) return <Drawer title="Evento" onClose={onClose}><Loading /></Drawer>;
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((x) => ({ ...x, [k]: v }));
  const setTipo = (t: TipoEvento) => setF((x) => ({ ...x, tipo: t, bloqueia: x.bloqueiaMexido ? x.bloqueia : t !== "lembrete" }));
  const valido = !!f.titulo.trim() && !!f.dia && (f.dia_todo ? f.ate_dia >= f.dia : !!f.das && !!f.ate && f.ate > f.das);
  const corpo = () => ({ titulo: f.titulo, tipo: f.tipo, dia_todo: f.dia_todo, bloqueia: f.bloqueia, repete: f.repete, repete_ate: f.repete ? f.repete_ate || null : null,
    local: f.local, notas: f.notas, inicio: f.dia_todo ? f.dia : `${f.dia}T${f.das}`, fim: f.dia_todo ? f.ate_dia : `${f.dia}T${f.ate}` });

  const salvar = async () => {
    if (!valido) return;
    const r = await act(() => id ? api.put<{ sessoes: { nome: string; inicio: string }[] }>(`/eventos/${id}`, corpo()) : api.post<{ sessoes: { nome: string; inicio: string }[] }>("/eventos", corpo()));
    if (!r) return;
    if (r.sessoes.length) {
      const nomes = r.sessoes.slice(0, 3).map((s) => `${s.nome.split(" ")[0]} em ${dm(s.inicio)}`).join(", ");
      toast(`Evento salvo. ${r.sessoes.length === 1 ? "Uma sessão já marcada cai" : `${r.sessoes.length} sessões já marcadas caem`} nele: ${nomes}. As sugestões da agenda mostram como remarcar.`, true);
    } else toast(id ? "Evento atualizado." : "Evento na agenda.");
    onClose();
  };
  const remover = async (so: boolean) => {
    if (await act(() => api.del(`/eventos/${id}${so && dia ? `?dia=${dia}` : ""}`), so ? "Esse dia saiu da agenda." : "Evento apagado.")) onClose();
  };

  return (
    <Drawer title={id ? "Evento" : "Novo evento"} sub={f.dia ? `${DIAS_SEG[diaSeg(f.dia)]}, ${dm(f.dia)}` : undefined} onClose={onClose}
      footer={<>
        {id && !apagar && <button type="button" className="btn danger" style={{ marginRight: "auto" }} onClick={() => setApagar(true)}>Apagar</button>}
        <button type="button" className="btn ghost" onClick={onClose}>Cancelar</button>
        <button type="button" className="btn primary" disabled={!valido} onClick={salvar}>{id ? "Salvar" : "Pôr na agenda"}</button></>}>
      {apagar && (
        <div className="confirm">
          <span className="small">{f.repete ? `Apagar ${f.titulo}? Ele se repete: dá para tirar só o dia ${dia ? dm(dia) : ""} ou a série inteira.` : `Apagar ${f.titulo} da agenda?`}</span>
          <div className="row wrap">
            {f.repete && dia && <button type="button" className="btn sm danger" onClick={() => remover(true)}>Só este dia</button>}
            <button type="button" className="btn sm danger" onClick={() => remover(false)}>{f.repete ? "A série inteira" : "Apagar"}</button>
            <button type="button" className="btn sm ghost" onClick={() => setApagar(false)}>Manter</button>
          </div>
        </div>
      )}
      {!id && onTrocar && <TipoNovo modo="evento" onEscolher={(m) => { if (m !== "evento") onTrocar(m, `${f.dia}T${f.dia_todo ? ini.slice(11, 16) || "09:00" : f.das}`); }} />}
      <div className="form">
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
              <Field label="Até"><input className="input" type="time" step={900} value={f.ate} onChange={(e) => set("ate", e.target.value)} /></Field>
            </div>
          </>
        )}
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
      </div>
      {id && f.repete && <p className="tiny muted">Mudar aqui muda todas as repetições.</p>}
    </Drawer>
  );
}
