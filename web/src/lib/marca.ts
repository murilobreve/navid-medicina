import type { ArtigoResumo, SitePublicado } from "./types";

/** Each consultório's own colours, photo and name. The app's "Noite azul" is only the default. */
/** A photo is cut into a circle; a logo is shown whole, on a rounded square. */
export type FotoTipo = "foto" | "logo";

/** How the consultório looks beyond its colours. The first value of each option is the default. */
export interface Estilo {
  fonte: "atual" | "editorial" | "moderna" | "classica" | "sistema";
  cantos: "suaves" | "retos" | "redondos";
  densidade: "confortavel" | "compacta";
  menu: "escuro" | "claro";
  pagina: "capa" | "simples";
  tema_paciente: "aparelho" | "claro" | "escuro";
  /** The band at the top of the public page, the invite and the patient's home (components/Marca.tsx Capa). */
  capa: "cor" | "degrade" | "foto" | "textura";
  /** The page background: Navid's grey-blue, or a hint of the brand colour. */
  fundo: "neutro" | "tingido";
}
export const ESTILO_PADRAO: Estilo = { fonte: "atual", cantos: "suaves", densidade: "confortavel", menu: "escuro", pagina: "capa", tema_paciente: "aparelho",
  capa: "cor", fundo: "neutro" };

/** Type, corners, density, menu and background as attributes on <html>; the stylesheet does the rest. */
export function aplicarEstilo(e: Partial<Estilo> | null | undefined) {
  const r = document.documentElement.dataset;
  const v = { ...ESTILO_PADRAO, ...(e ?? {}) };
  r.fonte = v.fonte; r.cantos = v.cantos; r.densidade = v.densidade; r.menu = v.menu; r.fundo = v.fundo;
}

/** What the patient sees by default (their own choice in the app, when they made one, still wins). */
export function aplicarTemaPaciente(e: Partial<Estilo> | null | undefined) {
  let escolhido: string | null = null;
  try { escolhido = localStorage.getItem("diva:tema"); } catch { /* private mode */ }
  if (escolhido) return;
  const t = e?.tema_paciente;
  if (t === "claro") document.documentElement.dataset.theme = "light";
  else if (t === "escuro") document.documentElement.dataset.theme = "dark";
}

export interface Marca {
  slug: string; nome: string; nome_consultorio: string; crp: string; cidade: string;
  cor: string; cor_escura: string; foto: string; foto_tipo?: FotoTipo; foto_psi?: string; apresentacao: string; boas_vindas: string; abordagens: string[];
  instagram?: string; aceitando?: boolean | number; whatsapp?: string; titulo_prof?: string; mostrar_horarios?: boolean | number;
  estilo?: Partial<Estilo>;
  /** One line under the name on the public page. */
  frase?: string;
  /** Online, in person or both (app/meusite.py modalidade). */
  modalidade?: "online" | "presencial" | "ambos" | "";
  /** Where the consultório sees people in person, when the psychologist shows it (the street empty: only the neighbourhood). */
  endereco?: { logradouro: string; bairro: string; cidade: string; uf: string; cep: string } | null;
  /** The cover photo and the photos of the space, as addresses (never the bytes). */
  capa?: string; galeria?: string[];
  /** "Quem atende": only filled when the psychologist chose to show the team. */
  equipe?: MembroPublico[]; mostrar_equipe?: boolean;
  /** The page as a proposal would make it (Personalizar com IA), not yet applied, or the site's draft. */
  previa?: boolean;
  /** The consultório's own site, when published (or its draft, in the psychologist's preview), and its latest articles. */
  site?: SitePublicado | null;
  artigos?: ArtigoResumo[];
}

/** "em São Paulo", "no Rio de Janeiro" (app/meusite.py _na_cidade). */
export const naCidade = (c: string) => (c === "Rio de Janeiro" || c === "Recife" ? `no ${c}` : `em ${c}`);

/** One line on how and where the consultório sees people: "Atendimento online e presencial, no bairro Vila Mariana,
 *  em São Paulo". Without the answer (an older consultório), in person is read from the address shown. */
export function textoModalidade(m: Pick<Marca, "modalidade" | "endereco" | "cidade">): string {
  const modo = m.modalidade || (m.endereco ? "ambos" : "online");
  const bairro = m.endereco?.bairro, cidade = m.endereco?.cidade || m.cidade;
  const lugar = [bairro ? `no bairro ${bairro}` : "", cidade ? naCidade(cidade) : ""].filter(Boolean).join(", ");
  if (modo === "online") return `Atendimento online${cidade ? `, de ${cidade}` : ""}`;
  return `Atendimento ${modo === "ambos" ? "online e presencial" : "presencial"}${lugar ? `, ${lugar}` : ""}`;
}

export interface MembroPublico { nome: string; titulo: "" | "Psicóloga" | "Psicólogo"; crp: string; sobre: string; foto: string }

/** "Psicóloga, CRP 06/123456": how a person of the team signs. */
export const assinaturaProf = (m: Pick<MembroPublico, "titulo" | "crp">) => [m.titulo, m.crp ? `CRP ${m.crp}` : ""].filter(Boolean).join(", ");

export const PADRAO = { cor: "#0E6B80", cor_escura: "#0E2A30" };

/** Ready pairs for the settings page: a light colour that marks things, and the dark of the menu. */
export const PALETAS: { nome: string; cor: string; cor_escura: string }[] = [
  { nome: "Petróleo", cor: "#0E6B80", cor_escura: "#0E2A30" },
  { nome: "Azul marinho", cor: "#2F5FD0", cor_escura: "#152035" },
  { nome: "Verde segurança", cor: "#1F8A5B", cor_escura: "#12261D" },
  { nome: "Laranja e grafite", cor: "#E8590C", cor_escura: "#1F2326" },
  { nome: "Amarelo e grafite", cor: "#FFD21A", cor_escura: "#1C1E21" },
  { nome: "Sálvia", cor: "#9CC5A1", cor_escura: "#1E2B24" },
  { nome: "Lavanda", cor: "#BFAEF0", cor_escura: "#231F33" },
  { nome: "Céu", cor: "#8EC8EA", cor_escura: "#14222D" },
  { nome: "Pêssego", cor: "#F4AE8C", cor_escura: "#2A1E1A" },
  { nome: "Oliva", cor: "#CFC56A", cor_escura: "#23251A" },
  { nome: "Rosa antigo", cor: "#E7A6B8", cor_escura: "#2B1C22" },
  { nome: "Azul profundo", cor: "#5B8DEF", cor_escura: "#111A2E" },
];

function lum(hex: string): number {
  const n = parseInt(hex.slice(1), 16);
  const ch = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
}

const ESCURO_SOBRE = "#17191C";

/** Dark text on a light brand colour, light text on a dark one: whichever has more contrast, measured against the dark
 *  text actually used (not pure black, which made a mid blue like #0E6B80 get dark text at 3.9:1 instead of white at 4.4:1). */
export function sobre(hex: string): string {
  const l = lum(hex);
  return (l + 0.05) / (lum(ESCURO_SOBRE) + 0.05) >= 1.05 / (l + 0.05) ? ESCURO_SOBRE : "#FFFFFF";
}

const valida = (c: string | undefined, d: string) => (c && /^#[0-9a-fA-F]{6}$/.test(c) ? c : d);

/** The CSS variables a consultório's colours turn into, light and dark. */
export function variaveis(cor?: string, escura?: string) {
  const b = valida(cor, PADRAO.cor), g = valida(escura, PADRAO.cor_escura);
  return {
    claro: `--brand:${b};--on-brand:${sobre(b)};--graphite:${g};--on-graphite:${sobre(g)};--brand-line:color-mix(in oklab, ${b} 82%, #000);--brand-soft:color-mix(in oklab, ${b} 24%, #fff);--brand-ink:color-mix(in oklab, ${b} 40%, #000);--accent-soft:color-mix(in oklab, ${b} 24%, #fff);`,
    escuro: `--brand:${b};--on-brand:${sobre(b)};--graphite:${g};--on-graphite:${sobre(g)};--brand-line:${b};--brand-soft:color-mix(in oklab, ${b} 22%, #000);--brand-ink:color-mix(in oklab, ${b} 70%, #fff);--accent-soft:color-mix(in oklab, ${b} 22%, #000);`,
  };
}

/** Paint the whole app in the consultório's colours (null: back to Navid's). */
export function aplicarMarca(m: (Pick<Marca, "cor" | "cor_escura"> & { estilo?: Partial<Estilo> }) | null) {
  aplicarEstilo(m?.estilo);
  let el = document.getElementById("marca-tema") as HTMLStyleElement | null;
  // no colours of its own, or Navid's own pair: the stylesheet's light and dark versions of it apply
  const padrao = (m?.cor || PADRAO.cor).toUpperCase() === PADRAO.cor && (m?.cor_escura || PADRAO.cor_escura).toUpperCase() === PADRAO.cor_escura;
  if (!m || padrao) { el?.remove(); return; }
  if (!el) { el = document.createElement("style"); el.id = "marca-tema"; document.head.appendChild(el); }
  const v = variaveis(m.cor, m.cor_escura);
  el.textContent = `:root{${v.claro}}@media (prefers-color-scheme: dark){:root:not([data-theme="light"]){${v.escuro}}}:root[data-theme="dark"]{${v.escuro}}`;
}

/** The image sent to the server, a square of at most 320 px. A photo: its centre, as JPEG (a phone photo of 4 MB
 * becomes about 30 KB). A logo: the whole image fitted inside, keeping a transparent background (PNG, or WebP when
 * the PNG would pass the server's limit). */
export function prepararFoto(arquivo: File, tipo: FotoTipo = "foto"): Promise<string> {
  return new Promise((ok, erro) => {
    const img = new Image();
    const url = URL.createObjectURL(arquivo);
    img.onload = () => {
      URL.revokeObjectURL(url);
      const cv = document.createElement("canvas");
      const ctx = cv.getContext("2d")!;
      if (tipo === "logo") {
        const maior = Math.max(img.width, img.height), alvo = Math.min(320, maior), k = alvo / maior;
        const w = Math.round(img.width * k), h = Math.round(img.height * k);
        cv.width = cv.height = alvo;
        ctx.drawImage(img, (alvo - w) / 2, (alvo - h) / 2, w, h);
        const png = cv.toDataURL("image/png");
        return ok(png.length < 390_000 ? png : cv.toDataURL("image/webp", 0.9));
      }
      const lado = Math.min(img.width, img.height), alvo = Math.min(320, lado);
      cv.width = cv.height = alvo;
      ctx.drawImage(img, (img.width - lado) / 2, (img.height - lado) / 2, lado, lado, 0, 0, alvo, alvo);
      ok(cv.toDataURL("image/jpeg", 0.86));
    };
    img.onerror = () => { URL.revokeObjectURL(url); erro(new Error("Não deu para abrir essa imagem. Use JPG ou PNG.")); };
    img.src = url;
  });
}

/** One of the consultório's pictures at a smaller width, made when it was cropped (components/Fotos.tsx): the server
 *  answers the whole picture when it has no such copy. Anything but its own addresses (the data URLs of /criar's
 *  preview) stays as it is. */
export const menor = (url: string, w: number) => (url.startsWith("/api/c/") ? `${url}${url.includes("?") ? "&" : "?"}w=${w}` : url);
/** A photo of the space in its sizes, for the browser to pick the one the screen needs. */
export const srcsetDe = (url: string) => (url.startsWith("/api/c/") ? `${menor(url, 640)} 640w, ${menor(url, 1024)} 1024w, ${url} 1600w` : undefined);

export const iniciais = (s: string) => s.replace(/^(dra?\.?|consult[óo]rio|espa[çc]o)\s+/i, "").split(/\s+/).filter(Boolean).slice(0, 2).map((x) => x[0]).join("").toUpperCase();

/** What someone tried in "Ver como fica o seu" on Navid's page: carried into the consultório they create next.
 * Kept in this tab only; a browser that refuses storage simply starts the consultório without it. */
export interface Previa { nome: string; paleta: number; logo: string; foto_psi: string }
const PREVIA = "navid-previa";
export function lerPrevia(): Previa | null {
  try { const v = sessionStorage.getItem(PREVIA); return v ? (JSON.parse(v) as Previa) : null; } catch { return null; }
}
export function guardarPrevia(p: Previa) {
  try { sessionStorage.setItem(PREVIA, JSON.stringify(p)); } catch { /* storage full or blocked: the preview still works */ }
}
export function limparPrevia() {
  try { sessionStorage.removeItem(PREVIA); } catch { /* nothing kept */ }
}

/** The consultório's public address: its own subdomain when Navid runs on a domain, otherwise /c/slug here. */
export function enderecoPublico(slug: string, dominio?: string | null, caminho = ""): string {
  return dominio ? `https://${slug}.${dominio}${caminho}` : `${location.origin}${caminho || `/c/${slug}`}`;
}
