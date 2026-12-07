/** A reading of the post against the rules of professional publicity: Código de Ética do Psicólogo,
 *  art. 20, Resolução CFP 03/2007 (art. 53) and 07/2023. It looks for words, so it is a reminder, not a verdict. */

import { ondeConfig } from "./configuracoes";

export interface Aviso { grave: boolean; texto: string }

const REGRAS: [RegExp, boolean, string][] = [
  [/r\$|\bpreço|\bvalor da sess|desconto|promoç|sorteio|\bgr[áa]tis|gratuit[ao] (a|na) primeira|cupom|pacote de sess/i, true,
    "Preço, desconto, sorteio ou sessão grátis: o art. 20, d proíbe usar o preço do serviço como propaganda."],
  [/garant|\bcura\b|\bcurar|100 ?%|resultado (certo|garantido)|em \d+ sess|definitivamente|para sempre/i, true,
    "Promessa de resultado: o art. 20, e proíbe a previsão taxativa de resultados."],
  [/depoimento|meus? pacientes? (disse|contou|falou)|minha paciente (disse|contou)|caso real|antes e depois/i, true,
    "Depoimento ou caso de paciente: não publique nada que possa identificar alguém, e evite depoimentos mesmo com autorização."],
  [/(a|o) melhor (psic|terap|profiss)|[úu]nic[ao] (psic|que (resolve|trata))|outros psic[óo]logos n[ãa]o/i, true,
    "Comparação com colegas: o art. 20, f proíbe a autopromoção em detrimento de outros profissionais."],
  [/milagr|segredo|nunca mais|em \d+ dias|mude sua vida|transform\w* (a )?sua vida|chocante|urgente/i, true,
    "Tom sensacionalista: o art. 20, h proíbe a divulgação sensacionalista."],
  [/tar[ôo]|astrolog|reiki|constela[çc]/i, true,
    "Prática fora da psicologia: o art. 20, c permite divulgar só técnicas reconhecidas pela profissão (a constelação familiar é tratada como incompatível na Nota Técnica CFP 01/2023)."],
  [/\bDra?\.\s/, false, "Dr. ou Dra. só para quem tem doutorado (art. 20, b)."],
  [/\b(deus|jesus|igreja|b[íi]bli|ora[çc][ãa]o|crist[ãa]o)\b/i, false,
    "Referência religiosa: a Resolução CFP 07/2023 proíbe usar crença religiosa como propaganda ou associar o título a ela."],
];

export function verificar(texto: string, perfil: { crp: string; titulo_prof: string; nome: string }): Aviso[] {
  const out: Aviso[] = [];
  if (!perfil.crp.trim()) out.push({ grave: true, texto: `Sem CRP: toda divulgação leva o nome completo e o número do CRP (art. 20, a). Preencha em ${ondeConfig("consultorio")}.` });
  if (!perfil.titulo_prof) out.push({ grave: false, texto: "Escolha como assinar, psicóloga ou psicólogo, em Divulgação, Link na bio: a Resolução CFP 03/2007 pede a palavra junto do CRP." });
  for (const [re, grave, msg] of REGRAS) if (re.test(texto)) out.push({ grave, texto: msg });
  if (/suic[íi]d/i.test(texto) && !/188/.test(texto)) out.push({ grave: false, texto: "Ao falar de suicídio, inclua onde buscar ajuda: CVV 188, gratuito, 24 horas." });
  return out;
}
