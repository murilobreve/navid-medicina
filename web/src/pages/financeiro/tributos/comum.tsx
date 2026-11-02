import { useEffect, useId, useRef, useState } from "react";
import { Check } from "lucide-react";
import { api } from "../../../lib/api";
import { DIAS, MESES_LONGOS, parse } from "../../../lib/format";
import { onLink } from "../../../lib/router";
import { Chip, Drawer, Field, Loading, useAction, useData } from "../../../components/ui";
import type { PerfilFiscal, PerfilFiscalResposta, PerfilFiscalTipo, TipoVencimento, Vencimento } from "../../../lib/types";
import { numero, reais } from "../comum";
import { AjudaTrib } from "./ajudas";

export const SECOES = [
  ["resumo", "Resumo"], ["carne-leao", "Carnê-Leão e livro-caixa"], ["simulador", "Simulador"],
  ["calendario", "Prazos de impostos"], ["contador", "Para o contador"], ["entenda", "Entenda os tributos"],
] as const;
export type Secao = (typeof SECOES)[number][0];
/** Navid Medicina do Trabalho: the clinic is a company. The Carnê-Leão (an individual's) and the explainer written for
 *  psychologists (Entenda.tsx) stay in the code and out of the menu: an old link to them opens the summary. */
export const SECOES_VISIVEIS = SECOES.filter(([k]) => k !== "carne-leao" && k !== "entenda");
/** The fiscal profile of an individual (CPF): the server's default, never a clinic's. */
export const ePf = (f: Pick<PerfilFiscal, "perfil">) => f.perfil === "pf" || f.perfil === "pf_2027";

/** While the profile is still the server's default (an individual, CPF): what the clinic chooses, before any number
 *  is worked out with an individual's rules. */
export function RegimePendente() {
  const [aberto, setAberto] = useState(false);
  return (
    <section className="card col" style={{ gap: 10 }} aria-labelledby="trib-regime-t">
      <span className="small muted">O perfil fiscal da clínica</span>
      <h2 className="h3" id="trib-regime-t">Escolha o regime da empresa</h2>
      <p className="small" style={{ margin: 0 }}>A clínica de medicina do trabalho fatura as empresas como pessoa jurídica (CNPJ), no Simples Nacional ou no Lucro Presumido. Com o regime, o CNPJ e a cidade, o Navid estima os impostos do mês e mostra os prazos.</p>
      <p className="tiny muted" style={{ margin: 0 }}>Não sabe o regime? O contador sabe, ou consulte o CNPJ no Portal do Simples Nacional, em Consulta Optantes.</p>
      <div><button type="button" className="btn primary" onClick={() => setAberto(true)}>Escolher o regime</button></div>
      {aberto && <PerfilFiscalDrawer onClose={() => setAberto(false)} />}
    </section>
  );
}
/** A section of Impostos; the Receita Saúde is a Financeiro tab of its own. */
export const linkSecao = (s: Secao | "receita") => (s === "receita" ? "/financeiro?aba=receita" : `/financeiro?aba=tributos${s === "resumo" ? "" : `&secao=${s}`}`);

/** Money always with cents, as in the whole Financeiro. */
export const brl = reais;
/** 0.0368 -> "3,68%" */
export const pct = (v: number, casas = 2) => `${(v * 100).toLocaleString("pt-BR", { maximumFractionDigits: casas })}%`;
export const mesNome = (m: string) => MESES_LONGOS[Number(m.slice(5, 7)) - 1];
export const mesAno = (m: string, ref?: string) => `${mesNome(m)}${!ref || m.slice(0, 4) !== ref.slice(0, 4) ? ` de ${m.slice(0, 4)}` : ""}`;
export const dataBr = (s: string) => `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}`;
export const diaMes = (s: string) => `${Number(s.slice(8, 10))} de ${MESES_LONGOS[Number(s.slice(5, 7)) - 1]}`;

/** Whole days from today to a date, by the server's clock. */
export function dias(data: string, hoje: string): number {
  return Math.round((parse(data.slice(0, 10)).getTime() - parse(hoje.slice(0, 10)).getTime()) / 86400000);
}
/** "hoje", "amanhã", "em 12 dias", "ontem", "há 3 dias": always worked out, never written by hand. */
export function quando(data: string, hoje: string): string {
  const n = dias(data, hoje);
  if (n === 0) return "hoje";
  if (n === 1) return "amanhã";
  if (n === -1) return "ontem";
  return n > 0 ? `em ${n} dias` : `há ${-n} dias`;
}
/** "daqui a 12 dias" / "foi há 3 dias" / "é hoje", for the dates inside the text. */
export function daqui(data: string, hoje: string): string {
  const n = dias(data, hoje);
  if (n === 0) return "é hoje";
  if (n === 1) return "é amanhã";
  return n > 0 ? `daqui a ${n} dias` : n === -1 ? "foi ontem" : `foi há ${-n} dias`;
}

export const TIPO: Record<TipoVencimento, string> = {
  darf: "DARF", inss: "INSS", das: "DAS", iss: "ISS", dmed: "DMED", irpf: "Declaração", reforma: "Reforma", receita_saude: "Receita Saúde",
};

const escrito = (v: number | "", pct: boolean) =>
  v === "" || Number.isNaN(v) ? "" : v.toLocaleString("pt-BR", { minimumFractionDigits: pct ? 0 : 2, maximumFractionDigits: 2 });
/** A money (or rate) field read the Brazilian way ("2.500", "12.500,00", "R$ 1.234,56"): what is typed stays as typed
 *  while typing, and turns into "2.500,00" on leaving it. Something that is not a number, or out of its range, says so
 *  under the field and reaches the screen as NaN, so the screen can hold the save; never as 0 or a cut value. */
export function Dinheiro({ valor, onChange, id, min, max, sufixo, label }: {
  valor: number | ""; onChange: (v: number | "") => void; id?: string; min?: number; max?: number; sufixo?: string; label?: string;
}) {
  const pct = sufixo === "%";
  const [txt, setTxt] = useState(() => escrito(valor, pct));
  const foco = useRef(false);
  const erroId = useId();
  useEffect(() => { if (!foco.current && !(Number.isNaN(valor) && txt)) setTxt(escrito(valor, pct)); }, [valor]);  // eslint-disable-line react-hooks/exhaustive-deps
  const v = txt.trim() ? numero(txt) : "";
  const fmt = (n: number) => (pct ? `${n.toLocaleString("pt-BR")}%` : brl(n));
  const erro = v === "" ? "" : Number.isNaN(v) ? `Escreva só o número, como ${pct ? "2,5" : "2.500,00"}.`
    : (min != null && v < min) || (max != null && v > max) ? `Use um valor ${min != null && max != null ? `entre ${fmt(min)} e ${fmt(max)}` : min != null ? `a partir de ${fmt(min)}` : `até ${fmt(max!)}`}.` : "";
  return (
    <span className="trib-num-campo">
      <span className={`trib-num ${sufixo ? "suf" : ""}`}>
        {!sufixo && <i aria-hidden>R$</i>}
        <input id={id} className="input num" type="text" inputMode="decimal" autoComplete="off" value={txt} aria-label={label}
          aria-invalid={!!erro} aria-describedby={erro ? erroId : undefined}
          onFocus={() => { foco.current = true; }}
          onBlur={() => { foco.current = false; if (typeof v === "number" && !Number.isNaN(v)) setTxt(escrito(v, pct)); }}
          onChange={(e) => { setTxt(e.target.value); onChange(e.target.value.trim() ? numero(e.target.value) : ""); }} />
        {sufixo && <i aria-hidden className="suf">{sufixo}</i>}
      </span>
      {erro && <span id={erroId} className="fin-lido erro" role="alert">{erro}</span>}
    </span>
  );
}

/** One line of the fiscal profile: "Empresa no Simples Nacional, Campinas/SP, ISS de 2%, pró-labore e salários de R$ 5.000,00". */
export function descricaoPerfil(f: PerfilFiscal, nomes?: Record<PerfilFiscalTipo, string>): string[] {
  const pf = f.perfil === "pf" || f.perfil === "pf_2027";
  const out = [nomes?.[f.perfil] ?? (pf ? "Pessoa física (CPF)" : f.perfil === "simples" ? "Empresa no Simples Nacional" : "Empresa no Lucro Presumido")];
  if (f.municipio) out.push(`${f.municipio}${f.uf ? `/${f.uf}` : ""}`);
  out.push(f.iss.modo === "isento" ? "ISS isento" : f.iss.modo === "fixo" ? `ISS fixo de ${brl(f.iss.valor)} por ${f.iss.periodo === "ano" ? "ano" : "mês"}`
    : `ISS de ${f.iss.valor.toLocaleString("pt-BR")}%`);
  if (pf) {
    out.push(f.inss.plano === "nenhum" ? "sem INSS de autônomo" : f.inss.plano === "11" ? "INSS de 11% do mínimo" : `INSS de 20% sobre ${brl(f.inss.base)}`);
    out.push(f.desconto === "auto" ? "dedução automática" : f.desconto === "livro_caixa" ? "dedução pelo livro-caixa" : "desconto simplificado");
  } else if (f.folha_mensal > 0) out.push(`pró-labore e salários de ${brl(f.folha_mensal)}`);
  return out;
}

/** "O perfil fiscal da clínica": a few plain questions, saved in the clinic's profile. Navid Medicina do Trabalho: the
 *  clinic is a company, so the regime comes first and an individual's profile (the server's default) opens as the
 *  Simples Nacional; the individual's questions stay below for a profile already saved that way. */
export function PerfilFiscalDrawer({ onClose }: { onClose: () => void }) {
  const { data } = useData<PerfilFiscalResposta>("/tributos/perfil");
  const act = useAction();
  const [f, setF] = useState<PerfilFiscal | null>(null);
  const [cnpj, setCnpj] = useState("");
  useEffect(() => { if (data && !f) { setF(ePf(data.perfil) ? { ...data.perfil, perfil: "simples" } : data.perfil); setCnpj(data.cnpj_formatado); } }, [data, f]);
  if (!data || !f) return <Drawer title="O perfil fiscal da clínica" onClose={onClose}><Loading /></Drawer>;
  const pf = f.perfil === "pf" || f.perfil === "pf_2027";
  const set = <K extends keyof PerfilFiscal>(k: K, v: PerfilFiscal[K]) => setF({ ...f, [k]: v });
  const invalido = [f.folha_mensal, f.iss.valor, f.inss.base].some((v) => Number.isNaN(v));
  const salvar = async () => {
    if (await act(() => api.put("/tributos/perfil", { ...f, cnpj }), "Perfil fiscal salvo.")) onClose();
  };
  const opcoes = <T extends string>(nome: string, atual: T, lista: [T, string][], mudar: (v: T) => void) => (
    <div className="toggle-row" role="radiogroup" aria-label={nome}>
      {lista.map(([k, l]) => (
        <button key={k} type="button" role="radio" aria-checked={atual === k} className={`opt ${atual === k ? "on" : ""}`} onClick={() => mudar(k)}>{l}</button>
      ))}
    </div>
  );
  return (
    <Drawer title="O perfil fiscal da clínica" sub="Com ele as contas e o calendário de impostos seguem o caso da clínica." onClose={onClose}
      footer={<><button type="button" className="btn ghost" onClick={onClose}>Cancelar</button><button type="button" className="btn primary" disabled={invalido} onClick={salvar}>Salvar</button></>}>
      <div className="form">
        {pf ? (
          <label className="row trib-check-l">
            <input type="checkbox" checked={f.perfil === "pf_2027"} onChange={(e) => set("perfil", e.target.checked ? "pf_2027" : "pf")} />
            <span>Incluir a CBS e o IBS a partir de 2027, como pessoa física contribuinte</span><AjudaTrib k="pf_2027" />
          </label>
        ) : (
          <>
            <fieldset className="field trib-fs">
              <legend className="com-ajuda">Qual o regime da empresa?<AjudaTrib k="regime" /></legend>
              {opcoes("Regime", f.perfil as "simples" | "presumido", [["simples", "Simples Nacional"], ["presumido", "Lucro Presumido"]], (v) => set("perfil", v))}
            </fieldset>
            <Field label="CNPJ" ajuda={<AjudaTrib k="cnpj" />}><input className="input" value={cnpj} onChange={(e) => setCnpj(e.target.value.toUpperCase())} placeholder="00.000.000/0000-00" autoComplete="off" /></Field>
            <Field label="Pró-labore e salários por mês" hint="Entra no Fator R do Simples e no INSS da empresa." ajuda={<AjudaTrib k="folha" />}>
              <Dinheiro valor={f.folha_mensal} onChange={(v) => set("folha_mensal", v === "" ? 0 : v)} min={0} label="Pró-labore e salários por mês" />
            </Field>
            {f.perfil === "simples" && (
              <fieldset className="field trib-fs">
                <legend className="com-ajuda">Em 2027, IBS e CBS da empresa<AjudaTrib k="simples_das" /></legend>
                {opcoes("IBS e CBS em 2027", f.simples.dentro_das ? "dentro" : "fora", [["dentro", "Dentro do DAS"], ["fora", "Fora do DAS"]],
                  (v) => set("simples", { dentro_das: v === "dentro" }))}
              </fieldset>
            )}
          </>
        )}
        <div className="two">
          <Field label="Cidade da clínica" ajuda={<AjudaTrib k="municipio" />}><input className="input" value={f.municipio} onChange={(e) => set("municipio", e.target.value)} placeholder="São Paulo" /></Field>
          <Field label="Estado" ajuda={<AjudaTrib k="uf" />}><input className="input" value={f.uf} maxLength={2} onChange={(e) => set("uf", e.target.value.toUpperCase())} placeholder="SP" /></Field>
        </div>
        <fieldset className="field trib-fs">
          <legend className="com-ajuda">Como a prefeitura cobra o ISS da clínica?<AjudaTrib k="iss_modo" /></legend>
          {opcoes("ISS", f.iss.modo, [["isento", "Isento"], ["fixo", "Valor fixo"], ["percentual", "Percentual"]],
            (v) => set("iss", { ...f.iss, modo: v, valor: v === "percentual" ? Math.min(5, Math.max(2, f.iss.valor || 2)) : v === "fixo" ? f.iss.valor : 0 }))}
        </fieldset>
        {f.iss.modo === "fixo" && (
          <div className="two">
            <Field label="Valor do ISS" ajuda={<AjudaTrib k="iss_valor" />}><Dinheiro valor={f.iss.valor} onChange={(v) => set("iss", { ...f.iss, valor: v === "" ? 0 : v })} min={0} label="Valor do ISS" /></Field>
            <Field label="Cobrado" ajuda={<AjudaTrib k="iss_periodo" />}>
              <select className="input" value={f.iss.periodo} onChange={(e) => set("iss", { ...f.iss, periodo: e.target.value as "mes" | "ano" })}>
                <option value="mes">Todo mês</option><option value="ano">Uma vez por ano</option>
              </select>
            </Field>
          </div>
        )}
        {f.iss.modo === "percentual" && (
          <Field label="Alíquota do ISS" hint="Entre 2% e 5%, conforme a prefeitura." ajuda={<AjudaTrib k="iss_aliquota" />}>
            <Dinheiro valor={f.iss.valor} onChange={(v) => set("iss", { ...f.iss, valor: v === "" ? 0 : v })} min={2} max={5} sufixo="%" label="Alíquota do ISS" />
          </Field>
        )}
        {f.iss.modo !== "isento" && (
          <div className="two">
            <Field label="Dia do vencimento" ajuda={<AjudaTrib k="iss_dia" />}><input className="input" type="number" min={1} max={31} value={f.iss.dia} onChange={(e) => set("iss", { ...f.iss, dia: Number(e.target.value) })} /></Field>
            {f.iss.modo === "fixo" && f.iss.periodo === "ano" ? (
              <Field label="Mês do vencimento" ajuda={<AjudaTrib k="iss_dia" />}>
                <select className="input" value={f.iss.mes} onChange={(e) => set("iss", { ...f.iss, mes: Number(e.target.value) })}>
                  {MESES_LONGOS.map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
                </select>
              </Field>
            ) : <span />}
          </div>
        )}
        {pf && (
          <>
            <fieldset className="field trib-fs">
              <legend className="com-ajuda">Como você contribui para o INSS?<AjudaTrib k="inss" /></legend>
              {opcoes("INSS", f.inss.plano, [["20", "20%"], ["11", "11% do mínimo"], ["nenhum", "Não contribuo"]], (v) => set("inss", { ...f.inss, plano: v }))}
              <span className="hint">{f.inss.plano === "11" ? `${brl(data.salario_minimo * 0.11)} por mês. Só garante aposentadoria por idade de um salário mínimo.`
                : f.inss.plano === "20" ? `Sobre um valor entre ${brl(data.salario_minimo)} e ${brl(data.teto_inss)}.` : "Sem a guia de autônomo."}</span>
            </fieldset>
            {f.inss.plano === "20" && (
              <Field label="Sobre quanto você contribui por mês?" ajuda={<AjudaTrib k="inss_base" />} hint={`De ${brl(data.salario_minimo * 0.2)} a ${brl(data.teto_inss * 0.2)} de INSS.`}>
                <Dinheiro valor={f.inss.base} onChange={(v) => set("inss", { ...f.inss, base: v === "" ? 0 : v })} min={data.salario_minimo} max={data.teto_inss} label="Base do INSS" />
              </Field>
            )}
            <fieldset className="field trib-fs">
              <legend className="com-ajuda">No Carnê-Leão, deduzir<AjudaTrib k="deducao" /></legend>
              {opcoes("Dedução", f.desconto, [["auto", "O que for melhor"], ["livro_caixa", "Livro-caixa"], ["simplificado", "Desconto simplificado"]], (v) => set("desconto", v))}
              <span className="hint">{`O desconto simplificado é de ${brl(data.desconto_simplificado)} por mês e substitui o livro-caixa e o INSS.`}</span>
            </fieldset>
          </>
        )}
      </div>
    </Drawer>
  );
}

/** The due dates, with how far each one is, its estimated value and the way into the fluxo de caixa. The DARF of the
 *  month in progress shows both of its numbers: until today (ate_hoje) and if what is expected comes in (valor). */
export function ListaDatas({ itens, hoje, compacta }: { itens: (Vencimento & { ate_hoje?: number | null })[]; hoje: string; compacta?: boolean }) {
  const act = useAction();
  const lancar = (v: Vencimento) => act(() => api.post("/tributos/lancar", { data: v.data, titulo: v.titulo, valor: v.valor, categoria: v.categoria, competencia: v.competencia }),
    v.lancado ? "Valor atualizado no fluxo de caixa." : "Lançado no fluxo de caixa como saída prevista.");
  return (
    <ol className={`trib-datas ${compacta ? "compacta" : ""}`}>
      {itens.map((v) => {
        const d = parse(v.data);
        const n = dias(v.data, hoje);
        return (
          <li key={`${v.data}-${v.tipo}-${v.titulo}`}>
            <span className="dia" aria-hidden>
              <b>{v.aproximada ? MESES_LONGOS[d.getMonth()].slice(0, 3) : d.getDate()}</b>
              <span>{v.aproximada ? "sem dia" : `${MESES_LONGOS[d.getMonth()].slice(0, 3)}, ${DIAS[d.getDay()].slice(0, 3)}`}</span>
            </span>
            <span className="txt">
              <span className="t">{v.titulo}</span>
              {!compacta && <span className="small muted">{v.detalhe}</span>}
              <span className="tiny muted">
                <span className="sr-only">{v.aproximada ? `${MESES_LONGOS[d.getMonth()]} de ${d.getFullYear()}` : dataBr(v.data)}, </span>
                {v.aproximada ? "data a confirmar" : n >= 0 && n <= 7 ? <b className={n <= 2 ? "perto" : ""}>{quando(v.data, hoje)}</b> : quando(v.data, hoje)}
                {!compacta && <>{" · "}{TIPO[v.tipo]}</>}
              </span>
            </span>
            <span className="fim">
              {v.valor !== null && <b className="num">{brl(v.valor)}</b>}
              {v.valor !== null && v.ate_hoje != null && <span className="tiny muted">se entrar o previsto; até hoje, {brl(v.ate_hoje)}</span>}
              {v.valor === null && (v.tipo === "darf" || v.tipo === "das") && <span className="tiny muted">valor a confirmar</span>}
              {v.pago ? <Chip tone="ok">Pago</Chip>
                : v.lancado ? <Chip tone="brand"><Check size={12} />No fluxo de caixa</Chip>
                  : !compacta && v.categoria && v.valor ? <button type="button" className="btn sm" onClick={() => lancar(v)}>Lançar no fluxo de caixa</button> : null}
              {/* the estimate moved since it went to the fluxo: say with what value it is there, and offer the new one */}
              {!compacta && v.lancado && v.valor_lancado != null && v.valor !== null && Math.abs(v.valor_lancado - v.valor) >= 0.01 && (
                <span className="tiny muted">{v.pago ? "pago" : "lançado"} com {brl(v.valor_lancado)}</span>
              )}
              {!compacta && v.lancado && !v.pago && v.proprio && v.valor && v.valor_lancado != null && Math.abs(v.valor_lancado - v.valor) >= 0.01 && (
                <button type="button" className="btn sm ghost" onClick={() => lancar(v)}>Atualizar para {brl(v.valor)}</button>
              )}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

export function LinkSecao({ secao, children, className = "btn sm" }: { secao: Secao | "receita"; children: React.ReactNode; className?: string }) {
  return <a className={className} href={linkSecao(secao)} onClick={onLink(linkSecao(secao))}>{children}</a>;
}
