import { useAcesso, useApp } from "../App";
import { isoDate, isoMin } from "../lib/format";
import { navigate, useLocation } from "../lib/router";
import { Loading, PageHead, useData } from "../components/ui";
import type { SemanaAgenda } from "../lib/types";
import Semana from "./agenda/Semana";
import Pedidos from "./agenda/Pedidos";
import Sugestoes from "./agenda/Sugestoes";
import "./agenda/agenda.css";

// the session windows live in agenda/Sessao.tsx; the patient's page imports them from here
export { NewSession, SessionDrawer } from "./agenda/Sessao";

const ABAS = [["semana", "Semana"], ["pedidos", "Pedidos do site"], ["sugestoes", "Sugestões"]] as const;
type Aba = (typeof ABAS)[number][0];
const SUB: Record<Aba, string> = {
  semana: "Uma semana organizada, um encontro de cada vez.",
  pedidos: "Quem pediu um horário pela sua página. O horário fica reservado por 72 horas.",
  sugestoes: "Ideias para a agenda render mais e cansar menos, cada uma com o que fazer.",
};

/** Agenda: the week (?aba=semana, the default; ?semana=YYYY-MM-DD&sessao=ID open a week and a session), the requests
 *  from the site (?aba=pedidos&p=ID) and the suggestions (?aba=sugestoes&s=chave). */
export default function Agenda() {
  const loc = useLocation();
  const { ov } = useApp();
  // a member of the team: the week with agenda_ver, the site's requests with espera
  const acesso = useAcesso();
  const abas = ABAS.filter(([k]) => (k === "pedidos" ? acesso.pode("espera") : acesso.pode("agenda_ver")));
  const pedida = loc.params.get("aba");
  const aba: Aba = abas.find(([k]) => k === pedida)?.[0] ?? abas[0]?.[0] ?? "semana";
  const hoje = (ov?.agora ?? isoMin(new Date())).slice(0, 10);
  // the counts on the tabs: today's summary (the suggestions are cached on the server, so this is cheap)
  const { data: res } = useData<SemanaAgenda>(ov && acesso.pode("agenda_ver") ? `/agenda/semana?inicio=${hoje}&fim=${hoje}` : null, 15000, true);
  const cont: Partial<Record<Aba, number>> = { pedidos: res?.resumo.pedidos, sugestoes: res?.resumo.sugestoes };
  if (!ov) return <Loading />;  // the week starts from the server's clock, never the browser's
  return (
    <>
      <PageHead title="Agenda" sub={SUB[aba]} />
      <div className="toggle-row ag-abas" role="tablist" aria-label="Agenda">
        {abas.map(([k, l]) => (
          <button key={k} type="button" role="tab" aria-selected={aba === k} className={`opt ${aba === k ? "on" : ""}`}
            onClick={() => navigate(`/agenda${k === "semana" ? "" : `?aba=${k}`}`, true)}>
            {l}{cont[k] ? <span className="ag-conta num">{cont[k]}</span> : null}
          </button>
        ))}
      </div>
      {aba === "pedidos" ? <Pedidos /> : aba === "sugestoes" ? <Sugestoes aberta={loc.params.get("s")} /> : (
        <Semana key={loc.params.get("semana") ?? "atual"} semanaInicial={loc.params.get("semana") ? isoDate(new Date(`${loc.params.get("semana")}T12:00`)) : null}
          sessaoInicial={Number(loc.params.get("sessao")) || null} />
      )}
    </>
  );
}
