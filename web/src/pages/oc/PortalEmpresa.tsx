import { createContext, useContext, useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  ArrowRight, Bandage, Building2, CalendarCheck, CalendarPlus, Check, ChevronLeft, ChevronRight, Copy, FileDown, FileText,
  Link2, LogOut, Mail, MapPin, Menu, MessageCircle, MoreHorizontal, Pencil, Plus, Printer, QrCode, Search, Send, ShieldCheck,
  Trash2, Upload, UserMinus, UserPlus,
} from "lucide-react";
import { Icone, type NomeIcone } from "../../components/Desenhos";
import { api, type ApiError } from "../../lib/api";
import { navigate, onLink, useLocation } from "../../lib/router";
import { first, plural } from "../../lib/format";
import { aplicarMarca, type Marca } from "../../lib/marca";
import { Capa, Lockup, Retrato } from "../../components/Marca";
import { LinksLegais } from "../../components/LinksLegais";
import { CampoSenha, SenhaNova, senhaPronta } from "../../components/Senha";
import {
  Chip, Drawer, ErrorBox, Field, Kpi, Loading, PageHead, ToastHost, Vazio, recarregar, useAction, useConfirmar, useData, useJanela, useToast,
} from "../../components/ui";
import { Abas, ConclusaoChip, Dado, EtapaChip, MensagemPronta, SituacaoChip } from "../../components/Ocupacional";
import {
  TIPO_NOME, abrirFolha, dataBr, dataHoraBr, hojeDe, lerArquivo, mascaraCpf, reais,
  type Afastamento, type AtendimentoLinha, type DocumentoSst, type Fatura, type PendenciaTrab, type Situacao, type SituacaoTrab, type Solicitacao,
  type StatusAtendimento, type TipoExame, type Tom, type TrabalhadorLinha,
} from "../../lib/oc";
import type { AcessoEmpresa, PermissaoPortal, User } from "../../lib/types";
import { ListaArquivos } from "./ArquivosSst";
import "./portal.css";

/** The client company's portal (papel "empresa", app/portal_empresa.py). The company that hires the clinic registers and
 *  imports its workers, sees who needs an exam, asks for exams and follows each one to the ASO, opens the SST documents
 *  the clinic released and its invoices, and answers what the clinic asks. It has its own shell at /portal (the tabs
 *  as ?aba=), never the clinic's. Of each exam the company reads the progress and, at the end, the ASO with apto or
 *  inapto: never a result (medical secrecy, LGPD). ConviteEmpresa is the invite page, before the login. */

type Aba = "inicio" | "colaboradores" | "exames" | "documentos" | "psicossocial" | "faturas" | "pedidos" | "acessos" | "conta";
const TITULOS: Record<Aba, string> = {
  inicio: "Início", colaboradores: "Colaboradores", exames: "Exames", documentos: "Documentos", psicossocial: "Psicossocial (NR-1)", faturas: "Faturas",
  pedidos: "Pedidos da clínica", acessos: "Acessos", conta: "Minha conta",
};
const ehAba = (s: string | null): s is Aba => !!s && Object.prototype.hasOwnProperty.call(TITULOS, s);

/** The address of a tab, with its filters ("" leaves a filter out). */
function urlAba(aba: Aba, extra: Record<string, string> = {}): string {
  const q = new URLSearchParams();
  if (aba !== "inicio") q.set("aba", aba);
  for (const [k, v] of Object.entries(extra)) if (v) q.set(k, v);
  const s = q.toString();
  return s ? `/portal?${s}` : "/portal";
}
const link = (aba: Aba, extra?: Record<string, string>) => { const href = urlAba(aba, extra); return { href, onClick: onLink(href) }; };

/* ---------------------------------------------------------------- what the portal's routes answer */
type DocResumo = Pick<DocumentoSst, "id" | "tipo" | "tipo_nome" | "titulo" | "emitido_em" | "validade" | "situacao">;
type DocPortal = DocResumo & Pick<DocumentoSst, "responsavel" | "registro" | "observacao" | "arquivos"> & { folha?: boolean };
interface InicioPortal {
  empresa: { nome: string; razao_social: string; inscricao_fmt: string; grau_risco: number | null; contato_nome: string };
  acesso: AcessoEmpresa; termo: string; agora: string;
  colaboradores?: { total: number; situacoes: Partial<Record<Situacao, number>>; atencao: TrabalhadorLinha[]; atencao_total: number; faltam_dados: number };
  exames?: { em_aberto: AtendimentoLinha[]; em_aberto_total: number; concluidos: AtendimentoLinha[] };
  documentos?: DocResumo[];
  faturas?: FaturaPortal[];
  solicitacoes: Solicitacao[];
}
interface CatalogoPortal {
  tipos_exame: { chave: TipoExame; nome: string; quando: string }[];
  motivos_afastamento: Record<string, string>;
  permissoes: Record<PermissaoPortal, string>;
  campos_importacao: Record<string, string>;
}
interface EstruturaPortal {
  unidades: { id: number; nome: string }[];
  setores: { id: number; nome: string; descricao: string; unidade_id: number | null; trabalhadores: number }[];
  cargos: { id: number; nome: string; cbo: string; descricao: string; setor_id: number | null; trabalhadores: number }[];
}
/** GET /portal/colaboradores/{id}: the record, without anything clinical. */
interface Ficha {
  id: number; nome: string; cpf: string; cpf_fmt: string; nascimento: string | null; idade: number | null; sexo: string; matricula: string;
  admissao: string | null; desligamento: string | null; unidade_id: number | null; setor_id: number | null; cargo_id: number | null;
  unidade: string; setor: string; cargo: string; status: TrabalhadorLinha["status"]; telefone: string; email: string;
  situacao: SituacaoTrab; afastamentos: Afastamento[]; atendimentos?: AtendimentoLinha[];
}
/** A worker as the request of an exam needs them (from the list, the record or a new registration). */
interface Pessoa {
  id: number; nome: string; cargo?: string; setor?: string; status?: TrabalhadorLinha["status"]; situacao?: Situacao | null;
  pendencias?: PendenciaTrab[]; em_aberto?: TrabalhadorLinha["em_aberto"];
}
interface PedidoInicial { trabalhador?: Pessoa; tipo?: TipoExame }
interface Consulta<T> { data: T | null; error: string | null; reload: () => void }
interface Convite { id: number; caminho: string; expira_em: string; mensagem: string }
interface AcessoLinha {
  id: number; nome: string; email: string; cargo: string; master: boolean; ativo: boolean; permissoes: PermissaoPortal[]; setores: number[];
  unidades: number[]; areas: string[]; pendente: boolean; convite_expira: string | null; ultimo_acesso: string | null; convidado_por: string;
}
/** An invoice as the portal reads it: an open or late one brings its Pix copia e cola (null when paid or cancelled, or
 *  when the clinic has no Pix key). */
type FaturaPortal = Fatura & { pix?: string | null };
/** GET /portal/horarios: the times the clinic opened for the companies to book (app/recepcao.py horarios). `ligada`
 *  false: the clinic books the day itself, from the request. */
interface Horario { hora: string; quando: string; livres: number }
interface DiaAgenda { dia: string; horarios: Horario[] }
interface Agenda { ligada: boolean; dias: DiaAgenda[]; endereco?: string }
/** GET /portal/psicossocial (app/psicossocial.py publica): the anonymous survey of the NR-1's psychosocial factors. */
interface FatorPsico {
  nome: string; pontos: number; probabilidade: number; severidade: number; n: number;
  nivel: { pontos: number | null; nivel: string; tom: Tom; acao: string };
}
interface GrupoPsico { setor_id: number | null; setor: string; n: number; fatores: Record<string, FatorPsico> }
interface ResultadoPsico {
  respostas: number; minimo: number; ativos: number; participacao: number | null; geral: Record<string, FatorPsico> | null; setores: GrupoPsico[];
  aviso: string | null;
}
interface Pesquisa {
  id: number; titulo: string; status: "aberta" | "encerrada"; minimo: number; criado_em: string; encerrada_em: string | null; aplicada_em: string | null;
  empresa: string; setores: { id: number; nome: string }[]; link: string; respostas: number; resultado: ResultadoPsico;
}

/* ---------------------------------------------------------------- small helpers */
const ORDEM_SIT: Partial<Record<Situacao, number>> = { vencido: 0, pendente: 1, sem_aso: 2, vencendo: 3 };
const PERM_CURTA: Record<PermissaoPortal, string> = {
  colaboradores_ver: "vê os colaboradores", colaboradores_editar: "cadastra colaboradores", exames_solicitar: "pede exames", asos_ver: "vê os ASOs",
  documentos_ver: "vê os documentos", financeiro_ver: "vê as faturas", acessos: "cuida dos acessos",
};
const DOC_SITUACAO: Record<string, [string, Tom]> = {
  vigente: ["Em vigor", "ok"], vencendo: ["Vence em breve", "warn"], vencido: ["Vencido", "bad"], elaboracao: ["Em elaboração", "outline"], substituido: ["Substituído", "outline"],
};
const FATURA_SITUACAO: Record<Fatura["situacao"], [string, Tom]> = { aberta: ["Em aberto", "outline"], atrasada: ["Atrasada", "bad"], paga: ["Paga", "ok"], cancelada: ["Cancelada", "outline"] };
const PEDIDO_STATUS: Record<Solicitacao["status"], [string, Tom]> = { aberta: ["Esperando a sua resposta", "warn"], respondida: ["Respondido", "brand"], resolvida: ["Resolvido", "ok"] };
const SEXO: Record<string, string> = { M: "Masculino", F: "Feminino" };
const MOTIVOS_RETORNO = ["doenca", "acidente_trabalho", "doenca_ocupacional", "acidente"];
const LOTE = 150;  // lines drawn at a time in a long list

/** The value after the person stops typing for a moment (a search asks once, not at every letter). */
function useAtrasado<T>(valor: T, ms = 300): T {
  const [v, setV] = useState(valor);
  useEffect(() => { const t = window.setTimeout(() => setV(valor), ms); return () => window.clearTimeout(t); }, [valor, ms]);
  return v;
}

const celularFmt = (t: string) => {
  const d = (t || "").replace(/\D/g, "");
  return d.length === 11 ? `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}` : d.length === 10 ? `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}` : t;
};
const funcaoSetor = (t: { cargo?: string; setor?: string }) => [t.cargo, t.setor].filter(Boolean).join(" · ");
const diasEntre = (de: string, ate: string) => Math.round((Date.parse(ate.slice(0, 10)) - Date.parse(de.slice(0, 10))) / 86400000);
/** "05/10" this year, "05/10/2025" any other. */
const diaCurto = (d: string, hoje: string) => (d.slice(0, 4) === hoje.slice(0, 4) ? dataBr(d).slice(0, 5) : dataBr(d));
const DocChip = ({ s }: { s: string }) => { const [n, t] = DOC_SITUACAO[s] ?? [s, "outline" as Tom]; return <Chip tone={t}>{n}</Chip>; };

/** Where an exam stands, in the company's words. */
function quandoExame(a: AtendimentoLinha): string {
  switch (a.status) {
    case "solicitado": return `Pedido em ${dataBr(a.solicitado_em)}: aguardando a clínica marcar`;
    case "agendado": return a.agendado_para ? `Marcado para ${dataHoraBr(a.agendado_para)}` : "Marcado";
    case "aguardando": case "em_atendimento": return "Na clínica agora";
    case "concluido": return a.aso_data ? `ASO de ${dataBr(a.aso_data)}` : "Concluído";
    case "faltou": return a.agendado_para ? `Não compareceu em ${dataHoraBr(a.agendado_para)}` : "Não compareceu";
    default: return "Cancelado";
  }
}

/** What a worker who needs an exam is missing: the exams overdue, else the first thing pending. */
function oQueFalta(t: TrabalhadorLinha): string {
  if (t.vencidos.length) return `Vencido: ${t.vencidos.join(", ")}`;
  if (t.pendencias.length) return t.pendencias[0].texto;
  if (t.situacao === "vencendo" && t.proximo) return `Vence em ${dataBr(t.proximo)}`;
  if (t.situacao === "sem_aso") return "Ainda sem ASO";
  return funcaoSetor(t);
}

/** The exam already asked for or booked, in a short chip: who has one cannot be picked for another (a second request). */
function rotuloAberto(x: NonNullable<TrabalhadorLinha["em_aberto"]>): string {
  if (x.status === "solicitado") return "Exame já pedido";
  if (x.status === "agendado") return "Exame já marcado";
  return "Já em atendimento";
}

/** The same exam in a line of text: when it is, or since when it was asked. */
function detalheAberto(x: NonNullable<TrabalhadorLinha["em_aberto"]>): string {
  const tipo = TIPO_NOME[x.tipo] ?? "Exame";
  if (x.status === "solicitado") return `${tipo} pedido: aguardando a clínica marcar`;
  if (x.status === "agendado") return x.quando ? `${tipo} marcado para ${dataHoraBr(x.quando)}` : `${tipo} marcado`;
  return `${tipo}: na clínica agora`;
}

/** The type of exam a worker's situation points to. */
function tipoSugerido(t: Pessoa): TipoExame | "" {
  if (t.status === "desligado") return "demissional";
  const pend = t.pendencias?.[0]?.tipo;
  if (pend === "afastado") return "retorno";
  if (pend) return pend;
  if (t.situacao === "sem_aso") return "admissional";
  if (t.situacao === "vencido" || t.situacao === "vencendo") return "periodico";
  return "";
}

/** Opens a sheet only once the server says it is there (the PGR or the PCMSO the clinic did not release yet answers a
 *  message, not a page; the guide of an exam that already happened, a 409). The tab opens now, inside the click, so no
 *  pop-up blocker holds it, and goes to the sheet after. `padrao`: what to say when the answer brings no reason. */
async function abrirSeLiberado(caminho: string, avisar: (msg: string) => void, padrao = "Esse documento ainda não foi liberado pela clínica.") {
  const aba = window.open("", "_blank");
  try {
    const r = await fetch(`/api${caminho}`);
    if (r.ok) {
      if (aba) { aba.opener = null; aba.location.replace(`/api${caminho}`); } else abrirFolha(caminho);
      return;
    }
    aba?.close();
    if (r.status === 401) window.dispatchEvent(new Event("diva:auth"));
    let msg = padrao;
    try { const j = await r.json(); if (typeof j?.detail === "string") msg = j.detail; } catch { /* not JSON */ }
    avisar(msg);
  } catch {
    aba?.close();
    avisar("Sem conexão com o Navid. Confira a internet e tente de novo.");
  }
}

/** The exams that have not happened yet: the ones a guide of referral is for (app/recepcao.py guia_html). */
const ANTES_DO_EXAME: StatusAtendimento[] = ["solicitado", "agendado", "aguardando", "em_atendimento"];

/** "2026-11-09" from "2026-11-02" and 7 (noon UTC, so no time zone moves the day). */
function somarDias(d: string, n: number): string {
  const x = new Date(`${d.slice(0, 10)}T12:00:00Z`);
  x.setUTCDate(x.getUTCDate() + n);
  return x.toISOString().slice(0, 10);
}
const SEMANA_CURTA = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
const SEMANA_LONGA = ["domingo", "segunda-feira", "terça-feira", "quarta-feira", "quinta-feira", "sexta-feira", "sábado"];
const diaDaSemana = (d: string) => new Date(`${d.slice(0, 10)}T12:00:00Z`).getUTCDay();
/** "terça-feira, 03/11 às 08:20" from "2026-11-03T08:20" (or only the day, from "2026-11-03"). */
const quandoLongo = (q: string) => `${SEMANA_LONGA[diaDaSemana(q)]}, ${dataHoraBr(q)}`;

/** A QR code as an image (a data URL), drawn by the qrcode library, which loads only when a code is drawn: "" while it
 *  draws, null when there is nothing to draw or it could not be drawn. */
function useQr(texto: string | null | undefined, largura = 240): string | null {
  const [src, setSrc] = useState<string | null>(texto ? "" : null);
  useEffect(() => {
    if (!texto) { setSrc(null); return; }
    let vivo = true;
    setSrc("");
    import("qrcode")
      .then((m) => m.default.toDataURL(texto, { margin: 1, width: largura, color: { dark: "#081113", light: "#FFFFFF" } }))
      .then((s) => { if (vivo) setSrc(s); }, () => { if (vivo) setSrc(null); });
    return () => { vivo = false; };
  }, [texto, largura]);
  return src;
}

/** Copies a code or a message. Where the browser does not let the page write to the clipboard (an address without
 *  https, a permission said no), the text on the screen (`alvo`, an element's id) is selected for the person to copy. */
function CopiarTexto({ texto, alvo, rotulo = "Copiar", nome, primario }: { texto: string; alvo: string; rotulo?: string; nome?: string; primario?: boolean }) {
  const toast = useToast();
  const [ok, setOk] = useState(false);
  useEffect(() => { setOk(false); }, [texto]);
  useEffect(() => {
    if (!ok) return;
    const t = window.setTimeout(() => setOk(false), 2500);
    return () => window.clearTimeout(t);
  }, [ok]);
  const copiar = async () => {
    try {
      await navigator.clipboard.writeText(texto);
      setOk(true);
      toast("Copiado.");
    } catch {
      const el = document.getElementById(alvo);
      const sel = window.getSelection();
      if (el && sel) { const r = document.createRange(); r.selectNodeContents(el); sel.removeAllRanges(); sel.addRange(r); }
      toast("O navegador não deixou copiar sozinho. O texto ficou selecionado: copie com Ctrl+C ou, no celular, toque e segure.", true);
    }
  };
  return (
    <button type="button" className={`btn sm ${primario ? "primary" : ""}`} onClick={() => void copiar()} aria-label={nome && !ok ? nome : undefined}>
      {ok ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}{ok ? "Copiado" : rotulo}
    </button>
  );
}

/** The message the company sends its workers with the survey's link (WhatsApp, e-mail, the intranet). */
function mensagemPesquisa(empresa: string, url: string): string {
  return `Olá! A ${empresa} quer saber como está o dia a dia de trabalho de cada um, para cuidar melhor das condições de trabalho.\n\n`
    + "A pesquisa é anônima: não pede nome, e-mail nem documento, e ninguém vê a resposta de uma pessoa, só o resultado somado do setor. "
    + `Leva uns 3 minutos e dá para responder pelo celular:\n${url}\n\nObrigado por participar!`;
}

/** The survey's poster for the notice board, printed from this page as the business cards are (lib/cartao.ts): a sheet
 *  added to the page, everything else hidden while the browser prints (portal.css). Its texts go in as text, never HTML. */
function imprimirCartaz(empresa: string, url: string, qr: string) {
  document.getElementById("pe-cartaz")?.remove();
  const folha = document.createElement("div");
  folha.id = "pe-cartaz";
  const linha = (tag: string, texto: string, classe?: string) => {
    const el = document.createElement(tag);
    el.textContent = texto;
    if (classe) el.className = classe;
    folha.appendChild(el);
  };
  linha("p", empresa, "pe-cartaz-empresa");
  linha("h1", "Como está o seu dia a dia no trabalho?");
  linha("p", "Responda a pesquisa anônima: ela não pede nome, e-mail nem documento, e ninguém vê a resposta de uma pessoa. Leva uns 3 minutos.");
  const img = document.createElement("img");
  img.src = qr;
  img.alt = "";
  folha.appendChild(img);
  linha("p", "Aponte a câmera do celular para o código", "pe-cartaz-chamada");
  linha("p", url, "pe-cartaz-link");
  linha("p", "Pesquisa de fatores psicossociais (NR-1)", "pe-cartaz-rodape");
  document.body.appendChild(folha);
  document.body.classList.add("pe-imprimindo-cartaz");
  const fim = () => { folha.remove(); document.body.classList.remove("pe-imprimindo-cartaz"); window.removeEventListener("afterprint", fim); };
  window.addEventListener("afterprint", fim);
  // the QR is a data URL: decoded before the print dialog takes its picture
  img.decode().catch(() => null).then(() => window.print());
}

/* ---------------------------------------------------------------- the portal's context */
interface PortalCtx {
  user: User; acesso: AcessoEmpresa; empresa: string; hoje: string; resumo: InicioPortal | null;
  pode: (p: PermissaoPortal) => boolean;
  pedirExame: (inicial?: PedidoInicial) => void;
  verColaborador: (id: number) => void;
  novoColaborador: () => void;
  /** The window that opens the printable report of who needs an exam (GET /portal/vencimentos). */
  relatorio: () => void;
}
const Ctx = createContext<PortalCtx | null>(null);
function usePortal(): PortalCtx {
  const p = useContext(Ctx);
  if (!p) throw new Error("usePortal fora do portal da empresa");
  return p;
}

/* ---------------------------------------------------------------- the shell */
/** The whole portal, for papel "empresa" at /portal. It renders outside the clinic's shell, so it has its own notices. */
export default function PortalEmpresa({ user, marca, sair }: { user: User; marca: Marca | null; sair: () => void }) {
  return <ToastHost><Casca user={user} marca={marca} sair={sair} /></ToastHost>;
}

function Casca({ user, marca, sair }: { user: User; marca: Marca | null; sair: () => void }) {
  const loc = useLocation();
  const toast = useToast();
  // the home's answer also brings the access as it is now (the master may have changed it) and the counts of the menu
  const inicio = useData<InicioPortal>("/portal/inicio", 120000, true);
  const ini = inicio.data;
  const acesso = ini?.acesso ?? user.empresa ?? null;

  // the clinic's colours, as on every screen of its own
  const estiloKey = JSON.stringify(marca?.estilo ?? null);
  useEffect(() => { aplicarMarca(marca); }, [marca?.cor, marca?.cor_escura, estiloKey]);  // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => aplicarMarca(null), []);
  // the portal is all at /portal: any other address of the app lands on its home
  useEffect(() => { if (loc.path !== "/portal") navigate(`/portal${loc.search}`, true); }, [loc.path, loc.search]);

  const perms = acesso?.permissoes ?? [];
  const pode = (p: PermissaoPortal) => perms.includes(p);
  const verExames = pode("colaboradores_ver") || pode("exames_solicitar") || pode("asos_ver");
  // an access kept to some areas (setores, unidades) sees neither the invoices (their items name workers of other areas)
  // nor the survey's result: both are the whole company's (app/portal_empresa.py)
  const restrito = !!acesso && (acesso.setores.length > 0 || acesso.unidades.length > 0);
  const permitida = (a: Aba): boolean => (a === "colaboradores" ? pode("colaboradores_ver") : a === "exames" ? verExames : a === "documentos" ? pode("documentos_ver")
    : a === "psicossocial" ? pode("documentos_ver") && !restrito : a === "faturas" ? pode("financeiro_ver") && !restrito : a === "acessos" ? pode("acessos") : true);
  const pedida = loc.params.get("aba");
  const aba: Aba = ehAba(pedida) ? pedida : "inicio";
  const empresa = acesso?.empresa || ini?.empresa.nome || "Empresa";
  useEffect(() => { document.title = `${TITULOS[aba]} | ${empresa}`; }, [aba, empresa]);

  // the windows any tab opens: a worker's record, the request of an exam, a new worker
  const [ver, setVer] = useState<number | null>(null);
  const [pedido, setPedido] = useState<PedidoInicial | null>(null);
  const [novo, setNovo] = useState(false);
  const [relatorio, setRelatorio] = useState(false);

  // the phone's menu, a window over the page (as in the clinic's shell, App.tsx)
  const menuRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const porLink = useRef(false);
  const abriu = useRef<HTMLElement | null>(null);
  const abrirMenu = (e: React.MouseEvent<HTMLElement>) => { abriu.current = e.currentTarget; setOpen(true); };
  const fecharMenu = () => setOpen(false);
  const escolheu = () => { porLink.current = open; setOpen(false); };
  useJanela(menuRef, fecharMenu, open);
  useEffect(() => { setOpen(false); }, [loc.path, loc.search]);
  useEffect(() => {
    if (open) menuRef.current?.querySelector<HTMLElement>("nav a, nav button")?.focus();
    else if (porLink.current) { porLink.current = false; document.getElementById("conteudo")?.focus({ preventScroll: true }); }
    else abriu.current?.focus();
  }, [open]);

  if (!acesso) return (
    <div className="auth-wrap">
      <div className="card" role="alert" style={{ width: "min(520px, 100%)" }}>
        <Vazio cena="portal-empresa" titulo="Este acesso não está ligado a uma empresa" acao={<button type="button" className="btn" onClick={sair}>Sair</button>}>
          Fale com a clínica para receber um convite novo.
        </Vazio>
      </div>
    </div>
  );

  const criado = (t: Pessoa) => toast(`Colaborador cadastrado: ${t.nome}.`, false, pode("exames_solicitar")
    ? { rotulo: "Pedir o admissional", fazer: () => setPedido({ trabalhador: t, tipo: "admissional" }) } : undefined);
  const ctx: PortalCtx = {
    user, acesso, empresa, hoje: hojeDe(ini?.agora), resumo: ini, pode,
    pedirExame: (i) => setPedido(i ?? {}), verColaborador: setVer, novoColaborador: () => setNovo(true), relatorio: () => setRelatorio(true),
  };

  let page: ReactNode;
  if (!permitida(aba)) page = <ForaDoAcesso />;
  else if (aba === "colaboradores") page = <Colaboradores />;
  else if (aba === "exames") page = <Exames />;
  else if (aba === "documentos") page = <Documentos />;
  else if (aba === "psicossocial") page = <Psicossocial />;
  else if (aba === "faturas") page = <Faturas />;
  else if (aba === "pedidos") page = <Pedidos />;
  else if (aba === "acessos") page = <Acessos />;
  else if (aba === "conta") page = <MinhaConta sair={sair} />;
  else page = <Inicio q={inicio} />;

  const pedidosAbertos = ini?.solicitacoes.length ?? 0;
  const atrasada = !restrito && !!ini?.faturas?.some((f) => f.situacao === "atrasada");
  const item = (a: Aba, rotulo: string, icone: NomeIcone, extra?: ReactNode) => permitida(a) && (
    <a className={`nav ${aba === a ? "on" : ""}`} href={urlAba(a)} onClick={(e) => { onLink(urlAba(a))(e); escolheu(); }} aria-current={aba === a ? "page" : undefined}>
      <Icone nome={icone} size={19} aceso={aba === a} /><span className="label">{rotulo}</span>{extra}
    </a>
  );
  // the phone's bar: the first three tabs this access has, and "Mais" (the menu, with the rest and the way out)
  const atalhos = ([["inicio", "Início", "visao-geral"], ["colaboradores", "Colaboradores", "colaboradores"], ["exames", "Exames", "exames"], ["pedidos", "Pedidos", "pedidos"],
    ["documentos", "Documentos", "documentos"], ["faturas", "Faturas", "faturas"], ["psicossocial", "Psicossocial", "pesquisa-psicossocial"]] as const)
    .filter(([a]) => permitida(a)).slice(0, 3);
  const naMais = !atalhos.some(([a]) => a === aba);
  const contaMais = atalhos.some(([a]) => a === "pedidos") ? 0 : pedidosAbertos;

  return (
    <Ctx.Provider value={ctx}>
      <a className="skip" href="#conteudo">Pular para o conteúdo</a>
      <div className="shell">
        <div className={`side ${open ? "open" : ""}`} id="menu-portal" aria-label="Menu" ref={menuRef} role={open ? "dialog" : "complementary"} aria-modal={open || undefined}>
          <a className="lockup" href="/portal" onClick={(e) => { onLink("/portal")(e); escolheu(); }}>
            {marca ? <Lockup m={marca} /> : <span className="lockup-c"><b>Portal da empresa</b></span>}
          </a>
          <div className="workspace"><b>{empresa}</b><span>Portal da empresa</span></div>
          <nav className="nav-principal" aria-label="Portal da empresa">
            {item("inicio", "Início", "visao-geral")}
            {item("colaboradores", "Colaboradores", "colaboradores")}
            {item("exames", "Exames", "exames")}
            {item("documentos", "Documentos", "documentos")}
            {item("psicossocial", "Psicossocial (NR-1)", "pesquisa-psicossocial")}
            {item("faturas", "Faturas", "faturas",
              atrasada ? <span className="dot" style={{ background: "#EF8A80" }}><span className="sr-only">, fatura atrasada</span></span> : null)}
            {item("pedidos", "Pedidos da clínica", "pedidos",
              pedidosAbertos ? <Conta n={pedidosAbertos} texto={pedidosAbertos === 1 ? "pedido esperando resposta" : "pedidos esperando resposta"} /> : null)}
            {item("acessos", "Acessos", "acessos")}
            {item("conta", "Minha conta", "minha-conta")}
          </nav>
          <div className="spacer" />
          <div className="who">
            <span className="retrato ini" style={{ width: 34, height: 34, fontSize: 14 }} aria-hidden>{(user.nome.trim()[0] ?? "?").toUpperCase()}</span>
            <div className="col grow" style={{ gap: 0, minWidth: 0 }}><b className="ellipsis">{user.nome}</b><span className="ellipsis" title={user.email}>{user.email}</span></div>
            <button type="button" className="icon-btn sair" onClick={sair} title="Sair da conta" aria-label="Sair da conta"><LogOut size={16} /><span className="so-cel" aria-hidden>Sair</span></button>
          </div>
          <div className="rodape"><span className="feito-com">Navid · Medicina do trabalho</span></div>
        </div>
        {open && <div className="drawer-bg" style={{ zIndex: 44 }} onClick={fecharMenu} />}
        <div className="main" inert={open || undefined}>
          <header className="topbar">
            <button type="button" className="icon-btn menu-btn" onClick={abrirMenu} aria-label="Abrir o menu" aria-expanded={open} aria-controls="menu-portal"><Menu size={20} /></button>
            {/* the clinic on the phone (where the menu is hidden); the company on the computer */}
            <a className="topo-clinica" href="/portal" onClick={onLink("/portal")}>{marca ? <Lockup m={marca} /> : <span className="lockup-c"><b>{empresa}</b></span>}</a>
            <span className="topo-titulo pe-topo"><Building2 size={16} aria-hidden /><span className="ellipsis">{empresa}</span></span>
            <div className="grow" />
            <a className="eu-equipe" href={urlAba("conta")} onClick={onLink(urlAba("conta"))} title={`Minha conta: ${user.nome}`}>
              <b>{first(user.nome)}</b><span>{acesso.cargo || (acesso.master ? "Responsável no portal" : "Portal da empresa")}</span>
            </a>
            <button type="button" className="btn sm ghost topo-sair" onClick={sair} title="Sair da conta"><LogOut size={16} aria-hidden />Sair</button>
          </header>
          <main className="content" id="conteudo" tabIndex={-1}>{page}</main>
        </div>
      </div>
      <nav className="bottom-nav" aria-label="Atalhos" inert={open || undefined}>
        {atalhos.map(([a, rotulo, icone]) => (
          <a key={a} href={urlAba(a)} onClick={onLink(urlAba(a))} aria-current={aba === a ? "page" : undefined}>
            <span className="bn-ico"><Icone nome={icone} size={20} aceso={aba === a} />{a === "pedidos" && pedidosAbertos > 0 && <span className="bn-conta" aria-hidden>{pedidosAbertos}</span>}</span>
            {rotulo}{a === "pedidos" && pedidosAbertos > 0 && <span className="sr-only">, {plural(pedidosAbertos, "pedido esperando resposta", "pedidos esperando resposta")}</span>}
          </a>
        ))}
        <button type="button" onClick={abrirMenu} aria-expanded={open} aria-controls="menu-portal" aria-current={naMais ? "page" : undefined}>
          <span className="bn-ico"><MoreHorizontal size={20} aria-hidden />{contaMais > 0 && <span className="bn-conta" aria-hidden>{contaMais}</span>}</span>
          Mais{contaMais > 0 && <span className="sr-only">, {plural(contaMais, "pedido da clínica esperando resposta", "pedidos da clínica esperando resposta")}</span>}
        </button>
      </nav>
      {ver !== null && <ColaboradorDrawer id={ver} onClose={() => setVer(null)} />}
      {novo && <ColaboradorForm onClose={() => setNovo(false)} onCriado={criado} />}
      {pedido && <PedirExame inicial={pedido} onClose={() => setPedido(null)} />}
      {relatorio && <RelatorioVencimentos onClose={() => setRelatorio(false)} />}
    </Ctx.Provider>
  );
}

/** The number beside a menu item, said with what it counts. */
function Conta({ n, texto }: { n: number; texto: string }) {
  return <span className="count bad"><span aria-hidden>{n}</span><span className="sr-only">, {n} {texto}</span></span>;
}

function ForaDoAcesso() {
  return (
    <div className="card">
      <Vazio cena="pagina-nao-encontrada" titulo="Essa parte não faz parte do seu acesso" acao={<a className="btn primary" {...link("inicio")}>Ir para o início</a>}>
        Se precisar dela para o seu trabalho, peça ao responsável pelo portal na sua empresa.
      </Vazio>
    </div>
  );
}

/** What the company promised when it got the portal, said once, quietly, on the home. */
function Sigilo({ termo }: { termo: string }) {
  return (
    <section className="pe-sigilo" aria-labelledby="pe-sigilo-h">
      <ShieldCheck size={18} aria-hidden />
      <div className="col" style={{ gap: 4 }}>
        <h2 className="pe-h" id="pe-sigilo-h">Compromisso de sigilo</h2>
        <p className="small">{termo}</p>
      </div>
    </section>
  );
}

/* ---------------------------------------------------------------- Início */
function Inicio({ q }: { q: Consulta<InicioPortal> }) {
  const p = usePortal();
  const d = q.data;
  if (q.error && !d) return <ErrorBox msg={q.error} retry={q.reload} />;
  if (!d) return <Loading />;
  const c = d.colaboradores;
  const s = c?.situacoes ?? {};
  // who needs an exam: the same set the Colaboradores filter "Precisam de exame" lists (overdue, without ASO, pending, falling due)
  const precisam = c?.atencao_total ?? 0;
  const urgentes = (s.vencido ?? 0) + (s.pendente ?? 0) + (s.sem_aso ?? 0);
  const ex = d.exames;
  const emAberto = ex?.em_aberto_total ?? ex?.em_aberto.length ?? 0;
  const atencao = [...(c?.atencao ?? [])].sort((a, b) => (ORDEM_SIT[a.situacao] ?? 9) - (ORDEM_SIT[b.situacao] ?? 9));
  // an access kept to some areas sees nothing of the invoices
  const faturas = p.acesso.setores.length || p.acesso.unidades.length ? [] : d.faturas ?? [];
  return (
    <>
      <PageHead title={`Olá, ${first(p.user.nome)}`} sub={c || ex ? `O que pede atenção na ${d.empresa.nome} e o andamento dos exames.` : `O portal da ${d.empresa.nome} na clínica.`}>
        {(p.pode("exames_solicitar") || p.pode("colaboradores_editar")) && (
          <div className="row wrap" style={{ gap: 8 }}>
            {p.pode("colaboradores_editar") && <button type="button" className="btn" onClick={p.novoColaborador}><UserPlus size={16} aria-hidden />Novo colaborador</button>}
            {p.pode("exames_solicitar") && <button type="button" className="btn primary" onClick={() => p.pedirExame()}><CalendarPlus size={16} aria-hidden />Pedir exame</button>}
          </div>
        )}
      </PageHead>

      {c && (
        <div className="kstrip">
          <Kpi lead label="Colaboradores" value={c.total} sub="ativos e afastados" {...link("colaboradores")} />
          <Kpi label="Precisam de exame" value={precisam} bad={urgentes > 0} sub="vencidos, sem ASO, com exame pendente ou vencendo em 30 dias"
            {...link("colaboradores", { situacao: "atencao" })} />
          <Kpi label="Vencem em 30 dias" value={s.vencendo ?? 0} sub="para pedir com antecedência" {...link("colaboradores", { situacao: "vencendo" })} />
          <Kpi label="Exames em andamento" value={emAberto} sub="do pedido ao ASO" {...link("exames")} />
        </div>
      )}

      {c && c.faltam_dados > 0 && (
        <p className="note small">
          {plural(c.faltam_dados, "colaborador está", "colaboradores estão")} sem CPF, data de nascimento ou função. A clínica precisa deles para o ASO e o eSocial.
          {p.pode("colaboradores_editar") && <> <a {...link("colaboradores")}>Completar os cadastros</a></>}
        </p>
      )}

      {d.solicitacoes.length > 0 && (
        <section className="card col" style={{ gap: 6 }} aria-labelledby="pe-pedidos-h">
          <div className="card-h" style={{ marginBottom: 0 }}>
            <h2 className="h3" id="pe-pedidos-h">A clínica precisa de uma resposta</h2>
            <a className="small" {...link("pedidos")}>Todos os pedidos <ArrowRight size={13} aria-hidden /></a>
          </div>
          <ul className="list pe-lista">{d.solicitacoes.map((x) => <PedidoItem key={x.id} s={x} />)}</ul>
        </section>
      )}

      <div className="pe-duas">
        {c && (
          <section className="card col" style={{ gap: 6 }} aria-labelledby="pe-atencao-h">
            <div className="card-h" style={{ marginBottom: 0 }}>
              <h2 className="h3" id="pe-atencao-h">Quem precisa de exame</h2>
              <span className="pe-card-acoes">
                {atencao.length > 0 && <a className="small" {...link("colaboradores", { situacao: "atencao" })}>Ver todos <ArrowRight size={13} aria-hidden /></a>}
                <button type="button" className="linkbtn" onClick={p.relatorio}><Printer size={13} aria-hidden /> Relatório de vencimentos</button>
              </span>
            </div>
            {atencao.length === 0 ? (
              <Vazio compacto cena="tudo-em-dia" titulo="Ninguém precisa de exame agora">
                Quando um exame vencer, ou alguém precisar do admissional, do retorno ou do demissional, a pessoa aparece aqui.
              </Vazio>
            ) : <ul className="list pe-precisa">{atencao.map((t) => <PrecisaDeExame key={t.id} t={t} />)}</ul>}
          </section>
        )}
        {ex && (
          <section className="card col" style={{ gap: 6 }} aria-labelledby="pe-andamento-h">
            <div className="card-h" style={{ marginBottom: 0 }}>
              <h2 className="h3" id="pe-andamento-h">Exames em andamento</h2>
              {emAberto > 0 && <a className="small" {...link("exames")}>Ver todos <ArrowRight size={13} aria-hidden /></a>}
            </div>
            {emAberto === 0 ? <p className="small muted">Nenhum exame pedido ou marcado agora.</p>
              : <ul className="list pe-lista">{ex.em_aberto.slice(0, 8).map((a) => <ExameItem key={a.id} a={a} />)}</ul>}
          </section>
        )}
        {ex && ex.concluidos.length > 0 && (
          <section className="card col" style={{ gap: 6 }} aria-labelledby="pe-concluidos-h">
            <div className="card-h" style={{ marginBottom: 0 }}>
              <h2 className="h3" id="pe-concluidos-h">Concluídos recentemente</h2>
              <a className="small" {...link("exames", { filtro: "concluidos" })}>Ver todos <ArrowRight size={13} aria-hidden /></a>
            </div>
            <ul className="list pe-lista">{ex.concluidos.slice(0, 6).map((a) => <ExameItem key={a.id} a={a} />)}</ul>
          </section>
        )}
        {d.documentos && (
          <section className="card col" style={{ gap: 6 }} aria-labelledby="pe-docs-h">
            <div className="card-h" style={{ marginBottom: 0 }}>
              <h2 className="h3" id="pe-docs-h">Documentos de SST</h2>
              {d.documentos.length > 0 && <a className="small" {...link("documentos")}>Abrir <ArrowRight size={13} aria-hidden /></a>}
            </div>
            {d.documentos.length === 0 ? <p className="small muted">A clínica ainda não liberou documentos para a empresa.</p> : (
              <ul className="list pe-lista">
                {d.documentos.slice(0, 6).map((x) => (
                  <li key={x.id}>
                    <div className="pe-quem"><span className="small" style={{ fontWeight: 500 }}>{x.titulo || x.tipo_nome}</span>
                      <span className="tiny muted">{x.validade ? `Validade: ${dataBr(x.validade)}` : x.emitido_em ? `Emitido em ${dataBr(x.emitido_em)}` : x.tipo_nome}</span></div>
                    <DocChip s={x.situacao} />
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
        {faturas.length > 0 && (
          <section className="card col" style={{ gap: 6 }} aria-labelledby="pe-faturas-h">
            <div className="card-h" style={{ marginBottom: 0 }}>
              <h2 className="h3" id="pe-faturas-h">Faturas em aberto</h2>
              <a className="small" {...link("faturas")}>Todas <ArrowRight size={13} aria-hidden /></a>
            </div>
            <ul className="list pe-lista">{faturas.map((f) => <FaturaItem key={f.id} f={f} />)}</ul>
          </section>
        )}
      </div>

      <Sigilo termo={d.termo} />
    </>
  );
}

function PrecisaDeExame({ t }: { t: TrabalhadorLinha }) {
  const p = usePortal();
  return (
    <li className={t.em_aberto ? "pe-em-curso" : undefined}>
      <div className="pe-quem">
        <button type="button" className="pe-nome" onClick={() => p.verColaborador(t.id)}>{t.nome}</button>
        <span className="tiny muted pe-falta-txt" title={oQueFalta(t)}>{oQueFalta(t)}</span>
        {t.em_aberto && <span className="tiny pe-aberto-txt">{detalheAberto(t.em_aberto)}</span>}
      </div>
      <span className="pe-sit"><SituacaoChip s={t.situacao} /></span>
      <span className="pe-acao">
        {t.em_aberto ? <Chip tone="brand">{rotuloAberto(t.em_aberto)}</Chip>
          : p.pode("exames_solicitar") && <button type="button" className="btn sm" onClick={() => p.pedirExame({ trabalhador: t })} aria-label={`Pedir exame de ${t.nome}`}>Pedir exame</button>}
      </span>
    </li>
  );
}

function FaturaItem({ f }: { f: FaturaPortal }) {
  const [n, tom] = FATURA_SITUACAO[f.situacao];
  const pix = !!f.pix && (f.situacao === "aberta" || f.situacao === "atrasada");
  return (
    <li>
      <div className="pe-quem">
        <span className="small" style={{ fontWeight: 500 }}>{f.competencia_nome} · <span className="num">{reais(f.valor)}</span></span>
        <span className="tiny muted">{f.situacao === "paga" && f.pago_em ? `Paga em ${dataBr(f.pago_em)}` : `Vence em ${dataBr(f.vencimento)}`}</span>
      </div>
      <div className="pe-acoes">
        <Chip tone={tom}>{n}</Chip>
        {pix && <a className="btn sm" {...link("faturas", { pix: String(f.id) })} aria-label={`Pagar com Pix a fatura de ${f.competencia_nome}`}><QrCode size={14} aria-hidden />Pix</a>}
        <button type="button" className="btn sm" onClick={() => abrirFolha(`/portal/faturas/${f.id}/folha`)} aria-label={`Ver a fatura de ${f.competencia_nome}`}><FileText size={14} aria-hidden />Ver</button>
      </div>
    </li>
  );
}

/** One exam: who, which, where it stands and, concluded, the ASO. `naFicha`: inside the worker's own record (no name). */
function ExameItem({ a, cancelar, naFicha }: { a: AtendimentoLinha; cancelar?: (a: AtendimentoLinha) => void; naFicha?: boolean }) {
  const p = usePortal();
  const toast = useToast();
  const asos = p.pode("asos_ver");
  const concluido = a.status === "concluido";
  // the guide the worker (or the candidate) takes to the clinic: the exams and the preparation, before the exam happens
  const guia = (p.pode("exames_solicitar") || p.pode("colaboradores_ver")) && ANTES_DO_EXAME.includes(a.status);
  const abrirGuia = () => void abrirSeLiberado(`/portal/atendimentos/${a.id}/guia`, (m) => { toast(m, true); recarregar(["/portal"]); },
    "Não deu para abrir a guia agora. Tente de novo.");
  return (
    <li>
      <div className="pe-quem">
        {naFicha ? <span className="small" style={{ fontWeight: 600 }}>{a.tipo_nome}</span>
          : p.pode("colaboradores_ver") ? <button type="button" className="pe-nome" onClick={() => p.verColaborador(a.trabalhador_id)}>{a.nome}</button>
            : <b>{a.nome}</b>}
        <span className="tiny muted">{naFicha ? a.cargo_nome : [a.tipo_nome, a.cargo_nome].filter(Boolean).join(" · ")}</span>
        <span className="tiny muted">{quandoExame(a)}</span>
        {a.observacao_empresa && !naFicha && <span className="tiny faint pe-texto">Observação: {a.observacao_empresa}</span>}
      </div>
      <div className="pe-acoes">
        <EtapaChip e={a.etapa} />
        {asos && <ConclusaoChip c={a.conclusao} />}
        {guia && (
          <button type="button" className="btn sm" onClick={abrirGuia} aria-label={`Guia de encaminhamento de ${a.nome}, exame ${a.tipo_nome.toLowerCase()}`}>
            <Printer size={14} aria-hidden />Guia
          </button>
        )}
        {asos && concluido && (
          <button type="button" className="btn sm" onClick={() => abrirFolha(`/portal/atendimentos/${a.id}/aso`)} aria-label={`ASO de ${a.nome}, exame ${a.tipo_nome.toLowerCase()}`}>
            <FileDown size={14} aria-hidden />ASO
          </button>
        )}
        {cancelar && p.pode("exames_solicitar") && (a.status === "solicitado" || a.status === "agendado") && (
          <button type="button" className="btn sm ghost danger" onClick={() => cancelar(a)} aria-label={`Cancelar o pedido de exame de ${a.nome}`}>Cancelar</button>
        )}
      </div>
    </li>
  );
}

/* ---------------------------------------------------------------- Colaboradores */
const FILTROS = [["", "Todos"], ["atencao", "Precisam de exame"], ["vencido", "Vencidos"], ["vencendo", "Vencem em breve"], ["sem_aso", "Sem ASO"], ["em_dia", "Em dia"]] as const;
type Filtro = (typeof FILTROS)[number][0];
const ehFiltro = (s: string | null): s is Filtro => FILTROS.some(([k]) => k === s);

function Colaboradores() {
  const p = usePortal();
  const loc = useLocation();
  const pedido = loc.params.get("situacao");
  const situacao: Filtro = ehFiltro(pedido) ? pedido : "";
  const [busca, setBusca] = useState("");
  const termo = useAtrasado(busca.trim());
  const [status, setStatus] = useState<"" | "desligado" | "todos">("");
  const [importar, setImportar] = useState(false);
  const [mostrar, setMostrar] = useState(LOTE);
  const q = new URLSearchParams();
  if (termo) q.set("busca", termo);
  if (situacao) q.set("situacao", situacao);
  if (status) q.set("status", status);
  const qs = q.toString();
  const { data, error, reload } = useData<{ trabalhadores: TrabalhadorLinha[] }>(`/portal/colaboradores${qs ? `?${qs}` : ""}`, 0, true);
  useEffect(() => { setMostrar(LOTE); }, [qs]);
  // the counts on the filters, from the home's answer (they count who is not desligado)
  const s = p.resumo?.colaboradores?.situacoes;
  const n = (k: Filtro): number | undefined => {
    if (!s || status) return undefined;
    if (k === "") return p.resumo?.colaboradores?.total;
    if (k === "atencao") return p.resumo?.colaboradores?.atencao_total;  // the home's number, the same set
    return s[k];
  };
  const editar = p.pode("colaboradores_editar");
  const asos = p.pode("asos_ver");
  const lista = data?.trabalhadores ?? [];
  const filtrado = !!(termo || situacao || status);
  const limpar = () => { setBusca(""); setStatus(""); navigate(urlAba("colaboradores"), true); };
  return (
    <>
      <PageHead title="Colaboradores" sub="Quem trabalha na empresa e quando vence o exame de cada um.">
        <div className="row wrap" style={{ gap: 8 }}>
          <button type="button" className="btn" onClick={p.relatorio}><Printer size={16} aria-hidden />Relatório de vencimentos</button>
          {editar && <button type="button" className="btn" onClick={() => setImportar(true)}><Upload size={16} aria-hidden />Importar planilha</button>}
          {editar && <button type="button" className="btn primary" onClick={p.novoColaborador}><UserPlus size={16} aria-hidden />Novo colaborador</button>}
        </div>
      </PageHead>
      <Abas rotulo="Situação dos exames" abas={FILTROS.map(([k, l]) => [k, l, n(k)] as const)} aba={situacao}
        setAba={(k) => navigate(urlAba("colaboradores", { situacao: k }), true)} />
      <div className="pe-filtros">
        <div className="search">
          <Search size={15} aria-hidden />
          <input className="input" type="search" value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Nome, CPF ou matrícula" aria-label="Buscar colaborador" />
        </div>
        <select className="input" value={status} onChange={(e) => setStatus(e.target.value as typeof status)} aria-label="Vínculo com a empresa">
          <option value="">Ativos e afastados</option>
          <option value="desligado">Desligados</option>
          <option value="todos">Todos</option>
        </select>
      </div>
      {error && !data ? <ErrorBox msg={error} retry={reload} /> : !data ? <Loading /> : lista.length === 0 ? (
        <div className="card">
          {filtrado ? (
            <Vazio compacto cena="colaboradores" titulo="Ninguém com esse filtro" acao={<button type="button" className="btn sm" onClick={limpar}>Ver todos</button>}>
              {situacao === "atencao" ? "Ninguém precisa de exame agora." : "Confira a busca ou escolha outra situação."}
            </Vazio>
          ) : (
            <Vazio cena="colaboradores" titulo="Nenhum colaborador cadastrado ainda" acao={editar ? (
              <div className="row wrap" style={{ gap: 8, justifyContent: "center" }}>
                <button type="button" className="btn" onClick={() => setImportar(true)}><Upload size={16} aria-hidden />Importar planilha</button>
                <button type="button" className="btn primary" onClick={p.novoColaborador}><UserPlus size={16} aria-hidden />Novo colaborador</button>
              </div>
            ) : undefined}>
              {editar ? "Cadastre um por um ou importe a planilha que a empresa já tem. Com a função de cada um, a clínica sabe quais exames pedir."
                : "Quem cuida do cadastro na sua empresa ainda não incluiu ninguém."}
            </Vazio>
          )}
        </div>
      ) : (
        <div className="card flush">
          <div className="table-scroll">
            <table className="t pe-tabela">
              <caption className="sr-only">Colaboradores{situacao ? `: ${FILTROS.find(([k]) => k === situacao)?.[1]}` : ""}</caption>
              <thead><tr><th scope="col">Colaborador</th><th scope="col" className="pe-largo">Função · setor</th><th scope="col">Situação</th><th scope="col" className="pe-largo">Último ASO</th></tr></thead>
              <tbody>
                {lista.slice(0, mostrar).map((t) => (
                  <tr key={t.id} className="click" onClick={() => p.verColaborador(t.id)}>
                    <td>
                      <button type="button" className="pe-nome" onClick={(e) => { e.stopPropagation(); p.verColaborador(t.id); }}>{t.nome}</button>
                      <span className="tiny muted pe-linha">{[t.cpf_fmt || "Sem CPF", t.matricula ? `Matrícula ${t.matricula}` : ""].filter(Boolean).join(" · ")}</span>
                      {funcaoSetor(t) && <span className="tiny muted pe-estreito">{funcaoSetor(t)}</span>}
                      {t.faltam_dados.length > 0 && <span className="tiny pe-falta pe-linha">Falta: {t.faltam_dados.join(", ")}</span>}
                    </td>
                    <td className="pe-largo">{funcaoSetor(t) || <span className="faint">—</span>}</td>
                    <td>
                      <div className="row wrap" style={{ gap: 6 }}>
                        <SituacaoChip s={t.situacao} />
                        {t.proximo && t.situacao !== "desligado" && <span className="tiny muted">{t.proximo < p.hoje ? "venceu" : "vence"} {diaCurto(t.proximo, p.hoje)}</span>}
                        {t.em_aberto && <Chip tone="brand">{rotuloAberto(t.em_aberto)}</Chip>}
                      </div>
                      {t.ultimo_aso && <span className="tiny muted pe-estreito">Último ASO: {dataBr(t.ultimo_aso.data)}{asos && t.ultimo_aso.conclusao ? ` (${t.ultimo_aso.conclusao})` : ""}</span>}
                    </td>
                    <td className="pe-largo">
                      {t.ultimo_aso ? <div className="row wrap" style={{ gap: 6 }}><span className="num">{dataBr(t.ultimo_aso.data)}</span>{asos && <ConclusaoChip c={t.ultimo_aso.conclusao} />}</div>
                        : <span className="faint">—</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {lista.length > mostrar && (
            <div className="row" style={{ justifyContent: "center", padding: 14, borderTop: "1px solid var(--line-soft)" }}>
              <button type="button" className="btn sm" onClick={() => setMostrar((m) => m + LOTE)}>Mostrar mais ({lista.length - mostrar})</button>
            </div>
          )}
        </div>
      )}
      {importar && <Importar onClose={() => setImportar(false)} />}
    </>
  );
}

/** A worker's record: the situation of the exams, the registration, the exams asked for and done, the absences. */
function ColaboradorDrawer({ id, onClose }: { id: number; onClose: () => void }) {
  const p = usePortal();
  const { data: t, error, reload } = useData<Ficha>(`/portal/colaboradores/${id}`);
  const { data: cat } = useData<CatalogoPortal>("/portal/catalogo");
  const [acao, setAcao] = useState<null | "editar" | "desligar" | "afastar">(null);
  const act = useAction();
  const confirmar = useConfirmar();
  const editar = p.pode("colaboradores_editar"), pedir = p.pode("exames_solicitar");
  const voltou = async () => {
    if (!t || !await confirmar({ titulo: `${first(t.nome)} voltou ao trabalho?`, confirmar: "Registrar a volta", cancelar: "Ainda não",
      texto: "Se o afastamento foi de 30 dias ou mais por doença ou acidente, peça o exame de retorno: ele vem antes de a pessoa reassumir a função." })) return;
    // the open absence gets its end (today), which puts the person back to ativo (app/portal_empresa.py); without one, the status alone
    const aberto = t.afastamentos.find((a) => !a.fim);
    await act(() => aberto ? api.patch(`/portal/afastamentos/${aberto.id}`, { fim: p.hoje }) : api.patch(`/portal/colaboradores/${t.id}`, { status: "ativo" }),
      "Volta registrada.");
  };
  const pessoa: Pessoa | null = t && { id: t.id, nome: t.nome, cargo: t.cargo, setor: t.setor, status: t.status, situacao: t.situacao.situacao, pendencias: t.situacao.pendencias };
  const sit = t?.situacao;
  return (
    <>
      <Drawer title={t?.nome ?? "Colaborador"} sub={t ? [funcaoSetor(t), t.unidade].filter(Boolean).join(" · ") || undefined : undefined} onClose={onClose} footer={<>
        <button type="button" className="btn ghost" onClick={onClose}>Fechar</button>
        {pedir && pessoa && <button type="button" className="btn primary" onClick={() => p.pedirExame({ trabalhador: pessoa })}><CalendarPlus size={16} aria-hidden />Pedir exame</button>}
      </>}>
        {error && !t ? <ErrorBox msg={error} retry={reload} /> : !t || !sit ? <Loading /> : (
          <>
            <div className="row wrap" style={{ gap: 8 }}>
              <SituacaoChip s={sit.situacao} />
              {sit.proximo && t.status !== "desligado" && (
                <span className="small muted">{sit.proximo < p.hoje ? `Vencido desde ${dataBr(sit.proximo)}` : `Próximo vencimento: ${dataBr(sit.proximo)}`}</span>
              )}
              {t.status === "desligado" && t.desligamento && <span className="small muted">Desligado em {dataBr(t.desligamento)}</span>}
            </div>
            {editar && (
              <div className="row wrap" style={{ gap: 6 }}>
                <button type="button" className="btn sm" onClick={() => setAcao("editar")}><Pencil size={14} aria-hidden />Editar o cadastro</button>
                {t.status !== "desligado" && <button type="button" className="btn sm" onClick={() => setAcao("afastar")}><Bandage size={14} aria-hidden />Afastamento</button>}
                {t.status === "afastado" && <button type="button" className="btn sm" onClick={() => void voltou()}>Voltou ao trabalho</button>}
                {t.status !== "desligado" && <button type="button" className="btn sm" onClick={() => setAcao("desligar")}><UserMinus size={14} aria-hidden />Desligamento</button>}
              </div>
            )}
            {sit.pendencias.length > 0 && (
              <div className="note small">
                <b>O que falta</b>
                <ul>{sit.pendencias.map((x, i) => <li key={i}>{x.texto}{x.prazo && x.tipo !== "afastado" ? ` Prazo: ${dataBr(x.prazo)}.` : ""}</li>)}</ul>
              </div>
            )}

            <section className="col" style={{ gap: 10 }} aria-labelledby="pe-cad-h">
              <h3 className="pe-h" id="pe-cad-h">Cadastro</h3>
              <div className="pe-grade">
                <Dado rotulo="CPF">{t.cpf_fmt}</Dado>
                <Dado rotulo="Nascimento">{t.nascimento ? `${dataBr(t.nascimento)}${t.idade !== null ? ` (${t.idade} anos)` : ""}` : ""}</Dado>
                <Dado rotulo="Sexo">{SEXO[t.sexo] ?? ""}</Dado>
                <Dado rotulo="Matrícula">{t.matricula}</Dado>
                <Dado rotulo="Admissão">{dataBr(t.admissao)}</Dado>
                {t.desligamento && <Dado rotulo="Desligamento">{dataBr(t.desligamento)}</Dado>}
                <Dado rotulo="Unidade">{t.unidade}</Dado>
                <Dado rotulo="Setor">{t.setor}</Dado>
                <Dado rotulo="Função">{t.cargo}</Dado>
                <Dado rotulo="Celular">{celularFmt(t.telefone)}</Dado>
                <Dado rotulo="E-mail">{t.email}</Dado>
              </div>
            </section>

            {sit.itens.length > 0 && (
              <section className="col" style={{ gap: 4 }} aria-labelledby="pe-venc-h">
                <h3 className="pe-h" id="pe-venc-h">Exames e vencimentos</h3>
                <ul className="list pe-lista">
                  {sit.itens.map((i) => (
                    <li key={i.exame}>
                      <div className="pe-quem">
                        <span className="small" style={{ fontWeight: 500 }}>{i.nome}</span>
                        <span className="tiny muted">{i.ultimo ? `Último em ${dataBr(i.ultimo)}` : "Ainda não feito"} · vence em {dataBr(i.vence_em)}</span>
                      </div>
                      <SituacaoChip s={i.situacao} />
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {t.atendimentos && (
              <section className="col" style={{ gap: 4 }} aria-labelledby="pe-ats-h">
                <h3 className="pe-h" id="pe-ats-h">Exames pedidos e feitos</h3>
                {t.atendimentos.length === 0 ? <p className="small muted">Nenhum exame ainda nesta clínica.</p>
                  : <ul className="list pe-lista">{t.atendimentos.map((a) => <ExameItem key={a.id} a={a} naFicha />)}</ul>}
              </section>
            )}

            {t.afastamentos.length > 0 && (
              <section className="col" style={{ gap: 4 }} aria-labelledby="pe-afast-h">
                <h3 className="pe-h" id="pe-afast-h">Afastamentos</h3>
                <ul className="list pe-lista">
                  {t.afastamentos.map((a) => (
                    <li key={a.id}>
                      <div className="pe-quem">
                        <span className="small" style={{ fontWeight: 500 }}>{cat?.motivos_afastamento[a.motivo] ?? "Afastamento"}</span>
                        <span className="tiny muted">
                          {dataBr(a.inicio)} a {a.fim ? dataBr(a.fim) : "hoje, sem data de volta"} · {plural(Math.max(0, diasEntre(a.inicio, a.fim ?? p.hoje) + (a.fim ? 1 : 0)), "dia", "dias")}
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        )}
      </Drawer>
      {acao === "editar" && t && <ColaboradorForm atual={t} onClose={() => setAcao(null)} />}
      {acao === "desligar" && t && <Desligar t={t} onClose={() => setAcao(null)} />}
      {acao === "afastar" && t && <Afastar t={t} onClose={() => setAcao(null)} />}
    </>
  );
}

interface FormColab {
  nome: string; cpf: string; nascimento: string; sexo: string; matricula: string; admissao: string; unidade_id: string; setor_id: string; cargo_id: string;
  telefone: string; email: string;
}

/** A new worker, or the registration of one (`atual`). Setor and função come from the company's structure; a função
 *  that is not there yet is created here, with what the person does, which is where the clinic reads the exams from. */
function ColaboradorForm({ atual, onClose, onCriado }: { atual?: Ficha; onClose: () => void; onCriado?: (t: Pessoa) => void }) {
  const p = usePortal();
  const { data: est, error: erroEst, reload: recarregarEst } = useData<EstruturaPortal>("/portal/estrutura");
  const act = useAction();
  const inicial = useMemo<FormColab>(() => ({
    nome: atual?.nome ?? "", cpf: atual?.cpf ? mascaraCpf(atual.cpf) : "", nascimento: atual?.nascimento ?? "", sexo: atual?.sexo ?? "",
    matricula: atual?.matricula ?? "", admissao: atual?.admissao ?? "", unidade_id: atual?.unidade_id ? String(atual.unidade_id) : "",
    setor_id: atual?.setor_id ? String(atual.setor_id) : "", cargo_id: atual?.cargo_id ? String(atual.cargo_id) : "",
    telefone: atual?.telefone ? celularFmt(atual.telefone) : "", email: atual?.email ?? "",
  }), [atual]);
  const [f, setF] = useState(inicial);
  const set = (k: keyof FormColab, v: string) => setF((x) => ({ ...x, [k]: v }));
  const [mini, setMini] = useState<null | "setor" | "funcao">(null);
  const sujo = JSON.stringify(f) !== JSON.stringify(inicial);
  const restrSetor = p.acesso.setores.length > 0, restrUnidade = p.acesso.unidades.length > 0;
  const unidades = est?.unidades ?? [];
  const setores = (est?.setores ?? []).filter((s) => !f.unidade_id || !s.unidade_id || String(s.unidade_id) === f.unidade_id);
  const cargos = (est?.cargos ?? []).filter((c) => !f.setor_id || !c.setor_id || String(c.setor_id) === f.setor_id);
  const mudarUnidade = (v: string) => setF((x) => {
    const s = est?.setores.find((y) => String(y.id) === x.setor_id);
    return s && v && s.unidade_id && String(s.unidade_id) !== v ? { ...x, unidade_id: v, setor_id: "", cargo_id: "" } : { ...x, unidade_id: v };
  });
  const mudarSetor = (v: string) => setF((x) => {
    const c = est?.cargos.find((y) => String(y.id) === x.cargo_id);
    return c && v && c.setor_id && String(c.setor_id) !== v ? { ...x, setor_id: v, cargo_id: "" } : { ...x, setor_id: v };
  });
  const num = (v: string) => (v ? Number(v) : null);
  const salvar = async (e: FormEvent) => {
    e.preventDefault();
    const corpo = {
      nome: f.nome.trim(), cpf: f.cpf, nascimento: f.nascimento || null, sexo: f.sexo, matricula: f.matricula.trim(), admissao: f.admissao || null,
      unidade_id: num(f.unidade_id), setor_id: num(f.setor_id), cargo_id: num(f.cargo_id), telefone: f.telefone, email: f.email.trim(),
    };
    if (atual) {
      if (await act(() => api.patch(`/portal/colaboradores/${atual.id}`, corpo), "Cadastro atualizado.")) onClose();
      return;
    }
    const r = await act(() => api.post<{ id: number }>("/portal/colaboradores", corpo));
    if (!r) return;
    onClose();
    const cargo = est?.cargos.find((c) => String(c.id) === f.cargo_id)?.nome, setor = est?.setores.find((s) => String(s.id) === f.setor_id)?.nome;
    onCriado?.({ id: r.id, nome: corpo.nome, cargo, setor, status: "ativo", situacao: "sem_aso" });
  };
  const mudouFuncao = !!atual?.cargo_id && !!f.cargo_id && String(atual.cargo_id) !== f.cargo_id;
  return (
    <Drawer title={atual ? `Editar ${first(atual.nome)}` : "Novo colaborador"} sub={atual ? atual.nome : "Só o nome é obrigatório; CPF, nascimento e função a clínica precisa para o ASO e o eSocial."}
      onClose={onClose} sujo={sujo} footer={<>
        <button type="button" className="btn ghost" onClick={onClose}>Cancelar</button>
        <button type="submit" form="pe-colab" className="btn primary" disabled={f.nome.trim().length < 3}>{atual ? "Salvar" : "Cadastrar"}</button>
      </>}>
      <form id="pe-colab" className="form" onSubmit={salvar}>
        <Field label="Nome completo" obrigatorio>
          <input className="input" value={f.nome} onChange={(e) => set("nome", e.target.value)} required minLength={3} maxLength={160} autoComplete="off" autoFocus={!atual} />
        </Field>
        <div className="two">
          <Field label="CPF"><input className="input" value={f.cpf} onChange={(e) => set("cpf", mascaraCpf(e.target.value))} inputMode="numeric" placeholder="000.000.000-00" autoComplete="off" /></Field>
          <Field label="Data de nascimento"><input className="input" type="date" value={f.nascimento} max={p.hoje} onChange={(e) => set("nascimento", e.target.value)} /></Field>
        </div>
        <div className="two">
          <Field label="Sexo">
            <select className="input" value={f.sexo} onChange={(e) => set("sexo", e.target.value)}>
              <option value="">Não informado</option><option value="F">Feminino</option><option value="M">Masculino</option>
            </select>
          </Field>
          <Field label="Matrícula" hint="A do eSocial, se tiver."><input className="input" value={f.matricula} onChange={(e) => set("matricula", e.target.value)} maxLength={30} autoComplete="off" /></Field>
        </div>
        <Field label="Data de admissão"><input className="input" type="date" value={f.admissao} onChange={(e) => set("admissao", e.target.value)} /></Field>
        {erroEst && !est && <p className="small" role="alert">Não deu para carregar os setores e as funções. <button type="button" className="linkbtn" onClick={recarregarEst}>Tentar de novo</button></p>}
        {unidades.length > 0 && (
          <Field label="Unidade" obrigatorio={restrUnidade}>
            <select className="input" value={f.unidade_id} onChange={(e) => mudarUnidade(e.target.value)} required={restrUnidade}>
              <option value="">{restrUnidade ? "Escolha a unidade" : "Sem unidade"}</option>
              {unidades.map((u) => <option key={u.id} value={u.id}>{u.nome}</option>)}
            </select>
          </Field>
        )}
        <div className="col" style={{ gap: 6 }}>
          <Field label="Setor" obrigatorio={restrSetor}>
            <select className="input" value={f.setor_id} onChange={(e) => mudarSetor(e.target.value)} required={restrSetor}>
              <option value="">{restrSetor ? "Escolha o setor" : setores.length ? "Sem setor" : "Nenhum setor cadastrado"}</option>
              {setores.map((s) => <option key={s.id} value={s.id}>{s.nome}</option>)}
            </select>
          </Field>
          {!restrSetor && mini !== "setor" && <div><button type="button" className="linkbtn" onClick={() => setMini("setor")}><Plus size={13} aria-hidden /> Novo setor</button></div>}
          {mini === "setor" && <NovoSetor unidades={unidades} unidade={f.unidade_id} onCancelar={() => setMini(null)}
            onPronto={(id, unidade) => { setF((x) => ({ ...x, setor_id: String(id), unidade_id: unidade || x.unidade_id, cargo_id: "" })); setMini(null); }} />}
        </div>
        <div className="col" style={{ gap: 6 }}>
          <Field label="Função" hint="É pela função que a clínica sabe os riscos e os exames de cada um.">
            <select className="input" value={f.cargo_id} onChange={(e) => set("cargo_id", e.target.value)}>
              <option value="">{cargos.length ? "Escolha a função" : "Nenhuma função cadastrada"}</option>
              {cargos.map((c) => <option key={c.id} value={c.id}>{c.nome}{c.cbo ? ` (CBO ${c.cbo})` : ""}</option>)}
            </select>
          </Field>
          {mini !== "funcao" && <div><button type="button" className="linkbtn" onClick={() => setMini("funcao")}><Plus size={13} aria-hidden /> Nova função</button></div>}
          {mini === "funcao" && <NovaFuncao setores={est?.setores ?? []} setor={f.setor_id} exigeSetor={restrSetor} onCancelar={() => setMini(null)}
            onPronto={(id, setor) => { setF((x) => ({ ...x, cargo_id: String(id), setor_id: setor || x.setor_id })); setMini(null); }} />}
          {mudouFuncao && <p className="note small">Mudou de função? Antes da mudança vem o exame de mudança de riscos: peça em “Pedir exame”.</p>}
        </div>
        <div className="two">
          <Field label="Celular" hint="Com DDD. A clínica pode avisar a pessoa do exame.">
            <input className="input" type="tel" inputMode="tel" value={f.telefone} onChange={(e) => set("telefone", e.target.value)} placeholder="(11) 98765-4321" autoComplete="off" />
          </Field>
          <Field label="E-mail"><input className="input" type="email" value={f.email} onChange={(e) => set("email", e.target.value)} autoComplete="off" /></Field>
        </div>
      </form>
    </Drawer>
  );
}

/** Enter in a small form inside a bigger one does the small one's job, never the bigger one's. */
const enterFaz = (fazer: () => void) => (e: React.KeyboardEvent) => { if (e.key === "Enter") { e.preventDefault(); fazer(); } };

function NovoSetor({ unidades, unidade, onPronto, onCancelar }: { unidades: EstruturaPortal["unidades"]; unidade: string;
  onPronto: (id: number, unidade: string) => void; onCancelar: () => void }) {
  const [nome, setNome] = useState("");
  const [u, setU] = useState(unidade);
  const act = useAction();
  const criar = async () => {
    if (nome.trim().length < 2) return;
    const r = await act(() => api.post<{ id: number }>("/portal/setores", { nome: nome.trim(), unidade_id: u ? Number(u) : null }), "Setor criado.");
    if (r) onPronto(r.id, u);
  };
  return (
    <div className="pe-caixa" role="group" aria-label="Novo setor">
      <Field label="Nome do setor" obrigatorio><input className="input" value={nome} onChange={(e) => setNome(e.target.value)} onKeyDown={enterFaz(() => void criar())} maxLength={120} autoFocus /></Field>
      {unidades.length > 0 && (
        <Field label="Unidade">
          <select className="input" value={u} onChange={(e) => setU(e.target.value)}>
            <option value="">Sem unidade</option>
            {unidades.map((x) => <option key={x.id} value={x.id}>{x.nome}</option>)}
          </select>
        </Field>
      )}
      <div className="row wrap" style={{ gap: 8 }}>
        <button type="button" className="btn sm primary" onClick={() => void criar()} disabled={nome.trim().length < 2}>Criar setor</button>
        <button type="button" className="btn sm ghost" onClick={onCancelar}>Cancelar</button>
      </div>
    </div>
  );
}

function NovaFuncao({ setores, setor, exigeSetor, onPronto, onCancelar }: { setores: EstruturaPortal["setores"]; setor: string; exigeSetor: boolean;
  onPronto: (id: number, setor: string) => void; onCancelar: () => void }) {
  const [g, setG] = useState({ nome: "", setor_id: setor, cbo: "", descricao: "" });
  const act = useAction();
  const pronto = g.nome.trim().length >= 2 && (!exigeSetor || !!g.setor_id);
  const criar = async () => {
    if (!pronto) return;
    const r = await act(() => api.post<{ id: number }>("/portal/cargos", {
      nome: g.nome.trim(), setor_id: g.setor_id ? Number(g.setor_id) : null, cbo: g.cbo.replace(/\D/g, ""), descricao: g.descricao.trim(),
    }), "Função criada.");
    if (r) onPronto(r.id, g.setor_id);
  };
  return (
    <div className="pe-caixa" role="group" aria-label="Nova função">
      <Field label="Nome da função" obrigatorio>
        <input className="input" value={g.nome} onChange={(e) => setG({ ...g, nome: e.target.value })} onKeyDown={enterFaz(() => void criar())} maxLength={120} placeholder="Ex.: Auxiliar de produção" autoFocus />
      </Field>
      <div className="two">
        <Field label="Setor" obrigatorio={exigeSetor}>
          <select className="input" value={g.setor_id} onChange={(e) => setG({ ...g, setor_id: e.target.value })}>
            <option value="">{exigeSetor ? "Escolha o setor" : "Sem setor"}</option>
            {setores.map((s) => <option key={s.id} value={s.id}>{s.nome}</option>)}
          </select>
        </Field>
        <Field label="CBO" hint="Se souber: 6 números."><input className="input" value={g.cbo} onChange={(e) => setG({ ...g, cbo: e.target.value })} onKeyDown={enterFaz(() => void criar())} inputMode="numeric" maxLength={7} /></Field>
      </div>
      <Field label="O que a pessoa faz no dia a dia" hint="Máquinas e ferramentas, produtos que usa, trabalho em altura, peso, ruído, turno da noite, direção. É daqui que a clínica tira os riscos e define os exames: quanto mais claro, menos perguntas depois.">
        <textarea className="input" rows={4} value={g.descricao} onChange={(e) => setG({ ...g, descricao: e.target.value })} maxLength={3000} />
      </Field>
      <div className="row wrap" style={{ gap: 8 }}>
        <button type="button" className="btn sm primary" onClick={() => void criar()} disabled={!pronto}>Criar função</button>
        <button type="button" className="btn sm ghost" onClick={onCancelar}>Cancelar</button>
      </div>
    </div>
  );
}

interface Desligamento { dispensavel: boolean; prazo: string; texto: string }

/** The company tells the dismissal: the answer says whether the exame demissional can be waived (NR-7, 7.5.11). */
function Desligar({ t, onClose }: { t: Ficha; onClose: () => void }) {
  const p = usePortal();
  const act = useAction();
  const [dia, setDia] = useState(t.desligamento ?? "");
  const [r, setR] = useState<Desligamento | null>(null);
  const enviar = async (e: FormEvent) => {
    e.preventDefault();
    if (!dia) return;
    const x = await act(() => api.post<Desligamento>(`/portal/colaboradores/${t.id}/desligar`, { data: dia }), "Desligamento registrado.");
    if (x) setR(x);
  };
  const pedirDemissional = () => {
    onClose();
    p.pedirExame({ trabalhador: { id: t.id, nome: t.nome, cargo: t.cargo, setor: t.setor, status: dia <= p.hoje ? "desligado" : t.status }, tipo: "demissional" });
  };
  return (
    <Drawer title={`Desligamento de ${first(t.nome)}`} sub={t.nome} onClose={onClose} sujo={!r && dia !== (t.desligamento ?? "")} footer={r ? <>
      <button type="button" className="btn ghost" onClick={onClose}>Fechar</button>
      {p.pode("exames_solicitar") && <button type="button" className={`btn ${r.dispensavel ? "" : "primary"}`} onClick={pedirDemissional}><CalendarPlus size={16} aria-hidden />Pedir o demissional</button>}
    </> : <>
      <button type="button" className="btn ghost" onClick={onClose}>Cancelar</button>
      <button type="submit" form="pe-desligar" className="btn primary" disabled={!dia}>Registrar o desligamento</button>
    </>}>
      {r ? (
        <div className={`note ${r.dispensavel ? "pe-ok" : ""}`} role="status">
          <b>{r.dispensavel ? "O exame demissional pode ser dispensado" : "Falta o exame demissional"}</b>
          <p style={{ marginTop: 4 }}>{r.texto}</p>
          {r.dispensavel ? <p className="small" style={{ marginTop: 6 }}>Se a empresa preferir fazer o exame mesmo assim, é só pedir.</p>
            : <p style={{ marginTop: 6 }}>Prazo: até <b>{dataBr(r.prazo)}</b>.</p>}
        </div>
      ) : (
        <form id="pe-desligar" className="form" onSubmit={enviar}>
          <p className="small muted">Avise assim que souber, mesmo que a data ainda não tenha chegado. O Navid confere se o exame demissional pode ser dispensado: pela NR-7, ele não é preciso quando o último exame clínico foi há pouco tempo.</p>
          <Field label="Data do desligamento" hint="O último dia do contrato." obrigatorio>
            <input className="input" type="date" required value={dia} min={t.admissao ?? undefined} onChange={(e) => setDia(e.target.value)} autoFocus />
          </Field>
        </form>
      )}
    </Drawer>
  );
}

/** An absence (only the reason, never a diagnosis). 30 days or more for an illness or an accident: the return asks for
 *  the exame de retorno before the person takes the job again (NR-7, 7.5.9). */
function Afastar({ t, onClose }: { t: Ficha; onClose: () => void }) {
  const p = usePortal();
  const { data: cat } = useData<CatalogoPortal>("/portal/catalogo");
  const act = useAction();
  const [f, setF] = useState({ inicio: "", fim: "", motivo: "doenca" });
  const dias = f.inicio ? diasEntre(f.inicio, f.fim || p.hoje) + (f.fim ? 1 : 0) : 0;
  const retorno = MOTIVOS_RETORNO.includes(f.motivo) && dias >= 30;
  const enviar = async (e: FormEvent) => {
    e.preventDefault();
    if (!f.inicio) return;
    if (await act(() => api.post(`/portal/colaboradores/${t.id}/afastamentos`, { inicio: f.inicio, fim: f.fim || null, motivo: f.motivo }), "Afastamento registrado.")) onClose();
  };
  const motivos = Object.entries(cat?.motivos_afastamento ?? { doenca: "Doença" });
  return (
    <Drawer title={`Afastamento de ${first(t.nome)}`} sub={t.nome} onClose={onClose} sujo={!!(f.inicio || f.fim || f.motivo !== "doenca")} footer={<>
      <button type="button" className="btn ghost" onClick={onClose}>Cancelar</button>
      <button type="submit" form="pe-afastar" className="btn primary" disabled={!f.inicio}>Registrar o afastamento</button>
    </>}>
      <form id="pe-afastar" className="form" onSubmit={enviar}>
        <div className="two">
          <Field label="Início" obrigatorio><input className="input" type="date" required value={f.inicio} onChange={(e) => setF({ ...f, inicio: e.target.value })} autoFocus /></Field>
          <Field label="Último dia afastado" hint="Em branco: ainda afastado."><input className="input" type="date" value={f.fim} min={f.inicio || undefined} onChange={(e) => setF({ ...f, fim: e.target.value })} /></Field>
        </div>
        <Field label="Motivo" hint="Só o motivo, sem diagnóstico.">
          <select className="input" value={f.motivo} onChange={(e) => setF({ ...f, motivo: e.target.value })}>
            {motivos.map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </Field>
        {retorno ? <p className="note small" role="status">Com {dias} dias, a volta pede o exame de retorno ao trabalho: peça antes de a pessoa reassumir a função.</p>
          : <p className="small muted">Afastamento de 30 dias ou mais por doença ou acidente, do trabalho ou não, pede o exame de retorno antes de a pessoa voltar à função.</p>}
      </form>
    </Drawer>
  );
}

/* ---------------------------------------------------------------- importing a spreadsheet */
interface LinhaPrevia { n: number; dados: Record<string, string>; erros: string[]; avisos: string[]; acao: "novo" | "atualizar"; trabalhador_id: number | null }
interface Previa {
  colunas: string[]; mapa: Record<string, number>; campos: Record<string, string>; linhas: LinhaPrevia[]; avisos: string[];
  resumo: { total: number; novos: number; atualizar: number; com_erro: number };
}
interface Importado { criados: number; atualizados: number; falhas: { linha: number; nome: string; erro: string }[] }
const MOSTRA_PREVIA = 300;

/** The company's own spreadsheet, read and checked line by line before anything is saved; then the lines without an
 *  error go in (a CPF or a matrícula already there updates that worker instead of repeating them). */
function Importar({ onClose }: { onClose: () => void }) {
  const { data: cat } = useData<CatalogoPortal>("/portal/catalogo");
  const act = useAction();
  const toast = useToast();
  const [modo, setModo] = useState<"arquivo" | "colar">("arquivo");
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [texto, setTexto] = useState("");
  const [previa, setPrevia] = useState<Previa | null>(null);
  const [feito, setFeito] = useState<Importado | null>(null);
  const [ver, setVer] = useState<"problemas" | "todas">("todas");
  const [ocupado, setOcupado] = useState(false);
  const boas = previa ? previa.linhas.filter((l) => !l.erros.length) : [];
  const pronto = modo === "arquivo" ? !!arquivo : !!texto.trim();
  const conferir = async (e: FormEvent) => {
    e.preventDefault();
    if (!pronto) return;
    if (modo === "arquivo" && arquivo && arquivo.size > 10 * 1024 * 1024) { toast("A planilha passou de 10 MB. Divida em partes menores.", true); return; }
    setOcupado(true);
    // nothing is saved yet: no screen needs to fetch again
    const r = await act(async () => api.post<Previa>("/portal/importar/previa", modo === "arquivo" && arquivo ? { arquivo: await lerArquivo(arquivo) } : { texto }), undefined, []);
    setOcupado(false);
    if (r) { setPrevia(r); setVer(r.linhas.some((l) => l.erros.length || l.avisos.length) ? "problemas" : "todas"); }
  };
  const importar = async () => {
    setOcupado(true);
    const r = await act(() => api.post<Importado>("/portal/importar/confirmar", { linhas: boas.map((l) => ({ n: l.n, dados: l.dados })) }));
    setOcupado(false);
    if (r) { setFeito(r); setPrevia(null); }
  };
  const campos = Object.values(cat?.campos_importacao ?? {});
  const lidas = previa ? Object.entries(previa.mapa).map(([k, j]) => `${previa.campos[k] ?? k} (${previa.colunas[j] ?? "?"})`) : [];
  const usadas = new Set(Object.values(previa?.mapa ?? {}));
  const deFora = previa ? previa.colunas.filter((c, j) => c && !usadas.has(j)) : [];
  const problemas = previa ? previa.linhas.filter((l) => l.erros.length || l.avisos.length) : [];
  const linhas = ver === "problemas" ? problemas : previa?.linhas ?? [];
  let footer: ReactNode;
  if (feito) footer = <button type="button" className="btn primary" onClick={onClose}>Fechar</button>;
  else if (previa) footer = <>
    <button type="button" className="btn ghost" onClick={() => setPrevia(null)}>Voltar</button>
    <button type="button" className="btn primary" onClick={() => void importar()} disabled={!boas.length || ocupado}>
      {ocupado ? "Importando" : boas.length ? `Importar ${plural(boas.length, "linha", "linhas")}` : "Nenhuma linha para importar"}
    </button>
  </>;
  else footer = <>
    <button type="button" className="btn ghost" onClick={onClose}>Cancelar</button>
    <button type="submit" form="pe-importar" className="btn primary" disabled={!pronto || ocupado}>{ocupado ? "Lendo a planilha" : "Conferir"}</button>
  </>;
  return (
    <Drawer centro title="Importar colaboradores" sub={feito ? "Pronto." : previa ? "Confira antes de importar: nada foi gravado ainda." : "Da planilha que a empresa já tem."}
      onClose={onClose} sujo={!feito && (pronto || !!previa)} footer={footer}>
      {feito ? (
        <div className="col" style={{ gap: 12 }}>
          <div className="note pe-ok" role="status">
            <b>Importação feita</b>
            <p style={{ marginTop: 4 }}>{plural(feito.criados, "colaborador cadastrado", "colaboradores cadastrados")} e {plural(feito.atualizados, "cadastro atualizado", "cadastros atualizados")}.</p>
          </div>
          {feito.falhas.length > 0 && (
            <>
              <p className="small">Estas linhas não entraram. Corrija na planilha e importe de novo: quem já entrou é atualizado, não repetido.</p>
              <ul className="list">{feito.falhas.map((x) => <li key={`${x.linha}-${x.nome}`} className="small"><span><b>Linha {x.linha}</b>{x.nome ? `, ${x.nome}` : ""}: <span className="pe-erro">{x.erro}</span></span></li>)}</ul>
            </>
          )}
        </div>
      ) : previa ? (
        <div className="col" style={{ gap: 12 }}>
          <div className="row wrap" style={{ gap: 6 }}>
            <Chip tone="ok">{plural(previa.resumo.novos, "cadastro novo", "cadastros novos")}</Chip>
            {previa.resumo.atualizar > 0 && <Chip tone="brand">{plural(previa.resumo.atualizar, "cadastro a atualizar", "cadastros a atualizar")}</Chip>}
            {previa.resumo.com_erro > 0 && <Chip tone="bad">{plural(previa.resumo.com_erro, "linha com erro", "linhas com erro")}</Chip>}
          </div>
          {previa.avisos.map((a) => <p key={a} className="note small">{a}</p>)}
          <p className="tiny muted">Colunas lidas: {lidas.join(", ")}.{deFora.length > 0 && ` Ficaram de fora: ${deFora.join(", ")}.`}</p>
          {previa.resumo.com_erro > 0 && <p className="small">As linhas com erro ficam de fora; as outras entram. Depois, corrija a planilha e importe de novo.</p>}
          {problemas.length > 0 && problemas.length < previa.linhas.length && (
            <Abas rotulo="Linhas da planilha" abas={[["problemas", "Com erro ou aviso", problemas.length], ["todas", "Todas", previa.linhas.length]] as const} aba={ver} setAba={setVer} />
          )}
          <div className="table-scroll">
            <table className="t pe-previa">
              <caption className="sr-only">Linhas lidas da planilha</caption>
              <thead><tr><th scope="col">Linha</th><th scope="col">Nome</th><th scope="col">CPF</th><th scope="col">Função · setor</th><th scope="col">O que acontece</th></tr></thead>
              <tbody>
                {linhas.slice(0, MOSTRA_PREVIA).map((l) => (
                  <tr key={l.n}>
                    <td className="num">{l.n}</td>
                    <td>{l.dados.nome || <span className="faint">—</span>}</td>
                    <td className="num">{l.dados.cpf ? mascaraCpf(l.dados.cpf) : <span className="faint">—</span>}</td>
                    <td>{funcaoSetor(l.dados) || <span className="faint">—</span>}</td>
                    <td>
                      <div className="col" style={{ gap: 3 }}>
                        {l.erros.length ? <span className="small pe-erro">Fica de fora: {l.erros.join(" ")}</span>
                          : <span><Chip tone={l.acao === "novo" ? "ok" : "brand"}>{l.acao === "novo" ? "Novo" : "Atualiza o cadastro"}</Chip></span>}
                        {l.avisos.map((a) => <span key={a} className="tiny pe-aviso">{a}</span>)}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {linhas.length > MOSTRA_PREVIA && <p className="tiny muted">Mostrando {MOSTRA_PREVIA} de {linhas.length} linhas. Todas as linhas sem erro entram.</p>}
        </div>
      ) : (
        <form id="pe-importar" className="form" onSubmit={conferir}>
          <p className="small">
            A primeira linha da planilha precisa ter os títulos das colunas. O Navid reconhece {campos.length ? campos.join(", ") : "nome, CPF, nascimento, admissão, setor, função e celular"}. Só o nome é obrigatório; a função faz a clínica saber os exames.
          </p>
          <Abas rotulo="Como enviar a planilha" abas={[["arquivo", "Enviar o arquivo"], ["colar", "Colar as linhas"]] as const} aba={modo} setAba={setModo} />
          {modo === "arquivo" ? (
            <Field label="Planilha" hint="Excel (.xlsx), LibreOffice (.ods) ou .csv, até 10 MB.">
              <input className="input" type="file" accept=".xlsx,.ods,.csv,.txt" onChange={(e) => setArquivo(e.target.files?.[0] ?? null)} />
            </Field>
          ) : (
            <Field label="Linhas copiadas da planilha" hint="No Excel, selecione as linhas com os títulos, copie e cole aqui.">
              <textarea className="input" rows={8} value={texto} onChange={(e) => setTexto(e.target.value)} spellCheck={false} />
            </Field>
          )}
          <p className="tiny muted">Nada é gravado agora: primeiro você confere o que vai entrar e o que tem erro.</p>
        </form>
      )}
    </Drawer>
  );
}

/* ---------------------------------------------------------------- the report of who needs an exam */
const PERIODOS_RELATORIO = [30, 60, 90] as const;

/** The printable report of who needs an exam (GET /portal/vencimentos): without ASO, overdue or with an exam pending,
 *  and who falls due in the period chosen. It opens in a new tab, to print, save as PDF or send to the managers. */
function RelatorioVencimentos({ onClose }: { onClose: () => void }) {
  const p = usePortal();
  const [dias, setDias] = useState<(typeof PERIODOS_RELATORIO)[number]>(60);
  const restrito = p.acesso.setores.length > 0 || p.acesso.unidades.length > 0;
  const rotulo = useId();
  const abrir = () => { abrirFolha(`/portal/vencimentos?dias=${dias}`); onClose(); };
  return (
    <Drawer centro pequeno title="Relatório de vencimentos" onClose={onClose} footer={<>
      <button type="button" className="btn ghost" onClick={onClose}>Cancelar</button>
      <button type="button" className="btn primary" onClick={abrir}><Printer size={16} aria-hidden />Abrir o relatório</button>
    </>}>
      <div className="form">
        <p className="small">
          Quem está sem ASO, com exame vencido ou pendente, e quem vence no período{restrito ? ", nas áreas do seu acesso" : ""}. Abre numa aba
          nova, pronto para imprimir, salvar em PDF ou mandar aos gestores.
        </p>
        <div className="field">
          <span id={rotulo}>Incluir quem vence nos próximos</span>
          <div className="toggle-row" role="radiogroup" aria-labelledby={rotulo}>
            {PERIODOS_RELATORIO.map((d) => (
              <button key={d} type="button" role="radio" aria-checked={dias === d} className={`opt ${dias === d ? "on" : ""}`} onClick={() => setDias(d)}>{d} dias</button>
            ))}
          </div>
        </div>
        <p className="tiny muted">Só datas e situações: o resultado dos exames fica com a clínica, sob sigilo médico.</p>
      </div>
    </Drawer>
  );
}

/* ---------------------------------------------------------------- Exames */
const FILTROS_EXAME = [["andamento", "Em andamento"], ["concluidos", "Concluídos"], ["todos", "Todos"]] as const;
type FiltroExame = (typeof FILTROS_EXAME)[number][0];
const STATUS_EXAME: Record<FiltroExame, string> = { andamento: "solicitado,agendado,aguardando,em_atendimento", concluidos: "concluido", todos: "" };

function Exames() {
  const p = usePortal();
  const loc = useLocation();
  const f = loc.params.get("filtro");
  const filtro: FiltroExame = f === "concluidos" || f === "todos" ? f : "andamento";
  const { data, error, reload } = useData<{ atendimentos: AtendimentoLinha[] }>(`/portal/atendimentos${STATUS_EXAME[filtro] ? `?status=${STATUS_EXAME[filtro]}` : ""}`, 60000);
  const act = useAction();
  const confirmar = useConfirmar();
  const [mostrar, setMostrar] = useState(LOTE);
  useEffect(() => { setMostrar(LOTE); }, [filtro]);
  const cancelar = async (a: AtendimentoLinha) => {
    if (!await confirmar({ titulo: `Cancelar o exame de ${first(a.nome)}?`, perigo: true, confirmar: "Cancelar o pedido", cancelar: "Manter",
      texto: `O exame ${a.tipo_nome.toLowerCase()} sai da lista da clínica${a.status === "agendado" ? " e o horário marcado fica livre" : ""}. Se precisar depois, é só pedir de novo.` })) return;
    await act(() => api.post(`/portal/atendimentos/${a.id}/cancelar`, {}), "Pedido cancelado.");
  };
  const lista = data?.atendimentos ?? [];
  return (
    <>
      <PageHead title="Exames" sub="Cada exame, do pedido ao ASO. A empresa vê o andamento e, no fim, o ASO com apto ou inapto; os resultados ficam com a clínica, sob sigilo médico.">
        {p.pode("exames_solicitar") && <button type="button" className="btn primary" onClick={() => p.pedirExame()}><CalendarPlus size={16} aria-hidden />Pedir exame</button>}
      </PageHead>
      <Abas rotulo="Exames" abas={FILTROS_EXAME} aba={filtro} setAba={(k) => navigate(urlAba("exames", { filtro: k === "andamento" ? "" : k }), true)} />
      {error && !data ? <ErrorBox msg={error} retry={reload} /> : !data ? <Loading /> : lista.length === 0 ? (
        <div className="card">
          <Vazio compacto cena={filtro === "concluidos" ? "aso" : "exames"}
            titulo={filtro === "andamento" ? "Nenhum exame em andamento" : filtro === "concluidos" ? "Nenhum exame concluído ainda" : "Nenhum exame ainda"}
            acao={p.pode("exames_solicitar") && filtro !== "concluidos" ? <button type="button" className="btn sm primary" onClick={() => p.pedirExame()}><CalendarPlus size={14} aria-hidden />Pedir exame</button> : undefined}>
            {filtro === "concluidos" ? "Quando a clínica concluir um exame, o ASO fica aqui." : "Peça um exame e acompanhe aqui: a clínica marca o dia, a pessoa faz os exames e o ASO sai no fim."}
          </Vazio>
        </div>
      ) : (
        <section className="card" aria-label="Lista de exames">
          <ul className="list pe-lista">{lista.slice(0, mostrar).map((a) => <ExameItem key={a.id} a={a} cancelar={(x) => void cancelar(x)} />)}</ul>
          {lista.length > mostrar && (
            <div className="row" style={{ justifyContent: "center", paddingTop: 12 }}>
              <button type="button" className="btn sm" onClick={() => setMostrar((m) => m + LOTE)}>Mostrar mais ({lista.length - mostrar})</button>
            </div>
          )}
        </section>
      )}
      {(p.pode("exames_solicitar") || p.pode("colaboradores_ver")) && lista.some((a) => ANTES_DO_EXAME.includes(a.status)) && (
        <p className="tiny muted">A guia de encaminhamento traz o dia, o endereço e o preparo de cada exame (jejum, repouso auditivo). Imprima ou salve em PDF e mande para a pessoa antes do exame.</p>
      )}
    </>
  );
}

/** The request of an exam: who, which type (with when the NR-7 asks for it) and when. When the clinic opened its
 *  calendar to the companies (GET /portal/horarios), the person picks a day and a free time and the exam is booked at
 *  once, with the guide to hand the worker right after; otherwise, or by choice, it is a request with a preferred day
 *  and the clinic books it. */
function PedirExame({ inicial, onClose }: { inicial: PedidoInicial; onClose: () => void }) {
  const p = usePortal();
  const toast = useToast();
  const { data: cat, error: erroCat, reload: recarregarCat } = useData<CatalogoPortal>("/portal/catalogo");
  const { data: est } = useData<EstruturaPortal>("/portal/estrutura");
  const [quem, setQuem] = useState<Pessoa | null>(inicial.trabalhador ?? null);
  const [tipo, setTipo] = useState<TipoExame | "">(inicial.tipo ?? (inicial.trabalhador ? tipoSugerido(inicial.trabalhador) : ""));
  const [escolheuTipo, setEscolheuTipo] = useState(!!inicial.tipo);
  const [dia, setDia] = useState("");
  const [obs, setObs] = useState("");
  const [novoCargo, setNovoCargo] = useState("");
  // the clinic's calendar, a week at a time. Whether it is open to the companies is known at its first answer and kept
  // while another week loads, so the form does not jump between the two ways
  const [de, setDe] = useState(p.hoje);
  const agenda = useData<Agenda>(`/portal/horarios?de=${de}&dias=7`);
  const [ligada, setLigada] = useState<boolean | null>(null);
  const [endereco, setEndereco] = useState("");
  useEffect(() => {
    if (!agenda.data) return;
    setLigada(agenda.data.ligada);
    if (agenda.data.endereco) setEndereco(agenda.data.endereco);
  }, [agenda.data]);
  const [modo, setModo] = useState<"marcar" | "pedir">("marcar");
  const marcar = ligada === true && modo === "marcar";
  const [quando, setQuando] = useState("");
  const [conflito, setConflito] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const ocupado = useRef(false);
  const [feito, setFeito] = useState<{ id: number; quando: string; nome: string; tipo: TipoExame } | null>(null);
  // the focus follows what changed: the notice of a time taken, or the guide once the exam is booked
  const avisoRef = useRef<HTMLParagraphElement>(null);
  const guiaRef = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (conflito) avisoRef.current?.focus(); }, [conflito]);
  useEffect(() => { if (feito) guiaRef.current?.focus(); }, [feito]);
  // a time that filled up meanwhile (the calendar comes again after any save) is no longer the one chosen
  useEffect(() => {
    const d = agenda.data;
    if (!d?.ligada || !quando) return;
    const doDia = d.dias.find((x) => x.dia === quando.slice(0, 10));
    if (doDia && !doDia.horarios.some((h) => h.quando === quando && h.livres > 0)) setQuando("");
  }, [agenda.data, quando]);
  const escolher = (t: Pessoa | null) => {
    setQuem(t);
    if (t && (!escolheuTipo || t.status === "desligado")) setTipo(tipoSugerido(t));
  };
  const mudarSemana = (n: number) => { setDe((x) => somarDias(x, n)); setQuando(""); setConflito(null); };
  const escolherHora = (q: string) => { setQuando(q); setConflito(null); };
  const desligado = quem?.status === "desligado";
  const abrindo = ligada === null && !agenda.error;  // the calendar's first answer has not come yet
  // the button stays enabled while sending (a second click is ignored), so the focus stays on it
  const pronto = !!quem && !!tipo && !abrindo && (!marcar || !!quando);
  const sujo = !feito && ((!inicial.trabalhador && !!quem) || !!dia || !!obs.trim() || !!novoCargo || !!quando);
  const enviar = async (e: FormEvent) => {
    e.preventDefault();
    if (!quem || !tipo || !pronto || ocupado.current) return;
    ocupado.current = true;
    setEnviando(true);
    setConflito(null);
    document.body.classList.add("salvando");
    try {
      const r = await api.post<{ id: number; agendado_para: string | null }>("/portal/atendimentos", {
        trabalhador_id: quem.id, tipo, observacao: obs.trim(), novo_cargo_id: tipo === "mudanca" && novoCargo ? Number(novoCargo) : null,
        ...(marcar ? { agendado_para: quando } : { data_preferida: dia || null }),
      });
      recarregar();
      if (r.agendado_para) setFeito({ id: r.id, quando: r.agendado_para, nome: quem.nome, tipo });
      else {
        onClose();
        toast("Pedido enviado à clínica.", false, { rotulo: "Imprimir a guia", fazer: () => abrirFolha(`/portal/atendimentos/${r.id}/guia`) });
      }
    } catch (x) {
      const er = x as ApiError;
      // a 409: the time was taken a moment ago, the clinic stopped the companies' booking, or this person already has an
      // exam of this type open. The calendar comes again: the time stays chosen only if it is still free (the effect above)
      if (er.status === 409 && marcar) { setConflito(er.message); agenda.reload(); }
      else toast(er.message, true);
    } finally {
      ocupado.current = false;
      setEnviando(false);
      document.body.classList.remove("salvando");
    }
  };

  if (feito) return (
    <Drawer title="Exame marcado" sub={`${feito.nome} · ${TIPO_NOME[feito.tipo]}`} onClose={onClose} footer={<>
      <button type="button" className="btn ghost" onClick={onClose}>Fechar</button>
      <button type="button" className="btn primary" ref={guiaRef} onClick={() => abrirFolha(`/portal/atendimentos/${feito.id}/guia`)}>
        <Printer size={16} aria-hidden />Imprimir a guia
      </button>
    </>}>
      <div className="note pe-ok" role="status">
        <b>Marcado para {quandoLongo(feito.quando)}</b>
        {endereco && <p style={{ marginTop: 4 }}>Na clínica: {endereco}.</p>}
      </div>
      <p className="small">
        Mande a guia de encaminhamento para {first(feito.nome)}: ela traz o dia, o horário, o endereço e o preparo de cada exame, como jejum e repouso
        auditivo. Imprima, ou salve em PDF e mande pelo WhatsApp.
      </p>
      <p className="small muted">O exame aparece em Exames, com o andamento até o ASO. Se a pessoa não puder ir, cancele por lá: o horário fica livre para outra pessoa.</p>
    </Drawer>
  );

  return (
    <Drawer title="Pedir exame" onClose={onClose} sujo={sujo}
      sub={marcar ? "Escolha o dia e o horário na agenda da clínica: o exame já fica marcado. Ele aparece em Exames, com o andamento até o ASO."
        : "A clínica marca o dia e o horário. O pedido aparece em Exames, com o andamento até o ASO."}
      footer={<>
        <button type="button" className="btn ghost" onClick={onClose}>Cancelar</button>
        <button type="submit" form="pe-pedido" className="btn primary" disabled={!pronto}>
          {marcar ? <><CalendarCheck size={16} aria-hidden />{enviando ? "Marcando" : "Marcar o exame"}</> : <><Send size={16} aria-hidden />{enviando ? "Enviando" : "Enviar o pedido"}</>}
        </button>
      </>}>
      <form id="pe-pedido" className="form" onSubmit={enviar}>
        <div className="field" role="group" aria-labelledby="pe-quem-r">
          <span id="pe-quem-r">Colaborador<i className="obrig" aria-hidden> *</i></span>
          <EscolherColaborador valor={quem} setValor={escolher} />
        </div>
        {quem?.em_aberto && <p className="note small">{first(quem.nome)} já tem um exame em aberto ({detalheAberto(quem.em_aberto).replace(/^./, (c) => c.toLowerCase())}). Confira em Exames antes de pedir outro.</p>}
        <fieldset className="pe-opcoes">
          <legend>Tipo de exame<i className="obrig" aria-hidden> *</i></legend>
          {erroCat && !cat ? <p className="small" role="alert">{erroCat} <button type="button" className="linkbtn" onClick={recarregarCat}>Tentar de novo</button></p>
            : !cat ? <p className="small muted">Carregando os tipos de exame.</p>
              : cat.tipos_exame.map((t) => (
                <label key={t.chave} className="pe-opcao">
                  <input type="radio" name="pe-tipo" value={t.chave} checked={tipo === t.chave} disabled={desligado && t.chave !== "demissional"} required
                    onChange={() => { setTipo(t.chave); setEscolheuTipo(true); }} />
                  <span className="col"><b className="small">{t.nome}</b><span className="tiny muted">{t.quando}</span></span>
                </label>
              ))}
        </fieldset>
        {desligado && quem && <p className="tiny muted">{first(quem.nome)} está desligado(a): só o exame demissional.</p>}
        {tipo === "mudanca" && (
          <Field label="Nova função" hint="Os exames saem dos riscos da nova função. Se a mudança já está no cadastro, deixe como está.">
            <select className="input" value={novoCargo} onChange={(e) => setNovoCargo(e.target.value)}>
              <option value="">A função do cadastro</option>
              {(est?.cargos ?? []).map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
            </select>
          </Field>
        )}
        {abrindo ? <p className="small muted" aria-live="polite">Abrindo a agenda da clínica.</p>
          : ligada ? (
            <fieldset className="pe-opcoes">
              <legend>Quando</legend>
              <label className="pe-opcao">
                <input type="radio" name="pe-modo" value="marcar" checked={modo === "marcar"} onChange={() => setModo("marcar")} />
                <span className="col"><b className="small">Escolher o dia e o horário agora</b><span className="tiny muted">Na agenda da clínica: o exame já fica marcado.</span></span>
              </label>
              <label className="pe-opcao">
                <input type="radio" name="pe-modo" value="pedir" checked={modo === "pedir"} onChange={() => setModo("pedir")} />
                <span className="col"><b className="small">Deixar a clínica marcar</b><span className="tiny muted">Diga o dia que a empresa prefere; a clínica confirma o horário.</span></span>
              </label>
            </fieldset>
          ) : agenda.error ? (
            <p className="small" role="alert">
              Não deu para abrir a agenda da clínica ({agenda.error.replace(/\.$/, "")}). Você pode pedir sem horário, e a clínica marca.{" "}
              <button type="button" className="linkbtn" onClick={() => agenda.reload()}>Tentar de novo</button>
            </p>
          ) : null}
        {conflito && <p className="note small" ref={avisoRef} tabIndex={-1}>{conflito}</p>}
        {marcar && <EscolherHorario agenda={agenda} de={de} mudarSemana={mudarSemana} valor={quando} setValor={escolherHora} endereco={endereco} />}
        {!marcar && !abrindo && (
          <Field label="Dia que a empresa prefere" hint="Opcional. A clínica tenta encaixar e confirma o horário.">
            <input className="input" type="date" min={p.hoje} value={dia} onChange={(e) => setDia(e.target.value)} />
          </Field>
        )}
        <Field label="Observação para a clínica" hint="Opcional: turno, urgência, quem acompanha. Sem dados de saúde: isso a clínica conversa com a própria pessoa.">
          <textarea className="input" rows={3} maxLength={600} value={obs} onChange={(e) => setObs(e.target.value)} />
        </Field>
      </form>
    </Drawer>
  );
}

const maiuscula = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** The clinic's calendar, a week at a time: the days with times, then the times of the day chosen (a full one shows,
 *  but cannot be picked), and the address, for whoever takes the worker there. */
function EscolherHorario({ agenda, de, mudarSemana, valor, setValor, endereco }: {
  agenda: Consulta<Agenda>; de: string; mudarSemana: (n: number) => void; valor: string; setValor: (q: string) => void; endereco: string;
}) {
  const p = usePortal();
  const dias = agenda.data?.dias ?? [];
  const [diaSel, setDiaSel] = useState(valor.slice(0, 10));
  // a week that arrives: the day chosen stays when it is there, else the first one with a free time
  useEffect(() => {
    const ds = agenda.data?.dias ?? [];
    if (!ds.length || ds.some((d) => d.dia === diaSel)) return;
    setDiaSel((ds.find((d) => d.horarios.some((h) => h.livres > 0)) ?? ds[0]).dia);
  }, [agenda.data, diaSel]);
  const dia = dias.find((d) => d.dia === diaSel);
  const semana = `${dataBr(de).slice(0, 5)} a ${dataBr(somarDias(de, 6)).slice(0, 5)}`;
  return (
    <fieldset className="pe-opcoes pe-agenda">
      <legend>Dia e horário<i className="obrig" aria-hidden> *</i></legend>
      <div className="pe-semana">
        <button type="button" className="btn sm ghost" onClick={() => mudarSemana(-7)} disabled={de <= p.hoje} aria-label="Semana anterior"><ChevronLeft size={16} aria-hidden /></button>
        <span className="small" aria-live="polite"><span className="sr-only">Semana de </span><b>{semana}</b></span>
        <button type="button" className="btn sm ghost" onClick={() => mudarSemana(7)} disabled={de >= somarDias(p.hoje, 112)} aria-label="Próxima semana"><ChevronRight size={16} aria-hidden /></button>
      </div>
      {!agenda.data ? (
        agenda.error ? (
          <p className="small pe-agenda-espera" role="alert">{agenda.error} <button type="button" className="linkbtn" onClick={() => agenda.reload()}>Tentar de novo</button></p>
        ) : <p className="small muted pe-agenda-espera">Carregando os horários.</p>
      ) : !dias.length ? (
        <p className="small muted pe-agenda-espera">Nenhum horário aberto de {semana}. Veja a próxima semana, ou deixe a clínica marcar.</p>
      ) : (
        <>
          <div className="pe-dias" role="radiogroup" aria-label="Dia">
            {dias.map((d) => {
              const livre = d.horarios.some((h) => h.livres > 0);
              return (
                <button key={d.dia} type="button" role="radio" aria-checked={d.dia === diaSel} disabled={!livre} className="pe-dia"
                  onClick={() => { setDiaSel(d.dia); if (valor.slice(0, 10) !== d.dia) setValor(""); }}>
                  <span className="tiny" aria-hidden>{SEMANA_CURTA[diaDaSemana(d.dia)]}</span>
                  <span className="sr-only">{SEMANA_LONGA[diaDaSemana(d.dia)]}, </span>
                  <b className="num">{dataBr(d.dia).slice(0, 5)}</b>
                  {!livre && <span className="tiny">lotado</span>}
                </button>
              );
            })}
          </div>
          {dia && (
            <div className="pe-horas" role="radiogroup" aria-label={`Horário de ${quandoLongo(dia.dia)}`}>
              {dia.horarios.map((h) => (
                <button key={h.quando} type="button" role="radio" aria-checked={valor === h.quando} disabled={h.livres <= 0} className="pe-hora"
                  onClick={() => setValor(h.quando)}>
                  <span className="num">{h.hora}</span>{h.livres <= 0 && <span className="tiny">lotado</span>}
                </button>
              ))}
            </div>
          )}
        </>
      )}
      <p className={`small pe-escolha-hora ${valor ? "" : "muted"}`} aria-live="polite">
        {valor ? <><CalendarCheck size={15} aria-hidden /><b>{maiuscula(quandoLongo(valor))}</b></> : "Escolha o dia e o horário."}
      </p>
      {endereco && <p className="tiny muted pe-endereco"><MapPin size={13} aria-hidden /><span>Endereço da clínica: {endereco}</span></p>}
    </fieldset>
  );
}

/** Who the exam is for: a search by name, CPF or matrícula; before typing, who needs an exam now. */
function EscolherColaborador({ valor, setValor }: { valor: Pessoa | null; setValor: (t: Pessoa | null) => void }) {
  const [q, setQ] = useState("");
  const termo = useAtrasado(q.trim());
  const busca = termo.length >= 2;
  // desligados too: the demissional is theirs
  const { data, error } = useData<{ trabalhadores: TrabalhadorLinha[] }>(valor ? null
    : busca ? `/portal/colaboradores?status=todos&busca=${encodeURIComponent(termo)}` : "/portal/colaboradores?situacao=atencao");
  // who can be picked first; who already has an exam under way after, still in sight
  const lista = [...(data?.trabalhadores ?? [])].sort((a, b) => Number(!!a.em_aberto) - Number(!!b.em_aberto)).slice(0, 8);
  const rotulo = useId();
  if (valor) return (
    <div className="pe-escolhido">
      <span className="col grow" style={{ gap: 0, minWidth: 0 }}><b>{valor.nome}</b>{funcaoSetor(valor) && <span className="tiny muted">{funcaoSetor(valor)}</span>}</span>
      <button type="button" className="btn sm ghost" onClick={() => setValor(null)} aria-label={`Trocar o colaborador (${valor.nome})`}>Trocar</button>
    </div>
  );
  return (
    <div className="col" style={{ gap: 8 }}>
      <div className="search">
        <Search size={15} aria-hidden />
        <input className="input" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nome, CPF ou matrícula" aria-label="Buscar o colaborador"
          autoComplete="off" autoFocus onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); const t = lista.find((x) => !x.em_aberto); if (busca && t) setValor(t); } }} />
      </div>
      <span className="tiny muted" id={rotulo} aria-live="polite">
        {error ? "" : !data ? "Procurando." : busca ? (lista.length ? "Escolha quem vai fazer o exame:" : "Ninguém com essa busca.")
          : lista.length ? "Precisam de exame agora:" : "Escreva o nome de quem vai fazer o exame."}
      </span>
      {error && <p className="small" role="alert">{error}</p>}
      {lista.length > 0 && (
        <ul className="pe-escolha" aria-labelledby={rotulo}>
          {lista.map((t) => (
            <li key={t.id}>
              {/* who already has an exam asked for, booked or under way stays in sight, but cannot be picked again */}
              <button type="button" onClick={() => setValor(t)} disabled={!!t.em_aberto}
                aria-describedby={t.em_aberto ? `pe-aberto-${t.id}` : undefined}>
                <span className="col grow" style={{ gap: 0, minWidth: 0 }}>
                  <b className="small">{t.nome}</b>
                  <span className="tiny muted">{t.em_aberto ? <span id={`pe-aberto-${t.id}`}>{detalheAberto(t.em_aberto)}</span> : funcaoSetor(t) || t.cpf_fmt}</span>
                </span>
                {t.em_aberto ? <Chip tone="brand">{rotuloAberto(t.em_aberto)}</Chip> : <SituacaoChip s={t.situacao} />}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/* ---------------------------------------------------------------- Documentos */
function Documentos() {
  const { data, error, reload } = useData<{ documentos: DocPortal[]; tem_pgr: boolean; tem_pcmso: boolean }>("/portal/documentos");
  const toast = useToast();
  if (error && !data) return <ErrorBox msg={error} retry={reload} />;
  if (!data) return <Loading />;
  const abrir = (qual: "pgr" | "pcmso") => void abrirSeLiberado(`/portal/documentos/${qual}`, (m) => toast(m, true));
  return (
    <>
      <PageHead title="Documentos de SST" sub="Os programas e laudos de saúde e segurança do trabalho que a clínica liberou para a empresa.">
        {(data.tem_pgr || data.tem_pcmso) && (
          <div className="row wrap" style={{ gap: 8 }}>
            {data.tem_pgr && <button type="button" className="btn" onClick={() => abrir("pgr")}><FileText size={16} aria-hidden />Abrir o PGR</button>}
            {data.tem_pcmso && <button type="button" className="btn" onClick={() => abrir("pcmso")}><FileText size={16} aria-hidden />Abrir o PCMSO</button>}
          </div>
        )}
      </PageHead>
      {data.documentos.length === 0 ? (
        <div className="card">
          <Vazio cena="pgr-pcmso" titulo="Nenhum documento liberado ainda">Quando a clínica liberar o PGR, o PCMSO e os laudos da empresa, eles aparecem aqui, com a validade de cada um.</Vazio>
        </div>
      ) : (
        <section className="card" aria-label="Documentos liberados">
          <ul className="list pe-lista">
            {data.documentos.map((x) => (
              <li key={x.id}>
                <div className="pe-quem">
                  <span className="small" style={{ fontWeight: 600 }}>{x.titulo || x.tipo_nome}</span>
                  {x.titulo && x.titulo !== x.tipo_nome && <span className="tiny muted">{x.tipo_nome}</span>}
                  <span className="tiny muted">
                    {[x.emitido_em ? `Emitido em ${dataBr(x.emitido_em)}` : "", x.validade ? `válido até ${dataBr(x.validade)}` : "",
                      x.responsavel ? `por ${x.responsavel}${x.registro ? ` (${x.registro})` : ""}` : ""].filter(Boolean).join(" · ")}
                  </span>
                  {x.observacao && <span className="tiny faint pe-texto">{x.observacao}</span>}
                  {!!x.arquivos?.length && <ListaArquivos arquivos={x.arquivos} base={`/portal/documentos/${x.id}/arquivos`} />}
                  {x.folha && !x.arquivos?.some((a) => a.assinado) && (
                    <span><button type="button" className="btn sm" onClick={() => void abrirSeLiberado(`/portal/documentos/${x.id}/folha`, (m) => toast(m, true))}><FileText size={14} aria-hidden />Abrir o documento</button></span>
                  )}
                </div>
                <DocChip s={x.situacao} />
              </li>
            ))}
          </ul>
        </section>
      )}
      <p className="tiny muted">O PGR e o PCMSO abrem numa aba nova, prontos para imprimir ou salvar em PDF, depois que a clínica libera a versão em vigor. As cópias assinadas aparecem em cada documento, para baixar.</p>
    </>
  );
}

/* ---------------------------------------------------------------- Psicossocial (NR-1) */
/** "41,7" from 41.7, "75" from 75.0. */
const numBr = (v: number) => v.toLocaleString("pt-BR", { maximumFractionDigits: 1 });

/** The anonymous survey of the psychosocial risk factors the clinic opened for the company (NR-1): the link to send the
 *  workers, the participation and the result added up by factor, for the whole company and each sector with enough
 *  answers. The result is the whole company's: only for who has no area restriction (the shell's permitida). */
function Psicossocial() {
  const { data, error, reload } = useData<{ pesquisas: Pesquisa[] }>("/portal/psicossocial", 60000);
  if (error && !data) return <ErrorBox msg={error} retry={reload} />;
  if (!data) return <Loading />;
  return (
    <>
      <PageHead title="Psicossocial (NR-1)"
        sub="A pesquisa anônima sobre o dia a dia de trabalho: o link para os colaboradores responderem, a participação e o resultado somado." />
      {data.pesquisas.length === 0 ? (
        <div className="card">
          <Vazio cena="pesquisa-psicossocial" titulo="Nenhuma pesquisa aberta ainda">
            A NR-1 pede que a empresa avalie os fatores de risco psicossociais do trabalho, como sobrecarga, falta de apoio e assédio, ouvindo os
            trabalhadores. Quando a clínica abrir a pesquisa da empresa, o link para os colaboradores responderem aparece aqui.
          </Vazio>
        </div>
      ) : data.pesquisas.map((x) => <PesquisaCard key={x.id} x={x} />)}
    </>
  );
}

function PesquisaCard({ x }: { x: Pesquisa }) {
  const id = useId();
  const url = `${window.location.origin}${x.link}`;
  const r = x.resultado;
  const aberta = x.status === "aberta";
  const msg = mensagemPesquisa(x.empresa, url);
  // big enough for the poster; on the screen it shows at 180 px
  const qr = useQr(aberta ? url : null, 720);
  const part = r.participacao;
  return (
    <section className="card col pe-pesquisa" aria-labelledby={`${id}h`}>
      <div className="pe-pq-cabeca">
        <div className="col" style={{ gap: 2, minWidth: 0 }}>
          <h2 className="h3" id={`${id}h`}>{x.titulo}</h2>
          <span className="tiny muted">
            {[`Aberta em ${dataBr(x.criado_em)}`, x.encerrada_em ? `encerrada em ${dataBr(x.encerrada_em)}` : "",
              x.setores.length ? `setores: ${x.setores.map((s) => s.nome).join(", ")}` : ""].filter(Boolean).join(" · ")}
          </span>
        </div>
        <div className="row wrap" style={{ gap: 6 }}>
          <Chip tone={aberta ? "ok" : "outline"} dot={aberta}>{aberta ? "Recebendo respostas" : "Encerrada"}</Chip>
          {x.aplicada_em && <Chip tone="brand">No PGR</Chip>}
        </div>
      </div>

      {aberta ? (
        <section className="col pe-pq-bloco" aria-labelledby={`${id}d`}>
          <h3 className="pe-h" id={`${id}d`}>Mande o link para os colaboradores</h3>
          <p className="small muted">Cada um responde pelo celular, sem login e sem se identificar. Quanto mais gente responder, mais fiel o resultado.</p>
          <div className="pe-link">
            <div className="code" id={`${id}l`}>{url}</div>
            <CopiarTexto texto={url} alvo={`${id}l`} rotulo="Copiar o link" nome="Copiar o link da pesquisa" />
          </div>
          <div className="pe-divulgar">
            <div className="col" style={{ gap: 8, minWidth: 0 }}>
              <span className="small" style={{ fontWeight: 500 }}>Mensagem pronta para o WhatsApp ou o e-mail</span>
              <p className="pe-mensagem" id={`${id}m`}>{msg}</p>
              <div className="row wrap" style={{ gap: 8 }}>
                <CopiarTexto texto={msg} alvo={`${id}m`} rotulo="Copiar a mensagem" />
                <a className="btn sm" href={`https://wa.me/?text=${encodeURIComponent(msg)}`} target="_blank" rel="noopener noreferrer">
                  <MessageCircle size={14} aria-hidden />Abrir no WhatsApp
                </a>
                <a className="btn sm" href={`mailto:?subject=${encodeURIComponent("Pesquisa anônima sobre o trabalho (3 minutos)")}&body=${encodeURIComponent(msg)}`}>
                  <Mail size={14} aria-hidden />Mandar por e-mail
                </a>
              </div>
            </div>
            <figure className="pe-qr">
              {qr ? <img src={qr} alt="QR code do link da pesquisa" />
                : qr === null ? <div className="pix-qr-espera pe-qr-falhou"><span className="tiny muted">Não deu para desenhar o QR code. Use o link.</span></div>
                  : <div className="pix-qr-espera" aria-hidden />}
              <figcaption className="tiny muted">Para o mural ou o refeitório: quem aponta a câmera do celular abre a pesquisa.</figcaption>
              <button type="button" className="btn sm" disabled={!qr} onClick={() => { if (qr) imprimirCartaz(x.empresa, url, qr); }}>
                <Printer size={14} aria-hidden />Imprimir o cartaz
              </button>
            </figure>
          </div>
        </section>
      ) : (
        <p className="small muted">A pesquisa foi encerrada{x.encerrada_em ? ` em ${dataBr(x.encerrada_em)}` : ""}: o link não recebe mais respostas.</p>
      )}

      <section className="col pe-pq-bloco" aria-labelledby={`${id}p`}>
        <h3 className="pe-h" id={`${id}p`}>Participação</h3>
        <p className="small">
          <b className="pe-pq-num">{r.respostas}</b> {r.respostas === 1 ? "resposta" : "respostas"}
          {r.ativos > 0 && ` de ${plural(r.ativos, "colaborador ativo", "colaboradores ativos")}`}
          {part !== null && part <= 100 && <> · <b>{numBr(part)}%</b> de participação</>}
        </p>
        {part !== null && <div className="pe-medidor" aria-hidden><span style={{ width: `${Math.min(100, Math.max(0, part))}%` }} /></div>}
        {part !== null && part > 100 && (
          <p className="tiny pe-aviso">Há mais respostas do que colaboradores ativos no cadastro: confira se todos estão cadastrados no portal.</p>
        )}
      </section>

      <section className="col pe-pq-bloco" aria-labelledby={`${id}t`}>
        <h3 className="pe-h" id={`${id}t`}>Resultado</h3>
        {r.geral ? <ResultadoPsicossocial r={r} />
          : <p className="note brand small">{r.aviso ?? `O resultado aparece com pelo menos ${r.minimo} respostas.`}</p>}
      </section>

      <p className="tiny muted pe-pq-nota">
        <ShieldCheck size={14} aria-hidden />
        <span>
          O resultado só aparece com pelo menos {r.minimo} respostas por grupo, para ninguém ser identificado. A clínica leva o resultado ao
          inventário de riscos do PGR, com a participação dos trabalhadores (NR-1).{x.aplicada_em ? ` Este resultado entrou no PGR em ${dataBr(x.aplicada_em)}.` : ""}
        </span>
      </p>
    </section>
  );
}

/** Each factor's score (0 to 100: how often the situation happens) as a bar, with the level the clinic's matrix
 *  suggests, the most present first: for the whole company and for each sector that has a result of its own. */
function ResultadoPsicossocial({ r }: { r: ResultadoPsico }) {
  const grupos = useMemo(() => [
    { chave: "geral", rotulo: "Empresa toda", n: r.respostas, fatores: r.geral ?? {}, nota: "" },
    ...r.setores.map((g) => ({
      chave: g.setor_id ? `s${g.setor_id}` : "outros", rotulo: g.setor_id ? g.setor : "Outros setores", n: g.n, fatores: g.fatores,
      nota: g.setor_id ? "" : `Os setores com menos de ${r.minimo} respostas, juntos, para ninguém ser identificado.`,
    })),
  ], [r]);
  const [aba, setAba] = useState("geral");
  const g = grupos.find((x) => x.chave === aba) ?? grupos[0];
  const fatores = Object.values(g.fatores)
    .sort((a, b) => b.pontos - a.pontos || (b.nivel.pontos ?? 0) - (a.nivel.pontos ?? 0) || a.nome.localeCompare(b.nome));
  return (
    <div className="col" style={{ gap: 10 }}>
      {grupos.length > 1 && <Abas rotulo="Resultado de" abas={grupos.map((x) => [x.chave, x.rotulo] as const)} aba={g.chave} setAba={setAba} />}
      <p className="small muted">
        {g.rotulo}: {plural(g.n, "resposta", "respostas")}. Do fator mais presente para o menos presente.{g.nota ? ` ${g.nota}` : ""}
        {grupos.length === 1 && " Nenhum setor tem respostas suficientes para aparecer sozinho."}
      </p>
      <ul className="pe-fatores" aria-label={`Fatores de risco psicossociais: ${g.rotulo}`}>
        {fatores.map((f) => (
          <li key={f.nome} data-tom={f.nivel.tom}>
            <span className="small pe-fator-nome">{f.nome}</span>
            <span className="pe-barra" aria-hidden><span style={{ width: `${Math.max(0, Math.min(100, f.pontos))}%` }} /></span>
            <span className="small pe-pontos num">{numBr(f.pontos)}<span className="sr-only"> de 100,</span></span>
            <span className="pe-nivel"><Chip tone={f.nivel.tom}>{f.nivel.nivel}</Chip></span>
          </li>
        ))}
      </ul>
      <p className="tiny muted">
        Como ler: a pontuação vai de 0 (ninguém passa por isso) a 100 (todos passam sempre). O nível junta a pontuação com a gravidade de cada fator:
        Baixo, Moderado, Alto ou Crítico. É um ponto de partida para a conversa com as equipes, não um diagnóstico de ninguém.
      </p>
    </div>
  );
}

/* ---------------------------------------------------------------- Faturas */
function Faturas() {
  const loc = useLocation();
  const { data, error, reload } = useData<{ faturas: FaturaPortal[] }>("/portal/faturas");
  if (error && !data) return <ErrorBox msg={error} retry={reload} />;
  if (!data) return <Loading />;
  const abertas = data.faturas.filter((f) => f.situacao === "aberta" || f.situacao === "atrasada");
  const aberto = abertas.reduce((s, f) => s + f.valor, 0);
  const comPix = abertas.filter((f) => !!f.pix);
  return (
    <>
      <PageHead title="Faturas" sub={aberto > 0 ? `Em aberto: ${reais(aberto)}.` : "As cobranças da clínica para a empresa."} />
      {comPix.length > 0 && <PagarPix faturas={comPix} pedida={Number(loc.params.get("pix")) || undefined} />}
      {data.faturas.length === 0 ? (
        <div className="card"><Vazio cena="faturas" titulo="Nenhuma fatura ainda">As faturas da clínica aparecem aqui, mês a mês, para conferir e imprimir.</Vazio></div>
      ) : (
        <div className="card flush">
          <div className="table-scroll">
            <table className="t pe-tabela">
              <caption className="sr-only">Faturas</caption>
              <thead><tr><th scope="col">Competência</th><th scope="col" className="pe-largo">Vencimento</th><th scope="col" className="r">Valor</th><th scope="col" className="pe-largo">Situação</th><th scope="col"><span className="sr-only">Abrir</span></th></tr></thead>
              <tbody>
                {data.faturas.map((f) => {
                  const [n, tom] = FATURA_SITUACAO[f.situacao];
                  const paga = f.situacao === "paga" && f.pago_em ? `em ${dataBr(f.pago_em)}` : "";
                  return (
                    <tr key={f.id}>
                      <td>
                        <b style={{ fontWeight: 500 }}>{f.competencia_nome}</b><span className="tiny muted pe-estreito">Vence em {dataBr(f.vencimento)}</span>
                        {/* on the phone the situation goes under the month, so the line fits */}
                        <span className="pe-estreito pe-chip-linha"><Chip tone={tom}>{n}</Chip>{paga && <span className="tiny muted">{paga}</span>}</span>
                      </td>
                      <td className="pe-largo num">{dataBr(f.vencimento)}</td>
                      <td className="r num">{reais(f.valor)}</td>
                      <td className="pe-largo"><Chip tone={tom}>{n}</Chip>{paga && <span className="tiny muted pe-linha">{paga}</span>}</td>
                      <td className="r"><button type="button" className="btn sm" onClick={() => abrirFolha(`/portal/faturas/${f.id}/folha`)} aria-label={`Ver a fatura de ${f.competencia_nome}`}>
                        <FileText size={14} aria-hidden />Ver</button></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </>
  );
}

/** The open invoices the clinic receives by Pix: the QR code and the copia e cola of one at a time (the late ones
 *  first, or the one asked for in the address), with the amount and the due date. This Pix does not confirm itself: the
 *  clinic checks the payment and the invoice turns paid. */
function PagarPix({ faturas, pedida }: { faturas: FaturaPortal[]; pedida?: number }) {
  const ordem = useMemo(() => [...faturas].sort((a, b) => (a.situacao === b.situacao ? a.vencimento.localeCompare(b.vencimento)
    : a.situacao === "atrasada" ? -1 : 1)), [faturas]);
  const [sel, setSel] = useState<number | undefined>(pedida);
  useEffect(() => { if (pedida) setSel(pedida); }, [pedida]);
  const f = ordem.find((x) => x.id === sel) ?? ordem[0];
  const qr = useQr(f.pix);
  const codigo = useId();
  const qual = useId();
  const atrasada = f.situacao === "atrasada";
  return (
    <section className="card col pe-pix" aria-labelledby="pe-pix-h">
      <div className="card-h" style={{ marginBottom: 0 }}>
        <h2 className="h3" id="pe-pix-h">Pagar com Pix</h2>
      </div>
      {ordem.length > 1 && (
        <div className="col" style={{ gap: 6 }}>
          <span className="small muted" id={qual}>Cada fatura tem o seu Pix. Escolha qual pagar agora:</span>
          <div className="toggle-row pe-pix-qual" role="radiogroup" aria-labelledby={qual}>
            {ordem.map((x) => (
              <button key={x.id} type="button" role="radio" aria-checked={x.id === f.id} className={`opt ${x.id === f.id ? "on" : ""}`} onClick={() => setSel(x.id)}>
                {x.competencia_nome}, <span className="num">{reais(x.valor)}</span>{x.situacao === "atrasada" ? " (atrasada)" : ""}
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="pix-box">
        {qr ? <img src={qr} alt={`QR code do Pix da fatura de ${f.competencia_nome}, ${reais(f.valor)}`} />
          : qr === null ? <div className="pix-qr-espera pe-qr-falhou"><span className="tiny muted">Não deu para desenhar o QR code. Use o código copia e cola.</span></div>
            : <div className="pix-qr-espera" aria-hidden />}
        <div className="col" style={{ gap: 12, minWidth: 0 }}>
          <dl className="pe-pix-dados">
            <div><dt>Valor</dt><dd className="num">{reais(f.valor)}</dd></div>
            <div><dt>{atrasada ? "Venceu em" : "Vence em"}</dt><dd className="num">{dataBr(f.vencimento)}{atrasada && <> <Chip tone="bad">Atrasada</Chip></>}</dd></div>
            <div><dt>Fatura</dt><dd>{f.competencia_nome}</dd></div>
          </dl>
          <div className="col" style={{ gap: 6 }}>
            <span className="small" style={{ fontWeight: 500 }}>Pix copia e cola</span>
            <div className="code pe-codigo" id={codigo}>{f.pix}</div>
          </div>
          <div className="row wrap" style={{ gap: 8 }}>
            <CopiarTexto texto={f.pix ?? ""} alvo={codigo} rotulo="Copiar o código" primario />
            <button type="button" className="btn sm" onClick={() => abrirFolha(`/portal/faturas/${f.id}/folha`)} aria-label={`Ver a fatura de ${f.competencia_nome}`}>
              <FileText size={14} aria-hidden />Ver a fatura
            </button>
          </div>
          <p className="tiny muted" style={{ margin: 0 }}>
            No app do banco, escolha pagar com Pix copia e cola (ou leia o QR code) e confira o nome da clínica antes de confirmar.
            Depois do pagamento, a clínica confere e a fatura passa para paga.
          </p>
        </div>
      </div>
    </section>
  );
}

/* ---------------------------------------------------------------- Pedidos da clínica */
function Pedidos() {
  const { data, error, reload } = useData<{ solicitacoes: Solicitacao[] }>("/portal/solicitacoes");
  if (error && !data) return <ErrorBox msg={error} retry={reload} />;
  if (!data) return <Loading />;
  const abertos = data.solicitacoes.filter((s) => s.status === "aberta").length;
  return (
    <>
      <PageHead title="Pedidos da clínica" sub={abertos ? `${plural(abertos, "pedido espera", "pedidos esperam")} a sua resposta.`
        : "O que a clínica precisa saber da empresa: a descrição de uma função, um dado de um colaborador."} />
      {data.solicitacoes.length === 0 ? (
        <div className="card">
          <Vazio cena="tudo-em-dia" titulo="Nenhum pedido da clínica">Quando a clínica precisar de algum dado (a descrição de uma função, o CPF de alguém), o pedido aparece aqui para você responder.</Vazio>
        </div>
      ) : (
        <section className="card" aria-label="Pedidos da clínica">
          <ul className="list pe-lista">{data.solicitacoes.map((s) => <PedidoItem key={s.id} s={s} />)}</ul>
        </section>
      )}
    </>
  );
}

function PedidoItem({ s }: { s: Solicitacao }) {
  const [editar, setEditar] = useState(false);
  const [n, tom] = PEDIDO_STATUS[s.status] ?? [s.status, "outline" as Tom];
  return (
    <li className="pe-pedido">
      <div className="col" style={{ gap: 8 }}>
        <div className="row wrap" style={{ gap: 6 }}>
          <Chip tone={tom}>{n}</Chip>
          <span className="tiny muted">{[s.criado_em ? `Em ${dataBr(s.criado_em)}` : "", s.criado_por, s.trabalhador ? `sobre ${s.trabalhador}` : ""].filter(Boolean).join(" · ")}</span>
        </div>
        <p className="pe-texto">{s.texto}</p>
        {s.resposta && !editar && (
          <div className="pe-resposta">
            <span className="tiny muted">Resposta{s.respondido_por ? ` de ${s.respondido_por}` : ""}{s.respondido_em ? `, em ${dataBr(s.respondido_em)}` : ""}</span>
            <p className="small pe-texto">{s.resposta}</p>
          </div>
        )}
        {s.status === "aberta" || editar ? <Responder s={s} onPronto={() => setEditar(false)} cancelar={editar ? () => setEditar(false) : undefined} />
          : s.status === "respondida" && <div><button type="button" className="linkbtn" onClick={() => setEditar(true)}>Mudar a resposta</button></div>}
      </div>
    </li>
  );
}

function Responder({ s, onPronto, cancelar }: { s: Solicitacao; onPronto: () => void; cancelar?: () => void }) {
  const [txt, setTxt] = useState(s.resposta ?? "");
  const act = useAction();
  const enviar = async (e: FormEvent) => {
    e.preventDefault();
    if (!txt.trim()) return;
    if (await act(() => api.post(`/portal/solicitacoes/${s.id}/responder`, { resposta: txt.trim() }), "Resposta enviada à clínica.")) onPronto();
  };
  return (
    <form className="col" style={{ gap: 8 }} onSubmit={enviar}>
      <textarea className="input" rows={3} maxLength={2000} value={txt} onChange={(e) => setTxt(e.target.value)} placeholder="Escreva a resposta para a clínica"
        aria-label={`Resposta ao pedido: ${s.texto.slice(0, 80)}`} />
      <div className="row wrap" style={{ gap: 8 }}>
        <button type="submit" className="btn sm primary" disabled={!txt.trim()}><Send size={14} aria-hidden />Enviar a resposta</button>
        {cancelar && <button type="button" className="btn sm ghost" onClick={cancelar}>Cancelar</button>}
      </div>
    </form>
  );
}

/* ---------------------------------------------------------------- Acessos */
function Acessos() {
  const p = usePortal();
  const { data, error, reload } = useData<{ acessos: AcessoLinha[]; permissoes: Partial<Record<PermissaoPortal, string>> }>("/portal/acessos");
  const act = useAction();
  const confirmar = useConfirmar();
  const [form, setForm] = useState<{ atual: AcessoLinha | null } | null>(null);
  const [msg, setMsg] = useState<{ titulo: string; mensagem: string; telefone?: string } | null>(null);
  if (error && !data) return <ErrorBox msg={error} retry={reload} />;
  if (!data) return <Loading />;
  const texto = (c: Convite) => c.mensagem.replace("{link}", `${location.origin}${c.caminho}`);
  const novoLink = async (a: AcessoLinha) => {
    const r = await act(() => api.post<Convite>(`/portal/acessos/${a.id}/convite`, {}));
    if (r) setMsg({ titulo: `Link novo para ${first(a.nome)}`, mensagem: texto(r) });
  };
  const remover = async (a: AcessoLinha) => {
    if (!await confirmar({ titulo: `Tirar o acesso de ${first(a.nome)}?`, perigo: true, confirmar: "Tirar o acesso", cancelar: "Manter",
      texto: "A pessoa não entra mais no portal. Para voltar, é preciso um convite novo. Para só suspender por um tempo, desligue a chave de ativo." })) return;
    await act(() => api.del(`/portal/acessos/${a.id}`), "Acesso removido.");
  };
  const ativar = (a: AcessoLinha, v: boolean) => void act(() => api.patch(`/portal/acessos/${a.id}`, { ativo: v }),
    v ? `${first(a.nome)} pode entrar de novo.` : `Acesso de ${first(a.nome)} pausado: a pessoa não entra até você reativar.`);
  return (
    <>
      <PageHead title="Acessos" sub={`Quem da empresa entra no portal e o que cada pessoa vê. Cada um entra com o próprio e-mail.${
        p.acesso.setores.length || p.acesso.unidades.length ? " Aqui aparecem os acessos das áreas que você vê." : ""}`}>
        <button type="button" className="btn primary" onClick={() => setForm({ atual: null })}><UserPlus size={16} aria-hidden />Novo acesso</button>
      </PageHead>
      <section className="card" aria-label="Pessoas com acesso ao portal">
        <ul className="list pe-lista">
          {data.acessos.map((a) => {
            const eu = a.id === p.user.id;
            const mexe = !a.master && !eu;
            // a new link replaces the password: once the person created one, only the master (or the clinic) makes it
            const linkNovo = p.acesso.master || a.pendente;
            const vencido = a.pendente && !!a.convite_expira && a.convite_expira.slice(0, 10) < p.hoje;
            return (
              <li key={a.id}>
                <div className="pe-quem">
                  <span className="row wrap" style={{ gap: 6 }}>
                    <b>{a.nome}</b>
                    {eu && <Chip tone="outline">Você</Chip>}
                    {a.master && <Chip tone="brand">Responsável (master)</Chip>}
                    {a.pendente && <Chip tone="warn">{vencido ? "Convite vencido" : "Convite pendente"}</Chip>}
                    {!a.ativo && <Chip tone="outline">Pausado</Chip>}
                  </span>
                  <span className="tiny muted">{[a.email, a.cargo].filter(Boolean).join(" · ")}</span>
                  <span className="tiny muted">
                    {a.master ? "Vê e faz tudo no portal" : a.permissoes.length ? `${a.permissoes.map((x) => PERM_CURTA[x]).join(", ")}` : "Só o início e os pedidos da clínica"}
                    {!a.master && ` · ${a.areas.length ? a.areas.join(", ") : "todas as áreas"}`}
                  </span>
                  <span className="tiny faint">
                    {a.pendente ? (vencido ? "O link venceu: gere um novo." : a.convite_expira ? `O link do convite vale até ${dataBr(a.convite_expira)}.` : "")
                      : a.ultimo_acesso ? `Último acesso em ${dataBr(a.ultimo_acesso)}.` : "Ainda não entrou."}
                  </span>
                </div>
                {mexe && (
                  <div className="pe-acoes">
                    <label className="row small" style={{ gap: 8, minHeight: 40 }}>
                      <input type="checkbox" role="switch" className="switch" checked={a.ativo} onChange={(e) => ativar(a, e.target.checked)} aria-label={`Acesso de ${a.nome} ativo`} />
                      <span aria-hidden>Ativo</span>
                    </label>
                    <button type="button" className="btn sm" onClick={() => setForm({ atual: a })} aria-label={`Editar o acesso de ${a.nome}`}><Pencil size={14} aria-hidden />Editar</button>
                    {linkNovo && <button type="button" className="btn sm" onClick={() => void novoLink(a)} aria-label={`Novo link para ${a.nome}`}><Link2 size={14} aria-hidden />Novo link</button>}
                    <button type="button" className="btn sm ghost danger" onClick={() => void remover(a)} aria-label={`Remover o acesso de ${a.nome}`}><Trash2 size={14} aria-hidden />Remover</button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </section>
      <p className="tiny muted">
        O acesso do responsável (master) só muda pela clínica. {p.acesso.master ? "O link novo também serve para quem esqueceu a senha."
          : "Quem já criou a senha e esqueceu pede um link novo ao responsável (master) ou à clínica."}
      </p>
      {form && <AcessoForm atual={form.atual} permissoes={data.permissoes} onClose={() => setForm(null)}
        onConvite={(c, nome, telefone) => { setForm(null); setMsg({ titulo: `Convite para ${first(nome)}`, mensagem: texto(c), telefone }); }} />}
      {msg && <MensagemPronta titulo={msg.titulo} mensagem={msg.mensagem} telefone={msg.telefone} onClose={() => setMsg(null)} />}
    </>
  );
}

/** A new access (an invite) or the permissions and areas of one. Nobody gives more than they have: the server keeps
 *  what is offered to what the person inviting has. */
function AcessoForm({ atual, permissoes, onClose, onConvite }: { atual: AcessoLinha | null; permissoes: Partial<Record<PermissaoPortal, string>>; onClose: () => void;
  onConvite: (c: Convite, nome: string, telefone: string) => void }) {
  const p = usePortal();
  const { data: est } = useData<EstruturaPortal>("/portal/estrutura");
  const act = useAction();
  const disponiveis = Object.keys(permissoes) as PermissaoPortal[];
  const inicial = useMemo(() => ({
    nome: atual?.nome ?? "", email: atual?.email ?? "", cargo: atual?.cargo ?? "", celular: "",
    permissoes: atual ? atual.permissoes : (["colaboradores_ver", "exames_solicitar", "asos_ver"] as PermissaoPortal[]).filter((x) => disponiveis.includes(x)),
    setores: atual?.setores ?? [], unidades: atual?.unidades ?? [],
  }), [atual]);  // eslint-disable-line react-hooks/exhaustive-deps
  const [f, setF] = useState(inicial);
  const sujo = JSON.stringify(f) !== JSON.stringify(inicial);
  const marcar = (k: PermissaoPortal, v: boolean) => setF((x) => {
    let ps = v ? [...x.permissoes, k] : x.permissoes.filter((y) => y !== k);
    // cadastrar e pedir exames pedem ver os colaboradores (portal_empresa.DEPENDE)
    if (v && (k === "colaboradores_editar" || k === "exames_solicitar") && !ps.includes("colaboradores_ver") && disponiveis.includes("colaboradores_ver")) ps = [...ps, "colaboradores_ver"];
    if (!v && k === "colaboradores_ver") ps = ps.filter((y) => y !== "colaboradores_editar" && y !== "exames_solicitar");
    return { ...x, permissoes: ps };
  });
  const area = (k: "setores" | "unidades", id: number, v: boolean) => setF((x) => ({ ...x, [k]: v ? [...x[k], id] : x[k].filter((y) => y !== id) }));
  const foraDoMeu = atual ? atual.permissoes.filter((x) => !disponiveis.includes(x)) : [];
  const emailOk = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(f.email.trim());
  const pronto = f.permissoes.length > 0 && (atual || (f.nome.trim().length >= 3 && emailOk));
  const igual = <T,>(a: T[], b: T[]) => a.length === b.length && a.every((x) => b.includes(x));
  const salvar = async (e: FormEvent) => {
    e.preventDefault();
    if (!pronto) return;
    if (atual) {
      // only what changed: what this access cannot see stays as it was
      const corpo: Record<string, unknown> = {};
      if (f.cargo.trim() !== atual.cargo) corpo.cargo = f.cargo.trim();
      if (!igual(f.permissoes, atual.permissoes)) corpo.permissoes = f.permissoes;
      if (!igual(f.setores, atual.setores)) corpo.setores = f.setores;
      if (!igual(f.unidades, atual.unidades)) corpo.unidades = f.unidades;
      if (!Object.keys(corpo).length) { onClose(); return; }
      if (await act(() => api.patch(`/portal/acessos/${atual.id}`, corpo), "Acesso atualizado.")) onClose();
      return;
    }
    const r = await act(() => api.post<Convite>("/portal/acessos", {
      nome: f.nome.trim(), email: f.email.trim(), cargo: f.cargo.trim(), permissoes: f.permissoes, setores: f.setores, unidades: f.unidades,
    }));
    if (r) onConvite(r, f.nome.trim(), f.celular);
  };
  const setores = est?.setores ?? [], unidades = est?.unidades ?? [];
  const restrito = p.acesso.setores.length > 0 || p.acesso.unidades.length > 0;
  return (
    <Drawer title={atual ? `Acesso de ${first(atual.nome)}` : "Novo acesso"} sub={atual ? atual.email : "A pessoa recebe um link para criar a própria senha."} onClose={onClose} sujo={sujo} footer={<>
      <button type="button" className="btn ghost" onClick={onClose}>Cancelar</button>
      <button type="submit" form="pe-acesso" className="btn primary" disabled={!pronto}>{atual ? "Salvar" : "Criar o convite"}</button>
    </>}>
      <form id="pe-acesso" className="form" onSubmit={salvar}>
        {!atual && (
          <>
            <Field label="Nome" obrigatorio><input className="input" value={f.nome} onChange={(e) => setF({ ...f, nome: e.target.value })} required minLength={3} maxLength={120} autoComplete="off" autoFocus /></Field>
            <Field label="E-mail" obrigatorio hint="É com ele que a pessoa entra. Precisa ser só dela.">
              <input className="input" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} required autoComplete="off" />
            </Field>
          </>
        )}
        <div className="two">
          <Field label="Cargo na empresa"><input className="input" value={f.cargo} onChange={(e) => setF({ ...f, cargo: e.target.value })} maxLength={80} placeholder="Ex.: Analista de RH" autoComplete="off" /></Field>
          {!atual && (
            <Field label="Celular" hint="Opcional: para mandar o convite pelo WhatsApp.">
              <input className="input" type="tel" inputMode="tel" value={f.celular} onChange={(e) => setF({ ...f, celular: e.target.value })} placeholder="(11) 98765-4321" autoComplete="off" />
            </Field>
          )}
        </div>
        <fieldset className="pe-opcoes">
          <legend>O que a pessoa pode fazer<i className="obrig" aria-hidden> *</i></legend>
          <div className="pe-checks">
            {disponiveis.map((k) => (
              <label key={k} className="aceite">
                <input type="checkbox" checked={f.permissoes.includes(k)} onChange={(e) => marcar(k, e.target.checked)} />
                <span>{permissoes[k]}</span>
              </label>
            ))}
          </div>
          {f.permissoes.length === 0 && <p className="tiny pe-aviso">Marque pelo menos uma.</p>}
          <p className="tiny muted">Para cadastrar ou pedir exames, a pessoa precisa ver os colaboradores. Quem não tem “ver os ASOs” acompanha os exames sem ver se deu apto ou inapto.</p>
          {foraDoMeu.length > 0 && <p className="tiny pe-aviso">Esta pessoa tem permissões que o seu acesso não inclui; se você mudar as permissões, elas saem.</p>}
        </fieldset>
        {(setores.length > 0 || unidades.length > 0) && (
          <fieldset className="pe-opcoes">
            <legend>Áreas que a pessoa vê</legend>
            <p className="tiny muted">Deixe tudo desmarcado para a pessoa ver todas as áreas que {restrito ? "o seu acesso vê" : "você vê"}. Marcando, ela vê só os colaboradores dessas áreas (o RH de uma filial, por exemplo).</p>
            <p className="tiny muted">Quem fica com algumas áreas não vê as faturas nem o resultado da pesquisa psicossocial: eles são da empresa toda.</p>
            {unidades.length > 0 && (
              <div className="pe-checks" role="group" aria-label="Unidades">
                <span className="tiny muted">Unidades</span>
                {unidades.map((u) => (
                  <label key={`u${u.id}`} className="aceite"><input type="checkbox" checked={f.unidades.includes(u.id)} onChange={(e) => area("unidades", u.id, e.target.checked)} /><span>{u.nome}</span></label>
                ))}
              </div>
            )}
            {setores.length > 0 && (
              <div className="pe-checks" role="group" aria-label="Setores">
                <span className="tiny muted">Setores</span>
                {setores.map((s) => (
                  <label key={`s${s.id}`} className="aceite"><input type="checkbox" checked={f.setores.includes(s.id)} onChange={(e) => area("setores", s.id, e.target.checked)} /><span>{s.nome}</span></label>
                ))}
              </div>
            )}
          </fieldset>
        )}
      </form>
    </Drawer>
  );
}

/* ---------------------------------------------------------------- Minha conta */
function MinhaConta({ sair }: { sair: () => void }) {
  const p = usePortal();
  const a = p.acesso;
  const restrito = a.setores.length > 0 || a.unidades.length > 0;
  const { data: est } = useData<EstruturaPortal>(restrito ? "/portal/estrutura" : null);
  const { data: cat } = useData<CatalogoPortal>("/portal/catalogo");
  const areas = est ? [...est.unidades.filter((u) => a.unidades.includes(u.id)).map((u) => u.nome), ...est.setores.filter((s) => a.setores.includes(s.id)).map((s) => s.nome)] : [];
  return (
    <>
      <PageHead title="Minha conta" sub="Seus dados de acesso, o que você pode fazer no portal e a sua senha." />
      <div className="col" style={{ gap: 16, maxWidth: 720, width: "100%" }}>
        <section className="card col" style={{ gap: 12 }} aria-labelledby="pe-dados-h">
          <h2 className="h3" id="pe-dados-h">Seus dados</h2>
          <dl className="conta-dados">
            <div><dt>Nome</dt><dd>{p.user.nome}</dd></div>
            <div><dt>E-mail de acesso</dt><dd>{p.user.email}</dd></div>
            <div><dt>Empresa</dt><dd>{a.razao_social || a.empresa}</dd></div>
            <div><dt>Cargo</dt><dd>{a.cargo || "Não informado"}</dd></div>
          </dl>
          <p className="small muted">Algum dado errado? Peça a correção {a.master ? "à clínica" : "ao responsável pelo portal na sua empresa"}.</p>
        </section>
        <section className="card col" style={{ gap: 10 }} aria-labelledby="pe-pode-h">
          <h2 className="h3" id="pe-pode-h">O que você pode fazer</h2>
          {a.master && <p className="small">Você é o responsável (master) da empresa no portal: vê tudo e cria os acessos das outras pessoas. O seu acesso muda só pela clínica.</p>}
          <ul className="pe-permissoes">
            {a.permissoes.map((x) => <li key={x}><Check size={15} aria-hidden /><span>{cat?.permissoes[x] ?? PERM_CURTA[x]}</span></li>)}
            {a.permissoes.length === 0 && <li><span>Ver o início e responder os pedidos da clínica.</span></li>}
          </ul>
          <p className="small muted">{restrito ? `Você vê os colaboradores de: ${areas.join(", ") || "algumas áreas da empresa"}.` : "Você vê os colaboradores de todas as áreas da empresa."}</p>
          {restrito && (a.permissoes.includes("financeiro_ver") || a.permissoes.includes("documentos_ver")) && (
            <p className="small muted">As faturas e o resultado da pesquisa psicossocial são da empresa toda: ficam com quem vê todas as áreas.</p>
          )}
        </section>
        <TrocarSenha />
        <button type="button" className="btn sair-conta" onClick={sair}><LogOut size={18} aria-hidden />Sair da conta</button>
      </div>
    </>
  );
}

function TrocarSenha() {
  const toast = useToast();
  const vazio = { atual: "", nova: "", repetir: "" };
  const [f, setF] = useState(vazio);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const enviar = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setErr(null);
    try {
      await api.post("/conta/senha", { atual: f.atual, nova: f.nova });
      setF(vazio);
      toast("Senha trocada. Os outros aparelhos saíram da conta.");
    } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  };
  return (
    <section className="card col" style={{ gap: 14 }} aria-labelledby="pe-senha-h">
      <h2 className="h3" id="pe-senha-h">Trocar a senha</h2>
      <form className="form" onSubmit={enviar}>
        <CampoSenha label="Senha atual" value={f.atual} set={(v) => setF({ ...f, atual: v })} autoComplete="current-password" />
        <SenhaNova label="Senha nova" hint="Pelo menos 8 caracteres. Uma frase que só você conhece é mais forte que uma palavra com símbolos."
          senha={f.nova} setSenha={(v) => setF({ ...f, nova: v })} repetir={f.repetir} setRepetir={(v) => setF({ ...f, repetir: v })} />
        {err && <p className="note small" role="alert">{err}</p>}
        <div><button type="submit" className="btn primary" disabled={busy || !f.atual || !senhaPronta(f.nova, f.repetir)}>{busy ? "Trocando" : "Trocar a senha"}</button></div>
        <p className="small muted">Os outros aparelhos em que a conta está aberta saem e entram de novo com a senha nova. Este continua conectado.</p>
      </form>
    </section>
  );
}

/* ---------------------------------------------------------------- the invite, before the login */
interface ConviteInfo { nome: string; email: string; empresa: string; master: boolean; clinica: string; marca: Marca }

/** The door: the clinic's cover and name over one card, as the team's invite (pages/Auth.tsx Frame). */
function Porta({ marca, titulo, sub, children }: { marca: Marca | null; titulo: string; sub?: ReactNode; children: ReactNode }) {
  const comCapa = !!marca && marca.estilo?.pagina !== "simples";
  return (
    <div className={`auth-wrap ${comCapa ? "com-capa" : ""} ${marca ? "com-marca" : ""}`}>
      {comCapa && marca && <Capa m={marca} className="auth-capa" />}
      {marca ? (
        <div className="auth-lockup c"><Retrato m={marca} size={44} /><span className="col" style={{ gap: 0 }}><b>{marca.nome_consultorio}</b><span className="tiny muted">Portal da empresa</span></span></div>
      ) : (
        <div className="auth-lockup"><Building2 size={30} aria-hidden /><b>Portal da empresa</b></div>
      )}
      <main className="auth-card card" id="conteudo">
        <div className="col" style={{ gap: 6, marginBottom: 18 }}>
          <h1 style={{ fontSize: 30 }}>{titulo}</h1>
          {sub && <div className="muted">{sub}</div>}
        </div>
        {children}
      </main>
      <div className="auth-pe"><LinksLegais /></div>
    </div>
  );
}

const TERMO_CONVITE = "Uso o portal só para o trabalho da minha empresa com a clínica. Os dados dos colaboradores são pessoais (LGPD): não copio, não repasso e não uso para outro fim. Os resultados dos exames são sigilosos: a empresa recebe só o ASO, com apto ou inapto.";

/** A person of the company opens the link the clinic (or the master) sent: the password and the commitment of
 *  confidentiality, then the portal. */
export function ConviteEmpresa({ slug, token, onDone }: { slug: string; token: string; onDone: () => void }) {
  const [inv, setInv] = useState<ConviteInfo | null>(null);
  const [bad, setBad] = useState<{ msg: string; status?: number } | null>(null);
  const [tentativa, setTentativa] = useState(0);
  const [senha, setSenha] = useState("");
  const [repetir, setRepetir] = useState("");
  const [aceito, setAceito] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let vivo = true;
    api.get<ConviteInfo>(`/c/${slug}/empresa/${token}`).then(
      (d) => { if (vivo) { setInv(d); setBad(null); } },
      (e: ApiError) => { if (vivo) setBad({ msg: e.message, status: e.status }); });
    return () => { vivo = false; };
  }, [slug, token, tentativa]);
  useEffect(() => { aplicarMarca(inv?.marca ?? null); }, [inv]);
  useEffect(() => () => aplicarMarca(null), []);
  useEffect(() => { document.title = `Portal da empresa | ${inv?.clinica || inv?.marca.nome_consultorio || "Navid"}`; }, [inv]);
  const enviar = async (e: FormEvent) => {
    e.preventDefault();
    if (!aceito || !senhaPronta(senha, repetir)) return;
    setBusy(true); setErr(null);
    try {
      await api.post(`/c/${slug}/empresa/${token}`, { senha, termo: true });
      navigate("/portal", true);
      onDone();
    } catch (x) {
      const er = x as ApiError;
      if (er.status === 404 || er.status === 410) setBad({ msg: er.message, status: er.status }); else setErr(er.message);
    } finally { setBusy(false); }
  };
  // Navid's door (/entrar), the same one the portal's logout goes back to: the clinic's own page (/c/{slug}/entrar) is the
  // psychology practice's, not the company portal's
  const entrar = <a className="btn primary lg" href="/entrar" onClick={onLink("/entrar")}>Ir para a entrada</a>;
  if (bad?.status === 410) return (
    <Porta marca={inv?.marca ?? null} titulo="Você já criou a sua senha" sub="Entre com o seu e-mail e a senha que você criou. Esqueceu a senha? Na entrada, toque em “Esqueci a senha”.">
      {entrar}
    </Porta>
  );
  if (bad?.status === 404) return (
    <Porta marca={inv?.marca ?? null} titulo="Este link não vale mais"
      sub={<>{bad.msg.replace(/^Este link não vale mais\.\s*/, "")} Se você já criou a sua senha por ele, é só entrar com o seu e-mail.</>}>
      {entrar}
    </Porta>
  );
  if (bad) return (
    <Porta marca={null} titulo="Não deu para abrir o link" sub={`${bad.msg} O seu link continua valendo.`}>
      <button type="button" className="btn primary lg" onClick={() => { setBad(null); setTentativa((n) => n + 1); }}>Tentar de novo</button>
    </Porta>
  );
  if (!inv) return <Porta marca={null} titulo="Abrindo o link"><p className="muted">Um instante.</p></Porta>;
  const clinica = inv.clinica || inv.marca.nome_consultorio;
  return (
    <Porta marca={inv.marca} titulo={`Olá, ${first(inv.nome)}`} sub={
      <div className="col" style={{ gap: 8 }}>
        <p>{clinica} liberou o portal da {inv.empresa} para você. {inv.master
          ? "Por ele você cadastra os colaboradores, pede exames, acompanha cada um até o ASO e convida as outras pessoas da empresa."
          : "Por ele você acompanha o trabalho da empresa com a clínica, na parte que o seu acesso inclui."}</p>
        <p className="small">Crie a sua senha para entrar.</p>
      </div>
    }>
      <form className="form" onSubmit={enviar}>
        <Field label="Seu e-mail de acesso"><input className="input" type="email" value={inv.email} readOnly /></Field>
        <SenhaNova label="Crie uma senha" hint="Pelo menos 8 caracteres. Ela é só sua: não empreste." senha={senha} setSenha={setSenha} repetir={repetir} setRepetir={setRepetir} autoFocus />
        <div className="col" style={{ gap: 6 }}>
          <h2 className="h3">Compromisso de sigilo</h2>
          <label className="aceite">
            <input type="checkbox" checked={aceito} onChange={(e) => setAceito(e.target.checked)} />
            <span>{TERMO_CONVITE}</span>
          </label>
        </div>
        {err && <p className="note small" role="alert" style={{ background: "var(--bad-soft)", borderColor: "transparent", color: "var(--bad)" }}>{err}</p>}
        <button type="submit" className="btn primary lg" disabled={busy || !aceito || !senhaPronta(senha, repetir)}>{busy ? "Entrando" : "Criar a senha e entrar"}</button>
        <p className="tiny muted">Depois, você entra pela página de entrada com este e-mail. Ao criar a senha, você concorda com os <a href="/termos" target="_blank" rel="noopener">Termos de Uso</a> e
          a <a href="/privacidade" target="_blank" rel="noopener">Política de Privacidade</a> do Navid, a plataforma que a clínica usa.</p>
      </form>
    </Porta>
  );
}
