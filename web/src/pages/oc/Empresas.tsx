import { useEffect, useId, useState } from "react";
import { ChartColumn, FolderInput, Plus, Search } from "lucide-react";
import { useAcesso } from "../../App";
import { areaPermitida } from "../../lib/acesso";
import { api } from "../../lib/api";
import { plural } from "../../lib/format";
import { navigate, onLink, useLocation } from "../../lib/router";
import { Chip, Drawer, ErrorBox, Field, Loading, PageHead, Vazio, useAction, useData } from "../../components/ui";
import { mascaraCnpj, type EmpresaLinha, type EmpresasLista, type Tom } from "../../lib/oc";
import { numero } from "../financeiro/numero";
import "./empresas.css";

/** Empresas: the clinic's client companies, each with its workers and how their exams are going. Also the small pieces
 *  the other screens of companies and workers share (the labels of the contract, the address helpers). */

/* ---------------------------------------------------------------- shared */
export type StatusEmpresa = EmpresaLinha["status"];
export const STATUS_EMPRESA: Record<StatusEmpresa, string> = { ativa: "Ativa", proposta: "Proposta", inativa: "Inativa" };
export const STATUS_TOM: Record<StatusEmpresa, Tom> = { ativa: "ok", proposta: "brand", inativa: "outline" };
// as app/ocupacional.py names them (MODELOS, PORTES); the list's answer brings the models too
export const MODELOS: Record<string, string> = { por_exame: "Por exame realizado", por_vida: "Mensalidade por colaborador (por vida)", fixo: "Mensalidade fixa" };
export const PORTES: Record<string, string> = { mei: "MEI", me: "Microempresa", epp: "Empresa de pequeno porte", medio: "Médio porte", grande: "Grande porte" };
export const UFS = ["AC", "AL", "AP", "AM", "BA", "CE", "DF", "ES", "GO", "MA", "MT", "MS", "MG", "PA", "PB", "PR", "PE", "PI", "RJ", "RN", "RS", "RO", "RR",
  "SC", "SP", "SE", "TO"];

/** "(11) 98765-4321" from the digits the server keeps. */
export function foneBr(t?: string | null): string {
  const d = (t ?? "").replace(/\D/g, "");
  if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
  if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return t ?? "";
}

/** "(19) 99888-7766" while typing: the area code in brackets, the dash before the last four. A number from abroad
 *  (starting with +) stays as typed. */
export function mascaraFone(v: string): string {
  if (v.trim().startsWith("+")) return v.replace(/[^\d+ ()-]/g, "").slice(0, 20);
  const d = v.replace(/\D/g, "").slice(0, 11);
  if (!d) return "";
  if (d.length <= 2) return `(${d}`;
  if (d.length <= 6) return `(${d.slice(0, 2)}) ${d.slice(2)}`;
  if (d.length <= 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
}
/** What is wrong with a typed phone ("" when it is right or empty). */
export function erroFone(v: string): string {
  if (!v.trim() || v.trim().startsWith("+")) return "";
  const n = v.replace(/\D/g, "").length;
  return n === 10 || n === 11 ? "" : `Com o DDD: o celular tem 11 números e o fixo 10 (${n} digitados).`;
}

/** Whether a CNPJ's check digits are right; also the alphanumeric CNPJ of 2026, where each letter counts as its
 *  code minus 48 (the Receita's rule). */
export function cnpjValido(v: string): boolean {
  const c = v.replace(/[^0-9A-Za-z]/g, "").toUpperCase();
  if (!/^[0-9A-Z]{12}\d{2}$/.test(c) || /^(\w)\1{13}$/.test(c)) return false;
  const dv = (n: number) => {
    let soma = 0;
    for (let i = 0; i < n; i++) soma += (c.charCodeAt(i) - 48) * [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2].slice(13 - n)[i];
    const r = soma % 11;
    return r < 2 ? 0 : 11 - r;
  };
  return dv(12) === Number(c[12]) && dv(13) === Number(c[13]);
}
/** What is wrong with a typed CNPJ ("" when it is right or empty). */
export function erroCnpj(v: string): string {
  const n = v.replace(/[^0-9A-Za-z]/g, "").length;
  if (!n) return "";
  if (n < 14) return `O CNPJ tem 14 caracteres: faltam ${14 - n}.`;
  return cnpjValido(v) ? "" : "Esse CNPJ não confere. Confira os números.";
}

/** A value typed in reais ("1.234,50", "35"): null when empty, NaN when it can't be read. */
export const lerValor = (s: string): number | null => (s.trim() ? numero(s) : null);
/** A value back in a field, with the comma and the cents when there are any ("35,90", "300"). */
export const valorCampo = (v?: number | null) => (v === undefined || v === null ? ""
  : v.toLocaleString("pt-BR", { minimumFractionDigits: Number.isInteger(v) ? 0 : 2, maximumFractionDigits: 2, useGrouping: false }));
/** Why a typed value can't be saved ("" when it can). */
export const erroValor = (s: string) => {
  const v = lerValor(s);
  return v !== null && (Number.isNaN(v) || v < 0) ? "Escreva só o número, como 35 ou 1.250,90." : "";
};

/** Changes some parameters of the address (null or "": out), in place: a reload or a link keeps the filters, Back skips them. */
export function trocarEndereco(mudar: Record<string, string | null>) {
  const p = new URLSearchParams(location.search);
  for (const [k, v] of Object.entries(mudar)) {
    if (v === null || v === "") p.delete(k);
    else p.set(k, v);
  }
  const s = p.toString();
  navigate(`${location.pathname}${s ? `?${s}` : ""}`, true);
}

/** A table row that opens `href` wherever it is clicked. The name inside is the real link (the keyboard, a new tab);
 *  links, buttons and fields inside the row keep their own click. */
export function linhaClicavel(href: string) {
  return {
    className: "click",
    onClick: (e: React.MouseEvent) => {
      if ((e.target as HTMLElement).closest("a, button, input, select, textarea, label")) return;
      navigate(href);
    },
  };
}

/* ---------------------------------------------------------------- the list */
const FILTROS = [["ativa", "Ativas"], ["proposta", "Propostas"], ["inativa", "Inativas"], ["todas", "Todas"]] as const;
type Filtro = (typeof FILTROS)[number][0];

export default function Empresas() {
  const loc = useLocation();
  const acesso = useAcesso();
  const editar = acesso.pode("empresas_editar");
  // the filter and the search live in the address: a reload or Back keeps them
  const filtro: Filtro = FILTROS.find(([k]) => k === loc.params.get("status"))?.[0] ?? "ativa";
  const [busca, setBusca] = useState(() => loc.params.get("busca") ?? "");
  const [q, setQ] = useState(() => busca.trim());   // the search sent, a moment after typing stops
  useEffect(() => {
    const t = window.setTimeout(() => {
      setQ(busca.trim());
      trocarEndereco({ busca: busca.trim() || null });
    }, 250);
    return () => window.clearTimeout(t);
  }, [busca]);
  const { data, error, reload } = useData<EmpresasLista>(`/oc/empresas${q ? `?busca=${encodeURIComponent(q)}` : ""}`, 0, true);
  const [nova, setNova] = useState(false);

  const cabecalho = (
    <PageHead title="Empresas" sub="As empresas clientes da clínica, com os colaboradores e os exames de cada uma.">
      <div className="oce-acoes">
        {areaPermitida(acesso, "indicadores") && (
          <a className="btn ghost" href="/indicadores" onClick={onLink("/indicadores")}><ChartColumn size={16} aria-hidden />Indicadores</a>
        )}
        {editar && <>
          <a className="btn" href="/importar" onClick={onLink("/importar")}><FolderInput size={16} aria-hidden />Importar planilha</a>
          <button type="button" className="btn primary" onClick={() => setNova(true)}><Plus size={16} aria-hidden />Nova empresa</button>
        </>}
      </div>
    </PageHead>
  );
  const janela = nova && <NovaEmpresa modelos={data?.modelos ?? MODELOS} onClose={() => setNova(false)} />;
  if (error && !data) return <>{cabecalho}<ErrorBox msg={error} retry={reload} />{janela}</>;
  if (!data) return <>{cabecalho}<Loading /></>;

  const todas = data.empresas;
  const conta = (f: Filtro) => (f === "todas" ? todas.length : todas.filter((e) => e.status === f).length);
  const lista = filtro === "todas" ? todas : todas.filter((e) => e.status === filtro);
  const nomeFiltro = filtro === "ativa" ? "ativa" : filtro === "proposta" ? "em proposta" : "inativa";

  return (
    <>
      {cabecalho}
      <section className="card flush" aria-label="Empresas">
        <div className="oce-barra">
          <div className="toggle-row" role="group" aria-label="Situação das empresas">
            {FILTROS.map(([k, l]) => (
              <button key={k} type="button" aria-pressed={filtro === k} className={`opt ${filtro === k ? "on" : ""}`}
                onClick={() => trocarEndereco({ status: k === "ativa" ? null : k })}>{l}<span className="n">{conta(k)}</span></button>
            ))}
          </div>
          <label className="search">
            <Search size={15} aria-hidden />
            <input className="input" type="search" placeholder="Buscar pelo nome ou CNPJ" value={busca} onChange={(e) => setBusca(e.target.value)}
              aria-label="Buscar empresa pelo nome ou CNPJ" />
          </label>
        </div>
        {lista.length === 0 ? (
          q ? (
            <Vazio compacto cena="empresas" titulo="Nenhuma empresa com essa busca"
              acao={<button type="button" className="btn sm" onClick={() => setBusca("")}>Limpar a busca</button>}>
              Confira o nome ou os números do CNPJ.
            </Vazio>
          ) : todas.length === 0 ? (
            <Vazio cena="empresas" titulo="Nenhuma empresa ainda"
              acao={editar ? <div className="oce-acoes" style={{ justifyContent: "center" }}>
                <button type="button" className="btn primary" onClick={() => setNova(true)}><Plus size={16} aria-hidden />Nova empresa</button>
                <a className="btn" href="/importar" onClick={onLink("/importar")}><FolderInput size={16} aria-hidden />Importar planilha</a>
              </div> : undefined}>
              Cadastre as empresas clientes da clínica. Depois, os colaboradores de cada uma: um por um ou de uma planilha.
            </Vazio>
          ) : (
            <Vazio compacto cena="empresas" titulo={`Nenhuma empresa ${nomeFiltro}`}
              acao={<button type="button" className="btn sm" onClick={() => trocarEndereco({ status: "todas" })}>Ver todas</button>}>
              {plural(todas.length, "empresa cadastrada", "empresas cadastradas")} em outras situações.
            </Vazio>
          )
        ) : (
          <div className="table-scroll">
            <table className="t oce-t oce-cartoes oce-t-emp">
              <thead>
                <tr><th>Empresa</th><th className="r">Colaboradores</th><th>Exames</th><th>Grau de risco</th><th>Contato</th></tr>
              </thead>
              <tbody>
                {lista.map((e) => <LinhaEmpresa key={e.id} e={e} />)}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {janela}
    </>
  );
}

function LinhaEmpresa({ e }: { e: EmpresaLinha }) {
  const href = `/empresas/${e.id}`;
  // the legal name, the CNPJ and the city under the name: the row stays low without a column of its own for the city
  const sub = [e.nome_fantasia && e.razao_social !== e.nome ? e.razao_social : "", e.inscricao_fmt, [e.cidade, e.uf].filter(Boolean).join("/")].filter(Boolean).join(" · ");
  return (
    <tr {...linhaClicavel(href)}>
      <td className="oce-cel-titulo" style={{ minWidth: 220 }}>
        <a className="oce-nome" href={href} onClick={onLink(href)}>{e.nome}</a>
        {e.status !== "ativa" && <> <Chip tone={STATUS_TOM[e.status]}>{STATUS_EMPRESA[e.status]}</Chip></>}
        {sub && <span className="oce-sub tiny muted">{sub}</span>}
      </td>
      <td className="r num" data-rotulo="Colaboradores">{e.ativos}{e.total > e.ativos && <span className="oce-sub tiny faint">{plural(e.total - e.ativos, "desligado", "desligados")}</span>}</td>
      <td className="oce-cel-inteira" data-rotulo="Exames"><ExamesChips e={e} /></td>
      <td className="num" data-rotulo="Grau de risco">{e.grau_risco ?? <span className="faint">—</span>}</td>
      <td className="oce-cel-inteira" data-rotulo="Contato">
        {e.contato_nome ? <span className="oce-contato">{e.contato_nome}</span> : <span className="faint">—</span>}
        {e.contato_telefone && <span className="oce-sub tiny muted num oce-fone">{foneBr(e.contato_telefone)}</span>}
      </td>
    </tr>
  );
}

/** How the company's exams are: one chip for each kind of problem, or "Em dia". */
export function ExamesChips({ e }: { e: Pick<EmpresaLinha, "vencidos" | "pendentes" | "vencendo" | "sem_aso" | "pedidos" | "ativos"> }) {
  const itens: [number, string, string, Tom][] = [
    [e.vencidos, "vencido", "vencidos", "bad"], [e.pendentes, "com exame pendente", "com exame pendente", "bad"],
    [e.vencendo, "vence em 30 dias", "vencem em 30 dias", "warn"], [e.sem_aso, "sem ASO", "sem ASO", "warn"], [e.pedidos, "pedido", "pedidos", "brand"],
  ];
  const com = itens.filter(([n]) => n > 0);
  if (!com.length) return e.ativos ? <Chip tone="ok">Em dia</Chip> : <span className="tiny faint">Sem colaboradores</span>;
  return <span className="oce-chips">{com.map(([n, um, varios, tom]) => <Chip key={um} tone={tom}>{plural(n, um, varios)}</Chip>)}</span>;
}

/* ---------------------------------------------------------------- new company */
interface FormNova {
  razao_social: string; nome_fantasia: string; inscricao: string; cnae: string; grau_risco: string; status: string; cidade: string; uf: string;
  contato_nome: string; contato_telefone: string; contato_email: string; modelo: string; valor: string; dia_vencimento: string;
}
const NOVA: FormNova = {
  razao_social: "", nome_fantasia: "", inscricao: "", cnae: "", grau_risco: "", status: "ativa", cidade: "", uf: "", contato_nome: "", contato_telefone: "",
  contato_email: "", modelo: "por_exame", valor: "", dia_vencimento: "10",
};

/** The first data of a client company: who it is, who speaks for it and how it pays. The rest is in its page. */
function NovaEmpresa({ modelos, onClose }: { modelos: Record<string, string>; onClose: () => void }) {
  const act = useAction();
  const fid = useId();
  const [f, setF] = useState<FormNova>(NOVA);
  const campo = (k: keyof FormNova) => ({ value: f[k], onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value }) });
  const mensal = f.modelo === "por_vida" || f.modelo === "fixo";
  const erroV = mensal ? erroValor(f.valor) : "";
  const dia = Number(f.dia_vencimento);
  const erroDia = f.dia_vencimento && !(Number.isInteger(dia) && dia >= 1 && dia <= 28) ? "Escolha um dia de 1 a 28." : "";
  // the CNPJ and the phone say what is wrong once the person leaves the field (or tries to save)
  const [saiu, setSaiu] = useState<Record<string, boolean>>({});
  const sair = (k: string) => () => setSaiu((x) => ({ ...x, [k]: true }));
  const erroC = erroCnpj(f.inscricao);
  const erroT = erroFone(f.contato_telefone);
  const mostraC = saiu.cnpj ? erroC : "", mostraT = saiu.fone ? erroT : "";
  const pronto = f.razao_social.trim().length >= 2 && !erroV && !erroDia && !erroC && !erroT;
  const sujo = JSON.stringify(f) !== JSON.stringify(NOVA);

  const salvar = async () => {
    if (erroC || erroT) { setSaiu({ cnpj: true, fone: true }); return; }
    if (!pronto) return;
    const valor = lerValor(f.valor);
    const contrato = {
      modelo: f.modelo, dia_vencimento: dia || 10,
      ...(f.modelo === "por_vida" && valor !== null ? { valor_vida: valor } : {}),
      ...(f.modelo === "fixo" && valor !== null ? { valor_fixo: valor } : {}),
    };
    const corpo = {
      razao_social: f.razao_social.trim(), nome_fantasia: f.nome_fantasia.trim(), inscricao: f.inscricao, cnae: f.cnae,
      grau_risco: f.grau_risco ? Number(f.grau_risco) : null, status: f.status, cidade: f.cidade.trim(), uf: f.uf,
      contato_nome: f.contato_nome.trim(), contato_telefone: f.contato_telefone, contato_email: f.contato_email.trim(), contrato,
    };
    const r = await act(() => api.post<{ id: number }>("/oc/empresas", corpo), "Empresa cadastrada.");
    if (r) { onClose(); navigate(`/empresas/${r.id}`); }
  };

  return (
    <Drawer title="Nova empresa" sub="Os dados básicos agora. A estrutura, os colaboradores e o resto do contrato ficam na página da empresa." onClose={onClose} sujo={sujo}
      footer={<>
        <button type="button" className="btn ghost" onClick={onClose}>Cancelar</button>
        <button type="submit" form={fid} className="btn primary" disabled={f.razao_social.trim().length < 2 || !!erroV || !!erroDia}>Cadastrar empresa</button>
      </>}>
      <form id={fid} className="form" onSubmit={(e) => { e.preventDefault(); void salvar(); }}>
        <Field label="Razão social" obrigatorio><input className="input" {...campo("razao_social")} autoFocus maxLength={160} /></Field>
        <Field label="Nome fantasia" hint="Como a clínica chama a empresa no dia a dia."><input className="input" {...campo("nome_fantasia")} maxLength={120} /></Field>
        <div className="two">
          <Field label="CNPJ" hint={mostraC || undefined}>
            <input className={`input num ${mostraC ? "erro" : ""}`} value={f.inscricao} onChange={(e) => setF({ ...f, inscricao: mascaraCnpj(e.target.value) })}
              onBlur={sair("cnpj")} aria-invalid={!!mostraC} placeholder="00.000.000/0000-00" autoComplete="off" />
          </Field>
          <Field label="CNAE" hint="A atividade principal, como 4711-3/02."><input className="input num" {...campo("cnae")} maxLength={12} autoComplete="off" /></Field>
        </div>
        <div className="two">
          <Field label="Grau de risco (NR-4)" hint="Vazio: o Navid sugere pelo CNAE. Confira no quadro I da NR-4.">
            <select className="input" {...campo("grau_risco")}>
              <option value="">Sugerir pelo CNAE</option>
              {[1, 2, 3, 4].map((g) => <option key={g} value={String(g)}>Grau {g}</option>)}
            </select>
          </Field>
          <Field label="Situação">
            <select className="input" {...campo("status")}>
              <option value="ativa">Ativa (já é cliente)</option>
              <option value="proposta">Proposta (ainda negociando)</option>
            </select>
          </Field>
        </div>
        <div className="two">
          <Field label="Cidade"><input className="input" {...campo("cidade")} maxLength={80} /></Field>
          <Field label="UF">
            <select className="input" {...campo("uf")}>
              <option value="">—</option>
              {UFS.map((u) => <option key={u} value={u}>{u}</option>)}
            </select>
          </Field>
        </div>

        <h3 className="h3 oce-form-h">Contato na empresa</h3>
        <Field label="Nome do contato" hint="Quem fala pela empresa: o RH, o SESMT, o dono."><input className="input" {...campo("contato_nome")} maxLength={120} /></Field>
        <div className="two">
          <Field label="Celular" hint={mostraT || "Com DDD. A convocação para os exames sai por aqui."}>
            <input className={`input num ${mostraT ? "erro" : ""}`} inputMode="tel" value={f.contato_telefone} onChange={(e) => setF({ ...f, contato_telefone: mascaraFone(e.target.value) })}
              onBlur={sair("fone")} aria-invalid={!!mostraT} placeholder="(19) 99888-7766" autoComplete="off" />
          </Field>
          <Field label="E-mail"><input className="input" type="email" {...campo("contato_email")} /></Field>
        </div>

        <h3 className="h3 oce-form-h">Contrato</h3>
        <Field label="Como a empresa paga">
          <select className="input" {...campo("modelo")}>
            {Object.entries(modelos).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </Field>
        <div className="two">
          {mensal && (
            <Field label={f.modelo === "por_vida" ? "Valor por colaborador ativo (R$)" : "Valor da mensalidade (R$)"}>
              <input className="input num" inputMode="decimal" {...campo("valor")} placeholder={f.modelo === "por_vida" ? "35,00" : "800,00"} />
              {erroV && <span className="tiny oce-erro" role="alert">{erroV}</span>}
            </Field>
          )}
          <Field label="Dia do vencimento da fatura">
            <input className="input num" type="number" min={1} max={28} {...campo("dia_vencimento")} />
            {erroDia && <span className="tiny oce-erro" role="alert">{erroDia}</span>}
          </Field>
        </div>
        <p className="tiny muted">Os preços de cada exame para esta empresa, os serviços avulsos e o eSocial ficam na aba Contrato da empresa.</p>
      </form>
    </Drawer>
  );
}
