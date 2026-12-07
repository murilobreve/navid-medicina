"""Bringing a consultório's data from somewhere else: spreadsheets, exports, pages, photos. Files are read here,
the AI only maps columns to Navid's fields from headers and a masked sample, and the import is applied by code, all
at once, with a way to undo it.

The steps, each one its own request (the screen shows each as it happens):
1. Enviar: each file is one POST (base64 in JSON), read at once by app/migracao_ler.py and kept encrypted (with what
   was read from it) until the import ends, or 30 days.
2. Ler: every table gets a map from a dictionary of column titles and the kind of values in each column. Contacts and
   calendars have a map of their own. What stays in doubt can go to the AI: one request per import, with titles,
   column statistics and up to 8 masked rows (initials for names, other digits in CPFs and phones, e-mails cut, long
   texts replaced by their size). Pictures, PDFs and loose text have no reader of their own: the AI reads them, one
   request per file. Each import spends at most one of the AI requests a consultório has (the first is free); the
   other calls of the same import only cost (app/creditos.py: `migracao_extra`). A small, optional check by a cheaper
   model sees counts only, never a name.
3. Conferir: the map applied to every row by code: dates, money, phones, CPFs read and checked, patients found by
   CPF, phone or name, duplicates told apart, and every problem pointed at its line. The map, the formats, the
   answers to the questions and the options can change here, and the preview is worked out again, without the AI.
4. Importar: one transaction, all or nothing. Every row created or completed goes to migracao_itens with what was
   written, so "Desfazer" (for 30 days) removes what was created and gives back what was completed, keeping anything
   changed by hand since.

Nothing an import brings sends a message by itself: old open charges are not collected, patients without sessions
for weeks are not followed up, and reminders of the coming sessions go out only if the psychologist wants."""

import base64
import binascii
import calendar
import hashlib
import json
import re
import secrets
import zlib
from datetime import date, datetime, time, timedelta

from fastapi import APIRouter, Body, HTTPException
from fastapi.responses import JSONResponse, Response

from . import auth, central, custos, db, financeiro, ia, imagem, migracao_ler as L, personalizar, transcricao
from .db import iso, log

router = APIRouter(prefix="/api")

MAX_ARQUIVOS = 20
MAX_ARQUIVO = 10 * 1024 * 1024
MAX_TOTAL = 40 * 1024 * 1024
MAX_CORPO = 14 * 1024 * 1024 + 64 * 1024   # a 10 MB file in base64, and its name
ENVIO = re.compile(r"/api/migracoes/\d+/arquivos")
DIAS = 30                    # files of an unfinished import, and the time to undo one
# What one AI request of import buys (the first call spends it; the others of the same import only cost, as
# migracao_extra): attempts are counted when they reach the model, and taking a file out gives none back.
MAX_MAPAS_IA = 3             # the AI maps the columns of one import at most this many times
MAX_LEITURAS_IA = MAX_ARQUIVOS   # pictures, PDFs and loose texts it reads (the same file sent again comes back read, free)
MAX_TABELAS_IA = 15          # tables in doubt sent in one map request
MAX_CONFERENCIAS = 5         # checks of the counts per import (the same counts are never checked twice)
MAX_CONFERENCIAS_DIA = 20    # and per consultório per day, whatever the imports
MAX_SESSOES = 20_000         # sessions one import brings (a calendar's repeats included): years of a full agenda
MAX_PERGUNTAS = 5
MODELO_CONFERENCIA = "claude-haiku-5-5"
JANELA_PASSADO = 26          # weeks of a calendar's repeating sessions brought from the past
JANELA_FUTURO = 12           # and into the future

ENTIDADES = {"pacientes": "Pacientes", "sessoes": "Agenda", "cobrancas": "Cobranças e pagamentos", "custos": "Custos",
             "entradas": "Entradas", "caixa": "Livro-caixa (entradas e saídas)", "convenios": "Convênios", "evolucoes": "Evoluções",
             "lista_espera": "Lista de espera", "eventos": "Eventos da agenda", "ignorar": "Deixar de fora"}
CARTOES = [("pacientes", "Pacientes"), ("sessoes", "Agenda"), ("cobrancas", "Cobranças e pagamentos"), ("custos", "Custos"),
           ("entradas", "Entradas"), ("convenios", "Convênios"), ("evolucoes", "Evoluções"), ("lista_espera", "Lista de espera"),
           ("eventos", "Eventos"), ("fotos", "Fotos")]


def C(chave, rotulo, tipo, *sinonimos):
    return (chave, rotulo, tipo, sinonimos)


# each entity's fields: (key, label, kind, column titles that mean it)
CAMPOS: dict[str, list[tuple]] = {
    "pacientes": [
        C("nome", "Nome", "nome", "nome", "nome completo", "paciente", "nome do paciente", "nome paciente", "cliente", "nome do cliente", "nome cliente", "nome social", "pessoa"),
        C("telefone", "Celular (WhatsApp)", "telefone", "telefone", "celular", "whatsapp", "whats", "zap", "fone", "tel", "cel", "telefone celular", "celular whatsapp", "contato", "telefone 1", "celular 1", "telefone principal", "mobile", "phone"),
        C("email", "E-mail", "email", "email", "e mail", "mail", "correio eletronico", "endereco de email", "endereco eletronico"),
        C("cpf", "CPF", "cpf", "cpf", "cpf do paciente", "cpf paciente", "documento", "n cpf", "numero do cpf"),
        C("nascimento", "Nascimento", "data", "nascimento", "data de nascimento", "data nascimento", "dt nasc", "dt nascimento", "data nasc", "nasc", "aniversario", "dn", "birthday"),
        C("genero", "Gênero", "genero", "genero", "sexo", "identidade de genero"),
        C("profissao", "Profissão", "texto", "profissao", "ocupacao", "trabalho"),
        C("endereco", "Endereço", "texto", "endereco", "rua", "logradouro", "endereco completo", "endereco residencial"),
        C("numero", "Número", "texto", "numero", "n", "no", "num", "nro"),
        C("complemento", "Complemento", "texto", "complemento", "compl", "apto", "apartamento"),
        C("bairro", "Bairro", "texto", "bairro"),
        C("cep", "CEP", "cep", "cep"),
        C("cidade", "Cidade", "texto", "cidade", "municipio"),
        C("uf", "Estado (UF)", "uf", "uf", "estado"),
        C("valor", "Valor da sessão", "dinheiro", "valor", "valor da sessao", "valor sessao", "preco", "honorario", "honorarios", "valor consulta", "valor por sessao"),
        C("frequencia", "Frequência", "frequencia", "frequencia", "periodicidade"),
        C("status", "Situação", "status_paciente", "status", "situacao", "ativo", "em atendimento", "situacao do paciente"),
        C("desde", "Em atendimento desde", "data", "desde", "inicio", "data de inicio", "inicio do atendimento", "primeira sessao", "data de entrada", "cadastrado em", "data do cadastro", "data cadastro", "entrada"),
        C("demanda", "Queixa ou motivo", "texto_longo", "demanda", "queixa", "queixa principal", "motivo", "motivo da consulta", "motivo do atendimento"),
        C("observacoes", "Observações", "texto_longo", "observacoes", "observacao", "obs", "notas", "anotacoes", "comentarios"),
        C("convenio", "Convênio", "texto", "convenio", "plano", "plano de saude", "operadora"),
        C("responsavel_nome", "Responsável financeiro", "nome", "responsavel", "nome do responsavel", "responsavel financeiro", "pagador"),
        C("responsavel_cpf", "CPF do responsável", "cpf", "cpf do responsavel", "cpf responsavel"),
        C("emergencia_nome", "Contato de emergência", "nome", "contato de emergencia", "emergencia", "nome emergencia"),
        C("emergencia_telefone", "Telefone de emergência", "telefone", "telefone de emergencia", "telefone emergencia", "celular emergencia"),
    ],
    "sessoes": [
        C("paciente", "Paciente", "nome", "paciente", "nome", "nome do paciente", "nome paciente", "cliente", "nome do cliente", "titulo", "assunto",
          "cliente atendido", "paciente atendido"),
        C("cpf", "CPF do paciente", "cpf", "cpf", "cpf do paciente"),
        C("telefone", "Celular do paciente", "telefone", "telefone", "celular", "whatsapp", "fone"),
        C("data", "Data", "data", "data", "dia", "data da sessao", "data sessao", "data do atendimento", "data atendimento", "data da consulta", "data consulta", "dt", "date", "data agendamento",
          "dt atend", "dt atendimento", "dt sessao", "dt consulta", "dt agend", "dt agendamento", "data atend"),
        C("hora", "Hora", "hora", "hora", "horario", "hora inicio", "hora de inicio", "inicio", "hora da sessao", "hr", "time", "horario inicio", "hr inicio", "hora atend"),
        C("inicio", "Data e hora", "data_hora", "inicio", "data e hora", "data hora", "quando", "agendamento", "start"),
        C("fim", "Término", "hora", "fim", "termino", "hora fim", "hora final", "ate", "end"),
        C("duracao", "Duração (minutos)", "inteiro", "duracao", "minutos", "tempo", "duracao min"),
        C("status", "Situação", "status_sessao", "status", "situacao", "presenca", "compareceu", "estado", "situacao da sessao", "sit", "st"),
        C("valor", "Valor", "dinheiro", "valor", "preco", "honorario", "valor da sessao", "valor sessao", "valor cobrado", "valor r", "vlr", "vl", "vlr sessao"),
        C("pago", "Pago?", "sim_nao", "pago", "pagamento", "quitado", "pagou", "status pagamento", "situacao pagamento", "status do pagamento", "recebido"),
        C("pago_em", "Pago em", "data", "pago em", "data pagamento", "data do pagamento", "dt pagamento", "recebido em", "pagamento"),
        C("forma", "Forma de pagamento", "forma", "forma de pagamento", "forma pagamento", "meio de pagamento", "pagamento via", "forma", "pagamento"),
        C("convenio", "Convênio", "texto", "convenio", "plano", "operadora"),
        C("observacoes", "Observações", "texto_longo", "observacoes", "observacao", "obs", "anotacao", "descricao", "notas", "comentario", "comentarios"),
        C("local", "Local", "texto", "local", "sala"),
        C("dia_todo", "Dia inteiro", "sim_nao", "dia inteiro"),
        C("repete", "Repete", "repete", "repete", "repeticao", "recorrencia"),
        C("repete_ate", "Repete até", "data", "repete ate"),
        C("vezes", "Vezes", "inteiro", "vezes"),
        C("dias_semana", "Dias da semana", "texto", "dias da semana"),
        C("excecoes", "Exceções", "texto", "excecoes"),
    ],
    "cobrancas": [
        C("paciente", "Paciente", "nome", "paciente", "nome", "nome do paciente", "cliente", "pagador", "nome do cliente"),
        C("cpf", "CPF do paciente", "cpf", "cpf", "cpf do paciente"),
        C("telefone", "Celular do paciente", "telefone", "telefone", "celular"),
        C("descricao", "Descrição", "texto", "descricao", "referente a", "referente", "historico", "servico", "item"),
        C("valor", "Valor", "dinheiro", "valor", "valor pago", "valor recebido", "preco", "quantia", "montante", "total", "valor r", "valor cobrado", "vlr", "vl", "vlr pago"),
        C("vencimento", "Vencimento", "data", "vencimento", "data de vencimento", "venc", "data", "dia", "data da sessao", "competencia", "referencia"),
        C("pago", "Pago?", "sim_nao", "pago", "quitado", "pagou", "recebido"),
        C("pago_em", "Pago em", "data", "pago em", "data pagamento", "data do pagamento", "dt pagamento", "recebido em", "data de recebimento", "data recebimento", "pagamento"),
        C("forma", "Forma de pagamento", "forma", "forma de pagamento", "forma pagamento", "meio de pagamento", "forma"),
        C("status", "Situação", "status_cobranca", "status", "situacao"),
    ],
    "custos": [
        C("descricao", "Descrição", "texto", "descricao", "despesa", "custo", "gasto", "item", "historico", "nome", "conta", "o que"),
        C("categoria", "Categoria", "categoria_custo", "categoria", "tipo", "tipo de despesa", "classificacao", "grupo", "plano de contas"),
        C("valor", "Valor", "dinheiro", "valor", "valor pago", "preco", "quantia", "total", "valor r", "vlr", "vl"),
        C("data", "Data", "data", "data", "vencimento", "data de vencimento", "dia", "data do pagamento", "pago em", "data pagamento", "competencia"),
        C("recorrente", "Todo mês?", "recorrente", "recorrente", "recorrencia", "fixo", "fixa", "mensal", "frequencia", "periodicidade", "todo mes"),
        C("pago", "Pago?", "sim_nao", "pago", "paga", "quitado", "situacao", "status"),
        C("dedutivel", "Dedutível?", "sim_nao", "dedutivel", "livro caixa", "deduz"),
        C("fornecedor", "Fornecedor", "texto", "fornecedor", "favorecido", "empresa", "pago a"),
    ],
    "entradas": [
        C("descricao", "Descrição", "texto", "descricao", "historico", "referente a", "origem", "item"),
        C("valor", "Valor", "dinheiro", "valor", "valor recebido", "quantia", "total", "valor bruto", "valor r", "valor liquido", "vlr", "vl"),
        C("data", "Data", "data", "data", "data de recebimento", "recebido em", "data do credito", "competencia", "dia"),
        C("recebido", "Recebido?", "sim_nao", "recebido", "pago", "situacao", "status"),
        C("pagador", "Quem pagou", "texto", "pagador", "quem pagou", "fonte", "empresa", "cliente", "tomador"),
        C("pagador_doc", "CPF ou CNPJ de quem pagou", "doc", "cnpj", "cpf cnpj", "documento", "cpf do pagador", "cnpj do pagador"),
        C("convenio", "Convênio", "texto", "convenio", "plano", "operadora"),
        C("paciente", "Paciente", "nome", "paciente", "nome do paciente"),
        C("categoria", "Categoria", "texto", "categoria", "tipo", "classificacao"),
        C("retido", "Imposto retido", "dinheiro", "retido", "imposto retido", "retencao", "irrf", "iss retido"),
    ],
    "caixa": [
        C("data", "Data", "data", "data", "dia", "data do lancamento", "data lancamento"),
        C("descricao", "Descrição", "texto", "descricao", "historico", "lancamento", "item"),
        C("entrada", "Entrada", "dinheiro", "entrada", "entradas", "receita", "receitas", "credito", "creditos", "recebimento", "valor entrada"),
        C("saida", "Saída", "dinheiro", "saida", "saidas", "despesa", "despesas", "debito", "debitos", "pagamento", "valor saida"),
        C("valor", "Valor", "dinheiro", "valor", "valor r", "quantia", "vlr", "vl"),
        C("tipo", "Entrada ou saída", "tipo_caixa", "tipo", "natureza", "entrada saida", "e s", "d c", "operacao"),
        C("categoria", "Categoria", "texto", "categoria", "classificacao", "plano de contas", "grupo"),
        C("paciente", "Paciente", "nome", "paciente"),
    ],
    "convenios": [
        C("nome", "Nome do convênio", "texto", "convenio", "nome", "nome do convenio", "operadora", "plano", "plano de saude"),
        C("registro_ans", "Registro na ANS", "texto", "ans", "registro ans", "registro na ans", "codigo ans"),
        C("cnpj", "CNPJ", "doc", "cnpj"),
        C("valor_sessao", "Valor por sessão", "dinheiro", "valor", "valor por sessao", "valor da sessao", "valor sessao", "repasse", "honorario"),
        C("prazo_dias", "Prazo para pagar (dias)", "inteiro", "prazo", "prazo de pagamento", "prazo dias", "dias para pagamento"),
        C("retencao", "Retenção (%)", "numero", "retencao", "imposto retido", "percentual retido"),
        C("observacao", "Observações", "texto_longo", "observacoes", "obs", "observacao"),
    ],
    "evolucoes": [
        C("paciente", "Paciente", "nome", "paciente", "nome", "nome do paciente", "cliente"),
        C("cpf", "CPF do paciente", "cpf", "cpf"),
        C("data", "Data", "data", "data", "dia", "data da sessao", "data do atendimento", "data atendimento", "data da evolucao"),
        C("texto", "Evolução", "texto_longo", "evolucao", "evolucoes", "texto", "anotacao", "anotacoes", "registro", "relato", "nota", "notas", "prontuario", "descricao", "observacoes", "resumo da sessao"),
    ],
    "lista_espera": [
        C("nome", "Nome", "nome", "nome", "nome completo", "interessado", "pessoa", "paciente"),
        C("telefone", "Celular (WhatsApp)", "telefone", "telefone", "celular", "whatsapp", "fone", "contato"),
        C("preferencia", "Horário que prefere", "texto", "preferencia", "horario", "horario preferido", "disponibilidade", "periodo", "turno", "melhor horario"),
        C("mensagem", "Observações", "texto_longo", "mensagem", "observacoes", "obs", "motivo", "demanda", "queixa"),
        C("data", "Entrou na lista em", "data", "data", "data de entrada", "entrou em", "desde", "data do contato"),
    ],
    "eventos": [
        C("titulo", "Título", "texto", "titulo", "evento", "compromisso", "assunto", "descricao", "nome"),
        C("data", "Data", "data", "data", "dia"),
        C("hora", "Hora", "hora", "hora", "horario", "hora inicio", "inicio"),
        C("inicio", "Data e hora", "data_hora", "inicio", "data e hora", "quando", "start"),
        C("fim", "Término", "hora", "fim", "termino", "hora fim", "ate", "end"),
        C("dia_todo", "Dia inteiro", "sim_nao", "dia inteiro", "dia todo"),
        C("local", "Local", "texto", "local", "endereco", "onde"),
        C("notas", "Notas", "texto_longo", "notas", "observacoes", "obs", "detalhes"),
        C("repete", "Repete", "repete", "repete", "repeticao", "recorrencia"),
        C("repete_ate", "Repete até", "data", "repete ate"),
    ],
}
TIPOS_CAMPO = {e: {c[0]: c[2] for c in cs} for e, cs in CAMPOS.items()}
ROTULOS_CAMPO = {e: {c[0]: c[1] for c in cs} for e, cs in CAMPOS.items()}

# the values a field can take, for the kinds with a closed list
VALORES = {
    "status_paciente": {"ativo": "Em atendimento", "alta": "Alta"},
    "status_sessao": {"realizada": "Realizada", "faltou": "Faltou", "cancelada": "Desmarcada", "agendada": "A confirmar", "confirmada": "Confirmada"},
    "status_cobranca": {"pago": "Paga", "aberto": "Em aberto", "cancelada": "Cancelada"},
    "sim_nao": {"sim": "Sim", "nao": "Não"},
    "recorrente": {"sim": "Todo mês", "nao": "Só uma vez"},
    "frequencia": {"semanal": "Semanal", "quinzenal": "Quinzenal", "mensal": "Mensal"},
    "forma": {"pix": "Pix", "dinheiro": "Dinheiro", "debito": "Cartão de débito", "credito": "Cartão de crédito", "transferencia": "Transferência ou boleto", "convenio": "Convênio"},
    "genero": {"Feminino": "Feminino", "Masculino": "Masculino", "Não binário": "Não binário", "Outro": "Outro", "Prefere não informar": "Prefere não informar"},
    "tipo_caixa": {"entrada": "Entrada", "saida": "Saída"},
    "repete": {"semanal": "Toda semana", "quinzenal": "A cada 15 dias", "mensal": "Todo mês"},
    "categoria_custo": {k: n for _, k, n, _, _ in custos.CATEGORIAS},
}
FORMATOS = {
    "data": [("", "Automático (dia/mês/ano)"), ("DD/MM/AAAA", "Dia/mês/ano"), ("MM/DD/AAAA", "Mês/dia/ano"), ("AAAA-MM-DD", "Ano-mês-dia")],
    "data_hora": [("", "Automático (dia/mês/ano)"), ("DD/MM/AAAA", "Dia/mês/ano"), ("MM/DD/AAAA", "Mês/dia/ano"), ("AAAA-MM-DD", "Ano-mês-dia")],
    "dinheiro": [("", "Automático"), ("virgula", "Reais com vírgula (1.234,56)"), ("ponto", "Reais com ponto (1,234.56)"), ("centavos", "Em centavos (123456)")],
}
# what the columns of a contact list or a calendar always are: no guessing, no AI
FIXOS = {
    "vcf": ("pacientes", {"Nome": "nome", "Celular": "telefone", "E-mail": "email", "Nascimento": "nascimento", "Endereço": "endereco",
                          "Cidade": "cidade", "UF": "uf", "CEP": "cep", "Observações": "observacoes"}),
    "ics": ("sessoes", {"Título": "paciente", "Início": "inicio", "Fim": "fim", "Dia inteiro": "dia_todo", "Repete": "repete", "Repete até": "repete_ate",
                        "Vezes": "vezes", "Dias da semana": "dias_semana", "Exceções": "excecoes", "Local": "local", "Descrição": "observacoes", "Situação": "status"}),
}
# words in a file or sheet name that tell what it holds
DICAS = {
    "pacientes": ("paciente", "pacientes", "clientes", "cliente", "cadastro", "cadastros", "contatos"),
    "sessoes": ("agenda", "sessoes", "sessao", "atendimentos", "consultas", "agendamentos", "horarios", "calendario"),
    "cobrancas": ("pagamentos", "cobrancas", "mensalidades", "a receber", "contas a receber", "recebimentos"),
    "custos": ("custos", "despesas", "gastos", "contas a pagar", "saidas"),
    "entradas": ("entradas", "receitas", "repasses", "notas fiscais"),
    "caixa": ("caixa", "livro caixa", "fluxo de caixa", "extrato", "financeiro"),
    "convenios": ("convenios", "convenio", "planos", "operadoras"),
    "evolucoes": ("evolucoes", "evolucao", "prontuario", "prontuarios", "anotacoes", "registros"),
    "lista_espera": ("espera", "lista de espera", "fila", "interessados"),
    "eventos": ("eventos", "compromissos"),
}
# what makes a table one thing or another: the fields it must have (one of each group) and the ones that confirm it
ASSINATURA = {
    "pacientes": ([("nome",)], {"telefone": 1, "email": 1, "cpf": 1.5, "nascimento": 1.5, "endereco": 1, "genero": 1, "profissao": 1, "responsavel_nome": 1, "demanda": 1, "status": 0.5, "convenio": 0.5}),
    "sessoes": ([("paciente", "cpf", "telefone"), ("data", "inicio")], {"hora": 2, "inicio": 2, "status": 1, "duracao": 1, "fim": 1, "valor": 0.5, "pago": 0.5}),
    "cobrancas": ([("paciente", "cpf"), ("valor",)], {"vencimento": 1.5, "pago": 1, "pago_em": 1.5, "status": 0.5, "forma": 1, "descricao": 0.5}),
    "custos": ([("descricao", "categoria", "fornecedor"), ("valor",)], {"categoria": 1.5, "recorrente": 2, "data": 0.5, "pago": 0.5, "fornecedor": 1, "dedutivel": 1.5}),
    "entradas": ([("valor",), ("data",)], {"pagador": 2, "pagador_doc": 2, "convenio": 1, "descricao": 0.5, "retido": 2, "recebido": 0.5}),
    "caixa": ([("entrada", "valor"), ("saida", "tipo")], {"data": 0.5, "descricao": 0.5, "categoria": 0.5}),
    "convenios": ([("nome",), ("registro_ans", "cnpj", "valor_sessao", "prazo_dias", "retencao")], {"registro_ans": 2, "cnpj": 1, "prazo_dias": 1, "retencao": 1}),
    "evolucoes": ([("paciente", "cpf"), ("texto",)], {"data": 1.5}),
    "lista_espera": ([("nome",)], {"preferencia": 2, "telefone": 0.5, "mensagem": 0.5, "data": 0.5}),
    "eventos": ([("titulo",), ("data", "inicio")], {"hora": 1, "local": 1, "fim": 0.5}),
}
# the kinds of values each field kind accepts (from app/migracao_ler.py's column statistics)
COMPATIVEL = {
    "nome": {"nome", "texto", "categoria"}, "texto": {"texto", "nome", "categoria", "numero", "booleano", "texto_longo"},
    "texto_longo": {"texto_longo", "texto", "nome", "categoria"}, "telefone": {"telefone", "numero", "texto"}, "email": {"email"},
    "cpf": {"cpf", "numero", "texto"}, "doc": {"cpf", "numero", "texto"}, "data": {"data", "data_hora", "numero", "texto"},
    "data_hora": {"data_hora", "data", "texto"}, "hora": {"hora", "numero", "data_hora", "texto"}, "dinheiro": {"dinheiro", "numero", "texto"},
    "inteiro": {"numero", "texto"}, "numero": {"numero", "dinheiro", "texto"}, "cep": {"numero", "texto"}, "uf": {"texto", "categoria"},
}
FORTES = {"email", "cpf", "telefone", "data", "data_hora", "hora", "dinheiro"}
IDS = {"id", "codigo", "cod", "uid", "n", "no", "numero", "registro", "matricula", "seq", "item", "linha", "saldo", "saldo acumulado", "total acumulado",
       "criado por", "alterado por", "usuario", "ultima alteracao", "atualizado em", "criado em"}


def _compat(tipo_campo: str, tipo_coluna: str) -> float:
    if tipo_coluna == "vazio":
        return -0.2
    aceita = COMPATIVEL.get(tipo_campo, {"categoria", "booleano", "texto", "numero"})
    if tipo_coluna in aceita:
        return 0.3 if tipo_coluna in FORTES or tipo_coluna == tipo_campo else 0.1
    return -0.6 if tipo_coluna in FORTES else -0.2


_EXATOS: dict[str, set[tuple[str, str]]] = {}
for _e, _cs in CAMPOS.items():
    for _k, _, _, _sins in _cs:
        for _s in _sins:
            _EXATOS.setdefault(_s, set()).add((_e, _k))
L.TITULOS_CONHECIDOS.update(_EXATOS)


# ------------------------------------------------------------------ the map from column titles, without the AI
def _pontos_titulo(titulo: str, entidade: str, campo: str, sinonimos: tuple) -> float:
    t = L.norm(titulo)
    if not t:
        return 0.0
    if t in sinonimos:
        return 1.0
    if "." in titulo and L.norm(titulo.rsplit(".", 1)[1]) in sinonimos:
        return 0.95  # a nested field of an export (endereco.cidade, contato.email): its last part names it
    palavras = f" {t} "
    melhor = 0.0
    for s in sinonimos:
        if len(s) >= 3 and f" {s} " in palavras:
            melhor = max(melhor, 0.55 + min(len(s), 20) / 100)
    # a title that is exactly some other entity's field ("data de nascimento") is not a loose match here ("data")
    if melhor and t in _EXATOS and not any(e == entidade for e, _ in _EXATOS[t]):
        melhor = min(melhor, 0.3)
    return melhor


def casar(t: dict, estat: list[dict], entidade: str) -> tuple[list[dict], float, list[str]]:
    """Each column to a field of this entity: (map of the columns, points, required fields missing)."""
    cands = []
    for j, col in enumerate(t["colunas"]):
        tipo_col = estat[j]["tipo"] if j < len(estat) else "texto"
        for chave, _, tipo, sins in CAMPOS[entidade]:
            p = _pontos_titulo(col, entidade, chave, sins)
            if p:
                p += _compat(tipo, tipo_col)
            elif tipo_col in ("email", "cpf", "telefone") and tipo == tipo_col:
                p = 0.55
            elif tipo_col == "nome" and tipo == "nome":
                p = 0.5
            elif tipo_col == "data_hora" and tipo == "data_hora":
                p = 0.5
            elif tipo_col == "texto_longo" and tipo == "texto_longo" and chave in ("texto", "demanda", "observacoes", "mensagem", "notas"):
                p = 0.45 if chave in ("texto", "observacoes", "mensagem", "notas") else 0.4
            if p >= 0.5:
                cands.append((p, j, chave))
    cands.sort(key=lambda x: (-x[0], x[1]))
    usado_col, usado_campo, escolha = set(), set(), {}
    for p, j, chave in cands:
        if j in usado_col or chave in usado_campo:
            continue
        usado_col.add(j)
        usado_campo.add(chave)
        escolha[j] = (chave, p)
    _pelos_valores(t, entidade, escolha, usado_campo)
    colunas = [{"coluna": col, "campo": escolha[j][0] if j in escolha else "", "formato": ""} for j, col in enumerate(t["colunas"])]
    obrig, bonus = ASSINATURA[entidade]
    faltam = [g[0] for g in obrig if not any(c in usado_campo for c in g)]
    pontos = sum(p for _, p in escolha.values()) + sum(v for k, v in bonus.items() if k in usado_campo)
    if entidade == "pacientes" and ({"data", "hora"} & {c for c in usado_campo}):
        pontos -= 2
    return colunas, pontos, faltam


def _reconhecidos(t: dict, j: int, tipo: str) -> float:
    vals = _distintos(t, j)[:30]
    return sum(1 for v in vals if valor_padrao(tipo, v) is not None) / len(vals) if vals else 0.0


def _pelos_valores(t: dict, entidade: str, escolha: dict, usado_campo: set) -> None:
    """A column with a closed list whose values say it is another field of the same entity moves there: "Tipo" with
    Fixa and Variável is whether the cost repeats, not its category."""
    enums = [(k, tipo) for k, _, tipo, _ in CAMPOS[entidade] if tipo in VALORES and tipo != "genero"]
    for j, (chave, p) in list(escolha.items()):
        tipo = TIPOS_CAMPO[entidade][chave]
        if tipo not in VALORES or _reconhecidos(t, j, tipo) >= 0.3:
            continue
        for outro, tipo2 in enums:
            if outro not in usado_campo and _reconhecidos(t, j, tipo2) >= 0.8:
                usado_campo.discard(chave)
                usado_campo.add(outro)
                escolha[j] = (outro, p)
                break


def _dica(nomes: str) -> str | None:
    n = f" {L.norm(nomes)} "
    melhor = None
    for e, palavras in DICAS.items():
        for w in palavras:
            if f" {w} " in n and (melhor is None or len(w) > melhor[1]):
                melhor = (e, len(w))
    return melhor[0] if melhor else None


def mapear(t: dict, estat: list[dict], nome_arquivo: str) -> dict:
    """The best map for a table without the AI, and why it may still be in doubt."""
    if t["tipo"] in FIXOS:
        ent, fixo = FIXOS[t["tipo"]]
        return {"entidade": ent, "confianca": 1.0, "origem": "fixo", "colunas": [{"coluna": c, "campo": fixo.get(c, ""), "formato": ""} for c in t["colunas"]],
                "valores": {}, "liga_paciente_por": "Título" if t["tipo"] == "ics" else "", "observacoes": "", "duvidas": [],
                "sem_paciente": "evento" if t["tipo"] == "ics" else "criar"}
    if t["tipo"] == "texto":
        return {"entidade": "ignorar", "confianca": 0.0, "origem": "texto", "colunas": [{"coluna": c, "campo": "", "formato": ""} for c in t["colunas"]],
                "valores": {}, "liga_paciente_por": "", "observacoes": "", "duvidas": ["Texto solto: a IA lê e organiza."], "sem_paciente": "criar"}
    dica = _dica(f"{nome_arquivo} {t['nome']}")
    resultados = []
    for e in CAMPOS:
        colunas, pontos, faltam = casar(t, estat, e)
        if dica == e:
            pontos += 3
        if faltam:
            pontos *= 0.3
        resultados.append((pontos, e, colunas, faltam))
    resultados.sort(key=lambda r: -r[0])
    pontos, ent, colunas, faltam = resultados[0]
    segundo = resultados[1][0] if len(resultados) > 1 else 0
    if pontos < 1:
        ent, faltam = "ignorar", []
    elif ent in ("entradas", "custos", "cobrancas") and _sinais_mistos(t, colunas):
        # money in and out in one signed column (a bank statement, a cash book): the sign says which is which
        colunas2, pontos2, _ = casar(t, estat, "caixa")
        usados2 = {c["campo"] for c in colunas2 if c["campo"]}
        if {"valor", "data"} <= usados2:
            ent, colunas, faltam, segundo = "caixa", colunas2, [], min(segundo, pontos)
    confianca = 0.9 if not faltam and pontos >= 1.5 * max(segundo, 0.1) else 0.7 if not faltam and pontos > segundo else 0.4
    mapa = {"entidade": ent, "confianca": confianca, "origem": "sinonimos", "colunas": colunas, "valores": {}, "liga_paciente_por": "",
            "observacoes": "", "duvidas": [], "sem_paciente": "criar"}
    # titles like "col1": the columns were recognized by what is in them (an e-mail, a CPF), and the screen says so
    sins = {k: s for k, _, _, s in CAMPOS.get(ent, [])}
    escolhidas = [(c["coluna"], c["campo"]) for c in colunas if c["campo"]]
    mapa["pelos_valores"] = bool(escolhidas) and 2 * sum(1 for col, campo in escolhidas if _pontos_titulo(col, ent, campo, sins.get(campo, ()))) < len(escolhidas)
    _completar_mapa(mapa, t, estat)
    mapa["duvidas"] = duvidas(mapa, t, estat, faltam)
    return mapa


def _sinais_mistos(t: dict, colunas: list[dict]) -> bool:
    """The money column has both positive and negative values, each at least a tenth of them."""
    j = next((k for k, c in enumerate(colunas) if c["campo"] == "valor"), None)
    if j is None:
        return False
    vals = [r[j] for r in t["linhas"][:2000] if j < len(r) and not L.vazio(r[j])]
    dec = L.decimal_da_coluna(vals)
    pos = neg = 0
    for v in vals:
        n, _ = L.ler_dinheiro(v, dec)
        if n:
            pos, neg = pos + (n > 0), neg + (n < 0)
    return bool(pos and neg) and min(pos, neg) >= 0.1 * (pos + neg)


def _completar_mapa(mapa: dict, t: dict, estat: list[dict]) -> None:
    """The patient's column and the values of the closed lists that the code already understands."""
    ent = mapa["entidade"]
    por_campo = {c["campo"]: c["coluna"] for c in mapa["colunas"] if c["campo"]}
    mapa["liga_paciente_por"] = next((por_campo[k] for k in ("cpf", "paciente", "telefone") if k in por_campo and ent not in ("pacientes", "lista_espera")), "")
    for c in mapa["colunas"]:
        tipo = TIPOS_CAMPO.get(ent, {}).get(c["campo"])
        if tipo in VALORES and tipo not in ("genero",):
            j = t["colunas"].index(c["coluna"])
            achados = mapa["valores"].setdefault(c["coluna"], {})
            for v in _distintos(t, j)[:40]:
                if v not in achados:
                    d = valor_padrao(tipo, v)
                    if d is not None:
                        achados[v] = d
            if not achados:
                mapa["valores"].pop(c["coluna"], None)


def _distintos(t: dict, j: int) -> list[str]:
    vistos, out = set(), []
    for r in t["linhas"]:
        v = r[j] if j < len(r) else None
        if L.vazio(v):
            continue
        s = L.texto(v)
        if s not in vistos:
            vistos.add(s)
            out.append(s)
        if len(out) >= 60:
            break
    return out


def duvidas(mapa: dict, t: dict, estat: list[dict], faltam: list[str] | None = None) -> list[str]:
    """Why the AI may help with this table (nothing when the map is clear)."""
    ent = mapa["entidade"]
    out = []
    if ent == "ignorar":
        return ["Não reconheci o que é esta tabela."]
    if mapa.get("origem") in ("fixo", "manual"):
        return []
    usados = {c["campo"] for c in mapa["colunas"] if c["campo"]}
    for grupo in ASSINATURA[ent][0]:
        if ent == "caixa" and grupo == ("saida", "tipo") and "valor" in usados:
            continue  # one signed column: the minus sign says what went out
        if not any(g in usados for g in grupo):
            out.append(f"Falta a coluna de {ROTULOS_CAMPO[ent][grupo[0]].lower()}.")
    if mapa.get("confianca", 1) < 0.6 and not out:
        out.append("Não tenho certeza do que é esta tabela.")
    soltas = [c["coluna"] for j, c in enumerate(mapa["colunas"]) if not c["campo"] and j < len(estat)
              and estat[j]["tipo"] != "vazio" and L.norm(c["coluna"]) not in IDS and estat[j]["vazios"] < len(t["linhas"]) * 0.9]
    cheias = sum(1 for e in estat if e["tipo"] != "vazio")
    if len(soltas) >= 2 and len(soltas) >= cheias * 0.3:
        out.append(f"{len(soltas)} colunas ficaram sem destino: {', '.join(soltas[:4])}.")
    for c in mapa["colunas"]:
        tipo = TIPOS_CAMPO[ent].get(c["campo"])
        if tipo in VALORES and tipo not in ("genero", "categoria_custo"):
            j = t["colunas"].index(c["coluna"])
            conhecidos = mapa["valores"].get(c["coluna"], {})
            novos = [v for v in _distintos(t, j) if v not in conhecidos]
            # these words go to the AI: a value that looks like a name or a number of a document stays out of them
            seguros = [v[:20] for v in novos if not L.parece_nome(v) and sum(ch.isdigit() for ch in v) < 5]
            if novos:
                out.append(f"Não sei o que quer dizer {', '.join(seguros[:3]) or 'alguns valores'} em {c['coluna']}.")
    return out


def valor_padrao(tipo: str, v) -> str | None:
    """What a value of a closed list means, by the usual words."""
    s = L.norm(v)
    if not s:
        return None
    if tipo == "status_paciente":
        if s in {"alta", "inativo", "inativa", "encerrado", "encerrada", "desligado", "desligada", "arquivado", "arquivada", "finalizado", "finalizada",
                 "nao", "n", "false", "falso", "0", "saiu", "interrompeu", "abandono", "abandonou", "concluido", "concluida", "teve alta", "inativos"}:
            return "alta"
        if s in {"ativo", "ativa", "sim", "s", "em atendimento", "atendimento", "true", "verdadeiro", "1", "em terapia", "ativos", "acompanhamento", "em acompanhamento"}:
            return "ativo"
        return None
    if tipo == "status_sessao":
        for chave, palavras in (("faltou", {"faltou", "falta", "ausente", "nao compareceu", "no show", "f", "nao veio", "falta sem aviso", "faltou sem avisar", "falta injustificada"}),
                                ("cancelada", {"cancelada", "cancelado", "desmarcada", "desmarcado", "cancelou", "desmarcou", "remarcada", "remarcado", "c", "excluida", "excluido", "falta justificada"}),
                                ("realizada", {"realizada", "realizado", "atendido", "atendida", "compareceu", "presente", "ok", "feita", "feito", "concluida", "concluido", "p", "sim", "finalizada", "finalizado", "atendimento realizado", "compareceu sim"}),
                                ("confirmada", {"confirmada", "confirmado", "confirmou"}),
                                ("agendada", {"agendada", "agendado", "marcada", "marcado", "a confirmar", "pendente", "aguardando", "nao confirmada", "nao confirmado", "agendamento", "provisoria", "provisorio"})):
            if s in palavras:
                return chave
        return None
    if tipo == "status_cobranca":
        if s in {"pago", "paga", "quitado", "quitada", "recebido", "recebida", "ok", "sim", "liquidado", "liquidada", "compensado", "pg", "s"}:
            return "pago"
        if s in {"aberto", "aberta", "em aberto", "pendente", "a receber", "nao", "vencido", "vencida", "atrasado", "atrasada", "devendo", "n", "nao pago", "a pagar"}:
            return "aberto"
        if s in {"cancelado", "cancelada", "estornado", "estornada", "isento", "isenta", "abonado", "abonada"}:
            return "cancelada"
        return None
    if tipo in ("sim_nao", "recorrente"):
        if tipo == "recorrente" and s in {"mensal", "fixo", "fixa", "todo mes", "recorrente", "mensalmente", "assinatura", "mes"}:
            return "sim"
        if tipo == "recorrente" and s in {"avulso", "avulsa", "unico", "unica", "variavel", "eventual", "uma vez", "pontual"}:
            return "nao"
        b = L.ler_sim_nao(v)
        return None if b is None else "sim" if b else "nao"
    if tipo == "frequencia":
        if "quinz" in s or s in {"15 dias", "a cada 15 dias", "15"}:
            return "quinzenal"
        if "seman" in s or s in {"1x semana", "1 vez por semana", "toda semana"}:
            return "semanal"
        if "mens" in s or s in {"1x mes", "uma vez por mes"}:
            return "mensal"
        return None
    if tipo == "forma":
        for chave, palavras in (("pix", ("pix",)), ("dinheiro", ("dinheiro", "especie", "cash", "em maos")), ("debito", ("debito",)),
                                ("credito", ("credito", "cartao")), ("transferencia", ("transferencia", "ted", "doc", "deposito", "boleto")),
                                ("convenio", ("convenio", "plano", "operadora"))):
            if any(p in s for p in palavras):
                return chave
        return None
    if tipo == "tipo_caixa":
        if s in {"entrada", "receita", "credito", "c", "recebimento", "e", "r", "in", "+", "entradas", "receitas"}:
            return "entrada"
        if s in {"saida", "despesa", "debito", "d", "pagamento", "s", "out", "-", "saidas", "despesas", "custo"}:
            return "saida"
        return None
    if tipo == "repete":
        return valor_padrao("frequencia", v)
    if tipo == "categoria_custo":
        return categoria_de(L.texto(v))
    if tipo == "genero":
        if s in {"f", "feminino", "mulher", "fem", "female"}:
            return "Feminino"
        if s in {"m", "masculino", "homem", "masc", "male"}:
            return "Masculino"
        if "binari" in s:
            return "Não binário"
        return None
    return None


PALAVRAS_CUSTO = [("carne leao", "carne_leao"), ("imposto de renda", "carne_leao"), ("darf", "carne_leao"), ("aluguel", "aluguel"), ("condominio", "condominio"),
                  ("iptu", "iptu"), ("energia", "energia"), ("luz", "energia"), ("enel", "energia"), ("cemig", "energia"), ("light", "energia"), ("copel", "energia"),
                  ("agua", "agua"), ("sabesp", "agua"), ("internet", "internet"), ("wifi", "internet"), ("fibra", "internet"), ("celular", "telefone"),
                  ("telefone", "telefone"), ("limpeza", "limpeza"), ("faxina", "limpeza"), ("crp", "crp"), ("conselho", "crp"), ("anuidade", "crp"),
                  ("supervisao", "supervisao"), ("analise pessoal", "terapia_pessoal"), ("terapia pessoal", "terapia_pessoal"), ("minha terapia", "terapia_pessoal"),
                  ("curso", "cursos"), ("especializacao", "cursos"), ("formacao", "cursos"), ("pos graduacao", "cursos"), ("congresso", "eventos"),
                  ("livro", "livros"), ("assinatura", "livros"), ("teste", "testes"), ("protocolo", "testes"), ("papelaria", "material"), ("material", "material"),
                  ("brinquedo", "ludico"), ("ludico", "ludico"), ("seguro", "seguro_prof"), ("sistema", "sistema"), ("software", "sistema"), ("aplicativo", "sistema"),
                  ("zoom", "video"), ("google meet", "video"), ("computador", "equipamentos"), ("notebook", "equipamentos"), ("dominio", "site"), ("site", "site"),
                  ("certificado", "certificado"), ("secretaria", "secretaria"), ("recepcao", "secretaria"), ("contador", "contador"), ("contabilidade", "contador"),
                  ("advogado", "juridico"), ("inss", "inss"), ("iss", "iss"), ("simples", "simples"), ("das", "simples"), ("maquininha", "taxas_pagamento"),
                  ("taxa", "taxas_pagamento"), ("tarifa", "banco"), ("banco", "banco"), ("alvara", "alvara"), ("anuncio", "anuncios"), ("instagram", "anuncios"),
                  ("google ads", "anuncios"), ("doctoralia", "diretorios"), ("design", "design"), ("cartao de visita", "impressos"), ("uber", "transporte"),
                  ("combustivel", "transporte"), ("gasolina", "transporte"), ("estacionamento", "estacionamento"), ("sala", "sublocacao")]
_NOMES_CUSTO = {L.norm(n): k for _, k, n, _, _ in custos.CATEGORIAS}


def categoria_de(texto: str) -> str | None:
    s = L.norm(texto)
    if not s:
        return None
    if s in _NOMES_CUSTO:
        return _NOMES_CUSTO[s]
    if s.replace(" ", "_") in custos.NOMES:
        return s.replace(" ", "_")
    for palavra, chave in PALAVRAS_CUSTO:
        if f" {palavra} " in f" {s} ":
            return chave
    return None


def perguntas_codigo(t: dict, mapa: dict) -> list[dict]:
    """The questions the code itself can ask: dates that read either way, money that may be in cents."""
    out = []
    ent = mapa["entidade"]
    arquivo = t.get("arquivo") or ""
    onde = arquivo if not t.get("nome") or t["nome"] in ("Planilha", "Tabela", "Texto", "Registros", "Registro") else (f"{arquivo}, {t['nome']}" if arquivo else t["nome"])
    for c in mapa["colunas"]:
        tipo = TIPOS_CAMPO.get(ent, {}).get(c["campo"])
        j = t["colunas"].index(c["coluna"])
        vals = [r[j] for r in t["linhas"] if j < len(r) and isinstance(r[j], str)][:500]
        if tipo in ("data", "data_hora") and not c.get("formato"):
            a_maior = b_maior = ambiguas = 0
            for v in vals:
                m = re.match(r"\s*(\d{1,2})[/.-](\d{1,2})[/.-]\d{2,4}", v)
                if m:
                    a, b = int(m.group(1)), int(m.group(2))
                    a_maior += a > 12
                    b_maior += b > 12
                    ambiguas += a <= 12 and b <= 12 and a != b
            if b_maior and not a_maior:
                c["formato"] = "MM/DD/AAAA"  # 03/25/2024: only month/day reads
            elif not a_maior and not b_maior and ambiguas >= 2:
                out.append({"id": f"fmt:{t['id']}:{c['coluna']}", "tabela": t["id"], "coluna": c["coluna"], "tipo": "formato", "valor": "",
                            "pergunta": f"As datas de “{c['coluna']}” ({onde}) estão como dia/mês ou mês/dia?",
                            "opcoes": [{"rotulo": "Dia/mês: 05/10 é 5 de outubro", "escolha": "DD/MM/AAAA"},
                                       {"rotulo": "Mês/dia: 05/10 é 10 de maio", "escolha": "MM/DD/AAAA"}], "recomendada": 0, "por": "codigo"})
        if tipo == "dinheiro" and not c.get("formato"):
            nums = []
            for r in t["linhas"][:500]:
                v = r[j] if j < len(r) else None
                if isinstance(v, (int, float)) and not isinstance(v, bool):
                    nums.append(v)
                elif isinstance(v, str) and re.fullmatch(r"\d{4,}", v.strip()):
                    nums.append(int(v))
            if len(nums) >= 3 and all(float(x).is_integer() for x in nums) and sorted(nums)[len(nums) // 2] >= 5000:
                out.append({"id": f"cent:{t['id']}:{c['coluna']}", "tabela": t["id"], "coluna": c["coluna"], "tipo": "formato", "valor": "",
                            "pergunta": f"Os valores de “{c['coluna']}” ({onde}) estão em reais ou em centavos?",
                            "opcoes": [{"rotulo": f"Em reais: {int(nums[0])} é R$ {int(nums[0]):,}".replace(",", "."), "escolha": ""},
                                       {"rotulo": f"Em centavos: {int(nums[0])} é R$ {nums[0] / 100:,.2f}".replace(",", "X").replace(".", ",").replace("X", "."), "escolha": "centavos"}],
                            "recomendada": 0, "por": "codigo"})
    return out


# ------------------------------------------------------------------ what the AI may see: masked samples
VOCABULARIO = set(_EXATOS) | {w for ps in DICAS.values() for p in ps for w in p.split()} | {
    "planilha", "dados", "export", "exportacao", "relatorio", "lista", "geral", "ativos", "inativos", "novos", "antigos", "tabela", "aba", "folha",
    "janeiro", "fevereiro", "marco", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro", "ano", "mes",
    "consultorio", "clinica", "financeiro", "backup", "copia", "registro", "registros", "calendario", "contatos", "csv", "xlsx", "xls", "ods", "pdf",
    "html", "xml", "json", "docx", "txt", "vcf", "ics", "final", "atual", "sessao", "sessoes", "pagamento", "pagamentos", "de", "da", "do", "das", "dos", "e",
    "sessão", "sessões", "evolução", "evoluções", "convênios", "convênio", "calendário", "planilha1", "sheet1", "plan1", "sheet", "plan", "pacientes", "paciente"}


def _trocar_digitos(s: str, semente: str) -> str:
    """The same shape, other digits: 529.982.247-25 becomes 863.216.581-59. Never the same digit in a place."""
    k = int(hashlib.sha256(semente.encode()).hexdigest()[:8], 16)
    out = []
    for i, ch in enumerate(s):
        if ch.isdigit():
            out.append(str((int(ch) + 1 + (k >> (i % 24)) % 9) % 10))
        else:
            out.append(ch)
    return "".join(out)


def _iniciais(s: str) -> str:
    partes = [p for p in re.split(r"\s+", str(s).strip()) if p and L.norm(p) not in ("da", "de", "do", "das", "dos", "e")]
    return " ".join(p[0].upper() + "." for p in partes if p[0].isalpha())[:20] or "X."


def _mascarar_curto(s: str) -> str:
    """Short free text: a word with a capital letter (a name, a place) becomes its initial, unless it is a common
    word of these sheets; runs of 4 digits or more change."""
    def palavra(m):
        w = m.group(0)
        return w if not w[0].isupper() or L.norm(w) in VOCABULARIO or len(w) <= 2 else w[0] + "."
    s = re.sub(r"[A-Za-zÀ-ÿ]+", palavra, s)
    if sum(ch.isdigit() for ch in s) >= 5:  # a document or a phone written in pieces: every digit changes
        return _trocar_digitos(s, s)
    return re.sub(r"\d{4,}", lambda m: _trocar_digitos(m.group(0), m.group(0)), s)


def mascarar_nome(s: str) -> str:
    """A file or sheet name for the AI: known words stay, any other word becomes its initial."""
    def palavra(m):
        w = m.group(0)
        return w if L.norm(w) in VOCABULARIO or len(w) <= 2 else w[0] + "."
    return re.sub(r"[A-Za-zÀ-ÿ]+", palavra, s or "")


PESSOAIS = {"nome", "telefone", "email", "cpf", "doc", "texto_longo"}


def _como_mascarar(tipo_col: str, tipo_campo: str | None, valores: list) -> str:
    if tipo_campo in ("nome",) or tipo_col == "nome":
        return "nome"
    if tipo_campo in ("cpf", "doc") or tipo_col == "cpf":
        return "digitos"
    if tipo_campo == "telefone" or tipo_col == "telefone":
        return "digitos"
    if tipo_campo == "email" or tipo_col == "email":
        return "email"
    if tipo_campo == "texto_longo" or tipo_col == "texto_longo":
        return "longo"
    if tipo_col in ("data", "data_hora", "hora", "numero", "dinheiro", "booleano"):
        return "manter"
    if tipo_col == "categoria" and not any(L.parece_nome(v) for v in valores):
        return "manter"
    return "curto"


def mascarar(v, como: str, semente: str):
    if L.vazio(v):
        return None
    s = L.texto(v)
    if como == "manter":
        return v if not isinstance(v, str) else s[:60]
    if como == "nome":
        return _iniciais(s)
    if como == "digitos":
        return _trocar_digitos(s, semente + s)
    if como == "email":
        m = re.match(r"([^@\s]+)@([^@\s]+)", s)
        return f"{m.group(1)[0]}***@{m.group(2)}" if m else "***"
    if como == "longo" or len(s) > 60:
        return f"[texto de {len(s)} caracteres]"
    return _mascarar_curto(s)


def amostra_mascarada(t: dict, estat: list[dict], mapa: dict | None, n: int = 8) -> tuple[list[list], list[dict]]:
    """Up to `n` rows spread over the table, masked, and the column statistics with only safe values listed."""
    linhas = t["linhas"]
    if len(linhas) <= n:
        escolhidas = linhas
    else:
        passo = len(linhas) / n
        escolhidas = [linhas[int(i * passo)] for i in range(n)]
    tipos_campo = {}
    for col in t["colunas"]:  # a title that names a personal field ("CPF", "Paciente") is masked as one, whatever the map
        kinds = {TIPOS_CAMPO[e][k] for e, k in _EXATOS.get(L.norm(col), ())} & PESSOAIS
        if kinds:
            tipos_campo[col] = sorted(kinds)[0]
    if mapa and mapa.get("entidade") in TIPOS_CAMPO:
        for c in mapa["colunas"]:
            tipo = TIPOS_CAMPO[mapa["entidade"]].get(c["campo"])
            if tipo in PESSOAIS or c["coluna"] not in tipos_campo:
                tipos_campo[c["coluna"]] = tipo
    modos = []
    est_seguras = []
    for j, col in enumerate(t["colunas"]):
        e = estat[j] if j < len(estat) else {"tipo": "texto"}
        modo = _como_mascarar(e["tipo"], tipos_campo.get(col), e.get("valores") or [])
        modos.append(modo)
        seg = {k: e[k] for k in ("coluna", "tipo", "vazios", "distintos") if k in e}
        seg["coluna"] = col
        if e.get("valores") and modo == "manter":
            seg["valores"] = [str(x)[:40] for x in e["valores"]]
        est_seguras.append(seg)
    amostra = [[mascarar(r[j] if j < len(r) else None, modos[j], f"{t['id']}:{j}") for j in range(len(t["colunas"]))] for r in escolhidas]
    return amostra, est_seguras


# ------------------------------------------------------------------ storage: encrypted files and what was read
def _cifrar(bruto: bytes, rotulo: str) -> bytes:
    nonce = secrets.token_bytes(12)
    return nonce + transcricao._chave().encrypt(nonce, zlib.compress(bruto, 6), f"migracao:{rotulo}".encode())


def _decifrar(bruto: bytes, rotulo: str) -> bytes:
    return zlib.decompress(transcricao._chave().decrypt(bruto[:12], bruto[12:], f"migracao:{rotulo}".encode()))


def _json_cifrado(obj, rotulo: str) -> bytes:
    return _cifrar(json.dumps(obj, ensure_ascii=False, default=str).encode(), rotulo)


def _ler_json_cifrado(bruto: bytes | None, rotulo: str, padrao=None):
    if not bruto:
        return padrao
    try:
        return json.loads(_decifrar(bruto, rotulo))
    except Exception:
        return padrao


def _mig(mid: int) -> dict:
    m = db.row("SELECT * FROM migracoes WHERE id = ?", mid)
    if not m:
        raise HTTPException(404, "Importação não encontrada.")
    for k, padrao in (("mapa", {}), ("perguntas", []), ("respostas", {}), ("opcoes", {}), ("conferencia", {}), ("resultado", {})):
        m[k] = db.loads(m[k], padrao)
    m["opcoes"] = {**OPCOES, **m["opcoes"]}
    return m


def _aberta(m: dict) -> None:
    if m["status"] not in ("nova", "conferir"):
        raise HTTPException(409, "Essa importação já terminou. Comece outra para trazer mais arquivos.")


def _arquivos(mid: int) -> list[dict]:
    out = db.rows("SELECT id, migracao_id, nome, tipo, mime, bytes, hash, resumo, extraido_em, foto, criado_em, dados IS NOT NULL tem_dados "
                  "FROM migracao_arquivos WHERE migracao_id = ? ORDER BY id", mid)
    for a in out:
        a["resumo"] = db.loads(a["resumo"], {})
    return out


def _tabelas_do_arquivo(aid: int) -> list[dict]:
    bruto = db.value("SELECT tabelas FROM migracao_arquivos WHERE id = ?", aid)
    return _ler_json_cifrado(bruto, f"tabelas:{aid}", []) or []


def _todas_tabelas(mid: int) -> tuple[list[dict], dict[int, dict]]:
    tabelas, arquivos = [], {}
    for a in _arquivos(mid):
        arquivos[a["id"]] = a
        for i, t in enumerate(_tabelas_do_arquivo(a["id"])):
            t["id"] = f"{a['id']}.{i}"
            t["arquivo_id"] = a["id"]
            t["arquivo"] = a["nome"]
            tabelas.append(t)
    return tabelas, arquivos


OPCOES = {
    "cobrancas_das_sessoes": True,   # each session with a value becomes a charge, paid when the sheet says so
    "criar_citados": True,           # a patient named in the agenda or the payments who is not in the list is created
    "sobrescrever": False,           # a patient who already exists only gets the empty fields, unless this is on
    "importar_evolucoes": True,
    "alta_sem_sessao": True,         # a patient whose last session was over 3 months ago, with nothing marked, comes as alta
    "lembretes": True,               # the coming sessions get the usual WhatsApp reminders
    "cobrar_antigas": False,         # old open charges get the automatic collection message (off: they come as already collected)
    "recibos_emitidos": True,        # payments of past months had their Receita Saúde receipt issued in the old system
}


def _salvar(mid: int, **campos) -> None:
    campos["atualizado_em"] = iso(db.now())
    for k in ("mapa", "perguntas", "respostas", "opcoes", "conferencia", "resultado"):
        if k in campos and not isinstance(campos[k], (str, bytes)):
            campos[k] = json.dumps(campos[k], ensure_ascii=False)
    with db.tx() as c:
        c.execute(f"UPDATE migracoes SET {', '.join(k + ' = ?' for k in campos)} WHERE id = ?", (*campos.values(), mid))


# ------------------------------------------------------------------ the AI: requests left, and the 402
class SemCota(Exception):
    pass


MSG_SEM_COTA = "Os pedidos de IA de Importação de dados acabaram. Compre mais em Configurações, Uso da IA."


def _slug() -> str:
    return auth.slug_atual()


def _ia_estado(m: dict, arquivos: list[dict] | None = None, mapa: dict | None = None) -> dict:
    cota = central.cota_migracao(_slug()) if ia.configurada("migracao", mascarado=True) else {"restantes": 0, "gratis": central.MIGRACAO_GRATIS, "usados": 0}
    arquivos = arquivos if arquivos is not None else _arquivos(m["id"])
    mapa = mapa if mapa is not None else m["mapa"]
    # pictures, PDFs and loose text go whole to the AI: not on a server that keeps patients' data in Brazil
    ler = ia.configurada("migracao")
    extrair = [a["id"] for a in arquivos if _precisa_extrair(a)] if ler else []
    duvida = [tid for tid, mp in mapa.items() if mp.get("duvidas") and mp.get("origem") == "sinonimos"]
    return {"configurada": ia.configurada("migracao", mascarado=True), "so_brasil": not ler and ia.clinica_desligada(),
            "usada": bool(m["ia_usada"]), "origem": m.get("ia_origem") or "",
            "restantes": cota["restantes"], "gratis": cota["gratis"], "usados": cota["usados"],
            "pode": ia.configurada("migracao", mascarado=True) and (bool(m["ia_usada"]) or cota["restantes"] > 0),
            "mapas": m["ia_mapas"], "pode_mapear": m["ia_mapas"] < MAX_MAPAS_IA,
            "leituras": m["ia_leituras"], "max_leituras": MAX_LEITURAS_IA, "pode_ler": ler and m["ia_leituras"] < MAX_LEITURAS_IA,
            "extrair": extrair, "duvidas": duvida, "precisa": bool(extrair or duvida)}


def _precisa_extrair(a: dict) -> bool:
    return a["tipo"] in ("imagem", "pdf", "texto") and not a["extraido_em"] and a["tem_dados"] and not a["resumo"].get("foto_ia")


def _recurso(m: dict) -> str:
    """The first AI call of an import spends its request; the others of the same import only cost."""
    return "migracao_extra" if m["ia_usada"] else "migracao"


def _antes_da_ia(m: dict, mascarado: bool = False) -> None:
    if not ia.configurada("migracao", mascarado=mascarado):
        if ia.configurada("migracao", mascarado=True):  # only the whole-file reading is off: the data stay in Brazil
            raise HTTPException(503, "Neste servidor a IA não lê fotos, PDFs nem textos soltos: eles iriam inteiros para fora do Brasil. "
                                     "Envie uma planilha ou confira as colunas aqui.")
        raise HTTPException(503, "A IA ainda não foi ligada neste servidor. Dá para importar sem ela: confira as colunas aqui.")
    if not m["ia_usada"] and central.cota_migracao(_slug())["restantes"] <= 0:
        raise SemCota(MSG_SEM_COTA)


# what each kind of call counts against: (column, cap, the 409 when the cap is reached)
MAPAS = ("ia_mapas", MAX_MAPAS_IA, f"A IA já olhou as colunas desta importação {MAX_MAPAS_IA} vezes. Ajuste o que faltar aqui mesmo.")
LEITURAS = ("ia_leituras", MAX_LEITURAS_IA, f"Esta importação já leu {MAX_LEITURAS_IA} arquivos com a IA. "
                                            "Importe o que já está aqui e comece outra importação para ler o resto.")
CONFERENCIAS = ("ia_conferencias", MAX_CONFERENCIAS, "A conferência dos números já foi feita nesta importação.")


def _reservar(mid: int, coluna: str, teto: int) -> bool:
    """One more attempt of this kind, if the cap allows: checked and counted in one statement, so two requests at
    once can't both pass."""
    with db.tx() as c:
        return c.execute(f"UPDATE migracoes SET {coluna} = {coluna} + 1 WHERE id = ? AND {coluna} < ?", (mid, teto)).rowcount == 1


def _gerar(m: dict, sistema: str, conteudo: list, schema: dict, contador: tuple[str, int, str], *, modelo: str | None = None,
           recurso: str | None = None, esforco: str = "medium", max_tokens: int = 16000, mascarado: bool = False) -> dict:
    """One call through app/ia.py; the first that works marks the import's request as spent (free or bought). Every
    attempt that reaches the model counts against `contador`, also when it fails: a failure still costs."""
    coluna, teto, msg = contador
    if not _reservar(m["id"], coluna, teto):
        raise HTTPException(409, msg)
    recurso = recurso or _recurso(m)
    gasta = recurso == "migracao"
    gratis = gasta and central.cota_migracao(_slug())["usados"] < central.MIGRACAO_GRATIS
    chamou = False
    try:
        r = ia.gerar_json(_slug(), recurso, sistema, conteudo, schema, esforco=esforco, max_tokens=max_tokens, modelo=modelo or ia.MODELO,
                          mascarado=mascarado)
        chamou = True
    except ia.SemCota as e:
        detalhe = getattr(e, "detail", None)
        raise SemCota(detalhe if isinstance(detalhe, str) else MSG_SEM_COTA) from None
    except HTTPException as e:
        chamou = e.status_code not in (402, 409, 503)  # these come before the model: no request went out
        if e.status_code == 402:
            raise SemCota(e.detail if isinstance(e.detail, str) else MSG_SEM_COTA)
        if e.status_code == 422:  # the model declined the material
            raise HTTPException(422, "A IA não quis ler esse material. Confira as colunas à mão ou envie outro arquivo.")
        raise
    except Exception:
        chamou = True
        raise
    finally:
        if chamou:
            m[coluna] = m.get(coluna, 0) + 1
        else:
            with db.tx() as c:
                c.execute(f"UPDATE migracoes SET {coluna} = MAX(0, {coluna} - 1) WHERE id = ?", (m["id"],))
    if gasta:
        m["ia_usada"] = 1
        m["ia_origem"] = "gratis" if gratis else "compra"
        _salvar(m["id"], ia_usada=1, ia_origem=m["ia_origem"])
    return r


def _limpa_texto(s, n: int = 400) -> str:
    """The AI's words for the screen: no dashes as punctuation (the app's writing rule), and short."""
    s = str(s or "").replace(" — ", ", ").replace("—", ", ").replace(" – ", ", ").replace("–", "-")
    return re.sub(r"\s+", " ", s).strip()[:n]


# ------------------------------------------------------------------ the AI maps the columns (one request per import)
SISTEMA_MAPA = """You map the tables a Brazilian psychologist exported from another system (or kept in spreadsheets) to the fields of Navid, the platform she is moving to.

You get, for each table in doubt: the file and sheet names, the column titles, statistics per column (likely kind of value, empty cells, distinct values, and the values themselves only for short closed lists) and a few sample rows. The samples are masked on purpose: names became initials, digits of CPFs and phones were changed, e-mails were cut, long texts were replaced by their size. Never try to recover masked data and never invent rows.

For each table, decide what it holds (entidade) and where each column goes (campo), using only the field keys listed for that entity, or "" to leave a column out. Tables that are not data for the practice go to "ignorar".
- formato: for date fields "DD/MM/AAAA" (the Brazilian default), "MM/DD/AAAA" or "AAAA-MM-DD"; for money "reais" or "centavos"; otherwise "".
- mapa_valores: for the fields with a closed list of values, map each original value you can see to one of the allowed values (the key, exactly). Leave out what you can't tell.
- liga_paciente_por: the column that names the patient in tables about sessions, payments or notes (CPF is best, then the name, then the phone), or "".
- confianca: 0 to 1.
- observacoes: one short sentence in Brazilian Portuguese for the psychologist, only when something deserves her attention; otherwise "".

perguntas: at most 5, only for real doubts that change the result (dates that read both ways, a column that may be in cents, a value whose meaning is unclear, a table that could be two things). In Brazilian Portuguese, short and warm, for a psychologist, not a programmer. Each with 2 to 4 options and the index of the one you recommend. tipo "formato": escolha is a format; tipo "valor": valor is the original value and escolha an allowed value of that field; tipo "campo": escolha a field key or ""; tipo "entidade": escolha an entity key.

Write without dashes as punctuation. Never mention models or AI vendors. Answer only through the JSON schema."""


def _schema_mapa() -> dict:
    texto = {"type": "string"}
    return {
        "type": "object", "additionalProperties": False, "required": ["tabelas", "perguntas"],
        "properties": {
            "tabelas": {"type": "array", "items": {
                "type": "object", "additionalProperties": False,
                "required": ["tabela", "entidade", "confianca", "colunas", "liga_paciente_por", "observacoes"],
                "properties": {
                    "tabela": texto, "entidade": {"type": "string", "enum": list(ENTIDADES)}, "confianca": {"type": "number"},
                    "colunas": {"type": "array", "items": {
                        "type": "object", "additionalProperties": False, "required": ["coluna", "campo", "formato", "mapa_valores"],
                        "properties": {"coluna": texto, "campo": texto, "formato": texto,
                                       "mapa_valores": {"type": "array", "items": {"type": "object", "additionalProperties": False,
                                                                                   "required": ["de", "para"], "properties": {"de": texto, "para": texto}}}}}},
                    "liga_paciente_por": texto, "observacoes": texto}}},
            "perguntas": {"type": "array", "items": {
                "type": "object", "additionalProperties": False, "required": ["tabela", "coluna", "tipo", "valor", "pergunta", "opcoes", "recomendada"],
                "properties": {"tabela": texto, "coluna": texto, "tipo": {"type": "string", "enum": ["formato", "valor", "campo", "entidade"]},
                               "valor": texto, "pergunta": texto, "recomendada": {"type": "integer"},
                               "opcoes": {"type": "array", "items": {"type": "object", "additionalProperties": False, "required": ["rotulo", "escolha"],
                                                                     "properties": {"rotulo": texto, "escolha": texto}}}}}},
        },
    }


def _catalogo_para_ia() -> dict:
    out = {}
    for e, cs in CAMPOS.items():
        campos = {}
        for k, rot, tipo, _ in cs:
            d = {"rotulo": rot, "tipo": tipo}
            if tipo in VALORES:
                d["valores_permitidos"] = list(VALORES[tipo])
            campos[k] = d
        out[e] = {"nome": ENTIDADES[e], "campos": campos}
    out["ignorar"] = {"nome": ENTIDADES["ignorar"], "campos": {}}
    return out


def _apelidos(t: dict) -> dict[str, str]:
    """Column titles that are personal data themselves (a sheet with one column per patient, a header row that was
    really a record) go to the AI as a letter and initials; the answer is translated back."""
    out = {}
    for j, col in enumerate(t["colunas"]):
        palavras = [w for w in re.findall(r"[A-Za-zÀ-ÿ]+", col) if L.norm(w) not in VOCABULARIO]
        digitos = sum(ch.isdigit() for ch in col)
        if (L.parece_nome(col) and palavras) or "@" in col or digitos >= 8:
            out[col] = f"Coluna {L._letra(j)} ({_iniciais(col) if L.parece_nome(col) else 'dado pessoal'})"
    return out


def conteudo_mapa(tabelas: list[dict], estats: dict, mapas: dict, em_duvida: list[str]) -> tuple[str, dict[str, dict[str, str]]]:
    """What goes to the AI for the map: names (masked), titles, statistics and masked samples. Never a whole table.
    Also the titles masked per table ({table: {as sent: original}}), to read the answer back."""
    duvida, outras, nomes = [], [], {}
    for t in tabelas:
        mp = mapas.get(t["id"]) or {}
        apelidos = _apelidos(t)
        nomes[t["id"]] = {v: k for k, v in apelidos.items()}
        tit = lambda c: apelidos.get(c, c)  # noqa: E731
        nome = {"tabela": t["id"], "arquivo": mascarar_nome(t["arquivo"]), "aba": mascarar_nome(t["nome"])}
        if t["id"] in em_duvida:
            amostra, est = amostra_mascarada(t, estats[t["id"]], mp)
            for e in est:
                e["coluna"] = tit(e["coluna"])
            duvida.append({**nome, "linhas": len(t["linhas"]), "colunas": est, "amostra": amostra,
                           "mapa_sem_ia": {"entidade": mp.get("entidade"), "colunas": {tit(c["coluna"]): c["campo"] for c in mp.get("colunas", []) if c["campo"]}},
                           "duvidas": [_trocar_titulos(d, apelidos) for d in mp.get("duvidas", [])]})
        else:
            outras.append({**nome, "entidade": mp.get("entidade"), "colunas": [tit(c) for c in t["colunas"]]})
    return json.dumps({"entidades": _catalogo_para_ia(), "tabelas_com_duvida": duvida, "outras_tabelas_ja_entendidas": outras},
                      ensure_ascii=False, default=str), nomes


def _trocar_titulos(texto_: str, trocas: dict[str, str]) -> str:
    for de, para in sorted(trocas.items(), key=lambda kv: -len(kv[0])):
        texto_ = texto_.replace(de, para)
    return texto_


def _desapelidar(r: dict, nomes: dict[str, dict[str, str]]) -> dict:
    """The AI's answer with the masked titles back to the real ones."""
    for x in r.get("tabelas") or []:
        volta = nomes.get(str(x.get("tabela") or ""), {})
        if not volta:
            continue
        for c in x.get("colunas") or []:
            c["coluna"] = volta.get(c.get("coluna"), c.get("coluna"))
        x["liga_paciente_por"] = volta.get(x.get("liga_paciente_por"), x.get("liga_paciente_por"))
    for q in r.get("perguntas") or []:
        volta = nomes.get(str(q.get("tabela") or ""), {})
        if volta:
            q["coluna"] = volta.get(q.get("coluna"), q.get("coluna"))
            q["pergunta"] = _trocar_titulos(str(q.get("pergunta") or ""), volta)
    return r


def aplicar_mapa_ia(r: dict, tabelas: dict[str, dict], estats: dict, mapas: dict, em_duvida: list[str]) -> list[dict]:
    """The AI's answer checked by code: unknown tables, columns, fields, formats and values are dropped."""
    for x in r.get("tabelas") or []:
        tid = str(x.get("tabela") or "")
        if tid not in tabelas or tid not in em_duvida or (mapas.get(tid) or {}).get("origem") == "manual":
            continue
        t, ent = tabelas[tid], x.get("entidade")
        if ent not in ENTIDADES:
            continue
        mapa = {"entidade": ent, "confianca": max(0.0, min(1.0, float(x.get("confianca") or 0))), "origem": "ia",
                "colunas": [{"coluna": c, "campo": "", "formato": ""} for c in t["colunas"]], "valores": {},
                "liga_paciente_por": "", "observacoes": _limpa_texto(x.get("observacoes"), 300), "duvidas": [],
                "sem_paciente": (mapas.get(tid) or {}).get("sem_paciente", "criar")}
        usados = set()
        por_nome = {c["coluna"]: c for c in mapa["colunas"]}
        for c in x.get("colunas") or []:
            col, campo = c.get("coluna"), c.get("campo") or ""
            if col not in por_nome or ent == "ignorar" or (campo and (campo not in TIPOS_CAMPO[ent] or campo in usados)):
                continue
            tipo = TIPOS_CAMPO[ent].get(campo)
            por_nome[col]["campo"] = campo
            usados.add(campo)
            por_nome[col]["formato"] = _formato_valido(tipo, c.get("formato"))
            if tipo in VALORES:
                vals = {}
                for par in c.get("mapa_valores") or []:
                    de, para = str(par.get("de") or ""), str(par.get("para") or "")
                    if de and para in VALORES[tipo]:
                        vals[de] = para
                if vals:
                    mapa["valores"][col] = vals
        if ent != "ignorar":
            _completar_mapa(mapa, t, estats[tid])
            liga = x.get("liga_paciente_por")
            if liga in por_nome and por_nome[liga]["campo"] in ("cpf", "paciente", "telefone"):
                mapa["liga_paciente_por"] = liga
        mapas[tid] = mapa
    perguntas = []
    for i, p in enumerate(r.get("perguntas") or []):
        q = _pergunta_valida(p, tabelas, mapas, f"ia:{i}")
        if q:
            perguntas.append(q)
        if len(perguntas) >= MAX_PERGUNTAS:
            break
    return perguntas


def _formato_valido(tipo: str | None, f) -> str:
    f = str(f or "")
    if tipo in ("data", "data_hora"):
        return f if f in ("DD/MM/AAAA", "MM/DD/AAAA", "AAAA-MM-DD") else ""
    if tipo == "dinheiro":
        return {"centavos": "centavos", "virgula": "virgula", "ponto": "ponto"}.get(f, "")
    return ""


def _pergunta_valida(p: dict, tabelas: dict, mapas: dict, qid: str) -> dict | None:
    tid, col, tipo = str(p.get("tabela") or ""), str(p.get("coluna") or ""), p.get("tipo")
    if tid not in tabelas or tid not in mapas:
        return None
    mapa = mapas[tid]
    ent = mapa["entidade"]
    campo = next((c["campo"] for c in mapa["colunas"] if c["coluna"] == col), None)
    if tipo in ("formato", "valor", "campo") and campo is None:
        return None
    opcoes = []
    for o in (p.get("opcoes") or [])[:4]:
        esc = str(o.get("escolha") or "")
        if tipo == "formato":
            if esc in ("reais",):
                esc = ""
            ok = esc == _formato_valido(TIPOS_CAMPO.get(ent, {}).get(campo), esc) or esc == ""
        elif tipo == "valor":
            ok = esc in VALORES.get(TIPOS_CAMPO.get(ent, {}).get(campo) or "", {})
        elif tipo == "campo":
            ok = esc == "" or esc in TIPOS_CAMPO.get(ent, {})
        elif tipo == "entidade":
            ok = esc in ENTIDADES
        else:
            ok = False
        if ok:
            opcoes.append({"rotulo": _limpa_texto(o.get("rotulo"), 120), "escolha": esc})
    if len(opcoes) < 2:
        return None
    rec = p.get("recomendada") if isinstance(p.get("recomendada"), int) and 0 <= p["recomendada"] < len(opcoes) else 0
    return {"id": qid, "tabela": tid, "coluna": col, "tipo": tipo, "valor": str(p.get("valor") or "")[:80],
            "pergunta": _limpa_texto(p.get("pergunta"), 220), "opcoes": opcoes, "recomendada": rec, "por": "ia"}


def responder(perguntas: list[dict], respostas: dict, mapas: dict) -> None:
    """Each answer changes the map it is about (the recommended option until one is chosen)."""
    for q in perguntas:
        mapa = mapas.get(q["tabela"])
        if not mapa:
            continue
        i = respostas.get(q["id"], q["recomendada"])
        if not isinstance(i, int) or not 0 <= i < len(q["opcoes"]):
            continue
        esc = q["opcoes"][i]["escolha"]
        col = next((c for c in mapa["colunas"] if c["coluna"] == q["coluna"]), None)
        if q["tipo"] == "formato" and col:
            col["formato"] = esc
        elif q["tipo"] == "valor" and col:
            mapa["valores"].setdefault(q["coluna"], {})[q["valor"]] = esc
        elif q["tipo"] == "campo" and col:
            for c in mapa["colunas"]:
                if esc and c["campo"] == esc and c is not col:
                    c["campo"] = ""
            col["campo"] = esc
        elif q["tipo"] == "entidade":
            if mapa["entidade"] != esc:
                mapa["entidade"] = esc
                mapa["origem"] = "manual"


# ------------------------------------------------------------------ the AI reads a picture, a PDF or loose text
SISTEMA_EXTRAIR = """You read one file a Brazilian psychologist uploaded to move her practice's data into Navid: a photo or scan of a paper agenda, a list of patients, receipts, a PDF report, or loose notes typed in a document.

Extract the records you can read into tables: one table per kind of record (patients, sessions in the agenda, payments, costs, income, health plans, session notes, waiting list, events). For each table give the column titles as written (or short Portuguese titles when there are none), the rows with each value copied exactly as it is written (dates, times, money, names, phones), and for each column the Navid field it goes to, using only the field keys listed for that entity (or "" to leave it out). Never invent a value you can't read; leave it empty. At most 300 rows in all.

If the file is not a document with data but a photo of a place (an office, a waiting room), a logo or a portrait of a person, return no tables and say which in foto.tipo; otherwise foto.tipo is "nenhuma".

observacoes: one short sentence in Brazilian Portuguese about what was hard to read, or "". Write without dashes as punctuation. Answer only through the JSON schema."""


def _schema_extrair() -> dict:
    texto = {"type": "string"}
    return {
        "type": "object", "additionalProperties": False, "required": ["tabelas", "foto"],
        "properties": {
            "tabelas": {"type": "array", "items": {
                "type": "object", "additionalProperties": False, "required": ["nome", "entidade", "colunas", "linhas", "campos", "observacoes"],
                "properties": {"nome": texto, "entidade": {"type": "string", "enum": list(ENTIDADES)},
                               "colunas": {"type": "array", "items": texto},
                               "linhas": {"type": "array", "items": {"type": "array", "items": texto}},
                               "campos": {"type": "array", "items": {"type": "object", "additionalProperties": False, "required": ["coluna", "campo", "formato"],
                                                                     "properties": {"coluna": texto, "campo": texto, "formato": texto}}},
                               "observacoes": texto}}},
            "foto": {"type": "object", "additionalProperties": False, "required": ["tipo", "descricao"],
                     "properties": {"tipo": {"type": "string", "enum": ["nenhuma", "espaco", "logo", "retrato"]}, "descricao": texto}},
        },
    }


def extrair(m: dict, a: dict) -> dict:
    """One AI request reads the file; its tables are kept (encrypted) like any other, with the map it proposed."""
    bruto = db.value("SELECT dados FROM migracao_arquivos WHERE id = ?", a["id"])
    if not bruto:
        raise HTTPException(409, "Esse arquivo já foi apagado.")
    dados = _decifrar(bruto, f"arquivo:{a['id']}")
    if a["tipo"] == "imagem":
        bloco = {"type": "image", "source": {"type": "base64", "media_type": a["mime"], "data": base64.b64encode(dados).decode()}}
    elif a["tipo"] == "pdf":
        bloco = {"type": "document", "source": {"type": "base64", "media_type": "application/pdf", "data": base64.b64encode(dados).decode()}}
    else:
        paragrafos = [r[0] for t in _tabelas_do_arquivo(a["id"]) for r in t["linhas"] if r and r[0]]
        txt = "\n".join(str(p) for p in paragrafos)
        bloco = {"type": "document", "source": {"type": "text", "media_type": "text/plain", "data": txt[:60_000]}}
    instrucao = {"type": "text", "text": json.dumps({"arquivo": mascarar_nome(a["nome"]), "entidades": _catalogo_para_ia()}, ensure_ascii=False)}
    r = _gerar(m, SISTEMA_EXTRAIR, [instrucao, bloco], _schema_extrair(), LEITURAS)
    tabelas, mapas = [], {}
    for x in (r.get("tabelas") or [])[:10]:
        colunas = [L.texto(c)[:80] or f"Coluna {i + 1}" for i, c in enumerate(x.get("colunas") or [])][:L.MAX_COLUNAS]
        if not colunas:
            continue
        linhas = [[None if L.vazio(v) else str(v) for v in (row + [None] * len(colunas))[:len(colunas)]] for row in (x.get("linhas") or [])[:300]]
        linhas = [l for l in linhas if any(v is not None for v in l)]
        if not linhas:
            continue
        ent = x.get("entidade") if x.get("entidade") in ENTIDADES else "ignorar"
        t = {"nome": L.texto(x.get("nome"))[:80] or "Tabela", "colunas": colunas, "linhas": linhas, "origem": list(range(1, len(linhas) + 1)),
             "tipo": "ia", "unidade": "linha", "entidade": ent,
             "campos": {c.get("coluna"): (c.get("campo") or "", c.get("formato") or "") for c in x.get("campos") or []},
             "observacoes": _limpa_texto(x.get("observacoes"), 300)}
        tabelas.append(t)
    foto = (r.get("foto") or {}).get("tipo")
    resumo = {**a["resumo"], "tabelas": [{"nome": t["nome"], "linhas": len(t["linhas"]), "colunas": len(t["colunas"])} for t in tabelas]}
    if a["tipo"] == "imagem" and foto in ("espaco", "logo", "retrato") and not tabelas:
        resumo["foto_ia"] = foto
    with db.tx() as c:
        c.execute("UPDATE migracao_arquivos SET tabelas = ?, resumo = ?, extraido_em = ? WHERE id = ?",
                  (_json_cifrado(tabelas, f"tabelas:{a['id']}"), json.dumps(resumo, ensure_ascii=False), iso(db.now()), a["id"]))
    return resumo


def _mapa_extraido(t: dict) -> dict:
    ent = t.get("entidade") or "ignorar"
    colunas = []
    usados = set()
    for col in t["colunas"]:
        campo, formato = (t.get("campos") or {}).get(col, ("", ""))
        if ent == "ignorar" or campo not in TIPOS_CAMPO.get(ent, {}) or campo in usados:
            campo = ""
        usados.add(campo)
        colunas.append({"coluna": col, "campo": campo, "formato": _formato_valido(TIPOS_CAMPO.get(ent, {}).get(campo), formato)})
    return {"entidade": ent, "confianca": 0.8, "origem": "ia", "colunas": colunas, "valores": {}, "liga_paciente_por": "",
            "observacoes": t.get("observacoes") or "", "duvidas": [], "sem_paciente": "criar"}


# ------------------------------------------------------------------ the cheap check: counts only
SISTEMA_CONFERIR = """You check, before it happens, a data import a Brazilian psychologist is about to make into Navid. You only get counts and ranges, never a name or a record.

Write resumo: two short sentences in Brazilian Portuguese saying what will come in, warm and plain, with dates written as DD/MM/AAAA. Then alertas: at most 5 short warnings about what looks off and deserves a look before importing (values of zero, dates far in the past or the future that suggest the wrong date format, many rows with problems, sessions without a value, patients without a phone, costs much higher than usual). The screen already shows the warnings listed in alertas_ja_mostrados: never repeat them or say the same in other words. No warnings when everything looks right. Write without dashes as punctuation. Never mention models or AI vendors. Answer only through the JSON schema."""


def conferir_ia(m: dict, agregados: dict) -> dict:
    schema = {"type": "object", "additionalProperties": False, "required": ["resumo", "alertas"],
              "properties": {"resumo": {"type": "string"}, "alertas": {"type": "array", "items": {"type": "string"}}}}
    r = _gerar(m, SISTEMA_CONFERIR, [{"type": "text", "text": json.dumps(agregados, ensure_ascii=False, default=str)}], schema,
               CONFERENCIAS, modelo=MODELO_CONFERENCIA, recurso="migracao_extra", esforco="low", max_tokens=1500, mascarado=True)  # counts only
    return {"resumo": _limpa_texto(r.get("resumo"), 400), "alertas": [_limpa_texto(x, 200) for x in (r.get("alertas") or [])[:5] if str(x).strip()],
            "por": "ia", "em": iso(db.now())}


# ------------------------------------------------------------------ reading the values of a row through the map
class Leitor:
    """One table read through its map: which column each field is in, and how to read it."""

    def __init__(self, t: dict, mapa: dict):
        self.t, self.mapa, self.ent = t, mapa, mapa["entidade"]
        self.cols: dict[str, tuple] = {}
        tipos = TIPOS_CAMPO.get(self.ent, {})
        valores = mapa.get("valores") or {}
        for c in mapa["colunas"]:
            campo = c.get("campo")
            if not campo or campo not in tipos or campo in self.cols or c["coluna"] not in t["colunas"]:
                continue
            j = t["colunas"].index(c["coluna"])
            tipo, formato = tipos[campo], c.get("formato") or ""
            decimal = ","
            if tipo == "dinheiro":
                decimal = {"virgula": ",", "ponto": "."}.get(formato) or L.decimal_da_coluna([r[j] for r in t["linhas"][:2000] if j < len(r)])
            vals = {L.norm(k): v for k, v in (valores.get(c["coluna"]) or {}).items()}
            self.cols[campo] = (j, tipo, formato, decimal, vals)
        self.formulas: list[tuple[int, str]] = []   # (row, cell) of each text kept with an apostrophe in front, for the warning
        self._vistas: set = set()
        self._linha_i: dict[int, int] | None = None

    def tem(self, campo: str) -> bool:
        return campo in self.cols

    def bruto(self, linha: list, campo: str):
        if campo not in self.cols:
            return None
        j = self.cols[campo][0]
        return linha[j] if j < len(linha) else None

    def ler(self, linha: list, campo: str):
        """(value, problem): a value the field can keep, or None and why not."""
        if campo not in self.cols:
            return None, None
        j, tipo, formato, decimal, vals = self.cols[campo]
        v = linha[j] if j < len(linha) else None
        if L.vazio(v):
            return None, None
        if tipo in VALORES:
            d = vals.get(L.norm(v))
            if d is None:
                d = valor_padrao(tipo, v)
            if tipo in ("sim_nao", "recorrente"):
                return (None if d is None else d == "sim"), (None if d is not None else f"não sei se “{L.texto(v)[:30]}” é sim ou não")
            if d is None:
                return None, f"não reconheci “{L.texto(v)[:30]}” em {self.mapa_coluna(campo)}"
            return d, None
        if tipo in ("nome", "texto", "texto_longo") and isinstance(v, str) and FORMULA.search(v):
            if tipo == "nome":
                return None, f"“{L.texto(v)[:30]}” é uma fórmula de planilha, não um dado"
            # a note or a description is kept, as text: the apostrophe is what spreadsheets read as "not a formula"
            self._formula(linha, campo, v)
            v = "'" + L.texto(v)
        if tipo in ("nome", "texto"):
            return re.sub(r"\s+", " ", L.texto(v))[:200], None
        if tipo == "texto_longo":
            return L.texto(v)[:20000], None
        if tipo == "telefone":
            n, aviso = L.ler_telefone(v)
            return (n or None), aviso
        if tipo == "email":
            e, aviso = L.ler_email(v)
            return (e or None), aviso
        if tipo == "cpf":
            n, aviso = L.ler_cpf(v)
            return (n or None), aviso
        if tipo == "doc":
            n = re.sub(r"\D", "", L.texto(v))
            return (n if len(n) in (11, 14) else None), (None if len(n) in (11, 14) else f"o documento {L.texto(v)[:20]} não tem 11 nem 14 números")
        if tipo in ("data", "data_hora"):
            d, h, erro = L.ler_data(v, formato or "DD/MM/AAAA")
            mes_ano = re.fullmatch(r"\s*(\d{1,2})[/.-](\d{4})\s*", v) if erro and campo == "desde" and isinstance(v, str) else None
            if mes_ano and 1 <= int(mes_ano.group(1)) <= 12:
                return date(int(mes_ano.group(2)), int(mes_ano.group(1)), 1), None  # "desde 03/2025": the month is enough
            if erro:
                return None, erro
            return ((d, h) if tipo == "data_hora" else d), None
        if tipo == "hora":
            h, erro = L.ler_hora(v)
            return h, erro
        if tipo == "dinheiro":
            return L.ler_dinheiro(v, decimal, formato == "centavos")
        if tipo in ("inteiro", "numero"):
            n, erro = L.ler_dinheiro(v, ",") if isinstance(v, str) else ((float(v), None) if isinstance(v, (int, float)) and not isinstance(v, bool) else (None, "não é um número"))
            if n is None:
                return None, f"“{L.texto(v)[:20]}” não é um número"
            return (int(round(n)) if tipo == "inteiro" else n), None
        if tipo == "cep":
            n = re.sub(r"\D", "", L.texto(v))
            n = n.zfill(8) if isinstance(v, (int, float)) and len(n) == 7 else n
            return (n if len(n) == 8 else None), (None if len(n) == 8 else f"o CEP {L.texto(v)} não tem 8 números")
        if tipo == "uf":
            s = L.texto(v).strip().upper()
            s = UF_NOMES.get(L.norm(s), s)
            return (s if s in UFS else None), None
        return L.texto(v)[:200], None

    def mapa_coluna(self, campo: str) -> str:
        j = self.cols[campo][0]
        return self.t["colunas"][j]

    def _formula(self, linha: list, campo: str, v) -> None:
        if self._linha_i is None:
            self._linha_i = {id(r): i for i, r in enumerate(self.t["linhas"])}
        i = self._linha_i.get(id(linha))
        if i is not None and (i, campo) not in self._vistas:
            self._vistas.add((i, campo))
            self.formulas.append((i, L.texto(v)))


# a cell that a spreadsheet would run: =FUNÇÃO(...), +FUNÇÃO(...) with the sign glued to the name, or a DDE link
# (cmd|' /C calc'!A0). A note that only starts with a sign is no formula: "- Humor (eutímico)", "+ ansiedade",
# "-2 pontos", "=)". The CSV exports neutralize any of them anyway; this one is kept as text with an apostrophe
FORMULA = re.compile(r"^\s*(=\s*[A-Za-z_][\w.]*\(|[+\-@][A-Za-z_][\w.]*\(|[=+\-@][^\n]*?\|\s*'[^']*'\s*!)")
UFS = {"AC", "AL", "AP", "AM", "BA", "CE", "DF", "ES", "GO", "MA", "MT", "MS", "MG", "PA", "PB", "PR", "PE", "PI", "RJ", "RN", "RS", "RO", "RR", "SC", "SP", "SE", "TO"}
UF_NOMES = {"sao paulo": "SP", "rio de janeiro": "RJ", "minas gerais": "MG", "bahia": "BA", "parana": "PR", "rio grande do sul": "RS", "santa catarina": "SC",
            "pernambuco": "PE", "ceara": "CE", "goias": "GO", "distrito federal": "DF", "espirito santo": "ES", "para": "PA", "amazonas": "AM", "maranhao": "MA",
            "paraiba": "PB", "rio grande do norte": "RN", "alagoas": "AL", "piaui": "PI", "mato grosso": "MT", "mato grosso do sul": "MS", "sergipe": "SE",
            "rondonia": "RO", "tocantins": "TO", "acre": "AC", "amapa": "AP", "roraima": "RR"}
SEM_CONVENIO = {"", "particular", "nao", "nenhum", "nenhuma", "sem convenio", "sem", "n a", "na", "privado", "proprio"}


# ------------------------------------------------------------------ finding patients: CPF, then phone, then name
def _tel8(t: str) -> str:
    d = re.sub(r"\D", "", t or "")
    return d[-8:] if len(d) >= 8 else ""


def _nome2(n: str) -> str:
    p = [x for x in L.norm(n).split() if x not in ("da", "de", "do", "das", "dos", "e")]
    return f"{p[0]} {p[-1]}" if len(p) >= 2 else ""


class Indice:
    """Patients already in the consultório and the ones this import creates, found the same way."""

    def __init__(self):
        self.dados: dict = {}
        self.cpf: dict = {}
        self.cpfs: dict = {}      # CPF -> every patient with it (siblings may come with the guardian's)
        self.tel: dict = {}
        self.tel8: dict = {}
        self.nome: dict = {}
        self.nome2: dict = {}

    def add(self, chave, p: dict) -> None:
        self.dados[chave] = p
        if p.get("cpf"):
            self.cpf.setdefault(p["cpf"], chave)
            donos = self.cpfs.setdefault(p["cpf"], [])
            if chave not in donos:
                donos.append(chave)
        t = re.sub(r"\D", "", p.get("telefone") or "")
        if len(t) >= 10:
            self.tel.setdefault(t, chave)
        if _tel8(t):
            self.tel8.setdefault(_tel8(t), set()).add(chave)
        n = L.norm(p.get("nome"))
        if n:
            self.nome.setdefault(n, set()).add(chave)
        if _nome2(p.get("nome") or ""):
            self.nome2.setdefault(_nome2(p["nome"]), set()).add(chave)

    def achar(self, cpf=None, tel=None, nome=None, solto: bool = True):
        """The patient's key, or None. `solto` (the agenda, the payments, the notes): first and last name may be
        enough, and the CPF, the strongest key, finds its owner under another name too (a nickname, the social name,
        "Lopes, Maria"), unless that name alone finds someone else (a child who comes with the guardian's CPF). In
        the list of patients, and always for a phone, the first names must agree: children of one family often come
        with the guardian's phone, and sometimes the guardian's CPF."""
        donos = self.cpfs.get(cpf, []) if cpf else []
        for k in donos:
            if self._mesmo_nome(k, nome):
                return k
        if donos and solto:
            outro = self._pelo_nome(nome)
            if outro is not None:
                return outro
            if len(donos) == 1:
                return donos[0]
        t = re.sub(r"\D", "", tel or "")
        if len(t) >= 10 and t in self.tel and self._mesmo_nome(self.tel[t], nome):
            return self._sem_conflito(self.tel[t], cpf)
        if _tel8(t) and len(self.tel8.get(_tel8(t), ())) == 1 and len(t) >= 8 and self._mesmo_nome(next(iter(self.tel8[_tel8(t)])), nome):
            return self._sem_conflito(next(iter(self.tel8[_tel8(t)])), cpf)
        n = L.norm(nome)
        if n and len(self.nome.get(n, ())) == 1:
            return self._sem_conflito(next(iter(self.nome[n])), cpf)
        if solto and _nome2(nome or "") and len(self.nome2.get(_nome2(nome), ())) == 1:
            return self._sem_conflito(next(iter(self.nome2[_nome2(nome)])), cpf)
        return None

    def _pelo_nome(self, nome):
        """The one patient with this whole name, or with this first and last name; None when no one or several."""
        for indice, k in ((self.nome, L.norm(nome)), (self.nome2, _nome2(nome or ""))):
            if k and len(indice.get(k, ())) == 1:
                return next(iter(indice[k]))
        return None

    def _mesmo_nome(self, chave, nome) -> bool:
        """The first names agree (or one is the other's start: "Mari" and "Mariana"), or one side has no name."""
        a = L.norm(nome).split()
        b = L.norm(self.dados.get(chave, {}).get("nome")).split()
        if not a or not b:
            return True
        x, y = sorted((a[0], b[0]), key=len)
        return x == y or (len(x) >= 3 and y.startswith(x))

    def _sem_conflito(self, chave, cpf):
        outro = self.dados.get(chave, {}).get("cpf")
        return None if cpf and outro and outro != cpf else chave


# ------------------------------------------------------------------ the plan: every row, read, checked and placed
CAMPOS_PACIENTE = ("nome", "telefone", "email", "cpf", "nascimento", "genero", "profissao", "rua", "numero", "complemento", "bairro", "endereco", "cep", "cidade", "uf", "valor",
                   "frequencia", "status", "desde", "demanda", "convenio", "tipo", "responsavel_nome", "responsavel_cpf", "emergencia_nome",
                   "emergencia_telefone", "contato_emergencia")
SEMPRE_CHEIOS = {"valor", "frequencia", "status", "desde", "tipo", "nome"}   # have a default: only "sobrescrever" changes them
UNIDADES = {"linha": "Linha", "contato": "Contato", "evento": "Evento", "registro": "Registro", "parágrafo": "Parágrafo"}


class Cartao:
    def __init__(self, chave: str, titulo: str):
        self.chave, self.titulo = chave, titulo
        self.novos = self.completados = self.iguais = self.erros = self.avisos = 0
        self.amostra: list[dict] = []
        self.problemas: list[dict] = []
        self.tabelas: set[str] = set()
        self.extra: dict = {}

    def mostrar(self, d: dict) -> None:
        if len(self.amostra) < 10:
            self.amostra.append(d)

    def problema(self, t: dict | None, i: int | None, texto: str, nivel: str = "erro") -> None:
        if nivel == "erro":
            self.erros += 1
        else:
            self.avisos += 1
        if len(self.problemas) < 150:
            onde = ""
            if t is not None and i is not None:
                onde = f"{UNIDADES.get(t.get('unidade', 'linha'), 'Linha')} {t['origem'][i] if i < len(t['origem']) else i + 1}"
            self.problemas.append({"arquivo": t["arquivo"] if t else "", "tabela": t["nome"] if t else "", "onde": onde,
                                   "texto": texto[:1].upper() + texto[1:], "nivel": nivel})

    def json(self) -> dict:
        return {"chave": self.chave, "titulo": self.titulo, "novos": self.novos, "completados": self.completados, "iguais": self.iguais,
                "problemas": self.erros, "avisos": self.avisos, "amostra": self.amostra, "lista_problemas": self.problemas,
                "tabelas": sorted(self.tabelas), "extra": self.extra}


def _dmy(d) -> str:
    return d.strftime("%d/%m/%Y") if d else ""


def _reais(v) -> str:
    if v is None:
        return ""
    return "R$ " + f"{v:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")


def _endereco_linha(d: dict) -> str:
    """The one line the screens show, as app/main.py makes it from the parts."""
    rua = ", ".join(x for x in (d.get("rua"), d.get("numero"), d.get("complemento")) if x)
    cidade = "/".join(x for x in (d.get("cidade"), d.get("uf")) if x)
    cep = d.get("cep") and f"CEP {d['cep'][:5]}-{d['cep'][5:]}"
    return " - ".join(x for x in (rua, d.get("bairro"), cidade, cep) if x)


_PALAVRAS_SESSAO = re.compile(r"(?i)\b(sess(ão|ao|ões|oes)|atendimento|consulta|psicoterapia|terapia|paciente|online|on-line|presencial|retorno|triagem|"
                              r"avalia(ção|cao)|acolhimento|primeira|1ª|psico)\b")
_PALAVRAS_EVENTO = re.compile(r"(?i)\b(reuni(ão|ao)|dentista|m(é|e)dico|anivers(á|a)rio|almo(ç|c)o|jantar|academia|curso|aula|supervis(ã|a)o|feriado|viagem|"
                              r"f(é|e)rias|banco|mercado|palestra|congresso|cabeleireir[oa]|pilates|yoga|ioga|escola|buscar|levar|anivers|folga|ginecologista|"
                              r"exame|almoco|treino|missa|culto|casamento|formatura)\b")


def _titulo_paciente(titulo: str) -> tuple[str, bool]:
    """The patient's name inside a calendar title ("Sessão - Maria Lopes" gives "Maria Lopes"), and whether it said session."""
    limpo = _PALAVRAS_SESSAO.sub(" ", titulo or "")
    limpo = re.sub(r"[\-–—:|/()\[\]•·,]+", " ", limpo)
    limpo = re.sub(r"\s+", " ", limpo).strip()
    return limpo, limpo != re.sub(r"\s+", " ", re.sub(r"[\-–—:|/()\[\]•·,]+", " ", titulo or "")).strip()


class Plano:
    """What the import would do with the current data: built for the preview, and again inside the import's
    transaction (so it is always checked against the consultório as it is at that moment)."""

    def __init__(self, c, tabelas: list[dict], mapas: dict, opcoes: dict, arquivos: dict[int, dict]):
        self.c, self.tabelas, self.mapas, self.op, self.arquivos = c, tabelas, mapas, opcoes, arquivos
        self.agora = db.now()
        self.hoje = self.agora.date()
        p = self._q1("SELECT valor_sessao, duracao FROM profile WHERE id = 1") or {"valor_sessao": 160, "duracao": 50}
        self.valor_padrao, self.duracao = float(p["valor_sessao"] or 160), int(p["duracao"] or 50)
        self.cartoes = {k: Cartao(k, n) for k, n in CARTOES}
        self.idx = Indice()
        self.existentes: dict[int, dict] = {}
        for r in self._q(f"SELECT id, convenio_id, {', '.join(CAMPOS_PACIENTE)} FROM patients"):
            self.existentes[r["id"]] = r
            self.idx.add(r["id"], r)
        self.novos_pac: dict[str, dict] = {}          # "n1" -> fields
        self.completar: dict[int, dict] = {}           # patient id -> fields to fill
        self.conv_db = {L.norm(r["nome"]): r for r in self._q("SELECT id, nome, registro_ans, cnpj, valor_sessao, prazo_dias, retencao, ativo FROM convenios")}
        self.conv_por_id = {r["id"]: r for r in self.conv_db.values()}
        self.conv_novos: dict[str, dict] = {}          # norm name -> fields
        self.conv_completar: dict[int, dict] = {}
        self.sessoes: list[dict] = []
        self.sess_chaves: set = set()
        self.sess_dia: dict = {}                        # (patient key, date) -> session index
        self.db_sess = {}
        for r in self._q("SELECT a.id, a.patient_id, a.inicio, a.duracao, a.status, (SELECT 1 FROM notes n WHERE n.appointment_id = a.id) tem_nota FROM appointments a"):
            self.db_sess[(r["patient_id"], r["inicio"])] = r
        self.ocupado: dict[str, list] = {}             # date -> [(start, end, who)] of what holds the agenda
        for r in self._q("SELECT a.inicio, a.duracao, p.nome FROM appointments a JOIN patients p ON p.id = a.patient_id "
                         "WHERE a.status IN ('agendada', 'confirmada', 'realizada') AND a.inicio >= ?", self.hoje.isoformat()):
            ini = datetime.fromisoformat(r["inicio"])
            self.ocupado.setdefault(r["inicio"][:10], []).append((ini, ini + timedelta(minutes=r["duracao"]), f"sessão com {r['nome']}"))
        for b in self._q("SELECT inicio, fim, motivo FROM blocks WHERE fim >= ?", self.hoje.isoformat()):
            ini, fim = datetime.fromisoformat(b["inicio"]), datetime.fromisoformat(b["fim"])
            d = ini.date()
            while d <= fim.date():
                self.ocupado.setdefault(d.isoformat(), []).append((ini, fim, f"bloqueio ({b['motivo'] or 'horário bloqueado'})"))
                d += timedelta(days=1)
        self.db_cob = {}
        self.db_cob_pac: dict[int, list] = {}           # patient id -> charges, to find what a statement's payment pays
        for r in self._q("SELECT ch.id, ch.patient_id, ch.vencimento, ch.valor, ch.pago_em, ch.cancelada_em, ch.appointment_id, a.inicio sessao "
                         "FROM charges ch LEFT JOIN appointments a ON a.id = ch.appointment_id"):
            self.db_cob.setdefault((r["patient_id"], r["vencimento"]), []).append(r)
            self.db_cob_pac.setdefault(r["patient_id"], []).append(r)
        self.sess_pac: dict = {}                        # patient key -> indexes in self.sessoes
        self.pagamentos_usados: set = set()             # charges a statement's payment already matched
        self.cobrancas: list[dict] = []
        self.cob_vistas: set = set()                    # (patient key, due day, value) of the charges above
        self.pagar: dict[int, dict] = {}                # existing charge id -> {pago_em, forma}
        self.notas: list[dict] = []
        self.notas_vistas: set = set()
        self.db_notas = {(r["patient_id"], r["data"], r["t"]) for r in self._q("SELECT patient_id, data, substr(texto, 1, 200) t FROM notes")}
        self.regras: list[dict] = []
        self.despesas: list[dict] = []
        # every cost and every entry by (day, value): the ones in the consultório and the ones each file of this import
        # brings. Each stands for one movement and is used up by the one row it is: three Pix of R$ 200 on a day are three
        self.custo_no_dia: dict[tuple, list] = {}
        for r in self._q("SELECT data, valor, descricao FROM despesas"):
            self._movimento(self.custo_no_dia, r["data"], r["valor"], r["descricao"], "db")
        self.db_regras = {L.norm(r["descricao"]): r for r in self._q("SELECT id, descricao FROM custos WHERE fim IS NULL OR fim >= ?", custos.mes_de(self.hoje))}
        self.lancamentos: list[dict] = []
        self.entrada_no_dia: dict[tuple, list] = {}
        for r in self._q("SELECT data, valor, descricao, pagador, patient_id FROM lancamentos WHERE tipo = 'entrada'"):
            self._movimento(self.entrada_no_dia, r["data"], r["valor"], r["descricao"], "db", _de_quem(r["patient_id"], r["pagador"]))
        self.espera: list[dict] = []
        espera_db = self._q("SELECT nome, telefone FROM waitlist")
        self.espera_nomes = {L.norm(r["nome"]) for r in espera_db}
        self.espera_tels = {re.sub(r"\D", "", r["telefone"] or "") for r in espera_db} - {""}
        self.eventos: list[dict] = []
        self.db_eventos = {(L.norm(r["titulo"]), r["inicio"]) for r in self._q("SELECT titulo, inicio FROM eventos")}
        self.fotos: list[dict] = []
        self.imagens_ativas = {r["papel"]: r["n"] for r in self._q("SELECT papel, COUNT(*) n FROM imagens WHERE tirada_em IS NULL GROUP BY papel")}
        self.sem_cobranca_passada = 0
        self.criados_de: dict[str, str] = {}
        self.avisos_cpf: set = set()

    def _q(self, sql, *args) -> list[dict]:
        return [dict(r) for r in self.c.execute(sql, args).fetchall()]

    def _q1(self, sql, *args) -> dict | None:
        r = self.c.execute(sql, args).fetchone()
        return dict(r) if r else None

    # -------------------------------------------------------------- money seen twice
    @staticmethod
    def _movimento(no_dia: dict, data: str, valor: float, descricao: str, origem, quem=None, de: str = "") -> None:
        no_dia.setdefault((data, round(valor, 2)), []).append({"origem": origem, "descricao": descricao, "n": L.norm(descricao), "quem": quem,
                                                               "de": de, "usado": False})

    @staticmethod
    def _igual_a(no_dia: dict, item: dict, origem, solto: bool, so: str | None = None) -> dict | None:
        """The movement already counted that this row is, used up by it: in the consultório or in another file of this
        import (never in the row's own file, whose rows are each their own), with the same words, or with any words
        when `solto` (a bank statement names things its own way), and never someone else's. `so`: "db" or "import"."""
        cands = [x for x in no_dia.get((item["data"].isoformat(), round(item["valor"], 2)), [])
                 if not x["usado"] and x["origem"] != origem and (so is None or (x["origem"] == "db") == (so == "db"))
                 and (x["quem"] is None or item.get("_quem") is None or x["quem"] == item["_quem"])]
        n = L.norm(item["descricao"])
        x = next((x for x in cands if x["n"] == n), None) or (cands[0] if solto and cands else None)
        if x:
            x["usado"] = True
        return x

    @staticmethod
    def _aviso_igual(t, i, card: Cartao, item: dict, x: dict, o_que: str) -> None:
        onde, fim = ("já está no Navid", "não entra de novo") if x["origem"] == "db" else (f"já vem de {x['de']}", "entra uma vez só")
        quanto = f"{o_que} de {_reais(item['valor'])} em {_dmy(item['data'])} (“{item['descricao']}”)"
        if x["n"] == L.norm(item["descricao"]):
            card.problema(t, i, f"{quanto} {onde}: {fim}", "aviso")
        else:
            card.problema(t, i, f"{quanto} é “{x['descricao']}”, que {onde}: {fim}", "aviso")

    # -------------------------------------------------------------- the whole plan
    def montar(self) -> "Plano":
        por_ent: dict[str, list] = {}
        for t in self.tabelas:
            mp = self.mapas.get(t["id"])
            if not mp or mp["entidade"] == "ignorar":
                continue
            por_ent.setdefault(mp["entidade"], []).append((t, Leitor(t, mp)))
            card = {"caixa": "entradas", "sessoes": "sessoes"}.get(mp["entidade"], mp["entidade"])
            if card in self.cartoes:
                self.cartoes[card].tabelas.add(t["id"])
        for t, lt in por_ent.get("convenios", []):
            self._convenios(t, lt)
        for t, lt in por_ent.get("pacientes", []):
            self._pacientes(t, lt)
        self._eventos_ics: list = []
        for t, lt in por_ent.get("sessoes", []):
            self._sessoes(t, lt)
        for t, lt in por_ent.get("cobrancas", []):
            self._cobrancas(t, lt)
        for t, lt in por_ent.get("evolucoes", []):
            self._evolucoes(t, lt)
        for t, lt in por_ent.get("custos", []):
            self._custos(t, lt)
        for t, lt in por_ent.get("entradas", []):
            self._entradas(t, lt)
        for t, lt in por_ent.get("caixa", []):
            self._caixa(t, lt)
        for t, lt in por_ent.get("lista_espera", []):
            self._espera(t, lt)
        for t, lt in por_ent.get("eventos", []):
            self._eventos(t, lt)
        for t, i, ev in self._eventos_ics:
            self._evento(t, i, ev)
        for ent, pares in por_ent.items():  # what changed in a text that was a spreadsheet formula, on its table's card
            card = self.cartoes[{"caixa": "entradas"}.get(ent, ent)]
            for t, lt in pares:
                for i, celula in lt.formulas:
                    card.problema(t, i, f"“{celula[:30]}” parece uma fórmula de planilha: entra como texto, com um apóstrofo na frente", "aviso")
        self._fotos()
        self._depois()
        return self

    # -------------------------------------------------------------- patients
    def _ler_paciente(self, t, lt: Leitor, i: int, linha: list, card: Cartao) -> dict:
        d: dict = {}
        for campo in TIPOS_CAMPO["pacientes"]:
            if not lt.tem(campo):
                continue
            v, prob = lt.ler(linha, campo)
            if prob:
                quem = L.texto(lt.bruto(linha, "nome"))[:40]
                fica = "o paciente entra sem esse dado" if v is None else "o paciente entra assim mesmo"
                card.problema(t, i, f"{prob}{f' ({quem})' if quem else ''}: {fica}", "aviso")
            if v is not None:
                d[campo] = v
        if "nascimento" in d and not (date(self.hoje.year - 110, 1, 1) <= d["nascimento"] <= self.hoje):
            card.problema(t, i, f"a data de nascimento {_dmy(d['nascimento'])} está fora do esperado: o paciente entra sem ela", "aviso")
            d.pop("nascimento")
        if "valor" in d and not (0 < d["valor"] <= 100000):
            d.pop("valor")
        return d

    def _pacientes(self, t: dict, lt: Leitor) -> None:
        card = self.cartoes["pacientes"]
        vistos: dict = {}
        for i, linha in enumerate(t["linhas"]):
            d = self._ler_paciente(t, lt, i, linha, card)
            nome = (d.get("nome") or "").strip()
            if not nome:
                if any(d.get(k) for k in ("telefone", "email", "cpf")):
                    card.problema(t, i, "sem o nome do paciente: a linha ficou de fora")
                continue
            campos = self._campos_paciente(d)
            donos = list(self.idx.cpfs.get(campos.get("cpf"), [])) if campos.get("cpf") else []
            chave = self.idx.achar(campos.get("cpf"), campos.get("telefone"), nome, solto=False)
            if donos and chave not in donos:
                card.problema(t, i, f"o CPF {_cpf(campos['cpf'])} de {nome} também está no cadastro de {self._nome(donos[0])}: confira", "aviso")
            if chave is not None and isinstance(chave, str):
                # the same person twice in what was sent: the second line completes the first
                antes = self.novos_pac[chave]
                for k, v in campos.items():
                    if v not in (None, "") and not antes.get(k):
                        antes[k] = v
                self.idx.add(chave, antes)
                card.problema(t, i, f"{nome} aparece de novo ({vistos.get(chave, 'outra linha')}): as duas linhas viram um paciente só", "aviso")
                continue
            if chave is not None:
                self._completar_paciente(chave, campos, card, t, i)
                continue
            chave = self._novo_paciente(campos, card, t, i)
            vistos[chave] = f"{UNIDADES.get(t['unidade'], 'Linha').lower()} {t['origem'][i]}"

    def _campos_paciente(self, d: dict) -> dict:
        campos = {k: d[k] for k in ("nome", "telefone", "email", "cpf", "genero", "profissao", "numero", "complemento", "bairro", "cep", "cidade", "uf", "valor", "frequencia",
                                    "status", "responsavel_nome", "responsavel_cpf", "emergencia_nome", "emergencia_telefone") if d.get(k) not in (None, "")}
        if d.get("nascimento"):
            campos["nascimento"] = d["nascimento"].isoformat()
        if d.get("desde"):
            campos["desde"] = d["desde"].isoformat()
        demanda = "\n".join(x for x in (d.get("demanda"), d.get("observacoes")) if x)
        if demanda:
            campos["demanda"] = demanda[:1000]
        if d.get("endereco"):
            campos["rua"] = d["endereco"][:200]
        if any(campos.get(k) for k in ("rua", "bairro", "cidade", "uf", "cep")):
            campos["endereco"] = _endereco_linha(campos)
        conv = (d.get("convenio") or "").strip()
        if conv and L.norm(conv) not in SEM_CONVENIO:
            campos["convenio"], campos["tipo"] = conv[:120], "convenio"
            self._convenio_citado(conv)
        if campos.get("emergencia_nome") or campos.get("emergencia_telefone"):
            campos["contato_emergencia"] = ", ".join(x for x in (campos.get("emergencia_nome"), campos.get("emergencia_telefone")) if x)
        return campos

    def _novo_paciente(self, campos: dict, card: Cartao, t: dict | None, i: int | None, citado: str = "") -> str:
        chave = f"n{len(self.novos_pac) + 1}"
        campos = {**campos, "_status_dado": "status" in campos}
        self.novos_pac[chave] = campos
        self.idx.add(chave, campos)
        card.novos += 1
        if citado:
            self.criados_de[chave] = citado
        card.mostrar({"Nome": campos["nome"], "Celular": _fone(campos.get("telefone")), "E-mail": campos.get("email", ""),
                      "CPF": _cpf(campos.get("cpf")), "Nascimento": _dmy(_d(campos.get("nascimento"))),
                      "O que acontece": f"Novo, {citado}" if citado else "Novo"})
        return chave

    def _completar_paciente(self, pid: int, campos: dict, card: Cartao, t, i) -> None:
        atual = {**self.existentes[pid], **(self.completar.get(pid) or {}).get("campos", {})}
        preencher = {}
        for k, v in campos.items():
            if k.startswith("_") or v in (None, ""):
                continue
            velho = atual.get(k)
            if k in ("endereco",):
                continue
            if velho in (None, "") and k not in SEMPRE_CHEIOS:
                preencher[k] = v
            elif self.op.get("sobrescrever") and str(velho) != str(v) and k != "nome":
                preencher[k] = v
        if any(k in preencher for k in ("rua", "numero", "complemento", "bairro", "cidade", "uf", "cep")):
            preencher["endereco"] = _endereco_linha({**atual, **preencher})
        if not preencher:
            card.iguais += 1
            return
        reg = self.completar.setdefault(pid, {"campos": {}})
        if not reg["campos"]:
            card.completados += 1
        reg["campos"].update(preencher)
        nomes = {"telefone": "celular", "email": "e-mail", "cpf": "CPF", "nascimento": "nascimento", "rua": "endereço", "demanda": "queixa",
                 "convenio": "convênio", "responsavel_nome": "responsável", "valor": "valor", "status": "situação"}
        o_que = ", ".join(dict.fromkeys(nomes.get(k, k.replace("_", " ")) for k in preencher if k not in ("endereco", "tipo", "contato_emergencia")))
        card.mostrar({"Nome": self.existentes[pid]["nome"], "Celular": _fone(atual.get("telefone") or preencher.get("telefone")),
                      "E-mail": atual.get("email") or preencher.get("email", ""), "CPF": _cpf(atual.get("cpf") or preencher.get("cpf")),
                      "Nascimento": _dmy(_d(atual.get("nascimento") or preencher.get("nascimento"))), "O que acontece": f"Já existe: completa {o_que}"})

    def _paciente_citado(self, t: dict, lt: Leitor, i: int, linha: list, card: Cartao, onde: str) -> tuple[object, str]:
        """The patient a row of the agenda, the payments or the notes is about: (key or None, name)."""
        cpf, _ = lt.ler(linha, "cpf") if lt.tem("cpf") else (None, None)
        tel, _ = lt.ler(linha, "telefone") if lt.tem("telefone") else (None, None)
        nome, _ = lt.ler(linha, "paciente") if lt.tem("paciente") else (None, None)
        if t.get("tipo") == "ics" and nome:
            nome = _titulo_paciente(nome)[0]
        chave = self.idx.achar(cpf, tel, nome)
        donos = self.idx.cpfs.get(cpf, []) if cpf else []
        if donos and nome and (chave not in donos or not self.idx._mesmo_nome(chave, nome)):
            self._aviso_cpf(t, i, card, cpf, nome, chave, list(donos))
        if chave is not None:
            return chave, self._nome(chave)
        if not nome:
            return None, ""
        if self.op.get("criar_citados"):
            campos = {"nome": nome[:200]}
            if cpf:
                campos["cpf"] = cpf
            if tel:
                campos["telefone"] = tel
            chave = self._novo_paciente(campos, self.cartoes["pacientes"], t, i, citado=onde.replace("na ", "da ").replace("nos ", "dos ").replace("nas ", "das "))
            self.cartoes["pacientes"].problema(t, i, f"{nome} não estava na lista de pacientes: vai ser cadastrado", "aviso")
            return chave, nome
        return None, nome

    def _aviso_cpf(self, t, i, card: Cartao, cpf: str, nome: str, chave, donos: list) -> None:
        """A row whose CPF is someone's in the register under another name: where it goes, said once per name."""
        if (cpf, L.norm(nome)) in self.avisos_cpf:
            return
        self.avisos_cpf.add((cpf, L.norm(nome)))
        if chave in donos:
            texto_ = f"{nome} veio com o CPF {_cpf(cpf)}, que no cadastro é de {self._nome(chave)}: entra como {self._nome(chave)}. Confira"
        elif chave is not None:
            texto_ = (f"o CPF {_cpf(cpf)} de {nome} é de {self._nome(donos[0])} no cadastro, e o nome é de {self._nome(chave)}: "
                      f"entra como {self._nome(chave)}. Confira")
        else:
            texto_ = f"o CPF {_cpf(cpf)} de {nome} já está no cadastro de {self._nome(donos[0])}: confira"
        card.problema(t, i, texto_, "aviso")

    def _nome(self, chave) -> str:
        return (self.novos_pac.get(chave) if isinstance(chave, str) else self.existentes.get(chave) or {}).get("nome", "")

    def _convenio_de(self, chave) -> dict | None:
        """The plan that pays this patient's sessions: {ref: ("id", n) or ("nome", name), valor_sessao, prazo_dias}."""
        novo = (self.completar.get(chave) or {}).get("campos", {}) if isinstance(chave, int) else {}
        p = self.novos_pac[chave] if isinstance(chave, str) else {**self.existentes.get(chave, {}), **novo}
        if p.get("tipo") != "convenio":
            return None
        if isinstance(chave, int) and p.get("convenio_id") and not novo.get("convenio"):
            cv, ref = self.conv_por_id.get(p["convenio_id"]), ("id", p["convenio_id"])
        else:
            n = L.norm(p.get("convenio") or "")
            cv = self.conv_db.get(n) or self.conv_novos.get(n)
            ref = ("id", cv["id"]) if cv and cv.get("id") else ("nome", n)
        if not cv or not cv.get("ativo", 1):
            return None
        return {"ref": ref, "valor_sessao": float(cv.get("valor_sessao") or 0), "prazo_dias": int(cv.get("prazo_dias") or 0)}

    def _valor_paciente(self, chave) -> float:
        if isinstance(chave, str):
            return float(self.novos_pac[chave].get("valor") or self.valor_padrao)
        p = self.existentes.get(chave) or {}
        return float((self.completar.get(chave) or {}).get("campos", {}).get("valor") or p.get("valor") or self.valor_padrao)

    # -------------------------------------------------------------- health plans
    def _convenio_citado(self, nome: str) -> None:
        n = L.norm(nome)
        if n and n not in self.conv_db and n not in self.conv_novos:
            self.conv_novos[n] = {"nome": nome[:120], "_citado": True}
            card = self.cartoes["convenios"]
            card.novos += 1
            card.mostrar({"Nome": nome, "Valor por sessão": "", "Prazo": "", "O que acontece": "Novo, citado nos pacientes"})

    def _convenios(self, t: dict, lt: Leitor) -> None:
        card = self.cartoes["convenios"]
        for i, linha in enumerate(t["linhas"]):
            d = {}
            for campo in TIPOS_CAMPO["convenios"]:
                v, prob = lt.ler(linha, campo)
                if prob:
                    card.problema(t, i, prob, "aviso")
                if v is not None:
                    d[campo] = v
            nome = (d.get("nome") or "").strip()
            if not nome or L.norm(nome) in SEM_CONVENIO:
                continue
            n = L.norm(nome)
            if n in self.conv_db:
                atual = self.conv_db[n]
                fill = {k: v for k, v in d.items() if k != "nome" and v not in (None, "") and not atual.get(k)}
                if fill:
                    self.conv_completar.setdefault(atual["id"], {}).update(fill)
                    card.completados += 1
                else:
                    card.iguais += 1
                continue
            if n in self.conv_novos:
                self.conv_novos[n].update({k: v for k, v in d.items() if v not in (None, "")})
                if not self.conv_novos[n].pop("_citado", False):
                    card.problema(t, i, f"o convênio {nome} aparece de novo: fica um só", "aviso")
                continue
            self.conv_novos[n] = {**d, "nome": nome[:120]}
            card.novos += 1
            card.mostrar({"Nome": nome, "Valor por sessão": _reais(d.get("valor_sessao")), "Prazo": f"{d['prazo_dias']} dias" if d.get("prazo_dias") else "",
                          "O que acontece": "Novo"})

    # -------------------------------------------------------------- the agenda
    def _quando(self, t, lt: Leitor, linha) -> tuple[datetime | None, bool, str | None]:
        """(start, all day?, problem)."""
        if lt.tem("inicio"):
            v, prob = lt.ler(linha, "inicio")
            if prob:
                return None, False, prob
            if v:
                d, h = v
                if h is None and lt.tem("hora"):
                    h, prob = lt.ler(linha, "hora")
                    if prob:
                        return None, False, prob
                if h is None:
                    return datetime.combine(d, time(0)), True, None
                return datetime.combine(d, h), False, None
        d, prob = lt.ler(linha, "data")
        if prob:
            return None, False, prob
        if d is None:
            return None, False, "sem data"
        h, prob = lt.ler(linha, "hora") if lt.tem("hora") else (None, None)
        if prob:
            return None, False, prob
        if h is None:
            return datetime.combine(d, time(0)), True, None
        return datetime.combine(d, h), False, None

    def _ocorrencias(self, t, lt: Leitor, linha, ini: datetime) -> tuple[list[datetime], str | None]:
        """A calendar's repeating event: each date it happens within the window (the past half year, the next weeks)."""
        repete, _ = lt.ler(linha, "repete") if lt.tem("repete") else (None, None)
        if not repete:
            return [ini], None
        ate, _ = lt.ler(linha, "repete_ate") if lt.tem("repete_ate") else (None, None)
        vezes, _ = lt.ler(linha, "vezes") if lt.tem("vezes") else (None, None)
        dias = [int(x) for x in re.findall(r"\d", L.texto(lt.bruto(linha, "dias_semana")))] or [ini.weekday()]
        excecoes = {x.strip()[:16] for x in L.texto(lt.bruto(linha, "excecoes")).split(",") if x.strip()}
        de = datetime.combine(self.hoje - timedelta(weeks=JANELA_PASSADO), time(0))
        fim = datetime.combine(self.hoje + timedelta(weeks=JANELA_FUTURO), time(23, 59))
        if ate:
            fim = min(fim, datetime.combine(ate, time(23, 59)))
        out, n, cortou = [], 0, False
        passo = 14 if repete == "quinzenal" else 7
        dias = [d for d in dias if 0 <= d <= 6] or [ini.weekday()]
        if repete == "mensal":
            d = ini
            pular = (de.year - ini.year) * 12 + de.month - ini.month - 1  # a series from long ago: its old months are not walked
            if pular > 0:
                n, d, cortou = pular, _mais_um_mes(ini, pular), True
            while d <= fim and (vezes is None or n < vezes) and len(out) < 200:
                n += 1
                if d >= de and iso(d) not in excecoes:
                    out.append(d)
                elif d < de:
                    cortou = True
                d = _mais_um_mes(ini, n)
        else:
            semana0 = ini - timedelta(days=ini.weekday())
            k = 0
            pular = (de - semana0).days // passo - 1  # whole periods before the window: counted, not walked
            if pular >= 1:
                ds = sorted(set(dias))
                n = sum(1 for dw in ds if semana0 + timedelta(days=dw) >= ini) + (pular - 1) * len(ds)
                k, cortou = pular, True
            while len(out) < 300:
                base = semana0 + timedelta(days=passo * k)
                if base > fim or (vezes is not None and n >= vezes):
                    break
                for dw in sorted(set(dias)):
                    d = base + timedelta(days=dw)
                    if d < ini or d > fim or (vezes is not None and n >= vezes):
                        continue
                    n += 1
                    if d < de:
                        cortou = True
                        continue
                    if iso(d) not in excecoes:
                        out.append(d)
                k += 1
        aviso = f"repetições antes de {_dmy(de.date())} ficaram de fora" if cortou else None
        return out, aviso

    def _sessoes(self, t: dict, lt: Leitor) -> None:
        card = self.cartoes["sessoes"]
        ics = t.get("tipo") == "ics"
        dur_padrao = self.duracao
        for i, linha in enumerate(t["linhas"]):
            ini, dia_todo, prob = self._quando(t, lt, linha)
            titulo = L.texto(lt.bruto(linha, "paciente"))
            if prob:
                card.problema(t, i, prob + ": a sessão ficou de fora")
                continue
            # a calendar mixes sessions with the rest of life: only what looks like a session is one
            if ics:
                nome_limpo, disse_sessao = _titulo_paciente(titulo)
                chave_existe = self.idx.achar(None, None, nome_limpo) if nome_limpo else None
                sessao = (chave_existe is not None or disse_sessao or L.parece_nome(nome_limpo)) and not _PALAVRAS_EVENTO.search(titulo) and not dia_todo
                if not sessao:
                    if lt.mapa.get("sem_paciente", "evento") == "evento":
                        self._eventos_ics.append((t, i, self._evento_ics(lt, linha, ini, dia_todo)))
                    continue
            elif dia_todo:
                card.problema(t, i, "sem a hora da sessão: ficou de fora")
                continue
            chave, nome = self._paciente_citado(t, lt, i, linha, card, "na agenda")
            if chave is None:
                card.problema(t, i, f"não achei o paciente {nome}: a sessão ficou de fora" if nome else "sem o paciente: a sessão ficou de fora")
                continue
            dur, _ = lt.ler(linha, "duracao") if lt.tem("duracao") else (None, None)
            if not dur and lt.tem("fim"):
                fim_v = lt.bruto(linha, "fim")
                fd, fh, _ = L.ler_data(fim_v) if isinstance(fim_v, str) and len(fim_v) > 8 else (None, None, None)
                if fh is None:
                    fh, _ = L.ler_hora(fim_v)
                if fh:
                    dur = int((datetime.combine(fd or ini.date(), fh) - ini).total_seconds() // 60)
            dur = int(dur) if dur and 10 <= dur <= 480 else dur_padrao
            status, prob = lt.ler(linha, "status") if lt.tem("status") else (None, None)
            if prob:
                card.problema(t, i, prob, "aviso")
            valor, prob = lt.ler(linha, "valor") if lt.tem("valor") else (None, None)
            if prob:
                card.problema(t, i, prob + ": a sessão entra sem valor", "aviso")
            if valor is not None and valor < 0:
                valor = abs(valor)
            pago, _ = lt.ler(linha, "pago") if lt.tem("pago") else (None, None)
            pago_em, prob = lt.ler(linha, "pago_em") if lt.tem("pago_em") else (None, None)
            forma, _ = lt.ler(linha, "forma") if lt.tem("forma") else (None, None)
            obs, prob = lt.ler(linha, "observacoes") if lt.tem("observacoes") else (None, None)
            if prob:
                card.problema(t, i, prob + ": a sessão entra sem a observação", "aviso")
            ocorrencias, aviso = self._ocorrencias(t, lt, linha, ini) if ics else ([ini], None)
            if aviso:
                card.problema(t, i, f"{titulo}: {aviso}", "aviso")
            for quando in ocorrencias:
                self._sessao(t, i, chave, nome, quando, dur, status, valor, pago, pago_em, forma, card, obs)

    def _sessao(self, t, i, chave, nome, quando: datetime, dur, status, valor, pago, pago_em, forma, card: Cartao, obs: str | None = None) -> None:
        futura = quando > self.agora
        st = status
        if st is None:
            st = "agendada" if futura else "realizada"
        elif futura and st in ("realizada", "faltou"):
            card.problema(t, i, f"a sessão de {nome} em {_dmy(quando)} está no futuro mas veio como {VALORES['status_sessao'][st].lower()}: entra como a confirmar", "aviso")
            st = "agendada"
        elif not futura and st in ("agendada", "confirmada"):
            st = "realizada"  # what was on the agenda and already passed happened, unless the sheet said otherwise
        k = (chave, iso(quando))
        if k in self.sess_chaves or (isinstance(chave, int) and (chave, iso(quando)) in self.db_sess):
            card.iguais += 1
            return
        if len(self.sessoes) >= MAX_SESSOES:
            if not card.extra.get("limite"):
                card.extra["limite"] = True
                card.problema(t, i, f"uma importação traz até {MAX_SESSOES:,} sessões: as seguintes ficaram de fora".replace(",", "."))
            return
        if not (date(2000, 1, 1) <= quando.date() <= self.hoje + timedelta(days=730)):
            card.problema(t, i, f"a data {_dmy(quando)} está fora do esperado: confira o formato das datas")
            return
        if futura and st in ("agendada", "confirmada"):
            fim = quando + timedelta(minutes=dur)
            for a, b, quem in self.ocupado.get(quando.date().isoformat(), []):
                if a < fim and quando < b:
                    card.problema(t, i, f"{nome} em {_dmy(quando)} às {quando.strftime('%H:%M')}: o horário já tem {quem}. A sessão ficou de fora")
                    card.extra["conflitos"] = card.extra.get("conflitos", 0) + 1
                    return
            self.ocupado.setdefault(quando.date().isoformat(), []).append((quando, fim, f"sessão com {nome} (deste arquivo)"))
        self.sess_chaves.add(k)
        s = {"chave": chave, "inicio": quando, "duracao": dur, "status": st, "cobranca": None, "obs": (obs or "").strip()[:2000]}
        if self.op.get("cobrancas_das_sessoes") and st != "cancelada":
            conv = self._convenio_de(chave)
            v = valor if valor is not None else (((conv or {}).get("valor_sessao") or self._valor_paciente(chave)) if futura else None)
            if v is None and st == "realizada":
                self.sem_cobranca_passada += 1
            if v is not None and v > 0:
                pg = pago_em or (quando.date() if pago else None)
                s["cobranca"] = {"valor": v, "pago_em": pg, "forma": (forma or ("convenio" if conv and pg else "")), "vencimento": quando.date(),
                                 "convenio": conv["ref"] if conv else None, "prazo": conv["prazo_dias"] if conv else 0}
        self.sessoes.append(s)
        self.sess_dia.setdefault((chave, quando.date()), len(self.sessoes) - 1)
        self.sess_pac.setdefault(chave, []).append(len(self.sessoes) - 1)
        card.novos += 1
        card.extra["futuras" if futura else "passadas"] = card.extra.get("futuras" if futura else "passadas", 0) + 1
        cob = s["cobranca"]
        card.mostrar({"Paciente": nome, "Data": _dmy(quando), "Hora": quando.strftime("%H:%M"), "Situação": VALORES["status_sessao"][st],
                      "Valor": _reais(cob["valor"]) if cob else "", "Pagamento": ("Pago" if cob and cob["pago_em"] else "Em aberto") if cob else "Sem cobrança"})

    def _evento_ics(self, lt: Leitor, linha, ini: datetime, dia_todo: bool) -> dict:
        fim = None
        fim_v = lt.bruto(linha, "fim")
        if fim_v:
            fd, fh, _ = L.ler_data(fim_v)
            if fd:
                fim = datetime.combine(fd, fh or time(0))
        repete, _ = lt.ler(linha, "repete") if lt.tem("repete") else (None, None)
        ate, _ = lt.ler(linha, "repete_ate") if lt.tem("repete_ate") else (None, None)
        return {"titulo": L.texto(lt.bruto(linha, "paciente"))[:200] or "Evento", "inicio": ini, "fim": fim, "dia_todo": dia_todo,
                "local": L.texto(lt.bruto(linha, "local"))[:200], "notas": L.texto(lt.bruto(linha, "observacoes"))[:2000],
                "repete": repete or "", "repete_ate": ate}

    # -------------------------------------------------------------- charges and payments
    def _cobrancas(self, t: dict, lt: Leitor) -> None:
        card = self.cartoes["cobrancas"]
        for i, linha in enumerate(t["linhas"]):
            valor, prob = lt.ler(linha, "valor")
            if prob or valor is None:
                card.problema(t, i, (prob or "sem valor") + ": a linha ficou de fora")
                continue
            valor = abs(valor)
            if valor == 0:
                card.problema(t, i, "valor zero: a linha ficou de fora", "aviso")
                continue
            venc, prob = lt.ler(linha, "vencimento") if lt.tem("vencimento") else (None, None)
            pago_em, prob2 = lt.ler(linha, "pago_em") if lt.tem("pago_em") else (None, None)
            if prob or prob2:
                card.problema(t, i, (prob or prob2) + ": a linha ficou de fora")
                continue
            pago, _ = lt.ler(linha, "pago") if lt.tem("pago") else (None, None)
            status, _ = lt.ler(linha, "status") if lt.tem("status") else (None, None)
            if status == "cancelada":
                card.iguais += 1
                continue
            venc = venc or pago_em
            if venc is None:
                card.problema(t, i, "sem data: a linha ficou de fora")
                continue
            if pago is None and status is not None:
                pago = status == "pago"
            if pago is None and not lt.tem("pago") and not lt.tem("status") and pago_em is None:
                pago = True  # a list of payments without a status column is a list of what was paid
            pg = pago_em or (venc if pago else None)
            forma, _ = lt.ler(linha, "forma") if lt.tem("forma") else (None, None)
            chave, nome = self._paciente_citado(t, lt, i, linha, card, "nos pagamentos")
            if chave is None:
                card.problema(t, i, f"não achei o paciente {nome}: a cobrança ficou de fora" if nome else "sem o paciente: a cobrança ficou de fora")
                continue
            desc = (lt.ler(linha, "descricao")[0] if lt.tem("descricao") else None) or f"Sessão de {venc.strftime('%d/%m')}"
            # the same charge may already come from the agenda (this import) or exist in the consultório
            s_idx = self.sess_dia.get((chave, venc))
            if s_idx is not None and not self.sessoes[s_idx]["cobranca"] and self.sessoes[s_idx]["status"] != "cancelada":
                self.sessoes[s_idx]["cobranca"] = {"valor": valor, "pago_em": pg, "forma": forma or "", "vencimento": venc}
                card.novos += 1
                card.mostrar({"Paciente": nome, "Vencimento": _dmy(venc), "Valor": _reais(valor), "Situação": "Paga" if pg else "Em aberto",
                              "O que acontece": "Nova, ligada à sessão da agenda"})
                continue
            if s_idx is not None and self.sessoes[s_idx]["cobranca"] and abs(self.sessoes[s_idx]["cobranca"]["valor"] - valor) < 0.01:
                cob = self.sessoes[s_idx]["cobranca"]
                if pg and not cob["pago_em"]:
                    cob["pago_em"], cob["forma"] = pg, forma or cob["forma"]
                    card.completados += 1
                    card.mostrar({"Paciente": nome, "Vencimento": _dmy(venc), "Valor": _reais(valor), "Situação": "Paga", "O que acontece": "Marca como paga a sessão da agenda"})
                else:
                    card.iguais += 1
                continue
            if isinstance(chave, int):
                ja = [c for c in self.db_cob.get((chave, venc.isoformat()), []) if abs(c["valor"] - valor) < 0.01 and not c["cancelada_em"]]
                if ja:
                    c0 = ja[0]
                    if pg and not c0["pago_em"] and c0["id"] not in self.pagar:
                        self.pagar[c0["id"]] = {"pago_em": pg.isoformat(), "forma": forma or ""}
                        card.completados += 1
                        card.mostrar({"Paciente": nome, "Vencimento": _dmy(venc), "Valor": _reais(valor), "Situação": "Paga", "O que acontece": "Já existe: marca como paga"})
                    else:
                        card.iguais += 1
                    continue
            if (chave, venc, round(valor, 2)) in self.cob_vistas:
                card.iguais += 1
                continue
            self.cob_vistas.add((chave, venc, round(valor, 2)))
            self.cobrancas.append({"chave": chave, "descricao": desc[:200], "valor": valor, "vencimento": venc, "pago_em": pg, "forma": forma or ""})
            card.novos += 1
            card.mostrar({"Paciente": nome, "Vencimento": _dmy(venc), "Valor": _reais(valor), "Situação": "Paga" if pg else "Em aberto", "O que acontece": "Nova"})

    # -------------------------------------------------------------- notes
    def _evolucoes(self, t: dict, lt: Leitor) -> None:
        card = self.cartoes["evolucoes"]
        for i, linha in enumerate(t["linhas"]):
            texto_, prob = lt.ler(linha, "texto")
            if prob:  # never lost in silence: the record is the psychologist's
                card.problema(t, i, prob + ": a evolução ficou de fora")
            if not texto_ or not texto_.strip():
                continue
            d, prob = lt.ler(linha, "data") if lt.tem("data") else (None, None)
            if prob:
                card.problema(t, i, prob + ": a evolução ficou de fora")
                continue
            if d is None:
                card.problema(t, i, "sem data: a evolução ficou de fora")
                continue
            if d > self.hoje:
                card.problema(t, i, f"a data {_dmy(d)} está no futuro: a evolução ficou de fora")
                continue
            chave, nome = self._paciente_citado(t, lt, i, linha, card, "nas evoluções")
            if chave is None:
                card.problema(t, i, f"não achei o paciente {nome}: a evolução ficou de fora" if nome else "sem o paciente: a evolução ficou de fora")
                continue
            if isinstance(chave, int) and (chave, d.isoformat(), texto_.strip()[:200]) in self.db_notas:
                card.iguais += 1
                continue
            if (chave, d, texto_.strip()[:200]) in self.notas_vistas:
                card.iguais += 1
                continue
            self.notas_vistas.add((chave, d, texto_.strip()[:200]))
            self.notas.append({"chave": chave, "data": d, "texto": texto_.strip()})
            card.novos += 1
            trecho = texto_.strip().replace("\n", " ")
            card.mostrar({"Paciente": nome, "Data": _dmy(d), "Trecho": trecho[:90] + ("..." if len(trecho) > 90 else "")})
        if not self.op.get("importar_evolucoes"):
            card.extra["desligado"] = True

    # -------------------------------------------------------------- costs
    def _custos(self, t: dict, lt: Leitor) -> None:
        card = self.cartoes["custos"]
        grupos: dict[str, list] = {}
        for i, linha in enumerate(t["linhas"]):
            valor, prob = lt.ler(linha, "valor")
            if prob or valor is None:
                card.problema(t, i, (prob or "sem valor") + ": o custo ficou de fora")
                continue
            valor = abs(valor)
            if valor == 0:
                continue
            desc = (lt.ler(linha, "descricao")[0] if lt.tem("descricao") else None) or ""
            forn = (lt.ler(linha, "fornecedor")[0] if lt.tem("fornecedor") else None) or ""
            cat_txt = L.texto(lt.bruto(linha, "categoria"))
            cat, _ = lt.ler(linha, "categoria") if lt.tem("categoria") else (None, None)
            cat = cat or categoria_de(desc) or categoria_de(forn) or "outros"
            desc = desc or forn or cat_txt or custos.NOMES.get(cat, "Custo")
            if forn and forn.lower() not in desc.lower():
                desc = f"{desc} ({forn})"
            d, prob = lt.ler(linha, "data") if lt.tem("data") else (None, None)
            if prob:
                card.problema(t, i, prob + ": o custo ficou de fora")
                continue
            d = d or self.hoje
            rec, _ = lt.ler(linha, "recorrente") if lt.tem("recorrente") else (None, None)
            pago, _ = lt.ler(linha, "pago") if lt.tem("pago") else (None, None)
            pago = (d <= self.hoje) if pago is None else pago
            dedut, _ = lt.ler(linha, "dedutivel") if lt.tem("dedutivel") else (None, None)
            item = {"descricao": desc[:200], "categoria": cat, "valor": valor, "data": d, "pago": pago,
                    "dedutivel": dedut if dedut is not None else next((x[3] for x in custos.CATEGORIAS if x[1] == cat), False), "t": t, "i": i}
            if rec:
                grupos.setdefault(L.norm(desc), []).append(item)
            else:
                self._despesa(item, card)
        for itens in grupos.values():
            self._regra(itens, card)

    def _despesa(self, item: dict, card: Cartao, caixa: bool = False) -> None:
        t = item["t"]
        x = self._igual_a(self.custo_no_dia, item, _origem(t), solto=caixa)
        if x:
            card.iguais += 1
            self._aviso_igual(t, item["i"], card, item, x, "o custo" if not caixa else "a saída")
            return
        self._movimento(self.custo_no_dia, item["data"].isoformat(), item["valor"], item["descricao"], _origem(t), de=f"“{t['arquivo']}”")
        self.despesas.append(item)
        card.novos += 1
        card.mostrar({"Descrição": item["descricao"], "Categoria": custos.NOMES.get(item["categoria"], "Outros"), "Valor": _reais(item["valor"]),
                      "Data": _dmy(item["data"]), "Como": "Do livro-caixa" if caixa else "Só uma vez", "Paga": "Sim" if item["pago"] else "Não"})

    def _regra(self, itens: list[dict], card: Cartao) -> None:
        itens.sort(key=lambda x: x["data"])
        ultimo = itens[-1]
        if L.norm(ultimo["descricao"]) in self.db_regras:
            card.iguais += len(itens)
            card.problema(ultimo["t"], ultimo["i"], f"{ultimo['descricao']} já é um custo que se repete na clínica: ficou como está", "aviso")
            return
        inicio = custos.mes_de(itens[0]["data"])
        atual = custos.mes_de(self.hoje)
        por_mes = {custos.mes_de(x["data"]): x for x in itens}
        meses, m = [], inicio
        while m <= max(atual, max(por_mes)) and len(meses) < 240:
            x = por_mes.get(m)
            if x:
                meses.append({"mes": m, "data": x["data"], "valor": x["valor"], "paga_em": x["data"] if x["pago"] else None, "pulada": 0})
                self._movimento(self.custo_no_dia, x["data"].isoformat(), x["valor"], ultimo["descricao"], _origem(x["t"]), de=f"“{x['t']['arquivo']}”")
            elif m < atual:
                meses.append({"mes": m, "data": date.fromisoformat(custos._dia(m, ultimo["data"].day)), "valor": ultimo["valor"], "paga_em": None, "pulada": 1})
            m = custos.soma(m, 1)
        self.regras.append({"descricao": ultimo["descricao"], "categoria": ultimo["categoria"], "valor": ultimo["valor"], "dia": ultimo["data"].day,
                            "inicio": inicio, "dedutivel": ultimo["dedutivel"], "meses": meses})
        card.novos += 1
        card.extra["regras"] = card.extra.get("regras", 0) + 1
        card.mostrar({"Descrição": ultimo["descricao"], "Categoria": custos.NOMES.get(ultimo["categoria"], "Outros"), "Valor": _reais(ultimo["valor"]),
                      "Data": f"Todo dia {ultimo['data'].day}", "Como": "Todo mês", "Paga": _meses_pagos(sum(1 for x in meses if x["paga_em"]))})

    # -------------------------------------------------------------- income
    def _entrada(self, t, i, item: dict, card: Cartao, caixa: bool = False) -> None:
        origem, de = _origem(t), f"“{t['arquivo']}”"
        item["_quem"] = _de_quem(item.get("chave"), item.get("pagador") or item.get("_nome"))  # the payer first: what Navid keeps
        # money already counted: with the same words, in the consultório or another file; a statement's row with any
        # words, when another file brought it (before a session takes it as its payment) or, after that, Navid has it
        x = self._igual_a(self.entrada_no_dia, item, origem, solto=False)
        if not x and caixa:
            x = self._igual_a(self.entrada_no_dia, item, origem, solto=True, so="import")
        if not x and item.get("chave") is not None and self._pagamento_de_sessao(t, i, item, card):
            # another file may show the same payment again
            self._movimento(self.entrada_no_dia, item["data"].isoformat(), item["valor"], item["descricao"], origem, item["_quem"], de)
            return
        if not x and caixa:
            x = self._igual_a(self.entrada_no_dia, item, origem, solto=True, so="db")
        if x:
            card.iguais += 1
            self._aviso_igual(t, i, card, item, x, "a entrada")
            return
        self._movimento(self.entrada_no_dia, item["data"].isoformat(), item["valor"], item["descricao"], origem, item["_quem"], de)
        self.lancamentos.append(item)
        card.novos += 1
        card.mostrar({"Descrição": item["descricao"], "Valor": _reais(item["valor"]), "Data": _dmy(item["data"]),
                      "Quem pagou": item.get("pagador") or item.get("convenio_nome") or self._nome(item.get("chave")) or "",
                      "Recebida": "Sim" if item["pago_em"] else "Não"})

    def _pagamento_de_sessao(self, t, i, item: dict, card: Cartao) -> bool:
        """A patient's money in a statement is the payment of one of their sessions (of this import or already in
        Navid) with the same value, within a week of it: it marks that charge paid instead of coming in twice. The
        nearest session wins (the one before the money when two are as near), whatever the order of the rows, and
        never one still to come: money paid ahead of it is an entry of its own."""
        chave, d, v = item["chave"], item["data"], round(item["valor"], 2)
        cands = []
        for si in self.sess_pac.get(chave, []):
            cob, dia = self.sessoes[si]["cobranca"], self.sessoes[si]["inicio"].date()
            if cob and ("s", si) not in self.pagamentos_usados and abs(cob["valor"] - v) < 0.01 and abs((dia - d).days) <= 7 and dia <= self.hoje:
                cands.append((abs((dia - d).days), dia > d, bool(cob["pago_em"]), "s", si))
        cob_db = {}
        if isinstance(chave, int):
            for c in self.db_cob_pac.get(chave, []):
                dia = date.fromisoformat((c["sessao"] or c["vencimento"])[:10])
                if ("c", c["id"]) in self.pagamentos_usados or c["cancelada_em"] or abs(c["valor"] - v) >= 0.01 or abs((dia - d).days) > 7 or dia > self.hoje:
                    continue
                cob_db[c["id"]] = c
                cands.append((abs((dia - d).days), dia > d, bool(c["pago_em"] or c["id"] in self.pagar), "c", c["id"]))
        if not cands:
            return False
        *_, fonte, ref = min(cands)
        self.pagamentos_usados.add((fonte, ref))
        if fonte == "s":
            s = self.sessoes[ref]
            if not s["cobranca"]["pago_em"]:
                s["cobranca"]["pago_em"] = d
                card.completados += 1
            else:
                card.iguais += 1
            card.problema(t, i, f"{_reais(v)} em {_dmy(d)} é o pagamento da sessão de {self._nome(chave)} em {_dmy(s['inicio'])}: "
                                "entra como pagamento dela, não como outra entrada", "aviso")
            return True
        c = cob_db[ref]
        if not c["pago_em"] and c["id"] not in self.pagar:
            self.pagar[c["id"]] = {"pago_em": d.isoformat(), "forma": ""}
            card.completados += 1
        else:
            card.iguais += 1
        card.problema(t, i, f"{_reais(v)} em {_dmy(d)} é o pagamento da cobrança de {self._nome(chave)} de {_dmy(_d(c['vencimento']))}, "
                            "que já está no Navid: não entra como outra entrada", "aviso")
        return True

    def _entradas(self, t: dict, lt: Leitor) -> None:
        card = self.cartoes["entradas"]
        for i, linha in enumerate(t["linhas"]):
            valor, prob = lt.ler(linha, "valor")
            if prob or valor is None:
                card.problema(t, i, (prob or "sem valor") + ": a entrada ficou de fora")
                continue
            if valor < 0:
                card.problema(t, i, f"o valor {_reais(valor)} é negativo, parece uma saída: ficou de fora. "
                                    "Se a tabela é um extrato, escolha Livro-caixa em “Esta tabela tem”")
                continue
            if valor == 0:
                continue
            d, prob = lt.ler(linha, "data")
            if prob or d is None:
                card.problema(t, i, (prob or "sem data") + ": a entrada ficou de fora")
                continue
            rec, _ = lt.ler(linha, "recebido") if lt.tem("recebido") else (None, None)
            rec = (d <= self.hoje) if rec is None else rec
            pagador = (lt.ler(linha, "pagador")[0] if lt.tem("pagador") else None) or ""
            doc, prob = lt.ler(linha, "pagador_doc") if lt.tem("pagador_doc") else (None, None)
            if prob:
                card.problema(t, i, prob, "aviso")
            conv = (lt.ler(linha, "convenio")[0] if lt.tem("convenio") else None) or ""
            if conv and L.norm(conv) not in SEM_CONVENIO:
                self._convenio_citado(conv)
            else:
                conv = ""
            chave, quem = None, ""
            if lt.tem("paciente") and lt.bruto(linha, "paciente"):
                quem = lt.ler(linha, "paciente")[0] or ""
                chave = self.idx.achar(None, None, quem)
            desc = (lt.ler(linha, "descricao")[0] if lt.tem("descricao") else None) or pagador or conv or "Entrada"
            retido, _ = lt.ler(linha, "retido") if lt.tem("retido") else (None, None)
            self._entrada(t, i, {"descricao": desc[:200], "valor": valor, "data": d, "pago_em": d if rec else None, "pagador": pagador[:200], "_nome": quem,
                                 "pagador_doc": doc or "", "convenio_nome": conv, "chave": chave, "retido": abs(retido or 0),
                                 "categoria": (lt.ler(linha, "categoria")[0] if lt.tem("categoria") else None) or "",
                                 "origem": "convenio" if conv else "paciente" if chave is not None else "externo"}, card)

    def _caixa(self, t: dict, lt: Leitor) -> None:
        ent, cus = self.cartoes["entradas"], self.cartoes["custos"]
        cus.tabelas.add(t["id"])
        for i, linha in enumerate(t["linhas"]):
            d, prob = lt.ler(linha, "data")
            if prob or d is None:
                ent.problema(t, i, (prob or "sem data") + ": o lançamento ficou de fora")
                continue
            entrada, _ = lt.ler(linha, "entrada") if lt.tem("entrada") else (None, None)
            saida, _ = lt.ler(linha, "saida") if lt.tem("saida") else (None, None)
            if entrada is None and saida is None and lt.tem("valor"):
                v, prob = lt.ler(linha, "valor")
                tipo, _ = lt.ler(linha, "tipo") if lt.tem("tipo") else (None, None)
                if v is not None:
                    if tipo == "saida" or (tipo is None and v < 0):
                        saida = abs(v)
                    else:
                        entrada = abs(v)
            desc = (lt.ler(linha, "descricao")[0] if lt.tem("descricao") else None) or ""
            cat_txt = (lt.ler(linha, "categoria")[0] if lt.tem("categoria") else None) or ""
            quem = (lt.ler(linha, "paciente")[0] if lt.tem("paciente") else None) or ""
            if entrada:
                chave = self.idx.achar(None, None, quem) if quem else None
                texto_ = desc if chave is not None or not quem or L.norm(quem) in L.norm(desc) else f"{desc} ({quem})" if desc else quem
                self._entrada(t, i, {"descricao": (texto_ or "Entrada")[:200], "valor": abs(entrada), "data": d, "pago_em": d if d <= self.hoje else None,
                                     "pagador": "" if chave is not None else quem[:200], "_nome": quem, "pagador_doc": "", "convenio_nome": "", "chave": chave, "retido": 0,
                                     "categoria": cat_txt[:80], "origem": "paciente" if chave is not None else "externo"}, ent, caixa=True)
            if saida:
                cat = categoria_de(cat_txt) or categoria_de(desc) or categoria_de(quem) or "outros"
                texto_ = f"{desc} ({quem})" if desc and quem and L.norm(quem) not in L.norm(desc) else desc or quem
                self._despesa({"descricao": (texto_ or custos.NOMES.get(cat, "Saída"))[:200], "categoria": cat, "valor": abs(saida), "data": d,
                               "pago": d <= self.hoje, "dedutivel": next((x[3] for x in custos.CATEGORIAS if x[1] == cat), False), "t": t, "i": i}, cus, caixa=True)

    # -------------------------------------------------------------- waiting list and events
    def _espera(self, t: dict, lt: Leitor) -> None:
        card = self.cartoes["lista_espera"]
        for i, linha in enumerate(t["linhas"]):
            nome = (lt.ler(linha, "nome")[0] or "").strip()
            if not nome:
                continue
            tel, prob = lt.ler(linha, "telefone") if lt.tem("telefone") else (None, None)
            if prob:
                card.problema(t, i, prob, "aviso")
            n, digitos = L.norm(nome), re.sub(r"\D", "", tel or "")
            if n in self.espera_nomes or (digitos and digitos in self.espera_tels):
                card.iguais += 1
                continue
            if self.idx.achar(None, tel, nome, solto=False) is not None:
                card.problema(t, i, f"{nome} já é paciente: ficou fora da lista de espera", "aviso")
                card.iguais += 1
                continue
            d, _ = lt.ler(linha, "data") if lt.tem("data") else (None, None)
            item = {"nome": nome[:200], "telefone": tel or "", "preferencia": (lt.ler(linha, "preferencia")[0] or "")[:200] if lt.tem("preferencia") else "",
                    "mensagem": (lt.ler(linha, "mensagem")[0] or "")[:2000] if lt.tem("mensagem") else "", "data": d}
            self.espera.append(item)
            self.espera_nomes.add(n)
            card.novos += 1
            card.mostrar({"Nome": item["nome"], "Celular": _fone(item["telefone"]), "Preferência": item["preferencia"], "Desde": _dmy(d)})

    def _eventos(self, t: dict, lt: Leitor) -> None:
        for i, linha in enumerate(t["linhas"]):
            titulo = (lt.ler(linha, "titulo")[0] or "").strip()
            if not titulo:
                continue
            ini, dia_todo, prob = self._quando(t, lt, linha)
            if prob:
                self.cartoes["eventos"].problema(t, i, prob + ": o evento ficou de fora")
                continue
            fim = None
            if lt.tem("fim") and not dia_todo:
                h, _ = lt.ler(linha, "fim")
                if h:
                    fim = datetime.combine(ini.date(), h)
            d_todo, _ = lt.ler(linha, "dia_todo") if lt.tem("dia_todo") else (None, None)
            repete, _ = lt.ler(linha, "repete") if lt.tem("repete") else (None, None)
            ate, _ = lt.ler(linha, "repete_ate") if lt.tem("repete_ate") else (None, None)
            self._evento(t, i, {"titulo": titulo[:200], "inicio": ini, "fim": fim, "dia_todo": bool(dia_todo or d_todo),
                                "local": (lt.ler(linha, "local")[0] or "") if lt.tem("local") else "",
                                "notas": (lt.ler(linha, "notas")[0] or "") if lt.tem("notas") else "", "repete": repete or "", "repete_ate": ate})

    def _evento(self, t, i, ev: dict) -> None:
        card = self.cartoes["eventos"]
        card.tabelas.add(t["id"])
        inicio = ev["inicio"].date().isoformat() if ev["dia_todo"] else iso(ev["inicio"])
        k = (L.norm(ev["titulo"]), inicio)
        if k in self.db_eventos:
            card.iguais += 1
            return
        if ev["repete"] == "" and ev["inicio"].date() < self.hoje - timedelta(days=365):
            card.iguais += 1  # a one-off event over a year old says nothing to the agenda of now
            card.extra["antigos"] = card.extra.get("antigos", 0) + 1
            return
        ev["_inicio"] = inicio
        self.db_eventos.add(k)
        self.eventos.append(ev)
        card.novos += 1
        card.mostrar({"Título": ev["titulo"], "Quando": _dmy(ev["inicio"]) + ("" if ev["dia_todo"] else " às " + ev["inicio"].strftime("%H:%M")),
                      "Repete": VALORES["repete"].get(ev["repete"], "Não")})

    # -------------------------------------------------------------- pictures for the consultório
    def _fotos(self) -> None:
        card = self.cartoes["fotos"]
        for a in self.arquivos.values():
            if a["tipo"] != "imagem":
                continue
            card.tabelas.add(f"{a['id']}")
            if a.get("foto") in ("espaco", "logo"):
                limite = personalizar.MAX_BYTES[a["foto"]]
                if a["bytes"] > limite:
                    card.problema(None, None, f"{a['nome']}: a imagem passou de {limite // 1000} KB para {('logo' if a['foto'] == 'logo' else 'foto do espaço')}", "erro")
                    continue
                limite_n = personalizar.MAX_ATIVAS.get(a["foto"])
                if limite_n and self.imagens_ativas.get(a["foto"], 0) >= limite_n:
                    card.problema(None, None, f"{a['nome']}: a clínica já tem {limite_n} imagens desse tipo. Tire alguma em Configurações, Personalizar com IA.")
                    continue
                self.imagens_ativas[a["foto"]] = self.imagens_ativas.get(a["foto"], 0) + 1
                self.fotos.append({"arquivo_id": a["id"], "papel": a["foto"], "mime": a["mime"]})
                card.novos += 1
                card.mostrar({"Arquivo": a["nome"], "Vai para": "Logo" if a["foto"] == "logo" else "Fotos do espaço"})

    # -------------------------------------------------------------- after every row
    def _depois(self) -> None:
        """The status and the start of the new patients, from what the agenda brought."""
        ultima, primeira, futuras = {}, {}, set()
        for s in self.sessoes:
            k = s["chave"]
            if s["status"] == "realizada":
                ultima[k] = max(ultima.get(k, s["inicio"]), s["inicio"])
            if s["status"] != "cancelada":
                primeira[k] = min(primeira.get(k, s["inicio"]), s["inicio"])
            if s["inicio"] > self.agora and s["status"] in ("agendada", "confirmada"):
                futuras.add(k)
        corte = self.agora - timedelta(days=90)
        altas = 0
        for k, p in self.novos_pac.items():
            if not p.get("desde"):
                p["desde"] = (primeira[k].date() if k in primeira else self.hoje).isoformat()
            if self.op.get("alta_sem_sessao") and not p.get("_status_dado") and k in ultima and ultima[k] < corte and k not in futuras:
                p["status"] = "alta"
                altas += 1
        if altas:
            self.cartoes["pacientes"].extra["altas"] = altas
        if self.sem_cobranca_passada:
            self.cartoes["sessoes"].extra["sem_valor"] = self.sem_cobranca_passada
        cob = self.cartoes["cobrancas"]
        das_sessoes = sum(1 for s in self.sessoes if s["cobranca"])
        if das_sessoes:
            cob.extra["das_sessoes"] = das_sessoes
            self.cartoes["sessoes"].extra["cobrancas"] = das_sessoes
        abertas_antigas = sum(1 for s in self.sessoes if s["cobranca"] and not s["cobranca"]["pago_em"] and s["inicio"].date() < self.hoje)
        abertas_antigas += sum(1 for c in self.cobrancas if not c["pago_em"] and c["vencimento"] < self.hoje)
        if abertas_antigas:
            cob.extra["abertas_antigas"] = abertas_antigas

    # -------------------------------------------------------------- what the screen and the check see
    def resumo(self) -> dict:
        cards = [c.json() for c in self.cartoes.values() if c.novos or c.completados or c.iguais or c.erros or c.avisos or c.tabelas]
        total = {k: sum(getattr(c, k) for c in self.cartoes.values()) for k in ("novos", "completados", "iguais", "erros", "avisos")}
        total["cobrancas_sessoes"] = self.cartoes["sessoes"].extra.get("cobrancas", 0)  # created with the sessions: they come in too
        return {"cartoes": cards, "total": total, "alertas": self.alertas(), "agregados": self.agregados()}

    def agregados(self) -> dict:
        """Counts and ranges only, never a name: what the cheap check may see."""
        s_datas = [s["inicio"].date() for s in self.sessoes]
        valores = [s["cobranca"]["valor"] for s in self.sessoes if s["cobranca"]]
        st: dict[str, int] = {}
        for s in self.sessoes:
            st[s["status"]] = st.get(s["status"], 0) + 1
        sem_tel = sum(1 for p in self.novos_pac.values() if not p.get("telefone"))
        cust = [x["valor"] for x in self.despesas] + [r["valor"] for r in self.regras]
        return {
            "hoje": _dmy(self.hoje),
            "pacientes": {"novos": len(self.novos_pac), "completados": len(self.completar), "sem_telefone": sem_tel,
                          "criados_por_citacao": len(self.criados_de), "viram_alta": self.cartoes["pacientes"].extra.get("altas", 0)},
            "sessoes": {"total": len(self.sessoes), "por_situacao": st, "primeira": _dmy(min(s_datas)) if s_datas else None,
                        "ultima": _dmy(max(s_datas)) if s_datas else None, "valor_min": min(valores) if valores else None,
                        "valor_max": max(valores) if valores else None, "sem_valor_passadas": self.sem_cobranca_passada,
                        "conflitos": self.cartoes["sessoes"].extra.get("conflitos", 0)},
            "cobrancas": {"novas": len(self.cobrancas), "marcadas_pagas": len(self.pagar), "abertas_antigas": self.cartoes["cobrancas"].extra.get("abertas_antigas", 0)},
            "custos": {"avulsos": len(self.despesas), "que_se_repetem": len(self.regras), "valor_min": min(cust) if cust else None, "valor_max": max(cust) if cust else None},
            "entradas": {"total": len(self.lancamentos), "soma": round(sum(x["valor"] for x in self.lancamentos), 2)},
            "evolucoes": len(self.notas), "lista_espera": len(self.espera), "eventos": len(self.eventos), "convenios_novos": len(self.conv_novos),
            "problemas": {c.chave: c.erros for c in self.cartoes.values() if c.erros},
            "avisos": {c.chave: c.avisos for c in self.cartoes.values() if c.avisos},
        }

    def alertas(self) -> list[str]:
        """The warnings the code itself sees (the AI's check, when there is one, adds its own)."""
        out = []
        datas = [s["inicio"].date() for s in self.sessoes]
        if datas and (min(datas).year < self.hoje.year - 8 or max(datas) > self.hoje + timedelta(days=200)):
            out.append(f"As sessões vão de {_dmy(min(datas))} a {_dmy(max(datas))}. Se parecer estranho, confira o formato das datas.")
        zero = sum(1 for s in self.sessoes if s["status"] == "realizada" and not s["cobranca"])
        if zero and self.op.get("cobrancas_das_sessoes"):
            out.append(f"{zero} {'sessão passada vem' if zero == 1 else 'sessões passadas vêm'} sem valor e sem cobrança.")
        conf = self.cartoes["sessoes"].extra.get("conflitos", 0)
        if conf:
            out.append(f"{conf} {'sessão futura bate' if conf == 1 else 'sessões futuras batem'} com horários já ocupados e {'fica' if conf == 1 else 'ficam'} de fora.")
        sem_tel = sum(1 for p in self.novos_pac.values() if not p.get("telefone"))
        if sem_tel and len(self.novos_pac) >= 3:
            out.append(f"{sem_tel} de {len(self.novos_pac)} pacientes novos vêm sem celular: os lembretes por WhatsApp não chegam a eles.")
        abertas = self.cartoes["cobrancas"].extra.get("abertas_antigas", 0)
        if abertas and self.op.get("cobrar_antigas"):
            out.append(f"{abertas} {'cobrança antiga em aberto vai receber' if abertas == 1 else 'cobranças antigas em aberto vão receber'} a mensagem de cobrança com o Pix, pelo WhatsApp.")
        elif abertas:
            out.append(f"{abertas} {'cobrança antiga em aberto entra marcada' if abertas == 1 else 'cobranças antigas em aberto entram marcadas'} como já cobrada{'' if abertas == 1 else 's'}, "
                       "para o Navid não mandar mensagem sozinho. Você cobra quando quiser, no Financeiro.")
        altas = self.cartoes["pacientes"].extra.get("altas", 0)
        if altas:
            out.append(f"{altas} {'paciente sem sessão há mais de 3 meses entra' if altas == 1 else 'pacientes sem sessão há mais de 3 meses entram'} como alta.")
        return out


def _meses_pagos(n: int) -> str:
    return "Nenhum mês pago" if not n else "1 mês pago" if n == 1 else f"{n} meses pagos"


def _mais_um_mes(ini: datetime, n: int) -> datetime:
    """The n-th month after `ini`, on the same day (or the month's last, when it is shorter)."""
    k = ini.month - 1 + n
    ano, mes = ini.year + k // 12, k % 12 + 1
    return ini.replace(year=ano, month=mes, day=min(ini.day, calendar.monthrange(ano, mes)[1]))


def _origem(t: dict) -> tuple:
    """The file a table came from (each file inside a zip its own): rows of one file are never copies of each other."""
    return (t.get("arquivo_id", t.get("id")), t.get("membro") or "")


def _de_quem(chave, nome) -> tuple | None:
    """Whose money a movement is, to tell apart two of the same day and value: the patient, or the payer's name."""
    if chave is not None:
        return ("p", chave)
    n = L.norm(nome)
    return ("n", n) if n else None


def _d(s) -> date | None:
    if isinstance(s, date):
        return s
    try:
        return date.fromisoformat(str(s)[:10]) if s else None
    except ValueError:
        return None


def _fone(t) -> str:
    d = re.sub(r"\D", "", t or "")
    if len(d) == 11:
        return f"({d[:2]}) {d[2:7]}-{d[7:]}"
    if len(d) == 10:
        return f"({d[:2]}) {d[2:6]}-{d[6:]}"
    return t or ""


def _cpf(c) -> str:
    d = re.sub(r"\D", "", c or "")
    return f"{d[:3]}.{d[3:6]}.{d[6:9]}-{d[9:]}" if len(d) == 11 else ""


# ------------------------------------------------------------------ applying the plan (inside one transaction)
def _registrar(c, mid: int, tabela: str, linha_id, depois: dict, antes: dict | None = None) -> None:
    c.execute("INSERT INTO migracao_itens (migracao_id, tabela, linha_id, antes, depois) VALUES (?, ?, ?, ?, ?)",
              (mid, tabela, str(linha_id), None if antes is None else json.dumps(antes, ensure_ascii=False, default=str),
               json.dumps(depois, ensure_ascii=False, default=str)))


def _recibo_antigo(plano: "Plano", ch: dict) -> None:
    """A payment from a month already closed came with its receipt issued in the old system (an option of the
    review): it must not land in the queue of receipts still to issue."""
    if plano.op.get("recibos_emitidos") and ch["pago_em"] and not ch.get("convenio_id") and ch["pago_em"][:7] < plano.hoje.isoformat()[:7]:
        ch["receita_em"] = ch["pago_em"]


def _inserir(c, mid: int, tabela: str, dados: dict) -> int:
    cur = c.execute(f"INSERT INTO {tabela} ({', '.join(dados)}) VALUES ({', '.join('?' * len(dados))})", tuple(dados.values()))
    _registrar(c, mid, tabela, cur.lastrowid, dados)
    return cur.lastrowid


def _inserir_paciente(c, mid, campos: dict, agora: str, valor: float) -> int:
    dados = {k: v for k, v in campos.items() if not k.startswith("_")}
    dados.setdefault("desde", agora[:10])
    dados.setdefault("valor", valor)
    dados.setdefault("abordagem", (db.loads(c.execute("SELECT abordagens FROM profile WHERE id = 1").fetchone()[0], []) or [""])[0])
    return _inserir(c, mid, "patients", dados)


def _inserir_nota(c, mid, dados: dict) -> int:
    return _inserir(c, mid, "notes", dados)


def aplicar(c, plano: Plano, mid: int) -> dict:
    """Everything the plan says, with each row noted for undoing. Raises on any failure: the caller's transaction
    then takes back everything (nothing of the import stays)."""
    agora = iso(plano.agora)
    conv_ids = {L.norm(r["nome"]): r["id"] for r in plano.conv_db.values()}
    for n, d in plano.conv_novos.items():
        campos = {k: v for k, v in d.items() if not k.startswith("_")}
        conv_ids[n] = _inserir(c, mid, "convenios", {**campos, "criado_em": agora})
    for cid, fill in plano.conv_completar.items():
        atual = dict(c.execute("SELECT * FROM convenios WHERE id = ?", (cid,)).fetchone())
        c.execute(f"UPDATE convenios SET {', '.join(k + ' = ?' for k in fill)} WHERE id = ?", (*fill.values(), cid))
        _registrar(c, mid, "convenios", cid, fill, {k: atual[k] for k in fill})
    pids: dict = {}
    for chave, campos in plano.novos_pac.items():
        if campos.get("convenio"):
            campos = {**campos, "convenio_id": conv_ids.get(L.norm(campos["convenio"]))}
        pids[chave] = _inserir_paciente(c, mid, campos, agora, plano.valor_padrao)
    for pid, reg in plano.completar.items():
        fill = dict(reg["campos"])
        if fill.get("convenio"):
            fill["convenio_id"] = conv_ids.get(L.norm(fill["convenio"]))
        atual = dict(c.execute("SELECT * FROM patients WHERE id = ?", (pid,)).fetchone())
        c.execute(f"UPDATE patients SET {', '.join(k + ' = ?' for k in fill)} WHERE id = ?", (*fill.values(), pid))
        _registrar(c, mid, "patients", pid, fill, {k: atual.get(k) for k in fill})
        pids[pid] = pid
    pid = lambda k: pids.get(k, k)
    sess_ids: dict[int, int] = {}
    contagem = {k: 0 for k in ("pacientes", "completados", "sessoes", "cobrancas", "pagas", "evolucoes", "custos", "entradas", "convenios", "lista_espera", "eventos", "fotos")}
    contagem["pacientes"], contagem["completados"], contagem["convenios"] = len(plano.novos_pac), len(plano.completar), len(plano.conv_novos)
    lembrete_off = not plano.op.get("lembretes")
    primeiras: dict = {}  # each new patient's first session, marked as such
    for i, s in enumerate(plano.sessoes):
        if isinstance(s["chave"], str) and s["status"] != "cancelada" and (s["chave"] not in primeiras or s["inicio"] < plano.sessoes[primeiras[s["chave"]]]["inicio"]):
            primeiras[s["chave"]] = i
    primeiras_idx = set(primeiras.values())
    for i, s in enumerate(plano.sessoes):
        dados = {"patient_id": pid(s["chave"]), "inicio": iso(s["inicio"]), "duracao": s["duracao"], "status": s["status"], "primeira": int(i in primeiras_idx)}
        if s["status"] == "realizada":
            dados["encerrada_em"] = iso(s["inicio"] + timedelta(minutes=s["duracao"]))
        if s.get("obs"):
            dados["rascunho"] = s["obs"]  # the note of the old system starts the session's draft, as the room's notes do
        aid = _inserir(c, mid, "appointments", dados)
        sess_ids[i] = aid
        contagem["sessoes"] += 1
        if lembrete_off and s["inicio"] > plano.agora:
            for k in (f"lembrete24:{aid}", f"lembrete1h:{aid}"):
                c.execute("INSERT OR IGNORE INTO automation_runs (chave, quando) VALUES (?, ?)", (k, agora))
        cob = s["cobranca"]
        if cob:
            ref = cob.get("convenio")
            cid = (ref[1] if ref[0] == "id" else conv_ids.get(ref[1])) if ref else None
            venc = cob["vencimento"] + timedelta(days=cob.get("prazo") or 0) if cid else cob["vencimento"]
            ch = {"patient_id": pid(s["chave"]), "appointment_id": aid, "descricao": f"Sessão de {s['inicio'].strftime('%d/%m')}", "valor": cob["valor"],
                  "vencimento": venc.isoformat(), "pago_em": iso(datetime.combine(cob["pago_em"], time(12))) if cob["pago_em"] else None,
                  "forma": cob["forma"] or "", "convenio_id": cid}
            if not ch["pago_em"] and not cid and cob["vencimento"] < plano.hoje and not plano.op.get("cobrar_antigas"):
                ch["cobrado_em"] = agora  # an old open charge does not go out as a collection message by itself
            if ch["pago_em"] and cid:
                ch["retido"] = financeiro.retido_hoje(c, ch)  # what the plan withheld stays with the payment, as in the Financeiro
            _recibo_antigo(plano, ch)
            _inserir(c, mid, "charges", ch)
            contagem["cobrancas"] += 1
    for x in plano.cobrancas:
        ch = {"patient_id": pid(x["chave"]), "appointment_id": None, "descricao": x["descricao"], "valor": x["valor"], "vencimento": x["vencimento"].isoformat(),
              "pago_em": iso(datetime.combine(x["pago_em"], time(12))) if x["pago_em"] else None, "forma": x["forma"]}
        if not ch["pago_em"] and x["vencimento"] < plano.hoje and not plano.op.get("cobrar_antigas"):
            ch["cobrado_em"] = agora
        _recibo_antigo(plano, ch)
        _inserir(c, mid, "charges", ch)
        contagem["cobrancas"] += 1
    for cid, pg in plano.pagar.items():
        atual = dict(c.execute("SELECT pago_em, forma, retido FROM charges WHERE id = ?", (cid,)).fetchone())
        fill = {"pago_em": iso(datetime.combine(date.fromisoformat(pg["pago_em"]), time(12))), "forma": pg["forma"] or atual["forma"],
                "retido": financeiro.retido_hoje(c, dict(c.execute("SELECT valor, convenio_id FROM charges WHERE id = ?", (cid,)).fetchone()))}
        c.execute("UPDATE charges SET pago_em = ?, forma = ?, retido = ? WHERE id = ? AND pago_em IS NULL", (fill["pago_em"], fill["forma"], fill["retido"], cid))
        _registrar(c, mid, "charges", cid, fill, atual)
        contagem["pagas"] += 1
    if plano.op.get("importar_evolucoes"):
        usados = set()
        for n in plano.notas:
            p_id = pid(n["chave"])
            aid = None
            s_idx = plano.sess_dia.get((n["chave"], n["data"]))
            if s_idx is not None and s_idx in sess_ids and sess_ids[s_idx] not in usados:
                aid = sess_ids[s_idx]
            else:
                a = c.execute("SELECT a.id FROM appointments a WHERE a.patient_id = ? AND substr(a.inicio, 1, 10) = ? AND NOT EXISTS "
                              "(SELECT 1 FROM notes x WHERE x.appointment_id = a.id) LIMIT 1", (p_id, n["data"].isoformat())).fetchone()
                aid = a[0] if a and a[0] not in usados else None
            if aid:
                usados.add(aid)
            _inserir_nota(c, mid, {"patient_id": p_id, "appointment_id": aid, "data": n["data"].isoformat(), "texto": n["texto"], "criada_em": agora,
                                   "rascunho": 0, "finalizada_em": agora, "avulsa": 0 if aid else 1, "migracao_id": mid})
            contagem["evolucoes"] += 1
    for r in plano.regras:
        cid = _inserir(c, mid, "custos", {"descricao": r["descricao"], "categoria": r["categoria"], "tipo": "mensal", "valor": r["valor"], "dia": r["dia"],
                                          "inicio": r["inicio"], "dedutivel": int(bool(r["dedutivel"])), "criado_em": agora})
        for m in r["meses"]:
            _inserir(c, mid, "despesas", {"descricao": r["descricao"], "categoria": r["categoria"], "valor": m["valor"], "data": m["data"].isoformat(),
                                          "custo_id": cid, "mes": m["mes"], "paga_em": m["paga_em"].isoformat() if m["paga_em"] else None,
                                          "dedutivel": int(bool(r["dedutivel"])), "pulada": m["pulada"], "criado_em": agora})
        contagem["custos"] += 1
    for x in plano.despesas:
        _inserir(c, mid, "despesas", {"descricao": x["descricao"], "categoria": x["categoria"], "valor": x["valor"], "data": x["data"].isoformat(),
                                      "paga_em": x["data"].isoformat() if x["pago"] else None, "dedutivel": int(bool(x["dedutivel"])), "criado_em": agora})
        contagem["custos"] += 1
    for x in plano.lancamentos:
        conv = conv_ids.get(L.norm(x["convenio_nome"])) if x["convenio_nome"] else None
        _inserir(c, mid, "lancamentos", {"tipo": "entrada", "origem": x["origem"], "categoria": x["categoria"], "descricao": x["descricao"], "valor": x["valor"],
                                         "data": x["data"].isoformat(), "pago_em": x["pago_em"].isoformat() if x["pago_em"] else None,
                                         "patient_id": pid(x["chave"]) if x["chave"] is not None else None, "convenio_id": conv, "pagador": x["pagador"],
                                         "pagador_doc": x["pagador_doc"], "retido": x["retido"], "migracao_id": mid, "criado_em": agora})
        contagem["entradas"] += 1
    for x in plano.espera:
        _inserir(c, mid, "waitlist", {"nome": x["nome"], "telefone": x["telefone"], "preferencia": x["preferencia"], "mensagem": x["mensagem"],
                                      "criado_em": iso(datetime.combine(x["data"], time(9))) if x["data"] else agora, "origem": "importacao"})
        contagem["lista_espera"] += 1
    for ev in plano.eventos:
        _inserir(c, mid, "eventos", {"titulo": ev["titulo"], "tipo": "pessoal", "inicio": ev["_inicio"],
                                     "fim": (ev["fim"].date().isoformat() if ev["dia_todo"] else iso(ev["fim"])) if ev["fim"] else None,
                                     "dia_todo": int(ev["dia_todo"]), "bloqueia": 0 if ev["dia_todo"] else 1, "repete": ev["repete"],
                                     "repete_ate": ev["repete_ate"].isoformat() if ev["repete_ate"] else None, "local": ev["local"], "notas": ev["notas"],
                                     "criado_em": agora})
        contagem["eventos"] += 1
    for f in plano.fotos:
        bruto = c.execute("SELECT dados FROM migracao_arquivos WHERE id = ?", (f["arquivo_id"],)).fetchone()
        if not bruto or not bruto[0]:
            continue
        dados = _decifrar(bruto[0], f"arquivo:{f['arquivo_id']}")
        limite = personalizar.MAX_ATIVAS.get(f["papel"])
        if limite and c.execute("SELECT COUNT(*) FROM imagens WHERE papel = ? AND tirada_em IS NULL", (f["papel"],)).fetchone()[0] >= limite:
            raise HTTPException(409, "Já tem fotos demais desse tipo na clínica. Tire alguma em Configurações, Personalizar com IA, ou deixe a foto de fora.")
        iid = secrets.token_urlsafe(9)
        c.execute("INSERT INTO imagens (id, papel, mime, dados, bytes, criado_em) VALUES (?, ?, ?, ?, ?, ?)",
                  (iid, f["papel"], f["mime"], dados, len(dados), iso(db.now(seconds=True))))
        _registrar(c, mid, "imagens", iid, {"papel": f["papel"]})
        contagem["fotos"] += 1
    # nothing brought by the import fires the automations at once: the patients who seem to have vanished and the
    # month's questionnaire wait for what happens next in Navid
    tocados = set(pids.values())
    mes = plano.agora.date().isoformat()[:7]
    for p_id in tocados:
        ultima = c.execute("SELECT MAX(inicio) FROM appointments WHERE patient_id = ? AND status = 'realizada'", (p_id,)).fetchone()[0]
        if ultima:
            c.execute("INSERT OR IGNORE INTO automation_runs (chave, quando) VALUES (?, ?)", (f"followup:{p_id}:{ultima[:10]}", agora))
        c.execute("INSERT OR IGNORE INTO automation_runs (chave, quando) VALUES (?, ?)", (f"questionario:{p_id}:{mes}", agora))
    return contagem


# ------------------------------------------------------------------ undoing an import
LIGADAS_AO_PACIENTE = ("appointments", "charges", "notes", "tasks", "scales", "moods", "registros", "documentos", "medidas", "planos", "users", "lancamentos",
                       "transcricoes", "consentimentos")
VOLATEIS = {"charges": {"cobrado_em", "recibo_em"}, "appointments": {"confirmada_em", "sala_espera_em"}}


def _igual(a, b) -> bool:
    if a is None or b is None:
        return a == b or (a in ("", None) and b in ("", None))
    if isinstance(a, (int, float)) or isinstance(b, (int, float)):
        try:
            return abs(float(a) - float(b)) < 0.005
        except (TypeError, ValueError):
            return str(a) == str(b)
    return str(a) == str(b)


def desfazer(c, mid: int) -> dict:
    itens = [dict(r) for r in c.execute("SELECT * FROM migracao_itens WHERE migracao_id = ? ORDER BY id DESC", (mid,)).fetchall()]
    apagados = devolvidos = mantidos = 0
    exemplos: list[str] = []
    for it in itens:
        tabela, lid = it["tabela"], it["linha_id"]
        chave = "id"
        row = c.execute(f"SELECT * FROM {tabela} WHERE {chave} = ?", (lid if tabela == "imagens" else int(lid),)).fetchone()
        if not row:
            continue
        row = dict(row)
        depois = db.loads(it["depois"], {})
        ignorar = VOLATEIS.get(tabela, set())
        mexido = [k for k, v in depois.items() if k in row and k not in ignorar and not _igual(row[k], v)]
        if it["antes"] is None:
            if mexido:
                mantidos += 1
                if len(exemplos) < 5:
                    exemplos.append(_descrever(tabela, row))
                continue
            # items go back newest first: what the import created under this row is already gone, so anything
            # still hanging on it was made (or changed) by hand, and the row stays with it
            preso = False
            if tabela == "patients":
                preso = any(c.execute(f"SELECT 1 FROM {t} WHERE patient_id = ? LIMIT 1", (int(lid),)).fetchone() for t in LIGADAS_AO_PACIENTE)
            elif tabela == "appointments":
                preso = bool(c.execute("SELECT 1 FROM notes WHERE appointment_id = ? UNION ALL SELECT 1 FROM charges WHERE appointment_id = ? LIMIT 1",
                                       (int(lid), int(lid))).fetchone())
            elif tabela == "custos":
                preso = bool(c.execute("SELECT 1 FROM despesas WHERE custo_id = ? AND paga_em IS NOT NULL LIMIT 1", (int(lid),)).fetchone())
                if not preso:  # the bills the rule made by itself after the import
                    c.execute("DELETE FROM despesas WHERE custo_id = ?", (int(lid),))
            elif tabela == "imagens":
                preso = personalizar._referenciada(lid)  # already on the page, in a version or a proposal
            elif tabela == "convenios":
                preso = bool(c.execute("SELECT 1 FROM patients WHERE convenio_id = ? UNION ALL SELECT 1 FROM charges WHERE convenio_id = ? "
                                       "UNION ALL SELECT 1 FROM lancamentos WHERE convenio_id = ? LIMIT 1", (int(lid),) * 3).fetchone())
            if preso:
                mantidos += 1
                if len(exemplos) < 5:
                    exemplos.append(_descrever(tabela, row))
                continue
            c.execute(f"DELETE FROM {tabela} WHERE {chave} = ?", (lid if tabela == "imagens" else int(lid),))
            apagados += 1
            if tabela == "appointments":
                c.execute("DELETE FROM automation_runs WHERE chave IN (?, ?)", (f"lembrete24:{lid}", f"lembrete1h:{lid}"))
            elif tabela == "patients":
                c.execute("DELETE FROM automation_runs WHERE chave LIKE ? OR chave LIKE ?", (f"followup:{lid}:%", f"questionario:{lid}:%"))
        else:
            antes = db.loads(it["antes"], {})
            volta = {k: v for k, v in antes.items() if k in row and k in depois and _igual(row[k], depois[k])}
            if len(volta) < len(antes):
                mantidos += 1
            if volta:
                c.execute(f"UPDATE {tabela} SET {', '.join(k + ' = ?' for k in volta)} WHERE id = ?", (*volta.values(), int(lid)))
                devolvidos += 1
    return {"apagados": apagados, "devolvidos": devolvidos, "mantidos": mantidos, "exemplos": exemplos}


def _descrever(tabela: str, row: dict) -> str:
    if tabela == "patients":
        return f"o paciente {row.get('nome')}"
    if tabela == "appointments":
        return f"a sessão de {row.get('inicio', '')[8:10]}/{row.get('inicio', '')[5:7]}"
    if tabela == "charges":
        return f"a cobrança {row.get('descricao', '').lower()}"
    if tabela == "despesas":
        return f"o custo {row.get('descricao')}"
    return "um registro"


# ------------------------------------------------------------------ the state the screen shows
def _catalogo() -> dict:
    return {
        "entidades": [{"chave": k, "nome": v} for k, v in ENTIDADES.items()],
        "campos": {e: [{"chave": k, "rotulo": r, "tipo": t} for k, r, t, _ in cs] for e, cs in CAMPOS.items()},
        "formatos": {k: [{"chave": a, "rotulo": b} for a, b in v] for k, v in FORMATOS.items()},
        "valores": {k: [{"chave": a, "rotulo": b} for a, b in v.items()] for k, v in VALORES.items() if k != "categoria_custo"},
        "categorias": [{"chave": k, "nome": n, "grupo": g} for g, k, n, _, _ in custos.CATEGORIAS],
    }


def _pode_desfazer(m: dict) -> tuple[bool, str | None]:
    if m["status"] != "importada" or not m["importado_em"]:
        return False, None
    ate = datetime.fromisoformat(m["importado_em"]) + timedelta(days=DIAS)
    return db.now() <= ate, iso(ate)


def _resumo_arquivo(a: dict) -> dict:
    r = a["resumo"]
    return {"id": a["id"], "nome": a["nome"], "tipo": a["tipo"], "tipo_nome": L.NOMES_TIPO.get(a["tipo"], a["tipo"]), "bytes": a["bytes"],
            "tabelas": r.get("tabelas", []), "avisos": r.get("avisos", []), "repetido": r.get("repetido"), "paginas": r.get("paginas"),
            "erro_ia": r.get("erro_ia"), "foto_ia": r.get("foto_ia"), "extrair": _precisa_extrair(a), "extraido": bool(a["extraido_em"]),
            "foto": a["foto"], "guardado": bool(a["tem_dados"]),
            "imagem": f"/api/migracoes/{a['migracao_id']}/arquivos/{a['id']}/imagem" if a["tipo"] == "imagem" and a["tem_dados"] else None}


def estado(mid: int) -> dict:
    m = _mig(mid)
    arquivos = _arquivos(mid)
    previa = _ler_json_cifrado(m["previa"], f"previa:{mid}", None) if m["previa"] else None
    efetivo = json.loads(json.dumps(m["mapa"]))
    responder(m["perguntas"], m["respostas"], efetivo)
    tabelas = []
    if previa:
        for t in previa.get("tabelas", []):
            tabelas.append({**t, "mapa": efetivo.get(t["id"])})
    pode, ate = _pode_desfazer(m)
    perguntas = m["perguntas"]
    conf = m["conferencia"] or None
    if conf and previa and conf.get("hash") and conf["hash"] != _hash_agregados(previa):
        conf = None  # the counts changed since (a column, an answer, an option): that summary no longer says what comes in
    return {
        "id": m["id"], "status": m["status"], "criado_em": m["criado_em"], "lido_em": m["lido_em"], "importado_em": m["importado_em"],
        "desfeito_em": m["desfeito_em"], "usar_ia": bool(m["usar_ia"]), "ia": _ia_estado(m, arquivos),
        "arquivos": [_resumo_arquivo(a) for a in arquivos], "tabelas": tabelas,
        "perguntas": [{**q, "resposta": m["respostas"].get(q["id"])} for q in perguntas], "opcoes": m["opcoes"],
        "previa": {k: previa[k] for k in ("cartoes", "total", "alertas")} if previa else None,
        "conferencia": conf, "resultado": m["resultado"] or None, "pode_desfazer": pode, "desfazer_ate": ate,
        "limites": {"arquivos": MAX_ARQUIVOS, "bytes": MAX_ARQUIVO, "total": MAX_TOTAL, "dias": DIAS},
        "catalogo": _catalogo(),
    }


# ------------------------------------------------------------------ reading, mapping and previewing
def _estatisticas(tabelas: list[dict]) -> dict:
    return {t["id"]: L.estatistica(t) for t in tabelas}


def _exemplo(v) -> str:
    """A value as the review shows it: dates a spreadsheet stored as dates the way people write them."""
    s = L.texto(v)[:60]
    m = re.fullmatch(r"(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}:\d{2}))?", s)
    return f"{m.group(3)}/{m.group(2)}/{m.group(1)}" + (f" {m.group(4)}" if m.group(4) else "") if m else s


def recalcular(mid: int, mapa: dict | None = None, perguntas: list | None = None) -> dict:
    """The preview from the files, the map, the answers and the options, without the AI. Saved encrypted."""
    m = _mig(mid)
    tabelas, arquivos = _todas_tabelas(mid)
    estats = _estatisticas(tabelas)
    mapa = mapa if mapa is not None else m["mapa"]
    perguntas = perguntas if perguntas is not None else m["perguntas"]
    efetivo = json.loads(json.dumps(mapa))
    responder(perguntas, m["respostas"], efetivo)
    with db.trava():  # only the reads hold the consultório's lock: working the rows out can take a while
        plano = Plano(db.connect(), tabelas, efetivo, m["opcoes"], arquivos)
    plano.montar()
    res = plano.resumo()
    vista = []
    for t in tabelas:
        vista.append({"id": t["id"], "arquivo_id": t["arquivo_id"], "arquivo": t["arquivo"], "nome": t["nome"], "tipo": t["tipo"], "unidade": t.get("unidade", "linha"),
                      "linhas": len(t["linhas"]), "colunas": t["colunas"], "estat": estats[t["id"]],
                      "exemplos": [[_exemplo(r[j]) if j < len(r) and r[j] is not None else "" for r in t["linhas"][:3]] for j in range(len(t["colunas"]))]})
    previa = {"tabelas": vista, "cartoes": res["cartoes"], "total": res["total"], "alertas": res["alertas"], "agregados": res["agregados"]}
    blob = _json_cifrado(previa, f"previa:{mid}")
    for tid, mp in mapa.items():
        t = next((x for x in tabelas if x["id"] == tid), None)
        if t is not None and mp.get("origem") not in ("fixo",):
            mp["duvidas"] = duvidas(mp, t, estats[tid]) if mp.get("origem") == "sinonimos" else mp.get("duvidas", [])
    _salvar(mid, mapa=mapa, perguntas=perguntas, previa=blob, status="conferir")
    return previa


def ler_tudo(mid: int) -> dict:
    """The map of every table that has none yet (from the column titles), and the code's own questions."""
    m = _mig(mid)
    tabelas, arquivos = _todas_tabelas(mid)
    mapa = {tid: mp for tid, mp in m["mapa"].items() if any(t["id"] == tid for t in tabelas)}
    perguntas = [q for q in m["perguntas"] if q["tabela"] in mapa]
    for t in tabelas:
        if t["id"] in mapa:
            continue
        est = L.estatistica(t)
        if t.get("tipo") == "ia":
            mp = _mapa_extraido(t)
            _completar_mapa(mp, t, est)
        else:
            mp = mapear(t, est, t["arquivo"])
        mapa[t["id"]] = mp
        if mp["entidade"] != "ignorar":
            novas = perguntas_codigo(t, mp)
            perguntas.extend(q for q in novas if not any(x["id"] == q["id"] for x in perguntas))
    _salvar(mid, mapa=mapa, perguntas=perguntas, lido_em=iso(db.now()))
    return recalcular(mid, mapa, perguntas)


def mapear_com_ia(mid: int) -> None:
    m = _mig(mid)
    if m["ia_mapas"] >= MAX_MAPAS_IA:
        raise HTTPException(409, MAPAS[2])
    tabelas, _ = _todas_tabelas(mid)
    estats = _estatisticas(tabelas)
    mapa = m["mapa"]
    em_duvida = [t["id"] for t in tabelas if (mapa.get(t["id"]) or {}).get("duvidas") and (mapa.get(t["id"]) or {}).get("origem") == "sinonimos"]
    if not em_duvida:
        return
    em_duvida = em_duvida[:MAX_TABELAS_IA]  # one request stays small; the rest is mapped by hand or in the next one
    _antes_da_ia(m, mascarado=True)
    conteudo, nomes = conteudo_mapa(tabelas, estats, mapa, em_duvida)  # titles, statistics and masked rows (amostra_mascarada)
    r = _gerar(m, SISTEMA_MAPA, [{"type": "text", "text": conteudo}], _schema_mapa(), MAPAS, mascarado=True)
    por_id = {t["id"]: t for t in tabelas}
    novas = aplicar_mapa_ia(_desapelidar(r, nomes), por_id, estats, mapa, em_duvida)
    perguntas = [q for q in m["perguntas"] if q.get("por") != "ia"] + novas
    _salvar(mid, mapa=mapa, perguntas=perguntas)


def _hash_agregados(previa: dict) -> str:
    return hashlib.sha256(json.dumps([previa.get("agregados"), previa.get("alertas")], sort_keys=True, default=str).encode()).hexdigest()[:24]


def conferir(mid: int) -> dict:
    """The cheap check of the counts, when the psychologist chose the AI: the same counts are never checked twice, and
    an import (and a consultório, per day) gets only a few. Without it, the code's own warnings are the check."""
    m = _mig(mid)
    previa = _ler_json_cifrado(m["previa"], f"previa:{mid}", None)
    if not previa:
        raise HTTPException(409, "Leia os arquivos antes.")
    if not ia.configurada("migracao", mascarado=True) or not m["usar_ia"]:
        return {}
    h = _hash_agregados(previa)
    if m["conferencia"].get("hash") == h:
        return m["conferencia"]
    if central.ia_chamadas_do_dia(_slug(), "migracao_extra", MODELO_CONFERENCIA) >= MAX_CONFERENCIAS_DIA:
        return {}
    try:
        conf = conferir_ia(m, {**previa["agregados"], "alertas_ja_mostrados": previa.get("alertas", [])})
    except (HTTPException, SemCota):
        return {}  # the check is a nicety (and capped): the import works the same without it
    conf["hash"] = h
    _salvar(mid, conferencia=conf)
    return conf


# ------------------------------------------------------------------ routes
def _sem_cota(e: SemCota) -> JSONResponse:
    return JSONResponse({"detail": str(e) or MSG_SEM_COTA, "cota": "migracao"}, status_code=402)


# Spreadsheets to fill in, with the column titles the map understands without the AI, and one example line
MODELOS = {
    "pacientes.csv": ("Nome;Celular;E-mail;CPF;Data de nascimento;Valor da sessão;Frequência;Situação;Convênio;Observações",
                      "Maria Exemplo da Silva;(11) 98765-4321;maria@exemplo.com.br;;12/03/1990;R$ 180,00;Semanal;Ativo;;Ansiedade"),
    "agenda.csv": ("Paciente;Data;Hora;Duração;Situação;Valor;Pago;Forma de pagamento",
                   "Maria Exemplo da Silva;05/10/2026;14:00;50;Realizada;R$ 180,00;Sim;Pix"),
    "financeiro.csv": ("Data;Descrição;Categoria;Valor;Todo mês;Pago",
                       "10/10/2026;Aluguel da sala;Aluguel da clínica;R$ 1.500,00;Sim;Sim"),
}
# what gives each example line away, wherever it lands (also saved again from Excel, with dates and money as values)
EXEMPLO_SINAIS = [("maria exemplo da silva",), ("aluguel da sala", "aluguel da clinica")]


def _sem_exemplos(lido: dict) -> None:
    """A template sent as it came, or filled in below its example: the example line is not a patient, a session paid
    or a cost. It leaves before anything is read, and the file says so."""
    tirou = False
    for t in lido["tabelas"]:
        fica = [i for i, linha in enumerate(t["linhas"])
                if not any(set(s) <= {L.norm(L.texto(v)) for v in linha if v is not None} for s in EXEMPLO_SINAIS)]
        if len(fica) < len(t["linhas"]):
            tirou = True
            t["linhas"] = [t["linhas"][i] for i in fica]
            t["origem"] = [t["origem"][i] for i in fica if i < len(t["origem"])]
    if tirou:
        lido["tabelas"] = [t for t in lido["tabelas"] if t["linhas"]]
        if not lido["tabelas"]:
            raise HTTPException(422, "Esse é o modelo só com a linha de exemplo. Preencha os seus dados abaixo dos títulos e envie de novo.")
        lido["avisos"].insert(0, "A linha de exemplo do modelo ficou de fora.")


@router.get("/migracoes/modelos/{nome}")
def modelo(nome: str):
    """Spreadsheets to fill in, with the column titles the map understands without the AI."""
    if nome not in MODELOS:
        raise HTTPException(404, "Modelo não encontrado.")
    titulo, exemplo = MODELOS[nome]
    corpo = ("﻿" + titulo + "\r\n" + exemplo + "\r\n").encode("utf-8")
    return Response(corpo, media_type="text/csv; charset=utf-8",
                    headers={"Content-Disposition": f'attachment; filename="Modelo de {nome}"'})


@router.get("/migracoes")
def listar():
    abertas = db.rows("SELECT id FROM migracoes WHERE status IN ('nova', 'conferir') ORDER BY id DESC LIMIT 1")
    out = []
    for m in db.rows("SELECT id, status, criado_em, importado_em, desfeito_em, ia_usada, ia_origem, resultado FROM migracoes "
                     "WHERE status IN ('importada', 'desfeita') ORDER BY id DESC LIMIT 50"):
        res = db.loads(m.pop("resultado"), {})
        pode, ate = _pode_desfazer({**m, "status": m["status"]})
        out.append({**m, "ia_usada": bool(m["ia_usada"]), "contagem": res.get("contagem", {}), "desfeito": res.get("desfeito"),
                    # a photo, PDF or loose text nothing came from (the AI didn't read it, it isn't a photo of the clinic) is not listed
                    "arquivos": [{"nome": a["nome"], "tipo": a["tipo"]} for a in db.rows(
                        "SELECT nome, tipo FROM migracao_arquivos WHERE migracao_id = ? AND NOT (tipo IN ('imagem', 'pdf', 'texto') "
                        "AND extraido_em IS NULL AND foto = '') ORDER BY id", m["id"])],
                    "pode_desfazer": pode, "desfazer_ate": ate})
    cota = central.cota_migracao(_slug()) if ia.configurada("migracao", mascarado=True) else {"restantes": 0, "gratis": central.MIGRACAO_GRATIS, "usados": 0}
    return {"migracoes": out, "aberta": abertas[0]["id"] if abertas else None,
            "ia": {"configurada": ia.configurada("migracao", mascarado=True), "so_brasil": ia.clinica_desligada(),
                   "restantes": cota["restantes"], "gratis": cota["gratis"], "usados": cota["usados"]},
            "limites": {"arquivos": MAX_ARQUIVOS, "bytes": MAX_ARQUIVO, "total": MAX_TOTAL, "dias": DIAS}}


@router.post("/migracoes")
def nova(body: dict = Body(default={})):
    """A new import, or the one already open (one at a time: its files are waiting)."""
    aberta = db.value("SELECT id FROM migracoes WHERE status IN ('nova', 'conferir') ORDER BY id DESC LIMIT 1")
    if aberta:
        return estado(aberta)
    agora = iso(db.now())
    with db.tx() as c:
        mid = c.execute("INSERT INTO migracoes (status, criado_em, atualizado_em, usar_ia) VALUES ('nova', ?, ?, ?)",
                        (agora, agora, int(body.get("usar_ia", True) is not False))).lastrowid
    return estado(mid)


@router.get("/migracoes/{mid}")
def ver(mid: int):
    return estado(mid)


@router.delete("/migracoes/{mid}")
def descartar(mid: int):
    """Give up an import before it happens: its files go away at once."""
    m = _mig(mid)
    _aberta(m)
    with db.tx() as c:
        c.execute("DELETE FROM migracoes WHERE id = ?", (mid,))
    return {"ok": True}


def _base64(v) -> bytes:
    s = str(v or "")
    if s.startswith("data:"):
        s = s.split(",", 1)[1] if "," in s else ""
    try:
        return base64.b64decode(re.sub(r"\s+", "", s), validate=True)
    except (binascii.Error, ValueError):
        raise HTTPException(422, "O arquivo chegou com defeito. Tente enviar de novo.")


@router.post("/migracoes/{mid}/arquivos")
def enviar(mid: int, body: dict = Body(...)):
    m = _mig(mid)
    _aberta(m)
    nome = re.sub(r"[\x00-\x1f/\\]+", " ", str(body.get("nome") or "arquivo")).strip()[:120] or "arquivo"
    dados = _base64(body.get("dados"))
    if not dados:
        raise HTTPException(422, "O arquivo está vazio.")
    nome, dados = imagem.converter(nome, dados)  # an iPhone's HEIC as a JPEG, which the AI reads
    if len(dados) > MAX_ARQUIVO:
        raise HTTPException(413, f"“{nome}” passou de {MAX_ARQUIVO // (1024 * 1024)} MB. Divida em arquivos menores.")
    atuais = db.rows("SELECT hash, bytes FROM migracao_arquivos WHERE migracao_id = ?", mid)
    if len(atuais) >= MAX_ARQUIVOS:
        raise HTTPException(409, f"Uma importação leva até {MAX_ARQUIVOS} arquivos. Importe estes e comece outra.")
    if sum(a["bytes"] for a in atuais) + len(dados) > MAX_TOTAL:
        raise HTTPException(413, f"Uma importação leva até {MAX_TOTAL // (1024 * 1024)} MB. Importe estes e comece outra.")
    h = hashlib.sha256(dados).hexdigest()
    if any(a["hash"] == h for a in atuais):
        raise HTTPException(409, f"“{nome}” já está nesta importação.")
    try:
        lido = L.ler(nome, dados)
    except L.ErroLeitura as e:
        raise HTTPException(422, str(e))
    except Exception as e:  # a file broken in a way no reader expected: say so, never a 500
        print("migração, leitura:", type(e).__name__)  # not the message: it may quote the file's contents
        raise HTTPException(422, "Não deu para ler esse arquivo. Confira se ele abre no computador e envie de novo.")
    _sem_exemplos(lido)
    repetido = db.row("SELECT m.id, m.importado_em FROM migracao_arquivos a JOIN migracoes m ON m.id = a.migracao_id "
                      "WHERE a.hash = ? AND m.status = 'importada' ORDER BY m.id DESC LIMIT 1", h)
    resumo = {"tabelas": [{"nome": t["nome"], "linhas": len(t["linhas"]), "colunas": len(t["colunas"])} for t in lido["tabelas"]],
              "avisos": lido["avisos"][:10], "paginas": lido.get("paginas"),
              "repetido": {"migracao_id": repetido["id"], "quando": repetido["importado_em"]} if repetido else None}
    transcricao._chave()  # the consultório's key exists before the transaction below
    with db.tx() as c:
        # checked again inside the transaction: two files sent at once can't both take the last place
        atuais = [dict(r) for r in c.execute("SELECT hash, bytes FROM migracao_arquivos WHERE migracao_id = ?", (mid,)).fetchall()]
        if len(atuais) >= MAX_ARQUIVOS or any(a["hash"] == h for a in atuais) or sum(a["bytes"] for a in atuais) + len(dados) > MAX_TOTAL:
            raise HTTPException(409, f"“{nome}” não coube nesta importação. Confira a lista e envie de novo.")
        aid = c.execute("INSERT INTO migracao_arquivos (migracao_id, nome, tipo, mime, bytes, hash, resumo, criado_em) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                        (mid, nome, lido["tipo"], lido.get("mime") or "", len(dados), h, json.dumps(resumo, ensure_ascii=False), iso(db.now()))).lastrowid
        tabelas_cifradas = _json_cifrado(lido["tabelas"], f"tabelas:{aid}")
        # the same file taken out after the AI read it comes back read: no new request
        ja = c.execute("SELECT tabelas, resumo FROM migracao_lidos WHERE migracao_id = ? AND hash = ?", (mid, h)).fetchone()
        extraido = None
        if ja and ja["tabelas"]:
            lidas = _ler_json_cifrado(ja["tabelas"], f"lido:{mid}:{h}", None)
            if lidas is not None:
                tabelas_cifradas, extraido = _json_cifrado(lidas, f"tabelas:{aid}"), iso(db.now())
                resumo = {**resumo, **{k: v for k, v in db.loads(ja["resumo"], {}).items() if k in ("tabelas", "foto_ia")}}
            c.execute("DELETE FROM migracao_lidos WHERE migracao_id = ? AND hash = ?", (mid, h))
        c.execute("UPDATE migracao_arquivos SET dados = ?, tabelas = ?, resumo = ?, extraido_em = ? WHERE id = ?",
                  (_cifrar(dados, f"arquivo:{aid}"), tabelas_cifradas, json.dumps(resumo, ensure_ascii=False), extraido, aid))
        c.execute("UPDATE migracoes SET status = 'nova', atualizado_em = ? WHERE id = ?", (iso(db.now()), mid))
    return estado(mid)


@router.delete("/migracoes/{mid}/arquivos/{aid}")
def tirar_arquivo(mid: int, aid: int):
    m = _mig(mid)
    _aberta(m)
    if not db.value("SELECT 1 FROM migracao_arquivos WHERE id = ? AND migracao_id = ?", aid, mid):
        raise HTTPException(404, "Arquivo não encontrado.")
    mapa = {k: v for k, v in m["mapa"].items() if not k.startswith(f"{aid}.")}
    perguntas = [q for q in m["perguntas"] if not q["tabela"].startswith(f"{aid}.")]
    a = db.row("SELECT hash, extraido_em, tabelas, resumo FROM migracao_arquivos WHERE id = ?", aid)
    with db.tx() as c:
        if a["extraido_em"] and a["tabelas"]:  # what the AI read is kept for this import: sent again, it costs nothing
            lidas = _ler_json_cifrado(a["tabelas"], f"tabelas:{aid}", None)
            if lidas is not None:
                c.execute("INSERT OR REPLACE INTO migracao_lidos (migracao_id, hash, tabelas, resumo) VALUES (?, ?, ?, ?)",
                          (mid, a["hash"], _json_cifrado(lidas, f"lido:{mid}:{a['hash']}"), a["resumo"]))
        c.execute("DELETE FROM migracao_arquivos WHERE id = ?", (aid,))
        c.execute("UPDATE migracoes SET mapa = ?, perguntas = ?, status = 'nova', atualizado_em = ? WHERE id = ?",
                  (json.dumps(mapa, ensure_ascii=False), json.dumps(perguntas, ensure_ascii=False), iso(db.now()), mid))
    return estado(mid)


@router.get("/migracoes/{mid}/arquivos/{aid}/imagem")
def ver_imagem(mid: int, aid: int):
    a = db.row("SELECT id, tipo, mime, dados FROM migracao_arquivos WHERE id = ? AND migracao_id = ?", aid, mid)
    if not a or a["tipo"] != "imagem" or not a["dados"]:
        raise HTTPException(404, "Imagem não encontrada.")
    return Response(_decifrar(a["dados"], f"arquivo:{aid}"), media_type=a["mime"], headers={"Cache-Control": "private, max-age=600", "X-Content-Type-Options": "nosniff"})


@router.post("/migracoes/{mid}/ler")
def ler(mid: int, body: dict = Body(default={})):
    """Map every table by its column titles and preview the import. With `ia`, the AI also reads the pictures and
    PDFs and maps what stayed in doubt (the screen asks for these one by one, to show each step)."""
    m = _mig(mid)
    _aberta(m)
    if not db.value("SELECT 1 FROM migracao_arquivos WHERE migracao_id = ?", mid):
        raise HTTPException(422, "Envie pelo menos um arquivo.")
    usar = bool(body.get("ia"))
    escolha = body.get("usar_ia")  # the switch on the screen; without it, the choice made before stays
    _salvar(mid, usar_ia=int(bool(escolha if escolha is not None else (usar or m["usar_ia"]))))
    ler_tudo(mid)
    if usar and ia.configurada("migracao", mascarado=True):
        try:
            for a in _arquivos(mid):
                if _precisa_extrair(a) and _mig(mid)["ia_leituras"] < MAX_LEITURAS_IA:
                    _extrair_um(mid, a["id"])
            m = _mig(mid)
            if _ia_estado(m)["duvidas"]:
                mapear_com_ia(mid)
            recalcular(mid)
            conferir(mid)
        except SemCota as e:
            return _sem_cota(e)
    return estado(mid)


def _extrair_um(mid: int, aid: int) -> None:
    m = _mig(mid)
    a = next((x for x in _arquivos(mid) if x["id"] == aid), None)
    if not a:
        raise HTTPException(404, "Arquivo não encontrado.")
    if not _precisa_extrair(a):
        return
    if m["ia_leituras"] >= MAX_LEITURAS_IA:
        raise HTTPException(409, LEITURAS[2])
    _antes_da_ia(m)
    try:
        extrair(m, a)
    except HTTPException as e:
        resumo = {**a["resumo"], "erro_ia": e.detail if isinstance(e.detail, str) else "A IA não conseguiu ler esse arquivo."}
        with db.tx() as c:
            c.execute("UPDATE migracao_arquivos SET resumo = ? WHERE id = ?", (json.dumps(resumo, ensure_ascii=False), aid))
        if e.status_code in (503, 409, 429):
            raise
        return
    # the tables just read get their map now
    m = _mig(mid)
    mapa = {k: v for k, v in m["mapa"].items() if not k.startswith(f"{aid}.")}
    _salvar(mid, mapa=mapa)
    ler_tudo(mid)


@router.post("/migracoes/{mid}/arquivos/{aid}/extrair")
def extrair_arquivo(mid: int, aid: int):
    m = _mig(mid)
    _aberta(m)
    if not m["usar_ia"]:
        _salvar(mid, usar_ia=1)  # asking the AI to read a file is choosing the AI
    try:
        _extrair_um(mid, aid)
    except SemCota as e:
        return _sem_cota(e)
    return estado(mid)


@router.post("/migracoes/{mid}/ia")
def ia_mapear(mid: int):
    """The AI maps the tables still in doubt (one request for the whole import), then checks the counts."""
    m = _mig(mid)
    _aberta(m)
    if not m["usar_ia"]:
        _salvar(mid, usar_ia=1)  # "Pedir à IA" is choosing the AI
    if not m["lido_em"]:
        ler_tudo(mid)
    try:
        mapear_com_ia(mid)
    except SemCota as e:
        return _sem_cota(e)
    recalcular(mid)
    conferir(mid)
    return estado(mid)


@router.post("/migracoes/{mid}/conferir")
def conferir_rota(mid: int):
    m = _mig(mid)
    _aberta(m)
    conferir(mid)
    return estado(mid)


@router.put("/migracoes/{mid}/mapa")
def editar_mapa(mid: int, body: dict = Body(...)):
    """Changes on the review screen: a table's map, the answers, the options, the pictures. Applied again at once, without the AI."""
    m = _mig(mid)
    _aberta(m)
    for k in ("tabelas", "respostas", "opcoes", "fotos"):
        if not isinstance(body.get(k) or {}, dict):
            raise HTTPException(422, "Esse ajuste veio num formato que não dá para usar. Recarregue a página.")
    tabelas, arquivos = _todas_tabelas(mid)
    por_id = {t["id"]: t for t in tabelas}
    mapa = m["mapa"]
    perguntas, respostas = m["perguntas"], m["respostas"]
    for tid, novo in (body.get("tabelas") or {}).items():
        if tid not in por_id or not isinstance(novo, dict):
            raise HTTPException(422, "Essa tabela não está nesta importação.")
        efetivo = json.loads(json.dumps(mapa))
        responder(perguntas, respostas, efetivo)
        mapa[tid] = _mapa_editado(por_id[tid], mapa.get(tid) or {}, novo)
        perguntas = [q for q in perguntas if not _resolvida(q, tid, efetivo.get(tid) or {}, mapa[tid])]
    for qid, i in (body.get("respostas") or {}).items():
        q = next((x for x in perguntas if x["id"] == qid), None)
        if not q or not isinstance(i, int) or not 0 <= i < len(q["opcoes"]):
            raise HTTPException(422, "Essa resposta não vale para a pergunta.")
        respostas[qid] = i
    opcoes = m["opcoes"]
    for k, v in (body.get("opcoes") or {}).items():
        if k not in OPCOES or not isinstance(v, bool):
            raise HTTPException(422, "Opção desconhecida.")
        opcoes[k] = v
    fotos = body.get("fotos") or {}
    with db.tx() as c:
        for aid, papel in fotos.items():
            if papel not in ("", "espaco", "logo") or not str(aid).isdigit() or int(aid) not in arquivos or arquivos[int(aid)]["tipo"] != "imagem":
                raise HTTPException(422, "Escolha foto do espaço, logo ou deixar de fora.")
            c.execute("UPDATE migracao_arquivos SET foto = ? WHERE id = ?", (papel, int(aid)))
        c.execute("UPDATE migracoes SET respostas = ?, opcoes = ?, atualizado_em = ? WHERE id = ?",
                  (json.dumps({k: v for k, v in respostas.items() if any(q["id"] == k for q in perguntas)}), json.dumps(opcoes), iso(db.now()), mid))
    recalcular(mid, mapa, perguntas)
    return estado(mid)


def _resolvida(q: dict, tid: str, antes: dict, depois: dict) -> bool:
    """A question about something the psychologist changed by hand is answered by that change."""
    if q["tabela"] != tid:
        return False
    if q["tipo"] == "entidade":
        return antes.get("entidade") != depois.get("entidade")
    a = next((c for c in antes.get("colunas", []) if c["coluna"] == q["coluna"]), {})
    d = next((c for c in depois.get("colunas", []) if c["coluna"] == q["coluna"]), {})
    if q["tipo"] == "formato":
        return a.get("formato") != d.get("formato") or a.get("campo") != d.get("campo")
    if q["tipo"] == "campo":
        return a.get("campo") != d.get("campo")
    if q["tipo"] == "valor":
        return (antes.get("valores", {}).get(q["coluna"], {}).get(q["valor"]) != depois.get("valores", {}).get(q["coluna"], {}).get(q["valor"])
                or a.get("campo") != d.get("campo"))
    return False


def _mapa_editado(t: dict, atual: dict, novo: dict) -> dict:
    ent = novo.get("entidade", atual.get("entidade"))
    if ent not in ENTIDADES:
        raise HTTPException(422, "Escolha o que é esta tabela.")
    if not isinstance(novo.get("colunas", []), list) or not all(isinstance(c, dict) for c in novo.get("colunas") or []) \
            or not isinstance(novo.get("valores", {}), dict):
        raise HTTPException(422, "Esse mapa de colunas veio num formato que não dá para usar. Recarregue a página.")
    tipos = TIPOS_CAMPO.get(ent, {})
    if ent != atual.get("entidade") and ent != "ignorar" and not any(c.get("campo") for c in novo.get("colunas") or []):
        novo = {**novo, "colunas": casar(t, L.estatistica(t), ent)[0]}  # another kind of table: its columns are proposed again
    por_coluna = {c["coluna"]: c for c in novo.get("colunas") or atual.get("colunas") or []}
    colunas, usados = [], set()
    for col in t["colunas"]:
        c = por_coluna.get(col) or {}
        campo = str(c.get("campo") or "")
        if campo and (campo not in tipos or campo in usados):
            if campo in usados:
                raise HTTPException(422, f"“{ROTULOS_CAMPO[ent][campo]}” está em duas colunas. Escolha uma só.")
            campo = ""
        usados.add(campo)
        colunas.append({"coluna": col, "campo": campo, "formato": _formato_valido(tipos.get(campo), c.get("formato"))})
    valores = {}
    for col, vals in (novo.get("valores") if "valores" in novo else atual.get("valores") or {}).items():
        c = next((x for x in colunas if x["coluna"] == col), None)
        tipo = tipos.get(c["campo"]) if c else None
        if tipo in VALORES and isinstance(vals, dict):
            ok = {str(k)[:80]: v for k, v in vals.items() if v in VALORES[tipo]}
            if ok:
                valores[col] = ok
    mapa = {"entidade": ent, "confianca": 1.0, "origem": "manual", "colunas": colunas, "valores": valores, "liga_paciente_por": "",
            "observacoes": atual.get("observacoes", ""), "duvidas": [],
            "sem_paciente": novo.get("sem_paciente") if novo.get("sem_paciente") in ("criar", "evento", "ignorar") else atual.get("sem_paciente", "criar")}
    if ent != "ignorar":
        _completar_mapa(mapa, t, L.estatistica(t))
    return mapa


@router.post("/migracoes/{mid}/importar")
def importar(mid: int):
    """Everything at once, or nothing. The plan is worked out first, holding the clinic's lock only for its reads (a large
    import takes a while, and the psychologist's other tabs wait for that lock); inside the transaction it is used as
    it is when nothing was written meanwhile, or made again against the data as it is now."""
    m = _mig(mid)
    if m["status"] != "conferir" or not m["previa"]:
        raise HTTPException(409, "Confira a prévia antes de importar." if m["status"] == "nova" else "Essa importação já terminou.")
    tabelas, arquivos = _todas_tabelas(mid)
    efetivo = json.loads(json.dumps(m["mapa"]))
    responder(m["perguntas"], m["respostas"], efetivo)
    transcricao._chave()
    agora = iso(db.now())
    with db.trava():
        cx = db.connect()
        plano = Plano(cx, tabelas, efetivo, m["opcoes"], arquivos)
        # any write since, by this connection (every request of the clinic) or another process, changes this pair
        marca = (cx.total_changes, cx.execute("PRAGMA data_version").fetchone()[0])
    plano.montar()
    with db.tx() as c:
        if (c.total_changes, c.execute("PRAGMA data_version").fetchone()[0]) != marca:
            plano = Plano(c, tabelas, efetivo, m["opcoes"], arquivos).montar()
        contagem = aplicar(c, plano, mid)
        total = sum(v for k, v in contagem.items() if k != "completados")
        if not total and not contagem["completados"]:
            raise HTTPException(422, "Não há nada novo para importar: tudo já está na clínica ou ficou de fora.")
        resultado = {"contagem": contagem, "problemas": plano.resumo()["total"]["erros"]}
        c.execute("UPDATE migracoes SET status = 'importada', importado_em = ?, atualizado_em = ?, resultado = ?, previa = NULL WHERE id = ?",
                  (agora, agora, json.dumps(resultado, ensure_ascii=False), mid))
        # the files leave the database with the import: only their names and counts stay in the history
        c.execute("UPDATE migracao_arquivos SET dados = NULL, tabelas = NULL WHERE migracao_id = ?", (mid,))
        c.execute("DELETE FROM migracao_lidos WHERE migracao_id = ?", (mid,))
        partes = [f"{n} {p}" for n, p in ((contagem["pacientes"], "pacientes"), (contagem["sessoes"], "sessões"), (contagem["cobrancas"], "cobranças"),
                                          (contagem["custos"], "custos"), (contagem["evolucoes"], "evoluções")) if n]
        log(c, "psi", _quem(), "Importou dados de outro sistema" + (f": {', '.join(partes)}." if partes else "."))
    return estado(mid)


def _quem() -> str:
    u = auth.eu() or {}
    return u.get("nome") or db.value("SELECT nome FROM profile WHERE id = 1") or "Psicólogo"


@router.post("/migracoes/{mid}/desfazer")
def desfazer_rota(mid: int):
    m = _mig(mid)
    pode, _ = _pode_desfazer(m)
    if m["status"] != "importada":
        raise HTTPException(409, "Essa importação não está ativa.")
    if not pode:
        raise HTTPException(409, f"Uma importação só pode ser desfeita em até {DIAS} dias.")
    agora = iso(db.now())
    with db.tx() as c:
        r = desfazer(c, mid)
        resultado = {**m["resultado"], "desfeito": r}
        c.execute("UPDATE migracoes SET status = 'desfeita', desfeito_em = ?, atualizado_em = ?, resultado = ? WHERE id = ?",
                  (agora, agora, json.dumps(resultado, ensure_ascii=False), mid))
        log(c, "psi", _quem(), "Desfez a importação de dados." + (f" {r['mantidos']} registros mexidos depois ficaram." if r["mantidos"] else ""))
    return estado(mid)


# ------------------------------------------------------------------ once a day
def limpar() -> int:
    """Files of an import left unfinished for 30 days go away (LGPD: nothing kept longer than it serves)."""
    corte = iso(db.now() - timedelta(days=DIAS))
    velhas = [r["id"] for r in db.rows("SELECT id FROM migracoes WHERE status IN ('nova', 'conferir') AND atualizado_em < ?", corte)]
    if velhas:
        with db.tx() as c:
            for mid in velhas:
                c.execute("UPDATE migracao_arquivos SET dados = NULL, tabelas = NULL WHERE migracao_id = ?", (mid,))
                c.execute("DELETE FROM migracao_lidos WHERE migracao_id = ?", (mid,))
                c.execute("UPDATE migracoes SET status = 'expirada', previa = NULL WHERE id = ?", (mid,))
    return len(velhas)
