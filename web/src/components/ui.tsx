import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { CheckCircle2, CircleAlert, Info, X } from "lucide-react";
import { api } from "../lib/api";
import { saidaGuardas } from "../lib/router";
import { COUCH, CUSHION, VIEWBOX } from "../lib/mark";
import { initials, scaleMax } from "../lib/format";
import type { Status } from "../lib/types";
import { Cena, type NomeCena } from "./Desenhos";

/* ---------------------------------------------------------------- data */
/** Tell every open screen the data changed (after a save): they fetch again. */
export const changed = () => window.dispatchEvent(new Event("diva:changed"));

/** Fetch a path and keep it fresh: again after any save, every `every` ms while the tab is visible,
 *  and once when the tab comes back. `keep` shows the previous answer while the next path loads
 *  (the agenda's weeks), instead of a blank "Carregando". */
export function useData<T>(path: string | null, every = 0, keep = false) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);
  const load = useCallback(() => {
    if (!path) return;
    const n = ++seq.current;
    api.get<T>(path).then(
      (d) => { if (n === seq.current) { setData(d); setError(null); } },
      (e: Error) => { if (n === seq.current) setError(e.message); },
    );
  }, [path]);
  useEffect(() => {
    if (!keep) setData(null);
    setError(null);
    load();
    let stale = false;
    const tick = () => { if (document.hidden) stale = true; else load(); };  // a hidden tab asks nothing
    const back = () => { if (!document.hidden && stale) { stale = false; load(); } };
    window.addEventListener("diva:changed", load);
    document.addEventListener("visibilitychange", back);
    const t = every ? window.setInterval(tick, every) : 0;
    return () => {
      seq.current++;  // an answer still on its way is for a screen that is gone
      window.removeEventListener("diva:changed", load);
      document.removeEventListener("visibilitychange", back);
      if (t) window.clearInterval(t);
    };
  }, [load, every, keep]);
  return { data, error, reload: load };
}

/* ---------------------------------------------------------------- toast */
/** `acao`: a button in the notice, such as "Desfazer". */
export type AcaoToast = { rotulo: string; fazer: () => void };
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

/** The notices (toasts) and the confirmation window, for the whole app. */
export function ToastHost({ children }: { children: ReactNode }) {
  const [t, setT] = useState<{ msg: string; err: boolean; acao?: AcaoToast; k: number } | null>(null);
  const timer = useRef(0);
  const show = useCallback<ToastFn>((msg, err = false, acao) => {
    window.clearTimeout(timer.current);
    setT({ msg, err, acao, k: Date.now() });
    // long enough to read: about 60 ms a character, more for errors and for a notice with an action
    timer.current = window.setTimeout(() => setT(null), Math.min(12000, Math.max(err ? 6000 : 4000, msg.length * 60, acao ? 8000 : 0)));
  }, []);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const [perg, setPerg] = useState<{ p: Pergunta; r: (sim: boolean) => void } | null>(null);
  const aberta = useRef<((sim: boolean) => void) | null>(null);
  const confirmar = useCallback((p: Pergunta) => new Promise<boolean>((r) => {
    aberta.current?.(false);  // a second question replaces the first, which counts as "no"
    aberta.current = r;
    setPerg({ p, r });
  }), []);
  return (
    <ToastCtx.Provider value={show}>
      <ConfirmCtx.Provider value={confirmar}>
        {children}
        {perg && <Confirmacao key={perg.p.titulo} p={perg.p} responder={(sim) => { aberta.current = null; perg.r(sim); setPerg(null); }} />}
        {t && (
          <div key={t.k} className={`toast ${t.err ? "err" : ""}`} role={t.err ? "alert" : "status"}>
            {t.err ? <CircleAlert size={17} /> : <CheckCircle2 size={17} />}
            <span>{t.msg}</span>
            {t.acao && <button type="button" className="toast-acao" onClick={() => { t.acao!.fazer(); setT(null); }}>{t.acao.rotulo}</button>}
            <button type="button" onClick={() => setT(null)} aria-label="Fechar aviso"><X size={14} /></button>
          </div>
        )}
      </ConfirmCtx.Provider>
    </ToastCtx.Provider>
  );
}

/** Unsaved changes on the screen: the browser asks before closing or reloading the tab, and the app before going to
 *  another screen (`tambemNaTela`: also before changing the address within this screen, such as another tab). */
export function useAvisoAoSair(sujo: boolean, tambemNaTela = false) {
  useEffect(() => {
    if (!sujo) return;
    const guarda = (para: string) => tambemNaTela || new URL(para, location.href).pathname !== location.pathname;
    const fechar = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    saidaGuardas.add(guarda);
    window.addEventListener("beforeunload", fechar);
    return () => { saidaGuardas.delete(guarda); window.removeEventListener("beforeunload", fechar); };
  }, [sujo, tambemNaTela]);
}

/** Run a save, report it, refresh the screens. Returns the result or null on error.
 *  A second click while the first save is still on its way is ignored (no duplicate notes,
 *  tasks, patients or WhatsApp messages). */
export function useAction() {
  const toast = useToast();
  const busy = useRef(false);
  return useCallback(async <T,>(fn: () => Promise<T>, ok?: string): Promise<T | null> => {
    if (busy.current) return null;
    busy.current = true;
    document.body.classList.add("salvando");
    try {
      const r = await fn();
      if (ok) toast(ok);
      changed();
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
    <svg viewBox={VIEWBOX} className={className} width={size} height={size ? size * 0.6 : undefined} role="img" aria-label="Navid">
      <path d={COUCH} fill="currentColor" />
      <circle cx={CUSHION.cx} cy={CUSHION.cy} r={CUSHION.r} fill="var(--mark-dot, var(--brand))" />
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

export function Hint({ text }: { text: string }) {
  return (
    <span className="hint-i" title={text} aria-label={text} role="img" style={{ display: "inline-flex", color: "var(--faint)" }}>
      <Info size={13} />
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
      {primeira ? <Chip tone="brand">Primeira vez</Chip> : null}
      <Chip tone={tone} dot={s === "andamento"}>{label}</Chip>
    </span>
  );
}

export const CHARGE: Record<string, [string, "ok" | "warn" | "bad" | "outline"]> = {
  pago: ["Pago", "ok"], pendente: ["Pendente", "warn"], atrasado: ["Atrasado", "bad"], cancelada: ["Cancelada", "outline"],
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

/** A panel over the page: from the right side, or (`centro`) a window in the middle, for the longer forms (`pequeno`:
 *  a short question). The focus stays inside while it is open and the page behind does not scroll. `sujo`: something
 *  typed is not saved yet, so Esc, the backdrop and the X ask before throwing it away. */
export function Drawer({ title, sub, onClose, children, footer, centro, pequeno, sujo }: { title: ReactNode; sub?: ReactNode; onClose: () => void; children: ReactNode;
  footer?: ReactNode; centro?: boolean; pequeno?: boolean; sujo?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const tid = useId();
  const confirmar = useConfirmar();
  // the latest onClose without re-running the effect: parents pass a new arrow on every render,
  // and re-running would pull the focus out of the field being typed in every time the data refreshes
  const close = useRef(onClose);
  const sujoAgora = useRef(sujo);
  useEffect(() => { close.current = onClose; sujoAgora.current = sujo; });
  const fechar = useRef(async () => {
    if (sujoAgora.current && !(await confirmar({ titulo: "Descartar o que foi escrito?", texto: "O que você digitou nesta janela ainda não foi salvo.",
      confirmar: "Descartar", cancelar: "Continuar escrevendo", perigo: true }))) return;
    close.current();
  });
  useEffect(() => {
    const eu = ++ultimaJanela;
    abertas.push(eu);
    const prev = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    document.documentElement.classList.add("sem-rolar");
    const key = (e: KeyboardEvent) => {
      if (abertas[abertas.length - 1] !== eu || !ref.current) return;
      if (e.key === "Escape") { e.preventDefault(); void fechar.current(); return; }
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
      prev?.focus?.();
    };
  }, []);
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

/** `obrigatorio`: the asterisk after the label (the form says below what it means). */
export function Field({ label, hint, children, obrigatorio }: { label: string; hint?: string; children: ReactNode; obrigatorio?: boolean }) {
  return <label className="field"><span>{label}{obrigatorio && <i className="obrig" aria-hidden> *</i>}</span>{children}{hint && <span className="hint">{hint}</span>}</label>;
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

export function ErrorBox({ msg, retry }: { msg: string; retry?: () => void }) {
  return (
    <div className="card" role="alert">
      <Vazio cena="sem-conexao" titulo="Não deu para carregar" acao={retry && <button type="button" className="btn sm" onClick={retry}>Tentar de novo</button>}>{msg}</Vazio>
    </div>
  );
}
