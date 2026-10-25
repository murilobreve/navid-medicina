/** The sign-up fields shared by "Novo paciente" (and the waiting list) and the patient's Cadastro tab. */
import { Cena, Icone, type NomeCena } from "./Desenhos";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { api } from "../lib/api";
import { Field, useData } from "./ui";
import { ConvenioRapido } from "./Convenio";
import type { Convenio } from "../lib/types";

export interface Contato {
  cep: string; rua: string; numero: string; complemento: string; bairro: string; cidade: string; uf: string; pais: string;
  contato_preferido: "whatsapp" | "ligacao" | "email";
  genero: string; estado_civil: string; religiao: string; religiao_outra: string; profissao: string; escolaridade: string;
  emergencia_nome: string; emergencia_vinculo: string; emergencia_telefone: string; tipo: "particular" | "convenio"; convenio: string;
  dia_pagamento: string; forma_pagamento: FormaPagamento;
  convenio_id?: number | null; carteirinha?: string;  // the registered plan (Financeiro, Cobrança) and the card number
}
export type FormaPagamento = "" | "dinheiro" | "pix" | "debito" | "credito";
export const CONTATO_VAZIO: Contato = {
  cep: "", rua: "", numero: "", complemento: "", bairro: "", cidade: "", uf: "", pais: "Brasil",
  genero: "", estado_civil: "", religiao: "", religiao_outra: "", profissao: "", escolaridade: "",
  contato_preferido: "whatsapp", emergencia_nome: "", emergencia_vinculo: "", emergencia_telefone: "", tipo: "particular", convenio: "",
  dia_pagamento: "", forma_pagamento: "",
};
export const FREQUENCIAS: [string, string][] = [["semanal", "Semanal"], ["quinzenal", "Quinzenal"], ["mensal", "Mensal"]];
export const nomeFrequencia = (f: string) => FREQUENCIAS.find(([k]) => k === f)?.[1] ?? "Semanal";

type SetC = <K extends keyof Contato>(k: K, v: Contato[K]) => void;

/* ---------------------------------------------------------------- checks (the server checks the same) */
export const digitos = (s: string) => (s || "").replace(/\D/g, "");
const DDDS = new Set([11, 12, 13, 14, 15, 16, 17, 18, 19, 21, 22, 24, 27, 28, 31, 32, 33, 34, 35, 37, 38, 41, 42, 43, 44, 45, 46, 47, 48, 49,
  51, 53, 54, 55, 61, 62, 63, 64, 65, 66, 67, 68, 69, 71, 73, 74, 75, 77, 79, 81, 82, 83, 84, 85, 86, 87, 88, 89, 91, 92, 93, 94, 95, 96, 97, 98, 99]);
/** A mobile number with its area code: 11 digits, the third one a 9 (11987654321). From abroad: + the country code
 *  and the number, 8 to 15 digits (+351912345678). */
export const exterior = (s: string) => (s || "").trim().startsWith("+") && !digitos(s).startsWith("55");
export function celularOk(s: string): boolean {
  if (exterior(s)) { const d = digitos(s).length; return d >= 8 && d <= 15; }
  const n = digitos(s).replace(/^55(?=\d{11}$)/, "");
  return n.length === 11 && DDDS.has(Number(n.slice(0, 2))) && n[2] === "9";
}
/** The number as the field shows it: digits only, with the + of a number from abroad kept (+351912345678). */
export const telefoneParaCampo = (t: string | null | undefined) => ((t || "").trim().startsWith("+") ? "+" + digitos(t || "") : digitos(t || ""));
export function cpfOk(s: string): boolean {
  const n = digitos(s);
  if (n.length !== 11 || /^(\d)\1{10}$/.test(n)) return false;
  const dv = (k: number) => { let t = 0; for (let i = 0; i < k; i++) t += Number(n[i]) * (k + 1 - i); const r = (t * 10) % 11; return r === 10 ? 0 : r; };
  return dv(9) === Number(n[9]) && dv(10) === Number(n[10]);
}
export const emailOk = (s: string) => !s.trim() || /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s.trim());
/** What is wrong with a birth date ('' when it is fine or empty): a real day, not in the future, not before 1900. */
export function nascimentoErro(s: string, hoje: string): string {
  if (!s) return "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(s))) return "Confira a data de nascimento.";
  return s > hoje || s < "1900-01-01" ? "A data de nascimento precisa ser um dia que já passou." : "";
}
/** The price of a session as typed ("160" or "160,50"): between 1 and 100000. */
export function valorErro(s: string): string {
  const t = String(s ?? "").trim().replace(",", ".");
  if (!t) return "";
  const n = Number(t);
  return !/^\d+(\.\d+)?$/.test(t) || Number.isNaN(n) ? "Escreva só o número, por exemplo 160 ou 160,50." : n < 1 || n > 100000 ? "O valor precisa ficar entre 1 e 100000." : "";
}
/** Under 18 on the birth date given. */
export function menorDeIdade(nascimento: string | null | undefined, hoje: string): boolean {
  if (!nascimento || nascimentoErro(nascimento, hoje)) return false;
  const [a, m, d] = nascimento.split("-").map(Number), [ha, hm, hd] = hoje.slice(0, 10).split("-").map(Number);
  return ha - a - (hm < m || (hm === m && hd < d) ? 1 : 0) < 18;
}
const fmtCep = (s: string) => { const n = digitos(s).slice(0, 8); return n.length > 5 ? `${n.slice(0, 5)}-${n.slice(5)}` : n; };

/* ---------------------------------------------------------------- the places list, kept in the app (no internet needed) */
/** The 27 states, by their abbreviation: always here, even before the cities' list arrives. */
export const ESTADOS: [string, string][] = [["AC", "Acre"], ["AL", "Alagoas"], ["AM", "Amazonas"], ["AP", "Amapá"], ["BA", "Bahia"], ["CE", "Ceará"], ["DF", "Distrito Federal"], ["ES", "Espírito Santo"], ["GO", "Goiás"], ["MA", "Maranhão"], ["MG", "Minas Gerais"], ["MS", "Mato Grosso do Sul"], ["MT", "Mato Grosso"], ["PA", "Pará"], ["PB", "Paraíba"], ["PE", "Pernambuco"], ["PI", "Piauí"], ["PR", "Paraná"], ["RJ", "Rio de Janeiro"], ["RN", "Rio Grande do Norte"], ["RO", "Rondônia"], ["RR", "Roraima"], ["RS", "Rio Grande do Sul"], ["SC", "Santa Catarina"], ["SE", "Sergipe"], ["SP", "São Paulo"], ["TO", "Tocantins"]];
interface Localidades { estados: { uf: string; nome: string }[]; municipios: Record<string, string[]>; paises: string[] }
let carregando: Promise<Localidades> | null = null;
function useLocalidades() {
  const [d, setD] = useState<Localidades | null>(null);
  useEffect(() => {
    carregando ??= fetch("/lugares/localidades.json").then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.json(); });
    carregando.then(setD, () => { carregando = null; });
  }, []);
  return d;
}

/* ---------------------------------------------------------------- fields */
export const DICA_CELULAR = "Com DDD, só números. De fora do Brasil, comece com +.";

/** A mobile number typed as digits only, with the area code. Saving waits until it is right. No hint unless one is
 *  passed (the NOVO PACIENTE window has none): a wrong number says what is missing. */
export function Celular({ label, value, onChange, obrigatorio = true, hint, marcar, name }: { label: string; value: string; onChange: (v: string) => void; obrigatorio?: boolean; hint?: string; marcar?: boolean; name?: string }) {
  const [tocado, setTocado] = useState(false);
  const fora = exterior(value);
  const n = digitos(value);
  const erro = (n || (obrigatorio && tocado)) && !celularOk(value)
    ? fora ? "De fora do Brasil: + o código do país e o número, de 8 a 15 números."
      : n.length !== 11 ? `Digite o DDD e os 9 números, só números: ${n.length} de 11.` : "Confira o DDD e o 9 do início do celular."
    : "";
  // only digits; a + at the start is a number from abroad
  const limpa = (v: string) => { const t = v.trim(); return t.startsWith("+") ? "+" + digitos(t).slice(0, 15) : digitos(t).slice(0, 11); };
  return (
    <Field label={label} hint={erro || hint} obrigatorio={marcar}>
      <input name={name} className={`input ${erro ? "erro" : ""}`} inputMode="tel" autoComplete="tel" maxLength={16} placeholder="11987654321"
        value={fora ? value : n} onChange={(e) => onChange(limpa(e.target.value))} onBlur={() => setTocado(true)} aria-invalid={!!erro} aria-required={obrigatorio} />
    </Field>
  );
}

/** `obrigatorio`: the asterisk, and a word once the field was left empty. `aviso`: a line under the field, such as the
 *  record that already has this CPF, with its link. */
export function Cpf({ value, onChange, hint, obrigatorio, label = "CPF", aviso, leve, name }: { value: string; onChange: (v: string) => void; hint?: string; obrigatorio?: boolean;
  label?: string; aviso?: ReactNode; leve?: boolean; name?: string }) {
  const [tocado, setTocado] = useState(false);
  const n = digitos(value);
  const erro = n.length === 11 && !cpfOk(n) ? "Esse CPF não confere. Confira os números." : n.length > 0 && n.length < 11 ? `${n.length} de 11 números.`
    : obrigatorio && tocado && !n ? "O CPF é obrigatório." : "";
  const marcar = !!erro || (!!aviso && !leve);  // `leve`: the notice only informs, the field is not wrong
  const fmt = n.length > 9 ? `${n.slice(0, 3)}.${n.slice(3, 6)}.${n.slice(6, 9)}-${n.slice(9)}` : n.length > 6 ? `${n.slice(0, 3)}.${n.slice(3, 6)}.${n.slice(6)}` : n.length > 3 ? `${n.slice(0, 3)}.${n.slice(3)}` : n;
  return (
    <label className="field"><span>{label}{obrigatorio && <i className="obrig" aria-hidden> *</i>}</span>
      <input name={name} className={`input ${marcar ? "erro" : ""}`} inputMode="numeric" maxLength={14} placeholder="000.000.000-00" value={fmt}
        onChange={(e) => onChange(digitos(e.target.value).slice(0, 11))} onBlur={() => setTocado(true)} aria-invalid={marcar} aria-required={obrigatorio} />
      {(erro || hint) && <span className="hint">{erro || hint}</span>}
      {!erro && aviso && <span className="hint" role="status">{aviso}</span>}
    </label>
  );
}

/** The address in its parts. The CEP fills in street, district, city and state as soon as its 8 digits are typed. */
export function Endereco({ f, set }: { f: Contato; set: SetC }) {
  const loc = useLocalidades();
  const id = useId();
  const [cepMsg, setCepMsg] = useState("");
  const ultimo = useRef(digitos(f.cep));
  const setRef = useRef(set);
  setRef.current = set;
  const cep = digitos(f.cep);
  const noBrasil = !f.pais || f.pais === "Brasil";
  useEffect(() => {
    if (!noBrasil) return;  // the lookup knows only Brazilian CEPs; abroad everything is typed
    if (cep.length !== 8 || cep === ultimo.current) { if (cep.length < 8) setCepMsg(""); return; }
    ultimo.current = cep;
    let vivo = true;
    setCepMsg("");
    api.get<{ rua: string; bairro: string; cidade: string; uf: string; pais: string }>(`/cep/${cep}`).then((d) => {
      if (!vivo) return;
      const s = setRef.current;
      if (d.rua) s("rua", d.rua);
      if (d.bairro) s("bairro", d.bairro);
      s("cidade", d.cidade); s("uf", d.uf); s("pais", "Brasil");
      setCepMsg(d.rua ? "" : "Este CEP não tem rua: digite a rua e o bairro.");
    }, (e: Error) => { if (vivo) setCepMsg(e.message); });
    return () => { vivo = false; };
  }, [cep, noBrasil]);
  const brasil = noBrasil;
  const cidades = loc && f.uf ? loc.municipios[f.uf] ?? [] : [];
  // changing between Brazil and abroad: CEP and state follow different rules, so they start over
  const trocaPais = (v: string) => {
    const agora = !v || v === "Brasil";
    if (agora !== brasil) { set("cep", ""); set("uf", ""); set("cidade", ""); setCepMsg(""); }
    set("pais", v);
  };
  return (
    <fieldset className="field endereco" style={{ border: 0, padding: 0, margin: 0 }}>
      <span style={{ color: "var(--muted)" }}>Endereço</span>
      <div className="end-grade">
        <label className="field e-pais"><span>País</span>
          <input className="input" list={`${id}-paises`} value={f.pais} onChange={(e) => trocaPais(e.target.value)} autoComplete="country-name" />
          <datalist id={`${id}-paises`}>{loc?.paises.map((p) => <option key={p} value={p} />)}</datalist>
        </label>
        {brasil
          ? <label className="field e-cep"><span>CEP</span><input className="input" name="cep" inputMode="numeric" autoComplete="postal-code" placeholder="00000-000" value={fmtCep(f.cep)} onChange={(e) => set("cep", digitos(e.target.value).slice(0, 8))} /></label>
          : <label className="field e-cep"><span>Código postal</span><input className="input" autoComplete="postal-code" maxLength={20} value={f.cep} onChange={(e) => set("cep", e.target.value)} /></label>}
        <label className="field e-rua"><span>Rua</span><input className="input" autoComplete="address-line1" value={f.rua} onChange={(e) => set("rua", e.target.value)} /></label>
        <label className="field e-num"><span>Número</span><input className="input" value={f.numero} onChange={(e) => set("numero", e.target.value)} /></label>
        <label className="field e-comp"><span>Complemento</span><input className="input" placeholder="Apto, sala, bloco" value={f.complemento} onChange={(e) => set("complemento", e.target.value)} /></label>
        <label className="field e-bairro"><span>{brasil ? "Bairro" : "Bairro ou distrito"}</span><input className="input" value={f.bairro} onChange={(e) => set("bairro", e.target.value)} /></label>
        {brasil ? (
          <label className="field e-uf"><span>Estado</span>
            <select className="input" value={f.uf} onChange={(e) => { set("uf", e.target.value); set("cidade", ""); }}>
              <option value="">Escolha</option>
              {ESTADOS.map(([uf, nome]) => <option key={uf} value={uf}>{uf} - {nome}</option>)}
            </select>
          </label>
        ) : <label className="field e-uf"><span>Estado, província ou região</span><input className="input" autoComplete="address-level1" value={f.uf} onChange={(e) => set("uf", e.target.value)} /></label>}
        <label className="field e-cidade"><span>Cidade</span>
          <input className="input" list={brasil ? `${id}-cidades` : undefined} placeholder={brasil && !f.uf ? "Escolha o estado primeiro" : ""} value={f.cidade} onChange={(e) => set("cidade", e.target.value)} autoComplete="address-level2" />
          {brasil && <datalist id={`${id}-cidades`}>{cidades.map((c) => <option key={c} value={c} />)}</datalist>}
        </label>
      </div>
      {cepMsg && <span className="hint" aria-live="polite">{cepMsg}</span>}
    </fieldset>
  );
}

/* ---------------------------------------------------------------- who the patient is */
export const GENEROS = ["Feminino", "Masculino", "Não binário", "Outro", "Prefere não informar"];
export const ESTADOS_CIVIS = ["Solteiro(a)", "Casado(a)", "União estável", "Separado(a)", "Divorciado(a)", "Viúvo(a)"];
export const RELIGIOES = ["Católica", "Evangélica", "Espírita", "Umbanda", "Candomblé", "Judaica", "Islâmica", "Budista", "Sem religião", "Outra", "Prefere não informar"];
export const ESCOLARIDADES = ["Fundamental incompleto", "Fundamental completo", "Médio incompleto", "Médio completo", "Técnico", "Superior incompleto",
  "Superior completo", "Pós-graduação", "Mestrado", "Doutorado"];

function Escolha({ label, value, opcoes, onChange }: { label: string; value: string; opcoes: string[]; onChange: (v: string) => void }) {
  return (
    <Field label={label}>
      <select className="input" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">Escolha</option>
        {opcoes.map((o) => <option key={o} value={o}>{o}</option>)}
      </select>
    </Field>
  );
}

/** Gender and marital status, beside the birth date. */
export function Pessoa({ f, set }: { f: Contato; set: SetC }) {
  return (
    <>
      <Escolha label="Gênero" value={f.genero} opcoes={GENEROS} onChange={(v) => set("genero", v)} />
      <Escolha label="Estado civil" value={f.estado_civil} opcoes={ESTADOS_CIVIS} onChange={(v) => set("estado_civil", v)} />
    </>
  );
}

/** Profession (typed freely), schooling and religion; "Outra" opens a field to type it. */
export function Formacao({ f, set }: { f: Contato; set: SetC }) {
  return (
    <div className="tres">
      <Field label="Profissão"><input className="input" value={f.profissao} onChange={(e) => set("profissao", e.target.value)} /></Field>
      <Escolha label="Escolaridade" value={f.escolaridade} opcoes={ESCOLARIDADES} onChange={(v) => set("escolaridade", v)} />
      <div className="col" style={{ gap: 8 }}>
        <Escolha label="Religião" value={f.religiao} opcoes={RELIGIOES} onChange={(v) => set("religiao", v)} />
        {f.religiao === "Outra" && <input className="input" aria-label="Qual religião" placeholder="Qual?" value={f.religiao_outra} onChange={(e) => set("religiao_outra", e.target.value)} />}
      </div>
    </div>
  );
}

/** A row of options under its name. Not a <label>: one around buttons would name only the first one with all the text. */
function Grupo({ label, children }: { label: string; children: ReactNode }) {
  return <div className="field"><span>{label}</span>{children}</div>;
}

export function PreferenciaContato({ f, set }: { f: Contato; set: SetC }) {
  return (
    <Grupo label="Prefere ser contatado por">
      <div className="toggle-row" role="radiogroup" aria-label="Prefere ser contatado por">
        {([["whatsapp", "WhatsApp"], ["ligacao", "Ligação"], ["email", "E-mail"]] as const).map(([k, l]) => (
          <button key={k} type="button" role="radio" aria-checked={f.contato_preferido === k} className={`opt ${f.contato_preferido === k ? "on" : ""}`} onClick={() => set("contato_preferido", k)}>{l}</button>
        ))}
      </div>
    </Grupo>
  );
}

export const VINCULOS = ["Cônjuge ou companheiro(a)", "Mãe", "Pai", "Irmão ou irmã", "Filho ou filha", "Amigo ou amiga", "Outro"];
const VINCULOS_ANTES: Record<string, string> = { "Filho(a)": "Filho ou filha", "Amigo(a)": "Amigo ou amiga", "Outros": "Outro" };
/** The bond as the list has it now (an older record keeps "Filho(a)", "Amigo(a)" or "Outros"). */
export const vinculoAtual = (v: string | null | undefined) => VINCULOS_ANTES[v ?? ""] ?? (v ?? "");
/** The bond one word names ("Mãe", "esposa", "irmão"), or '': an older record has the contact in one line ("Mãe, Sônia"). */
export function vinculoDe(termo: string): string {
  const t = termo.trim().toLowerCase();
  if (/^(esposa|esposo|marido|mulher|c[ôo]njuge|companheir[oa]|namorad[oa])$/.test(t)) return VINCULOS[0];
  if (/^m[ãa]e$/.test(t)) return "Mãe";
  if (t === "pai") return "Pai";
  if (/^irm[ãa]o?$/.test(t)) return "Irmão ou irmã";
  if (/^(filh[oa]|filho\(a\))$/.test(t)) return "Filho ou filha";
  if (/^(amig[oa]|amigo\(a\))$/.test(t)) return "Amigo ou amiga";
  return "";
}

export function Emergencia({ f, set }: { f: Contato; set: SetC }) {
  return (
    <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}>
      <span style={{ color: "var(--muted)" }}>Contato de emergência</span>
      <div className="emerg-grade">
        <Field label="Nome">
          <input className="input" value={f.emergencia_nome} onChange={(e) => set("emergencia_nome", e.target.value)} />
        </Field>
        <Field label="Vínculo">
          <select className="input" value={f.emergencia_vinculo} onChange={(e) => set("emergencia_vinculo", e.target.value)}>
            <option value="">Escolha</option>
            {VINCULOS.map((v) => <option key={v} value={v}>{v}</option>)}
          </select>
        </Field>
        <Celular label="Celular" name="emergencia_telefone" obrigatorio={false} value={f.emergencia_telefone} onChange={(v) => set("emergencia_telefone", v)} />
      </div>
    </fieldset>
  );
}

export function TipoPaciente({ f, set }: { f: Contato; set: SetC }) {
  return (
    <>
      <Grupo label="Tipo de atendimento">
        <div className="toggle-row" role="radiogroup" aria-label="Tipo de atendimento">
          {([["particular", "Particular"], ["convenio", "Convênio"]] as const).map(([k, l]) => (
            <button key={k} type="button" role="radio" aria-checked={f.tipo === k} className={`opt ${f.tipo === k ? "on" : ""}`} onClick={() => set("tipo", k)}>{l}</button>
          ))}
        </div>
      </Grupo>
      {f.tipo === "convenio" && <ConvenioDoPaciente f={f} set={set} />}
    </>
  );
}

/** The plan, chosen among the ones registered (or registered right here), and the patient's card number. */
function ConvenioDoPaciente({ f, set }: { f: Contato; set: SetC }) {
  const { data: lista, reload } = useData<Convenio[]>("/convenios");
  const [novo, setNovo] = useState(false);
  const ativos = (lista ?? []).filter((c) => c.ativo || c.id === f.convenio_id);
  // an older record has only the plan's name: it is found by it
  const atual = f.convenio_id ?? ativos.find((c) => c.nome.toLowerCase() === f.convenio.trim().toLowerCase())?.id ?? null;
  const escolher = (id: number | null, nome: string) => { set("convenio_id", id); set("convenio", nome); };
  if (!lista) return null;
  if (novo || ativos.length === 0) {
    return (
      <div className="col" style={{ gap: 8 }}>
        {ativos.length === 0 && !novo ? (
          <p className="small muted" style={{ margin: 0 }}>Nenhum convênio cadastrado ainda. <button type="button" className="linkish" onClick={() => setNovo(true)}>Cadastrar convênio</button></p>
        ) : <ConvenioRapido onCriado={(id, nome) => { escolher(id, nome); setNovo(false); reload(); }} onCancelar={() => setNovo(false)} />}
      </div>
    );
  }
  return (
    <div className="two">
      <Field label="Convênio">
        <select className="input" value={atual ?? ""} onChange={(e) => {
          if (e.target.value === "novo") { setNovo(true); return; }
          const c = ativos.find((x) => x.id === Number(e.target.value));
          escolher(c ? c.id : null, c ? c.nome : "");
        }}>
          <option value="">Escolha</option>
          {ativos.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
          <option value="novo">Cadastrar outro convênio</option>
        </select>
      </Field>
      <Field label="Carteirinha"><input className="input" value={f.carteirinha ?? ""} maxLength={40} onChange={(e) => set("carteirinha", e.target.value)} /></Field>
    </div>
  );
}

export const FORMAS_PAGAMENTO: [Exclude<FormaPagamento, "">, string][] = [["dinheiro", "Dinheiro"], ["pix", "Pix"], ["debito", "Cartão de débito"], ["credito", "Cartão de crédito"]];

/** Frequency, price, the best day to pay and how: one block, next to each other. */
export function Pagamento({ f, set, frequencia, valor }: { f: Contato; set: SetC; frequencia: ReactNode; valor: ReactNode }) {
  return (
    <>
      <div className="tres">
        {frequencia}
        {valor}
        <Field label="Melhor dia para pagamento">
          <select className="input" value={f.dia_pagamento} onChange={(e) => set("dia_pagamento", e.target.value)}>
            <option value="">Escolha</option>
            <option value="cada_sessao">A cada sessão</option>
            {Array.from({ length: 31 }, (_, i) => <option key={i + 1} value={String(i + 1)}>Dia {i + 1} de cada mês</option>)}
          </select>
        </Field>
      </div>
      <Grupo label="Forma de pagamento">
        <div className="toggle-row" role="radiogroup" aria-label="Forma de pagamento">
          {FORMAS_PAGAMENTO.map(([k, l]) => (
            <button key={k} type="button" role="radio" aria-checked={f.forma_pagamento === k} className={`opt ${f.forma_pagamento === k ? "on" : ""}`}
              onClick={() => set("forma_pagamento", f.forma_pagamento === k ? "" : k)}>{l}</button>
          ))}
        </div>
      </Grupo>
    </>
  );
}

/** Today in this computer's own calendar (not UTC). */
export const hojeLocal = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

/** What still keeps the sign-up from saving, in plain words (empty: ready). `cpf`: the CPF is required (a new patient;
 *  the waiting list goes without). The fields given are checked as the server checks them. */
export function pendencias(f: { nome: string; telefone: string; cpf?: string; emergencia_telefone: string; email?: string; nascimento?: string; valor?: string; responsavel_cpf?: string },
  exigir?: { cpf?: boolean }): string {
  if (!f.nome.trim()) return "Falta o nome.";
  if (!celularOk(f.telefone)) return exterior(f.telefone) ? "Confira o celular: + o código do país e o número." : "O celular precisa do DDD e dos 9 números.";
  if (exigir?.cpf && !digitos(f.cpf ?? "")) return "Falta o CPF.";
  if (f.cpf && !cpfOk(f.cpf)) return "Confira o CPF.";
  if (f.email && !emailOk(f.email)) return "Confira o e-mail.";
  if (f.nascimento && nascimentoErro(f.nascimento, hojeLocal())) return "Confira a data de nascimento.";
  if (f.emergencia_telefone && !celularOk(f.emergencia_telefone)) return "Confira o celular do contato de emergência.";
  if (f.responsavel_cpf && !cpfOk(f.responsavel_cpf)) return "Confira o CPF do responsável.";
  if (f.valor !== undefined && valorErro(f.valor)) return "Confira o valor por sessão.";
  return "";
}

/* ---------------------------------------------------------------- availability: a week grid in a window of its own */
export type Disponibilidade = Record<string, number[]>;  // "0" (Monday) ... "6" (Sunday) -> the hours they can start
export type Modalidade = "" | "online" | "presencial" | "tanto_faz";
const DIAS_CURTOS = ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"];

/** "Seg 18h–21h", one per stretch of hours in a row. */
export function resumoDisponibilidade(d: Disponibilidade | undefined | null): string[] {
  const out: string[] = [];
  for (let dia = 0; dia < 7; dia++) {
    const hs = [...(d?.[String(dia)] ?? [])].sort((a, b) => a - b);
    let i = 0;
    while (i < hs.length) {
      let j = i;
      while (j + 1 < hs.length && hs[j + 1] === hs[j] + 1) j++;
      out.push(`${DIAS_CURTOS[dia]} ${hs[i]}h às ${hs[j] + 1}h`);
      i = j + 1;
    }
  }
  return out;
}

export function ModalidadeCampo({ value, onChange }: { value: Modalidade; onChange: (v: Modalidade) => void }) {
  return (
    <Grupo label="Modalidade que prefere">
      <div className="toggle-row" role="radiogroup" aria-label="Modalidade que prefere">
        {([["online", "Online"], ["presencial", "Presencial"], ["tanto_faz", "Tanto faz"]] as const).map(([k, l]) => (
          <button key={k} type="button" role="radio" aria-checked={value === k} className={`opt ${value === k ? "on" : ""}`} onClick={() => onChange(value === k ? "" : k)}>{l}</button>
        ))}
      </div>
    </Grupo>
  );
}

/** The button in the sign-up, with what was marked; the grid opens in its own window.
 *  `dias`: the weekdays the consultório works (0 = Monday); a day already marked always shows. */
export function DisponibilidadeCampo({ value, onChange, dias }: { value: Disponibilidade; onChange: (v: Disponibilidade) => void; dias?: number[] }) {
  const [aberta, setAberta] = useState(false);
  const resumo = resumoDisponibilidade(value);
  return (
    <div className="field">
      <span>Dias e horários que pode</span>
      <div className="row wrap" style={{ gap: 8 }}>
        <button type="button" className="btn sm" onClick={() => setAberta(true)}><Icone nome="disponibilidade" size={16} />{resumo.length ? "Editar disponibilidade" : "Disponibilidade de horário"}</button>
        {resumo.length ? resumo.map((r) => <span key={r} className="chip brand">{r}</span>) : <span className="small faint">Nada marcado ainda</span>}
      </div>
      {aberta && <GradeDisponibilidade inicial={value} dias={dias} onClose={() => setAberta(false)} onSalvar={(v) => { onChange(v); setAberta(false); }} />}
    </div>
  );
}

const PERIODOS: { nome: string; cena: NomeCena; horas: number[] }[] = [
  { nome: "Manhã", cena: "periodo-manha", horas: [7, 8, 9, 10, 11] },
  { nome: "Tarde", cena: "periodo-tarde", horas: [12, 13, 14, 15, 16, 17] },
  { nome: "Noite", cena: "periodo-noite", horas: [18, 19, 20, 21] },
];

/** The week in three periods; a period's button marks or clears all of it for that day, the hours below fine-tune. */
function GradeDisponibilidade({ inicial, dias, onClose, onSalvar }: { inicial: Disponibilidade; dias?: number[]; onClose: () => void; onSalvar: (v: Disponibilidade) => void }) {
  const [sel, setSel] = useState<Set<string>>(() => new Set(Object.entries(inicial).flatMap(([d, hs]) => hs.map((h) => `${d}:${h}`))));
  const arraste = useRef<null | boolean>(null);  // while the mouse is down: marking (true) or clearing (false)
  const caixa = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const solta = () => { arraste.current = null; };
    // Escape closes this window only, not the sign-up under it
    const tecla = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopImmediatePropagation(); onClose(); } };
    window.addEventListener("pointerup", solta);
    window.addEventListener("keydown", tecla, true);
    caixa.current?.focus();
    return () => { window.removeEventListener("pointerup", solta); window.removeEventListener("keydown", tecla, true); };
  }, [onClose]);
  const mostra = [...new Set([...(dias?.length ? dias : [0, 1, 2, 3, 4]), ...Object.keys(inicial).filter((d) => inicial[d]?.length).map(Number)])].filter((d) => d >= 0 && d < 7).sort();
  const muda = (k: string, on: boolean) => setSel((s) => { const n = new Set(s); if (on) n.add(k); else n.delete(k); return n; });
  const comeca = (k: string) => { const on = !sel.has(k); arraste.current = on; muda(k, on); };
  const passa = (k: string) => { if (arraste.current !== null) muda(k, arraste.current); };
  const marca = (d: number, horas: number[], on: boolean) => setSel((s) => { const n = new Set(s); for (const h of horas) { if (on) n.add(`${d}:${h}`); else n.delete(`${d}:${h}`); } return n; });
  const valor = (): Disponibilidade => {
    const out: Disponibilidade = {};
    for (const k of sel) { const [d, h] = k.split(":"); (out[d] ??= []).push(Number(h)); }
    for (const d of Object.keys(out)) out[d].sort((a, b) => a - b);
    return out;
  };
  const resumo = resumoDisponibilidade(valor());
  // on the page itself, not inside the sign-up window: a window inside another one gets cut off by it
  return createPortal(
    <>
      <div className="modal-bg" onClick={onClose} />
      <div className="modal" role="dialog" aria-modal="true" aria-label="Disponibilidade de horário" tabIndex={-1} ref={caixa}>
        <div className="dh"><div className="t"><h2 className="h3">Disponibilidade de horário</h2>
          <span className="small muted">Marque os períodos em que a pessoa costuma poder vir. Para afinar, toque, clique ou arraste sobre as horas.</span></div>
          <button type="button" className="icon-btn fecha" onClick={onClose} aria-label="Fechar sem salvar"><X size={18} /></button></div>
        <div className="db">
          <div className="disp" style={{ "--dias": mostra.length } as React.CSSProperties} onPointerLeave={() => { arraste.current = null; }}>
            <span />
            {mostra.map((d) => {
              const todas = PERIODOS.flatMap((p) => p.horas);
              const cheio = todas.every((h) => sel.has(`${d}:${h}`));
              return <button key={d} type="button" className="cab" onClick={() => marca(d, todas, !cheio)} title={cheio ? `Limpar ${DIAS_CURTOS[d]}` : `Marcar ${DIAS_CURTOS[d]} inteiro`}>{DIAS_CURTOS[d]}</button>;
            })}
            {PERIODOS.map((p) => (
              <div key={p.nome} style={{ display: "contents" }}>
                <span className="periodo"><Cena nome={p.cena} />{p.nome}</span>
                {mostra.map((d) => {
                  const cheio = p.horas.every((h) => sel.has(`${d}:${h}`));
                  const algum = p.horas.some((h) => sel.has(`${d}:${h}`));
                  return <button key={d} type="button" className={`p-todo ${cheio ? "on" : ""}`} aria-pressed={cheio} aria-label={`${DIAS_CURTOS[d]}, ${p.nome.toLowerCase()} inteira`}
                    onClick={() => marca(d, p.horas, !cheio)}>{cheio ? "Toda" : algum ? "Parte" : "Marcar"}</button>;
                })}
                {p.horas.map((h) => (
                  <div key={h} style={{ display: "contents" }}>
                    <span className="hr">{h}h</span>
                    {mostra.map((d) => {
                      const k = `${d}:${h}`;
                      return <button key={k} type="button" className={`c ${sel.has(k) ? "on" : ""}`} aria-pressed={sel.has(k)} aria-label={`${DIAS_CURTOS[d]} às ${h}h`}
                        onPointerDown={(e) => { e.preventDefault(); comeca(k); }} onPointerEnter={() => passa(k)}
                        onKeyDown={(e) => { if (e.key === " " || e.key === "Enter") { e.preventDefault(); muda(k, !sel.has(k)); } }} />;
                    })}
                  </div>
                ))}
              </div>
            ))}
          </div>
          <div className="row wrap" style={{ gap: 6, minHeight: 26 }}>
            {resumo.length ? resumo.map((r) => <span key={r} className="chip brand">{r}</span>) : <span className="small faint">Nenhum horário marcado.</span>}
          </div>
          <span className="disp-nota">A disponibilidade ajuda a oferecer um horário. Ela ainda não marca uma sessão.</span>
        </div>
        <div className="df">
          {sel.size > 0 ? <button type="button" className="btn ghost" onClick={() => setSel(new Set())}>Limpar tudo</button> : <span />}
          <div className="row" style={{ gap: 8 }}>
            <button type="button" className="btn" onClick={onClose}>Cancelar</button>
            <button type="button" className="btn primary" onClick={() => onSalvar(valor())}>Salvar disponibilidade</button>
          </div>
        </div>
      </div>
    </>,
    document.body,
  );
}
