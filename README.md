# Navid

Consultório online para psicólogos: agenda, sala de vídeo, prontuário, o que acontece antes, durante e depois de cada sessão, tarefas e questionários para o paciente, lembretes, follow-up, cobrança por Pix e os dados do recibo do Receita Saúde. As telas seguem o layout do Veraxo (menu escuro, "Ver como", barra de cima, números do dia em faixa, cartões), com os azuis do Navid (Noite azul).

## Rodar no seu computador

Precisa do `uv` e do Node.js, os mesmos do Veraxo.

- Windows: dois cliques em `rodar-local.bat`.
- Mac ou Linux: `./rodar-local.sh` no terminal.
- A versão nova (branch `ai-branch`) em qualquer PC com Windows: copie só o `baixar-e-rodar-nova-versao.bat` e dê dois cliques. Ele instala o que falta, baixa a versão para `Navid-ai` (separada da instalação de sempre, com dados próprios), pede uma vez a chave da Anthropic e o ID do workspace e abre http://localhost:8000.
- Configurações deste computador (chave da IA, e-mail, SMS, Pix...) em `dados/config-local.txt`, uma por linha: `NOME=valor`. No computador, os códigos do cadastro e do entrar aparecem na própria tela.

O script instala o que falta, monta as telas e abre http://localhost:8000.

Para testar tudo no seu computador:

1. Em http://localhost:8000, "Ver como fica o seu": o nome, as cores, o ícone ou logo do consultório e a sua foto. Depois, "Criar meu consultório com esta cara" (nome, e-mail, senha e abordagens). O consultório começa vazio, já com o que você montou na prévia.
2. Para trocar depois: Configurações, aba Aparência. "Ícone do consultório" (logo inteiro, com o fundo transparente do PNG, ou foto recortada em círculo) e "Sua foto", que aparece ao lado do seu nome no convite, nas boas-vindas e na página do consultório. Salve.
3. Pacientes, "Novo paciente". Abra o paciente, "Convidar para o consultório" e "Gerar link de convite".
4. Abra o link numa janela anônima ou em outro navegador (o login do psicólogo e o do paciente não cabem no mesmo navegador) e crie a conta do paciente.

Para apagar os pacientes e começar de novo: Configurações, aba Dados, "Apagar todos os pacientes". O seu nome, CRP, foto, cores e mensagens ficam. Um consultório criado por uma versão antiga com pacientes de exemplo fica vazio sozinho na próxima vez que o Navid abre.

## Gestão

No menu, **Gestão**: o consultório como negócio, com os números do próprio consultório.

- **Este mês:** recebido, previsão até o fim do mês e a meta de receita; as sessões da semana contra o limite que você definir (padrão 25), com aviso quando passa; quanto sobrou depois dos custos e quantas sessões pagam os custos do mês; o valor em atraso.
- **Período (3, 6 ou 12 meses):** recebido e previsto, custos, quanto sobrou, valor médio e custo por sessão, sessões realizadas, taxa de faltas, quanto da agenda foi ocupada e pacientes ativos, novos e altas.
- **Gráficos:** recebido e custos por mês, para onde vai o dinheiro (custos por categoria), sessões e faltas por mês (com os números também em tabela) e o mapa de dias e horários em que você atende.
- **Pacientes para olhar:** quem está ativo sem sessão há 30 dias e nada marcado, e quem faltou duas vezes ou mais.

## Custos

Em **Financeiro, aba Custos**, qualquer gasto do consultório, em 45 categorias: espaço (aluguel, sala por hora, condomínio, IPTU, luz, água, internet, limpeza...), profissão (anuidade do CRP, supervisão, terapia pessoal, cursos, testes, material lúdico, seguro), tecnologia, pessoas (secretária, encargos, contador), impostos e taxas (carnê-leão, INSS, ISS, Simples, maquininha e Pix, banco, alvará), divulgação, deslocamento e outros.

- **Como se repete:** todo mês, uma vez por ano, em parcelas (o notebook em 10x), só uma vez, por sessão atendida (a sala alugada por hora) ou uma porcentagem do que você recebe (a maquininha, o Simples).
- O que se repete vira uma conta por mês sozinho. Cada conta pode ter o valor do mês ajustado (a conta de luz), ser marcada como paga ou tirada daquele mês. Mudar um custo vale deste mês em diante e não mexe nas contas já pagas.
- Ao cadastrar um custo que começou antes, as contas que já venceram entram como pagas.
- Para parar, "outubro foi o último mês"; para algo cadastrado errado, "apagar de vez".
- **Dedutível no livro-caixa:** cada categoria já vem com a sugestão comum para quem declara como pessoa física (carnê-leão). É só um ponto de partida: confirme com o seu contador.
- Os custos não são apagados por "Apagar todos os pacientes".

## Transcrição das sessões

Desligada até o psicólogo ligar. Em **Configurações, aba Transcrição**, ele lê e aceita o termo (o aceite fica registrado com data e versão), escolhe por quanto tempo guardar (30 dias a 5 anos, ou até apagar) e como transcrever. Cada paciente também precisa autorizar: pelo app (um cartão no início, com o que vai acontecer) ou por termo assinado em papel, que o psicólogo registra no prontuário. O paciente retira a autorização quando quiser, e o psicólogo recebe um aviso.

- **Na sessão:** o botão "Transcrever esta sessão" aparece na sala só quando os dois aceitaram. A tela do paciente mostra "Esta sessão está sendo transcrita" o tempo todo, com um botão para parar. Encerrar a sessão encerra a transcrição.
- **Como vira texto:**
  - *No navegador* (padrão, sem instalar nada): o Chrome ou o Edge transcrevem o que o microfone do psicólogo ouve. O som vai ao serviço de voz do Google ou da Microsoft. Serve melhor para sessão presencial.
  - *No servidor*: a sala grava trechos de 15 segundos da fala do psicólogo e da do paciente, separados, e o servidor transcreve cada um dizendo quem falou. Com `pip install faster-whisper` (ou `uv add faster-whisper`) roda no próprio computador e o som não sai dele (`NAVID_WHISPER_MODELO`, padrão `small`). Ou um serviço compatível com o Whisper: `NAVID_TRANSCRICAO_URL` (padrão o da OpenAI), `NAVID_TRANSCRICAO_CHAVE` e `NAVID_TRANSCRICAO_MODELO` (padrão `whisper-1`; serve Groq ou um servidor whisper seu).
- **Como fica guardado:** nunca o áudio. O som de cada trecho só existe enquanto vira texto. O texto é cifrado com AES-256-GCM antes de entrar no banco, com uma chave própria de cada consultório. Essa chave fica no banco, cifrada por uma chave mestra que fica fora dele: `NAVID_CHAVE_MESTRA` (32 bytes em base64) ou o arquivo `dados/chave-mestra.key`, criado na primeira transcrição. Sem a chave mestra, uma cópia do banco não abre nenhuma transcrição. **Guarde a chave mestra separada das cópias do banco e não a perca:** sem ela, as transcrições não abrem mais. No Fly, use `fly secrets set NAVID_CHAVE_MESTRA=...`.
- **Pelo Google Meet:** a chamada acontece na aba do Meet, então a sala do Navid ouve essa aba. Ao clicar em "Transcrever pelo Meet", o navegador pede uma aba: o psicólogo escolhe a do Meet e deixa marcado "Compartilhar o áudio da guia". O som da aba é a voz do paciente (o Meet não devolve a própria voz) e o microfone é a do psicólogo, então o "quem falou" sai certo. Usa sempre o modo servidor, mesmo que o padrão seja o navegador, e só funciona no Chrome ou no Edge, no computador. Com fone de ouvido fica melhor: sem ele, o microfone também ouve o paciente. Como o paciente não vê a tela do Navid dentro do Meet, a sala tem um botão para copiar o aviso e colar no chat da chamada, e a página da sessão do paciente no Navid mostra o aviso com o botão Parar. Se o compartilhamento parar (o botão "Parar de compartilhar" do navegador), a sala avisa e oferece compartilhar de novo.
- **Termo novo:** o termo de 18/10/2026 fala do Meet e da IA. O psicólogo aceita de novo em Configurações. A autorização antiga do paciente continua valendo para a Sala do Navid e o presencial; para o Meet e para a IA, o paciente renova no app (o pedido aparece lá) ou o psicólogo registra o termo novo assinado no prontuário.
- **Rascunho da evolução com IA:** ligado em Configurações, Transcrição. Na sala ("Rascunhar a evolução com IA") ou no prontuário, a IA (Claude, da Anthropic) lê a transcrição, as anotações da sessão e os tópicos da abordagem e devolve a evolução sugerida nesses tópicos, os temas, o que retomar, os combinados e as falas que pedem atenção (risco dito com clareza, sem avaliar). O psicólogo junta às anotações ou substitui, revisa e encerra. Vão só o texto e as anotações: nunca o nome ou o cadastro do paciente. O rascunho fica cifrado junto da transcrição e some com ela. O modelo é o Claude Haiku 5.5 com esforço alto (`NAVID_IA_MODELO_SESSAO`, padrão `claude-haiku-5-5`): uns décimos de centavo de dólar por sessão. Se ele recusar o pedido (o filtro de segurança dele pode barrar sessões que falam de suicídio, violência ou abuso, e ele não tem retomada automática), o mesmo pedido vai na hora para o Claude Sonnet 5.5 (`NAVID_IA_MODELO_SESSAO_RECUSA`). `NAVID_IA_SESSOES_MES` é o limite por consultório no mês (padrão 100). O custo de cada rascunho, e de cada recusa, aparece na área admin.
- **Comparar modelos:** `comparar-rascunhos-ia.bat` (ou `uv run python ferramentas/comparar_rascunhos.py`) manda oito sessões inventadas (`ferramentas/sessoes_ficticias.json`, com e sem falas de risco, uma só com um lado da conversa, uma com nome de terceiro) para o Haiku, o Sonnet e o Opus, confere sozinho se seguiram os tópicos, se pegaram as falas de risco, se deixaram o nome de fora e se avisaram do lado faltando, e abre um relatório lado a lado com o custo de cada um. Mostra a estimativa e pergunta antes de gastar. O Claude não recebe áudio: a voz vira texto antes, pelo Whisper.
- **Ler e apagar:** no prontuário do paciente, em Transcrições, só o psicólogo lê, com busca e botão de copiar (para levar à evolução só o necessário). Cada leitura entra na atividade. A transcrição se apaga sozinha no prazo, ou na hora pelo botão Apagar. "Apagar todos os pacientes" também apaga as transcrições.
- A transcrição apoia o registro, mas não substitui a evolução no prontuário. Dados de saúde são dado sensível na LGPD (art. 11), e o sigilo segue o Código de Ética (art. 9º).

## Personalização

- **Aparência:** nome do consultório, ícone ou logo, a sua foto, as cores, a apresentação e a mensagem de boas-vindas.
- **Layout:** letra dos títulos (editorial, moderna, clássica ou a do aparelho), cantos (suaves, retos ou redondos), espaçamento (confortável ou compacto), menu (escuro na sua cor ou claro), página do consultório (com capa ou simples) e o tema que o paciente vê (do aparelho, sempre claro ou sempre escuro). Muda na hora, para você ver, e vale para o painel, o celular do paciente, o convite e a página.
- **Endereço:** o nome do link do consultório (`/c/gustavodaniel`), de 3 a 40 letras minúsculas, números e hífen. Ao trocar, o endereço antigo continua funcionando e leva ao novo, e ninguém mais pode pegá-lo. Alguns nomes são reservados (`www`, `app`, `api`, `admin`...).
- **Subdomínio:** com `NAVID_DOMINIO=navid.com.br` (e o DNS `*.navid.com.br` apontando para o Navid), cada consultório abre em `gustavodaniel.navid.com.br`, e os links de convite e da bio saem nesse endereço. No seu computador, `gustavodaniel.localhost:8000` já funciona sem configurar nada.

## Abordagens

Na criação do consultório o psicólogo escolhe uma ou mais abordagens: TCC, Psicanálise, Humanista, Sistêmica, Gestalt, ACT e DBT, Junguiana, Análise do Comportamento. A primeira é a principal, que os pacientes novos recebem. Cada paciente fica numa delas (Cadastro do paciente), e a dele decide:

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
| Depois | Duas perguntas: se se sentiu ouvido e se trabalharam no que importa | Uma nota até 6 vira aviso na visão geral |
| Entre as sessões | Até três perguntas do dia escritas pelos dois; plano de segurança com botões para ligar (188, 192, as pessoas da lista); documentos; remarcar sozinho nos horários livres, dentro da regra de antecedência | Aba Medidas com as curvas, o aviso de "fora da trajetória" (6 semanas ou mais, começo em 10 ou mais e queda menor que 20% no questionário) e os retornos de cada sessão |
| No fim | Carta de alta no acesso | Alta com carta, sessões futuras desmarcadas e uma mensagem três meses depois |

Na visão geral, "Para fechar o dia" junta o que ficou: evoluções sem registro na última semana, recibos do Receita Saúde por emitir, pessoas da página esperando resposta e registros novos.

Documentos (aba Documentos do paciente): declaração de acompanhamento no texto que a Resolução CFP 06/2019 permite (sem sintomas, diagnóstico ou CID), comprovante de pagamento do mês e carta. Saem no papel timbrado do consultório, com data, assinatura e CRP; o paciente abre no celular e salva em PDF.

Receita Saúde (Financeiro, aba Receita Saúde): desde janeiro de 2025 o recibo de quem atende como pessoa física sai pelo Receita Saúde, no aplicativo Receita Federal ou no Carnê-Leão Web. Não há como emitir por fora, então o Navid lista os pagamentos do mês com quem pagou, CPF, valor e data prontos para copiar, marca o que foi emitido e avisa no começo do mês o que faltou.

## Vídeo

A chamada é WebRTC: o servidor só apresenta os dois navegadores (por um WebSocket em `/api/sala/<sessão>/ws`) e o vídeo vai criptografado de um aparelho para o outro, sem passar pelo servidor. Um paciente só entra na sala da própria sessão, no dia dela.

- A câmera só funciona em `https` (ou em `localhost`). No Fly e no túnel do Cloudflare isso já vem pronto.
- Em redes muito fechadas (algumas empresas, alguns planos de celular) os dois aparelhos não se encontram direto e é preciso um servidor TURN para repassar o vídeo. Configure `NAVID_TURN_URL` (por exemplo `turn:turn.seudominio.com:3478`) e, de preferência, `NAVID_TURN_SECRET`, o mesmo `static-auth-secret` do coturn: cada pessoa recebe uma senha que vale 6 horas. Sem o segredo, `NAVID_TURN_USER` e `NAVID_TURN_PASS` dão uma senha fixa.
- `NAVID_STUN` troca os servidores STUN (o padrão usa os do Google e da Cloudflare).

## Vários consultórios, cada um com a sua cara

- A primeira página (`/`) apresenta o Navid. Dali o psicólogo cria o consultório dele em `/criar` (nome, nome do consultório, CRP, e-mail, senha e abordagens) e qualquer pessoa entra em `/entrar` só com e-mail e senha: o e-mail diz de qual consultório ela é.
- Cada consultório é um arquivo separado em `dados/consultorios/` (no Fly, `/data/consultorios/`). Um psicólogo nunca alcança os pacientes de outro, e o índice `dados/navid.db` guarda só quem é de qual consultório.
- Configurações, aba Aparência: nome do consultório, foto ou logo, as duas cores (destaque e menu), a apresentação e a mensagem de boas-vindas. O app inteiro, o convite e o celular do paciente mudam para essas cores. O Navid aparece só numa linha pequena no rodapé.
- Configurações, aba Mensagens: o texto de cada mensagem que sai no WhatsApp ou e-mail (convite, boas-vindas, sessão marcada, lembretes de 24 h e 1 h, tarefa, cobrança, follow-up), com as palavras entre chaves trocadas para cada paciente e a prévia ao lado.
- Cada consultório tem uma página própria, `/c/nome-do-consultorio`, para pôr na bio ou no cartão: os pacientes entram por ela.
- Para dar acesso a um paciente: abra o paciente e clique em "Convidar para o consultório". O link vale 7 dias e funciona uma vez. Ao abrir, o paciente vê o consultório (foto, nome, cores, boas-vindas, apresentação e abordagens) e cria a conta ali. Ele não vê as anotações do prontuário, a formulação do caso, os alertas nem os outros pacientes.
- Paciente esqueceu a senha: "Acesso ativo", "Remover acesso" e um convite novo. Psicólogo esqueceu a senha: com o Navid fechado, `uv run python -m app.trocar_senha seu@email.com`.
- Servidor de teste aberto na internet: defina um código (`fly secrets set NAVID_CODIGO_CADASTRO=uma-palavra`) e só cria consultório quem souber. Sem o código, o cadastro fica aberto.
- Quem já usava a versão de um consultório só: o `diva.db` antigo vira o primeiro consultório do índice na primeira vez que o Navid abre, com tudo dentro.

## Personalizar com IA

- Configurações, aba **Personalizar com IA**: o psicólogo manda prints do site antigo ou de posts, o logo, fotos do espaço e a equipe (nome, CRP, uma frase e a foto, com a autorização por escrito marcada), e diz como quer que fique. O Claude Sonnet 5.5 escolhe, só entre as opções que o Navid sabe desenhar, as cores, a letra, os cantos, o menu, a capa da página, os textos e quais imagens usar. O servidor confere tudo antes de guardar (cores com contraste, opções conhecidas, tamanhos, as regras de publicidade do CFP) e avisa o que tirou. Nada chega aos pacientes antes da prévia (a página de verdade, no celular e no computador) e do "Aplicar ao consultório", que pode ser só em partes. Cada aplicação guarda a aparência anterior em **Versões**. "Mais calmo", "Mais contraste", "Mais claro" e "Mais escuro" variam a proposta sem gastar pedido.
- O mês grátis tem **5 pedidos**; pedido que falha não conta. A equipe dá mais pela área admin.
- No servidor: `ANTHROPIC_API_KEY` e, quando a chave não é de um workspace, `ANTHROPIC_WORKSPACE_ID` (`wrkspc_...`). `NAVID_IA_MODELO` troca o modelo (padrão `claude-sonnet-5-5`). As imagens e o site antigo vão para a Anthropic só para montar a proposta.

## Plano, mês grátis e verificação em dois fatores

- Cadastro sem cartão: o psicólogo confirma o e-mail e o celular com dois códigos de 6 números e ganha 30 dias grátis. Depois, **Plano Básico, R$ 49,90 por mês**: sem pagamento confirmado, a área do psicólogo espera na tela do plano (os pacientes continuam entrando). O psicólogo paga pelo Pix do Navid e avisa "Já paguei"; a equipe confirma na área admin e tudo reabre sozinho.
- Ao entrar de um aparelho novo, o psicólogo digita um código que vai para o e-mail e o celular ("Confiar neste aparelho" por 30 dias).
- No servidor: e-mail por SMTP (`NAVID_SMTP_HOST`, `NAVID_SMTP_PORT`, `NAVID_SMTP_USER`, `NAVID_SMTP_PASS`, `NAVID_SMTP_FROM`) e SMS pela Twilio (`NAVID_TWILIO_SID`, `NAVID_TWILIO_TOKEN`, `NAVID_TWILIO_FROM`). **Sem eles, os códigos só aparecem no log do servidor e ninguém conclui o cadastro**: configure antes de publicar, ou use `NAVID_2FA=0` (sem códigos). `NAVID_CODIGOS_NA_TELA=1` mostra os códigos na tela, só para servidor de teste. `NAVID_SMS_POR_HORA` (padrão 300) limita os SMS de todos juntos. Pix do Navid: `NAVID_PIX_CHAVE`, `NAVID_PIX_NOME`, `NAVID_PIX_CIDADE`; suporte: `NAVID_SUPORTE_WHATSAPP`.

## Área admin

- `/admin`: consultórios (só números, nada clínico), contas, acessos, custo da IA por dia e por consultório, pagamentos a confirmar, pedidos de domínio, quem é admin. O admin embutido é `murilo_breve@hotmail.com` (`NAVID_ADMIN_EMAIL`), com a senha guardada só como hash (`NAVID_ADMIN_SENHA_HASH` troca); troque a senha em Admins, "Trocar minha senha". Psicólogos podem virar admin pela aba Contas.
- **Domínio próprio:** em Configurações, Endereço, o psicólogo vê se o domínio está livre (Registro.br para .com.br e .psc.br, RDAP para .com) e pede para a equipe. Ao concluir, a equipe liga o domínio ao consultório no admin e emite o certificado no Fly (`fly certs add consultorio.com.br`, registros A e AAAA no domínio e CNAME no www).

## Google Meet e WhatsApp

- Configurações, Atendimento, **Sala da sessão**: a sala do Navid ou o Google Meet (um link fixo, um link colado em cada sessão, ou um Meet criado para cada sessão pela conta Google do psicólogo). Para criar pelo Google: um cliente OAuth no Google Cloud com a API do Meet, o endereço de retorno `https://<seu domínio>/api/google/retorno`, e `NAVID_GOOGLE_CLIENT_ID` e `NAVID_GOOGLE_CLIENT_SECRET` no servidor. Em modo de teste, o Google aceita até 100 contas cadastradas e pede reconexão a cada 7 dias.
- **Mensagem no WhatsApp:** no paciente (cabeçalho e Cadastro), na Agenda e logo depois de cadastrar, um painel com textos sugeridos (link da sessão, convite para o app, boas-vindas, lembrete) que abre a conversa no WhatsApp do próprio psicólogo, com o texto pronto.

## Divulgação (Instagram)

No menu, Divulgação:

- Posts: modelos prontos para o feed (1080 x 1350), quadrado e stories (1080 x 1920), em fundo claro, na cor do consultório ou escuro, com a foto, o nome, "Psicóloga" ou "Psicólogo", o CRP e o @ em cada imagem. Há modelos para se apresentar, explicar a terapia online e a primeira sessão, informação geral, agenda aberta, caixinha de perguntas, um por abordagem do consultório e um para cada data de saúde mental. Edite o texto, baixe o PNG (o carrossel baixa todas as imagens na ordem) e copie a legenda, que já vem assinada com o CRP.
- Ao editar, um aviso lê o texto pelas regras de publicidade do CFP (Código de Ética, art. 20; Resoluções 03/2007 e 07/2023): preço ou sessão grátis, promessa de resultado, depoimento ou caso de paciente, comparação com colegas, tom sensacionalista, práticas fora da psicologia, Dr. sem doutorado, referência religiosa e falta do CRP. É uma leitura de palavras, não substitui o julgamento de quem publica.
- Link na bio: a página `/c/nome-do-consultorio` vira a página do Instagram. Quem toca vê o consultório, deixa nome e WhatsApp e, se você ligar "Mostrar os horários livres", escolhe um horário das próximas duas semanas. A pessoa entra na lista de espera com o horário pedido, recebe a mensagem "Recebi o seu contato", aparece um aviso na visão geral, e você confirma com um clique (ela vira paciente com a sessão marcada). Dá para mostrar um botão do WhatsApp e o @ do Instagram, dizer se há horários para novos pacientes, e baixar o QR code da página. O link mostra a foto, o nome e a apresentação na prévia do Instagram e do WhatsApp.
- Calendário: Janeiro Branco, autismo (2/4), Luta Antimanicomial (18/5), Dia da Psicóloga e do Psicólogo (27/8), Setembro Amarelo, Saúde Mental (10/10), Outubro Rosa e Novembro Azul, as próximas primeiro, cada uma com o seu post.
- Nos posts de agenda aberta, "Usar os horários livres da agenda" escreve os dias e horas livres de verdade, já com a antecedência mínima.
- "Mandar para o celular" mostra um QR code: no celular abrem as imagens e a legenda, prontas para salvar ou compartilhar direto no Instagram. O link vale 30 minutos e não pede login.
- O Navid não publica sozinho no Instagram: a API do Instagram exige conta comercial e aprovação da Meta. O caminho é baixar ou mandar para o celular, abrir o Instagram e colar a legenda.

## Meu site e artigos

No menu, **Meu site**: a página do consultório vira um site próprio, com seções, no mesmo endereço (`/c/nome-do-consultorio` ou o domínio próprio). E os artigos, que levam o site ao Google.

- **A base pela IA, em 3 passos:** o psicólogo conta como se apresentaria numa primeira conversa (e cola o endereço do site antigo, se tiver), marca para quem atende e os temas com que trabalha, e escolhe o tom (acolhedor, direto ou leve), se dá recibo para reembolso e os idiomas. O Claude Sonnet 5.5 escreve as seções com isso, com o cadastro (abordagem, modalidade, cidade, equipe) e com o site antigo, que ele mesmo lê. "Montar sem IA" faz um site pronto só com o cadastro, sem gastar pedido.
- **Seções:** capa (sempre com o nome, o título e o CRP), sobre mim, como eu trabalho, com o que posso ajudar, como é a primeira conversa, horários livres, quem atende, o espaço, perguntas frequentes, artigos, onde atendo e vamos conversar. Cada uma liga, desliga, muda de lugar e se edita; "Pedir à IA para reescrever" (mais curto, mais acolhedor, mais simples, outra versão ou do seu jeito) tem "Voltar ao texto anterior".
- **Rascunho e prévia:** tudo fica num rascunho que só o psicólogo vê, na prévia do celular e do computador, até "Publicar o site". Depois, as mudanças esperam o "Publicar as mudanças". "Tirar do ar" volta a página ao formato simples, e o rascunho continua lá.
- **Regras do CFP:** o servidor lê o que a IA escreveu, tira as frases com preço, promessa de resultado, depoimento, comparação e as outras regras de publicidade, e avisa o que tirou. No texto escrito pelo psicólogo, só avisa.
- **Artigos:** "Escrever com IA" (o tema, o que o artigo deve dizer, para quem e o tamanho) ou "Escrever do zero". O editor guarda sozinho, tem subtítulo, lista e negrito, e "Revisar com IA" (mais curto, linguagem mais simples, mais exemplos do dia a dia, título mais claro ou do seu jeito) com "Voltar ao texto anterior". A capa é uma arte com as cores e o nome do consultório, uma foto, ou nenhuma. A IA segue as regras do CFP, não inventa números nem pesquisas e põe o CVV (188) quando o tema pede. As ideias para escrever vêm dos temas do site e das próximas datas de saúde mental.
- **No Google e no WhatsApp:** cada artigo publicado tem o seu endereço (`/c/nome-do-consultorio/artigos/titulo-do-artigo`), o título, o resumo e a capa na prévia do link, os dados que o Google lê (o artigo, o autor e o CRP) e entra no `sitemap.xml`. O site mostra os 3 mais recentes, e todos ficam em `/artigos`.
- **Do artigo ao Instagram:** em Divulgação, "Seus artigos" vira um carrossel (a capa, uma frase e "Leia no site") com a legenda pronta. No Calendário, "Escrever artigo" abre o pedido já com a data.
- Pedidos de IA por consultório no mês: `NAVID_IA_SITE_MES` para o site (padrão 10) e `NAVID_IA_ARTIGOS_MES` para os artigos (padrão 5). Pedido que falha não conta. O custo de cada um aparece na área admin.

## Na internet de graça (Cloudflare)

Dois cliques em `rodar-na-internet.bat`. Ele instala o `cloudflared` (o programa gratuito do túnel do Cloudflare) se faltar, monta as telas, liga o Navid no seu PC e abre um túnel: o Cloudflare dá um endereço `https://….trycloudflare.com` que qualquer pessoa abre, com câmera e microfone funcionando. O endereço aparece na janela, já vai copiado e o navegador abre nele.

- Não precisa de conta no Cloudflare nem de cartão. O Navid continua rodando no seu PC: ele precisa ficar ligado, com a janela aberta. Fechar a janela desliga o servidor e o túnel juntos.
- Com o endereço aberto na internet, só cria consultório quem souber o **código de cadastro**. Ele é gerado na primeira vez, aparece na janela e fica em `dados/codigo-cadastro.txt`. Os pacientes não precisam dele: entram pelo link de convite.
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
| `publicar.bat` | Traz as mudanças do GitHub, roda os testes e publica no Fly. Se um teste falhar, não publica nada | os dois, toda vez que mudar algo |
| `ver-logs.bat` | Mostra o que está acontecendo no servidor do Fly | quando algo der errado |

No Mac ou Linux: `./rodar-local.sh` e `./publicar.sh`.

**O amigo publicando no mesmo app:** quem criou o app roda `fly tokens create deploy -x 999999h` e manda a chave para o amigo por um canal privado. O amigo salva a chave num arquivo `.fly-token` na pasta do Navid. O `publicar.bat` usa esse arquivo, sem precisar de login no Fly. A chave só publica este app, e o `.gitignore` impede que ela vá para o GitHub. O `fly.toml` com o nome do app precisa estar igual nos dois computadores (vai junto pelo GitHub).

Uma máquina só (o banco é um arquivo no disco `dados`, criptografado pelo Fly), sempre ligada para os lembretes rodarem, no horário de Brasília. O Fly tira uma cópia do disco por dia e guarda 5 dias.

## O que tem

| Tela | O que faz |
|---|---|
| Visão geral | Sessões do dia, recebido no mês, a receber, pacientes ativos; o que pede atenção (escala que subiu, item 9 do PHQ-9, quem sumiu, fora da trajetória, retorno baixo, pedido pela página); a próxima sessão; a lista para fechar o dia; o registro do dia |
| Agenda | Semana com horário de atendimento e almoço, marcar (uma vez ou recorrente), bloquear, remarcar e avisar, desmarcar com a regra de antecedência, registrar falta |
| Sala | Começar a sessão e a chamada de vídeo com o paciente, cronômetro com aviso aos 40 minutos, check-in do paciente, anotações que se guardam sozinhas e viram evolução ao encerrar, plano de crise, o retorno e a nota da última sessão, as perguntas do dia |
| Pacientes | Busca, questionário com a curva, próxima sessão, atraso, fora da trajetória; prontuário com modelos de texto; Medidas (perguntas do dia, retornos das sessões, questionários com a resposta de cada item); tarefas; plano de segurança; documentos; cobranças; cadastro com CPF e responsável, anamnese, contrato e alta com carta; lista de espera com o horário pedido |
| Tarefas e questionários | Envio para o celular do paciente e quem já fez |
| Financeiro | Recebido por mês contra o previsto, totais para o carnê-leão, cobrar via Pix, registrar pagamento, comprovante; aba Receita Saúde com os dados de cada recibo |
| Meu site | O site do consultório montado pela IA em 3 passos, as seções com prévia no celular e no computador, publicar e tirar do ar; os artigos com capa, revisão pela IA e a página de cada um no Google |
| Automações | Lembrete 24 h e 1 h antes, aviso de piora, questionário a cada 4 semanas, cobrança de atraso, recibo, lista de espera, follow-up; as mensagens enviadas e o registro de tudo |
| Ver como paciente | O acesso do paciente: próxima sessão, a página da sessão, confirmar, remarcar ou desmarcar, check-in, retorno, humor e perguntas do dia, anamnese, CPF e contrato (de novo quando ele muda), tarefas, PHQ-9 e GAD-7, plano de segurança, documentos, carta de alta, Pix com QR code e copia e cola |

## O que ainda não é real

Rodando no seu computador, nada sai dele:

- As mensagens de WhatsApp e e-mail ficam em Automações, Mensagens enviadas, com o texto exato. Para enviar de verdade, falta conectar um número de WhatsApp Business (API oficial ou um serviço como Z-API) e um e-mail.
- A chamada de vídeo funciona direto entre os navegadores (veja Vídeo). Para pacientes em redes muito fechadas, falta subir um servidor TURN (coturn numa máquina pequena, ou um serviço pago) e configurar as variáveis.
- O recibo do Receita Saúde é emitido pelo psicólogo no aplicativo da Receita: não existe API para emitir por fora. O Navid prepara os dados e lembra.
- O Pix copia e cola e o QR code são válidos para a chave cadastrada, mas o pagamento é marcado à mão ("Recebi" ou "Já paguei"). A baixa sozinha precisa da API Pix de um banco ou de um intermediário (Asaas, Mercado Pago).
- O login é com e-mail e senha (guardada com scrypt, sessão em cookie protegido), e o psicólogo confirma um código num aparelho novo (pacientes e o admin ainda sem esse segundo passo). Antes de pacientes reais pela internet, faltam a criptografia do prontuário no banco, hospedagem própria e os cuidados da LGPD para dados de saúde.
- A cobrança do Plano Básico é confirmada à mão pela equipe (Pix e "Já paguei"); a cobrança automática precisa de um intermediário (Asaas, Mercado Pago).

## Onde ficam os dados

Tudo na pasta `dados` (SQLite): `navid.db` com o índice das contas e um arquivo por consultório em `dados/consultorios`. As transcrições ficam cifradas dentro do arquivo do consultório, e a chave mestra que as abre fica em `dados/chave-mestra.key` (ou em `NAVID_CHAVE_MESTRA`). Para uma cópia de segurança, copie a pasta com o Navid fechado. O CFP pede que o prontuário seja guardado por pelo menos 5 anos.

## Desenvolvimento

```bash
uv sync && uv run uvicorn app.main:app --reload       # servidor em :8000
npm --prefix web install && npm --prefix web run dev  # telas em :5173, com a API do :8000
uv run pytest -q                                      # regras do consultório, de ponta a ponta, num consultório inventado (tests/exemplo.py)
DIVA_NOW=2026-10-05T13:20 uv run uvicorn app.main:app # relógio fixo, para demonstrar sempre o mesmo dia
```

FastAPI e SQLite no servidor (`app/`), React com Vite e TypeScript nas telas (`web/`), as fontes do Veraxo (Newsreader e IBM Plex) em `web/public/fonts`.
