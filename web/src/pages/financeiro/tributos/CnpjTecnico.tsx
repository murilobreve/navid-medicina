import { CalendarClock, Check, X } from "lucide-react";
import { onLink } from "../../../lib/router";
import { brl, daqui, linkSecao } from "./comum";

/** The day the registration starts to be required (Decreto 13.075/2026 and Resolução CGIBS 13/2026). */
export const CNPJ_TECNICO_DESDE = "2027-01-01";
/** Below this a year, the law calls the person a nanoempreendedor (half the MEI's limit): app/tributos.NANOEMPREENDEDOR. */
const NANO = 40_500;
export const LINK_CNPJ_TECNICO = `${linkSecao("entenda")}#cnpj-tecnico`;

/** "CNPJ técnico em 2027": a short card with the date and the way into the full explanation. `receita12`: what came in
 *  over the last 12 months, to say on which side of the limit the person is. */
export function CartaoCnpjTecnico({ hoje, receita12, compacto }: { hoje: string; receita12?: number | null; compacto?: boolean }) {
  return (
    <section className={`card trib-cnpjt ${compacto ? "compacto" : ""}`} aria-labelledby="cnpjt-t">
      <span className="trib-cnpjt-i" aria-hidden><CalendarClock size={20} /></span>
      <div className="col" style={{ gap: 4, minWidth: 0 }}>
        <span className="eyebrow-s">Reforma tributária</span>
        <h2 className="h3" id="cnpjt-t">CNPJ técnico em 2027: o que é</h2>
        <p className="small">
          A partir de <b>1º de janeiro de 2027</b> ({daqui(CNPJ_TECNICO_DESDE, hoje)}), quem atende pelo CPF e recebe mais de R$ 40.500 por
          ano deve fazer uma inscrição no CNPJ, só de cadastro. Não é abrir empresa e não muda o seu Imposto de Renda.
          {!compacto && " O sistema da Receita deve sair em novembro de 2026: até lá, não há nada a fazer."}
        </p>
        {receita12 != null && receita12 > 0 && (
          <p className="small muted">Nos últimos 12 meses, o Navid registrou {brl(receita12)} recebidos: {receita12 > NANO ? "acima do limite de R$ 40.500."
            : "abaixo do limite de R$ 40.500, contando só o que está no Navid."}</p>
        )}
        <a className="small trib-cnpjt-l" href={LINK_CNPJ_TECNICO} onClick={onLink(LINK_CNPJ_TECNICO)}>Entender o CNPJ técnico</a>
      </div>
    </section>
  );
}

/** The full explanation, in Entenda os tributos: what it is, what it is not, who, when, what changes and what to do now. */
export function SecaoCnpjTecnico({ hoje }: { hoje: string }) {
  const simulador = linkSecao("simulador");
  return (
    <section id="cnpj-tecnico" aria-labelledby="h-cnpjt" className="trib-cnpjt-secao">
      <h2 id="h-cnpjt">CNPJ técnico: o que é e o que muda em 2027</h2>
      <p className="trib-destaque">Em uma frase: é um número de CNPJ só para cadastro, que a reforma tributária vai pedir de quem atende pelo
        CPF e passa a pagar os novos impostos sobre serviços. Você continua sendo pessoa física.</p>

      <div className="trib-cnpjt-grade">
        <div className="trib-bloco">
          <h4>O que é</h4>
          <p>“CNPJ técnico” é um apelido do mercado, não um termo da lei. É a inscrição no CNPJ que a Lei Complementar 214/2025 exige das
            pessoas físicas que se tornam contribuintes dos novos impostos sobre consumo: a <b>CBS</b>, federal, e o <b>IBS</b>, de estados e
            municípios. Com ela, a pessoa passa a emitir nota fiscal eletrônica dos serviços.</p>
          <p>Ela não transforma você em empresa: o CPF continua existindo, e o Imposto de Renda continua na pessoa física.</p>
        </div>
        <div className="trib-bloco">
          <h4>O que não é</h4>
          <ul className="trib-nao">
            <li><X size={14} aria-hidden /><span><b>Não é MEI.</b> Psicólogo não pode ser MEI.</span></li>
            <li><X size={14} aria-hidden /><span><b>Não é abrir empresa.</b> Você não vira pessoa jurídica nem precisa escolher regime.</span></li>
            <li><X size={14} aria-hidden /><span><b>Não muda o Imposto de Renda.</b> O Carnê-Leão e a declaração anual seguem como hoje.</span></li>
            <li><X size={14} aria-hidden /><span><b>Não é pago.</b> A inscrição é gratuita e simplificada, pelo que foi anunciado.</span></li>
          </ul>
        </div>
      </div>

      <h3>Quem vai precisar</h3>
      <p>Quem presta serviço de forma habitual como pessoa física, como médicos, dentistas, advogados e psicólogos, com receita acima de
        <b> R$ 40.500 por ano</b>, a metade do limite do MEI.</p>
      <details className="trib-sanfona">
        <summary>E se eu recebo menos que isso?</summary>
        <div className="corpo">
          <p>Abaixo desse valor, a lei chama a pessoa de nanoempreendedor, e ela não é contribuinte de IBS e CBS: não precisa da
            inscrição. Mas há uma dúvida: como psicologia não pode ser MEI, parte dos especialistas entende que essa dispensa não vale
            para profissões regulamentadas. Se você está abaixo do limite, confirme com o seu contador antes de deixar de lado.</p>
        </div>
      </details>

      <h3>Quando</h3>
      <ol className="trib-linha-tempo">
        <li><b>Julho de 2026</b><span>Era a data original. Foi adiada.</span></li>
        <li><b>Novembro de 2026</b><span>A Receita deve abrir um sistema de inscrição simplificado, parecido com o do MEI. Ainda sem dia marcado.</span></li>
        <li><b>1º/01/2027 <span className="quando">({daqui(CNPJ_TECNICO_DESDE, hoje)})</span></b><span>A inscrição passa a ser exigida: Decreto 13.075/2026, para a CBS, e Resolução CGIBS nº 13/2026, para o IBS.</span></li>
      </ol>

      <h3>O que muda na prática</h3>
      <ul>
        <li><b>Fazer a inscrição</b> no sistema da Receita, sem custo.</li>
        <li><b>Emitir nota fiscal eletrônica de serviço</b> (NFS-e), além do recibo do Receita Saúde, que continua para o Imposto de Renda.</li>
        <li><b>Pagar CBS e IBS sobre as sessões</b>, com a redução de 60% que a lei dá à psicologia (LC 214, Anexo III). Em 2027, a estimativa é
          de 3,5% a 3,7% sobre o preço, antes de créditos, e a alíquota final depende do Senado. O ISS continua em paralelo. <a href={simulador} onClick={onLink(simulador)}>Ver quanto isso dá na sua sessão</a></li>
      </ul>

      <div className="callout col trib-agora" style={{ gap: 8 }}>
        <b>O que eu faço agora?</b>
        <ul className="trib-checklist">
          <li><Check size={15} aria-hidden /><span><b>Até novembro de 2026, nada.</b> Não precisa abrir empresa nem pagar nada novo.</span></li>
          <li><Check size={15} aria-hidden /><span><b>Fique de olho no sistema da Receita</b>, previsto para novembro. A data está nos seus prazos de impostos.</span></li>
          <li><Check size={15} aria-hidden /><span><b>Recebe mais de R$ 40.500 por ano?</b> Converse com o seu contador sobre a inscrição e a nota fiscal.</span></li>
          <li><Check size={15} aria-hidden /><span><b>Continue emitindo os recibos do Receita Saúde.</b> Nada muda neles.</span></li>
        </ul>
      </div>

      <p className="small muted">Texto informativo, não é orientação jurídica nem contábil. As regras ainda estão saindo: confirme com o seu contador.</p>
      <p className="trib-fontes">Fontes: Contábeis (contabeis.com.br), Migalhas, Conjur (Consultor Jurídico, 29/07/2026), Reforma Tributária
        (reformatributaria.com), Motor Fiscal, Grupo Fiscoplan, Omie, Agilize, APET (Associação Paulista de Estudos Tributários).</p>
    </section>
  );
}
