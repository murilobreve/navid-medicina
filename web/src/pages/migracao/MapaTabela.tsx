import { useId } from "react";
import { plural } from "../../lib/format";
import type { MigCatalogo, MigMapa, MigTabela } from "../../lib/types";
import { ORIGEM_MAPA } from "./comum";

/** How one table was read: what it holds, where each column goes, the format of dates and money, and what the values
 *  of a closed list mean. Every change goes to the server, which works the preview out again (without the AI). */
export function MapaTabela({ t, catalogo, salvar, ocupado, aberto }: {
  t: MigTabela; catalogo: MigCatalogo; salvar: (mapa: Partial<MigMapa>) => void; ocupado: boolean; aberto?: boolean;
}) {
  const id = useId();
  const mapa = t.mapa;
  if (!mapa) return null;
  const campos = catalogo.campos[mapa.entidade] ?? [];
  const tipoDe = (campo: string) => campos.find((c) => c.chave === campo)?.tipo ?? "";
  const mudarColuna = (coluna: string, d: { campo?: string; formato?: string }) => {
    const colunas = mapa.colunas.map((c) => {
      if (c.coluna === coluna) return { ...c, ...d, ...(d.campo !== undefined ? { formato: "" } : {}) };
      // a field goes to one column only: choosing it here frees it elsewhere
      if (d.campo && c.campo === d.campo) return { ...c, campo: "" };
      return c;
    });
    salvar({ entidade: mapa.entidade, colunas, valores: mapa.valores });
  };
  const mudarValor = (coluna: string, de: string, para: string) => {
    const valores = { ...mapa.valores, [coluna]: { ...(mapa.valores[coluna] ?? {}), [de]: para } };
    if (!para) delete valores[coluna][de];
    salvar({ entidade: mapa.entidade, colunas: mapa.colunas, valores });
  };
  const listas = mapa.colunas.filter((c) => c.campo && (catalogo.valores[tipoDe(c.campo)] || tipoDe(c.campo) === "categoria_custo"));
  const titulo = t.arquivo === t.nome || t.nome === "Planilha" ? t.arquivo : `${t.arquivo} › ${t.nome}`;
  return (
    <details className="mig-mapa" open={aberto}>
      <summary>
        <span className="grow">Como li <b>{titulo}</b></span>
        <span className="tiny muted">{plural(t.linhas, t.unidade === "linha" ? "linha" : t.unidade, t.unidade === "linha" ? "linhas" : `${t.unidade}s`)}, {
          mapa.origem === "sinonimos" && (mapa as MigMapa & { pelos_valores?: boolean }).pelos_valores ? "pelo que há nas colunas" : ORIGEM_MAPA[mapa.origem] ?? ""}</span>
      </summary>
      <div className="mig-mapa-corpo" aria-busy={ocupado}>
        <label className="field mig-ent">
          <span>Esta tabela tem</span>
          <select className="input" value={mapa.entidade} disabled={ocupado || mapa.origem === "fixo"}
            onChange={(e) => salvar({ entidade: e.target.value as MigMapa["entidade"], colunas: mapa.colunas.map((c) => ({ ...c, campo: "", formato: "" })), valores: {} })}>
            {catalogo.entidades.map((e) => <option key={e.chave} value={e.chave}>{e.nome}</option>)}
          </select>
        </label>
        {mapa.observacoes && <p className="small mig-obs">{mapa.observacoes}</p>}
        {mapa.entidade !== "ignorar" && (
          <ul className="mig-cols" aria-label={`Colunas de ${titulo}`}>
            <li className="mig-cols-h" aria-hidden><span>Coluna do arquivo</span><span>Vai para</span><span>Formato</span></li>
            {mapa.colunas.map((c, j) => {
              const tipo = tipoDe(c.campo);
              const formatos = catalogo.formatos[tipo];
              const exemplos = (t.exemplos[t.colunas.indexOf(c.coluna)] ?? []).filter(Boolean);
              return (
                <li key={c.coluna} className={c.campo ? "" : "fora"}>
                  <span className="col" style={{ gap: 1, minWidth: 0 }}>
                    <b className="ellipsis">{c.coluna}</b>
                    <span className="tiny muted ellipsis">{exemplos.length ? exemplos.slice(0, 2).join(" · ") : "vazia"}</span>
                  </span>
                  <select className="input" aria-label={`Para onde vai ${c.coluna}`} value={c.campo} disabled={ocupado} id={`${id}-c${j}`}
                    onChange={(e) => mudarColuna(c.coluna, { campo: e.target.value })}>
                    <option value="">Deixar de fora</option>
                    {campos.map((f) => <option key={f.chave} value={f.chave}>{f.rotulo}</option>)}
                  </select>
                  {formatos ? (
                    <select className="input" aria-label={`Formato de ${c.coluna}`} value={c.formato} disabled={ocupado} onChange={(e) => mudarColuna(c.coluna, { formato: e.target.value })}>
                      {formatos.map((f) => <option key={f.chave} value={f.chave}>{f.rotulo}</option>)}
                    </select>
                  ) : <span className="tiny faint mig-sem-formato" aria-hidden>Não precisa</span>}
                </li>
              );
            })}
          </ul>
        )}
        {listas.map((c) => {
          const tipo = tipoDe(c.campo);
          const opcoes = tipo === "categoria_custo" ? catalogo.categorias.map((x) => ({ chave: x.chave, rotulo: x.nome })) : catalogo.valores[tipo];
          const j = t.colunas.indexOf(c.coluna);
          const vistos = Array.from(new Set([...(t.estat[j]?.valores ?? []), ...Object.keys(mapa.valores[c.coluna] ?? {})])).slice(0, 20);
          if (!vistos.length) return null;
          return (
            <div key={c.coluna} className="mig-valores">
              <span className="small">Os valores de <b>{c.coluna}</b> querem dizer:</span>
              <ul>
                {vistos.map((v) => (
                  <li key={v}>
                    <span className="ellipsis">“{v}”</span>
                    <select className="input" aria-label={`O que “${v}” quer dizer em ${c.coluna}`} value={mapa.valores[c.coluna]?.[v] ?? ""} disabled={ocupado}
                      onChange={(e) => mudarValor(c.coluna, v, e.target.value)}>
                      <option value="">Não sei, deixar como vier</option>
                      {opcoes.map((o) => <option key={o.chave} value={o.chave}>{o.rotulo}</option>)}
                    </select>
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
        {t.tipo === "ics" && (
          <label className="row small mig-check">
            <input type="checkbox" checked={mapa.sem_paciente === "evento"} disabled={ocupado}
              onChange={(e) => salvar({ entidade: mapa.entidade, colunas: mapa.colunas, valores: mapa.valores, sem_paciente: e.target.checked ? "evento" : "ignorar" })} />
            Compromissos que não parecem sessão entram como eventos da agenda
          </label>
        )}
      </div>
    </details>
  );
}
