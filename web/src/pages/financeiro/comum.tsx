/** What the Financeiro tabs share: the period (day, week, month) kept in the address, the charge's actions, the
 *  "Registrar recebimento" panel, the bars of where the money comes from and goes, and the receipt of a payment. */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, MoreHorizontal, Paperclip, X } from "lucide-react";
import { useAcesso, useApp } from "../../App";
import { abreConfig, PECA_AO_RESPONSAVEL } from "../../lib/configuracoes";
import { api, type ApiError } from "../../lib/api";
import { DIAS, dm, isoDate, money, monthName, parse } from "../../lib/format";
import { navigate, onLink, useLocation } from "../../lib/router";
import { Drawer, Field, useAction, useConfirmar, useToast } from "../../components/ui";
import { linkWhatsapp, numeroWhatsapp } from "../../components/WhatsApp";
import { Icone } from "../../components/Desenhos";
import { EnviarArquivo } from "../../components/EnviarArquivo";
import type { Charge, Devedor, FormaPg, LinhaCobranca, Periodo, TipoCusto } from "../../lib/types";
import { numero } from "./numero";
import "./financeiro.css";

/** A patient's name in a list of money: the way to their record for whoever may open it, plain text for the others. */
export function NomePaciente({ id, nome }: { id: number; nome: string }) {
  const ver = useAcesso().pode("pacientes_ver");
  return ver ? <a className="fin-link" href={`/pacientes/${id}?aba=financeiro`} onClick={onLink(`/pacientes/${id}?aba=financeiro`)}>{nome}</a> : <span>{nome}</span>;
}

/* ---------------------------------------------------------------- the clinic's names for the categories */
// Navid Medicina do Trabalho: the server's categories (app/custos.py CATEGORIAS, app/financeiro.py ENTRADAS and SAIDAS)
// were a psychology practice's. The keys stay, so nothing already registered moves; each screen shows the clinic's name
// for them, and the ones with no meaning for a clinic leave the choices (an old entry under one keeps its own name).

/** The cash-flow category of the companies' invoices (app/faturamento.py). */
export const CATEGORIA_FATURAS = "medicina_trabalho";

/** A cost's category: [name, group], or null when it is not offered to a clinic. */
const CUSTOS_OC: Record<string, [string, string] | null> = {
  sublocacao: null,  // a room by the hour, priced per session
  carne_leao: null,  // an individual's income tax
  crp: ["Anuidade do CRM e dos conselhos", "Clínica e equipe"],
  supervisao: ["Laboratório parceiro (exames terceirizados)", "Exames e equipamentos"],
  terapia_pessoal: ["Calibração do audiômetro e dos aparelhos", "Exames e equipamentos"],
  ludico: ["Material de coleta e descartáveis", "Exames e equipamentos"],
  video: ["Equipamentos médicos (aluguel e manutenção)", "Exames e equipamentos"],
  testes: ["Testes psicológicos (avaliação psicossocial)", "Exames e equipamentos"],
  equipamentos: ["Computadores e impressoras", "Tecnologia"],
  sistema: ["Software e sistemas", "Tecnologia"],
  cursos: ["Cursos e formação da equipe", "Clínica e equipe"],
  eventos: ["Congressos e eventos", "Clínica e equipe"],
  livros: ["Livros, normas e assinaturas", "Clínica e equipe"],
  material: ["Material de escritório e consumo", "Clínica e equipe"],
  seguro_prof: ["Seguro de responsabilidade profissional", "Clínica e equipe"],
  secretaria: ["Recepção", "Pessoas"],
  inss: ["INSS do pró-labore", "Impostos e taxas"],
  alvara: ["Alvará, vigilância sanitária e taxas", "Impostos e taxas"],
  diretorios: ["Diretórios e plataformas", "Divulgação"],
};
/** How a cost of these categories usually repeats, for a clinic: the server's "% of what comes in" counts only the
 *  patients' charges (app/custos.py), never the companies' invoices. */
const TIPO_CUSTO_OC: Record<string, TipoCusto> = { simples: "mensal", taxas_pagamento: "mensal", terapia_pessoal: "anual" };
const GRUPOS_OC: Record<string, string> = { "Profissão": "Clínica e equipe" };

/** A cost category's name in the clinic's words. */
export const nomeCusto = (chave: string, nome: string) => CUSTOS_OC[chave]?.[0] ?? nome;
/** The costs' catalog as a clinic chooses from it: its names, its groups, and only what a clinic pays. */
export function catalogoCustos<T extends { chave: string; nome: string; grupo: string; tipo: TipoCusto }>(catalogo: T[]): T[] {
  return catalogo.filter((c) => CUSTOS_OC[c.chave] !== null).map((c) => {
    const oc = CUSTOS_OC[c.chave];
    return { ...c, nome: oc?.[0] ?? c.nome, grupo: oc?.[1] ?? GRUPOS_OC[c.grupo] ?? c.grupo, tipo: TIPO_CUSTO_OC[c.chave] ?? c.tipo };
  });
}
/** The ways a new cost repeats, for a clinic: never per session nor a share of the patients' charges. */
export const tiposCusto = <T extends { chave: TipoCusto }>(tipos: T[]) => tipos.filter((t) => t.chave !== "por_sessao" && t.chave !== "percentual");

/** Income of "Outra fonte": the clinic's name, or null when it is not offered. */
const ENTRADAS_OC: Record<string, string | null> = {
  [CATEGORIA_FATURAS]: "Fatura de empresa", palestra: "Palestra ou treinamento", supervisao: null, aula: "Aula ou curso",
  laudo: "Avaliação ou laudo avulso", sublocacao: "Sublocação de sala",
};
export const nomeEntrada = (chave: string, nome: string) => ENTRADAS_OC[chave] ?? nome;
export const entradasDaClinica = <T extends { chave: string; nome: string }>(xs: T[]) =>
  xs.filter((x) => ENTRADAS_OC[x.chave] !== null).map((x) => ({ ...x, nome: nomeEntrada(x.chave, x.nome) }));

/** Taxes paid: the individual's carnê-leão is not a clinic's. */
const IMPOSTOS_OC: Record<string, string | null> = { carne_leao: null, inss: "INSS do pró-labore e da folha" };
export const nomeImposto = (chave: string, nome: string) => IMPOSTOS_OC[chave] ?? nome;
export const impostosDaClinica = <T extends { chave: string; nome: string }>(xs: T[]) =>
  xs.filter((x) => IMPOSTOS_OC[x.chave] !== null).map((x) => ({ ...x, nome: nomeImposto(x.chave, x.nome) }));
export const RETIRADA = "Retirada dos sócios";

/** A movement's category in the clinic's words (the fluxo de caixa, the summary). */
export function nomeCategoria(m: { tipo: string; origem: string; categoria: string; nome_categoria: string }): string {
  if (m.origem === "custo") return nomeCusto(m.categoria, m.nome_categoria);
  if (m.origem === "externo") return nomeEntrada(m.categoria, m.nome_categoria);
  if (m.origem === "imposto") return nomeImposto(m.categoria, m.nome_categoria);
  if (m.origem === "retirada") return RETIRADA;
  return m.nome_categoria;
}

/* ---------------------------------------------------------------- numbers and days */
export { numero };
/** Money always with its cents, in tables, numbers and documents alike; the short "R$ 5 mil" only on a chart's axis. */
export const reais = (v: number) => money(v, true);

/** Why a cost's value can't be saved ('' when it can): a number, above zero, and up to 100 for a percentage. */
export function erroValor(texto: string, pct?: boolean): string {
  if (!texto.trim()) return "";
  const v = numero(texto);
  return Number.isNaN(v) ? `Escreva só o número, como ${pct ? "6 ou 2,5" : "2.500 ou 2.500,50"}.` : v <= 0 ? "O valor precisa ser maior que zero."
    : pct && v > 100 ? "Use até 100%." : "";
}

/** Under a money field: how it was read ("= R$ 2.500,00"), or why it can't be, before anything is saved. */
export function Lido({ texto, pct }: { texto: string; pct?: boolean }) {
  if (!texto.trim()) return null;
  const erro = erroValor(texto, pct);
  if (erro) return <span className="fin-lido erro" role="alert">{erro}</span>;
  const v = numero(texto);
  return <span className="fin-lido">= {pct ? `${v.toLocaleString("pt-BR")}%` : reais(v)}</span>;
}
export const somaDias = (d: string, n: number) => { const x = parse(d); x.setDate(x.getDate() + n); return isoDate(x); };
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** "14 de outubro", with the year when it is not this year's. */
export function diaLongo(d: string, hoje: string): string {
  const x = parse(d);
  return `${x.getDate()} de ${monthName(x.getMonth())}${d.slice(0, 4) !== hoje.slice(0, 4) ? ` de ${d.slice(0, 4)}` : ""}`;
}
/** "Hoje", "Ontem", "Amanhã" or "qui., 15/10". */
export function diaCurto(d: string, hoje: string): string {
  if (d === hoje) return "Hoje";
  if (d === somaDias(hoje, -1)) return "Ontem";
  if (d === somaDias(hoje, 1)) return "Amanhã";
  return `${DIAS[parse(d).getDay()].slice(0, 3)}, ${dm(d)}`;
}

/* ---------------------------------------------------------------- the period */
export const PERIODOS: [Periodo, string][] = [["dia", "Dia"], ["semana", "Semana"], ["mes", "Mês"]];

/** The first and last day of the day, week (Monday to Sunday) or month that has `d`. */
export function intervalo(p: Periodo, d: string): [string, string] {
  if (p === "dia") return [d, d];
  const x = parse(d);
  if (p === "semana") { const seg = somaDias(d, -((x.getDay() + 6) % 7)); return [seg, somaDias(seg, 6)]; }
  return [`${d.slice(0, 8)}01`, isoDate(new Date(x.getFullYear(), x.getMonth() + 1, 0))];
}
function mover(p: Periodo, d: string, n: number): string {
  if (p === "dia") return somaDias(d, n);
  if (p === "semana") return somaDias(intervalo("semana", d)[0], 7 * n);
  const x = parse(`${d.slice(0, 8)}01`);
  return isoDate(new Date(x.getFullYear(), x.getMonth() + n, 1));
}
/** "Quarta, 14 de outubro", "12 a 18 de outubro", "28 de setembro a 4 de outubro", "Outubro de 2026". */
export function rotuloPeriodo(p: Periodo, de: string, ate: string, hoje: string): string {
  if (p === "dia") return `${cap(DIAS[parse(de).getDay()])}, ${diaLongo(de, hoje)}`;
  if (p === "mes") return `${cap(monthName(parse(de).getMonth()))} de ${de.slice(0, 4)}`;
  const a = parse(de), b = parse(ate);
  const ano = ate.slice(0, 4) !== hoje.slice(0, 4) || de.slice(0, 4) !== ate.slice(0, 4) ? ` de ${ate.slice(0, 4)}` : "";
  if (a.getMonth() === b.getMonth()) return `${a.getDate()} a ${b.getDate()} de ${monthName(b.getMonth())}${ano}`;
  return `${a.getDate()} de ${monthName(a.getMonth())}${de.slice(0, 4) !== ate.slice(0, 4) ? ` de ${de.slice(0, 4)}` : ""} a ${b.getDate()} de ${monthName(b.getMonth())}${ano}`;
}
/** A choice of the screen kept in the address (the period, Cobrança's filter, Custos' month): a new entry, so a reload
 *  keeps it and Back returns to the one before. null takes the parameter out. */
export function mudarEndereco(mudar: Record<string, string | null>) {
  const q = new URLSearchParams(location.search);
  for (const [k, v] of Object.entries(mudar)) { if (v === null) q.delete(k); else q.set(k, v); }
  const s = q.toString();
  history.pushState(null, "", `${location.pathname}${s ? `?${s}` : ""}`);
  window.dispatchEvent(new Event("diva:nav"));
}

/** The period chosen, from the address (&periodo=dia|semana|mes&data=YYYY-MM-DD): a link opens it, Back goes back. */
export function usePeriodo(hoje: string) {
  const loc = useLocation();
  const pedido = loc.params.get("periodo");
  const periodo: Periodo = pedido === "dia" || pedido === "semana" ? pedido : "mes";
  const bruto = loc.params.get("data") ?? "";
  const data = /^\d{4}-\d{2}-\d{2}$/.test(bruto) && !Number.isNaN(parse(bruto).getTime()) ? isoDate(parse(bruto)) : hoje;
  const [de, ate] = intervalo(periodo, data);
  const ir = (p: Periodo, d: string) => mudarEndereco({ periodo: p === "mes" ? null : p, data: d === hoje ? null : d });
  return { periodo, data, de, ate, ir, atual: de <= hoje && hoje <= ate, futuro: de > hoje, hoje };
}

/** A tab's first line, under the tabs: what it is (or its period) on the left, its actions on the right. */
export function Ferramentas({ children, acoes }: { children?: ReactNode; acoes?: ReactNode }) {
  return (
    <div className="fin-ferramentas">
      <div className="fin-ferramentas-t">{children}</div>
      {acoes && <div className="fin-ferramentas-a">{acoes}</div>}
    </div>
  );
}
export type PeriodoEscolhido = ReturnType<typeof usePeriodo>;

export function SeletorPeriodo({ per }: { per: PeriodoEscolhido }) {
  const { periodo, data, de, ate, ir, atual, hoje } = per;
  const nomes = { dia: ["Dia anterior", "Próximo dia", "Hoje"], semana: ["Semana anterior", "Próxima semana", "Esta semana"], mes: ["Mês anterior", "Próximo mês", "Este mês"] }[periodo];
  return (
    <div className="fin-periodo">
      <div className="toggle-row" role="group" aria-label="Período">
        {PERIODOS.map(([k, l]) => (
          <button key={k} type="button" aria-pressed={periodo === k} className={`opt ${periodo === k ? "on" : ""}`} onClick={() => ir(k, atual ? hoje : data)}>{l}</button>
        ))}
      </div>
      <div className="fin-nav">
        <button type="button" className="icon-btn" aria-label={nomes[0]} onClick={() => ir(periodo, mover(periodo, data, -1))}><ChevronLeft size={18} /></button>
        <b aria-live="polite">{rotuloPeriodo(periodo, de, ate, hoje)}</b>
        <button type="button" className="icon-btn" aria-label={nomes[1]} onClick={() => ir(periodo, mover(periodo, data, 1))}><ChevronRight size={18} /></button>
        {!atual && <button type="button" className="btn sm ghost" onClick={() => ir(periodo, hoje)}>{nomes[2]}</button>}
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- a small menu of less frequent actions */
export function Menu({ rotulo, itens }: { rotulo: string; itens: { texto: string; perigo?: boolean; fazer: () => void }[] }) {
  const [pos, setPos] = useState<{ top?: number; bottom?: number; right: number } | null>(null);
  const botao = useRef<HTMLButtonElement>(null);
  const lista = useRef<HTMLDivElement>(null);
  const aberto = !!pos;
  /** Beside the button: below it, or above when the window (or the phone's tab bar) comes first; null once the button
   *  left the window. */
  const lugar = () => {
    const r = botao.current?.getBoundingClientRect();
    if (!r || r.bottom < 0 || r.top > window.innerHeight) return null;
    const alto = itens.length * 38 + 12;
    const right = Math.max(8, window.innerWidth - r.right);
    const chao = window.innerHeight - (document.querySelector<HTMLElement>(".bottom-nav")?.offsetHeight ?? 0);
    return r.bottom + 4 + alto <= chao ? { top: r.bottom + 4, right } : { bottom: Math.max(8, window.innerHeight - r.top + 4), right };
  };
  useEffect(() => {
    if (!aberto) return;
    lista.current?.querySelector("button")?.focus({ preventScroll: true });
    const fora = (e: MouseEvent) => { if (!lista.current?.contains(e.target as Node) && !botao.current?.contains(e.target as Node)) setPos(null); };
    const tecla = (e: KeyboardEvent) => { if (e.key === "Escape") { setPos(null); botao.current?.focus(); } };
    // a scroll right after the click (the page bringing the button into view, a trackpad's momentum) must not close
    // it: the menu follows its button instead
    const seguir = () => setPos(lugar());
    document.addEventListener("mousedown", fora);
    document.addEventListener("keydown", tecla);
    window.addEventListener("scroll", seguir, true);
    window.addEventListener("resize", seguir);
    return () => {
      document.removeEventListener("mousedown", fora);
      document.removeEventListener("keydown", tecla);
      window.removeEventListener("scroll", seguir, true);
      window.removeEventListener("resize", seguir);
    };
  }, [aberto]);  // eslint-disable-line react-hooks/exhaustive-deps
  const abrir = () => setPos(pos ? null : lugar());
  if (!itens.length) return null;
  return (
    <>
      <button ref={botao} type="button" className="icon-btn" aria-label={rotulo} aria-haspopup="menu" aria-expanded={!!pos} onClick={abrir}><MoreHorizontal size={17} /></button>
      {pos && (
        <div ref={lista} className="fin-menu" role="menu" style={pos}>
          {itens.map((i) => <button key={i.texto} type="button" role="menuitem" className={i.perigo ? "perigo" : ""} onClick={() => { setPos(null); i.fazer(); }}>{i.texto}</button>)}
        </div>
      )}
    </>
  );
}

/* ---------------------------------------------------------------- a choice among a few options */
/** Buttons in a named group. Never inside a <label>: it would name only the first button, with all the text. */
export function Opcoes<T extends string>({ rotulo, opcoes, value, onChange }: { rotulo: string; opcoes: readonly (readonly [T, string])[]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="field">
      <span aria-hidden>{rotulo}</span>
      <div className="toggle-row wrap" role="radiogroup" aria-label={rotulo}>
        {opcoes.map(([k, l]) => <button key={k} type="button" role="radio" aria-checked={value === k} className={`opt ${value === k ? "on" : ""}`} onClick={() => onChange(k)}>{l}</button>)}
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- how a cost repeats */
/** A cost's repetition as a form keeps it (app/custos.py): the kind and what each needs. `inicio` is the first month of a
 *  rule by month, `inicioDia` the first day of a rule by day or week; `dias` the weekdays (Monday is 0). */
export interface RepeticaoForm { tipo: TipoCusto; unidade: "dia" | "semana" | "mes"; a_cada: string; dias: number[]; dia: string; inicio: string; inicioDia: string; parcelas: string }
export const SEMANA_CURTA = ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"];
const REPETEM: TipoCusto[] = ["diaria", "semanal", "quinzenal", "mensal", "bimestral", "trimestral", "semestral", "anual", "intervalo"];
/** By what a repeating kind goes: days, weeks or months ("" when it does not repeat). */
export function unidadeDo(f: Pick<RepeticaoForm, "tipo" | "unidade">): "" | "dia" | "semana" | "mes" {
  if (f.tipo === "intervalo") return f.unidade;
  if (f.tipo === "diaria") return "dia";
  if (f.tipo === "semanal" || f.tipo === "quinzenal") return "semana";
  return ["mensal", "bimestral", "trimestral", "semestral", "anual", "parcelada"].includes(f.tipo) ? "mes" : "";
}
/** A weekday of an ISO day, Monday as 0. */
export const diaDaSemana = (iso: string) => (new Date(`${iso}T12:00:00`).getDay() + 6) % 7;
export function repeticaoInicial(hoje: string, tipo: TipoCusto = "mensal"): RepeticaoForm {
  return { tipo, unidade: "dia", a_cada: "3", dias: [diaDaSemana(hoje)], dia: String(Number(hoje.slice(8, 10)) || 10), inicio: hoje.slice(0, 7), inicioDia: hoje, parcelas: "10" };
}
/** What the API takes for the repetition (POST /api/custos, PUT /api/custos/{id}). */
export function camposRepeticao(f: RepeticaoForm): Record<string, unknown> {
  const u = unidadeDo(f);
  const out: Record<string, unknown> = { tipo: f.tipo };
  if (f.tipo === "intervalo") Object.assign(out, { unidade: f.unidade, a_cada: Number(f.a_cada) });
  if (u === "mes") Object.assign(out, { dia: Number(f.dia) || 10, inicio: f.inicio });
  if (u === "dia" || u === "semana") out.inicio = f.inicioDia;
  if (u === "semana") out.dias_semana = f.dias;
  if (f.tipo === "parcelada") out.parcelas = Number(f.parcelas);
  if (f.tipo === "por_sessao" || f.tipo === "percentual") out.inicio = f.inicio;
  return out;
}
/** Why the repetition can't be saved yet ('' when it can). */
export function erroRepeticao(f: RepeticaoForm): string {
  const u = unidadeDo(f);
  const max = { dia: 366, semana: 52, mes: 24 }[f.unidade];
  if (f.tipo === "intervalo" && !(Number(f.a_cada) >= 1 && Number(f.a_cada) <= max)) return `A cada: de 1 a ${max}.`;
  if (u === "mes" && !(Number(f.dia) >= 1 && Number(f.dia) <= 31)) return "Dia do vencimento: de 1 a 31.";
  if ((u === "dia" || u === "semana") && !f.inicioDia) return "Escolha o primeiro dia.";
  if (u === "semana" && !f.dias.length) return "Escolha pelo menos um dia da semana.";
  if (f.tipo === "parcelada" && !(Number(f.parcelas) >= 2)) return "Parcelas: 2 ou mais.";
  return "";
}

/** "Como se repete" and what each kind asks: every n days, weeks or months, the weekdays, the day of the month, the first
 *  day or month, the installments. */
export function Repeticao({ f, set, tipos, mostrarTipo = true, editando = false }: {
  f: RepeticaoForm; set: (m: Partial<RepeticaoForm>) => void; tipos: { chave: TipoCusto; nome: string }[]; mostrarTipo?: boolean;
  /** a rule's changes: its first day stays (a new way of repeating asks from when, outside) */
  editando?: boolean;
}) {
  const u = unidadeDo(f);
  const repete = tipos.filter((t) => REPETEM.includes(t.chave)), outros = tipos.filter((t) => !REPETEM.includes(t.chave));
  const marcar = (d: number) => set({ dias: f.dias.includes(d) ? f.dias.filter((x) => x !== d) : [...f.dias, d].sort() });
  return (
    <>
      {mostrarTipo && (
        <Field label="Como se repete">
          <select className="input" value={f.tipo} onChange={(e) => {
            const tipo = e.target.value as TipoCusto;
            set({ tipo, ...(tipo === "quinzenal" && f.dias.length > 1 ? { dias: f.dias.slice(0, 1) } : {}) });
          }}>
            <optgroup label="Repete">{repete.map((t) => <option key={t.chave} value={t.chave}>{t.nome}</option>)}</optgroup>
            {outros.length > 0 && <optgroup label="Outros">{outros.map((t) => <option key={t.chave} value={t.chave}>{t.nome}</option>)}</optgroup>}
          </select>
        </Field>
      )}
      {f.tipo === "intervalo" && (
        <div className="two">
          <Field label="A cada"><input className="input" inputMode="numeric" value={f.a_cada} onChange={(e) => set({ a_cada: e.target.value.replace(/\D/g, "").slice(0, 3) })} /></Field>
          <Field label="De quê">
            <select className="input" value={f.unidade} onChange={(e) => set({ unidade: e.target.value as RepeticaoForm["unidade"] })}>
              <option value="dia">dias</option><option value="semana">semanas</option><option value="mes">meses</option>
            </select>
          </Field>
        </div>
      )}
      {u === "semana" && (
        <div className="field">
          <span id="rep-dias">{f.tipo === "quinzenal" ? "Em que dia da semana" : "Em que dias da semana"}</span>
          <div className="toggle-row wrap" role="group" aria-labelledby="rep-dias">
            {SEMANA_CURTA.map((nome, d) => (
              <button key={d} type="button" className={`opt ${f.dias.includes(d) ? "on" : ""}`} aria-pressed={f.dias.includes(d)}
                onClick={() => (f.tipo === "quinzenal" ? set({ dias: [d] }) : marcar(d))}>{nome}</button>
            ))}
          </div>
        </div>
      )}
      {(u === "dia" || u === "semana") && !editando && (
        <Field label="Começa em" hint={u === "semana" ? "A primeira conta cai no primeiro dia escolhido a partir desta data." : undefined}>
          <input className="input" type="date" value={f.inicioDia} onChange={(e) => set({ inicioDia: e.target.value })} />
        </Field>
      )}
      {u === "mes" && (
        <div className="two">
          <Field label="Dia do vencimento"><input className="input" inputMode="numeric" value={f.dia} onChange={(e) => set({ dia: e.target.value.replace(/\D/g, "").slice(0, 2) })} /></Field>
          <Field label={f.tipo === "anual" ? "Mês em que vence" : f.tipo === "parcelada" ? "Primeira parcela" : "A partir de"}>
            <input className="input" type="month" value={f.inicio} onChange={(e) => set({ inicio: e.target.value })} placeholder="AAAA-MM" />
          </Field>
        </div>
      )}
      {f.tipo === "parcelada" && (
        <Field label="Número de parcelas"><input className="input" inputMode="numeric" value={f.parcelas} onChange={(e) => set({ parcelas: e.target.value.replace(/\D/g, "").slice(0, 3) })} /></Field>
      )}
    </>
  );
}

/* ---------------------------------------------------------------- receiving a payment */
export const FORMAS: [FormaPg, string][] = [["pix", "Pix"], ["dinheiro", "Dinheiro"], ["debito", "Débito"], ["credito", "Crédito"], ["transferencia", "Transferência"], ["link", "Link de pagamento"]];
export const nomeForma = (f?: string) => ({ pix: "Pix", dinheiro: "dinheiro", debito: "débito", credito: "crédito", transferencia: "transferência", link: "link de pagamento", convenio: "convênio" } as Record<string, string>)[f ?? ""] ?? "";

/** `informado_em`: the patient said they paid (app/financeiro.informar), waiting for the psychologist to find it. */
type Cobravel = Pick<Charge, "id" | "descricao" | "valor" | "vencimento" | "convenio_id"> & { nome?: string; sem_convenio?: boolean; informado_em?: string | null };

type RespostaCobrar = Charge & { cobranca?: { automatico: boolean; texto: string; telefone: string } };
const CONFIGURAR_PIX = "/configuracoes?aba=pagamentos";

/** "Falta a chave Pix da clínica": the way to it for whoever opens Configurações, Pagamentos; the others read who to ask. */
export function FaltaChavePix({ children }: { children: ReactNode }) {
  const acesso = useAcesso();
  return (
    <div className="note brand row wrap" style={{ justifyContent: "space-between" }}>
      <span><b>Falta a chave Pix da clínica.</b> {children}</span>
      {abreConfig(acesso, "pagamentos") ? <a className="btn sm primary" href={CONFIGURAR_PIX} onClick={onLink(CONFIGURAR_PIX)}>Cadastrar chave Pix</a>
        : <span className="small muted">{PECA_AO_RESPONSAVEL}</span>}
    </div>
  );
}

/** "Cobrar via Pix": Navid's WhatsApp sends it by itself when it can (whatsapp.py); otherwise the psychologist's own
 *  WhatsApp opens with the message. The tab is opened on the click itself: one opened after the answer is blocked.
 *  Without a Pix key (nor the Pix automático) the server refuses it: a window offers the key, or a plain reminder that
 *  asks how the patient prefers to pay. Render `janela` where the button is. */
export function useCobrarPix() {
  const acesso = useAcesso();
  const act = useAction();
  const toast = useToast();
  const [semChave, setSemChave] = useState<{ c: Pick<Charge, "id">; primeiro: string } | null>(null);
  const cobrar = async (c: Pick<Charge, "id">, primeiro: string, semPix = false) => {
    const aba = window.open("", "_blank");
    let faltaChave = false;
    const r = await act(async () => {
      try { return await api.post<RespostaCobrar>(`/charges/${c.id}/cobrar`, { manual: true, ...(semPix ? { sem_pix: true } : {}) }); }
      catch (e) { if ((e as ApiError).status === 409 && /chave Pix/.test((e as Error).message)) { faltaChave = true; return null; } throw e; }
    });
    const cb = r?.cobranca;
    if (!r || !cb || cb.automatico || !numeroWhatsapp(cb.telefone)) {
      aba?.close();
      if (faltaChave) setSemChave({ c, primeiro });
      else if (r) toast(cb?.automatico ? `Cobrança enviada pelo WhatsApp para ${primeiro}.` : `Cobrança registrada. Falta o WhatsApp de ${primeiro} no cadastro para enviar.`);
      return;
    }
    if (aba) aba.location.href = linkWhatsapp(cb.telefone, cb.texto);
    else window.location.href = linkWhatsapp(cb.telefone, cb.texto);
    toast(`Mensagem de cobrança pronta no seu WhatsApp para ${primeiro}.`);
  };
  const janela = semChave && (
    <Drawer centro pequeno title="Falta a chave Pix da clínica" onClose={() => setSemChave(null)} footer={<>
      <button type="button" className="btn ghost" onClick={() => setSemChave(null)}>Agora não</button>
      {abreConfig(acesso, "pagamentos") && <a className="btn" href={CONFIGURAR_PIX} onClick={(e) => { setSemChave(null); onLink(CONFIGURAR_PIX)(e); }}>Cadastrar chave Pix</a>}
      <button type="button" className="btn primary" onClick={() => { const x = semChave; setSemChave(null); void cobrar(x.c, x.primeiro, true); }}>Enviar só o lembrete</button>
    </>}>
      <p style={{ margin: 0 }}>Sem a chave, a mensagem não diz para onde pagar. {abreConfig(acesso, "pagamentos") ? "Cadastre a chave em Configurações, Pagamentos, ou envie" : "Peça ao(à) responsável pela clínica para cadastrar a chave, ou envie"} só um lembrete do pagamento, pedindo que {semChave.primeiro} diga como prefere pagar.</p>
    </Drawer>
  );
  return { cobrar, janela };
}

/** A plan's session that did not happen (missed, called off too late) charged to the patient: a private charge with
 *  the patient's price and the Pix. */
export async function cobrarDoPaciente(act: ReturnType<typeof useAction>, confirmar: ReturnType<typeof useConfirmar>, c: Cobravel) {
  if (await confirmar({ titulo: `Passar a cobrança para ${c.nome ?? "o paciente"}?`, confirmar: "Passar para o paciente",
    texto: `${c.descricao}. O convênio não paga sessão que não aconteceu: ela vira uma cobrança particular, com o valor do paciente e o Pix.` }))
    act(() => api.post(`/charges/${c.id}/particular`, {}), "A cobrança passou para o paciente.");
}

/** "Registrar recebimento": how it was paid (the plan's sessions: what it refused, the glosa) and when. What the patient said they paid
 *  comes filled in (Pix, on the day they said it), to be confirmed against the bank. */
export function ReceberDrawer({ c, onClose }: { c: Cobravel; onClose: () => void }) {
  const { ov } = useApp();
  const act = useAction();
  const hoje = ov?.agora.slice(0, 10) ?? "";
  const conv = !!c.convenio_id;
  const avisou = !conv && c.informado_em ? c.informado_em.slice(0, 10) : "";
  const [forma, setForma] = useState<FormaPg>(conv ? "convenio" : "pix");
  const [quando, setQuando] = useState(avisou && avisou <= hoje ? avisou : hoje);
  const [glosa, setGlosa] = useState("");
  const [motivo, setMotivo] = useState("");
  const g = glosa.trim() ? numero(glosa) : 0;
  const erro = Number.isNaN(g) || g < 0 ? "A glosa precisa ser um valor em reais." : g > c.valor ? "A glosa não pode passar do valor da sessão." : !quando || quando > hoje ? "Escolha um dia até hoje." : "";
  const salvar = async () => {
    const body: Record<string, unknown> = { forma, pago_em: quando };
    if (conv && g > 0) Object.assign(body, { glosa: g, glosa_motivo: motivo });
    if (await act(() => api.post(`/charges/${c.id}/pagar`, body), "Recebimento registrado.") !== null) onClose();
  };
  return (
    <Drawer title={c.nome ? `${avisou ? "Confirmar o pagamento" : "Registrar o recebimento"} de ${c.nome.split(" ")[0]}` : "Registrar recebimento"} sub={`${c.descricao}, ${reais(c.valor)}`} onClose={onClose}
      footer={<><button type="button" className="btn ghost" onClick={onClose}>Cancelar</button><button type="button" className="btn primary" disabled={!!erro} onClick={salvar}>{avisou ? "Confirmar recebimento" : "Registrar recebimento"}</button></>}>
      <div className="form">
        {avisou && <p className="note small" style={{ margin: 0 }}>{c.nome?.split(" ")[0] ?? "O paciente"} avisou em {dm(avisou)} que pagou. Confira no extrato do banco antes de confirmar.</p>}
        {conv ? <p className="small muted">Sessão paga pelo convênio. Se ele pagou menos, escreva a diferença como glosa.</p> : (
          <Opcoes rotulo="Como foi pago" opcoes={FORMAS} value={forma} onChange={setForma} />
        )}
        <Field label="Recebido em"><input className="input" type="date" value={quando} max={hoje} onChange={(e) => setQuando(e.target.value)} /></Field>
        {conv && (
          <div className="two">
            <Field label="Glosa (R$)"><input className="input" inputMode="decimal" value={glosa} placeholder="0,00" onChange={(e) => setGlosa(e.target.value)} /></Field>
            <Field label="Motivo da glosa"><input className="input" value={motivo} maxLength={200} onChange={(e) => setMotivo(e.target.value)} disabled={!(g > 0)} /></Field>
          </div>
        )}
        {erro && (glosa || quando) && <p className="small" role="alert" style={{ color: "var(--bad)" }}>{erro}</p>}
      </div>
    </Drawer>
  );
}

/** "Paciente avisou": the patient said they paid; the psychologist didn't find it in the bank. The charge stays open. */
export function useNaoEncontrei() {
  const act = useAction();
  const confirmar = useConfirmar();
  return async (c: Pick<Cobravel, "id" | "nome" | "descricao" | "valor">) => {
    const primeiro = c.nome?.split(" ")[0] ?? "O paciente";
    if (await confirmar({ titulo: `Não encontrou o pagamento de ${primeiro}?`, confirmar: "Não encontrei", cancelar: "Cancelar",
      texto: `${c.descricao}, ${reais(c.valor)}. O aviso sai daqui e a cobrança continua em aberto. ${primeiro} vê no app que o pagamento não foi confirmado e pode avisar de novo.` }))
      act(() => api.post(`/charges/${c.id}/nao-encontrei`, {}), "Aviso retirado. A cobrança continua em aberto.");
  };
}

/** A charge's state in words: paid, due today, overdue, not due yet (neutral: nothing to do yet), cancelled. */
export function situacaoCobranca(c: Pick<Charge, "status" | "vencimento">, hoje: string): [string, "ok" | "warn" | "bad" | "outline"] {
  if (c.status === "pago") return ["Pago", "ok"];
  if (c.status === "cancelada") return ["Cancelada", "outline"];
  if (c.status === "atrasado") return ["Atrasado", "bad"];
  return c.vencimento === hoje ? ["Vence hoje", "warn"] : ["A vencer", "outline"];
}

/** A paid charge's receipts: the comprovante sent (the server's e-mail, or marked sent), only prepared (it waits in
 *  Automações, Mensagens), and the Receita Saúde receipt. `recibo_enviado_em` missing means not sent. */
type Recibos = { recibo_enviado_em?: string | null; receita_em?: string | null };
const MENSAGENS = "/automacoes?aba=mensagens";

/** A charge's actions where it is listed: collect (Pix), received, receipt; less used ones in the menu (cancel,
 *  undo a payment registered by mistake, reopen a cancelled one). What the patient said they paid: confirm or not found. */
export function AcoesCobranca({ c }: { c: Cobravel & Recibos & Pick<Charge, "status" | "cobrado_em" | "recibo_em" | "pago_em" | "valor_original"> }) {
  const cobra = useAcesso().pode("financeiro_cobrar");
  const act = useAction();
  const toast = useToast();
  const confirmar = useConfirmar();
  const { cobrar, janela } = useCobrarPix();
  const naoEncontrei = useNaoEncontrei();
  const [receber, setReceber] = useState(false);
  const primeiro = c.nome?.split(" ")[0] ?? "o paciente";
  const conv = !!c.convenio_id;
  const reabrir = () => act(() => api.post(`/charges/${c.id}/reabrir`, {}), "Cobrança reaberta.");
  const cancelar = async () => {
    if (!(await confirmar({ titulo: "Cancelar esta cobrança?", confirmar: "Cancelar cobrança", cancelar: "Manter a cobrança", perigo: true,
      texto: `${c.descricao}${c.nome ? `, de ${c.nome}` : ""}, ${reais(c.valor)}. Ela sai do que falta receber e para de ser cobrada.` }))) return;
    if (await act(() => api.post(`/charges/${c.id}/cancelar`, {})) !== null) toast("Cobrança cancelada.", false, { rotulo: "Desfazer", fazer: reabrir });
  };
  const desfazer = async () => {
    const volta = c.valor_original != null && Math.abs(c.valor_original - c.valor) >= 0.01 ? `, com o valor de antes do pacote (${reais(c.valor_original)})` : "";
    if (await confirmar({ titulo: `Desfazer o recebimento de ${reais(c.valor)}?`, confirmar: "Desfazer recebimento", cancelar: "Manter o recebimento", perigo: true,
      texto: `${c.descricao}. A cobrança volta a ficar em aberto${volta}.${c.recibo_enviado_em ? ` O comprovante já enviado a ${primeiro} não é desfeito.`
        : c.recibo_em ? ` O comprovante que ainda não saiu é descartado.` : ""}` }))
      act(() => api.post(`/charges/${c.id}/desfazer`, {}), "Recebimento desfeito.");
  };
  // a member who only sees the money: the server refuses every one of these, so none is offered
  if (!cobra) return c.status === "cancelada" ? <span className="fin-acoes"><span className="tiny muted">cancelada</span></span> : null;
  if (c.status === "cancelada") return (
    <span className="fin-acoes">
      <span className="tiny muted">cancelada</span>
      <Menu rotulo={`Mais ações: ${c.descricao}`} itens={[{ texto: "Reabrir cobrança", fazer: reabrir }]} />
    </span>
  );
  // the comprovante is prepared here; it goes by the server's e-mail when there is one, else from Automações, Mensagens
  const comprovante = async () => {
    if (await act(() => api.post(`/charges/${c.id}/recibo`, {})) === null) return;
    toast("Comprovante pronto. Acompanhe o envio em Automações, Mensagens.", false, { rotulo: "Abrir Mensagens", fazer: () => navigate(MENSAGENS) });
  };
  if (c.status === "pago") return (
    <span className="fin-acoes">
      {!conv && (c.recibo_em || c.receita_em) ? (
        <span className="fin-recibos">
          {c.recibo_enviado_em ? <span className="tiny muted">comprovante enviado</span>
            : c.recibo_em ? <a className="tiny" href={MENSAGENS} onClick={onLink(MENSAGENS)}>comprovante pronto para enviar</a> : null}
          {c.receita_em && <span className="tiny muted">recibo emitido (Receita Saúde)</span>}
        </span>
      ) : null}
      {!conv && !c.recibo_em && <button type="button" className="btn sm" onClick={comprovante}>Enviar comprovante</button>}
      <Menu rotulo={`Mais ações: ${c.descricao}`} itens={[{ texto: "Desfazer recebimento", fazer: desfazer }]} />
    </span>
  );
  // the plan won't pay a session that did not happen: the patient pays it, or nobody
  if (conv && c.sem_convenio) return (
    <span className="fin-acoes">
      <button type="button" className="btn sm" onClick={() => cobrarDoPaciente(act, confirmar, c)}>Cobrar do paciente</button>
      <Menu rotulo={`Mais ações: ${c.descricao}`} itens={[{ texto: "Cancelar cobrança", perigo: true, fazer: cancelar }]} />
    </span>
  );
  // the patient said they paid: find it in the bank, then confirm (the receipt goes) or say it wasn't there
  if (!conv && c.informado_em) return (
    <span className="fin-acoes">
      <button type="button" className="btn sm primary" onClick={() => setReceber(true)}>Confirmar recebimento</button>
      <button type="button" className="btn sm" onClick={() => naoEncontrei(c)}>Não encontrei</button>
      <Menu rotulo={`Mais ações: ${c.descricao}`} itens={[{ texto: "Cancelar cobrança", perigo: true, fazer: cancelar }]} />
      {receber && <ReceberDrawer c={c} onClose={() => setReceber(false)} />}
    </span>
  );
  return (
    <span className="fin-acoes">
      {!conv && <button type="button" className="btn sm" onClick={() => cobrar(c, primeiro)}>{c.cobrado_em ? "Cobrar de novo" : "Cobrar via Pix"}</button>}
      <button type="button" className="btn sm" onClick={() => setReceber(true)}>Registrar recebimento</button>
      <Menu rotulo={`Mais ações: ${c.descricao}`} itens={[{ texto: "Cancelar cobrança", perigo: true, fazer: cancelar }]} />
      {receber && <ReceberDrawer c={c} onClose={() => setReceber(false)} />}
      {janela}
    </span>
  );
}

/** "Cobrar tudo": everything a patient owes in one message, from the psychologist's own WhatsApp. Without a Pix key the
 *  message asks how the patient prefers to pay (financeiro.mensagem_devedor), and says so here. */
export function CobrarTudo({ d, chavePix, onClose }: { d: Devedor; chavePix: boolean; onClose: () => void }) {
  const acesso = useAcesso();
  const act = useAction();
  const toast = useToast();
  const [texto, setTexto] = useState(d.mensagem);
  const fone = numeroWhatsapp(d.telefone);
  const copiar = async () => {
    try { await navigator.clipboard.writeText(texto); toast("Texto copiado."); } catch { toast("Não deu para copiar. Selecione o texto e copie.", true); }
  };
  const marcar = () => act(() => api.post("/cobrancas/cobrar-tudo", { patient_id: d.patient_id }));
  return (
    <Drawer title={`Cobrar tudo de ${d.nome.split(" ")[0]}`} sub={`${d.n === 1 ? "1 sessão" : `${d.n} sessões`} em atraso, ${reais(d.total)}`} onClose={onClose}
      footer={<>
        <button type="button" className="btn" onClick={() => { copiar(); marcar(); }}>Copiar texto</button>
        {fone ? <a className="btn primary" href={linkWhatsapp(d.telefone, texto)} target="_blank" rel="noopener noreferrer" onClick={() => { marcar(); onClose(); }}><Icone nome="contato-whatsapp" size={16} />Abrir no WhatsApp</a>
          : <button type="button" className="btn primary" disabled>Abrir no WhatsApp</button>}
      </>}>
      {!chavePix && (
        <p className="note small" style={{ margin: 0 }}>Falta a chave Pix da clínica, então a mensagem pede que {d.nome.split(" ")[0]} diga como prefere pagar.{" "}
          {abreConfig(acesso, "pagamentos") ? <a href={CONFIGURAR_PIX} onClick={onLink(CONFIGURAR_PIX)}>Cadastrar chave Pix</a> : PECA_AO_RESPONSAVEL}</p>
      )}
      <Field label="Mensagem"><textarea className="input" rows={6} value={texto} onChange={(e) => setTexto(e.target.value)} /></Field>
      <p className="small muted">{fone ? "A conversa abre no seu WhatsApp com o texto pronto. Você confere e envia de lá." : "Falta o WhatsApp no cadastro do paciente. Dá para copiar o texto."}</p>
    </Drawer>
  );
}

/* ---------------------------------------------------------------- where the money comes from and goes */
export interface ItemBarra { chave: string; nome: string; valor: number; previsto: number }
/** One bar per item, largest first: what moved (solid) and what is still expected (hatched), the value beside it.
 *  `escala`: the largest value of lists drawn side by side, so their bars compare (money in and money out). */
export function Barras({ itens, cor, rotulo, previstos = true, escala }: { itens: ItemBarra[]; cor: string; rotulo: string; previstos?: boolean; escala?: number }) {
  const total = (i: ItemBarra) => i.valor + (previstos ? i.previsto : 0);
  const lista = itens.filter((i) => total(i) > 0);
  const max = Math.max(1, escala ?? 0, ...lista.map(total));
  if (!lista.length) return <p className="small muted">Nada neste período.</p>;
  return (
    <div className="fin-barras" role="list" aria-label={rotulo}>
      {lista.map((i) => (
        <div key={i.chave} className="fin-barra" role="listitem"
          aria-label={`${i.nome}: ${reais(i.valor)}${previstos && i.previsto ? `, mais ${reais(i.previsto)} previstos` : ""}`}>
          <span className="nome" title={i.nome}>{i.nome}</span>
          <span className="trilho" aria-hidden>
            {i.valor > 0 && <i className="real" style={{ width: `${(i.valor / max) * 100}%`, background: cor }} />}
            {previstos && i.previsto > 0 && <i className="prev" style={{ width: `${(i.previsto / max) * 100}%`, ["--cor" as string]: cor }} />}
          </span>
          <span className="num small">{i.valor > 0 || !previstos || !i.previsto ? <b>{reais(i.valor)}</b> : null}
            {previstos && i.previsto > 0 && <span className="muted">{i.valor > 0 ? " + " : ""}{reais(i.previsto)}{i.valor > 0 ? "" : " previsto"}</span>}</span>
        </div>
      ))}
    </div>
  );
}

/* ---------------------------------------------------------------- the receipt of a payment (photo or PDF) */
function dataUrl(f: Blob): Promise<string> {
  return new Promise((ok, falha) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => falha(new Error("Não deu para ler o arquivo.")); r.readAsDataURL(f); });
}
/** A photo goes smaller before it leaves (a phone's photo is 4 MB); a PDF goes as it is, up to 1.4 MB. */
async function prepararArquivo(f: File): Promise<string> {
  if (f.type === "application/pdf") {
    if (f.size > 1_400_000) throw new Error("O PDF passou de 1,4 MB. Tire uma foto do comprovante.");
    return dataUrl(f);
  }
  if (!f.type.startsWith("image/")) throw new Error("Envie uma foto ou um PDF.");
  const img = await createImageBitmap(f);
  const escala = Math.min(1, 1600 / Math.max(img.width, img.height));
  const cv = document.createElement("canvas");
  cv.width = Math.round(img.width * escala);
  cv.height = Math.round(img.height * escala);
  cv.getContext("2d")!.drawImage(img, 0, 0, cv.width, cv.height);
  return cv.toDataURL("image/jpeg", 0.82);
}

export function Comprovante({ value, onChange }: { value: string | null; onChange: (id: string | null) => void }) {
  const toast = useToast();
  const [enviando, setEnviando] = useState(false);
  const escolher = async (f: File | undefined) => {
    if (!f) return;
    setEnviando(true);
    try {
      const r = await api.post<{ id: string }>("/comprovantes", { dados: await prepararArquivo(f) });
      onChange(r.id);
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setEnviando(false);
    }
  };
  return (
    <div className="fin-comprovante">
      {value ? (
        <span className="row" style={{ gap: 8 }}>
          <Paperclip size={15} aria-hidden /><a href={`/api/comprovantes/${value}`} target="_blank" rel="noreferrer">Ver o comprovante</a>
          <button type="button" className="icon-btn" aria-label="Tirar o comprovante" onClick={() => onChange(null)}><X size={15} /></button>
        </span>
      ) : (
        <EnviarArquivo accept="image/*,application/pdf" desativado={enviando} rotulo={enviando ? "Enviando" : "Anexar comprovante"} aoEscolher={(f) => escolher(f[0])} />
      )}
    </div>
  );
}

/** A labelled value with its sign in words for screen readers: "+ R$ 200" (entrada) or "- R$ 180" (saída). */
export function Valor({ tipo, valor, previsto }: { tipo: "entrada" | "saida"; valor: number; previsto?: boolean }) {
  return (
    <span className={`fin-valor ${tipo} ${previsto ? "prev" : ""}`}>
      <span className="sr-only">{tipo === "entrada" ? "entrada de" : "saída de"} </span>
      <span aria-hidden>{tipo === "entrada" ? "+" : "-"} </span>{reais(valor)}
    </span>
  );
}

export const SITUACAO: Record<string, [string, "ok" | "warn" | "bad" | "outline"]> = {
  realizado: ["Realizado", "ok"], previsto: ["Previsto", "outline"], atrasado: ["Atrasado", "bad"],
};

export function NotaSessao({ c }: { c: Pick<LinhaCobranca, "nota"> }) {
  return c.nota ? <span className="fin-nota">{c.nota}</span> : null;
}

export function Secao({ titulo, sub, acoes, children, id }: { titulo: ReactNode; sub?: ReactNode; acoes?: ReactNode; children: ReactNode; id?: string }) {
  return (
    <section className="card fin-secao" id={id}>
      <div className="fin-secao-h">
        <div className="col" style={{ gap: 2 }}><h2 className="h3">{titulo}</h2>{sub && <span className="small muted">{sub}</span>}</div>
        {acoes && <div className="row wrap" style={{ gap: 8 }}>{acoes}</div>}
      </div>
      {children}
    </section>
  );
}
