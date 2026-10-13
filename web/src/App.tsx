import { createContext, lazy, Suspense, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import {
  BookOpen, CalendarDays, ClipboardCheck, CreditCard, Home as HomeIcon, ListChecks, Menu, Moon, PanelLeftClose, PanelLeftOpen,
  Settings as SettingsIcon, Sun, Users, Wallet, Workflow, MoreHorizontal, LogOut, NotebookPen, Megaphone, ShieldCheck, FileText, BarChart3,
} from "lucide-react";
import { navigate, onLink, useLocation } from "./lib/router";
import { useData, Loading, Seal, ToastHost } from "./components/ui";
import { dateLong, first, plural } from "./lib/format";
import { api } from "./lib/api";
import type { AuthState, Espaco, Overview, PatientRow, Pub, User } from "./lib/types";
import { ConsultorioPage, Invite, Login, Setup } from "./pages/Auth";
import { aplicarMarca, aplicarTemaPaciente, type Marca } from "./lib/marca";
import { FeitoCom, Lockup } from "./components/Marca";
const Landing = lazy(() => import("./pages/Landing"));
const Divulgacao = lazy(() => import("./pages/Divulgacao"));
import Home from "./pages/Home";
import Agenda from "./pages/Agenda";
import Patients from "./pages/Patients";
import PatientPage from "./pages/Patient";
import Room from "./pages/Room";
import Tasks from "./pages/Tasks";
import Finance from "./pages/Finance";
import Automations from "./pages/Automations";
import Settings from "./pages/Settings";
const Wiki = lazy(() => import("./pages/Wiki"));
const Gestao = lazy(() => import("./pages/Gestao"));
import { PortalDocumentos, PortalPlano } from "./pages/Jornada";  // shared with the patient page, so already in the main bundle
// the patient's space (with the QR code library) loads only when someone opens it
const PortalHome = lazy(() => import("./pages/Portal").then((m) => ({ default: m.PortalHome })));
const PortalTasks = lazy(() => import("./pages/Portal").then((m) => ({ default: m.PortalTasks })));
const PortalScales = lazy(() => import("./pages/Portal").then((m) => ({ default: m.PortalScales })));
const PortalPay = lazy(() => import("./pages/Portal").then((m) => ({ default: m.PortalPay })));
const PortalRegistros = lazy(() => import("./pages/Portal").then((m) => ({ default: m.PortalRegistros })));
const Sessao = lazy(() => import("./pages/Sessao"));
const Documento = lazy(() => import("./pages/Documento"));
const PostsCelular = lazy(() => import("./pages/PostsCelular"));

interface Ctx { ov: Overview | null; pub: Pub | null; user: User | null; reloadOv: () => void; patientId: number | null; setPatientId: (id: number) => void; marca: Marca | null }
const AppCtx = createContext<Ctx>({ ov: null, pub: null, user: null, reloadOv: () => {}, patientId: null, setPatientId: () => {}, marca: null });
export const useApp = () => useContext(AppCtx);

const store = {
  get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k: string, v: string | null) => { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* private mode */ } },
};

function useTheme() {
  const [theme, setTheme] = useState<string | null>(() => store.get("diva:tema"));
  useEffect(() => {
    if (theme) document.documentElement.dataset.theme = theme;
    else delete document.documentElement.dataset.theme;
  }, [theme]);
  const dark = theme ? theme === "dark" : window.matchMedia("(prefers-color-scheme: dark)").matches;
  return { dark, toggle: () => { const t = dark ? "light" : "dark"; store.set("diva:tema", t); setTheme(t); } };
}

/** Who is here decides the screen: the invite page, the first account, the login, or the consultório. */
export default function App() {
  const loc = useLocation();
  const [st, setSt] = useState<AuthState | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(() => {
    api.get<AuthState>("/auth/estado").then((d) => { setSt(d); setErr(null); }, (e: Error) => setErr(e.message));
  }, []);
  useEffect(() => {
    load();
    window.addEventListener("diva:auth", load);
    return () => window.removeEventListener("diva:auth", load);
  }, [load]);
  const invite = loc.path.match(/^\/c\/([a-z0-9-]+)\/convite\/([A-Za-z0-9_-]+)/);
  const posts = loc.path.match(/^\/p\/([A-Za-z0-9_-]+)\/?$/);
  const pagina = loc.path.match(/^\/c\/([a-z0-9-]+)\/?$/);
  const publica = loc.path === "/criar" || loc.path === "/entrar" || loc.path === "/sobre";
  // a logged-in person who lands on a public address goes to their consultório
  useEffect(() => { if (st?.user && publica) navigate(st.user.papel === "pac" ? "/paciente" : "/", true); }, [st, publica]);
  if (err && !st) return <div className="auth-wrap"><div className="card empty" role="alert"><b>Não deu para abrir o Navid.</b><span>{err}</span><button type="button" className="btn sm" onClick={load}>Tentar de novo</button></div></div>;
  // the posts sent to the phone open without a login (a random link that lasts half an hour)
  if (posts) return <Suspense fallback={null}><PostsCelular token={posts[1]} /></Suspense>;
  if (!st) return null;
  if (invite) return <Invite slug={invite[1]} token={invite[2]} onDone={load} />;
  // the consultório's page opens for everyone: the psychologist previews it logged in
  if (pagina) return <ConsultorioPage slug={pagina[1]} onDone={load} logado={st.user} />;
  // gustavodaniel.navid.com.br (or gustavodaniel.localhost): the consultório's own address opens its page
  if (!st.user && st.host_slug && loc.path === "/") return <ConsultorioPage slug={st.host_slug} onDone={load} logado={null} />;
  if (!st.user) {
    if (loc.path === "/criar") return <Setup onDone={load} codigo={st.codigo} />;
    if (loc.path === "/entrar") return <Login onDone={load} />;
    return <Suspense fallback={null}><Landing /></Suspense>;
  }
  // a patient goes back to the consultório's own door; the psychologist to Navid's page
  const sairPara = st.user.papel === "pac" ? `/c/${st.user.slug}` : "/";
  const logout = () => { api.post("/auth/sair").catch(() => {}).finally(() => { setSt((x) => x && { ...x, user: null }); navigate(sairPara, true); load(); }); };
  return <Shell key={st.user.id} user={st.user} logout={logout} inicial={st.marca} />;
}

function Shell({ user, logout, inicial }: { user: User; logout: () => void; inicial: Marca | null }) {
  const loc = useLocation();
  const isPac = user.papel === "pac";
  const { data: ov, reload: reloadOv } = useData<Overview>(isPac ? null : "/overview", 30000);
  const { data: patients } = useData<PatientRow[]>(isPac ? null : "/patients");
  const { data: mine } = useData<Pub>(isPac ? "/me" : null, 30000);
  const pub: Pub | null = isPac ? mine : ov ? { agora: ov.agora, perfil: ov.perfil } : null;
  // the consultório's own name, photo and colours, kept fresh as the psychologist edits them
  const marca: Marca | null = isPac ? mine?.marca ?? inicial : ov ? { ...(inicial ?? {} as Marca), ...ov.perfil,
    nome_consultorio: ov.perfil.nome_consultorio?.trim() || ov.perfil.nome || "Consultório", abordagens: inicial?.abordagens ?? [] } : inicial;
  const estiloKey = JSON.stringify(marca?.estilo ?? null);
  useEffect(() => { aplicarMarca(marca); }, [marca?.cor, marca?.cor_escura, estiloKey]);  // eslint-disable-line react-hooks/exhaustive-deps
  // the patient sees the theme their psychologist chose, unless they picked one themselves
  useEffect(() => { if (isPac) aplicarTemaPaciente(marca?.estilo); }, [isPac, estiloKey]);  // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => aplicarMarca(null), []);
  const [patientId, setPid] = useState<number | null>(() => Number(store.get("diva:paciente")) || null);
  const [open, setOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(() => store.get("diva:menu") === "recolhido");
  const theme = useTheme();
  const portal = isPac || loc.path === "/paciente" || loc.path.startsWith("/paciente/");
  useEffect(() => { if (isPac && !loc.path.startsWith("/paciente")) navigate("/paciente", true); }, [isPac, loc.path]);

  const active = patients?.filter((p) => p.status === "ativo") ?? [];
  const pid = isPac ? user.patient_id : patientId && active.some((p) => p.id === patientId) ? patientId : active.find((p) => p.nome === "Marina Lopes")?.id ?? active[0]?.id ?? null;
  const setPatientId = (id: number) => { setPid(id); store.set("diva:paciente", String(id)); };
  const me = isPac ? { nome: user.nome } : active.find((p) => p.id === pid);
  // the patient's menu follows their approach: no questionnaires in psicanálise, a dream diary in junguiana...
  const { data: esp } = useData<Espaco>(portal && pid ? `/patients/${pid}/espaco` : null);
  const comTarefas = !esp || esp.recursos.tarefas || esp.tem_tarefas;
  const comQuest = !esp || esp.recursos.questionarios || esp.questionarios > 0;

  useEffect(() => { setOpen(false); }, [loc.path, loc.search]);
  useEffect(() => {
    const titles: [string, string][] = [["/agenda", "Agenda"], ["/pacientes", "Pacientes"], ["/sala", "Sala de atendimento"], ["/tarefas", "Tarefas e questionários"],
      ["/financeiro", "Financeiro"], ["/gestao", "Gestão"], ["/automacoes", "Automações"], ["/configuracoes", "Configurações"], ["/abordagens", "Wiki das abordagens"], ["/divulgacao", "Divulgação"], ["/documento", "Documento"],
      ["/paciente/registros", "Registros"], ["/paciente/sessao", "Sessão"], ["/paciente/plano", "Plano de segurança"], ["/paciente/documentos", "Documentos"], ["/paciente", "Acesso do paciente"]];
    const t = titles.find(([p]) => loc.path.startsWith(p))?.[1] ?? "Visão geral";
    document.title = `${t} | ${marca?.nome_consultorio ?? "Navid"}`;
  }, [loc.path, marca?.nome_consultorio]);

  const setRole = (r: "psi" | "pac") => navigate(r === "pac" ? "/paciente" : "/");

  let page: ReactNode;
  const seg = loc.path.split("/").filter(Boolean);
  if (portal) {
    if (!pid) page = <div className="card empty"><b>Nenhum paciente ativo.</b><span>Cadastre um paciente para ver o acesso dele.</span></div>;
    // keyed by patient: switching "Ver como" to another patient starts their screens clean
    else if (seg[1] === "tarefas") page = <PortalTasks key={pid} pid={pid} />;
    else if (seg[1] === "questionarios") page = <PortalScales key={pid} pid={pid} />;
    else if (seg[1] === "pagamentos") page = <PortalPay key={pid} pid={pid} />;
    else if (seg[1] === "registros") page = <PortalRegistros key={`${pid}${loc.search}`} pid={pid} />;
    else if (seg[1] === "sessao" && seg[2]) page = <Sessao key={`${pid}-${seg[2]}`} pid={pid} aid={Number(seg[2])} />;
    else if (seg[1] === "plano") page = <PortalPlano key={pid} pid={pid} />;
    else if (seg[1] === "documentos" && seg[2]) page = <Documento key={seg[2]} id={Number(seg[2])} voltar={() => navigate("/paciente/documentos")} />;
    else if (seg[1] === "documentos") page = <PortalDocumentos key={pid} pid={pid} />;
    else page = <PortalHome key={pid} pid={pid} />;
  } else if (seg[0] === "agenda") page = <Agenda />;
  // keyed by id: going from one patient or room to another must not carry the last one's notes along
  else if (seg[0] === "pacientes" && seg[1]) page = <PatientPage key={seg[1]} id={Number(seg[1])} />;
  else if (seg[0] === "pacientes") page = <Patients />;
  else if (seg[0] === "sala" && seg[1]) page = <Room key={seg[1]} id={Number(seg[1])} />;
  else if (seg[0] === "tarefas") page = <Tasks />;
  else if (seg[0] === "financeiro") page = <Finance />;
  else if (seg[0] === "gestao") page = <Gestao />;
  else if (seg[0] === "automacoes") page = <Automations />;
  else if (seg[0] === "configuracoes") page = <Settings />;
  else if (seg[0] === "abordagens" && seg[1]) page = <Wiki key={seg[1]} chave={seg[1]} />;
  else if (seg[0] === "divulgacao") page = <Divulgacao />;
  else if (seg[0] === "documento" && seg[1]) page = <Documento key={seg[1]} id={Number(seg[1])} voltar={() => history.back()} />;
  else page = <Home />;

  const alertas = ov?.alertas.length ?? 0;
  const waiting = ov?.sala_espera ?? [];
  const nav = (to: string, label: string, icon: ReactNode, on: boolean, extra?: ReactNode, sub?: ReactNode) => (
    <>
      <a className={`nav ${on ? "on" : ""}`} href={to} onClick={onLink(to)} aria-current={on ? "page" : undefined} title={collapsed ? label : undefined}>
        {icon}<span className="label">{label}</span>{extra}
      </a>
      {on && sub}
    </>
  );
  const subLink = (to: string, label: string, on: boolean) => (
    <a href={to} onClick={onLink(to)} className={on ? "on" : ""} aria-current={on ? "page" : undefined}>{label}</a>
  );
  const aba = loc.params.get("aba");

  return (
    <AppCtx.Provider value={{ ov, pub, user, reloadOv, patientId: pid, setPatientId, marca }}>
      <ToastHost>
        <a className="skip" href="#conteudo">Pular para o conteúdo</a>
        <div className={`shell ${collapsed ? "collapsed" : ""}`}>
          <aside className={`side ${open ? "open" : ""}`} aria-label="Menu">
            <a className="lockup" href="/" onClick={onLink(portal ? "/paciente" : "/")}>{marca ? <Lockup m={marca} /> : <><Seal /><span className="wordmark">Navid</span></>}</a>
            {!isPac && <div className="role-switch">
              <span className="role-l">Ver como</span>
              <div className="role-seg" role="group" aria-label="Ver como">
                <button type="button" aria-pressed={!portal} onClick={() => setRole("psi")}>Psicólogo</button>
                <button type="button" aria-pressed={portal} onClick={() => setRole("pac")}>Paciente</button>
              </div>
              {portal && active.length > 0 && (
                <select className="role-pick" aria-label="Paciente" value={pid ?? ""} onChange={(e) => setPatientId(Number(e.target.value))}>
                  {active.map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}
                </select>
              )}
            </div>}
            {portal ? (
              <>
                {nav("/paciente", "Início", <HomeIcon size={18} />, seg.length === 1)}
                {nav("/paciente/registros", "Registros", <NotebookPen size={18} />, seg[1] === "registros")}
                {comTarefas && nav("/paciente/tarefas", "Tarefas", <ListChecks size={18} />, seg[1] === "tarefas", esp?.tarefas ? <span className="count">{esp.tarefas}</span> : null)}
                {comQuest && nav("/paciente/questionarios", "Questionários", <ClipboardCheck size={18} />, seg[1] === "questionarios", esp?.questionarios ? <span className="count">{esp.questionarios}</span> : null)}
                {nav("/paciente/pagamentos", "Pagamentos", <CreditCard size={18} />, seg[1] === "pagamentos")}
                {esp?.tem_plano && nav("/paciente/plano", "Plano de segurança", <ShieldCheck size={18} />, seg[1] === "plano")}
                {!!esp?.documentos && nav("/paciente/documentos", "Documentos", <FileText size={18} />, seg[1] === "documentos")}
              </>
            ) : (
              <>
                {nav("/", "Visão geral", <BookOpen size={18} />, seg.length === 0, alertas > 0 ? <span className="count bad" aria-label={plural(alertas, "alerta", "alertas")}>{alertas}</span> : null)}
                {nav("/agenda", "Agenda", <CalendarDays size={18} />, seg[0] === "agenda" || seg[0] === "sala", waiting.length ? <span className="dot" aria-label="Paciente na sala de espera" /> : null)}
                {nav("/pacientes", "Pacientes", <Users size={18} />, seg[0] === "pacientes", null,
                  <nav className="subnav" aria-label="Pacientes">
                    {subLink("/pacientes", "Todos os pacientes", seg[0] === "pacientes" && aba !== "espera" && !seg[1])}
                    {subLink("/pacientes?aba=espera", `Lista de espera${ov?.espera ? ` (${ov.espera})` : ""}`, aba === "espera")}
                  </nav>)}
                {nav("/tarefas", "Tarefas e questionários", <ClipboardCheck size={18} />, seg[0] === "tarefas")}
                {nav("/financeiro", "Financeiro", <Wallet size={18} />, seg[0] === "financeiro", ov && ov.kpis.atrasado > 0 ? <span className="dot" style={{ background: "#EF8A80" }} aria-label="Pagamento atrasado" /> : null)}
                {nav("/gestao", "Gestão", <BarChart3 size={18} />, seg[0] === "gestao")}
                <div className="group">Consultório</div>
                {nav("/automacoes", "Automações", <Workflow size={18} />, seg[0] === "automacoes", null,
                  <nav className="subnav" aria-label="Automações">
                    {subLink("/automacoes", "Regras", !aba)}
                    {subLink("/automacoes?aba=mensagens", "Mensagens enviadas", aba === "mensagens")}
                    {subLink("/automacoes?aba=registro", "Registro de atividade", aba === "registro")}
                  </nav>)}
                {nav("/divulgacao", "Divulgação", <Megaphone size={18} />, seg[0] === "divulgacao", null,
                  <nav className="subnav" aria-label="Divulgação">
                    {subLink("/divulgacao", "Posts", !aba)}
                    {subLink("/divulgacao?aba=bio", "Link na bio", aba === "bio")}
                    {subLink("/divulgacao?aba=calendario", "Calendário", aba === "calendario")}
                  </nav>)}
                {nav("/configuracoes", "Configurações", <SettingsIcon size={18} />, seg[0] === "configuracoes")}
              </>
            )}
            <div className="spacer" />
            <div className="who">
              {isPac ? <><b>{user.nome}</b>{user.email}</>
                : portal ? <><b>{me?.nome ?? "Paciente"}</b>como aparece no celular dele</>
                : <><b>{ov?.perfil.nome || user.nome}</b>{ov?.perfil.crp ? `CRP ${ov.perfil.crp}` : user.email}</>}
            </div>
            <button type="button" className="nav" onClick={logout} title={collapsed ? "Sair" : undefined}><LogOut size={18} /><span className="label">Sair</span></button>
            {!collapsed && <div style={{ padding: "4px 10px 2px", color: "#DDE4EE" }}><FeitoCom /></div>}
            <button type="button" className="nav collapse-btn" onClick={() => { const c = !collapsed; setCollapsed(c); store.set("diva:menu", c ? "recolhido" : null); }}>
              {collapsed ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}<span className="label">{collapsed ? "Abrir o menu" : "Recolher o menu"}</span>
            </button>
          </aside>
          {open && <div className="drawer-bg" style={{ zIndex: 44 }} onClick={() => setOpen(false)} />}
          <div className="main">
            <header className="topbar">
              <button type="button" className="icon-btn menu-btn" onClick={() => setOpen(true)} aria-label="Abrir o menu"><Menu size={20} /></button>
              {isPac ? (
                <div className="status-pill"><b>Seu consultório online</b><span>com {pub?.perfil.nome || "seu psicólogo"}</span></div>
              ) : portal ? (
                <div className="status-pill"><b>Acesso de {me?.nome ?? "paciente"}</b><span>o que o paciente vê no celular ou no computador</span></div>
              ) : ov ? (
                <div className="status-pill"><b>Hoje, {dateLong(ov.agora)}</b><span>{ov.kpis.feitas_hoje} de {plural(ov.kpis.sessoes_hoje, "sessão feita", "sessões feitas")}</span></div>
              ) : <div className="status-pill"><b>Carregando</b><span>&nbsp;</span></div>}
              <div className="grow" />
              {!portal && waiting.map((w) => (
                <a key={w.id} className="wait-pill" href={`/sala/${w.id}`} onClick={onLink(`/sala/${w.id}`)}>
                  <i aria-hidden />{first(w.nome)} na sala de espera
                </a>
              ))}
              <button type="button" className="icon-btn" onClick={theme.toggle} aria-label={theme.dark ? "Usar tema claro" : "Usar tema escuro"}>
                {theme.dark ? <Sun size={18} /> : <Moon size={18} />}
              </button>
            </header>
            <main className="content" id="conteudo" tabIndex={-1}><Suspense fallback={<Loading />}>{page}</Suspense></main>
          </div>
        </div>
        {!(portal && seg[1] === "sessao") && <nav className="bottom-nav" aria-label="Atalhos">
          {(portal
            ? [["/paciente", "Início", <HomeIcon size={20} />], ["/paciente/registros", "Registros", <NotebookPen size={20} />],
              comTarefas ? ["/paciente/tarefas", "Tarefas", <ListChecks size={20} />] : comQuest ? ["/paciente/questionarios", "Questionários", <ClipboardCheck size={20} />] : null,
              ["/paciente/pagamentos", "Pagar", <CreditCard size={20} />]].filter((x) => x !== null) as [string, string, ReactNode][]
            : [["/", "Início", <BookOpen size={20} />], ["/agenda", "Agenda", <CalendarDays size={20} />], ["/pacientes", "Pacientes", <Users size={20} />], ["/financeiro", "Financeiro", <Wallet size={20} />]] as const
          ).map(([to, label, icon]) => {
            const on = to === "/" || to === "/paciente" ? loc.path === to : loc.path.startsWith(to);
            return <a key={to} href={to} onClick={onLink(to)} aria-current={on ? "page" : undefined}>{icon}{label}</a>;
          })}
          <button type="button" onClick={() => setOpen(true)}><MoreHorizontal size={20} />Mais</button>
        </nav>}
      </ToastHost>
    </AppCtx.Provider>
  );
}
