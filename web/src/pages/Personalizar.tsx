/** Configurações, Personalizar com IA: the consultório's look made from the old site, the logo and the team. The AI picks
 *  values inside Navid's mould, the server checks every one of them, and nothing reaches the patients before "Aplicar".
 *  Every application keeps what it replaced in Versões. */
import { useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Camera, ExternalLink, ImagePlus, Monitor, Moon, Pencil, Smartphone, Sparkles, Sun, Trash2, Undo2, UserPlus } from "lucide-react";
import { useAcesso } from "../App";
import { api } from "../lib/api";
import { dm, dmHora, hm, minus } from "../lib/format";
import { onLink } from "../lib/router";
import { linkConfig, ondeConfig } from "../lib/configuracoes";
import { assinaturaProf, iniciais, sobre, type Estilo } from "../lib/marca";
import { guardarRecorte, Recorte, useArquivo } from "../components/Fotos";
import { useToque } from "../components/EnviarArquivo";
import { Chip, Drawer, ErrorBox, Field, Loading, Vazio, changed, useAction, useData, useToast } from "../components/ui";
import { CotaIA, useCotaIA } from "../components/CotaIA";
import type { CotaIA as CotaPersonalizacao, ImagemMaterial, MembroEquipe, PainelPersonalizar, ParteProposta, Proposta, TextosProposta } from "../lib/types";

const LIMITE = { material: 6, espaco: 4 } as const;
const ESPERA = ["Olhando as suas imagens", "Lendo o site antigo", "Escolhendo as cores", "Testando o contraste", "Escrevendo os textos",
  "Conferindo as regras do CFP", "Quase pronto"];
const PARTES: [ParteProposta, string][] = [["cores", "Cores"], ["estilo", "Estilo"], ["textos", "Textos"], ["imagens", "Imagens"]];
const VARIACOES: [string, string][] = [["calmo", "Mais calmo"], ["contraste", "Mais contraste"], ["claro", "Mais claro"], ["escuro", "Mais escuro"]];
const NOMES_ESTILO: Record<keyof Estilo, Record<string, string>> = {
  fonte: { atual: "Letra atual", editorial: "Letra editorial", moderna: "Letra moderna", classica: "Letra clássica", sistema: "Letra do aparelho" },
  cantos: { suaves: "Cantos suaves", retos: "Cantos retos", redondos: "Cantos redondos" },
  capa: { cor: "Capa na cor do menu", degrade: "Capa em degradê", foto: "Capa com foto", textura: "Capa com textura" },
  menu: { escuro: "Menu escuro", claro: "Menu claro" },
  fundo: { neutro: "Fundo neutro", tingido: "Fundo na sua cor" },
  pagina: { capa: "Página com capa", simples: "Página simples" },
  densidade: { confortavel: "Espaçamento confortável", compacta: "Espaçamento compacto" },
  tema_paciente: { aparelho: "Tema do aparelho", claro: "Sempre claro", escuro: "Sempre escuro" },
};
const TEXTOS: [keyof TextosProposta, string, number][] = [["nome_consultorio", "Nome da clínica", 80], ["frase", "Frase sob o nome", 140],
  ["apresentacao", "Apresentação", 1200], ["boas_vindas", "Boas-vindas do convite", 600]];

/* ---------------------------------------------------------------- pictures in the browser */
function carregar(src: string): Promise<HTMLImageElement> {
  return new Promise((ok, erro) => {
    const img = new Image();
    img.onload = () => ok(img);
    img.onerror = () => erro(new Error("Não deu para abrir essa imagem. Use JPG, PNG ou WebP."));
    img.src = src;
  });
}

/** A print or a photo goes to the AI with its longer side at 1568 px at most (what the model reads in full), as JPEG,
 *  so it stays under the server's limit. The logo keeps its transparency at 512 px. */
async function prepararImagem(arquivo: File, papel: "material" | "espaco" | "logo"): Promise<string> {
  const url = URL.createObjectURL(arquivo);
  try {
    const img = await carregar(url);
    const k = Math.min(1, (papel === "logo" ? 512 : 1568) / Math.max(img.width, img.height));
    const cv = document.createElement("canvas");
    cv.width = Math.max(1, Math.round(img.width * k));
    cv.height = Math.max(1, Math.round(img.height * k));
    const ctx = cv.getContext("2d")!;
    if (papel === "logo") {
      ctx.drawImage(img, 0, 0, cv.width, cv.height);
      const png = cv.toDataURL("image/png");
      return png.length < 390_000 ? png : cv.toDataURL("image/webp", 0.9);
    }
    ctx.fillStyle = "#FFFFFF";  // a transparent print gets white behind it, not black
    ctx.fillRect(0, 0, cv.width, cv.height);
    ctx.drawImage(img, 0, 0, cv.width, cv.height);
    let q = 0.85, d = cv.toDataURL("image/jpeg", q);
    while (d.length > 1_900_000 && q > 0.5) { q -= 0.12; d = cv.toDataURL("image/jpeg", q); }
    return d;
  } finally {
    URL.revokeObjectURL(url);
  }
}

type Lab = [number, number, number];
const lin = (c: number) => { const v = c / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
function lab(r: number, g: number, b: number): Lab {
  const [R, G, B] = [lin(r), lin(g), lin(b)];
  const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
  const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
  const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
function hex([L, a, b]: Lab): string {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3, m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3, s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const rgb = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
  return "#" + rgb.map((c) => { const v = Math.min(1, Math.max(0, c)); const g = v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055;
    return Math.round(g * 255).toString(16).padStart(2, "0"); }).join("").toUpperCase();
}
const dist = (p: Lab, q: Lab) => (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 + (p[2] - q[2]) ** 2;

/** The colours that mark the logo and the old site, for the AI to start from: k-means in OKLab (always the same
 *  result for the same images), without transparent, near-white and near-black pixels, ranked by how much of the
 *  picture each colour covers and how colourful it is. */
async function sementes(urls: string[]): Promise<string[]> {
  const pts: Lab[] = [];
  for (const u of urls) {
    try {
      const img = await carregar(u);
      const k = 80 / Math.max(img.width, img.height);
      const cv = document.createElement("canvas");
      cv.width = Math.max(1, Math.round(img.width * k));
      cv.height = Math.max(1, Math.round(img.height * k));
      const ctx = cv.getContext("2d", { willReadFrequently: true })!;
      ctx.drawImage(img, 0, 0, cv.width, cv.height);
      const d = ctx.getImageData(0, 0, cv.width, cv.height).data;
      for (let i = 0; i < d.length; i += 4) {
        if (d[i + 3] < 200) continue;
        const p = lab(d[i], d[i + 1], d[i + 2]);
        if ((p[0] > 0.94 && Math.hypot(p[1], p[2]) < 0.04) || p[0] < 0.16) continue;
        pts.push(p);
      }
    } catch { /* a picture that doesn't open just gives no colours */ }
  }
  if (pts.length < 30) return [];
  const media = pts.reduce<Lab>((s, p) => [s[0] + p[0] / pts.length, s[1] + p[1] / pts.length, s[2] + p[2] / pts.length], [0, 0, 0]);
  const centros: Lab[] = [media];
  while (centros.length < 6) {  // each new centre: the point farthest from the ones chosen
    let melhor = pts[0], longe = -1;
    for (const p of pts) { const d = Math.min(...centros.map((c) => dist(p, c))); if (d > longe) { longe = d; melhor = p; } }
    centros.push(melhor);
  }
  let conta = new Array(centros.length).fill(0);
  for (let it = 0; it < 12; it++) {
    const soma = centros.map(() => [0, 0, 0] as Lab);
    conta = new Array(centros.length).fill(0);
    for (const p of pts) {
      let j = 0, dj = Infinity;
      centros.forEach((c, i) => { const d = dist(p, c); if (d < dj) { dj = d; j = i; } });
      conta[j]++; soma[j][0] += p[0]; soma[j][1] += p[1]; soma[j][2] += p[2];
    }
    centros.forEach((_, i) => { if (conta[i]) centros[i] = [soma[i][0] / conta[i], soma[i][1] / conta[i], soma[i][2] / conta[i]]; });
  }
  const ordem = centros.map((c, i) => ({ c, n: conta[i], nota: conta[i] * (Math.hypot(c[1], c[2]) + 0.03) }))
    .filter((x) => x.n / pts.length >= 0.03).sort((a, b) => b.nota - a.nota);
  const out: Lab[] = [];
  for (const x of ordem) if (out.every((o) => dist(o, x.c) > 0.0036)) out.push(x.c);
  return out.slice(0, 5).map(hex);
}

/* ---------------------------------------------------------------- the screen */
export default function Personalizar() {
  const { data, error, reload } = useData<PainelPersonalizar>("/personalizar");
  const cota = useCotaIA("personalizacao");  // the same count as the line under the button (bought ones included)
  const toast = useToast();
  const [site, setSite] = useState("");
  const [desejo, setDesejo] = useState("");
  const [fichas, setFichas] = useState<string[]>([]);
  const [criando, setCriando] = useState(false);
  const [selId, setSelId] = useState<number | null>(null);
  const lembrou = useRef(false);
  // what was asked the last time comes back filled in, to ask again with a small change
  useEffect(() => {
    if (!data || lembrou.current) return;
    lembrou.current = true;
    const ultimo = data.propostas.find((p) => p.origem === "ia");
    if (ultimo) { setSite(ultimo.pedido.site ?? ""); setDesejo(ultimo.pedido.desejo ?? ""); setFichas(ultimo.pedido.fichas ?? []); }
  }, [data]);
  if (error && !data) return <ErrorBox msg={error} retry={reload} />;
  if (!data) return <Loading />;

  const prints = data.material.filter((i) => i.papel === "material");
  const logo = [...data.material].reverse().find((i) => i.papel === "logo") ?? null;
  const fotos = data.material.filter((i) => i.papel === "espaco" || i.papel === "capa");
  const proposta = data.propostas.find((p) => p.id === selId) ?? data.propostas[0] ?? null;
  const restantes = cota?.restantes ?? data.cota.restantes;
  const temAlgo = prints.length > 0 || !!logo || fotos.length > 0 || !!site.trim() || !!desejo.trim() || fichas.length > 0;

  const criar = async (ajuste?: { proposta_id: number; pedido: string }): Promise<boolean> => {
    if (criando) return false;
    setCriando(true);
    try {
      const corpo = { material: prints.map((i) => i.id), logo: logo?.id ?? null, espaco: fotos.map((i) => i.id), site, desejo, fichas,
        sementes: await sementes([...(logo ? [logo.url] : []), ...prints.map((i) => i.url)]), ...(ajuste ? { ajuste } : {}) };
      const r = await api.post<{ proposta: Proposta; cota: CotaPersonalizacao }>("/personalizar/propostas", corpo);
      setSelId(r.proposta.id);
      toast("A proposta chegou. Veja a prévia e aplique o que gostar.");
      return true;
    } catch (e) {
      toast((e as Error).message, true);
      return false;
    } finally {
      setCriando(false);
      changed();  // this screen and the requests left (components/CotaIA)
    }
  };

  return (
    <div className="pz">
      <div className="grid g-wide" style={{ alignItems: "start" }}>
        <div className="pz-col">
          <Material prints={prints} logo={logo} fotos={fotos} site={site} setSite={setSite} reload={reload} />
          {/* Navid Medicina do Trabalho: the people on the page are psychologists with a CRP for the server (app/personalizar.py
              _dados_membro): the card shows only for a clinic that already has some; the page already shows the technical director */}
          {data.equipe.length > 0 && <Equipe equipe={data.equipe} mostrar={data.mostrar_equipe} />}
          <section className="card pz-passo" aria-labelledby="pz-p3">
            <header>
              <span className="pz-num" aria-hidden>{data.equipe.length > 0 ? 3 : 2}</span>
              <div className="col" style={{ gap: 2 }}>
                <h2 className="h3" id="pz-p3">Como você quer que pareça</h2>
                <p className="small muted">A IA escolhe cores, letras, capa e textos dentro da estrutura do Navid. Nada muda na página da clínica antes de você aplicar.</p>
              </div>
            </header>
            <Field label="Conte com as suas palavras (opcional)">
              <textarea className="input" rows={3} maxLength={600} value={desejo} onChange={(e) => setDesejo(e.target.value)}
                placeholder="Quero algo sóbrio e confiável, com o azul do nosso logo. Atendemos indústrias e comércio da região." />
            </Field>
            <div className="pz-fichas" role="group" aria-label="O jeito da clínica">
              {data.fichas.map((f) => (
                <button key={f} type="button" className="pz-ficha" aria-pressed={fichas.includes(f)}
                  onClick={() => setFichas((x) => (x.includes(f) ? x.filter((y) => y !== f) : [...x, f]))}>{f}</button>
              ))}
            </div>
            <div className="pz-criar">
              <button type="button" className="btn primary lg" disabled={!data.ia || restantes <= 0 || criando || !temAlgo} onClick={() => criar()}>
                <Sparkles size={17} aria-hidden />{criando ? "Criando a proposta" : "Criar proposta com IA"}
              </button>
              <CotaIA recurso="personalizacao" />
            </div>
            {!data.ia && <p className="note brand small">A IA ainda não foi ligada neste servidor. Você já pode separar as imagens e montar a equipe: fica tudo guardado para quando ela chegar.</p>}
            {data.ia && restantes <= 0 && proposta && <p className="small muted">As variações da proposta continuam livres, sem gastar pedido.</p>}
            {data.ia && restantes > 0 && !temAlgo && <p className="small muted">Mande pelo menos uma imagem, o endereço do site antigo ou conte como você quer que fique.</p>}
          </section>
        </div>
        <div className="pz-col">
          {criando ? <Esperando site={!!site.trim()} />
            : proposta ? <PainelProposta key={proposta.id} p={proposta} lista={data.propostas} onSel={setSelId} slug={data.marca.slug}
              criar={criar} podeAjustar={data.ia && restantes > 0} />
            : (
              <section className="card">
                <Vazio cena="site-clinica" titulo="A proposta aparece aqui">
                  Separe o que você já tem e conte como quer que fique. Você vê a página da clínica pronta, num celular, antes de decidir.
                </Vazio>
              </section>
            )}
        </div>
      </div>
      <Versoes versoes={data.versoes} />
    </div>
  );
}

/* ---------------------------------------------------------------- 1. what the psychologist already has */
function Material({ prints, logo, fotos, site, setSite, reload }: {
  prints: ImagemMaterial[]; logo: ImagemMaterial | null; fotos: ImagemMaterial[]; site: string; setSite: (s: string) => void; reload: () => void;
}) {
  const toast = useToast();
  const toque = useToque();  // a phone: the space's photos can come straight from the camera
  const [enviando, setEnviando] = useState<string | null>(null);
  const enviar = async (arquivos: File[], papel: "material" | "espaco" | "logo") => {
    if (!arquivos.length || enviando) return;
    const vagas = papel === "logo" ? 1 : LIMITE[papel] - (papel === "material" ? prints.length : fotos.length);
    if (vagas <= 0) return;
    setEnviando(papel);
    try {
      for (const a of arquivos.slice(0, vagas)) {
        await api.post<ImagemMaterial>("/personalizar/imagens", { papel, dados: await prepararImagem(a, papel) });
      }
      if (papel === "logo" && logo) await api.del(`/personalizar/imagens/${logo.id}`);  // one logo at a time
      if (arquivos.length > vagas) toast(`Cabem ${papel === "material" ? "6 prints" : "4 fotos"}. Enviei as primeiras.`);
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setEnviando(null);
      reload();
    }
  };
  const tirar = async (i: ImagemMaterial) => {
    try { await api.del(`/personalizar/imagens/${i.id}`); } catch (e) { toast((e as Error).message, true); }
    reload();
  };
  const adicionar = (papel: "material" | "espaco" | "logo", rotulo: string, cheio: boolean) => (
    <>
      <label className="pz-add" aria-disabled={cheio || !!enviando}>
        <ImagePlus size={20} aria-hidden />
        <span>{enviando === papel ? "Enviando" : rotulo}</span>
        <input type="file" accept="image/jpeg,image/png,image/webp" multiple={papel !== "logo"} disabled={cheio || !!enviando}
          onChange={(e) => { const f = Array.from(e.target.files ?? []); e.target.value = ""; enviar(f, papel); }} />
      </label>
      {papel === "espaco" && toque && (
        <label className="pz-add" aria-disabled={cheio || !!enviando}>
          <Camera size={20} aria-hidden />
          <span>Tirar foto</span>
          <input type="file" accept="image/*" capture="environment" disabled={cheio || !!enviando}
            onChange={(e) => { const f = Array.from(e.target.files ?? []); e.target.value = ""; enviar(f, papel); }} />
        </label>
      )}
    </>
  );
  const mini = (i: ImagemMaterial, alt: string, cls = "") => (
    <div className={`pz-mini ${cls}`} key={i.id}>
      <img src={i.url} alt={alt} loading="lazy" />
      <button type="button" className="tirar" onClick={() => tirar(i)} aria-label={`Tirar ${alt.toLowerCase()}`}>Tirar</button>
    </div>
  );
  return (
    <section className="card pz-passo" aria-labelledby="pz-p1">
      <header>
        <span className="pz-num" aria-hidden>1</span>
        <div className="col" style={{ gap: 2 }}>
          <h2 className="h3" id="pz-p1">O que você já tem</h2>
          <p className="small muted">Prints do site antigo ou de posts, o logo e fotos do espaço. Os prints servem só de referência para a IA e nunca aparecem na página da clínica.</p>
        </div>
      </header>
      <div className="pz-grupo">
        <b>Prints do site antigo ou posts <span className="muted" style={{ fontWeight: 400 }}>(até 6)</span></b>
        <div className="pz-minis">
          {prints.map((i, n) => mini(i, `Print ${n + 1}`))}
          {prints.length < LIMITE.material && adicionar("material", "Adicionar prints", false)}
        </div>
      </div>
      <div className="pz-dupla">
        <div className="pz-grupo">
          <b>Logo</b>
          <div className="pz-minis" style={{ gridTemplateColumns: "minmax(0, 112px)" }}>
            {logo ? mini(logo, "Logo", "logo") : adicionar("logo", "Enviar logo", false)}
          </div>
          {logo && <label className="small" style={{ cursor: "pointer", textDecoration: "underline", width: "fit-content" }}>
            Trocar o logo<input type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(e) => { const f = Array.from(e.target.files ?? []); e.target.value = ""; enviar(f, "logo"); }} />
          </label>}
        </div>
        <div className="pz-grupo">
          <b>Fotos do espaço <span className="muted" style={{ fontWeight: 400 }}>(até 4)</span></b>
          <div className="pz-minis">
            {fotos.map((i, n) => mini(i, `Foto ${n + 1} do espaço`))}
            {fotos.length < LIMITE.espaco && adicionar("espaco", "Adicionar fotos", false)}
          </div>
        </div>
      </div>
      <Field label="Endereço do site antigo (opcional)" hint="A IA lê os textos de até duas páginas dele.">
        <input className="input" type="url" inputMode="url" maxLength={300} value={site} onChange={(e) => setSite(e.target.value)} placeholder="https://seusite.com.br" />
      </Field>
      <p className="tiny muted">Não envie fotos com colaboradores, documentos ou prontuários. As imagens e o site são lidos pela IA da Anthropic só para montar a proposta.</p>
    </section>
  );
}

/* ---------------------------------------------------------------- 2. who works there */
function Equipe({ equipe, mostrar }: { equipe: MembroEquipe[]; mostrar: boolean }) {
  const act = useAction();
  const master = useAcesso().master;  // who enters Navid is the psychologist's to decide
  const [editando, setEditando] = useState<MembroEquipe | "novo" | null>(null);
  const [tirando, setTirando] = useState<number | null>(null);
  const mover = (i: number, d: -1 | 1) => {
    const ids = equipe.map((m) => m.id);
    [ids[i], ids[i + d]] = [ids[i + d], ids[i]];
    act(() => api.put("/equipe/ordem", { ids }));
  };
  return (
    <section className="card pz-passo" aria-labelledby="pz-p2">
      <header>
        <span className="pz-num" aria-hidden>2</span>
        <div className="col" style={{ gap: 2 }}>
          <h2 className="h3" id="pz-p2">Profissionais na página</h2>
          <p className="small muted">Quem aparece na página da clínica. Pode deixar vazio: a página já mostra o médico responsável técnico, com o CRM. Isto é só a apresentação: {master
            ? <>para alguém entrar no Navid, use <a href={linkConfig("equipe")} onClick={onLink(linkConfig("equipe"))}>{ondeConfig("equipe")}</a>.</> : "quem dá acesso ao Navid é o(a) responsável pela clínica."}</p>
        </div>
      </header>
      {equipe.length > 0 && (
        <div className="pz-membros">
          {equipe.map((m, i) => (
            <div className="pz-membro" key={m.id}>
              {m.foto ? <img className="retrato" src={m.foto_url} alt="" width={44} height={44} />
                : <span className="retrato ini" style={{ width: 44, height: 44, fontSize: 16 }} aria-hidden>{iniciais(m.nome) || "?"}</span>}
              <div className="col grow" style={{ gap: 0 }}>
                <b className="ellipsis">{m.nome}</b>
                <span className="small muted sub">{assinaturaProf(m) || "Sem CRP"}{m.sobre ? `. ${m.sobre}` : ""}</span>
              </div>
              {tirando === m.id ? (
                <div className="acoes">
                  <button type="button" className="btn sm danger" onClick={async () => { await act(() => api.del(`/equipe/${m.id}`), `${m.nome} saiu da equipe.`); setTirando(null); }}>Tirar</button>
                  <button type="button" className="btn sm ghost" onClick={() => setTirando(null)}>Cancelar</button>
                </div>
              ) : (
                <div className="acoes">
                  <button type="button" className="icon-btn" disabled={i === 0} onClick={() => mover(i, -1)} aria-label={`Subir ${m.nome}`}><ArrowUp size={16} /></button>
                  <button type="button" className="icon-btn" disabled={i === equipe.length - 1} onClick={() => mover(i, 1)} aria-label={`Descer ${m.nome}`}><ArrowDown size={16} /></button>
                  <button type="button" className="icon-btn" onClick={() => setEditando(m)} aria-label={`Editar ${m.nome}`}><Pencil size={16} /></button>
                  <button type="button" className="icon-btn" onClick={() => setTirando(m.id)} aria-label={`Tirar ${m.nome} da equipe`}><Trash2 size={16} /></button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
      <div className="row wrap" style={{ justifyContent: "space-between" }}>
        <button type="button" className="btn" onClick={() => setEditando("novo")}><UserPlus size={16} aria-hidden />Adicionar pessoa</button>
        {equipe.length > 0 && (
          <label className="row small" style={{ gap: 10, cursor: "pointer" }}>
            <input type="checkbox" className="switch" checked={mostrar} onChange={() => act(() => api.patch("/personalizar", { mostrar_equipe: !mostrar }))} />
            Mostrar a equipe na página
          </label>
        )}
      </div>
      {editando && <MembroForm m={editando === "novo" ? null : editando} onClose={() => setEditando(null)} />}
    </section>
  );
}

function MembroForm({ m, onClose }: { m: MembroEquipe | null; onClose: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({ nome: m?.nome ?? "", titulo: m?.titulo ?? "", crp: m?.crp ?? "", sobre: m?.sobre ?? "",
    foto: m?.foto ?? null as string | null, foto_url: m?.foto_url ?? "", autorizou: !!m?.autorizou_imagem_em });
  const [erro, setErro] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // the CFP's rules on the line, before it goes to the page: take the sentence out, or keep it knowing
  const [revisao, setRevisao] = useState<{ avisos: string[]; sem: string; frases: string[] } | null>(null);
  // the photo is cropped in a circle (components/Fotos.tsx) before it is sent
  const [recortar, setRecortar] = useState<File | null>(null);
  const [escolherFoto, inputFoto, tirarFoto, toque] = useArquivo(setRecortar);
  const salvar = async (manter = false) => {
    setBusy(true); setErro(null);
    try {
      if (!manter && f.sobre.trim() && f.sobre !== (m?.sobre ?? "")) {
        const rv = await api.post<{ avisos: string[]; sem: string; frases: string[] }>("/equipe/revisar", { sobre: f.sobre });
        if (rv.avisos.length) { setRevisao(rv); return; }
      }
      const corpo = { nome: f.nome, titulo: f.titulo, crp: f.crp, sobre: f.sobre, foto: f.foto, autorizou: f.autorizou };
      const r = m ? await api.patch<MembroEquipe>(`/equipe/${m.id}`, corpo) : await api.post<MembroEquipe>("/equipe", corpo);
      const feito = m ? "Pronto, atualizado." : `${r.nome} entrou na equipe da página.`;
      toast(r.avisos?.length ? `${feito} Atenção: ${minus(r.avisos[0])}` : feito);
      changed();
      onClose();
    } catch (x) {
      setErro((x as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const sujo = f.nome !== (m?.nome ?? "") || f.titulo !== (m?.titulo ?? "") || f.crp !== (m?.crp ?? "") || f.sobre !== (m?.sobre ?? "") || f.foto !== (m?.foto ?? null);
  return (
    <Drawer title={m ? m.nome : "Adicionar à página"} onClose={onClose} sujo={sujo}
      footer={<><button type="button" className="btn ghost" onClick={onClose}>Cancelar</button>
        <button type="button" className="btn primary" disabled={busy || !f.nome.trim() || (!!f.foto && !f.autorizou) || !!revisao} onClick={() => salvar()}>{busy ? "Salvando" : "Salvar"}</button></>}>
      <div className="form">
        <Field label="Nome"><input className="input" value={f.nome} maxLength={80} onChange={(e) => setF({ ...f, nome: e.target.value })} autoFocus /></Field>
        <div className="two">
          <Field label="Assina como">
            <select className="input" value={f.titulo} onChange={(e) => setF({ ...f, titulo: e.target.value as MembroEquipe["titulo"] })}>
              <option value="">Escolha</option><option>Psicóloga</option><option>Psicólogo</option>
            </select>
          </Field>
          <Field label="CRP"><input className="input" value={f.crp} maxLength={20} onChange={(e) => setF({ ...f, crp: e.target.value })} placeholder="06/123456" /></Field>
        </div>
        <Field label="Uma frase sobre o trabalho" hint={`${f.sobre.length} de 280. Sem preço, promessa de resultado ou depoimento.`}>
          <textarea className="input" rows={3} maxLength={280} value={f.sobre} onChange={(e) => { setF({ ...f, sobre: e.target.value }); setRevisao(null); }}
            placeholder="Atende adolescentes e adultos, com foco em ansiedade e relações." />
        </Field>
        {revisao && (
          <div className="note col" role="alert" style={{ gap: 8 }}>
            <span className="small">{revisao.avisos.join(" ")}</span>
            {revisao.frases.length > 0 && <q className="small" style={{ fontStyle: "italic" }}>{revisao.frases.join(" ")}</q>}
            <div className="row wrap" style={{ gap: 8 }}>
              <button type="button" className="btn sm primary" onClick={() => { setF({ ...f, sobre: revisao.sem }); setRevisao(null); }}>{revisao.frases.length > 1 ? "Tirar as frases" : "Tirar a frase"}</button>
              <button type="button" className="btn sm ghost" disabled={busy} onClick={() => { setRevisao(null); void salvar(true); }}>Manter mesmo assim</button>
            </div>
          </div>
        )}
        <div className="field">
          <span>Foto</span>
          <div className="row wrap" style={{ gap: 14 }}>
            {f.foto ? <img className="retrato" src={f.foto_url} alt="" width={64} height={64} />
              : <span className="retrato ini" style={{ width: 64, height: 64, fontSize: 22 }} aria-hidden>{iniciais(f.nome) || "?"}</span>}
            <div className="row wrap">
              <button type="button" className="btn sm" onClick={escolherFoto}>{f.foto ? "Trocar a foto" : "Enviar foto"}</button>
              {toque && <button type="button" className="btn sm" onClick={tirarFoto}>Tirar foto</button>}
              {f.foto && <button type="button" className="btn sm ghost" onClick={() => setF({ ...f, foto: null, foto_url: "", autorizou: false })}>Tirar</button>}
            </div>
            {inputFoto}
          </div>
        </div>
        {recortar && <Recorte fonte={recortar} formato="redondo" titulo={`Foto de ${f.nome || "quem atende"}`} onClose={() => setRecortar(null)}
          onPronto={async (r) => {
            const nova = await guardarRecorte("equipe", r);
            setF((x) => ({ ...x, foto: nova.id, foto_url: nova.url, autorizou: false }));  // a new photo needs its own authorization
            setErro(null); setRecortar(null);
          }} />}
        {f.foto && (
          <label className="row small" style={{ gap: 8, alignItems: "flex-start", cursor: "pointer" }}>
            <input type="checkbox" checked={f.autorizou} onChange={(e) => setF({ ...f, autorizou: e.target.checked })} style={{ marginTop: 3 }} />
            <span>Tenho autorização por escrito para usar esta foto. Se a pessoa pedir, tiro a foto da página.</span>
          </label>
        )}
        {erro && <p className="note small" role="alert" style={{ background: "var(--bad-soft)", borderColor: "transparent", color: "var(--bad)" }}>{erro}</p>}
      </div>
    </Drawer>
  );
}

/* ---------------------------------------------------------------- while the AI works */
function Esperando({ site }: { site: boolean }) {
  const msgs = ESPERA.filter((m) => site || m !== "Lendo o site antigo");
  const [i, setI] = useState(0);
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const t = window.setInterval(() => setI((x) => Math.min(x + 1, msgs.length - 1)), 4500);
    return () => window.clearInterval(t);
  }, [msgs.length]);
  // the button is usually far below this card (and, on a phone, above it): bring the card into view, where the proposal will appear
  useEffect(() => {
    const r = ref.current?.getBoundingClientRect();
    if (r && (r.top < 70 || r.bottom > window.innerHeight)) ref.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, []);
  return (
    <section className="card pz-esperando" aria-live="polite" ref={ref}>
      <div className="linha"><i aria-hidden />{msgs[i]}</div>
      <p className="small muted">Pode levar um ou dois minutos. Enquanto isso, dá para continuar mexendo na equipe e nas imagens.</p>
      <div className="barras" aria-hidden><span style={{ width: "86%" }} /><span style={{ width: "64%" }} /><span style={{ width: "72%" }} /></div>
    </section>
  );
}

/* ---------------------------------------------------------------- the proposal, its preview and what to apply */
function Previa({ src, modo }: { src: string; modo: "celular" | "computador" }) {
  const ref = useRef<HTMLDivElement>(null);
  const [largura, setLargura] = useState(340);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setLargura(e.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const [W, H] = modo === "celular" ? [390, 780] : [1280, 800];
  const borda = modo === "celular" ? 8 : 6;
  const dentro = Math.max(120, (modo === "celular" ? Math.min(largura, 330) : largura) - 2 * borda);
  const k = dentro / W;
  return (
    <div ref={ref} className={`previa-moldura ${modo}`}>
      <div className="previa-tela" style={{ width: dentro + 2 * borda, height: Math.round(H * k) + 2 * borda }}>
        <iframe src={src} title={`Prévia da página da clínica no ${modo}`} style={{ width: W, height: H, transform: `scale(${k})` }} />
      </div>
    </div>
  );
}

function PainelProposta({ p, lista, onSel, slug, criar, podeAjustar }: {
  p: Proposta; lista: Proposta[]; onSel: (id: number) => void; slug: string; criar: (a: { proposta_id: number; pedido: string }) => Promise<boolean>; podeAjustar: boolean;
}) {
  const act = useAction();
  const toast = useToast();
  const d = p.dados;
  const [textos, setTextos] = useState<TextosProposta>(d.textos);
  const salvos = useRef<TextosProposta>(d.textos);
  const [avisosTexto, setAvisosTexto] = useState<string[]>([]);
  const [partes, setPartes] = useState<ParteProposta[]>(PARTES.map(([k]) => k));
  const [modo, setModo] = useState<"celular" | "computador">("celular");
  const [tema, setTema] = useState<"claro" | "escuro">("claro");
  const [versao, setVersao] = useState(0);
  const [ajustando, setAjustando] = useState(false);
  const [ajuste, setAjuste] = useState("");
  const src = `/c/${slug}?previa=${encodeURIComponent(p.token)}&partes=${partes.join(",")}&tema=${tema}${versao ? `&v=${versao}` : ""}`;
  const guardarTextos = async () => {
    if (JSON.stringify(textos) === JSON.stringify(salvos.current)) return;
    try {
      const r = await api.patch<{ proposta: Proposta; avisos: string[] }>(`/personalizar/propostas/${p.id}`, { textos });
      salvos.current = r.proposta.dados.textos;
      setAvisosTexto(r.avisos);
      setVersao((v) => v + 1);  // the preview shows the new words
    } catch (e) { toast((e as Error).message, true); }
  };
  const aplicar = async () => {
    const r = await act(() => api.post<{ avisos: string[] }>(`/personalizar/propostas/${p.id}/aplicar`, { partes, textos }),
      "Aplicado à clínica. O que estava antes ficou guardado em Versões.");
    if (r?.avisos.length) setAvisosTexto(r.avisos);
  };
  const variar = async (tipo: string) => {
    const r = await act(() => api.post<{ proposta: Proposta }>(`/personalizar/propostas/${p.id}/variar`, { tipo }));
    if (r) onSel(r.proposta.id);
  };
  const origem = d.variacao ? `Variação: ${d.variacao}` : p.pedido.ajuste ? "Ajuste com IA" : "Proposta com IA";
  // the cover is often one of the photos of the space too: shown once, saying both
  const capaNoEspaco = !!p.urls.capa && p.urls.espaco.includes(p.urls.capa);
  const imagens: [string, string, string][] = [
    ...(p.urls.logo ? [[p.urls.logo, "Logo", "logo"] as [string, string, string]] : []),
    ...(p.urls.capa ? [[p.urls.capa, capaNoEspaco ? "Capa e espaço" : "Capa", ""] as [string, string, string]] : []),
    ...p.urls.espaco.filter((u) => u !== p.urls.capa).map((u) => [u, "Espaço", ""] as [string, string, string]),
  ];
  return (
    <>
      <section className="card col" style={{ gap: 14 }} aria-label="Proposta">
        <div className="pz-cab">
          <span className="contexto">{origem}, {dmHora(p.criado_em)}</span>
          {p.aplicada_em && <Chip tone="ok">Aplicada</Chip>}
          {lista.length > 1 && (
            <select className="input" style={{ width: "auto", minHeight: 34, padding: "4px 8px", marginLeft: "auto", fontSize: 13 }} value={p.id}
              onChange={(e) => onSel(Number(e.target.value))} aria-label="Propostas recentes">
              {lista.map((x) => <option key={x.id} value={x.id}>{dm(x.criado_em)} {hm(x.criado_em)}, {x.dados.variacao ?? (x.pedido.ajuste ? "ajuste" : "com IA")}</option>)}
            </select>
          )}
        </div>
        <h2 className="h3" style={{ fontSize: 19 }}>{d.resumo}</h2>
        <div className="previa-barra">
          <div className="toggle-row" role="group" aria-label="Tamanho da prévia">
            <button type="button" className={`opt ${modo === "celular" ? "on" : ""}`} aria-pressed={modo === "celular"} onClick={() => setModo("celular")}><Smartphone size={14} aria-hidden /> Celular</button>
            <button type="button" className={`opt ${modo === "computador" ? "on" : ""}`} aria-pressed={modo === "computador"} onClick={() => setModo("computador")}><Monitor size={14} aria-hidden /> Computador</button>
          </div>
          <div className="toggle-row" role="group" aria-label="Tema da prévia">
            <button type="button" className={`opt ${tema === "claro" ? "on" : ""}`} aria-pressed={tema === "claro"} onClick={() => setTema("claro")} aria-label="Prévia clara"><Sun size={14} aria-hidden /></button>
            <button type="button" className={`opt ${tema === "escuro" ? "on" : ""}`} aria-pressed={tema === "escuro"} onClick={() => setTema("escuro")} aria-label="Prévia escura"><Moon size={14} aria-hidden /></button>
          </div>
        </div>
        <Previa src={src} modo={modo} />
        <a className="btn ghost sm" style={{ alignSelf: "center" }} href={src} target="_blank" rel="noreferrer"><ExternalLink size={14} aria-hidden /> Abrir a prévia numa aba</a>
        <div className="pz-partes" role="group" aria-label="O que aplicar">
          <b>Aplicar:</b>
          {PARTES.map(([k, n]) => (
            <label key={k}><input type="checkbox" checked={partes.includes(k)}
              onChange={() => setPartes((x) => PARTES.map(([c]) => c).filter((c) => (c === k ? !x.includes(k) : x.includes(c))))} />{n}</label>
          ))}
        </div>
        <div className="pz-acoes">
          <button type="button" className="btn primary" disabled={!partes.length} onClick={aplicar}>Aplicar à clínica</button>
          <button type="button" className="btn" aria-expanded={ajustando} disabled={!podeAjustar} onClick={() => setAjustando(!ajustando)}>Ajustar</button>
        </div>
        {ajustando && (
          <div className="col" style={{ gap: 8 }}>
            <Field label="O que mudar?" hint="Ajustar usa 1 pedido.">
              <input className="input" value={ajuste} maxLength={400} autoFocus onChange={(e) => setAjuste(e.target.value)} placeholder="Mais claro, use o verde do logo"
                onKeyDown={(e) => { if (e.key === "Enter" && ajuste.trim()) criar({ proposta_id: p.id, pedido: ajuste }); }} />
            </Field>
            <div><button type="button" className="btn primary sm" disabled={!ajuste.trim()} onClick={() => criar({ proposta_id: p.id, pedido: ajuste })}>Pedir o ajuste</button></div>
          </div>
        )}
        <div className="pz-variacoes" role="group" aria-label="Variações sem gastar pedido">
          <span className="small muted">Variações, sem gastar pedido:</span>
          {VARIACOES.map(([k, n]) => <button key={k} type="button" className="pz-ficha" onClick={() => variar(k)}>{n}</button>)}
        </div>
      </section>

      <section className="card col" style={{ gap: 14 }} aria-label="O que a proposta muda">
        <div className="pz-secao">
          <b>Cores</b>
          <div className="pz-paleta">
            <div className="pz-cor">
              <div className="amostra" style={{ background: d.cores.marca, color: sobre(d.cores.marca) }}>Botões</div>
              <div className="rot"><span className="small">Destaque</span><code>{d.cores.marca}</code></div>
            </div>
            <div className="pz-cor">
              <div className="amostra" style={{ background: d.cores.escura, color: "#F1F3F2" }}>Menu</div>
              <div className="rot"><span className="small">Menu e capa</span><code>{d.cores.escura}</code></div>
            </div>
          </div>
          {d.porque.cores && <p className="pz-porque">{d.porque.cores}</p>}
        </div>
        <div className="pz-secao">
          <b>Estilo</b>
          <div className="pz-escolhas">
            {(Object.keys(NOMES_ESTILO) as (keyof Estilo)[]).map((k) => d.estilo[k] && <span key={k} className="chip outline">{NOMES_ESTILO[k][d.estilo[k]] ?? d.estilo[k]}</span>)}
          </div>
          {d.porque.estilo && <p className="pz-porque">{d.porque.estilo}</p>}
        </div>
        <div className="pz-secao">
          <b>Textos</b>
          <p className="small muted">Dá para mexer antes de aplicar. A prévia mostra o que estiver aqui.</p>
          <div className="form">
            {TEXTOS.map(([k, rotulo, max]) => (
              <Field key={k} label={rotulo}>
                {max > 140
                  ? <textarea className="input" rows={k === "apresentacao" ? 6 : 3} maxLength={max} value={textos[k]} onChange={(e) => setTextos({ ...textos, [k]: e.target.value })} onBlur={guardarTextos} />
                  : <input className="input" maxLength={max} value={textos[k]} onChange={(e) => setTextos({ ...textos, [k]: e.target.value })} onBlur={guardarTextos} />}
              </Field>
            ))}
          </div>
          {avisosTexto.length > 0 && <ul className="pz-avisos small" style={{ color: "var(--warn)" }}>{avisosTexto.map((a) => <li key={a}>{a}</li>)}</ul>}
          {d.porque.textos && <p className="pz-porque">{d.porque.textos}</p>}
        </div>
        <div className="pz-secao">
          <b>Imagens</b>
          {imagens.length ? (
            <div className="pz-imgs">
              {imagens.map(([u, n, cls]) => <figure key={u} className={cls}><img src={u} alt="" /><figcaption>{n}</figcaption></figure>)}
            </div>
          ) : <p className="small muted">A proposta não usa nenhuma das imagens: fica o que já está na clínica.</p>}
          {d.porque.imagens && <p className="pz-porque">{d.porque.imagens}</p>}
        </div>
        {d.avisos.length > 0 && (
          <div className="pz-secao">
            <b>Avisos</b>
            <ul className="pz-avisos small">{d.avisos.map((a) => <li key={a}>{a}</li>)}</ul>
          </div>
        )}
      </section>
    </>
  );
}

/* ---------------------------------------------------------------- going back */
function Versoes({ versoes }: { versoes: PainelPersonalizar["versoes"] }) {
  const act = useAction();
  return (
    <section className="card col" style={{ gap: 6 }} aria-labelledby="pz-versoes">
      <h2 className="h3" id="pz-versoes">Versões</h2>
      <p className="small muted">Cada vez que você aplica uma proposta ou volta atrás, a aparência que estava no ar fica guardada aqui.</p>
      {versoes.length === 0 ? <p className="small muted" style={{ paddingTop: 6 }}>Ainda não tem nenhuma. A primeira aparece quando você aplicar uma proposta.</p> : (
        <div className="pz-versoes">
          {versoes.map((v) => (
            <div className="pz-versao" key={v.id}>
              <span className="quando">{dmHora(v.criado_em)}</span>
              <span className="grow small">{v.resumo}</span>
              <button type="button" className="btn sm" onClick={() => act(() => api.post(`/personalizar/versoes/${v.id}/restaurar`),
                "Pronto, voltou. A aparência de antes também ficou guardada aqui.")}><Undo2 size={14} aria-hidden /> Voltar para esta</button>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
