/** Navid Medicina do Trabalho: o painel de chamada na TV da sala de espera (/c/<clínica>/painel/<token>, sem login: o
 *  link é a chave; app/recepcao.py painel_publico). A chamada da vez em letras grandes, com o nome (o primeiro nome e a
 *  inicial do sobrenome, LGPD) e a sala; as anteriores ao lado; o relógio. Pergunta ao servidor a cada 3 segundos; a
 *  cada chamada nova, toca um aviso (Web Audio) e fala o nome e a sala (speechSynthesis, em português). O navegador só
 *  deixa tocar som depois de um toque na página: por isso a tela começa pedindo esse toque. Sem conexão, as chamadas
 *  ficam na tela e ele tenta de novo; um link que não vale mais (a recepção gerou outro) tira os nomes da tela.
 *
 *  As cores são as da clínica (o fundo escuro dela, a cor dela na sala), as mesmas em qualquer tema do aparelho. */
import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import { ArrowRight, Link2Off, Maximize, Megaphone, Volume2, VolumeX, WifiOff } from "lucide-react";
import { api, type ApiError } from "../../lib/api";
import { DIAS, MESES_LONGOS } from "../../lib/format";
import { PADRAO, aplicarMarca, sobre, type Marca } from "../../lib/marca";
import { Retrato } from "../../components/Marca";
import "./recepcao.css";

/** A call as the TV gets it: the first name and the surname's initial, the room and the time ("17:58"). */
interface ChamadaTv { id: number; nome: string; sala: string; hora: string }
/** GET /c/{slug}/painel/{token}: today's last 8 calls, newest first, and the clinic's look. */
interface PainelPublico { clinica: string; marca: Marca; agora: string; chamadas: ChamadaTv[] }
type Estado = "carregando" | "ok" | "sem-rede" | "invalido";

const A_CADA = 3000;  // ms between two questions to the server
const pad = (n: number) => String(n).padStart(2, "0");
const corValida = (c: string | undefined, d: string) => (c && /^#[0-9a-fA-F]{6}$/.test(c) ? c : d);
/** What changes the TV's look: a new answer with the same look keeps the colours as they are (no repaint every 3 s). */
const chaveMarca = (m: Marca) => `${m.cor}|${m.cor_escura}|${m.foto}|${m.nome_consultorio}|${JSON.stringify(m.estilo ?? null)}`;

/** The TV's colours from the clinic's: its dark colour behind everything, its own colour on the room. */
function cores(m: Marca | null): { estilo: CSSProperties; claro: boolean } {
  const fundo = corValida(m?.cor_escura, PADRAO.cor_escura), cor = corValida(m?.cor, PADRAO.cor);
  const texto = sobre(fundo);
  const claro = texto !== "#FFFFFF";  // a clinic whose "dark" colour is light: dark letters on it
  return {
    claro,
    estilo: {
      "--rc-tv-fundo": fundo, "--rc-tv-texto": texto, "--rc-tv-cor": cor, "--rc-tv-sobre-cor": sobre(cor),
      // the clinic's colour for words on the background: lightened on a dark one, darkened on a light one, to be read
      "--rc-tv-acento": claro ? `color-mix(in oklab, ${cor} 55%, #000)` : `color-mix(in oklab, ${cor} 55%, #fff)`,
    } as CSSProperties,
  };
}

/** "Segunda-feira, 2 de novembro". */
function dataTxt(d: Date) {
  const s = `${DIAS[d.getDay()]}${d.getDay() >= 1 && d.getDay() <= 5 ? "-feira" : ""}, ${d.getDate()} de ${MESES_LONGOS[d.getMonth()]}`;
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** The clinic's time, every second: the TV's own clock while it agrees with the server's minute; a TV whose clock or
 *  time zone is off follows the server's. */
function useRelogio(servidor: string | undefined) {
  const desvio = useRef(0);
  const [agora, setAgora] = useState(() => new Date());
  useEffect(() => {
    if (!servidor) return;
    const d = new Date(servidor.slice(0, 16)).getTime() - Date.now();
    // the server's minute is cut (17:58 is any second of it): inside it, the TV's clock is right
    if (Number.isFinite(d)) desvio.current = d > 5000 || d < -65000 ? d + 30000 : 0;
  }, [servidor]);
  useEffect(() => {
    const t = window.setInterval(() => setAgora(new Date(Date.now() + desvio.current)), 1000);
    return () => window.clearInterval(t);
  }, []);
  return agora;
}

/** The chime: two soft bell notes, made by the browser (nothing to download). Resolves when it is over. */
function tocar(ctx: AudioContext | null): Promise<void> {
  if (!ctx) return Promise.resolve();
  try {
    void ctx.resume();
    const t0 = ctx.currentTime + 0.05;
    for (const [freq, depois] of [[659.25, 0], [523.25, 0.42]]) {     // E5, then C5
      for (const [mult, vol] of [[1, 0.32], [2, 0.07]]) {             // the note and a faint overtone
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.type = "sine";
        o.frequency.value = freq * mult;
        g.gain.setValueAtTime(0.0001, t0 + depois);
        g.gain.exponentialRampToValueAtTime(vol, t0 + depois + 0.015);
        g.gain.exponentialRampToValueAtTime(0.0001, t0 + depois + 1.2);
        o.connect(g).connect(ctx.destination);
        o.start(t0 + depois);
        o.stop(t0 + depois + 1.25);
      }
    }
  } catch { /* no chime this time: the voice still comes */ }
  return new Promise((ok) => window.setTimeout(ok, 1300));
}

/** A Brazilian Portuguese voice, when the device has one (else the browser picks by the language). */
function vozPt(): SpeechSynthesisVoice | undefined {
  const vs = window.speechSynthesis?.getVoices() ?? [];
  const lang = (v: SpeechSynthesisVoice) => v.lang.toLowerCase().replace("_", "-");
  return vs.find((v) => lang(v) === "pt-br") ?? vs.find((v) => lang(v).startsWith("pt"));
}

/** Says the text out loud; resolves when it was said (or after 10 s: some browsers never tell). */
function falar(texto: string): Promise<void> {
  const s = window.speechSynthesis;
  if (!s || typeof SpeechSynthesisUtterance === "undefined") return Promise.resolve();
  return new Promise((ok) => {
    const u = new SpeechSynthesisUtterance(texto);
    u.lang = "pt-BR";
    u.rate = 0.9;
    const v = vozPt();
    if (v) u.voice = v;
    const fim = window.setTimeout(ok, 10000);
    const pronto = () => { window.clearTimeout(fim); ok(); };
    u.onend = pronto;
    u.onerror = pronto;
    try { s.cancel(); s.speak(u); } catch { pronto(); }
  });
}

/** The browser's whole screen, on a TV or a computer (a phone keeps its bars). */
function telaCheia() {
  const el = document.documentElement as HTMLElement & { webkitRequestFullscreen?: () => void };
  try {
    if (document.fullscreenElement) return;
    if (el.requestFullscreen) void el.requestFullscreen().catch(() => { /* the browser keeps its bars */ });
    else el.webkitRequestFullscreen?.();
  } catch { /* the browser keeps its bars */ }
}
const podeTelaCheia = () => !!(document.documentElement.requestFullscreen || (document.documentElement as HTMLElement & { webkitRequestFullscreen?: unknown }).webkitRequestFullscreen);

type Trava = { release: () => Promise<void> };
/** Keeps the TV's screen on while the panel is open, where the browser allows it. */
async function travarTela(): Promise<Trava | null> {
  const wl = (navigator as unknown as { wakeLock?: { request: (t: "screen") => Promise<Trava> } }).wakeLock;
  if (!wl || document.visibilityState !== "visible") return null;
  try { return await wl.request("screen"); } catch { return null; }
}

/** As big as it fits: a long name ("Maria Aparecida S.") or room ("Consultório de Fonoaudiologia") a little smaller
 *  than "Ana P." or "Triagem"; `cabe`, the letters that fit at the full size. */
const escala = (texto: string, cabe: number, menor: number) =>
  ({ "--rc-tv-escala": Math.max(menor, Math.min(1, cabe / Math.max(1, texto.length))).toFixed(2) } as CSSProperties);

export default function PainelTv({ slug, token }: { slug: string; token: string }) {
  const [dados, setDados] = useState<PainelPublico | null>(null);
  const [marca, setMarca] = useState<Marca | null>(null);  // kept through a link that stopped working: its colours stay
  const [estado, setEstado] = useState<Estado>("carregando");
  const [msg, setMsg] = useState("");
  const [som, setSom] = useState<"perguntar" | "ligado" | "desligado">("perguntar");
  const [nova, setNova] = useState<number | null>(null);    // the call that just came in: its panel lights up
  const [anuncio, setAnuncio] = useState("");               // the same call, for a screen reader
  const [mexeu, setMexeu] = useState(true);                 // the pointer moved lately: the corner buttons show
  const [cheia, setCheia] = useState(false);
  const somLigado = useRef(false);
  const audio = useRef<AudioContext | null>(null);
  const visto = useRef<number | null>(null);                // the newest call on the screen (null: no answer yet)
  const fila = useRef<Promise<void>>(Promise.resolve());    // the announcements, one after the other
  const trava = useRef<Trava | null>(null);
  const ativou = useRef(false);
  const agora = useRelogio(dados?.agora);

  const anunciar = useCallback((texto: string) => {
    fila.current = fila.current.then(() => tocar(audio.current)).then(() => falar(texto)).catch(() => { /* the next one still goes */ });
  }, []);

  // the server, every 3 seconds; a new call is announced once, in the order they came
  useEffect(() => {
    let vivo = true, t = 0, falhas = 0;
    const perguntar = async () => {
      try {
        const d = await api.get<PainelPublico>(`/c/${slug}/painel/${token}`);
        if (!vivo) return;
        falhas = 0;
        const maior = d.chamadas.reduce((m, c) => Math.max(m, c.id), 0);
        const antes = visto.current;
        if (antes !== null && maior > antes) {
          const novas = d.chamadas.filter((c) => c.id > antes).sort((x, y) => x.id - y.id);
          if (somLigado.current) for (const c of novas) anunciar(`${c.nome}, ${c.sala}`);
          const ultima = novas[novas.length - 1];
          setNova(maior);
          setAnuncio(`Chamando ${ultima.nome}: ${ultima.sala}.`);
        }
        if (antes === null || maior > antes) visto.current = maior;
        setDados(d);
        setMarca((m) => (m && chaveMarca(m) === chaveMarca(d.marca) ? m : d.marca));
        setEstado("ok");
        t = window.setTimeout(perguntar, A_CADA);
      } catch (e) {
        if (!vivo) return;
        const er = e as ApiError;
        // the server's own words when it answered (a link no longer valid, the server unstable); none when unreachable
        setMsg(er.status ? er.message : "");
        if (er.status === 404) {
          // the reception made a new link (or this one was mistyped): the names leave the screen
          setDados(null);
          setEstado("invalido");
          visto.current = null;
          t = window.setTimeout(perguntar, 30000);
        } else {
          // no connection: the calls stay where they are, and it asks again, a little slower each time (3, 6, 12 s)
          falhas++;
          setEstado("sem-rede");
          t = window.setTimeout(perguntar, A_CADA * 2 ** Math.min(falhas - 1, 2));
        }
      }
    };
    void perguntar();
    return () => { vivo = false; window.clearTimeout(t); };
  }, [slug, token, anunciar]);

  useEffect(() => { aplicarMarca(marca); }, [marca]);
  useEffect(() => () => aplicarMarca(null), []);
  useEffect(() => { document.title = `Painel de chamada · ${dados?.clinica || marca?.nome_consultorio || "Navid"}`; }, [dados?.clinica, marca?.nome_consultorio]);

  // the screen stays on (asked again when the tab comes back), the corner buttons hide while nobody moves the pointer
  useEffect(() => {
    let t = window.setTimeout(() => setMexeu(false), 4000);
    const mexer = () => { setMexeu(true); window.clearTimeout(t); t = window.setTimeout(() => setMexeu(false), 4000); };
    const volta = () => { if (ativou.current && document.visibilityState === "visible") void travarTela().then((x) => { trava.current = x; }); };
    const tela = () => setCheia(!!document.fullscreenElement);
    window.addEventListener("pointermove", mexer);
    window.addEventListener("pointerdown", mexer);
    window.addEventListener("keydown", mexer);
    document.addEventListener("visibilitychange", volta);
    document.addEventListener("fullscreenchange", tela);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener("pointermove", mexer);
      window.removeEventListener("pointerdown", mexer);
      window.removeEventListener("keydown", mexer);
      document.removeEventListener("visibilitychange", volta);
      document.removeEventListener("fullscreenchange", tela);
      void trava.current?.release().catch(() => { /* already released */ });
      window.speechSynthesis?.cancel();
      void audio.current?.close().catch(() => { /* already closed */ });
    };
  }, []);

  /** The first touch: the sound (a chime and "Som do painel ligado." say it works), the whole screen, the screen on. */
  const ativar = (comSom: boolean) => {
    if (comSom) {
      try {
        const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (AC && !audio.current) audio.current = new AC();
        void audio.current?.resume();
      } catch { audio.current = null; }
      try { window.speechSynthesis?.getVoices(); } catch { /* no voices on this device */ }
      somLigado.current = true;
      setSom("ligado");
      anunciar("Som do painel ligado.");
    } else {
      somLigado.current = false;
      window.speechSynthesis?.cancel();
      setSom("desligado");
    }
    if (!ativou.current && window.matchMedia("(min-width: 900px)").matches) telaCheia();
    ativou.current = true;
    void travarTela().then((x) => { trava.current = x; });
  };

  const { estilo, claro } = cores(marca);
  const clinica = dados?.clinica || marca?.nome_consultorio || "";
  const chamadas = dados?.chamadas ?? [];
  const atual = chamadas[0];
  const anteriores = chamadas.slice(1);
  const pedindo = som === "perguntar" && estado !== "invalido";
  const classe = `rc-tv ${claro ? "claro" : ""}`;

  if (estado === "invalido") {
    return (
      <main className={classe} style={estilo}>
        <div className="rc-tv-aviso" role="alert" style={{ gridRow: "1 / -1" }}>
          <Link2Off aria-hidden />
          <b>Este link do painel não vale mais</b>
          <span>{msg.replace(/^Este link do painel não vale mais\.\s*/, "") || "Peça o link novo à recepção."}</span>
        </div>
      </main>
    );
  }
  return (
    <main className={classe} style={estilo} aria-label={`Painel de chamada${clinica ? `, ${clinica}` : ""}`}>
      <header className="rc-tv-topo" inert={pedindo}>
        <span className="rc-tv-marca">{marca && <Retrato m={marca} size={88} />}<b>{clinica}</b></span>
        <span className="rc-tv-relogio">
          <time dateTime={`${pad(agora.getHours())}:${pad(agora.getMinutes())}`}>{pad(agora.getHours())}:{pad(agora.getMinutes())}</time>
          <span>{dataTxt(agora)}</span>
        </span>
      </header>
      {!dados ? (
        <div className="rc-tv-aviso" inert={pedindo} role={estado === "sem-rede" ? "alert" : "status"}>
          {estado === "sem-rede" ? <>
            <WifiOff aria-hidden />
            <b>Sem conexão com o Navid</b>
            <span>{msg || "Confira a internet da TV."} O painel tenta de novo sozinho.</span>
          </> : <b>Abrindo o painel de chamada</b>}
        </div>
      ) : (
        <div className="rc-tv-meio" inert={pedindo}>
          {atual ? (
            <section key={atual.id} className={`rc-tv-atual ${nova === atual.id ? "nova" : ""}`} aria-label="Chamando agora">
              <span className="rc-tv-rotulo"><Megaphone aria-hidden />Chamando agora</span>
              <b className="rc-tv-nome" style={escala(atual.nome, 12, 0.55)}>{atual.nome}</b>
              <span className="rc-tv-para">
                <span>Siga para</span>
                <span className="rc-tv-sala" style={escala(atual.sala, 16, 0.6)}><ArrowRight aria-hidden />{atual.sala}</span>
              </span>
            </section>
          ) : (
            <section className="rc-tv-atual rc-tv-espera" aria-label="Aguarde">
              {marca && <Retrato m={marca} size={220} />}
              <b>Aguarde: você será chamado(a) pelo nome</b>
              <span>O seu nome e a sala aparecem aqui, com um aviso sonoro.</span>
            </section>
          )}
          <aside className="rc-tv-antes" aria-labelledby="rc-tv-antes-t">
            <h2 id="rc-tv-antes-t">Chamados antes</h2>
            {anteriores.length ? (
              <ol>
                {anteriores.map((c) => <li key={c.id}><span className="h">{c.hora}</span><b className="n">{c.nome}</b><span className="s">{c.sala}</span></li>)}
              </ol>
            ) : <p>{atual ? "Esta é a primeira chamada de hoje." : "Nenhuma chamada ainda hoje."}</p>}
          </aside>
        </div>
      )}
      <footer className="rc-tv-pe" inert={pedindo}>
        <span>Você é chamado(a) pelo primeiro nome e a inicial do sobrenome.</span>
        {estado === "sem-rede" && dados && <span className="rc-tv-rede" role="status"><WifiOff size={18} aria-hidden />Sem conexão. Tentando de novo.</span>}
        {som !== "perguntar" && (
          <span className={`rc-tv-ctrl ${mexeu ? "" : "oculto"}`}>
            <button type="button" aria-pressed={som === "ligado"} onClick={() => (som === "ligado" ? ativar(false) : ativar(true))}>
              {som === "ligado" ? <><Volume2 size={18} aria-hidden />Som ligado</> : <><VolumeX size={18} aria-hidden />Sem som</>}
            </button>
            {!cheia && podeTelaCheia() && <button type="button" onClick={telaCheia}><Maximize size={18} aria-hidden />Tela cheia</button>}
          </span>
        )}
      </footer>
      <p className="sr-only" aria-live="assertive">{anuncio}</p>
      {pedindo && (
        // the whole screen answers the touch (a TV's remote focuses the big button: OK turns the sound on)
        <div className="rc-tv-toque" role="dialog" aria-modal="true" aria-labelledby="rc-tv-toque-t" aria-describedby="rc-tv-toque-d"
          onClick={(e) => { if (!(e.target as HTMLElement).closest(".sem-som")) ativar(true); }}>
          <h1 id="rc-tv-toque-t">Toque para ativar o som do painel</h1>
          <p id="rc-tv-toque-d">A cada chamada, a TV toca um aviso e fala o nome e a sala. O navegador só deixa tocar som depois de um toque na tela.</p>
          <button type="button" className="ativar" autoFocus onClick={(e) => { e.stopPropagation(); ativar(true); }}><Volume2 aria-hidden />Ativar o som</button>
          <button type="button" className="sem-som" onClick={(e) => { e.stopPropagation(); ativar(false); }}>Continuar sem som</button>
        </div>
      )}
    </main>
  );
}
