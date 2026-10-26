import { loadRnnoise, RnnoiseWorkletNode } from "@sapphi-red/web-noise-suppressor";
import worklet from "@sapphi-red/web-noise-suppressor/rnnoiseWorklet.js?url";
import wasm from "@sapphi-red/web-noise-suppressor/rnnoise.wasm?url";
import wasmSimd from "@sapphi-red/web-noise-suppressor/rnnoise_simd.wasm?url";

/** The microphone through RNNoise, a small neural network that takes out keyboard, street and fan noise and keeps the
 *  voice. It runs on the device itself (an AudioWorklet): the sound goes nowhere else. Loaded only when a call needs it
 *  (about 150 KB), once per visit. The browser's own echo cancellation and noise suppression come before it. */
let binario: Promise<ArrayBuffer> | null = null;

/** `funciona`: false when the microphone has sound and the cleaned one is all silence (a browser whose audio graph does not
 *  pass the sound on, as some older iPhones); null when there was nothing to compare (the microphone itself quiet). */
export interface Limpeza { faixa: MediaStreamTrack; ctx: AudioContext; parar: () => void; funciona: () => boolean | null }

const ouvir = (ctx: AudioContext, no: AudioNode) => {
  const a = ctx.createAnalyser();
  a.fftSize = 2048;
  no.connect(a);
  const buf = new Float32Array(a.fftSize);
  return () => { a.getFloatTimeDomainData(buf); let m = 0; for (const x of buf) m = Math.max(m, Math.abs(x)); return m; };
};

export async function limpar(faixa: MediaStreamTrack): Promise<Limpeza> {
  binario ??= loadRnnoise({ url: wasm, simdUrl: wasmSimd }).catch((e) => { binario = null; throw e; });
  const ctx = new AudioContext({ sampleRate: 48000 });  // RNNoise works on 48 kHz frames
  try {
    const [bin] = await Promise.all([binario, ctx.audioWorklet.addModule(worklet)]);
    const fonte = ctx.createMediaStreamSource(new MediaStream([faixa]));
    const no = new RnnoiseWorkletNode(ctx, { wasmBinary: bin, maxChannels: 2 });
    const saida = ctx.createMediaStreamDestination();
    fonte.connect(no);
    no.connect(saida);
    const limpa = saida.stream.getAudioTracks()[0];
    const antes = ouvir(ctx, fonte), depois = ouvir(ctx, no);
    // a clear sound in (a voice, not the room's hiss, which the cleaning may well take to nothing) and nothing at all out
    const funciona = () => (antes() < 0.05 ? null : depois() > 0);
    return { faixa: limpa, ctx, funciona, parar: () => { fonte.disconnect(); no.destroy(); limpa.stop(); void ctx.close().catch(() => {}); } };
  } catch (e) {
    void ctx.close().catch(() => {});
    throw e;
  }
}
