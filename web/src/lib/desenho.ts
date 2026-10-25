/** Draws a post onto a canvas at Instagram's real size, in the consultório's colours, photo and type.
 *  Everything is drawn in the browser: nothing about the post goes to a server until the psychologist posts it. */
import { iniciais, PADRAO, sobre } from "./marca";
import { FORMATOS, type Formato, type Fundo, type Slide } from "./posts";

export interface Assina { nome: string; linha: string; instagram: string; foto: string; nome_consultorio: string }
export interface Cores { cor: string; cor_escura: string }

const SERIF = "Newsreader, Georgia, serif";
const SANS = "'IBM Plex Sans', system-ui, sans-serif";

let fontes: Promise<unknown> | null = null;
export function carregarFontes() {
  fontes ??= Promise.all([
    document.fonts.load(`500 100px ${SERIF}`), document.fonts.load(`italic 500 100px ${SERIF}`),
    document.fonts.load(`400 40px ${SANS}`), document.fonts.load(`600 40px ${SANS}`),
  ]).catch(() => null);
  return fontes;
}

export const imagens = new Map<string, Promise<HTMLImageElement | null>>();
export function imagem(src: string) {
  if (!imagens.has(src)) imagens.set(src, new Promise((ok) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => ok(null); i.src = src; }));
  return imagens.get(src)!;
}

export function linhas(ctx: CanvasRenderingContext2D, texto: string, larg: number): string[] {
  const out: string[] = [];
  for (const par of texto.split("\n")) {
    let atual = "";
    for (const p of par.split(/\s+/).filter(Boolean)) {
      const t = atual ? `${atual} ${p}` : p;
      if (ctx.measureText(t).width > larg && atual) { out.push(atual); atual = p; } else atual = t;
    }
    out.push(atual);
  }
  return out;
}

/** The largest size from `max` down that fits `texto` in `larg` x `alt`. */
export function caber(ctx: CanvasRenderingContext2D, texto: string, fonte: (s: number) => string, larg: number, alt: number, max: number, min: number, lh: number) {
  for (let s = max; s >= min; s -= 2) {
    ctx.font = fonte(s);
    const ls = linhas(ctx, texto, larg);
    if (ls.length * s * lh <= alt) return { s, ls };
  }
  ctx.font = fonte(min);
  return { s: min, ls: linhas(ctx, texto, larg) };
}

/** a + (b - a) * t, colour by colour: the light background and light ink take a little of the consultório's colour */
export function mistura(a: string, b: string, t: number) {
  const pa = parseInt(a.slice(1), 16), pb = parseInt(b.slice(1), 16);
  const ch = [16, 8, 0].map((k) => Math.round(((pa >> k) & 255) + ((((pb >> k) & 255) - ((pa >> k) & 255)) * t)));
  return "#" + ch.map((x) => x.toString(16).padStart(2, "0")).join("");
}

function luz(hex: string) {
  const n = parseInt(hex.slice(1, 7), 16);
  const c = [16, 8, 0].map((k) => { const v = ((n >> k) & 255) / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
const contraste = (a: string, b: string) => { const [x, y] = [luz(a), luz(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

/** The small text (the CRP line, the name, the @, the text under a title) on the consultório's own colour: the ink
 *  the colour asks for, softened only while it still reads at 4.5:1, and pure black or white when even it does not. */
function legiveis(bg: string, tinta: string) {
  const forte = contraste(bg, tinta) >= 4.5 ? tinta : contraste(bg, "#000000") >= contraste(bg, "#FFFFFF") ? "#000000" : "#FFFFFF";
  const suave = [0.78, 0.86, 0.93].map((t) => mistura(bg, forte, t)).find((x) => contraste(bg, x) >= 4.5) ?? forte;
  return { forte, suave };
}

function paleta(fundo: Fundo, c: Cores) {
  const cor = c.cor || PADRAO.cor, escura = c.cor_escura || PADRAO.cor_escura;
  if (fundo === "cor") { const { forte, suave } = legiveis(cor, sobre(cor)); return { bg: cor, tinta: sobre(cor), forte, suave, acento: escura, sobreAcento: sobre(escura), linha: sobre(cor) === "#FFFFFF" ? "rgba(255,255,255,.3)" : "rgba(23,25,28,.18)" }; }
  if (fundo === "escuro") { const t = mistura("#FFFFFF", cor, 0.06); return { bg: escura, tinta: t, ...legiveis(escura, t), acento: cor, sobreAcento: sobre(cor), linha: t + "33" }; }
  const bg = mistura("#FFFFFF", cor, 0.09);
  return { bg, tinta: "#1C1E21", forte: "#1C1E21", suave: "#575B62", acento: cor, sobreAcento: sobre(cor), linha: "rgba(28,30,33,.14)" };
}

export async function desenhar(cv: HTMLCanvasElement, s: Slide, formato: Formato, fundo: Fundo, cores: Cores, quem: Assina, pos?: { i: number; n: number }) {
  await carregarFontes();
  const { w, h } = FORMATOS[formato];
  cv.width = w; cv.height = h;
  const ctx = cv.getContext("2d")!;
  const P = paleta(fundo, cores);
  const M = 96;
  const topo = formato === "stories" ? 250 : M;          // stories: the top and bottom bands are covered by Instagram's buttons
  const base = formato === "stories" ? h - 300 : h - M;
  ctx.fillStyle = P.bg;
  ctx.fillRect(0, 0, w, h);
  ctx.textBaseline = "alphabetic";

  // the signature at the bottom: photo or initials, name, title and CRP, the @
  const foto = quem.foto ? await imagem(quem.foto) : null;
  const R = 44, fy = base - R;
  ctx.save();
  ctx.beginPath(); ctx.arc(M + R, fy, R, 0, Math.PI * 2); ctx.closePath();
  if (foto) { ctx.clip(); ctx.drawImage(foto, M, fy - R, R * 2, R * 2); }
  else { ctx.fillStyle = P.acento; ctx.fill(); ctx.fillStyle = P.sobreAcento; ctx.font = `600 32px ${SANS}`; ctx.textAlign = "center"; ctx.fillText(iniciais(quem.nome_consultorio || quem.nome) || "C", M + R, fy + 11); }
  ctx.restore();
  // the signature is small on a phone's screen (about 9 px): full ink, at least 4.5:1, and the CRP line a bit larger
  ctx.textAlign = "left";
  ctx.fillStyle = P.forte; ctx.font = `600 32px ${SANS}`;
  ctx.fillText(quem.nome, M + R * 2 + 22, fy - 6);
  ctx.font = `500 29px ${SANS}`;
  ctx.fillText(quem.linha, M + R * 2 + 22, fy + 32);
  if (quem.instagram) { ctx.textAlign = "right"; ctx.font = `500 29px ${SANS}`; ctx.fillText(`@${quem.instagram}`, w - M, fy + 12); ctx.textAlign = "left"; }
  ctx.fillStyle = P.linha; ctx.fillRect(M, fy - R - 36, w - 2 * M, 2);
  const limite = fy - R - 72;   // text ends above the rule

  // a carousel says where you are
  if (pos && pos.n > 1) { ctx.textAlign = "right"; ctx.fillStyle = P.suave; ctx.font = `500 28px ${SANS}`; ctx.fillText(`${pos.i + 1} de ${pos.n}`, w - M, topo + 28); ctx.textAlign = "left"; }

  let y = topo;
  const larg = w - 2 * M;
  if (s.chamada) {
    ctx.font = `600 34px ${SANS}`; ctx.fillStyle = P.forte;
    ctx.fillText(s.chamada, M, y + 30);
    ctx.fillStyle = P.acento; ctx.fillRect(M, y + 50, Math.min(larg, ctx.measureText(s.chamada).width), 8);
    y += 120;
  }

  if (s.layout === "frase") {
    ctx.fillStyle = P.acento; ctx.font = `500 260px ${SERIF}`; ctx.fillText("“", M - 12, y + 170);
    y += 200;
    const { s: tam, ls } = caber(ctx, s.titulo, (z) => `italic 500 ${z}px ${SERIF}`, larg, limite - y - 60, 92, 44, 1.22);
    ctx.fillStyle = P.tinta;
    ls.forEach((l, i) => ctx.fillText(l, M, y + tam + i * tam * 1.22));
    return;
  }

  const corpo = s.texto ?? "";
  const itens = s.itens?.filter((x) => x.trim()) ?? [];
  // reserve room under the title for the text, the items and the call to action
  ctx.font = `400 38px ${SANS}`;
  const lsTexto = corpo ? linhas(ctx, corpo, larg) : [];
  ctx.font = `400 40px ${SANS}`;
  const lsItens = itens.map((t) => linhas(ctx, t, larg - 56));
  const altItens = lsItens.reduce((a, l) => a + l.length * 54 + 34, 0);
  const altTexto = lsTexto.length * 54;
  const altCta = s.cta ? 120 : 0;
  const altTitulo = Math.max(140, limite - y - altItens - altTexto - altCta - (altItens || altTexto ? 50 : 0));
  const grande = s.layout === "capa" || s.layout === "pergunta";
  const { s: tam, ls } = caber(ctx, s.titulo, (z) => `500 ${z}px ${SERIF}`, larg, altTitulo, grande ? (formato === "stories" ? 124 : 112) : s.layout === "agenda" ? 96 : 80, 46, 1.08);
  // a cover sits low, near its text; a list starts at the top
  if (grande && !itens.length) y = Math.max(y, limite - altTexto - altCta - 40 - ls.length * tam * 1.08 - (formato === "stories" ? 160 : 60));
  // the open slots sit together, just above their button
  if (s.layout === "agenda") y = Math.max(y, limite - altCta - 56 - (ls.length * tam * 1.08 + 48 + altItens + 10 + altTexto + 20));
  ctx.fillStyle = P.tinta;
  ls.forEach((l, i) => ctx.fillText(l, M, y + tam + i * tam * 1.08));
  y += ls.length * tam * 1.08 + 48;

  if (itens.length) {
    ctx.font = `400 40px ${SANS}`;
    lsItens.forEach((l) => {
      ctx.fillStyle = P.acento; ctx.fillRect(M, y + 18, 18, 18);
      ctx.fillStyle = P.forte;
      l.forEach((t, j) => ctx.fillText(t, M + 56, y + 36 + j * 54));
      y += l.length * 54 + 34;
    });
    y += 10;
  }
  if (corpo) {
    ctx.font = `400 38px ${SANS}`; ctx.fillStyle = P.suave;
    lsTexto.forEach((l, i) => ctx.fillText(l, M, y + 38 + i * 54));
    y += lsTexto.length * 54 + 20;
  }
  if (s.cta) {
    const ch = 92, cy = limite - ch;
    ctx.fillStyle = P.acento;
    ctx.beginPath(); ctx.roundRect(M, cy, larg, ch, 18); ctx.fill();
    ctx.fillStyle = P.sobreAcento; ctx.font = `600 36px ${SANS}`; ctx.textAlign = "center";
    ctx.fillText(s.cta, w / 2, cy + ch / 2 + 13); ctx.textAlign = "left";
  }
}

export function baixar(cv: HTMLCanvasElement, nome: string): Promise<void> {
  return new Promise((ok) => cv.toBlob((b) => {
    if (!b) return ok();
    void salvarArquivo(b, nome).then(ok);
  }, "image/png"));
}

function salvarArquivo(b: Blob, nome: string): Promise<void> {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(b); a.download = nome;
  document.body.appendChild(a); a.click(); a.remove();
  return new Promise((ok) => window.setTimeout(() => { URL.revokeObjectURL(a.href); ok(); }, 400));
}

const CRC = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
function crc32(b: Uint8Array) { let c = 0xFFFFFFFF; for (const x of b) c = CRC[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }

/** A carousel as one .zip, with its images in order (kept as they are: a PNG is already compressed), so the browser
 *  saves one file instead of asking about several downloads. */
export async function baixarZip(imagens: { nome: string; cv: HTMLCanvasElement }[], nome: string) {
  const agora = new Date();
  const hora = (agora.getHours() << 11) | (agora.getMinutes() << 5) | (agora.getSeconds() >> 1);
  const dia = ((agora.getFullYear() - 1980) << 9) | ((agora.getMonth() + 1) << 5) | agora.getDate();
  const arquivos: BlobPart[] = [], indice: BlobPart[] = [];
  let pos = 0, tamIndice = 0;
  for (const im of imagens) {
    const blob = await new Promise<Blob | null>((ok) => im.cv.toBlob(ok, "image/png"));
    if (!blob) continue;
    const dados = new Uint8Array(await blob.arrayBuffer()), n = new TextEncoder().encode(im.nome), crc = crc32(dados);
    const cab = (assinatura: number, tam: number, campos: [number, number, 2 | 4][]) => {
      const v = new DataView(new ArrayBuffer(tam));
      v.setUint32(0, assinatura, true);
      for (const [onde, valor, bytes] of campos) { if (bytes === 2) v.setUint16(onde, valor, true); else v.setUint32(onde, valor, true); }
      return v.buffer;
    };
    // version 2.0, names in UTF-8 (bit 11), stored (no compression)
    arquivos.push(cab(0x04034b50, 30, [[4, 20, 2], [6, 0x800, 2], [10, hora, 2], [12, dia, 2], [14, crc, 4], [18, dados.length, 4], [22, dados.length, 4], [26, n.length, 2]]), n, dados);
    indice.push(cab(0x02014b50, 46, [[4, 20, 2], [6, 20, 2], [8, 0x800, 2], [12, hora, 2], [14, dia, 2], [16, crc, 4], [20, dados.length, 4], [24, dados.length, 4],
      [28, n.length, 2], [42, pos, 4]]), n);
    pos += 30 + n.length + dados.length;
    tamIndice += 46 + n.length;
  }
  const fim = new DataView(new ArrayBuffer(22));
  fim.setUint32(0, 0x06054b50, true);
  fim.setUint16(8, indice.length / 2, true); fim.setUint16(10, indice.length / 2, true);
  fim.setUint32(12, tamIndice, true); fim.setUint32(16, pos, true);
  await salvarArquivo(new Blob([...arquivos, ...indice, fim.buffer], { type: "application/zip" }), nome);
}
