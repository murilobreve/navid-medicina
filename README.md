# Navid

> **Branch de medicina do trabalho.** Esta versão é o **Navid Medicina do Trabalho**: exames ocupacionais e complementares, ASO, audiometria (NR-7, Anexo II), avaliação psicossocial, PGR, PCMSO, eSocial, faturamento por empresa e o portal da empresa cliente, sobre a mesma base do Navid. Como testar, o que tem e as regras aplicadas: [MEDICINA-DO-TRABALHO.md](MEDICINA-DO-TRABALHO.md). Dados de exemplo: `uv run python ferramentas/exemplo_medicina_trabalho.py`.

Navid Plataforma de Psicologia: agenda inteligente, sala de vídeo e Google Meet, prontuário com transcrição, o que acontece antes, durante e depois de cada sessão, tarefas e questionários para o paciente, pendências do dia, financeiro com fluxo de caixa, cobrança, convênios e tributos, o site da clínica com artigos, e a importação dos dados de outro sistema. As telas seguem o layout do Veraxo (menu escuro, "Ver como", barra de cima, números do dia em faixa, cartões), com os azuis do Navid (Noite azul).

## Rodar no seu computador

Precisa do `uv` e do Node.js, os mesmos do Veraxo.

- Windows: dois cliques em `rodar-local.bat`.
- Mac ou Linux: `./rodar-local.sh` no terminal.
- A versão nova (branch `ai-branch`) em qualquer PC com Windows: copie só o `baixar-e-rodar-nova-versao.bat` e dê dois cliques. Ele instala o que falta, baixa a versão para `Navid-ai` (separada da instalação de sempre, com dados próprios), pede uma vez a chave da Anthropic e o ID do workspace e abre http://localhost:8000.
- Configurações deste computador (chave da IA, e-mail, SMS, Pix...) em `dados/config-local.txt`, uma por linha: `NOME=valor`. No computador, os códigos do cadastro e do entrar aparecem na própria tela.

O script instala o que falta, monta as telas e abre http://localhost:8000.

Para testar tudo no seu computador:

1. Em http://localhost:8000, "Ver como fica o seu": o nome, as cores, o ícone ou logo da clínica e a sua foto. Depois, "Criar minha clínica com esta cara" (nome, e-mail, senha e abordagens). A clínica começa vazia, já com o que você montou na prévia.
2. Para trocar depois: Configurações, aba Aparência. "Ícone da clínica" (logo inteiro, com o fundo transparente do PNG, ou foto recortada em círculo) e "Sua foto", que aparece ao lado do seu nome no convite, nas boas-vindas e na página da clínica. Salve.
3. Pacientes, "Novo paciente". Abra o paciente, "Convidar para a clínica" e "Gerar link de convite".
4. Abra o link numa janela anônima ou em outro navegador (o login do psicólogo e o do paciente não cabem no mesmo navegador) e crie a conta do paciente.

Para apagar os pacientes e começar de novo: Configurações, aba Dados, "Apagar todos os pacientes". O seu nome, CRP, foto, cores e mensagens ficam. Uma clínica criada por uma versão antiga com pacientes de exemplo fica vazia sozinha na próxima vez que o Navid abre.

## Gestão

No menu, **Gestão**: a clínica como negócio, com os números da própria clínica.

- **Este mês:** recebido, previsão até o fim do mês e a meta de receita; as sessões da semana contra o limite que você definir (padrão 25), com aviso quando passa; quanto sobrou depois dos custos e quantas sessões pagam os custos do mês; o valor em atraso.
- **Período (3, 6 ou 12 meses):** recebido e previsto, custos, quanto sobrou, valor médio e custo por sessão, sessões realizadas, taxa de faltas, quanto da agenda foi ocupada e pacientes ativos, novos e altas.
- **Gráficos:** recebido e custos por mês, para onde vai o dinheiro (custos por categoria), sessões e faltas por mês (com os números também em tabela) e o mapa de dias e horários em que você atende.
- **Pacientes para olhar:** quem está ativo sem sessão há 30 dias e nada marcado, e quem faltou duas vezes ou mais.

## Custos

Em **Financeiro, aba Custos**, qualquer gasto da clínica, em 45 categorias: espaço (aluguel, sala por hora, condomínio, IPTU, luz, água, internet, limpeza...), profissão (anuidade do CRP, supervisão, terapia pessoal, cursos, testes, material lúdico, seguro), tecnologia, pessoas (secretária, encargos, contador), impostos e taxas (carnê-leão, INSS, ISS, Simples, maquininha e Pix, banco, alvará), divulgação, deslocamento e outros.

- **Como se repete:** todo mês, uma vez por ano, em parcelas (o notebook em 10x), só uma vez, por sessão atendida (a sala alugada por hora) ou uma porcentagem do que você recebe (a maquininha, o Simples).
- O que se repete vira uma conta por mês sozinho. Cada conta pode ter o valor do mês ajustado (a conta de luz), ser marcada como paga ou tirada daquele mês. Mudar um custo vale deste mês em diante e não mexe nas contas já pagas.
- Ao cadastrar um custo que começou antes, as contas que já venceram entram como pagas.
- Para parar, "outubro foi o último mês"; para algo cadastrado errado, "apagar de vez".
- **Dedutível no livro-caixa:** cada categoria já vem com a sugestão comum para quem declara como pessoa física (carnê-leão). É só um ponto de partida: confirme com o seu contador.
- **Lançar no fluxo de caixa:** cada custo (e cada conta do mês) pode entrar ou não no fluxo de caixa; o comprovante pode ir junto, em foto.
- Os custos não são apagados por "Apagar todos os pacientes".

## Financeiro

No menu, **Financeiro**, com cinco abas: Visão geral, Fluxo de caixa, Cobrança, Custos e Tributos.

- **Visão geral ("Financeiro de outubro"):** por dia, semana ou mês. Entrou, a receber (com o atraso), saiu e sobrou; o gráfico de entradas, saídas e saldo (quando há custos ou lançamentos); de onde vem e para onde vai o dinheiro; a cobrança em resumo (as mais atrasadas, com "Cobrar via Pix") e as próximas contas.
- **Fluxo de caixa:** tudo o que entrou e saiu, dia a dia: as sessões dos pacientes, os convênios (já sem glosa e retenção), outras fontes (palestra, supervisão, aula, laudo, sublocação) e as saídas (custos da clínica, impostos, retiradas). Saldo inicial ("quanto havia em caixa em tal dia"), o que está previsto e o que atrasou, "Recebi" e "Paguei" na própria lista, lançamentos que se repetem ("este e os próximos"), pessoa física ou empresa com CPF ou CNPJ e o imposto retido, e a planilha para exportar.
- **Cobrança:** em aberto, atrasadas, pagas e todas, com busca; quem está devendo, com "Cobrar tudo" pelo WhatsApp; "Recebi" com a forma (Pix, dinheiro, débito, crédito, transferência, link), desfazer e cancelar; a nota fiscal de cada pagamento, para quem tem CNPJ (veja Nota fiscal); pacote de sessões; relatório para reembolso, pronto para imprimir.
- **Convênios:** o cadastro (valor por sessão, prazo, retenção), o paciente de convênio com a carteirinha, as cobranças que vão para o convênio e não para o Pix do paciente, o faturamento por lote com guias, a planilha do lote, o pagamento com glosas, e as faltas que viram cobrança particular ou são canceladas. O XML do padrão TISS de cada operadora ainda não.

## Pix automático (Asaas)

Sem nada ligado, o Pix do paciente é o da chave do psicólogo (o mesmo código para tudo) e cada pagamento é confirmado à mão ("Recebi" ou "Já paguei"). Com o Asaas, cada cobrança ganha um Pix só dela, feito na conta do próprio psicólogo, e o Navid marca como paga sozinho em alguns segundos: o comprovante sai, o dia registra e a cobrança aparece em Financeiro com "Pix automático".

- **Ligar:** o psicólogo abre uma conta grátis em asaas.com (CPF ou CNPJ), gera uma chave em Integrações, Chaves de API, e cola em Configurações, Pagamentos, "Receber pelo Asaas". O Navid confere a chave com uma leitura que não muda nada, guarda cifrada com a chave mestra (como o token do Google) e cria na conta do Asaas um aviso de pagamento (webhook) para `/api/asaas/webhook/<consultório>`, com um token aleatório também cifrado. "Desconectar" apaga o aviso e os Pix ainda em aberto no Asaas, e esquece a chave.
- **Preço:** o Asaas cobra R$ 1,99 por Pix recebido (R$ 0,99 nos 3 primeiros meses da conta), sem mensalidade nem adesão, segundo asaas.com/precos-e-taxas em 19/10/2026. O valor cai na conta do Asaas já sem a taxa.
- **Chave Pix no Asaas:** cadastre uma chave Pix na conta do Asaas. Sem ela, o código do Pix vale só até o fim do dia (o Navid gera outro quando vence).
- **Testar:** uma conta em sandbox.asaas.com dá uma chave `$aact_hmlg_...`. O Navid reconhece o sandbox pela chave, mostra "Sandbox" nas Configurações e "Teste" no Pix do paciente, e nenhum dinheiro de verdade entra. A chave de produção começa com `$aact_prod_`.
- **Como confirma:** o aviso do Asaas marca a cobrança paga na hora (uma vez só, mesmo que o aviso chegue repetido). Enquanto o paciente espera na tela, ela confere a cada 4 segundos por até 5 minutos; e o minuto das automações pergunta ao Asaas, a cada 10 minutos, pelos Pix feitos nos últimos 3 dias. No seu computador o Asaas não alcança o Navid e não há aviso: valem a tela e o minuto. No ar, o endereço do aviso usa `NAVID_HOST_PRINCIPAL`.
- **O que muda nas cobranças:** o Pix nasce quando o paciente abre a cobrança para pagar ou quando o psicólogo usa "Cobrar" (a mensagem leva o copia e cola dela). "Recebi" à mão, cancelar ou mudar o valor apaga o Pix pendente no Asaas. Desfazer um recebimento faz a cobrança esquecer aquele Pix.
- **Privacidade:** o Asaas recebe o nome e o CPF de quem paga (o paciente, ou o responsável de um menor), porque o banco exige o CPF para gerar o Pix; sem CPF no cadastro, o app do paciente pede o CPF ou deixa pagar pela chave, como antes. Não vão e-mail, telefone nem nada das sessões: a descrição é sempre "Sessões de psicologia", e os avisos do próprio Asaas para o paciente ficam desligados.

## Tributos

Em **Financeiro, aba Tributos**, o que vale hoje e o que vem para quem atende pelo CPF ou tem CNPJ, com as contas da própria clínica. Tudo é estimativa para planejar: confirme com o seu contador.

- **Perfil fiscal:** pessoa física, pessoa física contribuinte em 2027, Simples (dentro ou fora do DAS) ou Lucro Presumido; ISS do município (isento, fixo ou percentual) e INSS (20%, 11% ou nenhum).
- **Receita Saúde:** a fila de pagos sem recibo, com os dois CPFs (quem pagou e quem foi atendido), uma emissão por pagamento e o passo a passo para a secretária emitir por procuração. Não existe API oficial para emitir: o Navid prepara os dados. Para vários de uma vez, o arquivo do mês no formato da própria Receita (manual do Receita Saúde 2.1, pergunta 24) para importar no Carnê-Leão Web (Escrituração, Importar Escrituração), com o que fica de fora e como resolver, e depois "marcar como emitido" todos os do arquivo.
- **Carnê-Leão e livro-caixa:** mês a mês, com a tabela de 2026 e o redutor da Lei 15.270/2025, o livro-caixa ou o desconto simplificado (o que for melhor), o DARF 0190 no último dia útil do mês seguinte (o que fica abaixo de R$ 10 soma no mês seguinte) e o "lançar no fluxo de caixa". O que vem de empresa, com retenção, fica separado.
- **Simulador:** pessoa física hoje e em 2027, Simples dentro e fora do DAS (Anexo III ou V pelo Fator R), Lucro Presumido, e a CBS de 2027 no preço da sessão (redução de 60% da psicologia).
- **Calendário fiscal** com lembretes (DARF, INSS, DAS, ISS, DMED, declaração e as datas da reforma), **para o contador** (planilhas de recebimentos, despesas, lançamentos e recibos) e a **DMED**.
- **Entenda os tributos:** CPF ou PJ, a tributação de hoje e o que vem com a reforma (IBS e CBS), as datas próximas, o regulatório (CFP e LGPD) e o que o Navid já faz de cada item, com as fontes.

## Nota fiscal (NFS-e)

Para quem atende com CNPJ (ME ou EPP no Simples Nacional, ou Lucro Presumido). Desde 1º de novembro de 2026, quem está no Simples emite a NFS-e só no padrão nacional (Emissor Nacional, Resolução CGSN 191/2026). Psicologia é o item 4.16 da LC 116, código de tributação nacional 041601. Quem atende pelo CPF continua com o Receita Saúde e não precisa disto.

- **Por que pela Focus NFe:** a API nacional pede o certificado digital A1 de cada empresa e não aceita procuração. A Focus NFe guarda o certificado e emite por ela; o Navid fala só com a Focus (`app/nfse.py`).
- **Configurar:** Configurações, aba Nota fiscal. Os dados da empresa (CNPJ, razão social, inscrição municipal, endereço com o código IBGE pelo CEP, regime, ISS no DAS ou fora, alíquota só se a prefeitura pedir), o certificado A1 (.pfx ou .p12) com a senha, e se a nota sai sozinha ao registrar o pagamento. **O certificado e a senha vão direto para a Focus e não ficam no Navid**; a chave de acesso da empresa que a Focus devolve fica cifrada com a chave mestra. O Navid mostra a validade do certificado e avisa 30 dias antes de vencer.
- **Emitir:** em Financeiro, Cobrança, cada pagamento particular tem "Emitir nota". Com "emitir sozinha" ligado, a nota entra na fila quando o psicólogo registra o pagamento e sai no minuto seguinte; o "Já paguei" do paciente espera o psicólogo conferir. A nota fica em processamento até a Focus avisar (gatilho) ou o Navid perguntar (a cada 5 minutos, por até 2 dias; depois, o botão Atualizar) e vira "Nota nº ..." com o PDF, ou "Nota não saiu" com o motivo que a Receita deu. Cancelar pede o motivo, com 15 letras ou mais. Desfazer um recebimento tira da fila a nota que ainda não saiu e avisa para cancelar a que já saiu. O paciente vê o link "Nota fiscal" em Pagamentos, no app. A nota de sessão paga por convênio (em nome do convênio) ainda é pelo Emissor Nacional.
- **O que vai na nota:** quem pagou (o paciente, ou o responsável quando o cadastro tem o CPF dele) com o CPF e o nome, o valor e a descrição "Serviços de psicologia. Competência: outubro de 2026.". Nunca o dia da sessão, o nome do paciente quando o responsável paga, nem nada do prontuário. O e-mail do paciente não vai para a Focus.
- **No servidor:** `NAVID_FOCUS_TOKEN`, o token principal da conta do Navid na Focus, que cadastra as empresas (sem ele, a aba diz que a nota não foi ligada neste servidor); `NAVID_FOCUS_AMBIENTE`, `homologacao` (o padrão: notas de teste, sem valor fiscal) ou `producao` (cada consultório começa nas notas de teste e passa para as que valem quando quiser); `NAVID_FOCUS_WEBHOOK_SEGREDO`, o valor que a Focus manda no cabeçalho `X-Navid-Segredo` de cada aviso para `/api/nfse/aviso/<consultório>` (sem ele, ou fora de `https`, o Navid só pergunta). A área admin mostra "NFS-e (Focus NFe)" em Serviços do servidor.
- **Custo:** a conta na Focus é do Navid. Plano Start, R$ 119,90 por mês com até 3 CNPJs; Growth, R$ 572 por mês com CNPJs ilimitados (preços de outubro de 2026: confira no site da Focus antes de contratar). O certificado A1 o psicólogo compra numa certificadora.

## Agenda inteligente

- **Tudo numa grade:** sessões, bloqueios, eventos pessoais e da clínica (com repetição) e uma faixa por dia com as contas a vencer, as entradas previstas, os convênios, os impostos e os feriados.
- **Pedidos do site em tempo real:** a página da clínica mostra os melhores horários e se atualiza sozinha. Quem pede diz se é a primeira vez ou se já é paciente (reconhecido pelo telefone, sem revelar nada na página) e se quer horário fixo. O horário fica reservado por 72 horas e chega na aba **Pedidos do site** para confirmar (o cadastro sai do próprio pedido), oferecer outros horários ou recusar.
- **Sugestões, sem IA:** cada horário livre ganha uma nota e o motivo ("logo depois da sessão das 14h, sem deixar buraco", "livre nas próximas 8 semanas", "dentro da disponibilidade da pessoa"). Para encaixar alguém com horário fixo, o Navid propõe mudar o horário de um paciente atual (um movimento ou em cadeia), com a mensagem pronta para combinar com ele. Também avisa de série acabando, paciente sem próxima sessão, buracos no dia, dia cheio ou sem pausa, lista de espera com horário que serve, quinzenais que podem dividir um horário e faltas no mesmo horário.
- **No Google Agenda e no celular:** em Configurações, Atendimento, um link particular (.ics) que o Google Agenda, o iPhone e o Outlook assinam. As sessões vão só com as iniciais do paciente (ou só "Sessão", ou o primeiro nome), as desmarcadas saem de lá, os eventos e bloqueios entram, e nada do prontuário vai junto. O Navid guarda só o hash do link: gerar outro ou desligar faz o antigo parar de funcionar.

## Pendências do dia

Na Visão geral, **Pendências de hoje**: um checklist com barra de progresso. Agenda (sessões a confirmar, primeira consulta, eventos, pedidos do site), pacientes (evoluções, registros, tarefas atrasadas, questionários respondidos, aniversários, contrato, CPF) e financeiro (cobranças atrasadas, contas e impostos vencendo, entradas previstas, Receita Saúde, lote de convênio). Cada item marca como feito no dia, adia para amanhã ou abre a ação certa; os itens próprios podem ter dia, hora, paciente e repetição. "Ver amanhã" ajuda a planejar.

## Importar dados

No menu, **Importar dados** (também oferecido na criação da clínica): pacientes, agenda, cobranças, custos, entradas, convênios, evoluções, lista de espera e eventos de outro sistema ou planilha.

- Aceita CSV, Excel (XLSX e os "XLS" que são HTML), ODS, HTML, XML, JSON, Word, PDF, fotos, contatos (VCF), calendário (ICS do Google, Outlook, iCloud) e ZIP.
- O código lê cada arquivo e tenta primeiro um mapa por sinônimos, de graça. Só quando sobra dúvida a IA mapeia as colunas, e ela vê os títulos e uma amostra com nomes, CPFs, telefones e e-mails mascarados, nunca a planilha. Fotos e PDFs são lidos pela IA. A conferência final é barata e vê só números.
- Na revisão dá para trocar o campo de cada coluna e responder às perguntas sem gastar IA, com prévia de cada tipo. A importação entra inteira ou não entra; completa cadastros sem sobrescrever, não duplica, não manda mensagem sozinha e pode ser desfeita por 30 dias. Os arquivos ficam criptografados até lá.
- A primeira importação com IA é grátis; as seguintes usam os pedidos de IA. Importar sem IA é sempre grátis.

## Transcrição das sessões

Desligada até o psicólogo ligar. Em **Configurações, aba Transcrição**, ele lê e aceita o termo (o aceite fica registrado com data e versão), escolhe por quanto tempo guardar (30 dias a 5 anos, ou até apagar) e como transcrever. Cada paciente também precisa autorizar: pelo app (um cartão no início, com o que vai acontecer) ou por termo assinado em papel, que o psicólogo registra no prontuário. O paciente retira a autorização quando quiser, e o psicólogo recebe um aviso.

- **Na sessão:** o botão "Transcrever esta sessão" aparece na sala só quando os dois aceitaram. A tela do paciente mostra "Esta sessão está sendo transcrita" o tempo todo, com um botão para parar. Encerrar a sessão encerra a transcrição.
- **Como vira texto:**
  - *No navegador* (padrão, sem instalar nada): o Chrome ou o Edge transcrevem o que o microfone do psicólogo ouve. O som vai ao serviço de voz do Google ou da Microsoft. Serve melhor para sessão presencial.
  - *No servidor*: a sala grava trechos de 15 segundos da fala do psicólogo e da do paciente, separados, e o servidor transcreve cada um dizendo quem falou. Com `pip install faster-whisper` (ou `uv add faster-whisper`) roda no próprio computador e o som não sai dele (`NAVID_WHISPER_MODELO`, padrão `small`). Ou um serviço compatível com o Whisper: `NAVID_TRANSCRICAO_URL` (padrão o da OpenAI), `NAVID_TRANSCRICAO_CHAVE` e `NAVID_TRANSCRICAO_MODELO` (padrão `whisper-1`; serve Groq ou um servidor whisper seu).
- **Como fica guardado:** nunca o áudio. O som de cada trecho só existe enquanto vira texto. O texto é cifrado com AES-256-GCM antes de entrar no banco, com uma chave própria de cada clínica. Essa chave fica no banco, cifrada por uma chave mestra que fica fora dele: `NAVID_CHAVE_MESTRA` (32 bytes em base64) ou o arquivo `dados/chave-mestra.key`, criado na primeira transcrição. Sem a chave mestra, uma cópia do banco não abre nenhuma transcrição. **Guarde a chave mestra separada das cópias do banco e não a perca:** sem ela, as transcrições não abrem mais. No Fly, use `fly secrets set NAVID_CHAVE_MESTRA=...`.
- **Pelo Google Meet:** a chamada acontece na aba do Meet, então a sala do Navid ouve essa aba. Ao clicar em "Transcrever pelo Meet", o navegador pede uma aba: o psicólogo escolhe a do Meet e deixa marcado "Compartilhar o áudio da guia". O som da aba é a voz do paciente (o Meet não devolve a própria voz) e o microfone é a do psicólogo, então o "quem falou" sai certo. Usa sempre o modo servidor, mesmo que o padrão seja o navegador, e só funciona no Chrome ou no Edge, no computador. Com fone de ouvido fica melhor: sem ele, o microfone também ouve o paciente. Como o paciente não vê a tela do Navid dentro do Meet, a sala tem um botão para copiar o aviso e colar no chat da chamada, e a página da sessão do paciente no Navid mostra o aviso com o botão Parar. Se o compartilhamento parar (o botão "Parar de compartilhar" do navegador), a sala avisa e oferece compartilhar de novo.
- **Termo novo:** o termo de 18/10/2026 fala do Meet e da IA. O psicólogo aceita de novo em Configurações. A autorização antiga do paciente continua valendo para a Sala do Navid e o presencial; para o Meet e para a IA, o paciente renova no app (o pedido aparece lá) ou o psicólogo registra o termo novo assinado no prontuário.
- **Rascunho da evolução com IA:** ligado em Configurações, Transcrição. Na sala ("Rascunhar a evolução com IA") ou no prontuário, a IA (Claude, da Anthropic) lê a transcrição, as anotações da sessão e os tópicos da abordagem e devolve a evolução sugerida nesses tópicos, os temas, o que retomar, os combinados e as falas que pedem atenção (risco dito com clareza, sem avaliar). O psicólogo junta às anotações ou substitui, revisa e encerra. Vão só o texto e as anotações: nunca o nome ou o cadastro do paciente. O rascunho fica cifrado junto da transcrição e some com ela. O modelo é o Claude Haiku 5.5 com esforço alto (`NAVID_IA_MODELO_SESSAO`, padrão `claude-haiku-5-5`): uns décimos de centavo de dólar por sessão. Se ele recusar o pedido (o filtro de segurança dele pode barrar sessões que falam de suicídio, violência ou abuso, e ele não tem retomada automática), o mesmo pedido vai na hora para o Claude Sonnet 5.5 (`NAVID_IA_MODELO_SESSAO_RECUSA`). `NAVID_IA_SESSOES_MES` é o limite por clínica no mês (padrão 100). O custo de cada rascunho, e de cada recusa, aparece na área admin.
- **Comparar modelos:** `comparar-rascunhos-ia.bat` (ou `uv run python ferramentas/comparar_rascunhos.py`) manda oito sessões inventadas (`ferramentas/sessoes_ficticias.json`, com e sem falas de risco, uma só com um lado da conversa, uma com nome de terceiro) para o Haiku, o Sonnet e o Opus, confere sozinho se seguiram os tópicos, se pegaram as falas de risco, se deixaram o nome de fora e se avisaram do lado faltando, e abre um relatório lado a lado com o custo de cada um. Mostra a estimativa e pergunta antes de gastar. O Claude não recebe áudio: a voz vira texto antes, pelo Whisper.
- **Ler e apagar:** no prontuário do paciente, em Transcrições, só o psicólogo lê, com busca e botão de copiar (para levar à evolução só o necessário). Cada leitura entra na atividade. A transcrição se apaga sozinha no prazo, ou na hora pelo botão Apagar. "Apagar todos os pacientes" também apaga as transcrições.
- A transcrição apoia o registro, mas não substitui a evolução no prontuário. Dados de saúde são dado sensível na LGPD (art. 11), e o sigilo segue o Código de Ética (art. 9º).

## Personalização

- **Aparência:** nome da clínica, ícone ou logo, a sua foto, as cores, a apresentação e a mensagem de boas-vindas.
- **Layout:** letra dos títulos (editorial, moderna, clássica ou a do aparelho), cantos (suaves, retos ou redondos), espaçamento (confortável ou compacto), menu (escuro na sua cor ou claro), página da clínica (com capa ou simples) e o tema que o paciente vê (do aparelho, sempre claro ou sempre escuro). Muda na hora, para você ver, e vale para o painel, o celular do paciente, o convite e a página.
- **Endereço:** o nome do link da clínica (`/c/gustavodaniel`), de 3 a 40 letras minúsculas, números e hífen. Ao trocar, o endereço antigo continua funcionando e leva ao novo, e ninguém mais pode pegá-lo. Alguns nomes são reservados (`www`, `app`, `api`, `admin`...).
- **Subdomínio:** com `NAVID_DOMINIO=navid.com.br` (e o DNS `*.navid.com.br` apontando para o Navid), cada clínica abre em `gustavodaniel.navid.com.br`, e os links de convite e da bio saem nesse endereço. No seu computador, `gustavodaniel.localhost:8000` já funciona sem configurar nada.

## Abordagens

Na criação da clínica o psicólogo escolhe uma ou mais abordagens: TCC, Psicanálise, Humanista, Sistêmica, Gestalt, ACT e DBT, Junguiana, Análise do Comportamento. A primeira é a principal, que os pacientes novos recebem. Cada paciente fica numa delas (Cadastro do paciente), e a dele decide:

| Onde | O que muda |
|---|---|
| Prontuário | os modelos para começar cada evolução (TCC: revisão da tarefa, agenda; Psicanálise: material trazido, transferência) |
| Formulação do caso | os campos (crenças centrais na TCC, hipótese diagnóstica na Psicanálise, genograma na Sistêmica, análise funcional na Comportamental) |
| Sala | o roteiro ao lado da sessão e o aviso de tempo (Psicanálise e Junguiana sem aviso) |
| Tarefas | os modelos prontos; alguns abrem um formulário no celular e contam como feitos quando o paciente envia |
| Celular do paciente | os registros que ele preenche (pensamentos, ABC, sonhos, awareness, valores, padrão em família, diário), as perguntas da anamnese, e se aparecem humor, tarefas e questionários |
| Automações | o questionário a cada 4 semanas e o follow-up de quem sumiu valem só onde a abordagem usa |

A Humanista tem uma **wiki** dentro do app (Configurações, aba Abordagens, ou "Wiki da abordagem" na formulação do caso do paciente): o que é, a história no mundo e no Brasil, os conceitos centrais, a família humanista-experiencial, como fica no Navid, o que a pesquisa mostra e os estudos recentes, com as fontes. Só o psicólogo vê. O conteúdo fica em `app/wiki.py`, pronto para receber as outras abordagens.

Tudo é ponto de partida: qualquer modelo pode ser reescrito, e um questionário pode ser enviado a qualquer paciente. As abordagens mudam em Configurações, Abordagens; quem estava numa abordagem retirada passa para a principal, e o que já foi escrito continua.

## Em volta de cada sessão

| Quando | Paciente, no celular | Psicólogo |
|---|---|---|
| 24 horas antes | Check-in: como está chegando (0 a 10) e o que quer trazer. Substitui o "como você está agora?" naquele dia | Lê o check-in na sala, ao lado das anotações |
| Na hora | Página da sessão: testa câmera e microfone, respira um minuto com o círculo (4 tempos para inspirar, 6 para soltar) e entra na sala de espera | Começa a sessão e a chamada liga sozinha |
| Na sessão | Vídeo direto entre os dois aparelhos, criptografado, sem gravação. Pode desligar a câmera ou o microfone | Vê o vídeo, o check-in, o plano de crise, o roteiro da abordagem e as perguntas do dia |
| Entre as sessões | Até três perguntas do dia escritas pelos dois; plano de segurança com botões para ligar (188, 192, as pessoas da lista); documentos; remarcar sozinho nos horários livres, dentro da regra de antecedência | Aba Medidas com as curvas, o aviso de "fora da trajetória" (6 semanas ou mais, começo em 10 ou mais e queda menor que 20% no questionário) |
| No fim | Carta de alta no acesso | Alta com carta, sessões futuras desmarcadas e uma mensagem três meses depois |

Na visão geral, "Para fechar o dia" junta o que ficou: evoluções sem registro na última semana, recibos do Receita Saúde por emitir, pessoas da página esperando resposta e registros novos.

Documentos (aba Documentos do paciente): declaração de acompanhamento no texto que a Resolução CFP 06/2019 permite (sem sintomas, diagnóstico ou CID), comprovante de pagamento do mês e carta. Saem no papel timbrado da clínica, com data, assinatura e CRP; o paciente abre no celular e salva em PDF.

Receita Saúde (Financeiro, aba Receita Saúde): desde janeiro de 2025 o recibo de quem atende como pessoa física sai pelo Receita Saúde, no aplicativo Receita Federal ou no Carnê-Leão Web. Não há como emitir por fora, então o Navid lista os pagamentos do mês com quem pagou, CPF, valor e data prontos para copiar, marca o que foi emitido e avisa no começo do mês o que faltou.

## Vídeo

A chamada é WebRTC: o servidor só apresenta os dois navegadores (por um WebSocket em `/api/sala/<sessão>/ws`) e o vídeo vai criptografado de um aparelho para o outro, sem passar pelo servidor. Um paciente só entra na sala da própria sessão, no dia dela.

- A câmera só funciona em `https` (ou em `localhost`). No Fly e no túnel do Cloudflare isso já vem pronto.
- Em redes muito fechadas (algumas empresas, alguns planos de celular com CGNAT) os dois aparelhos não se encontram direto e é preciso um servidor TURN para repassar o vídeo. O mais simples é o TURN da Cloudflare (os primeiros 1.000 GB do mês são grátis): `NAVID_TURN_CLOUDFLARE_ID` e `NAVID_TURN_CLOUDFLARE_TOKEN`, e cada pessoa recebe uma senha que vale 6 horas. Ou um coturn seu: `NAVID_TURN_URL` (por exemplo `turn:turn.seudominio.com:3478`) e, de preferência, `NAVID_TURN_SECRET`, o mesmo `static-auth-secret` do coturn: cada pessoa recebe uma senha que vale 6 horas. Sem o segredo, `NAVID_TURN_USER` e `NAVID_TURN_PASS` dão uma senha fixa.
- `NAVID_STUN` troca os servidores STUN (o padrão usa os do Google e da Cloudflare).

## Várias clínicas, cada uma com a sua cara

- A primeira página (`/`) apresenta o Navid. Dali o psicólogo cria a clínica dele em `/criar` (nome, nome da clínica, CRP, e-mail, senha e abordagens) e qualquer pessoa entra em `/entrar` só com e-mail e senha: o e-mail diz de qual clínica ela é.
- Cada clínica é um arquivo separado em `dados/consultorios/` (no Fly, `/data/consultorios/`). Um psicólogo nunca alcança os pacientes de outro, e o índice `dados/navid.db` guarda só quem é de qual clínica.
- Configurações, aba Aparência: nome da clínica, foto ou logo, as duas cores (destaque e menu), a apresentação e a mensagem de boas-vindas. O app inteiro, o convite e o celular do paciente mudam para essas cores. O Navid aparece só numa linha pequena no rodapé.
- Configurações, aba Mensagens: o texto de cada mensagem que sai no WhatsApp ou e-mail (convite, boas-vindas, sessão marcada, lembretes de 24 h e 1 h, tarefa, cobrança, follow-up), com as palavras entre chaves trocadas para cada paciente e a prévia ao lado.
- Cada clínica tem uma página própria, `/c/nome-do-consultorio`, para pôr na bio ou no cartão: os pacientes entram por ela.
- Para dar acesso a um paciente: abra o paciente e clique em "Convidar para a clínica". O link vale 7 dias e funciona uma vez. Ao abrir, o paciente vê a clínica (foto, nome, cores, boas-vindas, apresentação e abordagens) e cria a conta ali. Ele não vê as anotações do prontuário, a formulação do caso, os alertas nem os outros pacientes.
- Paciente esqueceu a senha: "Acesso ativo", "Remover acesso" e um convite novo. Psicólogo esqueceu a senha: com o Navid fechado, `uv run python -m app.trocar_senha seu@email.com`.
- Servidor de teste aberto na internet: defina um código (`fly secrets set NAVID_CODIGO_CADASTRO=uma-palavra`) e só cria clínica quem souber. Sem o código, o cadastro fica aberto.
- Quem já usava a versão de uma clínica só: o `diva.db` antigo vira a primeira clínica do índice na primeira vez que o Navid abre, com tudo dentro.

## Personalizar com IA

- Configurações, aba **Personalizar com IA**: o psicólogo manda prints do site antigo ou de posts, o logo, fotos do espaço e a equipe (nome, CRP, uma frase e a foto, com a autorização por escrito marcada), e diz como quer que fique. O Claude Sonnet 5.5 escolhe, só entre as opções que o Navid sabe desenhar, as cores, a letra, os cantos, o menu, a capa da página, os textos e quais imagens usar. O servidor confere tudo antes de guardar (cores com contraste, opções conhecidas, tamanhos, as regras de publicidade do CFP) e avisa o que tirou. Nada chega aos pacientes antes da prévia (a página de verdade, no celular e no computador) e do "Aplicar à clínica", que pode ser só em partes. Cada aplicação guarda a aparência anterior em **Versões**. "Mais calmo", "Mais contraste", "Mais claro" e "Mais escuro" variam a proposta sem gastar pedido.
- São **5 pedidos grátis** (não vencem); pedido que falha não conta. Depois, os pedidos comprados (veja Pedidos de IA) ou os que a equipe der pela área admin.
- No servidor: `ANTHROPIC_API_KEY` e, quando a chave não é de um workspace, `ANTHROPIC_WORKSPACE_ID` (`wrkspc_...`). `NAVID_IA_MODELO` troca o modelo (padrão `claude-sonnet-5-5`). As imagens e o site antigo vão para a Anthropic só para montar a proposta.

## Pedidos de IA

Cada parte com IA mostra quantos pedidos grátis restam e o caminho para comprar mais (Configurações, **Pedidos de IA**). Pedido que falha não conta.

| Recurso | Grátis |
|---|---|
| Personalização | 5, que não vencem |
| Site | 10 por mês (`NAVID_IA_SITE_MES`) |
| Artigos | 5 por mês (`NAVID_IA_ARTIGOS_MES`) |
| Rascunho da evolução | 100 por mês (`NAVID_IA_SESSOES_MES`) |
| Importação de dados | 1, que não vence |
| Qualquer outro | 10 por mês |

- **Compra:** pacotes de pedidos pelo Pix do Navid, com "Já paguei"; a equipe confirma no admin, aba Pagamentos, e os pedidos comprados não vencem. O preço de cada pedido é o custo médio da IA naquele recurso (dos últimos 90 dias, ou um valor de partida) em reais, mais a margem: `NAVID_IA_MARGEM` (padrão `0.5`, 50%) e o dólar em `NAVID_DOLAR` (padrão `5.50`). O admin vê custo, venda e margem.
- Mudar o grátis de um mês não mexe nos meses que passaram nem nos pedidos comprados.

## Plano, mês grátis e verificação em dois fatores

- Cadastro sem cartão: o psicólogo confirma o e-mail e o celular com dois códigos de 6 números e ganha 30 dias grátis. Depois, **Plano Básico, R$ 49,90 por mês**: sem pagamento confirmado, a área do psicólogo espera na tela do plano (os pacientes continuam entrando). O psicólogo paga pelo Pix do Navid e avisa "Já paguei"; a equipe confirma na área admin e tudo reabre sozinho.
- Ao entrar de um aparelho novo, o psicólogo digita um código que vai para o e-mail e o celular ("Confiar neste aparelho" por 30 dias).
- **Aplicativo autenticador** (Configurações, aba Segurança): Google Authenticator, Microsoft Authenticator, 1Password ou Bitwarden. O psicólogo confirma a senha, lê o QR code, digita o primeiro código e guarda 10 códigos de recuperação (cada um vale uma vez, para quem perdeu o celular). Daí em diante, num aparelho novo, o Navid pede o código do aplicativo e não manda nada: não custa nada, funciona sem o e-mail chegar e ninguém recebe o código no lugar dele. Ao ligar, os outros logins da conta e os aparelhos de confiança caem. O segredo fica no banco do próprio consultório, cifrado pela chave mestra; os códigos de recuperação, só como hash; cada código abre um login só. Perdeu o celular e os códigos: `uv run python -m app.trocar_senha email --sem-app` (no Fly, por `fly ssh console`), e o próximo login recebe o código por e-mail.
- O **admin embutido** também confirma um código no e-mail antes de abrir a área admin (num aparelho novo). Com a mesma senha de um consultório, o mesmo passo abre os dois.
- `NAVID_SMS=0`: sem SMS (o piloto não precisa da Twilio). O cadastro confirma só o e-mail e os códigos de login vão só por e-mail. Sem SMS, o celular do cadastro não é conferido, então "um mês grátis por celular" não vale: use o código de cadastro.
- No servidor: e-mail por SMTP (`NAVID_SMTP_HOST`, `NAVID_SMTP_PORT`, `NAVID_SMTP_USER`, `NAVID_SMTP_PASS`, `NAVID_SMTP_FROM`) e SMS pela Twilio (`NAVID_TWILIO_SID`, `NAVID_TWILIO_TOKEN`, `NAVID_TWILIO_FROM`). **Sem o e-mail, ninguém conclui o cadastro nem entra de um aparelho novo** (só quem já ligou o aplicativo autenticador): configure antes de publicar, ou use `NAVID_2FA=0` (sem códigos). No seu computador o código aparece no log do servidor; no Fly, nunca (o log guarda por mais tempo e mais gente lê). `NAVID_CODIGOS_NA_TELA=1` mostra os códigos na tela, só para servidor de teste. `NAVID_SMS_POR_HORA` (padrão 300) limita os SMS de todos juntos. Pix do Navid: `NAVID_PIX_CHAVE`, `NAVID_PIX_NOME`, `NAVID_PIX_CIDADE`; suporte: `NAVID_SUPORTE_WHATSAPP`; contato de privacidade (o encarregado, LGPD art. 41) mostrado na Política de Privacidade: `NAVID_CONTATO_EMAIL` (sem ele, a política mostra o WhatsApp de suporte).

## Área admin

- `/admin`: clínicas (só números, nada clínico), contas, acessos, os serviços do servidor (e o que falta para produção: chave mestra, cópia fora do Fly, código de cadastro, senha do admin em segredo), custo da IA por dia, por clínica e por recurso (com a venda de pedidos e a margem), pagamentos e compras de pedidos de IA a confirmar, pedidos de domínio, quem é admin. O admin embutido é `murilo_breve@hotmail.com` (`NAVID_ADMIN_EMAIL`), com a senha guardada só como hash (`NAVID_ADMIN_SENHA_HASH` troca: gere com `uv run python -m app.trocar_senha --hash`; um servidor que já tinha subido com a senha do código passa para a nova no próximo início); troque a senha em Admins, "Trocar minha senha". Psicólogos podem virar admin pela aba Contas.
- **Domínio próprio:** em Configurações, Endereço, o psicólogo vê se o domínio está livre (Registro.br para .com.br e .psc.br, RDAP para .com) e pede para a equipe. Ao concluir, a equipe liga o domínio à clínica no admin e emite o certificado no Fly (`fly certs add consultorio.com.br`, registros A e AAAA no domínio e CNAME no www).

## Google Meet e WhatsApp

- Configurações, Atendimento, **Sala da sessão**: a sala do Navid ou o Google Meet (um link fixo, um link colado em cada sessão, ou um Meet criado para cada sessão pela conta Google do psicólogo). Para criar pelo Google: um cliente OAuth no Google Cloud com a API do Meet, o endereço de retorno `https://<seu domínio>/api/google/retorno`, e `NAVID_GOOGLE_CLIENT_ID` e `NAVID_GOOGLE_CLIENT_SECRET` no servidor. Em modo de teste, o Google aceita até 100 contas cadastradas e pede reconexão a cada 7 dias.
- **Mensagem no WhatsApp:** no paciente (cabeçalho e Cadastro), na Agenda e logo depois de cadastrar, um painel com textos sugeridos (link da sessão, convite para o app, boas-vindas, lembrete) que abre a conversa no WhatsApp do próprio psicólogo, com o texto pronto.
- **Lembretes automáticos no WhatsApp:** pela API oficial da Meta, de um número só do Navid, em nome do consultório. Saem o lembrete 24 horas antes (com os botões Confirmar e Preciso remarcar), o de 1 hora antes (com o link), o aviso de horário marcado ou remarcado e o de pagamento em aberto. Só para quem aceitou: o paciente marca no convite ou liga no próprio acesso, ou o psicólogo registra no Cadastro que ele aceitou pessoalmente; responder SAIR desliga em todos os consultórios. Os textos são modelos aprovados pela Meta e não falam de terapia nem de saúde (aparecem na tela bloqueada): só o primeiro nome, o consultório, o horário e o link. "Confirmar" confirma a sessão na agenda; "Preciso remarcar" e qualquer resposta escrita viram um aviso para o psicólogo (e o paciente recebe, uma vez por dia, a resposta de que o número só envia lembretes e a mensagem foi repassada, com o CVV 188 e o SAMU 192). Um lembrete de sessão desmarcada, que já passou ou de cobrança paga não sai. Cada consultório liga em Configurações, Mensagens; em Automações, cada mensagem mostra se saiu, chegou ou foi lida. Para ligar no servidor: "No ar", "WhatsApp automático".

## App no celular e avisos

- **Instalar, sem loja:** no Android (Chrome), menu de três pontos, "Instalar app" ou "Adicionar à tela inicial". No iPhone (Safari), Compartilhar, "Adicionar à Tela de Início". O ícone abre o Navid em tela cheia, já no acesso de quem entrou, psicólogo ou paciente.
- **Ligar os avisos:** o psicólogo em Configurações, Atendimento, "Avisos neste aparelho"; o paciente no início do acesso, "Receber avisos no celular". Um toque em Ativar, o navegador pede a permissão, e "Enviar um aviso de teste" confere. Vale por aparelho. No iPhone, os avisos só chegam pelo Navid instalado na Tela de Início (iOS 16.4 ou mais novo), e o cartão explica o passo. Bloqueou sem querer: o cartão diz onde liberar.
- **O que avisa:** o paciente recebe o lembrete da sessão (24 horas e 1 hora antes, quando o lembrete está ligado em Automações), tarefa ou questionário novo, documento novo, contrato para aceitar e pagamento em aberto. O psicólogo recebe quando o paciente entra na sala de espera e ele ainda não está lá (na hora), quando alguém pede horário pela página do consultório e quando um paciente informa um pagamento. Os outros saem em até um minuto.
- **Nada clínico na tela do celular:** para o paciente, o título é o nome do consultório e o texto é genérico: "Sua sessão é amanhã às 14:00", "Você tem uma tarefa nova", "Há um pagamento em aberto". Nunca o nome da tarefa, do questionário ou do documento, nem diagnóstico. Para o psicólogo, no máximo o primeiro nome do paciente. Cada aviso vai cifrado só para aquele aparelho (RFC 8291 e 8292): o serviço de avisos do navegador (Google, Mozilla, Apple) carrega bytes que não consegue ler. O app no celular não guarda nada em cache: as telas e os dados vêm sempre do servidor.
- **No servidor:** sem empresa de push no meio e sem dependência nova. Gere as chaves uma vez com `uv run python -m app.push chaves` e ponha nos segredos `NAVID_VAPID_PRIVADA` (a chave privada) e `NAVID_VAPID_CONTATO` (`mailto:` ou `https:`, para o serviço de avisos achar quem opera): `fly secrets set NAVID_VAPID_PRIVADA='...' NAVID_VAPID_CONTATO='mailto:contato@navid.com.br'`. Sem elas, os avisos ficam desligados: a tela do psicólogo diz isso e a do paciente não mostra o cartão. A área admin mostra se está ligado. Trocar a chave desliga os avisos de todos os aparelhos até cada um ativar de novo.
- **Custo:** grátis. Os serviços de avisos dos navegadores não cobram, e o envio sai do próprio servidor.

## Divulgação (Instagram)

No menu, Divulgação:

- Posts: modelos prontos para o feed (1080 x 1350), quadrado e stories (1080 x 1920), em fundo claro, na cor da clínica ou escuro, com a foto, o nome, "Psicóloga" ou "Psicólogo", o CRP e o @ em cada imagem. Há modelos para se apresentar, explicar a terapia online e a primeira sessão, informação geral, agenda aberta, caixinha de perguntas, um por abordagem da clínica e um para cada data de saúde mental. Edite o texto, baixe o PNG (o carrossel baixa todas as imagens na ordem) e copie a legenda, que já vem assinada com o CRP.
- Ao editar, um aviso lê o texto pelas regras de publicidade do CFP (Código de Ética, art. 20; Resoluções 03/2007 e 07/2023): preço ou sessão grátis, promessa de resultado, depoimento ou caso de paciente, comparação com colegas, tom sensacionalista, práticas fora da psicologia, Dr. sem doutorado, referência religiosa e falta do CRP. É uma leitura de palavras, não substitui o julgamento de quem publica.
- Link na bio: a página `/c/nome-do-consultorio` vira a página do Instagram. Quem toca vê a clínica, deixa nome e WhatsApp e, se você ligar "Mostrar os horários livres", escolhe um horário das próximas duas semanas. A pessoa entra na lista de espera com o horário pedido, recebe a mensagem "Recebi o seu contato", aparece um aviso na visão geral, e você confirma com um clique (ela vira paciente com a sessão marcada). Dá para mostrar um botão do WhatsApp e o @ do Instagram, dizer se há horários para novos pacientes, e baixar o QR code da página. O link mostra a foto, o nome e a apresentação na prévia do Instagram e do WhatsApp.
- Calendário: Janeiro Branco, autismo (2/4), Luta Antimanicomial (18/5), Dia da Psicóloga e do Psicólogo (27/8), Setembro Amarelo, Saúde Mental (10/10), Outubro Rosa e Novembro Azul, as próximas primeiro, cada uma com o seu post.
- Nos posts de agenda aberta, "Usar os horários livres da agenda" escreve os dias e horas livres de verdade, já com a antecedência mínima.
- "Mandar para o celular" mostra um QR code: no celular abrem as imagens e a legenda, prontas para salvar ou compartilhar direto no Instagram. O link vale 30 minutos e não pede login.
- O Navid não publica sozinho no Instagram: a API do Instagram exige conta comercial e aprovação da Meta. O caminho é baixar ou mandar para o celular, abrir o Instagram e colar a legenda.

## Meu site e artigos

No menu, **Meu site**: a página da clínica vira um site próprio, com seções, no mesmo endereço (`/c/nome-do-consultorio` ou o domínio próprio). E os artigos, que levam o site ao Google.

- **A base pela IA, em 6 passos, todos opcionais:** sobre você (e o site antigo, que a IA lê), formação (graduação, especializações, pós, outras formações; a instituição se busca pelo nome ou pela sigla nas 2.580 do Censo da Educação Superior do INEP, e uma que não está na lista fica como foi escrita), quem você atende, como e onde (online, presencial ou os dois, endereço com busca por CEP, o que mostrar no site, como chegar, acessibilidade, convênios ou recibo para reembolso, idiomas), o visual (estilo, cores, fonte dos títulos, capa, logo e fotos) e o tom. O Claude Sonnet 5.5 escreve as seções com essas respostas e com o cadastro; o que ficou em branco vira um "Completar" no passo certo, sem avisos de "não informou". "Montar sem IA" usa as mesmas respostas, sem gastar pedido.
- **Fotos:** o gestor de fotos recorta em cada formato (retrato, capa, banner do artigo, espaço, logo), aproxima e afasta (roda do mouse, pinça, botões e teclado), gira e guarda o original para ajustar o recorte depois.
- **Seções:** capa (sempre com o nome, o título e o CRP), sobre mim, como eu trabalho, com o que posso ajudar, como é a primeira conversa, horários livres, quem atende, o espaço, perguntas frequentes, artigos, onde atendo e vamos conversar. Cada uma liga, desliga, muda de lugar e se edita; "Pedir à IA para reescrever" (mais curto, mais acolhedor, mais simples, outra versão ou do seu jeito) tem "Voltar ao texto anterior".
- **Rascunho e prévia:** tudo fica num rascunho que só o psicólogo vê, na prévia do celular e do computador, até "Publicar o site". Depois, as mudanças esperam o "Publicar as mudanças". "Tirar do ar" volta a página ao formato simples, e o rascunho continua lá.
- **Regras do CFP:** o servidor lê o que a IA escreveu, tira as frases com preço, promessa de resultado, depoimento, comparação e as outras regras de publicidade, e avisa o que tirou. No texto escrito pelo psicólogo, só avisa.
- **Artigos:** "Escrever com IA" (o tema, o que o artigo deve dizer, para quem e o tamanho) ou "Escrever do zero". O editor guarda sozinho, tem subtítulo, lista e negrito, e "Revisar com IA" (mais curto, linguagem mais simples, mais exemplos do dia a dia, título mais claro ou do seu jeito) com "Voltar ao texto anterior". A capa é a arte com as cores do site ou um banner (a foto recortada em 1200 x 630). O texto sai em parágrafos, justificado e com hifenização. A IA segue as regras do CFP, não inventa números nem pesquisas e põe o CVV (188) quando o tema pede. As ideias para escrever vêm dos temas do site e das próximas datas de saúde mental.
- **No Google e no WhatsApp:** cada artigo publicado tem o seu endereço (`/c/nome-do-consultorio/artigos/titulo-do-artigo`), o título, o resumo e a capa na prévia do link, os dados que o Google lê (o artigo, o autor e o CRP) e entra no `sitemap.xml`. O site mostra os 3 mais recentes, e todos ficam em `/artigos`.
- **Do artigo ao Instagram:** em Divulgação, "Seus artigos" vira um carrossel (a capa, uma frase e "Leia no site") com a legenda pronta. No Calendário, "Escrever artigo" abre o pedido já com a data.
- Pedidos de IA: veja Pedidos de IA. O custo de cada um aparece na área admin.

## No ar: o piloto em navid.com.br

O caminho mais barato que ainda é seguro para o piloto (até uns 10 psicólogos com 5 pacientes cada), **com tudo hospedado no Brasil**: **uma máquina no Fly em São Paulo** (`gru`), com **um banco SQLite por psicólogo** no disco criptografado, **cópia cifrada toda noite no Amazon S3 de São Paulo**, e-mail dos códigos pelo **Amazon SES de São Paulo**, **login em duas etapas** e o domínio `www.navid.com.br`. Custo de infraestrutura perto de **US$ 7 por mês** (uns R$ 40), quase tudo a máquina.

| Peça | Serviço | Custo por mês |
|---|---|---|
| Servidor (shared-cpu-1x, 512 MB, sempre ligado) | Fly.io, região `gru` | ~US$ 6 (o Fly cobra mais em São Paulo que nos EUA) |
| Disco de 1 GB + cópias diárias por 30 dias | Fly.io | ~US$ 0,15 (cópias até 10 GB grátis) |
| Certificados `navid.com.br` e `www` (HTTPS) | Fly.io | grátis (até 10); o curinga `*.navid.com.br` custa US$ 1 |
| E-mail dos códigos | Amazon SES, São Paulo (`sa-east-1`) | ~US$ 0,10 por 1.000 e-mails: centavos |
| Cópia da noite, cifrada | Amazon S3, São Paulo (`sa-east-1`) | < US$ 0,10 |
| Vídeo em redes fechadas (TURN) | Cloudflare Realtime (só repassa, cifrado de ponta a ponta) | grátis até 1.000 GB |
| Domínio | Registro.br | já pago (R$ 40 por ano) |
| Segundo fator | aplicativo autenticador | grátis (SMS desligado: `NAVID_SMS=0`) |
| IA (site, artigos, rascunho da evolução, importação) | Anthropic, fora do Brasil | por uso, e só se ligar `ANTHROPIC_API_KEY`: até ~R$ 8 por psicólogo no mês com toda a cota grátis |

**O que fica no Brasil e o que não fica.** Bancos, disco, cópias do disco, cópia da noite e e-mail ficam em São Paulo. A IA roda na Anthropic, fora do país (o Claude não roda no Brasil, nem pelo Amazon Bedrock de São Paulo, que só oferece o roteamento global): o texto de cada pedido vai e volta, a API não treina com ele e o guarda por tempo limitado (retenção zero só por acordo com a Anthropic). O `fly.toml` deixa a IA ligada em tudo (`NAVID_DADOS_NO_BRASIL=0`): cite a Anthropic como operadora e a transferência internacional na política de privacidade e no contrato com o psicólogo, e o paciente autoriza a transcrição com IA no app. Com `NAVID_DADOS_NO_BRASIL=1`, nada de paciente sai do país: a IA continua lendo as colunas das planilhas na importação (só títulos, estatísticas e linhas mascaradas, com iniciais e dígitos trocados) e o site, os artigos e a personalização, mas não faz o rascunho da evolução nem lê fotos, PDFs e textos soltos, e a transcrição pelo navegador (o Chrome e o Edge mandam o som ao Google ou à Microsoft) fica desligada. A transcrição continua possível no modo servidor, com o faster-whisper na própria máquina (precisa de 2 GB de memória) ou um servidor Whisper seu no Brasil (`NAVID_TRANSCRICAO_URL`). O TURN da Cloudflare só repassa o vídeo, cifrado de aparelho a aparelho (ele não consegue ver nem guarda nada), pelo ponto da Cloudflare mais perto, que no Brasil fica no Brasil; quem quiser nem isso troca por um coturn numa máquina em São Paulo (`NAVID_TURN_URL`). O Fly e a Amazon são empresas americanas com datacenter em São Paulo; se o requisito for empresa brasileira, a mesma configuração roda numa máquina da Magalu Cloud (veja o fim desta seção).

O que protege os dados dos pacientes: cada consultório é um arquivo separado (um psicólogo nunca alcança o de outro); o disco do Fly é criptografado; transcrições e segredos do autenticador são cifrados com a chave mestra, que fica fora do disco (`NAVID_CHAVE_MESTRA`); senhas com scrypt; código num aparelho novo; limites de tentativas; HTTPS obrigatório com HSTS; cabeçalhos que impedem outro site de abrir o Navid dentro dele e de rodar scripts de fora (CSP); a câmera e o microfone só para o próprio Navid; o vídeo vai criptografado de aparelho para aparelho; cópia cifrada fora do Fly.

### 1. A máquina em São Paulo

O app `navid-olattw` nasceu em Amsterdã (`ams`). Os dados de saúde ficam melhor no Brasil, e a sessão de vídeo e as telas ficam mais rápidas. Antes de entrar dado de verdade:

```bash
fly machine list                                   # o id da máquina atual (ams)
fly volumes list                                   # o id do volume "dados" atual
fly volumes snapshots create <id-do-volume>        # uma cópia do disco agora
fly machine clone <id-da-maquina> --region gru --from-snapshot last   # a mesma máquina em São Paulo, com os dados
fly machine destroy <id-da-maquina-antiga> --force # depois de conferir que a nova abre
fly volumes destroy <id-do-volume-antigo>
```

Se o que está lá é só teste, é mais simples começar do zero: `fly volumes create dados --region gru --size 1`, `fly deploy` e destruir a máquina e o volume de `ams`. O `fly.toml` já pede `gru`, 512 MB, 30 dias de cópias do disco e 30 segundos para desligar com calma.

### 2. O domínio (Registro.br)

```bash
fly ips list                     # precisa de um IPv4 compartilhado e de um IPv6
fly ips allocate-v4 --shared     # se faltar o IPv4 (grátis)
fly ips allocate-v6              # se faltar o IPv6 (grátis)
fly certs add navid.com.br
fly certs add www.navid.com.br
```

No Registro.br, em "Editar zona" (modo avançado):

| Nome | Tipo | Valor |
|---|---|---|
| `navid.com.br` | A | o IPv4 do `fly ips list` |
| `navid.com.br` | AAAA | o IPv6 do `fly ips list` |
| `www` | CNAME | `navid-olattw.fly.dev` |

Espere `fly certs check www.navid.com.br` dizer que o certificado saiu. Daí descomente `NAVID_HOST_PRINCIPAL = 'www.navid.com.br'` no `fly.toml` e publique: `navid.com.br` e o endereço `.fly.dev` passam a levar para o `www` (antes disso, ligar essa variável deixaria o Navid fora do ar). Um subdomínio para cada consultório (`helena.navid.com.br`) é opcional: `fly certs add "*.navid.com.br"` (US$ 1 por mês), o CNAME `_acme-challenge` que o Fly mostrar, um registro `*` CNAME `navid-olattw.fly.dev` e `NAVID_DOMINIO = 'navid.com.br'`. Se o Registro.br não aceitar o `*`, passe o DNS para a Cloudflare (grátis, com a nuvem cinza: sem proxy).

### 3. E-mail, chaves e segredos

Uma conta na AWS serve para as duas coisas, sempre na região **South America (São Paulo), `sa-east-1`**:

- E-mail (SES): verifique o domínio `navid.com.br` (o SES mostra 3 registros CNAME de DKIM para pôr no Registro.br), crie um TXT de SPF `v=spf1 include:amazonses.com ~all` e um DMARC `_dmarc` TXT `v=DMARC1; p=none; rua=mailto:seu@email`. Peça a saída do sandbox (acesso de produção; sai em até um dia) e crie as credenciais SMTP. Sem os registros, os códigos caem no lixo eletrônico.
- Cópia da noite (S3): um bucket privado `navid-copias` em `sa-east-1` com criptografia ligada, e um usuário IAM que só pode `s3:PutObject` nele. Regra de ciclo de vida: apagar `diario/` depois de 35 dias e `mensal/` depois de 6 anos.

TURN: na Cloudflare, Realtime, TURN Server, crie uma chave (o id e o token).

Chave mestra: gere uma e **guarde num gerenciador de senhas antes de mandar** (sem ela, as transcrições e as cópias não abrem):

```bash
python3 -c "import secrets, base64; print(base64.urlsafe_b64encode(secrets.token_bytes(32)).decode())"
```

Se o servidor já fez transcrições, use a chave que está lá (`fly ssh console -C "cat /data/chave-mestra.key"`) em vez de gerar outra. A senha do admin: `uv run python -m app.trocar_senha --hash`.

```bash
fly secrets set \
  NAVID_CHAVE_MESTRA='...' \
  NAVID_CODIGO_CADASTRO='uma-palavra-para-os-10-psicologos' \
  NAVID_ADMIN_SENHA_HASH='scrypt$...' \
  NAVID_SMTP_HOST=email-smtp.sa-east-1.amazonaws.com NAVID_SMTP_PORT=587 NAVID_SMTP_USER='...' NAVID_SMTP_PASS='...' \
  NAVID_SMTP_FROM='Navid <nao-responda@navid.com.br>' \
  NAVID_BACKUP_URL='https://navid-copias.s3.sa-east-1.amazonaws.com' NAVID_BACKUP_CHAVE_ID='...' NAVID_BACKUP_SEGREDO='...' \
  NAVID_TURN_CLOUDFLARE_ID='...' NAVID_TURN_CLOUDFLARE_TOKEN='...'
```

Opcionais: `ANTHROPIC_API_KEY` (IA), `NAVID_PIX_CHAVE`, `NAVID_PIX_NOME`, `NAVID_PIX_CIDADE` (cobrar o plano), `NAVID_SUPORTE_WHATSAPP`, `NAVID_VAPID_PRIVADA` e `NAVID_VAPID_CONTATO` (avisos no celular, veja "App no celular e avisos"). **Configure o e-mail antes de publicar esta versão**: com `NAVID_2FA=1`, sem e-mail ninguém entra de um aparelho novo (quem já está logado continua). Na área admin, "Serviços do servidor" mostra o que ainda falta; a cada início o log também avisa (`fly logs`).

### 4. Publicar e vigiar

- Publicação sozinha a cada push na `main`: no GitHub, Settings, Secrets, Actions, `FLY_API_TOKEN` com `fly tokens create deploy -x 999999h`. Os testes rodam antes; se um falhar, nada é publicado.
- Monitor grátis (UptimeRobot ou Better Stack) em `https://www.navid.com.br/api/health`, de 5 em 5 minutos, com aviso por e-mail.
- Teste a volta da cópia uma vez: baixe um arquivo do bucket e rode `NAVID_BACKUP_CIFRA=... uv run python -m app.backup abrir copia.navid pasta` (ou `NAVID_CHAVE_MESTRA=...`, se não usou uma cifra própria). `uv run python -m app.backup agora` manda uma cópia na hora.

### WhatsApp automático (opcional)

Os lembretes saem pela WhatsApp Cloud API, da própria Meta, de um número só do Navid. Custo: **R$ 0,035 por mensagem** (modelo de utilidade, cobrado em reais); as respostas na janela de 24 horas depois que o paciente escreve são grátis. No piloto (10 psicólogos, 5 pacientes, 2 lembretes por sessão e um aviso de pagamento) dá uns R$ 16 por mês. As mensagens ficam guardadas no Brasil (armazenamento local da Cloud API, pedido ao registrar o número); a Meta ainda as processa fora por até 60 minutos para entregar.

1. No Meta Business (business.facebook.com), com o CNPJ do Navid: verificar a empresa (de 7 a 10 dias), criar a conta do WhatsApp Business, pôr um número que não esteja no aplicativo do WhatsApp, com o nome "Navid", e um cartão para o faturamento em reais.
2. Em developers.facebook.com, um app do tipo Empresa com o produto WhatsApp. Um usuário do sistema com token permanente e as permissões `whatsapp_business_messaging` e `whatsapp_business_management`. Anote o id do número, o id da conta do WhatsApp Business e a chave secreta do app (Configurações, Básico).
3. Os segredos, com uma palavra qualquer para a verificação do webhook:

```bash
fly secrets set NAVID_WHATSAPP_TOKEN='...' NAVID_WHATSAPP_NUMERO_ID='...' NAVID_WHATSAPP_WABA_ID='...' \
  NAVID_WHATSAPP_SEGREDO='a chave secreta do app' NAVID_WHATSAPP_VERIFICACAO='uma-palavra'
```

4. Registrar o número com as mensagens guardadas no Brasil e criar os 5 modelos (a Meta aprova em minutos ou em até 24 horas):

```bash
fly ssh console -C "/app/.venv/bin/python -m app.whatsapp registrar 123456"   # 123456: o PIN de 6 dígitos que você escolher para o número
fly ssh console -C "/app/.venv/bin/python -m app.whatsapp modelos"
```

5. No app da Meta, WhatsApp, Configuração: webhook `https://www.navid.com.br/api/whatsapp/webhook`, o token de verificação igual a `NAVID_WHATSAPP_VERIFICACAO`, e assinar o campo `messages`. Cada chamada vem assinada com a chave secreta do app; sem a assinatura certa, o Navid recusa.

Na área admin, "Serviços do servidor" mostra se falta alguma peça. Cada psicólogo liga em Configurações, Mensagens. No começo a Meta deixa mandar para 250 pessoas diferentes por dia, bem acima do piloto. Se a Meta reclassificar um modelo como marketing, ele passa a custar R$ 0,32: por isso os textos são só o lembrete, sem oferta nem saudação longa.

### 5. Antes do primeiro paciente

- Cada psicólogo cria o consultório com o código de cadastro e liga o aplicativo autenticador em Configurações, Segurança.
- LGPD e CFP (não é parecer jurídico): termos de uso e política de privacidade no site; um contrato com cada psicólogo dizendo que ele é o controlador dos dados dos pacientes e o Navid, o operador; quem responde pelos dados (encarregado) e um plano para incidente (avisar a ANPD e os titulares); o psicólogo cadastrado no e-Psi para atender online; o prontuário guardado por pelo menos 5 anos.
- Para crescer: com uns 100 consultórios a mesma máquina ainda dá conta (SQLite por arquivo, uma escrita de cada vez por consultório); passe para 1 GB de memória e um disco maior antes de pensar em outra arquitetura.

### Se precisar ser empresa brasileira

O Navid é um contêiner com um disco: roda igual numa máquina virtual da Magalu Cloud (ou outra nuvem brasileira) com Docker, o mesmo `Dockerfile`, o disco em `/data` e um Caddy na frente para o HTTPS automático. O que o Fly faz sozinho passa a ser seu: atualizar o sistema, firewall só com 80 e 443, cópia do disco e reiniciar se cair. A Magalu cobra em reais (confira o preço de uma máquina de 1 GB no painel dela); o trabalho de manter é o que mais pesa. Para o piloto, o Fly em São Paulo é o que menos dá trabalho pelo preço.

## Na internet de graça (Cloudflare)

Dois cliques em `rodar-na-internet.bat`. Ele instala o `cloudflared` (o programa gratuito do túnel do Cloudflare) se faltar, monta as telas, liga o Navid no seu PC e abre um túnel: o Cloudflare dá um endereço `https://….trycloudflare.com` que qualquer pessoa abre, com câmera e microfone funcionando. O endereço aparece na janela, já vai copiado e o navegador abre nele.

- Não precisa de conta no Cloudflare nem de cartão. O Navid continua rodando no seu PC: ele precisa ficar ligado, com a janela aberta. Fechar a janela desliga o servidor e o túnel juntos.
- Com o endereço aberto na internet, só cria clínica quem souber o **código de cadastro**. Ele é gerado na primeira vez, aparece na janela e fica em `dados/codigo-cadastro.txt`. Os pacientes não precisam dele: entram pelo link de convite.
- O endereço muda cada vez que você abre o arquivo. Abra o Navid pelo endereço novo e gere os convites a partir dele (as contas já criadas continuam valendo).
- Para um endereço fixo (por exemplo `app.seudominio.com.br`), o túnel continua grátis, mas precisa de uma conta gratuita no Cloudflare e de um domínio seu apontado para ele.
- O Navid não roda dentro do Cloudflare (Workers ou Pages): o servidor em Python, os arquivos SQLite e as automações de cada minuto precisariam ser reescritos para isso.

## Arquivos para dois cliques (Windows)

| Arquivo | Para que serve | Quem usa |
|---|---|---|
| `rodar-local.bat` | Roda o Navid no seu computador, em http://localhost:8000 | qualquer um, para testar antes de publicar |
| `rodar-na-internet.bat` | Roda o Navid no seu PC e abre um endereço `https` público e gratuito pelo Cloudflare, para pacientes e outros psicólogos | quem quer testar com pessoas de fora sem pagar hospedagem |
| `baixar-e-rodar.bat` | Funciona sozinho em qualquer PC: instala Git, uv e Node.js se faltarem, baixa a `main` do GitHub para `%USERPROFILE%\Navid` (ou traz a versão mais nova) e roda o `rodar-local.bat`. Os `dados` ficam entre as atualizações; mudanças à mão no código dessa pasta são descartadas | quem quer usar a versão mais nova sem mexer no código (precisa de acesso ao repositório no GitHub) |
| `configurar-fly.bat` | Primeira vez no Fly: instala o `fly`, entra na conta, cria o app e o disco em São Paulo e publica | só quem cria o app, uma vez |
| `publicar.bat` | Traz as mudanças do GitHub, roda os testes e publica no Fly. Se um teste falhar, não publica nada. Só publica a partir da `main` | os dois, toda vez que mudar algo |
| `publicar-teste-medicina.bat` | Na branch `navid-medicina-do-trabalho`: cria (na primeira vez) e publica o servidor de teste da Medicina do Trabalho, um app separado no Fly, com a clínica de exemplo. Veja o [MEDICINA-DO-TRABALHO.md](MEDICINA-DO-TRABALHO.md) | quem testa a medicina do trabalho |
| `Navid-medicina-fly.bat` | Funciona sozinho em qualquer PC: baixa a branch `navid-medicina-do-trabalho` para `%USERPROFILE%\Navid-medicina` (ou traz a versão mais nova) e roda de lá o `publicar-teste-medicina.bat`. A pasta do Navid de sempre continua na `main` | quem testa a medicina do trabalho no Fly sem trocar de branch |
| `ver-logs.bat` | Mostra o que está acontecendo no servidor do Fly | quando algo der errado |

No Mac ou Linux: `./rodar-local.sh`, `./publicar.sh` e `./publicar-teste-medicina.sh`.

**O amigo publicando no mesmo app:** quem criou o app roda `fly tokens create deploy -x 999999h` e manda a chave para o amigo por um canal privado. O amigo salva a chave num arquivo `.fly-token` na pasta do Navid. O `publicar.bat` usa esse arquivo, sem precisar de login no Fly. A chave só publica este app, e o `.gitignore` impede que ela vá para o GitHub. O `fly.toml` com o nome do app precisa estar igual nos dois computadores (vai junto pelo GitHub).

Uma máquina só (o banco é um arquivo no disco `dados`, criptografado pelo Fly), sempre ligada para os lembretes rodarem, no horário de Brasília. O Fly tira uma cópia do disco por dia e guarda 30 dias (`snapshot_retention` no `fly.toml`); a cópia de longo prazo, cifrada e fora do Fly, é a do bucket (veja "No ar").

## O que tem

| Tela | O que faz |
|---|---|
| Visão geral | A próxima sessão, sessões do dia, recebido no mês, a receber, pacientes ativos; os avisos (escala que subiu, item 9 do PHQ-9, quem sumiu, fora da trajetória); as pendências do dia em checklist; a agenda e o registro do dia |
| Agenda | Semana com sessões, eventos pessoais, bloqueios e a faixa do dia com contas e impostos; marcar com horários sugeridos (uma vez ou recorrente, avisando as datas que pulam), remarcar e avisar, desmarcar com a regra de antecedência, registrar falta; pedidos do site em tempo real; sugestões para encaixar e reorganizar |
| Sala | Começar a sessão e a chamada de vídeo com o paciente, cronômetro com aviso aos 40 minutos, check-in do paciente, anotações que se guardam sozinhas e viram evolução ao encerrar, plano de crise, a nota da última sessão, as perguntas do dia |
| Pacientes | Busca, questionário com a curva, próxima sessão, atraso, tarefas pendentes, fora da trajetória; prontuário com modelos de texto e transcrição; Medidas (perguntas do dia, questionários com a resposta de cada item); **Tarefas e questionários** (enviar tarefa com prazo, enviar e criar questionário, marcar como feita, lembrar, cancelar); plano de segurança; documentos; cobranças, pacote e relatório para reembolso; cadastro com CPF, responsável e convênio, anamnese, contrato e alta com carta; lista de espera com o horário pedido |
| Financeiro | Visão geral por dia, semana ou mês, fluxo de caixa, cobrança e convênios, custos e tributos (Carnê-Leão, Receita Saúde, simulador, calendário, contador) |
| Meu site | O site da clínica montado pela IA a partir de 6 passos opcionais, o visual e as fotos com recorte, as seções com prévia no celular e no computador, publicar e tirar do ar; os artigos com arte ou banner, revisão pela IA e a página de cada um no Google |
| Importar dados | Planilhas, exportações, páginas, fotos, contatos e calendários de outro sistema, mapeados com ou sem IA, conferidos antes de entrar e com desfazer |
| Automações | Lembrete 24 h e 1 h antes, aviso de piora, questionário a cada 4 semanas, cobrança de atraso, recibo, lista de espera, follow-up; as mensagens enviadas e o registro de tudo |
| Ver como paciente | O acesso do paciente: próxima sessão, a página da sessão, confirmar, remarcar ou desmarcar, check-in, humor e perguntas do dia, anamnese, CPF e contrato (de novo quando ele muda), tarefas, PHQ-9 e GAD-7, plano de segurança, documentos, carta de alta, Pix com QR code e copia e cola |

## O que ainda não é real

Rodando no seu computador, nada sai dele:

- As mensagens de WhatsApp e e-mail ficam em Automações, Mensagens enviadas, com o texto exato. Com a API oficial do WhatsApp configurada no servidor ("No ar", "WhatsApp automático"), os lembretes, os avisos de horário e as cobranças saem sozinhos para quem aceitou; as outras mensagens continuam prontas para o psicólogo mandar do próprio WhatsApp.
- A chamada de vídeo funciona direto entre os navegadores (veja Vídeo). Para pacientes em redes muito fechadas, configure o TURN da Cloudflare (grátis até 1.000 GB por mês).
- O recibo do Receita Saúde é emitido pelo psicólogo no aplicativo da Receita ou no Carnê-Leão Web: não existe API para emitir por fora. O Navid prepara os dados e o arquivo do mês para importar no Carnê-Leão Web, e lembra.
- O Pix copia e cola e o QR code são válidos para a chave cadastrada, e o pagamento é marcado à mão ("Recebi" ou "Já paguei"). Com a conta Asaas do psicólogo conectada (Configurações, Pagamentos), cada cobrança ganha o seu próprio Pix e a baixa é sozinha; a cobrança automática de 3 dias e o "Cobrar tudo" ainda levam a chave fixa.
- O login é com e-mail e senha (guardada com scrypt, sessão em cookie protegido); o psicólogo e o admin confirmam um código (do aplicativo autenticador ou do e-mail) num aparelho novo. Os pacientes ainda entram só com a senha. O prontuário fica no banco do consultório, no disco criptografado do Fly, mas não cifrado campo a campo como as transcrições. Os documentos da LGPD (termos, política de privacidade, contrato de operador com cada psicólogo) não são gerados pelo Navid: veja "No ar".
- A cobrança do Plano Básico é confirmada à mão pela equipe (Pix e "Já paguei"); a cobrança automática precisa de um intermediário (Asaas, Mercado Pago).
- A NFS-e sai pela Focus NFe só com `NAVID_FOCUS_TOKEN` no servidor (veja Nota fiscal); a de sessão paga por convênio ainda é pelo Emissor Nacional. O XML do padrão TISS de cada convênio ainda não é gerado: o Navid prepara os dados e a planilha do lote. "Cartão" e "link de pagamento" entram só como a forma registrada do recebimento.
- A compra de pedidos de IA, como o plano, é confirmada à mão pela equipe.

## Onde ficam os dados

Tudo na pasta `dados` (SQLite): `navid.db` com o índice das contas e um arquivo por clínica em `dados/consultorios`. As transcrições e o segredo do aplicativo autenticador ficam cifrados dentro do arquivo da clínica, e a chave mestra que os abre fica em `dados/chave-mestra.key` (ou em `NAVID_CHAVE_MESTRA`, como deve ser no servidor). Para uma cópia de segurança no seu computador, copie a pasta com o Navid fechado; no servidor, a cópia da noite vai cifrada para um bucket (`app/backup.py`, veja "No ar"). O CFP pede que o prontuário seja guardado por pelo menos 5 anos.

## Desenvolvimento

```bash
uv sync && uv run uvicorn app.main:app --reload       # servidor em :8000
npm --prefix web install && npm --prefix web run dev  # telas em :5173, com a API do :8000
uv run pytest -q                                      # regras da clínica, de ponta a ponta, numa clínica inventada (tests/exemplo.py)
DIVA_NOW=2026-10-05T13:20 uv run uvicorn app.main:app # relógio fixo, para demonstrar sempre o mesmo dia
```

FastAPI e SQLite no servidor (`app/`), React com Vite e TypeScript nas telas (`web/`), as fontes do Veraxo (Newsreader e IBM Plex) em `web/src/fonts` (o Vite põe o hash no nome e elas ficam em cache por um ano).
