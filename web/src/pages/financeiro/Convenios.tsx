/** Convênios, a tab of the Financeiro: the plans the practice works with, and each month's billing: the sessions to send
 *  in a batch (with their guide numbers and a spreadsheet for the plan's portal), the ones waiting for payment, the
 *  payment with what the plan refused (glosas). */
import { useState } from "react";
import { ChevronLeft, ChevronRight, Download, Plus } from "lucide-react";
import { useApp } from "../../App";
import { api } from "../../lib/api";
import { dm, monthName, plural } from "../../lib/format";
import { onLink } from "../../lib/router";
import { Chip, Drawer, ErrorBox, Field, Loading, Vazio, useAction, useConfirmar, useData, useToast } from "../../components/ui";
import type { Convenio, ConvenioMes, Faturamento, LinhaConvenio } from "../../lib/types";
import { cobrarDoPaciente, Menu, numero, reais, Secao } from "./comum";

const somaMes = (m: string, n: number) => {
  const k = Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7)) - 1 + n;
  return `${Math.floor(k / 12)}-${String((k % 12) + 1).padStart(2, "0")}`;
};
const nomeMes = (m: string, ano = true) => `${monthName(Number(m.slice(5, 7)) - 1)}${ano ? ` de ${m.slice(0, 4)}` : ""}`;

export default function Convenios() {
  const { data: lista, error, reload } = useData<Convenio[]>("/convenios");
  const [editar, setEditar] = useState<Convenio | "novo" | null>(null);
  if (error) return <ErrorBox msg={error} retry={reload} />;
  if (!lista) return <Loading />;
  return (
    <>
      <Secao id="convenios" titulo="Convênios" sub="Os planos de saúde que você atende, o que pagam por sessão e em quanto tempo."
        acoes={lista.length > 0 && <button type="button" className="btn sm" onClick={() => setEditar("novo")}><Plus size={14} />Novo convênio</button>}>
        {lista.length === 0 ? (
          <Vazio compacto cena="chave-pix" titulo="Atende por convênio?" acao={<button type="button" className="btn primary" onClick={() => setEditar("novo")}><Plus size={15} />Cadastrar convênio</button>}>
            Cadastre o convênio e escolha ele no cadastro do paciente. As sessões saem com o valor e o prazo do plano, sem Pix para o paciente.
          </Vazio>
        ) : (
          <ul className="fin-convenios">
            {lista.map((c) => (
              <li key={c.id}>
                <button type="button" className="fin-convenio" onClick={() => setEditar(c)}>
                  <span className="col" style={{ gap: 2, minWidth: 0 }}>
                    <b>{c.nome}{!c.ativo && <Chip tone="outline">desativado</Chip>}</b>
                    <span className="tiny muted">{c.valor_sessao ? `${reais(c.valor_sessao)} por sessão` : "valor do paciente"}, paga em {plural(c.prazo_dias, "dia", "dias")}{c.retencao ? `, retém ${String(c.retencao).replace(".", ",")}%` : ""}</span>
                  </span>
                  <span className="col r" style={{ gap: 2 }}>
                    <span className="small">{plural(c.pacientes, "paciente", "pacientes")}</span>
                    {c.a_enviar > 0 && <span className="tiny" style={{ color: "var(--warn)" }}>{plural(c.a_enviar, "sessão a enviar", "sessões a enviar")}</span>}
                    {c.faltas > 0 && <span className="tiny" style={{ color: "var(--warn)" }}>{plural(c.faltas, "falta a resolver", "faltas a resolver")}</span>}
                    {c.atrasado > 0 && <span className="tiny" style={{ color: "var(--bad)" }}>{reais(c.atrasado)} em atraso</span>}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </Secao>
      {lista.length > 0 && <FaturamentoMes />}
      {editar && <FormConvenio c={editar === "novo" ? null : editar} onClose={() => setEditar(null)} />}
    </>
  );
}

function FormConvenio({ c, onClose }: { c: Convenio | null; onClose: () => void }) {
  const act = useAction();
  const confirmar = useConfirmar();
  const [f, setF] = useState({ nome: c?.nome ?? "", registro_ans: c?.registro_ans ?? "", cnpj: c?.cnpj_fmt || c?.cnpj || "", valor_sessao: c?.valor_sessao ? String(c.valor_sessao).replace(".", ",") : "",
    prazo_dias: String(c?.prazo_dias ?? 30), retencao: c?.retencao ? String(c.retencao).replace(".", ",") : "", observacao: c?.observacao ?? "", ativo: c?.ativo ?? true });
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  const valor = f.valor_sessao.trim() ? numero(f.valor_sessao) : 0, ret = f.retencao.trim() ? numero(f.retencao) : 0;
  const falta = !f.nome.trim() ? "Escreva o nome." : Number.isNaN(valor) || valor < 0 ? "Confira o valor por sessão." : !(Number(f.prazo_dias) >= 0 && Number(f.prazo_dias) <= 180) ? "Prazo: de 0 a 180 dias."
    : Number.isNaN(ret) || ret < 0 || ret > 100 ? "Retenção: de 0 a 100%." : "";
  const salvar = async () => {
    const body = { ...f, valor_sessao: valor, prazo_dias: Number(f.prazo_dias), retencao: ret };
    if (await act(() => (c ? api.put(`/convenios/${c.id}`, body) : api.post("/convenios", body)), c ? "Convênio atualizado." : "Convênio cadastrado.") !== null) onClose();
  };
  const apagar = async () => {
    if (!c || !(await confirmar({ titulo: `Apagar o convênio ${c.nome}?`, confirmar: "Apagar", cancelar: "Manter o convênio", perigo: true,
      texto: "Nenhum paciente está nele. O cadastro sai da lista; as sessões já faturadas continuam no histórico." }))) return;
    if (await act(() => api.del(`/convenios/${c.id}`), "Convênio apagado.") !== null) onClose();
  };
  return (
    <Drawer title={c ? c.nome : "Novo convênio"} sub={c ? "As mudanças valem para as próximas sessões marcadas." : "Depois, escolha o convênio no cadastro de cada paciente."} onClose={onClose}
      footer={<>{falta && <span className="small muted fin-falta" role="status">{falta}</span>}<button type="button" className="btn ghost" onClick={onClose}>Cancelar</button><button type="button" className="btn primary" disabled={!!falta} onClick={salvar}>{c ? "Salvar" : "Cadastrar convênio"}</button></>}>
      <div className="form">
        <Field label="Nome"><input className="input" value={f.nome} maxLength={80} onChange={(e) => set("nome", e.target.value)} autoFocus={!c} /></Field>
        <div className="two">
          <Field label="Registro na ANS (opcional)"><input className="input" inputMode="numeric" value={f.registro_ans} maxLength={6} onChange={(e) => set("registro_ans", e.target.value.replace(/\D/g, ""))} /></Field>
          <Field label="CNPJ (opcional)"><input className="input" inputMode="numeric" value={f.cnpj} maxLength={18} onChange={(e) => set("cnpj", e.target.value)} /></Field>
        </div>
        <div className="tres">
          <Field label="Paga por sessão (R$)"><input className="input" inputMode="decimal" value={f.valor_sessao} placeholder="0,00" onChange={(e) => set("valor_sessao", e.target.value)} /></Field>
          <Field label="Paga em (dias)"><input className="input" inputMode="numeric" value={f.prazo_dias} onChange={(e) => set("prazo_dias", e.target.value.replace(/\D/g, "").slice(0, 3))} /></Field>
          <Field label="Retenção (%, opcional)"><input className="input" inputMode="decimal" value={f.retencao} placeholder="0" onChange={(e) => set("retencao", e.target.value)} /></Field>
        </div>
        <p className="tiny muted">Sem valor por sessão, vale o valor do paciente. O prazo conta do dia da sessão e, depois do envio do lote, do dia do envio.</p>
        <Field label="Observação"><textarea className="input" rows={2} value={f.observacao} maxLength={500} onChange={(e) => set("observacao", e.target.value)} /></Field>
        {c && <label className="row small" style={{ gap: 8 }}><input type="checkbox" checked={f.ativo} onChange={(e) => set("ativo", e.target.checked)} />Atendo por este convênio</label>}
        {c && c.pacientes === 0 && <button type="button" className="btn sm ghost danger" style={{ alignSelf: "flex-start" }} onClick={apagar}>Apagar convênio</button>}
      </div>
    </Drawer>
  );
}

/* ---------------------------------------------------------------- a month's billing */
function FaturamentoMes() {
  const [escolhido, setMes] = useState<string | null>(null);
  const { data, error, reload } = useData<Faturamento>(escolhido ? `/convenios/faturamento?mes=${escolhido}` : "/convenios/faturamento", 0, true);
  if (error) return <ErrorBox msg={error} retry={reload} />;
  if (!data) return <Loading />;
  const mes = data.mes;
  const comAlgo = data.convenios.filter((c) => c.a_enviar.length + c.enviados.length + c.pagos.length + c.faltas.length + c.por_vir > 0);
  return (
    <Secao titulo={`Faturamento de ${nomeMes(mes, mes.slice(0, 4) !== data.atual.slice(0, 4))}`} sub="As sessões de cada convênio no mês da sessão: enviar o lote, esperar e registrar o pagamento."
      acoes={
        <div className="row" style={{ gap: 4 }} role="group" aria-label="Mês do faturamento">
          <button type="button" className="icon-btn" aria-label="Mês anterior" onClick={() => setMes(somaMes(mes, -1))}><ChevronLeft size={18} /></button>
          <button type="button" className="icon-btn" aria-label="Próximo mês" onClick={() => setMes(somaMes(mes, 1))}><ChevronRight size={18} /></button>
          {mes !== data.atual && <button type="button" className="btn sm ghost" onClick={() => setMes(data.atual)}>Este mês</button>}
        </div>
      }>
      {data.meses_pendentes.length > 0 && (
        <div className="row wrap small" style={{ gap: 6 }}>
          <span className="muted">Falta resolver em</span>
          {data.meses_pendentes.map((p) => (
            <button key={p.mes} type="button" className="chip-btn" onClick={() => setMes(p.mes)}>
              {nomeMes(p.mes, p.mes.slice(0, 4) !== data.atual.slice(0, 4))}: {[p.a_enviar && `${p.a_enviar} a enviar`, p.enviados && `${p.enviados} sem pagamento`,
                p.faltas && plural(p.faltas, "falta", "faltas")].filter(Boolean).join(", ")}
            </button>
          ))}
        </div>
      )}
      {comAlgo.length === 0 ? <p className="small muted">Nenhuma sessão de convênio em {nomeMes(mes, false)}.</p> : comAlgo.map((c) => <ConvenioDoMes key={`${mes}-${c.id}`} c={c} mes={mes} />)}
      {data.glosas_total > 0 && <p className="small"><b>Glosas de {nomeMes(mes, false)}:</b> {reais(data.glosas_total)}. Confira o motivo de cada uma e, se couber, peça revisão ao convênio.</p>}
      <p className="tiny muted">A planilha do lote traz data, paciente, carteirinha, guia e valor de cada sessão, para lançar no portal do convênio. O arquivo XML no padrão TISS, que cada operadora pede do seu jeito, ainda não sai daqui.</p>
    </Secao>
  );
}

function ConvenioDoMes({ c, mes }: { c: ConvenioMes; mes: string }) {
  const act = useAction();
  // every session goes in the batch unless unchecked (a new one, after a reload, comes checked too)
  const [fora, setFora] = useState<Set<number>>(() => new Set());
  const [pagar, setPagar] = useState(false);
  const lote = c.a_enviar.filter((x) => !fora.has(x.id));
  const marcadas = new Set(lote.map((x) => x.id));
  const alternar = (id: number) => setFora((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const enviar = () => act(() => api.post(`/convenios/${c.id}/lote`, { ids: lote.map((x) => x.id) }), `Lote de ${plural(lote.length, "sessão", "sessões")} marcado como enviado.`);
  return (
    <div className="fin-fat">
      <div className="fin-fat-h">
        <b>{c.nome}</b>
        <span className="small muted">
          {[c.a_enviar.length && `${c.a_enviar.length} a enviar`, c.enviados.length && `${c.enviados.length} aguardando`, c.pagos.length && `${c.pagos.length} pagas`, c.por_vir && `${c.por_vir} por acontecer`].filter(Boolean).join(", ")}
        </span>
        <a className="btn sm ghost" href={`/api/convenios/${c.id}/lote.csv?mes=${mes}`} download><Download size={14} />Planilha do lote</a>
      </div>
      {c.a_enviar.length > 0 && (
        <div className="col" style={{ gap: 8 }}>
          <h3 className="fin-sub">A enviar <span className="muted">{reais(c.total_a_enviar)}</span></h3>
          <TabelaSessoes linhas={c.a_enviar} marcadas={marcadas} alternar={alternar} guia />
          <div className="row wrap" style={{ gap: 8 }}>
            <button type="button" className="btn sm primary" disabled={!lote.length} onClick={enviar}>Marcar lote como enviado ({lote.length})</button>
          </div>
        </div>
      )}
      {c.enviados.length > 0 && (
        <div className="col" style={{ gap: 8 }}>
          <h3 className="fin-sub">Enviadas, aguardando pagamento <span className="muted">{reais(c.total_enviado)}</span></h3>
          <TabelaSessoes linhas={c.enviados} enviado />
          <div><button type="button" className="btn sm" onClick={() => setPagar(true)}>Registrar pagamento do convênio</button></div>
        </div>
      )}
      {c.faltas.length > 0 && (
        <div className="col" style={{ gap: 8 }}>
          <h3 className="fin-sub">Faltas e desmarcadas em cima da hora <span className="muted">o convênio não paga: cobre do paciente ou cancele</span></h3>
          <TabelaSessoes linhas={c.faltas} cancelar />
        </div>
      )}
      {c.pagos.length > 0 && (
        <p className="small"><b>Pagas:</b> {plural(c.pagos.length, "sessão", "sessões")}, {reais(c.total_pago)} recebidos
          {[c.total_glosa > 0 && `${reais(c.total_glosa)} de glosa`, c.total_retido > 0 && `${reais(c.total_retido)} retidos`].filter(Boolean).map((t) => `, ${t}`).join("")}.</p>
      )}
      {c.glosas.length > 0 && (
        <ul className="fin-glosas">
          {c.glosas.map((g) => <li key={g.id}><span>{dm(g.sessao_em ?? g.vencimento)} · {g.nome}</span><span className="muted">{g.glosa_motivo || "sem motivo anotado"}</span><b className="num">{reais(g.glosa ?? 0)}</b></li>)}
        </ul>
      )}
      {pagar && <PagamentoConvenio c={c} onClose={() => setPagar(false)} />}
    </div>
  );
}

function Guia({ x }: { x: LinhaConvenio }) {
  const act = useAction();
  const [v, setV] = useState(x.guia ?? "");
  const salvar = () => { if (v.trim() !== (x.guia ?? "")) act(() => api.patch(`/charges/${x.id}`, { guia: v.trim() }), "Guia guardada."); };
  return <input className="input fin-guia" value={v} maxLength={40} placeholder="nº da guia" aria-label={`Guia da sessão de ${x.nome} em ${dm(x.sessao_em ?? "")}`}
    onChange={(e) => setV(e.target.value)} onBlur={salvar} onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }} />;
}

function TabelaSessoes({ linhas, marcadas, alternar, guia, enviado, cancelar }: {
  linhas: LinhaConvenio[]; marcadas?: Set<number>; alternar?: (id: number) => void; guia?: boolean; enviado?: boolean; cancelar?: boolean;
}) {
  const act = useAction();
  const toast = useToast();
  const confirmar = useConfirmar();
  return (
    <table className="t fin-t">
      <thead><tr>{marcadas && <th><span className="sr-only">No lote</span></th>}<th>Sessão</th><th>Paciente</th><th>Carteirinha</th><th>Guia</th>{enviado && <th>Enviada</th>}<th className="r">Valor</th>{cancelar && <th />}</tr></thead>
      <tbody>
        {linhas.map((x) => (
          <tr key={x.id}>
            {marcadas && <td data-rotulo=""><input type="checkbox" checked={marcadas.has(x.id)} onChange={() => alternar?.(x.id)} aria-label={`Incluir a sessão de ${x.nome} em ${dm(x.sessao_em ?? "")} no lote`} /></td>}
            <td className="num" data-rotulo="Sessão">{dm(x.sessao_em ?? x.vencimento)}</td>
            <td data-rotulo="Paciente"><a href={`/pacientes/${x.patient_id}?aba=financeiro`} onClick={onLink(`/pacientes/${x.patient_id}?aba=financeiro`)} className="fin-link">{x.nome}</a></td>
            <td data-rotulo="Carteirinha">{x.carteirinha || <span className="muted">sem carteirinha</span>}</td>
            <td data-rotulo="Guia">{guia ? <Guia x={x} /> : x.guia || <span className="muted">sem guia</span>}</td>
            {enviado && <td className="num" data-rotulo="Enviada">{x.enviado_em ? dm(x.enviado_em) : ""}<span className="tiny muted"> paga até {dm(x.vencimento)}</span></td>}
            <td className="r num" data-rotulo="Valor">{reais(x.valor)}{cancelar && x.nota && <span className="tiny muted fin-sub-linha">{x.nota}</span>}</td>
            {cancelar && <td className="r" data-rotulo=""><span className="fin-acoes">
              <button type="button" className="btn sm" onClick={() => cobrarDoPaciente(act, confirmar, x)}>Cobrar do paciente</button>
              <Menu rotulo={`Mais ações: sessão de ${x.nome}`} itens={[{ texto: "Cancelar a cobrança", perigo: true, fazer: async () => {
                if (!(await confirmar({ titulo: "Cancelar a cobrança desta sessão?", confirmar: "Cancelar cobrança", cancelar: "Manter a cobrança", perigo: true,
                  texto: `Sessão de ${x.nome} em ${dm(x.sessao_em ?? "")}. Ninguém paga por ela: nem o convênio, nem o paciente.` }))) return;
                if (await act(() => api.post(`/charges/${x.id}/cancelar`, {})) !== null)
                  toast("Cobrança cancelada.", false, { rotulo: "Desfazer", fazer: () => act(() => api.post(`/charges/${x.id}/reabrir`, {}), "Cobrança reaberta.") });
              } }]} />
            </span></td>}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** The plan paid: the day, and per session what it refused and why. */
function PagamentoConvenio({ c, onClose }: { c: ConvenioMes; onClose: () => void }) {
  const { ov } = useApp();
  const act = useAction();
  const hoje = ov?.agora.slice(0, 10) ?? "";
  const [data, setData] = useState(hoje);
  const [itens, setItens] = useState(() => c.enviados.map((x) => ({ id: x.id, pago: true, glosa: "", motivo: "" })));
  const mudar = (i: number, k: "pago" | "glosa" | "motivo", v: string | boolean) => setItens((l) => l.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
  const escolhidos = itens.filter((x) => x.pago);
  const glosa = (x: (typeof itens)[number]) => (x.glosa.trim() ? numero(x.glosa) : 0);
  const erro = !data || data > hoje ? "Escolha um dia até hoje." : !escolhidos.length ? "Marque as sessões pagas."
    : escolhidos.some((x) => Number.isNaN(glosa(x)) || glosa(x) < 0 || glosa(x) > (c.enviados.find((s) => s.id === x.id)?.valor ?? 0)) ? "Confira as glosas."
    : escolhidos.some((x) => glosa(x) > 0 && !x.motivo.trim()) ? "Escreva o motivo de cada glosa." : "";
  // what reaches the bank: the plan's value less the glosa and what the plan keeps (its retention)
  const pago = escolhidos.map((x) => Math.max(0, (c.enviados.find((s) => s.id === x.id)?.valor ?? 0) - (glosa(x) || 0)));
  const retido = pago.reduce((t, v) => t + Math.round(v * (c.retencao || 0)) / 100, 0);
  const total = pago.reduce((t, v) => t + v, 0) - retido;
  const salvar = async () => {
    const body = { data, itens: escolhidos.map((x) => ({ id: x.id, glosa: glosa(x), motivo: x.motivo })) };
    if (await act(() => api.post(`/convenios/${c.id}/pagamento`, body), "Pagamento do convênio registrado.") !== null) onClose();
  };
  return (
    <Drawer title={`Pagamento de ${c.nome}`} sub="Marque as sessões que o convênio pagou. Se pagou menos em alguma, escreva a glosa e o motivo." onClose={onClose}
      footer={<>{erro && <span className="small muted fin-falta" role="status">{erro}</span>}
        <button type="button" className="btn ghost" onClick={onClose}>Cancelar</button><button type="button" className="btn primary" disabled={!!erro} onClick={salvar}>Registrar pagamento</button></>}>
      <div className="form">
        <Field label="Pago em"><input className="input" type="date" value={data} max={hoje} onChange={(e) => setData(e.target.value)} /></Field>
        <ul className="fin-pagto">
          {c.enviados.map((s, i) => (
            <li key={s.id}>
              <label className="row small" style={{ gap: 8 }}>
                <input type="checkbox" checked={itens[i].pago} onChange={(e) => mudar(i, "pago", e.target.checked)} />
                <span><b>{dm(s.sessao_em ?? s.vencimento)}</b> {s.nome}{s.guia ? `, guia ${s.guia}` : ""}</span>
                <b className="num" style={{ marginLeft: "auto" }}>{reais(s.valor)}</b>
              </label>
              {itens[i].pago && (
                <div className="two fin-glosa">
                  <label className="field"><span>Glosa (R$)</span><input className="input" inputMode="decimal" placeholder="0,00" aria-label={`Glosa da sessão de ${s.nome}`} value={itens[i].glosa} onChange={(e) => mudar(i, "glosa", e.target.value)} /></label>
                  <label className="field"><span>Motivo da glosa</span><input className="input" aria-label={`Motivo da glosa de ${s.nome}`} value={itens[i].motivo} maxLength={200} disabled={!(glosa(itens[i]) > 0)} onChange={(e) => mudar(i, "motivo", e.target.value)} /></label>
                </div>
              )}
            </li>
          ))}
        </ul>
        <p className="small" aria-live="polite">Total recebido: <b>{reais(total)}</b>{retido > 0 ? `, com ${reais(retido)} retidos pelo convênio` : ""}.</p>
      </div>
    </Drawer>
  );
}
