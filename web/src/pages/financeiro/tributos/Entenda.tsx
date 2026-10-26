import { useEffect, type ReactNode } from "react";
import { CheckCircle2, CircleDashed, Clock } from "lucide-react";
import { useAcesso, useApp } from "../../../App";
import { areaPermitida } from "../../../lib/acesso";
import { abreConfig } from "../../../lib/configuracoes";
import { onLink } from "../../../lib/router";
import { Loading } from "../../../components/ui";
import { daqui, linkSecao } from "./comum";
import { SecaoCnpjTecnico } from "./CnpjTecnico";

const REVISADO = "26/10/2026";

/** The sources at the end of a block: one quiet line, names spelled out. */
const Fontes = ({ children }: { children: string }) => <p className="trib-fontes">{/,/.test(children) ? "Fontes" : "Fonte"}: {children}.</p>;

function Bloco({ titulo, children, fontes }: { titulo: string; children: ReactNode; fontes?: string }) {
  return (
    <div className="trib-bloco">
      <h4>{titulo}</h4>
      {children}
      {fontes && <Fontes>{fontes}</Fontes>}
    </div>
  );
}

function Sanfona({ titulo, children, fontes, aberta }: { titulo: string; children: ReactNode; fontes?: string; aberta?: boolean }) {
  return (
    <details className="trib-sanfona" open={aberta}>
      <summary>{titulo}</summary>
      <div className="corpo">
        {children}
        {fontes && <Fontes>{fontes}</Fontes>}
      </div>
    </details>
  );
}

type Situacao = "sim" | "parte" | "breve";
const SIT: Record<Situacao, [string, ReactNode]> = {
  sim: ["No Navid", <CheckCircle2 size={15} key="i" aria-hidden />],
  parte: ["Em parte", <CircleDashed size={15} key="i" aria-hidden />],
  breve: ["Em breve", <Clock size={15} key="i" aria-hidden />],
};

function Oferta({ s, titulo, children, link, rotulo }: { s: Situacao; titulo: string; children?: ReactNode; link?: string; rotulo?: string }) {
  const acesso = useAcesso();
  // a screen the person can't open is no link at all (its text still says what Navid does)
  const [caminho, busca = ""] = (link ?? "").split("?");
  const aba = new URLSearchParams(busca).get("aba");
  if (link && (!areaPermitida(acesso, caminho.split("/")[1] ?? "") || (caminho === "/configuracoes" && !abreConfig(acesso, aba ?? "consultorio"))
    || (aba === "registro" && !acesso.clinico()))) link = undefined;
  return (
    <li className={`trib-oferta-i ${s}`}>
      <span className="sit">{SIT[s][1]}{SIT[s][0]}</span>
      <span className="col" style={{ gap: 2 }}>
        <b>{titulo}</b>
        {children && <span className="small muted">{children}</span>}
        {link && <a className="small" href={link} onClick={onLink(link)}>{rotulo ?? "Abrir"}</a>}
      </span>
    </li>
  );
}

const INDICE: [string, string][] = [["cnpj-tecnico", "CNPJ técnico (2027)"], ["cpf-ou-cnpj", "CPF ou CNPJ?"], ["hoje-e-o-que-vem", "O que vale hoje e o que vem"], ["datas", "Datas próximas"],
  ["oferece", "O que a plataforma oferece"], ["regulatorio", "Regulatório"]];

/** The owner's text on taxes for psychologists, kept whole, in sections a person can scan. */
export default function Entenda() {
  const { ov } = useApp();
  const acesso = useAcesso();
  // a link straight to a part ("#cnpj-tecnico", from the Resumo's card) lands on it once the text is drawn
  const pronto = !!ov;
  useEffect(() => {
    if (!pronto || !location.hash) return;
    const t = window.setTimeout(() => document.getElementById(decodeURIComponent(location.hash.slice(1)))?.scrollIntoView({ block: "start" }), 50);
    return () => window.clearTimeout(t);
  }, [pronto]);
  if (!ov) return <Loading />;
  const hoje = ov.agora;
  const ir = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
  return (
    <article className="trib-texto">
      <div className="callout col" style={{ gap: 4 }}>
        <b>As contas são estimativas para planejar. Confirme com o seu contador.</b>
        <span className="small muted">Revisado em {REVISADO}. As regras da reforma ainda estão saindo: as datas e alíquotas podem mudar.</span>
      </div>
      <nav className="trib-indice" aria-label="Neste texto">
        {INDICE.map(([id, t]) => <button key={id} type="button" className="linkish" onClick={() => ir(id)}>{t}</button>)}
      </nav>

      <SecaoCnpjTecnico hoje={hoje} />

      <section id="cpf-ou-cnpj" aria-labelledby="h-cpf">
        <h2 id="h-cpf">1. CPF ou CNPJ?</h2>
        <Bloco titulo="Não existe obrigação de abrir empresa" fontes="Fenacon (Federação Nacional das Empresas de Serviços Contábeis)">
          <p>O Ministério da Fazenda afirmou que prestar serviço como pessoa física não equipara ninguém a empresa e não obriga a ter CNPJ nem a emitir nota. Virar MEI ou empresa continua sendo, em regra, escolha do trabalhador (“cidadão não é empresa”).</p>
        </Bloco>
        <Bloco titulo="O que muda em 2027 é um CNPJ só de cadastro, não uma empresa" fontes="Portal gov.br, APCD (Associação Paulista de Cirurgiões-Dentistas)">
          <p>A Receita informa que a pessoa física contribuinte de IBS e CBS deverá se inscrever no CNPJ, mas isso não a transforma em pessoa jurídica: o registro serve só para apurar os novos tributos.</p>
          <p>A exigência, prevista para 2026, foi adiada para 1º/01/2027 pelo Decreto 13.075/2026 e pela Resolução CGIBS 13/2026. Um sistema simplificado de inscrição está previsto para novembro de 2026.</p>
        </Bloco>
        <Bloco titulo="O psicólogo pessoa física será contribuinte? Provavelmente sim." fontes="Ministério da Fazenda, sites de contabilidade, Exame, R2 Saúde Contábil">
          <p>A LC 214 considera contribuinte quem fornece serviços de forma profissional, seja a profissão regulamentada ou não.</p>
          <Sanfona titulo="E o nanoempreendedor?">
            <p>A exceção seria o nanoempreendedor: pessoa física com receita abaixo de 50% do limite do MEI, sujeita também às restrições dos §§ 4º e 4º-B do art. 18-A da LC 123, e que não tenha aderido ao MEI. Hoje isso significa menos de R$ 40,5 mil por ano.</p>
            <p>Como psicologia não pode ser MEI, a leitura predominante é que quem exerce profissão regulamentada por conselho, com exigência de diploma superior, não se enquadra como nanoempreendedor.</p>
            <p>Há quem entenda que quem fatura menos de R$ 40.500 por ano fica dispensado mesmo assim.</p>
          </Sanfona>
          <p className="trib-destaque">Para planejar, o mais seguro é tratar o psicólogo pessoa física com atendimento regular como contribuinte a partir de 2027.</p>
        </Bloco>
        <Bloco titulo="Na prática, fora da lei" fontes="Agilize">
          <p>Convênios e empresas costumam exigir NFS-e, o que torna o CNPJ quase obrigatório para quem atende esse público. É uma exigência de contrato, não legal.</p>
        </Bloco>
      </section>

      <section id="hoje-e-o-que-vem" aria-labelledby="h-trib">
        <h2 id="h-trib">2. Tributação: o que vale hoje e o que vem</h2>
        <h3>Atendendo pelo CPF (2026)</h3>
        <Sanfona titulo="Receita Saúde" aberta fontes="APCD, Contmatic, Diário do Comércio">
          <ul>
            <li>É obrigatório desde 1º/01/2025 (IN RFB 2.240/2024). Gera-se um recibo por pagamento, inclusive por parcela, pelo app ou pelo Carnê-Leão Web. Os dados vão para a declaração pré-preenchida do paciente. Nada mudou em 2026.</li>
            <li>O recibo leva os dois CPFs: de quem paga e de quem foi atendido.</li>
            <li>Um representante, como a pessoa da secretaria, pode emitir por procuração no e-CAC. O profissional precisa de gov.br prata ou ouro e de cadastro no Carnê-Leão Web, e há penalidade para recibo não emitido ou com erro.</li>
          </ul>
          <a className="small" href={linkSecao("receita")} onClick={onLink(linkSecao("receita"))}>Ver os pagos sem recibo</a>
        </Sanfona>
        <Sanfona titulo="Carnê-Leão" fontes="Asaas, Freela sem Crise, Estado de Minas">
          <ul>
            <li>Com a Lei 15.270/2025, rendimento de até R$ 5 mil por mês fica sem imposto, e entre R$ 5.000,01 e R$ 7.350 há redução decrescente.</li>
            <li>O DARF tem código 0190 e vence no último dia útil do mês seguinte.</li>
            <li>O livro-caixa segue permitindo deduzir despesas como aluguel da clínica.</li>
          </ul>
          <a className="small" href={linkSecao("carne-leao")} onClick={onLink(linkSecao("carne-leao"))}>Ver o seu ano mês a mês</a>
        </Sanfona>
        <Sanfona titulo="INSS" fontes="Ingracio Advocacia, Barbieri Advogados">
          <ul>
            <li>O autônomo paga 20% sobre um valor entre R$ 1.621 e o teto de R$ 8.475,55 (de R$ 324,20 a R$ 1.695,11), ou 11% do mínimo (R$ 178,31).</li>
            <li>O plano de 11% só garante aposentadoria por idade de um salário mínimo.</li>
          </ul>
        </Sanfona>
        <Sanfona titulo="ISS e nota municipal" fontes="APCD, LegisWeb">
          <p>Dependem da prefeitura, e a NFS-e é um documento diferente, que não substitui o Receita Saúde. Exemplo de São Paulo:</p>
          <ul>
            <li>O autônomo pessoa física inscrito no CCM é isento de ISS, mas precisa manter o cadastro e as obrigações acessórias.</li>
            <li>A NFS-e para pacientes passa a ser obrigatória para pessoa física em 1º/01/2027.</li>
          </ul>
        </Sanfona>

        <h3>Com CNPJ</h3>
        <Sanfona titulo="Simples Nacional e Fator R" fontes="sites de contabilidade">
          <p>Psicólogo não pode ser MEI. No Simples, a atividade cai no Anexo V (a partir de 15,5%), ou no Anexo III quando a folha chega a 28% do faturamento (Fator R), com alíquota inicial de 6%.</p>
          <a className="small" href={linkSecao("simulador")} onClick={onLink(linkSecao("simulador"))}>Simular o Fator R</a>
        </Sanfona>
        <Sanfona titulo="Registro no CRP e CNAE" fontes="Assecon Contabilidade">
          <p>A empresa também precisa de registro no CRP. O CNAE usual é 8650-0/03.</p>
        </Sanfona>
        <Sanfona titulo="DMED" fontes="NetCPA">
          <p>Entrega até o último dia útil de fevereiro. O autônomo individual não é equiparado a pessoa jurídica, mas vários profissionais da mesma formação recebendo por um só podem ser.</p>
        </Sanfona>
        <Sanfona titulo="Dividendos e imposto mínimo" fontes="Conjur (Consultor Jurídico)">
          <ul>
            <li>Desde janeiro de 2026 há retenção de 10% quando a mesma empresa paga mais de R$ 50 mil no mês à mesma pessoa.</li>
            <li>Também há um imposto mínimo para quem recebe mais de R$ 600 mil por ano.</li>
          </ul>
        </Sanfona>

        <h3>Reforma Tributária (IBS e CBS)</h3>
        <Sanfona titulo="Redução de 60% para a psicologia" aberta fontes="Contabilidade para Psicologia, Conselho Federal de Psicologia, Nomos IA, Ministério da Fazenda">
          <ul>
            <li>A psicologia está no Anexo III da LC 214 (item 17, NBS 1.2301.98.00), com redução de 60%. Segundo o Conselho Federal de Psicologia, vale tanto para pessoa física quanto para pessoa jurídica.</li>
            <li>Na nota, a classificação é o cClassTrib 200029.</li>
            <li>Se duas reduções se aplicarem, prevalece a maior, ou seja, a de 60%, e não a de 30% das profissões regulamentadas.</li>
          </ul>
        </Sanfona>
        <Sanfona titulo="2026: ano-teste" fontes="Portal gov.br">
          <p>É ano-teste, e quem cumpre as obrigações acessórias fica dispensado de recolher.</p>
        </Sanfona>
        <Sanfona titulo="2027: a CBS passa a ser cobrada" aberta fontes="Tax Group, Contadores.cnt.br, Migalhas, R2 Saúde Contábil">
          <ul>
            <li>PIS e Cofins acabam, a CBS passa a ser cobrada e o IBS entra a 0,1% (0,05% estadual mais 0,05% municipal).</li>
            <li>A alíquota da CBS ainda depende de resolução do Senado, com prazo até 15/12. A metodologia do Comitê Gestor usa cerca de 9,21% para a CBS.</li>
            <li>Numa estimativa, isso dá algo como 3,5% a 3,7% sobre a sessão em 2027 (antes de créditos). É um imposto novo para a pessoa física, que hoje não paga PIS nem Cofins. O ISS continua em paralelo até o fim da transição.</li>
            <li>Pelo que está publicado, a pessoa física contribuinte deve passar a emitir Receita Saúde (para o IR) e também NFS-e (para IBS e CBS). Vale acompanhar o sistema de novembro.</li>
          </ul>
          <a className="small" href={linkSecao("simulador")} onClick={onLink(linkSecao("simulador"))}>Ver a CBS no preço da sua sessão</a>
        </Sanfona>
      </section>

      <section id="datas" aria-labelledby="h-datas">
        <h2 id="h-datas">Datas próximas</h2>
        <ol className="trib-linha-tempo">
          <li><b>1º/10/2026 <span className="quando">({daqui("2026-10-01", hoje)})</span></b><span>Desde então, a NFS-e com IBS e CBS é obrigatória para a maioria dos serviços. Até 31/12, nota sem esses campos ainda não é rejeitada. Optantes do Simples só passam a preencher esses campos em 1º/01/2027.</span></li>
          <li><b>30/10/2026 <span className="quando">({daqui("2026-10-30", hoje)})</span></b><span>Prazo para empresa do Simples optar por recolher IBS e CBS fora do DAS de janeiro a junho de 2027. O cancelamento pode ser feito de 3/11 a 20/12.</span></li>
          <li><b>1º/01/2027 <span className="quando">({daqui("2027-01-01", hoje)})</span></b><span>CBS cobrada; CNPJ técnico (cadastral) e documento fiscal para pessoa física contribuinte; NFS-e para pessoa física em São Paulo.</span></li>
        </ol>
        <Fontes>Jornal Contábil, PR Advogados</Fontes>
        <a className="small" href={linkSecao("calendario")} onClick={onLink(linkSecao("calendario"))}>Ver todas as datas no calendário</a>
      </section>

      <section id="oferece" aria-labelledby="h-oferece">
        <h2 id="h-oferece">3. O que a plataforma oferece</h2>
        <p>A ideia central é tratar cada pagamento como um evento fiscal e gerar o documento certo conforme o perfil (pessoa física hoje, pessoa física contribuinte em 2027, Simples dentro ou fora do DAS, Lucro Presumido) e o município. Abaixo, o que já está no Navid.</p>
        <h3>Fiscal para quem atende pelo CPF</h3>
        <ul className="trib-oferta">
          <Oferta s="sim" titulo="Receita Saúde a partir de cada pagamento" link={linkSecao("receita")} rotulo="Abrir o Receita Saúde">Com os dois CPFs, um recibo por pagamento ou parcela, a fila de pagos sem recibo e o passo a passo para a secretaria emitir por procuração.</Oferta>
          <Oferta s="breve" titulo="Emissão automática do recibo">A Receita ainda não permite emitir o recibo por outros sistemas. Há fornecedores privados que automatizam a emissão; é preciso avaliar segurança, LGPD e risco de a integração quebrar. Por enquanto o Navid prepara os dados e você emite. <span className="trib-fontes-in">Fonte: Rebots.</span></Oferta>
          <Oferta s="sim" titulo="Livro-caixa com comprovantes anexados, cálculo do Carnê-Leão já com o redutor de 2026 e lembrete do DARF 0190" link={linkSecao("carne-leao")} rotulo="Ver o Carnê-Leão">O ano mês a mês, com as despesas de cada mês e o DARF no calendário. Cada conta de Custos aceita a foto do comprovante, e o livro-caixa mostra o comprovante de cada despesa que tiver um.</Oferta>
          <Oferta s="sim" titulo="Separação entre recebimentos de pacientes e de empresas, que já chegam com retenção" link={linkSecao("resumo")} rotulo="Ver o resumo do mês">No fluxo de caixa, diga se quem pagou foi uma pessoa ou uma empresa: o que vem de empresa fica fora do Carnê-Leão.</Oferta>
          <Oferta s="sim" titulo="INSS (20% ou 11%) e ISS configurável por município (isento, fixo ou percentual)">No seu perfil fiscal, no Resumo.</Oferta>
        </ul>
        <h4 className="trib-oferta-h">Preparação para 2027</h4>
        <ul className="trib-oferta">
          <Oferta s="breve" titulo="Passo a passo do CNPJ técnico">Quando sair o sistema de inscrição, previsto para novembro de 2026.</Oferta>
          <Oferta s="breve" titulo="NFS-e com NBS e cClassTrib gerada do mesmo pagamento" />
          <Oferta s="sim" titulo="Simulação da CBS no preço da sessão" link={linkSecao("simulador")} rotulo="Abrir o simulador" />
        </ul>
        <h3>Fiscal para quem tem CNPJ</h3>
        <ul className="trib-oferta">
          <Oferta s="breve" titulo="NFS-e no padrão nacional, com certificado digital e regras por regime" />
          <Oferta s="sim" titulo="Acompanhamento do Fator R e estimativa do DAS" link={linkSecao("simulador")} rotulo="Abrir o simulador" />
          <Oferta s="sim" titulo="Simulador comparando pessoa física, Simples dentro ou fora do DAS e Presumido" link={linkSecao("simulador")} rotulo="Abrir o simulador" />
          <Oferta s="sim" titulo="Exportação da DMED" link={linkSecao("contador")} rotulo="Baixar a DMED">Em CSV, por CPF de quem pagou e de quem foi atendido.</Oferta>
          <Oferta s="sim" titulo="Alertas de dividendos acima de R$ 50 mil por mês e de renda anual acima de R$ 600 mil">No Resumo, quando acontecer.</Oferta>
        </ul>
        <h3>Financeiro</h3>
        <ul className="trib-oferta">
          <Oferta s="parte" titulo="Fluxo completo: agenda, cobrança (Pix, cartão, link), conciliação e documento fiscal automático" link="/financeiro?aba=fluxo" rotulo="Abrir o fluxo de caixa">Agenda, cobrança com o Pix e fluxo de caixa já estão no Financeiro. Pagamentos por cartão e link são registrados, mas a cobrança por eles, a conciliação com o banco e o documento fiscal automático ainda não.</Oferta>
          <Oferta s="sim" titulo="Pacotes, parcelas, faltas e inadimplência" link="/financeiro?aba=cobranca" rotulo="Abrir a cobrança">Um pacote pago de uma vez quita várias sessões; entradas e contas se repetem ou se parcelam por mês; a falta fica marcada na cobrança; e as atrasadas aparecem em Cobrança e nas pendências do dia.</Oferta>
          <Oferta s="parte" titulo="Faturamento de convênios no padrão TISS, controle de glosas e relatório para reembolso" link="/financeiro?aba=cobranca" rotulo="Abrir a cobrança">Convênios, guias e glosas no Financeiro, com a planilha do lote, e o relatório que o paciente particular manda ao plano para o reembolso. O arquivo XML do padrão TISS ainda não.</Oferta>
          <Oferta s="sim" titulo="Prazos de impostos com lembretes e exportação para o contador" link={linkSecao("calendario")} rotulo="Abrir os prazos" />
        </ul>
      </section>

      <section id="regulatorio" aria-labelledby="h-reg">
        <h2 id="h-reg">Regulatório (CFP e LGPD)</h2>
        <ul className="trib-oferta">
          <Oferta s="parte" titulo="Prontuário" link="/pacientes" rotulo="Ver os pacientes">O registro documental é obrigatório pela Resolução CFP 01/2009, com guarda mínima de 5 anos e exportação caso a clínica feche. No Navid, o prontuário de cada paciente é montado no formato da resolução e fica guardado; exportar a clínica inteira de uma vez ainda não. <span className="trib-fontes-in">Fonte: Conselho Federal de Psicologia.</span></Oferta>
          <Oferta s="sim" titulo="Documentos" link="/pacientes" rotulo="Ver os pacientes">Modelos conforme a Resolução CFP 06/2019, cuja assinatura é ato exclusivo do psicólogo: declaração, comprovante e carta no papel da clínica. <span className="trib-fontes-in">Fonte: PsiNota.</span></Oferta>
          <Oferta s="sim" titulo="Atendimento online" link="/configuracoes?aba=contrato" rotulo="Ver o contrato">A Resolução CFP 09/2024 acabou com o cadastro no e-Psi e exige contrato de prestação de serviços. Tudo o que for feito deve ser registrado no prontuário. No Navid, o paciente aceita o contrato antes da primeira sessão. <span className="trib-fontes-in">Fontes: Conselho Regional de Psicologia de Santa Catarina, Atos Oficiais.</span></Oferta>
        </ul>
        <h3>LGPD: dado de saúde é sensível</h3>
        <ul className="trib-oferta">
          <Oferta s="sim" titulo="Criptografia" link="/configuracoes?aba=transcricao" rotulo="Ver a transcrição">As transcrições das sessões são cifradas antes de serem guardadas.</Oferta>
          <Oferta s="sim" titulo="Autenticação em dois fatores">Um código por e-mail e celular ao entrar de um aparelho novo.</Oferta>
          <Oferta s="sim" titulo="Trilha de auditoria" link="/automacoes?aba=registro" rotulo="Ver o registro de atividade">O registro de atividade guarda o que acontece na clínica.</Oferta>
          <Oferta s="sim" titulo="Secretária sem acesso ao prontuário" link="/configuracoes?aba=equipe" rotulo="Abrir a equipe">Cada pessoa da equipe entra com o próprio e-mail e não vê nada clínico, a menos que você libere. Não compartilhe a sua senha.</Oferta>
          <Oferta s="breve" titulo="Contrato de operador e plano para incidentes" />
        </ul>
        {acesso.master && <a className="small" href="/configuracoes?aba=seguranca" onClick={onLink("/configuracoes?aba=seguranca")}>Conferir o checklist da sua clínica, em Configurações, Segurança</a>}
      </section>
    </article>
  );
}
