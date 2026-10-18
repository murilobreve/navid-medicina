/** An article's body as the page draws it: the few marks app/artigos.py keeps. "## " a subtitle, "- " a list item,
 *  "1. " a numbered one, "> " a quote, **two asterisks** around bold words and *one* around italics; a blank line
 *  between paragraphs. A sentence that ends at a single line break also ends its paragraph, and a line broken in the
 *  middle of a sentence goes on (the same rules as artigos._paragrafos, so the editor's preview of a text not saved
 *  yet looks like the page). Paragraphs are justified, with hyphenation (styles.css .corpo-artigo). Never HTML. */
import type { ReactNode } from "react";

/** Bold and italics inside a line. */
function marcas(t: string): ReactNode[] {
  return t.split(/(\*\*[^*\n]+\*\*|\*[^*\s][^*\n]*\*)/g).filter(Boolean).map((p, i) => {
    if (p.startsWith("**") && p.endsWith("**") && p.length > 4) return <strong key={i}>{p.slice(2, -2)}</strong>;
    if (p.startsWith("*") && p.endsWith("*") && p.length > 2) return <em key={i}>{p.slice(1, -1)}</em>;
    return p;
  });
}

type Tipo = "p" | "li" | "q" | "h";
type Bloco = { tipo: Tipo; linhas: string[] };
const ITEM = /^(- |\d{1,2}\. )/;
const FIM = /[.!?…:;]["'”’»)\]*]*$/;

/** The body in blocks: subtitles, paragraphs, lists (one per kind, bulleted or numbered) and quotes. */
export function blocos(texto: string): Bloco[] {
  const out: Bloco[] = [];
  let atual: Tipo | null = null;
  for (const bruta of texto.split("\n")) {
    const l = bruta.trim();
    if (!l) { atual = null; continue; }
    const tipo: Tipo = l.startsWith("## ") ? "h" : ITEM.test(l) ? "li" : l.startsWith("> ") ? "q" : "p";
    const ult = out[out.length - 1];
    const fim = ult ? ult.linhas[ult.linhas.length - 1] : "";
    if (ult && tipo === atual && (tipo === "q" || (tipo === "li" && /^\d/.test(l) === /^\d/.test(fim)))) {
      if (tipo === "q" && !FIM.test(fim)) ult.linhas[ult.linhas.length - 1] = `${fim} ${l.slice(2)}`;
      else ult.linhas.push(l);
    } else if (ult && tipo === "p" && (atual === "p" || atual === "li" || atual === "q") && !FIM.test(fim)
      && (/^\p{Ll}/u.test(l) || (atual === "p" && fim.length > 70))) {
      ult.linhas[ult.linhas.length - 1] = `${fim} ${l}`;
      continue;
    } else out.push({ tipo, linhas: [l] });
    atual = tipo;
  }
  return out;
}

export function Corpo({ texto, className = "corpo-artigo" }: { texto: string; className?: string }) {
  return (
    <div className={className}>
      {blocos(texto).map((b, i) => {
        if (b.tipo === "h") return <h2 key={i}>{marcas(b.linhas[0].slice(3))}</h2>;
        if (b.tipo === "q") return <blockquote key={i}>{b.linhas.map((l, k) => <p key={k}>{marcas(l.replace(/^> /, ""))}</p>)}</blockquote>;
        if (b.tipo === "li") {
          const itens = b.linhas.map((l, k) => <li key={k}>{marcas(l.replace(ITEM, ""))}</li>);
          return /^\d/.test(b.linhas[0]) ? <ol key={i}>{itens}</ol> : <ul key={i}>{itens}</ul>;
        }
        return <p key={i}>{marcas(b.linhas.join(" "))}</p>;
      })}
    </div>
  );
}

/** Plain paragraphs (a blank line, or a line break, between them): the site's own texts. */
export function Paragrafos({ texto }: { texto?: string }) {
  if (!texto) return null;
  return <>{texto.split(/\n+/).filter((x) => x.trim()).map((p, i) => <p key={i}>{p}</p>)}</>;
}
