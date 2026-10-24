import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { Icone } from "../components/Desenhos";
import { CalendarPlus, ClipboardList, Copy, KeyRound, Phone } from "lucide-react";
import { useAcesso, useApp } from "../App";
import type { Acesso } from "../lib/acesso";
import { enderecoPublico } from "../lib/marca";
import { api } from "../lib/api";
import { ago, dm, first, hm, isoMin, minus, money, parse, plural, scaleMax, when } from "../lib/format";
import { navigate, onLink, useLocation } from "../lib/router";
import { Avatar, CHARGE, Chip, Drawer, ErrorBox, Field, Kpi, Loading, StatusChip, useAction, useData } from "../components/ui";
import { NewSession } from "./Agenda";
import { AltaForm, TabMedidas, TabPlano, TabTarefas } from "./Acompanhamento";
import { TabDocumentos } from "../components/Documentos";
import type { Appointment, ChaveModelo, LinkAcesso, Note, Patient, Registro, Scale } from "../lib/types";
import { linkWhatsapp, MODELOS, numeroWhatsapp, WhatsAppDrawer } from "../components/WhatsApp";
import { TranscricoesDoPaciente } from "../components/Transcricao";
import { LembretesPaciente } from "../components/Lembretes";
import { ContratoCard } from "../components/Contrato";
import { Celular, Cpf, DICA_CELULAR, digitos, DisponibilidadeCampo, Formacao, Pessoa, Emergencia, Endereco, FREQUENCIAS, ModalidadeCampo, Pagamento, type FormaPagamento, pendencias, PreferenciaContato, TipoPaciente, type Contato, type Disponibilidade, type Modalidade } from "../components/CadastroCampos";
import { Vazio } from "../components/ui";
import { AcoesCobranca, nomeForma, reais } from "./financeiro/comum";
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

export default function PatientPage({ id }: { id: number }) {
  const loc = useLocation();
  const { ov } = useApp();
  const acesso = useAcesso();
  const { data: p, error, reload } = useData<Patient>(`/patients/${id}`);
  const aba = loc.params.get("aba");
  const pedida = qualAba(aba);
  const [marcar, setMarcar] = useState(false);
  const [convite, setConvite] = useState(false);
  // "Mensagem no WhatsApp": from the header, the Cadastro tab, or ?whatsapp=boas-vindas right after the sign-up
  const [zap, setZap] = useState<ChaveModelo | "" | null>(null);
  const pedidoZap = MODELOS.find((m) => m === loc.params.get("whatsapp")) ?? null;
  if (error) return <ErrorBox msg={error} retry={reload} />;
  if (!p || !ov) return <Loading />;
  const now = ov.agora;
  const abas = abasDe(p, acesso);
  const tab: Tab = abas.includes(pedida) ? pedida : "resumo";
  const clin = p.acesso_clinico !== false;
  // the next session that hasn't ended yet (one from this morning that is over doesn't count)
  const agoraMs = parse(now).getTime();
  const prox = p.sessoes.filter((s) => s.status === "andamento" || (["agendada", "confirmada"].includes(s.status) && parse(s.inicio).getTime() + s.duracao * 60000 > agoraMs))
    .sort((a, b) => a.inicio.localeCompare(b.inicio))[0];
  // "Marcar sessão" suggests the slot after the next one (that one is already taken)
  const sugestao = prox ? isoMin(new Date(parse(prox.inicio).getTime() + (p.frequencia === "quinzenal" ? 14 : p.frequencia === "mensal" ? 28 : 7) * 86400000)) : `${now.slice(0, 10)}T${ov.perfil.horarios.inicio}`;
  const setTab = (t: Tab) => navigate(`/pacientes/${id}${t === "resumo" ? "" : `?aba=${t}`}`, true);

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
            {(() => { const v = p.cobrancas.filter((c) => c.status === "atrasado").reduce((t, c) => t + c.valor, 0); return v > 0 ? <Chip tone="bad">{money(v)} em atraso</Chip> : null; })()}
            {p.status !== "alta" && (p.contrato_pendente ? <Chip tone="warn">Contrato a aceitar</Chip> : !p.contrato_aceito_em && <Chip tone="warn">Contrato não enviado</Chip>)}
            {clin && p.status !== "alta" && p.questionario_inicial?.ativo && Object.values(p.anamnese || {}).every((v) => !String(v ?? "").trim()) && <Chip tone="warn">Anamnese a preencher</Chip>}
            {!clin && <Chip tone="outline">Sem acesso clínico</Chip>}
            {p.status === "alta" && <Chip tone="outline">Alta</Chip>}
          </div>
        </div>
        <div className="row wrap">
          {clin && prox && prox.inicio.slice(0, 10) === now.slice(0, 10) && <button type="button" className="btn primary" onClick={() => navigate(`/sala/${prox.id}`)}>Entrar na sala</button>}
          {(acesso.pode("pacientes_ver") || acesso.pode("agenda_confirmar") || acesso.pode("financeiro_cobrar")) &&
            <button type="button" className="btn" onClick={() => setZap("")} title="Mensagem pelo seu WhatsApp, com o texto pronto"><Icone nome="contato-whatsapp" size={16} />WhatsApp</button>}
          {acesso.pode("agenda_editar") && <button type="button" className="btn" onClick={() => setMarcar(true)}><CalendarPlus size={16} />Marcar sessão</button>}
          {clin && <button type="button" className="btn" onClick={() => setTab("tarefas")}><Icone nome="tarefas-e-questionarios" size={16} />Tarefas e questionários</button>}
          {acesso.pode("pacientes_editar") && <button type="button" className={`btn ${p.acesso.estado === "sem" ? "primary" : ""}`} onClick={() => setConvite(true)}>
            <KeyRound size={15} />{p.acesso.estado === "ativo" ? "Acesso ativo" : p.acesso.estado === "convidado" ? "Convite gerado" : p.acesso.estado === "vencido" ? "Convite vencido" : "Convidar para a clínica"}</button>}
        </div>
      </div>
      <AbasPaciente p={p} tab={tab} setTab={setTab} abas={abas} />
      {tab === "resumo" && (clin ? <Resumo p={p} now={now} /> : <ResumoAdm p={p} now={now} />)}
      {tab === "prontuario" && <Prontuario p={p} now={now} />}
      {tab === "formulacao" && <Formulacao p={p} />}
      {tab === "registros" && <Registros p={p} now={now} />}
      {tab === "medidas" && <TabMedidas p={p} />}
      {tab === "plano" && <TabPlano key={p.plano?.atualizado_em ?? "novo"} p={p} />}
      {tab === "documentos" && <TabDocumentos p={p} />}
      {tab === "tarefas" && <TabTarefas key={aba ?? ""} p={p} now={now} modoInicial={aba?.startsWith("questionario") ? "questionario" : "tarefa"} />}
      {tab === "financeiro" && <Financeiro p={p} />}
      {tab === "cadastro" && <Cadastro p={p} onZap={() => setZap("")} clin={clin} editar={acesso.pode("pacientes_editar")} />}
      {convite && <AccessDrawer p={p} now={now} onClose={() => setConvite(false)} />}
      {marcar && <NewSession inicio={sugestao} patientId={p.id} onClose={() => setMarcar(false)} />}
      {(zap !== null || pedidoZap) && <WhatsAppDrawer pid={p.id} modelo={zap || pedidoZap || undefined}
        onClose={() => { setZap(null); if (pedidoZap) navigate(`/pacientes/${id}${tab === "resumo" ? "" : `?aba=${tab}`}`, true); }} />}
    </>
  );
}

/** The tabs. On a phone they scroll sideways: the open one comes into view, and a fade at the edge says there are more. */
function AbasPaciente({ p, tab, setTab, abas }: { p: Patient; tab: Tab; setTab: (t: Tab) => void; abas: Tab[] }) {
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
        <button key={k} type="button" role="tab" aria-selected={tab === k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>
          {l}<MarcaAba k={k} p={p} />
        </button>
      ))}
    </div>
  );
}

/** What a tab has waiting, small beside its name (the bar fits on one line): the finished evolutions, the new records,
 *  what is pending in the app, and a dot when the measures ask for attention. The words are there for screen readers. */
function MarcaAba({ k, p }: { k: Tab; p: Patient }) {
  const n = k === "prontuario" ? p.notas.filter((x) => !x.rascunho).length
    : k === "registros" ? p.registros.filter((r) => !r.lido_em).length
    : k === "tarefas" ? p.tarefas.filter((t) => !t.feita_em).length : 0;
  if (k === "medidas" && p.trajetoria) return <span className="tab-ponto" title="Pede atenção"><span className="sr-only">, pede atenção</span></span>;
  if (!n) return null;
  const nome = k === "prontuario" ? (n === 1 ? "evolução" : "evoluções") : k === "registros" ? (n === 1 ? "novo" : "novos") : (n === 1 ? "pendente" : "pendentes");
  return <span className={`tab-n ${k === "registros" ? "novo" : ""}`}>{n}<span className="sr-only"> {nome}</span></span>;
}

function Resumo({ p, now }: { p: Patient; now: string }) {
  const [ev, setEv] = useState<null | { nota: Note | null; sessao: Appointment }>(null);
  const abrirProntuario = () => navigate(`/pacientes/${p.id}?aba=prontuario`, true);
  const act = useAction();
  const real = p.sessoes.filter((s) => s.status === "realizada");
  const futuras = p.sessoes.filter((s) => ["agendada", "confirmada", "andamento"].includes(s.status) && s.inicio >= now.slice(0, 16)).sort((a, b) => a.inicio.localeCompare(b.inicio));
  const atraso = p.cobrancas.filter((c) => c.status === "atrasado").reduce((a, c) => a + c.valor, 0);
  const esc = p.escalas.filter((e) => e.tipo === p.escala);
  const faltas = p.sessoes.filter((s) => s.status === "faltou").length;
  // approaches that don't measure with questionnaires show what the patient wrote instead
  const mede = p.config.recursos.questionarios || esc.length > 0;
  return (
    <>
      {p.alertas.map((a) => (
        <div key={a.id} className="note row wrap" style={{ justifyContent: "space-between", background: a.tipo === "risco" ? "var(--bad-soft)" : undefined, borderColor: a.tipo === "risco" ? "color-mix(in srgb, var(--bad) 40%, transparent)" : undefined }}>
          <span><b>{a.titulo}.</b> {a.texto}</span>
          <button type="button" className="btn sm" onClick={() => act(() => api.post(`/alerts/${a.id}/resolver`), "Marcado como resolvido.")}>Resolvido</button>
        </div>
      ))}
      <div className="kstrip">
        <Kpi lead label="Próxima sessão" value={futuras[0] ? when(futuras[0].inicio, now).replace(" às ", ", ") : "Nada marcado"} sub={futuras.length > 1 ? `e mais ${plural(futuras.length - 1, "marcada", "marcadas")}` : futuras[0] ? <StatusChip s={futuras[0].status} /> : undefined} />
        <Kpi label="Sessões realizadas" value={real.length} sub={faltas ? plural(faltas, "falta", "faltas") : real[0] ? `a última ${ago(real[0].inicio, now)}` : "primeira ainda por vir"} />
        {mede ? <Kpi label={p.escala} value={esc.length ? esc[esc.length - 1].pontos : "Sem resposta"} sub={esc.length ? `${esc[esc.length - 1].faixa}, ${esc[esc.length - 1].data === now.slice(0, 10) ? "hoje" : ago(esc[esc.length - 1].data + "T12:00", now)}` : "o questionário sai com a primeira sessão"} />
          : <Kpi label="Registros do paciente" value={p.registros.length} sub={p.registros[0] ? `o último ${ago(p.registros[0].criado_em, now)}` : p.config.registros.map((r) => minus(r.nome)).join(", ")} />}
        <Kpi label="Em atraso" value={money(atraso)} bad={atraso > 0} sub={atraso > 0 ? "cobrança enviada no WhatsApp" : "tudo em dia"} />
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
            {p.registros.length === 0 ? <p className="small muted">Nada ainda. No celular, {first(p.nome)} tem: {p.config.registros.map((r) => minus(r.nome)).join(", ")}.</p>
              : p.registros.slice(0, 2).map((r) => <RegistroItem key={r.id} r={r} now={now} />)}
          </section>
        )}
        <section className="card col" style={{ gap: 14 }}>
          <div className="crisis">
            <b>Plano de crise</b>
            <span><Phone size={13} style={{ verticalAlign: -2 }} /> {p.contato_emergencia || "Contato de emergência não cadastrado"}</span>
            <a className="small" href={`/pacientes/${p.id}?aba=plano`} onClick={onLink(`/pacientes/${p.id}?aba=plano`)}>{p.plano ? `Plano de segurança, atualizado em ${dm(p.plano.atualizado_em)}` : "Escrever o plano de segurança com o paciente"}</a>
            <span className="muted small">CVV 188, 24 horas. SAMU 192.</span>
          </div>
          {p.retornos.length > 0 && (
            <div>
              <h3 style={{ fontSize: 16, marginBottom: 6 }}>Retorno da última sessão</h3>
              {(() => { const r = p.retornos[p.retornos.length - 1]; return <p className="small">{dm(r.inicio)}: se sentiu ouvido(a) <b className="num">{r.ouvido}</b>, trabalharam no que importa <b className="num">{r.importante}</b>{r.comentario ? `. "${r.comentario}"` : "."}</p>; })()}
            </div>
          )}
          <div>
            <h3 style={{ fontSize: 16, marginBottom: 6 }}>Mensagens</h3>
            {p.mensagens.length === 0 ? <p className="small muted">Nenhuma.</p> : (
              <ul className="feed" style={{ maxHeight: 200 }}>
                {p.mensagens.slice(0, 6).map((m) => (
                  <li key={m.id} style={{ gridTemplateColumns: "60px minmax(0, 1fr)" }}><span className="t">{dm(m.quando)}</span><span><b style={{ fontWeight: 600 }}>{m.assunto}</b> <span className="muted">por {m.canal}</span></span></li>
                ))}
              </ul>
            )}
          </div>
        </section>
      </div>
      <section className="card flush">
        <div className="card-h" style={{ padding: "16px 20px 0" }}><h2 className="h3">Sessões</h2></div>
        <div className="table-scroll" style={{ maxHeight: 360 }}>
          <table className="t">
            <thead><tr><th>Data</th><th>Evolução</th><th><span className="sr-only">Prontuário</span></th></tr></thead>
            <tbody>
              {p.sessoes.slice(0, 40).map((s) => {
                const n = p.notas.find((x) => x.appointment_id === s.id);
                const passou = s.status === "realizada" || s.status === "faltou" || s.inicio < now;
                return (
                  <tr key={s.id}>
                    <td className="num" style={{ whiteSpace: "nowrap" }}>{dm(s.inicio)}/{s.inicio.slice(0, 4)}, {hm(s.inicio)}</td>
                    <td>
                      {n ? <button type="button" className="linkbtn" onClick={() => setEv({ nota: n, sessao: s })}>Ver evolução</button>
                        : s.status === "realizada" ? <button type="button" className="linkbtn mudo" onClick={() => setEv({ nota: null, sessao: s })}>Escrever evolução</button>
                        : <span className="small faint">{passou ? (s.status === "faltou" ? "Faltou" : s.status === "cancelada" ? "Desmarcada" : "Sem evolução") : "Ainda não aconteceu"}</span>}
                    </td>
                    <td className="r"><button type="button" className="btn sm" onClick={abrirProntuario}>Prontuário</button></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
      {ev && <Evolucao p={p} nota={ev.nota} sessao={ev.sessao} onClose={() => setEv(null)} />}
    </>
  );
}

/** The summary for a member of the team without clinical access: the sessions, the contact and the money (with its
 *  switch). Nothing about the care: no evolutions, questionnaires, records or alerts about the patient. */
function ResumoAdm({ p, now }: { p: Patient; now: string }) {
  const acesso = useAcesso();
  const real = p.sessoes.filter((s) => s.status === "realizada");
  const futuras = p.sessoes.filter((s) => ["agendada", "confirmada", "andamento"].includes(s.status) && s.inicio >= now.slice(0, 16)).sort((a, b) => a.inicio.localeCompare(b.inicio));
  const faltas = p.sessoes.filter((s) => s.status === "faltou").length;
  const atraso = p.cobrancas.filter((c) => c.status === "atrasado").reduce((a, c) => a + c.valor, 0);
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
                  <tr key={s.id}><td className="num" style={{ whiteSpace: "nowrap" }}>{dm(s.inicio)}/{s.inicio.slice(0, 4)}, {hm(s.inicio)}</td><td><StatusChip s={s.status} /></td></tr>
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
          <p className="tiny muted">O prontuário, as evoluções, os questionários e os registros de {first(p.nome)} ficam com o(a) psicólogo(a). Se precisar deles para o seu trabalho, peça ao(à) responsável pela clínica.</p>
        </section>
      </div>
    </>
  );
}

/** One session's evolution in a window: read it, and correct or complete it right there. */
function Evolucao({ p, nota, sessao, onClose }: { p: Patient; nota: Note | null; sessao: Appointment; onClose: () => void }) {
  const act = useAction();
  const [txt, setTxt] = useState(nota?.texto ?? "");
  const [editando, setEditando] = useState(!nota);
  const salvar = async () => {
    const r = nota
      ? await act(() => api.patch(`/notes/${nota.id}`, { texto: txt }), "Evolução atualizada.")
      : await act(() => api.post(`/patients/${p.id}/notes`, { texto: txt, appointment_id: sessao.id, data: sessao.inicio.slice(0, 10) }), "Evolução salva no prontuário.");
    if (r !== null) onClose();
  };
  return (
    <Drawer centro title="Evolução" sub={`${first(p.nome)}, sessão de ${dm(sessao.inicio)}/${sessao.inicio.slice(0, 4)} às ${hm(sessao.inicio)}`} onClose={onClose}
      footer={editando
        ? <><button type="button" className="btn" onClick={() => (nota ? (setTxt(nota.texto), setEditando(false)) : onClose())}>Cancelar</button>
            <button type="button" className="btn primary" disabled={!txt.trim() || txt.trim() === nota?.texto} onClick={salvar}>Salvar evolução</button></>
        : <><button type="button" className="btn" onClick={onClose}>Fechar</button><button type="button" className="btn primary" onClick={() => setEditando(true)}>Editar</button></>}>
      {editando
        ? <textarea className="input" rows={12} value={txt} onChange={(e) => setTxt(e.target.value)} autoFocus placeholder="Como foi a sessão, o que foi trabalhado, o combinado para a próxima." />
        : <p style={{ whiteSpace: "pre-wrap", lineHeight: 1.7 }}>{nota?.texto}</p>}
    </Drawer>
  );
}

export function ScaleChart({ list, tipo, teto }: { list: Scale[]; tipo: string; teto?: number }) {
  if (list.length === 0) return <Vazio compacto cena="medidas" titulo="Ainda sem respostas">O questionário vai para o celular do paciente a cada 4 semanas.</Vazio>;
  const monitor = tipo === "PHQ-9" || tipo === "GAD-7";
  const max = teto ?? scaleMax(tipo), W = 560, H = 190, L = 30, R = 16, T = 16, B = 26;
  const x = (i: number) => list.length === 1 ? (L + W - R) / 2 : L + (i * (W - L - R)) / (list.length - 1);
  const y = (v: number) => T + (1 - v / max) * (H - T - B);
  const passo = max <= 12 ? 2 : max <= 30 ? 5 : max <= 60 ? 10 : 20;
  const ticks = monitor ? (tipo === "GAD-7" ? [0, 5, 10, 15, 21] : [0, 5, 10, 15, 20, 27]) : [...Array.from({ length: Math.floor(max / passo) + 1 }, (_, i) => i * passo).filter((t) => max - t >= passo / 2), max];
  const d = list.map((e, i) => `${i ? "L" : "M"}${x(i)},${y(e.pontos)}`).join("");
  return (
    <svg className="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${tipo}: ${list.map((e) => `${dm(e.data)} ${e.pontos}`).join(", ")}`}>
      {monitor && <rect x={L} y={y(max)} width={W - L - R} height={y(10) - y(max)} fill="var(--bad-soft)" opacity=".55" />}
      {ticks.map((t) => <g key={t}><line className="grid-l" x1={L} x2={W - R} y1={y(t)} y2={y(t)} /><text x={L - 6} y={y(t) + 4} textAnchor="end">{t}</text></g>)}
      {monitor && <text x={L + 6} y={y(max) + 12} style={{ fill: "var(--bad)" }}>10 ou mais: moderada ou acima</text>}
      <path d={d} fill="none" stroke="var(--ink)" strokeWidth="2" strokeLinejoin="round" />
      {list.map((e, i) => (
        <g key={e.id}>
          <circle cx={x(i)} cy={y(e.pontos)} r={i === list.length - 1 ? 5 : 3.5} fill={i === list.length - 1 ? "var(--brand)" : "var(--surface)"} stroke="var(--ink)" strokeWidth="1.6" />
          <text className="val" x={x(i)} y={y(e.pontos) - 9} textAnchor="middle">{e.pontos}</text>
          <text x={x(i)} y={H - 6} textAnchor="middle">{dm(e.data)}</text>
        </g>
      ))}
    </svg>
  );
}

/** The record, session by session: each session's evolution opens once it has begun, is written as a draft
 *  (saved as it is typed), then finished. A finished one can be edited, and the previous text stays in its history.
 *  Records outside a session (a call, a contact with the family) go in as loose records. */
function Prontuario({ p, now }: { p: Patient; now: string }) {
  const act = useAction();
  const [gerar, setGerar] = useState(false);
  const porSessao = new Map(p.notas.filter((n) => n.appointment_id).map((n) => [n.appointment_id!, n]));
  const proxima = [...p.sessoes].filter((s) => s.inicio > now && ["agendada", "confirmada"].includes(s.status)).sort((x, y) => x.inicio.localeCompare(y.inicio))[0];
  type Item = { chave: string; quando: string; s?: Appointment; n?: Note };
  const itens: Item[] = [
    ...p.sessoes.filter((s) => s.inicio <= now || s.iniciada_em || s.id === proxima?.id).map((s) => ({ chave: `s${s.id}`, quando: s.inicio, s, n: porSessao.get(s.id) })),
    ...p.notas.filter((n) => !n.appointment_id || !p.sessoes.some((s) => s.id === n.appointment_id)).map((n) => ({ chave: `n${n.id}`, quando: `${n.data}T${n.criada_em.slice(11, 16)}`, n })),
  ].sort((x, y) => y.quando.localeCompare(x.quando));
  const finais = p.notas.filter((n) => !n.rascunho).length;
  return (
    <div className="col" style={{ gap: 14 }}>
      <section className="card">
        <div className="row wrap" style={{ justifyContent: "space-between", gap: 10, marginBottom: 12 }}>
          <div className="col" style={{ gap: 2 }}><h2 className="h3">Evoluções</h2><span className="small muted">{plural(finais, "evolução finalizada", "evoluções finalizadas")}, uma por sessão</span></div>
          <div className="row wrap" style={{ gap: 8 }}>
            <button type="button" className="btn" onClick={() => act(() => api.post(`/patients/${p.id}/notes`, { rascunho: true, avulsa: true }))}>Registro avulso</button>
            <button type="button" className="btn primary" onClick={() => setGerar(true)}><ClipboardList size={15} />Gerar prontuário</button>
          </div>
        </div>
        {itens.length === 0 ? <Vazio compacto cena="caderno" titulo="Nenhuma sessão ainda">Quando a primeira sessão começar, a evolução dela abre aqui.</Vazio> : (
          <ol className="evo">
            {itens.map((it) => <ItemEvolucao key={it.chave} p={p} s={it.s} n={it.n} now={now} />)}
          </ol>
        )}
      </section>
      <TranscricoesDoPaciente p={p} />
      {gerar && <GerarProntuario p={p} onClose={() => setGerar(false)} />}
    </div>
  );
}

const dataHora = (s: string) => `${dm(s)}/${s.slice(0, 4)} às ${hm(s)}`;

function ItemEvolucao({ p, s, n, now }: { p: Patient; s?: Appointment; n?: Note; now: string }) {
  const act = useAction();
  const [editando, setEditando] = useState(false);
  const [historico, setHistorico] = useState<null | { texto: string; salva_em: string }[]>(null);
  const liberada = !!s && (!!s.iniciada_em || ["andamento", "realizada", "faltou"].includes(s.status) || s.inicio <= now);
  const titulo = s ? `Sessão de ${dataHora(s.inicio)}` : `Registro avulso de ${dm(n!.data)}/${n!.data.slice(0, 4)}`;
  const verHistorico = async () => {
    if (historico) { setHistorico(null); return; }
    setHistorico(await api.get<{ texto: string; salva_em: string }[]>(`/notes/${n!.id}/versoes`));
  };
  return (
    <li className={`evo-item ${n?.rascunho ? "rascunho" : ""} ${!n && !liberada ? "futura" : ""}`}>
      <div className="evo-cab">
        <b>{titulo}</b>
        {s && <StatusChip s={s.status} />}
        {n?.rascunho ? <Chip tone="warn">Rascunho</Chip> : null}
      </div>
      {n && (n.rascunho || editando) ? (
        <EditorEvolucao p={p} n={n} final={!n.rascunho} onFim={() => setEditando(false)} />
      ) : n ? (
        <>
          <p className="evo-texto">{n.texto}</p>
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
        <div><button type="button" className="btn sm primary" onClick={() => act(() => api.post(`/patients/${p.id}/notes`, { rascunho: true, appointment_id: s!.id }))}>Escrever evolução</button></div>
      ) : (
        <div className="row wrap" style={{ gap: 10 }}>
          <span className="small muted">A evolução abre quando a sessão começar.</span>
          {s && s.inicio.slice(0, 10) === now.slice(0, 10) && <button type="button" className="btn sm" onClick={() => act(() => api.post(`/appointments/${s.id}/iniciar`), "Sessão iniciada. A evolução já está aberta.")}>Iniciar sessão</button>}
        </div>
      )}
    </li>
  );
}

/** Writing an evolution: a draft is saved as it is typed; a finished one is saved only when asked, keeping the old text. */
function EditorEvolucao({ p, n, final, onFim }: { p: Patient; n: Note; final: boolean; onFim: () => void }) {
  const act = useAction();
  const [txt, setTxt] = useState(n.texto);
  const [salvo, setSalvo] = useState<"" | "salvando" | "salvo">("");
  useEffect(() => {
    if (final || txt === n.texto) return;
    setSalvo("salvando");
    const t = window.setTimeout(() => { api.patch(`/notes/${n.id}`, { texto: txt }).then(() => setSalvo("salvo"), () => setSalvo("")); }, 800);
    return () => window.clearTimeout(t);
  }, [txt, final, n.id, n.texto]);
  const add = (m: string) => setTxt((t) => (t && !t.endsWith("\n") ? t + "\n" : t) + m);
  const [citar, setCitar] = useState(false);
  // quoting a record makes plain, in the evolution, what the patient wrote that entered the prontuário
  const cita = (r: Registro) => { add(`Registro do paciente (${minus(r.nome)}, ${dm(r.criado_em)}):\n${r.campos.map((c) => `${c.rotulo} ${c.valor}`).join("\n")}\n`); setCitar(false); };
  return (
    <div className="col" style={{ gap: 8 }}>
      <div className="templates">
        {p.config.notas.map((m) => <button key={m} type="button" onClick={() => add(m)}>{m.replace(": ", "")}</button>)}
        {p.registros.length > 0 && <button type="button" aria-expanded={citar} onClick={() => setCitar((x) => !x)}>Citar registro</button>}
      </div>
      {citar && (
        <div className="citar-lista" role="list" aria-label="Registros para citar">
          {p.registros.slice(0, 8).map((r) => (
            <button key={r.id} type="button" role="listitem" onClick={() => cita(r)}>
              <b>{r.nome}</b> <span className="muted">{dm(r.criado_em)}</span>
              <span className="tiny muted citar-trecho">{r.campos.map((c) => c.valor).join(" · ")}</span>
            </button>
          ))}
        </div>
      )}
      <textarea className="input" rows={7} value={txt} onChange={(e) => setTxt(e.target.value)} autoFocus aria-label="Evolução" placeholder="Como foi a sessão, o que foi trabalhado, o combinado para a próxima." />
      <div className="row wrap" style={{ gap: 8, justifyContent: "space-between" }}>
        <span className="tiny muted">{final ? "A versão de agora fica guardada no histórico." : salvo === "salvando" ? "Salvando o rascunho" : salvo === "salvo" ? "Rascunho salvo" : "O rascunho é salvo enquanto você escreve."}</span>
        <div className="row" style={{ gap: 6 }}>
          {final ? <>
            <button type="button" className="btn sm" onClick={onFim}>Cancelar</button>
            <button type="button" className="btn sm primary" disabled={!txt.trim() || txt.trim() === n.texto} onClick={async () => { if (await act(() => api.patch(`/notes/${n.id}`, { texto: txt }), "Evolução atualizada. A versão anterior ficou no histórico.") !== null) onFim(); }}>Salvar alterações</button>
          </> : <>
            <button type="button" className="btn sm ghost" onClick={() => act(() => api.del(`/notes/${n.id}`), "Rascunho descartado.")}>Descartar</button>
            <button type="button" className="btn sm primary" disabled={!txt.trim()} onClick={() => act(() => api.patch(`/notes/${n.id}`, { texto: txt, finalizar: true }), "Evolução finalizada no prontuário.")}>Finalizar evolução</button>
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
          <label className="row small" style={{ gap: 8 }}><input type="checkbox" checked={visivel} onChange={(e) => setVisivel(e.target.checked)} />{first(p.nome)} vê este documento no acesso dele(a)</label>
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
  const nota = (aid: number | null) => ({ faltou: "falta", cancelada: "desmarcada em cima da hora" } as Record<string, string>)[sessao.get(aid ?? 0) ?? ""] ?? "";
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
                <td data-rotulo="">{c.descricao}{nota(c.appointment_id) && c.status !== "cancelada" && <span className="fin-nota">{nota(c.appointment_id)}</span>}
                  {c.convenio_id && <span className="tiny muted fin-sub-linha">pelo convênio{c.guia ? `, guia ${c.guia}` : ""}</span>}</td>
                <td className="num" data-rotulo="Vencimento">{dm(c.vencimento)}/{c.vencimento.slice(2, 4)}</td>
                <td className="r num" data-rotulo="Valor">{reais(c.valor)}{c.glosa ? <span className="tiny muted fin-sub-linha">glosa {reais(c.glosa)}</span> : null}</td>
                <td data-rotulo="Situação"><Chip tone={CHARGE[c.status][1]}>{CHARGE[c.status][0]}</Chip>
                  {c.status === "pago" && c.pago_em && <span className="tiny muted"> {dm(c.pago_em)}{c.forma ? `, ${nomeForma(c.forma)}` : ""}</span>}
                  {c.status === "pago" && c.pago_via === "asaas" && <> <Chip tone="brand">Pix automático</Chip></>}
                  {c.cobrado_em && c.status !== "pago" && c.status !== "cancelada" && <span className="tiny muted"> cobrado {dm(c.cobrado_em)}</span>}</td>
                <td className="r" data-rotulo=""><AcoesCobranca c={{ ...c, nome: p.nome, sem_convenio: !!c.convenio_id && !!nota(c.appointment_id) }} /></td>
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

const fmtCpf = (c: string | null | undefined) => (c && c.length === 11 ? c.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, "$1.$2.$3-$4") : c ?? "");

/** The emergency contact as name and phone. An older record has it in one line ("Mãe, Sônia, (11) 98422-1077"):
 *  the phone at the end is split off; a line without one starts as the name. */
function emergencia(p: Patient) {
  if (p.emergencia_nome || p.emergencia_telefone) return { emergencia_nome: p.emergencia_nome ?? "", emergencia_vinculo: p.emergencia_vinculo ?? "", emergencia_telefone: p.emergencia_telefone ?? "" };
  const m = (p.contato_emergencia || "").match(/^(.*?)[,\s-]*((?:\+?55\s?)?\(?\d{2}\)?\s?9?\d{4}[-\s]?\d{4})\s*$/);
  return m ? { emergencia_nome: m[1].trim(), emergencia_vinculo: "", emergencia_telefone: m[2].trim() } : { emergencia_nome: p.contato_emergencia || "", emergencia_vinculo: "", emergencia_telefone: "" };
}

function Cadastro({ p, onZap, clin = true, editar = true }: { p: Patient; onZap: () => void; clin?: boolean; editar?: boolean }) {
  const act = useAction();
  const { ov } = useApp();
  const [f, setF] = useState({ nome: p.nome, nome_social: p.nome_social ?? "", telefone: digitos(p.telefone), email: p.email, nascimento: p.nascimento ?? "", demanda: p.demanda, frequencia: p.frequencia, valor: String(p.valor), escala: p.escala, abordagem: p.abordagem,
    cpf: p.cpf ?? "", responsavel_nome: p.responsavel_nome ?? "", responsavel_cpf: fmtCpf(p.responsavel_cpf),
    cep: p.cep ?? "", rua: p.rua ?? "", numero: p.numero ?? "", complemento: p.complemento ?? "", bairro: p.bairro ?? "", cidade: p.cidade ?? "", uf: p.uf ?? "", pais: p.pais || "Brasil",
    genero: p.genero ?? "", estado_civil: p.estado_civil ?? "", religiao: p.religiao ?? "", religiao_outra: p.religiao_outra ?? "", profissao: p.profissao ?? "", escolaridade: p.escolaridade ?? "",
    contato_preferido: p.contato_preferido ?? "whatsapp", dia_pagamento: p.dia_pagamento ?? "", forma_pagamento: (p.forma_pagamento ?? "") as FormaPagamento, modalidade: (p.modalidade ?? "") as Modalidade, disponibilidade: (p.disponibilidade ?? {}) as Disponibilidade, tipo: p.tipo ?? "particular", convenio: p.convenio ?? "",
    convenio_id: p.convenio_id ?? null, carteirinha: p.carteirinha ?? "",
    ...emergencia(p) });
  const setC = <K extends keyof Contato>(k: K, v: Contato[K]) => setF((x) => ({ ...x, [k]: v }));
  const [alta, setAlta] = useState(false);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  const an = p.questionario_inicial?.respostas ?? [];
  return (
    <div className="grid g-wide" style={{ alignItems: "start" }}>
      <section className="card">
        <div className="card-h"><h2 className="h3">Dados do paciente</h2></div>
        <div className="form">
          <div className="two">
            <Field label="Nome completo"><input className="input" value={f.nome} onChange={set("nome")} /></Field>
            <Field label="Nome social (se houver)" hint="Os documentos usam este nome."><input className="input" value={f.nome_social} onChange={set("nome_social")} /></Field>
          </div>
          <div className="tres">
            <Pessoa f={f} set={setC} />
            <Field label="Nascimento"><input className="input" type="date" min="1900-01-01" max={ov?.agora.slice(0, 10)} value={f.nascimento} onChange={set("nascimento")} /></Field>
          </div>
          <Formacao f={f} set={setC} />
          <div className="tres">
            <Celular label="WhatsApp" hint={DICA_CELULAR} value={f.telefone} onChange={(v) => setF((x) => ({ ...x, telefone: v }))} />
            <Field label="E-mail"><input className="input" type="email" value={f.email} onChange={set("email")} /></Field>
            <Cpf value={f.cpf} onChange={(v) => setF((x) => ({ ...x, cpf: v }))} />
          </div>
          <div><button type="button" className="btn sm" onClick={onZap}><Icone nome="contato-whatsapp" size={15} />Enviar mensagem no WhatsApp</button></div>
          <LembretesPaciente p={p} />
          <PreferenciaContato f={f} set={setC} />
          <Endereco f={f} set={setC} />
          <div className="two">
            <Field label="Quem paga, se não for o paciente" hint="Responsável de menor de idade, por exemplo."><input className="input" value={f.responsavel_nome} onChange={set("responsavel_nome")} /></Field>
            <Field label="CPF de quem paga"><input className="input" inputMode="numeric" maxLength={14} value={f.responsavel_cpf} onChange={set("responsavel_cpf")} /></Field>
          </div>
          {clin && <Field label="Demanda"><textarea className="input" rows={2} value={f.demanda} onChange={set("demanda")} /></Field>}
          <Emergencia f={f} set={setC} />
          <TipoPaciente f={f} set={setC} />
          <ModalidadeCampo value={f.modalidade} onChange={(v) => setF((x) => ({ ...x, modalidade: v }))} />
          <DisponibilidadeCampo value={f.disponibilidade} dias={ov?.perfil.horarios?.dias} onChange={(v) => setF((x) => ({ ...x, disponibilidade: v }))} />
          <Pagamento f={f} set={setC}
            frequencia={<Field label="Frequência"><select className="input" value={f.frequencia} onChange={set("frequencia")}>{FREQUENCIAS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>}
            valor={<Field label="Valor por sessão (R$)"><input className="input" inputMode="decimal" value={f.valor} onChange={set("valor")} /></Field>} />
          {clin && <Field label="Questionário"><select className="input" value={f.escala} onChange={set("escala")}><option value="PHQ-9">PHQ-9 (depressão)</option><option value="GAD-7">GAD-7 (ansiedade)</option></select></Field>}
          {editar ? (
            <div className="row wrap" style={{ gap: 10 }}>
              <button type="button" className="btn primary" disabled={!!pendencias(f)} onClick={() => act(() => api.patch(`/patients/${p.id}`, { ...f, nascimento: f.nascimento || null }), "Cadastro salvo.")}>Salvar cadastro</button>
              {pendencias(f) && <span className="small muted">{pendencias(f)}</span>}
            </div>
          ) : <p className="small muted">Pelo seu acesso, o cadastro é só para consulta.</p>}
        </div>
      </section>
      <section className="card col" style={{ gap: 14 }}>
        {clin && <div>
          <h2 className="h3" style={{ marginBottom: 8 }}>Anamnese</h2>
          {/* the questionário inicial's answers, with each question as the patient read it */}
          {an.length === 0 ? <p className="small muted">{p.questionario_inicial?.ativo
            ? "Ainda não respondida. O paciente responde o questionário inicial no acesso dele."
            : <>O questionário inicial está desligado. <a href="/configuracoes?aba=questionario" onClick={onLink("/configuracoes?aba=questionario")}>Configurações</a></>}</p> : (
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
          </div>
        )}
        {clin && (p.status === "ativo" ? (!alta ? <button type="button" className="btn" onClick={() => setAlta(true)}>Dar alta</button> : <AltaForm p={p} agora={ov?.agora ?? ""} onVoltar={() => setAlta(false)} />)
          : <button type="button" className="btn" onClick={() => act(() => api.patch(`/patients/${p.id}`, { status: "ativo" }), "Paciente de volta ao atendimento.")}>Retomar atendimento</button>)}
        <p className="tiny muted">Registro aberto em {parse(p.desde).toLocaleDateString("pt-BR")}.</p>
      </section>
    </div>
  );
}

/** The patient's own access, with its link always at hand: the invite still waiting (sent again as it is), a new one
 *  when it expired or got lost, and after the sign-up the address where the patient logs in. */
function AccessDrawer({ p, now, onClose }: { p: Patient; now: string; onClose: () => void }) {
  const act = useAction();
  const { ov } = useApp();
  const { data: l, reload } = useData<LinkAcesso>(`/patients/${p.id}/convite`);
  const [novo, setNovo] = useState(false);
  const [remover, setRemover] = useState(false);
  const a = p.acesso;
  const nome = first(p.nome);
  const gerar = async () => {
    if (await act(() => api.post(`/patients/${p.id}/convite`), "Link de convite criado.")) { setNovo(false); reload(); }
  };
  const link = l?.caminho ? enderecoPublico(l.slug, ov?.perfil.dominio, l.caminho) : "";
  // the consultório's own invite text (Configurações, Mensagens), with the link in place of {link}
  const msg = link && l ? (l.mensagem.includes("{link}") ? l.mensagem.replace("{link}", link) : `${l.mensagem} ${link}`) : "";
  // what waits after the account, said before the patient creates it
  const depois = [p.questionario_inicial?.ativo && p.questionario_inicial.perguntas.length > 0 ? "responde o questionário inicial" : "",
    p.contrato_pendente ? "lê e aceita o contrato" : ""].filter(Boolean);
  const estado = l?.estado ?? a.estado;
  return (
    <Drawer title={`Acesso de ${p.nome}`} sub="O paciente entra com e-mail e senha e vê só a própria clínica: sessões, sala de espera, tarefas, questionários e Pix." onClose={onClose}>
      {!l ? <Loading /> : estado === "ativo" ? (
        <>
          <div className="crisis">
            <b>Conta criada</b>
            <span>Entra com o e-mail {l.email ?? a.email}</span>
            <span className="small muted">Desde {a.criado_em ? dm(a.criado_em) : ""}{a.ultimo_acesso ? `, último acesso ${ago(a.ultimo_acesso, now)}` : ""}.</span>
          </div>
          <LinkDeAcesso titulo="Link para entrar" link={link} msg={msg} telefone={p.telefone}
            dica={`Abre a sua clínica já no formulário de entrar. Mande para ${nome} se o endereço se perdeu.`} />
          <p className="small muted">Se {nome} esqueceu a senha, remova o acesso e envie um convite novo. O prontuário e as sessões ficam.</p>
          {!remover ? <div><button type="button" className="btn danger" onClick={() => setRemover(true)}>Remover acesso</button></div> : (
            <div className="confirm"><span className="small">Remover o acesso de {p.nome}? A conta é apagada; o prontuário e as sessões ficam.</span>
              <div className="row"><button type="button" className="btn sm danger" onClick={async () => { if (await act(() => api.del(`/patients/${p.id}/acesso`), "Acesso removido.")) onClose(); }}>Remover acesso</button>
                <button type="button" className="btn sm ghost" onClick={() => setRemover(false)}>Voltar</button></div></div>
          )}
        </>
      ) : estado === "convidado" && link ? (
        <>
          <div className="crisis">
            <b>Convite enviado, ainda não usado</b>
            <span className="small muted">Vale até {l.expira_em ? `${dm(l.expira_em)} às ${hm(l.expira_em)}` : ""} e funciona uma vez.</span>
          </div>
          <LinkDeAcesso titulo="Link do convite" link={link} msg={msg} telefone={p.telefone}
            dica={`É o mesmo link enviado antes. Se ${nome} perdeu a mensagem, mande de novo.`} />
          {depois.length > 0 && <p className="small muted">Depois de criar a conta, {nome} {depois.join(" e ")}.</p>}
          {!novo ? <div><button type="button" className="btn" onClick={() => setNovo(true)}>Gerar link novo</button></div> : (
            <div className="confirm"><span className="small">Gerar um link novo? O link atual para de funcionar.</span>
              <div className="row"><button type="button" className="btn sm primary" onClick={gerar}>Gerar link novo</button>
                <button type="button" className="btn sm ghost" onClick={() => setNovo(false)}>Voltar</button></div></div>
          )}
        </>
      ) : (
        <>
          {estado === "vencido" && <p className="note small">O convite venceu em {l.expira_em ? dm(l.expira_em) : ""} sem ser usado. Gere um link novo e mande para {nome}.</p>}
          {estado !== "vencido" && <p className="small muted">Gere o link e mande para {nome}. Ao abrir, ele(a) vê a sua clínica (nome, foto, cores e a sua mensagem de boas-vindas) e cria a conta.{depois.length > 0 ? ` Depois, ${depois.join(" e ")}.` : ""}</p>}
          <div><button type="button" className="btn primary lg" onClick={gerar}>{estado === "vencido" ? "Gerar link novo" : "Gerar link de convite"}</button></div>
        </>
      )}
      <p className="tiny muted">{estado === "ativo" ? "" : "O texto do convite muda em Configurações, Mensagens. "}O link usa {ov?.perfil.dominio ? "o endereço da sua clínica" : `o endereço aberto agora (${location.host})`}.</p>
    </Drawer>
  );
}

/** One link to send: the address itself, "Copiar link" and the conversation on WhatsApp with the message ready. */
function LinkDeAcesso({ titulo, link, msg, telefone, dica }: { titulo: string; link: string; msg: string; telefone: string; dica: string }) {
  const [copiado, setCopiado] = useState(false);
  const caixa = useRef<HTMLDivElement>(null);
  const copiar = async () => {
    try { await navigator.clipboard.writeText(link); setCopiado(true); window.setTimeout(() => setCopiado(false), 2500); }
    catch { const el = caixa.current; if (el) { const r = document.createRange(); r.selectNodeContents(el); getSelection()?.removeAllRanges(); getSelection()?.addRange(r); } }
  };
  const zap = numeroWhatsapp(telefone);
  return (
    <div className="col" style={{ gap: 8 }}>
      <span className="small" style={{ fontWeight: 600 }}>{titulo}</span>
      <div className="code" ref={caixa}>{link}</div>
      <div className="row wrap">
        <button type="button" className="btn primary" onClick={copiar}><Copy size={15} />{copiado ? "Link copiado" : "Copiar link"}</button>
        {zap ? <a className="btn" href={linkWhatsapp(telefone, msg)} target="_blank" rel="noopener noreferrer"><Icone nome="contato-whatsapp" size={16} />Enviar pelo WhatsApp</a>
          : <button type="button" className="btn" disabled title="Falta o WhatsApp no cadastro"><Icone nome="contato-whatsapp" size={16} />Enviar pelo WhatsApp</button>}
      </div>
      <span className="tiny muted">{zap ? dica : `${dica} Para enviar pelo WhatsApp, coloque o número no cadastro.`}</span>
    </div>
  );
}

function Formulacao({ p }: { p: Patient }) {
  const act = useAction();
  const [f, setF] = useState<Record<string, string>>(() => ({ ...p.formulacao }));
  const mudou = p.config.formulacao.some((c) => (f[c.chave] ?? "") !== (p.formulacao[c.chave] ?? ""));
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
          <div className="row wrap">
            <button type="button" className="btn primary" disabled={!mudou} onClick={() => act(() => api.patch(`/patients/${p.id}`, { formulacao: f }), "Formulação salva.")}>Salvar formulação</button>
            {mudou && <span className="small muted">Alterações não salvas</span>}
          </div>
        </div>
      </section>
      <section className="card col" style={{ gap: 10 }}>
        <h2 className="h3">Como usar</h2>
        <p className="small muted">A formulação é só sua: o paciente não vê. Ela fica ao lado das evoluções e é revista quando o caso muda. Os campos seguem as predileções da sua abordagem.</p>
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

export function RegistroItem({ r, now, novo = true }: { r: Registro; now: string; novo?: boolean }) {
  return (
    <article className="reg">
      <div className="row wrap" style={{ gap: 8 }}><b>{r.nome}</b><span className="tiny muted">{ago(r.criado_em, now)}, {dm(r.criado_em)} às {hm(r.criado_em)}</span>{novo && !r.lido_em && <Chip tone="brand">Novo</Chip>}</div>
      <dl>{r.campos.map((c) => <div key={c.rotulo}><dt>{c.rotulo}</dt><dd>{c.valor}</dd></div>)}</dl>
    </article>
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
        <p className="small">Aqui aparece tudo o que {first(p.nome)} escreve no diário, pelo app no celular: os registros, o humor do dia e os comentários, na ordem em que chegaram, com as sessões marcadas entre eles.</p>
        <p className="small muted">O que {first(p.nome)} guardar só para si não chega aqui.</p>
        <p className="small muted">Quer algo específico? Envie uma tarefa na aba <a href={`/pacientes/${p.id}?aba=tarefas`} onClick={onLink(`/pacientes/${p.id}?aba=tarefas`)}>Tarefas e questionários</a>.</p>
      </section>
    </div>
  );
}
