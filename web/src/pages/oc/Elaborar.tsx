/** The space where the SST documents are written (/sst?aba=elaborar&empresa=3 and /sst/elaborar/12). Three steps that feed
 *  each other: read a ready PGR (the AI brings its functions, risks and actions, and the person checks every line before
 *  anything enters), set each function's exams from its risks, and write the document, where the tables come from the
 *  register and the text can be asked to the AI, section by section. Everything works by hand too. (app/elaborar.py) */
import { useEffect, useRef, useState } from "react";
import { AlertTriangle, ArrowDown, ArrowLeft, ArrowRight, ArrowUp, Check, FileText, Loader2, PenLine, Plus, Printer, Stamp, Trash2, X } from "lucide-react";
import { api } from "../../lib/api";
import { isoDate, plural } from "../../lib/format";
import { navigate, onLink, useLocation } from "../../lib/router";
import { useAcesso, useApp } from "../../App";
import { Chip, Drawer, ErrorBox, Field, Loading, Vazio, useAction, useAvisoAoSair, useConfirmar, useData, useToast } from "../../components/ui";
import { EmpresaSelect, RiscoChip, useCatalogoOc } from "../../components/Ocupacional";
import { CotaIA, useCotaIA } from "../../components/CotaIA";
import { EnviarArquivo } from "../../components/EnviarArquivo";
import { abrirFolha, dataBr, dataHoraBr, lerArquivo, type ArquivoSst, type CatalogoOc, type TipoRisco } from "../../lib/oc";
import { ACEITA_SST, ArquivosDocumento } from "./ArquivosSst";
import "./sst.css";
import "./elaborar.css";

/* ---------------------------------------------------------------- what the server answers */
interface FuncaoLida { nome: string; setor: string; descricao: string; aptidoes: string[]; pagina: number; incluir: boolean }
interface RiscoLido {
  setor: string; funcoes: string[]; tipo: TipoRisco; agente: string; fonte: string; lesoes: string; exposicao: string; medicao: string; limite: string; medidas: string;
  probabilidade: number | null; severidade: number | null; controle_medico: boolean; pagina: number; incluir: boolean;
}
interface AcaoLida { medida: string; risco: string; hierarquia: string; responsavel: string; prazo: string | null; pagina: number; incluir: boolean }
interface Leitura {
  empresa: string; cnpj: string; emitido_em: string | null; validade: string | null; responsavel: string; registro: string;
  funcoes: FuncaoLida[]; riscos: RiscoLido[]; acoes: AcaoLida[]; avisos: string[];
}
interface Proposta { secoes: { id: string; titulo: string; texto: string }[]; avisos: string[] }
interface Pedido<T> { id: number; status: "andando" | "pronto" | "erro"; origem: string; erro: string; criado_em: string; documento_id: number | null; aplicado_em: string | null; resultado: T | null }
interface EstadoIA { ligada: boolean; le_arquivos: boolean }
interface Escrito {
  id: number; tipo: string; tipo_nome: string; titulo: string; responsavel: string; status: string; situacao: string; emitido_em: string | null; validade: string | null;
  atualizado_em: string | null; criado_em: string; tem_folha: boolean; lacunas: number; arquivos: ArquivoSst[];
}
interface Painel {
  documentos: Escrito[]; pgrs: { id: number; documento_id: number; nome: string; paginas: number | null; criado_em: string }[]; ia: EstadoIA; pedido: Pedido<Leitura> | null;
  tipos: { chave: string; nome: string; pode: boolean }[]; pode: { ler: boolean; exames: boolean };
  resumo: { funcoes: number; sem_riscos: number; riscos: number; com_exames: number; com_sugestao: number };
}
interface Secao { id: string; titulo: string; bloco: string | null; texto: string }
interface Rascunho {
  id: number; empresa_id: number; empresa: string; tipo: string; tipo_nome: string; titulo: string; responsavel: string; registro: string; status: string; situacao: string;
  emitido_em: string | null; validade: string | null; visivel_empresa: boolean; atualizado_em: string | null; tem_folha: boolean; secoes: Secao[];
  conferir: { nivel: "impede" | "atencao"; texto: string }[]; blocos: { chave: string; nome: string }[]; arquivos: ArquivoSst[]; ia: EstadoIA; pedido: Pedido<Proposta> | null;
}

const MARCA = "[preencher";
const lacunasDe = (t: string) => t.toLowerCase().split(MARCA).length - 1;

/** A request that runs on the server while the person does something else: asked again every few seconds until it ends. */
function usePedido<T>(inicial: Pedido<T> | null): [Pedido<T> | null, (p: Pedido<T> | null) => void] {
  const [p, setP] = useState(inicial);
  const id = p?.status === "andando" ? p.id : null;
  // the screen's own read may bring a request asked in another tab
  useEffect(() => { setP(inicial); }, [inicial?.id, inicial?.status]);  // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!id) return;
    let vivo = true;
    const t = window.setInterval(() => {
      api.get<Pedido<T>>(`/oc/elaborar/pedidos/${id}`).then((r) => {
        if (!vivo || r.status === "andando") return;
        setP(r);
        window.dispatchEvent(new Event("navid:ia-usada"));
      }, () => { /* the next turn asks again */ });
    }, 2500);
    return () => { vivo = false; window.clearInterval(t); };
  }, [id]);
  return [p, setP];
}

/* ================================================================ the space of a company */
export function ElaborarAba({ empresa, setEmpresa, hoje }: { empresa: string; setEmpresa: (v: string) => void; hoje: string }) {
  const seletor = <div className="sst-barra"><EmpresaSelect value={empresa} onChange={setEmpresa} /></div>;
  if (!empresa) return (
    <>
      {seletor}
      <div className="card"><Vazio compacto cena="pgr-pcmso" titulo="Escolha a empresa">Leia um PGR pronto, defina os exames de cada função e escreva o PCMSO ou outro documento da empresa.</Vazio></div>
    </>
  );
  return <>{seletor}<Espaco key={empresa} eid={empresa} hoje={hoje} /></>;
}

function Espaco({ eid, hoje }: { eid: string; hoje: string }) {
  const loc = useLocation();
  const passo = loc.params.get("passo");
  const { data, error, reload } = useData<Painel>(`/oc/empresas/${eid}/elaborar`, 0, true);
  const [pedido, setPedido] = usePedido<Leitura>(data?.pedido ?? null);
  const ir = (p: string | null) => { navigate(`/sst?aba=elaborar&empresa=${eid}${p ? `&passo=${p}` : ""}`); window.scrollTo({ top: 0 }); };
  if (error && !data) return <ErrorBox msg={error} retry={reload} />;
  if (!data) return <Loading />;
  if (passo === "leitura" && pedido?.status === "pronto" && pedido.resultado) {
    return <ConferirLeitura eid={eid} key={pedido.id} pedido={pedido} temInventario={data.resumo.riscos > 0} voltar={() => ir(null)} feito={() => { setPedido(null); ir("exames"); }} />;
  }
  if (passo === "exames") return <ExamesPorFuncao eid={eid} voltar={() => ir(null)} />;
  const r = data.resumo;
  return (
    <ol className="el-passos">
      <PassoPgr eid={eid} d={data} pedido={pedido} setPedido={setPedido} conferir={() => ir("leitura")} />
      <li className="card">
        <div className="el-passo-t">
          <h2 className="h3">Exames de cada função</h2>
          <p className="small muted">Pelos riscos e atividades, o Navid sugere os exames da NR-7, com a fonte de cada um. O(a) médico(a) decide.</p>
        </div>
        {r.funcoes === 0 ? <p className="small muted">A empresa ainda não tem funções. Leia o PGR acima ou cadastre em <a href={`/empresas/${eid}`} onClick={onLink(`/empresas/${eid}`)}>Empresas</a>.</p> : (
          <>
            <ul className="el-fatos">
              <li><b className="num">{r.com_exames}</b> de {plural(r.funcoes, "função", "funções")} com exames complementares</li>
              {r.com_sugestao > 0 && <li className="el-alerta"><b className="num">{r.com_sugestao}</b> com exame sugerido para conferir</li>}
              {r.sem_riscos > 0 && <li className="el-alerta"><b className="num">{r.sem_riscos}</b> sem riscos informados</li>}
            </ul>
            <div><button type="button" className={`btn${r.com_sugestao ? " primary" : ""}`} onClick={() => ir("exames")}>{data.pode.exames ? "Conferir os exames" : "Ver os exames"}<ArrowRight size={16} aria-hidden /></button></div>
          </>
        )}
      </li>
      <PassoDocumentos eid={eid} d={data} hoje={hoje} />
    </ol>
  );
}

/* ---------------------------------------------------------------- 1. a ready PGR */
function PassoPgr({ eid, d, pedido, setPedido, conferir }: { eid: string; d: Painel; pedido: Pedido<Leitura> | null; setPedido: (p: Pedido<Leitura> | null) => void; conferir: () => void }) {
  const act = useAction();
  const confirmar = useConfirmar();
  const cota = useCotaIA("sst");
  const [guardado, setGuardado] = useState("");
  const [enviando, setEnviando] = useState(false);
  const semCota = !!cota && cota.restantes <= 0;
  const pedir = async (corpo: () => Promise<unknown>) => {
    setEnviando(true);
    const p = await act(async () => api.post<Pedido<Leitura>>(`/oc/empresas/${eid}/elaborar/pgr`, await corpo()), undefined, ["/oc/"]);
    setEnviando(false);
    if (p) setPedido(p);
  };
  const descartar = async () => {
    if (!pedido || !(await confirmar({ titulo: "Descartar esta leitura?", confirmar: "Descartar", cancelar: "Voltar", texto: "O arquivo do PGR continua guardado nos documentos da empresa. Ler de novo usa outro pedido de IA." }))) return;
    if (await act(() => api.del(`/oc/elaborar/pedidos/${pedido.id}`), "Leitura descartada.", ["/oc/"]) !== null) setPedido(null);
  };
  const riscos = d.resumo.riscos;
  return (
    <li className="card">
      <div className="el-passo-t">
        <h2 className="h3">Riscos do PGR</h2>
        <p className="small muted">Já tem o PGR pronto? A IA lê o arquivo e traz as funções, os riscos e o plano de ação. Nada entra no cadastro antes de você conferir.</p>
      </div>
      {riscos > 0 && <ul className="el-fatos"><li><b className="num">{riscos}</b> {riscos === 1 ? "risco" : "riscos"} no inventário desta empresa. <a href={`/sst?aba=pgr&empresa=${eid}`} onClick={onLink(`/sst?aba=pgr&empresa=${eid}`)}>Ver o inventário</a></li></ul>}
      {pedido?.status === "andando" ? (
        <div className="el-andando" role="status">
          <Loader2 size={18} className="el-gira" aria-hidden />
          <span className="col"><b className="small">Lendo {pedido.origem || "o PGR"}</b><span className="tiny muted">Um PGR longo leva alguns minutos. Pode sair desta tela: a leitura continua e espera aqui.</span></span>
        </div>
      ) : pedido?.status === "pronto" && pedido.resultado ? (
        <div className="el-pronto">
          <span className="col">
            <b className="small">{pedido.origem || "PGR"} lido em {dataHoraBr(pedido.criado_em)}</b>
            <span className="small">{plural(pedido.resultado.funcoes.length, "função", "funções")}, {plural(pedido.resultado.riscos.length, "risco", "riscos")} e {plural(pedido.resultado.acoes.length, "ação", "ações")} esperando a sua conferência.</span>
          </span>
          <span className="row wrap" style={{ gap: 8 }}>
            <button type="button" className="btn ghost" onClick={() => void descartar()}>Descartar</button>
            <button type="button" className="btn primary" onClick={conferir}>Conferir a leitura<ArrowRight size={16} aria-hidden /></button>
          </span>
        </div>
      ) : !d.pode.ler ? <p className="small muted">Seu acesso não inclui ler um PGR.</p>
        : !d.ia.le_arquivos ? (
          <p className="note small">{d.ia.ligada ? "Neste servidor a IA não lê arquivos." : "A IA ainda não foi ligada neste servidor."} Dá para lançar os riscos à mão em <a href={`/sst?aba=pgr&empresa=${eid}`} onClick={onLink(`/sst?aba=pgr&empresa=${eid}`)}>PGR</a> e seguir para os exames.</p>
        ) : (
          <>
            {pedido?.status === "erro" && <p className="small sst-erro" role="alert">{pedido.erro}</p>}
            <div className="row wrap" style={{ gap: 10, alignItems: "flex-end" }}>
              <EnviarArquivo classe="btn" primario accept={ACEITA_SST} desativado={enviando || semCota} rotulo={enviando ? "Enviando..." : "Escolher o PGR"}
                aoEscolher={(fs) => fs[0] && void pedir(() => lerArquivo(fs[0]))} />
              {d.pgrs.length > 0 && (
                <div className="el-guardado">
                  <select className="input" aria-label="PGR já guardado" value={guardado} onChange={(e) => setGuardado(e.target.value)}>
                    <option value="">Ou um PGR já guardado</option>
                    {d.pgrs.map((p) => <option key={p.id} value={p.id}>{p.nome}{p.paginas ? ` (${p.paginas} p.)` : ""}</option>)}
                  </select>
                  {guardado && <button type="button" className="btn" disabled={enviando || semCota} onClick={() => void pedir(async () => ({ arquivo_id: Number(guardado) }))}>Ler este</button>}
                </div>
              )}
            </div>
            <p className="tiny muted">PDF de até 100 páginas, Word, Excel ou foto, até 15 MB. O conteúdo vai para a Anthropic, que faz a leitura. O arquivo fica guardado em Documentos.</p>
            <CotaIA recurso="sst" compacto />
          </>
        )}
    </li>
  );
}

/* ---------------------------------------------------------------- 3. the documents */
function PassoDocumentos({ eid, d, hoje }: { eid: string; d: Painel; hoje: string }) {
  const act = useAction();
  const tipos = d.tipos.filter((t) => t.pode);
  const [tipo, setTipo] = useState(() => (tipos.some((t) => t.chave === "pcmso") ? "pcmso" : tipos[0]?.chave ?? ""));
  const comecar = async () => {
    const r = await act(() => api.post<{ id: number }>(`/oc/empresas/${eid}/elaborar`, { tipo }), undefined, ["/oc/"]);
    if (r) navigate(`/sst/elaborar/${r.id}`);
  };
  return (
    <li className="card">
      <div className="el-passo-t">
        <h2 className="h3">Documento</h2>
        <p className="small muted">O modelo já vem com as seções. As tabelas de riscos, exames e planejamento saem do cadastro; o texto você escreve ou pede à IA.</p>
      </div>
      {d.documentos.length > 0 && (
        <ul className="el-docs">
          {d.documentos.map((x) => (
            <li key={x.id}>
              <a className="el-doc" href={`/sst/elaborar/${x.id}`} onClick={onLink(`/sst/elaborar/${x.id}`)}>
                <span className="col">
                  <b>{x.titulo || x.tipo_nome}</b>
                  <span className="tiny muted">{x.tem_folha ? `Emitido em ${dataBr(x.emitido_em)}${x.validade ? `, válido até ${dataBr(x.validade)}` : ""}` : `Mudado em ${dataHoraBr(x.atualizado_em ?? x.criado_em)}`}{x.responsavel ? ` · ${x.responsavel}` : ""}</span>
                </span>
                <span className="sst-chips">
                  {x.status === "substituido" ? <Chip tone="outline">Substituído</Chip> : !x.tem_folha ? <Chip tone={x.lacunas ? "warn" : "outline"}>{x.lacunas ? `Rascunho, ${plural(x.lacunas, "trecho", "trechos")} a preencher` : "Rascunho"}</Chip>
                    : x.validade && x.validade < hoje ? <Chip tone="bad">Vencido</Chip> : x.arquivos.some((a) => a.assinado) ? <Chip tone="ok">Emitido e assinado</Chip> : <Chip tone="warn">Emitido, falta o assinado</Chip>}
                </span>
              </a>
            </li>
          ))}
        </ul>
      )}
      {tipos.length > 0 ? (
        <div className="el-novo">
          <Field label="Escrever um documento novo">
            <select className="input" value={tipo} onChange={(e) => setTipo(e.target.value)}>{tipos.map((t) => <option key={t.chave} value={t.chave}>{t.nome}</option>)}</select>
          </Field>
          <button type="button" className={`btn${d.documentos.some((x) => !x.tem_folha) ? "" : " primary"}`} disabled={!tipo} onClick={() => void comecar()}><PenLine size={16} aria-hidden />Começar</button>
        </div>
      ) : <p className="small muted">Seu acesso não inclui escrever documentos.</p>}
    </li>
  );
}

/* ================================================================ checking what the AI read */
function ConferirLeitura({ eid, pedido, temInventario, voltar, feito }: { eid: string; pedido: Pedido<Leitura>; temInventario: boolean; voltar: () => void; feito: () => void }) {
  const act = useAction();
  const toast = useToast();
  const { data: cat, error, reload } = useCatalogoOc();
  const lido = pedido.resultado!;
  const [funcoes, setFuncoes] = useState(lido.funcoes);
  const [riscos, setRiscos] = useState(lido.riscos);
  const [acoes, setAcoes] = useState(lido.acoes);
  const [trocar, setTrocar] = useState(false);
  const [aberto, setAberto] = useState<number | null>(null);
  const mudou = funcoes !== lido.funcoes || riscos !== lido.riscos || acoes !== lido.acoes;
  useAvisoAoSair(mudou, true);
  if (error && !cat) return <ErrorBox msg={error} retry={reload} />;
  if (!cat) return <Loading />;
  const mf = (i: number, m: Partial<FuncaoLida>) => {
    // the risks cite the function by its name: a corrected name goes with them
    if (m.nome !== undefined) { const de = funcoes[i].nome; setRiscos((rs) => rs.map((r) => (r.funcoes.includes(de) ? { ...r, funcoes: r.funcoes.map((n) => (n === de ? m.nome! : n)) } : r))); }
    setFuncoes((fs) => fs.map((x, j) => (j === i ? { ...x, ...m } : x)));
  };
  const mr = (i: number, m: Partial<RiscoLido>) => setRiscos((rs) => rs.map((x, j) => (j === i ? { ...x, ...m } : x)));
  const ma = (i: number, m: Partial<AcaoLida>) => setAcoes((as) => as.map((x, j) => (j === i ? { ...x, ...m } : x)));
  const nf = funcoes.filter((x) => x.incluir).length, nr = riscos.filter((x) => x.incluir).length, na = acoes.filter((x) => x.incluir).length;
  const pagina = (p: number) => (p ? <span className="tiny muted sst-junto">p. {p}</span> : null);
  const aplicar = async () => {
    const r = await act(() => api.post<{ novos: { setores: number; funcoes: number; riscos: number; acoes: number } }>(`/oc/elaborar/pedidos/${pedido.id}/aplicar`, { funcoes, riscos, acoes, trocar }), undefined, ["/oc/"]);
    if (!r) return;
    toast(`Entraram ${plural(r.novos.funcoes, "função nova", "funções novas")}, ${plural(r.novos.riscos, "risco", "riscos")} e ${plural(r.novos.acoes, "ação", "ações")}. Agora confira os exames.`);
    feito();
  };
  return (
    <div className="el-conf">
      <div className="el-conf-h">
        <button type="button" className="btn sm ghost" onClick={voltar}><ArrowLeft size={15} aria-hidden />Voltar</button>
        <h2 className="h3">Conferir a leitura do PGR</h2>
        <p className="small muted">
          {[pedido.origem, lido.empresa, lido.emitido_em ? `emitido em ${dataBr(lido.emitido_em)}` : "", lido.validade ? `válido até ${dataBr(lido.validade)}` : "", lido.responsavel ? `${lido.responsavel}${lido.registro ? ` (${lido.registro})` : ""}` : ""].filter(Boolean).join(" · ")}
        </p>
        <p className="small">Compare com o documento, corrija o que estiver diferente e desmarque o que não deve entrar. O número da página diz onde cada linha está.{" "}
          {pedido.documento_id ? <a href={`/sst?aba=documentos&empresa=${eid}`} onClick={onLink(`/sst?aba=documentos&empresa=${eid}`)}>O arquivo está em Documentos.</a> : null}</p>
      </div>
      {lido.avisos.length > 0 && <div className="note small"><b>A leitura avisou:</b><ul className="el-lista">{lido.avisos.map((a, i) => <li key={i}>{a}</li>)}</ul></div>}

      <section className="card flush" aria-labelledby="el-f">
        <div className="sst-card-h"><h3 className="h3" id="el-f">Funções</h3><span className="small muted">{nf} de {funcoes.length} marcadas</span></div>
        <ul className="el-linhas">
          {funcoes.map((x, i) => (
            <li key={i} className={x.incluir ? undefined : "fora"}>
              <input type="checkbox" aria-label={`Incluir a função ${x.nome}`} checked={x.incluir} onChange={(e) => mf(i, { incluir: e.target.checked })} />
              <div className="el-linha-c">
                <div className="el-par">
                  <input className="input" aria-label="Nome da função" value={x.nome} maxLength={120} onChange={(e) => mf(i, { nome: e.target.value })} />
                  <input className="input" aria-label={`Setor de ${x.nome}`} placeholder="Setor" value={x.setor} maxLength={120} onChange={(e) => mf(i, { setor: e.target.value })} />
                </div>
                <input className="input" aria-label={`Atividades de ${x.nome}`} placeholder="O que faz (vai no ASO)" value={x.descricao} maxLength={600} onChange={(e) => mf(i, { descricao: e.target.value })} />
                {x.aptidoes.length > 0 && (
                  <span className="sst-picks">
                    {x.aptidoes.map((k) => <button key={k} type="button" className="el-tira" aria-label={`Tirar ${cat.aptidoes[k] ?? k}`} title="Tirar" onClick={() => mf(i, { aptidoes: x.aptidoes.filter((y) => y !== k) })}>{cat.aptidoes[k] ?? k}<X size={13} aria-hidden /></button>)}
                  </span>
                )}
              </div>
              {pagina(x.pagina)}
            </li>
          ))}
        </ul>
      </section>

      <section className="card flush" aria-labelledby="el-r">
        <div className="sst-card-h"><div className="col"><h3 className="h3" id="el-r">Riscos</h3><span className="small muted">Os marcados com controle médico vão para o ASO e para a sugestão de exames.</span></div><span className="small muted">{nr} de {riscos.length} marcados</span></div>
        <ul className="el-linhas">
          {riscos.map((x, i) => (
            <li key={i} className={x.incluir ? undefined : "fora"}>
              <input type="checkbox" aria-label={`Incluir o risco ${x.agente}`} checked={x.incluir} onChange={(e) => mr(i, { incluir: e.target.checked })} />
              <div className="el-linha-c">
                <div className="el-par el-par-risco">
                  <select className="input" aria-label={`Tipo do risco ${x.agente}`} value={x.tipo} onChange={(e) => mr(i, { tipo: e.target.value as TipoRisco })}>
                    {cat.tipos_risco.map((t) => <option key={t.chave} value={t.chave}>{t.nome}</option>)}
                  </select>
                  <input className="input" aria-label="Perigo ou fator de risco" value={x.agente} maxLength={200} onChange={(e) => mr(i, { agente: e.target.value })} />
                </div>
                <span className="small">{x.funcoes.length ? x.funcoes.join(", ") : `Todas as funções${x.setor ? ` de ${x.setor}` : ""}`}{x.funcoes.length && x.setor ? ` (${x.setor})` : ""}</span>
                <span className="tiny muted">
                  {[x.fonte, x.medicao ? `medição: ${x.medicao}` : "", x.probabilidade && x.severidade ? `probabilidade ${x.probabilidade}, severidade ${x.severidade}` : "sem probabilidade e severidade"].filter(Boolean).join(" · ")}
                </span>
                <div className="row wrap" style={{ gap: "6px 16px" }}>
                  <label className="sst-check small"><input type="checkbox" checked={x.controle_medico} disabled={x.tipo === "ausencia"} onChange={(e) => mr(i, { controle_medico: e.target.checked })} />Precisa de controle médico</label>
                  <button type="button" className="linkish small" aria-expanded={aberto === i} onClick={() => setAberto(aberto === i ? null : i)}>{aberto === i ? "Fechar os detalhes" : "Corrigir os detalhes"}</button>
                </div>
                {aberto === i && <DetalheRisco x={x} cat={cat} muda={(m) => mr(i, m)} />}
              </div>
              {pagina(x.pagina)}
            </li>
          ))}
        </ul>
      </section>

      {acoes.length > 0 && (
        <section className="card flush" aria-labelledby="el-a">
          <div className="sst-card-h"><h3 className="h3" id="el-a">Plano de ação</h3><span className="small muted">{na} de {acoes.length} marcadas</span></div>
          <ul className="el-linhas">
            {acoes.map((x, i) => (
              <li key={i} className={x.incluir ? undefined : "fora"}>
                <input type="checkbox" aria-label={`Incluir a ação ${x.medida}`} checked={x.incluir} onChange={(e) => ma(i, { incluir: e.target.checked })} />
                <div className="el-linha-c">
                  <input className="input" aria-label="Medida" value={x.medida} maxLength={600} onChange={(e) => ma(i, { medida: e.target.value })} />
                  <span className="tiny muted">{[x.risco, cat.hierarquia[x.hierarquia], x.responsavel, x.prazo ? `até ${dataBr(x.prazo)}` : "sem prazo"].filter(Boolean).join(" · ")}</span>
                </div>
                {pagina(x.pagina)}
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="el-barra">
        {temInventario && (
          <label className="sst-check small"><input type="checkbox" checked={trocar} onChange={(e) => setTrocar(e.target.checked)} />Trocar o inventário e o plano de ação que a empresa já tem por estes</label>
        )}
        <span className="el-barra-a">
          {nf + nr + na === 0 && <span className="small muted">Marque o que vai entrar.</span>}
          <button type="button" className="btn primary" disabled={nf + nr + na === 0} onClick={() => void aplicar()}><Check size={16} aria-hidden />Levar para a empresa</button>
        </span>
      </div>
    </div>
  );
}

function DetalheRisco({ x, cat, muda }: { x: RiscoLido; cat: CatalogoOc; muda: (m: Partial<RiscoLido>) => void }) {
  const nota = (k: "probabilidade" | "severidade", nomes: Record<string, string>, rotulo: string) => (
    <Field label={rotulo}>
      <select className="input" value={x[k] ?? ""} onChange={(e) => muda({ [k]: e.target.value ? Number(e.target.value) : null })}>
        <option value="">Não informada</option>
        {Object.entries(nomes).map(([n, l]) => <option key={n} value={n}>{n} · {l}</option>)}
      </select>
    </Field>
  );
  return (
    <div className="el-detalhe">
      <Field label="Funções expostas" hint="Separe por vírgula. Vazio: todas do setor."><input className="input" defaultValue={x.funcoes.join(", ")} onBlur={(e) => muda({ funcoes: e.target.value.split(",").map((s) => s.trim()).filter(Boolean) })} /></Field>
      <Field label="Setor"><input className="input" value={x.setor} maxLength={120} onChange={(e) => muda({ setor: e.target.value })} /></Field>
      <Field label="Fonte ou circunstância"><input className="input" value={x.fonte} maxLength={300} onChange={(e) => muda({ fonte: e.target.value })} /></Field>
      <Field label="Possíveis lesões ou agravos"><input className="input" value={x.lesoes} maxLength={300} onChange={(e) => muda({ lesoes: e.target.value })} /></Field>
      <Field label="Medição"><input className="input" value={x.medicao} maxLength={200} onChange={(e) => muda({ medicao: e.target.value })} /></Field>
      <Field label="Limite"><input className="input" value={x.limite} maxLength={120} onChange={(e) => muda({ limite: e.target.value })} /></Field>
      {nota("probabilidade", cat.probabilidade, "Probabilidade")}
      {nota("severidade", cat.severidade, "Severidade")}
      <Field label="Exposição"><select className="input" value={x.exposicao} onChange={(e) => muda({ exposicao: e.target.value })}>{Object.entries(cat.exposicao).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
      <Field label="Medidas de prevenção"><input className="input" value={x.medidas} maxLength={1500} onChange={(e) => muda({ medidas: e.target.value })} /></Field>
    </div>
  );
}

/* ================================================================ the exams of every function */
interface ExameMatriz { exame: string; nome: string; admissional: boolean | number; periodico_meses: number | null; retorno: boolean | number; mudanca: boolean | number; demissional: boolean | number; observacao?: string }
interface Sugerido extends ExameMatriz { motivos: string[]; fontes: string[] }
interface FuncaoExames { id: number; nome: string; setor: string; trabalhadores: number; riscos: { tipo: TipoRisco; agente: string }[]; aptidoes: string[]; meses_clinico: number; exames: ExameMatriz[]; sugeridos: Sugerido[] }
interface DadosExames { funcoes: FuncaoExames[]; catalogo: { chave: string; nome: string }[]; pode: boolean }

const MOMENTOS = [["admissional", "Admissional"], ["mudanca", "Mudança"], ["retorno", "Retorno"], ["demissional", "Demissional"]] as const;

function ExamesPorFuncao({ eid, voltar }: { eid: string; voltar: () => void }) {
  const { data, error, reload } = useData<DadosExames>(`/oc/empresas/${eid}/elaborar/exames`, 0, true);
  return (
    <div className="el-conf">
      <div className="el-conf-h">
        <button type="button" className="btn sm ghost" onClick={voltar}><ArrowLeft size={15} aria-hidden />Voltar</button>
        <h2 className="h3">Exames de cada função</h2>
        <p className="small muted">O exame clínico é de todos. Os sugeridos já vêm marcados: desmarque o que não se aplica, ajuste o intervalo e grave. Eles entram no PCMSO e nos próximos atendimentos.</p>
      </div>
      {error && !data ? <ErrorBox msg={error} retry={reload} /> : !data ? <Loading />
        : data.funcoes.length === 0 ? <div className="card"><Vazio compacto cena="pgr-pcmso" titulo="Nenhuma função cadastrada">Leia o PGR ou cadastre os setores e funções na página da empresa.</Vazio></div>
          : <FormExames key={JSON.stringify(data.funcoes.map((f) => [f.id, f.exames, f.riscos]))} eid={eid} d={data} />}
    </div>
  );
}

type Marcado = ExameMatriz & { on: boolean; novo: boolean; motivos: string[]; fontes: string[] };

function FormExames({ eid, d }: { eid: string; d: DadosExames }) {
  const act = useAction();
  const [m, setM] = useState<Record<number, Marcado[]>>(() => Object.fromEntries(d.funcoes.map((f) => [f.id, [
    ...f.exames.map((x) => ({ ...x, on: true, novo: false, motivos: [], fontes: [] })), ...f.sugeridos.map((x) => ({ ...x, on: true, novo: true }))]])));
  const [inicial] = useState(m);
  // a function with a suggestion still ticked changes the matrix, even with nothing touched on the screen
  const mudou = (f: FuncaoExames) => m[f.id].some((x) => x.novo && x.on) || (m[f.id] !== inicial[f.id] && m[f.id].some((x) => !x.novo && !x.on)) || JSON.stringify(m[f.id].filter((x) => !x.novo)) !== JSON.stringify(inicial[f.id].filter((x) => !x.novo));
  const alteradas = d.funcoes.filter(mudou);
  useAvisoAoSair(d.pode && d.funcoes.some((f) => m[f.id] !== inicial[f.id]) && alteradas.length > 0, true);
  const muda = (fid: number, ex: string, x: Partial<Marcado>) => setM((v) => ({ ...v, [fid]: v[fid].map((y) => (y.exame === ex ? { ...y, ...x } : y)) }));
  const incluir = (fid: number, chave: string) => {
    const c = d.catalogo.find((x) => x.chave === chave);
    if (c) setM((v) => ({ ...v, [fid]: [...v[fid], { exame: c.chave, nome: c.nome, admissional: true, periodico_meses: 12, retorno: false, mudanca: true, demissional: false, on: true, novo: true, motivos: [], fontes: [] }] }));
  };
  const gravar = () => act(() => api.post(`/oc/empresas/${eid}/elaborar/exames`, {
    funcoes: alteradas.map((f) => ({ id: f.id, exames: m[f.id].filter((x) => x.on).map(({ on: _o, novo: _n, motivos: _m, fontes: _f, ...x }) => x) })),
  }), "Exames gravados na matriz do PCMSO.", ["/oc/"]);
  return (
    <>
      {d.funcoes.map((f) => (
        <section key={f.id} className="card el-funcao" aria-labelledby={`el-fx-${f.id}`}>
          <div className="el-funcao-h">
            <h3 className="h3" id={`el-fx-${f.id}`}>{f.nome}</h3>
            <span className="small muted">{[f.setor, plural(f.trabalhadores, "colaborador", "colaboradores"), `exame clínico a cada ${f.meses_clinico} meses`].filter(Boolean).join(" · ")}</span>
          </div>
          <div className="row wrap" style={{ gap: 6 }}>
            {f.riscos.length === 0 ? <Chip tone="warn">Sem riscos informados</Chip> : f.riscos.map((r, i) => <RiscoChip key={i} tipo={r.tipo}>{r.agente}</RiscoChip>)}
            {f.aptidoes.map((a) => <Chip key={a}>{a}</Chip>)}
          </div>
          {m[f.id].length === 0 ? <p className="small muted">Só o exame clínico.</p> : (
            <ul className="el-exames">
              {m[f.id].map((x) => (
                <li key={x.exame} className={x.on ? undefined : "fora"}>
                  <label className="sst-check">
                    <input type="checkbox" checked={x.on} disabled={!d.pode} onChange={(e) => muda(f.id, x.exame, { on: e.target.checked })} />
                    <span className="col"><span>{x.nome}{x.novo && x.motivos.length > 0 && <> <Chip tone="brand">Sugerido</Chip></>}</span>
                      {x.motivos.length > 0 && <span className="tiny muted">{x.motivos.join("; ")}. {x.fontes.join("; ")}</span>}</span>
                  </label>
                  <div className="el-quando">
                    {MOMENTOS.map(([k, l]) => (
                      <button key={k} type="button" className="sst-pick" aria-pressed={!!x[k]} disabled={!d.pode || !x.on} onClick={() => muda(f.id, x.exame, { [k]: !x[k] })}>{l}</button>
                    ))}
                    <label className="el-meses small">Periódico a cada
                      <input className="input num" type="number" min={1} max={120} aria-label={`Intervalo de ${x.nome} em meses`} disabled={!d.pode || !x.on} value={x.periodico_meses ?? ""}
                        onChange={(e) => muda(f.id, x.exame, { periodico_meses: e.target.value ? Number(e.target.value) : null })} />meses</label>
                  </div>
                </li>
              ))}
            </ul>
          )}
          {d.pode && (
            <select className="input el-mais" aria-label={`Incluir outro exame em ${f.nome}`} value="" onChange={(e) => incluir(f.id, e.target.value)}>
              <option value="">Incluir outro exame</option>
              {d.catalogo.filter((c) => !m[f.id].some((x) => x.exame === c.chave)).map((c) => <option key={c.chave} value={c.chave}>{c.nome}</option>)}
            </select>
          )}
        </section>
      ))}
      {d.pode && (
        <div className="el-barra"><span className="el-barra-a">
          <span className="small muted">{alteradas.length ? `${plural(alteradas.length, "função muda", "funções mudam")}.` : "Tudo gravado."}</span>
          <button type="button" className="btn primary" disabled={!alteradas.length} onClick={() => void gravar()}><Check size={16} aria-hidden />Gravar os exames</button>
        </span></div>
      )}
    </>
  );
}

/* ================================================================ writing a document (/sst/elaborar/12) */
export default function ElaborarPage({ id }: { id: number }) {
  const { data, error, reload } = useData<Rascunho>(`/oc/elaborar/${id}`, 0, true);
  if (error && !data) return <ErrorBox msg={error} retry={reload} voltar={{ href: "/sst", rotulo: "Ver os documentos" }} />;
  if (!data) return <Loading />;
  return data.tem_folha ? <Emitido d={data} /> : <Editor d={data} />;
}

function Cabeca({ d, children }: { d: Rascunho; children?: React.ReactNode }) {
  const volta = `/sst?aba=elaborar&empresa=${d.empresa_id}`;
  return (
    <>
      <span className="contexto"><a href={volta} onClick={onLink(volta)} style={{ color: "inherit" }}>Elaborar</a> · {d.empresa}</span>
      <header className="page-h"><div className="t"><h1>{d.titulo || d.tipo_nome}</h1>
        <span className="sub">{d.tem_folha ? `Emitido em ${dataBr(d.emitido_em)}${d.validade ? `, válido até ${dataBr(d.validade)}` : ""}` : `Rascunho${d.atualizado_em ? `, salvo em ${dataHoraBr(d.atualizado_em)}` : ""}`}</span></div>
        {children && <div className="row wrap" style={{ gap: 8 }}>{children}</div>}
      </header>
    </>
  );
}

/** After it is issued: the sheet frozen, the signed copy to send, and a new version when something changes. */
function Emitido({ d }: { d: Rascunho }) {
  const act = useAction();
  const { ov } = useApp();
  const { pode } = useAcesso();
  const hoje = ov?.agora.slice(0, 10) ?? isoDate(new Date());
  const [pendente, setPendente] = useState(0);
  useAvisoAoSair(pendente > 0, true);
  const edita = pode("documentos_sst") || pode(d.tipo === "pcmso" ? "pcmso" : "pgr");
  const novaVersao = async () => {
    const r = await act(() => api.post<{ id: number }>(`/oc/empresas/${d.empresa_id}/elaborar`, { tipo: d.tipo, de: d.id }), undefined, ["/oc/"]);
    if (r) navigate(`/sst/elaborar/${r.id}`);
  };
  return (
    <>
      <Cabeca d={d}>
        {edita && <button type="button" className="btn" onClick={() => void novaVersao()}><Plus size={16} aria-hidden />Nova versão</button>}
        <button type="button" className="btn primary" onClick={() => abrirFolha(`/oc/elaborar/${d.id}/folha`)}><Printer size={16} aria-hidden />Abrir para imprimir ou assinar</button>
      </Cabeca>
      <section className="card col" style={{ gap: 14 }} aria-labelledby="el-ass">
        <h2 className="h3" id="el-ass">Cópia assinada</h2>
        {d.arquivos.length === 0 && <p className="small muted">Abra a folha, salve em PDF, assine e envie aqui.{d.visivel_empresa ? " A empresa baixa a cópia assinada no portal." : ""}</p>}
        <ArquivosDocumento did={d.id} arquivos={d.arquivos} edita={edita} responsavel={d.responsavel} hoje={hoje} setPendente={setPendente} />
      </section>
      <section className="card col el-lido" aria-label="Texto do documento">
        <p className="small muted">O texto ficou como estava na emissão. Para mudar, comece uma nova versão.</p>
        {d.secoes.map((s) => (
          <div key={s.id}><h2 className="h3">{s.titulo}</h2>{s.bloco ? <p className="small muted">Tabela do cadastro, na folha.</p> : <p className="el-texto">{s.texto}</p>}</div>
        ))}
      </section>
    </>
  );
}

type Form = Pick<Rascunho, "titulo" | "responsavel" | "registro" | "secoes">;
const formDe = (d: Rascunho): Form => ({ titulo: d.titulo, responsavel: d.responsavel, registro: d.registro, secoes: d.secoes });
const ONDE_BLOCO: Record<string, [string, (d: Rascunho) => string]> = {
  empresa: ["Corrigir na empresa", (d) => `/empresas/${d.empresa_id}`], funcoes: ["Corrigir na empresa", (d) => `/empresas/${d.empresa_id}`],
  inventario: ["Abrir o PGR", (d) => `/sst?aba=pgr&empresa=${d.empresa_id}`], acoes: ["Abrir o PGR", (d) => `/sst?aba=pgr&empresa=${d.empresa_id}`],
  riscos_exames: ["Conferir os exames", (d) => `/sst?aba=elaborar&empresa=${d.empresa_id}&passo=exames`],
};

function Editor({ d }: { d: Rascunho }) {
  const act = useAction();
  const toast = useToast();
  const confirmar = useConfirmar();
  const cota = useCotaIA("sst");
  const [base, setBase] = useState(d);
  const [f, setF] = useState<Form>(() => formDe(d));
  const agora = useRef(f);
  agora.current = f;
  const [pedido, setPedido] = usePedido<Proposta>(d.pedido);
  const [emitir, setEmitir] = useState(false);
  const [querer, setQuerer] = useState("");
  const [so, setSo] = useState("vazias");
  const sujo = JSON.stringify(f) !== JSON.stringify(formDe(base));
  useAvisoAoSair(sujo, true);
  // someone else saved, or a table of the register changed: the screen follows while nothing here is unsaved
  useEffect(() => {
    if (d.atualizado_em !== base.atualizado_em ? !sujo : true) { setBase(d); if (!sujo) setF(formDe(d)); }
  }, [d]);  // eslint-disable-line react-hooks/exhaustive-deps
  const muda = (id: string, m: Partial<Secao>) => setF((x) => ({ ...x, secoes: x.secoes.map((s) => (s.id === id ? { ...s, ...m } : s)) }));
  const salvar = async (aviso = true): Promise<boolean> => {
    if (JSON.stringify(agora.current) === JSON.stringify(formDe(base))) return true;
    const enviado = agora.current;
    const r = await act(() => api.put<Rascunho>(`/oc/elaborar/${d.id}`, { ...enviado, visto: base.atualizado_em }), aviso ? "Rascunho salvo." : undefined, ["/oc/sst"]);
    if (!r) return false;
    setBase(r);
    setF((x) => (x === enviado ? formDe(r) : x));  // typed while it was being saved: stays
    return true;
  };
  const textos = f.secoes.filter((s) => !s.bloco);
  const abertas = textos.filter((s) => !s.texto.trim() || lacunasDe(s.texto) > 0);
  const pedirIA = async (ids: string[], instrucao: string) => {
    if (!(await salvar(false))) return;
    const p = await act(() => api.post<Pedido<Proposta>>(`/oc/elaborar/${d.id}/ia`, { secoes: ids, pedido: instrucao }));
    if (p) setPedido(p);
  };
  const propostas = pedido?.status === "pronto" ? pedido.resultado?.secoes ?? [] : [];
  const tirarProposta = (id: string) => {
    if (!pedido?.resultado) return;
    const resto = pedido.resultado.secoes.filter((s) => s.id !== id);
    setPedido(resto.length ? { ...pedido, resultado: { ...pedido.resultado, secoes: resto } } : null);
    if (!resto.length) void api.del(`/oc/elaborar/pedidos/${pedido.id}`).catch(() => { /* it is only a stale proposal */ });
  };
  const usar = (s: { id: string; texto: string }) => { muda(s.id, { texto: s.texto }); tirarProposta(s.id); };
  const usarTodas = () => {
    setF((x) => ({ ...x, secoes: x.secoes.map((s) => { const p = propostas.find((y) => y.id === s.id); return p ? { ...s, texto: p.texto } : s; }) }));
    if (pedido) { setPedido(null); void api.del(`/oc/elaborar/pedidos/${pedido.id}`).catch(() => { /* idem */ }); }
  };
  const mover = (i: number, n: number) => setF((x) => { const l = [...x.secoes]; const [s] = l.splice(i, 1); l.splice(i + n, 0, s); return { ...x, secoes: l }; });
  const apagarSecao = async (s: Secao) => {
    if (s.texto.trim() && !(await confirmar({ titulo: `Tirar a seção “${s.titulo}”?`, confirmar: "Tirar", cancelar: "Manter", perigo: true, texto: "O texto dela sai do documento." }))) return;
    setF((x) => ({ ...x, secoes: x.secoes.filter((y) => y.id !== s.id) }));
  };
  const incluirSecao = (bloco: string) => setF((x) => {
    let n = x.secoes.length + 1;
    while (x.secoes.some((s) => s.id === `secao${n}`)) n += 1;
    return { ...x, secoes: [...x.secoes, { id: `secao${n}`, titulo: bloco ? d.blocos.find((b) => b.chave === bloco)?.nome ?? "" : "Nova seção", bloco: bloco || null, texto: "" }] };
  });
  /** Goes to the next [preencher] and selects it, ready to be typed over. */
  const irLacuna = () => {
    const s = f.secoes.find((x) => !x.bloco && lacunasDe(x.texto) > 0);
    const el = s && document.getElementById(`el-t-${s.id}`) as HTMLTextAreaElement | null;
    if (!s || !el) return;
    const de = s.texto.toLowerCase().indexOf(MARCA), ate = s.texto.indexOf("]", de);
    el.scrollIntoView({ block: "center" });
    el.focus({ preventScroll: true });
    el.setSelectionRange(de, ate < 0 ? s.texto.length : ate + 1);
  };
  const n = textos.reduce((t, s) => t + lacunasDe(s.texto), 0);
  const semCota = !!cota && cota.restantes <= 0;
  const andando = pedido?.status === "andando";
  const alvo = so === "vazias" ? abertas.map((s) => s.id) : so === "todas" ? textos.map((s) => s.id) : [so];
  const abrirEmissao = async () => { if (await salvar(false)) setEmitir(true); };
  // the register's checks come from the server; the gaps and who signs, from what is on the screen now
  const impede = [...(n ? [plural(n, "trecho marcado com [preencher]", "trechos marcados com [preencher]")] : []), ...(!f.responsavel.trim() || !f.registro.trim() ? ["o nome e o registro de quem assina"] : [])];
  const atencao = base.conferir.filter((x) => x.nivel === "atencao");
  return (
    <>
      <Cabeca d={{ ...d, titulo: f.titulo, atualizado_em: base.atualizado_em }}>
        <button type="button" className="btn" onClick={() => void salvar(false).then((ok) => { if (ok) abrirFolha(`/oc/elaborar/${d.id}/folha`); })}><FileText size={16} aria-hidden />Ver a folha</button>
        <button type="button" className="btn primary" disabled={impede.length > 0} onClick={() => void abrirEmissao()}><Stamp size={16} aria-hidden />Emitir</button>
      </Cabeca>
      <div className="el-editor">
        <div className="el-folha">
          {propostas.length > 1 && (
            <div className="el-pronto"><span className="small"><b>{propostas.length} seções com proposta da IA.</b> Leia cada uma antes de usar.</span><button type="button" className="btn sm" onClick={usarTodas}>Usar todas</button></div>
          )}
          {f.secoes.map((s, i) => {
            const prop = propostas.find((p) => p.id === s.id);
            const onde = s.bloco ? ONDE_BLOCO[s.bloco] : null;
            const falta = lacunasDe(s.texto);
            return (
              <section key={s.id} className="el-secao" aria-label={s.titulo}>
                <div className="el-secao-h">
                  <input className="el-titulo" aria-label={`Título da seção ${i + 1}`} value={s.titulo} maxLength={160} onChange={(e) => muda(s.id, { titulo: e.target.value })} />
                  <span className="el-secao-a">
                    <button type="button" className="icon-btn" aria-label={`Subir ${s.titulo}`} title="Subir" disabled={i === 0} onClick={() => mover(i, -1)}><ArrowUp size={15} /></button>
                    <button type="button" className="icon-btn" aria-label={`Descer ${s.titulo}`} title="Descer" disabled={i === f.secoes.length - 1} onClick={() => mover(i, 1)}><ArrowDown size={15} /></button>
                    <button type="button" className="icon-btn" aria-label={`Tirar ${s.titulo}`} title="Tirar" onClick={() => void apagarSecao(s)}><Trash2 size={15} /></button>
                  </span>
                </div>
                {s.bloco ? (
                  <p className="el-bloco small">O Navid preenche esta parte com o cadastro{s.bloco === "responsavel" ? ", com o nome e o registro ao lado" : ""}.{" "}
                    {onde && <a href={onde[1](d)} onClick={onLink(onde[1](d))}>{onde[0]}</a>}</p>
                ) : (
                  <>
                    <textarea id={`el-t-${s.id}`} className={`input el-area${falta ? " falta" : ""}`} aria-label={s.titulo} value={s.texto} maxLength={20000} rows={3} onChange={(e) => muda(s.id, { texto: e.target.value })} />
                    <span className="el-secao-p">
                      {falta > 0 && <span className="tiny el-alerta-t">{plural(falta, "trecho a preencher", "trechos a preencher")}</span>}
                      {d.ia.ligada && !prop && <button type="button" className="linkish small" disabled={andando || semCota} onClick={() => void pedirIA([s.id], "")}>{falta || !s.texto.trim() ? "Pedir à IA para escrever" : "Pedir à IA para melhorar"}</button>}
                    </span>
                  </>
                )}
                {prop && (
                  <div className="el-proposta" id={`el-p-${s.id}`}>
                    <b className="small">Proposta da IA</b>
                    <p className="el-texto">{prop.texto}</p>
                    <span className="row wrap" style={{ gap: 8 }}>
                      <button type="button" className="btn sm primary" onClick={() => usar(prop)}><Check size={14} aria-hidden />Usar no lugar do texto</button>
                      <button type="button" className="btn sm ghost" onClick={() => tirarProposta(s.id)}>Não usar</button>
                    </span>
                  </div>
                )}
              </section>
            );
          })}
          <select className="input el-mais" aria-label="Incluir uma seção" value="" onChange={(e) => incluirSecao(e.target.value === "texto" ? "" : e.target.value)}>
            <option value="">Incluir uma seção</option>
            <option value="texto">Texto em branco</option>
            {d.blocos.filter((b) => !f.secoes.some((s) => s.bloco === b.chave)).map((b) => <option key={b.chave} value={b.chave}>{b.nome} (do cadastro)</option>)}
          </select>
        </div>
        <aside className="el-lado">
          <section className="card col" style={{ gap: 12 }} aria-labelledby="el-em">
            <h2 className="h3" id="el-em">Para emitir</h2>
            {impede.length ? <div className="small"><b>Falta:</b><ul className="el-lista">{impede.map((x) => <li key={x}>{x}</li>)}</ul>{n > 0 && <button type="button" className="btn sm" onClick={irLacuna}>Ir para o próximo trecho</button>}</div>
              : <p className="small el-ok"><Check size={15} aria-hidden /> Nada impede a emissão.</p>}
            {atencao.length > 0 && <ul className="el-atencao small">{atencao.map((x) => <li key={x.texto}><AlertTriangle size={14} aria-hidden /><span>{x.texto}</span></li>)}</ul>}
            <Field label="Título"><input className="input" value={f.titulo} maxLength={160} onChange={(e) => setF((x) => ({ ...x, titulo: e.target.value }))} /></Field>
            <Field label={d.tipo === "pcmso" ? "Médico(a) responsável" : "Responsável técnico"}><input className="input" value={f.responsavel} maxLength={120} onChange={(e) => setF((x) => ({ ...x, responsavel: e.target.value }))} /></Field>
            <Field label="Registro profissional"><input className="input" value={f.registro} maxLength={60} placeholder={d.tipo === "pcmso" ? "CRM 12345/SP" : "CREA, CRM ou MTE"} onChange={(e) => setF((x) => ({ ...x, registro: e.target.value }))} /></Field>
          </section>
          <section className="card col" style={{ gap: 12 }} aria-labelledby="el-ia">
            <h2 className="h3" id="el-ia">Pedir à IA</h2>
            {!d.ia.ligada ? <p className="small muted">A IA ainda não foi ligada neste servidor. O documento pode ser escrito e emitido à mão.</p> : andando ? (
              <div className="el-andando" role="status"><Loader2 size={18} className="el-gira" aria-hidden /><span className="small">Escrevendo {pedido?.origem || "o texto"}. Você pode continuar mexendo nas outras seções.</span></div>
            ) : (
              <>
                {propostas.length > 0 && <div className="el-pronto"><span className="small"><b>{plural(propostas.length, "proposta para ler", "propostas para ler")}.</b></span>
                  <button type="button" className="btn sm" onClick={() => document.getElementById(`el-p-${propostas[0].id}`)?.scrollIntoView({ block: "center" })}>Ver a primeira</button></div>}
                {pedido?.status === "erro" && <p className="small sst-erro" role="alert">{pedido.erro}</p>}
                {!!pedido?.resultado?.avisos.length && <div className="note small"><b>A IA avisou:</b><ul className="el-lista">{pedido.resultado.avisos.map((a, i) => <li key={i}>{a}</li>)}</ul></div>}
                <Field label="Onde">
                  <select className="input" value={so} onChange={(e) => setSo(e.target.value)}>
                    <option value="vazias">Seções a preencher ({abertas.length})</option>
                    <option value="todas">Todas as seções de texto</option>
                    {textos.map((s) => <option key={s.id} value={s.id}>{s.titulo}</option>)}
                  </select>
                </Field>
                <Field label="O que você quer (opcional)"><textarea className="input" rows={3} maxLength={2000} value={querer} placeholder="Ex.: conduta mais detalhada para audiometria alterada" onChange={(e) => setQuerer(e.target.value)} /></Field>
                <button type="button" className="btn" disabled={semCota || alvo.length === 0} onClick={() => void pedirIA(alvo, querer.trim())}><PenLine size={16} aria-hidden />Pedir o texto</button>
                <p className="tiny muted">Vão o texto, as funções, os riscos e os exames, sem o nome da empresa e sem dados de colaboradores. Quem assina confere tudo.</p>
                <CotaIA recurso="sst" compacto />
              </>
            )}
          </section>
        </aside>
      </div>
      <div className={`el-barra${sujo ? " sujo" : ""}`}><span className="el-barra-a">
        <span className="small muted" role="status">{sujo ? "Há mudanças não salvas." : "Tudo salvo."}</span>
        <button type="button" className="btn" disabled={!sujo} onClick={() => void salvar()}>Salvar o rascunho</button>
      </span></div>
      {emitir && <EmitirDrawer d={base} onClose={() => setEmitir(false)} feito={() => { setEmitir(false); toast("Documento emitido. Agora assine e envie a cópia assinada."); window.scrollTo({ top: 0 }); }} />}
    </>
  );
}

function EmitirDrawer({ d, onClose, feito }: { d: Rascunho; onClose: () => void; feito: () => void }) {
  const act = useAction();
  const { ov } = useApp();
  const hoje = ov?.agora.slice(0, 10) ?? isoDate(new Date());
  const [dia, setDia] = useState(hoje);
  const [validade, setValidade] = useState("");
  const [visivel, setVisivel] = useState(true);
  const troca = ["pgr", "pcmso", "ltcat"].includes(d.tipo);
  const atencao = d.conferir.filter((x) => x.nivel === "atencao");
  const emitir = async () => {
    if (await act(() => api.post(`/oc/elaborar/${d.id}/emitir`, { emitido_em: dia, validade: validade || null, visivel_empresa: visivel }), undefined, ["/oc/"])) feito();
  };
  return (
    <Drawer centro pequeno title={`Emitir ${d.titulo}`} sub={d.empresa} onClose={onClose}
      footer={<><button type="button" className="btn ghost" onClick={onClose}>Cancelar</button><button type="button" className="btn primary" disabled={!dia} onClick={() => void emitir()}>Emitir o documento</button></>}>
      <div className="form">
        <p className="small">O documento fica como está agora, mesmo que o cadastro mude depois.{troca ? " Se houver outro em vigor do mesmo tipo, ele passa a substituído." : ""}</p>
        {atencao.length > 0 && <div className="note small"><b>Confira antes:</b><ul className="el-lista">{atencao.map((x) => <li key={x.texto}>{x.texto}</li>)}</ul></div>}
        <div className="two">
          <Field label="Data de emissão"><input className="input" type="date" max={hoje} value={dia} onChange={(e) => setDia(e.target.value)} /></Field>
          <Field label="Validade" hint="Vazio: a usual deste tipo."><input className="input" type="date" min={dia} value={validade} onChange={(e) => setValidade(e.target.value)} /></Field>
        </div>
        <label className="sst-interruptor"><input type="checkbox" role="switch" className="switch" checked={visivel} onChange={(e) => setVisivel(e.target.checked)} />
          <span className="col"><span>A empresa vê no portal</span><span className="tiny muted">Dá para mudar depois, em Documentos.</span></span></label>
      </div>
    </Drawer>
  );
}
