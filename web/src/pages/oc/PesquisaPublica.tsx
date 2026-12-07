import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, ArrowRight, CheckCircle2, CircleSlash, Clock, EyeOff, ListChecks, RotateCcw, SearchX, Send, Users, WifiOff } from "lucide-react";
import { api, type ApiError } from "../../lib/api";
import { aplicarMarca, type Marca } from "../../lib/marca";
import { Capa, Retrato } from "../../components/Marca";
import { LinksLegais } from "../../components/LinksLegais";
import "./psicossocial.css";

/** The anonymous survey of psychosocial risk factors (NR-1) that a company's workers answer on their phones, by the link
 *  the clinic made (pages/oc/PsicossocialOc). Public, outside the app, no login, in the clinic's colours. It never asks a
 *  name or a contact: only the sector and the answers go (app/psicossocial.py responder). The intro with the sector, then
 *  one statement per screen with the five frequencies as big targets (a tap goes on to the next; the keyboard never
 *  jumps ahead on its own), a review of what is missing, the thank-you. Each step is an entry of the history, so the
 *  phone's Back goes to the previous statement instead of leaving. This device remembers that it answered
 *  (localStorage), with a way out for another person who answers on the same phone. */

interface DadosPesquisa {
  titulo: string; empresa: string; aberta: boolean; clinica: string; marca: Marca; intro: string;
  setores: { id: number; nome: string }[]; itens: { id: string; texto: string }[]; escala: string[];
}
type Etapa = { tipo: "inicio" } | { tipo: "item"; i: number } | { tipo: "revisao" } | { tipo: "enviada"; mensagem: string };

const CHAVE = (token: string) => `navid:pesquisa-respondida:${token}`;
function respondidaAqui(token: string): boolean {
  try { return !!localStorage.getItem(CHAVE(token)); } catch { return false; }
}
function lembrar(token: string, respondida: boolean) {
  try {
    if (respondida) localStorage.setItem(CHAVE(token), "1");
    else localStorage.removeItem(CHAVE(token));
  } catch { /* private mode or blocked storage: the device just won't remember */ }
}

/** "#5" for the fifth statement, "#revisar" for the review, nothing for the intro. */
const hashDe = (e: Etapa) => (e.tipo === "item" ? `#${e.i + 1}` : e.tipo === "revisao" ? "#revisar" : "");
function etapaDoEndereco(n: number): Etapa {
  const h = location.hash.slice(1);
  if (h === "revisar") return { tipo: "revisao" };
  const k = Number(h);
  return Number.isInteger(k) && k >= 1 && k <= n ? { tipo: "item", i: k - 1 } : { tipo: "inicio" };
}
const semPasso = () => location.pathname + location.search;

export default function PesquisaPublica({ slug, token }: { slug: string; token: string }) {
  const [d, setD] = useState<DadosPesquisa | null>(null);
  const [falha, setFalha] = useState<{ msg: string; status?: number } | null>(null);
  const [tentativa, setTentativa] = useState(0);
  const [ja, setJa] = useState(() => respondidaAqui(token));
  const [encerrada, setEncerrada] = useState<string | null>(null);  // closed while the person answered (409): the server's words
  const [etapa, setEtapa] = useState<Etapa>({ tipo: "inicio" });
  const [setor, setSetor] = useState<number | null>(null);
  const [resp, setResp] = useState<Record<string, number>>({});
  const [revisou, setRevisou] = useState(false);  // reached the review once: a changed answer goes back to it
  const [erroSetor, setErroSetor] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [erroEnvio, setErroEnvio] = useState<string | null>(null);
  const n = d?.itens.length ?? 0;
  const nAgora = useRef(0);
  useEffect(() => { nAgora.current = n; });

  // the answers live only on this page: an address with a step (#5) opened again starts from the beginning
  useEffect(() => { if (location.hash) history.replaceState(history.state, "", semPasso()); }, []);
  useEffect(() => {
    let vivo = true;
    setFalha(null);
    api.get<DadosPesquisa>(`/c/${slug}/pesquisa/${token}`).then(
      (x) => { if (!vivo) return; setD(x); setSetor((s) => s ?? (x.setores.length === 1 ? x.setores[0].id : null)); },
      (e: ApiError) => { if (vivo) setFalha({ msg: e.message, status: e.status }); });
    return () => { vivo = false; };
  }, [slug, token, tentativa]);
  useEffect(() => { aplicarMarca(d?.marca ?? null); }, [d]);
  useEffect(() => () => aplicarMarca(null), []);
  useEffect(() => { document.title = d ? `${d.titulo} | ${d.clinica || d.marca.nome_consultorio}` : "Pesquisa anônima"; }, [d]);

  // Back and Forward walk the steps (the address's #); after sending, the thank-you stays. Each person who answers on
  // this device is a "vez" of its own: the steps another person left in the history open the intro, never their answers'
  // places
  const vez = useRef(1);
  useEffect(() => {
    const voltou = () => {
      const minha = (history.state as { psVez?: number } | null)?.psVez === vez.current;
      if (!minha && location.hash) history.replaceState({ psVez: vez.current }, "", semPasso());  // another person's step: the intro, as the address says
      setEtapa((e) => (e.tipo === "enviada" ? e : minha ? etapaDoEndereco(nAgora.current) : { tipo: "inicio" }));
    };
    window.addEventListener("popstate", voltou);
    return () => window.removeEventListener("popstate", voltou);
  }, []);
  const ir = (e: Etapa) => {
    const alvo = semPasso() + hashDe(e);
    if (alvo !== semPasso() + location.hash) history.pushState({ psVez: vez.current }, "", alvo);
    setEtapa(e);
  };
  useEffect(() => { if (etapa.tipo === "revisao") setRevisou(true); }, [etapa]);

  // what the screen shows; when it changes after the person did something, the focus goes to its heading (a screen
  // reader reads the next statement) and the card's top comes into view
  const vista = falha?.status === 404 ? "nao-existe" : !d ? (falha ? "falha" : "carregando")
    : etapa.tipo === "enviada" ? "enviada" : ja ? "ja" : encerrada || !d.aberta ? "encerrada"
      : etapa.tipo === "item" ? `item${etapa.i}` : etapa.tipo;
  const foco = useRef<HTMLElement | null>(null);
  const focar = (el: HTMLElement | null) => { foco.current = el; };
  const cartao = useRef<HTMLDivElement>(null);
  const antes = useRef("");
  useEffect(() => {
    const era = antes.current;
    antes.current = vista;
    if (!era || era === "carregando" || era === "falha") return;  // the page just opened: a reader starts at the top
    foco.current?.focus({ preventScroll: true });
    const c = cartao.current;
    if (c && c.getBoundingClientRect().top < 0) {
      c.scrollIntoView({ block: "start", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    }
  }, [vista]);

  // a tap on an answer goes on to the next statement after a moment (to see it marked); the arrows and the space bar
  // choose without leaving, and Enter goes on
  const ponteiro = useRef(false);
  const espera = useRef(0);
  useEffect(() => () => window.clearTimeout(espera.current), [vista]);

  const respondidas = d ? d.itens.filter((it) => resp[it.id] !== undefined).length : 0;
  const faltam = d ? d.itens.map((it, i) => ({ ...it, i })).filter((it) => resp[it.id] === undefined) : [];
  const seguir = (i: number) => ir(revisou || i + 1 >= n ? { tipo: "revisao" } : { tipo: "item", i: i + 1 });
  const depoisDoToque = (i: number) => {
    if (!ponteiro.current) return;
    ponteiro.current = false;
    window.clearTimeout(espera.current);
    espera.current = window.setTimeout(() => seguir(i), 320);
  };
  const comecar = () => {
    if (!d) return;
    if (d.setores.length > 0 && setor === null) {
      setErroSetor(true);
      document.querySelector<HTMLInputElement>('input[name="ps-setor"]')?.focus();
      return;
    }
    setErroSetor(false);
    ir(faltam.length ? { tipo: "item", i: faltam[0].i } : { tipo: "revisao" });
  };
  const enviar = async () => {
    if (!d || enviando || faltam.length || (d.setores.length > 0 && setor === null)) return;
    setEnviando(true);
    setErroEnvio(null);
    try {
      const r = await api.post<{ ok: boolean; mensagem: string }>(`/c/${slug}/pesquisa/${token}`, { setor_id: setor, respostas: resp });
      lembrar(token, true);
      history.replaceState(history.state, "", semPasso());
      setEtapa({ tipo: "enviada", mensagem: r.mensagem });
    } catch (e) {
      const x = e as ApiError;
      if (x.status === 409) setEncerrada(x.message);
      else if (x.status === 404) setFalha({ msg: x.message, status: 404 });
      else setErroEnvio(x.message);
    } finally {
      setEnviando(false);
    }
  };
  const outraPessoa = () => {
    lembrar(token, false);
    setJa(false);
    setResp({});
    setRevisou(false);
    setErroEnvio(null);
    setErroSetor(false);
    setSetor(d && d.setores.length === 1 ? d.setores[0].id : null);
    vez.current += 1;
    history.replaceState({ psVez: vez.current }, "", semPasso());
    setEtapa({ tipo: "inicio" });
  };

  let conteudo: ReactNode;
  if (vista === "nao-existe") {
    conteudo = (
      <Fim focar={focar} neutro icone={<SearchX size={28} />} titulo="Pesquisa não encontrada">
        <p>{falha?.msg}</p>
      </Fim>
    );
  } else if (vista === "falha") {
    conteudo = (
      <Fim focar={focar} neutro icone={<WifiOff size={28} />} titulo="Não deu para abrir a pesquisa">
        <p>{falha?.msg}</p>
        <button type="button" className="btn primary lg" onClick={() => setTentativa((t) => t + 1)}><RotateCcw size={18} />Tentar de novo</button>
      </Fim>
    );
  } else if (!d) {
    conteudo = (
      <div className="ps-esqueleto" aria-busy="true">
        <span className="sr-only" role="status">Abrindo a pesquisa</span>
        <i style={{ width: "36%" }} /><i style={{ height: 30, width: "88%" }} /><i /><i /><i style={{ width: "64%" }} /><i style={{ height: 52, marginTop: 10 }} />
      </div>
    );
  } else if (etapa.tipo === "enviada") {
    conteudo = (
      <Fim focar={focar} icone={<CheckCircle2 size={30} />} titulo="Resposta enviada">
        <p>{etapa.mensagem}</p>
        <p className="small muted">A empresa vê só o resultado somado por setor, nunca a resposta de uma pessoa. Pode fechar esta página.</p>
        <button type="button" className="ps-discreto" onClick={outraPessoa}>Outra pessoa vai responder neste aparelho</button>
      </Fim>
    );
  } else if (ja) {
    conteudo = (
      <Fim focar={focar} icone={<CheckCircle2 size={30} />} titulo="Você já respondeu neste aparelho">
        <p>Obrigado! A sua resposta foi registrada, sem o seu nome.{d.aberta ? "" : " A pesquisa já foi encerrada."}</p>
        {d.aberta && <button type="button" className="ps-discreto" onClick={outraPessoa}>Outra pessoa vai responder neste aparelho</button>}
      </Fim>
    );
  } else if (encerrada || !d.aberta) {
    conteudo = (
      <Fim focar={focar} neutro icone={<CircleSlash size={28} />} titulo="Esta pesquisa foi encerrada">
        <p>{encerrada ?? "Ela não recebe mais respostas. Obrigado pelo interesse!"}</p>
        <p className="small muted">Ficou alguma dúvida? Fale com o RH da sua empresa.</p>
      </Fim>
    );
  } else if (etapa.tipo === "inicio") {
    conteudo = (
      <>
        <div className="ps-topo">
          <span className="ps-sobre">{d.empresa}</span>
          <h1 ref={focar} tabIndex={-1}>{d.titulo}</h1>
        </div>
        <ul className="ps-fatos" aria-label="Sobre a pesquisa">
          <li><Clock size={15} aria-hidden />{n} afirmações, uns 3 minutos</li>
          <li><EyeOff size={15} aria-hidden />Sem nome nem contato</li>
          <li><Users size={15} aria-hidden />Resultado só somado por setor</li>
        </ul>
        <p>{d.intro}</p>
        {d.setores.length > 1 && (
          <fieldset className="ps-grupo-pub" aria-describedby="ps-setor-dica">
            <legend>Em qual setor você trabalha?</legend>
            <p className="ps-dica" id="ps-setor-dica">Serve só para somar as respostas. Um setor com poucas respostas aparece junto com outros, para ninguém ser identificado.</p>
            <div className="ps-setores">
              {d.setores.map((s) => (
                <label key={s.id} className="ps-opcao">
                  <input type="radio" className="ps-radio" name="ps-setor" value={s.id} checked={setor === s.id}
                    onChange={() => { setSetor(s.id); setErroSetor(false); }} />
                  <span>{s.nome}</span>
                </label>
              ))}
            </div>
            {erroSetor && <p className="ps-erro" role="alert">Escolha o seu setor para começar.</p>}
          </fieldset>
        )}
        {d.setores.length === 1 && <p className="small muted">Setor: <b>{d.setores[0].nome}</b></p>}
        <button type="button" className="btn primary lg ps-largo" onClick={comecar}>{respondidas ? "Continuar" : "Começar"}<ArrowRight size={18} aria-hidden /></button>
      </>
    );
  } else if (etapa.tipo === "item") {
    const i = Math.min(etapa.i, n - 1);
    const item = d.itens[i];
    const atual = resp[item.id];
    conteudo = (
      <>
        <div className="ps-progresso" aria-hidden="true">
          <span className="ps-progresso-txt"><span>Afirmação {i + 1} de {n}</span><span>{respondidas} {respondidas === 1 ? "respondida" : "respondidas"}</span></span>
          <span className="ps-progresso-trilho"><i style={{ width: `${((i + 1) / n) * 100}%` }} /></span>
        </div>
        <p className="ps-eyebrow">Nos últimos 6 meses, com que frequência isto acontece?</p>
        <fieldset className="ps-pergunta" key={item.id}>
          <legend ref={focar} tabIndex={-1}><span className="sr-only">Afirmação {i + 1} de {n}: </span>{item.texto}</legend>
          <div className="ps-opcoes" onPointerDown={() => { ponteiro.current = true; }}
            onKeyDown={(e) => {
              ponteiro.current = false;
              if (e.key === "Enter" && atual !== undefined) { e.preventDefault(); seguir(i); }
            }}>
            {d.escala.map((rotulo, v) => (
              <label key={v} className="ps-opcao">
                <input type="radio" className="ps-radio" name={`ps-${item.id}`} value={v} checked={atual === v}
                  onChange={() => setResp((r) => ({ ...r, [item.id]: v }))} onClick={() => depoisDoToque(i)} />
                <span>{rotulo}</span>
                <span className="ps-freq" aria-hidden="true">{[1, 2, 3, 4].map((k) => <i key={k} className={k <= v ? "on" : undefined} />)}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <div className="ps-nav">
          <button type="button" className="btn" onClick={() => ir(i > 0 ? { tipo: "item", i: i - 1 } : { tipo: "inicio" })}><ArrowLeft size={17} aria-hidden />Voltar</button>
          {revisou
            ? <button type="button" className="btn primary" onClick={() => ir({ tipo: "revisao" })}><ListChecks size={17} aria-hidden />Voltar à revisão</button>
            : <button type="button" className={`btn ${atual !== undefined ? "primary" : ""}`} onClick={() => seguir(i)}>
              {atual !== undefined ? "Próxima" : "Pular"}<ArrowRight size={17} aria-hidden />
            </button>}
        </div>
      </>
    );
  } else {
    const nomeSetor = d.setores.find((s) => s.id === setor)?.nome;
    const semSetor = d.setores.length > 0 && !nomeSetor;  // reached by the history (Back) without passing the intro
    conteudo = (
      <>
        <div className="ps-topo">
          <span className="ps-sobre">{respondidas} de {n} respondidas</span>
          <h1 ref={focar} tabIndex={-1}>Revise e envie</h1>
          <p className="muted">Toque numa afirmação para mudar a resposta.</p>
        </div>
        {faltam.length > 0 && (
          <p className="ps-aviso" role="status">
            {faltam.length === 1 ? "Falta 1 afirmação" : `Faltam ${faltam.length} afirmações`} ({faltam.map((x) => x.i + 1).join(", ")}). Responda para poder enviar.
          </p>
        )}
        {semSetor && <p className="ps-aviso" role="status">Falta escolher o seu setor para poder enviar.</p>}
        {d.setores.length > 1 && (
          <div className="ps-setor-escolhido">
            <span>Setor: <b>{nomeSetor ?? "não escolhido"}</b></span>
            <button type="button" className="btn sm" onClick={() => ir({ tipo: "inicio" })}>{semSetor ? "Escolher o setor" : "Mudar o setor"}</button>
          </div>
        )}
        <ol className="ps-revisao" aria-label="Suas respostas">
          {d.itens.map((it, k) => {
            const v = resp[it.id];
            return (
              <li key={it.id}>
                <button type="button" className={v === undefined ? "falta" : undefined} onClick={() => ir({ tipo: "item", i: k })}>
                  <span className="ps-rev-n">{k + 1}</span>
                  <span className="ps-rev-txt">{it.texto}</span>
                  <span className="ps-rev-resp"><span className="sr-only">Resposta: </span>{v === undefined ? "Sem resposta" : d.escala[v]}</span>
                </button>
              </li>
            );
          })}
        </ol>
        {erroEnvio && <p className="ps-erro" role="alert">{erroEnvio}</p>}
        <button type="button" className="btn primary lg ps-largo" disabled={enviando || faltam.length > 0 || semSetor} onClick={enviar}>
          <Send size={18} aria-hidden />{enviando ? "Enviando..." : "Enviar respostas"}
        </button>
        <p className="tiny muted">Só ficam guardados o setor, as respostas e o dia: nada de nome, e-mail, documento ou endereço de internet (IP).</p>
      </>
    );
  }

  const m = d?.marca ?? null;
  const comCapa = !!m && m.estilo?.pagina !== "simples";
  const clinica = d ? d.clinica || d.marca.nome_consultorio : "";
  return (
    <div className={`ps-pub ${comCapa ? "" : "sem-capa"}`}>
      {comCapa && m && <Capa m={m} className="ps-pub-capa" />}
      {m && <div className="ps-pub-marca"><Retrato m={m} size={36} /><b>{clinica}</b></div>}
      <main id="conteudo" className="ps-pub-main">
        <div className="card ps-pub-card" ref={cartao}>{conteudo}</div>
      </main>
      <footer className="ps-pub-pe">
        {d && <p>Pesquisa anônima feita por {clinica} para {d.empresa}.</p>}
        <LinksLegais />
      </footer>
    </div>
  );
}

/** An end of the way: sent, already answered here, closed, gone, or not loaded. */
function Fim({ icone, neutro, titulo, focar, children }: { icone: ReactNode; neutro?: boolean; titulo: string; focar: (el: HTMLElement | null) => void; children?: ReactNode }) {
  return (
    <div className="ps-fim">
      <span className={`ps-fim-icone ${neutro ? "neutro" : ""}`} aria-hidden="true">{icone}</span>
      <h1 ref={focar} tabIndex={-1}>{titulo}</h1>
      {children}
    </div>
  );
}
