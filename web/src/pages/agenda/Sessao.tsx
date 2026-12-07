/** The windows of a session: booking one (with the suggested times and what each date of the series will meet),
 *  a booked session, and a blocked time. Agenda.tsx re-exports NewSession and SessionDrawer (Patient.tsx uses them). */
import { useEffect, useId, useState } from "react";
import { flushSync } from "react-dom";
import { ExternalLink } from "lucide-react";
import { useAcesso, useApp } from "../../App";
import { api } from "../../lib/api";
import { dm, first, hm, isoMin, parse, when } from "../../lib/format";
import { navigate, onLink } from "../../lib/router";
import { Drawer, Field, StatusChip, useAction, useData, useToast } from "../../components/ui";
import { Icone } from "../../components/Desenhos";
import { MeetDaSessao, useSala } from "../../components/Meet";
import { WhatsAppDrawer } from "../../components/WhatsApp";
import type { Block, Conferencia, Horario, Melhores, PatientRow } from "../../lib/types";
import { HorarioBotao, Motivos, SessoesSob, TipoNovo, art, avisar, fixoTxt, horaTxt, quandoTxt, reais, sessaoTxt, sessoesDe, useDescartar, useSessoesSob, type AvisoPaciente, type SessaoAgenda, type TextoNovo } from "./comum";

const REPETIR: [number, string][] = [[1, "Só esta sessão"], [4, "4 sessões"], [8, "8 sessões"], [12, "12 sessões"], [26, "26 sessões"]];
const PASSO: Record<string, string> = { semanal: "Toda semana", quinzenal: "A cada 2 semanas", mensal: "A cada 4 semanas" };
const DURACOES = [30, 40, 45, 50, 60, 80, 90, 120];

/** What /agenda/conferir also says: the patient's own sessions in those weeks (an extra one, or a new fixed time?) and
 *  whether Navid's WhatsApp sends this patient's messages by itself. */
type Conf = Conferencia & { ja_tem?: { outras: { id: number; inicio: string }[]; fixo: string | null; de_inicio: string | null } | null; zap_auto?: boolean };
type Movida = { movidas: number; primeira: string; feriados: { inicio: string; feriado: string }[]; aviso?: AvisoPaciente };
/** Who confirmed a session ('pac', or the name of who marked it): only once the server records it. */
type ComConfirmacao = SessaoAgenda & { confirmada_por?: string | null };

/** After saving a block over sessions: who is still booked there, and the way to the suggestions that move them. */
function avisoSob(toast: ReturnType<typeof useToast>, feito: string, sessoes: { nome: string; inicio: string }[]) {
  if (!sessoes.length) { toast(`${feito}.`); return; }
  toast(`${feito}. Atenção: ${sessoesDe(sessoes.map(sessaoTxt))} nesse período.`, true, { rotulo: "Ver sugestões", fazer: () => navigate("/agenda?aba=sugestoes") });
}

const aos = (fixo: string) => `${/^(sábados|domingos)/.test(fixo) ? "aos" : "às"} ${fixo}`;
const somaMin = (iso: string, min: number) => isoMin(new Date(parse(iso).getTime() + min * 60000));
const juntar = (xs: string[]) => xs.length === 1 ? xs[0] : `${xs.slice(0, -1).join(", ")} e ${xs[xs.length - 1]}`;
const datas = (xs: string[]) => juntar(xs.map(dm));
/** What is already at a time taken by another session or a block, said before booking over it. */
const ocupadoTxt = (d: { tipo: string | null; motivo: string | null }) =>
  d.tipo === "sessao" ? `Nesse horário já existe a ${(d.motivo ?? "").replace(/^sessão com /, "sessão de ")}.` : `Esse horário está ${d.motivo ?? "ocupado"}.`;

/** The suggested times for a patient: the usual one first (its next free date), then the best by the agenda's rules. */
function sugeridos(mel: Melhores | null): Horario[] {
  if (!mel) return [];
  const out: Horario[] = [];
  const f = mel.fixo;
  if (f?.proxima_livre) out.push({ inicio: f.proxima_livre, pontos: 999, motivos: [`Horário de sempre: ${f.texto}`], avisos: [], texto: quandoTxt(f.proxima_livre), fixo: f.texto });
  for (const h of mel.melhores) if (!out.some((x) => x.inicio === h.inicio)) out.push(h);
  return out.slice(0, 5);
}

/** The patient, found by typing part of the name or of the phone; two with the same name show the end of the phone and
 *  of the CPF (the CPF's when the phone is the same too: a family's shared number). */
function EscolhaPaciente({ pacientes, valor, fixo, onEscolher }: { pacientes: (PatientRow & { cpf_fim?: string })[]; valor: number | ""; fixo?: boolean; onEscolher: (id: number | "") => void }) {
  const id = useId();
  const [q, setQ] = useState("");
  const [aberto, setAberto] = useState(false);
  const [ativo, setAtivo] = useState(0);
  const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
  const dig = q.replace(/\D/g, "");
  const fone = (p: PatientRow) => p.telefone.replace(/\D/g, "").slice(-4);
  const repetidos = new Set(pacientes.filter((p, i) => pacientes.findIndex((x) => norm(x.nome) === norm(p.nome)) !== i).map((p) => norm(p.nome)));
  // "final 1234", and "CPF final 123" when another one of the same name has that phone too (or none)
  const fim = (p: PatientRow & { cpf_fim?: string }) => {
    const f = fone(p);
    const unico = !!f && !pacientes.some((x) => x.id !== p.id && norm(x.nome) === norm(p.nome) && fone(x) === f);
    return unico ? `final ${f}` : p.cpf_fim ? `CPF final ${p.cpf_fim}` : f ? `final ${f}` : "";
  };
  const achados = pacientes.filter((p) => !norm(q) || norm(p.nome).includes(norm(q)) || (dig.length >= 3 && p.telefone.replace(/\D/g, "").includes(dig))).slice(0, 8);
  const escolhido = pacientes.find((p) => p.id === valor);
  const escolher = (p: PatientRow) => { onEscolher(p.id); setQ(""); setAberto(false); };
  return (
    <div className="field">
      <span id={`${id}-r`}>Paciente</span>
      {escolhido ? (
        <div className="ag-escolhido">
          <b className="grow ellipsis">{escolhido.nome}{repetidos.has(norm(escolhido.nome)) && fim(escolhido) && <span className="muted num"> · {fim(escolhido)}</span>}</b>
          {!fixo && <button type="button" className="btn sm ghost" onClick={() => { onEscolher(""); setAberto(true); }}>Trocar</button>}
        </div>
      ) : (
        <div className="ag-busca">
          <input className="input" role="combobox" aria-labelledby={`${id}-r`} aria-expanded={aberto} aria-controls={`${id}-l`} aria-autocomplete="list"
            aria-activedescendant={aberto && achados[ativo] ? `${id}-${achados[ativo].id}` : undefined} autoComplete="off" autoFocus
            value={q} placeholder="Busque pelo nome ou pelo telefone" onChange={(e) => { setQ(e.target.value); setAberto(true); setAtivo(0); }}
            onFocus={() => setAberto(true)} onBlur={() => window.setTimeout(() => setAberto(false), 120)}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") { e.preventDefault(); setAberto(true); setAtivo((a) => Math.min(a + 1, achados.length - 1)); }
              else if (e.key === "ArrowUp") { e.preventDefault(); setAtivo((a) => Math.max(a - 1, 0)); }
              else if (e.key === "Enter" && aberto && achados[ativo]) { e.preventDefault(); escolher(achados[ativo]); }
              else if (e.key === "Escape" && aberto) { e.stopPropagation(); setAberto(false); }
            }} />
          {aberto && (
            <ul className="ag-busca-lista" role="listbox" id={`${id}-l`} aria-label="Pacientes">
              {achados.length === 0 ? <li className="vazio" role="presentation">Nenhum paciente com esse nome ou telefone.</li> : achados.map((p, i) => (
                <li key={p.id} id={`${id}-${p.id}`} role="option" aria-selected={i === ativo} className={i === ativo ? "on" : ""}
                  onMouseDown={(e) => { e.preventDefault(); escolher(p); }} onMouseEnter={() => setAtivo(i)}>
                  <span className="grow ellipsis">{p.nome}</span>
                  {repetidos.has(norm(p.nome)) ? fim(p) && <span className="tiny muted num">{fim(p)}</span> : dig.length >= 3 && fone(p) && <span className="tiny muted num">final {fone(p)}</span>}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

/** `inicio` with no time ("2026-10-21T"): a day already gone, with the time to choose (`sugerido`: the best suggested
 *  time is chosen as they arrive). `repetir` and `frequencia`: the series asked for (a fixed time picked in Melhores
 *  horários or in Encaixar: "A cada 15 dias" for someone who comes every week). A date already gone records the session
 *  as done, with no message. `texto`: what was typed or chosen in the new entry's windows (the week keeps it while the tabs switch). */
export function NewSession({ inicio, bloquear, patientId, repetir, frequencia, sugerido, onClose, onEvento, texto }: { inicio: string; bloquear?: boolean; patientId?: number; repetir?: number;
  frequencia?: string; sugerido?: boolean; onClose: () => void; onEvento?: (inicio: string) => void; texto?: { current: TextoNovo } }) {
  const { data: pts } = useData<PatientRow[]>("/patients");
  const { ov } = useApp();
  const act = useAction();
  const toast = useToast();
  const agora = ov?.agora ?? isoMin(new Date());
  const [mode, setMode] = useState<"sessao" | "bloqueio">(bloquear ? "bloqueio" : "sessao");
  const t0 = texto?.current;
  const [pid, setPid] = useState<number | "">(patientId ?? t0?.paciente ?? "");
  const [dia, setDia] = useState(inicio.slice(0, 10));
  const [hora, setHora] = useState(inicio.slice(11, 16));
  const [ateDia, setAteDia] = useState(inicio.slice(0, 10));
  const [fim, setFim] = useState(inicio.slice(11, 13) ? `${String(Math.min(23, Number(inicio.slice(11, 13)) + 1)).padStart(2, "0")}:00` : "");
  const [rep, setRep] = useState(repetir ?? t0?.repetir ?? 1);
  const [dur, setDur] = useState(t0?.duracao ?? (ov?.perfil.duracao || 50));
  const [motivo, setMotivo] = useState(t0?.motivo ?? "");
  // what was chosen goes along when the tabs switch to the event's window, and comes back with them
  useEffect(() => { if (texto) Object.assign(texto.current, { motivo, paciente: pid, repetir: rep, duracao: dur }); }, [texto, motivo, pid, rep, dur]);
  const [forcar, setForcar] = useState(false);
  const [pularFeriados, setPularFeriados] = useState<boolean | null>(null);
  const [conf, setConf] = useState<Conf | null>(null);
  const [fixoNovo, setFixoNovo] = useState<Movida | string | null>(null);  // "Mudar o horário fixo": what the move does, or why it can't
  const ativos = (pts ?? []).filter((p) => p.status === "ativo");
  const p = ativos.find((x) => x.id === pid);
  // from the week that was open (a time clicked three weeks ahead suggests that week), never before today
  const { data: mel } = useData<Melhores>(mode === "sessao" && pid ? `/agenda/melhores?patient_id=${pid}&n=4&perto=${inicio.slice(0, 10)}` : null);
  const sug = sugeridos(mel);
  // opened without a time ("Marcar outra sessão"): the best free time near that week, once they arrive, unless one was
  // picked (the usual fixed time's next free date may be weeks ahead: it stays among the buttons)
  useEffect(() => {
    const h = mel?.melhores[0] ?? sug[0];
    if (sugerido && !hora && h) { setDia(h.inicio.slice(0, 10)); setHora(h.inicio.slice(11, 16)); }
  }, [mel]);  // eslint-disable-line react-hooks/exhaustive-deps
  const freq = frequencia ?? p?.frequencia;
  const quando = dia && hora ? `${dia}T${hora}` : "";
  const passou = mode === "sessao" && !!quando && quando < agora;
  const reps = passou ? 1 : rep;

  // what each date of the series will meet, checked as the choice changes
  useEffect(() => {
    setForcar(false);
    setFixoNovo(null);
    if (mode !== "sessao" || !pid || !quando) { setConf(null); return; }
    let vivo = true;
    const t = window.setTimeout(() => {
      api.post<Conf>("/agenda/conferir", { patient_id: pid, inicio: quando, repetir: reps, duracao: dur, frequencia }).then((c) => { if (vivo) setConf(c); }, () => { if (vivo) setConf(null); });
    }, 250);
    return () => { vivo = false; window.clearTimeout(t); };
  }, [mode, pid, quando, reps, dur, frequencia]);

  const primeira = conf?.datas[0];
  const resto = conf?.datas.slice(1) ?? [];
  const pular = pularFeriados ?? conf?.feriados_fora ?? true;
  const firmes = resto.filter((d) => d.firme);
  const brandas = resto.filter((d) => !d.firme && d.tipo);
  const feriados = resto.filter((d) => !d.tipo && d.feriado);
  const primeiraBranda = !!primeira && !primeira.firme && !!primeira.tipo;
  const vaoSer = conf ? 1 + resto.filter((d) => !d.firme && !(d.tipo && !forcar) && !(!d.tipo && d.feriado && pular)).length : reps;
  // the first date over anything (another session too): the agenda only warns, and books it once confirmed
  const primeiraFirme = !!primeira?.firme;
  const bloqueado = mode === "sessao" && (primeiraFirme || primeiraBranda) && !forcar;
  const fimAntes = mode === "bloqueio" && !!dia && !!hora && !!fim && `${ateDia}T${fim}` <= `${dia}T${hora}`;
  const completo = !!dia && !!hora && (mode === "sessao" ? !!pid : !!fim && !fimAntes);
  const valor = p ? reais(p.valor_cobranca ?? p.valor) : "";
  const jaTem = !passou ? conf?.ja_tem : null;
  const sob = useSessoesSob(quando, `${ateDia}T${fim}`, mode === "bloqueio" && completo);
  // closed before the screens refresh: the window's own lists (the patients, its suggested times) aren't fetched again
  const fechar = () => flushSync(onClose);
  const cancelar = useDescartar(!!motivo.trim(), onClose);

  const save = async () => {
    if (!completo || bloqueado) return;
    if (mode === "sessao") {
      const r = await act(async () => {
        const r = await api.post<{ ids: number[]; puladas: { inicio: string; motivo: string }[]; aviso: AvisoPaciente | null }>("/appointments",
          passou ? { patient_id: pid, inicio: quando, duracao: dur, realizada: true, forcar } : { patient_id: pid, inicio: quando, duracao: dur, repetir: rep, forcar, pular_feriados: pular, ...(rep > 1 && frequencia ? { frequencia } : {}) });
        fechar();
        return r;
      });
      if (!r) return;
      if (passou) { toast(`Sessão de ${p?.nome} registrada como realizada.`); return; }
      const n = r.ids.length;
      const fora = r.puladas.length ? ` ${r.puladas.length === 1 ? "1 data ficou" : `${r.puladas.length} datas ficaram`} de fora.` : "";
      avisar(toast, `${n > 1 ? `${n} sessões marcadas` : "Sessão marcada"} para ${p?.nome}.${fora}`, r.aviso);
    } else {
      const r = await act(async () => {
        const r = await api.post<{ id: number; sessoes: { nome: string; inicio: string }[] }>("/blocks", { inicio: quando, fim: `${ateDia}T${fim}`, motivo });
        fechar();
        return r;
      });
      if (r) avisoSob(toast, "Horário bloqueado", r.sessoes);
    }
  };

  // "Mudar o horário fixo": the series moves to the time chosen here, instead of an extra session
  const verFixo = async () => {
    if (!jaTem?.de_inicio) return;
    try {
      setFixoNovo(await api.post<Movida>("/agenda/mover-serie", { patient_id: pid, de_inicio: jaTem.de_inicio, para_inicio: quando, forcar, simular: true }));
    } catch (e) { setFixoNovo((e as Error).message); }
  };
  const mudarFixo = async () => {
    const r = await act(async () => {
      const r = await api.post<Movida>("/agenda/mover-serie", { patient_id: pid, de_inicio: jaTem!.de_inicio, para_inicio: quando, forcar });
      fechar();
      return r;
    });
    if (r) avisar(toast, `Horário fixo de ${first(p?.nome ?? "")} mudado para ${art("as", fixoTxt(quando))}.`
      + (r.feriados.length ? ` Sem sessão no feriado: ${r.feriados.map((f) => `${dm(f.inicio)} (${f.feriado})`).join(", ")}.` : ""), r.aviso);
  };

  // "14/10, 21/10 e 28/10 (Pilates)" when it is the same thing every time; each with its own reason otherwise
  const lista = (ds: typeof resto) => {
    const motivo = (d: (typeof resto)[number]) => d.motivo ?? d.feriado ?? "";
    if (ds.length > 1 && ds.every((d) => motivo(d) === motivo(ds[0]))) return `${datas(ds.map((d) => d.inicio))}${motivo(ds[0]) ? ` (${motivo(ds[0])})` : ""}`;
    return ds.map((d) => `${dm(d.inicio)}${motivo(d) ? ` (${motivo(d)})` : ""}`).join(", ");
  };
  const mesmoMotivo = brandas.length > 0 && !!primeira && brandas.every((d) => d.motivo === primeira.motivo);
  const rotulo = mode === "bloqueio" ? "Bloquear" : passou ? "Registrar como realizada" : vaoSer > 1 ? `Marcar ${vaoSer} sessões` : "Marcar sessão";
  return (
    <Drawer title={mode === "sessao" ? (passou ? "Registrar sessão" : "Nova sessão") : "Bloquear horário"} sub={quando ? when(quando, agora) : "Escolha o dia e o horário"} onClose={onClose}
      sujo={!!motivo.trim()}
      footer={<><button type="button" className="btn ghost" onClick={cancelar}>Cancelar</button>
        <button type="button" className="btn primary" disabled={!completo || bloqueado} onClick={save}>{rotulo}</button></>}>
      {!patientId && onEvento && <TipoNovo modo={mode} onEscolher={(m) => (m === "evento" ? onEvento(quando || `${inicio.slice(0, 10)}T09:00`) : setMode(m))} />}
      <div className="form">
        {mode === "sessao" && <EscolhaPaciente pacientes={ativos} valor={pid} fixo={!!patientId} onEscolher={setPid} />}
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
          <div className="two">
            <Field label="Duração">
              <select className="input" value={dur} onChange={(e) => setDur(Number(e.target.value))}>
                {[...new Set([...DURACOES, ov?.perfil.duracao || 50])].sort((a, b) => a - b).map((n) => <option key={n} value={n}>{n} min</option>)}
              </select>
            </Field>
            {!passou && (
              <Field label="Repetir" hint={p && rep > 1 ? `${PASSO[freq ?? ""] ?? "Toda semana"}${hora ? ` às ${horaTxt(quando || `${dia}T${hora}`)}` : ""}, ${rep} sessões, ${valor} cada${p.convenio_nome ? `, pagas pelo convênio ${p.convenio_nome}` : ""}.` : undefined}>
                <select className="input" value={rep} onChange={(e) => setRep(Number(e.target.value))}>
                  {REPETIR.map(([n, l]) => <option key={n} value={n}>{l}</option>)}
                </select>
              </Field>
            )}
          </div>
        ) : (
          <>
            <div className="two">
              <Field label="Até o dia"><input className="input" type="date" min={dia} value={ateDia} onChange={(e) => setAteDia(e.target.value)} /></Field>
              <Field label="Até as"><input className="input" type="time" step={900} value={fim} aria-invalid={fimAntes || undefined} onChange={(e) => setFim(e.target.value)} /></Field>
            </div>
            {fimAntes && <p className="small ag-ruim" role="alert" style={{ margin: 0 }}>O fim precisa ser depois do começo.</p>}
            <Field label="Motivo (opcional)"><input className="input" value={motivo} placeholder="Supervisão, consulta médica, férias" onChange={(e) => setMotivo(e.target.value)} /></Field>
            <SessoesSob lista={sob} oque="o bloqueio" />
          </>
        )}
      </div>
      {passou && (
        <p className="note small" style={{ margin: 0 }}>Essa data já passou. A sessão fica registrada como realizada, sem mensagem para o paciente{p ? `, e a cobrança de ${valor} fica em aberto a partir de hoje` : ""}.</p>
      )}
      {mode === "sessao" && conf && primeira && (
        <div className="ag-conferir" aria-live="polite">
          {primeiraFirme && (
            <label className="note row ag-conflito" style={{ gap: 10, alignItems: "flex-start" }}>
              <input type="checkbox" checked={forcar} onChange={(e) => setForcar(e.target.checked)} style={{ marginTop: 3 }} />
              <span role="alert">{ocupadoTxt(primeira)} <b>Marcar mesmo assim</b>{brandas.length ? `, também em ${lista(brandas)}` : ""}.</span>
            </label>
          )}
          {primeiraBranda && (
            <label className="note row" style={{ gap: 10, alignItems: "flex-start" }}>
              <input type="checkbox" checked={forcar} onChange={(e) => setForcar(e.target.checked)} style={{ marginTop: 3 }} />
              <span>Nesse horário: {primeira.motivo}{mesmoMotivo ? `, que se repete nas outras ${brandas.length === 1 ? "data" : `${brandas.length} datas`}` : ""}. <b>Marcar mesmo assim</b>
                {brandas.length && !mesmoMotivo ? `, também em ${lista(brandas)}` : ""}.</span>
            </label>
          )}
          {!primeiraBranda && !primeiraFirme && brandas.length > 0 && (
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
          {primeira.fora_do_expediente && <p className="small muted">Esse horário está fora do seu horário de atendimento.</p>}
          {reps > 1 && <p className="small muted">{vaoSer === reps ? `As ${reps} datas estão livres.` : `${vaoSer === 1 ? "Vai ser marcada 1" : `Vão ser marcadas ${vaoSer}`} das ${reps} sessões.`}</p>}
          {jaTem && p && (
            <div className="note ag-ja-tem">
              <span>{jaTem.fixo ? `${first(p.nome)} já vem ${aos(jaTem.fixo)}` : `${first(p.nome)} já tem sessão nessa semana`}
                {` (${juntar(jaTem.outras.slice(0, 3).map((o) => `${dm(o.inicio)} às ${horaTxt(o.inicio)}`))}${jaTem.outras.length > 3 ? " e outras" : ""}).`}
                {jaTem.fixo ? " Isto é uma sessão extra ou uma mudança de horário?" : " Esta vai ser uma sessão a mais."}</span>
              {jaTem.de_inicio && !fixoNovo && <div><button type="button" className="btn sm" onClick={verFixo}>Mudar o horário fixo</button></div>}
              {typeof fixoNovo === "string" && <span className="ag-ruim">{fixoNovo}</span>}
              {fixoNovo && typeof fixoNovo !== "string" && (
                <div className="confirm neutro">
                  <span className="small">{first(p.nome)} passa a vir <b>{art("nas", fixoTxt(quando))}</b>, a partir de {dm(fixoNovo.primeira)} ({fixoNovo.movidas === 1 ? "1 sessão" : `${fixoNovo.movidas} sessões`}).
                    {fixoNovo.feriados.length > 0 && ` ${fixoNovo.feriados.map((f) => `${dm(f.inicio)} (${f.feriado})`).join(", ")} ${fixoNovo.feriados.length === 1 ? "fica" : "ficam"} sem sessão, por ser feriado.`}
                    {" "}As cobranças em aberto acompanham, e a mensagem com o novo horário fica pronta para você enviar.</span>
                  <div className="row wrap"><button type="button" className="btn sm primary" onClick={mudarFixo}>Mudar o horário fixo</button>
                    <button type="button" className="btn sm ghost" onClick={() => setFixoNovo(null)}>Cancelar</button></div>
                </div>
              )}
            </div>
          )}
        </div>
      )}
      {mode === "sessao" && !passou && p && conf && (
        <p className="small muted">{conf.zap_auto ? `${first(p.nome)} recebe a confirmação no WhatsApp e o lembrete 24 horas antes, com o link da sala.`
          : "A mensagem de confirmação fica pronta para você enviar do seu WhatsApp, e na véspera a Visão geral lembra de confirmar a sessão."}</p>
      )}
    </Drawer>
  );
}

/** "Abrir outra sessão agora": a session starting this minute, for the same patient or another, and its room opens.
 *  What is happening now (another session, an event) is said first, and "Abrir mesmo assim" books over it. */
export function SessaoAgora({ pacienteId, onClose }: { pacienteId?: number; onClose: () => void }) {
  const { data: pts } = useData<PatientRow[]>("/patients");
  const { ov } = useApp();
  const act = useAction();
  const [pid, setPid] = useState<number | "">(pacienteId ?? "");
  const [dur, setDur] = useState(ov?.perfil.duracao || 50);
  const [aviso, setAviso] = useState<string | null>(null);
  const ativos = (pts ?? []).filter((p) => p.status === "ativo");
  const agora = ov?.agora ?? isoMin(new Date());
  const abrir = async (forcar: boolean) => {
    if (!pid) return;
    const r = await act(() => api.post<{ id: number | null; conflito: string | null }>("/appointments/agora", { patient_id: pid, duracao: dur, forcar }));
    if (!r) return;
    if (r.conflito || !r.id) { setAviso(r.conflito); return; }
    flushSync(onClose);
    navigate(`/sala/${r.id}`);
  };
  return (
    <Drawer title="Abrir outra sessão agora" sub={`Começa agora, às ${hm(agora)}`} onClose={onClose}
      footer={<><button type="button" className="btn ghost" onClick={onClose}>Cancelar</button>
        <button type="button" className="btn primary" disabled={!pid || !!aviso} onClick={() => abrir(false)}>Abrir a sessão</button></>}>
      <div className="form">
        <EscolhaPaciente pacientes={ativos} valor={pid} onEscolher={(v) => { setPid(v); setAviso(null); }} />
        <Field label="Duração">
          <select className="input" value={dur} onChange={(e) => { setDur(Number(e.target.value)); setAviso(null); }}>
            {[...new Set([...DURACOES, ov?.perfil.duracao || 50])].sort((a, b) => a - b).map((n) => <option key={n} value={n}>{n} min</option>)}
          </select>
        </Field>
      </div>
      {aviso && (
        <div className="confirm neutro ag-conflito" role="alert">
          <span className="small">{aviso.replace(/ Para marcar mesmo assim, confirme\.$/, "")} Abrir mesmo assim?</span>
          <div className="row wrap">
            <button type="button" className="btn sm primary" onClick={() => abrir(true)}>Abrir mesmo assim</button>
            <button type="button" className="btn sm ghost" onClick={() => setAviso(null)}>Cancelar</button>
          </div>
        </div>
      )}
      <p className="small muted" style={{ margin: 0 }}>A sessão entra na agenda a partir de agora, com a cobrança de sempre, e a sala abre em seguida. Na sala, o botão Mandar o link leva o endereço para o paciente.</p>
    </Drawer>
  );
}

/** `remarcarPara`: the session was dragged to that time on the grid: the window opens on Remarcar, to confirm it. */
export function SessionDrawer({ appt, now, remarcarPara, onClose }: { appt: ComConfirmacao; now: string; remarcarPara?: string | null; onClose: () => void }) {
  const act = useAction();
  const toast = useToast();
  const { ov, user } = useApp();
  const [modo, setModo] = useState<"" | "remarcar" | "desmarcar" | "falta" | "excluir">(remarcarPara ? "remarcar" : "");
  const [dur, setDur] = useState(appt.duracao);
  // "Excluir a sessão": whether it can go (its evolution or a payment keep it), and how many next ones at its time
  const [exclusao, setExclusao] = useState<{ pode: boolean; motivo: string | null; seguintes: number } | null>(null);
  const [dia, setDia] = useState((remarcarPara ?? appt.inicio).slice(0, 10));
  const [hora, setHora] = useState((remarcarPara ?? appt.inicio).slice(11, 16));
  const [forcar, setForcar] = useState(false);
  const [conf, setConf] = useState<Conf | null>(null);
  const [quem, setQuem] = useState<"psi" | "pac">("psi");
  const [perdoar, setPerdoar] = useState(false);
  const [outra, setOutra] = useState(false);
  const live = ["agendada", "confirmada", "andamento"].includes(appt.status);
  const fim = somaMin(appt.inicio, appt.duracao);
  const started = appt.inicio <= now;
  const hoje = appt.inicio.slice(0, 10) === now.slice(0, 10);
  // a member of the team: the room only with clinical access; moving and cancelling with the agenda's switch
  const acesso = useAcesso();
  const clin = acesso.clinico(appt.patient_id), editar = acesso.pode("agenda_editar"), confirmar = editar || acesso.pode("agenda_confirmar");
  const verPac = acesso.pode("pacientes_ver") || clin;
  const limite = ov?.perfil.antecedencia_cancelamento ?? 24;
  // the room is the way in from a little before until an hour after the end; later, what happened is recorded here
  const sala = clin && hoje && (appt.status === "andamento" || somaMin(fim, 60) > now);
  const novo = `${dia}T${hora}`;
  // near the session's own week, not from today: a session two weeks ahead moves within its week
  const { data: mel } = useData<Melhores>(modo === "remarcar" ? `/agenda/melhores?patient_id=${appt.patient_id}&ignorar=${appt.id}&n=4&perto=${appt.inicio.slice(0, 10)}` : null);
  // where the session happens (Navid's room or Meet), and the WhatsApp message in place of this window while it is open
  const { data: salaInfo } = useSala(live && fim > now ? appt.id : null);  // not for one already over
  const meet = salaInfo?.sala.tipo === "meet" ? salaInfo.sala.link : null;
  const [zap, setZap] = useState(false);

  // the new time checked as it is chosen, as when booking: taken (no way), or something to book over (mesmo assim)
  useEffect(() => {
    setForcar(false);
    if (modo !== "remarcar" || !dia || !hora) { setConf(null); return; }
    let vivo = true;
    const t = window.setTimeout(() => {
      api.post<Conf>("/agenda/conferir", { patient_id: appt.patient_id, inicio: `${dia}T${hora}`, ignorar: appt.id, duracao: dur })
        .then((c) => { if (vivo) setConf(c); }, () => { if (vivo) setConf(null); });
    }, 200);
    return () => { vivo = false; window.clearTimeout(t); };
  }, [modo, dia, hora, dur, appt.id, appt.patient_id]);

  if (zap) return <WhatsAppDrawer pid={appt.patient_id} sessao={appt.id} onClose={() => setZap(false)} />;
  if (outra) {
    // near a week later (a weekly patient's next session is there: the suggestions skip it), at the first suggested time
    const semana = somaMin(appt.inicio, 7 * 24 * 60);
    return <NewSession inicio={`${(semana > now ? semana : now).slice(0, 10)}T`} sugerido patientId={appt.patient_id} onClose={onClose} />;
  }

  const fechar = () => flushSync(onClose);
  const status = (corpo: Record<string, unknown>) => api.patch<SessaoAgenda & { aviso: AvisoPaciente | null; oferta_enviada?: string }>(`/appointments/${appt.id}`, corpo);
  const reabrir = async () => {
    const r = await act(() => status({ status: "reabrir" }));
    // the time was offered to the waiting list and that message already went: that person must hear it is taken again
    if (r) toast(r.oferta_enviada ? `Pronto, desfeito. A oferta deste horário já foi enviada para ${r.oferta_enviada}: avise que ele não está mais livre.` : "Pronto, desfeito.", !!r.oferta_enviada);
    return r;
  };
  const mudar = async () => {
    const r = await act(async () => { const r = await status({ inicio: novo, duracao: dur, forcar }); fechar(); return r; });
    if (!r) return;
    if (novo === appt.inicio) toast(`Duração mudada para ${dur} minutos.`);
    else avisar(toast, `Sessão remarcada para ${quandoTxt(novo)}${dur !== appt.duracao ? `, com ${dur} minutos` : ""}.`, r.aviso);
  };
  const pedirExclusao = async () => {
    const r = await act(() => api.get<{ pode: boolean; motivo: string | null; seguintes: number }>(`/appointments/${appt.id}/exclusao`));
    if (r) { setExclusao(r); setModo("excluir"); }
  };
  const excluir = async (seguintes: boolean) => {
    const r = await act(async () => { const r = await api.del<{ excluidas: number }>(`/appointments/${appt.id}${seguintes ? "?seguintes=true" : ""}`); fechar(); return r; });
    if (r) toast(r.excluidas > 1 ? `${r.excluidas} sessões excluídas da agenda.` : "Sessão excluída da agenda.");
  };
  const falta = async () => {
    if (await act(async () => { const r = await status({ status: "faltou" }); fechar(); return r; })) toast("Falta registrada.", false, { rotulo: "Desfazer", fazer: reabrir });
  };
  const realizada = async () => {
    if (await act(async () => { const r = await status({ status: "realizada" }); fechar(); return r; }))
      toast(`Sessão registrada como realizada.${clin ? " A evolução fica no prontuário." : ""}`, false, { rotulo: "Desfazer", fazer: reabrir });
  };
  const desmarcarSessao = async () => {
    const r = await act(async () => { const r = await status({ status: "cancelada", por: quem, ...(perdoar ? { cobrar: false } : {}) }); fechar(); return r; });
    if (!r) return;
    const msg = !r.aviso ? "" : r.aviso.automatico ? ` ${first(appt.nome)} recebe o aviso no WhatsApp.` : ` O aviso para ${first(appt.nome)} está pronto para sair do seu WhatsApp, nas pendências de hoje.`;
    toast(`Sessão desmarcada.${msg}`, false, { rotulo: "Desfazer", fazer: reabrir });
  };

  const sug = sugeridos(mel ?? null).filter((h) => h.inicio !== appt.inicio);
  const cob = appt.cobranca;
  const antes = (parse(appt.inicio).getTime() - parse(now).getTime()) / 3600000;
  const cobraPelaRegra = quem === "pac" && antes < limite && !!cob && cob.estado === "aberta";
  const c0 = conf?.datas[0];
  const ocupado = !!c0?.firme;
  const brando = !!c0 && !c0.firme && !!c0.tipo;
  const mesmo = novo === appt.inicio && dur === appt.duracao;
  const jaPassou = novo !== appt.inicio && !!dia && !!hora && novo < now;  // only the length of one under way can change
  const desfaz = editar && (appt.status === "faltou" || (appt.status === "cancelada" && fim > now) || (appt.status === "realizada" && !appt.iniciada_em && !appt.encerrada_em));
  const cobTxt = !cob ? "" : cob.estado === "pago" ? `Cobrança de ${reais(cob.valor)} paga.` : cob.estado === "cancelada" ? "Cobrança cancelada." : `Cobrança de ${reais(cob.valor)} em aberto.`;

  return (
    <Drawer title={appt.nome} sub={`${when(appt.inicio, now)}, ${appt.duracao} min`} onClose={onClose}
      footer={verPac ? <a className="btn" href={`/pacientes/${appt.patient_id}`} onClick={onLink(`/pacientes/${appt.patient_id}`)}>{clin ? "Abrir prontuário" : "Abrir cadastro"}</a> : undefined}>
      <div className="row wrap"><StatusChip s={appt.status} primeira={appt.primeira} />
        {appt.sala_espera_em && live && <span className="chip brand"><i className="d" />Na sala de espera desde {hm(appt.sala_espera_em)}</span>}
        {appt.confirmada_em && live && <span className="small muted">Confirmada {when(appt.confirmada_em, now)}{appt.confirmada_por
          ? ` ${appt.confirmada_por === "pac" ? `por ${first(appt.nome)}` : appt.confirmada_por === user?.nome ? "por você" : `por ${first(appt.confirmada_por)}`}` : ""}</span>}</div>
      {live && (
        <div className="col" style={{ gap: 10 }}>
          {sala && (meet ? (
            <div className="row wrap" style={{ gap: 8 }}>
              <a className="btn primary lg grow" href={meet} target="_blank" rel="noopener noreferrer"><ExternalLink size={16} />Abrir o Meet</a>
              <button type="button" className="btn lg grow" onClick={() => navigate(`/sala/${appt.id}`)}>{appt.status === "andamento" ? "Voltar para as anotações" : "Anotações da sessão"}</button>
            </div>
          ) : (
            <button type="button" className="btn primary lg" onClick={() => navigate(`/sala/${appt.id}`)}>{appt.status === "andamento" ? "Voltar para a sala" : "Entrar na sala"}</button>
          ))}
          {/* after its time, without the room: what happened is the main thing to record */}
          {!sala && started && appt.status !== "andamento" && editar && modo !== "falta" && (
            <div className="row wrap ag-depois" style={{ gap: 8 }}>
              <button type="button" className="btn primary grow" onClick={realizada}>Registrar como realizada</button>
              <button type="button" className="btn grow" onClick={() => setModo("falta")}>Registrar falta</button>
            </div>
          )}
          {!started && appt.status === "agendada" && confirmar && (
            <button type="button" className="btn" onClick={() => act(() => status({ status: "confirmada" }), "Sessão marcada como confirmada.")}>Marcar como confirmada</button>
          )}
          {salaInfo && (editar ? <MeetDaSessao s={salaInfo} onWhatsapp={() => setZap(true)} />
            : meet && !sala && <a className="small ag-meet-link" href={meet} target="_blank" rel="noopener noreferrer">Link do Meet desta sessão<ExternalLink size={13} aria-hidden /></a>)}
          {modo === "falta" && (
            <div className="confirm neutro">
              <span className="small">Registrar falta de {appt.nome}? {cob ? (cob.convenio ? "O convênio não paga a falta." : cob.estado === "aberta" ? `A cobrança de ${reais(cob.valor)} continua.` : cobTxt) : ""}</span>
              <div className="row wrap"><button type="button" className="btn sm primary" onClick={falta}>Registrar falta</button>
                <button type="button" className="btn sm ghost" onClick={() => setModo("")}>Cancelar</button></div>
            </div>
          )}
          {modo === "remarcar" && (
            <div className="card col ag-remarcar" style={{ gap: 10 }}>
              {sug.length > 0 && (
                <div className="field">
                  <span>Horários sugeridos</span>
                  <div className="ag-horas" role="group" aria-label="Horários sugeridos">
                    {sug.map((h) => <HorarioBotao key={h.inicio} h={h} on={h.inicio === novo} onClick={() => { setDia(h.inicio.slice(0, 10)); setHora(h.inicio.slice(11, 16)); }} />)}
                  </div>
                </div>
              )}
              <div className="form"><div className="two">
                <Field label="Novo dia"><input className="input" type="date" value={dia} onChange={(e) => setDia(e.target.value)} /></Field>
                <Field label="Horário"><input className="input" type="time" step={900} value={hora} onChange={(e) => setHora(e.target.value)} /></Field>
              </div>
              <Field label="Duração">
                <select className="input" value={dur} onChange={(e) => setDur(Number(e.target.value))}>
                  {[...new Set([...DURACOES, appt.duracao, ov?.perfil.duracao || 50])].sort((a, b) => a - b).map((n) => <option key={n} value={n}>{n} min</option>)}
                </select>
              </Field></div>
              <div aria-live="polite" className="col" style={{ gap: 6 }}>
                {jaPassou && <p className="note small ag-ruim" role="alert" style={{ margin: 0 }}>Esse horário já passou. Escolha um dia e um horário a partir de agora.</p>}
                {!mesmo && !jaPassou && (ocupado || brando) && (
                  <label className="note small row ag-conflito" style={{ gap: 10, alignItems: "flex-start", margin: 0 }}>
                    <input type="checkbox" checked={forcar} onChange={(e) => setForcar(e.target.checked)} style={{ marginTop: 2 }} />
                    <span role="alert">{ocupado ? ocupadoTxt(c0!) : `Nesse horário: ${c0!.motivo}.`} <b>{novo === appt.inicio ? "Mudar mesmo assim" : "Remarcar mesmo assim"}</b>.</span>
                  </label>
                )}
                {!mesmo && !jaPassou && c0?.fora_do_expediente && <p className="small muted" style={{ margin: 0 }}>Esse horário está fora do seu horário de atendimento.</p>}
              </div>
              <div className="row wrap">
                <button type="button" className="btn primary sm" disabled={!dia || !hora || mesmo || jaPassou || !conf || ((ocupado || brando) && !forcar)} onClick={mudar}>
                  {novo === appt.inicio ? "Mudar a duração" : conf?.zap_auto ? "Remarcar e avisar" : "Remarcar"}</button>
                <button type="button" className="btn ghost sm" onClick={() => setModo("")}>Cancelar</button></div>
              {conf && !conf.zap_auto && <p className="tiny muted" style={{ margin: 0 }}>A mensagem com o novo horário fica pronta para você enviar do seu WhatsApp.</p>}
            </div>
          )}
          {modo === "desmarcar" && (
            <div className="confirm">
              <div className="field" style={{ margin: 0 }}>
                <span className="small">Quem desmarcou?</span>
                <div className="toggle-row" role="radiogroup" aria-label="Quem desmarcou">
                  {([["psi", "Eu"], ["pac", first(appt.nome)]] as const).map(([k, l]) => (
                    <button key={k} type="button" role="radio" aria-checked={quem === k} className={`opt ${quem === k ? "on" : ""}`} onClick={() => { setQuem(k); setPerdoar(false); }}>{l}</button>
                  ))}
                </div>
              </div>
              <span className="small">
                {cobraPelaRegra ? `Foi com menos de ${limite} horas: pela sua regra, a sessão continua cobrada (${reais(cob!.valor)}).`
                  : cob && cob.estado === "aberta" ? "A cobrança dela é cancelada." : ""}
                {fim > now && " Se a lista de espera estiver ligada, o horário é oferecido para a próxima pessoa."}
              </span>
              {cobraPelaRegra && (
                <label className="row small" style={{ gap: 8 }}><input type="checkbox" checked={perdoar} onChange={(e) => setPerdoar(e.target.checked)} />Não cobrar desta vez</label>
              )}
              <div className="row"><button type="button" className="btn sm danger" onClick={desmarcarSessao}>Desmarcar sessão</button>
                <button type="button" className="btn sm ghost" onClick={() => setModo("")}>Manter</button></div>
            </div>
          )}
          {modo === "" && (
            <div className="row wrap ag-sec">
              {!meet && (confirmar || acesso.pode("pacientes_ver")) && <button type="button" className="btn sm" onClick={() => setZap(true)}><Icone nome="contato-whatsapp" size={15} />WhatsApp</button>}
              {editar && <button type="button" className="btn sm" onClick={() => setModo("remarcar")}>Remarcar</button>}
              {clin && hoje && !appt.iniciada_em && appt.status !== "andamento" && sala && (
                <button type="button" className="btn sm" onClick={async () => { if (await act(() => api.post(`/appointments/${appt.id}/iniciar`), "Sessão iniciada. A evolução dela já está aberta no prontuário.")) onClose(); }}>Iniciar sem vídeo</button>
              )}
              {sala && started && appt.status !== "andamento" && editar && <button type="button" className="btn sm" onClick={() => setModo("falta")}>Registrar falta</button>}
              {sala && started && appt.status !== "andamento" && editar && <button type="button" className="btn sm" onClick={realizada}>Registrar como realizada</button>}
              {/* early or late, any day: the room opens when the psychologist wants (it asks before starting the clock) */}
              {clin && !sala && <button type="button" className="btn sm" onClick={() => navigate(`/sala/${appt.id}`)}>Abrir a sala agora</button>}
            </div>
          )}
          {modo === "excluir" && exclusao && <Exclusao appt={appt} e={exclusao} now={now} onExcluir={excluir} onDesmarcar={live && appt.status !== "andamento" ? () => setModo("desmarcar") : undefined} onCancelar={() => setModo("")} />}
          {editar && modo === "" && appt.status !== "andamento" && (
            <div className="row wrap" style={{ gap: 16 }}>
              <button type="button" className="linkbtn ag-perigo" onClick={() => setModo("desmarcar")}>Desmarcar a sessão</button>
              <button type="button" className="linkbtn ag-perigo" onClick={pedirExclusao}>Excluir a sessão</button>
            </div>
          )}
          {!confirmar && <p className="small muted" style={{ margin: 0 }}>Pelo seu acesso, a agenda é só para consulta.</p>}
        </div>
      )}
      {!live && (
        <div className="col" style={{ gap: 10 }}>
          {appt.status === "realizada" && <p className="muted small" style={{ margin: 0 }}>Sessão realizada{appt.encerrada_em ? `, encerrada às ${hm(appt.encerrada_em)}` : ""}.{clin ? " A evolução está no prontuário." : ""}</p>}
          {appt.status === "faltou" && <p className="muted small" style={{ margin: 0 }}>Falta registrada.{cob ? ` ${cob.convenio ? "O convênio não paga a falta." : cobTxt}` : ""}</p>}
          {appt.status === "cancelada" && <p className="muted small" style={{ margin: 0 }}>Sessão desmarcada.{cob ? ` ${cob.estado === "aberta" ? `Continua cobrada: ${reais(cob.valor)}.` : cobTxt}` : ""}</p>}
          {editar && (desfaz || appt.status !== "realizada") && (
            <div className="row wrap ag-sec">
              {appt.status !== "realizada" && <button type="button" className="btn sm primary" onClick={() => setOutra(true)}>Marcar outra sessão</button>}
              {desfaz && <button type="button" className="btn sm" onClick={async () => { if (await reabrir()) onClose(); }}>
                {appt.status === "faltou" ? "Desfazer a falta" : appt.status === "cancelada" ? "Desfazer o cancelamento" : "Desfazer o registro"}</button>}
            </div>
          )}
          {editar && modo === "" && <div><button type="button" className="linkbtn ag-perigo" onClick={pedirExclusao}>Excluir a sessão</button></div>}
          {modo === "excluir" && exclusao && <Exclusao appt={appt} e={exclusao} now={now} onExcluir={excluir} onCancelar={() => setModo("")} />}
        </div>
      )}
    </Drawer>
  );
}

/** "Tem certeza da exclusão?": a session booked by mistake goes away (only this one, or the next ones at its time too);
 *  one with an evolution or a payment can only be called off, and the box says why. */
function Exclusao({ appt, e, now, onExcluir, onDesmarcar, onCancelar }: { appt: SessaoAgenda; e: { pode: boolean; motivo: string | null; seguintes: number }; now: string;
  onExcluir: (seguintes: boolean) => void; onDesmarcar?: () => void; onCancelar: () => void }) {
  if (!e.pode) return (
    <div className="confirm neutro" role="alert">
      <span className="small">{e.motivo}</span>
      <div className="row wrap">
        {onDesmarcar && <button type="button" className="btn sm" onClick={onDesmarcar}>Desmarcar a sessão</button>}
        <button type="button" className="btn sm ghost" onClick={onCancelar}>Fechar</button>
      </div>
    </div>
  );
  const futura = appt.inicio > now && ["agendada", "confirmada"].includes(appt.status);
  return (
    <div className="confirm ag-excluir" role="alert">
      <b className="small">Tem certeza da exclusão?</b>
      <span className="small">A sessão de {first(appt.nome)} de {when(appt.inicio, now)} sai da agenda, com a cobrança em aberto dela.
        {futura ? ` ${first(appt.nome)} não recebe aviso: se já sabia da sessão, prefira desmarcar.` : ""}
        {e.seguintes > 0 ? ` ${e.seguintes === 1 ? "Há mais 1 sessão" : `Há mais ${e.seguintes} sessões`} no mesmo dia da semana e horário.` : ""}</span>
      <div className="row wrap">
        {e.seguintes > 0 ? <>
          <button type="button" className="btn sm danger" onClick={() => onExcluir(false)}>Só esta</button>
          <button type="button" className="btn sm danger" onClick={() => onExcluir(true)}>Esta e as próximas</button>
        </> : <button type="button" className="btn sm danger" onClick={() => onExcluir(false)}>Excluir</button>}
        <button type="button" className="btn sm ghost" onClick={onCancelar}>Cancelar</button>
      </div>
    </div>
  );
}

/** A blocked time: its days, hours and reason can change; freeing it asks first. */
export function BlockDrawer({ b, onClose }: { b: Block; onClose: () => void }) {
  const act = useAction();
  const toast = useToast();
  const editar = useAcesso().pode("agenda_editar");
  const [dia, setDia] = useState(b.inicio.slice(0, 10));
  const [das, setDas] = useState(b.inicio.slice(11, 16));
  const [ateDia, setAteDia] = useState(b.fim.slice(0, 10));
  const [ate, setAte] = useState(b.fim.slice(11, 16));
  const [motivo, setMotivo] = useState(b.motivo);
  const [liberar, setLiberar] = useState(false);
  const inicio = `${dia}T${das}`, fim = `${ateDia}T${ate}`;
  const mudou = inicio !== b.inicio.slice(0, 16) || fim !== b.fim.slice(0, 16) || motivo.trim() !== b.motivo;
  const valido = !!dia && !!das && !!ateDia && !!ate && fim > inicio;
  const mesmoDia = b.inicio.slice(0, 10) === b.fim.slice(0, 10);
  const periodo = mesmoDia ? `${dm(b.inicio)}, ${hm(b.inicio)} a ${hm(b.fim)}` : `de ${dm(b.inicio)} a ${dm(b.fim)}`;
  const sob = useSessoesSob(inicio, fim, editar && mudou && valido);
  const fechar = useDescartar(editar && mudou, onClose);
  const salvar = async () => {
    const r = await act(async () => { const r = await api.post<{ sessoes: { nome: string; inicio: string }[] }>("/blocks", { id: b.id, inicio, fim, motivo }); flushSync(onClose); return r; });
    if (r) avisoSob(toast, "Bloqueio atualizado", r.sessoes);
  };
  return (
    <Drawer title={b.motivo || "Horário bloqueado"} sub={mesmoDia ? periodo : `De ${dm(b.inicio)}, ${hm(b.inicio)} a ${dm(b.fim)}, ${hm(b.fim)}`} onClose={onClose} sujo={editar && mudou}
      footer={editar ? <>
        {!liberar && <button type="button" className="btn danger" style={{ marginRight: "auto" }} onClick={() => setLiberar(true)}>Liberar horário</button>}
        <button type="button" className="btn ghost" onClick={fechar}>{mudou ? "Cancelar" : "Fechar"}</button>
        <button type="button" className="btn primary" disabled={!mudou || !valido} onClick={salvar}>Salvar</button></> : undefined}>
      {liberar && (
        <div className="confirm">
          <span className="small">Liberar {b.motivo ? `${b.motivo}, ` : "o bloqueio "}{periodo}? Esse horário volta a aparecer livre para marcar.</span>
          <div className="row wrap">
            <button type="button" className="btn sm danger" onClick={async () => { if (await act(() => api.del(`/blocks/${b.id}`), "Horário liberado.")) onClose(); }}>Liberar</button>
            <button type="button" className="btn sm ghost" onClick={() => setLiberar(false)}>Manter</button>
          </div>
        </div>
      )}
      <fieldset className="form ag-sem-borda" disabled={!editar}>
        <div className="two">
          <Field label="Dia"><input className="input" type="date" value={dia} onChange={(e) => { setDia(e.target.value); if (ateDia < e.target.value) setAteDia(e.target.value); }} /></Field>
          <Field label="Das"><input className="input" type="time" step={900} value={das} onChange={(e) => setDas(e.target.value)} /></Field>
        </div>
        <div className="two">
          <Field label="Até o dia"><input className="input" type="date" min={dia} value={ateDia} onChange={(e) => setAteDia(e.target.value)} /></Field>
          <Field label="Até as"><input className="input" type="time" step={900} value={ate} aria-invalid={!valido || undefined} onChange={(e) => setAte(e.target.value)} /></Field>
        </div>
        {!valido && <p className="small ag-ruim" role="alert" style={{ margin: 0 }}>O fim precisa ser depois do começo.</p>}
        <Field label="Motivo (opcional)"><input className="input" value={motivo} maxLength={120} placeholder="Supervisão, consulta médica, férias" onChange={(e) => setMotivo(e.target.value)} /></Field>
        <SessoesSob lista={sob} oque="o bloqueio" />
      </fieldset>
      <p className="muted small">Enquanto bloqueado, esse horário não aparece livre para marcar, nem para os pacientes, nem na sua página.</p>
    </Drawer>
  );
}
