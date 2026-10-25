import { useEffect, useId, useMemo, useState } from "react";

/** [nome, sigla, cidade, uf]: every institution in INEP's Censo da Educação Superior (ferramentas/instituicoes.py). */
type Ies = [string, string, string, string];

let carregando: Promise<Ies[]> | null = null;
/** The list comes only when an institution field gets the focus (174 KB, about 40 KB compressed), once per visit. */
function useInstituicoes(pedir: boolean): Ies[] | null {
  const [l, setL] = useState<Ies[] | null>(null);
  useEffect(() => {
    if (!pedir || l) return;
    carregando ??= fetch("/instituicoes.json").then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.json(); });
    carregando.then(setL, () => { carregando = null; });  // offline: the field still takes what is typed
  }, [pedir, l]);
  return l;
}

const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** What goes in the site: the name, with the acronym when it is a clean one ("Universidade de São Paulo (USP)"). */
function rotulo([nome, sigla]: Ies): string {
  const limpa = /^[A-Z0-9][A-Z0-9-]{1,11}$/.test(sigla) && !norm(nome).includes(norm(sigla));
  return limpa && nome.length + sigla.length + 3 <= 100 ? `${nome} (${sigla})` : nome;
}

/** Every word typed somewhere in the name, the acronym or the city; the acronym itself first, then names that start
 *  with what was typed, then names where each word starts one of theirs. */
function buscar(lista: { ies: Ies; nome: string; tudo: string; sigla: string }[], q: string, max = 8): Ies[] {
  const n = norm(q).trim();
  const ps = n.split(/\s+/).filter(Boolean);
  const nota = (x: (typeof lista)[number]) => {
    if (x.sigla === n.replace(/\s+/g, "")) return 0;
    if (x.nome.startsWith(n)) return 1;
    const palavras = x.nome.split(/[\s\-,()]+/);
    return ps.every((p) => palavras.some((w) => w.startsWith(p))) ? 2 : 3;
  };
  return lista.filter((x) => ps.every((p) => x.tudo.includes(p)))
    .map((x) => ({ x, v: nota(x) })).sort((a, b) => a.v - b.v || a.x.nome.length - b.x.nome.length)
    .slice(0, max).map(({ x }) => x.ies);
}

/** The institution of a degree: type a name or an acronym (USP, PUC Minas) and pick it from the list. One that isn't
 *  there (a course's institute, an old name) stays as typed: the last option says so. */
export function InstituicaoCampo({ value, onChange, rotuloAria, className = "input" }: { value: string; onChange: (v: string) => void; rotuloAria: string; className?: string }) {
  const id = useId();
  const [foco, setFoco] = useState(false);
  const [aberto, setAberto] = useState(false);
  const [ativo, setAtivo] = useState(0);
  const lista = useInstituicoes(foco);
  const indice = useMemo(() => (lista ?? []).map((ies) => ({ ies, nome: norm(ies[0]), sigla: norm(ies[1]).replace(/\s+/g, ""), tudo: norm(ies.join(" ")) })), [lista]);
  const q = value.trim();
  const achados = useMemo(() => (q.length >= 2 && indice.length ? buscar(indice, q) : []), [indice, q]);
  const igual = achados.some((a) => rotulo(a) === q);
  const opcoes: { texto: string; ies?: Ies }[] = [...achados.map((ies) => ({ texto: rotulo(ies), ies })), ...(q.length >= 2 && !igual && lista ? [{ texto: q }] : [])];
  const mostrar = aberto && foco && opcoes.length > 0 && !(igual && achados.length === 1);
  const escolher = (o: { texto: string }) => { onChange(o.texto); setAberto(false); };
  return (
    <div className="ies-campo">
      <input className={className} maxLength={100} value={value} placeholder="Instituição" aria-label={rotuloAria} autoComplete="off"
        role="combobox" aria-expanded={mostrar} aria-controls={`${id}-lista`} aria-autocomplete="list"
        aria-activedescendant={mostrar ? `${id}-${Math.min(ativo, opcoes.length - 1)}` : undefined}
        onFocus={() => setFoco(true)} onBlur={() => { setFoco(false); setAberto(false); }}
        onChange={(e) => { onChange(e.target.value); setAberto(true); setAtivo(0); }}
        onKeyDown={(e) => {
          if (e.key === "Escape" && mostrar) { e.preventDefault(); setAberto(false); }
          else if (e.key === "ArrowDown") { e.preventDefault(); if (!aberto) setAberto(true); else setAtivo((a) => Math.min(a + 1, opcoes.length - 1)); }
          else if (e.key === "ArrowUp" && mostrar) { e.preventDefault(); setAtivo((a) => Math.max(a - 1, 0)); }
          else if (e.key === "Enter" && mostrar) { e.preventDefault(); escolher(opcoes[Math.min(ativo, opcoes.length - 1)]); }
        }} />
      {mostrar && (
        <ul className="ies-lista" id={`${id}-lista`} role="listbox" aria-label={rotuloAria}>
          {opcoes.map((o, i) => (
            <li key={o.ies ? `${o.ies[0]}|${o.ies[2]}` : "outra"} id={`${id}-${i}`} role="option" aria-selected={i === Math.min(ativo, opcoes.length - 1)}
              className={o.ies ? "" : "outra"} onMouseDown={(e) => { e.preventDefault(); escolher(o); }} onMouseEnter={() => setAtivo(i)}>
              {o.ies ? <><b>{o.texto}</b><span>{o.ies[2]}, {o.ies[3]}</span></>
                : <><b>Outra: “{o.texto}”</b><span>{achados.length ? "Não é nenhuma dessas? Fica como você escreveu." : "Não está na lista do MEC. Fica como você escreveu."}</span></>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
