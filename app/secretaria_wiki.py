"""Navid's guide for the AI secretary: every screen in the words the psychologist sees (WIKI, pt-BR, for her system
prompt), and the screens she may link to, each with a short label (TELAS)."""

WIKI = """Este guia descreve o Navid como ele é hoje, com os nomes dos botões e campos entre aspas, como aparecem na tela. Os caminhos (como /configuracoes?aba=pagamentos) são os que o botão de abrir tela aceita. Na ficha de um paciente, troque {id} pelo número do paciente.

# Como o Navid funciona

## Quem usa
- O psicólogo responsável, o acesso principal. Vê tudo e é o único que convida e muda a equipe, vê o plano, importa dados e apaga os dados clínicos.
- A equipe (recepção, secretaria, estágio, financeiro). Cada pessoa entra com o próprio e-mail e vê só o que as permissões liberam. Os dados clínicos ficam fechados até o psicólogo liberar.
- O paciente. Entra com e-mail e senha no espaço da clínica (o app do paciente): sessões, sala de vídeo, tarefas, questionários, registros e pagamentos, com o nome, as cores e a foto da clínica.

## O menu
- Menu lateral: Visão geral, Agenda, Pacientes, Financeiro, Gestão e, no grupo Clínica, Automações, Divulgação, Meu site, Importar dados e Configurações. A equipe vê só as áreas do seu acesso; quem não mexe em configurações vê "Minha conta".
- No celular, a barra de baixo tem Início, Agenda, Pacientes, Financeiro e "Mais".
- No topo: o dia e as sessões feitas. Quando um paciente entra na sala de espera, aparece "Ana na sala de espera", que abre a sala. O abajur troca o tema claro e escuro. A foto abre Configurações.
- Quase toda ação mostra um aviso curto embaixo, muitas vezes com "Desfazer". Uma tela com mudanças não salvas pergunta antes de sair.

## Quem envia as mensagens para o paciente
O Navid prepara as mensagens (sessão marcada, lembretes, cobrança, comprovante, remarcação). Quem envia depende do caso:
- WhatsApp do Navid: quando está ligado no servidor e o paciente aceitou, a mensagem de sessão marcada ou remarcada, os lembretes de 24 horas e de 1 hora (com botão para confirmar) e a cobrança de atraso saem sozinhos, do número do Navid, com o nome da clínica. Esses textos são aprovados pelo WhatsApp e não mudam.
- WhatsApp do próprio psicólogo: nos outros casos a mensagem fica pronta. "Enviar pelo WhatsApp" abre a conversa no WhatsApp dele com o texto escrito, e ele só aperta enviar. Elas ficam em Automações, Mensagens, e as do dia também nas Pendências.
- O comprovante de pagamento vai por e-mail quando o servidor tem e-mail e o paciente tem e-mail no cadastro. Senão, espera em Automações, Mensagens.
- O aviso de que o psicólogo desmarcou uma sessão sempre sai do WhatsApp do psicólogo.
- O paciente liga ou desliga esses lembretes em Minha conta, no app, ou responde SAIR. Se aceitou falando com o psicólogo, ele registra na aba Cadastro ("Registrar o aceite"). As mensagens automáticas não falam de terapia: só clínica, horário e link.

## Situações de uma sessão
- A confirmar: marcada, sem confirmação.
- Confirmada: o paciente confirmou no app ou no lembrete, ou alguém marcou como confirmada.
- Em andamento: a sala foi aberta e a sessão não foi encerrada.
- Realizada: encerrada na sala, ou registrada à mão com "Registrar como realizada".
- Faltou: o paciente não veio. A cobrança continua.
- Desmarcada: cancelada. A cobrança depende de quem desmarcou e da regra de cancelamento.
- "Sem registro" ou "Presença a registrar": o horário passou sem dizer se aconteceu. Fica nas Pendências até registrar.
- "Primeira sessão": a primeira de quem ainda não teve nenhuma realizada.

## Situações de uma cobrança
- Cada sessão marcada vira uma cobrança, com o valor do paciente e vencimento no dia da sessão. No convênio, o valor do convênio, vencendo depois do prazo dele.
- A vencer, Pendente ou Vence hoje: ainda não venceu. Atrasado: venceu sem pagamento (a cobrança automática fica pronta 3 dias depois). Pago: recebimento registrado à mão ou pelo Pix automático. Cancelada: não é mais cobrada.
- "Paciente avisou": o paciente tocou em "Avisar que paguei". Continua em aberto até o psicólogo conferir no banco e confirmar, mas não conta como atrasada nem é cobrada de novo.
- "crédito para a próxima sessão": sessão já paga desmarcada sem cobrança. O pagamento passa sozinho para a próxima sessão marcada do paciente.
- "desmarcada em cima da hora": o paciente desmarcou dentro da regra e a sessão continua cobrada. "falta": sessão em que o paciente faltou.

## Regras que valem em todo lugar
- Regra de cancelamento ("Cancelamento sem cobrança até": "Sem regra", 12, 24 ou 48 horas antes): se o paciente desmarca com menos tempo, a sessão continua cobrada. Se o psicólogo desmarca, não há cobrança. O contrato usa a mesma regra.
- "Antecedência para marcar e remarcar" (2, 12, 24, 48 ou 72 horas): o mínimo para o paciente remarcar sozinho e para quem chega pela página escolher horário.
- Horários de atendimento: os dias e as horas em que a clínica atende. Fora deles a agenda fica cinza e a página não oferece horários.
- Feriados nacionais aparecem na agenda, e uma série pode pular os feriados.
- O valor padrão vale para pacientes novos; cada paciente tem o seu valor no cadastro.

## Evento e bloqueio
As duas formas de ocupar a agenda sem sessão.
- Evento: compromisso com nome. Tipos: "Pessoal" (vida pessoal, como pilates ou buscar as crianças), "Da clínica" (trabalho, como supervisão, reunião, curso) e "Lembrete" (só um aviso). Tem horário (no mesmo dia) ou é "Dia todo" ("Primeiro dia" e "Último dia"). Pode repetir ("Toda semana", "A cada 15 dias", "Todo mês", com "Até quando (opcional)"). Campos "Local (opcional)" e "Notas (opcional)".
- "Ocupa o horário": ligada, o horário some dos horários livres na agenda, para os pacientes e na página; desligada, dá para marcar sessão por cima. Vem ligada para Pessoal e Da clínica e desligada para Lembrete. Marcar sessão sobre um evento, um bloqueio ou outra sessão só avisa e pede "Marcar mesmo assim": a agenda avisa, nunca proíbe.
- Um evento pode ser pessoal, mas fica na agenda da clínica: "Pessoal" é o tipo e a cor. Quem da equipe vê a agenda vê o evento, e ele aparece no link da agenda para o Google Agenda. O paciente nunca vê eventos, só deixa de ver o horário como livre.
- Bloqueio: fecha um período para sessões (férias, consulta médica, imprevisto). Campos "Dia", "Das", "Até o dia", "Até as" e "Motivo (opcional)". Pode durar dias. Não dá para marcar sessão dentro dele, e o horário não aparece livre para pacientes nem na página.
- Nenhum dos dois desmarca ou avisa as sessões que já estão no período. A janela avisa antes de salvar, e as Sugestões da agenda ajudam a remarcar.
- Os eventos do dia aparecem nas Pendências. Um evento com horário que já passou fica feito sozinho; um Lembrete espera o check.

## Lista de espera e Pedidos de horário
- Lista de espera (Pacientes, Em espera): quem quer começar e ainda não tem horário, por ordem de chegada. Entra quem o psicólogo põe à mão e quem só deixa o contato pela página.
- Pedidos de horário (Agenda, Pedidos de horário): quem escolheu um horário livre na página. Fica reservado por até 72 horas enquanto o psicólogo não confirma nem oferece outro. Pacientes também pedem sessão extra ou novo horário fixo por ali.
- Quando uma sessão futura é desmarcada e a automação "Lista de espera" está ligada, o Navid prepara "Abriu um horário" para a primeira pessoa da lista que pode naquele horário e avisa o psicólogo. A mensagem sai do WhatsApp dele. Se a pessoa aceitar, marque pela lista de espera.

## Pendências e avisos
- "Pendências de hoje" é a lista do dia na Visão geral, montada pelo Navid com a agenda, os pacientes e o dinheiro, mais os itens do psicólogo. Cada item tem a caixa de feito, o botão que resolve e "Adiar" (volta no dia seguinte). O que a ação resolve some sozinho. Um item marcado volta amanhã se o motivo continuar. Grupos: Agenda, Pacientes, Financeiro e Meus itens.
- Avisos ficam no topo, com "Abrir" e "Marcar como resolvido" (com Desfazer; os de risco pedem confirmação). Exemplos: item 9 do PHQ-9 marcado (sempre aparece), questionário subiu 4 pontos ou mais, humor 3 ou menos, paciente desmarcou ou remarcou pelo celular, avisou que pagou, horário oferecido à lista de espera, pedido pela página. Os resolvidos de um paciente ficam no Resumo dele por 30 dias.

## Modo dados no Brasil
Alguns servidores guardam os dados dos pacientes sempre no Brasil. É uma regra do servidor, não uma opção do psicólogo. Nesse modo a IA, que roda fora do país, não lê dados de pacientes: sem rascunho da evolução com IA, sem documento gerado do prontuário, e a importação com IA só vê colunas de planilhas, mascaradas. A transcrição pelo navegador fica desligada; a do servidor continua, porque o áudio não sai do Brasil. A IA do site, dos artigos e da personalização continua. As telas dizem: "Neste servidor a IA não lê dados de pacientes: eles não saem do Brasil."

# Visão geral
Onde: /
Para que serve: o dia num lugar só, com a próxima sessão, as pendências, os números e a agenda de hoje.
- Próxima sessão: hora, nome, situação e se a confirmação já foi. "Abrir sala de atendimento" (ou "Voltar para a sala") e "Ver prontuário"; com Meet, "Abrir o Meet" e "Anotações". Sem sessão pela frente: "Abrir a agenda", ou "Registrar agora" se há sessões de hoje sem registro.
- "Até a primeira sessão" (clínica nova): "Seus dados", "Seus horários" ("Já estão certos" pula), "Primeiro paciente", "Convidar para o app", "Primeira sessão" e "Câmera e microfone" ("Testar agora"). "Ocultar" esconde.
- "Proteja o acesso aos prontuários", enquanto o autenticador está desligado: "Ligar agora" ou "Agora não" (some por duas semanas neste navegador).
- Números: "Sessões hoje", "Recebido de sessões em" (o mês), "Em aberto até hoje" e "Pacientes em atendimento". Sem permissão do financeiro, não aparecem os de dinheiro.
- "Agenda de hoje" ("Sem registro" abre a sessão para registrar; "Ver semana") e "A clínica está cuidando" (o que aconteceu hoje; "Ver todo o registro").

## Pendências de hoje
- "Hoje" e "Ver amanhã" trocam o dia.
- "Adicionar um item" (só o psicólogo responsável): o botão de ajustes abre "Dia", "Hora", "Paciente" e "Repetir" ("Não repete", "Todo dia", "Toda semana", "Todo mês"). Sem dia, fica em hoje até marcar. "Editar" tem "Anotações" e "Apagar".
- Agenda: "Confirmar a sessão de" ("Enviar confirmação" abre o WhatsApp com o lembrete; "Já confirmou" marca confirmada), "Registrar a sessão de" (horário passado sem registro, até 14 dias), "Primeira sessão de", "Responder o pedido de", sugestões importantes da agenda, eventos do dia e "Mandar para" (mensagens prontas que não saíram, com "Enviar pelo WhatsApp", ou "Enviar por e-mail" e "Copiar texto").
- Pacientes: "Escrever a evolução de" (sessões realizadas nos últimos 14 dias sem evolução finalizada), "Ler o registro de", tarefas atrasadas, questionários respondidos ("Ver resultado"), aniversários ("Mandar parabéns"), contrato sem aceite antes da sessão ("Enviar contrato") e "Falta o CPF de" (sem ele, o recibo do Receita Saúde não sai).
- Financeiro: "Cobrar" um paciente em atraso ("Cobrar via Pix", "Enviar lembrete" sem chave Pix, ou "Cobrar tudo"), "Pagar" uma conta ("Paguei"), "Conferir se entrou" ("Recebi"), pagamento de convênio, impostos que vencem em 5 dias, recibos do Receita Saúde e lotes de convênio.
- "Quando você prefere mandar a confirmação das sessões?": "No dia da sessão", "Um dia antes" ou "Sessões da manhã um dia antes, as outras no dia" (sugerida). Depois vira uma linha com "Mudar".
- Quem é da equipe vê só as linhas das suas áreas.

# Agenda
Onde: /agenda (Semana), /agenda?aba=pedidos (Pedidos de horário), /agenda?aba=sugestoes (Sugestões). Uma sessão abre direto com /agenda?semana=AAAA-MM-DD&sessao=número da sessão, com o dia da sessão.
Para que serve: sessões, eventos e bloqueios, semana a semana; os pedidos da página; e ideias para a agenda render mais.

## Semana
- Setas mudam a semana; "Hoje" volta. No teclado, setas para os lados e T.
- Botões: "Melhores horários", "Novo evento", "Bloquear horário" e "Nova sessão". No celular, "Novo", e cada dia tem "Marcar".
- Clicar num horário livre abre o menu para marcar sessão, evento, bloqueio ou ver os melhores horários. Arrastar uma sessão para um horário livre abre "Remarcar" para confirmar.
- "Mostrar:" liga "Sessões", "Eventos" e "Financeiro" (contas, entradas e impostos na faixa "Dia todo", com os feriados).
- Legenda: Confirmada, A confirmar (tracejada), Em andamento, Realizada, Faltou ou desmarcada (riscada), Pessoal, Da clínica, Pedido de horário, Fora do horário ou bloqueado.
- "Melhores horários": "Para quem" (qualquer pessoa, paciente ou lista de espera) e "Como" ("Uma vez", "Toda semana", "A cada 15 dias"). Os cinco melhores acendem na grade com o motivo. A agenda pontua sem IA: ganha o horário colado a outra sessão, dentro da disponibilidade e no dia mais leve.

## Nova sessão
Abre por "Nova sessão", pelo clique na grade ou por "Marcar sessão" na ficha. As abas "Sessão", "Evento" e "Bloqueio" trocam sem perder o que foi escolhido.
- "Paciente" (busca por nome ou telefone, só em atendimento), "Horários sugeridos" (o horário de sempre e os melhores livres), "Dia", "Horário", "Duração" e "Repetir" ("Só esta sessão", "4 sessões", "8 sessões", "12 sessões", "26 sessões").
- A série segue a frequência do cadastro: Semanal, Quinzenal (a cada 2 semanas) ou Mensal (a cada 4 semanas, no mesmo dia da semana).
- A janela confere cada data: se a primeira data tem outra sessão, um bloqueio, um evento ou um pedido reservado, ela avisa e pede "Marcar mesmo assim"; datas seguintes ocupadas "ficam de fora"; feriados têm "Pular os feriados"; fora do horário de atendimento só avisa.
- Se o paciente já tem horário fixo, pergunta se é sessão extra ou mudança. "Mudar o horário fixo" move a série a partir daquela semana; as cobranças em aberto acompanham e a mensagem fica pronta.
- Botão "Marcar sessão" ou "Marcar 12 sessões" (o número acompanha). Data passada: "Registrar como realizada" (sem mensagem; a cobrança vence a partir de hoje).
- Ao marcar: cada sessão ganha uma cobrança. O paciente recebe "Sessão marcada" com o link da sala (ou o link para criar o acesso, se ainda não tem conta; ou o endereço, se é presencial). Sai sozinha pelo WhatsApp do Navid ou fica com "Enviar pelo WhatsApp" no aviso. Depois vêm o lembrete de 24 horas (pede confirmação) e o de 1 hora com o link (não há para presencial). Com o Google conectado, cada sessão ganha um Meet.

## Janela da sessão
Abre ao clicar numa sessão: situação, quem confirmou, sala de espera e cobrança (para quem vê o financeiro).
- "Entrar na sala" (ou "Voltar para a sala"); com Meet, "Abrir o Meet" e "Anotações da sessão". "Iniciar sem vídeo" para presencial ou telefone (abre a evolução).
- "Marcar como confirmada", "WhatsApp" (textos prontos: "Link desta sessão", "Convite para o app", "Boas-vindas", "Lembrete da sessão", "Mensagem livre"), "Remarcar" ("Novo dia", "Horário", botão "Remarcar" ou "Remarcar e avisar"), e depois do horário "Registrar falta" e "Registrar como realizada".
- "Desmarcar a sessão": "Quem desmarcou?" ("Eu" ou o paciente), "Desmarcar sessão" ou "Manter".
- Sessão encerrada, com falta ou desmarcada: "Marcar outra sessão" e "Desfazer a falta", "Desfazer o cancelamento" ou "Desfazer o registro".
- Rodapé: "Abrir prontuário" (ou "Abrir cadastro"). Quem só vê a agenda lê "Pelo seu acesso, a agenda é só para consulta."

## Desmarcar, faltar, remarcar e desfazer
- Desmarcar com "Eu": sem cobrança. A cobrança em aberto é cancelada; se estava paga, vira crédito. O aviso ao paciente fica pronto para o WhatsApp do psicólogo (também nas Pendências).
- Desmarcar com o paciente: vale a regra. Com menos tempo, continua cobrada, e "Não cobrar desta vez" perdoa. Com mais tempo, a cobrança é cancelada. O paciente também desmarca pelo app, com a mesma regra, e o psicólogo é avisado.
- Todo cancelamento de sessão futura oferece o horário à lista de espera, se a automação estiver ligada.
- Falta: a cobrança continua. O convênio não paga falta (veja Convênios).
- Desfazer: a falta sempre; o cancelamento enquanto a sessão não terminou (a cobrança volta); o "Registrar como realizada" feito à mão. Se a oferta à lista de espera já saiu, o aviso pede para avisar a pessoa.
- Remarcar ("Remarcar e avisar"): dá para mudar também a "Duração". Na semana, arraste a sessão para qualquer ponto do dia; por cima de outra sessão, de um bloqueio ou de um evento, pede "Remarcar mesmo assim". Volta para A confirmar, os lembretes saem de novo, a cobrança acompanha a data e "Sessão remarcada" fica pronta ou sai sozinha. Não dá para remarcar para o passado, nem uma sessão realizada, faltada ou desmarcada: marque uma nova.
- Excluir a sessão (em "Mais", na janela da sessão): "Tem certeza da exclusão?", com "Só esta" ou "Esta e as próximas" (mesmo dia da semana e horário). Some da agenda sem deixar registro. Não dá para excluir uma sessão com evolução, notas pessoais ou cobrança paga, informada ou enviada: a tela diz o motivo e a saída é desmarcar. Eventos também pedem confirmação para excluir.
- O paciente remarca sozinho pelo app se falta mais tempo que a regra, para um horário livre dentro da antecedência; o psicólogo é avisado.

## Evento e bloqueio na agenda
- "Novo evento": "Nome", "Tipo", "Dia todo", "Dia", "Das", "Até", "Repetir", "Ocupa o horário", local e notas. Botão "Salvar evento". Num evento que repete, salvar pergunta "Só este dia", "Este e os próximos" ou "Todos"; "Apagar" oferece "Só este dia", "Este e os próximos" ou "A série inteira".
- "Bloquear horário": botão "Bloquear". Clicar num bloqueio permite mudar ("Salvar") ou "Liberar horário" (confirma com "Liberar").
- Se já há sessões no período, o aviso diz quem e oferece "Ver sugestões".

## Pedidos de horário
Onde: /agenda?aba=pedidos
- Cada pedido: quem, o que pediu (primeira conversa, horário fixo, sessão extra, novo horário fixo), o horário e até quando fica reservado. Avisos como "O horário pedido já passou", "Não está mais livre" ou "A reserva de 72 horas venceu".
- "Marcar": pessoa nova vira paciente com a primeira sessão, ou a série se pediu horário fixo. Paciente ganha a sessão extra ou tem a série movida.
- Se disse que é paciente e o WhatsApp não bate com ninguém: "Escolha o paciente" ou "É uma pessoa nova: cadastrar".
- "Oferecer outros horários": mensagem com três horários livres para o WhatsApp do psicólogo. Conta como resposta.
- "Recusar": "Recusar e avisar no WhatsApp", "Só recusar" ou "Manter o pedido". O horário reservado fica livre.
- Depois de marcar: "Enviar pelo WhatsApp" e "Completar o cadastro". Sem horários na página: "Mostrar os horários na página".

## Sugestões
Onde: /agenda?aba=sugestoes
- Ocupação da semana, horários fixos livres e sugestões: conflitos, séries terminando ("Renovar todas"), pacientes sem próxima sessão, lista de espera que cabe num horário livre, intervalos vagos e dias acima do máximo. Ações "Remarcar", "Marcar", WhatsApp e "Dispensar" (some por 14 dias).
- "Encaixar alguém com horário fixo": "Quem", frequência, "Dias que pode" e "Período".
- "Como as sugestões são feitas": "Máximo de sessões por dia", "Uma pausa a cada", "Para contar como horário fixo, livre nas próximas" e "Não sugerir em feriados" (tira os feriados da página também). "Salvar".

## Como fazer: agenda
Marcar sessão recorrente:
1. Agenda, "Nova sessão" (ou "Marcar sessão" na ficha).
2. Escolha o paciente e um horário sugerido, ou "Dia" e "Horário".
3. Em "Repetir", escolha 4, 8, 12 ou 26 sessões. Para outra frequência, mude "Frequência" no Cadastro antes.
4. Confira as datas que ficam de fora e os feriados, e toque em "Marcar 12 sessões" (o número acompanha).
5. Se o aviso mostrar "Enviar pelo WhatsApp", mande a mensagem.

Remarcar:
1. Clique na sessão (ou arraste para o novo horário) e toque em "Remarcar".
2. Escolha um horário sugerido ou "Novo dia" e "Horário", e toque em "Remarcar". Mande o aviso se aparecer "Enviar pelo WhatsApp".
Para mudar o horário fixo de vez, marque em "Nova sessão" no horário novo e use "Mudar o horário fixo".

Desmarcar:
1. Clique na sessão, "Desmarcar a sessão".
2. Em "Quem desmarcou?", escolha "Eu" ou o paciente; se foi o paciente em cima da hora, decida "Não cobrar desta vez".
3. "Desmarcar sessão" e mande o aviso pelo WhatsApp.

Registrar falta:
1. Depois do horário, clique na sessão (ou no item "Registrar a sessão de" das Pendências).
2. "Registrar falta" e confirme. Errou? "Desfazer a falta".

Registrar sessão presencial ou por telefone: clique na sessão e toque em "Registrar como realizada" depois do horário (ou "Iniciar sem vídeo" na hora). Escreva a evolução na aba Prontuário.

Bloquear férias: "Bloquear horário", preencha os dias, as horas e o motivo, e "Bloquear". Se houver sessões no período, use "Ver sugestões" para remarcar.

Compromisso pessoal: "Novo evento", nome, tipo "Pessoal", dia e horas (ou "Dia todo"), "Repetir" se for o caso, "Ocupa o horário" ligado, e "Salvar evento".

# Sala de atendimento
Onde: a sala de cada sessão, sem caminho fixo. Abre pela agenda ("Entrar na sala"), pela Visão geral ("Abrir sala de atendimento"), pela ficha ou pelo aviso "na sala de espera" no topo.
Para que serve: a sessão por vídeo no navegador, sem instalar nada, com anotações, roteiro da abordagem e check-in do paciente ao lado.
- Antes: "Entrar e esperar" o paciente (o tempo começa quando ele chega), "Começar agora", "Começar a sessão", "Mandar o link para" o paciente e "Conferir câmera e microfone".
- Durante: "Sair da chamada" sai só da chamada (a sessão continua; "Entrar na chamada" volta). "Conexão instável, reconectando" quando a rede cai. "Abrir prontuário" abre em outra aba.
- "Anotações da sessão": só o psicólogo vê e, ao encerrar, viram a evolução. Uma parte com o título "Notas pessoais" fica fora da evolução, guardada cifrada, só para o psicólogo (a equipe nunca vê).
- Ao lado: "Chegou se sentindo" (check-in de 0 a 10), plano de segurança, "Perguntas do dia" e tarefas.
- Transcrição, se ligada e autorizada: "Transcrevendo", "Pausar a transcrição". O rascunho da evolução com IA oferece "Substituir as anotações", "Juntar às anotações" ou "Usar nas anotações".
- "Encerrar a sessão": a qualquer momento depois de começar, pergunta com "Encerrar sessão" ou "Continuar a sessão". Anotações vazias não impedem: a evolução pode ser escrita depois, no prontuário. A chamada termina para os dois e a sala mostra a sessão encerrada, com "Escrever a evolução" (ou "Ver evolução"), "Reabrir a sessão" e "Abrir outra sessão agora". O tempo que sobrou fica livre na agenda.
- "Abrir outra sessão agora" (na sala, e "Abrir a sala agora" na janela da sessão): uma sessão que começa neste minuto, com o mesmo paciente ou outro, e a sala abre. Se outra sessão está acontecendo, só avisa ("Abrir mesmo assim").
- A sala abre cedo, atrasada ou em outro dia: "Começar a sessão agora?" com "Começar agora"; o tempo passa a contar dali.
- Pelo Google Meet: "Abrir o Meet" e "Começar a sessão" (conta o tempo). O paciente pede para entrar e o psicólogo aceita no Meet. Anotações e roteiro ficam no Navid.
- Sessão desmarcada ou com falta: a sala não abre.

## Como fazer: reabrir uma sessão encerrada
1. Logo após encerrar, a sala mostra a sessão encerrada com "Reabrir a sessão".
2. Depois, na sala da sessão, "Reabrir a sessão" aparece até 3 horas após o encerramento.
3. As anotações voltam. Entre na chamada para continuar; o novo texto se junta à evolução ao encerrar de novo.
Depois de 3 horas, edite a evolução no Prontuário ou marque uma sessão nova.

# Pacientes
Onde: /pacientes (Em atendimento), /pacientes?aba=espera (Em espera), /pacientes?aba=alta (Alta), /pacientes?aba=todos (Todos). /pacientes?novo=1 abre o cadastro de paciente novo.
- Busca por nome, demanda, telefone ou CPF. Colunas "Paciente", "Próxima sessão", "Questionário", "Em atraso" e "Última" (clique para ordenar).
- Marcas: "Atenção" (aviso de risco), "Fora da trajetória", "Alta", "Com acesso", "Convidado", "Convite vencido", registros novos e tarefas atrasadas.
- "Novo paciente" (ou "Pôr na lista de espera" na aba Em espera).

## Novo paciente
- Três passos: "Pessoa e contato", "Endereço e apoio" e "Atendimento". Obrigatórios: nome completo, celular e CPF; o resto pode ficar para depois. Um CPF já cadastrado não entra.
- Menor de idade: "Responsável legal" e "CPF do responsável". No último passo: "Demanda inicial", "Frequência", "Valor por sessão (R$)", "Abordagem", Particular ou Convênio e online ou presencial.
- "Continuar", "Voltar", "Cadastrar agora". Fechar no meio guarda neste aparelho, e "Novo paciente" continua de onde parou.
- Ao cadastrar, a mensagem de boas-vindas fica pronta e a ficha abre com ela no WhatsApp. Com o envio automático do contrato ligado, o contrato vai junto.

## Como fazer: cadastrar paciente e enviar convite
1. Pacientes, "Novo paciente". Nome, celular e CPF, até "Cadastrar agora".
2. Envie a mensagem de boas-vindas que abre pronta.
3. Na ficha, "Convidar para o app".
4. "Enviar pelo WhatsApp" ou "Copiar link". O link é criado nessa hora, vale 7 dias e funciona uma vez.
5. O paciente cria a conta com e-mail e senha, depois responde o questionário inicial e aceita o contrato, se estiverem ligados.
Marcar sessão para quem ainda não tem conta também manda o link para criar o acesso.

# Ficha do paciente
Onde: /pacientes/{id} (Resumo) e /pacientes/{id}?aba= prontuario, formulacao, registros, medidas, tarefas, plano, documentos, financeiro ou cadastro.
- A equipe vê as abas clínicas só com acesso clínico a esse paciente; Financeiro com a permissão do financeiro; Cadastro com a de pacientes.
- Topo: marcas do que pede atenção ("em atraso", "Avisou que pagou: confirme o recebimento", "Confirme a presença de", "Menor sem responsável", "Contrato a aceitar", "Contrato não enviado", "Anamnese a preencher", "Ainda sem o app", "Alta").
- Botões: "Entrar na sala" (no dia), "WhatsApp", "Marcar sessão", "Convidar para o app" (ou "App do paciente" com a situação) e "Mais ações" ("Dar alta" ou "Retomar atendimento").

## Abas
- Resumo (/pacientes/{id}): avisos ("Marcar como resolvido") e "Avisos resolvidos nos últimos 30 dias" ("Reabrir"); "Próxima sessão", "Sessões realizadas", "Registros do paciente", "Em atraso"; questionário, plano, anamnese, sessões ("Escrever evolução") e mensagens preparadas ("Mandar agora").
- Prontuário (?aba=prontuario): uma evolução por sessão, que abre quando a sessão começa. Rascunho salvo enquanto digita, depois "Finalizar evolução". Finalizada pode ser editada ("Salvar alterações"), com a anterior no histórico. "Presença a registrar" pergunta "Como foi esta sessão?": "Realizada", "Faltou" ou "Desmarcada" (desmarcada cancela a cobrança). "Iniciar sessão", "Citar registro", "Registro avulso" (contato fora de sessão). "Gerar prontuário" ("Montar a partir das evoluções" ou "Escrever do zero", depois "Salvar e abrir"): vira um documento em Documentos.
- Formulação do caso (?aba=formulacao): campos do modelo da abordagem; o paciente não vê. "Salvar formulação".
- Registros (?aba=registros): diários, registros e humor que o paciente envia. Abrir a aba marca como lidos. O que ele guarda "só para mim" não aparece.
- Medidas (?aba=medidas): questionários e o gráfico do PHQ-9 ou GAD-7 (10 ou mais: moderada ou acima). "Perguntas do dia": perguntas próprias, até três ativas (escala de 0 a 10 ou escrita), com "Adicionar pergunta", "Pausar", "Ativar", "Ver respostas".
- Tarefas e questionários (?aba=tarefas): "Tarefa" ("Título", "Como fazer", "Prazo (opcional)", "Enviar para o app") ou "Questionário" (prontos ou "Criar questionário"; "Enviar questionário"). O paciente vê no app e o aviso fica pronto. Cada tarefa: "Marcar como feita", "Lembrar pelo WhatsApp".
- Plano de segurança (?aba=plano): "Salvar o plano". O paciente vê e completa no app.
- Documentos (?aba=documentos): veja abaixo.
- Financeiro (?aba=financeiro): as cobranças do paciente com as ações de Cobrança, "Registrar pacote" (um valor que quita várias sessões já marcadas: "Valor recebido (R$)", "Recebido em", "Como foi pago", "Sessões do pacote") e "Relatório para reembolso".
- Cadastro (?aba=cadastro): dados ("Nome social (se houver)", "Responsável (menor de idade) ou quem paga", endereço, emergência, Particular ou Convênio com carteirinha, online ou presencial, "Demanda", "Frequência", "Valor por sessão (R$)", "Questionário"), botão "Salvar cadastro". Mudar o valor atualiza as cobranças em aberto das sessões futuras no valor antigo. Também: "Anamnese", contrato ("Ver o contrato", "Enviar contrato para aceite", "Enviar de novo", "Enviar a versão nova"; ajuste só deste paciente com "Salvar ajuste"), aceite dos lembretes do WhatsApp ("Registrar o aceite", "Parar de enviar") e dados da alta.

## Documentos
- "Novo documento": Declaração, Atestado psicológico, Relatório psicológico, Relatório multiprofissional, Laudo psicológico, Parecer psicológico, Encaminhamento, Comprovante de pagamento e Carta, com modelos da Resolução CFP 06/2019 e "Como fazer este documento".
- "Gerar com a IA a partir do prontuário" ("Todo o acompanhamento" ou "Desde uma data"): o rascunho entra no editor; nada é emitido sem o psicólogo. "Salvar como meu modelo".
- "Este documento aparece no app de" o paciente; declaração e comprovante já vêm visíveis. Os outros ficam "Só você".
- "Emitir e abrir": papel timbrado, local, data, assinatura e CRP. Depois: "Baixar PDF" (o paciente também baixa os que vê no app), "Imprimir", "Baixar em Word", "Emitir nova versão" (a anterior fica anulada) e "Anular" ("Motivo da anulação").
- Quem da equipe tem a permissão de documentos administrativos emite só declaração e comprovante.

## Como fazer: dar alta
1. "Mais ações", "Dar alta".
2. Escreva a "Carta de alta (opcional)". Com app, o paciente vê; sem app, "Enviar pelo WhatsApp" ou "Copiar a carta".
3. Marque "Mandar uma mensagem em 3 meses perguntando como" ele está, se aceitou ser procurado. Sessões futuras são desmarcadas sem cobrança (opção marcada).
4. "Dar alta". Para voltar: "Retomar atendimento".

## Como fazer: emitir um documento
1. Aba Documentos, "Novo documento", escolha o tipo.
2. Escreva ou gere com a IA, e decida se aparece no app do paciente.
3. "Emitir e abrir" e "Baixar PDF" (ou "Imprimir"). Pela Íris: "faz uma declaração do fulano para o trabalho"; o cartão mostra a prévia e, depois do sim, o PDF fica na conversa.

# Lista de espera
Onde: /pacientes?aba=espera
- "Pôr na lista de espera": o cadastro de paciente novo, sem exigir CPF, com os dias e horários que a pessoa pode.
- Cada pessoa: posição, "Pela sua página", horário pedido, demanda, horários que pode e mensagem.
- Botões: "Conversar no WhatsApp" (ou "Responder no WhatsApp"), "Confirmar o horário" (se pediu um que ainda vale), "Marcar horário", "Começar sem horário" (vira paciente sem sessão), "Editar" e "Tirar da lista" (não dá para desfazer).
- "Marcar horário": "Dia", "Horário" e "Cadastrar e marcar a primeira sessão". A pessoa vira paciente com o cadastro preenchido. Depois, envie o convite.
- Paciente que pediu sessão extra ou novo horário fixo: "Responder em Pedidos de horário", nunca um segundo cadastro.

# Financeiro
Onde: /financeiro (Resumo, também /financeiro?aba=geral), ?aba=cobranca (Cobrança), ?aba=convenios (Convênios), ?aba=receita (Receita Saúde), ?aba=fluxo (Fluxo de caixa), ?aba=custos (Custos), ?aba=tributos (Impostos).
- Quem da equipe não tem "Custos, fluxo de caixa, tributos e gestão" vê só Resumo, Cobrança e Convênios.
- Sem chave Pix: "Falta a chave Pix da clínica." com "Cadastrar chave Pix". Sem ela, o paciente não vê o QR code.

## Resumo
- "Dia", "Semana" ou "Mês", com setas. Números: "Entrou no caixa", "Em aberto até hoje", "Saiu do caixa" e "Sobra do mês" (os mesmos do fluxo de caixa).
- "Entradas, saídas e saldo" ("Abrir o fluxo de caixa"), "De onde vem e para onde vai", "Cobrança" ("Cobrar via Pix", "Confirmar recebimento", "Ver cobrança") e "Próximas contas" ("Ver custos"). Aviso "Um paciente avisou que pagou." com "Conferir".

## Cobrança
Onde: /financeiro?aba=cobranca (atrasadas: /financeiro?aba=cobranca&filtro=atrasadas)
- Números: "Em aberto" (até hoje e próximos 7 dias), "Em atraso", "Recebido de sessões" e "Inadimplência" (atraso sobre o que venceu em 90 dias).
- "Avisaram que pagaram": "Confirmar recebimento" ou "Não encontrei". Só depois de confirmar entra no caixa e o comprovante sai. "Não encontrei" tira o aviso e o paciente vê no app que não foi confirmado.
- "Quem está devendo": "Cobrar tudo" junta tudo numa mensagem, com um Pix só, para o WhatsApp do psicólogo.
- Filtros "Em aberto", "Atrasadas", "Pagas", "Todas" e busca.
- Em aberto: "Cobrar via Pix" (ou "Cobrar de novo"), "Registrar recebimento" e, no menu, "Cancelar cobrança". Paga: "Enviar comprovante" e, no menu, "Desfazer recebimento". Cancelada: "Reabrir cobrança". Convênio que não paga: "Cobrar do paciente".
- "Registrar recebimento": "Como foi pago" (Pix, Dinheiro, Débito, Crédito, Transferência, Link de pagamento) e "Recebido em". Convênio: "Glosa (R$)" e "Motivo da glosa".
- Ao registrar: o comprovante fica pronto se a automação estiver ligada (sai por e-mail ou espera em Automações, Mensagens), a nota fiscal sai se estiver no automático, e o Pix automático pendente é cancelado. O comprovante não substitui o recibo do Receita Saúde.
- "Cobrar via Pix" precisa da chave Pix ou do Pix automático. Sai sozinha pelo WhatsApp do Navid ou abre o WhatsApp do psicólogo. Sem chave: "Cadastrar chave Pix" ou "Enviar só o lembrete" (pede que o paciente diga como prefere pagar).
- "Relatório para reembolso": paciente, "De", "Até", "Abrir relatório". Entram as sessões pagas, sem as de convênio.
- Com nota fiscal configurada: "Emitir nota" e "Cancelar nota".

## Convênios
Onde: /financeiro?aba=convenios
- "Novo convênio": "Nome", "Registro na ANS (opcional)", "CNPJ (opcional)", "Paga por sessão (R$)", "Paga em (dias)", "Retenção (%, opcional)" e "Atendo por este convênio". Escolha o convênio no cadastro do paciente: as sessões saem com o valor e o prazo do plano, sem Pix.
- "Faturamento" do mês: "A enviar" (marque as sessões e a guia), "Planilha do lote", "Marcar lote como enviado", "Enviadas, aguardando pagamento" e "Registrar pagamento do convênio" (com glosa).
- "Faltas e desmarcadas em cima da hora": o convênio não paga; "Cobrar do paciente" ou cancele. O XML do padrão TISS ainda não sai.

## Receita Saúde
Onde: /financeiro?aba=receita
- Desde 2025, quem atende como pessoa física emite no Receita Saúde um recibo por pagamento. É o que vale no Imposto de Renda do paciente.
- Lista dos pagamentos sem recibo, com "Copiar dados"; depois de emitir no app da Receita, marque "Emitido". Sem CPF, "falta o CPF".
- Vários de uma vez: "Baixar arquivo do mês para o Carnê-Leão Web", importar no e-CAC e "Já importei: marcar como emitido".
- A secretaria pode emitir por procuração no e-CAC, com o próprio acesso ao Navid. Nunca compartilhe a senha.

## Fluxo de caixa
Onde: /financeiro?aba=fluxo (lançando: ?aba=fluxo&novo=entrada ou &novo=saida)
- "Entrou no caixa", "Saiu do caixa", "A entrar", "A pagar", "Resultado previsto", "Saldo em caixa" e "Saldo previsto". "Informar saldo" diz quanto havia em caixa num dia.
- "Nova entrada": "De onde veio?" (Paciente, Convênio, Outra fonte), "Quem pagou" (Pessoa física ou Empresa), "Já recebi", "Registrar entrada". As sessões já viram cobrança sozinhas: use para o que ficou de fora.
- "Nova saída": "Que saída é essa?" (Conta da clínica, Imposto ou taxa, Retirada para mim, Outra saída), "Como se repete" (as mesmas opções de Custos), "Já está pago", "Dedutível no livro-caixa", "Registrar saída". Conta da clínica aparece também em Custos e na agenda.
- Clicar num lançamento: mudar ou apagar ("Só este" ou "Este e os próximos"). "Exportar" baixa a planilha.

## Custos
Onde: /financeiro?aba=custos
- As contas do mês, "Novo custo" e os meses. "Como se repete": "Todo dia", "Toda semana" (com os dias da semana, como toda sexta ou segunda e quinta), "A cada 15 dias", "Todo mês", "A cada 2 meses", "A cada 3 meses", "A cada 6 meses", "Uma vez por ano", "Outro intervalo" (a cada tantos dias, semanas ou meses), "Em parcelas", "Só uma vez", "Por sessão atendida" ou "% do que eu recebo". Os por dia e por semana pedem "Começa em"; os por mês, o dia do vencimento.
- Cada vez que um custo vence vira uma conta, que entra sozinha no fluxo de caixa e na agenda (faixa Financeiro, "Vence: ..."). Mudar ou apagar o custo muda também o fluxo e a agenda.
- A coluna "Paga" marca o pagamento; clicar numa conta ajusta só aquela conta (o valor, o dia; "Não houve neste dia/mês" tira só ela), como a conta de luz. Mudar o custo vale para as contas que ainda não foram pagas; mudar como se repete (outro dia da semana, outra frequência) vale a partir do dia escolhido, e as contas pagas ficam no histórico. "Parou de pagar?" encerra o custo; "Apagar o custo e todas as contas dele" apaga de vez. Cada conta aceita a foto do comprovante.
- Pela Íris: "inclui a diarista, 150 toda sexta", "aluguel de 1.500 todo mês dia 10", "a diarista agora é às segundas", "a luz de outubro veio 230", "não teve diarista nesta sexta", "apaga o custo da internet".

## Impostos
Onde: /financeiro?aba=tributos, com &secao=carne-leao (Carnê-Leão e livro-caixa), simulador (Simulador), calendario (Prazos de impostos), contador (Para o contador) e entenda (Entenda os tributos).
- Resumo: "Seu perfil fiscal" (pessoa física ou CNPJ e regime) com "Mudar". O perfil decide o resto: Receita Saúde para pessoa física, nota fiscal para CNPJ.
- Carnê-Leão: o ano mês a mês, com "Lançar o DARF no fluxo de caixa" e "Baixar CSV para o Carnê-Leão Web". Simulador: compara regimes. Para o contador: arquivos do período ("Baixar CSV") e a DMED. Tudo é estimativa: confirme com o contador.
- Simulador: em passos simples, com "Pelo CPF" e "Com empresa" lado a lado, uma frase com a resposta, barras por opção e o cálculo em "Ver o cálculo". Um "?" ao lado de cada campo de Impostos explica o campo e onde achar o número.
- CNPJ técnico (2027): "Entenda os tributos" explica o que é, o que não é, quem, quando e o que fazer agora, e um cartão em destaque no Resumo e nos Prazos mostra a receita dos últimos 12 meses ("Entender o CNPJ técnico"). Até novembro de 2026, nada muda: continue emitindo os recibos do Receita Saúde.

# Gestão
Onde: /gestao (para quem tem "Custos, fluxo de caixa, tributos e gestão")
- Metas: "Meta de receita por mês" e "Limite de sessões por semana", "Salvar metas".
- "Período" de 3, 6 ou 12 meses: recebido, custos, sessões menos custos, valor médio e custo por sessão, sessões, faltas, agenda ocupada e pacientes ativos, com gráficos e "Quando você atende".
- Listas: "Sem sessão há 30 dias", "Cadastrados sem primeira sessão" ("marcar a primeira") e "Faltaram 2 vezes ou mais".

# Automações e Mensagens
Onde: /automacoes (Regras, também ?aba=regras), /automacoes?aba=mensagens (Mensagens), /automacoes?aba=registro (Registro de atividade).
- Regras: cada uma com chave liga e desliga, mensagens preparadas em 30 dias e "Ver a mensagem" ("Editar o texto em Configurações"). Desligar mostra "Desfazer" e para de preparar as mensagens.
- As regras: "Lembrete antes da sessão" (24 horas e 1 hora antes), "Aviso de piora" (PHQ-9 ou GAD-7 subiu 4 pontos, ou humor 3 ou menos; o item 9 do PHQ-9 avisa sempre), "Questionário a cada 4 semanas", "Cobrança de atraso" (3 dias após o vencimento, com o Pix), "Comprovante de pagamento", "Lista de espera", "Mensagem para quem está sem sessão" (21 dias sem sessão e nada marcado), "Melhora abaixo do esperado" (6 semanas com queda menor que 20%), "Resposta a quem pede horário", "Contato depois da alta" (3 meses, só quem aceitou) e "Lembrete do Receita Saúde". O questionário mensal e a mensagem para quem está sem sessão valem só nas abordagens que usam.
- Mensagens: tudo o que foi preparado. Filtros "Todas", "Para enviar", "Enviadas", canal e busca. Situação "Pendente", "Enviada por você", "Enviada por e-mail", "E-mail não saiu", "Sem e-mail no cadastro" ou "Vencida" (a sessão passou ou foi desmarcada, ou o pagamento chegou). Botões "Enviar pelo WhatsApp" (abre o WhatsApp e marca enviada), "Copiar texto" e "Marcar como enviada".
- Registro de atividade: "Tudo o que aconteceu", só para quem tem acesso clínico a todos os pacientes.

## Como fazer: mensagens e automações
Ligar ou desligar uma automação: Automações, Regras, use a chave ao lado da regra ("Desfazer" se foi sem querer).

Editar o texto de uma mensagem automática:
1. Configurações, Textos das mensagens (ou em Regras, "Ver a mensagem", "Editar o texto em Configurações").
2. Abra a mensagem em "As mensagens da clínica" e escreva. "Pôr no texto:" insere etiquetas como Nome do paciente. "Marina recebe:" mostra o resultado.
3. "Salvar mensagens". "Voltar ao texto padrão" desfaz.
Os textos do WhatsApp do Navid são aprovados pelo WhatsApp e não mudam: muda o que sai pelo WhatsApp ou e-mail do psicólogo.

# Divulgação
Onde: /divulgacao (Posts, também ?aba=posts), ?aba=bio (Link na bio), ?aba=cartao (Cartão e QR code), ?aba=google (No Google), ?aba=calendario (Datas de saúde mental).
- Posts: "Modelo", "Formato", "Fundo", textos e "Legenda"; "Usar os horários livres da agenda"; baixar as imagens ou "Compartilhar no celular"; "Copiar legenda". O Navid confere as palavras pelo Código de Ética. Artigos publicados viram modelos de post.
- Link na bio: a página para o Instagram. "Estou com horários para novos pacientes", "Mostrar os horários livres", "Mostrar um botão do WhatsApp da clínica", "Seu Instagram", "Como você assina", "Salvar"; "Copiar" o link. Quem escolhe horário vai para Pedidos de horário; quem deixa contato, para a lista de espera.
- Cartão e QR code: "Cartão de visita" ("Imprimir dez cartões", "Baixar para a gráfica"), "Cartão digital" e "Baixar QR".
- No Google: "Título do resultado", "Resumo", "Onde você atende" e dicas.
- Datas de saúde mental: "Criar o post" e "Escrever artigo".

# Meu site e Artigos
Onde: /site (Site), /site?aba=artigos (Artigos). O assistente abre num passo com /site?passo= sobre, formacao, publico, onde, visual ou jeito.
- Assistente opcional em 6 passos: "Sobre você", "Formação", "Quem você atende", "Como e onde" (online, presencial ou os dois, endereço), "Visual do site" e "Do seu jeito". "Continuar" ou "Pular este passo". No fim, "Montar meu site" ou "Montar meu site com IA" (1 pedido de IA).
- Editor: "Seções" (ligar, desligar, ordem), "Pedir à IA para reescrever", "Ver prévia", "Mudar o visual da capa e do site" e "Regras do CFP para a divulgação".
- "Publicar o site" ou "Publicar as mudanças"; com avisos do CFP, "Publicar mesmo assim" ou "Corrigir". "Tirar do ar". O site publicado fica no endereço da página da clínica.
- Artigos: "Escrever do zero" ou "Escrever com IA", "Ideias para escrever", "Revisar com IA", "Salvar no site", "Publicar"; publicado: "Ver no site", "Copiar o link", "Virar post", "Tirar do ar".

## Como fazer: publicar o site
1. Meu site: responda os passos (pode pular).
2. "Montar meu site" ou "Montar meu site com IA".
3. Revise as seções, a prévia e os avisos do CFP.
4. "Publicar o site". Depois de mudar algo, "Publicar as mudanças".

# Importar dados
Onde: /importar (só o psicólogo responsável)
- Traga pacientes, agenda e finanças de outro sistema: planilhas, exportações, PDFs, fotos da agenda de papel, contatos e calendários ("Escolher arquivos", "Tirar foto"). Há modelos de planilha.
- "Usar IA para entender colunas confusas, fotos e PDFs": a IA vê títulos e linhas mascaradas; fotos e PDFs ela lê inteiros. A primeira importação com IA é grátis.
- Conferir: "Vão entrar", "Completam cadastros" (só o vazio), "Já estavam aqui" e "Ficam de fora". "Importar" coloca tudo de uma vez.
- Depois: "Desfazer esta importação" (por 30 dias), "Importar mais arquivos" e "Importações anteriores".

# Configurações
Onde: /configuracoes, abas em Perfil e marca, Atendimento, Financeiro, e Conta e acesso. Cada aba tem o seu botão de salvar; com mudanças, aparece "Alterações não salvas" e "Descartar".
- Quem é da equipe abre: Aparência, Layout e Personalizar com IA com a permissão do site; Textos das mensagens com a de mensagens; Sessões e horários, Questionário inicial, Contrato e Pagamentos com a de configurações; e sempre Segurança.

## Perfil e marca
- Perfil profissional (/configuracoes ou ?aba=consultorio): "Nome profissional", "CRP" (como 06/123456), "Abordagens" ("Mudar"), "E-mail profissional", "WhatsApp da clínica". "Salvar".
- Aparência (?aba=aparencia): "Nome da clínica", "Ícone da clínica" ("Enviar foto", "Enviar logo"), "Sua foto", "Cores" ("Cor de destaque", "Cor do menu"), "Apresentação", "Mensagem de boas-vindas". "Salvar aparência", "Voltar às cores do Navid". Ao lado, o link da página ("Copiar link").
- Layout (?aba=layout): "Letra dos títulos", "Cantos", "Espaçamento", "Menu lateral", "Página da clínica", "Tema para o paciente". "Salvar layout".
- Link da página (?aba=endereco): "Novo endereço" e "Trocar endereço"; o antigo continua levando ao novo. "Domínio próprio": "Pedir para a equipe do Navid".
- Personalizar com IA (?aba=personalizar): prints, logo, fotos e site antigo; a IA propõe cores, letras, capa e textos com prévia. "Aplicar à clínica", "Ajustar", "Versões". "Profissionais na página" mostra pessoas na página, sem dar acesso ao Navid.

## Atendimento
- Sessões e horários (?aba=atendimento): "Valor padrão da sessão (R$)", "Duração da sessão (minutos)", "Cancelamento sem cobrança até", "Antecedência para marcar e remarcar", "Dias de atendimento", "Primeira sessão às", "Última termina às", "Intervalo para almoço". "Salvar". Também "Sala da sessão" ("Sala do Navid" ou "Google Meet", com link fixo ou "Conectar o Google") e, só para o psicólogo, "Ver a agenda no Google Agenda ou no celular" ("Criar o link"; lá só se vê, marcar continua no Navid; quem tiver o link vê os horários).
- Abordagens (?aba=abordagens): TCC, Psicanálise, Centrada na Pessoa, Sistêmica, Gestalt, ACT e DBT, Junguiana, Análise do Comportamento (behaviorismo radical de Skinner), Sócio-Histórica. A principal ("Tornar principal") vai para os pacientes novos. Muda modelos de evolução e formulação, roteiro da sala, tarefas, registros do app e se há humor e questionários. "Salvar abordagens".
- Questionário inicial (?aba=questionario): "Enviar o questionário inicial aos pacientes", perguntas, "Adicionar pergunta", "Salvar perguntas", "Voltar ao padrão do Navid".
- Contrato (?aba=contrato): "Enviar o contrato automaticamente ao cadastrar o paciente", campos de "Para completar o contrato", o texto do modelo ("Salvar o modelo", "Voltar ao modelo do Navid"), "Já tem um contrato seu?" (importar com IA) e "Enviar para todos os pacientes que ainda não aceitaram". Quem aceitou fica com a versão aceita.
- Transcrição (?aba=transcricao): texto sem áudio, cifrado. Precisa do aceite do psicólogo ("Ligar a transcrição") e da autorização de cada paciente (no app, ou "Registrar termo assinado"). "No navegador" ou "No servidor", "Rascunho da evolução com IA", "Por quanto tempo guardar".
- Textos das mensagens (?aba=mensagens): "Lembretes automáticos no WhatsApp" (liga o WhatsApp do Navid, quando o servidor tem), "Quando mandar a confirmação das sessões" (muda na hora) e "As mensagens da clínica" (Convite para criar o acesso, Boas-vindas, Contrato para aceitar, Sessão marcada, Lembrete da sua sessão, Sua sessão começa em 1 hora, Nova tarefa, Novo questionário, Questionário do mês, Pagamento em aberto, Comprovante de pagamento, Abriu um horário, Como você está?, Recebi o seu contato, Notícias depois da alta). "Salvar mensagens".

## Financeiro
- Pagamentos (?aba=pagamentos): "Chave Pix", "Cidade", "Código de teste" (cole no app do banco para conferir). "Salvar". Trocar a chave atualiza as cobranças que ainda não saíram; se alguém da equipe troca, o psicólogo é avisado. "Receber pelo Asaas (o Pix se confirma sozinho)" (só o psicólogo): "Chave de API do Asaas", "Conectar"; cada cobrança ganha um Pix próprio e o pagamento se confirma sozinho.
- Nota fiscal (?aba=nota-fiscal): NFS-e para quem atende com CNPJ, pela Focus NFe. Quem atende pelo CPF usa o Receita Saúde. "Em breve" quando o servidor ainda não emite.
- Plano (?aba=plano): só aparece quando a clínica paga o plano. Plano Básico pelo Pix: escolha os meses, "Copiar código" e "Já paguei"; a equipe confirma em até 1 dia útil. Sem pagamento após o mês grátis, a área do psicólogo pausa, os pacientes continuam entrando e nada se perde.
- Uso da IA (?aba=ia): cada parte da IA (Personalização, Site, Artigos, Rascunho da evolução, Importação de dados, Importar contrato, Documentos, Secretária) tem pedidos grátis; cada mensagem para a secretária conta um. "Comprar pedidos" pelo Pix, liberados em até 1 dia útil, sem vencer. Na fase de testes não há compra.

## Conta e acesso
- Equipe e acessos (?aba=equipe): veja Equipe e permissões.
- Segurança (?aba=seguranca; para a equipe, Minha conta): "Entrar em duas etapas", "Aparelhos e sessões", "Avisos neste aparelho", "Trocar a senha" e o checklist "CFP e LGPD".
- Dados (?aba=dados): dados num arquivo só da clínica, em disco criptografado em São Paulo, com cópias diárias. "Baixar todos os dados da clínica (ZIP)": planilhas e o prontuário de cada paciente (guarde em lugar protegido). "Apagar todos os dados clínicos": pede APAGAR, senha e código; não dá para desfazer, e o prontuário deve ser guardado por 5 anos.

## Como fazer: configurações comuns
Mudar a chave Pix: Configurações, Pagamentos, escreva a nova "Chave Pix", confira com o "Código de teste" e "Salvar".

Mudar valor ou duração: Configurações, Sessões e horários, mude "Valor padrão da sessão (R$)" ou "Duração da sessão (minutos)" e "Salvar". O valor padrão vale para pacientes novos; para quem já existe, mude "Valor por sessão (R$)" no Cadastro dele e "Salvar cadastro". A duração vale para as próximas sessões marcadas.

Mudar a regra de cancelamento: Configurações, Sessões e horários, "Cancelamento sem cobrança até", "Salvar". Para quem já aceitou o contrato, envie a versão nova em Configurações, Contrato.

Mudar os horários de atendimento: Configurações, Sessões e horários, "Dias de atendimento", "Primeira sessão às", "Última termina às" e "Intervalo para almoço", "Salvar". Sessões já marcadas não mudam.

Exportar os dados: Configurações, Dados, "Baixar todos os dados da clínica (ZIP)". Outros arquivos: "Exportar" no fluxo de caixa e "Baixar CSV" em Impostos, Para o contador.

Configurar a nota fiscal:
1. Financeiro, Impostos, "Seu perfil fiscal", "Mudar": atender com CNPJ.
2. Configurações, Nota fiscal: preencha os dados da empresa ("Buscar pelo CEP" ajuda) e "Salvar dados da empresa".
3. Envie o "Certificado digital A1" (.pfx ou .p12) e a senha.
4. Comece com notas de teste; quando sair certa, "Que valem (produção)".
5. Ligue "Emitir sozinha ao registrar o pagamento", ou emita em Cobrança com "Emitir nota".

# Equipe e permissões
Onde: /configuracoes?aba=equipe (só o psicólogo responsável)
- Funções: Recepcionista, Secretário(a), Assistente administrativo(a), Estagiário(a) de psicologia, Auxiliar financeiro(a) e Outro(a). As permissões começam pelas da função e podem ser ajustadas.
- Permissões: Agenda ("Ver a agenda", "Marcar, remarcar e desmarcar sessões", "Confirmar sessões e mandar mensagens pelo WhatsApp"); Pacientes ("Ver contato e cadastro administrativo", nunca o prontuário; "Cadastrar e editar o cadastro", com o convite); "Ver e responder a lista de espera e os pedidos do site"; Financeiro ("Ver cobranças e recebimentos", "Registrar pagamentos e enviar cobranças", "Custos, fluxo de caixa, tributos e gestão"); "Declaração de comparecimento e comprovante de pagamento"; "Ver as mensagens enviadas e mudar textos e automações"; "Editar o site, os artigos, os posts e a aparência"; "Mudar horários, valores, contrato e Pix". Fazer algo exige também a permissão de ver.
- A equipe, o plano e os dados ficam só com o psicólogo.
- Acesso clínico nunca vem com a função: "Desligado", "Só alguns pacientes" ou "Todos os pacientes". Abre prontuário, evoluções, anotações, transcrições, anamnese, formulação, questionários, registros, documentos clínicos, plano de segurança e tarefas. Pelo Código de Ética, o psicólogo responde pelo uso: libere só a quem precisa, como estagiário sob supervisão.
- Situações: "Ativo", "Convite pendente", "Precisa de um link novo", "Desativado". "Gerenciar": função e permissões ("Salvar", "Voltar ao padrão da função"), acesso clínico, "Gerar link novo", "Reenviar convite" ou "Link para senha nova", "Sair de todos os aparelhos", "Desativar", "Reativar" e "Remover".
- Cada pessoa aceita o termo de confidencialidade antes de usar. "Histórico de acessos e alterações" mostra entradas, dados clínicos abertos e mudanças, mesmo depois que a pessoa sai.

## Como fazer: convidar alguém da equipe
1. Configurações, Equipe e acessos, "Convidar pessoa".
2. "Nome", "E-mail" (não pode ser de outra conta nem de paciente), "Função" e "Celular (opcional)".
3. Ajuste "O que essa pessoa pode fazer" e toque em "Criar convite".
4. "Copiar mensagem" ou "Abrir no WhatsApp". O link funciona uma vez e vale 7 dias. A pessoa lê o termo e cria a senha.
5. Acesso clínico: "Gerenciar", "Só alguns pacientes" ou "Todos os pacientes", confirme "Liberar acesso clínico" e "Salvar".

# Segurança e conta
- Entrar: e-mail e senha. Num aparelho novo, pede o código do aplicativo autenticador ou um código de 6 números por e-mail (e celular, quando há), válido por 15 minutos. "Confiar neste aparelho por 30 dias" evita o código; não marque em computador compartilhado. "Esqueci a senha" manda um código para o e-mail.
- "Aparelhos e sessões": "Sair" de um aparelho ou "Sair de todos os outros aparelhos"; "Últimas entradas" mostra senhas erradas também.
- "Trocar a senha": os outros aparelhos saem.
- "Avisos neste aparelho": "Ativar avisos neste aparelho", "Enviar um aviso de teste". No iPhone, só com o Navid na Tela de Início e iOS 16.4 ou mais novo.
- Perdeu o celular e os códigos: o psicólogo fala com a equipe do Navid; quem é da equipe pede ao psicólogo.

## Como fazer: ativar a autenticação em dois fatores
1. Configurações, Segurança (para a equipe, Minha conta).
2. "Ligar o aplicativo autenticador", "Sua senha", "Continuar".
3. Instale um autenticador (Google Authenticator, Microsoft Authenticator, 1Password ou Bitwarden).
4. "Abrir no aplicativo autenticador", ou leia o QR code ("Está em outro aparelho? Mostrar o QR code"), ou copie a chave.
5. Digite o código de 6 números em "Código do aplicativo" e "Ligar".
6. Guarde os códigos de recuperação ("Copiar" ou "Baixar arquivo") fora do celular e "Concluir". Eles não aparecem de novo.
Depois: "Gerar códigos de recuperação novos", "Trocar de celular" ou "Desligar".

# O que o paciente vê
O paciente usa o app no celular ou no computador e entra pela página da clínica ("Já sou paciente, entrar"). O psicólogo não abre essas telas: num endereço do paciente, volta para a Visão geral. Os caminhos servem para explicar ao paciente.
- Início (/paciente): "Sua próxima sessão" (por vídeo, pelo Google Meet ou no consultório, com o endereço), com "Confirmar presença", "Remarcar" (só com mais tempo que a regra; senão, falar com o psicólogo pelo "WhatsApp da clínica"), "Desmarcar" (diz se vai ser cobrada; "Desmarcar sessão" ou "Manter a sessão"), e, no dia, "Preparar a sessão" (antes de a sala abrir), "Ir para a sessão" ou "Entrar pelo Google Meet". Presencial: "Hoje é por vídeo? Entrar na sala". Também o check-in 24 horas antes, "Como você está agora?" (humor de 0 a 10), "Para você responder" (contrato "Ler e aceitar" e "Questionário inicial"), a autorização da transcrição ("Autorizo a transcrição", "Retirar a autorização") e "Se precisar de ajuda agora" (CVV 188, SAMU 192).
- Registros (/paciente/registros): diários e registros da abordagem; "Guardar só para mim" ou enviar ao psicólogo (enviado, não se apaga).
- Tarefas (/paciente/tarefas) e Questionários (/paciente/questionarios): "Marcar como feita", "Preencher o registro", "Enviar respostas".
- Pagamentos (/paciente/pagamentos, "Pagar" no celular): o Pix (QR code e copia e cola) e "Avisar que paguei" ("Sim, já paguei"), que avisa o psicólogo; "Desfazer o aviso". Com o Pix automático, confirma sozinho. Em "Pagos", o "Comprovante".
- Plano de segurança (/paciente/plano) e Documentos (/paciente/documentos): só quando existem.
- Minha conta (/paciente/conta): "Seus dados" (correções com a clínica), "Lembretes no WhatsApp", "Receber avisos no celular", "Trocar a senha", "Sair da conta".
- "Sair", no topo de todas as telas do app do paciente, encerra a sessão e volta para a entrada da clínica.

## A sessão por vídeo do paciente
Caminho do paciente: /paciente/sessao/ e o número da sessão, também pelo link das mensagens.
- A sala de espera abre 10 minutos antes; antes disso, "Testar câmera e microfone".
- "Entrar na sala de espera" faz aparecer o aviso "na sala de espera" para o psicólogo. "Sair da sala de espera".
- O navegador pede câmera e microfone: o paciente toca em "Permitir". Sem microfone, pergunta "Entrar sem microfone?".
- Na chamada, "Sair da chamada". Com transcrição: "Esta sessão está sendo transcrita em texto" e "Parar" ("Parar só nesta sessão" ou "Retirar a autorização"). Nada é gravado em áudio.
- Pelo Meet: "Entrar pelo Google Meet", escrever o nome e "Pedir para participar".

## Página pública da clínica
- Fica em /c/ mais o endereço da clínica (Configurações, Link da página) ou no domínio próprio. Com o site publicado, mostra o site.
- O visitante escolhe um horário livre (vira pedido de horário) ou deixa "Seu nome", "WhatsApp, com DDD" e "Dias e horários que servem (opcional)" (entra na lista de espera). Também "Conversar no WhatsApp", "Salvar o contato no celular" e "Já sou paciente, entrar".

# Wiki das abordagens
Onde: /abordagens/humanista. Textos para o psicólogo sobre as abordagens (o que é, história, sessão, pesquisa). Hoje há o da Abordagem Centrada na Pessoa, com o link em Configurações, Abordagens.

# Íris, a secretária
Onde: o botão "Íris, Secretária" no canto de todas as telas da clínica (no celular, acima da barra de baixo). Não aparece na sala de vídeo.
- Conversa por texto ou pelo microfone; quando a pessoa fala, ela responde em voz alta (o alto-falante no topo silencia).
- Consulta agenda, pacientes, cadastros, horários livres, cobranças, pendências, lista de espera e configurações, e explica qualquer tela e os impostos.
- Perguntas de todo dia ("O que eu tenho hoje?", "Quem está em atraso?", "O que falta fazer hoje?") são respondidas na hora, sem gastar pedido de IA.
- Faz o que o psicólogo faria nas telas, sempre por um cartão "Confira antes de eu fazer": nada muda até tocar em "Aprovar" ou responder "sim", "pode" ou "aprova" (escrito ou falado); "não" ou "Não fazer" recusa. Dá para aprovar só algumas mudanças. Um cartão vale por 30 minutos e é conferido de novo na hora de aprovar.
- Pedido com etapas (cadastrar e já marcar a sessão, por exemplo): depois do sim na primeira, ela segue sozinha com a próxima e mostra o novo cartão.
- Documentos (declaração, atestado, comprovante, relatório ditado...): o cartão mostra a prévia do texto ("Ver a prévia"); depois do sim, o documento é emitido e o PDF aparece na conversa ("Baixar PDF", "Abrir documento"). "Me manda o atestado da Ana" manda de novo o PDF do último emitido.
- Evolução ditada: ela escreve a evolução da sessão com o texto que o psicólogo falou, finalizada ou como rascunho, e finaliza um rascunho quando pedirem. Não acrescenta nada ao que foi ditado.
- Mensagens da lista de pendências (sessão marcada, cobrança, lembrete): ela mostra o botão "Enviar no WhatsApp"; ao abrir, a mensagem sai das pendências.
- Arquivos: o clipe ao lado do campo (ou colar uma imagem, ou arrastar o arquivo para a conversa) manda fotos, documentos escaneados, PDFs (até 20 páginas), planilhas (XLSX, ODS, CSV), Word (DOCX) e textos. Até 5 arquivos por mensagem, 10 MB cada (12 MB juntos); as fotos são reduzidas antes de enviar. Ela lê e faz o pedido: ficha vira cadastro, comprovante vira pagamento, conta vira custo, lista vira cadastros ou importação, contrato vira o modelo de contrato, foto vira a foto ou o logo do perfil. Os arquivos ficam guardados com criptografia, só para quem enviou, por até 30 dias; "Conversa nova" apaga na hora.
- Enquanto trabalha, mostra o que está fazendo ("Olhando a agenda", "Preparando o cartão"). Quando a tarefa usa outra IA do Navid (montar o site, escrever um artigo, proposta de aparência, converter um contrato), avisa que está esperando ela terminar (até um minuto).
- Repara no que pode passar despercebido: conflitos na agenda, sessões em feriado, paciente com sessão próxima sem WhatsApp válido, chave Pix faltando, pacientes sem próxima sessão e as pendências importantes do dia. O número no botão mostra quantas coisas novas ela notou; ao abrir, cada uma tem um botão para ela já resolver, e "Agora não" tira da lista até o dia seguinte.
- Quem é da equipe só consegue o que o próprio acesso permite. Cada pessoa tem a sua conversa; "Conversa nova" começa outra.
- Cada mensagem conta um pedido de IA (Configurações, Uso da IA); um "sim" ou "não" a um cartão e as perguntas de todo dia não contam (o passo seguinte que ela faz sozinha conta). Fica desligada no modo dados no Brasil.
"""

# The screens the secretary may link to: a path (with ?aba=/?passo= when it opens a tab) and its label. A patient's
# tabs carry {id}, the patient's number. The patient's own screens are left out: the psychologist never opens them.
TELAS: dict[str, str] = {
    # medicina do trabalho
    "/empresas": "Empresas clientes", "/empresas/{id}": "Ficha da empresa", "/empresas/{id}?aba=estrutura": "Setores, funções e riscos da empresa",
    "/empresas/{id}?aba=pcmso": "PCMSO da empresa", "/empresas/{id}?aba=portal": "Portal da empresa", "/empresas/{id}?aba=contrato": "Contrato da empresa",
    "/colaboradores": "Colaboradores das empresas", "/colaboradores?situacao=vencido": "Colaboradores com exame vencido", "/colaboradores/{id}": "Prontuário do colaborador",
    "/atendimentos": "Atendimentos: fila do dia e agenda", "/atendimentos?aba=pedidos": "Pedidos de exame das empresas", "/atendimentos/{id}": "Ficha do atendimento",
    "/sst": "SST: PGR, PCMSO e documentos", "/sst?aba=pgr": "PGR", "/sst?aba=cat": "CAT", "/esocial": "eSocial", "/guia": "Guia de medicina do trabalho",
    "/financeiro?aba=faturamento": "Faturas das empresas", "/importar": "Importar colaboradores e empresas",
    "/": "Visão geral",
    # agenda
    "/agenda": "Agenda, Semana",
    "/agenda?aba=pedidos": "Agenda, Pedidos de horário",
    "/agenda?aba=sugestoes": "Agenda, Sugestões",
    # patients
    "/pacientes": "Pacientes, Em atendimento",
    "/pacientes?aba=espera": "Pacientes, Lista de espera",
    "/pacientes?aba=alta": "Pacientes, Alta",
    "/pacientes?aba=todos": "Pacientes, Todos",
    "/pacientes?novo=1": "Pacientes, Novo paciente",
    "/pacientes/{id}": "Ficha do paciente, Resumo",
    "/pacientes/{id}?aba=resumo": "Ficha do paciente, Resumo",
    "/pacientes/{id}?aba=prontuario": "Ficha do paciente, Prontuário",
    "/pacientes/{id}?aba=formulacao": "Ficha do paciente, Formulação do caso",
    "/pacientes/{id}?aba=registros": "Ficha do paciente, Registros",
    "/pacientes/{id}?aba=medidas": "Ficha do paciente, Medidas",
    "/pacientes/{id}?aba=tarefas": "Ficha do paciente, Tarefas e questionários",
    "/pacientes/{id}?aba=plano": "Ficha do paciente, Plano de segurança",
    "/pacientes/{id}?aba=documentos": "Ficha do paciente, Documentos",
    "/pacientes/{id}?aba=financeiro": "Ficha do paciente, Financeiro",
    "/pacientes/{id}?aba=cadastro": "Ficha do paciente, Cadastro",
    "/sala/{id}": "Sala de atendimento",  # {id}: the session's number (ver_agenda), not the patient's
    # money
    "/financeiro": "Financeiro, Resumo",
    "/financeiro?aba=geral": "Financeiro, Resumo",
    "/financeiro?aba=cobranca": "Financeiro, Cobrança",
    "/financeiro?aba=cobranca&filtro=atrasadas": "Financeiro, Cobranças atrasadas",
    "/financeiro?aba=convenios": "Financeiro, Convênios",
    "/financeiro?aba=receita": "Financeiro, Receita Saúde",
    "/financeiro?aba=fluxo": "Financeiro, Fluxo de caixa",
    "/financeiro?aba=fluxo&novo=entrada": "Financeiro, Nova entrada",
    "/financeiro?aba=fluxo&novo=saida": "Financeiro, Nova saída",
    "/financeiro?aba=custos": "Financeiro, Custos",
    "/financeiro?aba=tributos": "Financeiro, Impostos",
    "/financeiro?aba=tributos&secao=carne-leao": "Impostos, Carnê-Leão e livro-caixa",
    "/financeiro?aba=tributos&secao=simulador": "Impostos, Simulador",
    "/financeiro?aba=tributos&secao=calendario": "Impostos, Prazos de impostos",
    "/financeiro?aba=tributos&secao=contador": "Impostos, Para o contador",
    "/financeiro?aba=tributos&secao=entenda": "Impostos, Entenda os tributos",
    "/gestao": "Gestão",
    # automations
    "/automacoes": "Automações, Regras",
    "/automacoes?aba=regras": "Automações, Regras",
    "/automacoes?aba=mensagens": "Automações, Mensagens",
    "/automacoes?aba=registro": "Automações, Registro de atividade",
    # divulgação and the site
    "/divulgacao": "Divulgação, Posts",
    "/divulgacao?aba=posts": "Divulgação, Posts",
    "/divulgacao?aba=bio": "Divulgação, Link na bio",
    "/divulgacao?aba=cartao": "Divulgação, Cartão e QR code",
    "/divulgacao?aba=google": "Divulgação, No Google",
    "/divulgacao?aba=calendario": "Divulgação, Datas de saúde mental",
    "/site": "Meu site",
    "/site?aba=artigos": "Meu site, Artigos",
    "/site?passo=sobre": "Meu site, Sobre você",
    "/site?passo=formacao": "Meu site, Formação",
    "/site?passo=publico": "Meu site, Quem você atende",
    "/site?passo=onde": "Meu site, Como e onde",
    "/site?passo=visual": "Meu site, Visual do site",
    "/site?passo=jeito": "Meu site, Do seu jeito",
    "/importar": "Importar dados",
    # settings
    "/configuracoes": "Configurações, Perfil profissional",
    "/configuracoes?aba=consultorio": "Configurações, Perfil profissional",
    "/configuracoes?aba=aparencia": "Configurações, Aparência",
    "/configuracoes?aba=layout": "Configurações, Layout",
    "/configuracoes?aba=endereco": "Configurações, Link da página",
    "/configuracoes?aba=personalizar": "Configurações, Personalizar com IA",
    "/configuracoes?aba=atendimento": "Configurações, Sessões e horários",
    "/configuracoes?aba=abordagens": "Configurações, Abordagens",
    "/configuracoes?aba=questionario": "Configurações, Questionário inicial",
    "/configuracoes?aba=contrato": "Configurações, Contrato",
    "/configuracoes?aba=transcricao": "Configurações, Transcrição",
    "/configuracoes?aba=mensagens": "Configurações, Textos das mensagens",
    "/configuracoes?aba=pagamentos": "Configurações, Pagamentos",
    "/configuracoes?aba=nota-fiscal": "Configurações, Nota fiscal",
    "/configuracoes?aba=plano": "Configurações, Plano",
    "/configuracoes?aba=ia": "Configurações, Uso da IA",
    "/configuracoes?aba=equipe": "Configurações, Equipe e acessos",
    "/configuracoes?aba=seguranca": "Configurações, Segurança",
    "/configuracoes?aba=dados": "Configurações, Dados",
    # reading
    "/abordagens/humanista": "Wiki das abordagens, Centrada na Pessoa",
    "/termos": "Termos de uso",
    "/privacidade": "Política de privacidade",
}
