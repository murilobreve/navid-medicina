# Navid Medicina do Trabalho

Versão do Navid para **clínicas de medicina do trabalho**, construída sobre a mesma base do Navid de psicologia (servidor, login, equipe com permissões, financeiro, fluxo de caixa, impostos, site, Íris). Tem repositório próprio, `murilobreve/navid-medicina`, separado do Navid de psicologia (`murilobreve/navid`), de onde veio com o histórico. O que este documento não cobre da base comum (login, financeiro, site, Íris) está em [NAVID-BASE.md](NAVID-BASE.md), o guia do Navid de psicologia como era quando os dois se separaram.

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

## Mandar para alguém testar no computador dele

Para alguém de fora testar e anotar o que mudaria, sem GitHub, Git nem Node.js, gere o pacote:

```bash
uv run python ferramentas/pacote_teste.py
```

Ele cria `ferramentas/saida/Navid-Medicina-teste.zip` (uns 4 MB), com as telas já montadas, o servidor, a clínica de exemplo e um `LEIA-ME.txt` para a pessoa. Ela extrai o ZIP e dá dois cliques em `Abrir Navid Medicina.bat` (no Mac, `Abrir Navid Medicina.command`). Na primeira vez, com internet, o atalho instala o uv (que traz o Python sozinho), cria a clínica de exemplo e abre o navegador em http://127.0.0.1:8010. Depois funciona sem internet. Ela entra sem código por e-mail, com os e-mails da tabela acima e a senha `navid-demo-1`.

Em toda tela aparece o botão **Anotar**: a pessoa escreve o que mudaria, e a anotação guarda a tela e com quem ela entrou. No fim ela clica em "Baixar as anotações" e manda o arquivo, que também fica em `dados/anotacoes-do-teste.txt`, na pasta do pacote.

- O botão só existe nesse pacote: as telas dele são montadas com `VITE_ANOTACOES=1`, e o servidor só aceita anotações com `NAVID_ANOTACOES=1` (`app/anotacoes.py`).
- A Íris não responde no pacote, porque ele não leva a chave da IA. Para ela funcionar, ponha uma linha `ANTHROPIC_API_KEY=...` em `dados/config-local.txt`, na pasta do pacote; o gasto com a IA fica na conta dessa chave.
- A senha do admin embutido não vai no pacote.

## Testar no Fly (servidor de teste)

O servidor de teste é um app próprio no Fly: o `navid-medicina-teste`, em São Paulo, com disco próprio. Nada neste repositório publica no Navid de psicologia (`navid-olattw`): os arquivos que faziam isso ficaram no outro repositório, e os scripts daqui se recusam a usar esse nome de app.

**Sem ter baixado o repositório (Windows):** copie só o `Navid-medicina-fly.bat` para qualquer lugar do computador (a Área de Trabalho, por exemplo) e dê dois cliques. Ele instala o Git se faltar, baixa este repositório em `C:\Users\<você>\Navid-medicina` (nas próximas vezes, atualiza), aproveita a chave da IA das suas outras pastas do Navid e roda de lá o `publicar-teste-medicina.bat`. Não precisa de uv nem de Node.js: as telas e o servidor são montados no próprio Fly. Para atualizar o servidor de teste, dê dois cliques de novo.

**Na pasta deste repositório:**

1. Dê dois cliques em `publicar-teste-medicina.bat` (no Mac ou Linux: `./publicar-teste-medicina.sh`). Ele:
   - instala o programa do Fly, se faltar, e entra na sua conta (abre o navegador);
   - cria o app `navid-medicina-teste` e o disco `dados` em São Paulo. Se o nome já for de outra pessoa no Fly, pede outro;
   - sorteia um **código de cadastro**: o endereço fica aberto na internet, e só cria clínica nova quem souber o código;
   - se o `dados/config-local.txt` tiver a chave da Anthropic, pergunta se pode copiá-la para o servidor, para a Íris funcionar lá;
   - publica a versão desta pasta (a primeira vez leva uns 5 minutos);
   - pergunta se deve pôr a **clínica de exemplo** no servidor. Ela é a mesma do computador, com uma senha sorteada só para o servidor.
2. No fim, ele mostra o endereço (`https://navid-medicina-teste.fly.dev`), o código de cadastro e a senha da clínica de exemplo, e guarda os três no arquivo `.fly-teste-medicina` desta pasta, que não vai para o GitHub. Os e-mails da clínica de exemplo são os da tabela acima.
3. Para pôr uma versão nova no ar, rode o mesmo arquivo de novo: ele traz as mudanças do GitHub e publica. Os dados de teste continuam.

Como é um servidor de teste:

- Ele não manda e-mail: o código de entrada aparece na própria tela, como no computador.
- Ele para quando ninguém usa e liga sozinho na primeira visita (a primeira tela demora uns segundos). Parado, custa quase nada: o disco de 1 GB sai por uns US$ 0,15 por mês, e a máquina só é cobrada enquanto está ligada (uns US$ 6 por mês, se ficasse ligada o mês inteiro). Os lembretes e as convocações automáticas só rodam enquanto ele está ligado.
- Para apagar o servidor de teste e tudo o que tem nele: `flyctl apps destroy navid-medicina-teste`. O Navid de psicologia não tem nada a ver com ele.

**Opcional: atualizar sozinho a cada mudança.** Com isto, todo push na `main` roda os testes e publica no servidor de teste (`.github/workflows/teste-medicina.yml`):

1. Crie uma chave que só publica o app de teste:

   ```bash
   flyctl tokens create deploy -a navid-medicina-teste -x 999999h
   ```

2. No GitHub, em Settings, Secrets and variables, Actions, crie o segredo `FLY_API_TOKEN_TESTE_MEDICINA` com essa chave. Se o app tiver outro nome, crie também a variável `FLY_APP_TESTE_MEDICINA` com o nome dele, na aba Variables.

## Um servidor para uma clínica usar (Fly, sem domínio)

Para alguém usar de verdade, sem domínio próprio por enquanto: um app novo no Fly, em São Paulo, no endereço `https://NOME.fly.dev`. É outro app e outro disco: não é o servidor de teste (não leva a clínica de exemplo) nem o Navid de psicologia.

**Sem ter baixado o repositório (Windows):** copie só o `Navid-medicina-servidor.bat` para qualquer lugar do computador e dê dois cliques. Ele instala o Git se faltar, baixa este repositório em `C:\Users\<você>\Navid-medicina` (nas próximas vezes, atualiza) e roda de lá o `publicar-medicina.bat`. Enquanto esse script não estiver na `main`, ele usa a branch `claude/paginas-publicas`.

**Na pasta deste repositório:** dois cliques em `publicar-medicina.bat` (no Mac ou Linux: `./publicar-medicina.sh`). Ele:

- instala o programa do Fly, se faltar, e entra na sua conta (abre o navegador). A conta do Fly precisa ter um cartão cadastrado;
- pergunta o **nome do servidor**, que vira o endereço `NOME.fly.dev`, e cria o app e o disco `dados` de 1 GB em São Paulo;
- sorteia o **código de cadastro** (só cria clínica nova quem souber) e a **chave mestra** (32 bytes, `NAVID_CHAVE_MESTRA`), que cifra o segredo do aplicativo autenticador e as transcrições. A chave só é criada num app novo: num servidor que já rodou sem ela, uma chave nova deixaria de abrir o que já foi cifrado;
- se o `dados/config-local.txt` tiver a chave da Anthropic, pergunta se pode copiá-la para o servidor, para a Íris funcionar lá (o uso sai na sua conta da Anthropic);
- publica a versão desta pasta com o `fly.medicina.toml` (a primeira vez leva uns 5 minutos) e mostra o endereço e o código.

O nome do app, o código e a chave mestra ficam no arquivo `.fly-medicina` desta pasta, que não vai para o GitHub. **Faça uma cópia dele.** Para pôr uma versão nova no ar, rode o mesmo arquivo de novo: ele não pergunta mais nada, e os dados ficam.

Quem vai usar abre `https://NOME.fly.dev/criar`, cria a clínica com o código de cadastro e convida a equipe em Equipe. Depois todos entram em `https://NOME.fly.dev/entrar`.

O que este servidor ainda não tem, por estar sem domínio e sem e-mail:

- **E-mail.** Sem `NAVID_SMTP_*`, o servidor não manda nada por e-mail, então o `fly.medicina.toml` desliga os códigos (`NAVID_2FA = '0'`): a entrada é só com senha, e "esqueci a senha" não funciona. Cada pessoa pode ligar o aplicativo autenticador em Configurações, Segurança. Senha perdida: `flyctl ssh console -a NOME` e, lá dentro, `/app/.venv/bin/python -m app.trocar_senha email@da.pessoa`. Os convites da equipe e do portal da empresa saem como link para copiar e mandar pelo WhatsApp.
- **Cópia fora do Fly.** O Fly guarda cópias diárias do disco por 30 dias. A cópia cifrada num bucket (`NAVID_BACKUP_URL`, no NAVID-BASE.md) fica para quando o uso for para valer.
- **Sempre ligado.** O servidor para quando ninguém usa e liga sozinho na primeira visita (a primeira tela demora uns segundos); as convocações e os lembretes automáticos só rodam enquanto ele está ligado. Parado, custa quase nada (o disco, uns US$ 0,15 por mês); ligado o mês inteiro, uns US$ 6. Para deixar sempre ligado, troque as três linhas indicadas no `fly.medicina.toml` e publique de novo.
- **Admin.** A área `/admin` desse servidor entra com o e-mail e a senha do admin embutido, os mesmos do seu computador. Troque a senha lá na primeira vez.

Para apagar o servidor e tudo o que tem nele: `flyctl apps destroy NOME`.

### Outra pessoa publicar (sem a sua conta do Fly)

Para alguém pôr a versão nova no ar quando quiser, sem ter a sua conta do Fly: uma **chave de publicação**, que só vale para esse servidor e vence em 1 ano.

1. **Você cria a chave.** Abra o `Navid-medicina-servidor.bat` e escolha "2. Criar a chave para outra pessoa poder publicar" (na pasta do repositório: `publicar-medicina.bat criar-chave`; no Mac ou Linux, `./publicar-medicina.sh criar-chave`). Ele cria a chave no Fly e monta `ferramentas\saida\Navid-medicina-publicar-NOME.zip`, com o `Navid-medicina-atualizar.bat` e o `chave-de-publicacao.txt`.
2. **Você convida a pessoa no GitHub.** O repositório é privado: em github.com/murilobreve/navid-medicina, Settings, Collaborators, Add people, com o usuário dela do GitHub. Num repositório pessoal, quem é convidado também pode enviar mudanças para o código.
3. **Você manda o zip** só para ela. Quem tiver o zip publica nesse servidor.
4. **A pessoa** extrai os dois arquivos numa pasta e dá dois cliques no `Navid-medicina-atualizar.bat`. Na primeira vez ele instala o Git e o programa do Fly, pede a entrada no GitHub e guarda a chave em `C:\Users\<ela>\Navid-medicina`. Depois, é só abrir o mesmo .bat sempre que quiser publicar: ele traz o que há de mais novo no GitHub e publica. Ela não precisa de conta no Fly.

A chave publica, mas não cria nem apaga servidor, e não alcança os seus outros apps do Fly. Para cancelar: `flyctl tokens list -a NOME` mostra as chaves e `flyctl tokens revoke ID` cancela uma. Para renovar depois de 1 ano, crie outra e mande o zip novo.

## O que tem

| Tela | O que faz |
|---|---|
| Visão geral | A fila de hoje por etapa, os números do dia e as pendências de cada área (pedidos das empresas, exames vencidos e a vencer, retornos, demissionais, eSocial com prazo, documentos vencendo, faturas a gerar, dados faltando) |
| Atendimentos | Fila do dia (agendados, recepção, triagem, exames, médico, ASO), agenda da semana, pedidos das empresas, busca; novo atendimento marcado ou por ordem de chegada |
| Ficha do atendimento | Triagem de enfermagem, exames complementares lançados por cada área, audiometria com audiograma e laudo pelo Anexo II, avaliação psicossocial, anamnese e exame físico, conclusão (apto/inapto, aptidões, observações), ASO numerado para imprimir |
| Empresas | Cadastro completo (CNPJ, CNAE, grau de risco, contatos, médico do PCMSO, responsável pelo PGR), unidades, setores, funções, riscos de cada função, matriz de exames do PCMSO com sugestões por agente, contrato (por exame, por vida ou fixo, preços por exame, serviços avulsos), acessos do portal, pedidos de dados à empresa |
| Colaboradores | Todos os colaboradores das empresas com a situação dos exames (em dia, vence em 30 dias, vencido, sem ASO, pendente), convocação, prontuário ocupacional unificado, afastamentos, desligamento com a regra do demissional |
| SST | Documentos com validade (PGR, PCMSO, LTCAT, laudos, treinamentos) e **os arquivos de cada um** (PDF, Word, Excel ou foto, até 15 MB, com a marca de assinado e por quem), que a empresa baixa no portal quando o documento está liberado. **Elaborar**, em três passos: a IA lê o PGR pronto e traz funções, riscos e plano de ação para conferir (nada entra antes disso); os exames de cada função, sugeridos pela NR-7; e o documento, com as tabelas do cadastro e o texto escrito por você ou pedido à IA. Não emite com trecho a preencher; emitido, fica como estava e recebe a cópia assinada. PGR com inventário de riscos e plano de ação, PCMSO com planejamento do ano e relatório analítico, CAT |
| Ficha e ASO | Anamnese por assunto, com trabalhos anteriores, EPI e as perguntas que os riscos da função pedem em destaque; traz as respostas do último exame e o que a triagem anotou; avaliação e conduta do(a) médico(a), que não vão ao ASO; ficha em branco para preencher à mão. O ASO mostra a função com CBO e atividades, os riscos por tipo e cada exame com o risco que o pede, tem prévia antes de concluir e avisa quando a função mudou depois que o atendimento foi aberto |
| eSocial | Fila dos eventos S-2210, S-2220 e S-2240 com o prazo de cada um (feriados nacionais contam), os dados para transmitir, o rascunho do XML do S-2220 (com a avaliação clínica, código 0295) e o **lote em ZIP** com um LEIA-ME do que falta; um evento já enviado que muda vira **retificação** com o recibo do original; a tabela de exames com o código da Tabela 27 e o preparo |
| Financeiro | Faturas das empresas (geradas pelo contrato, entram no fluxo de caixa, com **Pix copia e cola e QR code** na fatura e na mensagem de cobrança), fluxo de caixa, custos e impostos |
| Importar dados | Colaboradores e empresas de planilha do Excel, CSV ou colando as linhas, com conferência antes de gravar |
| Meu site | O site da clínica para o Google (o mesmo do Navid, com SEO), falando com as empresas: serviços (exames, audiometria, psicossocial, PCMSO, PGR, LTCAT, eSocial, treinamentos), como trabalhamos, como contratar e as perguntas dos empregadores; a Íris reescreve no tom da clínica sem prometer resultado nem mostrar preço (regras de publicidade do CFM) |
| Guia NR e eSocial | As regras que a clínica usa todo dia, com as fontes oficiais |
| Portal da empresa | O RH cadastra e importa colaboradores, vê quem precisa de exame, pede exames ou **marca sozinho nos horários com vaga**, imprime a **guia de encaminhamento**, acompanha até o ASO, baixa ASO, PGR, PCMSO e faturas (com **Pix**), tira o **relatório de vencimentos**, distribui a **pesquisa psicossocial** e vê o resultado somado, responde os pedidos da clínica e cria acessos por setor ou unidade |
| Recepção (Atendimentos) | **Painel de chamada** para a TV da sala de espera (primeiro nome e inicial, a sala, com voz), botão Chamar na fila e na ficha, tempo de espera de cada um, **guia de encaminhamento** com o preparo de cada exame, **lembretes** de amanhã pelo WhatsApp (dia, endereço, jejum, repouso auditivo), **horários e vagas** que as empresas marcam pelo portal |
| ASO | Numerado, com **QR code de autenticidade**: a câmera abre uma página pública que confere número, data, tipo, conclusão, médico e o colaborador com nome e CPF mascarados |
| Psicossocial (SST) | **Pesquisa anônima dos fatores de risco psicossociais da NR-1** por empresa e setor, com os 13 fatores do guia do MTE, link e QR para o RH distribuir, resultado só com pelo menos 5 respostas por grupo, relatório para imprimir e envio do resultado ao **inventário do PGR** |
| Indicadores | Exames por mês e tipo, aptos e inaptos, faltas, tempo da chegada ao ASO, pedidos pelo portal, eSocial no prazo, audiometrias com desencadeamento ou agravamento, CATs, faturado e recebido, e a conformidade de cada empresa (quem está em dia) |
| Comercial | **Proposta de serviços** para a empresa em prospecção, a partir do contrato e da tabela de preços, e o relatório de vencimentos para mandar ao RH |
| Íris | Consulta empresas, colaboradores, fila, vencimentos, lembretes, horários, pesquisas e indicadores; prepara cartões (sempre com a mesma permissão que a pessoa tem na tela) para marcar exame, registrar chegada, cadastrar empresa e colaborador, importar a planilha de colaboradores enviada no chat, convocar, mandar o lembrete do exame, abrir a pesquisa psicossocial, gerar fatura e liberar o portal; faz o resto pelo catálogo das telas; explica as NRs e o eSocial |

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

Pesquisa feita em 02/11/2026 nos materiais públicos dos fornecedores (não testados). Também foram levantados SESMO e SGG (6 milhões de vidas cada um, portal do cliente, WhatsApp oficial, pesquisa psicossocial com COPSOQ e HSE-IT, NFS-e e boleto), e o RSData ficou em 3º no Top of Mind Proteção 2026 de softwares de SST:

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

## Revisão e melhorias de mercado (02/11/2026)

Depois da primeira versão, três revisões independentes: uma pesquisa do mercado e das regras de 2026, uma revisão do servidor e uma revisão das telas, clicando em tudo como cada função da clínica e como as empresas. O que mudou:

- **Recursos que o mercado tem** (SOC, RSData, Sistema ESO, Indexmed, SESMO, SGG): painel de chamada, guia de encaminhamento com preparo, lembretes, agendamento pelo portal, Pix nas faturas, QR de autenticidade no ASO, lote do eSocial, proposta comercial, indicadores, pesquisa psicossocial da NR-1 (quatro dos seis concorrentes já têm) e o relatório de vencimentos para o RH.
- **Falhas corrigidas**: um acesso do portal que não era master conseguia gerar o link que troca a senha do master; alguns cartões da Íris faziam o que a pessoa não podia fazer na tela; a importação podia juntar pessoas diferentes por uma coluna "código"; a engenharia via o resultado dos exames pelo eSocial; a periodicidade podia passar do máximo da NR-7; um afastamento com data de fim não terminava sozinho; o demissional sumia depois do desligamento; o ASO saía sem exame clínico e sem chegada; a recepção podia tirar um exame do PCMSO; o ASO dizia "ausência de riscos" quando ninguém tinha avaliado; corridas que duplicavam faturas e vagas; o tipo do ASO mudava depois de emitido.
- **Regras conferidas de novo**: os 13 fatores psicossociais com os nomes do guia do MTE (2025); o preparo dos exames pelos laboratórios (Fleury, Sabin, Dasa, Hermes Pardini) e pela NR-7; a Tabela 27 do eSocial na versão publicada; o manual do eSocial, que pede a procuração eletrônica do perfil "eSocial – Grupo SST" para a clínica transmitir pelas empresas.
- **NR-1 em 2026**: o capítulo 1.5 está em vigor desde 26/05/2026; o STF (ADPF 1316) suspendeu só o efeito das multas em cinco itens ligados aos fatores psicossociais, enquanto corre a conciliação; a obrigação de gerenciar continua. O MTE diz que questionário sozinho não basta, que o anonimato é obrigatório quando houver questionário e que os trabalhadores precisam participar: a pesquisa do Navid é um ponto de partida, e o relatório diz isso.

## Marca e interface (02/12/2026)

A medicina do trabalho ganhou identidade própria, fiel ao Navid na estrutura e diferente no caráter: firme e sóbria, como pede quem emite ASO e responde por norma.

- **Símbolo:** saiu o divã. O "i" de navid é quem trabalha, de capacete; sozinho, o símbolo é a cabeça sob o capacete com a cruz da saúde vazada (`web/src/desenhos/marca/`, `web/src/lib/mark.ts`). O capacete é o âmbar de sinalização nos dois temas.
- **Cores ("Petróleo e sinal"):** cinzas neutros no lugar do azul clarinho, petróleo `#0E6B80` na marca e `#0E2A30` no menu, texto mais contrastado, e o âmbar `#F5B301` só na marca e nos sinais acesos (o ponto do item ativo do menu, a etapa atual). Verde, âmbar-marrom, vermelho e azul continuam sendo estado (em dia, atenção, vencido, informação). Tudo em variáveis no começo de `web/src/styles.css`; a clínica ainda pode trocar a cor em Configurações.
- **Ícones:** conjunto próprio no traço do Navid, com o ponto que acende (`web/src/desenhos/icones/`): atendimentos, empresas, colaboradores, SST, eSocial, indicadores, importar, guia, exames, faturas, acessos e outros. O abajur do tema virou sol e lua.
- **Ilustrações:** 17 cenas de saúde ocupacional nos estados vazios e nas telas de entrada (`web/src/desenhos/cenas/`), no lugar das de consultório.
- **Visão geral:** uma frase diz o que pede atenção; a faixa "Fluxo de hoje" mostra as cinco etapas com uma luz acesa onde há gente; "O que pede ação" traz a cor da urgência em cada linha, com o que é da função de quem entrou em primeiro ("Para você agora"); os prazos ficam ao lado.
- **Etapas:** a etiqueta de etapa é um trilho de cinco passos (os percorridos em petróleo, o atual em âmbar, tudo verde com o ASO entregue).
- **Ferramenta de trabalho:** títulos e abas à esquerda com as ações à direita, abas sublinhadas, tabelas que viram cartões no celular, índice de etapas fixo no atendimento, cadastro rápido de quem chega sem cadastro, eSocial agrupado por empresa, planilha modelo na importação.
- **Fora do app:** landing, e-mails, página sem conexão e folhas impressas (ASO numa página A4, PGR, PCMSO, proposta, fatura) na mesma marca (`app/folhas.py`, `app/envio.py`).

## Páginas públicas (07/12/2026)

As duas páginas que quem está de fora vê foram refeitas num mundo próprio, "Sala de exame", registrado em [DESIGN.md](DESIGN.md) (o contexto do produto está em [PRODUCT.md](PRODUCT.md)). O sistema por dentro continua com o visual descrito acima.

- **Página inicial do Navid (`/`)**, para o dono de uma clínica: uma fotografia real de exame no topo, com as fichas do sistema sobre ela (o atendimento, a fila do dia, os exames a vencer) e as cinco etapas do exame, que se podem apertar; as normas que o sistema aplica; quatro partes ao lado de telas reais recortadas; sigilo; e a chamada para criar a clínica.
- **Site de cada clínica (`/c/<clínica>`, o "Meu site")**, para o RH de uma empresa: a mesma linguagem com as cores da clínica, a chamada "Peça uma proposta", a linha do responsável técnico com o CRM, serviços em lista, "Como contratar" em passos, perguntas, artigos e onde fica. Todas as opções do assistente (estilo, letras, capa, logo, cores próprias) continuam valendo.
- **Fotos:** são de banco de imagens gratuito, provisórias (`web/public/fotos/CREDITOS.md` diz de onde veio cada uma). No site da clínica, a capa e as fotos enviadas pela clínica entram no lugar delas, e enquanto não houver a foto leva a etiqueta "Foto ilustrativa".
- **Nada inventado:** não há cliente, número nem depoimento nas páginas. Os registros mostrados são de demonstração e dizem isso.

## O que ainda não é real (próximos passos)

- **Transmissão do eSocial**: o Navid prepara os eventos, os prazos, os rascunhos e o lote; transmitir pede a procuração eletrônica do perfil "eSocial – Grupo SST" e um software que assine (ou uma integração própria, com recibos e o retorno do eSocial).
- **Assinatura digital do ASO e dos laudos** (ICP-Brasil, como pedem a NR-1, 1.6, e o CFM) e o formato do validador do ITI no QR code.
- **Integração com laboratórios e aparelhos** (audiômetro, espirômetro, ECG) e com redes credenciadas.
- **WhatsApp oficial automático** (lembretes, convocações e cobrança saindo sozinhos; hoje o Navid prepara a mensagem e abre o WhatsApp), **app do colaborador**, boleto e NFS-e Nacional nas faturas (desde 01/11/2026 obrigatória para ME/EPP do Simples), treinamentos, EPI e atestados por colaborador.
- **Plataforma para outras especialidades** (medicina geral, nutrição, odontologia), com o apoio à decisão e o alerta de interações discutidos no fim da reunião: fica para a próxima etapa, sobre esta mesma base.

## Onde fica no código

- `app/normas.py`: as regras (NR-7, Anexo II, NR-1, eSocial) como funções puras, testadas em `tests/test_normas.py`.
- `app/ocupacional.py` (empresas, estrutura, colaboradores, vencimentos, importação), `app/atendimentos.py` (fila, ficha, sigilo, ASO, laudos), `app/sst_arquivos.py` (os arquivos dos documentos), `app/elaborar.py` (o espaço de elaboração e a leitura do PGR pela IA), `app/sst.py` (PGR, PCMSO, documentos, CAT, eSocial), `app/faturamento.py`, `app/portal_empresa.py`, `app/painel_ocupacional.py`, `app/guia_ocupacional.py`, `app/folhas.py` (as folhas para imprimir).
- Telas em `web/src/pages/oc/`, com a base em `web/src/lib/oc.ts` e `web/src/components/Ocupacional.tsx`.
- `app/recepcao.py` (painel de chamada, guia, lembretes, horários das empresas), `app/comercial.py` (proposta e relatório de vencimentos), `app/indicadores_oc.py`, `app/psicossocial.py` (pesquisa da NR-1).
- Testes de ponta a ponta em `tests/test_medicina_trabalho.py`, `tests/test_oc_mercado.py`, `tests/test_oc_revisao.py` e `tests/test_secretaria_ocupacional.py`.
- O pacote para alguém testar no próprio computador: `ferramentas/pacote_teste.py`, com o botão Anotar em `web/src/components/Anotacoes.tsx` e `app/anotacoes.py` (testado em `tests/test_anotacoes.py`).
