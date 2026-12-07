import type { Acesso } from "./acesso";
import type { Permissao } from "./types";

/** The tabs of Configurações in their groups (pages/Settings.tsx draws them), kept here so that a text pointing to a tab
 *  takes its current name and address from the same place: the next rename changes it everywhere. The keys stay the
 *  addresses (?aba=) the rest of the app links to. */
// Navid Medicina do Trabalho: the psychology tabs (sessions, approaches, the initial questionnaire, the therapy contract,
// the transcription and the patients' message texts) stay in the code but out of the menu
export const GRUPOS_CONFIG: [string, [string, string][]][] = [
  ["Clínica e marca", [["consultorio", "Clínica e responsável"], ["aparencia", "Aparência"], ["layout", "Layout"], ["endereco", "Link da página"], ["personalizar", "Personalizar com IA"]]],
  ["Financeiro", [["pagamentos", "Pagamentos"], ["nota-fiscal", "Nota fiscal"], ["plano", "Plano"], ["ia", "Uso da IA"]]],
  ["Conta e acesso", [["equipe", "Equipe e acessos"], ["seguranca", "Segurança"], ["dados", "Dados"]]],
];

const NOMES: Record<string, string> = Object.fromEntries(GRUPOS_CONFIG.flatMap(([, itens]) => itens));

/** The address of a tab: /configuracoes for the first one, /configuracoes?aba=<key> for the others. */
export const linkConfig = (aba: string) => `/configuracoes${aba === "consultorio" ? "" : `?aba=${aba}`}`;

/** "Textos das mensagens": the tab's current name. */
export const nomeConfig = (aba: string) => NOMES[aba] ?? aba;

/** "Configurações, Textos das mensagens": where a text sends the person, with the tab's current name. */
export const ondeConfig = (aba: string) => `Configurações, ${nomeConfig(aba)}`;

/** The tabs a member of the team opens, by the switch each one needs (app/equipe.py checks every save anyway).
 *  Segurança is everyone's own account; the others stay with the psychologist. */
const ABA_EQUIPE: Record<string, Permissao> = { personalizar: "site", aparencia: "site", layout: "site", mensagens: "mensagens", atendimento: "configuracoes",
  questionario: "configuracoes", contrato: "configuracoes", pagamentos: "configuracoes" };

/** Whether this person opens the tab: a text never points a member to a tab they can't open (they read who to ask). */
export const abreConfig = (a: Acesso, aba: string) => !a.membro || aba === "seguranca" || (aba in ABA_EQUIPE && a.pode(ABA_EQUIPE[aba]));
export const PECA_AO_RESPONSAVEL = "Peça ao(à) responsável pela clínica.";
