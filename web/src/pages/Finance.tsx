import { useState } from "react";
import { Copy } from "lucide-react";
import { useApp } from "../App";
import { api } from "../lib/api";
import { dm, money, monthName, monthShort, parse, plural } from "../lib/format";
import { navigate, onLink, useLocation } from "../lib/router";
import { CHARGE, Chip, Kpi, Loading, PageHead, useAction, useData, useToast } from "../components/ui";
import Custos from "./Custos";
import type { Finance as FinanceT, Receita, ReceitaLinha } from "../lib/types";
import { Vazio } from "../components/ui";

export default function Finance() {
  const loc = useLocation();
  const pedida = loc.params.get("aba");
  const aba = pedida === "receita" || pedida === "custos" ? pedida : "geral";
  const abas = (
    <div className="toggle-row" role="tablist">
      {([["geral", "Visão geral"], ["custos", "Custos"], ["receita", "Receita Saúde"]] as const).map(([k, l]) => (
        <button key={k} type="button" role="tab" aria-selected={aba === k} className={`opt ${aba === k ? "on" : ""}`} onClick={() => navigate(`/financeiro${k === "geral" ? "" : `?aba=${k}`}`, true)}>{l}</button>
      ))}
    </div>
  );
  return aba === "receita" ? <ReceitaSaude abas={abas} /> : aba === "custos" ? <Custos abas={abas} /> : <Geral abas={abas} />;
}

function Geral({ abas }: { abas: React.ReactNode }) {
  const { ov } = useApp();
  const { data } = useData<FinanceT>("/finance");
  const act = useAction();
  const [filtro, setFiltro] = useState<"aberto" | "pagas" | "todas">("aberto");
  if (!data || !ov) return <Loading />;
  const max = Math.max(1, ...data.meses.map((m) => Math.max(m.recebido, m.previsto)));
  const mes = monthName(parse(ov.agora).getMonth());
  const hoje = ov.agora.slice(0, 10);
  const list = data.cobrancas
    .filter((c) => filtro === "todas" || (filtro === "pagas" ? c.status === "pago" : (c.status === "pendente" || c.status === "atrasado") && c.vencimento <= hoje))
    .sort((a, b) => filtro === "aberto" ? a.vencimento.localeCompare(b.vencimento) : b.vencimento.localeCompare(a.vencimento));

  return (
    <>
      <PageHead eyebrow="Financeiro" title={`Dinheiro de ${mes}`} sub="Cada sessão marcada vira uma cobrança. O Pix vai junto com o lembrete e o recibo sai quando o pagamento entra." />
      {abas}
      {!data.chave_pix && (
        <div className="note brand row wrap" style={{ justifyContent: "space-between" }}>
          <span><b>Falta a sua chave Pix.</b> Sem ela, o paciente não vê o QR code para pagar.</span>
          <a className="btn sm primary" href="/configuracoes?aba=pagamentos" onClick={onLink("/configuracoes?aba=pagamentos")}>Cadastrar chave Pix</a>
        </div>
      )}
      <div className="kstrip">
        <Kpi lead label={`Recebido em ${mes}`} value={money(data.recebido_mes)} sub={`de ${money(data.previsto_mes)} previstos no mês`} />
        <Kpi label="A receber até hoje" value={money(data.a_receber)} sub="sessões feitas e não pagas" />
        <Kpi label="Em atraso" value={money(data.atrasado)} bad={data.atrasado > 0} sub="vencido há mais de um dia" />
        <Kpi label="Marcado nos próximos 7 dias" value={money(data.agendado)} sub={`${data.sessoes_mes} sessões feitas no mês${data.faltas_mes ? `, ${data.faltas_mes} faltas` : ""}`} />
      </div>
      <div className="grid g-wide" style={{ alignItems: "start" }}>
        <section className="card">
          <div className="card-h"><h2 className="h3">Recebido por mês</h2>
            <div className="legend"><span><i style={{ background: "var(--ink)" }} />Recebido</span><span><i style={{ border: "1.5px dashed var(--silver)" }} />Previsto pelas sessões</span></div></div>
          <div className="bars" role="img" aria-label={data.meses.map((m) => `${monthShort(Number(m.mes.slice(5)) - 1)}: ${money(m.recebido)} recebidos de ${money(m.previsto)}`).join("; ")}>
            {data.meses.map((m, i) => (
              <div key={m.mes} className={`b ${i === data.meses.length - 1 ? "cur" : ""}`}>
                <div className="prev" style={{ height: `${(m.previsto / max) * 100}%` }} />
                <div className="got" style={{ height: `${(m.recebido / max) * 100}%` }}>
                  <span className="lbl" style={{ bottom: "100%", marginBottom: 4 }}>{m.recebido >= 1000 ? `${(m.recebido / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} mil` : money(m.recebido)}</span>
                </div>
              </div>
            ))}
          </div>
          <div className="bars-x">{data.meses.map((m) => <span key={m.mes}>{monthShort(Number(m.mes.slice(5)) - 1)}</span>)}</div>
        </section>
        <section className="card col" style={{ gap: 10 }}>
          <h2 className="h3">Para o carnê-leão</h2>
          <p className="small muted">Recebimentos de pessoa física por mês. Confira com o seu extrato antes de lançar.</p>
          <table className="t">
            <tbody>
              {[...data.meses].reverse().map((m) => <tr key={m.mes}><td>{monthName(Number(m.mes.slice(5)) - 1)} de {m.mes.slice(0, 4)}</td><td className="r num strong">{money(m.recebido, true)}</td></tr>)}
            </tbody>
          </table>
        </section>
      </div>
      <section className="card flush">
        <div className="row wrap" style={{ padding: "14px 16px", justifyContent: "space-between" }}>
          <h2 className="h3">Cobranças</h2>
          <div className="toggle-row" role="group" aria-label="Filtro">
            {([["aberto", "Em aberto"], ["pagas", "Pagas"], ["todas", "Todas"]] as const).map(([k, l]) => <button key={k} type="button" className={`opt ${filtro === k ? "on" : ""}`} onClick={() => setFiltro(k)}>{l}</button>)}
          </div>
        </div>
        {list.length === 0 ? <Vazio compacto cena={filtro === "aberto" ? "atencao-em-dia" : "chave-pix"} titulo={filtro === "aberto" ? "Nada em aberto" : "Nenhuma cobrança aqui"}>{filtro === "aberto" ? "Tudo recebido. As próximas cobranças saem sozinhas com as sessões." : "Cada sessão marcada vira uma cobrança, com o Pix junto."}</Vazio> : (
          <div className="table-scroll" style={{ maxHeight: 520 }}>
            <table className="t">
              <thead><tr><th>Paciente</th><th>Referente a</th><th>Vencimento</th><th className="r">Valor</th><th>Situação</th><th /></tr></thead>
              <tbody>
                {list.slice(0, 150).map((c) => (
                  <tr key={c.id}>
                    <td><a href={`/pacientes/${c.patient_id}?aba=financeiro`} onClick={onLink(`/pacientes/${c.patient_id}?aba=financeiro`)} style={{ color: "inherit", fontWeight: 500 }}>{c.nome}</a></td>
                    <td>{c.descricao}</td>
                    <td className="num">{dm(c.vencimento)}</td>
                    <td className="r num">{money(c.valor)}</td>
                    <td><Chip tone={CHARGE[c.status][1]}>{CHARGE[c.status][0]}</Chip>{c.cobrado_em && c.status !== "pago" && <span className="tiny muted"> cobrado {dm(c.cobrado_em)}</span>}</td>
                    <td className="r">
                      {c.status === "pago" ? (c.recibo_em ? <span className="tiny muted">recibo enviado</span> : <button type="button" className="btn sm" onClick={() => act(() => api.post(`/charges/${c.id}/recibo`), "Recibo enviado.")}>Enviar recibo</button>)
                        : c.status === "cancelada" ? null : (
                          <span className="row" style={{ justifyContent: "flex-end", gap: 6 }}>
                            <button type="button" className="btn sm" onClick={() => act(() => api.post(`/charges/${c.id}/cobrar`), `Cobrança enviada para ${c.nome?.split(" ")[0]}.`)}>{c.cobrado_em ? "Cobrar de novo" : "Cobrar via Pix"}</button>
                            <button type="button" className="btn sm" onClick={() => act(() => api.post(`/charges/${c.id}/pagar`), "Pagamento registrado.")}>Recebi</button>
                          </span>
                        )}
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

/** Since January 2025 a self-employed psychologist's receipt is issued in Receita Saúde (the Receita Federal's
 *  app): it is the one the patient uses in the income tax return. There is no way to send it from here, so each
 *  payment's data is ready to copy, and the psychologist ticks what is done. */
function ReceitaSaude({ abas }: { abas: React.ReactNode }) {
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
