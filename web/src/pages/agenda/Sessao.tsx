/** The windows of a session: booking one (with the suggested times and what each date of the series will meet),
 *  a booked session, and a blocked time. Agenda.tsx re-exports NewSession and SessionDrawer (Patient.tsx uses them). */
import { useEffect, useState } from "react";
import { ExternalLink } from "lucide-react";
import { useAcesso, useApp } from "../../App";
import { api } from "../../lib/api";
import { dm, hm, isoMin, when } from "../../lib/format";
import { navigate, onLink } from "../../lib/router";
import { changed, Drawer, Field, StatusChip, useAction, useData, useToast } from "../../components/ui";
import { Icone } from "../../components/Desenhos";
import { MeetDaSessao, useSala } from "../../components/Meet";
import { WhatsAppDrawer } from "../../components/WhatsApp";
import type { Appointment, Block, Conferencia, Horario, Melhores, PatientRow } from "../../lib/types";
import { HorarioBotao, Motivos, quandoTxt } from "./comum";

const REPETIR: [number, string][] = [[1, "Só esta sessão"], [4, "4 sessões"], [8, "8 sessões"], [12, "12 sessões"], [26, "26 sessões"]];
const PASSO: Record<string, string> = { semanal: "Toda semana", quinzenal: "A cada 2 semanas", mensal: "A cada 4 semanas" };

/** The suggested times for a patient: the usual one first (its next free date), then the best by the agenda's rules. */
function sugeridos(mel: Melhores | null): Horario[] {
  if (!mel) return [];
  const out: Horario[] = [];
  const f = mel.fixo;
  if (f?.proxima_livre) out.push({ inicio: f.proxima_livre, pontos: 999, motivos: [`Horário de sempre: ${f.texto}`], avisos: [], texto: quandoTxt(f.proxima_livre), fixo: f.texto });
  for (const h of mel.melhores) if (!out.some((x) => x.inicio === h.inicio)) out.push(h);
  return out.slice(0, 5);
}

export function NewSession({ inicio, bloquear, patientId, onClose, onEvento }: { inicio: string; bloquear?: boolean; patientId?: number; onClose: () => void; onEvento?: (inicio: string) => void }) {
  const { data: pts } = useData<PatientRow[]>("/patients");
  const { ov } = useApp();
  const act = useAction();
  const toast = useToast();
  const [mode, setMode] = useState<"sessao" | "bloqueio">(bloquear ? "bloqueio" : "sessao");
  const [pid, setPid] = useState<number | "">(patientId ?? "");
  const [dia, setDia] = useState(inicio.slice(0, 10));
  const [hora, setHora] = useState(inicio.slice(11, 16));
  const [ateDia, setAteDia] = useState(inicio.slice(0, 10));
  const [fim, setFim] = useState(`${String(Math.min(23, Number(inicio.slice(11, 13)) + 1)).padStart(2, "0")}:00`);
  const [rep, setRep] = useState(1);
  const [motivo, setMotivo] = useState("");
  const [forcar, setForcar] = useState(false);
  const [pularFeriados, setPularFeriados] = useState<boolean | null>(null);
  const [conf, setConf] = useState<Conferencia | null>(null);
  const ativos = (pts ?? []).filter((p) => p.status === "ativo");
  const p = ativos.find((x) => x.id === pid);
  // from the week that was open (a time clicked three weeks ahead suggests that week), never before today
  const { data: mel } = useData<Melhores>(mode === "sessao" && pid ? `/agenda/melhores?patient_id=${pid}&n=4&perto=${inicio.slice(0, 10)}` : null);
  const sug = sugeridos(mel);
  const quando = dia && hora ? `${dia}T${hora}` : "";

  // what each date of the series will meet, checked as the choice changes
  useEffect(() => {
    setForcar(false);
    if (mode !== "sessao" || !pid || !quando) { setConf(null); return; }
    let vivo = true;
    const t = window.setTimeout(() => {
      api.post<Conferencia>("/agenda/conferir", { patient_id: pid, inicio: quando, repetir: rep }).then((c) => { if (vivo) setConf(c); }, () => { if (vivo) setConf(null); });
    }, 250);
    return () => { vivo = false; window.clearTimeout(t); };
  }, [mode, pid, quando, rep]);

  const primeira = conf?.datas[0];
  const resto = conf?.datas.slice(1) ?? [];
  const pular = pularFeriados ?? conf?.feriados_fora ?? true;
  const firmes = resto.filter((d) => d.firme);
  const brandas = resto.filter((d) => !d.firme && d.tipo);
  const feriados = resto.filter((d) => !d.tipo && d.feriado);
  const primeiraBranda = !!primeira && !primeira.firme && !!primeira.tipo;
  const vaoSer = conf ? 1 + resto.filter((d) => !d.firme && !(d.tipo && !forcar) && !(!d.tipo && d.feriado && pular)).length : rep;
  const bloqueado = mode === "sessao" && (!!primeira?.firme || (primeiraBranda && !forcar));
  const completo = !!dia && !!hora && (mode === "sessao" ? !!pid : !!fim && `${ateDia}T${fim}` > `${dia}T${hora}`);

  const save = async () => {
    if (!completo || bloqueado) return;
    if (mode === "sessao") {
      const r = await act(() => api.post<{ ids: number[]; puladas: { inicio: string; motivo: string }[] }>("/appointments",
        { patient_id: pid, inicio: quando, repetir: rep, forcar, pular_feriados: pular }));
      if (r) {
        const n = r.ids.length;
        const fora = r.puladas.length ? ` ${r.puladas.length === 1 ? "1 data ficou" : `${r.puladas.length} datas ficaram`} de fora.` : "";
        toast(`${n > 1 ? `${n} sessões marcadas` : "Sessão marcada"} para ${p?.nome}.${fora}`);
        onClose();
      }
    } else {
      const r = await act(() => api.post<{ id: number; sessoes: { nome: string; inicio: string }[] }>("/blocks", { inicio: quando, fim: `${ateDia}T${fim}`, motivo }));
      if (r) {
        toast(r.sessoes.length ? `Horário bloqueado. Atenção: ${r.sessoes.map((s) => `${s.nome.split(" ")[0]} (${dm(s.inicio)}, ${hm(s.inicio)})`).join(", ")} continua marcado nesse período.` : "Horário bloqueado.", !!r.sessoes.length);
        onClose();
      }
    }
  };

  // "14/10, 21/10 e 28/10 (Pilates)" when it is the same thing every time; each with its own reason otherwise
  const lista = (ds: typeof resto) => {
    const motivo = (d: (typeof resto)[number]) => d.motivo ?? d.feriado ?? "";
    const datas = (xs: typeof resto) => xs.length === 1 ? dm(xs[0].inicio) : `${xs.slice(0, -1).map((d) => dm(d.inicio)).join(", ")} e ${dm(xs[xs.length - 1].inicio)}`;
    if (ds.length > 1 && ds.every((d) => motivo(d) === motivo(ds[0]))) return `${datas(ds)}${motivo(ds[0]) ? ` (${motivo(ds[0])})` : ""}`;
    return ds.map((d) => `${dm(d.inicio)}${motivo(d) ? ` (${motivo(d)})` : ""}`).join(", ");
  };
  const mesmoMotivo = brandas.length > 0 && !!primeira && brandas.every((d) => d.motivo === primeira.motivo);
  return (
    <Drawer title={mode === "sessao" ? "Nova sessão" : "Bloquear horário"} sub={quando ? when(quando, ov?.agora ?? isoMin(new Date())) : "Escolha o dia e o horário"} onClose={onClose}
      footer={<><button type="button" className="btn ghost" onClick={onClose}>Cancelar</button>
        <button type="button" className="btn primary" disabled={!completo || bloqueado} onClick={save}>{mode === "sessao" ? (vaoSer > 1 ? `Marcar ${vaoSer} sessões` : "Marcar sessão") : "Bloquear"}</button></>}>
      {!patientId && (
        <div className="toggle-row" role="group" aria-label="O que fazer">
          <button type="button" className={`opt ${mode === "sessao" ? "on" : ""}`} onClick={() => setMode("sessao")}>Sessão</button>
          {onEvento && <button type="button" className="opt" onClick={() => onEvento(quando || inicio)}>Evento</button>}
          <button type="button" className={`opt ${mode === "bloqueio" ? "on" : ""}`} onClick={() => setMode("bloqueio")}>Bloqueio</button>
        </div>
      )}
      <div className="form">
        {mode === "sessao" && (
          <Field label="Paciente">
            <select className="input" value={pid} onChange={(e) => setPid(Number(e.target.value) || "")} autoFocus={!patientId}>
              <option value="">Escolha o paciente</option>
              {ativos.map((x) => <option key={x.id} value={x.id}>{x.nome}</option>)}
            </select>
          </Field>
        )}
        {mode === "sessao" && pid !== "" && (
          <div className="field">
            <span>Horários sugeridos</span>
            {!mel ? <span className="small faint">Procurando os melhores horários.</span> : sug.length === 0 ? (
              <span className="small faint">Nenhum horário livre nas próximas duas semanas. Escolha abaixo.</span>
            ) : (
              <div className="ag-horas" role="group" aria-label="Horários sugeridos">
                {sug.map((h) => <HorarioBotao key={h.inicio} h={h} on={h.inicio === quando} onClick={() => { setDia(h.inicio.slice(0, 10)); setHora(h.inicio.slice(11, 16)); }} />)}
              </div>
            )}
            {sug.find((h) => h.inicio === quando) && <Motivos h={sug.find((h) => h.inicio === quando)!} compacto />}
          </div>
        )}
        <div className="two">
          <Field label="Dia"><input className="input" type="date" value={dia} onChange={(e) => { setDia(e.target.value); if (ateDia < e.target.value) setAteDia(e.target.value); }} /></Field>
          <Field label={mode === "sessao" ? "Horário" : "Das"}><input className="input" type="time" step={900} value={hora} onChange={(e) => setHora(e.target.value)} /></Field>
        </div>
        {mode === "sessao" ? (
          <Field label="Repetir" hint={p ? `${PASSO[p.frequencia] ?? "Toda semana"}, no mesmo horário. Uma cobrança de ${(p.valor_cobranca ?? p.valor).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })} por sessão${p.convenio_nome ? `, paga pelo convênio ${p.convenio_nome}` : ""}.` : undefined}>
            <select className="input" value={rep} onChange={(e) => setRep(Number(e.target.value))}>
              {REPETIR.map(([n, l]) => <option key={n} value={n}>{l}</option>)}
            </select>
          </Field>
        ) : (
          <>
            <div className="two">
              <Field label="Até o dia"><input className="input" type="date" min={dia} value={ateDia} onChange={(e) => setAteDia(e.target.value)} /></Field>
              <Field label="Até as"><input className="input" type="time" step={900} value={fim} onChange={(e) => setFim(e.target.value)} /></Field>
            </div>
            <Field label="Motivo (opcional)"><input className="input" value={motivo} placeholder="Supervisão, consulta médica, férias" onChange={(e) => setMotivo(e.target.value)} /></Field>
          </>
        )}
      </div>
      {mode === "sessao" && conf && primeira && (
        <div className="ag-conferir" aria-live="polite">
          {primeira.firme && <p className="note ag-ruim" role="alert">Esse horário já está ocupado: {primeira.motivo}. Escolha outro.</p>}
          {primeiraBranda && (
            <label className="note row" style={{ gap: 10, alignItems: "flex-start" }}>
              <input type="checkbox" checked={forcar} onChange={(e) => setForcar(e.target.checked)} style={{ marginTop: 3 }} />
              <span>Nesse horário: {primeira.motivo}{mesmoMotivo ? `, que se repete nas outras ${brandas.length === 1 ? "data" : `${brandas.length} datas`}` : ""}. <b>Marcar mesmo assim</b>
                {brandas.length && !mesmoMotivo ? `, também em ${lista(brandas)}` : ""}.</span>
            </label>
          )}
          {!primeiraBranda && brandas.length > 0 && (
            <label className="note row" style={{ gap: 10, alignItems: "flex-start" }}>
              <input type="checkbox" checked={forcar} onChange={(e) => setForcar(e.target.checked)} style={{ marginTop: 3 }} />
              <span>{brandas.length === 1 ? "Uma data cai" : `${brandas.length} datas caem`} num evento seu ou num pedido reservado: {lista(brandas)}. <b>Marcar mesmo assim</b> nessas datas.</span>
            </label>
          )}
          {feriados.length > 0 && (
            <label className="row small" style={{ gap: 10, alignItems: "flex-start" }}>
              <input type="checkbox" checked={pular} onChange={(e) => setPularFeriados(e.target.checked)} style={{ marginTop: 3 }} />
              <span>Pular os feriados: {lista(feriados)}.</span>
            </label>
          )}
          {firmes.length > 0 && <p className="small ag-fora"><b>{firmes.length === 1 ? "Fica de fora" : `Ficam de fora ${firmes.length} datas`}</b>, já {firmes.length === 1 ? "ocupada" : "ocupadas"}: {lista(firmes)}.</p>}
          {primeira.fora_do_expediente && !primeira.firme && <p className="small muted">Esse horário está fora do seu horário de atendimento.</p>}
          {!primeira.firme && rep > 1 && <p className="small muted">{vaoSer === rep ? `As ${rep} datas estão livres.` : `${vaoSer === 1 ? "Vai ser marcada 1" : `Vão ser marcadas ${vaoSer}`} das ${rep} sessões.`}</p>}
        </div>
      )}
      {mode === "sessao" && <p className="small muted">O paciente recebe a confirmação no WhatsApp e o lembrete 24 horas antes, com o link da sala.</p>}
    </Drawer>
  );
}

export function SessionDrawer({ appt, now, onClose }: { appt: Appointment; now: string; onClose: () => void }) {
  const act = useAction();
  const toast = useToast();
  const { ov } = useApp();
  const [remarcar, setRemarcar] = useState(false);
  const [desmarcar, setDesmarcar] = useState(false);
  const [dia, setDia] = useState(appt.inicio.slice(0, 10));
  const [hora, setHora] = useState(appt.inicio.slice(11, 16));
  const [aviso, setAviso] = useState<string | null>(null);
  const live = ["agendada", "confirmada", "andamento"].includes(appt.status);
  const started = appt.inicio <= now;
  // a member of the team: the room only with clinical access; moving and cancelling with the agenda's switch
  const acesso = useAcesso();
  const clin = acesso.clinico(appt.patient_id), editar = acesso.pode("agenda_editar"), confirmar = editar || acesso.pode("agenda_confirmar");
  const verPac = acesso.pode("pacientes_ver") || clin;
  const limite = ov?.perfil.antecedencia_cancelamento ?? 24;
  const go = async (fn: () => Promise<unknown>, msg: string) => { if (await act(fn, msg)) onClose(); };
  // near the session's own week, not from today: a session two weeks ahead moves within its week
  const { data: mel } = useData<Melhores>(remarcar ? `/agenda/melhores?patient_id=${appt.patient_id}&ignorar=${appt.id}&n=4&perto=${appt.inicio.slice(0, 10)}` : null);
  // where the session happens (Navid's room or Meet), and the WhatsApp message in place of this window while it is open
  const { data: sala } = useSala(live ? appt.id : null);
  const meet = sala?.sala.tipo === "meet" ? sala.sala.link : null;
  const [zap, setZap] = useState(false);
  if (zap) return <WhatsAppDrawer pid={appt.patient_id} sessao={appt.id} onClose={() => setZap(false)} />;

  const mudar = async (forcar = false) => {
    try {
      await api.patch(`/appointments/${appt.id}`, { inicio: `${dia}T${hora}`, forcar });
      toast("Sessão remarcada. O paciente foi avisado.");
      changed();
      onClose();
    } catch (e) {
      const m = (e as Error).message;
      if (m.includes("mesmo assim")) setAviso(m); else toast(m, true);
    }
  };
  const sug = sugeridos(mel ?? null).filter((h) => h.inicio !== appt.inicio);

  return (
    <Drawer title={appt.nome} sub={`${when(appt.inicio, now)}, ${appt.duracao} min`} onClose={onClose}
      footer={verPac ? <a className="btn" href={`/pacientes/${appt.patient_id}`} onClick={onLink(`/pacientes/${appt.patient_id}`)}>{clin ? "Abrir prontuário" : "Abrir cadastro"}</a> : undefined}>
      <div className="row wrap"><StatusChip s={appt.status} primeira={appt.primeira} />
        {appt.sala_espera_em && live && <span className="chip brand"><i className="d" />Na sala de espera desde {hm(appt.sala_espera_em)}</span>}
        {appt.confirmada_em && <span className="small muted">Confirmada {when(appt.confirmada_em, now)}</span>}</div>
      {live && (
        <div className="col" style={{ gap: 8 }}>
          {clin && appt.inicio.slice(0, 10) === now.slice(0, 10) && (meet ? (
            <div className="row wrap" style={{ gap: 8 }}>
              <a className="btn primary lg grow" href={meet} target="_blank" rel="noopener noreferrer"><ExternalLink size={16} />Abrir o Meet</a>
              <button type="button" className="btn lg grow" onClick={() => navigate(`/sala/${appt.id}`)}>{appt.status === "andamento" ? "Voltar para as anotações" : "Anotações da sessão"}</button>
            </div>
          ) : (
            <button type="button" className="btn primary lg" onClick={() => navigate(`/sala/${appt.id}`)}>{appt.status === "andamento" ? "Voltar para a sala" : "Entrar na sala"}</button>
          ))}
          {sala && <MeetDaSessao s={sala} onWhatsapp={() => setZap(true)} />}
          {clin && appt.inicio.slice(0, 10) === now.slice(0, 10) && !appt.iniciada_em && appt.status !== "andamento" && (
            <button type="button" className="btn" onClick={() => go(() => api.post(`/appointments/${appt.id}/iniciar`), "Sessão iniciada. A evolução dela já está aberta no prontuário.")}>Iniciar sessão, sem a sala de vídeo</button>
          )}
          {!meet && (confirmar || acesso.pode("pacientes_ver")) && <button type="button" className="btn" onClick={() => setZap(true)}><Icone nome="contato-whatsapp" size={16} />Enviar mensagem no WhatsApp</button>}
          {appt.status === "agendada" && confirmar && <button type="button" className="btn" onClick={() => go(() => api.patch(`/appointments/${appt.id}`, { status: "confirmada" }), "Sessão confirmada.")}>Marcar como confirmada</button>}
          {!editar ? null : !remarcar ? <button type="button" className="btn" onClick={() => setRemarcar(true)}>Remarcar</button> : (
            <div className="card col" style={{ gap: 10 }}>
              {sug.length > 0 && (
                <div className="field">
                  <span>Horários sugeridos</span>
                  <div className="ag-horas" role="group" aria-label="Horários sugeridos">
                    {sug.map((h) => <HorarioBotao key={h.inicio} h={h} on={h.inicio === `${dia}T${hora}`} onClick={() => { setDia(h.inicio.slice(0, 10)); setHora(h.inicio.slice(11, 16)); setAviso(null); }} />)}
                  </div>
                </div>
              )}
              <div className="form"><div className="two">
                <Field label="Novo dia"><input className="input" type="date" value={dia} onChange={(e) => { setDia(e.target.value); setAviso(null); }} /></Field>
                <Field label="Horário"><input className="input" type="time" step={900} value={hora} onChange={(e) => { setHora(e.target.value); setAviso(null); }} /></Field>
              </div></div>
              {aviso && <p className="note small" role="alert" style={{ margin: 0 }}>{aviso}</p>}
              <div className="row wrap">
                {aviso ? <button type="button" className="btn primary sm" onClick={() => mudar(true)}>Remarcar mesmo assim</button>
                  : <button type="button" className="btn primary sm" disabled={!dia || !hora} onClick={() => mudar()}>Remarcar e avisar</button>}
                <button type="button" className="btn ghost sm" onClick={() => { setRemarcar(false); setAviso(null); }}>Cancelar</button></div>
            </div>
          )}
          {editar && started && appt.status !== "andamento" && <button type="button" className="btn" onClick={() => go(() => api.patch(`/appointments/${appt.id}`, { status: "faltou" }), "Falta registrada.")}>Registrar falta</button>}
          {!editar ? null : !desmarcar ? <button type="button" className="btn danger" onClick={() => setDesmarcar(true)}>Desmarcar</button> : (
            <div className="confirm">
              <span className="small">Desmarcar a sessão de {appt.nome}? A cobrança dela é cancelada. Se a lista de espera estiver ligada, o horário é oferecido para a próxima pessoa.</span>
              <div className="row"><button type="button" className="btn sm danger" onClick={() => go(() => api.patch(`/appointments/${appt.id}`, { status: "cancelada", por: "psi" }), "Sessão desmarcada.")}>Desmarcar sessão</button>
                <button type="button" className="btn sm ghost" onClick={() => setDesmarcar(false)}>Manter</button></div>
            </div>
          )}
          <p className="tiny muted">Pela sua regra, quando o paciente desmarca com menos de {limite} horas a sessão continua cobrada.</p>
        </div>
      )}
      {appt.status === "realizada" && <p className="muted small">Sessão realizada{appt.encerrada_em ? `, encerrada às ${hm(appt.encerrada_em)}` : ""}.{clin ? " A evolução está no prontuário." : ""}</p>}
      {appt.status === "cancelada" && <p className="muted small">Sessão desmarcada.</p>}
    </Drawer>
  );
}

export function BlockDrawer({ b, onClose }: { b: Block; onClose: () => void }) {
  const act = useAction();
  const mesmoDia = b.inicio.slice(0, 10) === b.fim.slice(0, 10);
  return (
    <Drawer title={b.motivo || "Horário bloqueado"} sub={mesmoDia ? `${dm(b.inicio)}, ${hm(b.inicio)} a ${hm(b.fim)}` : `De ${dm(b.inicio)}, ${hm(b.inicio)} a ${dm(b.fim)}, ${hm(b.fim)}`} onClose={onClose}
      footer={<button type="button" className="btn primary" onClick={async () => { if (await act(() => api.del(`/blocks/${b.id}`), "Horário liberado.")) onClose(); }}>Liberar horário</button>}>
      <p className="muted">Enquanto bloqueado, esse horário não aparece livre para marcar, nem para os pacientes, nem na sua página.</p>
    </Drawer>
  );
}
