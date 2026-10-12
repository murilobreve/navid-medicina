import type { CSSProperties } from "react";
import { iniciais, variaveis, type Marca } from "../lib/marca";

/** The consultório's photo, or its initials on its own colour. */
export function Retrato({ m, size = 32 }: { m: Pick<Marca, "foto" | "foto_tipo" | "nome_consultorio">; size?: number }) {
  if (m.foto && m.foto_tipo === "logo") return <img className="retrato logo" src={m.foto} alt="" width={size} height={size} style={{ padding: Math.round(size * 0.08) }} />;
  if (m.foto) return <img className="retrato" src={m.foto} alt="" width={size} height={size} />;
  return <span className="retrato ini" style={{ width: size, height: size, fontSize: Math.round(size * 0.38) }} aria-hidden>{iniciais(m.nome_consultorio) || "C"}</span>;
}

/** The psychologist's welcome, signed with their name and, when there is one, their own photo. Without a welcome
 * text, the photo and name alone, so the patient still sees who invited them. */
export function BoasVindas({ m, style }: { m: Pick<Marca, "boas_vindas" | "nome" | "foto_psi">; style?: CSSProperties }) {
  const foto = m.foto_psi ? <img className="retrato" src={m.foto_psi} alt="" width={28} height={28} /> : null;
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
        {m.crp && <span className="tiny" style={{ opacity: 0.7 }}>CRP {m.crp}</span>}
      </span>
    </span>
  );
}

/** Inline style that paints one block in a consultório's colours (previews and public pages). */
export function tema(m: Pick<Marca, "cor" | "cor_escura">): CSSProperties {
  const v = variaveis(m.cor, m.cor_escura).claro;
  return Object.fromEntries(v.split(";").filter(Boolean).map((d) => { const i = d.indexOf(":"); return [d.slice(0, i), d.slice(i + 1)]; })) as CSSProperties;
}

/** The single mention of the platform inside a consultório. */
export function FeitoCom() {
  return <a className="feito-com" href="/" target="_blank" rel="noreferrer">Consultório online pelo Navid</a>;
}
