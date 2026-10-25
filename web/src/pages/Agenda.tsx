import { useEffect, useState } from "react";
import { useAcesso, useApp } from "../App";
import { isoMin } from "../lib/format";
import { navigate, useLocation } from "../lib/router";
import { Loading, PageHead, useData } from "../components/ui";
import type { SemanaAgenda } from "../lib/types";
import Semana from "./agenda/Semana";
import Pedidos from "./agenda/Pedidos";
import Sugestoes from "./agenda/Sugestoes";
import "./agenda/agenda.css";

// the session windows live in agenda/Sessao.tsx; the patient's page imports them from here
export { NewSession, SessionDrawer } from "./agenda/Sessao";

const ABAS = [["semana", "Semana"], ["pedidos", "Pedidos de horário"], ["sugestoes", "Sugestões"]] as const;
type Aba = (typeof ABAS)[number][0];
const SUB: Record<Aba, string> = {
  semana: "Sessões, eventos e bloqueios, semana a semana.",
  pedidos: "Quem pediu um horário pela sua página. O horário fica reservado por até 72 horas.",
  sugestoes: "Ideias para a agenda render mais e cansar menos, cada uma com o que fazer.",
};

/** Agenda: the week (?aba=semana, the default; ?semana=YYYY-MM-DD&sessao=ID open a week and a session), the requests
 *  from the site (?aba=pedidos&p=ID) and the suggestions (?aba=sugestoes&s=chave). The same head as the other pages
 *  with tabs: the title, what the tab is for, the tabs under them. */
export default function Agenda() {
  const loc = useLocation();
  const { ov } = useApp();
  // a member of the team: the week with agenda_ver, the site's requests with espera
  const acesso = useAcesso();
  const abas = ABAS.filter(([k]) => (k === "pedidos" ? acesso.pode("espera") : acesso.pode("agenda_ver")));
  const pedida = loc.params.get("aba");
  const aba: Aba = abas.find(([k]) => k === pedida)?.[0] ?? abas[0]?.[0] ?? "semana";
  const hoje = (ov?.agora ?? isoMin(new Date())).slice(0, 10);
  // the counts on the tabs: the week brings them along; the other tabs ask only for the counts (again after a change)
  const [daSemana, setDaSemana] = useState<SemanaAgenda["resumo"] | null>(null);
  const { data: res } = useData<{ resumo: SemanaAgenda["resumo"] }>(ov && aba !== "semana" && acesso.pode("agenda_ver") ? `/agenda/semana?inicio=${hoje}&fim=${hoje}&resumo=true` : null, 0, true);
  const resumo = aba === "semana" ? daSemana : res?.resumo ?? daSemana;
  const cont: Partial<Record<Aba, number>> = { pedidos: resumo?.pedidos, sugestoes: resumo?.sugestoes };
  // on a phone the tabs slide sideways in one line: the one open comes into view
  useEffect(() => { document.querySelector('.ag-abas .opt.on')?.scrollIntoView({ block: "nearest", inline: "center" }); }, [aba, !!ov]);
  if (!ov) return <Loading />;  // the week starts from the server's clock, never the browser's
  return (
    <>
      <PageHead title="Agenda" sub={SUB[aba]} />
      <div className="toggle-row ag-abas" role="tablist" aria-label="Agenda">
        {abas.map(([k, l]) => (
          <button key={k} type="button" role="tab" id={`ag-aba-${k}`} aria-controls="agenda-painel" aria-selected={aba === k} className={`opt ${aba === k ? "on" : ""}`}
            onClick={() => navigate(`/agenda${k === "semana" ? "" : `?aba=${k}`}`, true)}>
            {l}{cont[k] ? <span className="ag-conta num">{cont[k]}</span> : null}
          </button>
        ))}
      </div>
      <div role="tabpanel" id="agenda-painel" aria-labelledby={`ag-aba-${aba}`} className="ag-painel-aba">
        {aba === "pedidos" ? <Pedidos /> : aba === "sugestoes" ? <Sugestoes aberta={loc.params.get("s")} /> : (
          <Semana semana={loc.params.get("semana")} sessaoInicial={Number(loc.params.get("sessao")) || null} onResumo={setDaSemana} />
        )}
      </div>
    </>
  );
}
