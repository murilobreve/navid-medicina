/** Navid Medicina do Trabalho: os atendimentos (/atendimentos). A fila de hoje, uma coluna por etapa e de 30 em 30
 *  segundos; a agenda da semana; os pedidos que as empresas fizeram pelo portal, para marcar o dia; e todos, com filtros.
 *  A aba fica no endereço (?aba=hoje|agenda|pedidos|todos). O "Novo atendimento" abre também pelo endereço
 *  (?novo=<colaborador>), vindo do prontuário, com a pessoa já escolhida. A janela de marcar o dia, a pergunta de
 *  cancelar e os exames agrupados servem também à ficha (Atendimento.tsx). */
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { CalendarClock, CalendarPlus, ChevronLeft, ChevronRight, PackageCheck, Plus, Printer, Search, UserCheck, UserX } from "lucide-react";
import { useAcesso, useApp } from "../../App";
import { api } from "../../lib/api";
import { DIAS, ago, dm, first, isoDate, isoMin, parse, plural } from "../../lib/format";
import { navigate, onLink, useLocation } from "../../lib/router";
import { Chip, Drawer, ErrorBox, Field, Loading, PageHead, Vazio, useAction, useConfirmar, useData, useToast } from "../../components/ui";
import { Abas, ConclusaoChip, EmpresaSelect, EtapaChip, SituacaoChip, useCatalogoOc } from "../../components/Ocupacional";
import {
  TIPO_NOME, abrirFolha, dataBr, dataHoraBr,
  type AtendimentoLinha, type CatalogoOc, type Empresa, type Etapa, type ExameCatalogo, type Ficha, type PendenciaTrab, type Prontuario, type Situacao,
  type StatusAtendimento, type TipoExame, type TrabalhadorLinha,
} from "../../lib/oc";
import "./atendimento.css";

/** GET /oc/atendimentos (app/atendimentos.py, listar). */
export interface ListaAtendimentos { atendimentos: AtendimentoLinha[]; etapas: Record<Etapa, string>; hoje: string }

const ABAS = [["hoje", "Hoje"], ["agenda", "Agenda"], ["pedidos", "Pedidos das empresas"], ["todos", "Todos"]] as const;
type Aba = (typeof ABAS)[number][0];
const EM_ABERTO: StatusAtendimento[] = ["solicitado", "agendado", "aguardando", "em_atendimento"];
const LIMITE = 800;  // the most the server lists at once

/* ---------------------------------------------------------------- dates */
const somaDias = (ds: string, n: number) => { const d = parse(ds); d.setDate(d.getDate() + n); return isoDate(d); };
const segundaDe = (ds: string) => { const d = parse(ds); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return isoDate(d); };
/** A date from the address, only when it is a real one ("2026-02-31" is not). */
const dataValida = (s: string | null) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) && isoDate(parse(s)) === s ? s : null);
const hora = (s?: string | null) => (s && s.length > 10 ? s.slice(11, 16) : "");
/** When the exam happens: the time marked, else the arrival, else the request. */
const quandoDe = (a: AtendimentoLinha) => a.agendado_para ?? a.chegada_em ?? a.solicitado_em ?? "";
const naClinica = (s: StatusAtendimento) => s === "aguardando" || s === "em_atendimento";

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
 *  note, comes filled in) or moving one already marked. */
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
      </div>
    </Drawer>
  );
}

/* ---------------------------------------------------------------- the page */
export default function Atendimentos() {
  const loc = useLocation();
  const { ov } = useApp();
  const { pode } = useAcesso();
  const editar = pode("atend_editar");
  const asoPode = editar || pode("aso_emitir") || pode("exame_clinico");
  const pedida = loc.params.get("aba");
  const aba: Aba = ABAS.find(([k]) => k === pedida)?.[0] ?? "hoje";
  const { data: cat } = useCatalogoOc();
  // the companies' requests: their count on the tab and their list (one request for both); its answer brings the
  // server's day, which the other tabs follow (never the browser's)
  const pedidos = useData<ListaAtendimentos>("/oc/atendimentos?status=solicitado", 60000, true);
  const agora = ov?.agora ?? isoMin(new Date());
  const hoje = pedidos.data?.hoje ?? agora.slice(0, 10);
  const novoId = Number(loc.params.get("novo")) || null;
  const novoPedido = loc.params.has("novo");  // ?novo=sim (the overview's button) opens it with no one chosen yet
  const [novo, setNovo] = useState<{ quando?: string } | null>(null);
  const [marcar, setMarcar] = useState<AtendimentoLinha | null>(null);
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
  const abas = ABAS.map(([k, l]) => [k, l, k === "pedidos" ? pedidos.data?.atendimentos.length : undefined] as [Aba, string, number | undefined]);
  return (
    <>
      <PageHead title="Atendimentos" sub="A fila do dia, a agenda dos exames e os pedidos das empresas.">
        {editar && <button type="button" className="btn primary" onClick={() => setNovo({})}><Plus size={16} />Novo atendimento</button>}
      </PageHead>
      <Abas rotulo="Atendimentos" abas={abas} aba={aba} setAba={irAba} />
      <div role="tabpanel" aria-label={ABAS.find(([k]) => k === aba)?.[1]} className="col at-painel">
        {aba === "hoje" && <Fila hoje={hoje} agora={agora} editar={editar} aso={asoPode} onNovo={abrirNovo && (() => abrirNovo())} />}
        {aba === "agenda" && <AgendaSemana hoje={hoje} agora={agora} onMarcar={abrirNovo} />}
        {aba === "pedidos" && <Pedidos data={pedidos.data} error={pedidos.error} reload={pedidos.reload} editar={editar} onAgendar={setMarcar}
          onCancelar={(a) => void cancelar(a)} />}
        {aba === "todos" && <Todos cat={cat} hoje={hoje} />}
      </div>
      {editar && cat && (novo || novoPedido) && (
        <NovoAtendimento key={novoId ?? "novo"} cat={cat} hoje={hoje} tid={novoId} quando={novo?.quando} onClose={fecharNovo} />
      )}
      {marcar && <MarcarDrawer a={marcar} hoje={hoje} onClose={() => setMarcar(null)} />}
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
    if ((a.etapa === "agendado" || a.etapa === "pedido") && editar) return <>
      <button type="button" className="btn sm primary" aria-label={`Chegou: ${a.nome}`} onClick={() => void chegou(a)}><UserCheck size={14} />Chegou</button>
      {a.status === "agendado" && <button type="button" className="btn sm" aria-label={`Faltou: ${a.nome}`} onClick={() => void faltou(a)}><UserX size={14} />Faltou</button>}
    </>;
    if (a.etapa === "aso" && aso) return <>
      <button type="button" className="btn sm primary" aria-label={`Entregar ASO: ${a.nome}`} onClick={() => void entregar(a)}><PackageCheck size={14} />Entregar ASO</button>
      <button type="button" className="btn sm" aria-label={`Imprimir ASO: ${a.nome}`} onClick={() => abrirFolha(`/oc/atendimentos/${a.id}/aso`)}><Printer size={14} />Imprimir ASO</button>
    </>;
    return null;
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
          <Vazio cena="aguardando-paciente" titulo="Nenhum exame para hoje"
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
                  <ul className="at-cartoes">{itens.map((a) => <Cartao key={a.id} a={a} hoje={hoje} agora={agora}>{acoes(a)}</Cartao>)}</ul>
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

/** One person in the queue: the whole card opens the ficha (its name is the link); the buttons act on their own. */
function Cartao({ a, hoje, agora, children }: { a: AtendimentoLinha; hoje: string; agora: string; children?: ReactNode }) {
  const dentro = naClinica(a.status) && !!a.chegada_em;
  const [rotulo, t] = dentro ? ["chegou", a.chegada_em ?? ""]
    : (a.etapa === "aso" || a.etapa === "entregue") && a.concluido_em ? ["concluído", a.concluido_em] : ["", quandoDe(a)];
  const outroDia = !!t && t.slice(0, 10) !== hoje;
  const espera = dentro ? ago(t, agora) : "";  // how long they have been in the clinic ("há 25 min")
  const pendentes = a.etapa === "exames" ? a.exames.filter((e) => e.status === "pendente").map((e) => e.nome) : [];
  return (
    <li className={`at-cartao ${a.status === "cancelado" || a.status === "faltou" ? "fora" : ""}`}>
      <span className="row wrap at-cartao-hora">
        {rotulo && <span className="tiny muted">{rotulo}</span>}
        <span className="at-hora">{outroDia ? `${dm(t)} ` : ""}{hora(t) || (outroDia ? "" : "sem hora")}</span>
        {espera && espera !== "agora" && <span className="tiny faint">{espera}</span>}
      </span>
      <a className="at-nome" href={`/atendimentos/${a.id}`} onClick={onLink(`/atendimentos/${a.id}`)}>{a.nome}</a>
      <span className="tiny muted">{a.empresa}</span>
      <span className="row wrap" style={{ gap: 6 }}>
        <span className="tiny">{TIPO_NOME[a.tipo]}</span>
        <EtapaChip e={a.etapa} />
        {a.origem === "portal" && <Chip tone="outline">portal</Chip>}
      </span>
      {pendentes.length > 0 && <span className="tiny">Falta: {pendentes.join(", ")}</span>}
      {children && <span className="at-acoes">{children}</span>}
    </li>
  );
}

/* ---------------------------------------------------------------- agenda: the week */
function AgendaSemana({ hoje, agora, onMarcar }: { hoje: string; agora: string; onMarcar: ((quando?: string) => void) | null }) {
  const loc = useLocation();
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
      <div className="row wrap at-semana" role="group" aria-label="Semana">
        <button type="button" className="btn sm" onClick={() => ir(somaDias(ini, -7))}><ChevronLeft size={15} />Anterior</button>
        <button type="button" className="btn sm" disabled={ini === esta} onClick={() => ir(esta)}>Esta semana</button>
        <button type="button" className="btn sm" onClick={() => ir(somaDias(ini, 7))}>Próxima<ChevronRight size={15} /></button>
        <b className="at-semana-t" aria-live="polite">{dm(ini)} a {dm(fim)}{ini === esta ? ", esta semana" : ""}</b>
      </div>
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
                    {itens.map((a) => (
                      <li key={a.id} className={a.status === "cancelado" || a.status === "faltou" ? "done" : ""}>
                        <a className="at-linha" href={`/atendimentos/${a.id}`} onClick={onLink(`/atendimentos/${a.id}`)}>
                          <span className="time">{hora(quandoDe(a)) || "—"}</span>
                          <span className="col grow" style={{ gap: 1 }}>
                            <b className="ellipsis">{a.nome}</b>
                            <span className="tiny muted ellipsis">{a.empresa} · {TIPO_NOME[a.tipo]}</span>
                          </span>
                          <EtapaChip e={a.etapa} />
                        </a>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            );
          })}
          {data.atendimentos.length === 0 && <p className="small muted">Nenhum exame nesta semana{onMarcar ? ". Use “Marcar” no dia que quiser." : "."}</p>}
        </div>
      )}
    </>
  );
}

/* ---------------------------------------------------------------- pedidos: what the companies asked for */
function Pedidos({ data, error, reload, editar, onAgendar, onCancelar }: { data: ListaAtendimentos | null; error: string | null; reload: () => void; editar: boolean;
  onAgendar: (a: AtendimentoLinha) => void; onCancelar: (a: AtendimentoLinha) => void }) {
  if (error && !data) return <ErrorBox msg={error} retry={reload} />;
  if (!data) return <Loading />;
  // the oldest first: it has waited the longest
  const lista = [...data.atendimentos].sort((x, y) => (x.solicitado_em ?? "").localeCompare(y.solicitado_em ?? ""));
  if (!lista.length) {
    return (
      <section className="card">
        <Vazio cena="atencao-em-dia" titulo="Nenhum pedido esperando">Quando uma empresa pede um exame pelo portal, o pedido aparece aqui para você marcar o dia.</Vazio>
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
            {editar && (
              <div className="row wrap at-pedido-acoes">
                <button type="button" className="btn sm primary" aria-label={`Agendar: ${a.nome}`} onClick={() => onAgendar(a)}><CalendarClock size={14} />Agendar</button>
                <button type="button" className="btn sm ghost" aria-label={`Cancelar: ${a.nome}`} onClick={() => onCancelar(a)}>Cancelar</button>
              </div>
            )}
          </li>
        ))}
      </ol>
    </>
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
  const lista = data?.atendimentos ?? [];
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
        <Vazio compacto cena="caderno" titulo="Nenhum atendimento com esses filtros">Mude o período, a empresa ou a situação.</Vazio>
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
                    <td className="num">{dataBr(quandoDe(a))}{hora(quandoDe(a)) && <span className="tiny muted"> {hora(quandoDe(a))}</span>}</td>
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
  const sugestao = t ? sugerir(t) : null;
  const so = t?.status === "desligado";
  const escolhido: TipoExame | "" = so ? "demissional" : tipo || sugestao?.tipo || "";
  const { data: emp } = useData<Empresa>(t && escolhido === "mudanca" ? `/oc/empresas/${t.empresa_id}` : null);
  const carregando = !!tid && !pront && !erroPront && !trocou && !achado;
  const escolher = (p: Pessoa | null) => { setAchado(p); setTrocou(true); setTipo(""); setNovoCargo(""); };
  const pronto = !!t && !!escolhido && (agora || !!quando);
  const sujo = !!obs.trim() || extras.length > 0 || (!!t && t.id !== tid);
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
  return (
    <Drawer centro title="Novo atendimento" sub="O colaborador, o tipo de exame e quando." onClose={onClose} sujo={sujo}
      footer={<>
        <button type="button" className="btn ghost" onClick={onClose}>Voltar</button>
        <button type="button" className="btn primary" disabled={!pronto} onClick={salvar}>
          {agora ? <><UserCheck size={16} />Registrar a chegada</> : <><CalendarPlus size={16} />Marcar o exame</>}
        </button>
      </>}>
      <div className="form">
        {t ? <CartaoPessoa t={t} onTrocar={() => escolher(null)} />
          : carregando ? <p className="small faint">Carregando o colaborador.</p>
          : <>
            {erroPront && !trocou && <p className="small at-ruim" role="alert">{erroPront}</p>}
            <BuscaColaborador onEscolher={escolher} />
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
          <fieldset className="at-tipos">
            <legend>Tipo de exame</legend>
            {cat.tipos_exame.map((x) => {
              const fora = so && x.chave !== "demissional";
              return (
                <label key={x.chave} className={`at-tipo ${escolhido === x.chave ? "on" : ""} ${fora ? "off" : ""}`}>
                  <input type="radio" name="novo-tipo" value={x.chave} checked={escolhido === x.chave} disabled={fora} onChange={() => setTipo(x.chave)} />
                  <span className="col" style={{ gap: 2, minWidth: 0 }}>
                    <span className="row wrap" style={{ gap: 6 }}><b>{x.nome}</b>{sugestao?.tipo === x.chave && <Chip tone="brand">Sugerido</Chip>}</span>
                    {sugestao?.tipo === x.chave && <span className="tiny">{sugestao.motivo}</span>}
                    <span className="tiny muted">{x.quando}</span>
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
          {agora ? <p className="tiny muted" style={{ marginTop: -6 }}>O atendimento entra direto na fila de hoje, na recepção.</p> : (
            <Field label="Dia e hora">
              <input className="input" type="datetime-local" value={quando} min={`${hoje}T00:00`} onChange={(e) => setQuando(e.target.value)} />
            </Field>
          )}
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

function BuscaColaborador({ onEscolher }: { onEscolher: (t: Pessoa) => void }) {
  const [busca, setBusca] = useState("");
  const [termo, setTermo] = useState("");
  // asks only when the typing stops for a moment
  useEffect(() => { const x = window.setTimeout(() => setTermo(busca.trim()), 300); return () => window.clearTimeout(x); }, [busca]);
  const { data, error } = useData<{ trabalhadores: TrabalhadorLinha[] }>(termo.length >= 2 ? `/oc/trabalhadores?status=todos&busca=${encodeURIComponent(termo)}` : null);
  const achados = data?.trabalhadores ?? [];
  const MOSTRA = 8;
  return (
    <div className="col" style={{ gap: 8 }}>
      <Field label="Colaborador" hint="Nome, CPF ou matrícula. Quem ainda não está cadastrado entra pela empresa.">
        <span className="at-busca">
          <Search size={16} aria-hidden />
          <input className="input" type="search" value={busca} onChange={(e) => setBusca(e.target.value)} autoFocus autoComplete="off" spellCheck={false} />
        </span>
      </Field>
      {termo.length >= 2 && (error ? <p className="small at-ruim" role="alert">{error}</p> : !data ? <p className="small faint">Procurando.</p>
        : achados.length === 0 ? <p className="small muted">Ninguém encontrado com “{termo}”. Confira a grafia ou procure pelo CPF.</p> : (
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
          </>
        ))}
    </div>
  );
}
