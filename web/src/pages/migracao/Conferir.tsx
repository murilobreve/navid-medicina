import { useState } from "react";
import { AlertTriangle, ArrowLeft, Sparkles, Trash2 } from "lucide-react";
import { api } from "../../lib/api";
import { plural } from "../../lib/format";
import { ondeConfig } from "../../lib/configuracoes";
import { Chip, Kpi, useToast } from "../../components/ui";
import { CotaIA } from "../../components/CotaIA";
import type { MigCartao, MigMapa, MigOpcoes, MigPergunta, MigTabela, Migracao } from "../../lib/types";
import { MapaTabela } from "./MapaTabela";

const OPCOES_DO_CARTAO: Record<string, [keyof MigOpcoes, string][]> = {
  pacientes: [["criar_citados", "Cadastrar quem aparece na agenda, nos pagamentos ou nas evoluções e não está na lista"],
              ["sobrescrever", "Trocar dados que já existem no cadastro pelos do arquivo (sem marcar, só preenche o que está vazio)"],
              ["alta_sem_sessao", "Quem está sem sessão há mais de 3 meses, e sem nada marcado, entra como alta"]],
  sessoes: [["cobrancas_das_sessoes", "Criar as cobranças das sessões com valor (pagas quando o arquivo diz)"],
            ["cobrar_antigas", "Mandar pelo WhatsApp a cobrança com o Pix das sessões passadas que estão em aberto"],
            ["lembretes", "Mandar os lembretes de WhatsApp das próximas sessões, como nas outras"],
            ["recibos_emitidos", "Os recibos do Receita Saúde dos pagamentos de meses passados já foram emitidos (não entram na fila de recibos)"]],
  cobrancas: [["cobrar_antigas", "Mandar pelo WhatsApp a cobrança com o Pix do que está em aberto há mais de 3 dias"],
              ["recibos_emitidos", "Os recibos do Receita Saúde dos pagamentos de meses passados já foram emitidos (não entram na fila de recibos)"]],
  evolucoes: [["importar_evolucoes", "Trazer as evoluções para o prontuário, marcadas como importadas"]],
};

const AJUDA: Record<string, string> = {
  pacientes: "Quem já está na clínica é achado pelo CPF, pelo celular ou pelo nome, e só ganha o que falta no cadastro.",
  sessoes: "Sessões passadas entram como realizadas (ou como faltas e desmarcadas, quando o arquivo diz). As próximas entram a confirmar, se o horário estiver livre.",
  cobrancas: "Um pagamento do mesmo dia e valor de uma sessão vira a cobrança dela, sem repetir.",
  custos: "Custos de todo mês viram um custo que se repete. Os meses do arquivo entram pagos; os que faltam não viram conta.",
  entradas: "Entradas que não são sessão: convênios, empresas, repasses. Vão para o fluxo de caixa.",
  eventos: "Compromissos que não são sessão. Eles ocupam o horário na agenda.",
  fotos: `Fotos do espaço e o logo ficam em ${ondeConfig("personalizar")}, para você escolher onde mostrar.`,
};

/** Step 3: everything that would come in, card by card, before anything does. */
export function Conferir({ m, setM, ocupado, setOcupado, onImportar, onVoltar, onDescartar, avisoIa, onIa }: {
  m: Migracao; setM: (m: Migracao) => void; ocupado: boolean; setOcupado: (b: boolean) => void;
  onImportar: () => void; onVoltar: () => void; onDescartar: () => void; avisoIa: { texto: string; semCota: boolean } | null; onIa: () => void;
}) {
  const toast = useToast();
  const previa = m.previa;
  const salvar = async (corpo: Record<string, unknown>) => {
    setOcupado(true);
    try { setM(await api.put<Migracao>(`/migracoes/${m.id}/mapa`, corpo)); } catch (e) { toast((e as Error).message, true); } finally { setOcupado(false); }
  };
  if (!previa) return null;
  const tot = previa.total;
  // the charges of the sessions come in with them: counted, so the button says what really goes in
  const cobrancas = (tot as typeof tot & { cobrancas_sessoes?: number }).cobrancas_sessoes ?? 0;
  const entram = tot.novos + cobrancas;
  const porTabela = (ids: string[]) => m.tabelas.filter((t) => ids.includes(t.id) && t.mapa && t.mapa.entidade !== "ignorar");
  // loose text no AI will read here is no table to map: it is said apart, without a choice that can't work
  const semIa = !m.ia.configurada || m.ia.so_brasil || !m.usar_ia;
  const textos = m.tabelas.filter((t) => t.mapa?.entidade === "ignorar" && t.tipo === "texto" && semIa);
  const deFora = m.tabelas.filter((t) => t.mapa?.entidade === "ignorar" && !textos.includes(t));
  const alertas = [...(m.conferencia?.alertas ?? []), ...previa.alertas].filter((x, i, xs) => xs.indexOf(x) === i);
  const pendentes = m.arquivos.filter((a) => a.extrair);
  const imagens = m.arquivos.filter((a) => a.tipo === "imagem" && a.guardado && !a.tabelas.length);
  const cartoes = previa.cartoes.filter((c) => c.chave !== "fotos");
  const nada = entram + tot.completados === 0;
  const mostraIa = m.ia.configurada && (m.ia.duvidas.length > 0 || pendentes.length > 0);
  // what one import's request still lets the AI do: read the files waiting, or look at the columns again
  const iaAinda = (pendentes.length > 0 && m.ia.pode_ler) || (m.ia.duvidas.length > 0 && m.ia.pode_mapear);

  return (
    <div className="mig-conferir">
      <div className="kstrip mig-kpis">
        <Kpi lead label="Vão entrar" value={entram.toLocaleString("pt-BR")}
          sub={cobrancas ? `${plural(tot.novos, "registro novo", "registros novos")} e ${plural(cobrancas, "cobrança", "cobranças")} das sessões` : "registros novos"} />
        <Kpi label="Completam cadastros" value={tot.completados.toLocaleString("pt-BR")} sub="só o que está vazio" />
        <Kpi label="Já estavam aqui" value={tot.iguais.toLocaleString("pt-BR")} sub="não se repetem" />
        <Kpi label="Ficam de fora" value={tot.erros.toLocaleString("pt-BR")} sub={tot.erros ? "veja os motivos abaixo" : "nenhum problema"} bad={tot.erros > 0} />
      </div>

      {avisoIa && (
        <section className={`card mig-aviso-ia ${avisoIa.semCota ? "sem-cota" : ""}`} role="status">
          <p className="small"><AlertTriangle size={15} aria-hidden /> {avisoIa.texto}</p>
          {avisoIa.semCota && <CotaIA recurso="migracao" />}
        </section>
      )}

      {(m.conferencia?.resumo || alertas.length > 0) && (
        <section className="card mig-olhar" aria-labelledby="mig-olhar-h">
          <div className="card-h"><h2 id="mig-olhar-h" className="h3">Vale olhar antes de importar</h2></div>
          {m.conferencia?.resumo && <p className="small">{m.conferencia.resumo}</p>}
          {alertas.length > 0 && <ul className="mig-alertas">{alertas.map((a) => <li key={a}>{a}</li>)}</ul>}
        </section>
      )}

      {mostraIa && (
        <section className="card mig-pedir-ia">
          <Sparkles size={18} aria-hidden />
          <div className="grow col" style={{ gap: 2 }}>
            <b>{pendentes.length ? `${plural(pendentes.length, "arquivo espera", "arquivos esperam")} a leitura da IA` : "Algumas colunas ficaram em dúvida"}</b>
            <span className="small muted">{!m.ia.pode ? "Os pedidos de IA acabaram. Dá para ajustar as colunas à mão aqui embaixo, ou comprar mais pedidos."
              : !iaAinda ? "A IA já fez nesta importação tudo o que um pedido inclui. Ajuste o resto à mão aqui embaixo, ou importe e comece outra para o que faltar."
                : m.ia.usada ? "Esta importação já usa um pedido de IA." : m.ia.restantes === 1 && m.ia.gratis === 1 ? "Sua primeira importação com IA é grátis." : "Usa 1 pedido de IA."}</span>
          </div>
          {m.ia.pode && iaAinda && <button type="button" className="btn" disabled={ocupado} onClick={onIa}>Pedir à IA</button>}
          {!m.ia.pode && !avisoIa?.semCota && <div className="mig-pedir-ia-cota"><CotaIA recurso="migracao" compacto /></div>}
        </section>
      )}

      {m.perguntas.length > 0 && (
        <section className="card mig-perguntas" aria-labelledby="mig-perg-h">
          <div className="card-h"><h2 id="mig-perg-h" className="h3">Confirme {m.perguntas.length === 1 ? "um detalhe" : "alguns detalhes"}</h2></div>
          {m.perguntas.map((q) => <Pergunta key={q.id} q={q} ocupado={ocupado} responder={(i) => salvar({ respostas: { [q.id]: i } })} />)}
        </section>
      )}

      {nada && <section className="card"><p className="small muted" style={{ textAlign: "center" }}>Nada novo para importar: o que veio já está na clínica, ou ficou de fora. Confira as colunas abaixo.</p></section>}

      {cartoes.map((c) => (
        <Cartao key={c.chave} c={c} m={m} tabelas={porTabela(c.tabelas)} ocupado={ocupado} salvar={salvar} />
      ))}

      {imagens.length > 0 && (
        <section className="card mig-fotos" aria-labelledby="mig-fotos-h">
          <div className="card-h"><h2 id="mig-fotos-h" className="h3">Fotos</h2><span className="small muted">{AJUDA.fotos}</span></div>
          <ul>
            {imagens.map((a) => (
              <li key={a.id}>
                {a.imagem && <img src={a.imagem} alt={`Foto ${a.nome}`} loading="lazy" />}
                <div className="col" style={{ gap: 6, minWidth: 0 }}>
                  <b className="ellipsis small">{a.nome}</b>
                  {a.foto_ia && <span className="tiny muted">Parece {a.foto_ia === "logo" ? "um logo" : a.foto_ia === "retrato" ? "um retrato" : "uma foto do espaço"}.</span>}
                  <label className="field">
                    <span>Usar como foto da clínica?</span>
                    <select className="input" value={a.foto} disabled={ocupado} onChange={(e) => salvar({ fotos: { [a.id]: e.target.value } })}>
                      <option value="">Não usar</option>
                      <option value="espaco">Foto do espaço</option>
                      <option value="logo">Logo</option>
                    </select>
                  </label>
                </div>
              </li>
            ))}
          </ul>
          {previa.cartoes.find((x) => x.chave === "fotos")?.lista_problemas.map((p) => <p key={p.texto} className="small mig-erro">{p.texto}</p>)}
        </section>
      )}

      {textos.length > 0 && (
        <section className="card mig-fora" aria-labelledby="mig-textos-h">
          <div className="card-h"><h2 id="mig-textos-h" className="h3">Não entra sem a IA</h2>
            <span className="small muted">Texto solto não vira registro sem a IA. Volte e tire {textos.length === 1 ? "o arquivo" : "os arquivos"} da lista, ou importe o resto assim mesmo.</span></div>
          <ul className="mig-alertas">{[...new Set(textos.map((t) => t.arquivo))].map((a) => <li key={a}>{a}</li>)}</ul>
        </section>
      )}

      {deFora.length > 0 && (
        <section className="card mig-fora" aria-labelledby="mig-fora-h">
          <div className="card-h"><h2 id="mig-fora-h" className="h3">Ficou de fora</h2>
            <span className="small muted">Não reconheci {deFora.length === 1 ? "esta tabela" : "estas tabelas"}. Escolha o que {deFora.length === 1 ? "ela tem" : "cada uma tem"} para trazer.</span></div>
          {deFora.map((t) => <MapaTabela key={t.id} t={t} catalogo={m.catalogo} ocupado={ocupado} salvar={(mp) => salvar({ tabelas: { [t.id]: mp } })} />)}
        </section>
      )}

      <div className="mig-barra">
        <button type="button" className="btn ghost" onClick={onVoltar} disabled={ocupado} aria-label="Voltar e enviar mais arquivos">
          <ArrowLeft size={16} /><span className="mig-so-grande">Enviar mais arquivos</span><span className="mig-so-celular">Voltar</span>
        </button>
        <button type="button" className="btn ghost danger" onClick={onDescartar} disabled={ocupado} aria-label="Descartar esta importação">
          <Trash2 size={16} className="mig-so-celular" /><span className="mig-so-grande">Descartar</span>
        </button>
        <span className="grow" />
        <button type="button" className="btn primary lg" onClick={onImportar} disabled={ocupado || nada}>
          {ocupado ? "Atualizando a prévia" : `Importar ${plural(entram + tot.completados, "registro", "registros")}`}
        </button>
      </div>
    </div>
  );
}

function Pergunta({ q, ocupado, responder }: { q: MigPergunta; ocupado: boolean; responder: (i: number) => void }) {
  const atual = q.resposta ?? q.recomendada;
  return (
    <div className="mig-pergunta">
      <p className="small">{q.pergunta}</p>
      <div className="toggle-row" role="radiogroup" aria-label={q.pergunta}>
        {q.opcoes.map((o, i) => (
          <button key={o.rotulo} type="button" role="radio" aria-checked={atual === i} className={`opt ${atual === i ? "on" : ""}`} disabled={ocupado}
            onClick={() => atual !== i && responder(i)}>
            {o.rotulo}{i === q.recomendada && q.resposta === null ? " (sugerido)" : ""}
          </button>
        ))}
      </div>
    </div>
  );
}

function Cartao({ c, m, tabelas, ocupado, salvar }: { c: MigCartao; m: Migracao; tabelas: MigTabela[]; ocupado: boolean; salvar: (corpo: Record<string, unknown>) => void }) {
  const [todos, setTodos] = useState(false);
  const colunas = c.amostra.length ? Object.keys(c.amostra[0]) : [];
  const opcoes = OPCOES_DO_CARTAO[c.chave] ?? [];
  const desligado = c.chave === "evolucoes" && !m.opcoes.importar_evolucoes;
  const probs = todos ? c.lista_problemas : c.lista_problemas.slice(0, 4);
  return (
    <section className="card mig-cartao" aria-labelledby={`mig-c-${c.chave}`}>
      <div className="card-h">
        <h2 id={`mig-c-${c.chave}`} className="h3">{c.titulo}</h2>
        {AJUDA[c.chave] && <span className="small muted">{AJUDA[c.chave]}</span>}
      </div>
      <div className="row wrap mig-chips">
        {c.novos > 0 && <Chip tone={desligado ? "outline" : "ok"}>{plural(c.novos, "novo", "novos")}{desligado ? ", desligado" : ""}</Chip>}
        {c.completados > 0 && <Chip tone="brand">{plural(c.completados, "completado", "completados")}</Chip>}
        {typeof c.extra.cobrancas === "number" && <Chip tone="brand">{plural(c.extra.cobrancas, "cobrança", "cobranças")}</Chip>}
        {c.iguais > 0 && <Chip tone="outline">{plural(c.iguais, "já estava aqui", "já estavam aqui")}</Chip>}
        {c.problemas > 0 && <Chip tone="bad">{plural(c.problemas, "fica de fora", "ficam de fora")}</Chip>}
        {c.avisos > 0 && <Chip tone="warn">{plural(c.avisos, "aviso", "avisos")}</Chip>}
      </div>
      {c.amostra.length > 0 && (
        <div className="mig-rolagem">
          <table className="t mig-amostra">
            <caption className="sr-only">{c.titulo}: os primeiros como vão ficar</caption>
            <thead><tr>{colunas.map((k) => <th key={k} scope="col">{k}</th>)}</tr></thead>
            <tbody>{c.amostra.map((a, i) => <tr key={i}>{colunas.map((k) => <td key={k}>{a[k] || <span className="faint">-</span>}</td>)}</tr>)}</tbody>
          </table>
        </div>
      )}
      {c.amostra.length > 0 && c.novos + c.completados > c.amostra.length && (
        <p className="tiny muted">Os primeiros {c.amostra.length} de {(c.novos + c.completados).toLocaleString("pt-BR")}, como vão ficar.</p>
      )}
      {c.lista_problemas.length > 0 && (
        <div className="mig-probs">
          <ul>
            {probs.map((p, i) => (
              <li key={i} className={p.nivel}>
                <span className="mig-onde">{[p.arquivo, p.onde].filter(Boolean).join(", ")}</span>
                <span>{p.texto}.</span>
              </li>
            ))}
          </ul>
          {c.lista_problemas.length > 4 && (
            <button type="button" className="linkbtn" onClick={() => setTodos(!todos)}>
              {todos ? "Mostrar menos" : `Ver ${c.problemas + c.avisos > c.lista_problemas.length ? `os primeiros ${c.lista_problemas.length}` : `todos os ${c.lista_problemas.length}`}`}
            </button>
          )}
        </div>
      )}
      {opcoes.length > 0 && (
        <div className="mig-opcoes">
          {opcoes.map(([k, rot]) => (
            <label key={k} className="row small mig-check">
              <input type="checkbox" checked={m.opcoes[k]} disabled={ocupado} onChange={(e) => salvar({ opcoes: { [k]: e.target.checked } })} />
              {rot}
            </label>
          ))}
        </div>
      )}
      {tabelas.map((t) => (
        <MapaTabela key={t.id} t={t} catalogo={m.catalogo} ocupado={ocupado} aberto={!!t.mapa && t.mapa.duvidas.length > 0}
          salvar={(mp: Partial<MigMapa>) => salvar({ tabelas: { [t.id]: mp } })} />
      ))}
    </section>
  );
}
