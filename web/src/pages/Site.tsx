/** The consultório's own site (app/meusite.py): its page as the sections the psychologist wrote and put in order, and
 *  its articles (app/artigos.py). The words are the psychologist's; the page, its colours, letters and photos come from
 *  Navid and from Personalizar. The cover always carries the full name, the title and the CRP. */
import { useEffect, useState, type ReactNode } from "react";
import { Check, Copy, Menu, MessageCircle } from "lucide-react";
import { api } from "../lib/api";
import { DIAS, MESES_LONGOS, dm, first, hm, parse } from "../lib/format";
import { onLink, useLocation } from "../lib/router";
import { aplicarMarca, aplicarTemaPaciente, type Marca } from "../lib/marca";
import { Drawer } from "../components/ui";
import { Capa, FeitoCom, Galeria, QuemAtende, Retrato } from "../components/Marca";
import { Corpo, Paragrafos } from "../components/Corpo";
import { HorariosNaPagina, Interesse, LoginForm, OndeAtendo, salvarContato } from "./Auth";
import type { ArtigoPublico, ArtigoResumo, SecaoSite, TipoSecao, User } from "../lib/types";

/** Where the consultório's pages live: /c/slug, or the root of its own address. */
const raizDe = (slug: string) => (location.pathname.startsWith("/c/") ? `/c/${slug}` : "");
const cheia = (m: Marca) => m.aceitando === false || m.aceitando === 0;
const quando = (s: string | null) => { if (!s) return ""; const d = parse(s); return `${d.getDate()} de ${MESES_LONGOS[d.getMonth()]} de ${d.getFullYear()}`; };

/** "Psicóloga Lívia Prado, CRP 06/123456", as the CFP asks next to the name. */
export function assinatura(m: Marca): string {
  const quem = m.nome_consultorio === m.nome ? (m.titulo_prof || "Psicologia") : m.titulo_prof ? `${m.titulo_prof} ${m.nome}` : m.nome;
  return `${quem}${m.crp ? `, CRP ${m.crp}` : ""}`;
}

/** "Psicóloga, CRP 06/123456", under the name. */
const profissao = (m: Marca) => [m.titulo_prof, m.crp ? `CRP ${m.crp}` : ""].filter(Boolean).join(", ");

function modalidade(m: Marca): string {
  if (!m.endereco) return `Atendimento online${m.cidade ? `, de ${m.cidade}` : ""}`;
  return `Atendimento online e presencial. ${[m.endereco.bairro, m.endereco.cidade].filter(Boolean).join(", ")}`;
}

function linkZap(m: Marca): string {
  if (!m.whatsapp) return "";
  const psi = first(m.nome) || "o consultório";
  return `https://wa.me/${m.whatsapp.length <= 11 ? "55" : ""}${m.whatsapp}?text=${encodeURIComponent(`Oi, ${psi}. Vi o seu site e queria saber sobre o atendimento.`)}`;
}

/* ---------------------------------------------------------------- the windows over the site: book, sent, log in */
type Janela = null | { tipo: "marcar"; horario: string | null } | { tipo: "enviado"; nome: string; horario: string | null } | { tipo: "entrar" };

function useJanelas(m: Marca | null, slug: string, onDone: () => void) {
  const [j, setJ] = useState<Janela>(null);
  const fechar = () => setJ(null);
  const psi = m ? first(m.nome) || "o consultório" : "";
  const elemento = !m || !j ? null : j.tipo === "marcar" ? (
    <Drawer title={cheia(m) ? "Lista de espera" : "Marcar uma conversa"} onClose={fechar}>
      <Interesse m={m} slug={slug} inicial={j.horario} semTitulo onVoltar={fechar} onEnviado={(nome, horario) => setJ({ tipo: "enviado", nome, horario })} />
    </Drawer>
  ) : j.tipo === "enviado" ? (
    <Drawer title={`Pronto, ${first(j.nome)}.`} onClose={fechar}>
      <div className="col" style={{ gap: 14 }}>
        <p style={{ margin: 0 }}>{psi[0].toUpperCase() + psi.slice(1)} recebeu o seu contato e vai responder pelo WhatsApp
          {j.horario ? ` para confirmar ${DIAS[parse(j.horario).getDay()]}, ${dm(j.horario)} às ${hm(j.horario)}` : ""}.</p>
        <div><button type="button" className="btn" onClick={fechar}>Fechar</button></div>
      </div>
    </Drawer>
  ) : (
    <Drawer title="Entrar no consultório" onClose={fechar}>
      <div className="col" style={{ gap: 12 }}>
        <LoginForm onDone={onDone} slug={slug} />
        <p className="small muted" style={{ margin: 0 }}>Primeira vez? A conta é criada pelo link de convite que {psi} envia no WhatsApp.</p>
      </div>
    </Drawer>
  );
  return { marcar: (horario: string | null = null) => setJ({ tipo: "marcar", horario }), entrar: () => setJ({ tipo: "entrar" }), elemento };
}

/* ---------------------------------------------------------------- top and bottom of every page of the site */
const ANCORAS: [TipoSecao, string][] = [["sobre", "Sobre"], ["como", "Como trabalho"], ["temas", "Temas"], ["perguntas", "Perguntas"], ["onde", "Onde atendo"]];

function TopoSite({ m, raiz, secoes, naHome, onMarcar }: { m: Marca; raiz: string; secoes: SecaoSite[]; naHome: boolean; onMarcar: () => void }) {
  const [aberto, setAberto] = useState(false);
  const tem = (t: TipoSecao) => secoes.some((s) => s.tipo === t);
  const links: { href: string; label: string; spa?: boolean }[] = ANCORAS.filter(([t]) => tem(t) && (t !== "onde" || m.endereco))
    .map(([t, label]) => ({ href: naHome ? `#${t}` : `${raiz}/#${t}`, label }));
  if (m.artigos?.length) links.push({ href: `${raiz}/artigos`, label: "Artigos", spa: true });
  const inicio = raiz || "/";
  return (
    <header className="site-topo">
      <div className="site-wrap site-topo-in">
        <a className="site-marca" href={inicio} onClick={onLink(inicio)}><Retrato m={m} size={34} /><b>{m.nome_consultorio}</b></a>
        <nav className="site-nav" aria-label="Seções do site">
          {links.map((l) => <a key={l.href} href={l.href} onClick={l.spa ? onLink(l.href) : undefined}>{l.label}</a>)}
        </nav>
        <button type="button" className="btn brand sm" onClick={onMarcar}>{cheia(m) ? "Lista de espera" : "Marcar conversa"}</button>
        {links.length > 0 && (
          <button type="button" className="icon-btn site-menu-btn" aria-expanded={aberto} aria-label={aberto ? "Fechar o menu" : "Abrir o menu"} onClick={() => setAberto(!aberto)}>
            <Menu size={20} />
          </button>
        )}
      </div>
      {aberto && (
        <nav className="site-nav-celular" aria-label="Seções do site">
          {links.map((l) => <a key={l.href} href={l.href} onClick={(e) => { setAberto(false); if (l.spa) onLink(l.href)(e); }}>{l.label}</a>)}
        </nav>
      )}
    </header>
  );
}

function RodapeSite({ m, raiz, logado, onEntrar }: { m: Marca; raiz: string; logado: User | null; onEntrar: () => void }) {
  return (
    <footer className="site-rodape">
      <div className="site-wrap site-rodape-in">
        <div className="col" style={{ gap: 2 }}>
          <b>{m.nome_consultorio}</b>
          <span className="small muted">{assinatura(m)}{m.cidade ? `. ${m.cidade}` : ""}</span>
        </div>
        <nav className="site-rodape-links" aria-label="Mais">
          {!!m.artigos?.length && <a href={`${raiz}/artigos`} onClick={onLink(`${raiz}/artigos`)}>Artigos</a>}
          {m.instagram && <a href={`https://instagram.com/${m.instagram}`} target="_blank" rel="noreferrer">Instagram</a>}
          {logado && !m.previa ? <a href="/" onClick={onLink(logado.papel === "pac" ? "/paciente" : "/")}>Voltar ao consultório</a>
            : <button type="button" className="linkbtn" onClick={onEntrar}>Já sou paciente, entrar</button>}
          {!m.previa && <button type="button" className="linkbtn" onClick={() => salvarContato(m)}>Salvar o contato no celular</button>}
        </nav>
        <p className="tiny muted" style={{ margin: 0 }}>Em emergência, ligue 188 (CVV, 24 horas) ou 192 (SAMU).</p>
        <FeitoCom />
      </div>
    </footer>
  );
}

/* ---------------------------------------------------------------- the site */
export function SitePublico({ m, slug, logado, onDone }: { m: Marca; slug: string; logado: User | null; onDone: () => void }) {
  const secoes = m.site?.secoes ?? [];
  const raiz = raizDe(slug);
  const j = useJanelas(m, slug, onDone);
  // coming from an article to "Sobre" (/#sobre): the section exists only after the page is drawn
  useEffect(() => { const h = location.hash.slice(1); if (h) window.setTimeout(() => document.getElementById(h)?.scrollIntoView(), 60); }, []);
  return (
    <div className={`site ${m.estilo?.pagina === "simples" ? "simples" : ""}`}>
      {m.previa && <div className="previa-faixa" role="status"><i aria-hidden />Prévia do rascunho: só você vê esta versão</div>}
      <a className="skip" href="#conteudo">Pular para o conteúdo</a>
      <TopoSite m={m} raiz={raiz} secoes={secoes} naHome onMarcar={() => j.marcar()} />
      <main id="conteudo">
        {secoes.map((s) => <Secao key={s.tipo} s={s} m={m} slug={slug} raiz={raiz} onMarcar={j.marcar} />)}
      </main>
      <RodapeSite m={m} raiz={raiz} logado={logado} onEntrar={j.entrar} />
      {j.elemento}
    </div>
  );
}

function Bloco({ id, className = "", estreito, children }: { id: string; className?: string; estreito?: boolean; children: ReactNode }) {
  return <section id={id} className={`site-sec ${className}`}><div className={`site-wrap ${estreito ? "estreito" : ""}`}>{children}</div></section>;
}

function Secao({ s, m, slug, raiz, onMarcar }: { s: SecaoSite; m: Marca; slug: string; raiz: string; onMarcar: (h?: string | null) => void }) {
  const psi = first(m.nome) || "o consultório";
  const zap = linkZap(m);
  switch (s.tipo) {
    case "capa":
      return (
        <section className="site-heroi" id="inicio">
          <Capa m={m} className="site-heroi-fundo" />
          <div className="site-wrap site-heroi-in">
            <Retrato m={m} size={112} />
            <h1>{m.nome_consultorio}</h1>
            {(s.frase || m.frase) && <p className="site-frase">{s.frase || m.frase}</p>}
            <p className="site-assina">{assinatura(m)}</p>
            <p className="site-modo">{modalidade(m)}</p>
            <div className="site-acoes">
              <button type="button" className="btn brand lg" onClick={() => onMarcar()}>{cheia(m) ? "Entrar na lista de espera" : "Quero marcar uma conversa"}</button>
              {zap && <a className="btn lg fantasma" href={zap} target="_blank" rel="noreferrer"><MessageCircle size={17} />Conversar no WhatsApp</a>}
            </div>
          </div>
        </section>
      );
    case "sobre":
      return (
        <Bloco id="sobre" className="site-sobre">
          <div className={m.foto_psi ? "site-duas" : ""}>
            {m.foto_psi && <img className="site-foto-psi" src={m.foto_psi} alt={`Foto de ${m.nome}`} />}
            <div className="site-texto">
              <h2>{s.titulo}</h2>
              <Paragrafos texto={s.texto} />
              {!!s.formacao?.length && <ul className="site-formacao" aria-label="Formação">{s.formacao.map((f) => <li key={f}>{f}</li>)}</ul>}
            </div>
          </div>
        </Bloco>
      );
    case "como":
      return (
        <Bloco id="como">
          <h2>{s.titulo}</h2>
          <div className="site-texto"><Paragrafos texto={s.texto} /></div>
          {!!s.itens?.length && <div className="site-cartoes">{s.itens.map((i) => <div key={i.titulo} className="site-cartao"><b>{i.titulo}</b>{i.texto && <p>{i.texto}</p>}</div>)}</div>}
        </Bloco>
      );
    case "temas": {
      const itens = s.itens ?? [];
      if (!itens.length) return null;
      const comTexto = itens.some((i) => i.texto);
      return (
        <Bloco id="temas">
          <h2>{s.titulo}</h2>
          {s.intro && <p className="site-intro">{s.intro}</p>}
          {comTexto ? <div className="site-cartoes">{itens.map((i) => <div key={i.titulo} className="site-cartao"><b>{i.titulo}</b>{i.texto && <p>{i.texto}</p>}</div>)}</div>
            : <div className="site-temas">{itens.map((i) => <span key={i.titulo} className="chip brand">{i.titulo}</span>)}</div>}
        </Bloco>
      );
    }
    case "primeira":
      return (
        <Bloco id="primeira">
          <h2>{s.titulo}</h2>
          <ol className="site-passos">{(s.passos ?? []).map((p) => <li key={p.titulo}><b>{p.titulo}</b>{p.texto && <p>{p.texto}</p>}</li>)}</ol>
          <div className="site-acoes esquerda"><button type="button" className="btn brand" onClick={() => onMarcar()}>{cheia(m) ? "Entrar na lista de espera" : "Marcar a primeira conversa"}</button></div>
        </Bloco>
      );
    case "horarios":
      if (!m.mostrar_horarios || cheia(m)) return null;
      return <Bloco id="horarios"><HorariosNaPagina slug={slug} psi={psi} titulo={s.titulo} onEscolher={(h) => onMarcar(h)} /></Bloco>;
    case "equipe":
      return m.equipe?.length && m.mostrar_equipe !== false ? <Bloco id="equipe"><QuemAtende m={m} titulo={s.titulo} /></Bloco> : null;
    case "espaco":
      return m.galeria?.length ? <Bloco id="espaco"><Galeria m={m} titulo={s.titulo} /></Bloco> : null;
    case "perguntas":
      if (!s.itens?.length) return null;
      return (
        <Bloco id="perguntas">
          <h2>{s.titulo}</h2>
          <div className="site-perguntas">{s.itens.map((i) => <details key={i.pergunta}><summary>{i.pergunta}</summary><p>{i.resposta}</p></details>)}</div>
        </Bloco>
      );
    case "artigos":
      if (!m.artigos?.length) return null;
      return (
        <Bloco id="artigos">
          <div className="site-titulo-linha"><h2>{s.titulo}</h2><a className="linkbtn" href={`${raiz}/artigos`} onClick={onLink(`${raiz}/artigos`)}>Ver todos</a></div>
          <div className="site-artigos">{m.artigos.map((a) => <CartaoArtigo key={a.slug} a={a} raiz={raiz} />)}</div>
        </Bloco>
      );
    case "onde":
      return m.endereco ? <Bloco id="onde"><OndeAtendo m={m} titulo={s.titulo} /></Bloco> : null;
    case "contato":
      return (
        <Bloco id="contato" className="site-contato">
          <h2>{s.titulo}</h2>
          {s.texto && <p className="site-intro">{s.texto}</p>}
          <div className="site-acoes">
            <button type="button" className="btn brand lg" onClick={() => onMarcar()}>{cheia(m) ? "Entrar na lista de espera" : "Quero marcar uma conversa"}</button>
            {zap && <a className="btn lg" href={zap} target="_blank" rel="noreferrer"><MessageCircle size={17} />WhatsApp</a>}
            {m.instagram && <a className="btn lg" href={`https://instagram.com/${m.instagram}`} target="_blank" rel="noreferrer">@{m.instagram}</a>}
          </div>
        </Bloco>
      );
  }
}

/* ---------------------------------------------------------------- the articles */
function CartaoArtigo({ a, raiz }: { a: ArtigoResumo; raiz: string }) {
  const href = `${raiz}/artigos/${a.slug}`;
  return (
    <a className="site-artigo-card" href={href} onClick={onLink(href)}>
      {a.capa ? <img src={a.capa} alt="" loading="lazy" /> : <span className="site-artigo-sem-capa" aria-hidden><b>{a.temas[0] || "Artigo"}</b></span>}
      <span className="site-artigo-txt">
        <b>{a.titulo}</b>
        {a.resumo && <span className="small muted">{a.resumo}</span>}
        <span className="tiny muted">{[quando(a.publicado_em), `${a.leitura} min de leitura`].filter(Boolean).join(". ")}</span>
      </span>
    </a>
  );
}

/** /c/slug/artigos (or /artigos at the consultório's own address) and one article. */
export function PaginaArtigos({ slug, artigo, logado, onDone }: { slug: string; artigo?: string; logado: User | null; onDone: () => void }) {
  const [m, setM] = useState<Marca | null>(null);
  const [bad, setBad] = useState<string | null>(null);
  useEffect(() => { api.get<Marca>(`/c/${slug}`).then(setM, (e: Error) => setBad(e.message)); }, [slug]);
  useEffect(() => { if (m) { aplicarMarca(m); aplicarTemaPaciente(m.estilo); } }, [m]);
  const j = useJanelas(m, slug, onDone);
  if (bad) return <div className="auth-wrap"><div className="card col" style={{ gap: 10 }}><b>Consultório não encontrado.</b><span className="muted">{bad}</span></div></div>;
  if (!m) return <div className="auth-wrap"><p className="muted">Um instante.</p></div>;
  const raiz = raizDe(slug);
  return (
    <div className="site">
      <a className="skip" href="#conteudo">Pular para o conteúdo</a>
      <TopoSite m={m} raiz={raiz} secoes={m.site?.secoes ?? []} naHome={false} onMarcar={() => j.marcar()} />
      <main id="conteudo">
        {artigo ? <UmArtigo key={artigo} m={m} slug={slug} a={artigo} raiz={raiz} onMarcar={() => j.marcar()} /> : <ListaArtigos m={m} slug={slug} raiz={raiz} />}
      </main>
      <RodapeSite m={m} raiz={raiz} logado={logado} onEntrar={j.entrar} />
      {j.elemento}
    </div>
  );
}

function ListaArtigos({ m, slug, raiz }: { m: Marca; slug: string; raiz: string }) {
  const [lista, setLista] = useState<ArtigoResumo[] | null>(null);
  useEffect(() => { api.get<{ artigos: ArtigoResumo[] }>(`/c/${slug}/artigos`).then((d) => setLista(d.artigos), () => setLista([])); }, [slug]);
  useEffect(() => { document.title = `Artigos | ${m.nome_consultorio}`; }, [m.nome_consultorio]);
  return (
    <section className="site-sec site-lista-artigos">
      <div className="site-wrap">
        <h1>Artigos</h1>
        <p className="site-intro">Textos de {m.nome || m.nome_consultorio} sobre saúde mental, terapia e o dia a dia.</p>
        {!lista ? <p className="muted">Um instante.</p> : lista.length === 0 ? <p className="muted">Ainda não há artigos publicados.</p>
          : <div className="site-artigos">{lista.map((a) => <CartaoArtigo key={a.slug} a={a} raiz={raiz} />)}</div>}
      </div>
    </section>
  );
}

function UmArtigo({ m, slug, a, raiz, onMarcar }: { m: Marca; slug: string; a: string; raiz: string; onMarcar: () => void }) {
  const previa = useLocation().params.get("previa");
  const [d, setD] = useState<{ artigo: ArtigoPublico; outros: ArtigoResumo[]; previa: boolean } | null>(null);
  const [bad, setBad] = useState<string | null>(null);
  const [copiado, setCopiado] = useState(false);
  useEffect(() => {
    api.get<{ artigo: ArtigoPublico; outros: ArtigoResumo[]; previa: boolean }>(`/c/${slug}/artigos/${a}${previa ? "?previa=1" : ""}`).then(setD, (e: Error) => setBad(e.message));
  }, [slug, a, previa]);
  useEffect(() => { if (d) document.title = `${d.artigo.titulo} | ${m.nome_consultorio}`; }, [d, m.nome_consultorio]);
  if (bad) return (
    <section className="site-sec"><div className="site-wrap estreito col" style={{ gap: 12 }}>
      <h1>Artigo não encontrado</h1><p className="muted">{bad}</p>
      <div><a className="btn" href={`${raiz}/artigos`} onClick={onLink(`${raiz}/artigos`)}>Ver os artigos</a></div>
    </div></section>
  );
  if (!d) return <section className="site-sec"><div className="site-wrap estreito"><p className="muted">Um instante.</p></div></section>;
  const art = d.artigo;
  const url = `${location.origin}${location.pathname}`;
  const sobre = m.site?.secoes.find((s) => s.tipo === "sobre")?.texto?.split("\n")[0];
  const copiar = async () => { try { await navigator.clipboard.writeText(url); setCopiado(true); window.setTimeout(() => setCopiado(false), 2500); } catch { /* no clipboard */ } };
  return (
    <>
      {d.previa && <div className="previa-faixa" role="status"><i aria-hidden />Prévia: este artigo ainda não está publicado</div>}
      <article className="artigo">
        {art.capa && <img className="artigo-capa" src={art.capa} alt="" />}
        {!!art.temas.length && <p className="artigo-temas">{art.temas.join(", ")}</p>}
        <h1>{art.titulo}</h1>
        {art.resumo && <p className="artigo-lead">{art.resumo}</p>}
        <div className="artigo-autor">
          {m.foto_psi ? <img className="retrato" src={m.foto_psi} alt="" width={44} height={44} /> : <Retrato m={m} size={44} />}
          <span className="col" style={{ gap: 0 }}>
            <b>{m.nome}</b>
            <span className="small muted">{profissao(m)}</span>
          </span>
          <span className="small muted artigo-data">{[quando(art.publicado_em), `${art.leitura} min de leitura`].filter(Boolean).join(". ")}</span>
        </div>
        <Corpo texto={art.corpo} />
        <div className="artigo-compartilhar">
          <a className="btn sm" href={`https://wa.me/?text=${encodeURIComponent(`${art.titulo} ${url}`)}`} target="_blank" rel="noreferrer"><MessageCircle size={15} />Mandar no WhatsApp</a>
          <button type="button" className="btn sm" onClick={copiar}>{copiado ? <Check size={15} /> : <Copy size={15} />}{copiado ? "Link copiado" : "Copiar o link"}</button>
        </div>
        <p className="artigo-aviso">Este texto é informativo e não substitui um atendimento. Em sofrimento intenso, ligue 188 (CVV, gratuito, 24 horas) ou 192 (SAMU).</p>
        <aside className="artigo-quem" aria-label="Quem escreve">
          {m.foto_psi ? <img className="retrato" src={m.foto_psi} alt="" width={64} height={64} /> : <Retrato m={m} size={64} />}
          <div className="col" style={{ gap: 6 }}>
            <b>{m.nome}</b>
            <span className="small muted">{profissao(m)}</span>
            {sobre && <p className="small" style={{ margin: 0 }}>{sobre.length > 280 ? `${sobre.slice(0, 277).replace(/\s+\S*$/, "")}...` : sobre}</p>}
            <div className="row wrap" style={{ gap: 8, marginTop: 4 }}>
              <button type="button" className="btn brand sm" onClick={onMarcar}>{cheia(m) ? "Entrar na lista de espera" : "Marcar uma conversa"}</button>
              <a className="btn sm" href={raiz || "/"} onClick={onLink(raiz || "/")}>Conhecer o consultório</a>
            </div>
          </div>
        </aside>
      </article>
      {d.outros.length > 0 && (
        <section className="site-sec site-outros"><div className="site-wrap">
          <h2>Outros artigos</h2>
          <div className="site-artigos">{d.outros.map((o) => <CartaoArtigo key={o.slug} a={o} raiz={raiz} />)}</div>
        </div></section>
      )}
    </>
  );
}
