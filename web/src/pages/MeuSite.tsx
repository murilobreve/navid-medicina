/** Meu site: the clinic's own site (app/meusite.py) and its articles (app/artigos.py), on the clinic's side.
 *  The wizard asks a lot in six short steps, every question optional (sobre a clínica, responsáveis técnicos, empresas e
 *  serviços, onde atende, visual do site, do seu jeito), keeps each answer as it is given and sends what belongs to the
 *  clinic (where it is) to the profile. The AI reads every answer and makes the first draft (or the site is made without
 *  it); the clinic turns sections on and off, puts them in order, rewrites any of them, sees the draft beside it and
 *  publishes when ready. What was skipped shows in the editor with a way to complete it. Navid Medicina do Trabalho: the
 *  site speaks to companies (GET /api/site answers ramo "medicina_trabalho", its steps and its options): the services
 *  in place of the themes, the clinic's address in place of online or in person, the technical directors in place of
 *  a psychologist's formation, a proposal in place of a session, and medical publicity in place of the CFP's rules. */
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { ArrowDown, ArrowLeft, ArrowUp, ArrowUpDown, Bold, Check, Copy, Ellipsis, ExternalLink, Eye, Heading2, ImagePlus, Italic, List, Monitor, Palette, Pencil, Plus, Smartphone, Sparkles, Trash2, Undo2, X } from "lucide-react";
import { useAcesso, useApp } from "../App";
import { api } from "../lib/api";
import { hm, parse } from "../lib/format";
import { navigate, onLink, useLocation } from "../lib/router";
import { PECA_AO_RESPONSAVEL } from "../lib/configuracoes";
import { capaComoImagem, desenharCapa } from "../lib/capaArtigo";
import { PALETAS, PADRAO, iniciais, sobre as textoSobre, type Marca } from "../lib/marca";
import { changed, Chip, Drawer, ErrorBox, Field, Loading, PageHead, useAction, useAvisoAoSair, useConfirmar, useData, useToast, Vazio } from "../components/ui";
import { Cena } from "../components/Desenhos";
import { Corpo } from "../components/Corpo";
import { CotaIA, useCotaIA } from "../components/CotaIA";
import { CampoFotos, useFotoPerfil } from "../components/Fotos";
import { InstituicaoCampo } from "../components/Instituicao";
import type {
  Artigo, ArtigosLista, BaseSite, CadastroSite, CapaTipo, FaltaSite, ItemFormacao, ItemSite, PassoSite, Pauta, SecaoSite, SiteEstado,
  TipoFormacao, TipoSecao, TomSite, VisualSite,
} from "../lib/types";
import "../site.css";

/** What the editor shows of the warnings (meusite.cfp, avisos_modalidade): each sentence quoted, in its section.
 *  `ajuste`: a missing CRP or signature, fixed in the profile; `ajustar`: a card /site/modalidade makes again. */
interface AvisoCfp { secao: TipoSecao; trecho: string; motivos: string[]; grave: boolean; ajuste?: "crp" | "titulo" }
interface Atencao { secao: TipoSecao | ""; texto: string; trecho?: string; ajustar?: boolean }
/** The words before the site was made again, for "Desfazer". */
type Anterior = { secoes: SecaoSite[]; pautas: Pauta[] };
type Estado = SiteEstado & { cfp?: AvisoCfp[]; atencao?: Atencao[]; anterior?: Anterior | null };

const COM_IA: TipoSecao[] = ["sobre", "como", "temas", "primeira", "perguntas", "contato"];
const PEDIDOS = ["Mais curto", "Mais direto", "Mais simples", "Outra versão"];
const TONS: Record<TomSite, string> = { acolhedor: "Caloroso e gentil", direto: "Claro e objetivo", leve: "Leve e próximo" };
const link = (para: string, texto: string) => <a href={para} onClick={onLink(para)}>{texto}</a>;
const DE_ONDE: Partial<Record<TipoSecao, ReactNode>> = {
  equipe: <>As pessoas vêm de {link("/configuracoes?aba=personalizar", "Configurações, Personalizar com IA")}, em Quem atende.</>,
  espaco: "Até quatro fotos do lugar, recortadas em 4:3. A seção aparece quando há pelo menos uma.",
  artigos: <>Mostra os três artigos publicados mais recentes. Escreva na {link("/site?aba=artigos", "aba Artigos")}.</>,
  onde: "Onde fica a clínica. Vale para a página da clínica, o site e o Google.",
};

/** The sections' names in the clinic's words where the server still uses a psychologist's (app/meusite.py NOMES). */
const nomesDe = (e: SiteEstado): Record<TipoSecao, string> => ({ ...e.nomes, onde: "Onde fica a clínica", equipe: "Equipe" });
/** A section's title as the server first writes it (app/meusite.py TITULOS), in the clinic's words: the same the site
 *  shows (pages/Site.tsx TITULOS_OC), and the one the editor saves. */
const TITULOS_OC: Record<string, string> = { "Onde atendo": "Onde fica a clínica", "Quem atende": "Equipe", "Vamos conversar?": "Peça uma proposta" };
const tituloSecao = (s: SecaoSite) => (s.titulo && TITULOS_OC[s.titulo]) || s.titulo || "";

/** What the wizard left blank (app/meusite.faltas), in the clinic's words; null for what has no meaning for a clinic (a
 *  psychologist's photo, online or in person: the clinic is a place the companies send their people to). */
function textoFalta(t: string): string | null {
  if (/atende online, presencialmente/.test(t) || /Falta a sua foto/.test(t) || /especialização está sem o nome/.test(t)) return null;
  if (/cidade de onde você atende/.test(t)) return "Ficou em branco a cidade da clínica, então o site não diz a cidade.";
  if (/endereço ficou em branco/.test(t)) return `O endereço da clínica ficou em branco, então ${/só a cidade/.test(t) ? "Onde fica a clínica mostra só a cidade, sem o botão do mapa" : "a seção Onde fica a clínica não aparece"}.`;
  if (/formação ficou em branco/.test(t)) return "Os responsáveis técnicos ficaram em branco, então o Sobre não lista quem responde por cada área da clínica.";
  if (/temas com que você trabalha/.test(t)) return "Os serviços ficaram em branco, então a seção Serviços não aparece.";
  return t;
}
const faltasDe = (fs: FaltaSite[]) => fs.flatMap((f) => { const texto = textoFalta(f.texto); return texto ? [{ ...f, texto }] : []; });

/** A clinic sees people in person, at its address: the wizard never asks online or in person, and a clinic that never
 *  answered starts with its address shown (the page and the site only show it so). */
const comPresencial = (c: CadastroSite): CadastroSite => (c.modalidade === "presencial" || c.modalidade === "ambos" ? c : { ...c, modalidade: "presencial", mostrar_endereco: true });

/** The dates of occupational health and safety, for article ideas (the mental-health ones of lib/posts.ts are a
 *  psychologist's). `dia` empty: the whole month. */
const DATAS_SST: { id: string; nome: string; mes: number; dia?: number; sobre: string }[] = [
  { id: "abril-verde", nome: "Abril Verde", mes: 4, sobre: "O mês da segurança e da saúde no trabalho: prevenção de acidentes e de doenças do trabalho." },
  { id: "28-abril", nome: "28 de abril, Dia Mundial da Segurança e Saúde no Trabalho", mes: 4, dia: 28, sobre: "No Brasil, também o dia em memória das vítimas de acidentes e doenças do trabalho." },
  { id: "27-julho", nome: "Dia Nacional de Prevenção de Acidentes do Trabalho", mes: 7, dia: 27, sobre: "Um bom momento para falar de PGR, treinamentos e da CIPA." },
  { id: "outubro-rosa", nome: "Outubro Rosa", mes: 10, sobre: "Prevenção do câncer de mama: o que a empresa pode levar aos colaboradores." },
  { id: "novembro-azul", nome: "Novembro Azul", mes: 11, sobre: "Saúde do homem: o que a empresa pode levar aos colaboradores." },
];
/** The next date of each, from today (as lib/posts.ts proximas does for its own list). */
function proximasSst(hoje: Date) {
  const dia = new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate());
  return DATAS_SST.map((c) => {
    let d = new Date(hoje.getFullYear(), c.mes - 1, c.dia ?? 1);
    const fim = c.dia ? d : new Date(hoje.getFullYear(), c.mes, 0);
    if (fim < dia) d = new Date(hoje.getFullYear() + 1, c.mes - 1, c.dia ?? 1);
    return { ...c, data: d };
  }).sort((a, b) => a.data.getTime() - b.data.getTime());
}

/** A reading of an article against what the clinic's publicity leaves out (the site's own rules: no promised result,
 *  no price, no testimonial, no sensationalism). It looks for words, so it is a reminder, not a verdict. */
const REGRAS_CFM: [RegExp, string][] = [
  [/r\$|\bpreço|desconto|promoç|sorteio|\bgr[áa]tis|cupom/i, "Preço, desconto ou promoção: o site da clínica não fala de preço."],
  [/garant|\bcura\b|\bcurar|100 ?%|resultado (certo|garantido)|definitivamente|para sempre/i, "Promessa de resultado: a publicidade médica não promete resultado."],
  [/depoimento|meus? pacientes? (disse|contou|falou)|caso real|antes e depois/i, "Depoimento ou caso de paciente: não publique nada que possa identificar alguém."],
  [/(a|o) melhor (cl[íi]nica|m[ée]dic)|[úu]nic[ao] (cl[íi]nica|que)|milagr|chocante|urgente/i, "Superlativo ou tom sensacionalista: prefira dizer o que a clínica faz."],
];
const verificarCfm = (texto: string) => REGRAS_CFM.filter(([re]) => re.test(texto)).map(([, msg]) => msg);
/** A warning of the wizard's steps without the closing "Dá para completar no passo..." (a button beside it says so). */
const semPasso = (t: string) => t.replace(/ Dá para completar.*$/, "");
const descartar = { titulo: "Descartar o que foi escrito?", texto: "O que você digitou nesta janela ainda não foi salvo.", confirmar: "Descartar",
  cancelar: "Continuar escrevendo", perigo: true };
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
  if (!ia) return <span className="small muted">A IA ainda não está disponível neste servidor. O site é montado com as suas respostas e o seu cadastro.</span>;
  return <CotaIA recurso={recurso} />;
}

export default function MeuSite() {
  const loc = useLocation();
  const seg = loc.path.split("/").filter(Boolean);
  const artigo = seg[1] === "artigos" && seg[2] ? seg[2] : null;
  const aba = loc.params.get("aba") === "artigos" ? "artigos" : "site";
  useEffect(() => { if (!artigo) document.querySelector('.toggle-row[role="tablist"] .opt.on')?.scrollIntoView({ block: "nearest", inline: "center" }); }, [aba, artigo]);
  if (artigo) return <EditorArtigo key={artigo} id={Number(artigo)} />;
  return (
    <>
      <PageHead title="Meu site" sub="O site da sua clínica, montado com o que você conta: você ajusta cada seção e publica quando quiser. E os artigos, que levam o site ao Google." />
      <div className="toggle-row" role="tablist" aria-label="Partes do Meu site">
        {([["site", "Site"], ["artigos", "Artigos"]] as const).map(([k, l]) => (
          <button key={k} id={`site-aba-${k}`} type="button" role="tab" aria-selected={aba === k} aria-controls={`site-painel-${k}`} className={`opt ${aba === k ? "on" : ""}`}
            onClick={() => navigate(k === "site" ? "/site" : "/site?aba=artigos", true)}>{l}</button>
        ))}
      </div>
      <div id={`site-painel-${aba}`} role="tabpanel" aria-labelledby={`site-aba-${aba}`} className="col" style={{ gap: "inherit", minWidth: 0 }}>
        {aba === "site" ? <AbaSite /> : <AbaArtigos ideia={loc.params.get("ideia")} />}
      </div>
    </>
  );
}

/* ================================================================ the site */
const PASSOS: PassoSite[] = ["sobre", "formacao", "publico", "onde", "visual", "jeito"];

function AbaSite() {
  const loc = useLocation();
  const pedido = loc.params.get("passo") as PassoSite | null;
  const { data, error, reload } = useData<Estado>("/site");
  const [e, setE] = useState<Estado | null>(null);
  const [montar, setMontar] = useState<PassoSite | null>(null);
  // the words before the site was made again (or its cards adjusted): "Desfazer" stays in the editor until then
  const [anterior, setAnterior] = useState<Anterior | null>(null);
  useEffect(() => { if (data) setE(data); }, [data]);
  useEffect(() => { if (pedido && PASSOS.includes(pedido)) setMontar(pedido); }, [pedido]);
  const toast = useToast();
  const act = useAction();
  if (!e) return error ? <ErrorBox msg={error} retry={reload} /> : <Loading />;
  const desfazer = async (a: Anterior) => {
    const r = await act(() => api.put<Estado>("/site", { secoes: a.secoes, pautas: a.pautas }), "Os textos de antes voltaram.");
    if (r) { setE(r); setAnterior(null); }
  };
  /** A new state from the server; with the words it replaced, the notice offers to bring them back. */
  const aplicar = (n: Estado, aviso?: string) => {
    setE(n);
    if (n.anterior) setAnterior(n.anterior);
    if (aviso) toast(aviso, false, n.anterior ? { rotulo: "Desfazer", fazer: () => void desfazer(n.anterior!) } : undefined);
  };
  // asked already (Cancelar) or saved (Montar, Salvar e voltar): the assistant's own way out passes its guard
  const sair = (n?: Estado, aviso?: string) => { if (n) aplicar(n, aviso); setMontar(null); if (pedido) navigate("/site", true, true); };
  if (!e.rascunho || montar) return <Assistente key={montar ?? "novo"} e={e} inicio={montar ?? "sobre"} onPronto={sair} onVoltar={e.rascunho ? sair : undefined} />;
  // an edit after the words were replaced: "Desfazer" would take it back too, so it goes away
  return <EditorSite e={e} setE={(n) => { setE(n); setAnterior(null); }} onMontar={(p) => setMontar(p)} aplicar={aplicar} anterior={anterior} desfazer={desfazer} />;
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
  sobre: "Com as palavras da clínica. A IA usa o que você escrever e não inventa serviços, números nem prazos.",
  formacao: "Quem responde tecnicamente pela clínica, com o registro de cada um. O que ficar em branco não aparece no site, e a IA não acrescenta nada.",
  publico: "Escolha quantos quiser. Se faltar algum, escreva e some.",
  onde: "Vale para a página da clínica, o site e o Google.",
  visual: "Estilo, cores, letras, capa e fotos. A prévia mostra cada escolha na hora.",
  jeito: "O tom dos textos e como as empresas falam com a clínica.",
};
/** The same, on a server without the AI: nothing promises it. */
const SUBS_SEM_IA: Partial<Record<PassoSite, string>> = {
  sobre: "Com as palavras da clínica. O site usa o que você escrever, sem inventar serviços, números nem prazos.",
  formacao: "Quem responde tecnicamente pela clínica, com o registro de cada um. O que ficar em branco não aparece no site.",
};

type Editaveis = Pick<CadastroSite, "modalidade" | "cidade" | "end_uf" | "end_cep" | "end_logradouro" | "end_bairro" | "endereco_publico" | "mostrar_endereco" | "duracao" | "telefone" | "mostrar_whatsapp">;
/** The cover and the space's photos, saved as soon as they are chosen (ids of the photo library). */
type FotosCadastro = { capa?: string; galeria?: string[] };
export const editaveis = (c: CadastroSite): Editaveis => ({ modalidade: c.modalidade, cidade: c.cidade, end_uf: c.end_uf, end_cep: c.end_cep, end_logradouro: c.end_logradouro,
  end_bairro: c.end_bairro, endereco_publico: c.endereco_publico, mostrar_endereco: c.mostrar_endereco, duracao: c.duracao, telefone: c.telefone, mostrar_whatsapp: c.mostrar_whatsapp });

/** Something for the AI to write from (meusite.tem_material): any answer of the wizard, or the profile's presentation.
 *  Without one, the screen says so before asking (the server refuses it too). */
const temMaterial = (b: BaseSite, c: CadastroSite, apresentacao: string) => !!(
  b.sobre_voce.trim() || b.link.trim() || b.formacao.some((f) => f.nome.trim() || f.instituicao.trim()) || b.anos !== null || b.publico.length
  || b.temas.length || b.idade_min !== null || b.idade_max !== null || b.como_chegar.trim() || b.acessibilidade.length || b.convenios.length
  || b.reembolso !== null || b.idiomas.length || c.modalidade || c.cidade.trim() || apresentacao.trim());

/** A section with words of its own (meusite._vazia): made again, they are rewritten. */
const temTexto = (s: SecaoSite) => !!(s.texto || s.intro || s.itens?.length || s.passos?.length || s.formacao?.length);
const emLista = (xs: string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(", ")} e ${xs[xs.length - 1]}` : xs[0] ?? "");

function Assistente({ e, inicio, onPronto, onVoltar }: { e: Estado; inicio: PassoSite; onPronto: (n: Estado, aviso?: string) => void; onVoltar?: (n?: Estado) => void }) {
  const { marca } = useApp();
  const master = useAcesso().master;  // the CRP is in the psychologist's own profile
  const toast = useToast();
  // opened from the editor at one step ("Visual do site", "Completar"): saving and going back is the way out, and
  // making the site again is a choice of its own, never the button at hand
  const atalho = !!e.rascunho && inicio !== "sobre";
  const [perguntar, setPerguntar] = useState<boolean | null>(null);  // making it again (with the AI or not): the question first
  const [b, setB] = useState<BaseSite>(() => ({ ...e.respostas, sobre_voce: e.respostas.sobre_voce || marca?.apresentacao || "" }));
  const [cad, setCad] = useState<CadastroSite>(() => comPresencial(e.cadastro));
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
  // what the server has: an answer changed after it asks before the screen goes (the "Cancelar" too)
  const salvoB = useRef(JSON.stringify(b));
  const salvoCad = useRef(JSON.stringify(editaveis(cad)));
  const sujo = JSON.stringify(b) !== salvoB.current || JSON.stringify(editaveis(cad)) !== salvoCad.current;
  useAvisoAoSair(sujo && !trabalhando, true);  // the Artigos tab too: it is the same address
  const confirmar = useConfirmar();
  const salvar = async (cadastro: Editaveis & FotosCadastro = editaveis(cad)) => {
    const enviado = JSON.stringify(b);
    const r = await api.put<SiteEstado>("/site/respostas", { base: b, cadastro });
    salvoB.current = enviado;
    salvoCad.current = JSON.stringify(editaveis(cad));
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
    const enviado = JSON.stringify(b);
    const t = window.setTimeout(() => { api.put<SiteEstado>("/site/respostas", { base: b }).then((r) => { salvoB.current = enviado; setFaltas(r.faltas); }, () => { /* kept again on the next step */ }); }, 1200);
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
  // the sections whose words a new making rewrites (the cover's line too, with the AI), and the ones still empty
  const comTexto = (e.rascunho?.secoes ?? []).filter((s) => COM_IA.includes(s.tipo) && temTexto(s));
  const vazias = (e.rascunho?.secoes ?? []).filter((s) => COM_IA.includes(s.tipo) && !temTexto(s));
  // what a new making can fill: without the AI, "Com o que posso ajudar" is made only of the themes of "Quem você atende"
  const enchem = (comIa: boolean) => vazias.filter((s) => comIa || s.tipo !== "temas" || b.temas.length > 0);
  const nomes = (xs: SecaoSite[]) => emLista(xs.map((s) => nomesDe(e)[s.tipo]));
  const pedirMontar = (comIa: boolean) => (comTexto.length ? setPerguntar(comIa) : montar(comIa, false));
  const montar = async (comIa: boolean, soVazias: boolean) => {
    setPerguntar(null);
    setTrabalhando(comIa ? "ia" : "modelo"); setErro(null);
    try {
      const r = await api.post<Estado>(comIa ? "/site/ia" : "/site/padrao", { base: b, cadastro: editaveis(cad), so_vazias: soVazias });
      changed();
      if (!soVazias) {
        onPronto(r, comIa ? "Rascunho pronto. Revise cada seção e publique quando quiser." : "Rascunho pronto, feito com as suas respostas. Ajuste os textos com as suas palavras.");
        return;
      }
      // the notice says what really got words; with nothing new there is nothing to undo
      const novas = r.rascunho?.secoes ?? [];
      const ganharam = vazias.filter((v) => novas.some((s) => s.tipo === v.tipo && temTexto(s)));
      const ficaram = vazias.filter((v) => !ganharam.includes(v));
      const ainda = ficaram.length === 0 ? "" : ficaram.some((s) => s.tipo === "temas") && !b.temas.length && !comIa
        ? ` ${nomesDe(e).temas} continua vazia até você responder ${e.passos.publico}.` : ` ${nomes(ficaram)} ${ficaram.length === 1 ? "continua vazia" : "continuam vazias"}.`;
      onPronto(ganharam.length ? r : { ...r, anterior: null }, ganharam.length
        ? `Pronto. ${nomes(ganharam)} ${ganharam.length === 1 ? "ganhou" : "ganharam"} texto, e o que você tinha escrito ficou como estava.${ainda}`
        : `Nada mudou.${ainda}`);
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
        {primeiraVez && <Cena nome="site-clinica" className="cena-lado" />}
        <div className="col" style={{ gap: 4, minWidth: 0 }}>
          <span className="contexto">Passo {i + 1} de {PASSOS.length}. Tudo é opcional.</span>
          <h2 id="assistente-t" ref={titulo} tabIndex={-1}>{primeiraVez ? "Seu site, pronto em alguns minutos" : e.passos[passo]}</h2>
          <p className="small muted" style={{ margin: 0 }}>{primeiraVez ? `Seis passos curtos. Responda o que quiser e pule o resto: ${e.ia ? "a IA escreve a base" : "o site é montado"} com as suas respostas, e você revisa tudo antes de publicar.`
            : (!e.ia && SUBS_SEM_IA[passo]) || SUBS[passo]}</p>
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
          {passo === "sobre" && <PassoSobre b={b} setB={setB} ia={e.ia} />}
          {passo === "formacao" && <ResponsaveisEditor itens={b.formacao} set={(formacao) => setB({ ...b, formacao })} />}
          {passo === "publico" && <PassoPublico b={b} setB={setB} e={e} />}
          {passo === "onde" && <OndeCampos cad={cad} setCad={setCad} b={b} setB={setB} e={e} completo />}
          {passo === "visual" && <PassoVisual b={b} setB={setB} cad={cad} setCad={setCad} e={e} marca={marca} onFotos={salvarFotos} onFotoPerfil={() => setVersao((v) => v + 1)} />}
          {passo === "jeito" && <PassoJeito b={b} setB={setB} cad={cad} setCad={setCad} e={e} />}
        </div>
        {visual && marca && <PreviaAoLado slug={marca.slug} versao={versao} foco="" noAr={e.no_ar} pendente visual={b.visual} compacta />}
      </div>
      {ultimo && faltasDe(faltas).length > 0 && (
        <div className="faltas-assistente">
          <b className="small">O que ficou em branco</b>
          <ul>{faltasDe(faltas).map((f) => <li key={f.texto}><span className="small">{semPasso(f.texto)}</span>
            <button type="button" className="btn sm" onClick={() => ir(PASSOS.indexOf(f.passo))}>Completar</button></li>)}</ul>
        </div>
      )}
      {ultimo && (e.cfp ?? []).some((a) => a.ajuste) && (
        <div className="note small avisos-secao" role="status">
          <b>Antes de publicar</b>
          <ul>{(e.cfp ?? []).filter((a) => a.ajuste).map((a) => <li key={a.ajuste}>{a.motivos[0]}. {a.ajuste === "crp"
            ? (master ? link("/configuracoes?aba=consultorio", "Preencher o CRM") : PECA_AO_RESPONSAVEL) : link("/divulgacao?aba=bio", "Escolher em Divulgação, Link na bio")}</li>)}</ul>
        </div>
      )}
      {ultimo && e.ia && !material && (
        <div className="note sem-material" role="status">
          <span className="small">Para a IA escrever o site, responda pelo menos uma pergunta: sobre a clínica, os responsáveis técnicos, as empresas e os serviços ou onde atende. Sem nenhuma, dá para montar sem IA.</span>
          <span className="row wrap" style={{ gap: 6 }}>
            {(["sobre", "formacao", "publico", "onde"] as PassoSite[]).map((k) => <button key={k} type="button" className="btn sm" onClick={() => ir(PASSOS.indexOf(k))}>{e.passos[k]}</button>)}
          </span>
        </div>
      )}
      {erro && <p className="note" role="alert" style={{ background: "var(--bad-soft)", borderColor: "transparent", color: "var(--bad)" }}>{erro}</p>}
      <div className="row wrap assistente-acoes">
        {i > 0 ? <button type="button" className="btn" onClick={() => ir(i - 1)}>Voltar</button>
          : onVoltar ? <button type="button" className="btn ghost" onClick={async () => {
            if (sujo && !(await confirmar({ titulo: "Sair sem salvar?", texto: "O que você mudou neste passo ainda não foi salvo.", confirmar: "Sair sem salvar", cancelar: "Continuar editando", perigo: true }))) return;
            onVoltar();
          }}>Cancelar</button> : null}
        <div className="grow" />
        {e.rascunho && (!ultimo || atalho) && <button type="button" className={`btn ${atalho ? "primary" : "ghost"}`} disabled={!!trabalhando} onClick={voltarAoEditor}>
          {trabalhando === "salvando" ? "Salvando" : "Salvar e voltar ao editor"}</button>}
        {!ultimo ? (
          // one button: nothing answered in the step, it skips it; something answered, it goes on (and keeps it)
          <button type="button" className={`btn ${atalho ? "" : respondido[passo] ? "primary" : "ghost"}`} onClick={() => ir(i + 1)}>{respondido[passo] ? "Continuar" : "Pular este passo"}</button>
        ) : (
          <>
            {e.rascunho && !atalho && <button type="button" className="btn ghost" disabled={!!trabalhando} onClick={voltarAoEditor}>Salvar e voltar ao editor</button>}
            <button type="button" className={`btn ${!e.ia && !atalho ? "primary" : ""}`} disabled={!!trabalhando} onClick={() => pedirMontar(false)}>
              {trabalhando === "modelo" ? "Montando" : e.ia ? "Montar sem IA" : e.rascunho ? "Montar de novo" : "Montar meu site"}</button>
            {e.ia && <button type="button" className={`btn ${atalho ? "" : "brand"}`} disabled={restam <= 0 || !material || !!trabalhando} onClick={() => pedirMontar(true)}><Sparkles size={16} />{e.rascunho ? "Montar de novo com IA" : "Montar meu site com IA"}</button>}
          </>
        )}
      </div>
      {ultimo && (
        <div className="col" style={{ gap: 4 }}>
          <Cota recurso="site" ia={e.ia} />
          <p className="tiny muted" style={{ margin: 0 }}>
            {e.rascunho ? "Montar de novo reescreve os textos das seções (antes, o Navid pergunta quais); a ordem e o que está ligado continuam. " : ""}
            {e.ia ? "A IA lê todas as respostas e segue" : "O site segue"} a publicidade médica do CFM e não promete resultado, não fala de preço nem usa depoimentos. Nada vai ao ar antes de você publicar.
          </p>
        </div>
      )}
      {perguntar !== null && (() => {
        const podem = enchem(perguntar);
        const semTemas = vazias.some((s) => s.tipo === "temas" && !podem.includes(s));
        return (
          <Drawer centro pequeno title="Montar o site de novo?" onClose={() => setPerguntar(null)} footer={<>
            <button type="button" className="btn ghost" onClick={() => setPerguntar(null)}>Cancelar</button>
            {podem.length > 0 && <button type="button" className="btn" onClick={() => montar(perguntar, true)}>Só as seções vazias</button>}
            <button type="button" className="btn perigo" onClick={() => montar(perguntar, false)}>Reescrever tudo</button>
          </>}>
            <p style={{ margin: 0 }}>
              {perguntar ? "A IA reescreve" : "O site feito com as suas respostas reescreve"} {nomes(comTexto)}{perguntar ? ", e a frase da capa" : ""}.
              O que você escreveu nessas seções sai do rascunho; a ordem e o que está ligado continuam.
            </p>
            {podem.length > 0 && <p className="small muted" style={{ margin: 0 }}>Só as seções vazias: escreve {nomes(podem)} e não mexe no resto.</p>}
            {semTemas && (
              <p className="small muted row wrap" style={{ margin: 0, gap: 8 }}>{nomesDe(e).temas} continua vazia até você responder {e.passos.publico}.
                <button type="button" className="btn sm" onClick={() => { setPerguntar(null); void ir(PASSOS.indexOf("publico")); }}>Responder {e.passos.publico}</button></p>
            )}
            <p className="small muted" style={{ margin: 0 }}>Se mudar de ideia, o editor oferece Desfazer.{perguntar ? " Montar com IA usa 1 pedido de IA." : ""}</p>
          </Drawer>
        );
      })()}
    </section>
  );
}

function PassoSobre({ b, setB, ia }: { b: BaseSite; setB: (v: BaseSite) => void; ia: boolean }) {
  return (
    <>
      <Field label="Como você apresentaria a clínica a uma empresa?" hint="Desde quando atende empresas, a estrutura (consultórios, cabine de audiometria, coleta), a equipe e o que a diferencia.">
        <textarea className="input" rows={7} maxLength={2000} value={b.sobre_voce} onChange={(ev) => setB({ ...b, sobre_voce: ev.target.value })}
          placeholder="Somos uma clínica de medicina do trabalho desde 2010. Fazemos os exames ocupacionais, a audiometria e o PCMSO no mesmo lugar, e o RH acompanha tudo pelo portal." />
      </Field>
      <div className="two">
        <Field label="Há quantos anos a clínica atende empresas?" hint="Só o número, por exemplo 10. Em branco, o site não fala disso.">
          <input className="input" type="number" inputMode="numeric" min={0} max={70} value={b.anos ?? ""}
            onChange={(ev) => setB({ ...b, anos: ev.target.value === "" ? null : Math.max(0, Math.min(70, Number(ev.target.value))) })} />
        </Field>
        <Field label="Tem um site antigo?" hint={ia ? "A IA lê os textos dele. Instagram e LinkedIn não abrem para leitura." : "Fica guardado: quando a IA estiver disponível, ela lê os textos dele."}>
          <input className="input" inputMode="url" maxLength={300} value={b.link} onChange={(ev) => setB({ ...b, link: ev.target.value })} placeholder="seusite.com.br" />
        </Field>
      </div>
    </>
  );
}

/** Who answers technically for the clinic, one line each ("Dra. Ana Lima, médica do trabalho, diretora técnica, CRM
 *  123456/SP"): on the site, under Sobre, as written (app/meusite.linha_formacao keeps an "outra" item's words as they
 *  are). The items keep the formation's shape (ItemFormacao), so nothing on the server changes. */
function ResponsaveisEditor({ itens, set }: { itens: ItemFormacao[]; set: (v: ItemFormacao[]) => void }) {
  // one line always on screen: typing in it makes it an item (same key, so the field keeps the focus)
  const linhas: [ItemFormacao, number][] = itens.length ? itens.map((x, n): [ItemFormacao, number] => [x, n]) : [[{ tipo: "outra", nome: "", instituicao: "", ano: "" }, -1]];
  const exemplos = ["Dra. Ana Lima, médica do trabalho, diretora técnica, CRM 123456/SP", "Davi Torres, engenheiro de segurança do trabalho, CREA 1234567/SP",
    "Bia Ramos, fonoaudióloga, CRFa 2-12345"];
  const mudar = (n: number, nome: string) => (n < 0 ? set([{ tipo: "outra", nome, instituicao: "", ano: "" }]) : set(itens.map((x, k) => (k === n ? { ...x, nome } : x))));
  return (
    <div className="col" style={{ gap: 10 }}>
      <span className="hint" style={{ margin: 0 }}>Um por linha: o nome, a função e o registro no conselho. O médico responsável técnico, com o CRM, já aparece na capa do site.</span>
      {linhas.map(([x, n], k) => (
        <div className="row" key={n < 0 ? itens.length : n} style={{ gap: 6 }}>
          <input className="input grow" maxLength={100} value={x.nome} placeholder={exemplos[k] ?? "Nome, função e registro"} aria-label={`Responsável técnico ${k + 1}`}
            onChange={(ev) => mudar(n, ev.target.value)} />
          {n < 0 ? <span className="icon-btn" aria-hidden /> : (
            <button type="button" className="icon-btn" aria-label={`Tirar o responsável técnico ${k + 1}`} onClick={() => set(itens.filter((_, j) => j !== n))}><Trash2 size={15} /></button>
          )}
        </div>
      ))}
      {itens.length > 0 && itens.length < 10 && <div><button type="button" className="btn sm" onClick={() => set([...itens, { tipo: "outra", nome: "", instituicao: "", ano: "" }])}><Plus size={14} />Somar um responsável</button></div>}
    </div>
  );
}

/** The formation, item by item: graduation, specialisations, master's and doctorate, others and courses. A
 *  psychologist's site: the occupational clinic writes its technical directors instead (ResponsaveisEditor). */
export function FormacaoEditor({ itens, set, nomes }: { itens: ItemFormacao[]; set: (v: ItemFormacao[]) => void; nomes: Record<TipoFormacao, string> }) {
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
            {/* what each column is, above the rows (the placeholders go away once something is typed) */}
            {mostrar.length > 0 && (
              <div className={`formacao-linha formacao-cabeca ${g.tipos.length > 1 ? "com-tipo" : ""}`} aria-hidden>
                {g.tipos.length > 1 && <span className="tipo">Tipo</span>}<span className="nome">{g.tipos.length > 1 ? "Área" : "Curso ou área"}</span>
                <span>Instituição</span><span>Ano</span><span />
              </div>
            )}
            {mostrar.map(([x, n], k) => {
              const mudarAqui = (campo: keyof ItemFormacao, v: string) => (n < 0 ? set([...itens, { ...x, [campo]: v }]) : mudar(n, campo, v));
              return (
                <div className="formacao-linha" key={n < 0 ? itens.length : n}>
                  {g.tipos.length > 1 && (
                    <select className="input" value={x.tipo} aria-label={`${g.titulo}: tipo ${k + 1}`} onChange={(ev) => mudarAqui("tipo", ev.target.value)}>
                      {g.tipos.map((t) => <option key={t} value={t}>{nomes[t]}</option>)}
                    </select>
                  )}
                  {/* on a phone the fields wrap: each one says what it is (on a computer, the header above the columns) */}
                  <div className="formacao-campo nome"><span className="formacao-rotulo" aria-hidden>{g.tipos.length > 1 ? "Área" : "Curso ou área"}</span>
                    <input className="input" maxLength={100} value={x.nome} placeholder={g.tipos.length > 1 ? `Área: ${g.exemplo}` : g.exemplo}
                      aria-label={`${g.titulo}: nome ${k + 1}`} onChange={(ev) => mudarAqui("nome", ev.target.value)} /></div>
                  <div className="formacao-campo"><span className="formacao-rotulo" aria-hidden>Instituição</span>
                    <InstituicaoCampo value={x.instituicao} rotuloAria={`${g.titulo}: instituição ${k + 1}`} onChange={(v) => mudarAqui("instituicao", v)} /></div>
                  <div className="formacao-campo"><span className="formacao-rotulo" aria-hidden>Ano</span>
                    <input className="input ano" inputMode="numeric" maxLength={4} value={x.ano} placeholder="Ano" aria-label={`${g.titulo}: ano ${k + 1}`}
                      onChange={(ev) => mudarAqui("ano", ev.target.value.replace(/\D/g, ""))} /></div>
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

/** Navid Medicina do Trabalho: the companies' sectors and the clinic's services (GET /api/site opcoes); a patient's age
 *  range has no meaning here. */
function PassoPublico({ b, setB, e }: { b: BaseSite; setB: (v: BaseSite) => void; e: SiteEstado }) {
  return (
    <>
      <Grupo titulo="Empresas que a clínica atende" dica="Os setores das empresas clientes."><Escolhas opcoes={e.opcoes.publicos} valor={b.publico} set={(publico) => setB({ ...b, publico })} max={8} rotulo="Empresas que a clínica atende" outro="Outro setor" /></Grupo>
      <Grupo titulo="Serviços da clínica" dica="Cada serviço escolhido vira um cartão da seção Serviços."><Escolhas opcoes={e.opcoes.temas} valor={b.temas} set={(temas) => setB({ ...b, temas })} max={12} rotulo="Serviços da clínica" outro="Outro serviço" /></Grupo>
    </>
  );
}

/** Where the clinic is: the address with the CEP search; how much of it the pages show; how to get there and
 *  accessibility. `completo`: also the languages. Navid Medicina do Trabalho: a clinic sees people in person, so the
 *  question of online or in person is gone, and any change here keeps the clinic in person (comPresencial). */
export function OndeCampos({ cad, setCad: mudarCad, b, setB, e, completo }: { cad: CadastroSite; setCad: (c: CadastroSite) => void; b: BaseSite; setB: (v: BaseSite) => void; e: SiteEstado; completo?: boolean }) {
  const toast = useToast();
  const [buscando, setBuscando] = useState(false);
  const setCad = (c: CadastroSite) => mudarCad(c.modalidade === "presencial" || c.modalidade === "ambos" ? c : { ...c, modalidade: "presencial" });
  const presencial = true;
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
      <Grupo titulo="Onde fica a clínica?">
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
          {/* a session's length, health plans and the receipt for a plan's refund are a psychologist's: out of here */}
          <Grupo titulo="A equipe atende em outro idioma?"><Escolhas opcoes={e.opcoes.idiomas} valor={b.idiomas} set={(idiomas) => setB({ ...b, idiomas })} max={6} rotulo="Idiomas" /></Grupo>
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
  "": "Como a página da clínica já é",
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
          <button type="button" role="radio" aria-checked={!proprias} className={`opt ${!proprias ? "on" : ""}`} onClick={() => setV({ cores: "consultorio" })}>As cores da clínica</button>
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
      <Grupo titulo="Capa do site" dica={v.capa === "lado" && !fotoPsi && !cad.capa ? "Envie uma foto sua ou da clínica, abaixo. Enquanto não houver, o site mostra uma foto ilustrativa." : v.capa === "fundo" && !cad.capa ? "Envie uma foto de capa, abaixo. Enquanto não houver, o site mostra uma foto ilustrativa." : undefined}>
        <Cartoes rotulo="Capa do site" valor={v.capa} set={(capa) => setV({ capa })} className="capas"
          opcoes={([["", "Atual"], ...Object.entries(e.opcoes.capas)] as [VisualSite["capa"], string][]).map(([k, l]) => [k, l, <span className="mini-capa" data-capa={k || "atual"} style={{ ["--c" as string]: cor, ["--e" as string]: escura }} aria-hidden><i /><i /></span>])} />
      </Grupo>
      <Grupo titulo="Logo">
        {/* "" (never chosen) shows the consultório's picture, like "logo": one card for both */}
        <Cartoes rotulo="Logo no site" valor={v.logo || "logo"} set={(l) => setV({ logo: l })} className="logos"
          opcoes={([["logo", temLogo && marca?.foto_tipo !== "logo" ? "A foto da clínica" : e.opcoes.logos.logo], ["iniciais", e.opcoes.logos.iniciais], ["nenhum", e.opcoes.logos.nenhum]] as [VisualSite["logo"], string][]).map(([k, l]) => [k, l,
            // no logo sent yet: its card says so, instead of the same initials as the next one
            <span className="mini-logo" aria-hidden>{k === "nenhum" ? <i className="nada" /> : k === "logo" && !temLogo ? <span className="falta-logo"><ImagePlus size={16} />Envie um logo</span>
              : k === "iniciais" || !temLogo ? <i style={{ background: cor, color: textoSobre(cor) }}>{iniciais(marca?.nome_consultorio || "")}</i> : <img src={marca?.foto} alt="" />}</span>])} />
        <div className="row wrap" style={{ gap: 8 }}>
          <button type="button" className="btn sm" onClick={() => logo.escolher("logo")}>{temLogo && marca?.foto_tipo === "logo" ? "Trocar o logo" : "Enviar um logo"}</button>
          {logo.podeAjustar && temLogo && <button type="button" className="btn sm" onClick={() => logo.ajustar(marca?.foto_tipo === "logo" ? "logo" : "foto")}>Ajustar o recorte</button>}
        </div>
        <span className="hint">O logo vale para a clínica toda: o menu, o portal das empresas e a página. Recortado em 512 × 512, com o fundo transparente.</span>
        {logo.elemento}
      </Grupo>
      <Grupo titulo="Fotos">
        <div className="fotos-visual">
          <div className="col" style={{ gap: 8 }}>
            <b className="small">Foto do(a) responsável</b>
            <div className="row" style={{ gap: 12, alignItems: "flex-start" }}>
              {fotoPsi ? <img className="foto-psi-mini" src={fotoPsi} alt="A foto do(a) responsável" /> : <span className="foto-psi-mini vazia" aria-hidden />}
              <div className="col" style={{ gap: 6 }}>
                <button type="button" className="btn sm" onClick={() => psi.escolher()}>{fotoPsi ? "Trocar a foto" : "Enviar a foto"}</button>
                {psi.toque && <button type="button" className="btn sm" onClick={psi.tirarFoto}>Tirar foto</button>}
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
              vazio="Uma foto horizontal da clínica ou de um detalhe dela, em 1920 × 1080."
              onMudar={async (ids) => { setCad({ ...cad, capa: ids[0] ?? "" }); await onFotos({ capa: ids[0] ?? "" }); }} />
          </div>
        </div>
        <div className="col" style={{ gap: 8 }}>
          <b className="small">Fotos do espaço <span className="muted" style={{ fontWeight: 400 }}>(até 4)</span></b>
          <CampoFotos papel="espaco" formato="espaco" max={4} usadas={cad.galeria.map((g) => g.id)} rotulo="Foto do espaço" cores={coresFundo}
            vazio="A recepção, os consultórios, a cabine de audiometria. Sem pessoas identificáveis e sem dados de colaboradores."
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
      <Grupo titulo="Como as empresas falam com a clínica?" dica="Marque um ou os dois. É por aqui que elas pedem uma proposta.">
        <div className="pz-fichas" role="group" aria-label="Contato preferido">
          {(["whatsapp", "email"] as const).map((k) => <button key={k} type="button" className="pz-ficha" aria-pressed={b.contato.includes(k)} onClick={() => canal(k)}>{e.opcoes.contatos[k]}</button>)}
        </div>
        {b.contato.includes("whatsapp") && (
          <div className="col" style={{ gap: 8 }}>
            <Field label="Número do WhatsApp" hint="O WhatsApp da clínica, o mesmo de Configurações, Clínica e responsável.">
              <input className="input" inputMode="tel" maxLength={20} value={cad.telefone} onChange={(ev) => setCad({ ...cad, telefone: ev.target.value })} placeholder="(11) 98765-4321" style={{ maxWidth: 260 }} />
            </Field>
            <label className="row small" style={{ gap: 10, cursor: "pointer" }}>
              <input type="checkbox" className="switch" checked={cad.mostrar_whatsapp} onChange={(ev) => setCad({ ...cad, mostrar_whatsapp: ev.target.checked })} />
              Mostrar o WhatsApp na página e no site, para pedirem uma proposta
            </label>
          </div>
        )}
        {b.contato.includes("email") && (
          <Field label="E-mail para contato" hint={b.email.trim() && !EMAIL.test(b.email.trim()) ? "Confira o e-mail: falta o @ ou o domínio, como em contato@seusite.com.br. Assim ele não vai para o site." : undefined}>
            <input className="input" type="email" inputMode="email" maxLength={120} value={b.email} onChange={(ev) => setB({ ...b, email: ev.target.value })} placeholder="contato@seusite.com.br" style={{ maxWidth: 360 }} />
          </Field>
        )}
      </Grupo>
      <Grupo titulo="Em quanto tempo a clínica costuma responder?" dica="Aparece no site como Respondemos em até tantas horas. Em branco, o site não promete prazo.">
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

const ETAPAS = ["Lendo o que você contou", "Escrevendo o Sobre nós e o Como trabalhamos", "Organizando os serviços e como contratar", "Montando as perguntas das empresas", "Conferindo as regras da publicidade médica"];

function Trabalhando({ link }: { link: boolean }) {
  const etapas = link ? ["Lendo o seu site antigo", ...ETAPAS] : ETAPAS;
  const [i, setI] = useState(0);
  useEffect(() => { const t = window.setInterval(() => setI((x) => Math.min(x + 1, etapas.length - 1)), 7000); return () => window.clearInterval(t); }, [etapas.length]);
  return (
    <section className="card trabalhando-ia" aria-live="polite" aria-busy="true">
      <Cena nome="site-clinica" />
      <h2>Montando o seu site</h2>
      <ol>{etapas.map((x, k) => <li key={x} className={k < i ? "feito" : k === i ? "agora" : ""}>{k < i ? <Check size={14} /> : <i />}{x}</li>)}</ol>
      <p className="tiny muted">Leva cerca de um minuto. Pode ficar nesta tela.</p>
    </section>
  );
}

function resumoSecao(s: SecaoSite, m: Marca | null, e: SiteEstado): string {
  const corta = (t?: string) => (t ? (t.length > 90 ? `${t.slice(0, 88).replace(/\s+\S*$/, "")}...` : t) : "");
  switch (s.tipo) {
    case "capa": return corta(s.frase || m?.frase) || "Nome, frase e o médico responsável técnico, com o CRM";
    case "sobre": case "como": case "contato": return corta(s.texto) || "Sem texto ainda";
    case "temas": return s.itens?.map((i) => i.titulo).join(", ") || "Nenhum serviço ainda";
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
      const lugar = (c.mostrar_endereco ? [c.endereco_publico === "completo" ? c.end_logradouro : "", c.end_bairro, c.cidade] : [c.cidade]).filter(Boolean).join(", ");
      return lugar ? `${c.mostrar_endereco ? "" : "Só a cidade: "}${lugar}` : "Falta o endereço da clínica";
    }
  }
}

/** "Em Perguntas frequentes: “A sessão custa R$ 200...” Fala de preço (art. 20, d)." */
function TextoAviso({ secao, trecho, texto, e }: { secao: TipoSecao | ""; trecho?: string; texto: string; e: SiteEstado }) {
  const frase = texto.charAt(0).toUpperCase() + texto.slice(1);
  return (
    <span className="small">
      {secao && trecho ? <>Em {nomesDe(e)[secao]}: <q>{trecho}</q> </> : null}{frase}{/[.!?]$/.test(frase) ? "" : "."}
    </span>
  );
}

function EditorSite({ e, setE, onMontar, aplicar, anterior, desfazer }: { e: Estado; setE: (n: Estado) => void; onMontar: (p: PassoSite) => void;
  aplicar: (n: Estado, aviso?: string) => void; anterior: Anterior | null; desfazer: (a: Anterior) => Promise<void> }) {
  const { marca } = useApp();
  const master = useAcesso().master;
  const act = useAction();
  const confirmar = useConfirmar();
  const [editando, setEditando] = useState<TipoSecao | null>(null);
  const [versao, setVersao] = useState(0);
  const [foco, setFoco] = useState("");
  const [avisosIa, setAvisosIa] = useState<string[]>(e.avisos_ia ?? []);
  const d = e.rascunho!;
  const atualizar = (r: Estado, tipo?: TipoSecao) => { setE(r); setFoco(tipo ? ancora(tipo) : ""); setVersao((v) => v + 1); };
  // the switch and the order answer at once; the server's answer then confirms (or the list goes back as it was)
  const salvar = async (secoes: SecaoSite[], tipo?: TipoSecao) => {
    setE({ ...e, rascunho: { ...d, secoes } });
    const r = await act(() => api.put<Estado>("/site", { secoes }));
    if (r) atualizar(r, tipo); else setE(e);
  };
  const mover = (i: number, para: number) => {
    const xs = [...d.secoes];
    const j = Math.max(1, Math.min(xs.length - 1, para));
    if (j === i) return;
    const [s] = xs.splice(i, 1);
    xs.splice(j, 0, s);
    void salvar(xs, s.tipo);
  };
  const ligar = (i: number) => void salvar(d.secoes.map((s, k) => (k === i ? { ...s, ligada: !s.ligada } : s)), d.secoes[i].tipo);
  const cfp = e.cfp ?? [], graves = cfp.filter((a) => a.grave);
  const atencao = e.atencao ?? [];
  const textoCfp = (a: AvisoCfp) => <TextoAviso secao={a.secao} trecho={a.trecho} texto={a.motivos.join(" e ")} e={e} />;
  const publicar = async () => {
    // what the CFP does not allow goes on the air only when the psychologist says so, seeing each sentence
    if (graves.length && !(await confirmar({ titulo: "Publicar com avisos do CFP?", perigo: true, confirmar: "Publicar mesmo assim", cancelar: "Corrigir",
      texto: (
        <div className="col" style={{ gap: 10 }}>
          <p style={{ margin: 0 }}>{graves.length === 1 ? "Um ponto do site vai" : `${graves.length} pontos do site vão`} contra as regras do CFP para a divulgação:</p>
          <ul className="avisos-confirmar">{graves.map((a) => <li key={a.secao + a.trecho + a.motivos[0]}>{textoCfp(a)}</li>)}</ul>
          <p className="small muted" style={{ margin: 0 }}>O que vai ao ar é de responsabilidade de quem assina o site.</p>
        </div>
      ) }))) return;
    const r = await act(() => api.post<Estado>("/site/publicar", {}), e.no_ar ? "Mudanças publicadas." : "Site publicado. Já está no ar.");
    if (r) setE(r);
  };
  const tirar = async () => {
    if (!(await confirmar({ titulo: "Tirar o site do ar?", texto: "A página volta ao formato simples, e o rascunho continua aqui para publicar de novo.", confirmar: "Tirar do ar", perigo: true }))) return;
    const r = await act(() => api.post<Estado>("/site/tirar", {}), "O site saiu do ar. A página voltou ao formato simples.");
    if (r) setE(r);
  };
  const ajustarModalidade = async () => {
    const r = await act(() => api.post<Estado>("/site/modalidade", {}));
    if (r) { aplicar(r, "Pronto. Os cartões de Como trabalhamos e as perguntas seguem o jeito como a clínica atende agora."); setVersao((v) => v + 1); }
  };
  const assinar = (titulo_prof: string) => void act(() => api.put("/profile", { titulo_prof }), "Assinatura salva. O site e os posts já usam.");
  const status = e.no_ar ? (e.pendente ? "No ar, com mudanças não publicadas" : "No ar") : "Rascunho, ainda não publicado";
  const nomes = nomesDe(e);
  const editar = (t: TipoSecao | "") => t && <button type="button" className="btn sm" onClick={() => setEditando(t)} aria-label={`Editar ${nomes[t]}`}><Pencil size={13} />Editar</button>;
  const faltas = faltasDe(e.faltas);
  // the free times to book a first session are a psychologist's: the section stays in the draft and out of the list
  const visiveis = d.secoes.map((x, i) => [x, i] as const).filter(([x]) => x.tipo !== "horarios");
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
            <button type="button" className="btn ghost" onClick={() => onMontar("sobre")}>{e.ia && <Sparkles size={15} />}Respostas e montar de novo</button>
            {e.no_ar && <button type="button" className="btn ghost" onClick={tirar}>Tirar do ar</button>}
          </div>
          {anterior && (
            <p className="small desfazer-site" role="status">Os textos do site acabaram de mudar.
              <button type="button" className="btn sm ghost" onClick={() => void desfazer(anterior)}><Undo2 size={14} />Desfazer</button></p>
          )}
        </section>
        {cfp.length > 0 && (
          <section className={`card col avisos-site avisos-cfp ${graves.length ? "grave" : ""}`} aria-labelledby="cfp-t">
            <b className="small" id="cfp-t">Regras do CFP para a divulgação</b>
            <ul className="faltas-site">
              {cfp.map((a) => (
                <li key={a.secao + a.trecho + a.motivos[0]} className={a.grave ? "grave" : ""}>
                  {textoCfp(a)}
                  {a.ajuste === "crp" ? (master ? <a className="btn sm" href="/configuracoes?aba=consultorio" onClick={onLink("/configuracoes?aba=consultorio")}>Preencher o CRP</a>
                    : <span className="small muted">{PECA_AO_RESPONSAVEL}</span>)
                    : a.ajuste === "titulo" ? (
                      <select className="input sm" aria-label="Como você assina" defaultValue="" onChange={(ev) => ev.target.value && assinar(ev.target.value)}>
                        <option value="">Assinar como</option><option value="Psicóloga">Psicóloga</option><option value="Psicólogo">Psicólogo</option>
                      </select>
                    ) : editar(a.secao)}
                </li>
              ))}
            </ul>
            {graves.length > 0 && <span className="tiny muted">O texto continua como você escreveu. Publicar com esses pontos pede uma confirmação.</span>}
          </section>
        )}
        {(avisosIa.length > 0 || atencao.length > 0 || faltas.length > 0) && (
          <section className="card col avisos-site" aria-label="Avisos">
            <div className="row" style={{ justifyContent: "space-between" }}>
              <b className="small">{e.no_ar && !e.pendente ? "Pontos para revisar" : "Revise antes de publicar"}</b>
              {avisosIa.length > 0 && <button type="button" className="icon-btn" aria-label="Fechar os avisos da IA" onClick={() => setAvisosIa([])}><X size={16} /></button>}
            </div>
            {avisosIa.length > 0 && <ul>{avisosIa.map((a) => <li key={a} className="small">{a}</li>)}</ul>}
            {/* what asks for a look: a whole sentence, or one explanation and the passages it is about */}
            {atencao.some((a) => !a.trecho) && (
              <ul className="faltas-site">
                {atencao.filter((a) => !a.trecho).map((a) => <li key={a.secao + a.texto}><TextoAviso secao={a.secao} texto={a.texto} e={e} />{editar(a.secao)}</li>)}
              </ul>
            )}
            {[...new Set(atencao.filter((a) => a.trecho).map((a) => a.texto))].map((t) => (
              <div key={t} className="col" style={{ gap: 6 }}>
                <span className="small">{t}</span>
                <ul className="faltas-site">
                  {atencao.filter((a) => a.trecho && a.texto === t).map((a) => (
                    <li key={a.secao + a.trecho}><span className="small">Em {a.secao && nomes[a.secao]}: <q>{a.trecho}</q></span>{editar(a.secao)}</li>
                  ))}
                </ul>
              </div>
            ))}
            {atencao.some((a) => a.ajustar) && (
              <div className="row wrap" style={{ gap: 8 }}>
                <button type="button" className="btn sm" onClick={ajustarModalidade}>Atualizar os cartões e as perguntas</button>
                <span className="tiny muted">Troca só os cartões e as perguntas sobre online e presencial. O resto do texto fica.</span>
              </div>
            )}
            {faltas.length > 0 && (
              <ul className="faltas-site">
                {faltas.map((f) => (
                  <li key={f.texto}>
                    <span className="small">{semPasso(f.texto)}</span>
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
            <span className="small muted">Ligue, desligue e mude a ordem. A capa abre o site e sempre mostra o nome da clínica e o médico responsável técnico, com o CRM.</span>
          </div>
          <ol className="secoes-site">
            {visiveis.map(([s, i], v) => (
              <li key={s.tipo} className={s.ligada ? "" : "desligada"}>
                {/* moving goes past the hidden section: to the place of the visible one before or after */}
                {i === 0 ? <span className="secao-fixa" title="A capa fica sempre no começo">1</span> : (
                  <MenuAcoes rotulo={`Mover ${nomes[s.tipo]}`} icone={<ArrowUpDown size={16} />} className="secao-ordem" itens={[
                    { rotulo: "Subir", fazer: () => mover(i, visiveis[v - 1][1]), desligado: v <= 1 },
                    { rotulo: "Descer", fazer: () => mover(i, visiveis[v + 1][1]), desligado: v === visiveis.length - 1 },
                    { rotulo: "Para logo depois da capa", fazer: () => mover(i, 1), desligado: v <= 1 },
                    { rotulo: "Para o fim", fazer: () => mover(i, d.secoes.length - 1), desligado: v === visiveis.length - 1 },
                  ]} />
                )}
                <button type="button" className="secao-nome" onClick={() => setEditando(s.tipo)}>
                  <b>{s.tipo === "capa" ? "Capa" : tituloSecao(s) || nomes[s.tipo]}</b>
                  <span className="small muted">{resumoSecao(s, marca, e)}</span>
                </button>
                {i > 0 && <input type="checkbox" className="switch" checked={s.ligada} onChange={() => ligar(i)} aria-label={`Mostrar ${nomes[s.tipo]} no site`} />}
                <button type="button" className="btn sm" onClick={() => setEditando(s.tipo)} aria-label={`Editar ${nomes[s.tipo]}`}><Pencil size={14} /><span className="hide-sm">Editar</span></button>
              </li>
            ))}
          </ol>
        </section>
        {d.pautas.length > 0 && (
          <section className="card col" style={{ gap: 10 }} aria-labelledby="pautas-t">
            <div className="col" style={{ gap: 2 }}>
              <h2 className="h3" id="pautas-t">Ideias de artigos</h2>
              <span className="small muted">A partir dos seus serviços. Artigos levam o site ao Google e ajudam as empresas a conhecer a clínica.</span>
            </div>
            <ul className="pautas">
              {d.pautas.map((p) => (
                <li key={p.titulo}>
                  <div className="col grow" style={{ gap: 2, minWidth: 0 }}><b>{p.titulo}</b>{p.angulo && <span className="small muted">{p.angulo}</span>}</div>
                  <button type="button" className="btn sm" onClick={() => (e.ia ? navigate(`/site?aba=artigos&ideia=${encodeURIComponent(p.titulo)}&pontos=${encodeURIComponent(p.angulo)}`)
                    : void escreverIdeia(act, p.titulo, p.angulo))}>Escrever</button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
      <PreviaAoLado slug={marca?.slug ?? ""} versao={versao} foco={foco} noAr={e.no_ar} pendente={e.pendente} />
      {editando && <EditarSecao key={editando} e={e} tipo={editando} onClose={() => setEditando(null)} onVisual={() => { setEditando(null); onMontar("visual"); }}
        onSalvo={(r, fechar) => { atualizar(r, editando); if (r.avisos_ia?.length) setAvisosIa(r.avisos_ia); if (fechar) setEditando(null); }} />}
    </div>
  );
}

type Acao = { rotulo: string; fazer: () => void; desligado?: boolean; perigo?: boolean };

/** A button that opens a short list of actions ("Mover", "Mais ações"): one target big enough for a finger instead of
 *  several small ones. Esc, a click outside or a choice closes it; the arrows go through the list. */
function MenuAcoes({ rotulo, icone, itens, className = "" }: { rotulo: string; icone: ReactNode; itens: Acao[]; className?: string }) {
  const [aberto, setAberto] = useState(false);
  const caixa = useRef<HTMLDivElement>(null);
  const botao = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!aberto) return;
    const opcoes = () => Array.from(caixa.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ?? []);
    opcoes()[0]?.focus();
    const fora = (ev: PointerEvent) => { if (!caixa.current?.contains(ev.target as Node)) setAberto(false); };
    const tecla = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") { ev.preventDefault(); ev.stopPropagation(); setAberto(false); botao.current?.focus(); return; }
      if (ev.key === "Tab") { setAberto(false); return; }
      if (ev.key !== "ArrowDown" && ev.key !== "ArrowUp") return;
      ev.preventDefault();
      const xs = opcoes(), k = xs.indexOf(document.activeElement as HTMLButtonElement);
      xs[(k + (ev.key === "ArrowDown" ? 1 : xs.length - 1)) % xs.length]?.focus();
    };
    const el = caixa.current;
    document.addEventListener("pointerdown", fora);
    el?.addEventListener("keydown", tecla);
    return () => { document.removeEventListener("pointerdown", fora); el?.removeEventListener("keydown", tecla); };
  }, [aberto]);
  return (
    <div className={`menu-acoes ${className}`} ref={caixa}>
      <button ref={botao} type="button" className="icon-btn" aria-haspopup="menu" aria-expanded={aberto} aria-label={rotulo} title={rotulo} onClick={() => setAberto(!aberto)}>{icone}</button>
      {aberto && (
        <div className="menu-acoes-lista" role="menu" aria-label={rotulo}>
          {itens.map((x) => <button key={x.rotulo} type="button" role="menuitem" disabled={x.desligado} className={x.perigo ? "perigo" : ""}
            onClick={() => { setAberto(false); botao.current?.focus(); x.fazer(); }}>{x.rotulo}</button>)}
        </div>
      )}
    </div>
  );
}

/** An idea for an article, without the AI: a draft with its title, and its angle as the first lines to write from. */
async function escreverIdeia(act: ReturnType<typeof useAction>, titulo: string, angulo: string) {
  const a = await act(() => api.post<Artigo>("/artigos", { titulo, corpo: angulo }), "Rascunho criado com a ideia. Escreva com as suas palavras.");
  if (a) navigate(`/site/artigos/${a.id}`);
}

type PropsPrevia = { slug: string; versao: number; foco: string; noAr: boolean; pendente: boolean; visual?: VisualSite; compacta?: boolean };

/** Narrower than 1100 px, where the preview stops being beside the choices. */
const ESTREITA = "(max-width: 1100px)";
function useEstreita() {
  const [estreita, setEstreita] = useState(() => window.matchMedia(ESTREITA).matches);
  useEffect(() => {
    const m = window.matchMedia(ESTREITA);
    const mudou = () => setEstreita(m.matches);
    m.addEventListener("change", mudou);
    return () => m.removeEventListener("change", mudou);
  }, []);
  return estreita;
}

/** The preview beside the choices; on a narrower screen (a phone), where it would sit thousands of pixels below them,
 *  a button that stays at hand opens it over the page. */
function PreviaAoLado(p: PropsPrevia) {
  const estreita = useEstreita();
  const [aberta, setAberta] = useState(false);
  if (!estreita) return <Previa {...p} />;
  return (
    <>
      <button type="button" className="btn primary ver-previa" onClick={() => setAberta(true)}><Eye size={16} />Ver prévia</button>
      {aberta && <Drawer title={p.compacta || !p.noAr || p.pendente ? "Prévia" : "Prévia do site"} onClose={() => setAberta(false)}><Previa {...p} naJanela /></Drawer>}
    </>
  );
}

/** The draft as the patients will see it, in a phone or on a computer. Only the psychologist sees it (?site=rascunho).
 *  `visual`: the look still on the wizard's screen, sent to the page as it changes. `naJanela`: inside PreviaAoLado's
 *  window, which carries the title. */
function Previa({ slug, versao, foco, noAr, pendente, visual, compacta, naJanela }: PropsPrevia & { naJanela?: boolean }) {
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
    <aside className={`previa-site ${compacta ? "compacta" : ""} ${naJanela ? "na-janela" : ""}`} aria-label="Prévia do site">
      <div className="row wrap" style={{ justifyContent: naJanela ? "center" : "space-between", gap: 8 }}>
        {!naJanela && <b className="small">{compacta ? "Prévia" : noAr && !pendente ? "Prévia do site" : "Prévia do rascunho"}</b>}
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

function EditarSecao({ e, tipo, onClose, onSalvo, onVisual }: { e: Estado; tipo: TipoSecao; onClose: () => void; onSalvo: (r: Estado, fechar: boolean) => void; onVisual: () => void }) {
  const { marca } = useApp();
  const toast = useToast();
  const act = useAction();
  const confirmar = useConfirmar();
  const [s, setS] = useState<SecaoSite>(() => { const x = e.rascunho!.secoes.find((y) => y.tipo === tipo)!; return { ...x, titulo: tituloSecao(x) || x.titulo }; });
  const [formacao, setFormacao] = useState<ItemFormacao[]>(() => formacaoInicial(e, s));
  const [cad, setCad] = useState<CadastroSite>(() => comPresencial(e.cadastro));
  const [b, setB] = useState<BaseSite>(e.respostas);
  const [antes, setAntes] = useState<SecaoSite | null>(null);
  const [pedido, setPedido] = useState("");
  const [refazendo, setRefazendo] = useState(false);
  // what the window had when it opened (or was last saved): anything else is typed and not saved yet
  const agora = JSON.stringify([s, formacao, cad, b.como_chegar, b.acessibilidade]);
  const [salvo, setSalvo] = useState(agora);
  const sujo = agora !== salvo || !!pedido.trim();
  useAvisoAoSair(sujo);  // closing the tab or going to another screen asks too
  const fechar = async () => { if (!sujo || (await confirmar(descartar))) onClose(); };
  const nome = nomesDe(e)[tipo];
  const cfpAqui = (e.cfp ?? []).filter((a) => a.secao === tipo && a.trecho), atencaoAqui = (e.atencao ?? []).filter((a) => a.secao === tipo);
  const restam = useRestam("site");
  const comS = (secoes: SecaoSite[]) => secoes.map((x) => (x.tipo === tipo ? s : x));
  const salvar = async () => {
    const r = await act(async () => {
      if (tipo === "onde") {
        await api.put("/site", { secoes: comS(e.rascunho!.secoes) });
        return api.put<Estado>("/site/respostas", { base: { ...e.respostas, como_chegar: b.como_chegar, acessibilidade: b.acessibilidade }, cadastro: editaveis(cad) });
      }
      return api.put<Estado>("/site", { secoes: comS(e.rascunho!.secoes), ...(tipo === "sobre" ? { base: { ...e.respostas, formacao } } : {}) });
    }, "Seção salva.");
    if (!r) return;
    // another way of seeing people: the words that still say the old one are listed in the editor, with a way to update them
    if (tipo === "onde" && cad.modalidade !== e.cadastro.modalidade && r.atencao?.some((a) => a.ajustar || a.texto.startsWith("Você atende")))
      toast("Seção salva. Alguns textos ainda falam do jeito antigo de atender: veja em Revise antes de publicar.");
    if (tipo === "onde") changed();
    onSalvo(r, true);
  };
  const refazer = async (p: string) => {
    if (!p.trim()) return;
    setRefazendo(true);
    try {
      // the AI starts from the words on the screen: they are saved first
      await api.put("/site", { secoes: comS(e.rascunho!.secoes) });
      const r = await api.post<Estado>("/site/ia/secao", { tipo, pedido: p });
      const nova = r.rascunho!.secoes.find((x) => x.tipo === tipo)!;
      setAntes(s);
      setS(nova);
      setSalvo(JSON.stringify([nova, formacao, cad, b.como_chegar, b.acessibilidade]));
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
    <Drawer title={tipo === "capa" ? "Capa" : nome} onClose={onClose} sujo={sujo}
      sub={tipo === "capa" ? "Abre o site com o nome da clínica e o médico responsável técnico, com o CRM." : DE_ONDE[tipo] ?? "O que aparece nesta seção do site."}
      footer={<><button type="button" className="btn" onClick={fechar}>Fechar</button><button type="button" className="btn primary" onClick={salvar} disabled={refazendo}>Salvar</button></>}>
      <div className="form">
        {tipo === "capa" && (
          <>
            <Field label="Frase embaixo do nome" hint={`Diz o que a clínica faz e para quem. Vazia, usa a frase da clínica${marca?.frase ? `: "${marca.frase}"` : ""}.`}>
              <input className="input" maxLength={140} value={s.frase ?? ""} onChange={(ev) => setS({ ...s, frase: ev.target.value })} placeholder="Saúde ocupacional para indústrias e comércio da região" />
            </Field>
            <div><button type="button" className="btn sm" onClick={async () => { if (!sujo || (await confirmar(descartar))) onVisual(); }}><Palette size={14} />Mudar o visual da capa e do site</button></div>
          </>
        )}
        {tipo !== "capa" && titulo}
        {tipo === "horarios" && <HorariosLivres />}
        {tipo === "sobre" && (
          <>
            {texto("texto", "Texto", 1500, 9)}
            <span className="small" style={{ fontWeight: 600 }}>Responsáveis técnicos</span>
            <span className="tiny muted" style={{ marginTop: -8 }}>Aparecem embaixo do texto, uma linha por pessoa, só com o que você preencher.</span>
            <ResponsaveisEditor itens={formacao} set={setFormacao} />
            {!marca?.foto_psi && <p className="tiny muted" style={{ margin: 0 }}>Uma foto do(a) responsável aparece ao lado do texto. Envie no passo Visual do site, no assistente.</p>}
          </>
        )}
        {tipo === "onde" && <OndeCampos cad={cad} setCad={setCad} b={b} setB={setB} e={e} />}
        {tipo === "espaco" && (
          <div className="col" style={{ gap: 8 }}>
            <span className="small" style={{ fontWeight: 600 }}>Fotos do espaço <span className="muted" style={{ fontWeight: 400 }}>(até 4)</span></span>
            <CampoFotos papel="espaco" formato="espaco" max={4} usadas={cad.galeria.map((g) => g.id)} rotulo="Foto do espaço" cores={[marca?.cor ?? "", marca?.cor_escura ?? ""]}
              vazio="A recepção, os consultórios, a cabine de audiometria. Sem pessoas identificáveis e sem dados de colaboradores. Elas ficam salvas na hora."
              onMudar={async (ids) => {
                try {
                  const r = await api.put<Estado>("/site/respostas", { cadastro: { galeria: ids } });
                  setCad(r.cadastro); setSalvo(JSON.stringify([s, formacao, r.cadastro, b.como_chegar, b.acessibilidade])); onSalvo(r, false);
                }
                catch (x) { toast((x as Error).message, true); }
              }} />
          </div>
        )}
        {tipo === "como" && (
          <>
            {texto("texto", "Texto", 1200, 6)}
            <span className="small" style={{ fontWeight: 600 }}>Como a clínica trabalha</span>
            <ItensEditor itens={s.itens ?? []} set={(itens) => setS({ ...s, itens })} max={4} chaves={["titulo", "texto"]} rotulos={["Item", "Explicação"]} novo="Somar um item" />
          </>
        )}
        {tipo === "temas" && (
          <>
            {texto("intro", "Introdução (opcional)", 300, 2)}
            <ItensEditor itens={s.itens ?? []} set={(itens) => setS({ ...s, itens })} max={8} chaves={["titulo", "texto"]} rotulos={["Serviço", "Em uma ou duas frases (opcional)"]} novo="Somar um serviço" />
          </>
        )}
        {tipo === "primeira" && (
          <ItensEditor itens={s.passos ?? []} set={(passos) => setS({ ...s, passos: passos as { titulo: string; texto: string }[] })} max={4} chaves={["titulo", "texto"]} rotulos={["Passo", "Explicação"]} novo="Somar um passo" />
        )}
        {tipo === "perguntas" && (
          <ItensEditor itens={s.itens ?? []} set={(itens) => setS({ ...s, itens })} max={8} chaves={["pergunta", "resposta"]} rotulos={["Pergunta", "Resposta"]} novo="Somar uma pergunta" />
        )}
        {tipo === "contato" && texto("texto", "Convite", 300, 3)}
        {(cfpAqui.length > 0 || atencaoAqui.length > 0) && (
          <div className="note small avisos-secao" role="status">
            <b>Vale revisar nesta seção</b>
            {cfpAqui.length > 0 && <ul>{cfpAqui.map((a) => { const t = a.motivos.join(" e "); return <li key={a.trecho}><q>{a.trecho}</q> {t.charAt(0).toUpperCase() + t.slice(1)}.</li>; })}</ul>}
            {[...new Set(atencaoAqui.map((a) => a.texto))].map((t) => (
              <div key={t} className="col" style={{ gap: 4 }}>
                <span>{t}</span>
                {atencaoAqui.some((a) => a.texto === t && a.trecho) && <ul>{atencaoAqui.filter((a) => a.texto === t && a.trecho).map((a) => <li key={a.trecho}><q>{a.trecho}</q></li>)}</ul>}
              </div>
            ))}
          </div>
        )}
        {COM_IA.includes(tipo) && e.ia && (
          <div className="refazer-ia col" style={{ gap: 8 }}>
            <b className="small row" style={{ gap: 6 }}><Sparkles size={14} />Pedir à IA para reescrever</b>
            <div className="pz-fichas">{PEDIDOS.map((p) => <button key={p} type="button" className="pz-ficha" disabled={refazendo || restam <= 0} onClick={() => refazer(p)}>{p}</button>)}</div>
            <form className="row" style={{ gap: 8 }} onSubmit={(ev) => { ev.preventDefault(); void refazer(pedido); }}>
              <input className="input" maxLength={300} value={pedido} onChange={(ev) => setPedido(ev.target.value)} placeholder="Ou diga como: fale mais do portal da empresa" aria-label="O que mudar" />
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

/** "Horários livres" right in its section: the same switch as in Divulgação, Link na bio. */
function HorariosLivres() {
  const { marca } = useApp();
  const act = useAction();
  const aceitando = marca?.aceitando === undefined || !!marca.aceitando;
  return (
    <div className="col" style={{ gap: 6 }}>
      <label className="row small" style={{ gap: 10, cursor: aceitando ? "pointer" : undefined }}>
        <input type="checkbox" className="switch" checked={!!marca?.mostrar_horarios && aceitando} disabled={!aceitando}
          onChange={(ev) => void act(() => api.put("/profile", { mostrar_horarios: ev.target.checked }), ev.target.checked ? "Os horários livres aparecem no site." : "Os horários livres saíram do site.")} />
        Mostrar os horários livres no site
      </label>
      {!aceitando && <span className="tiny muted">Você marcou que está sem horários para novos pacientes. Para mudar, veja {link("/divulgacao?aba=bio", "Divulgação, Link na bio")}.</span>}
    </div>
  );
}

/* ================================================================ the articles */
function AbaArtigos({ ideia }: { ideia: string | null }) {
  const { ov } = useApp();
  const loc = useLocation();
  const { data } = useData<ArtigosLista>("/artigos");
  const act = useAction();
  const [escrever, setEscrever] = useState<{ ideia: string; pontos: string } | null>(null);
  const restam = useRestam("artigo");
  const comIa = !!data?.ia && restam > 0;
  // an idea: with the AI, its window opens with it; without it (or with no requests left), a draft starts from it
  const ideiaAqui = (titulo: string, pontos: string) => (comIa ? setEscrever({ ideia: titulo, pontos }) : void escreverIdeia(act, titulo, pontos));
  const pedida = useRef(false);
  useEffect(() => {
    if (!data || !ideia || pedida.current) return;
    pedida.current = true;
    const pontos = loc.params.get("pontos") ?? "";
    navigate("/site?aba=artigos", true);  // coming back to this address does not start another draft
    ideiaAqui(ideia, pontos);
  }, [data]);  // eslint-disable-line react-hooks/exhaustive-deps
  if (!data) return <Loading />;
  const novo = async () => { const a = await act(() => api.post<Artigo>("/artigos", { titulo: "Artigo sem título" })); if (a) navigate(`/site/artigos/${a.id}`); };
  const datas = proximasSst(ov ? parse(ov.agora) : new Date()).slice(0, 3);
  return (
    <div className="artigos-psi">
      <section className="card col" style={{ gap: 14 }} aria-labelledby="artigos-t">
        <div className="row wrap" style={{ justifyContent: "space-between", gap: 10 }}>
          <div className="col" style={{ gap: 2 }}>
            <h2 className="h3" id="artigos-t">Seus artigos</h2>
            {data.ia ? <Cota recurso="artigo" /> : <span className="small muted">Escreva do seu jeito, a partir de uma ideia ou do zero. A IA ainda não está disponível neste servidor.</span>}
          </div>
          <div className="row wrap" style={{ gap: 8 }}>
            <button type="button" className="btn" onClick={novo}><Pencil size={15} />Escrever do zero</button>
            {data.ia && <button type="button" className="btn brand" disabled={restam <= 0} onClick={() => setEscrever({ ideia: "", pontos: "" })}><Sparkles size={15} />Escrever com IA</button>}
          </div>
        </div>
        {data.artigos.length === 0 ? (
          <Vazio cena="site-clinica" titulo="Nenhum artigo ainda" compacto>
            Artigos ajudam as empresas a conhecer a clínica e levam o site ao Google. Comece por uma das ideias para escrever, ou pela sua.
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
          <span className="small muted">Dos seus serviços e das próximas datas de saúde e segurança do trabalho.</span>
        </div>
        <ul className="pautas">
          {data.pautas.map((p) => (
            <li key={p.titulo}>
              <div className="col grow" style={{ gap: 2, minWidth: 0 }}><b>{p.titulo}</b>{p.angulo && <span className="small muted">{p.angulo}</span>}</div>
              <button type="button" className="btn sm" onClick={() => ideiaAqui(p.titulo, p.angulo)}>Escrever</button>
            </li>
          ))}
          {datas.map((c) => (
            <li key={c.id}>
              <div className="col grow" style={{ gap: 2, minWidth: 0 }}><b>{c.nome}</b><span className="small muted">{c.sobre}</span></div>
              <button type="button" className="btn sm" onClick={() => ideiaAqui(c.nome, c.sobre)}>Escrever</button>
            </li>
          ))}
        </ul>
        {data.pautas.length === 0 && data.ia && <p className="tiny muted" style={{ margin: 0 }}>Monte o site com IA, em {link("/site", "Site")}, para receber ideias a partir dos serviços da clínica.</p>}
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
  const confirmar = useConfirmar();
  const sujo = f.ideia !== inicial.ideia || f.pontos !== inicial.pontos || !!f.publico.trim();
  const cancelar = async () => { if (!sujo || (await confirmar(descartar))) onClose(); };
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
    <Drawer title="Escrever com IA" sub="A IA escreve um rascunho no tom da clínica. Você revisa tudo antes de publicar." onClose={onClose} sujo={sujo && !escrevendo}
      footer={<><button type="button" className="btn" onClick={cancelar}>Cancelar</button><button type="submit" form="escrever-ia" className="btn brand" disabled={escrevendo || !f.ideia.trim()}><Sparkles size={15} />{escrevendo ? "Escrevendo" : "Escrever o rascunho"}</button></>}>
      <form id="escrever-ia" className="form" onSubmit={enviar}>
        <Field label="Sobre o que é o artigo?"><input className="input" required maxLength={300} value={f.ideia} onChange={(ev) => setF({ ...f, ideia: ev.target.value })} placeholder="Quando o exame periódico vence" autoFocus /></Field>
        <Field label="O que você quer que ele diga? (opcional)" hint="Pontos, exemplos do dia a dia, o que a clínica costuma explicar ao RH. Números e normas, só se você der a fonte.">
          <textarea className="input" rows={5} maxLength={1200} value={f.pontos} onChange={(ev) => setF({ ...f, pontos: ev.target.value })} />
        </Field>
        <Field label="Para quem? (opcional)"><input className="input" maxLength={120} value={f.publico} onChange={(ev) => setF({ ...f, publico: ev.target.value })} placeholder="RH de indústrias" /></Field>
        <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}>
          <span>Tamanho</span>
          <div className="toggle-row" role="radiogroup" aria-label="Tamanho">
            {TAMANHOS.map(([k, l, d]) => <button key={k} type="button" role="radio" aria-checked={f.tamanho === k} title={d} className={`opt ${f.tamanho === k ? "on" : ""}`} onClick={() => setF({ ...f, tamanho: k })}>{l}</button>)}
          </div>
        </fieldset>
        {escrevendo && <p className="small muted" aria-live="polite" style={{ margin: 0 }}>Escrevendo o rascunho. Leva uns trinta segundos.</p>}
        {erro && <p className="note" role="alert" style={{ background: "var(--bad-soft)", borderColor: "transparent", color: "var(--bad)" }}>{erro}</p>}
        <Cota recurso="artigo" />
        <p className="tiny muted" style={{ margin: 0 }}>Este rascunho usa 1 pedido de IA para artigos. A IA escreve sem promessa de resultado, sem diagnóstico do leitor e sem números inventados.</p>
      </form>
    </Drawer>
  );
}

/* ---------------------------------------------------------------- one article */
/** What the art cover is drawn from: the title, the first theme, and the site's colours (or the consultório's). */
const dadosDaArte = (a: Artigo, m: Marca) => ({ titulo: a.titulo, tema: a.temas[0] ?? "", nome_consultorio: m.nome_consultorio, cor: a.cores?.cor || m.cor,
  cor_escura: a.cores?.cor_escura || m.cor_escura, foto: m.foto, foto_tipo: m.foto_tipo });

/** What the art on the server was drawn for (capa_de, artigos.chave_da_arte): the title and the colours it is drawn in,
 *  written the way the server keeps a line, so it matches until one of them really changes. */
const chaveArte = (a: Artigo, m: Marca) => {
  const d = dadosDaArte(a, m);
  return [d.titulo, d.cor, d.cor_escura].map((x) => (x || "").replace(/\s*[—–]\s*/g, ", ").replace(/\*\*|__|`|~~/g, "").replace(/\s+/g, " ").trim()).join("|").toUpperCase();
};
const artePronta = (a: Artigo, m: Marca) => !!a.capa && (a.capa_de || "").toUpperCase() === chaveArte(a, m);
/** The text an article saves (the cover and the state go their own ways). */
const textosDe = (x: Artigo) => ({ titulo: x.titulo, resumo: x.resumo, corpo: x.corpo ?? "", temas: x.temas });

/** The virtual keyboard open on a phone: the article's bar gets out of the way of the text. */
function useTecladoAberto() {
  const [aberto, setAberto] = useState(false);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const medir = () => setAberto(window.innerHeight - vv.height > 150);
    vv.addEventListener("resize", medir);
    return () => vv.removeEventListener("resize", medir);
  }, []);
  return aberto;
}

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
  // "Banner" chosen and no image sent yet: only on the screen, so the article on the air keeps its art meanwhile
  const [bannerEscolhido, setBannerEscolhido] = useState(false);
  const corpoRef = useRef<HTMLTextAreaElement>(null);
  const timer = useRef(0);
  const pendente = useRef(false);  // a draft's words waiting for their save
  const ultimo = useRef<Artigo | null>(null);
  const arteFeita = useRef(false);
  ultimo.current = a;
  const restam = useRestam("artigo");
  const confirmar = useConfirmar();
  const teclado = useTecladoAberto();
  useEffect(() => { if (data && !ultimo.current) setA(data); }, [data]);
  // leaving (another screen, or closing the tab) with a draft's last words not saved yet: they go now
  useEffect(() => {
    const ja = () => {
      const x = ultimo.current;
      if (!pendente.current || !x) return;
      pendente.current = false;
      window.clearTimeout(timer.current);
      void fetch(`/api/artigos/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(textosDe(x)), keepalive: true }).catch(() => {});
    };
    window.addEventListener("pagehide", ja);
    return () => { window.removeEventListener("pagehide", ja); ja(); };
  }, [id]);
  // one on the air keeps its changes on the screen until "Salvar no site": leaving asks first
  useAvisoAoSair(mudou && a?.status === "publicado");
  // an article on the air with the art but no picture of it at all (from before "Sem capa" went away): drawn now. One
  // that has its art is drawn again only when it is saved with another title or colours, never just by opening it
  useEffect(() => {
    if (!a || !marca || arteFeita.current || a.status !== "publicado" || a.capa_tipo !== "arte" || a.capa) return;
    arteFeita.current = true;
    void garantirCapa(a).catch(() => { /* tried again on the next save */ });
  });  // eslint-disable-line react-hooks/exhaustive-deps
  if (error) return <div className="card"><Vazio cena="pagina-nao-encontrada" titulo="Artigo não encontrado" acao={<a className="btn" href="/site?aba=artigos" onClick={onLink("/site?aba=artigos")}>Ver os artigos</a>}>{error}</Vazio></div>;
  if (!a || !marca) return <Loading />;
  const publicado = a.status === "publicado";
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
    pendente.current = true;
    timer.current = window.setTimeout(() => {
      const x = ultimo.current;
      pendente.current = false;
      if (x) gravar(textosDe(x)).then(() => setMudou(false), (e: Error) => { pendente.current = true; toast(e.message, true); });
    }, 900);
  };
  /** The art cover is drawn again when the title or the colours it is drawn in changed since it was made (on the server,
   *  the new drawing takes the old one's address). `capa_tipo` goes with it: from the banner back to the art, in one step. */
  async function garantirCapa(x: Artigo) {
    if (x.capa_tipo !== "arte" || artePronta(x, marca!)) return;
    const dados = await capaComoImagem(dadosDaArte(x, marca!));
    const img = await api.post<{ id: string }>("/personalizar/imagens", { papel: "artigo", dados });
    await gravar({ capa: img.id, capa_de: chaveArte(x, marca!), capa_tipo: "arte" });
  }
  const salvarTudo = async () => {
    window.clearTimeout(timer.current);
    pendente.current = false;
    const r = await act(async () => { await gravar(textosDe(a)); if (publicado) await garantirCapa(a); }, publicado ? "Alterações no ar." : "Salvo.");
    if (r !== null) setMudou(false);
  };
  const publicar = async () => {
    window.clearTimeout(timer.current);
    pendente.current = false;
    const r = await act(async () => {
      await gravar(textosDe(a));
      await garantirCapa(a);
      return api.post<Artigo>(`/artigos/${id}/publicar`, {});
    }, "Artigo publicado no seu site.");
    if (r) { setA((x) => x && { ...x, status: r.status, publicado_em: r.publicado_em }); setMudou(false); changed(); }
  };
  const despublicar = async () => {
    if (!(await confirmar({ titulo: "Tirar o artigo do ar?", perigo: true, confirmar: "Tirar do ar", cancelar: "Manter no ar",
      texto: `O link deixa de abrir, inclusive onde já foi compartilhado, até você publicar de novo.${mudou ? " As alterações que ainda não foram para o site ficam só nesta tela até você salvar." : ""}` }))) return;
    const r = await act(() => api.post<Artigo>(`/artigos/${id}/despublicar`, {}), "O artigo saiu do ar. Continua aqui como rascunho.");
    if (r) setA((x) => x && { ...x, status: r.status });
  };
  const apagar = async () => {
    if (!(await confirmar({ titulo: "Apagar o artigo?", texto: `"${a.titulo}" sai da sua lista${publicado ? " e do site" : ""}. Não dá para desfazer.`, confirmar: "Apagar", cancelar: "Manter o artigo", perigo: true }))) return;
    window.clearTimeout(timer.current);
    pendente.current = false;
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
      pendente.current = false;
      await gravar(textosDe(a));  // the AI starts from the words on the screen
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
  // "Banner" goes to the server only with its image; back to the art, an article on the air gets it drawn and swapped
  // in one step: the cover on the site and in the shared links never goes blank in between
  const tipoCapa: CapaTipo = bannerEscolhido ? "banner" : a.capa_tipo;
  const voltarArte = async () => { if (publicado) await garantirCapa({ ...a, capa_tipo: "arte" }); else await gravar({ capa_tipo: "arte" }); };
  const escolherCapa = async (tipo: CapaTipo) => {
    if (tipo === "banner") { setBannerEscolhido(true); return; }
    setBannerEscolhido(false);
    if (a.capa_tipo !== "arte") await act(voltarArte);
  };
  const usarBanner = async (ids: string[]) => {
    if (ids[0]) { if (await act(() => gravar({ capa: ids[0], capa_tipo: "banner", capa_de: "" }), "Banner salvo.")) setBannerEscolhido(false); return; }
    setBannerEscolhido(false);
    await act(voltarArte, "O banner saiu. O artigo volta a usar a arte.");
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
  // the clinic's publicity, read here (the CFP's reading in lib/etica.ts is a psychologist's)
  const avisos = [...new Set([...(a.avisos ?? []), ...verificarCfm(`${a.titulo}\n${a.resumo}\n${a.corpo ?? ""}`)])];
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
              placeholder={"Comece pela dúvida que a empresa tem.\n\n## Um subtítulo\n\nParágrafos curtos, com uma linha em branco entre eles.\n\n- Um item de lista\n- Outro item"} />
            <span className="hint">Uma linha em branco separa os parágrafos. "## " no começo da linha faz um subtítulo, "- " um item de lista, **duas estrelas** deixam em negrito e *uma* em itálico.</span>
          </div>
          <Field label="Temas (separe por vírgula)">
            <input className="input" value={a.temas.join(", ")} onChange={(ev) => mudar({ temas: ev.target.value.split(",").map((x) => x.trimStart()).slice(0, 6) })} placeholder="Exames periódicos, NR-7" />
          </Field>
        </section>
        <aside className="col" style={{ gap: 14, minWidth: 0 }}>
          <section className="card col" style={{ gap: 10 }} aria-labelledby="capa-t">
            <b id="capa-t" className="small">Capa</b>
            <div className="toggle-row" role="radiogroup" aria-label="Capa">
              {([["arte", "Arte com as suas cores"], ["banner", "Banner"]] as const).map(([k, l]) => (
                <button key={k} type="button" role="radio" aria-checked={tipoCapa === k} className={`opt ${tipoCapa === k ? "on" : ""}`} onClick={() => tipoCapa !== k && escolherCapa(k)}>{l}</button>
              ))}
            </div>
            {tipoCapa === "arte" && <CapaPrevia a={a} marca={marca} />}
            {tipoCapa === "banner" && (
              <CampoFotos papel="artigo" formato="banner" max={1} usadas={temBanner ? [a.capa!] : []} rotulo="Banner" cores={[marca.cor, marca.cor_escura]}
                vazio="Escolha uma imagem horizontal, sem pessoas identificáveis. Ela é recortada em 1200 × 630." onMudar={usarBanner} />
            )}
            {bannerEscolhido && publicado && <span className="tiny muted">Até você escolher a imagem, o artigo no ar continua com a arte.</span>}
            <span className="tiny muted">A capa aparece no site e quando alguém compartilha o link no WhatsApp ou no Instagram.</span>
          </section>
          {avisos.length > 0 && (
            <section className="card col avisos-site" aria-label="Avisos para revisar">
              <b className="small">Revise antes de publicar</b>
              <ul>{avisos.map((x) => <li key={x} className="small">{x}</li>)}</ul>
            </section>
          )}
          {semIa ? (antes && <div><button type="button" className="btn sm ghost" onClick={desfazer}><Undo2 size={14} />Voltar ao texto anterior</button></div>) : (
            <section className="card col refazer-ia" style={{ gap: 8 }} aria-labelledby="revisar-t">
              <b id="revisar-t" className="small row" style={{ gap: 6 }}><Sparkles size={14} />Revisar com IA</b>
              <div className="pz-fichas">{["Mais curto", "Linguagem mais simples", "Mais exemplos do dia a dia", "Título mais claro"].map((p) => (
                <button key={p} type="button" className="pz-ficha" disabled={revisando || restam <= 0} onClick={() => revisar(p)}>{p}</button>
              ))}</div>
              <form className="row" style={{ gap: 8 }} onSubmit={(ev) => { ev.preventDefault(); void revisar(pedido); }}>
                <input className="input" maxLength={300} value={pedido} onChange={(ev) => setPedido(ev.target.value)} placeholder="Ou diga como" aria-label="O que mudar no artigo" />
                <button type="submit" className="btn sm" disabled={revisando || restam <= 0 || !pedido.trim()}>Pedir</button>
              </form>
              <span className="tiny muted">{revisando ? "A IA está revisando o artigo..." : publicado ? "O artigo está no ar: a revisão aparece no site assim que fica pronta." : "Conta como um pedido de IA para artigos."}</span>
              <Cota recurso="artigo" />
              {antes && <div><button type="button" className="btn sm ghost" onClick={desfazer}><Undo2 size={14} />Voltar ao texto anterior</button></div>}
            </section>
          )}
          <section className="card col" style={{ gap: 8 }} aria-labelledby="levar-t">
            <b id="levar-t" className="small">Levar o artigo adiante</b>
            <div className="row wrap" style={{ gap: 8 }}>
              <a className="btn sm" href={linkSite} target="_blank" rel="noopener noreferrer"><ExternalLink size={14} />{publicado ? "Ver no site" : "Ver a prévia"}</a>
              {publicado && <button type="button" className="btn sm" onClick={copiar}><Copy size={14} />Copiar o link</button>}
            </div>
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
      <div className={`barra-artigo ${teclado ? "teclado" : ""}`} role="region" aria-label="Ações do artigo">
        <Chip tone={publicado ? "ok" : "outline"} dot>{publicado ? "No ar" : "Rascunho"}</Chip>
        <span className="tiny muted" aria-live="polite">{mudou ? (publicado ? "Alterações não salvas" : "Salvando...") : salvo ? `Salvo às ${salvo}` : ""}</span>
        <div className="grow" />
        <button type="button" className="btn ghost danger fora-do-menu" onClick={apagar} aria-label="Apagar o artigo" title="Apagar o artigo"><Trash2 size={15} /><span className="hide-sm" aria-hidden>Apagar</span></button>
        {publicado && <button type="button" className="btn fora-do-menu" onClick={despublicar}>Tirar do ar</button>}
        {/* on a phone, one row: the less used actions go in a menu */}
        <MenuAcoes rotulo="Mais ações" icone={<Ellipsis size={18} />} className="no-menu" itens={[
          ...(publicado ? [{ rotulo: "Tirar do ar", fazer: () => void despublicar() }] : []),
          { rotulo: "Apagar o artigo", fazer: () => void apagar(), perigo: true },
        ]} />
        {publicado ? <button type="button" className="btn brand" disabled={!mudou} onClick={salvarTudo}>Salvar no site</button>
          : <button type="button" className="btn brand" onClick={publicar}>Publicar</button>}
      </div>
    </>
  );
}
