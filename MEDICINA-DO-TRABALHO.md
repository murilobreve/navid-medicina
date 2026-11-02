# Navid Medicina do Trabalho

Versão do Navid para **clínicas de medicina do trabalho**, construída sobre a mesma base do Navid de psicologia (servidor, login, equipe com permissões, financeiro, fluxo de caixa, impostos, site, Íris). Fica na branch `claude/clever-turing-evq0ly` para testar localmente antes de qualquer decisão sobre o `main`.

Os serviços básicos da clínica, como combinado na reunião:

- **Exames ocupacionais e complementares** (admissional, periódico, retorno ao trabalho, mudança de riscos, demissional e monitoração pontual), com audiometria, laboratório, imagem, ECG, EEG, espirometria, acuidade visual, toxicológico e outros.
- **Avaliação psicológica (psicossocial)**, lançada pelo psicólogo no atendimento.
- **Documentação de saúde e segurança do trabalho**: PGR (engenheiro ou técnico de segurança) e PCMSO (médico responsável), além de LTCAT, laudos, treinamentos, CAT e eSocial.

## Testar no seu computador

1. Rode o Navid como sempre (`./rodar-local.sh` no Mac/Linux ou dois cliques em `rodar-local.bat` no Windows). Ele monta as telas e abre http://localhost:8000.
2. Para ver tudo preenchido, pare o Navid e rode uma vez os dados de exemplo:

   ```bash
   uv run python ferramentas/exemplo_medicina_trabalho.py
   ```

   Depois ligue o Navid de novo e entre em http://localhost:8000/entrar. A senha de todos é `navid-demo-1`:

   | Quem | E-mail | O que vê |
   |---|---|---|
   | Responsável pela clínica | helena@ocupar.exemplo.com.br | Tudo |
   | Médico do trabalho | marcos@ocupar.exemplo.com.br | Prontuário inteiro, exame clínico, conclusão do ASO, PCMSO |
   | Enfermagem | ana.enf@ocupar.exemplo.com.br | Triagem e a ficha aberta (nunca a concluída) |
   | Fonoaudiologia | bia.fono@ocupar.exemplo.com.br | Audiometrias |
   | Psicologia | caio.psi@ocupar.exemplo.com.br | Avaliação psicossocial |
   | Engenharia de segurança | davi.eng@ocupar.exemplo.com.br | PGR, riscos, documentos, eSocial |
   | Recepção | rita.recepcao@ocupar.exemplo.com.br | Cadastro, agenda, chegada, entrega do ASO (só apto/inapto) |
   | Financeiro | fabio.fin@ocupar.exemplo.com.br | Faturas, fluxo de caixa, custos, impostos |
   | RH da Metal Vale (portal, master) | rita.rh@metalvale.exemplo.com.br | O portal da empresa |
   | RH do Bom Preço (portal, master) | joana.rh@bompreco.exemplo.com.br | O portal da empresa |
   | Gerente do açougue do Bom Preço | sergio.acougue@bompreco.exemplo.com.br | Portal restrito ao setor Açougue |

   No computador, o código de entrada aparece na própria tela. Para recomeçar do zero, apague a pasta `dados` com o Navid parado.
3. Para testar a Íris (secretária com IA), ponha a chave da Anthropic em `dados/config-local.txt` (`ANTHROPIC_API_KEY=...`), como no Navid de sempre.

## O que tem

| Tela | O que faz |
|---|---|
| Visão geral | A fila de hoje por etapa, os números do dia e as pendências de cada área (pedidos das empresas, exames vencidos e a vencer, retornos, demissionais, eSocial com prazo, documentos vencendo, faturas a gerar, dados faltando) |
| Atendimentos | Fila do dia (agendados, recepção, triagem, exames, médico, ASO), agenda da semana, pedidos das empresas, busca; novo atendimento marcado ou por ordem de chegada |
| Ficha do atendimento | Triagem de enfermagem, exames complementares lançados por cada área, audiometria com audiograma e laudo pelo Anexo II, avaliação psicossocial, anamnese e exame físico, conclusão (apto/inapto, aptidões, observações), ASO numerado para imprimir |
| Empresas | Cadastro completo (CNPJ, CNAE, grau de risco, contatos, médico do PCMSO, responsável pelo PGR), unidades, setores, funções, riscos de cada função, matriz de exames do PCMSO com sugestões por agente, contrato (por exame, por vida ou fixo, preços por exame, serviços avulsos), acessos do portal, pedidos de dados à empresa |
| Colaboradores | Todos os colaboradores das empresas com a situação dos exames (em dia, vence em 30 dias, vencido, sem ASO, pendente), convocação, prontuário ocupacional unificado, afastamentos, desligamento com a regra do demissional |
| SST | Documentos com validade (PGR, PCMSO, LTCAT, laudos, treinamentos), PGR com inventário de riscos e plano de ação, PCMSO com planejamento do ano e relatório analítico, CAT |
| eSocial | Fila dos eventos S-2210, S-2220 e S-2240 com o prazo de cada um, os dados para transmitir e o rascunho do XML do S-2220; a tabela de exames com o código da Tabela 27 |
| Financeiro | Faturas das empresas (geradas pelo contrato, entram no fluxo de caixa), fluxo de caixa, custos e impostos do Navid |
| Importar dados | Colaboradores e empresas de planilha do Excel, CSV ou colando as linhas, com conferência antes de gravar |
| Meu site | O site da clínica para o Google (o mesmo do Navid, com SEO), falando com as empresas: serviços (exames, audiometria, psicossocial, PCMSO, PGR, LTCAT, eSocial, treinamentos), como trabalhamos, como contratar e as perguntas dos empregadores; a Íris reescreve no tom da clínica sem prometer resultado nem mostrar preço (regras de publicidade do CFM) |
| Guia NR e eSocial | As regras que a clínica usa todo dia, com as fontes oficiais |
| Portal da empresa | O RH cadastra e importa colaboradores, vê quem precisa de exame, pede exames, acompanha até o ASO, baixa ASO, PGR, PCMSO e faturas, responde os pedidos da clínica e cria acessos por setor ou unidade |
| Íris | Consulta empresas, colaboradores, fila e vencimentos; prepara cartões para marcar exame, registrar chegada, cadastrar empresa e colaborador, convocar, gerar fatura e liberar o portal; faz o resto pelo catálogo das telas; explica as NRs e o eSocial |

## Quem vê o quê (o sigilo)

O servidor confere cada pedido, não só a tela (`app/equipe.py`, `app/atendimentos.py`):

- **Médico do trabalho**: o prontuário inteiro, a conclusão e o PCMSO.
- **Enfermagem**: acesso completo à **ficha aberta** (o atendimento que está acontecendo), nunca ao atendimento concluído. Foi a regra que o Rafael explicou na reunião, pela ética e pela LGPD.
- **Fonoaudiologia**: as audiometrias do colaborador, inclusive as anteriores (para comparar com a de referência).
- **Psicologia**: só a avaliação psicossocial.
- **Recepção, financeiro, engenharia e a empresa cliente**: no máximo **apto ou inapto**. A empresa recebe o ASO, que não traz diagnóstico nem resultado.
- **No portal da empresa**, cada acesso vê só os setores e unidades que o master liberou; o apto ou inapto só chega a quem tem a permissão de ASOs, e ninguém da empresa recebe a periodicidade individual que o médico definiu (só a data do próximo exame).
- Cada membro aceita o termo de confidencialidade; quem abre dados clínicos fica no histórico (Configurações, Equipe).

## As regras que o Navid aplica

Conferidas em 02/11/2026 nos textos consolidados do MTE e na documentação do eSocial (S-1.3). O detalhe está no Guia (tela `/guia`) e em `app/normas.py`.

- **Periódico (NR-7, 7.5.8)**: anual para expostos a riscos do PGR que pedem controle médico e para portadores de doença crônica; a cada 2 anos para os demais. O médico pode definir um intervalo menor para uma pessoa sem a empresa saber o motivo.
- **Retorno (7.5.9)**: afastamento de 30 dias ou mais por doença ou acidente. **Mudança de riscos (7.5.10)**: antes da mudança. **Demissional (7.5.11)**: até 10 dias do fim do contrato, dispensável com o último exame clínico há menos de 135 dias (graus 1 e 2) ou 90 dias (graus 3 e 4).
- **ASO (7.5.19.1)**: todos os itens obrigatórios, com as aptidões específicas (NR-10, NR-33, NR-35...).
- **Audiometria (Anexo II)**: frequências de 500 a 8.000 Hz, repouso de 14 horas, admissão, anual e demissão (vale a de até 120 dias), classificação (aceitável, sugestivo de PAINPSE), desencadeamento (inclusive o 5.3.1) e agravamento pela comparação com a referência, e a troca de referência do 5.5.
- **PCMSO**: relatório analítico com os itens do 7.6.2 e o relatório simplificado do 7.6.6; prontuário guardado 20 anos (7.6.1.1).
- **PGR (NR-1)**: inventário, plano de ação, hierarquia de controle, revisão a cada 2 anos (3 com sistema certificado, 1.5.4.4.6.1) e os **riscos psicossociais**, em vigor desde 26/05/2026 (Portaria MTE 1.419/2024, adiada pela 765/2025).
- **eSocial**: S-2210 no dia útil seguinte (óbito, imediato), S-2220 até o dia 15 do mês seguinte ao ASO (admissional: ao da admissão), S-2240 até o dia 15 do mês seguinte à admissão ou mudança; prazo em fim de semana passa ao dia útil seguinte; `indResult` só com a autorização do trabalhador; códigos da Tabela 27 já preenchidos (audiometria 0281, hemograma 0693, glicemia 0658, ECG 0530, EEG 0536, espirometria 1057, RX tórax OIT 1415, acuidade visual 0296); CNPJ alfanumérico aceito.

## O que veio da reunião

| O que foi dito | Onde está |
|---|---|
| Vender para a clínica, que atende as empresas; a maioria das empresas usa clínica (só as grandes têm ambulatório próprio) | O cliente do Navid é a clínica; as empresas são clientes dela, com o portal |
| Prontuário unificado; a fono lança a audiometria (o lançamento, não a execução) | Ficha do atendimento e prontuário do colaborador; audiometria lançada pela fono |
| Médico com anamnese e o prontuário; enfermagem com a triagem e a ficha aberta, não o atendimento concluído | Sigilo por função (acima) |
| Depois de compartilhado com o médico, os outros leem no máximo apto ou inapto | Recepção, financeiro, engenharia e a empresa só veem a conclusão |
| Profissionais: médico, enfermagem, fono, psicólogo, secretária, financeiro, gestão administrativa, engenheiro/técnico de segurança | Funções da equipe com o acesso padrão de cada uma |
| PGR, PCMSO, exames ocupacionais e complementares, avaliação psicossocial, documentação de SST, eventos do eSocial | SST, Empresas (PCMSO), Atendimentos, eSocial |
| Perícia é caso a caso, muito jurídica | Ficou de fora, como o Rafael sugeriu |
| A empresa acessa uma parte da plataforma: colaboradores com admissão e último exame, para a gestão automática de quando chamar | Portal da empresa e o cálculo dos vencimentos e convocação |
| A clínica pede o que faltar | Pedidos de dados à empresa, respondidos pelo portal |
| Acessos com restrições por área da empresa, organizados pelo master | Acessos do portal por setor e unidade |
| Financeiro, cadastro da equipe por hierarquia, divulgação (site, Google), pendências do dia, importação facilitada | Financeiro + faturas, Equipe, Meu site, Visão geral, Importar dados |
| Sistemas citados: Nexus (interface antiga), Protheus SST (implantação de ~R$ 120 mil) | Ver o benchmark abaixo |

## Mercado (benchmark)

Pesquisa feita em 02/11/2026 nos materiais públicos dos fornecedores (não testados):

| Produto | Foco | Destaques | Preço |
|---|---|---|---|
| SOC | Clínicas e SESMT | PCMSO e relatório analítico, agenda com painel, convocação, audiometria com programa de conservação auditiva, PGR, LTCAT, PPP, eSocial com validação, faturamento, portais do cliente, rede credenciada, app do colaborador, assinatura ICP e QR code no ASO | Por vida, sem preço público |
| RSData | Clínicas, consultorias, SESMT | PGR ligado ao PCMSO e ao LTCAT, exames atribuídos pelo nível de ação, agenda kanban, prontuário eletrônico, audiometria, eSocial, assinatura A1, portal do cliente | Exemplo do próprio blog: R$ 4,50 por trabalhador por mês |
| Sistema ESO | Clínicas pequenas e consultores | ASO sem cadastrar a empresa antes, painel de chamada, matriz em uma tela, eSocial em um clique | Teste grátis |
| Indexmed | Pequenas e médias | eSocial, audiometria, assinatura digital, contratos e faturamento; no plano maior, convocação em lote, avisos por WhatsApp, app do colaborador e questionários psicossociais | R$ 199 e R$ 409 por mês |
| TOTVS Protheus (SIGAMDT), Senior, Nexo EHS | SESMT de empresas (ERP) | Convocação, ASO, ambulatório, PCMSO, eSocial | Só com proposta |

O básico de todos: empresas e funções com riscos ligando PGR e PCMSO, vencimentos e convocação, agenda e recepção, prontuário, ASO, audiometria com audiograma e comparação, PCMSO e relatório analítico, eSocial, portal do cliente, faturamento e importação. O Navid MT já cobre esse básico; os pontos para se diferenciar:

- o fluxo psicossocial da NR-1 (em vigor desde maio de 2026, e o MTE diz que questionário sozinho não basta);
- as regras da NR-7 aplicadas sozinhas (incluindo o Anexo II de hoje, sem o exame do 6º mês) e a referência da audiometria trocando sozinha;
- convocação pelo WhatsApp, a Íris por conversa e preço público;
- CNPJ alfanumérico e segurança (LGPD), que já vêm de base.

## O que ainda não é real (próximos passos)

- **Transmissão do eSocial**: o Navid prepara os eventos, os prazos e o rascunho do XML do S-2220 (sem assinatura). Transmitir pede o certificado digital de cada empresa ou a procuração eletrônica do perfil SST.
- **Assinatura digital do ASO e dos laudos** (ICP-Brasil, com QR code) e **validade do prontuário eletrônico** pelos requisitos do CFM.
- **Integração com laboratórios e aparelhos** (audiômetro, espirômetro, ECG) e com redes credenciadas.
- **Arquivos dos documentos de SST** (laudos, LTCAT, PGR assinado) para a empresa baixar: hoje o portal lista os documentos liberados com a validade e abre o PGR e o PCMSO que o Navid monta.
- **Questionário psicossocial organizacional** (pesquisa com os colaboradores pelo portal) alimentando o inventário do PGR.
- **App do colaborador** (convocação, agendamento e o próprio ASO) e avisos automáticos pelo WhatsApp oficial.
- **Plataforma para outras especialidades** (medicina geral, nutrição, odontologia), com o apoio à decisão e o alerta de interações discutidos no fim da reunião: fica para a próxima etapa, sobre esta mesma base.

## Onde fica no código

- `app/normas.py`: as regras (NR-7, Anexo II, NR-1, eSocial) como funções puras, testadas em `tests/test_normas.py`.
- `app/ocupacional.py` (empresas, estrutura, colaboradores, vencimentos, importação), `app/atendimentos.py` (fila, ficha, sigilo, ASO, laudos), `app/sst.py` (PGR, PCMSO, documentos, CAT, eSocial), `app/faturamento.py`, `app/portal_empresa.py`, `app/painel_ocupacional.py`, `app/guia_ocupacional.py`, `app/folhas.py` (as folhas para imprimir).
- Telas em `web/src/pages/oc/`, com a base em `web/src/lib/oc.ts` e `web/src/components/Ocupacional.tsx`.
- Testes de ponta a ponta em `tests/test_medicina_trabalho.py` e `tests/test_secretaria_ocupacional.py`.
