import { useEffect, useRef, useState, type ReactNode } from "react";
import { Search } from "lucide-react";
import { api } from "../lib/api";
import { money, plural } from "../lib/format";
import { navigate, useLocation } from "../lib/router";
import { Chip, Drawer, ErrorBox, Field, Kpi, Loading, PageHead, ToastHost, Vazio, useAction, useData, useToast } from "../components/ui";
import { Assinatura } from "../components/Desenhos";
import type {
  AdminAcesso, AdminAdmin, AdminCompraIA, AdminConsultorio, AdminConta, AdminEu, AdminIa, AdminIaRecurso, AdminPagamento, AdminResumo, IaDia,
  PedidoDominioAdmin, StatusPedido, VendasIa,
} from "../lib/types";
import "../creditos.css";

type Tom = "ok" | "warn" | "bad" | "brand" | "outline";

/* ---------------------------------------------------------------- formats */
const dataBR = (s?: string | null) => (s ? `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}` : "");
const dataHora = (s?: string | null) => (s ? `${dataBR(s)} às ${s.slice(11, 16)}` : "");
const usd = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const usd4 = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 4 });
const num = (n: number) => n.toLocaleString("pt-BR");
const tokens = (n: number) =>
  n >= 1e6 ? `${(n / 1e6).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} mi` : n >= 1e4 ? `${(n / 1e3).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} mil` : num(n);
const sem = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const PAPEL: Record<string, string> = { psi: "Psicólogo(a)", pac: "Paciente", admin: "Admin" };
const RECURSO: Record<string, string> = { personalizacao: "Personalização", transcricao: "Transcrição", sessao: "Rascunho da evolução", site: "Site", artigo: "Artigos",
  migracao: "Importação de dados", migracao_extra: "Importação de dados (apoio)", contrato: "Importar contrato" };
const recurso = (r: string) => RECURSO[r] ?? r.charAt(0).toUpperCase() + r.slice(1);
const PLANO: Record<string, [string, Tom]> = { gratis: ["Mês grátis", "brand"], ativo: ["Ativo", "ok"], bloqueado: ["Bloqueado", "bad"] };
const PEDIDO: Record<StatusPedido, [string, Tom]> = {
  novo: ["Novo", "brand"], andamento: ["Em andamento", "warn"], concluido: ["Concluído", "ok"], recusado: ["Recusado", "bad"], cancelado: ["Cancelado", "outline"],
};
const PAGAMENTO: Record<AdminPagamento["status"], [string, Tom]> = { informado: ["A confirmar", "warn"], confirmado: ["Confirmado", "ok"], recusado: ["Recusado", "bad"] };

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
const ABAS: [string, string][] = [["geral", "Visão geral"], ["consultorios", "Consultórios"], ["contas", "Contas"], ["acessos", "Acessos"], ["ia", "IA"],
  ["pagamentos", "Pagamentos"], ["dominios", "Domínios"], ["admins", "Admins"]];

/** The admin area: Navid's own team. Opens alone (an admin login of its own) or inside a psychologist's menu. */
export default function Admin({ sozinho, sair }: { sozinho?: boolean; sair?: () => void }) {
  const loc = useLocation();
  const aba = ABAS.some(([k]) => k === loc.params.get("aba")) ? loc.params.get("aba")! : "geral";
  const { data: eu } = useData<AdminEu>("/admin/eu");
  const { data: resumo, error, reload } = useData<AdminResumo>("/admin/resumo", 60000);
  // alone, the admin area answers at /admin whatever address the login started from
  useEffect(() => { if (sozinho && loc.path !== "/admin") navigate(`/admin${loc.search}`, true); }, [sozinho, loc.path, loc.search]);
  useEffect(() => { if (sozinho) document.title = "Admin | Navid"; }, [sozinho]);
  const ir = (k: string) => navigate(`/admin${k === "geral" ? "" : `?aba=${k}`}`, true);
  const contagem: Record<string, number> = { pagamentos: (resumo?.pagamentos_a_confirmar ?? 0) + (resumo?.compras_ia_a_confirmar ?? 0), dominios: resumo?.dominios_novos ?? 0 };

  const conteudo = (
    <>
      <PageHead eyebrow="Equipe do Navid" title="Admin" sub="Consultórios, acessos, uso da IA, planos e pedidos de domínio. Só números: nada do que acontece nas sessões." />
      <div className="toggle-row" role="tablist">
        {ABAS.map(([k, l]) => (
          <button key={k} type="button" role="tab" aria-selected={aba === k} className={`opt ${aba === k ? "on" : ""}`} onClick={() => ir(k)}>
            {l}{contagem[k] ? <span className="n">{contagem[k]}</span> : null}
          </button>
        ))}
      </div>
      {aba === "geral" && (error && !resumo ? <ErrorBox msg={error} retry={reload} /> : resumo ? <Geral r={resumo} ir={ir} /> : <Loading />)}
      {aba === "consultorios" && <Consultorios />}
      {aba === "contas" && <Contas eu={eu?.email ?? ""} />}
      {aba === "acessos" && <Acessos />}
      {aba === "ia" && <Ia />}
      {aba === "pagamentos" && <Pagamentos />}
      {aba === "dominios" && <Dominios />}
      {aba === "admins" && <Admins eu={eu ?? null} />}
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

/** Removing an admin. Removing oneself ends one's own access, so that one asks first. */
function useTirarAdmin(eu: string) {
  const act = useAction();
  const toast = useToast();
  const [pergunta, setPergunta] = useState<string | null>(null);
  const tirar = async (email: string) => {
    setPergunta(null);
    if (email !== eu) { await act(() => api.del(`/admin/admins/${encodeURIComponent(email)}`), `${email} não é mais admin.`); return; }
    // leaving the area first: refreshing its screens now would only meet "not an admin" answers
    try {
      await api.del(`/admin/admins/${encodeURIComponent(email)}`);
      toast("Você não é mais admin.");
      navigate("/", true);
      window.dispatchEvent(new Event("diva:auth"));
    } catch (e) { toast((e as Error).message, true); }
  };
  const pedir = (email: string) => (email === eu ? setPergunta(email) : tirar(email));
  const caixa = pergunta && (
    <div className="confirm" role="alertdialog" aria-label="Tirar o seu próprio admin">
      <b>Tirar o admin de você mesmo?</b>
      <span className="small">Você perde o acesso a esta área na hora. Para voltar, outro admin precisa dar o admin de novo.</span>
      <div className="row wrap">
        <button type="button" className="btn sm danger" onClick={() => tirar(pergunta)}>Tirar mesmo</button>
        <button type="button" className="btn sm ghost" onClick={() => setPergunta(null)}>Cancelar</button>
      </div>
    </div>
  );
  return { pedir, caixa };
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

function CustoPorDia({ dias, titulo }: { dias: IaDia[]; titulo: string }) {
  const [ref, w] = useLargura<HTMLDivElement>();
  const caixa = useRef<HTMLDivElement>(null);
  const [dica, setDica] = useState<{ x: number; y: number; d: IaDia } | null>(null);
  const H = 210, esq = 66, dir = 4, topo = 10, base = 26;
  const { topo: vmax, ticks } = escala(Math.max(0.03, ...dias.map((d) => d.custo)));
  const area = Math.max(0, w - esq - dir), banda = dias.length ? area / dias.length : 0;
  const larg = Math.max(2, Math.min(24, banda - 2));  // a 2px gap between neighbours
  const y = (v: number) => topo + (H - topo - base) * (1 - v / vmax);
  const cada = Math.max(1, Math.ceil(dias.length / Math.max(1, Math.floor(area / 48))));  // a date label every few days, never overlapping
  const vazio = dias.every((d) => !d.pedidos);
  const mostrar = (d: IaDia) => (e: React.PointerEvent | React.FocusEvent) => {
    const box = caixa.current?.getBoundingClientRect();
    if (!box) return;
    const alvo = (e.target as Element).getBoundingClientRect();
    const px = "clientX" in e ? e.clientX : alvo.left + alvo.width / 2;
    setDica({ x: px - box.left, y: y(d.custo) - 6, d });
  };
  return (
    <div className="g-grafico" ref={caixa}>
      <div ref={ref} style={{ width: "100%" }}>
        {w > 0 && (
          <svg width={w} height={H} role="img" aria-label={titulo}>
            {ticks.map((t) => (
              <g key={t}>
                <line x1={esq} x2={w - dir} y1={y(t)} y2={y(t)} className="g-grade" />
                <text x={esq - 8} y={y(t) + 4} textAnchor="end" className="g-eixo">{usd(t)}</text>
              </g>
            ))}
            {dias.map((d, i) => {
              const cx = esq + banda * i + banda / 2;
              const h = y(0) - y(d.custo);
              return (
                <g key={d.dia}>
                  {h > 0.5 && <path d={coluna(cx - larg / 2, y(d.custo), larg, h)} fill="var(--viz-1)" />}
                  <rect x={cx - banda / 2} y={topo} width={banda} height={H - topo - base} fill="transparent" className="g-alvo" tabIndex={0}
                    aria-label={`${dataBR(d.dia)}: ${usd(d.custo)}, ${plural(d.pedidos, "pedido", "pedidos")}`}
                    onPointerMove={mostrar(d)} onPointerLeave={() => setDica(null)} onFocus={mostrar(d)} onBlur={() => setDica(null)} />
                  {(dias.length - 1 - i) % cada === 0 && <text x={cx} y={H - 8} textAnchor="middle" className="g-eixo">{d.dia.slice(8, 10)}/{d.dia.slice(5, 7)}</text>}
                </g>
              );
            })}
            <line x1={esq} x2={w - dir} y1={y(0)} y2={y(0)} className="g-base" />
            {vazio && <text x={esq + area / 2} y={topo + (H - topo - base) / 2} textAnchor="middle" className="g-eixo">Nenhum pedido à IA nesses dias.</text>}
          </svg>
        )}
      </div>
      {dica && (
        <div className="g-dica" role="status" style={{ left: Math.max(0, Math.min(dica.x + 12, (caixa.current?.clientWidth ?? 0) - 190)), top: Math.max(dica.y, 70) }}>
          <span className="t">{dataBR(dica.d.dia)}</span>
          <span className="r"><b>{usd(dica.d.custo)}</b>de custo</span>
          <span className="r"><b>{num(dica.d.pedidos)}</b>{dica.d.pedidos === 1 ? "pedido" : "pedidos"}{dica.d.erros ? `, ${dica.d.erros} com erro` : ""}</span>
          <span className="r"><b>{tokens(dica.d.entrada)}</b>tokens de entrada</span>
          <span className="r"><b>{tokens(dica.d.saida)}</b>tokens de saída</span>
        </div>
      )}
    </div>
  );
}

/* ---------------------------------------------------------------- overview */
function Geral({ r, ir }: { r: AdminResumo; ir: (aba: string) => void }) {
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
      <div className="kstrip">
        <Kpi lead label="Consultórios" value={num(r.consultorios.total)} sub={`${plural(r.consultorios.novos_30, "novo", "novos")} nos últimos 30 dias`} {...vai("consultorios")} />
        <Kpi label="Psicólogos" value={num(r.contas.psi)} sub={`${plural(r.contas.pac, "paciente", "pacientes")} com conta`} {...vai("contas")} />
        <Kpi label="Acessos em 24 h" value={num(a24.certos)} bad={a24.errados > a24.certos && a24.errados > 5}
          sub={a24.errados ? plural(a24.errados, "tentativa errada", "tentativas erradas") : "Nenhuma tentativa errada"} {...vai("acessos")} />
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
              <thead><tr><th>Período</th><th className="r">Entraram</th><th className="r">Não entraram</th></tr></thead>
              <tbody>{r.acessos.map((a) => <tr key={a.dias}><td>{a.periodo}</td><td className="r num">{num(a.certos)}</td><td className="r num">{num(a.errados)}</td></tr>)}</tbody>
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
            <ul className="g-lista adm-g">
              <li><span>No mês grátis</span><b className="num">{r.plano.gratis}</b></li>
              <li><span>Pagando</span><b className="num">{r.plano.ativo - r.plano.isentos}</b></li>
              <li><span>Bloqueados, esperando pagamento</span><b className="num">{r.plano.bloqueado}</b></li>
              <li><span>Isentos</span><b className="num">{r.plano.isentos}</b></li>
            </ul>
          </section>
          <section className="card col" style={{ gap: 8 }}>
            <h2 className="h3">Serviços do servidor</h2>
            <ul className="g-lista adm-g">
              {r.servicos.map((s) => (
                <li key={s.chave}>
                  <span className="col" style={{ gap: 0 }}>{s.nome}
                    {s.extra && s.ligado && !s.extra.ligado && <span className="tiny muted">Sem {s.extra.variavel}</span>}
                    {!s.ligado && <span className="tiny muted">{s.variaveis.join(", ")}</span>}
                    {s.ultima && <span className={`tiny ${s.ultima.ok ? "muted" : ""}`} style={s.ultima.ok ? undefined : { color: "var(--bad)" }}>
                      {s.ultima.ok ? `Última cópia em ${s.ultima.dia.slice(8, 10)}/${s.ultima.dia.slice(5, 7)}, ${Math.max(1, Math.round(s.ultima.tamanho / 1024))} KB` : `A cópia de ${s.ultima.dia.slice(8, 10)}/${s.ultima.dia.slice(5, 7)} falhou: ${s.ultima.erro}`}</span>}
                  </span>
                  <Chip tone={s.ligado ? "ok" : "outline"} dot={s.ligado}>{s.ligado ? "Ligado" : "Desligado"}</Chip>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </div>
    </>
  );
}

/* ---------------------------------------------------------------- consultórios */
function PlanoInfo({ p }: { p: AdminConsultorio["plano"] }) {
  const [l, t] = p.isento ? ["Isento", "ok" as Tom] : PLANO[p.status];
  return (
    <span className="col" style={{ gap: 2, alignItems: "flex-start" }}>
      <Chip tone={t}>{l}</Chip>
      {!p.isento && p.ate && <span className="tiny muted">até {dataBR(p.ate)}</span>}
      {p.pagamento_informado && <span className="tiny adm-aviso">Pagamento a confirmar</span>}
    </span>
  );
}

function Consultorios() {
  const { data, error, reload } = useData<AdminConsultorio[]>("/admin/consultorios", 60000);
  const [q, setQ] = useState("");
  const [aberto, setAberto] = useState<string | null>(null);
  if (error && !data) return <ErrorBox msg={error} retry={reload} />;
  if (!data) return <Loading />;
  const t = sem(q.trim());
  const lista = data.filter((c) => !t || sem(`${c.nome} ${c.slug} ${c.email} ${c.psicologo} ${c.dominios.join(" ")}`).includes(t));
  const sel = data.find((c) => c.slug === aberto);
  return (
    <>
      <div className="toolbar">
        <div className="search adm-busca"><Search size={15} /><input className="input" type="search" placeholder="Buscar por nome, endereço ou e-mail" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar consultório" /></div>
        <span className="small muted">{plural(lista.length, "consultório", "consultórios")}</span>
      </div>
      <section className="card flush">
        {lista.length === 0 ? (
          <Vazio compacto cena="pagina-nao-encontrada" titulo={data.length ? "Nenhum consultório com esse nome" : "Nenhum consultório ainda"}>
            {data.length ? "Confira o que foi digitado na busca." : "Quando um psicólogo criar a conta, o consultório aparece aqui."}
          </Vazio>
        ) : (
          <div className="table-scroll">
            <table className="t adm-tab">
              <thead><tr><th>Consultório</th><th>Plano</th><th className="r">Pacientes ativos</th><th className="r">Sessões em 30 dias</th><th>Último acesso</th><th>Pedidos de IA</th><th>Domínio próprio</th><th><span className="sr-only">Ações</span></th></tr></thead>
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
      {sel && <Gerenciar c={sel} fechar={() => setAberto(null)} />}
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
        <li>Confira com <code>fly certs check {host}</code>. Ligue o domínio ao consultório aqui: quando o certificado sair, os pacientes já entram por ele.</li>
      </ol>
    </details>
  );
}

function Gerenciar({ c, fechar }: { c: AdminConsultorio; fechar: () => void }) {
  const act = useAction();
  const [dias, setDias] = useState(30);
  const [meses, setMeses] = useState(1);
  const [host, setHost] = useState("");
  const plano = (acao: string, msg: string, corpo: object = {}) => act(() => api.post(`/admin/consultorios/${c.slug}/plano`, { acao, ...corpo }), msg);
  const ligar = async () => { if (await act(() => api.post(`/admin/consultorios/${c.slug}/dominios`, { host }), "Domínio ligado ao consultório.")) setHost(""); };
  const limpo = host.trim().toLowerCase().replace(/^[a-z]+:\/\//, "").replace(/^www\./, "").split(/[/?#]/)[0];
  const status = c.plano.isento ? "Isento: nunca é bloqueado." : c.plano.status === "gratis" ? `No mês grátis até ${dataBR(c.plano.ate)}.`
    : c.plano.status === "ativo" ? `Pago até ${dataBR(c.plano.ate)}.` : "Bloqueado: o mês grátis acabou e não há pagamento confirmado.";
  return (
    <Drawer title={c.nome} sub={`${c.email || "Sem e-mail"} · ${c.slug}`} onClose={fechar}>
      <dl className="mini-facts">
        <div><dt>Criado em</dt><dd>{dataBR(c.criado_em)}</dd></div>
        <div><dt>Último acesso</dt><dd>{c.ultimo_acesso ? dataHora(c.ultimo_acesso) : "Nunca"}</dd></div>
        <div><dt>Pacientes ativos</dt><dd className="num">{c.pacientes}</dd></div>
        <div><dt>Sessões em 30 dias</dt><dd className="num">{c.sessoes_30}</dd></div>
      </dl>

      <section className="adm-bloco">
        <div className="row wrap" style={{ gap: 8 }}><h3 className="h3">Plano</h3>
          <Chip tone={c.plano.isento ? "ok" : PLANO[c.plano.status][1]}>{c.plano.isento ? "Isento" : PLANO[c.plano.status][0]}</Chip></div>
        <p className="small muted">{status}</p>
        <div className="adm-acao">
          <label className="adm-num"><input className="input" type="number" min={1} max={365} value={dias} onChange={(e) => setDias(Number(e.target.value))} aria-label="Dias de grátis a mais" /><span>dias</span></label>
          <button type="button" className="btn sm" onClick={() => plano("estender_gratis", `Mais ${plural(dias, "dia", "dias")} de grátis.`, { dias })}>Estender o grátis</button>
        </div>
        <div className="adm-acao">
          <select className="input adm-sel" value={meses} onChange={(e) => setMeses(Number(e.target.value))} aria-label="Meses pagos">
            {[1, 2, 3, 6, 12].map((m) => <option key={m} value={m}>{plural(m, "mês", "meses")}</option>)}
          </select>
          <button type="button" className="btn sm" onClick={() => plano("marcar_pago", "Pagamento registrado. O plano foi estendido.", { meses })}>Marcar como pago</button>
        </div>
        <div className="adm-acao">
          {c.plano.isento
            ? <button type="button" className="btn sm" onClick={() => plano("tirar_isencao", "Isenção tirada.")}>Tirar a isenção</button>
            : <button type="button" className="btn sm" onClick={() => plano("isentar", "Consultório isento do plano.")}>Isentar do plano</button>}
          <span className="tiny muted">Para a equipe e contas de teste.</span>
        </div>
      </section>

      <PedidosDoConsultorio slug={c.slug} custo={c.ia.custo} />

      <section className="adm-bloco">
        <h3 className="h3">Domínio próprio</h3>
        {c.dominios.length ? (
          <ul className="g-lista">
            {c.dominios.map((h) => (
              <li key={h}>
                <span className="row" style={{ gap: 8, minWidth: 0 }}><Chip tone="ok" dot>No ar</Chip><a className="adm-host" href={`https://${h}`} target="_blank" rel="noreferrer">{h}</a></span>
                <button type="button" className="btn sm ghost danger" onClick={() => act(() => api.del(`/admin/consultorios/${c.slug}/dominios/${encodeURIComponent(h)}`), "Domínio desligado.")}>Desligar</button>
              </li>
            ))}
          </ul>
        ) : <p className="small muted">Os pacientes entram pelo endereço do Navid.</p>}
        <div className="adm-acao">
          <input className="input adm-grow" value={host} onChange={(e) => setHost(e.target.value)} placeholder="consultoriohelena.com.br" aria-label="Domínio para ligar" spellCheck={false} autoCapitalize="none" />
          <button type="button" className="btn sm" disabled={!limpo} onClick={ligar}>Ligar ao consultório</button>
        </div>
        <PassosFly host={limpo || c.dominios[0] || "consultoriohelena.com.br"} />
      </section>
    </Drawer>
  );
}

/** One consultório's AI requests, feature by feature, and the requests the team gives (or takes back). */
function PedidosDoConsultorio({ slug, custo }: { slug: string; custo: number }) {
  const act = useAction();
  const { data, error, reload } = useData<{ recursos: AdminIaRecurso[] }>(`/admin/consultorios/${slug}/ia`);
  const [recurso, setRecurso] = useState("personalizacao");
  const [extra, setExtra] = useState(5);
  const toast = useToast();
  const dar = async () => {
    // taking back gives back only what is left: the toast says what really changed
    const r = await act(() => api.post<{ mudou: number }>(`/admin/consultorios/${slug}/ia`, { recurso, extra }));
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
        <button type="button" className="btn sm" disabled={!extra || !data} onClick={dar}>Dar pedidos</button>
      </div>
      <p className="tiny muted">Com um número negativo, a equipe tira pedidos (só os que ainda não foram usados). Gasto total com IA: {usd(custo)}.</p>
    </section>
  );
}

/* ---------------------------------------------------------------- accounts */
function Contas({ eu }: { eu: string }) {
  const [q, setQ] = useState("");
  const busca = useDepois(q.trim());
  const { data, error, reload } = useData<AdminConta[]>(`/admin/contas?busca=${encodeURIComponent(busca)}`, 0, true);
  const act = useAction();
  const { pedir, caixa } = useTirarAdmin(eu);
  return (
    <>
      <div className="toolbar">
        <div className="search"><Search size={15} /><input className="input" type="search" placeholder="Buscar por e-mail ou consultório" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar conta" /></div>
        {data && <span className="small muted">{plural(data.length, "conta", "contas")}{data.length >= 300 ? ", mostrando as primeiras" : ""}</span>}
      </div>
      {caixa}
      <section className="card flush">
        {error && !data ? <ErrorBox msg={error} retry={reload} /> : !data ? <div style={{ padding: 20 }}><Loading /></div> : data.length === 0 ? (
          <Vazio compacto cena="pagina-nao-encontrada" titulo="Nenhuma conta encontrada">Confira o que foi digitado na busca.</Vazio>
        ) : (
          <div className="table-scroll">
            <table className="t adm-tab">
              <thead><tr><th>E-mail</th><th>Consultório</th><th>Papel</th><th>Último acesso</th><th className="r">Erros em 7 dias</th><th>Admin</th></tr></thead>
              <tbody>
                {data.map((c) => (
                  <tr key={`${c.email}|${c.slug}`}>
                    <td className="cheia"><b className="adm-host">{c.email}</b></td>
                    <td data-r="Consultório">{c.slug}</td>
                    <td data-r="Papel">{PAPEL[c.papel] ?? c.papel}</td>
                    <td data-r="Último acesso" className="adm-nw">{c.ultimo_acesso ? dataHora(c.ultimo_acesso) : <span className="muted">Nunca</span>}</td>
                    <td data-r="Erros em 7 dias" className="r num">{c.falhas_7d ? <Chip tone={c.falhas_7d >= 5 ? "bad" : "warn"}>{c.falhas_7d}</Chip> : <span className="muted">0</span>}</td>
                    <td className="cheia adm-acoes">
                      {c.papel !== "psi" ? <span className="tiny muted">Só para psicólogos</span>
                        : c.embutido ? <Chip tone="brand">Admin embutido</Chip>
                        : c.admin ? <span className="row" style={{ gap: 6 }}><Chip tone="brand">Admin</Chip><button type="button" className="btn sm ghost danger" onClick={() => pedir(c.email)}>Tirar admin</button></span>
                        : <button type="button" className="btn sm" onClick={() => act(() => api.post("/admin/admins", { email: c.email }), `${c.email} agora é admin.`)}>Dar admin</button>}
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
  const { data, error, reload } = useData<AdminAcesso[]>(`/admin/acessos?${qs}`, 60000, true);
  return (
    <>
      <div className="adm-filtros">
        <Field label="E-mail"><input className="input" type="search" value={email} onChange={(x) => setEmail(x.target.value)} placeholder="nome@exemplo.com.br" /></Field>
        <Field label="Consultório"><input className="input" type="search" value={slug} onChange={(x) => setSlug(x.target.value)} placeholder="endereço do consultório" /></Field>
        <label className="adm-check"><input type="checkbox" className="switch" checked={falhas} onChange={(x) => setFalhas(x.target.checked)} />Só quem não entrou</label>
      </div>
      <section className="card flush">
        {error && !data ? <ErrorBox msg={error} retry={reload} /> : !data ? <div style={{ padding: 20 }}><Loading /></div> : data.length === 0 ? (
          <Vazio compacto cena="atencao-em-dia" titulo={falhas ? "Nenhuma tentativa errada" : "Nenhum acesso encontrado"}>{e || s ? "Nada com esses filtros." : "Os logins aparecem aqui assim que alguém entra."}</Vazio>
        ) : (
          <div className="table-scroll">
            <table className="t adm-tab">
              <thead><tr><th>Quando</th><th>E-mail</th><th>Consultório</th><th>Papel</th><th>Resultado</th><th>Rede</th><th>Navegador</th></tr></thead>
              <tbody>
                {data.map((a) => (
                  <tr key={a.id}>
                    <td className="cheia num adm-nw">{dataHora(a.quando)}</td>
                    <td data-r="E-mail" className="cheia"><span className="adm-host">{a.email}</span></td>
                    <td data-r="Consultório">{a.slug || <span className="muted">Nenhum</span>}</td>
                    <td data-r="Papel">{PAPEL[a.papel] ?? <span className="muted">Não identificado</span>}</td>
                    <td data-r="Resultado"><Chip tone={a.ok ? "ok" : "bad"}>{a.ok ? "Entrou" : "Não entrou"}</Chip></td>
                    <td data-r="Rede" className="num">{a.ip || <span className="muted">Não informada</span>}</td>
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
function Ia() {
  const [dias, setDias] = useState(30);
  const { data, error, reload } = useData<AdminIa>(`/admin/ia?dias=${dias}`, 60000, true);
  const linha = (t: { pedidos: number; erros: number; entrada: number; saida: number; custo: number }) => (
    <>
      <td data-r="Pedidos" className="r num">{num(t.pedidos)}{t.erros ? <span className="tiny muted"> ({t.erros} com erro)</span> : null}</td>
      <td data-r="Entrada" className="r num">{tokens(t.entrada)}</td>
      <td data-r="Saída" className="r num">{tokens(t.saida)}</td>
      <td data-r="Custo" className="r num"><b>{usd(t.custo)}</b></td>
    </>
  );
  const cab = <><th className="r">Pedidos</th><th className="r">Tokens de entrada</th><th className="r">Tokens de saída</th><th className="r">Custo</th></>;
  return (
    <>
      <div className="row wrap" style={{ gap: 10 }}>
        <div className="toggle-row" aria-label="Período">
          {[7, 30, 90].map((d) => <button key={d} type="button" className={`opt ${dias === d ? "on" : ""}`} aria-pressed={dias === d} onClick={() => setDias(d)}>{d} dias</button>)}
        </div>
        <span className="small muted">Custo em dólar, como a Anthropic cobra.</span>
      </div>
      {error && !data ? <ErrorBox msg={error} retry={reload} /> : !data ? <Loading /> : (
        <>
          <div className="kstrip">
            <Kpi lead label="Custo" value={usd(data.totais.custo)} sub={`nos últimos ${data.dias} dias`} />
            <Kpi label="Pedidos" value={num(data.totais.pedidos)} sub={data.totais.erros ? plural(data.totais.erros, "com erro", "com erro") : "Nenhum com erro"} bad={data.totais.erros > 0 && data.totais.erros >= data.totais.pedidos / 2} />
            <Kpi label="Tokens de entrada" value={tokens(data.totais.entrada)} />
            <Kpi label="Tokens de saída" value={tokens(data.totais.saida)} />
          </div>
          <section className="card col" style={{ gap: 12 }}>
            <div className="card-h" style={{ marginBottom: 0 }}><h2 className="h3">Custo por dia</h2><span className="small muted">Passe o mouse num dia para ver os pedidos e os tokens</span></div>
            <CustoPorDia dias={data.por_dia} titulo={`Custo da IA por dia nos últimos ${data.dias} dias`} />
          </section>
          <div className="grid g2" style={{ alignItems: "start" }}>
            <section className="card flush">
              <div className="adm-card-h"><h2 className="h3">Por consultório</h2></div>
              {data.por_consultorio.length === 0 ? <p className="small muted adm-pad">Nenhum consultório usou a IA nesse período.</p> : (
                <div className="table-scroll">
                  <table className="t adm-tab">
                    <thead><tr><th>Consultório</th>{cab}</tr></thead>
                    <tbody>{data.por_consultorio.map((c) => <tr key={c.slug || "-"}><td className="cheia"><span className="col" style={{ gap: 1 }}><b>{c.consultorio}</b>{c.slug && <span className="tiny muted">{c.slug}</span>}</span></td>{linha(c)}</tr>)}</tbody>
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
                    <tbody>{data.por_recurso.map((c) => <tr key={c.recurso}><td className="cheia"><b>{recurso(c.recurso)}</b></td>{linha(c)}</tr>)}</tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
          <VendaDePedidos v={data.vendas} dias={data.dias} />
          <section className="card col" style={{ gap: 8 }}>
            <h2 className="h3">Erros recentes</h2>
            {data.erros.length === 0 ? <p className="small muted">Nenhum erro. Tudo certo com a IA.</p> : (
              <ul className="adm-erros">
                {data.erros.map((x, i) => (
                  <li key={i}>
                    <span className="tiny muted num">{dataHora(x.quando)}</span>
                    <span className="small"><b>{x.consultorio || "Sem consultório"}</b> · {recurso(x.recurso)}</span>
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
              <thead><tr><th>Consultório</th><th>Tipo</th><th>Avisou em</th><th className="r">Valor</th><th>Status</th><th>Resolvido em</th><th>Por</th><th>Observação</th></tr></thead>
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

/** A purchase of AI requests waiting for the team: what was bought, what it costs Navid, and confirming it. */
function CompraIACard({ c }: { c: AdminCompraIA }) {
  const act = useAction();
  const [obs, setObs] = useState("");
  const resolver = (confirmar: boolean) => act(() => api.post(`/admin/ia/compras/${c.id}`, { confirmar, observacao: obs }),
    confirmar ? `Compra confirmada. ${plural(c.qtd, "pedido liberado", "pedidos liberados")}.` : "Compra recusada.");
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
      <Field label="Observação da equipe (opcional)"><input className="input" value={obs} onChange={(e) => setObs(e.target.value)} placeholder="Por exemplo: caiu no extrato em 05/10" maxLength={300} /></Field>
      <div className="row wrap">
        <button type="button" className="btn primary" onClick={() => resolver(true)}>Confirmar compra</button>
        <button type="button" className="btn danger" onClick={() => resolver(false)}>Recusar</button>
      </div>
    </article>
  );
}

function PagamentoCard({ p }: { p: AdminPagamento }) {
  const act = useAction();
  const [obs, setObs] = useState("");
  const resolver = (confirmar: boolean) => act(() => api.post(`/admin/pagamentos/${p.id}`, { confirmar, observacao: obs }),
    confirmar ? "Pagamento confirmado. O plano foi estendido." : "Pagamento recusado.");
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
      <Field label="Observação da equipe (opcional)"><input className="input" value={obs} onChange={(e) => setObs(e.target.value)} placeholder="Por exemplo: caiu no extrato em 05/10" maxLength={300} /></Field>
      <div className="row wrap">
        <button type="button" className="btn primary" onClick={() => resolver(true)}>Confirmar pagamento</button>
        <button type="button" className="btn danger" onClick={() => resolver(false)}>Recusar</button>
      </div>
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
        <span className="small muted">O recado que você escreve aparece para o psicólogo em Configurações, Endereço.</span>
      </div>
      {lista.length === 0 ? (
        <section className="card"><Vazio cena="inicio-endereco" titulo={ver === "abertos" ? "Nenhum pedido aberto" : "Nenhum pedido ainda"}>
          Quando um psicólogo pedir um domínio próprio em Configurações, Endereço, o pedido aparece aqui.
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
  const noAr = p.ligados.includes(p.dominio);
  const salvar = () => act(() => api.patch(`/admin/dominios/${p.id}`, { status, resposta, ligar: status === "concluido" && ligar && !noAr }),
    status === "concluido" && ligar && !noAr ? "Pedido concluído e domínio ligado ao consultório." : "Pedido atualizado. O psicólogo já vê o recado.");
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
            {noAr && <Chip tone="ok" dot>No ar</Chip>}
          </span>
        </span>
        <span className="tiny muted">Pedido em {dataHora(p.criado_em)}</span>
      </div>
      <dl className="mini-facts">
        <div><dt>Consultório</dt><dd>{p.consultorio}<span className="tiny muted adm-bloco-l">{p.slug}</span></dd></div>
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
              <label className="adm-check adm-ligar"><input type="checkbox" checked={ligar} onChange={(e) => setLigar(e.target.checked)} />Ligar {p.dominio} ao consultório agora</label>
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
  const act = useAction();
  const [email, setEmail] = useState("");
  const { pedir, caixa } = useTirarAdmin(eu?.email ?? "");
  if (error && !data) return <ErrorBox msg={error} retry={reload} />;
  if (!data) return <Loading />;
  const dar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (await act(() => api.post("/admin/admins", { email }), `${email.trim()} agora é admin.`)) setEmail("");
  };
  return (
    <div className="grid g-wide" style={{ alignItems: "start" }}>
      <section className="card col" style={{ gap: 12 }}>
        <h2 className="h3">Quem é admin</h2>
        {caixa}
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
                  {a.embutido ? "Admin do Navid desde sempre. Entra com uma senha própria, sem consultório." : `Dado por ${a.concedido_por || "alguém da equipe"} em ${dataBR(a.criado_em)}. Entra com a senha do consultório.`}
                </span>
              </span>
              {!a.embutido && <button type="button" className="btn sm ghost danger" onClick={() => pedir(a.email)}>Tirar</button>}
            </li>
          ))}
        </ul>
      </section>
      <div className="col" style={{ gap: 14 }}>
        <section className="card col" style={{ gap: 12 }}>
          <h2 className="h3">Dar admin</h2>
          <p className="small muted">Para uma conta de psicólogo que já existe. A pessoa vê o Admin no menu dela, com a senha do próprio consultório.</p>
          <form className="adm-acao" onSubmit={dar}>
            <input className="input adm-grow" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="nome@exemplo.com.br" aria-label="E-mail da conta" required />
            <button type="submit" className="btn primary">Dar admin</button>
          </form>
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
