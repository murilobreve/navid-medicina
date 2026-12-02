import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { CheckCircle2, CircleAlert, Info, WifiOff, X } from "lucide-react";
import { api, type ApiError } from "../lib/api";
import { definirPergunta, navigate, onLink, saidaGuardas } from "../lib/router";
import { CABECA, CAPACETE, VIEWBOX } from "../lib/mark";
import { initials, scaleMax } from "../lib/format";
import type { Status } from "../lib/types";
import { Cena, type NomeCena } from "./Desenhos";

/* ---------------------------------------------------------------- data */
// the answers on their way, by path: screens that ask for the same thing at the same time share one request. Only the
// loads of useData itself share (JUNTO: on opening, on the timer, after a save); a reload() called by a screen, often
// right after a save of its own, asks again
const emVoo = new Map<string, Promise<unknown>>();
const JUNTO = Symbol();

/** Tell every open screen the data changed (after a save): they fetch again. Its argument is ignored, so it can be a
 *  .then() callback. */
export const changed = () => recarregar();
/** After a save that touches only some data: the screens whose path starts with one of `caminhos` fetch again
 *  (["/pendencias", "/overview"]); without it, all of them. */
export function recarregar(caminhos?: string[]) {
  // an answer asked before the save may not have it: whoever asks next starts a new request
  for (const p of [...emVoo.keys()]) if (!caminhos || caminhos.some((c) => p.startsWith(c))) emVoo.delete(p);
  window.dispatchEvent(new CustomEvent<string[] | undefined>("diva:changed", { detail: caminhos }));
}

// each useData's reload and the HTTP status of its last error: an <ErrorBox retry={reload}> knows a 404 without being told
const statusDoErro = new WeakMap<() => void, number>();

/** Fetch a path and keep it fresh: again after any save, every `every` ms while the tab is visible,
 *  and once when the tab comes back. `keep` shows the previous answer while the next path loads
 *  (the agenda's weeks), instead of a blank "Carregando". `status`: the HTTP status of the error (404: gone). */
export function useData<T>(path: string | null, every = 0, keep = false) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<number | undefined>(undefined);
  const seq = useRef(0);
  const load = useCallback(function carregar(junto?: unknown) {
    if (!path) return;
    const n = ++seq.current;
    let pedido = junto === JUNTO ? emVoo.get(path) as Promise<T> | undefined : undefined;
    if (!pedido) {
      const novo: Promise<T> = api.get<T>(path).finally(() => { if (emVoo.get(path) === novo) emVoo.delete(path); });
      emVoo.set(path, novo);
      pedido = novo;
    }
    pedido.then(
      (d) => { if (n === seq.current) { setData(d); setError(null); setStatus(undefined); statusDoErro.delete(carregar); } },
      (e: ApiError) => {
        if (n !== seq.current) return;
        setError(e.message); setStatus(e.status);
        if (e.status) statusDoErro.set(carregar, e.status); else statusDoErro.delete(carregar);
      },
    );
  }, [path]);
  useEffect(() => {
    if (!keep) setData(null);
    setError(null);
    load(JUNTO);
    let stale = false;
    const tick = () => { if (document.hidden) stale = true; else load(JUNTO); };  // a hidden tab asks nothing
    const back = () => { if (!document.hidden && stale) { stale = false; load(JUNTO); } };
    const mudou = (e: Event) => { const c = (e as CustomEvent<string[] | undefined>).detail; if (!c || (path && c.some((x) => path.startsWith(x)))) load(JUNTO); };
    window.addEventListener("diva:changed", mudou);
    document.addEventListener("visibilitychange", back);
    const t = every ? window.setInterval(tick, every) : 0;
    return () => {
      seq.current++;  // an answer still on its way is for a screen that is gone
      window.removeEventListener("diva:changed", mudou);
      document.removeEventListener("visibilitychange", back);
      if (t) window.clearInterval(t);
    };
  }, [load, path, every, keep]);
  return { data, error, status, reload: load };
}

/* ---------------------------------------------------------------- toast */
/** `acao`: a button in the notice, such as "Desfazer". `foco`: the action came from the keyboard and what it acted on is
 *  gone, so the focus goes to the button (the notice stays while it has it) and, when the notice closes, to what `foco`
 *  returns (the next line of the list). */
export type AcaoToast = { rotulo: string; fazer: () => void; foco?: () => HTMLElement | null };
type ToastFn = (msg: string, err?: boolean, acao?: AcaoToast) => void;
const ToastCtx = createContext<ToastFn>(() => {});
export const useToast = () => useContext(ToastCtx);

/* ---------------------------------------------------------------- confirm */
/** A question before something that can't be undone. `digitar`: a word to type first ("APAGAR"), for what erases a lot. */
export type Pergunta = { titulo: string; texto?: ReactNode; confirmar?: string; cancelar?: string; perigo?: boolean; digitar?: string };
const ConfirmCtx = createContext<(p: Pergunta) => Promise<boolean>>(async () => false);
/** Asks in the app's own window (not the browser's): resolves true to go on. */
export const useConfirmar = () => useContext(ConfirmCtx);

function Confirmacao({ p, responder }: { p: Pergunta; responder: (sim: boolean) => void }) {
  const [txt, setTxt] = useState("");
  const pode = !p.digitar || txt.trim().toUpperCase() === p.digitar.toUpperCase();
  return (
    <Drawer centro pequeno title={p.titulo} onClose={() => responder(false)} footer={<>
      <button type="button" className="btn ghost" onClick={() => responder(false)}>{p.cancelar ?? "Cancelar"}</button>
      <button type="button" className={`btn ${p.perigo ? "perigo" : "primary"}`} disabled={!pode} onClick={() => responder(true)}>{p.confirmar ?? "Confirmar"}</button>
    </>}>
      {p.texto && (typeof p.texto === "string" ? <p style={{ margin: 0 }}>{p.texto}</p> : p.texto)}
      {p.digitar && (
        <div className="form" style={{ marginTop: p.texto ? 14 : 0 }}>
          <Field label={`Para confirmar, digite ${p.digitar}`}><input className="input" value={txt} onChange={(e) => setTxt(e.target.value)} autoFocus autoComplete="off" spellCheck={false} /></Field>
        </div>
      )}
    </Drawer>
  );
}

/* ---------------------------------------------------------------- tabs */
const FILEIRAS = '.toggle-row[role="tablist"], .tabs[role="tablist"]:not(.tabs-pac)';  // the patient's tabs do this themselves
const vistas = new WeakMap<Element, Element | null>();  // each row of tabs and the tab it last brought into view

/** Every row of tabs: the chosen tab comes into view when it changes (on a phone the row scrolls sideways), the faded
 *  edges (data-mais) show that there are more tabs before or after, and Tab stops only on the chosen tab or radio
 *  (the arrows walk the others). */
function ajustarAbas() {
  for (const el of document.querySelectorAll<HTMLElement>(FILEIRAS)) {
    const on = el.querySelector('[aria-selected="true"]');
    const rola = el.scrollWidth > el.clientWidth + 1;
    if (rola && on && vistas.get(el) !== on) {
      const r = on.getBoundingClientRect(), c = el.getBoundingClientRect();
      el.scrollLeft += r.left - c.left - (el.clientWidth - r.width) / 2;  // only the row scrolls, never the page
    }
    vistas.set(el, on);
    const mais = rola ? `${el.scrollLeft > 4 ? "esq" : ""} ${el.scrollLeft + el.clientWidth < el.scrollWidth - 4 ? "dir" : ""}`.trim() : "";
    if ((el.dataset.mais ?? "") !== mais) { if (mais) el.dataset.mais = mais; else delete el.dataset.mais; }
  }
  for (const g of document.querySelectorAll('[role="tablist"], [role="radiogroup"]')) {
    const itens = Array.from(g.querySelectorAll<HTMLElement>('[role="tab"], [role="radio"]'));
    const vez = itens.find((x) => (x.getAttribute("aria-selected") ?? x.getAttribute("aria-checked")) === "true" && !x.hasAttribute("disabled"))
      ?? itens.find((x) => !x.hasAttribute("disabled"));
    for (const x of itens) { const v = x === vez ? 0 : -1; if (x.tabIndex !== v) x.tabIndex = v; }
  }
}

/** Left and right (also up and down in a group of radios), Home and End move between the tabs or the radios of a group.
 *  A radio is chosen as it gets the focus; a tab waits for Enter or Space, since each one opens another screen. */
function setasNasAbas(e: KeyboardEvent) {
  const t = e.target as HTMLElement | null;
  const papel = t?.getAttribute?.("role");
  if (!t || (papel !== "tab" && papel !== "radio") || e.altKey || e.ctrlKey || e.metaKey) return;
  const grupo = t.closest(papel === "tab" ? '[role="tablist"]' : '[role="radiogroup"]');
  if (!grupo) return;
  const itens = Array.from(grupo.querySelectorAll<HTMLElement>(`[role="${papel}"]`)).filter((x) => !x.hasAttribute("disabled") && x.offsetParent !== null);
  const i = itens.indexOf(t);
  const passos: Record<string, number> = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: itens.length - 1, ...(papel === "radio" ? { ArrowDown: i + 1, ArrowUp: i - 1 } : {}) };
  if (i < 0 || !(e.key in passos)) return;
  e.preventDefault();
  const alvo = itens[(passos[e.key] + itens.length) % itens.length];
  alvo.focus();
  if (papel === "radio" && alvo.getAttribute("aria-checked") !== "true") alvo.click();
}

/** Watches the rows of tabs as screens change, once for the whole app however many ToastHosts are mounted. */
let vigias = 0, pararAbas = () => {};
function vigiarAbas() {
  if (!vigias++) pararAbas = instalarAbas();
  return () => { if (!--vigias) pararAbas(); };
}
function instalarAbas() {
  let pedido = 0;
  const logo = () => { if (!pedido) pedido = requestAnimationFrame(() => { pedido = 0; ajustarAbas(); }); };
  const rolou = (e: Event) => { if (e.target instanceof Element && e.target.matches(FILEIRAS)) logo(); };
  const obs = new MutationObserver(logo);
  obs.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["aria-selected", "aria-checked", "disabled"] });
  document.addEventListener("scroll", rolou, true);
  document.addEventListener("keydown", setasNasAbas);
  window.addEventListener("resize", logo);
  logo();
  return () => {
    obs.disconnect();
    cancelAnimationFrame(pedido);
    document.removeEventListener("scroll", rolou, true);
    document.removeEventListener("keydown", setasNasAbas);
    window.removeEventListener("resize", logo);
  };
}

/** No connection: a band at the top while the browser says it is offline or the server cannot be reached (lib/api), so
 *  what is on the screen is not taken for fresh. It goes away with the next answer from the server. */
function SemRede() {
  const [sem, setSem] = useState<"internet" | "navid" | null>(() => (navigator.onLine === false ? "internet" : null));
  useEffect(() => {
    const fora = () => setSem(navigator.onLine === false ? "internet" : "navid");
    const volta = () => setSem(null);
    window.addEventListener("offline", fora);
    window.addEventListener("online", volta);
    window.addEventListener("navid:sem-rede", fora);
    window.addEventListener("navid:com-rede", volta);
    return () => {
      window.removeEventListener("offline", fora);
      window.removeEventListener("online", volta);
      window.removeEventListener("navid:sem-rede", fora);
      window.removeEventListener("navid:com-rede", volta);
    };
  }, []);
  if (!sem) return null;
  return (
    <div className="sem-rede" role="status">
      <WifiOff size={15} aria-hidden />
      <span>{sem === "internet" ? "Você está sem internet." : "Sem conexão com o Navid."} O que aparece na tela pode estar desatualizado.</span>
    </div>
  );
}

/** The notices (toasts) and the confirmation window, for the whole app. */
export function ToastHost({ children }: { children: ReactNode }) {
  const [t, setT] = useState<{ msg: string; err: boolean; acao?: AcaoToast; k: number } | null>(null);
  const timer = useRef(0);
  const ate = useRef(0);  // when the notice goes away
  // the pointer or the focus on the notice holds it on the screen, with the time it had left
  const segura = useRef({ mouse: false, foco: false, resta: 0 });
  const contar = useCallback((ms: number) => {
    window.clearTimeout(timer.current);
    ate.current = Date.now() + ms;
    timer.current = window.setTimeout(() => setT(null), ms);
  }, []);
  const show = useCallback<ToastFn>((msg, err = false, acao) => {
    setT({ msg, err, acao, k: Date.now() });
    segura.current = { mouse: false, foco: false, resta: 0 };
    // long enough to read: about 60 ms a character, more for errors and for a notice with an action
    contar(Math.min(15000, Math.max(err ? 8000 : 4000, msg.length * 60, acao ? 8000 : 0)));
  }, [contar]);
  const segurar = (k: "mouse" | "foco", sim: boolean) => {
    const s = segura.current, antes = s.mouse || s.foco;
    s[k] = sim;
    if (antes === (s.mouse || s.foco)) return;
    if (sim) { window.clearTimeout(timer.current); s.resta = Math.max(0, ate.current - Date.now()); }
    else contar(Math.max(2500, s.resta));
  };
  useEffect(() => () => window.clearTimeout(timer.current), []);
  useEffect(vigiarAbas, []);
  const caixa = useRef<HTMLDivElement>(null);
  useEffect(() => { if (t?.acao?.foco) caixa.current?.querySelector<HTMLElement>(".toast-acao")?.focus(); }, [t]);
  // closed with the focus inside (the action, the X, Esc): the focus goes on to what the action named, never to the page's top
  const fechar = () => {
    const dentro = !!caixa.current?.contains(document.activeElement);
    const depois = t?.acao?.foco;
    setT(null);
    if (dentro) (depois?.() ?? document.getElementById("conteudo"))?.focus({ preventScroll: true });
  };
  const [perg, setPerg] = useState<{ p: Pergunta; r: (sim: boolean) => void } | null>(null);
  const aberta = useRef<((sim: boolean) => void) | null>(null);
  const confirmar = useCallback((p: Pergunta) => new Promise<boolean>((r) => {
    aberta.current?.(false);  // a second question replaces the first, which counts as "no"
    aberta.current = r;
    setPerg({ p, r });
  }), []);
  // leaving a screen with unsaved changes (by a link, the menu or Back) asks here too
  useEffect(() => definirPergunta((p) => confirmar(p ? { ...p, perigo: true } : { titulo: "Sair sem salvar?", texto: "O que você mudou nesta tela ainda não foi salvo e se perde se você sair agora.",
    confirmar: "Sair sem salvar", cancelar: "Continuar editando", perigo: true })), [confirmar]);
  useEffect(() => () => aberta.current?.(false), []);  // gone with a question open: it counts as "no", never left waiting
  return (
    <ToastCtx.Provider value={show}>
      <ConfirmCtx.Provider value={confirmar}>
        {children}
        {perg && <Confirmacao key={perg.p.titulo} p={perg.p} responder={(sim) => { aberta.current = null; perg.r(sim); setPerg(null); }} />}
        <SemRede />
        {t && (
          <div key={t.k} ref={caixa} className={`toast ${t.err ? "err" : ""}`} role={t.err ? "alert" : "status"}
            onPointerEnter={() => segurar("mouse", true)} onPointerLeave={() => segurar("mouse", false)}
            onFocus={() => segurar("foco", true)} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) segurar("foco", false); }}
            onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); fechar(); } }}>
            {t.err ? <CircleAlert size={17} /> : <CheckCircle2 size={17} />}
            <span>{t.msg}</span>
            {t.acao && <button type="button" className="toast-acao" onClick={() => { t.acao!.fazer(); fechar(); }}>{t.acao.rotulo}</button>}
            <button type="button" onClick={fechar} aria-label="Fechar aviso"><X size={14} /></button>
          </div>
        )}
      </ConfirmCtx.Provider>
    </ToastCtx.Provider>
  );
}

/** Unsaved changes on the screen: the browser asks before closing or reloading the tab, and the app before going to
 *  another screen, by a link or by Back (`tambemNaTela`: also before changing the address within this screen, such as
 *  another tab). */
export function useAvisoAoSair(sujo: boolean, tambemNaTela = false) {
  useEffect(() => {
    if (!sujo) return;
    const caminho = (u: string) => new URL(u, location.href).pathname;
    const guarda = (para: string, de: string) => tambemNaTela || caminho(para) !== caminho(de);
    const fechar = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    saidaGuardas.add(guarda);
    window.addEventListener("beforeunload", fechar);
    return () => { saidaGuardas.delete(guarda); window.removeEventListener("beforeunload", fechar); };
  }, [sujo, tambemNaTela]);
}

/** Run a save, report it, refresh the screens (`escopo`: only those, as in recarregar()). Returns the result or null on error.
 *  A second click while the first save is still on its way is ignored (no duplicate notes,
 *  tasks, patients or WhatsApp messages). */
export function useAction() {
  const toast = useToast();
  const busy = useRef(false);
  return useCallback(async <T,>(fn: () => Promise<T>, ok?: string, escopo?: string[]): Promise<T | null> => {
    if (busy.current) return null;
    busy.current = true;
    document.body.classList.add("salvando");
    try {
      const r = await fn();
      if (ok) toast(ok);
      recarregar(escopo);
      return r;
    } catch (e) {
      toast((e as Error).message, true);
      return null;
    } finally {
      busy.current = false;
      document.body.classList.remove("salvando");
    }
  }, [toast]);
}

/* ---------------------------------------------------------------- brand */
export function Seal({ className, size }: { className?: string; size?: number }) {
  return (
    <svg viewBox={VIEWBOX} className={className} width={size} height={size} role="img" aria-label="Navid">
      <circle cx={CABECA.cx} cy={CABECA.cy} r={CABECA.r} fill="currentColor" />
      {CAPACETE.map((d) => <path key={d} d={d} fillRule="evenodd" fill="var(--mark-dot)" />)}
    </svg>
  );
}

/* ---------------------------------------------------------------- pieces */
export function PageHead({ eyebrow, title, sub, children }: { eyebrow?: string; title: ReactNode; sub?: ReactNode; children?: ReactNode }) {
  return (
    <header className="page-h">
      <div className="t">
        {eyebrow && <span className="contexto">{eyebrow}</span>}
        <h1>{title}</h1>
        {sub && <span className="sub">{sub}</span>}
      </div>
      {children}
    </header>
  );
}

export function Kpi({ label, value, sub, lead, bad, href, onClick, hint }: {
  label: string; value: ReactNode; sub?: ReactNode; lead?: boolean; bad?: boolean; href?: string; onClick?: (e: React.MouseEvent) => void; hint?: string;
}) {
  const inner = (
    <>
      <span className="l">{label}{hint && <Hint text={hint} />}</span>
      <span className={`v num ${bad ? "bad" : ""}`}>{value}</span>
      {sub && <span className="s">{sub}</span>}
    </>
  );
  if (href) return <a className={`kpi ${lead ? "lead" : ""}`} href={href} onClick={onClick}>{inner}</a>;
  return <div className={`kpi ${lead ? "lead" : ""}`}>{inner}</div>;
}

/** An ⓘ that explains: the text shows in a bubble under it on hover, on keyboard focus and on a tap (a title would
 *  never show on a phone), and a screen reader reads it as the button's description. */
export function Hint({ text }: { text: string }) {
  const [onde, setOnde] = useState<{ x: number; y: number } | null>(null);
  const id = useId();
  const abrir = (el: HTMLElement) => {
    const r = el.getBoundingClientRect(), meio = Math.min(162, innerWidth / 2);  // half the bubble (300 px at most) and 12 px to the edge
    setOnde({ x: Math.min(Math.max(r.left + r.width / 2, meio), innerWidth - meio), y: r.bottom + 6 });
  };
  useEffect(() => {
    if (!onde) return;
    const fechar = () => setOnde(null);
    window.addEventListener("scroll", fechar, true);
    window.addEventListener("resize", fechar);
    return () => { window.removeEventListener("scroll", fechar, true); window.removeEventListener("resize", fechar); };
  }, [onde]);
  return (
    <span className="hint-i">
      <button type="button" aria-label="O que é isto?" aria-describedby={id} aria-expanded={!!onde}
        onClick={(e) => { e.preventDefault(); e.stopPropagation(); abrir(e.currentTarget); }}
        onPointerEnter={(e) => { if (e.pointerType === "mouse") abrir(e.currentTarget); }}
        onPointerLeave={(e) => { if (e.pointerType === "mouse") setOnde(null); }}
        onFocus={(e) => { if (e.currentTarget.matches(":focus-visible")) abrir(e.currentTarget); }} onBlur={() => setOnde(null)}
        onKeyDown={(e) => { if (e.key === "Escape" && onde) { e.stopPropagation(); setOnde(null); } }}>
        <Info size={13} />
      </button>
      <span role="tooltip" id={id} className="hint-bolha" hidden={!onde} style={onde ? { left: onde.x, top: onde.y } : undefined}>{text}</span>
    </span>
  );
}

export function Chip({ tone, children, dot }: { tone?: "ok" | "warn" | "bad" | "brand" | "outline"; children: ReactNode; dot?: boolean }) {
  return <span className={`chip ${tone ?? ""}`}>{dot && <i className="d" />}{children}</span>;
}

const STATUS: Record<Status, [string, "ok" | "warn" | "bad" | "brand" | "outline" | undefined]> = {
  agendada: ["A confirmar", "outline"],
  confirmada: ["Confirmada", "ok"],
  andamento: ["Em andamento", "brand"],
  realizada: ["Realizada", undefined],
  cancelada: ["Desmarcada", "bad"],
  faltou: ["Faltou", "warn"],
};
export function StatusChip({ s, primeira }: { s: Status; primeira?: number }) {
  const [label, tone] = STATUS[s];
  return (
    <span className="row" style={{ gap: 6 }}>
      {primeira ? <Chip tone="brand">Primeira sessão</Chip> : null}
      <Chip tone={tone} dot={s === "andamento"}>{label}</Chip>
    </span>
  );
}

export const CHARGE: Record<string, [string, "ok" | "warn" | "bad" | "outline"]> = {
  pago: ["Pago", "ok"], pendente: ["Pendente", "outline"], atrasado: ["Atrasado", "bad"], cancelada: ["Cancelada", "outline"],
};

export function Avatar({ nome, lg }: { nome: string; lg?: boolean }) {
  return <span className={`avatar ${lg ? "lg" : ""}`} aria-hidden>{initials(nome)}</span>;
}

/** A score line scaled to the patient's own range, so a fall from 16 to 10 reads as one; the brand dot is the latest answer. */
export function Spark({ points, tipo, w = 96, h = 28 }: { points: number[]; tipo: string; w?: number; h?: number }) {
  if (points.length < 2) return <span className="tiny faint" style={{ display: "inline-block", width: w }}>{points.length ? "1 resposta" : "sem respostas"}</span>;
  const lo = Math.max(0, Math.min(...points) - 2), hi = Math.min(scaleMax(tipo), Math.max(...points) + 2), pad = 4;
  const x = (i: number) => pad + (i * (w - 2 * pad)) / (points.length - 1);
  const y = (v: number) => h - pad - ((v - lo) / Math.max(1, hi - lo)) * (h - 2 * pad);
  const d = points.map((v, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join("");
  const last = points[points.length - 1];
  return (
    <svg className="spark" width={w} height={h} viewBox={`0 0 ${w} ${h}`} role="img" aria-label={`${tipo}: ${points.join(", ")}`}>
      {lo < 10 && hi > 10 && <line x1={pad} x2={w - pad} y1={y(10)} y2={y(10)} stroke="var(--line)" strokeDasharray="2 3" />}
      <path d={d} fill="none" stroke="var(--ink)" strokeWidth="1.6" strokeLinejoin="round" />
      <circle cx={x(points.length - 1)} cy={y(last)} r="3" fill="var(--brand)" stroke="var(--ink)" strokeWidth="1.2" />
    </svg>
  );
}

/* ---------------------------------------------------------------- drawer */
const abertas: number[] = [];  // the windows open now, newest last: Esc and Tab belong to the one on top
let ultimaJanela = 0;
const FOCAVEIS = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"]), [contenteditable="true"]';

/** What every window over the page does, while `aberta`: the focus goes in (unless a field inside already took it with
 *  autoFocus) and stays inside, Esc calls `aoEsc`, the page behind does not scroll, and on closing the focus goes back
 *  to what had it before (the button that opened it). Windows opened over others take turns: Esc and Tab belong to the
 *  one on top. For windows that are not a Drawer: the phone's menu, a picker over a form. */
export function useJanela(ref: React.RefObject<HTMLElement | null>, aoEsc: () => void, aberta = true) {
  // what had the focus before this window rendered: read now, since a field inside with autoFocus takes it before any effect runs
  const antes = useRef<HTMLElement | null>(null);
  const vista = useRef(false);
  if (aberta && !vista.current) antes.current = document.activeElement as HTMLElement | null;
  vista.current = aberta;
  // the latest aoEsc without re-running the effect: parents pass a new arrow on every render,
  // and re-running would pull the focus out of the field being typed in every time the data refreshes
  const esc = useRef(aoEsc);
  useEffect(() => { esc.current = aoEsc; });
  useEffect(() => {
    if (!aberta) return;
    const eu = ++ultimaJanela;
    abertas.push(eu);
    const prev = antes.current;
    if (!ref.current?.contains(document.activeElement)) ref.current?.focus();
    document.documentElement.classList.add("sem-rolar");
    const key = (e: KeyboardEvent) => {
      if (abertas[abertas.length - 1] !== eu || !ref.current) return;
      if (e.key === "Escape") { e.preventDefault(); esc.current(); return; }
      if (e.key !== "Tab") return;
      const ativo = document.activeElement as HTMLElement | null;
      if (ativo && !ref.current.contains(ativo) && ativo.closest('[role="dialog"]')) return;  // a window of its own on top (a picker)
      const itens = Array.from(ref.current.querySelectorAll<HTMLElement>(FOCAVEIS)).filter((el) => el.offsetParent !== null);
      if (!itens.length) { e.preventDefault(); return; }
      const i = ativo ? itens.indexOf(ativo) : -1;
      if (e.shiftKey && i <= 0) { e.preventDefault(); itens[itens.length - 1].focus(); }
      else if (!e.shiftKey && (i === -1 || i === itens.length - 1)) { e.preventDefault(); itens[0].focus(); }
    };
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("keydown", key);
      abertas.splice(abertas.indexOf(eu), 1);
      if (!abertas.length) document.documentElement.classList.remove("sem-rolar");
      if (prev?.isConnected) prev.focus();
    };
  }, [aberta, ref]);
}

/** A panel over the page: from the right side, or (`centro`) a window in the middle, for the longer forms (`pequeno`:
 *  a short question). The focus stays inside while it is open and the page behind does not scroll. `sujo`: something
 *  typed is not saved yet, so Esc, the backdrop and the X ask before throwing it away. */
export function Drawer({ title, sub, onClose, children, footer, centro, pequeno, sujo }: { title: ReactNode; sub?: ReactNode; onClose: () => void; children: ReactNode;
  footer?: ReactNode; centro?: boolean; pequeno?: boolean; sujo?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const tid = useId();
  const confirmar = useConfirmar();
  const close = useRef(onClose);
  const sujoAgora = useRef(sujo);
  useEffect(() => { close.current = onClose; sujoAgora.current = sujo; });
  const fechar = useRef(async () => {
    if (sujoAgora.current && !(await confirmar({ titulo: "Descartar o que foi escrito?", texto: "O que você digitou nesta janela ainda não foi salvo.",
      confirmar: "Descartar", cancelar: "Continuar escrevendo", perigo: true }))) return;
    close.current();
  });
  useJanela(ref, () => void fechar.current());
  return (
    <>
      <div className="drawer-bg" onClick={() => void fechar.current()} />
      <div className={`drawer ${centro ? "centro" : ""} ${pequeno ? "pequeno" : ""}`} role="dialog" aria-modal="true" aria-labelledby={tid} tabIndex={-1} ref={ref}>
        <div className="dh">
          <div className="t"><h2 className="h3" id={tid}>{title}</h2>{sub && (typeof sub === "string" ? <span className="small muted">{sub}</span> : sub)}</div>
          <button type="button" className="icon-btn" onClick={() => void fechar.current()} aria-label="Fechar"><X size={18} /></button>
        </div>
        <div className="db">{children}</div>
        {footer && <div className="df">{footer}</div>}
      </div>
    </>
  );
}

/** `obrigatorio`: the asterisk after the label (the form says below what it means). The hint describes the field
 *  (aria-describedby) instead of joining its name: a screen reader says "E-mail", then the hint. `ajuda`: an <Ajuda>
 *  (components/Ajuda) beside the label, for a field that needs explaining in plain words; the control is then named by
 *  the label's own words (aria-labelledby), never by the "O que é isto?" of the button. */
export function Field({ label, hint, children, obrigatorio, ajuda }: { label: string; hint?: string; children: ReactNode; obrigatorio?: boolean; ajuda?: ReactNode }) {
  const ref = useRef<HTMLLabelElement>(null);
  const dica = useId();
  const rotulo = useId();
  // the field may be any child (a password with its eye, a masked CPF): the first control inside gets the description
  useEffect(() => {
    const c = ref.current?.querySelector<HTMLElement>("input, select, textarea");
    if (!c) return;
    if (ajuda && !c.hasAttribute("aria-label")) c.setAttribute("aria-labelledby", rotulo);
    const ids = (c.getAttribute("aria-describedby") ?? "").split(" ").filter((x) => x && x !== dica);
    if (hint) ids.push(dica);
    if (ids.length) c.setAttribute("aria-describedby", ids.join(" "));
    else c.removeAttribute("aria-describedby");
  });
  return (
    <label className="field" ref={ref}>
      {ajuda ? <span className="com-ajuda"><span id={rotulo}>{label}</span>{obrigatorio && <i className="obrig" aria-hidden> *</i>}{ajuda}</span>
        : <span>{label}{obrigatorio && <i className="obrig" aria-hidden> *</i>}</span>}
      {children}
      {hint && <span className="hint" id={dica} aria-hidden>{hint}</span>}
    </label>
  );
}

/** Still blocks where the page will be: no spinner, no shimmer. */
export function Carregando() {
  return (
    <div className="carregando" aria-busy="true" aria-label="Carregando">
      <div className="bloco" style={{ height: 34, width: "34%", justifySelf: "center" }} />
      <div className="bloco" style={{ height: 14, width: "48%", justifySelf: "center", marginTop: -8 }} />
      <div className="bloco" style={{ height: 180 }} />
      <div className="bloco" style={{ height: 110 }} />
    </div>
  );
}
export const Loading = Carregando;

/** An empty place: the scene, one line, and the next step. */
export function Vazio({ cena, titulo, children, acao, compacto }: { cena: NomeCena; titulo: ReactNode; children?: ReactNode; acao?: ReactNode; compacto?: boolean }) {
  return (
    <div className={`vazio ${compacto ? "compacto" : ""}`}>
      <Cena nome={cena} />
      <b>{titulo}</b>
      {children && <p>{children}</p>}
      {acao}
    </div>
  );
}

/** A screen that did not load. A 404 or 422 (`status`, or the one useData saw when `retry` is its reload) means the thing
 *  is not there (an old or broken link), where trying again would never work: it offers the way back instead
 *  (`voltar`: the list it belongs to; without it, the previous screen). */
export function ErrorBox({ msg, retry, status, voltar }: { msg: string; retry?: () => void; status?: number; voltar?: { href: string; rotulo: string } }) {
  const st = status ?? (retry && statusDoErro.get(retry));
  if (st === 404 || st === 422) {
    const acao = voltar
      ? <a className="btn sm" href={voltar.href} onClick={onLink(voltar.href)}>{voltar.rotulo}</a>
      : <button type="button" className="btn sm" onClick={() => (history.length > 1 ? history.back() : navigate("/"))}>Voltar</button>;
    return (
      <div className="card" role="alert">
        <Vazio cena="pagina-nao-encontrada" titulo="Não encontramos o que você procurou" acao={acao}>{msg}</Vazio>
      </div>
    );
  }
  return (
    <div className="card" role="alert">
      <Vazio cena="sem-conexao" titulo="Não deu para carregar" acao={retry && <button type="button" className="btn sm" onClick={retry}>Tentar de novo</button>}>{msg}</Vazio>
    </div>
  );
}
