import { loadRnnoise, RnnoiseWorkletNode } from "@sapphi-red/web-noise-suppressor";
import worklet from "@sapphi-red/web-noise-suppressor/rnnoiseWorklet.js?url";
import wasm from "@sapphi-red/web-noise-suppressor/rnnoise.wasm?url";
import wasmSimd from "@sapphi-red/web-noise-suppressor/rnnoise_simd.wasm?url";
import portaoUrl from "./portao.worklet.js?url&no-inline";  // a file of its own: the CSP takes no data: script

/** The microphone made cleaner on the device itself (AudioWorklets: the sound goes nowhere else), after the browser's own
 *  echo cancellation and noise suppression:
 *  - RNNoise, a small neural network that takes out keyboard, street and fan noise and keeps the voice (about 150 KB,
 *    loaded once per visit, only when a call needs it);
 *  - the gate (portao.worklet.js), Discord's input sensitivity: nothing passes below the limit, in dB. */
let binario: Promise<ArrayBuffer> | null = null;

export interface NivelPortao { nivel: number; aberto: boolean }

/** `funciona`: false when the microphone has sound and the cleaned one is all silence (a browser whose audio graph does not
 *  pass the sound on, as some older iPhones); null when there was nothing to compare. `limite`: the gate's, changed live.
 *  `aoNivel`: the gate's level and whether it is open, about 30 times a second, for its meter. */
export interface Limpeza {
  faixa: MediaStreamTrack; ctx: AudioContext; parar: () => void; funciona: () => boolean | null;
  limite: (db: number) => void; aoNivel: (cb: ((n: NivelPortao) => void) | null) => void;
}

const ouvir = (ctx: AudioContext, no: AudioNode) => {
  const a = ctx.createAnalyser();
  a.fftSize = 2048;
  no.connect(a);
  const buf = new Float32Array(a.fftSize);
  return () => { a.getFloatTimeDomainData(buf); let m = 0; for (const x of buf) m = Math.max(m, Math.abs(x)); return m; };
};

export async function limpar(faixa: MediaStreamTrack, { ruido, limite }: { ruido: boolean; limite: number | null }): Promise<Limpeza> {
  if (ruido) binario ??= loadRnnoise({ url: wasm, simdUrl: wasmSimd }).catch((e) => { binario = null; throw e; });
  const ctx = new AudioContext({ sampleRate: 48000 });  // RNNoise works on 48 kHz frames
  try {
    const [bin] = await Promise.all([ruido ? binario : null, ruido ? ctx.audioWorklet.addModule(worklet) : null,
      limite !== null ? ctx.audioWorklet.addModule(portaoUrl) : null]);
    const fonte = ctx.createMediaStreamSource(new MediaStream([faixa]));
    const saida = ctx.createMediaStreamDestination();
    let ultimo: AudioNode = fonte;
    const rn = bin ? new RnnoiseWorkletNode(ctx, { wasmBinary: bin, maxChannels: 2 }) : null;
    if (rn) { ultimo.connect(rn); ultimo = rn; }
    const antes = ouvir(ctx, fonte), depois = rn ? ouvir(ctx, rn) : null;
    const gate = limite !== null ? new AudioWorkletNode(ctx, "navid-portao") : null;
    if (gate) { gate.parameters.get("limite")?.setValueAtTime(limite!, ctx.currentTime); ultimo.connect(gate); ultimo = gate; }
    ultimo.connect(saida);
    const limpa = saida.stream.getAudioTracks()[0];
    return {
      faixa: limpa, ctx,
      // a clear sound in (a voice, not the room's hiss, which the cleaning may well take to nothing) and nothing at all out
      // of the noise reduction; the gate is silent on purpose, so it is not judged
      funciona: () => (!depois || antes() < 0.05 ? null : depois() > 0),
      limite: (db) => { gate?.parameters.get("limite")?.setValueAtTime(db, ctx.currentTime); },
      aoNivel: (cb) => { if (gate) gate.port.onmessage = cb ? (e: MessageEvent<NivelPortao>) => cb(e.data) : null; },
      parar: () => { fonte.disconnect(); rn?.destroy(); if (gate) gate.port.onmessage = null; limpa.stop(); void ctx.close().catch(() => {}); },
    };
  } catch (e) {
    void ctx.close().catch(() => {});
    throw e;
  }
}
