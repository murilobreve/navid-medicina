import { useEffect, useState, type ReactNode } from "react";
import { Archive, Building2, CalendarCheck, ChartColumn, ChartLine, CircleCheck, CircleHelp, ClipboardList, Compass, DatabaseBackup, FileDown, FileText, FileUp, FolderOpen,
  Gift, Globe, Headset, History, Hourglass, KeyRound, Landmark, LayoutGrid, ListOrdered, Lock, Mail, MessagesSquare, PenLine, QrCode, Receipt, Repeat, Scale,
  Smartphone, Sparkles, Stamp, UsersRound, Wallet, WandSparkles, type LucideIcon } from "lucide-react";
import { api } from "../lib/api";
import { onLink } from "../lib/router";
import { aplicarMarca } from "../lib/marca";
import { Assinatura, Cena, Emblema, Icone, Simbolo, temEmblema, type NomeIcone } from "../components/Desenhos";
import type { AbordagemResumo } from "../lib/types";
import { Inclui, PRECO_BASICO, reais } from "./Plano";

/** Where the footer's contact links go. Empty: the link shows as "em breve" until the address is decided. */
const CONTATO = { duvidas: "", whatsapp: "", email: "", instagram: "", suporte: "" };

/** What the platform does, by area: the cards of Navid's public page. */
const AREAS: { titulo: string; icone: NomeIcone; cards: [LucideIcon, string, string][] }[] = [
  { titulo: "Gestão inteligente da clínica", icone: "agenda", cards: [
    [CalendarCheck, "Sua agenda, sob controle", "Organize consultas, visualize horários e acompanhe sua rotina em uma agenda inteligente."],
    [LayoutGrid, "Tudo em um só lugar", "Centralize pacientes, atendimentos, finanças e atividades em um único ambiente."],
    [Repeat, "Menos tarefas repetitivas", "Automatize lembretes, confirmações e rotinas administrativas."],
    [UsersRound, "Sua equipe, organizada", "Gerencie secretários e colaboradores com funções e permissões específicas."],
    [FileUp, "Mude sem começar do zero", "Importe dados clínicos e financeiros de outros sistemas para facilitar sua migração."],
    [ListOrdered, "Lista de espera inteligente", "Organize pacientes em espera e facilite o preenchimento de horários liberados por cancelamentos."],
  ] },
  { titulo: "Gestão financeira e tributária", icone: "financeiro", cards: [
    [Wallet, "Finanças sem complicação", "Centralize receitas, despesas, pagamentos e cobranças."],
    [ChartLine, "Seu fluxo de caixa, mais claro", "Acompanhe entradas, saídas e resultados para planejar suas finanças com segurança."],
    [Landmark, "Tributos sem mistério", "Acesse orientações fiscais e tributárias, inclusive para quem está começando a carreira."],
    [Receipt, "Recibos mais simples", "Organize recibos e informações relacionadas às obrigações do Receita Saúde."],
    [QrCode, "Pagamentos facilitados", "Receba pagamentos via Pix e acompanhe os recebimentos de sua clínica."],
    [ChartColumn, "Sua clínica em números", "Visualize indicadores de faturamento, atendimentos, cancelamentos e desempenho financeiro."],
  ] },
  { titulo: "Prática clínica e acompanhamento psicológico", icone: "prontuario", cards: [
    [FolderOpen, "Prontuários sempre organizados", "Registre evoluções, anexe documentos e acompanhe o histórico clínico de cada paciente."],
    [Compass, "Sua abordagem, seu jeito de trabalhar", "Personalize registros e acompanhamento conforme sua abordagem psicológica."],
    [ClipboardList, "Avaliações em um só lugar", "Organize escalas, instrumentos e questionários psicológicos autorizados."],
    [FileText, "Documentos sem começar do zero", "Elabore declarações, relatórios, laudos e outros documentos com modelos estruturados."],
    [FileDown, "Seus documentos, do seu jeito", "Exporte documentos em Word ou PDF e compartilhe versões autorizadas com seus pacientes."],
  ] },
  { titulo: "Inteligência artificial e produtividade", icone: "automacoes", cards: [
    [Sparkles, "Inteligência que trabalha com você", "Utilize um assistente de IA para simplificar tarefas administrativas e documentais."],
    [WandSparkles, "Da evolução ao documento", "Transforme registros selecionados em rascunhos de documentos, sujeitos à sua revisão."],
    [Stamp, "Modelos prontos, com sua identidade", "Personalize documentos e contratos conforme sua prática profissional."],
    [PenLine, "Contratos sem burocracia", "Prepare, encaminhe e organize contratos com assinatura eletrônica."],
    [Hourglass, "Seu tempo de volta", "Reduza tarefas operacionais e dedique mais tempo à sua atuação profissional."],
  ] },
  { titulo: "Experiência personalizada do paciente", icone: "meu-site", cards: [
    [Globe, "Um site com a sua identidade", "Apresente seu trabalho em uma página com suas cores, logo e domínio personalizado."],
    [Smartphone, "Uma plataforma para seus pacientes", "Ofereça um ambiente exclusivo com login individual para cada paciente."],
    [CircleCheck, "Confirmações sem complicação", "Permita que pacientes visualizem e confirmem sessões pelo próprio ambiente digital."],
    [MessagesSquare, "Conexão além da sessão", "Compartilhe orientações e mantenha a comunicação profissional organizada."],
    [Gift, "Cada paciente, uma experiência", "Disponibilize materiais, atividades e documentos autorizados em um espaço individualizado."],
  ] },
  { titulo: "Segurança, ética e suporte", icone: "plano-de-seguranca", cards: [
    [Scale, "Desenvolvido para a Psicologia", "Funcionalidades concebidas considerando normas e exigências éticas do CFP."],
    [Lock, "Sigilo levado a sério", "Proteja informações sensíveis com criptografia e mecanismos avançados de segurança."],
    [Archive, "Registros preservados com cuidado", "Armazene documentos e prontuários respeitando os prazos legais aplicáveis."],
    [KeyRound, "Cada acesso no seu devido lugar", "Defina quem pode ver cada informação e mantenha os dados clínicos sob sigilo."],
    [Headset, "Suporte de verdade", "Receba orientações e atendimento pelo WhatsApp."],
    [DatabaseBackup, "Seus dados, sempre protegidos", "Conte com rotinas de backup e recursos de exportação para preservar e transportar seus registros."],
    [History, "Transparência em cada acesso", "Consulte o histórico de acessos e alterações para acompanhar a utilização dos dados."],
  ] },
  { titulo: "Gestão de clínicas e equipes multiprofissionais", icone: "pacientes", cards: [
    [Building2, "Uma clínica, vários profissionais", "Gerencie múltiplos psicólogos, agendas e permissões em uma estrutura centralizada, preservando o sigilo dos atendimentos."],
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
          <h1>Gestão ágil e inteligente.<br />Experiência personalizada<br />para seus pacientes.</h1>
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
              {a.cards.map(([Ic, t, d]) => (
                <div key={t} className="card lp-card"><span className="lp-card-ic" aria-hidden><Ic size={24} strokeWidth={1.75} /></span><h3>{t}</h3><p>{d}</p></div>
              ))}
            </div>
          </div>
        ))}
      </section>

      {cat.length > 0 && (
        <section className="lp-sec lp-abs">
          <div className="lp-abs-t">
            <h2>Feito para a sua abordagem</h2>
            <p className="muted">Na criação você marca como atende. Os modelos do prontuário, a formulação do caso, o roteiro da sala e o que o paciente preenche no celular mudam com isso.</p>
          </div>
          <ul>
            {cat.map((a) => (
              <li key={a.chave} className="lp-ab">{temEmblema(a.chave) && <Emblema chave={a.chave} largura={52} />}<b>{a.nome}</b></li>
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
