/** The clinic's own site (app/meusite.py): its page as the sections the clinic wrote and put in order, and its
 *  articles (app/artigos.py). The words are the clinic's; the page, its colours, letters and photos come from Navid
 *  and from Personalizar. Navid Medicina do Trabalho: the site speaks to companies. The cover always carries the
 *  clinic's name and the technical director with the CRM (medical publicity); the call is a proposal (WhatsApp or
 *  e-mail) and the door is the company portal's, never a session to book.
 *  The page lives in the world of sala.css ("Sala de exame", as Navid's own page), painted with the clinic's colours:
 *  its dark colour owns the field panels, its colour is the one lit thing to press. Navid's amber never enters here. */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, ArrowRight, ArrowUpRight, Check, Copy, Mail, MapPin, Menu, QrCode, X } from "lucide-react";
import { MESES_LONGOS, parse } from "../lib/format";
import { onLink, useLocation } from "../lib/router";
import { aplicarMarca, aplicarTemaPaciente, assinaturaProf, iniciais, menor, naCidade, PADRAO, sobre as textoSobre, srcsetDe, variaveis, type Marca } from "../lib/marca";
import { Drawer } from "../components/ui";
import { Icone } from "../components/Desenhos";
import { comCrm, FeitoCom, linkProposta, responsavelTecnico, Retrato, srcsetPerfil } from "../components/Marca";
import { Corpo, Paragrafos } from "../components/Corpo";
import { cabecalhoDaPagina, LinksLegais, LoginForm, PRIMEIRO_ACESSO, QUEM_ENTRA, salvarContato, tituloEntrada, useDaPagina, useMarcaPublica, type EtapaEntrada } from "./Auth";
import type { ArtigoPublico, ArtigoResumo, SecaoSite, TipoSecao, User, VisualSite } from "../lib/types";
import "../sala.css";
import "../site.css";

/** Where the clinic's pages live: /c/slug, or the root of its own address. */
const raizDe = (slug: string) => (location.pathname.startsWith("/c/") ? `/c/${slug}` : "");
const quando = (s: string | null) => { if (!s) return ""; const d = parse(s); return `${d.getDate()} de ${MESES_LONGOS[d.getMonth()]} de ${d.getFullYear()}`; };

/** The titles a section takes before the clinic writes its own (app/meusite.py TITULOS), in the clinic's words. */
const TITULOS_OC: Record<string, string> = { "Onde atendo": "Onde fica a clínica", "Quem atende": "Equipe", "Vamos conversar?": "Peça uma proposta" };
const tituloDe = (s: SecaoSite) => (s.titulo && TITULOS_OC[s.titulo]) || s.titulo || "";

/** How a company asks for a proposal: the clinic's WhatsApp, else its e-mail, else nothing to offer. */
function proposta(m: Marca): { href: string; zap: boolean } | null {
  const zap = linkProposta(m);
  if (zap) return { href: zap, zap: true };
  const email = m.site?.contato?.email;
  if (email) return { href: `mailto:${email}?subject=${encodeURIComponent(`Proposta de saúde ocupacional: ${m.nome_consultorio}`)}`, zap: false };
  return null;
}
const BotaoProposta = ({ m, className, rotulo = "Peça uma proposta", seta }: { m: Marca; className: string; rotulo?: string; seta?: boolean }) => {
  const p = proposta(m);
  return p ? <a className={className} href={p.href} target={p.zap ? "_blank" : undefined} rel={p.zap ? "noreferrer" : undefined}>{rotulo}{seta && <ArrowRight size={18} aria-hidden />}</a> : null;
};

/** "Medicina e segurança do trabalho em Campinas": what the clinic is and where. */
const textoClinica = (m: Marca) => { const c = m.endereco?.cidade || m.cidade; return `Medicina e segurança do trabalho${c ? ` ${naCidade(c)}` : ""}`; };
/** An article without a summary: its first words, up to 160 characters (busca.resumo_do_corpo). */
const resumoDoCorpo = (corpo: string) => {
  const t = corpo.replace(/\*\*/g, "").replace(/^(## |- |\d{1,2}\. )/gm, "").replace(/\s+/g, " ").trim();
  return t.length <= 160 ? t : `${t.slice(0, 157).replace(/\s+\S*$/, "").replace(/[ ,;:]+$/, "")}...`;
};

/** "Médico(a) responsável técnico(a): Helena Prado, CRM 123456/SP", the line medical publicity asks of a clinic. */
export const assinatura = (m: Marca): string => responsavelTecnico(m);

/** Under the author's name in an article: the clinic and the CRM. */
const profissao = (m: Marca) => [m.nome_consultorio !== m.nome ? m.nome_consultorio : "", m.crp ? comCrm(m.crp) : ""].filter(Boolean).join(", ");

/* ---------------------------------------------------------------- the clinic's colours, as the room's field and signal */
const HEX = /^#[0-9a-f]{6}$/i;
const canais = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const lum = (h: string) => {
  const [r, g, b] = canais(h).map((v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contraste = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const mistura = (a: string, b: string, t: number) => { const ca = canais(a), cb = canais(b); return `#${ca.map((v, i) => Math.round(v + (cb[i] - v) * t).toString(16).padStart(2, "0")).join("")}`.toUpperCase(); };
/** `cor` moved towards `alvo` by the smallest step that reaches `min` against `fundo`. */
const ate = (cor: string, alvo: string, fundo: string, min: number) => {
  for (let t = 0; t <= 1.0001; t += 0.04) { const c = mistura(cor, alvo, t); if (contraste(c, fundo) >= min) return c; }
  return alvo;
};
const oposto = (texto: string) => (texto === "#FFFFFF" ? "#000000" : "#FFFFFF");

/** The room's tokens (sala.css) for one pair of colours. The dark colour is the field, with the text that reads on it
 *  (4.5:1 at least, the softer text included); the clinic's colour is the signal, lifted away from the field when the
 *  two are too close (3:1) and carrying its own text at 4.5:1. `--marca-tinta` is the clinic's colour as ink on the
 *  ground, in the light room and in the dark one, and `--marca-escura` the dark colour as the base of the room's ink.
 *  A pair not yet checked by the server (the wizard's live preview) comes out readable all the same. */
export function tons(cor?: string, escura?: string): { claro: string; escuro: string } {
  const b = cor && HEX.test(cor) ? cor : PADRAO.cor, g = escura && HEX.test(escura) ? escura : PADRAO.cor_escura;
  const noCampo = textoSobre(g);
  const campo = ate(g, oposto(noCampo), noCampo, 4.5);
  let noCampo2 = noCampo;
  for (let t = 0.36; t > 0.01; t -= 0.04) { const c = mistura(noCampo, campo, t); if (contraste(c, campo) >= 4.6) { noCampo2 = c; break; } }
  let sinal = contraste(b, campo) >= 3 ? b : ate(b, lum(campo) < 0.18 ? "#FFFFFF" : "#000000", campo, 3);
  const noSinal = textoSobre(sinal);
  sinal = ate(sinal, oposto(noSinal), noSinal, 4.5);
  // the clinic's colour where it is a surface with words on it away from the field (the initials, the paper room's button)
  const cheia = ate(b, oposto(textoSobre(b)), textoSobre(b), 4.5);
  // the tinted panels of the light room (the darkest a style paints) and of the dark one (the lightest)
  const tintaClara = ate(ate(b, "#000000", mistura("#FFFFFF", b, 0.2), 4.5), "#000000", "#E9E0CF", 4.5);
  const tintaEscura = ate(ate(b, "#FFFFFF", mistura("#1B2224", b, 0.16), 4.5), "#FFFFFF", "#1B2224", 4.5);
  const base = `--campo:${campo};--campo-2:${mistura(campo, noCampo, 0.12)};--no-campo:${noCampo};--no-campo-2:${noCampo2};`
    + `--sinal:${sinal};--no-sinal:${noSinal};--sinal-2:${mistura(sinal, oposto(noSinal), 0.12)};--marca:${b};--marca-cheia:${cheia};--na-marca:${textoSobre(cheia)};--marca-escura:${ate(campo, "#000000", "#FFFFFF", 10)};`;
  return { claro: `${base}--marca-tinta:${tintaClara};`, escuro: `${base}--marca-tinta:${tintaEscura};` };
}

/** The look chosen in the wizard (app/meusite.py base.visual), on the site's own element: style, letters, the cover's
 *  layout and the colours (the site's own, or the clinic's), as the room's tokens for light and dark. In the clinic's
 *  preview, the wizard sends the choices still on screen (postMessage, same origin only). */
function useVisual(m: Marca): { attrs: Record<string, string | undefined>; estilo: ReactNode; v: VisualSite | undefined } {
  const [v, setV] = useState<VisualSite | undefined>(m.site?.visual);
  useEffect(() => setV(m.site?.visual), [m.site]);
  useEffect(() => {
    if (!m.previa) return;
    const ouvir = (ev: MessageEvent) => { if (ev.origin === location.origin && ev.data?.tipo === "navid-visual") setV(ev.data.visual as VisualSite); };
    window.addEventListener("message", ouvir);
    // the wizard sends what is on its screen once the page can hear it (the page loads its data first)
    if (window.parent !== window) window.parent.postMessage({ tipo: "navid-pronto" }, location.origin);
    return () => window.removeEventListener("message", ouvir);
  }, [m.previa]);
  const proprias = v?.cores === "proprias" && HEX.test(v.cor) && HEX.test(v.cor_escura);
  const [cor, escura] = proprias ? [v!.cor, v!.cor_escura] : [m.cor, m.cor_escura];
  // the app's own variables too, for what the app draws here (the portal's login window, the initials)
  const app = proprias ? variaveis(cor, escura) : { claro: "", escuro: "" };
  const t = tons(cor, escura);
  const quem = ":is(.site, .site-porta)";
  const css = `${quem}{${app.claro}${t.claro}}@media (prefers-color-scheme: dark){:root:not([data-theme="light"]) ${quem}{${app.escuro}${t.escuro}}}`
    + `:root[data-theme="dark"] ${quem}{${app.escuro}${t.escuro}}`;
  return { v, estilo: <style>{css}</style>,
    attrs: { "data-estilo": v?.estilo || undefined, "data-fonte-site": v?.fonte || undefined, "data-capa-site": v?.capa || undefined } };
}

/** The clinic's mark as the site shows it: its logo or photo, the initials, or nothing. */
function MarcaSite({ m, v, size }: { m: Marca; v?: VisualSite; size: number }) {
  if (v?.logo === "nenhum") return null;
  return <Retrato m={v?.logo === "iniciais" ? { ...m, foto: "" } : m} size={size} />;
}

/* ---------------------------------------------------------------- photographs: the clinic's own, else the stock ones */
type Foto = { src: string; srcSet?: string; alt: string; retrato?: boolean; banco?: boolean };
/** A stock photograph of public/fotos (CREDITOS.md), in its two sizes. */
const doBanco = (nome: string, grande: number, pequena: number, alt: string): Foto =>
  ({ src: `/fotos/${nome}-${grande}.webp`, srcSet: `/fotos/${nome}-${pequena}.webp ${pequena}w, /fotos/${nome}-${grande}.webp ${grande}w`, alt, banco: true });
const BANCO = {
  exame: doBanco("exame-pressao", 1400, 700, "No consultório, a médica mede a pressão de uma trabalhadora sentada à mesa"),
  galpao: doBanco("galpao-colete", 1400, 700, "Trabalhador de colete refletivo segura o capacete num galpão"),
  capacete: doBanco("trabalhador-capacete", 1200, 600, "Trabalhador de capacete branco e óculos olha para a câmera"),
};
/** The cover's photograph: none on "Só texto"; beside the words, the responsible's portrait when there is one; else the
 *  clinic's cover; else a stock photograph of the exam room (never a portrait: beside the technical director's name and
 *  CRM, a large face would read as hers). */
function fotoDaCapa(m: Marca, v?: VisualSite): Foto | null {
  if (v?.capa === "texto") return null;
  if (v?.capa === "lado" && m.foto_psi) return { src: m.foto_psi, srcSet: srcsetPerfil(m.foto_psi, 800), alt: `Foto de ${m.nome}`, retrato: true };
  if (m.capa) return { src: m.capa, srcSet: srcsetDe(m.capa), alt: `Foto da ${m.nome_consultorio}` };
  return BANCO.exame;
}
/** Stock photographs fill the middle of the page only while the clinic has sent none of its own. */
const semFotos = (m: Marca) => !m.capa && !m.galeria?.length;

/** A photograph on a panel (the cover's, the closing call's), or in a window of it. A stock one says so on itself:
 *  beside the clinic's name and the real CRM, nobody should take the person in it for someone of the clinic. */
function FotoNoCampo({ foto, sizes, janela, primeira }: { foto: Foto; sizes: string; janela?: boolean; primeira?: boolean }) {
  return (
    <figure className={`st-capa-fig ${janela ? "st-capa-janela sala-foto" : ""}`}>
      <img className="st-capa-foto" src={foto.src} srcSet={foto.srcSet} sizes={sizes} alt={foto.alt} decoding="async" {...(primeira ? { fetchPriority: "high" as const } : { loading: "lazy" as const })} />
      {foto.banco && <figcaption className="st-ilustra">Foto ilustrativa</figcaption>}
    </figure>
  );
}

/* ---------------------------------------------------------------- the window over the site: the portal's login */
function useJanelas(m: Marca | null, slug: string, onDone: () => void) {
  const [aberta, setAberta] = useState(false);
  const [etapa, setEtapa] = useState<EtapaEntrada>("entrar");  // the login's step: the window's title follows it
  const fechar = () => { setAberta(false); setEtapa("entrar"); };
  // the window is the app's own: it stays outside the room (.sala), in the clinic's colours (.site-porta)
  const elemento = !m || !aberta ? null : (
    <div className="site-porta">
      <Drawer title={tituloEntrada(etapa)} sub={etapa === "entrar" ? QUEM_ENTRA : undefined} onClose={fechar}>
        <div className="col" style={{ gap: 12 }}>
          <LoginForm onDone={onDone} slug={slug} onEtapa={setEtapa} />
          {etapa === "entrar" && <p className="small muted" style={{ margin: 0 }}>{PRIMEIRO_ACESSO}</p>}
        </div>
      </Drawer>
    </div>
  );
  return { entrar: () => setAberta(true), elemento };
}

/** The portal's door, or the way back for whoever is already in (a company's HR to its portal, the team to the clinic). */
function BotaoPortal({ m, logado, onEntrar, className, curto }: { m: Marca; logado: User | null; onEntrar: () => void; className: string; curto?: boolean }) {
  if (logado && !m.previa) return <a className={className} href="/" onClick={onLink("/")}>{logado.papel === "empresa" ? "Ir para o portal da empresa" : "Voltar à clínica"}</a>;
  return <button type="button" className={className} onClick={onEntrar}>{curto ? "Portal da empresa" : "Portal da empresa: entrar"}</button>;
}

/* ---------------------------------------------------------------- top and bottom of every page of the site */
const ANCORAS: [TipoSecao, string][] = [["sobre", "Sobre"], ["temas", "Serviços"], ["como", "Como trabalhamos"], ["perguntas", "Perguntas"], ["onde", "Onde fica"]];

/** "Onde fica a clínica" has something to show: an address, or the city of a clinic that sees people in person. */
const temOnde = (m: Marca) => !!m.endereco || (m.modalidade !== "online" && !!m.modalidade && !!m.cidade);

type Porta = { logado: User | null; onEntrar: () => void };

function TopoSite({ m, v, raiz, secoes, naHome, logado, onEntrar }: { m: Marca; v?: VisualSite; raiz: string; secoes: SecaoSite[]; naHome: boolean } & Porta) {
  const [aberto, setAberto] = useState(false);
  const tem = (t: TipoSecao) => secoes.some((s) => s.tipo === t);
  const links: { href: string; label: string; spa?: boolean }[] = ANCORAS.filter(([t]) => tem(t) && (t !== "onde" || temOnde(m)))
    .map(([t, label]) => ({ href: naHome ? `#${t}` : `${raiz}/#${t}`, label }));
  if (m.artigos?.length) links.push({ href: `${raiz}/artigos`, label: "Artigos", spa: true });
  const inicio = raiz || "/";
  return (
    <header className={`st-topo ${m.previa ? "sob-faixa" : ""}`}>
      <div className="sala-largo st-topo-in">
        <a className="st-marca" href={inicio} onClick={onLink(inicio)}><MarcaSite m={m} v={v} size={38} /><b>{m.nome_consultorio}</b></a>
        <nav className="st-nav" aria-label="Seções do site">
          {links.map((l) => <a key={l.href} href={l.href} onClick={l.spa ? onLink(l.href) : undefined}>{l.label}</a>)}
        </nav>
        <div className="st-topo-acoes">
          <BotaoPortal m={m} logado={logado} onEntrar={onEntrar} className="st-entrar" curto />
          <BotaoProposta m={m} className="sala-btn pequeno" />
          <button type="button" className="st-menu-btn" aria-expanded={aberto} aria-controls="st-menu" aria-label={aberto ? "Fechar o menu" : "Abrir o menu"} onClick={() => setAberto(!aberto)}>
            {aberto ? <X size={22} aria-hidden /> : <Menu size={22} aria-hidden />}
          </button>
        </div>
      </div>
      {aberto && (
        <nav className="st-menu sala-largo" id="st-menu" aria-label="Seções do site">
          {links.map((l) => <a key={l.href} href={l.href} onClick={(e) => { setAberto(false); if (l.spa) onLink(l.href)(e); }}>{l.label}</a>)}
          <BotaoPortal m={m} logado={logado} onEntrar={() => { setAberto(false); onEntrar(); }} className="st-menu-porta" />
        </nav>
      )}
    </header>
  );
}

function RodapeSite({ m, v, raiz, logado, onEntrar, banco }: { m: Marca; v?: VisualSite; raiz: string; banco?: boolean } & Porta) {
  const rt = assinatura(m);
  return (
    <footer className="st-pe sala-largo">
      <div>
        <span className="st-pe-marca"><MarcaSite m={m} v={v} size={30} /><b>{m.nome_consultorio}</b></span>
        {rt && <span>{rt}</span>}
        <span>{textoClinica(m)}</span>
      </div>
      <nav aria-label="Mais">
        {!!m.artigos?.length && <a href={`${raiz}/artigos`} onClick={onLink(`${raiz}/artigos`)}>Artigos</a>}
        {m.instagram && <a href={`https://instagram.com/${m.instagram}`} target="_blank" rel="noreferrer">Instagram</a>}
        <BotaoPortal m={m} logado={logado} onEntrar={onEntrar} className="st-pe-botao" />
        {!m.previa && <button type="button" className="st-pe-botao" onClick={() => salvarContato(m)}>Salvar o contato no celular</button>}
      </nav>
      <div>
        <span>© {new Date().getFullYear()} {m.nome_consultorio}</span>
        {banco && <span>Fotos ilustrativas, de banco de imagens.</span>}
        <span className="st-pe-navid">Site feito com <FeitoCom /></span>
        <LinksLegais />
      </div>
    </footer>
  );
}

/* ---------------------------------------------------------------- the site */
export function SitePublico({ m, slug, logado, onDone }: { m: Marca; slug: string; logado: User | null; onDone: () => void }) {
  const secoes = m.site?.secoes ?? [];
  const raiz = raizDe(slug);
  const j = useJanelas(m, slug, onDone);
  const visual = useVisual(m);
  // coming from an article to "Sobre" (/#sobre): the section exists only after the page is drawn
  useEffect(() => { const h = location.hash.slice(1); if (h) window.setTimeout(() => document.getElementById(h)?.scrollIntoView(), 60); }, []);
  // the company's path, as the clinic wrote it ("Como contratar"): the track at the cover's foot and its own panel
  const caminho = secoes.find((s) => s.tipo === "primeira");
  const fotoCapa = fotoDaCapa(m, visual.v);
  const banco = semFotos(m);
  const temBanco = !!fotoCapa?.banco || (banco && secoes.some((s) => s.tipo === "como" || s.tipo === "contato"));
  return (
    <>
      <div className={`sala site ${m.estilo?.pagina === "simples" && !visual.v?.capa ? "simples" : ""}`} {...visual.attrs}>
        {visual.estilo}
        {m.previa && <div className="previa-faixa" role="status"><i aria-hidden />Prévia do rascunho: só você vê esta versão</div>}
        <a className="skip" href="#conteudo">Pular para o conteúdo</a>
        <TopoSite m={m} v={visual.v} raiz={raiz} secoes={secoes} naHome logado={logado} onEntrar={j.entrar} />
        <main id="conteudo" className="st-pagina">
          {secoes.map((s) => <Secao key={s.tipo} s={s} m={m} v={visual.v} raiz={raiz} onEntrar={j.entrar} logado={logado} caminho={caminho} foto={fotoCapa} banco={banco} />)}
        </main>
        <RodapeSite m={m} v={visual.v} raiz={raiz} logado={logado} onEntrar={j.entrar} banco={temBanco} />
      </div>
      {j.elemento}
    </>
  );
}

/** What the company gets because the clinic works on Navid, shown as two fragments of the system itself, never as a
 *  sales line: the conclusion and the authenticity code of an ASO, and the company portal's list of exams about to
 *  expire. Both say "Exemplo": the people and the code are made up, and no result, client or number is. The ASO is
 *  the larger and nearer one, at the foot of the photograph's far side; the list sits further back, at its top, so
 *  the faces and the exam itself (the cuff, the gloved hands) stay in view. */
function Fichas() {
  // the example's dates stay inside the list's thirty days, whenever the page is read
  const daqui = (dias: number) => { const d = new Date(); d.setDate(d.getDate() + dias); return `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}`; };
  return (
    <ul className="st-fichas" aria-label="Exemplos do que a sua empresa recebe">
      <li className="st-ficha aso sala-ficha">
        <p className="st-ficha-topo"><b>ASO · Admissional</b><span className="st-exemplo">Exemplo</span></p>
        <p className="st-aso-conclusao">
          <span className="st-so-leitor">Conclusão: </span>
          <span className="st-caixa marcada" aria-hidden><svg viewBox="0 0 12 12"><path d="M2.4 6.3 5 8.9l4.7-5.6" /></svg></span><b>Apto para a função</b>
          <span className="st-caixa" aria-hidden /><span aria-hidden>Inapto</span>
        </p>
        <p className="st-aso-auth"><QrCode size={20} aria-hidden /><span>Autenticidade</span><span className="st-codigo">7K4Q-2M9X</span></p>
      </li>
      <li className="st-ficha portal sala-ficha">
        <p className="st-ficha-topo"><b>Vencem em 30 dias</b><span className="st-exemplo">Exemplo</span></p>
        <ul className="st-venc">
          <li><span><b>Marcos Tavares</b><span>Soldador</span></span><span className="st-venc-data">vence {daqui(9)}</span></li>
          <li><span><b>Lívia Rocha</b><span>Auxiliar de produção</span></span><span className="st-venc-data">vence {daqui(22)}</span></li>
        </ul>
      </li>
    </ul>
  );
}

/** The cover: one field panel in the clinic's dark colour, with the photograph as chosen in the wizard: filling the
 *  panel's right side and fading into the field (the site's own), in a window beside the words, from edge to edge
 *  with the field laid over it as a sheet, or none. The words: the clinic's name, what it is and where, its phrase,
 *  the proposal and the portal's door, and who answers for it. Beside them, in their own column of the panel's grid
 *  (never over the words), the two records; at the foot, the company's path, one step after the other.
 *  The clinic's mark shows here only when it is a picture the clinic sent: the initials are already in the top bar. */
function Heroi({ s, m, v, logado, onEntrar, caminho, foto }: { s: SecaoSite; m: Marca; v?: VisualSite; caminho?: SecaoSite; foto: Foto | null } & Porta) {
  const rt = assinatura(m);
  const frase = s.frase || m.frase;
  const passos = (caminho?.passos ?? []).filter((p) => p.titulo);
  const capa = v?.capa || "campo";
  const tamanhos = foto?.retrato ? "(max-width: 860px) 100vw, 420px" : capa === "fundo" ? "100vw" : capa === "lado" ? "(max-width: 860px) 100vw, 44vw" : "(max-width: 860px) 100vw, 68vw";
  const logo = !!m.foto && v?.logo !== "iniciais" && v?.logo !== "nenhum";
  return (
    <section className="st-capa sala-largo" id="inicio" aria-labelledby="st-h1">
      <div className={`st-painel sala-campo ${passos.length > 1 ? "com-trilho" : ""} ${foto?.retrato ? "retrato" : ""}`} data-capa={capa}>
        {foto && <FotoNoCampo foto={foto} sizes={tamanhos} janela={capa === "lado"} primeira />}
        <div className="st-fala">
          {logo && <Retrato m={m} size={56} />}
          <h1 id="st-h1" className={m.nome_consultorio.length > 30 ? "longo" : ""}>{m.nome_consultorio}</h1>
          <p className="st-oque">{textoClinica(m)}</p>
          {frase && <p className="st-lead">{frase}</p>}
          <div className="st-acoes">
            <BotaoProposta m={m} className="sala-btn sinal" seta />
            <BotaoPortal m={m} logado={logado} onEntrar={onEntrar} className="sala-btn quieto" />
          </div>
          {rt && <p className="st-assina sala-apoio">{rt}</p>}
        </div>
        <Fichas />
        {passos.length > 1 && (
          <nav className="st-capa-trilho" aria-label={`${tituloDe(caminho!) || "Como contratar"}, em ${passos.length} passos`}>
            <ol>
              {passos.map((p, i) => (
                <li key={p.titulo} className={i === 0 ? "agora" : ""}>
                  <a href="#primeira" aria-current={i === 0 ? "step" : undefined}><i aria-hidden /><span><b aria-hidden>{i + 1}</b>{p.titulo}</span></a>
                </li>
              ))}
            </ol>
          </nav>
        )}
      </div>
    </section>
  );
}

/** True once the element has come into view: what starts a section's one movement. */
function useVisto<T extends Element>() {
  const ref = useRef<T>(null);
  const [visto, setVisto] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || visto) return;
    if (typeof IntersectionObserver !== "function") { setVisto(true); return; }
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { setVisto(true); io.disconnect(); } }, { threshold: 0.35 });
    io.observe(el);
    return () => io.disconnect();
  }, [visto]);
  return [ref, visto] as const;
}

/** "Como contratar": the company's path as the clinic wrote it, one step after the other on a track that fills as the
 *  panel comes into view. Every step stays written out: nothing waits behind a press. */
function Caminho({ s, m }: { s: SecaoSite; m: Marca }) {
  const [ref, visto] = useVisto<HTMLOListElement>();
  const passos = s.passos ?? [];
  if (!passos.length) return null;
  return (
    <section id="primeira" className="st-sec st-caminho sala-campo sala-largo" aria-labelledby="st-t-primeira">
      <div className="st-caminho-topo">
        <h2 id="st-t-primeira">{tituloDe(s)}</h2>
        <BotaoProposta m={m} className="sala-btn sinal" seta />
      </div>
      <ol ref={ref} className={`st-trilho ${visto ? "visto" : ""}`} style={{ "--n": passos.length } as React.CSSProperties}>
        {passos.map((p, i) => (
          <li key={p.titulo} style={{ "--i": i } as React.CSSProperties}>
            <i aria-hidden />
            <h3>{p.titulo}</h3>
            {p.texto && <p>{p.texto}</p>}
          </li>
        ))}
      </ol>
    </section>
  );
}

/** "Onde fica a clínica": the address (whole, or the neighbourhood only), how to get there, accessibility and the map. */
function OndeSite({ m, titulo }: { m: Marca; titulo?: string }) {
  const e = m.endereco, extra = m.site?.onde;
  const cidade = e?.cidade || m.cidade;
  const linha = e ? [e.logradouro, e.bairro ? (e.logradouro ? e.bairro : `Bairro ${e.bairro}`) : ""].filter(Boolean).join(", ") : "";
  const local = [cidade, e?.uf].filter(Boolean).join(", ");
  const mapa = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([e?.logradouro, e?.bairro, cidade, e?.uf].filter(Boolean).join(", "))}`;
  const detalhes = !!extra?.como_chegar || !!extra?.acessibilidade.length;
  return (
    <section id="onde" className={`st-sec st-onde st-agua sala-largo ${detalhes ? "" : "so"}`} aria-labelledby="st-t-onde">
      <div className="st-onde-t">
        <h2 id="st-t-onde">{titulo}</h2>
        <address>
          <b>{linha || (cidade ? `Clínica ${naCidade(cidade)}` : "Clínica")}</b>
          {(linha && local) && <span>{local}{e?.cep ? `, CEP ${e.cep.replace(/^(\d{5})(\d{3})$/, "$1-$2")}` : ""}</span>}
        </address>
        {/* the map only with an address: the city alone would point anywhere in it */}
        {e && <a className="sala-btn" href={mapa} target="_blank" rel="noopener noreferrer"><MapPin size={18} aria-hidden />Abrir no mapa</a>}
      </div>
      {detalhes && (
        <dl className="st-itens">
          {extra?.como_chegar && <div><dt>Como chegar</dt><dd>{extra.como_chegar}</dd></div>}
          {!!extra?.acessibilidade.length && (
            <div><dt>Acessibilidade</dt><dd><ul className="st-selos">{extra.acessibilidade.map((a) => <li key={a} className="sala-selo campo">{a}</li>)}</ul></dd></div>
          )}
        </dl>
      )}
    </section>
  );
}

/** Photographs of the place, each in a window of the room; the first is the large one. */
function Espaco({ m, titulo }: { m: Marca; titulo: string }) {
  const fotos = (m.galeria ?? []).slice(0, 4);
  const [toda, parte] = ["(max-width: 860px) 100vw, 1320px", "(max-width: 860px) 50vw, 660px"];
  return (
    <section id="espaco" className="st-sec st-espaco sala-largo" aria-labelledby="st-t-espaco">
      <h2 id="st-t-espaco">{titulo}</h2>
      <div className={`st-janelas n${fotos.length}`}>
        {fotos.map((f, i) => (
          <figure key={f} className="sala-foto">
            <img src={f} srcSet={srcsetDe(f)} sizes={fotos.length === 1 ? toda : parte} alt={`Foto ${i + 1} do espaço da ${m.nome_consultorio}`} loading="lazy" decoding="async" />
          </figure>
        ))}
      </div>
    </section>
  );
}

/** The team: each person on a line, with the round photo (only with written authorization), the title and a few words. */
function Equipe({ m, titulo }: { m: Marca; titulo: string }) {
  return (
    <section id="equipe" className="st-sec st-duas sala-largo" aria-labelledby="st-t-equipe">
      <h2 id="st-t-equipe">{titulo}</h2>
      <ul className="st-equipe">
        {(m.equipe ?? []).map((p, i) => (
          <li key={i}>
            {p.foto ? <img className="retrato" src={menor(p.foto, 160)} alt="" width={64} height={64} loading="lazy" />
              : <span className="retrato ini" style={{ width: 64, height: 64, fontSize: 22 }} aria-hidden>{iniciais(p.nome) || "?"}</span>}
            <div>
              <h3>{p.nome}</h3>
              {assinaturaProf(p) && <p className="sala-apoio">{assinaturaProf(p)}</p>}
              {p.sobre && <p>{p.sobre}</p>}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

type SecaoProps = { s: SecaoSite; m: Marca; v?: VisualSite; raiz: string; caminho?: SecaoSite; foto: Foto | null; banco: boolean } & Porta;

/** One section of the clinic's page, each kind in its own place of the room: a field panel, a tinted one, a sheet of
 *  paper, or straight on the ground with thin rules. The words and the order are the clinic's. */
function Secao({ s, m, v, raiz, logado, onEntrar, caminho, foto, banco }: SecaoProps) {
  const zap = linkProposta(m);
  const contato = m.site?.contato;
  switch (s.tipo) {
    case "capa":
      return <Heroi s={s} m={m} v={v} logado={logado} onEntrar={onEntrar} caminho={caminho} foto={foto} />;
    case "sobre": {
      const retrato = m.foto_psi && !foto?.retrato ? m.foto_psi : "";  // already beside the words on the cover: not twice
      return (
        <section id="sobre" className="st-sec st-duas st-sobre sala-largo" aria-labelledby="st-t-sobre">
          <div className="st-duas-t">
            <h2 id="st-t-sobre">{tituloDe(s)}</h2>
            {retrato && <figure className="sala-foto st-retrato"><img src={retrato} srcSet={srcsetPerfil(retrato, 800)} sizes="(max-width: 860px) 240px, 300px" alt={`Foto de ${m.nome}`} loading="lazy" /></figure>}
          </div>
          <div className="st-prosa">
            <Paragrafos texto={s.texto} />
            {/* the wizard's step "Responsáveis técnicos" (base.formacao): degrees, people and registries, one per line */}
            {!!s.formacao?.length && (
              <div className="st-rt">
                <h3>Formação e responsabilidade técnica</h3>
                <ul>{s.formacao.map((f) => <li key={f}>{f}</li>)}</ul>
              </div>
            )}
          </div>
        </section>
      );
    }
    case "como": {
      const itens = (s.itens ?? []).filter((i) => i.titulo);
      return (
        <section id="como" className={`st-sec st-como st-agua sala-largo ${banco ? "com-foto" : ""}`} aria-labelledby="st-t-como">
          <div className="st-como-t">
            <h2 id="st-t-como">{tituloDe(s)}</h2>
            <div className="st-como-texto sala-apoio"><Paragrafos texto={s.texto} /></div>
            {!!itens.length && <dl className="st-itens">{itens.map((i) => <div key={i.titulo}><dt>{i.titulo}</dt>{i.texto && <dd>{i.texto}</dd>}</div>)}</dl>}
          </div>
          {banco && (
            <figure className="st-como-foto">
              <img src={BANCO.galpao.src} srcSet={BANCO.galpao.srcSet} sizes="(max-width: 860px) 100vw, 40vw" alt={BANCO.galpao.alt} loading="lazy" decoding="async" />
              <figcaption className="st-ilustra">Foto ilustrativa</figcaption>
            </figure>
          )}
        </section>
      );
    }
    case "temas": {
      const itens = (s.itens ?? []).filter((i) => i.titulo);
      if (!itens.length) return null;
      const comTexto = itens.some((i) => i.texto);
      return (
        <section id="temas" className="st-sec st-servicos sala-largo" aria-labelledby="st-t-temas">
          <div className="st-servicos-topo">
            <h2 id="st-t-temas">{tituloDe(s)}</h2>
            {s.intro && <p className="sala-apoio">{s.intro}</p>}
          </div>
          {comTexto ? <dl className="st-lista">{itens.map((i) => <div key={i.titulo}><dt>{i.titulo}</dt>{i.texto && <dd>{i.texto}</dd>}</div>)}</dl>
            : <ul className="st-lista nomes">{itens.map((i) => <li key={i.titulo}>{i.titulo}</li>)}</ul>}
        </section>
      );
    }
    case "primeira":
      return <Caminho s={s} m={m} />;
    case "horarios":
      return null;  // a session to book has no meaning for a company: the clinic schedules the exams with its HR
    case "equipe":
      return m.equipe?.length && m.mostrar_equipe !== false ? <Equipe m={m} titulo={tituloDe(s)} /> : null;
    case "espaco":
      return m.galeria?.length ? <Espaco m={m} titulo={tituloDe(s)} /> : null;
    case "perguntas": {
      const itens = (s.itens ?? []).filter((i) => i.pergunta);
      if (!itens.length) return null;
      return (
        <section id="perguntas" className="st-sec st-duas st-perguntas st-papel sala-largo" aria-labelledby="st-t-perguntas">
          <h2 id="st-t-perguntas">{tituloDe(s)}</h2>
          <div className="st-faq">{itens.map((i) => <details key={i.pergunta}><summary><span>{i.pergunta}</span><i aria-hidden /></summary><p>{i.resposta}</p></details>)}</div>
        </section>
      );
    }
    case "artigos":
      if (!m.artigos?.length) return null;
      return (
        <section id="artigos" className="st-sec st-artigos sala-largo" aria-labelledby="st-t-artigos">
          <div className="st-titulo-linha">
            <h2 id="st-t-artigos">{tituloDe(s)}</h2>
            <a className="sala-link" href={`${raiz}/artigos`} onClick={onLink(`${raiz}/artigos`)}>Ver todos</a>
          </div>
          <ListaDeArtigos artigos={m.artigos} raiz={raiz} />
        </section>
      );
    case "onde":
      return temOnde(m) ? <OndeSite m={m} titulo={tituloDe(s)} /> : null;
    case "contato": {
      const email = contato?.email ? `mailto:${contato.email}?subject=${encodeURIComponent(`Proposta de saúde ocupacional: ${m.nome_consultorio}`)}` : "";
      return (
        <section id="contato" className="st-sec st-fecha sala-largo" aria-labelledby="st-t-contato">
          <div className={`st-painel fecha sala-campo ${banco ? "" : "sem-foto"}`} data-capa="campo">
            {banco && <FotoNoCampo foto={BANCO.capacete} sizes="(max-width: 860px) 100vw, 68vw" />}
            <div className="st-fala">
              <h2 id="st-t-contato">{tituloDe(s)}</h2>
              {s.texto && <p className="st-lead">{s.texto}</p>}
              <div className="st-acoes">
                {zap && <a className="sala-btn sinal" href={zap} target="_blank" rel="noreferrer"><Icone nome="contato-whatsapp" size={19} />Peça uma proposta pelo WhatsApp</a>}
                {email && <a className={`sala-btn ${zap ? "quieto" : "sinal"}`} href={email}><Mail size={18} aria-hidden />{zap ? "E-mail" : "Peça uma proposta por e-mail"}</a>}
              </div>
              <p className="st-portas sala-apoio">
                {contato?.resposta_horas && !(s.texto ?? "").includes(`${contato.resposta_horas} hora`)
                  && <span>{`Respondemos em até ${contato.resposta_horas} ${contato.resposta_horas === 1 ? "hora" : "horas"}.`}</span>}
                {m.instagram && <a className="sala-link" href={`https://instagram.com/${m.instagram}`} target="_blank" rel="noreferrer">@{m.instagram}</a>}
                <BotaoPortal m={m} logado={logado} onEntrar={onEntrar} className="sala-link st-porta" />
              </p>
            </div>
          </div>
        </section>
      );
    }
  }
}

/* ---------------------------------------------------------------- the articles */
const dadosDoArtigo = (a: ArtigoResumo) => [quando(a.publicado_em), `${a.leitura} min de leitura`].filter(Boolean).join(" · ");

/** The articles as a list set in type: the date, the title and its summary, and the cover in a small window when
 *  the article has one. */
function ListaDeArtigos({ artigos, raiz }: { artigos: ArtigoResumo[]; raiz: string }) {
  return (
    <ul className="st-lista-artigos">
      {artigos.map((a) => {
        const href = `${raiz}/artigos/${a.slug}`;
        return (
          <li key={a.slug}>
            <a href={href} onClick={onLink(href)}>
              <span className="st-artigo-dados">{dadosDoArtigo(a)}</span>
              <span className="st-artigo-corpo">
                <span className="st-artigo-txt">
                  <b>{a.titulo}</b>
                  {a.resumo && <span>{a.resumo}</span>}
                </span>
                {a.capa ? <img className="st-artigo-janela" src={a.capa} alt="" loading="lazy" decoding="async" /> : <ArrowUpRight className="st-artigo-seta" size={26} aria-hidden />}
              </span>
            </a>
          </li>
        );
      })}
    </ul>
  );
}

/** /c/slug/artigos (or /artigos at the clinic's own address) and one article. */
export function PaginaArtigos({ slug, artigo, logado, onDone }: { slug: string; artigo?: string; logado: User | null; onDone: () => void }) {
  const { m, bad } = useMarcaPublica(slug);
  useEffect(() => { if (m) { aplicarMarca(m); aplicarTemaPaciente(m.estilo); } }, [m]);
  const j = useJanelas(m, slug, onDone);
  if (bad) return <div className="auth-wrap"><div className="card col" style={{ gap: 10 }}><b>Clínica não encontrada.</b><span className="muted">{bad}</span></div></div>;
  if (!m) return <div className="auth-wrap"><p className="muted">Um instante.</p></div>;
  return <PaginaArtigosCom m={m} slug={slug} artigo={artigo} logado={logado} j={j} />;
}

function PaginaArtigosCom({ m, slug, artigo, logado, j }: { m: Marca; slug: string; artigo?: string; logado: User | null; j: ReturnType<typeof useJanelas> }) {
  const raiz = raizDe(slug);
  const visual = useVisual(m);
  return (
    <>
      <div className="sala site" {...visual.attrs}>
        {visual.estilo}
        <a className="skip" href="#conteudo">Pular para o conteúdo</a>
        <TopoSite m={m} v={visual.v} raiz={raiz} secoes={m.site?.secoes ?? []} naHome={false} logado={logado} onEntrar={j.entrar} />
        <main id="conteudo" className="st-pagina">
          {artigo ? <UmArtigo key={artigo} m={m} slug={slug} a={artigo} raiz={raiz} /> : <ListaArtigos m={m} slug={slug} raiz={raiz} />}
        </main>
        <RodapeSite m={m} v={visual.v} raiz={raiz} logado={logado} onEntrar={j.entrar} />
      </div>
      {j.elemento}
    </>
  );
}

function ListaArtigos({ m, slug, raiz }: { m: Marca; slug: string; raiz: string }) {
  // the list came with the page as its own array; asked again, inside {artigos}
  const { dados, erro } = useDaPagina<ArtigoResumo[] | { artigos: ArtigoResumo[] }>("lista", slug, `/c/${slug}/artigos`);
  const lista = erro ? [] : dados && (Array.isArray(dados) ? dados : dados.artigos);
  const sobre = `Textos da ${m.nome_consultorio} sobre saúde e segurança do trabalho, para as empresas e quem cuida das pessoas nelas.`;
  useEffect(() => { cabecalhoDaPagina(`Artigos | ${m.nome_consultorio}`, sobre); }, [sobre, m.nome_consultorio]);
  return (
    <section className="st-sec st-artigos primeira sala-largo" aria-labelledby="st-t-lista">
      <div className="st-servicos-topo">
        <h1 id="st-t-lista">Artigos</h1>
        <p className="sala-apoio">{sobre}</p>
      </div>
      {!lista ? <p className="sala-apoio">Um instante.</p> : lista.length === 0 ? <p className="sala-apoio">Ainda não há artigos publicados.</p>
        : <ListaDeArtigos artigos={lista} raiz={raiz} />}
    </section>
  );
}

function UmArtigo({ m, slug, a, raiz }: { m: Marca; slug: string; a: string; raiz: string }) {
  const previa = useLocation().params.get("previa");
  const { dados: d, erro: bad } = useDaPagina<{ artigo: ArtigoPublico; outros: ArtigoResumo[]; previa: boolean }>("artigo", slug,
    `/c/${slug}/artigos/${a}${previa ? "?previa=1" : ""}`, (x) => !previa && x.artigo.slug === a);
  const [copiado, setCopiado] = useState(false);
  // the same title and description the server writes for the article (busca.cabecalho)
  useEffect(() => {
    if (bad) cabecalhoDaPagina(`Artigo não encontrado | ${m.nome_consultorio}`);
    if (!d) return;
    const t = d.artigo.titulo, nome = m.nome_consultorio;
    cabecalhoDaPagina(t.length + nome.length <= 67 ? `${t} | ${nome}` : t, d.artigo.resumo || resumoDoCorpo(d.artigo.corpo));
  }, [d, bad, m.nome_consultorio]);
  const todos = <a className="st-volta" href={`${raiz}/artigos`} onClick={onLink(`${raiz}/artigos`)}><ArrowLeft size={17} aria-hidden />Todos os artigos</a>;
  if (bad) return (
    <section className="st-sec st-artigo primeira">
      <div className="st-artigo-cabeca">
        {todos}
        <h1>Artigo não encontrado</h1>
        <p className="st-artigo-lead">{bad}</p>
      </div>
    </section>
  );
  if (!d) return <section className="st-sec st-artigo primeira"><div className="st-artigo-cabeca"><p className="sala-apoio">Um instante.</p></div></section>;
  const art = d.artigo;
  const url = `${location.origin}${location.pathname}`;
  const sobre = m.site?.secoes.find((s) => s.tipo === "sobre")?.texto?.split("\n")[0];
  const copiar = async () => { try { await navigator.clipboard.writeText(url); setCopiado(true); window.setTimeout(() => setCopiado(false), 2500); } catch { /* no clipboard */ } };
  const retrato = (size: number) => (m.foto_psi ? <img className="retrato" src={menor(m.foto_psi, 160)} alt="" width={size} height={size} /> : <Retrato m={m} size={size} />);
  return (
    <>
      {d.previa && <div className="previa-faixa" role="status"><i aria-hidden />Prévia: este artigo ainda não está publicado</div>}
      <article className="st-sec st-artigo primeira">
        <header className="st-artigo-cabeca">
          {todos}
          <h1>{art.titulo}</h1>
          {art.resumo && <p className="st-artigo-lead">{art.resumo}</p>}
          <div className="st-artigo-autor">
            {retrato(44)}
            <span className="st-artigo-nome"><b>{m.nome}</b><span>{profissao(m)}</span></span>
            <span className="st-artigo-data">{dadosDoArtigo(art)}</span>
          </div>
        </header>
        {art.capa && <figure className="sala-foto st-artigo-capa"><img src={art.capa} alt="" /></figure>}
        <Corpo texto={art.corpo} className="corpo-artigo st-corpo" />
        <footer className="st-artigo-pe">
          {!!art.temas.length && <ul className="st-selos" aria-label="Assuntos">{art.temas.map((t) => <li key={t} className="sala-selo campo">{t}</li>)}</ul>}
          <div className="st-acoes">
            <a className="sala-btn quieto pequeno" href={`https://wa.me/?text=${encodeURIComponent(`${art.titulo} ${url}`)}`} target="_blank" rel="noreferrer"><Icone nome="contato-whatsapp" size={17} />Mandar no WhatsApp</a>
            <button type="button" className="sala-btn quieto pequeno" onClick={copiar}>{copiado ? <Check size={16} aria-hidden /> : <Copy size={16} aria-hidden />}<span aria-live="polite">{copiado ? "Link copiado" : "Copiar o link"}</span></button>
          </div>
          <p className="st-artigo-aviso">Este texto é informativo e não substitui a avaliação do médico do trabalho nem a orientação técnica para a sua empresa.</p>
        </footer>
        <aside className="st-quem st-agua" aria-label="Quem escreve">
          {retrato(64)}
          <div>
            <h2>{m.nome}</h2>
            <p className="sala-apoio">{profissao(m)}</p>
            {sobre && <p className="st-quem-sobre">{sobre.length > 280 ? `${sobre.slice(0, 277).replace(/\s+\S*$/, "")}...` : sobre}</p>}
            <div className="st-acoes">
              <BotaoProposta m={m} className="sala-btn pequeno" />
              <a className="sala-btn quieto pequeno" href={raiz || "/"} onClick={onLink(raiz || "/")}>Conhecer a clínica</a>
            </div>
          </div>
        </aside>
      </article>
      {d.outros.length > 0 && (
        <section className="st-sec st-artigos sala-largo" aria-labelledby="st-t-outros">
          <h2 id="st-t-outros">Outros artigos</h2>
          <ListaDeArtigos artigos={d.outros} raiz={raiz} />
        </section>
      )}
    </>
  );
}
