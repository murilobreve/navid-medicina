import { createContext, lazy, Suspense, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import {
  ClipboardCheck, CreditCard, FolderInput, Home as HomeIcon, ListChecks, Menu, PanelLeftClose, PanelLeftOpen, MoreHorizontal, LogOut, NotebookPen, ShieldCheck, FileText, UserRound,
} from "lucide-react";
import { Assinatura, Icone, Simbolo, type NomeIcone } from "./components/Desenhos";
import { navigate, onLink, useLocation } from "./lib/router";
import { useData, Loading, ToastHost, Vazio } from "./components/ui";
import { DIAS, MESES_LONGOS, first, plural } from "./lib/format";
import { api } from "./lib/api";
import type { AuthState, Espaco, Overview, PatientRow, PlanoNavid, Pub, User } from "./lib/types";
import { ConsultorioPage, ConviteEquipe, EquipePausada, Invite, JaConectado, Login, Setup, TermoEquipe } from "./pages/Auth";
import { acessoDe, areaPermitida } from "./lib/acesso";
import { aplicarMarca, aplicarTemaPaciente, type Marca } from "./lib/marca";
import { FeitoCom, Lockup, Retrato } from "./components/Marca";
const Landing = lazy(() => import("./pages/Landing"));
const Divulgacao = lazy(() => import("./pages/Divulgacao"));
import Home from "./pages/Home";
import Agenda from "./pages/Agenda";
import Patients from "./pages/Patients";
import PatientPage from "./pages/Patient";
import Room from "./pages/Room";
import Finance from "./pages/Finance";
import Automations from "./pages/Automations";
import Settings from "./pages/Settings";
import { MinhaConta } from "./components/Seguranca";
const Wiki = lazy(() => import("./pages/Wiki"));
const Gestao = lazy(() => import("./pages/Gestao"));
const Admin = lazy(() => import("./pages/Admin"));
import { AvisoPlano, PlanoBloqueado } from "./pages/Plano";
import { limparRascunhos } from "./lib/rascunho";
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
const Legal = lazy(() => import("./pages/Legal"));
// the consultório's articles, public (at /c/slug/artigos or /artigos at its own address)
const PaginaArtigos = lazy(() => import("./pages/Site").then((m) => ({ default: m.PaginaArtigos })));
const MeuSite = lazy(() => import("./pages/MeuSite"));
const Migracao = lazy(() => import("./pages/Migracao"));

/** The clinic of the patient who used this browser, so their login is always their clinic's page, not Navid's. */
const CLINICA_PACIENTE = "navid:clinica-paciente";
function lembrarClinicaDoPaciente(slug: string) { try { localStorage.setItem(CLINICA_PACIENTE, slug); } catch { /* private window */ } }
function clinicaDoPaciente(): string | null { try { return localStorage.getItem(CLINICA_PACIENTE); } catch { return null; } }

interface Ctx { ov: Overview | null; pub: Pub | null; user: User | null; reloadOv: () => void; patientId: number | null; setPatientId: (id: number) => void; marca: Marca | null;
  cobranca?: boolean }   // the plan is charged (off in the test phase: no Plano tab)
const AppCtx = createContext<Ctx>({ ov: null, pub: null, user: null, reloadOv: () => {}, patientId: null, setPatientId: () => {}, marca: null });
export const useApp = () => useContext(AppCtx);
/** What the person logged in may see: everything for the psychologist, the switches for a member of the team. */
export const useAcesso = () => acessoDe(useContext(AppCtx).user);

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

/** "Quinta-feira" and "15 de outubro", for the top bar. */
function hojeExtenso(agora: string): [string, string] {
  const d = new Date(agora.slice(0, 10) + "T12:00");
  const dia = DIAS[d.getDay()] + (d.getDay() >= 1 && d.getDay() <= 5 ? "-feira" : "");
  return [dia.charAt(0).toUpperCase() + dia.slice(1), `${d.getDate()} de ${MESES_LONGOS[d.getMonth()]}`];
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
  const conviteEquipe = loc.path.match(/^\/c\/([a-z0-9-]+)\/equipe\/([A-Za-z0-9_-]+)/);
  const posts = loc.path.match(/^\/p\/([A-Za-z0-9_-]+)\/?$/);
  const pagina = loc.path.match(/^\/c\/([a-z0-9-]+)\/?$/);
  const paginaEntrar = loc.path.match(/^\/c\/([a-z0-9-]+)\/entrar\/?$/);  // the clinic's page, open on the login form
  const artigosC = loc.path.match(/^\/c\/([a-z0-9-]+)\/artigos(?:\/([a-z0-9-]+))?\/?$/);
  const artigosHost = loc.path.match(/^\/artigos(?:\/([a-z0-9-]+))?\/?$/);
  const publica = loc.path === "/sobre";
  const porta = loc.path === "/criar" || loc.path === "/entrar";  // logged in: a choice between going on and leaving
  useEffect(() => { if (st?.user?.papel === "pac") lembrarClinicaDoPaciente(st.user.slug); }, [st?.user?.papel, st?.user?.slug]);
  // a logged-in person who lands on a public address goes to their consultório
  useEffect(() => { if (st?.user && publica) navigate(st.user.papel === "pac" ? "/paciente" : "/", true); }, [st, publica]);
  if (err && !st) return <div className="auth-wrap"><div className="card" role="alert" style={{ width: "min(520px, 100%)" }}><Vazio cena="sem-conexao" titulo="Não deu para abrir o Navid"
    acao={<button type="button" className="btn sm" onClick={load}>Tentar de novo</button>}>{err}</Vazio></div></div>;
  // the posts sent to the phone open without a login (a random link that lasts half an hour)
  if (posts) return <Suspense fallback={null}><PostsCelular token={posts[1]} /></Suspense>;
  // Navid's Terms of Use and Privacy Policy: public, the same logged in or not
  if (loc.path === "/termos" || loc.path === "/privacidade") return <Suspense fallback={null}><Legal pagina={loc.path === "/termos" ? "termos" : "privacidade"} /></Suspense>;
  if (!st) return null;
  if (invite) return <Invite slug={invite[1]} token={invite[2]} onDone={load} logado={st.user} />;
  if (conviteEquipe) return <ConviteEquipe slug={conviteEquipe[1]} token={conviteEquipe[2]} onDone={load} logado={st.user} />;
  if (st.user && porta) {
    const trocar = () => { api.post("/auth/sair").catch(() => {}).finally(() => { limparRascunhos(); setSt((x) => x && { ...x, user: null, admin: null, assinatura: null }); navigate("/entrar", true); load(); }); };
    return <JaConectado user={st.user} sair={trocar} />;
  }
  // the consultório's page and its articles open for everyone: the psychologist previews them logged in
  if (pagina) return <ConsultorioPage slug={pagina[1]} onDone={load} logado={st.user} />;
  if (paginaEntrar) {
    // someone else logged in on this browser: going on as them, or leaving to log in here
    const trocar = () => { api.post("/auth/sair").catch(() => {}).finally(() => { limparRascunhos(); setSt((x) => x && { ...x, user: null, admin: null, assinatura: null }); load(); }); };
    if (st.user) return <JaConectado user={st.user} sair={trocar} />;
    return <ConsultorioPage key="entrar" slug={paginaEntrar[1]} onDone={load} logado={null} entrar />;
  }
  if (artigosC) return <Suspense fallback={null}><PaginaArtigos slug={artigosC[1]} artigo={artigosC[2]} logado={st.user} onDone={load} /></Suspense>;
  if (st.host_slug && artigosHost) return <Suspense fallback={null}><PaginaArtigos slug={st.host_slug} artigo={artigosHost[1]} logado={st.user} onDone={load} /></Suspense>;
  // gustavodaniel.navid.com.br (or gustavodaniel.localhost): the consultório's own address opens its page
  if (!st.user && st.host_slug && loc.path === "/") return <ConsultorioPage slug={st.host_slug} onDone={load} logado={null} />;
  // Navid's own team, logged in to the admin area only
  if (!st.user && st.admin) {
    // the admin state goes first, so the admin area is gone before the address changes (it would send it back to /admin)
    const sairAdmin = () => { api.post("/auth/sair").catch(() => {}).finally(() => { setSt((x) => x && { ...x, admin: null }); navigate("/entrar", true); load(); }); };
    return <Suspense fallback={null}><Admin sozinho sair={sairAdmin} /></Suspense>;
  }
  if (!st.user) {
    // a patient whose session ended (or who logged out) never sees Navid's door: back to their clinic's login
    const clinica = clinicaDoPaciente();
    if (clinica && (loc.path === "/paciente" || loc.path.startsWith("/paciente/"))) return <Redirecionar para={`/c/${clinica}/entrar`} />;
    if (loc.path === "/criar") return <Setup onDone={load} codigo={st.codigo} sms={st.sms !== false} cobranca={!!st.cobranca} />;
    if (loc.path === "/entrar" || loc.path === "/admin") return <Login onDone={load} cobranca={!!st.cobranca} />;  // /admin: an admin login that expired
    return <Suspense fallback={null}><Landing cobranca={!!st.cobranca} /></Suspense>;
  }
  // a patient goes back to the consultório's own door; the psychologist to Navid's page
  const sairPara = st.user.papel === "pac" ? `/c/${st.user.slug}/entrar` : "/";
  const logout = () => { api.post("/auth/sair").catch(() => {}).finally(() => { limparRascunhos(); setSt((x) => x && { ...x, user: null, admin: null, assinatura: null }); navigate(sairPara, true); load(); }); };
  // the free month ended without a payment: the psychologist's area waits for the plan (patients keep coming in).
  // A team member whose own consultório is blocked still reaches the admin area
  if (st.user.papel === "psi" && st.assinatura?.status === "bloqueado") {
    if (st.admin && loc.path.startsWith("/admin")) return <Suspense fallback={null}><Admin sozinho sair={logout} /></Suspense>;
    return <PlanoBloqueado assinatura={st.assinatura} sair={logout} admin={!!st.admin} />;
  }
  // a member of the team: the consultório paused, or the confidentiality term to accept before anything else
  if (st.user.papel === "equipe" && st.assinatura?.status === "bloqueado") return <EquipePausada user={st.user} psicologo={st.perfil?.nome ?? ""} sair={logout} />;
  if (st.user.papel === "equipe" && st.user.equipe?.termo_pendente) return <TermoEquipe user={st.user} marca={st.marca} onDone={load} sair={logout} />;
  return <Shell key={st.user.id} user={st.user} logout={logout} inicial={st.marca} admin={st.admin ?? null} assinatura={st.assinatura ?? null} />;
}

function Shell({ user, logout, inicial, admin, assinatura }: { user: User; logout: () => void; inicial: Marca | null; admin: string | null; assinatura: PlanoNavid | null }) {
  const loc = useLocation();
  const isPac = user.papel === "pac";
  const acesso = acessoDe(user);
  const pode = acesso.pode;
  // the list of patients answers a member only with an area that shows names (app/equipe.py)
  const veLista = !acesso.membro || pode("pacientes_ver") || pode("agenda_ver") || pode("financeiro_ver") || pode("espera");
  const { data: ov, reload: reloadOv } = useData<Overview>(isPac ? null : "/overview", 30000);
  const { data: patients } = useData<PatientRow[]>(isPac || !veLista ? null : "/patients");
  const { data: mine } = useData<Pub>(isPac ? "/me" : null, 30000);
  const pub: Pub | null = isPac ? mine : ov ? { agora: ov.agora, perfil: ov.perfil } : null;
  // the consultório's own name, photo and colours, kept fresh as the psychologist edits them
  const marca: Marca | null = isPac ? mine?.marca ?? inicial : ov ? { ...(inicial ?? {} as Marca), ...ov.perfil,
    nome_consultorio: ov.perfil.nome_consultorio?.trim() || ov.perfil.nome || "Clínica", abordagens: inicial?.abordagens ?? [] } : inicial;
  const estiloKey = JSON.stringify(marca?.estilo ?? null);
  useEffect(() => { aplicarMarca(marca); }, [marca?.cor, marca?.cor_escura, estiloKey]);  // eslint-disable-line react-hooks/exhaustive-deps
  // the patient sees the theme their psychologist chose, unless they picked one themselves
  useEffect(() => { if (isPac) aplicarTemaPaciente(marca?.estilo); }, [isPac, estiloKey]);  // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => aplicarMarca(null), []);
  const [patientId, setPid] = useState<number | null>(() => Number(store.get("diva:paciente")) || null);
  const [open, setOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(() => store.get("diva:menu") === "recolhido");
  const theme = useTheme();
  // the patient's screens are the patient's: the psychologist works only in their own area
  const portal = isPac;
  useEffect(() => { if (!isPac && (loc.path === "/paciente" || loc.path.startsWith("/paciente/"))) navigate("/", true); }, [isPac, loc.path]);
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
  // the phone's menu closes with Esc, like the drawers
  useEffect(() => {
    if (!open) return;
    const tecla = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("keydown", tecla);
    return () => document.removeEventListener("keydown", tecla);
  }, [open]);
  useEffect(() => {
    const titles: [string, string][] = [["/agenda", "Agenda"], ["/pacientes", "Pacientes"], ["/sala", "Sala de atendimento"], ["/importar", "Importar dados"],
      ["/financeiro", "Financeiro"], ["/gestao", "Gestão"], ["/automacoes", "Automações"], ["/configuracoes", "Configurações"], ["/admin", "Admin"], ["/abordagens", "Wiki das abordagens"], ["/divulgacao", "Divulgação"], ["/site", "Meu site"], ["/documento", "Documento"],
      ["/paciente/registros", "Registros"], ["/paciente/sessao", "Sessão"], ["/paciente/plano", "Plano de segurança"], ["/paciente/documentos", "Documentos"],
      ["/paciente/tarefas", "Tarefas"], ["/paciente/questionarios", "Questionários"], ["/paciente/pagamentos", "Pagamentos"], ["/paciente/conta", "Minha conta"], ["/paciente", "Início"]];
    const t = titles.find(([p]) => loc.path.startsWith(p))?.[1] ?? "Visão geral";
    document.title = `${t} | ${marca?.nome_consultorio ?? "Navid"}`;
  }, [loc.path, marca?.nome_consultorio]);


  let page: ReactNode;
  const seg = loc.path.split("/").filter(Boolean);
  if (!portal && !areaPermitida(acesso, seg[0] ?? "")) page = (
    <div className="card"><Vazio cena="pagina-nao-encontrada" titulo="Essa área não faz parte do seu acesso"
      acao={<a className="btn primary" href="/" onClick={onLink("/")}>Ir para a visão geral</a>}>Se precisar dela para o seu trabalho, peça ao(à) responsável pela clínica.</Vazio></div>
  );
  else if (portal) {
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
    else if (seg[1] === "conta") page = <MinhaConta email={user.email} />;
    else page = <PortalHome key={pid} pid={pid} />;
  } else if (seg[0] === "agenda") page = <Agenda />;
  // keyed by id: going from one patient or room to another must not carry the last one's notes along
  else if (seg[0] === "pacientes" && seg[1]) page = <PatientPage key={seg[1]} id={Number(seg[1])} />;
  else if (seg[0] === "pacientes") page = <Patients />;
  else if (seg[0] === "sala" && seg[1]) page = <Room key={seg[1]} id={Number(seg[1])} />;
  // tasks and questionnaires live inside each patient now; an old link lands on the patients
  else if (seg[0] === "tarefas") page = <Redirecionar para="/pacientes" />;
  else if (seg[0] === "financeiro") page = <Finance />;
  else if (seg[0] === "gestao") page = <Gestao />;
  else if (seg[0] === "automacoes") page = <Automations />;
  else if (seg[0] === "configuracoes") page = <Settings />;
  else if (seg[0] === "admin" && admin && !acesso.membro) page = <Admin />;
  else if (seg[0] === "abordagens" && seg[1]) page = <Wiki key={seg[1]} chave={seg[1]} />;
  else if (seg[0] === "abordagens") page = <Redirecionar para="/configuracoes?aba=abordagens" />;
  else if (seg[0] === "divulgacao") page = <Divulgacao />;
  else if (seg[0] === "site") page = <MeuSite />;
  else if (seg[0] === "importar") page = <Migracao />;
  else if (seg[0] === "documento" && seg[1]) page = <Documento key={seg[1]} id={Number(seg[1])} voltar={() => history.back()} />;
  else if (seg.length === 0) page = <Home />;
  else page = (
    <div className="card"><Vazio cena="pagina-nao-encontrada" titulo="Esta página não existe"
      acao={<a className="btn primary" href="/" onClick={onLink("/")}>Ir para a visão geral</a>}>O endereço pode ter mudado. Tudo da clínica continua no menu.</Vazio></div>
  );

  const alertas = ov?.alertas.length ?? 0;
  const waiting = ov?.sala_espera ?? [];
  const nav = (to: string, label: string, icon: ReactNode | NomeIcone, on: boolean, extra?: ReactNode, sub?: ReactNode) => (
    <>
      <a className={`nav ${on ? "on" : ""}`} href={to} onClick={onLink(to)} aria-current={on ? "page" : undefined} title={collapsed ? label : undefined}>
        {typeof icon === "string" ? <Icone nome={icon as NomeIcone} size={19} aceso={on} /> : icon}<span className="label">{label}</span>{extra}
      </a>
      {on && sub}
    </>
  );
  const subLink = (to: string, label: string, on: boolean) => (
    <a href={to} onClick={onLink(to)} className={on ? "on" : ""} aria-current={on ? "page" : undefined}>{label}</a>
  );
  const aba = loc.params.get("aba");

  return (
    <AppCtx.Provider value={{ ov, pub, user, reloadOv, patientId: pid, setPatientId, marca, cobranca: !!assinatura?.cobranca }}>
      <ToastHost>
        <a className="skip" href="#conteudo">Pular para o conteúdo</a>
        <div className={`shell ${collapsed ? "collapsed" : ""}`}>
          <aside className={`side ${open ? "open" : ""}`} aria-label="Menu">
            {portal ? (
              <a className="lockup" href="/paciente" onClick={onLink("/paciente")}>{marca ? <Lockup m={marca} /> : <span className="logo"><Assinatura /></span>}</a>
            ) : (
              <>
                <a className="logo" href="/" onClick={onLink("/")} aria-label="Navid, visão geral"><Assinatura /><Simbolo /></a>
                <div className="workspace">
                  <b>{marca?.nome_consultorio ?? "Clínica"}</b>
                  {(() => {
                    const nome = ov?.perfil.nome && ov.perfil.nome !== marca?.nome_consultorio ? ov.perfil.nome : "";
                    const linha = [nome, ov?.perfil.crp ? `CRP ${ov.perfil.crp}` : ""].filter(Boolean).join(", ");
                    return linha ? <span>{linha}</span> : null;
                  })()}
                </div>
              </>
            )}
            {portal ? (
              <>
                {nav("/paciente", "Início", <HomeIcon size={18} />, seg.length === 1)}
                {nav("/paciente/registros", "Registros", <NotebookPen size={18} />, seg[1] === "registros")}
                {comTarefas && nav("/paciente/tarefas", "Tarefas", <ListChecks size={18} />, seg[1] === "tarefas", esp?.tarefas ? <span className="count">{esp.tarefas}</span> : null)}
                {comQuest && nav("/paciente/questionarios", "Questionários", <ClipboardCheck size={18} />, seg[1] === "questionarios", esp?.questionarios ? <span className="count">{esp.questionarios}</span> : null)}
                {nav("/paciente/pagamentos", "Pagamentos", <CreditCard size={18} />, seg[1] === "pagamentos")}
                {esp?.tem_plano && nav("/paciente/plano", "Plano de segurança", <ShieldCheck size={18} />, seg[1] === "plano")}
                {!!esp?.documentos && nav("/paciente/documentos", "Documentos", <FileText size={18} />, seg[1] === "documentos")}
                {nav("/paciente/conta", "Minha conta", <UserRound size={18} />, seg[1] === "conta")}
              </>
            ) : (
              <>
                {nav("/", "Visão geral", "visao-geral", seg.length === 0, alertas > 0 ? <span className="count bad" aria-label={plural(alertas, "alerta", "alertas")}>{alertas}</span> : null)}
                {(pode("agenda_ver") || pode("espera")) && nav(pode("agenda_ver") ? "/agenda" : "/agenda?aba=pedidos", "Agenda", "agenda", seg[0] === "agenda" || seg[0] === "sala", waiting.length ? <span className="dot" aria-label="Paciente na sala de espera" /> : null,
                  <nav className="subnav" aria-label="Agenda">
                    {pode("agenda_ver") && subLink("/agenda", "Semana", seg[0] === "agenda" && !aba)}
                    {pode("espera") && subLink("/agenda?aba=pedidos", "Pedidos do site", aba === "pedidos")}
                    {pode("agenda_ver") && subLink("/agenda?aba=sugestoes", "Sugestões", aba === "sugestoes")}
                  </nav>)}
                {(pode("pacientes_ver") || pode("espera") || acesso.algumClinico) && nav(pode("pacientes_ver") || acesso.algumClinico ? "/pacientes" : "/pacientes?aba=espera", "Pacientes", "pacientes", seg[0] === "pacientes", null,
                  <nav className="subnav" aria-label="Pacientes">
                    {(pode("pacientes_ver") || acesso.algumClinico) && subLink("/pacientes", "Em atendimento", seg[0] === "pacientes" && aba !== "espera" && !seg[1])}
                    {pode("espera") && subLink("/pacientes?aba=espera", `Em espera${ov?.espera ? ` (${ov.espera})` : ""}`, aba === "espera")}
                  </nav>)}
                {pode("financeiro_ver") && nav("/financeiro", "Financeiro", "financeiro", seg[0] === "financeiro", ov && ov.kpis.atrasado > 0 ? <span className="dot" style={{ background: "#EF8A80" }} aria-label="Pagamento atrasado" /> : null,
                  <nav className="subnav" aria-label="Financeiro">
                    {subLink("/financeiro", "Visão geral", seg[0] === "financeiro" && !aba)}
                    {pode("financeiro_caixa") && subLink("/financeiro?aba=fluxo", "Fluxo de caixa", aba === "fluxo")}
                    {subLink("/financeiro?aba=cobranca", "Cobrança", aba === "cobranca")}
                    {pode("financeiro_caixa") && subLink("/financeiro?aba=custos", "Custos", aba === "custos")}
                    {pode("financeiro_caixa") && subLink("/financeiro?aba=tributos", "Tributos", aba === "tributos" || aba === "receita")}
                  </nav>)}
                {pode("financeiro_caixa") && nav("/gestao", "Gestão", "gestao", seg[0] === "gestao")}
                {(!acesso.membro || pode("mensagens") || pode("site") || pode("configuracoes")) && <div className="group">Clínica</div>}
                {pode("mensagens") && nav("/automacoes", "Automações", "automacoes", seg[0] === "automacoes", null,
                  <nav className="subnav" aria-label="Automações">
                    {subLink("/automacoes", "Regras", !aba)}
                    {subLink("/automacoes?aba=mensagens", "Mensagens", aba === "mensagens")}
                    {acesso.clinico() && subLink("/automacoes?aba=registro", "Registro de atividade", aba === "registro")}
                  </nav>)}
                {pode("site") && nav("/divulgacao", "Divulgação", "divulgacao", seg[0] === "divulgacao", null,
                  <nav className="subnav" aria-label="Divulgação">
                    {subLink("/divulgacao", "Posts", !aba)}
                    {subLink("/divulgacao?aba=bio", "Link na bio", aba === "bio")}
                    {subLink("/divulgacao?aba=calendario", "Calendário", aba === "calendario")}
                  </nav>)}
                {pode("site") && nav("/site", "Meu site", "meu-site", seg[0] === "site", null,
                  <nav className="subnav" aria-label="Meu site">
                    {subLink("/site", "Site", seg[0] === "site" && aba !== "artigos" && !seg[1])}
                    {subLink("/site?aba=artigos", "Artigos", aba === "artigos" || seg[1] === "artigos")}
                  </nav>)}
                {acesso.master && nav("/importar", "Importar dados", <FolderInput size={18} strokeWidth={1.6} />, seg[0] === "importar")}
                {(!acesso.membro || pode("configuracoes") || pode("site") || pode("mensagens")) && nav("/configuracoes", "Configurações", "configuracoes", seg[0] === "configuracoes")}
                {admin && !acesso.membro && nav("/admin", "Admin", <ShieldCheck size={18} />, seg[0] === "admin")}
              </>
            )}
            <div className="spacer" />
            <div className="who">
              {isPac ? <div className="col grow" style={{ gap: 0 }}><b>{user.nome}</b><span>{user.email}</span></div> : acesso.membro ? (
                <>
                  <span className="retrato ini" style={{ width: 34, height: 34, fontSize: 14 }} aria-hidden>{(user.nome || "?")[0].toUpperCase()}</span>
                  <div className="col grow" style={{ gap: 0, minWidth: 0 }}><b className="ellipsis">{user.nome}</b><span className="ellipsis">{user.equipe?.funcao_nome}</span></div>
                </>
              ) : (
                <>
                  {marca && <Retrato m={{ foto: marca.foto_psi || "", foto_tipo: "foto", nome_consultorio: ov?.perfil.nome || user.nome }} size={34} />}
                  <div className="col grow" style={{ gap: 0, minWidth: 0 }}><b className="ellipsis">{ov?.perfil.nome || user.nome}</b><span>Minha clínica</span></div>
                </>
              )}
              <button type="button" className="icon-btn sair" onClick={logout} title="Sair" aria-label="Sair"><LogOut size={16} /></button>
            </div>
            {!portal && <div className="rodape"><FeitoCom /></div>}
            <button type="button" className="nav collapse-btn" aria-label={collapsed ? "Abrir o menu" : "Recolher o menu"} title={collapsed ? "Abrir o menu" : undefined}
              onClick={() => { const c = !collapsed; setCollapsed(c); store.set("diva:menu", c ? "recolhido" : null); }}>
              {collapsed ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}<span className="label">{collapsed ? "Abrir o menu" : "Recolher o menu"}</span>
            </button>
          </aside>
          {open && <div className="drawer-bg" style={{ zIndex: 44 }} onClick={() => setOpen(false)} />}
          <div className="main">
            <header className="topbar">
              <button type="button" className="icon-btn menu-btn" onClick={() => setOpen(true)} aria-label="Abrir o menu"><Menu size={20} /></button>
              {isPac ? (
                <div className="status-pill"><b>Navid Plataforma de Psicologia</b><span>seu espaço com {pub?.perfil.nome || "seu psicólogo"}</span></div>
              ) : portal ? (
                <div className="status-pill"><b>Acesso de {me?.nome ?? "paciente"}</b><span>o que o paciente vê no celular ou no computador</span></div>
              ) : ov ? (
                <span className="hoje"><span className="hide-sm">{hojeExtenso(ov.agora)[0]}, </span><b>{hojeExtenso(ov.agora)[1]}</b><span className="hide-sm">. {ov.kpis.sessoes_hoje ? `${ov.kpis.feitas_hoje} de ${plural(ov.kpis.sessoes_hoje, "sessão feita", "sessões feitas")}` : "Nenhuma sessão hoje"}</span></span>
              ) : <span className="hoje">&nbsp;</span>}
              <div className="grow" />
              {!portal && waiting.map((w) => (
                <a key={w.id} className="wait-pill" href={`/sala/${w.id}`} onClick={onLink(`/sala/${w.id}`)}>
                  <i aria-hidden />{first(w.nome)} na sala de espera
                </a>
              ))}
              {!portal && <span className="ritmo">Sua clínica, no seu ritmo.</span>}
              <button type="button" className="icon-btn" onClick={theme.toggle} aria-label={theme.dark ? "Acender a luz: tema claro" : "Apagar a luz: tema escuro"} title={theme.dark ? "Tema claro" : "Tema escuro"}>
                <Icone nome={theme.dark ? "abajur-apagado" : "abajur-aceso"} size={20} aceso={!theme.dark} />
              </button>
              {!portal && acesso.membro && (
                <span className="eu-equipe" title={`${user.nome}, ${user.equipe?.funcao_nome ?? ""}`}><b>{first(user.nome)}</b><span>{user.equipe?.funcao_nome}</span></span>
              )}
              {!portal && !acesso.membro && ov && marca && (
                <a className="eu" href="/configuracoes" onClick={onLink("/configuracoes")} aria-label="Seus dados e a clínica" title="Configurações">
                  <Retrato m={{ foto: marca.foto_psi || "", foto_tipo: "foto", nome_consultorio: ov.perfil.nome || user.nome }} size={34} />
                </a>
              )}
            </header>
            <main className="content" id="conteudo" tabIndex={-1}>{!portal && !acesso.membro && <AvisoPlano assinatura={assinatura} />}<Suspense fallback={<Loading />}>{page}</Suspense></main>
          </div>
        </div>
        {!(portal && seg[1] === "sessao") && <nav className="bottom-nav" aria-label="Atalhos">
          {(portal
            ? [["/paciente", "Início", <HomeIcon size={20} />], ["/paciente/registros", "Registros", <NotebookPen size={20} />],
              comTarefas ? ["/paciente/tarefas", "Tarefas", <ListChecks size={20} />] : comQuest ? ["/paciente/questionarios", "Questionários", <ClipboardCheck size={20} />] : null,
              ["/paciente/pagamentos", "Pagar", <CreditCard size={20} />]].filter((x) => x !== null) as [string, string, ReactNode][]
            : ([["/", "Início", "visao-geral"], ["/agenda", "Agenda", "agenda"], ["/pacientes", "Pacientes", "pacientes"], ["/financeiro", "Financeiro", "financeiro"]] as const)
              .filter(([to]) => areaPermitida(acesso, to.slice(1)) && (to !== "/agenda" || pode("agenda_ver")) && (to !== "/pacientes" || pode("pacientes_ver") || acesso.algumClinico))
              .map(([to, label, nome]) => [to, label, <Icone nome={nome} size={20} />] as [string, string, ReactNode])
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

/** An old address that moved: replaces it in the history and goes to the new one. */
function Redirecionar({ para }: { para: string }) {
  useEffect(() => { navigate(para, true); }, [para]);
  return null;
}
