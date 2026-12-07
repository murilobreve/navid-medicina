import { useEffect, useRef, useState, type ReactNode } from "react";
import { Download, Search } from "lucide-react";
import { api } from "../lib/api";
import { money, plural } from "../lib/format";
import { navigate, useLocation } from "../lib/router";
import { ondeConfig } from "../lib/configuracoes";
import { Chip, Drawer, ErrorBox, Field, Kpi, Loading, PageHead, ToastHost, Vazio, useAction, useConfirmar, useData, useToast } from "../components/ui";
import { Assinatura } from "../components/Desenhos";
import type {
  AdminAcesso, AdminAdmin, AdminCompraIA, AdminConsultorio, AdminConta, AdminEu, AdminIa, AdminIaRecurso, AdminPagamento, AdminResumo, AdminServico, IaDia,
  IaPedido, IaTotais, PedidoDominioAdmin, StatusPedido, VendasIa,
} from "../lib/types";
import "../creditos.css";
import "../admin.css";

type Tom = "ok" | "warn" | "bad" | "brand" | "outline";
// what app/admin.py answers beyond the shared types
type Servico = AdminServico & { grupo: "seguranca" | "integracao"; risco?: string };
type Resumo = Omit<AdminResumo, "acessos" | "plano" | "servicos"> & {
  acessos: (AdminResumo["acessos"][number] & { codigo_errado: number; bloqueados: number })[];
  plano: AdminResumo["plano"] & { cobranca: boolean; isentos_gravados: number };
  servicos: Servico[]; producao: boolean; codigo_errado_24h: string[];
};
type PlanoAdmin = AdminConsultorio["plano"] & { isento_gravado: boolean; cobranca: boolean };
type Consultorio = Omit<AdminConsultorio, "plano"> & { plano: PlanoAdmin };
type Conta = AdminConta & { mascarado: boolean };
type Acesso = AdminAcesso & { motivo: "" | "senha" | "codigo" | "bloqueado"; mascarado: boolean };
type AcaoEquipe = { id: number; quando: string; admin: string; acao: string; slug: string; alvo: string; antes: string; depois: string };

/* ---------------------------------------------------------------- formats */
const dataBR = (s?: string | null) => (s ? `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}` : "");
const dataHora = (s?: string | null) => (s ? `${dataBR(s)} às ${s.slice(11, 16)}` : "");
const usd = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const usd4 = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 4 });
const num = (n: number) => n.toLocaleString("pt-BR");
const tokens = (n: number) =>
  n >= 1e6 ? `${(n / 1e6).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} mi` : n >= 1e4 ? `${(n / 1e3).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} mil` : num(n);
const sem = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const PAPEL: Record<string, string> = { psi: "Psicólogo(a)", pac: "Paciente", equipe: "Equipe", admin: "Admin" };
const RECURSO: Record<string, string> = { personalizacao: "Personalização", transcricao: "Transcrição", sessao: "Rascunho da evolução", site: "Site", artigo: "Artigos",
  migracao: "Importação de dados", migracao_extra: "Importação de dados (apoio)", contrato: "Importar contrato" };
const recurso = (r: string) => RECURSO[r] ?? r.charAt(0).toUpperCase() + r.slice(1);
const PLANO: Record<string, [string, Tom]> = { gratis: ["Mês grátis", "brand"], ativo: ["Ativo", "ok"], bloqueado: ["Bloqueado", "bad"] };
const PEDIDO: Record<StatusPedido, [string, Tom]> = {
  novo: ["Novo", "brand"], andamento: ["Em andamento", "warn"], concluido: ["Concluído", "ok"], recusado: ["Recusado", "bad"], cancelado: ["Cancelado", "outline"],
};
const PAGAMENTO: Record<AdminPagamento["status"], [string, Tom]> = { informado: ["A confirmar", "warn"], confirmado: ["Confirmado", "ok"], recusado: ["Recusado", "bad"] };
// why a login failed ('' is the password, recorded before the reasons existed)
const MOTIVO: Record<string, string> = { "": "Senha errada", senha: "Senha errada", codigo: "Código errado", bloqueado: "Bloqueado por excesso" };

/** The conversation opens from the team's own WhatsApp: the app on a phone, WhatsApp Web on a computer. */
function linkWhatsapp(tel: string): string {
  const d = tel.replace(/\D/g, "");
  const n = tel.trim().startsWith("+") || d.length > 11 ? d : `55${d}`;
  return window.matchMedia?.("(pointer: coarse)").matches ? `https://wa.me/${n}` : `https://web.whatsapp.com/send?phone=${n}`;
}

/** A typed filter waits for a pause before asking the server. */
function useDepois<T>(v: T, ms = 300): T {
  const [d, setD] = useState(v);
  useEffect(() => { const t = window.setTimeout(() => setD(v), ms); return () => window.clearTimeout(t); }, [v, ms]);
  return d;
}

/* ---------------------------------------------------------------- the page */
const ABAS: [string, string][] = [["geral", "Visão geral"], ["consultorios", "Clínicas"], ["contas", "Contas"], ["acessos", "Acessos"], ["ia", "IA"],
  ["pagamentos", "Pagamentos"], ["dominios", "Domínios"], ["admins", "Admins"]];

/** The admin area: Navid's own team. Opens alone (an admin login of its own) or inside a psychologist's menu. */
export default function Admin({ sozinho, sair }: { sozinho?: boolean; sair?: () => void }) {
  const loc = useLocation();
  const aba = ABAS.some(([k]) => k === loc.params.get("aba")) ? loc.params.get("aba")! : "geral";
  const { data: eu } = useData<AdminEu>("/admin/eu");
  const { data: resumo, error, reload } = useData<Resumo>("/admin/resumo", 60000);
  // alone, the admin area answers at /admin whatever address the login started from
  useEffect(() => { if (sozinho && loc.path !== "/admin") navigate(`/admin${loc.search}`, true); }, [sozinho, loc.path, loc.search]);
  useEffect(() => { if (sozinho) document.title = "Admin | Navid"; }, [sozinho]);
  // on a phone the tabs scroll sideways: the one open stays in sight
  useEffect(() => { document.querySelector('.toggle-row[role="tablist"] .opt.on')?.scrollIntoView({ block: "nearest", inline: "center" }); }, [aba]);
  const ir = (k: string) => navigate(`/admin${k === "geral" ? "" : `?aba=${k}`}`, true);
  const contagem: Record<string, number> = { pagamentos: (resumo?.pagamentos_a_confirmar ?? 0) + (resumo?.compras_ia_a_confirmar ?? 0), dominios: resumo?.dominios_novos ?? 0 };

  const conteudo = (
    <>
      <PageHead eyebrow="Equipe do Navid" title="Admin" sub="Clínicas, acessos, uso da IA, planos e pedidos de domínio. Só números: nada do que acontece nas sessões." />
      <div className="toggle-row" role="tablist" aria-label="Partes do Admin">
        {ABAS.map(([k, l]) => (
          <button key={k} id={`adm-aba-${k}`} type="button" role="tab" aria-selected={aba === k} aria-controls="adm-painel" className={`opt ${aba === k ? "on" : ""}`} onClick={() => ir(k)}>
            {l}{contagem[k] ? <span className="n">{contagem[k]}</span> : null}
          </button>
        ))}
      </div>
      <div role="tabpanel" id="adm-painel" aria-labelledby={`adm-aba-${aba}`} className="col" style={{ gap: "inherit", minWidth: 0 }}>
        {aba === "geral" && (error && !resumo ? <ErrorBox msg={error} retry={reload} /> : resumo ? <Geral r={resumo} ir={ir} /> : <Loading />)}
        {aba === "consultorios" && <Consultorios preco={resumo?.plano.preco} />}
        {aba === "contas" && <Contas eu={eu?.email ?? ""} />}
        {aba === "acessos" && <Acessos />}
        {aba === "ia" && <Ia />}
        {aba === "pagamentos" && <Pagamentos />}
        {aba === "dominios" && <Dominios />}
        {aba === "admins" && <Admins eu={eu ?? null} />}
      </div>
    </>
  );
  if (!sozinho) return conteudo;
  return (
    <ToastHost>
      <div className="adm-pagina">
        <header className="adm-topo">
          <a href="/admin" className="adm-marca" aria-label="Navid, admin" onClick={(e) => { e.preventDefault(); ir("geral"); }}><Assinatura largura={108} /></a>
          <Chip tone="brand">Admin</Chip>
          <span className="grow" />
          {eu && <span className="adm-quem" title={eu.email}>{eu.email}</span>}
          <button type="button" className="btn sm" onClick={sair}>Sair</button>
        </header>
        <main className="content adm-conteudo" id="conteudo" tabIndex={-1}>{conteudo}</main>
      </div>
    </ToastHost>
  );
}

/** Giving and removing admin: each asks first, saying what it means. Removing oneself ends one's own access. */
function useAdmins(eu: string) {
  const act = useAction();
  const toast = useToast();
  const confirmar = useConfirmar();
  const tirar = async (email: string) => {
    const proprio = email === eu;
    if (!await confirmar(proprio
      ? { titulo: "Tirar o admin de você mesmo?", texto: "Você perde o acesso a esta área na hora. Para voltar, outro admin precisa dar o admin de novo.", confirmar: "Tirar mesmo", perigo: true }
      : { titulo: `Tirar o admin de ${email}?`, texto: "A pessoa perde o acesso a esta área na hora. A conta de psicólogo dela continua como está.", confirmar: "Tirar o admin", perigo: true })) return;
    if (!proprio) { await act(() => api.del(`/admin/admins/${encodeURIComponent(email)}`), `${email} não é mais admin.`); return; }
    // leaving the area first: refreshing its screens now would only meet "not an admin" answers
    try {
      await api.del(`/admin/admins/${encodeURIComponent(email)}`);
      toast("Você não é mais admin.");
      navigate("/", true);
      window.dispatchEvent(new Event("diva:auth"));
    } catch (e) { toast((e as Error).message, true); }
  };
  const dar = async (email: string) => {
    if (!await confirmar({ titulo: `Dar admin para ${email}?`, confirmar: "Dar admin",
      texto: "Essa pessoa passa a ver todas as clínicas, os e-mails das contas, os acessos com a rede de cada login, os pagamentos e os domínios, e pode mudar planos e dar admin a outras pessoas." })) return false;
    return !!await act(() => api.post("/admin/admins", { email }), `${email} agora é admin.`);
  };
  return { tirar, dar };
}

/** A patient's e-mail in the team's history, as the accounts show it (p***@gmail.com): being someone's patient is health data. */
const mascarar = (s: string) => s.replace(/\b([^\s@*])[^\s@]*@/g, "$1***@");

/** The team's actions, newest first: who did what, to which clinic, and what it was before. */
function AcoesDaEquipe({ slug, titulo }: { slug?: string; titulo?: string }) {
  const { data, error, reload } = useData<AcaoEquipe[]>(`/admin/log?limite=60${slug ? `&slug=${slug}` : ""}`);
  return (
    <div className="col" style={{ gap: 8 }}>
      {titulo && <h3 className="h3">{titulo}</h3>}
      {error && !data ? <p className="small muted">{error} <button type="button" className="linkish" onClick={reload}>Tentar de novo</button></p>
        : !data ? <p className="small muted">Carregando o histórico.</p>
        : data.length === 0 ? <p className="small muted">{slug ? "A equipe ainda não mexeu nesta clínica." : "Nenhuma ação da equipe ainda."}</p> : (
          <ul className="adm-log">
            {data.map((x) => (
              <li key={x.id}>
                <span className="small"><b>{x.acao}</b>{x.alvo && <> · <span className="adm-host">{/paciente/i.test(x.acao) ? mascarar(x.alvo) : x.alvo}</span></>}{!slug && x.slug && <span className="muted"> · {x.slug}</span>}
                  {(x.antes || x.depois) && <span className="muted">{x.antes ? ` (de ${x.antes}${x.depois ? ` para ${x.depois}` : ""})` : ` (${x.depois})`}</span>}</span>
                <span className="tiny muted"><span className="num">{dataHora(x.quando)}</span> · <span className="adm-host">{x.admin}</span></span>
              </li>
            ))}
          </ul>
        )}
    </div>
  );
}

/* ---------------------------------------------------------------- the chart: AI cost per day */
function useLargura<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.floor(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

/** Round ticks: 0 and a few steps up to just above the largest value. */
function escala(max: number) {
  const bruto = max / 3;
  const mag = 10 ** Math.floor(Math.log10(bruto));
  const passo = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((p) => p >= bruto) ?? 10 * mag;
  const topo = passo * Math.ceil(max / passo - 1e-9);
  return { topo, ticks: Array.from({ length: Math.round(topo / passo) + 1 }, (_, i) => i * passo) };
}

/** A column with its data end rounded and its base square on the axis. */
const coluna = (x: number, y: number, w: number, h: number, r = 4) => {
  const rr = Math.min(r, w / 2, h);
  return `M${x},${y + h}V${y + rr}Q${x},${y} ${x + rr},${y}H${x + w - rr}Q${x + w},${y} ${x + w},${y + rr}V${y + h}Z`;
};

/** One bar of the AI's cost: a day or an hour of the day. `eixo` is its label under the axis, `nome` the tooltip's title. */
interface Barra extends IaTotais { chave: string; eixo: string; nome: string }

/** The AI's cost as bars (per day, per hour): the tooltip shows the requests, the tokens and the cache. With `onEscolher`,
 *  each bar is also a choice (a click, or Enter on the one the arrows reached). */
function Barras({ itens, titulo, vazio, onEscolher, escolher = "Toque para ver só esse" }: {
  itens: Barra[]; titulo: string; vazio: string; onEscolher?: (b: Barra) => void; escolher?: string;
}) {
  const [ref, w] = useLargura<HTMLDivElement>();
  const caixa = useRef<HTMLDivElement>(null);
  const [dica, setDica] = useState<{ x: number; y: number; d: Barra } | null>(null);
  const H = 210, esq = 66, dir = 4, topo = 10, base = 26;
  const { topo: vmax, ticks } = escala(Math.max(0.03, ...itens.map((d) => d.custo)));
  const area = Math.max(0, w - esq - dir), banda = itens.length ? area / itens.length : 0;
  const larg = Math.max(2, Math.min(24, banda - 2));  // a 2px gap between neighbours
  const y = (v: number) => topo + (H - topo - base) * (1 - v / vmax);
  const cada = Math.max(1, Math.ceil(itens.length / Math.max(1, Math.floor(area / 48))));  // a label every few bars, never overlapping
  const nada = itens.every((d) => !d.pedidos);
  // one Tab stop for the chart, as in Gestão and Financeiro: the svg takes the focus and the arrows walk the bars
  const [ativo, setAtivo] = useState<number | null>(null);
  const svg = useRef<SVGSVGElement>(null);
  const mostrar = (d: Barra) => (e: React.PointerEvent) => {
    const box = caixa.current?.getBoundingClientRect();
    if (box) setDica({ x: e.clientX - box.left, y: y(d.custo) - 6, d });
  };
  const ir = (i: number) => {
    setAtivo(i);
    const box = caixa.current?.getBoundingClientRect(), alvo = svg.current?.querySelector(`[data-i="${i}"]`)?.getBoundingClientRect();
    if (box && alvo) setDica({ x: alvo.left + alvo.width / 2 - box.left, y: y(itens[i].custo) - 6, d: itens[i] });
  };
  const tecla = (e: React.KeyboardEvent) => {
    const i = ativo ?? itens.length - 1;
    if ((e.key === "Enter" || e.key === " ") && onEscolher && itens[i]) { e.preventDefault(); onEscolher(itens[i]); return; }
    const j = e.key === "ArrowRight" ? i + 1 : e.key === "ArrowLeft" ? i - 1 : e.key === "Home" ? 0 : e.key === "End" ? itens.length - 1 : null;
    if (j === null) return;
    e.preventDefault();
    ir(Math.min(itens.length - 1, Math.max(0, j)));
  };
  return (
    <div className="g-grafico" ref={caixa}>
      <div ref={ref} style={{ width: "100%" }}>
        {w > 0 && (
          <svg ref={svg} width={w} height={H} role="img" tabIndex={itens.length ? 0 : undefined}
            aria-label={itens.length ? `${titulo}. Use as setas para ler cada barra${onEscolher ? " e Enter para escolher" : ""}.` : titulo}
            onFocus={() => { if (itens.length) ir(ativo ?? itens.length - 1); }} onBlur={() => { setAtivo(null); setDica(null); }} onKeyDown={tecla}>
            {ticks.map((t) => (
              <g key={t}>
                <line x1={esq} x2={w - dir} y1={y(t)} y2={y(t)} className="g-grade" />
                <text x={esq - 8} y={y(t) + 4} textAnchor="end" className="g-eixo">{usd(t)}</text>
              </g>
            ))}
            {itens.map((d, i) => {
              const cx = esq + banda * i + banda / 2;
              const h = y(0) - y(d.custo);
              return (
                <g key={d.chave}>
                  {h > 0.5 && <path d={coluna(cx - larg / 2, y(d.custo), larg, h)} fill="var(--viz-1)" />}
                  <rect x={cx - banda / 2} y={topo} width={banda} height={H - topo - base} fill="transparent" className={`g-alvo ${ativo === i ? "ativo" : ""}`} data-i={i}
                    style={onEscolher ? { cursor: "pointer" } : undefined} onClick={onEscolher ? () => onEscolher(d) : undefined}
                    onPointerMove={mostrar(d)} onPointerLeave={() => { if (ativo === null) setDica(null); }} />
                  {(itens.length - 1 - i) % cada === 0 && <text x={cx} y={H - 8} textAnchor="middle" className="g-eixo">{d.eixo}</text>}
                </g>
              );
            })}
            <line x1={esq} x2={w - dir} y1={y(0)} y2={y(0)} className="g-base" />
            {nada && <text x={esq + area / 2} y={topo + (H - topo - base) / 2} textAnchor="middle" className="g-eixo">{vazio}</text>}
          </svg>
        )}
      </div>
      {dica && (
        <div className="g-dica" role="status" style={{ left: Math.max(0, Math.min(dica.x + 12, (caixa.current?.clientWidth ?? 0) - 190)), top: Math.max(dica.y, 70) }}>
          <span className="t">{dica.d.nome}</span>
          <span className="r"><b>{usd4(dica.d.custo)}</b>de custo</span>
          <span className="r"><b>{num(dica.d.pedidos)}</b>{dica.d.pedidos === 1 ? "pedido" : "pedidos"}{dica.d.erros ? `, ${dica.d.erros} com erro` : ""}</span>
          <span className="r"><b>{tokens(dica.d.entrada)}</b>tokens de entrada</span>
          <span className="r"><b>{tokens(dica.d.saida)}</b>tokens de saída</span>
          {!!dica.d.cache_leitura && <span className="r"><b>{tokens(dica.d.cache_leitura)}</b>lidos do cache</span>}
          {onEscolher && <span className="r tiny">{escolher}</span>}
        </div>
      )}
    </div>
  );
}

function CustoPorDia({ dias, titulo, onDia }: { dias: IaDia[]; titulo: string; onDia?: (dia: string) => void }) {
  return <Barras itens={dias.map((d) => ({ ...d, chave: d.dia, eixo: `${d.dia.slice(8, 10)}/${d.dia.slice(5, 7)}`, nome: dataBR(d.dia) }))}
    titulo={titulo} vazio="Nenhum pedido à IA nesses dias." onEscolher={onDia ? (b) => onDia(b.chave) : undefined} escolher="Toque para ver as horas desse dia" />;
}

/* ---------------------------------------------------------------- overview */
/** The AI key tried for real (a request that costs nothing): whether it works, or what to do. */
function TestarIA() {
  const [r, setR] = useState<{ ok: boolean; texto: string } | null>(null);
  const [indo, setIndo] = useState(false);
  const testar = async () => {
    setIndo(true);
    try { setR(await api.post<{ ok: boolean; texto: string }>("/admin/ia/testar", {})); }
    catch (e) { setR({ ok: false, texto: (e as Error).message }); }
    finally { setIndo(false); }
  };
  return (
    <span className="row wrap" style={{ gap: 8, alignItems: "center" }}>
      <button type="button" className="btn sm" disabled={indo} onClick={() => void testar()}>{indo ? "Testando" : "Testar a chave"}</button>
      {r && <span className="tiny" role="status" style={{ color: r.ok ? "var(--ok)" : "var(--bad)" }}>{r.texto}</span>}
    </span>
  );
}

function Servicos({ titulo, sub, lista, producao }: { titulo: string; sub: string; lista: Servico[]; producao: boolean }) {
  return (
    <section className="card col" style={{ gap: 8 }}>
      <div className="card-h" style={{ marginBottom: 0 }}><h2 className="h3">{titulo}</h2><span className="tiny muted">{sub}</span></div>
      <ul className="g-lista adm-g">
        {lista.map((s) => (
          <li key={s.chave}>
            <span className="col" style={{ gap: 0 }}>{s.nome}
              {s.extra && s.ligado && !s.extra.ligado && <span className="tiny muted">Sem {s.extra.variavel}</span>}
              {s.aviso && <span className="tiny" style={{ color: "var(--bad)" }}>{s.aviso}</span>}
              {s.chave === "ia" && s.ligado && <TestarIA />}
              {!s.ligado && s.risco && <span className="tiny" style={{ color: producao ? "var(--bad)" : "var(--warn)" }}>{s.risco}</span>}
              {!s.ligado && <span className="tiny muted">{s.variaveis.join(", ")}</span>}
              {s.ultima && <span className={`tiny ${s.ultima.ok ? "muted" : ""}`} style={s.ultima.ok ? undefined : { color: "var(--bad)" }}>
                {s.ultima.ok ? `Última cópia em ${s.ultima.dia.slice(8, 10)}/${s.ultima.dia.slice(5, 7)}, ${Math.max(1, Math.round(s.ultima.tamanho / 1024))} KB` : `A cópia de ${s.ultima.dia.slice(8, 10)}/${s.ultima.dia.slice(5, 7)} falhou: ${s.ultima.erro}`}</span>}
            </span>
            <Chip tone={s.ligado ? "ok" : s.risco ? (producao ? "bad" : "warn") : "outline"} dot={s.ligado}>{s.ligado ? "Ligado" : "Desligado"}</Chip>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Geral({ r, ir }: { r: Resumo; ir: (aba: string) => void }) {
  const a24 = r.acessos[0];
  const vai = (k: string) => ({ href: `/admin?aba=${k}`, onClick: (e: React.MouseEvent) => { e.preventDefault(); ir(k); } });
  const fatos = (t: AdminResumo["ia"]["mes"]) => (
    <dl className="mini-facts">
      <div><dt>Pedidos</dt><dd className="num">{num(t.pedidos)}{t.erros ? <span className="tiny muted"> ({t.erros} com erro)</span> : null}</dd></div>
      <div><dt>Custo</dt><dd className="num">{usd(t.custo)}</dd></div>
      <div><dt>Tokens de entrada</dt><dd className="num">{tokens(t.entrada)}</dd></div>
      <div><dt>Tokens de saída</dt><dd className="num">{tokens(t.saida)}</dd></div>
    </dl>
  );
  return (
    <>
      {r.codigo_errado_24h.length > 0 && (
        <p className="callout adm-alerta" role="status">
          <b>Senha certa e código errado nas últimas 24 h:</b> {r.codigo_errado_24h.join(", ")}. Pode ser a senha nas mãos de outra pessoa.{" "}
          <a href="/admin?aba=acessos" onClick={vai("acessos").onClick}>Ver os acessos</a>
        </p>
      )}
      <div className="kstrip">
        <Kpi lead label="Clínicas" value={num(r.consultorios.total)} sub={`${plural(r.consultorios.novos_30, "nova", "novas")} nos últimos 30 dias`} {...vai("consultorios")} />
        <Kpi label="Psicólogos" value={num(r.contas.psi)} sub={`${plural(r.contas.pac, "paciente", "pacientes")} com conta`} {...vai("contas")} />
        <Kpi label="Acessos em 24 h" value={num(a24.certos)} bad={(a24.errados > a24.certos && a24.errados > 5) || r.codigo_errado_24h.length > 0}
          sub={a24.errados ? `${plural(a24.errados, "tentativa errada", "tentativas erradas")}${a24.codigo_errado ? `, ${a24.codigo_errado} com o código` : ""}` : "Nenhuma tentativa errada"} {...vai("acessos")} />
        <Kpi label="Custo da IA no mês" value={usd(r.ia.mes.custo)} sub={plural(r.ia.mes.pedidos, "pedido", "pedidos")} {...vai("ia")} />
      </div>
      <div className="grid g-wide" style={{ alignItems: "start" }}>
        <div className="col" style={{ gap: 14 }}>
          <section className="card col" style={{ gap: 14 }}>
            <div className="card-h" style={{ marginBottom: 0 }}><h2 className="h3">Custo da IA por dia</h2><span className="small muted">Últimos 30 dias, em dólar</span></div>
            <CustoPorDia dias={r.ia.por_dia} titulo="Custo da IA por dia nos últimos 30 dias" />
            <div className="adm-ia-tot">
              <div className="col" style={{ gap: 8 }}><span className="small strong">Neste mês</span>{fatos(r.ia.mes)}</div>
              <div className="col" style={{ gap: 8 }}><span className="small strong">Desde o começo</span>{fatos(r.ia.total)}</div>
            </div>
          </section>
          <section className="card col" style={{ gap: 8 }}>
            <h2 className="h3">Acessos</h2>
            <table className="t adm-mini">
              <thead><tr><th>Período</th><th className="r">Entraram</th><th className="r">Não entraram</th><th className="r">Código errado</th><th className="r">Bloqueados</th></tr></thead>
              <tbody>{r.acessos.map((a) => <tr key={a.dias}><td>{a.periodo}</td><td className="r num">{num(a.certos)}</td><td className="r num">{num(a.errados)}</td>
                <td className="r num">{num(a.codigo_errado)}</td><td className="r num">{num(a.bloqueados)}</td></tr>)}</tbody>
            </table>
          </section>
        </div>
        <div className="col" style={{ gap: 14 }}>
          <section className="card col" style={{ gap: 8 }}>
            <h2 className="h3">Esperando a equipe</h2>
            <ul className="g-lista adm-g">
              <li><a href="/admin?aba=pagamentos" onClick={vai("pagamentos").onClick}>Pagamentos a confirmar</a><Chip tone={r.pagamentos_a_confirmar ? "warn" : "outline"}>{r.pagamentos_a_confirmar}</Chip></li>
              <li><a href="/admin?aba=pagamentos" onClick={vai("pagamentos").onClick}>Compras de pedidos de IA a confirmar</a><Chip tone={r.compras_ia_a_confirmar ? "warn" : "outline"}>{r.compras_ia_a_confirmar ?? 0}</Chip></li>
              <li><a href="/admin?aba=dominios" onClick={vai("dominios").onClick}>Pedidos de domínio novos</a><Chip tone={r.dominios_novos ? "brand" : "outline"}>{r.dominios_novos}</Chip></li>
            </ul>
          </section>
          <section className="card col" style={{ gap: 8 }}>
            <div className="card-h" style={{ marginBottom: 0 }}><h2 className="h3">Planos</h2><span className="tiny muted">{r.plano.nome}: {money(r.plano.preco, true)} por mês</span></div>
            {r.plano.cobranca ? (
              <ul className="g-lista adm-g">
                <li><span>No mês grátis</span><b className="num">{r.plano.gratis}</b></li>
                <li><span>Pagando</span><b className="num">{r.plano.ativo - r.plano.isentos}</b></li>
                <li><span>Bloqueados, esperando pagamento</span><b className="num">{r.plano.bloqueado}</b></li>
                <li><span>Isentos</span><b className="num">{r.plano.isentos}</b></li>
              </ul>
            ) : (
              <>
                <p className="small muted">Fase de testes: a cobrança está desligada e nenhuma clínica é bloqueada. A isenção e as datas gravadas valem quando a cobrança ligar.</p>
                <ul className="g-lista adm-g"><li><span>Isentas pela equipe</span><b className="num">{r.plano.isentos_gravados}</b></li></ul>
              </>
            )}
          </section>
          <Servicos titulo="Segurança em produção" lista={r.servicos.filter((s) => s.grupo === "seguranca")} producao={r.producao}
            sub={r.producao ? "Desligado aqui é um risco para os dados dos pacientes." : "Neste computador pode ficar desligado. No Fly, cada um precisa estar ligado."} />
          <Servicos titulo="Integrações" sub="Opcionais: cada uma liga um recurso." lista={r.servicos.filter((s) => s.grupo !== "seguranca")} producao={r.producao} />
        </div>
      </div>
    </>
  );
}

/* ---------------------------------------------------------------- consultórios */
/** In the test phase (no charging) every clinic is effectively exempt: what shows is what is recorded for later. */
function gravado(p: PlanoAdmin): string {
  if (p.isento_gravado) return "Isenta pela equipe";
  return p.pago_ate && p.pago_ate > new Date().toISOString().slice(0, 16) ? `Pago até ${dataBR(p.pago_ate)}` : `Grátis até ${dataBR(p.gratis_ate)}`;
}

function PlanoInfo({ p }: { p: AdminConsultorio["plano"] & Partial<PlanoAdmin> }) {
  if (p.cobranca === false) return (
    <span className="col" style={{ gap: 2, alignItems: "flex-start" }}>
      <Chip tone="outline">Fase de testes</Chip>
      <span className="tiny muted">{gravado(p as PlanoAdmin)}</span>
    </span>
  );
  const [l, t] = p.isento ? ["Isento", "ok" as Tom] : PLANO[p.status];
  return (
    <span className="col" style={{ gap: 2, alignItems: "flex-start" }}>
      <Chip tone={t}>{l}</Chip>
      {!p.isento && p.ate && <span className="tiny muted">até {dataBR(p.ate)}</span>}
      {p.pagamento_informado && <span className="tiny adm-aviso">Pagamento a confirmar</span>}
    </span>
  );
}

// what a change in the Gerenciar drawer refreshes: that clinic's own data, the logs and the summaries, never the whole list
// (each clinic's counts open its file): the row comes back in the answer and replaces itself. The state of its domains is
// asked again on its own when the row's list of hosts changes
const DA_CLINICA = ["/admin/consultorios/", "/admin/log", "/admin/resumo", "/admin/pagamentos", "/admin/ia"];

function Consultorios({ preco }: { preco?: number }) {
  const { data: lidos, error, reload } = useData<Consultorio[]>("/admin/consultorios", 300000);
  const [trocados, setTrocados] = useState<Record<string, Consultorio>>({});
  useEffect(() => setTrocados({}), [lidos]);
  const [q, setQ] = useState("");
  const [aberto, setAberto] = useState<string | null>(null);
  if (error && !lidos) return <ErrorBox msg={error} retry={reload} />;
  if (!lidos) return <Loading />;
  const data = lidos.map((c) => trocados[c.slug] ?? c);
  const t = sem(q.trim());
  const lista = data.filter((c) => !t || sem(`${c.nome} ${c.slug} ${c.email} ${c.psicologo} ${c.dominios.join(" ")}`).includes(t));
  const sel = data.find((c) => c.slug === aberto);
  return (
    <>
      <div className="toolbar">
        <div className="search adm-busca"><Search size={15} /><input className="input" type="search" placeholder="Buscar por nome, endereço ou e-mail" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar clínica" /></div>
        <span className="small muted">{plural(lista.length, "clínica", "clínicas")}</span>
      </div>
      <section className="card flush">
        {lista.length === 0 ? (
          <Vazio compacto cena="pagina-nao-encontrada" titulo={data.length ? "Nenhuma clínica com esse nome" : "Nenhuma clínica ainda"}>
            {data.length ? "Confira o que foi digitado na busca." : "Quando um psicólogo criar a conta, a clínica aparece aqui."}
          </Vazio>
        ) : (
          <div className="table-scroll">
            <table className="t adm-tab">
              <thead><tr><th>Clínica</th><th>Plano</th><th className="r">Pacientes ativos</th><th className="r">Sessões em 30 dias</th><th>Último acesso</th><th>Pedidos de IA</th><th>Domínio próprio</th><th><span className="sr-only">Ações</span></th></tr></thead>
              <tbody>
                {lista.map((c) => (
                  <tr key={c.slug}>
                    <td className="cheia"><span className="col" style={{ gap: 1 }}><b>{c.nome}</b><span className="tiny muted">{c.slug}{c.email && ` · ${c.email}`}</span></span></td>
                    <td data-r="Plano"><PlanoInfo p={c.plano} /></td>
                    <td data-r="Pacientes ativos" className="r num">{c.pacientes}</td>
                    <td data-r="Sessões em 30 dias" className="r num">{c.sessoes_30}</td>
                    <td data-r="Último acesso" className="adm-nw">{c.ultimo_acesso ? dataHora(c.ultimo_acesso) : <span className="muted">Nunca</span>}</td>
                    <td data-r="IA" className="adm-nw"><span className="col" style={{ gap: 1 }}><span>{plural(c.ia.pedidos, "pedido", "pedidos")}</span><span className="tiny muted">{usd(c.ia.custo)} gastos</span></span></td>
                    <td data-r="Domínio próprio">{c.dominios.length ? <span className="col" style={{ gap: 1 }}>{c.dominios.map((h) => <span key={h} className="adm-host">{h}</span>)}</span> : <span className="muted">Não tem</span>}</td>
                    <td className="cheia adm-acoes"><button type="button" className="btn sm" onClick={() => setAberto(c.slug)}>Gerenciar</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {sel && <Gerenciar c={sel} preco={preco} fechar={() => setAberto(null)} mudou={(c) => setTrocados((t) => ({ ...t, [c.slug]: c }))} />}
    </>
  );
}

/** What it takes to put a domain on the air at Fly.io, for the one who does it. */
function PassosFly({ host }: { host: string }) {
  return (
    <details className="adm-fly">
      <summary>Como pôr {host} no ar</summary>
      <ol className="small">
        <li>No terminal do Navid, peça os certificados:<pre className="code">{`fly certs add ${host}\nfly certs add www.${host}`}</pre></li>
        <li>No DNS do domínio (no painel do Registro.br, se ele usa os servidores do Registro.br): registros <b>A</b> e <b>AAAA</b> em {host} com os
          IPs do app (<code>fly ips list</code>) e um <b>CNAME</b> em www.{host} para o endereço que o <code>fly certs setup {host}</code> mostrar.</li>
        <li>Confira com <code>fly certs check {host}</code>. Ligue o domínio à clínica aqui: quando o certificado sair, os pacientes já entram por ele.</li>
      </ol>
    </details>
  );
}

/** Whether each linked domain is on the air: its DNS points at Navid and the certificate came out (app/admin.py asks it). */
function useEstadoDominios(hosts: string[]) {
  const { data } = useData<Record<string, "no_ar" | "aguardando">>(hosts.length ? `/admin/dominios/estado?hosts=${encodeURIComponent(hosts.join(","))}` : null);
  return data;
}

function ChipDominio({ estado }: { estado: "no_ar" | "aguardando" | undefined }) {
  if (!estado) return <Chip tone="outline">Conferindo</Chip>;
  return estado === "no_ar" ? <Chip tone="ok" dot>No ar</Chip>
    : <span title="Ligado à clínica, mas o domínio ainda não responde pelo Navid: falta apontar o DNS ou sair o certificado."><Chip tone="warn">Ligado, aguardando DNS e certificado</Chip></span>;
}

function Gerenciar({ c, preco, fechar, mudou }: { c: Consultorio; preco?: number; fechar: () => void; mudou: (c: Consultorio) => void }) {
  const act = useAction();
  const toast = useToast();
  const confirmar = useConfirmar();
  const [dias, setDias] = useState("30");
  const [meses, setMeses] = useState(1);
  const [host, setHost] = useState("");
  const estados = useEstadoDominios(c.dominios);
  const n = Number(dias);
  const diasOk = dias.trim() !== "" && Number.isInteger(n) && n >= 1 && n <= 365;
  const plano = async (acao: string, corpo: object = {}) => {
    const r = await act(() => api.post<Consultorio>(`/admin/consultorios/${c.slug}/plano`, { acao, ...corpo }), undefined, DA_CLINICA);
    if (r) mudou(r);
    return r;
  };
  const ligar = async () => {
    const r = await act(() => api.post<Consultorio>(`/admin/consultorios/${c.slug}/dominios`, { host }), "Domínio ligado à clínica. Ele entra no ar quando o DNS e o certificado estiverem prontos.", DA_CLINICA);
    if (r) { mudou(r); setHost(""); }
  };
  const limpo = host.trim().toLowerCase().replace(/^[a-z]+:\/\//, "").replace(/^www\./, "").split(/[/?#]/)[0];
  const cobranca = c.plano.cobranca;
  const status = !cobranca ? "Fase de testes: a cobrança está desligada e nenhuma clínica é bloqueada. O que está gravado vale quando ela ligar."
    : c.plano.isento ? "Isento: nunca é bloqueado." : c.plano.status === "gratis" ? `No mês grátis até ${dataBR(c.plano.ate)}.`
    : c.plano.status === "ativo" ? `Pago até ${dataBR(c.plano.ate)}.` : "Bloqueado: o mês grátis acabou e não há pagamento confirmado.";
  const fase = cobranca ? "" : " Na fase de testes, isso vale quando a cobrança ligar.";
  // as central.estender_gratis counts: from the end of the free month, or from today once it is over
  const gratisDepois = (d: number) => { const x = new Date(Math.max(Date.now(), Date.parse(c.plano.gratis_ate))); x.setDate(x.getDate() + d); return x.toLocaleDateString("pt-BR"); };
  // without the exemption, the free month or what was paid, whichever ends later
  const coberto = c.plano.pago_ate && c.plano.pago_ate > c.plano.gratis_ate ? c.plano.pago_ate : c.plano.gratis_ate;
  const bloqueia = cobranca && Date.parse(coberto) <= Date.now();
  const estender = async () => {
    if (!await confirmar({ titulo: `Dar mais ${plural(n, "dia", "dias")} grátis para ${c.nome}?`, confirmar: "Estender o grátis",
      texto: `O mês grátis passa a ir até ${gratisDepois(n)}. Não dá para tirar depois.${fase}` })) return;
    const r = await plano("estender_gratis", { dias: n });
    if (r) toast(`Mais ${plural(n, "dia", "dias")} de grátis: até ${dataBR(r.plano.gratis_ate)}.`);
  };
  const pago = async () => {
    if (!await confirmar({ titulo: "Registrar um pagamento recebido?", confirmar: "Registrar pagamento",
      texto: `${plural(meses, "mês", "meses")} do Plano Básico${preco ? `, ${money(preco * meses, true)},` : ""} para ${c.nome}. O pagamento entra no histórico já confirmado e o plano ganha ${plural(meses, "mês", "meses")}. Use só para um pagamento que chegou fora do app.` })) return;
    const r = await plano("marcar_pago", { meses });
    if (r) toast(`Pagamento registrado. Pago até ${dataBR(r.plano.pago_ate)}.`);
  };
  const isentar = async (sim: boolean) => {
    if (!await confirmar(sim
      ? { titulo: `Isentar ${c.nome} do plano?`, confirmar: "Isentar do plano",
          texto: `A clínica nunca é bloqueada nem precisa pagar o plano. Use só para a equipe e contas de teste. Dá para tirar a isenção depois.${fase}` }
      : { titulo: `Tirar a isenção de ${c.nome}?`, confirmar: "Tirar a isenção", perigo: bloqueia,
          texto: !cobranca ? `A clínica volta a seguir o plano como as outras.${fase}`
            : bloqueia ? "O mês grátis acabou e não há pagamento em dia: a clínica fica bloqueada na hora, até pagar o plano."
            : `A clínica continua com acesso até ${dataBR(coberto)}. Depois, precisa pagar o plano como as outras.` })) return;
    const r = await plano(sim ? "isentar" : "tirar_isencao");
    if (r) toast(`${sim ? "Clínica isenta do plano." : "Isenção tirada."}${cobranca ? "" : " Vale quando a cobrança ligar."}`);
  };
  const desligar = async (h: string) => {
    if (!await confirmar({ titulo: `Desligar ${h}?`, confirmar: "Desligar", cancelar: "Manter o domínio", perigo: true,
      texto: `Os pacientes que entram por ${h} deixam de entrar na clínica por ele na hora. O endereço do Navid continua funcionando.` })) return;
    const r = await act(() => api.del<Consultorio>(`/admin/consultorios/${c.slug}/dominios/${encodeURIComponent(h)}`), "Domínio desligado.", DA_CLINICA);
    if (r) mudou(r);
  };
  return (
    <Drawer title={c.nome} sub={`${c.email || "Sem e-mail"} · ${c.slug}`} onClose={fechar} sujo={!!host.trim()}>
      <dl className="mini-facts">
        <div><dt>Criado em</dt><dd>{dataBR(c.criado_em)}</dd></div>
        <div><dt>Último acesso</dt><dd>{c.ultimo_acesso ? dataHora(c.ultimo_acesso) : "Nunca"}</dd></div>
        <div><dt>Pacientes ativos</dt><dd className="num">{c.pacientes}</dd></div>
        <div><dt>Sessões em 30 dias</dt><dd className="num">{c.sessoes_30}</dd></div>
      </dl>

      <section className="adm-bloco">
        <div className="row wrap" style={{ gap: 8 }}><h3 className="h3">Plano</h3><PlanoInfo p={c.plano} /></div>
        <p className="small muted">{status}</p>
        {!cobranca && (
          <dl className="mini-facts adm-gravado">
            <div><dt>Grátis até</dt><dd>{dataBR(c.plano.gratis_ate)}</dd></div>
            <div><dt>Pago até</dt><dd>{c.plano.pago_ate ? dataBR(c.plano.pago_ate) : "Sem pagamento"}</dd></div>
            <div><dt>Isenção</dt><dd>{c.plano.isento_gravado ? "Isenta pela equipe" : "Não isenta"}</dd></div>
          </dl>
        )}
        <div className="adm-acao">
          <label className="adm-num"><input className="input" type="number" min={1} max={365} step={1} value={dias} onChange={(e) => setDias(e.target.value)}
            aria-label="Dias de grátis a mais" aria-invalid={!diasOk} /><span>dias</span></label>
          <button type="button" className="btn sm" disabled={!diasOk} onClick={estender}>Estender o grátis</button>
          {!diasOk && <span className="tiny adm-aviso">De 1 a 365 dias.</span>}
        </div>
        <div className="adm-acao">
          <select className="input adm-sel" value={meses} onChange={(e) => setMeses(Number(e.target.value))} aria-label="Meses pagos" disabled={!cobranca}>
            {[1, 2, 3, 6, 12].map((m) => <option key={m} value={m}>{plural(m, "mês", "meses")}</option>)}
          </select>
          <button type="button" className="btn sm" disabled={!cobranca} onClick={pago}>Registrar pagamento recebido</button>
          {!cobranca && <span className="tiny muted">Sem cobrança na fase de testes.</span>}
        </div>
        <div className="adm-acao">
          {c.plano.isento_gravado
            ? <button type="button" className="btn sm" onClick={() => isentar(false)}>Tirar a isenção</button>
            : <button type="button" className="btn sm" onClick={() => isentar(true)}>Isentar do plano</button>}
          <span className="tiny muted">Para a equipe e contas de teste.</span>
        </div>
      </section>

      <PedidosDoConsultorio slug={c.slug} nome={c.nome} custo={c.ia.custo} mudou={mudou} />

      <section className="adm-bloco">
        <h3 className="h3">Domínio próprio</h3>
        {c.dominios.length ? (
          <ul className="g-lista">
            {c.dominios.map((h) => (
              <li key={h}>
                <span className="row wrap" style={{ gap: 8, minWidth: 0 }}><ChipDominio estado={estados?.[h]} /><a className="adm-host" href={`https://${h}`} target="_blank" rel="noreferrer">{h}</a></span>
                <button type="button" className="btn sm ghost danger" onClick={() => desligar(h)}>Desligar</button>
              </li>
            ))}
          </ul>
        ) : <p className="small muted">Os pacientes entram pelo endereço do Navid.</p>}
        <div className="adm-acao">
          <input className="input adm-grow" value={host} onChange={(e) => setHost(e.target.value)} placeholder="consultoriohelena.com.br" aria-label="Domínio para ligar" spellCheck={false} autoCapitalize="none" />
          <button type="button" className="btn sm" disabled={!limpo} onClick={ligar}>Ligar à clínica</button>
        </div>
        <PassosFly host={limpo || c.dominios[0] || "consultoriohelena.com.br"} />
      </section>

      <section className="adm-bloco"><AcoesDaEquipe slug={c.slug} titulo="Histórico desta clínica" /></section>
    </Drawer>
  );
}

/** One consultório's AI requests, feature by feature, and the requests the team gives (or takes back). */
function PedidosDoConsultorio({ slug, nome, custo, mudou }: { slug: string; nome: string; custo: number; mudou: (c: Consultorio) => void }) {
  const act = useAction();
  const confirmar = useConfirmar();
  const { data, error, reload } = useData<{ recursos: AdminIaRecurso[] }>(`/admin/consultorios/${slug}/ia`);
  const [recurso, setRecurso] = useState("personalizacao");
  const [extra, setExtra] = useState(5);
  const toast = useToast();
  const dar = async () => {
    const qual = data?.recursos.find((r) => r.recurso === recurso)?.nome ?? "IA";
    if (!await confirmar(extra > 0
      ? { titulo: `Dar ${plural(extra, "pedido", "pedidos")} de ${qual} para ${nome}?`, confirmar: "Dar pedidos",
          texto: "Eles se somam aos que a clínica já tem, como pedidos da equipe. Enquanto não forem usados, dá para tirar com um número negativo." }
      : { titulo: `Tirar ${plural(-extra, "pedido", "pedidos")} de ${nome}?`, confirmar: "Tirar pedidos", perigo: true,
          texto: `Pedidos de ${qual}: só saem os comprados ou dados pela equipe que ainda não foram usados. Os grátis da clínica ficam como estão.` })) return;
    // taking back gives back only what is left: the toast says what really changed
    const r = await act(() => api.post<Consultorio & { mudou: number }>(`/admin/consultorios/${slug}/ia`, { recurso, extra }), undefined, DA_CLINICA);
    if (r) mudou(r);
    if (r) toast(r.mudou > 0 ? `${plural(r.mudou, "pedido", "pedidos")} a mais.` : `${plural(-r.mudou, "pedido tirado", "pedidos tirados")}.`);
  };
  return (
    <section className="adm-bloco">
      <h3 className="h3">Pedidos de IA</h3>
      {error && !data ? <p className="small muted">{error} <button type="button" className="linkish" onClick={reload}>Tentar de novo</button></p>
        : !data ? <p className="small muted">Carregando os pedidos.</p> : (
          <table className="t adm-mini adm-pedidos-ia">
            <thead><tr><th>Recurso</th><th className="r">Grátis usados</th><th className="r">Comprados</th><th className="r">Da equipe</th><th className="r">Restam</th></tr></thead>
            <tbody>
              {data.recursos.map((r) => (
                <tr key={r.recurso}>
                  <td><span className="col" style={{ gap: 0 }}><b>{r.nome}</b>
                    <span className="tiny muted">{r.periodo === "mes" ? `${r.gratis} grátis por mês` : `${r.gratis} grátis uma vez`}</span>
                    {r.pendente && <span className="tiny adm-aviso">Compra de {r.pendente.qtd} a confirmar</span>}</span></td>
                  <td className="r num">{Math.min(r.usados, r.gratis)} de {r.gratis}</td>
                  <td className="r num">{r.comprados}</td>
                  <td className="r num">{r.dados}</td>
                  <td className="r num"><b>{r.restantes}</b></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      <div className="adm-acao">
        <select className="input adm-sel" value={recurso} onChange={(e) => setRecurso(e.target.value)} aria-label="Recurso de IA">
          {(data?.recursos ?? []).map((r) => <option key={r.recurso} value={r.recurso}>{r.nome}</option>)}
        </select>
        <label className="adm-num"><input className="input" type="number" min={-100} max={100} value={extra} onChange={(e) => setExtra(Number(e.target.value))} aria-label="Pedidos a dar" /><span>pedidos</span></label>
        <button type="button" className="btn sm" disabled={!extra || !data} onClick={dar}>{extra < 0 ? "Tirar pedidos" : "Dar pedidos"}</button>
      </div>
      <p className="tiny muted">Com um número negativo, a equipe tira pedidos (só os que ainda não foram usados). Gasto total com IA: {usd(custo)}.</p>
    </section>
  );
}

/* ---------------------------------------------------------------- accounts */
function Contas({ eu }: { eu: string }) {
  const [q, setQ] = useState("");
  const busca = useDepois(q.trim());
  const { data, error, reload } = useData<Conta[]>(`/admin/contas?busca=${encodeURIComponent(busca)}`, 0, true);
  const { tirar, dar } = useAdmins(eu);
  return (
    <>
      <div className="toolbar">
        <div className="search"><Search size={15} /><input className="input" type="search" placeholder="Buscar por e-mail ou clínica" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar conta" /></div>
        {data && <span className="small muted">{plural(data.length, "conta", "contas")}{data.length >= 300 ? ", mostrando as primeiras" : ""}</span>}
      </div>
      <p className="tiny muted adm-sigilo">Ser paciente de alguém é um dado de saúde: os e-mails de pacientes aparecem mascarados. Para ajudar um paciente, busque o e-mail completo dele. Essa consulta fica registrada nas ações da equipe.</p>
      <section className="card flush">
        {error && !data ? <ErrorBox msg={error} retry={reload} /> : !data ? <div style={{ padding: 20 }}><Loading /></div> : data.length === 0 ? (
          <Vazio compacto cena="pagina-nao-encontrada" titulo="Nenhuma conta encontrada">Confira o que foi digitado na busca.</Vazio>
        ) : (
          <div className="table-scroll">
            <table className="t adm-tab">
              <thead><tr><th>E-mail</th><th>Clínica</th><th>Papel</th><th>Último acesso</th><th className="r">Erros em 7 dias</th><th>Admin</th></tr></thead>
              <tbody>
                {data.map((c) => (
                  <tr key={`${c.email}|${c.slug}`}>
                    <td className="cheia"><b className="adm-host">{c.email}</b>{c.mascarado && <span className="tiny muted"> (mascarado)</span>}</td>
                    <td data-r="Clínica">{c.slug}</td>
                    <td data-r="Papel">{PAPEL[c.papel] ?? c.papel}</td>
                    <td data-r="Último acesso" className="adm-nw">{c.ultimo_acesso ? dataHora(c.ultimo_acesso) : <span className="muted">Nunca</span>}</td>
                    <td data-r="Erros em 7 dias" className="r num">{c.falhas_7d ? <Chip tone={c.falhas_7d >= 5 ? "bad" : "warn"}>{c.falhas_7d}</Chip> : <span className="muted">0</span>}</td>
                    <td className="cheia adm-acoes">
                      {c.papel !== "psi" ? <span className="tiny muted">Só para psicólogos</span>
                        : c.embutido ? <Chip tone="brand">Admin embutido</Chip>
                        : c.admin ? <span className="row" style={{ gap: 6 }}><Chip tone="brand">Admin</Chip><button type="button" className="btn sm ghost danger" onClick={() => tirar(c.email)}>Tirar admin</button></span>
                        : <button type="button" className="btn sm" onClick={() => dar(c.email)}>Dar admin</button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}

/* ---------------------------------------------------------------- logins */
function Acessos() {
  const [email, setEmail] = useState("");
  const [slug, setSlug] = useState("");
  const [falhas, setFalhas] = useState(false);
  const e = useDepois(email.trim()), s = useDepois(slug.trim());
  const qs = new URLSearchParams({ email: e, slug: s, falhas: falhas ? "1" : "0", limite: "200" });
  const { data, error, reload } = useData<Acesso[]>(`/admin/acessos?${qs}`, 60000, true);
  return (
    <>
      <div className="adm-filtros">
        <Field label="E-mail"><input className="input" type="search" value={email} onChange={(x) => setEmail(x.target.value)} placeholder="nome@exemplo.com.br" /></Field>
        <Field label="Clínica"><input className="input" type="search" value={slug} onChange={(x) => setSlug(x.target.value)} placeholder="endereço da clínica" /></Field>
        <label className="adm-check"><input type="checkbox" className="switch" checked={falhas} onChange={(x) => setFalhas(x.target.checked)} />Só quem não entrou</label>
      </div>
      <p className="tiny muted adm-sigilo">Os acessos de pacientes aparecem com o e-mail mascarado e sem a rede. Para ajudar um paciente, filtre pelo e-mail completo dele: a consulta fica registrada.</p>
      <section className="card flush">
        {error && !data ? <ErrorBox msg={error} retry={reload} /> : !data ? <div style={{ padding: 20 }}><Loading /></div> : data.length === 0 ? (
          <Vazio compacto cena="atencao-em-dia" titulo={falhas ? "Nenhuma tentativa errada" : "Nenhum acesso encontrado"}>{e || s ? "Nada com esses filtros." : "Os logins aparecem aqui assim que alguém entra."}</Vazio>
        ) : (
          <div className="table-scroll">
            <table className="t adm-tab">
              <thead><tr><th>Quando</th><th>E-mail</th><th>Clínica</th><th>Papel</th><th>Resultado</th><th>Rede</th><th>Navegador</th></tr></thead>
              <tbody>
                {data.map((a) => (
                  <tr key={a.id}>
                    <td className="cheia num adm-nw">{dataHora(a.quando)}</td>
                    <td data-r="E-mail" className="cheia"><span className="adm-host">{a.email}</span></td>
                    <td data-r="Clínica">{a.slug || <span className="muted">Nenhuma</span>}</td>
                    <td data-r="Papel">{PAPEL[a.papel] ?? <span className="muted">Não identificado</span>}</td>
                    <td data-r="Resultado"><Chip tone={a.ok ? "ok" : a.motivo === "bloqueado" ? "warn" : "bad"}>{a.ok ? "Entrou" : MOTIVO[a.motivo] ?? "Não entrou"}</Chip></td>
                    <td data-r="Rede" className="num">{a.ip || <span className="muted">{a.mascarado ? "Oculta" : "Não informada"}</span>}</td>
                    <td data-r="Navegador" title={a.agente}>{a.navegador}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}

/* ---------------------------------------------------------------- AI */
type PeriodoIa = "1" | "7" | "30" | "90" | "365" | "datas";
const PERIODOS_IA: [PeriodoIa, string][] = [["1", "Hoje"], ["7", "7 dias"], ["30", "30 dias"], ["90", "90 dias"], ["365", "1 ano"], ["datas", "Escolher datas"]];
const SITUACOES_IA: [string, string][] = [["", "Todas"], ["ok", "Deram certo"], ["erro", "Com erro"]];
/** "claude-haiku-5-5" as people say it: "Haiku 5.5". */
const nomeModelo = (m: string) => {
  const x = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?$/.exec(m);
  return x ? `${x[1][0].toUpperCase()}${x[1].slice(1)} ${x[2]}${x[3] ? `.${x[3]}` : ""}` : m;
};
const pctDe = (v: number, total: number) => (total > 0 ? `${(v / total * 100).toLocaleString("pt-BR", { maximumFractionDigits: v / total < 0.1 ? 1 : 0 })}%` : "");

/** The AI's spending, filtered by everything: the period (a day picked in the chart shows its hours), the clinic, the
 *  feature, the model and whether it worked. The groups' names filter too; the list shows the requests one by one, and
 *  "Baixar planilha" takes the same filter to a spreadsheet. */
function Ia() {
  const [periodo, setPeriodo] = useState<PeriodoIa>("30");
  const [de, setDe] = useState("");
  const [ate, setAte] = useState("");
  const [slug, setSlug] = useState("");
  const [rec, setRec] = useState("");
  const [modelo, setModelo] = useState("");
  const [situacao, setSituacao] = useState("");
  const q = new URLSearchParams();
  if (periodo === "datas" && de) { q.set("de", de); q.set("ate", ate || de); } else q.set("dias", periodo === "datas" ? "30" : periodo);
  for (const [k, v] of [["slug", slug], ["recurso", rec], ["modelo", modelo], ["situacao", situacao]]) if (v) q.set(k, v);
  const qs = q.toString();
  const { data, error, reload } = useData<AdminIa>(`/admin/ia?${qs}`, 60000, true);
  // the next pages of the list, for this filter only
  const [mais, setMais] = useState<{ qs: string; pedidos: IaPedido[]; mais: boolean } | null>(null);
  const [carregando, setCarregando] = useState(false);
  const extra = mais?.qs === qs ? mais : null;
  const lista = data ? [...data.pedidos, ...(extra?.pedidos ?? [])] : [];
  const temMais = extra ? extra.mais : !!data?.mais;
  const verMais = async () => {
    const ult = lista[lista.length - 1];
    if (!ult) return;
    setCarregando(true);
    try {
      const r = await api.get<{ pedidos: IaPedido[]; mais: boolean }>(`/admin/ia?${qs}&antes_id=${ult.id}&limite=100`);
      setMais({ qs, pedidos: [...(extra?.pedidos ?? []), ...r.pedidos], mais: r.mais });
    } finally { setCarregando(false); }
  };
  const verDia = (dia: string) => { setPeriodo("datas"); setDe(dia); setAte(dia); };
  const escolherPeriodo = (p: PeriodoIa) => {
    setPeriodo(p);
    if (p === "datas" && !de && data) { setDe(data.de); setAte(data.ate); }
  };
  const filtrado = !!(slug || rec || modelo || situacao);
  const limpar = () => { setSlug(""); setRec(""); setModelo(""); setSituacao(""); };
  const umDia = data?.dias === 1;
  const quando = data ? (umDia ? `em ${dataBR(data.de)}` : `de ${dataBR(data.de)} a ${dataBR(data.ate)}`) : "";
  const linha = (t: IaTotais) => (
    <>
      <td data-r="Pedidos" className="r num">{num(t.pedidos)}{t.erros ? <span className="tiny muted"> ({t.erros} com erro)</span> : null}</td>
      <td data-r="Entrada" className="r num">{tokens(t.entrada)}</td>
      <td data-r="Saída" className="r num">{tokens(t.saida)}</td>
      <td data-r="Custo" className="r num adm-nw"><span className="col adm-dir" style={{ gap: 1 }}><b>{usd4(t.custo)}</b>
        <span className="tiny muted">{pctDe(t.custo, data?.totais.custo ?? 0)}</span></span></td>
    </>
  );
  const cab = <><th className="r">Pedidos</th><th className="r">Tokens de entrada</th><th className="r">Tokens de saída</th><th className="r">Custo</th></>;
  const filtro = (ativo: boolean, rotulo: string, aplicar: () => void, nomeTitulo: string) => ativo ? <b>{rotulo}</b> : (
    <button type="button" className="linkbtn adm-filtra" onClick={aplicar} title={`Ver só ${nomeTitulo}`}><b>{rotulo}</b></button>
  );
  const pico = data ? data.por_hora.reduce((a, h) => (h.custo > a.custo ? h : a), data.por_hora[0]) : null;
  return (
    <>
      <div className="col" style={{ gap: 12 }}>
        <div className="row wrap" style={{ gap: 10, alignItems: "center" }}>
          <div className="toggle-row" role="group" aria-label="Período">
            {PERIODOS_IA.map(([p, rot]) => (
              <button key={p} type="button" className={`opt ${periodo === p ? "on" : ""}`} aria-pressed={periodo === p} onClick={() => escolherPeriodo(p)}>{rot}</button>
            ))}
          </div>
          <span className="small muted">Custo em dólar, como a Anthropic cobra. Horário de Brasília.</span>
        </div>
        <div className="adm-filtros">
          {periodo === "datas" && <>
            <Field label="De"><input className="input" type="date" value={de} max={ate || undefined} onChange={(e) => setDe(e.target.value)} /></Field>
            <Field label="Até"><input className="input" type="date" value={ate} min={de || undefined} onChange={(e) => setAte(e.target.value)} /></Field>
          </>}
          <Field label="Clínica">
            <select className="input" value={slug} onChange={(e) => setSlug(e.target.value)}>
              <option value="">Todas</option>
              {data?.opcoes.consultorios.map((c) => <option key={c.slug} value={c.slug}>{c.consultorio}</option>)}
            </select>
          </Field>
          <Field label="Recurso">
            <select className="input" value={rec} onChange={(e) => setRec(e.target.value)}>
              <option value="">Todos</option>
              {data?.opcoes.recursos.map((r) => <option key={r.recurso} value={r.recurso}>{r.nome}</option>)}
            </select>
          </Field>
          <Field label="Modelo">
            <select className="input" value={modelo} onChange={(e) => setModelo(e.target.value)}>
              <option value="">Todos</option>
              {data?.opcoes.modelos.map((m) => <option key={m} value={m}>{nomeModelo(m)}</option>)}
            </select>
          </Field>
          <Field label="Situação">
            <select className="input" value={situacao} onChange={(e) => setSituacao(e.target.value)}>
              {SITUACOES_IA.map(([v, rot]) => <option key={v} value={v}>{rot}</option>)}
            </select>
          </Field>
          <div className="row wrap" style={{ gap: 8, alignItems: "center", minHeight: 40 }}>
            {filtrado && <button type="button" className="btn ghost sm" onClick={limpar}>Limpar filtros</button>}
            <a className="btn sm" href={`/api/admin/ia/pedidos.csv?${qs}`} download><Download size={14} aria-hidden />Baixar planilha</a>
          </div>
        </div>
      </div>
      {error && !data ? <ErrorBox msg={error} retry={reload} /> : !data ? <Loading /> : (
        <>
          <div className="kstrip">
            <Kpi lead label="Custo" value={usd4(data.totais.custo)} sub={quando} />
            <Kpi label="Pedidos" value={num(data.totais.pedidos)} sub={data.totais.erros ? plural(data.totais.erros, "com erro", "com erro") : "Nenhum com erro"}
              bad={data.totais.erros > 0 && data.totais.erros >= data.totais.pedidos / 2} />
            <Kpi label="Custo por pedido" value={usd4(data.totais.custo_medio)} sub="em média" />
            <Kpi label={umDia ? "Num mês assim" : "Por dia"} value={usd4(umDia ? data.totais.projecao_mes : data.totais.por_dia_medio)}
              sub={umDia ? "se todo dia fosse igual a este" : `em média; ${usd4(data.totais.projecao_mes)} em 30 dias`} />
          </div>
          <dl className="mini-facts card" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", padding: "14px 18px" }}>
            <div><dt>Tokens de entrada</dt><dd className="num">{tokens(data.totais.entrada)}</dd></div>
            <div><dt>Tokens de saída</dt><dd className="num">{tokens(data.totais.saida)}</dd></div>
            <div><dt>Lidos do cache</dt><dd className="num">{tokens(data.totais.cache_leitura)}</dd></div>
            <div><dt>Gravados no cache</dt><dd className="num">{tokens(data.totais.cache_escrita)}</dd></div>
            {!umDia && <div><dt>Dia de mais gasto</dt><dd className="num">{data.totais.dia_maior
              ? <button type="button" className="linkbtn" onClick={() => verDia(data.totais.dia_maior!)}>{dataBR(data.totais.dia_maior)}</button> : "—"}</dd></div>}
            <div><dt>Hora de mais gasto</dt><dd className="num">{pico && pico.custo > 0 ? `${pico.hora}h às ${pico.hora + 1}h` : "—"}</dd></div>
          </dl>
          {!umDia && (
            <section className="card col" style={{ gap: 12 }}>
              <div className="card-h" style={{ marginBottom: 0 }}><h2 className="h3">Custo por dia</h2><span className="small muted">Toque num dia para ver as horas dele</span></div>
              <CustoPorDia dias={data.por_dia} titulo={`Custo da IA por dia, ${quando}`} onDia={verDia} />
            </section>
          )}
          <section className="card col" style={{ gap: 12 }}>
            <div className="card-h" style={{ marginBottom: 0 }}>
              <h2 className="h3">{umDia ? `Custo por hora em ${dataBR(data.de)}` : "Custo por hora do dia"}</h2>
              <span className="small muted">{umDia
                ? <button type="button" className="linkbtn" onClick={() => setPeriodo("30")}>Voltar aos 30 dias</button>
                : `Somando os ${data.dias} dias: a que horas a IA mais trabalha`}</span>
            </div>
            <Barras itens={data.por_hora.map((h) => ({ ...h, chave: String(h.hora), eixo: `${h.hora}h`, nome: `Das ${h.hora}h às ${h.hora + 1}h` }))}
              titulo={umDia ? `Custo da IA por hora em ${dataBR(data.de)}` : "Custo da IA por hora do dia"} vazio="Nenhum pedido à IA nessas horas." />
          </section>
          <div className="grid g2" style={{ alignItems: "start" }}>
            <section className="card flush">
              <div className="adm-card-h"><h2 className="h3">Por clínica</h2></div>
              {data.por_consultorio.length === 0 ? <p className="small muted adm-pad">Nenhuma clínica usou a IA nesse período.</p> : (
                <div className="table-scroll">
                  <table className="t adm-tab">
                    <thead><tr><th>Clínica</th>{cab}</tr></thead>
                    <tbody>{data.por_consultorio.map((c) => (
                      <tr key={c.slug || "-"}><td className="cheia"><span className="col" style={{ gap: 1 }}>
                        {filtro(!!slug, c.consultorio, () => setSlug(c.slug || "-"), c.consultorio)}{c.slug && <span className="tiny muted">{c.slug}</span>}</span></td>{linha(c)}</tr>
                    ))}</tbody>
                  </table>
                </div>
              )}
            </section>
            <section className="card flush">
              <div className="adm-card-h"><h2 className="h3">Por recurso</h2></div>
              {data.por_recurso.length === 0 ? <p className="small muted adm-pad">Nenhum pedido nesse período.</p> : (
                <div className="table-scroll">
                  <table className="t adm-tab">
                    <thead><tr><th>Recurso</th>{cab}</tr></thead>
                    <tbody>{data.por_recurso.map((c) => <tr key={c.recurso}><td className="cheia">{filtro(!!rec, c.nome, () => setRec(c.recurso), c.nome)}</td>{linha(c)}</tr>)}</tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
          <section className="card flush">
            <div className="adm-card-h"><h2 className="h3">Por modelo</h2></div>
            {data.por_modelo.length === 0 ? <p className="small muted adm-pad">Nenhum pedido nesse período.</p> : (
              <div className="table-scroll">
                <table className="t adm-tab">
                  <thead><tr><th>Modelo</th>{cab}<th className="r">Lidos do cache</th><th className="r">Custo por pedido</th></tr></thead>
                  <tbody>{data.por_modelo.map((c) => (
                    <tr key={c.modelo}><td className="cheia"><span className="col" style={{ gap: 1 }}>{filtro(!!modelo, nomeModelo(c.modelo), () => setModelo(c.modelo), nomeModelo(c.modelo))}
                      <span className="tiny muted">{c.modelo}</span></span></td>{linha(c)}
                      <td data-r="Lidos do cache" className="r num">{tokens(c.cache_leitura ?? 0)}</td>
                      <td data-r="Custo por pedido" className="r num">{usd4(c.pedidos ? c.custo / c.pedidos : 0)}</td></tr>
                  ))}</tbody>
                </table>
              </div>
            )}
          </section>
          <section className="card flush">
            <div className="adm-card-h col" style={{ gap: 4 }}>
              <h2 className="h3">Pedidos, um a um</h2>
              <span className="small muted">{data.totais.pedidos ? `${plural(data.totais.pedidos, "pedido", "pedidos")} ${quando}, do mais novo ao mais antigo` : "Nenhum pedido com esses filtros."}</span>
            </div>
            {lista.length > 0 && (
              <div className="table-scroll">
                <table className="t adm-tab">
                  <thead><tr><th>Quando</th><th>Clínica</th><th>Recurso</th><th>Modelo</th><th className="r">Entrada</th><th className="r">Saída</th>
                    <th className="r">Cache lido / gravado</th><th className="r">Custo</th><th>Situação</th></tr></thead>
                  <tbody>{lista.map((p) => (
                    <tr key={p.id}>
                      <td data-r="Quando" className="num adm-nw">{dataHora(p.quando)}</td>
                      <td data-r="Clínica">{p.consultorio}</td>
                      <td data-r="Recurso">{p.recurso_nome}</td>
                      <td data-r="Modelo" className="adm-nw" title={p.modelo}>{nomeModelo(p.modelo)}</td>
                      <td data-r="Entrada" className="r num">{tokens(p.entrada)}</td>
                      <td data-r="Saída" className="r num">{tokens(p.saida)}</td>
                      <td data-r="Cache lido / gravado" className="r num adm-nw">{tokens(p.cache_leitura)} / {tokens(p.cache_escrita)}</td>
                      <td data-r="Custo" className="r num"><b>{usd4(p.custo)}</b></td>
                      <td data-r="Situação">{p.ok ? <Chip tone="ok">Certo</Chip> : <span className="col" style={{ gap: 2 }}><Chip tone="bad">Erro</Chip>
                        {p.erro && <span className="tiny muted adm-erro-txt">{p.erro}</span>}</span>}</td>
                    </tr>
                  ))}</tbody>
                </table>
              </div>
            )}
            {temMais && <div className="adm-pad"><button type="button" className="btn sm" disabled={carregando} onClick={() => void verMais()}>{carregando ? "Carregando..." : "Ver mais pedidos"}</button></div>}
          </section>
          <VendaDePedidos v={data.vendas} dias={data.dias} />
          <section className="card col" style={{ gap: 8 }}>
            <h2 className="h3">Erros recentes</h2>
            {data.erros.length === 0 ? <p className="small muted">Nenhum erro com esses filtros. Tudo certo com a IA.</p> : (
              <ul className="adm-erros">
                {data.erros.map((x, i) => (
                  <li key={i}>
                    <span className="tiny muted num">{dataHora(x.quando)}</span>
                    <span className="small"><b>{x.consultorio || "Sem clínica"}</b> · {recurso(x.recurso)}</span>
                    <code className="adm-erro">{x.erro || "Sem detalhe"}</code>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </>
  );
}

/** AI requests sold: what one costs Navid, what it sells for, and the purchases confirmed in the period with their margin. */
function VendaDePedidos({ v, dias }: { v: VendasIa; dias: number }) {
  const pct = (x: number) => `${Math.round(x * 100)}%`;
  return (
    <section className="card flush">
      <div className="adm-card-h col" style={{ gap: 4 }}>
        <h2 className="h3">Venda de pedidos de IA</h2>
        <span className="small muted">Preço de cada pedido: o custo médio dos últimos 90 dias (ou um padrão, com menos de 5 pedidos), a {money(v.dolar, true)} por dólar,
          mais {pct(v.margem)} de margem, arredondado para cima. Vendas confirmadas nos últimos {dias} dias.</span>
      </div>
      <dl className="mini-facts adm-pad" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))" }}>
        <div><dt>Pedidos vendidos</dt><dd className="num">{num(v.totais.vendidos)}</dd></div>
        <div><dt>Receita</dt><dd className="num">{money(v.totais.receita, true)}</dd></div>
        <div><dt>Custo da IA vendida</dt><dd className="num">{money(v.totais.custo_vendidos, true)}</dd></div>
        <div><dt>Margem</dt><dd className={`num adm-margem ${v.totais.margem < 0 ? "neg" : ""}`}>{money(v.totais.margem, true)}</dd></div>
      </dl>
      <div className="table-scroll">
        <table className="t adm-tab">
          <thead><tr><th>Recurso</th><th className="r">Custo por pedido</th><th className="r">Preço</th><th className="r">Pedidos no período</th>
            <th className="r">Vendidos</th><th className="r">Receita</th><th className="r">Custo vendido</th><th className="r">Margem</th></tr></thead>
          <tbody>
            {v.recursos.map((r) => (
              <tr key={r.recurso}>
                <td className="cheia"><span className="col" style={{ gap: 1 }}><b>{r.nome}</b>{r.a_confirmar > 0 && <span className="tiny adm-aviso">{plural(r.a_confirmar, "compra a confirmar", "compras a confirmar")}</span>}</span></td>
                <td data-r="Custo por pedido" className="r num adm-nw"><span className="col adm-dir" style={{ gap: 1 }}>{usd4(r.custo_medio)}
                  <span className="tiny muted">{r.padrao ? "padrão" : `média de ${num(r.amostras)}`}</span></span></td>
                <td data-r="Preço" className="r num"><b>{money(r.preco, true)}</b></td>
                <td data-r="Pedidos no período" className="r num adm-nw"><span className="col adm-dir" style={{ gap: 1 }}>{num(r.pedidos)}<span className="tiny muted">{usd(r.custo)}</span></span></td>
                <td data-r="Vendidos" className="r num">{num(r.vendidos)}</td>
                <td data-r="Receita" className="r num">{money(r.receita, true)}</td>
                <td data-r="Custo vendido" className="r num">{money(r.custo_vendidos, true)}</td>
                <td data-r="Margem" className={`r num adm-margem ${r.margem < 0 ? "neg" : ""}`}><b>{money(r.margem, true)}</b></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/* ---------------------------------------------------------------- the plan's payments */
function Pagamentos() {
  const [ver, setVer] = useState<"informado" | "todos">("informado");
  const { data, error, reload } = useData<AdminPagamento[]>(`/admin/pagamentos?status=${ver}`, 60000);
  const { data: ia, error: erroIa, reload: reloadIa } = useData<AdminCompraIA[]>(`/admin/ia/compras?status=${ver}`, 60000);
  // the plan's payments and the AI purchases in one list, by when they were announced
  type Item = { k: string; quando: string; plano?: AdminPagamento; compra?: AdminCompraIA };
  const itens: Item[] = [...(data ?? []).map((p) => ({ k: `p${p.id}`, quando: p.informado_em, plano: p })),
    ...(ia ?? []).map((c) => ({ k: `c${c.id}`, quando: c.informado_em, compra: c }))]
    .sort((a, b) => (ver === "informado" ? a.quando.localeCompare(b.quando) : b.quando.localeCompare(a.quando)));
  const falhou = (error && !data) || (erroIa && !ia);
  return (
    <>
      <div className="row wrap" style={{ gap: 10 }}>
        <div className="toggle-row" aria-label="Quais pagamentos">
          <button type="button" className={`opt ${ver === "informado" ? "on" : ""}`} aria-pressed={ver === "informado"} onClick={() => setVer("informado")}>A confirmar</button>
          <button type="button" className={`opt ${ver === "todos" ? "on" : ""}`} aria-pressed={ver === "todos"} onClick={() => setVer("todos")}>Histórico</button>
        </div>
        <span className="small muted">Confira no extrato do Navid antes de confirmar. Confirmado, o plano ganha um mês por mês pago e os pedidos de IA ficam liberados na hora.</span>
      </div>
      {falhou ? <ErrorBox msg={(error || erroIa)!} retry={() => { reload(); reloadIa(); }} /> : !data || !ia ? <Loading /> : ver === "informado" ? (
        itens.length === 0 ? (
          <section className="card"><Vazio cena="chave-pix" titulo="Nenhum pagamento esperando">Quando um psicólogo avisar que pagou o Plano Básico ou pedidos de IA, o aviso aparece aqui para você conferir e confirmar.</Vazio></section>
        ) : <div className="adm-lista">{itens.map((x) => (x.plano ? <PagamentoCard key={x.k} p={x.plano} /> : <CompraIACard key={x.k} c={x.compra!} />))}</div>
      ) : itens.length === 0 ? (
        <section className="card"><Vazio compacto cena="chave-pix" titulo="Nenhum pagamento ainda" /></section>
      ) : (
        <section className="card flush">
          <div className="table-scroll">
            <table className="t adm-tab">
              <thead><tr><th>Clínica</th><th>Tipo</th><th>Avisou em</th><th className="r">Valor</th><th>Status</th><th>Resolvido em</th><th>Por</th><th>Observação</th></tr></thead>
              <tbody>
                {itens.map(({ k, plano: p, compra: c }) => {
                  const x = (p ?? c)!;
                  return (
                    <tr key={k}>
                      <td className="cheia"><span className="col" style={{ gap: 1 }}><b>{x.consultorio}</b><span className="tiny muted">{x.email || x.slug}</span></span></td>
                      <td data-r="Tipo"><span className="col" style={{ gap: 1 }}>{p ? "Plano Básico" : `Pedidos de IA, ${c!.nome}`}
                        <span className="tiny muted">{p ? plural(p.meses, "mês", "meses") : plural(c!.qtd, "pedido", "pedidos")}</span></span></td>
                      <td data-r="Avisou em" className="adm-nw">{dataHora(x.informado_em)}</td>
                      <td data-r="Valor" className="r num adm-nw">{money(x.valor, true)}</td>
                      <td data-r="Status"><Chip tone={PAGAMENTO[x.status][1]}>{PAGAMENTO[x.status][0]}</Chip></td>
                      <td data-r="Resolvido em" className="adm-nw">{x.resolvido_em ? dataHora(x.resolvido_em) : <span className="muted">Ainda não</span>}</td>
                      <td data-r="Por">{x.por ? <span className="adm-host">{x.por}</span> : <span className="muted">Ninguém</span>}</td>
                      <td data-r="Observação" className="cheia">{x.observacao || <span className="muted">Sem observação</span>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </>
  );
}

/** Confirming or refusing a payment the psychologist announced. Refusing can't be undone and the psychologist reads the
 *  team's note as the reason: it asks for the note, then asks once more. */
function useResolver(url: string, oQue: string, ok: string) {
  const act = useAction();
  const confirmar = useConfirmar();
  const [obs, setObs] = useState("");
  const [falta, setFalta] = useState(false);
  const campo = useRef<HTMLInputElement>(null);
  const resolver = async (sim: boolean) => {
    if (!sim) {
      if (!obs.trim()) { setFalta(true); campo.current?.focus(); return; }
      if (!await confirmar({ titulo: `Recusar ${oQue}?`, confirmar: "Recusar", cancelar: "Manter o pedido", perigo: true,
        texto: <p style={{ margin: 0 }}>O psicólogo vê o motivo: “{obs.trim().replace(/[.!]+$/, "")}”. Não dá para desfazer: se o Pix aparecer depois, ele avisa de novo.</p> })) return;
    }
    await act(() => api.post(url, { confirmar: sim, observacao: obs }), sim ? ok : "Recusado. O psicólogo já vê o motivo.");
  };
  const campoObs = (
    <Field label="Observação da equipe" hint={falta && !obs.trim() ? undefined : "Obrigatória para recusar: o psicólogo vê como motivo."}>
      <input ref={campo} className="input" value={obs} onChange={(e) => { setObs(e.target.value); setFalta(false); }} placeholder="Por exemplo: caiu no extrato em 05/10" maxLength={300}
        aria-invalid={falta && !obs.trim()} />
      {falta && !obs.trim() && <span className="small" role="alert" style={{ color: "var(--bad)" }}>Escreva o motivo da recusa: o psicólogo vê esse recado.</span>}
    </Field>
  );
  const botoes = (confirmarRotulo: string) => (
    <div className="row wrap adm-resolver">
      <button type="button" className="btn primary" onClick={() => resolver(true)}>{confirmarRotulo}</button>
      <span className="grow" />
      <button type="button" className="btn ghost danger" onClick={() => resolver(false)}>Recusar</button>
    </div>
  );
  return { campoObs, botoes };
}

/** A purchase of AI requests waiting for the team: what was bought, what it costs Navid, and confirming it. */
function CompraIACard({ c }: { c: AdminCompraIA }) {
  const { campoObs, botoes } = useResolver(`/admin/ia/compras/${c.id}`, `a compra de ${c.consultorio}`,
    `Compra confirmada. ${plural(c.qtd, "pedido liberado", "pedidos liberados")}.`);
  const custo = c.qtd * c.custo_usd * c.dolar;
  return (
    <article className="card col adm-pag adm-ia-compra">
      <div className="adm-cab">
        <span className="col" style={{ gap: 2 }}><span className="adm-tipo">Pedidos de IA</span><b>{c.consultorio}</b><span className="tiny muted">{c.email}{c.email && " · "}{c.slug}</span></span>
        <span className="adm-valor">{money(c.valor, true)}</span>
      </div>
      <dl className="mini-facts">
        <div><dt>Recurso</dt><dd>{c.nome}</dd></div>
        <div><dt>Quantidade</dt><dd>{plural(c.qtd, "pedido", "pedidos")}</dd></div>
        <div><dt>Avisou em</dt><dd>{dataHora(c.informado_em)}</dd></div>
        <div><dt>Custo estimado da IA</dt><dd>{money(custo, true)} <span className="tiny muted">({usd4(c.custo_usd)} por pedido)</span></dd></div>
        <div><dt>Margem</dt><dd className={`adm-margem ${c.valor < custo ? "neg" : ""}`}>{money(c.valor - custo, true)}</dd></div>
        {c.restantes !== null && <div><dt>Restam agora</dt><dd>{plural(c.restantes, "pedido", "pedidos")}</dd></div>}
      </dl>
      {c.observacao && <p className="callout small"><b>Observação:</b> {c.observacao}</p>}
      {campoObs}
      {botoes("Confirmar compra")}
    </article>
  );
}

function PagamentoCard({ p }: { p: AdminPagamento }) {
  const { campoObs, botoes } = useResolver(`/admin/pagamentos/${p.id}`, `o pagamento de ${p.consultorio}`, "Pagamento confirmado. O plano foi estendido.");
  return (
    <article className="card col adm-pag">
      <div className="adm-cab">
        <span className="col" style={{ gap: 2 }}><span className="adm-tipo">Plano Básico</span><b>{p.consultorio}</b><span className="tiny muted">{p.email}{p.email && " · "}{p.slug}</span></span>
        <span className="adm-valor">{money(p.valor, true)}</span>
      </div>
      <dl className="mini-facts">
        <div><dt>Período</dt><dd>{plural(p.meses, "mês", "meses")} do Plano Básico</dd></div>
        <div><dt>Avisou em</dt><dd>{dataHora(p.informado_em)}</dd></div>
        {p.plano && <div><dt>Plano agora</dt><dd><PlanoInfo p={{ ...p.plano, gratis_ate: "", pago_ate: null, pagamento_informado: null }} /></dd></div>}
      </dl>
      {p.observacao && <p className="callout small"><b>Recado do psicólogo:</b> {p.observacao}</p>}
      {campoObs}
      {botoes("Confirmar pagamento")}
    </article>
  );
}

/* ---------------------------------------------------------------- domain requests */
function Dominios() {
  const { data, error, reload } = useData<PedidoDominioAdmin[]>("/admin/dominios", 60000);
  const [ver, setVer] = useState<"abertos" | "todos">("abertos");
  if (error && !data) return <ErrorBox msg={error} retry={reload} />;
  if (!data) return <Loading />;
  const abertos = data.filter((p) => p.status === "novo" || p.status === "andamento");
  const lista = ver === "abertos" ? abertos : data;
  return (
    <>
      <div className="row wrap" style={{ gap: 10 }}>
        <div className="toggle-row" aria-label="Quais pedidos">
          <button type="button" className={`opt ${ver === "abertos" ? "on" : ""}`} aria-pressed={ver === "abertos"} onClick={() => setVer("abertos")}>Abertos<span className="n">{abertos.length}</span></button>
          <button type="button" className={`opt ${ver === "todos" ? "on" : ""}`} aria-pressed={ver === "todos"} onClick={() => setVer("todos")}>Todos<span className="n">{data.length}</span></button>
        </div>
        <span className="small muted">O recado que você escreve aparece para o psicólogo em {ondeConfig("endereco")}.</span>
      </div>
      {lista.length === 0 ? (
        <section className="card"><Vazio cena="inicio-endereco" titulo={ver === "abertos" ? "Nenhum pedido aberto" : "Nenhum pedido ainda"}>
          Quando um psicólogo pedir um domínio próprio em {ondeConfig("endereco")}, o pedido aparece aqui.
        </Vazio></section>
      ) : <div className="adm-lista">{lista.map((p) => <PedidoCard key={p.id} p={p} />)}</div>}
    </>
  );
}

function PedidoCard({ p }: { p: PedidoDominioAdmin }) {
  const act = useAction();
  const [status, setStatus] = useState<StatusPedido>(p.status);
  const [resposta, setResposta] = useState(p.resposta);
  const [ligar, setLigar] = useState(true);
  useEffect(() => { setStatus(p.status); setResposta(p.resposta); }, [p.status, p.resposta]);
  const noAr = p.ligados.includes(p.dominio);  // linked to the clinic; on the air only once DNS and certificate are ready
  const estados = useEstadoDominios(noAr ? [p.dominio] : []);
  const salvar = () => act(() => api.patch(`/admin/dominios/${p.id}`, { status, resposta, ligar: status === "concluido" && ligar && !noAr }),
    status === "concluido" && ligar && !noAr ? "Pedido concluído e domínio ligado à clínica. Ele entra no ar quando o DNS e o certificado estiverem prontos." : "Pedido atualizado. O psicólogo já vê o recado.");
  const disp: [string, Tom] = p.disponivel === "sim" ? ["Estava livre", "ok"] : p.disponivel === "nao" ? ["Já tinha dono", "bad"] : ["Não verificado", "outline"];
  return (
    <article className="card col adm-pedido">
      <div className="adm-cab">
        <span className="col" style={{ gap: 6, minWidth: 0 }}>
          <span className="adm-dominio">{p.dominio}</span>
          <span className="row wrap" style={{ gap: 6 }}>
            <Chip tone={PEDIDO[p.status][1]}>{PEDIDO[p.status][0]}</Chip>
            <Chip tone={p.tipo === "comprar" ? "brand" : "outline"}>{p.tipo === "comprar" ? "Comprar para o psicólogo" : "Já tem, só apontar"}</Chip>
            {p.tipo === "comprar" && <Chip tone={disp[1]}>{disp[0]}</Chip>}
            {noAr && <ChipDominio estado={estados?.[p.dominio]} />}
          </span>
        </span>
        <span className="tiny muted">Pedido em {dataHora(p.criado_em)}</span>
      </div>
      <dl className="mini-facts">
        <div><dt>Clínica</dt><dd>{p.consultorio}<span className="tiny muted adm-bloco-l">{p.slug}</span></dd></div>
        <div><dt>Psicólogo</dt><dd>{p.psicologo || "Sem nome"}<span className="tiny muted adm-bloco-l">{p.email}</span></dd></div>
        <div><dt>WhatsApp</dt><dd><a href={linkWhatsapp(p.contato)} target="_blank" rel="noreferrer">{p.contato}</a></dd></div>
        {p.alternativas.length > 0 && <div><dt>Outras opções</dt><dd className="row wrap" style={{ gap: 6 }}>{p.alternativas.map((a) => (
          <span key={a.dominio} className="chip outline">{a.dominio}{a.situacao === "livre" ? ", livre" : a.situacao === "ocupado" ? ", tem dono" : ""}</span>
        ))}</dd></div>}
      </dl>
      {p.observacao && <p className="callout small"><b>Observação do psicólogo:</b> {p.observacao}</p>}
      {p.status === "cancelado" ? <p className="small muted">O psicólogo cancelou esse pedido.</p> : (
        <div className="form">
          <div className="two">
            <Field label="Status">
              <select className="input" value={status} onChange={(e) => setStatus(e.target.value as StatusPedido)}>
                <option value="novo">Novo</option><option value="andamento">Em andamento</option><option value="concluido">Concluído</option><option value="recusado">Recusado</option>
              </select>
            </Field>
            {status === "concluido" && !noAr && (
              <label className="adm-check adm-ligar"><input type="checkbox" checked={ligar} onChange={(e) => setLigar(e.target.checked)} />Ligar {p.dominio} à clínica agora</label>
            )}
          </div>
          <Field label="Recado para o psicólogo">
            <textarea className="input" rows={2} maxLength={1000} value={resposta} onChange={(e) => setResposta(e.target.value)}
              placeholder="Por exemplo: registramos no seu CPF. Em até 2 dias o domínio entra no ar." />
          </Field>
          <div><button type="button" className="btn primary" onClick={salvar}>Salvar</button></div>
        </div>
      )}
      <PassosFly host={p.dominio} />
    </article>
  );
}

/* ---------------------------------------------------------------- admins */
function Admins({ eu }: { eu: AdminEu | null }) {
  const { data, error, reload } = useData<{ eu: string; admins: AdminAdmin[] }>("/admin/admins");
  const [email, setEmail] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [conferindo, setConferindo] = useState(false);
  const { tirar, dar: darAdmin } = useAdmins(eu?.email ?? "");
  if (error && !data) return <ErrorBox msg={error} retry={reload} />;
  if (!data) return <Loading />;
  // the account is checked before the question: no one confirms a grant that could not happen
  const dar = async (e: React.FormEvent) => {
    e.preventDefault();
    const alvo = email.trim().toLowerCase();
    if (conferindo || !alvo) return;
    setErro(null);
    setConferindo(true);
    let conta: Conta | undefined;
    try { conta = (await api.get<Conta[]>(`/admin/contas?busca=${encodeURIComponent(alvo)}`)).find((c) => c.papel === "psi" && c.email.toLowerCase() === alvo); }
    catch (x) { setErro((x as Error).message); return; }
    finally { setConferindo(false); }
    if (!conta) { setErro("Só dá para dar admin a uma conta de psicólogo que já existe no Navid. Confira o e-mail."); return; }
    if (conta.admin || conta.embutido) { setErro("Essa conta já é admin."); return; }
    if (await darAdmin(alvo)) setEmail("");
  };
  return (
    <div className="grid g-wide" style={{ alignItems: "start" }}>
      <div className="col" style={{ gap: 14 }}>
      <section className="card col" style={{ gap: 12 }}>
        <h2 className="h3">Quem é admin</h2>
        <ul className="adm-admins">
          {data.admins.map((a) => (
            <li key={a.email}>
              <span className="col" style={{ gap: 2, minWidth: 0 }}>
                <span className="row wrap" style={{ gap: 6 }}>
                  <b className="adm-host">{a.email}</b>
                  {a.email === data.eu && <Chip tone="outline">Você</Chip>}
                  {a.embutido && <Chip tone="brand">Embutido</Chip>}
                </span>
                <span className="tiny muted">
                  {a.embutido ? "Admin do Navid desde sempre. Entra com uma senha própria, sem clínica." : `Dado por ${a.concedido_por || "alguém da equipe"} em ${dataBR(a.criado_em)}. Entra com a senha da clínica.`}
                </span>
              </span>
              {!a.embutido && <button type="button" className="btn sm ghost danger" onClick={() => tirar(a.email)}>Tirar</button>}
            </li>
          ))}
        </ul>
      </section>
      <section className="card col" style={{ gap: 12 }}><h2 className="h3">Ações da equipe</h2><AcoesDaEquipe /></section>
      </div>
      <div className="col" style={{ gap: 14 }}>
        <section className="card col" style={{ gap: 12 }}>
          <h2 className="h3">Dar admin</h2>
          <p className="small muted">Para uma conta de psicólogo que já existe. A pessoa vê o Admin no menu dela, com a senha da própria clínica.</p>
          <form className="adm-acao" onSubmit={dar}>
            <input className={`input adm-grow ${erro ? "erro" : ""}`} type="email" value={email} onChange={(e) => { setEmail(e.target.value); setErro(null); }} placeholder="nome@exemplo.com.br"
              aria-label="E-mail da conta" aria-invalid={erro ? true : undefined} aria-describedby={erro ? "adm-dar-erro" : undefined} required />
            <button type="submit" className="btn primary" disabled={conferindo}>{conferindo ? "Conferindo..." : "Dar admin"}</button>
          </form>
          {erro && <p id="adm-dar-erro" className="small" role="alert" style={{ margin: 0, color: "var(--bad)" }}>{erro}</p>}
        </section>
        {eu?.senha_propria && <TrocarSenha />}
      </div>
    </div>
  );
}

function TrocarSenha() {
  const act = useAction();
  const [atual, setAtual] = useState("");
  const [nova, setNova] = useState("");
  const [repete, setRepete] = useState("");
  const [erro, setErro] = useState<ReactNode>(null);
  const enviar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (nova !== repete) { setErro("As duas senhas novas não são iguais."); return; }
    setErro(null);
    if (await act(() => api.post("/admin/senha", { atual, nova }), "Senha trocada. Outros navegadores com a senha antiga saíram.")) { setAtual(""); setNova(""); setRepete(""); }
  };
  return (
    <section className="card col" style={{ gap: 12 }}>
      <h2 className="h3">Trocar minha senha</h2>
      <form className="form" onSubmit={enviar}>
        <Field label="Senha atual"><input className="input" type="password" autoComplete="current-password" value={atual} onChange={(e) => setAtual(e.target.value)} required /></Field>
        <Field label="Senha nova" hint="Pelo menos 12 caracteres."><input className="input" type="password" autoComplete="new-password" minLength={12} value={nova} onChange={(e) => setNova(e.target.value)} required /></Field>
        <Field label="Repita a senha nova"><input className="input" type="password" autoComplete="new-password" value={repete} onChange={(e) => setRepete(e.target.value)} required /></Field>
        {erro && <span className="small" role="alert" style={{ color: "var(--bad)" }}>{erro}</span>}
        <div><button type="submit" className="btn primary">Trocar senha</button></div>
      </form>
    </section>
  );
}
