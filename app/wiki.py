"""The approaches' wiki: what each approach is, where it comes from, how it works in session and what research says,
for the psychologist to read inside the consultório. Blocks are plain data the screen lays out:
p (paragraph, **bold** allowed), lista (bullets), linha (a timeline of (year, text)), dados ((figure, caption)),
nota (a highlighted remark). Sources are listed at the end and cited in the text by author and year."""

WIKI: dict[str, dict] = {
    "humanista": {
        "titulo": "Abordagem Humanista e Centrada na Pessoa",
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
                {"tipo": "p", "texto": "O Navid segue esse espírito quando o paciente está na Humanista:"},
                {"tipo": "lista", "itens": [
                    "**Prontuário:** modelos para como chegou, o que trouxe e o sentido que tem, sentimentos expressos, momentos "
                    "marcantes da relação e movimentos percebidos.",
                    "**Formulação do caso:** como a pessoa se vê, experiências que não cabem nessa imagem, o que busca, recursos e "
                    "cuidados na relação.",
                    "**Celular do paciente:** diário livre, sem metas, e uma carta que não precisa ser enviada, só se fizer "
                    "sentido.",
                    "**Questionários desligados por padrão:** a medição mensal fica a critério do psicólogo.",
                    "**Retorno pós-sessão:** as perguntas \"me senti ouvido\" e \"trabalhamos no que importa\" medem justamente a "
                    "relação, o que a pesquisa mais associa ao resultado.",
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
}


def tem(chave: str) -> bool:
    return chave in WIKI


def pagina(chave: str) -> dict | None:
    w = WIKI.get(chave)
    return {"chave": chave, **w} if w else None
