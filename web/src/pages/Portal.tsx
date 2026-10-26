import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useApp } from "../App";
import { api } from "../lib/api";
import { DIAS_CURTOS, dm, first, hm, money, parse, until, when } from "../lib/format";
import { onLink, useLocation } from "../lib/router";
import { pixCode } from "../lib/pix";
import { CHARGE, Chip, Drawer, ErrorBox, Field, Loading, PageHead, useAction, useConfirmar, useData, Vazio } from "../components/ui";
import { BoasVindas, FaixaConsultorio } from "../components/Marca";
import { RegistroItem } from "../components/Registro";
import { CartaAlta, CheckinFeito, CheckinForm, Crise, Escala10, janelaCheckin, Limite, quem, quemCom, Remarcar, SeuDia, useRascunho, usePaciente, zapDaClinica } from "./Jornada";
import { ContratoPendente } from "../components/ContratoLeitura";
import { ClipboardCheck, ClipboardList, FileCheck, FileText, Lock, ShieldCheck, X } from "lucide-react";
import type { Appointment, Campo, Charge, Patient, ScaleDef } from "../lib/types";
import type { Marca } from "../lib/marca";
import { chegouPeloMeet, ConsentimentoPaciente, LembretesPortal, LinkNotaFiscal, PixAutomatico, useNotasDoPaciente } from "../components/DoPaciente";
import { AvisosAparelho } from "../components/Avisos";
import { LinksLegais } from "../components/LinksLegais";

// the limits the server keeps (app/main.py, app/questionario_inicial.py): over them a text is refused, never cut
const REGISTRO_MAX = 4000;
const REGISTRO_TEXTO_MAX = 20000;  // a free diary entry, as abordagens.campo_max
const RESPOSTA_MAX = 4000;
const HUMOR_MAX = 1000;
const TAREFA_MAX = 4000;

/** A charge as the patient sees it: `informado_em` once they said they paid and the psychologist has not confirmed yet;
 *  `recibo_enviado_em` once its comprovante really went out (only prepared, it has just `recibo_em`). */
type Cobranca = Charge & { informado_em?: string | null; receita_em?: string | null; recibo_enviado_em?: string | null };

/** "Responder GAD-7", "Responder o questionário “Sono”": the questionnaire's own name, for a list of them. */
const nomeQuestionario = (titulo: string) => { const n = titulo.replace(/^Responder\s+(o\s+)?/, ""); return n.charAt(0).toUpperCase() + n.slice(1); };
/** "a, b e c" */
const emLista = (xs: string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(", ")} e ${xs[xs.length - 1]}` : xs[0] ?? "");

/** The sessions still ahead (and the one going on), the nearest first. A room left open long after its end does not count. */
function vivas(p: Patient, now: string): Appointment[] {
  return p.sessoes.filter((s) => s.status === "andamento" ? addMin(s.inicio, s.duracao + 60) > now
    : ["agendada", "confirmada"].includes(s.status) && addMin(s.inicio, s.duracao) > now).sort((a, b) => a.inicio.localeCompare(b.inicio));
}

export function PortalHome({ pid }: { pid: number }) {
  const { pub: ov, marca } = useApp();
  const [perto, setPerto] = useState(false);
  // near the session the screen asks more often: the psychologist opening the room shows up quickly
  const { data: p, error, reload } = usePaciente(pid, perto ? 20000 : 60000);
  const act = useAction();
  // the number is of this moment; only what was written waits on the phone (a reload or switching apps does not lose it)
  const [humor, setHumor] = useState<number | null>(null);
  const [humorTxt, setHumorTxt, limparHumorTxt] = useRascunho(`${pid}:humor`, "");
  const [outroHumor, setOutroHumor] = useState(false);
  const [desmarcar, setDesmarcar] = useState(false);
  const [remarcar, setRemarcar] = useState(false);
  const [mudarCk, setMudarCk] = useState(false);
  const [aberto, setAberto] = useState<"contrato" | "intake" | null>(null);
  const lista = p && ov ? vivas(p, ov.agora) : [];
  const prox = lista[0];
  const pertoAgora = !!prox && !!ov && (prox.status === "andamento" || (ov.agora >= addMin(prox.inicio, -15) && ov.agora <= addMin(prox.inicio, prox.duracao)));
  useEffect(() => { setPerto(pertoAgora); }, [pertoAgora]);
  // the contract accepted or the form sent: its window goes, and a new one later does not open by itself
  const temContrato = !!p?.contrato_atual && p.status !== "alta";
  const novo = !!p && p.status !== "alta" && !!p.questionario_inicial?.ativo && p.questionario_inicial.perguntas.length > 0 && Object.keys(p.anamnese ?? {}).length === 0;
  useEffect(() => { if ((aberto === "contrato" && !temContrato) || (aberto === "intake" && !novo)) setAberto(null); }, [aberto, temContrato, novo]);
  if (error && !p) return <ErrorBox msg={error} retry={reload} />;
  if (!p || !ov) return <Loading />;
  const now = ov.agora;
  const psi = ov.perfil.nome;
  const Psi = quem(psi, true);
  const zap = zapDaClinica(marca);
  const abre = prox ? addMin(prox.inicio, -10) : "";
  const pode = prox && now >= abre;
  const hoursLeft = prox ? (parse(prox.inicio).getTime() - parse(now).getTime()) / 3600000 : 0;
  const limite = ov.perfil.antecedencia_cancelamento;
  const humorHoje = p.humor.find((m) => m.criado_em.slice(0, 10) === now.slice(0, 10));
  // the questionnaires sent have their own tab (and count in the menu apart): here they wait in "Para você responder"
  const soTarefas = p.tarefas.filter((t) => !t.questionario);
  const pendentes = soTarefas.filter((t) => !t.feita_em);
  const questionarios = p.tarefas.filter((t) => !t.feita_em && t.questionario);
  const emAberto = (p.cobrancas as Cobranca[]).filter((c) => c.status === "pendente" && c.vencimento <= now.slice(0, 10) || c.status === "atrasado");
  const aPagar = emAberto.filter((c) => !c.informado_em);
  const alta = p.status === "alta";
  const emCurso = prox?.status === "andamento";
  const hoje = !!prox && prox.inicio.slice(0, 10) === now.slice(0, 10);
  // moving it: not while it happens or once the patient is in the waiting room; within the rule only by talking to the psychologist
  const podeMexer = !!prox && !emCurso && !prox.sala_espera_em && !alta;
  const naRegra = limite > 0 && hoursLeft < limite;
  // 24 hours before, the check-in takes the place of "how are you now": the same question, about the session
  const ck = janelaCheckin(p, prox, now);
  const formCk = ck.aberta && (!ck.feito || mudarCk);
  // a session on Google Meet: the patient opens the link (a new tab) and asks to join; opening it counts as arriving
  const meetProx = prox?.sala?.tipo === "meet" ? prox.sala.link : null;
  // at the consultório: the address, and the room only as a way out for a session that turns out to be by video
  const local = prox?.presencial ?? null;
  const comHumor = formCk || (p.config.recursos.humor && !alta);
  const nova = p.contratos_aceitos.length > 0 || !!p.contrato_aceito_em;
  const zapLink = zap && <> pelo <a href={zap} target="_blank" rel="noopener noreferrer">WhatsApp da clínica</a></>;

  const cartao = prox ? (
    <section className="card dark next">
      <h2 className="h3" style={{ color: "#EEF2F8" }}>{emCurso ? "Sua sessão está acontecendo" : "Sua próxima sessão"}</h2>
      <span className="when">{hm(prox.inicio)}</span>
      <span className="who">{emCurso ? (local ? "No consultório" : meetProx ? "Pelo Google Meet" : "Por vídeo") : `${when(prox.inicio, now).replace(/ às.*/, "")}, ${local ? "no consultório" : meetProx ? "pelo Google Meet" : "por vídeo"}`}</span>
      {prox.status === "confirmada" && <Chip tone="ok">Presença confirmada</Chip>}
      {local ? (local.endereco && <span className="small muted">{local.endereco}</span>)
        : meetProx ? <span className="small muted">{pode || emCurso ? `O link já está aberto. Você vai pedir para entrar e ${quem(psi)} aceita.` : `O link abre às ${hm(abre)}, ${until(abre, now)}.`}</span>
        : emCurso ? <span className="wait"><i />{Psi} já está na sala esperando você.</span>
        : prox.sala_espera_em ? <span className="wait"><i />Você está na sala de espera. {prox.inicio > now ? `${Psi} entra às ${hm(prox.inicio)}.` : `${Psi} entra em instantes.`}</span>
        : <span className="small muted">{pode ? "A sala de espera já está aberta." : `A sala de espera abre às ${hm(abre)}, ${until(abre, now)}.`}</span>}
      {ck.aberta && ck.feito && !mudarCk && <CheckinFeito c={ck.feito} psi={psi} onMudar={() => setMudarCk(true)} />}
      <div className="row wrap" style={{ marginTop: 4 }}>
        {local ? ((local.video && hoje || emCurso) && <a className="btn" href={`/paciente/sessao/${prox.id}`} onClick={onLink(`/paciente/sessao/${prox.id}`)}>Hoje é por vídeo? Entrar na sala</a>)
        : (hoje || emCurso) && meetProx ? <>
          {(pode || emCurso) && <a className="btn primary" href={meetProx} target="_blank" rel="noopener noreferrer" onClick={() => chegouPeloMeet(prox)}>Entrar pelo Google Meet</a>}
          <a className="btn" href={`/paciente/sessao/${prox.id}`} onClick={onLink(`/paciente/sessao/${prox.id}`)}>Preparar a sessão</a>
        </> : (hoje || emCurso) && <a className="btn primary" href={`/paciente/sessao/${prox.id}`} onClick={onLink(`/paciente/sessao/${prox.id}`)}>
          {emCurso ? "Entrar na sessão" : pode ? "Ir para a sessão" : "Preparar a sessão"}</a>}
        {/* with the room open, only the way in: confirming, moving or calling off would only stand next to it */}
        {!pode && !emCurso && prox.status === "agendada" && <button type="button" className="btn" onClick={() => act(() => api.patch(`/appointments/${prox.id}`, { status: "confirmada" }), "Presença confirmada.")}>Confirmar presença</button>}
        {!pode && podeMexer && !remarcar && !desmarcar && (naRegra
          ? <button type="button" className="btn" disabled aria-describedby="remarcar-regra">Remarcar</button>
          : <button type="button" className="btn" onClick={() => setRemarcar(true)}>Remarcar</button>)}
        {!pode && !emCurso && !desmarcar && !remarcar && <button type="button" className="btn" onClick={() => setDesmarcar(true)}>Desmarcar</button>}
      </div>
      {pode && !emCurso && !desmarcar && <button type="button" className="linkbtn small" style={{ color: "#B8C2D3", alignSelf: "flex-start" }} onClick={() => setDesmarcar(true)}>Não vou conseguir ir</button>}
      {!pode && podeMexer && naRegra && !remarcar && !desmarcar && <span id="remarcar-regra" className="small muted">Faltam menos de {limite} horas: para remarcar, fale com {quem(psi)}{zapLink}.</span>}
      {remarcar && <div className="next-acao" style={{ borderTop: "1px solid #2A3650", paddingTop: 10 }}><Remarcar a={prox} now={now} onFim={() => setRemarcar(false)} /></div>}
      {desmarcar && (
        <div className="col next-acao" style={{ gap: 8, borderTop: "1px solid #2A3650", paddingTop: 10 }}>
          <span className="small">{naRegra ? `Faltam menos de ${limite} horas: pela regra combinada, a sessão continua cobrada.` : (limite > 0 ? `Sem custo: faltam mais de ${limite} horas.` : "Sem custo.")}</span>
          <div className="row"><button type="button" className="btn sm primary" onClick={async () => { if (await act(() => api.patch(`/appointments/${prox.id}`, { status: "cancelada", por: "pac" }), `Sessão desmarcada. ${Psi} recebeu o aviso.`)) setDesmarcar(false); }}>Desmarcar sessão</button>
            <button type="button" className="btn sm" onClick={() => setDesmarcar(false)}>Manter a sessão</button></div>
        </div>
      )}
      <SessoesDepois lista={lista.slice(1, 5)} now={now} limite={limite} psi={psi} />
    </section>
  ) : !alta && (
    <section className="card dark next">
      <h2 className="h3" style={{ color: "#EEF2F8" }}>Sessões</h2>
      <p className="muted">Nada marcado por enquanto. Para marcar, fale com {quem(psi)}{zapLink}.</p>
    </section>
  );

  const humorCard = formCk && prox ? <CheckinForm key={prox.id} a={prox} now={now} psi={psi} inicial={ck.feito} onFeito={() => setMudarCk(false)} onVoltar={ck.feito ? () => setMudarCk(false) : undefined} />
    : comHumor && (
      <section className="card col" style={{ gap: 12 }}>
        <h2 className="h3">Como você está agora?</h2>
        {humorHoje && !outroHumor ? (
          <>
            <p className="muted">Hoje você registrou <b style={{ color: "var(--ink)" }}>{humorHoje.valor} de 10</b> às {hm(humorHoje.criado_em)}. {Psi} vê isso antes da sessão.</p>
            <div><button type="button" className="btn sm ghost" onClick={() => setOutroHumor(true)}>Registrar de novo</button></div>
          </>
        ) : (
          <>
            <Escala10 titulo="Como você está agora, de 0 a 10" oculto valor={humor} set={setHumor} min="muito mal" max="muito bem" />
            <label className="sr-only" htmlFor="humor-txt">Quer contar algo?</label>
            <textarea id="humor-txt" className="input" rows={2} maxLength={HUMOR_MAX} placeholder="Quer contar algo? (opcional)" value={humorTxt} onChange={(e) => setHumorTxt(e.target.value)} />
            <Limite n={humorTxt.length} max={HUMOR_MAX} />
            <div className="row wrap">
              <button type="button" className="btn primary" disabled={humor === null} onClick={async () => { if (await act(() => api.post(`/patients/${pid}/moods`, { valor: humor, texto: humorTxt }), "Humor registrado.")) { setHumor(null); limparHumorTxt(); setOutroHumor(false); } }}>Registrar humor</button>
              {outroHumor && <button type="button" className="btn ghost" onClick={() => setOutroHumor(false)}>Cancelar</button>}
            </div>
          </>
        )}
      </section>
    );

  return (
    <>
      <FaixaConsultorio m={marca} />
      <div className="portal-hello">
        <span className="contexto">Seu espaço com {psi || "a clínica"}</span>
        <h1>Olá, {first(p.nome)}</h1>
      </div>
      <CartaAlta p={p} psi={psi} />
      {(cartao || humorCard || temContrato || novo || questionarios.length > 0) && (
        <div className={`grid portal-topo ${cartao && humorCard ? "g2" : ""}`} style={{ alignItems: "start" }}>
          {cartao}
          {/* what the patient has to do, short: each opens in its own window */}
          {(temContrato || novo || questionarios.length > 0) && (
            <section className="card col pac-pend" style={{ gap: 4 }} aria-labelledby="pac-pend-t">
              <h2 className="h3" id="pac-pend-t">Para você responder</h2>
              <ul className="list">
                {temContrato && (
                  <li><FileCheck size={18} aria-hidden /><span className="grow col" style={{ gap: 0 }}><b>{nova ? "O contrato de atendimento mudou" : "Contrato de atendimento"}</b>
                    <span className="small muted">{Psi} enviou em {dm(p.contrato_atual!.enviado_em)}. Para ler e aceitar.</span></span>
                    <button type="button" className="btn sm primary" onClick={() => setAberto("contrato")}>Ler e aceitar</button></li>
                )}
                {novo && (
                  <li><ClipboardList size={18} aria-hidden /><span className="grow col" style={{ gap: 0 }}><b>Questionário inicial</b>
                    <span className="small muted">Leva poucos minutos{p.sessoes.some((s) => s.status === "realizada") ? ". Responda quando puder." : ", antes da primeira sessão."}</span></span>
                    <button type="button" className="btn sm primary" onClick={() => setAberto("intake")}>Responder</button></li>
                )}
                {questionarios.length > 0 && (
                  <li><ClipboardCheck size={18} aria-hidden /><span className="grow col" style={{ gap: 0 }}>
                    <b>{questionarios.length === 1 ? nomeQuestionario(questionarios[0].titulo) : `${questionarios.length} questionários`}</b>
                    <span className="small muted">{questionarios.length === 1 ? questionarios[0].descricao || `${Psi} enviou para você.` : `${emLista(questionarios.map((t) => nomeQuestionario(t.titulo)))}. ${Psi} enviou para você.`}</span></span>
                    {(() => { const u = `/paciente/questionarios${questionarios.length === 1 ? `?q=${encodeURIComponent(questionarios[0].questionario!)}` : ""}`;
                      return <a className="btn sm primary" href={u} onClick={onLink(u)}>Responder</a>; })()}</li>
                )}
              </ul>
            </section>
          )}
          {humorCard}
        </div>
      )}
      {aberto === "contrato" && temContrato && (
        <Drawer title="Contrato de atendimento" onClose={() => setAberto(null)}>
          <div className="leitor-contrato"><ContratoPendente key={p.contrato_atual?.id ?? 0} p={p} psi={psi || "Clínica"} /></div>
        </Drawer>
      )}
      {aberto === "intake" && novo && (
        <Drawer title="Questionário inicial" sub={`Para ${quem(psi)} conhecer um pouco de você. Responda do seu jeito.`} onClose={() => setAberto(null)}>
          <Intake p={p} psi={psi} onFim={() => setAberto(null)} />
        </Drawer>
      )}
      {marca && !alta && <BoasVindasPac m={marca} pid={pid} />}
      {!alta && <SeuDia p={p} now={now} psi={psi} />}
      {!alta && <ConsentimentoPaciente pid={pid} t={p.transcricao} psi={quem(psi, true)} />}
      {!alta && <LembretesPortal pid={pid} w={p.whatsapp} psi={quem(psi)} />}
      {(p.plano || p.documentos.length > 0) && (
        <div className="grid g2">
          {p.plano && (
            <a className="card col" style={{ gap: 4, textDecoration: "none", color: "inherit" }} href="/paciente/plano" onClick={onLink("/paciente/plano")}>
              <span className="small muted row" style={{ gap: 6 }}><ShieldCheck size={15} />Seu plano de segurança</span><b style={{ fontSize: 20 }}>Abrir o plano</b>
              <span className="small muted">Os passos combinados com {quem(psi)} para um momento difícil, com os telefones.</span>
            </a>
          )}
          {p.documentos.length > 0 && (
            <a className="card col" style={{ gap: 4, textDecoration: "none", color: "inherit" }} href="/paciente/documentos" onClick={onLink("/paciente/documentos")}>
              <span className="small muted row" style={{ gap: 6 }}><FileText size={15} />Documentos</span><b style={{ fontSize: 20 }}>{p.documentos.length === 1 ? "1 documento" : `${p.documentos.length} documentos`}</b>
              <span className="small muted">{p.documentos[0].titulo}, {dm(p.documentos[0].criado_em)}</span>
            </a>
          )}
        </div>
      )}
      <div className="grid g3">
        {p.config.recursos.tarefas || pendentes.length > 0 ? (
          <a className="card col" style={{ gap: 4, textDecoration: "none", color: "inherit" }} href="/paciente/tarefas" onClick={onLink("/paciente/tarefas")}>
            <span className="small muted">Tarefas</span><b style={{ fontSize: 20 }} className="num">{pendentes.length ? `${pendentes.length} para fazer` : soTarefas.length ? "Tudo feito" : "Nenhuma ainda"}</b>
            <span className="small muted">{pendentes[0]?.titulo ?? (soTarefas.length ? "Nada pendente" : `Quando ${quem(psi)} enviar, aparece aqui`)}</span>
          </a>
        ) : (
          <a className="card col" style={{ gap: 4, textDecoration: "none", color: "inherit" }} href="/paciente/registros" onClick={onLink("/paciente/registros")}>
            <span className="small muted">{p.config.registros[0].nome}</span><b style={{ fontSize: 20 }}>Escrever</b>
            <span className="small muted">{p.registros[0] ? `o último em ${dm(p.registros[0].criado_em)}` : "quando quiser, para levar à sessão"}</span>
          </a>
        )}
        <a className="card col" style={{ gap: 4, textDecoration: "none", color: "inherit" }} href="/paciente/pagamentos" onClick={onLink("/paciente/pagamentos")}>
          <span className="small muted">Pagamentos</span>
          <b style={{ fontSize: 20 }} className="num">{aPagar.length ? money(aPagar.reduce((a, c) => a + c.valor, 0), true) : emAberto.length ? "Aguardando" : "Em dia"}</b>
          <span className="small muted">{aPagar.length ? (ov.perfil.chave_pix ? "pagar com Pix" : "em aberto") : emAberto.length ? `${Psi} confere o seu aviso` : "nada em aberto"}</span>
        </a>
        <section className="card col" style={{ gap: 8 }} aria-labelledby="ajuda-t">
          <span className="small muted" id="ajuda-t">Se precisar de ajuda agora</span>
          <Crise />
          <span className="small muted">O CVV atende 24 horas, de graça. Em emergência, o SAMU.</span>
        </section>
      </div>
      {!alta && <AvisosAparelho papel="pac" />}
      <div className="auth-pe"><LinksLegais /></div>
    </>
  );
}

/** The sessions after the next one (up to four), each with the same actions within the rule. */
function SessoesDepois({ lista, now, limite, psi }: { lista: Appointment[]; now: string; limite: number; psi: string }) {
  const act = useAction();
  const [desm, setDesm] = useState<number | null>(null);
  if (!lista.length) return null;
  return (
    <div className="col next-depois next-acao" style={{ gap: 4 }}>
      <span className="small muted">Depois</span>
      <ul className="list">
        {lista.map((s) => {
          const naRegra = limite > 0 && (parse(s.inicio).getTime() - parse(now).getTime()) / 3600000 < limite;
          return (
            <li key={s.id}>
              {desm === s.id ? (
                <span className="col grow" style={{ gap: 6 }}>
                  <span className="small">Desmarcar a sessão de {when(s.inicio, now)}? {naRegra ? `Faltam menos de ${limite} horas: pela regra combinada, ela continua cobrada.` : "Sem custo."}</span>
                  <span className="row">
                    <button type="button" className="btn sm primary" onClick={async () => { if (await act(() => api.patch(`/appointments/${s.id}`, { status: "cancelada", por: "pac" }), `Sessão de ${dm(s.inicio)} desmarcada. ${quem(psi, true)} recebeu o aviso.`)) setDesm(null); }}>Desmarcar sessão</button>
                    <button type="button" className="btn sm" onClick={() => setDesm(null)}>Manter a sessão</button>
                  </span>
                </span>
              ) : (
                <>
                  <span className="grow">{DIAS_CURTOS[parse(s.inicio).getDay()]} {dm(s.inicio)}, {hm(s.inicio)}</span>
                  {s.status === "confirmada" ? <Chip tone="ok">Confirmada</Chip>
                    : <button type="button" className="btn sm" onClick={() => act(() => api.patch(`/appointments/${s.id}`, { status: "confirmada" }), `Presença confirmada para ${dm(s.inicio)}.`)}>Confirmar</button>}
                  <button type="button" className="btn sm" onClick={() => setDesm(s.id)}>Desmarcar</button>
                </>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** The psychologist's welcome note: it can be put away, and comes back only when the psychologist writes a new one. */
function BoasVindasPac({ m, pid }: { m: Marca; pid: number }) {
  const chave = `navid:boas-vindas:${m.slug}:${pid}`;
  const marcaTexto = m.boas_vindas.slice(0, 80);
  const [fechada, setFechada] = useState(() => { try { return !!marcaTexto && localStorage.getItem(chave) === marcaTexto; } catch { return false; } });
  if (fechada) return null;
  if (!m.boas_vindas) return <BoasVindas m={m} style={{ maxWidth: 720 }} />;
  return (
    <div className="boas-vindas-pac">
      <BoasVindas m={m} />
      <button type="button" className="icon-btn" aria-label="Fechar as boas-vindas" title="Fechar"
        onClick={() => { try { localStorage.setItem(chave, marcaTexto); } catch { /* private window: closed for now */ } setFechada(true); }}><X size={16} /></button>
    </div>
  );
}

/** The questionário inicial: the psychologist's questions (Configurações, Questionário inicial), before the first session.
 *  What is typed stays on this phone until it is sent. */
function Intake({ p, psi, onFim }: { p: Patient; psi: string; onFim: () => void }) {
  const act = useAction();
  const perguntas = p.questionario_inicial.perguntas;
  const [d, setD, limpar] = useRascunho<{ f: Record<string, string>; cpf: string }>(`${p.id}:intake`, { f: {}, cpf: "" });
  const v = (k: string) => d.f[k] ?? "";
  const falta = perguntas.some((q) => q.obrigatoria && !v(q.chave).trim());
  const set = (k: string, x: string) => setD({ ...d, f: { ...d.f, [k]: x } });
  return (
    <div className="col" style={{ gap: 14 }}>
      <div className="form">
        {perguntas.map((q) => (
          <Field key={q.chave} label={q.obrigatoria ? q.rotulo : `${q.rotulo} (opcional)`}>
            {q.tipo === "escolha" ? (
              <div className="toggle-row" role="radiogroup" aria-label={q.rotulo} style={{ flexWrap: "wrap" }}>
                {q.opcoes.map((o) => <button key={o} type="button" role="radio" aria-checked={v(q.chave) === o} className={`opt ${v(q.chave) === o ? "on" : ""}`}
                  onClick={() => set(q.chave, v(q.chave) === o ? "" : o)}>{o}</button>)}
              </div>
            ) : q.tipo === "curta" ? <input className="input" maxLength={RESPOSTA_MAX} value={v(q.chave)} onChange={(e) => set(q.chave, e.target.value)} placeholder={q.dica || undefined} />
              : <><textarea className="input" rows={3} maxLength={RESPOSTA_MAX} value={v(q.chave)} onChange={(e) => set(q.chave, e.target.value)} placeholder={q.dica || undefined} />
                <Limite n={v(q.chave).length} max={RESPOSTA_MAX} /></>}
          </Field>
        ))}
        {!p.cpf && <Field label="CPF (opcional)" hint={`Vai no recibo do Receita Saúde, o que vale no Imposto de Renda. Se quem paga é outra pessoa, combine com ${quem(psi)}.`}>
          <input className="input" inputMode="numeric" autoComplete="off" maxLength={14} value={d.cpf} onChange={(e) => setD({ ...d, cpf: e.target.value })} placeholder="000.000.000-00" />
        </Field>}
      </div>
      <span className="tiny muted">O que você escreve fica guardado neste aparelho até enviar.</span>
      <div className="row wrap">
        <button type="button" className="btn primary" disabled={falta}
          onClick={async () => { if (await act(() => api.patch(`/patients/${p.id}`, { anamnese: Object.fromEntries(perguntas.map((q) => [q.chave, v(q.chave)])), ...(d.cpf.trim() && !p.cpf ? { cpf: d.cpf } : {}) }), `Enviado para ${quem(psi)}.`)) { limpar(); onFim(); } }}>Enviar para {quem(psi)}</button>
        {falta && <span className="small muted">Falta responder as perguntas sem “(opcional)”.</span>}
      </div>
    </div>
  );
}

export function PortalTasks({ pid }: { pid: number }) {
  const { pub: ov } = useApp();
  const { data: p, error, reload } = usePaciente(pid);
  const act = useAction();
  const [resp, setResp] = useRascunho<Record<number, string>>(`${pid}:tarefas`, {});
  if (error && !p) return <ErrorBox msg={error} retry={reload} />;
  if (!p || !ov) return <Loading />;
  const psi = ov.perfil.nome;
  const hoje = ov.agora.slice(0, 10);
  // the questionnaires live in their own tab (the menu counts them apart); what is closest to its deadline first, then the newest
  const tarefas = p.tarefas.filter((t) => !t.questionario);
  const quest = p.tarefas.filter((t) => !t.feita_em && t.questionario).length;
  const pend = tarefas.filter((t) => !t.feita_em).sort((a, b) => (a.prazo ?? "9").localeCompare(b.prazo ?? "9") || b.enviada_em.localeCompare(a.enviada_em));
  const feitas = tarefas.filter((t) => t.feita_em);
  // a task made from a template that has a form opens that form
  const form = (titulo: string) => p.config.tarefas.find((x) => x.titulo === titulo)?.registro ?? null;
  const noZap = p.whatsapp.disponivel && p.whatsapp.autorizado ? " e no seu WhatsApp" : "";
  const comentar = (id: number, x: string) => { const n = { ...resp }; if (x) n[id] = x; else delete n[id]; setResp(n); };
  return (
    <>
      <PageHead title="Suas tarefas" sub={p.status === "alta" ? `As tarefas combinadas com ${quem(psi)} durante o acompanhamento.` : `Combinadas com ${quem(psi)} para fazer entre as sessões.`} />
      {quest > 0 && <p className="note small row wrap" style={{ margin: 0, gap: 8 }}>{quest === 1 ? "Há 1 questionário para responder." : `Há ${quest} questionários para responder.`}
        <a href="/paciente/questionarios" onClick={onLink("/paciente/questionarios")}>Abrir os questionários</a></p>}
      {pend.length === 0 && (
        <div className="card"><Vazio compacto cena="tarefas" titulo={feitas.length ? "Tudo feito por aqui" : "Nenhuma tarefa por enquanto"}
          acao={<a className="btn sm" href="/paciente" onClick={onLink("/paciente")}>Voltar ao início</a>}>
          {feitas.length ? `Quando chegar uma tarefa nova, ela aparece aqui${noZap}.` : `Quando ${quem(psi)} enviar uma tarefa, ela aparece aqui${noZap}.`}</Vazio></div>
      )}
      <div className="grid g2">
        {pend.map((t) => (
          <section key={t.id} className="card col" style={{ gap: 10 }}>
            <div className="card-h" style={{ marginBottom: 0 }}><h2 className="h3">{t.titulo}</h2>
              <span className="tiny muted">recebida {dm(t.enviada_em)}{t.prazo ? `, prazo até ${dm(t.prazo)}` : ""}</span>
              {t.prazo && t.prazo < hoje ? <Chip tone="bad">Prazo passou</Chip> : t.prazo === hoje ? <Chip tone="warn">Vence hoje</Chip> : null}</div>
            {t.descricao && <p className="small muted">{t.descricao}</p>}
            {form(t.titulo) ? <div><a className="btn primary" href={`/paciente/registros?tipo=${form(t.titulo)}`} onClick={onLink(`/paciente/registros?tipo=${form(t.titulo)}`)}>Preencher o registro</a></div> : (
              <>
                <label className="sr-only" htmlFor={`r${t.id}`}>Comentário</label>
                <textarea id={`r${t.id}`} className="input" rows={2} maxLength={TAREFA_MAX} placeholder="Quer deixar um comentário? (opcional)" value={resp[t.id] ?? ""} onChange={(e) => comentar(t.id, e.target.value)} />
                <Limite n={(resp[t.id] ?? "").length} max={TAREFA_MAX} />
                <div><button type="button" className="btn primary" onClick={async () => { if (await act(() => api.patch(`/tasks/${t.id}`, { feita: true, resposta: resp[t.id] ?? "" }), "Tarefa marcada como feita.")) comentar(t.id, ""); }}>Marcar como feita</button></div>
              </>
            )}
          </section>
        ))}
      </div>
      {feitas.length > 0 && (
        <section className="card">
          <div className="card-h"><h2 className="h3">Feitas</h2></div>
          <ul className="list">{feitas.map((t) => (
            <li key={t.id} style={{ flexWrap: "wrap" }}>
              <span className="grow col" style={{ gap: 2, minWidth: 0 }}>
                <span className="muted">{t.titulo}</span>
                {t.resposta && <span className="small muted" style={{ whiteSpace: "pre-wrap" }}>Seu comentário: {t.resposta}</span>}
              </span>
              <Chip tone="ok">Feita em {dm(t.feita_em!)}</Chip>
              {/* only what the patient marked comes back */}
              {t.feita_por !== "psi" && <button type="button" className="btn sm ghost" onClick={() => act(() => api.patch(`/tasks/${t.id}`, { feita: false }), "A tarefa voltou para a lista.")}>Desfazer</button>}
            </li>
          ))}</ul>
        </section>
      )}
    </>
  );
}

export function PortalScales({ pid }: { pid: number }) {
  const { pub: ov } = useApp();
  const { data: p, error, reload } = usePaciente(pid);
  const catalogo = useData<Record<string, ScaleDef>>("/scales");
  const cat = catalogo.data;
  const act = useAction();
  const loc = useLocation();
  const [tipo, setTipo] = useState<string | null>(loc.params.get("q"));
  const [resp, setResp] = useState<(number | string | null)[]>([]);
  // the thanks screen of what was just sent (sent, it leaves the pending ones: the screen must not jump away)
  const [enviado, setEnviado] = useState<{ tipo: string; item9: boolean } | null>(null);
  // what the psychologist sent and is waiting, then the patient's usual one while in care and the approach uses them
  const pendentes = (p?.tarefas ?? []).filter((x) => !x.feita_em && x.questionario).map((x) => x.questionario!).filter((k) => cat?.[k]);
  const habitual = p && p.status !== "alta" && p.config.recursos.questionarios && cat?.[p.escala] ? [p.escala] : [];
  const abas = [...new Set([...pendentes, ...habitual])];
  const t = tipo && abas.includes(tipo) ? tipo : abas[0] ?? null;
  const ready = !!cat;
  useEffect(() => { if (cat && t && cat[t]) setResp(cat[t].itens.map((i) => (i.opcoes ? null : ""))); }, [t, ready]);  // eslint-disable-line react-hooks/exhaustive-deps
  if (error && !p) return <ErrorBox msg={error} retry={reload} />;
  if (catalogo.error && !cat) return <ErrorBox msg={catalogo.error} retry={catalogo.reload} />;
  if (!p || !cat || !ov) return <Loading />;
  const psi = ov.perfil.nome;
  const def = t ? cat[t] : null;
  const missing = def ? def.itens.filter((it, i) => it.opcoes && resp[i] === null).length : 0;
  const set = (i: number, v: number | string) => setResp(resp.map((r, j) => (j === i ? v : r)));
  const jaHoje = !!t && !pendentes.includes(t) && p.escalas.some((e) => e.tipo === t && e.data === ov.agora.slice(0, 10));
  const proximo = pendentes.find((k) => k !== enviado?.tipo);
  const comTarefas = p.config.recursos.tarefas || p.tarefas.some((x) => !x.feita_em && !x.questionario);

  return (
    <>
      <PageHead title="Questionários" sub="Ajudam a ver como você está ao longo das semanas. Não existe resposta certa." >
        {!enviado && abas.length > 1 && (
          <div className="toggle-row" role="group" aria-label="Questionário">
            {abas.map((k) => <button key={k} type="button" className={`opt ${t === k ? "on" : ""}`} aria-pressed={t === k} onClick={() => setTipo(k)}>{cat[k].nome}</button>)}
          </div>
        )}
      </PageHead>
      {enviado ? (
        <section className="card col" style={{ gap: 12, maxWidth: 720 }}>
          <h2>Obrigado, {first(p.nome)}.</h2>
          <p>{quem(psi, true)} vai ver as suas respostas e conversar sobre elas com você.</p>
          {enviado.item9 && (
            <div className="note col" style={{ gap: 10, background: "var(--bad-soft)", borderColor: "color-mix(in srgb, var(--bad) 40%, transparent)" }}>
              <span><b>Você marcou que pensou em se ferir.</b> {quem(psi, true)} vai ver o seu aviso, mas pode não ver na hora. Se estiver em perigo agora, ligue para o CVV (24 horas, de graça) ou para o SAMU:</span>
              <Crise />
              <a href="/paciente/plano" onClick={onLink("/paciente/plano")}>Abrir meu plano de segurança</a>
            </div>
          )}
          <div className="row wrap">
            <a className="btn primary" href="/paciente" onClick={onLink("/paciente")}>Voltar ao início</a>
            {proximo && cat[proximo] && <button type="button" className="btn" onClick={() => { setEnviado(null); setTipo(proximo); }}>{cat[proximo].proprio ? `Responder o questionário “${cat[proximo].nome}”` : `Responder o ${cat[proximo].nome}`}</button>}
            {!proximo && comTarefas && <a className="btn" href="/paciente/tarefas" onClick={onLink("/paciente/tarefas")}>Ver tarefas</a>}
          </div>
        </section>
      ) : !def || !t ? (
        <div className="card"><Vazio compacto cena="medidas" titulo="Nenhum questionário para responder agora"
          acao={<a className="btn sm" href="/paciente" onClick={onLink("/paciente")}>Voltar ao início</a>}>
          Quando {quem(psi)} enviar um questionário, ele aparece aqui e no início.</Vazio></div>
      ) : (
        <section className="card" style={{ maxWidth: 880 }}>
          <div className="card-h"><h2 className="h3">{def.nome}</h2>{def.sobre && <span className="small muted">{def.sobre}</span>}<span className="small muted">{def.itens.length === 1 ? "1 pergunta" : `${def.itens.length} perguntas`}</span></div>
          {jaHoje && <p className="note small">Você já respondeu este questionário hoje. Não precisa responder de novo.</p>}
          {def.pergunta && <p className="muted">{def.pergunta}</p>}
          {def.itens.map((item, i) => (
            <fieldset key={i} className="q-item" style={{ border: 0, margin: 0, padding: "14px 0", borderBottom: "1px solid var(--line-soft)" }}>
              <legend style={{ padding: 0, fontWeight: 500, marginBottom: 8 }}>{i + 1}. {item.texto}</legend>
              {item.opcoes ? (
                <div className="q-opts">
                  {item.opcoes.map((o) => (
                    <label key={o.valor}><input type="radio" name={`q${i}`} checked={resp[i] === o.valor} onChange={() => set(i, o.valor)} />{o.rotulo}</label>
                  ))}
                </div>
              ) : <>
                <textarea className="input" rows={3} maxLength={RESPOSTA_MAX} value={String(resp[i] ?? "")} onChange={(e) => set(i, e.target.value)} aria-label={item.texto} />
                <Limite n={String(resp[i] ?? "").length} max={RESPOSTA_MAX} />
              </>}
            </fieldset>
          ))}
          <div className="row wrap" style={{ marginTop: 14 }}>
            <button type="button" className="btn primary" disabled={missing > 0}
              onClick={async () => { const r = await act(() => api.post<{ item9: boolean }>(`/patients/${pid}/scales`, { tipo: t, respostas: resp }), "Respostas enviadas."); if (r) setEnviado({ tipo: t, item9: r.item9 }); }}>Enviar respostas</button>
            {missing > 0 && <span className="small muted">{missing === 1 ? "Falta 1 pergunta." : `Faltam ${missing} perguntas.`}</span>}
          </div>
        </section>
      )}
    </>
  );
}

/** "Avisar que paguei", one charge at a time: the psychologist confirms it in the bank; until then nothing says "paid". */
function AvisarPago({ c, psi }: { c: Cobranca; psi: string }) {
  const act = useAction();
  const confirmar = useConfirmar();
  return (
    <button type="button" className="btn sm" onClick={async () => {
      if (await confirmar({ titulo: `Você já pagou ${money(c.valor, true)}?`, texto: `${c.descricao}. ${quem(psi, true)} confere no banco e confirma o recebimento.`, confirmar: "Sim, já paguei", cancelar: "Ainda não" }))
        await act(() => api.post(`/charges/${c.id}/pagar`, { por: "pac" }), `Aviso enviado. ${quem(psi, true)} confere e confirma o recebimento.`);
    }}>Avisar que paguei</button>
  );
}

/** The patient takes back "Avisar que paguei" while the psychologist has not confirmed it: the charge is open again. */
function DesfazerAviso({ c, psi }: { c: Cobranca; psi: string }) {
  const act = useAction();
  const confirmar = useConfirmar();
  return (
    <button type="button" className="linkbtn small" onClick={async () => {
      if (await confirmar({ titulo: "Desfazer o aviso de pagamento?", texto: `${c.descricao}, ${money(c.valor, true)}. ${quem(psi, true)} deixa de conferir este pagamento, e ele volta para Em aberto.`,
        confirmar: "Desfazer o aviso", cancelar: "Manter o aviso" }))
        await act(() => api.post(`/charges/${c.id}/pagar`, { desfazer: true }), "Aviso desfeito. O pagamento voltou para Em aberto.");
    }}>Desfazer o aviso</button>
  );
}

const data = (s: string) => `${dm(s)}/${s.slice(0, 4)}`;

export function PortalPay({ pid }: { pid: number }) {
  const { pub: ov, marca } = useApp();
  const { data: p, error, reload } = usePaciente(pid);
  const [qr, setQr] = useState<string>("");
  const [copied, setCopied] = useState(false);
  const [todos, setTodos] = useState(false);
  const [folha, setFolha] = useState<{ c: Cobranca; n: number } | null>(null);
  const notas = useNotasDoPaciente(pid);
  const hoje = ov?.agora.slice(0, 10) ?? "";
  const cobrancas = (p?.cobrancas ?? []) as Cobranca[];
  const aberto = cobrancas.filter((c) => (c.status === "pendente" && c.vencimento <= hoje) || c.status === "atrasado").sort((a, b) => a.vencimento.localeCompare(b.vencimento));
  const aPagar = aberto.filter((c) => !c.informado_em);
  const total = aPagar.reduce((a, c) => a + c.valor, 0);
  const chave = ov?.perfil.chave_pix ?? "";
  // the transaction id names the charges it pays, so the psychologist matches it in the bank statement; it holds 25
  // characters, so a batch that does not fit names only the patient (a cut id would point to another charge)
  const txid = `NAVID${pid}C${aPagar.map((c) => c.id).join("C")}`;
  const code = chave && total > 0 ? pixCode({ chave, nome: ov!.perfil.nome, cidade: ov!.perfil.cidade, valor: total, txid: txid.length <= 25 ? txid : `NAVID${pid}` }) : "";
  useEffect(() => {
    if (!code) { setQr(""); return; }
    let vivo = true;
    import("qrcode").then(({ default: QRCode }) => QRCode.toDataURL(code, { margin: 1, width: 360, color: { dark: "#0A101B", light: "#FFFFFF" } }))
      .then((u) => { if (vivo) setQr(u); }, () => { if (vivo) setQr(""); });
    return () => { vivo = false; };
  }, [code]);
  if (error && !p) return <ErrorBox msg={error} retry={reload} />;
  if (!p || !ov) return <Loading />;
  const psi = ov.perfil.nome;
  const pagos = cobrancas.filter((c) => c.status === "pago").sort((a, b) => (b.pago_em ?? "").localeCompare(a.pago_em ?? ""));
  // on the phone that pays, the code to copy comes first and the QR code is for paying from another device
  const celular = window.matchMedia("(max-width: 640px)").matches;

  const copy = async () => {
    try { await navigator.clipboard.writeText(code); setCopied(true); window.setTimeout(() => setCopied(false), 2500); }
    catch { const el = document.getElementById("pix-code"); if (el) { const r = document.createRange(); r.selectNodeContents(el); getSelection()?.removeAllRanges(); getSelection()?.addRange(r); } }
  };

  // the consultório's static Pix (BR Code for its key): the whole flow when Asaas is off, the way out when it fails
  const estatico = !chave ? <p className="note small">A clínica ainda não cadastrou a chave Pix. Combine o pagamento com {quem(psi)}.</p> : code ? (
    <div className="pix-pac col" style={{ gap: 10 }}>
      <b>Pix copia e cola, {money(total, true)}</b>
      <div><button type="button" className="btn primary lg pix-copiar" onClick={copy}>{copied ? "Código copiado" : "Copiar código Pix"}</button></div>
      <div className="code" id="pix-code">{code}</div>
      <span className="tiny muted">Cole no app do seu banco, em Pix copia e cola. O valor vai para {ov.perfil.nome || "a clínica"}, chave {chave}.</span>
      <details className="pix-qr" open={!celular}>
        <summary>Pagar de outro aparelho (QR code)</summary>
        {qr ? <img src={qr} alt="QR code do Pix" width={180} height={180} /> : <div style={{ width: 180, height: 180 }} />}
      </details>
      <span className="small muted">Depois de pagar, toque em “Avisar que paguei” {aPagar.length > 1 ? "em cada sessão paga" : "na sessão"}.</span>
      {p.pix_automatico && (
        <ul className="list">{aPagar.map((c) => <li key={c.id}><span className="grow">{c.descricao}</span><span className="num">{money(c.valor, true)}</span><AvisarPago c={c} psi={psi} /></li>)}</ul>
      )}
    </div>
  ) : null;

  return (
    <>
      <PageHead title="Pagamentos" sub={chave ? "Pague pelo Pix da clínica e avise aqui." : "O que está em aberto e o que já foi pago."} />
      {aberto.length === 0 ? (
        <div className="card"><Vazio compacto cena="chave-pix" titulo="Tudo em dia">Nenhum pagamento em aberto.</Vazio></div>
      ) : (
        <section className="card col" style={{ gap: 14, maxWidth: 820 }}>
          <div className="card-h" style={{ marginBottom: 0 }}><h2 className="h3">Em aberto</h2><b className="num" style={{ fontSize: 20 }}>{money(aberto.reduce((a, c) => a + c.valor, 0), true)}</b></div>
          <ul className="list">{aberto.map((c) => (
            <li key={c.id} className="cobranca-pac">
              <span className="grow col" style={{ gap: 4, minWidth: 0 }}>
                <span className="row wrap" style={{ gap: 8 }}>{c.descricao}
                  <Chip tone={c.informado_em ? "outline" : CHARGE[c.status][1]}>{c.informado_em ? "Aguardando" : c.status === "atrasado" ? "Em atraso" : c.vencimento === hoje ? "Vence hoje" : `Vence ${dm(c.vencimento)}`}</Chip></span>
                {c.informado_em && <span className="small muted">Você avisou em {dm(c.informado_em)}. Aguardando a confirmação {quemCom("de", psi)}.</span>}
              </span>
              <span className="col" style={{ gap: 6, alignItems: "flex-end" }}>
                <span className="num strong">{money(c.valor, true)}</span>
                {c.informado_em ? <DesfazerAviso c={c} psi={psi} /> : !p.pix_automatico && <AvisarPago c={c} psi={psi} />}
              </span>
            </li>
          ))}</ul>
          {aPagar.length > 0 ? (p.pix_automatico ? <PixAutomatico pid={pid} cobrancas={aPagar} temChave={!!chave} estatico={estatico} /> : estatico)
            : <p className="small muted">Você avisou de tudo o que estava em aberto. {quem(psi, true)} confere e confirma o recebimento.</p>}
        </section>
      )}
      {pagos.length > 0 && (
        <section className="card col" style={{ gap: 8, maxWidth: 820 }}>
          <div className="card-h" style={{ marginBottom: 0 }}><h2 className="h3">Pagos</h2></div>
          <ul className="list">{(todos ? pagos : pagos.slice(0, 8)).map((c) => {
            const nota = notas?.find((n) => n.charge_id === c.id);
            return (
              <li key={c.id}>
                <span className="grow col" style={{ gap: 2, minWidth: 0 }}>
                  <span>{c.descricao}</span>
                  <span className="small muted">{c.pago_em ? `Pago em ${data(c.pago_em)}` : "Pago"}</span>
                  {(c.receita_em || c.recibo_enviado_em) && <span className="tiny muted">{c.receita_em ? "Recibo emitido no Receita Saúde" : "Comprovante enviado por e-mail"}</span>}
                </span>
                <span className="col" style={{ gap: 4, alignItems: "flex-end" }}>
                  <span className="num">{money(c.valor, true)}</span>
                  {nota && <LinkNotaFiscal n={nota} />}
                  {c.recibo_em && <button type="button" className="linkbtn" onClick={() => setFolha({ c, n: Date.now() })}>Comprovante</button>}
                </span>
              </li>
            );
          })}</ul>
          {pagos.length > 8 && <div><button type="button" className="btn sm ghost" onClick={() => setTodos(!todos)}>{todos ? "Mostrar só os últimos" : `Ver todos (${pagos.length})`}</button></div>}
          <p className="tiny muted" style={{ margin: 0 }}>Quando {quem(psi)} emite o comprovante de um pagamento, ele fica aqui para imprimir ou salvar em PDF. O recibo para o Imposto de Renda é emitido {quemCom("por", psi)} no Receita Saúde.</p>
        </section>
      )}
      {folha && <FolhaComprovante key={folha.n} c={folha.c} p={p} marca={marca} onFim={() => setFolha(null)} />}
    </>
  );
}

/** The payment's comprovante on paper (print or save as PDF): the same words as the e-mail the clinic sent. */
function FolhaComprovante({ c, p, marca, onFim }: { c: Cobranca; p: Patient; marca: Marca | null; onFim: () => void }) {
  useEffect(() => {
    document.body.classList.add("imprimindo-comprovante");
    const fim = () => { document.body.classList.remove("imprimindo-comprovante"); onFim(); };
    window.addEventListener("afterprint", fim);
    const t = window.setTimeout(() => window.print(), 60);
    return () => { window.clearTimeout(t); window.removeEventListener("afterprint", fim); document.body.classList.remove("imprimindo-comprovante"); };
  }, []);  // eslint-disable-line react-hooks/exhaustive-deps
  const quemAssina = marca?.nome || "Clínica";
  // "referente à sessão de 12/10", "referente a Pacote de 4 sessões": only a session is lowercased and takes the crase
  const desc = /^sess[ãa]o\b/i.test(c.descricao) ? `à ${c.descricao.charAt(0).toLowerCase()}${c.descricao.slice(1)}` : `a ${c.descricao}`;
  const dia = (c.recibo_em ?? c.pago_em ?? "").slice(0, 10);
  return createPortal(
    <div id="folha-comprovante">
      <article className="folha" aria-label="Comprovante de pagamento">
        <header className="folha-topo"><b>{marca?.nome_consultorio || quemAssina}</b></header>
        <h1>Comprovante de pagamento</h1>
        <p className="folha-texto">Recebi de {p.nome} a quantia de {money(c.valor, true)}, referente {desc}.</p>
        {dia && <p className="folha-data">{marca?.cidade ? `${marca.cidade}, ` : ""}{data(dia)}</p>}
        <div className="folha-assina"><span className="linha" /><b>{quemAssina}</b>{marca?.crp && <span>CRP {marca.crp}</span>}</div>
        <footer className="folha-rodape">O recibo para o Imposto de Renda é emitido pelo Receita Saúde.</footer>
      </article>
    </div>,
    document.body,
  );
}

function addMin(s: string, m: number) {
  const d = parse(s); d.setMinutes(d.getMinutes() + m);
  const p = (x: number) => String(x).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** A long text cut to a few lines, with "Ler tudo". */
function Recolhido({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [longo, setLongo] = useState(false);
  const [aberto, setAberto] = useState(false);
  useLayoutEffect(() => { const el = ref.current; if (el && !aberto) setLongo(el.scrollHeight > el.clientHeight + 4); });
  return (
    <div className="col" style={{ gap: 4 }}>
      <div ref={ref} className={`recolhido ${aberto ? "aberto" : longo ? "cortado" : ""}`}>{children}</div>
      {longo && <div><button type="button" className="linkbtn" aria-expanded={aberto} onClick={() => setAberto(!aberto)}>{aberto ? "Mostrar menos" : "Ler tudo"}</button></div>}
    </div>
  );
}

/** The forms of the patient's approach: thought record, dream diary, ABC... */
export function PortalRegistros({ pid }: { pid: number }) {
  const { pub: ov } = useApp();
  const loc = useLocation();
  const { data: p, error, reload } = usePaciente(pid);
  const act = useAction();
  const confirmar = useConfirmar();
  const [tipo, setTipo] = useState<string | null>(loc.params.get("tipo"));
  // what is being written, per form, kept on this phone until it is sent: switching forms or apps loses nothing
  const [rasc, setRasc] = useRascunho<Record<string, Record<string, string>>>(`${pid}:registros`, {});
  const [privado, setPrivado] = useState(false);
  if (error && !p) return <ErrorBox msg={error} retry={reload} />;
  if (!p || !ov) return <Loading />;
  const psi = ov.perfil.nome;
  const Psi = quem(psi, true);
  // after the discharge, what is written stays with the patient
  const alta = p.status === "alta";
  const soMeu = privado || alta;
  const form = p.config.registros.find((r) => r.chave === tipo) ?? p.config.registros[0];
  const f = rasc[form.chave] ?? {};
  const setF = (x: Record<string, string>) => { const n = { ...rasc }; if (Object.values(x).some((v) => v.trim())) n[form.chave] = x; else delete n[form.chave]; setRasc(n); };
  const algo = form.campos.some((c) => (f[c.chave] ?? "").trim());
  const umCampo = (t: string) => p.config.registros.find((r) => r.chave === t)?.campos.length === 1;
  const campo = (c: Campo) => {
    const v = f[c.chave] ?? "";
    const set = (x: string) => setF({ ...f, [c.chave]: x });
    if (c.tipo === "0a10") return (
      <Escala10 key={c.chave} titulo={c.rotulo} valor={v === "" ? null : Number(v)} set={(x) => set(x === null ? "" : String(x))} />
    );
    if (c.tipo === "linha") return <Field key={c.chave} label={c.rotulo}><input className="input" maxLength={REGISTRO_MAX} value={v} onChange={(e) => set(e.target.value)} /></Field>;
    return <Field key={c.chave} label={c.rotulo}><textarea className="input" rows={form.campos.length === 1 ? 6 : 3} maxLength={c.tipo === "texto" ? REGISTRO_TEXTO_MAX : REGISTRO_MAX} value={v} onChange={(e) => set(e.target.value)} /><Limite n={v.length} max={c.tipo === "texto" ? REGISTRO_TEXTO_MAX : REGISTRO_MAX} /></Field>;
  };
  return (
    <>
      <PageHead title="Seus registros" sub={alta ? "Escreva quando quiser. O que você escrever aqui fica guardado só para você." : `Escreva quando quiser. Você escolhe se envia para ${quem(psi)} ou guarda só para você.`}>
        {p.config.registros.length > 1 && (
          <div className="toggle-row" role="group" aria-label="Registro">
            {p.config.registros.map((r) => <button key={r.chave} type="button" className={`opt ${form.chave === r.chave ? "on" : ""}`} aria-pressed={form.chave === r.chave} onClick={() => setTipo(r.chave)}>{r.nome}</button>)}
          </div>
        )}
      </PageHead>
      <div className="grid g-wide" style={{ alignItems: "start" }}>
        <section className="card col" style={{ gap: 12 }}>
          <div className="col" style={{ gap: 2 }}><h2 className="h3">{form.nome}</h2><span className="small muted">{form.intro}</span></div>
          <div className="form">{form.campos.map(campo)}</div>
          {!alta && (
            <div className="toggle-row" role="radiogroup" aria-label="Quem lê">
              <button type="button" role="radio" aria-checked={!privado} className={`opt ${!privado ? "on" : ""}`} onClick={() => setPrivado(false)}>Enviar para {quem(psi)}</button>
              <button type="button" role="radio" aria-checked={privado} className={`opt ${privado ? "on" : ""}`} onClick={() => setPrivado(true)}>Guardar só para mim</button>
            </div>
          )}
          <p className="small muted">{alta ? "O acompanhamento terminou: o registro fica guardado só para você."
            : privado ? `Só você vê. ${Psi} não recebe nem fica sabendo. Se quiser, envia depois.`
            : <>{Psi} lê antes da sessão. Não é um canal de urgência: em crise, ligue <a href="tel:188">188 (CVV)</a> ou <a href="tel:192">192 (SAMU)</a>.</>}</p>
          <div className="row wrap">
            <button type="button" className="btn primary" disabled={!algo}
              onClick={async () => { if (await act(() => api.post(`/patients/${pid}/registros`, { tipo: form.chave, campos: f, privado: soMeu }), soMeu ? "Salvo só para você." : `Registro enviado para ${quem(psi)}.`)) setF({}); }}>{soMeu ? "Salvar só para mim" : "Enviar registro"}</button>
            {algo && <span className="tiny muted">Rascunho guardado neste aparelho.</span>}
          </div>
        </section>
        <section className="card col" style={{ gap: 14 }}>
          <h2 className="h3">Escritos anteriores</h2>
          {p.registros.length === 0 ? <p className="small muted">O que você escrever aparece aqui.</p>
            : p.registros.slice(0, 20).map((r) => (
              <div key={r.id} className={`col reg-pac ${r.privado ? "privado" : ""}`} style={{ gap: 6 }}>
                {/* a form of one field: its question is the form itself, not repeated on every item */}
                <Recolhido><RegistroItem r={umCampo(r.tipo) ? { ...r, campos: r.campos.map((c) => ({ ...c, rotulo: "" })) } : r} now={ov.agora} novo={false} /></Recolhido>
                {r.privado ? (
                  <div className="row wrap" style={{ gap: 8, alignItems: "center" }}>
                    <span className="tiny muted row" style={{ gap: 4 }}><Lock size={12} aria-hidden />Só para você</span>
                    <span className="grow" />
                    {!alta && <button type="button" className="btn sm" onClick={async () => {
                      if (await confirmar({ titulo: `Enviar para ${quem(psi)}?`, texto: "Depois de enviado, o registro não pode mais ser apagado.", confirmar: "Enviar", cancelar: "Agora não" }))
                        act(() => api.patch(`/registros/${r.id}`, { privado: false }), `Enviado para ${quem(psi)}.`);
                    }}>Enviar para {quem(psi)}</button>}
                    <button type="button" className="btn sm ghost" onClick={async () => {
                      if (await confirmar({ titulo: "Apagar este registro?", texto: "Não dá para desfazer.", confirmar: "Apagar", perigo: true })) act(() => api.del(`/registros/${r.id}`), "Registro apagado.");
                    }}>Apagar</button>
                  </div>
                ) : <span className="tiny muted">Enviado para {quem(psi)}</span>}
              </div>
            ))}
        </section>
      </div>
    </>
  );
}
