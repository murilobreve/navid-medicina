/** "Pendências de hoje": the day's checklist on the Visão geral. What the agenda, the patients and the money ask today
 *  (worked out by the server, app/pendencias.py) and the psychologist's own items, each with a box to check, the
 *  button that does it, and "Adiar" (back tomorrow). The risk alerts stay on top. */
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { CalendarClock, Check, ChevronDown, Copy, Mail, Pencil, Plus, SlidersHorizontal } from "lucide-react";
import { api } from "../lib/api";
import { dateLong, dm, isoDate, plural } from "../lib/format";
import { navigate, onLink } from "../lib/router";
import { Drawer, ErrorBox, Field, useAction, useConfirmar, useData, useToast } from "./ui";
import { Cena, Icone } from "./Desenhos";
import { linkWhatsapp, numeroWhatsapp } from "./WhatsApp";
import type { AcaoPendencia, Afazer, Alert, GrupoPendencias, ItemPendencia, PatientRow, Pendencias as PendenciasT, RepeteAfazer } from "../lib/types";
import "../pendencias.css";
import { useAcesso } from "../App";

const REPETE: [RepeteAfazer, string][] = [["", "Não repete"], ["diaria", "Todo dia"], ["semanal", "Toda semana"], ["mensal", "Todo mês"]];
// what a check, a postponement or an own item changes: the list and the overview, not every screen
const LISTA = ["/pendencias", "/overview"];
const GUARDA = "navid:pendencias:recolhidos";
const POR_GRUPO = 5;   // lines a group shows before "e mais N"; 3 on a phone, so the day's agenda isn't screens below

/** The day after an ISO date, by the calendar (no hours involved). */
function diaSeguinte(d: string): string {
  const [y, m, dd] = d.split("-").map(Number);
  return isoDate(new Date(y, m - 1, dd + 1));
}

function usePorGrupo(): number {
  const [cel, setCel] = useState(() => window.matchMedia("(max-width: 520px)").matches);
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 520px)");
    const mudou = () => setCel(mq.matches);
    mq.addEventListener("change", mudou);
    return () => mq.removeEventListener("change", mudou);
  }, []);
  return cel ? 3 : POR_GRUPO;
}

function lerRecolhidos(): string[] {
  try { const v = JSON.parse(localStorage.getItem(GUARDA) ?? "[]"); return Array.isArray(v) ? v : []; } catch { return []; }
}

export default function Pendencias({ agora, alertas }: { agora: string; alertas: Alert[] }) {
  const hoje = agora.slice(0, 10);
  const amanha = diaSeguinte(hoje);
  const [qual, setQual] = useState<"hoje" | "amanha">("hoje");
  const [todos, setTodos] = useState(false);
  const dia = qual === "hoje" ? hoje : amanha;
  const { data, error, reload } = useData<PendenciasT>(`/pendencias?dia=${dia}${todos ? "&todos=1" : ""}`, 30000, true);
  const [recolhidos, setRecolhidos] = useState<string[]>(lerRecolhidos);
  const [editar, setEditar] = useState<Afazer | null>(null);
  // the item just added at the top: shown in its group even past the group's first lines or the list's limit on the server
  const [novo, setNovo] = useState<string | null>(null);
  const alternar = (g: string) => setRecolhidos((r) => {
    const novo = r.includes(g) ? r.filter((x) => x !== g) : [...r, g];
    try { localStorage.setItem(GUARDA, JSON.stringify(novo)); } catch { /* private window: it is only remembered while the page is open */ }
    return novo;
  });
  const certo = data && data.dia === dia ? data : null;   // the other day's answer, while this one loads, is not shown as this one
  const grupos = certo ? certo.grupos.filter((g) => g.total > 0) : [];
  const tudoFeito = !!certo && certo.total > 0 && certo.feitas === certo.total;
  // a member of the team sees the lines of their areas only (the server leaves the others out); the own items are the psychologist's
  const acesso = useAcesso();
  const porGrupo = usePorGrupo();

  return (
    <section className="card pend" aria-labelledby="pend-h">
      <div className="pend-cab">
        <div className="col" style={{ gap: 2, minWidth: 0 }}>
          <h2 id="pend-h">{qual === "hoje" ? "Pendências de hoje" : "Pendências de amanhã"}</h2>
          <span className="small muted">{dateLong(dia)}</span>
        </div>
        <div className="toggle-row pend-dias" role="group" aria-label="Dia da lista">
          <button type="button" className={`opt ${qual === "hoje" ? "on" : ""}`} aria-pressed={qual === "hoje"} onClick={() => { setQual("hoje"); setTodos(false); }}>Hoje</button>
          <button type="button" className={`opt ${qual === "amanha" ? "on" : ""}`} aria-pressed={qual === "amanha"} onClick={() => { setQual("amanha"); setTodos(false); }}>Ver amanhã</button>
        </div>
      </div>

      {/* while the day loads, the meter's empty rail holds its place: the list below doesn't jump when it comes */}
      {!certo ? <div className="pend-progresso carregando" aria-hidden><div className="trilho" /><span className="small">&nbsp;</span></div>
        : certo.total > 0 && <Progresso feitas={certo.feitas} total={certo.total} tudo={tudoFeito} hoje={qual === "hoje"} />}

      {/* a quick note goes in at the top, not after the whole list */}
      {acesso.master && <NovoItem dia={dia} hoje={hoje} adicionou={(chave) => { setNovo(chave); setTodos(true); }} />}

      {qual === "hoje" && <Alertas alertas={alertas} />}

      {certo && (acesso.master || acesso.pode("mensagens") || acesso.pode("configuracoes")) && <QuandoConfirmar c={certo.confirmar} temConfirmacao={grupos.some((g) => g.itens.some((i) => i.chave.startsWith("sessao:") && !!i.acao2))} reload={reload} />}

      {error && !certo ? <ErrorBox msg={error} retry={reload} /> : !certo ? (
        <div className="pend-carregando" aria-busy="true" aria-label="Carregando a lista"><i /><i /><i /></div>
      ) : certo.total === 0 ? (
        <div className="vazio compacto pend-vazio">
          <Cena nome="atencao-em-dia" />
          <b>{qual === "hoje" ? "Nada pendente por hoje" : "Nada marcado para amanhã"}</b>
          <p>{qual === "hoje" ? "As sessões a confirmar, as evoluções, as cobranças e as contas aparecem aqui quando precisarem de você."
            : "O que já se sabe de amanhã aparece aqui: sessões a confirmar, contas que vencem, aniversários. Dá para adiantar um item seu."}</p>
        </div>
      ) : (
        <div className="pend-grupos">
          {grupos.map((g) => (
            <Grupo key={g.chave} g={g} dia={dia} hoje={qual === "hoje"} aberto={!recolhidos.includes(g.chave)} alternar={() => alternar(g.chave)}
              verTudo={() => setTodos(true)} editar={setEditar} porGrupo={porGrupo} novo={novo} />
          ))}
        </div>
      )}

      {certo && certo.adiados.length > 0 && <Adiados adiados={certo.adiados} dia={dia} hoje={qual === "hoje"} />}
      {editar && <EditarItem af={editar} hoje={hoje} onClose={() => setEditar(null)} />}
    </section>
  );
}

/* ---------------------------------------------------------------- when the confirmations go out */
/** The first time there is a session to confirm, the list asks when the psychologist prefers to send it; afterwards
 *  one quiet line says the choice, which changes here or in Configurações, Mensagens. */
function QuandoConfirmar({ c, temConfirmacao, reload }: { c: PendenciasT["confirmar"]; temConfirmacao: boolean; reload: () => void }) {
  const act = useAction();
  const [mudar, setMudar] = useState(false);
  if (!temConfirmacao) return null;
  const escolher = async (q: string) => { if (await act(() => api.put("/profile", { confirmar_quando: q }), "Pronto. As confirmações seguem essa regra.")) { setMudar(false); reload(); } };
  if (c.escolhido && !mudar) {
    const nome = c.opcoes.find((o) => o.chave === c.quando)?.nome ?? "";
    return <p className="small muted pend-confirmar-linha">Confirmação das sessões: {nome.charAt(0).toLowerCase() + nome.slice(1)}. <button type="button" className="linkbtn" onClick={() => setMudar(true)}>Mudar</button></p>;
  }
  return (
    <div className="pend-confirmar">
      <b>Quando você prefere mandar a confirmação das sessões?</b>
      <span className="small muted">A mensagem sai do seu WhatsApp, com o texto pronto. Para sessões cedo, um dia antes evita mandar a mensagem em cima da hora.</span>
      <div className="row wrap" style={{ gap: 8 }}>
        {c.opcoes.map((o) => (
          <button key={o.chave} type="button" className={`btn sm ${c.escolhido && c.quando === o.chave ? "primary" : ""}`} onClick={() => escolher(o.chave)}>
            {o.nome}{o.chave === "manha" && !c.escolhido ? " (sugerido)" : ""}</button>
        ))}
        {c.escolhido && <button type="button" className="btn sm ghost" onClick={() => setMudar(false)}>Cancelar</button>}
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- how much of the day is done */
/** A meter: the brand fill over a lighter step of the same hue, the count beside it in words. All done: the fill turns
 *  to the "ok" colour and the line says so, once, quietly. */
function Progresso({ feitas, total, tudo, hoje }: { feitas: number; total: number; tudo: boolean; hoje: boolean }) {
  const pct = Math.round((feitas / Math.max(1, total)) * 100);
  return (
    <div className={`pend-progresso ${tudo ? "tudo" : ""}`}>
      <div className="trilho" role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={feitas} aria-label="Itens feitos">
        <i style={{ width: `${pct}%` }} />
      </div>
      <span className="small" aria-live="polite">
        {tudo ? <><Check size={14} aria-hidden /> <b>{hoje ? "Tudo feito por hoje." : "Tudo pronto para amanhã."}</b> {hoje ? "Bom descanso." : ""}</>
          : <><b className="num">{feitas} de {total}</b> {total === 1 ? "feita" : "feitas"}</>}
      </span>
    </div>
  );
}

/* ---------------------------------------------------------------- the alerts, on top */
function Alertas({ alertas }: { alertas: Alert[] }) {
  const act = useAction();
  const toast = useToast();
  const confirmar = useConfirmar();
  const [tudo, setTudo] = useState(false);
  if (!alertas.length) return null;
  // a risk alert asks first; any alert can come back from the notice, in case of a wrong tap. From the keyboard the
  // line is gone with the focus on it: the focus goes to "Desfazer", then on to the next notice or the day's list
  const resolver = async (a: Alert, teclado: boolean) => {
    if (a.tipo === "risco" && !await confirmar({ titulo: "Marcar o alerta de risco como resolvido?", confirmar: "Marcar como resolvido",
      texto: `“${a.titulo}” sai da lista de avisos. Se tocar sem querer, dá para desfazer no aviso que aparece em seguida.` })) return;
    if (await act(() => api.post(`/alerts/${a.id}/resolver`)) === null) return;
    const seguinte = () => [".pend-alertas .acoes .linkbtn.mudo", ".pend .pend-check:not(:disabled)", ".pend-novo .input"]
      .map((s) => document.querySelector<HTMLElement>(s)).find(Boolean) ?? null;
    toast("Marcado como resolvido.", false, { rotulo: "Desfazer", fazer: () => act(() => api.post(`/alerts/${a.id}/resolver`, { desfazer: true }), "O aviso voltou para a lista."),
      foco: teclado ? seguinte : undefined });
  };
  // every risk alert shows; the other notices, two of them until "Ver mais"
  const risco = alertas.filter((a) => a.tipo === "risco");
  const outros = alertas.filter((a) => a.tipo !== "risco");
  const mostrar = tudo ? alertas : [...risco, ...outros.slice(0, Math.max(0, 2 - Math.min(risco.length, 2)))];
  const resto = alertas.length - mostrar.length;
  return (
    <div className="pend-alertas" role="region" aria-label="Avisos">
      <ul className="atencao">
        {mostrar.map((a) => (
          <li key={a.id} className={a.tipo === "risco" ? "risco" : ""}>
            <i className={`sinal ${a.tipo}`} aria-hidden />
            <div className="grow">
              <b>{a.titulo}</b>
              <p>{a.texto}</p>
              <div className="acoes">
                {a.link && <button type="button" className="linkbtn" onClick={() => navigate(a.link)}>Abrir</button>}
                <button type="button" className="linkbtn mudo" onClick={(e) => resolver(a, e.detail === 0)}>Marcar como resolvido</button>
              </div>
            </div>
          </li>
        ))}
      </ul>
      {(resto > 0 || tudo) && outros.length > 0 && (
        <button type="button" className="linkbtn pend-mais-avisos" onClick={() => setTudo(!tudo)} aria-expanded={tudo}>
          {tudo ? "Mostrar menos avisos" : `Ver mais ${plural(resto, "aviso", "avisos")}`}
        </button>
      )}
    </div>
  );
}

/* ---------------------------------------------------------------- a group: Agenda, Pacientes, Financeiro, Meus itens */
function Grupo({ g, dia, hoje, aberto, alternar, verTudo, editar, porGrupo, novo }: {
  g: GrupoPendencias; dia: string; hoje: boolean; aberto: boolean; alternar: () => void; verTudo: () => void; editar: (af: Afazer) => void; porGrupo: number;
  novo: string | null;
}) {
  const id = useId();
  const [inteiro, setInteiro] = useState(false);
  const recem = novo ? g.itens.find((i) => eDoItem(i.chave, novo)) : undefined;
  const primeiros = inteiro ? g.itens : g.itens.slice(0, porGrupo);
  // the item just added shows even in a closed group or past its first lines
  const visiveis = !aberto ? (recem ? [recem] : []) : recem && !primeiros.includes(recem) ? [...primeiros, recem] : primeiros;
  const escondidos = g.itens.length - visiveis.length + g.mais;   // here, and past the list's limit on the server
  return (
    <section className={`pend-grupo ${g.feitas === g.total ? "completo" : ""}`} aria-labelledby={`${id}-h`}>
      <h3 id={`${id}-h`} className="pend-grupo-h">
        <button type="button" aria-expanded={aberto} aria-controls={`${id}-l`} onClick={alternar}>
          <ChevronDown size={16} className="seta" aria-hidden />
          <span className="nome">{g.nome}</span>
          <span className="n num" aria-label={`${g.feitas} de ${g.total} feitas`}>{g.feitas === g.total ? <><Check size={13} aria-hidden /> {g.total}</> : `${g.feitas} de ${g.total}`}</span>
        </button>
      </h3>
      {visiveis.length > 0 && !aberto && (
        <ul className="pend-lista" id={`${id}-l`}>
          {visiveis.map((it) => <Item key={it.chave} it={it} dia={dia} hoje={hoje} editar={editar} novo />)}
        </ul>
      )}
      {aberto && (
        <>
          <ul className="pend-lista" id={`${id}-l`}>
            {visiveis.map((it) => <Item key={it.chave} it={it} dia={dia} hoje={hoje} editar={editar} novo={it === recem} />)}
          </ul>
          {escondidos > 0 ? (
            <button type="button" className="linkbtn pend-mais" onClick={() => { setInteiro(true); if (g.mais > 0) verTudo(); }}>
              e mais {plural(escondidos, "item", "itens")}
            </button>
          ) : inteiro && g.itens.length > porGrupo && (
            <button type="button" className="linkbtn mudo pend-mais" onClick={() => setInteiro(false)}>Mostrar menos</button>
          )}
        </>
      )}
    </section>
  );
}

/* ---------------------------------------------------------------- one line */
/** An own item and its key: "afazer:5", or "afazer:5:2026-10-05" for a day of one that repeats. */
const eDoItem = (chave: string, de: string) => chave === de || chave.startsWith(`${de}:`);

function Item({ it, dia, hoje, editar, novo }: { it: ItemPendencia; dia: string; hoje: boolean; editar: (af: Afazer) => void; novo?: boolean }) {
  const act = useAction();             // one per line: checking two lines quickly never loses the second
  const [local, setLocal] = useState<boolean | null>(null);
  useEffect(() => setLocal(null), [it.feita]);
  const feita = local ?? it.feita;
  const marcar = async (v: boolean) => {
    setLocal(v);
    const r = await act(() => api.post("/pendencias/marcar", { chave: it.chave, dia, feita: v }), undefined, LISTA);
    if (r === null) setLocal(null);
  };
  // an item already brought from an earlier day says which day it belongs to, so it can go on to the next one
  const adiar = () => act(() => api.post("/pendencias/adiar", { chave: it.chave, dia, origem: it.origem }), hoje ? "Adiado para amanhã." : "Adiado por mais um dia.", LISTA);
  const acesso = useAcesso();
  const a = it.acao;
  const abrir = it.link && (!a || a.tipo !== "link" || a.url !== it.link) ? it.link : null;
  const rotulo = `pend-t-${it.chave.replace(/[^a-z0-9]/gi, "-")}`;
  return (
    <li className={`pend-item ${feita ? "feita" : ""} ${it.prioridade} ${novo ? "novo" : ""}`} data-chave={it.chave}>
      {/* the box has a finger-sized area around it; the title only reads (a tap to read it used to check the line) */}
      <label className="pend-alvo">
        <input type="checkbox" className="pend-check" checked={feita} disabled={it.sozinha} aria-labelledby={rotulo}
          title={it.sozinha ? "Já foi feito" : feita ? "Desmarcar" : "Marcar como feito"} onChange={(e) => marcar(e.target.checked)} />
      </label>
      <div className="grow">
        <span id={rotulo} className="pend-titulo">
          {it.prioridade === "alta" && !feita && <i className="pend-alta" aria-hidden />}
          <span>{it.titulo}</span>
          {it.prioridade === "alta" && !feita && <span className="sr-only"> (importante)</span>}
        </span>
        {it.hora && <span className="pend-hora num">{it.hora}</span>}
        {(it.texto || it.paciente) && <p className="pend-texto">{it.paciente && <span className="chip pend-pac">{it.paciente.split(" ")[0]}</span>}{it.texto}</p>}
        {!feita && (
          <div className="acoes pend-acoes">
            {a && <Acao a={a} it={it} dia={dia} />}
            {it.acao2 && <Acao a={it.acao2} it={it} dia={dia} />}
            {abrir && <a className="linkbtn" href={abrir} onClick={onLink(abrir)}>Abrir</a>}
            {it.sem_pix && (acesso.master || acesso.pode("configuracoes")) && <a className="linkbtn" href="/configuracoes?aba=pagamentos" onClick={onLink("/configuracoes?aba=pagamentos")}>Cadastrar chave Pix</a>}
            {it.afazer && <button type="button" className="linkbtn" onClick={() => editar(it.afazer!)}><Pencil size={13} aria-hidden />Editar</button>}
            <button type="button" className="linkbtn mudo" onClick={adiar} title="Sai da lista e volta no dia seguinte"><CalendarClock size={13} aria-hidden />Adiar</button>
          </div>
        )}
      </div>
    </li>
  );
}

function Acao({ a, it, dia }: { a: AcaoPendencia; it: ItemPendencia; dia: string }) {
  const act = useAction();
  const toast = useToast();
  if (a.tipo === "link") {
    if (a.url.startsWith("mailto:")) return <a className="btn sm" href={a.url}><Mail size={14} aria-hidden />{a.rotulo}</a>;
    return <a className="btn sm" href={a.url} onClick={onLink(a.url)}>{a.rotulo}</a>;
  }
  if (a.tipo === "copiar") {
    const copiar = async () => {
      try { await navigator.clipboard.writeText(a.texto); toast("Texto copiado. Depois de enviar, marque o item como feito."); }
      catch { toast("Não deu para copiar. Abra a mensagem em Automações, Mensagens.", true); }
    };
    return <button type="button" className="btn sm ghost" onClick={copiar}><Copy size={14} aria-hidden />{a.rotulo}</button>;
  }
  // without a Pix key nor Asaas the charge goes as a plain reminder of the payment (app/main.py charge_action, sem_pix)
  const semPix = !!it.sem_pix;
  const rotulo = semPix && /pix/i.test(a.rotulo) ? "Enviar lembrete" : a.rotulo;
  const corpo = semPix ? { ...(a.corpo ?? {}), sem_pix: true } : a.corpo;
  if (a.tipo === "post") {
    const chamar = () => a.metodo === "PATCH" ? api.patch(a.url, corpo) : a.metodo === "PUT" ? api.put(a.url, corpo) : api.post(a.url, corpo);
    return <button type="button" className="btn sm" onClick={() => act(chamar, a.ok || undefined)}>{rotulo}</button>;
  }
  // the message opens in the psychologist's own app (WhatsApp or e-mail); here only what was done is recorded
  const registrar = () => act(() => a.url ? api.post(a.url, corpo) : api.post("/pendencias/marcar", { chave: it.chave, dia, feita: true }));
  if (a.tipo === "email") {
    const email = (a.email || "").trim();
    if (!email) return <button type="button" className="btn sm" disabled title="Falta o e-mail no cadastro"><Mail size={14} aria-hidden />{rotulo}</button>;
    return (
      <a className="btn sm" href={a.href || `mailto:${email}?subject=${encodeURIComponent(a.assunto)}&body=${encodeURIComponent(a.texto)}`} onClick={registrar}>
        <Mail size={14} aria-hidden />{rotulo}
      </a>
    );
  }
  if (!numeroWhatsapp(a.telefone)) {
    return <button type="button" className="btn sm" disabled title="Falta o WhatsApp no cadastro"><Icone nome="contato-whatsapp" size={14} />{rotulo}</button>;
  }
  return (
    <a className="btn sm" href={linkWhatsapp(a.telefone, a.texto)} target="_blank" rel="noopener noreferrer" onClick={registrar}>
      <Icone nome="contato-whatsapp" size={14} />{rotulo}
    </a>
  );
}

/* ---------------------------------------------------------------- put off for tomorrow */
function Adiados({ adiados, dia, hoje }: { adiados: { chave: string; titulo: string }[]; dia: string; hoje: boolean }) {
  const act = useAction();
  return (
    <details className="pend-adiados">
      <summary>{plural(adiados.length, "item adiado", "itens adiados")} para {hoje ? "amanhã" : "o dia seguinte"}</summary>
      <ul>
        {adiados.map((x) => (
          <li key={x.chave}>
            <span className="grow">{x.titulo}</span>
            <button type="button" className="linkbtn" onClick={() => act(() => api.post("/pendencias/adiar", { chave: x.chave, dia, desfazer: true }), "De volta à lista.", LISTA)}>Trazer de volta</button>
          </li>
        ))}
      </ul>
    </details>
  );
}

/* ---------------------------------------------------------------- the psychologist's own items */
function usePacientes(ativo: boolean) {
  const { data } = useData<PatientRow[]>(ativo ? "/patients" : null);
  return (data ?? []).filter((p) => p.status === "ativo").sort((a, b) => a.nome.localeCompare(b.nome, "pt-BR"));
}

function NovoItem({ dia, hoje, adicionou }: { dia: string; hoje: string; adicionou: (chave: string) => void }) {
  const act = useAction();
  const toast = useToast();
  const [titulo, setTitulo] = useState("");
  const [mais, setMais] = useState(false);
  const [quando, setQuando] = useState(dia);
  const [hora, setHora] = useState("");
  const [pid, setPid] = useState("");
  const [repete, setRepete] = useState<RepeteAfazer>("");
  const pacientes = usePacientes(mais);
  const campo = useRef<HTMLInputElement>(null);
  useEffect(() => setQuando(dia), [dia]);
  const enviar = async (e: FormEvent) => {
    e.preventDefault();
    if (!titulo.trim()) { campo.current?.focus(); return; }
    const outroDia = !!quando && quando !== dia;
    const r = await act(() => api.post<{ id: number }>("/afazeres", { titulo, dia: quando || null, hora: hora || null, patient_id: pid ? Number(pid) : null, repete }),
      outroDia ? `Item guardado para ${dm(quando)}.` : undefined, LISTA);
    if (!r) return;
    if (!outroDia) {
      // it joins "Meus itens", which may be far down the list: the notice takes there
      const chave = `afazer:${r.id}`;
      adicionou(chave);
      toast("Item adicionado em Meus itens.", false, { rotulo: "Ver na lista", fazer: () => {
        const li = [...document.querySelectorAll<HTMLElement>(".pend-item[data-chave]")].find((x) => eDoItem(x.dataset.chave ?? "", chave));
        li?.scrollIntoView({ block: "center", behavior: "smooth" });
        li?.querySelector<HTMLElement>(".pend-check")?.focus({ preventScroll: true });
      } });
    }
    setTitulo(""); setHora(""); setPid(""); setRepete(""); setQuando(dia); setMais(false); campo.current?.focus();
  };
  return (
    <form className="pend-novo" onSubmit={enviar}>
      <div className="linha">
        <Plus size={16} className="mais" aria-hidden />
        <input ref={campo} className="input" value={titulo} onChange={(e) => setTitulo(e.target.value)} maxLength={160}
          placeholder="Adicionar um item" aria-label="Adicionar um item à lista" />
        <button type="button" className="icon-btn" aria-expanded={mais} aria-label="Dia, hora, paciente e repetição" title="Dia, hora, paciente e repetição"
          onClick={() => setMais(!mais)}><SlidersHorizontal size={16} /></button>
        <button type="submit" className="btn sm primary">Adicionar</button>
      </div>
      {mais && (
        <div className="pend-opcoes">
          <Field label="Dia"><input className="input" type="date" value={quando} min={hoje} onChange={(e) => setQuando(e.target.value)} /></Field>
          <Field label="Hora"><input className="input" type="time" value={hora} onChange={(e) => setHora(e.target.value)} /></Field>
          <Field label="Paciente">
            <select className="input" value={pid} onChange={(e) => setPid(e.target.value)}>
              <option value="">Nenhum</option>
              {pacientes.map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}
            </select>
          </Field>
          <Field label="Repetir">
            <select className="input" value={repete} onChange={(e) => setRepete(e.target.value as RepeteAfazer)}>
              {REPETE.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </Field>
          <p className="tiny muted pend-dica">Sem dia, o item fica na lista de hoje até você marcar.</p>
        </div>
      )}
    </form>
  );
}

function EditarItem({ af, hoje, onClose }: { af: Afazer; hoje: string; onClose: () => void }) {
  const act = useAction();
  const confirmar = useConfirmar();
  const [f, setF] = useState({ titulo: af.titulo, dia: af.dia ?? "", hora: af.hora ?? "", patient_id: af.patient_id ? String(af.patient_id) : "",
    repete: af.repete, notas: af.notas });
  const pacientes = usePacientes(true);
  const muda = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const salvar = async () => {
    const r = await act(() => api.put(`/afazeres/${af.id}`, { ...f, dia: f.dia || null, hora: f.hora || null, patient_id: f.patient_id ? Number(f.patient_id) : null }),
      "Item salvo.", LISTA);
    if (r) onClose();
  };
  const apagar = async () => {
    if (!await confirmar({ titulo: af.repete ? `Apagar “${af.titulo}” de todos os dias?` : `Apagar “${af.titulo}”?`, texto: "Não dá para desfazer.",
      confirmar: "Apagar", cancelar: "Manter o item", perigo: true })) return;
    const r = await act(() => api.del(`/afazeres/${af.id}`), "Item apagado.", LISTA);
    if (r) onClose();
  };
  return (
    <Drawer title="Editar item" onClose={onClose}
      footer={<>
        <button type="button" className="btn danger" onClick={apagar}>Apagar</button>
        <span className="grow" />
        <button type="button" className="btn" onClick={onClose}>Cancelar</button>
        <button type="button" className="btn primary" disabled={!f.titulo.trim()} onClick={salvar}>Salvar</button>
      </>}>
      <div className="form">
        <Field label="O que fazer"><input className="input" value={f.titulo} onChange={muda("titulo")} maxLength={160} autoFocus /></Field>
        <div className="two">
          <Field label="Dia"><input className="input" type="date" value={f.dia} min={f.dia && f.dia < hoje ? undefined : hoje} onChange={muda("dia")} /></Field>
          <Field label="Hora"><input className="input" type="time" value={f.hora} onChange={muda("hora")} /></Field>
        </div>
        <div className="two">
          <Field label="Paciente">
            <select className="input" value={f.patient_id} onChange={muda("patient_id")}>
              <option value="">Nenhum</option>
              {af.patient_id && !pacientes.some((p) => p.id === af.patient_id) && <option value={af.patient_id}>{af.paciente ?? "Paciente"}</option>}
              {pacientes.map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}
            </select>
          </Field>
          <Field label="Repetir">
            <select className="input" value={f.repete} onChange={muda("repete")}>
              {REPETE.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </Field>
        </div>
        <Field label="Anotações"><textarea className="input" rows={3} value={f.notas} onChange={muda("notas")} maxLength={1000} /></Field>
        {f.repete && <p className="small muted">Um item que se repete aparece a partir do dia escolhido{f.repete === "diaria" ? ", todos os dias" : f.repete === "semanal" ? ", toda semana no mesmo dia" : ", todo mês no mesmo dia"}.</p>}
      </div>
    </Drawer>
  );
}
