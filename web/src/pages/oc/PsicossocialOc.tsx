import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  ArrowLeft, ChevronDown, Download, ExternalLink, FileText, Hourglass, Lock, LockOpen, Mail, MessageCircle, Plus, Printer, ShieldCheck, Trash2, Workflow,
} from "lucide-react";
import { useAcesso, useApp } from "../../App";
import { api } from "../../lib/api";
import { plural } from "../../lib/format";
import { navigate, onLink, useLocation } from "../../lib/router";
import type { Permissao } from "../../lib/types";
import { Chip, Drawer, ErrorBox, Field, Kpi, Loading, Vazio, useAction, useConfirmar, useData, useToast } from "../../components/ui";
import { Copiar, EmpresaSelect, useCatalogoOc } from "../../components/Ocupacional";
import { abrirFolha, dataBr, type Empresa, type Tom } from "../../lib/oc";
import "./sst.css";
import "./psicossocial.css";

/** The psychosocial risk factors of the NR-1 (in force since 26/05/2026), the "Psicossocial (NR-1)" tab of /sst. The
 *  clinic opens an anonymous survey for a client company, the company spreads the link (WhatsApp, e-mail, a poster with a
 *  QR code), the workers answer on their phones (PesquisaPublica) and the result comes by factor, for the whole company
 *  and for each sector with the minimum of answers, never smaller groups. From here it goes into the PGR's inventory.
 *  ?pesquisa=<id> opens one survey (the AI secretary links there); ?empresa= filters the list, as in the other tabs.
 *  (app/psicossocial.py) */

/* ---------------------------------------------------------------- shapes (GET /oc/psicossocial, /oc/psicossocial/{id}) */
interface NivelFator { pontos: number | null; nivel: string; tom: Tom; acao: string }
interface Fator { nome: string; pontos: number; probabilidade: number; severidade: number; nivel: NivelFator; n: number }
type Fatores = Record<string, Fator>;
interface GrupoResultado { setor_id: number | null; setor: string; n: number; fatores: Fatores }
interface Resultado {
  respostas: number; minimo: number; ativos: number; participacao: number | null; geral: Fatores | null; setores: GrupoResultado[]; aviso: string | null;
}
interface Pesquisa {
  id: number; empresa_id: number; titulo: string; status: "aberta" | "encerrada"; minimo: number; criado_em: string; criado_por: string;
  encerrada_em: string | null; aplicada_em: string | null; empresa: string; setores: { id: number; nome: string }[]; link: string; respostas: number;
  resultado?: Resultado;
}
interface ListaPesquisas { pesquisas: Pesquisa[]; fatores: Record<string, string>; itens: number }

/* ---------------------------------------------------------------- helpers */
/** Who opens, closes, takes to the PGR and deletes a survey (app/psicossocial.py, each route's exigir); the others only see. */
const podeMudar = (pode: (p: Permissao) => boolean) => pode("pgr") || pode("psicossocial");
const numero = (v: number) => v.toLocaleString("pt-BR", { maximumFractionDigits: 1 });
const porcento = (v: number | null | undefined) => (v == null ? "—" : `${numero(v)}%`);
const enderecoDe = (p: Pesquisa) => `${window.location.origin}${p.link}`;
const ordenados = (f: Fatores) => Object.values(f).sort((a, b) => b.pontos - a.pontos || a.nome.localeCompare(b.nome));
const pgrDe = (eid: number) => `/sst?aba=pgr&empresa=${eid}`;
/** Each factor at its worst level in the whole company or in any group with its own result: a factor high only in one
 *  sector is high where the PGR will have it (by sector). */
function piores(r: Resultado): Fator[] {
  const m = new Map<string, Fator>();
  for (const g of [r.geral ?? {}, ...r.setores.map((x) => x.fatores)]) {
    for (const [k, f] of Object.entries(g)) {
      const antes = m.get(k);
      if (!antes || (f.nivel.pontos ?? 0) > (antes.nivel.pontos ?? 0)) m.set(k, f);
    }
  }
  return [...m.values()];
}
/** How many factors at each level that asks for something (moderate and up). */
function contar(v: Fator[]) {
  const critico = v.filter((x) => x.nivel.nivel === "Crítico").length;
  return { critico, alto: v.filter((x) => x.nivel.tom === "bad").length - critico, moderado: v.filter((x) => x.nivel.tom === "warn").length };
}
/** What "Levar ao PGR" writes (app/psicossocial.aplicar): the factors above "baixo" of each sector with its own result
 *  or, when no sector has one, of the whole company. "Outros setores" and the sectors below the minimum stay out. */
function paraOPgr(r: Resultado, p: Pesquisa) {
  const proprios = r.setores.filter((g) => g.setor_id !== null);
  const grupos = proprios.length ? proprios.map((g) => g.fatores) : r.geral ? [r.geral] : [];
  const fatores = grupos.reduce((t, g) => t + Object.values(g).filter((f) => (f.nivel.pontos ?? 0) > 4).length, 0);
  const ids = new Set(proprios.map((g) => g.setor_id));
  return { fatores, setores: proprios.map((g) => g.setor), deFora: proprios.length ? p.setores.filter((s) => !ids.has(s.id)).map((s) => s.nome) : [] };
}
const periodo = (p: Pesquisa) => (p.encerrada_em ? `${dataBr(p.criado_em)} a ${dataBr(p.encerrada_em)}` : `desde ${dataBr(p.criado_em)}`);

/** The message for the company to forward to the workers, in its own voice (no name of the company with an article to
 *  guess: "a" Metal Vale, "o" Bom Preço). */
function textoConvite(p: Pesquisa, url: string) {
  return `Pesquisa anônima sobre as condições de trabalho (${p.empresa})\n\n`
    + "Estamos avaliando os fatores de risco psicossociais do trabalho, como carga, ritmo, apoio e relacionamentos, como pede a NR-1. "
    + "A sua resposta ajuda a melhorar o dia a dia de todos.\n\n"
    + "• Leva uns 3 minutos, pelo celular.\n"
    + "• Não pede nome, e-mail nem documento: ninguém fica sabendo o que você respondeu.\n"
    + "• O resultado sai só somado por setor.\n\n"
    + `Responda pelo link: ${url}`;
}

/** A list whose filter changed while the answer is on its way: the old list shows faded instead of a blank (as in Sst). */
function useAntigo(caminho: string, data: unknown): boolean {
  const [deQual, setDeQual] = useState(caminho);
  useEffect(() => { if (data) setDeQual(caminho); }, [data]);  // eslint-disable-line react-hooks/exhaustive-deps
  return !!data && deQual !== caminho;
}
const esmaecer = (antigo: boolean) => ({ opacity: antigo ? 0.55 : 1, transition: "opacity .15s" });

// the survey opened from the list on this screen: "Todas as pesquisas" goes back in the history (the list as it was) and
// the focus returns to its line
let abertaDaLista: number | null = null;

export default function PsicossocialOc({ empresa, setEmpresa }: { empresa: string; setEmpresa: (v: string) => void }) {
  const loc = useLocation();
  const bruta = loc.params.get("pesquisa") ?? "";
  const pid = /^\d+$/.test(bruta) ? bruta : "";
  const q = new URLSearchParams(loc.search);
  q.delete("pesquisa");
  const listaHref = q.toString() ? `${loc.path}?${q}` : loc.path;
  const abrir = (id: number) => {
    abertaDaLista = id;
    const x = new URLSearchParams(loc.search);
    x.set("pesquisa", String(id));
    navigate(`${loc.path}?${x}`);
  };
  const voltar = () => {
    if (abertaDaLista !== null && String(abertaDaLista) === pid && history.length > 1) history.back();
    else navigate(listaHref, true);
  };
  return pid ? <Detalhe key={pid} pid={pid} voltar={voltar} listaHref={listaHref} />
    : <Lista empresa={empresa} setEmpresa={setEmpresa} abrir={abrir} />;
}

/* ================================================================ the list */
/** Each survey's participation and levels. The list (GET /oc/psicossocial) brings only the count of answers, so the
 *  result comes from each survey's own address, four at a time, and is asked again only when its answers change. */
function useResumos(lista: Pesquisa[] | undefined) {
  const [cache, setCache] = useState<Record<string, Resultado | null>>({});
  const pedidos = useRef(new Set<string>());
  useEffect(() => {
    if (!lista) return;
    const fila = lista.map((p) => ({ id: p.id, k: `${p.id}:${p.respostas}` })).filter((x) => !(x.k in cache) && !pedidos.current.has(x.k));
    if (!fila.length) return;
    for (const x of fila) pedidos.current.add(x.k);
    const proximo = async (): Promise<void> => {
      const x = fila.shift();
      if (!x) return;
      try {
        const d = await api.get<Pesquisa>(`/oc/psicossocial/${x.id}`);
        setCache((c) => ({ ...c, [x.k]: d.resultado ?? null }));
      } catch {
        setCache((c) => ({ ...c, [x.k]: null }));
      } finally {
        pedidos.current.delete(x.k);
      }
      return proximo();
    };
    void Promise.all([proximo(), proximo(), proximo(), proximo()]);
  }, [lista, cache]);
  return (p: Pesquisa): Resultado | null | undefined => cache[`${p.id}:${p.respostas}`];
}

function Situacao({ p }: { p: Pesquisa }) {
  return (
    <span className="sst-chips">
      {p.status === "aberta" ? <Chip tone="ok" dot>Aberta</Chip> : <Chip tone="outline">Encerrada</Chip>}
      {p.aplicada_em && <Chip tone="brand">No PGR</Chip>}
    </span>
  );
}

/** The factors at moderate level or more (each at its worst group), or how many answers are still missing. */
function NiveisChips({ r, aberta }: { r: Resultado; aberta: boolean }) {
  if (!r.geral) {
    const faltam = Math.max(1, r.minimo - r.respostas);
    if (!aberta) return <Chip tone="outline">Sem o mínimo</Chip>;
    return <Chip tone="outline">{faltam === 1 ? "Falta 1 resposta" : `Faltam ${faltam} respostas`}</Chip>;
  }
  const c = contar(piores(r));
  if (!c.critico && !c.alto && !c.moderado) return <Chip tone="ok">Todos baixos</Chip>;
  return (
    <span className="ps-resumo">
      {c.critico > 0 && <Chip tone="bad" dot>{plural(c.critico, "crítico", "críticos")}</Chip>}
      {c.alto > 0 && <Chip tone="bad">{plural(c.alto, "alto", "altos")}</Chip>}
      {c.moderado > 0 && <Chip tone="warn">{plural(c.moderado, "moderado", "moderados")}</Chip>}
    </span>
  );
}

function Lista({ empresa, setEmpresa, abrir }: { empresa: string; setEmpresa: (v: string) => void; abrir: (id: number) => void }) {
  const { pode } = useAcesso();
  const cria = podeMudar(pode);
  const caminho = `/oc/psicossocial${empresa ? `?empresa_id=${empresa}` : ""}`;
  const { data, error, reload } = useData<ListaPesquisas>(caminho, 0, true);
  const antigo = useAntigo(caminho, data);
  const resumo = useResumos(data?.pesquisas);
  const [nova, setNova] = useState(false);
  // back from a survey opened here: the focus returns to its line, never to the page's top
  useEffect(() => {
    if (!data || abertaDaLista === null) return;
    document.querySelector<HTMLElement>(`[data-pesquisa="${abertaDaLista}"]`)?.focus({ preventScroll: true });
    abertaDaLista = null;
  }, [data]);
  const botao = cria ? <button type="button" className="btn primary" onClick={() => setNova(true)}><Plus size={16} />Nova pesquisa</button> : null;
  const barra = (
    <div className="sst-barra">
      <EmpresaSelect todas value={empresa} onChange={setEmpresa} />
      {botao && <div className="sst-barra-a">{botao}</div>}
    </div>
  );
  const janela = nova && <NovaPesquisa empresa={empresa} onClose={() => setNova(false)} onCriada={(p) => { setNova(false); abrir(p.id); }} />;
  if (error && (!data || antigo)) return <>{barra}<ErrorBox msg={error} retry={reload} />{janela}</>;
  if (!data) return <>{barra}<Loading />{janela}</>;
  const lista = data.pesquisas;
  return (
    <>
      {barra}
      <ComoFunciona key={String(lista.length === 0 && !empresa)} fatores={data.fatores} itens={data.itens} inicial={lista.length === 0 && !empresa} />
      <section className="card flush" aria-labelledby="ps-lista-h" aria-busy={antigo} style={esmaecer(antigo)}>
        <div className="sst-card-h">
          <div className="col"><h2 className="h3" id="ps-lista-h">Pesquisas psicossociais</h2>
            <span className="small muted">Uma pesquisa anônima por empresa, com o link para os colaboradores responderem pelo celular.</span></div>
          <span className="small muted">{plural(lista.length, "pesquisa", "pesquisas")}</span>
        </div>
        {lista.length === 0 ? (
          <Vazio compacto cena="pesquisa-psicossocial" titulo={empresa ? "Nenhuma pesquisa desta empresa" : "Nenhuma pesquisa ainda"} acao={botao}>
            Abra uma pesquisa para a empresa: os colaboradores respondem pelo celular, sem se identificar, e o resultado vai para o PGR.
          </Vazio>
        ) : (
          <div className="table-scroll">
            <table className="t sst-t sst-cartoes">
              <thead><tr>
                <th>Pesquisa</th>{!empresa && <th>Empresa</th>}<th>Situação</th><th className="r">Respostas</th><th className="r">Participação</th>
                <th>Fatores por nível</th><th>Período</th>
              </tr></thead>
              <tbody>
                {lista.map((p) => {
                  const r = resumo(p);
                  const espera = <span className="ps-carregando" aria-hidden="true" />;
                  return (
                    <tr key={p.id} className="click" onClick={() => abrir(p.id)}>
                      <td className="larga sst-cel-titulo">
                        <button type="button" className="sst-abrir" data-pesquisa={p.id} onClick={(e) => { e.stopPropagation(); abrir(p.id); }}>{p.titulo}</button>
                      </td>
                      {!empresa && <td className="media" data-rotulo="Empresa">{p.empresa}</td>}
                      <td data-rotulo="Situação"><Situacao p={p} /></td>
                      <td className="num r" data-rotulo="Respostas">
                        {p.respostas}{r && r.ativos > 0 && <span className="tiny muted sst-sub">de {plural(r.ativos, "ativo", "ativos")}</span>}
                      </td>
                      <td className="num r" data-rotulo="Participação">{r === undefined ? espera : porcento(r?.participacao)}</td>
                      <td data-rotulo="Fatores por nível">{r === undefined ? espera : r ? <NiveisChips r={r} aberta={p.status === "aberta"} /> : <span className="faint">—</span>}</td>
                      <td className="num sst-junto" data-rotulo="Período">{periodo(p)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {janela}
    </>
  );
}

/** The method in a few lines, folded once the clinic has surveys (open on the first visit). */
function ComoFunciona({ fatores, itens, inicial }: { fatores: Record<string, string>; itens: number; inicial: boolean }) {
  const [aberto, setAberto] = useState(inicial);
  const nomes = Object.values(fatores);
  return (
    <details className="card flush ps-explica" open={aberto} onToggle={(e) => setAberto(e.currentTarget.open)}>
      <summary>
        <ShieldCheck size={18} className="ps-icone" aria-hidden />
        <span className="col">
          <b>Como funciona a avaliação psicossocial</b>
          <span className="small muted">Anônima, pelo celular, uns 3 minutos. O resultado vai para o inventário do PGR.</span>
        </span>
        <ChevronDown size={18} className="ps-seta" aria-hidden />
      </summary>
      <div className="ps-explica-corpo">
        <ul className="ps-pontos">
          <li><b>Anônima.</b> O colaborador abre o link no celular e escolhe só o setor: nada de nome, e-mail, documento ou IP junto da resposta.</li>
          <li><b>Rápida.</b> São {itens || "poucas"} afirmações sobre o dia a dia, de “nunca” a “sempre”, pensando nos últimos 6 meses: uns 3 minutos.</li>
          <li><b>Sem expor ninguém.</b> O resultado de um grupo só aparece com o mínimo de respostas que você escolher (5, se não mudar). Setores com menos aparecem juntos.</li>
          <li><b>Para o PGR.</b> Os fatores em nível moderado ou mais viram riscos psicossociais do inventário, com probabilidade e severidade sugeridas, para a equipe revisar.</li>
          <li><b>Não basta sozinho.</b> A NR-1 pede que a avaliação considere a organização do trabalho e ouça os trabalhadores (rodas de conversa, entrevistas,
            afastamentos e queixas) e que o plano de ação trate as causas.</li>
        </ul>
        {nomes.length > 0 && (
          <div className="ps-fatores-mte">
            <b className="small">Os {nomes.length} fatores de risco do guia do MTE</b>
            <ol>{nomes.map((n) => <li key={n}>{n}</li>)}</ol>
          </div>
        )}
      </div>
    </details>
  );
}

/* ================================================================ a new survey */
function NovaPesquisa({ empresa, onClose, onCriada }: { empresa: string; onClose: () => void; onCriada: (p: Pesquisa) => void }) {
  const act = useAction();
  const [inicial] = useState(() => ({ empresa, todos: true, setores: [] as number[], minimo: "5", titulo: "" }));
  const [f, setF] = useState(inicial);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  const { data: emp, error: erroEmp, reload: recarregarEmp } = useData<Empresa>(f.empresa ? `/oc/empresas/${f.empresa}` : null);
  const certa = emp && String(emp.id) === f.empresa ? emp : null;
  const setores = (certa?.setores ?? []).filter((s) => s.ativo);
  const marcar = (id: number) => setF((x) => ({ ...x, setores: x.setores.includes(id) ? x.setores.filter((s) => s !== id) : [...x.setores, id] }));
  const minimo = Number(f.minimo);
  const minimoOk = /^\d+$/.test(f.minimo.trim()) && minimo >= 3 && minimo <= 50;
  // the active workers the survey reaches (app/psicossocial._ativos): the whole company, or the sectors marked
  const escopo = !certa ? null : f.todos || !setores.length ? certa.contagens.ativos
    : setores.filter((s) => f.setores.includes(s.id)).reduce((t, s) => t + s.trabalhadores, 0);
  const falta = !f.empresa ? "Escolha a empresa." : !f.todos && setores.length > 0 && !f.setores.length ? "Marque pelo menos um setor."
    : !minimoOk ? "O mínimo vai de 3 a 50 respostas." : "";
  const sujo = JSON.stringify(f) !== JSON.stringify(inicial);
  const nome = certa ? certa.nome_fantasia || certa.razao_social || certa.nome : "";
  const salvar = async () => {
    const corpo = { titulo: f.titulo.trim() || undefined, setores: f.todos ? [] : f.setores, minimo };
    const p = await act(() => api.post<Pesquisa>(`/oc/empresas/${f.empresa}/psicossocial`, corpo), "Pesquisa aberta. Agora é mandar o link para a empresa.");
    if (p) onCriada(p);
  };
  return (
    <Drawer title="Nova pesquisa psicossocial" onClose={onClose} sujo={sujo}
      sub="Anônima, pelo celular, uns 3 minutos. Depois você recebe o link, uma mensagem pronta e um QR code para a empresa divulgar."
      footer={<>
        {falta && <span className="small muted" role="status" style={{ marginRight: "auto" }}>{falta}</span>}
        <button type="button" className="btn ghost" onClick={onClose}>Cancelar</button>
        <button type="button" className="btn primary" disabled={!!falta} onClick={salvar}>Abrir a pesquisa</button>
      </>}>
      <div className="form">
        <Field label="Empresa" obrigatorio>
          <EmpresaSelect value={f.empresa} onChange={(v) => setF((x) => ({ ...x, empresa: v, setores: [] }))} />
        </Field>
        {f.empresa && (
          <fieldset className="sst-grupo">
            <legend>Quem responde</legend>
            {erroEmp && !certa ? (
              <span className="small sst-erro" role="alert">{erroEmp} <button type="button" className="btn sm" onClick={recarregarEmp}>Tentar de novo</button></span>
            ) : !certa ? <span className="small muted">Carregando os setores da empresa...</span>
              : setores.length === 0 ? (
                <span className="small muted">A empresa não tem setores cadastrados: todos respondem e o resultado sai só da empresa toda. Para ver por setor, cadastre os setores na empresa.</span>
              ) : <>
                <label className="ps-escolha"><input type="radio" name="ps-escopo" checked={f.todos} onChange={() => set("todos", true)} />Todos os setores</label>
                <label className="ps-escolha"><input type="radio" name="ps-escopo" checked={!f.todos} onChange={() => set("todos", false)} />Só alguns setores</label>
                {!f.todos && (
                  <div className="sst-funcoes" role="group" aria-label="Setores na pesquisa">
                    {setores.map((s) => (
                      <label key={s.id}>
                        <input type="checkbox" checked={f.setores.includes(s.id)} onChange={() => marcar(s.id)} />
                        <span>{s.nome} <span className="tiny muted">({plural(s.trabalhadores, "pessoa", "pessoas")})</span></span>
                      </label>
                    ))}
                  </div>
                )}
                <span className="hint">O colaborador escolhe o setor ao responder. O resultado sai da empresa toda e de cada setor que chegar ao mínimo de respostas.</span>
              </>}
            {escopo !== null && (f.todos || !setores.length || f.setores.length > 0) && (
              <span className="small">{plural(escopo, "colaborador ativo", "colaboradores ativos")} na pesquisa.</span>
            )}
          </fieldset>
        )}
        <Field label="Mínimo de respostas por grupo"
          hint="Para ninguém ser identificado: o resultado de um setor, e o da empresa toda, só aparece com pelo menos este número de respostas. Setores com menos aparecem juntos. O padrão é 5.">
          <input className="input" type="number" inputMode="numeric" min={3} max={50} value={f.minimo} onChange={(e) => set("minimo", e.target.value)} style={{ maxWidth: 140 }} />
        </Field>
        {minimoOk && escopo !== null && escopo > 0 && escopo < minimo && (
          <p className="note small" style={{ margin: 0 }}>
            A pesquisa chega a {plural(escopo, "colaborador ativo", "colaboradores ativos")}: com mínimo de {minimo}, o resultado não vai aparecer. Inclua mais setores ou diminua o mínimo.
          </p>
        )}
        {minimoOk && minimo < 5 && (
          <p className="note small" style={{ margin: 0 }}>Com menos de 5 respostas por grupo, fica mais fácil adivinhar quem respondeu o quê num setor pequeno. Use só numa empresa muito pequena.</p>
        )}
        <Field label="Título" hint="Vazio: o título padrão, com o ano e o nome da empresa.">
          <input className="input" value={f.titulo} maxLength={120} placeholder={nome ? `Pesquisa de fatores psicossociais ${new Date().getFullYear()}: ${nome}` : ""}
            onChange={(e) => set("titulo", e.target.value)} />
        </Field>
      </div>
    </Drawer>
  );
}

/* ================================================================ one survey */
function Detalhe({ pid, voltar, listaHref }: { pid: string; voltar: () => void; listaHref: string }) {
  const { pode } = useAcesso();
  const muda = podeMudar(pode);
  const act = useAction();
  const toast = useToast();
  const confirmar = useConfirmar();
  const { data: p, error, reload } = useData<Pesquisa>(`/oc/psicossocial/${pid}`);
  const [incluidos, setIncluidos] = useState<number | null>(null);
  const titulo = useRef<HTMLHeadingElement>(null);
  const focado = useRef(false);
  // opened from the list or from a link: the focus goes to the survey's name, where a screen reader starts reading
  useEffect(() => {
    if (p && !focado.current) { focado.current = true; titulo.current?.focus({ preventScroll: true }); }
  }, [p]);
  const volta = <button type="button" className="btn sm ghost ps-voltar" onClick={voltar}><ArrowLeft size={15} />Todas as pesquisas</button>;
  if (error && !p) return <>{volta}<ErrorBox msg={error} retry={reload} voltar={{ href: listaHref, rotulo: "Ver as pesquisas" }} /></>;
  if (!p) return <>{volta}<Loading /></>;
  const r: Resultado = p.resultado ?? { respostas: p.respostas, minimo: p.minimo, ativos: 0, participacao: null, geral: null, setores: [], aviso: null };
  const base = `/oc/psicossocial/${p.id}`;
  const pgr = pgrDe(p.empresa_id);
  const aberta = p.status === "aberta";
  const c = contar(piores(r));
  const encerrar = () => act(() => api.post(`${base}/encerrar`, {}), "Pesquisa encerrada: o link não recebe mais respostas.");
  const reabrir = () => act(() => api.post(`${base}/reabrir`, {}), "Pesquisa reaberta: o link volta a receber respostas.");
  const levar = async () => {
    if (!r.geral) { toast(r.aviso ?? `O resultado aparece com pelo menos ${r.minimo} respostas.`, true); return; }
    const vai = paraOPgr(r, p);
    if (!(await confirmar({
      titulo: p.aplicada_em ? "Atualizar o PGR com esta pesquisa?" : "Levar o resultado ao PGR?", confirmar: p.aplicada_em ? "Atualizar no PGR" : "Levar ao PGR", cancelar: "Agora não",
      texto: (
        <div className="col" style={{ gap: 10 }}>
          <p>Os fatores em nível moderado ou mais entram no inventário de riscos do PGR da empresa ({p.empresa}) como riscos psicossociais, com a probabilidade e a
            severidade sugeridas, {vai.setores.length ? `por setor: ${vai.setores.join(", ")}` : "da empresa toda"}.{" "}
            <b>{vai.fatores ? `${plural(vai.fatores, "fator vai", "fatores vão")} para o inventário.` : "Nenhum fator está em nível moderado ou mais: nada vai para o inventário."}</b></p>
          {vai.deFora.length > 0 && (
            <p>Ficam de fora os setores sem resultado próprio ({vai.deFora.join(", ")}){r.setores.some((g) => g.setor_id === null) ? ", que aparecem juntos em “Outros setores”" : ""}:
              avalie-os com a equipe e, se for o caso, inclua os fatores deles no inventário.</p>
          )}
          <p>É um ponto de partida: revise cada fator com a equipe de SST e com os trabalhadores antes de fechar o plano de ação.
            {p.aplicada_em ? " Os fatores que esta pesquisa já levou são atualizados, sem repetir." : ""}</p>
        </div>
      ),
    }))) return;
    const x = await act(() => api.post<Pesquisa & { incluidos: number }>(`${base}/aplicar`, {}));
    if (!x) return;
    setIncluidos(x.incluidos);
    toast(x.incluidos ? `${plural(x.incluidos, "fator entrou", "fatores entraram")} no inventário do PGR.` : "Nenhum fator em nível moderado ou mais: nada entrou no inventário.",
      false, { rotulo: "Abrir o PGR", fazer: () => navigate(pgr) });
  };
  const apagar = async () => {
    if (!(await confirmar({
      titulo: "Apagar esta pesquisa?", confirmar: "Apagar a pesquisa", cancelar: "Manter", perigo: true,
      texto: `${p.respostas ? `As ${plural(p.respostas, "resposta", "respostas")} e o resultado somem` : "A pesquisa some"} e o link para de funcionar. `
        + "Os riscos que ela já levou ao PGR continuam no inventário. Não dá para desfazer.",
    }))) return;
    // only the filtered lists refresh: this screen, about to go, would ask for the survey just deleted (a 404); the list
    // without a filter is not on the screen now and loads fresh when it opens
    if (await act(() => api.del(base), "Pesquisa apagada.", ["/oc/psicossocial?"]) !== null) navigate(listaHref, true);
  };
  return (
    <>
      {volta}
      <section className="card ps-cabeca" aria-labelledby="ps-det-h">
        <div className="col">
          <Situacao p={p} />
          <h2 id="ps-det-h" ref={titulo} tabIndex={-1}>{p.titulo}</h2>
          <span className="small muted">
            {p.empresa} · aberta em {dataBr(p.criado_em)}{p.criado_por ? ` por ${p.criado_por}` : ""}{p.encerrada_em ? ` · encerrada em ${dataBr(p.encerrada_em)}` : ""}
          </span>
          {p.setores.length > 0 && <span className="small muted">Setores: {p.setores.map((s) => s.nome).join(", ")}.</span>}
        </div>
        <div className="ps-acoes">
          <button type="button" className="btn" onClick={() => abrirFolha(`${base}/relatorio`)}><FileText size={16} />Relatório</button>
          {muda && (aberta
            ? <button type="button" className="btn" onClick={encerrar}><Lock size={16} />Encerrar</button>
            : <button type="button" className="btn" onClick={reabrir}><LockOpen size={16} />Reabrir</button>)}
          {muda && (
            <button type="button" className={`btn ${r.geral ? "primary" : ""}`} onClick={levar}>
              <Workflow size={16} />{p.aplicada_em ? "Atualizar no PGR" : "Levar ao PGR"}
            </button>
          )}
        </div>
      </section>

      <div className="kstrip">
        <Kpi lead label="Respostas" value={r.respostas}
          sub={r.geral ? "o resultado já aparece" : aberta ? `faltam ${Math.max(1, r.minimo - r.respostas)} para o resultado` : `abaixo do mínimo de ${r.minimo}`} />
        <Kpi label="Participação" value={porcento(r.participacao)}
          sub={!r.ativos ? "sem colaboradores ativos no cadastro" : r.participacao != null && r.participacao > 100 ? "mais respostas que colaboradores no cadastro"
            : `de ${plural(r.ativos, "colaborador ativo", "colaboradores ativos")}`} />
        <Kpi label="Mínimo por grupo" value={r.minimo} sub="para ninguém ser identificado" />
        <Kpi label="Fatores altos ou críticos" value={r.geral ? c.critico + c.alto : "—"} bad={c.critico + c.alto > 0}
          sub={r.geral ? (r.setores.length ? "na empresa toda ou em algum setor" : "na empresa toda") : "aguardando o mínimo"} />
      </div>

      {(incluidos !== null || p.aplicada_em) && (
        <div className="callout ps-feito">
          <span>
            <ShieldCheck size={16} aria-hidden />
            {incluidos !== null
              ? <b>{incluidos ? `${plural(incluidos, "fator entrou", "fatores entraram")} no inventário do PGR.` : "Nenhum fator ficou em nível moderado ou mais."}</b>
              : <b>Levada ao PGR em {dataBr(p.aplicada_em)}.</b>}
            <span>{incluidos === 0 ? "Nada entrou no inventário; o relatório fica como registro da avaliação."
              : "Revise cada fator com a equipe e com os trabalhadores e inclua as medidas no plano de ação."}</span>
          </span>
          <a className="btn sm" href={pgr} onClick={onLink(pgr)}>Abrir o PGR da empresa</a>
        </div>
      )}

      <div className="ps-grade">
        <section className="card ps-resultado" aria-labelledby="ps-res-h">
          <div className="ps-titulo">
            <div className="col">
              <h3 id="ps-res-h">Resultado</h3>
              <span className="small muted">Pontuação de 0 a 100 por fator, do maior para o menor: quanto maior, mais exposição.</span>
            </div>
          </div>
          {r.geral ? <Grupos r={r} p={p} /> : <Aguardando r={r} aberta={aberta} muda={muda} />}
          <ComoLer />
        </section>
        <Divulgar p={p} muda={muda} />
      </div>

      {muda && (
        <div className="ps-zona">
          <button type="button" className="btn sm ghost danger" onClick={apagar}><Trash2 size={14} />Apagar esta pesquisa</button>
          <span className="tiny muted">Somem as respostas e o resultado; o que já foi para o PGR fica no inventário.</span>
        </div>
      )}
    </>
  );
}

/** Below the minimum: how far the survey is from showing anything. */
function Aguardando({ r, aberta, muda }: { r: Resultado; aberta: boolean; muda: boolean }) {
  const pct = Math.min(100, (r.respostas / Math.max(1, r.minimo)) * 100);
  return (
    <div className="ps-aguarda">
      <Hourglass size={20} aria-hidden />
      <div className="col">
        <b>{aberta ? "Aguardando respostas" : "A pesquisa terminou sem o mínimo de respostas"}</b>
        <p className="small">{r.aviso ?? `O resultado aparece com pelo menos ${r.minimo} respostas (hoje: ${r.respostas}).`}</p>
        <span className="ps-meta" aria-hidden="true"><i style={{ width: `${pct}%` }} /></span>
        <p className="tiny muted">Para ninguém ser identificado, nenhum grupo aparece com menos de {r.minimo} respostas. {aberta
          ? "Se a participação estiver baixa, peça à empresa para lembrar a equipe e reforçar que a pesquisa é anônima."
          : muda ? "Reabra a pesquisa para receber mais respostas." : ""}</p>
      </div>
    </div>
  );
}

/** The whole company and each sector with its own result: one group at a time, the factors as bars from the highest. */
function Grupos({ r, p }: { r: Resultado; p: Pesquisa }) {
  const [chave, setChave] = useState("geral");
  const grupos = [
    { chave: "geral", rotulo: "Empresa toda", n: r.respostas, fatores: r.geral ?? {}, outros: false },
    ...r.setores.map((g) => ({ chave: g.setor_id ? `s${g.setor_id}` : "outros", rotulo: g.setor_id ? g.setor : "Outros setores", n: g.n, fatores: g.fatores, outros: !g.setor_id })),
  ];
  const g = grupos.find((x) => x.chave === chave) ?? grupos[0];
  const proprios = new Set(r.setores.map((x) => x.setor_id).filter((x): x is number => x !== null));
  const semProprio = p.setores.filter((s) => !proprios.has(s.id)).map((s) => s.nome);
  const temOutros = r.setores.some((x) => !x.setor_id);
  const nota = g.outros ? `Setores com menos de ${r.minimo} respostas cada, somados para ninguém ser identificado (${plural(g.n, "resposta", "respostas")}).`
    : g.chave !== "geral" ? `${plural(g.n, "resposta", "respostas")} deste setor.`
      : p.setores.length > 1 && semProprio.length === p.setores.length ? `Nenhum setor chegou a ${r.minimo} respostas sozinho: por enquanto, só a empresa toda.`
        : semProprio.length && p.setores.length > 1
          ? `Sem resultado próprio (menos de ${r.minimo} respostas cada): ${semProprio.join(", ")}. As respostas deles contam aqui${temOutros ? " e em “Outros setores”" : ""}.`
          : "";
  const nomeGrupo = g.chave === "geral" ? "da empresa toda" : g.outros ? "dos outros setores, juntos" : `do setor ${g.rotulo}`;
  return (
    <>
      {grupos.length > 1 && (
        <div className="toggle-row wrap ps-grupos" role="group" aria-label="Ver o resultado de">
          {grupos.map((x) => (
            <button key={x.chave} type="button" className={`opt ${x.chave === g.chave ? "on" : ""}`} aria-pressed={x.chave === g.chave} onClick={() => setChave(x.chave)}>
              {x.rotulo}<span className="n">{x.n}<span className="sr-only"> respostas</span></span>
            </button>
          ))}
        </div>
      )}
      <div>
        <div className="ps-escala" aria-hidden="true"><span>Fator de risco</span><span><span>0</span><span>50</span><span>100</span></span><span /><span>Nível</span></div>
        <ol className="ps-fatores" aria-label={`Fatores ${nomeGrupo}, do maior para o menor`}>
          {ordenados(g.fatores).map((f) => <LinhaFator key={f.nome} f={f} />)}
        </ol>
      </div>
      {nota && <p className="ps-nota-grupo">{nota}</p>}
    </>
  );
}

/** One factor: the name, the score as a bar in the level's colour (0 to 100), the number and the level. A screen reader
 *  hears "Excesso de demandas: 75 de 100, nível Alto"; the bar itself is only drawn. */
function LinhaFator({ f }: { f: Fator }) {
  const pct = Math.max(0, Math.min(100, f.pontos));
  const tom = f.nivel.tom === "ok" || f.nivel.tom === "warn" || f.nivel.tom === "bad" ? f.nivel.tom : undefined;
  return (
    <li className="ps-fator">
      <span className="ps-fator-nome">{f.nome}<span className="sr-only">:</span></span>
      <span className="ps-trilho" aria-hidden="true"><i className={tom} style={{ width: pct > 0 ? `max(${pct}%, 3px)` : 0 }} /></span>
      <span className="ps-fator-pontos">{numero(f.pontos)}<span className="sr-only"> de 100, nível</span></span>
      <span className="ps-fator-nivel"><Chip tone={f.nivel.tom} dot={f.nivel.nivel === "Crítico"}>{f.nivel.nivel}</Chip></span>
    </li>
  );
}

/** How the score and the level are made, with the PGR's criterion (the same as every other risk of the inventory). */
function ComoLer() {
  const { data: cat } = useCatalogoOc();
  return (
    <details className="ps-como">
      <summary><ChevronDown size={16} className="ps-seta" aria-hidden />Como ler o resultado</summary>
      <div className="ps-como-corpo">
        <p>Cada colaborador marcou com que frequência vive cada situação, de “nunca” a “sempre”, pensando nos últimos 6 meses. A pontuação do fator vai de 0
          (todos “nunca”) a 100 (todos “sempre”). Cada quinto da barra é um degrau da probabilidade, de 1 a 5.</p>
        <p>O nível sugerido multiplica essa probabilidade pela severidade do fator na matriz do PGR, com o mesmo critério dos outros riscos:</p>
        {cat && (
          <ul className="ps-niveis">
            {cat.niveis.map((n, i) => (
              <li key={n.nome}><span><Chip tone={n.tom} dot={i === cat.niveis.length - 1}>{n.nome}</Chip></span><span>{n.acao}</span></li>
            ))}
          </ul>
        )}
        <p className="note brand small" style={{ margin: 0 }}>O questionário é um ponto de partida. A NR-1 pede que a avaliação considere a organização do trabalho e ouça os
          trabalhadores (rodas de conversa, entrevistas, afastamentos e queixas), e que o plano de ação trate as causas, não só os sintomas.</p>
      </div>
    </details>
  );
}

/* ---------------------------------------------------------------- spreading the link */
function Divulgar({ p, muda }: { p: Pesquisa; muda: boolean }) {
  const toast = useToast();
  const { marca } = useApp();
  const url = enderecoDe(p);
  const aberta = p.status === "aberta";
  const [qr, setQr] = useState("");
  const [cartaz, setCartaz] = useState<string | null>(null);
  useEffect(() => {
    let vivo = true;
    import("qrcode").then((m) => m.default.toDataURL(url, { margin: 1, width: 280, color: { dark: "#081113", light: "#FFFFFF" } }))
      .then((d) => { if (vivo) setQr(d); }, () => { if (vivo) setQr(""); });
    return () => { vivo = false; };
  }, [url]);
  const mensagem = textoConvite(p, url);
  const assunto = `Pesquisa anônima sobre as condições de trabalho (${p.empresa})`;
  const zap = `https://wa.me/?text=${encodeURIComponent(mensagem)}`;
  const email = `mailto:?subject=${encodeURIComponent(assunto)}&body=${encodeURIComponent(mensagem)}`;
  // the poster's QR code bigger than the screen's, so it prints sharp at 9.5 cm
  const imprimir = () => {
    import("qrcode").then((m) => m.default.toDataURL(url, { margin: 1, width: 720, color: { dark: "#081113", light: "#FFFFFF" } }))
      .then(setCartaz, () => toast("Não deu para montar o QR code. Tente de novo.", true));
  };
  return (
    <section className="card ps-divulgar" aria-labelledby="ps-div-h">
      <div className="col" style={{ gap: 2 }}>
        <h3 id="ps-div-h">Divulgar o link</h3>
        <span className="small muted">A empresa repassa aos colaboradores: no grupo de WhatsApp, por e-mail ou num cartaz no mural.</span>
      </div>
      {!aberta && (
        <p className="note small" style={{ margin: 0 }}>A pesquisa está encerrada: quem abrir o link vê que ela terminou.{muda ? " Reabra para receber mais respostas." : ""}</p>
      )}
      <div className="ps-bloco">
        <span className="ps-rotulo" id="ps-link-r">Link da pesquisa</span>
        <span className="code ps-url" aria-labelledby="ps-link-r">{url}</span>
        <div className="ps-botoes">
          <Copiar texto={url} rotulo="Copiar o link" />
          <a className="btn sm ghost" href={url} target="_blank" rel="noopener">Ver como o colaborador vê<ExternalLink size={13} aria-hidden /></a>
        </div>
      </div>
      {aberta && (
        <div className="ps-bloco">
          <span className="ps-rotulo" id="ps-msg-r">Mensagem pronta</span>
          <p className="ps-msg" aria-labelledby="ps-msg-r">{mensagem}</p>
          <div className="ps-botoes">
            <Copiar texto={mensagem} rotulo="Copiar a mensagem" />
            <a className="btn sm" href={zap} target="_blank" rel="noopener noreferrer"><MessageCircle size={14} />WhatsApp</a>
            <a className="btn sm" href={email}><Mail size={14} />E-mail</a>
          </div>
        </div>
      )}
      {aberta && (
        <div className="ps-qr">
          {qr ? <img src={qr} alt="QR code do link da pesquisa" width={132} height={132} /> : <span className="ps-qr-vazio" aria-hidden="true" />}
          <div className="col">
            <b className="small">Cartaz com QR code</b>
            <span className="tiny muted">Para o mural, o refeitório ou o relógio de ponto: quem aponta a câmera do celular abre a pesquisa.</span>
            <div className="ps-botoes">
              <button type="button" className="btn sm" onClick={imprimir}><Printer size={14} />Imprimir o cartaz</button>
              {qr && <a className="btn sm" href={qr} download={`qr-pesquisa-${p.id}.png`}><Download size={14} />Baixar o QR code</a>}
            </div>
          </div>
        </div>
      )}
      {cartaz && <Cartaz p={p} url={url} qr={cartaz} clinica={marca?.nome_consultorio ?? ""} onFim={() => setCartaz(null)} />}
    </section>
  );
}

/** The poster for a notice board: on paper only (psicossocial.css, body.ps-imprimindo), printed as soon as its QR code is
 *  decoded, gone after the print dialog closes. */
function Cartaz({ p, url, qr, clinica, onFim }: { p: Pesquisa; url: string; qr: string; clinica: string; onFim: () => void }) {
  const fim = useRef(onFim);
  useEffect(() => { fim.current = onFim; });
  useEffect(() => {
    let vivo = true, quadro = 0;
    document.body.classList.add("ps-imprimindo");
    const acabar = () => { document.body.classList.remove("ps-imprimindo"); fim.current(); };
    window.addEventListener("afterprint", acabar);
    const img = document.querySelector<HTMLImageElement>("#ps-cartaz img");
    void (img ? img.decode().catch(() => undefined) : Promise.resolve()).then(() => { if (vivo) quadro = window.requestAnimationFrame(() => window.print()); });
    return () => {
      vivo = false;
      window.cancelAnimationFrame(quadro);
      window.removeEventListener("afterprint", acabar);
      document.body.classList.remove("ps-imprimindo");
    };
  }, []);
  const conteudo: ReactNode = (
    <div id="ps-cartaz" aria-hidden="true">
      {clinica && <span className="ps-c-clinica">{clinica}</span>}
      <h1>Pesquisa anônima sobre o seu trabalho</h1>
      <span className="ps-c-empresa">{p.empresa}</span>
      <img src={qr} alt="" />
      <span className="ps-c-passo">Aponte a câmera do celular para o código e responda. Leva uns 3 minutos.</span>
      <p className="ps-c-sigilo">Não pede nome, e-mail nem documento: ninguém fica sabendo o que você respondeu. O resultado sai só somado por setor.</p>
      <span className="ps-c-url">{url}</span>
      <span className="ps-c-pe">Avaliação dos fatores de risco psicossociais do trabalho (NR-1)</span>
    </div>
  );
  return createPortal(conteudo, document.body);
}
