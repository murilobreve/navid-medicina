import type { Permissao, User } from "./types";

/** What the person logged in may see, to show only that (app/equipe.py checks every request on the server anyway).
 *  The psychologist sees everything; a member of the team, what their switches and their clinical access allow. */
export interface Acesso {
  master: boolean;
  membro: boolean;
  pode: (p: Permissao) => boolean;
  /** clinical data of this patient, or of every patient when no id is given */
  clinico: (pid?: number | null) => boolean;
  algumClinico: boolean;
}

export function acessoDe(user: User | null): Acesso {
  const eq = user?.papel === "equipe" ? user.equipe : undefined;
  if (!eq) return { master: user?.papel === "psi", membro: false, pode: () => user?.papel === "psi", clinico: () => user?.papel === "psi", algumClinico: user?.papel === "psi" };
  return {
    master: false,
    membro: true,
    pode: (p) => eq.permissoes.includes(p),
    clinico: (pid) => eq.clinico === "todos" || (eq.clinico === "alguns" && pid != null && eq.pacientes.includes(pid)),
    algumClinico: eq.clinico !== "",
  };
}

/** The areas of the app a member can open, by the first part of the address. */
export function areaPermitida(a: Acesso, seg: string): boolean {
  if (!a.membro) return true;
  switch (seg) {
    case "": return true;
    case "agenda": return a.pode("agenda_ver") || a.pode("espera");
    case "pacientes": return a.pode("pacientes_ver") || a.pode("espera") || a.algumClinico;
    case "sala": return a.algumClinico;
    case "financeiro": return a.pode("financeiro_ver");
    case "gestao": return a.pode("financeiro_caixa");
    case "automacoes": return a.pode("mensagens");
    case "configuracoes": return a.pode("configuracoes") || a.pode("site") || a.pode("mensagens");
    case "divulgacao": case "site": return a.pode("site");
    case "documento": return a.pode("documentos_adm") || a.algumClinico;
    case "abordagens": return true;
    default: return false;
  }
}
