import { useState } from "react";
import { ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { api } from "../lib/api";
import { dm, monthName, plural } from "../lib/format";
import { useLocation } from "../lib/router";
import { useApp } from "../App";
import { Chip, Drawer, ErrorBox, Field, Hint, Kpi, Loading, useAction, useConfirmar, useData, useToast } from "../components/ui";
import { Comprovante, Ferramentas, Lido, mudarEndereco, numero, Opcoes, reais } from "./financeiro/comum";
import type { CategoriaCusto, ContaMes, Custos as CustosT, RegraCusto, TipoCusto } from "../lib/types";
import { Vazio } from "../components/ui";

const COMO: Record<TipoCusto, string> = {
  mensal: "todo mês", anual: "uma vez por ano", parcelada: "em parcelas", avulsa: "só uma vez", por_sessao: "por sessão", percentual: "% do recebido",
};
/** The costs nearly every psychologist has: one tap fills the form. */
const RAPIDOS = ["aluguel", "condominio", "crp", "supervisao", "internet", "contador", "sublocacao", "taxas_pagamento", "inss", "terapia_pessoal"];
const DEDUTIVEL = "Sugestão comum para quem declara como pessoa física pelo carnê-leão (livro-caixa). Confirme com o seu contador.";
const FLUXO = "Desligado, o custo continua aqui e na Gestão, mas o fluxo de caixa não conta. Serve para o que você paga de uma conta pessoal, por exemplo.";

const somaMes = (m: string, n: number) => {
  const k = Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7)) - 1 + n;
  return `${Math.floor(k / 12)}-${String((k % 12) + 1).padStart(2, "0")}`;
};
const nomeMes = (m: string, ano = true) => `${monthName(Number(m.slice(5, 7)) - 1)}${ano ? ` de ${m.slice(0, 4)}` : ""}`;
const valorTxt = (tipo: TipoCusto, v: number) => (tipo === "percentual" ? `${v.toLocaleString("pt-BR")}%` : reais(v));

export default function Custos() {
  const loc = useLocation();
  // the month lives in the address (&mes=YYYY-MM): a link from the fluxo opens the bill's month, Back and a reload keep it
  const escolhido = /^\d{4}-\d{2}$/.test(loc.params.get("mes") ?? "") ? loc.params.get("mes") : null;
  const { data, error, reload } = useData<CustosT>(escolhido ? `/custos?mes=${escolhido}` : "/custos", 0, true);
  const act = useAction();
  const [novo, setNovo] = useState<string | null>(null);         // the category picked to start with ("" = none)
  const [regra, setRegra] = useState<RegraCusto | null>(null);
  const [conta, setConta] = useState<ContaMes | null>(null);
  const [encerrados, setEncerrados] = useState(false);
  if (!data) return <><Ferramentas acoes={<button type="button" className="btn primary" disabled><Plus size={15} />Novo custo</button>} />{error ? <ErrorBox msg={error} retry={reload} /> : <Loading />}</>;
  const mes = data.mes, atual = data.atual;
  const setMes = (m: string) => mudarEndereco({ mes: m === atual ? null : m });
  const sobra = data.recebido - data.total;
  const ativas = data.regras.filter((r) => r.ativa), paradas = data.regras.filter((r) => !r.ativa);
  const vazio = data.regras.length === 0 && data.lancadas.length === 0;
  const diff = data.total - data.total_anterior;

  return (
    <>
      <Ferramentas acoes={<button type="button" className="btn primary" onClick={() => setNovo("")}><Plus size={15} />Novo custo</button>}>
        <div className="row wrap" style={{ gap: "6px 14px" }}>
          <div className="row fin-nav" style={{ gap: 6 }} role="group" aria-label="Mês">
            <button type="button" className="icon-btn" aria-label="Mês anterior" onClick={() => setMes(somaMes(mes, -1))}><ChevronLeft size={18} /></button>
            <b aria-live="polite">{nomeMes(mes).replace(/^./, (l) => l.toUpperCase())}</b>
            <button type="button" className="icon-btn" aria-label="Próximo mês" disabled={mes >= somaMes(atual, 12)} onClick={() => setMes(somaMes(mes, 1))}><ChevronRight size={18} /></button>
            {mes !== atual && <button type="button" className="btn sm ghost" onClick={() => setMes(atual)}>Este mês</button>}
          </div>
          {data.a_pagar > 0 && <span className="small muted">{reais(data.a_pagar)} ainda a pagar{data.vencido > 0 && <>, <b style={{ color: "var(--bad)" }}>{reais(data.vencido)} vencido</b></>}.</span>}
        </div>
      </Ferramentas>

      {/* the cents too: these numbers are checked against the table and the bank statement */}
      <div className="kstrip">
        <Kpi lead label={mes > atual ? "Custos previstos" : "Custos do mês"} value={reais(data.total)}
          sub={data.total_anterior ? `${Math.abs(diff) < 0.005 ? "igual a" : `${reais(Math.abs(diff))} ${diff > 0 ? "a mais que" : "a menos que"}`} ${nomeMes(somaMes(mes, -1), false)}` : "tudo o que o mês custou"} />
        <Kpi label="Recebido de sessões" value={reais(data.recebido)} sub={plural(data.realizadas, "sessão feita", "sessões feitas")}
          hint="Cobranças de pacientes e convênios pagas no mês, menos o que o convênio glosou. O mesmo número da Cobrança." />
        <Kpi label="Sessões menos custos" value={`${sobra < 0 ? "-" : ""}${reais(Math.abs(sobra))}`} bad={sobra < 0} sub="recebido de sessões menos os custos do mês"
          hint="Não é o caixa: conta os custos do mês, pagos ou não, e só o que veio das sessões. A sobra do caixa está no Resumo e no fluxo de caixa." />
        <Kpi label="Dedutível no livro-caixa" value={reais(data.dedutivel)} hint={DEDUTIVEL} sub="o que costuma abater do carnê-leão" />
      </div>

      {vazio ? (
        <section className="card col" style={{ gap: 12 }}>
          <h2 className="h3">Comece pelos custos que se repetem</h2>
          <p className="small muted">Cadastre uma vez e eles entram sozinhos todo mês. Toque em um para começar:</p>
          <div className="row wrap" style={{ gap: 8 }}>
            {RAPIDOS.map((k) => { const c = data.catalogo.find((x) => x.chave === k)!; return <button key={k} type="button" className="btn sm" onClick={() => setNovo(k)}><Plus size={13} />{c.nome}</button>; })}
          </div>
        </section>
      ) : (
        <section className="card flush">
          <div className="row wrap" style={{ padding: "14px 16px", justifyContent: "space-between" }}>
            <h2 className="h3">Contas de {nomeMes(mes, false)}</h2>
            <span className="small muted">Clique numa conta para ajustar o valor do mês, como a conta de luz.</span>
          </div>
          {data.lancadas.length + data.calculados.length === 0 ? <Vazio compacto cena="custos" titulo="Nenhum custo neste mês">Comece pelos que se repetem: o aluguel, a supervisão, o CRP. Eles se lançam sozinhos todo mês.</Vazio> : (
            <div className="table-scroll">
              <table className="t custos-t">
                <thead><tr><th>Dia</th><th>O quê</th><th>Como</th><th className="r">Valor</th><th>Paga</th></tr></thead>
                <tbody>
                  {data.lancadas.map((d) => (
                    <tr key={d.id} className="clicavel" onClick={() => setConta(d)}>
                      <td className="num">{dm(d.data)}</td>
                      <td><b className="strong">{d.descricao}</b>{d.parcela && <Chip tone="outline">{d.parcela}</Chip>}{d.no_fluxo === false && <Chip tone="outline">fora do fluxo</Chip>}<span className="tiny muted c-sub">{d.nome_categoria}{d.dedutivel ? " · dedutível" : ""}</span></td>
                      <td className="small muted">{COMO[d.tipo]}</td>
                      <td className="r num">{reais(d.valor)}</td>
                      <td onClick={(e) => e.stopPropagation()}>
                        <label className="row small" style={{ gap: 6 }}>
                          <input type="checkbox" checked={d.paga} aria-label={`${d.descricao} paga`} onChange={(e) => act(() => api.put(`/despesas/${d.id}`, { paga: e.target.checked }))} />
                          {d.paga ? <Chip tone="ok">Paga</Chip> : d.vencida ? <Chip tone="bad">Vencida</Chip> : <span className="muted">A pagar</span>}
                        </label>
                      </td>
                    </tr>
                  ))}
                  {data.calculados.map((c) => (
                    <tr key={`c${c.custo_id}`} className="clicavel" onClick={() => setRegra(data.regras.find((r) => r.id === c.custo_id) ?? null)}>
                      <td className="muted">mês</td>
                      <td><b className="strong">{c.descricao}</b>{c.no_fluxo === false && <Chip tone="outline">fora do fluxo</Chip>}<span className="tiny muted c-sub">{c.nome_categoria} · {c.base}</span></td>
                      <td className="small muted">{COMO[c.tipo]}</td>
                      <td className="r num">{reais(c.valor)}</td>
                      <td className="tiny muted">calculado</td>
                    </tr>
                  ))}
                </tbody>
                <tfoot><tr><td /><td><b>Total</b></td><td /><td className="r num"><b>{reais(data.total)}</b></td><td /></tr></tfoot>
              </table>
            </div>
          )}
        </section>
      )}

      {data.regras.length > 0 && (
        <section className="card col" style={{ gap: 10 }}>
          <div className="row wrap" style={{ justifyContent: "space-between" }}>
            <h2 className="h3">Custos que se repetem</h2>
            <span className="small muted">{plural(ativas.length, "ativo", "ativos")}</span>
          </div>
          <ul className="regras">
            {[...ativas, ...(encerrados ? paradas : [])].map((r) => (
              <li key={r.id}>
                <button type="button" className="regra" onClick={() => setRegra(r)}>
                  <span className="col" style={{ gap: 2, minWidth: 0 }}>
                    <b>{r.descricao}</b>
                    <span className="tiny muted">{r.nome_categoria} · {r.tipo === "parcelada" ? `${r.parcelas} parcelas, de ${nomeMes(r.inicio)} a ${nomeMes(r.fim!)}` : r.fim ? `até ${nomeMes(r.fim)}` : `desde ${nomeMes(r.inicio)}`}{r.no_fluxo === false ? " · fora do fluxo" : ""}</span>
                  </span>
                  <span className="r col" style={{ gap: 2 }}>
                    <b className="num">{valorTxt(r.tipo, r.valor)}</b>
                    <span className="tiny muted">{r.ativa ? COMO[r.tipo] : "encerrado"}{["mensal", "parcelada"].includes(r.tipo) && r.ativa ? `, dia ${r.dia}` : ""}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {paradas.length > 0 && <button type="button" className="btn sm ghost" style={{ alignSelf: "flex-start" }} onClick={() => setEncerrados(!encerrados)}>{encerrados ? "Esconder os encerrados" : `Ver os encerrados (${paradas.length})`}</button>}
        </section>
      )}
      <p className="small muted">“Dedutível” é só uma sugestão por categoria, para quem declara como pessoa física pelo carnê-leão. Você pode mudar em cada custo. Confirme com o seu contador.</p>

      {novo !== null && <FormCusto data={data} inicial={novo} onClose={() => setNovo(null)} />}
      {regra && <FormCusto data={data} regra={regra} onClose={() => setRegra(null)} />}
      {conta && <FormConta conta={conta} catalogo={data.catalogo} onClose={() => setConta(null)} />}
    </>
  );
}

function Categorias({ catalogo, value, onChange }: { catalogo: CategoriaCusto[]; value: string; onChange: (v: string) => void }) {
  const grupos = [...new Set(catalogo.map((c) => c.grupo))];
  return (
    <select className="input" value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="" disabled>Escolha</option>
      {grupos.map((g) => <optgroup key={g} label={g}>{catalogo.filter((c) => c.grupo === g).map((c) => <option key={c.chave} value={c.chave}>{c.nome}</option>)}</optgroup>)}
    </select>
  );
}

/** A new cost (a one-off or a rule), or a rule's changes, ending and deleting. */
function FormCusto({ data, inicial, regra, onClose }: { data: CustosT; inicial?: string; regra?: RegraCusto; onClose: () => void }) {
  const act = useAction();
  const confirmar = useConfirmar();
  const hoje = useApp().ov?.agora.slice(0, 10) ?? "";  // the consultório's day, not the browser's (nor UTC's)
  const cat = (k: string) => data.catalogo.find((c) => c.chave === k);
  const comeco = cat(inicial ?? "");
  const [f, setF] = useState(() => regra
    ? { categoria: regra.categoria, descricao: regra.descricao, tipo: regra.tipo, valor: String(regra.valor).replace(".", ","), dia: String(regra.dia),
        inicio: regra.inicio, parcelas: String(regra.parcelas ?? 10), data: "", paga: true, passados: true, dedutivel: regra.dedutivel, fluxo: regra.no_fluxo !== false }
    : { categoria: comeco?.chave ?? "", descricao: comeco?.nome ?? "", tipo: (comeco?.tipo ?? "mensal") as TipoCusto, valor: "", dia: "10",
        inicio: data.atual, parcelas: "10", data: hoje, paga: true, passados: true, dedutivel: comeco?.dedutivel ?? false, fluxo: true });
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  const escolher = (k: string) => {
    const c = cat(k)!;
    setF((x) => ({ ...x, categoria: k, dedutivel: c.dedutivel, tipo: regra ? x.tipo : c.tipo,
      descricao: !x.descricao || data.catalogo.some((o) => o.nome === x.descricao) ? c.nome : x.descricao }));
  };
  const pct = f.tipo === "percentual";
  const repete = ["mensal", "anual", "parcelada"].includes(f.tipo);
  const valor = numero(f.valor);
  const ok = f.categoria && f.descricao.trim() && valor > 0 && (!pct || valor <= 100);

  const salvar = async () => {
    const corpo: Record<string, unknown> = { descricao: f.descricao, categoria: f.categoria, valor, dedutivel: f.dedutivel, no_fluxo: f.fluxo };
    if (repete) corpo.dia = Number(f.dia) || 10;
    if (f.tipo === "parcelada") corpo.parcelas = Number(f.parcelas);
    if (f.tipo !== "avulsa") corpo.inicio = f.inicio;
    if (regra) {
      if (await act(() => api.put(`/custos/${regra.id}`, corpo), "Custo atualizado.") !== null) onClose();
      return;
    }
    Object.assign(corpo, { tipo: f.tipo }, f.tipo === "avulsa" ? { data: f.data, paga: f.paga } : { passados_pagos: repete && f.inicio < data.atual && f.passados });
    if (await act(() => api.post("/custos", corpo), "Custo registrado.") !== null) onClose();
  };
  const encerrar = async (ultimo: string) => {
    if (!(await confirmar({ titulo: `${nomeMes(ultimo, false).replace(/^./, (l) => l.toUpperCase())} foi o último mês de “${regra!.descricao}”?`,
      confirmar: "Encerrar o custo", cancelar: "Manter o custo",
      texto: `As contas depois de ${nomeMes(ultimo)} que ainda não foram pagas saem dos custos e do fluxo de caixa. As já pagas ficam no histórico.` }))) return;
    if (await act(() => api.post(`/custos/${regra!.id}/encerrar`, { ultimo_mes: ultimo }), "Custo encerrado.") !== null) onClose();
  };
  const apagar = async () => {
    if (!(await confirmar({ titulo: `Apagar “${regra!.descricao}” de vez?`, confirmar: "Apagar de vez", cancelar: "Manter o custo", perigo: true,
      texto: "Todas as contas dele saem, inclusive as já pagas, dos custos, do fluxo de caixa e do livro-caixa. Não dá para desfazer." }))) return;
    if (await act(() => api.del(`/custos/${regra!.id}`), "Custo apagado.") !== null) onClose();
  };

  return (
    <Drawer title={regra ? regra.descricao : "Novo custo"} onClose={onClose}
      sub={regra ? `${COMO[regra.tipo]}, desde ${nomeMes(regra.inicio)}. As mudanças valem para este mês e os próximos que ainda não foram pagos.` : "Qualquer gasto da clínica: fixo, anual, parcelado, por sessão ou uma porcentagem do que entra."}
      footer={<><button type="button" className="btn ghost" onClick={onClose}>Cancelar</button><button type="button" className="btn primary" disabled={!ok} onClick={salvar}>{regra ? "Salvar" : "Registrar custo"}</button></>}>
      <div className="form">
        {!regra && !inicial && (
          <div className="row wrap" style={{ gap: 6 }} aria-label="Atalhos">
            {RAPIDOS.slice(0, 8).map((k) => <button key={k} type="button" className={`btn sm ${f.categoria === k ? "primary" : ""}`} onClick={() => escolher(k)}>{cat(k)!.nome}</button>)}
          </div>
        )}
        <Field label="Categoria"><Categorias catalogo={data.catalogo} value={f.categoria} onChange={escolher} /></Field>
        <Field label="Descrição" hint="Como aparece na lista. Ex.: Aluguel da sala 3, Supervisão com a Ana."><input className="input" value={f.descricao} maxLength={120} onChange={(e) => set("descricao", e.target.value)} /></Field>
        {!regra && <Opcoes rotulo="Como se repete" opcoes={data.tipos.map((t) => [t.chave, t.nome] as const)} value={f.tipo} onChange={(v) => set("tipo", v)} />}
        <div className="two">
          <Field label={pct ? "Porcentagem (%)" : f.tipo === "parcelada" ? "Valor de cada parcela (R$)" : f.tipo === "por_sessao" ? "Valor por sessão (R$)" : "Valor (R$)"}
            hint={f.tipo === "mensal" ? "Muda todo mês? Use uma média e ajuste quando a conta chegar." : pct ? "Calculado sobre o que você recebe no mês." : f.tipo === "por_sessao" ? "Multiplicado pelas sessões feitas no mês." : undefined}>
            <input className="input" inputMode="decimal" value={f.valor} onChange={(e) => set("valor", e.target.value)} placeholder={pct ? "6" : "0,00"} aria-invalid={!!f.valor.trim() && Number.isNaN(valor)} />
            <Lido texto={f.valor} pct={pct} />
          </Field>
          {repete && <Field label="Dia do vencimento"><input className="input" inputMode="numeric" value={f.dia} onChange={(e) => set("dia", e.target.value.replace(/\D/g, "").slice(0, 2))} /></Field>}
          {f.tipo === "avulsa" && <Field label="Data"><input className="input" type="date" value={f.data} onChange={(e) => set("data", e.target.value)} /></Field>}
        </div>
        {f.tipo !== "avulsa" && (
          <div className="two">
            <Field label={f.tipo === "anual" ? "Mês em que vence" : f.tipo === "parcelada" ? "Primeira parcela" : "A partir de"}>
              <input className="input" type="month" value={f.inicio} onChange={(e) => set("inicio", e.target.value)} placeholder="AAAA-MM" />
            </Field>
            {f.tipo === "parcelada" && <Field label="Número de parcelas"><input className="input" inputMode="numeric" value={f.parcelas} onChange={(e) => set("parcelas", e.target.value.replace(/\D/g, "").slice(0, 3))} /></Field>}
          </div>
        )}
        {!regra && repete && f.inicio < data.atual && (
          <label className="row small" style={{ gap: 8 }}><input type="checkbox" checked={f.passados} onChange={(e) => set("passados", e.target.checked)} />As contas que já venceram foram pagas</label>
        )}
        {!regra && f.tipo === "avulsa" && (
          <label className="row small" style={{ gap: 8 }}><input type="checkbox" checked={f.paga} onChange={(e) => set("paga", e.target.checked)} />Já paguei</label>
        )}
        <label className="row small" style={{ gap: 8 }}><input type="checkbox" checked={f.dedutivel} onChange={(e) => set("dedutivel", e.target.checked)} />Dedutível no livro-caixa<Hint text={DEDUTIVEL} /></label>
        <label className="row small" style={{ gap: 8 }}><input type="checkbox" checked={f.fluxo} onChange={(e) => set("fluxo", e.target.checked)} />Lançar no fluxo de caixa<Hint text={FLUXO} /></label>
        {regra && regra.ativa && (
          <div className="col callout small" style={{ gap: 8 }}>
            <b>Parou de pagar?</b>
            <span>As contas depois do último mês somem; as já pagas ficam no histórico.</span>
            <div className="row wrap" style={{ gap: 6 }}>
              <button type="button" className="btn sm" onClick={() => encerrar(data.atual)}>{nomeMes(data.atual, false)} foi o último mês</button>
              <button type="button" className="btn sm" onClick={() => encerrar(somaMes(data.atual, -1))}>{nomeMes(somaMes(data.atual, -1), false)} foi o último</button>
            </div>
          </div>
        )}
        {regra && <button type="button" className="btn sm ghost danger" style={{ alignSelf: "flex-start" }} onClick={apagar}>Cadastrei errado: apagar de vez</button>}
      </div>
    </Drawer>
  );
}

/** One month's bill: its real value (the electricity bill), the day, paid or not; skipped for the month. */
function FormConta({ conta, catalogo, onClose }: { conta: ContaMes; catalogo: CategoriaCusto[]; onClose: () => void }) {
  const act = useAction();
  const toast = useToast();
  const confirmar = useConfirmar();
  const [f, setF] = useState({ descricao: conta.descricao, categoria: conta.categoria, valor: String(conta.valor).replace(".", ","), data: conta.data,
    paga: conta.paga, dedutivel: conta.dedutivel, no_fluxo: conta.no_fluxo !== false, comprovante: conta.comprovante ?? null });
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  const valor = numero(f.valor);
  const salvar = async () => {
    if (await act(() => api.put(`/despesas/${conta.id}`, { ...f, valor }), "Conta atualizada.") !== null) onClose();
  };
  // a month's bill from a rule is only skipped (it can come back); a one-off goes for good, so it asks first
  const remover = async () => {
    if (!conta.custo_id && !(await confirmar({ titulo: `Apagar “${conta.descricao}”?`, confirmar: "Apagar", cancelar: "Manter o gasto", perigo: true,
      texto: `${reais(conta.valor)}, de ${dm(conta.data)}. O gasto sai dos custos e do fluxo de caixa. Não dá para desfazer.` }))) return;
    if (await act(() => api.del(`/despesas/${conta.id}`)) === null) return;
    onClose();
    if (conta.custo_id) toast(`${conta.descricao}: tirada de ${nomeMes(conta.data.slice(0, 7), false)}.`, false,
      { rotulo: "Desfazer", fazer: () => act(() => api.put(`/despesas/${conta.id}`, { pulada: false }), "A conta voltou para o mês.") });
    else toast("Gasto apagado.");
  };
  return (
    <Drawer title={conta.descricao} sub={conta.custo_id ? `Conta de ${nomeMes(conta.data.slice(0, 7))}. Mudar aqui não muda os outros meses.` : "Gasto de uma vez só."} onClose={onClose}
      footer={<><button type="button" className="btn ghost" onClick={onClose}>Cancelar</button><button type="button" className="btn primary" disabled={!(valor > 0) || !f.descricao.trim()} onClick={salvar}>Salvar</button></>}>
      <div className="form">
        <Field label="Descrição"><input className="input" value={f.descricao} maxLength={120} onChange={(e) => set("descricao", e.target.value)} /></Field>
        {!conta.custo_id && <Field label="Categoria"><Categorias catalogo={catalogo} value={f.categoria} onChange={(v) => set("categoria", v)} /></Field>}
        <div className="two">
          <Field label="Valor (R$)"><input className="input" inputMode="decimal" value={f.valor} onChange={(e) => set("valor", e.target.value)} autoFocus aria-invalid={!!f.valor.trim() && Number.isNaN(valor)} /><Lido texto={f.valor} /></Field>
          <Field label="Data"><input className="input" type="date" value={f.data} onChange={(e) => set("data", e.target.value)} /></Field>
        </div>
        <label className="row small" style={{ gap: 8 }}><input type="checkbox" checked={f.paga} onChange={(e) => set("paga", e.target.checked)} />Paga</label>
        <label className="row small" style={{ gap: 8 }}><input type="checkbox" checked={f.dedutivel} onChange={(e) => set("dedutivel", e.target.checked)} />Dedutível no livro-caixa<Hint text={DEDUTIVEL} /></label>
        <label className="row small" style={{ gap: 8 }}><input type="checkbox" checked={f.no_fluxo} onChange={(e) => set("no_fluxo", e.target.checked)} />Lançar no fluxo de caixa<Hint text={FLUXO} /></label>
        <Comprovante value={f.comprovante} onChange={(v) => set("comprovante", v)} />
        <button type="button" className="btn sm ghost danger" style={{ alignSelf: "flex-start" }} onClick={remover}>{conta.custo_id ? "Não houve neste mês" : "Apagar este gasto"}</button>
      </div>
    </Drawer>
  );
}
