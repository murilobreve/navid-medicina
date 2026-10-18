/** An article's cover drawn in the consultório's colours (1200 x 630, the size link previews use): the theme, the
 *  title in the editorial letter and, at the foot, the consultório's photo or logo and name. Drawn in the browser
 *  and sent as an image (app/artigos.py keeps it; it becomes public only with the article). */
import { caber, carregarFontes, imagem, mistura } from "./desenho";
import { iniciais, PADRAO, sobre, type FotoTipo } from "./marca";

export interface DadosCapa { titulo: string; tema: string; nome_consultorio: string; cor: string; cor_escura: string; foto: string; foto_tipo?: FotoTipo }

const SERIF = "Newsreader, Georgia, serif";
const SANS = "'IBM Plex Sans', system-ui, sans-serif";
export const CAPA = { w: 1200, h: 630 };

export async function desenharCapa(cv: HTMLCanvasElement, d: DadosCapa) {
  await carregarFontes();
  const { w, h } = CAPA;
  cv.width = w; cv.height = h;
  const ctx = cv.getContext("2d")!;
  const cor = /^#[0-9a-f]{6}$/i.test(d.cor) ? d.cor : PADRAO.cor;
  const escura = /^#[0-9a-f]{6}$/i.test(d.cor_escura) && sobre(d.cor_escura) === "#FFFFFF" ? d.cor_escura : PADRAO.cor_escura;
  const fundo = ctx.createLinearGradient(0, 0, w, h);
  fundo.addColorStop(0, mistura(escura, cor, 0.32));
  fundo.addColorStop(0.55, escura);
  fundo.addColorStop(1, escura);
  ctx.fillStyle = fundo; ctx.fillRect(0, 0, w, h);
  // a soft glow of the consultório's colour in the corner
  const brilho = ctx.createRadialGradient(w - 140, 70, 10, w - 140, 70, 420);
  brilho.addColorStop(0, cor + "55"); brilho.addColorStop(1, cor + "00");
  ctx.fillStyle = brilho; ctx.fillRect(0, 0, w, h);
  const x = 84;
  ctx.textBaseline = "top"; ctx.textAlign = "left";
  // the theme, small, in the consultório's colour (light enough on the dark)
  ctx.font = `600 26px ${SANS}`; ctx.fillStyle = sobre(cor) === "#FFFFFF" ? mistura(cor, "#FFFFFF", 0.45) : cor;
  const tema = (d.tema || "Artigo").toUpperCase();
  ctx.fillText(tema.length > 40 ? `${tema.slice(0, 39)}...` : tema, x, 84);
  // the title, as large as fits in four lines
  const { s, ls } = caber(ctx, d.titulo || "Artigo sem título", (n) => `500 ${n}px ${SERIF}`, w - x * 2, 300, 72, 40, 1.12);
  ctx.fillStyle = "#FFFFFF";
  ls.slice(0, 5).forEach((l, i) => ctx.fillText(l, x, 132 + i * s * 1.12));
  // at the foot: the photo or logo, and the consultório's name
  const lado = 64, y = h - 84 - lado;
  const img = d.foto ? await imagem(d.foto) : null;
  ctx.save();
  if (img && d.foto_tipo === "logo") { ctx.beginPath(); ctx.roundRect(x, y, lado, lado, 14); ctx.fillStyle = "#FFFFFF"; ctx.fill(); ctx.clip(); ctx.drawImage(img, x + 6, y + 6, lado - 12, lado - 12); }
  else if (img) { ctx.beginPath(); ctx.arc(x + lado / 2, y + lado / 2, lado / 2, 0, Math.PI * 2); ctx.clip(); ctx.drawImage(img, x, y, lado, lado); }
  else {
    ctx.beginPath(); ctx.arc(x + lado / 2, y + lado / 2, lado / 2, 0, Math.PI * 2); ctx.fillStyle = cor; ctx.fill();
    ctx.fillStyle = sobre(cor); ctx.font = `600 24px ${SANS}`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText(iniciais(d.nome_consultorio) || "C", x + lado / 2, y + lado / 2 + 1);
  }
  ctx.restore();
  ctx.textAlign = "left"; ctx.textBaseline = "middle"; ctx.fillStyle = "rgba(255,255,255,.86)"; ctx.font = `500 26px ${SANS}`;
  ctx.fillText(d.nome_consultorio, x + lado + 20, y + lado / 2);
}

/** The cover as a JPEG data URL, small enough to send. */
export async function capaComoImagem(d: DadosCapa): Promise<string> {
  const cv = document.createElement("canvas");
  await desenharCapa(cv, d);
  return cv.toDataURL("image/jpeg", 0.88);
}

/** A photo chosen by the psychologist, cut to the cover's shape (the middle of it) and made lighter. */
export function fotoComoCapa(arquivo: File): Promise<string> {
  return new Promise((ok, erro) => {
    const r = new FileReader();
    r.onerror = () => erro(new Error("Não deu para ler essa foto."));
    r.onload = () => {
      const i = new Image();
      i.onerror = () => erro(new Error("Essa imagem não abriu. Tente uma foto JPG ou PNG."));
      i.onload = () => {
        const cv = document.createElement("canvas");
        cv.width = CAPA.w; cv.height = CAPA.h;
        const esc = Math.max(CAPA.w / i.width, CAPA.h / i.height);
        const lw = CAPA.w / esc, lh = CAPA.h / esc;
        cv.getContext("2d")!.drawImage(i, (i.width - lw) / 2, (i.height - lh) / 2, lw, lh, 0, 0, CAPA.w, CAPA.h);
        ok(cv.toDataURL("image/jpeg", 0.86));
      };
      i.src = r.result as string;
    };
    r.readAsDataURL(arquivo);
  });
}
