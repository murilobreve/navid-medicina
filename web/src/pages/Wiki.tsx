import { Fragment, useEffect, useState, type ReactNode } from "react";
import { ArrowLeft } from "lucide-react";
import { onLink } from "../lib/router";
import { Loading, PageHead, useData } from "../components/ui";
import type { WikiBloco, WikiPagina } from "../lib/types";
import { Vazio } from "../components/ui";

/** "**bold**" inside the wiki's text, and nothing else. */
const rico = (t: string): ReactNode => t.split(/\*\*(.+?)\*\*/g).map((s, i) => (i % 2 ? <b key={i}>{s}</b> : <Fragment key={i}>{s}</Fragment>));

function Bloco({ b }: { b: WikiBloco }) {
  if (b.tipo === "p") return <p>{rico(b.texto)}</p>;
  if (b.tipo === "nota") return <p className="note brand small">{rico(b.texto)}</p>;
  if (b.tipo === "lista") return <ul className="wiki-lista">{b.itens.map((x, i) => <li key={i}>{rico(x)}</li>)}</ul>;
  if (b.tipo === "linha") return (
    <ol className="wiki-linha">{b.itens.map(([ano, t]) => <li key={ano + t}><span className="ano">{ano}</span><span>{rico(t)}</span></li>)}</ol>
  );
  return <div className="wiki-dados">{b.itens.map(([v, l]) => <div key={v}><b>{v}</b><span>{l}</span></div>)}</div>;
}

/** An approach's wiki: what it is, history, concepts, how it looks in session and what research says. */
export default function Wiki({ chave }: { chave: string }) {
  const { data: w, error } = useData<WikiPagina>(`/abordagens/${chave}/wiki`);
  // the index marks the section being read
  const [atual, setAtual] = useState("");
  useEffect(() => {
    if (!w) return;
    const secoes = [...document.querySelectorAll<HTMLElement>(".wiki-texto > section[id]")];
    const visiveis = new Set<string>();
    const obs = new IntersectionObserver((es) => {
      es.forEach((e) => (e.isIntersecting ? visiveis.add(e.target.id) : visiveis.delete(e.target.id)));
      const primeira = secoes.find((x) => visiveis.has(x.id));
      if (primeira) setAtual(primeira.id);
    }, { rootMargin: "-88px 0px -55% 0px" });
    secoes.forEach((x) => obs.observe(x));
    return () => obs.disconnect();
  }, [w]);
  if (error) return <div className="card"><Vazio cena="pagina-nao-encontrada" titulo="Esta abordagem ainda não tem wiki" acao={<a className="btn sm" href="/configuracoes?aba=abordagens" onClick={onLink("/configuracoes?aba=abordagens")}>Voltar às abordagens</a>} /></div>;
  if (!w) return <Loading />;
  return (
    <div className="wiki">
      <a className="small muted wiki-voltar" href="/configuracoes?aba=abordagens" onClick={onLink("/configuracoes?aba=abordagens")}><ArrowLeft size={14} />Abordagens</a>
      <PageHead eyebrow="Wiki das abordagens" title={w.titulo} sub={`Atualizada em ${w.atualizado}`} />
      <p className="wiki-resumo">{w.resumo}</p>
      <div className="wiki-corpo">
        <nav className="wiki-indice card" aria-label="Nesta página">
          <b className="small">Nesta página</b>
          {[...w.secoes.map((s) => [s.id, s.titulo]), ["fontes", "Fontes"]].map(([id, titulo]) => (
            <a key={id} href={`#${id}`} className={`small${atual === id ? " on" : ""}`} aria-current={atual === id ? "location" : undefined}>{titulo}</a>
          ))}
        </nav>
        <article className="wiki-texto">
          {w.secoes.map((s) => (
            <section key={s.id} id={s.id}>
              <h2>{s.titulo}</h2>
              {s.blocos.map((b, i) => <Bloco key={i} b={b} />)}
            </section>
          ))}
          <section id="fontes">
            <h2>Fontes</h2>
            <ol className="wiki-fontes">{w.fontes.map(([t, url]) => <li key={url}><a href={url} target="_blank" rel="noreferrer">{t}</a></li>)}</ol>
            <p className="small muted">{w.aviso}</p>
          </section>
        </article>
      </div>
    </div>
  );
}
