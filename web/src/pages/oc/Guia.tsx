import { useState, type ReactNode } from "react";
import { ArrowRight, ExternalLink, Search, Sparkles } from "lucide-react";
import { plural } from "../../lib/format";
import { onLink, useLocation } from "../../lib/router";
import { ErrorBox, Loading, PageHead, Vazio, useData } from "../../components/ui";
import "./sst.css";

/** Guia de medicina do trabalho (/guia): the rules the clinic uses every day (NR-7, NR-1, eSocial), each section with
 *  where it lives in the Navid and its sources. The same lines Íris reads (app/guia_ocupacional.py). */

interface SecaoGuia { chave: string; titulo: string; onde: string; itens: string[]; fontes: { nome: string; url: string }[] }

// the name of the screen each section points to, for the "Onde no Navid" button
const LUGARES: Record<string, string> = {
  "/": "Visão geral", "/atendimentos": "Atendimentos", "/empresas": "Empresas", "/colaboradores": "Colaboradores", "/sst": "Saúde e segurança do trabalho",
  "/esocial": "eSocial", "/financeiro": "Financeiro", "/configuracoes": "Configurações", "/configuracoes?aba=equipe": "Configurações, Equipe",
};
const lugar = (onde: string) => LUGARES[onde] ?? LUGARES[onde.split("?")[0]] ?? "abrir";

/** Lower case and without accents, to search "audiometria" and find "Audiometria", "periodico" and find "periódico". */
const plano = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** The text with what was searched marked, accents or not. Letter by letter, so each mark falls on the original letters. */
function Realce({ texto, termo }: { texto: string; termo: string }) {
  if (!termo) return <>{texto}</>;
  const letras = [...texto];
  const simples = letras.map(plano);
  if (simples.some((c) => c.length !== 1)) return <>{texto}</>;
  const p = simples.join("");
  const partes: ReactNode[] = [];
  let i = 0;
  for (let j = p.indexOf(termo); j >= 0; j = p.indexOf(termo, j + termo.length)) {
    if (j > i) partes.push(letras.slice(i, j).join(""));
    partes.push(<mark key={j} className="guia-realce">{letras.slice(j, j + termo.length).join("")}</mark>);
    i = j + termo.length;
  }
  if (i < letras.length) partes.push(letras.slice(i).join(""));
  return <>{partes}</>;
}

export default function Guia() {
  const loc = useLocation();
  const { data, error, reload } = useData<{ secoes: SecaoGuia[] }>("/oc/guia");
  const [busca, setBusca] = useState("");
  const termo = plano(busca.trim());
  const cabeca = (
    <PageHead title="Guia de medicina do trabalho"
      sub="As regras que a clínica usa todo dia (NR-7, NR-1, eSocial) e onde cada uma fica no Navid. Conferido em novembro de 2026." />
  );
  if (error && !data) return <>{cabeca}<ErrorBox msg={error} retry={reload} /></>;
  if (!data) return <>{cabeca}<Loading /></>;
  // a section whose title matches comes whole; the others, with only the lines that match
  const secoes = data.secoes
    .map((s) => (!termo || plano(s.titulo).includes(termo) ? s : { ...s, itens: s.itens.filter((x) => plano(x).includes(termo)) }))
    .filter((s) => !termo || s.itens.length > 0 || plano(s.titulo).includes(termo));
  const regras = secoes.reduce((n, s) => n + s.itens.length, 0);
  return (
    <>
      {cabeca}
      <div className="guia-busca">
        <div className="search">
          <Search size={15} aria-hidden />
          <input className="input" type="search" value={busca} onChange={(e) => setBusca(e.target.value)} aria-label="Buscar no guia"
            placeholder="Buscar: audiometria, demissional, S-2220, psicossocial..." />
        </div>
        <span className="small muted" aria-live="polite">
          {termo ? (secoes.length ? `${plural(regras, "regra", "regras")} em ${plural(secoes.length, "seção", "seções")}` : "Nada com essa busca")
            : plural(data.secoes.length, "seção", "seções")}
        </span>
      </div>
      <p className="small muted row" style={{ gap: 6, alignItems: "flex-start", margin: 0 }}>
        <Sparkles size={14} aria-hidden style={{ flex: "none", marginTop: 3 }} />
        <span>Ficou alguma dúvida sobre estas regras? Pergunte à Íris, a secretária do Navid: ela consulta este mesmo guia.</span>
      </p>
      {secoes.length === 0 ? (
        <div className="card">
          <Vazio compacto cena="pgr-pcmso" titulo="Nada com essa busca" acao={<button type="button" className="btn sm" onClick={() => setBusca("")}>Limpar a busca</button>}>
            Tente outra palavra: o nome do exame, a NR ou o evento do eSocial.
          </Vazio>
        </div>
      ) : (
        <div className="wiki-corpo">
          <nav className="wiki-indice card guia-indice" aria-label="Seções do guia">
            <b className="small">Seções</b>
            {secoes.map((s) => (
              <a key={s.chave} href={`#guia-${s.chave}`} className="small">
                {s.titulo}{termo && <span className="n" aria-label={plural(s.itens.length, "regra", "regras")}>{s.itens.length}</span>}
              </a>
            ))}
          </nav>
          <div className="guia-conteudo">
            {secoes.map((s) => (
              <section key={s.chave} id={`guia-${s.chave}`} className="card guia-secao" aria-labelledby={`guia-${s.chave}-h`}>
                <h2 id={`guia-${s.chave}-h`}><Realce texto={s.titulo} termo={termo} /></h2>
                <ul className="wiki-lista">
                  {s.itens.map((x, i) => <li key={i}><Realce texto={x} termo={termo} /></li>)}
                </ul>
                {(s.fontes.length > 0 || s.onde !== loc.path) && (
                  <div className="guia-rodape">
                    {s.fontes.length > 0 ? (
                      <div className="guia-fontes">
                        <span className="tiny muted">Fontes</span>
                        <ul>
                          {s.fontes.map((f) => (
                            <li key={f.url}>
                              <a href={f.url} target="_blank" rel="noopener noreferrer">{f.nome}<ExternalLink size={12} aria-hidden /><span className="sr-only"> (abre em outra aba)</span></a>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : <span />}
                    {s.onde !== loc.path && (
                      <a className="btn sm" href={s.onde} onClick={onLink(s.onde)}>Onde no Navid: {lugar(s.onde)}<ArrowRight size={14} aria-hidden /></a>
                    )}
                  </div>
                )}
              </section>
            ))}
          </div>
        </div>
      )}
    </>
  );
}
