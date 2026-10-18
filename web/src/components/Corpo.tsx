/** An article's body as the page draws it: the few marks app/artigos.py keeps. "## " a subtitle, "- " a list item,
 *  "1. " a numbered one, **two asterisks** around bold words; a blank line between paragraphs. Never HTML. */
import type { ReactNode } from "react";

function negrito(t: string): ReactNode[] {
  return t.split(/(\*\*[^*\n]+\*\*)/g).filter(Boolean).map((p, i) => (p.startsWith("**") && p.endsWith("**") && p.length > 4 ? <strong key={i}>{p.slice(2, -2)}</strong> : p));
}

export function Corpo({ texto, className = "corpo-artigo" }: { texto: string; className?: string }) {
  const blocos: ReactNode[] = [];
  let paragrafo: string[] = [];
  let lista: { ordenada: boolean; itens: string[] } | null = null;
  const fechar = () => {
    if (paragrafo.length) blocos.push(<p key={blocos.length}>{negrito(paragrafo.join(" "))}</p>);
    paragrafo = [];
    if (lista) {
      const itens = lista.itens.map((x, i) => <li key={i}>{negrito(x)}</li>);
      blocos.push(lista.ordenada ? <ol key={blocos.length}>{itens}</ol> : <ul key={blocos.length}>{itens}</ul>);
    }
    lista = null;
  };
  for (const linha of texto.split("\n")) {
    const l = linha.trim();
    const item = l.match(/^(- |(\d{1,2})\. )(.*)$/);
    if (!l) fechar();
    else if (l.startsWith("## ")) { fechar(); blocos.push(<h2 key={blocos.length}>{negrito(l.slice(3))}</h2>); }
    else if (item) {
      const ordenada = !!item[2];
      if (paragrafo.length || (lista && lista.ordenada !== ordenada)) fechar();
      lista = lista ?? { ordenada, itens: [] };
      lista.itens.push(item[3]);
    } else {
      if (lista) fechar();
      paragrafo.push(l);
    }
  }
  fechar();
  return <div className={className}>{blocos}</div>;
}

/** Plain paragraphs (a blank line, or a line break, between them): the site's own texts. */
export function Paragrafos({ texto }: { texto?: string }) {
  if (!texto) return null;
  return <>{texto.split(/\n+/).filter((x) => x.trim()).map((p, i) => <p key={i}>{p}</p>)}</>;
}
