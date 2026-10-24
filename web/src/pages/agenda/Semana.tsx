/** The week: sessions, the psychologist's own events, blocks, the times held for requests from the site, and a
 *  "dia todo" strip with the money's dates (bills, entries, taxes) and holidays. Refreshes itself every 15 seconds. */
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDownLeft, CalendarPlus, ChevronLeft, ChevronRight, Flag, Landmark, Lock, Plus, Sparkles, Wallet, X } from "lucide-react";
import { useAcesso, useApp } from "../../App";
import { DIAS, DIAS_CURTOS, dm, hm, isoDate, isoMin, monthName, parse, plural } from "../../lib/format";
import { navigate, onLink } from "../../lib/router";
import { ErrorBox, Field, Loading, StatusChip, useAction, useData, useToast, Vazio } from "../../components/ui";
import type { Block, Horario, Marco, Melhores, PatientRow, SemanaAgenda, Waiting } from "../../lib/types";
import { BlockDrawer, NewSession, SessionDrawer } from "./Sessao";
import { EventoDrawer, IconeEvento } from "./Evento";
import { Motivos, marcarDaEspera, quandoTxt, reais, useLocal } from "./comum";

const HOUR = 56;
const toMin = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
const pad = (n: number) => String(n).padStart(2, "0");

function monday(d: Date) {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
  return x;
}

type Mostrar = { sessoes: boolean; pessoais: boolean; financeiro: boolean };
type Menu = { ds: string; hr: number; onde: "grade" | "lista" };

function IconeMarco({ m }: { m: Marco }) {
  if (m.tipo === "feriado") return <Flag size={12} aria-hidden />;
  if (m.tipo === "imposto") return <Landmark size={12} aria-hidden />;
  if (m.tipo === "entrada") return <ArrowDownLeft size={12} aria-hidden />;
  return <Wallet size={12} aria-hidden />;
}

function ChipMarco({ m }: { m: Marco }) {
  const titulo = `${m.titulo}${m.valor != null ? `, ${reais(m.valor)}` : ""}. ${m.detalhe}`;
  const dentro = <><IconeMarco m={m} /><span className="t">{m.titulo}</span>{m.valor != null && <span className="v">{reais(m.valor)}</span>}</>;
  if (!m.link) return <span className={`ag-marco ${m.tipo}`} title={titulo}>{dentro}</span>;
  return <a className={`ag-marco ${m.tipo}`} href={m.link} onClick={onLink(m.link)} title={titulo} aria-label={titulo}>{dentro}</a>;
}

/** "Sessão / Evento / Bloquear" where a free time was clicked. */
function MenuMarcar({ onEscolher, onFechar, style }: { onEscolher: (o: "sessao" | "evento" | "bloquear") => void; onFechar: () => void; style?: React.CSSProperties }) {
  const ref = useRef<HTMLDivElement>(null);
  const origem = useRef(document.activeElement as HTMLElement | null);  // the empty time that opened it: the focus goes back there
  useEffect(() => { ref.current?.querySelector("button")?.focus(); }, []);  // once: a refresh of the week doesn't pull the focus back
  useEffect(() => {
    const fora = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) onFechar(); };
    const tecla = (e: KeyboardEvent) => {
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
      <button type="button" role="menuitem" onClick={() => onEscolher("sessao")}><Plus size={14} aria-hidden />Sessão</button>
      <button type="button" role="menuitem" onClick={() => onEscolher("evento")}><CalendarPlus size={14} aria-hidden />Evento</button>
      <button type="button" role="menuitem" onClick={() => onEscolher("bloquear")}><Lock size={14} aria-hidden />Bloquear</button>
    </div>
  );
}

/** "Melhores horários": for a patient, someone on the waiting list or anyone; the five best light up on the grid. */
function PainelMelhores({ semana, onFechar, onResultado, onMarcar }: { semana: string; onFechar: () => void; onResultado: (h: Horario[], passo: number) => void; onMarcar: (inicio: string, pid?: number, wid?: number, repetir?: number) => void }) {
  const { data: pts } = useData<PatientRow[]>("/patients");
  const { data: todos } = useData<Waiting[]>("/waitlist");
  const fila = todos?.filter((w) => w.tipo !== "recorrente");  // someone already in care is answered in Pedidos do site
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
          <select className="input" value={quem} onChange={(e) => setQuem(e.target.value)}>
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
              <button type="button" className="btn sm" onClick={() => onMarcar(h.inicio, pid, wid, freq ? 12 : undefined)}>Marcar</button>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

export default function Semana({ semanaInicial, sessaoInicial }: { semanaInicial?: string | null; sessaoInicial?: number | null }) {
  const { ov } = useApp();
  const editar = useAcesso().pode("agenda_editar");  // a member of the team who only sees the agenda doesn't book
  const act = useAction();
  const toast = useToast();
  const now = ov?.agora ?? isoMin(new Date());
  const [start, setStart] = useState(() => monday(parse(semanaInicial || now)));
  const end = new Date(start); end.setDate(end.getDate() + 6);
  const { data, error, reload } = useData<SemanaAgenda>(`/agenda/semana?inicio=${isoDate(start)}&fim=${isoDate(end)}`, 15000, true);
  const [mostrar, setMostrar] = useLocal<Mostrar>("navid:agenda:mostrar", { sessoes: true, pessoais: true, financeiro: true });
  const [novo, setNovo] = useState<{ inicio: string; bloquear?: boolean; patientId?: number } | null>(null);
  const [evento, setEvento] = useState<{ id?: number; inicio?: string; dia?: string } | null>(null);
  const [sel, setSel] = useState<number | null>(sessaoInicial ?? null);
  const [selBlock, setSelBlock] = useState<Block | null>(null);
  const [menu, setMenu] = useState<Menu | null>(null);
  const [painel, setPainel] = useState(false);
  const [destaque, setDestaque] = useState<{ h: Horario[]; passo: number }>({ h: [], passo: 0 });
  const h = ov?.perfil.horarios;

  const eventosVis = useMemo(() => (mostrar.pessoais ? data?.eventos ?? [] : []), [data, mostrar.pessoais]);
  const marcosVis = useMemo(() => (data?.marcos ?? []).filter((m) => m.tipo === "feriado" || mostrar.financeiro), [data, mostrar.financeiro]);
  const sessoesVis = useMemo(() => (mostrar.sessoes ? data?.sessoes ?? [] : []), [data, mostrar.sessoes]);
  const days = useMemo(() => {
    const out: Date[] = [];
    for (let i = 0; i < 7; i++) {
      const d = new Date(start); d.setDate(d.getDate() + i);
      const ds = isoDate(d), wd = (d.getDay() + 6) % 7;
      const tem = sessoesVis.some((s) => s.inicio.slice(0, 10) === ds) || eventosVis.some((o) => o.data === ds && !o.dia_todo)
        || (data?.reservas ?? []).some((r) => r.inicio.slice(0, 10) === ds) || marcosVis.some((m) => m.data === ds && m.tipo !== "feriado");
      if ((h?.dias ?? [0, 1, 2, 3, 4]).includes(wd) || tem) out.push(d);
    }
    return out;
  }, [start, data, h, sessoesVis, eventosVis, marcosVis]);

  if (error && !data) return <ErrorBox msg={error} retry={reload} />;
  if (!ov || !data || !h) return <Loading />;
  const dur = ov.perfil.duracao || 50;
  const timedEv = eventosVis.filter((o) => !o.dia_todo);
  const times = [...sessoesVis.map((s) => toMin(hm(s.inicio))), ...timedEv.map((o) => toMin(hm(o.inicio)))];
  const first = Math.floor(Math.min(toMin(h.inicio), ...times) / 60) * 60;
  const last = Math.ceil(Math.max(toMin(h.fim), ...times.map((t) => t + 60)) / 60) * 60;
  const hours = Array.from({ length: (last - first) / 60 }, (_, i) => first / 60 + i);
  const top = (m: number) => ((m - first) / 60) * HOUR;
  const today = now.slice(0, 10);
  const nowMin = toMin(now.slice(11, 16));
  const title = start.getMonth() === end.getMonth()
    ? `${start.getDate()} a ${end.getDate()} de ${monthName(start.getMonth())}`
    : `${start.getDate()} de ${monthName(start.getMonth())} a ${end.getDate()} de ${monthName(end.getMonth())}`;
  const shift = (n: number) => { const d = new Date(start); d.setDate(d.getDate() + n); setStart(d); };
  const count = data.sessoes.filter((s) => s.status !== "cancelada").length;
  // the next sensible start for the toolbar's buttons: later today, or the next working day's first hour
  const proximo = (() => {
    const hr = Math.ceil(nowMin / 60);
    if (hr * 60 + dur <= toMin(h.fim)) return `${today}T${pad(Math.max(hr, Number(h.inicio.slice(0, 2))))}:00`;
    const d = parse(today);
    for (let i = 1; i < 8; i++) { d.setDate(d.getDate() + 1); if (h.dias.includes((d.getDay() + 6) % 7)) break; }
    return `${isoDate(d)}T${h.inicio}`;
  })();
  const escolher = (m: Menu, o: "sessao" | "evento" | "bloquear") => {
    const ini = `${m.ds}T${pad(m.hr)}:00`;
    setMenu(null);
    if (o === "evento") setEvento({ inicio: ini });
    else setNovo({ inicio: ini, bloquear: o === "bloquear" });
  };
  const marcarMelhor = async (inicio: string, pid?: number, wid?: number, repetir?: number) => {
    if (wid) await marcarDaEspera(act, toast, wid, inicio, repetir);  // a fixed time: the series (12), as the waiting list books it elsewhere
    else setNovo({ inicio, patientId: pid });
  };
  const allday = (ds: string) => [...marcosVis.filter((m) => m.data === ds)];
  const alldayEv = (ds: string) => eventosVis.filter((o) => o.dia_todo && o.inicio <= ds && o.fim >= ds);
  const temAllday = days.some((d) => allday(isoDate(d)).length + alldayEv(isoDate(d)).length > 0);
  const selAppt = sel ? data.sessoes.find((s) => s.id === sel) : undefined;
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

  return (
    <>
      <div className="ag-barra">
        <div className="row semana-nav">
          <button type="button" className="icon-btn" onClick={() => shift(-7)} aria-label="Semana anterior"><ChevronLeft size={18} /></button>
          <b className="num">{title}</b>
          <button type="button" className="icon-btn" onClick={() => shift(7)} aria-label="Próxima semana"><ChevronRight size={18} /></button>
          {isoDate(start) !== isoDate(monday(parse(now))) && <button type="button" className="btn sm ghost" onClick={() => setStart(monday(parse(now)))}>Esta semana</button>}
          <span className="small muted">{plural(count, "sessão", "sessões")}</span>
        </div>
        <div className="row wrap ag-acoes">
          {editar && <>
          <button type="button" className={`btn ${painel ? "on" : ""}`} aria-pressed={painel} onClick={() => setPainel(!painel)}><Sparkles size={15} />Melhores horários</button>
          <button type="button" className="btn" onClick={() => setEvento({ inicio: proximo })}><CalendarPlus size={15} />Novo evento</button>
          <button type="button" className="btn" onClick={() => setNovo({ inicio: proximo, bloquear: true })}><Lock size={15} />Bloquear horário</button>
          <button type="button" className="btn primary" onClick={() => setNovo({ inicio: proximo })}><Plus size={16} />Nova sessão</button>
          </>}
        </div>
      </div>
      <div className="row wrap ag-filtro" role="group" aria-label="Mostrar na agenda">
        <span className="small muted">Mostrar:</span>
        {mostrarOpc.map(([k, l]) => (
          <label key={k} className={`ag-filtro-op ${mostrar[k] ? "on" : ""}`}>
            <input type="checkbox" checked={mostrar[k]} onChange={(e) => setMostrar({ ...mostrar, [k]: e.target.checked })} />{l}
          </label>
        ))}
      </div>

      {(data.resumo.sugestoes > 0 || data.resumo.pedidos > 0) && (
        <div className="ag-resumo">
          {data.resumo.pedidos > 0 && (
            <a className="ag-resumo-item" href="/agenda?aba=pedidos" onClick={onLink("/agenda?aba=pedidos")}>
              <b>{data.resumo.pedidos === 1 ? "1 pedido do site" : `${data.resumo.pedidos} pedidos do site`}</b><span>esperando resposta</span>
            </a>
          )}
          {data.resumo.sugestoes > 0 && (
            <a className="ag-resumo-item" href="/agenda?aba=sugestoes" onClick={onLink("/agenda?aba=sugestoes")}>
              <b>{plural(data.resumo.sugestoes, "sugestão", "sugestões")}</b>
              <span className="ellipsis">{data.resumo.top.map((t) => t.titulo).join("; ")}</span>
            </a>
          )}
        </div>
      )}
      {painel && <PainelMelhores semana={isoDate(start)} onFechar={() => setPainel(false)} onResultado={(h, passo) => setDestaque({ h, passo })} onMarcar={marcarMelhor} />}
      {count === 0 && !eventosVis.length && <section className="card"><Vazio compacto cena="agenda" titulo="Semana sem sessões">Clique num horário livre da grade para marcar uma sessão ou um evento, ou use Nova sessão.</Vazio></section>}

      <section className="card flush week-wrap">
        <div className="table-scroll" style={{ maxHeight: "calc(100vh - 230px)" }}>
          <div className="week" style={{ ["--days" as string]: days.length, ["--hour" as string]: `${HOUR}px` }}>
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
                      <button key={o.chave} type="button" className={`ag-marco evento ${o.tipo}`} onClick={() => setEvento({ id: o.id, dia: o.data })} title={o.titulo}>
                        <IconeEvento tipo={o.tipo} size={12} /><span className="t">{o.titulo}</span>
                      </button>
                    ))}
                    {allday(ds).map((m) => <ChipMarco key={m.chave} m={m} />)}
                  </div>
                );
              })}
            </>}
            <div className="hours" style={{ height: hours.length * HOUR }}>
              {hours.map((hr, i) => i > 0 && <span key={hr} style={{ top: i * HOUR }}>{hr}h</span>)}
            </div>
            {days.map((d) => {
              const ds = isoDate(d);
              const wd = (d.getDay() + 6) % 7;
              const working = h.dias.includes(wd);
              const feriado = data.marcos.find((m) => m.data === ds && m.tipo === "feriado");
              return (
                <div key={ds} className={`daycol ${feriado ? "ag-feriado" : ""}`} style={{ height: hours.length * HOUR }}>
                  {!working && <div className="off" style={{ top: 0, height: hours.length * HOUR }} />}
                  {working && toMin(h.inicio) > first && <div className="off" style={{ top: 0, height: top(toMin(h.inicio)) }} />}
                  {working && toMin(h.fim) < last && <div className="off" style={{ top: top(toMin(h.fim)), height: top(last) - top(toMin(h.fim)) }} />}
                  {working && h.intervalo.length === 2 && <div className="off" style={{ top: top(toMin(h.intervalo[0])), height: ((toMin(h.intervalo[1]) - toMin(h.intervalo[0])) / 60) * HOUR }} />}
                  {editar && hours.map((hr) => (
                    <button key={hr} type="button" className="slot" style={{ top: (hr * 60 - first) / 60 * HOUR, height: HOUR }} aria-haspopup="menu"
                      data-label={`Marcar ${hr}h`} aria-label={`Marcar ${DIAS[d.getDay()]} ${dm(ds)} às ${hr}h`} onClick={() => setMenu({ ds, hr, onde: "grade" })} />
                  ))}
                  {data.bloqueios.filter((b) => b.inicio.slice(0, 10) <= ds && b.fim.slice(0, 10) >= ds).map((b) => {
                    const a = b.inicio.slice(0, 10) === ds ? toMin(hm(b.inicio)) : first;
                    const z = b.fim.slice(0, 10) === ds ? toMin(hm(b.fim)) : last;
                    return <button key={`b${b.id}`} type="button" className="ev block" style={{ top: top(a) + 2, height: Math.max(20, ((z - a) / 60) * HOUR - 4) }} onClick={() => setSelBlock(b)}>
                      <b>{b.motivo || "Bloqueado"}</b><span>{hm(b.inicio)} a {hm(b.fim)}</span>
                    </button>;
                  })}
                  {timedEv.filter((o) => o.data === ds && o.bloqueia).map((o) => {
                    const a = toMin(hm(o.inicio)), z = o.fim.slice(0, 10) === ds ? toMin(hm(o.fim)) : last;
                    return (
                      <button key={o.chave} type="button" className={`ev ag-evento ${o.tipo}`} style={{ top: top(a) + 2, height: Math.max(20, ((z - a) / 60) * HOUR - 4) }}
                        onClick={() => setEvento({ id: o.id, dia: o.data })} aria-label={`${o.titulo}, ${hm(o.inicio)} a ${hm(o.fim)}`}>
                        <b><IconeEvento tipo={o.tipo} size={12} /><span className="t">{o.titulo}</span></b><span>{hm(o.inicio)} a {hm(o.fim)}</span>
                      </button>
                    );
                  })}
                  {data.reservas.filter((r) => r.inicio.slice(0, 10) === ds).map((r) => (
                    <button key={`r${r.id}`} type="button" className="ev ag-pedido" style={{ top: top(toMin(hm(r.inicio))) + 2, height: (dur / 60) * HOUR - 4 }}
                      onClick={() => navigate(`/agenda?aba=pedidos&p=${r.id}`)} aria-label={`Pedido de ${r.nome}, ${hm(r.inicio)}, reservado`}>
                      <b>Pedido de {r.nome.split(" ")[0]}</b><span>{hm(r.inicio)}, reservado</span>
                    </button>
                  ))}
                  {sessoesVis.filter((s) => s.inicio.slice(0, 10) === ds).map((s) => (
                    <button key={s.id} type="button" className={`ev ${s.status}`} style={{ top: top(toMin(hm(s.inicio))) + 2, height: (s.duracao / 60) * HOUR - 4 }} onClick={() => setSel(s.id)}>
                      <b>{s.nome.split(" ").slice(0, 2).join(" ")}</b>
                      <span>{hm(s.inicio)}{s.sala_espera_em && ["agendada", "confirmada"].includes(s.status) ? ", na sala de espera" : s.primeira && s.status !== "realizada" ? ", primeira vez" : ""}</span>
                    </button>
                  ))}
                  {timedEv.filter((o) => o.data === ds && !o.bloqueia).map((o) => (
                    <button key={o.chave} type="button" className={`ag-lembrete ${o.tipo}`} style={{ top: top(toMin(hm(o.inicio))) + 2 }}
                      onClick={() => setEvento({ id: o.id, dia: o.data })} title={`${o.titulo}, ${hm(o.inicio)}`}>
                      <IconeEvento tipo={o.tipo} size={12} /><span>{hm(o.inicio)} {o.titulo}</span>
                    </button>
                  ))}
                  {destaqueVis.filter((x) => x.inicio.slice(0, 10) === ds).map((x) => {
                    const rank = x.rank;
                    return (
                      <button key={`m${x.inicio}`} type="button" className="ev ag-sugerido" style={{ top: top(toMin(hm(x.inicio))) + 2, height: (dur / 60) * HOUR - 4 }}
                        onClick={() => setNovo({ inicio: x.inicio })} title={x.motivos.join(". ")} aria-label={`Melhor horário ${rank}: ${quandoTxt(x.inicio)}. ${x.motivos.join(". ")}`}>
                        <b><i className="rank" aria-hidden>{rank}</i>{hm(x.inicio)}</b><span>{x.motivos[0] ?? "Horário livre"}</span>
                      </button>
                    );
                  })}
                  {ds === today && nowMin >= first && nowMin <= last && <div className="now-line" style={{ top: top(nowMin) }} aria-hidden />}
                  {menu?.onde === "grade" && menu.ds === ds && (
                    <MenuMarcar style={{ top: Math.min(top(menu.hr * 60) + 8, hours.length * HOUR - 120) }} onFechar={() => setMenu(null)} onEscolher={(o) => escolher(menu, o)} />
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </section>

      <div className="daylist">
        {days.map((d) => {
          const ds = isoDate(d);
          type Linha = { k: string; t: string; el: React.ReactNode };
          const linhas: Linha[] = [
            ...sessoesVis.filter((s) => s.inicio.slice(0, 10) === ds).map((s) => ({ k: `s${s.id}`, t: s.inicio, el: (
              <li key={`s${s.id}`} className={["realizada", "cancelada", "faltou"].includes(s.status) ? "done" : ""}>
                <button type="button" className="ag-linha" onClick={() => setSel(s.id)}><span className="time">{hm(s.inicio)}</span><span className="grow ellipsis">{s.nome}</span><StatusChip s={s.status} /></button>
              </li>) })),
            ...timedEv.filter((o) => o.data === ds).map((o) => ({ k: o.chave, t: o.inicio, el: (
              <li key={o.chave}>
                <button type="button" className="ag-linha" onClick={() => setEvento({ id: o.id, dia: o.data })}>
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
                <button type="button" className="ag-linha" onClick={() => setSelBlock(b)}>
                  <span className="time">{b.inicio.slice(0, 10) === ds ? hm(b.inicio) : ""}</span><Lock size={13} aria-hidden /><span className="grow ellipsis">{b.motivo || "Bloqueado"}</span>
                  <span className="tiny muted">até {b.fim.slice(0, 10) === ds ? hm(b.fim) : dm(b.fim)}</span>
                </button>
              </li>) })),
          ].sort((a, b) => a.t.localeCompare(b.t));
          const chips = [...alldayEv(ds).map((o) => (
            <button key={o.chave} type="button" className={`ag-marco evento ${o.tipo}`} onClick={() => setEvento({ id: o.id, dia: o.data })}><IconeEvento tipo={o.tipo} size={12} /><span className="t">{o.titulo}</span></button>
          )), ...allday(ds).map((m) => <ChipMarco key={m.chave} m={m} />)];
          return (
            <section key={ds} className="card ag-dia">
              <div className="card-h"><h2 className="h3">{DIAS[d.getDay()]}, {d.getDate()}{ds === today ? " (hoje)" : ""}</h2>
                <div className="ag-marcar">
                  <button type="button" className="btn sm" aria-haspopup="menu" aria-expanded={menu?.onde === "lista" && menu.ds === ds}
                    onClick={() => setMenu(menu?.onde === "lista" && menu.ds === ds ? null : { ds, hr: Number((ds === today ? proximo : `${ds}T${h.inicio}`).slice(11, 13)), onde: "lista" })}><Plus size={14} />Marcar</button>
                  {menu?.onde === "lista" && menu.ds === ds && <MenuMarcar style={{ top: 40, right: 0 }} onFechar={() => setMenu(null)} onEscolher={(o) => escolher(menu, o)} />}
                </div>
              </div>
              {chips.length > 0 && <div className="ag-chips-dia">{chips}</div>}
              {linhas.length === 0 ? <p className="small muted">Nada marcado.</p> : <ul className="list">{linhas.map((l) => l.el)}</ul>}
            </section>
          );
        })}
      </div>

      <div className="legend">
        <span><i className="ag-leg-confirmada" />Confirmada</span>
        <span><i style={{ border: "1.5px dashed var(--ink)" }} />A confirmar</span>
        <span><i style={{ background: "var(--brand)" }} />Em andamento</span>
        <span><i className="ag-leg-realizada" />Realizada</span>
        <span><i className="ag-leg pessoal" />Pessoal</span>
        <span><i className="ag-leg consultorio" />Da clínica</span>
        <span><i className="ag-leg pedido" />Pedido do site</span>
        {painel && <span><i className="ag-leg sugerido" />Melhor horário</span>}
        <span><i className="ag-leg-fora" />Fora do horário ou bloqueado</span>
      </div>

      {novo && <NewSession inicio={novo.inicio} bloquear={novo.bloquear} patientId={novo.patientId} onClose={() => setNovo(null)}
        onEvento={(ini) => { setNovo(null); setEvento({ inicio: ini }); }} />}
      {evento && <EventoDrawer id={evento.id} inicio={evento.inicio} dia={evento.dia} onClose={() => setEvento(null)}
        onTrocar={(m, ini) => { setEvento(null); setNovo({ inicio: ini, bloquear: m === "bloqueio" }); }} />}
      {selAppt && <SessionDrawer appt={selAppt} now={now} onClose={() => setSel(null)} />}
      {selBlock && <BlockDrawer b={selBlock} onClose={() => setSelBlock(null)} />}
    </>
  );
}
