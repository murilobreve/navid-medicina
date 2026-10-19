import { useEffect, useState, type ReactNode } from "react";
import { CircleHelp, Headset, Mail } from "lucide-react";
import { api } from "../lib/api";
import { onLink } from "../lib/router";
import { aplicarMarca } from "../lib/marca";
import { Assinatura, Cena, Emblema, Icone, Simbolo, temEmblema, type NomeIcone } from "../components/Desenhos";
import type { AbordagemResumo } from "../lib/types";
import { Inclui, PRECO_BASICO, reais } from "./Plano";

/** Where the footer's contact links go. Empty: the link shows as "em breve" until the address is decided. */
const CONTATO = { duvidas: "", whatsapp: "", email: "", instagram: "", suporte: "" };

/** What the platform does, by area: the cards of Navid's public page. */
const AREAS: { titulo: string; icone: NomeIcone; cards: [string, string][] }[] = [
  { titulo: "Gestão inteligente da clínica", icone: "agenda", cards: [
    ["Sua agenda, sob controle", "Organize consultas, visualize horários e acompanhe sua rotina em uma agenda inteligente."],
    ["Tudo em um só lugar", "Centralize pacientes, atendimentos, finanças e atividades em um único ambiente."],
    ["Menos tarefas repetitivas", "Automatize lembretes, confirmações e rotinas administrativas."],
    ["Sua equipe, organizada", "Gerencie secretários e colaboradores com funções e permissões específicas."],
    ["Mude sem começar do zero", "Importe dados clínicos e financeiros de outros sistemas para facilitar sua migração."],
    ["Lista de espera inteligente", "Organize pacientes em espera e facilite o preenchimento de horários liberados por cancelamentos."],
  ] },
  { titulo: "Gestão financeira e tributária", icone: "financeiro", cards: [
    ["Finanças sem complicação", "Centralize receitas, despesas, pagamentos e cobranças."],
    ["Seu fluxo de caixa, mais claro", "Acompanhe entradas, saídas e resultados para planejar suas finanças com segurança."],
    ["Tributos sem mistério", "Acesse orientações fiscais e tributárias, inclusive para quem está começando a carreira."],
    ["Recibos mais simples", "Organize recibos e informações relacionadas às obrigações do Receita Saúde."],
    ["Pagamentos facilitados", "Receba pagamentos via Pix e acompanhe os recebimentos de sua clínica."],
    ["Sua clínica em números", "Visualize indicadores de faturamento, atendimentos, cancelamentos e desempenho financeiro."],
  ] },
  { titulo: "Prática clínica e acompanhamento psicológico", icone: "prontuario", cards: [
    ["Prontuários sempre organizados", "Registre evoluções, anexe documentos e acompanhe o histórico clínico de cada paciente."],
    ["Sua abordagem, seu jeito de trabalhar", "Personalize registros e acompanhamento conforme sua abordagem psicológica."],
    ["Avaliações em um só lugar", "Organize escalas, instrumentos e questionários psicológicos autorizados."],
    ["Documentos sem começar do zero", "Elabore declarações, relatórios, laudos e outros documentos com modelos estruturados."],
    ["Seus documentos, do seu jeito", "Exporte documentos em Word ou PDF e compartilhe versões autorizadas com seus pacientes."],
  ] },
  { titulo: "Inteligência artificial e produtividade", icone: "automacoes", cards: [
    ["Inteligência que trabalha com você", "Utilize um assistente de IA para simplificar tarefas administrativas e documentais."],
    ["Da evolução ao documento", "Transforme registros selecionados em rascunhos de documentos, sujeitos à sua revisão."],
    ["Modelos prontos, com sua identidade", "Personalize documentos e contratos conforme sua prática profissional."],
    ["Contratos sem burocracia", "Prepare, encaminhe e organize contratos com assinatura eletrônica."],
    ["Seu tempo de volta", "Reduza tarefas operacionais e dedique mais tempo à sua atuação profissional."],
  ] },
  { titulo: "Experiência personalizada do paciente", icone: "meu-site", cards: [
    ["Um site com a sua identidade", "Apresente seu trabalho em uma página com suas cores, logo e domínio personalizado."],
    ["Uma plataforma para seus pacientes", "Ofereça um ambiente exclusivo com login individual para cada paciente."],
    ["Confirmações sem complicação", "Permita que pacientes visualizem e confirmem sessões pelo próprio ambiente digital."],
    ["Conexão além da sessão", "Compartilhe orientações e mantenha a comunicação profissional organizada."],
    ["Cada paciente, uma experiência", "Disponibilize materiais, atividades e documentos autorizados em um espaço individualizado."],
  ] },
  { titulo: "Segurança, ética e suporte", icone: "plano-de-seguranca", cards: [
    ["Desenvolvido para a Psicologia", "Funcionalidades concebidas considerando normas e exigências éticas do CFP."],
    ["Sigilo levado a sério", "Proteja informações sensíveis com criptografia e mecanismos avançados de segurança."],
    ["Registros preservados com cuidado", "Armazene documentos e prontuários respeitando os prazos legais aplicáveis."],
    ["Cada acesso no seu devido lugar", "Controle permissões e restrinja o acesso a informações clínicas sigilosas."],
    ["Suporte de verdade", "Receba orientações e atendimento pelo WhatsApp."],
    ["Seus dados, sempre protegidos", "Conte com rotinas de backup e recursos de exportação para preservar e transportar seus registros."],
    ["Transparência em cada acesso", "Consulte o histórico de acessos e alterações para acompanhar a utilização dos dados."],
  ] },
  { titulo: "Gestão de clínicas e equipes multiprofissionais", icone: "pacientes", cards: [
    ["Uma clínica, vários profissionais", "Gerencie múltiplos psicólogos, agendas e permissões em uma estrutura centralizada, preservando o sigilo dos atendimentos."],
  ] },
];

function InstagramIcone() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="2" y="2" width="20" height="20" rx="5" /><circle cx="12" cy="12" r="4.2" /><circle cx="17.6" cy="6.4" r="0.6" fill="currentColor" />
    </svg>
  );
}

/** A footer link; with no address yet it stays visible, marked "em breve". */
function Contato({ href, rotulo, children }: { href: string; rotulo: string; children: ReactNode }) {
  if (!href) return <span className="lp-contato breve" title="Em breve" aria-label={`${rotulo}, em breve`}>{children}<span>{rotulo}</span></span>;
  return <a className="lp-contato" href={href} target="_blank" rel="noopener noreferrer" aria-label={rotulo}>{children}<span>{rotulo}</span></a>;
}

/** Navid's public page: what a psychologist gets, by area, the approaches, the price and the way in. */
export default function Landing() {
  useEffect(() => { aplicarMarca(null); document.title = "Navid Plataforma de Psicologia"; }, []);
  const [cat, setCat] = useState<AbordagemResumo[]>([]);
  useEffect(() => { api.get<AbordagemResumo[]>("/abordagens").then(setCat, () => {}); }, []);
  let n = 0;

  return (
    <div className="lp">
      <header className="lp-top">
        <a className="lp-logo" href="/" onClick={onLink("/")} aria-label="Navid, página inicial"><Assinatura largura={130} /></a>
        <nav className="row" style={{ gap: 6 }}>
          <a className="btn ghost lp-largo" href="#recursos">Recursos</a>
          <a className="btn ghost lp-largo" href="#preco">Preço</a>
          <a className="btn ghost" href="/entrar" onClick={onLink("/entrar")}><span className="hide-sm">Já tenho consultório</span><span className="so-cel">Entrar</span></a>
          <a className="btn primary" href="/criar" onClick={onLink("/criar")}>Criar consultório</a>
        </nav>
      </header>

      <section className="lp-hero">
        <div className="lp-hero-t">
          <span className="contexto">NAVID PLATAFORMA DE TECNOLOGIA PARA PSICÓLOGOS</span>
          <h1>Gestão ágil e inteligente.<br />Experiência personalizada para os pacientes.</h1>
          <p className="lp-lead">Tenha tudo o que precisa para gerir sua clínica em um só lugar: agenda inteligente, controle financeiro e tributário e uma página exclusiva com a sua identidade, para oferecer uma experiência mais próxima e personalizada aos seus pacientes.</p>
          <div className="row wrap" style={{ gap: 10 }}>
            <a className="btn primary lg" href="/criar" onClick={onLink("/criar")}>Criar meu consultório</a>
          </div>
          <p className="small muted"><b className="selo-gratis">30 dias grátis, sem cartão.</b></p>
        </div>
        <Cena nome="consultorio-noite" className="lp-cena" />
      </section>

      <section className="lp-sec lp-areas" id="recursos" style={{ paddingTop: 0 }}>
        {AREAS.map((a, i) => (
          <div key={a.titulo} className="lp-area">
            <h2 className="row" style={{ gap: 12 }}><Icone nome={a.icone} size={30} aceso /><span><span className="lp-area-n">{i + 1}.</span> {a.titulo}</span></h2>
            <div className="lp-recursos">
              {a.cards.map(([t, d]) => {
                n += 1;
                return <div key={t} className="card"><span className="lp-card-n num">{String(n).padStart(2, "0")}</span><h3>{t}</h3><p>{d}</p></div>;
              })}
            </div>
          </div>
        ))}
      </section>

      <section className="lp-sec lp-semana">
        <h2>O que acontece em volta de cada sessão</h2>
        <dl>
          <div><dt>Antes</dt><dd>Lembrete no WhatsApp com o botão de confirmar. No dia anterior, o paciente faz o check-in pelo celular: como está chegando e o que quer trazer. Na hora, testa a câmera e respira um minuto antes de entrar.</dd></div>
          <div><dt>Na sessão</dt><dd>Vídeo direto do seu computador para o celular do paciente, criptografado e sem gravação. Ao lado, o check-in, o plano de crise, o roteiro da sua abordagem e as anotações que viram evolução quando você encerra.</dd></div>
          <div><dt>Depois</dt><dd>Duas perguntas no celular: se a pessoa se sentiu ouvida e se vocês trabalharam no que importa. Uma nota baixa vira aviso para você puxar o assunto na próxima vez.</dd></div>
          <div><dt>Entre as sessões</dt><dd>Tarefas, registros e até três perguntas do dia escritas por vocês. PHQ-9 e GAD-7 com a curva e um aviso quando alguém está melhorando menos que o esperado. O plano de segurança fica no celular, com o CVV e as pessoas da lista a um toque. E o paciente remarca sozinho, nos seus horários livres, dentro da sua regra.</dd></div>
          <div><dt>Na divulgação</dt><dd>Posts com as suas cores, foto e CRP, um aviso quando o texto vai contra as regras de publicidade do CFP, e a sua página para o link na bio, onde quem chega escolhe um dos seus horários livres. Você confirma com um clique.</dd></div>
          <div><dt>No fim do dia e do mês</dt><dd>Uma lista do que ficou para fazer, Pix em cada sessão, os dados de cada recibo do Receita Saúde prontos para copiar, declarações no seu papel timbrado e a carta de alta, com uma mensagem três meses depois.</dd></div>
        </dl>
      </section>

      {cat.length > 0 && (
        <section className="lp-sec lp-abs">
          <div className="lp-abs-t">
            <h2>Feito para a sua abordagem</h2>
            <p className="muted">Na criação você marca como atende. Os modelos do prontuário, a formulação do caso, o roteiro da sala e o que o paciente preenche no celular mudam com isso.</p>
          </div>
          <ul>
            {cat.map((a) => (
              <li key={a.chave} className="lp-ab">{temEmblema(a.chave) ? <Emblema chave={a.chave} largura={52} /> : <span style={{ width: 52, flex: "none" }} aria-hidden />}<b>{a.nome}</b></li>
            ))}
          </ul>
        </section>
      )}

      <section className="lp-sec lp-preco" id="preco">
        <div className="lp-preco-t">
          <h2>Quanto custa</h2>
          <p className="muted">Um plano com tudo o que o Navid faz. O primeiro mês é por nossa conta: você confirma o seu e‑mail e o seu celular e já começa a atender.</p>
          <p className="muted">Depois do mês grátis, o pagamento é pelo Pix, mês a mês.</p>
        </div>
        <div className="lp-preco-card">
          <span className="chip brand">Primeiro mês grátis, sem cartão</span>
          <div className="col" style={{ gap: 2 }}>
            <h3>Plano Básico</h3>
            <div className="lp-preco-valor"><b className="num">{reais(PRECO_BASICO)}</b><span>por mês</span></div>
          </div>
          <Inclui />
          <a className="btn primary lg" href="/criar" onClick={onLink("/criar")}>Começar o mês grátis</a>
        </div>
      </section>

      <footer className="lp-foot">
        <div className="lp-foot-col">
          <span className="row" style={{ gap: 8 }}><Simbolo largura={34} /><span>Desenvolvido por Navid Plataforma de Tecnologia<sup>®</sup></span></span>
          <span>© {new Date().getFullYear()} Navid Plataforma de Tecnologia. Todos os direitos reservados.</span>
        </div>
        <div className="lp-foot-col">
          <b>Dúvidas</b>
          <Contato href={CONTATO.duvidas} rotulo="Perguntas frequentes"><CircleHelp size={16} aria-hidden /></Contato>
        </div>
        <div className="lp-foot-col">
          <b>Contato</b>
          <Contato href={CONTATO.whatsapp} rotulo="WhatsApp"><Icone nome="contato-whatsapp" size={16} /></Contato>
          <Contato href={CONTATO.email} rotulo="E-mail"><Mail size={16} aria-hidden /></Contato>
          <Contato href={CONTATO.instagram} rotulo="Instagram"><InstagramIcone /></Contato>
        </div>
        <div className="lp-foot-col">
          <b>Suporte</b>
          <Contato href={CONTATO.suporte} rotulo="Falar com o suporte"><Headset size={16} aria-hidden /></Contato>
        </div>
      </footer>
    </div>
  );
}
