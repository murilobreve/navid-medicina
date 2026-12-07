/** The contract's text without the codes. The model is stored as plain text with {campos} and [[bloco]]...[[/bloco]]
 *  (app/contrato.py); here a field is a chip with its name ("Nome do paciente"), a block that applies only in some
 *  cases is a bordered passage with what it is for ("Só para paciente menor de idade"), and the rest is plain text,
 *  one paragraph per line.
 *
 *  The browser does the typing (accents, the spell checker, Backspace over a chip). Everything that changes the
 *  structure (Enter, paste, a field or a condition put in, undo) goes through the text: the selection is marked
 *  with two private characters, the text is changed and drawn again, and the selection comes back to the marks. */
import { forwardRef, useEffect, useImperativeHandle, useLayoutEffect, useRef } from "react";

type No = { k: "t"; t: string } | { k: "v"; v: string } | { k: "b"; b: string; filhos: No[] } | { k: "nl" };

const M1 = "", M2 = "";   // where the selection starts and ends, while the text is redrawn
const MARCAS = /[]/g;
const TOKEN = /\[\[(\/?)(\w+)\]\]|\{(\w+)\}|\n/g;
const ESPACO = "Escreva aqui o trecho.";

export interface EditorContratoApi {
  /** Puts a field where the cursor was (or at the end). */
  inserir: (chave: string) => void;
  /** The selected words become a passage that shows only in that case; with nothing selected, a new passage below. */
  condicao: (bloco: string) => void;
}

interface Props {
  valor: string;
  onChange: (texto: string) => void;
  campos: Record<string, string>;   // chave -> rótulo
  blocos: Record<string, string>;   // chave -> "Só para paciente menor de idade"
  rotulo?: string;
}

/* ---------------------------------------------------------------- text -> pieces */
export function analisar(texto: string): No[] {
  const marcas = [...texto.matchAll(TOKEN)];
  // which [[tags]] open and close each other: the others are dropped (montar() would print them as they are)
  const par = new Set<number>();
  const pilha: [string, number][] = [];
  marcas.forEach((m, i) => {
    if (m[2] === undefined) return;
    if (!m[1]) { pilha.push([m[2], i]); return; }
    const j = pilha.map((x) => x[0]).lastIndexOf(m[2]);
    if (j >= 0) { par.add(pilha[j][1]); par.add(i); pilha.splice(j); }
  });
  const raiz: No[] = [];
  const abertos: { filhos: No[] }[] = [{ filhos: raiz }];
  const aqui = () => abertos[abertos.length - 1].filhos;
  let pos = 0;
  marcas.forEach((m, i) => {
    if (m.index! > pos) aqui().push({ k: "t", t: texto.slice(pos, m.index) });
    pos = m.index! + m[0].length;
    if (m[0] === "\n") aqui().push({ k: "nl" });
    else if (m[3] !== undefined) aqui().push({ k: "v", v: m[3] });
    else if (par.has(i)) {
      if (m[1]) abertos.pop();
      else { const b: No = { k: "b", b: m[2], filhos: [] }; aqui().push(b); abertos.push(b); }
    }
  });
  if (pos < texto.length) aqui().push({ k: "t", t: texto.slice(pos) });
  return raiz;
}

/** No block in here holds a line break: one that does is cut in one block per line. */
function emLinha(nos: No[]): No[] {
  const out: No[] = [];
  for (const n of nos) {
    if (n.k !== "b") { out.push(n); continue; }
    let parte: No[] = [];
    for (const f of emLinha(n.filhos)) {
      if (f.k === "nl") { out.push({ k: "b", b: n.b, filhos: parte }, { k: "nl" }); parte = []; } else parte.push(f);
    }
    out.push({ k: "b", b: n.b, filhos: parte });
  }
  return out;
}

const vazio = (n: No) => n.k === "t" && !n.t.replace(MARCAS, "").trim() && !/[]/.test(n.t);

/* ---------------------------------------------------------------- pieces -> the page */
function desenhar(caixa: HTMLElement, nos: No[], p: Pick<Props, "campos" | "blocos">) {
  const linhas: No[][] = [[]];
  for (const n of nos) if (n.k === "nl") linhas.push([]); else linhas[linhas.length - 1].push(n);
  for (const l of linhas) {
    const cheios = l.filter((n) => !vazio(n));
    if (cheios.length === 1 && cheios[0].k === "b") { caixa.append(secao(cheios[0], p)); continue; }   // the whole line: a passage
    const partes: No[][] = [[]];
    for (const n of emLinha(l)) if (n.k === "nl") partes.push([]); else partes[partes.length - 1].push(n);
    for (const pt of partes) caixa.append(paragrafo(pt, p));
  }
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls: string, attrs: Record<string, string> = {}) {
  const e = document.createElement(tag);
  e.className = cls;
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  return e;
}

function rotuloBloco(b: string, p: Pick<Props, "blocos">) {
  return p.blocos[b] ?? `Trecho "${b}"`;
}

function secao(n: Extract<No, { k: "b" }>, p: Pick<Props, "campos" | "blocos">) {
  const s = el("div", "ct-ed-secao", { "data-b": n.b });
  const r = el("div", "ct-ed-rotulo", { contenteditable: "false" });
  r.append(document.createTextNode(rotuloBloco(n.b, p)));
  const x = el("button", "ct-ed-tirar", { type: "button", "data-tirar": "1", title: "O texto continua, valendo para todos" });
  x.textContent = "Tirar a condição";
  r.append(x);
  s.append(r);
  desenhar(s, n.filhos, p);
  if (s.childNodes.length === 1) s.append(paragrafo([], p));
  return s;
}

function paragrafo(nos: No[], p: Pick<Props, "campos" | "blocos">) {
  const d = el("div", "ct-ed-p");
  inline(d, nos, p);
  if (!d.childNodes.length) d.append(document.createElement("br"));
  return d;
}

function inline(dest: HTMLElement, nos: No[], p: Pick<Props, "campos" | "blocos">) {
  for (const n of nos) {
    if (n.k === "t") dest.append(document.createTextNode(n.t));
    else if (n.k === "v") dest.append(chip(n.v, p));
    else if (n.k === "b") {
      const s = el("span", "ct-bloco", { "data-b": n.b });
      const r = el("span", "ct-bloco-r", { contenteditable: "false", title: "Este trecho só aparece nesse caso" });
      r.textContent = rotuloBloco(n.b, p);
      s.append(r);
      inline(s, n.filhos, p);
      dest.append(s);
    }
  }
}

function chip(v: string, p: Pick<Props, "campos">) {
  const conhecido = v in p.campos;
  const c = el("span", `ct-chip${conhecido ? "" : " estranho"}`, { contenteditable: "false", "data-v": v,
    title: conhecido ? "Preenchido para cada paciente" : "Campo que o Navid não conhece: sai em branco" });
  c.textContent = p.campos[v] ?? v.replace(/_/g, " ");
  return c;
}

/* ---------------------------------------------------------------- the page -> text */
const BLOCO_HTML = new Set(["DIV", "P", "LI", "UL", "OL", "H1", "H2", "H3", "H4", "H5", "H6", "BLOCKQUOTE", "SECTION"]);
const limpo = (t: string) => t.replace(/ /g, " ").replace(/​/g, "");

function serCaixa(caixa: Element): string[] {
  const linhas: string[] = [];
  let solto: Node[] = [];
  const fechar = () => { if (solto.length) { linhas.push(...serInline(solto)); solto = []; } };
  caixa.childNodes.forEach((n) => {
    if (!(n instanceof HTMLElement)) { solto.push(n); return; }
    if (n.classList.contains("ct-ed-rotulo")) return;
    if (n.classList.contains("ct-ed-secao")) {
      fechar();
      const dentro = serCaixa(n).join("\n");
      if (dentro.replace(MARCAS, "").trim() || /[]/.test(dentro)) linhas.push(`[[${n.dataset.b}]]${dentro}[[/${n.dataset.b}]]`);
      return;
    }
    if (BLOCO_HTML.has(n.tagName)) { fechar(); linhas.push(...serInline([...n.childNodes])); return; }
    solto.push(n);
  });
  fechar();
  return linhas;
}

/** Inline pieces; a <br> (but the last one, the browser's filler) or a block inside starts another line. */
function serInline(nos: Node[]): string[] {
  const out: string[] = [];
  let atual = "";
  const ultimoUtil = [...nos].reverse().find((n) => !(n.nodeType === 3 && !n.textContent));
  nos.forEach((n) => {
    if (n.nodeType === 3) { atual += limpo(n.textContent ?? ""); return; }
    if (!(n instanceof HTMLElement)) return;
    if (n.tagName === "BR") { if (n !== ultimoUtil) { out.push(atual); atual = ""; } return; }
    if (n.classList.contains("ct-bloco-r") || n.classList.contains("ct-ed-rotulo")) return;
    if (n.classList.contains("ct-chip") && n.dataset.v) { atual += `{${n.dataset.v}}`; return; }
    if (n.classList.contains("ct-bloco") && n.dataset.b) {
      const dentro = serInline([...n.childNodes]).join(" ");
      if (dentro.replace(MARCAS, "").trim() || /[]/.test(dentro)) atual += `[[${n.dataset.b}]]${dentro}[[/${n.dataset.b}]]`;
      return;
    }
    if (n.classList.contains("ct-ed-secao")) { out.push(atual); atual = ""; out.push(...serCaixa(n)); return; }
    if (BLOCO_HTML.has(n.tagName)) { out.push(atual); out.push(...serInline([...n.childNodes])); atual = ""; return; }
    const dentro = serInline([...n.childNodes]);   // a <span style> or <b> the browser put in: only its words
    atual += dentro[0] ?? "";
    if (dentro.length > 1) { out.push(atual, ...dentro.slice(1, -1)); atual = dentro[dentro.length - 1]; }
  });
  out.push(atual);
  return out;
}

export function serializar(raiz: Element): string {
  return serCaixa(raiz).join("\n");
}

/* ---------------------------------------------------------------- the editor */
const ehMeu = (n: Node, raiz: Node) => raiz.contains(n);

export const EditorContrato = forwardRef<EditorContratoApi, Props>(function EditorContrato({ valor, onChange, campos, blocos, rotulo }, ref) {
  const raiz = useRef<HTMLDivElement>(null);
  const ultimo = useRef<string | null>(null);   // the text this editor last drew or sent
  const faixa = useRef<Range | null>(null);     // the selection, kept while a button outside is clicked
  const hist = useRef<{ antes: string[]; depois: string[]; digitando: number | null }>({ antes: [], depois: [], digitando: null });
  const props = useRef({ campos, blocos, onChange });
  props.current = { campos, blocos, onChange };

  /** The text with the selection marked (M1, and M2 when something is selected). The marks go into a copy: the
   *  page and the browser's selection are not touched. */
  const marcado = (): string => {
    const r = raiz.current!;
    const sel = window.getSelection();
    let range = sel && sel.rangeCount && ehMeu(sel.getRangeAt(0).startContainer, r) ? sel.getRangeAt(0) : faixa.current;
    if (range && !(ehMeu(range.startContainer, r) && ehMeu(range.endContainer, r))) range = null;
    if (!range) return serializar(r) + M1;
    const copia = r.cloneNode(true) as HTMLElement;
    const fim = naCopia(ponto(range.endContainer, range.endOffset, r), r, copia);
    const ini = naCopia(ponto(range.startContainer, range.startOffset, r), r, copia);
    if (!range.collapsed) colocar(fim, document.createTextNode(M2));
    colocar(ini, document.createTextNode(M1));
    return serializar(copia);
  };

  const selecionarGuardada = () => {
    const r = raiz.current!, sel = window.getSelection();
    if (!sel || (sel.rangeCount && ehMeu(sel.getRangeAt(0).startContainer, r))) return;
    const f = faixa.current;
    if (!f || !ehMeu(f.startContainer, r) || !ehMeu(f.endContainer, r)) return;
    r.focus({ preventScroll: true });
    sel.removeAllRanges();
    sel.addRange(f);
  };

  /** What is selected goes, the browser's own way (across fields and passages too). */
  const apagarSelecao = () => {
    const sel = window.getSelection();
    if (sel && !sel.isCollapsed && sel.rangeCount && ehMeu(sel.getRangeAt(0).startContainer, raiz.current!)) document.execCommand("delete");
  };

  /** Draws `s` (with its marks) and puts the selection back where the marks are. */
  const desenharTexto = (s: string, focar: boolean) => {
    const r = raiz.current!;
    r.replaceChildren();
    desenhar(r, analisar(s), props.current);
    if (!r.childNodes.length) r.append(paragrafo([], props.current));
    estilizar(r);
    const achar = (m: string): [Text, number] | null => {
      const w = document.createTreeWalker(r, NodeFilter.SHOW_TEXT);
      for (let n = w.nextNode() as Text | null; n; n = w.nextNode() as Text | null) {
        const i = n.data.indexOf(m);
        if (i >= 0) { n.data = n.data.slice(0, i) + n.data.slice(i + 1); return [n, i]; }
      }
      return null;
    };
    const a = achar(M1), b = achar(M2);
    if (!focar || !a) return;
    const range = document.createRange();
    range.setStart(a[0], a[1]);
    if (b) range.setEnd(b[0], b[1]); else range.collapse(true);
    r.focus({ preventScroll: true });
    const sel = window.getSelection()!;
    sel.removeAllRanges();
    sel.addRange(range);
    faixa.current = range.cloneRange();
    (a[0].parentElement ?? r).scrollIntoView({ block: "nearest" });
  };

  const emitir = (s: string) => {
    const t = s.replace(MARCAS, "");
    ultimo.current = t;
    props.current.onChange(t);
  };

  const guardar = (s: string) => {
    const h = hist.current;
    if (h.antes[h.antes.length - 1] !== s) h.antes.push(s);
    if (h.antes.length > 200) h.antes.shift();
    h.depois = [];
  };

  /** A change through the text: `f` gets the marked text and gives the new one. */
  const mudar = (f: (s: string) => string) => {
    const antes = marcado();
    guardar(antes);
    const depois = f(antes);
    desenharTexto(depois, true);
    emitir(depois);
  };

  useImperativeHandle(ref, () => ({
    inserir: (chave) => { selecionarGuardada(); apagarSelecao(); mudar((s) => s.replace(M1, `{${chave}}${M1}`)); },
    condicao: (b) => { selecionarGuardada(); mudar((s) => {
      if (s.includes(M2)) return s.replace(M1, `[[${b}]]${M1}`).replace(M2, `${M2}[[/${b}]]`);
      const i = s.indexOf(M1);
      const sem = s.replace(M1, "");
      let fim = sem.indexOf("\n", i);
      if (fim < 0) fim = sem.length;
      return `${sem.slice(0, fim)}\n[[${b}]]${M1}${ESPACO}${M2}[[/${b}]]${sem.slice(fim)}`;
    }); },
  }));

  // what came from outside (the saved model, "Voltar ao modelo", an import): drawn again
  useLayoutEffect(() => {
    if (valor === ultimo.current) return;
    if (ultimo.current !== null && raiz.current) guardar(serializar(raiz.current));
    ultimo.current = valor;
    desenharTexto(valor, false);
  }, [valor]);  // eslint-disable-line react-hooks/exhaustive-deps

  // the browser's own beforeinput (React's is another event): no bold or italics, and Ctrl+Z goes through the text
  useEffect(() => {
    const r = raiz.current!;
    const f = (e: InputEvent) => {
      const tipo = e.inputType ?? "";
      if (tipo.startsWith("format") || tipo === "insertParagraph" || tipo === "insertLineBreak" || tipo === "insertFromDrop") { e.preventDefault(); return; }
      if (tipo === "historyUndo" || tipo === "historyRedo") { e.preventDefault(); desfazer(tipo === "historyUndo"); return; }
      // the start of a burst of typing: what was there before, for Ctrl+Z
      const h = hist.current;
      if (h.digitando === null) guardar(marcado());
      else window.clearTimeout(h.digitando);
      h.digitando = window.setTimeout(() => { h.digitando = null; }, 700);
    };
    r.addEventListener("beforeinput", f);
    return () => r.removeEventListener("beforeinput", f);
  });

  // the selection, kept for the field buttons outside
  useEffect(() => {
    const f = () => {
      const sel = window.getSelection();
      if (sel && sel.rangeCount && raiz.current && ehMeu(sel.getRangeAt(0).startContainer, raiz.current)) faixa.current = sel.getRangeAt(0).cloneRange();
    };
    document.addEventListener("selectionchange", f);
    return () => document.removeEventListener("selectionchange", f);
  }, []);

  const desfazer = (volta: boolean) => {
    const h = hist.current;
    const de = volta ? h.antes : h.depois, para = volta ? h.depois : h.antes;
    const s = de.pop();
    if (s === undefined) return;
    para.push(marcado());
    desenharTexto(s, true);
    emitir(s);
  };

  return (
    <div ref={raiz} className="ct-ed" contentEditable suppressContentEditableWarning role="textbox" aria-multiline="true" aria-label={rotulo ?? "Texto do contrato"}
      spellCheck lang="pt-BR"
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        const mod = e.ctrlKey || e.metaKey;
        if (mod && e.key.toLowerCase() === "z") { e.preventDefault(); desfazer(!e.shiftKey); return; }
        if (mod && e.key.toLowerCase() === "y") { e.preventDefault(); desfazer(false); return; }
        if (e.key === "Enter") {
          e.preventDefault();
          apagarSelecao();
          // Enter on an empty last line of a passage leaves the passage; anywhere else, a new paragraph
          mudar((s) => /\n\uE000\[\[\/\w+\]\]/.test(s) ? s.replace(/\n\uE000(\[\[\/\w+\]\])/, `$1\n${M1}`) : s.replace(M1, `\n${M1}`));
        }
      }}
      onInput={(e) => {
        const r = raiz.current!;
        if (!(e.nativeEvent as InputEvent).isComposing && quebrado(r, props.current.campos)) { const s = marcado(); desenharTexto(s, true); emitir(s); return; }
        estilizar(r);
        emitir(serializar(r));
      }}
      onPaste={(e) => {
        e.preventDefault();
        const t = e.clipboardData.getData("text/plain").replace(/\r\n?/g, "\n").replace(MARCAS, "");
        apagarSelecao();
        if (t) mudar((s) => s.replace(M1, t + M1));
      }}
      onDrop={(e) => e.preventDefault()}
      onMouseDown={(e) => {
        const b = (e.target as HTMLElement).closest?.("[data-tirar]");
        if (!b) return;
        e.preventDefault();
        const s = b.closest(".ct-ed-secao") as HTMLElement | null;
        if (!s) return;
        // the passage stays, for everyone: its paragraphs take its place
        guardar(marcado());
        s.querySelector(".ct-ed-rotulo")?.remove();
        s.replaceWith(...s.childNodes);
        const t = serializar(raiz.current!);
        desenharTexto(t, false);
        emitir(t);
      }}
    />
  );
});

/** The same point in the copy of the editor: the same path of children from the top. */
function naCopia([no, off]: [Node, number], raiz: Node, copia: Node): [Node, number] {
  const caminho: number[] = [];
  for (let n: Node = no; n !== raiz; n = n.parentNode!) caminho.unshift([...n.parentNode!.childNodes].indexOf(n as ChildNode));
  let c: Node = copia;
  for (const i of caminho) c = c.childNodes[i];
  return [c, off];
}

/** A point of the selection where a mark can go: never inside a chip or a label, never between paragraphs. */
function ponto(no: Node, off: number, raiz: HTMLElement): [Node, number] {
  let n: Node = no, o = off;
  const fixo = (n instanceof Element ? n : n.parentElement)?.closest("[contenteditable='false']");
  if (fixo && raiz.contains(fixo)) {
    const pai = fixo.parentNode!;
    const i = [...pai.childNodes].indexOf(fixo as ChildNode);
    // the label of a passage: its first paragraph; a chip or the label of an inline passage: right after it
    if (fixo.classList.contains("ct-ed-rotulo")) { const p = fixo.nextElementSibling; return p ? [p, 0] : [pai, i + 1]; }
    return [pai, i + 1];
  }
  if (n instanceof HTMLElement && (n === raiz || n.classList.contains("ct-ed-secao"))) {
    const filhos = [...n.childNodes].filter((c) => !(c instanceof HTMLElement && c.classList.contains("ct-ed-rotulo")));
    const depois = n.childNodes[o];
    if (depois instanceof HTMLElement && depois.classList.contains("ct-ed-p")) return [depois, 0];
    const antes = n.childNodes[o - 1] ?? filhos[filhos.length - 1];
    if (antes instanceof HTMLElement && antes.classList.contains("ct-ed-p")) return [antes, antes.childNodes.length];
    return [n, o];
  }
  if (n instanceof HTMLElement && n.tagName === "BR") { const pai = n.parentNode!; o = [...pai.childNodes].indexOf(n); n = pai; }
  return [n, o];
}

function colocar([no, off]: [Node, number], t: Text) {
  if (no.nodeType === 3) {
    const tx = no as Text;
    const resto = tx.splitText(Math.min(off, tx.length));
    resto.parentNode!.insertBefore(t, resto);
  } else {
    const ref = no.childNodes[off];
    if (ref instanceof HTMLElement && ref.tagName === "BR" && ref === no.lastChild) no.insertBefore(t, ref);
    else no.insertBefore(t, ref ?? null);
  }
}

/** Something the browser did that only drawing again puts right: a label lost, words outside a paragraph, a tag it
 *  added, a field typed between braces. */
function quebrado(raiz: HTMLElement, campos: Record<string, string>): boolean {
  for (const n of raiz.childNodes) {
    if (!(n instanceof HTMLElement)) { if (n.textContent) return true; continue; }
    if (n.classList.contains("ct-ed-secao")) { if (!(n.firstElementChild?.classList.contains("ct-ed-rotulo"))) return true; if (quebrado(n, campos)) return true; continue; }
    if (n.classList.contains("ct-ed-rotulo")) continue;
    if (!n.classList.contains("ct-ed-p")) return true;
  }
  for (const b of raiz.querySelectorAll<HTMLElement>(":scope > .ct-ed-p .ct-bloco")) if (!b.firstElementChild?.classList.contains("ct-bloco-r")) return true;
  for (const e of raiz.querySelectorAll<HTMLElement>(":scope > .ct-ed-p *")) {
    if (e.tagName === "BR" || e.classList.contains("ct-chip") || e.classList.contains("ct-bloco") || e.classList.contains("ct-bloco-r")) continue;
    if (!e.closest(".ct-chip, .ct-bloco-r")) return true;
  }
  const w = document.createTreeWalker(raiz, NodeFilter.SHOW_TEXT);
  for (let n = w.nextNode(); n; n = w.nextNode()) {
    for (const m of (n.textContent ?? "").matchAll(/\{(\w+)\}/g)) if (m[1] in campos) return true;
  }
  return false;
}

/** The title and the numbered clauses look like they will on paper. */
function estilizar(raiz: HTMLElement) {
  let primeiro = true;
  raiz.querySelectorAll<HTMLElement>(".ct-ed-p").forEach((p) => {
    const t = (p.textContent ?? "").trim();
    const titulo = primeiro && !!t && t === t.toUpperCase() && t.length < 120 && p.parentElement === raiz;
    if (t) primeiro = false;
    p.classList.toggle("titulo", titulo);
    p.classList.toggle("clausula", !titulo && /^(\d{1,2}(\.\d{1,2})*[.)º]?|cl[áa]usula\b)\s*\S/i.test(t) && t.length < 90 && !/[.;,]$/.test(t));
  });
}
