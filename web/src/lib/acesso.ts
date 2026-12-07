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
    case "configuracoes": return true;  // at least Segurança, the member's own authenticator app
    case "divulgacao": case "site": return a.pode("site");
    case "documento": return a.pode("documentos_adm") || a.algumClinico;
    case "abordagens": return true;
    // medicina do trabalho (app/equipe.py): each area by its switches; the server checks each request anyway
    case "empresas": return a.pode("empresas_ver");
    case "colaboradores": return a.pode("empresas_ver") || a.pode("atend_ver") || a.pode("exame_clinico") || a.pode("audiometria") || a.pode("psicossocial");
    case "atendimentos": return a.pode("atend_ver") || a.pode("atend_editar") || a.pode("triagem") || a.pode("audiometria") || a.pode("psicossocial")
      || a.pode("exames_lancar") || a.pode("exame_clinico") || a.pode("aso_emitir");
    // the documents, the PGR, the PCMSO and the CAT (which the physician and whoever sends the eSocial also register)
    case "sst": return a.pode("documentos_sst") || a.pode("pgr") || a.pode("pcmso") || a.pode("esocial") || a.pode("exame_clinico") || a.pode("psicossocial");
    case "esocial": return a.pode("esocial");
    // the management panel: whoever sees the money, or a technical role (physician, SST, eSocial) among who sees the companies
    // or the exams. The front desk's switches alone (empresas, atendimentos, ASO) leave it out of the menu; the server
    // (app/indicadores_oc.py) still answers anyone with empresas_ver, atend_ver or financeiro_ver
    case "indicadores": return a.pode("financeiro_ver") || ((a.pode("empresas_ver") || a.pode("atend_ver"))
      && (a.pode("exame_clinico") || a.pode("pcmso") || a.pode("pgr") || a.pode("documentos_sst") || a.pode("esocial")));
    case "guia": return true;
    case "importar": return a.pode("empresas_editar");
    default: return false;
  }
}
