import { useEffect, useState, type ReactNode } from "react";
import { BellRing, CalendarCheck, ClipboardList, Ear, FileText, FolderOpen, History, KeyRound, ListOrdered, Lock, Mail, Receipt, Repeat,
  Send, ShieldCheck, Users, type LucideIcon } from "lucide-react";
import { api } from "../lib/api";
import { money } from "../lib/format";
import { onLink } from "../lib/router";
import { aplicarMarca } from "../lib/marca";
import { Assinatura, Cena, Icone, Simbolo, type NomeIcone } from "../components/Desenhos";
import { LinksLegais } from "../components/LinksLegais";
import "../landing.css";

/** What the server says about Navid itself (auth.navid_publico): the team's contacts, when set up, and the plan's price. */
type Navid = { email: string; whatsapp: string; preco: number | null };

/** The rules the clinic answers for, in one line under the headline: what a buyer checks first. */
const NORMAS: [string, string][] = [
  ["NR-7", "PCMSO, ASO e audiometria"], ["NR-1", "PGR e riscos psicossociais"], ["eSocial", "S-2210, S-2220 e S-2240"], ["LGPD", "sigilo médico por área"],
];

/** What the platform does, in four groups of three, each beside a real screen of it. The screens are in public/lp/
 *  (1280 x 800 for a computer, 390 x 780 for a phone). */
const GRUPOS: { id: string; titulo: string; icone: NomeIcone; resumo: string; tela: { src: string; alt: string; cel?: boolean }; itens: [LucideIcon, string, string][] }[] = [
  { id: "rotina", titulo: "O dia da clínica, do pedido ao ASO", icone: "atendimentos",
    resumo: "Cada colaborador que chega entra na fila certa. Cada profissional vê só quem está esperando por ele.",
    tela: { src: "/lp/atendimentos.webp", alt: "A fila de atendimentos do dia no Navid, por etapa" }, itens: [
    [CalendarCheck, "Fila do dia por etapa", "Recepção, triagem, exames complementares, exame clínico e ASO, com o tempo de espera de cada um."],
    [ListOrdered, "Pedidos das empresas", "O RH pede o exame pelo portal; a recepção confirma o horário e imprime a guia com o preparo."],
    [Repeat, "Convocação no prazo", "O próximo periódico de cada colaborador sai do PCMSO e da NR-7, e o aviso ao RH vai pronto."],
  ] },
  { id: "clinica", titulo: "Exame clínico, complementares e ASO dentro da NR-7", icone: "prontuario",
    resumo: "Um prontuário ocupacional por colaborador, com o sigilo de cada área e o ASO conferível por QR code.",
    tela: { src: "/lp/atendimento.webp", alt: "Um atendimento ocupacional no Navid, com a audiometria" }, itens: [
    [FolderOpen, "Prontuário ocupacional", "Anamnese, exame físico e complementares num só lugar. A empresa recebe apto ou inapto, nunca o diagnóstico."],
    [Ear, "Audiometria pelo Anexo II", "Audiograma, classificação e comparação com o exame de referência, com desencadeamento e agravamento apontados."],
    [ClipboardList, "ASO com autenticidade", "O ASO sai com todos os campos da NR-7 e um QR code que qualquer pessoa confere, sem ver o resultado dos exames."],
  ] },
  { id: "sst", titulo: "PCMSO, PGR e eSocial no mesmo lugar", icone: "sst",
    resumo: "Os riscos do PGR definem os exames do PCMSO; os exames feitos viram os eventos do eSocial.",
    tela: { src: "/lp/sst.webp", alt: "O PGR e o PCMSO de uma empresa cliente no Navid" }, itens: [
    [ShieldCheck, "PGR com plano de ação", "Inventário de riscos por setor e função, matriz de probabilidade e severidade e o plano de ação com prazos."],
    [FileText, "PCMSO e relatório analítico", "A matriz de exames por função, o planejamento do ano e o relatório analítico que a NR-7 pede."],
    [Send, "eSocial S-2210, S-2220 e S-2240", "A fila dos eventos com o prazo de cada um e o XML pronto para conferir e transmitir."],
  ] },
  { id: "empresas", titulo: "Um portal e uma fatura para cada empresa", icone: "empresas",
    resumo: "O RH acompanha os colaboradores pelo celular; a clínica fatura cada cliente pelo contrato dele.",
    tela: { src: "/lp/portal.webp", alt: "O portal da empresa cliente no celular", cel: true }, itens: [
    [Users, "Portal do RH", "Cadastro e importação de colaboradores, pedidos de exame, ASOs para baixar e acessos por unidade ou setor."],
    [BellRing, "Vencimentos à vista", "A empresa vê quem está com exame vencido ou a vencer e recebe o relatório antes do prazo."],
    [Receipt, "Faturamento sem planilha", "Por exame, por vida ou mensalidade fixa, com Pix na fatura e o fluxo de caixa da clínica ao lado."],
  ] },
];

/** Security in a few true lines, not more cards. */
const SIGILO: [LucideIcon, string, string][] = [
  [Lock, "Dados no Brasil, criptografados", "Cada clínica num arquivo só dela, em servidores em São Paulo, com cópia de segurança cifrada toda noite."],
  [KeyRound, "Cada acesso no seu lugar", "Médico, enfermagem, fonoaudiologia, engenharia e recepção veem só a sua parte. A empresa recebe só apto ou inapto."],
  [History, "Histórico de acessos", "Quem entrou, quando, e o que abriu: o registro fica com a clínica, para qualquer auditoria."],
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

/** Navid's public page: what an occupational health clinic gets, by area beside real screens, the rules it covers, the price and the way in. */
export default function Landing({ cobranca = false }: { cobranca?: boolean }) {
  useEffect(() => { aplicarMarca(null); document.title = "Navid · Medicina do Trabalho"; }, []);
  const [navid, setNavid] = useState<Navid | null>(null);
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
          <h1>Do pedido do RH<br />ao ASO assinado.<br /><span className="lp-para">Tudo dentro da norma.</span></h1>
          <p className="lp-lead">O sistema da clínica de medicina do trabalho: atendimentos, exames complementares, audiometria, PCMSO, PGR e eSocial
            num só lugar, com a NR-7 e a NR-1 aplicadas em cada passo. Cada empresa cliente acompanha os seus colaboradores pelo próprio portal.</p>
          <div className="row wrap" style={{ gap: 10, alignItems: "center" }}>
            <a className="btn primary lg" href="/criar" onClick={onLink("/criar")}>Criar minha clínica</a>
            <a className="btn lg" href="#recursos">Ver o que o Navid faz</a>
          </div>
          <p className="small muted"><b className="selo-gratis">{oferta}</b></p>
        </div>
        <Cena nome="clinica-ocupacional" className="lp-cena" />
      </section>

      <section className="lp-normas" aria-label="Normas que o Navid acompanha">
        <ul>
          {NORMAS.map(([n, d]) => <li key={n}><b>{n}</b><span>{d}</span></li>)}
        </ul>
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
        <h2 id="lp-sigilo-t">Sigilo médico de verdade</h2>
        <p className="muted lp-sigilo-r">O resultado dos exames fica no prontuário. A empresa recebe o que a lei manda: a conclusão do ASO.</p>
        <ul>
          {SIGILO.map(([Ic, t, d]) => <li key={t}><Ic size={22} strokeWidth={1.75} aria-hidden /><span className="col" style={{ gap: 2 }}><b>{t}</b><span className="muted">{d}</span></span></li>)}
        </ul>
      </section>

      <section className="lp-final" aria-labelledby="lp-final-t">
        <h2 id="lp-final-t">Sua clínica no Navid em 3 minutos</h2>
        <p>Cadastre a clínica, importe as empresas e os colaboradores, e o primeiro atendimento já sai com ASO. {oferta}{cobranca && navid?.preco ? ` Depois, o Plano Básico custa ${money(navid.preco, true)} por mês.` : ""}</p>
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
