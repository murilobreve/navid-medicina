import { useState, type ReactNode } from "react";
import { Copy, MessageCircle } from "lucide-react";
import { Chip, Drawer, useData, useToast } from "./ui";
import {
  ETAPA_NOME, ETAPA_TOM, RISCO_COR, SITUACAO_NOME, SITUACAO_TOM, linkWhatsApp,
  type CatalogoOc, type EmpresasLista, type Etapa, type Orelha, type Situacao, type TipoRisco,
} from "../lib/oc";

/** The pieces every occupational screen shares: the chips of a worker's situation, of an exam's step and of the ASO's
 *  conclusion, the audiogram, the window with a message ready to send, the catalog and the companies' filter. */

export function SituacaoChip({ s }: { s: Situacao | null | undefined }) {
  if (!s) return null;
  return <Chip tone={SITUACAO_TOM[s]} dot={s === "vencido" || s === "pendente"}>{SITUACAO_NOME[s]}</Chip>;
}

/** The five steps a worker walks in the clinic, in order. */
const PASSOS: Etapa[] = ["recepcao", "triagem", "exames", "medico", "aso"];

/** Where an exam is: the five steps as a small track (the ones done, the one it is in now) and the step's name. What is
 *  outside the walk (a company's request to schedule, a no-show, a cancelled one) stays a plain chip. */
export function EtapaChip({ e }: { e: Etapa }) {
  if (e === "pedido" || e === "faltou" || e === "cancelado") return <Chip tone={ETAPA_TOM[e]}>{ETAPA_NOME[e]}</Chip>;
  const em = e === "entregue" ? PASSOS.length : PASSOS.indexOf(e);  // -1: scheduled, not arrived yet
  return (
    <span className={`etapa ${e === "entregue" ? "fim" : ""} ${e === "agendado" ? "espera" : ""}`}>
      <span className="etapa-trilho" aria-hidden>{PASSOS.map((p, i) => <i key={p} className={i < em ? "on" : i === em ? "agora" : ""} />)}</span>
      <span className="etapa-nome">{ETAPA_NOME[e]}</span>
    </span>
  );
}

export function ConclusaoChip({ c }: { c: "apto" | "inapto" | null | undefined }) {
  if (!c) return null;
  return <Chip tone={c === "apto" ? "ok" : "bad"}>{c === "apto" ? "Apto" : "Inapto"}</Chip>;
}

export function RiscoChip({ tipo, children }: { tipo: TipoRisco; children: ReactNode }) {
  return (
    <span className="chip" style={{ background: `color-mix(in srgb, ${RISCO_COR[tipo]} 13%, var(--surface))`, color: RISCO_COR[tipo] }}>
      <i className="d" />{children}
    </span>
  );
}

/** The occupational catalogs (types of exam, risks, aptitudes, the clinic's exam table...), fetched once per screen. */
export function useCatalogoOc() {
  return useData<CatalogoOc>("/oc/catalogo");
}

/** A select of the client companies (value "" = all, when `todas`). */
export function EmpresaSelect({ value, onChange, todas, rotulo = "Empresa", id }: { value: string; onChange: (v: string) => void; todas?: boolean; rotulo?: string; id?: string }) {
  const { data } = useData<EmpresasLista>("/oc/empresas");
  return (
    <select className="input" id={id} aria-label={rotulo} value={value} onChange={(e) => onChange(e.target.value)} style={{ width: "auto", minWidth: 200 }}>
      {todas ? <option value="">Todas as empresas</option> : <option value="" disabled>Escolha a empresa</option>}
      {(data?.empresas ?? []).map((e) => <option key={e.id} value={String(e.id)}>{e.nome}</option>)}
    </select>
  );
}

/** A row of tabs (the app's toggle-row), with the arrows walking them as everywhere else in Navid. */
export function Abas<K extends string>({ abas, aba, setAba, rotulo }: { abas: readonly (readonly [K, string, number?])[]; aba: K; setAba: (k: K) => void; rotulo: string }) {
  return (
    <div className="toggle-row" role="tablist" aria-label={rotulo}>
      {abas.map(([k, l, n]) => (
        <button key={k} type="button" role="tab" aria-selected={aba === k} tabIndex={aba === k ? 0 : -1} className={`opt ${aba === k ? "on" : ""}`}
          onClick={() => setAba(k)}>{l}{n ? <span className="n">{n}</span> : null}</button>
      ))}
    </div>
  );
}

/** A message the server prepared (a convocation, an invoice, an invite): copy it or open it in WhatsApp. */
/** A message ready to send. `onEnviado`: called when the person copies it or opens it in WhatsApp (what counts as sent,
 *  e.g. to record a convocation only then). */
export function MensagemPronta({ titulo, mensagem, telefone, whatsapp, onClose, onEnviado }: {
  titulo: string; mensagem: string; telefone?: string | null; whatsapp?: string | null; onClose: () => void; onEnviado?: () => void;
}) {
  const toast = useToast();
  const zap = whatsapp ?? (telefone ? linkWhatsApp(telefone, mensagem) : null);
  return (
    <Drawer centro pequeno title={titulo} onClose={onClose} footer={<>
      <button type="button" className="btn ghost" onClick={onClose}>Fechar</button>
      <button type="button" className="btn" onClick={() => { void navigator.clipboard?.writeText(mensagem).then(() => toast("Mensagem copiada.")); onEnviado?.(); }}><Copy size={16} />Copiar</button>
      {zap && <a className="btn primary" href={zap} target="_blank" rel="noopener noreferrer" onClick={() => onEnviado?.()}><MessageCircle size={16} />Abrir no WhatsApp</a>}
    </>}>
      <pre className="small" style={{ whiteSpace: "pre-wrap", font: "inherit", margin: 0, background: "var(--surface-2)", padding: 14, borderRadius: 8 }}>{mensagem}</pre>
      {!zap && <p className="tiny muted" style={{ marginTop: 10 }}>Sem celular cadastrado: copie e mande pelo canal que preferir.</p>}
    </Drawer>
  );
}

/** A label and a value, in the ficha's grid of facts. */
export function Dado({ rotulo, children }: { rotulo: string; children: ReactNode }) {
  return (
    <div className="col" style={{ gap: 2, minWidth: 0 }}>
      <span className="tiny muted">{rotulo}</span>
      <span className="small" style={{ overflowWrap: "anywhere" }}>{children || <span className="faint">—</span>}</span>
    </div>
  );
}

const FREQS = [250, 500, 1000, 2000, 3000, 4000, 6000, 8000];
const OSSEA = [500, 1000, 2000, 3000, 4000];

/** One ear's audiogram: frequencies across (250 to 8000 Hz), hearing level down (-10 to 120 dB(NA)), the band up to 25 dB
 *  shaded. Right ear red circles, left ear blue crosses; bone conduction < and > (NR-7, Anexo II). `referencia`: the
 *  reference exam's air thresholds, in a dashed grey line, to see the change. */
export function Audiograma({ orelha, lado, referencia, titulo }: { orelha: Orelha | undefined; lado: "od" | "oe"; referencia?: Orelha; titulo?: string }) {
  const w = 340, h = 270, esq = 38, topo = 24, dir = 12, base = 22;
  const lw = w - esq - dir, lh = h - topo - base;
  const x = (f: number) => esq + lw * (Math.log2(f / 250) / Math.log2(8000 / 250));
  const y = (db: number) => topo + lh * ((db + 10) / 130);
  const cor = lado === "od" ? "#C62828" : "#1E5BB8";
  const pts = (o: Orelha | undefined, via: "aerea" | "ossea", fs: number[]) => fs
    .map((f) => [f, o?.[via]?.[String(f)]] as const)
    .filter(([, v]) => v !== undefined && v !== null && !Number.isNaN(Number(v)))
    .map(([f, v]) => [x(f), y(Number(v))] as const);
  const aerea = pts(orelha, "aerea", FREQS);
  const ref = referencia ? pts(referencia, "aerea", FREQS) : [];
  const ossea = pts(orelha, "ossea", OSSEA);
  const nome = titulo ?? (lado === "od" ? "Orelha direita" : "Orelha esquerda");
  return (
    <figure style={{ margin: 0 }}>
      <figcaption className="small" style={{ fontWeight: 600, color: cor, marginBottom: 4 }}>{nome}</figcaption>
      <svg viewBox={`0 0 ${w} ${h}`} width="100%" role="img" aria-label={`Audiograma, ${nome.toLowerCase()}`} style={{ font: "10px var(--font-body)", maxWidth: 420 }}>
        <rect x={esq} y={y(-10)} width={lw} height={y(25) - y(-10)} fill="color-mix(in srgb, var(--ok) 10%, transparent)" />
        {Array.from({ length: 14 }, (_, i) => -10 + i * 10).map((db) => (
          <g key={db}>
            <line x1={esq} x2={esq + lw} y1={y(db)} y2={y(db)} stroke="var(--line)" strokeWidth={db === 25 ? 1.2 : 0.6} />
            <text x={esq - 4} y={y(db) + 3} textAnchor="end" fill="var(--muted)">{db}</text>
          </g>
        ))}
        {FREQS.map((f) => (
          <g key={f}>
            <line x1={x(f)} x2={x(f)} y1={topo} y2={topo + lh} stroke="var(--line)" strokeWidth={0.6} />
            <text x={x(f)} y={topo - 8} textAnchor="middle" fill="var(--muted)">{f >= 1000 ? `${f / 1000}k` : f}</text>
          </g>
        ))}
        {ref.length > 1 && <polyline fill="none" stroke="var(--faint)" strokeDasharray="4 3" strokeWidth={1.4} points={ref.map(([a, b]) => `${a},${b}`).join(" ")} />}
        {aerea.length > 1 && <polyline fill="none" stroke={cor} strokeWidth={1.7} strokeDasharray={lado === "oe" ? "5 3" : undefined}
          points={aerea.map(([a, b]) => `${a},${b}`).join(" ")} />}
        {aerea.map(([a, b], i) => lado === "od"
          ? <circle key={i} cx={a} cy={b} r={4.6} fill="var(--surface)" stroke={cor} strokeWidth={1.7} />
          : <path key={i} d={`M${a - 4},${b - 4}L${a + 4},${b + 4}M${a + 4},${b - 4}L${a - 4},${b + 4}`} stroke={cor} strokeWidth={1.9} />)}
        {ossea.map(([a, b], i) => (
          <text key={i} x={a + (lado === "od" ? -9 : 9)} y={b + 4} textAnchor="middle" fill={cor} style={{ font: "bold 13px var(--font-body)" }}>{lado === "od" ? "<" : ">"}</text>
        ))}
        <text x={esq} y={h - 5} fill="var(--muted)">Hz · dB(NA)</text>
      </svg>
    </figure>
  );
}

/** A small "copiar" for an invite or a link, inside a form. */
export function Copiar({ texto, rotulo = "Copiar" }: { texto: string; rotulo?: string }) {
  const toast = useToast();
  const [ok, setOk] = useState(false);
  return (
    <button type="button" className="btn sm" onClick={() => { void navigator.clipboard?.writeText(texto).then(() => { setOk(true); toast("Copiado."); }); }}>
      <Copy size={14} />{ok ? "Copiado" : rotulo}
    </button>
  );
}
