import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowRight, BellRing, Mail, QrCode } from "lucide-react";
import { api } from "../lib/api";
import { money } from "../lib/format";
import { onLink } from "../lib/router";
import { aplicarMarca } from "../lib/marca";
import { Assinatura, Icone, Simbolo } from "../components/Desenhos";
import { LinksLegais } from "../components/LinksLegais";
import "../sala.css";
import "../landing.css";

/** What the server says about Navid itself (auth.navid_publico): the team's contacts, when set up, and the plan's price. */
type Navid = { email: string; whatsapp: string; preco: number | null };

/** One worker's morning in the clinic, step by step: what the record on the photograph shows as the track advances.
 *  Demonstration data (the page says so): the names are the example clinic's. */
const PASSOS: { nome: string; curto?: string; hora: string; titulo: string; linhas: [string, string] }[] = [
  { nome: "Recepção", curto: "Chegada", hora: "07:42", titulo: "Chegou e já está na fila", linhas: ["Pedido feito pelo RH no portal da empresa", "Guia impressa com o preparo de cada exame"] },
  { nome: "Triagem", hora: "07:51", titulo: "Triagem lançada pela enfermagem", linhas: ["Pressão 120 × 80, acuidade visual 20/20", "Segue para os exames complementares"] },
  { nome: "Exames", hora: "08:06", titulo: "Audiometria pelo Anexo II", linhas: ["Comparada com o exame de referência", "Sem desencadeamento nem agravamento"] },
  { nome: "Exame clínico", curto: "Clínico", hora: "08:24", titulo: "Com o médico examinador", linhas: ["Anamnese e exame físico no prontuário", "O diagnóstico fica só com o médico"] },
  { nome: "ASO", hora: "08:31", titulo: "ASO assinado", linhas: ["QR code que qualquer pessoa confere", "Evento S-2220 na fila do eSocial"] },
];

/** The rules the clinic answers for: what a buyer checks first. */
const NORMAS: [string, string][] = [
  ["NR-7", "Periodicidade, exames por risco, audiometria pelo Anexo II e todos os campos do ASO."],
  ["NR-1", "PGR com inventário e plano de ação, e os riscos psicossociais avaliados com anonimato."],
  ["eSocial", "S-2210, S-2220 e S-2240 com o prazo de cada um e o arquivo pronto para transmitir."],
  ["LGPD", "Sigilo médico por função: a empresa recebe apto ou inapto, nunca o diagnóstico."],
];

/** The day's queue beside that record: who is at which step now (demonstration data, as the record). */
const FILA: [string, number][] = [["Marcelo Cunha", 1], ["Gustavo Teixeira", 2], ["Renata Freitas", 3]];

type Item = [string, string];
/** What the platform does, in four parts, each beside a real screen of it (public/lp/) or a photograph (public/fotos/). */
const ROTINA: Item[] = [
  ["Fila do dia por etapa", "Recepção, triagem, exames complementares, exame clínico e ASO, com o tempo de espera de cada pessoa."],
  ["Pedidos das empresas", "O RH pede o exame pelo portal; a recepção confirma o horário e imprime a guia com o preparo."],
  ["Convocação no prazo", "O próximo periódico de cada colaborador sai do PCMSO e da NR-7, e o aviso ao RH vai pronto."],
];
const CLINICA: Item[] = [
  ["Prontuário ocupacional", "Anamnese, exame físico e complementares num só lugar, com o sigilo de cada área."],
  ["Audiometria pelo Anexo II", "Audiograma, classificação e comparação com o exame de referência, com o agravamento apontado."],
  ["ASO com autenticidade", "Todos os campos da NR-7 e um QR code que qualquer pessoa confere, sem ver o resultado dos exames."],
];
const SST: Item[] = [
  ["PGR com plano de ação", "Inventário de riscos por setor e função, matriz de probabilidade e severidade e o plano com prazos."],
  ["PCMSO e relatório analítico", "A matriz de exames por função, o planejamento do ano e o relatório analítico que a NR-7 pede."],
  ["eSocial sem susto", "A fila dos eventos com o prazo de cada um e o XML pronto para conferir e transmitir."],
];
const EMPRESAS: Item[] = [
  ["Portal do RH", "Cadastro e importação de colaboradores, pedidos de exame, ASOs para baixar e acessos por unidade ou setor."],
  ["Vencimentos à vista", "A empresa vê quem está com exame vencido ou a vencer e recebe o relatório antes do prazo."],
  ["Faturamento sem planilha", "Por exame, por vida ou mensalidade fixa, com Pix na fatura e o fluxo de caixa da clínica ao lado."],
];
const SIGILO: Item[] = [
  ["Dados no Brasil, criptografados", "Cada clínica num arquivo só dela, em servidores em São Paulo, com cópia de segurança cifrada toda noite."],
  ["Cada acesso no seu lugar", "Médico, enfermagem, fonoaudiologia, engenharia e recepção veem só a sua parte do atendimento."],
  ["Histórico de acessos", "Quem entrou, quando, e o que abriu: o registro fica com a clínica, para qualquer auditoria."],
];

const foto = (nome: string, grande: number, pequena: number) => ({ src: `/fotos/${nome}-${grande}.webp`, srcSet: `/fotos/${nome}-${pequena}.webp ${pequena}w, /fotos/${nome}-${grande}.webp ${grande}w` });

function Itens({ itens }: { itens: Item[] }) {
  return <dl className="lp-itens">{itens.map(([t, d]) => <div key={t}><dt>{t}</dt><dd>{d}</dd></div>)}</dl>;
}

/** The records on the photograph and the track under them: the five steps of one exam. The steps advance on their own
 *  once and rest on the signed ASO; a press on a step (or the arrow keys) takes over. With reduced motion, the last step. */
function Jornada() {
  const parado = typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const ultimo = PASSOS.length - 1;
  const [passo, setPasso] = useState(parado ? ultimo : 0);
  const [sozinho, setSozinho] = useState(!parado);
  const pausa = useRef(false);
  useEffect(() => {
    if (!sozinho) return;
    if (passo === ultimo) { setSozinho(false); return; }
    const t = window.setTimeout(function avanca() { if (pausa.current) window.setTimeout(avanca, 600); else setPasso((p) => Math.min(p + 1, ultimo)); }, 3400);
    return () => window.clearTimeout(t);
  }, [sozinho, passo, ultimo]);
  const p = PASSOS[passo];
  const ir = (i: number) => { setSozinho(false); setPasso(i); };
  const teclas = (e: React.KeyboardEvent) => {
    const d = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    const n = (passo + d + PASSOS.length) % PASSOS.length;
    ir(n);
    (e.currentTarget.children[n] as HTMLElement | undefined)?.focus();
  };
  return (
    <>
      <div className="lp-mesa">
        <div className="lp-ficha sala-ficha" id="lp-ficha" role="tabpanel" aria-labelledby={`lp-passo-${passo}`}
          onPointerEnter={() => { pausa.current = true; }} onPointerLeave={() => { pausa.current = false; }}>
          <div className="lp-ficha-quem">
            <span className="lp-ficha-ini" aria-hidden>AB</span>
            <span><b>André Batista</b><span>Soldador, Metal Vale · Admissional</span></span>
          </div>
          <div className="lp-ficha-passo" key={passo}>
            <div className="lp-ficha-topo">
              <span className="sala-trilho" aria-hidden>{PASSOS.map((x, i) => <i key={x.nome} className={i < passo ? "feito" : i === passo ? "agora" : ""} />)}</span>
              <span className="lp-ficha-hora">{p.hora}</span>
            </div>
            <b className="lp-ficha-titulo">{p.titulo}{passo === ultimo && <span className="sala-selo">Apto</span>}</b>
            <ul>{p.linhas.map((l) => <li key={l}>{l}</li>)}</ul>
          </div>
        </div>
        <div className="lp-fila sala-ficha" aria-hidden>
          <b>Fila de hoje</b>
          <ul>
            {FILA.map(([nome, em]) => (
              <li key={nome}>
                <span>{nome}</span>
                <span className="sala-trilho">{PASSOS.map((x, i) => <i key={x.nome} className={i < em ? "feito" : i === em ? "agora" : ""} />)}</span>
              </li>
            ))}
          </ul>
        </div>
        <div className="lp-aviso sala-ficha" aria-hidden>
          <BellRing size={17} />
          <span><b>3 exames vencem em 30 dias</b><span>O aviso ao RH já está pronto</span></span>
        </div>
      </div>
      <div className="lp-trilho">
        <div className={`lp-trilho-passos ${sozinho ? "sozinho" : ""}`} role="tablist" aria-label="As etapas de um exame ocupacional" onKeyDown={teclas}>
          {PASSOS.map((x, i) => (
            <button key={x.nome} type="button" role="tab" id={`lp-passo-${i}`} aria-selected={i === passo} aria-controls="lp-ficha" aria-label={x.nome} tabIndex={i === passo ? 0 : -1}
              className={i < passo ? "feito" : i === passo ? "agora" : ""} onClick={() => ir(i)}>
              <i aria-hidden /><span className="lp-longo">{x.nome}</span><span className="lp-curto">{x.curto ?? x.nome}</span>
            </button>
          ))}
        </div>
        <span className="lp-demo">Dados de demonstração</span>
      </div>
    </>
  );
}

/** A screen of the system (public/lp/), said to be one: the clinic and the people in it are the example's. */
function Tela({ src, alt, w, h, className = "" }: { src: string; alt: string; w: number; h: number; className?: string }) {
  return (
    <figure className={`lp-fig ${className}`}>
      <figcaption>Tela do Navid, com dados de demonstração</figcaption>
      <div className="sala-tela"><img src={src} alt={alt} loading="lazy" decoding="async" width={w} height={h} /></div>
    </figure>
  );
}

/** A footer contact: only the ones with somewhere to go. */
function Contato({ href, rotulo, children }: { href: string; rotulo: string; children: ReactNode }) {
  return <a className="lp-contato" href={href} target="_blank" rel="noopener noreferrer">{children}<span>{rotulo}</span></a>;
}

/** Navid's public page, for the owner of an occupational health clinic: care happening and the record it produces, the
 *  rules the system applies, its four parts beside real screens, medical secrecy, and the way in. */
export default function Landing({ cobranca = false }: { cobranca?: boolean }) {
  useEffect(() => { aplicarMarca(null); document.title = "Navid · Medicina do Trabalho"; }, []);
  const [navid, setNavid] = useState<Navid | null>(null);
  useEffect(() => { api.get<Navid>("/auth/navid").then(setNavid, () => {}); }, []);
  const oferta = cobranca ? "30 dias grátis, sem cartão." : "Gratuito durante a fase de testes.";
  const contatos = navid && (navid.email || navid.whatsapp);

  return (
    <div className="sala lp">
      <header className="lp-topo sala-largo">
        <a className="lp-logo" href="/" onClick={onLink("/")} aria-label="Navid, página inicial"><Assinatura largura={118} /></a>
        <nav aria-label="Seções da página">
          <a href="#recursos">O que faz</a>
          <a href="#normas">Normas</a>
          <a href="#sigilo">Sigilo</a>
        </nav>
        <div className="lp-topo-acoes">
          <a className="lp-entrar" href="/entrar" onClick={onLink("/entrar")}>Entrar</a>
          <a className="sala-btn pequeno" href="/criar" onClick={onLink("/criar")}>Criar clínica</a>
        </div>
      </header>

      <main id="conteudo">
        <section className="lp-abre sala-largo" aria-labelledby="lp-h1">
          <div className="lp-painel sala-campo">
            <img className="lp-painel-foto" {...foto("exame-pressao", 1400, 700)} sizes="(max-width: 860px) 100vw, 66vw" width={1400} height={933}
              alt="No consultório, a médica mede a pressão de uma trabalhadora sentada à mesa" fetchPriority="high" decoding="async" />
            <div className="lp-fala">
              <h1 id="lp-h1">Do pedido do RH ao ASO assinado.</h1>
              <p className="lp-lead">O sistema da clínica de medicina do trabalho. Fila, exames, audiometria, PCMSO, PGR e eSocial num só lugar,
                com a NR-7 e a NR-1 aplicadas em cada passo.</p>
              <div className="lp-acoes">
                <a className="sala-btn sinal" href="/criar" onClick={onLink("/criar")}>Criar minha clínica <ArrowRight size={18} aria-hidden /></a>
                <a className="sala-btn quieto" href="#recursos">Ver por dentro</a>
              </div>
              <p className="lp-oferta sala-apoio">{oferta}</p>
            </div>
            <Jornada />
          </div>
        </section>

        <section className="lp-normas sala-largo" id="normas" aria-labelledby="lp-normas-t">
          <h2 id="lp-normas-t">A norma já vem aplicada.</h2>
          <dl>
            {NORMAS.map(([n, d]) => <div key={n}><dt>{n}</dt><dd>{d}</dd></div>)}
          </dl>
        </section>

        <div id="recursos" className="lp-partes sala-largo">
          <section className="lp-parte agua empilha" aria-labelledby="lp-rotina">
            <div className="lp-parte-t">
              <h2 id="lp-rotina">O dia da clínica, do pedido ao ASO.</h2>
              <p className="sala-apoio">Cada colaborador que chega entra na fila certa. Cada profissional vê só quem está esperando por ele.</p>
            </div>
            <Itens itens={ROTINA} />
            <Tela className="lp-sangra" src="/lp/fila.webp" w={2184} h={650} alt="A fila do dia no Navid: uma coluna para cada etapa, com quem está em cada uma e a hora em que chegou" />
          </section>

          <section className="lp-parte foto" aria-labelledby="lp-clinica">
            <div className="lp-parte-arte">
              <figure className="sala-foto">
                <img {...foto("medica-atendendo", 1600, 800)} sizes="(max-width: 860px) 100vw, 46vw" width={1600} height={1267} loading="lazy" decoding="async"
                  alt="Médica do trabalho, de jaleco e estetoscópio, sorri para o trabalhador que está atendendo" />
              </figure>
              <Tela className="lp-sobre" src="/lp/audiogramas.webp" w={2020} h={728} alt="Os audiogramas das duas orelhas de um exame, no Navid: orelha direita em vermelho, esquerda em azul" />
            </div>
            <div className="lp-parte-t">
              <h2 id="lp-clinica">Exame clínico e ASO dentro da NR-7.</h2>
              <p className="sala-apoio">Um prontuário ocupacional por colaborador. A empresa recebe apto ou inapto, nunca o diagnóstico.</p>
              <Itens itens={CLINICA} />
            </div>
          </section>

          <section className="lp-parte sala-campo" aria-labelledby="lp-sst">
            <div className="lp-parte-t">
              <h2 id="lp-sst">PCMSO, PGR e eSocial se conversam.</h2>
              <p className="sala-apoio">Os riscos do PGR definem os exames do PCMSO. Os exames feitos viram os eventos do eSocial.</p>
              <Itens itens={SST} />
            </div>
            <Tela className="lp-sangra" src="/lp/inventario.webp" w={2184} h={1130} alt="O inventário de riscos do PGR de uma empresa no Navid, por setor, com o perigo, a fonte e as funções expostas" />
          </section>

          <section className="lp-parte foto inv" aria-labelledby="lp-empresas">
            <div className="lp-parte-t">
              <h2 id="lp-empresas">Um portal e uma fatura para cada empresa.</h2>
              <p className="sala-apoio">O RH acompanha os colaboradores pelo celular. A clínica fatura cada cliente pelo contrato dele.</p>
              <Itens itens={EMPRESAS} />
            </div>
            <div className="lp-parte-arte">
              <figure className="sala-foto alta">
                <img {...foto("rh-computador", 1000, 500)} sizes="(max-width: 860px) 100vw, 36vw" width={1000} height={1250} loading="lazy" decoding="async"
                  alt="Profissional de RH trabalha ao computador numa mesa de escritório" />
              </figure>
              <figure className="lp-fig lp-sobre celular" aria-describedby="lp-portal-legenda">
                <div className="sala-tela celular"><img src="/lp/portal.webp" alt="O portal da empresa no celular, com a lista de colaboradores e a situação de cada exame" loading="lazy" decoding="async" width={390} height={780} /></div>
              </figure>
              <p className="lp-legenda" id="lp-portal-legenda">No celular: tela do Navid, com dados de demonstração</p>
            </div>
          </section>
        </div>

        <section className="lp-sigilo sala-largo" id="sigilo" aria-labelledby="lp-sigilo-t">
          <div className="lp-sigilo-t">
            <h2 id="lp-sigilo-t">Sigilo médico de verdade.</h2>
            <p className="sala-apoio">O resultado dos exames fica no prontuário. A empresa recebe o que a lei manda: a conclusão do ASO, que qualquer pessoa
              confere pelo <QrCode size={17} aria-hidden /> QR code.</p>
          </div>
          <dl>
            {SIGILO.map(([t, d]) => <div key={t}><dt>{t}</dt><dd>{d}</dd></div>)}
          </dl>
        </section>

        <section className="lp-fecha sala-largo" aria-labelledby="lp-fecha-t">
          <div className="lp-painel fecha sala-campo">
            <img className="lp-painel-foto" {...foto("galpao-colete", 1400, 700)} sizes="(max-width: 860px) 100vw, 60vw" width={1400} height={933} loading="lazy" decoding="async"
              alt="Trabalhador de colete refletivo, com o capacete na mão, num galpão" />
            <div className="lp-fala">
              <h2 id="lp-fecha-t">Ponha a sua clínica no Navid.</h2>
              <p className="lp-lead">Cadastre a clínica, traga as empresas e os colaboradores numa planilha, e o primeiro atendimento já sai com ASO.
                {cobranca && navid?.preco ? ` Depois do período grátis, o Plano Básico custa ${money(navid.preco, true)} por mês.` : ""}</p>
              <div className="lp-acoes">
                <a className="sala-btn sinal" href="/criar" onClick={onLink("/criar")}>Criar minha clínica <ArrowRight size={18} aria-hidden /></a>
                <a className="sala-btn quieto" href="/entrar" onClick={onLink("/entrar")}>Já tenho clínica</a>
              </div>
              <p className="lp-oferta sala-apoio">{oferta} Em teste com uma clínica de medicina do trabalho de verdade.</p>
            </div>
          </div>
        </section>
      </main>

      <footer className="lp-pe sala-largo">
        <div>
          <span className="lp-pe-marca"><Simbolo largura={30} /><b>Navid · Medicina do Trabalho</b></span>
          <span>© {new Date().getFullYear()} Navid. Todos os direitos reservados.</span>
          <span>Fotos de banco de imagens.</span>
        </div>
        <div>
          <b>Navid</b>
          <LinksLegais mesmaAba />
        </div>
        {contatos && (
          <div>
            <b>Contato</b>
            {navid.whatsapp && <Contato href={`https://wa.me/${navid.whatsapp}`} rotulo="WhatsApp"><Icone nome="contato-whatsapp" size={16} /></Contato>}
            {navid.email && <Contato href={`mailto:${navid.email}`} rotulo={navid.email}><Mail size={16} aria-hidden /></Contato>}
          </div>
        )}
      </footer>
    </div>
  );
}
