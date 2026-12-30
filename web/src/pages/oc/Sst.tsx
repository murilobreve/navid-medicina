import { lazy, Suspense, useEffect, useId, useState } from "react";
import { ArrowRight, ChevronLeft, ChevronRight, FileText, Paperclip, PenLine, Plus, Printer, Search, ShieldCheck, Stethoscope, Workflow } from "lucide-react";
import { useAcesso, useApp } from "../../App";
import { api } from "../../lib/api";
import { isoDate, MESES_LONGOS, plural } from "../../lib/format";
import { navigate, onLink, useLocation } from "../../lib/router";
import type { Permissao } from "../../lib/types";
import { Chip, Drawer, ErrorBox, Field, Kpi, Loading, PageHead, Vazio, useAction, useConfirmar, useData, useToast } from "../../components/ui";
import { Abas, Dado, EmpresaSelect, RiscoChip, useCatalogoOc } from "../../components/Ocupacional";
import {
  abrirFolha, dataBr, type AcaoPgr, type CatalogoOc, type DocumentoSst, type Pgr, type RiscoPgr, type TipoRisco, type Tom, type TrabalhadorLinha,
} from "../../lib/oc";
import { ArquivosDocumento, FilaArquivos, enviarFila, type ArquivoAEnviar } from "./ArquivosSst";
import { ElaborarAba } from "./Elaborar";
import "./sst.css";

/** Saúde e segurança do trabalho (/sst): each company's SST documents with their due dates, the PGR (inventory of risks
 *  and action plan, NR-1), the PCMSO (the document, the year's plan and the analytic report, NR-7) and the CATs. The tab
 *  and the company live in the address (?aba=documentos|elaborar|pgr|pcmso|cat&empresa=3). (app/sst.py) */

type Aba = "documentos" | "elaborar" | "pgr" | "psicossocial" | "pcmso" | "cat";
type Pode = (p: Permissao) => boolean;

const ABAS: readonly (readonly [Aba, string])[] = [["documentos", "Documentos e vencimentos"], ["elaborar", "Elaborar"], ["pgr", "PGR"], ["psicossocial", "Psicossocial (NR-1)"], ["pcmso", "PCMSO"], ["cat", "CAT"]];
// the NR-1's anonymous psychosocial survey (app/psicossocial.py), loaded when its tab first opens
const PsicossocialOc = lazy(() => import("./PsicossocialOc"));

/** The tabs a person may open: what the server lets them read (app/sst.py, each route's exigir). */
function podeAba(k: Aba, pode: Pode): boolean {
  if (k === "documentos") return pode("documentos_sst") || pode("pgr") || pode("pcmso") || pode("empresas_ver") || pode("esocial");
  if (k === "elaborar") return pode("pgr") || pode("pcmso") || pode("documentos_sst");
  if (k === "pgr") return pode("pgr") || pode("pcmso") || pode("documentos_sst") || pode("empresas_ver");
  if (k === "pcmso") return pode("pcmso");
  if (k === "psicossocial") return pode("pgr") || pode("psicossocial") || pode("documentos_sst") || pode("empresas_ver");
  return pode("documentos_sst") || pode("esocial") || pode("exame_clinico") || pode("pgr");
}

/** Today in the clinic's terms (the server's clock), else the browser's. */
function useHoje(): string {
  const { ov } = useApp();
  return ov?.agora.slice(0, 10) ?? isoDate(new Date());
}
const diasEntre = (de: string, ate: string) => Math.round((Date.parse(`${ate}T12:00:00`) - Date.parse(`${de}T12:00:00`)) / 86400000);
const somaDias = (d: string, n: number) => { const x = new Date(`${d}T12:00:00`); x.setDate(x.getDate() + n); return isoDate(x); };
/** The same day n months later, or the month's last day (app/normas.mais_meses). */
function maisMeses(d: string, n: number): string {
  const k = Number(d.slice(0, 4)) * 12 + Number(d.slice(5, 7)) - 1 + n;
  const ano = Math.floor(k / 12), mes = k % 12;
  const dia = Math.min(Number(d.slice(8, 10)), new Date(ano, mes + 1, 0).getDate());
  return `${ano}-${String(mes + 1).padStart(2, "0")}-${String(dia).padStart(2, "0")}`;
}
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** A list whose filter changed while the answer is on its way: true until it comes, so the old list shows faded
 *  instead of a blank (useData with `keep`). */
function useAntigo(caminho: string, data: unknown): boolean {
  const [deQual, setDeQual] = useState(caminho);
  useEffect(() => { if (data) setDeQual(caminho); }, [data]);  // eslint-disable-line react-hooks/exhaustive-deps
  return !!data && deQual !== caminho;
}
const esmaecer = (antigo: boolean) => ({ opacity: antigo ? 0.55 : 1, transition: "opacity .15s" });

export default function Sst() {
  const loc = useLocation();
  const { pode } = useAcesso();
  const hoje = useHoje();
  const lista = ABAS.filter(([k]) => podeAba(k, pode));
  const pedida = loc.params.get("aba");
  const aba = lista.find(([k]) => k === pedida)?.[0] ?? lista[0]?.[0];
  const bruta = loc.params.get("empresa") ?? "";
  const empresa = /^\d+$/.test(bruta) ? bruta : "";
  // the tab and the company stay in the address: a link opens them (the overview's pending items), a reload keeps them
  const mudar = (m: { aba?: Aba; empresa?: string }) => {
    const q = new URLSearchParams(loc.search);
    q.delete("passo");  // a step of the drafting space is of one company
    if (m.aba) q.set("aba", m.aba);
    if (m.empresa !== undefined) { if (m.empresa) q.set("empresa", m.empresa); else q.delete("empresa"); }
    const s = q.toString();
    navigate(s ? `${loc.path}?${s}` : loc.path, true);
  };
  const setEmpresa = (v: string) => mudar({ empresa: v });
  return (
    <>
      <PageHead title="Saúde e segurança do trabalho" sub="Os documentos de cada empresa: guardar o assinado, escrever um novo, acompanhar vencimentos, PGR, PCMSO e CAT." />
      {!aba ? (
        <div className="card">
          <Vazio cena="pgr-pcmso" titulo="Seu acesso não inclui esta área">Peça ao(à) responsável pela clínica para liberar os documentos de SST, o PGR, o PCMSO ou a CAT.</Vazio>
        </div>
      ) : (
        <>
          <Abas abas={lista} aba={aba} setAba={(k) => mudar({ aba: k })} rotulo="Partes de saúde e segurança do trabalho" />
          <div className="sst-painel" role="tabpanel" aria-label={lista.find(([k]) => k === aba)?.[1]}>
            {aba === "documentos" ? <Documentos empresa={empresa} setEmpresa={setEmpresa} hoje={hoje} />
              : aba === "elaborar" ? <ElaborarAba empresa={empresa} setEmpresa={setEmpresa} hoje={hoje} />
              : aba === "pgr" ? <PgrAba empresa={empresa} setEmpresa={setEmpresa} />
                : aba === "psicossocial" ? <Suspense fallback={<Loading />}><PsicossocialOc empresa={empresa} setEmpresa={setEmpresa} /></Suspense>
                : aba === "pcmso" ? <PcmsoAba empresa={empresa} setEmpresa={setEmpresa} hoje={hoje} />
                  : <CatAba empresa={empresa} setEmpresa={setEmpresa} hoje={hoje} />}
          </div>
        </>
      )}
    </>
  );
}

type PropsAba = { empresa: string; setEmpresa: (v: string) => void };

/* ================================================================ documents and due dates */
interface TipoDoc { chave: string; nome: string; meses: number | null; nota: string }
interface ListaDocumentos { documentos: DocumentoSst[]; tipos: TipoDoc[]; status: Record<string, string> }

const FILTROS_DOC = [["", "Todos"], ["vencido", "Vencidos"], ["vencendo", "Vencem em 60 dias"], ["vigente", "Vigentes"], ["elaboracao", "Em elaboração"]] as const;
type FiltroDoc = (typeof FILTROS_DOC)[number][0];
const NADA_NO_FILTRO: Record<string, string> = {
  vencido: "Nenhum documento vencido", vencendo: "Nada vence nos próximos 60 dias", vigente: "Nenhum documento vigente", elaboracao: "Nenhum documento em elaboração",
};

/** Who may register or change a document of this type (app/sst._perm_doc). */
const podeDoc = (tipo: string, pode: Pode) => (tipo === "pgr" ? pode("pgr") || pode("documentos_sst")
  : tipo === "pcmso" ? pode("pcmso") || pode("documentos_sst") : pode("documentos_sst") || pode("pgr"));

function SituacaoDoc({ d, hoje, status }: { d: DocumentoSst; hoje: string; status: Record<string, string> }) {
  if (d.situacao === "vencido") return <Chip tone="bad" dot>Vencido</Chip>;
  if (d.situacao === "vencendo" && d.validade) {
    const n = diasEntre(hoje, d.validade);
    return <Chip tone="warn">{n <= 0 ? "Vence hoje" : n === 1 ? "Vence amanhã" : `Vence em ${n} dias`}</Chip>;
  }
  if (d.situacao === "vigente") return <Chip tone="ok">Vigente</Chip>;
  return <Chip tone="outline">{status[d.situacao] ?? d.situacao}</Chip>;
}

/** How many files, and whether a signed copy is among them. */
function ArquivosCelula({ d }: { d: DocumentoSst }) {
  const n = d.arquivos?.length ?? 0;
  if (!n && !d.tem_folha) return <span className="faint">—</span>;
  return (
    <span className="sst-chips">
      {n > 0 && <span className="sst-junto small"><Paperclip size={13} aria-hidden /> {n}<span className="sr-only"> {n === 1 ? "arquivo" : "arquivos"}</span></span>}
      {d.arquivos?.some((a) => a.assinado) ? <Chip tone="ok">Assinado</Chip> : d.tem_folha ? <Chip tone="warn">Falta o assinado</Chip> : null}
    </span>
  );
}

function Documentos({ empresa, setEmpresa, hoje }: PropsAba & { hoje: string }) {
  const { pode } = useAcesso();
  const caminho = `/oc/sst/documentos${empresa ? `?empresa_id=${empresa}` : ""}`;
  const { data, error, reload } = useData<ListaDocumentos>(caminho, 0, true);
  const antigo = useAntigo(caminho, data);
  const [filtro, setFiltro] = useState<FiltroDoc>("");
  const [aberto, setAberto] = useState<DocumentoSst | "novo" | null>(null);
  const novo = pode("documentos_sst") || pode("pgr") || pode("pcmso")
    ? <button type="button" className="btn primary" onClick={() => setAberto("novo")}><Plus size={16} />Novo documento</button> : null;
  const barra = (
    <div className="sst-barra">
      <EmpresaSelect todas value={empresa} onChange={setEmpresa} />
      {novo && <div className="sst-barra-a">{novo}</div>}
    </div>
  );
  if (error && (!data || antigo)) return <>{barra}<ErrorBox msg={error} retry={reload} /></>;
  if (!data) return <>{barra}<Loading /></>;
  const docs = data.documentos;
  const conta = (k: FiltroDoc) => (k ? docs.filter((d) => d.situacao === k).length : docs.length);
  const lista = filtro ? docs.filter((d) => d.situacao === filtro) : docs;
  return (
    <>
      {barra}
      <section className="card flush" aria-label="Documentos de SST" aria-busy={antigo} style={esmaecer(antigo)}>
        <div className="sst-card-h">
          <div className="toggle-row wrap" role="group" aria-label="Situação dos documentos">
            {FILTROS_DOC.map(([k, l]) => (
              <button key={k} type="button" aria-pressed={filtro === k} className={`opt ${filtro === k ? "on" : ""}`} onClick={() => setFiltro(k)}>
                {l}<span className="n">{conta(k)}</span>
              </button>
            ))}
          </div>
        </div>
        {docs.length === 0 ? (
          <Vazio compacto cena="pgr-pcmso" titulo={empresa ? "Nenhum documento desta empresa" : "Nenhum documento registrado"} acao={novo}>
            Suba o PDF assinado do PGR, do PCMSO, do LTCAT e dos laudos, com a validade: o Navid avisa 60 dias antes de vencer e mostra à empresa os que você liberar.
          </Vazio>
        ) : lista.length === 0 ? (
          <Vazio compacto cena="tudo-em-dia" titulo={NADA_NO_FILTRO[filtro] ?? "Nada nesta situação"}>Escolha outra situação para ver os demais documentos.</Vazio>
        ) : (
          <div className="table-scroll">
            <table className="t sst-t sst-cartoes">
              <thead><tr>{!empresa && <th>Empresa</th>}<th>Documento</th><th>Responsável</th><th>Emitido</th><th>Validade</th><th>Situação</th><th>Arquivos</th></tr></thead>
              <tbody>
                {lista.map((d) => (
                  <tr key={d.id} className="click" onClick={() => setAberto(d)}>
                    {!empresa && <td className="media" data-rotulo="Empresa">{d.empresa}</td>}
                    <td className="larga sst-cel-titulo">
                      <button type="button" className="sst-abrir" onClick={(e) => { e.stopPropagation(); setAberto(d); }}>{d.titulo || d.tipo_nome}</button>
                      {d.titulo && d.titulo !== d.tipo_nome && <span className="tiny muted sst-sub">{d.tipo_nome}</span>}
                    </td>
                    <td data-rotulo="Responsável">{d.responsavel || <span className="faint">—</span>}{d.registro && <span className="tiny muted sst-sub">{d.registro}</span>}</td>
                    <td className="num" data-rotulo="Emitido">{dataBr(d.emitido_em) || <span className="faint">—</span>}</td>
                    <td className="num" data-rotulo="Validade">{dataBr(d.validade) || <span className="faint">sem prazo</span>}</td>
                    <td data-rotulo="Situação"><span className="sst-chips"><SituacaoDoc d={d} hoje={hoje} status={data.status} />{d.visivel_empresa && <Chip>Na empresa</Chip>}</span></td>
                    <td data-rotulo="Arquivos"><ArquivosCelula d={d} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {aberto && <DocumentoDrawer doc={aberto === "novo" ? null : docs.find((d) => d.id === aberto.id) ?? aberto} empresa={empresa} tipos={data.tipos} status={data.status} hoje={hoje} onClose={() => setAberto(null)} />}
    </>
  );
}

/** A new SST document, or one to change or delete. Without the validity, the server puts the type's usual one. */
function DocumentoDrawer({ doc, empresa, tipos, status, hoje, onClose }: {
  doc: DocumentoSst | null; empresa: string; tipos: TipoDoc[]; status: Record<string, string>; hoje: string; onClose: () => void;
}) {
  const { pode } = useAcesso();
  const act = useAction();
  const confirmar = useConfirmar();
  const [inicial] = useState(() => ({
    empresa: doc ? String(doc.empresa_id) : empresa, tipo: doc?.tipo ?? "", titulo: doc?.titulo ?? "", responsavel: doc?.responsavel ?? "",
    registro: doc?.registro ?? "", emitido_em: doc?.emitido_em ?? "", validade: doc?.validade ?? "", status: doc?.status ?? "",
    observacao: doc?.observacao ?? "", visivel_empresa: doc ? doc.visivel_empresa : true,
  }));
  const [f, setF] = useState(inicial);
  const [fila, setFila] = useState<ArquivoAEnviar[]>([]);  // a new document's files, sent once it exists
  const [pendentes, setPendentes] = useState(0);  // chosen in an existing document and not sent yet
  const toast = useToast();
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  // the type's usual validity from the issue date (what the server puts when the field is empty)
  const usual = (t: string, emitido: string) => {
    const meses = tipos.find((x) => x.chave === t)?.meses;
    return meses && /^\d{4}-\d{2}-\d{2}$/.test(emitido) ? maisMeses(emitido, meses) : "";
  };
  // a validity that was the usual one follows a new issue date or type (a renewal), instead of staying the old one
  const mudarBase = (m: { tipo?: string; emitido_em?: string }) => setF((x) => {
    const y = { ...x, ...m };
    const nomeAntigo = tipos.find((t) => t.chave === x.tipo)?.nome;
    return { ...y, validade: x.validade && x.validade === usual(x.tipo, x.emitido_em) ? usual(y.tipo, y.emitido_em) : x.validade,
      titulo: m.tipo !== undefined && x.titulo === nomeAntigo ? "" : x.titulo };
  });
  const edita = !doc || podeDoc(doc.tipo, pode);
  const opcoes = tipos.filter((t) => podeDoc(t.chave, pode) || t.chave === doc?.tipo);
  const tipo = tipos.find((t) => t.chave === f.tipo);
  const sujo = edita && (JSON.stringify(f) !== JSON.stringify(inicial) || fila.length > 0 || pendentes > 0);
  const falta = pendentes ? "Envie ou tire o arquivo escolhido." : !f.empresa ? "Escolha a empresa." : !f.tipo ? "Escolha o tipo do documento."
    : f.emitido_em && f.validade && f.validade < f.emitido_em ? "A validade vem depois da emissão." : "";
  const salvar = async () => {
    const corpo = {
      tipo: f.tipo, titulo: f.titulo.trim(), responsavel: f.responsavel.trim(), registro: f.registro.trim(), emitido_em: f.emitido_em || null,
      validade: f.validade || null, status: f.status, observacao: f.observacao.trim(), visivel_empresa: f.visivel_empresa,
    };
    const r = doc ? await act(() => api.patch(`/oc/sst/documentos/${doc.id}`, corpo), "Documento atualizado.")
      : await act(async () => {
        const novo = await api.post<{ id: number }>("/oc/sst/documentos", { ...corpo, empresa_id: Number(f.empresa) });
        // the document exists from here on: a file that fails says so, and is sent again from the document
        try { await enviarFila(novo.id, fila); toast(fila.length ? "Documento registrado, com o arquivo." : "Documento registrado."); }
        catch (e) { toast(`O documento foi registrado, mas o arquivo não subiu: ${(e as Error).message} Abra o documento e envie de novo.`, true); }
        return novo;
      });
    if (r !== null) onClose();
  };
  const apagar = async () => {
    if (!doc || !(await confirmar({ titulo: `Apagar “${doc.titulo || doc.tipo_nome}”?`, confirmar: "Apagar", cancelar: "Manter o documento", perigo: true,
      texto: "O documento sai da lista, dos avisos de vencimento e do portal da empresa. Não dá para desfazer." }))) return;
    if (await act(() => api.del(`/oc/sst/documentos/${doc.id}`), "Documento apagado.") !== null) onClose();
  };
  const previsto = usual(f.tipo, f.emitido_em);
  const validadeDica = previsto && !f.validade ? `Vazio: ${dataBr(previsto)}, ${tipo?.meses} meses depois da emissão.`
    : `Vazio: a validade usual do tipo${tipo?.meses ? ` (${tipo.meses} meses depois da emissão)` : tipo ? ", que este tipo não tem" : ""}.`;
  return (
    <Drawer title={doc ? doc.titulo || doc.tipo_nome : "Novo documento"} onClose={onClose} sujo={sujo}
      sub={doc ? doc.empresa : "Com a validade, o Navid avisa 60 dias antes de vencer."}
      footer={edita ? <>
        {falta && <span className="small muted" role="status" style={{ marginRight: "auto" }}>{falta}</span>}
        <button type="button" className="btn ghost" onClick={onClose}>Cancelar</button>
        <button type="button" className="btn primary" disabled={!!falta} onClick={salvar}>{doc ? "Salvar" : "Registrar documento"}</button>
      </> : <button type="button" className="btn" onClick={onClose}>Fechar</button>}>
      {!edita && <p className="note small" style={{ margin: 0 }}>Seu acesso deixa ver este documento, não mudar.</p>}
      {doc?.elaborado && (
        <div className="sst-origem">
          <span className="small">{doc.tem_folha ? "Escrito e emitido no Navid." : "Está sendo escrito no Navid."}</span>
          <span className="row wrap" style={{ gap: 6 }}>
            {doc.tem_folha && <button type="button" className="btn sm" onClick={() => abrirFolha(`/oc/elaborar/${doc.id}/folha`)}><Printer size={14} />Abrir a folha</button>}
            {edita && <a className="btn sm" href={`/sst/elaborar/${doc.id}`} onClick={onLink(`/sst/elaborar/${doc.id}`)}><PenLine size={14} />{doc.tem_folha ? "Ver o texto" : "Continuar escrevendo"}</a>}
          </span>
        </div>
      )}
      <section className="sst-bloco" aria-labelledby="doc-arq-h">
        <h3 id="doc-arq-h">{doc ? "Arquivos" : "Arquivo assinado"}</h3>
        {doc ? <ArquivosDocumento did={doc.id} arquivos={doc.arquivos ?? []} edita={edita} responsavel={f.responsavel} hoje={hoje} setPendente={setPendentes} />
          : <FilaArquivos fila={fila} setFila={setFila} responsavel={f.responsavel} hoje={hoje} />}
      </section>
      <fieldset className="form sst-form" disabled={!edita}>
        {doc ? <Dado rotulo="Empresa">{doc.empresa}</Dado> : (
          <Field label="Empresa" obrigatorio><EmpresaSelect value={f.empresa} onChange={(v) => set("empresa", v)} /></Field>
        )}
        <Field label="Tipo" obrigatorio hint={tipo?.nota || undefined}>
          <select className="input" value={f.tipo} onChange={(e) => mudarBase({ tipo: e.target.value })}>
            <option value="" disabled>Escolha o tipo</option>
            {opcoes.map((t) => <option key={t.chave} value={t.chave} title={t.nota || undefined}>{t.nome}</option>)}
          </select>
        </Field>
        <Field label="Título" hint="Vazio: o nome do tipo.">
          <input className="input" value={f.titulo} maxLength={160} placeholder={tipo?.nome ?? ""} onChange={(e) => set("titulo", e.target.value)} />
        </Field>
        <div className="two">
          <Field label="Responsável"><input className="input" value={f.responsavel} maxLength={120} onChange={(e) => set("responsavel", e.target.value)} /></Field>
          <Field label="Registro" hint="CREA, CRM, MTE..."><input className="input" value={f.registro} maxLength={60} onChange={(e) => set("registro", e.target.value)} /></Field>
        </div>
        <div className="two">
          <Field label="Emitido em"><input className="input" type="date" value={f.emitido_em} onChange={(e) => mudarBase({ emitido_em: e.target.value })} /></Field>
          <Field label="Validade" hint={validadeDica}>
            <input className="input" type="date" value={f.validade} min={f.emitido_em || undefined} onChange={(e) => set("validade", e.target.value)} />
          </Field>
        </div>
        <Field label="Situação" hint="Ao renovar, registre o documento novo e marque o antigo como substituído.">
          <select className="input" value={f.status} onChange={(e) => set("status", e.target.value)}>
            <option value="">Pela emissão (vigente se tiver a data)</option>
            {Object.entries(status).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </Field>
        <Field label="Observação">
          <textarea className="input" rows={3} value={f.observacao} maxLength={2000} onChange={(e) => set("observacao", e.target.value)} />
        </Field>
        <label className="sst-interruptor">
          <input type="checkbox" role="switch" className="switch" checked={f.visivel_empresa} onChange={(e) => set("visivel_empresa", e.target.checked)} />
          <span className="col"><span>A empresa vê no portal</span><span className="tiny muted">O documento aparece com a validade no portal, e a empresa baixa os arquivos.</span></span>
        </label>
      </fieldset>
      {doc && edita && (
        <div className="sst-zona"><button type="button" className="btn sm ghost danger" onClick={apagar}>Apagar este documento</button></div>
      )}
    </Drawer>
  );
}

/* ================================================================ PGR: inventory of risks and action plan */
const TOM_ACAO: Record<string, Tom> = { planejada: "outline", andamento: "brand", concluida: "ok", cancelada: "outline" };

function PgrAba({ empresa, setEmpresa }: PropsAba) {
  const { pode } = useAcesso();
  const act = useAction();
  const toast = useToast();
  const confirmar = useConfirmar();
  const { data: cat, error: erroCat, reload: recarregarCat } = useCatalogoOc();
  const { data, error, reload } = useData<Pgr>(empresa ? `/oc/empresas/${empresa}/pgr` : null);
  const [risco, setRisco] = useState<RiscoPgr | "novo" | null>(null);
  const [acao, setAcao] = useState<AcaoPgr | "nova" | null>(null);
  const edita = pode("pgr");
  const leva = pode("pgr") || pode("pcmso");
  const abre = pode("pgr") || pode("documentos_sst");
  const seletor = <EmpresaSelect value={empresa} onChange={setEmpresa} />;
  if (!empresa) return (
    <>
      <div className="sst-barra">{seletor}</div>
      <div className="card"><Vazio compacto cena="pgr-pcmso" titulo="Escolha a empresa">O inventário de riscos e o plano de ação do PGR são de cada empresa.</Vazio></div>
    </>
  );
  const aplicar = async () => {
    const vazio = data && data.riscos.length === 0 ? " O inventário está vazio: todas as funções ficam com ausência de risco." : "";
    if (!(await confirmar({ titulo: "Levar os riscos às funções?", confirmar: "Levar às funções", cancelar: "Agora não",
      texto: "Os riscos do inventário que pedem controle médico passam a ser os riscos de cada função exposta (as marcadas, ou todas do setor). "
        + "São eles que entram no ASO, na matriz de exames do PCMSO e no S-2240 do eSocial. Os riscos que as funções têm hoje são trocados por estes; "
        + `a função sem nenhum fica com “ausência de risco”.${vazio}` }))) return;
    const r = await act(() => api.post<{ ok: boolean; funcoes: number; com_risco: number }>(`/oc/empresas/${empresa}/pgr/aplicar`, {}));
    if (r) toast(`Riscos levados às funções: ${plural(r.funcoes, "função atualizada", "funções atualizadas")}, ${r.com_risco} com risco que pede controle médico.`);
  };
  const barra = (
    <div className="sst-barra">
      {seletor}
      <div className="sst-barra-a">
        {edita && <button type="button" className="btn" onClick={() => setRisco("novo")}><Plus size={16} />Novo risco</button>}
        {edita && <button type="button" className="btn" onClick={() => setAcao("nova")}><Plus size={16} />Nova ação</button>}
        {leva && <button type="button" className="btn" onClick={aplicar} disabled={!data}><Workflow size={16} />Levar os riscos às funções</button>}
        {abre && <button type="button" className="btn primary" onClick={() => abrirFolha(`/oc/empresas/${empresa}/pgr/documento`)}><FileText size={16} />Abrir o PGR</button>}
      </div>
    </div>
  );
  if ((error && !data) || (erroCat && !cat)) return <>{barra}<ErrorBox msg={error ?? erroCat ?? ""} retry={error ? reload : recarregarCat} /></>;
  if (!data || !cat) return <>{barra}<Loading /></>;
  const r = data.resumo;
  const altos = data.riscos.filter((x) => x.nivel.tom === "bad").length;
  const semNivel = data.riscos.filter((x) => x.nivel.pontos == null).length;
  return (
    <>
      {barra}
      <div className="kstrip">
        <Kpi lead label="Riscos no inventário" value={r.riscos} sub={!r.riscos ? "nenhum ainda" : semNivel ? `${semNivel} sem avaliação` : "todos avaliados"} />
        <Kpi label="Altos e críticos" value={altos} bad={altos > 0} sub="pedem medidas no curto prazo" />
        <Kpi label="Ações abertas" value={r.acoes_abertas} sub="planejadas ou em andamento" />
        <Kpi label="Ações atrasadas" value={r.acoes_atrasadas} bad={r.acoes_atrasadas > 0} sub="com o prazo vencido" />
      </div>
      <DocumentoDoPgr doc={data.documento} empresa={empresa} />
      <p className="note brand small" style={{ margin: 0 }}>
        Pela NR-1, o PGR é revisto a cada 2 anos (3 com sistema de gestão de SST certificado) e sempre que mudar o processo ou a organização do trabalho,
        houver acidente ou doença do trabalho, as medidas se mostrarem inadequadas, a lei mudar ou os trabalhadores ou a CIPA pedirem.
        Desde 26/05/2026, os fatores de risco psicossociais fazem parte do inventário.
      </p>

      <section className="card flush" aria-labelledby="inventario-h">
        <div className="sst-card-h">
          <div className="col"><h2 className="h3" id="inventario-h">Inventário de riscos</h2>
            <span className="small muted">Perigos, fontes, possíveis lesões, exposição, avaliação e o nível (probabilidade × severidade).</span></div>
          <span className="small muted">{plural(data.riscos.length, "risco", "riscos")}</span>
        </div>
        {data.riscos.length === 0 ? (
          <Vazio compacto cena="pgr-pcmso" titulo="Nenhum risco no inventário"
            acao={edita ? <button type="button" className="btn sm" onClick={() => setRisco("novo")}><Plus size={14} />Novo risco</button> : undefined}>
            Liste os perigos de cada setor: físicos, químicos, biológicos, ergonômicos, de acidente e os fatores psicossociais.
          </Vazio>
        ) : (
          <div className="table-scroll">
            <table className="t sst-t sst-cartoes">
              <thead><tr><th>Setor</th><th>Tipo</th><th>Perigo ou fator de risco</th><th>Fonte</th><th>Possíveis lesões</th><th>Funções</th><th>Exposição</th><th>Avaliação</th><th>Nível (P × S)</th></tr></thead>
              <tbody>
                {data.riscos.map((x) => (
                  <tr key={x.id} className={edita ? "click" : undefined} onClick={edita ? () => setRisco(x) : undefined}>
                    <td data-rotulo="Setor">{x.setor || <span className="faint">—</span>}</td>
                    <td data-rotulo="Tipo"><RiscoChip tipo={x.tipo}>{x.tipo_nome}</RiscoChip></td>
                    <td className="larga sst-cel-titulo">
                      {edita ? <button type="button" className="sst-abrir" onClick={(e) => { e.stopPropagation(); setRisco(x); }}>{x.agente}</button> : <b>{x.agente}</b>}
                      {x.controle_medico && x.tipo !== "ausencia" && <span className="tiny muted sst-sub">pede controle médico</span>}
                    </td>
                    <td className="media" data-rotulo="Fonte">{x.fonte || <span className="faint">—</span>}</td>
                    <td className="media" data-rotulo="Possíveis lesões">{x.lesoes || <span className="faint">—</span>}</td>
                    <td className="media" data-rotulo="Funções">{x.cargos_nomes.length ? x.cargos_nomes.join(", ") : x.setor_id ? <span className="muted">todas do setor</span> : <span className="faint">nenhuma</span>}</td>
                    <td data-rotulo="Exposição">{cat.exposicao[x.exposicao] ?? x.exposicao}</td>
                    <td className="media" data-rotulo="Avaliação">{x.medicao || (!x.limite && <span className="faint">—</span>)}{x.limite && <span className="tiny muted sst-sub">limite {x.limite}</span>}</td>
                    <td data-rotulo="Nível (P × S)">
                      <Chip tone={x.nivel.tom} dot={x.nivel.tom === "bad"}>{x.nivel.nivel}</Chip>
                      {x.nivel.pontos != null && <span className="tiny muted sst-sub num sst-junto">{x.probabilidade} × {x.severidade} = {x.nivel.pontos}</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="card flush" aria-labelledby="plano-h">
        <div className="sst-card-h">
          <div className="col"><h2 className="h3" id="plano-h">Plano de ação</h2>
            <span className="small muted">As medidas, na ordem da hierarquia de controle, com responsável, prazo e acompanhamento.</span></div>
          <span className="small muted">{plural(r.acoes_abertas, "ação aberta", "ações abertas")}</span>
        </div>
        {data.acoes.length === 0 ? (
          <Vazio compacto cena="pgr-pcmso" titulo="Nenhuma ação no plano"
            acao={edita ? <button type="button" className="btn sm" onClick={() => setAcao("nova")}><Plus size={14} />Nova ação</button> : undefined}>
            Para cada risco que pede melhoria: a medida, quem faz e até quando.
          </Vazio>
        ) : (
          <div className="table-scroll">
            <table className="t sst-t sst-cartoes">
              <thead><tr><th>Medida</th><th>Hierarquia</th><th>Risco</th><th>Responsável</th><th>Prazo</th><th>Situação</th></tr></thead>
              <tbody>
                {data.acoes.map((a) => (
                  <tr key={a.id} className={edita ? "click" : undefined} onClick={edita ? () => setAcao(a) : undefined}>
                    <td className="larga sst-cel-titulo">{edita ? <button type="button" className="sst-abrir" onClick={(e) => { e.stopPropagation(); setAcao(a); }}>{a.medida}</button> : <b>{a.medida}</b>}</td>
                    <td className="media" data-rotulo="Hierarquia">{a.hierarquia_nome}</td>
                    <td className="media" data-rotulo="Risco">{a.agente || <span className="faint">—</span>}</td>
                    <td data-rotulo="Responsável">{a.responsavel || <span className="faint">—</span>}</td>
                    <td className="num" data-rotulo="Prazo"><span className="sst-chips">{dataBr(a.prazo) || <span className="faint">sem prazo</span>}{a.atrasada && <Chip tone="bad" dot>Atrasada</Chip>}</span></td>
                    <td data-rotulo="Situação">
                      <Chip tone={TOM_ACAO[a.status] ?? "outline"}>{cat.status_acao[a.status] ?? a.status}</Chip>
                      {a.status === "concluida" && a.concluida_em && <span className="tiny muted sst-sub">em {dataBr(a.concluida_em)}</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {risco && <RiscoDrawer eid={empresa} risco={risco === "novo" ? null : risco} pgr={data} cat={cat} onClose={() => setRisco(null)} />}
      {acao && <AcaoDrawer eid={empresa} acao={acao === "nova" ? null : acao} pgr={data} cat={cat} onClose={() => setAcao(null)} />}
    </>
  );
}

/** The PGR document registered for the company (Documentos): when it was issued and until when it holds. */
function DocumentoDoPgr({ doc, empresa }: { doc: DocumentoSst | null; empresa: string }) {
  const link = `/sst?aba=documentos&empresa=${empresa}`;
  return (
    <div className="callout row wrap" style={{ justifyContent: "space-between", gap: "8px 14px" }}>
      <span className="row wrap" style={{ gap: "4px 8px" }}>
        <ShieldCheck size={16} aria-hidden />
        {doc ? <>
          <b>Documento do PGR</b>
          <span>{doc.emitido_em ? `emitido em ${dataBr(doc.emitido_em)}` : "sem data de emissão"}{doc.validade ? `, válido até ${dataBr(doc.validade)}` : ""}.</span>
          {doc.situacao === "vencido" ? <Chip tone="bad" dot>Vencido</Chip> : doc.situacao === "vencendo" ? <Chip tone="warn">Vence em breve</Chip>
            : doc.situacao === "vigente" ? <Chip tone="ok">Vigente</Chip> : null}
        </> : <span>Nenhum documento do PGR registrado. Registre a emissão para o Navid avisar quando for hora de revisar.</span>}
      </span>
      <a className="btn sm" href={link} onClick={onLink(link)}>{doc ? "Ver os documentos" : "Registrar o PGR"}</a>
    </div>
  );
}

/** One line of the inventory: the hazard, where it comes from, who is exposed, the evaluation and the level, which shows
 *  as the probability and the severity are chosen (the Navid's criterion, catalog.niveis). */
function RiscoDrawer({ eid, risco, pgr, cat, onClose }: { eid: string; risco: RiscoPgr | null; pgr: Pgr; cat: CatalogoOc; onClose: () => void }) {
  const act = useAction();
  const confirmar = useConfirmar();
  const idPicks = useId();
  const [inicial] = useState(() => ({
    tipo: (risco?.tipo ?? "") as TipoRisco | "", agente: risco?.agente ?? "", setor_id: risco?.setor_id ? String(risco.setor_id) : "", cargos: risco?.cargos ?? [],
    fonte: risco?.fonte ?? "", lesoes: risco?.lesoes ?? "", exposicao: risco?.exposicao || "habitual", medicao: risco?.medicao ?? "", limite: risco?.limite ?? "",
    medidas: risco?.medidas ?? "", probabilidade: risco?.probabilidade ? String(risco.probabilidade) : "", severidade: risco?.severidade ? String(risco.severidade) : "",
    controle_medico: risco ? risco.controle_medico : true, tabela24: risco?.tabela24 ?? "",
  }));
  const [f, setF] = useState(inicial);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  const mudarTipo = (tipo: TipoRisco) => setF((x) => ({ ...x, tipo, controle_medico: tipo === "ausencia" ? false : x.tipo === "ausencia" ? true : x.controle_medico }));
  const marcar = (id: number) => setF((x) => ({ ...x, cargos: x.cargos.includes(id) ? x.cargos.filter((c) => c !== id) : [...x.cargos, id] }));
  const p = Number(f.probabilidade), s = Number(f.severidade);
  const pontos = p && s ? p * s : 0;
  const nivel = pontos ? cat.niveis.find((n) => n.ate >= pontos) ?? cat.niveis[cat.niveis.length - 1] : null;
  const falta = !f.tipo ? "Escolha o tipo de risco." : !f.agente.trim() ? "Escreva o perigo ou fator de risco." : "";
  const sujo = JSON.stringify(f) !== JSON.stringify(inicial);
  const salvar = async () => {
    const corpo = {
      tipo: f.tipo, agente: f.agente.trim(), setor_id: f.setor_id ? Number(f.setor_id) : null, cargos: f.cargos, fonte: f.fonte.trim(), lesoes: f.lesoes.trim(),
      exposicao: f.exposicao, medicao: f.medicao.trim(), limite: f.limite.trim(), medidas: f.medidas.trim(),
      probabilidade: f.probabilidade ? Number(f.probabilidade) : null, severidade: f.severidade ? Number(f.severidade) : null,
      controle_medico: f.tipo !== "ausencia" && f.controle_medico, tabela24: f.tabela24.trim(),
    };
    const r = risco ? await act(() => api.patch(`/oc/pgr/riscos/${risco.id}`, corpo), "Risco atualizado. Para as funções receberem a mudança, leve os riscos às funções.")
      : await act(() => api.post(`/oc/empresas/${eid}/pgr/riscos`, corpo), "Risco incluído. Ao terminar o inventário, leve os riscos às funções.");
    if (r !== null) onClose();
  };
  const apagar = async () => {
    if (!risco || !(await confirmar({ titulo: `Tirar “${risco.agente}” do inventário?`, confirmar: "Tirar do inventário", cancelar: "Manter", perigo: true,
      texto: "As ações ligadas a ele continuam no plano, sem o risco. Nas funções, ele fica até você levar os riscos às funções de novo." }))) return;
    if (await act(() => api.del(`/oc/pgr/riscos/${risco.id}`), "Risco tirado do inventário.") !== null) onClose();
  };
  return (
    <Drawer title={risco ? risco.agente : "Novo risco"} onClose={onClose} sujo={sujo}
      sub={risco ? `${risco.tipo_nome}${risco.setor ? `, ${risco.setor}` : ""}` : "Um perigo ou fator de risco do inventário (NR-1), com a avaliação e as medidas."}
      footer={<>
        {falta && <span className="small muted" role="status" style={{ marginRight: "auto" }}>{falta}</span>}
        <button type="button" className="btn ghost" onClick={onClose}>Cancelar</button>
        <button type="button" className="btn primary" disabled={!!falta} onClick={salvar}>{risco ? "Salvar" : "Incluir no inventário"}</button>
      </>}>
      <div className="form">
        <Field label="Tipo" obrigatorio>
          <select className="input" value={f.tipo} onChange={(e) => mudarTipo(e.target.value as TipoRisco)}>
            <option value="" disabled>Escolha o tipo</option>
            {cat.tipos_risco.map((t) => <option key={t.chave} value={t.chave}>{t.nome}</option>)}
          </select>
        </Field>
        {f.tipo === "psicossocial" && (
          <div className="field">
            <span id={idPicks}>Fatores psicossociais comuns</span>
            <div className="sst-picks" role="group" aria-labelledby={idPicks}>
              {cat.psicossociais.map((x) => (
                <button key={x} type="button" className="sst-pick" aria-pressed={f.agente === x} onClick={() => set("agente", x)}>{x}</button>
              ))}
            </div>
            <span className="hint">Toque em um para preencher o fator abaixo e ajuste o texto se precisar.</span>
          </div>
        )}
        <Field label="Perigo ou fator de risco" obrigatorio hint="Ex.: ruído contínuo, poeira de sílica, levantamento de peso, metas excessivas.">
          <input className="input" value={f.agente} maxLength={200} onChange={(e) => set("agente", e.target.value)} />
        </Field>
        <div className="two">
          <Field label="Setor">
            <select className="input" value={f.setor_id} onChange={(e) => set("setor_id", e.target.value)}>
              <option value="">Sem setor</option>
              {pgr.setores.map((x) => <option key={x.id} value={String(x.id)}>{x.nome}</option>)}
            </select>
          </Field>
          <Field label="Exposição">
            <select className="input" value={f.exposicao} onChange={(e) => set("exposicao", e.target.value)}>
              {Object.entries(cat.exposicao).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </Field>
        </div>
        <fieldset className="sst-grupo">
          <legend>Funções expostas</legend>
          {pgr.cargos.length ? (
            <div className="sst-funcoes">
              {pgr.cargos.map((c) => <label key={c.id}><input type="checkbox" checked={f.cargos.includes(c.id)} onChange={() => marcar(c.id)} />{c.nome}</label>)}
            </div>
          ) : <span className="small muted">A empresa ainda não tem funções cadastradas. Elas ficam em Empresas, na empresa.</span>}
          <span className="hint">Sem nenhuma marcada, o risco vale para todas as funções do setor escolhido.</span>
        </fieldset>
        <Field label="Fonte ou circunstância" hint="De onde vem: a máquina, o processo, a tarefa.">
          <input className="input" value={f.fonte} maxLength={300} onChange={(e) => set("fonte", e.target.value)} />
        </Field>
        <Field label="Possíveis lesões ou agravos à saúde">
          <input className="input" value={f.lesoes} maxLength={300} onChange={(e) => set("lesoes", e.target.value)} />
        </Field>
        <div className="two">
          <Field label="Avaliação (medição)" hint="Ex.: 88 dB(A) na dosimetria de 8 h.">
            <input className="input" value={f.medicao} maxLength={200} onChange={(e) => set("medicao", e.target.value)} />
          </Field>
          <Field label="Limite de tolerância ou de ação">
            <input className="input" value={f.limite} maxLength={120} placeholder="Ex.: 85 dB(A)" onChange={(e) => set("limite", e.target.value)} />
          </Field>
        </div>
        <Field label="Medidas de prevenção já existentes">
          <textarea className="input" rows={3} value={f.medidas} maxLength={1500} onChange={(e) => set("medidas", e.target.value)} />
        </Field>
        <div className="two">
          <Field label="Probabilidade">
            <select className="input" value={f.probabilidade} onChange={(e) => set("probabilidade", e.target.value)}>
              <option value="">Sem avaliação</option>
              {Object.entries(cat.probabilidade).map(([k, l]) => <option key={k} value={k}>{k} · {l}</option>)}
            </select>
          </Field>
          <Field label="Severidade">
            <select className="input" value={f.severidade} onChange={(e) => set("severidade", e.target.value)}>
              <option value="">Sem avaliação</option>
              {Object.entries(cat.severidade).map(([k, l]) => <option key={k} value={k}>{k} · {l}</option>)}
            </select>
          </Field>
        </div>
        <div className="sst-nivel" aria-live="polite">
          {nivel ? <>
            <span className="row"><Chip tone={nivel.tom} dot={nivel.tom === "bad"}>Nível {nivel.nome.toLowerCase()}</Chip><span className="num">P × S = {p} × {s} = {pontos}</span></span>
            <span>{nivel.acao}</span>
          </> : <span className="muted">Escolha a probabilidade e a severidade para ver o nível do risco.</span>}
          <span className="tiny muted">Critério do Navid, escrito no documento do PGR: {cat.niveis.map((n, i) => (i > 0 && i === cat.niveis.length - 1
            ? `acima de ${cat.niveis[i - 1].ate}, ${n.nome.toLowerCase()}` : `até ${n.ate}, ${n.nome.toLowerCase()}`)).join("; ")}.</span>
        </div>
        <label className="sst-interruptor">
          <input type="checkbox" role="switch" className="switch" checked={f.tipo !== "ausencia" && f.controle_medico} disabled={f.tipo === "ausencia"}
            onChange={(e) => set("controle_medico", e.target.checked)} />
          <span className="col"><span>Pede controle médico (entra no PCMSO)</span>
            <span className="tiny muted">Ao levar os riscos às funções, só os que pedem controle médico vão para o ASO, a matriz de exames do PCMSO e o S-2240.</span></span>
        </label>
        <Field label="Código do agente no eSocial (Tabela 24)" hint="Vai no S-2240. Ex.: 02.01.001 para ruído; sem agente nocivo, 09.01.001.">
          <input className="input" value={f.tabela24} maxLength={12} placeholder={f.tipo === "ausencia" ? "09.01.001" : "00.00.000"} style={{ maxWidth: 200 }}
            onChange={(e) => set("tabela24", e.target.value.replace(/[^\d.]/g, ""))} />
        </Field>
        {risco && <div className="sst-zona"><button type="button" className="btn sm ghost danger" onClick={apagar}>Tirar este risco do inventário</button></div>}
      </div>
    </Drawer>
  );
}

/** One measure of the action plan: what, by which level of the hierarchy of control, for which risk, who and until when. */
function AcaoDrawer({ eid, acao, pgr, cat, onClose }: { eid: string; acao: AcaoPgr | null; pgr: Pgr; cat: CatalogoOc; onClose: () => void }) {
  const act = useAction();
  const confirmar = useConfirmar();
  const [inicial] = useState(() => ({
    medida: acao?.medida ?? "", hierarquia: acao?.hierarquia || "administrativa", risco_id: acao?.risco_id ? String(acao.risco_id) : "",
    responsavel: acao?.responsavel ?? "", prazo: acao?.prazo ?? "", status: acao?.status || "planejada", acompanhamento: acao?.acompanhamento ?? "",
  }));
  const [f, setF] = useState(inicial);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  const falta = f.medida.trim().length < 3 ? "Escreva a medida." : "";
  const sujo = JSON.stringify(f) !== JSON.stringify(inicial);
  const salvar = async () => {
    const corpo = { medida: f.medida.trim(), hierarquia: f.hierarquia, risco_id: f.risco_id ? Number(f.risco_id) : null, responsavel: f.responsavel.trim(),
      prazo: f.prazo || null, status: f.status, acompanhamento: f.acompanhamento.trim() };
    const r = acao ? await act(() => api.patch(`/oc/pgr/acoes/${acao.id}`, corpo), "Ação atualizada.")
      : await act(() => api.post(`/oc/empresas/${eid}/pgr/acoes`, corpo), "Ação incluída no plano.");
    if (r !== null) onClose();
  };
  const apagar = async () => {
    if (!acao || !(await confirmar({ titulo: "Tirar esta ação do plano?", confirmar: "Tirar do plano", cancelar: "Manter", perigo: true,
      texto: `“${acao.medida}”. Não dá para desfazer; se a ação só não vai mais acontecer, marque a situação como cancelada.` }))) return;
    if (await act(() => api.del(`/oc/pgr/acoes/${acao.id}`), "Ação tirada do plano.") !== null) onClose();
  };
  return (
    <Drawer title={acao ? "Ação do plano" : "Nova ação"} onClose={onClose} sujo={sujo}
      sub={acao ? acao.medida : "Uma medida do plano de ação do PGR, com responsável e prazo."}
      footer={<>
        {falta && <span className="small muted" role="status" style={{ marginRight: "auto" }}>{falta}</span>}
        <button type="button" className="btn ghost" onClick={onClose}>Cancelar</button>
        <button type="button" className="btn primary" disabled={!!falta} onClick={salvar}>{acao ? "Salvar" : "Incluir no plano"}</button>
      </>}>
      <div className="form">
        <Field label="Medida" obrigatorio hint="O que será feito, de um jeito que dê para conferir depois.">
          <textarea className="input" rows={3} value={f.medida} maxLength={600} onChange={(e) => set("medida", e.target.value)} />
        </Field>
        <Field label="Hierarquia de controle" hint="Na ordem de preferência: eliminar, substituir, engenharia e proteção coletiva, administrativa e, por último, EPI.">
          <select className="input" value={f.hierarquia} onChange={(e) => set("hierarquia", e.target.value)}>
            {Object.entries(cat.hierarquia).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </Field>
        <Field label="Risco do inventário">
          <select className="input" value={f.risco_id} onChange={(e) => set("risco_id", e.target.value)}>
            <option value="">Nenhum em especial</option>
            {pgr.riscos.map((x) => <option key={x.id} value={String(x.id)}>{x.agente}{x.setor ? ` (${x.setor})` : ""}</option>)}
          </select>
        </Field>
        <div className="two">
          <Field label="Responsável"><input className="input" value={f.responsavel} maxLength={120} onChange={(e) => set("responsavel", e.target.value)} /></Field>
          <Field label="Prazo"><input className="input" type="date" value={f.prazo} onChange={(e) => set("prazo", e.target.value)} /></Field>
        </div>
        <Field label="Situação" hint={f.status === "concluida" && acao?.status !== "concluida" ? "O Navid guarda a data de hoje como a da conclusão." : undefined}>
          <select className="input" value={f.status} onChange={(e) => set("status", e.target.value)}>
            {Object.entries(cat.status_acao).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </Field>
        <Field label="Acompanhamento" hint="O que foi feito, quando foi conferido e se funcionou.">
          <textarea className="input" rows={3} value={f.acompanhamento} maxLength={1000} onChange={(e) => set("acompanhamento", e.target.value)} />
        </Field>
        {acao && <div className="sst-zona"><button type="button" className="btn sm ghost danger" onClick={apagar}>Tirar esta ação do plano</button></div>}
      </div>
    </Drawer>
  );
}

/* ================================================================ PCMSO: the document, the year's plan and the report */
interface Planejamento { ano: number; meses: { mes: number; exames: Record<string, number>; total: number }[] }
interface PeriodoRelatorio {
  inicio: string; fim: string; clinicos: number; por_tipo: Record<string, number>; inaptos: number; complementares: Record<string, number>;
  complementares_total: number; alterados: Record<string, { total: number; por_setor: Record<string, number>; realizados: number }>;
  cats: { total: number; por_tipo: Record<string, number>; com_afastamento: number; obitos: number };
}
interface Relatorio { empresa: string; atual: PeriodoRelatorio; anterior: PeriodoRelatorio; ativos: number; simplificado: boolean; nota: string }

function PcmsoAba({ empresa, setEmpresa, hoje }: PropsAba & { hoje: string }) {
  const seletor = <div className="sst-barra"><EmpresaSelect value={empresa} onChange={setEmpresa} /></div>;
  if (!empresa) return (
    <>
      {seletor}
      <div className="card"><Vazio compacto cena="pgr-pcmso" titulo="Escolha a empresa">O documento do PCMSO, o planejamento do ano e o relatório analítico são de cada empresa.</Vazio></div>
    </>
  );
  const matriz = `/empresas/${empresa}?aba=pcmso`;
  return (
    <>
      {seletor}
      <section className="card col" style={{ gap: 12 }} aria-labelledby="pcmso-doc-h">
        <div className="sst-titulo">
          <div className="col"><h2 className="h3" id="pcmso-doc-h">Documento do PCMSO</h2>
            <span className="small muted">Os riscos e os exames de cada função, a periodicidade, o planejamento do ano e o médico responsável, pronto para imprimir.</span></div>
          <div className="row wrap" style={{ gap: 8 }}>
            <a className="btn" href={`/sst?aba=elaborar&empresa=${empresa}`} onClick={onLink(`/sst?aba=elaborar&empresa=${empresa}`)}><PenLine size={16} />Elaborar e emitir</a>
            <button type="button" className="btn primary" onClick={() => abrirFolha(`/oc/empresas/${empresa}/pcmso/documento`)}><FileText size={16} />Abrir o documento do PCMSO</button>
          </div>
        </div>
        <a className="small" href={matriz} onClick={onLink(matriz)}>A matriz de exames de cada função fica na empresa, aba PCMSO <ArrowRight size={13} aria-hidden /></a>
      </section>
      <PlanejamentoAno key={`p${empresa}`} eid={empresa} hoje={hoje} />
      <RelatorioAnalitico key={`r${empresa}`} eid={empresa} hoje={hoje} />
    </>
  );
}

/** The exams due in each month of a year, by today's due dates (app/sst.planejamento). */
function PlanejamentoAno({ eid, hoje }: { eid: string; hoje: string }) {
  const atual = Number(hoje.slice(0, 4));
  const [ano, setAno] = useState(atual);
  const { data, error, reload } = useData<Planejamento>(`/oc/empresas/${eid}/pcmso/planejamento?ano=${ano}`, 0, true);
  const meses = data?.meses ?? [];
  const max = Math.max(1, ...meses.map((m) => m.total));
  const total = meses.reduce((s, m) => s + m.total, 0);
  return (
    <section className="card col" style={{ gap: 12 }} aria-labelledby="plan-h">
      <div className="sst-titulo">
        <div className="col"><h2 className="h3" id="plan-h">Planejamento do ano</h2>
          <span className="small muted">Os exames que vencem em cada mês, pelos vencimentos de hoje: o clínico e os complementares de quem está ativo.</span></div>
        <div className="sst-ano" role="group" aria-label="Ano do planejamento">
          <button type="button" className="icon-btn" aria-label="Ano anterior" disabled={ano <= atual - 1} onClick={() => setAno(ano - 1)}><ChevronLeft size={18} /></button>
          <b aria-live="polite">{ano}</b>
          <button type="button" className="icon-btn" aria-label="Próximo ano" disabled={ano >= atual + 2} onClick={() => setAno(ano + 1)}><ChevronRight size={18} /></button>
        </div>
      </div>
      {error && !data ? <ErrorBox msg={error} retry={reload} /> : !data ? <Loading /> : (
        <div className="col" style={{ gap: 10, opacity: data.ano !== ano ? 0.55 : 1, transition: "opacity .15s" }} aria-busy={data.ano !== ano}>
          {total === 0 ? (
            <Vazio compacto cena="convocacao" titulo={`Nenhum exame previsto em ${data.ano}`}>
              Os exames entram aqui quando a empresa tem colaboradores ativos com função e a função tem a matriz de exames do PCMSO.
            </Vazio>
          ) : <>
            <p className="small"><b className="num">{plural(total, "exame previsto", "exames previstos")}</b> em {data.ano}.</p>
            <ol className="sst-meses">
              {meses.map((m) => {
                const exames = Object.entries(m.exames).sort((a, b) => b[1] - a[1]);
                return (
                  <li key={m.mes} className={m.total ? undefined : "vazio-mes"}>
                    <span className="mes">{cap(MESES_LONGOS[m.mes - 1])}</span>
                    <span className="trilho" aria-hidden><i style={{ width: `${(m.total / max) * 100}%` }} /></span>
                    <span className="n">{m.total}<span className="sr-only"> {m.total === 1 ? "exame" : "exames"}</span></span>
                    {exames.length > 0 && <span className="exames">{exames.map(([n, k]) => `${n} (${k})`).join(", ")}</span>}
                  </li>
                );
              })}
            </ol>
          </>}
        </div>
      )}
    </section>
  );
}

const TIPO_ACIDENTE: Record<string, string> = { tipico: "Típico", trajeto: "Trajeto", doenca: "Doença do trabalho" };
const variacao = (a: number, b: number) => (a === b ? "=" : a > b ? `+${a - b}` : `${a - b}`);
const uniao = (a: Record<string, number>, b: Record<string, number>) => [...new Set([...Object.keys(a), ...Object.keys(b)])]
  .sort((x, y) => (a[y] ?? 0) - (a[x] ?? 0) || x.localeCompare(y));

/** The PCMSO's analytic report (NR-7, 7.6.2), item by item, against the previous period of the same length. */
function RelatorioAnalitico({ eid, hoje }: { eid: string; hoje: string }) {
  const inicio12 = somaDias(hoje, -364);
  const [de, setDe] = useState(inicio12);
  const [ate, setAte] = useState(hoje);
  const dia = /^\d{4}-\d{2}-\d{2}$/;
  const valido = dia.test(de) && dia.test(ate) && de <= ate;
  const { data, error, reload } = useData<Relatorio>(valido ? `/oc/empresas/${eid}/pcmso/relatorio?inicio=${de}&fim=${ate}` : null, 0, true);
  const antigo = !!data && (data.atual.inicio !== de || data.atual.fim !== ate);
  return (
    <section className="card col" style={{ gap: 16 }} aria-labelledby="rel-h">
      <div className="sst-titulo">
        <div className="col"><h2 className="h3" id="rel-h">Relatório analítico</h2>
          <span className="small muted">NR-7, item 7.6.2: o que aconteceu no período, comparado com o período anterior do mesmo tamanho.</span></div>
        <button type="button" className="btn" disabled={!valido}
          onClick={() => abrirFolha(`/oc/empresas/${eid}/pcmso/relatorio/folha?inicio=${de}&fim=${ate}`)}><Printer size={16} />Imprimir relatório</button>
      </div>
      <div className="sst-periodo">
        <Field label="De"><input className="input" type="date" value={de} max={ate || undefined} onChange={(e) => setDe(e.target.value)} /></Field>
        <Field label="Até"><input className="input" type="date" value={ate} min={de || undefined} onChange={(e) => setAte(e.target.value)} /></Field>
        {(de !== inicio12 || ate !== hoje) && <button type="button" className="btn sm ghost" onClick={() => { setDe(inicio12); setAte(hoje); }}>Últimos 12 meses</button>}
      </div>
      {!valido ? <p className="small sst-erro" role="alert">Escolha o período: a data inicial vem antes da final.</p>
        : error && !data ? <ErrorBox msg={error} retry={reload} />
          : !data ? <Loading />
            : <div style={{ opacity: antigo ? 0.55 : 1, transition: "opacity .15s" }} aria-busy={antigo}><ConteudoRelatorio r={data} /></div>}
    </section>
  );
}

function ConteudoRelatorio({ r }: { r: Relatorio }) {
  const a = r.atual, b = r.anterior;
  const tipos = uniao(a.por_tipo, b.por_tipo);
  const compl = uniao(a.complementares, b.complementares);
  const alterados = Object.entries(a.alterados).sort((x, y) => y[1].total - x[1].total);
  const cabeca = (primeira: string) => (
    <thead><tr><th>{primeira}</th><th className="r">Neste período</th><th className="r">Período anterior</th><th className="r">Variação</th></tr></thead>
  );
  const catsTipo = Object.entries(a.cats.por_tipo).map(([k, n]) => `${TIPO_ACIDENTE[k] ?? k}: ${n}`).join(", ");
  return (
    <div className="sst-rel">
      <p className="note brand small" style={{ margin: 0 }}>{r.nota}</p>
      <p className="small muted">
        {plural(r.ativos, "colaborador ativo", "colaboradores ativos")}. Período anterior, para a comparação: {dataBr(b.inicio)} a {dataBr(b.fim)}.
      </p>
      <section aria-labelledby="rel-a">
        <h3 id="rel-a">a) Exames clínicos</h3>
        {tipos.length === 0 ? <p className="small muted">Nenhum exame clínico concluído neste período nem no anterior.</p> : <>
          <div className="table-scroll"><table className="t sst-t">
            {cabeca("Tipo")}
            <tbody>{tipos.map((k) => (
              <tr key={k}><td>{k}</td><td className="r num">{a.por_tipo[k] ?? 0}</td><td className="r num">{b.por_tipo[k] ?? 0}</td><td className="r num">{variacao(a.por_tipo[k] ?? 0, b.por_tipo[k] ?? 0)}</td></tr>
            ))}</tbody>
            <tfoot><tr><td>Total</td><td className="r num">{a.clinicos}</td><td className="r num">{b.clinicos}</td><td className="r num">{variacao(a.clinicos, b.clinicos)}</td></tr></tfoot>
          </table></div>
          <p className="small muted">Inaptos: {a.inaptos} (no período anterior, {b.inaptos}).</p>
        </>}
      </section>
      <section aria-labelledby="rel-b">
        <h3 id="rel-b">b) Exames complementares</h3>
        {compl.length === 0 ? <p className="small muted">Nenhum exame complementar realizado neste período nem no anterior.</p> : (
          <div className="table-scroll"><table className="t sst-t">
            {cabeca("Exame")}
            <tbody>{compl.map((k) => (
              <tr key={k}><td>{k}</td><td className="r num">{a.complementares[k] ?? 0}</td><td className="r num">{b.complementares[k] ?? 0}</td>
                <td className="r num">{variacao(a.complementares[k] ?? 0, b.complementares[k] ?? 0)}</td></tr>
            ))}</tbody>
            <tfoot><tr><td>Total</td><td className="r num">{a.complementares_total}</td><td className="r num">{b.complementares_total}</td>
              <td className="r num">{variacao(a.complementares_total, b.complementares_total)}</td></tr></tfoot>
          </table></div>
        )}
      </section>
      <section aria-labelledby="rel-c">
        <h3 id="rel-c">c) Resultados alterados por exame e setor</h3>
        {alterados.length === 0 ? <p className="small muted">Nenhum resultado alterado neste período.</p> : (
          <div className="table-scroll"><table className="t sst-t">
            <thead><tr><th>Exame</th><th className="r">Realizados</th><th className="r">Alterados</th><th className="r">%</th><th>Por setor ou função</th></tr></thead>
            <tbody>{alterados.map(([k, v]) => (
              <tr key={k}>
                <td>{k}</td><td className="r num">{v.realizados}</td><td className="r num">{v.total}</td>
                <td className="r num">{v.realizados ? `${Math.round((100 * v.total) / v.realizados)}%` : "—"}</td>
                <td className="media">{Object.entries(v.por_setor).sort((x, y) => y[1] - x[1]).map(([s, n]) => `${s}: ${n}`).join("; ")}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </section>
      <section aria-labelledby="rel-d">
        <h3 id="rel-d">d) Doenças relacionadas ao trabalho</h3>
        <p className="small">A incidência e a prevalência vêm do prontuário, pelo(a) médico(a) responsável, e das CAT de doença do trabalho (abaixo).
          {a.cats.por_tipo.doenca ? ` Neste período: ${plural(a.cats.por_tipo.doenca, "CAT de doença do trabalho", "CAT de doença do trabalho")}.` : ""}</p>
      </section>
      <section aria-labelledby="rel-e">
        <h3 id="rel-e">e) CAT emitidas</h3>
        <div className="sst-dados">
          <Dado rotulo="No período">{`${a.cats.total} (antes ${b.cats.total})`}</Dado>
          <Dado rotulo="Com afastamento">{String(a.cats.com_afastamento)}</Dado>
          <Dado rotulo="Óbitos">{String(a.cats.obitos)}</Dado>
          <Dado rotulo="Por tipo">{catsTipo}</Dado>
        </div>
      </section>
      <section aria-labelledby="rel-f">
        <h3 id="rel-f">f) Comparação com o período anterior</h3>
        <p className="small">
          Exames clínicos: {a.clinicos} (antes {b.clinicos}); complementares: {a.complementares_total} (antes {b.complementares_total}); inaptos: {a.inaptos} (antes {b.inaptos});
          CAT: {a.cats.total} (antes {b.cats.total}). A discussão fica no relatório impresso, para o(a) médico(a) escrever e apresentar.
        </p>
      </section>
    </div>
  );
}

/* ================================================================ CAT */
interface ClinicoCat { cid?: string; diagnostico?: string; medico?: string; crm?: string; data_atendimento?: string }
interface CatLinha {
  id: number; empresa_id: number; empresa: string; trabalhador_id: number; trabalhador: string; data_acidente: string; hora: string; tipo: string; tipo_cat: string;
  local: string; descricao: string; parte_corpo: string; agente_causador: string; afastamento: boolean; obito: boolean; numero: string; emitida_em: string | null;
  clinico: ClinicoCat | null;
}
const TIPOS_ACIDENTE = [["tipico", "Típico"], ["trajeto", "Trajeto"], ["doenca", "Doença do trabalho"]] as const;
const TIPOS_CAT = [["inicial", "Inicial"], ["reabertura", "Reabertura"], ["obito", "Comunicação de óbito"]] as const;
const nomeTipoCat = (k: string) => TIPOS_CAT.find(([c]) => c === k)?.[1] ?? k;

/** Who may register a CAT (app/sst.nova_cat). */
const registraCat = (pode: Pode) => pode("documentos_sst") || pode("esocial") || pode("exame_clinico");

function CatAba({ empresa, setEmpresa, hoje }: PropsAba & { hoje: string }) {
  const { pode } = useAcesso();
  const caminho = `/oc/cats${empresa ? `?empresa_id=${empresa}` : ""}`;
  const { data, error, reload } = useData<{ cats: CatLinha[] }>(caminho, 0, true);
  const antigo = useAntigo(caminho, data);
  const [aberta, setAberta] = useState<CatLinha | "nova" | null>(null);
  const nova = registraCat(pode) ? <button type="button" className="btn primary" onClick={() => setAberta("nova")}><Plus size={16} />Registrar CAT</button> : null;
  const barra = (
    <div className="sst-barra">
      <EmpresaSelect todas value={empresa} onChange={setEmpresa} />
      {nova && <div className="sst-barra-a">{nova}</div>}
    </div>
  );
  const dica = (
    <p className="small muted">
      Ao registrar a CAT, o S-2210 entra na fila do eSocial com o prazo: até o primeiro dia útil seguinte ao acidente; no óbito, de imediato.
      {pode("esocial") && <> <a href="/esocial" onClick={onLink("/esocial")}>Abrir a fila do eSocial</a>.</>}
    </p>
  );
  if (error && (!data || antigo)) return <>{barra}<ErrorBox msg={error} retry={reload} /></>;
  if (!data) return <>{barra}<Loading /></>;
  return (
    <>
      {barra}
      <section className="card flush" aria-labelledby="cats-h" aria-busy={antigo} style={esmaecer(antigo)}>
        <div className="sst-card-h">
          <h2 className="h3" id="cats-h">Comunicações de acidente de trabalho</h2>
          <span className="small muted">{plural(data.cats.length, "CAT registrada", "CAT registradas")}</span>
        </div>
        {data.cats.length === 0 ? (
          <Vazio compacto cena="tudo-em-dia" titulo="Nenhuma CAT registrada" acao={nova}>
            Que continue assim. Num acidente ou doença do trabalho, registre aqui a CAT do colaborador.
          </Vazio>
        ) : (
          <div className="table-scroll">
            <table className="t sst-t sst-cartoes">
              <thead><tr><th>Data</th><th>Colaborador</th>{!empresa && <th>Empresa</th>}<th>Tipo</th><th>Tipo de CAT</th><th>Afastamento</th><th>Óbito</th></tr></thead>
              <tbody>
                {data.cats.map((c) => (
                  <tr key={c.id} className="click" onClick={() => setAberta(c)}>
                    <td className="num" data-rotulo="Data">{dataBr(c.data_acidente)}{c.hora && <span className="tiny muted sst-sub">às {c.hora}</span>}</td>
                    <td className="media sst-cel-titulo"><button type="button" className="sst-abrir" onClick={(e) => { e.stopPropagation(); setAberta(c); }}>{c.trabalhador}</button></td>
                    {!empresa && <td className="media" data-rotulo="Empresa">{c.empresa}</td>}
                    <td data-rotulo="Tipo">{TIPO_ACIDENTE[c.tipo] ?? c.tipo}</td>
                    <td data-rotulo="Tipo de CAT">{nomeTipoCat(c.tipo_cat)}</td>
                    <td data-rotulo="Afastamento">{c.afastamento ? "Sim" : "Não"}</td>
                    <td data-rotulo="Óbito">{c.obito ? <Chip tone="bad" dot>Óbito</Chip> : <span className="faint">—</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {dica}
      {aberta && <CatDrawer cat={aberta === "nova" ? null : aberta} hoje={hoje} onClose={() => setAberta(null)} />}
    </>
  );
}

/** A CAT: the worker, the accident and, for whoever has clinical access, the clinical part (CID, diagnosis), which the
 *  others never see nor send. */
function CatDrawer({ cat, hoje, onClose }: { cat: CatLinha | null; hoje: string; onClose: () => void }) {
  const { pode } = useAcesso();
  const act = useAction();
  const toast = useToast();
  const confirmar = useConfirmar();
  const edita = registraCat(pode);
  const clinico = pode("exame_clinico");
  const apaga = pode("documentos_sst") || pode("esocial");
  const [trab, setTrab] = useState<TrabalhadorLinha | null>(null);
  const [inicial] = useState(() => ({
    data_acidente: cat?.data_acidente ?? hoje, hora: cat?.hora ?? "", tipo: cat?.tipo ?? "tipico", tipo_cat: cat?.tipo_cat ?? "inicial", local: cat?.local ?? "",
    descricao: cat?.descricao ?? "", parte_corpo: cat?.parte_corpo ?? "", agente_causador: cat?.agente_causador ?? "", afastamento: cat?.afastamento ?? false,
    obito: cat?.obito ?? false, numero: cat?.numero ?? "", emitida_em: cat?.emitida_em ?? "",
    cid: cat?.clinico?.cid ?? "", diagnostico: cat?.clinico?.diagnostico ?? "", medico: cat?.clinico?.medico ?? "", crm: cat?.clinico?.crm ?? "",
    data_atendimento: cat?.clinico?.data_atendimento ?? "",
  }));
  const [f, setF] = useState(inicial);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  const obito = f.obito || f.tipo_cat === "obito";
  const falta = !cat && !trab ? "Escolha o colaborador." : !f.data_acidente ? "Escolha a data do acidente." : f.data_acidente > hoje ? "A data do acidente vai até hoje." : "";
  const sujo = edita && (!!trab || JSON.stringify(f) !== JSON.stringify(inicial));
  const salvar = async () => {
    const corpo: Record<string, unknown> = {
      data_acidente: f.data_acidente, hora: f.hora, tipo: f.tipo, tipo_cat: f.tipo_cat, local: f.local.trim(), descricao: f.descricao.trim(),
      parte_corpo: f.parte_corpo.trim(), agente_causador: f.agente_causador.trim(), afastamento: f.afastamento, obito, numero: f.numero.trim(),
      emitida_em: f.emitida_em || null,
    };
    // the clinical part goes only from whoever may write it: the server refuses it from anyone else
    if (clinico) corpo.clinico = { cid: f.cid.trim(), diagnostico: f.diagnostico.trim(), medico: f.medico.trim(), crm: f.crm.trim(), data_atendimento: f.data_atendimento };
    if (cat) {
      if (await act(() => api.patch(`/oc/cats/${cat.id}`, corpo), "CAT atualizada.") !== null) onClose();
      return;
    }
    if (!trab || await act(() => api.post("/oc/cats", { ...corpo, trabalhador_id: trab.id })) === null) return;
    onClose();
    toast("CAT registrada.", false, pode("esocial") ? { rotulo: "Ver no eSocial", fazer: () => navigate("/esocial") } : undefined);
  };
  const apagar = async () => {
    if (!cat || !(await confirmar({ titulo: "Apagar esta CAT?", confirmar: "Apagar a CAT", cancelar: "Manter", perigo: true,
      texto: "Só para uma CAT registrada por engano. O S-2210 ainda pendente sai da fila do eSocial; um já enviado continua lá. Não dá para desfazer." }))) return;
    if (await act(() => api.del(`/oc/cats/${cat.id}`), "CAT apagada.") !== null) onClose();
  };
  return (
    <Drawer title={cat ? `CAT de ${cat.trabalhador}` : "Registrar CAT"} onClose={onClose} sujo={sujo}
      sub={cat ? `${cat.empresa}, acidente em ${dataBr(cat.data_acidente)}` : "Comunicação de acidente de trabalho: o S-2210 vai para a fila do eSocial com o prazo."}
      footer={edita ? <>
        {falta && <span className="small muted" role="status" style={{ marginRight: "auto" }}>{falta}</span>}
        <button type="button" className="btn ghost" onClick={onClose}>Cancelar</button>
        <button type="button" className="btn primary" disabled={!!falta} onClick={salvar}>{cat ? "Salvar" : "Registrar CAT"}</button>
      </> : <button type="button" className="btn" onClick={onClose}>Fechar</button>}>
      <fieldset className="form sst-form" disabled={!edita}>
        {cat ? <Dado rotulo="Colaborador">{`${cat.trabalhador} · ${cat.empresa}`}</Dado> : <EscolherColaborador valor={trab} onChange={setTrab} />}
        <div className="two">
          <Field label="Data do acidente" obrigatorio><input className="input" type="date" value={f.data_acidente} max={hoje} onChange={(e) => set("data_acidente", e.target.value)} /></Field>
          <Field label="Hora"><input className="input" type="time" value={f.hora} onChange={(e) => set("hora", e.target.value)} /></Field>
        </div>
        <div className="two">
          <Field label="Tipo de acidente">
            <select className="input" value={f.tipo} onChange={(e) => set("tipo", e.target.value)}>
              {TIPOS_ACIDENTE.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </Field>
          <Field label="Tipo de CAT">
            <select className="input" value={f.tipo_cat} onChange={(e) => { const v = e.target.value; setF((x) => ({ ...x, tipo_cat: v, obito: v === "obito" || x.obito })); }}>
              {TIPOS_CAT.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </Field>
        </div>
        <Field label="Local do acidente" hint="Ex.: setor de prensas; via pública, no trajeto para casa.">
          <input className="input" value={f.local} maxLength={200} onChange={(e) => set("local", e.target.value)} />
        </Field>
        <Field label="Descrição" hint="O que aconteceu, como e com o quê.">
          <textarea className="input" rows={3} value={f.descricao} maxLength={2000} onChange={(e) => set("descricao", e.target.value)} />
        </Field>
        <div className="two">
          <Field label="Parte do corpo atingida"><input className="input" value={f.parte_corpo} maxLength={120} onChange={(e) => set("parte_corpo", e.target.value)} /></Field>
          <Field label="Agente causador"><input className="input" value={f.agente_causador} maxLength={160} onChange={(e) => set("agente_causador", e.target.value)} /></Field>
        </div>
        <label className="sst-interruptor">
          <input type="checkbox" role="switch" className="switch" checked={f.afastamento} onChange={(e) => set("afastamento", e.target.checked)} />
          <span>Houve afastamento</span>
        </label>
        <label className="sst-interruptor">
          <input type="checkbox" role="switch" className="switch" checked={obito} disabled={f.tipo_cat === "obito"} onChange={(e) => set("obito", e.target.checked)} />
          <span className="col"><span>Óbito</span><span className="tiny muted">No óbito, o S-2210 vence de imediato.</span></span>
        </label>
        <div className="two">
          <Field label="Número da CAT" hint="Depois de emitida."><input className="input" value={f.numero} maxLength={40} onChange={(e) => set("numero", e.target.value)} /></Field>
          <Field label="Emitida em"><input className="input" type="date" value={f.emitida_em} max={hoje} onChange={(e) => set("emitida_em", e.target.value)} /></Field>
        </div>
        {clinico && (
          <div className="sst-secao-form">
            <h3><Stethoscope size={16} aria-hidden />Parte clínica</h3>
            <p className="tiny muted">Só quem tem acesso clínico vê e muda o CID e o diagnóstico.</p>
            <div className="two">
              <Field label="CID"><input className="input" value={f.cid} maxLength={12} placeholder="Ex.: S61.0" onChange={(e) => set("cid", e.target.value.toUpperCase())} /></Field>
              <Field label="Data do atendimento"><input className="input" type="date" value={f.data_atendimento} max={hoje} onChange={(e) => set("data_atendimento", e.target.value)} /></Field>
            </div>
            <Field label="Diagnóstico"><input className="input" value={f.diagnostico} maxLength={200} onChange={(e) => set("diagnostico", e.target.value)} /></Field>
            <div className="two">
              <Field label="Médico(a) que atendeu"><input className="input" value={f.medico} maxLength={200} onChange={(e) => set("medico", e.target.value)} /></Field>
              <Field label="CRM"><input className="input" value={f.crm} maxLength={20} onChange={(e) => set("crm", e.target.value)} /></Field>
            </div>
          </div>
        )}
      </fieldset>
      {cat && apaga && (
        <div className="sst-zona">
          <button type="button" className="btn sm ghost danger" onClick={apagar}>Apagar esta CAT</button>
          <span className="tiny muted">Só para uma CAT registrada por engano.</span>
        </div>
      )}
    </Drawer>
  );
}

/** The worker of a new CAT: a search by name, registration or CPF among the active workers of every company. */
function EscolherColaborador({ valor, onChange }: { valor: TrabalhadorLinha | null; onChange: (t: TrabalhadorLinha | null) => void }) {
  const id = useId();
  const [q, setQ] = useState("");
  const [termo, setTermo] = useState("");
  useEffect(() => { const t = window.setTimeout(() => setTermo(q.trim()), 300); return () => window.clearTimeout(t); }, [q]);
  const busca = termo.length >= 2 ? `/oc/trabalhadores?busca=${encodeURIComponent(termo)}` : null;
  const { data, error } = useData<{ trabalhadores: TrabalhadorLinha[] }>(busca, 0, true);
  const detalhe = (t: TrabalhadorLinha) => [t.empresa, t.cargo, t.cpf_fmt && `CPF ${t.cpf_fmt}`].filter(Boolean).join(" · ");
  if (valor) return (
    <div className="field">
      <span>Colaborador</span>
      <div className="sst-escolhido">
        <span className="col"><b>{valor.nome}</b><span className="tiny muted">{detalhe(valor)}</span></span>
        <button type="button" className="btn sm" onClick={() => onChange(null)}>Trocar</button>
      </div>
    </div>
  );
  const lista = busca ? data?.trabalhadores ?? null : null;
  const aviso = !busca ? "Escreva pelo menos 2 letras do nome, a matrícula ou o CPF."
    : error && !lista ? error
      : !lista ? "Buscando..."
        : lista.length === 0 ? "Ninguém com essa busca entre os colaboradores ativos."
          : lista.length > 8 ? `${lista.length} encontrados; aparecem os 8 primeiros. Escreva mais do nome.` : plural(lista.length, "encontrado", "encontrados");
  return (
    <div className="field">
      <label className="rotulo" htmlFor={id}>Colaborador<i className="obrig" aria-hidden> *</i></label>
      <div className="search">
        <Search size={15} aria-hidden />
        <input id={id} className="input" type="search" value={q} autoComplete="off" placeholder="Nome, matrícula ou CPF" aria-describedby={`${id}-aviso`}
          onChange={(e) => setQ(e.target.value)} />
      </div>
      <span className={`hint ${error && !lista ? "sst-erro" : ""}`} id={`${id}-aviso`} aria-live="polite">{aviso}</span>
      {lista && lista.length > 0 && (
        <ul className="sst-busca-lista" aria-label="Colaboradores encontrados">
          {lista.slice(0, 8).map((t) => (
            <li key={t.id}><button type="button" onClick={() => onChange(t)}><b>{t.nome}</b><span className="tiny muted">{detalhe(t)}</span></button></li>
          ))}
        </ul>
      )}
    </div>
  );
}
