/** Pedidos de horário: whoever asked for a time on the consultório's page. Each with the time asked for (held up to 72 hours),
 *  the alternatives the agenda suggests, and what to do: confirm, offer other times on WhatsApp, or say no. */
import { useEffect, useState } from "react";
import { CheckCircle2, Clock } from "lucide-react";
import { useApp } from "../../App";
import { api } from "../../lib/api";
import { dm, first, initials } from "../../lib/format";
import { navigate, onLink, useLocation } from "../../lib/router";
import { changed, Chip, ErrorBox, Field, Loading, useAction, useData, Vazio } from "../../components/ui";
import type { MarcadoDaEspera, Pedido, PatientRow } from "../../lib/types";
import { HorarioBotao, Motivos, ZapLink, art, fixoTxt, haQuanto, quandoTxt, type AvisoPaciente } from "./comum";

const REPETIR: [number, string][] = [[1, "Só a primeira"], [4, "4 sessões"], [8, "8 sessões"], [12, "12 sessões"], [26, "26 sessões"]];
const fixa = (p: Pedido) => ["semanal", "quinzenal", "mensal"].includes(p.frequencia);

/** What the confirmation did: `de` sessions asked for when some were left out (`fora`: holidays, taken dates), and the
 *  message for the patient, when it waits for the psychologist's own WhatsApp. */
type Feito = { nome: string; patient_id: number; novo: boolean; quando: string; n: number; de: number; fora: string[]; muda: boolean; aviso?: AvisoPaciente | null };
type Confirmado = MarcadoDaEspera & { puladas?: { inicio: string; motivo: string }[]; movidas?: number; aviso?: AvisoPaciente | null };

function CartaoPedido({ p, agora, aberto, onFeito }: { p: Pedido; agora: string; aberto: boolean; onFeito: (f: Feito) => void }) {
  const act = useAction();
  const [inicio, setInicio] = useState<string | null>(p.horario && !p.passou ? p.horario : p.alternativas?.[0]?.inicio ?? null);
  const [rep, setRep] = useState(fixa(p) ? 12 : 1);
  const [forcar, setForcar] = useState(false);
  const [recusar, setRecusar] = useState(false);
  const [mudar, setMudar] = useState(false);
  // "Já sou paciente": the number typed points to a record, it doesn't prove who typed it. The psychologist always
  // sees (and may change) who it is; the request is linked by itself only when one record has that number. With no
  // record linked, it may also be someone new (a slip on the page, a relative): then it is a first time like any other
  const ehPaciente = p.tipo === "recorrente";
  const [quem, setQuem] = useState<number | "" | "nova">(p.patient_id ?? "");
  const comoNova = ehPaciente && quem === "nova";
  const { data: pts } = useData<PatientRow[]>(ehPaciente ? "/patients" : null);
  const candidatos = p.candidatos ?? [];
  const outros = (pts ?? []).filter((x) => x.status === "ativo" && !candidatos.some((c) => c.id === x.id));
  const nomeQuem = candidatos.find((c) => c.id === quem)?.nome ?? pts?.find((x) => x.id === quem)?.nome ?? p.paciente_nome ?? p.nome;
  const escolhido = p.alternativas?.find((a) => a.inicio === inicio);
  // the time asked for has something over it: an event or another request can be booked over, a session can't
  const ocupado = inicio === p.horario && p.livre === false;
  const branda = !!p.motivo?.includes("mesmo assim");
  const corpo = () => ({ inicio, repetir: p.tipo === "novo" || comoNova ? rep : undefined, forcar, patient_id: ehPaciente && typeof quem === "number" ? quem : undefined,
    novo: comoNova || undefined });
  const confirmar = async () => {
    if (!inicio) return;
    const r = await act(() => api.post<Confirmado>(`/agenda/pedidos/${p.id}/confirmar`, corpo()));
    if (!r) return;
    // a holiday left without a session (a new series skips it; a fixed time moving calls it off), or a date already taken
    const fora = [...(r.feriados ?? []).map((f) => `${dm(f.inicio)} (${f.feriado})`), ...(r.puladas ?? []).map((x) => `${dm(x.inicio)} (${x.motivo.replace(/^Feriado \((.*)\)\.$/, "$1").replace(/\.$/, "")})`)];
    const n = r.movidas ?? r.ids?.length ?? 1;
    onFeito({ nome: ehPaciente && !comoNova ? nomeQuem : p.nome, patient_id: r.patient_id, novo: r.novo !== false, quando: inicio, n, de: n + (r.puladas?.length ?? 0) + (r.movidas !== undefined ? fora.length : 0),
      fora, muda: r.movidas !== undefined, aviso: r.aviso });
  };
  // a patient's new fixed time moves their whole series: said out loud (with the holidays it leaves out), and confirmed with the person first
  const mudaFixo = ehPaciente && fixa(p) && !comoNova;
  const [semFeriado, setSemFeriado] = useState<string[]>([]);
  const abrirMudar = () => {
    setMudar(true);
    setSemFeriado([]);
    api.post<{ feriados?: { inicio: string; feriado: string }[] }>(`/agenda/pedidos/${p.id}/confirmar`, { ...corpo(), simular: true })
      .then((r) => setSemFeriado((r.feriados ?? []).map((f) => `${dm(f.inicio)} (${f.feriado})`)), () => {});
  };
  const status = p.passou ? <Chip tone="outline">O horário pedido já passou</Chip>
    : p.horario && p.livre === false ? <Chip tone="bad">Não está mais livre</Chip>
    // the hold never outlasts the time asked for (agenda.reserva_ate): one that ends there needs no second date
    : p.horario && p.reservado ? <Chip tone="ok"><Clock size={12} aria-hidden />{p.reserva_ate! < p.horario ? `Reservado até ${quandoTxt(p.reserva_ate!)}` : "Reservado até o horário pedido"}</Chip>
    : p.horario ? <Chip tone="warn">A reserva de 72 horas venceu</Chip> : null;

  return (
    <li className={`card ag-pedido-card ${aberto ? "destaque" : ""}`} id={`pedido-${p.id}`}>
      <div className="row" style={{ alignItems: "flex-start", gap: 12 }}>
        <span className="avatar" aria-hidden>{initials(p.nome)}</span>
        <div className="col grow" style={{ gap: 4 }}>
          <div className="row wrap" style={{ gap: 6 }}>
            <b>{p.nome}</b>
            <Chip tone={p.tipo === "novo" ? "brand" : undefined}>{p.tipo === "novo" ? "Pessoa nova" : "Diz que já é paciente"}</Chip>
            <Chip tone="outline">{p.pedido}</Chip>
            <span className="tiny muted">Chegou {haQuanto(p.criado_em, agora)}{p.contatado_em ? `, respondido ${haQuanto(p.contatado_em, agora)}` : ""}</span>
          </div>
          {ehPaciente && p.patient_id && p.paciente_nome && (
            <span className="small">O WhatsApp bate com o cadastro de <a href={`/pacientes/${p.patient_id}`} onClick={onLink(`/pacientes/${p.patient_id}`)}>{p.paciente_nome}</a>. Confirme com a pessoa antes.</span>
          )}
          {p.horario ? (
            <div className="row wrap" style={{ gap: 8 }}>
              <span>Pediu <b>{fixa(p) ? `${fixoTxt(p.horario)}, a partir de ${dm(p.horario)}` : quandoTxt(p.horario)}</b></span>{status}
            </div>
          ) : <span className="small muted">Não escolheu horário{p.preferencia ? `. Prefere: ${p.preferencia}` : "."}</span>}
          {p.motivo && <span className="small ag-ruim">{p.motivo.replace(/ Para marcar mesmo assim, confirme\.$/, "")}</span>}
          {fixa(p) && p.livre && p.serie_livre === false && <span className="small ag-ruim">Esse horário não fica livre em todas as próximas semanas.</span>}
          {p.mensagem && <span className="small" style={{ whiteSpace: "pre-wrap" }}>"{p.mensagem}"</span>}
        </div>
      </div>

      {!!p.alternativas?.length && (
        <div className="field">
          <span>{p.horario ? "Outras opções que a agenda sugere" : "Horários que a agenda sugere"}</span>
          <div className="ag-horas" role="group" aria-label="Opções de horário">
            {p.horario && !p.passou && (
              <button type="button" className={`ag-hora ${inicio === p.horario ? "on" : ""}`} aria-pressed={inicio === p.horario} onClick={() => setInicio(p.horario)}>
                <b>{fixa(p) ? `${fixoTxt(p.horario)[0].toUpperCase()}${fixoTxt(p.horario).slice(1)}` : quandoTxt(p.horario)}</b><span>O horário pedido</span>
              </button>
            )}
            {p.alternativas.map((a) => <HorarioBotao key={a.inicio} h={a} on={a.inicio === inicio} rotulo={fixa(p) && a.fixo ? `${a.fixo[0].toUpperCase()}${a.fixo.slice(1)}` : undefined} onClick={() => setInicio(a.inicio)} />)}
          </div>
          {escolhido && <Motivos h={escolhido} compacto />}
        </div>
      )}

      {ehPaciente && (
        <Field label={p.patient_id ? `Paciente (escreveu "${p.nome}")` : candidatos.length > 1 ? "O WhatsApp bate com mais de um cadastro. Quem é?" : "O WhatsApp não bate com nenhum cadastro. Quem é?"}>
          <select className="input" value={quem} onChange={(e) => { setQuem(e.target.value === "nova" ? "nova" : Number(e.target.value) || ""); setMudar(false); }}>
            <option value="">Escolha o paciente</option>
            {!p.patient_id && <option value="nova">É uma pessoa nova: cadastrar</option>}
            {candidatos.length > 0 && <optgroup label="Com esse WhatsApp">{candidatos.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}</optgroup>}
            {outros.length > 0 && <optgroup label={candidatos.length ? "Outros pacientes" : "Pacientes"}>{outros.map((x) => <option key={x.id} value={x.id}>{x.nome}</option>)}</optgroup>}
          </select>
        </Field>
      )}
      {comoNova && <span className="small muted">{first(p.nome)} ganha um cadastro novo, com o nome e o WhatsApp do pedido. Depois é só completar.</span>}
      {mudar && inicio && (
        <div className="confirm neutro">
          <span className="small">{first(nomeQuem)} passa a vir <b>{art("nas", fixoTxt(inicio))}</b>, a partir de {dm(inicio)}. As próximas sessões e as cobranças em aberto acompanham, e a mensagem com o novo horário fica pronta para você enviar.
            {semFeriado.length > 0 && <> <b>{semFeriado.join(", ")}</b> {semFeriado.length === 1 ? "fica" : "ficam"} sem sessão, por ser feriado.</>} Confirme antes com a pessoa.</span>
          <div className="row wrap">
            <button type="button" className="btn sm primary" onClick={confirmar}>Mudar o horário fixo</button>
            <ZapLink tel={p.telefone} texto={`Oi, ${first(nomeQuem)}. Recebi o seu pedido pela minha página: passar as nossas sessões para ${art("as", fixoTxt(inicio))}, a partir de ${dm(inicio)}. Confirma?`}>Confirmar com {first(nomeQuem)} no WhatsApp</ZapLink>
            <button type="button" className="btn sm ghost" onClick={() => setMudar(false)}>Cancelar</button>
          </div>
        </div>
      )}
      {ocupado && branda && (
        <label className="note row small" style={{ gap: 10, alignItems: "flex-start" }}>
          <input type="checkbox" checked={forcar} onChange={(e) => setForcar(e.target.checked)} style={{ marginTop: 2 }} />
          <span>O horário pedido tem algo marcado por cima. <b>Marcar mesmo assim</b>.</span>
        </label>
      )}
      {recusar ? (
        <div className="confirm">
          <span className="small">Recusar o pedido de {p.nome}? Ele sai da lista e o horário volta a ficar livre.</span>
          <div className="row wrap">
            <ZapLink tel={p.telefone} texto={p.texto_recusa ?? ""} className="btn sm danger" onAbrir={() => { void act(() => api.post(`/agenda/pedidos/${p.id}/recusar`), `Pedido de ${p.nome} recusado.`); }}>Recusar e avisar no WhatsApp</ZapLink>
            <button type="button" className="btn sm danger" onClick={() => act(() => api.post(`/agenda/pedidos/${p.id}/recusar`), `Pedido de ${p.nome} recusado.`)}>Só recusar</button>
            <button type="button" className="btn sm ghost" onClick={() => setRecusar(false)}>Manter o pedido</button>
          </div>
        </div>
      ) : (
        <div className="row wrap ag-pedido-acoes">
          {p.tipo === "novo" || comoNova ? (
            <label className="row small" style={{ gap: 6 }}>
              <span className="muted">Marcar</span>
              <select className="input" style={{ width: "auto" }} value={rep} onChange={(e) => setRep(Number(e.target.value))} aria-label="Quantas sessões marcar">
                {REPETIR.map(([n, l]) => <option key={n} value={n}>{l}</option>)}
              </select>
            </label>
          ) : null}
          <button type="button" className="btn sm primary" disabled={!inicio || (ehPaciente && !quem) || (ocupado && (!branda || !forcar)) || mudar}
            onClick={() => (mudaFixo ? abrirMudar() : confirmar())}>
            {inicio ? `Confirmar ${quandoTxt(inicio)}` : "Escolha um horário"}</button>
          {p.texto_oferta && (
            <ZapLink tel={p.telefone} texto={p.texto_oferta} onAbrir={() => { api.post(`/agenda/pedidos/${p.id}/oferecer`).then(changed, () => {}); }}>Oferecer outros horários</ZapLink>
          )}
          <button type="button" className="btn sm ghost" onClick={() => setRecusar(true)}>Recusar</button>
        </div>
      )}
    </li>
  );
}

export default function Pedidos() {
  const { ov } = useApp();
  const act = useAction();
  const loc = useLocation();
  const aberto = Number(loc.params.get("p")) || null;
  const { data, error, reload } = useData<Pedido[]>("/agenda/pedidos", 60000, true);
  const [feito, setFeito] = useState<Feito | null>(null);
  useEffect(() => {
    if (aberto && data) document.getElementById(`pedido-${aberto}`)?.scrollIntoView({ block: "center" });
  }, [aberto, data]);
  if (error && !data) return <ErrorBox msg={error} retry={reload} />;
  if (!data || !ov) return <Loading />;
  const mostra = !!ov.perfil.mostrar_horarios && !!ov.perfil.aceitando;
  return (
    <>
      {feito && (
        <div className="note brand row wrap ag-feito" role="status">
          <CheckCircle2 size={18} aria-hidden />
          <span className="grow">{feito.novo ? <><b>{feito.nome}</b> agora é paciente</> : feito.muda ? <>Horário fixo de <b>{feito.nome}</b> mudado</> : <>Marcado para <b>{feito.nome}</b></>},{" "}
            {feito.n > 1 ? `${feito.fora.length ? `${feito.n} de ${feito.de}` : feito.n} sessões a partir de` : "com a sessão de"} {quandoTxt(feito.quando)}.
            {feito.fora.length > 0 && ` ${feito.fora.join(", ")} ${feito.fora.length === 1 ? "ficou" : "ficaram"} de fora${feito.muda ? ", sem sessão" : ""}.`}
            {feito.aviso && !feito.aviso.automatico && ` A mensagem para ${first(feito.aviso.nome)} está pronta para sair do seu WhatsApp.`}</span>
          {feito.aviso && !feito.aviso.automatico && feito.aviso.telefone && (
            <ZapLink tel={feito.aviso.telefone} texto={feito.aviso.texto} onAbrir={() => { if (feito.aviso?.outbox_id) api.post(`/outbox/${feito.aviso.outbox_id}/enviada`).then(changed, () => {}); }}>Enviar pelo WhatsApp</ZapLink>
          )}
          {feito.novo && <a className="btn sm primary" href={`/pacientes/${feito.patient_id}?aba=cadastro`} onClick={onLink(`/pacientes/${feito.patient_id}?aba=cadastro`)}>Completar o cadastro</a>}
          <button type="button" className="btn sm ghost" onClick={() => setFeito(null)}>Fechar</button>
        </div>
      )}
      {!mostra && (
        <div className="note row wrap" style={{ justifyContent: "space-between" }}>
          <span>{ov.perfil.aceitando ? "Os horários livres não aparecem na sua página. Mostrando, quem chega já escolhe um e ele fica reservado para você confirmar." : "Sua página está como lista de espera, sem horários à mostra."}</span>
          {ov.perfil.aceitando ? <button type="button" className="btn sm primary" onClick={() => act(() => api.put("/profile", { mostrar_horarios: true }), "Os horários livres aparecem na sua página.")}>Mostrar os horários na página</button>
            : <a className="btn sm" href="/divulgacao?aba=bio" onClick={onLink("/divulgacao?aba=bio")}>Abrir Link na bio</a>}
        </div>
      )}
      {data.length === 0 ? (
        <section className="card"><Vazio cena="em-espera" titulo="Nenhum pedido esperando">Quem escolhe um horário na sua página aparece aqui. Enquanto você não confirma nem oferece outro, o horário fica reservado por até 72 horas.</Vazio></section>
      ) : (
        <ol className="ag-pedidos">
          {data.map((p) => <CartaoPedido key={p.id} p={p} agora={ov.agora} aberto={p.id === aberto} onFeito={(f) => { setFeito(f); if (aberto) navigate("/agenda?aba=pedidos", true); }} />)}
        </ol>
      )}
    </>
  );
}
