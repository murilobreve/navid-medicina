import { createContext, lazy, Suspense, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import {
  BookOpen, Building2, ChartColumn, ClipboardCheck, CreditCard, FileCheck2, FolderInput, HardHat, Home as HomeIcon, ListChecks, Menu, PanelLeftClose, PanelLeftOpen, MoreHorizontal, LogOut,
  NotebookPen, ShieldCheck, FileText, Stethoscope, UserRound, Users,
} from "lucide-react";
import { Assinatura, Icone, Simbolo, type NomeIcone } from "./components/Desenhos";
import { navigate, onLink, podeSair, useLocation } from "./lib/router";
import { useData, useJanela, useToast, Loading, ToastHost, Vazio } from "./components/ui";
import { DIAS, MESES_LONGOS, first, plural } from "./lib/format";
import { api } from "./lib/api";
import type { AuthState, Espaco, Overview, PlanoNavid, Pub, User } from "./lib/types";
import { acessoDe, areaPermitida } from "./lib/acesso";
import { aplicarMarca, iniciais, type Marca } from "./lib/marca";
import { Lockup, Retrato } from "./components/Marca";
import { limparRascunhos } from "./lib/rascunho";
// every screen loads the first time it opens: the public doors, the login and the patient's space never download the
// psychologist's whole app (and the QR code library goes with the screens that draw one)
const auth = () => import("./pages/Auth");
const ConsultorioPage = lazy(() => auth().then((m) => ({ default: m.ConsultorioPage })));
const ConviteEquipe = lazy(() => auth().then((m) => ({ default: m.ConviteEquipe })));
const EquipePausada = lazy(() => auth().then((m) => ({ default: m.EquipePausada })));
const OutraClinica = lazy(() => auth().then((m) => ({ default: m.OutraClinica })));
const Invite = lazy(() => auth().then((m) => ({ default: m.Invite })));
const Secretaria = lazy(() => import("./components/Secretaria"));  // the AI secretary, on every screen of the clinic's area
const JaConectado = lazy(() => auth().then((m) => ({ default: m.JaConectado })));
const Login = lazy(() => auth().then((m) => ({ default: m.Login })));
const Setup = lazy(() => auth().then((m) => ({ default: m.Setup })));
const TermoEquipe = lazy(() => auth().then((m) => ({ default: m.TermoEquipe })));
const Landing = lazy(() => import("./pages/Landing"));
const Home = lazy(() => import("./pages/Home"));
const Agenda = lazy(() => import("./pages/Agenda"));
const Patients = lazy(() => import("./pages/Patients"));
const PatientPage = lazy(() => import("./pages/Patient"));
const Room = lazy(() => import("./pages/Room"));
const Finance = lazy(() => import("./pages/Finance"));
const Automations = lazy(() => import("./pages/Automations"));
const Settings = lazy(() => import("./pages/Settings"));
const MinhaConta = lazy(() => import("./components/Seguranca").then((m) => ({ default: m.MinhaConta })));
const Wiki = lazy(() => import("./pages/Wiki"));
const Gestao = lazy(() => import("./pages/Gestao"));
const Admin = lazy(() => import("./pages/Admin"));
const AvisoPlano = lazy(() => import("./pages/Plano").then((m) => ({ default: m.AvisoPlano })));
const PlanoBloqueado = lazy(() => import("./pages/Plano").then((m) => ({ default: m.PlanoBloqueado })));
// the patient's tabs are one piece: once their space opened, going from one tab to another never waits on a blank
// "Carregando" (a lazy screen per tab showed it the first time each one opened)
type AbaPortal = "inicio" | "tarefas" | "questionarios" | "pagamentos" | "registros" | "plano" | "documentos";
const PortalAba = lazy(() => Promise.all([import("./pages/Portal"), import("./pages/Jornada")]).then(([p, j]) => ({
  default: function PortalAba({ aba, pid }: { aba: AbaPortal; pid: number }) {
    if (aba === "tarefas") return <p.PortalTasks pid={pid} />;
    if (aba === "questionarios") return <p.PortalScales pid={pid} />;
    if (aba === "pagamentos") return <p.PortalPay pid={pid} />;
    if (aba === "registros") return <p.PortalRegistros pid={pid} />;
    if (aba === "plano") return <j.PortalPlano pid={pid} />;
    if (aba === "documentos") return <j.PortalDocumentos pid={pid} />;
    return <p.PortalHome pid={pid} />;
  },
})));
const Sessao = lazy(() => import("./pages/Sessao"));
const Documento = lazy(() => import("./pages/Documento"));
const PostsCelular = lazy(() => import("./pages/PostsCelular"));
const Legal = lazy(() => import("./pages/Legal"));
// the consultório's articles, public (at /c/slug/artigos or /artigos at its own address)
const PaginaArtigos = lazy(() => import("./pages/Site").then((m) => ({ default: m.PaginaArtigos })));
const MeuSite = lazy(() => import("./pages/MeuSite"));
const Migracao = lazy(() => import("./pages/Migracao"));
// Navid Medicina do Trabalho: the clinic's occupational screens, and the client company's portal (papel "empresa")
const PainelOc = lazy(() => import("./pages/oc/Painel"));
const Empresas = lazy(() => import("./pages/oc/Empresas"));
const EmpresaPage = lazy(() => import("./pages/oc/Empresa"));
const Colaboradores = lazy(() => import("./pages/oc/Colaboradores"));
const ColaboradorPage = lazy(() => import("./pages/oc/Colaborador"));
const Atendimentos = lazy(() => import("./pages/oc/Atendimentos"));
const AtendimentoPage = lazy(() => import("./pages/oc/Atendimento"));
const Sst = lazy(() => import("./pages/oc/Sst"));
const Esocial = lazy(() => import("./pages/oc/Esocial"));
const Guia = lazy(() => import("./pages/oc/Guia"));
const ImportarOc = lazy(() => import("./pages/oc/Importar"));
const portalEmpresa = () => import("./pages/oc/PortalEmpresa");
const PortalEmpresa = lazy(portalEmpresa);
const ConviteEmpresa = lazy(() => portalEmpresa().then((m) => ({ default: m.ConviteEmpresa })));
// public, without a login: the waiting room's TV, the ASO's authenticity check (its QR) and a company's anonymous survey
const PainelTv = lazy(() => import("./pages/oc/PainelTv"));
const VerificarAso = lazy(() => import("./pages/oc/VerificarAso"));
const PesquisaPublica = lazy(() => import("./pages/oc/PesquisaPublica"));
const Indicadores = lazy(() => import("./pages/oc/Indicadores"));

/** The first screen after a door, loaded while the person types. Each import on its own (one expression with both made
 *  the build join their preloads, and the patient's door downloaded the psychologist's Home with its pieces). */
const DEPOIS_DA_PORTA = { portal: () => import("./pages/Portal"), home: () => import("./pages/Home") };

/** The clinic of the patient who used this browser, so their login is always their clinic's page, not Navid's. */
const CLINICA_PACIENTE = "navid:clinica-paciente";

interface Ctx { ov: Overview | null; pub: Pub | null; user: User | null; reloadOv: () => void; marca: Marca | null;
  cobranca?: boolean }   // the plan is charged (off in the test phase: no Plano tab)
const AppCtx = createContext<Ctx>({ ov: null, pub: null, user: null, reloadOv: () => {}, marca: null });
export const useApp = () => useContext(AppCtx);
/** What the person logged in may see: everything for the psychologist, the switches for a member of the team. */
export const useAcesso = () => acessoDe(useContext(AppCtx).user);

const guarda = (s: () => Storage) => ({
  get: (k: string) => { try { return s().getItem(k); } catch { return null; } },
  set: (k: string, v: string | null) => { try { if (v === null) s().removeItem(k); else s().setItem(k, v); } catch { /* private mode */ } },
});
const store = guarda(() => localStorage);
const aba = guarda(() => sessionStorage);   // this tab only
const LOGADO = "navid:logado";   // someone was logged in on this tab: an answer without them means the session ended
const VOLTAR = "navid:voltar";   // where they were, to go back after logging in again

/** The theme: the device's, unless the lamp picked the other one; for a patient, their psychologist's choice stands in
 *  for the device's. Picking what the default already is goes back to following it. public/tema.js applies the same
 *  before the first paint. */
function useTheme(padrao: "light" | "dark" | null) {
  const [escolhido, setEscolhido] = useState<string | null>(() => store.get("diva:tema"));
  const [sistema, setSistema] = useState(() => window.matchMedia("(prefers-color-scheme: dark)").matches);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const mudou = () => setSistema(mq.matches);
    mq.addEventListener("change", mudou);
    return () => mq.removeEventListener("change", mudou);
  }, []);
  const tema = escolhido === "dark" || escolhido === "light" ? escolhido : null;
  useEffect(() => {
    store.set("navid:tema-padrao", padrao);
    const t = tema ?? padrao;
    if (t) document.documentElement.dataset.theme = t;
    else delete document.documentElement.dataset.theme;
  }, [tema, padrao]);
  const base = padrao ?? (sistema ? "dark" : "light");
  const dark = (tema ?? base) === "dark";
  return { dark, toggle: () => { const t = dark ? "light" : "dark"; const guardar = t === base ? null : t; store.set("diva:tema", guardar); setEscolhido(guardar); } };
}

/** "Quinta-feira" and "15 de outubro", for the top bar. */
function hojeExtenso(agora: string): [string, string] {
  const d = new Date(agora.slice(0, 10) + "T12:00");
  const dia = DIAS[d.getDay()] + (d.getDay() >= 1 && d.getDay() <= 5 ? "-feira" : "");
  return [dia.charAt(0).toUpperCase() + dia.slice(1), `${d.getDate()} de ${MESES_LONGOS[d.getMonth()]}`];
}

/** A door with a notice from what just happened ("Você saiu", "Sua sessão terminou"), in the app's own notice, once. */
function Avisando({ aviso, visto, children }: { aviso: string | null; visto: () => void; children: ReactNode }) {
  return <ToastHost><Aviso msg={aviso} visto={visto} />{children}</ToastHost>;
}
function Aviso({ msg, visto }: { msg: string | null; visto: () => void }) {
  const toast = useToast();
  useEffect(() => { if (msg) { toast(msg); visto(); } }, [msg, toast, visto]);
  return null;
}

/** Who is here decides the screen: the invite page, the first account, the login, or the consultório. */
export default function App() {
  const loc = useLocation();
  const [st, setSt] = useState<AuthState | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const visto = useCallback(() => setAviso(null), []);
  const [expirou, setExpirou] = useState(false);
  const load = useCallback(() => {
    api.get<AuthState>("/auth/estado").then((d) => {
      if (d.user) { setExpirou(false); setAviso(null); }
      else if (aba.get(LOGADO)) {
        // the session ended under the person (another device logged everyone out, the password changed, it expired)
        aba.set(VOLTAR, location.pathname + location.search);
        setExpirou(true);
        setAviso("Sua sessão terminou. Entre de novo para continuar.");
      }
      aba.set(LOGADO, d.user ? "1" : null);
      setSt(d); setErr(null);
    }, (e: Error) => setErr(e.message));
  }, []);
  useEffect(() => {
    load();
    window.addEventListener("diva:auth", load);
    return () => window.removeEventListener("diva:auth", load);
  }, [load]);
  /** Logs out on purpose (no "session ended" afterwards) and goes to `para`. */
  const sair = useCallback((para: string | null, msg: string | null, depois?: () => void) => {
    aba.set(LOGADO, null);
    aba.set(VOLTAR, null);
    api.post("/auth/sair").catch(() => {}).finally(() => {
      limparRascunhos();
      setSt((x) => x && { ...x, user: null, admin: null, assinatura: null });
      depois?.();
      setAviso(msg);
      if (para) navigate(para, true, true);   // unsaved changes were asked about before leaving (logout)
      load();
    });
  }, [load]);
  const invite = loc.path.match(/^\/c\/([a-z0-9-]+)\/convite\/([A-Za-z0-9_-]+)/);
  const conviteEquipe = loc.path.match(/^\/c\/([a-z0-9-]+)\/equipe\/([A-Za-z0-9_-]+)/);
  const conviteEmpresa = loc.path.match(/^\/c\/([a-z0-9-]+)\/empresa\/([A-Za-z0-9_-]+)/);
  const painelTv = loc.path.match(/^\/c\/([a-z0-9-]+)\/painel\/([A-Za-z0-9_-]+)/);
  const verificarAso = loc.path.match(/^\/c\/([a-z0-9-]+)\/aso\/([A-Za-z0-9]+)/);
  const pesquisa = loc.path.match(/^\/c\/([a-z0-9-]+)\/pesquisa\/([A-Za-z0-9_-]+)/);
  const posts = loc.path.match(/^\/p\/([A-Za-z0-9_-]+)\/?$/);
  const pagina = loc.path.match(/^\/c\/([a-z0-9-]+)\/?$/);
  const paginaEntrar = loc.path.match(/^\/c\/([a-z0-9-]+)\/entrar\/?$/);  // the clinic's page, open on the login form
  const artigosC = loc.path.match(/^\/c\/([a-z0-9-]+)\/artigos(?:\/([a-z0-9-]+))?\/?$/);
  const artigosHost = loc.path.match(/^\/artigos(?:\/([a-z0-9-]+))?\/?$/);
  const publica = loc.path === "/sobre";
  const porta = loc.path === "/criar" || loc.path === "/entrar";  // logged in: a choice between going on and leaving
  // the patient's clinic is remembered for their next login; a psychologist or a member on this browser forgets it
  useEffect(() => {
    if (st?.user?.papel === "pac") store.set(CLINICA_PACIENTE, st.user.slug);
    else if (st?.user) store.set(CLINICA_PACIENTE, null);
  }, [st?.user?.papel, st?.user?.slug]);  // eslint-disable-line react-hooks/exhaustive-deps
  // logged in again after the session ended: back to where they were
  useEffect(() => {
    const voltar = st?.user ? aba.get(VOLTAR) : null;
    if (voltar) { aba.set(VOLTAR, null); navigate(voltar, true); }
  }, [st?.user]);
  // a logged-in person who lands on a public address goes to their consultório
  useEffect(() => { if (st?.user && publica) navigate(st.user.papel === "pac" ? "/paciente" : st.user.papel === "empresa" ? "/portal" : "/", true); }, [st, publica]);
  // an address inside the app opened without a session (a bookmark, a link sent, the session gone in another tab): the
  // login right there, never Navid's front page, and back to that address once logged in
  const naApp = !(pagina || artigosC || posts || invite || conviteEquipe || conviteEmpresa || paginaEntrar || artigosHost || publica || porta
    || painelTv || verificarAso || pesquisa
    || ["/", "/termos", "/privacidade", "/admin"].includes(loc.path));
  const aqui = loc.path + loc.search;  // the address this render saw (a redirect may already have replaced the bar's)
  useEffect(() => {
    if (st && !st.user && !st.admin && naApp && !aba.get(VOLTAR)) aba.set(VOLTAR, aqui);
  }, [st, naApp]);  // eslint-disable-line react-hooks/exhaustive-deps
  // creating a clinic or accepting an invite is a door of its own: an address remembered before it is not where it ends
  useEffect(() => { if (loc.path === "/criar" || invite || conviteEquipe || conviteEmpresa) aba.set(VOLTAR, null); }, [loc.path]);  // eslint-disable-line react-hooks/exhaustive-deps
  // on a door, while the person types: the first screen after it, so logging in doesn't wait for it
  const naPorta = !!st && !st.user && (loc.path === "/entrar" || expirou || naApp || !!paginaEntrar);
  useEffect(() => {
    if (!naPorta) return;
    const t = window.setTimeout(() => { void DEPOIS_DA_PORTA[paginaEntrar ? "portal" : "home"](); }, 1500);
    return () => window.clearTimeout(t);
  }, [naPorta, !!paginaEntrar]);  // eslint-disable-line react-hooks/exhaustive-deps
  // the consultório's page and its articles open for everyone, so they draw without waiting for who is here: the
  // psychologist previewing them logged in gets `logado` when the answer comes. Their windows ask in the app's own
  // question before closing over something typed (ToastHost)
  if (pagina) return <ToastHost><ConsultorioPage slug={pagina[1]} onDone={load} logado={st?.user ?? null} /></ToastHost>;
  if (artigosC) return <ToastHost><PaginaArtigos slug={artigosC[1]} artigo={artigosC[2]} logado={st?.user ?? null} onDone={load} /></ToastHost>;
  if (err && !st) return <div className="auth-wrap"><div className="card" role="alert" style={{ width: "min(520px, 100%)" }}><Vazio cena="sem-conexao" titulo="Não deu para abrir o Navid"
    acao={<button type="button" className="btn sm" onClick={load}>Tentar de novo</button>}>{err}</Vazio></div></div>;
  // the posts sent to the phone open without a login (a random link that lasts half an hour). The screens below load
  // on first use, under the one Suspense around the app (main.tsx)
  if (posts) return <PostsCelular token={posts[1]} />;
  // Navid Medicina do Trabalho's public pages: the same for anyone, logged in or not
  if (painelTv) return <PainelTv slug={painelTv[1]} token={painelTv[2]} />;
  if (verificarAso) return <VerificarAso slug={verificarAso[1]} codigo={verificarAso[2]} />;
  if (pesquisa) return <ToastHost><PesquisaPublica slug={pesquisa[1]} token={pesquisa[2]} /></ToastHost>;
  // Navid's Terms of Use and Privacy Policy: public, the same logged in or not
  if (loc.path === "/termos" || loc.path === "/privacidade") return <Legal pagina={loc.path === "/termos" ? "termos" : "privacidade"} />;
  if (!st) return null;
  if (invite) return <Invite slug={invite[1]} token={invite[2]} onDone={load} logado={st.user} />;
  if (conviteEquipe) return <ConviteEquipe slug={conviteEquipe[1]} token={conviteEquipe[2]} onDone={load} logado={st.user} />;
  // the invite to a client company's portal: the person creates the password and comes in (app/portal_empresa.py)
  // someone already logged in on this browser: going on as them, or leaving to accept the invite here
  if (conviteEmpresa) return st.user ? <JaConectado user={st.user} sair={() => sair(loc.path, null)} />
    : <ToastHost><ConviteEmpresa slug={conviteEmpresa[1]} token={conviteEmpresa[2]} onDone={load} /></ToastHost>;
  if (st.user && porta) return <JaConectado user={st.user} sair={() => sair("/entrar", null)} />;
  if (paginaEntrar) {
    // someone else logged in on this browser: going on as them, or leaving to log in here
    if (st.user) return <JaConectado user={st.user} sair={() => sair(null, null)} marca={st.user.slug === paginaEntrar[1] ? st.marca : null} />;
    return <Avisando aviso={aviso} visto={visto}><ConsultorioPage key="entrar" slug={paginaEntrar[1]} onDone={load} logado={null} entrar /></Avisando>;
  }
  if (st.host_slug && artigosHost) return <ToastHost><PaginaArtigos slug={st.host_slug} artigo={artigosHost[1]} logado={st.user} onDone={load} /></ToastHost>;
  // gustavodaniel.navid.com.br (or gustavodaniel.localhost): the consultório's own address opens its page
  if (!st.user && st.host_slug && loc.path === "/") return <ToastHost><ConsultorioPage slug={st.host_slug} onDone={load} logado={null} /></ToastHost>;
  // Navid's own team, logged in to the admin area only
  if (!st.user && st.admin) {
    // the admin state goes first, so the admin area is gone before the address changes (it would send it back to /admin)
    return <Admin sozinho sair={() => sair("/entrar", null, () => setSt((x) => x && { ...x, admin: null }))} />;
  }
  if (!st.user) {
    // a patient whose session ended (or who logged out) never sees Navid's door: back to their clinic's login. The app
    // installed on the phone opens at /?app=1, which is theirs too
    // the clinic named in the link (reminders carry ?c=), else the one remembered on this browser
    const doLink = loc.params.get("c");
    const clinica = (doLink && /^[a-z0-9-]{1,60}$/.test(doLink) ? doLink : null) ?? store.get(CLINICA_PACIENTE);
    const app = loc.params.get("app") === "1" || window.matchMedia("(display-mode: standalone)").matches;
    if (clinica && (loc.path === "/paciente" || loc.path.startsWith("/paciente/") || (loc.path === "/" && app))) return <Redirecionar para={`/c/${clinica}/entrar`} />;
    if (loc.path === "/criar") return <Setup onDone={load} codigo={st.codigo} sms={st.sms !== false} cobranca={!!st.cobranca} />;
    // /admin: an admin login that expired; anywhere in the app without a session (or the app on the phone), the login
    if (loc.path === "/entrar" || loc.path === "/admin" || expirou || naApp || app) return <Avisando aviso={aviso} visto={visto}><Login onDone={load} cobranca={!!st.cobranca} /></Avisando>;
    return <Landing cobranca={!!st.cobranca} />;
  }
  // a patient goes back to the consultório's own door; the psychologist and the team to the login
  const pac = st.user.papel === "pac";
  const logout = () => {
    const para = pac ? `/c/${st.user!.slug}/entrar` : "/entrar";
    void podeSair(para).then((ok) => { if (ok) sair(para, "Você saiu. Até a próxima."); });
  };
  // a link of another clinic (a patient of two): its session is not in this login, so say whose it is and how to get there
  const doLink = loc.params.get("c");
  if (pac && doLink && doLink !== st.user.slug && /^[a-z0-9-]{1,60}$/.test(doLink) && loc.path.startsWith("/paciente")) {
    const seguir = () => { const q = new URLSearchParams(loc.params); q.delete("c"); navigate(loc.path + (q.size ? `?${q}` : ""), true); };
    const aqui = loc.path + loc.search;
    return <OutraClinica slug={doLink} meu={st.user.slug} atual={st.marca?.nome_consultorio ?? ""} seguir={seguir}
      trocar={() => sair(`/c/${doLink}/entrar`, null, () => aba.set(VOLTAR, aqui))} />;
  }
  // a client company's login: its own portal, at /portal, with the clinic's look; leaving goes back to the clinic's door
  if (st.user.papel === "empresa") {
    // the company's people leave to Navid's own door (the same one their invite links to)
    const sairEmpresa = () => { void podeSair("/entrar").then((ok) => { if (ok) sair("/entrar", "Você saiu. Até a próxima."); }); };
    if (!loc.path.startsWith("/portal")) return <Redirecionar para="/portal" />;
    return <PortalEmpresa user={st.user} marca={st.marca} sair={sairEmpresa} />;
  }
  // the free month ended without a payment: the psychologist's area waits for the plan (patients keep coming in).
  // A team member whose own consultório is blocked still reaches the admin area
  if (st.user.papel === "psi" && st.assinatura?.status === "bloqueado") {
    if (st.admin && loc.path.startsWith("/admin")) return <Admin sozinho sair={logout} />;
    return <PlanoBloqueado assinatura={st.assinatura} sair={logout} admin={!!st.admin} />;
  }
  // a member of the team: the consultório paused, or the confidentiality term to accept before anything else
  if (st.user.papel === "equipe" && st.assinatura?.status === "bloqueado") return <EquipePausada user={st.user} psicologo={st.perfil?.nome ?? ""} sair={logout} />;
  if (st.user.papel === "equipe" && st.user.equipe?.termo_pendente) return <TermoEquipe user={st.user} marca={st.marca} onDone={load} sair={logout} />;
  return <Shell key={st.user.id} user={st.user} logout={logout} inicial={st.marca} admin={st.admin ?? null} assinatura={st.assinatura ?? null} />;
}

const TITULOS: [string, string][] = [["/empresas", "Empresas"], ["/colaboradores", "Colaboradores"], ["/atendimentos", "Atendimentos"],
  ["/sst", "Saúde e segurança do trabalho"], ["/esocial", "eSocial"], ["/guia", "Guia de medicina do trabalho"], ["/indicadores", "Indicadores"], ["/agenda", "Agenda"], ["/pacientes", "Pacientes"], ["/sala", "Sala de atendimento"], ["/importar", "Importar dados"],
  ["/financeiro", "Financeiro"], ["/gestao", "Gestão"], ["/automacoes", "Automações"], ["/configuracoes", "Configurações"], ["/admin", "Admin"], ["/abordagens", "Wiki das abordagens"], ["/divulgacao", "Divulgação"], ["/site", "Meu site"], ["/documento", "Documento"],
  ["/paciente/registros", "Registros"], ["/paciente/sessao", "Sessão"], ["/paciente/plano", "Plano de segurança"], ["/paciente/documentos", "Documentos"],
  ["/paciente/tarefas", "Tarefas"], ["/paciente/questionarios", "Questionários"], ["/paciente/pagamentos", "Pagamentos"], ["/paciente/conta", "Minha conta"], ["/paciente", "Início"]];

function Shell({ user, logout, inicial, admin, assinatura }: { user: User; logout: () => void; inicial: Marca | null; admin: string | null; assinatura: PlanoNavid | null }) {
  const loc = useLocation();
  const isPac = user.papel === "pac";
  const minePronto = useRef(false);
  const acesso = acessoDe(user);
  const pode = acesso.pode;
  // during a call the top bar needs little: it asks less often, and keeps what it has while the interval changes
  const { data: ov, reload: reloadOv } = useData<Overview>(isPac ? null : "/overview", loc.path.startsWith("/sala/") ? 120000 : 30000, true);
  // in the patient's call, nothing of the top bar changes: it does not ask again until the call is left (the session page
  // keeps the time going by itself); a first answer that failed (a weak signal) is asked again, never a page left loading
  const { data: mine } = useData<Pub>(isPac ? "/me" : null, loc.path.startsWith("/paciente/sessao/") ? (minePronto.current ? 0 : 5000) : 60000, true);
  if (mine) minePronto.current = true;
  const pub: Pub | null = isPac ? mine : ov ? { agora: ov.agora, perfil: ov.perfil } : null;
  // the consultório's own name, photo and colours, kept fresh as the psychologist edits them
  const marca: Marca | null = isPac ? mine?.marca ?? inicial : ov ? { ...(inicial ?? {} as Marca), ...ov.perfil,
    nome_consultorio: ov.perfil.nome_consultorio?.trim() || ov.perfil.nome || "Clínica", abordagens: inicial?.abordagens ?? [] } : inicial;
  const estiloKey = JSON.stringify(marca?.estilo ?? null);
  useEffect(() => { aplicarMarca(marca); }, [marca?.cor, marca?.cor_escura, estiloKey]);  // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => aplicarMarca(null), []);
  const [open, setOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(() => store.get("diva:menu") === "recolhido");
  // the patient sees the theme their psychologist chose, unless they picked one themselves
  const tp = marca?.estilo?.tema_paciente;
  const theme = useTheme(!isPac ? null : tp === "claro" ? "light" : tp === "escuro" ? "dark" : null);
  // the patient's screens are the patient's: the psychologist works only in their own area
  useEffect(() => { if (!isPac && (loc.path === "/paciente" || loc.path.startsWith("/paciente/"))) navigate("/", true); }, [isPac, loc.path]);
  useEffect(() => { if (isPac && !loc.path.startsWith("/paciente")) navigate("/paciente", true); }, [isPac, loc.path]);

  const pid = isPac ? user.patient_id : null;
  // the patient's menu follows their approach: no questionnaires in psicanálise, a dream diary in junguiana...
  const { data: esp } = useData<Espaco>(pid ? `/patients/${pid}/espaco` : null);
  const comTarefas = !esp || esp.recursos.tarefas || esp.tem_tarefas;
  const comQuest = !esp || esp.recursos.questionarios || esp.questionarios > 0;

  // the phone's menu is a window over the page (useJanela): the focus goes to its first link and stays inside, the page
  // behind stops, Esc or the veil close it and the focus goes back to the button that opened it. A link chosen in it
  // leaves the focus on the new screen instead
  const menuRef = useRef<HTMLDivElement>(null);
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
    // after useJanela gives the focus back: iOS Safari does not focus a tapped button, so useJanela saw only the page
    else abriu.current?.focus();
  }, [open]);

  let page: ReactNode;
  let titulo = TITULOS.find(([p]) => loc.path.startsWith(p))?.[1] ?? "Visão geral";
  const seg = loc.path.split("/").filter(Boolean);
  // a member's own account (password and the second step), also without the Configurações of the clinic
  const minhaConta = "/configuracoes?aba=seguranca";
  const configuracoes = !acesso.membro || pode("configuracoes") || pode("site") || pode("mensagens");
  if (seg[0] === "configuracoes" && !configuracoes) titulo = "Minha conta";
  if (!isPac && !areaPermitida(acesso, seg[0] ?? "")) {
    titulo = "Fora do seu acesso";
    page = (
      <div className="card"><Vazio cena="pagina-nao-encontrada" titulo="Essa área não faz parte do seu acesso"
        acao={<a className="btn primary" href="/" onClick={onLink("/")}>Ir para a visão geral</a>}>Se precisar dela para o seu trabalho, peça ao(à) responsável pela clínica.</Vazio></div>
    );
  } else if (isPac) {
    if (!pid) page = <div className="card"><Vazio cena="pagina-nao-encontrada" titulo="Este acesso não está ligado a um paciente">Fale com a clínica para receber um convite novo.</Vazio></div>;
    else if (["tarefas", "questionarios", "pagamentos", "plano"].includes(seg[1])) page = <PortalAba aba={seg[1] as AbaPortal} pid={pid} />;
    else if (seg[1] === "registros") page = <PortalAba key={loc.search} aba="registros" pid={pid} />;
    else if (seg[1] === "sessao" && numero(seg[2])) page = <Sessao key={seg[2]} pid={pid} aid={Number(seg[2])} />;
    else if (seg[1] === "sessao" && !seg[2]) page = <Redirecionar para="/paciente" />;  // reminders sent before they carried the session
    else if (seg[1] === "documentos" && numero(seg[2])) page = <Documento key={seg[2]} id={Number(seg[2])} voltar={() => navigate("/paciente/documentos")} />;
    else if (seg[1] === "documentos" && !seg[2]) page = <PortalAba aba="documentos" pid={pid} />;
    else if (seg[1] === "conta") page = <MinhaConta email={user.email} />;
    else if (seg.length === 1) page = <PortalAba aba="inicio" pid={pid} />;
    else {
      titulo = "Página não encontrada";
      page = (
        <div className="card"><Vazio cena="pagina-nao-encontrada" titulo="Esta página não existe"
          acao={<a className="btn primary" href="/paciente" onClick={onLink("/paciente")}>Ir para o início</a>}>O endereço pode ter mudado. O seu espaço continua no menu.</Vazio></div>
      );
    }
  } else if (seg[0] === "empresas" && numero(seg[1])) page = <EmpresaPage key={seg[1]} id={Number(seg[1])} />;
  else if (seg[0] === "empresas" && !seg[1]) page = <Empresas />;
  else if (seg[0] === "colaboradores" && numero(seg[1])) page = <ColaboradorPage key={seg[1]} id={Number(seg[1])} />;
  else if (seg[0] === "colaboradores" && !seg[1]) page = <Colaboradores />;
  else if (seg[0] === "atendimentos" && numero(seg[1])) page = <AtendimentoPage key={seg[1]} id={Number(seg[1])} />;
  else if (seg[0] === "atendimentos" && !seg[1]) page = <Atendimentos />;
  else if (seg[0] === "sst") page = <Sst />;
  else if (seg[0] === "esocial") page = <Esocial />;
  else if (seg[0] === "guia") page = <Guia />;
  else if (seg[0] === "indicadores") page = <Indicadores />;
  else if (seg[0] === "portal") page = <Redirecionar para="/" />;
  else if (seg[0] === "agenda") page = <Agenda />;
  // keyed by id: going from one patient or room to another must not carry the last one's notes along
  else if (seg[0] === "pacientes" && numero(seg[1])) page = <PatientPage key={seg[1]} id={Number(seg[1])} />;
  else if (seg[0] === "pacientes" && !seg[1]) page = <Patients />;
  else if (seg[0] === "sala" && numero(seg[1])) page = <Room key={seg[1]} id={Number(seg[1])} />;
  // tasks and questionnaires live inside each patient now; an old link lands on the patients
  else if (seg[0] === "tarefas") page = <Redirecionar para="/pacientes" />;
  else if (seg[0] === "financeiro") page = <Finance />;
  else if (seg[0] === "gestao") page = <Gestao />;
  else if (seg[0] === "automacoes") page = <Automations />;
  else if (seg[0] === "configuracoes") page = <Settings />;
  else if (seg[0] === "admin" && admin && !acesso.membro) page = <Admin />;
  else if (seg[0] === "abordagens" && seg[1]) page = <Wiki key={seg[1]} chave={seg[1]} />;
  else if (seg[0] === "abordagens") page = <Redirecionar para="/configuracoes?aba=abordagens" />;
  // Navid Medicina do Trabalho: the psychology posts are out of the menu; an old link goes to the clinic's site
  else if (seg[0] === "divulgacao") page = <Redirecionar para="/site" />;
  else if (seg[0] === "site") page = <MeuSite />;
  else if (seg[0] === "importar" && seg[1] === "sistema") page = <Migracao />;  // the psychology system's import, kept
  else if (seg[0] === "importar") page = <ImportarOc />;
  else if (seg[0] === "documento" && numero(seg[1])) page = <Documento key={seg[1]} id={Number(seg[1])} voltar={() => history.back()} />;
  else if (seg[0] === "inicio-psicologia") page = <Home />;
  else if (seg.length === 0) page = <PainelOc />;
  else {
    titulo = "Página não encontrada";
    page = (
      <div className="card"><Vazio cena="pagina-nao-encontrada" titulo="Esta página não existe"
        acao={<a className="btn primary" href="/" onClick={onLink("/")}>Ir para a visão geral</a>}>O endereço pode ter mudado. Tudo da clínica continua no menu.</Vazio></div>
    );
  }
  useEffect(() => { document.title = `${titulo} | ${marca?.nome_consultorio ?? "Navid"}`; }, [titulo, marca?.nome_consultorio]);

  const alertas = ov?.alertas.length ?? 0;
  const waiting = ov?.sala_espera ?? [];
  const nav = (to: string, label: string, icon: ReactNode | NomeIcone, on: boolean, extra?: ReactNode) => (
    <a className={`nav ${on ? "on" : ""}`} href={to} onClick={(e) => { onLink(to)(e); escolheu(); }} aria-current={on ? "page" : undefined} title={collapsed ? label : undefined}>
      {typeof icon === "string" ? <Icone nome={icon as NomeIcone} size={19} aceso={on} /> : icon}<span className="label">{label}</span>{extra}
    </a>
  );
  const tabs = (isPac
    ? [["/paciente", "Início", <HomeIcon size={20} />], ["/paciente/registros", "Registros", <NotebookPen size={20} />],
      comTarefas ? ["/paciente/tarefas", "Tarefas", <ListChecks size={20} />] : comQuest ? ["/paciente/questionarios", "Questionários", <ClipboardCheck size={20} />] : null,
      ["/paciente/pagamentos", "Pagar", <CreditCard size={20} />]].filter((x) => x !== null) as [string, string, ReactNode][]
    : ([["/", "Início", <Icone nome="visao-geral" size={20} />], ["/atendimentos", "Atendimentos", <Stethoscope size={20} />],
        ["/colaboradores", "Colaboradores", <Users size={20} />], ["/financeiro", "Financeiro", <Icone nome="financeiro" size={20} />]] as [string, string, ReactNode][])
      .filter(([to]) => areaPermitida(acesso, to.slice(1)) && (to !== "/financeiro" || pode("financeiro_ver")))
  ).map(([to, label, icon]) => ({ to, label, icon, on: to === "/" || to === "/paciente" ? loc.path === to : loc.path.startsWith(to) }));
  const naMais = !tabs.some((t) => t.on);   // a screen of the "Mais" menu

  return (
    <AppCtx.Provider value={{ ov, pub, user, reloadOv, marca, cobranca: !!assinatura?.cobranca }}>
      <ToastHost>
        <a className="skip" href="#conteudo">Pular para o conteúdo</a>
        <div className={`shell ${collapsed ? "collapsed" : ""}`}>
          {/* a div: the page's side column (complementary) that, open on the phone, is a window (dialog), which an <aside> may not be */}
          <div className={`side ${open ? "open" : ""}`} id="menu-lateral" aria-label="Menu" ref={menuRef} role={open ? "dialog" : "complementary"} aria-modal={open || undefined}>
            {isPac ? (
              <a className="lockup" href="/paciente" onClick={onLink("/paciente")}>{marca ? <Lockup m={marca} /> : <span className="logo"><Assinatura /></span>}</a>
            ) : (
              <>
                <a className="logo" href="/" onClick={onLink("/")} aria-label="Navid, visão geral"><Assinatura /><Simbolo /></a>
                <div className="workspace">
                  <b>{marca?.nome_consultorio ?? "Clínica"}</b>
                  {/* from the login's own data, so the line is there from the first frame (it used to push the menu down) */}
                  <span>{[marca?.nome && marca.nome !== marca.nome_consultorio ? marca.nome : "", marca?.crp ? `CRM ${marca.crp}` : ""].filter(Boolean).join(", ")}</span>
                </div>
              </>
            )}
            <nav className="nav-principal" aria-label="Principal">
              {isPac ? (
                <>
                  {nav("/paciente", "Início", <HomeIcon size={18} />, seg.length === 1)}
                  {nav("/paciente/registros", "Registros", <NotebookPen size={18} />, seg[1] === "registros")}
                  {/* the same count as the home and each page: Tarefas without the questionnaires, which count in Questionários */}
                  {comTarefas && nav("/paciente/tarefas", "Tarefas", <ListChecks size={18} />, seg[1] === "tarefas", esp?.tarefas ? <Conta n={esp.tarefas} texto="para fazer" /> : null)}
                  {comQuest && nav("/paciente/questionarios", "Questionários", <ClipboardCheck size={18} />, seg[1] === "questionarios", esp?.questionarios ? <Conta n={esp.questionarios} texto="para responder" /> : null)}
                  {nav("/paciente/pagamentos", "Pagamentos", <CreditCard size={18} />, seg[1] === "pagamentos")}
                  {esp?.tem_plano && nav("/paciente/plano", "Plano de segurança", <ShieldCheck size={18} />, seg[1] === "plano")}
                  {!!esp?.documentos && nav("/paciente/documentos", "Documentos", <FileText size={18} />, seg[1] === "documentos")}
                  {nav("/paciente/conta", "Minha conta", <UserRound size={18} />, seg[1] === "conta")}
                </>
              ) : (
                <>
                  {nav("/", "Visão geral", "visao-geral", seg.length === 0)}
                  {areaPermitida(acesso, "atendimentos") && nav("/atendimentos", "Atendimentos", <Stethoscope size={18} strokeWidth={1.6} />, seg[0] === "atendimentos")}
                  {areaPermitida(acesso, "empresas") && nav("/empresas", "Empresas", <Building2 size={18} strokeWidth={1.6} />, seg[0] === "empresas")}
                  {areaPermitida(acesso, "colaboradores") && nav("/colaboradores", "Colaboradores", <Users size={18} strokeWidth={1.6} />, seg[0] === "colaboradores")}
                  {areaPermitida(acesso, "sst") && nav("/sst", "SST: PGR e PCMSO", <HardHat size={18} strokeWidth={1.6} />, seg[0] === "sst")}
                  {areaPermitida(acesso, "esocial") && nav("/esocial", "eSocial", <FileCheck2 size={18} strokeWidth={1.6} />, seg[0] === "esocial")}
                  {areaPermitida(acesso, "indicadores") && nav("/indicadores", "Indicadores", <ChartColumn size={18} strokeWidth={1.6} />, seg[0] === "indicadores")}
                  {pode("financeiro_ver") && nav("/financeiro", "Financeiro", "financeiro", seg[0] === "financeiro")}
                  {(configuracoes || acesso.membro) && <div className="group">{configuracoes ? "Clínica" : "Você"}</div>}
                  {pode("site") && nav("/site", "Meu site", "meu-site", seg[0] === "site")}
                  {areaPermitida(acesso, "importar") && nav("/importar", "Importar dados", <FolderInput size={18} strokeWidth={1.6} />, seg[0] === "importar")}
                  {nav("/guia", "Guia NR e eSocial", <BookOpen size={18} strokeWidth={1.6} />, seg[0] === "guia")}
                  {configuracoes && nav("/configuracoes", "Configurações", "configuracoes", seg[0] === "configuracoes")}
                  {!configuracoes && nav(minhaConta, "Minha conta", <UserRound size={18} />, seg[0] === "configuracoes")}
                  {admin && !acesso.membro && nav("/admin", "Admin", <ShieldCheck size={18} />, seg[0] === "admin")}
                </>
              )}
            </nav>
            <div className="spacer" />
            <div className="who">
              {isPac ? <div className="col grow" style={{ gap: 0, minWidth: 0 }}><b className="ellipsis">{user.nome}</b><span className="ellipsis" title={user.email}>{user.email}</span></div> : acesso.membro ? (
                <a className="who-conta" href={minhaConta} onClick={(e) => { onLink(minhaConta)(e); escolheu(); }} title="Minha conta: senha e entrada em duas etapas">
                  <span className="retrato ini" style={{ width: 34, height: 34, fontSize: 14 }} aria-hidden>{(user.nome || "?")[0].toUpperCase()}</span>
                  <span className="col grow" style={{ gap: 0, minWidth: 0 }}><b className="ellipsis">{user.nome}</b><span className="ellipsis">{user.equipe?.funcao_nome}</span></span>
                </a>
              ) : (
                <>
                  {marca && <Retrato m={{ foto: marca.foto_psi || "", foto_tipo: "foto", nome_consultorio: ov?.perfil.nome || user.nome }} size={34} />}
                  <div className="col grow" style={{ gap: 0, minWidth: 0 }}><b className="ellipsis">{ov?.perfil.nome || user.nome}</b><span>Minha clínica</span></div>
                </>
              )}
              <button type="button" className="icon-btn sair" onClick={logout} title="Sair da conta" aria-label="Sair da conta"><LogOut size={16} /><span className="so-cel" aria-hidden>Sair</span></button>
            </div>
            {/* the single mention of the platform inside the app, without a link: logged in, Navid's address is this same app */}
            <div className="rodape"><span className="feito-com">Navid · Medicina do Trabalho</span></div>
            <button type="button" className="nav collapse-btn" aria-label={collapsed ? "Abrir o menu" : "Recolher o menu"} title={collapsed ? "Abrir o menu" : undefined}
              onClick={() => { const c = !collapsed; setCollapsed(c); store.set("diva:menu", c ? "recolhido" : null); }}>
              {collapsed ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}<span className="label">{collapsed ? "Abrir o menu" : "Recolher o menu"}</span>
            </button>
          </div>
          {open && <div className="drawer-bg" style={{ zIndex: 44 }} onClick={fecharMenu} />}
          <div className="main" inert={open || undefined}>
            <header className={`topbar ${waiting.length && !isPac ? "com-espera" : ""} ${isPac && seg.length === 1 ? "em-casa" : ""}`}>
              <button type="button" className="icon-btn menu-btn" onClick={abrirMenu} aria-label="Abrir o menu" aria-expanded={open} aria-controls="menu-lateral"><Menu size={20} /></button>
              {isPac ? (
                <>
                  {/* the patient's space is the clinic's: its name on the phone (where the menu is hidden), the page's on the computer */}
                  {marca && <a className="topo-clinica" href="/paciente" onClick={onLink("/paciente")}><Lockup m={marca} /></a>}
                  <span className="topo-titulo">{titulo}</span>
                </>
              ) : ov ? (
                <span className="hoje"><span className="hide-sm">{hojeExtenso(ov.agora)[0]}, </span><b>{hojeExtenso(ov.agora)[1]}</b><span className="hide-sm">. Medicina do trabalho</span></span>
              ) : <span className="hoje">&nbsp;</span>}
              <div className="grow" />
              {!isPac && waiting.map((w) => (
                <a key={w.id} className="wait-pill" href={`/sala/${w.id}`} onClick={onLink(`/sala/${w.id}`)}>
                  <i aria-hidden />{first(w.nome)} na sala de espera
                </a>
              ))}
              {/* on the phone, one short pill for everyone waiting: it opens the first one's room */}
              {!isPac && waiting.length > 0 && (
                <a className="wait-pill curta" href={`/sala/${waiting[0].id}`} onClick={onLink(`/sala/${waiting[0].id}`)}
                  aria-label={waiting.length === 1 ? `${first(waiting[0].nome)} está na sala de espera` : `${waiting.length} pacientes na sala de espera`}>
                  <i aria-hidden />{waiting.length === 1 ? `${first(waiting[0].nome)} chegou` : `${waiting.length} na sala`}
                </a>
              )}
              <button type="button" className="icon-btn" onClick={theme.toggle} aria-label={theme.dark ? "Acender a luz: tema claro" : "Apagar a luz: tema escuro"} title={theme.dark ? "Tema claro" : "Tema escuro"}>
                <Icone nome={theme.dark ? "abajur-apagado" : "abajur-aceso"} size={20} aceso={!theme.dark} />
              </button>
              {/* the patient's way out, in sight on every screen (the menu's own is behind "Mais" on the phone) */}
              {isPac && <button type="button" className="btn sm ghost topo-sair" onClick={logout} title="Sair da conta"><LogOut size={16} aria-hidden />Sair</button>}
              {!isPac && acesso.membro && (
                <a className="eu-equipe" href={minhaConta} onClick={onLink(minhaConta)} title={`Minha conta: ${user.nome}, ${user.equipe?.funcao_nome ?? ""}`}>
                  <b>{first(user.nome)}</b><span>{user.equipe?.funcao_nome}</span>
                </a>
              )}
              {!isPac && !acesso.membro && ov && marca && (
                <a className="eu" href="/configuracoes" onClick={onLink("/configuracoes")} title="Configurações"
                  aria-label={`${marca.foto_psi ? "" : `${iniciais(ov.perfil.nome || user.nome) || "C"}: `}Seus dados e a clínica`}>
                  <Retrato m={{ foto: marca.foto_psi || "", foto_tipo: "foto", nome_consultorio: ov.perfil.nome || user.nome }} size={34} />
                </a>
              )}
            </header>
            <main className="content" id="conteudo" tabIndex={-1}>
              {!isPac && !acesso.membro && <Suspense fallback={null}><AvisoPlano assinatura={assinatura} /></Suspense>}
              <Suspense fallback={<Loading />}>{page}</Suspense>
            </main>
          </div>
        </div>
        {!isPac && <Suspense fallback={null}><Secretaria /></Suspense>}
        {!(isPac && seg[1] === "sessao") && <nav className="bottom-nav" aria-label="Atalhos" inert={open || undefined}>
          {tabs.map(({ to, label, icon, on }) => (
            <a key={to} href={to} onClick={onLink(to)} aria-current={on ? "page" : undefined}>
              <span className="bn-ico">{icon}{to === "/" && alertas > 0 && <span className="bn-conta" aria-hidden>{alertas}</span>}</span>
              {label}{to === "/" && alertas > 0 && <span className="sr-only">, {plural(alertas, "alerta", "alertas")}</span>}
            </a>
          ))}
          <button type="button" onClick={abrirMenu} aria-expanded={open} aria-controls="menu-lateral" aria-current={naMais ? "page" : undefined}><MoreHorizontal size={20} />Mais</button>
        </nav>}
      </ToastHost>
    </AppCtx.Provider>
  );
}

/** The number beside a menu item, said with what it counts ("Tarefas, 3 para fazer"): a span takes no aria-label. */
function Conta({ n, texto, bad }: { n: number; texto: string; bad?: boolean }) {
  return <span className={`count ${bad ? "bad" : ""}`}><span aria-hidden>{n}</span><span className="sr-only">, {n} {texto}</span></span>;
}

/** An id in the address (/pacientes/12): anything else is a page that does not exist, not a request for /api/patients/NaN. */
const numero = (s?: string) => !!s && /^\d+$/.test(s);

/** An old address that moved: replaces it in the history and goes to the new one. */
function Redirecionar({ para }: { para: string }) {
  useEffect(() => { navigate(para, true); }, [para]);
  return null;
}
