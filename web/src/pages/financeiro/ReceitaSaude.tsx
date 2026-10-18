import { useState } from "react";
import { Copy } from "lucide-react";
import { useApp } from "../../App";
import { api } from "../../lib/api";
import { dm, money, monthName, monthShort, parse, plural } from "../../lib/format";
import { onLink } from "../../lib/router";
import { Chip, Loading, PageHead, Vazio, useAction, useData, useToast } from "../../components/ui";
import type { Receita, ReceitaLinha } from "../../lib/types";

/** Since January 2025 a self-employed psychologist's receipt is issued in Receita Saúde (the Receita Federal's
 *  app): it is the one the patient uses in the income tax return. There is no way to send it from here, so each
 *  payment's data is ready to copy, and the psychologist ticks what is done. */
export default function ReceitaSaude({ abas }: { abas: React.ReactNode }) {
  const { ov } = useApp();
  const toast = useToast();
  const act = useAction();
  const atual = ov?.agora.slice(0, 7) ?? "";
  const [escolhido, setMes] = useState<string | null>(null);
  const mes = escolhido ?? atual;  // the overview may still be on its way at the first render
  const [marcado, setMarcado] = useState<Record<number, boolean>>({});  // ticks show at once, before the server answers
  const { data } = useData<Receita>(mes ? `/receita?mes=${mes}` : null, 0, true);
  if (!ov || !data) return <Loading />;
  const meses = Array.from({ length: 6 }, (_, i) => { const d = parse(`${atual}-01`); d.setMonth(d.getMonth() - i); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; });
  const total = data.linhas.reduce((a, l) => a + l.valor, 0);
  const semCpf = data.linhas.filter((l) => !l.cpf && !l.responsavel_cpf);
  const dados = (l: ReceitaLinha) => [
    l.responsavel_cpf ? `Quem pagou: ${l.responsavel_nome || "responsável"}, CPF ${l.responsavel_cpf}` : `Quem pagou: ${l.nome}${l.cpf ? `, CPF ${l.cpf}` : ""}`,
    l.responsavel_cpf ? `Paciente (beneficiário): ${l.nome}${l.cpf ? `, CPF ${l.cpf}` : ""}` : "",
    `Valor: ${money(l.valor, true)}`,
    `Data do pagamento: ${dm(l.pago_em)}/${l.pago_em.slice(0, 4)}`,
    `Descrição: ${l.descricao.toLowerCase().replace(/^sessão/, "sessão de psicoterapia")}`,
  ].filter(Boolean).join("\n");
  const copiar = async (l: ReceitaLinha) => {
    try { await navigator.clipboard.writeText(dados(l)); toast("Dados copiados. No Receita Saúde, preencha o recibo com eles."); }
    catch { toast("Não deu para copiar. Selecione os dados na linha.", true); }
  };
  return (
    <>
      <PageHead eyebrow="Financeiro" title="Receita Saúde" sub="Os recibos que valem no Imposto de Renda do paciente, mês a mês." />
      {abas}
      <div className="callout small col" style={{ gap: 6, maxWidth: 900 }}>
        <span>Desde janeiro de 2025, quem atende como pessoa física emite o recibo pelo <b>Receita Saúde</b>: no aplicativo Receita Federal ou no Carnê-Leão Web, pelo e-CAC, com a conta gov.br prata ou ouro. É esse recibo que o paciente usa para deduzir a terapia, e a data que vale é a do pagamento.</span>
        <span>O Navid não emite por você: aqui ficam os dados de cada pagamento, prontos para copiar, e você marca o que já fez. O melhor é emitir no mês do pagamento; no começo de cada mês chega um aviso com o que faltou do anterior.</span>
      </div>
      <div className="row wrap" style={{ justifyContent: "space-between" }}>
        <div className="toggle-row" role="group" aria-label="Mês">
          {meses.map((m) => <button key={m} type="button" className={`opt ${mes === m ? "on" : ""}`} onClick={() => setMes(m)}>{monthShort(Number(m.slice(5)) - 1)}{m.slice(0, 4) !== atual.slice(0, 4) ? ` ${m.slice(2, 4)}` : ""}</button>)}
        </div>
        <span className="small muted">{data.linhas.length === 0 ? `Nenhum pagamento em ${monthName(Number(mes.slice(5)) - 1)}.`
          : `${plural(data.linhas.length, "pagamento", "pagamentos")} em ${monthName(Number(mes.slice(5)) - 1)}, somando ${money(total)}, ${data.faltam ? `e ${data.faltam} ainda sem recibo` : "todos com recibo"}.`}</span>
      </div>
      {semCpf.length > 0 && (
        <div className="note small">
          <b>{semCpf.length === 1 ? "Um pagamento sem CPF" : `${semCpf.length} pagamentos sem CPF`}.</b> O recibo precisa do CPF de quem pagou. Complete no cadastro:{" "}
          {[...new Map(semCpf.map((l) => [l.patient_id, l])).values()].map((l, i) => <span key={l.patient_id}>{i ? ", " : ""}<a href={`/pacientes/${l.patient_id}?aba=cadastro`} onClick={onLink(`/pacientes/${l.patient_id}?aba=cadastro`)}>{l.nome}</a></span>)}.
        </div>
      )}
      <section className="card flush">
        {data.linhas.length === 0 ? <Vazio compacto cena="chave-pix" titulo="Nenhum pagamento neste mês" /> : (
          <div className="table-scroll">
            <table className="t">
              <thead><tr><th>Pago em</th><th>Paciente</th><th>CPF de quem pagou</th><th className="r">Valor</th><th /><th>Recibo</th></tr></thead>
              <tbody>
                {data.linhas.map((l) => (
                  <tr key={l.id}>
                    <td className="num">{dm(l.pago_em)}</td>
                    <td><a href={`/pacientes/${l.patient_id}`} onClick={onLink(`/pacientes/${l.patient_id}`)} style={{ color: "inherit", fontWeight: 500 }}>{l.nome}</a>{l.responsavel_cpf && <span className="tiny muted"> pago por {l.responsavel_nome || "responsável"}</span>}</td>
                    <td className="num">{l.responsavel_cpf || l.cpf || <span style={{ color: "var(--bad)" }}>falta o CPF</span>}</td>
                    <td className="r num">{money(l.valor, true)}</td>
                    <td><button type="button" className="btn sm" onClick={() => copiar(l)}><Copy size={13} />Copiar dados</button></td>
                    <td>
                      <label className="row small" style={{ gap: 6 }}>
                        <input type="checkbox" checked={marcado[l.id] ?? !!l.receita_em} onChange={async (e) => {
                          const v = e.target.checked;
                          setMarcado((m) => ({ ...m, [l.id]: v }));
                          if (await act(() => api.patch(`/charges/${l.id}/receita`, { emitido: v })) === null) setMarcado((m) => ({ ...m, [l.id]: !v }));
                        }} />
                        {marcado[l.id] ?? !!l.receita_em ? <Chip tone="ok">Emitido</Chip> : "Emitido"}
                      </label>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
