"""The approaches' wiki: what each approach is, where it comes from, how it works in session and what research says,
for the psychologist to read inside the consultório. Blocks are plain data the screen lays out:
p (paragraph, **bold** allowed), lista (bullets), linha (a timeline of (year, text)), dados ((figure, caption)),
nota (a highlighted remark). Sources are listed at the end and cited in the text by author and year;
a book with no page of its own to link to goes with an empty link."""

WIKI: dict[str, dict] = {
    "humanista": {
        "titulo": "Abordagem Centrada na Pessoa",
        "resumo": "A terceira força da psicologia: a pessoa como especialista na própria experiência, a relação como "
                  "o principal instrumento de mudança e uma tendência de crescimento que a terapia ajuda a liberar.",
        "atualizado": "outubro de 2026",
        "secoes": [
            {"id": "o-que-e", "titulo": "O que é", "blocos": [
                {"tipo": "p", "texto": "A psicologia humanista surgiu nos Estados Unidos, nas décadas de 1940 a 1960, como uma "
                 "alternativa às duas forças que dominavam a área: o behaviorismo, que estudava o comportamento observável, e a "
                 "psicanálise, centrada no inconsciente e nos conflitos da infância. Abraham Maslow a chamou de **terceira força**."},
                {"tipo": "p", "texto": "Na clínica, a corrente mais conhecida é a de Carl Rogers, chamada primeiro de terapia "
                 "não diretiva, depois de **terapia centrada no cliente** e, a partir dos anos 1970, de **Abordagem Centrada na "
                 "Pessoa (ACP)**, quando passou a valer também para grupos, educação e organizações."},
                {"tipo": "p", "texto": "A aposta central é que toda pessoa tem uma tendência a crescer e a se realizar, e que ela "
                 "aparece quando a pessoa encontra uma relação de aceitação, compreensão e autenticidade. O terapeuta não "
                 "interpreta nem dirige: acompanha a experiência da pessoa, no ritmo dela."},
            ]},
            {"id": "historia", "titulo": "História", "blocos": [
                {"tipo": "linha", "itens": [
                    ["1942", "Rogers publica Counseling and Psychotherapy e propõe a terapia não diretiva: quem conduz o "
                             "processo é o cliente."],
                    ["1943", "Maslow publica A Theory of Human Motivation, com a hierarquia de necessidades que culmina na "
                             "autorrealização."],
                    ["1951", "Client-Centered Therapy consolida a terapia centrada no cliente."],
                    ["1957", "Rogers publica as condições necessárias e suficientes para a mudança terapêutica, entre elas "
                             "congruência, consideração positiva incondicional e empatia."],
                    ["1961", "Tornar-se Pessoa (On Becoming a Person) leva as ideias ao grande público. No mesmo período nasce o "
                             "Journal of Humanistic Psychology e se organiza a associação de psicologia humanista."],
                    ["1964", "A conferência de Old Saybrook reúne Rogers, Maslow, Rollo May e outros e firma a psicologia "
                             "humanista como movimento."],
                    ["1971", "A Associação Americana de Psicologia cria uma divisão própria para a psicologia humanista."],
                    ["1977", "Rogers vem ao Brasil pela primeira vez, em plena ditadura militar."],
                    ["1978", "Eugene Gendlin, colaborador de Rogers, publica Focusing, sobre a experienciação corporal do "
                             "sentido."],
                    ["1987", "Morre Carl Rogers."],
                    ["1993", "Greenberg, Rice e Elliott publicam Facilitating Emotional Change, base da terapia focada nas "
                             "emoções (EFT), a vertente humanista com mais pesquisa hoje."],
                    ["2021", "O ensaio PRaCTICED, no serviço público de saúde inglês, encontra a terapia centrada na pessoa "
                             "experiencial equivalente à TCC para depressão."],
                ]},
            ]},
            {"id": "brasil", "titulo": "No Brasil", "blocos": [
                {"tipo": "p", "texto": "A primeira vinda de Rogers, em 1977, aconteceu durante a ditadura militar, que via com "
                 "reserva as ideias políticas rogerianas. Ela foi possível graças à mobilização de psicólogos brasileiros "
                 "(estudo da UERJ). Seguiram-se visitas de Rogers e colaboradores em 1978 e 1985."},
                {"tipo": "p", "texto": "Os historiadores da ACP no país costumam dividir sua trajetória em quatro fases:"},
                {"tipo": "lista", "itens": [
                    "**Pré-história (1945 a 1976):** as ideias chegam por livros, cursos e professores.",
                    "**Fertilização (1977 a 1986):** as visitas de Rogers estimulam núcleos de formação, fóruns e publicações.",
                    "**Declínio (1987 a 1989):** o luto pelas mortes de Rogers e de Rachel Rosenberg.",
                    "**Renascimento (a partir de 1990):** novos grupos, encontros e pesquisa nas universidades.",
                ]},
                {"tipo": "p", "texto": "**Rachel Rosenberg** foi a principal colaboradora de Rogers no Brasil e ajudou a "
                 "consolidar a ACP no país; morreu em 1987, aos 55 anos. As memórias da visita de 1977 estão em Carl Rogers no "
                 "Brasil, de Eduardo Bandeira (2012)."},
            ]},
            {"id": "conceitos", "titulo": "Conceitos centrais", "blocos": [
                {"tipo": "lista", "itens": [
                    "**Tendência atualizadora:** todo organismo tende a se desenvolver e a realizar suas potencialidades. A "
                    "terapia não cria essa força, remove o que a bloqueia.",
                    "**Self e incongruência:** o sofrimento aparece quando a experiência da pessoa não cabe na imagem que ela tem "
                    "de si, muitas vezes moldada por condições de valor (\"só sou amado se...\").",
                    "**Congruência:** o terapeuta é genuíno na relação, sem fachada profissional; o que mostra corresponde ao que "
                    "vive.",
                    "**Consideração positiva incondicional:** aceitação calorosa da pessoa, sem condicionar o apreço ao que ela "
                    "sente, pensa ou faz.",
                    "**Compreensão empática:** entender o mundo da pessoa como se fosse o próprio, sem perder o \"como se\", e "
                    "comunicar essa compreensão.",
                    "**Não diretividade:** o cliente decide o conteúdo e o ritmo; o terapeuta não aconselha, interpreta nem dá "
                    "tarefas por conta própria.",
                    "**Experienciação (Gendlin):** a mudança acontece quando a pessoa entra em contato com o sentido sentido no "
                    "corpo, aquilo que ainda não tem palavras.",
                    "**Autorrealização (Maslow):** o movimento de tornar-se tudo o que se pode ser. A famosa pirâmide foi desenhada "
                    "por outros autores, não por Maslow.",
                ]},
                {"tipo": "nota", "texto": "As seis condições de Rogers (1957): duas pessoas em contato psicológico; o cliente em "
                 "estado de incongruência; o terapeuta congruente na relação; consideração positiva incondicional; compreensão "
                 "empática do quadro de referência do cliente; e o cliente percebendo, ao menos em parte, essa aceitação e essa "
                 "empatia."},
            ]},
            {"id": "familia", "titulo": "A família humanista-experiencial", "blocos": [
                {"tipo": "p", "texto": "Hoje a pesquisa trata estas terapias como uma família, chamada de humanista-experiencial:"},
                {"tipo": "lista", "itens": [
                    "**Terapia centrada na pessoa (ACP):** a de Rogers, com ênfase nas condições da relação.",
                    "**Focusing:** de Gendlin, guia a atenção para o sentido sentido no corpo.",
                    "**Terapia focada nas emoções (EFT):** de Greenberg, Rice e Elliott; une a relação rogeriana a tarefas "
                    "específicas para trabalhar emoções (cadeira vazia, diálogo entre partes, desdobramento de reações "
                    "problemáticas).",
                    "**EFT para casais e EFIT:** de Sue Johnson, apoiada na teoria do apego; a versão individual é a EFIT.",
                    "**Gestalt-terapia:** de Fritz e Laura Perls; no Navid tem modelos próprios, como abordagem separada.",
                    "**Psicoterapias existenciais:** Rollo May, James Bugental e Irvin Yalom; sentido, liberdade, finitude e "
                    "escolha.",
                    "**Pré-terapia:** de Garry Prouty, para restabelecer o contato com pessoas em sofrimento psíquico grave.",
                    "**Counselling for Depression:** a versão manualizada usada no serviço público inglês para depressão.",
                    "**Influência fora da família:** a entrevista motivacional, de Miller e Rollnick, nasceu do estilo de "
                    "escuta rogeriano.",
                ]},
            ]},
            {"id": "sessao", "titulo": "Na sessão e no Navid", "blocos": [
                {"tipo": "p", "texto": "A sessão humanista costuma começar por onde a pessoa está. O terapeuta reflete "
                 "sentimentos e significados, checa se entendeu (\"é isso?\"), acompanha os momentos em que algo se move e cuida "
                 "da qualidade da relação. Não há pauta fixa nem tarefa obrigatória."},
                {"tipo": "p", "texto": "Na Abordagem Centrada na Pessoa, o Navid segue esse espírito:"},
                {"tipo": "lista", "itens": [
                    "**Prontuário:** modelos para como chegou, o que trouxe e o sentido que tem, sentimentos expressos, momentos "
                    "marcantes da relação e movimentos percebidos.",
                    "**Formulação do caso:** como a pessoa se vê, incongruências entre a experiência e o autoconceito, o que busca, recursos e "
                    "cuidados na relação.",
                    "**Celular do paciente:** diário livre, sem metas, e uma carta que não precisa ser enviada, só se fizer "
                    "sentido.",
                    "**Questionários desligados por padrão:** a medição mensal fica a critério do psicólogo.",
                ]},
            ]},
            {"id": "pesquisa", "titulo": "O que a pesquisa mostra", "blocos": [
                {"tipo": "dados", "itens": [
                    ["d = 0,86", "mudança do início ao fim da terapia nas humanistas-experienciais (91 estudos, 2009 a 2018)"],
                    ["d = 0,88", "ganho em relação a quem não fez terapia"],
                    ["−0,08", "diferença em relação às outras terapias: equivalentes na prática"],
                    ["r = 0,28", "relação entre a empatia do terapeuta e o resultado (82 amostras, 6.138 clientes)"],
                ]},
                {"tipo": "p", "texto": "A revisão mais completa é o capítulo de Elliott, Watson, Timulak e Sharbanee no "
                 "Handbook de Bergin e Garfield (2021), com 91 estudos publicados de 2009 a 2018. As terapias humanistas-"
                 "experienciais produziram mudanças grandes e foram equivalentes às demais. Contra a TCC apareceu uma pequena "
                 "vantagem da TCC (−0,26), mas os autores observam que esses estudos foram feitos quase sempre por pesquisadores "
                 "da TCC, com versões humanistas pouco fiéis usadas como comparação."},
                {"tipo": "p", "texto": "Por tipo, a **EFT** teve os melhores resultados, seguida da **terapia centrada na pessoa**; "
                 "o apoio genérico não diretivo foi o mais fraco. Por problema, os melhores resultados foram em **dificuldades de "
                 "relacionamento**, comportamentos que prejudicam a própria pessoa, enfrentamento de doenças crônicas e psicose; em depressão e "
                 "ansiedade os achados são mais mistos."},
                {"tipo": "p", "texto": "Sobre a relação, as metanálises do livro Psychotherapy Relationships That Work (3ª ed., "
                 "2019) confirmam as condições de Rogers como preditoras do resultado em qualquer abordagem: a **empatia** tem "
                 "efeito moderado (r = 0,28, d = 0,58; Elliott e colegas, 2018) e a **consideração positiva** também se associa "
                 "ao resultado (g = 0,36)."},
                {"tipo": "p", "texto": "O ensaio **PRaCTICED** (Barkham e colegas, Lancet Psychiatry, 2021), feito no serviço "
                 "público de Sheffield com adultos com depressão moderada ou grave, não encontrou diferença relevante entre a "
                 "terapia centrada na pessoa experiencial e a TCC, nem ao fim do tratamento nem seis meses depois. Ressalva: foi "
                 "financiado pela associação britânica de aconselhamento (BACP)."},
            ]},
            {"id": "recentes", "titulo": "Estudos recentes e debates", "blocos": [
                {"tipo": "lista", "itens": [
                    "**EFIT para depressão e ansiedade (2025):** Wiebe, Johnson e colegas publicaram na revista Psychotherapy um "
                    "ensaio randomizado da terapia individual focada nas emoções contra lista de espera, com 88 participantes. "
                    "Os números do artigo ainda precisam ser conferidos no texto completo.",
                    "**EFT transdiagnóstica:** no Trinity College Dublin, um ensaio testa a EFT para depressão, ansiedade e "
                    "transtornos relacionados ao mesmo tempo, sem protocolo por diagnóstico.",
                    "**Atendimento on-line:** uma revisão de 2022 (Rodgers, Tudor e Sutherland) reuniu 13 estudos sobre terapia "
                    "centrada na pessoa por vídeo. Um tema recorrente é a diferença entre como clientes e terapeutas vivem o "
                    "encontro on-line, e se dá para manter por vídeo a qualidade da relação centrada na pessoa.",
                    "**Relação como ingrediente comum:** a força da empatia e da consideração positiva em todas as abordagens "
                    "levou a pesquisa a tratar a relação como fator central da psicoterapia, não um detalhe humanista.",
                    "**Críticas que seguem em aberto:** poucos ensaios grandes, resultados mistos em depressão e ansiedade, "
                    "dificuldade de manualizar sem perder a não diretividade e o viés de lealdade dos pesquisadores, nos dois "
                    "sentidos.",
                ]},
                {"tipo": "nota", "texto": "No Brasil, o atendimento on-line segue a Resolução CFP nº 9/2024, que substituiu a "
                 "11/2018: basta o registro ativo no CRP, com contrato e registro documental de cada atendimento."},
            ]},
        ],
        "fontes": [
            ["Elliott, Watson, Timulak e Sharbanee (2021). Research on humanistic-experiential psychotherapies: updated review. "
             "Bergin and Garfield's Handbook of Psychotherapy and Behavior Change, 7ª ed.",
             "https://strathprints.strath.ac.uk/74362"],
            ["Elliott, Bohart, Watson e Murphy (2018). Therapist empathy and client outcome: an updated meta-analysis. "
             "Psychotherapy.", "https://strathprints.strath.ac.uk/66200"],
            ["Norcross e Lambert, orgs. (2019). Psychotherapy Relationships That Work, 3ª ed.",
             "https://academic.oup.com/book/30015/chapter/255627599"],
            ["Barkham e colegas (2021). PRaCTICED: person-centred experiential therapy versus CBT for depression. "
             "Lancet Psychiatry 8(6):487-499.", "https://eprints.whiterose.ac.uk/172797"],
            ["BACP (2021). Person-centred experiential therapy is as effective as CBT.",
             "https://bacp.co.uk/news/news-from-bacp/2021/14-may-person-centred-experiential-therapy-is-as-effective-as-cbt"],
            ["Wiebe, Johnson e colegas (2025). A randomized controlled trial of emotionally focused individual therapy (EFIT) "
             "for depression and anxiety. Psychotherapy.",
             "https://iceeft.com/research-articles/a-randomized-controlled-trial-of-emotionally-focused-individual-therapy-efit-for-depression-and-anxiety/"],
            ["Registro do ensaio de EFIT (NCT04719780).", "https://clinicaltrials.gov/study/NCT04719780"],
            ["Protocolo do ensaio de EFT transdiagnóstica (Trinity College Dublin).",
             "https://www.isrctn.com/ISRCTN11430110"],
            ["Rodgers, Tudor e Sutherland (2022). Revisão integrativa sobre terapia centrada na pessoa por vídeo.",
             "https://openrepository.aut.ac.nz/items/d1daf96f-aefc-4de8-855e-f8af8116ac0d"],
            ["A vinda de Carl Rogers ao Brasil em 1977. Revista de Psicologia da UERJ.",
             "https://www.e-publicacoes.uerj.br/revispsi/article/download/37146/26265?inline=1"],
            ["Fases da Abordagem Centrada na Pessoa no Brasil (Tassinari e Portela).",
             "https://www.redalyc.org/pdf/5275/527554780001.pdf"],
            ["Homenagem a Rachel Rosenberg.", "https://www.redalyc.org/pdf/3051/305123726012.pdf"],
            ["Carl Rogers no Brasil, de Eduardo Bandeira (2012), comentado.",
             "https://dialnet.unirioja.es/descarga/articulo/5119837.pdf"],
        ],
        "aviso": "Resumo para estudo, feito a partir das fontes listadas. Confira os números no texto original antes de citar.",
    },
    "comportamental": {
        "titulo": "Análise do Comportamento",
        "resumo": "A ciência do comportamento de B. F. Skinner levada à clínica: o sofrimento é entendido pelas relações entre o que "
                  "a pessoa faz e o ambiente em que vive, e a mudança é planejada e acompanhada pelo que de fato muda.",
        "atualizado": "outubro de 2026",
        "secoes": [
            {"id": "o-que-e", "titulo": "O que é", "blocos": [
                {"tipo": "p", "texto": "A Análise do Comportamento é a abordagem que nasce do **behaviorismo radical** de B. F. "
                 "Skinner. Ela estuda o comportamento como relação: o que a pessoa faz, sente e pensa, sempre junto das situações "
                 "em que isso acontece e das consequências que vêm depois."},
                {"tipo": "p", "texto": "No Brasil, a prática clínica dessa abordagem costuma ser chamada de **Terapia "
                 "Analítico-Comportamental (TAC)**. Não é o mesmo que a Terapia Cognitivo-Comportamental (TCC): na TAC, "
                 "pensamentos e sentimentos também são comportamentos, chamados de eventos privados, e não as causas do resto. "
                 "As causas são procuradas na história da pessoa e no ambiente de hoje."},
                {"tipo": "p", "texto": "O \"radical\" do nome quer dizer \"pela raiz\", e não extremo: diferente do behaviorismo "
                 "metodológico de Watson, Skinner incluiu na análise tudo o que a pessoa vive por dentro, sem tratá-lo como uma "
                 "mente separada do corpo."},
            ]},
            {"id": "historia", "titulo": "História", "blocos": [
                {"tipo": "linha", "itens": [
                    ["1913", "John B. Watson publica o manifesto behaviorista: a psicologia deveria estudar o comportamento "
                             "observável."],
                    ["1938", "Skinner publica The Behavior of Organisms e descreve o comportamento operante, aquele que é "
                             "controlado pelas suas consequências."],
                    ["1945", "No artigo sobre a análise operacional dos termos psicológicos, Skinner trata os eventos privados "
                             "como comportamento: é o ponto de partida do behaviorismo radical."],
                    ["1953", "Ciência e Comportamento Humano (Science and Human Behavior) leva a análise para a vida diária, a "
                             "clínica, a educação e o governo."],
                    ["1957", "O Comportamento Verbal (Verbal Behavior) analisa a linguagem como comportamento operante."],
                    ["1968", "Baer, Wolf e Risley definem a análise do comportamento aplicada, no primeiro número do Journal of "
                             "Applied Behavior Analysis."],
                    ["1973", "Charles Ferster propõe uma análise funcional da depressão: perda de reforçadores e excesso de "
                             "esquiva. É a semente da ativação comportamental."],
                    ["1974", "Sobre o Behaviorismo (About Behaviorism) responde às críticas mais comuns à abordagem."],
                    ["1981", "Na revista Science, Skinner descreve a seleção pelas consequências, em três níveis: biológico, "
                             "individual e cultural."],
                    ["1990", "Morre B. F. Skinner."],
                    ["1991", "Kohlenberg e Tsai publicam a Psicoterapia Analítica Funcional (FAP), que usa a própria relação "
                             "terapêutica para modelar o comportamento na sessão."],
                    ["2006", "O ensaio de Dimidjian e colegas encontra a ativação comportamental tão eficaz quanto a medicação "
                             "para depressão."],
                    ["2016", "O ensaio COBRA, na Inglaterra, mostra a ativação comportamental não inferior à TCC, com custo "
                             "menor."],
                ]},
            ]},
            {"id": "brasil", "titulo": "No Brasil", "blocos": [
                {"tipo": "p", "texto": "A história brasileira começa em **1961**, quando Fred S. Keller, colega de Skinner, veio "
                 "à Universidade de São Paulo como professor visitante e deu o que é considerado o primeiro curso de análise do "
                 "comportamento da América Latina. Dele saiu a primeira geração de analistas do país, como **Carolina Bori**, "
                 "**Rodolpho Azzi** e **Maria Amélia Matos**."},
                {"tipo": "p", "texto": "Em 1964, Keller, Bori e Azzi ajudaram a criar o curso de psicologia da Universidade de "
                 "Brasília, onde nasceu o Sistema Personalizado de Ensino, conhecido como Plano Keller."},
                {"tipo": "lista", "itens": [
                    "**ABPMC (1991):** a Associação Brasileira de Psicologia e Medicina Comportamental, hoje Associação "
                    "Brasileira de Ciências do Comportamento, organiza o encontro anual da área e a coleção Sobre Comportamento e "
                    "Cognição.",
                    "**Revista Brasileira de Terapia Comportamental e Cognitiva:** a revista científica mantida pela associação.",
                    "**Terapia por Contingências de Reforçamento:** o modelo clínico de Hélio Guilhardi, em Campinas, que "
                    "enfatiza a história de reforçamento e a relação terapêutica.",
                    "**Formação:** Moreira e Medeiros (Princípios Básicos de Análise do Comportamento) e Borges e Cassas "
                    "(Clínica Analítico-Comportamental, 2012) são leituras de base na graduação.",
                ]},
            ]},
            {"id": "conceitos", "titulo": "Conceitos centrais", "blocos": [
                {"tipo": "lista", "itens": [
                    "**Contingência de três termos:** antecedente (a situação), resposta (o que a pessoa faz) e consequência (o "
                    "que vem depois). É a unidade da análise, o famoso ABC.",
                    "**Análise funcional:** perguntar para que o comportamento serve, e não só como ele é. Duas pessoas podem "
                    "fazer a mesma coisa por razões diferentes, e duas coisas diferentes podem ter a mesma função.",
                    "**Reforçamento positivo:** algo é acrescentado depois do comportamento e ele passa a acontecer mais "
                    "(atenção, elogio, alívio de tédio).",
                    "**Reforçamento negativo:** algo desagradável é retirado ou evitado e o comportamento aumenta. Está por trás "
                    "da **esquiva**, que alivia na hora e mantém o problema, como na ansiedade.",
                    "**Punição:** uma consequência que diminui o comportamento. Suprime sem ensinar o que fazer no lugar, e por "
                    "isso a clínica prefere reforçar alternativas.",
                    "**Extinção:** quando o reforço que mantinha um comportamento deixa de vir, ele diminui, muitas vezes depois "
                    "de piorar por um tempo.",
                    "**Modelagem:** ensinar um comportamento novo reforçando aproximações sucessivas, passo a passo, até "
                    "chegar ao que se quer.",
                    "**Comportamento verbal e regras:** muito do que fazemos é guiado por regras (\"se eu falar, vão rir de "
                    "mim\"), que podem deixar a pessoa insensível ao que de fato acontece.",
                    "**Operações motivadoras:** condições como privação, sono ou dor, que mudam o valor das consequências.",
                    "**Linha de base:** medir o comportamento antes de intervir, em frequência, duração ou intensidade, para "
                    "saber depois se algo mudou.",
                ]},
                {"tipo": "nota", "texto": "A pergunta clínica de sempre: em que situação isso acontece, o que a pessoa faz e o "
                 "que vem depois? E, a partir daí: que outras formas de conseguir o mesmo a pessoa pode aprender?"},
            ]},
            {"id": "tecnicas", "titulo": "Procedimentos mais usados", "blocos": [
                {"tipo": "lista", "itens": [
                    "**Ativação comportamental:** aumentar o contato com atividades reforçadoras e reduzir a esquiva, com agenda "
                    "de atividades e monitoramento. É a principal intervenção para depressão.",
                    "**Exposição gradual:** aproximar-se aos poucos do que é evitado, sem fugir antes do tempo, para que a "
                    "esquiva perca força.",
                    "**Treino de habilidades sociais:** ensaio, modelação e retorno na sessão para pedir, recusar, expressar "
                    "afeto e resolver conflitos.",
                    "**Reforço diferencial:** reforçar um comportamento alternativo e deixar de reforçar o problema.",
                    "**Autocontrole e manejo de contingências:** a própria pessoa arranja o ambiente e as consequências do que "
                    "quer mudar.",
                    "**Psicoterapia Analítica Funcional (FAP):** os comportamentos clinicamente relevantes aparecem na sessão, e "
                    "o terapeuta responde a eles ali mesmo, de forma natural.",
                ]},
                {"tipo": "p", "texto": "A Terapia de Aceitação e Compromisso (ACT) e a DBT também vêm desta família e têm, no "
                 "Navid, uma abordagem própria: Terapias contextuais."},
            ]},
            {"id": "sessao", "titulo": "Na sessão e no Navid", "blocos": [
                {"tipo": "p", "texto": "A sessão analítico-comportamental costuma revisar os registros da semana, escolher um "
                 "episódio para a análise funcional, observar o que acontece na própria relação, treinar algo novo e combinar a "
                 "tarefa e o registro da semana seguinte. As metas são escritas de forma que dê para contar."},
                {"tipo": "p", "texto": "Na Análise do Comportamento, o Navid traz:"},
                {"tipo": "lista", "itens": [
                    "**Prontuário:** modelos para comportamento-alvo, antecedentes, consequências, função, dados dos registros, "
                    "comportamento na sessão, intervenção e combinado.",
                    "**Formulação do caso:** queixa em termos comportamentais, análise funcional e contingências mantenedoras, "
                    "história de reforçamento, repertório, variáveis motivacionais, metas operacionalizadas, linha de base, "
                    "plano de intervenção e critério de alta.",
                    "**Celular do paciente:** registro ABC e registro de frequência, além de tarefas prontas como a agenda de "
                    "atividades reforçadoras, a exposição gradual e o treino da habilidade combinada.",
                    "**Medidas próprias:** uma pergunta por dia, como quantas vezes o comportamento aconteceu, para ver a "
                    "mudança em relação à linha de base.",
                ]},
            ]},
            {"id": "pesquisa", "titulo": "O que a pesquisa mostra", "blocos": [
                {"tipo": "dados", "itens": [
                    ["26 ensaios", "na metanálise de ativação comportamental para depressão (1.524 pessoas; Ekers e colegas, 2014)"],
                    ["0,74", "vantagem da ativação sobre os grupos de comparação ao fim do tratamento (diferença média padronizada)"],
                    ["440 pessoas", "no ensaio COBRA: a ativação não foi inferior à TCC e custou cerca de 21% menos"],
                ]},
                {"tipo": "p", "texto": "A evidência mais forte da abordagem clínica é a da **ativação comportamental para "
                 "depressão**. Uma análise de componentes de Jacobson e colegas (1996) mostrou que a parte comportamental da "
                 "terapia cognitiva funcionava tão bem quanto o pacote completo. Depois, Dimidjian e colegas (2006) encontraram a "
                 "ativação comparável à medicação e melhor que a terapia cognitiva para quem tinha depressão mais grave."},
                {"tipo": "p", "texto": "As metanálises de Cuijpers e colegas (2007) e de Ekers e colegas (2014) confirmam o "
                 "efeito. Ekers avisa que a maioria dos estudos tinha qualidade baixa e acompanhamento curto. O ensaio **COBRA** "
                 "(Richards e colegas, Lancet, 2016), com 440 adultos na Inglaterra, mostrou que a ativação, aplicada por "
                 "profissionais com menos tempo de formação, não foi inferior à TCC, e saiu mais barata."},
                {"tipo": "p", "texto": "Fora da depressão, a **exposição** é a base dos tratamentos com melhor evidência para "
                 "fobias, pânico e TOC, e a análise do comportamento aplicada tem ampla pesquisa no autismo e no desenvolvimento. "
                 "A FAP tem estudos promissores, mas ainda poucos ensaios grandes."},
            ]},
            {"id": "debates", "titulo": "Críticas e debates", "blocos": [
                {"tipo": "lista", "itens": [
                    "**\"Behaviorismo ignora sentimentos\":** é a crítica mais comum, e não vale para o behaviorismo radical, que "
                    "inclui pensamentos e sentimentos como comportamento. Skinner escreveu Sobre o Behaviorismo para responder a "
                    "ela.",
                    "**Pesquisa clínica brasileira:** há muita produção em análise do comportamento no país, mas poucos ensaios "
                    "clínicos controlados da TAC como um todo.",
                    "**Relação terapêutica:** a FAP e a Terapia por Contingências de Reforçamento puseram a relação no centro, "
                    "como lugar onde o comportamento-alvo aparece e muda.",
                    "**Ética e controle:** a abordagem discute abertamente o controle do comportamento, e defende que é melhor "
                    "conhecer as contingências do que fingir que elas não existem.",
                ]},
                {"tipo": "nota", "texto": "No Brasil, o atendimento on-line segue a Resolução CFP nº 9/2024: registro ativo no "
                 "CRP, contrato e registro documental de cada atendimento."},
            ]},
        ],
        "fontes": [
            ["Skinner (1953). Ciência e Comportamento Humano (Science and Human Behavior). B. F. Skinner Foundation.",
             "https://www.bfskinner.org/product/science-and-human-behavior-extended-edition-pdf/"],
            ["Skinner: bibliografia completa, com Sobre o Behaviorismo (1974) e O Comportamento Verbal (1957). B. F. Skinner Foundation.",
             "https://www.bfskinner.org/publications/full-bibliography/"],
            ["Skinner (1981). Selection by consequences. Science 213:501-504.", "https://pubmed.ncbi.nlm.nih.gov/7244649/"],
            ["Baer, Wolf e Risley (1968). Some current dimensions of applied behavior analysis. Journal of Applied Behavior "
             "Analysis.", "https://pubmed.ncbi.nlm.nih.gov/16795165/"],
            ["Moreira e Medeiros. Princípios Básicos de Análise do Comportamento, 2ª ed. Artmed.", ""],
            ["Borges e Cassas, orgs. (2012). Clínica Analítico-Comportamental: aspectos teóricos e práticos. Artmed.", ""],
            ["Kohlenberg e Tsai (1991). Functional Analytic Psychotherapy. Springer.", "https://doi.org/10.1007/978-0-387-70855-3"],
            ["Guilhardi, H. J. Terapia por Contingências de Reforçamento. Instituto de Terapia por Contingências de "
             "Reforçamento, Campinas.", ""],
            ["Jacobson e colegas (1996). A component analysis of cognitive-behavioral treatment for depression. Journal of "
             "Consulting and Clinical Psychology.", "https://pubmed.ncbi.nlm.nih.gov/8871414/"],
            ["Dimidjian e colegas (2006). Randomized trial of behavioral activation, cognitive therapy, and antidepressant "
             "medication in the acute treatment of adults with major depression.", "https://pubmed.ncbi.nlm.nih.gov/16881773/"],
            ["Cuijpers, van Straten e Warmerdam (2007). Behavioral activation treatments of depression: a meta-analysis. "
             "Clinical Psychology Review.", "https://pubmed.ncbi.nlm.nih.gov/17184887/"],
            ["Ekers e colegas (2014). Behavioural activation for depression: an update of meta-analysis. PLoS One.",
             "https://pubmed.ncbi.nlm.nih.gov/24936656/"],
            ["Richards e colegas (2016). COBRA: behavioural activation versus cognitive behavioural therapy for depression. "
             "Lancet 388:871-880.", "https://doi.org/10.1016/S0140-6736(16)31140-0"],
            ["Associação Brasileira de Ciências do Comportamento (ABPMC).", "https://abpmc.org.br/"],
            ["Revista Brasileira de Terapia Comportamental e Cognitiva.", "https://rbtcc.com.br/"],
        ],
        "aviso": "Resumo para estudo, feito a partir das fontes listadas. Confira os números no texto original antes de citar.",
    },
}


def tem(chave: str) -> bool:
    return chave in WIKI


def pagina(chave: str) -> dict | None:
    w = WIKI.get(chave)
    return {"chave": chave, **w} if w else None
