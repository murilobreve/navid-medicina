import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight, ExternalLink, Lock, Plus } from "lucide-react";
import { useApp } from "../App";
import { api } from "../lib/api";
import { DIAS, DIAS_CURTOS, dm, hm, isoDate, isoMin, monthName, parse, plural, when } from "../lib/format";
import { navigate, onLink } from "../lib/router";
import { Drawer, Field, Loading, PageHead, StatusChip, useAction, useData } from "../components/ui";
import type { Appointment, Block, PatientRow } from "../lib/types";
import { Vazio } from "../components/ui";
import { Icone } from "../components/Desenhos";
import { MeetDaSessao, useSala } from "../components/Meet";
import { WhatsAppDrawer } from "../components/WhatsApp";

const HOUR = 56;
const toMin = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

function monday(d: Date) {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
  return x;
}

export default function Agenda() {
  const { ov } = useApp();
  const now = ov?.agora ?? isoMin(new Date());
  const [start, setStart] = useState(() => monday(parse(now)));
  const end = new Date(start); end.setDate(end.getDate() + 6);
  const { data } = useData<{ sessoes: Appointment[]; bloqueios: Block[] }>(`/appointments?inicio=${isoDate(start)}&fim=${isoDate(end)}`, 30000, true);
  const [novo, setNovo] = useState<{ inicio: string; bloquear?: boolean } | null>(null);
  const [sel, setSel] = useState<Appointment | null>(null);
  const [selBlock, setSelBlock] = useState<Block | null>(null);
  const h = ov?.perfil.horarios;

  const days = useMemo(() => {
    const out: Date[] = [];
    for (let i = 0; i < 7; i++) {
      const d = new Date(start); d.setDate(d.getDate() + i);
      const wd = (d.getDay() + 6) % 7;
      const has = data?.sessoes.some((s) => s.inicio.slice(0, 10) === isoDate(d));
      if ((h?.dias ?? [0, 1, 2, 3, 4]).includes(wd) || has) out.push(d);
    }
    return out;
  }, [start, data, h]);

  if (!ov || !data || !h) return <Loading />;
  const times = data.sessoes.map((s) => toMin(hm(s.inicio)));
  const first = Math.floor(Math.min(toMin(h.inicio), ...times) / 60) * 60;
  const last = Math.ceil(Math.max(toMin(h.fim), ...times.map((t) => t + 60)) / 60) * 60;
  const hours = Array.from({ length: (last - first) / 60 }, (_, i) => first / 60 + i);
  const top = (m: number) => ((m - first) / 60) * HOUR;
  const today = now.slice(0, 10);
  const nowMin = toMin(now.slice(11, 16));
  const title = start.getMonth() === end.getMonth()
    ? `${start.getDate()} a ${end.getDate()} de ${monthName(start.getMonth())}`
    : `${start.getDate()} de ${monthName(start.getMonth())} a ${end.getDate()} de ${monthName(end.getMonth())}`;
  const shift = (n: number) => { const d = new Date(start); d.setDate(d.getDate() + n); setStart(d); };
  const count = data.sessoes.filter((s) => s.status !== "cancelada").length;

  return (
    <>
      <PageHead title="Agenda" sub="Uma semana organizada, um encontro de cada vez." />
      <div className="toolbar-p">
        <div className="row semana-nav">
          <button type="button" className="icon-btn" onClick={() => shift(-7)} aria-label="Semana anterior"><ChevronLeft size={18} /></button>
          <b className="num">{title}</b>
          <button type="button" className="icon-btn" onClick={() => shift(7)} aria-label="Próxima semana"><ChevronRight size={18} /></button>
          {isoDate(start) !== isoDate(monday(parse(now))) && <button type="button" className="btn sm ghost" onClick={() => setStart(monday(parse(now)))}>Esta semana</button>}
          <span className="small muted">{plural(count, "sessão", "sessões")}</span>
        </div>
        <div className="row wrap">
          <button type="button" className="btn" onClick={() => setNovo({ inicio: `${today}T${String(Math.min(19, Math.ceil(nowMin / 60))).padStart(2, "0")}:00`, bloquear: true })}><Lock size={15} />Bloquear horário</button>
          <button type="button" className="btn primary" onClick={() => setNovo({ inicio: `${today}T${String(Math.min(19, Math.ceil(nowMin / 60))).padStart(2, "0")}:00` })}><Plus size={16} />Nova sessão</button>
        </div>
      </div>
      {count === 0 && <section className="card"><Vazio compacto cena="agenda" titulo="Semana sem sessões">Clique num horário livre da grade para marcar, ou use Nova sessão.</Vazio></section>}

      <section className="card flush week-wrap">
        <div className="table-scroll" style={{ maxHeight: "calc(100vh - 250px)" }}>
          <div className="week" style={{ ["--days" as string]: days.length, ["--hour" as string]: `${HOUR}px` }}>
            <div className="dayh" style={{ borderLeft: 0 }} />
            {days.map((d) => (
              <div key={isoDate(d)} className={`dayh ${isoDate(d) === today ? "today" : ""}`}>
                <span className="muted">{DIAS_CURTOS[d.getDay()]}</span><b>{d.getDate()}</b>
              </div>
            ))}
            <div className="hours" style={{ height: hours.length * HOUR }}>
              {hours.map((hr, i) => i > 0 && <span key={hr} style={{ top: i * HOUR }}>{hr}h</span>)}
            </div>
            {days.map((d) => {
              const ds = isoDate(d);
              const wd = (d.getDay() + 6) % 7;
              const working = h.dias.includes(wd);
              return (
                <div key={ds} className="daycol" style={{ height: hours.length * HOUR }}>
                  {!working && <div className="off" style={{ top: 0, height: hours.length * HOUR }} />}
                  {working && toMin(h.inicio) > first && <div className="off" style={{ top: 0, height: top(toMin(h.inicio)) }} />}
                  {working && toMin(h.fim) < last && <div className="off" style={{ top: top(toMin(h.fim)), height: top(last) - top(toMin(h.fim)) }} />}
                  {working && h.intervalo.length === 2 && <div className="off" style={{ top: top(toMin(h.intervalo[0])), height: ((toMin(h.intervalo[1]) - toMin(h.intervalo[0])) / 60) * HOUR }} />}
                  {hours.map((hr) => {
                    const ini = `${ds}T${String(hr).padStart(2, "0")}:00`;
                    return <button key={hr} type="button" className="slot" style={{ top: (hr * 60 - first) / 60 * HOUR, height: HOUR }}
                      data-label={`Marcar ${hr}h`} aria-label={`Marcar ${DIAS[d.getDay()]} ${dm(ds)} às ${hr}h`} onClick={() => setNovo({ inicio: ini })} />;
                  })}
                  {data.bloqueios.filter((b) => b.inicio.slice(0, 10) <= ds && b.fim.slice(0, 10) >= ds).map((b) => {
                    const a = b.inicio.slice(0, 10) === ds ? toMin(hm(b.inicio)) : first;
                    const z = b.fim.slice(0, 10) === ds ? toMin(hm(b.fim)) : last;
                    return <button key={`b${b.id}`} type="button" className="ev block" style={{ top: top(a) + 2, height: ((z - a) / 60) * HOUR - 4 }} onClick={() => setSelBlock(b)}>
                      <b>{b.motivo || "Bloqueado"}</b><span>{hm(b.inicio)} a {hm(b.fim)}</span>
                    </button>;
                  })}
                  {data.sessoes.filter((s) => s.inicio.slice(0, 10) === ds).map((s) => (
                    <button key={s.id} type="button" className={`ev ${s.status}`} style={{ top: top(toMin(hm(s.inicio))) + 2, height: (s.duracao / 60) * HOUR - 4 }} onClick={() => setSel(s)}>
                      <b>{s.nome.split(" ").slice(0, 2).join(" ")}</b>
                      <span>{hm(s.inicio)}{s.sala_espera_em && ["agendada", "confirmada"].includes(s.status) ? ", na sala de espera" : s.primeira && s.status !== "realizada" ? ", primeira vez" : ""}</span>
                    </button>
                  ))}
                  {ds === today && nowMin >= first && nowMin <= last && <div className="now-line" style={{ top: top(nowMin) }} aria-hidden />}
                </div>
              );
            })}
          </div>
        </div>
      </section>

      <div className="daylist">
        {days.map((d) => {
          const ds = isoDate(d);
          const list = data.sessoes.filter((s) => s.inicio.slice(0, 10) === ds);
          return (
            <section key={ds} className="card">
              <div className="card-h"><h2 className="h3">{DIAS[d.getDay()]}, {d.getDate()}{ds === today ? " (hoje)" : ""}</h2>
                <button type="button" className="btn sm" onClick={() => setNovo({ inicio: `${ds}T${h.inicio}` })}><Plus size={14} />Marcar</button></div>
              {list.length === 0 ? <p className="small muted">Nada marcado.</p> : (
                <ul className="list">
                  {list.map((s) => (
                    <li key={s.id} className={["realizada", "cancelada", "faltou"].includes(s.status) ? "done" : ""} onClick={() => setSel(s)} style={{ cursor: "pointer" }}>
                      <span className="time">{hm(s.inicio)}</span><span className="grow ellipsis">{s.nome}</span><StatusChip s={s.status} />
                    </li>
                  ))}
                </ul>
              )}
            </section>
          );
        })}
      </div>

      <div className="legend">
        <span><i style={{ background: "var(--graphite)" }} />Confirmada</span>
        <span><i style={{ border: "1.5px dashed var(--ink)" }} />A confirmar</span>
        <span><i style={{ background: "var(--brand)" }} />Em andamento</span>
        <span><i style={{ background: "var(--surface-2)", border: "1px solid var(--line)" }} />Realizada</span>
        <span><i className="" style={{ background: "repeating-linear-gradient(135deg, var(--line-soft) 0 3px, transparent 3px 6px)", border: "1px solid var(--line)" }} />Fora do horário ou bloqueado</span>
      </div>

      {novo && <NewSession inicio={novo.inicio} bloquear={novo.bloquear} onClose={() => setNovo(null)} />}
      {sel && <SessionDrawer appt={data.sessoes.find((s) => s.id === sel.id) ?? sel} now={now} onClose={() => setSel(null)} />}
      {selBlock && <BlockDrawer b={selBlock} onClose={() => setSelBlock(null)} />}
    </>
  );
}

export function NewSession({ inicio, bloquear, patientId, onClose }: { inicio: string; bloquear?: boolean; patientId?: number; onClose: () => void }) {
  const { data: pts } = useData<PatientRow[]>("/patients");
  const { ov } = useApp();
  const act = useAction();
  const [mode, setMode] = useState<"sessao" | "bloqueio">(bloquear ? "bloqueio" : "sessao");
  const [pid, setPid] = useState<number | "">(patientId ?? "");
  const [dia, setDia] = useState(inicio.slice(0, 10));
  const [hora, setHora] = useState(inicio.slice(11, 16));
  const [fim, setFim] = useState(`${String(Math.min(23, Number(inicio.slice(11, 13)) + 1)).padStart(2, "0")}:00`);
  const [rep, setRep] = useState(1);
  const [motivo, setMotivo] = useState("");
  const ativos = (pts ?? []).filter((p) => p.status === "ativo");
  const p = ativos.find((x) => x.id === pid);
  const completo = !!dia && !!hora && (mode === "sessao" ? !!pid : !!fim && fim > hora);

  const save = async () => {
    if (!completo) return;
    if (mode === "sessao") {
      const r = await act(() => api.post("/appointments", { patient_id: pid, inicio: `${dia}T${hora}`, repetir: rep }),
        rep > 1 ? `Sessões marcadas para ${p?.nome}.` : `Sessão marcada para ${p?.nome}.`);
      if (r) onClose();
    } else {
      const r = await act(() => api.post("/blocks", { inicio: `${dia}T${hora}`, fim: `${dia}T${fim}`, motivo }), "Horário bloqueado.");
      if (r) onClose();
    }
  };

  return (
    <Drawer title={mode === "sessao" ? "Nova sessão" : "Bloquear horário"} sub={dia && hora ? when(`${dia}T${hora}`, ov?.agora ?? isoMin(new Date())) : "Escolha o dia e o horário"} onClose={onClose}
      footer={<><button type="button" className="btn ghost" onClick={onClose}>Cancelar</button>
        <button type="button" className="btn primary" disabled={!completo} onClick={save}>{mode === "sessao" ? (rep > 1 ? `Marcar ${rep} sessões` : "Marcar sessão") : "Bloquear"}</button></>}>
      {!patientId && (
        <div className="toggle-row" role="group" aria-label="O que fazer">
          <button type="button" className={`opt ${mode === "sessao" ? "on" : ""}`} onClick={() => setMode("sessao")}>Sessão</button>
          <button type="button" className={`opt ${mode === "bloqueio" ? "on" : ""}`} onClick={() => setMode("bloqueio")}>Bloqueio</button>
        </div>
      )}
      <div className="form">
        {mode === "sessao" && (
          <Field label="Paciente">
            <select className="input" value={pid} onChange={(e) => setPid(Number(e.target.value) || "")} autoFocus>
              <option value="">Escolha o paciente</option>
              {ativos.map((x) => <option key={x.id} value={x.id}>{x.nome}</option>)}
            </select>
          </Field>
        )}
        <div className="two">
          <Field label="Dia"><input className="input" type="date" value={dia} onChange={(e) => setDia(e.target.value)} /></Field>
          <Field label={mode === "sessao" ? "Horário" : "Das"}><input className="input" type="time" step={900} value={hora} onChange={(e) => setHora(e.target.value)} /></Field>
        </div>
        {mode === "sessao" ? (
          <Field label="Repetir" hint={p ? `${p.frequencia === "quinzenal" ? "A cada 2 semanas" : p.frequencia === "mensal" ? "A cada 4 semanas" : "Toda semana"}, no mesmo horário. Uma cobrança de ${p.valor.toLocaleString("pt-BR", { style: "currency", currency: "BRL" })} por sessão.` : undefined}>
            <select className="input" value={rep} onChange={(e) => setRep(Number(e.target.value))}>
              <option value={1}>Só esta sessão</option>
              <option value={4}>4 sessões</option>
              <option value={8}>8 sessões</option>
              <option value={12}>12 sessões</option>
            </select>
          </Field>
        ) : (
          <>
            <Field label="Até"><input className="input" type="time" step={900} value={fim} onChange={(e) => setFim(e.target.value)} /></Field>
            <Field label="Motivo (opcional)"><input className="input" value={motivo} placeholder="Supervisão, consulta médica, férias" onChange={(e) => setMotivo(e.target.value)} /></Field>
          </>
        )}
      </div>
      {mode === "sessao" && <p className="small muted">O paciente recebe a confirmação no WhatsApp e o lembrete 24 horas antes, com o link da sala.</p>}
    </Drawer>
  );
}

export function SessionDrawer({ appt, now, onClose }: { appt: Appointment; now: string; onClose: () => void }) {
  const act = useAction();
  const { ov } = useApp();
  const [remarcar, setRemarcar] = useState(false);
  const [desmarcar, setDesmarcar] = useState(false);
  const [dia, setDia] = useState(appt.inicio.slice(0, 10));
  const [hora, setHora] = useState(appt.inicio.slice(11, 16));
  const live = ["agendada", "confirmada", "andamento"].includes(appt.status);
  const started = appt.inicio <= now;
  const limite = ov?.perfil.antecedencia_cancelamento ?? 24;
  const go = async (fn: () => Promise<unknown>, msg: string) => { if (await act(fn, msg)) onClose(); };
  // where the session happens (Navid's room or Meet), and the WhatsApp message in place of this window while it is open
  const { data: sala } = useSala(live ? appt.id : null);
  const meet = sala?.sala.tipo === "meet" ? sala.sala.link : null;
  const [zap, setZap] = useState(false);
  if (zap) return <WhatsAppDrawer pid={appt.patient_id} sessao={appt.id} onClose={() => setZap(false)} />;

  return (
    <Drawer title={appt.nome} sub={`${when(appt.inicio, now)}, ${appt.duracao} min`} onClose={onClose}
      footer={<a className="btn" href={`/pacientes/${appt.patient_id}`} onClick={onLink(`/pacientes/${appt.patient_id}`)}>Abrir prontuário</a>}>
      <div className="row wrap"><StatusChip s={appt.status} primeira={appt.primeira} />
        {appt.sala_espera_em && live && <span className="chip brand"><i className="d" />Na sala de espera desde {hm(appt.sala_espera_em)}</span>}
        {appt.confirmada_em && <span className="small muted">Confirmada {when(appt.confirmada_em, now)}</span>}</div>
      {live && (
        <div className="col" style={{ gap: 8 }}>
          {appt.inicio.slice(0, 10) === now.slice(0, 10) && (meet ? (
            <div className="row wrap" style={{ gap: 8 }}>
              <a className="btn primary lg grow" href={meet} target="_blank" rel="noopener noreferrer"><ExternalLink size={16} />Abrir o Meet</a>
              <button type="button" className="btn lg grow" onClick={() => navigate(`/sala/${appt.id}`)}>{appt.status === "andamento" ? "Voltar para as anotações" : "Anotações da sessão"}</button>
            </div>
          ) : (
            <button type="button" className="btn primary lg" onClick={() => navigate(`/sala/${appt.id}`)}>{appt.status === "andamento" ? "Voltar para a sala" : "Entrar na sala"}</button>
          ))}
          {sala && <MeetDaSessao s={sala} onWhatsapp={() => setZap(true)} />}
          {appt.inicio.slice(0, 10) === now.slice(0, 10) && !appt.iniciada_em && appt.status !== "andamento" && (
            <button type="button" className="btn" onClick={() => go(() => api.post(`/appointments/${appt.id}/iniciar`), "Sessão iniciada. A evolução dela já está aberta no prontuário.")}>Iniciar sessão, sem a sala de vídeo</button>
          )}
          {!meet && <button type="button" className="btn" onClick={() => setZap(true)}><Icone nome="contato-whatsapp" size={16} />Enviar mensagem no WhatsApp</button>}
          {appt.status === "agendada" && <button type="button" className="btn" onClick={() => go(() => api.patch(`/appointments/${appt.id}`, { status: "confirmada" }), "Sessão confirmada.")}>Marcar como confirmada</button>}
          {!remarcar ? <button type="button" className="btn" onClick={() => setRemarcar(true)}>Remarcar</button> : (
            <div className="card col" style={{ gap: 10 }}>
              <div className="form"><div className="two">
                <Field label="Novo dia"><input className="input" type="date" value={dia} onChange={(e) => setDia(e.target.value)} /></Field>
                <Field label="Horário"><input className="input" type="time" step={900} value={hora} onChange={(e) => setHora(e.target.value)} /></Field>
              </div></div>
              <div className="row"><button type="button" className="btn primary sm" disabled={!dia || !hora} onClick={() => go(() => api.patch(`/appointments/${appt.id}`, { inicio: `${dia}T${hora}` }), "Sessão remarcada. O paciente foi avisado.")}>Remarcar e avisar</button>
                <button type="button" className="btn ghost sm" onClick={() => setRemarcar(false)}>Cancelar</button></div>
            </div>
          )}
          {started && appt.status !== "andamento" && <button type="button" className="btn" onClick={() => go(() => api.patch(`/appointments/${appt.id}`, { status: "faltou" }), "Falta registrada.")}>Registrar falta</button>}
          {!desmarcar ? <button type="button" className="btn danger" onClick={() => setDesmarcar(true)}>Desmarcar</button> : (
            <div className="confirm">
              <span className="small">Desmarcar a sessão de {appt.nome}? A cobrança dela é cancelada. Se a lista de espera estiver ligada, o horário é oferecido para a próxima pessoa.</span>
              <div className="row"><button type="button" className="btn sm danger" onClick={() => go(() => api.patch(`/appointments/${appt.id}`, { status: "cancelada", por: "psi" }), "Sessão desmarcada.")}>Desmarcar sessão</button>
                <button type="button" className="btn sm ghost" onClick={() => setDesmarcar(false)}>Manter</button></div>
            </div>
          )}
          <p className="tiny muted">Pela sua regra, quando o paciente desmarca com menos de {limite} horas a sessão continua cobrada.</p>
        </div>
      )}
      {appt.status === "realizada" && <p className="muted small">Sessão realizada{appt.encerrada_em ? `, encerrada às ${hm(appt.encerrada_em)}` : ""}. A evolução está no prontuário.</p>}
      {appt.status === "cancelada" && <p className="muted small">Sessão desmarcada.</p>}
    </Drawer>
  );
}

function BlockDrawer({ b, onClose }: { b: Block; onClose: () => void }) {
  const act = useAction();
  return (
    <Drawer title={b.motivo || "Horário bloqueado"} sub={`${dm(b.inicio)}, ${hm(b.inicio)} a ${hm(b.fim)}`} onClose={onClose}
      footer={<button type="button" className="btn primary" onClick={async () => { if (await act(() => api.del(`/blocks/${b.id}`), "Horário liberado.")) onClose(); }}>Liberar horário</button>}>
      <p className="muted">Enquanto bloqueado, esse horário não aparece livre para marcar.</p>
    </Drawer>
  );
}
