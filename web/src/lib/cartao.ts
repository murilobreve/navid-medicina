/** The consultório's card, drawn in the browser in its colours: a business card to print (9 x 5 cm at 300 dpi) and a
 *  digital one for WhatsApp and stories, both with the QR code of the consultório's page. */
import { carregarFontes, imagem, linhas, mistura } from "./desenho";
import { PADRAO, sobre } from "./marca";

export interface DadosCartao {
  nome_consultorio: string; quem: string; frase: string;
  url: string; endereco_curto: string;           // the page: what the QR opens, and how it reads printed
  whatsapp: string; instagram: string; local: string;  // local: the street, a line break, the neighbourhood and city
  foto: string; foto_tipo: "foto" | "logo"; cor: string; cor_escura: string;
}

const SERIF = "Newsreader, Georgia, serif";
const SANS = "'IBM Plex Sans', system-ui, sans-serif";

export const TAMANHOS = { visita: { w: 1063, h: 591 }, digital: { w: 1080, h: 1350 } } as const;
export type TipoCartao = keyof typeof TAMANHOS;

function cores(d: DadosCartao) {
  const cor = /^#[0-9a-f]{6}$/i.test(d.cor) ? d.cor : PADRAO.cor;
  const escura = /^#[0-9a-f]{6}$/i.test(d.cor_escura) ? d.cor_escura : PADRAO.cor_escura;
  // the QR and the band need a really dark colour: a light menu colour falls back to ink
  const fundoQr = sobre(escura) === "#FFFFFF" ? escura : "#17191C";
  return { cor, escura: fundoQr };
}

async function qr(url: string, lado: number, escura: string): Promise<HTMLCanvasElement> {
  const cv = document.createElement("canvas");
  const { default: QRCode } = await import("qrcode");
  await QRCode.toCanvas(cv, url, { width: lado, margin: 1, errorCorrectionLevel: "M", color: { dark: escura, light: "#FFFFFF" } });
  return cv;
}

function redondo(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath(); ctx.roundRect(x, y, w, h, r);
}

async function retrato(ctx: CanvasRenderingContext2D, d: DadosCartao, x: number, y: number, lado: number, fundo: string) {
  const img = d.foto ? await imagem(d.foto) : null;
  ctx.save();
  if (d.foto_tipo === "logo" || !img) { redondo(ctx, x, y, lado, lado, lado * 0.22); } else { ctx.beginPath(); ctx.arc(x + lado / 2, y + lado / 2, lado / 2, 0, Math.PI * 2); }
  ctx.fillStyle = img && d.foto_tipo === "logo" ? "#FFFFFF" : fundo; ctx.fill(); ctx.clip();
  if (img) {
    const pad = d.foto_tipo === "logo" ? lado * 0.1 : 0;
    ctx.drawImage(img, x + pad, y + pad, lado - pad * 2, lado - pad * 2);
  } else {
    ctx.fillStyle = sobre(fundo); ctx.font = `500 ${Math.round(lado * 0.4)}px ${SERIF}`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    const ini = d.nome_consultorio.replace(/^(consult[óo]rio|espa[çc]o)\s+/i, "").split(/\s+/).slice(0, 2).map((p) => p[0]).join("").toUpperCase();
    ctx.fillText(ini || "C", x + lado / 2, y + lado / 2 + lado * 0.03);
  }
  ctx.restore();
}

/** `t` wrapped to `larg` in the current font, at most `max` lines (the last one cut with "..."). */
function quebrar(ctx: CanvasRenderingContext2D, t: string, larg: number, max: number): string[] {
  const ls = linhas(ctx, t, larg);
  if (ls.length <= max) return ls;
  const fim = ls.slice(0, max);
  fim[max - 1] = fim[max - 1].replace(/\s*\S+$/, "") + "...";
  return fim;
}

function texto(ctx: CanvasRenderingContext2D, t: string, x: number, y: number, larg: number, fonte: string, cor: string, max = 2, lh = 1.25) {
  ctx.font = fonte; ctx.fillStyle = cor; ctx.textAlign = "left"; ctx.textBaseline = "top";
  const tam = parseInt(fonte.match(/(\d+)px/)?.[1] ?? "20", 10);
  const ls = quebrar(ctx, t, larg, max);
  ls.forEach((l, i) => ctx.fillText(l, x, y + i * tam * lh));
  return y + ls.length * tam * lh;
}

/** The contacts as lines to draw: the page's address first (in the dark colour), the street on up to two lines. */
function linhasDeContato(ctx: CanvasRenderingContext2D, d: DadosCartao, larg: number) {
  return contatos(d).flatMap((c, i) => quebrar(ctx, c, larg, 2).map((t) => ({ t, forte: i === 0 })));
}

function contatos(d: DadosCartao): string[] {
  return [d.endereco_curto, d.whatsapp && `WhatsApp ${d.whatsapp}`, d.instagram && `@${d.instagram}`, d.local].filter(Boolean) as string[];
}

/** Paints the card on `cv` at its real size. */
export async function desenharCartao(cv: HTMLCanvasElement, d: DadosCartao, tipo: TipoCartao) {
  await carregarFontes();
  const { w, h } = TAMANHOS[tipo];
  cv.width = w; cv.height = h;
  const ctx = cv.getContext("2d")!;
  const { cor, escura } = cores(d);
  const tinta = "#17191C", suave = "#4A5160";
  if (tipo === "visita") {
    // the left: who; the right: a band in the dark colour with the QR
    ctx.fillStyle = mistura("#FFFFFF", cor, 0.06); ctx.fillRect(0, 0, w, h);
    const banda = 360;
    ctx.fillStyle = escura; ctx.fillRect(w - banda, 0, banda, h);
    ctx.fillStyle = cor; ctx.fillRect(w - banda - 10, 0, 10, h);
    const q = await qr(d.url, 250, escura);
    ctx.fillStyle = "#FFFFFF"; redondo(ctx, w - banda + 40, 92, 280, 280, 22); ctx.fill();
    ctx.drawImage(q, w - banda + 55, 107, 250, 250);
    ctx.fillStyle = "rgba(255,255,255,.88)"; ctx.font = `500 26px ${SANS}`; ctx.textAlign = "center"; ctx.textBaseline = "top";
    ctx.fillText("Marque uma conversa", w - banda / 2, 400);
    ctx.fillStyle = "rgba(255,255,255,.6)"; ctx.font = `400 21px ${SANS}`; ctx.fillText("aponte a câmera do celular", w - banda / 2, 436);
    const x = 64, larg = w - banda - 10 - x - 44;
    await retrato(ctx, d, x, 58, 112, escura);
    let y = texto(ctx, d.nome_consultorio, x + 136, 66, larg - 136, `500 46px ${SERIF}`, tinta, 2, 1.08);
    y = Math.max(y + 8, 186);
    y = texto(ctx, d.quem, x, y, larg, `500 25px ${SANS}`, tinta, 2) + 6;
    if (d.frase) y = texto(ctx, d.frase, x, y, larg, `400 23px ${SANS}`, suave, 2) + 4;
    // the contacts at the bottom, under a short line in the consultório's colour
    ctx.font = `400 22px ${SANS}`; ctx.textAlign = "left"; ctx.textBaseline = "top";
    const ls = linhasDeContato(ctx, d, larg).slice(0, 6);
    const topo = Math.max(h - 58 - (ls.length - 1) * 32, y + 34);
    ctx.fillStyle = cor; ctx.fillRect(x, topo - 24, 44, 4);
    ls.forEach((l, i) => { ctx.fillStyle = l.forte ? escura : suave; ctx.fillText(l.t, x, topo + i * 32); });
    return;
  }
  // the digital card: a band on top, who in the middle, the QR big, the contacts under it
  ctx.fillStyle = mistura("#F6F7F9", cor, 0.08); ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = escura; ctx.fillRect(0, 0, w, 300);
  const grad = ctx.createLinearGradient(0, 0, w, 300); grad.addColorStop(0, "rgba(0,0,0,0)"); grad.addColorStop(1, cor + "55");
  ctx.fillStyle = grad; ctx.fillRect(0, 0, w, 300);
  ctx.fillStyle = mistura("#F6F7F9", cor, 0.08); ctx.beginPath(); ctx.arc(w / 2, 300, 118, 0, Math.PI * 2); ctx.fill();
  await retrato(ctx, d, w / 2 - 100, 200, 200, escura);
  ctx.textAlign = "center"; ctx.textBaseline = "top";
  // measured first: the space left over goes around the QR, so a card without a phrase has no hole in the middle
  ctx.font = `500 64px ${SERIF}`;
  const nome = quebrar(ctx, d.nome_consultorio, w - 160, 2);
  ctx.font = `500 30px ${SANS}`;
  const quem = quebrar(ctx, d.quem, w - 160, 2);
  ctx.font = `400 28px ${SANS}`;
  const frase = d.frase ? quebrar(ctx, d.frase, w - 200, 2) : [];
  ctx.font = `400 26px ${SANS}`;
  const cs = linhasDeContato(ctx, d, w - 160).slice(0, 5);
  const textoAlto = nome.length * 72 + 14 + quem.length * 40 + 8 + (frase.length ? frase.length * 38 + 12 : 0);
  // the QR's white frame (22), the line under it and the contacts (84 + 38 each) and the QR: the rest is two equal gaps
  const resto = h - 440 - textoAlto - 22 - 84 - cs.length * 38;
  const lado = Math.max(240, Math.min(330, resto - 2 * 48));
  const vao = Math.max(24, (resto - lado) / 2);
  let y = 440;
  ctx.font = `500 64px ${SERIF}`; ctx.fillStyle = tinta;
  nome.forEach((l) => { ctx.fillText(l, w / 2, y); y += 72; });
  y += 14; ctx.font = `500 30px ${SANS}`;
  quem.forEach((l) => { ctx.fillText(l, w / 2, y); y += 40; });
  y += 8;
  if (frase.length) {
    ctx.font = `400 28px ${SANS}`; ctx.fillStyle = suave;
    frase.forEach((l) => { ctx.fillText(l, w / 2, y); y += 38; });
    y += 12;
  }
  const top = y + vao + 22;
  const q = await qr(d.url, lado, escura);
  ctx.fillStyle = "#FFFFFF"; redondo(ctx, w / 2 - lado / 2 - 22, top - 22, lado + 44, lado + 44, 28); ctx.fill();
  ctx.drawImage(q, w / 2 - lado / 2, top, lado, lado);
  ctx.font = `500 26px ${SANS}`; ctx.fillStyle = escura; ctx.fillText("Aponte a câmera para marcar uma conversa", w / 2, top + lado + 42);
  ctx.font = `400 26px ${SANS}`;
  cs.forEach((l, i) => { ctx.fillStyle = l.forte ? escura : suave; ctx.fillText(l.t, w / 2, top + lado + 96 + i * 38); });
}

/** A sheet of ten business cards (two columns, five rows) to print on A4 and cut. */
export function imprimirFolha(png: string) {
  const folha = document.createElement("div");
  folha.id = "folha-cartoes";
  for (let i = 0; i < 10; i++) { const img = document.createElement("img"); img.src = png; img.alt = ""; folha.appendChild(img); }
  document.body.appendChild(folha);
  document.body.classList.add("imprimindo-cartoes");
  const fim = () => { folha.remove(); document.body.classList.remove("imprimindo-cartoes"); window.removeEventListener("afterprint", fim); };
  window.addEventListener("afterprint", fim);
  // the images are data URLs: decoded before the print dialog takes its picture
  Promise.all([...folha.querySelectorAll("img")].map((i) => i.decode().catch(() => null))).then(() => window.print());
}
