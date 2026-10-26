import type { ReactNode } from "react";
import { Ajuda } from "../../../components/Ajuda";

/** What each field of Impostos means, in plain words, and where the number comes from: for someone who has never dealt
 *  with taxes. One place, so the same field says the same thing in the simulator, the fiscal profile and the receipts. */
const TEXTOS = {
  faturamento: {
    titulo: "Faturamento por mês",
    texto: "Tudo o que você recebe pelos atendimentos num mês comum, antes de pagar qualquer conta: pacientes, convênios e empresas.",
    onde: "No Navid, em Financeiro > Impostos > Resumo, no quadro Receita bruta. Ou some os Pix e pagamentos do mês no extrato do banco. O simulador já começa com a média dos seus últimos três meses.",
  },
  despesas: {
    titulo: "Despesas do livro-caixa",
    texto: "Os gastos para poder atender que a Receita deixa abater do imposto de quem trabalha pelo CPF: aluguel da sala, condomínio, luz, internet, telefone, anuidade do CRP, material de trabalho, secretária. Gastos pessoais não entram, nem a compra de móveis ou computador.",
    onde: "No Navid, em Financeiro > Impostos > Carnê-Leão e livro-caixa. Para uma conta entrar, marque como dedutível em Financeiro > Custos. Guarde os comprovantes por 5 anos.",
  },
  folha: {
    titulo: "Pró-labore por mês",
    texto: "É o \"salário\" que você tira da sua empresa todo mês. Sobre ele há INSS de 11% e Imposto de Renda. Se tiver funcionários, some os salários. Só vale para quem tem empresa.",
    onde: "Ainda não tem empresa? Deixe em branco ou teste um valor. Quem já tem encontra no holerite do pró-labore que o contador envia.",
  },
  contador: {
    titulo: "Contador da empresa",
    texto: "A mensalidade do escritório de contabilidade. Empresa precisa de contador todo mês; quem atende pelo CPF normalmente não. Deixe em branco se não souber.",
    onde: "Peça um orçamento a um ou dois escritórios de contabilidade. Muitos atendem só profissionais de saúde e cobram um valor fixo por mês.",
  },
  iss_pj: {
    titulo: "ISS da empresa",
    texto: "O imposto da prefeitura sobre serviços. Na empresa do Lucro Presumido, é uma porcentagem do que entra, de 2% a 5%. No Simples, ele já vem dentro da guia única (DAS).",
    onde: "No site da prefeitura da sua cidade (procure por \"alíquota ISS psicologia\") ou com o contador. Na dúvida, deixe 2%.",
  },
  cbs: {
    titulo: "CBS de referência",
    texto: "O novo imposto federal sobre serviços, que começa em 2027 no lugar do PIS e da Cofins. A porcentagem final ainda será definida pelo Senado.",
    onde: "Não precisa mexer: o simulador usa a estimativa oficial (cerca de 9,21%) e já aplica a redução de 60% que a lei dá à psicologia.",
  },
  preco: {
    titulo: "Preço da sessão",
    texto: "Quanto você cobra por uma sessão hoje. Serve para ver quanto dos novos impostos sairia de cada sessão em 2027.",
    onde: "No Navid, em Configurações > Atendimento, Valor padrão da sessão. Cada paciente pode ter um valor próprio, no cadastro dele.",
  },
  perfil: {
    titulo: "Pessoa física ou empresa",
    texto: "Pessoa física: você recebe no seu CPF, emite o recibo do Receita Saúde e paga o Carnê-Leão. Empresa: você tem CNPJ, emite nota fiscal e paga pelo Simples Nacional ou pelo Lucro Presumido.",
    onde: "Se você nunca abriu empresa e nenhum contador cuida de um CNPJ seu, é pessoa física.",
  },
  pf_2027: {
    titulo: "CBS e IBS a partir de 2027",
    texto: "Marque para o Navid já somar os novos impostos da reforma nas contas de 2027, como pessoa física contribuinte, a do chamado CNPJ técnico.",
    onde: "Se você recebe mais de R$ 40.500 por ano com os atendimentos, o mais seguro é marcar. Veja em Entenda os tributos > CNPJ técnico.",
  },
  regime: {
    titulo: "Regime da empresa",
    texto: "O jeito como a empresa paga imposto. No Simples Nacional, quase tudo vem numa guia única por mês, o DAS. No Lucro Presumido, os impostos vêm separados.",
    onde: "Pergunte ao seu contador, ou consulte o CNPJ no Portal do Simples Nacional, em Consulta Optantes.",
  },
  cnpj: {
    titulo: "CNPJ",
    texto: "O número da sua empresa, com 14 dígitos.",
    onde: "No cartão CNPJ que o contador envia, ou no site da Receita Federal, em Comprovante de Inscrição.",
  },
  simples_das: {
    titulo: "IBS e CBS dentro ou fora do DAS",
    texto: "Em 2027, a empresa do Simples escolhe: pagar os novos impostos dentro da guia única (DAS), como hoje, ou por fora. Por fora só costuma compensar quando quem paga as sessões é outra empresa.",
    onde: "A escolha é feita pelo contador, no Portal do Simples Nacional. Na dúvida, fique com Dentro do DAS.",
  },
  municipio: {
    titulo: "Cidade onde você atende",
    texto: "É a prefeitura dessa cidade que cobra o seu ISS e define as regras da nota fiscal.",
    onde: "Atende só on-line? Use a cidade do seu endereço profissional, a da sua inscrição na prefeitura.",
  },
  uf: {
    titulo: "Estado",
    texto: "A sigla do estado da cidade onde você atende, com duas letras, como SP ou MG.",
    onde: "É o mesmo do seu endereço profissional.",
  },
  iss_periodo: {
    titulo: "Quando o ISS é cobrado",
    texto: "Se o valor fixo do ISS vem todo mês ou uma vez por ano.",
    onde: "No carnê do ISS: um boleto por mês, ou uma guia por ano (às vezes com a opção de parcelar).",
  },
  iss_modo: {
    titulo: "Como a prefeitura cobra o ISS",
    texto: "Isento: você não paga (por exemplo, o autônomo inscrito em São Paulo). Valor fixo: um valor por mês ou por ano, comum para autônomos. Percentual: uma porcentagem do que você recebe.",
    onde: "No carnê ou boleto do ISS que chega da prefeitura, no site da prefeitura (área do contribuinte, com a sua inscrição municipal) ou com o contador. Se nunca pagou ISS, confirme a sua inscrição com a prefeitura.",
  },
  iss_valor: {
    titulo: "Valor do ISS",
    texto: "Quanto a prefeitura cobra, no valor fixo, por mês ou por ano.",
    onde: "No carnê ou boleto do ISS, ou na área do contribuinte do site da prefeitura.",
  },
  iss_aliquota: {
    titulo: "Alíquota do ISS",
    texto: "A porcentagem do ISS sobre o que você recebe. Pela lei, fica entre 2% e 5%.",
    onde: "No site da prefeitura (procure por \"alíquota ISS psicologia\"), na sua nota fiscal de serviço ou com o contador.",
  },
  iss_dia: {
    titulo: "Vencimento do ISS",
    texto: "O dia em que a guia do ISS vence. Com ele, o Navid põe o ISS nos prazos de impostos.",
    onde: "No carnê ou boleto do ISS.",
  },
  inss: {
    titulo: "Contribuição ao INSS",
    texto: "20%: o plano normal do autônomo, que conta para todas as aposentadorias. 11%: o plano simplificado, só sobre o salário mínimo, que garante a aposentadoria por idade de um salário mínimo. Não contribuo: sem guia de autônomo.",
    onde: "Na guia que você paga (GPS): o código 1007 é o de 20% e o 1163 é o de 11%. Também aparece no app Meu INSS.",
  },
  inss_base: {
    titulo: "Base do INSS",
    texto: "O valor sobre o qual você calcula os 20%. Quem paga sobre o salário mínimo usa R$ 1.621,00.",
    onde: "Divida o valor da sua guia por 0,20. Por exemplo, uma guia de R$ 324,20 é sobre R$ 1.621,00.",
  },
  deducao: {
    titulo: "O que deduzir no Carnê-Leão",
    texto: "Livro-caixa: abate as despesas de trabalho e o INSS. Desconto simplificado: um valor fixo de R$ 607,20 por mês, no lugar das despesas. O que for melhor: o Navid escolhe, mês a mês, o que dá menos imposto.",
    onde: "Na dúvida, deixe O que for melhor.",
  },
  cpf: {
    titulo: "Seu CPF",
    texto: "O seu CPF, que vai em cada recibo do arquivo.",
    onde: "É o mesmo que você usa para entrar no gov.br e no Carnê-Leão Web.",
  },
  registro: {
    titulo: "Registro profissional",
    texto: "O seu número no CRP, como está cadastrado no Carnê-Leão Web. Só precisa se você tiver mais de um registro lá.",
    onde: "No Carnê-Leão Web, nos dados da sua ocupação. Com um registro só, deixe em branco.",
  },
  periodo: {
    titulo: "Período do arquivo",
    texto: "As datas que o arquivo cobre. Para a declaração de Imposto de Renda, normalmente é o ano anterior inteiro, de 1º de janeiro a 31 de dezembro.",
    onde: "Use o período que o seu contador pediu. Os atalhos acima já trazem os mais comuns.",
  },
} satisfies Record<string, { titulo: string; texto: string; onde: string }>;

export type ChaveAjuda = keyof typeof TEXTOS;

/** The small "?" with the text of `k`; `extra` adds a line of the person's own numbers. */
export function AjudaTrib({ k, extra }: { k: ChaveAjuda; extra?: ReactNode }) {
  const t = TEXTOS[k];
  return <Ajuda titulo={t.titulo} onde={t.onde}><p>{t.texto}</p>{extra && <p>{extra}</p>}</Ajuda>;
}
