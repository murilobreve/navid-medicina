// The microphone's gate, as Discord's input sensitivity: the sound passes once it is louder than the limit (dB) and stops a
// little after the voice does (350 ms, so the end of a word is not cut), opening in 5 ms and closing in 80 ms so it never
// clicks. The page hears the level and whether it is open, for its meter. Plain JavaScript: it runs in the AudioWorklet.
class Portao extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [{ name: "limite", defaultValue: -50, minValue: -100, maxValue: 0, automationRate: "k-rate" }];
  }

  constructor() {
    super();
    this.env = -120;       // the level followed with a short fall, in dB
    this.aberto = false;
    this.segura = 0;       // blocks left before closing
    this.ganho = 0;
    this.blocos = 0;
    this.ouvir = false;    // the page's meter is open: only then the level goes to it
    this.avisado = false;  // whether the page was last told it is open
    // the power averaged over ~10 ms: the short peaks of a fan's or a street's rumble no longer keep reopening the gate
    this.pot = 0;
    this.a = Math.exp(-128 / (0.01 * sampleRate));
    this.port.onmessage = (e) => { this.ouvir = !!(e.data && e.data.ouvir); };
    this.hold = Math.ceil((0.35 * sampleRate) / 128);
    this.abre = 1 / (0.005 * sampleRate);
    this.fecha = 1 / (0.08 * sampleRate);
  }

  process(inputs, outputs, params) {
    const ent = inputs[0], sai = outputs[0];
    if (!ent || ent.length === 0) return true;
    let soma = 0, n = 0;
    for (const ch of ent) { for (let i = 0; i < ch.length; i++) soma += ch[i] * ch[i]; n += ch.length; }
    this.pot = this.a * this.pot + (1 - this.a) * (n ? soma / n : 0);
    const db = 10 * Math.log10(this.pot + 1e-12);
    this.env = Math.max(db, this.env - 0.6);  // about 220 dB/s: a pause between syllables does not close it
    const limite = params.limite[0];
    if (this.env >= limite) { this.aberto = true; this.segura = this.hold; }
    else if (this.aberto && this.env >= limite - 6) this.segura = this.hold;  // 6 dB below the limit still counts as open
    else if (this.aberto && --this.segura <= 0) this.aberto = false;
    const alvo = this.aberto ? 1 : 0, passo = this.aberto ? this.abre : this.fecha;
    const len = ent[0].length;
    for (let c = 0; c < sai.length; c++) {
      const i0 = ent[Math.min(c, ent.length - 1)], o = sai[c];
      let g = this.ganho;
      for (let i = 0; i < len; i++) {
        g = alvo > g ? Math.min(alvo, g + passo) : Math.max(alvo, g - passo);
        o[i] = i0[i] * g;
      }
      if (c === sai.length - 1) this.ganho = g;
    }
    // opening and closing always go (the page checks the cleaned sound by them); the level for the meter, about 30 times
    // a second, only while it is open
    const mudou = this.aberto !== this.avisado;
    if (mudou || (++this.blocos % 12 === 0 && this.ouvir)) { this.avisado = this.aberto; this.port.postMessage({ nivel: this.env, aberto: this.aberto }); }
    return true;
  }
}

registerProcessor("navid-portao", Portao);
