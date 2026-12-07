import type { Estilo, FotoTipo, Marca } from "./marca";

/* ---------------------------------------------------------------- approaches */
export type Recursos = { questionarios: boolean; humor: boolean; tarefas: boolean; followup: boolean; aviso_tempo: boolean; checkin: boolean };
export interface AbordagemResumo {
  chave: string; nome: string; curto: string; resumo: string; recursos: Recursos; wiki: boolean;
  exemplos: { tarefas: string[]; registros: string[]; formulacao: string[] };
}
export interface Campo { chave: string; rotulo: string; tipo: "texto" | "linha" | "0a10" }
export interface FormRegistro { chave: string; nome: string; intro: string; campos: Campo[] }
export interface AbordagemConfig {
  chave: string; nome: string; curto: string; resumo: string; notas: string[];
  formulacao: { chave: string; rotulo: string; dica: string }[];
  tarefas: { titulo: string; descricao: string; registro: string | null }[];
  registros: FormRegistro[]; roteiro: string[]; anamnese: { chave: string; rotulo: string }[]; recursos: Recursos;
  medidas: { pergunta: string; rotulo_min: string; rotulo_max: string }[];
  wiki: boolean;
}
export type WikiBloco =
  | { tipo: "p"; texto: string }
  | { tipo: "nota"; texto: string }
  | { tipo: "lista"; itens: string[] }
  | { tipo: "linha"; itens: [string, string][] }
  | { tipo: "dados"; itens: [string, string][] };
export interface WikiPagina {
  chave: string; titulo: string; resumo: string; atualizado: string; aviso: string;
  secoes: { id: string; titulo: string; blocos: WikiBloco[] }[]; fontes: [string, string][];
}
export interface Registro { id: number; patient_id: number; tipo: string; nome: string; campos: { rotulo: string; valor: string }[]; criado_em: string; lido_em: string | null; privado: number }
export interface Espaco { abordagem: string; recursos: Recursos; registros: string[]; tarefas: number; questionarios: number; tem_tarefas: boolean; tem_plano: boolean; documentos: number }

export type Status = "agendada" | "confirmada" | "andamento" | "realizada" | "cancelada" | "faltou";

export interface Profile {
  confirmar_quando?: ConfirmarQuando | null;
  nome: string; crp: string; abordagem: string; email: string; telefone: string;
  valor_sessao: number; duracao: number; chave_pix: string; cidade: string; antecedencia_cancelamento: number;
  horarios: { dias: number[]; inicio: string; fim: string; intervalo: [string, string] | [] };
  abordagens: string[];
  nome_consultorio: string; cor: string; cor_escura: string; foto: string; foto_tipo: FotoTipo; foto_psi: string; estilo: Estilo; metas: Metas; dominio: string; apresentacao: string; boas_vindas: string;
  mensagens: Record<string, string>; slug: string;
  instagram: string; aceitando: boolean | number; mostrar_whatsapp: boolean | number; titulo_prof: "" | "Psicóloga" | "Psicólogo";
  contrato_texto: string; contrato_em: string | null; mostrar_horarios: boolean | number; antecedencia_agendamento: number;
  frase?: string;
  end_logradouro: string; end_bairro: string; end_uf: string; end_cep: string; mostrar_endereco: boolean | number; seo_titulo: string; seo_descricao: string;
}
/** How the consultório's page shows on Google (busca.py). */
export interface Busca { titulo: string; descricao: string; titulo_sugerido: string; descricao_sugerida: string; url: string; sitemap: string }

export interface Appointment {
  id: number; patient_id: number; nome: string; inicio: string; duracao: number; status: Status;
  primeira: number; confirmada_em: string | null; sala_espera_em: string | null; iniciada_em: string | null;
  encerrada_em: string | null; rascunho: string; demanda?: string;
  confirmada_por?: string;   // who confirmed it: "pac" or the name of the psychologist or the member of the team
  lembrete_enviado_em?: string | null;   // the reminder sent from the psychologist's WhatsApp ("Enviar confirmação")
  wa_enviado?: boolean;                  // ...or by Navid's WhatsApp
}

export interface Block { id: number; inicio: string; fim: string; motivo: string }

export interface Alert { id: number; tipo: "risco" | "aviso" | "ok"; titulo: string; texto: string; patient_id: number | null; link: string; criado_em: string }

export interface Activity { id: number; quando: string; tipo: "auto" | "psi" | "pac" | "equipe"; autor: string; texto: string }

/** The part of the profile the overview sends (app/main.py PERFIL_VISAO): a screen that needs more reads /api/profile. */
export type PerfilVisao = Pick<Profile, "nome" | "nome_consultorio" | "crp" | "cidade" | "titulo_prof" | "email" | "telefone" | "cor" | "cor_escura" | "estilo"
  | "foto" | "foto_tipo" | "foto_psi" | "frase" | "apresentacao" | "boas_vindas" | "instagram" | "aceitando" | "mostrar_horarios" | "mostrar_whatsapp"
  | "chave_pix" | "valor_sessao" | "duracao" | "horarios" | "antecedencia_cancelamento" | "antecedencia_agendamento" | "confirmar_quando" | "abordagens"
  | "slug" | "dominio">;
export interface Overview {
  agora: string; perfil: PerfilVisao; sessoes: Appointment[]; proxima: Appointment | null;
  kpis: { sessoes_hoje: number; feitas_hoje: number; recebido_mes: number; recebido_mes_anterior: number; a_receber: number; atrasado: number; ativos: number; proximos_7_dias: number };
  alertas: Alert[]; tarefas: { pendentes: number; feitas_7_dias: number }; espera: number; atividade: Activity[]; sala_espera: Appointment[];
  /** the authenticator app is on for whoever is logged in */
  autenticador?: boolean;
  /** the first steps: a new consultório (no session done yet), the hours changed from the default, and the steps skipped
   *  ("todos": the card hidden) */
  primeiros_passos?: { nova: boolean; horarios: boolean; feitos: string[]; convidou?: boolean; marcou?: boolean; paciente?: number | null } | null;
}
export interface Pendencia { chave: "evolucoes" | "receita" | "pedidos" | "registros"; n: number; titulo: string; texto: string; link: string; itens?: { nome: string; inicio: string; link: string }[] }

export interface PatientRow {
  id: number; nome: string; nascimento: string | null; idade: number | null; telefone: string; email: string; demanda: string;
  frequencia: string; valor: number; escala: "PHQ-9" | "GAD-7"; status: "ativo" | "alta" | "arquivado"; desde: string;
  proxima: string | null; ultima: string | null; sessoes: number; pontos: number[]; alerta: string | null; em_aberto: number;
  acesso: "sem" | "convidado" | "vencido" | "ativo"; abordagem: string; registros_novos: number; fora_trajetoria: boolean;
}

export interface Note { id: number; patient_id: number; appointment_id: number | null; data: string; texto: string; criada_em: string;
  rascunho?: number; finalizada_em?: string | null; editada_em?: string | null; avulsa?: number;
  anexos?: AnexoNota[] }   // the record's files (app/manuscrito.py)
/** A file of an evolution or a loose record: opened at `url` (with ?baixar=1, downloaded). */
export interface AnexoNota { id: number; nome: string; tipo: "imagem" | "pdf" | "documento" | "texto"; mime: string; bytes: number; paginas: number | null; criado_em: string; url: string }
/** Whether "Transformar em texto com IA" can be offered on a record's files, and why not. */
export interface Patient { leitura_ia?: { ligada: boolean; motivo: string | null } }
export interface Task { id: number; patient_id: number; nome?: string; titulo: string; descricao: string; enviada_em: string; prazo: string | null; feita_em: string | null; resposta: string; questionario?: string }
export interface Charge { id: number; patient_id: number; nome?: string; appointment_id: number | null; descricao: string; valor: number; vencimento: string; pago_em: string | null; cancelada_em: string | null; cobrado_em: string | null; recibo_em: string | null; status: "pendente" | "pago" | "atrasado" | "cancelada";
  informado_em?: string | null;       // the patient said they paid and the psychologist has not confirmed yet
  recibo_enviado_em?: string | null;  // the receipt actually went out (logic.recibos_enviados); missing: not sent
}
export interface Scale { id: number; tipo: string; pontos: number; respostas: (number | string)[]; data: string; faixa: string; subescalas: { nome: string; pontos: number; faixa: string }[] }
export interface Mood { id: number; valor: number; texto: string; criado_em: string }
export interface Message { id: number; patient_id: number | null; nome?: string | null; canal: string; assunto: string; texto: string; origem: string; quando: string; para?: string;
  wa_status?: WaStatus; wa_erro?: string;
  vencida?: boolean }   // /api/outbox: no longer holds (the session cancelled or passed, the charge paid): nothing to send
/** What happened to a message sent by Navid's own WhatsApp number ('' when it never went that way). */
export type WaStatus = "" | "sem_autorizacao" | "falhou" | "vencido" | "enviando" | "enviado" | "entregue" | "lido";
/** The patient's agreement to the automatic reminders. por: who recorded it. */
export interface WhatsappPaciente { disponivel: boolean; autorizado: boolean; autorizado_em: string | null; por: "" | "paciente" | "psicologo" | "convite"; saiu_em: string | null }
/** Configurações, Mensagens: whether the server can send (servidor), whether this consultório does (ligado), this month. */
export interface WhatsappConfig {
  servidor: boolean; ligado: boolean; mes: Partial<Record<WaStatus, number>>; pacientes: number; autorizados: number;
  modelos: { nome: string; quando: string; previa: string; botoes: string[] }[];
}

export interface Access { estado: "sem" | "convidado" | "vencido" | "ativo"; email?: string; criado_em?: string; ultimo_acesso?: string | null; expira_em?: string }
/** GET /patients/{id}/convite: the link to send again (the invite waiting or expired, or the login address) */
export interface LinkAcesso { estado: Access["estado"]; slug: string; caminho: string | null; expira_em: string | null; mensagem: string; email?: string }

/* ---------------------------------------------------------------- questionário inicial (app/questionario_inicial.py) */
export type TipoPergunta = "curta" | "longa" | "escolha";
export interface PerguntaInicial { chave: string; rotulo: string; tipo: TipoPergunta; dica: string; obrigatoria: boolean; opcoes: string[] }
export interface PerguntaConfig extends PerguntaInicial { ativa: boolean; origem: "padrao" | "abordagem" | "propria"; abordagem: string; abordagem_nome: string }
export interface QuestionarioConfig { ativo: boolean; perguntas: PerguntaConfig[]; personalizado: boolean; padrao: PerguntaConfig[]; max: number }
export interface QuestionarioDoPaciente { ativo: boolean; perguntas: PerguntaInicial[]; respostas: { chave: string; rotulo: string; valor: string }[] }

export interface Patient extends Omit<PatientRow, "proxima" | "ultima" | "sessoes" | "pontos" | "alerta" | "em_aberto" | "acesso" | "registros_novos" | "fora_trajetoria"> {
  acesso: Access; config: AbordagemConfig; formulacao: Record<string, string>; formulacao_outras?: { chave: string; rotulo: string; valor: string; outra: string }[]; registros: Registro[]; questionarios_sugeridos: string[];
  contato_emergencia: string; contrato_aceito_em: string | null;
  endereco?: string; cep?: string; rua?: string; numero?: string; complemento?: string; bairro?: string; cidade?: string; uf?: string; pais?: string;
  contato_preferido?: "whatsapp" | "ligacao" | "email"; genero?: string; estado_civil?: string; religiao?: string; religiao_outra?: string; profissao?: string; escolaridade?: string;
  emergencia_nome?: string; emergencia_vinculo?: string; emergencia_telefone?: string; nome_social?: string;
  tipo?: "particular" | "convenio"; convenio?: string; modalidade?: string; disponibilidade?: Record<string, number[]>;
  dia_pagamento?: string; forma_pagamento?: "" | "dinheiro" | "pix" | "debito" | "credito";
  anamnese: Record<string, string>; questionario_inicial: QuestionarioDoPaciente;
  sessoes: Appointment[]; notas: Note[]; tarefas: Task[]; cobrancas: Charge[]; escalas: Scale[]; humor: Mood[]; alertas: Alert[]; mensagens: Message[];
  whatsapp: WhatsappPaciente;
  cpf: string; responsavel_nome: string; responsavel_cpf: string; cpf_ok: boolean;
  alta_em: string | null; alta_mensagem: string; alta_followup_em: string | null;
  // archived instead of excluded, with a history the CFP asks to keep (app/exclusao.py)
  arquivado_em?: string | null; guardar_ate?: string | null; status_antes?: string;
  checkins: Checkin[]; medidas: Medida[]; plano: Plano | null; documentos: DocResumo[];
  contrato_texto: string; contrato_pendente: boolean; trajetoria: Trajetoria | null;
  transcricao: TranscricaoPaciente;
}

/* ---------------------------------------------------------------- before, during and after each session */
export interface Checkin { appointment_id: number; patient_id: number; chegada: number | null; trazer: string; criado_em: string }
export interface Medida { id: number; patient_id: number; pergunta: string; rotulo_min: string; rotulo_max: string; ativa: number; criada_em: string; respostas: { data: string; valor: number }[] }
export interface Contato { nome: string; telefone: string }
export interface PlanoCampos { sinais: string; estrategias: string; distracoes: string; contatos: Contato[]; profissionais: string; ambiente: string; razoes: string }
export interface Plano { campos: PlanoCampos; atualizado_em: string; atualizado_por: "psi" | "pac"; versao: number }
export interface Trajetoria { inicio: number; atual: number; semanas: number }
/** The documents of the Resolução CFP 06/2019 and the others (app/documentos.py); the record (prontuário) is issued from Prontuário. */
export type TipoDoc = "declaracao" | "atestado" | "relatorio" | "multiprofissional" | "laudo" | "parecer" | "encaminhamento" | "comprovante" | "carta" | "prontuario";
export interface DocResumo { id: number; tipo: TipoDoc; titulo: string; visivel: number; criado_em: string }
export interface Documento extends DocResumo {
  patient_id: number; texto: string; paciente: string; marca: Marca;
  assinatura: { nome: string; crp: string; titulo_prof: string; email: string; telefone: string; cidade: string };
}
export interface ReceitaLinha { id: number; valor: number; descricao: string; pago_em: string; receita_em: string | null; patient_id: number; nome: string; cpf: string; responsavel_nome: string; responsavel_cpf: string }
export interface Receita { mes: string; linhas: ReceitaLinha[]; faltam: number; sem_cpf: number }

export interface Room extends Appointment {
  abordagem: Pick<AbordagemConfig, "chave" | "curto" | "notas" | "roteiro" | "recursos">; agora: string; contato_emergencia: string; escala: "PHQ-9" | "GAD-7";
  notas: Note[]; tarefas: Task[]; escala_pontos: number[]; humor: Mood[];
  checkin: { chegada: number | null; trazer: string; criado_em: string } | null;
  medidas: Medida[]; tem_plano: boolean;
  transcricao: { motivo: string | null; motivo_meet: string | null; motor: MotorTranscricao; via: "" | "meet"; id: number | null; ativa: boolean;
    servidor: string | null; trechos: number; ia: IaSessaoEstado };
}

export interface Automation { chave: string; titulo: string; descricao: string; ligada: boolean; envios_30d: number }

export interface Finance {
  meses: { mes: string; recebido: number; previsto: number }[];
  recebido_mes: number; previsto_mes: number; a_receber: number; atrasado: number; agendado: number;
  faltas_mes: number; sessoes_mes: number; cobrancas: Charge[]; chave_pix: string;
}

export interface Waiting { id: number; nome: string; telefone: string; preferencia: string; criado_em: string; origem: string; mensagem: string; horario: string | null; contatado_em: string | null; dados?: Record<string, unknown> }
export interface Livres { livres: string[]; duracao: number }

export interface OpcaoQ { rotulo: string; valor: number }
/** A questionnaire, ready or built by the psychologist: an item with no options asks for a written answer. */
export interface ScaleDef { chave: string; nome: string; sobre: string; pergunta: string; itens: { texto: string; opcoes: OpcaoQ[] | null }[]; max: number;
  faixas: [number, string][]; menor_melhor: boolean; fonte: string; proprio: boolean; arquivado: boolean; escala?: string }

export interface User { id: number; email: string; nome: string; papel: "psi" | "pac" | "equipe" | "empresa"; patient_id: number | null; slug: string; equipe?: AcessoEquipe;
  empresa?: AcessoEmpresa }
/** Who is logged in to a client company's portal (papel "empresa", app/portal_empresa.py). */
export interface AcessoEmpresa { empresa_id: number; empresa: string; razao_social: string; master: boolean; permissoes: PermissaoPortal[]; setores: number[];
  unidades: number[]; cargo: string }
export type PermissaoPortal = "colaboradores_ver" | "colaboradores_editar" | "exames_solicitar" | "asos_ver" | "documentos_ver" | "financeiro_ver" | "acessos";
export interface PublicProfile { nome: string; crp: string; chave_pix: string; cidade: string; antecedencia_cancelamento: number; duracao: number }
export interface Pub { agora: string; perfil: PublicProfile; marca?: Marca; paciente?: ContaPaciente }
/** What the patient's Minha conta shows of their record (from /me when the server sends it, else GET /patients/{id}). */
export type ContaPaciente = Pick<Patient, "nome" | "telefone" | "cpf" | "responsavel_nome" | "responsavel_cpf" | "status" | "whatsapp">;
export interface AuthState { user: User | null; agora: string; perfil: PublicProfile | null; marca: Marca | null; codigo?: boolean; sms?: boolean; cobranca?: boolean; host_slug?: string | null; dominio?: string;
  admin?: string | null; assinatura?: PlanoNavid | null }
export interface Metas { receita_mensal?: number; sessoes_semana?: number }
export interface Gestao {
  periodo: "3" | "6" | "12"; de: string; ate: string;
  dinheiro: { recebido: number; previsto: number; atrasado: number; ticket_medio: number; recebido_mes: number; a_receber_mes: number; meta_mes: number | null;
    custos: number; lucro: number; margem: number | null; custo_por_sessao: number | null; custos_mes: number; lucro_mes: number; realizadas_mes: number;
    equilibrio: { fixos: number; sobra_por_sessao: number; sessoes: number | null }; tem_custos: boolean };
  categorias: { categoria: string; nome: string; grupo: string; valor: number }[];
  sessoes: { realizadas: number; faltas: number; canceladas: number; futuras: number; taxa_faltas: number; horas_atendidas: number; horas_disponiveis: number;
    ocupacao: number; semana: number; proxima_semana: number; limite_semana: number };
  mapa: { dias: number[]; horas: number[]; celulas: { dia: number; hora: number; n: number }[] };
  serie: { mes: string; recebido: number; previsto: number; custos: number; realizadas: number; faltas: number; novos: number; altas: number }[];
  pacientes: { ativos: number; novos: number; altas: number; media_sessoes: number;
    sumidos: { id: number; nome: string; ultima: string | null }[]; faltosos: { id: number; nome: string; faltas: number }[];
    sem_primeira?: { id: number; nome: string; desde: string | null }[] };
}
export interface MensagemPadrao { chave: string; assunto: string; quando: string; padrao: string; palavras?: string[] }

export type TipoCusto = "diaria" | "semanal" | "quinzenal" | "mensal" | "bimestral" | "trimestral" | "semestral" | "anual" | "intervalo"
  | "parcelada" | "avulsa" | "por_sessao" | "percentual";
export interface CategoriaCusto { grupo: string; chave: string; nome: string; dedutivel: boolean; tipo: TipoCusto }
export interface RegraCusto { id: number; descricao: string; categoria: string; nome_categoria: string; grupo: string; tipo: TipoCusto; valor: number;
  dia: number; inicio: string; fim: string | null; dedutivel: boolean; ativa: boolean; parcelas: number | null;
  /** how it repeats, in words ("toda sexta", "a cada 2 meses, dia 5"); by day: its first and last day, step and weekdays (Monday is 0) */
  repeticao: string; por_dia: boolean; unidade: "" | "dia" | "semana" | "mes"; a_cada: number; dias_semana: number[]; inicio_data: string | null; fim_data: string | null }
export interface ContaMes { id: number; descricao: string; categoria: string; nome_categoria: string; valor: number; data: string; custo_id: number | null;
  tipo: TipoCusto; repeticao?: string; paga: boolean; vencida: boolean; parcela: string; dedutivel: boolean }
export interface CustoCalculado { custo_id: number; descricao: string; categoria: string; nome_categoria: string; tipo: TipoCusto; valor: number; base: string; dedutivel: boolean }
export interface Custos {
  mes: string; atual: string; lancadas: ContaMes[]; calculados: CustoCalculado[]; total: number; dedutivel: number; a_pagar: number; vencido: number;
  recebido: number; realizadas: number; total_anterior: number; regras: RegraCusto[]; catalogo: CategoriaCusto[]; tipos: { chave: TipoCusto; nome: string }[];
}

export type MotorTranscricao = "navegador" | "servidor";
export type QuemFala = "psi" | "pac" | "sala";
export interface TranscricaoResumo { id: number; appointment_id: number; patient_id: number; motor: MotorTranscricao; via: "" | "meet"; iniciada_em: string;
  encerrada_em: string | null; apagar_em: string | null; trechos: number; inicio_sessao: string; ia_em: string | null }
export interface TranscricaoPaciente { disponivel: boolean; autorizada: boolean; autorizada_em: string | null; via: string | null; termo_novo: boolean;
  termo: string[]; agora: number[]; lista?: TranscricaoResumo[] }
export interface TranscricaoConfig { ativa: boolean; aceite_em: string | null; versao: string | null; versao_atual: string; retencao_dias: number;
  motor: MotorTranscricao; termo: string[]; termo_paciente: string[]; retencoes: { dias: number; nome: string }[]; servidor: "api" | "local" | null;
  ia: boolean; ia_disponivel: boolean; ia_por_mes: number }
export interface Trecho { id: number; quem: QuemFala; t_ms: number; texto: string }
/** The AI's draft of a session's evolution (app/evolucao.py): a suggestion the psychologist reviews. */
export interface RascunhoIA { evolucao: string; temas: string[]; proxima: string[]; combinados: string[];
  atencao: { trecho: string; motivo: string }[]; aviso: string; em: string }
export interface IaSessaoEstado { ligada: boolean; motivo: string | null; em: string | null; por_mes: number; usados_mes: number }
export interface Transcricao extends Omit<TranscricaoResumo, "trechos"> { nome: string; quem: Record<QuemFala, string>; trechos: Trecho[];
  ia: RascunhoIA | null; ia_estado: IaSessaoEstado }

// ------------------------------------------------------------------ Navid's plan (app/central.py: assinatura)
export interface PlanoNavid { cobranca?: boolean; plano: string; nome: string; preco: number; status: "gratis" | "ativo" | "bloqueado"; gratis_ate: string; pago_ate: string | null;
  isento: boolean; ate: string | null; dias: number | null; pagamento_informado: { id: number; informado_em: string } | null }

// ------------------------------------------------------------------ personalização com IA (app/personalizar.py)
export type PapelImagem = "material" | "logo" | "capa" | "espaco" | "equipe" | "artigo" | "original";
export interface ImagemMaterial { id: string; papel: PapelImagem; bytes: number; criado_em: string; url: string }
export interface MembroEquipe { id: number; nome: string; titulo: "" | "Psicóloga" | "Psicólogo"; crp: string; sobre: string; foto: string | null; foto_url: string;
  ordem: number; autorizou_imagem_em: string | null; avisos?: string[] }
export type ParteProposta = "cores" | "estilo" | "textos" | "imagens";
export interface TextosProposta { nome_consultorio: string; frase: string; apresentacao: string; boas_vindas: string }
export interface DadosProposta {
  resumo: string; cores: { marca: string; escura: string }; estilo: Estilo; textos: TextosProposta;
  imagens: { logo: string | null; capa: string | null; espaco: string[] }; porque: Record<ParteProposta, string>; avisos: string[]; variacao?: string;
}
export interface Proposta { id: number; token: string; criado_em: string; origem: "ia" | "variacao"; pai: number | null; aplicada_em: string | null;
  dados: DadosProposta; urls: { logo: string; capa: string; espaco: string[] }; pedido: { desejo?: string; fichas?: string[]; site?: string; variacao?: string; ajuste?: string } }
export interface VersaoMarca { id: number; criado_em: string; origem: "ia" | "manual" | "desfazer"; resumo: string }
export interface CotaIA { usados: number; gratis: number; gratis_ate: string; no_mes_gratis: boolean; extra: number; restantes: number }
export interface PainelPersonalizar { ia: boolean; cota: CotaIA; material: ImagemMaterial[]; equipe: MembroEquipe[]; mostrar_equipe: boolean;
  propostas: Proposta[]; versoes: VersaoMarca[]; marca: Marca; fichas: string[]; dominio: string }

// ------------------------------------------------------------------ vídeo e WhatsApp (app/video.py)
/** Where one session happens (video.link_da_sessao): its own Meet link, the fixed Meet room, or Navid's room. */
export interface SalaSessao { tipo: "navid" | "meet"; link: string; origem: "navid" | "fixo" | "manual" | "google"; falta_meet?: boolean }
export interface GoogleConta { disponivel: boolean; conectado: boolean; expirado: boolean; email: string; conectado_em: string | null }
export interface VideoConfig { video: "navid" | "meet"; meet_link: string; google: GoogleConta }
export interface SalaDaSessao { id: number; sala: SalaSessao; video: "navid" | "meet"; google: GoogleConta }

// ------------------------------------------------------------------ a agenda no Google Agenda e no celular (app/calendario.py)
export type TituloCalendario = "sessao" | "iniciais" | "nome";
/** The private calendar link: whether there is one and how sessions are named. `caminho` only in the answer that made it. */
export interface CalendarioEstado { ativo: boolean; criado_em: string | null; titulo: TituloCalendario; caminho?: string }
export type ChaveModelo = "proxima" | "convite" | "boas-vindas" | "lembrete" | "livre";
export interface ModeloWhatsapp { chave: ChaveModelo; nome: string; texto: string; indisponivel: string }
export interface MensagemWhatsapp {
  nome: string; primeiro_nome: string; telefone: string; whatsapp: string; psicologo: string; acesso: Access["estado"];
  sessao: { id: number; inicio: string; quando: string; sala: SalaSessao } | null; modelos: ModeloWhatsapp[];
}
// each session row carries its own Meet link; the patient's also say where the session happens
export interface Appointment { meet_link?: string; meet_origem?: "" | "manual" | "google"; sala?: SalaSessao;
  /** the patient's own view: a patient seen at the consultório (the address; `video`: the room still opens, for a session by video now and then) */
  presencial?: { endereco: string; video: boolean } | null }

// ------------------------------------------------------------------ plano e verificação (app/plano.py)
export interface PagamentoNavid { id: number; valor: number; meses: number; status: "informado" | "confirmado" | "recusado"; informado_em: string;
  resolvido_em: string | null; observacao: string }
export interface PlanoDetalhe extends PlanoNavid { slug: string; pagamentos: PagamentoNavid[]; pix: { chave: string; nome: string; cidade: string } | null;
  meses: number[]; suporte: string }
export interface Enviado { email: boolean | null; sms: boolean | null }
export interface CadastroIniciado { dois_fatores: boolean; cadastro?: string; email?: string; celular?: string | null; sms?: boolean; enviado?: Enviado; espera?: number;
  codigos?: { email?: string; celular?: string } }
export interface Reenviado { enviado: Enviado; espera: number; codigos?: { email?: string; celular?: string }; codigo?: string }
export interface Entrada { ok?: boolean; papel?: "psi" | "pac" | "admin"; slug?: string | null; segundo_fator?: boolean; login?: string; email?: string;
  metodo?: "app" | "email"; celular?: string | null; enviado?: Enviado; espera?: number; codigo?: string }
/** Configurações, Segurança (app/autenticador.py): the authenticator app, and the recovery codes right after making them. */
export interface DoisFatores { ativo: boolean; desde: string | null; recuperacao: number; email_codigo?: boolean; codigos?: string[] }

// ------------------------------------------------------------------ admin e domínio (app/admin.py)
export interface IaTotais { pedidos: number; erros: number; entrada: number; saida: number; cache?: number; cache_leitura?: number; cache_escrita?: number; custo: number }
export interface IaDia extends IaTotais { dia: string }
export interface IaHora extends IaTotais { hora: number }
/** One request to the AI, as the admin lists it (GET /api/admin/ia). */
export interface IaPedido { id: number; quando: string; slug: string; consultorio: string; recurso: string; recurso_nome: string; modelo: string;
  entrada: number; saida: number; cache_leitura: number; cache_escrita: number; custo: number; ok: boolean; erro: string }
export interface AdminServico { chave: string; nome: string; ligado: boolean; variaveis: string[]; aviso?: string; extra?: { variavel: string; ligado: boolean };
  ultima?: { dia: string; ok: number; tamanho: number; erro: string } }  // the night's copy outside Fly (app/backup.py)
export interface AdminResumo {
  agora: string;
  consultorios: { total: number; novos_30: number };
  contas: { psi: number; pac: number };
  acessos: { periodo: string; dias: number; certos: number; errados: number }[];
  ia: { mes: IaTotais; total: IaTotais; por_dia: IaDia[] };
  plano: { gratis: number; ativo: number; bloqueado: number; isentos: number; nome: string; preco: number };
  pagamentos_a_confirmar: number; dominios_novos: number;
  servicos: AdminServico[];
}
export interface AdminEu { email: string; embutido: boolean; senha_propria: boolean }
export interface AdminConsultorio {
  slug: string; nome: string; psicologo: string; email: string; criado_em: string | null;
  plano: Pick<PlanoNavid, "status" | "ate" | "dias" | "isento" | "gratis_ate" | "pago_ate" | "pagamento_informado">;
  pacientes: number; sessoes_30: number; ultimo_acesso: string | null;
  ia: { usados: number; restantes: number; extra: number; pedidos: number; custo: number };
  dominios: string[];
}
export interface AdminConta { email: string; slug: string; papel: "psi" | "pac" | "equipe"; admin: boolean; embutido: boolean; ultimo_acesso: string | null; falhas_7d: number }
export interface AdminAcesso { id: number; quando: string; email: string; slug: string; papel: string; ok: boolean; ip: string; agente: string; navegador: string }
export interface AdminIa {
  dias: number; de: string; ate: string; filtros: { slug: string; recurso: string; modelo: string; situacao: "" | "ok" | "erro" };
  totais: IaTotais & { cache_leitura: number; cache_escrita: number; custo_medio: number; por_dia_medio: number; projecao_mes: number; dia_maior: string | null };
  por_dia: IaDia[]; por_hora: IaHora[];
  por_consultorio: (IaTotais & { slug: string; consultorio: string })[];
  por_recurso: (IaTotais & { recurso: string; nome: string })[];
  por_modelo: (IaTotais & { modelo: string })[];
  pedidos: IaPedido[]; mais: boolean;
  erros: { quando: string; slug: string; consultorio: string; recurso: string; modelo: string; erro: string }[];
  opcoes: { consultorios: { slug: string; consultorio: string }[]; recursos: { recurso: string; nome: string }[]; modelos: string[] };
}
export interface AdminAdmin { email: string; embutido: boolean; concedido_por: string; criado_em: string; senha_propria: boolean; conta: boolean }
export interface AdminPagamento {
  id: number; slug: string; valor: number; meses: number; status: "informado" | "confirmado" | "recusado"; informado_em: string; resolvido_em: string | null;
  por: string; observacao: string; email: string; consultorio: string; plano: Pick<PlanoNavid, "status" | "ate" | "dias" | "isento"> | null;
}
export type StatusPedido = "novo" | "andamento" | "concluido" | "recusado" | "cancelado";
export interface PedidoDominio {
  id: number; slug: string; email: string; dominio: string; tipo: "comprar" | "apontar"; alternativas: { dominio: string; situacao: string }[];
  disponivel: "sim" | "nao" | ""; contato: string; observacao: string; status: StatusPedido; resposta: string; criado_em: string; atualizado_em: string;
}
export interface PedidoDominioAdmin extends PedidoDominio { consultorio: string; psicologo: string; ligados: string[] }
export type SituacaoDominio = "livre" | "ocupado" | "incerto";
export interface VerificacaoDominio { dominio: string; situacao: SituacaoDominio; motivo: string; verificado_em: string; categoria: string; preco: string; aviso: string }


// ------------------------------------------------------------------ the consultório's own site (app/meusite.py) and its articles (app/artigos.py)
export type TipoSecao = "capa" | "sobre" | "como" | "temas" | "primeira" | "horarios" | "equipe" | "espaco" | "perguntas" | "artigos" | "onde" | "contato";
export interface ItemSite { titulo?: string; texto?: string; pergunta?: string; resposta?: string }
/** One section of the site. Which fields it has depends on its type (meusite.CAMPOS). */
export interface SecaoSite {
  tipo: TipoSecao; ligada: boolean; titulo?: string; texto?: string; intro?: string; frase?: string; formacao?: string[];
  itens?: ItemSite[]; passos?: { titulo: string; texto: string }[];
}
export interface SitePublicado {
  secoes: SecaoSite[]; temas: string[]; idiomas: string[];
  /** The look chosen in the wizard (blank: the consultório's own). */
  visual?: VisualSite;
  onde?: { como_chegar: string; acessibilidade: string[] };
  contato?: { email: string; resposta_horas: number | null };
}
export type TomSite = "acolhedor" | "direto" | "leve";
export type ModalidadeSite = "online" | "presencial" | "ambos";
export type PassoSite = "sobre" | "formacao" | "publico" | "onde" | "visual" | "jeito";
export type TipoFormacao = "graduacao" | "especializacao" | "mestrado" | "doutorado" | "outra" | "curso";
export interface ItemFormacao { tipo: TipoFormacao; nome: string; instituicao: string; ano: string }
export type EstiloSite = "" | "sobrio" | "acolhedor" | "moderno" | "natural" | "minimalista";
export type FonteSite = "" | "classica" | "moderna" | "arredondada";
export type CapaSite = "" | "lado" | "fundo" | "texto";
export type LogoSite = "" | "logo" | "iniciais" | "nenhum";
export interface VisualSite { estilo: EstiloSite; fonte: FonteSite; capa: CapaSite; logo: LogoSite; cores: "consultorio" | "proprias"; cor: string; cor_escura: string }
/** The wizard's answers (meusite._base): every one optional. */
export interface BaseSite {
  sobre_voce: string; link: string; anos: number | null; formacao: ItemFormacao[];
  publico: string[]; idade_min: number | null; idade_max: number | null; temas: string[];
  como_chegar: string; acessibilidade: string[]; convenios: string[]; reembolso: boolean | null; idiomas: string[];
  visual: VisualSite; tom: TomSite; contato: ("whatsapp" | "email")[]; email: string; resposta_horas: number | null;
}
/** What the wizard reads from (and writes to) the profile: it counts in the whole app. */
export interface CadastroSite {
  modalidade: "" | ModalidadeSite; cidade: string; end_uf: string; end_cep: string; end_logradouro: string; end_bairro: string;
  endereco_publico: "completo" | "bairro"; duracao: number; capa: string; capa_url: string; galeria: { id: string; url: string }[];
  telefone: string; mostrar_whatsapp: boolean;
  /** In person: whether the pages show the address at all (off: only the city). */
  mostrar_endereco: boolean;
}
export interface FaltaSite { passo: PassoSite; texto: string }
export interface Pauta { titulo: string; angulo: string }
export interface SiteRascunho { versao: number; secoes: SecaoSite[]; base: BaseSite; pautas: Pauta[] }
export interface CotaMes { por_mes: number; usados_mes: number }
export interface SiteEstado {
  rascunho: SiteRascunho | null; no_ar: boolean; publicado_em: string | null; editado_em: string | null; pendente: boolean; avisos: string[];
  faltas: FaltaSite[]; respostas: BaseSite; cadastro: CadastroSite; passos: Record<PassoSite, string>;
  url: string; ia: boolean; cota: CotaMes; nomes: Record<TipoSecao, string>;
  opcoes: {
    publicos: string[]; temas: string[]; tons: Record<TomSite, string>; idiomas: string[]; acessibilidade: string[]; convenios: string[];
    modalidades: Record<ModalidadeSite, string>; formacoes: Record<TipoFormacao, string>; estilos: Record<Exclude<EstiloSite, "">, string>;
    fontes: Record<Exclude<FonteSite, "">, string>; capas: Record<Exclude<CapaSite, "">, string>; logos: Record<Exclude<LogoSite, "">, string>;
    contatos: Record<"whatsapp" | "email", string>;
  };
  avisos_ia?: string[]; antes?: SecaoSite;
}
/** An article as the site lists it. */
export interface ArtigoResumo { slug: string; titulo: string; resumo: string; temas: string[]; capa: string; publicado_em: string | null; atualizado_em: string; leitura: number }
export interface ArtigoPublico extends ArtigoResumo { corpo: string }
export type CapaTipo = "arte" | "banner";
/** An article as the psychologist edits it. */
export interface Artigo {
  id: number; slug: string; titulo: string; resumo: string; temas: string[]; capa: string | null; capa_url: string; capa_tipo: CapaTipo; capa_de: string;
  status: "rascunho" | "publicado"; ia_em: string | null; criado_em: string; atualizado_em: string; publicado_em: string | null; leitura: number;
  corpo?: string; post?: { frase: string; legenda: string }; avisos?: string[];
  avisos_ia?: string[]; antes?: { titulo: string; resumo: string; corpo: string; temas: string[]; post: { frase: string; legenda: string } };
  /** Only when the article is opened: whether the AI is on in this server, and the colours of the art (the site's own, or the consultório's). */
  ia?: boolean;
  cores?: { cor: string; cor_escura: string };
}
export interface ArtigosLista { artigos: Artigo[]; cota: CotaMes; ia: boolean; pautas: Pauta[]; temas: string[] }


// ---- financeiro e fluxo de caixa (app/financeiro.py)
// these add to the interfaces above (TypeScript merges declarations of the same name)
export interface Charge { convenio_id?: number | null; forma?: string; glosa?: number; glosa_motivo?: string; guia?: string; enviado_em?: string | null; valor_original?: number | null }
export interface Patient { convenio_id?: number | null; carteirinha?: string }
export interface RegraCusto { no_fluxo?: boolean }
export interface ContaMes { no_fluxo?: boolean; paga_em?: string | null; comprovante?: string | null; mes?: string | null }
export interface CustoCalculado { no_fluxo?: boolean }

export type Periodo = "dia" | "semana" | "mes";
export type Situacao = "realizado" | "previsto" | "atrasado";
export type FormaPg = "pix" | "dinheiro" | "debito" | "credito" | "transferencia" | "link" | "convenio";
export interface Movimento {
  id: string; fonte: "cobranca" | "lancamento" | "despesa" | "calculado"; ref: number; tipo: "entrada" | "saida"; origem: string; categoria: string;
  nome_categoria: string; descricao: string; quem: string; patient_id: number | null; convenio_id: number | null; valor: number; bruto: number;
  retido: number; glosa: number; data: string; vencimento: string; situacao: Situacao; dedutivel: boolean; forma: string; no_fluxo: boolean;
  link: string; base?: string; serie?: string;
}
export interface DiaFluxo { data: string; entrou: number; saiu: number; previsto_entrar: number; previsto_sair: number; acumulado: number; projetado: number | null; saldo: number }
export interface SemanaFluxo extends Omit<DiaFluxo, "data"> { semana: string; de: string; ate: string }
export interface TotaisFluxo {
  entrou: number; saiu: number; resultado: number; previsto_entrar: number; previsto_sair: number; atrasado_entrar: number; atrasado_sair: number;
  saldo_final: number; saldo_previsto: number; saldo_previsto_fim?: number | null;
}
export interface OrigemValor { origem: string; nome: string; valor: number; previsto: number }
export interface CategoriaValor { categoria: string; nome: string; origem: string; valor: number; previsto: number }
export interface Fluxo {
  de: string; ate: string; hoje: string; saldo_inicial: number | null; tem_saldo: boolean; saldo_config: { valor: number; em: string } | null;
  movimentos: Movimento[]; dias: DiaFluxo[]; semanas: SemanaFluxo[]; totais: TotaisFluxo; por_origem: OrigemValor[]; por_categoria: CategoriaValor[];
  tem_cadastro: boolean;
}
export interface LinhaCobranca extends Charge {
  nome: string; telefone?: string; carteirinha?: string; convenio_nome: string | null; sessao_status: string | null; sessao_em: string | null;
  nota: string; forma_nome: string; dias?: number; sem_convenio?: boolean;  // a plan's session that did not happen: charge the patient or cancel
}
export interface ResumoFinanceiro {
  periodo: Periodo; data: string; de: string; ate: string; hoje: string;
  kpis: { entrou: number; previsto_entrar: number; saiu: number; previsto_sair: number; sobrou: number; a_receber: number; atrasado: number };
  grafico: { dias: DiaFluxo[]; semanas: SemanaFluxo[]; totais: TotaisFluxo; tem_dados: boolean };
  tem_cadastro: boolean; tem_saldo: boolean; saldo_hoje: number | null; por_origem: OrigemValor[]; por_categoria: CategoriaValor[];
  cobranca: { n_atrasadas: number; atrasado: number; antigas: LinhaCobranca[]; proximos: number; n_proximos: number };
  contas: { id: number; descricao: string; categoria: string; nome_categoria: string; valor: number; data: string; custo_id: number | null; vencida: boolean }[];
  chave_pix: string; movimentos: Movimento[]; n_movimentos: number;
}
export type FiltroCobranca = "aberto" | "atrasadas" | "pagas" | "todas";
export interface Devedor { patient_id: number; nome: string; telefone: string; total: number; n: number; mais_antiga: string; dias: number; ids: number[]; cobrado_em: string | null; mensagem: string }
export interface Cobrancas {
  filtro: FiltroCobranca; busca: string; contagens: Record<FiltroCobranca, { n: number; total: number }>; linhas: LinhaCobranca[]; total_linhas: number;
  kpis: { em_aberto: number; em_atraso: number; recebido_mes: number; inadimplencia: number; faturado_90: number; atrasado_90: number };
  devedores: Devedor[]; chave_pix: string; hoje: string; avisados?: LinhaCobranca[];
}
export interface Convenio {
  id: number; nome: string; registro_ans: string; cnpj: string; cnpj_fmt: string; valor_sessao: number; prazo_dias: number; retencao: number; ativo: boolean;
  observacao: string; pacientes: number; a_enviar: number; aguardando: number; atrasado: number; faltas: number;
}
export interface LinhaConvenio extends LinhaCobranca { sessao_inicio: string | null }
export interface ConvenioMes extends Omit<Convenio, "a_enviar" | "faltas"> {
  a_enviar: LinhaConvenio[]; enviados: LinhaConvenio[]; pagos: LinhaConvenio[]; faltas: LinhaConvenio[]; glosas: LinhaConvenio[]; por_vir: number;
  total_a_enviar: number; total_enviado: number; total_pago: number; total_glosa: number; total_retido: number;
}
export interface Faturamento { mes: string; atual: string; convenios: ConvenioMes[]; glosas_total: number; meses_pendentes: { mes: string; a_enviar: number; enviados: number; faltas: number }[] }
export interface Lancamento {
  id: number; tipo: "entrada" | "saida"; origem: string; categoria: string; nome_categoria: string; descricao: string; valor: number; data: string;
  pago_em: string | null; patient_id: number | null; convenio_id: number | null; pagador: string; pagador_doc: string; pagador_doc_fmt: string;
  pagador_tipo: "pf" | "pj" | ""; retido: number; dedutivel: boolean; no_fluxo: boolean; serie: string; comprovante: string | null; observacao: string; na_serie: number; depois: number;
  /** a monthly tax typed by hand: the month it pays (YYYY-MM, "" when not said), and whether the form asks for it */
  competencia: string; pede_competencia: boolean;
}
export interface CatalogoFinanceiro {
  entradas: { chave: string; nome: string }[]; saidas: Record<"imposto" | "retirada" | "outro", { chave: string; nome: string; dedutivel: boolean; competencia: boolean }[]>;
  custos: CategoriaCusto[]; tipos_custo: { chave: TipoCusto; nome: string }[]; formas: { chave: FormaPg; nome: string }[];
  convenios: Convenio[]; pacientes: { id: number; nome: string; tipo: string; convenio_id: number | null }[];
}
export interface Reembolso {
  de: string; ate: string; hoje: string; total: number; marca: Marca;
  paciente: { id: number; nome: string; cpf: string; responsavel_nome: string; responsavel_cpf: string };
  sessoes: { id: number; descricao: string; valor: number; pago_em: string; forma: string; forma_nome: string; data: string }[];
  assinatura: { nome: string; crp: string; titulo_prof: string; email: string; telefone: string; cidade: string };
}

// ---- tributos (app/tributos.py)
export type PerfilFiscalTipo = "pf" | "pf_2027" | "simples" | "presumido";
export interface PerfilFiscal {
  perfil: PerfilFiscalTipo; municipio: string; uf: string; cnpj: string; desconto: "auto" | "livro_caixa" | "simplificado"; folha_mensal: number;
  cpf: string; registro: string;  // the psychologist's own, for the Receita Saúde file of the Carnê-Leão Web
  iss: { modo: "isento" | "fixo" | "percentual"; valor: number; periodo: "mes" | "ano"; dia: number; mes: number };
  inss: { plano: "20" | "11" | "nenhum"; base: number };
  simples: { dentro_das: boolean };
}
export interface PerfilFiscalResposta {
  perfil: PerfilFiscal; perfis: Record<PerfilFiscalTipo, string>; cnpj_formatado: string; salario_minimo: number; teto_inss: number;
  desconto_simplificado: number; revisado_em: string; valor_sessao: number;
}
export type TipoVencimento = "darf" | "inss" | "das" | "iss" | "dmed" | "irpf" | "reforma" | "receita_saude";
/** One due date of the tax calendar (tributos.vencimentos). */
export interface Vencimento {
  data: string; titulo: string; detalhe: string; valor: number | null; tipo: TipoVencimento; link: string;
  categoria: string; competencia: string; aproximada: boolean; lancado?: boolean; pago?: boolean; proprio?: boolean; valor_lancado?: number | null;
  ate_hoje?: number | null;
}
export interface AlertaFiscal { nivel: "aviso" | "info"; titulo: string; texto: string; link?: string }
export type SituacaoCarneLeao = "futuro" | "em_andamento" | "pago" | "a_pagar" | "vencido" | "acumula" | "sem_imposto";
export interface CarneLeaoMes {
  mes: string; vencimento: string; situacao: SituacaoCarneLeao;
  pf?: number; pj?: number; retido?: number; exterior?: number; livro_caixa?: number; inss_pago?: number; rendimentos?: number; deducoes?: number;
  base?: number; imposto_tabela?: number; redutor?: number; imposto?: number; lc_usado?: number; inss?: number; deducao?: "livro_caixa" | "simplificado";
  sobra_lc?: number; inss_estimado?: boolean; acumulado_anterior?: number; darf?: number; acumula?: number; lancado?: boolean; pago?: boolean;
  darf_previsto?: number | null;
}
export interface CarneLeao { ano: number; meses: CarneLeaoMes[]; totais: Record<string, number>; perfil: PerfilFiscalTipo; desconto: string; para_declaracao: number }
export interface SimplesCalc {
  rbt12: number; folha12: number; fator_r: number; anexo: "III" | "V"; faixa: number; aliquota_nominal: number; deducao: number;
  aliquota_efetiva: number; das: number; parte_pis_cofins: number; folha_28: number; acima_do_teto: boolean;
}
export interface ItemImposto { chave: string; nome: string; valor: number; detalhe: string }
export interface ResumoFiscal {
  mes: string; atual: string; perfil: PerfilFiscal; perfil_nome: string; pf: number; pj: number; retido: number; exterior: number; livro_caixa: number;
  recebido: number; itens: ItemImposto[]; total: number; proporcao: number | null; proximas: Vencimento[]; alertas: AlertaFiscal[];
  receita_pendentes: number; carne_leao?: CarneLeaoMes; simples?: SimplesCalc; darf_previsto?: number | null; receita_12m: number;
}
export interface Regime {
  chave: string; nome: string; ano: number; itens: { nome: string; valor: number }[]; imposto: number; contador: number; efetivo: number;
  liquido: number; nota: string; menor: boolean;
}
export interface Simulacao {
  entrada: { faturamento: number; despesas: number; folha: number; contador: number; iss: number; cbs: number };
  padrao: { faturamento: number; despesas: number; folha: number; iss: number; cbs: number; preco: number };
  regimes: Regime[]; menores: Record<string, string>; aliquota_2027: number;
  fator_r: { fator_r: number; anexo: "III" | "V"; folha_28: number; aliquota_efetiva: number };
  preco: { preco: number; aliquota: number; imposto_no_preco: number; liquido_no_preco: number; preco_mesmo_liquido: number; imposto_no_preco_novo: number };
  perfil: PerfilFiscal; empresa?: SimplesCalc & { mes: string; recebido_mes: number; rbt12_meses: number };
}
/** A patient's payment that needs a Receita Saúde receipt: a session's charge or an entry of the fluxo de caixa. */
export interface LinhaReceita {
  fonte: "cobranca" | "lancamento"; id: number; valor: number; descricao: string; pago_em: string; receita_em: string | null; patient_id: number;
  nome: string; cpf: string; responsavel_nome: string; responsavel_cpf: string; pagador_nome: string; pagador_cpf: string;
  beneficiario_nome: string; beneficiario_cpf: string; outro_pagador: boolean; falta_cpf: boolean;
}
export interface ReceitaMes { mes: string; linhas: LinhaReceita[]; faltam: number; sem_cpf: number }
export interface ReceitaPendentes { total: number; valor: number; meses: Record<string, number>; linhas: LinhaReceita[]; sem_cpf: number;
  valores?: Record<string, number>; total_linhas?: number; sem_cpf_pacientes?: { patient_id: number; nome: string }[] }
/** A payment in the month's file for the Carnê-Leão Web, or one left out with why and how to fix it (tributos._lote). */
export interface ItemLote { fonte: "cobranca" | "lancamento"; id: number; patient_id: number; nome: string; pagador_nome: string; valor: number; pago_em: string }
export interface ForaLote extends ItemLote { motivo: string; como: string; link: string }
export interface ReceitaLote { mes: string; itens: ItemLote[]; fora: ForaLote[]; total: number; cpf: string; registro: string; chave: string; limite: number }
export interface Recebimento { data: string; descricao: string; paciente: string; pagador: string; doc: string; tipo: "PF" | "PJ" | "Exterior"; valor: number; glosa: number; retido: number; origem: string }
export interface LivroCaixaMes {
  mes: string; carne_leao: CarneLeaoMes; recebimentos: Recebimento[];
  despesas: { id: number; descricao: string; nome_categoria: string; valor: number; data: string; paga_em: string; comprovante: string | null; fonte: "custos" | "fluxo" }[];
  calculados: { custo_id: number; descricao: string; nome_categoria: string; valor: number; base: string }[];
}
export interface ContadorResumo {
  de: string; ate: string; recebimentos: { n: number; total: number; pf: number; pj: number; sem_doc: number };
  despesas: { n: number; total: number; dedutivel: number }; lancamentos: { n: number }; recibos: { n: number };
}
export interface DmedResumo { ano: number; prazo: string; responsaveis: number; linhas: number; total: number; sem_cpf: { patient_id: number; nome: string }[] }
export interface ItemRegulatorio { chave: string; ok: boolean; titulo: string; texto: string; link: string | null; pessoas?: { id: number; nome: string }[] }
export interface Regulatorio { itens: ItemRegulatorio[]; pendentes: number }

// ---- agenda inteligente (app/agenda.py)
export type TipoEvento = "pessoal" | "consultorio" | "lembrete";
export type Repete = "" | "semanal" | "quinzenal" | "mensal";
/** One occurrence of an event (repeats are expanded by the server); whole-day ones have dates without time. */
export interface Evento {
  id: number; chave: string; data: string; titulo: string; tipo: TipoEvento; dia_todo: boolean; bloqueia: boolean;
  inicio: string; fim: string; repete: Repete; repete_ate: string | null; local: string; notas: string; serie_inicio: string;
}
export interface EventoSalvo {
  id: number; titulo: string; tipo: TipoEvento; inicio: string; fim: string | null; dia_todo: boolean; bloqueia: boolean;
  repete: Repete; repete_ate: string | null; local: string; notas: string; excecoes: string[];
}
export interface Marco { data: string; tipo: "conta" | "entrada" | "imposto" | "feriado"; titulo: string; valor: number | null; detalhe: string; link: string; chave: string }
export interface Reserva { id: number; nome: string; inicio: string; fim: string; tipo: "novo" | "recorrente"; pedido: string; reserva_ate: string }
export interface SemanaAgenda {
  sessoes: Appointment[]; bloqueios: Block[]; eventos: Evento[]; marcos: Marco[]; reservas: Reserva[];
  resumo: { pedidos: number; sugestoes: number; top: { chave: string; titulo: string }[] };
}
/** A free start with its points and the reasons, in words (agenda.melhores_horarios). */
export interface Horario { inicio: string; pontos: number; motivos: string[]; avisos: string[]; texto: string; fixo: string | null }
export interface HorarioFixo { dia: number; hora: string; frequencia: string; fonte: string; n: number; recorrente: boolean; texto: string;
  proxima: string | null; ultima: string | null; proxima_livre?: string | null }
export interface Melhores { melhores: Horario[]; fixo: HorarioFixo | null; frequencia: string }
export interface PassoMudanca {
  modo: "serie" | "sessao"; patient_id: number; nome: string; telefone: string; appointment_id?: number;
  de_inicio: string; para_inicio: string; a_partir?: string; de_txt: string; para_txt: string; confirmar: boolean; texto_whatsapp: string; proposta_em: string | null;
}
export interface Remanejamento { movimentos: number; confirmar: number; titulo: string; passos: PassoMudanca[]; destino: { inicio: string; texto: string; quando: string } }
export type AcaoSugestao =
  | { tipo: "renovar"; rotulo: string; patient_id: number; n: number }
  | { tipo: "abrir"; rotulo: string; link: string }
  | { tipo: "whatsapp"; rotulo: string; telefone: string; texto: string; waitlist_id?: number }
  | { tipo: "perfil"; rotulo: string; campos: Record<string, unknown> }
  | { tipo: "marcar"; rotulo: string; patient_id: number; inicio: string }
  | { tipo: "espera"; rotulo: string; waitlist_id: number; inicio: string; repetir: number }
  | { tipo: "remarcar"; rotulo: string; appointment_id: number; inicio: string };
export type TipoSugestao = "conflito" | "serie" | "semproxima" | "espera" | "remanejar" | "buraco" | "cheio" | "quinzenal" | "faltas" | "ocupacao";
export interface Sugestao {
  chave: string; tipo: TipoSugestao; titulo: string; texto: string; prioridade: number; impacto: "alto" | "medio" | "baixo"; acoes: AcaoSugestao[];
  paciente?: { id: number; nome: string; telefone: string } | null; espera?: { id: number; nome: string; telefone: string };
  opcoes?: Horario[]; passos?: PassoMudanca[]; outras?: Remanejamento[];
  destino?: { inicio: string; texto: string; quando: string; waitlist_id?: number; nome?: string; repetir?: number };
  datas?: string[]; fora?: { inicio: string; motivo: string }[]; sessao?: { id: number; inicio: string };
}
export interface OcupacaoDia { data: string; dia: number; sessoes: number; horas: number; capacidade: number }
export interface Ocupacao { de: string; ate: string; capacidade: number; ocupadas: number; pct: number; por_dia: OcupacaoDia[]; max_dia: number }
export interface PrefsAgenda { max_dia: number; pausa_horas: number; feriados: boolean; ocorrencias: number }
export interface SugestoesAgenda { sugestoes: Sugestao[]; ocupacao: Ocupacao; proxima_semana: Ocupacao; fixos_livres: string[]; preferencias: PrefsAgenda; dispensadas: number; agora: string }
/** A request that came through the site and waits for the psychologist. */
export interface Pedido {
  id: number; nome: string; telefone: string; tipo: "novo" | "recorrente"; frequencia: string; pedido: string;
  patient_id: number | null; paciente_nome: string | null; horario: string | null; criado_em: string; contatado_em: string | null;
  mensagem: string; preferencia: string; link: string; reserva_ate: string | null; reservado: boolean; passou: boolean;
  livre: boolean | null; motivo: string | null; serie_livre: boolean | null; alternativas?: Horario[]; texto_oferta?: string | null; texto_recusa?: string;
  /** "Já sou paciente": every record whose WhatsApp matches the number typed (a family may share one); linked only when one does. */
  candidatos?: { id: number; nome: string }[];
}
/** Booking someone from the waiting list (or confirming a request): `novo` false when they were already a patient. */
export interface MarcadoDaEspera { patient_id: number; ids?: number[]; novo?: boolean; feriados?: { inicio: string; feriado: string }[] }
export interface Conferencia {
  datas: { inicio: string; tipo: "sessao" | "bloqueio" | "evento" | "pedido" | null; motivo: string | null; firme: boolean; feriado: string | null; fora_do_expediente: boolean }[];
  feriados_fora: boolean;
}
export interface Encaixe { nome: string; disponibilidade: Record<string, number[]>; disponibilidade_txt: string; frequencia: string; melhores: Horario[]; remanejamentos: Remanejamento[]; chave: string }
/** The site's free times (GET /api/c/{slug}/livres): the best ones highlighted. */
export interface LivresPublicos extends Livres { sugeridos: string[]; frequencia: string; agora: string }
export interface Waiting { tipo?: "" | "novo" | "recorrente"; frequencia?: string; patient_id?: number | null }

// ---- pacientes: tarefas e questionários
// these merge into the interfaces above (TypeScript joins declarations of the same name): who marked a task done,
// and what is waiting in each patient's app, for the list's discreet signal
export interface Task { feita_por?: "" | "pac" | "psi" }
export interface PatientRow { tarefas_pendentes?: number; tarefas_atrasadas?: number; valor_cobranca?: number; convenio_nome?: string }

// ---- site: perguntas e fotos
/** The photo manager (app/meusite.py /api/fotos, components/Fotos.tsx). */
export type PapelFoto = "capa" | "espaco" | "equipe" | "artigo" | "logo";
export type Proporcao = "redondo" | "retrato" | "capa" | "banner" | "espaco" | "livre" | "logo";
/** How a photo was cut from its original: the frame, the zoom (1 = covering the frame), where the photo's centre sat
 *  (fractions of the frame), its turn, the size made and the background behind a photo smaller than the frame. */
export interface RecorteSalvo { proporcao: Proporcao; zoom: number; x: number; y: number; giro: number; w: number; h: number; fundo: string }
export interface Foto {
  id: string; papel: PapelFoto; bytes: number; w: number; h: number; url: string; criado_em: string;
  original: string; original_url: string; recorte: RecorteSalvo | null; usos: string[];
}
export interface FotoDoPerfil { original: string; original_url: string; recorte: RecorteSalvo | null }
export interface FotosLista { fotos: Foto[]; perfil: Partial<Record<"foto" | "foto_psi", FotoDoPerfil>> }

// ---- migração (app/migracao.py)
export type EntidadeMig = "pacientes" | "sessoes" | "cobrancas" | "custos" | "entradas" | "caixa" | "convenios" | "evolucoes" | "lista_espera" | "eventos" | "ignorar";
export interface MigColunaMapa { coluna: string; campo: string; formato: string }
/** Where each column of one table goes; `valores` maps the original values of a closed list (status, yes/no...). */
export interface MigMapa {
  entidade: EntidadeMig; confianca: number; origem: "sinonimos" | "ia" | "manual" | "fixo" | "texto"; colunas: MigColunaMapa[];
  valores: Record<string, Record<string, string>>; liga_paciente_por: string; observacoes: string; duvidas: string[]; sem_paciente: "criar" | "evento" | "ignorar";
}
export interface MigEstatColuna { coluna: string; tipo: string; vazios: number; distintos: number; valores?: string[] }
export interface MigTabela {
  id: string; arquivo_id: number; arquivo: string; nome: string; tipo: string; unidade: string; linhas: number; colunas: string[];
  estat: MigEstatColuna[]; exemplos: string[][]; mapa: MigMapa | null;
}
export interface MigArquivo {
  id: number; nome: string; tipo: string; tipo_nome: string; bytes: number; tabelas: { nome: string; linhas: number; colunas: number }[]; avisos: string[];
  repetido: { migracao_id: number; quando: string } | null; paginas: number | null; erro_ia: string | null; foto_ia: string | null; extrair: boolean;
  extraido: boolean; foto: "" | "espaco" | "logo"; guardado: boolean; imagem: string | null;
}
export interface MigPergunta {
  id: string; tabela: string; coluna: string; tipo: "formato" | "valor" | "campo" | "entidade"; valor: string; pergunta: string;
  opcoes: { rotulo: string; escolha: string }[]; recomendada: number; por: "codigo" | "ia"; resposta: number | null;
}
export interface MigProblema { arquivo: string; tabela: string; onde: string; texto: string; nivel: "erro" | "aviso" }
export interface MigCartao {
  chave: string; titulo: string; novos: number; completados: number; iguais: number; problemas: number; avisos: number;
  amostra: Record<string, string>[]; lista_problemas: MigProblema[]; tabelas: string[]; extra: Record<string, number | boolean>;
}
export interface MigOpcoes { cobrancas_das_sessoes: boolean; criar_citados: boolean; sobrescrever: boolean; importar_evolucoes: boolean; alta_sem_sessao: boolean; lembretes: boolean; cobrar_antigas: boolean; recibos_emitidos: boolean }
export interface MigIa {
  configurada: boolean; usada: boolean; origem: "" | "gratis" | "compra"; restantes: number; gratis: number; usados: number; pode: boolean;
  mapas: number; pode_mapear: boolean; leituras: number; max_leituras: number; pode_ler: boolean; extrair: number[]; duvidas: string[]; precisa: boolean;
  so_brasil?: boolean;  // the server keeps patients' data in Brazil: the AI maps masked columns but reads no photo, PDF or loose text
}
export interface MigCatalogo {
  entidades: { chave: EntidadeMig; nome: string }[]; campos: Record<string, { chave: string; rotulo: string; tipo: string }[]>;
  formatos: Record<string, { chave: string; rotulo: string }[]>; valores: Record<string, { chave: string; rotulo: string }[]>;
  categorias: { chave: string; nome: string; grupo: string }[];
}
export interface MigDesfeito { apagados: number; devolvidos: number; mantidos: number; exemplos: string[] }
export interface Migracao {
  id: number; status: "nova" | "conferir" | "importada" | "desfeita" | "expirada"; criado_em: string; lido_em: string | null; importado_em: string | null;
  desfeito_em: string | null; usar_ia: boolean; ia: MigIa; arquivos: MigArquivo[]; tabelas: MigTabela[]; perguntas: MigPergunta[]; opcoes: MigOpcoes;
  previa: { cartoes: MigCartao[]; total: { novos: number; completados: number; iguais: number; erros: number; avisos: number }; alertas: string[] } | null;
  conferencia: { resumo: string; alertas: string[]; por: string; em: string } | null;
  resultado: { contagem: Record<string, number>; problemas: number; desfeito?: MigDesfeito } | null;
  pode_desfazer: boolean; desfazer_ate: string | null; limites: { arquivos: number; bytes: number; total: number; dias: number }; catalogo: MigCatalogo;
}
export interface MigracaoResumo {
  id: number; status: "importada" | "desfeita"; criado_em: string; importado_em: string | null; desfeito_em: string | null; ia_usada: boolean;
  ia_origem: "" | "gratis" | "compra"; contagem: Record<string, number>; desfeito: MigDesfeito | null; arquivos: { nome: string; tipo: string }[];
  pode_desfazer: boolean; desfazer_ate: string | null;
}
export interface MigracoesLista {
  migracoes: MigracaoResumo[]; aberta: number | null; ia: { configurada: boolean; so_brasil?: boolean; restantes: number; gratis: number; usados: number };
  limites: { arquivos: number; bytes: number; total: number; dias: number };
}

// ---- IA: pedidos comprados (app/creditos.py)
/** What one AI feature gives for free and what was bought (GET /api/ia/cotas). `usados`: in this period (the month, or
 *  ever); `creditos`: bought and given ones left, spent after the free ones; `para`: "para o site". */
export interface CotaRecurso {
  recurso: string; nome: string; periodo: "mes" | "sempre"; gratis: number; usados: number; restantes_gratis: number;
  creditos: number; restantes: number; preco: number; pacotes: { qtd: number; preco: number }[];
  compra_pendente: { id: number; qtd: number; valor: number; informado_em: string } | null;
  para: string; comprados: number; dados: number; gastos: number;
}
export interface CotasIA { ia: boolean; compra?: boolean; recursos: Record<string, CotaRecurso>; pix: { chave: string; nome: string; cidade: string } | null;
  suporte: string; slug: string }
export interface CompraIA { id: number; recurso: string; nome: string; qtd: number; valor: number; status: "informado" | "confirmado" | "recusado";
  informado_em: string; resolvido_em: string | null; observacao: string }
/** The admin area: one consultório's features (GET /api/admin/consultorios/{slug}/ia). */
export interface AdminIaRecurso extends Omit<CotaRecurso, "preco" | "pacotes" | "compra_pendente"> {
  pendente: CotaRecurso["compra_pendente"]; custo: number }
export interface AdminCompraIA extends CompraIA { slug: string; custo_usd: number; dolar: number; por: string; email: string; consultorio: string;
  restantes: number | null }
export interface VendaIaRecurso { recurso: string; nome: string; pedidos: number; custo: number; custo_medio: number; amostras: number; padrao: boolean;
  preco: number; compras: number; vendidos: number; receita: number; custo_vendidos: number; margem: number; a_confirmar: number }
export interface VendasIa { dolar: number; margem: number; recursos: VendaIaRecurso[]; totais: { receita: number; custo_vendidos: number; margem: number; vendidos: number } }
// the admin area's own interfaces (above) gain these fields here: TypeScript merges the two declarations
export interface AdminResumo { compras_ia_a_confirmar: number }
export interface AdminIa { vendas: VendasIa }

// ---- pendências (app/pendencias.py)
export type GrupoPendencia = "agenda" | "pacientes" | "financeiro" | "meus";
export type RepeteAfazer = "" | "diaria" | "semanal" | "mensal";
/** What an item's button does: open a screen, call the server (then the list refreshes), or open the psychologist's own
 *  WhatsApp with the text (calling `url`, when there is one, to record it). */
export type AcaoPendencia =
  | { tipo: "link"; rotulo: string; url: string }
  | { tipo: "post"; rotulo: string; url: string; corpo: Record<string, unknown>; metodo: "POST" | "PUT" | "PATCH"; ok: string }
  | { tipo: "whatsapp"; rotulo: string; telefone: string; texto: string; url: string; corpo: Record<string, unknown> }
  // a message to go by the psychologist's own e-mail (a receipt): the e-mail app opens with it, and `url` records it as sent
  | { tipo: "email"; rotulo: string; email: string; assunto: string; texto: string; href?: string; url: string; corpo?: Record<string, unknown> }
  | { tipo: "copiar"; rotulo: string; texto: string };
/** One of the psychologist's own items (GET /api/afazeres). */
export interface Afazer {
  id: number; titulo: string; dia: string | null; hora: string | null; grupo: GrupoPendencia; patient_id: number | null; link: string;
  notas: string; repete: RepeteAfazer; feita_em: string | null; criado_em: string; paciente: string | null;
}
/** A line of the day's list. `auto`: worked out from the data; `sozinha`: done by what happened (can't be unchecked). */
export interface ItemPendencia {
  chave: string; grupo: GrupoPendencia; titulo: string; texto: string; link: string; prioridade: "alta" | "media" | "baixa";
  hora: string | null; patient_id: number | null; acao: AcaoPendencia | null; auto: boolean; feita: boolean; sozinha: boolean;
  acao2?: AcaoPendencia | null;   // a second button: "Já confirmou" beside "Enviar confirmação"
  paciente?: string | null; afazer?: Afazer;
  origem?: string;   // put off on an earlier day: the day it belongs to (sent back with "Adiar")
  sem_pix?: boolean; // a charge with no Pix key and no Asaas: a plain reminder of the payment instead of a Pix
}
export interface GrupoPendencias { chave: GrupoPendencia; nome: string; itens: ItemPendencia[]; total: number; feitas: number; mais: number; link: string }
export interface Pendencias {
  dia: string; hoje: string; total: number; feitas: number; mais: number; grupos: GrupoPendencias[]; adiados: { chave: string; titulo: string }[];
  confirmar: { quando: ConfirmarQuando; escolhido: boolean; opcoes: { chave: ConfirmarQuando; nome: string }[] };
}
/** When the session confirmations are sent by hand (logic.CONFIRMAR). */
export type ConfirmarQuando = "dia" | "vespera" | "manha";

// ---- contrato com o paciente (app/contrato.py)
/** A piece of the filled-in contract: plain text, or a {campo} with its value (`falta`: still blank). */
export interface PecaContrato { t: string; v?: string; falta?: boolean }
export interface FaltaContrato { chave: string; rotulo: string; grupo: "consultorio" | "campo" | "paciente" | "sistema"; dica: string }
export interface CampoContrato { chave: string; rotulo: string; dica: string; falta: boolean }
export interface ModeloContrato {
  texto: string; padrao: string; proprio: boolean; campos: Record<string, string>; pedir: CampoContrato[]; faltam: string[]; auto: boolean;
  versao: number; atualizado_em: string | null; variaveis: { chave: string; rotulo: string; grupo: string }[];
  pacientes: { ativos: number; aceitaram: number; aguardando: number; faltam: number };
  /** what the editor shows instead of {campo} and [[bloco]] (components/EditorContrato) */
  rotulos: Record<string, string>; blocos: Record<string, string>; ia: boolean;
}
/** The contract on paper (app/contrato_folha.py): printed by the browser, or the same sheet in Word. */
export interface FolhaContrato {
  titulo: string; arquivo: string; aceite: string;
  cabecalho: { consultorio: string; linha: string; contato: string };
  blocos: { tipo: "clausula" | "p" | "data"; pecas: { t: string; falta?: boolean }[] }[];
  assinaturas: { nome: string; papel: string }[];
}
/* ---------------------------------------------------------------- the documents of the CFP (app/documentos.py) */
export interface TipoDocumento {
  chave: Exclude<TipoDoc, "prontuario">; nome: string; titulo: string; ia: boolean; visivel: boolean; equipe: boolean; mes: boolean;
  campos: { chave: string; rotulo: string; dica: string }[]; modelo: string; padrao: string; proprio: boolean;
  instrucoes: { resumo: string; itens: string[]; cuidados: string[]; norma: string };
}
export interface CatalogoDocumentos {
  tipos: TipoDocumento[]; gerais: string[]; variaveis: { chave: string; rotulo: string; grupo: string }[];
  rotulos: Record<string, string>; blocos: Record<string, string>; ia: boolean;
  ia_prontuario: boolean; so_brasil: boolean;  // a draft from the record (off where patients' data stays in Brazil); `ia`: importing one's model
}
export interface PreviaDocumento { pecas: PecaContrato[]; faltam: FaltaContrato[]; completar: string[]; menor: boolean }
export interface MaterialDocumento { evolucoes: number; anamnese: boolean; escalas: number; tarefas: number; transcricoes: number; sessoes: number; fora?: number; demanda?: boolean }
export interface RascunhoDocumento { texto: string; avisos: string[]; usado: MaterialDocumento }
export interface ProfissionalEquipe { nome: string; profissao: string; registro: string }
export interface FolhaDocumento extends FolhaContrato { id: number; tipo: TipoDoc; criado_em: string }
export interface ContratoImportado { texto: string; avisos: string[]; arquivo: string }
export interface PreviaContrato { pecas: PecaContrato[]; faltam: FaltaContrato[]; menor: boolean }
export interface EnvioContrato {
  id: number; versao: number; texto: string; enviado_em: string; via: "manual" | "automatico" | "todos" | "app"; aceito_em: string | null;
  aceito_por: string; aceito_ip: string; menor: number; ajustado: number; cancelado_em?: string | null;
}
export interface ContratoPaciente {
  pecas: PecaContrato[]; faltam: FaltaContrato[]; faltam_consultorio: FaltaContrato[]; menor: boolean; ajustado: boolean; texto_proprio: string;
  modelo: string; versao_modelo: number; auto: boolean; historico: EnvioContrato[]; rotulos: Record<string, string>; blocos: Record<string, string>;
  situacao: { estado: "nao_enviado" | "enviado" | "aceito" | "aceito_antes"; pendente: EnvioContrato | null; aceito: EnvioContrato | null; antigo_em: string | null; desatualizado: boolean };
}
export interface ContratoAceito { id: number; versao: number; texto: string; enviado_em: string; aceito_em: string; aceito_por: string; menor: number }
// these merge into Patient and Espaco above: the contract waiting in the app, and the ones already accepted
export interface Patient { contrato_atual: { id: number; versao: number; enviado_em: string; menor: number } | null; contratos_aceitos: ContratoAceito[] }
export interface Espaco { contrato?: boolean }
// notices on this phone (app/push.py): the server's public key, null while NAVID_VAPID_* are missing
export interface PushChave { ligado: boolean; chave: string | null }

// ---- nota fiscal de serviço (app/nfse.py)
export type StatusNota = "fila" | "processando" | "autorizada" | "erro" | "cancelada";
export type AmbienteNfse = "homologacao" | "producao";
export interface NotaFiscal {
  id: number; charge_id: number | null; patient_id: number | null; status: StatusNota; origem: "manual" | "automatica"; ambiente: AmbienteNfse;
  valor: number; competencia: string; tomador_nome: string; numero: string; url: string; pdf: string; xml: string; erro: string;
  criado_em: string; autorizada_em: string | null; cancelada_em: string | null;
}
export interface ConfigNfse {
  cnpj: string; cnpj_formatado?: string; razao_social: string; inscricao_municipal: string; cep: string; logradouro: string; numero: string;
  complemento: string; bairro: string; municipio: string; uf: string; codigo_municipio: string; regime: "simples" | "presumido";
  iss_no_das: boolean; aliquota: string; ambiente: AmbienteNfse; automatica: boolean;
}
export interface EstadoNfse {
  servidor: boolean; ambiente_servidor: AmbienteNfse; aviso_por_gatilho: boolean; perfil_pj: boolean;
  config: ConfigNfse; falta: string[]; ambiente: AmbienteNfse; pronta: boolean;
  empresa: { cadastrada: boolean; cnpj_mudou: boolean; certificado_ate: string | null; dias: number | null; cadastrada_em: string | null };
  regimes: [string, string][]; notas: NotaFiscal[];
}
export interface NotasDasCobrancas { servidor: boolean; pronta: boolean; perfil_pj: boolean; ambiente: AmbienteNfse; notas: Record<string, NotaFiscal> }
export interface NotaPaciente { charge_id: number; numero: string; pdf: string; url: string; competencia: string; valor: number; teste: boolean }

/* ---------------------------------------------------------------- Pix automático pelo Asaas (app/asaas.py) */
export interface AsaasEstado {
  conectado: boolean; reconectar: boolean; ambiente: "" | "sandbox" | "producao"; conectado_em: string | null;
  situacao: string; aviso_automatico: boolean; aviso: string; confirmados_mes: number; taxa: string; taxa_em: string;
}
export type EstadoPix = "aguardando" | "pago" | "sem_cpf" | "erro" | "expirado" | "novo" | "cancelada";
export interface PixCobranca {
  modo: "asaas" | "estatico"; estado?: EstadoPix; ambiente?: "" | "sandbox" | "producao"; valor?: number; charge_id?: number;
  imagem?: string; copia_cola?: string; expira_em?: string | null; pagador?: string; campo?: "cpf" | "responsavel_cpf";
  mensagem?: string; pago_em?: string; automatico?: boolean;
}
// these merge into Charge and Patient above: a charge the Pix automático confirmed, and the portal's switch
export interface Charge { pago_via?: string; asaas_status?: string; mantida?: number; credito?: number; pela_sessao?: number }
export interface Patient { pix_automatico?: boolean }

/* ---------------------------------------------------------------- a equipe do consultório (app/equipe.py) */
export type Permissao = "agenda_ver" | "agenda_editar" | "agenda_confirmar" | "pacientes_ver" | "pacientes_editar" | "espera" | "financeiro_ver"
  | "financeiro_cobrar" | "financeiro_caixa" | "documentos_adm" | "mensagens" | "site" | "configuracoes"
  // medicina do trabalho (app/equipe.py)
  | "empresas_ver" | "empresas_editar" | "portal_empresas" | "atend_ver" | "atend_editar" | "aso_emitir" | "triagem" | "exames_lancar" | "audiometria"
  | "psicossocial" | "exame_clinico" | "pcmso" | "pgr" | "documentos_sst" | "esocial";
export type Clinico = "" | "todos" | "alguns";
/** What a member of the team may do, as their session says (the server checks every request anyway). */
export interface AcessoEquipe { funcao: string; funcao_nome: string; permissoes: Permissao[]; clinico: Clinico; pacientes: number[]; termo_pendente: boolean }
// merges into Patient: whether the clinical part came (false: a member of the team without clinical access to this patient)
export interface Patient { acesso_clinico?: boolean }
export interface Colaborador {
  id: number; nome: string; email: string; funcao: string; funcao_outra: string; funcao_nome: string; telefone: string; permissoes: Permissao[];
  clinico: Clinico; pacientes: number[]; clinico_em: string | null; status: "ativo" | "convite" | "desativado"; ultimo_acesso: string | null;
  convidado_em: string; convite_expira: string | null; desativado_em: string | null; termo_em: string | null; sessoes: number;
  /** the professional registry (CRM, CRFa, CRP, CREA) that goes on the ASO, the reports and the eSocial */
  registro?: string; registro_uf?: string;
}
export interface CatalogoEquipe {
  funcoes: { chave: string; nome: string; padrao: Permissao[] }[];
  areas: { chave: string; nome: string; itens: { chave: Permissao; rotulo: string; dica: string }[] }[];
  depende: Partial<Record<Permissao, Permissao>>;
  clinico: { texto: string; aviso: string };
  termo: { versao: number; texto: string[] };
}
export interface EquipeLista extends CatalogoEquipe { membros: Colaborador[]; pacientes: { id: number; nome: string; status: string }[] }
export interface ConviteEquipe { id: number; token: string; slug: string; caminho: string; expira_em: string; mensagem: string }
export interface HistoricoItem { id: number; quando: string; user_id: number | null; nome: string; papel: "psi" | "equipe"; acao: string; texto: string; patient_id: number | null; ip: string }
export interface Historico { itens: HistoricoItem[]; mais: boolean; pessoas: { user_id: number; nome: string; papel: string; ultimo: string }[] }

/** The AI secretary (app/secretaria.py, components/Secretaria.tsx). A change she prepared waits for "Aprovar". */
export interface PropostaSecretaria {
  id: number; tipo: "adicionar" | "alterar" | "remover"; resumo: string; detalhe: string;
  estado: "pendente" | "feita" | "recusada" | "erro" | "vencida"; resultado: string;
  /** a document's text as it will be issued, shown on the card before the yes */
  previa?: string;
  extra: { whatsapp?: ZapSecretaria; link?: LinkSecretaria; copiar?: { rotulo: string; texto: string }; arquivo?: ArquivoSecretaria; ref?: number };
}
/** A document issued, as the chat offers it: its PDF to download, its screen and its first lines. */
export interface ArquivoSecretaria { tipo: "documento"; id: number; titulo: string; data: string; pdf: string; ver: string; previa: string }
export interface LinkSecretaria { caminho: string; rotulo: string }
export interface ZapSecretaria { telefone: string; texto: string; nome: string; outbox_id: number | null }
/** A file sent in the conversation (a scanned document, a receipt, a photo, a spreadsheet). */
export interface AnexoSecretaria { id: number; nome: string; tipo: "imagem" | "pdf" | "planilha" | "documento" | "texto"; bytes: number; paginas: number | null; miniatura: boolean }
export interface MensagemSecretaria {
  id: number; papel: "user" | "assistant"; texto: string; criado_em: string;
  propostas: PropostaSecretaria[]; links: LinkSecretaria[]; whatsapp: ZapSecretaria[];
  anexos?: AnexoSecretaria[]; arquivos?: ArquivoSecretaria[]; auto?: boolean;
}
/** What she noticed by herself; `pedido` is what choosing it asks her. */
export interface AtencaoSecretaria { chave: string; texto: string; pedido: string; botao: string }
export interface AndamentoSecretaria { ativo: boolean; texto?: string; espera?: string; passos?: string[]; segundos?: number }
export interface EstadoSecretaria {
  nome: string; ligada: boolean; motivo: string; mensagens: MensagemSecretaria[]; sugestoes: string[]; voz_servidor: boolean;
  atencao: AtencaoSecretaria[]; limites: { arquivos: number; bytes: number; total: number };
}
export interface RespostaSecretaria { mensagem: MensagemSecretaria; mensagens?: MensagemSecretaria[]; atualizadas?: PropostaSecretaria[] }

/** What "Excluir paciente" will do (GET /patients/{id}/exclusao): erase a record with nothing in it, or archive one with a history. */
export interface Exclusao {
  modo: "apagar" | "arquivar" | "arquivado"; motivos: string[]; guardar_ate: string | null; ultimo_registro?: string | null;
  futuras?: number; cobrancas_abertas?: number; acesso?: boolean;
}
export interface Arquivado { id: number; nome: string; status_antes: string; alta_em: string | null; arquivado_em: string; guardar_ate: string | null }
