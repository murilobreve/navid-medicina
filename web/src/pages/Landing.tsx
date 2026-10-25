import { useEffect, useState, type ReactNode } from "react";
import { CalendarCheck, ChartColumn, ClipboardList, FileText, FolderOpen, Globe, History, KeyRound, ListOrdered, Lock, Mail, Receipt, Repeat,
  Smartphone, Video, Wallet, type LucideIcon } from "lucide-react";
import { api } from "../lib/api";
import { money } from "../lib/format";
import { onLink } from "../lib/router";
import { aplicarMarca } from "../lib/marca";
import { Assinatura, Cena, Emblema, Icone, Simbolo, temEmblema, type NomeIcone } from "../components/Desenhos";
import { LinksLegais } from "../components/LinksLegais";
import type { AbordagemResumo } from "../lib/types";
import "../landing.css";

/** What the server says about Navid itself (auth.navid_publico): the team's contacts, when set up, and the plan's price. */
type Navid = { email: string; whatsapp: string; preco: number | null };

/** What the platform does, in four groups of three, each beside a real screen of it. */
const GRUPOS: { id: string; titulo: string; icone: NomeIcone; resumo: string; tela: { src: string; alt: string; cel?: boolean }; itens: [LucideIcon, string, string][] }[] = [
  { id: "rotina", titulo: "A rotina da clínica, organizada", icone: "agenda", resumo: "Menos tempo com agenda e recado, mais tempo com quem você atende.",
    tela: { src: "/lp/agenda.webp", alt: "A agenda da semana no Navid, com as sessões de cada dia" }, itens: [
    [CalendarCheck, "Agenda inteligente", "Sessões, eventos e bloqueios num só lugar, com sugestão dos melhores horários para cada paciente."],
    [Repeat, "Lembretes que confirmam", "Lembretes automáticos pelo WhatsApp, com um botão para o paciente confirmar a sessão."],
    [ListOrdered, "Pedidos de horário e lista de espera", "Quem escolhe um horário na sua página aparece nos pedidos, e você confirma com um clique. Quem só deixa o contato entra na lista de espera."],
  ] },
  { id: "clinica", titulo: "A prática clínica, do seu jeito", icone: "prontuario", resumo: "Registros que seguem a sua abordagem, com o sigilo que a profissão pede.",
    tela: { src: "/lp/prontuario.webp", alt: "O prontuário de um paciente no Navid, com as evoluções das sessões" }, itens: [
    [FolderOpen, "Prontuário por abordagem", "Evoluções, formulação do caso e plano de tratamento com os modelos da sua abordagem."],
    [ClipboardList, "Escalas e questionários", "O paciente responde pelo celular, e você acompanha a evolução de cada escala."],
    [FileText, "Documentos sem começar do zero", "Declarações, relatórios e laudos com modelos, em Word ou PDF. A IA pode rascunhar, sempre com a sua revisão."],
  ] },
  { id: "financeiro", titulo: "O financeiro sem planilha", icone: "financeiro", resumo: "O que entrou, o que falta receber e o que vai para o imposto, sem planilha.",
    tela: { src: "/lp/financeiro.webp", alt: "O financeiro da clínica no Navid, com o recebido e o que falta receber no mês" }, itens: [
    [Wallet, "Cobranças e Pix", "Cobranças por sessão ou por pacote, Pix para o paciente e os atrasos à vista."],
    [Receipt, "Receita Saúde e nota fiscal", "Recibos organizados para o Receita Saúde e nota fiscal de serviço quando você conecta o emissor."],
    [ChartColumn, "Sua clínica em números", "Faturamento, faltas, ocupação da agenda e custos, mês a mês."],
  ] },
  { id: "pacientes", titulo: "Seus pacientes, com a sua marca", icone: "meu-site", resumo: "Uma experiência com o nome, as cores e o jeito da sua clínica.",
    tela: { src: "/lp/paciente.webp", alt: "O espaço do paciente no celular, com a próxima sessão e o botão para confirmar", cel: true }, itens: [
    [Globe, "Um site com a sua identidade", "Página com as suas cores, a sua foto e os horários livres para marcar a primeira conversa."],
    [Smartphone, "Um espaço para cada paciente", "Login próprio para ver as sessões, confirmar presença, fazer as tarefas e pagar."],
    [Video, "Sala de atendimento on-line", "Sessões por vídeo no navegador, com sala de espera, sem instalar nada."],
  ] },
];

/** Security in a few true lines, not more cards. */
const SIGILO: [LucideIcon, string, string][] = [
  [Lock, "Dados no Brasil, criptografados", "Cada clínica num arquivo só dela, em servidores em São Paulo, com cópia de segurança cifrada toda noite."],
  [KeyRound, "Cada acesso no seu lugar", "A equipe vê só o que a função dela permite. O prontuário fica com você."],
  [History, "Histórico de acessos", "Você vê quem entrou e o que a equipe abriu, quando quiser."],
];

/** On the phone the four groups fold (only their titles show, the first one open): the page stays short. */
function useCelular() {
  const q = "(max-width: 640px)";
  const [cel, setCel] = useState(() => typeof window.matchMedia === "function" && window.matchMedia(q).matches);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const m = window.matchMedia(q), f = () => setCel(m.matches);
    m.addEventListener("change", f);
    return () => m.removeEventListener("change", f);
  }, []);
  return cel;
}

/** A footer contact: only the ones with somewhere to go. */
function Contato({ href, rotulo, children }: { href: string; rotulo: string; children: ReactNode }) {
  return <a className="lp-contato" href={href} target="_blank" rel="noopener noreferrer">{children}<span>{rotulo}</span></a>;
}

/** Navid's public page: what a psychologist gets, by area beside real screens, the approaches, the price and the way in. */
export default function Landing({ cobranca = false }: { cobranca?: boolean }) {
  useEffect(() => { aplicarMarca(null); document.title = "Navid · Plataforma de Psicologia"; }, []);
  const [cat, setCat] = useState<AbordagemResumo[]>([]);
  const [navid, setNavid] = useState<Navid | null>(null);
  useEffect(() => { api.get<AbordagemResumo[]>("/abordagens").then(setCat, () => {}); }, []);
  useEffect(() => { api.get<Navid>("/auth/navid").then(setNavid, () => {}); }, []);
  const cel = useCelular();
  const oferta = cobranca ? "30 dias grátis, sem cartão." : "Gratuito durante a fase de testes.";
  const contatos = navid && (navid.email || navid.whatsapp);

  return (
    <div className="lp">
      <header className="lp-top">
        <a className="lp-logo" href="/" onClick={onLink("/")} aria-label="Navid, página inicial"><Assinatura largura={130} /></a>
        <nav className="row" style={{ gap: 6 }}>
          <a className="btn ghost lp-largo" href="#recursos">Recursos</a>
          <a className="btn ghost" href="/entrar" onClick={onLink("/entrar")}><span className="hide-sm">Já tenho clínica</span><span className="so-cel">Entrar</span></a>
          <a className="btn primary" href="/criar" onClick={onLink("/criar")}>Criar clínica</a>
        </nav>
      </header>

      <main id="conteudo">
      <section className="lp-hero">
        <div className="lp-hero-t">
          <span className="contexto">Navid · Plataforma de Psicologia</span>
          <h1>Gestão ágil e inteligente<br /><span className="lp-para">para você.</span><br />Experiência personalizada<br /><span className="lp-para">para seus pacientes.</span></h1>
          <p className="lp-lead">Tenha tudo o que precisa para gerir sua clínica em um só lugar: agenda inteligente, controle financeiro e tributário e uma página exclusiva com a sua identidade, para oferecer uma experiência mais próxima e personalizada aos seus pacientes.</p>
          <div className="row wrap" style={{ gap: 10 }}>
            <a className="btn primary lg" href="/criar" onClick={onLink("/criar")}>Criar minha clínica</a>
          </div>
          <p className="small muted"><b className="selo-gratis">{oferta}</b></p>
        </div>
        <Cena nome="consultorio-noite" className="lp-cena" />
      </section>

      <section className="lp-sec lp-grupos" id="recursos" aria-label="Recursos">
        {GRUPOS.map((g, i) => {
          const titulo = <h2 id={`lp-${g.id}`} className="row" style={{ gap: 12 }}><Icone nome={g.icone} size={30} aceso /><span>{g.titulo}</span></h2>;
          const corpo = (
            <div className={`lp-grupo-c ${i % 2 ? "inv" : ""}`}>
              <div className="lp-grupo-t">
                {!cel && titulo}
                <p className="muted lp-grupo-r">{g.resumo}</p>
                <ul className="lp-itens">
                  {g.itens.map(([Ic, t, d]) => (
                    <li key={t}><span className="lp-card-ic" aria-hidden><Ic size={22} strokeWidth={1.75} /></span><span className="col" style={{ gap: 2 }}><h3>{t}</h3><p>{d}</p></span></li>
                  ))}
                </ul>
              </div>
              <figure className={`lp-tela ${g.tela.cel ? "cel" : ""}`}>
                <img src={g.tela.src} alt={g.tela.alt} loading="lazy" decoding="async" width={g.tela.cel ? 390 : 1280} height={g.tela.cel ? 780 : 800} />
              </figure>
            </div>
          );
          return cel
            ? <details key={g.id} className="lp-grupo" open={i === 0}><summary>{titulo}</summary>{corpo}</details>
            : <section key={g.id} className="lp-grupo" aria-labelledby={`lp-${g.id}`}>{corpo}</section>;
        })}
      </section>

      <section className="lp-sec lp-sigilo" aria-labelledby="lp-sigilo-t">
        <h2 id="lp-sigilo-t">Sigilo levado a sério</h2>
        <ul>
          {SIGILO.map(([Ic, t, d]) => <li key={t}><Ic size={22} strokeWidth={1.75} aria-hidden /><span className="col" style={{ gap: 2 }}><b>{t}</b><span className="muted">{d}</span></span></li>)}
        </ul>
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

      <section className="lp-final" aria-labelledby="lp-final-t">
        <h2 id="lp-final-t">Crie sua clínica em 3 minutos</h2>
        <p>{oferta}{cobranca && navid?.preco ? ` Depois, o Plano Básico custa ${money(navid.preco, true)} por mês.` : ""}</p>
        <div className="row wrap" style={{ gap: 10, justifyContent: "center" }}>
          <a className="btn primary lg" href="/criar" onClick={onLink("/criar")}>Criar minha clínica</a>
          <a className="btn lg" href="/entrar" onClick={onLink("/entrar")}>Já tenho clínica</a>
        </div>
      </section>
      </main>

      <footer className="lp-foot">
        <div className="lp-foot-col">
          <span className="row" style={{ gap: 8 }}><Simbolo largura={34} /><span>Navid · Plataforma de Psicologia</span></span>
          <span>© {new Date().getFullYear()} Navid · Plataforma de Psicologia. Todos os direitos reservados.</span>
        </div>
        <div className="lp-foot-col">
          <b>Navid</b>
          <LinksLegais mesmaAba />
        </div>
        {contatos && (
          <div className="lp-foot-col">
            <b>Contato</b>
            {navid.whatsapp && <Contato href={`https://wa.me/${navid.whatsapp}`} rotulo="WhatsApp"><Icone nome="contato-whatsapp" size={16} /></Contato>}
            {navid.email && <Contato href={`mailto:${navid.email}`} rotulo={navid.email}><Mail size={16} aria-hidden /></Contato>}
          </div>
        )}
      </footer>
    </div>
  );
}
