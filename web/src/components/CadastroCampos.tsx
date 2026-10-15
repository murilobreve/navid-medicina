/** The sign-up fields shared by "Novo paciente" (and the waiting list) and the patient's Cadastro tab. */
import { Field } from "./ui";

export interface Contato {
  endereco: string; contato_preferido: "whatsapp" | "ligacao" | "email";
  emergencia_nome: string; emergencia_telefone: string; tipo: "particular" | "convenio"; convenio: string;
}
export const CONTATO_VAZIO: Contato = { endereco: "", contato_preferido: "whatsapp", emergencia_nome: "", emergencia_telefone: "", tipo: "particular", convenio: "" };
export const FREQUENCIAS: [string, string][] = [["semanal", "Semanal"], ["quinzenal", "Quinzenal"], ["mensal", "Mensal"]];
export const nomeFrequencia = (f: string) => FREQUENCIAS.find(([k]) => k === f)?.[1] ?? "Semanal";

type Set = <K extends keyof Contato>(k: K, v: Contato[K]) => void;

export function Endereco({ f, set }: { f: Contato; set: Set }) {
  return (
    <>
      <Field label="Endereço" hint="Rua, número, bairro e cidade.">
        <input className="input" value={f.endereco} onChange={(e) => set("endereco", e.target.value)} autoComplete="street-address" />
      </Field>
      <Field label="Prefere ser contatado por">
        <div className="toggle-row" role="radiogroup" aria-label="Forma de contato preferida">
          {([["whatsapp", "WhatsApp"], ["ligacao", "Ligação"], ["email", "E-mail"]] as const).map(([k, l]) => (
            <button key={k} type="button" role="radio" aria-checked={f.contato_preferido === k} className={`opt ${f.contato_preferido === k ? "on" : ""}`} onClick={() => set("contato_preferido", k)}>{l}</button>
          ))}
        </div>
      </Field>
    </>
  );
}

export function Emergencia({ f, set }: { f: Contato; set: Set }) {
  return (
    <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}>
      <span style={{ color: "var(--muted)" }}>Contato de emergência</span>
      <div className="two">
        <input className="input" aria-label="Nome do contato de emergência" placeholder="Nome (e a relação: mãe, marido...)" value={f.emergencia_nome} onChange={(e) => set("emergencia_nome", e.target.value)} />
        <input className="input" aria-label="Celular do contato de emergência" placeholder="Celular" inputMode="tel" value={f.emergencia_telefone} onChange={(e) => set("emergencia_telefone", e.target.value)} />
      </div>
      <span className="hint">Aparece no plano de crise da sala.</span>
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
