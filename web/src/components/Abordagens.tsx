import { Check } from "lucide-react";
import { useData } from "./ui";
import { Emblema, temEmblema } from "./Desenhos";
import { minus } from "../lib/format";
import type { AbordagemConfig, AbordagemResumo } from "../lib/types";

/** Pick the consultório's approaches. The first one picked is the main one: new patients start in it. */
export function AbordagensPicker({ catalogo, value, onChange }: { catalogo: AbordagemResumo[]; value: string[]; onChange: (v: string[]) => void }) {
  const toggle = (k: string) => onChange(value.includes(k) ? value.filter((x) => x !== k) : [...value, k]);
  const principal = (k: string) => onChange([k, ...value.filter((x) => x !== k)]);
  return (
    <div className="ab-grid" role="group" aria-label="Abordagens">
      {catalogo.map((a) => {
        const on = value.includes(a.chave);
        const main = value[0] === a.chave;
        // under the short name, what the full name adds: "Análise do Comportamento (behaviorismo radical de Skinner)" reads as its parenthesis
        const extra = a.curto === a.nome ? "" : a.nome.startsWith(`${a.curto} (`) && a.nome.endsWith(")") ? a.nome.slice(a.curto.length + 2, -1) : a.nome;
        return (
          <div key={a.chave} className={`ab-card ${on ? "on" : ""}`}>
            <button type="button" className="ab-pick" aria-pressed={on} onClick={() => toggle(a.chave)}>
              <span className="ab-top">
                <span className="ab-cab">{temEmblema(a.chave) && <Emblema chave={a.chave} largura={52} />}
                  <span className="col" style={{ gap: 2 }}><b>{a.curto}</b>{extra && <span className="tiny muted">{extra}</span>}</span></span>
                <span className="ab-box" aria-hidden>{on && <Check size={13} strokeWidth={3} />}</span>
              </span>
              <span className="small">{a.resumo}</span>
              <span className="tiny muted">Paciente preenche: {a.exemplos.registros.map(minus).join(", ")}</span>
            </button>
            {on && (main
              ? <span className="chip brand ab-main">Principal</span>
              : <button type="button" className="btn sm ghost ab-main" onClick={() => principal(a.chave)}>Tornar principal</button>)}
          </div>
        );
      })}
    </div>
  );
}

/** What changes with the approach, in one line per item, for the settings page. */
export const MUDA = [
  ["Prontuário", "os modelos para começar cada evolução e os campos da formulação do caso"],
  ["Sala", "o roteiro ao lado da sessão e o aviso de tempo"],
  ["Tarefas", "as tarefas prontas para enviar entre as sessões"],
  ["Celular do paciente", "os registros que ele preenche (pensamentos, sonhos, ABC...), a anamnese, e se aparecem humor, tarefas e questionários"],
  ["Automações", "o questionário a cada 4 semanas e a mensagem para quem está sem sessão valem só onde a abordagem usa"],
] as const;

/** The consultório's approaches, fully spelled out, the main one first. */
export function useAbordagens() {
  const { data } = useData<AbordagemConfig[]>("/abordagens/consultorio");
  const nome = (k: string) => data?.find((a) => a.chave === k)?.curto ?? "";
  return { lista: data, nome, varias: (data?.length ?? 0) > 1 };
}
