import { useState } from "react";
import { Copy, Download } from "lucide-react";
import { useApp } from "../../App";
import { api } from "../../lib/api";
import { dm, money, monthName, monthShort, parse, plural } from "../../lib/format";
import { onLink } from "../../lib/router";
import { Chip, ErrorBox, Loading, Vazio, useAction, useData, useToast } from "../../components/ui";
import type { LinhaReceita, ReceitaMes, ReceitaPendentes } from "../../lib/types";

const chave = (l: LinhaReceita) => `${l.fonte}-${l.id}`;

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

/** Since January 2025 a self-employed psychologist's receipt is issued in Receita Saúde (the Receita Federal's app
 *  or the Carnê-Leão Web): it is the one the patient uses in the income tax return. There is no public API to issue
 *  it from here, so each payment's data is ready to copy, and the psychologist (or a secretary, by proxy) ticks what
 *  is done. The queue holds every payment still without one, of any month. */
export default function ReceitaSaude() {
  const { ov } = useApp();
  const toast = useToast();
  const act = useAction();
  const atual = ov?.agora.slice(0, 7) ?? "";
  const [escolhido, setMes] = useState<string | null>(null);
  const mes = escolhido ?? atual;
  const [marcado, setMarcado] = useState<Record<string, boolean>>({});  // ticks show at once, before the server answers
  const [todos, setTodos] = useState(false);  // a busy month is long on a phone: ten rows first
  const { data: fila, error, reload } = useData<ReceitaPendentes>("/tributos/receita-pendentes", 0, true);
  const { data: doMes } = useData<ReceitaMes>(mes ? `/tributos/receita?mes=${mes}` : null, 0, true);
  if (error) return <ErrorBox msg={error} retry={reload} />;
  if (!ov || !fila) return <Loading />;
  const meses = Array.from({ length: 6 }, (_, i) => { const d = parse(`${atual}-01`); d.setMonth(d.getMonth() - i); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; });
  const copiar = async (l: LinhaReceita) => {
    try { await navigator.clipboard.writeText(dados(l)); toast("Dados copiados. No Receita Saúde, preencha o recibo com eles."); }
    catch { toast("Não deu para copiar. Selecione os dados na linha.", true); }
  };
  const marcar = async (l: LinhaReceita, v: boolean) => {
    setMarcado((m) => ({ ...m, [chave(l)]: v }));
    const url = l.fonte === "cobranca" ? `/charges/${l.id}/receita` : `/tributos/lancamentos/${l.id}/receita`;
    if (await act(() => api.patch(url, { emitido: v }), v ? "Marcado como emitido." : undefined) === null) setMarcado((m) => ({ ...m, [chave(l)]: !v }));
  };
  const semCpf = [...new Map(fila.linhas.filter((l) => l.falta_cpf).map((l) => [l.patient_id, l])).values()];
  const porMes = Object.entries(fila.meses).sort(([a], [b]) => b.localeCompare(a));
  const tabela = (linhas: LinhaReceita[], rotulo: string) => (
    <div className="table-scroll">
      <table className="t trib-rs" aria-label={rotulo}>
        <thead><tr><th>Pago em</th><th>Quem foi atendido</th><th>Quem pagou</th><th className="r">Valor</th><th /><th>Recibo</th></tr></thead>
        <tbody>
          {linhas.map((l) => {
            const on = marcado[chave(l)] ?? !!l.receita_em;
            return (
              <tr key={chave(l)}>
                <td className="num quando">{dm(l.pago_em)}{l.pago_em.slice(0, 4) !== atual.slice(0, 4) ? `/${l.pago_em.slice(2, 4)}` : ""}</td>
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
                    <input type="checkbox" checked={on} onChange={(e) => marcar(l, e.target.checked)} aria-label={`Recibo de ${l.beneficiario_nome}, ${dm(l.pago_em)}, emitido`} />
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
  return (
    <>
      <div className="callout small col" style={{ gap: 6 }}>
        <span>Desde 1º/01/2025, quem atende como pessoa física emite o recibo pelo <b>Receita Saúde</b>, no aplicativo Receita Federal ou no Carnê-Leão Web. É um recibo por pagamento, inclusive por parcela, com o CPF de quem pagou e o de quem foi atendido. Os dados vão para a declaração pré-preenchida do paciente.</span>
        <span>Não há API oficial pública para emitir daqui. O Navid prepara os dados de cada pagamento, prontos para copiar, e você marca o que já emitiu. Pagamentos de convênio não entram: quem paga é a empresa.</span>
      </div>

      <section className="card flush trib-rs-box" aria-labelledby="rs-fila">
        <div className="trib-card-h">
          <div className="col" style={{ gap: 2 }}>
            <h2 className="h3" id="rs-fila">Pagos sem recibo {fila.total > 0 && <span className="trib-n">{fila.total}</span>}</h2>
            <span className="small muted">{fila.total ? `${plural(fila.total, "pagamento", "pagamentos")} de pacientes, somando ${money(fila.valor, true)}. Os mais antigos primeiro.` : "De todos os meses."}</span>
          </div>
          {fila.total > 0 && <a className="btn sm" href="/api/tributos/receita-pendentes.csv" download><Download size={14} />Baixar a lista</a>}
        </div>
        {porMes.length > 1 && (
          <div className="trib-meses-n small" aria-label="Sem recibo por mês">
            {porMes.map(([m, n]) => <span key={m} className="chip outline">{monthName(Number(m.slice(5)) - 1)}{m.slice(0, 4) !== atual.slice(0, 4) ? ` de ${m.slice(0, 4)}` : ""}: {n}</span>)}
          </div>
        )}
        {semCpf.length > 0 && (
          <div className="note small trib-dentro">
            <b>{semCpf.length === 1 ? "Um paciente sem CPF" : `${semCpf.length} pacientes sem CPF`}.</b> O recibo precisa do CPF de quem pagou. Complete no cadastro:{" "}
            {semCpf.map((l, i) => <span key={l.patient_id}>{i ? ", " : ""}<a href={`/pacientes/${l.patient_id}?aba=cadastro`} onClick={onLink(`/pacientes/${l.patient_id}?aba=cadastro`)}>{l.nome}</a></span>)}.
          </div>
        )}
        {fila.total === 0 ? <Vazio compacto cena="atencao-em-dia" titulo="Nenhum pagamento sem recibo">Todos os pagamentos de pacientes estão com o recibo marcado.</Vazio>
          : tabela(fila.linhas, "Pagos sem recibo")}
      </section>

      <div className="grid g-two" style={{ alignItems: "start" }}>
        <section className="card col" style={{ gap: 10 }} aria-labelledby="rs-como">
          <h2 className="h3" id="rs-como">Como emitir</h2>
          <ol className="trib-passos">
            <li>Entre no aplicativo Receita Federal ou no Carnê-Leão Web, pelo e-CAC, com a sua conta gov.br prata ou ouro.</li>
            <li>Abra o Receita Saúde e escolha emitir um recibo.</li>
            <li>Aqui, toque em <b>Copiar dados</b> no pagamento e preencha: CPF de quem pagou e, se for outra pessoa, o CPF de quem foi atendido.</li>
            <li>Valor e data do pagamento. Um recibo para cada pagamento, inclusive para cada parcela.</li>
            <li>Emita e volte aqui para marcar <b>Emitido</b>.</li>
          </ol>
        </section>
        <section className="card col" style={{ gap: 10 }} aria-labelledby="rs-sec">
          <h2 className="h3" id="rs-sec">Pela secretária, com procuração</h2>
          <ol className="trib-passos">
            <li>Você, psicólogo, precisa ter gov.br prata ou ouro e o cadastro no Carnê-Leão Web.</li>
            <li>No e-CAC, cadastre uma procuração eletrônica para o CPF da secretária, com acesso ao Carnê-Leão.</li>
            <li>Ela entra no e-CAC com a conta gov.br dela, troca o perfil para procurador e escolhe o seu CPF.</li>
            <li>Mande para ela a lista dos pagos sem recibo (botão <b>Baixar a lista</b>, acima). Ela emite com esses dados.</li>
          </ol>
          <p className="tiny muted">Hoje a secretária não tem acesso próprio ao Navid. Não compartilhe a sua senha.</p>
        </section>
      </div>
      <div className="note small" role="note"><b>Atenção:</b> há penalidade para recibo não emitido ou com erro. Confira os CPFs antes de emitir.</div>

      <section className="card flush trib-rs-box" aria-labelledby="rs-mes">
        <div className="trib-card-h">
          <h2 className="h3" id="rs-mes">Mês a mês</h2>
          <div className="toggle-row" role="group" aria-label="Mês">
            {meses.map((m) => <button key={m} type="button" aria-pressed={mes === m} className={`opt ${mes === m ? "on" : ""}`} onClick={() => { setMes(m); setTodos(false); }}>{monthShort(Number(m.slice(5)) - 1)}{m.slice(0, 4) !== atual.slice(0, 4) ? ` ${m.slice(2, 4)}` : ""}</button>)}
          </div>
        </div>
        {!doMes ? <Loading /> : (
          <>
            <p className="small muted trib-dentro">{doMes.linhas.length === 0 ? `Nenhum pagamento de paciente em ${monthName(Number(mes.slice(5)) - 1)}.`
              : `${plural(doMes.linhas.length, "pagamento", "pagamentos")} em ${monthName(Number(mes.slice(5)) - 1)}, somando ${money(doMes.linhas.reduce((a, l) => a + l.valor, 0), true)}, ${doMes.faltam ? `e ${doMes.faltam} ainda sem recibo` : "todos com recibo"}.`}</p>
            {doMes.linhas.length > 0 && tabela(todos ? doMes.linhas : doMes.linhas.slice(0, 10), `Pagamentos de ${monthName(Number(mes.slice(5)) - 1)}`)}
            {!todos && doMes.linhas.length > 10 && (
              <div className="trib-mais"><button type="button" className="btn sm" onClick={() => setTodos(true)}>Ver os {doMes.linhas.length} pagamentos do mês</button></div>
            )}
          </>
        )}
      </section>
    </>
  );
}
