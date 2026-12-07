import { useCallback, useEffect, useRef, useState } from "react";
import type { MotorTranscricao, QuemFala } from "./types";

/** Turning the session's speech into text, on the psychologist's device, while the transcript is on.
 *  - `navegador`: the browser's own speech recognition (Chrome, Edge, Safari) listens to this device's microphone.
 *  - `servidor`: each side's sound (this microphone, and the patient's voice arriving through the call or from the
 *    shared Google Meet tab) is recorded in stretches of 15 seconds and sent to the server, which turns it into text
 *    and drops the sound.
 *  Only text is ever kept, by the server, encrypted. */

type Fonte = { quem: QuemFala; stream: MediaStream };
type Linha = { quem: QuemFala; texto: string; provisoria?: boolean };

interface Reconhecimento extends EventTarget {
  lang: string; continuous: boolean; interimResults: boolean;
  start(): void; stop(): void; abort(): void;
  onresult: ((e: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
}
type Construtor = new () => Reconhecimento;
const RECONHECIMENTO = (window as unknown as { SpeechRecognition?: Construtor; webkitSpeechRecognition?: Construtor }).SpeechRecognition
  ?? (window as unknown as { webkitSpeechRecognition?: Construtor }).webkitSpeechRecognition;
export const navegadorTranscreve = !!RECONHECIMENTO;
export const servidorGrava = typeof MediaRecorder !== "undefined";
/** Chrome and Edge on a computer can share another tab with its sound: a session on Google Meet. */
export const compartilhaAba = typeof navigator !== "undefined" && !!navigator.mediaDevices?.getDisplayMedia;

/** Google Meet runs in its own tab: the psychologist shares that tab with this page, and its sound is the patient's
 *  side (Meet does not play back one's own voice). The browser insists on a picture too: the smallest one, never shown
 *  or sent. Must be called straight from a click (the browser asks for one). */
export async function capturarAbaDoMeet(): Promise<MediaStream> {
  if (!compartilhaAba) throw new Error("Este navegador não compartilha o som de outra aba. Use o Chrome ou o Edge, no computador.");
  let s: MediaStream;
  try {
    s = await navigator.mediaDevices.getDisplayMedia({
      video: { displaySurface: "browser", frameRate: 1, width: 320, height: 180 },
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, suppressLocalAudioPlayback: false },
      preferCurrentTab: false, selfBrowserSurface: "exclude", surfaceSwitching: "include", systemAudio: "exclude",
    } as DisplayMediaStreamOptions);
  } catch (e) {
    throw new Error((e as Error).name === "NotAllowedError" ? "O compartilhamento da aba foi cancelado." : "Não deu para compartilhar a aba do Meet.");
  }
  if (!s.getAudioTracks().length) {
    s.getTracks().forEach((t) => t.stop());
    throw new Error("Faltou o som: escolha a aba do Meet e deixe marcado \"Compartilhar o áudio da guia\".");
  }
  return s;
}

const TRECHO_MS = 15000;

/** The browser's speech recognition failures (Web Speech API codes), in words that say what to do. */
const ERROS_VOZ: Record<string, string> = {
  "audio-capture": "O microfone não está disponível para transcrever. Confira em Aparelhos.",
  network: "O serviço de voz do navegador não respondeu. Confira a internet.",
  "language-not-supported": "O navegador não transcreve em português neste aparelho. Use o Chrome ou o Edge atualizados.",
  "bad-grammar": "O reconhecimento de voz do navegador falhou.",
};

async function enviarTexto(tid: number, quem: QuemFala, t_ms: number, texto: string) {
  const r = await fetch(`/api/transcricoes/${tid}/trechos`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ quem, t_ms, texto }) });
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).detail ?? `Erro ${r.status}`);
}

async function enviarSom(tid: number, quem: QuemFala, t_ms: number, som: Blob): Promise<string> {
  const r = await fetch(`/api/transcricoes/${tid}/audio?quem=${quem}&t_ms=${t_ms}`, { method: "POST", headers: { "Content-Type": som.type || "audio/webm" }, body: som });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.detail ?? `Erro ${r.status}`), { status: r.status });
  return j.texto ?? "";
}

/** `tid` and `inicio` (the transcript's start, in this browser's clock) while it runs; null stops everything. */
export function useTranscritor(tid: number | null, inicio: number, motor: MotorTranscricao, fontes: Fonte[], onParou: (motivo: string) => void) {
  const [linhas, setLinhas] = useState<Linha[]>([]);
  const [erro, setErro] = useState<string | null>(null);
  const [vez, setVez] = useState(0);  // "Tentar de novo": the recognition starts over
  const parou = useRef(onParou);
  useEffect(() => { parou.current = onParou; });
  const juntar = useCallback((l: Linha) => setLinhas((xs) => [...xs.filter((x) => !(x.provisoria && x.quem === l.quem)), l].slice(-6)), []);
  // the sources change as the patient's sound arrives or the microphone is turned on: one key per set of tracks
  const chave = fontes.map((f) => `${f.quem}:${f.stream.getAudioTracks().map((t) => t.id).join(",")}`).join("|");
  const fontesRef = useRef(fontes);
  fontesRef.current = fontes;

  useEffect(() => {
    setErro(null);
    if (!tid) { setLinhas([]); return; }
    let vivo = true;
    const ms = () => Math.max(0, Date.now() - inicio);
    const falhou = (e: Error & { status?: number }) => {
      if (!vivo) return;
      if (e.status === 409 || /autoriza|pausada/.test(e.message)) { vivo = false; parou.current(e.message); }
      else setErro(e.message);
    };

    if (motor === "navegador") {
      if (!RECONHECIMENTO) { parou.current("Este navegador não transcreve. Use o Chrome ou o Edge, ou o modo servidor."); return; }
      const quem = fontesRef.current[0]?.quem ?? "sala";
      const rec = new RECONHECIMENTO();
      rec.lang = "pt-BR"; rec.continuous = true; rec.interimResults = true;
      rec.onresult = (e) => {
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const r = e.results[i], texto = r[0].transcript.trim();
          if (!texto) continue;
          if (r.isFinal) { juntar({ quem, texto }); enviarTexto(tid, quem, ms(), texto).then(() => setErro(null), falhou); }
          else juntar({ quem, texto, provisoria: true });
        }
      };
      rec.onerror = (e) => {
        if (e.error === "not-allowed" || e.error === "service-not-allowed") { vivo = false; parou.current("O navegador não deixou usar o microfone para transcrever."); }
        else if (e.error !== "no-speech" && e.error !== "aborted") setErro(ERROS_VOZ[e.error] ?? "O navegador parou de transcrever.");
      };
      rec.onend = () => { if (vivo) { try { rec.start(); } catch { /* already starting */ } } };  // it stops by itself after silence
      try { rec.start(); } catch { /* already started */ }
      return () => { vivo = false; rec.onend = null; rec.abort(); };
    }

    // servidor: one recorder per side; each 15-second stretch is a whole file of its own
    if (!servidorGrava) { parou.current("Este navegador não grava áudio para transcrever."); return; }
    const gravadores: MediaRecorder[] = [];
    const tipo = ["audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/mp4"].find((t) => MediaRecorder.isTypeSupported?.(t)) ?? "";
    for (const f of fontesRef.current) {
      const faixas = f.stream.getAudioTracks();
      if (!faixas.length) continue;
      const so = new MediaStream(faixas);
      const gravar = () => {
        // a shared tab can stop on its own (the browser's "stop sharing"): its side just ends, the other goes on
        if (!vivo || !faixas.some((t) => t.readyState === "live")) return;
        const g = new MediaRecorder(so, tipo ? { mimeType: tipo, audioBitsPerSecond: 32000 } : undefined);
        const partes: Blob[] = [];
        const t0 = ms();
        g.ondataavailable = (e) => { if (e.data.size) partes.push(e.data); };
        g.onstop = () => {
          const som = new Blob(partes, { type: g.mimeType || tipo });
          if (som.size > 2000) {
            enviarSom(tid, f.quem, t0, som).then((texto) => { setErro(null); if (texto.trim()) juntar({ quem: f.quem, texto: texto.trim() }); }, falhou);
          }
          const i = gravadores.indexOf(g);
          if (i >= 0) gravadores.splice(i, 1);
          gravar();
        };
        g.start();
        gravadores.push(g);
        window.setTimeout(() => { if (g.state === "recording") g.stop(); }, TRECHO_MS);
      };
      gravar();
    }
    return () => {
      vivo = false;
      // the last stretch still goes: stopping sends what was said up to now
      for (const g of [...gravadores]) if (g.state === "recording") g.stop();
    };
  }, [tid, inicio, motor, chave, juntar, vez]);

  const tentar = useCallback(() => setVez((v) => v + 1), []);
  return { linhas, erro, tentar };
}
