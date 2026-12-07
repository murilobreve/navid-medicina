import { Fragment, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Icone } from "../components/Desenhos";
import { ArchiveRestore, CalendarPlus, ClipboardList, Copy, Flag, KeyRound, Phone, RotateCcw } from "lucide-react";
import { useAcesso, useApp } from "../App";
import type { Acesso } from "../lib/acesso";
import { enderecoPublico } from "../lib/marca";
import { api, ApiError } from "../lib/api";
import { ago, dm, dmy, first, hm, hora, isoMin, minus, money, parse, plural, scaleMax, when } from "../lib/format";
import { navigate, onLink, useLocation } from "../lib/router";
import { abreConfig } from "../lib/configuracoes";
import { Avatar, changed, CHARGE, Chip, Drawer, ErrorBox, Field, Kpi, Loading, StatusChip, useAction, useAvisoAoSair, useConfirmar, useData, useToast } from "../components/ui";
import { NewSession } from "./Agenda";
import { AltaDrawer, TabMedidas, TabPlano, TabTarefas, useLargura } from "./Acompanhamento";
import { TabDocumentos } from "../components/Documentos";
import type { Alert, Appointment, Charge, ChaveModelo, Exclusao, LinkAcesso, Message, Note, Patient, Registro, Scale } from "../lib/types";
import { abrirWhatsappDepois, copiarDepois, linkWhatsapp, MODELOS, numeroWhatsapp, WhatsAppDrawer } from "../components/WhatsApp";
import { TranscricoesDoPaciente } from "../components/Transcricao";
import { LembretesPaciente } from "../components/Lembretes";
import { ContratoCard } from "../components/Contrato";
import { Celular, Cpf, DICA_CELULAR, digitos, DisponibilidadeCampo, emailOk, Formacao, hojeLocal, menorDeIdade, nascimentoErro, Pessoa, Emergencia, Endereco, FREQUENCIAS, ModalidadeCampo, Pagamento, type FormaPagamento, pendencias, PreferenciaContato, telefoneParaCampo, TipoPaciente, valorErro, vinculoAtual, vinculoDe, type Contato, type Disponibilidade, type Modalidade } from "../components/CadastroCampos";
import { Vazio } from "../components/ui";
import { RegistroItem } from "../components/Registro";
import { AnexosNota, ArquivosDaNota, notasComArquivo } from "../components/AnexosNota";
import { ArquivosPaciente } from "../components/ArquivosPaciente";
import { AcoesCobranca, Menu, nomeForma, reais } from "./financeiro/comum";
import { RegistrarPacote } from "./financeiro/Pacote";
import { EscolherReembolso } from "./financeiro/Reembolso";

const TABS = [["resumo", "Resumo"], ["prontuario", "Prontuário"], ["formulacao", "Formulação do caso"], ["registros", "Registros"], ["medidas", "Medidas"],
  ["tarefas", "Tarefas e questionários"], ["plano", "Plano de segurança"], ["documentos", "Documentos"], ["financeiro", "Financeiro"], ["cadastro", "Cadastro"]] as const;
type Tab = typeof TABS[number][0];
// older links: ?aba=questionarios opens the tab with the questionnaires to send; an unknown one falls back to the summary
const ALIAS: Record<string, Tab> = { questionarios: "tarefas", questionario: "tarefas" };
const qualAba = (aba: string | null): Tab => (TABS.some(([k]) => k === aba) ? aba as Tab : (aba && ALIAS[aba]) || "resumo");
const CLINICAS: Tab[] = ["prontuario", "formulacao", "registros", "medidas", "tarefas", "plano"];
/** The tabs a member of the team sees: the clinical ones only with clinical access to this patient (the server sends
 *  them empty otherwise), the money and the sign-up with their switches. The psychologist sees them all. */
function abasDe(p: Patient, a: Acesso): Tab[] {
  const clin = p.acesso_clinico !== false;
  return TABS.map(([k]) => k).filter((k) => !a.membro || (CLINICAS.includes(k) ? clin
    : k === "documentos" ? clin || a.pode("documentos_adm") : k === "financeiro" ? a.pode("financeiro_ver") : k === "cadastro" ? a.pode("pacientes_ver") : true));
}

/** A narrow screen (a phone): the header keeps its two main actions and the rest goes in the "more" menu. */
function useCelular() {
  const q = "(max-width: 640px)";
  const [cel, setCel] = useState(() => !!window.matchMedia?.(q).matches);
  useEffect(() => {
    const m = window.matchMedia?.(q);
    if (!m) return;
    const mudou = () => setCel(m.matches);
    m.addEventListener("change", mudou);
    return () => m.removeEventListener("change", mudou);
  }, []);
  return cel;
}

const ESTADO_APP = { ativo: "Ativo", convidado: "Convite enviado", vencido: "Convite vencido", sem: "Sem acesso" } as const;

export default function PatientPage({ id }: { id: number }) {
  const loc = useLocation();
  const { ov } = useApp();
  const acesso = useAcesso();
  const act = useAction();
  const cel = useCelular();
  // an address like /pacientes/abc is no patient: nothing to ask the server
  const valido = Number.isInteger(id) && id > 0;
  const { data: p, error, reload } = useData<Patient>(valido ? `/patients/${id}` : null);
  const aba = loc.params.get("aba");
  const pedida = qualAba(aba);
  const [marcar, setMarcar] = useState(() => loc.params.get("marcar") === "1");  // ?marcar=1: the home's "Primeira sessão"
  const [convite, setConvite] = useState(false);
  const [alta, setAlta] = useState(false);
  // "Mensagem no WhatsApp": from the header, the Cadastro tab, or ?whatsapp=boas-vindas right after the sign-up
  const [zap, setZap] = useState<ChaveModelo | "" | null>(null);
  const pedidoZap = MODELOS.find((m) => m === loc.params.get("whatsapp")) ?? null;
  const excluir = useExcluir();
  useEffect(() => { if (p) podarRascunhos(p); }, [p]);
  if (!valido || (error && /não encontrad/i.test(error))) return <NaoEncontrado />;
  if (error) return <ErrorBox msg={error} retry={reload} voltar={{ href: "/pacientes", rotulo: "Voltar para Pacientes" }} />;
  if (!p || !ov) return <Loading />;
  const now = ov.agora;
  const abas = abasDe(p, acesso);
  const tab: Tab = abas.includes(pedida) ? pedida : "resumo";
  const clin = p.acesso_clinico !== false;
  // the next session that hasn't ended yet (one from this morning that is over doesn't count)
  const agoraMs = parse(now).getTime();
  const prox = p.sessoes.filter((s) => s.status === "andamento" || (["agendada", "confirmada"].includes(s.status) && parse(s.inicio).getTime() + s.duracao * 60000 > agoraMs))
    .sort((a, b) => a.inicio.localeCompare(b.inicio))[0];
  // sessions whose time is over and still say nothing about whether the patient came
  const semPresenca = p.sessoes.filter((s) => ["agendada", "confirmada"].includes(s.status) && !s.iniciada_em && parse(s.inicio).getTime() + s.duracao * 60000 <= agoraMs);
  // "Marcar sessão" suggests the slot after the next one (that one is already taken)
  // with none ahead (a new patient), today with the time to choose: the best free slot comes filled in, never a past hour
  // that would turn "Marcar" into "Registrar como realizada"
  const sugestao = prox ? isoMin(new Date(parse(prox.inicio).getTime() + (p.frequencia === "quinzenal" ? 14 : p.frequencia === "mensal" ? 28 : 7) * 86400000)) : `${now.slice(0, 10)}T`;
  const setTab = (t: Tab) => navigate(`/pacientes/${id}${t === "resumo" ? "" : `?aba=${t}`}`, true);
  const app = p.acesso.estado;
  // archived (excluded with a history, app/exclusao.py): read only, for the psychologist alone
  const arquivado = p.status === "arquivado";
  const retomar = () => act(() => api.patch(`/patients/${p.id}`, { status: "ativo" }), "Paciente de volta ao atendimento.");
  const desarquivar = () => act(() => api.post(`/patients/${p.id}/desarquivar`, {}), "Cadastro desarquivado.");
  // the discharge has its own button beside the name; the menu keeps the rest, with "Excluir" last
  const mais = arquivado ? [] : [
    ...(cel && acesso.pode("pacientes_editar") ? [{ texto: app === "sem" ? "Convidar para o app" : `App do paciente: ${ESTADO_APP[app].toLowerCase()}`, fazer: () => setConvite(true) }] : []),
    ...(acesso.master ? [{ texto: "Excluir paciente", perigo: true, fazer: () => void excluir(p) }] : []),
  ];

  return (
    <>
      <span className="contexto"><a href="/pacientes" onClick={onLink("/pacientes")} style={{ color: "inherit" }}>Pacientes</a></span>
      <div className="p-head">
        <Avatar nome={p.nome} lg />
        <div className="t">
          <h1 style={{ fontSize: "clamp(26px, 3.4vw, 34px)" }}>{p.nome}</h1>
          <div className="facts">
            {p.idade !== null && <span>{p.idade} anos</span>}
            {/* only what needs attention: nothing shows when all is in order */}
            {p.nascimento && p.nascimento.slice(5, 7) === now.slice(5, 7) && <Chip tone="brand">Faz aniversário este mês, dia {Number(p.nascimento.slice(8, 10))}</Chip>}
            {/* the patient's own debt: a plan's charge is the plan's to pay */}
            {(() => { const v = p.cobrancas.filter((c) => c.status === "atrasado" && !c.informado_em && !c.convenio_id).reduce((t, c) => t + c.valor, 0); return v > 0 ? <Chip tone="bad">{money(v)} em atraso</Chip> : null; })()}
            {p.cobrancas.some((c) => c.informado_em && c.status !== "pago" && c.status !== "cancelada") && <Chip tone="brand">Avisou que pagou: confirme o recebimento</Chip>}
            {clin && !arquivado && acesso.pode("agenda_editar") && semPresenca.length > 0 && (
              <a className="chip warn" href={`/pacientes/${p.id}?aba=prontuario`} onClick={onLink(`/pacientes/${p.id}?aba=prontuario`)}>
                {semPresenca.length === 1 ? `Confirme a presença de ${dm(semPresenca[0].inicio)}` : `Confirme a presença de ${semPresenca.length} sessões`}</a>
            )}
            {p.status === "ativo" && menorDeIdade(p.nascimento, now) && !p.responsavel_nome?.trim() && <Chip tone="warn">Menor sem responsável</Chip>}
            {/* before the patient has the app, the contract and the questionário go with the invite: no warnings yet */}
            {p.status !== "ativo" || app === "sem" ? null : <>
              {p.contrato_pendente ? <Chip tone="warn">Contrato a aceitar</Chip> : !p.contrato_aceito_em && <Chip tone="warn">Contrato não enviado</Chip>}
              {clin && p.questionario_inicial?.ativo && Object.values(p.anamnese || {}).every((v) => !String(v ?? "").trim()) && <Chip tone="warn">Anamnese a preencher</Chip>}
            </>}
            {p.status === "ativo" && app === "sem" && <Chip>Ainda sem o app: convide para {first(p.nome)} entrar nas sessões</Chip>}
            {!clin && <Chip tone="outline">Sem acesso clínico</Chip>}
            {p.status === "alta" && <Chip tone="outline">Alta</Chip>}
            {arquivado && <Chip tone="outline">Arquivado</Chip>}
          </div>
        </div>
        {arquivado ? (
          <div className="row wrap p-acoes">
            {acesso.master && <button type="button" className="btn" onClick={desarquivar}><ArchiveRestore size={16} />Desarquivar</button>}
          </div>
        ) : (
        <div className="row wrap p-acoes">
          {clin && prox && prox.inicio.slice(0, 10) === now.slice(0, 10) && <button type="button" className="btn primary" onClick={() => navigate(`/sala/${prox.id}`)}>Entrar na sala</button>}
          {(acesso.pode("pacientes_ver") || acesso.pode("agenda_confirmar") || acesso.pode("financeiro_cobrar")) &&
            <button type="button" className="btn" onClick={() => setZap("")} title="Mensagem pelo seu WhatsApp, com o texto pronto"><Icone nome="contato-whatsapp" size={16} />WhatsApp</button>}
          {acesso.pode("agenda_editar") && <button type="button" className="btn" onClick={() => setMarcar(true)}><CalendarPlus size={16} />Marcar sessão</button>}
          {!cel && acesso.pode("pacientes_editar") && (app === "sem"
            ? <button type="button" className="btn primary" onClick={() => setConvite(true)}><KeyRound size={15} />Convidar para o app</button>
            : <button type="button" className="btn" onClick={() => setConvite(true)}><KeyRound size={15} />App do paciente
                <Chip tone={app === "ativo" ? "ok" : app === "vencido" ? "warn" : "outline"}>{ESTADO_APP[app]}</Chip></button>)}
          {clin && p.status === "ativo" && <button type="button" className="btn" onClick={() => setAlta(true)}><Flag size={15} />Dar alta</button>}
          {clin && p.status === "alta" && <button type="button" className="btn" onClick={retomar}><RotateCcw size={15} />Retomar atendimento</button>}
          <Menu rotulo="Mais ações" itens={mais} />
        </div>
        )}
      </div>
      {arquivado && (
        <div className="note arquivado-aviso">
          <b>Cadastro arquivado{p.arquivado_em ? ` em ${dmy(p.arquivado_em)}` : ""}.</b> O prontuário, os documentos e os pagamentos ficam guardados
          {p.guardar_ate ? ` até ${dmy(p.guardar_ate)}` : ""} (pelo menos 5 anos, contados do último registro) e só você vê. Para mudar algo, desarquive.
        </div>
      )}
      <AbasPaciente p={p} tab={tab} setTab={setTab} abas={abas} now={now} />
      <div role="tabpanel" id="pac-painel" aria-labelledby={`pac-aba-${tab}`} className="pac-painel">
      {tab === "resumo" && (clin ? <Resumo p={p} now={now} /> : <ResumoAdm p={p} now={now} />)}
      {tab === "prontuario" && <Prontuario p={p} now={now} />}
      {tab === "formulacao" && <Formulacao p={p} />}
      {tab === "registros" && <Registros p={p} now={now} />}
      {tab === "medidas" && <TabMedidas p={p} />}
      {tab === "plano" && <TabPlano key={p.plano?.atualizado_em ?? "novo"} p={p} />}
      {tab === "documentos" && <TabDocumentos p={p} />}
      {tab === "tarefas" && <TabTarefas key={aba ?? ""} p={p} now={now} modoInicial={aba?.startsWith("questionario") ? "questionario" : "tarefa"} />}
      {tab === "financeiro" && <Financeiro p={p} />}
      {tab === "cadastro" && <Cadastro p={p} onZap={() => setZap("")} clin={clin} editar={acesso.pode("pacientes_editar") && !arquivado}
        onExcluir={acesso.master && !arquivado ? () => void excluir(p) : undefined} />}
      </div>
      {convite && <AccessDrawer p={p} now={now} onClose={() => setConvite(false)} />}
      {alta && <AltaDrawer p={p} agora={now} onClose={() => setAlta(false)} />}
      {marcar && <NewSession inicio={sugestao} sugerido={!prox} patientId={p.id} onClose={() => setMarcar(false)} />}
      {(zap !== null || pedidoZap) && <WhatsAppDrawer pid={p.id} modelo={zap || pedidoZap || undefined}
        onClose={() => { setZap(null); if (pedidoZap) navigate(`/pacientes/${id}${tab === "resumo" ? "" : `?aba=${tab}`}`, true); }} />}
    </>
  );
}

/** "Excluir paciente": the server says what it means for this one (app/exclusao.py) and the window says it first. With
 *  nothing in the record it goes entirely; with a history it is archived, kept for the CFP's 5 years. */
function useExcluir() {
  const act = useAction();
  const confirmar = useConfirmar();
  const toast = useToast();
  return async (p: Patient) => {
    const ex = await act(() => api.get<Exclusao>(`/patients/${p.id}/exclusao`));
    if (!ex || ex.modo === "arquivado") return;
    const nome = first(p.nome);
    const sim = ex.modo === "apagar"
      ? await confirmar({ titulo: "Tem certeza da exclusão?", texto: `O cadastro de ${p.nome} será apagado por completo. Isso não pode ser desfeito.`,
          confirmar: "Excluir paciente", perigo: true })
      : await confirmar({ titulo: `Excluir ${p.nome}?`, texto: <ComoArquiva ex={ex} nome={nome} />, confirmar: "Excluir e arquivar", perigo: true, digitar: nome });
    if (!sim) return;
    const r = await act(() => api.del<{ modo: "apagar" | "arquivar" }>(`/patients/${p.id}?modo=${ex.modo}`));
    if (!r) return;
    if (r.modo === "apagar") {
      toast("Cadastro excluído.");
      navigate("/pacientes");
    } else {
      toast(`${nome} está em Pacientes, Arquivados.`);
      navigate("/pacientes?aba=arquivados");
    }
  };
}

/** What archiving keeps and what it takes away, said before the psychologist types the name. */
function ComoArquiva({ ex, nome }: { ex: Exclusao; nome: string }) {
  const fut = ex.futuras ?? 0, cob = ex.cobrancas_abertas ?? 0;
  const quanto = [fut ? plural(fut, "sessão", "sessões") : "", cob ? plural(cob, "cobrança", "cobranças") : ""].filter(Boolean).join(" e ");
  return (
    <div className="col exclusao" style={{ gap: 10 }}>
      <p style={{ margin: 0 }}>{nome} tem registros de atendimento: {ex.motivos.join(", ")}.</p>
      <p style={{ margin: 0 }}>Pela Resolução CFP 01/2009 e 06/2019, o prontuário e os documentos ficam guardados por pelo menos 5 anos, contados do
        último registro{ex.guardar_ate ? <>: até <b>{dmy(ex.guardar_ate)}</b></> : null}. Confirme as regras do seu CRP.</p>
      <div>
        <b>O que acontece ao excluir</b>
        <ul>
          <li>Some das listas, da agenda futura e das buscas.</li>
          <li>O acesso de {nome} ao app é removido.</li>
          <li>As sessões futuras e as cobranças em aberto são canceladas{quanto ? ` (${quanto})` : ""}.</li>
          <li>O prontuário, as evoluções, os documentos, os questionários e os pagamentos ficam guardados e só você pode ver, em Pacientes, Arquivados.</li>
        </ul>
      </div>
    </div>
  );
}

/** An address of a patient that does not exist (removed, from another clinic, or typed wrong). */
function NaoEncontrado() {
  return (
    <div className="card" role="alert">
      <Vazio cena="escuta" titulo="Este paciente não existe ou foi removido"
        acao={<a className="btn sm primary" href="/pacientes" onClick={onLink("/pacientes")}>Voltar para Pacientes</a>}>
        Confira o endereço, ou procure pelo nome na lista de pacientes.</Vazio>
    </div>
  );
}

/** The tabs. On a phone they scroll sideways: the open one comes into view, and a fade at the edge says there are more. */
function AbasPaciente({ p, tab, setTab, abas, now }: { p: Patient; tab: Tab; setTab: (t: Tab) => void; abas: Tab[]; now: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [lados, setLados] = useState({ esq: false, dir: false });
  const medir = () => {
    const el = ref.current;
    if (el) setLados({ esq: el.scrollLeft > 4, dir: el.scrollLeft + el.clientWidth < el.scrollWidth - 4 });
  };
  useEffect(() => {
    const el = ref.current, on = el?.querySelector<HTMLElement>('[aria-selected="true"]');
    // only the bar scrolls, never the page
    if (el && on && el.scrollWidth > el.clientWidth) el.scrollLeft += on.getBoundingClientRect().left - el.getBoundingClientRect().left - (el.clientWidth - on.offsetWidth) / 2;
    medir();
  }, [tab]);
  useEffect(() => { window.addEventListener("resize", medir); return () => window.removeEventListener("resize", medir); }, []);
  return (
    <div className={`tabs tabs-pac ${lados.esq ? "mais-esq" : ""} ${lados.dir ? "mais-dir" : ""}`} role="tablist" ref={ref} onScroll={medir}>
      {TABS.filter(([k]) => abas.includes(k)).map(([k, l]) => (
        <button key={k} type="button" role="tab" id={`pac-aba-${k}`} aria-controls="pac-painel" aria-selected={tab === k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>
          {l}<MarcaAba k={k} p={p} now={now} />
        </button>
      ))}
    </div>
  );
}

/** What a tab has waiting, small beside its name (the bar fits on one line): the evolutions still to write (drafts and
 *  sessions held without one), the new records, what is pending in the app, and a dot when the measures ask for
 *  attention. The words are there for screen readers. */
function MarcaAba({ k, p, now }: { k: Tab; p: Patient; now: string }) {
  const n = k === "prontuario" ? aEscrever(p, now)
    : k === "registros" ? p.registros.filter((r) => !r.lido_em).length
    : k === "tarefas" ? p.tarefas.filter((t) => !t.feita_em).length : 0;
  if (k === "medidas" && p.trajetoria) return <span className="tab-ponto" title="Pede atenção"><span className="sr-only">, pede atenção</span></span>;
  if (!n) return null;
  const nome = k === "prontuario" ? "a escrever" : k === "registros" ? (n === 1 ? "novo" : "novos") : (n === 1 ? "pendente" : "pendentes");
  return <span className={`tab-n ${k === "registros" ? "novo" : ""}`}>{n}<span className="sr-only"> {nome}</span></span>;
}

/** Evolutions still to write: the drafts, and the sessions held (or begun, until today) that have none. */
function aEscrever(p: Patient, now: string): number {
  const com = new Set(p.notas.map((n) => n.appointment_id));
  return p.notas.filter((n) => n.rascunho).length + p.sessoes.filter((s) => (s.status === "realizada" || s.status === "andamento") && s.inicio <= now && !com.has(s.id)).length;
}

function Resumo({ p, now }: { p: Patient; now: string }) {
  const acesso = useAcesso();
  // the evolution open in a window; the patient's data, once fresh, has the latest of it
  const [ev, setEv] = useState<Note | null>(null);
  const aberta = ev && (p.notas.find((x) => x.id === ev.id) ?? ev);
  const act = useAction();
  const toast = useToast();
  const confirmar = useConfirmar();
  const { data: resolvidos } = useData<(Alert & { resolvido_em: string })[]>(`/alerts?resolvidos=30&patient_id=${p.id}`);
  // a risk alert asks first; any alert can come back, from the notice or from the list of the resolved ones
  const reabrir = (a: Alert) => act(() => api.post(`/alerts/${a.id}/resolver`, { desfazer: true }), "O aviso voltou para a lista.");
  const resolver = async (a: Alert) => {
    if (a.tipo === "risco" && !await confirmar({ titulo: "Marcar o alerta de risco como resolvido?", confirmar: "Marcar como resolvido",
      texto: `“${a.titulo}” sai dos avisos de ${first(p.nome)} e fica em “Avisos resolvidos”, aqui no Resumo, por 30 dias.` })) return;
    if (await act(() => api.post(`/alerts/${a.id}/resolver`)) === null) return;
    toast("Marcado como resolvido.", false, { rotulo: "Desfazer", fazer: () => void reabrir(a) });
  };
  const real = p.sessoes.filter((s) => s.status === "realizada");
  const futuras = p.sessoes.filter((s) => ["agendada", "confirmada", "andamento"].includes(s.status) && s.inicio >= now.slice(0, 16)).sort((a, b) => a.inicio.localeCompare(b.inicio));
  // what the patient said they paid waits for the bank: not late, not charged again
  const vencidas = p.cobrancas.filter((c) => c.status === "atrasado" && !c.informado_em);
  const avisadas = p.cobrancas.filter((c) => c.status === "atrasado" && c.informado_em).length;
  const atraso = vencidas.reduce((a, c) => a + c.valor, 0);
  const antiga = vencidas.reduce((x, c) => (!x || c.vencimento < x ? c.vencimento : x), "");
  const fin = `/pacientes/${p.id}?aba=financeiro`;
  const esc = p.escalas.filter((e) => e.tipo === p.escala);
  const faltas = p.sessoes.filter((s) => s.status === "faltou").length;
  // approaches that don't measure with questionnaires show what the patient wrote instead
  const mede = p.config.recursos.questionarios || esc.length > 0;
  const anamnese = (p.questionario_inicial?.respostas ?? []).filter((r) => String(r.valor ?? "").trim());
  const cadastro = `/pacientes/${p.id}?aba=cadastro`;
  // a session held without an evolution: its draft starts on the server (with the room's notes) and opens here
  const vazia = useRef<number | null>(null);  // that draft, while it came with nothing in it
  const escrever = async (s: Appointment) => {
    const r = await act(() => api.post<{ id: number; texto: string; criada_em: string }>(`/patients/${p.id}/notes`, { rascunho: true, appointment_id: s.id }));
    // a note just created: words kept for a deleted one that had the same id are not its own
    if (r) { rascunhos.delete(r.id); vazia.current = r.texto.trim() ? null : r.id; setEv({ id: r.id, patient_id: p.id, appointment_id: s.id, data: s.inicio.slice(0, 10), texto: r.texto, criada_em: r.criada_em, rascunho: 1 }); }
  };
  // closed without a word, it goes away: it would stay as an evolution to write
  const fechar = () => {
    const id = vazia.current, m = id !== null && ev?.id === id ? rascunhos.get(id) : undefined;
    if (id !== null && ev && m && !m.txt.trim() && !notasComArquivo.has(id)) { rascunhos.delete(id); api.del(`/notes/${id}?${daNota(ev)}`).then(changed, () => {}); }
    vazia.current = null;
    setEv(null);
  };
  return (
    <>
      {p.alertas.map((a) => (
        <div key={a.id} className="note row wrap" style={{ justifyContent: "space-between", background: a.tipo === "risco" ? "var(--bad-soft)" : undefined, borderColor: a.tipo === "risco" ? "color-mix(in srgb, var(--bad) 40%, transparent)" : undefined }}>
          <span><b>{a.titulo}.</b> {a.texto}</span>
          <button type="button" className="btn sm" onClick={() => resolver(a)}>Resolvido</button>
        </div>
      ))}
      <div className="kstrip">
        <Kpi lead label="Próxima sessão" value={futuras[0] ? when(futuras[0].inicio, now).replace(" às ", ", ") : "Nada marcado"} sub={futuras.length > 1 ? `e mais ${plural(futuras.length - 1, "marcada", "marcadas")}` : futuras[0] ? <StatusChip s={futuras[0].status} /> : undefined} />
        <Kpi label="Sessões realizadas" value={real.length} sub={faltas ? plural(faltas, "falta", "faltas") : real[0] ? `a última ${ago(real[0].inicio, now)}` : "primeira ainda por vir"} />
        {mede ? <Kpi label={p.escala} value={esc.length ? esc[esc.length - 1].pontos : "Sem resposta"} sub={esc.length ? `${esc[esc.length - 1].faixa}, ${esc[esc.length - 1].data === now.slice(0, 10) ? "hoje" : ago(esc[esc.length - 1].data + "T12:00", now)}` : "o questionário sai com a primeira sessão"} />
          : <Kpi label="Registros do paciente" value={p.registros.length} sub={p.registros[0] ? `o último ${ago(p.registros[0].criado_em, now)}` : p.config.registros.map((r) => minus(r.nome)).join(", ")} />}
        {/* what is true about the money: since when it is due, and the charges one click away (never "sent" when nothing went) */}
        <Kpi label="Em atraso" value={money(atraso)} bad={atraso > 0} sub={atraso > 0 ? `${vencidas.length > 1 ? "a mais antiga venceu" : "venceu"} em ${dm(antiga)}` : avisadas ? "pagamento avisado, aguardando confirmação" : "tudo em dia"}
          href={(atraso > 0 || avisadas > 0) && acesso.pode("financeiro_ver") ? fin : undefined} onClick={atraso > 0 || avisadas > 0 ? onLink(fin) : undefined} />
      </div>
      <div className="grid g-wide2" style={{ alignItems: "start" }}>
        {mede ? (
          <section className="card">
            <div className="card-h"><h2 className="h3">{p.escala} ao longo do tempo</h2><span className="small muted">0 a {scaleMax(p.escala)}, menor é melhor</span></div>
            <ScaleChart list={esc} tipo={p.escala} />
          </section>
        ) : (
          <section className="card col" style={{ gap: 12 }}>
            <div className="card-h" style={{ marginBottom: 0 }}><h2 className="h3">O que {first(p.nome)} escreveu</h2>
              <a className="small" href={`/pacientes/${p.id}?aba=registros`} onClick={onLink(`/pacientes/${p.id}?aba=registros`)}>Ver todos</a></div>
            {p.registros.length === 0 ? <p className="small muted">Nada ainda. No app, {first(p.nome)} tem: {p.config.registros.map((r) => minus(r.nome)).join(", ")}.</p>
              : p.registros.slice(0, 2).map((r) => <RegistroItem key={r.id} r={r} now={now} />)}
          </section>
        )}
        <section className="card col" style={{ gap: 14 }}>
          <div className="crisis">
            <b>Plano de segurança</b>
            <span><Phone size={13} style={{ verticalAlign: -2 }} /> {p.contato_emergencia || "Contato de emergência não cadastrado"}</span>
            <a className="small" href={`/pacientes/${p.id}?aba=plano`} onClick={onLink(`/pacientes/${p.id}?aba=plano`)}>{p.plano ? `Ver o plano, atualizado em ${dm(p.plano.atualizado_em)}` : "Escrever o plano com o paciente"}</a>
            <span className="muted small">CVV 188, 24 horas. SAMU 192.</span>
          </div>
          <div>
            <h3 style={{ fontSize: 16, marginBottom: 6 }}>Mensagens</h3>
            {p.mensagens.length === 0 ? <p className="small muted">Nenhuma.</p> : (
              <ul className="feed" style={{ maxHeight: 200 }}>
                {p.mensagens.slice(0, 6).map((m) => <LinhaMensagem key={m.id} m={m} p={p} now={now} />)}
              </ul>
            )}
          </div>
          {!!resolvidos?.length && (
            <div>
              <h3 style={{ fontSize: 16, marginBottom: 6 }}>Avisos resolvidos nos últimos 30 dias</h3>
              <ul className="feed" style={{ maxHeight: 200 }}>
                {resolvidos.map((a) => (
                  <li key={a.id} style={{ gridTemplateColumns: "60px minmax(0, 1fr)" }}><span className="t">{dm(a.resolvido_em)}</span>
                    <span><b style={{ fontWeight: 600 }}>{a.titulo}</b> <button type="button" className="linkbtn" onClick={() => reabrir(a)}>Reabrir</button></span></li>
                ))}
              </ul>
            </div>
          )}
        </section>
      </div>
      {anamnese.length > 0 && (
        <section className="card col" style={{ gap: 10 }}>
          <div className="card-h" style={{ marginBottom: 0 }}><h2 className="h3">Anamnese</h2><a className="small" href={cadastro} onClick={onLink(cadastro)}>Ver tudo</a></div>
          <dl className="mini-facts anamnese-resumo">
            {anamnese.slice(0, 4).map((r) => <div key={r.chave}><dt>{r.rotulo}</dt><dd>{r.valor.length > 220 ? `${r.valor.slice(0, 217).trimEnd()}...` : r.valor}</dd></div>)}
          </dl>
        </section>
      )}
      <section className="card flush">
        <div className="card-h" style={{ padding: "16px 20px 0" }}><h2 className="h3">Sessões</h2></div>
        <div className="table-scroll" style={{ maxHeight: 360 }}>
          <table className="t">
            <thead><tr><th>Data</th><th>Evolução</th></tr></thead>
            <tbody>
              {p.sessoes.slice(0, 40).map((s) => {
                const n = p.notas.find((x) => x.appointment_id === s.id);
                const passou = s.status === "realizada" || s.status === "faltou" || s.inicio < now;
                return (
                  <tr key={s.id}>
                    <td className="num" style={{ whiteSpace: "nowrap" }}>{dataHora(s.inicio)}</td>
                    <td>
                      {n ? <button type="button" className="linkbtn" onClick={() => setEv(n)}>{n.rascunho ? "Continuar a evolução" : "Ver evolução"}</button>
                        : s.status === "realizada" ? <button type="button" className="linkbtn mudo" onClick={() => escrever(s)}>Escrever evolução</button>
                        : <span className="small faint">{passou ? (s.status === "faltou" ? "Faltou" : s.status === "cancelada" ? "Desmarcada" : ["agendada", "confirmada"].includes(s.status) ? "Presença a registrar, no prontuário" : "Sem evolução") : "Ainda não aconteceu"}</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
      {aberta && <Evolucao key={aberta.id} p={p} nota={aberta} onClose={fechar} />}
    </>
  );
}

type Saida = Message & { enviada_em?: string | null; email_status?: string };

/** One message of the automations, with where it really stands: sent (by Navid's WhatsApp, by e-mail, or by you), on its
 *  way, not sent, or waiting for you to send it from your own WhatsApp (a recent one opens there with its text). The
 *  automatic welcome is not offered once the invite to the app exists: the welcome with the invite already went. */
function LinhaMensagem({ m, p, now }: { m: Saida; p: Patient; now: string }) {
  const st = m.wa_status ?? "";
  const email = m.canal === "E-mail" ? m.email_status ?? "" : "";  // logic.emails_da_fila: enviado, falhou, sem_email
  const [rotulo, tom] = email === "enviado" ? [`enviado${m.enviada_em ? ` em ${dm(m.enviada_em)}` : ""}`, "ok"] : email === "sem_email" ? ["sem e-mail no cadastro", "bad"]
    : email === "falhou" ? ["o e-mail não saiu", "bad"]
    : st === "lido" ? ["lida", "ok"] : st === "entregue" ? ["entregue", "ok"] : st === "enviado" || m.enviada_em ? ["enviada", "ok"]
    : st === "enviando" ? ["saindo agora", ""] : ["falhou", "sem_autorizacao", "vencido"].includes(st) ? ["não saiu", "bad"] : ["preparada, ainda não enviada", "warn"];
  const conviteFeito = m.origem === "cadastro" && p.acesso.estado !== "sem";
  const mandar = tom === "warn" && !conviteFeito && p.status !== "arquivado" && m.canal === "WhatsApp" && !!numeroWhatsapp(p.telefone) && parse(now).getTime() - parse(m.quando).getTime() < 3 * 86400000;
  return (
    <li style={{ gridTemplateColumns: "60px minmax(0, 1fr)" }}><span className="t">{dm(m.quando)}</span>
      <span><b style={{ fontWeight: 600 }}>{m.assunto}</b> <span className={tom === "bad" ? "msg-falhou" : "muted"}>{m.canal === "WhatsApp" ? "no WhatsApp" : `por ${m.canal.toLowerCase()}`}, {rotulo}
        {tom === "warn" && conviteFeito ? ": o convite para o app já foi criado" : ""}</span>
        {mandar && <> <a className="small" href={linkWhatsapp(p.telefone, m.texto)} target="_blank" rel="noopener noreferrer"
          onClick={() => { api.post(`/outbox/${m.id}/enviada`).then(changed, () => {}); }}>Mandar agora</a></>}</span></li>
  );
}

/** The summary for a member of the team without clinical access: the sessions, the contact and the money (with its
 *  switch). Nothing about the care: no evolutions, questionnaires, records or alerts about the patient. */
function ResumoAdm({ p, now }: { p: Patient; now: string }) {
  const acesso = useAcesso();
  const real = p.sessoes.filter((s) => s.status === "realizada");
  const futuras = p.sessoes.filter((s) => ["agendada", "confirmada", "andamento"].includes(s.status) && s.inicio >= now.slice(0, 16)).sort((a, b) => a.inicio.localeCompare(b.inicio));
  const faltas = p.sessoes.filter((s) => s.status === "faltou").length;
  const atraso = p.cobrancas.filter((c) => c.status === "atrasado" && !c.informado_em && !c.convenio_id).reduce((a, c) => a + c.valor, 0);
  return (
    <>
      {p.alertas.map((a) => <div key={a.id} className="note"><b>{a.titulo}.</b> {a.texto}</div>)}
      <div className="kstrip">
        <Kpi lead label="Próxima sessão" value={futuras[0] ? when(futuras[0].inicio, now).replace(" às ", ", ") : "Nada marcado"} sub={futuras.length > 1 ? `e mais ${plural(futuras.length - 1, "marcada", "marcadas")}` : futuras[0] ? <StatusChip s={futuras[0].status} /> : undefined} />
        <Kpi label="Sessões realizadas" value={real.length} sub={faltas ? plural(faltas, "falta", "faltas") : real[0] ? `a última ${ago(real[0].inicio, now)}` : "primeira ainda por vir"} />
        {acesso.pode("financeiro_ver") && <Kpi label="Em atraso" value={money(atraso)} bad={atraso > 0} sub={atraso > 0 ? "veja na aba Financeiro" : "tudo em dia"} />}
      </div>
      <div className="grid g-wide2" style={{ alignItems: "start" }}>
        <section className="card flush">
          <div className="card-h" style={{ padding: "16px 20px 0" }}><h2 className="h3">Sessões</h2></div>
          <div className="table-scroll" style={{ maxHeight: 360 }}>
            <table className="t">
              <thead><tr><th>Data</th><th>Situação</th></tr></thead>
              <tbody>
                {p.sessoes.slice(0, 40).map((s) => (
                  <tr key={s.id}><td className="num" style={{ whiteSpace: "nowrap" }}>{dataHora(s.inicio)}</td><td><StatusChip s={s.status} /></td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
        <section className="card col" style={{ gap: 12 }}>
          <h2 className="h3">Contato</h2>
          <dl className="mini-facts" style={{ gridTemplateColumns: "1fr" }}>
            <div><dt>WhatsApp</dt><dd>{p.telefone || "Não cadastrado"}</dd></div>
            {p.email && <div><dt>E-mail</dt><dd>{p.email}</dd></div>}
            {p.contato_emergencia && <div><dt>Contato de emergência</dt><dd>{p.contato_emergencia}</dd></div>}
          </dl>
          <p className="tiny muted">O prontuário, as evoluções, os questionários e os registros de {first(p.nome)} ficam só com quem atende. Se precisar deles para o seu trabalho, fale com a pessoa responsável pela clínica.</p>
        </section>
      </div>
    </>
  );
}

/** One session's evolution in a window: read it, and correct or complete it right there. A draft opens in the editor
 *  (saved as it is typed); a change to a finished one asks before it is thrown away. */
function Evolucao({ p, nota, onClose }: { p: Patient; nota: Note; onClose: () => void }) {
  const s = p.sessoes.find((x) => x.id === nota.appointment_id);
  const rascunho = !!nota.rascunho;
  const [editando, setEditando] = useState(rascunho);
  const [ler, setLer] = useState(false);
  const [sujo, setSujo] = useState(false);
  return (
    <Drawer centro title="Evolução" sub={s ? `${first(p.nome)}, sessão de ${dataHora(s.inicio)}` : first(p.nome)} onClose={onClose} sujo={sujo}
      footer={editando || rascunho ? undefined : <><button type="button" className="btn" onClick={onClose}>Fechar</button><button type="button" className="btn primary" onClick={() => setEditando(true)}>Editar</button></>}>
      {editando || rascunho
        ? <EditorEvolucao p={p} n={nota} final={!rascunho} lerAoAbrir={ler} onSujo={setSujo} onFim={() => { setSujo(false); setLer(false); if (rascunho) onClose(); else setEditando(false); }} />
        : <>
          {nota.texto.trim() ? <p style={{ whiteSpace: "pre-wrap", lineHeight: 1.7 }}>{nota.texto}</p> : <p className="small muted">Registro em arquivo.</p>}
          <ArquivosDaNota anexos={nota.anexos ?? []} onTransformar={p.leitura_ia?.ligada ? () => { setLer(true); setEditando(true); } : undefined} />
        </>}
    </Drawer>
  );
}

/** The questionnaire's points over time, drawn at the width it has (the text keeps its size on a phone). Where the
 *  points are close, only some dates and the latest value show; all of them are in the screen reader's label. */
export function ScaleChart({ list, tipo, teto }: { list: Scale[]; tipo: string; teto?: number }) {
  const [ref, W] = useLargura<HTMLDivElement>();
  const monitor = tipo === "PHQ-9" || tipo === "GAD-7";
  const max = teto ?? scaleMax(tipo), H = W < 420 ? 170 : 190, L = 30, R = 16, T = 16, B = 26, PAD = 14;
  const x = (i: number) => list.length === 1 ? (L + W - R) / 2 : L + PAD + (i * (W - L - R - 2 * PAD)) / (list.length - 1);
  const y = (v: number) => T + (1 - v / max) * (H - T - B);
  const passo = max <= 12 ? 2 : max <= 30 ? 5 : max <= 60 ? 10 : 20;
  const ticks = monitor ? (tipo === "GAD-7" ? [0, 5, 10, 15, 21] : [0, 5, 10, 15, 20, 27]) : [...Array.from({ length: Math.floor(max / passo) + 1 }, (_, i) => i * passo).filter((t) => max - t >= passo / 2), max];
  const d = list.map((e, i) => `${i ? "L" : "M"}${x(i)},${y(e.pontos)}`).join("");
  const ultimo = list.length - 1;
  const vao = list.length > 1 ? (W - L - R - 2 * PAD) / ultimo : W;
  // a date every so many points (always the first and the last); on a phone just those two
  const cada = W < 420 ? Infinity : Math.ceil(44 / vao);
  const comData = (i: number) => i === 0 || i === ultimo || (i % cada === 0 && (ultimo - i) * vao >= 44);
  const comValor = (i: number) => i === ultimo || (W >= 420 && vao >= 26);
  const ponta = (i: number) => (list.length > 1 && i === 0 ? "start" : list.length > 1 && i === ultimo ? "end" : "middle");
  return (
    <div ref={ref} className="chart-caixa">
      {list.length === 0 ? <Vazio compacto cena="medidas" titulo="Ainda sem respostas">O questionário vai para o app do paciente a cada 4 semanas.</Vazio> : W > 0 && (
        <svg className="chart" width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${tipo}: ${list.map((e) => `${dm(e.data)} ${e.pontos}`).join(", ")}`}>
          {monitor && <rect x={L} y={y(max)} width={W - L - R} height={y(10) - y(max)} fill="var(--bad-soft)" opacity=".55" />}
          {ticks.map((t) => <g key={t}><line className="grid-l" x1={L} x2={W - R} y1={y(t)} y2={y(t)} /><text x={L - 6} y={y(t) + 4} textAnchor="end">{t}</text></g>)}
          {monitor && <text x={L + 6} y={y(max) + 13} className="faixa">10 ou mais: moderada ou acima</text>}
          <path d={d} fill="none" stroke="var(--ink)" strokeWidth="2" strokeLinejoin="round" />
          {list.map((e, i) => (
            <g key={e.id}>
              <circle cx={x(i)} cy={y(e.pontos)} r={i === ultimo ? 5 : 3.5} fill={i === ultimo ? "var(--brand)" : "var(--surface)"} stroke="var(--ink)" strokeWidth="1.6" />
              {comValor(i) && <text className="val" x={x(i)} y={y(e.pontos) - 9} textAnchor="middle">{e.pontos}</text>}
              {comData(i) && <text x={x(i) + (ponta(i) === "start" ? -6 : ponta(i) === "end" ? 6 : 0)} y={H - 6} textAnchor={ponta(i)}>{dm(e.data)}</text>}
            </g>
          ))}
        </svg>
      )}
    </div>
  );
}

/** The record, session by session: each session's evolution opens once it has begun, is written as a draft
 *  (saved as it is typed), then finished. A finished one can be edited, and the previous text stays in its history.
 *  Records outside a session (a call, a contact with the family) go in as loose records. */
function Prontuario({ p, now }: { p: Patient; now: string }) {
  const toast = useToast();
  const [gerar, setGerar] = useState(false);
  // a loose record being written here: it reaches the server with the first words, so an empty one leaves nothing behind
  const [avulso, setAvulso] = useState<null | { id: number | null }>(null);
  // drafts lost to another tab while open here: their editor stays, with the words, until they are saved anew or closed
  const [presas, setPresas] = useState<Note[]>([]);
  const prender = (n: Note) => setPresas((xs) => [...xs.filter((x) => x.id !== n.id), n]);
  const soltar = (id: number) => { setPresas((xs) => xs.filter((x) => x.id !== id)); changed(); };
  const porSessao = new Map(p.notas.filter((n) => n.appointment_id).map((n) => [n.appointment_id!, n]));
  for (const n of presas) if (n.appointment_id) porSessao.set(n.appointment_id, n);
  const proxima = [...p.sessoes].filter((s) => s.inicio > now && ["agendada", "confirmada"].includes(s.status)).sort((x, y) => x.inicio.localeCompare(y.inicio))[0];
  type Item = { chave: string; quando: string; s?: Appointment; n?: Note };
  const itens: Item[] = [
    ...p.sessoes.filter((s) => s.inicio <= now || s.iniciada_em || s.id === proxima?.id).map((s) => ({ chave: `s${s.id}`, quando: s.inicio, s, n: porSessao.get(s.id) })),
    ...[...p.notas.filter((n) => !presas.some((x) => x.id === n.id)), ...presas].filter((n) => n.id !== avulso?.id && (!n.appointment_id || !p.sessoes.some((s) => s.id === n.appointment_id))).map((n) => ({ chave: `n${n.id}`, quando: `${n.data}T${n.criada_em.slice(11, 16)}`, n })),
  ].sort((x, y) => y.quando.localeCompare(x.quando));
  const finais = p.notas.filter((n) => !n.rascunho).length;
  const anamnese = (p.questionario_inicial?.respostas ?? []).some((r) => String(r.valor ?? "").trim());
  const abrirAvulso = () => { setAvulso({ id: null }); toast("Registro avulso aberto. Ele entra no prontuário quando você começar a escrever."); };
  return (
    <div className="col" style={{ gap: 14 }}>
      <section className="card">
        <div className="row wrap" style={{ justifyContent: "space-between", gap: 10, marginBottom: 12 }}>
          <div className="col" style={{ gap: 2 }}><h2 className="h3">Evoluções</h2>
            <span className="small muted">{plural(finais, "evolução finalizada", "evoluções finalizadas")}, uma por sessão
              {anamnese && <>. <a href={`/pacientes/${p.id}?aba=cadastro`} onClick={onLink(`/pacientes/${p.id}?aba=cadastro`)}>Ver a anamnese</a></>}</span></div>
          <div className="row wrap" style={{ gap: 8 }}>
            <button type="button" className="btn" disabled={!!avulso} onClick={abrirAvulso}>Registro avulso</button>
            <button type="button" className="btn primary" onClick={() => setGerar(true)}><ClipboardList size={15} />Gerar prontuário</button>
          </div>
        </div>
        {itens.length === 0 && !avulso ? <Vazio compacto cena="caderno" titulo="Nenhuma sessão ainda">Quando a primeira sessão começar, a evolução dela abre aqui.</Vazio> : (
          <ol className="evo">
            {avulso && (
              <li className="evo-item rascunho">
                <div className="evo-cab"><b>Registro avulso de {dm(now)}/{now.slice(0, 4)}</b><Chip tone="warn">Rascunho</Chip></div>
                <EditorEvolucao p={p} final={false} onCriado={(id) => setAvulso({ id })} onFim={() => setAvulso(null)} />
              </li>
            )}
            {itens.map((it) => <ItemEvolucao key={it.chave} p={p} s={it.s} n={it.n} now={now} presa={!!it.n && presas.some((x) => x.id === it.n!.id)} onPerdido={prender} onSolta={soltar} />)}
          </ol>
        )}
      </section>
      <ArquivosPaciente p={p} />
      <TranscricoesDoPaciente p={p} />
      {gerar && <GerarProntuario p={p} onClose={() => setGerar(false)} />}
    </div>
  );
}

const dataHora = (s: string) => `${dmy(s)} às ${hora(s)}`;

function ItemEvolucao({ p, s, n, now, presa, onPerdido, onSolta }: { p: Patient; s?: Appointment; n?: Note; now: string; presa: boolean; onPerdido: (n: Note) => void; onSolta: (id: number) => void }) {
  const act = useAction();
  const confirmar = useConfirmar();
  const [editando, setEditando] = useState(false);
  const [ler, setLer] = useState(false);  // "Transformar em texto": the editor opens and the AI reads the files
  const [historico, setHistorico] = useState<null | { texto: string; salva_em: string }[]>(null);
  const liberada = !!s && (!!s.iniciada_em || ["andamento", "realizada", "faltou"].includes(s.status) || s.inicio <= now);
  // its time is over and nothing says whether the patient came: that is registered here, not left as "A confirmar"
  const semPresenca = !!s && ["agendada", "confirmada"].includes(s.status) && !s.iniciada_em && parse(s.inicio).getTime() + s.duracao * 60000 <= parse(now).getTime();
  const titulo = s ? `Sessão de ${dataHora(s.inicio)}` : `Registro avulso de ${dm(n!.data)}/${n!.data.slice(0, 4)}`;
  const verHistorico = async () => {
    if (historico) { setHistorico(null); return; }
    setHistorico(await api.get<{ texto: string; salva_em: string }[]>(`/notes/${n!.id}/versoes`));
  };
  const desmarcar = async () => {
    if (await confirmar({ titulo: `A sessão de ${dm(s!.inicio)} não aconteceu?`, texto: "Ela fica como desmarcada e a cobrança dela é cancelada.", confirmar: "Registrar como desmarcada", cancelar: "Cancelar" }))
      act(() => api.patch(`/appointments/${s!.id}`, { status: "cancelada", por: "psi" }), "Sessão registrada como desmarcada. A cobrança dela foi cancelada.");
  };
  return (
    <li id={s ? `evo-s${s.id}` : n ? `evo-n${n.id}` : undefined} className={`evo-item ${n?.rascunho ? "rascunho" : ""} ${!n && !liberada ? "futura" : ""}`}>
      <div className="evo-cab">
        <b>{titulo}</b>
        {s && (semPresenca ? <Chip tone="warn">Presença a registrar</Chip> : <StatusChip s={s.status} />)}
        {n?.rascunho ? <Chip tone="warn">Rascunho</Chip> : null}
      </div>
      {semPresenca && (
        <div className="row wrap evo-presenca" role="group" aria-label={`Como foi a sessão de ${dm(s!.inicio)}`}>
          <span className="small">Como foi esta sessão?</span>
          <button type="button" className="btn sm" onClick={() => act(() => api.post(`/appointments/${s!.id}/encerrar`), "Sessão registrada como realizada.")}>Realizada</button>
          <button type="button" className="btn sm" onClick={() => act(() => api.patch(`/appointments/${s!.id}`, { status: "faltou" }), "Falta registrada.")}>Faltou</button>
          <button type="button" className="btn sm ghost" onClick={desmarcar}>Desmarcada</button>
        </div>
      )}
      {n && (n.rascunho || editando || presa) ? (
        <EditorEvolucao p={p} n={n} final={!presa && !n.rascunho} lerAoAbrir={ler} onPerdido={() => onPerdido(n)} onFim={() => { setEditando(false); setLer(false); if (presa) onSolta(n.id); }} />
      ) : n ? (
        <>
          {n.texto.trim() ? <p className="evo-texto">{n.texto}</p> : <p className="small muted">Registro em arquivo.</p>}
          <ArquivosDaNota anexos={n.anexos ?? []} onTransformar={p.leitura_ia?.ligada ? () => { setLer(true); setEditando(true); } : undefined} />
          <div className="evo-pe">
            <span className="tiny muted">Finalizada em {dataHora(n.finalizada_em || n.criada_em)}{n.editada_em ? `. Editada em ${dataHora(n.editada_em)}` : ""}</span>
            <div className="row" style={{ gap: 6 }}>
              {n.editada_em && <button type="button" className="btn sm ghost" onClick={verHistorico}>{historico ? "Esconder histórico" : "Ver histórico"}</button>}
              <button type="button" className="btn sm" onClick={() => setEditando(true)}>Editar</button>
            </div>
          </div>
          {historico && (
            <ol className="evo-hist">
              {historico.map((v, i) => <li key={i}><span className="tiny muted">Versão de {dataHora(v.salva_em)}</span><p>{v.texto}</p></li>)}
            </ol>
          )}
        </>
      ) : s && s.status === "cancelada" ? (
        <span className="small faint">Sessão desmarcada.</span>
      ) : liberada ? (
        <div><button type="button" className="btn sm primary" onClick={() => act(() => api.post<{ id: number }>(`/patients/${p.id}/notes`, { rascunho: true, appointment_id: s!.id })
          .then((r) => { rascunhos.delete(r.id); }))}>Escrever evolução</button></div>
      ) : (
        <div className="row wrap" style={{ gap: 10 }}>
          <span className="small muted">A evolução abre quando a sessão começar.</span>
          {s && s.inicio.slice(0, 10) === now.slice(0, 10) && <button type="button" className="btn sm" onClick={() => act(() => api.post(`/appointments/${s.id}/iniciar`), "Sessão iniciada. A evolução já está aberta.")}>Iniciar sessão</button>}
        </div>
      )}
    </li>
  );
}

// each draft's last text typed and the last one the server has: the editor opened again (another tab of the patient and
// back) starts from what was typed, even before the patient's data on screen is fetched again. Kept with whose draft it
// is (patient, session) and the texts the server had for it (`vistos`, hashed): a note id the server hands out again
// after a delete is another note, and never opens with these words
type Memo = { pid: number; aid: number | null; txt: string; salvo: string; vistos: Set<number> };
const rascunhos = new Map<number, Memo>();
const abertos = new Set<number>();  // drafts with an editor on screen now
// the server keeps a draft trimmed: what was typed with a trailing space or line is the same text it has
const cifra = (t: string) => { const s = t.trim(); let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };

/** The words kept for a draft, only while they are still this note's: the same patient and session, and the text the
 *  screen has for it one the server had while it was written. Anything else is dropped. */
function lembrado(n: Note, pid: number): Memo | undefined {
  const m = rascunhos.get(n.id);
  if (m && m.pid === pid && m.aid === (n.appointment_id ?? null) && m.vistos.has(cifra(n.texto))) return m;
  rascunhos.delete(n.id);
  return undefined;
}

/** The patient's data fetched again: a draft of theirs no longer there (finished or deleted elsewhere) is forgotten. */
function podarRascunhos(p: Patient) {
  for (const [id, m] of rascunhos) if (m.pid === p.id && !abertos.has(id) && !p.notas.some((n) => n.id === id && n.rascunho)) rascunhos.delete(id);
}

/** Which evolution an editor opened, sent with each change (and as the query of a DELETE): the server answers 409
 *  when the id is no longer that one's, so a tab left open never writes into another record. */
function quem(n: { patient_id: number; appointment_id?: number | null; criada_em?: string | null }) {
  return { patient_id: n.patient_id, ...(n.appointment_id ? { appointment_id: n.appointment_id } : {}), ...(n.criada_em ? { criada_em: n.criada_em } : {}) };
}
const daNota = (n: Parameters<typeof quem>[0]) => new URLSearchParams(Object.entries(quem(n)).map(([k, v]) => [k, String(v)])).toString();

/** A draft's text when the screen or the browser tab is going away: the request goes even if the page closes. It
 *  resolves to the server's answer (the record created, for a POST), or null when the text did not get there. */
function enviarAoSair(metodo: "PATCH" | "POST", caminho: string, corpo: unknown): Promise<{ id?: number; criada_em?: string } | null> {
  try {
    return fetch(`/api${caminho}`, { method: metodo, headers: { "Content-Type": "application/json" }, body: JSON.stringify(corpo), keepalive: true })
      .then((r) => (r.ok ? r.json().catch(() => ({})) : null), () => null);
  } catch { return Promise.resolve(null); }
}

/** Writing an evolution: a draft is saved as it is typed, and at once when the screen or the tab is left, so the last
 *  words are never lost; a finished one is saved only when asked, keeping the old text. Without `n`: a loose record,
 *  created on the server with the first words (`onCriado`). `onSujo`: a finished one with a change not saved yet. */
function EditorEvolucao({ p, n, final, onFim, onSujo, onCriado, onPerdido, lerAoAbrir }: { p: Patient; n?: Note; final: boolean; onFim: () => void; onSujo?: (sujo: boolean) => void; onCriado?: (id: number) => void; onPerdido?: () => void; lerAoAbrir?: boolean }) {
  const act = useAction();
  const confirmar = useConfirmar();
  const [memo] = useState(() => (n && !final ? lembrado(n, p.id) : undefined));
  const [txt, setTxt] = useState(memo?.txt ?? n?.texto ?? "");
  const [salvo, setSalvo] = useState<"" | "salvando" | "salvo" | "erro" | "perdido">("");
  const id = useRef<number | null>(n?.id ?? null);
  const criada = useRef<string | null>(n?.criada_em ?? null);  // with the patient and the session: the note this editor opened
  const aberta = () => ({ patient_id: p.id, appointment_id: n?.appointment_id, criada_em: criada.current });
  const eu = () => quem(aberta());
  const noServidor = useRef(memo?.salvo ?? n?.texto ?? "");
  const vistos = useRef(new Set([...(memo?.vistos ?? []), cifra(n?.texto ?? "")]));
  const atual = useRef(txt);
  const voando = useRef<Promise<void> | null>(null);
  const fim = useRef(false);  // finished or thrown away: nothing more goes as a draft
  const perdida = useRef(false);  // discarded or finished in another tab: the words stay here, saved only as a new one
  const perder = () => {
    fim.current = perdida.current = true;
    if (id.current !== null) rascunhos.delete(id.current);
    setSalvo("perdido");
    onPerdido?.();  // the screen keeps this editor open even when the note leaves the list
  };
  const gone = (e: unknown) => e instanceof ApiError && (e.status === 404 || e.status === 409);
  const [arquivos, setArquivos] = useState(n?.anexos?.length ?? 0);  // the record's files: with one, an empty text is a record
  const lembrar = (t: string, s: string) => {
    if (id.current === null) return;
    vistos.current.add(cifra(s));
    rascunhos.set(id.current, { pid: p.id, aid: n?.appointment_id ?? null, txt: t, salvo: s, vistos: vistos.current });
  };
  const guardar = (t: string) => lembrar(t, noServidor.current);
  // the text the screen has for this note, fetched again meanwhile, is one more the server had
  useEffect(() => { if (n && !final) vistos.current.add(cifra(n.texto)); }, [n?.texto, final]);  // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (final) return;
    const meu = id.current;
    if (meu !== null) abertos.add(meu);
    return () => { if (meu !== null) abertos.delete(meu); if (id.current !== null) abertos.delete(id.current); };
  }, [final]);
  // one request at a time, the latest text last; a loose record is created by the first one
  const enviar = useCallback((t: string): Promise<void> => {
    if (voando.current) return voando.current.then(() => enviar(atual.current));
    if (final || fim.current) return Promise.resolve();
    if (t === noServidor.current || (id.current === null && !t.trim())) { setSalvo((e) => (e === "salvando" ? (t.trim() ? "salvo" : "") : e)); return Promise.resolve(); }
    voando.current = (async () => {
      try {
        if (id.current === null) {
          const r = await api.post<{ id: number; criada_em: string }>(`/patients/${p.id}/notes`, { texto: t, rascunho: true, avulsa: true });
          id.current = r.id;
          criada.current = r.criada_em;
          if (!fim.current) abertos.add(r.id);
          onCriado?.(r.id);
          changed();
        } else await api.patch(`/notes/${id.current}`, { texto: t, rascunho: true, ...eu() });
        noServidor.current = t;
        guardar(atual.current);
        setSalvo(atual.current === t ? "salvo" : "salvando");
      } catch (e) {
        // thrown away or finished in another tab: nothing more goes, and the words stay on screen
        if (gone(e)) perder();
        else setSalvo("erro");
      }
    })().finally(() => { voando.current = null; });
    return voando.current;
  }, [final, p.id]);  // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    atual.current = txt;
    onSujo?.(final && txt.trim() !== (n?.texto ?? "").trim());
    if (final || fim.current) return;
    guardar(txt);
    if (txt === noServidor.current) return;
    setSalvo("salvando");
    const t = window.setTimeout(() => void enviar(txt), 800);
    return () => window.clearTimeout(t);
  }, [txt, final, enviar]);  // eslint-disable-line react-hooks/exhaustive-deps
  /** The record the files go to: a loose record not on the server yet is created now, as a draft. */
  const garantirNota = async (): Promise<number | null> => {
    if (voando.current) await voando.current;
    if (id.current !== null) return id.current;
    const r = await api.post<{ id: number; criada_em: string }>(`/patients/${p.id}/notes`, { texto: atual.current, rascunho: true, avulsa: true });
    id.current = r.id;
    criada.current = r.criada_em;
    noServidor.current = atual.current.trim();
    if (!fim.current) abertos.add(r.id);
    onCriado?.(r.id);
    changed();
    return r.id;
  };
  // leaving the screen (another tab of the patient, another page) or the browser tab: what is pending goes now
  useEffect(() => {
    if (final) return;
    const sair = () => {
      const t = atual.current;
      if (fim.current || t === noServidor.current) return;
      // saved only once the server answers: a text that did not get there goes again when the editor opens
      const salvou = (r: { id?: number; criada_em?: string } | null) => {
        if (!r) return;
        if (id.current === null && r.id) { id.current = r.id; criada.current = r.criada_em ?? null; onCriado?.(r.id); changed(); }
        noServidor.current = t;
        if (id.current !== null && (rascunhos.get(id.current)?.txt ?? t) === t) lembrar(t, t);
      };
      if (voando.current) void voando.current.then(() => (id.current !== null ? enviarAoSair("PATCH", `/notes/${id.current}`, { texto: t, rascunho: true, ...eu() }).then(salvou) : undefined));
      else if (id.current !== null) void enviarAoSair("PATCH", `/notes/${id.current}`, { texto: t, rascunho: true, ...eu() }).then(salvou);
      else if (t.trim()) {
        const antes = noServidor.current;
        noServidor.current = t;  // meanwhile the autosave does not create a second record
        void enviarAoSair("POST", `/patients/${p.id}/notes`, { texto: t, rascunho: true, avulsa: true }).then((r) => { if (!r && noServidor.current === t) noServidor.current = antes; salvou(r); });
      }
    };
    const escondida = () => { if (document.visibilityState === "hidden") sair(); };
    document.addEventListener("visibilitychange", escondida);
    window.addEventListener("pagehide", sair);
    return () => { document.removeEventListener("visibilitychange", escondida); window.removeEventListener("pagehide", sair); sair(); };
  }, [final, p.id]);  // eslint-disable-line react-hooks/exhaustive-deps
  // a finished evolution being changed, or words that no longer have a draft to go to: leaving the screen asks first
  useAvisoAoSair((final && txt.trim() !== (n?.texto ?? "").trim()) || (salvo === "perdido" && !!txt.trim()), true);
  const add = (m: string) => setTxt((t) => (t && !t.endsWith("\n") ? t + "\n" : t) + m);
  const [citar, setCitar] = useState(false);
  // quoting a record makes plain, in the evolution, what the patient wrote that entered the prontuário
  const cita = (r: Registro) => { add(`Registro do paciente (${minus(r.nome)}, ${dm(r.criado_em)}):\n${r.campos.map((c) => `${c.rotulo} ${c.valor}`).join("\n")}\n`); setCitar(false); };
  const descartar = async () => {
    if ((txt.trim() || arquivos > 0) && !(await confirmar({ titulo: "Descartar o rascunho?", texto: arquivos > 0 ? "O texto e os arquivos deste registro saem do prontuário. Não dá para desfazer." : "O texto desta evolução sai do prontuário. Não dá para desfazer.", confirmar: "Descartar", cancelar: "Continuar escrevendo", perigo: true }))) return;
    fim.current = true;
    if (voando.current) await voando.current;
    if (id.current === null || perdida.current) { onFim(); return; }
    // already gone (another tab threw it away): the same as discarding it here
    if (await act(() => api.del(`/notes/${id.current}?${daNota(aberta())}`).catch((e) => { if (gone(e)) return { ok: true }; throw e; }), "Rascunho descartado.") === null) { fim.current = false; return; }
    rascunhos.delete(id.current);
    onFim();
  };
  // a finished one being changed: its Cancelar asks before the change goes, as the window's X does
  const cancelarEdicao = async () => {
    if (txt.trim() !== (n?.texto ?? "").trim() && !(await confirmar({ titulo: "Descartar o que foi escrito?", texto: "A mudança nesta evolução ainda não foi salva.",
      confirmar: "Descartar", cancelar: "Continuar escrevendo", perigo: true }))) return;
    onFim();
  };
  const finalizar = async () => {
    fim.current = true;
    if (voando.current) await voando.current;
    // a lost draft is saved as a new evolution (a session that has a finished one already says so)
    const nova = id.current === null || perdida.current;
    const r = nova
      ? await act(() => api.post(`/patients/${p.id}/notes`, n?.appointment_id ? { texto: txt, appointment_id: n.appointment_id } : { texto: txt, avulsa: true }),
        n?.appointment_id ? "Evolução salva no prontuário." : "Registro avulso salvo no prontuário.")
      : await act(() => api.patch(`/notes/${id.current}`, { texto: txt, finalizar: true, rascunho: true, ...eu() }).catch((e) => { if (gone(e)) perder(); throw e; }), "Evolução finalizada no prontuário.");
    if (r === null) { fim.current = perdida.current; return; }
    if (id.current !== null) rascunhos.delete(id.current);
    noServidor.current = txt;
    onFim();
  };
  return (
    <div className="col" style={{ gap: 8 }}>
      <div className="templates">
        {/* the personal notes are kept apart in the room and never go into an evolution */}
        {p.config.notas.filter((m) => !/^\s*notas pessoais/i.test(m)).map((m) => <button key={m} type="button" onClick={() => add(m)}>{m.replace(": ", "")}</button>)}
        {p.registros.length > 0 && <button type="button" aria-expanded={citar} onClick={() => setCitar((x) => !x)}>Citar registro</button>}
      </div>
      {citar && (
        <ul className="citar-lista" role="list" aria-label="Registros para citar">
          {p.registros.slice(0, 8).map((r) => (
            <li key={r.id}>
              <button type="button" onClick={() => cita(r)}>
                <b>{r.nome}</b> <span className="muted">{dm(r.criado_em)}</span>
                <span className="tiny muted citar-trecho">{r.campos.map((c) => c.valor).join(" · ")}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <textarea className="input" rows={7} value={txt} onChange={(e) => setTxt(e.target.value)} autoFocus aria-label={n ? "Evolução" : "Registro avulso"} placeholder={n ? "Como foi a sessão, o que foi trabalhado, o combinado para a próxima." : "Uma ligação, um contato com a família, um encaminhamento."} />
      {!perdida.current && (
        <AnexosNota inicial={n?.anexos ?? []} garantirNota={garantirNota} ia={p.leitura_ia} texto={txt} aoTexto={setTxt} final={final}
          lerAoAbrir={lerAoAbrir} onMudou={(xs) => { setArquivos(xs.length); changed(); }} />
      )}
      <div className="row wrap" style={{ gap: 8, justifyContent: "space-between" }}>
        <span className={`tiny ${salvo === "erro" || salvo === "perdido" ? "msg-falhou" : "muted"}`} role="status">{final ? "A versão de agora fica guardada no histórico."
          : salvo === "salvando" ? "Salvando o rascunho" : salvo === "salvo" ? "Rascunho salvo" : salvo === "erro" ? "O rascunho não foi salvo agora: confira a conexão. O texto continua aqui."
          : salvo === "perdido" ? "Este rascunho foi descartado ou finalizado em outra aba ou aparelho. O texto continua aqui: finalize para guardá-lo como uma evolução nova, ou copie o que quiser."
          : n ? "O rascunho é salvo enquanto você escreve." : "Entra no prontuário quando você começar a escrever ou anexar um arquivo."}</span>
        <div className="row" style={{ gap: 6 }}>
          {final ? <>
            <button type="button" className="btn sm" onClick={cancelarEdicao}>Cancelar</button>
            <button type="button" className="btn sm primary" disabled={(!txt.trim() && !arquivos) || txt.trim() === n?.texto} onClick={async () => { if (await act(() => api.patch(`/notes/${n!.id}`, { texto: txt, ...quem(n!) }), "Evolução atualizada. A versão anterior ficou no histórico.") !== null) onFim(); }}>Salvar alterações</button>
          </> : <>
            <button type="button" className="btn sm ghost" onClick={descartar}>Descartar</button>
            <button type="button" className="btn sm primary" disabled={!txt.trim() && !arquivos} onClick={finalizar}>{n ? "Finalizar evolução" : "Salvar no prontuário"}</button>
          </>}
        </div>
      </div>
    </div>
  );
}

const SECOES_PRONTUARIO = "1. Identificação\n\n\n2. Demanda e objetivos\n\n\n3. Evolução\n\n\n4. Encaminhamentos e encerramento\n\n\n5. Documentos emitidos\n";

/** The record as a document on the letterhead: put together from the evolutions, or written from scratch. */
function GerarProntuario({ p, onClose }: { p: Patient; onClose: () => void }) {
  const act = useAction();
  const [modo, setModo] = useState<null | "montar" | "zero">(null);
  const [txt, setTxt] = useState("");
  const [visivel, setVisivel] = useState(false);
  const [carregando, setCarregando] = useState(false);
  const montar = async () => {
    setCarregando(true);
    try { setTxt((await api.get<{ texto: string }>(`/patients/${p.id}/prontuario/montar`)).texto); setModo("montar"); } finally { setCarregando(false); }
  };
  const salvar = async () => {
    const r = await act(() => api.post<{ id: number }>(`/patients/${p.id}/documentos`, { tipo: "prontuario", titulo: "Prontuário psicológico", texto: txt, visivel }), "Prontuário gerado. Ele fica guardado em Documentos.");
    if (r) { onClose(); navigate(`/documento/${r.id}`); }
  };
  return (
    <Drawer centro title="Gerar prontuário" sub={first(p.nome) + ", no papel timbrado da clínica"} onClose={onClose}
      footer={modo ? <>
        <button type="button" className="btn" onClick={() => setModo(null)}>Voltar</button>
        <button type="button" className="btn primary" disabled={!txt.trim()} onClick={salvar}>Salvar e abrir</button>
      </> : <button type="button" className="btn" onClick={onClose}>Cancelar</button>}>
      {!modo ? (
        <div className="gerar-op">
          <button type="button" className="gerar-card" onClick={montar} disabled={carregando}>
            <b>Montar a partir das evoluções</b>
            <span>O Navid junta a identificação, a demanda e os objetivos, todas as evoluções finalizadas, o encerramento e os documentos. Você edita em cima.</span>
          </button>
          <button type="button" className="gerar-card" onClick={() => { setTxt(SECOES_PRONTUARIO); setModo("zero"); }}>
            <b>Escrever do zero</b>
            <span>As seções que o CFP pede, em branco, para você escrever do seu jeito.</span>
          </button>
          <div className="gerar-card desligado" aria-disabled="true">
            <b>Resumo com IA</b>
            <span>Em breve: os pontos principais das evoluções, para você revisar.</span>
          </div>
        </div>
      ) : (
        <div className="form">
          <textarea className="input" rows={18} value={txt} onChange={(e) => setTxt(e.target.value)} aria-label="Texto do prontuário" style={{ fontSize: 14, lineHeight: 1.6 }} />
          <label className="row small" style={{ gap: 8 }}><input type="checkbox" checked={visivel} onChange={(e) => setVisivel(e.target.checked)} />Este documento aparece no app de {first(p.nome)}</label>
          <span className="tiny muted">As evoluções continuam como estão: o documento é uma cópia do momento, guardada em Documentos com a data de hoje.</span>
        </div>
      )}
    </Drawer>
  );
}

function Financeiro({ p }: { p: Patient }) {
  const [pacote, setPacote] = useState(false);
  const [reembolso, setReembolso] = useState(false);
  const pago = p.cobrancas.filter((c) => c.status === "pago").reduce((a, c) => a + c.valor - (c.glosa ?? 0), 0);
  const sessao = new Map(p.sessoes.map((s) => [s.id, s.status]));
  // the same words as the finance screens (financeiro._nota_sessao): "em cima da hora" only when the cancellation kept the charge
  const nota = (c: Charge) => c.credito ? "crédito para a próxima sessão" : sessao.get(c.appointment_id ?? 0) === "faltou" ? "falta"
    : sessao.get(c.appointment_id ?? 0) === "cancelada" && c.mantida ? "desmarcada em cima da hora" : "";
  const abertas = p.cobrancas.filter((c) => (c.status === "pendente" || c.status === "atrasado") && !c.convenio_id);
  const convenio = p.tipo === "convenio";
  return (
    <section className="card fin-secao">
      <div className="fin-secao-h">
        <div className="col" style={{ gap: 2 }}><h2 className="h3">Cobranças</h2><span className="small muted">{money(pago)} recebidos desde o início</span></div>
        <div className="row wrap" style={{ gap: 8 }}>
          {abertas.length > 1 && <button type="button" className="btn sm" onClick={() => setPacote(true)}>Registrar pacote</button>}
          {!convenio && <button type="button" className="btn sm" onClick={() => setReembolso(true)}>Relatório para reembolso</button>}
        </div>
      </div>
      {convenio && <p className="small muted" style={{ margin: 0 }}>Atendimento pelo convênio {p.convenio || "ainda não escolhido"}{p.carteirinha ? `, carteirinha ${p.carteirinha}` : ""}. O convênio paga as sessões; o faturamento fica em Financeiro, Cobrança.</p>}
      {p.cobrancas.length === 0 ? <p className="small muted">Nenhuma cobrança ainda. Cada sessão marcada vira uma, com o Pix junto.</p> : (
        <table className="t fin-t fin-t-pac">
          <thead><tr><th>Referente a</th><th>Vencimento</th><th className="r">Valor</th><th>Situação</th><th><span className="sr-only">Ações</span></th></tr></thead>
          <tbody>
            {p.cobrancas.map((c) => (
              <tr key={c.id}>
                <td data-rotulo="">{c.descricao}{nota(c) && c.status !== "cancelada" && <span className="fin-nota">{nota(c)}</span>}
                  {c.convenio_id && <span className="tiny muted fin-sub-linha">pelo convênio{c.guia ? `, guia ${c.guia}` : ""}</span>}</td>
                <td className="num" data-rotulo="Vencimento">{dmy(c.vencimento)}</td>
                <td className="r num" data-rotulo="Valor">{reais(c.valor)}{c.glosa ? <span className="tiny muted fin-sub-linha">glosa {reais(c.glosa)}</span> : null}</td>
                {/* the patient said they paid: that is where it stands (not late) until the payment is confirmed */}
                <td data-rotulo="Situação">{c.informado_em && c.status !== "pago" && c.status !== "cancelada" && !c.convenio_id
                  ? <Chip tone="brand">Avisou que pagou em {dm(c.informado_em)}</Chip> : <Chip tone={CHARGE[c.status][1]}>{CHARGE[c.status][0]}</Chip>}
                  {c.status === "pago" && c.pago_em && <span className="tiny muted"> {dm(c.pago_em)}{c.forma ? `, ${nomeForma(c.forma)}` : ""}</span>}
                  {c.status === "pago" && c.pago_via === "asaas" && <> <Chip tone="brand">Pix automático</Chip></>}
                  {c.cobrado_em && c.status !== "pago" && c.status !== "cancelada" && <span className="tiny muted"> cobrado {dm(c.cobrado_em)}</span>}</td>
                <td className="r" data-rotulo=""><AcoesCobranca c={{ ...c, nome: p.nome, sem_convenio: !!c.convenio_id && !!nota(c) && !c.credito }} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {pacote && <RegistrarPacote p={p} onClose={() => setPacote(false)} />}
      {reembolso && <EscolherReembolso pid={p.id} onClose={() => setReembolso(false)} />}
    </section>
  );
}

/** The emergency contact as name, bond and phone. An older record has it in one line ("Mãe, Sônia, (11) 98422-1077"):
 *  the phone at the end is split off, and a first word that names a bond ("Mãe", "Esposa") goes to Vínculo. */
function emergencia(p: Patient) {
  if (p.emergencia_nome || p.emergencia_telefone) return { emergencia_nome: p.emergencia_nome ?? "", emergencia_vinculo: vinculoAtual(p.emergencia_vinculo), emergencia_telefone: p.emergencia_telefone ?? "" };
  const linha = p.contato_emergencia || "";
  const m = linha.match(/^(.*?)[,\s-]*((?:\+?55\s?)?\(?\d{2}\)?\s?9?\d{4}[-\s]?\d{4})\s*$/);
  const resto = (m ? m[1] : linha).trim();
  const [termo, ...nome] = resto.split(/\s*,\s*/);
  const vinculo = nome.length ? vinculoDe(termo) : "";
  return { emergencia_nome: vinculo ? nome.join(", ") : resto, emergencia_vinculo: vinculo, emergencia_telefone: m ? m[2].trim() : "" };
}

/** The Cadastro tab's fields as the patient's record has them. */
function cadastroDe(p: Patient) {
  return { nome: p.nome, nome_social: p.nome_social ?? "", telefone: telefoneParaCampo(p.telefone), email: p.email ?? "", nascimento: p.nascimento ?? "", demanda: p.demanda, frequencia: p.frequencia, valor: String(p.valor), escala: p.escala, abordagem: p.abordagem,
    cpf: p.cpf ?? "", responsavel_nome: p.responsavel_nome ?? "", responsavel_cpf: digitos(p.responsavel_cpf ?? ""),
    cep: p.cep ?? "", rua: p.rua ?? "", numero: p.numero ?? "", complemento: p.complemento ?? "", bairro: p.bairro ?? "", cidade: p.cidade ?? "", uf: p.uf ?? "", pais: p.pais || "Brasil",
    genero: p.genero ?? "", estado_civil: p.estado_civil ?? "", religiao: p.religiao ?? "", religiao_outra: p.religiao_outra ?? "", profissao: p.profissao ?? "", escolaridade: p.escolaridade ?? "",
    contato_preferido: p.contato_preferido ?? "whatsapp", dia_pagamento: p.dia_pagamento ?? "", forma_pagamento: (p.forma_pagamento ?? "") as FormaPagamento, modalidade: (p.modalidade ?? "") as Modalidade, disponibilidade: (p.disponibilidade ?? {}) as Disponibilidade, tipo: p.tipo ?? "particular", convenio: p.convenio ?? "",
    convenio_id: p.convenio_id ?? null, carteirinha: p.carteirinha ?? "",
    ...emergencia(p) };
}

function Cadastro({ p, onZap, clin = true, editar = true, onExcluir }: { p: Patient; onZap: () => void; clin?: boolean; editar?: boolean; onExcluir?: () => void }) {
  const act = useAction();
  const { ov } = useApp();
  const acesso = useAcesso();
  const [f, setF] = useState(() => cadastroDe(p));
  // what the record has, to tell what changed: after saving, the record as the server keeps it
  const [base, setBase] = useState(() => JSON.stringify(cadastroDe(p)));
  const sujo = editar && JSON.stringify(f) !== base;
  useAvisoAoSair(sujo, true);
  const setC = <K extends keyof Contato>(k: K, v: Contato[K]) => setF((x) => ({ ...x, [k]: v }));
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  const an = p.questionario_inicial?.respostas ?? [];
  const falta = pendencias(f);
  const hoje = ov?.agora.slice(0, 10) ?? hojeLocal();
  const erroNasc = nascimentoErro(f.nascimento, hoje), erroValor = valorErro(f.valor);
  const salvar = async () => {
    const r = await act(() => api.patch<Patient>(`/patients/${p.id}`, { ...f, nascimento: f.nascimento || null }), "Cadastro salvo.");
    if (r) { const novo = cadastroDe(r); setF(novo); setBase(JSON.stringify(novo)); }
  };
  return (
    <div className="grid g-wide" style={{ alignItems: "start" }}>
      <section className="card">
        <div className="card-h"><h2 className="h3">Dados do paciente</h2></div>
        <div className="form">
          {/* read-only for whoever doesn't edit the cadastro; the WhatsApp button between the two parts still works */}
          <fieldset className="cad-campos" disabled={!editar}>
            <div className="two">
              <Field label="Nome completo"><input className="input" value={f.nome} onChange={set("nome")} /></Field>
              <Field label="Nome social (se houver)" hint="Os documentos usam este nome."><input className="input" value={f.nome_social} onChange={set("nome_social")} /></Field>
            </div>
            <div className="tres">
              <Pessoa f={f} set={setC} />
              <Field label="Nascimento" hint={erroNasc || undefined}>
                <input className={`input ${erroNasc ? "erro" : ""}`} type="date" min="1900-01-01" max={hoje} value={f.nascimento} onChange={set("nascimento")} /></Field>
            </div>
            <Formacao f={f} set={setC} />
            <div className="tres">
              <Celular label="Celular (WhatsApp)" hint={DICA_CELULAR} value={f.telefone} onChange={(v) => setF((x) => ({ ...x, telefone: v }))} />
              <Field label="E-mail" hint={emailOk(f.email) ? undefined : "Confira o e-mail: algo como nome@gmail.com."}><input className={`input ${emailOk(f.email) ? "" : "erro"}`} type="email" value={f.email} onChange={set("email")} /></Field>
              <Cpf value={f.cpf} onChange={(v) => setF((x) => ({ ...x, cpf: v }))} />
            </div>
          </fieldset>
          <div><button type="button" className="btn sm" onClick={onZap}><Icone nome="contato-whatsapp" size={15} />Enviar mensagem no WhatsApp</button></div>
          <fieldset className="cad-campos" disabled={!editar}>
            <LembretesPaciente p={p} editar={editar} />
            <PreferenciaContato f={f} set={setC} />
            <Endereco f={f} set={setC} />
            {/* one person in the record: the guardian of a minor in the contract and the documents, and who pays on the receipt and the invoice */}
            <div className="two">
              <Field label="Responsável (menor de idade) ou quem paga" hint="Num menor de idade, aparece como responsável legal no contrato e nos documentos. Também sai no recibo e na nota.">
                <input className="input" value={f.responsavel_nome} onChange={set("responsavel_nome")} /></Field>
              <Cpf label="CPF do responsável" value={f.responsavel_cpf} onChange={(v) => setF((x) => ({ ...x, responsavel_cpf: v }))} />
            </div>
            {clin && <Field label="Demanda"><textarea className="input" rows={2} value={f.demanda} onChange={set("demanda")} /></Field>}
            <Emergencia f={f} set={setC} />
            <TipoPaciente f={f} set={setC} />
            <ModalidadeCampo value={f.modalidade} onChange={(v) => setF((x) => ({ ...x, modalidade: v }))} />
            <DisponibilidadeCampo value={f.disponibilidade} dias={ov?.perfil.horarios?.dias} onChange={(v) => setF((x) => ({ ...x, disponibilidade: v }))} />
            <Pagamento f={f} set={setC}
              frequencia={<Field label="Frequência"><select className="input" value={f.frequencia} onChange={set("frequencia")}>{FREQUENCIAS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>}
              valor={<Field label="Valor por sessão (R$)" hint={erroValor || undefined}><input className={`input ${erroValor ? "erro" : ""}`} inputMode="decimal" value={f.valor} onChange={set("valor")} /></Field>} />
            {clin && <Field label="Questionário"><select className="input" value={f.escala} onChange={set("escala")}><option value="PHQ-9">PHQ-9 (depressão)</option><option value="GAD-7">GAD-7 (ansiedade)</option></select></Field>}
          </fieldset>
          {editar ? (
            // while something is not saved, the button stays in sight at the bottom of the screen
            <div className={`row wrap cad-salvar ${sujo ? "sujo" : ""}`} style={{ gap: 10 }}>
              <button type="button" className="btn primary" disabled={!sujo || !!falta} onClick={salvar}>Salvar cadastro</button>
              <span className="small muted" role="status">{falta && sujo ? falta : sujo ? "Alterações não salvas" : "Tudo salvo."}</span>
            </div>
          ) : <p className="small muted">{p.status === "arquivado" ? "Cadastro arquivado: só para consulta." : "Pelo seu acesso, o cadastro é só para consulta."}</p>}
        </div>
      </section>
      <section className="card col" style={{ gap: 14 }}>
        {clin && <div>
          <h2 className="h3" style={{ marginBottom: 8 }}>Anamnese</h2>
          {/* the questionário inicial's answers, with each question as the patient read it */}
          {an.length === 0 ? <p className="small muted">{p.questionario_inicial?.ativo
            ? "Ainda não respondida. O paciente responde o questionário inicial no app."
            : <>O questionário inicial está desligado.{abreConfig(acesso, "questionario") && <> <a href="/configuracoes?aba=questionario" onClick={onLink("/configuracoes?aba=questionario")}>Configurações</a></>}</>}</p> : (
            <dl className="mini-facts" style={{ gridTemplateColumns: "1fr" }}>
              {an.map((r) => <div key={r.chave}><dt>{r.rotulo}</dt><dd style={{ fontWeight: 400, fontSize: 14 }}>{r.valor || <span className="muted">Sem resposta</span>}</dd></div>)}
            </dl>
          )}
        </div>}
        <ContratoCard p={p} />
        {p.status === "alta" && (
          <div className="crisis">
            <b>Alta em {p.alta_em ? `${dm(p.alta_em)}/${p.alta_em.slice(0, 4)}` : ""}</b>
            {p.alta_mensagem && <span className="small" style={{ whiteSpace: "pre-wrap" }}>{p.alta_mensagem}</span>}
            <span className="small muted">{p.alta_followup_em ? `A mensagem de acompanhamento sai em ${dm(p.alta_followup_em)}/${p.alta_followup_em.slice(0, 4)}.` : "Sem mensagem de acompanhamento."}</span>
            {clin && <div><button type="button" className="btn sm" onClick={() => act(() => api.patch(`/patients/${p.id}`, { status: "ativo" }), "Paciente de volta ao atendimento.")}>Retomar atendimento</button></div>}
          </div>
        )}
        <p className="tiny muted">Registro aberto em {parse(p.desde).toLocaleDateString("pt-BR")}.</p>
        {onExcluir && (
          <div className="zona-cuidado">
            <h3>Zona de cuidado</h3>
            <p className="small muted">Sem nenhum atendimento, o cadastro é apagado. Com registros, {first(p.nome)} vai para os arquivados e o prontuário fica guardado pelo prazo do CFP.</p>
            <div><button type="button" className="btn danger" onClick={onExcluir}>Excluir paciente</button></div>
          </div>
        )}
      </section>
    </div>
  );
}

/** The patient's app, with its link always at hand: the invite still waiting (sent again as it is), and after the
 *  sign-up the address where the patient logs in. A new invite is made only as it goes (on WhatsApp or copied): the
 *  patient never shows as invited when nothing was sent. */
function AccessDrawer({ p, now, onClose }: { p: Patient; now: string; onClose: () => void }) {
  const act = useAction();
  const { ov } = useApp();
  const acesso = useAcesso();
  const { data: l, reload } = useData<LinkAcesso>(`/patients/${p.id}/convite`);
  const [novo, setNovo] = useState<"" | "perguntar" | "trocar">("");
  const [remover, setRemover] = useState(false);
  const a = p.acesso;
  const nome = first(p.nome);
  const link = l?.caminho ? enderecoPublico(l.slug, ov?.perfil.dominio, l.caminho) : "";
  // the consultório's own invite text (Configurações, Textos das mensagens), with the link in place of {link}
  const comLink = (m: string, lk: string) => (m.includes("{link}") ? m.replace("{link}", lk) : `${m} ${lk}`.trim());
  const msg = (lk: string) => (l ? comLink(l.mensagem, lk) : "");
  // a new invite, and its text: without an invite before ("sem"), the text only comes once the link exists
  const gerar = async (): Promise<{ link: string; texto: string }> => {
    const r = await api.post<{ caminho: string; slug: string }>(`/patients/${p.id}/convite`);
    const lk = enderecoPublico(r.slug, ov?.perfil.dominio, r.caminho);
    const agora = await api.get<LinkAcesso>(`/patients/${p.id}/convite`).catch(() => l);
    setNovo("");
    reload();
    changed();
    return { link: lk, texto: agora?.mensagem ? comLink(agora.mensagem, lk) : lk };
  };
  // what waits after the account, said before the patient creates it
  const depois = [p.questionario_inicial?.ativo && p.questionario_inicial.perguntas.length > 0 ? "responde o questionário inicial" : "",
    p.contrato_pendente ? "lê e aceita o contrato" : ""].filter(Boolean);
  const estado = l?.estado ?? a.estado;
  return (
    <Drawer title={`App de ${p.nome}`} sub="O paciente entra com e-mail e senha e vê só a própria clínica: sessões, sala de espera, tarefas, questionários e Pix." onClose={onClose}>
      {!l ? <Loading /> : estado === "ativo" ? (
        <>
          <div className="crisis">
            <b>Conta criada</b>
            <span>Entra com o e-mail {l.email ?? a.email}</span>
            <span className="small muted">Desde {a.criado_em ? dm(a.criado_em) : ""}{a.ultimo_acesso ? `, último acesso ${ago(a.ultimo_acesso, now)}` : ""}.</span>
          </div>
          <LinkDeAcesso titulo="Link para entrar" link={link} msg={msg} telefone={p.telefone}
            dica={`Abre a sua clínica já no formulário de entrar. Mande para ${nome} se o endereço se perdeu.`} />
          <p className="small muted">Se {nome} esqueceu a senha, é só tocar em "Esqueci a senha" na tela de entrar: chega um código no e-mail {l.email ?? a.email}.</p>
          {!remover ? <div><button type="button" className="btn danger" onClick={() => setRemover(true)}>Remover acesso</button></div> : (
            <div className="confirm"><span className="small">Remover o acesso de {p.nome} ao app? A conta é apagada; o prontuário e as sessões ficam. Para voltar, {nome} precisa de um convite novo.</span>
              <div className="row"><button type="button" className="btn sm danger" onClick={async () => { if (await act(() => api.del(`/patients/${p.id}/acesso`), "Acesso removido.")) onClose(); }}>Remover acesso</button>
                <button type="button" className="btn sm ghost" onClick={() => setRemover(false)}>Manter</button></div></div>
          )}
        </>
      ) : estado === "convidado" && link && novo !== "trocar" ? (
        <>
          <div className="crisis">
            <b>Convite enviado, ainda não usado</b>
            <span className="small muted">Vale até {l.expira_em ? `${dm(l.expira_em)} às ${hm(l.expira_em)}` : ""} e funciona uma vez.</span>
          </div>
          <LinkDeAcesso titulo="Link do convite" link={link} msg={msg} telefone={p.telefone}
            dica={`É o mesmo link enviado antes. Se ${nome} perdeu a mensagem, mande de novo.`} />
          {depois.length > 0 && <p className="small muted">Depois de criar a conta, {nome} {depois.join(" e ")}.</p>}
          {novo !== "perguntar" ? <div><button type="button" className="btn" onClick={() => setNovo("perguntar")}>Mandar um link novo</button></div> : (
            <div className="confirm"><span className="small">Mandar um link novo? O link atual para de funcionar quando o novo for enviado.</span>
              <div className="row"><button type="button" className="btn sm primary" onClick={() => setNovo("trocar")}>Mandar um link novo</button>
                <button type="button" className="btn sm ghost" onClick={() => setNovo("")}>Cancelar</button></div></div>
          )}
        </>
      ) : (
        <>
          {estado === "vencido" && <p className="note small">O convite venceu em {l.expira_em ? dm(l.expira_em) : ""} sem ser usado. Mande um link novo para {nome}.</p>}
          {estado === "sem" && <p className="small muted">Mande o convite para {nome}. Ao abrir, {nome} vê a sua clínica (nome, foto, cores e a sua mensagem de boas-vindas) e cria a conta.{depois.length > 0 ? ` Depois, ${depois.join(" e ")}.` : ""}</p>}
          <LinkDeAcesso titulo={estado === "sem" ? "Link do convite" : "Link novo"} link="" msg={msg} telefone={p.telefone} gerar={gerar}
            dica={`O link é criado quando você envia ou copia${estado === "convidado" ? ", e o anterior para de funcionar" : ""}. Vale por 7 dias e funciona uma vez.`} />
          {novo === "trocar" && <div><button type="button" className="btn sm ghost" onClick={() => setNovo("")}>Manter o link atual</button></div>}
        </>
      )}
      <p className="tiny muted">{estado !== "ativo" && abreConfig(acesso, "mensagens") && <>O texto do convite muda em <a href="/configuracoes?aba=mensagens" onClick={onLink("/configuracoes?aba=mensagens")}>Configurações, Textos das mensagens</a>. </>}O link usa {ov?.perfil.dominio ? "o endereço da sua clínica" : `o endereço aberto agora (${location.host})`}.</p>
    </Drawer>
  );
}

/** One link to send: the address itself, "Copiar link" and the conversation on WhatsApp with the message ready.
 *  `gerar`: the link does not exist yet and is made by the click on either one, with the message that goes with it. */
function LinkDeAcesso({ titulo, link, msg, telefone, dica, gerar }: { titulo: string; link: string; msg: (link: string) => string; telefone: string; dica: string; gerar?: () => Promise<{ link: string; texto: string }> }) {
  const toast = useToast();
  const [copiado, setCopiado] = useState(false);
  const [indo, setIndo] = useState(false);
  const caixa = useRef<HTMLDivElement>(null);
  const selecionar = () => { const el = caixa.current; if (el) { const r = document.createRange(); r.selectNodeContents(el); getSelection()?.removeAllRanges(); getSelection()?.addRange(r); } };
  const pedir = (): Promise<{ link: string; texto: string }> => {
    if (!gerar) return Promise.resolve({ link, texto: msg(link) });
    setIndo(true);
    const r = gerar();
    r.catch(() => {}).finally(() => setIndo(false));
    return r;
  };
  const copiar = async () => {
    const pronto = pedir().then((g) => g.link);
    try { await copiarDepois(pronto); setCopiado(true); window.setTimeout(() => setCopiado(false), 2500); if (gerar) toast("Link do convite copiado. Ele vale por 7 dias."); }
    catch { try { await pronto; selecionar(); } catch (e) { toast((e as Error).message, true); } }
  };
  const zap = numeroWhatsapp(telefone);
  return (
    <div className="col" style={{ gap: 8 }}>
      <span className="small" style={{ fontWeight: 600 }}>{titulo}</span>
      {link ? <div className="code" ref={caixa}>{link}</div> : null}
      <div className="row wrap">
        <button type="button" className="btn primary" disabled={indo} onClick={copiar}><Copy size={15} />{copiado ? "Link copiado" : "Copiar link"}</button>
        {!zap ? <button type="button" className="btn" disabled title="Falta o WhatsApp no cadastro"><Icone nome="contato-whatsapp" size={16} />Enviar pelo WhatsApp</button>
          : gerar ? <button type="button" className="btn" disabled={indo} onClick={() => { abrirWhatsappDepois(telefone, pedir().then((g) => g.texto)).catch((e: Error) => toast(e.message, true)); }}><Icone nome="contato-whatsapp" size={16} />Enviar pelo WhatsApp</button>
          : <a className="btn" href={linkWhatsapp(telefone, msg(link))} target="_blank" rel="noopener noreferrer"><Icone nome="contato-whatsapp" size={16} />Enviar pelo WhatsApp</a>}
      </div>
      <span className="tiny muted">{zap ? dica : `${dica} Para enviar pelo WhatsApp, coloque o número no cadastro.`}</span>
    </div>
  );
}

function Formulacao({ p }: { p: Patient }) {
  const act = useAction();
  const [f, setF] = useState<Record<string, string>>(() => ({ ...p.formulacao }));
  const mudou = [...p.config.formulacao, ...(p.formulacao_outras ?? [])].some((c) => (f[c.chave] ?? "") !== (p.formulacao[c.chave] ?? ""));
  useAvisoAoSair(mudou, true);
  // fields from an earlier approach stay visible, so nothing written is lost after a change
  return (
    <div className="grid g-wide" style={{ alignItems: "start" }}>
      <section className="card">
        <div className="card-h"><h2 className="h3">Formulação do caso</h2><span className="small muted">{p.config.nome}</span>
          {p.config.wiki && <a className="small" href={`/abordagens/${p.config.chave}`} onClick={onLink(`/abordagens/${p.config.chave}`)}>Wiki da abordagem</a>}</div>
        <div className="form">
          {p.config.formulacao.map((c) => (
            <Field key={c.chave} label={c.rotulo} hint={c.dica || undefined}>
              <textarea className="input" rows={3} value={f[c.chave] ?? ""} onChange={(e) => setF({ ...f, [c.chave]: e.target.value })} />
            </Field>
          ))}
          {(p.formulacao_outras ?? []).map((c) => (
            <Field key={c.chave} label={`${c.rotulo}${c.outra ? ` (${c.outra})` : ""}`} hint="Escrito antes da mudança de abordagem. Continua no prontuário e na exportação.">
              <textarea className="input" rows={3} value={f[c.chave] ?? ""} onChange={(e) => setF({ ...f, [c.chave]: e.target.value })} />
            </Field>
          ))}
          <div className={`row wrap cad-salvar ${mudou ? "sujo" : ""}`}>
            <button type="button" className="btn primary" disabled={!mudou} onClick={() => act(() => api.patch(`/patients/${p.id}`, { formulacao: f }), "Formulação salva.")}>Salvar formulação</button>
            {mudou && <span className="small muted" role="status">Alterações não salvas</span>}
          </div>
        </div>
      </section>
      <section className="card col" style={{ gap: 10 }}>
        <h2 className="h3">Como usar</h2>
        <p className="small muted">A formulação é só sua: o paciente não vê. Ela fica ao lado das evoluções e é revista quando o caso muda. Os campos seguem o modelo da sua abordagem.</p>
        {p.config.roteiro.length > 0 && (
          <div className="col" style={{ gap: 4 }}>
            <b className="small">Roteiro da sessão na sala</b>
            <ol className="small muted" style={{ margin: 0, paddingLeft: 18 }}>{p.config.roteiro.map((r) => <li key={r}>{r}</li>)}</ol>
          </div>
        )}
      </section>
    </div>
  );
}

function Registros({ p, now }: { p: Patient; now: string }) {
  const novos = p.registros.some((r) => !r.lido_em);
  // opening the tab counts as reading; the "Novo" marks stay on screen until the next visit
  useEffect(() => { if (novos) api.post(`/patients/${p.id}/registros/lidos`).catch(() => {}); }, [p.id, novos]);
  // one line of time: what the patient wrote, the mood with a comment, and the sessions as landmarks between them
  type Item = { t: string; k: string; el: ReactNode };
  const escritos: Item[] = [
    ...p.registros.map((r) => ({ t: r.criado_em, k: `r${r.id}`, el: <RegistroItem r={r} now={now} /> })),
    ...p.humor.filter((m) => m.texto).map((m) => ({ t: m.criado_em, k: `h${m.id}`, el: (
      <article className="reg"><div className="row wrap" style={{ gap: 8 }}><b>Humor {m.valor} de 10</b><span className="tiny muted">{ago(m.criado_em, now)}, {dm(m.criado_em)} às {hm(m.criado_em)}</span></div><p style={{ whiteSpace: "pre-wrap" }}>{m.texto}</p></article>
    ) })),
  ];
  const desde = escritos.reduce((x, i) => (i.t < x ? i.t : x), now);
  const marcos: Item[] = p.sessoes.filter((s) => s.status === "realizada" && s.inicio >= desde && s.inicio <= now)
    .map((s) => ({ t: s.inicio, k: `s${s.id}`, el: <div className="reg-sessao"><span>Sessão de {dm(s.inicio)}</span></div> }));
  const linha = [...escritos, ...marcos].sort((x, y) => (x.t < y.t ? 1 : -1));
  const humor = p.humor.slice(0, 30).reverse();
  return (
    <div className="grid g-wide" style={{ alignItems: "start" }}>
      <section className="card col" style={{ gap: 16 }}>
        <div className="card-h" style={{ marginBottom: 0 }}><h2 className="h3">Registros de {first(p.nome)}</h2><span className="small muted">{plural(p.registros.length, "registro", "registros")}</span></div>
        {humor.length > 0 && (
          <div className="col" style={{ gap: 6 }}>
            <div className="row wrap" style={{ justifyContent: "space-between", gap: 8 }}><b className="small">Humor</b><span className="tiny muted">0 a 10, {plural(humor.length, "registro", "registros")}, o último {ago(humor[humor.length - 1].criado_em, now)}</span></div>
            <div className="humor-barras" role="img" aria-label={`Humor: ${humor.map((m) => `${m.valor} em ${dm(m.criado_em)}`).join(", ")}`}>
              {humor.map((m) => <span key={m.id} title={`${m.valor} de 10, ${dm(m.criado_em)}${m.texto ? `: ${m.texto}` : ""}`}><i style={{ height: `${Math.max(m.valor, 0.4) * 10}%` }} /></span>)}
            </div>
          </div>
        )}
        {linha.length === 0 ? <Vazio compacto cena="caderno" titulo="Nenhum registro ainda">Diários, registros e o humor que o paciente enviar aparecem aqui.</Vazio>
          : <div className="col" style={{ gap: 12 }}>{linha.map((i) => <Fragment key={i.k}>{i.el}</Fragment>)}</div>}
      </section>
      <section className="card col" style={{ gap: 10 }}>
        <h2 className="h3">Como funciona</h2>
        <p className="small">Aqui aparece tudo o que {first(p.nome)} escreve no diário, pelo app: os registros, o humor do dia e os comentários, na ordem em que chegaram, com as sessões marcadas entre eles.</p>
        <p className="small muted">O que {first(p.nome)} guardar só para si não chega aqui.</p>
        <p className="small muted">Quer algo específico? Envie uma tarefa na aba <a href={`/pacientes/${p.id}?aba=tarefas`} onClick={onLink(`/pacientes/${p.id}?aba=tarefas`)}>Tarefas e questionários</a>.</p>
      </section>
    </div>
  );
}
