import { useEffect, useId, useRef, useState } from "react";
import {
  CalendarClock, Check, CheckCircle2, ChevronLeft, ChevronRight, Copy, FileSignature, FolderInput, KeyRound, Lightbulb, Megaphone, MessageCircle,
  MessageSquareText, Pencil, Plus, Printer, Search, Trash2, TriangleAlert, UserPlus,
} from "lucide-react";
import { useAcesso, useApp } from "../../App";
import { api } from "../../lib/api";
import { MESES_LONGOS, first, plural } from "../../lib/format";
import { enderecoPublico } from "../../lib/marca";
import { onLink, useLocation } from "../../lib/router";
import { Chip, Drawer, ErrorBox, Field, Kpi, Loading, Vazio, recarregar, useAction, useAvisoAoSair, useConfirmar, useData, useToast } from "../../components/ui";
import { Abas, MensagemPronta, RiscoChip, useCatalogoOc } from "../../components/Ocupacional";
import {
  abrirFolha, dataBr, linkWhatsApp, mascaraCnpj, mascaraCpf, reais,
  type Cargo, type CatalogoOc, type Contrato, type Empresa as EmpresaT, type ExameMatriz, type Setor, type Solicitacao, type Sugestao, type TipoRisco,
  type TrabalhadorLinha, type Unidade,
} from "../../lib/oc";
import { MODELOS, PORTES, STATUS_EMPRESA, STATUS_TOM, UFS, erroCnpj, erroValor, foneBr, mascaraFone, lerValor, trocarEndereco, valorCampo } from "./Empresas";
import { NovoColaborador, TabelaColaboradores } from "./Colaboradores";
import "./empresas.css";
import "./gestao.css";

/** One client company: how its workers' exams are, and every part of it in a tab (?aba=): the workers, the register,
 *  the structure (units, sectors, functions and their risks), the PCMSO's exam matrix and the year's planning, the
 *  contract, the company's portal and what the clinic asked the company for. */

type Aba = "colaboradores" | "dados" | "estrutura" | "pcmso" | "contrato" | "portal" | "pedidos";
interface Convocacao { mensagem: string; telefone?: string | null; whatsapp?: string | null; convocados?: number }
const INSCRICAO: Record<EmpresaT["tipo_inscricao"], string> = { cnpj: "CNPJ", cpf: "CPF", caepf: "CAEPF", cno: "CNO" };
const semAcento = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

export default function Empresa({ id }: { id: number }) {
  const loc = useLocation();
  const acesso = useAcesso();
  const act = useAction();
  const { data: e, error, reload } = useData<EmpresaT>(`/oc/empresas/${id}`);
  const { data: cat, error: erroCat, reload: recarregarCat } = useCatalogoOc();
  const [conv, setConv] = useState<Convocacao | null>(null);
  const [propor, setPropor] = useState(false);
  const [vencimentos, setVencimentos] = useState(false);
  if (error && !e) return <ErrorBox msg={error} retry={reload} voltar={{ href: "/empresas", rotulo: "Ver as empresas" }} />;
  if (erroCat && !cat) return <ErrorBox msg={erroCat} retry={recarregarCat} />;
  if (!e || !cat) return <Loading />;

  const pode = {
    editar: acesso.pode("empresas_editar"), atend: acesso.pode("atend_editar"), pcmso: acesso.pode("pcmso"), pgr: acesso.pode("pgr"),
    financeiro: acesso.pode("financeiro_ver"), portal: acesso.pode("portal_empresas"), docs: acesso.pode("documentos_sst"),
    // the commercial proposal and the HR's expiry report (app/comercial.py checks the same switches)
    proposta: acesso.pode("empresas_editar") || acesso.pode("financeiro_cobrar"),
    // the report lists workers: without any active one (a proposal, a new client) it would come out empty
    vencimentos: (acesso.pode("empresas_ver") || acesso.pode("atend_editar")) && e.contagens.ativos > 0,
  };
  // still negotiating: the proposal is the header's first action
  const emProposta = e.status === "proposta" && pode.proposta;
  const s = e.situacoes;
  const abertos = e.solicitacoes.filter((x) => x.status !== "resolvida").length;
  const abas: [Aba, string, number?][] = [
    ["colaboradores", "Colaboradores", e.contagens.ativos], ["dados", "Dados"], ["estrutura", "Estrutura"], ["pcmso", "PCMSO"],
    ...(pode.financeiro || pode.editar ? [["contrato", "Contrato"] as [Aba, string]] : []),
    ...(pode.portal ? [["portal", "Portal da empresa"] as [Aba, string]] : []),
    ["pedidos", "Pedidos de dados", abertos],
  ];
  const aba = abas.find(([k]) => k === loc.params.get("aba"))?.[0] ?? "colaboradores";
  const precisam = s.vencido + s.pendente + s.vencendo + s.sem_aso;
  const lista = (sit: string) => `/colaboradores?empresa=${id}&situacao=${sit}`;
  // the header's button opens the tab of requests, with its text field ready (one place to ask, not two)
  const pedirDados = () => {
    trocarEndereco({ aba: "pedidos" });
    let tentativas = 0;
    const focar = () => {
      const t = document.getElementById("oce-novo-pedido");
      if (t) { t.scrollIntoView({ block: "center", behavior: "smooth" }); t.focus({ preventScroll: true }); }
      else if (++tentativas < 20) requestAnimationFrame(focar);
    };
    requestAnimationFrame(focar);
  };
  // only the message (previa): nobody is marked as convoked until it goes (ConvocacaoDrawer); nothing on the screen changes
  const convocar = async () => {
    const r = await act(() => api.post<Convocacao>(`/oc/empresas/${id}/convocar`, { previa: true }), undefined, []);
    if (r) setConv(r);
  };

  return (
    <>
      <header className="page-h oce-cab">
        <div className="t">
          <span className="contexto"><a href="/empresas" onClick={onLink("/empresas")}>Empresas</a></span>
          <h1>{e.nome}</h1>
          <span className="sub">
            {e.nome_fantasia && e.razao_social !== e.nome && <span>{e.razao_social}</span>}
            {e.inscricao_fmt && <span className="num">{INSCRICAO[e.tipo_inscricao] ?? "CNPJ"} {e.inscricao_fmt}</span>}
            <Chip tone={STATUS_TOM[e.status]}>{STATUS_EMPRESA[e.status]}</Chip>
            {e.grau_risco ? <Chip tone="outline">Grau de risco {e.grau_risco}</Chip> : <Chip tone="warn">Sem grau de risco</Chip>}
          </span>
        </div>
        <div className="oce-acoes">
          {emProposta && <button type="button" className="btn primary" onClick={() => setPropor(true)}><FileSignature size={16} aria-hidden />Proposta comercial</button>}
          {(pode.editar || pode.atend) && (
            <button type="button" className={`btn ${emProposta ? "" : "primary"}`} onClick={convocar} disabled={!precisam} title={precisam ? undefined : "Ninguém desta empresa precisa de exame agora."}>
              <Megaphone size={16} aria-hidden />Convocar quem precisa de exame
            </button>
          )}
          {pode.vencimentos && (
            <button type="button" className="btn" onClick={() => setVencimentos(true)}><CalendarClock size={16} aria-hidden />Relatório de vencimentos</button>
          )}
          {(pode.editar || pode.atend || pode.pcmso || pode.pgr) && (
            <button type="button" className="btn" onClick={pedirDados}><MessageSquareText size={16} aria-hidden />Pedir dados à empresa</button>
          )}
          {(pode.pcmso || pode.docs) && <button type="button" className="btn ghost" onClick={() => abrirFolha(`/oc/empresas/${id}/pcmso/documento`)}><Printer size={16} aria-hidden />Imprimir PCMSO</button>}
          {(pode.pgr || pode.docs) && <button type="button" className="btn ghost" onClick={() => abrirFolha(`/oc/empresas/${id}/pgr/documento`)}><Printer size={16} aria-hidden />Imprimir PGR</button>}
        </div>
      </header>

      <div className="kstrip oce-k5">
        <Kpi lead label="Colaboradores ativos" value={e.contagens.ativos}
          sub={s.afastado ? `${plural(s.afastado, "afastado", "afastados")} entre eles` : e.contagens.total > e.contagens.ativos ? `e ${plural(e.contagens.total - e.contagens.ativos, "desligado", "desligados")}` : "na empresa hoje"} />
        <Kpi label="Vencidos ou pendentes" value={s.vencido + s.pendente} bad={s.vencido + s.pendente > 0} sub="vencido, retorno, mudança ou demissional"
          href={lista("atencao")} onClick={onLink(lista("atencao"))} />
        <Kpi label="Vencem em breve" value={s.vencendo} sub="nos próximos 30 dias" href={lista("vencendo")} onClick={onLink(lista("vencendo"))} />
        <Kpi label="Sem ASO" value={s.sem_aso} sub="ainda sem o admissional" href={lista("sem_aso")} onClick={onLink(lista("sem_aso"))} />
        <Kpi label="Pedidos de exame" value={e.contagens.pedidos} bad={e.contagens.pedidos > 0} sub={`esperando a clínica · ${e.contagens.abertos} marcado(s)`}
          href="/atendimentos?aba=pedidos" onClick={onLink("/atendimentos?aba=pedidos")} />
      </div>

      <Abas rotulo="Partes da empresa" abas={abas} aba={aba} setAba={(k) => trocarEndereco({ aba: k === "colaboradores" ? null : k })} />
      <div role="tabpanel" aria-label={abas.find(([k]) => k === aba)?.[1]} className="col" style={{ gap: 18 }}>
        {aba === "colaboradores" && <AbaColaboradores e={e} />}
        {aba === "dados" && <AbaDados e={e} />}
        {aba === "estrutura" && <AbaEstrutura e={e} cat={cat} />}
        {aba === "pcmso" && <AbaPcmso e={e} cat={cat} />}
        {aba === "contrato" && <AbaContrato e={e} cat={cat} />}
        {aba === "portal" && <AbaPortal e={e} cat={cat} />}
        {aba === "pedidos" && <AbaPedidos e={e} />}
      </div>

      {conv && <ConvocacaoDrawer empresaId={id} conv={conv} onClose={() => setConv(null)} />}
      {propor && <PropostaDrawer e={e} onClose={() => setPropor(false)}
        conferir={(pode.financeiro || pode.editar) && aba !== "contrato" ? () => { setPropor(false); trocarEndereco({ aba: "contrato" }); } : undefined} />}
      {vencimentos && <VencimentosDrawer e={e} onClose={() => setVencimentos(false)} />}
    </>
  );
}

/* ================================================================ the convocation */
/** The convocation's message before it goes (POST .../convocar with previa): nothing is recorded while the person only
 *  reads it. Copying the text or opening it in WhatsApp counts as sending, and so does "Já mandei" for another channel:
 *  then the same call without previa marks each one as convoked. Closing the window leaves no trace. */
function ConvocacaoDrawer({ empresaId, conv, onClose }: { empresaId: number; conv: Convocacao; onClose: () => void }) {
  const toast = useToast();
  const [registrada, setRegistrada] = useState<number | null>(null);  // how many were marked, once sent
  const indo = useRef(false);
  const zap = conv.whatsapp ?? (conv.telefone ? linkWhatsApp(conv.telefone, conv.mensagem) : null);
  const pre = useRef<HTMLPreElement>(null);
  const registrar = async (antes = "") => {
    if (registrada !== null || indo.current) { if (antes) toast(antes); return; }
    indo.current = true;
    try {
      const r = await api.post<Convocacao>(`/oc/empresas/${empresaId}/convocar`, {});
      const n = r.convocados ?? conv.convocados ?? 0;
      setRegistrada(n);
      toast(`${antes ? `${antes} ` : ""}Convocação registrada: ${plural(n, "colaborador marcado como convocado", "colaboradores marcados como convocados")}.`);
      recarregar();
    } catch (e) {
      toast(`${antes ? `${antes} ` : ""}A convocação não foi registrada: ${(e as Error).message}`, true);
    } finally {
      indo.current = false;
    }
  };
  const copiar = async () => {
    try {
      await navigator.clipboard.writeText(conv.mensagem);
    } catch {
      // no clipboard here (an address without https): the text is selected, to copy by hand, and nothing is recorded yet
      const r = document.createRange();
      if (pre.current) { r.selectNodeContents(pre.current); getSelection()?.removeAllRanges(); getSelection()?.addRange(r); }
      toast("Não deu para copiar sozinho: o texto ficou selecionado. Copie, mande e toque em Já mandei.", true);
      return;
    }
    void registrar("Mensagem copiada.");
  };
  const titulo = conv.convocados ? `Convocação de ${plural(conv.convocados, "colaborador", "colaboradores")}` : "Convocação";
  return (
    <Drawer centro pequeno title={titulo} onClose={onClose} footer={<>
      <button type="button" className="btn ghost" onClick={onClose}>Fechar</button>
      <button type="button" className="btn" onClick={() => void copiar()}><Copy size={16} aria-hidden />Copiar</button>
      {zap && <a className="btn primary" href={zap} target="_blank" rel="noopener noreferrer" onClick={() => void registrar()}><MessageCircle size={16} aria-hidden />Abrir no WhatsApp</a>}
    </>}>
      <pre ref={pre} className="small" style={{ whiteSpace: "pre-wrap", font: "inherit", margin: 0, background: "var(--surface-2)", padding: 14, borderRadius: 8 }}>{conv.mensagem}</pre>
      {!zap && <p className="tiny muted" style={{ margin: 0 }}>Sem celular do contato cadastrado: copie e mande pelo canal que preferir.</p>}
      {registrada !== null ? (
        <p className="small row" role="status" style={{ margin: 0, gap: 8, color: "var(--ok)" }}>
          <CheckCircle2 size={16} aria-hidden style={{ flex: "none" }} />Convocação registrada: {plural(registrada, "colaborador marcado", "colaboradores marcados")} como convocado.
        </p>
      ) : (
        <div className="row wrap" style={{ gap: "6px 10px" }}>
          <span className="tiny muted">Ninguém é marcado como convocado só por abrir esta janela: ao copiar ou abrir no WhatsApp, a convocação fica registrada.
            Mandou por outro canal?</span>
          <button type="button" className="btn sm" onClick={() => void registrar()}><Check size={14} aria-hidden />Já mandei</button>
        </div>
      )}
    </Drawer>
  );
}

/* ================================================================ the proposal and the expiry report */
const VALIDADES = [15, 30, 60] as const;
const HORIZONTES = [30, 60, 90] as const;
/** "o CNPJ, o contato e o número de colaboradores". */
const juntar = (xs: string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(", ")} e ${xs[xs.length - 1]}` : xs[0] ?? "");

/** A few days to choose for a sheet (the proposal's validity, the report's horizon): a label over a row of radios (the
 *  arrows walk them, as every group of radios in Navid). */
function EscolhaDias({ rotulo, opcoes, valor, onChange }: { rotulo: string; opcoes: readonly number[]; valor: number; onChange: (d: number) => void }) {
  const id = useId();
  return (
    <div className="field gt-escolha">
      <span id={id}>{rotulo}</span>
      <div className="toggle-row" role="radiogroup" aria-labelledby={id}>
        {opcoes.map((d) => (
          <button key={d} type="button" role="radio" aria-checked={valor === d} className={`opt ${valor === d ? "on" : ""}`} onClick={() => onChange(d)}>{d} dias</button>
        ))}
      </div>
    </div>
  );
}

/** What would come out wrong in the proposal (app/comercial.proposta_html): a monthly model without its value goes out as
 *  "por exame", and the register's gaps go out blank or "a informar". */
function avisosProposta(e: EmpresaT): string[] {
  const c = e.contrato ?? {};
  const avisos: string[] = [];
  if (c.modelo === "por_vida" && !c.valor_vida) avisos.push("O contrato está como mensalidade por colaborador, mas sem o valor por colaborador: a proposta sai como cobrança por exame.");
  if (c.modelo === "fixo" && !c.valor_fixo) avisos.push("O contrato está como mensalidade fixa, mas sem o valor da mensalidade: a proposta sai como cobrança por exame.");
  const faltam = [!e.inscricao && "o CNPJ", !e.contato_nome && "o nome do contato", !e.contagens.ativos && !e.num_trabalhadores && "o número de colaboradores"]
    .filter((x): x is string => !!x);
  if (faltam.length) avisos.push(`${faltam.length > 1 ? "Faltam" : "Falta"} na aba Dados ${juntar(faltam)}: na proposta, ${faltam.length > 1 ? "ficam" : "fica"} em branco ou “a informar”.`);
  return avisos;
}

function Conferir({ avisos }: { avisos: string[] }) {
  if (!avisos.length) return null;
  return (
    <div className="gt-conferir">
      <b>Confira antes de mandar</b>
      <ul className="oce-pend">{avisos.map((a) => <li key={a}><TriangleAlert size={15} aria-hidden />{a}</li>)}</ul>
    </div>
  );
}

const abrirProposta = (id: number, dias: number) => abrirFolha(`/oc/empresas/${id}/proposta?validade=${dias}`);

/** The commercial proposal from the header (a company still negotiating): the validity, what to check, and it opens in a
 *  new tab to print or save as PDF. `conferir`: goes to the Contrato tab. */
function PropostaDrawer({ e, onClose, conferir }: { e: EmpresaT; onClose: () => void; conferir?: () => void }) {
  const [dias, setDias] = useState<number>(30);
  return (
    <Drawer centro pequeno title="Proposta comercial" sub={e.nome} onClose={onClose} footer={<>
      <button type="button" className="btn ghost" onClick={onClose}>Cancelar</button>
      <button type="button" className="btn primary" onClick={() => { abrirProposta(e.id, dias); onClose(); }}><FileSignature size={16} aria-hidden />Abrir a proposta</button>
    </>}>
      <p className="small" style={{ margin: 0 }}>A proposta sai do contrato desta empresa (o modelo de cobrança, os preços e os serviços) e da tabela de exames da clínica.
        Ela abre numa nova aba, para imprimir ou salvar em PDF e mandar à empresa.</p>
      <EscolhaDias rotulo="Validade da proposta" opcoes={VALIDADES} valor={dias} onChange={setDias} />
      <Conferir avisos={avisosProposta(e)} />
      {conferir && <div><button type="button" className="btn sm" onClick={conferir}>Conferir o contrato</button></div>}
    </Drawer>
  );
}

/** The proposal inside the Contrato tab, for any company: it uses the saved contract, so it waits for a pending save. */
function PropostaCartao({ e, sujo }: { e: EmpresaT; sujo: boolean }) {
  const [dias, setDias] = useState<number>(30);
  return (
    <section className="card col" style={{ gap: 12 }} aria-labelledby="gt-proposta-h">
      <div className="oce-secao-h">
        <div className="col">
          <h2 className="h3" id="gt-proposta-h">Proposta comercial</h2>
          <span className="small muted">O modelo de cobrança, os preços e os serviços deste contrato, com a tabela de exames da clínica, para mandar à empresa.
            Abre numa nova aba, para imprimir ou salvar em PDF.</span>
        </div>
      </div>
      <div className="gt-folha">
        <EscolhaDias rotulo="Validade da proposta" opcoes={VALIDADES} valor={dias} onChange={setDias} />
        <button type="button" className="btn" disabled={sujo} onClick={() => abrirProposta(e.id, dias)}><FileSignature size={16} aria-hidden />Abrir a proposta</button>
      </div>
      {sujo && <p className="small oce-erro" role="status" style={{ margin: 0 }}>Salve o contrato antes: a proposta sai do contrato salvo.</p>}
      <Conferir avisos={avisosProposta(e)} />
    </section>
  );
}

/** The expiry report for the company's HR (app/comercial.vencimentos_html): who is late, without the ASO or with an exam
 *  pending, and who expires in the next days. Only dates and situations: no exam result. */
function VencimentosDrawer({ e, onClose }: { e: EmpresaT; onClose: () => void }) {
  const [dias, setDias] = useState<number>(60);
  const s = e.situacoes;
  const hoje: [number, string, string, "bad" | "warn"][] = [
    [s.vencido + s.pendente, "vencido ou pendente", "vencidos ou pendentes", "bad"], [s.sem_aso, "sem ASO", "sem ASO", "warn"],
    [s.vencendo, "vence em 30 dias", "vencem em 30 dias", "warn"],
  ];
  const com = hoje.filter(([n]) => n > 0);
  return (
    <Drawer centro pequeno title="Relatório de vencimentos" sub={e.nome} onClose={onClose} footer={<>
      <button type="button" className="btn ghost" onClick={onClose}>Cancelar</button>
      <button type="button" className="btn primary" onClick={() => { abrirFolha(`/oc/empresas/${e.id}/vencimentos?dias=${dias}`); onClose(); }}>
        <CalendarClock size={16} aria-hidden />Abrir o relatório
      </button>
    </>}>
      <p className="small" style={{ margin: 0 }}>A lista para mandar ao RH da empresa: quem está com exame vencido, sem ASO ou com exame pendente (retorno, mudança de
        riscos, demissional) e quem vence no período. Só datas e situações, sem resultado de exame.</p>
      <EscolhaDias rotulo="Quem vence nos próximos" opcoes={HORIZONTES} valor={dias} onChange={setDias} />
      <div className="col" style={{ gap: 6 }}>
        <span className="tiny muted">Hoje, nesta empresa</span>
        {com.length ? <span className="gt-hoje">{com.map(([n, um, varios, tom]) => <Chip key={um} tone={tom}>{plural(n, um, varios)}</Chip>)}</span>
          : <span className="small">Ninguém vencido, pendente ou sem ASO. O relatório traz quem vence no período.</span>}
      </div>
      <p className="tiny muted" style={{ margin: 0 }}>Abre numa nova aba, para imprimir ou salvar em PDF.</p>
    </Drawer>
  );
}

/* ================================================================ colaboradores */
function AbaColaboradores({ e }: { e: EmpresaT }) {
  const acesso = useAcesso();
  const [desligados, setDesligados] = useState(false);
  const [busca, setBusca] = useState("");
  const [novo, setNovo] = useState(false);
  const { data, error, reload } = useData<{ trabalhadores: TrabalhadorLinha[] }>(`/oc/trabalhadores?empresa_id=${e.id}${desligados ? "&status=todos" : ""}`, 0, true);
  const termo = semAcento(busca.trim());
  const digitos = busca.replace(/\D/g, "");
  const linhas = (data?.trabalhadores ?? []).filter((t) => !termo || semAcento(`${t.nome} ${t.matricula} ${t.cargo} ${t.setor}`).includes(termo)
    || (digitos.length >= 3 && t.cpf_fmt.replace(/\D/g, "").includes(digitos)));
  const podeNovo = acesso.pode("empresas_editar") || acesso.pode("atend_editar");
  return (
    <section className="card flush" aria-label="Colaboradores da empresa">
      <div className="oce-barra">
        <div className="oce-filtros">
          <label className="search">
            <Search size={15} aria-hidden />
            <input className="input" type="search" placeholder="Nome, CPF, função ou setor" value={busca} onChange={(ev) => setBusca(ev.target.value)} aria-label="Buscar colaborador desta empresa" />
          </label>
          <label className="row small" style={{ gap: 8 }}>
            <input type="checkbox" checked={desligados} onChange={(ev) => setDesligados(ev.target.checked)} />Mostrar os desligados
          </label>
        </div>
        <div className="oce-acoes">
          <a className="btn sm ghost" href={`/colaboradores?empresa=${e.id}`} onClick={onLink(`/colaboradores?empresa=${e.id}`)}>Ver com os filtros de situação</a>
          {acesso.pode("empresas_editar") && <a className="btn sm" href={`/importar?empresa=${e.id}`} onClick={onLink(`/importar?empresa=${e.id}`)}><FolderInput size={14} aria-hidden />Importar planilha</a>}
          {podeNovo && <button type="button" className="btn sm primary" onClick={() => setNovo(true)}><UserPlus size={14} aria-hidden />Novo colaborador</button>}
        </div>
      </div>
      {error && !data ? <div style={{ padding: 16 }}><ErrorBox msg={error} retry={reload} /></div>
        : !data ? <Loading />
        : linhas.length === 0 ? (
          termo || digitos ? <Vazio compacto cena="colaboradores" titulo="Ninguém com essa busca" acao={<button type="button" className="btn sm" onClick={() => setBusca("")}>Limpar a busca</button>} />
            : (
              <Vazio compacto cena="colaboradores" titulo="Nenhum colaborador nesta empresa">
                Importe a planilha da empresa (a primeira linha com os títulos) ou cadastre um por um. Os setores e as funções que ainda não existem são criados.
                A empresa também pode cadastrar pelo portal dela.
              </Vazio>
            )
        ) : <TabelaColaboradores linhas={linhas} mostrarEmpresa={false} />}
      {novo && <NovoColaborador empresaId={e.id} fixa onClose={() => setNovo(false)} />}
    </section>
  );
}

/* ================================================================ dados */
interface FormDados {
  razao_social: string; nome_fantasia: string; tipo_inscricao: string; inscricao: string; cnae: string; grau_risco: string; atividade: string; porte: string;
  num_trabalhadores: string; cep: string; logradouro: string; numero: string; complemento: string; bairro: string; cidade: string; uf: string;
  telefone: string; email: string; contato_nome: string; contato_cargo: string; contato_telefone: string; contato_email: string; status: string;
  observacoes: string; med_nome: string; med_crm: string; med_uf: string; med_cpf: string; pgr_nome: string; pgr_conselho: string; pgr_registro: string;
  pgr_cpf: string;
}

function dadosDe(e: EmpresaT): FormDados {
  const m = e.medico_pcmso ?? {}, p = e.responsavel_pgr ?? {};
  return {
    razao_social: e.razao_social, nome_fantasia: e.nome_fantasia, tipo_inscricao: e.tipo_inscricao || "cnpj", inscricao: e.inscricao_fmt || e.inscricao,
    cnae: (e.cnae || "").replace(/^(\d{4})(\d)(\d{2})$/, "$1-$2/$3"), grau_risco: e.grau_risco ? String(e.grau_risco) : "", atividade: e.atividade, porte: e.porte,
    num_trabalhadores: e.num_trabalhadores === null || e.num_trabalhadores === undefined ? "" : String(e.num_trabalhadores),
    cep: (e.cep || "").replace(/^(\d{5})(\d{3})$/, "$1-$2"), logradouro: e.logradouro, numero: e.numero, complemento: e.complemento, bairro: e.bairro,
    cidade: e.cidade, uf: e.uf, telefone: foneBr(e.telefone), email: e.email, contato_nome: e.contato_nome, contato_cargo: e.contato_cargo,
    contato_telefone: foneBr(e.contato_telefone), contato_email: e.contato_email, status: e.status, observacoes: e.observacoes,
    med_nome: m.nome ?? "", med_crm: m.crm ?? "", med_uf: m.uf ?? "", med_cpf: m.cpf ? mascaraCpf(m.cpf) : "",
    pgr_nome: p.nome ?? "", pgr_conselho: p.conselho ?? "", pgr_registro: p.registro ?? "", pgr_cpf: p.cpf ? mascaraCpf(p.cpf) : "",
  };
}

const mascaraInscricao = (tipo: string, v: string) => (tipo === "cnpj" ? mascaraCnpj(v) : tipo === "cpf" ? mascaraCpf(v) : v.replace(/\D/g, "").slice(0, 14));

/** The company's register, the physician responsible for the PCMSO and who signs the PGR. Whoever only looks after the
 *  PCMSO or the PGR changes just their part. */
function AbaDados({ e }: { e: EmpresaT }) {
  const acesso = useAcesso();
  const act = useAction();
  const editar = acesso.pode("empresas_editar");
  const podeMed = editar || acesso.pode("pcmso");
  const podePgr = editar || acesso.pode("pgr");
  const atual = dadosDe(e);
  const chave = JSON.stringify(atual);
  const [base, setBase] = useState(atual);
  const [f, setF] = useState(atual);
  const sujo = JSON.stringify(f) !== JSON.stringify(base);
  useAvisoAoSair(sujo, true);
  // a CNPJ whose digits don't match says so under the field, once the person leaves it
  const [saiuInscr, setSaiuInscr] = useState(false);
  const erroInscr = saiuInscr && f.tipo_inscricao === "cnpj" ? erroCnpj(f.inscricao) : "";
  // the company changed elsewhere (another screen, someone else): the form follows while nothing is being edited here
  useEffect(() => { if (!sujo) { setBase(atual); setF(atual); } }, [chave]);  // eslint-disable-line react-hooks/exhaustive-deps
  const campo = (k: keyof FormDados) => ({
    value: f[k], onChange: (ev: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF({ ...f, [k]: ev.target.value }),
  });
  const erro = f.razao_social.trim().length < 2 ? "Escreva a razão social." : "";
  const salvar = async () => {
    if (erro || !sujo) return;
    const medico_pcmso = { nome: f.med_nome.trim(), crm: f.med_crm.trim(), uf: f.med_uf, cpf: f.med_cpf };
    const responsavel_pgr = { nome: f.pgr_nome.trim(), conselho: f.pgr_conselho.trim(), registro: f.pgr_registro.trim(), cpf: f.pgr_cpf };
    const corpo = editar ? {
      razao_social: f.razao_social.trim(), nome_fantasia: f.nome_fantasia.trim(), tipo_inscricao: f.tipo_inscricao, inscricao: f.inscricao, cnae: f.cnae,
      grau_risco: f.grau_risco ? Number(f.grau_risco) : null, atividade: f.atividade.trim(), porte: f.porte,
      num_trabalhadores: f.num_trabalhadores.trim() ? Number(f.num_trabalhadores) : null, cep: f.cep, logradouro: f.logradouro.trim(), numero: f.numero.trim(),
      complemento: f.complemento.trim(), bairro: f.bairro.trim(), cidade: f.cidade.trim(), uf: f.uf, telefone: f.telefone, email: f.email.trim(),
      contato_nome: f.contato_nome.trim(), contato_cargo: f.contato_cargo.trim(), contato_telefone: f.contato_telefone, contato_email: f.contato_email.trim(),
      status: f.status, observacoes: f.observacoes, medico_pcmso, responsavel_pgr,
    } : { ...(podeMed ? { medico_pcmso } : {}), ...(podePgr ? { responsavel_pgr } : {}) };
    const r = await act(() => api.patch<EmpresaT>(`/oc/empresas/${e.id}`, corpo), "Dados da empresa salvos.");
    if (r) { const novo = dadosDe(r); setBase(novo); setF(novo); }
  };
  const ninguem = !editar && !podeMed && !podePgr;

  return (
    <form className="col" style={{ gap: 18 }} onSubmit={(ev) => { ev.preventDefault(); void salvar(); }}>
      {!editar && <p className="note brand small">{ninguem ? "Aqui você vê o cadastro. Quem cadastra empresas muda os dados." : "Você muda só os responsáveis técnicos. O resto do cadastro fica com quem cadastra empresas."}</p>}
      <div className="grid g2" style={{ alignItems: "start" }}>
        <section className="card col" style={{ gap: 14 }}>
          <h2 className="h3">Identificação</h2>
          <fieldset className="oce-fs form" disabled={!editar}>
            <Field label="Razão social" obrigatorio><input className="input" {...campo("razao_social")} maxLength={160} /></Field>
            <Field label="Nome fantasia"><input className="input" {...campo("nome_fantasia")} maxLength={120} /></Field>
            <div className="two">
              <Field label="Inscrição">
                <select className="input" value={f.tipo_inscricao} onChange={(ev) => setF({ ...f, tipo_inscricao: ev.target.value, inscricao: mascaraInscricao(ev.target.value, f.inscricao) })}>
                  <option value="cnpj">CNPJ</option><option value="cpf">CPF (empregador pessoa física)</option><option value="caepf">CAEPF</option><option value="cno">CNO (obra)</option>
                </select>
              </Field>
              <Field label="Número" hint={erroInscr || undefined}><input className={`input num ${erroInscr ? "erro" : ""}`} value={f.inscricao} aria-invalid={!!erroInscr}
                onChange={(ev) => setF({ ...f, inscricao: mascaraInscricao(f.tipo_inscricao, ev.target.value) })} onBlur={() => setSaiuInscr(true)} autoComplete="off" /></Field>
            </div>
            <div className="two">
              <Field label="CNAE" hint="A atividade principal."><input className="input num" {...campo("cnae")} maxLength={12} autoComplete="off" /></Field>
              <Field label="Grau de risco (NR-4)" hint={e.grau_sugerido ? `Pelo CNAE, o mais comum é o grau ${e.grau_sugerido}. Confira no quadro I da NR-4.` : "Vazio: o Navid sugere pelo CNAE."}>
                <select className="input" {...campo("grau_risco")}>
                  <option value="">Sugerir pelo CNAE</option>
                  {[1, 2, 3, 4].map((g) => <option key={g} value={String(g)}>Grau {g}</option>)}
                </select>
              </Field>
            </div>
            <Field label="Atividade" hint="O que a empresa faz, em poucas palavras. Vai no PCMSO e no PGR."><textarea className="input" rows={2} {...campo("atividade")} maxLength={300} /></Field>
            <div className="two">
              <Field label="Porte">
                <select className="input" {...campo("porte")}>
                  <option value="">Não informado</option>
                  {Object.entries(PORTES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                </select>
              </Field>
              <Field label="Colaboradores (o que a empresa diz)" hint="Os cadastrados aqui são contados à parte."><input className="input num" type="number" min={0} {...campo("num_trabalhadores")} /></Field>
            </div>
            <Field label="Situação">
              <select className="input" {...campo("status")}>
                {Object.entries(STATUS_EMPRESA).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </select>
            </Field>
          </fieldset>
        </section>

        <section className="card col" style={{ gap: 14 }}>
          <h2 className="h3">Endereço e contato</h2>
          <fieldset className="oce-fs form" disabled={!editar}>
            <div className="two">
              <Field label="CEP"><input className="input num" inputMode="numeric" {...campo("cep")} maxLength={9} /></Field>
              <Field label="UF">
                <select className="input" {...campo("uf")}>
                  <option value="">—</option>
                  {UFS.map((u) => <option key={u} value={u}>{u}</option>)}
                </select>
              </Field>
            </div>
            <Field label="Logradouro"><input className="input" {...campo("logradouro")} maxLength={160} /></Field>
            <div className="two">
              <Field label="Número"><input className="input" {...campo("numero")} maxLength={20} /></Field>
              <Field label="Complemento"><input className="input" {...campo("complemento")} maxLength={80} /></Field>
            </div>
            <div className="two">
              <Field label="Bairro"><input className="input" {...campo("bairro")} maxLength={80} /></Field>
              <Field label="Cidade"><input className="input" {...campo("cidade")} maxLength={80} /></Field>
            </div>
            <div className="two">
              <Field label="Telefone da empresa"><input className="input num" inputMode="tel" value={f.telefone} onChange={(ev) => setF({ ...f, telefone: mascaraFone(ev.target.value) })} placeholder="(19) 3888-7766" /></Field>
              <Field label="E-mail da empresa"><input className="input" type="email" {...campo("email")} /></Field>
            </div>
            <h3 className="h3 oce-form-h">Quem fala pela empresa</h3>
            <div className="two">
              <Field label="Nome"><input className="input" {...campo("contato_nome")} maxLength={120} /></Field>
              <Field label="Cargo" hint="RH, SESMT, dono."><input className="input" {...campo("contato_cargo")} maxLength={80} /></Field>
            </div>
            <div className="two">
              <Field label="Celular" hint="A convocação para os exames sai por aqui."><input className="input num" inputMode="tel" value={f.contato_telefone} onChange={(ev) => setF({ ...f, contato_telefone: mascaraFone(ev.target.value) })} placeholder="(19) 99888-7766" /></Field>
              <Field label="E-mail"><input className="input" type="email" {...campo("contato_email")} /></Field>
            </div>
          </fieldset>
        </section>

        <section className="card col" style={{ gap: 14 }}>
          <h2 className="h3">Médico responsável pelo PCMSO</h2>
          <fieldset className="oce-fs form" disabled={!podeMed}>
            <Field label="Nome"><input className="input" {...campo("med_nome")} maxLength={120} /></Field>
            <div className="two">
              <Field label="CRM"><input className="input num" {...campo("med_crm")} maxLength={20} /></Field>
              <Field label="UF do CRM">
                <select className="input" {...campo("med_uf")}>
                  <option value="">—</option>
                  {UFS.map((u) => <option key={u} value={u}>{u}</option>)}
                </select>
              </Field>
            </div>
            <Field label="CPF" hint="Vai no eSocial (S-2220), como responsável pelo monitoramento.">
              <input className="input num" inputMode="numeric" value={f.med_cpf} onChange={(ev) => setF({ ...f, med_cpf: mascaraCpf(ev.target.value) })} autoComplete="off" />
            </Field>
          </fieldset>
        </section>

        <section className="card col" style={{ gap: 14 }}>
          <h2 className="h3">Responsável pelo PGR</h2>
          <fieldset className="oce-fs form" disabled={!podePgr}>
            <Field label="Nome"><input className="input" {...campo("pgr_nome")} maxLength={120} /></Field>
            <div className="two">
              <Field label="Conselho" hint="CREA, CRM, CRQ..."><input className="input" {...campo("pgr_conselho")} maxLength={20} /></Field>
              <Field label="Registro"><input className="input num" {...campo("pgr_registro")} maxLength={30} /></Field>
            </div>
            <Field label="CPF" hint="Vai no eSocial (S-2240), como responsável pelos registros ambientais.">
              <input className="input num" inputMode="numeric" value={f.pgr_cpf} onChange={(ev) => setF({ ...f, pgr_cpf: mascaraCpf(ev.target.value) })} autoComplete="off" />
            </Field>
          </fieldset>
        </section>
      </div>

      <section className="card col" style={{ gap: 10 }}>
        <h2 className="h3">Observações</h2>
        <fieldset className="oce-fs" disabled={!editar}>
          <Field label="Anotações da clínica sobre a empresa" hint="Só a equipe da clínica vê."><textarea className="input" rows={3} {...campo("observacoes")} maxLength={2000} /></Field>
        </fieldset>
      </section>

      {sujo && (
        <div className="card oce-fixo" role="region" aria-label="Salvar os dados da empresa">
          <span className="small grow">Você mudou os dados da empresa.</span>
          {erro && <span className="small oce-erro" role="alert">{erro}</span>}
          <button type="button" className="btn ghost" onClick={() => setF(base)}>Desfazer</button>
          <button type="submit" className="btn primary" disabled={!!erro}>Salvar</button>
        </div>
      )}
    </form>
  );
}

/* ================================================================ estrutura */
/** Units, sectors and functions, each function with its risks (as in the PGR) and the aptitudes its ASO states. */
function AbaEstrutura({ e, cat }: { e: EmpresaT; cat: CatalogoOc }) {
  const acesso = useAcesso();
  const podeUnidade = acesso.pode("empresas_editar");
  const podeSetor = podeUnidade || acesso.pode("pgr");
  const podeCargo = podeSetor || acesso.pode("pcmso");
  const [unidade, setUnidade] = useState<Unidade | "nova" | null>(null);
  const [setor, setSetor] = useState<Setor | "novo" | null>(null);
  const [cargo, setCargo] = useState<Cargo | "nova" | null>(null);
  const [riscos, setRiscos] = useState<Cargo | null>(null);
  const nomeSetor = (sid: number | null) => e.setores.find((x) => x.id === sid)?.nome ?? "";
  const nomeUnidade = (uid: number | null) => e.unidades.find((x) => x.id === uid)?.nome ?? "";
  return (
    <>
      <div className="grid g2" style={{ alignItems: "start" }}>
        <section className="card col" style={{ gap: 10 }} aria-labelledby="oce-unidades">
          <div className="oce-secao-h">
            <div className="col"><h2 className="h3" id="oce-unidades">Unidades</h2><span className="small muted">Filiais, lojas ou obras com colaboradores próprios.</span></div>
            {podeUnidade && <button type="button" className="btn sm" onClick={() => setUnidade("nova")}><Plus size={14} aria-hidden />Nova unidade</button>}
          </div>
          {e.unidades.length === 0 ? <p className="small muted">Sem unidades: a empresa funciona num endereço só.</p> : (
            <ul className="oce-lista">
              {e.unidades.map((u) => (
                <li key={u.id} className={u.ativa ? "" : "off"}>
                  <div className="col">
                    <span><b>{u.nome}</b>{!u.ativa && <> <Chip tone="outline">Inativa</Chip></>}</span>
                    <span className="tiny muted">{[u.inscricao ? mascaraCnpj(u.inscricao) : "", u.endereco, [u.cidade, u.uf].filter(Boolean).join("/")].filter(Boolean).join(" · ") || "Sem endereço"}</span>
                  </div>
                  {podeUnidade && <button type="button" className="btn sm ghost" onClick={() => setUnidade(u)} aria-label={`Editar a unidade ${u.nome}`}><Pencil size={14} aria-hidden />Editar</button>}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="card col" style={{ gap: 10 }} aria-labelledby="oce-setores">
          <div className="oce-secao-h">
            <div className="col"><h2 className="h3" id="oce-setores">Setores</h2><span className="small muted">Os ambientes de trabalho, como o PGR os descreve.</span></div>
            {podeSetor && <button type="button" className="btn sm" onClick={() => setSetor("novo")}><Plus size={14} aria-hidden />Novo setor</button>}
          </div>
          {e.setores.length === 0 ? <p className="small muted">Nenhum setor ainda. A importação de colaboradores também cria os setores da planilha.</p> : (
            <ul className="oce-lista">
              {e.setores.map((x) => (
                <li key={x.id} className={x.ativo ? "" : "off"}>
                  <div className="col">
                    <span><b>{x.nome}</b>{!x.ativo && <> <Chip tone="outline">Inativo</Chip></>}</span>
                    <span className="tiny muted">{[plural(x.trabalhadores, "colaborador", "colaboradores"), nomeUnidade(x.unidade_id)].filter(Boolean).join(" · ")}</span>
                    {x.descricao && <span className="tiny muted ellipsis" title={x.descricao}>{x.descricao}</span>}
                  </div>
                  {podeSetor && <button type="button" className="btn sm ghost" onClick={() => setSetor(x)} aria-label={`Editar o setor ${x.nome}`}><Pencil size={14} aria-hidden />Editar</button>}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      <section className="card col" style={{ gap: 12 }} aria-labelledby="oce-funcoes">
        <div className="oce-secao-h">
          <div className="col">
            <h2 className="h3" id="oce-funcoes">Funções</h2>
            <span className="small muted">Cada função com as atividades, os riscos que pedem controle médico e as aptidões que o ASO declara. Os exames de cada uma ficam na aba PCMSO.</span>
          </div>
          {podeCargo && <button type="button" className="btn sm primary" onClick={() => setCargo("nova")}><Plus size={14} aria-hidden />Nova função</button>}
        </div>
        {e.cargos.length === 0 ? (
          <Vazio compacto cena="colaboradores" titulo="Nenhuma função ainda">Cadastre as funções da empresa, ou importe os colaboradores: as funções da planilha são criadas.</Vazio>
        ) : (
          <div className="oce-cargos">
            {e.cargos.map((c) => (
              <article key={c.id} className={`oce-cargo ${c.ativo ? "" : "inativo"}`} aria-label={c.nome}>
                <div className="oce-secao-h">
                  <div className="col">
                    <span><b>{c.nome}</b>{!c.ativo && <> <Chip tone="outline">Inativa</Chip></>}</span>
                    <span className="tiny muted">{[nomeSetor(c.setor_id) || "Sem setor", c.cbo ? `CBO ${c.cbo}` : "", c.ghe ? `GHE ${c.ghe}` : "",
                      plural(c.trabalhadores, "colaborador", "colaboradores")].filter(Boolean).join(" · ")}</span>
                  </div>
                  {podeCargo && (
                    <div className="oce-acoes">
                      <button type="button" className="btn sm" onClick={() => setRiscos(c)}>Editar riscos</button>
                      <button type="button" className="btn sm ghost" onClick={() => setCargo(c)} aria-label={`Editar a função ${c.nome}`}><Pencil size={14} aria-hidden />Editar</button>
                    </div>
                  )}
                </div>
                {c.descricao ? <p className="small" style={{ whiteSpace: "pre-line" }}>{c.descricao}</p> : <p className="small faint">Sem a descrição das atividades: o PCMSO e o eSocial (S-2240) pedem.</p>}
                <div className="oce-chips" aria-label="Riscos">
                  {c.riscos.length ? c.riscos.map((r, i) => <RiscoChip key={r.id ?? i} tipo={r.tipo}>{r.agente}{r.intensidade ? ` (${r.intensidade})` : ""}</RiscoChip>)
                    : <span className="tiny oce-erro">Sem riscos cadastrados</span>}
                </div>
                {c.aptidoes.length > 0 && (
                  <div className="oce-chips" aria-label="Aptidões no ASO">
                    {c.aptidoes.map((a) => <Chip key={a} tone="outline">{cat.aptidoes[a] ?? a}</Chip>)}
                  </div>
                )}
              </article>
            ))}
          </div>
        )}
      </section>

      {unidade && <UnidadeDrawer empresaId={e.id} u={unidade === "nova" ? null : unidade} onClose={() => setUnidade(null)} />}
      {setor && <SetorDrawer e={e} s={setor === "novo" ? null : setor} onClose={() => setSetor(null)} />}
      {cargo && <CargoDrawer e={e} cat={cat} c={cargo === "nova" ? null : cargo} onClose={() => setCargo(null)} />}
      {riscos && <RiscosDrawer c={riscos} cat={cat} onClose={() => setRiscos(null)} />}
    </>
  );
}

/** The footer of the structure's windows: delete (when editing), cancel and save. */
function Rodape({ fid, pronto, rotulo, apagar, onClose }: { fid: string; pronto: boolean; rotulo: string; apagar?: () => void; onClose: () => void }) {
  return (
    <>
      {apagar && <button type="button" className="btn danger" onClick={apagar} style={{ marginRight: "auto" }}><Trash2 size={15} aria-hidden />Apagar</button>}
      <button type="button" className="btn ghost" onClick={onClose}>Cancelar</button>
      <button type="submit" form={fid} className="btn primary" disabled={!pronto}>{rotulo}</button>
    </>
  );
}

function UnidadeDrawer({ empresaId, u, onClose }: { empresaId: number; u: Unidade | null; onClose: () => void }) {
  const act = useAction();
  const confirmar = useConfirmar();
  const fid = useId();
  const ini = { nome: u?.nome ?? "", inscricao: u?.inscricao ?? "", endereco: u?.endereco ?? "", cidade: u?.cidade ?? "", uf: u?.uf ?? "", ativa: u ? !!u.ativa : true };
  const [f, setF] = useState(ini);
  const pronto = !!f.nome.trim();
  const salvar = async () => {
    if (!pronto) return;
    const corpo = { nome: f.nome.trim(), inscricao: f.inscricao, endereco: f.endereco.trim(), cidade: f.cidade.trim(), uf: f.uf, ...(u ? { ativa: f.ativa } : {}) };
    const ok = await act(() => (u ? api.patch(`/oc/unidades/${u.id}`, corpo) : api.post(`/oc/empresas/${empresaId}/unidades`, corpo)), u ? "Unidade atualizada." : "Unidade criada.");
    if (ok) onClose();
  };
  const apagar = async () => {
    if (!u || !(await confirmar({ titulo: `Apagar a unidade ${u.nome}?`, texto: "Só dá para apagar uma unidade sem colaboradores. Para guardar o histórico, desative.", confirmar: "Apagar", perigo: true }))) return;
    if (await act(() => api.del(`/oc/unidades/${u.id}`), "Unidade apagada.")) onClose();
  };
  return (
    <Drawer title={u ? u.nome : "Nova unidade"} onClose={onClose} sujo={JSON.stringify(f) !== JSON.stringify(ini)}
      footer={<Rodape fid={fid} pronto={pronto} rotulo={u ? "Salvar" : "Criar unidade"} apagar={u ? apagar : undefined} onClose={onClose} />}>
      <form id={fid} className="form" onSubmit={(ev) => { ev.preventDefault(); void salvar(); }}>
        <Field label="Nome" obrigatorio hint="Como a empresa chama: Matriz, Loja Centro, Obra Jardim."><input className="input" value={f.nome} onChange={(ev) => setF({ ...f, nome: ev.target.value })} autoFocus maxLength={120} /></Field>
        <Field label="CNPJ ou CNO" hint="O do estabelecimento ou da obra, só os números. Vai no eSocial.">
          <input className="input num" inputMode="numeric" value={f.inscricao} onChange={(ev) => setF({ ...f, inscricao: ev.target.value.replace(/\D/g, "").slice(0, 14) })} autoComplete="off" />
        </Field>
        <Field label="Endereço"><input className="input" value={f.endereco} onChange={(ev) => setF({ ...f, endereco: ev.target.value })} maxLength={200} /></Field>
        <div className="two">
          <Field label="Cidade"><input className="input" value={f.cidade} onChange={(ev) => setF({ ...f, cidade: ev.target.value })} maxLength={80} /></Field>
          <Field label="UF">
            <select className="input" value={f.uf} onChange={(ev) => setF({ ...f, uf: ev.target.value })}>
              <option value="">—</option>
              {UFS.map((x) => <option key={x} value={x}>{x}</option>)}
            </select>
          </Field>
        </div>
        {u && <label className="row small" style={{ gap: 8 }}><input type="checkbox" checked={f.ativa} onChange={(ev) => setF({ ...f, ativa: ev.target.checked })} />Unidade ativa</label>}
      </form>
    </Drawer>
  );
}

function SetorDrawer({ e, s, onClose }: { e: EmpresaT; s: Setor | null; onClose: () => void }) {
  const act = useAction();
  const confirmar = useConfirmar();
  const fid = useId();
  const ini = { nome: s?.nome ?? "", unidade_id: s?.unidade_id ? String(s.unidade_id) : "", descricao: s?.descricao ?? "", ativo: s ? !!s.ativo : true };
  const [f, setF] = useState(ini);
  const pronto = !!f.nome.trim();
  const salvar = async () => {
    if (!pronto) return;
    const corpo = { nome: f.nome.trim(), unidade_id: f.unidade_id ? Number(f.unidade_id) : null, descricao: f.descricao.trim(), ...(s ? { ativo: f.ativo } : {}) };
    const ok = await act(() => (s ? api.patch(`/oc/setores/${s.id}`, corpo) : api.post(`/oc/empresas/${e.id}/setores`, corpo)), s ? "Setor atualizado." : "Setor criado.");
    if (ok) onClose();
  };
  const apagar = async () => {
    if (!s || !(await confirmar({ titulo: `Apagar o setor ${s.nome}?`, texto: s.trabalhadores ? `Há ${plural(s.trabalhadores, "colaborador", "colaboradores")} neste setor: mude-os antes, ou desative o setor.` : "O setor sai da estrutura da empresa.", confirmar: "Apagar", perigo: true }))) return;
    if (await act(() => api.del(`/oc/setores/${s.id}`), "Setor apagado.")) onClose();
  };
  return (
    <Drawer title={s ? s.nome : "Novo setor"} onClose={onClose} sujo={JSON.stringify(f) !== JSON.stringify(ini)}
      footer={<Rodape fid={fid} pronto={pronto} rotulo={s ? "Salvar" : "Criar setor"} apagar={s ? apagar : undefined} onClose={onClose} />}>
      <form id={fid} className="form" onSubmit={(ev) => { ev.preventDefault(); void salvar(); }}>
        <Field label="Nome" obrigatorio><input className="input" value={f.nome} onChange={(ev) => setF({ ...f, nome: ev.target.value })} autoFocus maxLength={120} /></Field>
        {e.unidades.length > 0 && (
          <Field label="Unidade">
            <select className="input" value={f.unidade_id} onChange={(ev) => setF({ ...f, unidade_id: ev.target.value })}>
              <option value="">Todas ou nenhuma</option>
              {e.unidades.map((u) => <option key={u.id} value={String(u.id)}>{u.nome}</option>)}
            </select>
          </Field>
        )}
        <Field label="Descrição do ambiente" hint="Como é o lugar: área, máquinas, iluminação, ventilação. Vai no PGR.">
          <textarea className="input" rows={4} value={f.descricao} onChange={(ev) => setF({ ...f, descricao: ev.target.value })} maxLength={2000} />
        </Field>
        {s && <label className="row small" style={{ gap: 8 }}><input type="checkbox" checked={f.ativo} onChange={(ev) => setF({ ...f, ativo: ev.target.checked })} />Setor ativo</label>}
      </form>
    </Drawer>
  );
}

function CargoDrawer({ e, cat, c, onClose }: { e: EmpresaT; cat: CatalogoOc; c: Cargo | null; onClose: () => void }) {
  const act = useAction();
  const confirmar = useConfirmar();
  const fid = useId();
  const ini = { nome: c?.nome ?? "", setor_id: c?.setor_id ? String(c.setor_id) : "", cbo: c?.cbo ?? "", ghe: c?.ghe ?? "", descricao: c?.descricao ?? "",
    aptidoes: c?.aptidoes ?? [], ativo: c ? !!c.ativo : true };
  const [f, setF] = useState(ini);
  const pronto = !!f.nome.trim();
  const salvar = async () => {
    if (!pronto) return;
    const corpo = { nome: f.nome.trim(), setor_id: f.setor_id ? Number(f.setor_id) : null, cbo: f.cbo, ghe: f.ghe.trim(), descricao: f.descricao.trim(), aptidoes: f.aptidoes,
      ...(c ? { ativo: f.ativo } : {}) };
    const ok = await act(() => (c ? api.patch(`/oc/cargos/${c.id}`, corpo) : api.post(`/oc/empresas/${e.id}/cargos`, corpo)), c ? "Função atualizada." : "Função criada.");
    if (ok) onClose();
  };
  const apagar = async () => {
    if (!c || !(await confirmar({ titulo: `Apagar a função ${c.nome}?`, texto: c.trabalhadores ? `Há ${plural(c.trabalhadores, "colaborador", "colaboradores")} nesta função: mude-os antes, ou desative a função.` : "Os riscos e os exames do PCMSO dela também saem.", confirmar: "Apagar", perigo: true }))) return;
    if (await act(() => api.del(`/oc/cargos/${c.id}`), "Função apagada.")) onClose();
  };
  const marcar = (k: string, sim: boolean) => setF({ ...f, aptidoes: sim ? [...f.aptidoes, k] : f.aptidoes.filter((x) => x !== k) });
  return (
    <Drawer centro title={c ? c.nome : "Nova função"} sub={c ? undefined : "Os riscos você põe depois, em Editar riscos."} onClose={onClose} sujo={JSON.stringify(f) !== JSON.stringify(ini)}
      footer={<Rodape fid={fid} pronto={pronto} rotulo={c ? "Salvar" : "Criar função"} apagar={c ? apagar : undefined} onClose={onClose} />}>
      <form id={fid} className="form" onSubmit={(ev) => { ev.preventDefault(); void salvar(); }}>
        <div className="two">
          <Field label="Nome da função" obrigatorio><input className="input" value={f.nome} onChange={(ev) => setF({ ...f, nome: ev.target.value })} autoFocus maxLength={120} /></Field>
          <Field label="Setor">
            <select className="input" value={f.setor_id} onChange={(ev) => setF({ ...f, setor_id: ev.target.value })}>
              <option value="">Sem setor</option>
              {e.setores.map((x) => <option key={x.id} value={String(x.id)}>{x.nome}</option>)}
            </select>
          </Field>
        </div>
        <div className="two">
          <Field label="CBO" hint="Os 6 números da Classificação Brasileira de Ocupações.">
            <input className="input num" inputMode="numeric" value={f.cbo} onChange={(ev) => setF({ ...f, cbo: ev.target.value.replace(/\D/g, "").slice(0, 6) })} autoComplete="off" />
          </Field>
          <Field label="GHE" hint="Grupo homogêneo de exposição, se o PGR usa."><input className="input" value={f.ghe} onChange={(ev) => setF({ ...f, ghe: ev.target.value })} maxLength={60} /></Field>
        </div>
        <Field label="Descrição das atividades" hint="O que a pessoa faz no dia a dia, como a empresa descreve. Vai no PCMSO e no eSocial (S-2240).">
          <textarea className="input" rows={4} value={f.descricao} onChange={(ev) => setF({ ...f, descricao: ev.target.value })} maxLength={3000} />
        </Field>
        <fieldset className="oce-grupo">
          <legend>Aptidões que o ASO declara</legend>
          <p className="tiny muted" style={{ marginBottom: 4 }}>Marque as atividades específicas desta função que a norma pede no ASO.</p>
          <div className="oce-marcar">
            {Object.entries(cat.aptidoes).map(([k, l]) => (
              <label key={k}><input type="checkbox" checked={f.aptidoes.includes(k)} onChange={(ev) => marcar(k, ev.target.checked)} />{l}</label>
            ))}
          </div>
        </fieldset>
        {c && <label className="row small" style={{ gap: 8 }}><input type="checkbox" checked={f.ativo} onChange={(ev) => setF({ ...f, ativo: ev.target.checked })} />Função ativa</label>}
      </form>
    </Drawer>
  );
}

interface LinhaRisco { tipo: TipoRisco; agente: string; fonte: string; intensidade: string; tabela24: string; pgr_risco_id: number | null }
const EXEMPLO_RISCO: Record<TipoRisco, string> = {
  fisico: "Ruído contínuo", quimico: "Tolueno", biologico: "Material biológico", ergonomico: "Postura em pé por longos períodos", acidente: "Trabalho em altura",
  psicossocial: "Metas e pressão por resultado", ausencia: "",
};

/** The function's risks that ask for medical control, one line each: they go on the ASO and choose the PCMSO's exams. */
function RiscosDrawer({ c, cat, onClose }: { c: Cargo; cat: CatalogoOc; onClose: () => void }) {
  const act = useAction();
  const fid = useId();
  const ini: LinhaRisco[] = c.riscos.map((r) => ({ tipo: r.tipo, agente: r.agente, fonte: r.fonte ?? "", intensidade: r.intensidade ?? "", tabela24: r.tabela24 ?? "",
    pgr_risco_id: r.pgr_risco_id ?? null }));
  const [linhas, setLinhas] = useState<LinhaRisco[]>(ini);
  const mudar = (i: number, d: Partial<LinhaRisco>) => setLinhas(linhas.map((x, j) => (j === i ? { ...x, ...d } : x)));
  const faltaAgente = linhas.some((r) => r.tipo !== "ausencia" && !r.agente.trim());
  const misturado = linhas.some((r) => r.tipo === "ausencia") && linhas.some((r) => r.tipo !== "ausencia");
  const salvar = async () => {
    if (faltaAgente) return;
    const riscos = linhas.map((r) => ({ ...r, agente: r.agente.trim(), fonte: r.fonte.trim(), intensidade: r.intensidade.trim() }));
    if (await act(() => api.put(`/oc/cargos/${c.id}/riscos`, { riscos }), "Riscos da função salvos.")) onClose();
  };
  return (
    <Drawer centro title={`Riscos de ${c.nome}`} sub="Os riscos que pedem controle médico, como estão no PGR. Eles vão no ASO e decidem os exames do PCMSO."
      onClose={onClose} sujo={JSON.stringify(linhas) !== JSON.stringify(ini)}
      footer={<>
        <button type="button" className="btn ghost" onClick={onClose}>Cancelar</button>
        <button type="submit" form={fid} className="btn primary" disabled={faltaAgente}>Salvar riscos</button>
      </>}>
      <form id={fid} className="col" style={{ gap: 12 }} onSubmit={(ev) => { ev.preventDefault(); void salvar(); }}>
        {linhas.length === 0 && <p className="small muted">Nenhum risco ainda. Sem exposição, use “Ausência de risco”: o eSocial pede que isso fique dito.</p>}
        {linhas.map((r, i) => (
          <div key={i} className="oce-risco" role="group" aria-label={`Risco ${i + 1}`}>
            <Field label="Tipo">
              <select className="input" value={r.tipo} onChange={(ev) => mudar(i, { tipo: ev.target.value as TipoRisco })}>
                {cat.tipos_risco.map((t) => <option key={t.chave} value={t.chave}>{t.nome}</option>)}
              </select>
            </Field>
            <Field label={r.tipo === "ausencia" ? "Agente (opcional)" : "Agente ou fator de risco"}>
              <input className="input" value={r.agente} onChange={(ev) => mudar(i, { agente: ev.target.value })} placeholder={EXEMPLO_RISCO[r.tipo] ? `Ex.: ${EXEMPLO_RISCO[r.tipo]}` : undefined} maxLength={160} />
            </Field>
            <button type="button" className="icon-btn" aria-label={`Tirar o risco ${i + 1}`} onClick={() => setLinhas(linhas.filter((_, j) => j !== i))}><Trash2 size={17} /></button>
            {r.tipo !== "ausencia" && (
              <div className="oce-risco-mais">
                <Field label="Fonte ou atividade"><input className="input" value={r.fonte} onChange={(ev) => mudar(i, { fonte: ev.target.value })} placeholder="Ex.: prensa, cabine de pintura" maxLength={200} /></Field>
                <Field label="Intensidade ou concentração"><input className="input" value={r.intensidade} onChange={(ev) => mudar(i, { intensidade: ev.target.value })} placeholder="Ex.: 88 dB(A)" maxLength={120} /></Field>
              </div>
            )}
            {r.pgr_risco_id && <span className="tiny muted" style={{ gridColumn: "1 / -1" }}>Veio do inventário de riscos do PGR.</span>}
          </div>
        ))}
        <div className="row wrap">
          <button type="button" className="btn sm" onClick={() => setLinhas([...linhas, { tipo: "fisico", agente: "", fonte: "", intensidade: "", tabela24: "", pgr_risco_id: null }])}>
            <Plus size={14} aria-hidden />Adicionar risco
          </button>
          {linhas.length === 0 && (
            <button type="button" className="btn sm ghost" onClick={() => setLinhas([{ tipo: "ausencia", agente: "", fonte: "", intensidade: "", tabela24: "", pgr_risco_id: null }])}>
              Ausência de risco
            </button>
          )}
        </div>
        {faltaAgente && <p className="tiny oce-erro" role="status">Escreva o agente de cada risco (só a ausência de risco fica sem).</p>}
        {misturado && <p className="tiny muted">“Ausência de risco” junto com outros riscos não combina: tire uma das duas coisas.</p>}
      </form>
    </Drawer>
  );
}

/* ================================================================ pcmso */
interface SugestoesResp { sugestoes: Sugestao[]; periodicidade_clinica: number; regra: string }
interface Plano { ano: number; meses: { mes: number; exames: Record<string, number>; total: number }[] }
const REGRA_NR7 = "NR-7: exame clínico a cada 12 meses para expostos a riscos que pedem controle médico, a cada 24 para os demais.";

/** The PCMSO's exam matrix of each function and the year's planning. The physician responsible decides; the Navid
 *  suggests from the risks and says where each suggestion comes from. */
function AbaPcmso({ e, cat }: { e: EmpresaT; cat: CatalogoOc }) {
  const acesso = useAcesso();
  const editavel = acesso.pode("pcmso");
  const veSugestoes = editavel || acesso.pode("pgr") || acesso.pode("empresas_ver");
  const primeiro = e.cargos[0]?.id;
  // the rule of the clinical exam is the same for every function: the answer of the first one says it
  const { data: sug0 } = useData<SugestoesResp>(veSugestoes && primeiro ? `/oc/cargos/${primeiro}/sugestoes` : null);
  const med = e.medico_pcmso ?? {};
  return (
    <>
      <section className="card col" style={{ gap: 12 }} aria-labelledby="oce-matriz-h">
        <div className="oce-secao-h">
          <div className="col">
            <h2 className="h3" id="oce-matriz-h">Exames de cada função</h2>
            <span className="small muted">Em que exame ocupacional cada exame complementar entra, e de quanto em quanto tempo no periódico. O médico responsável pelo PCMSO decide; o Navid sugere pelos riscos e mostra a fonte.</span>
          </div>
          <span className="small">{med.nome ? <>Responsável: <b>{med.nome}</b>{med.crm ? `, CRM ${med.crm}${med.uf ? `/${med.uf}` : ""}` : ""}</> : <Chip tone="warn">Sem médico responsável (aba Dados)</Chip>}</span>
        </div>
        <p className="small"><b>Exame clínico periódico.</b> <span className="muted">{sug0?.regra ?? REGRA_NR7} O médico pode definir outro intervalo para a função.</span></p>
        {!editavel && <p className="note brand small">Só quem cuida do PCMSO muda a matriz. Aqui você vê o que está valendo.</p>}
        {e.cargos.length === 0 ? (
          <Vazio compacto cena="exames" titulo="Nenhuma função ainda">Cadastre as funções e os riscos de cada uma na aba Estrutura. Depois, a matriz de exames fica aqui.</Vazio>
        ) : (
          <div className="oce-cargos">
            {e.cargos.map((c) => (
              <MatrizCargo key={`${c.id}:${c.periodicidade_clinica}:${JSON.stringify(c.exames)}`} c={c} cat={cat} editavel={editavel} setor={e.setores.find((x) => x.id === c.setor_id)?.nome ?? ""} />
            ))}
          </div>
        )}
      </section>
      {(acesso.pode("pcmso") || acesso.pode("empresas_ver")) && <Planejamento empresaId={e.id} />}
    </>
  );
}

type LinhaMatriz = Pick<ExameMatriz, "exame" | "admissional" | "periodico_meses" | "retorno" | "mudanca" | "demissional" | "observacao">;
const linhaMatriz = (x: LinhaMatriz): LinhaMatriz => ({ exame: x.exame, admissional: !!x.admissional, periodico_meses: Number(x.periodico_meses) || 0,
  retorno: !!x.retorno, mudanca: !!x.mudanca, demissional: !!x.demissional, observacao: x.observacao ?? "" });

/** "Admissional · a cada 12 meses · demissional": when a suggested exam comes in. */
function quando(s: Pick<Sugestao, "admissional" | "periodico_meses" | "retorno" | "mudanca" | "demissional">): string {
  const p = [s.admissional && "admissional", s.periodico_meses ? `periódico a cada ${s.periodico_meses} meses` : "fora do periódico", s.mudanca && "mudança de riscos",
    s.retorno && "retorno", s.demissional && "demissional"].filter(Boolean).join(" · ");
  return p.charAt(0).toUpperCase() + p.slice(1);
}

/** Where a suggestion comes from, the norm it cites (the part before the colon) in bold: what is NR and what is usual practice. */
function Fonte({ texto }: { texto: string }) {
  const i = texto.indexOf(":");
  const norma = i > 0 && i < 48 && /^(NR|CLT|Portaria|Lei|Decreto|Resolução)\b/i.test(texto);
  return <p className="oce-fonte">{norma ? <><b>{texto.slice(0, i)}:</b>{texto.slice(i + 1)}</> : texto}</p>;
}

function MatrizCargo({ c, cat, editavel, setor }: { c: Cargo; cat: CatalogoOc; editavel: boolean; setor: string }) {
  const act = useAction();
  const inicial = () => ({ exames: c.exames.map(linhaMatriz), per: c.periodicidade_clinica ? String(c.periodicidade_clinica) : "" });
  const [m, setM] = useState(inicial);
  const [base, setBase] = useState(inicial);
  const [sug, setSug] = useState<SugestoesResp | null>(null);
  const [erroSug, setErroSug] = useState("");
  const [marcadas, setMarcadas] = useState<string[]>([]);
  const [buscando, setBuscando] = useState(false);
  const [novo, setNovo] = useState("");
  const sujo = JSON.stringify(m) !== JSON.stringify(base);
  useAvisoAoSair(sujo, true);
  const expostos = c.riscos.some((r) => r.tipo !== "ausencia");
  const padrao = expostos ? 12 : 24;
  const nomes = Object.fromEntries(cat.exames.map((x) => [x.chave, x.nome]));
  const tem = (k: string) => m.exames.some((x) => x.exame === k);
  const disponiveis = cat.exames.filter((x) => x.ativo && x.chave !== "clinico" && !tem(x.chave));
  const mudar = (i: number, d: Partial<LinhaMatriz>) => setM({ ...m, exames: m.exames.map((x, j) => (j === i ? { ...x, ...d } : x)) });
  const adicionar = (k: string) => {
    if (!k || tem(k)) return;
    setM({ ...m, exames: [...m.exames, { exame: k, admissional: true, periodico_meses: 12, retorno: false, mudanca: true, demissional: false, observacao: "" }] });
    setNovo("");
  };
  const sugerir = async () => {
    setBuscando(true);
    setErroSug("");
    try {
      const r = await api.get<SugestoesResp>(`/oc/cargos/${c.id}/sugestoes`);
      setSug(r);
      setMarcadas(r.sugestoes.filter((x) => !tem(x.exame)).map((x) => x.exame));
    } catch (err) {
      setErroSug((err as Error).message);
    } finally {
      setBuscando(false);
    }
  };
  const usar = () => {
    if (!sug) return;
    const novas = sug.sugestoes.filter((x) => marcadas.includes(x.exame) && !tem(x.exame)).map((x) => linhaMatriz({ ...x, observacao: "" }));
    setM({ ...m, exames: [...m.exames, ...novas] });
    setSug(null);
  };
  const perN = m.per.trim() ? Number(m.per) : null;
  const erroPer = perN !== null && !(Number.isInteger(perN) && perN >= 1 && perN <= 60) ? "O exame clínico: de 1 a 60 meses." : "";
  const salvar = async () => {
    if (erroPer) return;
    if (await act(() => api.put(`/oc/cargos/${c.id}/exames`, { exames: m.exames, periodicidade_clinica: perN }), `Exames de ${c.nome} salvos.`)) setBase(m);
  };
  const sim = (v: boolean, rotulo: string) => (v ? <><Check size={16} aria-hidden /><span className="sr-only">{rotulo}: sim</span></> : <span className="faint" aria-label={`${rotulo}: não`}>—</span>);
  const caixa = (i: number, k: "admissional" | "retorno" | "mudanca" | "demissional", rotulo: string) => (
    editavel ? <input type="checkbox" checked={m.exames[i][k]} onChange={(ev) => mudar(i, { [k]: ev.target.checked })} aria-label={`${rotulo}: ${nomes[m.exames[i].exame] ?? m.exames[i].exame}`} />
      : sim(m.exames[i][k], rotulo)
  );

  return (
    <article className="oce-cargo" aria-label={`Exames de ${c.nome}`}>
      <div className="oce-secao-h">
        <div className="col">
          <b>{c.nome}</b>
          <span className="tiny muted">{[setor, plural(c.trabalhadores, "colaborador", "colaboradores"), plural(m.exames.length, "exame complementar", "exames complementares")].filter(Boolean).join(" · ")}</span>
        </div>
        <div className="oce-chips">
          {c.riscos.length ? c.riscos.map((r, i) => <RiscoChip key={r.id ?? i} tipo={r.tipo}>{r.agente}</RiscoChip>) : <span className="tiny oce-erro">Sem riscos cadastrados</span>}
        </div>
      </div>
      <div className="table-scroll">
        <table className="t oce-matriz">
          <thead>
            <tr><th>Exame</th><th className="c">Admissional</th><th className="c">Periódico (meses)</th><th className="c">Retorno</th><th className="c">Mudança de riscos</th>
              <th className="c">Demissional</th>{editavel && <th><span className="sr-only">Tirar</span></th>}</tr>
          </thead>
          <tbody>
            <tr>
              <td><b className="small">Exame clínico</b><span className="oce-sub tiny muted">Em todo exame ocupacional</span></td>
              <td className="c">{sim(true, "Admissional")}</td>
              <td className="c">
                {editavel ? <input className="input num" type="number" min={1} max={60} value={m.per} placeholder={String(padrao)} onChange={(ev) => setM({ ...m, per: ev.target.value })}
                  aria-label="Meses do exame clínico periódico (vazio: a regra da NR-7)" />
                  : <span className="num">{m.per || padrao}</span>}
              </td>
              <td className="c">{sim(true, "Retorno")}</td><td className="c">{sim(true, "Mudança de riscos")}</td><td className="c">{sim(true, "Demissional")}</td>
              {editavel && <td />}
            </tr>
            {m.exames.map((x, i) => (
              <tr key={x.exame}>
                <td className="small">{nomes[x.exame] ?? x.exame}</td>
                <td className="c">{caixa(i, "admissional", "Admissional")}</td>
                <td className="c">
                  {editavel ? <input className="input num" type="number" min={0} max={60} value={x.periodico_meses}
                    onChange={(ev) => mudar(i, { periodico_meses: Math.max(0, Math.min(60, Math.round(Number(ev.target.value) || 0))) })}
                    aria-label={`Meses do periódico: ${nomes[x.exame] ?? x.exame} (0: não entra)`} />
                    : x.periodico_meses ? <span className="num">{x.periodico_meses}</span> : <span className="faint">não entra</span>}
                </td>
                <td className="c">{caixa(i, "retorno", "Retorno")}</td>
                <td className="c">{caixa(i, "mudanca", "Mudança de riscos")}</td>
                <td className="c">{caixa(i, "demissional", "Demissional")}</td>
                {editavel && (
                  <td className="r"><button type="button" className="icon-btn" aria-label={`Tirar ${nomes[x.exame] ?? x.exame}`} onClick={() => setM({ ...m, exames: m.exames.filter((_, j) => j !== i) })}><Trash2 size={16} /></button></td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="tiny muted">
        {m.per ? `Exame clínico a cada ${m.per} meses, definido para esta função.` : `Exame clínico pela NR-7: a cada ${padrao} meses (${expostos ? "a função tem riscos que pedem controle médico" : "sem riscos que peçam controle médico"}).`}
        {" "}No periódico, 0 meses quer dizer que o exame não entra.
      </p>
      {erroPer && <p className="tiny oce-erro" role="alert">{erroPer}</p>}

      {editavel && (
        <div className="row wrap" style={{ gap: 8 }}>
          <select className="input" style={{ width: "auto", maxWidth: 320 }} value={novo} onChange={(ev) => adicionar(ev.target.value)} aria-label={`Adicionar exame a ${c.nome}`}>
            <option value="">Adicionar exame…</option>
            {disponiveis.map((x) => <option key={x.chave} value={x.chave}>{x.nome}</option>)}
          </select>
          <button type="button" className="btn sm" onClick={sugerir} disabled={buscando}><Lightbulb size={14} aria-hidden />{buscando ? "Buscando…" : "Sugerir exames"}</button>
          <span className="grow" />
          {sujo && <button type="button" className="btn sm ghost" onClick={() => setM(base)}>Desfazer</button>}
          <button type="button" className="btn sm primary" onClick={salvar} disabled={!sujo || !!erroPer}>Salvar exames</button>
        </div>
      )}
      {erroSug && <p className="tiny oce-erro" role="alert">{erroSug}</p>}

      {sug && (
        <div className="col" style={{ gap: 8 }} role="region" aria-label={`Sugestões de exames para ${c.nome}`}>
          <b className="small">Sugestões pelos riscos e pelas aptidões de {c.nome}</b>
          {sug.sugestoes.length === 0 ? (
            <p className="small muted">Nenhuma sugestão: os riscos cadastrados não pedem exames além do clínico. Confira se os riscos da função estão completos na aba Estrutura.</p>
          ) : (
            <ul className="oce-sugestoes">
              {sug.sugestoes.map((x) => {
                const ja = tem(x.exame);
                return (
                  <li key={x.exame} className={ja ? "ja" : ""}>
                    <input type="checkbox" id={`sug-${c.id}-${x.exame}`} disabled={ja} checked={ja || marcadas.includes(x.exame)} style={{ marginTop: 3 }}
                      onChange={(ev) => setMarcadas(ev.target.checked ? [...marcadas, x.exame] : marcadas.filter((k) => k !== x.exame))} />
                    <div className="col" style={{ gap: 4, minWidth: 0 }}>
                      <label htmlFor={`sug-${c.id}-${x.exame}`} className="small" style={{ fontWeight: 600, cursor: ja ? "default" : "pointer" }}>
                        {x.nome}{ja && <> <Chip tone="outline">Já está na matriz</Chip></>}
                      </label>
                      <span className="tiny muted">{quando(x)}</span>
                      <span className="oce-chips">{x.motivos.map((mo) => <Chip key={mo} tone="brand">{mo}</Chip>)}</span>
                      {x.fontes.map((fo) => <Fonte key={fo} texto={fo} />)}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          <div className="row wrap" style={{ gap: 8 }}>
            {sug.sugestoes.some((x) => !tem(x.exame)) && (
              <button type="button" className="btn sm primary" disabled={!marcadas.length} onClick={usar}>Pôr na matriz{marcadas.length ? ` (${marcadas.length})` : ""}</button>
            )}
            <button type="button" className="btn sm ghost" onClick={() => setSug(null)}>Fechar as sugestões</button>
          </div>
          <p className="tiny muted">O que vem de uma NR é norma; o resto é prática usual e fica a critério do médico responsável pelo PCMSO. Os intervalos entram como sugeridos: ajuste antes de salvar.</p>
        </div>
      )}
    </article>
  );
}

/** The exams the year will bring, month by month, from today's due dates: to agree the dates with the company. */
function Planejamento({ empresaId }: { empresaId: number }) {
  const [ano, setAno] = useState<number | null>(null);
  const { data, error, reload } = useData<Plano>(`/oc/empresas/${empresaId}/pcmso/planejamento${ano ? `?ano=${ano}` : ""}`, 0, true);
  const hoje = new Date();
  const atual = ano ?? data?.ano ?? hoje.getFullYear();
  const total = data?.meses.reduce((n, x) => n + x.total, 0) ?? 0;
  return (
    <section className="card col" style={{ gap: 12 }} aria-labelledby="oce-plano-h">
      <div className="oce-secao-h">
        <div className="col">
          <h2 className="h3" id="oce-plano-h">Planejamento do ano</h2>
          <span className="small muted">Os exames previstos mês a mês, pelos vencimentos de hoje. Ajuda a combinar as datas com a empresa.</span>
        </div>
        <div className="row" style={{ gap: 4 }} role="group" aria-label="Ano">
          <button type="button" className="icon-btn" aria-label="Ano anterior" onClick={() => setAno(atual - 1)}><ChevronLeft size={18} /></button>
          <b className="num" aria-live="polite">{atual}</b>
          <button type="button" className="icon-btn" aria-label="Próximo ano" onClick={() => setAno(atual + 1)}><ChevronRight size={18} /></button>
        </div>
      </div>
      {error && !data ? <ErrorBox msg={error} retry={reload} /> : !data ? <Loading /> : total === 0 ? (
        <p className="small muted">Nenhum exame previsto em {data.ano}. Os periódicos aparecem aqui depois do primeiro ASO de cada colaborador.</p>
      ) : (
        <div className="table-scroll">
          <table className="t oce-plano">
            <thead><tr><th>Mês</th><th className="r">Exames</th><th>Os que mais vencem</th></tr></thead>
            <tbody>
              {data.meses.map((x) => {
                const top = Object.entries(x.exames).sort((a, b) => b[1] - a[1]);
                const agora = data.ano === hoje.getFullYear() && x.mes === hoje.getMonth() + 1;
                return (
                  <tr key={x.mes} className={agora ? "agora" : ""}>
                    <td>{MESES_LONGOS[x.mes - 1].replace(/^./, (l) => l.toUpperCase())}{agora && <span className="sr-only"> (este mês)</span>}</td>
                    <td className="r num">{x.total || <span className="faint">—</span>}</td>
                    <td className="small">{top.slice(0, 3).map(([n, k]) => `${n} (${k})`).join(", ")}{top.length > 3 ? `, e mais ${top.length - 3}` : ""}</td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot><tr><td><b>Total</b></td><td className="r num"><b>{total}</b></td><td /></tr></tfoot>
          </table>
        </div>
      )}
    </section>
  );
}

/* ================================================================ contrato */
interface ServicoForm { descricao: string; valor: string; competencia: string; recorrente: boolean }
interface FormContrato {
  modelo: string; valor_vida: string; valor_fixo: string; exames_inclusos: boolean; dia_vencimento: string; inicio: string; fim: string;
  precos: Record<string, string>; servicos: ServicoForm[]; esocial: boolean; observacoes: string;
}

function contratoDe(c: Contrato): FormContrato {
  return {
    modelo: c.modelo ?? "por_exame", valor_vida: valorCampo(c.valor_vida), valor_fixo: valorCampo(c.valor_fixo), exames_inclusos: !!c.exames_inclusos,
    dia_vencimento: String(c.dia_vencimento ?? 10), inicio: c.inicio ?? "", fim: c.fim ?? "",
    precos: Object.fromEntries(Object.entries(c.precos ?? {}).map(([k, v]) => [k, valorCampo(v)])),
    servicos: (c.servicos ?? []).map((x) => ({ descricao: x.descricao, valor: valorCampo(x.valor), competencia: x.competencia ?? "", recorrente: !!x.recorrente })),
    esocial: c.esocial !== false, observacoes: c.observacoes ?? "",
  };
}

/** How the company pays: the model, the prices of each exam for it, the one-off services and whether the clinic sends
 *  its eSocial. Whoever sees the finances but does not edit companies reads it. */
function AbaContrato({ e, cat }: { e: EmpresaT; cat: CatalogoOc }) {
  const act = useAction();
  const acesso = useAcesso();
  const editar = acesso.pode("empresas_editar");
  // the proposal: on top while the company is still negotiating, at the end once it is a client
  const proposta = editar || acesso.pode("financeiro_cobrar");
  const atual = contratoDe(e.contrato ?? {});
  const chave = JSON.stringify(atual);
  const [base, setBase] = useState(atual);
  const [f, setF] = useState(atual);
  const sujo = JSON.stringify(f) !== JSON.stringify(base);
  useAvisoAoSair(sujo, true);
  useEffect(() => { if (!sujo) { setBase(atual); setF(atual); } }, [chave]);  // eslint-disable-line react-hooks/exhaustive-deps
  const mensal = f.modelo === "por_vida" || f.modelo === "fixo";
  const exames = cat.exames.filter((x) => x.ativo || f.precos[x.chave]);
  const dia = Number(f.dia_vencimento);
  const erros = [
    f.modelo === "por_vida" && erroValor(f.valor_vida) ? "o valor por colaborador" : "",
    f.modelo === "fixo" && erroValor(f.valor_fixo) ? "o valor da mensalidade" : "",
    !(Number.isInteger(dia) && dia >= 1 && dia <= 28) ? "o dia do vencimento (1 a 28)" : "",
    f.inicio && f.fim && f.fim < f.inicio ? "o fim do contrato (antes do início)" : "",
    Object.values(f.precos).some((v) => erroValor(v)) ? "os preços por exame" : "",
    f.servicos.some((x) => erroValor(x.valor)) ? "o valor dos serviços" : "",
  ].filter(Boolean);
  const erro = erros.length ? `Confira ${erros.join(", ")}.` : "";
  const mudarServ = (i: number, d: Partial<ServicoForm>) => setF({ ...f, servicos: f.servicos.map((x, j) => (j === i ? { ...x, ...d } : x)) });
  const salvar = async () => {
    if (erro || !sujo) return;
    const contrato = {
      modelo: f.modelo, valor_vida: lerValor(f.valor_vida), valor_fixo: lerValor(f.valor_fixo), exames_inclusos: f.exames_inclusos, dia_vencimento: dia,
      inicio: f.inicio || null, fim: f.fim || null,
      precos: Object.fromEntries(Object.entries(f.precos).filter(([, v]) => v.trim()).map(([k, v]) => [k, lerValor(v)])),
      servicos: f.servicos.filter((x) => x.descricao.trim()).map((x) => ({ descricao: x.descricao.trim(), valor: lerValor(x.valor) ?? 0, competencia: x.competencia, recorrente: x.recorrente })),
      esocial: f.esocial, observacoes: f.observacoes,
    };
    const r = await act(() => api.patch<EmpresaT>(`/oc/empresas/${e.id}`, { contrato }), "Contrato salvo.");
    if (r) { const novo = contratoDe(r.contrato ?? {}); setBase(novo); setF(novo); }
  };

  return (
    <form className="col" style={{ gap: 18 }} onSubmit={(ev) => { ev.preventDefault(); void salvar(); }}>
      {!editar && <p className="note brand small">Aqui você vê o contrato. Quem cadastra empresas muda os valores.</p>}
      {proposta && e.status === "proposta" && <PropostaCartao e={e} sujo={sujo} />}
      <div className="grid g2" style={{ alignItems: "start" }}>
        <section className="card col" style={{ gap: 14 }}>
          <h2 className="h3">Como a empresa paga</h2>
          <fieldset className="oce-fs form" disabled={!editar}>
            <Field label="Modelo">
              <select className="input" value={f.modelo} onChange={(ev) => setF({ ...f, modelo: ev.target.value })}>
                {Object.entries(MODELOS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </select>
            </Field>
            {f.modelo === "por_vida" && (
              <Field label="Valor por colaborador ativo (R$)" hint="Cobrado todo mês por cada colaborador ativo.">
                <input className="input num" inputMode="decimal" value={f.valor_vida} onChange={(ev) => setF({ ...f, valor_vida: ev.target.value })} placeholder="35,00" />
                {erroValor(f.valor_vida) && <span className="tiny oce-erro">{erroValor(f.valor_vida)}</span>}
              </Field>
            )}
            {f.modelo === "fixo" && (
              <Field label="Valor da mensalidade (R$)">
                <input className="input num" inputMode="decimal" value={f.valor_fixo} onChange={(ev) => setF({ ...f, valor_fixo: ev.target.value })} placeholder="800,00" />
                {erroValor(f.valor_fixo) && <span className="tiny oce-erro">{erroValor(f.valor_fixo)}</span>}
              </Field>
            )}
            {mensal && (
              <label className="row small" style={{ gap: 8, alignItems: "flex-start" }}>
                <input type="checkbox" checked={f.exames_inclusos} onChange={(ev) => setF({ ...f, exames_inclusos: ev.target.checked })} style={{ marginTop: 3 }} />
                <span>Os exames estão inclusos na mensalidade<span className="oce-sub tiny muted">Desmarcado, cada exame feito entra na fatura pelo preço dele.</span></span>
              </label>
            )}
            <div className="two">
              <Field label="Dia do vencimento da fatura"><input className="input num" type="number" min={1} max={28} value={f.dia_vencimento} onChange={(ev) => setF({ ...f, dia_vencimento: ev.target.value })} /></Field>
              <span aria-hidden />
            </div>
            <div className="two">
              <Field label="Início do contrato"><input className="input" type="date" value={f.inicio} onChange={(ev) => setF({ ...f, inicio: ev.target.value })} /></Field>
              <Field label="Fim do contrato" hint="Vazio: sem data para acabar."><input className="input" type="date" value={f.fim} onChange={(ev) => setF({ ...f, fim: ev.target.value })} /></Field>
            </div>
            <label className="row" style={{ gap: 10, alignItems: "flex-start" }}>
              <input type="checkbox" className="switch" checked={f.esocial} onChange={(ev) => setF({ ...f, esocial: ev.target.checked })} />
              <span className="col" style={{ gap: 1 }}>
                <span className="small">A clínica envia o eSocial desta empresa</span>
                <span className="tiny muted">Os eventos de SST (S-2220 e S-2240) entram na fila de eSocial da clínica. Desligado, a empresa ou a contabilidade envia.</span>
              </span>
            </label>
            <Field label="Observações do contrato"><textarea className="input" rows={2} value={f.observacoes} onChange={(ev) => setF({ ...f, observacoes: ev.target.value })} maxLength={1000} /></Field>
          </fieldset>
        </section>

        <section className="card col" style={{ gap: 12 }}>
          <div className="oce-secao-h">
            <div className="col">
              <h2 className="h3">Serviços avulsos</h2>
              <span className="small muted">Laudos, visitas técnicas, treinamentos. Recorrente entra em toda fatura a partir do mês; sem recorrência, só na fatura do mês escolhido.</span>
            </div>
          </div>
          <fieldset className="oce-fs" disabled={!editar} style={{ gap: 10 }}>
            {f.servicos.length === 0 && <p className="small muted">Nenhum serviço avulso.</p>}
            {f.servicos.map((x, i) => (
              <div key={i} className="oce-cargo" role="group" aria-label={`Serviço ${i + 1}`} style={{ padding: 12, gap: 8 }}>
                <div className="row" style={{ gap: 8, alignItems: "flex-end" }}>
                  <div className="grow"><Field label="Descrição"><input className="input" value={x.descricao} onChange={(ev) => mudarServ(i, { descricao: ev.target.value })} maxLength={160} /></Field></div>
                  {editar && <button type="button" className="icon-btn" aria-label={`Tirar o serviço ${i + 1}`} onClick={() => setF({ ...f, servicos: f.servicos.filter((_, j) => j !== i) })}><Trash2 size={16} /></button>}
                </div>
                <div className="form"><div className="two">
                  <Field label="Valor (R$)">
                    <input className="input num" inputMode="decimal" value={x.valor} onChange={(ev) => mudarServ(i, { valor: ev.target.value })} />
                    {erroValor(x.valor) && <span className="tiny oce-erro">{erroValor(x.valor)}</span>}
                  </Field>
                  <Field label="Mês"><input className="input" type="month" value={x.competencia} onChange={(ev) => mudarServ(i, { competencia: ev.target.value })} /></Field>
                </div></div>
                <label className="row small" style={{ gap: 8 }}><input type="checkbox" checked={x.recorrente} onChange={(ev) => mudarServ(i, { recorrente: ev.target.checked })} />Recorrente (todo mês)</label>
              </div>
            ))}
            {editar && (
              <div><button type="button" className="btn sm" onClick={() => setF({ ...f, servicos: [...f.servicos, { descricao: "", valor: "", competencia: "", recorrente: false }] })}>
                <Plus size={14} aria-hidden />Adicionar serviço
              </button></div>
            )}
          </fieldset>
        </section>
      </div>

      <section className="card flush" aria-labelledby="oce-precos-h">
        <div className="oce-secao-h">
          <div className="col">
            <h2 className="h3" id="oce-precos-h">Preços por exame</h2>
            <span className="small muted">Vazio: vale o preço da tabela da clínica.{mensal && f.exames_inclusos ? " Com os exames inclusos na mensalidade, os preços não entram na fatura." : ""}</span>
          </div>
        </div>
        <fieldset className="oce-fs" disabled={!editar}>
          <div className="table-scroll">
            <table className="t oce-t">
              <thead><tr><th>Exame</th><th className="r">Tabela da clínica</th><th>Preço para esta empresa</th></tr></thead>
              <tbody>
                {exames.map((x) => {
                  const v = f.precos[x.chave] ?? "";
                  return (
                    <tr key={x.chave}>
                      <td className="small">{x.nome}<span className="oce-sub tiny muted">{cat.grupos[x.grupo] ?? ""}{x.ativo ? "" : " · fora das listas"}</span></td>
                      <td className="r num small">{reais(x.preco)}</td>
                      <td>
                        <input className="input num" inputMode="decimal" style={{ maxWidth: 150 }} value={v} placeholder={valorCampo(x.preco)} aria-label={`Preço de ${x.nome} para esta empresa`}
                          onChange={(ev) => setF({ ...f, precos: { ...f.precos, [x.chave]: ev.target.value } })} />
                        {erroValor(v) && <span className="oce-sub tiny oce-erro">{erroValor(v)}</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </fieldset>
      </section>

      {proposta && e.status !== "proposta" && <PropostaCartao e={e} sujo={sujo} />}

      {sujo && (
        <div className="card oce-fixo" role="region" aria-label="Salvar o contrato">
          <span className="small grow">Você mudou o contrato.</span>
          {erro && <span className="small oce-erro" role="alert">{erro}</span>}
          <button type="button" className="btn ghost" onClick={() => setF(base)}>Desfazer</button>
          <button type="submit" className="btn primary" disabled={!!erro}>Salvar contrato</button>
        </div>
      )}
    </form>
  );
}

/* ================================================================ portal */
interface AcessoPortal {
  id: number; nome: string; email: string; cargo: string; master: boolean; ativo: boolean; permissoes: string[]; setores: number[]; unidades: number[];
  areas: string[]; pendente: boolean; convite_expira: string | null; ultimo_acesso: string | null; convidado_por: string;
}
interface ConviteEmpresa { id: number; token: string; slug: string; caminho: string; expira_em: string; mensagem: string }
const PERM_CURTA: Record<string, string> = {
  colaboradores_ver: "ver colaboradores", colaboradores_editar: "cadastrar colaboradores", exames_solicitar: "pedir exames", asos_ver: "ASOs",
  documentos_ver: "documentos de SST", financeiro_ver: "faturas", acessos: "criar acessos",
};
// as app/portal_empresa.py DEPENDE: who registers workers or asks for exams also sees the workers
const DEPENDE: Record<string, string> = { colaboradores_editar: "colaboradores_ver", exames_solicitar: "colaboradores_ver" };

/** The company's own logins to its portal: the first is the master, who creates the others. */
function AbaPortal({ e, cat }: { e: EmpresaT; cat: CatalogoOc }) {
  const { ov } = useApp();
  const act = useAction();
  const confirmar = useConfirmar();
  const { data, error, reload } = useData<{ acessos: AcessoPortal[]; permissoes: Record<string, string> }>(`/oc/empresas/${e.id}/acessos`);
  const [liberar, setLiberar] = useState(false);
  const [convite, setConvite] = useState<{ r: ConviteEmpresa; nome: string; telefone: string } | null>(null);
  const telefones = useRef<Record<number, string>>({});   // the phones typed on this visit, for a new link later
  const agora = ov?.agora ?? new Date().toISOString();
  const novoLink = async (a: AcessoPortal) => {
    const r = await act(() => api.post<ConviteEmpresa>(`/oc/empresa-acessos/${a.id}/convite`, {}), "Link novo criado. O anterior parou de valer.");
    if (r) setConvite({ r, nome: a.nome, telefone: telefones.current[a.id] ?? "" });
  };
  const remover = async (a: AcessoPortal) => {
    if (!(await confirmar({ titulo: `Tirar o acesso de ${first(a.nome)}?`, texto: "A pessoa sai do portal e a conta é apagada; o e-mail fica livre. Para só pausar, desligue o acesso.",
      confirmar: "Tirar o acesso", perigo: true }))) return;
    await act(() => api.del(`/oc/empresa-acessos/${a.id}`), "Acesso removido.");
  };
  const ativar = (a: AcessoPortal, sim: boolean) =>
    act(() => api.patch(`/oc/empresa-acessos/${a.id}`, { ativo: sim }), sim ? `Acesso de ${first(a.nome)} ligado.` : `Acesso de ${first(a.nome)} desligado: a pessoa saiu do portal.`);
  const resumo = (a: AcessoPortal) => {
    if (a.master) return "Tudo do portal, e cria os outros acessos";
    const s = a.permissoes.map((p) => PERM_CURTA[p] ?? data?.permissoes[p] ?? p).join(", ");
    return s ? s.charAt(0).toUpperCase() + s.slice(1) : "Nenhuma área";
  };

  return (
    <section className="card col" style={{ gap: 12 }} aria-labelledby="oce-portal-h">
      <div className="oce-secao-h">
        <div className="col">
          <h2 className="h3" id="oce-portal-h">Portal da empresa</h2>
          <span className="small muted">Quem da empresa entra no portal para cadastrar colaboradores, pedir exames e baixar os ASOs e os documentos.</span>
        </div>
        <button type="button" className="btn sm primary" onClick={() => setLiberar(true)}><KeyRound size={14} aria-hidden />Liberar acesso</button>
      </div>
      <p className="note brand small">A empresa só vê se cada colaborador está apto ou inapto, nunca o resultado dos exames.</p>
      {error && !data ? <ErrorBox msg={error} retry={reload} /> : !data ? <Loading /> : data.acessos.length === 0 ? (
        <Vazio compacto cena="portal-empresa" titulo="Ninguém da empresa no portal ainda">
          Libere o primeiro acesso para quem cuida dos colaboradores na empresa. Ele é o master e cria os acessos dos outros, cada um com as suas áreas.
        </Vazio>
      ) : (
        <ul className="oce-lista">
          {data.acessos.map((a) => {
            const vencido = a.pendente && !!a.convite_expira && a.convite_expira < agora;
            return (
              <li key={a.id} className={a.ativo ? "" : "off"}>
                <div className="col">
                  <span className="oce-chips">
                    <b>{a.nome}</b>
                    {a.master && <Chip tone="brand">Master</Chip>}
                    {a.pendente && <Chip tone="warn">{vencido ? "Link vencido" : "Convite pendente"}</Chip>}
                    {!a.ativo && <Chip tone="outline">Desligado</Chip>}
                  </span>
                  <span className="small muted ellipsis">{[a.email, a.cargo].filter(Boolean).join(" · ")}</span>
                  <span className="tiny muted">{resumo(a)}. {a.master || !a.areas.length ? "A empresa toda." : `Só: ${a.areas.join(", ")}.`}</span>
                  <span className="tiny faint">{a.ultimo_acesso ? `Último acesso em ${dataBr(a.ultimo_acesso)}` : a.pendente ? (vencido ? "O link venceu antes de a pessoa criar a senha: gere um novo." : `O link vale até ${dataBr(a.convite_expira)}.`) : "Ainda não entrou"}</span>
                </div>
                <div className="oce-li-acoes">
                  <label className="row small" style={{ gap: 8 }}>
                    <input type="checkbox" className="switch" checked={a.ativo} onChange={(ev) => void ativar(a, ev.target.checked)} aria-label={`Acesso de ${a.nome} ligado`} />
                    {a.ativo ? "Ligado" : "Desligado"}
                  </label>
                  <button type="button" className="btn sm" onClick={() => novoLink(a)}>{a.pendente ? "Novo link" : "Link para senha nova"}</button>
                  <button type="button" className="btn sm ghost" onClick={() => remover(a)}>Remover</button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {liberar && data && (
        <LiberarAcesso e={e} cat={cat} temMaster={data.acessos.some((a) => a.master)} onClose={() => setLiberar(false)}
          onConvite={(r, nome, telefone) => { telefones.current[r.id] = telefone; setLiberar(false); setConvite({ r, nome, telefone }); }} />
      )}
      {convite && (
        <MensagemPronta titulo={`Convite de ${first(convite.nome)}`} telefone={convite.telefone} onClose={() => setConvite(null)}
          mensagem={convite.r.mensagem.replace("{link}", enderecoPublico(convite.r.slug, ov?.perfil.dominio, convite.r.caminho))} />
      )}
    </section>
  );
}

function LiberarAcesso({ e, cat, temMaster, onClose, onConvite }: {
  e: EmpresaT; cat: CatalogoOc; temMaster: boolean; onClose: () => void; onConvite: (r: ConviteEmpresa, nome: string, telefone: string) => void;
}) {
  const act = useAction();
  const fid = useId();
  const ini = { nome: "", email: "", cargo: "", telefone: "", master: !temMaster, permissoes: ["colaboradores_ver", "exames_solicitar", "asos_ver"], setores: [] as number[], unidades: [] as number[] };
  const [f, setF] = useState(ini);
  const pronto = f.nome.trim().length >= 3 && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(f.email.trim());
  const marcarPerm = (k: string, sim: boolean) => {
    let ps = sim ? [...f.permissoes, k] : f.permissoes.filter((x) => x !== k);
    if (sim && DEPENDE[k]) ps.push(DEPENDE[k]);
    if (!sim) ps = ps.filter((x) => DEPENDE[x] !== k);   // turning off what others need turns those off too
    setF({ ...f, permissoes: Array.from(new Set(ps)) });
  };
  const marcarArea = (campo: "setores" | "unidades", id: number, sim: boolean) => setF({ ...f, [campo]: sim ? [...f[campo], id] : f[campo].filter((x) => x !== id) });
  const salvar = async () => {
    if (!pronto) return;
    const corpo = { nome: f.nome.trim(), email: f.email.trim(), cargo: f.cargo.trim(), master: f.master, ...(f.master ? {} : { permissoes: f.permissoes, setores: f.setores, unidades: f.unidades }) };
    const r = await act(() => api.post<ConviteEmpresa>(`/oc/empresas/${e.id}/acessos`, corpo), "Acesso liberado. Mande o link para a pessoa.");
    if (r) onConvite(r, f.nome, f.telefone);
  };
  return (
    <Drawer centro title="Liberar acesso ao portal" sub="A pessoa recebe um link para criar a senha. Ele vale por 7 dias." onClose={onClose} sujo={JSON.stringify(f) !== JSON.stringify(ini)}
      footer={<>
        <button type="button" className="btn ghost" onClick={onClose}>Cancelar</button>
        <button type="submit" form={fid} className="btn primary" disabled={!pronto}>Liberar e gerar o link</button>
      </>}>
      <form id={fid} className="form" onSubmit={(ev) => { ev.preventDefault(); void salvar(); }}>
        <div className="two">
          <Field label="Nome" obrigatorio><input className="input" value={f.nome} onChange={(ev) => setF({ ...f, nome: ev.target.value })} autoFocus maxLength={120} /></Field>
          <Field label="E-mail" obrigatorio hint="O e-mail de entrada da pessoa. Não pode ser de outra conta no Navid."><input className="input" type="email" value={f.email} onChange={(ev) => setF({ ...f, email: ev.target.value })} /></Field>
        </div>
        <div className="two">
          <Field label="Cargo na empresa" hint="RH, SESMT, gerente da filial."><input className="input" value={f.cargo} onChange={(ev) => setF({ ...f, cargo: ev.target.value })} maxLength={80} /></Field>
          <Field label="Celular (opcional)" hint="Só para mandar o convite pelo WhatsApp."><input className="input" inputMode="tel" value={f.telefone} onChange={(ev) => setF({ ...f, telefone: ev.target.value })} placeholder="(11) 98765-4321" /></Field>
        </div>
        <label className="row small" style={{ gap: 8, alignItems: "flex-start" }}>
          <input type="checkbox" checked={f.master} disabled={!temMaster} onChange={(ev) => setF({ ...f, master: ev.target.checked })} style={{ marginTop: 3 }} />
          <span>Master: vê a empresa toda e cria os acessos dos outros
            <span className="oce-sub tiny muted">{temMaster ? "A empresa já tem um master. Marque só se esta pessoa também cuidar dos acessos." : "O primeiro acesso de cada empresa é sempre o master."}</span></span>
        </label>
        {!f.master && (
          <>
            <fieldset className="oce-grupo">
              <legend>O que a pessoa pode fazer no portal</legend>
              <div className="oce-marcar">
                {cat.portal_permissoes.map((p) => (
                  <label key={p.chave}><input type="checkbox" checked={f.permissoes.includes(p.chave)} onChange={(ev) => marcarPerm(p.chave, ev.target.checked)} />{p.nome}</label>
                ))}
              </div>
            </fieldset>
            {(e.setores.length > 0 || e.unidades.length > 0) && (
              <fieldset className="oce-grupo">
                <legend>Só uma parte da empresa (opcional)</legend>
                <p className="tiny muted" style={{ marginBottom: 4 }}>Sem nada marcado, a pessoa vê a empresa toda. O RH de uma filial, por exemplo, fica só com a filial.</p>
                {e.unidades.length > 0 && (
                  <div className="col" style={{ gap: 2 }}>
                    <span className="tiny muted">Unidades</span>
                    <div className="oce-marcar">{e.unidades.map((u) => <label key={u.id}><input type="checkbox" checked={f.unidades.includes(u.id)} onChange={(ev) => marcarArea("unidades", u.id, ev.target.checked)} />{u.nome}</label>)}</div>
                  </div>
                )}
                {e.setores.length > 0 && (
                  <div className="col" style={{ gap: 2 }}>
                    <span className="tiny muted">Setores</span>
                    <div className="oce-marcar">{e.setores.map((x) => <label key={x.id}><input type="checkbox" checked={f.setores.includes(x.id)} onChange={(ev) => marcarArea("setores", x.id, ev.target.checked)} />{x.nome}</label>)}</div>
                  </div>
                )}
              </fieldset>
            )}
          </>
        )}
        <p className="tiny muted">O portal nunca mostra resultado de exame: só se a pessoa está apta ou inapta, no ASO.</p>
      </form>
    </Drawer>
  );
}

/* ================================================================ pedidos */
const PEDIDO: Record<Solicitacao["status"], [string, "warn" | "brand" | "ok"]> = { aberta: ["Esperando a empresa", "warn"], respondida: ["Respondido", "brand"], resolvida: ["Resolvido", "ok"] };

/** What the clinic asked the company for (a function's description, someone's CPF): it shows in the company's portal. */
function AbaPedidos({ e }: { e: EmpresaT }) {
  const acesso = useAcesso();
  const act = useAction();
  const pode = acesso.pode("empresas_editar") || acesso.pode("pgr") || acesso.pode("pcmso") || acesso.pode("atend_editar");
  const mudar = (x: Solicitacao, status: "aberta" | "resolvida") =>
    act(() => api.patch(`/oc/solicitacoes/${x.id}`, { status }), status === "resolvida" ? "Pedido marcado como resolvido." : "Pedido reaberto.");
  return (
    <>
      {pode && (
        <section className="card col" style={{ gap: 10 }} aria-label="Novo pedido">
          <div className="oce-secao-h">
            <div className="col">
              <h2 className="h3">Pedir dados à empresa</h2>
              <span className="small muted">O pedido aparece no portal da empresa, que responde por lá. Diga o que falta e de quem.</span>
            </div>
          </div>
          <NovoPedido empresaId={e.id} />
        </section>
      )}
      <section className="card col" style={{ gap: 8 }} aria-label="Pedidos feitos">
        <h2 className="h3">Pedidos feitos</h2>
        {e.solicitacoes.length === 0 ? (
          <Vazio compacto cena="portal-empresa" titulo="Nenhum pedido ainda">Quando faltar um dado da empresa (a descrição de uma função, o CPF de alguém), peça por aqui.</Vazio>
        ) : (
          <ul className="oce-lista">
            {e.solicitacoes.map((x) => (
              <li key={x.id} className={x.status === "resolvida" ? "off" : ""}>
                <div className="col">
                  <span className="oce-chips"><Chip tone={PEDIDO[x.status][1]}>{PEDIDO[x.status][0]}</Chip>
                    {x.trabalhador && x.trabalhador_id && <a className="small" href={`/colaboradores/${x.trabalhador_id}`} onClick={onLink(`/colaboradores/${x.trabalhador_id}`)}>{x.trabalhador}</a>}</span>
                  <p className="small" style={{ whiteSpace: "pre-line" }}>{x.texto}</p>
                  <span className="tiny muted">Pedido por {x.criado_por || "a clínica"} em {dataBr(x.criado_em)}</span>
                  {x.resposta && (
                    <div className="oce-resposta">
                      <span className="tiny muted">Resposta da empresa{x.respondido_por ? `, por ${x.respondido_por}` : ""}{x.respondido_em ? ` em ${dataBr(x.respondido_em)}` : ""}</span>
                      <p style={{ whiteSpace: "pre-line" }}>{x.resposta}</p>
                    </div>
                  )}
                </div>
                {pode && (
                  <div className="oce-li-acoes">
                    {x.status !== "resolvida" ? <button type="button" className="btn sm" onClick={() => mudar(x, "resolvida")}><Check size={14} aria-hidden />Marcar como resolvido</button>
                      : <button type="button" className="btn sm ghost" onClick={() => mudar(x, "aberta")}>Reabrir</button>}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

/** The request's text and its button, in the tab (the header's button brings the person here). */
function NovoPedido({ empresaId, depois }: { empresaId: number; depois?: () => void }) {
  const act = useAction();
  const [texto, setTexto] = useState("");
  useAvisoAoSair(!!texto.trim());
  const enviar = async () => {
    if (texto.trim().length < 5) return;
    if (await act(() => api.post(`/oc/empresas/${empresaId}/solicitacoes`, { texto: texto.trim() }), "Pedido enviado. A empresa vê no portal.")) { setTexto(""); depois?.(); }
  };
  return (
    <form className="form" onSubmit={(ev) => { ev.preventDefault(); void enviar(); }}>
      <Field label="O que a clínica precisa">
        <textarea className="input" rows={3} value={texto} onChange={(ev) => setTexto(ev.target.value)} maxLength={1000} id="oce-novo-pedido"
          placeholder="Ex.: a descrição das atividades da função Operador de empilhadeira, e o CPF do João da Silva." />
      </Field>
      <div><button type="submit" className="btn primary" disabled={texto.trim().length < 5}><MessageSquareText size={15} aria-hidden />Enviar pedido</button></div>
    </form>
  );
}
