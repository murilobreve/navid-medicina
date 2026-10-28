/** Íris, the AI secretary: a button at the corner of every screen of the clinic's area and the conversation it opens.
 *  She does what is asked: looks things up and prepares the changes, which happen with "Aprovar" on the card or a plain
 *  "sim" (app/secretaria.py). Files go with a message (the clip, pasting a picture or dropping a file); pictures are made
 *  smaller here first. While she works, or waits for another AI of Navid, the step she is on shows. She also points out
 *  what may be passing unseen (the number on the button). The microphone uses the browser's own speech recognition
 *  (Chrome, Edge, Safari) or, where there is none, records the message for the server to turn into text; an answer to
 *  a spoken message is read aloud, unless muted. */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Camera, Check, Copy, Download, Eye, EyeOff, FileSpreadsheet, FileText, ImageIcon, Lightbulb, Mic, MicOff, Paperclip, Pencil, Plus, RotateCcw, SendHorizontal,
  Trash2, Volume2, VolumeX, X } from "lucide-react";
import { useAcesso } from "../App";
import { api, ApiError } from "../lib/api";
import { navigate, useLocation } from "../lib/router";
import { changed, useConfirmar, useData } from "./ui";
import { linkWhatsapp, numeroWhatsapp } from "./WhatsApp";
import { useCamera, useToque } from "./EnviarArquivo";
import type { AndamentoSecretaria, AnexoSecretaria, ArquivoSecretaria, AtencaoSecretaria, EstadoSecretaria, LinkSecretaria, MensagemSecretaria,
  PropostaSecretaria, RespostaSecretaria, ZapSecretaria } from "../lib/types";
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
// what she noticed that was already seen (the number on the button goes) or put aside today (it leaves the conversation)
const hoje = () => new Date().toISOString().slice(0, 10);
const lerLista = (k: string): string[] => { try { const v = JSON.parse(guardado.get(k) ?? "{}"); return v.dia === hoje() && Array.isArray(v.chaves) ? v.chaves : []; } catch { return []; } };
const juntarLista = (k: string, chaves: string[]) => guardado.set(k, JSON.stringify({ dia: hoje(), chaves: [...new Set([...lerLista(k), ...chaves])] }));
const VISTOS = "navid:secretaria:vistos";
const DISPENSADOS = "navid:secretaria:dispensados";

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

/* ---------------------------------------------------------------- files: pictures made smaller here, the rest as they are */
const ACEITA = "image/*,application/pdf,.pdf,.csv,.tsv,.txt,.xlsx,.xlsm,.ods,.docx,.html,.htm,.xml,.json,.vcf,.ics,.zip";
const MAX_ORIGINAL_FOTO = 40 * 1024 * 1024;  // a phone's photo before it is made smaller
const bytesDe = (dataUrl: string) => Math.floor((dataUrl.length - dataUrl.indexOf(",") - 1) * 3 / 4);
const tamanho = (n: number) => (n >= 1024 * 1024 ? `${(n / (1024 * 1024)).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

function lerArquivo(f: Blob): Promise<string> {
  return new Promise((ok, erro) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result));
    r.onerror = () => erro(new Error("Não deu para ler esse arquivo neste aparelho."));
    r.readAsDataURL(f);
  });
}

function abrirImagem(src: string): Promise<HTMLImageElement> {
  return new Promise((ok, erro) => {
    const img = new Image();
    img.onload = () => ok(img);
    img.onerror = () => erro(new Error("imagem"));
    img.src = src;
  });
}

/** The picture at most `lado` px on its longer side, at the best quality under `limite` bytes. PNG and WebP may have
 *  transparency (a logo): they stay so when they fit. */
function desenhar(img: HTMLImageElement, lado: number, transparente: boolean, limite: number): string {
  const k = Math.min(1, lado / Math.max(img.naturalWidth, img.naturalHeight));
  const cv = document.createElement("canvas");
  cv.width = Math.max(1, Math.round(img.naturalWidth * k)); cv.height = Math.max(1, Math.round(img.naturalHeight * k));
  const ctx = cv.getContext("2d")!;
  if (!transparente) { ctx.fillStyle = "#FFFFFF"; ctx.fillRect(0, 0, cv.width, cv.height); }
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, 0, 0, cv.width, cv.height);
  if (transparente) {
    let d = cv.toDataURL("image/png");
    for (let q = 0.92; bytesDe(d) > limite && q > 0.4; q -= 0.1) d = cv.toDataURL("image/webp", q);
    if (bytesDe(d) <= limite) return d;
  }
  let q = 0.86, d = cv.toDataURL("image/jpeg", q);
  while (bytesDe(d) > limite && q > 0.45) { q -= 0.1; d = cv.toDataURL("image/jpeg", q); }
  return d;
}

/** A file ready to send: {nome, dados, miniatura?}. A picture this browser opens (an iPhone's HEIC included, in Safari)
 *  goes smaller, as JPEG or PNG, with a small copy for the photo of the profile. */
async function prepararArquivo(f: File, maxBytes: number): Promise<{ nome: string; dados: string; miniatura?: string }> {
  if (f.type.startsWith("image/") && f.type !== "image/gif" && f.size <= MAX_ORIGINAL_FOTO) {
    const url = URL.createObjectURL(f);
    try {
      const img = await abrirImagem(url);
      const transp = f.type === "image/png" || f.type === "image/webp";
      const dados = desenhar(img, 1600, transp, 1_800_000);
      const nome = dados.startsWith("data:image/jpeg") ? f.name.replace(/\.[^.]+$/, "") + ".jpg" : f.name;
      return { nome, dados, miniatura: desenhar(img, 512, transp, 280_000) };
    } catch { /* a format this browser can't open: it goes as it is, and the server says what to send instead */ } finally {
      URL.revokeObjectURL(url);
    }
  }
  if (f.size > maxBytes) throw new Error(`“${f.name}” passou de ${tamanho(maxBytes)}. Envie um arquivo menor (num PDF, só as páginas que importam).`);
  return { nome: f.name, dados: await lerArquivo(f) };
}

interface Envio { id: string; nome: string; estado: "enviando" | "pronto" | "erro"; erro?: string; anexo?: AnexoSecretaria; previa?: string }

const ICONE_ARQUIVO: Record<AnexoSecretaria["tipo"], ReactNode> = {
  imagem: <ImageIcon size={15} aria-hidden />, pdf: <FileText size={15} aria-hidden />, planilha: <FileSpreadsheet size={15} aria-hidden />,
  documento: <FileText size={15} aria-hidden />, texto: <FileText size={15} aria-hidden />,
};
const descreverAnexo = (a: AnexoSecretaria) =>
  [a.tipo === "pdf" ? "PDF" : a.tipo === "imagem" ? "imagem" : a.tipo === "planilha" ? "planilha" : a.tipo === "documento" ? "Word" : "texto",
    a.paginas ? `${a.paginas} pág.` : "", tamanho(a.bytes)].filter(Boolean).join(" · ");

/** The files of a message already sent: pictures as small previews, the rest by name; each opens. */
function Anexos({ anexos }: { anexos: AnexoSecretaria[] }) {
  return (
    <div className="sec-anexos">
      {anexos.map((a) => a.tipo === "imagem" ? (
        <a key={a.id} className="sec-anexo-foto" href={`/api/secretaria/anexos/${a.id}`} target="_blank" rel="noopener noreferrer" title={a.nome}>
          <img src={`/api/secretaria/anexos/${a.id}${a.miniatura ? "?mini=1" : ""}`} alt={a.nome} loading="lazy" />
        </a>
      ) : (
        <a key={a.id} className="sec-anexo" href={`/api/secretaria/anexos/${a.id}`} target="_blank" rel="noopener noreferrer">
          {ICONE_ARQUIVO[a.tipo]}<span className="sec-anexo-nome">{a.nome}</span><small>{descreverAnexo(a)}</small>
        </a>
      ))}
    </div>
  );
}

/* ---------------------------------------------------------------- what she is doing while one waits */
/** Asks the server what she is on while `ativo` (a message, an approval); null when nothing runs. */
function useAndamento(ativo: boolean): AndamentoSecretaria | null {
  const [a, setA] = useState<AndamentoSecretaria | null>(null);
  useEffect(() => {
    if (!ativo) { setA(null); return; }
    let vivo = true;
    const ver = () => api.get<AndamentoSecretaria>("/secretaria/andamento").then((r) => { if (vivo) setA(r.ativo ? r : null); }, () => {});
    const t = window.setInterval(ver, 900);
    const primeiro = window.setTimeout(ver, 350);
    return () => { vivo = false; window.clearInterval(t); window.clearTimeout(primeiro); };
  }, [ativo]);
  return a;
}

function Andamento({ a, padrao }: { a: AndamentoSecretaria | null; padrao: string }) {
  const s = a?.segundos ?? 0;
  return (
    <span className="sec-andamento" aria-live="polite">
      <span className={a?.espera ? "sec-andamento-espera" : "sec-andamento-txt"}>
        {a?.espera ? `Esperando: ${a.espera}` : a?.texto ?? padrao}{s >= 6 ? <small> · {s} s</small> : null}
      </span>
      {a?.espera && <span className="sec-andamento-txt">Isso pode levar até um minuto.</span>}
    </span>
  );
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
  const [envios, setEnvios] = useState<Envio[]>([]);
  const [arrastando, setArrastando] = useState(false);
  const [vistos, setVistos] = useState<string[]>(() => lerLista(VISTOS));
  const [dispensados, setDispensados] = useState<string[]>(() => lerLista(DISPENSADOS));
  // what she noticed shows in the conversation when it opens with something new (or on the bulb), until the next message
  const [verAtencao, setVerAtencao] = useState(false);
  const [todasAtencao, setTodasAtencao] = useState(false);
  const lista = useRef<HTMLDivElement>(null);
  const campo = useRef<HTMLTextAreaElement>(null);
  const janela = useRef<HTMLDivElement>(null);
  const botao = useRef<HTMLButtonElement>(null);
  const arquivo = useRef<HTMLInputElement>(null);
  const rec = useRef<Reconhecimento | null>(null);
  const gravador = useRef<MediaRecorder | null>(null);
  const tela = loc.path + loc.search;
  const andamento = useAndamento(enviando);
  // what she noticed, before the conversation is opened: the number on the button (again every few minutes and after a save)
  const { data: notado, reload: renotar } = useData<{ itens: AtencaoSecretaria[] }>(loc.path.startsWith("/sala/") ? null : "/secretaria/atencao", 5 * 60 * 1000);
  const atencao = (notado?.itens ?? estado?.atencao ?? []).filter((i) => !dispensados.includes(i.chave));
  const novos = atencao.filter((i) => !vistos.includes(i.chave)).length;

  const carregar = () => {
    setErroCarga("");
    api.get<EstadoSecretaria>("/secretaria").then((d) => { setEstado(d); setMsgs(d.mensagens); }, (e: Error) => setErroCarga(e.message));
  };
  useEffect(() => { if (aberta && !estado) carregar(); }, [aberta]);  // eslint-disable-line react-hooks/exhaustive-deps
  // opened with something new: it shows; and it is seen (the number on the button goes)
  useEffect(() => { if (aberta && novos > 0) setVerAtencao(true); }, [aberta]);  // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!aberta || !atencao.length) return;
    const chaves = atencao.map((i) => i.chave);
    if (chaves.every((k) => vistos.includes(k))) return;
    juntarLista(VISTOS, chaves);
    setVistos(lerLista(VISTOS));
  }, [aberta, atencao.length]);  // eslint-disable-line react-hooks/exhaustive-deps
  // the newest message in sight (a conversation not begun starts from her welcome), and the field ready to type
  useEffect(() => { lista.current?.scrollTo(msgs.length ? { top: lista.current.scrollHeight, behavior: "smooth" } : { top: 0 }); }, [msgs, enviando, aberta, verAtencao]);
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

  const limites = estado?.limites ?? { arquivos: 5, bytes: 10 * 1024 * 1024, total: 12 * 1024 * 1024 };
  const subindo = envios.some((e) => e.estado === "enviando");
  const prontos = envios.filter((e) => e.estado === "pronto" && e.anexo).map((e) => e.anexo!);

  const atualizarPropostas = (ps: PropostaSecretaria[]) =>
    setMsgs((m) => m.map((x) => ({ ...x, propostas: x.propostas.map((p) => ps.find((n) => n.id === p.id) ?? p) })));

  const receber = (r: RespostaSecretaria, voz: boolean) => {
    const novas = r.mensagens?.length ? r.mensagens : [r.mensagem];
    setMsgs((m) => [...m, ...novas]);
    if (r.atualizadas?.length) {
      atualizarPropostas(r.atualizadas);
      if (r.atualizadas.some((p) => p.estado === "feita")) { changed(); renotar(); }
    }
    const ultima = [...novas].reverse().find((n) => n.papel === "assistant");
    if (voz && !mudo && ultima) falar(ultima.texto);
  };

  const enviar = async (t: string, voz = false) => {
    const limpo = t.trim();
    const anexos = prontos;
    if ((!limpo && !anexos.length) || enviando || subindo) return;
    setErro("");
    setEnviando(true);
    setVerAtencao(false);
    const provisoria: MensagemSecretaria = { id: -Date.now(), papel: "user", texto: limpo, criado_em: "", propostas: [], links: [], whatsapp: [], anexos };
    setMsgs((m) => [...m, provisoria]);
    setTexto("");
    const guardados = envios;
    setEnvios([]);
    try {
      const r = await api.post<RespostaSecretaria>("/secretaria/conversa", { texto: limpo, tela, voz, anexos: anexos.map((a) => a.id) });
      receber(r, voz);
    } catch (e) {
      setMsgs((m) => m.filter((x) => x.id !== provisoria.id));
      setTexto(limpo);  // nothing is lost: the message and its files come back to send again
      setEnvios(guardados);
      setErro((e as ApiError).message);
    } finally {
      setEnviando(false);
    }
  };

  /* files: each one goes up as soon as it is chosen, so the message leaves at once */
  const toque = useToque();  // a phone: the camera opens at once, the way chat apps do
  const [abrirCamera, camera] = useCamera((fs) => anexar(fs));
  const anexar = (lista: FileList | File[]) => {
    setErro("");
    const fs = Array.from(lista);
    const vagas = limites.arquivos - envios.length;
    if (fs.length > vagas) setErro(`Até ${limites.arquivos} arquivos por mensagem.`);
    for (const f of fs.slice(0, Math.max(0, vagas))) {
      const id = `${Date.now()}-${Math.random()}`;
      setEnvios((x) => [...x, { id, nome: f.name || "imagem colada", estado: "enviando", previa: f.type.startsWith("image/") ? URL.createObjectURL(f) : undefined }]);
      void (async () => {
        try {
          const p = await prepararArquivo(f, limites.bytes);
          const r = await api.post<{ anexo: AnexoSecretaria }>("/secretaria/anexos", p);
          setEnvios((x) => {
            const total = x.reduce((s, e) => s + (e.anexo?.bytes ?? 0), 0) + r.anexo.bytes;
            if (total > limites.total) return x.map((e) => e.id === id ? { ...e, estado: "erro", erro: `Os arquivos passam de ${tamanho(limites.total)} juntos. Mande este em outra mensagem.` } : e);
            return x.map((e) => e.id === id ? { ...e, estado: "pronto", anexo: r.anexo, nome: r.anexo.nome } : e);
          });
        } catch (e) {
          setEnvios((x) => x.map((v) => v.id === id ? { ...v, estado: "erro", erro: (e as Error).message } : v));
        }
      })();
    }
  };
  const tirarEnvio = (id: string) => setEnvios((x) => {
    const e = x.find((v) => v.id === id);
    if (e?.previa) URL.revokeObjectURL(e.previa);
    return x.filter((v) => v.id !== id);
  });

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
    if (msgs.length && !(await confirmar({ titulo: "Começar uma conversa nova?", texto: "A conversa de agora sai da tela, com os arquivos enviados. O que ainda espera aprovação não será feito.",
      confirmar: "Começar de novo", cancelar: "Continuar esta" }))) return;
    await api.del("/secretaria/conversa").catch(() => {});
    setMsgs([]);
    setEnvios([]);
    setErro("");
  };

  const alternarMudo = () => {
    const v = !mudo;
    setMudo(v);
    guardado.set(MUDO, v ? "1" : "0");
    if (v && FALA) window.speechSynthesis.cancel();
  };

  const irPara = (caminho: string) => {
    navigate(caminho);
    if (window.matchMedia?.("(max-width: 860px)").matches) setAberta(false);  // on a phone the window covers the screen
  };

  const dispensar = (chaves: string[]) => { juntarLista(DISPENSADOS, chaves); setDispensados(lerLista(DISPENSADOS)); };
  const resolver = (i: AtencaoSecretaria) => { dispensar([i.chave]); void enviar(i.pedido); };

  const nome = estado?.nome ?? "Íris";
  const vozDisponivel = !!RECONHECIMENTO || (GRAVA && !!estado?.voz_servidor);
  const rotuloMic = ouvindo === "navegador" || ouvindo === "gravando" ? "Parar e enviar" : ouvindo === "transcrevendo" ? "Transcrevendo" : "Falar em vez de escrever";
  const mostrar = todasAtencao ? atencao : atencao.slice(0, 3);
  const blocoAtencao = estado?.ligada && atencao.length > 0 && !enviando && (
    <div className="sec-resposta">
      <span className="sec-avatar" aria-hidden>{nome[0]}</span>
      <div className="sec-resposta-corpo">
        <section className="sec-atencao" aria-label="O que eu notei">
          <p className="sec-atencao-h"><Lightbulb size={15} aria-hidden />{atencao.length === 1 ? "Notei uma coisa que pode passar despercebida:" : "Notei umas coisas que podem passar despercebidas:"}</p>
          <ul>
            {mostrar.map((i) => (
              <li key={i.chave}>
                <span>{i.texto}</span>
                <button type="button" className="btn sm" onClick={() => resolver(i)}>{i.botao}</button>
              </li>
            ))}
          </ul>
          <span className="sec-atencao-fim">
            {atencao.length > mostrar.length && <button type="button" className="linkbtn tiny" onClick={() => setTodasAtencao(true)}>Ver mais {atencao.length - mostrar.length}</button>}
            <button type="button" className="linkbtn tiny" onClick={() => { dispensar(atencao.map((i) => i.chave)); setVerAtencao(false); }}>Agora não</button>
          </span>
        </section>
      </div>
    </div>
  );

  return (
    <>
      {!aberta && (
        <button ref={botao} type="button" className="sec-lancador" onClick={() => setAberta(true)}
          aria-label={`Falar com a ${nome}, secretária do consultório${novos ? `. ${novos === 1 ? "Ela notou uma coisa" : `Ela notou ${novos} coisas`} para você ver` : ""}`}>
          <span className="sec-avatar" aria-hidden>{nome[0]}{novos > 0 && <span className="sec-selo">{novos}</span>}</span>
          <span className="sec-lancador-txt">{nome}<small>{novos ? (novos === 1 ? "1 coisa para ver" : `${novos} coisas para ver`) : "Secretária"}</small></span>
        </button>
      )}
      {aberta && (
        <div ref={janela} className={`sec-janela${arrastando ? " arrastando" : ""}`} role="dialog" aria-modal="false" aria-label={`${nome}, secretária do consultório`}
          onDragOver={(e) => { if (estado?.ligada && e.dataTransfer.types.includes("Files")) { e.preventDefault(); setArrastando(true); } }}
          onDragLeave={(e) => { if (!janela.current?.contains(e.relatedTarget as Node)) setArrastando(false); }}
          onDrop={(e) => { if (!e.dataTransfer.files.length) return; e.preventDefault(); setArrastando(false); anexar(e.dataTransfer.files); }}>
          <header className="sec-cab">
            <span className="sec-avatar lg" aria-hidden>{nome[0]}</span>
            <div className="sec-quem">
              <b>{nome}</b>
              <span className="tiny muted">Secretária. Nada muda sem o seu sim.</span>
            </div>
            {estado?.ligada && atencao.length > 0 && msgs.length > 0 && (
              <button type="button" className="icon-btn sec-lampada" onClick={() => setVerAtencao((v) => !v)} aria-pressed={verAtencao}
                aria-label={`O que eu notei (${atencao.length})`} title="O que eu notei">
                <Lightbulb size={18} /><span className="sec-lampada-n" aria-hidden>{atencao.length}</span>
              </button>
            )}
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
                  <p>Oi! Eu sou a {nome}, a secretária do consultório. Você pede, eu faço.</p>
                  <p>Cuido da agenda e dos compromissos, dos cadastros dos pacientes, das cobranças e pagamentos, das mensagens, das configurações, do site e da equipe. Pode me mandar fotos, PDFs escaneados e planilhas pelo clipe. {vozDisponivel ? "Pode escrever ou falar comigo pelo microfone." : ""}</p>
                  <p>Antes de mudar qualquer coisa, eu mostro o que vou fazer e espero o seu sim: no botão do cartão ou respondendo "sim".</p>
                </div>
                {blocoAtencao}
                <div className="sec-sugestoes" role="group" aria-label="Sugestões">
                  {estado.sugestoes.map((s) => <button key={s} type="button" className="sec-sugestao" onClick={() => void enviar(s)}>{s}</button>)}
                </div>
              </div>
            )}
            {msgs.map((m) => m.auto
              ? <p key={m.id} className="sec-nota tiny muted">Você aprovou. A {nome} seguiu com o próximo passo.</p>
              : m.papel === "user"
                ? (
                  <div key={m.id} className="sec-eu">
                    {!!m.anexos?.length && <Anexos anexos={m.anexos} />}
                    {m.texto && <div className="sec-bolha eu"><Texto t={m.texto} /></div>}
                  </div>
                )
                : <Resposta key={m.id} m={m} nome={nome} tela={tela} irPara={irPara} onPropostas={atualizarPropostas}
                    onNovas={(ns) => { setMsgs((x) => [...x, ...ns]); renotar(); }} />)}
            {msgs.length > 0 && verAtencao && blocoAtencao}
            {enviando && (
              <div className="sec-bolha ela sec-trabalhando" aria-label={`${nome} está trabalhando`}>
                <span className="sec-digitando" aria-hidden><i /><i /><i /></span>
                <Andamento a={andamento} padrao="Entendendo o pedido" />
              </div>
            )}
          </div>

          {erro && <div className="sec-aviso bad sec-erro" role="alert">{erro}</div>}
          {arrastando && <div className="sec-soltar" aria-hidden><Paperclip size={22} />Solte aqui para mandar para a {nome}</div>}
          {estado?.ligada && (
            <form className="sec-entrada" onSubmit={(e) => { e.preventDefault(); void enviar(texto); }}>
              {envios.length > 0 && (
                <ul className="sec-envios" aria-label="Arquivos para enviar">
                  {envios.map((e) => (
                    <li key={e.id} className={`sec-envio ${e.estado}`}>
                      {e.previa ? <img src={e.previa} alt="" /> : <span className="sec-envio-ico">{e.anexo ? ICONE_ARQUIVO[e.anexo.tipo] : <FileText size={15} aria-hidden />}</span>}
                      <span className="sec-envio-txt">
                        <span className="sec-anexo-nome">{e.nome}</span>
                        <small>{e.estado === "enviando" ? "Enviando..." : e.estado === "erro" ? e.erro : descreverAnexo(e.anexo!)}</small>
                      </span>
                      <button type="button" className="icon-btn" onClick={() => tirarEnvio(e.id)} aria-label={`Tirar ${e.nome}`}><X size={15} /></button>
                    </li>
                  ))}
                </ul>
              )}
              <div className="sec-entrada-linha">
                <input ref={arquivo} type="file" multiple accept={ACEITA} hidden onChange={(e) => { if (e.target.files) anexar(e.target.files); e.target.value = ""; }} />
                <button type="button" className="sec-clipe" onClick={() => arquivo.current?.click()} disabled={enviando || envios.length >= limites.arquivos}
                  aria-label="Anexar foto, PDF ou planilha" title="Anexar foto, PDF ou planilha"><Paperclip size={18} /></button>
                {toque && <>{camera}<button type="button" className="sec-clipe" onClick={abrirCamera} disabled={enviando || envios.length >= limites.arquivos}
                  aria-label="Tirar foto" title="Tirar foto"><Camera size={18} /></button></>}
                <label className="sr-only" htmlFor="sec-texto">Mensagem para a {nome}</label>
                <textarea id="sec-texto" ref={campo} rows={1} value={texto} maxLength={2000} disabled={ouvindo === "transcrevendo"}
                  placeholder={ouvindo === "navegador" || ouvindo === "gravando" ? "Ouvindo... fale com calma" : ouvindo === "transcrevendo" ? "Entendendo o que você falou..." : envios.length ? "O que fazer com isso?" : `Peça para a ${nome}`}
                  onChange={(e) => setTexto(e.target.value)}
                  onPaste={(e) => { const fs = Array.from(e.clipboardData.files); if (fs.length) { e.preventDefault(); anexar(fs); } }}
                  onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void enviar(texto); } }} />
                {vozDisponivel && (
                  <button type="button" className={`sec-mic${ouvindo ? " on" : ""}`} onClick={() => void ouvir()} disabled={enviando || ouvindo === "transcrevendo"}
                    aria-label={rotuloMic} title={rotuloMic} aria-pressed={!!ouvindo}>
                    {ouvindo === "navegador" || ouvindo === "gravando" ? <MicOff size={18} /> : <Mic size={18} />}
                  </button>
                )}
                <button type="submit" className="sec-enviar" disabled={(!texto.trim() && !prontos.length) || enviando || subindo || !!ouvindo}
                  aria-label={subindo ? "Esperando os arquivos subirem" : "Enviar"}><SendHorizontal size={18} /></button>
              </div>
            </form>
          )}
          {estado?.ligada && acesso.master && <p className="sec-rodape tiny muted">A {nome} usa inteligência artificial e pode errar. Confira o cartão antes de aprovar.</p>}
        </div>
      )}
    </>
  );
}

/* ---------------------------------------------------------------- one answer: her words, the changes to approve, the buttons */
function Resposta({ m, nome, tela, irPara, onPropostas, onNovas }: {
  m: MensagemSecretaria; nome: string; tela: string; irPara: (c: string) => void; onPropostas: (ps: PropostaSecretaria[]) => void;
  onNovas: (ms: MensagemSecretaria[]) => void;
}) {
  return (
    <div className="sec-resposta">
      <span className="sec-avatar" aria-hidden>{nome[0]}</span>
      <div className="sec-resposta-corpo">
        <div className="sec-bolha ela"><Texto t={m.texto} irPara={irPara} /></div>
        {m.propostas.length > 0 && <Cartao ps={m.propostas} tela={tela} irPara={irPara} onPropostas={onPropostas} onNovas={onNovas} />}
        {m.arquivos?.map((a) => <ArquivoDoc key={a.id} a={a} irPara={irPara} />)}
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

/** A document's text on a sheet, as it reads on paper (the letterhead and the signatures come in the PDF). */
function Papel({ texto }: { texto: string }) {
  return <div className="sec-papel" tabIndex={0} aria-label="Prévia do documento">{texto}</div>;
}

/** A document issued: its PDF to download (made by the server), its screen, and a preview of its text. */
function ArquivoDoc({ a, irPara }: { a: ArquivoSecretaria; irPara: (c: string) => void }) {
  const [ver, setVer] = useState(false);
  const dia = a.data ? `${a.data.slice(8, 10)}/${a.data.slice(5, 7)}/${a.data.slice(0, 4)}` : "";
  return (
    <div className="sec-doc">
      <div className="sec-doc-topo">
        <span className="sec-doc-ico" aria-hidden><FileText size={18} /></span>
        <span className="sec-doc-nome"><b>{a.titulo}</b><small>PDF{dia ? ` · emitido em ${dia}` : ""}</small></span>
      </div>
      {ver && a.previa && <Papel texto={a.previa} />}
      <span className="sec-botoes">
        <a className="btn primary sm" href={a.pdf} download><Download size={14} aria-hidden />Baixar PDF</a>
        {a.previa && <button type="button" className="btn sm" aria-expanded={ver} onClick={() => setVer((v) => !v)}>
          {ver ? <><EyeOff size={14} aria-hidden />Esconder prévia</> : <><Eye size={14} aria-hidden />Ver prévia</>}</button>}
        <BotaoTela l={{ caminho: a.ver, rotulo: "Abrir documento" }} irPara={irPara} />
      </span>
    </div>
  );
}

/** A text to copy (an invite's link with its message): to paste in an e-mail or anywhere else. */
function BotaoCopiar({ rotulo, texto }: { rotulo: string; texto: string }) {
  const [copiado, setCopiado] = useState(false);
  return (
    <button type="button" className="btn sm" onClick={() => navigator.clipboard?.writeText(texto).then(() => setCopiado(true), () => {})}>
      {copiado ? <><Check size={14} aria-hidden />Copiado</> : <><Copy size={14} aria-hidden />{rotulo}</>}
    </button>
  );
}

const ICONE = { adicionar: <Plus size={15} aria-hidden />, alterar: <Pencil size={14} aria-hidden />, remover: <Trash2 size={14} aria-hidden /> };
const ACAO = { adicionar: "Adicionar", alterar: "Alterar", remover: "Remover" };
const SITUACAO: Record<PropostaSecretaria["estado"], [string, string]> = {
  pendente: ["Esperando você", "warn"], feita: ["Feito", "ok"], recusada: ["Não feito", "outline"], erro: ["Não deu certo", "bad"], vencida: ["Venceu", "outline"],
};

/** The changes of one answer: each one checked by default, "Aprovar" does the checked ones and turns down the rest. A
 *  next step she left for after the yes comes back as her new answer. */
function Cartao({ ps, tela, irPara, onPropostas, onNovas }: {
  ps: PropostaSecretaria[]; tela: string; irPara: (c: string) => void; onPropostas: (ps: PropostaSecretaria[]) => void; onNovas: (ms: MensagemSecretaria[]) => void;
}) {
  const pendentes = ps.filter((p) => p.estado === "pendente");
  const [marcadas, setMarcadas] = useState<Set<number>>(() => new Set(pendentes.map((p) => p.id)));
  const [fazendo, setFazendo] = useState(false);
  const [erro, setErro] = useState("");
  // a document's preview opens by itself when it is the only thing to approve: it is what the person has to check
  const [abertas, setAbertas] = useState<Set<number>>(() => new Set(pendentes.length === 1 && pendentes[0].previa ? [pendentes[0].id] : []));
  const andamento = useAndamento(fazendo);
  const decidir = async (aprovar: boolean) => {
    setFazendo(true);
    setErro("");
    try {
      const sim = aprovar ? pendentes.filter((p) => marcadas.has(p.id)).map((p) => p.id) : [];
      const nao = pendentes.filter((p) => !sim.includes(p.id)).map((p) => p.id);
      const r = sim.length
        ? await api.post<{ propostas: PropostaSecretaria[]; mensagens?: MensagemSecretaria[] }>("/secretaria/propostas/aprovar", { ids: sim, recusar: nao, tela })
        : await api.post<{ propostas: PropostaSecretaria[]; mensagens?: MensagemSecretaria[] }>("/secretaria/propostas/recusar", { ids: nao });
      onPropostas(r.propostas);
      if (r.mensagens?.length) onNovas(r.mensagens);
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
                {pend && p.previa && <>
                  <button type="button" className="sec-previa-btn" aria-expanded={abertas.has(p.id)}
                    onClick={() => setAbertas((s) => { const x = new Set(s); if (x.has(p.id)) x.delete(p.id); else x.add(p.id); return x; })}>
                    {abertas.has(p.id) ? <><EyeOff size={13} aria-hidden />Esconder a prévia</> : <><Eye size={13} aria-hidden />Ver a prévia</>}
                  </button>
                  {abertas.has(p.id) && <Papel texto={p.previa} />}
                </>}
                {!pend && <span className="sec-item-fim"><span className={`chip ${tom}`}>{rot}</span>{p.resultado && <span className="tiny muted">{p.resultado}</span>}</span>}
                {p.estado === "feita" && p.extra.arquivo && <ArquivoDoc a={p.extra.arquivo} irPara={irPara} />}
                {p.estado === "feita" && (p.extra.whatsapp || p.extra.link || p.extra.copiar) && (
                  <span className="sec-botoes">
                    {p.extra.whatsapp && <BotaoZap z={p.extra.whatsapp} />}
                    {p.extra.copiar && <BotaoCopiar rotulo={p.extra.copiar.rotulo} texto={p.extra.copiar.texto} />}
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
      {fazendo && <Andamento a={andamento} padrao="Fazendo o que você aprovou" />}
    </section>
  );
}
