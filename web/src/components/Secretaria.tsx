/** Íris, the AI secretary: a button at the corner of every screen of the clinic's area and the conversation it opens.
 *  She looks things up and prepares changes; a change happens only with "Aprovar" on its card (app/secretaria.py).
 *  The microphone uses the browser's own speech recognition (Chrome, Edge, Safari) or, where there is none, records
 *  the message for the server to turn into text; an answer to a spoken message is read aloud, unless muted. */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Check, Mic, MicOff, Pencil, Plus, RotateCcw, SendHorizontal, Trash2, Volume2, VolumeX, X } from "lucide-react";
import { useAcesso } from "../App";
import { api, ApiError } from "../lib/api";
import { navigate, useLocation } from "../lib/router";
import { changed, useConfirmar } from "./ui";
import { linkWhatsapp, numeroWhatsapp } from "./WhatsApp";
import type { EstadoSecretaria, LinkSecretaria, MensagemSecretaria, PropostaSecretaria, ZapSecretaria } from "../lib/types";
import "../secretaria.css";

/* ---------------------------------------------------------------- the browser's voice, both ways */
interface Reconhecimento extends EventTarget {
  lang: string; continuous: boolean; interimResults: boolean;
  start(): void; stop(): void; abort(): void;
  onresult: ((e: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
}
type Construtor = new () => Reconhecimento;
const RECONHECIMENTO = typeof window === "undefined" ? undefined
  : (window as unknown as { SpeechRecognition?: Construtor }).SpeechRecognition ?? (window as unknown as { webkitSpeechRecognition?: Construtor }).webkitSpeechRecognition;
const GRAVA = typeof window !== "undefined" && typeof MediaRecorder !== "undefined" && !!navigator.mediaDevices?.getUserMedia;
const FALA = typeof window !== "undefined" && "speechSynthesis" in window;
const ERROS_VOZ: Record<string, string> = {
  "not-allowed": "O navegador não deixou usar o microfone. Libere o microfone para este site e tente de novo.",
  "audio-capture": "Não encontrei um microfone neste aparelho.",
  network: "O reconhecimento de voz do navegador não respondeu. Confira a internet ou escreva.",
  "language-not-supported": "Este navegador não entende português por voz. Use o Chrome, o Edge ou o Safari, ou escreva.",
};

const guardado = {
  get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
};
const MUDO = "navid:secretaria:mudo";

/** Text for the voice: no asterisks, no list dashes, no links read letter by letter. */
const paraFalar = (t: string) => t.replace(/\*\*/g, "").replace(/^\s*-\s+/gm, "").replace(/https?:\/\/\S+/g, "o link");

function falar(texto: string) {
  if (!FALA) return;
  const u = new SpeechSynthesisUtterance(paraFalar(texto));
  u.lang = "pt-BR";
  const voz = window.speechSynthesis.getVoices().find((v) => v.lang?.toLowerCase().startsWith("pt-br")) ?? window.speechSynthesis.getVoices().find((v) => v.lang?.toLowerCase().startsWith("pt"));
  if (voz) u.voice = voz;
  u.rate = 1.03;
  window.speechSynthesis.cancel();
  window.speechSynthesis.speak(u);
}

/* ---------------------------------------------------------------- her words on screen: paragraphs, lists, bold */
function negrito(t: string): ReactNode[] {
  return t.split(/(\*\*[^*]+\*\*)/g).map((p, i) => p.startsWith("**") && p.endsWith("**") ? <strong key={i}>{p.slice(2, -2)}</strong> : p);
}

/** A link written in the text ([Pagamentos](/configuracoes?aba=pagamentos), in older answers; the server now turns them
 *  into buttons): only a screen of Navid opens, in the page; anything else shows only its words. */
function comLinks(t: string, irPara?: (c: string) => void): ReactNode[] {
  return t.split(/(\[[^\]\n]{1,80}\]\(\s*\/[^)\s]*\s*\))/g).map((p, i) => {
    const m = p.match(/^\[([^\]]+)\]\(\s*(\/[^)\s]*)\s*\)$/);
    if (!m) return <span key={i}>{negrito(p)}</span>;
    if (!irPara || !/^\/[\w\-/]*(\?[\w=&\-%.]*)?$/.test(m[2])) return <span key={i}>{m[1]}</span>;
    return <a key={i} href={m[2]} onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return; e.preventDefault(); irPara(m[2]); }}>{m[1]}</a>;
  });
}

function Texto({ t, irPara }: { t: string; irPara?: (c: string) => void }) {
  const blocos: ReactNode[] = [];
  let lista: string[] = [];
  const fecharLista = () => {
    if (lista.length) blocos.push(<ul key={`l${blocos.length}`}>{lista.map((x, i) => <li key={i}>{comLinks(x, irPara)}</li>)}</ul>);
    lista = [];
  };
  for (const linha of t.split("\n")) {
    const m = linha.match(/^\s*[-•]\s+(.*)$/);
    if (m) { lista.push(m[1]); continue; }
    fecharLista();
    if (linha.trim()) blocos.push(<p key={`p${blocos.length}`}>{comLinks(linha, irPara)}</p>);
  }
  fecharLista();
  return <>{blocos}</>;
}

/* ---------------------------------------------------------------- the button and the window */
export default function Secretaria() {
  const loc = useLocation();
  const acesso = useAcesso();
  const confirmar = useConfirmar();
  const [aberta, setAberta] = useState(false);
  const [estado, setEstado] = useState<EstadoSecretaria | null>(null);
  const [erroCarga, setErroCarga] = useState("");
  const [msgs, setMsgs] = useState<MensagemSecretaria[]>([]);
  const [texto, setTexto] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState("");
  const [ouvindo, setOuvindo] = useState<"" | "navegador" | "gravando" | "transcrevendo">("");
  const [mudo, setMudo] = useState(() => guardado.get(MUDO) === "1");
  const lista = useRef<HTMLDivElement>(null);
  const campo = useRef<HTMLTextAreaElement>(null);
  const janela = useRef<HTMLDivElement>(null);
  const botao = useRef<HTMLButtonElement>(null);
  const rec = useRef<Reconhecimento | null>(null);
  const gravador = useRef<MediaRecorder | null>(null);
  const tela = loc.path + loc.search;

  const carregar = () => {
    setErroCarga("");
    api.get<EstadoSecretaria>("/secretaria").then((d) => { setEstado(d); setMsgs(d.mensagens); }, (e: Error) => setErroCarga(e.message));
  };
  useEffect(() => { if (aberta && !estado) carregar(); }, [aberta]);  // eslint-disable-line react-hooks/exhaustive-deps
  // the newest message in sight, and the field ready to type
  useEffect(() => { lista.current?.scrollTo({ top: lista.current.scrollHeight, behavior: "smooth" }); }, [msgs, enviando]);
  // opened: the field; closed after being open: back to the button (never on a page that just loaded)
  const jaAbriu = useRef(false);
  useEffect(() => {
    if (aberta) { jaAbriu.current = true; window.setTimeout(() => campo.current?.focus(), 60); }
    else if (jaAbriu.current) botao.current?.focus({ preventScroll: true });
  }, [aberta]);
  useEffect(() => {
    if (!aberta) return;
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setAberta(false); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [aberta]);
  useEffect(() => () => { rec.current?.abort(); gravador.current?.stop(); if (FALA) window.speechSynthesis.cancel(); }, []);
  // the field grows with the text, up to a few lines (where the browser has no field-sizing of its own)
  useEffect(() => {
    const c = campo.current;
    if (!c || CSS.supports?.("field-sizing", "content")) return;
    c.style.height = "auto";
    c.style.height = `${Math.min(c.scrollHeight + 2, 120)}px`;
  }, [texto, aberta]);

  // in the video room the corner belongs to the call
  if (loc.path.startsWith("/sala/")) return null;

  const enviar = async (t: string, voz = false) => {
    const limpo = t.trim();
    if (!limpo || enviando) return;
    setErro("");
    setEnviando(true);
    const provisoria: MensagemSecretaria = { id: -Date.now(), papel: "user", texto: limpo, criado_em: "", propostas: [], links: [], whatsapp: [] };
    setMsgs((m) => [...m, provisoria]);
    setTexto("");
    try {
      const r = await api.post<{ mensagem: MensagemSecretaria }>("/secretaria/conversa", { texto: limpo, tela, voz });
      setMsgs((m) => [...m, r.mensagem]);
      if (voz && !mudo) falar(r.mensagem.texto);
    } catch (e) {
      setMsgs((m) => m.filter((x) => x.id !== provisoria.id));
      setTexto(limpo);  // nothing is lost: the message comes back to the field to send again
      setErro((e as ApiError).message);
    } finally {
      setEnviando(false);
    }
  };

  /* the microphone: the browser's recognition, or a recording the server turns into text */
  const ouvir = async () => {
    setErro("");
    if (ouvindo === "navegador") { rec.current?.stop(); return; }
    if (ouvindo === "gravando") { gravador.current?.stop(); return; }
    if (ouvindo) return;
    if (FALA) window.speechSynthesis.cancel();
    if (RECONHECIMENTO) {
      const r = new RECONHECIMENTO();
      r.lang = "pt-BR"; r.continuous = false; r.interimResults = true;
      let final = "";
      r.onresult = (e) => {
        let provis = "";
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const x = e.results[i];
          if (x.isFinal) final += x[0].transcript; else provis += x[0].transcript;
        }
        setTexto((final + provis).trim());
      };
      r.onerror = (e) => { if (e.error !== "no-speech" && e.error !== "aborted") setErro(ERROS_VOZ[e.error] ?? "Não consegui ouvir. Tente de novo ou escreva."); };
      r.onend = () => { setOuvindo(""); rec.current = null; if (final.trim()) void enviar(final, true); };
      rec.current = r;
      try { r.start(); setOuvindo("navegador"); } catch { setErro("Não consegui ligar o microfone. Tente de novo."); }
      return;
    }
    if (GRAVA && estado?.voz_servidor) {
      try {
        const s = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
        const g = new MediaRecorder(s);
        const partes: Blob[] = [];
        g.ondataavailable = (ev) => { if (ev.data.size) partes.push(ev.data); };
        g.onstop = async () => {
          s.getTracks().forEach((t) => t.stop());
          gravador.current = null;
          setOuvindo("transcrevendo");
          try {
            const som = new Blob(partes, { type: g.mimeType || "audio/webm" });
            const res = await fetch("/api/secretaria/voz", { method: "POST", headers: { "Content-Type": som.type || "audio/webm" }, body: som });
            const j = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(j.detail ?? "Não consegui entender o áudio.");
            setOuvindo("");
            if ((j.texto ?? "").trim()) void enviar(j.texto, true);
            else setErro("Não ouvi nada. Fale mais perto do microfone ou escreva.");
          } catch (e) { setOuvindo(""); setErro((e as Error).message); }
        };
        gravador.current = g;
        g.start();
        setOuvindo("gravando");
        window.setTimeout(() => { if (gravador.current === g && g.state === "recording") g.stop(); }, 60000);
      } catch { setErro(ERROS_VOZ["not-allowed"]); }
      return;
    }
    setErro("Este navegador não entende voz. Use o Chrome, o Edge ou o Safari, ou escreva.");
  };

  const novaConversa = async () => {
    if (msgs.length && !(await confirmar({ titulo: "Começar uma conversa nova?", texto: "A conversa de agora sai da tela. O que ainda espera aprovação não será feito.",
      confirmar: "Começar de novo", cancelar: "Continuar esta" }))) return;
    await api.del("/secretaria/conversa").catch(() => {});
    setMsgs([]);
    setErro("");
  };

  const alternarMudo = () => {
    const v = !mudo;
    setMudo(v);
    guardado.set(MUDO, v ? "1" : "0");
    if (v && FALA) window.speechSynthesis.cancel();
  };

  const atualizarPropostas = (ps: PropostaSecretaria[]) =>
    setMsgs((m) => m.map((x) => ({ ...x, propostas: x.propostas.map((p) => ps.find((n) => n.id === p.id) ?? p) })));

  const irPara = (caminho: string) => {
    navigate(caminho);
    if (window.matchMedia?.("(max-width: 860px)").matches) setAberta(false);  // on a phone the window covers the screen
  };

  const nome = estado?.nome ?? "Íris";
  const vozDisponivel = !!RECONHECIMENTO || (GRAVA && !!estado?.voz_servidor);
  const rotuloMic = ouvindo === "navegador" || ouvindo === "gravando" ? "Parar e enviar" : ouvindo === "transcrevendo" ? "Transcrevendo" : "Falar em vez de escrever";

  return (
    <>
      {!aberta && (
        <button ref={botao} type="button" className="sec-lancador" onClick={() => setAberta(true)} aria-label={`Falar com a ${nome}, secretária do consultório`}>
          <span className="sec-avatar" aria-hidden>{nome[0]}</span>
          <span className="sec-lancador-txt">{nome}<small>Secretária</small></span>
        </button>
      )}
      {aberta && (
        <div ref={janela} className="sec-janela" role="dialog" aria-modal="false" aria-label={`${nome}, secretária do consultório`}>
          <header className="sec-cab">
            <span className="sec-avatar lg" aria-hidden>{nome[0]}</span>
            <div className="sec-quem">
              <b>{nome}</b>
              <span className="tiny muted">Secretária do consultório. Nada muda sem você aprovar.</span>
            </div>
            {FALA && <button type="button" className="icon-btn" onClick={alternarMudo} aria-pressed={!mudo}
              aria-label={mudo ? "Ler as respostas em voz alta" : "Não ler as respostas em voz alta"} title={mudo ? "Respostas em silêncio" : "Respostas faladas quando você fala"}>
              {mudo ? <VolumeX size={18} /> : <Volume2 size={18} />}</button>}
            <button type="button" className="icon-btn" onClick={novaConversa} aria-label="Começar uma conversa nova" title="Conversa nova"><RotateCcw size={18} /></button>
            <button type="button" className="icon-btn" onClick={() => setAberta(false)} aria-label="Fechar a conversa"><X size={20} /></button>
          </header>

          <div ref={lista} className="sec-lista" aria-live="polite">
            {erroCarga && <div className="sec-aviso bad">{erroCarga} <button type="button" className="linkbtn" onClick={carregar}>Tentar de novo</button></div>}
            {!estado && !erroCarga && <p className="small muted sec-carregando">Abrindo a conversa...</p>}
            {estado && !estado.ligada && <div className="sec-aviso">{estado.motivo}</div>}
            {estado?.ligada && msgs.length === 0 && (
              <div className="sec-boas">
                <div className="sec-bolha ela">
                  <p>Oi! Eu sou a {nome}, a secretária do consultório.</p>
                  <p>Faço por você o que você faria nas telas: agenda e compromissos, cadastros dos pacientes, cobranças e pagamentos, mensagens e configurações. Também explico qualquer parte do Navid. {vozDisponivel ? "Pode escrever ou falar comigo pelo microfone." : ""}</p>
                  <p>Antes de mudar qualquer coisa, eu mostro o que vou fazer e espero o seu sim.</p>
                </div>
                <div className="sec-sugestoes" role="group" aria-label="Sugestões">
                  {estado.sugestoes.map((s) => <button key={s} type="button" className="sec-sugestao" onClick={() => void enviar(s)}>{s}</button>)}
                </div>
              </div>
            )}
            {msgs.map((m) => m.papel === "user"
              ? <div key={m.id} className="sec-bolha eu"><Texto t={m.texto} /></div>
              : <Resposta key={m.id} m={m} nome={nome} irPara={irPara} onPropostas={atualizarPropostas} />)}
            {enviando && <div className="sec-bolha ela sec-digitando" aria-label={`${nome} está respondendo`}><i /><i /><i /></div>}
          </div>

          {erro && <div className="sec-aviso bad sec-erro" role="alert">{erro}</div>}
          {estado?.ligada && (
            <form className="sec-entrada" onSubmit={(e) => { e.preventDefault(); void enviar(texto); }}>
              <label className="sr-only" htmlFor="sec-texto">Mensagem para a {nome}</label>
              <textarea id="sec-texto" ref={campo} rows={1} value={texto} maxLength={2000} disabled={ouvindo === "transcrevendo"}
                placeholder={ouvindo === "navegador" || ouvindo === "gravando" ? "Ouvindo... fale com calma" : ouvindo === "transcrevendo" ? "Entendendo o que você falou..." : `Escreva para a ${nome}`}
                onChange={(e) => setTexto(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void enviar(texto); } }} />
              {vozDisponivel && (
                <button type="button" className={`sec-mic${ouvindo ? " on" : ""}`} onClick={() => void ouvir()} disabled={enviando || ouvindo === "transcrevendo"}
                  aria-label={rotuloMic} title={rotuloMic} aria-pressed={!!ouvindo}>
                  {ouvindo === "navegador" || ouvindo === "gravando" ? <MicOff size={18} /> : <Mic size={18} />}
                </button>
              )}
              <button type="submit" className="sec-enviar" disabled={!texto.trim() || enviando || !!ouvindo} aria-label="Enviar"><SendHorizontal size={18} /></button>
            </form>
          )}
          {estado?.ligada && acesso.master && <p className="sec-rodape tiny muted">A {nome} usa inteligência artificial e pode errar. Confira o cartão antes de aprovar.</p>}
        </div>
      )}
    </>
  );
}

/* ---------------------------------------------------------------- one answer: her words, the changes to approve, the buttons */
function Resposta({ m, nome, irPara, onPropostas }: {
  m: MensagemSecretaria; nome: string; irPara: (c: string) => void; onPropostas: (ps: PropostaSecretaria[]) => void;
}) {
  return (
    <div className="sec-resposta">
      <span className="sec-avatar" aria-hidden>{nome[0]}</span>
      <div className="sec-resposta-corpo">
        <div className="sec-bolha ela"><Texto t={m.texto} irPara={irPara} /></div>
        {m.propostas.length > 0 && <Cartao ps={m.propostas} irPara={irPara} onPropostas={onPropostas} />}
        {(m.links.length > 0 || m.whatsapp.length > 0) && (
          <div className="sec-botoes">
            {m.links.map((l) => <BotaoTela key={l.caminho} l={l} irPara={irPara} />)}
            {m.whatsapp.map((z, i) => <BotaoZap key={i} z={z} />)}
          </div>
        )}
      </div>
    </div>
  );
}

function BotaoTela({ l, irPara }: { l: LinkSecretaria; irPara: (c: string) => void }) {
  return <a className="btn sm" href={l.caminho} onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return; e.preventDefault(); irPara(l.caminho); }}>{l.rotulo}</a>;
}

/** A message for the person's own WhatsApp: opening it marks the queued message as sent (as Pendências does). */
function BotaoZap({ z }: { z: ZapSecretaria }) {
  const [enviada, setEnviada] = useState(false);
  if (!numeroWhatsapp(z.telefone)) return <span className="tiny muted">Sem WhatsApp válido{z.nome ? ` para ${z.nome.split(" ")[0]}` : ""}.</span>;
  return (
    <a className="btn sm" href={linkWhatsapp(z.telefone, z.texto)} target="_blank" rel="noopener noreferrer"
      onClick={() => { setEnviada(true); if (z.outbox_id) api.post(`/outbox/${z.outbox_id}/enviada`, {}).then(changed, () => {}); }}>
      {enviada ? <><Check size={14} aria-hidden />Aberto no WhatsApp</> : `Enviar no WhatsApp${z.nome ? ` para ${z.nome.split(" ")[0]}` : ""}`}
    </a>
  );
}

const ICONE = { adicionar: <Plus size={15} aria-hidden />, alterar: <Pencil size={14} aria-hidden />, remover: <Trash2 size={14} aria-hidden /> };
const ACAO = { adicionar: "Adicionar", alterar: "Alterar", remover: "Remover" };
const SITUACAO: Record<PropostaSecretaria["estado"], [string, string]> = {
  pendente: ["Esperando você", "warn"], feita: ["Feito", "ok"], recusada: ["Não feito", "outline"], erro: ["Não deu certo", "bad"], vencida: ["Venceu", "outline"],
};

/** The changes of one answer: each one checked by default, "Aprovar" does the checked ones and turns down the rest. */
function Cartao({ ps, irPara, onPropostas }: { ps: PropostaSecretaria[]; irPara: (c: string) => void; onPropostas: (ps: PropostaSecretaria[]) => void }) {
  const pendentes = ps.filter((p) => p.estado === "pendente");
  const [marcadas, setMarcadas] = useState<Set<number>>(() => new Set(pendentes.map((p) => p.id)));
  const [fazendo, setFazendo] = useState(false);
  const [erro, setErro] = useState("");
  const decidir = async (aprovar: boolean) => {
    setFazendo(true);
    setErro("");
    try {
      const sim = aprovar ? pendentes.filter((p) => marcadas.has(p.id)).map((p) => p.id) : [];
      const nao = pendentes.filter((p) => !sim.includes(p.id)).map((p) => p.id);
      const r = sim.length
        ? await api.post<{ propostas: PropostaSecretaria[] }>("/secretaria/propostas/aprovar", { ids: sim, recusar: nao })
        : await api.post<{ propostas: PropostaSecretaria[] }>("/secretaria/propostas/recusar", { ids: nao });
      onPropostas(r.propostas);
      if (sim.length) changed();  // the screens behind show the new agenda, charges, list
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setFazendo(false);
    }
  };
  const n = pendentes.filter((p) => marcadas.has(p.id)).length;
  return (
    <section className="sec-cartao" aria-label="Mudanças para aprovar">
      {pendentes.length > 0 && <h3 className="sec-cartao-h">{pendentes.length === 1 ? "Confira antes de eu fazer" : `Confira as ${pendentes.length} mudanças antes de eu fazer`}</h3>}
      <ul>
        {ps.map((p) => {
          const pend = p.estado === "pendente";
          const [rot, tom] = SITUACAO[p.estado];
          return (
            <li key={p.id} className={`sec-item ${p.tipo}${pend ? "" : " resolvido"}`}>
              {pend && pendentes.length > 1 ? (
                <input type="checkbox" checked={marcadas.has(p.id)} aria-label={`Incluir: ${p.resumo}`} disabled={fazendo}
                  onChange={(e) => setMarcadas((s) => { const x = new Set(s); if (e.target.checked) x.add(p.id); else x.delete(p.id); return x; })} />
              ) : <span className="sec-item-ico" title={ACAO[p.tipo]}>{ICONE[p.tipo]}</span>}
              <div className="sec-item-txt">
                <span className="sec-item-acao">{ACAO[p.tipo]}</span>
                <b>{p.resumo}</b>
                {p.detalhe && pend && <span className="tiny muted">{p.detalhe}</span>}
                {!pend && <span className="sec-item-fim"><span className={`chip ${tom}`}>{rot}</span>{p.resultado && <span className="tiny muted">{p.resultado}</span>}</span>}
                {p.estado === "feita" && (p.extra.whatsapp || p.extra.link) && (
                  <span className="sec-botoes">
                    {p.extra.whatsapp && <BotaoZap z={p.extra.whatsapp} />}
                    {p.extra.link && <BotaoTela l={p.extra.link} irPara={irPara} />}
                  </span>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {erro && <p className="small sec-cartao-erro" role="alert">{erro}</p>}
      {pendentes.length > 0 && (
        <div className="sec-cartao-acoes">
          <button type="button" className="btn primary sm" disabled={fazendo || n === 0} onClick={() => void decidir(true)}>
            {fazendo ? "Fazendo..." : n === pendentes.length ? (n === 1 ? "Aprovar" : "Aprovar tudo") : `Aprovar ${n} de ${pendentes.length}`}
          </button>
          <button type="button" className="btn ghost sm" disabled={fazendo} onClick={() => void decidir(false)}>Não fazer</button>
        </div>
      )}
    </section>
  );
}
