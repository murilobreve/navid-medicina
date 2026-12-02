import type { CSSProperties } from "react";

/** The designer's drawings ("Noite azul"): scenes, the eight approach emblems, the app's own icons and the
 *  Navid mark. The SVG files in ../desenhos are the designer's, untouched; here they lose their own <style> so the
 *  page's CSS paints them (forte, medio, suave and the one ponto in the consultório's colour), in either theme. */

type Peca = { vb: string; corpo: string };

function ler(arquivos: Record<string, string>): Record<string, Peca> {
  const out: Record<string, Peca> = {};
  for (const [caminho, svg] of Object.entries(arquivos)) {
    const nome = caminho.split("/").pop()!.replace(/\.svg$/, "");
    const vb = svg.match(/viewBox="([^"]+)"/)?.[1] ?? "0 0 24 24";
    const corpo = svg.replace(/^[\s\S]*?<svg[^>]*>/, "").replace(/<\/svg>\s*$/, "").replace(/<style>[\s\S]*?<\/style>/g, "");
    out[nome] = { vb, corpo };
  }
  return out;
}

const CENAS = ler(import.meta.glob("../desenhos/cenas/*.svg", { query: "?raw", import: "default", eager: true }) as Record<string, string>);
const EMBLEMAS = ler(import.meta.glob("../desenhos/abordagens/*.svg", { query: "?raw", import: "default", eager: true }) as Record<string, string>);
const ICONES = ler(import.meta.glob("../desenhos/icones/*.svg", { query: "?raw", import: "default", eager: true }) as Record<string, string>);
const MARCA = ler(import.meta.glob("../desenhos/marca/*.svg", { query: "?raw", import: "default", eager: true }) as Record<string, string>);

export type NomeCena = "escuta" | "em-espera" | "noite" | "caderno" | "atencao-em-dia" | "agenda" | "aguardando-paciente" | "sessao-encerrada"
  | "medidas" | "plano-de-seguranca" | "documentos" | "alta" | "tarefas" | "chave-pix" | "custos" | "gestao" | "automacoes" | "transcricao"
  | "sem-conexao" | "pagina-nao-encontrada" | "fila-entrada" | "fila-vaga" | "fila-inicio" | "inicio-endereco" | "inicio-paciente"
  | "inicio-horarios" | "inicio-pagamento" | "periodo-manha" | "periodo-tarde" | "periodo-noite" | "consultorio-noite"
  // Navid Medicina do Trabalho: the occupational-health scenes
  | "clinica-ocupacional" | "fila-vazia" | "aso" | "exames" | "empresas" | "colaboradores" | "pgr-pcmso" | "esocial" | "faturas"
  | "indicadores" | "portal-empresa" | "pesquisa-psicossocial" | "convocacao" | "importar" | "tudo-em-dia" | "site-clinica" | "sem-rede";
export type NomeIcone = "visao-geral" | "agenda" | "pacientes" | "em-espera" | "sala-de-atendimento" | "prontuario" | "tarefas-e-questionarios"
  | "financeiro" | "gestao" | "automacoes" | "divulgacao" | "configuracoes" | "transcricao" | "plano-de-seguranca" | "disponibilidade"
  | "convenio" | "abajur-aceso" | "abajur-apagado" | "contato-whatsapp" | "lista-de-espera-publica" | "wiki-abordagens" | "meu-site"
  | "atendimentos" | "empresas" | "colaboradores" | "sst" | "esocial" | "indicadores" | "importar-dados" | "guia-normas" | "minha-conta"
  | "admin" | "tema-claro" | "tema-escuro" | "exames" | "documentos" | "faturas" | "acessos" | "pesquisa-psicossocial" | "pedidos";

function Svg({ p, className, style, largura }: { p: Peca | undefined; className: string; style?: CSSProperties; largura?: number }) {
  if (!p) return null;
  return <svg className={className} viewBox={p.vb} width={largura} style={style} aria-hidden="true" focusable="false" dangerouslySetInnerHTML={{ __html: p.corpo }} />;
}

/** A scene of the consultório (decorative: the text beside it says what matters). */
export function Cena({ nome, largura, className = "" }: { nome: NomeCena; largura?: number; className?: string }) {
  return <Svg p={CENAS[nome]} className={`il cena ${className}`} largura={largura} />;
}

/** The emblem of a clinical approach, by its key in the app (tcc, psicanalise, contextuais...). */
export function Emblema({ chave, largura = 60, className = "" }: { chave: string; largura?: number; className?: string }) {
  return <Svg p={EMBLEMAS[chave]} className={`il emblema ${className}`} largura={largura} />;
}
export const temEmblema = (chave: string) => chave in EMBLEMAS;

/** One of the app's own icons: stroke in the text colour, the dot lights up in the consultório's colour when `aceso`. */
export function Icone({ nome, size = 18, aceso = false }: { nome: NomeIcone; size?: number; aceso?: boolean }) {
  const p = ICONES[nome];
  if (!p) return null;
  return <svg className={`ico ${aceso ? "aceso" : ""}`} width={size} height={size} viewBox={p.vb} fill="none" stroke="currentColor" strokeWidth={1.75}
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" dangerouslySetInnerHTML={{ __html: p.corpo }} />;
}

/** The Navid Medicina do Trabalho mark: the hard hat over the head of who works (lib/mark.ts). `micro` for 16 to 24 px. */
export function Simbolo({ micro = false, largura, className = "" }: { micro?: boolean; largura?: number; className?: string }) {
  return <Svg p={MARCA[micro ? "simbolo-micro" : "simbolo"]} className={`il simbolo ${className}`} largura={largura} />;
}

/** The wordmark: "navid" with its i wearing the hard hat, the letters drawn as curves. */
export function Assinatura({ largura = 126, className = "" }: { largura?: number; className?: string }) {
  return <Svg p={MARCA["assinatura-horizontal"]} className={`il assinatura ${className}`} largura={largura} />;
}
