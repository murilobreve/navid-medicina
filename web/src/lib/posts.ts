/** Ready posts for Instagram. Every text is a starting point the psychologist rewrites; words in braces
 *  are filled from the consultório ({nome}, {abordagens}, {a_psi}...). Content stays informative and general,
 *  as the CFP asks of professional publicity: no prices, no promised results, no cases or testimonials. */

export type Layout = "capa" | "lista" | "pergunta" | "frase" | "agenda";
export type Formato = "feed" | "quadrado" | "stories";
export type Fundo = "claro" | "cor" | "escuro";

export interface Slide { layout: Layout; chamada?: string; titulo: string; texto?: string; itens?: string[]; cta?: string }
export interface Modelo {
  id: string; nome: string; grupo: string; abordagem?: string;
  formato: Formato; fundo: Fundo; slides: Slide[]; legenda: string;
}

export const FORMATOS: Record<Formato, { nome: string; w: number; h: number; dica: string }> = {
  feed: { nome: "Feed", w: 1080, h: 1350, dica: "1080 x 1350, o retrato do feed" },
  quadrado: { nome: "Quadrado", w: 1080, h: 1080, dica: "1080 x 1080" },
  stories: { nome: "Stories", w: 1080, h: 1920, dica: "1080 x 1920, com margem para os botões do Instagram" },
};

const H = "#psicologia #saudemental #terapiaonline";

export const MODELOS: Modelo[] = [
  // ---------------------------------------------------------------- to introduce yourself
  { id: "apresentacao", nome: "Quem eu sou", grupo: "Para começar", formato: "feed", fundo: "cor",
    slides: [{ layout: "capa", chamada: "Prazer", titulo: "Sou {nome}, {psi_min}", texto: "Atendo online, com {abordagens}. Aqui eu falo de saúde mental de um jeito que dê para usar no dia a dia." }],
    legenda: "Prazer, eu sou {nome}. Atendo online e trabalho com {abordagens}.\n\nPor aqui eu compartilho informação sobre saúde mental, sempre de forma geral. Se quiser conversar sobre começar a terapia, o link está na bio.\n\n" + H },
  { id: "como-funciona", nome: "Como funciona a terapia online", grupo: "Para começar", formato: "feed", fundo: "claro",
    slides: [
      { layout: "capa", chamada: "Terapia online", titulo: "Como funciona, na prática", texto: "Arraste para o lado." },
      { layout: "lista", chamada: "Antes da sessão", titulo: "O que você precisa", itens: ["Um lugar reservado, onde ninguém escute", "Fone de ouvido e internet estável", "O link da sala, que chega no seu WhatsApp"] },
      { layout: "lista", chamada: "Durante", titulo: "Como é", itens: ["Sessão por vídeo, com o mesmo sigilo do presencial", "Duração e frequência combinadas no começo", "Você traz o que quiser, no seu tempo"] },
      { layout: "capa", chamada: "É regulamentado", titulo: "O atendimento online segue as regras da profissão", texto: "Resolução CFP nº 9/2024 e o Código de Ética Profissional do Psicólogo." },
    ],
    legenda: "Muita gente pergunta como funciona a terapia online. Salve este post para quando for começar.\n\nDúvidas? O link para conversar está na bio.\n\n" + H },
  { id: "primeira-sessao", nome: "A primeira sessão", grupo: "Para começar", formato: "feed", fundo: "escuro",
    slides: [
      { layout: "capa", chamada: "Primeira sessão", titulo: "O que acontece na primeira conversa?" },
      { layout: "lista", titulo: "Na primeira sessão", itens: ["Você conta o que trouxe você até aqui, do jeito que conseguir", "Combinamos horário, frequência e como funcionam as faltas", "Você pode perguntar sobre o método e sobre o sigilo"] },
      { layout: "capa", titulo: "Não existe jeito certo de começar", texto: "A primeira conversa também serve para ver se a gente combina." },
    ],
    legenda: "Começar a terapia costuma dar um frio na barriga. Não precisa chegar com tudo organizado.\n\n" + H },

  // ---------------------------------------------------------------- general psychoeducation
  { id: "ansiedade", nome: "Ansiedade: sinais", grupo: "Informação", formato: "feed", fundo: "claro",
    slides: [{ layout: "lista", chamada: "Ansiedade", titulo: "Sinais que merecem atenção", itens: ["Preocupação difícil de controlar, quase todo dia", "Inquietação, cansaço fácil, tensão no corpo", "Dificuldade para dormir ou se concentrar"], texto: "Sentir ansiedade às vezes é humano. Quando é frequente e atrapalha a rotina, vale procurar ajuda." }],
    legenda: "Ansiedade faz parte da vida. O sinal de alerta é quando ela fica frequente, intensa e começa a ocupar espaço no seu dia.\n\nEste post é informativo e não substitui uma avaliação.\n\n#ansiedade " + H },
  { id: "mitos", nome: "Mitos sobre terapia", grupo: "Informação", formato: "feed", fundo: "cor",
    slides: [
      { layout: "capa", chamada: "Mitos", titulo: "Três ideias sobre terapia que afastam as pessoas" },
      { layout: "capa", chamada: "Mito", titulo: "Terapia é só para quem está muito mal", texto: "Dá para fazer terapia para se conhecer, decidir algo difícil ou atravessar uma fase." },
      { layout: "capa", chamada: "Mito", titulo: "{a_psi} vai me dizer o que fazer", texto: "O trabalho é construído junto. Você encontra as suas respostas, com apoio." },
      { layout: "capa", chamada: "Mito", titulo: "Online é menos sério", texto: "O atendimento online tem as mesmas regras éticas e o mesmo sigilo do presencial." },
    ],
    legenda: "Qual destes você já ouviu? Conta nos comentários.\n\n" + H },
  { id: "limites", nome: "Dizer não", grupo: "Informação", formato: "quadrado", fundo: "escuro",
    slides: [{ layout: "capa", chamada: "Relações", titulo: "Dizer não também é cuidar de uma relação", texto: "Limites claros evitam ressentimento dos dois lados." }],
    legenda: "Pôr limite é difícil, principalmente com quem a gente gosta. E é justamente com essas pessoas que ele mais faz diferença.\n\n#relacionamentos " + H },
  { id: "pausa", nome: "Pausa de um minuto", grupo: "Informação", formato: "stories", fundo: "escuro",
    slides: [{ layout: "pergunta", chamada: "Pausa de um minuto", titulo: "Como está a sua respiração agora?", texto: "Solte o ar devagar, mais devagar do que entrou. Repita três vezes." }],
    legenda: "Um minuto para você." },
  { id: "caixinha", nome: "Caixinha de perguntas", grupo: "Informação", formato: "stories", fundo: "cor",
    slides: [{ layout: "pergunta", chamada: "Caixinha de perguntas", titulo: "O que você gostaria de entender sobre terapia?", texto: "Respondo de forma geral, sem tratar de casos individuais." }],
    legenda: "Use a caixinha de perguntas do Instagram em cima desta imagem." },
  { id: "frase", nome: "Uma frase sua", grupo: "Informação", formato: "quadrado", fundo: "cor",
    slides: [{ layout: "frase", titulo: "Escreva aqui uma frase sua, de algo que você costuma dizer na clínica." }],
    legenda: "" },

  // ---------------------------------------------------------------- open slots
  { id: "agenda", nome: "Agenda aberta", grupo: "Agenda", formato: "feed", fundo: "cor",
    slides: [{ layout: "agenda", chamada: "Agenda aberta", titulo: "Horários para novos pacientes", texto: "Atendimento online, com {abordagens}.", itens: ["Terça e quinta, de manhã", "Segunda a sexta, depois das 18h"], cta: "Deixe o seu contato pelo link na bio" }],
    legenda: "Abri horários para novos pacientes, atendimento online.\n\nPara conversar, deixe o seu contato pelo link na bio e eu respondo pelo WhatsApp.\n\n" + H },
  { id: "agenda-stories", nome: "Agenda aberta (stories)", grupo: "Agenda", formato: "stories", fundo: "escuro",
    slides: [{ layout: "agenda", chamada: "Agenda aberta", titulo: "Tenho horários para novos pacientes", texto: "Atendimento online.", itens: ["Terça e quinta, de manhã", "Segunda a sexta, depois das 18h"], cta: "Toque no link para deixar o seu contato" }],
    legenda: "Use o adesivo de link do Instagram com o endereço da sua página." },

  // ---------------------------------------------------------------- one per approach
  { id: "ab-tcc", abordagem: "tcc", nome: "Pensamento não é fato", grupo: "Sua abordagem", formato: "feed", fundo: "claro",
    slides: [{ layout: "capa", chamada: "TCC", titulo: "Pensamento não é fato", texto: "Um pensamento automático parece verdade na hora. Na TCC, a gente aprende a olhar para ele com curiosidade e procurar outras explicações." }],
    legenda: "Na Terapia Cognitivo-Comportamental, uma das primeiras coisas que a gente aprende é perceber os pensamentos que aparecem sozinhos, e checar se eles se sustentam.\n\n#tcc " + H },
  { id: "ab-psicanalise", abordagem: "psicanalise", nome: "Por que falar ajuda", grupo: "Sua abordagem", formato: "feed", fundo: "escuro",
    slides: [{ layout: "capa", chamada: "Psicanálise", titulo: "Por que falar ajuda?", texto: "Ao falar livremente, a pessoa se escuta de outro lugar. O que se repete na fala diz muito." }],
    legenda: "Na psicanálise não existe roteiro: a sessão parte do que você traz.\n\n#psicanalise " + H },
  { id: "ab-humanista", abordagem: "humanista", nome: "Não precisa chegar pronto", grupo: "Sua abordagem", formato: "feed", fundo: "cor",
    slides: [{ layout: "capa", chamada: "Abordagem centrada na pessoa", titulo: "Você não precisa chegar pronto", texto: "A terapia parte de como você está hoje, no seu ritmo." }],
    legenda: "Não existe forma certa de estar na terapia. A gente começa de onde você está.\n\n#psicologiahumanista " + H },
  { id: "ab-sistemica", abordagem: "sistemica", nome: "Família também se cuida junto", grupo: "Sua abordagem", formato: "feed", fundo: "claro",
    slides: [{ layout: "capa", chamada: "Terapia sistêmica", titulo: "Família também se cuida junto", texto: "O casal ou a família olham juntos para os padrões que se repetem entre vocês." }],
    legenda: "Às vezes o que se repete numa família só aparece quando todo mundo está na mesma conversa.\n\n#terapiadecasal #terapiafamiliar " + H },
  { id: "ab-gestalt", abordagem: "gestalt", nome: "O que você sente agora", grupo: "Sua abordagem", formato: "stories", fundo: "cor",
    slides: [{ layout: "pergunta", chamada: "Gestalt-terapia", titulo: "O que você está sentindo agora?", texto: "Prestar atenção ao aqui e agora é o começo de qualquer mudança." }],
    legenda: "Antes de responder, repare no seu corpo." },
  { id: "ab-contextuais", abordagem: "contextuais", nome: "Aceitar não é desistir", grupo: "Sua abordagem", formato: "feed", fundo: "escuro",
    slides: [{ layout: "capa", chamada: "ACT", titulo: "Aceitar não é desistir", texto: "Abrir espaço para o que é difícil ajuda a agir na direção do que importa para você." }],
    legenda: "Na Terapia de Aceitação e Compromisso, a pergunta não é como se livrar do desconforto, e sim o que você quer fazer com a sua vida mesmo com ele.\n\n#act " + H },
  { id: "ab-junguiana", abordagem: "junguiana", nome: "Seus sonhos têm algo a dizer", grupo: "Sua abordagem", formato: "feed", fundo: "escuro",
    slides: [{ layout: "capa", chamada: "Psicologia analítica", titulo: "Seus sonhos têm algo a dizer", texto: "Sonhos e imagens são formas de a psique se comunicar." }],
    legenda: "Você costuma lembrar dos seus sonhos? Anotar logo ao acordar ajuda.\n\n#psicologiaanalitica #jung " + H },
  { id: "ab-comportamental", abordagem: "comportamental", nome: "Comportamento tem função", grupo: "Sua abordagem", formato: "feed", fundo: "claro",
    slides: [{ layout: "capa", chamada: "Análise do comportamento", titulo: "Todo hábito tem uma função", texto: "Entender o que acontece antes e depois de um comportamento ajuda a mudá-lo." }],
    legenda: "Antes de tentar mudar um hábito, vale perguntar: o que ele resolve para mim?\n\n#analisedocomportamento " + H },
];

/** Mental-health dates in Brazil, each with its post. Month-long campaigns have no day. */
export interface Campanha { id: string; nome: string; mes: number; dia?: number; sobre: string }
export const CAMPANHAS: Campanha[] = [
  { id: "janeiro-branco", nome: "Janeiro Branco", mes: 1, sobre: "Campanha de saúde mental no começo do ano." },
  { id: "autismo", nome: "Dia Mundial de Conscientização do Autismo", mes: 4, dia: 2, sobre: "Data da ONU." },
  { id: "antimanicomial", nome: "Dia Nacional da Luta Antimanicomial", mes: 5, dia: 18, sobre: "Cuidado em liberdade e em rede." },
  { id: "dia-psi", nome: "Dia da Psicóloga e do Psicólogo", mes: 8, dia: 27, sobre: "Data da Lei 4.119, de 1962, que regulamentou a profissão." },
  { id: "setembro-amarelo", nome: "Setembro Amarelo", mes: 9, sobre: "Prevenção do suicídio. 10 de setembro é o Dia Mundial." },
  { id: "saude-mental", nome: "Dia Mundial da Saúde Mental", mes: 10, dia: 10, sobre: "Data da Federação Mundial de Saúde Mental." },
  { id: "outubro-rosa", nome: "Outubro Rosa", mes: 10, sobre: "Câncer de mama, e o cuidado emocional que vem junto." },
  { id: "novembro-azul", nome: "Novembro Azul", mes: 11, sobre: "Saúde do homem." },
];

const camp = (id: string, chamada: string, titulo: string, texto: string, legenda: string, fundo: Fundo = "cor"): Modelo =>
  ({ id, nome: CAMPANHAS.find((c) => c.id === id)!.nome, grupo: "Campanhas", formato: "feed", fundo, slides: [{ layout: "capa", chamada, titulo, texto }], legenda });

MODELOS.push(
  camp("janeiro-branco", "Janeiro Branco", "Cuidar da cabeça faz parte de cuidar da vida", "Que tal começar o ano olhando para isso com calma?",
    "Janeiro Branco é um convite para pensar em saúde mental no começo do ano. Sem metas impossíveis: uma pergunta honesta sobre como você está já é um começo.\n\n#janeirobranco " + H, "claro"),
  camp("autismo", "2 de abril", "Conscientização do autismo", "Autismo é uma forma diferente de perceber o mundo. Informação e acolhimento fazem diferença para a pessoa e para a família.",
    "2 de abril, Dia Mundial de Conscientização do Autismo.\n\n#autismo #conscientizacaodoautismo " + H),
  camp("antimanicomial", "18 de maio", "Luta Antimanicomial", "Cuidado em liberdade, em rede e com respeito aos direitos de quem sofre.",
    "18 de maio, Dia Nacional da Luta Antimanicomial.\n\n#lutaantimanicomial " + H, "escuro"),
  camp("dia-psi", "27 de agosto", "Dia da Psicóloga e do Psicólogo", "Data da lei que regulamentou a profissão no Brasil, em 1962.",
    "Hoje é o nosso dia. Um agradecimento a quem confia o próprio cuidado à psicologia.\n\n#diadopsicologo " + H),
  camp("setembro-amarelo", "Setembro Amarelo", "Falar sobre o sofrimento com cuidado ajuda a prevenir o suicídio",
    "Se você precisa conversar agora, ligue 188. O CVV atende de graça, 24 horas.",
    "Setembro Amarelo é o mês de prevenção do suicídio. Se você está passando por um momento difícil, procure alguém de confiança ou ligue 188 (CVV), gratuito, 24 horas. Em emergência, SAMU 192.\n\n#setembroamarelo " + H, "escuro"),
  camp("saude-mental", "10 de outubro", "Saúde mental é parte da saúde", "Perguntar \"como você está?\" de verdade já é um começo.",
    "10 de outubro, Dia Mundial da Saúde Mental.\n\n#diamundialdasaudemental " + H, "claro"),
  camp("outubro-rosa", "Outubro Rosa", "Cuidar do corpo também é cuidar das emoções", "Exames, diagnósticos e tratamentos mexem com a gente. Apoio psicológico faz parte do cuidado.",
    "Outubro Rosa é sobre prevenção do câncer de mama, e também sobre o cuidado emocional de quem atravessa esse caminho.\n\n#outubrorosa " + H),
  camp("novembro-azul", "Novembro Azul", "Saúde do homem inclui saúde mental", "Pedir ajuda não diminui ninguém.",
    "Novembro Azul é o mês da saúde do homem. Falar sobre o que sente também é cuidado.\n\n#novembroazul " + H, "escuro"),
);

/** The words in braces, filled from the consultório. */
export interface Quem { nome: string; titulo_prof: string; abordagens: string[]; nome_consultorio: string; crp: string; instagram: string }

export function preencher(t: string, q: Quem): string {
  const fem = q.titulo_prof === "Psicóloga", masc = q.titulo_prof === "Psicólogo";
  const lista = q.abordagens.length > 1 ? `${q.abordagens.slice(0, -1).join(", ")} e ${q.abordagens[q.abordagens.length - 1]}` : q.abordagens[0] ?? "psicologia";
  const v: Record<string, string> = {
    nome: q.nome, consultorio: q.nome_consultorio, abordagens: lista,
    psi_min: fem ? "psicóloga" : masc ? "psicólogo" : "psicóloga(o)",
    a_psi: fem ? "A psicóloga" : masc ? "O psicólogo" : "Quem atende",
  };
  return t.replace(/\{(\w+)\}/g, (m, k: string) => v[k] ?? m);
}

export function assinatura(q: Quem): string {
  return `${q.titulo_prof ? `${q.titulo_prof} ` : ""}${q.nome}${q.crp ? `, CRP ${q.crp}` : ""}`;
}

/** The next date of each campaign from today. */
export function proximas(hoje: Date): (Campanha & { data: Date })[] {
  return CAMPANHAS.map((c) => {
    let d = new Date(hoje.getFullYear(), c.mes - 1, c.dia ?? 1);
    const fim = c.dia ? d : new Date(hoje.getFullYear(), c.mes, 0);
    if (fim < new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate())) d = new Date(hoje.getFullYear() + 1, c.mes - 1, c.dia ?? 1);
    return { ...c, data: d };
  }).sort((a, b) => a.data.getTime() - b.data.getTime());
}
