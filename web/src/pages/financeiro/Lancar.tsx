/** "Nova entrada" and "Nova saída" of the fluxo de caixa, and the change of an entry already made.
 *  A bill of the clinic becomes a cost (it shows in Custos too); the rest are lançamentos of the fluxo. Navid Medicina do
 *  Trabalho: the money comes from companies (the invoices, pages/oc/Faturamento.tsx, and what is typed here), never from
 *  a patient or a health plan, and the clinic is a company: no livro-caixa nor carnê-leão (comum.tsx names the
 *  categories in its words). */
import { useState } from "react";
import { api } from "../../lib/api";
import { onLink } from "../../lib/router";
import { Drawer, ErrorBox, Field, Loading, useAction, useConfirmar, useData } from "../../components/ui";
import { ConvenioRapido } from "../../components/Convenio";
import { cpfOk, digitos } from "../../components/CadastroCampos";
import type { CatalogoFinanceiro, FormaPg, Lancamento } from "../../lib/types";
import { camposRepeticao, CATEGORIA_FATURAS, catalogoCustos, Comprovante, entradasDaClinica, erroRepeticao, FORMAS, impostosDaClinica, nomeCategoria, numero, Opcoes, reais, Repeticao, repeticaoInicial,
  RETIRADA, tiposCusto, unidadeDo, type RepeticaoForm } from "./comum";

const ORIGEM_ENTRADA = [["paciente", "Paciente"], ["convenio", "Convênio"], ["externo", "Outra fonte"]] as const;
const ORIGEM_SAIDA = [["conta", "Conta da clínica"], ["imposto", "Imposto ou taxa"], ["retirada", RETIRADA], ["outro", "Outra saída"]] as const;
const DO_PACIENTE = ["Sessão avulsa", "Pacote de sessões", "Avaliação ou laudo", "Outro pagamento"];
type OrigemEntrada = (typeof ORIGEM_ENTRADA)[number][0];
type OrigemSaida = (typeof ORIGEM_SAIDA)[number][0];

function cnpjOk(s: string): boolean {
  const d = digitos(s);
  if (d.length !== 14 || /^(\d)\1{13}$/.test(d)) return false;
  const dv = (n: number) => { const p = n === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]; const r = p.reduce((t, x, i) => t + x * Number(d[i]), 0) % 11; return r < 2 ? 0 : 11 - r; };
  return dv(12) === Number(d[12]) && dv(13) === Number(d[13]);
}
const docOk = (s: string) => { const d = digitos(s); return !d || (d.length === 11 ? cpfOk(d) : d.length === 14 && cnpjOk(d)); };
/** The month before a day's: the usual competence of a tax paid that day (the DARF, the INSS and the DAS of a month fall due in the next). */
const mesAntes = (d: string) => { const y = Number(d.slice(0, 4)), m = Number(d.slice(5, 7)); return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`; };
const DICA_COMPETENCIA = "O mês a que o imposto se refere, como está na guia. Com ele, Tributos sabe qual vencimento ficou pago.";

function Repetir({ on, meses, set }: { on: boolean; meses: string; set: (on: boolean, meses: string) => void }) {
  return (
    <div className="row wrap" style={{ gap: 10 }}>
      <label className="row small" style={{ gap: 8 }}><input type="checkbox" checked={on} onChange={(e) => set(e.target.checked, meses)} />Repetir todo mês</label>
      {on && <label className="row small" style={{ gap: 6 }}>por<input className="input" style={{ width: 64 }} inputMode="numeric" value={meses} aria-label="Número de meses"
        onChange={(e) => set(true, e.target.value.replace(/\D/g, "").slice(0, 2))} />meses</label>}
    </div>
  );
}

/* ---------------------------------------------------------------- money coming in */
export function NovaEntrada({ hoje, onClose }: { hoje: string; onClose: () => void }) {
  const { data: cat, error, reload } = useData<CatalogoFinanceiro>("/financeiro/catalogo");
  const act = useAction();
  // a clinic's money comes from companies and others: never a patient's charge nor a health plan's (the choice is gone)
  const [origem] = useState<OrigemEntrada>("externo");
  const [f, setF] = useState({ patient_id: "", oque: DO_PACIENTE[0], convenio_id: "", categoria: CATEGORIA_FATURAS, pagador: "", pj: true, doc: "", retido: "",
    descricao: "", valor: "", data: hoje, recebido: true, forma: "pix" as FormaPg, repetir: false, meses: "12", observacao: "" });
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  const [novoConvenio, setNovoConvenio] = useState(false);
  if (error) return <Drawer title="Nova entrada" onClose={onClose}><ErrorBox msg={error} retry={reload} /></Drawer>;
  const valor = numero(f.valor), retido = f.retido.trim() ? numero(f.retido) : 0, meses = Number(f.meses);
  const falta = origem === "paciente" && !f.patient_id ? "Escolha o paciente."
    : origem === "convenio" && !f.convenio_id ? "Escolha o convênio."
    : !(valor > 0) ? "Escreva o valor."
    : !f.data ? "Escolha a data." : f.recebido && f.data > hoje ? "Recebido em: escolha um dia até hoje."
    : origem === "externo" && !docOk(f.doc) ? "Esse CPF ou CNPJ não confere."
    : origem === "externo" && digitos(f.doc).length === (f.pj ? 11 : 14) ? (f.pj ? "Para empresa, informe o CNPJ." : "Para pessoa física, informe o CPF.")
    : Number.isNaN(retido) || retido < 0 || retido > valor ? "O imposto retido precisa ser menor que o valor."
    : f.repetir && !(meses >= 2 && meses <= 24) ? "Repetir: de 2 a 24 meses." : "";
  const entradas = cat ? entradasDaClinica(cat.entradas) : [];
  const nomeCat = entradas.find((e) => e.chave === f.categoria)?.nome ?? "";
  const descricaoPadrao = origem === "paciente" ? f.oque : origem === "convenio" ? `Pagamento do convênio` : nomeCat;

  const salvar = async () => {
    const repetir = f.repetir ? meses : 1;
    const descricao = f.descricao.trim() || descricaoPadrao;
    if (origem === "paciente") {
      const body = { patient_id: Number(f.patient_id), descricao, valor, vencimento: f.data, pago: f.recebido, pago_em: f.recebido ? f.data : null, forma: f.recebido ? f.forma : "", repetir };
      if (await act(() => api.post("/charges", body), f.recebido ? "Recebimento registrado." : "Cobrança registrada.") !== null) onClose();
      return;
    }
    const body = { tipo: "entrada", origem, categoria: origem === "externo" ? f.categoria : origem, descricao, valor, data: f.data,
      pago_em: f.recebido ? f.data : null, convenio_id: origem === "convenio" ? Number(f.convenio_id) : null,
      pagador: origem === "externo" ? f.pagador : "", pagador_doc: origem === "externo" ? digitos(f.doc) : "", retido: origem === "externo" && f.pj ? retido : 0,
      ...(origem === "externo" ? { pagador_tipo: f.pj ? "pj" : "pf" } : {}),
      observacao: f.observacao, repetir };
    if (await act(() => api.post("/lancamentos", body), "Entrada registrada.") !== null) onClose();
  };

  return (
    <Drawer title="Nova entrada" onClose={onClose}
      footer={<>{falta && <span className="small muted fin-falta" role="status">{falta}</span>}<button type="button" className="btn ghost" onClick={onClose}>Cancelar</button><button type="button" className="btn primary" disabled={!!falta || !cat} onClick={salvar}>Registrar entrada</button></>}>
      {!cat ? <Loading /> : (
        <div className="form">
          {origem === "paciente" && (
            <div className="two">
              <Field label="Paciente">
                <select className="input" value={f.patient_id} onChange={(e) => set("patient_id", e.target.value)}>
                  <option value="">Escolha</option>
                  {cat.pacientes.map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}
                </select>
              </Field>
              <Field label="O que foi">
                <select className="input" value={f.oque} onChange={(e) => set("oque", e.target.value)}>{DO_PACIENTE.map((o) => <option key={o}>{o}</option>)}</select>
              </Field>
            </div>
          )}
          {origem === "paciente" && (f.oque === "Pacote de sessões" ? (
            // a package for sessions already on the agenda settles their charges there; here it would be charged twice
            <p className="small callout" role="note">Se as sessões do pacote já estão na agenda, registre em <b>Registrar pacote</b>, na página do paciente: ele quita as cobranças delas.
              Aqui, o pagamento entra à parte e as sessões continuam em aberto.
              {f.patient_id && <> <a href={`/pacientes/${f.patient_id}?aba=financeiro`} onClick={onLink(`/pacientes/${f.patient_id}?aba=financeiro`)}>Abrir a página do paciente</a></>}</p>
          ) : <p className="tiny muted">As sessões marcadas na agenda já viram cobrança sozinhas. Use aqui para o que ficou de fora delas.</p>)}
          {origem === "convenio" && (
            <>
              {cat.convenios.filter((c) => c.ativo).length > 0 && !novoConvenio ? (
                <Field label="Convênio">
                  <select className="input" value={f.convenio_id} onChange={(e) => e.target.value === "novo" ? setNovoConvenio(true) : set("convenio_id", e.target.value)}>
                    <option value="">Escolha</option>
                    {cat.convenios.filter((c) => c.ativo).map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
                    <option value="novo">Cadastrar outro convênio</option>
                  </select>
                </Field>
              ) : (
                <ConvenioRapido onCriado={(id) => { set("convenio_id", String(id)); setNovoConvenio(false); reload(); }} onCancelar={cat.convenios.some((c) => c.ativo) ? () => setNovoConvenio(false) : undefined} />
              )}
              <p className="tiny muted">As sessões dos pacientes de convênio entram sozinhas e o pagamento delas se registra em Cobrança, no faturamento. Use aqui para um valor fora delas.</p>
            </>
          )}
          {origem === "externo" && (
            <>
              {f.categoria === CATEGORIA_FATURAS && <p className="tiny muted" style={{ margin: 0 }}>As faturas do mês saem em Faturas das empresas, pelo contrato de cada empresa. Use aqui para um valor fora delas.</p>}
              <Field label="O que foi">
                <select className="input" value={f.categoria} onChange={(e) => set("categoria", e.target.value)}>{entradas.map((e) => <option key={e.chave} value={e.chave}>{e.nome}</option>)}</select>
              </Field>
              <Opcoes rotulo="Quem pagou" opcoes={[["pf", "Pessoa física"], ["pj", "Empresa"]] as const} value={f.pj ? "pj" : "pf"} onChange={(v) => set("pj", v === "pj")} />
              <div className="two">
                <Field label={f.pj ? "Nome da empresa" : "Nome"}><input className="input" value={f.pagador} maxLength={120} onChange={(e) => set("pagador", e.target.value)} /></Field>
                <Field label={f.pj ? "CNPJ (opcional)" : "CPF (opcional)"}><input className="input" inputMode="numeric" value={f.doc} maxLength={18} onChange={(e) => set("doc", e.target.value)} aria-invalid={!docOk(f.doc)} /></Field>
              </div>
              {f.pj && <Field label="Imposto retido pela empresa (R$, opcional)" hint="O que a empresa descontou de IR ou ISS. A entrada no caixa é o valor menos o retido."><input className="input" inputMode="decimal" value={f.retido} placeholder="0,00" onChange={(e) => set("retido", e.target.value)} /></Field>}
            </>
          )}
          <Field label="Descrição"><input className="input" value={f.descricao} maxLength={120} placeholder={descricaoPadrao} onChange={(e) => set("descricao", e.target.value)} /></Field>
          <div className="two">
            <Field label="Valor (R$)"><input className="input" inputMode="decimal" value={f.valor} placeholder="0,00" onChange={(e) => set("valor", e.target.value)} /></Field>
            <Field label={f.recebido ? "Recebido em" : "Previsto para"}><input className="input" type="date" value={f.data} max={f.recebido ? hoje : undefined} onChange={(e) => set("data", e.target.value)} /></Field>
          </div>
          <label className="row small" style={{ gap: 8 }}><input type="checkbox" checked={f.recebido} onChange={(e) => set("recebido", e.target.checked)} />Já recebi</label>
          {f.recebido && origem === "paciente" && <Opcoes rotulo="Como foi pago" opcoes={FORMAS} value={f.forma} onChange={(v) => set("forma", v)} />}
          <Repetir on={f.repetir} meses={f.meses} set={(on, m) => setF((x) => ({ ...x, repetir: on, meses: m }))} />
          {f.repetir && meses >= 2 && <p className="tiny muted">{f.recebido ? "A primeira fica como recebida; as outras ficam previstas, uma por mês." : "Uma por mês, todas previstas."}</p>}
          {origem !== "paciente" && <Field label="Observação"><textarea className="input" rows={2} value={f.observacao} maxLength={1000} onChange={(e) => set("observacao", e.target.value)} /></Field>}
        </div>
      )}
    </Drawer>
  );
}

/* ---------------------------------------------------------------- money going out */
export function NovaSaida({ hoje, onClose }: { hoje: string; onClose: () => void }) {
  const { data: cat, error, reload } = useData<CatalogoFinanceiro>("/financeiro/catalogo");
  const act = useAction();
  const [origem, setOrigem] = useState<OrigemSaida>("conta");
  const [rep, setRep] = useState<RepeticaoForm>(() => repeticaoInicial(hoje, "avulsa"));
  const setR = (m: Partial<RepeticaoForm>) => setRep((x) => ({ ...x, ...m }));
  const [f, setF] = useState({ categoria: "", imposto: "das", descricao: "", valor: "", data: hoje, pago: true, fluxo: true, dedutivel: null as boolean | null, repetir: false, meses: "12", observacao: "", comprovante: null as string | null,
    competencia: null as string | null });
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  if (error) return <Drawer title="Nova saída" onClose={onClose}><ErrorBox msg={error} retry={reload} /></Drawer>;
  const valor = numero(f.valor), meses = Number(f.meses);
  const conta = origem === "conta";
  const regra = conta && rep.tipo !== "avulsa";
  const u = unidadeDo(rep);
  const custos = cat ? catalogoCustos(cat.custos) : [], impostos = cat ? impostosDaClinica(cat.saidas.imposto) : [];
  const catCusto = custos.find((c) => c.chave === f.categoria);
  const catImposto = impostos.find((c) => c.chave === f.imposto);
  // a monthly tax says which month it pays; the ISS falls due in its own month in some cities, so it is not guessed
  const pedeMes = origem === "imposto" && !!catImposto?.competencia;
  const competencia = f.competencia ?? (f.imposto === "iss" || !f.data ? "" : mesAntes(f.data));
  const dedutivelPadrao = conta ? !!catCusto?.dedutivel : origem === "imposto" ? !!catImposto?.dedutivel : false;
  const dedutivel = f.dedutivel ?? dedutivelPadrao;
  const descricaoPadrao = conta ? catCusto?.nome ?? "" : origem === "imposto" ? catImposto?.nome ?? "" : origem === "retirada" ? RETIRADA : "Outra saída";
  const falta = conta && !f.categoria ? "Escolha a categoria." : !(valor > 0) ? "Escreva o valor."
    : !regra && !f.data ? "Escolha a data." : !regra && f.pago && f.data > hoje ? "Pago em: escolha um dia até hoje."
    : regra && erroRepeticao(rep) ? erroRepeticao(rep)
    : !conta && f.repetir && !(meses >= 2 && meses <= 24) ? "Repetir: de 2 a 24 meses." : "";

  const salvar = async () => {
    const descricao = f.descricao.trim() || descricaoPadrao;
    if (conta) {
      const body: Record<string, unknown> = { descricao, categoria: f.categoria, tipo: rep.tipo, valor, dedutivel, no_fluxo: f.fluxo };
      if (regra) Object.assign(body, camposRepeticao(rep), { passados_pagos: u === "mes" ? rep.inicio < hoje.slice(0, 7) : rep.inicioDia < hoje });
      else Object.assign(body, { data: f.data, paga: f.pago, paga_em: f.pago ? f.data : null, comprovante: f.comprovante });
      if (await act(() => api.post("/custos", body), "Conta registrada. Ela aparece também em Custos.") !== null) onClose();
      return;
    }
    const body = { tipo: "saida", origem, categoria: origem === "imposto" ? f.imposto : origem, descricao, valor, data: f.data, pago_em: f.pago ? f.data : null,
      dedutivel, observacao: f.observacao, repetir: f.repetir ? meses : 1, comprovante: f.comprovante, competencia: pedeMes ? competencia : "" };
    if (await act(() => api.post("/lancamentos", body), "Saída registrada.") !== null) onClose();
  };
  const grupos = [...new Set(custos.map((c) => c.grupo))];

  return (
    <Drawer title="Nova saída" onClose={onClose}
      footer={<>{falta && <span className="small muted fin-falta" role="status">{falta}</span>}<button type="button" className="btn ghost" onClick={onClose}>Cancelar</button><button type="button" className="btn primary" disabled={!!falta || !cat} onClick={salvar}>Registrar saída</button></>}>
      {!cat ? <Loading /> : (
        <div className="form">
          <Opcoes rotulo="Que saída é essa?" opcoes={ORIGEM_SAIDA} value={origem} onChange={(v) => { setOrigem(v); set("dedutivel", null); }} />
          {conta && (
            <>
              <Field label="Categoria">
                <select className="input" value={f.categoria} onChange={(e) => {
                  const c = custos.find((x) => x.chave === e.target.value);
                  setF((x) => ({ ...x, categoria: e.target.value, dedutivel: null }));
                  setR({ tipo: c && tiposCusto(cat.tipos_custo).some((t) => t.chave === c.tipo) ? c.tipo : "avulsa" });
                }}>
                  <option value="" disabled>Escolha</option>
                  {grupos.map((g) => <optgroup key={g} label={g}>{custos.filter((c) => c.grupo === g).map((c) => <option key={c.chave} value={c.chave}>{c.nome}</option>)}</optgroup>)}
                </select>
              </Field>
              <Repeticao f={rep} set={setR} tipos={tiposCusto(cat.tipos_custo)} />
            </>
          )}
          {origem === "imposto" && (
            <div className={pedeMes ? "two" : undefined}>
              <Field label="Qual">
                <select className="input" value={f.imposto} onChange={(e) => setF((x) => ({ ...x, imposto: e.target.value, dedutivel: null, competencia: null }))}>{impostos.map((c) => <option key={c.chave} value={c.chave}>{c.nome}</option>)}</select>
              </Field>
              {pedeMes && <Field label="Mês de competência" hint={DICA_COMPETENCIA}><input className="input" type="month" value={competencia} onChange={(e) => set("competencia", e.target.value)} /></Field>}
            </div>
          )}
          <Field label="Descrição"><input className="input" value={f.descricao} maxLength={120} placeholder={descricaoPadrao || "Ex.: conta de luz de outubro"} onChange={(e) => set("descricao", e.target.value)} /></Field>
          <div className="two">
            <Field label={rep.tipo === "parcelada" && regra ? "Valor de cada parcela (R$)" : regra ? "Valor de cada vez (R$)" : "Valor (R$)"}><input className="input" inputMode="decimal" value={f.valor} placeholder="0,00" onChange={(e) => set("valor", e.target.value)} /></Field>
            {!regra && <Field label={f.pago ? "Pago em" : "Vence em"}><input className="input" type="date" value={f.data} max={f.pago ? hoje : undefined} onChange={(e) => set("data", e.target.value)} /></Field>}
          </div>
          {!regra && <label className="row small" style={{ gap: 8 }}><input type="checkbox" checked={f.pago} onChange={(e) => set("pago", e.target.checked)} />Já está pago</label>}
          {!conta && <Repetir on={f.repetir} meses={f.meses} set={(on, m) => setF((x) => ({ ...x, repetir: on, meses: m }))} />}
          {/* the livro-caixa is an individual's (carnê-leão): a clinic's costs are not deducted that way, the category's default goes as it is */}
          {conta && <label className="row small" style={{ gap: 8 }}><input type="checkbox" checked={f.fluxo} onChange={(e) => set("fluxo", e.target.checked)} />Lançar no fluxo de caixa</label>}
          {conta && !f.fluxo && <p className="tiny muted">Fica em Custos, mas o fluxo de caixa não conta. Serve para o que você paga de uma conta pessoal, por exemplo.</p>}
          {!regra && <Comprovante value={f.comprovante} onChange={(v) => set("comprovante", v)} />}
          {!conta && <Field label="Observação"><textarea className="input" rows={2} value={f.observacao} maxLength={1000} onChange={(e) => set("observacao", e.target.value)} /></Field>}
          {regra && <p className="tiny muted">Entra sozinha em Custos, no fluxo de caixa e na agenda a cada vez que vence. Quando o valor mudar, ajuste a conta em Custos.</p>}
        </div>
      )}
    </Drawer>
  );
}

/* ---------------------------------------------------------------- changing an entry */
export function EditarLancamento({ id, hoje, onClose }: { id: number; hoje: string; onClose: () => void }) {
  const { data: l, error, reload } = useData<Lancamento>(`/lancamentos/${id}`);
  if (error) return <Drawer title="Lançamento" onClose={onClose}><ErrorBox msg={error} retry={reload} /></Drawer>;
  if (!l) return <Drawer title="Lançamento" onClose={onClose}><Loading /></Drawer>;
  return <FormLancamento key={l.id} l={l} hoje={hoje} onClose={onClose} />;
}

function FormLancamento({ l, hoje, onClose }: { l: Lancamento; hoje: string; onClose: () => void }) {
  const act = useAction();
  const confirmar = useConfirmar();
  const entrada = l.tipo === "entrada";
  const [f, setF] = useState({ descricao: l.descricao, valor: String(l.valor).replace(".", ","), data: l.data, pago: !!l.pago_em, pago_em: l.pago_em ?? hoje,
    pagador: l.pagador, doc: l.pagador_doc_fmt || l.pagador_doc, retido: l.retido ? String(l.retido).replace(".", ",") : "", dedutivel: l.dedutivel,
    pj: l.pagador_tipo === "pj" || digitos(l.pagador_doc).length === 14 || l.retido > 0,
    observacao: l.observacao, comprovante: l.comprovante, competencia: l.competencia });
  const [escopo, setEscopo] = useState<"este" | "proximos">("este");
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  const externo = entrada && l.origem === "externo";
  const valor = numero(f.valor), retido = (!externo || f.pj) && f.retido.trim() ? numero(f.retido) : 0;  // a person withholds nothing
  const falta = !(valor > 0) ? "Escreva o valor." : !f.data ? "Escolha a data." : f.pago && (!f.pago_em || f.pago_em > hoje) ? "Escolha um dia até hoje."
    : entrada && !docOk(f.doc) ? "Esse CPF ou CNPJ não confere."
    : externo && digitos(f.doc).length === (f.pj ? 11 : 14) ? (f.pj ? "Para empresa, informe o CNPJ." : "Para pessoa física, informe o CPF.")
    : Number.isNaN(retido) || retido < 0 || retido > valor ? "O imposto retido precisa ser menor que o valor." : "";
  const serie = l.na_serie > 1 && l.depois > 0;
  const salvar = async () => {
    const body = { descricao: f.descricao, valor, data: f.data, pago_em: f.pago ? f.pago_em : null, observacao: f.observacao, comprovante: f.comprovante,
      ...(entrada ? { pagador: f.pagador, pagador_doc: digitos(f.doc), retido, ...(externo ? { pagador_tipo: f.pj ? "pj" : "pf" } : {}) } : { dedutivel: f.dedutivel }),
      ...(l.pede_competencia ? { competencia: f.competencia } : {}) };
    if (await act(() => api.put(`/lancamentos/${l.id}?escopo=${escopo}`, body), "Lançamento atualizado.") !== null) onClose();
  };
  const apagar = async () => {
    const msg = escopo === "proximos" ? `Apagar “${l.descricao}” e os ${l.depois} seguintes que não foram pagos?` : `Apagar “${l.descricao}”?`;
    if (!(await confirmar({ titulo: msg, confirmar: "Apagar", cancelar: "Manter o lançamento", perigo: true, texto: "Sai do fluxo de caixa. Não dá para desfazer." }))) return;
    if (await act(() => api.del(`/lancamentos/${l.id}?escopo=${escopo}`), "Lançamento apagado.") !== null) onClose();
  };
  return (
    <Drawer title={l.descricao} sub={`${entrada ? "Entrada" : "Saída"}: ${nomeCategoria(l)}${l.na_serie > 1 ? `, uma de ${l.na_serie} que se repetem todo mês` : ""}`} onClose={onClose}
      footer={<>{falta && <span className="small muted fin-falta" role="status">{falta}</span>}<button type="button" className="btn ghost" onClick={onClose}>Cancelar</button><button type="button" className="btn primary" disabled={!!falta} onClick={salvar}>Salvar</button></>}>
      <div className="form">
        <Field label="Descrição"><input className="input" value={f.descricao} maxLength={120} onChange={(e) => set("descricao", e.target.value)} /></Field>
        <div className="two">
          <Field label="Valor (R$)"><input className="input" inputMode="decimal" value={f.valor} onChange={(e) => set("valor", e.target.value)} /></Field>
          <Field label={entrada ? "Previsto para" : "Vence em"}><input className="input" type="date" value={f.data} onChange={(e) => set("data", e.target.value)} /></Field>
        </div>
        {l.pede_competencia && <Field label="Mês de competência" hint={DICA_COMPETENCIA}><input className="input" type="month" value={f.competencia} onChange={(e) => set("competencia", e.target.value)} /></Field>}
        <div className="row wrap" style={{ gap: 12 }}>
          <label className="row small" style={{ gap: 8 }}><input type="checkbox" checked={f.pago} onChange={(e) => set("pago", e.target.checked)} />{entrada ? "Recebido" : "Pago"}</label>
          {f.pago && <input className="input" type="date" style={{ width: "auto" }} value={f.pago_em} max={hoje} aria-label={entrada ? "Recebido em" : "Pago em"} onChange={(e) => set("pago_em", e.target.value)} />}
        </div>
        {externo && (
          <>
            <Opcoes rotulo="Quem pagou" opcoes={[["pf", "Pessoa física"], ["pj", "Empresa"]] as const} value={f.pj ? "pj" : "pf"} onChange={(v) => set("pj", v === "pj")} />
            <div className="two">
              <Field label={f.pj ? "Nome da empresa" : "Nome"}><input className="input" value={f.pagador} maxLength={120} onChange={(e) => set("pagador", e.target.value)} /></Field>
              <Field label={f.pj ? "CNPJ (opcional)" : "CPF (opcional)"}><input className="input" inputMode="numeric" value={f.doc} maxLength={18} onChange={(e) => set("doc", e.target.value)} aria-invalid={!docOk(f.doc)} /></Field>
            </div>
            {f.pj && <Field label="Imposto retido pela empresa (R$, opcional)"><input className="input" inputMode="decimal" value={f.retido} placeholder="0,00" onChange={(e) => set("retido", e.target.value)} /></Field>}
          </>
        )}
        {!entrada && <Comprovante value={f.comprovante} onChange={(v) => set("comprovante", v)} />}
        <Field label="Observação"><textarea className="input" rows={2} value={f.observacao} maxLength={1000} onChange={(e) => set("observacao", e.target.value)} /></Field>
        {serie && (
          <Opcoes rotulo="Mudar ou apagar" opcoes={[["este", "Só este"], ["proximos", `Este e os próximos (${l.depois})`]] as const} value={escopo} onChange={setEscopo} />
        )}
        <button type="button" className="btn sm ghost danger" style={{ alignSelf: "flex-start" }} onClick={apagar}>{escopo === "proximos" ? "Apagar este e os próximos" : "Apagar este lançamento"}</button>
        <p className="tiny muted">Valor movimentado: {reais(entrada ? valor - (retido || 0) : valor || 0)}.</p>
      </div>
    </Drawer>
  );
}

/* ---------------------------------------------------------------- the balance to start from */
export function SaldoInicial({ atual, hoje, onClose }: { atual: { valor: number; em: string } | null; hoje: string; onClose: () => void }) {
  const act = useAction();
  const [valor, setValor] = useState(atual ? String(atual.valor).replace(".", ",") : "");
  const [em, setEm] = useState(atual?.em ?? `${hoje.slice(0, 8)}01`);
  const v = numero(valor);
  const salvar = async () => { if (await act(() => api.put("/fluxo/saldo-inicial", { valor: v, em }), "Saldo guardado.") !== null) onClose(); };
  const esquecer = async () => { if (await act(() => api.put("/fluxo/saldo-inicial", { valor: null }), "Saldo apagado.") !== null) onClose(); };
  return (
    <Drawer title="Quanto havia em caixa" sub="Informe uma vez. Daí em diante o fluxo mostra o saldo de cada dia." onClose={onClose}
      footer={<><button type="button" className="btn ghost" onClick={onClose}>Cancelar</button><button type="button" className="btn primary" disabled={Number.isNaN(v) || !em || em > hoje} onClick={salvar}>Salvar saldo</button></>}>
      <div className="form">
        <div className="two">
          <Field label="No começo do dia"><input className="input" type="date" value={em} max={hoje} onChange={(e) => setEm(e.target.value)} /></Field>
          <Field label="Havia em caixa (R$)"><input className="input" inputMode="decimal" value={valor} placeholder="0,00" onChange={(e) => setValor(e.target.value)} autoFocus /></Field>
        </div>
        <p className="small muted">Some o que a clínica tinha na conta e em dinheiro nesse dia, antes do que entrou e saiu nele. Um extrato do banco ajuda.</p>
        {atual && <button type="button" className="btn sm ghost danger" style={{ alignSelf: "flex-start" }} onClick={esquecer}>Apagar o saldo informado</button>}
      </div>
    </Drawer>
  );
}
