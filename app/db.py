"""SQLite storage. One file per consultório (the first versions' dados/diva.db, DIVA_DB to change it), each with one
connection guarded by its own lock: a consultório is one person, so its writes never compete for long, and one
consultório never waits for another."""

import contextvars
import json
import os
import re
import sqlite3
import threading
import zlib
from collections import OrderedDict
from contextlib import contextmanager
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parent.parent
_lock = threading.RLock()  # the index shared by every consultório (central.py); each consultório's file has its own (trava)
# one SQLite file per consultório; the request (or the automation loop) says which one it is working on
_atual: contextvars.ContextVar[Path | None] = contextvars.ContextVar("navid_consultorio", default=None)
_conns: "OrderedDict[str, sqlite3.Connection]" = OrderedDict()
_travas: dict[str, threading.RLock] = {}
_guarda = threading.Lock()   # held only to read or change _conns and _travas
_abrindo = threading.Lock()  # one file opened (and migrated, when it is older) at a time
_minhas = threading.local()  # the files whose lock this thread holds: never closed under it
# least recently used files are closed beyond this, so memory doesn't grow with the number of consultórios (each keeps up
# to 2 MB of page cache, abrir); reopening one costs little, since a file already migrated is not migrated again
MAX_ABERTAS = int(os.environ.get("NAVID_MAX_ABERTAS") or 64)

SCHEMA = """
CREATE TABLE IF NOT EXISTS profile (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  nome TEXT NOT NULL DEFAULT '',
  crp TEXT NOT NULL DEFAULT '',
  abordagem TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  telefone TEXT NOT NULL DEFAULT '',
  valor_sessao REAL NOT NULL DEFAULT 160,
  duracao INTEGER NOT NULL DEFAULT 50,
  chave_pix TEXT NOT NULL DEFAULT '',
  cidade TEXT NOT NULL DEFAULT '',
  antecedencia_cancelamento INTEGER NOT NULL DEFAULT 24,
  horarios TEXT NOT NULL DEFAULT '{}',
  abordagens TEXT NOT NULL DEFAULT '[]',
  nome_consultorio TEXT NOT NULL DEFAULT '',
  cor TEXT NOT NULL DEFAULT '',
  cor_escura TEXT NOT NULL DEFAULT '',
  foto TEXT NOT NULL DEFAULT '',
  foto_tipo TEXT NOT NULL DEFAULT 'foto',
  foto_psi TEXT NOT NULL DEFAULT '',
  estilo TEXT NOT NULL DEFAULT '{}',
  metas TEXT NOT NULL DEFAULT '{}',
  apresentacao TEXT NOT NULL DEFAULT '',
  boas_vindas TEXT NOT NULL DEFAULT '',
  mensagens TEXT NOT NULL DEFAULT '{}',
  instagram TEXT NOT NULL DEFAULT '',
  aceitando INTEGER NOT NULL DEFAULT 1,
  mostrar_whatsapp INTEGER NOT NULL DEFAULT 0,
  titulo_prof TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS patients (
  id INTEGER PRIMARY KEY,
  nome TEXT NOT NULL,
  nascimento TEXT,
  telefone TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  contato_emergencia TEXT NOT NULL DEFAULT '',
  demanda TEXT NOT NULL DEFAULT '',
  frequencia TEXT NOT NULL DEFAULT 'semanal',
  valor REAL NOT NULL DEFAULT 160,
  escala TEXT NOT NULL DEFAULT 'PHQ-9',
  status TEXT NOT NULL DEFAULT 'ativo',
  desde TEXT NOT NULL,
  anamnese TEXT NOT NULL DEFAULT '',
  contrato_aceito_em TEXT,
  abordagem TEXT NOT NULL DEFAULT '',
  formulacao TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS appointments (
  id INTEGER PRIMARY KEY,
  patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  inicio TEXT NOT NULL,
  duracao INTEGER NOT NULL DEFAULT 50,
  status TEXT NOT NULL DEFAULT 'agendada',
  primeira INTEGER NOT NULL DEFAULT 0,
  confirmada_em TEXT,
  sala_espera_em TEXT,
  iniciada_em TEXT,
  encerrada_em TEXT,
  rascunho TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS appointments_inicio ON appointments(inicio);
CREATE TABLE IF NOT EXISTS blocks (
  id INTEGER PRIMARY KEY,
  inicio TEXT NOT NULL,
  fim TEXT NOT NULL,
  motivo TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS notes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  appointment_id INTEGER REFERENCES appointments(id) ON DELETE SET NULL,
  data TEXT NOT NULL,
  texto TEXT NOT NULL,
  criada_em TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS nota_versoes (
  id INTEGER PRIMARY KEY,
  note_id INTEGER NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  texto TEXT NOT NULL,
  salva_em TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS tasks (
  id INTEGER PRIMARY KEY,
  patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  titulo TEXT NOT NULL,
  descricao TEXT NOT NULL DEFAULT '',
  enviada_em TEXT NOT NULL,
  prazo TEXT,
  feita_em TEXT,
  resposta TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS charges (
  id INTEGER PRIMARY KEY,
  patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  appointment_id INTEGER REFERENCES appointments(id) ON DELETE SET NULL,
  descricao TEXT NOT NULL,
  valor REAL NOT NULL,
  vencimento TEXT NOT NULL,
  pago_em TEXT,
  cancelada_em TEXT,
  cobrado_em TEXT,
  recibo_em TEXT
);
CREATE TABLE IF NOT EXISTS scales (
  id INTEGER PRIMARY KEY,
  patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  tipo TEXT NOT NULL,
  pontos INTEGER NOT NULL,
  respostas TEXT NOT NULL DEFAULT '[]',
  data TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS moods (
  id INTEGER PRIMARY KEY,
  patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  valor INTEGER NOT NULL,
  texto TEXT NOT NULL DEFAULT '',
  criado_em TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS alerts (
  id INTEGER PRIMARY KEY,
  tipo TEXT NOT NULL,
  titulo TEXT NOT NULL,
  texto TEXT NOT NULL,
  patient_id INTEGER REFERENCES patients(id) ON DELETE CASCADE,
  link TEXT NOT NULL DEFAULT '',
  criado_em TEXT NOT NULL,
  resolvido_em TEXT,
  email_em TEXT
);
CREATE TABLE IF NOT EXISTS automations (
  chave TEXT PRIMARY KEY,
  ligada INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS automation_runs (
  chave TEXT PRIMARY KEY,
  quando TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS outbox (
  id INTEGER PRIMARY KEY,
  patient_id INTEGER REFERENCES patients(id) ON DELETE CASCADE,
  canal TEXT NOT NULL,
  assunto TEXT NOT NULL,
  texto TEXT NOT NULL,
  origem TEXT NOT NULL,
  quando TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS activity (
  id INTEGER PRIMARY KEY,
  quando TEXT NOT NULL,
  tipo TEXT NOT NULL,
  autor TEXT NOT NULL,
  texto TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS waitlist (
  id INTEGER PRIMARY KEY,
  nome TEXT NOT NULL,
  telefone TEXT NOT NULL DEFAULT '',
  preferencia TEXT NOT NULL DEFAULT '',
  criado_em TEXT NOT NULL,
  origem TEXT NOT NULL DEFAULT '',
  mensagem TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  nome TEXT NOT NULL,
  senha TEXT NOT NULL,
  papel TEXT NOT NULL CHECK (papel IN ('psi', 'pac', 'equipe', 'empresa')),
  patient_id INTEGER UNIQUE REFERENCES patients(id) ON DELETE CASCADE,
  criado_em TEXT NOT NULL,
  ultimo_acesso TEXT
);
CREATE TABLE IF NOT EXISTS auth_sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  criado_em TEXT NOT NULL,
  expira_em TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS invites (
  token TEXT PRIMARY KEY,
  patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  criado_em TEXT NOT NULL,
  expira_em TEXT NOT NULL,
  usado_em TEXT
);
CREATE TABLE IF NOT EXISTS registros (
  id INTEGER PRIMARY KEY,
  patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  tipo TEXT NOT NULL,
  campos TEXT NOT NULL,
  criado_em TEXT NOT NULL,
  lido_em TEXT
);
CREATE INDEX IF NOT EXISTS registros_patient ON registros(patient_id, criado_em);
-- the patient's side of each session: how they arrive, and how it went for them
CREATE TABLE IF NOT EXISTS checkins (
  appointment_id INTEGER PRIMARY KEY REFERENCES appointments(id) ON DELETE CASCADE,
  patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  chegada INTEGER,
  trazer TEXT NOT NULL DEFAULT '',
  criado_em TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS retornos (
  appointment_id INTEGER PRIMARY KEY REFERENCES appointments(id) ON DELETE CASCADE,
  patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  ouvido INTEGER NOT NULL,
  importante INTEGER NOT NULL,
  comentario TEXT NOT NULL DEFAULT '',
  criado_em TEXT NOT NULL
);
-- questions of this patient only, answered on the phone, 0 to 10, once a day
CREATE TABLE IF NOT EXISTS medidas (
  id INTEGER PRIMARY KEY,
  patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  pergunta TEXT NOT NULL,
  rotulo_min TEXT NOT NULL DEFAULT '',
  rotulo_max TEXT NOT NULL DEFAULT '',
  ativa INTEGER NOT NULL DEFAULT 1,
  criada_em TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS medida_respostas (
  medida_id INTEGER NOT NULL REFERENCES medidas(id) ON DELETE CASCADE,
  data TEXT NOT NULL,
  valor INTEGER NOT NULL,
  criado_em TEXT NOT NULL,
  PRIMARY KEY (medida_id, data)
);
CREATE TABLE IF NOT EXISTS planos (
  patient_id INTEGER PRIMARY KEY REFERENCES patients(id) ON DELETE CASCADE,
  campos TEXT NOT NULL,
  atualizado_em TEXT NOT NULL,
  atualizado_por TEXT NOT NULL DEFAULT 'psi'
);
CREATE TABLE IF NOT EXISTS documentos (
  id INTEGER PRIMARY KEY,
  patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  tipo TEXT NOT NULL,
  titulo TEXT NOT NULL,
  texto TEXT NOT NULL,
  visivel INTEGER NOT NULL DEFAULT 1,
  criado_em TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS medidas_patient ON medidas(patient_id);
CREATE INDEX IF NOT EXISTS documentos_patient ON documentos(patient_id);
CREATE INDEX IF NOT EXISTS retornos_patient ON retornos(patient_id);
-- questionnaires the psychologist builds; the ready ones live in questionarios.py
CREATE TABLE IF NOT EXISTS questionarios (
  id INTEGER PRIMARY KEY,
  titulo TEXT NOT NULL,
  sobre TEXT NOT NULL DEFAULT '',
  pergunta TEXT NOT NULL DEFAULT '',
  escala TEXT NOT NULL DEFAULT '0a3',
  itens TEXT NOT NULL,
  criado_em TEXT NOT NULL,
  arquivado INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS meta (
  chave TEXT PRIMARY KEY,
  valor TEXT NOT NULL
);
-- what running the practice costs: rules that repeat (rent, the CRP fee, a share of what comes in) ...
CREATE TABLE IF NOT EXISTS custos (
  id INTEGER PRIMARY KEY,
  descricao TEXT NOT NULL,
  categoria TEXT NOT NULL,
  tipo TEXT NOT NULL,
  valor REAL NOT NULL,
  dia INTEGER NOT NULL DEFAULT 10,
  inicio TEXT NOT NULL,
  fim TEXT,
  dedutivel INTEGER NOT NULL DEFAULT 0,
  criado_em TEXT NOT NULL
);
-- ... and each month's bill, from a rule or a one-off
CREATE TABLE IF NOT EXISTS despesas (
  id INTEGER PRIMARY KEY,
  descricao TEXT NOT NULL,
  categoria TEXT NOT NULL,
  valor REAL NOT NULL,
  data TEXT NOT NULL,
  custo_id INTEGER REFERENCES custos(id) ON DELETE SET NULL,
  mes TEXT,                                     -- which bill of the rule: its month (YYYY-MM), or its day for a rule by day
  paga_em TEXT,
  dedutivel INTEGER NOT NULL DEFAULT 0,
  pulada INTEGER NOT NULL DEFAULT 0,
  criado_em TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS despesas_custo_mes ON despesas(custo_id, mes);
-- the consultório's own keys, each encrypted by the master key that lives outside this file
CREATE TABLE IF NOT EXISTS chaves (
  nome TEXT PRIMARY KEY,
  valor TEXT NOT NULL,
  criado_em TEXT NOT NULL
);
-- what the patient authorized (and when they took it back): the latest one not revoked is in force
CREATE TABLE IF NOT EXISTS consentimentos (
  id INTEGER PRIMARY KEY,
  patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  tipo TEXT NOT NULL,
  versao TEXT NOT NULL,
  via TEXT NOT NULL,
  registrado_por TEXT NOT NULL,
  aceito_em TEXT NOT NULL,
  revogado_em TEXT
);
CREATE INDEX IF NOT EXISTS consentimentos_patient ON consentimentos(patient_id, tipo);
-- a session's transcript: text only, each stretch encrypted; it goes away on apagar_em
CREATE TABLE IF NOT EXISTS transcricoes (
  id INTEGER PRIMARY KEY,
  appointment_id INTEGER NOT NULL UNIQUE REFERENCES appointments(id) ON DELETE CASCADE,
  patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  motor TEXT NOT NULL,
  ativa INTEGER NOT NULL DEFAULT 1,
  iniciada_em TEXT NOT NULL,
  encerrada_em TEXT,
  apagar_em TEXT,
  criado_em TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS transcricoes_patient ON transcricoes(patient_id);
CREATE TABLE IF NOT EXISTS transcricao_trechos (
  id INTEGER PRIMARY KEY,
  transcricao_id INTEGER NOT NULL REFERENCES transcricoes(id) ON DELETE CASCADE,
  quem TEXT NOT NULL,
  t_ms INTEGER NOT NULL,
  texto BLOB NOT NULL,
  criado_em TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS trechos_transcricao ON transcricao_trechos(transcricao_id, t_ms);
CREATE INDEX IF NOT EXISTS despesas_data ON despesas(data);
-- each patient's records are read by patient: these keep the screens fast as the years pile up
CREATE INDEX IF NOT EXISTS appointments_patient ON appointments(patient_id, inicio);
CREATE INDEX IF NOT EXISTS notes_patient ON notes(patient_id, data);
CREATE INDEX IF NOT EXISTS notes_appointment ON notes(appointment_id);
CREATE INDEX IF NOT EXISTS tasks_patient ON tasks(patient_id);
CREATE INDEX IF NOT EXISTS charges_patient ON charges(patient_id);
CREATE INDEX IF NOT EXISTS charges_appointment ON charges(appointment_id);
CREATE INDEX IF NOT EXISTS charges_vencimento ON charges(vencimento);
CREATE INDEX IF NOT EXISTS charges_pago ON charges(pago_em);
CREATE INDEX IF NOT EXISTS scales_patient ON scales(patient_id, tipo, data);
CREATE INDEX IF NOT EXISTS moods_patient ON moods(patient_id, criado_em);
CREATE INDEX IF NOT EXISTS alerts_patient ON alerts(patient_id);
CREATE INDEX IF NOT EXISTS outbox_quando ON outbox(quando);
CREATE INDEX IF NOT EXISTS outbox_patient ON outbox(patient_id);
CREATE INDEX IF NOT EXISTS activity_quando ON activity(quando);
CREATE INDEX IF NOT EXISTS auth_sessions_user ON auth_sessions(user_id);
CREATE INDEX IF NOT EXISTS invites_patient ON invites(patient_id);
-- personalização com IA (app/personalizar.py)
-- pictures the psychologist sent: 'material' only ever goes to the AI; the others can be shown on the public page
CREATE TABLE IF NOT EXISTS imagens (
  id TEXT PRIMARY KEY,
  papel TEXT NOT NULL,
  mime TEXT NOT NULL,
  dados BLOB NOT NULL,
  bytes INTEGER NOT NULL,
  criado_em TEXT NOT NULL,
  tirada_em TEXT
);
-- smaller copies the browser makes when it crops a picture, for small places (the menu's avatar, a srcset): id is the
-- imagens.id, or 'foto:<version>' / 'foto_psi:<version>' for the profile's own pictures (auth.versao_foto)
CREATE TABLE IF NOT EXISTS imagens_menores (
  id TEXT NOT NULL,
  largura INTEGER NOT NULL,
  mime TEXT NOT NULL,
  dados BLOB NOT NULL,
  PRIMARY KEY (id, largura)
);
-- who works in the consultório, shown on its page ("Quem atende")
CREATE TABLE IF NOT EXISTS equipe (
  id INTEGER PRIMARY KEY,
  nome TEXT NOT NULL,
  titulo TEXT NOT NULL DEFAULT '',
  crp TEXT NOT NULL DEFAULT '',
  sobre TEXT NOT NULL DEFAULT '',
  foto TEXT,
  ordem INTEGER NOT NULL DEFAULT 0,
  autorizou_imagem_em TEXT,
  criado_em TEXT NOT NULL
);
-- what the AI (or a free variation) proposed; nothing here reaches the patients until it is applied
CREATE TABLE IF NOT EXISTS propostas (
  id INTEGER PRIMARY KEY,
  token TEXT NOT NULL UNIQUE,
  criado_em TEXT NOT NULL,
  pedido TEXT NOT NULL DEFAULT '{}',
  dados TEXT NOT NULL,
  origem TEXT NOT NULL DEFAULT 'ia',
  pai INTEGER,
  aplicada_em TEXT
);
-- the look as it was before each change, to go back to
CREATE TABLE IF NOT EXISTS marca_versoes (
  id INTEGER PRIMARY KEY,
  criado_em TEXT NOT NULL,
  origem TEXT NOT NULL,
  resumo TEXT NOT NULL DEFAULT '',
  dados TEXT NOT NULL
);

-- the site's articles (app/artigos.py): a draft until the psychologist publishes it
CREATE TABLE IF NOT EXISTS artigos (
  id INTEGER PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  titulo TEXT NOT NULL,
  resumo TEXT NOT NULL DEFAULT '',
  corpo TEXT NOT NULL DEFAULT '',
  temas TEXT NOT NULL DEFAULT '[]',
  capa TEXT,
  capa_tipo TEXT NOT NULL DEFAULT 'arte',
  capa_de TEXT NOT NULL DEFAULT '',
  post TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'rascunho',
  ia_em TEXT,
  criado_em TEXT NOT NULL,
  atualizado_em TEXT NOT NULL,
  publicado_em TEXT
);

-- money that is not a session: income from plans and elsewhere, and outgoings that are not a cost (app/financeiro.py)
CREATE TABLE IF NOT EXISTS lancamentos (
  id INTEGER PRIMARY KEY,
  tipo TEXT NOT NULL CHECK (tipo IN ('entrada', 'saida')),
  origem TEXT NOT NULL DEFAULT 'externo',       -- entrada: externo | convenio | paciente; saida: imposto | retirada | outro
  categoria TEXT NOT NULL DEFAULT '',
  descricao TEXT NOT NULL,
  valor REAL NOT NULL,
  data TEXT NOT NULL,                           -- YYYY-MM-DD: when it is due or expected
  pago_em TEXT,                                 -- YYYY-MM-DD: when the money moved; NULL while it is only expected
  patient_id INTEGER REFERENCES patients(id) ON DELETE SET NULL,
  convenio_id INTEGER REFERENCES convenios(id) ON DELETE SET NULL,
  pagador TEXT NOT NULL DEFAULT '',             -- who paid, when it is not a patient (a company, a clinic)
  pagador_doc TEXT NOT NULL DEFAULT '',         -- the payer's CPF or CNPJ, digits only
  retido REAL NOT NULL DEFAULT 0,               -- tax the paying company kept (IR, ISS)
  dedutivel INTEGER NOT NULL DEFAULT 0,         -- an outgoing that goes in the livro-caixa
  no_fluxo INTEGER NOT NULL DEFAULT 1,
  serie TEXT NOT NULL DEFAULT '',               -- rows created together by "repetir" share it
  comprovante TEXT,                             -- imagens.id
  observacao TEXT NOT NULL DEFAULT '',
  migracao_id INTEGER,                          -- came in with a data import (app/migracao.py)
  criado_em TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS lancamentos_data ON lancamentos(data);
CREATE INDEX IF NOT EXISTS lancamentos_pago ON lancamentos(pago_em);
-- the health plans the consultório works with
CREATE TABLE IF NOT EXISTS convenios (
  id INTEGER PRIMARY KEY,
  nome TEXT NOT NULL,
  registro_ans TEXT NOT NULL DEFAULT '',
  cnpj TEXT NOT NULL DEFAULT '',
  valor_sessao REAL NOT NULL DEFAULT 0,         -- what the plan pays per session
  prazo_dias INTEGER NOT NULL DEFAULT 30,       -- days from the session (or the billing) to the payment
  retencao REAL NOT NULL DEFAULT 0,             -- % the plan keeps (IR and others)
  ativo INTEGER NOT NULL DEFAULT 1,
  observacao TEXT NOT NULL DEFAULT '',
  criado_em TEXT NOT NULL
);
-- the psychologist's own events on the agenda: personal, the consultório's, reminders (app/agenda.py)
CREATE TABLE IF NOT EXISTS eventos (
  id INTEGER PRIMARY KEY,
  titulo TEXT NOT NULL,
  tipo TEXT NOT NULL DEFAULT 'pessoal',         -- pessoal | consultorio | lembrete
  inicio TEXT NOT NULL,                         -- YYYY-MM-DDTHH:MM, or YYYY-MM-DD when dia_todo
  fim TEXT,
  dia_todo INTEGER NOT NULL DEFAULT 0,
  bloqueia INTEGER NOT NULL DEFAULT 1,          -- holds the time: no session is suggested or offered over it
  repete TEXT NOT NULL DEFAULT '',              -- '' | semanal | quinzenal | mensal
  repete_ate TEXT,
  local TEXT NOT NULL DEFAULT '',
  notas TEXT NOT NULL DEFAULT '',
  criado_em TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS eventos_inicio ON eventos(inicio);

-- financeiro e fluxo de caixa (app/financeiro.py)
CREATE INDEX IF NOT EXISTS lancamentos_serie ON lancamentos(serie);

-- tributos (app/tributos.py)

-- agenda inteligente (app/agenda.py)

-- migração (app/migracao.py)
-- data brought from another system: the files stay encrypted until the import ends (or 30 days), and every row the
-- import created or completed is noted with what it wrote, so it can be undone
CREATE TABLE IF NOT EXISTS migracoes (
  id INTEGER PRIMARY KEY,
  status TEXT NOT NULL DEFAULT 'nova',          -- nova | conferir | importada | desfeita | expirada
  criado_em TEXT NOT NULL,
  atualizado_em TEXT NOT NULL,
  lido_em TEXT,
  importado_em TEXT,
  desfeito_em TEXT,
  usar_ia INTEGER NOT NULL DEFAULT 1,           -- the psychologist's choice: the AI may read the columns (and the pictures)
  ia_usada INTEGER NOT NULL DEFAULT 0,          -- this import already spent its AI request
  ia_origem TEXT NOT NULL DEFAULT '',           -- '' (no AI) | gratis | compra
  ia_mapas INTEGER NOT NULL DEFAULT 0,          -- times the AI mapped the columns of this import (limited)
  ia_leituras INTEGER NOT NULL DEFAULT 0,       -- pictures, PDFs and texts the AI read in this import (limited; deleting a file gives none back)
  ia_conferencias INTEGER NOT NULL DEFAULT 0,   -- checks of the counts asked in this import (limited)
  mapa TEXT NOT NULL DEFAULT '{}',              -- per table: what it is and where each column goes (no patient data)
  perguntas TEXT NOT NULL DEFAULT '[]',
  respostas TEXT NOT NULL DEFAULT '{}',
  opcoes TEXT NOT NULL DEFAULT '{}',
  conferencia TEXT NOT NULL DEFAULT '{}',       -- a summary and warnings made from counts only
  previa BLOB,                                   -- encrypted: what the import would do, with samples
  resultado TEXT NOT NULL DEFAULT '{}'          -- counts once imported, and once undone
);
CREATE TABLE IF NOT EXISTS migracao_arquivos (
  id INTEGER PRIMARY KEY,
  migracao_id INTEGER NOT NULL REFERENCES migracoes(id) ON DELETE CASCADE,
  nome TEXT NOT NULL,
  tipo TEXT NOT NULL,
  mime TEXT NOT NULL DEFAULT '',
  bytes INTEGER NOT NULL,
  hash TEXT NOT NULL,
  dados BLOB,                                    -- the file, encrypted; gone once imported, or after 30 days
  tabelas BLOB,                                  -- what was read from it, encrypted
  resumo TEXT NOT NULL DEFAULT '{}',            -- tables, rows and warnings, without the data
  extraido_em TEXT,                              -- the AI read it (a picture, a PDF, loose text)
  foto TEXT NOT NULL DEFAULT '',                -- '' | espaco | logo: a picture to keep in the consultório
  criado_em TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS migracao_arquivos_migracao ON migracao_arquivos(migracao_id);
CREATE INDEX IF NOT EXISTS migracao_arquivos_hash ON migracao_arquivos(hash);
CREATE TABLE IF NOT EXISTS migracao_itens (
  id INTEGER PRIMARY KEY,
  migracao_id INTEGER NOT NULL REFERENCES migracoes(id) ON DELETE CASCADE,
  tabela TEXT NOT NULL,
  linha_id TEXT NOT NULL,
  antes TEXT,                                    -- NULL: created by the import; else the fields it filled, as they were
  depois TEXT NOT NULL DEFAULT '{}'             -- what the import wrote: a later change by hand is kept when undoing
);
CREATE INDEX IF NOT EXISTS migracao_itens_migracao ON migracao_itens(migracao_id);
-- what the AI read from a file taken out of an import: sent again, the file comes back read, without a new request
CREATE TABLE IF NOT EXISTS migracao_lidos (
  migracao_id INTEGER NOT NULL REFERENCES migracoes(id) ON DELETE CASCADE,
  hash TEXT NOT NULL,
  tabelas BLOB,                                  -- encrypted, like migracao_arquivos.tabelas
  resumo TEXT NOT NULL DEFAULT '{}',
  PRIMARY KEY (migracao_id, hash)
);

-- pendências (app/pendencias.py)
-- the psychologist's own items on the day's list; one that repeats is stored once and shown on each of its days
CREATE TABLE IF NOT EXISTS afazeres (
  id INTEGER PRIMARY KEY,
  titulo TEXT NOT NULL,
  dia TEXT,                                     -- YYYY-MM-DD; NULL: no date (on today's list until done)
  hora TEXT,                                    -- HH:MM, to place it in the day
  grupo TEXT NOT NULL DEFAULT 'meus',           -- meus | pacientes | financeiro | agenda
  patient_id INTEGER REFERENCES patients(id) ON DELETE SET NULL,
  link TEXT NOT NULL DEFAULT '',
  notas TEXT NOT NULL DEFAULT '',
  repete TEXT NOT NULL DEFAULT '',              -- '' | diaria | semanal | mensal (from dia on)
  feita_em TEXT,                                -- a one-off item done; each day of a repeating one is marked in pendencias_marcas
  criado_em TEXT NOT NULL
);
-- what was done or put off on a day: an automatic item marked done comes back the next day if its reason is still there
CREATE TABLE IF NOT EXISTS pendencias_marcas (
  chave TEXT NOT NULL,
  dia TEXT NOT NULL,
  estado TEXT NOT NULL CHECK (estado IN ('feita', 'adiada')),
  em TEXT NOT NULL,
  origem TEXT,                                  -- put off: the day whose list the item came from (an event, a birthday)
  PRIMARY KEY (chave, dia)
);
CREATE INDEX IF NOT EXISTS pendencias_marcas_dia ON pendencias_marcas(dia);

-- vídeo e WhatsApp (app/video.py)

-- plano e verificação (app/plano.py)

-- contrato com o paciente (app/contrato.py)
-- each contract sent for acceptance, with the exact text the patient read; a newer one replaces the one still waiting
CREATE TABLE IF NOT EXISTS contratos (
  id INTEGER PRIMARY KEY,
  patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  versao INTEGER NOT NULL DEFAULT 1,           -- profile.contrato_versao when it was sent
  texto TEXT NOT NULL,                          -- filled in, as the patient reads it
  enviado_em TEXT NOT NULL,
  via TEXT NOT NULL DEFAULT 'manual',           -- manual | automatico | todos | app (accepted in the first version of the app)
  menor INTEGER NOT NULL DEFAULT 0,             -- a minor: the legal guardian accepts
  ajustado INTEGER NOT NULL DEFAULT 0,          -- a text changed only for this patient
  assinatura TEXT NOT NULL DEFAULT '',          -- contrato.assinatura(): the model and blanks it was made from (a change makes it out of date)
  aceito_em TEXT,
  aceito_por TEXT NOT NULL DEFAULT '',
  aceito_ip TEXT NOT NULL DEFAULT '',
  aceito_agente TEXT NOT NULL DEFAULT '',       -- the browser, as it named itself
  cancelado_em TEXT                             -- replaced by a newer one before being accepted
);
CREATE INDEX IF NOT EXISTS contratos_patient ON contratos(patient_id);

-- avisos no celular (app/push.py): each device that turned them on, and what waits for the minute loop to send
CREATE TABLE IF NOT EXISTS push_inscricoes (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL UNIQUE,                -- the address at the browser's own push service
  p256dh TEXT NOT NULL,                         -- the device's public key, base64url
  auth TEXT NOT NULL,                           -- the device's 16-byte secret, base64url
  criado_em TEXT NOT NULL,
  ultimo_ok TEXT,                               -- the last notice the push service took
  falhas INTEGER NOT NULL DEFAULT 0             -- failures in a row (a 404 or 410 deletes the row at once)
);
CREATE INDEX IF NOT EXISTS push_inscricoes_user ON push_inscricoes(user_id);
CREATE TABLE IF NOT EXISTS push_fila (
  id INTEGER PRIMARY KEY,
  inscricao_id INTEGER NOT NULL REFERENCES push_inscricoes(id) ON DELETE CASCADE,
  titulo TEXT NOT NULL,                         -- what the lock screen shows: never anything clinical
  corpo TEXT NOT NULL,
  url TEXT NOT NULL DEFAULT '/',
  tag TEXT NOT NULL DEFAULT '',                 -- a newer notice with the same tag replaces this one
  ttl INTEGER NOT NULL DEFAULT 86400,           -- seconds it is still worth delivering
  urgencia TEXT NOT NULL DEFAULT 'normal',      -- very-low | low | normal | high (RFC 8030)
  tentativas INTEGER NOT NULL DEFAULT 0,
  criado_em TEXT NOT NULL
);
-- nota fiscal de serviço (app/nfse.py): each NFS-e asked of Focus NFe for a paid charge; a cancelled or refused one stays
-- as history, and a new one for the same charge gets a new ref
CREATE TABLE IF NOT EXISTS notas_fiscais (
  id INTEGER PRIMARY KEY,
  ref TEXT NOT NULL UNIQUE,                     -- Focus' reference for the DPS
  charge_id INTEGER REFERENCES charges(id) ON DELETE SET NULL,
  patient_id INTEGER REFERENCES patients(id) ON DELETE SET NULL,
  ambiente TEXT NOT NULL,                       -- homologacao | producao, as it was sent
  status TEXT NOT NULL,                         -- fila | processando | autorizada | erro | cancelada
  origem TEXT NOT NULL DEFAULT 'manual',        -- manual | automatica (queued by the payment)
  valor REAL NOT NULL,
  competencia TEXT NOT NULL,                    -- YYYY-MM
  tomador_nome TEXT NOT NULL DEFAULT '',        -- who paid, as the note names them
  numero TEXT NOT NULL DEFAULT '',
  codigo_verificacao TEXT NOT NULL DEFAULT '',
  url TEXT NOT NULL DEFAULT '',                 -- the note's public page (nfse.gov.br)
  pdf TEXT NOT NULL DEFAULT '',                 -- the DANFSe
  xml TEXT NOT NULL DEFAULT '',
  erro TEXT NOT NULL DEFAULT '',
  justificativa TEXT NOT NULL DEFAULT '',       -- why it was cancelled
  consultas INTEGER NOT NULL DEFAULT 0,
  criado_em TEXT NOT NULL,
  enviado_em TEXT,                              -- Focus took it (202)
  tentado_em TEXT,                              -- the last send or query: the minute loop waits between them
  autorizada_em TEXT,
  cancelada_em TEXT,
  atualizado_em TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS notas_fiscais_charge ON notas_fiscais(charge_id);
CREATE INDEX IF NOT EXISTS notas_fiscais_status ON notas_fiscais(status);
CREATE INDEX IF NOT EXISTS notas_fiscais_patient ON notas_fiscais(patient_id);
-- Pix automático (app/asaas.py)
-- each charge's Pix from the psychologist's Asaas account: its QR code, kept apart so the lists of charges stay light
CREATE TABLE IF NOT EXISTS asaas_pix (
  charge_id INTEGER PRIMARY KEY REFERENCES charges(id) ON DELETE CASCADE,
  pagamento TEXT NOT NULL,                      -- the Asaas payment (pay_...), the same as charges.asaas_id while it is current
  valor REAL NOT NULL,                          -- what it charges: a charge whose value changed gets a new one
  imagem TEXT NOT NULL DEFAULT '',              -- the QR code as Asaas draws it (PNG in base64)
  copia_cola TEXT NOT NULL DEFAULT '',
  expira_em TEXT,                               -- YYYY-MM-DDTHH:MM
  criado_em TEXT NOT NULL,
  visto_em TEXT NOT NULL                        -- the last time Asaas was asked about it (the minute loop waits 10 minutes)
);
-- the payer's customer in the Asaas account, once per patient and CPF
CREATE TABLE IF NOT EXISTS asaas_clientes (
  patient_id INTEGER PRIMARY KEY REFERENCES patients(id) ON DELETE CASCADE,
  cpf TEXT NOT NULL,
  cliente TEXT NOT NULL,                        -- cus_...
  criado_em TEXT NOT NULL
);
-- the webhook's notices already handled: Asaas may send one more than once
CREATE TABLE IF NOT EXISTS asaas_eventos (
  id TEXT PRIMARY KEY,
  recebido_em TEXT NOT NULL
);
-- documentos do CFP (app/documentos.py): the psychologist's own model of each kind; no row, the Navid's model
CREATE TABLE IF NOT EXISTS documento_modelos (
  tipo TEXT PRIMARY KEY,                        -- declaracao | atestado | relatorio | multiprofissional | laudo | parecer | encaminhamento | comprovante | carta
  texto TEXT NOT NULL,                          -- with {campos} and [[blocos]], like the contract's
  atualizado_em TEXT NOT NULL
);

-- a equipe do consultório (app/equipe.py): each member is a user with papel 'equipe' and this row. The psychologist
-- (papel 'psi') is the master and the only one who manages it
CREATE TABLE IF NOT EXISTS colaboradores (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  funcao TEXT NOT NULL,                         -- recepcionista | secretario | assistente | estagiario | financeiro | outro
  funcao_outra TEXT NOT NULL DEFAULT '',        -- what "Outro(a)" is, typed in
  telefone TEXT NOT NULL DEFAULT '',            -- the member's own mobile: the invite on WhatsApp, the login code by SMS
  permissoes TEXT NOT NULL DEFAULT '[]',        -- the switches on (equipe.PERMISSOES)
  clinico TEXT NOT NULL DEFAULT '',             -- '': no clinical data; 'todos': every patient; 'alguns': the ones in pacientes
  pacientes TEXT NOT NULL DEFAULT '[]',         -- patients.id with clinical access when clinico = 'alguns'
  clinico_em TEXT,                              -- when the psychologist turned it on (and confirmed the responsibility)
  ativo INTEGER NOT NULL DEFAULT 1,             -- 0: deactivated, keeps the history, cannot log in
  desativado_em TEXT,
  convite TEXT,                                 -- sha256 of the invite token while the person has not set a password
  convite_expira TEXT,
  convidado_em TEXT NOT NULL,
  termo_versao INTEGER NOT NULL DEFAULT 0,      -- the confidentiality term accepted (equipe.TERMO_VERSAO), when and from where
  termo_em TEXT,
  termo_ip TEXT NOT NULL DEFAULT ''
);
-- who did what and when, for the psychologist (Configurações, Equipe, Histórico): logins, clinical data opened,
-- changes. Keeps the name: a member removed later still shows in the history
CREATE TABLE IF NOT EXISTS historico (
  id INTEGER PRIMARY KEY,
  quando TEXT NOT NULL,
  user_id INTEGER,
  nome TEXT NOT NULL,
  papel TEXT NOT NULL,                          -- psi | equipe
  acao TEXT NOT NULL,                           -- entrou | saiu | clinico | alteracao | equipe | termo
  texto TEXT NOT NULL,
  patient_id INTEGER,
  ip TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS historico_quando ON historico(quando);
CREATE INDEX IF NOT EXISTS historico_user ON historico(user_id, quando);

-- the AI secretary (app/secretaria.py): each person's conversation, and the changes it prepared, waiting for a yes
CREATE TABLE IF NOT EXISTS secretaria_mensagens (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL,
  papel TEXT NOT NULL CHECK (papel IN ('user', 'assistant')),
  texto TEXT NOT NULL,
  dados TEXT NOT NULL DEFAULT '{}',             -- {propostas: [ids], links: [{caminho, rotulo}], whatsapp: [{telefone, texto, nome}]}
  criado_em TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS secretaria_mensagens_user ON secretaria_mensagens(user_id, id);
CREATE TABLE IF NOT EXISTS secretaria_propostas (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL,
  acao TEXT NOT NULL,
  args TEXT NOT NULL,
  tipo TEXT NOT NULL CHECK (tipo IN ('adicionar', 'alterar', 'remover')),
  resumo TEXT NOT NULL,
  detalhe TEXT NOT NULL DEFAULT '',
  estado TEXT NOT NULL DEFAULT 'pendente' CHECK (estado IN ('pendente', 'feita', 'recusada', 'erro', 'vencida')),
  resultado TEXT NOT NULL DEFAULT '',
  extra TEXT NOT NULL DEFAULT '{}',             -- what the screen offers after it was done (a WhatsApp to open)
  entrada TEXT NOT NULL DEFAULT '{}',           -- what the model asked for: prepared again on the yes, to see nothing changed
  previa TEXT NOT NULL DEFAULT '',              -- what the card shows before the yes: a document's text, an evolution
  criado_em TEXT NOT NULL,
  resolvido_em TEXT
);
CREATE INDEX IF NOT EXISTS secretaria_propostas_user ON secretaria_propostas(user_id, estado);
-- files sent in the conversation (a scanned document, a receipt, a spreadsheet), encrypted, only for who sent them
CREATE TABLE IF NOT EXISTS secretaria_anexos (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL,
  nome TEXT NOT NULL,
  tipo TEXT NOT NULL,                           -- imagem | pdf | planilha | documento | texto
  bytes INTEGER NOT NULL,
  resumo TEXT NOT NULL DEFAULT '{}',            -- {paginas, linhas, mime}
  dados BLOB,                                   -- the file, encrypted with the consultório's key
  miniatura BLOB,                               -- a picture's small copy (the profile's photo, the chat), encrypted
  criado_em TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS secretaria_anexos_user ON secretaria_anexos(user_id, id);
-- files of an evolution or a loose record (app/manuscrito.py): a photographed page, a tablet's PDF, a Word, a text.
-- Encrypted with the consultório's key, like the transcripts. A finished record's file taken out keeps its row (removido_em)
CREATE TABLE IF NOT EXISTS nota_anexos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  note_id INTEGER NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  nome TEXT NOT NULL,
  tipo TEXT NOT NULL,                           -- imagem | pdf | documento | texto
  mime TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  paginas INTEGER,
  dados BLOB NOT NULL,
  ordem INTEGER NOT NULL DEFAULT 0,
  criado_em TEXT NOT NULL,
  removido_em TEXT
);
CREATE INDEX IF NOT EXISTS nota_anexos_note ON nota_anexos(note_id, ordem);

-- ================================================================== Navid Medicina do Trabalho
-- the clinic's client companies (app/ocupacional.py): the one that hires the clinic and pays the invoices
CREATE TABLE IF NOT EXISTS empresas (
  id INTEGER PRIMARY KEY,
  razao_social TEXT NOT NULL,
  nome_fantasia TEXT NOT NULL DEFAULT '',
  tipo_inscricao TEXT NOT NULL DEFAULT 'cnpj',     -- cnpj | cpf | caepf | cno (eSocial tpInsc 1, 2, 3, 4)
  inscricao TEXT NOT NULL DEFAULT '',               -- digits only
  cnae TEXT NOT NULL DEFAULT '',
  grau_risco INTEGER,                               -- 1 to 4 (NR-4, Anexo I)
  atividade TEXT NOT NULL DEFAULT '',
  porte TEXT NOT NULL DEFAULT '',                   -- mei | me | epp | medio | grande
  num_trabalhadores INTEGER,                        -- as the company said; the registered ones are counted apart
  cep TEXT NOT NULL DEFAULT '',
  logradouro TEXT NOT NULL DEFAULT '',
  numero TEXT NOT NULL DEFAULT '',
  complemento TEXT NOT NULL DEFAULT '',
  bairro TEXT NOT NULL DEFAULT '',
  cidade TEXT NOT NULL DEFAULT '',
  uf TEXT NOT NULL DEFAULT '',
  telefone TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  contato_nome TEXT NOT NULL DEFAULT '',            -- who speaks for the company (RH, SESMT)
  contato_cargo TEXT NOT NULL DEFAULT '',
  contato_telefone TEXT NOT NULL DEFAULT '',
  contato_email TEXT NOT NULL DEFAULT '',
  medico_pcmso TEXT NOT NULL DEFAULT '{}',          -- {nome, crm, uf, cpf}: the physician responsible for the PCMSO
  responsavel_pgr TEXT NOT NULL DEFAULT '{}',       -- {nome, registro, conselho}: who signs the PGR
  contrato TEXT NOT NULL DEFAULT '{}',              -- {modelo, valor_vida, valor_fixo, dia_vencimento, inicio, fim, servicos, precos, esocial}
  status TEXT NOT NULL DEFAULT 'ativa',             -- ativa | inativa | proposta
  observacoes TEXT NOT NULL DEFAULT '',
  criado_em TEXT NOT NULL,
  atualizado_em TEXT
);
CREATE TABLE IF NOT EXISTS empresa_unidades (
  id INTEGER PRIMARY KEY,
  empresa_id INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  nome TEXT NOT NULL,
  inscricao TEXT NOT NULL DEFAULT '',               -- the establishment's own CNPJ or CNO
  endereco TEXT NOT NULL DEFAULT '',
  cidade TEXT NOT NULL DEFAULT '',
  uf TEXT NOT NULL DEFAULT '',
  ativa INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS empresa_setores (
  id INTEGER PRIMARY KEY,
  empresa_id INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  unidade_id INTEGER REFERENCES empresa_unidades(id) ON DELETE SET NULL,
  nome TEXT NOT NULL,
  descricao TEXT NOT NULL DEFAULT '',               -- the environment: layout, machines, lighting, ventilation
  ativo INTEGER NOT NULL DEFAULT 1
);
-- each function (cargo) of the company: its risks that ask for medical control and the PCMSO's exams for it
CREATE TABLE IF NOT EXISTS empresa_cargos (
  id INTEGER PRIMARY KEY,
  empresa_id INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  setor_id INTEGER REFERENCES empresa_setores(id) ON DELETE SET NULL,
  nome TEXT NOT NULL,
  cbo TEXT NOT NULL DEFAULT '',
  descricao TEXT NOT NULL DEFAULT '',               -- the activities, as the company describes them
  ghe TEXT NOT NULL DEFAULT '',                     -- grupo homogêneo de exposição
  aptidoes TEXT NOT NULL DEFAULT '[]',              -- normas.APTIDOES the ASO states for this function
  periodicidade_clinica INTEGER,                    -- months of the periodic clinical exam the PCMSO set; NULL: the NR-7 rule
  ativo INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS cargo_riscos (
  id INTEGER PRIMARY KEY,
  cargo_id INTEGER NOT NULL REFERENCES empresa_cargos(id) ON DELETE CASCADE,
  tipo TEXT NOT NULL,                               -- normas.TIPOS_RISCO
  agente TEXT NOT NULL,
  fonte TEXT NOT NULL DEFAULT '',
  intensidade TEXT NOT NULL DEFAULT '',
  tabela24 TEXT NOT NULL DEFAULT '',                -- the eSocial code of the agent (S-2240)
  pgr_risco_id INTEGER                              -- the PGR's inventory line it came from
);
CREATE TABLE IF NOT EXISTS cargo_exames (
  id INTEGER PRIMARY KEY,
  cargo_id INTEGER NOT NULL REFERENCES empresa_cargos(id) ON DELETE CASCADE,
  exame TEXT NOT NULL,                              -- normas.EXAMES or the clinic's own (exames_catalogo)
  admissional INTEGER NOT NULL DEFAULT 1,
  periodico_meses INTEGER NOT NULL DEFAULT 12,      -- 0: not part of the periodic
  retorno INTEGER NOT NULL DEFAULT 0,
  mudanca INTEGER NOT NULL DEFAULT 1,
  demissional INTEGER NOT NULL DEFAULT 0,
  observacao TEXT NOT NULL DEFAULT '',
  UNIQUE (cargo_id, exame)
);
-- the client companies' workers (in the screens, "colaboradores")
CREATE TABLE IF NOT EXISTS trabalhadores (
  id INTEGER PRIMARY KEY,
  empresa_id INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  nome TEXT NOT NULL,
  cpf TEXT NOT NULL DEFAULT '',
  nascimento TEXT,
  sexo TEXT NOT NULL DEFAULT '',                    -- M | F | ''
  matricula TEXT NOT NULL DEFAULT '',               -- the eSocial's matrícula
  admissao TEXT,
  desligamento TEXT,
  unidade_id INTEGER REFERENCES empresa_unidades(id) ON DELETE SET NULL,
  setor_id INTEGER REFERENCES empresa_setores(id) ON DELETE SET NULL,
  cargo_id INTEGER REFERENCES empresa_cargos(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'ativo',             -- ativo | afastado | desligado
  telefone TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  pcd INTEGER NOT NULL DEFAULT 0,
  proximo_meses INTEGER,                            -- the periodic interval the physician set for this person (no reason shown)
  convocado_em TEXT,
  origem TEXT NOT NULL DEFAULT 'clinica',           -- clinica | portal | importacao
  observacoes TEXT NOT NULL DEFAULT '',
  criado_em TEXT NOT NULL,
  atualizado_em TEXT
);
CREATE INDEX IF NOT EXISTS trabalhadores_empresa ON trabalhadores(empresa_id, status);
CREATE INDEX IF NOT EXISTS trabalhadores_cpf ON trabalhadores(cpf);
CREATE TABLE IF NOT EXISTS afastamentos (
  id INTEGER PRIMARY KEY,
  trabalhador_id INTEGER NOT NULL REFERENCES trabalhadores(id) ON DELETE CASCADE,
  inicio TEXT NOT NULL,
  fim TEXT,                                         -- NULL: still away
  motivo TEXT NOT NULL DEFAULT 'doenca',            -- normas.MOTIVOS_AFASTAMENTO (never a diagnosis)
  observacao TEXT NOT NULL DEFAULT '',
  informado_por TEXT NOT NULL DEFAULT '',
  criado_em TEXT NOT NULL
);
-- the clinic's own prices, eSocial codes and exams added to Navid's catalog (normas.EXAMES)
CREATE TABLE IF NOT EXISTS exames_catalogo (
  chave TEXT PRIMARY KEY,
  nome TEXT NOT NULL DEFAULT '',
  grupo TEXT NOT NULL DEFAULT '',
  area TEXT NOT NULL DEFAULT '',
  preco REAL,
  tabela27 TEXT NOT NULL DEFAULT '',                -- the eSocial's Tabela 27 code (S-2220)
  ativo INTEGER NOT NULL DEFAULT 1
);
-- one occupational exam of one worker (app/atendimentos.py): the request, the visit, each professional's part and the ASO
CREATE TABLE IF NOT EXISTS atendimentos (
  id INTEGER PRIMARY KEY,
  trabalhador_id INTEGER NOT NULL REFERENCES trabalhadores(id) ON DELETE CASCADE,
  empresa_id INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  tipo TEXT NOT NULL,                               -- normas.TIPOS_EXAME
  status TEXT NOT NULL DEFAULT 'agendado',          -- normas.STATUS_ATENDIMENTO
  origem TEXT NOT NULL DEFAULT 'clinica',           -- clinica | portal
  solicitado_por TEXT NOT NULL DEFAULT '',
  solicitado_em TEXT,
  observacao_empresa TEXT NOT NULL DEFAULT '',
  agendado_para TEXT,                               -- YYYY-MM-DDTHH:MM
  chegada_em TEXT,
  concluido_em TEXT,
  setor_nome TEXT NOT NULL DEFAULT '',              -- as they were on the day (the ASO keeps them)
  cargo_nome TEXT NOT NULL DEFAULT '',
  cargo_id INTEGER,
  novo_cargo_id INTEGER,                            -- mudança de riscos: the function it goes to
  riscos TEXT NOT NULL DEFAULT '[]',
  aptidoes_pedidas TEXT NOT NULL DEFAULT '[]',
  triagem TEXT NOT NULL DEFAULT '{}',               -- nursing: vital signs, measures, visual acuity
  triagem_por TEXT NOT NULL DEFAULT '',
  triagem_em TEXT,
  anamnese TEXT NOT NULL DEFAULT '{}',              -- physician only
  exame_fisico TEXT NOT NULL DEFAULT '{}',
  clinico_por TEXT NOT NULL DEFAULT '',
  clinico_em TEXT,
  conclusao TEXT,                                   -- apto | inapto: the only clinical word the company ever reads
  aptidoes TEXT NOT NULL DEFAULT '{}',              -- {altura: apto | inapto}
  observacoes_aso TEXT NOT NULL DEFAULT '',
  proximo_meses INTEGER,
  medico TEXT NOT NULL DEFAULT '{}',                -- {nome, crm, uf} of who examined
  aso_numero INTEGER,
  aso_data TEXT,
  aso_entregue_em TEXT,
  preco REAL,                                       -- the clinical exam's price on the day
  autoriza_resultado INTEGER NOT NULL DEFAULT 0,    -- the worker allowed the exams' results (indResult) to go to the eSocial
  motivo_cancelamento TEXT NOT NULL DEFAULT '',
  fatura_id INTEGER,
  criado_em TEXT NOT NULL,
  atualizado_em TEXT
);
CREATE INDEX IF NOT EXISTS atendimentos_agenda ON atendimentos(agendado_para);
CREATE INDEX IF NOT EXISTS atendimentos_trabalhador ON atendimentos(trabalhador_id);
CREATE INDEX IF NOT EXISTS atendimentos_status ON atendimentos(status, empresa_id);
CREATE TABLE IF NOT EXISTS atendimento_exames (
  id INTEGER PRIMARY KEY,
  atendimento_id INTEGER NOT NULL REFERENCES atendimentos(id) ON DELETE CASCADE,
  exame TEXT NOT NULL,
  nome TEXT NOT NULL,
  area TEXT NOT NULL,                               -- normas.AREAS_EXAME: who launches it
  status TEXT NOT NULL DEFAULT 'pendente',          -- pendente | realizado | dispensado
  data TEXT,
  resultado TEXT NOT NULL DEFAULT '',               -- normal | alterado
  valores TEXT NOT NULL DEFAULT '{}',               -- audiometria: {od: {aerea, ossea}, oe: ..., repouso_horas, meatoscopia}
  laudo TEXT NOT NULL DEFAULT '',
  referencia INTEGER NOT NULL DEFAULT 0,            -- audiometria: the reference exam of this worker
  responsavel TEXT NOT NULL DEFAULT '',
  registro TEXT NOT NULL DEFAULT '',                -- CRFa, CRP, CRM of who launched it
  lancado_em TEXT,
  preco REAL,
  UNIQUE (atendimento_id, exame)
);
-- the company's SST documents and their deadlines (app/sst.py)
CREATE TABLE IF NOT EXISTS sst_documentos (
  id INTEGER PRIMARY KEY,
  empresa_id INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  tipo TEXT NOT NULL,                               -- normas.DOCUMENTOS_SST
  titulo TEXT NOT NULL DEFAULT '',
  responsavel TEXT NOT NULL DEFAULT '',
  registro TEXT NOT NULL DEFAULT '',
  emitido_em TEXT,
  validade TEXT,
  status TEXT NOT NULL DEFAULT 'elaboracao',        -- normas.STATUS_DOC
  observacao TEXT NOT NULL DEFAULT '',
  dados TEXT NOT NULL DEFAULT '{}',
  visivel_empresa INTEGER NOT NULL DEFAULT 1,
  criado_em TEXT NOT NULL,
  atualizado_em TEXT,
  folha_emitida TEXT NOT NULL DEFAULT ''             -- the sheet of a document written in Navid, frozen as it was issued
);
-- the files of an SST document (app/sst_arquivos.py): the signed PDF, a report, a photo, encrypted with the clinic's key
CREATE TABLE IF NOT EXISTS sst_arquivos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  documento_id INTEGER NOT NULL REFERENCES sst_documentos(id) ON DELETE CASCADE,
  nome TEXT NOT NULL,
  tipo TEXT NOT NULL,                               -- imagem | pdf | documento | planilha | texto
  mime TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  paginas INTEGER,
  dados BLOB NOT NULL,
  assinado INTEGER NOT NULL DEFAULT 0,              -- the clinic says it is the signed copy
  assinado_por TEXT NOT NULL DEFAULT '',
  assinado_em TEXT,
  assinatura_digital INTEGER NOT NULL DEFAULT 0,    -- the PDF carries a digital signature (found, not validated)
  enviado_por TEXT NOT NULL DEFAULT '',
  criado_em TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS sst_arquivos_doc ON sst_arquivos(documento_id, id);
-- what the AI read or wrote for an SST document (app/elaborar.py), kept until someone reviews it: a long request goes on
-- in the background and the screen asks for it
CREATE TABLE IF NOT EXISTS sst_pedidos_ia (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  empresa_id INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  documento_id INTEGER REFERENCES sst_documentos(id) ON DELETE CASCADE,
  tipo TEXT NOT NULL,                               -- pgr (a PGR read into the structure) | texto (sections written)
  status TEXT NOT NULL DEFAULT 'andando',           -- andando | pronto | erro
  origem TEXT NOT NULL DEFAULT '',                  -- the file's name
  resultado TEXT NOT NULL DEFAULT '{}',
  erro TEXT NOT NULL DEFAULT '',
  criado_em TEXT NOT NULL,
  aplicado_em TEXT
);
-- the PGR's inventory of risks (NR-1) and its action plan
CREATE TABLE IF NOT EXISTS pgr_riscos (
  id INTEGER PRIMARY KEY,
  empresa_id INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  setor_id INTEGER REFERENCES empresa_setores(id) ON DELETE SET NULL,
  cargos TEXT NOT NULL DEFAULT '[]',                -- empresa_cargos.id exposed
  tipo TEXT NOT NULL,
  agente TEXT NOT NULL,                             -- the hazard or risk factor
  fonte TEXT NOT NULL DEFAULT '',                   -- source or circumstance
  lesoes TEXT NOT NULL DEFAULT '',                  -- possible injuries or health effects
  exposicao TEXT NOT NULL DEFAULT 'habitual',
  medicao TEXT NOT NULL DEFAULT '',                 -- quantitative evaluation, when there is one
  limite TEXT NOT NULL DEFAULT '',
  medidas TEXT NOT NULL DEFAULT '',                 -- measures already in place
  probabilidade INTEGER,
  severidade INTEGER,
  controle_medico INTEGER NOT NULL DEFAULT 1,       -- asks for medical control in the PCMSO
  tabela24 TEXT NOT NULL DEFAULT '',
  criado_em TEXT NOT NULL,
  atualizado_em TEXT
);
CREATE TABLE IF NOT EXISTS pgr_acoes (
  id INTEGER PRIMARY KEY,
  empresa_id INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  risco_id INTEGER REFERENCES pgr_riscos(id) ON DELETE SET NULL,
  medida TEXT NOT NULL,
  hierarquia TEXT NOT NULL DEFAULT 'administrativa',
  responsavel TEXT NOT NULL DEFAULT '',
  prazo TEXT,
  status TEXT NOT NULL DEFAULT 'planejada',
  concluida_em TEXT,
  acompanhamento TEXT NOT NULL DEFAULT '',
  criado_em TEXT NOT NULL
);
-- work accidents (CAT): the S-2210 event
CREATE TABLE IF NOT EXISTS cats (
  id INTEGER PRIMARY KEY,
  empresa_id INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  trabalhador_id INTEGER NOT NULL REFERENCES trabalhadores(id) ON DELETE CASCADE,
  data_acidente TEXT NOT NULL,
  hora TEXT NOT NULL DEFAULT '',
  tipo TEXT NOT NULL DEFAULT 'tipico',              -- tipico | trajeto | doenca
  tipo_cat TEXT NOT NULL DEFAULT 'inicial',         -- inicial | reabertura | obito
  local TEXT NOT NULL DEFAULT '',
  descricao TEXT NOT NULL DEFAULT '',
  parte_corpo TEXT NOT NULL DEFAULT '',
  agente_causador TEXT NOT NULL DEFAULT '',
  afastamento INTEGER NOT NULL DEFAULT 0,
  obito INTEGER NOT NULL DEFAULT 0,
  clinico TEXT NOT NULL DEFAULT '{}',               -- {cid, diagnostico, medico, crm, data_atendimento}: clinical access only
  emitida_em TEXT,
  numero TEXT NOT NULL DEFAULT '',
  criado_em TEXT NOT NULL
);
-- the SST events of the eSocial the clinic owes, with their deadlines
CREATE TABLE IF NOT EXISTS esocial_eventos (
  id INTEGER PRIMARY KEY,
  evento TEXT NOT NULL,                             -- S-2210 | S-2220 | S-2240
  empresa_id INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  trabalhador_id INTEGER REFERENCES trabalhadores(id) ON DELETE CASCADE,
  ref TEXT NOT NULL,                                -- atendimento:12 | cat:3 | trabalhador:7:<cargo>
  referencia_em TEXT NOT NULL,                      -- the date the deadline counts from
  prazo TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pendente',          -- pendente | enviado | dispensado
  recibo TEXT NOT NULL DEFAULT '',
  enviado_em TEXT,
  observacao TEXT NOT NULL DEFAULT '',
  criado_em TEXT NOT NULL,
  UNIQUE (evento, ref)
);
-- the monthly invoice of each company (app/faturamento.py); its money is a lancamento of the fluxo de caixa
CREATE TABLE IF NOT EXISTS faturas (
  id INTEGER PRIMARY KEY,
  empresa_id INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  competencia TEXT NOT NULL,                        -- YYYY-MM
  vencimento TEXT NOT NULL,
  valor REAL NOT NULL,
  status TEXT NOT NULL DEFAULT 'aberta',            -- aberta | cancelada; paid when its lancamento has pago_em
  lancamento_id INTEGER REFERENCES lancamentos(id) ON DELETE SET NULL,
  enviada_em TEXT,
  observacao TEXT NOT NULL DEFAULT '',
  criado_em TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS fatura_itens (
  id INTEGER PRIMARY KEY,
  fatura_id INTEGER NOT NULL REFERENCES faturas(id) ON DELETE CASCADE,
  descricao TEXT NOT NULL,
  quantidade REAL NOT NULL DEFAULT 1,
  valor_unitario REAL NOT NULL DEFAULT 0,
  total REAL NOT NULL DEFAULT 0,
  ref TEXT NOT NULL DEFAULT ''                      -- atendimento:12 | mensalidade | servico
);
-- the people of a client company with a login to its portal (papel 'empresa'): the master and the accesses it made
CREATE TABLE IF NOT EXISTS empresa_usuarios (
  user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  empresa_id INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  master INTEGER NOT NULL DEFAULT 0,
  permissoes TEXT NOT NULL DEFAULT '[]',            -- portal_empresa.PERMISSOES
  setores TEXT NOT NULL DEFAULT '[]',               -- empresa_setores.id this access reaches; []: every one
  unidades TEXT NOT NULL DEFAULT '[]',              -- empresa_unidades.id; []: every one
  cargo TEXT NOT NULL DEFAULT '',                   -- the person's own job at the company
  ativo INTEGER NOT NULL DEFAULT 1,
  convite TEXT,                                     -- sha256 of the invite token while no password was set
  convite_expira TEXT,
  convidado_em TEXT NOT NULL,
  convidado_por TEXT NOT NULL DEFAULT ''
);
-- what the clinic needs from the company to do its work, asked and answered in the portal
CREATE TABLE IF NOT EXISTS empresa_solicitacoes (
  id INTEGER PRIMARY KEY,
  empresa_id INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  trabalhador_id INTEGER REFERENCES trabalhadores(id) ON DELETE CASCADE,
  texto TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'aberta',            -- aberta | respondida | resolvida
  resposta TEXT NOT NULL DEFAULT '',
  criado_por TEXT NOT NULL DEFAULT '',
  criado_em TEXT NOT NULL,
  respondido_por TEXT NOT NULL DEFAULT '',
  respondido_em TEXT
);
-- the waiting room's call panel (recepcao.py): who was called to which room, for the TV and the day's history
CREATE TABLE IF NOT EXISTS oc_chamadas (
  id INTEGER PRIMARY KEY,
  atendimento_id INTEGER NOT NULL REFERENCES atendimentos(id) ON DELETE CASCADE,
  nome TEXT NOT NULL,                               -- as the TV shows it: the first name and the initial of the last surname
  sala TEXT NOT NULL,
  chamado_por TEXT NOT NULL DEFAULT '',
  chamado_em TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS oc_chamadas_em ON oc_chamadas(chamado_em);
-- a company's anonymous psychosocial survey (NR-1, psicossocial.py): no name, e-mail, IP or time; only the sector
CREATE TABLE IF NOT EXISTS psico_pesquisas (
  id INTEGER PRIMARY KEY,
  empresa_id INTEGER NOT NULL REFERENCES empresas(id) ON DELETE CASCADE,
  titulo TEXT NOT NULL,
  setores TEXT NOT NULL DEFAULT '[]',               -- empresa_setores.id in scope ([]: all)
  token TEXT NOT NULL UNIQUE,
  minimo INTEGER NOT NULL DEFAULT 5,                -- answers a group needs before its result shows (anonymity)
  status TEXT NOT NULL DEFAULT 'aberta',            -- aberta | encerrada
  criado_por TEXT NOT NULL DEFAULT '',
  criado_em TEXT NOT NULL,
  encerrada_em TEXT,
  aplicada_em TEXT                                  -- when its results went into the PGR's inventory
);
CREATE TABLE IF NOT EXISTS psico_respostas (
  id INTEGER PRIMARY KEY,
  pesquisa_id INTEGER NOT NULL REFERENCES psico_pesquisas(id) ON DELETE CASCADE,
  setor_id INTEGER,
  respostas TEXT NOT NULL,                          -- {item: 1..5}
  criado_em TEXT NOT NULL                           -- the day only: the moment of an answer could tell who gave it
);
"""


def legado() -> Path:
    """The single-consultório file of the first versions (DIVA_DB). Its folder holds everything else."""
    p = Path(os.environ.get("DIVA_DB", ROOT / "dados" / "diva.db"))
    p.parent.mkdir(parents=True, exist_ok=True)
    return p


def pasta() -> Path:
    return legado().parent


def caminho_novo(slug: str) -> Path:
    p = pasta() / "consultorios" / f"{slug}.db"
    p.parent.mkdir(parents=True, exist_ok=True)
    return p


def db_path() -> Path:
    return _atual.get() or legado()


@contextmanager
def usar(caminho):
    """Work on one consultório's file inside this block (and in the threads it starts)."""
    tok = _atual.set(Path(caminho))
    try:
        yield
    finally:
        _atual.reset(tok)


def entrar(caminho) -> contextvars.Token:
    return _atual.set(Path(caminho))


def sair(tok: contextvars.Token) -> None:
    _atual.reset(tok)


def abrir(caminho: Path) -> sqlite3.Connection:
    c = sqlite3.connect(caminho, check_same_thread=False, isolation_level=None)
    c.row_factory = sqlite3.Row
    c.execute("PRAGMA foreign_keys = ON")
    c.execute("PRAGMA journal_mode = WAL")
    c.execute("PRAGMA synchronous = NORMAL")  # safe with WAL, far fewer disk flushes
    c.execute("PRAGMA busy_timeout = 5000")   # a backup copy or the CLI holding the file: wait, don't fail
    c.execute("PRAGMA cache_size = -2000")    # 2 MB of page cache per open consultório
    return c


def _em_uso() -> list[str]:
    if not hasattr(_minhas, "chaves"):
        _minhas.chaves = []
    return _minhas.chaves


@contextmanager
def trava(caminho=None):
    """Hold one consultório's file (the one in use by default): its connection is only used inside this."""
    chave = str(caminho or db_path())
    with _guarda:
        t = _travas.get(chave)
        if t is None:
            t = _travas[chave] = threading.RLock()
    with t:
        _em_uso().append(chave)
        try:
            yield
        finally:
            _em_uso().pop()


def connect() -> sqlite3.Connection:
    """The connection of the file in use, opened the first time (an older file migrated then). Used inside trava()."""
    chave = str(db_path())
    with _guarda:
        c = _conns.get(chave)
        if c is not None:
            _conns.move_to_end(chave)
            return c
    with _abrindo:
        with _guarda:
            c = _conns.get(chave)
        if c is not None:
            return c
        c = abrir(Path(chave))
        try:
            if c.execute("PRAGMA user_version").fetchone()[0] != VERSAO:  # migrated already: reopening it costs nothing more
                _migrar(c)               # an older file: its tables get the newer columns first
                _users_com_equipe(c)     # an older file: users takes papel 'equipe' too
                _users_com_empresa(c)    # an older file: users takes papel 'empresa' too (the client company's portal)
                _notes_sem_reuso(c)      # an older file: a deleted evolution's id is never given again
                c.executescript(SCHEMA)
                _migrar(c)               # a new file: the tables just created get them too
                _pix_sem_chave(c)        # an older file: a charge message never sent offers a Pix with nowhere to pay
                c.execute(f"PRAGMA user_version = {VERSAO}")
        except BaseException:
            c.close()
            raise
        minhas = _em_uso()
        with _guarda:
            _conns[chave] = c
            velhas = [k for k in _conns if k != chave and k not in minhas][:max(0, len(_conns) - MAX_ABERTAS)]
        for k in velhas:
            _fechar(k)
        return c


def _fechar(chave: str) -> None:
    """Close one file's connection unless a request is using it now (it stays open, and closes another time)."""
    with _guarda:
        t = _travas.get(chave)
    if t is None or not t.acquire(blocking=False):
        return
    try:
        with _guarda:
            c = _conns.pop(chave, None)
        if c is not None:
            c.close()
    finally:
        t.release()


# columns added after the first version: a consultório created before them gets them on the next start
COLUNAS_NOVAS = [
    ("alerts", "email_em", "TEXT"),  # a risk alert that already went to the e-mail (logic.riscos_por_email)
    ("profile", "abordagens", "TEXT NOT NULL DEFAULT '[]'"),
    ("patients", "abordagem", "TEXT NOT NULL DEFAULT ''"),
    ("patients", "formulacao", "TEXT NOT NULL DEFAULT ''"),
    ("profile", "nome_consultorio", "TEXT NOT NULL DEFAULT ''"),
    ("profile", "cor", "TEXT NOT NULL DEFAULT ''"),
    ("profile", "cor_escura", "TEXT NOT NULL DEFAULT ''"),
    ("profile", "foto", "TEXT NOT NULL DEFAULT ''"),
    ("profile", "foto_tipo", "TEXT NOT NULL DEFAULT 'foto'"),  # 'logo': shown whole, not cut into a circle
    ("profile", "foto_psi", "TEXT NOT NULL DEFAULT ''"),       # the psychologist's own photo, beside the consultório's image
    ("profile", "estilo", "TEXT NOT NULL DEFAULT '{}'"),        # type, corners, density, menu, public page, patient theme
    ("profile", "metas", "TEXT NOT NULL DEFAULT '{}'"),         # the practice's goals: monthly revenue, sessions a week
    ("profile", "transcricao", "TEXT NOT NULL DEFAULT '{}'"),   # transcripts on or off, the psychologist's acceptance, how long they stay
    ("profile", "apresentacao", "TEXT NOT NULL DEFAULT ''"),
    ("profile", "boas_vindas", "TEXT NOT NULL DEFAULT ''"),
    ("profile", "mensagens", "TEXT NOT NULL DEFAULT '{}'"),
    ("profile", "instagram", "TEXT NOT NULL DEFAULT ''"),
    ("profile", "aceitando", "INTEGER NOT NULL DEFAULT 1"),
    ("profile", "mostrar_whatsapp", "INTEGER NOT NULL DEFAULT 0"),
    ("profile", "titulo_prof", "TEXT NOT NULL DEFAULT ''"),
    ("waitlist", "origem", "TEXT NOT NULL DEFAULT ''"),
    ("waitlist", "mensagem", "TEXT NOT NULL DEFAULT ''"),
    ("waitlist", "horario", "TEXT"),
    ("patients", "endereco", "TEXT NOT NULL DEFAULT ''"),
    ("patients", "contato_preferido", "TEXT NOT NULL DEFAULT 'whatsapp'"),  # whatsapp, ligacao or email
    ("patients", "emergencia_nome", "TEXT NOT NULL DEFAULT ''"),
    ("patients", "emergencia_telefone", "TEXT NOT NULL DEFAULT ''"),
    ("patients", "emergencia_vinculo", "TEXT NOT NULL DEFAULT ''"),  # Pai, Mãe, Filho(a), Amigo(a) or Outros
    ("patients", "genero", "TEXT NOT NULL DEFAULT ''"),
    ("patients", "estado_civil", "TEXT NOT NULL DEFAULT ''"),
    ("patients", "religiao", "TEXT NOT NULL DEFAULT ''"),
    ("patients", "religiao_outra", "TEXT NOT NULL DEFAULT ''"),  # typed in when religiao is "Outra"
    ("patients", "profissao", "TEXT NOT NULL DEFAULT ''"),
    ("patients", "escolaridade", "TEXT NOT NULL DEFAULT ''"),
    ("patients", "tipo", "TEXT NOT NULL DEFAULT 'particular'"),           # particular or convenio
    ("patients", "convenio", "TEXT NOT NULL DEFAULT ''"),                 # the health plan, once they are registered
    ("patients", "cep", "TEXT NOT NULL DEFAULT ''"),
    ("patients", "rua", "TEXT NOT NULL DEFAULT ''"),
    ("patients", "numero", "TEXT NOT NULL DEFAULT ''"),
    ("patients", "complemento", "TEXT NOT NULL DEFAULT ''"),
    ("patients", "bairro", "TEXT NOT NULL DEFAULT ''"),
    ("patients", "cidade", "TEXT NOT NULL DEFAULT ''"),
    ("patients", "uf", "TEXT NOT NULL DEFAULT ''"),
    ("patients", "pais", "TEXT NOT NULL DEFAULT 'Brasil'"),
    ("patients", "disponibilidade", "TEXT NOT NULL DEFAULT '{}'"),  # {"0": [18, 19, 20], ...}: weekday (0 = Monday) and the hours they can start
    ("patients", "modalidade", "TEXT NOT NULL DEFAULT ''"),          # online, presencial or tanto_faz
    ("notes", "rascunho", "INTEGER NOT NULL DEFAULT 0"),             # 1 while the evolution is being written; 0 once finished
    ("notes", "finalizada_em", "TEXT"),
    ("notes", "editada_em", "TEXT"),                                   # the last change after it was finished; the old texts stay in nota_versoes
    ("notes", "avulsa", "INTEGER NOT NULL DEFAULT 0"),               # a record outside a session (a call, a contact with the family)
    ("registros", "privado", "INTEGER NOT NULL DEFAULT 0"),           # "guardar só para mim": the psychologist never sees it
    ("tasks", "questionario", "TEXT NOT NULL DEFAULT ''"),            # the questionnaire a "Responder ..." item opens
    ("patients", "retorno_desligado", "INTEGER NOT NULL DEFAULT 0"),  # no "how was the session" questions for this patient
    ("patients", "dia_pagamento", "TEXT NOT NULL DEFAULT ''"),       # the best day to pay: "cada_sessao" (every session) or 1 to 31
    ("patients", "forma_pagamento", "TEXT NOT NULL DEFAULT ''"),     # dinheiro, pix, debito or credito
    ("waitlist", "dados", "TEXT NOT NULL DEFAULT '{}'"),  # the full sign-up made while the agenda is full, used when a slot opens
    ("outbox", "para", "TEXT NOT NULL DEFAULT ''"),
    ("planos", "versao", "INTEGER NOT NULL DEFAULT 0"),
    ("waitlist", "contatado_em", "TEXT"),
    ("patients", "cpf", "TEXT NOT NULL DEFAULT ''"),
    ("patients", "responsavel_nome", "TEXT NOT NULL DEFAULT ''"),
    ("patients", "responsavel_cpf", "TEXT NOT NULL DEFAULT ''"),
    ("patients", "alta_em", "TEXT"),
    ("patients", "alta_mensagem", "TEXT NOT NULL DEFAULT ''"),
    ("patients", "alta_followup_em", "TEXT"),
    ("charges", "receita_em", "TEXT"),
    ("profile", "contrato_texto", "TEXT NOT NULL DEFAULT ''"),
    ("profile", "contrato_em", "TEXT"),
    ("profile", "mostrar_horarios", "INTEGER NOT NULL DEFAULT 0"),
    ("profile", "antecedencia_agendamento", "INTEGER NOT NULL DEFAULT 24"),
    # the messages sent by hand from the day's list (app/pendencias.py): when to confirm a session, and what went out
    ("profile", "confirmar_quando", "TEXT"),                       # NULL: not chosen yet (logic.CONFIRMAR_PADRAO)
    ("appointments", "lembrete_enviado_em", "TEXT"),
    ("outbox", "enviada_em", "TEXT"),
    # personalização com IA (app/personalizar.py)
    ("profile", "frase", "TEXT NOT NULL DEFAULT ''"),              # one line under the name on the public page
    ("profile", "capa", "TEXT NOT NULL DEFAULT ''"),               # the cover photo (imagens.id)
    ("profile", "galeria", "TEXT NOT NULL DEFAULT '[]'"),          # up to 4 photos of the space (imagens.id)
    ("profile", "mostrar_equipe", "INTEGER NOT NULL DEFAULT 1"),   # "Quem atende" on the public page

    # vídeo e WhatsApp (app/video.py)
    ("profile", "video", "TEXT NOT NULL DEFAULT 'navid'"),        # where sessions happen: navid (the room in the browser) or meet
    ("profile", "meet_link", "TEXT NOT NULL DEFAULT ''"),          # the psychologist's fixed Meet room, normalized
    ("profile", "google", "TEXT NOT NULL DEFAULT '{}'"),           # the connected Google account; its refresh token encrypted
    ("appointments", "meet_link", "TEXT NOT NULL DEFAULT ''"),     # this session's own Meet link (pasted or created by Google)
    ("appointments", "meet_origem", "TEXT NOT NULL DEFAULT ''"),   # fixo, manual or google
    ("appointments", "meet_espaco", "TEXT NOT NULL DEFAULT ''"),   # spaces/... when Google created it

    # plano e verificação (app/plano.py)

    # admin e domínio (app/admin.py)

    # a página no Google e o cartão (app/busca.py)
    ("profile", "end_logradouro", "TEXT NOT NULL DEFAULT ''"),     # where the consultório sees people in person: street and number
    ("profile", "end_bairro", "TEXT NOT NULL DEFAULT ''"),
    ("profile", "end_uf", "TEXT NOT NULL DEFAULT ''"),
    ("profile", "end_cep", "TEXT NOT NULL DEFAULT ''"),
    ("profile", "mostrar_endereco", "INTEGER NOT NULL DEFAULT 0"), # on the page and for Google (only for in-person care)
    ("profile", "seo_titulo", "TEXT NOT NULL DEFAULT ''"),         # the page's title on Google; empty: made from the profile
    ("profile", "seo_descricao", "TEXT NOT NULL DEFAULT ''"),
    # transcripts of sessions on Google Meet, and the AI's draft of the evolution (app/evolucao.py)
    ("transcricoes", "via", "TEXT NOT NULL DEFAULT ''"),           # 'meet': the Meet tab's sound (the patient) and the microphone
    ("transcricoes", "ia", "BLOB"),                                # the AI's draft, encrypted like the stretches; goes with the transcript
    ("transcricoes", "ia_em", "TEXT"),
    # the consultório's own site (app/meusite.py): what is being written, and what is on the air
    ("profile", "site_rascunho", "TEXT NOT NULL DEFAULT ''"),
    ("profile", "site_publicado", "TEXT NOT NULL DEFAULT ''"),
    ("profile", "site_editado_em", "TEXT"),
    ("profile", "site_publicado_em", "TEXT"),
    # shared by the money fronts: the fluxo de caixa, convênios and taxes read and write these
    ("patients", "convenio_id", "INTEGER"),                       # convenios.id when the patient is seen through a health plan
    ("charges", "convenio_id", "INTEGER"),                        # the plan pays this session, not the patient
    ("charges", "guia", "TEXT NOT NULL DEFAULT ''"),               # the plan's authorization or guide number
    ("charges", "enviado_em", "TEXT"),                             # billed to the plan (lote sent)
    ("charges", "glosa", "REAL NOT NULL DEFAULT 0"),               # what the plan refused to pay of this session
    ("charges", "glosa_motivo", "TEXT NOT NULL DEFAULT ''"),
    ("charges", "forma", "TEXT NOT NULL DEFAULT ''"),              # how it was paid: pix, dinheiro, debito, credito, transferencia, convenio
    ("custos", "no_fluxo", "INTEGER NOT NULL DEFAULT 1"),          # 0: kept in Custos but left out of the fluxo de caixa
    # any repetition (custos.py): every n days, weeks or months, on some weekdays; the rules by day keep their first
    # and last days, and each of their bills is keyed by its own day (despesas.mes)
    ("custos", "unidade", "TEXT NOT NULL DEFAULT ''"),              # dia, semana or mes, for "intervalo"
    ("custos", "a_cada", "INTEGER NOT NULL DEFAULT 1"),
    ("custos", "dias_semana", "TEXT NOT NULL DEFAULT ''"),          # "4" (Friday) or "0,3": Monday is 0
    ("custos", "inicio_data", "TEXT"),
    ("custos", "fim_data", "TEXT"),
    ("despesas", "no_fluxo", "INTEGER NOT NULL DEFAULT 1"),
    ("despesas", "comprovante", "TEXT"),                           # imagens.id of the receipt, for the livro-caixa
    # financeiro e fluxo de caixa (app/financeiro.py)
    ("profile", "saldo_inicial", "REAL NOT NULL DEFAULT 0"),       # what was in the bank on saldo_inicial_em (before that day's movements)
    ("profile", "saldo_inicial_em", "TEXT"),                       # YYYY-MM-DD; NULL: the fluxo shows only each period's result
    ("patients", "carteirinha", "TEXT NOT NULL DEFAULT ''"),       # the health plan's card number
    ("charges", "valor_original", "REAL"),                         # the value before a package split it (undoing the payment brings it back)
    ("charges", "retido", "REAL NOT NULL DEFAULT 0"),              # what the plan withheld of this payment, at its rate on that day

    # tributos (app/tributos.py)
    ("profile", "fiscal", "TEXT NOT NULL DEFAULT '{}'"),          # the fiscal profile: CPF or CNPJ, regime, city, ISS, INSS, deductions
    ("lancamentos", "receita_em", "TEXT"),                         # a patient's payment outside the charges: its Receita Saúde receipt was issued
    ("lancamentos", "pagador_tipo", "TEXT NOT NULL DEFAULT ''"),   # income: 'pf' (a person) or 'pj' (a company, already taxed at source); '': not said
    ("lancamentos", "tributo", "TEXT NOT NULL DEFAULT ''"),        # a tax put in the fluxo by the tax calendar: "categoria:competencia:due date"
    ("lancamentos", "competencia", "TEXT NOT NULL DEFAULT ''"),    # a monthly tax typed by hand: the month it pays (YYYY-MM); '': not said

    # agenda inteligente (app/agenda.py)
    ("waitlist", "tipo", "TEXT NOT NULL DEFAULT ''"),              # a request from the site: novo (first time) or recorrente (already a patient)
    ("waitlist", "frequencia", "TEXT NOT NULL DEFAULT ''"),        # what they asked for: semanal, quinzenal, mensal or unica (one session)
    ("waitlist", "patient_id", "INTEGER"),                         # the patient recognized by the phone ("Já sou paciente")
    ("eventos", "excecoes", "TEXT NOT NULL DEFAULT '[]'"),         # days taken out of a repeating event (YYYY-MM-DD)
    ("profile", "agenda_pref", "TEXT NOT NULL DEFAULT '{}'"),      # how the agenda suggests: max sessions a day, a pause every N hours, holidays

    # pacientes: tarefas e questionários
    ("tasks", "feita_por", "TEXT NOT NULL DEFAULT ''"),               # 'psi' when the psychologist marked it done; '' or 'pac': the patient
    ("appointments", "rascunho_copiado", "TEXT NOT NULL DEFAULT ''"), # the room's notes already in the evolution (copied when it opened, or joined at the end)
    ("appointments", "confirmada_por", "TEXT NOT NULL DEFAULT ''"),   # who confirmed it: 'pac' (the patient, in the app or by WhatsApp) or the name of who recorded it

    # site: perguntas e fotos (app/meusite.py)
    ("profile", "modalidade", "TEXT NOT NULL DEFAULT ''"),               # online | presencial | ambos ('': not answered yet)
    ("profile", "endereco_publico", "TEXT NOT NULL DEFAULT 'completo'"),  # completo | bairro: how much of the address the pages show
    ("profile", "site_respostas", "TEXT NOT NULL DEFAULT ''"),           # the site wizard's answers (meusite._base), kept between visits
    ("profile", "recortes", "TEXT NOT NULL DEFAULT '{}'"),               # foto, foto_psi: the original they were cropped from, and the crop
    ("imagens", "original", "TEXT NOT NULL DEFAULT ''"),                 # the photo this one was cropped from (papel 'original')
    ("imagens", "recorte", "TEXT NOT NULL DEFAULT ''"),                  # the crop, to adjust it later (JSON: frame, zoom, position, turn, size)

    # migração (app/migracao.py)
    ("notes", "migracao_id", "INTEGER"),                          # an evolution brought by a data import (shown as imported)
    ("migracoes", "ia_leituras", "INTEGER NOT NULL DEFAULT 0"),   # AI reads of pictures, PDFs and texts in one import (capped)
    ("migracoes", "ia_conferencias", "INTEGER NOT NULL DEFAULT 0"),  # checks of the counts in one import (capped)

    # pendências (app/pendencias.py)
    ("pendencias_marcas", "origem", "TEXT"),

    # contrato com o paciente (app/contrato.py)
    ("profile", "contrato_campos", "TEXT NOT NULL DEFAULT '{}'"),       # the model's own blanks (foro, reajuste...) and what the profile leaves empty
    ("profile", "contrato_auto", "INTEGER NOT NULL DEFAULT 0"),         # 1: the contract goes for acceptance along with each new patient
    ("profile", "contrato_versao", "INTEGER NOT NULL DEFAULT 1"),       # the model's number; moves on a change after one was sent
    ("patients", "contrato_texto", "TEXT NOT NULL DEFAULT ''"),         # a contract changed only for this patient; '': the model
    # the authenticator app (autenticador.py): the secret encrypted by the master key, the recovery codes as hashes
    ("users", "totp_segredo", "TEXT NOT NULL DEFAULT ''"),
    ("users", "totp_pendente", "TEXT NOT NULL DEFAULT ''"),             # read from the QR code, waiting for its first code
    ("users", "totp_desde", "TEXT"),
    ("users", "totp_passo", "INTEGER NOT NULL DEFAULT 0"),              # the last 30-second step used: each code opens one login
    ("users", "totp_recuperacao", "TEXT NOT NULL DEFAULT '[]'"),
    ("users", "totp_rec_usados", "TEXT NOT NULL DEFAULT '[]'"),        # hashes of the recovery codes already used: "já foi usado", not "não confere"
    # automatic WhatsApp (whatsapp.py): what a queued message needs for its template, and where it went
    ("outbox", "dados", "TEXT NOT NULL DEFAULT '{}'"),
    ("outbox", "wa_status", "TEXT NOT NULL DEFAULT ''"),               # '', enviando, enviado, entregue, lido, falhou, sem_autorizacao, vencido
    ("outbox", "wa_id", "TEXT"),
    ("outbox", "wa_erro", "TEXT NOT NULL DEFAULT ''"),
    ("outbox", "wa_em", "TEXT"),
    ("secretaria_propostas", "entrada", "TEXT NOT NULL DEFAULT '{}'"),
    ("secretaria_propostas", "previa", "TEXT NOT NULL DEFAULT ''"),
    ("patients", "wa_autorizado_em", "TEXT"),                          # the patient agreed to reminders by WhatsApp
    ("patients", "wa_autorizado_por", "TEXT NOT NULL DEFAULT ''"),     # paciente, convite or psicologo
    ("patients", "wa_saiu_em", "TEXT"),                                # turned them off (the portal or "SAIR")
    ("profile", "whatsapp_auto", "INTEGER NOT NULL DEFAULT 0"),
    # the agenda as a calendar subscription (calendario.py); the link's hash is in meta, never in the profile the screens read
    ("profile", "calendario_titulo", "TEXT NOT NULL DEFAULT 'iniciais'"),  # sessao | iniciais | nome: how a session is named there
    # nota fiscal de serviço (app/nfse.py): the company's data, Focus' company id, the certificate's expiry and the
    # company's tokens (encrypted by the master key); never the certificate or its password
    ("profile", "nfse", "TEXT NOT NULL DEFAULT '{}'"),
    # Pix automático pelo Asaas (app/asaas.py)
    ("profile", "asaas", "TEXT NOT NULL DEFAULT '{}'"),               # the connected account; its API key and webhook token encrypted
    ("charges", "asaas_id", "TEXT NOT NULL DEFAULT ''"),              # the charge's Asaas payment (pay_...)
    ("charges", "asaas_status", "TEXT NOT NULL DEFAULT ''"),          # as Asaas last said: PENDING, OVERDUE, RECEIVED, DELETED...
    ("charges", "pago_via", "TEXT NOT NULL DEFAULT ''"),              # 'asaas': the Pix automático confirmed it, nobody marked it
    ("charges", "informado_em", "TEXT"),                              # the patient said they paid; paid only once the psychologist confirms
    ("charges", "pela_sessao", "INTEGER NOT NULL DEFAULT 0"),         # called off together with its session: undoing that brings it back
    ("charges", "mantida", "INTEGER NOT NULL DEFAULT 0"),             # its session was called off too late and it stayed ("em cima da hora")
    ("charges", "credito", "INTEGER NOT NULL DEFAULT 0"),             # paid, its session called off: it goes to the next one booked
    # documentos do CFP (app/documentos.py)
    ("patients", "nome_social", "TEXT NOT NULL DEFAULT ''"),            # the name the documents use when there is one (Resolução CFP 06/2019)
    ("documentos", "extra", "TEXT NOT NULL DEFAULT '{}'"),              # {"equipe": [{nome, profissao, registro}]}: who else signs a team's report
    # questionário inicial (app/questionario_inicial.py)
    ("profile", "questionario_inicial", "TEXT NOT NULL DEFAULT ''"),    # {ativo, perguntas}: the consultório's first form; '': Navid's, on
    ("patients", "anamnese_perguntas", "TEXT NOT NULL DEFAULT ''"),     # [{chave, rotulo}]: the questions as the patient saw them
    # excluir paciente (app/exclusao.py): one with a history is archived (status 'arquivado'), kept until guardar_ate
    ("patients", "arquivado_em", "TEXT"),
    ("patients", "guardar_ate", "TEXT"),                                # YYYY-MM-DD: the last record plus 5 years (CFP 01/2009 and 06/2019)
    ("patients", "status_antes", "TEXT NOT NULL DEFAULT ''"),           # ativo or alta: where "Desarquivar" takes it back
    ("patients", "acesso_encerrado", "TEXT NOT NULL DEFAULT ''"),       # {email, senha}: the app's login that was closed, to say so at the door
    # medicina do trabalho: the professional registry of each member (CRM, CRFa, CRP, CREA) for the ASO, the reports and the eSocial
    ("colaboradores", "registro", "TEXT NOT NULL DEFAULT ''"),
    ("colaboradores", "registro_uf", "TEXT NOT NULL DEFAULT ''"),
    ("profile", "ramo", "TEXT NOT NULL DEFAULT ''"),                     # '' psicologia | medicina_trabalho: the words of the site and of the drafts
    ("exames_catalogo", "preparo", "TEXT"),                              # the worker's preparation (NULL: Navid's own text, normas.PREPARO)
    ("atendimentos", "aso_codigo", "TEXT NOT NULL DEFAULT ''"),          # the ASO's authenticity code: its QR opens /c/slug/aso/codigo
    ("atendimentos", "lembrete_em", "TEXT"),                             # when the reminder of the exam went to the worker
    ("atendimentos", "medico_pcmso", "TEXT NOT NULL DEFAULT '{}'"),      # the company's PCMSO physician on the day of the ASO
    ("sst_documentos", "folha_emitida", "TEXT NOT NULL DEFAULT ''"),
    ("atendimentos", "funcao", "TEXT NOT NULL DEFAULT '{}'"),            # {cbo, descricao} of the function on the day, for the ASO
    ("esocial_eventos", "retifica_id", "INTEGER"),                       # a rectification: the event already sent that it corrects
    ("profile", "oc_salas", "TEXT NOT NULL DEFAULT '[]'"),              # the rooms the call panel names
    ("profile", "oc_painel_token", "TEXT NOT NULL DEFAULT ''"),          # the TV's link (recepcao.py)
    ("profile", "oc_agenda", "TEXT NOT NULL DEFAULT '{}'"),              # the hours and places the companies book in the portal

]


def _retido_antigo(c: sqlite3.Connection) -> None:
    """The plans' payments made before charges.retido existed: what each plan withheld, at its rate on the day the
    column came (as financeiro.retencao counts it). From then on each payment keeps its own, whatever the rate becomes."""
    if not c.execute("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'convenios'").fetchone():
        return  # no plans yet, so no plan's payment either
    for r in c.execute("SELECT ch.id, ch.valor, ch.glosa, cv.retencao FROM charges ch JOIN convenios cv ON cv.id = ch.convenio_id "
                       "WHERE ch.pago_em IS NOT NULL AND cv.retencao > 0").fetchall():
        c.execute("UPDATE charges SET retido = ? WHERE id = ?", (round(max(0.0, r[1] - (r[2] or 0)) * r[3] / 100 + 0.0, 2), r[0]))


# a column filled once, in a file that already had rows when it came
PREENCHER = {("charges", "retido"): _retido_antigo}

# what SCHEMA and COLUNAS_NOVAS make of a file, written in it (PRAGMA user_version) once it is migrated: a change in
# either changes it, so every file is migrated once more. A migration written only as code (like _users_com_equipe)
# changes neither: raise MIGRACOES_EM_CODIGO with it, or the files already migrated never run it
MIGRACOES_EM_CODIGO = 4
VERSAO = zlib.crc32((SCHEMA + repr(COLUNAS_NOVAS) + str(MIGRACOES_EM_CODIGO)).encode()) & 0x7FFFFFFF or 1


def _users_com_equipe(c: sqlite3.Connection) -> None:
    """users was created with CHECK (papel IN ('psi', 'pac')): SQLite cannot change a CHECK, so the table is rebuilt
    with the same rows (the 12 steps of sqlite.org/lang_altertable.html). The foreign keys are off meanwhile, so the
    sessions that point at users are not deleted with the old table."""
    r = c.execute("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'users'").fetchone()
    if not r or "'equipe'" in r[0]:
        return
    c.execute("PRAGMA foreign_keys = OFF")
    try:
        c.execute("BEGIN IMMEDIATE")
        try:
            cols = [x[1] for x in c.execute("PRAGMA table_info(users)")]
            c.execute(r[0].replace("CREATE TABLE users", "CREATE TABLE users_novo", 1).replace("CREATE TABLE \"users\"", "CREATE TABLE users_novo", 1)
                      .replace("('psi', 'pac')", "('psi', 'pac', 'equipe')", 1))
            c.execute(f"INSERT INTO users_novo ({', '.join(cols)}) SELECT {', '.join(cols)} FROM users")
            c.execute("DROP TABLE users")
            c.execute("ALTER TABLE users_novo RENAME TO users")
            if c.execute("PRAGMA foreign_key_check").fetchone():
                raise sqlite3.IntegrityError("users: chaves estrangeiras quebradas na migração")
            c.execute("COMMIT")
        except BaseException:
            c.execute("ROLLBACK")
            raise
    finally:
        c.execute("PRAGMA foreign_keys = ON")


def _users_com_empresa(c: sqlite3.Connection) -> None:
    """users takes papel 'empresa' too (the client company's portal, app/portal_empresa.py): rebuilt with the same rows,
    as _users_com_equipe does."""
    r = c.execute("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'users'").fetchone()
    if not r or "'empresa'" in r[0] or "('psi', 'pac', 'equipe')" not in r[0]:
        return  # no CHECK on papel (a file of the first versions): 'empresa' already fits
    novo = re.sub(r"CREATE TABLE \"?users\"?", "CREATE TABLE users_novo", r[0], count=1).replace("('psi', 'pac', 'equipe')", "('psi', 'pac', 'equipe', 'empresa')", 1)
    if "'empresa'" not in novo:
        raise sqlite3.OperationalError("users: papel inesperado na migração")
    c.execute("PRAGMA foreign_keys = OFF")
    try:
        c.execute("BEGIN IMMEDIATE")
        try:
            cols = [x[1] for x in c.execute("PRAGMA table_info(users)")]
            c.execute(novo)
            c.execute(f"INSERT INTO users_novo ({', '.join(cols)}) SELECT {', '.join(cols)} FROM users")
            c.execute("DROP TABLE users")
            c.execute("ALTER TABLE users_novo RENAME TO users")
            if c.execute("PRAGMA foreign_key_check").fetchone():
                raise sqlite3.IntegrityError("users: chaves estrangeiras quebradas na migração")
            c.execute("COMMIT")
        except BaseException:
            c.execute("ROLLBACK")
            raise
    finally:
        c.execute("PRAGMA foreign_keys = ON")


def _notes_sem_reuso(c: sqlite3.Connection) -> None:
    """notes was created with a plain INTEGER PRIMARY KEY: a draft thrown away gave its id to the next evolution, and a
    tab still open on the old one wrote into it. Rebuilt with AUTOINCREMENT (ids never come back), the same rows and
    versions, as _users_com_equipe does; the indexes come back with SCHEMA."""
    r = c.execute("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'notes'").fetchone()
    if not r or "AUTOINCREMENT" in r[0].upper():
        return
    c.execute("PRAGMA foreign_keys = OFF")
    try:
        c.execute("BEGIN IMMEDIATE")
        try:
            # rows already orphaned elsewhere (a delete made with the keys off) are not this migration's: only new ones stop it
            antes = set(map(tuple, c.execute("PRAGMA foreign_key_check").fetchall()))
            cols = [x[1] for x in c.execute("PRAGMA table_info(notes)")]
            novo = re.sub(r"CREATE TABLE \"?notes\"?", "CREATE TABLE notes_novo", r[0], count=1)
            novo = re.sub(r"\bid INTEGER PRIMARY KEY\b", "id INTEGER PRIMARY KEY AUTOINCREMENT", novo, count=1)
            if "AUTOINCREMENT" not in novo:
                raise sqlite3.OperationalError("notes: chave primária inesperada na migração")
            c.execute(novo)
            c.execute(f"INSERT INTO notes_novo ({', '.join(cols)}) SELECT {', '.join(cols)} FROM notes")
            c.execute("DROP TABLE notes")
            c.execute("ALTER TABLE notes_novo RENAME TO notes")
            # drafts deleted before this ran had ids above the last row: the sequence starts well past them
            c.execute("DELETE FROM sqlite_sequence WHERE name IN ('notes', 'notes_novo')")
            c.execute("INSERT INTO sqlite_sequence (name, seq) SELECT 'notes', COALESCE(MAX(id), 0) + 1000 FROM notes")
            if set(map(tuple, c.execute("PRAGMA foreign_key_check").fetchall())) - antes:
                raise sqlite3.IntegrityError("notes: chaves estrangeiras quebradas na migração")
            c.execute("COMMIT")
        except BaseException:
            c.execute("ROLLBACK")
            raise
    finally:
        c.execute("PRAGMA foreign_keys = ON")


# "Pix de R$ 160." and nothing after the value; never the thousands' dot of "Pix de R$ 1.200 para a chave"
_PIX_SEM_CHAVE = re.compile(r"Pix de (R\$ \d[\d.]*(?:,\d\d)?)\.(?!\d)")


def _pix_sem_chave(c: sqlite3.Connection) -> None:
    """The charge messages written before a Pix without a key was left out (logic.pix_texto) said "Pix de R$ 160." with
    nowhere to pay. One nobody sent yet gets the consultório's key, or, without one, asks how the patient prefers to pay."""
    velhas = c.execute("SELECT id, texto FROM outbox WHERE origem = 'cobranca' AND enviada_em IS NULL AND texto LIKE '%Pix de R$%' "
                       "AND texto NOT LIKE '%para a chave%'").fetchall()
    if not velhas:
        return
    from .logic import SEM_PIX  # late: logic builds on this module
    r = c.execute("SELECT chave_pix FROM profile WHERE id = 1").fetchone()
    chave = (r[0] if r else "") or ""
    for o in velhas:
        novo = _PIX_SEM_CHAVE.sub(lambda m: f"Pix de {m[1]} para a chave {chave}." if chave else SEM_PIX, o[1])
        if novo != o[1]:
            c.execute("UPDATE outbox SET texto = ? WHERE id = ?", (novo, o[0]))


def _migrar(c: sqlite3.Connection) -> None:
    for tabela, coluna, tipo in COLUNAS_NOVAS:
        cols = [r[1] for r in c.execute(f"PRAGMA table_info({tabela})")]
        if cols and coluna not in cols:
            if (tabela, coluna) not in PREENCHER:
                c.execute(f"ALTER TABLE {tabela} ADD COLUMN {coluna} {tipo}")
                continue
            c.execute("SAVEPOINT coluna")  # the column and its first values come together, or not at all
            try:
                c.execute(f"ALTER TABLE {tabela} ADD COLUMN {coluna} {tipo}")
                PREENCHER[(tabela, coluna)](c)
            except BaseException:
                c.execute("ROLLBACK TO coluna")
                c.execute("RELEASE coluna")
                raise
            c.execute("RELEASE coluna")


def close() -> None:
    with _guarda:
        abertas = list(_conns.items())
        _conns.clear()
    for chave, c in abertas:
        with trava(chave):  # a request still using it finishes first
            c.close()


@contextmanager
def tx():
    """A write transaction: everything inside commits together or not at all."""
    with trava():
        c = connect()
        c.execute("BEGIN IMMEDIATE")
        try:
            yield c
        except BaseException:
            c.execute("ROLLBACK")
            raise
        else:
            c.execute("COMMIT")


def rows(sql: str, *args) -> list[dict]:
    with trava():
        return [dict(r) for r in connect().execute(sql, args).fetchall()]


def row(sql: str, *args) -> dict | None:
    with trava():
        r = connect().execute(sql, args).fetchone()
        return dict(r) if r else None


def value(sql: str, *args):
    with trava():
        r = connect().execute(sql, args).fetchone()
        return r[0] if r else None


# the consultório's time zone, whatever the server's own: Brasília unless DIVA_TZ says otherwise
TZ = ZoneInfo(os.environ.get("DIVA_TZ", "America/Sao_Paulo"))


def now(seconds: bool = False) -> datetime:
    """The consultório's clock, in its own time zone, to the minute. DIVA_NOW fixes it (tests)."""
    fixed = os.environ.get("DIVA_NOW")
    if fixed:
        return datetime.fromisoformat(fixed)
    t = datetime.now(TZ).replace(tzinfo=None, microsecond=0)
    return t if seconds else t.replace(second=0)


def so_no_brasil() -> bool:
    """NAVID_DADOS_NO_BRASIL=1: nothing of a patient leaves the country through Navid. The AI that reads patients' data
    (ia.CLINICOS: Claude runs abroad) and the browser's transcription (the sound goes to Google or Microsoft) stay off."""
    return os.environ.get("NAVID_DADOS_NO_BRASIL") == "1"


def iso(d: datetime) -> str:
    return d.replace(microsecond=0).isoformat(timespec="minutes")


# who is doing what this request does (auth.gate sets it): {user_id, nome, papel, ip}. A member of the team's changes
# go to the activity under their own name, and every change by a person goes to the history (equipe.py)
quem: contextvars.ContextVar[dict | None] = contextvars.ContextVar("navid_quem", default=None)


def log(c: sqlite3.Connection, tipo: str, autor: str, texto: str, quando: datetime | None = None) -> None:
    """The day's record: tipo is auto (the platform), psi (the psychologist), equipe (a member of the team, by name)
    or pac (a patient)."""
    q = quem.get()
    if q and tipo == "psi" and q["papel"] == "equipe":
        tipo, autor = "equipe", q["nome"]
    c.execute("INSERT INTO activity (quando, tipo, autor, texto) VALUES (?, ?, ?, ?)",
              (iso(quando or now()), tipo, autor, texto))
    if q and tipo in ("psi", "equipe") and q["papel"] in ("psi", "equipe"):
        q["registrado"] = True  # auth.gate: this request is in the history already
        c.execute("INSERT INTO historico (quando, user_id, nome, papel, acao, texto, ip) VALUES (?, ?, ?, ?, 'alteracao', ?, ?)",
                  (now(seconds=True).isoformat(timespec="seconds"), q["user_id"], q["nome"], q["papel"], texto, q.get("ip", "")))


def dumps(v) -> str:
    """JSON for a TEXT column, accents kept as they are."""
    return json.dumps(v, ensure_ascii=False, separators=(",", ":"))


def loads(s: str | None, default):
    try:
        return json.loads(s) if s else default
    except ValueError:
        return default
