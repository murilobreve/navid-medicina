import { useEffect, useState } from "react";
import { ChevronRight, Copy, Download } from "lucide-react";
import { useApp } from "../../App";
import { api } from "../../lib/api";
import { dm, dmy, money, monthName, monthShort, parse, plural } from "../../lib/format";
import { onLink } from "../../lib/router";
import { Chip, ErrorBox, Field, Loading, Vazio, useAction, useData, useToast } from "../../components/ui";
import type { ItemLote, LinhaReceita, ReceitaLote, ReceitaMes, ReceitaPendentes } from "../../lib/types";
import { cpfOk } from "../../components/CadastroCampos";
import { AjudaTrib } from "./tributos/ajudas";

const chave = (l: LinhaReceita) => `${l.fonte}-${l.id}`;
const cpfFmt = (s: string) => s.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, "$1.$2.$3-$4");
/** "12345678901" as it is typed: "123.456.789-01". */
const mascaraCpf = (s: string) => { const d = s.replace(/\D/g, "").slice(0, 11); return [d.slice(0, 3), d.slice(3, 6), d.slice(6, 9)].filter(Boolean).join(".") + (d.length > 9 ? `-${d.slice(9)}` : ""); };

/** The month's receipts in one file for the Carnê-Leão Web, in the Receita Federal's own layout (tributos._lote). What
 *  can't go yet is listed with how to fix it. After the import, the payments that were in the file are marked at once:
 *  the Carnê-Leão adds every line it gets, so the same file twice would issue every receipt twice. */
function LoteMes({ mes }: { mes: string }) {
  const { data: lote, reload } = useData<ReceitaLote>(`/tributos/receita-lote?mes=${mes}`);
  const act = useAction();
  const toast = useToast();
  const [dados, setDados] = useState<{ cpf: string; registro: string } | null>(null);  // the psychologist's CPF being typed
  const [baixado, setBaixado] = useState<{ mes: string; itens: ItemLote[] } | null>(null);
  if (!lote) return null;
  const nome = monthName(Number(mes.slice(5)) - 1);
  const feito = baixado?.mes === mes ? baixado : null;
  const form = dados ?? (lote.cpf ? null : { cpf: "", registro: lote.registro });
  const digitos = form ? form.cpf.replace(/\D/g, "") : "";
  const erroCpf = form && digitos.length === 11 && !cpfOk(digitos) ? "Esse CPF não confere. Confira os números." : form && /[^\d.\-\s]/.test(form.cpf) ? "Use só números." : "";
  const baixar = async () => {
    try {
      const r = await fetch(`/api/tributos/receita-lote.csv?mes=${mes}&chave=${lote.chave}`);
      if (!r.ok) {
        let msg = "Não deu para baixar o arquivo. Tente de novo.";
        try { msg = (await r.json()).detail ?? msg; } catch { /* not JSON */ }
        toast(msg, true);
        reload();
        return;
      }
      const a = document.createElement("a");
      a.href = URL.createObjectURL(await r.blob()); a.download = `receita-saude-${mes}.csv`;
      document.body.appendChild(a); a.click(); a.remove();
      window.setTimeout(() => URL.revokeObjectURL(a.href), 400);
      setBaixado({ mes, itens: lote.itens });
    } catch { toast("O servidor não respondeu. Tente de novo.", true); }
  };
  const marcar = async () => {
    if (!feito) return;
    const r = await act(() => api.post<{ marcados: number }>("/tributos/receita-lote/emitidos", { mes, itens: feito.itens.map(({ fonte, id }) => ({ fonte, id })) }));
    if (r) { toast(r.marcados ? `${plural(r.marcados, "recibo marcado como emitido", "recibos marcados como emitidos")}.` : "Esses pagamentos já estavam marcados."); setBaixado(null); }
  };
  return (
    <div className="callout trib-dentro col" style={{ gap: 12 }}>
      <div className="col" style={{ gap: 2 }}>
        <b>Arquivo de {nome} para o Carnê-Leão Web</b>
        <span className="small muted">{lote.itens.length ? `${plural(lote.itens.length, "recibo", "recibos")}, somando ${money(lote.total, true)}, num arquivo só, no formato da Receita Federal.`
          : `Nenhum pagamento de ${nome} pronto para o arquivo.`}</span>
      </div>
      {form ? (
        <div className="form">
          <div className="two">
            <Field label="Seu CPF" hint="O mesmo que você usa para entrar no Carnê-Leão. Vai em cada linha do arquivo." ajuda={<AjudaTrib k="cpf" />}>
              <input className="input" inputMode="numeric" value={form.cpf} placeholder="000.000.000-00" maxLength={14} aria-invalid={!!erroCpf}
                onChange={(e) => setDados({ ...form, cpf: /[^\d.\-\s]/.test(e.target.value) ? e.target.value : mascaraCpf(e.target.value) })} />
              {erroCpf && <span className="fin-lido erro" role="alert">{erroCpf}</span>}
            </Field>
            <Field label="Registro profissional (opcional)" ajuda={<AjudaTrib k="registro" />} hint="Só se o Carnê-Leão tiver mais de um registro seu. Com um só, fica em branco.">
              <input className="input" value={form.registro} maxLength={15} onChange={(e) => setDados({ ...form, registro: e.target.value })} />
            </Field>
          </div>
          <div className="row" style={{ gap: 8 }}>
            <button type="button" className="btn sm primary" disabled={!cpfOk(digitos)} onClick={async () => { if (await act(() => api.put("/tributos/perfil", { ...form, cpf: digitos }), "Dados do arquivo salvos.")) setDados(null); }}>Salvar</button>
            {lote.cpf && <button type="button" className="btn sm ghost" onClick={() => setDados(null)}>Cancelar</button>}
          </div>
        </div>
      ) : (
        <div className="row wrap small" style={{ gap: 8 }}>
          <span>No arquivo vai o seu CPF, {cpfFmt(lote.cpf)}{lote.registro ? `, com o registro ${lote.registro}` : ""}.</span>
          <button type="button" className="btn sm ghost" onClick={() => setDados({ cpf: cpfFmt(lote.cpf), registro: lote.registro })}>Trocar</button>
        </div>
      )}
      <div className="row wrap" style={{ gap: 8 }}>
        <button type="button" className="btn" style={{ whiteSpace: "normal", textAlign: "left", height: "auto", maxWidth: "100%" }} disabled={!lote.cpf || !lote.itens.length} onClick={baixar}><Download size={14} style={{ flexShrink: 0 }} />Baixar arquivo do mês para o Carnê-Leão Web</button>
      </div>
      {feito && (
        <div className="note small col" style={{ gap: 8 }} role="status">
          <span>Depois de importar no Carnê-Leão, marque {feito.itens.length === 1 ? "o pagamento do arquivo como emitido" : `os ${feito.itens.length} pagamentos do arquivo como emitidos`}. Importar o mesmo arquivo de novo emite os recibos outra vez.</span>
          <div><button type="button" className="btn sm primary" onClick={marcar}>Já importei: marcar como emitido</button></div>
        </div>
      )}
      {lote.fora.length > 0 && (
        <div className="col small" style={{ gap: 4 }}>
          <b>{lote.fora.length === 1 ? "Um pagamento fica de fora" : `${lote.fora.length} pagamentos ficam de fora`}</b>
          <ul style={{ margin: 0, paddingLeft: 18, display: "grid", gap: 4 }}>
            {lote.fora.map((f) => (
              <li key={`${f.fonte}-${f.id}`}>
                {f.nome}, {dm(f.pago_em)}, {money(f.valor, true)}: {f.motivo} {f.como}{" "}
                {f.link && <a href={f.link} onClick={onLink(f.link)}>{f.link.includes("aba=cadastro") ? "Abrir o cadastro" : "Abrir"}</a>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/** What the Receita Saúde form asks, in the order it asks. */
function dados(l: LinhaReceita): string {
  const desc = l.fonte === "cobranca" ? l.descricao.toLowerCase().replace(/^sessão/, "sessão de psicoterapia") : l.descricao;
  return [
    `Quem pagou: ${l.pagador_nome}${l.pagador_cpf ? `, CPF ${l.pagador_cpf}` : ""}`,
    l.outro_pagador ? `Paciente (beneficiário): ${l.beneficiario_nome}${l.beneficiario_cpf ? `, CPF ${l.beneficiario_cpf}` : ""}` : "",
    `Valor: ${money(l.valor, true)}`,
    `Data do pagamento: ${dm(l.pago_em)}/${l.pago_em.slice(0, 4)}`,
    `Descrição: ${desc}`,
  ].filter(Boolean).join("\n");
}

/** The queue's summary (app/tributos.ver_receita_pendentes): each month's count and sum, who lacks a CPF, and a page of
 *  payments (`limite` from `depois`, of one month with `mes`). */
type Fila = ReceitaPendentes & { valores: Record<string, number>; total_linhas: number; sem_cpf_pacientes: { patient_id: number; nome: string }[] };
const PAGINA = 50;
const GUIA = "navid:receita:guia-visto";
type Marcar = { marcado: Record<string, boolean>; marcar: (l: LinhaReceita, v: boolean) => void };

/** The ticks show at once, before the server answers, in every table of the page. */
function useMarcar(): Marcar {
  const act = useAction();
  const [marcado, setMarcado] = useState<Record<string, boolean>>({});
  const marcar = async (l: LinhaReceita, v: boolean) => {
    setMarcado((m) => ({ ...m, [chave(l)]: v }));
    const url = l.fonte === "cobranca" ? `/charges/${l.id}/receita` : `/tributos/lancamentos/${l.id}/receita`;
    if (await act(() => api.patch(url, { emitido: v }), v ? "Marcado como emitido." : undefined) === null) setMarcado((m) => ({ ...m, [chave(l)]: !v }));
  };
  return { marcado, marcar };
}

function Tabela({ linhas, rotulo, atual, m }: { linhas: LinhaReceita[]; rotulo: string; atual: string; m: Marcar }) {
  const toast = useToast();
  const copiar = async (l: LinhaReceita) => {
    try { await navigator.clipboard.writeText(dados(l)); toast("Dados copiados. No Receita Saúde, preencha o recibo com eles."); }
    catch { toast("Não deu para copiar. Selecione os dados na linha.", true); }
  };
  return (
    <div className="table-scroll">
      <table className="t trib-rs" aria-label={rotulo}>
        <thead><tr><th>Pago em</th><th>Quem foi atendido</th><th>Quem pagou</th><th className="r">Valor</th><th /><th>Recibo</th></tr></thead>
        <tbody>
          {linhas.map((l) => {
            const on = m.marcado[chave(l)] ?? !!l.receita_em;
            return (
              <tr key={chave(l)}>
                <td className="num quando">{l.pago_em.slice(0, 4) !== atual.slice(0, 4) ? dmy(l.pago_em) : dm(l.pago_em)}</td>
                <td className="pessoa">
                  <a href={`/pacientes/${l.patient_id}`} onClick={onLink(`/pacientes/${l.patient_id}`)} className="nome">{l.beneficiario_nome}</a>
                  <span className="tiny muted num">{l.beneficiario_cpf ? `CPF ${l.beneficiario_cpf}` : l.outro_pagador ? "sem CPF" : ""}</span>
                </td>
                <td className={`pessoa ${!l.outro_pagador && !l.falta_cpf ? "mesmo" : ""}`}>
                  {l.outro_pagador ? <span><span className="so-cel muted">pago por </span>{l.pagador_nome}</span> : <span className="muted small">o próprio paciente</span>}
                  {l.falta_cpf ? <a className="tiny falta" href={`/pacientes/${l.patient_id}?aba=cadastro`} onClick={onLink(`/pacientes/${l.patient_id}?aba=cadastro`)}>falta o CPF</a>
                    : <span className="tiny muted num">CPF {l.pagador_cpf}</span>}
                </td>
                <td className="r num valor">{money(l.valor, true)}</td>
                <td className="acao"><button type="button" className="btn sm" onClick={() => copiar(l)}><Copy size={13} />Copiar dados</button></td>
                <td className="recibo">
                  <label className="row small" style={{ gap: 6 }}>
                    <input type="checkbox" checked={on} onChange={(e) => m.marcar(l, e.target.checked)} aria-label={`Recibo de ${l.beneficiario_nome}, ${dm(l.pago_em)}, emitido`} />
                    {on ? <Chip tone="ok">Emitido</Chip> : "Emitido"}
                  </label>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

const ordem = (a: LinhaReceita, b: LinhaReceita) => a.pago_em.localeCompare(b.pago_em) || a.fonte.localeCompare(b.fonte) || a.id - b.id;

/** One month of the queue, fifty payments at a time: a practice that never ticked receipts has thousands. "Mostrar mais"
 *  asks only for the next page, after the last payment shown (`apos`), and keeps what is on the screen. */
function FilaMes({ mes, atual, m }: { mes: string; atual: string; m: Marcar }) {
  const { data, error, reload } = useData<Fila>(`/tributos/receita-pendentes?mes=${mes}&limite=${PAGINA}`, 0, true);
  const [mais, setMais] = useState<LinhaReceita[]>([]);  // the pages after the first
  const [fim, setFim] = useState(false);
  const [carregando, setCarregando] = useState(false);
  const [erroMais, setErroMais] = useState<string | null>(null);
  useEffect(() => { setMais([]); setFim(false); }, [mes]);
  if (error && !data) return <ErrorBox msg={error} retry={reload} />;
  if (!data) return <Loading />;
  // the first page comes again after each tick (without the ones ticked); the next pages stay, ticked or not
  const vistos = new Set(data.linhas.map(chave));
  const linhas = [...data.linhas, ...mais.filter((l) => !vistos.has(chave(l)))].sort(ordem);
  const semRecibo = linhas.filter((l) => !(m.marcado[chave(l)] ?? !!l.receita_em)).length;
  const faltam = Math.max(0, data.total_linhas - semRecibo);
  const carregar = async () => {
    const ultima = linhas[linhas.length - 1];
    setCarregando(true); setErroMais(null);
    try {
      const r = await api.get<Fila>(`/tributos/receita-pendentes?mes=${mes}&limite=${PAGINA}&apos=${encodeURIComponent(`${ultima.pago_em}|${ultima.fonte}|${ultima.id}`)}`);
      setMais((xs) => [...xs, ...r.linhas]);
      if (r.linhas.length < PAGINA) setFim(true);
    } catch (e) { setErroMais((e as Error).message); } finally { setCarregando(false); }
  };
  return (
    <>
      <Tabela linhas={linhas} rotulo={`Pagos sem recibo de ${nomeMes(mes, atual)}`} atual={atual} m={m} />
      {faltam > 0 && !fim && linhas.length > 0 && (
        <div className="trib-mais" style={{ flexDirection: "column", alignItems: "center", gap: 6 }}>
          <button type="button" className="btn sm" disabled={carregando} onClick={carregar}>
            {carregando ? "Carregando..." : `Mostrar mais (${faltam === 1 ? "falta" : "faltam"} ${faltam.toLocaleString("pt-BR")} de ${data.total_linhas.toLocaleString("pt-BR")})`}
          </button>
          {erroMais && <span className="small" role="alert" style={{ color: "var(--bad)" }}>{erroMais}</span>}
        </div>
      )}
    </>
  );
}

const nomeMes = (m: string, atual: string) => `${monthName(Number(m.slice(5)) - 1)}${m.slice(0, 4) !== atual.slice(0, 4) ? ` de ${m.slice(0, 4)}` : ""}`;

/** Who lacks a CPF: the first six names, the rest one tap away. */
function SemCpf({ pessoas }: { pessoas: Fila["sem_cpf_pacientes"] }) {
  const [todos, setTodos] = useState(false);
  const lista = todos ? pessoas : pessoas.slice(0, 6);
  return (
    <div className="note small trib-dentro">
      <b>{pessoas.length === 1 ? "Um paciente sem CPF" : `${pessoas.length} pacientes sem CPF`}.</b> O recibo precisa do CPF de quem pagou. Complete no cadastro:{" "}
      {lista.map((p, i) => <span key={p.patient_id}>{i ? (i === lista.length - 1 && todos ? " e " : ", ") : ""}<a href={`/pacientes/${p.patient_id}?aba=cadastro`} onClick={onLink(`/pacientes/${p.patient_id}?aba=cadastro`)}>{p.nome}</a></span>)}
      {!todos && pessoas.length > 6 ? <> e <button type="button" className="linkish" onClick={() => setTodos(true)}>outros {pessoas.length - 6}</button>.</> : "."}
    </div>
  );
}

/** Since January 2025 a self-employed psychologist's receipt is issued in Receita Saúde (the Receita Federal's app
 *  or the Carnê-Leão Web): it is the one the patient uses in the income tax return. There is no public API to issue
 *  it from here, so each payment's data is ready to copy (or a whole month goes in one file, LoteMes), and the
 *  psychologist (or the secretary's office, by proxy) ticks what is done. The work comes first (the queue of every
 *  month, then month by month); the guides are folded below. */
export default function ReceitaSaude() {
  const { ov } = useApp();
  const atual = ov?.agora.slice(0, 7) ?? "";
  const [escolhido, setMes] = useState<string | null>(null);
  const mes = escolhido ?? atual;
  const m = useMarcar();
  const [todos, setTodos] = useState(false);  // a busy month is long on a phone: ten rows first
  const [abertos, setAbertos] = useState<Set<string> | null>(null);  // the queue's months open (the oldest, at first)
  const [guia] = useState(() => { try { return !localStorage.getItem(GUIA); } catch { return false; } });  // the first visit opens the guide
  useEffect(() => { try { localStorage.setItem(GUIA, "1"); } catch { /* private window */ } }, []);
  const { data: fila, error, reload } = useData<Fila>("/tributos/receita-pendentes?limite=0", 0, true);
  const { data: doMes } = useData<ReceitaMes>(mes ? `/tributos/receita?mes=${mes}` : null, 0, true);
  if (error && !fila) return <ErrorBox msg={error} retry={reload} />;
  if (!ov || !fila) return <Loading />;
  const meses = Array.from({ length: 6 }, (_, i) => { const d = parse(`${atual}-01`); d.setMonth(d.getMonth() - i); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; });
  const porMes = Object.entries(fila.meses).sort(([a], [b]) => a.localeCompare(b));
  const abertas = abertos ?? new Set(porMes.slice(0, 1).map(([k]) => k));
  const alternar = (k: string, aberto: boolean) => setAbertos(() => { const x = new Set(abertas); if (aberto) x.add(k); else x.delete(k); return x; });
  return (
    <>
      <div className="callout small">
        Desde 1º/01/2025, quem atende como pessoa física emite um recibo por pagamento no <b>Receita Saúde</b> (aplicativo Receita Federal ou Carnê-Leão Web), com o CPF de quem pagou e o de quem foi atendido. O Navid prepara os dados de cada pagamento e o arquivo do mês; você marca o que já emitiu. Pagamentos de convênio não entram.
      </div>

      <section className="card flush trib-rs-box" aria-labelledby="rs-fila">
        <div className="trib-card-h">
          <div className="col" style={{ gap: 2 }}>
            <h2 className="h3" id="rs-fila">Pagos sem recibo {fila.total > 0 && <span className="trib-n">{fila.total}</span>}</h2>
            <span className="small muted">{fila.total ? `${plural(fila.total, "pagamento", "pagamentos")} de pacientes, somando ${money(fila.valor, true)}. Os mais antigos primeiro.` : "De todos os meses."}</span>
          </div>
          {fila.total > 0 && <a className="btn sm" href="/api/tributos/receita-pendentes.csv" download><Download size={14} />Baixar a lista</a>}
        </div>
        {fila.sem_cpf_pacientes.length > 0 && <SemCpf pessoas={fila.sem_cpf_pacientes} />}
        {fila.total === 0 ? <Vazio compacto cena="atencao-em-dia" titulo="Nenhum pagamento sem recibo">Todos os pagamentos de pacientes estão com o recibo marcado.</Vazio>
          : porMes.length === 1 ? <FilaMes mes={porMes[0][0]} atual={atual} m={m} /> : (
            <div className="trib-rs-meses">
              {porMes.map(([k, n]) => (
                <details key={k} className="trib-rs-mes" open={abertas.has(k)} onToggle={(e) => { const o = (e.currentTarget as HTMLDetailsElement).open; if (o !== abertas.has(k)) alternar(k, o); }}>
                  <summary>
                    <ChevronRight size={15} className="seta" aria-hidden />
                    <b>{nomeMes(k, atual).replace(/^./, (c) => c.toUpperCase())}</b>
                    <span className="muted small">{plural(n, "pagamento", "pagamentos")}, {money(fila.valores[k] ?? 0, true)}</span>
                  </summary>
                  {abertas.has(k) && <FilaMes mes={k} atual={atual} m={m} />}
                </details>
              ))}
            </div>
          )}
      </section>

      <section className="card flush trib-rs-box" aria-labelledby="rs-mes">
        <div className="trib-card-h">
          <h2 className="h3" id="rs-mes">Mês a mês</h2>
          <div className="toggle-row" role="group" aria-label="Mês">
            {meses.map((x) => <button key={x} type="button" aria-pressed={mes === x} className={`opt ${mes === x ? "on" : ""}`} onClick={() => { setMes(x); setTodos(false); }}>{monthShort(Number(x.slice(5)) - 1)}{x.slice(0, 4) !== atual.slice(0, 4) ? ` ${x.slice(2, 4)}` : ""}</button>)}
          </div>
        </div>
        {!doMes ? <Loading /> : (
          <>
            <p className="small muted trib-dentro">{doMes.linhas.length === 0 ? `Nenhum pagamento de paciente em ${monthName(Number(mes.slice(5)) - 1)}.`
              : `${plural(doMes.linhas.length, "pagamento", "pagamentos")} em ${monthName(Number(mes.slice(5)) - 1)}, somando ${money(doMes.linhas.reduce((a, l) => a + l.valor, 0), true)}, ${doMes.faltam ? `e ${doMes.faltam} ainda sem recibo` : "todos com recibo"}.`}</p>
            {doMes.faltam > 0 && <LoteMes key={mes} mes={mes} />}
            {doMes.linhas.length > 0 && <Tabela linhas={todos ? doMes.linhas : doMes.linhas.slice(0, 10)} rotulo={`Pagamentos de ${monthName(Number(mes.slice(5)) - 1)}`} atual={atual} m={m} />}
            {!todos && doMes.linhas.length > 10 && (
              <div className="trib-mais"><button type="button" className="btn sm" onClick={() => setTodos(true)}>Ver os {doMes.linhas.length} pagamentos do mês</button></div>
            )}
          </>
        )}
      </section>

      <section className="card col trib-guias" style={{ gap: 4 }} aria-labelledby="rs-como-funciona">
        <h2 className="h3" id="rs-como-funciona">Como funciona</h2>
        <details className="trib-guia" open={guia}>
          <summary><ChevronRight size={15} className="seta" aria-hidden />Como emitir um recibo</summary>
          <ol className="trib-passos">
            <li>Entre no aplicativo Receita Federal ou no Carnê-Leão Web, pelo e-CAC, com a sua conta gov.br prata ou ouro.</li>
            <li>Abra o Receita Saúde e escolha emitir um recibo.</li>
            <li>Aqui, toque em <b>Copiar dados</b> no pagamento e preencha: CPF de quem pagou e, se for outra pessoa, o CPF de quem foi atendido.</li>
            <li>Valor e data do pagamento. Um recibo para cada pagamento, inclusive para cada parcela.</li>
            <li>Emita e volte aqui para marcar <b>Emitido</b>.</li>
          </ol>
        </details>
        <details className="trib-guia">
          <summary><ChevronRight size={15} className="seta" aria-hidden />Pela secretaria, com procuração</summary>
          <ol className="trib-passos">
            <li>Você precisa ter gov.br prata ou ouro e o cadastro no Carnê-Leão Web.</li>
            <li>No e-CAC, cadastre uma procuração eletrônica para o CPF da pessoa da secretaria, com acesso ao Carnê-Leão.</li>
            <li>Ela entra no e-CAC com a conta gov.br dela, troca o perfil para procurador e escolhe o seu CPF.</li>
            <li>Ela emite com os dados de cada pagamento: pelo próprio acesso ao Navid ou pela lista dos pagos sem recibo (botão <b>Baixar a lista</b>, acima).</li>
          </ol>
          <p className="tiny muted">A pessoa da secretaria pode ter o próprio acesso ao Navid, com a permissão de Financeiro (Configurações, Equipe e acessos). Para o Receita Saúde, ela usa a procuração no e-CAC. Nunca compartilhe a sua senha.</p>
        </details>
        <details className="trib-guia">
          <summary><ChevronRight size={15} className="seta" aria-hidden />Vários de uma vez, pelo arquivo do Carnê-Leão Web</summary>
          <ol className="trib-passos">
            <li>Antes da primeira vez no ano, faça o cadastro do ano no Carnê-Leão Web: em Configuração, trabalhador autônomo; em Identificação, a ocupação Psicólogo e o número do CRP.</li>
            <li>Em <b>Mês a mês</b>, acima, escolha o mês e toque em <b>Baixar arquivo do mês para o Carnê-Leão Web</b>. Vão os pagamentos ainda sem recibo, com os dois CPFs.</li>
            <li>No Carnê-Leão Web, pelo e-CAC: Escrituração, Importar Escrituração. Escolha o arquivo e toque em Analisar arquivo.</li>
            <li>Se aparecer erro, a Receita mostra a linha e o campo. Corrija aqui (o CPF fica no cadastro do paciente) e baixe o arquivo de novo.</li>
            <li>Toque em Importar. Os recibos são emitidos e aparecem no Receita Saúde e em Histórico da Escrituração.</li>
            <li>Volte aqui e toque em <b>Já importei: marcar como emitido</b>. Importar o mesmo arquivo duas vezes emite os recibos duas vezes.</li>
          </ol>
          <p className="tiny muted">Até 1.000 recibos por arquivo, todos do mesmo ano. Emitiu com erro? Em Histórico da Escrituração, Desfazer escrituração cancela os recibos daquele arquivo, enquanto o cancelamento estiver aberto.</p>
        </details>
        <p className="small trib-atencao" role="note"><b>Atenção:</b> há penalidade para recibo não emitido ou com erro. Confira os CPFs antes de emitir.</p>
      </section>
    </>
  );
}
