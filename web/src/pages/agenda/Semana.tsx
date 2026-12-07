/** The week: sessions, the psychologist's own events, blocks, the times held for requests from the site, and a
 *  "dia todo" strip with the money's dates (bills, entries, taxes) and holidays. Refreshes itself every minute and after
 *  any change. The week open goes in the address (?semana=), so a reload or Voltar comes back to it. */
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent, type KeyboardEvent, type ReactNode } from "react";
import { ArrowDownLeft, CalendarPlus, ChevronLeft, ChevronRight, Flag, Landmark, Lock, Plus, Sparkles, Wallet, X } from "lucide-react";
import { useAcesso, useApp } from "../../App";
import { DIAS, DIAS_CURTOS, dm, hm, isoDate, isoMin, monthName, parse, plural } from "../../lib/format";
import { navigate, onLink } from "../../lib/router";
import { ErrorBox, Field, Loading, StatusChip, useAction, useData, useToast } from "../../components/ui";
import type { Block, Horario, Marco, Melhores, PatientRow, SemanaAgenda, Waiting } from "../../lib/types";
import { BlockDrawer, NewSession, SessionDrawer } from "./Sessao";
import { EventoDrawer, IconeEvento } from "./Evento";
import { Motivos, marcarDaEspera, quandoTxt, reais, textoNovo, useLocal, type SessaoAgenda, type TextoNovo } from "./comum";

const HOUR = 56;
const SLOT = 30;                 // a free time on the grid: half an hour
const MAX_COLS = 3;              // side by side at most; more at the same time go under "+N"
const ESTREITO = 22;             // a missed or cancelled session beside live ones: a narrow strip
const ARRASTO = "text/x-navid-sessao";  // a session dragged onto a free time
const toMin = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
const pad = (n: number) => String(n).padStart(2, "0");
const hhmm = (m: number) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
const horaTxt = (m: number) => `${Math.floor(m / 60)}h${m % 60 ? pad(m % 60) : ""}`;

function monday(d: Date) {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
  return x;
}

type Mostrar = { sessoes: boolean; pessoais: boolean; financeiro: boolean };
type Menu = { ds: string; min: number | null; onde: "grade" | "lista" | "novo" };
type Opcao = "sessao" | "evento" | "bloquear" | "melhores";
/** Something with a time on a day's column: where it starts and ends (minutes), and how it draws itself there. */
type Item = { k: string; a: number; z: number; p?: number; morto?: boolean; titulo: string; abrir: () => void; el: (pos: CSSProperties, estreito: boolean, lado: string) => ReactNode };
type Posto = Item & { pos: CSSProperties; estreito: boolean; lado: string };

/** Items at the same time share the column's width (each gets col/n of it), as in any calendar. A missed or cancelled
 *  session doesn't take a column from live ones: beside them it is a narrow strip at the right. Over MAX_COLS live ones
 *  at once, the last column says "+N" and lists the rest. */
function arrumar(itens: Item[]): { postos: Posto[]; mais: { a: number; itens: Item[]; esq: string; larg: string }[] } {
  const ord = [...itens].sort((x, y) => x.a - y.a || (x.p ?? 1) - (y.p ?? 1) || (y.z - y.a) - (x.z - x.a));  // at the same time, sessions first
  const grupos: Item[][] = [];
  let fim = -1;
  for (const it of ord) {
    if (!grupos.length || it.a >= fim) grupos.push([]);
    grupos[grupos.length - 1].push(it);
    fim = Math.max(grupos[grupos.length - 1].length === 1 ? it.z : fim, it.z);
  }
  const colunas = (xs: Item[]) => {
    const fins: number[] = [];
    return xs.map((it) => {
      let c = fins.findIndex((e) => e <= it.a);
      if (c < 0) { c = fins.length; fins.push(it.z); } else fins[c] = it.z;
      return { it, c };
    });
  };
  const postos: Posto[] = [], mais: { a: number; itens: Item[]; esq: string; larg: string }[] = [];
  for (const g of grupos) {
    const vivos = colunas(g.filter((x) => !x.morto)), mortos = colunas(g.filter((x) => x.morto));
    const nv = vivos.length ? Math.max(...vivos.map((v) => v.c)) + 1 : 0;
    const nm = mortos.length ? Math.max(...mortos.map((v) => v.c)) + 1 : 0;
    const reserva = nv && nm ? nm * ESTREITO : 0;
    const n = Math.min(nv, MAX_COLS);
    const esq = (c: number, de: number) => `calc((100% - ${reserva}px) * ${c} / ${de} + 3px)`;
    const larg = (de: number) => `calc((100% - ${reserva}px) / ${de} - 6px)`;
    const escondidos: Item[] = [];
    for (const { it, c } of vivos) {
      if (nv > MAX_COLS && c >= MAX_COLS - 1) { escondidos.push(it); continue; }
      postos.push({ ...it, estreito: false, lado: n > 1 ? "lado" : "", pos: { left: esq(c, n), width: larg(n), right: "auto" } });
    }
    if (escondidos.length) mais.push({ a: Math.min(...escondidos.map((x) => x.a)), itens: escondidos, esq: esq(MAX_COLS - 1, n), larg: larg(n) });
    for (const { it, c } of mortos) {
      postos.push(reserva ? { ...it, estreito: true, lado: "", pos: { left: `calc(100% - ${reserva - c * ESTREITO}px)`, width: ESTREITO - 3, right: "auto" } }
        : { ...it, estreito: false, lado: nm > 1 ? "lado" : "", pos: { left: `calc(100% * ${c} / ${nm} + 3px)`, width: `calc(100% / ${nm} - 6px)`, right: "auto" } });
    }
  }
  return { postos, mais };
}

function IconeMarco({ m }: { m: Marco }) {
  if (m.tipo === "feriado") return <Flag size={12} aria-hidden />;
  if (m.tipo === "imposto") return <Landmark size={12} aria-hidden />;
  if (m.tipo === "entrada") return <ArrowDownLeft size={12} aria-hidden />;
  return <Wallet size={12} aria-hidden />;
}

/** The taxes by their usual short names; the whole title stays in the tip. */
const SIGLAS: [RegExp, string][] = [[/^DARF do Carnê-Leão/i, "DARF"], [/^INSS\b/, "INSS"], [/^DAS\b/, "DAS"], [/^Receita Saúde/i, "Receita Saúde"], [/^PIS e Cofins/i, "PIS e Cofins"]];

/** "Vence: DARF do Carnê-Leão de outubro" -> "DARF": short enough for a day's column (the whole one in the tip). */
function curto(titulo: string): string {
  const t = titulo.replace(/^(Vence|Imposto|Entra|Feriado):\s*/, "");
  const sigla = SIGLAS.find(([r]) => r.test(t));
  if (sigla) return sigla[1];
  if (t.length <= 18) return t;
  const corte = t.slice(3).search(/ de | - | \(|: |, /);
  if (corte >= 0 && corte + 3 <= 22) return t.slice(0, corte + 3);
  let out = "";
  for (const w of t.split(" ")) { if (`${out} ${w}`.trim().length > 18) break; out = `${out} ${w}`.trim(); }
  return out.replace(/ (de|do|da|dos|das|e|para)$/, "") || t.slice(0, 18);
}

function ChipMarco({ m, dia }: { m: Marco; dia?: string }) {
  const titulo = `${m.titulo}${m.valor != null ? `, ${reais(m.valor)}` : ""}. ${m.detalhe}`;
  const dentro = <><IconeMarco m={m} />{dia && <span className="d">{dia}</span>}<span className="t">{curto(m.titulo)}</span>{m.valor != null && <span className="v">{reais(m.valor)}</span>}</>;
  if (!m.link) return <span className={`ag-marco ${m.tipo}`} title={titulo}>{dentro}</span>;
  // named by what it shows; the whole title is the tip, which a screen reader reads after the name
  return <a className={`ag-marco ${m.tipo}`} href={m.link} onClick={onLink(m.link)} title={titulo}>{dentro}</a>;
}

const OPCOES: Record<Opcao, [string, ReactNode]> = {
  sessao: ["Sessão", <Plus key="s" size={14} aria-hidden />], evento: ["Evento", <CalendarPlus key="e" size={14} aria-hidden />],
  bloquear: ["Bloquear", <Lock key="b" size={14} aria-hidden />], melhores: ["Melhores horários", <Sparkles key="m" size={14} aria-hidden />],
};

/** "Sessão / Evento / Bloquear" where a free time was clicked (and, on a phone, everything the toolbar offers). */
function MenuMarcar({ opcoes = ["sessao", "evento", "bloquear"], onEscolher, onFechar, style }: { opcoes?: Opcao[]; onEscolher: (o: Opcao) => void; onFechar: () => void; style?: CSSProperties }) {
  const ref = useRef<HTMLDivElement>(null);
  const origem = useRef(document.activeElement as HTMLElement | null);  // what opened it: the focus goes back there
  useEffect(() => { ref.current?.querySelector("button")?.focus(); }, []);  // once: a refresh of the week doesn't pull the focus back
  useEffect(() => {
    const fora = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node) && !origem.current?.contains(e.target as Node)) onFechar(); };
    const tecla = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") { onFechar(); origem.current?.focus(); return; }
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      const itens = [...(ref.current?.querySelectorAll<HTMLButtonElement>("[role=menuitem]") ?? [])];
      const i = itens.indexOf(document.activeElement as HTMLButtonElement);
      if (!itens.length) return;
      e.preventDefault();
      itens[(i + (e.key === "ArrowDown" ? 1 : itens.length - 1)) % itens.length].focus();
    };
    document.addEventListener("mousedown", fora);
    document.addEventListener("keydown", tecla);
    return () => { document.removeEventListener("mousedown", fora); document.removeEventListener("keydown", tecla); };
  }, [onFechar]);
  return (
    <div className="ag-menu" role="menu" ref={ref} style={style}>
      {opcoes.map((o) => <button key={o} type="button" role="menuitem" onClick={() => onEscolher(o)}>{OPCOES[o][1]}{OPCOES[o][0]}</button>)}
    </div>
  );
}

/** "Melhores horários": for a patient, someone on the waiting list or anyone; the five best light up on the grid. */
function PainelMelhores({ semana, onFechar, onResultado, onMarcar }: { semana: string; onFechar: () => void; onResultado: (h: Horario[], passo: number) => void;
  onMarcar: (inicio: string, pid?: number, wid?: number, repetir?: number, frequencia?: string) => void }) {
  const { data: pts } = useData<PatientRow[]>("/patients");
  const { data: todos } = useData<Waiting[]>(useAcesso().pode("espera") ? "/waitlist" : null);
  const fila = todos?.filter((w) => w.tipo !== "recorrente");  // someone already in care is answered in Pedidos de horário
  const [quem, setQuem] = useState("");
  const [freq, setFreq] = useState<"" | "semanal" | "quinzenal">("");
  const q = new URLSearchParams({ n: "5", perto: semana });  // the week on screen (or today, when it is this one)
  if (quem.startsWith("p")) q.set("patient_id", quem.slice(1));
  if (quem.startsWith("w")) q.set("waitlist_id", quem.slice(1));
  if (freq) { q.set("recorrente", "true"); q.set("frequencia", freq); }
  const { data, error } = useData<Melhores>(`/agenda/melhores?${q}`);
  useEffect(() => { onResultado(data?.melhores ?? [], freq === "quinzenal" ? 14 : freq ? 7 : 0); }, [data]);  // eslint-disable-line react-hooks/exhaustive-deps
  const pid = quem.startsWith("p") ? Number(quem.slice(1)) : undefined;
  const wid = quem.startsWith("w") ? Number(quem.slice(1)) : undefined;
  return (
    <section className="card ag-painel" aria-labelledby="mh-t">
      <div className="card-h">
        <h2 className="h3" id="mh-t"><Sparkles size={16} aria-hidden /> Melhores horários</h2>
        <button type="button" className="icon-btn" onClick={onFechar} aria-label="Fechar os melhores horários"><X size={16} /></button>
      </div>
      <div className="ag-painel-campos">
        <Field label="Para quem">
          <select className="input" value={quem} onChange={(e) => {
            const f = pts?.find((p) => `p${p.id}` === e.target.value)?.frequencia;  // a fixed time starts at the patient's own frequency
            setQuem(e.target.value);
            if (freq && (f === "semanal" || f === "quinzenal")) setFreq(f);
          }}>
            <option value="">Qualquer pessoa</option>
            <optgroup label="Pacientes">{(pts ?? []).filter((p) => p.status === "ativo").map((p) => <option key={p.id} value={`p${p.id}`}>{p.nome}</option>)}</optgroup>
            {!!fila?.length && <optgroup label="Lista de espera">{fila.map((w) => <option key={w.id} value={`w${w.id}`}>{w.nome}</option>)}</optgroup>}
          </select>
        </Field>
        <div className="field">
          <span>Como</span>
          <div className="toggle-row" role="radiogroup" aria-label="Como">
            {([["", "Uma vez"], ["semanal", "Toda semana"], ["quinzenal", "A cada 15 dias"]] as const).map(([k, l]) => (
              <button key={k} type="button" role="radio" aria-checked={freq === k} className={`opt ${freq === k ? "on" : ""}`} onClick={() => setFreq(k)}>{l}</button>
            ))}
          </div>
        </div>
      </div>
      {error ? <p className="small ag-ruim">{error}</p> : !data ? <p className="small faint">Procurando.</p> : data.melhores.length === 0 ? (
        <p className="small muted">Nenhum horário livre {freq ? "fixo " : ""}nas próximas duas semanas{quem ? " dentro da disponibilidade" : ""}. As sugestões mostram quem poderia mudar de horário para abrir espaço.</p>
      ) : (
        <ol className="ag-melhores">
          {data.melhores.map((h, i) => (
            <li key={h.inicio}>
              <i className="rank" aria-hidden>{i + 1}</i>
              <div className="col grow" style={{ gap: 2 }}>
                <b>{freq && h.fixo ? `${h.fixo[0].toUpperCase()}${h.fixo.slice(1)}, a partir de ${dm(h.inicio)}` : quandoTxt(h.inicio)}</b>
                <Motivos h={h} compacto />
              </div>
              <button type="button" className="btn sm" onClick={() => onMarcar(h.inicio, pid, wid, freq ? 12 : undefined, freq || undefined)}>Marcar</button>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

export default function Semana({ semana, sessaoInicial, onResumo }: { semana?: string | null; sessaoInicial?: number | null; onResumo?: (r: SemanaAgenda["resumo"]) => void }) {
  const { ov } = useApp();
  const editar = useAcesso().pode("agenda_editar");  // a member of the team who only sees the agenda doesn't book
  const act = useAction();
  const toast = useToast();
  const now = ov?.agora ?? isoMin(new Date());
  const inicioSemana = isoDate(monday(parse(semana && /^\d{4}-\d{2}-\d{2}$/.test(semana) ? semana : now)));
  const start = useMemo(() => parse(inicioSemana), [inicioSemana]);
  const end = new Date(start); end.setDate(end.getDate() + 6);
  const path = `/agenda/semana?inicio=${inicioSemana}&fim=${isoDate(end)}`;
  const { data, error, reload } = useData<SemanaAgenda>(path, 60000, true);
  // the week asked for is still on its way: the previous one stays, faded, instead of a blank grid or wrong counts
  const [carregada, setCarregada] = useState<string | null>(null);
  useEffect(() => { if (data) { setCarregada(path); onResumo?.(data.resumo); } }, [data]);  // eslint-disable-line react-hooks/exhaustive-deps
  const carregando = !!data && carregada !== path;
  const [mostrar, setMostrar] = useLocal<Mostrar>("navid:agenda:mostrar", { sessoes: true, pessoais: true, financeiro: true });
  const [novo, setNovo] = useState<{ inicio: string; bloquear?: boolean; patientId?: number; repetir?: number; frequencia?: string } | null>(null);
  const [evento, setEvento] = useState<{ id?: number; inicio?: string; dia?: string } | null>(null);
  const texto = useRef<TextoNovo>(textoNovo());  // what was typed or chosen in a new entry (patient, Repetir, duration), while its windows switch; cleared on closing
  const [sel, setSel] = useState<number | null>(sessaoInicial ?? null);
  const [remarcarPara, setRemarcarPara] = useState<string | null>(null);  // a session dragged to a free time: its window opens on Remarcar
  const [soltar, setSoltar] = useState<string | null>(null);
  useEffect(() => { if (sessaoInicial) setSel(sessaoInicial); }, [sessaoInicial]);
  const [selBlock, setSelBlock] = useState<Block | null>(null);
  const [menu, setMenu] = useState<Menu | null>(null);
  const [mais, setMais] = useState<{ ds: string; a: number } | null>(null);
  const [painel, setPainel] = useState(false);
  const [destaque, setDestaque] = useState<{ h: Horario[]; passo: number }>({ h: [], passo: 0 });
  const [foco, setFoco] = useState<string | null>(null);  // the one free time the Tab key lands on; the arrows move from there
  const caixa = useRef<HTMLDivElement>(null);
  const [altura, setAltura] = useState<number | null>(null);
  const rolada = useRef<string | null>(null);
  const h = ov?.perfil.horarios;
  const today = now.slice(0, 10);
  const nowMin = toMin(now.slice(11, 16));
  const atual = inicioSemana === isoDate(monday(parse(now)));

  const irPara = (d: Date | null) => { setMenu(null); setMais(null); navigate(d && isoDate(monday(d)) !== isoDate(monday(parse(now))) ? `/agenda?semana=${isoDate(monday(d))}` : "/agenda", true); };
  const shift = (n: number) => { const d = new Date(start); d.setDate(d.getDate() + n); irPara(d); };
  const fecharSessao = () => { setSel(null); setRemarcarPara(null); if (sessaoInicial) navigate(atual ? "/agenda" : `/agenda?semana=${inicioSemana}`, true); };

  // ← and → change the week, T comes back to this one (not while typing, nor with a window open)
  useEffect(() => {
    const tecla = (e: globalThis.KeyboardEvent) => {
      const alvo = e.target as HTMLElement;
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || document.querySelector(".drawer") || alvo.closest("input, textarea, select, [contenteditable=true], .week, [role=menu]")) return;
      if (e.key === "ArrowLeft") shift(-7);
      else if (e.key === "ArrowRight") shift(7);
      else if (e.key === "t" || e.key === "T") irPara(null);
      else return;
      e.preventDefault();
    };
    document.addEventListener("keydown", tecla);
    return () => document.removeEventListener("keydown", tecla);
  });

  const eventosVis = useMemo(() => (mostrar.pessoais ? data?.eventos ?? [] : []), [data, mostrar.pessoais]);
  const marcosVis = useMemo(() => (data?.marcos ?? []).filter((m) => m.tipo === "feriado" || mostrar.financeiro), [data, mostrar.financeiro]);
  const sessoesVis = useMemo(() => (mostrar.sessoes ? (data?.sessoes ?? []) as SessaoAgenda[] : []), [data, mostrar.sessoes]);
  const days = useMemo(() => {
    const out: Date[] = [];
    for (let i = 0; i < 7; i++) {
      const d = new Date(start); d.setDate(d.getDate() + i);
      const ds = isoDate(d), wd = (d.getDay() + 6) % 7;
      // a day off opens a column only for something with a time, a block or a whole-day event (a bill alone goes above)
      const tem = sessoesVis.some((s) => s.inicio.slice(0, 10) === ds) || eventosVis.some((o) => (o.dia_todo ? o.inicio <= ds && o.fim >= ds : o.data === ds))
        || (data?.reservas ?? []).some((r) => r.inicio.slice(0, 10) === ds) || (data?.bloqueios ?? []).some((b) => b.inicio.slice(0, 10) <= ds && b.fim.slice(0, 10) >= ds);
      if ((h?.dias ?? [0, 1, 2, 3, 4]).includes(wd) || tem) out.push(d);
    }
    return out;
  }, [start, data, h, sessoesVis, eventosVis]);

  // the box of the grid down to the bottom of the window, from where it really starts: one scroll for the hours
  useLayoutEffect(() => {
    const medir = () => {
      const el = caixa.current;
      if (el) setAltura(Math.max(380, window.innerHeight - (el.getBoundingClientRect().top + window.scrollY) - 16));
    };
    medir();
    window.addEventListener("resize", medir);
    return () => window.removeEventListener("resize", medir);
  }, [!!data, painel]);

  // the first time a week shows: the hours scroll to now (this week) or to the first thing booked
  useEffect(() => {
    const el = caixa.current;
    if (!el || !data || !h || carregando || rolada.current === inicioSemana) return;
    rolada.current = inicioSemana;
    const ts = [...sessoesVis.map((s) => toMin(hm(s.inicio))), ...eventosVis.filter((o) => !o.dia_todo).map((o) => toMin(hm(o.inicio)))];
    const primeira = Math.floor(Math.min(toMin(h.inicio), ...ts) / 60) * 60;
    const hojeTrabalha = h.dias.includes((parse(today).getDay() + 6) % 7);
    const alvo = atual && hojeTrabalha && nowMin > toMin(h.inicio) && nowMin < toMin(h.fim) ? nowMin - 60 : Math.min(toMin(h.inicio), ...ts);
    el.scrollTop = Math.max(0, ((alvo - primeira) / 60) * HOUR - 8);
  }, [data, carregando, inicioSemana]);  // eslint-disable-line react-hooks/exhaustive-deps

  if (error && !data) return <ErrorBox msg={error} retry={reload} />;
  if (!ov || !data || !h) return <Loading />;
  const dur = ov.perfil.duracao || 50;
  const timedEv = eventosVis.filter((o) => !o.dia_todo);
  const times = [...sessoesVis.map((s) => toMin(hm(s.inicio))), ...timedEv.map((o) => toMin(hm(o.inicio)))];
  const first = Math.floor(Math.min(toMin(h.inicio), ...times) / 60) * 60;
  const last = Math.ceil(Math.max(toMin(h.fim), ...times.map((t) => t + 60)) / 60) * 60;
  const hours = Array.from({ length: (last - first) / 60 }, (_, i) => first / 60 + i);
  const top = (m: number) => ((m - first) / 60) * HOUR;
  const title = start.getMonth() === end.getMonth()
    ? `${start.getDate()} a ${end.getDate()} de ${monthName(start.getMonth())}`
    : `${start.getDate()} de ${monthName(start.getMonth())} a ${end.getDate()} de ${monthName(end.getMonth())}`;
  const count = data.sessoes.filter((s) => s.status !== "cancelada").length;
  const trabalha = (d: Date) => h.dias.includes((d.getDay() + 6) % 7);
  // the toolbar's buttons start in the week on screen: later today in this one (on a working day), or the first working day
  const proximo = (() => {
    if (!atual) {
      const d = new Date(start);
      for (let i = 0; i < 7 && !trabalha(d); i++) d.setDate(d.getDate() + 1);
      return `${isoDate(d)}T${h.inicio}`;
    }
    const hr = Math.ceil(nowMin / 60);
    if (trabalha(parse(today)) && hr * 60 + dur <= toMin(h.fim)) return `${today}T${pad(Math.max(hr, Number(h.inicio.slice(0, 2))))}:00`;
    const d = parse(today);
    for (let i = 1; i < 8; i++) { d.setDate(d.getDate() + 1); if (trabalha(d)) break; }
    return `${isoDate(d)}T${h.inicio}`;
  })();
  const escolher = (m: Menu, o: Opcao) => {
    const ini = `${m.ds}T${m.min === null ? "" : hhmm(m.min)}`;
    setMenu(null);
    if (o === "melhores") setPainel(true);
    else if (o === "evento") setEvento({ inicio: m.min === null ? `${m.ds}T09:00` : ini });
    else setNovo({ inicio: ini, bloquear: o === "bloquear" });
  };
  const marcarMelhor = async (inicio: string, pid?: number, wid?: number, repetir?: number, frequencia?: string) => {
    if (wid) await marcarDaEspera(act, toast, wid, inicio, repetir);  // a fixed time: the series (12), as the waiting list books it elsewhere
    else setNovo({ inicio, patientId: pid, repetir, frequencia });
  };
  const diasVis = new Set(days.map(isoDate));
  const allday = (ds: string) => marcosVis.filter((m) => m.data === ds);
  const alldayEv = (ds: string) => eventosVis.filter((o) => o.dia_todo && o.inicio <= ds && o.fim >= ds);
  const temAllday = days.some((d) => allday(isoDate(d)).length + alldayEv(isoDate(d)).length > 0);
  // the money's dates on a day off (no column): above the grid, with the day
  const marcosFora = marcosVis.filter((m) => m.tipo !== "feriado" && !diasVis.has(m.data));
  const selAppt = sel ? (data.sessoes as SessaoAgenda[]).find((s) => s.id === sel) : undefined;
  // a fixed time lights up on the weeks it repeats in (checked free for at least the next 4 repeats), not only the first
  const destaqueVis = !painel ? [] : destaque.h.flatMap((x, i) => {
    const dia0 = x.inicio.slice(0, 10);
    const alvo = days.map(isoDate).find((ds) => {
      const dif = Math.round((new Date(`${ds}T12:00`).getTime() - new Date(`${dia0}T12:00`).getTime()) / 86400000);
      return dif === 0 || (!!destaque.passo && dif > 0 && dif % destaque.passo === 0 && dif / destaque.passo < 4);
    });
    return alvo ? [{ ...x, inicio: `${alvo}T${x.inicio.slice(11, 16)}`, rank: i + 1 }] : [];
  });
  const mostrarOpc: [keyof Mostrar, string][] = [["sessoes", "Sessões"], ["pessoais", "Eventos"], ["financeiro", "Financeiro"]];

  // the blocks of a day: one over the whole day (vacation, a day off) is drawn under everything, not beside it
  const bloqueiosDoDia = (ds: string) => data.bloqueios.filter((b) => b.inicio.slice(0, 10) <= ds && b.fim.slice(0, 10) >= ds).map((b) => {
    const a = b.inicio.slice(0, 10) === ds ? toMin(hm(b.inicio)) : first, z = b.fim.slice(0, 10) === ds ? toMin(hm(b.fim)) : last;
    return { b, a, z, fundo: a <= Math.max(first, toMin(h.inicio)) && z >= Math.min(last, toMin(h.fim)) };
  });
  const periodoBloqueio = (b: Block) => (b.inicio.slice(0, 10) === b.fim.slice(0, 10) ? `${hm(b.inicio)} a ${hm(b.fim)}` : `${dm(b.inicio)} a ${dm(b.fim)}`);
  // what has a time on each day, laid out side by side when at the same time
  const itensDoDia = (ds: string): Item[] => [
    ...bloqueiosDoDia(ds).filter((x) => !x.fundo).map(({ b, a, z }): Item => {
      return { k: `b${b.id}`, a, z, titulo: `${b.motivo || "Bloqueado"}, ${periodoBloqueio(b)}`, abrir: () => setSelBlock(b), el: (pos, _e, lado) => (
        <button key={`b${b.id}`} type="button" className={`ev block ${lado}`} style={{ ...pos, top: top(a) + 2, height: Math.max(20, ((z - a) / 60) * HOUR - 4) }} onClick={() => setSelBlock(b)}
          title={lado ? `${b.motivo || "Bloqueado"}, ${periodoBloqueio(b)}` : undefined}>
          <b>{b.motivo || "Bloqueado"}</b>{" "}<span>{periodoBloqueio(b)}</span>
        </button>) };
    }),
    ...timedEv.filter((o) => o.data === ds).map((o): Item => {
      const a = toMin(hm(o.inicio)), z = o.fim.slice(0, 10) === ds ? toMin(hm(o.fim)) : last;
      const abrir = () => setEvento({ id: o.id, dia: o.data });
      if (!o.bloqueia) return { k: o.chave, a, z: a + 25, titulo: `${o.titulo}, ${hm(o.inicio)}`, abrir, el: (pos) => (
        <button key={o.chave} type="button" className={`ag-lembrete ${o.tipo}`} style={{ ...pos, top: top(a) + 2 }} onClick={abrir} title={`${o.titulo}, ${hm(o.inicio)}`}>
          <IconeEvento tipo={o.tipo} size={12} /><span>{hm(o.inicio)} {o.titulo}</span>
        </button>) };
      return { k: o.chave, a, z, titulo: `${o.titulo}, ${hm(o.inicio)} a ${hm(o.fim)}`, abrir, el: (pos, _e, lado) => (
        <button key={o.chave} type="button" className={`ev ag-evento ${o.tipo} ${lado}`} style={{ ...pos, top: top(a) + 2, height: Math.max(20, ((z - a) / 60) * HOUR - 4) }}
          onClick={abrir} aria-label={`${o.titulo}, ${hm(o.inicio)} a ${hm(o.fim)}`} title={lado ? `${o.titulo}, ${hm(o.inicio)} a ${hm(o.fim)}` : undefined}>
          <b><IconeEvento tipo={o.tipo} size={12} /><span className="t">{o.titulo}</span></b>{" "}<span>{hm(o.inicio)} a {hm(o.fim)}</span>
        </button>) };
    }),
    ...data.reservas.filter((r) => r.inicio.slice(0, 10) === ds).map((r): Item => {
      const a = toMin(hm(r.inicio));
      const abrir = () => navigate(`/agenda?aba=pedidos&p=${r.id}`);
      const primeiro = r.nome.split(" ")[0];
      // the name read out starts with what the button shows (WCAG's label in name); the whole name is in the tip
      return { k: `r${r.id}`, a, z: a + dur, titulo: `Pedido de ${r.nome}, ${hm(r.inicio)}`, abrir, el: (pos, _e, lado) => (
        <button key={`r${r.id}`} type="button" className={`ev ag-pedido ${lado}`} style={{ ...pos, top: top(a) + 2, height: (dur / 60) * HOUR - 4 }}
          onClick={abrir} aria-label={`Pedido de ${primeiro}, ${hm(r.inicio)}, reservado`} title={lado || primeiro !== r.nome ? `Pedido de ${r.nome}, ${hm(r.inicio)}, reservado` : undefined}>
          <b>Pedido de {primeiro}</b>{" "}<span>{hm(r.inicio)}, reservado</span>
        </button>) };
    }),
    ...sessoesVis.filter((s) => s.inicio.slice(0, 10) === ds).map((s): Item => {
      const a = toMin(hm(s.inicio));
      const nome = s.nome.split(" ").slice(0, 2).join(" ");
      const extra = s.sala_espera_em && ["agendada", "confirmada"].includes(s.status) ? ", na sala de espera" : s.primeira && s.status !== "realizada" ? ", primeira vez" : "";
      const morto = s.status === "cancelada" || s.status === "faltou";
      const rotulo = `${s.nome}, ${hm(s.inicio)}${morto ? `, ${s.status === "faltou" ? "faltou" : "desmarcada"}` : extra}`;
      const visto = (lado: string) => (lado ? s.nome.split(" ")[0] : nome);
      // read out: what the button shows, then what the strike-through means; a narrow one shows nothing and says it all
      const falado = (lado: string) => `${visto(lado)}, ${hm(s.inicio)}${extra}${morto ? `, ${s.status === "faltou" ? "faltou" : "desmarcada"}` : ""}`;
      const arrasta = editar && ["agendada", "confirmada"].includes(s.status) && !s.iniciada_em;
      return { k: `s${s.id}`, a, z: a + s.duracao, p: 0, morto, titulo: rotulo, abrir: () => setSel(s.id), el: (pos, estreito, lado) => (
        <button key={s.id} type="button" className={`ev ${s.status} ${estreito ? "estreito" : lado}`} style={{ ...pos, top: top(a) + 2, height: (s.duracao / 60) * HOUR - 4 }}
          onClick={() => setSel(s.id)} aria-label={estreito ? rotulo : falado(lado)} title={estreito || lado || nome !== s.nome ? rotulo : undefined} draggable={arrasta || undefined}
          onDragStart={arrasta ? (e) => { e.dataTransfer.setData(ARRASTO, String(s.id)); e.dataTransfer.effectAllowed = "move"; } : undefined}>
          <b>{visto(lado)}</b>{" "}<span>{hm(s.inicio)}{extra}</span>
        </button>) };
    }),
    ...destaqueVis.filter((x) => x.inicio.slice(0, 10) === ds).map((x): Item => {
      const a = toMin(hm(x.inicio));
      return { k: `m${x.inicio}`, a, z: a + dur, titulo: `Melhor horário ${x.rank}: ${hm(x.inicio)}`, abrir: () => setNovo({ inicio: x.inicio }), el: (pos, _e, lado) => (
        <button key={`m${x.inicio}`} type="button" className={`ev ag-sugerido ${lado}`} style={{ ...pos, top: top(a) + 2, height: (dur / 60) * HOUR - 4 }}
          onClick={() => setNovo({ inicio: x.inicio })} title={x.motivos.join(". ")}
          aria-label={`Melhor horário ${x.rank}: ${hm(x.inicio)}, ${x.motivos.join(". ") || "Horário livre"} (${quandoTxt(x.inicio)})`}>
          <b><i className="rank" aria-hidden>{x.rank}</i>{" "}{hm(x.inicio)}</b>{" "}<span>{x.motivos[0] ?? "Horário livre"}</span>
        </button>) };
    }),
  ];

  // the free half hours still ahead, for a click or the keyboard (none in the past, nor under a day's block: nothing to book there)
  const slotsDe = (ds: string) => {
    const fundos = bloqueiosDoDia(ds).filter((x) => x.fundo);
    const out: number[] = [];
    for (let m = first; m < last; m += SLOT) if (`${ds}T${hhmm(m)}` >= now && !fundos.some((x) => m >= x.a && m < x.z)) out.push(m);
    return out;
  };
  // the half hour under the pointer while a session is dragged (null: before now, where nothing moves to)
  const soltarEm = (e: DragEvent<HTMLDivElement>, ds: string) => {
    const r = e.currentTarget.getBoundingClientRect();
    const m = Math.min(last - SLOT, Math.max(first, first + Math.floor(((e.clientY - r.top) / HOUR) * 60 / SLOT) * SLOT));
    return `${ds}T${hhmm(m)}` >= now ? m : null;
  };
  const slots = new Map(days.map((d) => [isoDate(d), editar ? slotsDe(isoDate(d)) : []]));
  const chaves = [...slots.entries()].flatMap(([ds, ms]) => ms.map((m) => `${ds}|${m}`));
  const tabular = foco && chaves.includes(foco) ? foco : chaves[0] ?? null;
  const moverFoco = (e: KeyboardEvent<HTMLDivElement>) => {
    const alvo = (e.target as HTMLElement).dataset.slot;
    if (!alvo || !["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
    e.preventDefault();
    const [ds, m] = [alvo.split("|")[0], Number(alvo.split("|")[1])];
    const ordem = days.map(isoDate);
    let prox: string | undefined;
    if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      const ms = slots.get(ds) ?? [];
      const i = ms.indexOf(m) + (e.key === "ArrowDown" ? 1 : -1);
      if (ms[i] !== undefined) prox = `${ds}|${ms[i]}`;
    } else if (e.key === "Home" || e.key === "End") {
      const ms = slots.get(ds) ?? [];
      prox = `${ds}|${e.key === "Home" ? ms[0] : ms[ms.length - 1]}`;
    } else {
      for (let j = ordem.indexOf(ds) + (e.key === "ArrowRight" ? 1 : -1); j >= 0 && j < ordem.length; j += e.key === "ArrowRight" ? 1 : -1) {
        const ms = slots.get(ordem[j]) ?? [];
        if (!ms.length) continue;
        const perto = ms.reduce((x, y) => (Math.abs(y - m) < Math.abs(x - m) ? y : x));
        prox = `${ordem[j]}|${perto}`;
        break;
      }
    }
    if (prox) { setFoco(prox); caixa.current?.querySelector<HTMLButtonElement>(`[data-slot="${prox}"]`)?.focus(); }
  };

  const resumo = (data.resumo.sugestoes > 0 || data.resumo.pedidos > 0) && (
    <div className="row wrap ag-resumo">
      {data.resumo.pedidos > 0 && (
        <a className="ag-resumo-item" href="/agenda?aba=pedidos" onClick={onLink("/agenda?aba=pedidos")}>
          <b>{data.resumo.pedidos === 1 ? "1 pedido de horário" : `${data.resumo.pedidos} pedidos de horário`}</b><span>esperando resposta</span>
        </a>
      )}
      {data.resumo.sugestoes > 0 && (
        <a className="ag-resumo-item" href="/agenda?aba=sugestoes" onClick={onLink("/agenda?aba=sugestoes")} title={data.resumo.top.map((t) => t.titulo).join("; ")}>
          <b>{plural(data.resumo.sugestoes, "sugestão", "sugestões")}</b><span>para a agenda</span>
        </a>
      )}
    </div>
  );

  return (
    <>
      <div className="ag-barra">
        <div className="row semana-nav">
          <button type="button" className="icon-btn" onClick={() => shift(-7)} aria-label="Semana anterior" title="Semana anterior (←)"><ChevronLeft size={18} /></button>
          <b className="num" aria-live="polite">{title}</b>
          <button type="button" className="icon-btn" onClick={() => shift(7)} aria-label="Próxima semana" title="Próxima semana (→)"><ChevronRight size={18} /></button>
          {!atual && <button type="button" className="btn sm ghost" onClick={() => irPara(null)} title="Voltar para esta semana (T)">Hoje</button>}
          <span className="small muted">{carregando ? "Carregando" : count === 0 ? "Nenhuma sessão" : plural(count, "sessão", "sessões")}</span>
        </div>
        {editar && (
          <div className="row wrap ag-acoes">
            <button type="button" className={`btn ag-so-pc ${painel ? "on" : ""}`} aria-pressed={painel} onClick={() => setPainel(!painel)}><Sparkles size={15} />Melhores horários</button>
            <button type="button" className="btn ag-so-pc" onClick={() => setEvento({ inicio: proximo })}><CalendarPlus size={15} />Novo evento</button>
            <button type="button" className="btn ag-so-pc" onClick={() => setNovo({ inicio: proximo, bloquear: true })}><Lock size={15} />Bloquear horário</button>
            <button type="button" className="btn primary ag-so-pc" onClick={() => setNovo({ inicio: proximo })}><Plus size={16} />Nova sessão</button>
            <div className="ag-marcar ag-so-cel">
              <button type="button" className="btn primary" aria-haspopup="menu" aria-expanded={menu?.onde === "novo"} onClick={() => setMenu(menu?.onde === "novo" ? null : { ds: proximo.slice(0, 10), min: toMin(proximo.slice(11, 16)), onde: "novo" })}>
                <Plus size={16} />Novo</button>
              {menu?.onde === "novo" && <MenuMarcar opcoes={["sessao", "evento", "bloquear", "melhores"]} style={{ top: 48, right: 0 }} onFechar={() => setMenu(null)} onEscolher={(o) => escolher(menu, o)} />}
            </div>
          </div>
        )}
      </div>
      <div className="row wrap ag-filtro">
        <div className="row wrap" role="group" aria-label="Mostrar na agenda" style={{ gap: 6 }}>
          <span className="small muted">Mostrar:</span>
          {mostrarOpc.map(([k, l]) => (
            <label key={k} className={`ag-filtro-op ${mostrar[k] ? "on" : ""}`}>
              <input type="checkbox" checked={mostrar[k]} onChange={(e) => setMostrar({ ...mostrar, [k]: e.target.checked })} />{l}
            </label>
          ))}
        </div>
        {resumo}
      </div>
      {count === 0 && !eventosVis.length && !carregando && (
        <p className="note small ag-vazio">Nenhuma sessão nesta semana.{editar && <>
          <span className="ag-so-pc"> Clique num horário livre da grade para marcar, ou use Nova sessão.</span>
          <span className="ag-so-cel"> Toque em Marcar num dia, ou em Novo.</span></>}</p>
      )}
      {marcosFora.length > 0 && (
        <div className="row wrap ag-fora-dias">
          <span className="small muted">Em dia sem atendimento:</span>
          {marcosFora.map((m) => <ChipMarco key={m.chave} m={m} dia={`${DIAS_CURTOS[parse(m.data).getDay()]} ${Number(m.data.slice(8, 10))}`} />)}
        </div>
      )}

      <div className={`ag-corpo ${painel ? "com-painel" : ""}`}>
        <section className={`card flush week-wrap ${carregando ? "ag-carregando" : ""}`} aria-busy={carregando || undefined}>
          <div className="table-scroll" ref={caixa} style={{ maxHeight: altura ?? "calc(100vh - 230px)" }}>
            <div className="week" style={{ ["--days" as string]: days.length, ["--hour" as string]: `${HOUR}px` }} onKeyDown={moverFoco}>
              <div className="dayh" style={{ borderLeft: 0 }} />
              {days.map((d) => (
                <div key={isoDate(d)} className={`dayh ${isoDate(d) === today ? "today" : ""}`}>
                  <span className="muted">{DIAS_CURTOS[d.getDay()]}</span><b>{d.getDate()}</b>
                </div>
              ))}
              {temAllday && <>
                <div className="ag-diatodo-l">Dia todo</div>
                {days.map((d) => {
                  const ds = isoDate(d);
                  return (
                    <div key={`t${ds}`} className="ag-diatodo">
                      {alldayEv(ds).map((o) => (
                        <button key={o.chave} type="button" className={`ag-marco evento ${o.tipo}`} onClick={() => setEvento({ id: o.id, dia: ds })} title={o.titulo}>
                          <IconeEvento tipo={o.tipo} size={12} /><span className="t">{o.titulo}</span>
                        </button>
                      ))}
                      {allday(ds).map((m) => <ChipMarco key={m.chave} m={m} />)}
                    </div>
                  );
                })}
              </>}
              <div className="hours" style={{ height: hours.length * HOUR }}>
                {hours.map((hr, i) => <span key={hr} className={i === 0 ? "primeira" : ""} style={{ top: i * HOUR }}>{hr}h</span>)}
              </div>
              {days.map((d) => {
                const ds = isoDate(d);
                const working = trabalha(d);
                const feriado = data.marcos.find((m) => m.data === ds && m.tipo === "feriado");
                const { postos, mais: grupos } = arrumar(itensDoDia(ds));
                const fundos = bloqueiosDoDia(ds).filter((x) => x.fundo);
                return (
                  // a session dragged anywhere on the day, over another session, an event or a block too: the window
                  // opens on Remarcar and says what is there before confirming
                  <div key={ds} className={`daycol ${feriado ? "ag-feriado" : ""}`} style={{ height: hours.length * HOUR }}
                    onDragOver={(e) => {
                      if (!e.dataTransfer.types.includes(ARRASTO)) return;
                      const m = soltarEm(e, ds);
                      if (m === null) return;
                      e.preventDefault();
                      if (soltar !== `${ds}|${m}`) setSoltar(`${ds}|${m}`);
                    }}
                    onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setSoltar((x) => (x?.startsWith(`${ds}|`) ? null : x)); }}
                    onDrop={(e) => {
                      const id = Number(e.dataTransfer.getData(ARRASTO)), m = soltarEm(e, ds);
                      setSoltar(null);
                      if (id && m !== null) { e.preventDefault(); setRemarcarPara(`${ds}T${hhmm(m)}`); setSel(id); }
                    }}>
                    {!working && <div className="off" style={{ top: 0, height: hours.length * HOUR }} />}
                    {working && toMin(h.inicio) > first && <div className="off" style={{ top: 0, height: top(toMin(h.inicio)) }} />}
                    {working && toMin(h.fim) < last && <div className="off" style={{ top: top(toMin(h.fim)), height: top(last) - top(toMin(h.fim)) }} />}
                    {working && h.intervalo.length === 2 && <div className="off" style={{ top: top(toMin(h.intervalo[0])), height: ((toMin(h.intervalo[1]) - toMin(h.intervalo[0])) / 60) * HOUR }} />}
                    {(slots.get(ds) ?? []).map((m) => {
                      const k = `${ds}|${m}`;
                      return (
                        <button key={m} type="button" className="slot" data-slot={k} tabIndex={k === tabular ? 0 : -1} style={{ top: top(m), height: (SLOT / 60) * HOUR }} aria-haspopup="menu"
                          data-label={`Marcar ${horaTxt(m)}`} aria-label={`Marcar ${DIAS[d.getDay()]} ${dm(ds)} às ${horaTxt(m)}`}
                          onFocus={() => setFoco(k)} onClick={() => setMenu({ ds, min: m, onde: "grade" })}
 />
                      );
                    })}
                    {fundos.map(({ b, a, z }) => (
                      <button key={`b${b.id}`} type="button" className="ev block fundo" style={{ top: top(a), height: ((z - a) / 60) * HOUR }} onClick={() => setSelBlock(b)}
                        aria-label={`${b.motivo || "Bloqueado"}, ${periodoBloqueio(b)}`}>
                        <b>{b.motivo || "Bloqueado"}</b>{" "}<span>{periodoBloqueio(b)}</span>
                      </button>
                    ))}
                    {postos.map((p) => p.el(p.pos, p.estreito, p.lado))}
                    {soltar?.startsWith(`${ds}|`) && <div className="ag-soltar" aria-hidden style={{ top: top(Number(soltar.split("|")[1])), height: (SLOT / 60) * HOUR }}>
                      Remarcar para {horaTxt(Number(soltar.split("|")[1]))}</div>}
                    {grupos.map((g) => (
                      <button key={`mais${g.a}`} type="button" className="ag-mais-n" style={{ top: top(g.a) + 2, left: g.esq, width: g.larg }} aria-haspopup="menu"
                        aria-expanded={mais?.ds === ds && mais.a === g.a} onClick={() => setMais(mais?.ds === ds && mais.a === g.a ? null : { ds, a: g.a })}
                        aria-label={`Mais ${g.itens.length} nesse horário`}>+{g.itens.length}</button>
                    ))}
                    {grupos.filter((g) => mais?.ds === ds && mais.a === g.a).map((g) => (
                      <ListaMais key="lista" style={{ top: Math.min(top(g.a) + 30, hours.length * HOUR - 40 * g.itens.length - 10), right: 4 }} itens={g.itens} onFechar={() => setMais(null)} />
                    ))}
                    {ds === today && nowMin >= first && nowMin <= last && <div className="now-line" style={{ top: top(nowMin) }} aria-hidden />}
                    {menu?.onde === "grade" && menu.ds === ds && menu.min !== null && (
                      <MenuMarcar style={{ top: Math.min(top(menu.min) + 8, hours.length * HOUR - 120) }} onFechar={() => setMenu(null)} onEscolher={(o) => escolher(menu, o)} />
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </section>
        {painel && <PainelMelhores semana={inicioSemana} onFechar={() => setPainel(false)} onResultado={(x, passo) => setDestaque({ h: x, passo })} onMarcar={marcarMelhor} />}
      </div>

      <ListaDias days={days} hoje={today} atual={atual} agora={now} carregando={carregando} editar={editar} menu={menu} setMenu={setMenu} escolher={escolher}
        proximo={proximo} inicioDia={h.inicio} sessoes={sessoesVis} eventos={timedEv} data={data} alldayEv={alldayEv} allday={allday}
        onSessao={setSel} onEvento={(id, dia) => setEvento({ id, dia })} onBloqueio={setSelBlock} />

      <div className="legend ag-legenda">
        <span><i className="ag-leg-confirmada" />Confirmada</span>
        <span><i style={{ border: "1.5px dashed var(--ink)" }} />A confirmar</span>
        <span><i style={{ background: "var(--brand)" }} />Em andamento</span>
        <span><i className="ag-leg-realizada" />Realizada</span>
        <span><i className="ag-leg-riscada" />Faltou ou desmarcada</span>
        <span><i className="ag-leg pessoal" />Pessoal</span>
        <span><i className="ag-leg consultorio" />Da clínica</span>
        <span><i className="ag-leg pedido" />Pedido de horário</span>
        {painel && <span><i className="ag-leg sugerido" />Melhor horário</span>}
        <span><i className="ag-leg-fora" />Fora do horário ou bloqueado</span>
      </div>

      {novo && <NewSession inicio={novo.inicio} bloquear={novo.bloquear} patientId={novo.patientId} repetir={novo.repetir} frequencia={novo.frequencia} texto={texto}
        onClose={() => { setNovo(null); texto.current = textoNovo(); }} onEvento={(ini) => { setNovo(null); setEvento({ inicio: ini }); }} />}
      {evento && <EventoDrawer id={evento.id} inicio={evento.inicio} dia={evento.dia} texto={texto} onClose={() => { setEvento(null); texto.current = textoNovo(); }}
        onTrocar={(m, ini) => { setEvento(null); setNovo({ inicio: ini, bloquear: m === "bloqueio" }); }} />}
      {selAppt && <SessionDrawer key={`${selAppt.id}${remarcarPara ?? ""}`} appt={selAppt} now={now} remarcarPara={remarcarPara} onClose={fecharSessao} />}
      {selBlock && <BlockDrawer b={selBlock} onClose={() => setSelBlock(null)} />}
    </>
  );
}

/** What didn't fit side by side ("+N"): each one opens its own window. */
function ListaMais({ itens, onFechar, style }: { itens: Item[]; onFechar: () => void; style: CSSProperties }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { ref.current?.querySelector("button")?.focus(); }, []);
  useEffect(() => {
    const fora = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node) && !(e.target as HTMLElement).closest(".ag-mais-n")) onFechar(); };
    const tecla = (e: globalThis.KeyboardEvent) => { if (e.key === "Escape") onFechar(); };
    document.addEventListener("mousedown", fora);
    document.addEventListener("keydown", tecla);
    return () => { document.removeEventListener("mousedown", fora); document.removeEventListener("keydown", tecla); };
  }, [onFechar]);
  return (
    <div className="ag-menu ag-menu-mais" role="menu" ref={ref} style={style}>
      {itens.map((it) => <button key={it.k} type="button" role="menuitem" onClick={() => { onFechar(); it.abrir(); }}>{it.titulo}</button>)}
    </div>
  );
}

/** The phone: one card per day. In this week, the days already gone fold up at the top and today comes first. */
function ListaDias({ days, hoje, atual, agora, carregando, editar, menu, setMenu, escolher, proximo, inicioDia, sessoes, eventos, data, alldayEv, allday, onSessao, onEvento, onBloqueio }: {
  days: Date[]; hoje: string; atual: boolean; agora: string; carregando: boolean; editar: boolean; menu: Menu | null; setMenu: (m: Menu | null) => void;
  escolher: (m: Menu, o: Opcao) => void; proximo: string; inicioDia: string; sessoes: SessaoAgenda[]; eventos: SemanaAgenda["eventos"]; data: SemanaAgenda;
  alldayEv: (ds: string) => SemanaAgenda["eventos"]; allday: (ds: string) => Marco[]; onSessao: (id: number) => void; onEvento: (id: number, dia: string) => void; onBloqueio: (b: Block) => void }) {
  const cartao = (d: Date | null, ds: string) => {
    type Linha = { k: string; t: string; el: ReactNode };
    const linhas: Linha[] = [
      ...sessoes.filter((s) => s.inicio.slice(0, 10) === ds).map((s) => ({ k: `s${s.id}`, t: s.inicio, el: (
        <li key={`s${s.id}`} className={["realizada", "cancelada", "faltou"].includes(s.status) ? "done" : ""}>
          <button type="button" className="ag-linha" onClick={() => onSessao(s.id)}><span className="time">{hm(s.inicio)}</span><span className="grow ellipsis">{s.nome}</span><StatusChip s={s.status} /></button>
        </li>) })),
      ...eventos.filter((o) => o.data === ds).map((o) => ({ k: o.chave, t: o.inicio, el: (
        <li key={o.chave}>
          <button type="button" className="ag-linha" onClick={() => onEvento(o.id, o.data)}>
            <span className="time">{hm(o.inicio)}</span><span className={`ag-ponto ${o.tipo}`} aria-hidden /><span className="grow ellipsis">{o.titulo}</span>
            <span className="tiny muted">{o.bloqueia ? `até ${hm(o.fim)}` : "lembrete"}</span>
          </button>
        </li>) })),
      ...data.reservas.filter((r) => r.inicio.slice(0, 10) === ds).map((r) => ({ k: `r${r.id}`, t: r.inicio, el: (
        <li key={`r${r.id}`}>
          <button type="button" className="ag-linha" onClick={() => navigate(`/agenda?aba=pedidos&p=${r.id}`)}>
            <span className="time">{hm(r.inicio)}</span><span className="grow ellipsis">Pedido de {r.nome}</span><span className="chip outline ag-chip-pedido">Reservado</span>
          </button>
        </li>) })),
      ...data.bloqueios.filter((b) => b.inicio.slice(0, 10) <= ds && b.fim.slice(0, 10) >= ds).map((b) => ({ k: `b${b.id}`, t: b.inicio.slice(0, 10) === ds ? b.inicio : `${ds}T00:00`, el: (
        <li key={`b${b.id}`}>
          <button type="button" className="ag-linha" onClick={() => onBloqueio(b)}>
            <span className="time">{b.inicio.slice(0, 10) === ds ? hm(b.inicio) : ""}</span><Lock size={13} aria-hidden /><span className="grow ellipsis">{b.motivo || "Bloqueado"}</span>
            <span className="tiny muted">até {b.fim.slice(0, 10) === ds ? hm(b.fim) : dm(b.fim)}</span>
          </button>
        </li>) })),
    ].sort((a, b) => a.t.localeCompare(b.t));
    const chips = [...alldayEv(ds).map((o) => (
      <button key={o.chave} type="button" className={`ag-marco evento ${o.tipo}`} onClick={() => onEvento(o.id, ds)}><IconeEvento tipo={o.tipo} size={12} /><span className="t">{o.titulo}</span></button>
    )), ...allday(ds).map((m) => <ChipMarco key={m.chave} m={m} />)];
    const dd = d ?? parse(ds);
    const passou = ds < hoje;
    // a day gone has no time to suggest: the window asks for it (and records the session as done)
    const min = passou ? null : ds === hoje ? toMin(proximo.slice(0, 10) === hoje ? proximo.slice(11, 16) : agora.slice(11, 16)) : toMin(inicioDia);
    const vazio = linhas.length === 0 && chips.length === 0;
    return (
      <section key={ds} id={`dia-${ds}`} className={`card ag-dia ${vazio ? "ag-dia-vazio" : ""} ${ds === hoje ? "hoje" : ""}`}>
        <div className="card-h"><h2 className="h3">{DIAS[dd.getDay()]}, {dd.getDate()}{ds === hoje ? " (hoje)" : ""}</h2>
          {vazio && <span className="small muted grow">{d ? "Nada marcado." : "Dia de folga."}</span>}
          {editar && (
            <div className="ag-marcar">
              <button type="button" className="btn sm" aria-haspopup="menu" aria-expanded={menu?.onde === "lista" && menu.ds === ds}
                onClick={() => setMenu(menu?.onde === "lista" && menu.ds === ds ? null : { ds, min, onde: "lista" })}><Plus size={14} />Marcar</button>
              {menu?.onde === "lista" && menu.ds === ds && <MenuMarcar style={{ top: 48, right: 0 }} onFechar={() => setMenu(null)} onEscolher={(o) => escolher(menu, o)} />}
            </div>
          )}
        </div>
        {chips.length > 0 && <div className="ag-chips-dia">{chips}</div>}
        {linhas.length > 0 && <ul className="list">{linhas.map((l) => l.el)}</ul>}
      </section>
    );
  };
  const passados = atual ? days.filter((d) => isoDate(d) < hoje) : [];
  const resto = days.filter((d) => !passados.includes(d));
  const hojeFolga = atual && !days.some((d) => isoDate(d) === hoje);
  return (
    <div className={`daylist ${carregando ? "ag-carregando" : ""}`}>
      {passados.length > 0 && (
        <details className="card ag-passados">
          <summary>{passados.length === 1 ? "1 dia anterior desta semana" : `${passados.length} dias anteriores desta semana`}</summary>
          <div className="col" style={{ gap: 10 }}>{passados.map((d) => cartao(d, isoDate(d)))}</div>
        </details>
      )}
      {hojeFolga && cartao(null, hoje)}
      {resto.map((d) => cartao(d, isoDate(d)))}
    </div>
  );
}
