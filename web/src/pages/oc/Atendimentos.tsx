/** Navid Medicina do Trabalho: os atendimentos (/atendimentos). A fila de hoje, uma coluna por etapa e de 30 em 30
 *  segundos; a agenda da semana; os pedidos que as empresas fizeram pelo portal, para marcar o dia; os lembretes dos
 *  exames marcados; e todos, com filtros. A aba fica no endereço (?aba=hoje|agenda|pedidos|lembretes|todos). O "Novo
 *  atendimento" abre também pelo endereço (?novo=<colaborador>), vindo do prontuário, com a pessoa já escolhida. A janela
 *  de marcar o dia, a pergunta de cancelar, os exames agrupados e as peças da recepção servem também à ficha
 *  (Atendimento.tsx).
 *
 *  A recepção, como nas ferramentas do mercado (app/recepcao.py): chamar no painel da sala de espera (a TV, em
 *  PainelTv.tsx, mostra o primeiro nome e a inicial do sobrenome e a sala), quanto tempo cada um espera, a guia de
 *  encaminhamento com o preparo de cada exame, o lembrete pelo WhatsApp na véspera e os horários que as empresas marcam
 *  sozinhas pelo portal, que aparecem também aqui, para a clínica escolher num toque. */
import { useCallback, useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  ArrowUp, CalendarCheck, CalendarClock, CalendarCog, CalendarPlus, Check, ChevronLeft, ChevronRight, Copy, FileText, Link2, Megaphone, MessageCircle,
  PackageCheck, Plus, Printer, RefreshCw, Search, Tv, UserCheck, UserPlus, UserX, X,
} from "lucide-react";
import { useAcesso, useApp } from "../../App";
import { api } from "../../lib/api";
import { DIAS, DIAS_CURTOS, ago, dm, first, isoDate, isoMin, parse, plural } from "../../lib/format";
import { navigate, onLink, useLocation } from "../../lib/router";
import type { Permissao } from "../../lib/types";
import { Chip, Drawer, ErrorBox, Field, Loading, PageHead, Vazio, useAction, useConfirmar, useData, useToast } from "../../components/ui";
import { Abas, ConclusaoChip, Copiar, EmpresaSelect, EtapaChip, SituacaoChip, useCatalogoOc } from "../../components/Ocupacional";
import {
  ETAPA_NOME, TIPO_NOME, abrirFolha, dataBr, dataHoraBr, mascaraCpf,
  type AtendimentoLinha, type CatalogoOc, type Empresa, type Etapa, type ExameCatalogo, type Ficha, type PendenciaTrab, type Prontuario, type Situacao,
  type StatusAtendimento, type TipoExame, type TrabalhadorLinha,
} from "../../lib/oc";
import { TRAB_VAZIO, corpoTrab, faltaTrab, type FormTrab } from "./Colaboradores";
import "./atendimento.css";
import "./recepcao.css";

/** GET /oc/atendimentos (app/atendimentos.py, listar). */
export interface ListaAtendimentos { atendimentos: AtendimentoLinha[]; etapas: Record<Etapa, string>; hoje: string }

const ABAS = [["hoje", "Hoje"], ["agenda", "Agenda"], ["pedidos", "Pedidos das empresas"], ["lembretes", "Lembretes"], ["todos", "Todos"]] as const;
type Aba = (typeof ABAS)[number][0];
const EM_ABERTO: StatusAtendimento[] = ["solicitado", "agendado", "aguardando", "em_atendimento"];
const LIMITE = 800;  // the most the server lists at once
const NOVO = "novo";  // in the sign-up's selects of setor and função: a name typed, created on saving (as in Colaboradores)

/* ---------------------------------------------------------------- dates */
const somaDias = (ds: string, n: number) => { const d = parse(ds); d.setDate(d.getDate() + n); return isoDate(d); };
const segundaDe = (ds: string) => { const d = parse(ds); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return isoDate(d); };
/** A date from the address, only when it is a real one ("2026-02-31" is not). */
const dataValida = (s: string | null) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) && isoDate(parse(s)) === s ? s : null);
const hora = (s?: string | null) => (s && s.length > 10 ? s.slice(11, 16) : "");
/** When the exam happens: the time marked, else the arrival; "" for a company's request not marked yet, which is never
 *  placed by the time it was asked (its place is the Pedidos tab). */
const quandoDe = (a: AtendimentoLinha) => a.agendado_para ?? a.chegada_em ?? "";
const naClinica = (s: StatusAtendimento) => s === "aguardando" || s === "em_atendimento";
/** Whole minutes from one moment to another ("2026-11-02T17:53"), never below zero. */
const minutos = (de: string, ate: string) => Math.max(0, Math.floor((parse(ate).getTime() - parse(de).getTime()) / 60000));
/** "45 min", "1 h 05 min", "2 h": a stretch of time as the reception says it. */
export const duracaoTxt = (min: number) => (min < 60 ? `${min} min` : `${Math.floor(min / 60)} h${min % 60 ? ` ${String(min % 60).padStart(2, "0")} min` : ""}`);
/** "ter. 03/11", for a row of days. */
const diaCurto = (ds: string) => `${DIAS_CURTOS[parse(ds).getDay()]} ${dm(ds)}`;
/** "amanhã, 03/11", "quarta, 04/11": a day inside a sentence. */
const diaTxt = (ds: string, hoje: string) => (ds === hoje ? `hoje, ${dm(ds)}` : ds === somaDias(hoje, 1) ? `amanhã, ${dm(ds)}` : `${DIAS[parse(ds).getDay()]}, ${dm(ds)}`);
/** "(19) 99617-1716" from the digits the server keeps. */
const foneTxt = (t: string) => {
  const d = (t || "").replace(/\D/g, "");
  return d.length === 11 ? `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}` : d.length === 10 ? `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}` : t;
};

/* ---------------------------------------------------------------- shared with the ficha */
/** The clinic's exams (active, never the clinical one, which every exam has), by group in the catalog's order. */
export function agruparExames(cat: CatalogoOc, fora: string[] = []): [string, ExameCatalogo[]][] {
  const ordem = Object.keys(cat.grupos);
  const grupos = new Map<string, ExameCatalogo[]>();
  for (const x of cat.exames) {
    if (!x.ativo || x.chave === "clinico" || fora.includes(x.chave)) continue;
    const g = x.grupo in cat.grupos ? x.grupo : "outro";
    grupos.set(g, [...(grupos.get(g) ?? []), x]);
  }
  return [...grupos.entries()].sort(([a], [b]) => ordem.indexOf(a) - ordem.indexOf(b)).map(([g, xs]) => [cat.grupos[g] ?? "Outros", xs]);
}

/** Cancels an exam after asking, with an optional reason. Resolves to the ficha, or null when the person kept it. */
export function useCancelar() {
  const confirmar = useConfirmar();
  const act = useAction();
  return useCallback(async (a: { id: number; nome: string }) => {
    let motivo = "";
    const sim = await confirmar({
      titulo: "Cancelar o exame?",
      texto: (
        <div className="col" style={{ gap: 14 }}>
          <p style={{ margin: 0 }}>O exame de {a.nome} sai da agenda e da fila. Se precisar dele depois, é só marcar de novo.</p>
          <Field label="Motivo (opcional)">
            <input className="input" maxLength={300} autoComplete="off" onChange={(e) => { motivo = e.target.value; }} />
          </Field>
        </div>
      ),
      confirmar: "Cancelar o exame", cancelar: "Manter o exame", perigo: true,
    });
    if (!sim) return null;
    return act(() => api.post<Ficha>(`/oc/atendimentos/${a.id}/cancelar`, { motivo: motivo.trim() }), "Exame cancelado.", ["/oc/"]);
  }, [confirmar, act]);
}

/** The day and time of an exam: marking one the company asked for (its preferred date, written by the portal in the
 *  note, comes filled in) or moving one already marked. The free times of the companies' agenda come as quick picks. */
export function MarcarDrawer({ a, hoje, onClose }: { a: { id: number; nome: string; agendado_para: string | null; observacao_empresa?: string }; hoje: string; onClose: () => void }) {
  const act = useAction();
  const pref = /Prefere (\d{2})\/(\d{2})\/(\d{4})/.exec(a.observacao_empresa ?? "");
  const preferida = pref ? `${pref[3]}-${pref[2]}-${pref[1]}` : null;
  const [inicial] = useState(() => a.agendado_para?.slice(0, 16) ?? (preferida && preferida >= hoje ? `${preferida}T08:00` : ""));
  const [quando, setQuando] = useState(inicial);
  const passou = !!quando && quando.slice(0, 10) < hoje;
  const salvar = async () => {
    const r = await act(() => api.patch<Ficha>(`/oc/atendimentos/${a.id}`, { agendado_para: quando }), `Exame de ${first(a.nome)} marcado para ${dataHoraBr(quando)}.`, ["/oc/"]);
    if (r) onClose();
  };
  return (
    <Drawer centro pequeno title={a.agendado_para ? "Remarcar o exame" : "Marcar o dia do exame"} sub={a.nome} onClose={onClose} sujo={quando !== inicial}
      footer={<>
        <button type="button" className="btn ghost" onClick={onClose}>Voltar</button>
        <button type="button" className="btn primary" disabled={!quando || passou} onClick={salvar}><CalendarClock size={16} />{a.agendado_para ? "Remarcar" : "Marcar"}</button>
      </>}>
      <div className="form">
        <Field label="Dia e hora" hint={preferida ? `A empresa pediu de preferência ${dataBr(preferida)}.` : undefined}>
          <input className="input" type="datetime-local" value={quando} min={`${hoje}T00:00`} onChange={(e) => setQuando(e.target.value)} autoFocus />
        </Field>
        {passou && <p className="small at-ruim" role="alert">Esse dia já passou: escolha hoje ou um dia à frente.</p>}
        <HorariosLivres hoje={hoje} quando={quando} onEscolher={setQuando} />
      </div>
    </Drawer>
  );
}

/* ---------------------------------------------------------------- a recepção (app/recepcao.py) */
/** A call on the waiting room's panel; `nome` is what the TV shows (the first name and the surname's initial). */
export interface Chamada { id: number; atendimento_id: number; nome: string; sala: string; chamado_por: string; chamado_em: string }
/** GET /oc/painel-chamada: the rooms, the TV's link (a path) and today's calls, newest first. */
export interface PainelChamada { salas: string[]; link: string | null; chamadas: Chamada[]; nota: string }
/** GET /oc/agenda-config: the times the companies book by themselves in the portal (dias: 0 is Monday). */
export interface AgendaConfig {
  ligada: boolean; dias: number[]; periodos: { inicio: string; fim: string }[]; intervalo: number; vagas: number; antecedencia_horas: number; dias_a_frente: number;
}
interface Horario { hora: string; quando: string; livres: number }
/** GET /oc/horarios: each day with its times and how many places are free (holidays and the too-soon left out). */
interface ListaHorarios { config: AgendaConfig; dias: { dia: string; horarios: Horario[] }[] }
interface Lembrete { atendimento_id: number; nome: string; empresa: string; tipo_nome: string; agendado_para: string; telefone: string; lembrete_em: string | null }
/** GET /oc/lembretes: the exams marked for a day (tomorrow when none is asked). */
interface ListaLembretes { dia: string; lembretes: Lembrete[] }
/** POST /oc/lembretes: the message with each exam's preparation, ready for WhatsApp. */
interface MensagemLembrete { mensagem: string; telefone: string; whatsapp: string | null }

/** Who works the queue (app/recepcao.py FILA): calls on the panel, prints the guide, sees the free times. */
const FILA: Permissao[] = ["atend_ver", "atend_editar", "triagem", "audiometria", "psicossocial", "exames_lancar", "exame_clinico", "aso_emitir"];
/** The exams that have not happened yet: the guide is for them. */
const ANTES_DO_EXAME: StatusAtendimento[] = ["solicitado", "agendado", "aguardando", "em_atendimento"];

/** What this person may do at the reception (the server checks every request anyway). */
export function useRecepcao() {
  const { pode } = useAcesso();
  return {
    fila: FILA.some((p) => pode(p)),
    configura: pode("atend_editar") || pode("configuracoes"),  // the rooms, the TV's link, the companies' hours
    lembretes: pode("atend_ver") || pode("atend_editar"),
    lembrar: pode("atend_editar"),
  };
}
/** The rooms and today's calls, fresh with the queue (every 30 seconds and after each call). */
export const useChamadas = (sim: boolean) => useData<PainelChamada>(sim ? "/oc/painel-chamada" : null, 30000, true);
/** A person's latest call today (the server lists them newest first). */
export const chamadaDe = (p: PainelChamada | null | undefined, id: number) => p?.chamadas.find((c) => c.atendimento_id === id) ?? null;
export const podeGuia = (s: StatusAtendimento) => ANTES_DO_EXAME.includes(s);

// the room this person called to last, on this browser: it comes marked, with the focus, in the next call's menu
const SALA = "navid:oc-sala";
const salaUsada = () => { try { return localStorage.getItem(SALA) ?? ""; } catch { return ""; } };
const guardarSala = (s: string) => { try { localStorage.setItem(SALA, s); } catch { /* private mode: it is just not remembered */ } };

/** "Chamar": the rooms in a small menu beside the button, one of them marked and with the focus, so Enter calls there: the
 *  room this worker was called to today (calling again is mostly to the same room), else the last one this member of
 *  the team used. The call goes to the waiting room's TV. The menu is drawn over the page, so the cards below it never
 *  cover it; the arrows walk the rooms, Esc closes it. */
export function BotaoChamar({ a, salas, chamada, principal }: { a: { id: number; nome: string }; salas: string[]; chamada: Chamada | null; principal?: boolean }) {
  const act = useAction();
  const toast = useToast();
  const [pos, setPos] = useState<CSSProperties | null>(null);
  const botao = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const id = useId();
  const aberto = !!pos;
  const lista = salas.length ? salas : ["Recepção"];
  const ultima = chamada && lista.includes(chamada.sala) ? chamada.sala : salaUsada();
  /** Under the button, or over it when the window (or the phone's tab bar) ends first; null once it left the window. */
  const lugar = useCallback((): CSSProperties | null => {
    const r = botao.current?.getBoundingClientRect();
    if (!r || r.bottom < 0 || r.top > window.innerHeight) return null;
    const alto = 40 + lista.length * (window.innerWidth <= 860 ? 44 : 38);
    const left = Math.max(8, Math.min(r.left, window.innerWidth - 240));
    const chao = window.innerHeight - (document.querySelector<HTMLElement>(".bottom-nav")?.offsetHeight ?? 0);
    return r.bottom + 4 + alto <= chao || r.top < alto ? { top: r.bottom + 4, left } : { bottom: Math.max(8, window.innerHeight - r.top + 4), left };
  }, [lista.length]);
  useEffect(() => {
    if (!aberto) return;
    (menu.current?.querySelector<HTMLButtonElement>("[data-ultima]") ?? menu.current?.querySelector<HTMLButtonElement>("[role=menuitem]"))?.focus({ preventScroll: true });
    const fora = (e: MouseEvent) => { if (!menu.current?.contains(e.target as Node) && !botao.current?.contains(e.target as Node)) setPos(null); };
    const seguir = () => setPos(lugar());  // the page scrolled: the menu follows its button
    document.addEventListener("mousedown", fora);
    window.addEventListener("scroll", seguir, true);
    window.addEventListener("resize", seguir);
    return () => {
      document.removeEventListener("mousedown", fora);
      window.removeEventListener("scroll", seguir, true);
      window.removeEventListener("resize", seguir);
    };
  }, [aberto, lugar]);
  const fechar = () => { setPos(null); botao.current?.focus(); };
  const teclas = (e: KeyboardEvent) => {
    const itens = Array.from(menu.current?.querySelectorAll<HTMLButtonElement>("[role=menuitem]") ?? []);
    const i = itens.indexOf(document.activeElement as HTMLButtonElement);
    const ir = (n: number) => { e.preventDefault(); itens[(n + itens.length) % itens.length]?.focus(); };
    if (e.key === "ArrowDown") ir(i + 1);
    else if (e.key === "ArrowUp") ir(i - 1);
    else if (e.key === "Home") ir(0);
    else if (e.key === "End") ir(itens.length - 1);
    else if (e.key === "Escape" || e.key === "Tab") { e.preventDefault(); e.stopPropagation(); fechar(); }
  };
  const chamar = async (sala: string) => {
    fechar();
    guardarSala(sala);
    const r = await act(() => api.post<Chamada>("/oc/chamadas", { atendimento_id: a.id, sala }), undefined, ["/oc/painel-chamada"]);
    if (r) toast(`${r.nome} chamado(a) para ${r.sala} no painel.`);
  };
  // on a card the button stays short (the line above it already says the last call); the ficha's header says it whole
  const rotulo = chamada ? "Chamar de novo" : "Chamar";
  return (
    <>
      <button ref={botao} type="button" className={`btn ${principal ? "primary" : "sm"}`} aria-haspopup="menu" aria-expanded={aberto} aria-controls={aberto ? id : undefined}
        aria-label={`${rotulo} no painel: ${a.nome}`} onClick={() => setPos(aberto ? null : lugar())}>
        <Megaphone size={principal ? 16 : 14} />{principal ? rotulo : "Chamar"}
      </button>
      {pos && createPortal(
        <div ref={menu} id={id} className="rc-menu" role="menu" aria-label={`Chamar ${first(a.nome)} para a sala`} style={pos} onKeyDown={teclas}>
          <span className="rc-menu-t" aria-hidden>Chamar {first(a.nome)} para</span>
          {lista.map((s) => (
            <button key={s} type="button" role="menuitem" data-ultima={s === ultima ? "" : undefined} onClick={() => void chamar(s)}>
              <span className="grow ellipsis">{s}</span>
              {s === ultima && <span className="rc-menu-ultima"><Check size={14} aria-hidden /> a última
                <span className="sr-only">{chamada ? `, para onde ${first(a.nome)} foi chamado(a)` : " que você usou"}</span></span>}
            </button>
          ))}
        </div>,
        document.body,
      )}
    </>
  );
}

/** The guide the worker takes (or the company sends): who, the exam, each exam's preparation, where and when. */
export function BotaoGuia({ a, grande }: { a: { id: number; nome: string }; grande?: boolean }) {
  return (
    <button type="button" className={`btn ${grande ? "" : "sm"}`} aria-label={`Guia de encaminhamento: ${a.nome}`} onClick={() => abrirFolha(`/oc/atendimentos/${a.id}/guia`)}>
      <FileText size={grande ? 16 : 14} />Guia
    </button>
  );
}

/** The next free times of the companies' agenda (the same the portal offers), as quick picks under the date field: one
 *  touch fills it, and the clinic can still type any day and time. Only while the clinic lets the companies book. */
function HorariosLivres({ hoje, quando, onEscolher }: { hoje: string; quando: string; onEscolher: (q: string) => void }) {
  const { data } = useData<ListaHorarios>(`/oc/horarios?de=${hoje}&dias=7`);
  const [dia, setDia] = useState<string | null>(null);
  const rotulo = useId();
  if (!data?.config.ligada) return null;
  const dias = data.dias.map((d) => ({ dia: d.dia, livres: d.horarios.filter((h) => h.livres > 0) })).filter((d) => d.livres.length).slice(0, 6);
  if (!dias.length) return <p className="tiny muted">A agenda das empresas não tem horário livre nos próximos dias: escreva o dia e a hora acima.</p>;
  const atual = dias.find((d) => d.dia === dia) ?? dias.find((d) => d.dia === quando.slice(0, 10)) ?? dias[0];
  return (
    <div className="field rc-livres">
      <span id={rotulo}>Horários livres</span>
      <div className="toggle-row" role="group" aria-labelledby={rotulo}>
        {dias.map((d) => (
          <button key={d.dia} type="button" className={`opt ${d.dia === atual.dia ? "on" : ""}`} aria-pressed={d.dia === atual.dia}
            aria-label={`${DIAS[parse(d.dia).getDay()]}, ${dm(d.dia)}: ${plural(d.livres.length, "horário livre", "horários livres")}`} onClick={() => setDia(d.dia)}>
            {diaCurto(d.dia)}
          </button>
        ))}
      </div>
      <div className="rc-horas" role="group" aria-label={`Horários livres de ${DIAS[parse(atual.dia).getDay()]}, ${dm(atual.dia)}`}>
        {atual.livres.map((h) => (
          <button key={h.quando} type="button" className="rc-hora" aria-pressed={quando === h.quando}
            aria-label={`${h.hora}, ${plural(h.livres, "vaga livre", "vagas livres")}`} onClick={() => onEscolher(h.quando)}>{h.hora}</button>
        ))}
      </div>
      <span className="hint">Os mesmos horários que as empresas veem no portal. Para outro horário, escreva no campo acima.</span>
    </div>
  );
}

/* ---------------------------------------------------------------- the page */
export default function Atendimentos() {
  const loc = useLocation();
  const { ov } = useApp();
  const { pode } = useAcesso();
  const rec = useRecepcao();
  const editar = pode("atend_editar");
  const asoPode = editar || pode("aso_emitir") || pode("exame_clinico");
  const pedida = loc.params.get("aba");
  const aba: Aba = ABAS.find(([k]) => k === pedida && (k !== "lembretes" || rec.lembretes))?.[0] ?? "hoje";
  const { data: cat } = useCatalogoOc();
  // the companies' requests: their count on the tab and their list (one request for both); its answer brings the
  // server's day, which the other tabs follow (never the browser's)
  const pedidos = useData<ListaAtendimentos>("/oc/atendimentos?status=solicitado", 60000, true);
  // tomorrow's exams without a reminder: the count on their tab (the same request as the tab's own, on its first day)
  const lembretes = useData<ListaLembretes>(rec.lembretes ? "/oc/lembretes" : null, 60000, true);
  const agora = ov?.agora ?? isoMin(new Date());
  const hoje = pedidos.data?.hoje ?? agora.slice(0, 10);
  const novoId = Number(loc.params.get("novo")) || null;
  const novoPedido = loc.params.has("novo");  // ?novo=sim (the overview's button) opens it with no one chosen yet
  const [novo, setNovo] = useState<{ quando?: string } | null>(null);
  const [marcar, setMarcar] = useState<AtendimentoLinha | null>(null);
  const [painel, setPainel] = useState(false);
  const cancelar = useCancelar();
  const irAba = (k: Aba) => navigate(`/atendimentos${k === "hoje" ? "" : `?aba=${k}`}`, true);
  const fecharNovo = () => {
    setNovo(null);
    if (!novoPedido) return;
    const q = new URLSearchParams(loc.params);
    q.delete("novo");
    navigate(`/atendimentos${q.size ? `?${q}` : ""}`, true);
  };
  const abrirNovo = editar ? (quando?: string) => setNovo({ quando }) : null;
  const semLembrete = lembretes.data?.lembretes.filter((l) => !l.lembrete_em).length;
  const abas = ABAS.filter(([k]) => k !== "lembretes" || rec.lembretes)
    .map(([k, l]) => [k, l, k === "pedidos" ? pedidos.data?.atendimentos.length : k === "lembretes" ? semLembrete : undefined] as [Aba, string, number | undefined]);
  return (
    <>
      <PageHead title="Atendimentos" sub="A fila do dia, a agenda dos exames e os pedidos das empresas.">
        <div className="row wrap" style={{ gap: 8, justifyContent: "center" }}>
          {editar && <button type="button" className="btn primary" onClick={() => setNovo({})}><Plus size={16} />Novo atendimento</button>}
          {rec.fila && <button type="button" className="btn" onClick={() => setPainel(true)}><Tv size={16} />Painel de chamada</button>}
        </div>
      </PageHead>
      <Abas rotulo="Atendimentos" abas={abas} aba={aba} setAba={irAba} />
      <div role="tabpanel" aria-label={ABAS.find(([k]) => k === aba)?.[1]} className="col at-painel">
        {aba === "hoje" && <Fila hoje={hoje} agora={agora} editar={editar} aso={asoPode} onNovo={abrirNovo && (() => abrirNovo())} />}
        {aba === "agenda" && <AgendaSemana hoje={hoje} agora={agora} onMarcar={abrirNovo} />}
        {aba === "pedidos" && <Pedidos data={pedidos.data} error={pedidos.error} reload={pedidos.reload} editar={editar} guia={rec.fila} onAgendar={setMarcar}
          onCancelar={(a) => void cancelar(a)} />}
        {aba === "lembretes" && <Lembretes hoje={hoje} />}
        {aba === "todos" && <Todos cat={cat} hoje={hoje} />}
      </div>
      {editar && cat && (novo || novoPedido) && (
        <NovoAtendimento key={novoId ?? "novo"} cat={cat} hoje={hoje} tid={novoId} quando={novo?.quando} onClose={fecharNovo} />
      )}
      {marcar && <MarcarDrawer a={marcar} hoje={hoje} onClose={() => setMarcar(null)} />}
      {painel && <PainelChamadaDrawer onClose={() => setPainel(false)} />}
    </>
  );
}

/* ---------------------------------------------------------------- hoje: the queue, by step */
type Coluna = { chave: string; titulo: string; etapas: Etapa[]; vazio: string };
const COLUNAS: Coluna[] = [
  { chave: "agendados", titulo: "Agendados", etapas: ["pedido", "agendado"], vazio: "Ninguém mais marcado para hoje." },
  { chave: "triagem", titulo: "Recepção e triagem", etapas: ["recepcao", "triagem"], vazio: "Ninguém esperando a triagem." },
  { chave: "exames", titulo: "Exames complementares", etapas: ["exames"], vazio: "Nenhum exame complementar por fazer." },
  { chave: "medico", titulo: "Exame clínico", etapas: ["medico"], vazio: "Ninguém esperando o exame clínico." },
  { chave: "aso", titulo: "ASO a entregar", etapas: ["aso"], vazio: "Nenhum ASO esperando a entrega." },
];
const ENCERRADOS: Etapa[] = ["entregue", "faltou", "cancelado"];

/** Who is in the clinic goes by the order of arrival; a finished one by when it finished; the rest by the time marked. */
const ordemNaFila = (a: AtendimentoLinha) =>
  (naClinica(a.status) ? a.chegada_em : a.etapa === "aso" || a.etapa === "entregue" ? a.concluido_em : null) ?? quandoDe(a);

function Fila({ hoje, agora, editar, aso, onNovo }: { hoje: string; agora: string; editar: boolean; aso: boolean; onNovo: (() => void) | null }) {
  const { data, error, reload } = useData<ListaAtendimentos>(`/oc/atendimentos?dia=${hoje}`, 30000, true);
  const { fila } = useRecepcao();
  const { data: painel } = useChamadas(fila);
  const act = useAction();
  const toast = useToast();
  if (error && !data) return <ErrorBox msg={error} retry={reload} />;
  if (!data) return <Loading />;
  const lista = [...data.atendimentos].sort((x, y) => ordemNaFila(x).localeCompare(ordemNaFila(y)));
  const ativos = lista.filter((a) => !ENCERRADOS.includes(a.etapa));
  const encerrados = lista.filter((a) => ENCERRADOS.includes(a.etapa));
  const chegou = (a: AtendimentoLinha) => act(() => api.post(`/oc/atendimentos/${a.id}/chegou`, {}), `Chegada de ${first(a.nome)} registrada.`, ["/oc/"]);
  const faltou = async (a: AtendimentoLinha) => {
    const r = await act(() => api.post(`/oc/atendimentos/${a.id}/faltou`, {}), undefined, ["/oc/"]);
    if (!r) return;
    const marcado = a.agendado_para;
    // marking the same time again puts it back among the scheduled (PATCH accepts a missed exam)
    toast(`${first(a.nome)} ficou como “não compareceu”.`, false, marcado ? {
      rotulo: "Desfazer", fazer: () => { void act(() => api.patch(`/oc/atendimentos/${a.id}`, { agendado_para: marcado }), "Voltou para os agendados.", ["/oc/"]); },
    } : undefined);
  };
  const entregar = (a: AtendimentoLinha) => act(() => api.post(`/oc/atendimentos/${a.id}/entregar`, {}), `Entrega do ASO de ${first(a.nome)} registrada.`, ["/oc/"]);
  const acoes = (a: AtendimentoLinha): ReactNode => {
    const guia = fila && podeGuia(a.status) ? <BotaoGuia a={a} /> : null;
    if ((a.etapa === "agendado" || a.etapa === "pedido") && editar) return <>
      <button type="button" className="btn sm primary" aria-label={`Chegou: ${a.nome}`} onClick={() => void chegou(a)}><UserCheck size={14} />Chegou</button>
      {a.status === "agendado" && <button type="button" className="btn sm" aria-label={`Faltou: ${a.nome}`} onClick={() => void faltou(a)}><UserX size={14} />Faltou</button>}
      {guia}
    </>;
    if (naClinica(a.status) && fila && painel) return <><BotaoChamar a={a} salas={painel.salas} chamada={chamadaDe(painel, a.id)} />{guia}</>;
    if (a.etapa === "aso" && aso) return <>
      <button type="button" className="btn sm primary" aria-label={`Entregar ASO: ${a.nome}`} onClick={() => void entregar(a)}><PackageCheck size={14} />Entregar ASO</button>
      <button type="button" className="btn sm" aria-label={`Imprimir ASO: ${a.nome}`} onClick={() => abrirFolha(`/oc/atendimentos/${a.id}/aso`)}><Printer size={14} />Imprimir ASO</button>
    </>;
    return guia;
  };
  const agoraNa = lista.filter((a) => naClinica(a.status)).length;
  const feitos = lista.filter((a) => a.status === "concluido").length;
  const faltas = lista.filter((a) => a.status === "faltou").length;
  const doDia = lista.filter((a) => a.status !== "cancelado").length;
  return (
    <>
      {lista.length > 0 && (
        <p className="small muted" aria-live="polite">
          {plural(doDia, "exame hoje", "exames hoje")}: {agoraNa === 0 ? "ninguém na clínica agora" : agoraNa === 1 ? "1 pessoa na clínica agora" : `${agoraNa} pessoas na clínica agora`}, {plural(feitos, "concluído", "concluídos")}
          {faltas ? `, ${plural(faltas, "falta", "faltas")}` : ""}.
        </p>
      )}
      {lista.length === 0 ? (
        <section className="card">
          <Vazio cena="fila-vazia" titulo="Nenhum exame para hoje"
            acao={onNovo && <button type="button" className="btn primary" onClick={onNovo}><Plus size={16} />Novo atendimento</button>}>
            Os exames marcados para hoje e quem chegar sem hora marcada aparecem aqui, etapa por etapa.
          </Vazio>
        </section>
      ) : (
        <div className="at-quadro">
          {COLUNAS.map((c) => {
            const itens = ativos.filter((a) => c.etapas.includes(a.etapa));
            return (
              <section key={c.chave} className="at-coluna" aria-labelledby={`at-col-${c.chave}`}>
                <div className="at-coluna-h"><h2 id={`at-col-${c.chave}`}>{c.titulo}</h2><span className="n">{itens.length}</span></div>
                {itens.length === 0 ? <p className="at-coluna-vazia">{c.vazio}</p> : (
                  <ul className="at-cartoes">
                    {itens.map((a) => <Cartao key={a.id} quadro a={a} hoje={hoje} agora={agora} chamada={naClinica(a.status) ? chamadaDe(painel, a.id) : null}>{acoes(a)}</Cartao>)}
                  </ul>
                )}
              </section>
            );
          })}
        </div>
      )}
      {encerrados.length > 0 && (
        <details className="card at-encerrados">
          <summary>Entregues e encerrados <span className="muted num">({encerrados.length})</span></summary>
          <ul className="at-cartoes at-cartoes-grade">{encerrados.map((a) => <Cartao key={a.id} a={a} hoje={hoje} agora={agora} />)}</ul>
        </details>
      )}
    </>
  );
}

/** One person in the queue: the whole card opens the ficha (its name is the link); the buttons act on their own. Who is
 *  in the clinic shows how long they have been waiting and their last call on the panel, fresh with the queue. */
function Cartao({ a, hoje, agora, chamada, quadro, children }: { a: AtendimentoLinha; hoje: string; agora: string; chamada?: Chamada | null; quadro?: boolean; children?: ReactNode }) {
  const dentro = naClinica(a.status) && !!a.chegada_em;
  // every time goes with its label ("marcado 08:00", "chegou 21:05"): a bare time read as the wrong one
  const horarios: [string, string][] = [];
  if (a.agendado_para) horarios.push(["marcado", a.agendado_para]);
  if (dentro) horarios.push(["chegou", a.chegada_em ?? ""]);
  else if ((a.etapa === "aso" || a.etapa === "entregue") && a.concluido_em) horarios.push(["concluído", a.concluido_em]);
  else if (!a.agendado_para && a.chegada_em) horarios.push(["chegou", a.chegada_em]);
  const outro = (t: string) => !!t && t.slice(0, 10) !== hoje;
  const chegada = dentro ? a.chegada_em ?? "" : "";
  // waiting since the arrival today ("esperando há 25 min"); an arrival on another day keeps the plain "ontem"
  const espera = dentro && !outro(chegada) ? minutos(chegada, agora) : null;
  const antes = dentro && outro(chegada) ? ago(chegada, agora) : "";
  const pendentes = a.etapa === "exames" ? a.exames.filter((e) => e.status === "pendente").map((e) => e.nome) : [];
  const etapa = ETAPA_NOME[a.etapa];
  return (
    <li className={`at-cartao ${a.status === "cancelado" || a.status === "faltou" ? "fora" : ""}`}>
      <span className="row wrap at-cartao-hora">
        {horarios.length === 0 ? <span className="tiny muted">sem hora marcada</span> : horarios.map(([r, t]) => (
          <span key={r} className="at-cartao-h">
            <span className="tiny muted">{r}</span> <span className="at-hora">{outro(t) ? `${dm(t)} ` : ""}{hora(t)}</span>
          </span>
        ))}
        {espera !== null && espera >= 1 && <span className={`tiny rc-espera ${espera >= 60 ? "longa" : ""}`}>esperando há {duracaoTxt(espera)}</span>}
        {antes && antes !== "agora" && <span className="tiny faint">{antes}</span>}
      </span>
      <a className="at-nome" href={`/atendimentos/${a.id}`} onClick={onLink(`/atendimentos/${a.id}`)}>{a.nome}</a>
      <span className="tiny muted">{a.empresa}</span>
      <span className="row wrap" style={{ gap: 6 }}>
        <span className="tiny">{TIPO_NOME[a.tipo]}</span>
        {/* in the board the column already says the step: only the progress bar shows there (atendimento.css) */}
        <span className="at-cartao-etapa" title={quadro ? `Etapa: ${etapa}` : undefined}><EtapaChip e={a.etapa} />{quadro && <span className="sr-only">Etapa: {etapa}</span>}</span>
        {a.origem === "portal" && <Chip tone="outline">portal</Chip>}
      </span>
      {pendentes.length > 0 && <span className="tiny">Falta: {pendentes.join(", ")}</span>}
      {chamada && <span className="tiny rc-chamado"><Megaphone size={12} aria-hidden />Chamado(a) às {hora(chamada.chamado_em)} para {chamada.sala}</span>}
      {children && <span className="at-acoes">{children}</span>}
    </li>
  );
}

/* ---------------------------------------------------------------- agenda: the week */
function AgendaSemana({ hoje, agora, onMarcar }: { hoje: string; agora: string; onMarcar: ((quando?: string) => void) | null }) {
  const loc = useLocation();
  const { fila, configura } = useRecepcao();
  const { data: cfg } = useData<AgendaConfig>(fila ? "/oc/agenda-config" : null);
  const [horarios, setHorarios] = useState(false);
  const esta = segundaDe(hoje);
  const pedida = dataValida(loc.params.get("semana"));
  const ini = pedida ? segundaDe(pedida) : esta;
  const fim = somaDias(ini, 6);
  const { data, error, reload } = useData<ListaAtendimentos>(`/oc/atendimentos?de=${ini}&ate=${fim}`, 60000);
  const ir = (s: string) => navigate(`/atendimentos?aba=agenda${s === esta ? "" : `&semana=${s}`}`, true);
  const doDia = (ds: string) => (data?.atendimentos ?? []).filter((a) => quandoDe(a).slice(0, 10) === ds)
    .sort((x, y) => quandoDe(x).localeCompare(quandoDe(y)));
  // a new exam on a day of the week: today at the next whole hour, another day at 8 o'clock
  const horaDe = (ds: string) => (ds === hoje ? `${hoje}T${String(Math.min(23, Number(agora.slice(11, 13)) + 1)).padStart(2, "0")}:00` : `${ds}T08:00`);
  return (
    <>
      <div className="row wrap rc-semana">
        <div className="row wrap at-semana" role="group" aria-label="Semana">
          <button type="button" className="btn sm" onClick={() => ir(somaDias(ini, -7))}><ChevronLeft size={15} />Anterior</button>
          <button type="button" className="btn sm" disabled={ini === esta} onClick={() => ir(esta)}>Esta semana</button>
          <button type="button" className="btn sm" onClick={() => ir(somaDias(ini, 7))}>Próxima<ChevronRight size={15} /></button>
          <b className="at-semana-t" aria-live="polite">{dm(ini)} a {dm(fim)}{ini === esta ? ", esta semana" : ""}</b>
        </div>
        {configura && cfg && (
          <button type="button" className="btn sm rc-portal-btn" onClick={() => setHorarios(true)}><CalendarCog size={15} />Horários das empresas</button>
        )}
      </div>
      {cfg?.ligada && <p className="rc-portal-linha"><CalendarCheck size={15} aria-hidden /><span>{resumoAgenda(cfg)}</span></p>}
      {error && !data ? <ErrorBox msg={error} retry={reload} /> : !data ? <Loading /> : (
        <div className="at-dias">
          {Array.from({ length: 7 }, (_, i) => somaDias(ini, i)).map((ds, i) => {
            const itens = doDia(ds);
            if (i >= 5 && !itens.length) return null;  // the weekend only when something is marked on it
            return (
              <section key={ds} className={`card at-dia ${itens.length ? "" : "at-dia-vazio"} ${ds === hoje ? "hoje" : ""}`} aria-labelledby={`at-dia-${ds}`}>
                <div className="card-h">
                  <h2 className="h3" id={`at-dia-${ds}`}>{DIAS[parse(ds).getDay()]}, {dm(ds)}{ds === hoje ? " (hoje)" : ""}</h2>
                  <span className="small muted">{itens.length ? plural(itens.length, "exame", "exames") : "Nada marcado."}</span>
                  {onMarcar && ds >= hoje && (
                    <button type="button" className="btn sm" aria-label={`Marcar exame: ${DIAS[parse(ds).getDay()]}, ${dm(ds)}`} onClick={() => onMarcar(horaDe(ds))}>
                      <Plus size={14} />Marcar</button>
                  )}
                </div>
                {itens.length > 0 && (
                  <ul className="list at-linhas">
                    {itens.map((a) => {
                      const guia = fila && podeGuia(a.status);
                      return (
                        <li key={a.id} className={`${a.status === "cancelado" || a.status === "faltou" ? "done" : ""} ${guia ? "rc-com-acao" : ""}`}>
                          <a className="at-linha" href={`/atendimentos/${a.id}`} onClick={onLink(`/atendimentos/${a.id}`)}>
                            <span className="time">{hora(quandoDe(a)) || "—"}</span>
                            <span className="col grow" style={{ gap: 1 }}>
                              <b className="ellipsis">{a.nome}</b>
                              <span className="tiny muted ellipsis">{a.empresa} · {TIPO_NOME[a.tipo]}</span>
                            </span>
                            <EtapaChip e={a.etapa} />
                          </a>
                          {guia && <BotaoGuia a={a} />}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            );
          })}
          {data.atendimentos.length === 0 && <p className="small muted">Nenhum exame nesta semana{onMarcar ? ". Use “Marcar” no dia que quiser." : "."}</p>}
        </div>
      )}
      {horarios && cfg && <HorariosDrawer cfg={cfg} hoje={hoje} onClose={() => setHorarios(false)} />}
    </>
  );
}

/* ---------------------------------------------------------------- the companies' hours (agenda-config) */
const SEMANA: [string, string][] = [["Seg", "Segunda"], ["Ter", "Terça"], ["Qua", "Quarta"], ["Qui", "Quinta"], ["Sex", "Sexta"], ["Sáb", "Sábado"], ["Dom", "Domingo"]];
const SEMANA_CURTA = ["seg.", "ter.", "qua.", "qui.", "sex.", "sáb.", "dom."];
const INTERVALOS = [5, 10, 15, 20, 30, 40, 45, 60, 90, 120];
const ANTECEDENCIAS: [number, string][] = [[0, "Nenhuma: pode marcar para daqui a pouco"], [1, "1 hora"], [2, "2 horas"], [4, "4 horas"], [12, "12 horas"],
  [24, "1 dia (24 horas)"], [48, "2 dias"], [72, "3 dias"], [168, "1 semana"]];
const emMin = (h: string) => Number(h.slice(0, 2)) * 60 + Number(h.slice(3, 5));
const deMin = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
/** "a, b e c". */
const emFrase = (xs: string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(", ")} e ${xs[xs.length - 1]}` : xs[0] ?? "");
/** "de seg. a sex.", or "seg., qua. e sex." when the days are not in a row. */
function diasTxt(dias: number[]) {
  const d = [...dias].sort((x, y) => x - y);
  if (d.length >= 3 && d.every((x, i) => !i || x === d[i - 1] + 1)) return `de ${SEMANA_CURTA[d[0]]} a ${SEMANA_CURTA[d[d.length - 1]]}`;
  return emFrase(d.map((x) => SEMANA_CURTA[x]));
}
const periodosTxt = (ps: AgendaConfig["periodos"]) => emFrase(ps.map((p) => `das ${p.inicio} às ${p.fim}`));
/** The line under the week: what the companies can book right now. */
const resumoAgenda = (c: AgendaConfig) =>
  `As empresas marcam pelo portal ${diasTxt(c.dias)}, ${periodosTxt(c.periodos)}, de ${c.intervalo} em ${c.intervalo} minutos, até ${plural(c.vagas, "pessoa", "pessoas")} por horário.`;

type FormAgenda = Omit<AgendaConfig, "vagas" | "dias_a_frente"> & { vagas: string; dias_a_frente: string };
const formAgenda = (c: AgendaConfig): FormAgenda => ({
  ...c, dias: [...c.dias].sort((x, y) => x - y), periodos: c.periodos.length ? c.periodos.map((p) => ({ ...p })) : [{ inicio: "08:00", fim: "12:00" }],
  vagas: String(c.vagas), dias_a_frente: String(c.dias_a_frente),
});
/** What keeps the form from being saved, in the server's own terms (app/recepcao.py _valida_agenda). */
function errosAgenda(f: FormAgenda): string[] {
  const out: string[] = [];
  const ps = f.periodos;
  if (ps.some((p) => !p.inicio || !p.fim || p.fim <= p.inicio)) out.push("Cada período precisa de um início antes do fim, como 07:30 e 11:00.");
  else if ([...ps].sort((x, y) => x.inicio.localeCompare(y.inicio)).some((p, i, s) => i > 0 && p.inicio < s[i - 1].fim)) out.push("Os dois períodos se cruzam: um precisa acabar antes do outro começar.");
  if (f.ligada && !f.dias.length) out.push("Escolha pelo menos um dia da semana.");
  const v = Number(f.vagas), d = Number(f.dias_a_frente);
  if (!/^\d+$/.test(f.vagas.trim()) || v < 1 || v > 30) out.push("Pessoas por horário: de 1 a 30.");
  if (!/^\d+$/.test(f.dias_a_frente.trim()) || d < 1 || d > 120) out.push("Até quantos dias à frente: de 1 a 120.");
  return out;
}

/** How the companies book by themselves in the portal: on or off, the weekdays, one or two periods, the time between
 *  slots, how many people per slot, the notice and how far ahead. Below it, the next free times as the portal shows
 *  them (the saved settings, holidays and full slots left out). */
function HorariosDrawer({ cfg, hoje, onClose }: { cfg: AgendaConfig; hoje: string; onClose: () => void }) {
  const act = useAction();
  const [base, setBase] = useState(() => formAgenda(cfg));
  const [f, setF] = useState(base);
  const { data: prev, error: erroPrev } = useData<ListaHorarios>(`/oc/horarios?de=${hoje}&dias=7`);
  const sujo = JSON.stringify(f) !== JSON.stringify(base);
  const erros = errosAgenda(f);
  const set = <K extends keyof FormAgenda>(k: K, v: FormAgenda[K]) => setF((x) => ({ ...x, [k]: v }));
  const setPeriodo = (i: number, m: Partial<{ inicio: string; fim: string }>) => set("periodos", f.periodos.map((p, j) => (j === i ? { ...p, ...m } : p)));
  const maisPeriodo = () => {
    const ultimo = f.periodos[f.periodos.length - 1];
    set("periodos", [...f.periodos, ultimo && ultimo.fim <= "12:00" ? { inicio: "13:30", fim: "17:00" } : { inicio: "18:00", fim: "20:00" }]);
  };
  // the live count of the form, before saving: each period from its start, a slot every `intervalo` while before its end
  const blocos = f.periodos.filter((p) => p.inicio && p.fim && p.fim > p.inicio).map((p) => {
    const n = Math.ceil((emMin(p.fim) - emMin(p.inicio)) / f.intervalo);
    return { n, de: p.inicio, ultimo: deMin(emMin(p.inicio) + (n - 1) * f.intervalo) };
  });
  const porDia = blocos.reduce((s, b) => s + b.n, 0);
  const vagas = Number(f.vagas) || 0;
  const salvar = async () => {
    const r = await act(() => api.put<AgendaConfig>("/oc/agenda-config", {
      ligada: f.ligada, dias: f.dias, periodos: f.periodos.map((p) => ({ inicio: p.inicio.slice(0, 5), fim: p.fim.slice(0, 5) })), intervalo: f.intervalo, vagas: Number(f.vagas), antecedencia_horas: f.antecedencia_horas,
      dias_a_frente: Number(f.dias_a_frente),
    }), f.ligada ? "Horários das empresas salvos." : "Salvo: as empresas continuam pedindo, e a clínica marca o dia.", ["/oc/"]);
    if (r) { const novo = formAgenda(r); setBase(novo); setF(novo); }
  };
  const dias = (prev?.dias ?? []).map((d) => ({ dia: d.dia, livres: d.horarios.filter((h) => h.livres > 0), total: d.horarios.length }));
  const MOSTRA = 14;
  return (
    <Drawer title="Horários das empresas" sub="Quando a empresa pede um exame pelo portal, ela já escolhe um horário livre." onClose={onClose} sujo={sujo}
      footer={<>
        <button type="button" className="btn ghost" onClick={onClose}>{sujo ? "Voltar" : "Fechar"}</button>
        <button type="button" className="btn primary" disabled={!sujo || erros.length > 0} onClick={() => void salvar()}>Salvar</button>
      </>}>
      <div className="form">
        <label className="rc-liga">
          <input type="checkbox" className="switch" checked={f.ligada} onChange={(e) => set("ligada", e.target.checked)} />
          <span className="col" style={{ gap: 2 }}>
            <b className="small">As empresas marcam pelo portal</b>
            <span className="tiny muted">{f.ligada ? "A empresa escolhe o dia e o horário entre os livres; o exame já entra marcado na agenda."
              : "Desligado: a empresa só pede o exame, e a clínica marca o dia em Pedidos das empresas."}</span>
          </span>
        </label>
        <div className="field">
          <span id="rc-dias-l">Dias da semana</span>
          <div className="toggle-row rc-dias" role="group" aria-labelledby="rc-dias-l">
            {SEMANA.map(([curto, longo], i) => (
              <button key={i} type="button" className={`opt ${f.dias.includes(i) ? "on" : ""}`} aria-pressed={f.dias.includes(i)} aria-label={longo}
                onClick={() => set("dias", f.dias.includes(i) ? f.dias.filter((d) => d !== i) : [...f.dias, i].sort((x, y) => x - y))}>{curto}</button>
            ))}
          </div>
          <span className="hint">Os feriados nacionais ficam fora sozinhos.</span>
        </div>
        <div className="field">
          <span id="rc-per-l">Períodos de atendimento</span>
          <div className="rc-periodos" role="group" aria-labelledby="rc-per-l">
            {f.periodos.map((p, i) => (
              <div key={i} className="rc-periodo">
                <span className="small muted">{i ? "e das" : "Das"}</span>
                <input className="input num" type="time" step={300} aria-label={`Início do ${i + 1}º período`} value={p.inicio} onChange={(e) => setPeriodo(i, { inicio: e.target.value })} />
                <span className="small muted">às</span>
                <input className="input num" type="time" step={300} aria-label={`Fim do ${i + 1}º período`} value={p.fim} onChange={(e) => setPeriodo(i, { fim: e.target.value })} />
                {f.periodos.length > 1 && (
                  <button type="button" className="icon-btn" aria-label={`Tirar o ${i + 1}º período`} onClick={() => set("periodos", f.periodos.filter((_, j) => j !== i))}><X size={16} /></button>
                )}
              </div>
            ))}
          </div>
          {f.periodos.length < 2 && <span><button type="button" className="btn sm ghost" onClick={maisPeriodo}><Plus size={14} />Adicionar um período (a tarde, por exemplo)</button></span>}
        </div>
        <div className="rc-campos">
          <Field label="De quanto em quanto tempo">
            <select className="input" value={f.intervalo} onChange={(e) => set("intervalo", Number(e.target.value))}>
              {[...new Set([...INTERVALOS, f.intervalo])].sort((x, y) => x - y).map((n) => <option key={n} value={n}>De {n} em {n} minutos</option>)}
            </select>
          </Field>
          <Field label="Pessoas por horário" hint="Quantos colaboradores a clínica recebe no mesmo horário.">
            <input className="input num" type="number" inputMode="numeric" min={1} max={30} value={f.vagas} onChange={(e) => set("vagas", e.target.value)} />
          </Field>
          <Field label="Antecedência mínima" hint="A empresa não marca em cima da hora.">
            <select className="input" value={f.antecedencia_horas} onChange={(e) => set("antecedencia_horas", Number(e.target.value))}>
              {(ANTECEDENCIAS.some(([n]) => n === f.antecedencia_horas) ? ANTECEDENCIAS
                : [...ANTECEDENCIAS, [f.antecedencia_horas, `${f.antecedencia_horas} horas`] as [number, string]].sort(([x], [y]) => x - y))
                .map(([n, t]) => <option key={n} value={n}>{t}</option>)}
            </select>
          </Field>
          <Field label="Até quantos dias à frente" hint="Até onde a agenda fica aberta para as empresas.">
            <input className="input num" type="number" inputMode="numeric" min={1} max={120} value={f.dias_a_frente} onChange={(e) => set("dias_a_frente", e.target.value)} />
          </Field>
        </div>
        {erros.length > 0 ? <p className="small at-ruim" role="alert">{erros.join(" ")}</p> : porDia > 0 && (
          <p className="rc-resumo" aria-live="polite">
            Por dia, {plural(porDia, "horário", "horários")} ({emFrase(blocos.map((b) => (b.n === 1 ? `às ${b.de}` : `das ${b.de} às ${b.ultimo}`)))}),
            até {plural(porDia * vagas, "colaborador", "colaboradores")}.
          </p>
        )}
      </div>
      <section className="rc-secao" aria-labelledby="rc-prev-t" style={{ marginTop: 8 }}>
        <h3 id="rc-prev-t">{base.ligada ? "Os próximos horários livres no portal" : "Os horários que as empresas veriam"}</h3>
        <p className="tiny muted">{sujo ? "Mostra o que está salvo: salve para ver a mudança aqui." : "Nos próximos 7 dias, sem feriados, sem os horários cheios e respeitando a antecedência."}</p>
        {erroPrev && !prev ? <p className="small at-ruim">{erroPrev}</p> : !prev ? <p className="small faint">Carregando os horários.</p>
          : !dias.length ? <p className="small muted">Nenhum horário nos próximos 7 dias. Confira os dias da semana e os períodos.</p> : (
            <ul className="rc-prev">
              {dias.map((d) => (
                <li key={d.dia}>
                  <b className="small">{diaCurto(d.dia)}</b>
                  <span className="col" style={{ gap: 6, minWidth: 0 }}>
                    <span className="tiny muted">{d.livres.length === d.total ? plural(d.total, "horário livre", "horários livres") : `${d.livres.length} de ${d.total} horários livres`}</span>
                    {d.livres.length > 0 && (
                      <span className="rc-slots">
                        {d.livres.slice(0, MOSTRA).map((h) => <span key={h.quando} className="rc-slot">{h.hora}</span>)}
                        {d.livres.length > MOSTRA && <span className="tiny muted">e mais {d.livres.length - MOSTRA}</span>}
                      </span>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
      </section>
    </Drawer>
  );
}

/* ---------------------------------------------------------------- pedidos: what the companies asked for */
function Pedidos({ data, error, reload, editar, guia, onAgendar, onCancelar }: { data: ListaAtendimentos | null; error: string | null; reload: () => void; editar: boolean;
  guia: boolean; onAgendar: (a: AtendimentoLinha) => void; onCancelar: (a: AtendimentoLinha) => void }) {
  if (error && !data) return <ErrorBox msg={error} retry={reload} />;
  if (!data) return <Loading />;
  // the oldest first: it has waited the longest
  const lista = [...data.atendimentos].sort((x, y) => (x.solicitado_em ?? "").localeCompare(y.solicitado_em ?? ""));
  if (!lista.length) {
    return (
      <section className="card">
        <Vazio cena="tudo-em-dia" titulo="Nenhum pedido esperando">Quando uma empresa pede um exame pelo portal, o pedido aparece aqui para você marcar o dia.</Vazio>
      </section>
    );
  }
  return (
    <>
      <p className="small muted">{plural(lista.length, "pedido esperando o dia", "pedidos esperando o dia")}, do mais antigo para o mais novo.</p>
      <ol className="at-pedidos">
        {lista.map((a) => (
          <li key={a.id} className="card at-pedido">
            <div className="col grow" style={{ gap: 4 }}>
              <span className="row wrap" style={{ gap: 8 }}>
                <a className="strong" href={`/atendimentos/${a.id}`} onClick={onLink(`/atendimentos/${a.id}`)}>{a.nome}</a>
                <Chip tone="brand">{TIPO_NOME[a.tipo]}</Chip>
                {a.origem === "portal" && <Chip tone="outline">portal</Chip>}
              </span>
              <span className="small muted">{[a.empresa, a.cargo_nome, a.setor_nome].filter(Boolean).join(" · ")}</span>
              {a.solicitado_em && <span className="tiny muted">Pedido em {dataHoraBr(a.solicitado_em)}</span>}
              {a.observacao_empresa && <p className="small at-obs">{a.observacao_empresa}</p>}
            </div>
            {(editar || guia) && (
              <div className="row wrap at-pedido-acoes">
                {editar && <button type="button" className="btn sm primary" aria-label={`Agendar: ${a.nome}`} onClick={() => onAgendar(a)}><CalendarClock size={14} />Agendar</button>}
                {guia && <BotaoGuia a={a} />}
                {editar && <button type="button" className="btn sm ghost" aria-label={`Cancelar: ${a.nome}`} onClick={() => onCancelar(a)}>Cancelar</button>}
              </div>
            )}
          </li>
        ))}
      </ol>
    </>
  );
}

/* ---------------------------------------------------------------- lembretes: the day before, by WhatsApp */
/** The exams marked for a day (tomorrow when the address names none), each with its reminder: the message comes from the
 *  server with each exam's preparation (fasting, hearing rest), opens in WhatsApp, and the reminder is marked as sent. */
function Lembretes({ hoje }: { hoje: string }) {
  const loc = useLocation();
  const { fila, lembrar } = useRecepcao();
  const act = useAction();
  const toast = useToast();
  const pedido = dataValida(loc.params.get("dia"));
  const amanha = somaDias(hoje, 1);
  const { data, error, reload } = useData<ListaLembretes>(pedido && pedido !== amanha ? `/oc/lembretes?dia=${pedido}` : "/oc/lembretes", 60000, true);
  const dia = pedido ?? data?.dia ?? amanha;
  // by the time marked (the server lists the newest first); the day before stays out while the next one loads
  const doDia = data && data.dia === dia ? [...data.lembretes].sort((x, y) => x.agendado_para.localeCompare(y.agendado_para)) : null;
  const [msg, setMsg] = useState<(MensagemLembrete & { nome: string; bloqueado: boolean }) | null>(null);
  const ir = (d: string) => navigate(`/atendimentos?aba=lembretes${d === amanha ? "" : `&dia=${d}`}`, true);
  const mandar = async (l: Lembrete) => {
    // WhatsApp's tab opens on the click itself (one opened after the server's answer would be blocked as a pop-up)
    // and goes to the message when it comes
    let aba: Window | null = null;
    if (l.telefone) {
      aba = window.open("", "_blank");
      try { if (aba) { aba.document.title = "Abrindo o WhatsApp"; aba.document.body.textContent = "Abrindo o WhatsApp…"; } } catch { /* another origin: fine */ }
    }
    const r = await act(() => api.post<MensagemLembrete>("/oc/lembretes", { atendimento_id: l.atendimento_id }), undefined, ["/oc/lembretes", "/oc/painel"]);
    if (!r) { aba?.close(); return; }
    if (r.whatsapp && aba && !aba.closed) {
      aba.opener = null;
      aba.location.href = r.whatsapp;
      toast(`Lembrete de ${first(l.nome)} aberto no WhatsApp: confira e toque em enviar.`);
      return;
    }
    aba?.close();
    setMsg({ ...r, nome: l.nome, bloqueado: !!r.whatsapp });
  };
  const pendentes = doDia?.filter((l) => !l.lembrete_em).length ?? 0;
  return (
    <>
      <div className="row wrap rc-dia-nav" role="group" aria-label="Dia dos exames">
        <button type="button" className="btn sm" aria-label="Dia anterior" disabled={dia <= hoje} onClick={() => ir(somaDias(dia, -1))}><ChevronLeft size={15} /></button>
        <input className="input num" type="date" aria-label="Dia dos exames" value={dia} min={hoje} onChange={(e) => { const d = dataValida(e.target.value); if (d) ir(d); }} />
        <button type="button" className="btn sm" aria-label="Próximo dia" onClick={() => ir(somaDias(dia, 1))}><ChevronRight size={15} /></button>
        {dia !== amanha && <button type="button" className="btn sm" onClick={() => ir(amanha)}>Amanhã</button>}
        <b className="at-semana-t" aria-live="polite">Exames de {diaTxt(dia, hoje)}</b>
      </div>
      {error && !doDia ? <ErrorBox msg={error} retry={reload} /> : !doDia ? <Loading /> : doDia.length === 0 ? (
        <section className="card">
          <Vazio cena="convocacao" titulo={`Nenhum exame marcado para ${diaTxt(dia, hoje)}`}>
            Os exames marcados do dia aparecem aqui, para mandar o lembrete com o preparo (jejum, repouso auditivo) pelo WhatsApp.
          </Vazio>
        </section>
      ) : (
        <>
          <p className="small muted" aria-live="polite">
            {plural(doDia.length, "exame marcado", "exames marcados")}: {pendentes === 0 ? "todos com lembrete." : `${plural(pendentes, "ainda sem lembrete", "ainda sem lembrete")}.`}
            {lembrar ? " O lembrete leva o dia, a hora, o endereço e o preparo de cada exame." : ""}
          </p>
          <ul className="rc-lembretes">
            {doDia.map((l) => (
              <li key={l.atendimento_id} className="card rc-lembrete">
                <span className="rc-lembrete-hora">{hora(l.agendado_para)}</span>
                <div className="col grow" style={{ gap: 4, minWidth: 200 }}>
                  <span className="row wrap" style={{ gap: 8 }}>
                    <a className="strong" href={`/atendimentos/${l.atendimento_id}`} onClick={onLink(`/atendimentos/${l.atendimento_id}`)}>{l.nome}</a>
                    <Chip tone="brand">{l.tipo_nome}</Chip>
                  </span>
                  <span className="small muted">{l.empresa} · {l.telefone ? foneTxt(l.telefone) : "sem celular cadastrado"}</span>
                  {l.lembrete_em && <span><Chip tone="ok"><Check size={12} aria-hidden />Lembrete enviado em {dataHoraBr(l.lembrete_em)}</Chip></span>}
                </div>
                {(lembrar || fila) && (
                  <div className="row wrap rc-lembrete-acoes">
                    {lembrar && (
                      <button type="button" className={`btn sm ${l.lembrete_em ? "" : "primary"}`} aria-label={`${l.lembrete_em ? "Mandar de novo" : "Mandar lembrete"}: ${l.nome}`}
                        onClick={() => void mandar(l)}>
                        {l.telefone ? <MessageCircle size={14} /> : <Copy size={14} />}{l.lembrete_em ? "Mandar de novo" : "Mandar lembrete"}
                      </button>
                    )}
                    {fila && <BotaoGuia a={{ id: l.atendimento_id, nome: l.nome }} />}
                  </div>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      {msg && <MensagemDoLembrete m={msg} onClose={() => setMsg(null)} />}
    </>
  );
}

/** The reminder that did not open in WhatsApp by itself: no mobile number to send it to, or the browser held the tab. */
function MensagemDoLembrete({ m, onClose }: { m: MensagemLembrete & { nome: string; bloqueado: boolean }; onClose: () => void }) {
  const toast = useToast();
  const copiar = () => {
    const falhou = () => toast("Não deu para copiar daqui: selecione o texto da mensagem e copie.", true);
    if (!navigator.clipboard) { falhou(); return; }  // a page not on https has no clipboard to write to
    navigator.clipboard.writeText(m.mensagem).then(() => toast("Mensagem copiada."), falhou);
  };
  return (
    <Drawer centro pequeno title={`Lembrete de ${first(m.nome)}`} sub="O lembrete ficou marcado como enviado." onClose={onClose} footer={<>
      <button type="button" className="btn ghost" onClick={onClose}>Fechar</button>
      <button type="button" className="btn" onClick={copiar}><Copy size={16} />Copiar</button>
      {m.whatsapp && <a className="btn primary" href={m.whatsapp} target="_blank" rel="noopener noreferrer"><MessageCircle size={16} />Abrir no WhatsApp</a>}
    </>}>
      <pre className="rc-mensagem">{m.mensagem}</pre>
      <p className="tiny muted" style={{ marginTop: 10 }}>
        {m.bloqueado ? "O navegador não deixou abrir o WhatsApp sozinho: use o botão abaixo."
          : m.telefone ? `O celular cadastrado (${foneTxt(m.telefone)}) não está num formato que o WhatsApp abra: copie a mensagem e mande pelo canal que preferir.`
            : "Sem celular cadastrado: copie a mensagem e mande pelo canal que preferir."}
      </p>
    </Drawer>
  );
}

/* ---------------------------------------------------------------- painel de chamada (the waiting room's TV) */
/** The waiting room's TV: its link (copy, open, or a new one, which takes the old one off the air), the rooms offered
 *  when calling, and today's calls. The TV shows only the first name and the surname's initial (LGPD). */
function PainelChamadaDrawer({ onClose }: { onClose: () => void }) {
  const { configura } = useRecepcao();
  const { data: p, error, reload } = useChamadas(true);
  const act = useAction();
  const confirmar = useConfirmar();
  const [editadas, setEditadas] = useState<string[] | null>(null);  // null: as the server has them (nothing typed)
  const [salvas, setSalvas] = useState<string[] | null>(null);      // the last save's answer, until the list catches up
  const servidor = salvas ?? p?.salas ?? [];
  const salas = editadas ?? servidor;
  const limpas = [...new Set(salas.map((s) => s.trim()).filter(Boolean))];
  const sujo = editadas !== null && JSON.stringify(limpas) !== JSON.stringify(servidor);
  const listaRef = useRef<HTMLUListElement>(null);
  const focar = useRef<number | null>(null);
  useEffect(() => {
    if (focar.current === null) return;
    listaRef.current?.querySelectorAll<HTMLInputElement>("input")[focar.current]?.focus();
    focar.current = null;
  });
  const mudar = (s: string[], foco?: number) => { setEditadas(s); if (foco !== undefined) focar.current = foco; };
  const url = p?.link ? `${window.location.origin}${p.link}` : "";
  const gerar = async () => {
    if (p?.link && !(await confirmar({
      titulo: "Gerar outro link para a TV?", confirmar: "Gerar outro link", cancelar: "Manter o link",
      texto: "O link de agora para de funcionar na hora: a TV que estiver com ele aberto sai do ar e mostra que o link não vale mais. Depois, abra o link novo na TV.",
    }))) return;
    await act(() => api.post<PainelChamada>("/oc/painel-chamada/link", {}), p?.link ? "Link novo gerado. Abra-o na TV da sala de espera." : "Link da TV gerado.", ["/oc/painel-chamada"]);
  };
  const salvarSalas = async () => {
    const r = await act(() => api.put<PainelChamada>("/oc/painel-chamada", { salas: limpas }), "Salas salvas.", ["/oc/painel-chamada"]);
    if (r) { setSalvas(r.salas); setEditadas(null); }
  };
  return (
    <Drawer title="Painel de chamada" sub="A TV da sala de espera chama cada colaborador para a sala certa." onClose={onClose} sujo={sujo}>
      {error && !p ? <ErrorBox msg={error} retry={reload} /> : !p ? <Loading /> : <>
        <section className="rc-secao" aria-labelledby="rc-tv-t">
          <h3 id="rc-tv-t">A TV da sala de espera</h3>
          {p.link ? <>
            <div className="rc-link">
              <input className="input" readOnly value={url} aria-label="Link do painel para abrir na TV" onFocus={(e) => e.currentTarget.select()} />
              <Copiar texto={url} />
            </div>
            <div className="rc-botoes">
              <button type="button" className="btn primary" onClick={() => window.open(p.link!, "_blank", "noopener")}><Tv size={16} />Abrir a TV</button>
              {configura && <button type="button" className="btn ghost" onClick={() => void gerar()}><RefreshCw size={16} />Gerar outro link</button>}
            </div>
          </> : configura ? <>
            <p className="small muted">O painel ainda não tem link. Gere o link e abra-o no navegador da TV.</p>
            <span><button type="button" className="btn primary" onClick={() => void gerar()}><Link2 size={16} />Gerar o link da TV</button></span>
          </> : <p className="small muted">O painel ainda não tem link. Peça a quem cuida da clínica para gerar o link da TV.</p>}
          <ol className="rc-passos small">
            <li>Na TV (ou no computador ligado a ela), abra o navegador e entre no link.</li>
            <li>Toque na tela uma vez para ligar o som: a cada chamada, a TV toca um aviso e fala o nome e a sala.</li>
            <li>Para tirar a TV do ar, gere outro link: o de antes para de funcionar.</li>
          </ol>
          <p className="note brand small">Por privacidade (LGPD), a TV mostra só o primeiro nome e a inicial do sobrenome, como “Gustavo T.”, e a sala.</p>
        </section>
        <section className="rc-secao" aria-labelledby="rc-salas-t">
          <h3 id="rc-salas-t">Salas</h3>
          <p className="tiny muted">As salas que aparecem ao tocar em “Chamar”, nesta ordem.</p>
          {configura ? <>
            <ul className="rc-salas" ref={listaRef}>
              {salas.map((s, i) => (
                <li key={i}>
                  <input className="input" value={s} maxLength={40} aria-label={`Sala ${i + 1}`} autoComplete="off"
                    onChange={(e) => mudar(salas.map((x, j) => (j === i ? e.target.value : x)))} />
                  <button type="button" className="icon-btn" aria-label={`Subir ${s.trim() || `a sala ${i + 1}`} na lista`} disabled={i === 0}
                    onClick={() => mudar(salas.map((x, j) => (j === i - 1 ? salas[i] : j === i ? salas[i - 1] : x)), i - 1)}><ArrowUp size={16} /></button>
                  <button type="button" className="icon-btn" aria-label={`Tirar ${s.trim() || `a sala ${i + 1}`}`} disabled={salas.length === 1}
                    onClick={() => mudar(salas.filter((_, j) => j !== i), Math.max(0, i - 1))}><X size={16} /></button>
                </li>
              ))}
            </ul>
            <div className="rc-botoes">
              {salas.length < 20 && <button type="button" className="btn sm ghost" onClick={() => mudar([...salas, ""], salas.length)}><Plus size={14} />Adicionar sala</button>}
              {sujo && <button type="button" className="btn sm primary" disabled={!limpas.length} onClick={() => void salvarSalas()}>Salvar as salas</button>}
            </div>
            {sujo && !limpas.length && <p className="small at-ruim" role="alert">Escreva pelo menos uma sala.</p>}
          </> : <div className="rc-salas-lidas">{p.salas.map((s) => <Chip key={s}>{s}</Chip>)}</div>}
        </section>
        <section className="rc-secao" aria-labelledby="rc-ch-t">
          <h3 id="rc-ch-t">Chamadas de hoje</h3>
          {p.chamadas.length === 0 ? <p className="small muted">Nenhuma chamada hoje. Use “Chamar” no cartão de quem está na clínica, na fila de hoje.</p> : (
            <ul className="list rc-chamadas">
              {p.chamadas.map((c) => (
                <li key={c.id}>
                  <span className="time small">{hora(c.chamado_em)}</span>
                  <span className="col grow" style={{ gap: 1, minWidth: 0 }}>
                    <a className="small strong" href={`/atendimentos/${c.atendimento_id}`} onClick={onLink(`/atendimentos/${c.atendimento_id}`)}>{c.nome}</a>
                    <span className="tiny muted">{c.sala}{c.chamado_por ? ` · chamado por ${c.chamado_por}` : ""}</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </>}
    </Drawer>
  );
}

/* ---------------------------------------------------------------- todos: the list with filters */
function Todos({ cat, hoje }: { cat: CatalogoOc | null; hoje: string }) {
  const loc = useLocation();
  const de = dataValida(loc.params.get("de")) ?? somaDias(hoje, -30);
  const ate = dataValida(loc.params.get("ate")) ?? hoje;
  const st = loc.params.get("status") ?? "";
  const emp = loc.params.get("empresa") ?? "";
  // the filters live in the address: Voltar from a ficha comes back to the same list
  const mudar = (m: Record<string, string | null>) => {
    const q = new URLSearchParams(loc.params);
    q.set("aba", "todos");
    for (const [k, v] of Object.entries(m)) { if (v) q.set(k, v); else q.delete(k); }
    navigate(`/atendimentos?${q}`, true);
  };
  const q = new URLSearchParams({ de: de <= ate ? de : ate, ate: de <= ate ? ate : de });
  if (st) q.set("status", st);
  if (emp) q.set("empresa_id", emp);
  const { data, error, reload } = useData<ListaAtendimentos>(`/oc/atendimentos?${q}`, 0, true);
  // the newest first; the companies' requests not marked yet before them, with no time (the server orders them by the
  // time they were asked, which is not when the exam happens)
  const lista = [...(data?.atendimentos ?? [])].sort((x, y) => {
    const a = quandoDe(x), b = quandoDe(y);
    return !a !== !b ? (a ? 1 : -1) : b.localeCompare(a) || y.id - x.id;
  });
  const filtrado = !!st || !!emp || loc.params.has("de") || loc.params.has("ate");
  return (
    <section className="card flush">
      <div className="at-filtros" role="group" aria-label="Filtros">
        <div className="field"><span aria-hidden>Empresa</span><EmpresaSelect todas value={emp} onChange={(v) => mudar({ empresa: v || null })} /></div>
        <Field label="Situação">
          <select className="input" value={st} onChange={(e) => mudar({ status: e.target.value || null })}>
            <option value="">Todas</option>
            {Object.entries(cat?.status ?? {}).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </Field>
        <Field label="De"><input className="input" type="date" value={de} max={ate} onChange={(e) => mudar({ de: e.target.value || null })} /></Field>
        <Field label="Até"><input className="input" type="date" value={ate} min={de} onChange={(e) => mudar({ ate: e.target.value || null })} /></Field>
        {filtrado && <button type="button" className="btn sm ghost" onClick={() => navigate("/atendimentos?aba=todos", true)}>Limpar os filtros</button>}
      </div>
      {error && !data ? <div style={{ padding: 16 }}><ErrorBox msg={error} retry={reload} /></div> : !data ? <Loading /> : lista.length === 0 ? (
        <Vazio compacto cena="exames" titulo="Nenhum atendimento com esses filtros">Mude o período, a empresa ou a situação.</Vazio>
      ) : (
        <>
          <div className="table-scroll">
            <table className="t at-tabela">
              <thead>
                <tr><th>Data</th><th>Colaborador</th><th>Empresa</th><th>Tipo</th><th>Etapa</th><th>Conclusão</th><th className="r">ASO nº</th></tr>
              </thead>
              <tbody>
                {lista.map((a) => (
                  <tr key={a.id} className="click" onClick={() => navigate(`/atendimentos/${a.id}`)}>
                    <td className="num">
                      {quandoDe(a) ? <>{dataBr(quandoDe(a))}{hora(quandoDe(a)) && <span className="tiny muted"> {hora(quandoDe(a))}</span>}</>
                        : <span className="muted">{a.status === "solicitado" ? "A marcar" : "—"}{a.solicitado_em && <span className="tiny"> (pedido {dm(a.solicitado_em)})</span>}</span>}
                    </td>
                    <td><a className="strong" href={`/atendimentos/${a.id}`} onClick={(e) => { e.stopPropagation(); onLink(`/atendimentos/${a.id}`)(e); }}>{a.nome}</a></td>
                    <td className="small">{a.empresa}</td>
                    <td className="small">{TIPO_NOME[a.tipo]}</td>
                    <td><EtapaChip e={a.etapa} /></td>
                    <td><ConclusaoChip c={a.conclusao} /></td>
                    <td className="r num">{a.aso_numero ?? ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="tiny muted at-tabela-pe">
            {lista.length >= LIMITE ? `Mostrando os ${LIMITE} mais recentes: diminua o período para ver o resto.` : plural(lista.length, "atendimento", "atendimentos")}
          </p>
        </>
      )}
    </section>
  );
}

/* ---------------------------------------------------------------- novo atendimento */
/** The worker picked, the same whether found by the search (a line of the list) or opened by the address (the record). */
type Pessoa = {
  id: number; nome: string; cpf_fmt: string; empresa_id: number; empresa: string; cargo: string; cargo_id: number | null;
  status: "ativo" | "afastado" | "desligado"; situacao: Situacao | null; pendencias: PendenciaTrab[];
  em_aberto: { id: number; tipo: TipoExame; status: StatusAtendimento; quando: string | null } | null;
};
const daLinha = (t: TrabalhadorLinha): Pessoa => ({
  id: t.id, nome: t.nome, cpf_fmt: t.cpf_fmt, empresa_id: t.empresa_id, empresa: t.empresa, cargo: t.cargo, cargo_id: t.cargo_id, status: t.status,
  situacao: t.situacao, pendencias: t.pendencias ?? [], em_aberto: t.em_aberto,
});
function doProntuario(p: Prontuario): Pessoa {
  const aberto = p.atendimentos.find((a) => EM_ABERTO.includes(a.status));
  return {
    id: p.id, nome: p.nome, cpf_fmt: p.cpf_fmt, empresa_id: p.empresa_id, empresa: p.empresa, cargo: p.cargo, cargo_id: p.cargo_id, status: p.status,
    situacao: p.situacao?.situacao ?? null, pendencias: p.situacao?.pendencias ?? [],
    em_aberto: aberto ? { id: aberto.id, tipo: aberto.tipo, status: aberto.status, quando: aberto.agendado_para ?? aberto.chegada_em ?? aberto.solicitado_em } : null,
  };
}

/** The exam the worker's situation asks for: the one pending (dismissal, return, change of risks), the admission one
 *  without an ASO, the periodic one due. */
function sugerir(t: Pessoa): { tipo: TipoExame; motivo: string } | null {
  if (t.status === "desligado") return { tipo: "demissional", motivo: "Desligado(a): só o exame demissional." };
  for (const k of ["demissional", "retorno", "mudanca"] as const) {
    const p = t.pendencias.find((x) => x.tipo === k);
    if (p) return { tipo: k, motivo: p.texto };
  }
  const adm = t.pendencias.find((x) => x.tipo === "admissional");
  if (t.situacao === "sem_aso" || adm) return { tipo: "admissional", motivo: adm?.texto ?? "Ainda não tem ASO." };
  if (t.situacao === "vencido") return { tipo: "periodico", motivo: "O exame periódico venceu." };
  if (t.situacao === "vencendo") return { tipo: "periodico", motivo: "O exame periódico vence em breve." };
  return null;
}

function NovoAtendimento({ cat, hoje, tid, quando: quandoInicial, onClose }: { cat: CatalogoOc; hoje: string; tid: number | null; quando?: string; onClose: () => void }) {
  const act = useAction();
  const { data: pront, error: erroPront } = useData<Prontuario>(tid ? `/oc/trabalhadores/${tid}` : null);
  const [achado, setAchado] = useState<Pessoa | null>(null);
  const [trocou, setTrocou] = useState(false);  // someone else than the one in the address
  const t = achado ?? (pront && !trocou ? doProntuario(pront) : null);
  const [tipo, setTipo] = useState<TipoExame | "">("");
  const [agora, setAgora] = useState(false);
  const [quando, setQuando] = useState(quandoInicial ?? "");
  const [novoCargo, setNovoCargo] = useState("");
  const [extras, setExtras] = useState<string[]>([]);
  const [obs, setObs] = useState("");
  const [cadastro, setCadastro] = useState<{ termo: string } | null>(null);  // signing up someone not found
  const { pode } = useAcesso();
  const podeCadastrar = pode("empresas_editar") || pode("atend_editar");
  const faltaId = useId();
  const sugestao = t ? sugerir(t) : null;
  const so = t?.status === "desligado";
  const escolhido: TipoExame | "" = so ? "demissional" : tipo || sugestao?.tipo || "";
  const { data: emp } = useData<Empresa>(t && escolhido === "mudanca" ? `/oc/empresas/${t.empresa_id}` : null);
  const carregando = !!tid && !pront && !erroPront && !trocou && !achado;
  const escolher = (p: Pessoa | null) => { setAchado(p); setTrocou(true); setTipo(""); setNovoCargo(""); };
  const igual = !!t?.em_aberto && t.em_aberto.tipo === escolhido;
  // what keeps "Marcar o exame" off, said beside it
  const falta = cadastro ? "Termine o cadastro" : !t ? "Escolha o colaborador" : !escolhido ? "Escolha o tipo de exame"
    : igual ? "Já há um exame igual em aberto" : !agora && !quando ? "Escolha quando" : "";
  const pronto = !falta;
  const sujo = !!obs.trim() || extras.length > 0 || (!!t && t.id !== tid) || !!cadastro;
  const salvar = async () => {
    if (!t || !escolhido) return;
    const r = await act(() => api.post<{ id: number }>("/oc/atendimentos", {
      trabalhador_id: t.id, tipo: escolhido, ...(agora ? { agora: true } : { agendado_para: quando }),
      novo_cargo_id: escolhido === "mudanca" && novoCargo ? Number(novoCargo) : undefined, exames: extras, observacao: obs.trim(),
    }), agora ? `${first(t.nome)} entrou na fila de hoje.` : `Exame de ${first(t.nome)} marcado para ${dataHoraBr(quando)}.`, ["/oc/"]);
    if (!r) return;
    onClose();  // first the address without ?novo, so Voltar from the ficha does not open this window again
    navigate(`/atendimentos/${r.id}`);
  };
  const grupos = agruparExames(cat);
  // the person's pending items are already listed in their card: the reason of the suggestion only when it says more
  const motivoNovo = sugestao && !t?.pendencias.some((p) => p.texto === sugestao.motivo) ? sugestao.motivo : "";
  if (cadastro) {
    return <CadastroRapido termo={cadastro.termo} onVoltar={() => setCadastro(null)} onCadastrado={(p) => { setCadastro(null); escolher(p); }} onClose={onClose} />;
  }
  return (
    <Drawer centro title="Novo atendimento" sub="O colaborador, o tipo de exame e quando." onClose={onClose} sujo={sujo}
      footer={<>
        <button type="button" className="btn ghost" onClick={onClose}>Voltar</button>
        <span className="row at-df-acao">
          {falta && <span className="tiny muted" id={faltaId}>{falta}.</span>}
          <button type="button" className="btn primary" disabled={!pronto} aria-describedby={falta ? faltaId : undefined} onClick={salvar}>
            {agora ? <><UserCheck size={16} />Registrar a chegada</> : <><CalendarPlus size={16} />Marcar o exame</>}
          </button>
        </span>
      </>}>
      <div className="form">
        {t ? <CartaoPessoa t={t} onTrocar={() => escolher(null)} />
          : carregando ? <p className="small faint">Carregando o colaborador.</p>
          : <>
            {erroPront && !trocou && <p className="small at-ruim" role="alert">{erroPront}</p>}
            <BuscaColaborador onEscolher={escolher} onCadastrar={podeCadastrar ? (termo) => setCadastro({ termo }) : null} />
          </>}
        {t && <>
          {t.em_aberto && (
            <div className="note small" role="status">
              {t.em_aberto.tipo === escolhido
                ? <>Já existe um exame {TIPO_NOME[escolhido].toLowerCase()} em aberto para {first(t.nome)}{t.em_aberto.quando ? ` (${dataHoraBr(t.em_aberto.quando)})` : ""}: não dá para marcar outro igual.</>
                : <>{first(t.nome)} já tem um exame {TIPO_NOME[t.em_aberto.tipo].toLowerCase()} em aberto{t.em_aberto.quando ? ` (${dataHoraBr(t.em_aberto.quando)})` : ""}.</>}
              {" "}<a href={`/atendimentos/${t.em_aberto.id}`} onClick={onLink(`/atendimentos/${t.em_aberto.id}`)}>Abrir esse atendimento</a>
            </div>
          )}
          {/* the chosen type (the suggested one, at first) in full, with what the norm says; the others one line each */}
          <fieldset className="at-tipos">
            <legend>Tipo de exame</legend>
            {cat.tipos_exame.map((x) => {
              const fora = so && x.chave !== "demissional";
              const on = escolhido === x.chave;
              return (
                <label key={x.chave} className={`at-tipo ${on ? "on" : "curto"} ${fora ? "off" : ""}`}>
                  <input type="radio" name="novo-tipo" value={x.chave} checked={on} disabled={fora} onChange={() => setTipo(x.chave)} />
                  <span className="col" style={{ gap: 2, minWidth: 0 }}>
                    <span className="row wrap" style={{ gap: 6 }}><b>{x.nome}</b>{sugestao?.tipo === x.chave && <Chip tone="brand">Sugerido</Chip>}</span>
                    {on && sugestao?.tipo === x.chave && motivoNovo && <span className="tiny">{motivoNovo}</span>}
                    {on && <span className="tiny muted">{x.quando}</span>}
                  </span>
                </label>
              );
            })}
          </fieldset>
          <div className="field">
            <span>Quando</span>
            <div className="toggle-row" role="radiogroup" aria-label="Quando">
              <button type="button" role="radio" aria-checked={!agora} className={`opt ${!agora ? "on" : ""}`} onClick={() => setAgora(false)}>Marcar dia e hora</button>
              <button type="button" role="radio" aria-checked={agora} className={`opt ${agora ? "on" : ""}`} onClick={() => setAgora(true)}>Chegou agora (ordem de chegada)</button>
            </div>
          </div>
          {agora ? <p className="tiny muted" style={{ marginTop: -6 }}>O atendimento entra direto na fila de hoje, na recepção.</p> : <>
            <Field label="Dia e hora">
              <input className="input" type="datetime-local" value={quando} min={`${hoje}T00:00`} onChange={(e) => setQuando(e.target.value)} />
            </Field>
            <HorariosLivres hoje={hoje} quando={quando} onEscolher={setQuando} />
          </>}
          {escolhido === "mudanca" && (
            <Field label="Nova função" hint="Os riscos e os exames do atendimento saem da nova função. Se só os riscos mudaram, deixe a mesma.">
              <select className="input" value={novoCargo} disabled={!emp} onChange={(e) => setNovoCargo(e.target.value)}>
                <option value="">{emp ? `A mesma${t.cargo ? ` (${t.cargo})` : ""}` : "Carregando as funções da empresa"}</option>
                {(emp?.cargos ?? []).filter((c) => c.ativo && c.id !== t.cargo_id).map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
              </select>
            </Field>
          )}
          <details className="at-mais">
            <summary>Exames além dos que a função pede (opcional){extras.length ? `: ${extras.length}` : ""}</summary>
            <p className="tiny muted">Os exames da matriz do PCMSO da função entram sozinhos. Marque aqui só o que for a mais.</p>
            {grupos.map(([nome, xs]) => (
              <fieldset key={nome} className="at-grupo">
                <legend>{nome}</legend>
                <div className="at-checks">
                  {xs.map((x) => (
                    <label key={x.chave} className="at-check">
                      <input type="checkbox" checked={extras.includes(x.chave)}
                        onChange={(e) => setExtras((v) => (e.target.checked ? [...v, x.chave] : v.filter((k) => k !== x.chave)))} />
                      <span>{x.nome}</span>
                    </label>
                  ))}
                </div>
              </fieldset>
            ))}
          </details>
          <Field label="Observação (opcional)">
            <textarea className="input" rows={3} maxLength={1000} value={obs} onChange={(e) => setObs(e.target.value)} />
          </Field>
        </>}
      </div>
    </Drawer>
  );
}

function CartaoPessoa({ t, onTrocar }: { t: Pessoa; onTrocar: () => void }) {
  const pend = t.pendencias.filter((p) => p.texto);
  return (
    <div className="at-escolhido">
      <div className="row" style={{ alignItems: "flex-start", gap: 10 }}>
        <span className="col grow" style={{ gap: 2 }}>
          <b>{t.nome}</b>
          <span className="small muted">{[t.empresa, t.cargo || "sem função cadastrada", t.cpf_fmt].filter(Boolean).join(" · ")}</span>
        </span>
        <SituacaoChip s={t.situacao} />
        <button type="button" className="btn sm ghost" onClick={onTrocar}>Trocar</button>
      </div>
      {pend.length > 0 && <ul className="at-pend">{pend.map((p, i) => <li key={i} className="tiny">{p.texto}</li>)}</ul>}
    </div>
  );
}

function BuscaColaborador({ onEscolher, onCadastrar }: { onEscolher: (t: Pessoa) => void; onCadastrar: ((termo: string) => void) | null }) {
  const [busca, setBusca] = useState("");
  const [termo, setTermo] = useState("");
  // asks only when the typing stops for a moment
  useEffect(() => { const x = window.setTimeout(() => setTermo(busca.trim()), 300); return () => window.clearTimeout(x); }, [busca]);
  const { data, error } = useData<{ trabalhadores: TrabalhadorLinha[] }>(termo.length >= 2 ? `/oc/trabalhadores?status=todos&busca=${encodeURIComponent(termo)}` : null);
  const achados = data?.trabalhadores ?? [];
  const MOSTRA = 8;
  return (
    <div className="col" style={{ gap: 8 }}>
      <Field label="Colaborador" hint={onCadastrar ? "Nome, CPF ou matrícula. Quem ainda não está cadastrado dá para cadastrar aqui mesmo."
        : "Nome, CPF ou matrícula. Quem ainda não está cadastrado entra pela empresa."}>
        <span className="at-busca">
          <Search size={16} aria-hidden />
          <input className="input" type="search" value={busca} onChange={(e) => setBusca(e.target.value)} autoFocus autoComplete="off" spellCheck={false} />
        </span>
      </Field>
      {termo.length >= 2 && (error ? <p className="small at-ruim" role="alert">{error}</p> : !data ? <p className="small faint">Procurando.</p>
        : achados.length === 0 ? (
          <div className="at-ninguem">
            <p className="small muted">Ninguém encontrado com “{termo}”. Confira a grafia ou procure pelo CPF.</p>
            {onCadastrar ? (
              <span><button type="button" className="btn" onClick={() => onCadastrar(termo)}><UserPlus size={16} />Cadastrar “{termo}”</button></span>
            ) : <p className="tiny muted">Quem ainda não está cadastrado entra pela empresa: peça a quem cuida dos cadastros.</p>}
          </div>
        ) : (
          <>
            <ul className="at-achados" aria-label="Colaboradores encontrados">
              {achados.slice(0, MOSTRA).map((t) => (
                <li key={t.id}>
                  <button type="button" className="at-achado" onClick={() => onEscolher(daLinha(t))}>
                    <span className="col grow" style={{ gap: 1, minWidth: 0 }}>
                      <b className="ellipsis">{t.nome}</b>
                      <span className="tiny muted ellipsis">{[t.empresa, t.cargo, t.cpf_fmt].filter(Boolean).join(" · ")}</span>
                    </span>
                    {t.em_aberto && <Chip tone="outline">exame em aberto</Chip>}
                    <SituacaoChip s={t.situacao} />
                  </button>
                </li>
              ))}
            </ul>
            {achados.length > MOSTRA && <p className="tiny muted">Mostrando {MOSTRA} de {achados.length}. Escreva mais do nome para achar quem procura.</p>}
            {onCadastrar && <p className="tiny muted">Não é ninguém da lista? <button type="button" className="linkbtn" onClick={() => onCadastrar(termo)}>Cadastrar “{termo}”</button></p>}
          </>
        ))}
    </div>
  );
}

/** Signing up, inside the new exam's window, someone the search did not find: the least the ASO and the eSocial need
 *  (the company, the name, the CPF, the birth date, the sector and the function), the rest later in the record. The search
 *  term comes as the name, or as the CPF when it was digits. Once saved, the person comes back chosen. */
function CadastroRapido({ termo, onVoltar, onCadastrado, onClose }: { termo: string; onVoltar: () => void; onCadastrado: (p: Pessoa) => void; onClose: () => void }) {
  const act = useAction();
  const fid = useId();
  const digitos = termo.replace(/\D/g, "");
  const [inicial] = useState<FormTrab>(() => (/^[\d.\-\s]+$/.test(termo) && digitos.length >= 3
    ? { ...TRAB_VAZIO, cpf: mascaraCpf(digitos) } : { ...TRAB_VAZIO, nome: termo }));
  const [f, setF] = useState<FormTrab>(inicial);
  const [empresa, setEmpresa] = useState("");
  const [salvando, setSalvando] = useState(false);
  const { data: est } = useData<Empresa>(empresa ? `/oc/empresas/${empresa}` : null);
  const falta = !empresa ? "Escolha a empresa" : faltaTrab(f).replace(/\.$/, "");
  const set = (k: keyof FormTrab, v: string) => setF((x) => ({ ...x, [k]: v }));
  const trocarEmpresa = (v: string) => { setEmpresa(v); setF((x) => ({ ...x, unidade_id: "", setor_id: "", cargo_id: "" })); };
  const setores = est?.setores ?? [];
  const cargos = est?.cargos ?? [];
  const setor = f.setor_id && f.setor_id !== NOVO ? Number(f.setor_id) : null;
  const ordenados = [...cargos].filter((c) => c.ativo).sort((x, y) => Number(y.setor_id === setor) - Number(x.setor_id === setor));
  const escolherCargo = (v: string) => {
    const c = cargos.find((x) => String(x.id) === v);
    setF((x) => ({ ...x, cargo_id: v, ...(c?.setor_id && !x.setor_id ? { setor_id: String(c.setor_id) } : {}) }));
  };
  const salvar = async () => {
    if (falta || salvando) return;
    setSalvando(true);
    const r = await act(async () => {
      const novo = await api.post<{ id: number }>("/oc/trabalhadores", { empresa_id: Number(empresa), ...corpoTrab(f) });
      return api.get<Prontuario>(`/oc/trabalhadores/${novo.id}`);
    }, `${first(f.nome)} cadastrado(a).`, ["/oc/"]);
    setSalvando(false);
    if (r) onCadastrado(doProntuario(r));
  };
  return (
    <Drawer centro title="Cadastrar colaborador" sub="O essencial para o exame. O resto do cadastro fica no prontuário." onClose={onClose}
      sujo={JSON.stringify(f) !== JSON.stringify(inicial) || !!empresa}
      footer={<>
        <button type="button" className="btn ghost" onClick={onVoltar}><ChevronLeft size={16} />Voltar à busca</button>
        <span className="row at-df-acao">
          {falta && <span className="tiny muted" id={`${fid}-falta`}>{falta}.</span>}
          <button type="submit" form={fid} className="btn primary" disabled={!!falta || salvando} aria-describedby={falta ? `${fid}-falta` : undefined}>
            <UserPlus size={16} />Cadastrar e continuar</button>
        </span>
      </>}>
      <form id={fid} className="form at-cadastro" onSubmit={(e) => { e.preventDefault(); void salvar(); }}>
        <Field label="Empresa" obrigatorio><EmpresaSelect value={empresa} onChange={trocarEmpresa} /></Field>
        <Field label="Nome completo" obrigatorio>
          <input className="input" value={f.nome} maxLength={160} autoComplete="off" autoFocus={!f.nome} onChange={(e) => set("nome", e.target.value)} />
        </Field>
        <div className="two">
          <Field label="CPF" hint="O eSocial pede o CPF de cada um.">
            <input className="input num" inputMode="numeric" value={f.cpf} placeholder="000.000.000-00" autoComplete="off" onChange={(e) => set("cpf", mascaraCpf(e.target.value))} />
          </Field>
          <Field label="Data de nascimento"><input className="input" type="date" value={f.nascimento} onChange={(e) => set("nascimento", e.target.value)} /></Field>
        </div>
        <div className="two">
          <Field label="Setor">
            <select className="input" value={f.setor_id} disabled={!est} onChange={(e) => set("setor_id", e.target.value)}>
              <option value="">{!empresa ? "Escolha a empresa antes" : est ? "Sem setor" : "Carregando…"}</option>
              {setores.filter((x) => x.ativo).map((x) => <option key={x.id} value={String(x.id)}>{x.nome}</option>)}
              <option value={NOVO}>Outro: escrever um setor novo</option>
            </select>
          </Field>
          <Field label="Função" hint="Os riscos e os exames do PCMSO saem da função.">
            <select className="input" value={f.cargo_id} disabled={!est} onChange={(e) => escolherCargo(e.target.value)}>
              <option value="">{!empresa ? "Escolha a empresa antes" : est ? "Sem função" : "Carregando…"}</option>
              {ordenados.map((c) => <option key={c.id} value={String(c.id)}>{c.nome}</option>)}
              <option value={NOVO}>Outra: escrever uma função nova</option>
            </select>
          </Field>
        </div>
        {(f.setor_id === NOVO || f.cargo_id === NOVO) && (
          <div className="two">
            {f.setor_id === NOVO ? <Field label="Nome do setor novo"><input className="input" value={f.setor_novo} maxLength={120} onChange={(e) => set("setor_novo", e.target.value)} /></Field> : <span aria-hidden />}
            {f.cargo_id === NOVO ? <Field label="Nome da função nova" hint="Depois, ponha os riscos e os exames dela na página da empresa.">
              <input className="input" value={f.cargo_novo} maxLength={120} onChange={(e) => set("cargo_novo", e.target.value)} /></Field> : <span aria-hidden />}
          </div>
        )}
      </form>
    </Drawer>
  );
}
