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
  { id: "rotina", titulo: "O dia da clínica, do pedido ao ASO", icone: "agenda", resumo: "Agenda e ordem de chegada, cada profissional na sua etapa, o ASO pronto para entregar.",
    tela: { src: "/lp/agenda.webp", alt: "A agenda da semana no Navid" }, itens: [
    [CalendarCheck, "Fila do dia por etapa", "Recepção, triagem de enfermagem, exames complementares, exame clínico e ASO: cada um vê quem está esperando por ele."],
    [Repeat, "Convocação automática", "O Navid calcula o próximo exame de cada colaborador pela NR-7 e pelo PCMSO, e prepara a mensagem para o RH."],
    [ListOrdered, "Pedidos das empresas", "A empresa pede o exame pelo portal e a clínica marca com um clique."],
  ] },
  { id: "clinica", titulo: "Exames, ASO e audiometria com as regras da NR-7", icone: "prontuario", resumo: "Prontuário ocupacional unificado, com o sigilo de cada área.",
    tela: { src: "/lp/prontuario.webp", alt: "O prontuário de um colaborador no Navid" }, itens: [
    [FolderOpen, "Prontuário ocupacional", "Anamnese, exame físico, triagem e exames complementares num só lugar; a enfermagem vê a ficha aberta, a empresa só apto ou inapto."],
    [ClipboardList, "Audiometria pelo Anexo II", "Audiograma, classificação e comparação com o exame de referência (desencadeamento e agravamento) feitas sozinhas."],
    [FileText, "ASO, PCMSO e PGR prontos", "ASO com tudo o que a NR-7 pede, PCMSO com a matriz de exames por função, PGR com inventário de riscos e plano de ação."],
  ] },
  { id: "financeiro", titulo: "eSocial e faturamento sem planilha", icone: "financeiro", resumo: "Os eventos de SST com os prazos e a fatura de cada empresa no fluxo de caixa.",
    tela: { src: "/lp/financeiro.webp", alt: "O financeiro da clínica no Navid" }, itens: [
    [Wallet, "Fatura por empresa", "Por exame, por vida ou mensalidade fixa, com os preços do contrato de cada cliente."],
    [Receipt, "eSocial S-2210, S-2220 e S-2240", "A fila dos eventos com o prazo de cada um e o XML do S-2220 pronto para conferir."],
    [ChartColumn, "Fluxo de caixa e impostos", "O que entrou, o que falta receber, os custos e os impostos da clínica."],
  ] },
  { id: "pacientes", titulo: "Um portal para cada empresa cliente", icone: "meu-site", resumo: "O RH cadastra os colaboradores, pede exames e baixa os ASOs, com a marca da sua clínica.",
    tela: { src: "/lp/paciente.webp", alt: "O portal da empresa no celular", cel: true }, itens: [
    [Globe, "Site e Google", "Página da clínica com os serviços, pronta para aparecer no Google."],
    [Smartphone, "Acessos por setor", "O master da empresa cria os acessos do RH de cada unidade ou setor."],
    [Video, "A Íris, secretária com IA", "Cadastra, marca, convoca e fatura por conversa, e explica as NRs e o eSocial."],
  ] },
];

/** Security in a few true lines, not more cards. */
const SIGILO: [LucideIcon, string, string][] = [
  [Lock, "Dados no Brasil, criptografados", "Cada clínica num arquivo só dela, em servidores em São Paulo, com cópia de segurança cifrada toda noite."],
  [KeyRound, "Cada acesso no seu lugar", "Médico, enfermagem, fono, psicologia, engenharia e recepção veem só a sua parte. A empresa recebe só apto ou inapto."],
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
  useEffect(() => { aplicarMarca(null); document.title = "Navid · Medicina do Trabalho"; }, []);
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
          <span className="contexto">Navid · Medicina do Trabalho</span>
          <h1>A clínica de medicina do trabalho<br /><span className="lp-para">organizada.</span><br />As empresas clientes<br /><span className="lp-para">bem atendidas.</span></h1>
          <p className="lp-lead">Exames ocupacionais e complementares, avaliação psicossocial, PGR, PCMSO e eSocial num só lugar, com as regras da NR-7 e da NR-1 aplicadas sozinhas, um portal para o RH de cada empresa e o financeiro da clínica sem planilha.</p>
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
            <h2>Também para a psicologia</h2>
            <p className="muted">O Navid nasceu para clínicas de psicologia e continua com tudo delas: prontuário por abordagem, sessões e o espaço do paciente.</p>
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
          <span className="row" style={{ gap: 8 }}><Simbolo largura={34} /><span>Navid · Medicina do Trabalho</span></span>
          <span>© {new Date().getFullYear()} Navid · Medicina do Trabalho. Todos os direitos reservados.</span>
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
