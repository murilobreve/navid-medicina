/** Meu site: the consultório's own site (app/meusite.py) and its articles (app/artigos.py), on the psychologist's side.
 *  The wizard asks a lot in six short steps, every question optional (sobre você, formação, quem você atende, como e
 *  onde, visual do site, do seu jeito), keeps each answer as it is given and sends what belongs to the consultório
 *  (where and how it sees people) to the profile. The AI reads every answer and makes the first draft (or the site is
 *  made without it); the psychologist turns sections on and off, puts them in order, rewrites any of them, sees the
 *  draft beside it and publishes when ready. What was skipped shows in the editor with a way to complete it. */
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { ArrowDown, ArrowLeft, ArrowUp, Bold, Check, Copy, ExternalLink, Heading2, Italic, List, Monitor, Palette, Pencil, Plus, Smartphone, Sparkles, Trash2, Undo2, X } from "lucide-react";
import { useApp } from "../App";
import { api } from "../lib/api";
import { hm, parse } from "../lib/format";
import { navigate, onLink, useLocation } from "../lib/router";
import { proximas } from "../lib/posts";
import { capaComoImagem, desenharCapa } from "../lib/capaArtigo";
import { verificar } from "../lib/etica";
import { PALETAS, PADRAO, iniciais, sobre as textoSobre, type Marca } from "../lib/marca";
import { changed, Chip, Drawer, Field, Loading, PageHead, useAction, useData, useToast, Vazio } from "../components/ui";
import { Cena } from "../components/Desenhos";
import { Corpo } from "../components/Corpo";
import { CotaIA, useCotaIA } from "../components/CotaIA";
import { CampoFotos, useFotoPerfil } from "../components/Fotos";
import type {
  Artigo, ArtigosLista, BaseSite, CadastroSite, CapaTipo, FaltaSite, ItemFormacao, ItemSite, PassoSite, SecaoSite, SiteEstado,
  TipoFormacao, TipoSecao, TomSite, VisualSite,
} from "../lib/types";
import "../site.css";

const COM_IA: TipoSecao[] = ["sobre", "como", "temas", "primeira", "perguntas", "contato"];
const PEDIDOS = ["Mais curto", "Mais acolhedor", "Mais simples", "Outra versão"];
const TONS: Record<TomSite, string> = { acolhedor: "Caloroso e gentil", direto: "Claro e objetivo", leve: "Leve e próximo" };
const DE_ONDE: Partial<Record<TipoSecao, string>> = {
  horarios: "Os horários vêm da sua agenda. Para eles aparecerem, ligue Horários livres em Divulgação, Link na bio.",
  equipe: "A equipe vem de Configurações, Personalizar com IA, em Equipe.",
  espaco: "Até quatro fotos do lugar, recortadas em 4:3. A seção aparece quando há pelo menos uma.",
  artigos: "Mostra os três artigos publicados mais recentes. Escreva na aba Artigos.",
  onde: "Como e onde você atende. Vale para o app todo: a página do consultório, o Google e as mensagens.",
};
const ancora = (t: TipoSecao) => (t === "capa" ? "inicio" : t);
const quando = (s: string) => { const d = parse(s); return `${d.getDate()}/${d.getMonth() + 1} às ${hm(s)}`; };

/** The AI requests left for a feature, the bought ones included (components/CotaIA). While unknown, the buttons stay
 *  on: the server refuses an AI request over the limit and offers to buy more. */
function useRestam(recurso: "site" | "artigo"): number {
  const c = useCotaIA(recurso);
  return c ? c.restantes : Infinity;
}

/** The line about the AI requests left (the shared component), or why there is no AI. */
function Cota({ recurso, ia = true }: { recurso: "site" | "artigo"; ia?: boolean }) {
  if (!ia) return <span className="small muted">A IA ainda não foi ligada neste servidor: o modelo sem IA usa o seu cadastro.</span>;
  return <CotaIA recurso={recurso} />;
}

export default function MeuSite() {
  const loc = useLocation();
  const seg = loc.path.split("/").filter(Boolean);
  if (seg[1] === "artigos" && seg[2]) return <EditorArtigo key={seg[2]} id={Number(seg[2])} />;
  const aba = loc.params.get("aba") === "artigos" ? "artigos" : "site";
  return (
    <>
      <PageHead title="Meu site" sub="O site do seu consultório: a IA monta a base com o que você conta, você ajusta cada seção e publica. E os artigos, que levam o site ao Google." />
      <div className="toggle-row" role="tablist">
        {([["site", "Site"], ["artigos", "Artigos"]] as const).map(([k, l]) => (
          <button key={k} type="button" role="tab" aria-selected={aba === k} className={`opt ${aba === k ? "on" : ""}`}
            onClick={() => navigate(k === "site" ? "/site" : "/site?aba=artigos", true)}>{l}</button>
        ))}
      </div>
      {aba === "site" ? <AbaSite /> : <AbaArtigos ideia={loc.params.get("ideia")} />}
    </>
  );
}

/* ================================================================ the site */
const PASSOS: PassoSite[] = ["sobre", "formacao", "publico", "onde", "visual", "jeito"];

function AbaSite() {
  const loc = useLocation();
  const pedido = loc.params.get("passo") as PassoSite | null;
  const { data } = useData<SiteEstado>("/site");
  const [e, setE] = useState<SiteEstado | null>(null);
  const [montar, setMontar] = useState<PassoSite | null>(null);
  useEffect(() => { if (data) setE(data); }, [data]);
  useEffect(() => { if (pedido && PASSOS.includes(pedido)) setMontar(pedido); }, [pedido]);
  if (!e) return <Loading />;
  const sair = (n?: SiteEstado) => { if (n) setE(n); setMontar(null); if (pedido) navigate("/site", true); };
  if (!e.rascunho || montar) return <Assistente key={montar ?? "novo"} e={e} inicio={montar ?? "sobre"} onPronto={sair} onVoltar={e.rascunho ? sair : undefined} />;
  return <EditorSite e={e} setE={setE} onMontar={(p) => setMontar(p)} />;
}

/** Chips to choose from, and one of the psychologist's own. */
function Escolhas({ opcoes, valor, set, max, outro, rotulo }: { opcoes: string[]; valor: string[]; set: (v: string[]) => void; max: number; outro?: string; rotulo: string }) {
  const [novo, setNovo] = useState("");
  const todas = [...opcoes, ...valor.filter((v) => !opcoes.includes(v))];
  const alternar = (x: string) => set(valor.includes(x) ? valor.filter((v) => v !== x) : valor.length < max ? [...valor, x] : valor);
  const somar = (ev: FormEvent) => { ev.preventDefault(); const t = novo.trim(); if (t && !valor.includes(t) && valor.length < max) set([...valor, t]); setNovo(""); };
  return (
    <div className="col" style={{ gap: 10 }}>
      {todas.length > 0 && (
        <div className="pz-fichas" role="group" aria-label={rotulo}>
          {todas.map((x) => <button key={x} type="button" className="pz-ficha" aria-pressed={valor.includes(x)} onClick={() => alternar(x)}>{x}</button>)}
        </div>
      )}
      {outro && (
        <form className="row" style={{ gap: 8 }} onSubmit={somar}>
          <input className="input" value={novo} maxLength={40} onChange={(ev) => setNovo(ev.target.value)} placeholder={outro} aria-label={outro} />
          <button type="submit" className="btn sm" disabled={!novo.trim()}><Plus size={14} />Somar</button>
        </form>
      )}
    </div>
  );
}

/** A group of questions with its title, as a fieldset. */
function Grupo({ titulo, dica, children }: { titulo: string; dica?: string; children: ReactNode }) {
  return (
    <fieldset className="grupo-site">
      <legend>{titulo}</legend>
      {dica && <span className="hint">{dica}</span>}
      {children}
    </fieldset>
  );
}

/** Radio cards, with a picture or a description each. */
function Cartoes<K extends string>({ rotulo, opcoes, valor, set, className = "" }: { rotulo: string; opcoes: [K, string, ReactNode?][]; valor: K; set: (v: K) => void; className?: string }) {
  return (
    <div className={`cartoes-site ${className}`} role="radiogroup" aria-label={rotulo}>
      {opcoes.map(([k, nome, extra]) => (
        <button key={k} type="button" role="radio" aria-checked={valor === k} className={`cartao-site ${valor === k ? "on" : ""}`} onClick={() => set(k)}>
          {extra}<b>{nome}</b>
          {valor === k && <Check size={15} className="cartao-check" aria-hidden />}
        </button>
      ))}
    </div>
  );
}

const SUBS: Record<PassoSite, string> = {
  sobre: "Do seu jeito, com as suas palavras. A IA usa o que você escrever e não inventa formação, números ou métodos.",
  formacao: "Só o que você quiser mostrar. O que ficar em branco não aparece no site, e a IA não acrescenta nada.",
  publico: "Escolha quantos quiser. Se faltar algum, escreva e some.",
  onde: "Isso vale para o app todo: a página do consultório, o Google e as mensagens.",
  visual: "Estilo, cores, letras, capa e fotos. A prévia mostra cada escolha na hora.",
  jeito: "O tom dos textos e como as pessoas falam com você.",
};

type Editaveis = Pick<CadastroSite, "modalidade" | "cidade" | "end_uf" | "end_cep" | "end_logradouro" | "end_bairro" | "endereco_publico" | "mostrar_endereco" | "duracao" | "telefone" | "mostrar_whatsapp">;
/** The cover and the space's photos, saved as soon as they are chosen (ids of the photo library). */
type FotosCadastro = { capa?: string; galeria?: string[] };
const editaveis = (c: CadastroSite): Editaveis => ({ modalidade: c.modalidade, cidade: c.cidade, end_uf: c.end_uf, end_cep: c.end_cep, end_logradouro: c.end_logradouro,
  end_bairro: c.end_bairro, endereco_publico: c.endereco_publico, mostrar_endereco: c.mostrar_endereco, duracao: c.duracao, telefone: c.telefone, mostrar_whatsapp: c.mostrar_whatsapp });

/** Something for the AI to write from (meusite.tem_material): any answer of the wizard, or the profile's presentation.
 *  Without one, the screen says so before asking (the server refuses it too). */
const temMaterial = (b: BaseSite, c: CadastroSite, apresentacao: string) => !!(
  b.sobre_voce.trim() || b.link.trim() || b.formacao.some((f) => f.nome.trim() || f.instituicao.trim()) || b.anos !== null || b.publico.length
  || b.temas.length || b.idade_min !== null || b.idade_max !== null || b.como_chegar.trim() || b.acessibilidade.length || b.convenios.length
  || b.reembolso !== null || b.idiomas.length || c.modalidade || c.cidade.trim() || apresentacao.trim());

function Assistente({ e, inicio, onPronto, onVoltar }: { e: SiteEstado; inicio: PassoSite; onPronto: (n: SiteEstado) => void; onVoltar?: (n?: SiteEstado) => void }) {
  const { marca } = useApp();
  const toast = useToast();
  const [b, setB] = useState<BaseSite>(() => ({ ...e.respostas, sobre_voce: e.respostas.sobre_voce || marca?.apresentacao || "" }));
  const [cad, setCad] = useState<CadastroSite>(e.cadastro);
  const [faltas, setFaltas] = useState<FaltaSite[]>(e.faltas);
  const [i, setI] = useState(Math.max(0, PASSOS.indexOf(inicio)));
  const [versao, setVersao] = useState(0);
  const [trabalhando, setTrabalhando] = useState<"ia" | "modelo" | "salvando" | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const titulo = useRef<HTMLHeadingElement>(null);
  const restam = useRestam("site");
  const passo = PASSOS[i], ultimo = i === PASSOS.length - 1;
  const material = temMaterial(b, cad, marca?.apresentacao ?? "");
  // a step passed shows its check only when something in it was answered (a skipped one keeps its number)
  const respondido: Record<PassoSite, boolean> = {
    sobre: !!(b.sobre_voce.trim() || b.link.trim() || b.anos !== null), formacao: b.formacao.some((f) => f.nome.trim() || f.instituicao.trim()),
    publico: !!(b.publico.length || b.temas.length || b.idade_min !== null || b.idade_max !== null), onde: !!(cad.modalidade || cad.cidade.trim()),
    visual: !!(b.visual.estilo || b.visual.fonte || b.visual.capa || b.visual.logo || b.visual.cores === "proprias" || cad.capa || cad.galeria.length || marca?.foto_psi),
    jeito: true,
  };
  const primeiraVez = !e.rascunho && i === 0;
  const salvar = async (cadastro: Editaveis & FotosCadastro = editaveis(cad)) => {
    const r = await api.put<SiteEstado>("/site/respostas", { base: b, cadastro });
    setFaltas(r.faltas);
    return r;
  };
  // the answers are kept a moment after each change, so a reload or a closed tab loses nothing (the last step has no
  // "Continuar"). Over a site already started, the other steps keep "Cancelar" meaning it: they save on leaving the
  // step. The cadastro goes with the steps, where a wrong phone or CEP can be said
  const mudouB = useRef(false);
  useEffect(() => {
    if (!mudouB.current) { mudouB.current = true; return; }
    if (e.rascunho && !ultimo) return;
    const t = window.setTimeout(() => { api.put<SiteEstado>("/site/respostas", { base: b }).then((r) => setFaltas(r.faltas), () => { /* kept again on the next step */ }); }, 1200);
    return () => window.clearTimeout(t);
  }, [b]);  // eslint-disable-line react-hooks/exhaustive-deps
  const ir = async (n: number) => {
    setErro(null);
    try { await salvar(); } catch (x) { setErro((x as Error).message); return; }
    setI(n);
    window.scrollTo({ top: 0, behavior: "smooth" });
    requestAnimationFrame(() => titulo.current?.focus());
  };
  const voltarAoEditor = async () => {
    setTrabalhando("salvando"); setErro(null);
    try { const r = await salvar(); changed(); toast("Respostas salvas."); onVoltar?.(r); } catch (x) { setErro((x as Error).message); } finally { setTrabalhando(null); }
  };
  const montar = async (comIa: boolean) => {
    setTrabalhando(comIa ? "ia" : "modelo"); setErro(null);
    try {
      const r = await api.post<SiteEstado>(comIa ? "/site/ia" : "/site/padrao", { base: b, cadastro: editaveis(cad) });
      toast(comIa ? "Rascunho pronto. Revise cada seção e publique quando quiser." : "Rascunho pronto, feito com as suas respostas. Ajuste os textos com as suas palavras.");
      changed();
      onPronto(r);
    } catch (x) { setErro((x as Error).message); } finally { setTrabalhando(null); }
  };
  // photos and the look reach the preview at once (the photos are saved as they are chosen)
  const salvarFotos = async (c: FotosCadastro) => {
    try { await salvar({ ...editaveis(cad), ...c }); setVersao((v) => v + 1); } catch (x) { toast((x as Error).message, true); }
  };
  if (trabalhando === "ia") return <Trabalhando link={!!b.link} />;
  const visual = passo === "visual";
  return (
    <section className={`card assistente-site ${visual ? "largo" : ""}`} aria-labelledby="assistente-t">
      <div className="assistente-topo">
        {primeiraVez && <Cena nome="inicio-endereco" className="cena-lado" />}
        <div className="col" style={{ gap: 4, minWidth: 0 }}>
          <span className="contexto">Passo {i + 1} de {PASSOS.length}. Tudo é opcional.</span>
          <h2 id="assistente-t" ref={titulo} tabIndex={-1}>{primeiraVez ? "Seu site, pronto em alguns minutos" : e.passos[passo]}</h2>
          <p className="small muted" style={{ margin: 0 }}>{primeiraVez ? "Seis passos curtos. Responda o que quiser e pule o resto: a IA escreve a base com as suas respostas, e você revisa tudo antes de publicar." : SUBS[passo]}</p>
        </div>
      </div>
      <div className="assistente-progresso">
        <div className="assistente-barra" role="progressbar" aria-label="Progresso do assistente" aria-valuemin={1} aria-valuemax={PASSOS.length} aria-valuenow={i + 1}
          aria-valuetext={`Passo ${i + 1} de ${PASSOS.length}: ${e.passos[passo]}`}><i style={{ width: `${((i + 1) / PASSOS.length) * 100}%` }} /></div>
        <ol className="assistente-passos">
          {PASSOS.map((k, n) => (
            <li key={k} className={n === i ? "on" : n < i ? "feito" : ""}>
              <button type="button" onClick={() => n !== i && ir(n)} aria-current={n === i ? "step" : undefined}>
                {n < i && respondido[k] ? <Check size={13} aria-hidden /> : <b>{n + 1}</b>}<span>{e.passos[k]}</span>
              </button>
            </li>
          ))}
        </ol>
      </div>
      <div className={visual ? "assistente-visual" : ""}>
        <div className="form assistente-corpo">
          {passo === "sobre" && <PassoSobre b={b} setB={setB} />}
          {passo === "formacao" && <FormacaoEditor itens={b.formacao} set={(formacao) => setB({ ...b, formacao })} nomes={e.opcoes.formacoes} />}
          {passo === "publico" && <PassoPublico b={b} setB={setB} e={e} />}
          {passo === "onde" && <OndeCampos cad={cad} setCad={setCad} b={b} setB={setB} e={e} completo />}
          {passo === "visual" && <PassoVisual b={b} setB={setB} cad={cad} setCad={setCad} e={e} marca={marca} onFotos={salvarFotos} onFotoPerfil={() => setVersao((v) => v + 1)} />}
          {passo === "jeito" && <PassoJeito b={b} setB={setB} cad={cad} setCad={setCad} e={e} />}
        </div>
        {visual && marca && <Previa slug={marca.slug} versao={versao} foco="" noAr={e.no_ar} pendente visual={b.visual} compacta />}
      </div>
      {ultimo && faltas.length > 0 && (
        <div className="faltas-assistente">
          <b className="small">O que ficou em branco</b>
          <ul>{faltas.map((f) => <li key={f.texto}><span className="small">{f.texto.replace(/ Dá para completar.*$/, "")}</span>
            <button type="button" className="btn sm" onClick={() => ir(PASSOS.indexOf(f.passo))}>Completar</button></li>)}</ul>
        </div>
      )}
      {ultimo && e.ia && !material && (
        <div className="note sem-material" role="status">
          <span className="small">Para a IA escrever o site, responda pelo menos uma pergunta: sobre você, a formação, quem você atende ou como e onde atende. Sem nenhuma, dá para montar sem IA.</span>
          <span className="row wrap" style={{ gap: 6 }}>
            {(["sobre", "formacao", "publico", "onde"] as PassoSite[]).map((k) => <button key={k} type="button" className="btn sm" onClick={() => ir(PASSOS.indexOf(k))}>{e.passos[k]}</button>)}
          </span>
        </div>
      )}
      {erro && <p className="note" role="alert" style={{ background: "var(--bad-soft)", borderColor: "transparent", color: "var(--bad)" }}>{erro}</p>}
      <div className="row wrap assistente-acoes">
        {i > 0 ? <button type="button" className="btn" onClick={() => ir(i - 1)}>Voltar</button>
          : onVoltar ? <button type="button" className="btn ghost" onClick={() => onVoltar()}>Cancelar</button> : null}
        <div className="grow" />
        {e.rascunho && !ultimo && <button type="button" className="btn ghost" disabled={!!trabalhando} onClick={voltarAoEditor}>{trabalhando === "salvando" ? "Salvando" : "Salvar e voltar ao editor"}</button>}
        {!ultimo ? (
          <>
            <button type="button" className="btn ghost" onClick={() => ir(i + 1)}>Pular este passo</button>
            <button type="button" className="btn primary" onClick={() => ir(i + 1)}>Continuar</button>
          </>
        ) : (
          <>
            {e.rascunho && <button type="button" className="btn ghost" disabled={!!trabalhando} onClick={voltarAoEditor}>Só salvar as respostas</button>}
            <button type="button" className="btn" disabled={!!trabalhando} onClick={() => montar(false)}>{trabalhando === "modelo" ? "Montando" : "Montar sem IA"}</button>
            <button type="button" className="btn brand" disabled={!e.ia || restam <= 0 || !material || !!trabalhando} onClick={() => montar(true)}><Sparkles size={16} />Montar meu site com IA</button>
          </>
        )}
      </div>
      {ultimo && (
        <div className="col" style={{ gap: 4 }}>
          <Cota recurso="site" ia={e.ia} />
          <p className="tiny muted" style={{ margin: 0 }}>
            {e.rascunho ? "Montar de novo reescreve os textos das seções; a ordem e o que está ligado continuam. " : ""}
            A IA lê todas as respostas e segue as regras de divulgação do CFP: não fala de preço, não promete resultado e não usa depoimentos. Nada vai ao ar antes de você publicar.
          </p>
        </div>
      )}
    </section>
  );
}

function PassoSobre({ b, setB }: { b: BaseSite; setB: (v: BaseSite) => void }) {
  return (
    <>
      <Field label="Como você se apresentaria numa primeira conversa?" hint="Como chegou à psicologia, como trabalha, o que mais gosta no seu trabalho.">
        <textarea className="input" rows={7} maxLength={2000} value={b.sobre_voce} onChange={(ev) => setB({ ...b, sobre_voce: ev.target.value })}
          placeholder="Sou psicóloga e atendo adultos, principalmente pessoas que vivem com ansiedade e cansaço no trabalho. Gosto de explicar o que fazemos em cada sessão." />
      </Field>
      <div className="two">
        <Field label="Há quantos anos você atende?" hint="Só o número. Em branco, o site não fala disso.">
          <input className="input" type="number" inputMode="numeric" min={0} max={70} value={b.anos ?? ""} placeholder="10"
            onChange={(ev) => setB({ ...b, anos: ev.target.value === "" ? null : Math.max(0, Math.min(70, Number(ev.target.value))) })} />
        </Field>
        <Field label="Tem um site antigo?" hint="A IA lê os textos dele. Instagram e LinkedIn não abrem para leitura.">
          <input className="input" inputMode="url" maxLength={300} value={b.link} onChange={(ev) => setB({ ...b, link: ev.target.value })} placeholder="seusite.com.br" />
        </Field>
      </div>
    </>
  );
}

/** The formation, item by item: graduation, specialisations, master's and doctorate, others and courses. */
function FormacaoEditor({ itens, set, nomes }: { itens: ItemFormacao[]; set: (v: ItemFormacao[]) => void; nomes: Record<TipoFormacao, string> }) {
  const grupos: { titulo: string; tipos: TipoFormacao[]; novo: string; exemplo: string; sempre?: boolean }[] = [
    { titulo: "Graduação", tipos: ["graduacao"], novo: "Somar outra graduação", exemplo: "Psicologia", sempre: true },
    { titulo: "Especializações", tipos: ["especializacao"], novo: "Somar uma especialização", exemplo: "Terapia cognitivo-comportamental" },
    { titulo: "Mestrado e doutorado", tipos: ["mestrado", "doutorado"], novo: "Somar mestrado ou doutorado", exemplo: "Psicologia clínica" },
    { titulo: "Outras formações", tipos: ["outra"], novo: "Somar outra formação", exemplo: "Graduação em Administração" },
    { titulo: "Cursos que você quer citar", tipos: ["curso"], novo: "Somar um curso", exemplo: "Formação em terapia do esquema" },
  ];
  const mudar = (n: number, campo: keyof ItemFormacao, v: string) => set(itens.map((x, k) => (k === n ? { ...x, [campo]: v } : x)));
  return (
    <div className="col formacao-editor" style={{ gap: 18 }}>
      {grupos.map((g) => {
        const linhas: [ItemFormacao, number][] = itens.map((x, n): [ItemFormacao, number] => [x, n]).filter(([x]) => g.tipos.includes(x.tipo));
        // the graduation always shows one row: typing in it makes it an item (same key, so the field keeps the focus)
        const mostrar: [ItemFormacao, number][] = linhas.length || !g.sempre ? linhas : [[{ tipo: g.tipos[0], nome: "", instituicao: "", ano: "" }, -1]];
        return (
          <Grupo key={g.titulo} titulo={g.titulo}>
            {mostrar.map(([x, n], k) => {
              const mudarAqui = (campo: keyof ItemFormacao, v: string) => (n < 0 ? set([...itens, { ...x, [campo]: v }]) : mudar(n, campo, v));
              return (
                <div className="formacao-linha" key={n < 0 ? itens.length : n}>
                  {g.tipos.length > 1 && (
                    <select className="input" value={x.tipo} aria-label={`${g.titulo}: tipo ${k + 1}`} onChange={(ev) => mudarAqui("tipo", ev.target.value)}>
                      {g.tipos.map((t) => <option key={t} value={t}>{nomes[t]}</option>)}
                    </select>
                  )}
                  <input className="input nome" maxLength={100} value={x.nome} placeholder={g.tipos.length > 1 ? `Área: ${g.exemplo}` : g.exemplo}
                    aria-label={`${g.titulo}: nome ${k + 1}`} onChange={(ev) => mudarAqui("nome", ev.target.value)} />
                  <input className="input" maxLength={100} value={x.instituicao} placeholder="Instituição" aria-label={`${g.titulo}: instituição ${k + 1}`}
                    onChange={(ev) => mudarAqui("instituicao", ev.target.value)} />
                  <input className="input ano" inputMode="numeric" maxLength={4} value={x.ano} placeholder="Ano" aria-label={`${g.titulo}: ano ${k + 1}`}
                    onChange={(ev) => mudarAqui("ano", ev.target.value.replace(/\D/g, ""))} />
                  {n < 0 ? <span className="icon-btn" aria-hidden /> : (
                    <button type="button" className="icon-btn" aria-label={`Tirar ${g.titulo.toLowerCase()} ${k + 1}`} onClick={() => set(itens.filter((_, j) => j !== n))}><Trash2 size={15} /></button>
                  )}
                </div>
              );
            })}
            {itens.length < 14 && <div><button type="button" className="btn sm" onClick={() => set([...itens, { tipo: g.tipos[0], nome: "", instituicao: "", ano: "" }])}><Plus size={14} />{g.novo}</button></div>}
          </Grupo>
        );
      })}
    </div>
  );
}

function PassoPublico({ b, setB, e }: { b: BaseSite; setB: (v: BaseSite) => void; e: SiteEstado }) {
  const idade = (k: "idade_min" | "idade_max", v: string) => setB({ ...b, [k]: v === "" ? null : Math.max(0, Math.min(99, Number(v))) });
  return (
    <>
      <Grupo titulo="Para quem"><Escolhas opcoes={e.opcoes.publicos} valor={b.publico} set={(publico) => setB({ ...b, publico })} max={8} rotulo="Para quem" outro="Outro público" /></Grupo>
      <Grupo titulo="Faixa de idade" dica="Deixe em branco o que não quiser limitar.">
        <div className="row wrap" style={{ gap: 10, alignItems: "center" }}>
          <label className="row idade-campo">A partir de<input className="input" type="number" inputMode="numeric" min={0} max={99} value={b.idade_min ?? ""} onChange={(ev) => idade("idade_min", ev.target.value)} aria-label="Idade mínima" placeholder="16" />anos</label>
          <label className="row idade-campo">até<input className="input" type="number" inputMode="numeric" min={0} max={99} value={b.idade_max ?? ""} onChange={(ev) => idade("idade_max", ev.target.value)} aria-label="Idade máxima" placeholder="99" />anos</label>
        </div>
      </Grupo>
      <Grupo titulo="Temas com que você trabalha"><Escolhas opcoes={e.opcoes.temas} valor={b.temas} set={(temas) => setB({ ...b, temas })} max={12} rotulo="Temas" outro="Outro tema" /></Grupo>
    </>
  );
}

/** Online, in person or both; where; the address with the CEP search; how much of it the pages show; how to get
 *  there and accessibility. `completo`: also the session's length, health plans, the receipt and languages. */
function OndeCampos({ cad, setCad, b, setB, e, completo }: { cad: CadastroSite; setCad: (c: CadastroSite) => void; b: BaseSite; setB: (v: BaseSite) => void; e: SiteEstado; completo?: boolean }) {
  const toast = useToast();
  const [buscando, setBuscando] = useState(false);
  const presencial = cad.modalidade === "presencial" || cad.modalidade === "ambos";
  const mostrar = !cad.mostrar_endereco ? "cidade" : cad.endereco_publico;
  const cep = async () => {
    const n = cad.end_cep.replace(/\D/g, "");
    if (n.length !== 8) return toast("O CEP tem 8 números.", true);
    setBuscando(true);
    try {
      const d = await api.get<{ rua: string; bairro: string; cidade: string; uf: string }>(`/cep/${n}`);
      setCad({ ...cad, end_cep: n, end_logradouro: cad.end_logradouro || d.rua, end_bairro: d.bairro || cad.end_bairro, cidade: d.cidade || cad.cidade, end_uf: d.uf || cad.end_uf });
    } catch (x) { toast((x as Error).message, true); } finally { setBuscando(false); }
  };
  return (
    <>
      <Grupo titulo="Como você atende?">
        <Cartoes rotulo="Como você atende" valor={cad.modalidade || ("" as const)}
          // starting to see people in person: the address shows, until the psychologist says otherwise below
          set={(modalidade) => setCad({ ...cad, modalidade, mostrar_endereco: presencial ? cad.mostrar_endereco : modalidade !== "online" })}
          opcoes={(Object.entries(e.opcoes.modalidades) as [CadastroSite["modalidade"], string][]).map(([k, l]) => [k, l])} className="modos" />
      </Grupo>
      <Grupo titulo={presencial ? "Onde fica o consultório?" : "De onde você atende?"} dica={presencial ? undefined : "Mesmo atendendo só online, a cidade ajuda quem procura alguém da região."}>
        {presencial && (
          <div className="row" style={{ gap: 8, alignItems: "flex-end" }}>
            <Field label="CEP"><input className="input" inputMode="numeric" maxLength={9} value={cad.end_cep} onChange={(ev) => setCad({ ...cad, end_cep: ev.target.value })} placeholder="04010000" /></Field>
            <button type="button" className="btn" disabled={buscando} onClick={cep}>{buscando ? "Buscando" : "Buscar"}</button>
          </div>
        )}
        {presencial && <Field label="Rua e número"><input className="input" maxLength={120} value={cad.end_logradouro} onChange={(ev) => setCad({ ...cad, end_logradouro: ev.target.value })} placeholder="Rua Domingos de Morais, 100, sala 12" /></Field>}
        <div className={presencial ? "tres" : "two"}>
          {presencial && <Field label="Bairro"><input className="input" maxLength={60} value={cad.end_bairro} onChange={(ev) => setCad({ ...cad, end_bairro: ev.target.value })} /></Field>}
          <Field label="Cidade"><input className="input" maxLength={60} value={cad.cidade} onChange={(ev) => setCad({ ...cad, cidade: ev.target.value })} placeholder="São Paulo" /></Field>
          <Field label="Estado"><input className="input" maxLength={2} value={cad.end_uf} onChange={(ev) => setCad({ ...cad, end_uf: ev.target.value.toUpperCase() })} placeholder="SP" /></Field>
        </div>
      </Grupo>
      {presencial && (
        <>
          <Grupo titulo="No site e no Google, mostrar" dica={mostrar === "cidade" ? "O endereço fica só com você: a página e o Google mostram só a cidade." : undefined}>
            <div className="toggle-row" role="radiogroup" aria-label="Endereço no site">
              {([["completo", "O endereço completo"], ["bairro", "Só o bairro e a cidade"], ["cidade", "Só a cidade"]] as const).map(([k, l]) => (
                <button key={k} type="button" role="radio" aria-checked={mostrar === k} className={`opt ${mostrar === k ? "on" : ""}`}
                  onClick={() => setCad(k === "cidade" ? { ...cad, mostrar_endereco: false } : { ...cad, mostrar_endereco: true, endereco_publico: k })}>{l}</button>
              ))}
            </div>
          </Grupo>
          <Field label="Como chegar" hint={`${b.como_chegar.length} de 300. Metrô, ônibus, estacionamento, a portaria.`}>
            <textarea className="input" rows={2} maxLength={300} value={b.como_chegar} onChange={(ev) => setB({ ...b, como_chegar: ev.target.value })} placeholder="A duas quadras do metrô Ana Rosa. Há estacionamento na rua de trás." />
          </Field>
          <Grupo titulo="Acessibilidade"><Escolhas opcoes={e.opcoes.acessibilidade} valor={b.acessibilidade} set={(acessibilidade) => setB({ ...b, acessibilidade })} max={6} rotulo="Acessibilidade" outro="Outro recurso" /></Grupo>
        </>
      )}
      {completo && (
        <>
          <Field label="Quanto dura cada sessão?" hint="Em minutos. É o mesmo tempo da sua agenda.">
            <input className="input" type="number" inputMode="numeric" min={15} max={240} value={cad.duracao || ""} onChange={(ev) => setCad({ ...cad, duracao: Number(ev.target.value) })} style={{ maxWidth: 140 }} />
          </Field>
          <Grupo titulo="Atende por plano de saúde?" dica={e.opcoes.convenios.length ? "Os convênios do seu cadastro aparecem aqui. Escolha os que quer mostrar." : "Escreva o nome de cada plano. Em branco, o site não fala de planos."}>
            <Escolhas opcoes={e.opcoes.convenios} valor={b.convenios} set={(convenios) => setB({ ...b, convenios })} max={10} rotulo="Planos de saúde" outro="Nome do plano" />
          </Grupo>
          <Grupo titulo="Você emite recibo para reembolso do plano de saúde?">
            <div className="toggle-row" role="radiogroup" aria-label="Recibo para reembolso">
              {([[true, "Sim"], [false, "Não"], [null, "Prefiro não dizer"]] as const).map(([v, l]) => (
                <button key={l} type="button" role="radio" aria-checked={b.reembolso === v} className={`opt ${b.reembolso === v ? "on" : ""}`} onClick={() => setB({ ...b, reembolso: v })}>{l}</button>
              ))}
            </div>
          </Grupo>
          <Grupo titulo="Também atende em outro idioma?"><Escolhas opcoes={e.opcoes.idiomas} valor={b.idiomas} set={(idiomas) => setB({ ...b, idiomas })} max={6} rotulo="Idiomas" /></Grupo>
        </>
      )}
    </>
  );
}

/* ---------------------------------------------------------------- the look */
function lum(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
const contraste = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const hexOk = (c: string) => /^#[0-9a-f]{6}$/i.test(c);

const DESCREVE: Record<string, string> = {
  "": "Como a página do consultório já é",
  sobrio: "Linhas retas e cores firmes", acolhedor: "Cantos macios e tons suaves", moderno: "Contraste e títulos marcantes",
  natural: "Tons de terra e muito respiro", minimalista: "Branco, linhas finas e nada a mais",
};

/** A tiny drawing of the site in each style, in the colours chosen. */
function MiniSite({ estilo, cor, escura }: { estilo: string; cor: string; escura: string }) {
  return (
    <span className="mini-site" data-estilo={estilo || "atual"} style={{ ["--c" as string]: cor, ["--e" as string]: escura }} aria-hidden>
      <i className="mini-heroi"><i /><i /><i /></i>
      <i className="mini-linhas"><i /><i /></i>
      <i className="mini-cartoes"><i /><i /><i /></i>
    </span>
  );
}

function PassoVisual({ b, setB, cad, setCad, e, marca, onFotos, onFotoPerfil }: {
  b: BaseSite; setB: (v: BaseSite) => void; cad: CadastroSite; setCad: (c: CadastroSite) => void; e: SiteEstado; marca: Marca | null;
  onFotos: (c: FotosCadastro) => Promise<void>; onFotoPerfil: () => void;
}) {
  const v = b.visual;
  const setV = (x: Partial<VisualSite>) => setB({ ...b, visual: { ...v, ...x } });
  const corC = marca?.cor || PADRAO.cor, escC = marca?.cor_escura || PADRAO.cor_escura;
  const cor = v.cores === "proprias" && hexOk(v.cor) ? v.cor : corC, escura = v.cores === "proprias" && hexOk(v.cor_escura) ? v.cor_escura : escC;
  const coresFundo = [cor, escura];
  const psi = useFotoPerfil("foto_psi", () => { changed(); onFotoPerfil(); }, coresFundo);
  const logo = useFotoPerfil("foto", () => { changed(); onFotoPerfil(); }, coresFundo);
  const fotoPsi = marca?.foto_psi;
  const temLogo = !!marca?.foto;
  const proprias = v.cores === "proprias";
  const escolherPaleta = (c: string, e2: string) => setV({ cores: "proprias", cor: c, cor_escura: e2 });
  return (
    <>
      <Grupo titulo="Estilo">
        <Cartoes rotulo="Estilo do site" valor={v.estilo} set={(estilo) => setV({ estilo })} className="estilos"
          opcoes={([["", "Atual"], ...Object.entries(e.opcoes.estilos)] as [VisualSite["estilo"], string][]).map(([k, l]) => [k, l,
            <><MiniSite estilo={k} cor={cor} escura={escura} /><span className="tiny muted">{DESCREVE[k]}</span></>])} />
      </Grupo>
      <Grupo titulo="Cores">
        <div className="toggle-row" role="radiogroup" aria-label="Cores do site">
          <button type="button" role="radio" aria-checked={!proprias} className={`opt ${!proprias ? "on" : ""}`} onClick={() => setV({ cores: "consultorio" })}>As cores do consultório</button>
          <button type="button" role="radio" aria-checked={proprias} className={`opt ${proprias ? "on" : ""}`} onClick={() => setV({ cores: "proprias", cor: hexOk(v.cor) ? v.cor : corC, cor_escura: hexOk(v.cor_escura) ? v.cor_escura : escC })}>Outras cores para o site</button>
        </div>
        {proprias && (
          <>
            <div className="lp-swatches" role="radiogroup" aria-label="Combinações prontas">
              {PALETAS.map((x) => {
                const on = x.cor.toLowerCase() === v.cor.toLowerCase() && x.cor_escura.toLowerCase() === v.cor_escura.toLowerCase();
                return <button key={x.nome} type="button" role="radio" aria-checked={on} title={x.nome} onClick={() => escolherPaleta(x.cor, x.cor_escura)}
                  style={{ background: `linear-gradient(135deg, ${x.cor} 0 55%, ${x.cor_escura} 55% 100%)` }}><span className="sr-only">{x.nome}</span></button>;
              })}
            </div>
            <div className="two">
              <label className="cor-campo"><input type="color" value={cor} onChange={(ev) => setV({ cor: ev.target.value.toUpperCase() })} /><span><b>Cor de destaque</b><span className="hint">{cor.toUpperCase()}, botões e detalhes</span></span></label>
              <label className="cor-campo"><input type="color" value={escura} onChange={(ev) => setV({ cor_escura: ev.target.value.toUpperCase() })} /><span><b>Cor escura</b><span className="hint">{escura.toUpperCase()}, a faixa da capa</span></span></label>
            </div>
            {contraste(escura, "#FFFFFF") < 4.5 && <span className="small" style={{ color: "var(--warn)" }}>A cor escura está clara demais para o texto branco da capa. Ao salvar, ela fica um pouco mais escura, para ser fácil de ler.</span>}
            {contraste(cor, textoSobre(cor)) < 4.5 && <span className="small" style={{ color: "var(--warn)" }}>O texto dos botões fica difícil de ler nesta cor de destaque. Ao salvar, a claridade dela é ajustada.</span>}
          </>
        )}
      </Grupo>
      <Grupo titulo="Letra dos títulos">
        <Cartoes rotulo="Letra dos títulos" valor={v.fonte} set={(fonte) => setV({ fonte })} className="fontes"
          opcoes={([["", "Atual"], ...Object.entries(e.opcoes.fontes)] as [VisualSite["fonte"], string][]).map(([k, l]) => [k, l, <span className="amostra-fonte" data-fonte-site={k || undefined}>Aa</span>])} />
      </Grupo>
      <Grupo titulo="Capa do site" dica={v.capa === "lado" && !fotoPsi && !cad.capa ? "Envie a sua foto, abaixo, para ela aparecer ao lado do texto." : v.capa === "fundo" && !cad.capa ? "Envie uma foto de capa, abaixo. Sem ela, a capa fica na sua cor." : undefined}>
        <Cartoes rotulo="Capa do site" valor={v.capa} set={(capa) => setV({ capa })} className="capas"
          opcoes={([["", "Atual"], ...Object.entries(e.opcoes.capas)] as [VisualSite["capa"], string][]).map(([k, l]) => [k, l, <span className="mini-capa" data-capa={k || "atual"} style={{ ["--c" as string]: cor, ["--e" as string]: escura }} aria-hidden><i /><i /></span>])} />
      </Grupo>
      <Grupo titulo="Logo">
        {/* "" (never chosen) shows the consultório's picture, like "logo": one card for both */}
        <Cartoes rotulo="Logo no site" valor={v.logo || "logo"} set={(l) => setV({ logo: l })} className="logos"
          opcoes={([["logo", temLogo && marca?.foto_tipo !== "logo" ? "A foto do consultório" : e.opcoes.logos.logo], ["iniciais", e.opcoes.logos.iniciais], ["nenhum", e.opcoes.logos.nenhum]] as [VisualSite["logo"], string][]).map(([k, l]) => [k, l,
            <span className="mini-logo" aria-hidden>{k === "nenhum" ? <i className="nada" /> : k === "iniciais" || !temLogo ? <i style={{ background: cor, color: textoSobre(cor) }}>{iniciais(marca?.nome_consultorio || "")}</i> : <img src={marca?.foto} alt="" />}</span>])} />
        <div className="row wrap" style={{ gap: 8 }}>
          <button type="button" className="btn sm" onClick={() => logo.escolher("logo")}>{temLogo && marca?.foto_tipo === "logo" ? "Trocar o logo" : "Enviar um logo"}</button>
          {logo.podeAjustar && temLogo && <button type="button" className="btn sm" onClick={() => logo.ajustar(marca?.foto_tipo === "logo" ? "logo" : "foto")}>Ajustar o recorte</button>}
        </div>
        <span className="hint">O logo vale para o consultório todo: o menu, o convite e a página. Recortado em 512 × 512, com o fundo transparente.</span>
        {logo.elemento}
      </Grupo>
      <Grupo titulo="Fotos">
        <div className="fotos-visual">
          <div className="col" style={{ gap: 8 }}>
            <b className="small">Sua foto</b>
            <div className="row" style={{ gap: 12, alignItems: "flex-start" }}>
              {fotoPsi ? <img className="foto-psi-mini" src={fotoPsi} alt="A sua foto" /> : <span className="foto-psi-mini vazia" aria-hidden />}
              <div className="col" style={{ gap: 6 }}>
                <button type="button" className="btn sm" onClick={() => psi.escolher()}>{fotoPsi ? "Trocar a foto" : "Enviar a sua foto"}</button>
                {fotoPsi && psi.podeAjustar && <button type="button" className="btn sm" onClick={() => psi.ajustar()}>Ajustar o recorte</button>}
                {fotoPsi && <button type="button" className="btn sm ghost" onClick={psi.tirar}>Tirar</button>}
                <span className="tiny muted">Retrato 4:5, em 800 × 1000.</span>
              </div>
            </div>
            {psi.elemento}
          </div>
          <div className="col" style={{ gap: 8 }}>
            <b className="small">Foto de capa</b>
            <CampoFotos papel="capa" formato="capa" max={1} usadas={cad.capa ? [cad.capa] : []} rotulo="Foto de capa" cores={coresFundo}
              vazio="Uma foto horizontal do espaço ou de um detalhe dele, em 1920 × 1080."
              onMudar={async (ids) => { setCad({ ...cad, capa: ids[0] ?? "" }); await onFotos({ capa: ids[0] ?? "" }); }} />
          </div>
        </div>
        <div className="col" style={{ gap: 8 }}>
          <b className="small">Fotos do espaço <span className="muted" style={{ fontWeight: 400 }}>(até 4)</span></b>
          <CampoFotos papel="espaco" formato="espaco" max={4} usadas={cad.galeria.map((g) => g.id)} rotulo="Foto do espaço" cores={coresFundo}
            vazio="A sala, a recepção, a vista. Sem pessoas e sem nada de pacientes."
            onMudar={async (ids) => { setCad({ ...cad, galeria: ids.map((id) => ({ id, url: `/api/personalizar/imagens/${id}` })) }); await onFotos({ galeria: ids }); }} />
        </div>
      </Grupo>
    </>
  );
}

const EMAIL = /^[^@\s]{1,64}@[^@\s]{1,100}\.[A-Za-z]{2,}$/;  // meusite._email: one the server would drop is said here

function PassoJeito({ b, setB, cad, setCad, e }: { b: BaseSite; setB: (v: BaseSite) => void; cad: CadastroSite; setCad: (c: CadastroSite) => void; e: SiteEstado }) {
  const canal = (k: "whatsapp" | "email") => setB({ ...b, contato: b.contato.includes(k) ? b.contato.filter((x) => x !== k) : [...b.contato, k] });
  const prazos = [2, 12, 24, 48];
  return (
    <>
      <Grupo titulo="O tom dos textos">
        <div className="tons-site" role="radiogroup" aria-label="O tom dos textos">
          {(Object.keys(TONS) as TomSite[]).map((t) => (
            <button key={t} type="button" role="radio" aria-checked={b.tom === t} className={`tom-site ${b.tom === t ? "on" : ""}`} onClick={() => setB({ ...b, tom: t })}>
              <b>{e.opcoes.tons[t]}</b><span className="small muted">{TONS[t]}</span>
            </button>
          ))}
        </div>
      </Grupo>
      <Grupo titulo="Como as pessoas falam com você?" dica="Marque um ou os dois.">
        <div className="pz-fichas" role="group" aria-label="Contato preferido">
          {(["whatsapp", "email"] as const).map((k) => <button key={k} type="button" className="pz-ficha" aria-pressed={b.contato.includes(k)} onClick={() => canal(k)}>{e.opcoes.contatos[k]}</button>)}
        </div>
        {b.contato.includes("whatsapp") && (
          <div className="col" style={{ gap: 8 }}>
            <Field label="Número do WhatsApp" hint="O mesmo número do seu cadastro.">
              <input className="input" inputMode="tel" maxLength={20} value={cad.telefone} onChange={(ev) => setCad({ ...cad, telefone: ev.target.value })} placeholder="(11) 98765-4321" style={{ maxWidth: 260 }} />
            </Field>
            <label className="row small" style={{ gap: 10, cursor: "pointer" }}>
              <input type="checkbox" className="switch" checked={cad.mostrar_whatsapp} onChange={(ev) => setCad({ ...cad, mostrar_whatsapp: ev.target.checked })} />
              Mostrar o botão do WhatsApp no site
            </label>
          </div>
        )}
        {b.contato.includes("email") && (
          <Field label="E-mail para contato" hint={b.email.trim() && !EMAIL.test(b.email.trim()) ? "Confira o e-mail: falta o @ ou o domínio, como em contato@seusite.com.br. Assim ele não vai para o site." : undefined}>
            <input className="input" type="email" inputMode="email" maxLength={120} value={b.email} onChange={(ev) => setB({ ...b, email: ev.target.value })} placeholder="contato@seusite.com.br" style={{ maxWidth: 360 }} />
          </Field>
        )}
      </Grupo>
      <Grupo titulo="Em quanto tempo você costuma responder?" dica="Aparece no site como Respondo em até tantas horas. Em branco, o site não promete prazo.">
        <div className="row wrap" style={{ gap: 8, alignItems: "center" }}>
          <div className="toggle-row" role="radiogroup" aria-label="Prazo de resposta">
            <button type="button" role="radio" aria-checked={b.resposta_horas === null} className={`opt ${b.resposta_horas === null ? "on" : ""}`} onClick={() => setB({ ...b, resposta_horas: null })}>Não dizer</button>
            {prazos.map((h) => <button key={h} type="button" role="radio" aria-checked={b.resposta_horas === h} className={`opt ${b.resposta_horas === h ? "on" : ""}`} onClick={() => setB({ ...b, resposta_horas: h })}>{h} horas</button>)}
          </div>
          <label className="row idade-campo">ou<input className="input" type="number" inputMode="numeric" min={1} max={168} aria-label="Outro prazo, em horas"
            value={b.resposta_horas !== null && !prazos.includes(b.resposta_horas) ? b.resposta_horas : ""}
            onChange={(ev) => setB({ ...b, resposta_horas: ev.target.value === "" ? null : Math.max(1, Math.min(168, Number(ev.target.value))) })} />horas</label>
        </div>
      </Grupo>
    </>
  );
}

const ETAPAS = ["Lendo o que você contou", "Escrevendo o Sobre mim e o Como eu trabalho", "Organizando os temas e a primeira conversa", "Montando as perguntas frequentes", "Conferindo as regras do CFP"];

function Trabalhando({ link }: { link: boolean }) {
  const etapas = link ? ["Lendo o seu site antigo", ...ETAPAS] : ETAPAS;
  const [i, setI] = useState(0);
  useEffect(() => { const t = window.setInterval(() => setI((x) => Math.min(x + 1, etapas.length - 1)), 7000); return () => window.clearInterval(t); }, [etapas.length]);
  return (
    <section className="card trabalhando-ia" aria-live="polite" aria-busy="true">
      <Cena nome="caderno" />
      <h2>Montando o seu site</h2>
      <ol>{etapas.map((x, k) => <li key={x} className={k < i ? "feito" : k === i ? "agora" : ""}>{k < i ? <Check size={14} /> : <i />}{x}</li>)}</ol>
      <p className="tiny muted">Leva cerca de um minuto. Pode ficar nesta tela.</p>
    </section>
  );
}

function resumoSecao(s: SecaoSite, m: Marca | null, e: SiteEstado): string {
  const corta = (t?: string) => (t ? (t.length > 90 ? `${t.slice(0, 88).replace(/\s+\S*$/, "")}...` : t) : "");
  switch (s.tipo) {
    case "capa": return corta(s.frase || m?.frase) || "Nome, foto, frase e CRP";
    case "sobre": case "como": case "contato": return corta(s.texto) || "Sem texto ainda";
    case "temas": return s.itens?.map((i) => i.titulo).join(", ") || "Nenhum tema ainda";
    case "primeira": return `${s.passos?.length ?? 0} passos`;
    case "perguntas": return `${s.itens?.length ?? 0} perguntas`;
    case "horarios": return m?.mostrar_horarios ? "Os horários livres da sua agenda" : "Os horários livres estão escondidos na página";
    case "equipe": return Array.isArray(m?.equipe) && m.equipe.length ? `${m.equipe.length} ${m.equipe.length === 1 ? "pessoa" : "pessoas"}` : "Sem equipe cadastrada: não aparece";
    case "espaco": {
      const n = e.cadastro.galeria.length;
      return n ? `${n} ${n === 1 ? "foto" : "fotos"}` : "Sem fotos ainda: não aparece";
    }
    case "artigos": return "Os artigos publicados mais recentes";
    case "onde": {
      const c = e.cadastro;
      if (c.modalidade === "online" || !c.modalidade) return "Só online: não aparece";
      const lugar = (c.mostrar_endereco ? [c.endereco_publico === "completo" ? c.end_logradouro : "", c.end_bairro, c.cidade] : [c.cidade]).filter(Boolean).join(", ");
      return `${c.modalidade === "ambos" ? "Online e presencial" : "Presencial"}${lugar ? `. ${lugar}` : ": falta o endereço"}`;
    }
  }
}

function EditorSite({ e, setE, onMontar }: { e: SiteEstado; setE: (n: SiteEstado) => void; onMontar: (p: PassoSite) => void }) {
  const { marca } = useApp();
  const act = useAction();
  const [editando, setEditando] = useState<TipoSecao | null>(null);
  const [versao, setVersao] = useState(0);
  const [foco, setFoco] = useState("");
  const [avisosIa, setAvisosIa] = useState<string[]>(e.avisos_ia ?? []);
  const d = e.rascunho!;
  const atualizar = (r: SiteEstado, tipo?: TipoSecao) => { setE(r); setFoco(tipo ? ancora(tipo) : ""); setVersao((v) => v + 1); };
  // the switch and the arrows answer at once; the server's answer then confirms (or the list goes back as it was)
  const salvar = async (secoes: SecaoSite[], tipo?: TipoSecao) => {
    setE({ ...e, rascunho: { ...d, secoes } });
    const r = await act(() => api.put<SiteEstado>("/site", { secoes }));
    if (r) atualizar(r, tipo); else setE(e);
  };
  const mover = (i: number, dir: -1 | 1) => {
    const xs = [...d.secoes], j = i + dir;
    if (j < 1 || j >= xs.length) return;
    [xs[i], xs[j]] = [xs[j], xs[i]];
    void salvar(xs, xs[j].tipo);
  };
  const ligar = (i: number) => void salvar(d.secoes.map((s, k) => (k === i ? { ...s, ligada: !s.ligada } : s)), d.secoes[i].tipo);
  const publicar = async () => { const r = await act(() => api.post<SiteEstado>("/site/publicar", {}), e.no_ar ? "Mudanças publicadas." : "Site publicado. Já está no ar."); if (r) setE(r); };
  const tirar = async () => {
    if (!window.confirm("Tirar o site do ar? A página volta ao formato simples, e o rascunho continua aqui.")) return;
    const r = await act(() => api.post<SiteEstado>("/site/tirar", {}), "O site saiu do ar. A página voltou ao formato simples.");
    if (r) setE(r);
  };
  const status = e.no_ar ? (e.pendente ? "No ar, com mudanças não publicadas" : "No ar") : "Rascunho, ainda não publicado";
  const avisos = [...new Set([...avisosIa, ...e.avisos])];
  return (
    <div className="editor-site">
      <div className="col" style={{ gap: 14, minWidth: 0 }}>
        <section className="card col site-status" style={{ gap: 10, alignItems: "center", textAlign: "center" }}>
          <Chip tone={e.no_ar && !e.pendente ? "ok" : e.no_ar ? "warn" : "outline"} dot>{status}</Chip>
          <a className="small site-endereco" href={e.url} target="_blank" rel="noopener noreferrer">{e.url.replace(/^https?:\/\//, "")}</a>
          {e.editado_em && <span className="tiny muted">Salvo {quando(e.editado_em)}</span>}
          <div className="row wrap" style={{ gap: 8, justifyContent: "center" }}>
            <button type="button" className="btn brand" disabled={e.no_ar && !e.pendente} onClick={publicar}>{e.no_ar ? "Publicar as mudanças" : "Publicar o site"}</button>
            {e.no_ar && <a className="btn" href={e.url} target="_blank" rel="noopener noreferrer"><ExternalLink size={15} />Abrir o site</a>}
            <button type="button" className="btn ghost" onClick={() => onMontar("visual")}><Palette size={15} />Visual do site</button>
            <button type="button" className="btn ghost" onClick={() => onMontar("sobre")}><Sparkles size={15} />Respostas e montar de novo</button>
            {e.no_ar && <button type="button" className="btn ghost" onClick={tirar}>Tirar do ar</button>}
          </div>
        </section>
        {(avisos.length > 0 || e.faltas.length > 0) && (
          <section className="card col avisos-site" aria-label="Avisos">
            <div className="row" style={{ justifyContent: "space-between" }}>
              <b className="small">{e.no_ar && !e.pendente ? "Pontos para revisar" : "Revise antes de publicar"}</b>
              {avisosIa.length > 0 && <button type="button" className="icon-btn" aria-label="Fechar os avisos da IA" onClick={() => setAvisosIa([])}><X size={16} /></button>}
            </div>
            {avisos.length > 0 && <ul>{avisos.map((a) => <li key={a} className="small">{a}</li>)}</ul>}
            {e.faltas.length > 0 && (
              <ul className="faltas-site">
                {e.faltas.map((f) => (
                  <li key={f.texto}>
                    <span className="small">{f.texto}</span>
                    <button type="button" className="btn sm" onClick={() => onMontar(f.passo)} aria-label={`Completar: ${e.passos[f.passo]}`}>Completar</button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}
        <section className="card col" style={{ gap: 12 }} aria-labelledby="secoes-t">
          <div className="col" style={{ gap: 2 }}>
            <h2 className="h3" id="secoes-t">Seções</h2>
            <span className="small muted">Ligue, desligue e mude a ordem. A capa abre o site e sempre mostra o seu nome e o CRP.</span>
          </div>
          <ol className="secoes-site">
            {d.secoes.map((s, i) => (
              <li key={s.tipo} className={s.ligada ? "" : "desligada"}>
                {i === 0 ? <span className="secao-fixa" title="A capa fica sempre no começo">1</span> : (
                  <span className="secao-ordem">
                    <button type="button" className="icon-btn" aria-label={`Subir ${e.nomes[s.tipo]}`} disabled={i === 1} onClick={() => mover(i, -1)}><ArrowUp size={15} /></button>
                    <button type="button" className="icon-btn" aria-label={`Descer ${e.nomes[s.tipo]}`} disabled={i === d.secoes.length - 1} onClick={() => mover(i, 1)}><ArrowDown size={15} /></button>
                  </span>
                )}
                <button type="button" className="secao-nome" onClick={() => setEditando(s.tipo)}>
                  <b>{s.tipo === "capa" ? "Capa" : s.titulo || e.nomes[s.tipo]}</b>
                  <span className="small muted">{resumoSecao(s, marca, e)}</span>
                </button>
                {i > 0 && <input type="checkbox" className="switch" checked={s.ligada} onChange={() => ligar(i)} aria-label={`Mostrar ${e.nomes[s.tipo]} no site`} />}
                <button type="button" className="btn sm" onClick={() => setEditando(s.tipo)} aria-label={`Editar ${e.nomes[s.tipo]}`}><Pencil size={14} /><span className="hide-sm">Editar</span></button>
              </li>
            ))}
          </ol>
        </section>
        {d.pautas.length > 0 && (
          <section className="card col" style={{ gap: 10 }} aria-labelledby="pautas-t">
            <div className="col" style={{ gap: 2 }}>
              <h2 className="h3" id="pautas-t">Ideias de artigos</h2>
              <span className="small muted">A partir dos seus temas. Artigos levam o site ao Google e ajudam quem procura ajuda a te conhecer.</span>
            </div>
            <ul className="pautas">
              {d.pautas.map((p) => (
                <li key={p.titulo}>
                  <div className="col grow" style={{ gap: 2, minWidth: 0 }}><b>{p.titulo}</b>{p.angulo && <span className="small muted">{p.angulo}</span>}</div>
                  <button type="button" className="btn sm" onClick={() => navigate(`/site?aba=artigos&ideia=${encodeURIComponent(p.titulo)}&pontos=${encodeURIComponent(p.angulo)}`)}>Escrever</button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
      <Previa slug={marca?.slug ?? ""} versao={versao} foco={foco} noAr={e.no_ar} pendente={e.pendente} />
      {editando && <EditarSecao key={editando} e={e} tipo={editando} onClose={() => setEditando(null)} onVisual={() => { setEditando(null); onMontar("visual"); }}
        onSalvo={(r, fechar) => { atualizar(r, editando); if (r.avisos_ia?.length) setAvisosIa(r.avisos_ia); if (fechar) setEditando(null); }} />}
    </div>
  );
}

/** The draft as the patients will see it, in a phone or on a computer. Only the psychologist sees it (?site=rascunho).
 *  `visual`: the look still on the wizard's screen, sent to the page as it changes. */
function Previa({ slug, versao, foco, noAr, pendente, visual, compacta }: { slug: string; versao: number; foco: string; noAr: boolean; pendente: boolean; visual?: VisualSite; compacta?: boolean }) {
  const [disp, setDisp] = useState<"celular" | "computador">("celular");
  const caixa = useRef<HTMLDivElement>(null);
  const quadro = useRef<HTMLIFrameElement>(null);
  const [larg, setLarg] = useState(400);
  useEffect(() => {
    const el = caixa.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setLarg(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const ultimo = useRef(visual);
  ultimo.current = visual;
  const enviar = () => { if (ultimo.current) quadro.current?.contentWindow?.postMessage({ tipo: "navid-visual", visual: ultimo.current }, location.origin); };
  useEffect(enviar, [visual]);
  // the page says when it is ready to listen (it loads its data first)
  useEffect(() => {
    const ouvir = (ev: MessageEvent) => { if (ev.origin === location.origin && ev.data?.tipo === "navid-pronto" && ev.source === quadro.current?.contentWindow) enviar(); };
    window.addEventListener("message", ouvir);
    return () => window.removeEventListener("message", ouvir);
  }, []);
  const tema = document.documentElement.dataset.theme;
  const escuro = tema ? tema === "dark" : window.matchMedia("(prefers-color-scheme: dark)").matches;
  const src = `/c/${slug}?site=rascunho&tema=${escuro ? "escuro" : "claro"}&v=${versao}${foco ? `#${foco}` : ""}`;
  const base = disp === "celular" ? 390 : 1280, alto = disp === "celular" ? (compacta ? 700 : 760) : 860;
  const escala = Math.min(1, Math.max(0.2, larg / base));
  return (
    <aside className={`previa-site ${compacta ? "compacta" : ""}`} aria-label="Prévia do site">
      <div className="row wrap" style={{ justifyContent: "space-between", gap: 8 }}>
        <b className="small">{compacta ? "Prévia" : noAr && !pendente ? "Prévia do site" : "Prévia do rascunho"}</b>
        <div className="toggle-row" role="radiogroup" aria-label="Ver em">
          <button type="button" role="radio" aria-checked={disp === "celular"} className={`opt ${disp === "celular" ? "on" : ""}`} onClick={() => setDisp("celular")}><Smartphone size={14} />Celular</button>
          <button type="button" role="radio" aria-checked={disp === "computador"} className={`opt ${disp === "computador" ? "on" : ""}`} onClick={() => setDisp("computador")}><Monitor size={14} />Computador</button>
        </div>
      </div>
      <div className="previa-caixa" ref={caixa}>
        <div className={`moldura ${disp}`} style={{ width: base * escala, height: alto * escala }}>
          {slug && <iframe key={src} ref={quadro} title="Prévia do site" src={src} onLoad={enviar} style={{ width: base, height: alto, transform: `scale(${escala})` }} />}
        </div>
      </div>
      <p className="tiny muted" style={{ margin: 0, textAlign: "center" }}>
        {compacta ? "Só você vê. Nada vai ao ar antes de você publicar." : !noAr ? "Só você vê o rascunho. Ele vai ao ar quando você publicar." : pendente ? "Só você vê as mudanças. Elas vão ao ar quando você publicar."
          : "Igual ao site no ar. O que você mudar fica no rascunho até publicar."}
      </p>
    </aside>
  );
}

/** Cards with a title and a text (or a question and its answer): add, remove and move. */
function ItensEditor({ itens, set, max, chaves, rotulos, novo }: {
  itens: ItemSite[]; set: (v: ItemSite[]) => void; max: number; chaves: ["titulo" | "pergunta", "texto" | "resposta"]; rotulos: [string, string]; novo: string;
}) {
  const [k1, k2] = chaves;
  const mudar = (i: number, k: keyof ItemSite, v: string) => set(itens.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
  const mover = (i: number, dir: -1 | 1) => { const xs = [...itens]; [xs[i], xs[i + dir]] = [xs[i + dir], xs[i]]; set(xs); };
  return (
    <div className="col" style={{ gap: 10 }}>
      {itens.map((it, i) => (
        <div key={i} className="item-site">
          <div className="row" style={{ justifyContent: "space-between", gap: 6 }}>
            <span className="tiny muted">{rotulos[0]} {i + 1}</span>
            <span className="row" style={{ gap: 0 }}>
              <button type="button" className="icon-btn" aria-label="Subir" disabled={i === 0} onClick={() => mover(i, -1)}><ArrowUp size={14} /></button>
              <button type="button" className="icon-btn" aria-label="Descer" disabled={i === itens.length - 1} onClick={() => mover(i, 1)}><ArrowDown size={14} /></button>
              <button type="button" className="icon-btn" aria-label="Tirar" onClick={() => set(itens.filter((_, j) => j !== i))}><Trash2 size={14} /></button>
            </span>
          </div>
          <input className="input" aria-label={`${rotulos[0]} ${i + 1}`} maxLength={k1 === "pergunta" ? 120 : 60} value={it[k1] ?? ""} onChange={(ev) => mudar(i, k1, ev.target.value)} />
          <textarea className="input" aria-label={`${rotulos[1]} ${i + 1}`} rows={2} maxLength={k2 === "resposta" ? 500 : 240} value={it[k2] ?? ""} onChange={(ev) => mudar(i, k2, ev.target.value)} placeholder={rotulos[1]} />
        </div>
      ))}
      {itens.length < max && <div><button type="button" className="btn sm" onClick={() => set([...itens, { [k1]: "", [k2]: "" }])}><Plus size={14} />{novo}</button></div>}
    </div>
  );
}

/** A formation written before the items existed (one per line): each line becomes an item, to be completed. */
const formacaoInicial = (e: SiteEstado, s: SecaoSite): ItemFormacao[] =>
  e.respostas.formacao.length ? e.respostas.formacao : (s.formacao ?? []).map((nome) => ({ tipo: "outra" as const, nome, instituicao: "", ano: "" }));

function EditarSecao({ e, tipo, onClose, onSalvo, onVisual }: { e: SiteEstado; tipo: TipoSecao; onClose: () => void; onSalvo: (r: SiteEstado, fechar: boolean) => void; onVisual: () => void }) {
  const { marca } = useApp();
  const toast = useToast();
  const act = useAction();
  const [s, setS] = useState<SecaoSite>(() => e.rascunho!.secoes.find((x) => x.tipo === tipo)!);
  const [formacao, setFormacao] = useState<ItemFormacao[]>(() => formacaoInicial(e, s));
  const [cad, setCad] = useState<CadastroSite>(e.cadastro);
  const [b, setB] = useState<BaseSite>(e.respostas);
  const [antes, setAntes] = useState<SecaoSite | null>(null);
  const [pedido, setPedido] = useState("");
  const [refazendo, setRefazendo] = useState(false);
  const nome = e.nomes[tipo];
  const avisos = e.avisos.filter((a) => a.startsWith(`Em ${nome},`));
  const restam = useRestam("site");
  const comS = (secoes: SecaoSite[]) => secoes.map((x) => (x.tipo === tipo ? s : x));
  const salvar = async () => {
    const r = await act(async () => {
      if (tipo === "onde") {
        await api.put("/site", { secoes: comS(e.rascunho!.secoes) });
        return api.put<SiteEstado>("/site/respostas", { base: { ...e.respostas, como_chegar: b.como_chegar, acessibilidade: b.acessibilidade }, cadastro: editaveis(cad) });
      }
      return api.put<SiteEstado>("/site", { secoes: comS(e.rascunho!.secoes), ...(tipo === "sobre" ? { base: { ...e.respostas, formacao } } : {}) });
    }, "Seção salva.");
    if (r) { if (tipo === "onde") changed(); onSalvo(r, true); }
  };
  const refazer = async (p: string) => {
    if (!p.trim()) return;
    setRefazendo(true);
    try {
      // the AI starts from the words on the screen: they are saved first
      await api.put("/site", { secoes: comS(e.rascunho!.secoes) });
      const r = await api.post<SiteEstado>("/site/ia/secao", { tipo, pedido: p });
      setAntes(s);
      setS(r.rascunho!.secoes.find((x) => x.tipo === tipo)!);
      setPedido("");
      onSalvo(r, false);
      toast("Pronto. Confira o texto novo; se preferir, volte ao anterior.");
    } catch (x) { toast((x as Error).message, true); } finally { setRefazendo(false); }
  };
  const texto = (k: "texto" | "intro", rotulo: string, limite: number, linhas = 6, hint?: string) => (
    <Field label={rotulo} hint={hint ?? `${(s[k] ?? "").length} de ${limite} caracteres.`}>
      <textarea className="input" rows={linhas} maxLength={limite} value={s[k] ?? ""} onChange={(ev) => setS({ ...s, [k]: ev.target.value })} />
    </Field>
  );
  const titulo = <Field label="Título da seção"><input className="input" maxLength={60} value={s.titulo ?? ""} onChange={(ev) => setS({ ...s, titulo: ev.target.value })} /></Field>;
  return (
    <Drawer title={tipo === "capa" ? "Capa" : nome} onClose={onClose}
      sub={tipo === "capa" ? "Abre o site com o seu nome, foto e CRP." : DE_ONDE[tipo] ?? "O que aparece nesta seção do site."}
      footer={<><button type="button" className="btn" onClick={onClose}>Fechar</button><button type="button" className="btn primary" onClick={salvar} disabled={refazendo}>Salvar</button></>}>
      <div className="form">
        {tipo === "capa" && (
          <>
            <Field label="Frase embaixo do nome" hint={`Diz quem você atende e como. Vazia, usa a frase do consultório${marca?.frase ? `: "${marca.frase}"` : ""}.`}>
              <input className="input" maxLength={140} value={s.frase ?? ""} onChange={(ev) => setS({ ...s, frase: ev.target.value })} placeholder="Psicoterapia para adultos, online" />
            </Field>
            <div><button type="button" className="btn sm" onClick={onVisual}><Palette size={14} />Mudar o visual da capa e do site</button></div>
          </>
        )}
        {tipo !== "capa" && titulo}
        {tipo === "sobre" && (
          <>
            {texto("texto", "Texto", 1500, 9)}
            <span className="small" style={{ fontWeight: 600 }}>Formação</span>
            <span className="tiny muted" style={{ marginTop: -8 }}>Aparece embaixo do texto, uma linha por item, só com o que você preencher.</span>
            <FormacaoEditor itens={formacao} set={setFormacao} nomes={e.opcoes.formacoes} />
            {!marca?.foto_psi && <p className="tiny muted" style={{ margin: 0 }}>Uma foto sua aparece ao lado do texto. Envie no passo Visual do site, no assistente.</p>}
          </>
        )}
        {tipo === "onde" && <OndeCampos cad={cad} setCad={setCad} b={b} setB={setB} e={e} />}
        {tipo === "espaco" && (
          <div className="col" style={{ gap: 8 }}>
            <span className="small" style={{ fontWeight: 600 }}>Fotos do espaço <span className="muted" style={{ fontWeight: 400 }}>(até 4)</span></span>
            <CampoFotos papel="espaco" formato="espaco" max={4} usadas={cad.galeria.map((g) => g.id)} rotulo="Foto do espaço" cores={[marca?.cor ?? "", marca?.cor_escura ?? ""]}
              vazio="A sala, a recepção, a vista. Sem pessoas e sem nada de pacientes. Elas ficam salvas na hora."
              onMudar={async (ids) => {
                try { const r = await api.put<SiteEstado>("/site/respostas", { cadastro: { galeria: ids } }); setCad(r.cadastro); onSalvo(r, false); }
                catch (x) { toast((x as Error).message, true); }
              }} />
          </div>
        )}
        {tipo === "como" && (
          <>
            {texto("texto", "Texto", 1200, 6)}
            <span className="small" style={{ fontWeight: 600 }}>Como funcionam as sessões</span>
            <ItensEditor itens={s.itens ?? []} set={(itens) => setS({ ...s, itens })} max={4} chaves={["titulo", "texto"]} rotulos={["Item", "Explicação"]} novo="Somar um item" />
          </>
        )}
        {tipo === "temas" && (
          <>
            {texto("intro", "Introdução (opcional)", 300, 2)}
            <ItensEditor itens={s.itens ?? []} set={(itens) => setS({ ...s, itens })} max={8} chaves={["titulo", "texto"]} rotulos={["Tema", "Em uma ou duas frases (opcional)"]} novo="Somar um tema" />
          </>
        )}
        {tipo === "primeira" && (
          <ItensEditor itens={s.passos ?? []} set={(passos) => setS({ ...s, passos: passos as { titulo: string; texto: string }[] })} max={4} chaves={["titulo", "texto"]} rotulos={["Passo", "Explicação"]} novo="Somar um passo" />
        )}
        {tipo === "perguntas" && (
          <ItensEditor itens={s.itens ?? []} set={(itens) => setS({ ...s, itens })} max={8} chaves={["pergunta", "resposta"]} rotulos={["Pergunta", "Resposta"]} novo="Somar uma pergunta" />
        )}
        {tipo === "contato" && texto("texto", "Convite", 300, 3)}
        {avisos.length > 0 && <div className="note small" style={{ background: "var(--warn-soft)", borderColor: "transparent" }}>{avisos.map((a) => <p key={a} style={{ margin: 0 }}>{a}</p>)}</div>}
        {COM_IA.includes(tipo) && e.ia && (
          <div className="refazer-ia col" style={{ gap: 8 }}>
            <b className="small row" style={{ gap: 6 }}><Sparkles size={14} />Pedir à IA para reescrever</b>
            <div className="pz-fichas">{PEDIDOS.map((p) => <button key={p} type="button" className="pz-ficha" disabled={refazendo || restam <= 0} onClick={() => refazer(p)}>{p}</button>)}</div>
            <form className="row" style={{ gap: 8 }} onSubmit={(ev) => { ev.preventDefault(); void refazer(pedido); }}>
              <input className="input" maxLength={300} value={pedido} onChange={(ev) => setPedido(ev.target.value)} placeholder="Ou diga como: fale mais de casais" aria-label="O que mudar" />
              <button type="submit" className="btn sm" disabled={refazendo || restam <= 0 || !pedido.trim()}>Pedir</button>
            </form>
            {refazendo ? <span className="tiny muted">A IA está reescrevendo esta seção...</span> : <Cota recurso="site" />}
            {antes && <div><button type="button" className="btn sm ghost" onClick={() => { setS(antes); setAntes(null); }}><Undo2 size={14} />Voltar ao texto anterior</button></div>}
          </div>
        )}
      </div>
    </Drawer>
  );
}

/* ================================================================ the articles */
function AbaArtigos({ ideia }: { ideia: string | null }) {
  const { ov } = useApp();
  const loc = useLocation();
  const { data } = useData<ArtigosLista>("/artigos");
  const act = useAction();
  const [escrever, setEscrever] = useState<{ ideia: string; pontos: string } | null>(ideia ? { ideia, pontos: loc.params.get("pontos") ?? "" } : null);
  const restam = useRestam("artigo");
  if (!data) return <Loading />;
  const novo = async () => { const a = await act(() => api.post<Artigo>("/artigos", { titulo: "Artigo sem título" })); if (a) navigate(`/site/artigos/${a.id}`); };
  const datas = proximas(ov ? parse(ov.agora) : new Date()).slice(0, 3);
  return (
    <div className="artigos-psi">
      <section className="card col" style={{ gap: 14 }} aria-labelledby="artigos-t">
        <div className="row wrap" style={{ justifyContent: "space-between", gap: 10 }}>
          <div className="col" style={{ gap: 2 }}>
            <h2 className="h3" id="artigos-t">Seus artigos</h2>
            {data.ia ? <Cota recurso="artigo" /> : <span className="small muted">Escreva do seu jeito: a IA ainda não foi ligada neste servidor.</span>}
          </div>
          <div className="row wrap" style={{ gap: 8 }}>
            <button type="button" className="btn" onClick={novo}><Pencil size={15} />Escrever do zero</button>
            {data.ia && <button type="button" className="btn brand" disabled={restam <= 0} onClick={() => setEscrever({ ideia: "", pontos: "" })}><Sparkles size={15} />Escrever com IA</button>}
          </div>
        </div>
        {data.artigos.length === 0 ? (
          <Vazio cena="caderno" titulo="Nenhum artigo ainda" compacto>
            Artigos ajudam quem procura ajuda a te conhecer e levam o seu site ao Google. Comece por uma das ideias ao lado, ou pela sua.
          </Vazio>
        ) : (
          <ul className="lista-artigos">
            {data.artigos.map((a) => (
              <li key={a.id}>
                <a href={`/site/artigos/${a.id}`} onClick={onLink(`/site/artigos/${a.id}`)}>
                  {a.capa_url ? <img src={a.capa_url} alt="" loading="lazy" /> : <span className="sem-capa" aria-hidden />}
                  <span className="col grow" style={{ gap: 2, minWidth: 0 }}>
                    <b className="ellipsis">{a.titulo}</b>
                    <span className="small muted">{a.status === "publicado" && a.publicado_em ? `Publicado em ${quando(a.publicado_em)}` : `Rascunho, editado em ${quando(a.atualizado_em)}`}. {a.leitura} min de leitura</span>
                  </span>
                  <Chip tone={a.status === "publicado" ? "ok" : "outline"}>{a.status === "publicado" ? "No ar" : "Rascunho"}</Chip>
                </a>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="card col" style={{ gap: 12 }} aria-labelledby="ideias-t">
        <div className="col" style={{ gap: 2 }}>
          <h2 className="h3" id="ideias-t">Ideias para escrever</h2>
          <span className="small muted">Dos seus temas e das próximas datas de saúde mental.</span>
        </div>
        <ul className="pautas">
          {data.pautas.map((p) => (
            <li key={p.titulo}>
              <div className="col grow" style={{ gap: 2, minWidth: 0 }}><b>{p.titulo}</b>{p.angulo && <span className="small muted">{p.angulo}</span>}</div>
              <button type="button" className="btn sm" disabled={!data.ia || restam <= 0} onClick={() => setEscrever({ ideia: p.titulo, pontos: p.angulo })}>Escrever</button>
            </li>
          ))}
          {datas.map((c) => (
            <li key={c.id}>
              <div className="col grow" style={{ gap: 2, minWidth: 0 }}><b>{c.nome}</b><span className="small muted">{c.sobre}</span></div>
              <button type="button" className="btn sm" disabled={!data.ia || restam <= 0} onClick={() => setEscrever({ ideia: `${c.nome}: ${c.sobre}`, pontos: "" })}>Escrever</button>
            </li>
          ))}
        </ul>
        {data.pautas.length === 0 && <p className="tiny muted" style={{ margin: 0 }}>Monte o site com IA, na aba Site, para receber ideias a partir dos temas com que você trabalha.</p>}
      </section>
      {escrever && <EscreverComIA inicial={escrever} onClose={() => setEscrever(null)} />}
    </div>
  );
}

const TAMANHOS = [["curto", "Curto", "uns 2 minutos de leitura"], ["medio", "Médio", "uns 4 minutos"], ["longo", "Longo", "uns 5 minutos"]] as const;

function EscreverComIA({ inicial, onClose }: { inicial: { ideia: string; pontos: string }; onClose: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({ ideia: inicial.ideia, pontos: inicial.pontos, publico: "", tamanho: "medio" });
  const [escrevendo, setEscrevendo] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const enviar = async (ev: FormEvent) => {
    ev.preventDefault();
    setEscrevendo(true); setErro(null);
    try {
      const a = await api.post<Artigo>("/artigos/ia", f);
      toast(a.avisos_ia?.length ? a.avisos_ia[0] : "Rascunho pronto. Revise, ajuste com as suas palavras e publique.");
      changed();
      navigate(`/site/artigos/${a.id}`);
    } catch (x) { setErro((x as Error).message); setEscrevendo(false); }
  };
  return (
    <Drawer title="Escrever com IA" sub="A IA escreve um rascunho com o seu tom e a sua abordagem. Você revisa tudo antes de publicar." onClose={onClose}
      footer={<><button type="button" className="btn" onClick={onClose}>Cancelar</button><button type="submit" form="escrever-ia" className="btn brand" disabled={escrevendo || !f.ideia.trim()}><Sparkles size={15} />{escrevendo ? "Escrevendo" : "Escrever o rascunho"}</button></>}>
      <form id="escrever-ia" className="form" onSubmit={enviar}>
        <Field label="Sobre o que é o artigo?"><input className="input" required maxLength={300} value={f.ideia} onChange={(ev) => setF({ ...f, ideia: ev.target.value })} placeholder="Ansiedade antes de dormir" autoFocus /></Field>
        <Field label="O que você quer que ele diga? (opcional)" hint="Pontos, exemplos do dia a dia, o que costuma explicar nas sessões. Números e pesquisas, só se você der a fonte.">
          <textarea className="input" rows={5} maxLength={1200} value={f.pontos} onChange={(ev) => setF({ ...f, pontos: ev.target.value })} />
        </Field>
        <Field label="Para quem? (opcional)"><input className="input" maxLength={120} value={f.publico} onChange={(ev) => setF({ ...f, publico: ev.target.value })} placeholder="Adultos que trabalham muito" /></Field>
        <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}>
          <span>Tamanho</span>
          <div className="toggle-row" role="radiogroup" aria-label="Tamanho">
            {TAMANHOS.map(([k, l, d]) => <button key={k} type="button" role="radio" aria-checked={f.tamanho === k} title={d} className={`opt ${f.tamanho === k ? "on" : ""}`} onClick={() => setF({ ...f, tamanho: k })}>{l}</button>)}
          </div>
        </fieldset>
        {escrevendo && <p className="small muted" aria-live="polite" style={{ margin: 0 }}>Escrevendo o rascunho. Leva uns trinta segundos.</p>}
        {erro && <p className="note" role="alert" style={{ background: "var(--bad-soft)", borderColor: "transparent", color: "var(--bad)" }}>{erro}</p>}
        <Cota recurso="artigo" />
        <p className="tiny muted" style={{ margin: 0 }}>Este rascunho usa 1 pedido de IA para artigos. A IA segue as regras do CFP: sem promessa de resultado, sem diagnóstico do leitor, sem números inventados, e com o CVV quando o tema pede.</p>
      </form>
    </Drawer>
  );
}

/* ---------------------------------------------------------------- one article */
/** What the art cover is drawn from: the title, the first theme, and the site's colours (or the consultório's). */
const dadosDaArte = (a: Artigo, m: Marca) => ({ titulo: a.titulo, tema: a.temas[0] ?? "", nome_consultorio: m.nome_consultorio, cor: a.cores?.cor || m.cor,
  cor_escura: a.cores?.cor_escura || m.cor_escura, foto: m.foto, foto_tipo: m.foto_tipo });

/** What the art on the server was drawn for (capa_de): the title and the colours, so either changed draws it again. */
const chaveArte = (a: Artigo) => (a.cores ? `${a.titulo} | ${a.cores.cor}${a.cores.cor_escura}`.toUpperCase() : a.titulo);

function CapaPrevia({ a, marca, className = "capa-artigo-previa" }: { a: Artigo; marca: Marca | null; className?: string }) {
  const cv = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (!cv.current || !marca) return;
    const t = window.setTimeout(() => { void desenharCapa(cv.current!, dadosDaArte(a, marca)); }, 250);
    return () => window.clearTimeout(t);
  }, [a.titulo, a.temas, a.cores, marca]);  // eslint-disable-line react-hooks/exhaustive-deps
  return <canvas ref={cv} className={className} aria-label="A arte da capa" />;
}

function EditorArtigo({ id }: { id: number }) {
  const { marca } = useApp();
  const { data, error } = useData<Artigo>(`/artigos/${id}`);
  const toast = useToast();
  const act = useAction();
  const [a, setA] = useState<Artigo | null>(null);
  const [mudou, setMudou] = useState(false);
  const [salvo, setSalvo] = useState<string | null>(null);
  const [antes, setAntes] = useState<Artigo["antes"] | null>(null);
  const [revisando, setRevisando] = useState(false);
  const [pedido, setPedido] = useState("");
  const corpoRef = useRef<HTMLTextAreaElement>(null);
  const timer = useRef(0);
  const ultimo = useRef<Artigo | null>(null);
  const arteFeita = useRef(false);
  ultimo.current = a;
  const restam = useRestam("artigo");
  useEffect(() => { if (data && !ultimo.current) setA(data); }, [data]);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  // an article on the air with the art but no picture of it yet (from before "Sem capa" went away): drawn now
  useEffect(() => {
    if (!a || !marca || arteFeita.current || a.status !== "publicado" || a.capa_tipo !== "arte" || (a.capa && a.capa_de === chaveArte(a))) return;
    arteFeita.current = true;
    void garantirCapa(a).catch(() => { /* tried again on the next save */ });
  });  // eslint-disable-line react-hooks/exhaustive-deps
  if (error) return <div className="card"><Vazio cena="pagina-nao-encontrada" titulo="Artigo não encontrado" acao={<a className="btn" href="/site?aba=artigos" onClick={onLink("/site?aba=artigos")}>Ver os artigos</a>}>{error}</Vazio></div>;
  if (!a || !marca) return <Loading />;
  const publicado = a.status === "publicado";
  const textos = (x: Artigo) => ({ titulo: x.titulo, resumo: x.resumo, corpo: x.corpo ?? "", temas: x.temas });
  async function gravar(campos: Partial<Artigo>) {
    const r = await api.patch<Artigo>(`/artigos/${id}`, campos);
    setA((x) => x && { ...x, slug: r.slug, avisos: r.avisos, leitura: r.leitura, atualizado_em: r.atualizado_em, capa: r.capa, capa_url: r.capa_url, capa_de: r.capa_de, capa_tipo: r.capa_tipo, status: r.status });
    setSalvo(hm(r.atualizado_em));
    return r;
  }
  // a draft saves itself as it is written; one on the air only when the psychologist saves (the site shows it at once)
  const mudar = (campos: Partial<Artigo>) => {
    setA({ ...a, ...campos });
    setMudou(true);
    if (publicado) return;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => { const x = ultimo.current; if (x) gravar(textos(x)).then(() => setMudou(false), (e: Error) => toast(e.message, true)); }, 900);
  };
  /** The art cover is drawn again when the title or the site's colours changed since it was made. */
  async function garantirCapa(x: Artigo) {
    if (x.capa_tipo !== "arte" || (x.capa && x.capa_de === chaveArte(x))) return;
    const dados = await capaComoImagem(dadosDaArte(x, marca!));
    const img = await api.post<{ id: string }>("/personalizar/imagens", { papel: "artigo", dados });
    await gravar({ capa: img.id, capa_de: chaveArte(x) });
  }
  const salvarTudo = async () => {
    window.clearTimeout(timer.current);
    const r = await act(async () => { await gravar(textos(a)); if (publicado) await garantirCapa(a); }, publicado ? "Alterações no ar." : "Salvo.");
    if (r !== null) setMudou(false);
  };
  const publicar = async () => {
    window.clearTimeout(timer.current);
    const r = await act(async () => {
      await gravar(textos(a));
      await garantirCapa(a);
      return api.post<Artigo>(`/artigos/${id}/publicar`, {});
    }, "Artigo publicado no seu site.");
    if (r) { setA((x) => x && { ...x, status: r.status, publicado_em: r.publicado_em }); setMudou(false); changed(); }
  };
  const despublicar = async () => {
    const r = await act(() => api.post<Artigo>(`/artigos/${id}/despublicar`, {}), "O artigo saiu do ar. Continua aqui como rascunho.");
    if (r) setA((x) => x && { ...x, status: r.status });
  };
  const apagar = async () => {
    if (!window.confirm(`Apagar "${a.titulo}"? Não tem como desfazer.`)) return;
    window.clearTimeout(timer.current);
    // not through useAction: its reload would ask again for the article that is gone (the list loads on its own)
    try { await api.del(`/artigos/${id}`); } catch (x) { toast((x as Error).message, true); return; }
    navigate("/site?aba=artigos");
    toast("Artigo apagado.");
  };
  const revisar = async (p: string) => {
    if (!p.trim()) return;
    setRevisando(true);
    try {
      window.clearTimeout(timer.current);
      await gravar(textos(a));  // the AI starts from the words on the screen
      const r = await api.post<Artigo>(`/artigos/${id}/ia`, { pedido: p });
      setAntes(r.antes ?? null);
      setA({ ...r, ia: a.ia, cores: a.cores }); setMudou(false); setPedido("");
      changed();
      toast(r.avisos_ia?.length ? r.avisos_ia[0] : "Pronto. Confira o texto revisado; se preferir, volte ao anterior.");
    } catch (e) { toast((e as Error).message, true); } finally { setRevisando(false); }
  };
  const desfazer = async () => {
    if (!antes) return;
    const r = await act(() => gravar({ titulo: antes.titulo, resumo: antes.resumo, corpo: antes.corpo, temas: antes.temas, post: antes.post }), "Texto anterior de volta.");
    if (r) { setA((x) => x && { ...x, ...antes }); setAntes(null); }
  };
  const capa = async (tipo: CapaTipo) => {
    const r = await act(() => gravar({ capa_tipo: tipo }));
    if (r && tipo === "arte" && publicado) await act(() => garantirCapa({ ...a, ...r, capa_tipo: "arte" }));
  };
  const usarBanner = async (ids: string[]) => {
    await gravar({ capa: ids[0] ?? null, capa_tipo: "banner", capa_de: "" });
    toast(ids[0] ? "Banner salvo." : "O banner saiu do artigo.");
  };
  const inserir = (marcaTexto: string, fim = "", linha = false) => {
    const el = corpoRef.current;
    if (!el) return;
    const { selectionStart: i, selectionEnd: f, value: v } = el;
    let novo: string, pos: number;
    if (linha) { const ini = v.lastIndexOf("\n", i - 1) + 1; novo = v.slice(0, ini) + marcaTexto + v.slice(ini); pos = f + marcaTexto.length; }
    else { novo = v.slice(0, i) + marcaTexto + (v.slice(i, f) || "texto") + fim + v.slice(f); pos = (f > i ? f : i + 5) + marcaTexto.length + fim.length; }
    mudar({ corpo: novo });
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(pos, pos); });
  };
  const raiz = `/c/${marca.slug}`;
  const linkSite = `${raiz}/artigos/${a.slug}${publicado ? "" : "?previa=1"}`;
  const urlPublica = `${location.origin}${raiz}/artigos/${a.slug}`;
  const avisosLocais = verificar(`${a.titulo}\n${a.resumo}\n${a.corpo ?? ""}`, { crp: marca.crp, titulo_prof: marca.titulo_prof ?? "", nome: marca.nome });
  const avisos = [...new Set([...(a.avisos ?? []), ...avisosLocais.map((x) => x.texto)])];
  const copiar = async () => { try { await navigator.clipboard.writeText(urlPublica); toast("Link copiado."); } catch { toast("Não deu para copiar.", true); } };
  const temBanner = a.capa_tipo === "banner" && !!a.capa && !!a.capa_url;
  const semIa = a.ia === false;
  return (
    <>
      <div className="row" style={{ marginBottom: 6 }}><a className="linkbtn row" style={{ gap: 4 }} href="/site?aba=artigos" onClick={onLink("/site?aba=artigos")}><ArrowLeft size={14} />Artigos</a></div>
      <PageHead title={a.titulo || "Artigo sem título"} sub={publicado ? `No ar desde ${a.publicado_em ? quando(a.publicado_em) : ""}. ${a.leitura} min de leitura.` : `Rascunho. ${a.leitura} min de leitura.`} />
      <div className="editor-artigo">
        <section className="card form" aria-label="Texto do artigo">
          <Field label="Título" hint={`${a.titulo.length} de 120. O jeito que as pessoas procuram no Google funciona bem.`}>
            <input className="input titulo-artigo" maxLength={120} value={a.titulo} onChange={(ev) => mudar({ titulo: ev.target.value })} />
          </Field>
          <Field label="Resumo" hint={`${a.resumo.length} de 200. Até 160 caracteres aparecem inteiros no Google e no cartão do artigo.`}>
            <textarea className="input" rows={2} maxLength={200} value={a.resumo} onChange={(ev) => mudar({ resumo: ev.target.value })} />
          </Field>
          <div className="field">
            <span id="corpo-rotulo">Texto</span>
            <div className="barra-texto" role="toolbar" aria-label="Formatação">
              <button type="button" className="btn sm" onClick={() => inserir("## ", "", true)}><Heading2 size={15} />Subtítulo</button>
              <button type="button" className="btn sm" onClick={() => inserir("- ", "", true)}><List size={15} />Lista</button>
              <button type="button" className="btn sm" onClick={() => inserir("**", "**")}><Bold size={15} />Negrito</button>
              <button type="button" className="btn sm" onClick={() => inserir("*", "*")}><Italic size={15} />Itálico</button>
            </div>
            <textarea ref={corpoRef} className="input corpo-editor" rows={20} aria-labelledby="corpo-rotulo" value={a.corpo ?? ""} onChange={(ev) => mudar({ corpo: ev.target.value })}
              placeholder={"Comece pelo que a pessoa sente ou pergunta.\n\n## Um subtítulo\n\nParágrafos curtos, com uma linha em branco entre eles.\n\n- Um item de lista\n- Outro item"} />
            <span className="hint">Uma linha em branco separa os parágrafos. "## " no começo da linha faz um subtítulo, "- " um item de lista, **duas estrelas** deixam em negrito e *uma* em itálico.</span>
          </div>
          <Field label="Temas (separe por vírgula)">
            <input className="input" value={a.temas.join(", ")} onChange={(ev) => mudar({ temas: ev.target.value.split(",").map((x) => x.trimStart()).slice(0, 6) })} placeholder="Ansiedade, Sono" />
          </Field>
        </section>
        <aside className="col" style={{ gap: 14, minWidth: 0 }}>
          <section className="card col" style={{ gap: 10 }} aria-labelledby="capa-t">
            <b id="capa-t" className="small">Capa</b>
            <div className="toggle-row" role="radiogroup" aria-label="Capa">
              {([["arte", "Arte com as suas cores"], ["banner", "Banner"]] as const).map(([k, l]) => (
                <button key={k} type="button" role="radio" aria-checked={a.capa_tipo === k} className={`opt ${a.capa_tipo === k ? "on" : ""}`} onClick={() => a.capa_tipo !== k && capa(k)}>{l}</button>
              ))}
            </div>
            {a.capa_tipo === "arte" && <CapaPrevia a={a} marca={marca} />}
            {a.capa_tipo === "banner" && (
              <CampoFotos papel="artigo" formato="banner" max={1} usadas={temBanner ? [a.capa!] : []} rotulo="Banner" cores={[marca.cor, marca.cor_escura]}
                vazio="Escolha uma imagem horizontal, sem pessoas identificáveis. Ela é recortada em 1200 × 630." onMudar={usarBanner} />
            )}
            <span className="tiny muted">A capa aparece no site e quando alguém compartilha o link no WhatsApp ou no Instagram.</span>
          </section>
          {avisos.length > 0 && (
            <section className="card col avisos-site" aria-label="Avisos do Código de Ética">
              <b className="small">Revise antes de publicar</b>
              <ul>{avisos.map((x) => <li key={x} className="small">{x}</li>)}</ul>
            </section>
          )}
          <section className="card col refazer-ia" style={{ gap: 8 }} aria-labelledby="revisar-t">
            <b id="revisar-t" className="small row" style={{ gap: 6 }}><Sparkles size={14} />Revisar com IA</b>
            <div className="pz-fichas">{["Mais curto", "Linguagem mais simples", "Mais exemplos do dia a dia", "Título mais claro"].map((p) => (
              <button key={p} type="button" className="pz-ficha" disabled={revisando || semIa || restam <= 0} onClick={() => revisar(p)}>{p}</button>
            ))}</div>
            <form className="row" style={{ gap: 8 }} onSubmit={(ev) => { ev.preventDefault(); void revisar(pedido); }}>
              <input className="input" maxLength={300} value={pedido} onChange={(ev) => setPedido(ev.target.value)} placeholder="Ou diga como" aria-label="O que mudar no artigo" />
              <button type="submit" className="btn sm" disabled={revisando || semIa || restam <= 0 || !pedido.trim()}>Pedir</button>
            </form>
            <span className="tiny muted">{revisando ? "A IA está revisando o artigo..." : semIa ? "A IA ainda não foi ligada neste servidor." : publicado ? "O artigo está no ar: a revisão aparece no site assim que fica pronta." : "Conta como um pedido de IA para artigos."}</span>
            {!semIa && <Cota recurso="artigo" />}
            {antes && <div><button type="button" className="btn sm ghost" onClick={desfazer}><Undo2 size={14} />Voltar ao texto anterior</button></div>}
          </section>
          <section className="card col" style={{ gap: 8 }} aria-labelledby="levar-t">
            <b id="levar-t" className="small">Levar o artigo adiante</b>
            <div className="row wrap" style={{ gap: 8 }}>
              <a className="btn sm" href={linkSite} target="_blank" rel="noopener noreferrer"><ExternalLink size={14} />{publicado ? "Ver no site" : "Ver a prévia"}</a>
              {publicado && <button type="button" className="btn sm" onClick={copiar}><Copy size={14} />Copiar o link</button>}
              {publicado && <button type="button" className="btn sm" onClick={() => navigate(`/divulgacao?modelo=artigo-${a.id}`)}>Virar post</button>}
            </div>
            {!publicado && <span className="tiny muted">Depois de publicado, o artigo vira post para o Instagram em Divulgação.</span>}
          </section>
        </aside>
      </div>
      <section className="card previa-artigo" aria-label="Prévia do artigo">
        <span className="contexto">Prévia</span>
        <article className="artigo" style={{ padding: 0 }}>
          {a.capa_tipo === "arte" ? <CapaPrevia a={a} marca={marca} className="artigo-capa" /> : temBanner ? <img className="artigo-capa" src={a.capa_url} alt="" /> : null}
          {!!a.temas.filter(Boolean).length && <p className="artigo-temas">{a.temas.filter(Boolean).join(", ")}</p>}
          <h1>{a.titulo}</h1>
          {a.resumo && <p className="artigo-lead">{a.resumo}</p>}
          <Corpo texto={a.corpo ?? ""} />
        </article>
      </section>
      <div className="barra-artigo" role="region" aria-label="Ações do artigo">
        <Chip tone={publicado ? "ok" : "outline"} dot>{publicado ? "No ar" : "Rascunho"}</Chip>
        <span className="tiny muted" aria-live="polite">{mudou ? (publicado ? "Alterações não salvas" : "Salvando...") : salvo ? `Salvo às ${salvo}` : ""}</span>
        <div className="grow" />
        <button type="button" className="btn ghost danger" onClick={apagar} aria-label="Apagar o artigo" title="Apagar o artigo"><Trash2 size={15} /><span className="hide-sm" aria-hidden>Apagar</span></button>
        {publicado && <button type="button" className="btn" onClick={despublicar}>Tirar do ar</button>}
        {publicado ? <button type="button" className="btn brand" disabled={!mudou} onClick={salvarTudo}>Salvar no site</button>
          : <button type="button" className="btn brand" onClick={publicar}>Publicar</button>}
      </div>
    </>
  );
}
