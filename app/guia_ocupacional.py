"""O guia de medicina do trabalho do Navid: as regras que a clínica usa todo dia (NR-7, NR-1, eSocial) e como o Navid
as aplica, com as fontes. Uma fonte só para a tela Guia (/guia) e para a Íris (secretaria.guia), que lê as mesmas
linhas. Conferido em 02/11/2026 nos textos consolidados do MTE e na documentação do eSocial (S-1.3)."""

from __future__ import annotations

FONTES = {
    "NR-7": "https://www.gov.br/trabalho-e-emprego/pt-br/acesso-a-informacao/participacao-social/conselhos-e-orgaos-colegiados/comissao-tripartite-partitaria-permanente/normas-regulamentadora/normas-regulamentadoras-vigentes/nr-07-atualizada-2022-1.pdf",
    "NR-1": "https://www.gov.br/trabalho-e-emprego/pt-br/acesso-a-informacao/participacao-social/conselhos-e-orgaos-colegiados/comissao-tripartite-partitaria-permanente/normas-regulamentadora/normas-regulamentadoras-vigentes/nr-01-atualizada-2025-i-1.pdf",
    "Portaria MTE 1.419/2024": "https://www.gov.br/trabalho-e-emprego/pt-br/assuntos/inspecao-do-trabalho/seguranca-e-saude-no-trabalho/sst-portarias/2024/portaria-mte-no-1-419-nr-01-gro-nova-redacao.pdf",
    "Portaria MTE 765/2025": "https://www.gov.br/trabalho-e-emprego/pt-br/assuntos/inspecao-do-trabalho/seguranca-e-saude-no-trabalho/sst-portarias/2025/portaria-mte-no-765-prorroga-inicio-de-vigencia-cap-1-5-da-nr-01.pdf/view",
    "Perguntas e respostas do MTE sobre o GRO/PGR (2026)": "https://www.gov.br/trabalho-e-emprego/pt-br/acesso-a-informacao/participacao-social/conselhos-e-orgaos-colegiados/comissao-tripartite-partitaria-permanente/normas-regulamentadora/normas-regulamentadoras-vigentes/PerguntaseRespostasGROPGRMaio2026.pdf",
    "Guia do MTE sobre fatores de riscos psicossociais": "https://www.gov.br/trabalho-e-emprego/pt-br/acesso-a-informacao/participacao-social/conselhos-e-orgaos-colegiados/comissao-tripartite-partitaria-permanente/normas-regulamentadora/normas-regulamentadoras-vigentes/guia-nr-01-revisado.pdf",
    "Manual de interpretação do GRO/PGR (MTE, 2026)": "https://www.gov.br/trabalho-e-emprego/pt-br/assuntos/inspecao-do-trabalho/manuais-e-publicacoes/2026/manual_gro_pgr_da_nr_1.pdf",
    "eSocial: leiautes S-1.3": "https://www.gov.br/esocial/pt-br/documentacao-tecnica/leiautes-esocial-versao-s-1-3-nt-07-2026-rev-20-10-2026/index.html",
    "eSocial: Manual de Orientação S-1.3": "https://www.gov.br/esocial/pt-br/documentacao-tecnica/manuais/mos-s-1-3-consolidada-ate-a-no-s-1-3-12-2026.pdf",
}

GUIA: list[dict] = [
    {"chave": "fluxo", "titulo": "Como a clínica trabalha no Navid", "onde": "/",
     "itens": [
         "A empresa contrata a clínica: cadastro em Empresas, com contrato (por exame, por vida ou mensalidade fixa), médico responsável pelo PCMSO e responsável pelo PGR.",
         "A clínica libera o portal da empresa (Empresas, aba Portal): o master da empresa cria a senha pelo link e depois cria os acessos do RH de cada unidade ou setor.",
         "A empresa cadastra ou importa os colaboradores (planilha do Excel, CSV ou colando as linhas), com admissão, setor e função. A clínica pede pelo portal o que faltar.",
         "Engenharia/segurança monta o inventário de riscos do PGR e leva os riscos para as funções. O médico responsável monta a matriz de exames do PCMSO de cada função, com as sugestões por agente.",
         "O Navid calcula os vencimentos de cada colaborador (exame clínico e complementares) e mostra quem está vencido, sem ASO, com retorno, mudança ou demissional pendente. Convocar gera a mensagem para o RH ou para o colaborador.",
         "A empresa pede o exame pelo portal ou a recepção marca. No dia: chegada, triagem da enfermagem, exames complementares (cada área lança o seu), exame clínico e conclusão do médico, ASO numerado para imprimir e entregar.",
         "Concluído o ASO, o S-2220 entra na fila do eSocial com o prazo. No começo do mês, o Financeiro gera a fatura de cada empresa, que já entra no fluxo de caixa.",
     ], "fontes": []},
    {"chave": "papeis", "titulo": "Quem faz o quê e o sigilo de cada um", "onde": "/configuracoes?aba=equipe",
     "itens": [
         "Responsável pela clínica (o master): vê e faz tudo, convida a equipe e decide as permissões de cada pessoa.",
         "Médico(a) do trabalho: anamnese ocupacional, exame físico, todo o prontuário, conclusão do ASO, PCMSO e relatório analítico.",
         "Enfermagem: triagem (sinais vitais, medidas, acuidade visual) e acesso completo à ficha ABERTA, nunca ao atendimento concluído.",
         "Fonoaudiologia: lança as audiometrias e vê as anteriores do colaborador, para comparar com a de referência.",
         "Psicologia: a avaliação psicossocial e o histórico dessas avaliações. O resultado chega ao médico; à empresa, só no ASO.",
         "Engenharia e técnico(a) de segurança: PGR, riscos das funções, documentos de SST, CAT e eSocial S-2240. Nada clínico.",
         "Recepção/secretaria, financeiro e gestão administrativa: cadastro, agenda, chegada, entrega do ASO, faturas. Do atendimento, leem no máximo apto ou inapto.",
         "A empresa cliente, pelo portal: colaboradores, pedidos de exame, andamento, ASO (apto/inapto), documentos e faturas. Nunca o resultado de um exame.",
         "Cada membro aceita um termo de confidencialidade; quem abre dados clínicos fica no histórico (Configurações, Equipe).",
     ], "fontes": []},
    {"chave": "exames", "titulo": "Os exames ocupacionais (NR-7)", "onde": "/atendimentos",
     "itens": [
         "Tipos (7.5.6): admissional, periódico, retorno ao trabalho, mudança de riscos ocupacionais e demissional. O Navid tem também a monitoração pontual do eSocial.",
         "Admissional: antes de o empregado assumir as atividades. Exames complementares feitos até 90 dias antes podem ser aceitos (7.5.17).",
         "Periódico (7.5.8): anual, ou menos a critério do médico, para expostos a riscos do PGR que pedem controle médico e para portadores de doença crônica que aumente a suscetibilidade; a cada 2 anos para os demais. Condições hiperbáricas seguem o Anexo IV (6 meses).",
         "Retorno ao trabalho (7.5.9): antes de reassumir, depois de 30 dias ou mais de afastamento por doença ou acidente, ocupacional ou não. O médico decide se o retorno é gradual (7.5.9.1).",
         "Mudança de riscos (7.5.10): antes da data da mudança.",
         "Demissional (7.5.11): em até 10 dias do fim do contrato; dispensável se o último exame clínico foi há menos de 135 dias (graus de risco 1 e 2) ou de 90 dias (graus 3 e 4). O Navid avisa quando dá para dispensar.",
         "No Navid, o intervalo do periódico vem da função (matriz do PCMSO) ou da regra da NR-7, e o médico pode definir um intervalo menor para uma pessoa sem dizer o motivo à empresa.",
     ], "fontes": ["NR-7"]},
    {"chave": "aso", "titulo": "O ASO", "onde": "/atendimentos",
     "itens": [
         "Conteúdo mínimo (7.5.19.1): razão social e CNPJ ou CAEPF; nome completo, CPF e função do empregado; os perigos ou fatores de risco do PGR que pedem controle médico, ou a inexistência deles; os exames clínicos e complementares com as datas; apto ou inapto para a função; nome e registro do médico responsável pelo PCMSO, se houver; data, registro e assinatura do médico que examinou.",
         "A aptidão para atividades específicas exigidas por uma NR (altura, espaço confinado, eletricidade...) vai no ASO (7.5.19.2).",
         "O ASO é disponibilizado ao empregado, em papel quando ele pedir (7.5.19). O Navid imprime com a linha de recebimento.",
         "O ASO não traz diagnóstico nem resultado de exame. As observações escritas pelo médico vão para a empresa: nunca escreva doença ali.",
     ], "fontes": ["NR-7"]},
    {"chave": "audiometria", "titulo": "Audiometria (NR-7, Anexo II)", "onde": "/atendimentos",
     "itens": [
         "Via aérea em 500, 1.000, 2.000, 3.000, 4.000, 6.000 e 8.000 Hz (3.6); via óssea de 500 a 4.000 Hz quando a aérea mostra alteração ou a critério do examinador (3.6.1). O Navid aceita também 250 Hz.",
         "Repouso auditivo de pelo menos 14 horas (3.4): o Navid avisa quando foi menor.",
         "Periodicidade (4.1): na admissão, a cada ano (comparando com a de referência) e na demissão; na demissão vale a audiometria feita até 120 dias antes do fim do contrato (4.1.1). Não existe mais o exame do 6º mês do texto antigo.",
         "Aceitável: todos os limiares até 25 dB(NA). Sugestivo de PAINPSE: 3, 4 e/ou 6 kHz acima de 25 dB e piores que as outras frequências, em uma ou nas duas orelhas (5.2).",
         "Desencadeamento (5.3 e 5.3.1): com a referência toda até 25 dB, a média de 3, 4 e 6 kHz piora 10 dB ou mais, ou uma dessas frequências piora 15 dB ou mais (o sequencial pode ou não passar de 25 dB).",
         "Agravamento (5.4): com a referência já sugestiva, a média de 0,5, 1 e 2 kHz ou a de 3, 4 e 6 kHz piora 10 dB ou mais, ou uma frequência isolada piora 15 dB ou mais.",
         "A referência fica até um sequencial mostrar desencadeamento ou agravamento; esse passa a ser a nova referência (5.5). O Navid escolhe a referência sozinho e mostra a comparação.",
         "O resultado leva nome, idade, CPF, função, empresa, tempo de repouso, audiômetro e data da última aferição acústica, o traçado e o nome e registro do examinador (3.5). Aferição acústica anual e calibração quando o fabricante pedir (ou a cada 5 anos) (3.2).",
         "No audiograma: vermelho e O para a orelha direita, azul e X para a esquerda; < e > para a via óssea.",
     ], "fontes": ["NR-7"]},
    {"chave": "complementares", "titulo": "Exames complementares por agente", "onde": "/empresas",
     "itens": [
         "Agentes químicos com indicador biológico (Anexo I): chumbo, tolueno, xilenos, n-hexano, mercúrio, organofosforados e outros, no ciclo do anexo (em geral semestral).",
         "Poeiras minerais (Anexo III): radiografia de tórax no padrão OIT e espirometria, na periodicidade do quadro do anexo (depende do agente e do tempo de exposição).",
         "Substâncias cancerígenas e radiações ionizantes (Anexo V): o prontuário fica por 40 anos (cancerígenos) ou até o trabalhador fazer 75 anos e ao menos 30 anos depois do desligamento (radiações).",
         "Trabalho em altura (NR-35) e espaço confinado (NR-33): exame voltado ao mal súbito e aos fatores psicossociais; usuais: ECG, glicemia, acuidade visual e avaliação psicossocial, a critério do médico.",
         "Motorista profissional: exame toxicológico de larga janela na admissão e no desligamento (CLT, art. 168, §6º).",
         "As sugestões do Navid (Empresas, função, Sugerir exames) dizem a fonte de cada uma: o que é da NR e o que é prática usual. Quem decide é o médico responsável pelo PCMSO.",
     ], "fontes": ["NR-7"]},
    {"chave": "pcmso", "titulo": "PCMSO e relatório analítico", "onde": "/sst",
     "itens": [
         "O PCMSO se baseia nos riscos do PGR e define os exames de cada função. No Navid: Empresas, a função, Exames do PCMSO; o documento sai em SST.",
         "Relatório analítico anual (7.6.2): número de exames clínicos; número e tipos de complementares; estatística de resultados anormais por exame e por unidade, setor ou função; incidência e prevalência de doenças relacionadas ao trabalho; CATs emitidas; comparação com o relatório anterior.",
         "Relatório simplificado (só exames clínicos e complementares) para grau de risco 1 e 2 com até 25 empregados e 3 e 4 com até 10 (7.6.6). Deve ser discutido com SST e com a CIPA (7.6.5).",
         "MEI, ME e EPP de grau de risco 1 e 2 que declaram não ter exposição a agentes físicos, químicos, biológicos nem fatores ergonômicos ficam dispensadas do PCMSO (NR-1, 1.8.6), mas os exames e o ASO continuam (1.8.7.1; NR-7, 7.7.1 a 7.7.3: periódico a cada 2 anos).",
         "Prontuário: pelo menos 20 anos depois do desligamento (7.6.1.1); eletrônico é permitido com os requisitos do CFM (7.6.1.3).",
     ], "fontes": ["NR-7", "NR-1"]},
    {"chave": "pgr", "titulo": "PGR e gerenciamento de riscos (NR-1)", "onde": "/sst",
     "itens": [
         "O PGR tem o inventário de riscos (perigos, fontes, possíveis lesões, exposição, avaliação e medidas existentes) e o plano de ação (medidas, responsáveis, prazos e acompanhamento).",
         "O critério de probabilidade e severidade é escolhido e registrado pela organização. O Navid usa 1 a 5 em cada um e o produto: até 4 baixo, até 9 moderado, até 16 alto, acima crítico.",
         "Hierarquia de controle: eliminar, substituir, controles de engenharia e proteção coletiva, medidas administrativas, EPI.",
         "Revisão (1.5.4.4.6): a cada 2 anos (3 com sistema de gestão de SST certificado, 1.5.4.4.6.1) e quando houver medidas novas, mudança de processo ou organização, medidas inadequadas, acidente ou doença do trabalho, mudança legal ou pedido justificado dos trabalhadores ou da CIPA.",
         "Dispensas: o MEI não faz PGR (1.8.1); ME e EPP de grau 1 e 2 sem exposição a agentes físicos, químicos ou biológicos, com a declaração digital, também não (1.8.4), mas guardam a AEP.",
         "No Navid, Aplicar o PGR às funções leva os riscos com controle médico para cada função: daí saem o ASO, a matriz do PCMSO e o S-2240.",
     ], "fontes": ["NR-1"]},
    {"chave": "psicossocial", "titulo": "Riscos psicossociais e avaliação psicossocial", "onde": "/sst",
     "itens": [
         "A Portaria MTE 1.419/2024 trouxe os fatores de risco psicossociais para o GRO/PGR. A Portaria 765/2025 adiou o início: o capítulo 1.5 vale desde 26/05/2026.",
         "A fiscalização começou orientando (dupla visita, 90 dias). Desde então, pode haver auto de infração.",
         "O MTE não impõe ferramenta: um questionário (como o COPSOQ) sozinho não é evidência suficiente; o resultado precisa alimentar a avaliação ergonômica preliminar (AEP) ou o inventário de riscos.",
         "Fatores comuns: metas excessivas, jornadas longas, ritmo intenso, baixa autonomia, papéis confusos, falta de apoio, assédio e violência, conflitos, trabalho isolado, insegurança no emprego, pouco reconhecimento, sobrecarga mental.",
         "A avaliação psicossocial individual (NR-33, NR-35 e a critério do médico) é feita pelo(a) psicólogo(a) no atendimento: parecer favorável, favorável com recomendações ou desfavorável. Só o médico lê o detalhe.",
     ], "fontes": ["Portaria MTE 1.419/2024", "Portaria MTE 765/2025", "Perguntas e respostas do MTE sobre o GRO/PGR (2026)",
                   "Guia do MTE sobre fatores de riscos psicossociais", "Manual de interpretação do GRO/PGR (MTE, 2026)"]},
    {"chave": "esocial", "titulo": "eSocial: eventos de SST", "onde": "/esocial",
     "itens": [
         "S-2210 (CAT): até o primeiro dia útil seguinte ao acidente; no óbito, de imediato.",
         "S-2220 (monitoramento da saúde, o ASO): até o dia 15 do mês seguinte ao ASO; no admissional, ao da admissão.",
         "S-2240 (condições ambientais, agentes nocivos): até o dia 15 do mês seguinte à admissão ou à mudança. Sem agente nocivo: código 09.01.001 da Tabela 24.",
         "Um prazo que cai em dia sem expediente passa para o próximo dia útil.",
         "Leiaute em produção: S-1.3 (namespace http://www.esocial.gov.br/schema/evt/evtMonit/v_S_01_03_00). tpExameOcup: 0 admissional, 1 periódico, 2 retorno, 3 mudança de função ou de risco, 4 monitoração pontual, 9 demissional.",
         "ordExame: 1 inicial, 2 sequencial, obrigatório na audiometria (0281). indResult (1 normal, 2 alterado, 3 estável, 4 agravamento) só vai com a autorização do trabalhador, pelo sigilo médico: o Navid só põe com a autorização marcada no atendimento.",
         "Tabela 27, já preenchida no Navid: audiometria tonal 0281, hemograma com plaquetas 0693, glicemia 0658, ECG 0530, EEG 0536, espirometria 1057, raio-X de tórax OIT 1415, acuidade visual 0296. Os outros a clínica completa em Configurações, Exames.",
         "Para transmitir em nome das empresas, a clínica precisa do certificado digital de cada uma ou da procuração eletrônica da Receita no perfil SST. O Navid prepara os eventos, os prazos e o rascunho do XML do S-2220 (sem assinatura).",
         "O CNPJ alfanumérico (letras e números) já é aceito no eSocial e no Navid.",
     ], "fontes": ["eSocial: leiautes S-1.3", "eSocial: Manual de Orientação S-1.3"]},
    {"chave": "documentos", "titulo": "Outros documentos de SST e vencimentos", "onde": "/sst",
     "itens": [
         "LTCAT (base do PPP e do S-2240), laudos de insalubridade (NR-15) e periculosidade (NR-16), AET e AEP (NR-17), PPP eletrônico pelo eSocial.",
         "Treinamentos: trabalho em altura (NR-35) a cada 2 anos; espaço confinado (NR-33) anual; eletricidade (NR-10) a cada 2 anos; CIPA (NR-5) com mandato de 1 ano.",
         "Em SST, cada documento tem emissão, validade e responsável; o Navid avisa 60 dias antes de vencer e mostra à empresa os que a clínica liberar.",
     ], "fontes": ["NR-1"]},
    {"chave": "lgpd", "titulo": "Sigilo e LGPD", "onde": "/configuracoes?aba=equipe",
     "itens": [
         "Dados de saúde são dados pessoais sensíveis (LGPD). Cada pessoa vê só o que a função pede; o servidor confere cada pedido, não só a tela.",
         "A empresa recebe o ASO (apto ou inapto) e o andamento dos exames, nunca o resultado. O intervalo de periódico que o médico define não mostra o motivo.",
         "Prontuário guardado pelo menos 20 anos depois do desligamento; um colaborador com exames não é apagado: fica desligado.",
     ], "fontes": ["NR-7"]},
    {"chave": "mercado", "titulo": "O que o mercado oferece (benchmark)", "onde": "/guia",
     "itens": [
         "Sistemas mais citados: SOC, RSData, Sistema ESO, Indexmed, TOTVS Protheus (SIGAMDT), Senior e Nexo. Só o Indexmed publica preço (a partir de R$ 199 por mês); o RSData cita R$ 4,50 por trabalhador por mês como exemplo de licença.",
         "O básico de todos: empresas, funções e riscos ligando PGR e PCMSO; vencimentos e convocação; agenda e recepção; prontuário e anamnese; ASO assinado; audiometria com audiograma e comparação; PCMSO e relatório analítico; eSocial; portal do cliente; faturamento; rede credenciada; importação.",
         "Onde dá para ser diferente: o fluxo psicossocial (que vale desde maio de 2026), as regras da NR-7 automáticas (incluindo o Anexo II de hoje), convocação pelo WhatsApp, preço público, integração com laboratórios e aparelhos, CNPJ alfanumérico e segurança (LGPD).",
     ], "fontes": []},
]


def secoes() -> list[dict]:
    return [{**s, "fontes": [{"nome": f, "url": FONTES[f]} for f in s["fontes"] if f in FONTES]} for s in GUIA]


def wiki() -> str:
    """O guia como as partes do guia da Íris (secretaria_wiki.WIKI): "# título", "Onde:" e uma linha por regra."""
    partes = []
    for s in GUIA:
        partes.append(f"# Medicina do trabalho: {s['titulo']}\nOnde: {s['onde']}\n" + "\n".join(f"- {i}" for i in s["itens"]))
    return "\n\n".join(partes)
