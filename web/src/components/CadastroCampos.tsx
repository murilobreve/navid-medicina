/** The sign-up fields shared by "Novo paciente" (and the waiting list) and the patient's Cadastro tab. */
import { useEffect, useId, useRef, useState } from "react";
import { api } from "../lib/api";
import { Field } from "./ui";

export interface Contato {
  cep: string; rua: string; numero: string; complemento: string; bairro: string; cidade: string; uf: string; pais: string;
  contato_preferido: "whatsapp" | "ligacao" | "email";
  emergencia_nome: string; emergencia_telefone: string; tipo: "particular" | "convenio"; convenio: string;
}
export const CONTATO_VAZIO: Contato = {
  cep: "", rua: "", numero: "", complemento: "", bairro: "", cidade: "", uf: "", pais: "Brasil",
  contato_preferido: "whatsapp", emergencia_nome: "", emergencia_telefone: "", tipo: "particular", convenio: "",
};
export const FREQUENCIAS: [string, string][] = [["semanal", "Semanal"], ["quinzenal", "Quinzenal"], ["mensal", "Mensal"]];
export const nomeFrequencia = (f: string) => FREQUENCIAS.find(([k]) => k === f)?.[1] ?? "Semanal";

type Set = <K extends keyof Contato>(k: K, v: Contato[K]) => void;

/* ---------------------------------------------------------------- checks (the server checks the same) */
export const digitos = (s: string) => (s || "").replace(/\D/g, "");
const DDDS = new Set([11, 12, 13, 14, 15, 16, 17, 18, 19, 21, 22, 24, 27, 28, 31, 32, 33, 34, 35, 37, 38, 41, 42, 43, 44, 45, 46, 47, 48, 49,
  51, 53, 54, 55, 61, 62, 63, 64, 65, 66, 67, 68, 69, 71, 73, 74, 75, 77, 79, 81, 82, 83, 84, 85, 86, 87, 88, 89, 91, 92, 93, 94, 95, 96, 97, 98, 99]);
/** A mobile number with its area code: 11 digits, the third one a 9 (43999828206). */
export function celularOk(s: string): boolean {
  const n = digitos(s);
  return n.length === 11 && DDDS.has(Number(n.slice(0, 2))) && n[2] === "9";
}
export function cpfOk(s: string): boolean {
  const n = digitos(s);
  if (n.length !== 11 || /^(\d)\1{10}$/.test(n)) return false;
  const dv = (k: number) => { let t = 0; for (let i = 0; i < k; i++) t += Number(n[i]) * (k + 1 - i); const r = (t * 10) % 11; return r === 10 ? 0 : r; };
  return dv(9) === Number(n[9]) && dv(10) === Number(n[10]);
}
const fmtCep = (s: string) => { const n = digitos(s).slice(0, 8); return n.length > 5 ? `${n.slice(0, 5)}-${n.slice(5)}` : n; };

/* ---------------------------------------------------------------- the places list, kept in the app (no internet needed) */
interface Localidades { estados: { uf: string; nome: string }[]; municipios: Record<string, string[]>; paises: string[] }
let carregando: Promise<Localidades> | null = null;
function useLocalidades() {
  const [d, setD] = useState<Localidades | null>(null);
  useEffect(() => {
    carregando ??= fetch("/dados/localidades.json").then((r) => r.json());
    carregando.then(setD, () => { carregando = null; });
  }, []);
  return d;
}

/* ---------------------------------------------------------------- fields */
/** A mobile number typed as digits only, with the area code. Saving waits until it is right. */
export function Celular({ label, value, onChange, obrigatorio = true, hint }: { label: string; value: string; onChange: (v: string) => void; obrigatorio?: boolean; hint?: string }) {
  const [tocado, setTocado] = useState(false);
  const n = digitos(value);
  const erro = (n || (obrigatorio && tocado)) && !celularOk(n)
    ? n.length !== 11 ? `Digite o DDD e os 9 números, só números: ${n.length} de 11.` : "Confira o DDD e o 9 do início do celular."
    : "";
  return (
    <Field label={label} hint={erro || hint || "DDD e número, só números. Ex.: 43999828206"}>
      <input className={`input ${erro ? "erro" : ""}`} inputMode="numeric" autoComplete="tel-national" maxLength={11} placeholder="43999828206"
        value={n} onChange={(e) => onChange(digitos(e.target.value).slice(0, 11))} onBlur={() => setTocado(true)} aria-invalid={!!erro} />
    </Field>
  );
}

export function Cpf({ value, onChange, hint }: { value: string; onChange: (v: string) => void; hint?: string }) {
  const n = digitos(value);
  const erro = n.length === 11 && !cpfOk(n) ? "Esse CPF não confere. Confira os números." : n.length > 0 && n.length < 11 ? `${n.length} de 11 números.` : "";
  const fmt = n.length > 9 ? `${n.slice(0, 3)}.${n.slice(3, 6)}.${n.slice(6, 9)}-${n.slice(9)}` : n.length > 6 ? `${n.slice(0, 3)}.${n.slice(3, 6)}.${n.slice(6)}` : n.length > 3 ? `${n.slice(0, 3)}.${n.slice(3)}` : n;
  return (
    <Field label="CPF" hint={erro || hint || "Para o recibo do Receita Saúde."}>
      <input className={`input ${erro ? "erro" : ""}`} inputMode="numeric" maxLength={14} placeholder="000.000.000-00" value={fmt}
        onChange={(e) => onChange(digitos(e.target.value).slice(0, 11))} aria-invalid={!!erro} />
    </Field>
  );
}

/** The address in its parts. The CEP fills in street, district, city and state as soon as its 8 digits are typed. */
export function Endereco({ f, set }: { f: Contato; set: Set }) {
  const loc = useLocalidades();
  const id = useId();
  const [cepMsg, setCepMsg] = useState("");
  const ultimo = useRef(digitos(f.cep));
  const setRef = useRef(set);
  setRef.current = set;
  const cep = digitos(f.cep);
  useEffect(() => {
    if (cep.length !== 8 || cep === ultimo.current) { if (cep.length < 8) setCepMsg(""); return; }
    ultimo.current = cep;
    let vivo = true;
    setCepMsg("Buscando o endereço...");
    api.get<{ rua: string; bairro: string; cidade: string; uf: string; pais: string }>(`/cep/${cep}`).then((d) => {
      if (!vivo) return;
      const s = setRef.current;
      if (d.rua) s("rua", d.rua);
      if (d.bairro) s("bairro", d.bairro);
      s("cidade", d.cidade); s("uf", d.uf); s("pais", "Brasil");
      setCepMsg(d.rua ? "Endereço preenchido pelo CEP. Falta o número." : "Cidade preenchida pelo CEP. Este CEP não tem rua: digite a rua e o bairro.");
    }, (e: Error) => { if (vivo) setCepMsg(e.message); });
    return () => { vivo = false; };
  }, [cep]);
  const brasil = !f.pais || f.pais === "Brasil";
  const cidades = loc && f.uf ? loc.municipios[f.uf] ?? [] : [];
  return (
    <fieldset className="field endereco" style={{ border: 0, padding: 0, margin: 0 }}>
      <span style={{ color: "var(--muted)" }}>Endereço</span>
      <div className="end-grade">
        <label className="field e-cep"><span>CEP</span><input className="input" inputMode="numeric" autoComplete="postal-code" placeholder="00000-000" value={fmtCep(f.cep)} onChange={(e) => set("cep", digitos(e.target.value).slice(0, 8))} /></label>
        <label className="field e-rua"><span>Rua</span><input className="input" autoComplete="address-line1" value={f.rua} onChange={(e) => set("rua", e.target.value)} /></label>
        <label className="field e-num"><span>Número</span><input className="input" value={f.numero} onChange={(e) => set("numero", e.target.value)} /></label>
        <label className="field e-comp"><span>Complemento</span><input className="input" placeholder="Apto, sala, bloco" value={f.complemento} onChange={(e) => set("complemento", e.target.value)} /></label>
        <label className="field e-bairro"><span>Bairro</span><input className="input" value={f.bairro} onChange={(e) => set("bairro", e.target.value)} /></label>
        <label className="field e-uf"><span>Estado</span>
          <select className="input" value={f.uf} onChange={(e) => { set("uf", e.target.value); set("cidade", ""); }} disabled={!brasil}>
            <option value="">{brasil ? "Escolha" : "Fora do Brasil"}</option>
            {loc?.estados.map((e) => <option key={e.uf} value={e.uf}>{e.nome}</option>)}
          </select>
        </label>
        <label className="field e-cidade"><span>Cidade</span>
          <input className="input" list={brasil ? `${id}-cidades` : undefined} placeholder={brasil && !f.uf ? "Escolha o estado primeiro" : "Comece a digitar"} value={f.cidade} onChange={(e) => set("cidade", e.target.value)} />
          {brasil && <datalist id={`${id}-cidades`}>{cidades.map((c) => <option key={c} value={c} />)}</datalist>}
        </label>
        <label className="field e-pais"><span>País</span>
          <input className="input" list={`${id}-paises`} value={f.pais} onChange={(e) => set("pais", e.target.value)} />
          <datalist id={`${id}-paises`}>{loc?.paises.map((p) => <option key={p} value={p} />)}</datalist>
        </label>
      </div>
      <span className="hint" aria-live="polite">{cepMsg || "Digite o CEP e o resto aparece sozinho."}</span>
    </fieldset>
  );
}

export function PreferenciaContato({ f, set }: { f: Contato; set: Set }) {
  return (
    <Field label="Prefere ser contatado por">
      <div className="toggle-row" role="radiogroup" aria-label="Forma de contato preferida">
        {([["whatsapp", "WhatsApp"], ["ligacao", "Ligação"], ["email", "E-mail"]] as const).map(([k, l]) => (
          <button key={k} type="button" role="radio" aria-checked={f.contato_preferido === k} className={`opt ${f.contato_preferido === k ? "on" : ""}`} onClick={() => set("contato_preferido", k)}>{l}</button>
        ))}
      </div>
    </Field>
  );
}

export function Emergencia({ f, set }: { f: Contato; set: Set }) {
  return (
    <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}>
      <span style={{ color: "var(--muted)" }}>Contato de emergência</span>
      <div className="two">
        <Field label="Nome" hint="E a relação: mãe, marido, amiga...">
          <input className="input" value={f.emergencia_nome} onChange={(e) => set("emergencia_nome", e.target.value)} />
        </Field>
        <Celular label="Celular" obrigatorio={false} value={f.emergencia_telefone} onChange={(v) => set("emergencia_telefone", v)} />
      </div>
    </fieldset>
  );
}

export function TipoPaciente({ f, set }: { f: Contato; set: Set }) {
  return (
    <>
      <Field label="Tipo de atendimento">
        <div className="toggle-row" role="radiogroup" aria-label="Tipo de atendimento">
          {([["particular", "Particular"], ["convenio", "Convênio"]] as const).map(([k, l]) => (
            <button key={k} type="button" role="radio" aria-checked={f.tipo === k} className={`opt ${f.tipo === k ? "on" : ""}`} onClick={() => set("tipo", k)}>{l}</button>
          ))}
        </div>
      </Field>
      {f.tipo === "convenio" && (
        <Field label="Convênio" hint="Os convênios que você atende vão ser cadastrados numa área própria, e aparecem aqui para escolher.">
          <select className="input" value={f.convenio} onChange={(e) => set("convenio", e.target.value)} disabled>
            <option value="">Nenhum convênio cadastrado ainda</option>
          </select>
        </Field>
      )}
    </>
  );
}

/** What still keeps the sign-up from being saved, in plain words (empty: ready). */
export function pendencias(f: { nome: string; telefone: string; cpf?: string; emergencia_telefone: string }): string {
  if (!f.nome.trim()) return "Falta o nome.";
  if (!celularOk(f.telefone)) return "O WhatsApp precisa do DDD e dos 9 números.";
  if (f.emergencia_telefone && !celularOk(f.emergencia_telefone)) return "O celular do contato de emergência precisa do DDD e dos 9 números.";
  if (f.cpf && !cpfOk(f.cpf)) return "Confira o CPF.";
  return "";
}
