import { useState } from "react";
import { useApp } from "../../App";
import { api } from "../../lib/api";
import { dm, money, monthName, monthShort, parse } from "../../lib/format";
import { onLink } from "../../lib/router";
import { CHARGE, Chip, Kpi, Loading, PageHead, Vazio, useAction, useData } from "../../components/ui";
import type { Finance as FinanceT } from "../../lib/types";

export default function Geral({ abas }: { abas: React.ReactNode }) {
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
