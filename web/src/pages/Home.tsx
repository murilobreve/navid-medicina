import { lazy, Suspense, useState } from "react";
import { useAcesso, useApp } from "../App";
import { api } from "../lib/api";
import { ago, fimDe, first, hm, money, monthName, parse, plural, signedPct, until } from "../lib/format";
import { onLink } from "../lib/router";
import { Carregando, Chip, Kpi, PageHead, StatusChip, useAction, useData } from "../components/ui";
import Pendencias from "../components/Pendencias";
import { Cena, type NomeCena } from "../components/Desenhos";
import { useSala } from "../components/Meet";
const TesteAparelhos = lazy(() => import("../components/TesteAparelhos"));
import type { Activity, Appointment, MigracoesLista, Overview } from "../lib/types";

/** A session whose time passed with nothing recorded: neither done nor missed, and its room never opened. */
const semRegistro = (s: Appointment, agora: string) => ["agendada", "confirmada"].includes(s.status) && !s.iniciada_em
  && parse(s.inicio).getTime() + s.duracao * 60000 <= parse(agora).getTime();

/** The steps to the first session still to do, while the consultório is new (importing and Pix are offered with them,
 *  they don't keep them on screen). They stay until done, skipped or hidden. */
function passosPendentes(ov: Overview): number {
  const pp = ov.primeiros_passos;
  if (!pp || !pp.nova || pp.feitos.includes("todos")) return 0;
  return [!!(ov.perfil.nome && ov.perfil.crp), horariosFeitos(ov), ov.kpis.ativos > 0, !!pp.convidou, !!pp.marcou, pp.feitos.includes("camera")].filter((x) => !x).length;
}
const horariosFeitos = (ov: Overview) => !!ov.primeiros_passos?.horarios || !!ov.primeiros_passos?.feitos.includes("horarios") || ov.kpis.proximos_7_dias > 0;

export default function Home() {
  const { ov, user } = useApp();
  const acesso = useAcesso();
  const p0 = ov?.proxima;
  const clinP = !!p0 && acesso.clinico(p0.patient_id);
  const { data: sala } = useSala(clinP ? p0?.id : undefined);
  if (!ov) return <Carregando />;
  const k = ov.kpis;
  const mes = monthName(parse(ov.agora).getMonth());
  const delta = k.recebido_mes_anterior > 0 ? k.recebido_mes / k.recebido_mes_anterior - 1 : null;
  const p = ov.proxima;
  const meet = p && sala?.id === p.id && sala.sala.tipo === "meet" ? sala.sala.link : null;
  const restantes = ov.sessoes.filter((s) => ["agendada", "confirmada", "andamento"].includes(s.status) && s.inicio >= ov.agora.slice(0, 11) + "00:00");
  // today's sessions whose time passed with nothing recorded: the day is not "all done" while they wait
  const pendentes = ov.sessoes.filter((s) => semRegistro(s, ov.agora));
  const vivas = ov.sessoes.filter((s) => s.status !== "cancelada");
  const faltas = vivas.filter((s) => s.status === "faltou").length;
  const todasFeitas = vivas.length > 0 && vivas.every((s) => s.status === "realizada" || s.status === "faltou");
  const registrar = pendentes.length ? `/agenda?sessao=${pendentes[0].id}` : "/agenda";
  // a new consultório: nothing to count yet, so one card for the day instead of zeros and the same "no sessions" four times
  const vazia = !acesso.membro && k.ativos === 0 && ov.sessoes.length === 0 && k.proximos_7_dias === 0;
  const passos = acesso.master && passosPendentes(ov) > 0;
  const fin = acesso.pode("financeiro_ver");
  const verPac = (pid: number) => acesso.pode("pacientes_ver") || acesso.clinico(pid);
  // in progress: since the room opened (it may be before the time); past its time and not opened yet, how long ago it began
  const quando = !p ? "" : p.status === "andamento" ? `Começou às ${hm(p.iniciada_em ?? p.inicio)}`
    : p.inicio > ov.agora ? until(p.inicio, ov.agora) : `o horário começou ${ago(p.inicio, ov.agora)}`;
  const hora = Number(ov.agora.slice(11, 13));
  const saudacao = hora >= 5 && hora < 12 ? "Bom dia" : hora >= 12 && hora < 18 ? "Boa tarde" : "Boa noite";

  return (
    <>
      {acesso.membro ? <PageHead title={`Bom trabalho, ${first(user?.nome ?? "")}`} sub={`O dia da clínica pelo seu acesso de ${user?.equipe?.funcao_nome ?? "equipe"}.`} />
        : vazia
        ? <PageHead title="Sua clínica começa aqui" sub="Um passo de cada vez. Deixe o essencial pronto para atender." />
        : <PageHead title={`${saudacao}, ${first(ov.perfil.nome || user?.nome || "")}`} />}

      {/* both come with the overview, so they are there in the first frame instead of pushing the screen down */}
      {/* with a session today, only the next step: the session card stays in the first screen (on the phone too) */}
      {passos ? <PrimeirosPassos ov={ov} curto={!!p && p.inicio.slice(0, 10) === ov.agora.slice(0, 10)} /> : ov.autenticador === false && <AvisoDoisPassos clinico={acesso.algumClinico} />}

      {/* the next session and the list side by side; on the phone the session, the day's agenda, then the list */}
      <div className={`inicio-grade ${!p && ov.sessoes.length === 0 ? "dia-vazio" : ""} ${vazia ? "nova" : ""}`}>
        {p ? (
          <section className="card dark heroi-sessao inicio-heroi" aria-labelledby="next-h">
            <div className="conteudo">
              <span className="sobre" id="next-h">{p.status === "andamento" ? "Sessão em andamento" : p.primeira ? "Próxima: primeira sessão" : "Próxima sessão"}</span>
              <span className="hora">{hm(p.inicio)}<small>até {fimDe(p.inicio, p.duracao)}</small></span>
              <h2>{p.nome}</h2>
              <StatusChip s={p.status} />
              <span className="linha">{quando}{p.demanda ? `. ${p.demanda}` : ""}</span>
              {p.sala_espera_em && p.status !== "andamento" && <span className="wait next"><i />Na sala de espera desde {hm(p.sala_espera_em)}</span>}
              {/* as the confirmation in the list says it (app/pendencias.py _confirmar); someone already waiting needs no line */}
              {p.status === "agendada" && !p.sala_espera_em && <span className="linha">{p.lembrete_enviado_em || p.wa_enviado ? "Mensagem enviada, falta a resposta." : "Ainda sem confirmação."}</span>}
              {clinP ? <div className="acoes">
                {meet ? <>
                  <a className="btn brand" href={meet} target="_blank" rel="noopener noreferrer">Abrir o Meet</a>
                  <a className="btn" href={`/sala/${p.id}`} onClick={onLink(`/sala/${p.id}`)}>Anotações</a>
                </> : <a className="btn brand" href={`/sala/${p.id}`} onClick={onLink(`/sala/${p.id}`)}>{p.status === "andamento" ? "Voltar para a sala" : "Abrir sala de atendimento"}</a>}
                <a className="btn" href={`/pacientes/${p.patient_id}`} onClick={onLink(`/pacientes/${p.patient_id}`)}>Ver prontuário</a>
              </div> : verPac(p.patient_id) && <div className="acoes"><a className="btn brand" href={`/pacientes/${p.patient_id}`} onClick={onLink(`/pacientes/${p.patient_id}`)}>Ver cadastro</a></div>}
            </div>
            <Cena nome="escuta" />
          </section>
        ) : (
          <section className="card dark heroi-sessao vazio-dia inicio-heroi" aria-labelledby="next-h">
            <Cena nome="noite" />
            <h2 id="next-h" className="h3" style={{ fontSize: 19 }}>{pendentes.length ? `${pendentes.length === 1 ? "Falta" : "Faltam"} registrar ${plural(pendentes.length, "sessão", "sessões")} de hoje`
              : todasFeitas ? "As sessões de hoje acabaram" : k.sessoes_hoje ? "Nenhuma outra sessão hoje" : "Seu dia tem espaço"}</h2>
            <span className="linha">{pendentes.length ? `Diga se ${pendentes.length === 1 ? "ela" : "cada uma"} aconteceu ou se a pessoa faltou. Assim a evolução e a cobrança ficam certas.`
              : todasFeitas ? "Bom descanso. Amanhã a agenda continua aqui." : k.sessoes_hoje ? "Amanhã a agenda continua aqui."
              : vazia ? "Quando a primeira sessão for marcada, seu dia aparece aqui." : "Quando você marcar uma sessão, ela aparece aqui."}</span>
            {acesso.pode("agenda_ver") && <div className="acoes">{pendentes.length
              ? <a className="btn brand" href={registrar} onClick={onLink(registrar)}>Registrar agora</a>
              : <a className="btn brand" href="/agenda" onClick={onLink("/agenda")}>Abrir a agenda</a>}</div>}
          </section>
        )}

        <Pendencias agora={ov.agora} alertas={ov.alertas} />

        {!vazia && <div className="kstrip inicio-kpis">
        <Kpi lead label="Sessões hoje" value={k.sessoes_hoje ? `${k.feitas_hoje} de ${k.sessoes_hoje}` : "0"} href={pendentes.length ? registrar : undefined} onClick={pendentes.length ? onLink(registrar) : undefined}
          sub={pendentes.length ? <span style={{ color: "var(--warn)", fontWeight: 600 }}>{plural(pendentes.length, "sem registro", "sem registro")}</span>
            : !p ? (todasFeitas ? (faltas ? `${plural(faltas, "falta", "faltas")}, as outras feitas` : "todas feitas") : k.sessoes_hoje ? "nenhuma outra hoje" : "nenhuma marcada")
            : p.status === "andamento" ? `começou às ${hm(p.iniciada_em ?? p.inicio)}`
            : p.inicio > ov.agora ? `a próxima às ${hm(p.inicio)}` : `a das ${hm(p.inicio)} ainda não começou`} />
        {fin && <Kpi label={`Recebido de sessões em ${mes}`} value={money(k.recebido_mes, true)}
          sub={delta !== null ? <span><b className="num" style={{ color: delta >= 0 ? "var(--ok)" : "var(--bad)" }}>{signedPct(delta)}</b> sobre o mesmo ponto do mês passado</span>
            : k.recebido_mes > 0 ? "primeiro mês com recebimentos" : "nenhum recebimento ainda"} />}
        {/* the cash view (charges less what plans withhold, plus other entries): the same base as the fluxo it opens */}
        {fin && <Kpi label="Em aberto até hoje" value={money(k.a_receber, true)} href="/financeiro?aba=fluxo" onClick={onLink("/financeiro?aba=fluxo")}
          sub={k.atrasado > 0 ? <span style={{ color: "var(--bad)" }}>{money(k.atrasado, true)} em atraso</span> : "nada em atraso"} />}
        <Kpi label="Pacientes em atendimento" value={k.ativos} sub={`${plural(k.proximos_7_dias, "sessão", "sessões")} nos próximos 7 dias`} />
        </div>}

        {/* with nothing today the session card already says so: no second "Nenhuma sessão hoje" */}
        {acesso.pode("agenda_ver") && ov.sessoes.length > 0 && <section className="card inicio-agenda" aria-labelledby="day-h">
          <div className="cab-card"><h2 id="day-h">Agenda de hoje</h2><a className="linkbtn" href="/agenda" onClick={onLink("/agenda")}>Ver semana</a></div>
          <ul className="dia-lista">
            {ov.sessoes.map((s) => (
              <li key={s.id} className={["realizada", "cancelada", "faltou"].includes(s.status) ? "done" : ""}>
                <span className="h">{hm(s.inicio)}</span>
                {verPac(s.patient_id) ? <a className="nm" href={`/pacientes/${s.patient_id}`} onClick={onLink(`/pacientes/${s.patient_id}`)}>{s.nome}</a> : <span className="nm">{s.nome}</span>}
                <span className="dia-chips">
                  {s.sala_espera_em && ["agendada", "confirmada"].includes(s.status) && <Chip tone="brand" dot>Na sala de espera</Chip>}
                  {semRegistro(s, ov.agora) ? <a className="sem-registro" href={`/agenda?sessao=${s.id}`} onClick={onLink(`/agenda?sessao=${s.id}`)} title="Registrar se aconteceu ou se faltou"><Chip tone="warn">Sem registro</Chip></a>
                    : p && s.id === p.id && s.status !== "andamento" ? <Chip tone="brand">A seguir</Chip> : <StatusChip s={s.status} primeira={s.status !== "realizada" ? s.primeira : 0} />}
                </span>
              </li>
            ))}
          </ul>
          {restantes.length === 0 && <p className="small muted" style={{ marginTop: 10 }}>Tudo feito por hoje.</p>}
        </section>}

        {acesso.clinico() && !vazia && <section className="card inicio-cuidando" aria-labelledby="feed-h">
          <div className="cab-card" style={{ flexDirection: "column", alignItems: "flex-start", gap: 4 }}><h2 id="feed-h">A clínica está cuidando</h2>
            <span className="small muted">O que já aconteceu hoje, sem tirar o seu tempo.</span></div>
          <Cuidando items={ov.atividade.slice(0, 6)} />
          <a className="linkbtn" href="/automacoes?aba=registro" onClick={onLink("/automacoes?aba=registro")}>Ver todo o registro</a>
        </section>}
      </div>
    </>
  );
}

const ADIADO = "navid:autenticador-adiado";   // "Agora não", on this browser
const lerAdiado = () => { try { return Number(localStorage.getItem(ADIADO)) || 0; } catch { return 0; } };

/** Until the authenticator app is on: the e-mail code depends on the inbox staying safe, the app doesn't. "Agora não"
 *  hides it for two weeks on this browser. */
function AvisoDoisPassos({ clinico }: { clinico: boolean }) {
  const [adiado, setAdiado] = useState(lerAdiado);
  if (adiado > Date.now()) return null;
  const adiar = () => {
    const ate = Date.now() + 14 * 86400_000;
    try { localStorage.setItem(ADIADO, String(ate)); } catch { /* private mode: hidden until the page reloads */ }
    setAdiado(ate);
  };
  return (
    <section className="note brand row wrap" style={{ gap: 12, alignItems: "center", justifyContent: "space-between" }} aria-label="Proteja a sua conta">
      <span className="small" style={{ flex: "1 1 320px" }}><b>{clinico ? "Proteja o acesso aos prontuários." : "Proteja o acesso à clínica."}</b> Ligue o aplicativo autenticador no seu celular: mesmo com a sua senha, ninguém entra sem o código dele.</span>
      <span className="row" style={{ gap: 8 }}>
        <a className="btn sm primary" href="/configuracoes?aba=seguranca" onClick={onLink("/configuracoes?aba=seguranca")}>Ligar agora</a>
        <button type="button" className="btn sm ghost" onClick={adiar}>Agora não</button>
      </span>
    </section>
  );
}

/** A new consultório: the way to the first session, a step at a time. What is done folds into one line, so the next
 *  step is always the first thing; an optional one can be skipped, and the whole card can go away. */
function PrimeirosPassos({ ov, curto }: { ov: Overview; curto?: boolean }) {
  const act = useAction();
  const [testar, setTestar] = useState(false);
  // whoever brought patients and agenda from another system already did the import
  const { data: importacoes } = useData<MigracoesLista>("/migracoes");
  const importou = !!importacoes?.migracoes.some((x) => x.status === "importada");
  const pp = ov.primeiros_passos;
  const feitos = pp?.feitos ?? [];
  const pid = pp?.paciente ?? null;
  const marcar = (passo: string) => act(() => api.post("/pendencias/marcar", { chave: `passo:${passo}`, feita: true }), undefined, ["/pendencias", "/overview"]);
  const fecharTeste = () => { setTestar(false); if (!feitos.includes("camera")) void marcar("camera"); };
  type Passo = { cena: NomeCena; titulo: string; texto: string; feito: boolean; acao: string; link?: string; fazer?: () => void; pular?: [string, string] };
  const passos: Passo[] = [
    { cena: "inicio-endereco", titulo: "Seus dados", texto: "Nome e CRP, como aparecem para os pacientes e nos recibos.", link: "/configuracoes", feito: !!(ov.perfil.nome && ov.perfil.crp), acao: "Completar" },
    // still the default hours (app/seed.py HORARIOS) while this step waits: it says which, so "Já estão certos" is an informed answer
    { cena: "inicio-horarios", titulo: "Seus horários", texto: horariosFeitos(ov) ? "Os dias e as horas em que você atende." : "Os dias e as horas em que você atende. Por enquanto: segunda a sexta, das 8h às 20h, com almoço das 12h às 13h.",
      link: "/configuracoes?aba=atendimento", feito: horariosFeitos(ov), acao: "Definir horários", pular: ["horarios", "Já estão certos"] },
    { cena: "inicio-paciente", titulo: "Primeiro paciente", texto: "Nome, CPF e celular bastam para começar.", link: "/pacientes?novo=1", feito: ov.kpis.ativos > 0, acao: "Cadastrar paciente" },
    { cena: "fila-entrada", titulo: "Convidar para o app", texto: "Mande o link pelo WhatsApp: é por ele que o paciente entra nas sessões por vídeo.",
      link: pid ? `/pacientes/${pid}?whatsapp=convite` : "/pacientes?novo=1", feito: !!pp?.convidou, acao: "Mandar o convite" },
    { cena: "agenda", titulo: "Primeira sessão", texto: "Escolha um horário: o paciente recebe a mensagem com o dia e o link.",
      link: pid ? `/pacientes/${pid}?marcar=1` : "/agenda", feito: !!pp?.marcou, acao: "Marcar sessão" },
    { cena: "aguardando-paciente", titulo: "Câmera e microfone", texto: "Confira antes da primeira sessão se o navegador vê e ouve você.",
      fazer: () => setTestar(true), feito: feitos.includes("camera"), acao: "Testar agora" },
  ];
  const n = passos.filter((x) => x.feito).length;
  const prontos = passos.filter((x) => x.feito), faltam = passos.filter((x) => !x.feito);
  const depois = [!importou && !feitos.includes("importar") && { texto: "trazer pacientes de outro sistema", link: "/importar?inicio=1" },
    !ov.perfil.chave_pix && !feitos.includes("pix") && { texto: "cadastrar a chave Pix", link: "/configuracoes?aba=pagamentos" }].filter(Boolean) as { texto: string; link: string }[];
  return (
    <section className="col" style={{ gap: 12 }} aria-labelledby="passos-h">
      <div className="primeiros-cab">
        <h2 id="passos-h" className="h3">Até a primeira sessão</h2>
        <span className="small muted">{n} de {passos.length} feitos</span>
        <button type="button" className="linkbtn mudo" onClick={() => marcar("todos")}>Ocultar</button>
      </div>
      {prontos.length > 0 && <p className="small muted" style={{ margin: 0 }}>Feito: {prontos.map((x) => x.titulo.toLowerCase()).join(", ")}.</p>}
      <div className="primeiros cinco">
        {(curto ? faltam.slice(0, 1) : faltam).map((x, i) => (
          <section key={x.titulo} className={`card primeiro ${i === 0 ? "proximo" : ""}`}>
            <Cena nome={x.cena} />
            <span className="passo">{i === 0 ? "Próximo passo" : `Passo ${passos.indexOf(x) + 1}`}</span>
            <b>{x.titulo}</b>
            <p>{x.texto}</p>
            <span className="row wrap" style={{ gap: 6 }}>
              {x.link ? <a className={`btn sm ${i === 0 ? "primary" : ""}`} href={x.link} onClick={onLink(x.link)}>{x.acao}</a>
                : <button type="button" className={`btn sm ${i === 0 ? "primary" : ""}`} onClick={x.fazer}>{x.acao}</button>}
              {x.pular && <button type="button" className="btn sm ghost" onClick={() => marcar(x.pular![0])}>{x.pular[1]}</button>}
            </span>
          </section>
        ))}
      </div>
      {depois.length > 0 && (
        <p className="small muted" style={{ margin: 0 }}>Quando quiser: {depois.map((d, i) => (
          <span key={d.link}>{i > 0 && " · "}<a href={d.link} onClick={onLink(d.link)}>{d.texto}</a></span>
        ))}.</p>
      )}
      {testar && <Suspense fallback={null}><TesteAparelhos onClose={fecharTeste} /></Suspense>}
    </section>
  );
}

/** What happened today, as a line of dots: the platform's own work in the brand colour, yours in ink, the patient's hollow. */
function Cuidando({ items }: { items: Activity[] }) {
  if (!items.length) return <p className="muted small" style={{ margin: "14px 0" }}>Nada registrado ainda hoje.</p>;
  return (
    <ul className="cuidando">
      {items.map((a) => (
        <li key={a.id} className={a.tipo}>
          <span className="t">{hm(a.quando)}</span>
          <b>{a.tipo === "auto" ? "Navid" : first(a.autor)}</b> <span className="x">{a.texto}</span>
        </li>
      ))}
    </ul>
  );
}

// who did it, said to a screen reader before the name (the mark beside it only shows it)
const QUEM_E: Record<Activity["tipo"], string> = { auto: "Plataforma", psi: "Psicólogo(a)", equipe: "Equipe", pac: "Paciente" };

export function Feed({ items, now, full }: { items: Activity[]; now: string; full?: boolean }) {
  if (!items.length) return <p className="muted small">Nada registrado ainda hoje.</p>;
  return (
    <ul className="feed" style={full ? { maxHeight: "none" } : undefined}>
      {items.map((a) => (
        <li key={a.id}>
          <span className="t" title={a.quando.replace("T", " ")}>{full && a.quando.slice(0, 10) !== now.slice(0, 10) ? ago(a.quando, now) : hm(a.quando)}</span>
          <i className={`who-mark ${a.tipo}`} aria-hidden />
          <span><span className="sr-only">{QUEM_E[a.tipo]}: </span><b style={{ fontWeight: 600 }}>{a.tipo === "auto" ? "Navid" : first(a.autor)}</b> {a.texto}</span>
        </li>
      ))}
    </ul>
  );
}
