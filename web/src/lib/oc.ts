/** Navid Medicina do Trabalho: the shapes of the occupational API (app/ocupacional.py, atendimentos.py, sst.py,
 *  faturamento.py, portal_empresa.py, painel_ocupacional.py) and the small helpers every occupational screen shares. */

export type Tom = "ok" | "warn" | "bad" | "brand" | "outline";
export type TipoExame = "admissional" | "periodico" | "retorno" | "mudanca" | "monitoracao" | "demissional";
export type StatusAtendimento = "solicitado" | "agendado" | "aguardando" | "em_atendimento" | "concluido" | "faltou" | "cancelado";
export type Etapa = "pedido" | "agendado" | "recepcao" | "triagem" | "exames" | "medico" | "aso" | "entregue" | "faltou" | "cancelado";
export type Situacao = "sem_aso" | "vencido" | "vencendo" | "em_dia" | "pendente" | "desligado" | "afastado";
export type AreaExame = "medico" | "fono" | "psicologo" | "enfermagem" | "exames";
export type TipoRisco = "fisico" | "quimico" | "biologico" | "ergonomico" | "acidente" | "psicossocial" | "ausencia";

/* ---------------------------------------------------------------- catalog (GET /oc/catalogo) */
export interface ExameCatalogo { chave: string; nome: string; grupo: string; area: AreaExame; preco: number; tabela27: string; ativo: boolean; proprio: boolean }
export interface CatalogoOc {
  tipos_exame: { chave: TipoExame; nome: string; esocial: number; quando: string }[];
  status: Record<StatusAtendimento, string>;
  situacoes: Record<Situacao, string>;
  tipos_risco: { chave: TipoRisco; nome: string; cor: string }[];
  aptidoes: Record<string, string>;
  exposicao: Record<string, string>;
  grupos: Record<string, string>;
  areas: Record<AreaExame, string>;
  probabilidade: Record<string, string>;
  severidade: Record<string, string>;
  niveis: { ate: number; nome: string; tom: Tom; acao: string }[];
  hierarquia: Record<string, string>;
  status_acao: Record<string, string>;
  psicossociais: string[];
  documentos: { chave: string; nome: string; meses: number | null; quem: string; nota: string }[];
  status_doc: Record<string, string>;
  motivos_afastamento: Record<string, string>;
  esocial: Record<string, string>;
  exames: ExameCatalogo[];
  classes_audio: Record<string, string>;
  evolucao_audio: Record<string, string>;
  freq_aerea: number[];
  freq_ossea: number[];
  portal_permissoes: { chave: string; nome: string }[];
}

/* ---------------------------------------------------------------- companies */
export interface Contrato {
  modelo?: "por_exame" | "por_vida" | "fixo"; valor_vida?: number; valor_fixo?: number; exames_inclusos?: boolean; dia_vencimento?: number;
  inicio?: string; fim?: string; precos?: Record<string, number>; esocial?: boolean; observacoes?: string;
  servicos?: { descricao: string; valor: number; competencia: string; recorrente: boolean }[];
}
export interface EmpresaLinha {
  id: number; nome: string; razao_social: string; nome_fantasia: string; inscricao_fmt: string; cidade: string; uf: string; grau_risco: number | null;
  status: "ativa" | "inativa" | "proposta"; contato_nome: string; contato_telefone: string; modelo?: string;
  ativos: number; total: number; pedidos: number; abertos: number; vencidos: number; vencendo: number; sem_aso: number; pendentes: number;
}
export interface EmpresasLista { empresas: EmpresaLinha[]; modelos: Record<string, string>; portes: Record<string, string>; status: Record<string, string> }
export interface Unidade { id: number; empresa_id: number; nome: string; inscricao: string; endereco: string; cidade: string; uf: string; ativa: number }
export interface Setor { id: number; empresa_id: number; unidade_id: number | null; nome: string; descricao: string; ativo: number; trabalhadores: number }
export interface RiscoCargo { id?: number; tipo: TipoRisco; agente: string; fonte?: string; intensidade?: string; tabela24?: string; pgr_risco_id?: number | null }
export interface ExameMatriz {
  id?: number; exame: string; nome?: string; area?: AreaExame; admissional: boolean; periodico_meses: number; retorno: boolean; mudanca: boolean;
  demissional: boolean; observacao?: string;
}
export interface Cargo {
  id: number; empresa_id: number; setor_id: number | null; nome: string; cbo: string; descricao: string; ghe: string; aptidoes: string[];
  periodicidade_clinica: number | null; ativo: number; riscos: RiscoCargo[]; exames: ExameMatriz[]; trabalhadores: number;
}
export interface Solicitacao {
  id: number; empresa_id: number; trabalhador_id: number | null; trabalhador?: string | null; texto: string; status: "aberta" | "respondida" | "resolvida";
  resposta: string; criado_por: string; criado_em: string; respondido_por: string; respondido_em: string | null;
}
export interface Empresa {
  id: number; nome: string; razao_social: string; nome_fantasia: string; tipo_inscricao: "cnpj" | "cpf" | "caepf" | "cno"; inscricao: string; inscricao_fmt: string;
  cnae: string; grau_risco: number | null; grau_sugerido: number | null; atividade: string; porte: string; num_trabalhadores: number | null;
  cep: string; logradouro: string; numero: string; complemento: string; bairro: string; cidade: string; uf: string; telefone: string; email: string;
  contato_nome: string; contato_cargo: string; contato_telefone: string; contato_email: string;
  medico_pcmso: { nome?: string; crm?: string; uf?: string; cpf?: string }; responsavel_pgr: { nome?: string; registro?: string; conselho?: string; cpf?: string };
  contrato: Contrato; status: "ativa" | "inativa" | "proposta"; observacoes: string; criado_em: string;
  unidades: Unidade[]; setores: Setor[]; cargos: Cargo[];
  contagens: { ativos: number; total: number; pedidos: number; abertos: number };
  situacoes: Record<Situacao, number>;
  solicitacoes: Solicitacao[];
  documentos: { id: number; tipo: string; titulo: string; status: string; emitido_em: string | null; validade: string | null }[];
  pode: { editar: boolean; financeiro: boolean; portal: boolean; pcmso: boolean; pgr: boolean };
}
export interface Sugestao {
  exame: string; nome: string; admissional: boolean; periodico_meses: number; demissional: boolean; retorno: boolean; mudanca: boolean;
  motivos: string[]; fontes: string[];
}

/* ---------------------------------------------------------------- workers */
export interface ItemSituacao { exame: string; nome: string; ultimo: string | null; vence_em: string; meses: number; situacao: Situacao }
export interface PendenciaTrab { tipo: "admissional" | "retorno" | "mudanca" | "demissional" | "afastado"; texto: string; prazo: string }
export interface SituacaoTrab {
  situacao: Situacao; proximo: string | null; itens: ItemSituacao[]; pendencias: PendenciaTrab[];
  ultimo_aso: { data: string; tipo: TipoExame; conclusao: "apto" | "inapto" | null } | null;
}
export interface TrabalhadorLinha {
  id: number; nome: string; cpf_fmt: string; matricula: string; empresa_id: number; empresa: string; setor_id: number | null; setor: string;
  cargo_id: number | null; cargo: string; unidade_id: number | null; unidade: string; status: "ativo" | "afastado" | "desligado";
  admissao: string | null; desligamento: string | null; telefone: string; convocado_em: string | null; situacao: Situacao; proximo: string | null;
  ultimo_aso: SituacaoTrab["ultimo_aso"]; pendencias: PendenciaTrab[]; vencidos: string[]; faltam_dados: string[];
  em_aberto: { id: number; tipo: TipoExame; status: StatusAtendimento; quando: string | null } | null;
}
export interface Afastamento { id: number; trabalhador_id?: number; inicio: string; fim: string | null; motivo: string; observacao?: string; informado_por?: string }

/* ---------------------------------------------------------------- exams (atendimentos) */
export interface AtendimentoLinha {
  id: number; trabalhador_id: number; nome: string; cpf_fmt: string; telefone: string; empresa_id: number; empresa: string; tipo: TipoExame; tipo_nome: string;
  status: StatusAtendimento; status_nome: string; etapa: Etapa; etapa_nome: string; origem: "clinica" | "portal"; agendado_para: string | null;
  chegada_em: string | null; concluido_em: string | null; solicitado_em: string | null; observacao_empresa: string; cargo_nome: string; setor_nome: string;
  conclusao: "apto" | "inapto" | null; aso_numero: number | null; aso_data: string | null; aso_entregue_em: string | null;
  exames: { nome: string; status: "pendente" | "realizado" | "dispensado"; area: AreaExame }[]; pendentes: number;
}
export interface Orelha { aerea?: Record<string, number>; ossea?: Record<string, number> }
export interface ClasseOrelha { classe: string; classe_nome: string; media_baixas?: number; media_altas?: number; evolucao?: string | null; evolucao_nome?: string; motivos?: string[] }
export interface ValoresAudiometria {
  od?: Orelha; oe?: Orelha; repouso_horas?: number | null; meatoscopia_od?: string; meatoscopia_oe?: string; audiometro?: string; aferido_em?: string;
  observacoes?: string; lrf_od?: number; lrf_oe?: number; iprf_od?: number; iprf_oe?: number;
  classificacao?: { od: ClasseOrelha; oe: ClasseOrelha; ord_exame: 1 | 2; ind_result: number | null; avisos: string[]; referencia_id: number | null };
}
export interface ExameFicha {
  id: number; exame: string; nome: string; area: AreaExame; status: "pendente" | "realizado" | "dispensado"; data: string | null;
  // only for who is of the exam's area (the physician sees all)
  resultado?: "normal" | "alterado" | ""; valores?: Record<string, unknown>; laudo?: string; referencia?: boolean; responsavel?: string; registro?: string;
  lancado_em?: string | null; do_pcmso?: boolean; motivos?: string[];  // motivos: the function's risks and activities that ask for it
}
export interface AcessoFicha {
  ver: boolean; triagem_ver: boolean; triagem_editar: boolean; clinico_ver: boolean; clinico_editar: boolean;
  areas_ver: Record<AreaExame, boolean>; areas_editar: Record<AreaExame, boolean>; agenda: boolean; concluir: boolean; reabrir: boolean; aso: boolean;
}
export interface Triagem {
  pa_sistolica?: number; pa_diastolica?: number; fc?: number; fr?: number; temperatura?: number; spo2?: number; peso?: number; altura?: number;
  imc?: number; cintura?: number; glicemia?: number; acuidade_od?: string; acuidade_oe?: string; acuidade_ao?: string; correcao?: boolean;
  queixa?: string; observacoes?: string; alergias?: string; medicamentos?: string;
}
export interface Emprego { empresa: string; funcao: string; tempo: string; exposicao: string }
export interface Anamnese {
  respostas?: Record<string, boolean>; detalhes?: Record<string, string>; empregos?: Emprego[]; epi_uso?: string; epi_quais?: string; outro_trabalho?: string;
  mao_dominante?: string; [texto: string]: unknown;
}
export type ExameFisico = Record<string, { normal: boolean; texto: string } | string>;
export interface AudiometriaHistorico {
  id: number; atendimento_id: number; data: string; tipo: TipoExame; valores: ValoresAudiometria; laudo: string; referencia_id: number | null;
  classificacao: ValoresAudiometria["classificacao"] | Record<string, never>;
}
export interface Ficha {
  id: number; trabalhador_id: number; empresa_id: number; tipo: TipoExame; tipo_nome: string; status: StatusAtendimento; status_nome: string; etapa: Etapa;
  origem: string; solicitado_por: string; solicitado_em: string | null; observacao_empresa: string; agendado_para: string | null; chegada_em: string | null;
  concluido_em: string | null; setor_nome: string; cargo_nome: string; cargo_id: number | null; novo_cargo_id: number | null; novo_cargo_nome: string;
  aso_numero: number | null; aso_data: string | null; aso_entregue_em: string | null; motivo_cancelamento: string; autoriza_resultado: number;
  riscos: { tipo: TipoRisco; agente: string }[]; aptidoes_pedidas: string[]; conclusao: "apto" | "inapto" | null; aptidoes: Record<string, "apto" | "inapto">;
  observacoes_aso: string; medico: { nome?: string; crm?: string; uf?: string }; proximo_meses: number | null;
  trabalhador: { nome: string; cpf_fmt: string; nascimento: string | null; idade: number | null; sexo: string; matricula: string; telefone: string; admissao: string | null; status: string };
  empresa: { nome: string; razao_social: string; inscricao_fmt: string; grau_risco: number | null; medico_pcmso: { nome?: string; crm?: string; uf?: string } };
  exames: ExameFicha[]; acesso: AcessoFicha;
  triagem?: Triagem; triagem_por?: string; triagem_em?: string | null;
  anamnese?: Anamnese; exame_fisico?: ExameFisico; clinico_por?: string; clinico_em?: string | null;
  audiometrias?: AudiometriaHistorico[];
  funcao?: { cbo?: string; descricao?: string; anterior?: string };  // the function on the day of the exam
  funcao_mudou?: string[];  // what the function says today and this open exam does not
  foco?: { perguntas: Record<string, string[]>; sistemas: Record<string, string[]> };  // what the function's risks ask to look at
  anterior?: { data: string; tipo_nome: string; anamnese: Anamnese; exame_fisico: ExameFisico } | null;
  formularios: { anamnese_grupos: [string, string[]][]; epi: Record<string, string>; mao: Record<string, string>; anamnese: [string, string][]; anamnese_textos: [string, string][]; exame_fisico: [string, string][];
    parecer_psicossocial: Record<string, string>; instrumentos: string[] };
}
export interface Prontuario extends Omit<TrabalhadorLinha, "situacao" | "pendencias" | "vencidos" | "faltam_dados" | "em_aberto" | "ultimo_aso" | "proximo"> {
  cpf: string; nascimento: string | null; sexo: string; email: string; pcd: number; observacoes: string; idade: number | null; origem: string;
  situacao: SituacaoTrab; afastamentos: Afastamento[]; atendimentos: AtendimentoLinha[];
  acesso: { clinico: boolean; audiometria: boolean; psicossocial: boolean; editar: boolean };
  cats: { id: number; data_acidente: string; tipo: string; tipo_cat: string; afastamento: number; obito: number }[];
  audiometrias?: AudiometriaHistorico[];
  psicossociais?: { id: number; data: string; resultado: string; valores: Record<string, unknown>; laudo: string; responsavel: string }[];
  historico?: { id: number; tipo: TipoExame; tipo_nome: string; data: string; conclusao: "apto" | "inapto" | null; triagem: Triagem; anamnese: Anamnese;
    exame_fisico: ExameFisico; observacoes_aso: string; medico: { nome?: string; crm?: string; uf?: string }; exames: ExameFicha[] }[];
  proximo_meses?: number | null;
}

/* ---------------------------------------------------------------- the day (GET /oc/painel) */
export interface PendenciaOc { chave: string; grupo: string; titulo: string; detalhe: string; link: string; tom: Tom; n: number | null }
export interface PainelOc {
  hoje: string; agora: string; etapas: Record<Etapa, string>; fila: AtendimentoLinha[]; pendencias: PendenciaOc[];
  kpis: { hoje: number; aguardando: number; concluidos: number; empresas?: number; colaboradores?: number; vencidos?: number; vencendo?: number;
    sem_aso?: number; pedidos?: number; esocial?: number; a_receber?: number };
}

/* ---------------------------------------------------------------- SST, eSocial, invoices */
export interface DocumentoSst {
  id: number; empresa_id: number; empresa?: string; tipo: string; tipo_nome: string; titulo: string; responsavel: string; registro: string;
  emitido_em: string | null; validade: string | null; status: string; situacao: string; observacao: string; dados: Record<string, unknown>; visivel_empresa: boolean;
  elaborado?: boolean; tem_folha?: boolean; atualizado_em?: string | null; arquivos?: ArquivoSst[];
}
/** A file of an SST document: the signed PDF, an attachment (app/sst_arquivos.py). */
export interface ArquivoSst {
  id: number; documento_id: number; nome: string; tipo: string; mime: string; bytes: number; paginas: number | null; assinado: boolean; assinado_por: string;
  assinado_em: string | null; assinatura_digital: boolean; enviado_por: string; criado_em: string;
}
export interface RiscoPgr {
  id: number; empresa_id: number; setor_id: number | null; setor: string; cargos: number[]; cargos_nomes: string[]; tipo: TipoRisco; tipo_nome: string;
  agente: string; fonte: string; lesoes: string; exposicao: string; medicao: string; limite: string; medidas: string; probabilidade: number | null;
  severidade: number | null; controle_medico: boolean; tabela24: string; nivel: { pontos: number | null; nivel: string; tom: Tom; acao: string };
}
export interface AcaoPgr {
  id: number; empresa_id: number; risco_id: number | null; agente: string | null; medida: string; hierarquia: string; hierarquia_nome: string;
  responsavel: string; prazo: string | null; status: string; concluida_em: string | null; acompanhamento: string; atrasada: boolean;
}
export interface Pgr {
  riscos: RiscoPgr[]; acoes: AcaoPgr[]; documento: DocumentoSst | null; cargos: { id: number; nome: string }[]; setores: { id: number; nome: string }[];
  resumo: { riscos: number; por_nivel: Record<string, number>; acoes_abertas: number; acoes_atrasadas: number };
}
export interface EventoEsocial {
  id: number; evento: "S-2210" | "S-2220" | "S-2240"; evento_nome: string; empresa_id: number; empresa: string; trabalhador_id: number | null;
  trabalhador: string | null; cpf: string | null; ref: string; referencia_em: string; prazo: string; status: "pendente" | "enviado" | "dispensado";
  situacao: "pendente" | "urgente" | "atrasado" | "enviado" | "dispensado"; dias: number | null; recibo: string; enviado_em: string | null; observacao: string;
}
export interface Fatura {
  id: number; empresa_id: number; empresa: string; competencia: string; competencia_nome: string; vencimento: string; valor: number;
  status: "aberta" | "cancelada"; situacao: "aberta" | "atrasada" | "paga" | "cancelada"; pago_em: string | null; enviada_em: string | null; observacao: string;
  itens: { id: number; descricao: string; quantidade: number; valor_unitario: number; total: number; ref: string }[];
}

/* ---------------------------------------------------------------- helpers */
export const SITUACAO_TOM: Record<Situacao, Tom> = {
  vencido: "bad", pendente: "bad", sem_aso: "warn", vencendo: "warn", em_dia: "ok", afastado: "outline", desligado: "outline",
};
export const SITUACAO_NOME: Record<Situacao, string> = {
  sem_aso: "Sem ASO", vencido: "Vencido", vencendo: "Vence em breve", em_dia: "Em dia", pendente: "Exame pendente", desligado: "Desligado", afastado: "Afastado",
};
export const ETAPA_TOM: Record<Etapa, Tom> = {
  pedido: "bad", agendado: "outline", recepcao: "brand", triagem: "brand", exames: "warn", medico: "brand", aso: "warn", entregue: "ok", faltou: "warn", cancelado: "outline",
};
export const ETAPA_NOME: Record<Etapa, string> = {
  pedido: "Pedido da empresa", agendado: "Agendado", recepcao: "Recepção", triagem: "Triagem", exames: "Exames complementares", medico: "Exame clínico",
  aso: "ASO a entregar", entregue: "ASO entregue", faltou: "Não compareceu", cancelado: "Cancelado",
};
export const TIPO_NOME: Record<TipoExame, string> = {
  admissional: "Admissional", periodico: "Periódico", retorno: "Retorno ao trabalho", mudanca: "Mudança de riscos", monitoracao: "Monitoração pontual",
  demissional: "Demissional",
};
export const RISCO_COR: Record<TipoRisco, string> = {
  fisico: "#2E9E5B", quimico: "#D64545", biologico: "#8A5A2B", ergonomico: "#D9A400", acidente: "#2F6FD6", psicossocial: "#7B4FD0", ausencia: "#8A94A6",
};

/** "05/10/2026" from "2026-10-05" (or the start of a datetime). */
export const dataBr = (s?: string | null) => (s ? `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}` : "");
/** "05/10 às 14:30" from "2026-10-05T14:30". */
export const dataHoraBr = (s?: string | null) => (s ? `${s.slice(8, 10)}/${s.slice(5, 7)}${s.length > 10 ? ` às ${s.slice(11, 16)}` : ""}` : "");
export const reais = (v?: number | null) => (v ?? 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
/** Today in the clinic's terms, from the server's clock ("2026-10-05T13:00"). */
export const hojeDe = (agora?: string) => (agora ?? new Date().toISOString()).slice(0, 10);

/** Opens one of the sheets the server writes (ASO, laudo, PCMSO, PGR, fatura) in a new tab, to print or save as PDF. */
export function abrirFolha(caminho: string) {
  window.open(`/api${caminho}`, "_blank", "noopener");
}

/** wa.me with the message, for a Brazilian mobile written any way ("(19) 99876-5432"). */
export function linkWhatsApp(telefone: string, texto: string): string | null {
  let d = (telefone || "").replace(/\D/g, "");
  if (d.length === 10 || d.length === 11) d = `55${d}`;
  return d.length === 12 || d.length === 13 ? `https://wa.me/${d}?text=${encodeURIComponent(texto)}` : null;
}

/** "529.982.247-25" while typing. */
export function mascaraCpf(v: string): string {
  const d = v.replace(/\D/g, "").slice(0, 11);
  return d.replace(/^(\d{3})(\d)/, "$1.$2").replace(/^(\d{3})\.(\d{3})(\d)/, "$1.$2.$3").replace(/\.(\d{3})(\d)/, ".$1-$2");
}

/** "11.222.333/0001-81" while typing (also the alphanumeric CNPJ of 2026). */
export function mascaraCnpj(v: string): string {
  const d = v.replace(/[^0-9A-Za-z]/g, "").toUpperCase().slice(0, 14);
  return d.replace(/^(\w{2})(\w)/, "$1.$2").replace(/^(\w{2})\.(\w{3})(\w)/, "$1.$2.$3").replace(/\.(\w{3})(\w)/, ".$1/$2").replace(/(\w{4})(\w)/, "$1-$2");
}

/** A file picked by the person, as the API takes it: {nome, dados (base64)}. */
export function lerArquivo(f: File): Promise<{ nome: string; dados: string }> {
  return new Promise((ok, falha) => {
    const r = new FileReader();
    r.onload = () => ok({ nome: f.name, dados: String(r.result).split(",").pop() ?? "" });
    r.onerror = () => falha(new Error("Não deu para ler o arquivo."));
    r.readAsDataURL(f);
  });
}
