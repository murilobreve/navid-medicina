import type { CSSProperties, ReactNode } from "react";
import { assinaturaProf, iniciais, menor, srcsetDe, variaveis, type Marca } from "../lib/marca";

/** A profile picture in the sizes made when it was cropped (components/Fotos.tsx LARGURAS_PERFIL), for the browser to
 *  pick the one the screen needs; `inteira`: the whole picture's width. A copy the server doesn't have answers whole. */
export const srcsetPerfil = (url: string, inteira: number) => (url.startsWith("/api/c/")
  ? [...[160, 320, 640].filter((w) => w < inteira).map((w) => `${menor(url, w)} ${w}w`), `${url} ${inteira}w`].join(", ") : undefined);

/** The consultório's photo, or its initials on its own colour. Small, its small copy (160 px); bigger, the copy that fits. */
export function Retrato({ m, size = 32 }: { m: Pick<Marca, "foto" | "foto_tipo" | "nome_consultorio">; size?: number }) {
  const src = size <= 56 ? menor(m.foto, 160) : m.foto;
  // the whole picture: a 512 px logo, a 600 px photo, or the psychologist's 800 px portrait in its place (the page without a logo)
  const inteira = m.foto_tipo === "logo" ? 512 : m.foto.includes("/foto-psi") ? 800 : 600;
  const copias = size > 56 ? { srcSet: srcsetPerfil(m.foto, inteira), sizes: `${size}px` } : {};
  if (m.foto && m.foto_tipo === "logo") return <img className="retrato logo" src={src} {...copias} alt="" width={size} height={size} style={{ padding: Math.round(size * 0.08) }} />;
  if (m.foto) return <img className="retrato" src={src} {...copias} alt="" width={size} height={size} />;
  return <span className="retrato ini" style={{ width: size, height: size, fontSize: Math.round(size * 0.38) }} aria-hidden>{iniciais(m.nome_consultorio) || "C"}</span>;
}

/** The welcome of the invite, signed with the name and, when there is one, the photo. Without a welcome text, the
 * photo and name alone, so whoever opens it still sees who invited them. */
export function BoasVindas({ m, style }: { m: Pick<Marca, "boas_vindas" | "nome" | "foto_psi">; style?: CSSProperties }) {
  const foto = m.foto_psi ? <img className="retrato" src={menor(m.foto_psi, 160)} alt="" width={28} height={28} /> : null;
  if (m.boas_vindas) return <blockquote className="boas-vindas" style={style}>{m.boas_vindas}<span className="assinatura">{foto}{m.nome}</span></blockquote>;
  if (foto) return <span className="assinatura-psi">{foto}{m.nome}</span>;
  return null;
}

/** The consultório's name with its photo, where Navid's wordmark used to be. */
export function Lockup({ m }: { m: Marca }) {
  return (
    <span className="lockup-c">
      <Retrato m={m} size={34} />
      <span className="col" style={{ gap: 0, minWidth: 0 }}>
        <b className="ellipsis">{m.nome_consultorio}</b>
        {/* Navid Medicina do Trabalho: the field holds the technical director's CRM (Configurações) */}
        {m.crp && <span className="tiny" style={{ opacity: 0.7 }}>CRM {m.crp}</span>}
      </span>
    </span>
  );
}

/** Inline style that paints one block in a consultório's colours (previews and public pages), in the light or the dark
 *  version: the block's own --ink and --surface must be of the same theme (styles.css, .lp-phone-mock[data-tema]). */
export function tema(m: Pick<Marca, "cor" | "cor_escura">, escuro = false): CSSProperties {
  const v = variaveis(m.cor, m.cor_escura)[escuro ? "escuro" : "claro"];
  return Object.fromEntries(v.split(";").filter(Boolean).map((d) => { const i = d.indexOf(":"); return [d.slice(0, i), d.slice(i + 1)]; })) as CSSProperties;
}

/** The single mention of the platform inside a clinic. */
export function FeitoCom() {
  return <a className="feito-com" href="/" target="_blank" rel="noreferrer">Navid · Medicina do Trabalho</a>;
}

/** "CRM 123456/SP": the registry as typed (the profile's field accepts it with or without the word CRM). */
export const comCrm = (crm: string) => { const c = crm.trim(); return !c ? "" : /^crm/i.test(c) ? c.replace(/^crm\s*/i, "CRM ") : `CRM ${c}`; };

/** "Médico(a) responsável técnico(a): Helena Prado, CRM 123456/SP": who answers for the clinic, as medical publicity
 *  asks of a clinic's page and site. Navid Medicina do Trabalho: the profile's `crp` field holds the technical
 *  director's CRM (Configurações, Clínica e responsável). Nothing without the CRM: the line would say who answers
 *  without the registry. */
export function responsavelTecnico(m: Pick<Marca, "nome" | "crp">): string {
  return m.crp?.trim() ? `Médico(a) responsável técnico(a): ${m.nome ? `${m.nome}, ` : ""}${comCrm(m.crp)}` : "";
}

/** The clinic's WhatsApp, opened with a request for a proposal ("" when the clinic does not show its WhatsApp). */
export function linkProposta(m: Pick<Marca, "whatsapp" | "nome_consultorio">): string {
  if (!m.whatsapp) return "";
  const texto = `Olá! Vi a página da ${m.nome_consultorio} e gostaria de uma proposta de saúde ocupacional para a minha empresa.`;
  return `https://wa.me/${m.whatsapp.length <= 11 ? "55" : ""}${m.whatsapp}?text=${encodeURIComponent(texto)}`;
}

/** The band at the top (public page, invite, patient's home), as the consultório chose it: its dark colour, a gradient
 * from its colour to the dark one, a photo of the space under a veil, or a quiet texture. A photo cover without a
 * photo falls back to the gradient. */
export function Capa({ m, className = "", children }: { m: Pick<Marca, "capa" | "estilo">; className?: string; children?: ReactNode }) {
  const pedida = m.estilo?.capa ?? "cor";
  const tipo = pedida === "foto" && !m.capa ? "degrade" : pedida;
  const style: CSSProperties | undefined = tipo === "foto"
    ? { backgroundImage: `linear-gradient(180deg, rgb(8 12 20 / .28), rgb(8 12 20 / .62)), url("${m.capa}")` } : undefined;
  return <div className={`capa ${className}`} data-capa={tipo} style={style} aria-hidden={children ? undefined : true}>{children}</div>;
}

/** The top of the patient's home: the consultório's cover with its logo and name, so the space feels like theirs. */
export function FaixaConsultorio({ m }: { m: Marca | null }) {
  if (!m) return null;
  return (
    <Capa m={m} className="faixa-c">
      <Retrato m={m} size={48} />
      <span className="col" style={{ gap: 2, minWidth: 0 }}>
        <b>{m.nome_consultorio}</b>
        {m.frase && <span className="small">{m.frase}</span>}
      </span>
    </Capa>
  );
}

/** "Quem atende": the team, each with a round photo (only with written authorization), title, CRP and a line. */
export function QuemAtende({ m, compacto, titulo = "Quem atende" }: { m: Pick<Marca, "equipe" | "mostrar_equipe">; compacto?: boolean; titulo?: string }) {
  const equipe = m.mostrar_equipe === false ? [] : m.equipe ?? [];
  if (!equipe.length) return null;
  return (
    <section className={`quem-atende ${compacto ? "compacto" : ""}`} aria-label={titulo}>
      <h2 className="h3">{titulo}</h2>
      <ul>
        {equipe.map((p, i) => (
          <li key={i}>
            {p.foto ? <img className="retrato" src={menor(p.foto, 160)} alt="" width={56} height={56} loading="lazy" />
              : <span className="retrato ini" style={{ width: 56, height: 56, fontSize: 20 }} aria-hidden>{iniciais(p.nome) || "?"}</span>}
            <span className="col" style={{ gap: 2, minWidth: 0 }}>
              <b>{p.nome}</b>
              {assinaturaProf(p) && <span className="small muted">{assinaturaProf(p)}</span>}
              {p.sobre && !compacto && <span className="small">{p.sobre}</span>}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** "O espaço": up to four photos of the place. */
export function Galeria({ m, titulo = "O espaço", site }: { m: Pick<Marca, "galeria">; titulo?: string; site?: boolean }) {
  const fotos = m.galeria ?? [];
  if (!fotos.length) return null;
  // how wide each photo shows, for the browser to pick its copy (srcsetDe): a single one and the first of three take
  // the whole width, the others half of it; in the site's 1000 px column, or in the page's card of 440 px
  const [toda, metade] = site ? ["(max-width: 1040px) calc(100vw - 40px), 1000px", "(max-width: 1040px) calc(50vw - 24px), 496px"]
    : ["(max-width: 520px) calc(100vw - 80px), 440px", "(max-width: 520px) calc(50vw - 44px), 216px"];
  return (
    <section className="galeria-c" aria-label={titulo}>
      <h2 className="h3">{titulo}</h2>
      <div className={`fotos n${Math.min(fotos.length, 4)}`}>
        {fotos.map((f, i) => <img key={f} src={f} srcSet={srcsetDe(f)} sizes={fotos.length === 1 || (fotos.length === 3 && i === 0) ? toda : metade}
          alt="Foto do espaço da clínica" loading="lazy" />)}
      </div>
    </section>
  );
}
