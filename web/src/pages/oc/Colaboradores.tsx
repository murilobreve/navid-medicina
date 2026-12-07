import { useEffect, useId, useState } from "react";
import { CalendarPlus, FolderInput, Plus, Search } from "lucide-react";
import { useAcesso } from "../../App";
import { api } from "../../lib/api";
import { first, plural } from "../../lib/format";
import { navigate, onLink, useLocation } from "../../lib/router";
import { Chip, Drawer, ErrorBox, Field, Loading, PageHead, Vazio, useAction, useData, useToast } from "../../components/ui";
import { Abas, ConclusaoChip, EmpresaSelect, SituacaoChip } from "../../components/Ocupacional";
import { TIPO_NOME, dataBr, mascaraCpf, type Empresa, type TrabalhadorLinha } from "../../lib/oc";
import { foneBr, linhaClicavel, trocarEndereco } from "./Empresas";
import "./empresas.css";

/** Colaboradores: the workers of every client company and how each one's exams are, with the filters the day asks for
 *  (who needs an exam, who is overdue, who has none yet). Also the worker's form and table, shared with the company's
 *  page and the worker's own. */

/* ---------------------------------------------------------------- the table, shared */
const PASSO = 200;

/** The workers in a table: the situation of the exams of each one, the last ASO and the way to book the next exam.
 *  On a phone each worker becomes a card (empresas.css, oce-cartoes): the name, the company and function in one line,
 *  the situation with its date and the button. */
export function TabelaColaboradores({ linhas, mostrarEmpresa = true }: { linhas: TrabalhadorLinha[]; mostrarEmpresa?: boolean }) {
  const marcar = useAcesso().pode("atend_editar");
  const [limite, setLimite] = useState(PASSO);
  return (
    <>
      <div className="table-scroll">
        <table className="t oce-t oce-cartoes oce-t-colab">
          <thead>
            <tr>
              <th>Colaborador</th><th>{mostrarEmpresa ? "Empresa e função" : "Função e setor"}</th><th>Situação dos exames</th><th>Último ASO</th>
              {marcar && <th><span className="sr-only">Ações</span></th>}
            </tr>
          </thead>
          <tbody>
            {linhas.slice(0, limite).map((t) => <LinhaColaborador key={t.id} t={t} mostrarEmpresa={mostrarEmpresa} marcar={marcar} />)}
          </tbody>
        </table>
      </div>
      {linhas.length > limite && (
        <div style={{ padding: "12px 16px" }}>
          <button type="button" className="btn sm" onClick={() => setLimite((l) => l + PASSO)}>Mostrar mais ({linhas.length - limite} de {linhas.length})</button>
        </div>
      )}
    </>
  );
}

function LinhaColaborador({ t, mostrarEmpresa, marcar }: { t: TrabalhadorLinha; mostrarEmpresa: boolean; marcar: boolean }) {
  const href = `/colaboradores/${t.id}`;
  const funcao = [t.cargo, t.setor].filter(Boolean).join(" · ");
  const aberto = t.em_aberto;
  const empresa = `/empresas/${t.empresa_id}`;
  return (
    <tr {...linhaClicavel(href)}>
      <td className="oce-cel-titulo">
        <a className="oce-nome" href={href} onClick={onLink(href)}>{t.nome}</a>
        <span className="oce-sub oce-cpf tiny muted num">{[t.cpf_fmt, t.matricula ? `matrícula ${t.matricula}` : ""].filter(Boolean).join(" · ") || "Sem CPF"}</span>
        {t.faltam_dados.length > 0 && <span className="oce-sub tiny faint">Falta no cadastro: {t.faltam_dados.join(", ")}</span>}
      </td>
      {/* the company on top, the function and the sector under it; on a phone all of it in one line */}
      <td className="oce-cel-inteira oce-ef" title={[mostrarEmpresa ? t.empresa : "", funcao, t.unidade].filter(Boolean).join(" · ") || undefined}>
        {mostrarEmpresa ? <>
          <a className="oce-ef-emp small" href={empresa} onClick={onLink(empresa)}>{t.empresa}</a>
          <span className="oce-ef-func tiny muted">{funcao || "Sem função"}{t.unidade ? ` · ${t.unidade}` : ""}</span>
        </> : <>
          <span className="oce-ef-emp small">{t.cargo || <span className="faint">Sem função</span>}</span>
          {(t.setor || t.unidade) && <span className="oce-ef-func tiny muted">{[t.setor, t.unidade].filter(Boolean).join(" · ")}</span>}
        </>}
      </td>
      <td className="oce-cel-sit">
        <span className="oce-chips">
          <SituacaoChip s={t.situacao} />
          {aberto && <Chip tone="brand">{aberto.status === "solicitado" ? "Exame pedido" : "Exame marcado"}{aberto.quando && aberto.status !== "solicitado" ? ` ${dataBr(aberto.quando).slice(0, 5)}` : ""}</Chip>}
        </span>
        {t.proximo && t.situacao !== "desligado" && <span className="oce-sub tiny muted">{t.situacao === "vencido" ? "venceu" : "vence"} {dataBr(t.proximo)}</span>}
        {t.pendencias[0] && <span className="oce-sub tiny muted">{t.pendencias[0].texto}</span>}
      </td>
      <td className="small oce-cel-aso">
        {t.ultimo_aso ? <>
          <span className="num">{dataBr(t.ultimo_aso.data)}</span>
          <span className="oce-sub oce-aso-linha"><ConclusaoChip c={t.ultimo_aso.conclusao} /> <span className="tiny muted">{TIPO_NOME[t.ultimo_aso.tipo] ?? ""}</span></span>
        </> : <span className="faint">Nenhum</span>}
      </td>
      {marcar && (
        <td className="oce-acao">
          {aberto ? <a className="btn sm ghost" href={`/atendimentos/${aberto.id}`} onClick={onLink(`/atendimentos/${aberto.id}`)}>Ver exame</a>
            : t.status !== "desligado" && <a className="btn sm" href={`/atendimentos?novo=${t.id}`} onClick={onLink(`/atendimentos?novo=${t.id}`)}><CalendarPlus size={14} aria-hidden />Marcar exame</a>}
        </td>
      )}
    </tr>
  );
}

/* ---------------------------------------------------------------- the form, shared */
export interface FormTrab {
  nome: string; cpf: string; nascimento: string; sexo: string; matricula: string; admissao: string; unidade_id: string;
  setor_id: string; setor_novo: string; cargo_id: string; cargo_novo: string; telefone: string; email: string; pcd: boolean; observacoes: string;
}
export const TRAB_VAZIO: FormTrab = {
  nome: "", cpf: "", nascimento: "", sexo: "", matricula: "", admissao: "", unidade_id: "", setor_id: "", setor_novo: "", cargo_id: "", cargo_novo: "",
  telefone: "", email: "", pcd: false, observacoes: "",
};
const NOVO = "novo";  // in the selects of setor and função: a name typed here, created on saving

/** The form's values from a worker's record. */
export function formTrabDe(t: { nome: string; cpf: string; nascimento: string | null; sexo: string; matricula: string; admissao: string | null;
  unidade_id: number | null; setor_id: number | null; cargo_id: number | null; telefone: string; email: string; pcd: number; observacoes: string }): FormTrab {
  return {
    nome: t.nome, cpf: mascaraCpf(t.cpf || ""), nascimento: t.nascimento ?? "", sexo: t.sexo || "", matricula: t.matricula || "", admissao: t.admissao ?? "",
    unidade_id: t.unidade_id ? String(t.unidade_id) : "", setor_id: t.setor_id ? String(t.setor_id) : "", setor_novo: "",
    cargo_id: t.cargo_id ? String(t.cargo_id) : "", cargo_novo: "", telefone: foneBr(t.telefone), email: t.email || "", pcd: !!t.pcd, observacoes: t.observacoes || "",
  };
}

/** What the API takes: setor and função by id, or by the name typed (the server creates them). */
export function corpoTrab(f: FormTrab) {
  return {
    nome: f.nome.trim(), cpf: f.cpf, nascimento: f.nascimento || null, sexo: f.sexo, matricula: f.matricula.trim(), admissao: f.admissao || null,
    unidade_id: f.unidade_id ? Number(f.unidade_id) : null,
    ...(f.setor_id === NOVO ? { setor_id: null, setor: f.setor_novo.trim() } : { setor_id: f.setor_id ? Number(f.setor_id) : null }),
    ...(f.cargo_id === NOVO ? { cargo_id: null, cargo: f.cargo_novo.trim() } : { cargo_id: f.cargo_id ? Number(f.cargo_id) : null }),
    telefone: f.telefone, email: f.email.trim(), pcd: f.pcd, observacoes: f.observacoes.trim(),
  };
}

/** Why the form can't be saved yet ("" when it can). */
export function faltaTrab(f: FormTrab): string {
  if (f.nome.trim().length < 3) return "Escreva o nome completo.";
  const cpf = f.cpf.replace(/\D/g, "");
  if (cpf && cpf.length !== 11) return "O CPF tem 11 números.";
  if (f.setor_id === NOVO && !f.setor_novo.trim()) return "Escreva o nome do setor novo.";
  if (f.cargo_id === NOVO && !f.cargo_novo.trim()) return "Escreva o nome da função nova.";
  return "";
}

/** The worker's fields. `estrutura`: the company's units, sectors and functions, for the selects (null while loading, or
 *  before a company is chosen: `semEstrutura` says which). */
export function CamposColaborador({ f, setF, estrutura, semEstrutura = "Carregando…" }: {
  f: FormTrab; setF: (f: FormTrab) => void; estrutura: Pick<Empresa, "unidades" | "setores" | "cargos"> | null; semEstrutura?: string;
}) {
  const campo = (k: "nome" | "cpf" | "nascimento" | "sexo" | "matricula" | "admissao" | "telefone" | "email" | "observacoes" | "setor_novo" | "cargo_novo") => ({
    value: f[k], onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value }),
  });
  const setores = estrutura?.setores ?? [];
  const cargos = estrutura?.cargos ?? [];
  const unidades = estrutura?.unidades ?? [];
  const nomeSetor = (id: number | null) => setores.find((s) => s.id === id)?.nome ?? "";
  // the functions of the chosen sector first, then the others
  const setorEscolhido = f.setor_id && f.setor_id !== NOVO ? Number(f.setor_id) : null;
  const ordenados = [...cargos].sort((a, b) => Number(b.setor_id === setorEscolhido) - Number(a.setor_id === setorEscolhido));
  const escolherCargo = (v: string) => {
    const c = cargos.find((x) => String(x.id) === v);
    // a function that belongs to a sector brings the sector along, when none was chosen yet
    setF({ ...f, cargo_id: v, ...(c?.setor_id && !f.setor_id ? { setor_id: String(c.setor_id) } : {}) });
  };
  return (
    <>
      <Field label="Nome completo" obrigatorio><input className="input" {...campo("nome")} maxLength={160} autoComplete="off" /></Field>
      <div className="two">
        <Field label="CPF" hint="O eSocial pede o CPF de cada um.">
          <input className="input num" inputMode="numeric" value={f.cpf} onChange={(e) => setF({ ...f, cpf: mascaraCpf(e.target.value) })} placeholder="000.000.000-00" autoComplete="off" />
        </Field>
        <Field label="Data de nascimento"><input className="input" type="date" {...campo("nascimento")} /></Field>
      </div>
      <div className="two">
        <Field label="Sexo">
          <select className="input" {...campo("sexo")}>
            <option value="">Não informado</option><option value="F">Feminino</option><option value="M">Masculino</option>
          </select>
        </Field>
        <Field label="Matrícula" hint="A do eSocial, se a empresa usa."><input className="input" {...campo("matricula")} maxLength={30} autoComplete="off" /></Field>
      </div>
      <div className="two">
        <Field label="Admissão"><input className="input" type="date" {...campo("admissao")} /></Field>
        {unidades.length > 0 ? (
          <Field label="Unidade">
            <select className="input" value={f.unidade_id} onChange={(e) => setF({ ...f, unidade_id: e.target.value })}>
              <option value="">Sem unidade</option>
              {unidades.map((u) => <option key={u.id} value={String(u.id)}>{u.nome}{u.ativa ? "" : " (inativa)"}</option>)}
            </select>
          </Field>
        ) : <span aria-hidden />}
      </div>
      <div className="two">
        <Field label="Setor">
          <select className="input" value={f.setor_id} onChange={(e) => setF({ ...f, setor_id: e.target.value })} disabled={!estrutura}>
            <option value="">{estrutura ? "Sem setor" : semEstrutura}</option>
            {setores.map((s) => <option key={s.id} value={String(s.id)}>{s.nome}{s.ativo ? "" : " (inativo)"}</option>)}
            <option value={NOVO}>Outro: escrever um setor novo</option>
          </select>
        </Field>
        <Field label="Função">
          <select className="input" value={f.cargo_id} onChange={(e) => escolherCargo(e.target.value)} disabled={!estrutura}>
            <option value="">{estrutura ? "Sem função" : semEstrutura}</option>
            {ordenados.map((c) => <option key={c.id} value={String(c.id)}>{c.nome}{c.setor_id && c.setor_id !== setorEscolhido ? ` · ${nomeSetor(c.setor_id)}` : ""}</option>)}
            <option value={NOVO}>Outra: escrever uma função nova</option>
          </select>
        </Field>
      </div>
      {(f.setor_id === NOVO || f.cargo_id === NOVO) && (
        <div className="two">
          {f.setor_id === NOVO ? <Field label="Nome do setor novo" hint="Fica na estrutura da empresa."><input className="input" {...campo("setor_novo")} maxLength={120} autoFocus /></Field> : <span aria-hidden />}
          {f.cargo_id === NOVO ? <Field label="Nome da função nova" hint="Depois, ponha os riscos e os exames dela na página da empresa."><input className="input" {...campo("cargo_novo")} maxLength={120} /></Field> : <span aria-hidden />}
        </div>
      )}
      <div className="two">
        <Field label="Celular" hint="Com DDD, para a convocação pelo WhatsApp."><input className="input" inputMode="tel" {...campo("telefone")} placeholder="(11) 98765-4321" /></Field>
        <Field label="E-mail"><input className="input" type="email" {...campo("email")} /></Field>
      </div>
      <label className="row small" style={{ gap: 8 }}>
        <input type="checkbox" checked={f.pcd} onChange={(e) => setF({ ...f, pcd: e.target.checked })} />Pessoa com deficiência (PcD)
      </label>
      <Field label="Observações" hint="Só o administrativo. Nada de saúde aqui: isso fica no prontuário.">
        <textarea className="input" rows={2} {...campo("observacoes")} maxLength={1000} />
      </Field>
    </>
  );
}

/** A new worker, of the company chosen (`empresaId`: already chosen; `fixa`: the only one, as in the company's page). */
export function NovoColaborador({ empresaId, fixa, onClose }: { empresaId?: number; fixa?: boolean; onClose: () => void }) {
  const act = useAction();
  const toast = useToast();
  const fid = useId();
  const [empresa, setEmpresa] = useState(empresaId ? String(empresaId) : "");
  const [f, setF] = useState<FormTrab>(TRAB_VAZIO);
  const { data: est } = useData<Empresa>(empresa ? `/oc/empresas/${empresa}` : null);
  const falta = !empresa ? "Escolha a empresa." : faltaTrab(f);
  const trocarEmpresa = (v: string) => {
    setEmpresa(v);
    // the sector, the function and the unit belong to the company
    setF({ ...f, unidade_id: "", setor_id: "", cargo_id: "" });
  };
  const salvar = async () => {
    if (falta) return;
    const r = await act(() => api.post<{ id: number }>("/oc/trabalhadores", { empresa_id: Number(empresa), ...corpoTrab(f) }));
    if (!r) return;
    onClose();
    toast(`${first(f.nome)} cadastrado(a).`, false, { rotulo: "Abrir", fazer: () => navigate(`/colaboradores/${r.id}`) });
  };
  return (
    <Drawer title="Novo colaborador" sub={fixa && est ? est.nome : "Os dados do cadastro. Os exames ficam no prontuário."} onClose={onClose}
      sujo={JSON.stringify(f) !== JSON.stringify(TRAB_VAZIO)}
      footer={<>
        <button type="button" className="btn ghost" onClick={onClose}>Cancelar</button>
        <button type="submit" form={fid} className="btn primary" disabled={!!falta} title={falta || undefined}>Cadastrar</button>
      </>}>
      <form id={fid} className="form" onSubmit={(e) => { e.preventDefault(); void salvar(); }}>
        {!fixa && <Field label="Empresa" obrigatorio><EmpresaSelect value={empresa} onChange={trocarEmpresa} /></Field>}
        <CamposColaborador f={f} setF={setF} estrutura={empresa ? est : null} semEstrutura={empresa ? "Carregando…" : "Escolha a empresa antes"} />
        {falta && f.nome && <p className="tiny muted" role="status">{falta}</p>}
      </form>
    </Drawer>
  );
}

/* ---------------------------------------------------------------- the list */
// the tabs, each with how many it holds; the narrower filters older links and the API still use open the nearest tab
const SITUACOES = [
  ["todos", "Todos"], ["atencao", "Precisam de exame"], ["vencendo", "Vencem em 30 dias"], ["sem_aso", "Sem ASO"], ["em_dia", "Em dia"], ["dados", "Faltam dados"],
] as const;
type Aba = (typeof SITUACOES)[number][0];
type FiltroSit = Aba | "urgente" | "vencido" | "pendente";
/** The filters that are only part of "Precisam de exame": the list keeps them, with a line that says so. */
const PARTE: Partial<Record<FiltroSit, string>> = {
  urgente: "Só os vencidos ou com exame pendente", vencido: "Só os vencidos", pendente: "Só os com exame pendente (retorno, mudança de riscos, demissional)",
};
const STATUS = [["", "Ativos e afastados"], ["desligado", "Desligados"], ["todos", "Todos"]] as const;

/** Whether a worker is in a filter: the same rule as the server's (app/ocupacional.py, lista_trabalhadores). */
function entra(t: TrabalhadorLinha, f: FiltroSit): boolean {
  const s = t.situacao;
  switch (f) {
    case "todos": return true;
    case "atencao": return s === "vencido" || s === "vencendo" || s === "sem_aso" || s === "pendente";
    case "urgente": return s === "vencido" || s === "pendente";
    case "dados": return t.faltam_dados.length > 0;
    default: return s === f;
  }
}

const VAZIO_SIT: Record<FiltroSit, [string, string]> = {
  todos: ["Ninguém aqui", "Nenhum colaborador com esses filtros."],
  atencao: ["Ninguém precisa de exame agora", "Os vencimentos e os exames pendentes de cada um aparecem aqui, para convocar a tempo."],
  vencido: ["Nenhum exame vencido", "Quem passar da data do periódico aparece aqui."],
  vencendo: ["Nada vencendo nos próximos 30 dias", "Quem tiver exame vencendo em 30 dias aparece aqui, para convocar com antecedência."],
  sem_aso: ["Todos têm ASO", "Quem ainda não fez o admissional aparece aqui."],
  pendente: ["Nenhum exame pendente", "Retorno ao trabalho, mudança de riscos e demissional que faltam aparecem aqui."],
  em_dia: ["Ninguém em dia ainda", "Quem estiver com todos os exames em dia aparece aqui."],
  urgente: ["Nada vencido nem pendente", "Exames vencidos e retorno, mudança de riscos ou demissional que faltam aparecem aqui."],
  dados: ["Cadastros completos", "Quem estiver sem CPF, data de nascimento ou função aparece aqui: sem eles não sai o ASO nem o eSocial."],
};
const LIMITE_API = 2000;  // the most the server sends at once

export default function Colaboradores() {
  const loc = useLocation();
  const acesso = useAcesso();
  const podeNovo = acesso.pode("empresas_editar") || acesso.pode("atend_editar");
  // the filters live in the address (?empresa=, ?situacao=, ?status=, ?busca=): the overview's links open them, a reload keeps them
  const empresa = /^\d+$/.test(loc.params.get("empresa") ?? "") ? loc.params.get("empresa")! : "";
  const pedido = loc.params.get("situacao") ?? "";
  const situacao: FiltroSit = SITUACOES.find(([k]) => k === pedido)?.[0] ?? (pedido in PARTE ? pedido as FiltroSit : "todos");
  const aba: Aba = situacao in PARTE ? "atencao" : situacao as Aba;
  const status = STATUS.find(([k]) => k === loc.params.get("status"))?.[0] ?? "";
  const [busca, setBusca] = useState(() => loc.params.get("busca") ?? "");
  const [q, setQ] = useState(() => busca.trim());
  useEffect(() => {
    const t = window.setTimeout(() => { setQ(busca.trim()); trocarEndereco({ busca: busca.trim() || null }); }, 300);
    return () => window.clearTimeout(t);
  }, [busca]);
  const qs = new URLSearchParams();
  if (empresa) qs.set("empresa_id", empresa);
  if (q) qs.set("busca", q);
  if (status) qs.set("status", status);
  const s = qs.toString();
  // everyone of the other filters, once: the tabs count from it and filter it here. Past the server's limit the counts
  // would be short, so then they are left out and the tab asks the server for its own list.
  const { data: base, error, reload } = useData<{ trabalhadores: TrabalhadorLinha[] }>(`/oc/trabalhadores${s ? `?${s}` : ""}`, 0, true);
  const cheia = !!base && base.trabalhadores.length >= LIMITE_API;
  const { data: doServidor, error: erroSit } = useData<{ trabalhadores: TrabalhadorLinha[] }>(
    cheia && situacao !== "todos" ? `/oc/trabalhadores?${s ? `${s}&` : ""}situacao=${situacao}` : null, 0, true);
  const data = !base ? null : situacao === "todos" ? base : cheia ? doServidor : { trabalhadores: base.trabalhadores.filter((t) => entra(t, situacao)) };
  const abas = SITUACOES.map(([k, l]) => [k, l, base && !cheia ? base.trabalhadores.filter((t) => entra(t, k)).length : undefined] as const);
  const [novo, setNovo] = useState(false);
  const filtrado = !!(empresa || q || situacao !== "todos" || status);
  const importar = `/importar${empresa ? `?empresa=${empresa}` : ""}`;

  return (
    <>
      <PageHead title="Colaboradores" sub="Os trabalhadores das empresas clientes e a situação dos exames de cada um.">
        <div className="oce-acoes">
          {acesso.pode("empresas_editar") && <a className="btn" href={importar} onClick={onLink(importar)}><FolderInput size={16} aria-hidden />Importar planilha</a>}
          {podeNovo && <button type="button" className="btn primary" onClick={() => setNovo(true)}><Plus size={16} aria-hidden />Novo colaborador</button>}
        </div>
      </PageHead>
      <section className="card flush" aria-label="Colaboradores">
        <div style={{ padding: "12px 16px 0" }}>
          <Abas rotulo="Situação dos exames" abas={abas} aba={aba} setAba={(k) => trocarEndereco({ situacao: k === "todos" ? null : k })} />
        </div>
        <div className="oce-barra">
          <div className="oce-filtros">
            <EmpresaSelect todas value={empresa} onChange={(v) => trocarEndereco({ empresa: v || null })} />
            <select className="input" style={{ width: "auto" }} aria-label="Quem aparece" value={status} onChange={(e) => trocarEndereco({ status: e.target.value || null })}>
              {STATUS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </div>
          <label className="search">
            <Search size={15} aria-hidden />
            <input className="input" type="search" placeholder="Nome, CPF ou matrícula" value={busca} onChange={(e) => setBusca(e.target.value)} aria-label="Buscar colaborador pelo nome, CPF ou matrícula" />
          </label>
        </div>
        <div role="tabpanel" aria-label={SITUACOES.find(([k]) => k === aba)?.[1]}>
          {PARTE[situacao] && (
            <p className="small oce-parte" role="status">
              <span>{PARTE[situacao]}{data ? `: ${data.trabalhadores.length}` : ""}.</span>
              <button type="button" className="btn sm ghost" onClick={() => trocarEndereco({ situacao: "atencao" })}>Ver todos que precisam de exame</button>
            </p>
          )}
          {(error || erroSit) && !data ? <div style={{ padding: 16 }}><ErrorBox msg={error || erroSit || ""} retry={reload} /></div>
            : !data ? <Loading />
            : data.trabalhadores.length === 0 ? (
              q ? (
                <Vazio compacto cena="colaboradores" titulo="Ninguém com essa busca" acao={<button type="button" className="btn sm" onClick={() => setBusca("")}>Limpar a busca</button>}>
                  Confira o nome, os números do CPF ou a matrícula.
                </Vazio>
              ) : filtrado ? (
                <Vazio compacto cena={situacao === "todos" ? "colaboradores" : "tudo-em-dia"} titulo={VAZIO_SIT[situacao][0]}>{VAZIO_SIT[situacao][1]}</Vazio>
              ) : (
                <Vazio cena="colaboradores" titulo="Nenhum colaborador ainda"
                  acao={podeNovo ? <div className="oce-acoes" style={{ justifyContent: "center" }}>
                    {acesso.pode("empresas_editar") && <a className="btn primary" href={importar} onClick={onLink(importar)}><FolderInput size={16} aria-hidden />Importar planilha</a>}
                    <button type="button" className="btn" onClick={() => setNovo(true)}><Plus size={16} aria-hidden />Novo colaborador</button>
                  </div> : undefined}>
                  Traga os colaboradores de cada empresa de uma planilha, ou cadastre um por um. A empresa também cadastra pelo portal dela.
                </Vazio>
              )
            ) : (
              <>
                <p className="small muted oce-conta" aria-live="polite">{plural(data.trabalhadores.length, "colaborador", "colaboradores")}{data.trabalhadores.length >= LIMITE_API ? " (os primeiros; use a busca ou a empresa para achar os outros)" : ""}</p>
                <TabelaColaboradores linhas={data.trabalhadores} mostrarEmpresa={!empresa} />
              </>
            )}
        </div>
      </section>
      {novo && <NovoColaborador empresaId={empresa ? Number(empresa) : undefined} onClose={() => setNovo(false)} />}
    </>
  );
}
