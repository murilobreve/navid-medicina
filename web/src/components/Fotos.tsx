/** Photos: the crop (Recorte) and the library of the photos already sent (GestorFotos), for the site, the articles,
 *  the team and the consultório's own pictures (app/meusite.py /api/fotos).
 *
 *  Recorte: the photo under a frame of the size asked (a round portrait, 4:5, 16:9, the article's 1200 x 630 banner,
 *  4:3, a 512 px logo, or free), dragged into place and zoomed in or out (slider, wheel, two fingers, the - and +
 *  buttons, the keyboard). Zoomed out past "cover", the whole photo shows on the background colour chosen. It is drawn
 *  on a canvas, nothing else, and comes out at the right size, in JPEG (PNG or WebP with a transparent background
 *  for a logo), at the quality that fits the server's limit. The original (at most 1568 px) is kept with the crop, so
 *  "Ajustar o recorte" starts again from the whole photo. */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Camera, Crop, ImagePlus, Images, Minus, Plus, RotateCw, Scan, Trash2, X } from "lucide-react";
import { api } from "../lib/api";
import { Drawer, useConfirmar, useData, useToast } from "./ui";
import { useCamera, useToque } from "./EnviarArquivo";
import type { Foto, FotosLista, PapelFoto, Proporcao, RecorteSalvo } from "../lib/types";
import "../site.css";

interface Formato { rotulo: string; razao: number | null; w: number; h: number; png?: boolean; maxBytes: number; redondo?: boolean }

/** Each frame and what comes out of it. The data URLs kept in the profile (foto, foto_psi) stay under 400 thousand
 *  characters; the rest under the server's 1.5 MB. */
export const FORMATOS: Record<Proporcao, Formato> = {
  redondo: { rotulo: "Quadrada, mostrada num círculo", razao: 1, w: 600, h: 600, maxBytes: 285_000, redondo: true },
  retrato: { rotulo: "Retrato 4:5", razao: 4 / 5, w: 800, h: 1000, maxBytes: 285_000 },
  capa: { rotulo: "Capa 16:9", razao: 16 / 9, w: 1920, h: 1080, maxBytes: 1_350_000 },
  banner: { rotulo: "Banner do artigo", razao: 1200 / 630, w: 1200, h: 630, maxBytes: 1_350_000 },
  espaco: { rotulo: "Foto do espaço 4:3", razao: 4 / 3, w: 1600, h: 1200, maxBytes: 1_350_000 },
  livre: { rotulo: "Livre", razao: null, w: 1600, h: 1600, maxBytes: 1_350_000 },
  logo: { rotulo: "Logo 512 × 512", razao: 1, w: 512, h: 512, png: true, maxBytes: 285_000 },
};

export interface ResultadoRecorte { dados: string; w: number; h: number; bytes: number; recorte: RecorteSalvo; original?: string }

export const kb = (n: number) => (n >= 1_000_000 ? `${(n / 1_000_000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} MB` : `${Math.max(1, Math.round(n / 1000))} KB`);
const bytesDe = (dataUrl: string) => Math.floor((dataUrl.length - dataUrl.indexOf(",") - 1) * 3 / 4);

function abrirImagem(src: string): Promise<HTMLImageElement> {
  return new Promise((ok, erro) => {
    const img = new Image();
    img.onload = () => ok(img);
    img.onerror = () => erro(new Error("Essa imagem não abriu. Use uma foto JPG, PNG ou WebP."));
    img.src = src;
  });
}

/** The original kept for later: its longer side at most 1568 px, small enough to send. */
function prepararOriginal(img: HTMLImageElement, png: boolean): string {
  const k = Math.min(1, 1568 / Math.max(img.naturalWidth, img.naturalHeight));
  const cv = document.createElement("canvas");
  cv.width = Math.max(1, Math.round(img.naturalWidth * k)); cv.height = Math.max(1, Math.round(img.naturalHeight * k));
  const ctx = cv.getContext("2d")!;
  if (!png) { ctx.fillStyle = "#FFFFFF"; ctx.fillRect(0, 0, cv.width, cv.height); }
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, 0, 0, cv.width, cv.height);
  if (png) {
    const p = cv.toDataURL("image/png");
    if (p.length < 1_850_000) return p;
    return cv.toDataURL("image/webp", 0.9);
  }
  let q = 0.88, d = cv.toDataURL("image/jpeg", q);
  while (d.length > 1_850_000 && q > 0.45) { q -= 0.1; d = cv.toDataURL("image/jpeg", q); }
  return d;
}

interface Estado { zoom: number; x: number; y: number; giro: number; fundo: string }
const giradas = (img: HTMLImageElement, giro: number) => (giro % 180 ? [img.naturalHeight, img.naturalWidth] : [img.naturalWidth, img.naturalHeight]);
const razaoDe = (f: Formato, img: HTMLImageElement, giro: number) => { const [rw, rh] = giradas(img, giro); return f.razao ?? rw / rh; };

/** The smallest zoom shows the whole photo with a margin of background around it; the largest, a detail. */
function faixaZoom(img: HTMLImageElement, f: Formato, giro: number) {
  const [rw, rh] = giradas(img, giro), r = razaoDe(f, img, giro);
  const fw = 1, fh = 1 / r;
  const cobrir = Math.max(fw / rw, fh / rh), conter = Math.min(fw / rw, fh / rh);
  return { min: Math.min(1, conter / cobrir) * 0.7, max: 6 };
}

/** The photo never leaves a gap it could cover, and never wanders outside the frame when it is smaller. */
function prender(e: Estado, img: HTMLImageElement, f: Formato): Estado {
  const { min, max } = faixaZoom(img, f, e.giro);
  const zoom = Math.min(max, Math.max(min, e.zoom));
  const [rw, rh] = giradas(img, e.giro), r = razaoDe(f, img, e.giro);
  const fw = 1, fh = 1 / r, s = Math.max(fw / rw, fh / rh) * zoom;
  const dw = rw * s, dh = rh * s;
  const mx = Math.abs(dw - fw) / 2 / fw, my = Math.abs(dh - fh) / 2 / fh;
  return { ...e, zoom, x: Math.min(mx, Math.max(-mx, e.x)), y: Math.min(my, Math.max(-my, e.y)) };
}

/** The photo drawn in a W x H box exactly as the frame shows it. */
function desenhar(ctx: CanvasRenderingContext2D, img: HTMLImageElement, e: Estado, W: number, H: number) {
  const [rw, rh] = giradas(img, e.giro);
  const s = Math.max(W / rw, H / rh) * e.zoom;
  ctx.save();
  ctx.translate(W / 2 + e.x * W, H / 2 + e.y * H);
  ctx.rotate((e.giro * Math.PI) / 180);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, (-img.naturalWidth * s) / 2, (-img.naturalHeight * s) / 2, img.naturalWidth * s, img.naturalHeight * s);
  ctx.restore();
}

function tamanhoSaida(f: Formato, img: HTMLImageElement, giro: number): [number, number] {
  if (f.razao) return [f.w, f.h];
  const [rw, rh] = giradas(img, giro), k = Math.min(1, f.w / Math.max(rw, rh));
  return [Math.max(1, Math.round(rw * k)), Math.max(1, Math.round(rh * k))];
}

/** The crop as a file: the right size, at the best quality that fits. */
function exportar(img: HTMLImageElement, f: Formato, e: Estado): ResultadoRecorte {
  const [W, H] = tamanhoSaida(f, img, e.giro);
  const cv = document.createElement("canvas");
  cv.width = W; cv.height = H;
  const ctx = cv.getContext("2d")!;
  const transparente = e.fundo === "transparente" && f.png;
  if (!transparente) { ctx.fillStyle = e.fundo === "transparente" ? "#FFFFFF" : e.fundo; ctx.fillRect(0, 0, W, H); }
  desenhar(ctx, img, e, W, H);
  let dados: string;
  if (f.png) {
    dados = cv.toDataURL("image/png");
    for (let q = 0.92; bytesDe(dados) > f.maxBytes && q > 0.4; q -= 0.1) dados = cv.toDataURL("image/webp", q);
  } else {
    let q = 0.88;
    dados = cv.toDataURL("image/jpeg", q);
    while (bytesDe(dados) > f.maxBytes && q > 0.4) { q -= 0.08; dados = cv.toDataURL("image/jpeg", q); }
  }
  const recorte: RecorteSalvo = { proporcao: (Object.keys(FORMATOS) as Proporcao[]).find((k) => FORMATOS[k] === f) ?? "livre",
    zoom: +e.zoom.toFixed(4), x: +e.x.toFixed(4), y: +e.y.toFixed(4), giro: e.giro, w: W, h: H, fundo: e.fundo };
  return { dados, w: W, h: H, bytes: bytesDe(dados), recorte };
}

const FUNDOS: [string, string][] = [["#FFFFFF", "Branco"], ["#F3EFE7", "Areia"], ["#1F2329", "Grafite"]];

/** The crop window. `fonte`: a file chosen now (its original goes with the result) or the address of the original
 *  already kept (then `inicial` brings back how it was cut). */
export function Recorte({ fonte, formato, inicial, titulo = "Ajustar a foto", cores = [], onPronto, onClose }: {
  fonte: File | string; formato: Proporcao; inicial?: RecorteSalvo | null; titulo?: string; cores?: string[];
  onPronto: (r: ResultadoRecorte) => Promise<void> | void; onClose: () => void;
}) {
  const f = FORMATOS[formato];
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [e, setE] = useState<Estado>({ zoom: 1, x: 0, y: 0, giro: 0, fundo: f.png ? "transparente" : "#FFFFFF" });
  const [salvando, setSalvando] = useState(false);
  const [saida, setSaida] = useState<{ w: number; h: number; bytes: number } | null>(null);
  const [arrastando, setArrastando] = useState(false);
  const janela = useRef<HTMLDivElement>(null);
  const palco = useRef<HTMLDivElement>(null);
  const cv = useRef<HTMLCanvasElement>(null);
  const [tam, setTam] = useState({ w: 600, h: 400 });
  const toques = useRef(new Map<number, { x: number; y: number }>());
  const gesto = useRef<{ x: number; y: number; e: Estado; dist?: number } | null>(null);
  const fecharRef = useRef(onClose);
  useEffect(() => { fecharRef.current = onClose; });

  // the photo: a file read here, or the original kept on the server (same origin: the canvas can export it)
  useEffect(() => {
    let url = "", vivo = true;
    const src = typeof fonte === "string" ? fonte : (url = URL.createObjectURL(fonte));
    abrirImagem(src).then((i) => {
      if (!vivo) return;
      setImg(i);
      const base: Estado = { zoom: 1, x: 0, y: 0, giro: 0, fundo: f.png ? "transparente" : "#FFFFFF" };
      setE(prender(inicial && inicial.proporcao === formato ? { ...base, zoom: inicial.zoom, x: inicial.x, y: inicial.y, giro: inicial.giro, fundo: inicial.fundo || base.fundo } : base, i, f));
    }, (x: Error) => vivo && setErro(x.message));
    return () => { vivo = false; if (url) URL.revokeObjectURL(url); };
  }, [fonte]);  // eslint-disable-line react-hooks/exhaustive-deps

  // the stage follows the window's size
  useEffect(() => {
    const el = palco.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setTam({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Escape closes only this window (not the drawer under it); Tab stays inside
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    palco.current?.focus();
    const tecla = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") { ev.stopPropagation(); ev.preventDefault(); fecharRef.current(); return; }
      if (ev.key !== "Tab" || !janela.current) return;
      const els = Array.from(janela.current.querySelectorAll<HTMLElement>("button:not([disabled]), input:not([disabled]), [tabindex='0']"));
      if (!els.length) return;
      const [a, z] = [els[0], els[els.length - 1]];
      if (ev.shiftKey && document.activeElement === a) { ev.preventDefault(); z.focus(); }
      else if (!ev.shiftKey && document.activeElement === z) { ev.preventDefault(); a.focus(); }
    };
    window.addEventListener("keydown", tecla, true);
    return () => { window.removeEventListener("keydown", tecla, true); prev?.focus?.(); };
  }, []);

  const moldura = useMemo(() => {
    const r = img ? razaoDe(f, img, e.giro) : f.razao ?? 1;
    const m = tam.w < 420 ? 14 : 26, aw = Math.max(40, tam.w - m * 2), ah = Math.max(40, tam.h - m * 2);
    let fw = aw, fh = aw / r;
    if (fh > ah) { fh = ah; fw = ah * r; }
    return { fx: (tam.w - fw) / 2, fy: (tam.h - fh) / 2, fw, fh };
  }, [img, f, e.giro, tam]);

  // the stage: the photo, the dimmed outside, the frame
  useEffect(() => {
    const c = cv.current;
    if (!c || !img) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    c.width = Math.round(tam.w * dpr); c.height = Math.round(tam.h * dpr);
    const ctx = c.getContext("2d")!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, tam.w, tam.h);
    const { fx, fy, fw, fh } = moldura;
    // inside the frame: the background the photo will have where it does not reach
    if (e.fundo === "transparente") {
      const q = 12;
      for (let yy = 0; yy < fh; yy += q) for (let xx = 0; xx < fw; xx += q) {
        ctx.fillStyle = ((xx / q + yy / q) % 2) ? "#D9DDE3" : "#FFFFFF";
        ctx.fillRect(fx + xx, fy + yy, Math.min(q, fw - xx), Math.min(q, fh - yy));
      }
    } else { ctx.fillStyle = e.fundo; ctx.fillRect(fx, fy, fw, fh); }
    ctx.save(); ctx.translate(fx, fy); desenhar(ctx, img, e, fw, fh); ctx.restore();
    // outside the frame: dimmed, so the frame reads at once
    ctx.save();
    ctx.beginPath(); ctx.rect(0, 0, tam.w, tam.h);
    if (f.redondo) ctx.arc(fx + fw / 2, fy + fh / 2, fw / 2, 0, Math.PI * 2, true); else ctx.rect(fx + fw, fy, -fw, fh);
    ctx.fillStyle = "rgba(14, 17, 22, .62)"; ctx.fill("evenodd");
    ctx.restore();
    ctx.strokeStyle = "rgba(255,255,255,.95)"; ctx.lineWidth = 1.5;
    if (f.redondo) { ctx.beginPath(); ctx.arc(fx + fw / 2, fy + fh / 2, fw / 2, 0, Math.PI * 2); ctx.stroke(); }
    else ctx.strokeRect(fx + .75, fy + .75, fw - 1.5, fh - 1.5);
    if (arrastando) {  // thirds, while moving
      ctx.strokeStyle = "rgba(255,255,255,.45)"; ctx.lineWidth = 1;
      ctx.beginPath();
      for (const k of [1, 2]) { ctx.moveTo(fx + (fw * k) / 3, fy); ctx.lineTo(fx + (fw * k) / 3, fy + fh); ctx.moveTo(fx, fy + (fh * k) / 3); ctx.lineTo(fx + fw, fy + (fh * k) / 3); }
      ctx.stroke();
    }
  }, [img, e, moldura, tam, f, arrastando]);

  // the size it will have, a moment after the last change
  useEffect(() => {
    if (!img) return;
    const t = window.setTimeout(() => { const r = exportar(img, f, e); setSaida({ w: r.w, h: r.h, bytes: r.bytes }); }, 380);
    return () => window.clearTimeout(t);
  }, [img, f, e]);

  const mudar = useCallback((fn: (x: Estado) => Estado) => setE((x) => (img ? prender(fn(x), img, f) : x)), [img, f]);
  const zoomEm = (fator: number, px?: number, py?: number) => mudar((x) => {
    // the point under the cursor (or the frame's centre) stays where it is
    const { fx, fy, fw, fh } = moldura;
    const ox = px === undefined ? 0 : (px - fx - fw / 2) / fw, oy = py === undefined ? 0 : (py - fy - fh / 2) / fh;
    const z = Math.min(6, Math.max(0.05, x.zoom * fator)), k = z / x.zoom;
    return { ...x, zoom: z, x: ox - (ox - x.x) * k, y: oy - (oy - x.y) * k };
  });

  // the wheel needs a listener that can stop the page from scrolling
  useEffect(() => {
    const el = palco.current;
    if (!el) return;
    const roda = (ev: WheelEvent) => {
      ev.preventDefault();
      const r = el.getBoundingClientRect();
      zoomEm(Math.exp(-ev.deltaY * (ev.ctrlKey ? 0.01 : 0.0018)), ev.clientX - r.left, ev.clientY - r.top);
    };
    el.addEventListener("wheel", roda, { passive: false });
    return () => el.removeEventListener("wheel", roda);
  });

  const ponto = (ev: React.PointerEvent) => { const r = palco.current!.getBoundingClientRect(); return { x: ev.clientX - r.left, y: ev.clientY - r.top }; };
  const iniciarGesto = () => {
    const ps = [...toques.current.values()];
    if (ps.length === 1) gesto.current = { x: ps[0].x, y: ps[0].y, e };
    else if (ps.length >= 2) gesto.current = { x: (ps[0].x + ps[1].x) / 2, y: (ps[0].y + ps[1].y) / 2, e, dist: Math.hypot(ps[0].x - ps[1].x, ps[0].y - ps[1].y) };
  };
  const onDown = (ev: React.PointerEvent) => {
    if (!img) return;
    try { palco.current?.setPointerCapture(ev.pointerId); } catch { /* a pointer already gone: the gesture still works without it */ }
    toques.current.set(ev.pointerId, ponto(ev));
    iniciarGesto(); setArrastando(true);
  };
  const onMove = (ev: React.PointerEvent) => {
    if (!toques.current.has(ev.pointerId) || !gesto.current) return;
    toques.current.set(ev.pointerId, ponto(ev));
    const ps = [...toques.current.values()], g = gesto.current, { fw, fh } = moldura;
    if (ps.length >= 2 && g.dist) {
      const cx = (ps[0].x + ps[1].x) / 2, cy = (ps[0].y + ps[1].y) / 2, d = Math.hypot(ps[0].x - ps[1].x, ps[0].y - ps[1].y);
      const z = g.e.zoom * (d / g.dist);
      mudar(() => ({ ...g.e, zoom: z, x: g.e.x + (cx - g.x) / fw, y: g.e.y + (cy - g.y) / fh }));
    } else if (ps.length === 1) {
      mudar(() => ({ ...g.e, x: g.e.x + (ps[0].x - g.x) / fw, y: g.e.y + (ps[0].y - g.y) / fh }));
    }
  };
  const onUp = (ev: React.PointerEvent) => {
    toques.current.delete(ev.pointerId);
    if (toques.current.size) iniciarGesto(); else { gesto.current = null; setArrastando(false); }
  };
  const teclado = (ev: React.KeyboardEvent) => {
    const passo = ev.shiftKey ? 0.1 : 0.02;
    const mover: Record<string, [number, number]> = { ArrowLeft: [-passo, 0], ArrowRight: [passo, 0], ArrowUp: [0, -passo], ArrowDown: [0, passo] };
    if (mover[ev.key]) { ev.preventDefault(); const [dx, dy] = mover[ev.key]; mudar((x) => ({ ...x, x: x.x + dx, y: x.y + dy })); }
    else if (ev.key === "+" || ev.key === "=") { ev.preventDefault(); zoomEm(1.1); }
    else if (ev.key === "-" || ev.key === "_") { ev.preventDefault(); zoomEm(1 / 1.1); }
    else if (ev.key.toLowerCase() === "r") { ev.preventDefault(); girar(); }
    else if (ev.key === "0") { ev.preventDefault(); centralizar(); }
  };
  const girar = () => mudar((x) => ({ ...x, giro: (x.giro + 90) % 360, x: 0, y: 0 }));
  const centralizar = () => mudar((x) => ({ ...x, zoom: 1, x: 0, y: 0 }));

  const faixa = img ? faixaZoom(img, f, e.giro) : { min: 0.5, max: 6 };
  const pronto = async () => {
    if (!img) return;
    setSalvando(true); setErro(null);
    try {
      const r = exportar(img, f, e);
      if (typeof fonte !== "string") r.original = prepararOriginal(img, !!f.png);
      await onPronto(r);
    } catch (x) { setErro((x as Error).message); setSalvando(false); }
  };
  const ampliada = img && saida ? (() => { const [rw, rh] = giradas(img, e.giro); return Math.max(saida.w / rw, saida.h / rh) * e.zoom > 1.35; })() : false;
  const pct = Math.round(e.zoom * 100);
  return (
    <>
      <div className="recorte-fundo" onClick={() => !salvando && onClose()} />
      <div className="recorte-janela" role="dialog" aria-modal="true" aria-labelledby="recorte-t" ref={janela}>
        <div className="recorte-topo">
          <div className="col" style={{ gap: 2, minWidth: 0 }}>
            <h2 className="h3" id="recorte-t">{titulo}</h2>
            <span className="small muted">{f.rotulo}. Arraste para posicionar e use o zoom para aproximar ou afastar.</span>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Fechar sem salvar" disabled={salvando}><X size={18} /></button>
        </div>
        <div className={`recorte-palco ${arrastando ? "movendo" : ""}`} ref={palco} tabIndex={0} role="group"
          aria-label="Área do recorte. As setas movem a foto, mais e menos dão zoom, R gira e zero centraliza."
          onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp} onKeyDown={teclado}>
          <canvas ref={cv} style={{ width: tam.w, height: tam.h }} aria-hidden />
          {!img && !erro && <span className="recorte-carregando">Abrindo a foto</span>}
          {erro && !img && <span className="recorte-carregando" role="alert">{erro}</span>}
        </div>
        <div className="recorte-controles">
          <div className="recorte-zoom">
            <button type="button" className="icon-btn" onClick={() => zoomEm(1 / 1.15)} aria-label="Afastar" disabled={!img || e.zoom <= faixa.min + 0.001}><Minus size={18} /></button>
            <input type="range" className="recorte-slider" aria-label="Zoom" aria-valuetext={`${pct}%`} disabled={!img}
              min={Math.log(faixa.min)} max={Math.log(faixa.max)} step={0.01} value={Math.log(e.zoom)}
              onChange={(ev) => mudar((x) => ({ ...x, zoom: Math.exp(Number(ev.target.value)) }))} />
            <button type="button" className="icon-btn" onClick={() => zoomEm(1.15)} aria-label="Aproximar" disabled={!img || e.zoom >= faixa.max - 0.001}><Plus size={18} /></button>
            <span className="tiny muted recorte-pct" aria-live="polite">{pct}%</span>
          </div>
          <div className="row wrap" style={{ gap: 6 }}>
            <button type="button" className="btn sm" onClick={girar} disabled={!img}><RotateCw size={15} />Girar</button>
            <button type="button" className="btn sm" onClick={centralizar} disabled={!img}><Scan size={15} />Centralizar</button>
          </div>
        </div>
        {(e.zoom < 0.999 || f.png) && (
          <div className="recorte-fundos" role="radiogroup" aria-label="Fundo onde a foto não chega">
            <span className="tiny muted">Fundo</span>
            {f.png && <button type="button" role="radio" aria-checked={e.fundo === "transparente"} className="recorte-cor transparente" onClick={() => mudar((x) => ({ ...x, fundo: "transparente" }))} title="Transparente"><span className="sr-only">Transparente</span></button>}
            {[...FUNDOS, ...cores.filter((c) => /^#[0-9a-f]{6}$/i.test(c)).map((c) => [c.toUpperCase(), "Cor da clínica"] as [string, string])].map(([c, nome]) => (
              <button key={c + nome} type="button" role="radio" aria-checked={e.fundo.toUpperCase() === c} className="recorte-cor" style={{ background: c }} title={nome}
                onClick={() => mudar((x) => ({ ...x, fundo: c }))}><span className="sr-only">{nome}</span></button>
            ))}
            <label className="recorte-cor outra" title="Outra cor">
              <input type="color" value={/^#[0-9a-f]{6}$/i.test(e.fundo) ? e.fundo : "#FFFFFF"} onChange={(ev) => mudar((x) => ({ ...x, fundo: ev.target.value.toUpperCase() }))} aria-label="Outra cor de fundo" />
            </label>
          </div>
        )}
        <div className="recorte-pe">
          <span className="small muted" aria-live="polite">
            {saida ? `${saida.w} × ${saida.h}, ${kb(saida.bytes)}` : " "}
            {ampliada && <span className="recorte-aviso"> A foto vai ficar ampliada e pode perder nitidez.</span>}
          </span>
          {erro && img && <span className="small" role="alert" style={{ color: "var(--bad)" }}>{erro}</span>}
          <div className="row" style={{ gap: 8, marginLeft: "auto" }}>
            <button type="button" className="btn ghost" onClick={onClose} disabled={salvando}>Cancelar</button>
            <button type="button" className="btn primary" onClick={pronto} disabled={!img || salvando}><Crop size={15} />{salvando ? "Salvando" : "Usar este recorte"}</button>
          </div>
        </div>
      </div>
    </>
  );
}

/* ---------------------------------------------------------------- choosing a file */
/** A hidden file input and the function that opens it, and one that opens the camera at once (a phone's photo goes
 *  through the same crop, which makes it the right size). `toque`: a touch screen, where "Tirar foto" is offered. */
export function useArquivo(onArquivo: (f: File) => void): [() => void, ReactNode, () => void, boolean] {
  const ref = useRef<HTMLInputElement>(null);
  const toque = useToque();
  const [abrirCamera, camera] = useCamera((fs) => onArquivo(fs[0]));
  const el = <>
    <input ref={ref} type="file" accept="image/jpeg,image/png,image/webp" hidden
      onChange={(ev) => { const a = ev.target.files?.[0]; ev.target.value = ""; if (a) onArquivo(a); }} />
    {camera}
  </>;
  return [() => ref.current?.click(), el, abrirCamera, toque];
}

/** A crop sent to the library: its original first (when there is a new one), then the crop. With no room for the
 *  original, the crop still goes (it just can't be cut again from the whole photo). */
export async function guardarRecorte(papel: PapelFoto, r: ResultadoRecorte, opcoes: { original?: string; substitui?: string } = {}): Promise<Foto> {
  let original = opcoes.original || "";
  if (r.original) {
    try { original = (await api.post<{ id: string }>("/fotos", { papel: "original", dados: r.original })).id; } catch { original = ""; }
  }
  const foto = await api.post<Foto>("/fotos", { papel, dados: r.dados, original, recorte: r.recorte, substitui: opcoes.substitui });
  // the smaller copies before the photo is used anywhere, so the page never keeps the whole one at their addresses
  const larguras = LARGURAS_MENORES[papel];
  if (larguras) {
    try { await api.post(`/fotos/${foto.id}/menores`, { menores: await copiasMenores(r.dados, larguras) }); } catch { /* the whole photo serves in their place */ }
  }
  return foto;
}

/** The smaller copies the server keeps (app/personalizar.py LARGURAS_MENORES): the avatar of a team photo and the
 *  srcset of the photos of the space (lib/marca.ts menor, srcsetDe), and of the profile's pictures (Marca.srcsetPerfil). */
const LARGURAS_MENORES: Partial<Record<PapelFoto, number[]>> = { equipe: [160], espaco: [640, 1024] };
const LARGURAS_PERFIL = [160, 320, 640];

/** A crop at smaller widths (only those under its own), in its own kind: JPEG, or WebP keeping a logo's transparency. */
async function copiasMenores(dados: string, larguras: number[]): Promise<Record<number, string>> {
  const img = await abrirImagem(dados);
  const transparente = !dados.startsWith("data:image/jpeg");
  const out: Record<number, string> = {};
  for (const w of larguras.filter((x) => x < img.naturalWidth)) {
    const cv = document.createElement("canvas");
    cv.width = w; cv.height = Math.max(1, Math.round(img.naturalHeight * w / img.naturalWidth));
    const ctx = cv.getContext("2d")!;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, cv.width, cv.height);
    out[w] = transparente ? cv.toDataURL("image/webp", 0.9) : cv.toDataURL("image/jpeg", 0.84);
  }
  return out;
}

/** The consultório's picture or the psychologist's own (data URLs in the profile), with the original they came from
 *  and its smaller copies (the avatars, the page's portrait). Answers the picture's new address (its version changes with it; '' when taken off). */
export async function guardarFotoPerfil(campo: "foto" | "foto_psi", r: ResultadoRecorte | null, opcoes: { original?: string; tipo?: "foto" | "logo" } = {}) {
  if (!r) return api.post<{ url: string }>("/fotos/perfil", { campo, dados: "" });
  let original = opcoes.original || "";
  if (r.original) {
    try { original = (await api.post<{ id: string }>("/fotos", { papel: "original", dados: r.original })).id; } catch { original = ""; }
  }
  const menores = await copiasMenores(r.dados, LARGURAS_PERFIL).catch(() => ({}));
  return api.post<{ url: string }>("/fotos/perfil", { campo, dados: r.dados, tipo: opcoes.tipo, original, recorte: r.recorte, menores });
}

/* ---------------------------------------------------------------- the profile's pictures */
type AbertoPerfil = { fonte: File | string; formato: Proporcao; tipo: "foto" | "logo"; original?: string; inicial?: RecorteSalvo | null };

/** Send, adjust or take off the consultório's picture (`foto`: a photo in a circle or a logo) or the
 *  psychologist's own (`foto_psi`, a 4:5 portrait). Saved at once; `onMudou` gets the new picture's address. */
export function useFotoPerfil(campo: "foto" | "foto_psi", onMudou: (url: string, tipo: "foto" | "logo") => void, cores: string[] = []) {
  const toast = useToast();
  const { data, reload } = useData<FotosLista>("/fotos");
  const [aberto, setAberto] = useState<AbertoPerfil | null>(null);
  const tipoRef = useRef<"foto" | "logo">("foto");
  const formatoDe = (tipo: "foto" | "logo"): Proporcao => (campo === "foto_psi" ? "retrato" : tipo === "logo" ? "logo" : "redondo");
  const [abrir, input, abrirCamera, toque] = useArquivo((a) => setAberto({ fonte: a, formato: formatoDe(tipoRef.current), tipo: tipoRef.current }));
  const salvo = data?.perfil[campo];
  const escolher = (tipo: "foto" | "logo" = "foto") => { tipoRef.current = tipo; abrir(); };
  const tirarFoto = () => { tipoRef.current = "foto"; abrirCamera(); };
  const ajustar = (tipo: "foto" | "logo" = "foto") => {
    if (!salvo) return;
    const formato = salvo.recorte?.proporcao && salvo.recorte.proporcao !== "livre" ? salvo.recorte.proporcao : formatoDe(tipo);
    setAberto({ fonte: salvo.original_url, formato, tipo: formato === "logo" ? "logo" : "foto", original: salvo.original, inicial: salvo.recorte });
  };
  const tirar = async () => {
    try { await guardarFotoPerfil(campo, null); onMudou("", tipoRef.current); reload(); } catch (x) { toast((x as Error).message, true); }
  };
  const elemento = (
    <>
      {input}
      {aberto && <Recorte fonte={aberto.fonte} formato={aberto.formato} inicial={aberto.inicial} cores={cores}
        titulo={campo === "foto_psi" ? "A sua foto" : aberto.tipo === "logo" ? "O logo" : "A foto da clínica"}
        onClose={() => setAberto(null)}
        onPronto={async (r) => {
          const res = await guardarFotoPerfil(campo, r, { original: aberto.original, tipo: aberto.tipo });
          onMudou(res.url, aberto.tipo);
          setAberto(null); reload();
          toast(campo === "foto_psi" ? "Sua foto foi salva." : aberto.tipo === "logo" ? "Logo salvo." : "Foto salva.");
        }} />}
    </>
  );
  return { escolher, tirarFoto, toque, ajustar, tirar, podeAjustar: !!salvo, elemento };
}

/* ---------------------------------------------------------------- the library */
type Aberto = { fonte: File | string; original?: string; inicial?: RecorteSalvo | null; substitui?: string };
/** The words for each kind: an article's cover is a banner, never a "foto". */
const PALAVRAS: Record<PapelFoto, { enviar: string; trocar: string; biblioteca: string; titulo: string; nova: string; nenhuma: string; apagar: string; apagada: string }> = {
  capa: { enviar: "Enviar foto", trocar: "Trocar a foto", biblioteca: "Escolher entre as fotos que você já enviou", titulo: "Suas fotos de capa", nova: "Nova foto de capa",
    nenhuma: "Você ainda não enviou fotos de capa.", apagar: "Apagar esta foto?", apagada: "Foto apagada." },
  espaco: { enviar: "Enviar foto", trocar: "Trocar a foto", biblioteca: "Escolher entre as fotos que você já enviou", titulo: "Suas fotos do espaço", nova: "Nova foto do espaço",
    nenhuma: "Você ainda não enviou fotos do espaço.", apagar: "Apagar esta foto?", apagada: "Foto apagada." },
  equipe: { enviar: "Enviar foto", trocar: "Trocar a foto", biblioteca: "Escolher entre as fotos que você já enviou", titulo: "Fotos da equipe", nova: "Nova foto",
    nenhuma: "Nenhuma foto da equipe ainda.", apagar: "Apagar esta foto?", apagada: "Foto apagada." },
  artigo: { enviar: "Escolher o banner", trocar: "Trocar o banner", biblioteca: "Usar um banner que você já enviou", titulo: "Seus banners", nova: "Novo banner",
    nenhuma: "Você ainda não enviou banners.", apagar: "Apagar este banner?", apagada: "Banner apagado." },
  logo: { enviar: "Enviar logo", trocar: "Trocar o logo", biblioteca: "Escolher entre os logos que você já enviou", titulo: "Seus logos", nova: "Novo logo",
    nenhuma: "Você ainda não enviou logos.", apagar: "Apagar este logo?", apagada: "Logo apagado." },
};

/** The photos chosen for one place (the cover, the space, an article's banner): send a new one, adjust the crop of
 *  one in use, take it off, or pick among the ones already sent (the library). */
export function CampoFotos({ papel, formato, max, usadas, onMudar, rotulo, vazio, cores }: {
  papel: PapelFoto; formato: Proporcao; max: number; usadas: string[]; onMudar: (ids: string[]) => Promise<void> | void;
  rotulo: string; vazio?: string; cores?: string[];
}) {
  const toast = useToast();
  const { data, reload } = useData<FotosLista>("/fotos");
  const [aberto, setAberto] = useState<Aberto | null>(null);
  const [biblioteca, setBiblioteca] = useState(false);
  const [abrir, input, abrirCamera, toque] = useArquivo((a) => setAberto({ fonte: a }));
  const todas = data?.fotos ?? [];
  const minhas = usadas.map((id) => todas.find((x) => x.id === id) ?? null);
  const cheias = usadas.length >= max;
  const p = PALAVRAS[papel];
  const ajustar = (x: Foto) => setAberto({ fonte: x.original_url || x.url, original: x.original || undefined, inicial: x.original ? x.recorte : null, substitui: x.id });
  const usar = async (id: string) => { await onMudar(max === 1 ? [id] : [...usadas.filter((u) => u !== id), id].slice(-max)); };
  return (
    <div className="campo-fotos">
      {input}
      <div className={`campo-fotos-lista ${max === 1 ? "uma" : ""}`} data-formato={formato}>
        {minhas.map((x, i) => (
          <figure key={usadas[i]} className="campo-foto">
            {x ? <img src={x.url} alt={`${rotulo} ${i + 1}`} /> : <span className="campo-foto-vazia" />}
            <figcaption>
              {x && <span className="tiny muted">{x.w} × {x.h}, {kb(x.bytes)}</span>}
              <span className="row wrap" style={{ gap: 4 }}>
                {x && <button type="button" className="btn sm" onClick={() => ajustar(x)}><Crop size={14} />Ajustar</button>}
                {max === 1 && <button type="button" className="btn sm" onClick={abrir}><ImagePlus size={14} />{p.trocar}</button>}
                {max === 1 && toque && papel !== "artigo" && <button type="button" className="btn sm" onClick={abrirCamera}><Camera size={14} />Tirar foto</button>}
                <button type="button" className="icon-btn" aria-label={`Tirar ${rotulo.toLowerCase()} ${max > 1 ? i + 1 : ""}`.trim()} title="Tirar daqui"
                  onClick={() => onMudar(usadas.filter((u) => u !== usadas[i]))}><X size={16} /></button>
              </span>
            </figcaption>
          </figure>
        ))}
        {!cheias && (
          <button type="button" className="campo-foto-novo" onClick={abrir}>
            <ImagePlus size={20} aria-hidden /><span>{p.enviar}</span>
          </button>
        )}
        {!cheias && toque && papel !== "artigo" && (
          <button type="button" className="campo-foto-novo" onClick={abrirCamera}>
            <Camera size={20} aria-hidden /><span>Tirar foto</span>
          </button>
        )}
      </div>
      {!usadas.length && vazio && <span className="tiny muted">{vazio}</span>}
      {todas.some((x) => x.papel === papel && !usadas.includes(x.id)) && (
        <button type="button" className="linkbtn small" style={{ alignSelf: "flex-start" }} onClick={() => setBiblioteca(true)}>
          <Images size={14} style={{ verticalAlign: -2 }} /> {p.biblioteca}
        </button>
      )}
      {biblioteca && (
        <Drawer title={p.titulo} sub="Use de novo, ajuste o recorte ou apague o que não serve mais." onClose={() => setBiblioteca(false)}>
          <GestorFotos papel={papel} formato={formato} fotos={todas} usadas={usadas} cheias={cheias && max > 1}
            onUsar={async (x) => { await usar(x.id); if (max === 1) setBiblioteca(false); }}
            onAjustar={ajustar} onMudou={reload} />
        </Drawer>
      )}
      {aberto && <Recorte fonte={aberto.fonte} formato={formato} inicial={aberto.inicial} cores={cores} onClose={() => setAberto(null)}
        titulo={aberto.substitui ? "Ajustar o recorte" : p.nova}
        onPronto={async (r) => {
          const nova = await guardarRecorte(papel, r, { original: aberto.original, substitui: aberto.substitui });
          setAberto(null); reload();
          if (aberto.substitui) {  // the server put the new crop where the old one was
            if (usadas.includes(aberto.substitui)) await onMudar(usadas.map((u) => (u === aberto.substitui ? nova.id : u)));
            toast("Recorte ajustado.");
          } else await usar(nova.id);
        }} />}
    </div>
  );
}

/** The library: every photo of this kind already sent, with its size, whether it is in use, and what to do with it. */
export function GestorFotos({ papel, formato, fotos, usadas, cheias, onUsar, onAjustar, onMudou }: {
  papel: PapelFoto; formato: Proporcao; fotos: Foto[]; usadas: string[]; cheias?: boolean;
  onUsar: (f: Foto) => void | Promise<void>; onAjustar: (f: Foto) => void; onMudou: () => void;
}) {
  const toast = useToast();
  const confirmar = useConfirmar();
  const lista = fotos.filter((x) => x.papel === papel);
  const p = PALAVRAS[papel];
  const apagar = async (x: Foto) => {
    const emUso = x.usos.length > 0;
    if (!(await confirmar({ titulo: p.apagar, texto: `${emUso ? "Está em uso e sai também de onde aparece. " : ""}Não dá para desfazer.`, confirmar: "Apagar", cancelar: "Manter", perigo: true }))) return;
    try { await api.del(`/fotos/${x.id}`); onMudou(); toast(p.apagada); } catch (e) { toast((e as Error).message, true); }
  };
  if (!lista.length) return <p className="small muted" style={{ margin: 0 }}>{p.nenhuma}</p>;
  return (
    <ul className="gestor-fotos" data-formato={formato}>
      {lista.map((x) => {
        const aqui = usadas.includes(x.id);
        return (
          <li key={x.id}>
            <img src={x.url} alt="" loading="lazy" />
            <div className="col" style={{ gap: 2, minWidth: 0 }}>
              <span className="small">{x.w && x.h ? `${x.w} × ${x.h} px` : "Tamanho desconhecido"}, {kb(x.bytes)}</span>
              <span className="tiny muted">{aqui ? "Em uso aqui" : x.usos.length ? "Em uso em outro lugar" : "Sem uso"}{x.original ? "" : ". Sem o original: o ajuste parte desta imagem"}</span>
            </div>
            <div className="row wrap" style={{ gap: 6 }}>
              <button type="button" className="btn sm primary" disabled={aqui || cheias} onClick={() => onUsar(x)}>{aqui ? "Em uso" : "Usar"}</button>
              <button type="button" className="btn sm" onClick={() => onAjustar(x)}><Crop size={14} />Recortar de novo</button>
              <button type="button" className="icon-btn" aria-label={p.apagar.replace(/\?$/, "")} title="Apagar" onClick={() => apagar(x)} disabled={x.usos.includes("equipe")}><Trash2 size={16} /></button>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
