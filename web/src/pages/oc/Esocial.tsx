import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ChevronDown, Download, Eye, FileArchive, Pencil, RotateCcw, Send, ShieldCheck, TriangleAlert } from "lucide-react";
import { useAcesso } from "../../App";
import { api, baixar, type ApiError } from "../../lib/api";
import { navigate, useLocation } from "../../lib/router";
import { plural } from "../../lib/format";
import { Chip, Drawer, ErrorBox, Field, Hint, Loading, PageHead, Vazio, useAction, useConfirmar, useData, useToast } from "../../components/ui";
import { Abas, Dado, EmpresaSelect, RiscoChip, useCatalogoOc } from "../../components/Ocupacional";
import { dataBr, mascaraCnpj, mascaraCpf, TIPO_NOME, type CatalogoOc, type EventoEsocial, type ExameCatalogo, type TipoExame, type TipoRisco } from "../../lib/oc";
import { numero } from "../financeiro/numero";
import "./sst.css";
import "./gestao.css";

/** eSocial (/esocial): the queue of the SST events the clinic sends for its client companies (S-2210, S-2220, S-2240),
 *  with their deadlines; the data of each one to check or type into the transmission software, the S-2220's XML draft,
 *  and the clinic's exam table with the prices and the Tabela 27 codes the S-2220 needs. (app/sst.py) */

type Status = EventoEsocial["status"];
interface Fila { eventos: EventoEsocial[]; tipos: Record<string, string>; sem_codigo: string[]; nota: string }

// `ind` (each exam's result) comes only for who has the clinical exam's switch (app/sst.dados_s2220): absent, it is not shown
interface ExameS2220 { data: string | null; codigo: string; obs: string; ord: number | null; ind?: number | null; nome: string }
interface DadosS2220 {
  tp_insc: number; inscricao: string; cpf: string; matricula: string; tipo: TipoExame; data_aso: string | null; conclusao: "apto" | "inapto" | null;
  autoriza_resultado: boolean; exames: ExameS2220[]; medico: { nome?: string; crm?: string; uf?: string } | null;
  responsavel: { nome?: string | null; crm?: string | null; uf?: string | null; cpf?: string | null };
}
interface DadosS2240 {
  cpf: string; matricula: string; inicio: string; setor: string | null; funcao: string | null; atividades: string | null;
  agentes: { tipo: TipoRisco; agente: string; intensidade: string; tabela24: string }[];
  responsavel: { nome?: string; registro?: string; conselho?: string; cpf?: string } | null;
}
interface DadosS2210 {
  data_acidente: string; hora: string; tipo: string; tipo_cat: string; local: string; descricao: string; parte_corpo: string; agente_causador: string;
  afastamento: number | boolean; obito: number | boolean; numero: string; emitida_em: string | null;
  clinico?: { cid?: string; diagnostico?: string; medico?: string; crm?: string; data_atendimento?: string };
}
type Detalhe = EventoEsocial & { dados?: DadosS2220 | DadosS2240 | DadosS2210 };

const STATUS: readonly (readonly [Status, string])[] = [["pendente", "Pendentes"], ["enviado", "Enviados"], ["dispensado", "Dispensados"]];
/** The screen's two parts: the events' queue, and the clinic's exam table (?aba=tabela). */
type Parte = "eventos" | "tabela";
const POR_VEZ = 10;  // events drawn at a time in a company's group
const EVENTOS = [["S-2210", "S-2210 · CAT"], ["S-2220", "S-2220 · ASO"], ["S-2240", "S-2240 · condições ambientais"]] as const;

/** "Fulano · CRM 1234/SP" and the like: the parts that exist, joined. */
const junta = (...partes: (string | null | undefined | false)[]) => partes.filter(Boolean).join(" · ");
const crm = (m: { crm?: string | null; uf?: string | null } | null | undefined) => (m?.crm ? `CRM ${m.crm}${m.uf ? `/${m.uf.toUpperCase()}` : ""}` : "");
const falta = (o: string) => <Chip tone="bad">Falta {o}</Chip>;
const nomeDe = (ev: EventoEsocial) => ev.trabalhador ?? "colaborador";
/** The field's name in the eSocial layout, under a column's title (what the transmission software shows). */
const Tag = ({ children }: { children: ReactNode }) => <span className="tiny faint sst-sub">{children}</span>;

export default function Esocial() {
  const acesso = useAcesso();
  const { data: cat, error: erroCat, reload: recarregarCat } = useCatalogoOc();
  const [status, setStatus] = useState<Status>("pendente");
  const [evento, setEvento] = useState("");
  const [empresa, setEmpresa] = useState("");
  const q = new URLSearchParams({ status });
  if (evento) q.set("evento_", evento);
  if (empresa) q.set("empresa_id", empresa);
  const caminho = `/oc/esocial?${q}`;
  const { data, error, reload } = useData<Fila>(caminho, 0, true);
  // the filters changed and the answer is still on its way: the previous list stays, faded, instead of a blank
  const [deQual, setDeQual] = useState(caminho);
  useEffect(() => { if (data) setDeQual(caminho); }, [data]);  // eslint-disable-line react-hooks/exhaustive-deps
  const antigo = !!data && deQual !== caminho;
  const [ver, setVer] = useState<EventoEsocial | null>(null);
  const [enviar, setEnviar] = useState<EventoEsocial | null>(null);
  const [dispensar, setDispensar] = useState<EventoEsocial | null>(null);
  const toast = useToast();
  const [baixando, setBaixando] = useState(false);
  // every pending S-2220 draft (of the chosen company) in one ZIP with a LEIA-ME; nothing pending is the server's 404, in its words
  const baixarLote = async () => {
    if (baixando) return;
    setBaixando(true);
    try {
      await baixar(`/oc/esocial-lote${empresa ? `?empresa_id=${empresa}` : ""}`, "eSocial-S-2220.zip");
      toast("Lote baixado. Abra o LEIA-ME do arquivo: ele diz o que falta em cada rascunho antes de transmitir.");
    } catch (e) {
      toast((e as ApiError).message, (e as ApiError).status !== 404);
    } finally {
      setBaixando(false);
    }
  };
  const podeTabela = acesso.master || acesso.pode("esocial") || acesso.pode("pcmso");
  const loc = useLocation();
  const parte: Parte = podeTabela && loc.params.get("aba") === "tabela" ? "tabela" : "eventos";
  const mudarParte = (k: Parte) => navigate(k === "tabela" ? "/esocial?aba=tabela" : "/esocial", true);
  const irParaTabela = () => {
    mudarParte("tabela");
    window.setTimeout(() => document.getElementById("tabela-exames-h")?.focus(), 60);
  };
  const filtrado = !!(evento || empresa);
  const lista = data?.eventos ?? [];
  const coluna = status === "pendente" ? "Prazo" : status === "enviado" ? "Recibo" : "Motivo";
  // the pending S-2220 the list shows now (unknown while other filters load): none, and the batch has nothing to bring
  const n2220 = !data || antigo ? null : lista.filter((ev) => ev.evento === "S-2220").length;
  const grupos = useMemo(() => agrupar(lista, status), [lista, status]);
  // which companies are open: by default only the first group (the nearest deadline, when pending); a new list starts over
  const [abertos, setAbertos] = useState<Record<string, boolean>>({});
  useEffect(() => { setAbertos({}); }, [caminho]);
  const aberto = (k: string, i: number) => abertos[k] ?? (i === 0 || grupos.length === 1);
  return (
    <>
      <PageHead title="eSocial" sub="Os eventos de SST que a clínica envia pelas empresas: S-2210 (CAT), S-2220 (ASO) e S-2240 (condições ambientais), com os prazos." />
      {data?.nota && (
        <p className="note brand small row" style={{ margin: 0, alignItems: "flex-start", gap: 8 }}>
          <ShieldCheck size={16} aria-hidden style={{ flex: "none", marginTop: 1 }} /><span>{data.nota}</span>
        </p>
      )}
      {data && data.sem_codigo.length > 0 && (
        <div className="note row wrap" style={{ justifyContent: "space-between", gap: "8px 14px" }}>
          <span className="row" style={{ alignItems: "flex-start", gap: 8 }}>
            <TriangleAlert size={16} aria-hidden style={{ flex: "none", marginTop: 1 }} />
            <span><b>{plural(data.sem_codigo.length, "exame realizado está", "exames realizados estão")} sem o código da Tabela 27:</b> {data.sem_codigo.join(", ")}.
              {" "}Sem ele, o eSocial não aceita o S-2220 desses exames.</span>
          </span>
          {podeTabela && parte === "eventos" && <button type="button" className="btn sm" onClick={irParaTabela}>Completar na tabela de exames</button>}
        </div>
      )}
      {podeTabela && <Abas abas={[["eventos", "Eventos"], ["tabela", "Tabela de exames"]] as const} aba={parte} setAba={mudarParte} rotulo="Partes do eSocial" />}
      {parte === "tabela" ? (
        <div className="sst-painel" role="tabpanel" aria-label="Tabela de exames">
          {erroCat && !cat ? <ErrorBox msg={erroCat} retry={recarregarCat} /> : <TabelaExames cat={cat} semCodigo={data?.sem_codigo ?? []} />}
        </div>
      ) : <>
      <Abas abas={STATUS} aba={status} setAba={setStatus} rotulo="Situação dos eventos" />
      <div className="sst-painel" role="tabpanel" aria-label={STATUS.find(([k]) => k === status)?.[1]}>
        <div className="sst-barra">
          <select className="input" aria-label="Evento" value={evento} onChange={(e) => setEvento(e.target.value)} style={{ width: "auto", minWidth: 200 }}>
            <option value="">Todos os eventos</option>
            {EVENTOS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
          <EmpresaSelect todas value={empresa} onChange={setEmpresa} />
          {status === "pendente" && (evento === "" || evento === "S-2220") && (
            <div className="sst-barra-a">
              <button type="button" className="btn" onClick={() => void baixarLote()} disabled={baixando || n2220 === 0} aria-busy={baixando}>
                <FileArchive size={16} aria-hidden />{baixando ? "Baixando o lote..." : "Baixar lote (ZIP)"}
              </button>
              <Hint text={n2220 === 0 ? `Nenhum S-2220 (ASO) pendente${empresa ? " desta empresa" : ""} agora. Quando houver, os rascunhos saem num só arquivo ZIP, para importar de uma vez no software do eSocial.`
                : `${n2220 === 1 ? "O rascunho do S-2220 (ASO) pendente" : n2220 ? `Os ${n2220} rascunhos do S-2220 (ASO) pendentes` : "Os rascunhos do S-2220 (ASO) pendentes"}${empresa ? " desta empresa" : ""} num só arquivo ZIP, para importar de uma vez no software do eSocial. O LEIA-ME dentro dele diz o que falta em cada rascunho.`} />
            </div>
          )}
        </div>
        {error && (!data || antigo) ? <ErrorBox msg={error} retry={reload} /> : !data ? <Loading /> : (
          <section className="card flush" aria-labelledby="eventos-h" aria-busy={antigo} style={{ opacity: antigo ? 0.55 : 1, transition: "opacity .15s" }}>
            <div className="sst-card-h">
              <h2 className="h3" id="eventos-h">{STATUS.find(([k]) => k === status)?.[1]}</h2>
              <span className="small muted" aria-live="polite">{plural(lista.length, "evento", "eventos")}</span>
            </div>
            {lista.length === 0 ? (
              <Vazio compacto cena={status === "pendente" ? "tudo-em-dia" : "esocial"}
                titulo={filtrado ? "Nenhum evento com esses filtros" : status === "pendente" ? "Nenhum evento pendente" : status === "enviado" ? "Nenhum evento enviado ainda" : "Nenhum evento dispensado"}>
                {filtrado ? "Mude o evento ou a empresa para ver os outros."
                  : status === "pendente" ? "Os ASOs concluídos (S-2220), as CAT (S-2210) e as admissões e mudanças de função ou de riscos (S-2240) entram aqui com o prazo."
                    : status === "enviado" ? "Depois de transmitir, marque cada evento como enviado, com o número do recibo." : "Um evento que a clínica não vai enviar fica aqui, com o motivo."}
              </Vazio>
            ) : (
              <div className="esc-grupos">
                {grupos.map((g, i) => (
                  <GrupoEmpresa key={g.chave} g={g} status={status} coluna={coluna} aberto={aberto(g.chave, i)}
                    setAberto={(v) => setAbertos((x) => ({ ...x, [g.chave]: v }))}
                    onVer={setVer} onEnviar={setEnviar} onDispensar={setDispensar} />
                ))}
              </div>
            )}
          </section>
        )}
      </div>
      </>}
      {ver && <DadosEvento ev={ver} cat={cat} onClose={() => setVer(null)} onEnviar={() => { setVer(null); setEnviar(ver); }} />}
      {enviar && <EnviadoDrawer ev={enviar} onClose={() => setEnviar(null)} />}
      {dispensar && <DispensarDrawer ev={dispensar} onClose={() => setDispensar(null)} />}
    </>
  );
}

/** The events of one company, with how many there are and the nearest deadline. */
interface Grupo { chave: string; empresa: string; eventos: EventoEsocial[]; prazo: string | null; atrasados: number; urgentes: number }

/** The list by company: pending, the company with the nearest deadline first (and its events by deadline); otherwise by name. */
function agrupar(lista: EventoEsocial[], status: Status): Grupo[] {
  const m = new Map<string, Grupo>();
  for (const ev of lista) {
    const k = String(ev.empresa_id);
    let g = m.get(k);
    if (!g) { g = { chave: k, empresa: ev.empresa, eventos: [], prazo: null, atrasados: 0, urgentes: 0 }; m.set(k, g); }
    g.eventos.push(ev);
    if (status === "pendente") {
      if (!g.prazo || ev.prazo < g.prazo) g.prazo = ev.prazo;
      if (ev.situacao === "atrasado") g.atrasados++;
      else if (ev.situacao === "urgente") g.urgentes++;
    }
  }
  const gs = [...m.values()];
  if (status === "pendente") {
    for (const g of gs) g.eventos.sort((a, b) => a.prazo.localeCompare(b.prazo));
    return gs.sort((a, b) => (a.prazo ?? "").localeCompare(b.prazo ?? "") || a.empresa.localeCompare(b.empresa));
  }
  return gs.sort((a, b) => a.empresa.localeCompare(b.empresa));
}

function GrupoEmpresa({ g, status, coluna, aberto, setAberto, onVer, onEnviar, onDispensar }: {
  g: Grupo; status: Status; coluna: string; aberto: boolean; setAberto: (v: boolean) => void;
  onVer: (ev: EventoEsocial) => void; onEnviar: (ev: EventoEsocial) => void; onDispensar: (ev: EventoEsocial) => void;
}) {
  const [n, setN] = useState(POR_VEZ);
  const vistos = g.eventos.slice(0, n);
  const resta = g.eventos.length - vistos.length;
  return (
    <details className="esc-grupo" open={aberto} onToggle={(e) => { const v = (e.currentTarget as HTMLDetailsElement).open; if (v !== aberto) setAberto(v); }}>
      <summary>
        <span className="esc-grupo-nome">{g.empresa}</span>
        <span className="esc-grupo-info">
          <span className="small muted">{plural(g.eventos.length, "evento", "eventos")}</span>
          {g.atrasados > 0 ? <Chip tone="bad" dot>{plural(g.atrasados, "atrasado", "atrasados")}</Chip>
            : g.urgentes > 0 ? <Chip tone="warn">{plural(g.urgentes, "vence logo", "vencem logo")}</Chip> : null}
          {g.prazo && <span className="small muted">prazo mais próximo <span className="num">{dataBr(g.prazo)}</span></span>}
        </span>
        <ChevronDown size={16} aria-hidden className="esc-grupo-seta" />
      </summary>
      {aberto && (
        <div className="table-scroll">
          <table className="t sst-t sst-cartoes">
            <caption className="sr-only">Eventos da {g.empresa}</caption>
            <thead><tr>
              <th>Evento</th><th>Colaborador</th>
              <th>Referência <Hint text="A data de onde o prazo conta: o ASO (S-2220), o acidente (S-2210) ou o início da condição (S-2240)." /></th>
              <th>{coluna}</th><th><span className="sr-only">Ações</span></th>
            </tr></thead>
            <tbody>
              {vistos.map((ev) => (
                <tr key={ev.id}>
                  <td className="media sst-cel-inteira esc-cel-evento" data-rotulo="Evento"><Chip tone="brand">{ev.evento}</Chip><span className="tiny muted sst-sub">{ev.evento_nome}</span></td>
                  <td className="media sst-cel-titulo">
                    <button type="button" className="sst-abrir" onClick={() => onVer(ev)}>{ev.trabalhador ?? "Sem colaborador"}</button>
                    {ev.cpf && <span className="tiny muted sst-sub sst-junto">CPF {mascaraCpf(ev.cpf)}</span>}
                  </td>
                  <td className="num" data-rotulo="Referência">{dataBr(ev.referencia_em)}</td>
                  <td data-rotulo={coluna}>{status === "pendente" ? <>
                    <Prazo ev={ev} />
                    {ev.observacao && <span className="tiny sst-sub" style={{ color: "var(--warn)" }}>{ev.observacao}</span>}
                  </> : status === "enviado" ? (
                    <>{ev.recibo || <span className="faint">sem recibo</span>}{ev.enviado_em && <span className="tiny muted sst-sub">enviado em {dataBr(ev.enviado_em)}</span>}</>
                  ) : (ev.observacao || <span className="faint">—</span>)}</td>
                  <td className="r sst-cel-inteira"><AcoesEvento ev={ev} onVer={() => onVer(ev)} onEnviar={() => onEnviar(ev)} onDispensar={() => onDispensar(ev)} /></td>
                </tr>
              ))}
            </tbody>
          </table>
          {resta > 0 && (
            <div className="esc-mais">
              <button type="button" className="btn sm" onClick={() => setN((x) => x + POR_VEZ)}>
                Mostrar mais {Math.min(resta, POR_VEZ)} <span className="muted">(faltam {resta})</span>
              </button>
            </div>
          )}
        </div>
      )}
    </details>
  );
}

/** How close a pending event's deadline is: late, or within 5 days (app/sst._evento_publico); null otherwise. */
function urgencia(ev: EventoEsocial): ReactNode {
  const d = ev.dias ?? 0;
  if (ev.situacao === "atrasado") return <Chip tone="bad" dot>Atrasado</Chip>;
  if (ev.situacao === "urgente") return <Chip tone="warn">{d <= 0 ? "Vence hoje" : d === 1 ? "Vence amanhã" : `Vence em ${d} dias`}</Chip>;
  return null;
}

/** The deadline of a pending event, and how close it is. */
function Prazo({ ev }: { ev: EventoEsocial }) {
  return <span className="sst-chips"><span className="num">{dataBr(ev.prazo)}</span>{urgencia(ev)}</span>;
}

async function baixarXml(ev: EventoEsocial, toast: ReturnType<typeof useToast>) {
  try { await baixar(`/oc/esocial/${ev.id}/xml`, `S-2220-${ev.id}.xml`); }
  catch (e) { toast((e as Error).message, true); }
}

function AcoesEvento({ ev, onVer, onEnviar, onDispensar }: { ev: EventoEsocial; onVer: () => void; onEnviar: () => void; onDispensar: () => void }) {
  const act = useAction();
  const toast = useToast();
  const confirmar = useConfirmar();
  const quem = `${ev.evento} de ${nomeDe(ev)}`;
  const voltar = async () => {
    if (ev.status === "enviado" && !(await confirmar({ titulo: "Voltar o evento para os pendentes?", confirmar: "Voltar para pendente", cancelar: "Manter como enviado",
      texto: `${quem}.${ev.recibo ? ` O recibo ${ev.recibo} sai do evento.` : ""} Ele volta para a fila, com o prazo.` }))) return;
    act(() => api.post(`/oc/esocial/${ev.id}/pendente`, {}), "O evento voltou para os pendentes.");
  };
  return (
    <span className="sst-acoes sst-acoes-linha">
      <button type="button" className="btn sm ghost" aria-label={`Ver dados: ${quem}`} onClick={onVer}><Eye size={14} aria-hidden />Ver dados</button>
      {ev.evento === "S-2220" && (
        <button type="button" className="btn sm ghost" aria-label={`Baixar XML: ${quem}`} onClick={() => void baixarXml(ev, toast)}><Download size={14} aria-hidden />Baixar XML</button>
      )}
      {ev.status === "pendente" ? <>
        <button type="button" className="btn sm" aria-label={`Marcar como enviado: ${quem}`} onClick={onEnviar}><Send size={14} aria-hidden />Marcar como enviado</button>
        <button type="button" className="btn sm ghost" aria-label={`Dispensar: ${quem}`} onClick={onDispensar}>Dispensar</button>
      </> : (
        <button type="button" className="btn sm ghost" aria-label={`Voltar para pendente: ${quem}`} onClick={voltar}><RotateCcw size={14} aria-hidden />Voltar para pendente</button>
      )}
    </span>
  );
}

/* ---------------------------------------------------------------- the event's data, to check or type into the software */
function DadosEvento({ ev, cat, onClose, onEnviar }: { ev: EventoEsocial; cat: CatalogoOc | null; onClose: () => void; onEnviar: () => void }) {
  const toast = useToast();
  const { data, error, reload } = useData<Detalhe>(`/oc/esocial/${ev.id}`);
  return (
    <Drawer title={`${ev.evento} · ${ev.evento_nome}`} sub={`${ev.trabalhador ?? "Sem colaborador"} · ${ev.empresa}`} onClose={onClose}
      footer={<>
        <button type="button" className="btn ghost" onClick={onClose}>Fechar</button>
        {ev.evento === "S-2220" && <button type="button" className="btn" onClick={() => void baixarXml(ev, toast)}><Download size={16} aria-hidden />Baixar XML</button>}
        {ev.status === "pendente" && <button type="button" className="btn primary" onClick={onEnviar}><Send size={16} aria-hidden />Marcar como enviado</button>}
      </>}>
      {error && !data ? (
        <div className="col" style={{ gap: 10, alignItems: "flex-start" }} role="alert">
          <p className="small sst-erro" style={{ margin: 0 }}>{error}</p>
          <button type="button" className="btn sm" onClick={() => reload()}>Tentar de novo</button>
        </div>
      ) : !data ? <Loading /> : <ConteudoEvento d={data} ev={ev} cat={cat} />}
    </Drawer>
  );
}

function ConteudoEvento({ d, ev, cat }: { d: Detalhe; ev: EventoEsocial; cat: CatalogoOc | null }) {
  const situacao = d.status === "enviado" ? <Chip tone="ok">Enviado{d.enviado_em ? ` em ${dataBr(d.enviado_em)}` : ""}</Chip>
    : d.status === "dispensado" ? <Chip tone="outline">Dispensado</Chip> : urgencia({ ...ev, ...d }) ?? <Chip tone="outline">Pendente</Chip>;
  let corpo: ReactNode = <p className="small muted">Os dados deste evento não estão mais disponíveis: o registro de origem foi apagado.</p>;
  if (d.dados && d.evento === "S-2220") corpo = <DadosAso dados={d.dados as DadosS2220} cat={cat} />;
  else if (d.dados && d.evento === "S-2240") corpo = <DadosAmbiente dados={d.dados as DadosS2240} cat={cat} />;
  else if (d.dados && d.evento === "S-2210") corpo = <DadosCat dados={d.dados as DadosS2210} />;
  return (
    <>
      <div className="sst-dados">
        <Dado rotulo="Referência">{dataBr(d.referencia_em)}</Dado>
        <Dado rotulo="Prazo">{dataBr(d.prazo)}</Dado>
        <Dado rotulo="Situação">{situacao}</Dado>
        {d.recibo && <Dado rotulo="Recibo">{d.recibo}</Dado>}
        {d.status === "dispensado" && d.observacao && <Dado rotulo="Motivo">{d.observacao}</Dado>}
      </div>
      {d.status === "pendente" && d.observacao && <p className="note small" style={{ margin: 0 }}>{d.observacao}</p>}
      {corpo}
    </>
  );
}

const TP_INSC: Record<number, string> = { 1: "CNPJ", 2: "CPF", 3: "CAEPF", 4: "CNO" };
const ORD_EXAME: Record<number, string> = { 1: "referencial", 2: "sequencial" };
const IND_RESULT: Record<number, string> = { 1: "normal", 2: "alterado", 3: "estável", 4: "agravamento" };

function DadosAso({ dados, cat }: { dados: DadosS2220; cat: CatalogoOc | null }) {
  const tipo = cat?.tipos_exame.find((t) => t.chave === dados.tipo);
  const insc = dados.tp_insc === 1 ? mascaraCnpj(dados.inscricao) : dados.tp_insc === 2 ? mascaraCpf(dados.inscricao) : dados.inscricao;
  const semCodigo = dados.exames.filter((x) => !x.codigo).length;
  // the results hidden from this person: the column and the indResult stay out (their XML goes without it too)
  const comResultado = dados.exames.some((x) => x.ind !== undefined);
  const ocultos = dados.exames.length > 0 && !comResultado;
  const resp = dados.responsavel ?? {};
  return (
    <>
      <div className="sst-bloco">
        <h3>Empregador e trabalhador</h3>
        <div className="sst-dados">
          <Dado rotulo="Empregador">{dados.inscricao ? `${TP_INSC[dados.tp_insc] ?? "Inscrição"} ${insc}` : falta("a inscrição")}</Dado>
          <Dado rotulo="CPF (cpfTrab)">{dados.cpf ? mascaraCpf(dados.cpf) : falta("o CPF")}</Dado>
          <Dado rotulo="Matrícula">{dados.matricula}</Dado>
        </div>
      </div>
      <div className="sst-bloco">
        <h3>ASO</h3>
        <div className="sst-dados">
          <Dado rotulo="Tipo de exame (tpExameOcup)">{`${tipo?.nome ?? TIPO_NOME[dados.tipo] ?? dados.tipo}${tipo ? ` · ${tipo.esocial}` : ""}`}</Dado>
          <Dado rotulo="Data do ASO (dtAso)">{dataBr(dados.data_aso)}</Dado>
          <Dado rotulo="Resultado (resAso)">{dados.conclusao === "apto" ? "Apto · 1" : dados.conclusao === "inapto" ? "Inapto · 2" : ""}</Dado>
          <Dado rotulo="Resultado de cada exame">{ocultos ? "Só quem tem acesso ao exame clínico vê o resultado e o envia (indResult)"
            : dados.autoriza_resultado ? "Autorizado pelo trabalhador: o indResult vai no evento"
            : "Sem a autorização do trabalhador: o indResult não vai, pelo sigilo médico"}</Dado>
        </div>
      </div>
      <div className="sst-bloco">
        <h3>Exames ({dados.exames.length})</h3>
        {semCodigo > 0 && <p className="note small" style={{ margin: 0 }}>Sem o código da Tabela 27 (procRealizado), o exame vai só com o nome em observação e o eSocial não aceita o evento. Complete na aba Tabela de exames desta tela.</p>}
        {dados.exames.length === 0 ? <p className="small muted">Nenhum exame complementar realizado neste atendimento.</p> : (
          <div className="table-scroll">
            <table className="t sst-t">
              <thead><tr><th>Exame</th><th>Data<Tag>dtExm</Tag></th><th>Código<Tag>procRealizado</Tag></th><th>Ordem<Tag>ordExame</Tag></th>{comResultado && <th>Resultado<Tag>indResult</Tag></th>}</tr></thead>
              <tbody>
                {dados.exames.map((x, i) => (
                  <tr key={i}>
                    <td>{x.nome}</td>
                    <td className="num">{dataBr(x.data) || falta("a data")}</td>
                    <td className="num">{x.codigo || falta("o código")}</td>
                    <td>{x.ord ? `${x.ord} · ${ORD_EXAME[x.ord] ?? ""}` : <span className="faint">—</span>}</td>
                    {comResultado && <td>{x.ind ? `${x.ind} · ${IND_RESULT[x.ind] ?? ""}` : <span className="faint">—</span>}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <div className="sst-bloco">
        <h3>Médicos</h3>
        <div className="sst-dados">
          <Dado rotulo="Quem examinou">{dados.medico?.crm ? junta(dados.medico.nome, crm(dados.medico)) : <>{dados.medico?.nome} {falta("o CRM")}</>}</Dado>
          <Dado rotulo="Responsável pelo PCMSO (respMonit)">{junta(resp.nome, crm(resp))}</Dado>
          {resp.cpf && <Dado rotulo="CPF do responsável">{mascaraCpf(resp.cpf)}</Dado>}
        </div>
      </div>
    </>
  );
}

function DadosAmbiente({ dados, cat }: { dados: DadosS2240; cat: CatalogoOc | null }) {
  const nomeRisco = (t: TipoRisco) => cat?.tipos_risco.find((x) => x.chave === t)?.nome ?? t;
  const resp = dados.responsavel ?? {};
  return (
    <>
      <div className="sst-bloco">
        <h3>Trabalhador e condição</h3>
        <div className="sst-dados">
          <Dado rotulo="CPF (cpfTrab)">{dados.cpf ? mascaraCpf(dados.cpf) : falta("o CPF")}</Dado>
          <Dado rotulo="Matrícula">{dados.matricula}</Dado>
          <Dado rotulo="Início da condição (dtIniCondicao)">{dataBr(dados.inicio)}</Dado>
          <Dado rotulo="Setor">{dados.setor}</Dado>
          <Dado rotulo="Função">{dados.funcao}</Dado>
          <div className="inteira"><Dado rotulo="Atividades (dscAtivDes)">{dados.atividades}</Dado></div>
        </div>
      </div>
      <div className="sst-bloco">
        <h3>Agentes ({dados.agentes.length})</h3>
        {dados.agentes.length === 0 ? (
          <p className="small muted">A função não tem riscos cadastrados. Leve os riscos do PGR às funções (Saúde e segurança do trabalho, aba PGR) antes de transmitir.</p>
        ) : (
          <div className="table-scroll">
            <table className="t sst-t">
              <thead><tr><th>Tipo</th><th>Agente</th><th>Medição<Tag>intConc</Tag></th><th>Tabela 24<Tag>codAgNoc</Tag></th></tr></thead>
              <tbody>
                {dados.agentes.map((a, i) => (
                  <tr key={i}>
                    <td><RiscoChip tipo={a.tipo}>{nomeRisco(a.tipo)}</RiscoChip></td>
                    <td className="media">{a.agente}</td>
                    <td>{a.intensidade || <span className="faint">—</span>}</td>
                    <td className="num">{a.tabela24 || falta("o código")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <div className="sst-bloco">
        <h3>Responsável pelos registros ambientais (respReg)</h3>
        <div className="sst-dados">
          <Dado rotulo="Nome">{resp.nome}</Dado>
          <Dado rotulo="Registro">{junta(resp.conselho, resp.registro)}</Dado>
          <Dado rotulo="CPF">{resp.cpf ? mascaraCpf(resp.cpf) : ""}</Dado>
        </div>
      </div>
    </>
  );
}

const TP_ACID: Record<string, string> = { tipico: "Típico · 1", doenca: "Doença · 2", trajeto: "Trajeto · 3" };
const TP_CAT: Record<string, string> = { inicial: "Inicial · 1", reabertura: "Reabertura · 2", obito: "Comunicação de óbito · 3" };

function DadosCat({ dados }: { dados: DadosS2210 }) {
  const c = dados.clinico;
  return (
    <>
      <div className="sst-bloco">
        <h3>Acidente</h3>
        <div className="sst-dados">
          <Dado rotulo="Data (dtAcid)">{dataBr(dados.data_acidente)}</Dado>
          <Dado rotulo="Hora (hrAcid)">{dados.hora}</Dado>
          <Dado rotulo="Tipo de acidente (tpAcid)">{TP_ACID[dados.tipo] ?? dados.tipo}</Dado>
          <Dado rotulo="Tipo de CAT (tpCat)">{TP_CAT[dados.tipo_cat] ?? dados.tipo_cat}</Dado>
          <Dado rotulo="Houve afastamento">{dados.afastamento ? "Sim" : "Não"}</Dado>
          <Dado rotulo="Óbito (indCatObito)">{dados.obito ? "Sim · S" : "Não · N"}</Dado>
          <div className="inteira"><Dado rotulo="Local">{dados.local}</Dado></div>
          <div className="inteira"><Dado rotulo="Descrição (obsCAT)">{dados.descricao}</Dado></div>
          <Dado rotulo="Parte do corpo atingida">{dados.parte_corpo}</Dado>
          <Dado rotulo="Agente causador">{dados.agente_causador}</Dado>
          <Dado rotulo="Número da CAT">{dados.numero}</Dado>
          <Dado rotulo="Emitida em">{dataBr(dados.emitida_em)}</Dado>
        </div>
      </div>
      {c && Object.keys(c).length > 0 && (
        <div className="sst-bloco">
          <h3>Atestado médico</h3>
          <div className="sst-dados">
            <Dado rotulo="CID (codCID)">{c.cid}</Dado>
            <Dado rotulo="Diagnóstico provável (diagProvavel)">{c.diagnostico}</Dado>
            <Dado rotulo="Médico(a)">{junta(c.medico, c.crm && `CRM ${c.crm}`)}</Dado>
            <Dado rotulo="Atendimento (dtAtendimento)">{dataBr(c.data_atendimento)}</Dado>
          </div>
        </div>
      )}
    </>
  );
}

/* ---------------------------------------------------------------- marking an event as sent or dismissed */
function EnviadoDrawer({ ev, onClose }: { ev: EventoEsocial; onClose: () => void }) {
  const act = useAction();
  const [recibo, setRecibo] = useState("");
  const salvar = async () => {
    if (await act(() => api.post(`/oc/esocial/${ev.id}/enviado`, { recibo: recibo.trim() }), `${ev.evento} de ${nomeDe(ev)} marcado como enviado.`) !== null) onClose();
  };
  return (
    <Drawer centro pequeno title="Marcar como enviado" sub={`${ev.evento} de ${nomeDe(ev)}, ${ev.empresa}`} onClose={onClose} sujo={!!recibo.trim()}
      footer={<>
        <button type="button" className="btn ghost" onClick={onClose}>Cancelar</button>
        <button type="button" className="btn primary" onClick={salvar}>Marcar como enviado</button>
      </>}>
      <div className="form">
        <Field label="Número do recibo" hint="O número que o eSocial devolve depois da transmissão. Pode ficar em branco.">
          <input className="input" value={recibo} maxLength={60} autoFocus autoComplete="off" onChange={(e) => setRecibo(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void salvar(); } }} />
        </Field>
      </div>
    </Drawer>
  );
}

function DispensarDrawer({ ev, onClose }: { ev: EventoEsocial; onClose: () => void }) {
  const act = useAction();
  const [motivo, setMotivo] = useState("");
  const salvar = async () => {
    if (await act(() => api.post(`/oc/esocial/${ev.id}/dispensar`, { motivo: motivo.trim() }), `${ev.evento} de ${nomeDe(ev)} dispensado.`) !== null) onClose();
  };
  return (
    <Drawer centro pequeno title="Dispensar o evento" sub={`${ev.evento} de ${nomeDe(ev)}, ${ev.empresa}`} onClose={onClose} sujo={!!motivo.trim()}
      footer={<>
        <button type="button" className="btn ghost" onClick={onClose}>Cancelar</button>
        <button type="button" className="btn primary" onClick={salvar}>Dispensar o evento</button>
      </>}>
      <div className="form">
        <p className="small muted" style={{ margin: 0 }}>O evento sai da fila e do aviso de prazo. Se precisar, ele volta para os pendentes depois.</p>
        <Field label="Motivo" hint="Ex.: enviado por outro prestador; a empresa transmite por conta própria.">
          <input className="input" value={motivo} maxLength={300} autoFocus autoComplete="off" onChange={(e) => setMotivo(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void salvar(); } }} />
        </Field>
      </div>
    </Drawer>
  );
}

/* ---------------------------------------------------------------- the clinic's exam table */
function TabelaExames({ cat, semCodigo }: { cat: CatalogoOc | null; semCodigo: string[] }) {
  const [preparo, setPreparo] = useState<ExameComPreparo | null>(null);
  return (
    <section className="card flush" id="tabela-exames" aria-labelledby="tabela-exames-h">
      <div className="sst-card-h">
        <div className="col">
          <h2 className="h3" id="tabela-exames-h" tabIndex={-1}>Tabela de exames (preço, código do eSocial e preparo)</h2>
          <span className="small muted">O preço vale para a empresa sem preço próprio no contrato; o código da Tabela 27 vai em cada exame do S-2220; o preparo vai na guia
            de encaminhamento e no lembrete do colaborador. Desligado, o exame some das listas.</span>
        </div>
      </div>
      {!cat ? <div style={{ padding: 16 }}><Loading /></div> : (
        <div className="table-scroll">
          <table className="t sst-t sst-cartoes">
            <thead><tr>
              <th>Exame</th><th>Grupo</th><th>Área</th><th>Preço (R$)</th><th>Tabela 27</th>
              <th>Preparo <Hint text="O que o colaborador faz antes do exame (jejum, repouso auditivo, levar os óculos). Vai na guia de encaminhamento e no lembrete pelo WhatsApp. Sem mudança da clínica, vale o texto que o Navid sugere." /></th>
              <th>Ativo</th><th><span className="sr-only">Salvar</span></th>
            </tr></thead>
            <tbody>{cat.exames.map((x) => <LinhaExame key={x.chave} x={x} cat={cat} urgente={semCodigo.includes(x.nome)} onPreparo={() => setPreparo(x)} />)}</tbody>
          </table>
        </div>
      )}
      {preparo && <PreparoDrawer x={preparo} onClose={() => setPreparo(null)} />}
    </section>
  );
}

/** The catalog's exam with the preparation the guide and the reminder give the worker (GET /oc/catalogo): the clinic's
 *  text, or Navid's own while the clinic has not changed it. */
type ExameComPreparo = ExameCatalogo & { preparo?: string };
const LIMITE_PREPARO = 400;  // as app/ocupacional.mudar_exame_catalogo keeps it

/** The preparation of one exam, in its own window: a long text does not fit the table's line. Saved with the exam's PUT. */
function PreparoDrawer({ x, onClose }: { x: ExameComPreparo; onClose: () => void }) {
  const act = useAction();
  const inicial = x.preparo ?? "";
  const [texto, setTexto] = useState(inicial);
  const mudou = texto.trim() !== inicial.trim();
  const salvar = async () => {
    if (!mudou) { onClose(); return; }
    if (await act(() => api.put(`/oc/catalogo/exames/${x.chave}`, { preparo: texto.trim() }), `Preparo de ${x.nome} salvo.`) !== null) onClose();
  };
  return (
    <Drawer centro pequeno title="Preparo do exame" sub={x.nome} onClose={onClose} sujo={mudou} footer={<>
      <button type="button" className="btn ghost" onClick={onClose}>Cancelar</button>
      <button type="button" className="btn primary" disabled={!mudou} onClick={() => void salvar()}>Salvar preparo</button>
    </>}>
      <p className="small" style={{ margin: 0 }}>O que o colaborador precisa fazer antes deste exame. O texto vai na guia de encaminhamento e no lembrete do exame pelo WhatsApp.</p>
      <div className="form">
        <Field label="Preparo" hint="Frases curtas, para ler no celular. Vazio, a guia diz “Sem preparo”.">
          <textarea className="input" rows={5} maxLength={LIMITE_PREPARO} value={texto} autoFocus onChange={(e) => setTexto(e.target.value)} />
        </Field>
        <span className={`limite ${texto.length >= LIMITE_PREPARO ? "cheio" : ""}`}>{texto.length} de {LIMITE_PREPARO}</span>
      </div>
      {!x.proprio && <p className="tiny muted" style={{ margin: 0 }}>Enquanto a clínica não muda, vale o texto que o Navid sugere para este exame.</p>}
    </Drawer>
  );
}

const precoTexto = (v: number) => v.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** One exam of the table: the price and the code are saved with the line's button (or Enter); the switch at once. */
function LinhaExame({ x, cat, urgente, onPreparo }: { x: ExameComPreparo; cat: CatalogoOc; urgente: boolean; onPreparo: () => void }) {
  const act = useAction();
  const [preco, setPreco] = useState(() => precoTexto(x.preco));
  const [codigo, setCodigo] = useState(x.tabela27);
  // saved (here or on another screen): the line shows what the server has
  useEffect(() => { setPreco(precoTexto(x.preco)); setCodigo(x.tabela27); }, [x.preco, x.tabela27]);
  const valor = numero(preco);
  const precoRuim = Number.isNaN(valor) || valor < 0;
  const codigoRuim = codigo.length > 0 && codigo.length < 4;
  const clinico = x.chave === "clinico";
  const mudou = Math.abs((Number.isNaN(valor) ? -1 : valor) - x.preco) >= 0.005 || codigo !== x.tabela27;
  const salvar = () => {
    if (!mudou || precoRuim || codigoRuim) return;
    act(() => api.put(`/oc/catalogo/exames/${x.chave}`, { preco: valor, tabela27: codigo, ativo: x.ativo }), `${x.nome}: salvo.`);
  };
  const ativar = (ativo: boolean) => act(() => api.put(`/oc/catalogo/exames/${x.chave}`, { ativo }), ativo ? `${x.nome} voltou às listas.` : `${x.nome} saiu das listas.`);
  const enter = (e: React.KeyboardEvent) => { if (e.key === "Enter") { e.preventDefault(); salvar(); } };
  return (
    <tr>
      <td className="larga meio sst-cel-titulo"><b>{x.nome}</b>{x.proprio && <span className="tiny muted sst-sub">criado pela clínica</span>}</td>
      <td className="meio" data-rotulo="Grupo">{cat.grupos[x.grupo] ?? x.grupo}</td>
      <td className="meio" data-rotulo="Área">{cat.areas[x.area] ?? x.area}</td>
      <td className="meio" data-rotulo="Preço (R$)">
        <input className="input sst-preco num" inputMode="decimal" value={preco} aria-label={`Preço de ${x.nome} (R$)`} aria-invalid={precoRuim}
          onChange={(e) => setPreco(e.target.value)} onKeyDown={enter} />
      </td>
      <td className="meio" data-rotulo="Tabela 27">
        {clinico ? <span className="tiny muted">não vai no S-2220</span> : (
          <span className="sst-chips">
            <input className="input sst-codigo num" inputMode="numeric" maxLength={4} value={codigo} placeholder="0000" aria-label={`Código da Tabela 27 de ${x.nome}`}
              aria-invalid={codigoRuim} onChange={(e) => setCodigo(e.target.value.replace(/\D/g, "").slice(0, 4))} onKeyDown={enter} />
            {urgente && !codigo && <Chip tone="warn">Falta</Chip>}
          </span>
        )}
      </td>
      <td className="meio sst-cel-inteira" data-rotulo="Preparo">
        <button type="button" className="gt-preparo" onClick={onPreparo}>
          <span className={`gt-preparo-t ${x.preparo ? "" : "gt-sem"}`}>{x.preparo || "Sem preparo"}</span>
          <span className="sr-only">: editar o preparo de {x.nome}</span>
          <Pencil size={13} aria-hidden />
        </button>
      </td>
      <td className="meio" data-rotulo="Ativo">
        <input type="checkbox" role="switch" className="switch" checked={x.ativo} aria-label={`${x.nome} nas listas`} onChange={(e) => ativar(e.target.checked)} />
      </td>
      <td className="meio r sst-cel-inteira">
        {mudou && (
          <span className="sst-acoes">
            {(precoRuim || codigoRuim) && <span className="tiny sst-erro" role="alert">{precoRuim ? "Preço em reais, como 45,00." : "O código tem 4 números."}</span>}
            <button type="button" className="btn sm primary" disabled={precoRuim || codigoRuim} onClick={salvar}>Salvar</button>
          </span>
        )}
      </td>
    </tr>
  );
}
