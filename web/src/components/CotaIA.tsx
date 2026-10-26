/** The AI requests of each feature: the line every AI feature shows (the free requests left and the ones bought), and
 *  buying more by Pix (the team confirms it in the admin area). Data from GET /api/ia/cotas (app/creditos.py). */
import { useEffect, useReducer, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Sparkles } from "lucide-react";
import { useAcesso } from "../App";
import { api } from "../lib/api";
import { dmHora, money } from "../lib/format";
import { pixCode } from "../lib/pix";
import { changed, Drawer, useToast } from "./ui";
import { linkWhatsapp } from "./WhatsApp";
import type { CotaRecurso, CotasIA } from "../lib/types";
import "../creditos.css";

/* ---------------------------------------------------------------- one fetch for the whole screen */
// Every CotaIA on the screen reads the same answer; it is asked again after any save (diva:changed) and each time a
// screen with one opens, so a purchase confirmed meanwhile shows up.
let dados: CotasIA | null = null;
let erro: string | null = null;
let pedindo = false;
let denovo = false;
const ouvintes = new Set<() => void>();

function buscar() {
  if (pedindo) { denovo = true; return; }
  pedindo = true;
  api.get<CotasIA>("/ia/cotas").then((d) => { dados = d; erro = null; }, (e: Error) => { erro = e.message; }).finally(() => {
    pedindo = false;
    ouvintes.forEach((f) => f());
    if (denovo) { denovo = false; buscar(); }
  });
}

function inscrever(f: () => void) {
  if (ouvintes.size === 0) {
    window.addEventListener("diva:changed", buscar);
    window.addEventListener("navid:ia-usada", buscar);  // lib/api.ts: an AI request went through
    buscar();
  }
  ouvintes.add(f);
  return () => {
    ouvintes.delete(f);
    if (ouvintes.size === 0) { window.removeEventListener("diva:changed", buscar); window.removeEventListener("navid:ia-usada", buscar); }
  };
}

/** Every feature's requests, shared by the whole screen. A member of the team never sees them (nor buys them): nothing
 *  is asked for them (app/equipe.py answers 403), and the lines stay hidden. */
export function useCotasIA() {
  const master = useAcesso().master;
  const [, atualizar] = useReducer((x: number) => x + 1, 0);
  useEffect(() => (master ? inscrever(atualizar) : undefined), [master]);
  return master ? { data: dados, error: dados ? null : erro, reload: buscar } : { data: null, error: null, reload: () => {} };
}

/** One feature's requests (null while loading): a button stays off when `restantes` is 0. */
export function useCotaIA(recurso: string): CotaRecurso | null {
  return useCotasIA().data?.recursos[recurso] ?? null;
}

/* ---------------------------------------------------------------- who opens the purchase */
// A 402 for a feature with no requests left (lib/api.ts) or abrirCompraIA() sends "navid:comprar-ia"; the CotaIA of that
// feature on the screen opens the purchase, else any other one (or Configurações, Uso da IA).
type Abridor = { recurso: string; abrir: (r: string) => void };
const abridores: Abridor[] = [];
window.addEventListener("navid:comprar-ia", (e) => {
  const r = (e as CustomEvent<string>).detail;
  if (typeof r !== "string") return;
  if (ouvintes.size) buscar();  // the screen thought there were requests left: the counts catch up and the buttons turn off
  const lista = [...abridores].reverse();
  (lista.find((a) => a.recurso === r) ?? lista.find((a) => a.recurso === "*") ?? lista[0])?.abrir(r);
});

export function abrirCompraIA(recurso: string) {
  window.dispatchEvent(new CustomEvent("navid:comprar-ia", { detail: recurso }));
}

/** The feature whose purchase is open here (null: closed). `recurso` "*": any feature (the Pedidos de IA page). */
export function useCompraIA(recurso: string) {
  const master = useAcesso().master;
  const [aberto, setAberto] = useState<string | null>(null);
  useEffect(() => {
    if (!master) return;  // the server's message says who buys more
    const a = { recurso, abrir: setAberto };
    abridores.push(a);
    return () => { abridores.splice(abridores.indexOf(a), 1); };
  }, [recurso, master]);
  const janela = aberto ? <CompraIA recurso={aberto} fechar={() => setAberto(null)} /> : null;
  return { abrir: setAberto, janela };
}

/* ---------------------------------------------------------------- words */
const reais = (v: number) => money(v, true);
export const nPedidos = (n: number) => (n === 1 ? "1 pedido" : `${n.toLocaleString("pt-BR")} pedidos`);
/** The word for the requests beyond the free ones: "comprados", or "extras" when all of them came from Navid's team. */
const extras = (c: CotaRecurso) => {
  const doTime = c.comprados === 0 && c.dados > 0;
  return c.creditos === 1 ? (doTime ? "extra" : "comprado") : (doTime ? "extras" : "comprados");
};

/** "Você tem 7 de 10 pedidos grátis de IA para o site este mês, mais 12 comprados." */
export function textoCotaIA(c: CotaRecurso): string {
  const mes = c.periodo === "mes";
  if (c.restantes <= 0) {
    if (c.gratis === 0) return `Os pedidos de IA ${c.para} acabaram.`;
    return mes ? "Os pedidos grátis deste mês acabaram." : `Os pedidos grátis de IA ${c.para} acabaram.`;
  }
  if (c.restantes_gratis > 0) {
    const quando = mes ? " este mês" : c.restantes_gratis === 1 ? ", que não vence" : ", que não vencem";
    return `Você tem ${c.restantes_gratis} de ${nPedidos(c.gratis)} grátis de IA ${c.para}${quando}${c.creditos ? `, mais ${c.creditos.toLocaleString("pt-BR")} ${extras(c)}` : ""}.`;
  }
  const tem = `Você tem ${nPedidos(c.creditos)} ${extras(c)} de IA ${c.para}.`;
  if (c.gratis === 0) return tem;
  return `${mes ? "Os grátis deste mês acabaram." : "Os grátis acabaram."} ${tem}`;
}

/* ---------------------------------------------------------------- the line */
/** The line an AI feature shows next to its button. Nothing while the AI is off on the server. */
export function CotaIA({ recurso, compacto }: { recurso: string; compacto?: boolean }) {
  const { data } = useCotasIA();
  const { abrir, janela } = useCompraIA(recurso);
  const c = data?.recursos[recurso];
  if (!data?.ia || !c) return null;
  const acabou = c.restantes <= 0;
  const p = c.compra_pendente;
  return (
    <div className={`cota-ia${acabou ? " acabou" : ""}${compacto ? " compacto" : ""}`} aria-live="polite">
      {!compacto && <Sparkles size={15} aria-hidden className="cota-ia-i" />}
      <span className="cota-ia-t">
        {acabou && !compacto ? <b>{textoCotaIA(c)}</b> : textoCotaIA(c)}
        {acabou && !p && !compacto && <> {data.compra === false ? (c.periodo === "mes" ? "Eles voltam no dia 1º." : "Para liberar mais, fale com a equipe do Navid.")
          : c.periodo === "mes" ? "Eles voltam no dia 1º. Para usar antes, compre mais." : "Para continuar, compre mais."}</>}
        {p && <span className="cota-ia-espera"> Compra de {nPedidos(p.qtd)} esperando confirmação.</span>}
      </span>
      {data.compra === false && !p ? null : acabou && !p && !compacto
        ? <button type="button" className="btn sm primary" onClick={() => abrir(recurso)}>Comprar mais pedidos</button>
        : <button type="button" className="linkish cota-ia-link" onClick={() => abrir(recurso)}>{p ? "Ver a compra" : "Comprar mais pedidos"}</button>}
      {janela}
    </div>
  );
}

/* ---------------------------------------------------------------- buying */
/** The purchase of one feature's requests: the package, Navid's Pix (QR code and "copia e cola") and "Já paguei".
 *  Then it waits for the team. In a portal: a line inside a blurred bar or a label would trap the window. */
export function CompraIA({ recurso, fechar }: { recurso: string; fechar: () => void }) {
  const { data } = useCotasIA();  // before any return: the hooks run in the same order every time
  const c = data?.recursos[recurso];
  // a click in the window is not a click on what holds the line it opened from (keys still reach the Drawer's Escape)
  const parar = (e: { stopPropagation: () => void }) => e.stopPropagation();
  if (data?.compra === false) return createPortal(
    <div style={{ display: "contents" }} onClick={parar}>
      <Drawer title={c ? `Uso da IA: ${c.nome}` : "Uso da IA"} onClose={fechar}>
        {c && <p className="small">{textoCotaIA(c)}</p>}
        <p className="small muted">Na fase de testes não há compra de pedidos. {c && c.restantes <= 0 && c.periodo === "mes" ? "Os grátis voltam no dia 1º. " : ""}
          Se precisar de mais, fale com a equipe do Navid.</p>
        {c && <Saldo c={c} compra={false} />}
      </Drawer>
    </div>, document.body);
  return createPortal(
    <div style={{ display: "contents" }} onClick={parar}>
      {data && c ? <Compra d={data} c={c} fechar={fechar} />
        : <Drawer title="Comprar pedidos de IA" onClose={fechar}><p className="small muted">Carregando os pedidos de IA.</p></Drawer>}
    </div>,
    document.body,
  );
}

function Compra({ d, c, fechar }: { d: CotasIA; c: CotaRecurso; fechar: () => void }) {
  const toast = useToast();
  const [qtd, setQtd] = useState(c.pacotes[Math.min(1, c.pacotes.length - 1)]?.qtd ?? 0);
  const [qr, setQr] = useState("");
  const [copiado, setCopiado] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [avisada, setAvisada] = useState<CotaRecurso["compra_pendente"]>(null);  // the answer to "Já paguei", before the counts come back
  useEffect(() => { if (c.compra_pendente) setAvisada(null); }, [c.compra_pendente]);  // the counts caught up: theirs from now on
  const pacote = c.pacotes.find((x) => x.qtd === qtd) ?? c.pacotes[0];
  // the consultório and the feature in the Pix identifier (the plan's starts with NAVID), so the team knows what it pays
  const txid = `IA${c.recurso.slice(0, 4)}${d.slug}`.replace(/[^a-z0-9]/gi, "").toUpperCase().slice(0, 25);
  const code = d.pix && pacote && !c.compra_pendente && !avisada ? pixCode({ ...d.pix, valor: pacote.preco, txid }) : "";
  useEffect(() => {
    if (!code) { setQr(""); return; }
    let vivo = true;
    // the QR library loads only here, not with the rest of the app
    import("qrcode").then((m) => m.default.toDataURL(code, { margin: 1, width: 360, color: { dark: "#0A101B", light: "#FFFFFF" } }))
      .then((u) => { if (vivo) setQr(u); }, () => { if (vivo) setQr(""); });
    return () => { vivo = false; };
  }, [code]);
  const copiar = async () => {
    try { await navigator.clipboard.writeText(code); setCopiado(true); window.setTimeout(() => setCopiado(false), 2500); }
    catch { const el = document.getElementById("pix-ia"); if (el) { const r = document.createRange(); r.selectNodeContents(el); getSelection()?.removeAllRanges(); getSelection()?.addRange(r); } }
  };
  const paguei = async () => {
    if (!pacote) return;
    setBusy(true); setErr(null);
    try {
      const r = await api.post<{ cota: CotaRecurso }>("/ia/compras", { recurso: c.recurso, qtd: pacote.qtd, valor: pacote.preco });
      setAvisada(r.cota.compra_pendente);
      toast("Pronto. A equipe confirma em até 1 dia útil.");
      changed();
    } catch (e) {
      setErr((e as Error).message);
      buscar();  // a purchase already waiting, or a package that changed: the window shows what holds now
    } finally { setBusy(false); }
  };
  const zap = d.suporte ? linkWhatsapp(d.suporte, `Oi, equipe do Navid. Quero comprar ${nPedidos(pacote?.qtd ?? 0)} de IA ${c.para} da clínica ${d.slug}.`) : "";
  const falar = zap ? <a className="btn" href={zap} target="_blank" rel="noreferrer">Fale com a equipe</a> : null;
  const p = c.compra_pendente ?? avisada;

  if (p) return (
    <Drawer title="Comprar pedidos de IA" sub={`Pedidos de IA ${c.para}.`} onClose={fechar}
      footer={<>{falar}<button type="button" className="btn primary" onClick={fechar}>Fechar</button></>}>
      <div className="plano-espera" role="status">
        <b>Compra de {nPedidos(p.qtd)} esperando confirmação.</b>
        <span>Você avisou o pagamento de {reais(p.valor)} em {dmHora(p.informado_em)}. A equipe confirma em até 1 dia útil.
          Assim que confirmar, os pedidos já podem ser usados.</span>
      </div>
      <Saldo c={c} />
    </Drawer>
  );

  return (
    <Drawer title="Comprar pedidos de IA" sub={`Pedidos de IA ${c.para}. Os comprados não vencem e só são usados depois dos grátis.`} onClose={fechar}
      footer={<>{falar}<button type="button" className="btn primary" disabled={busy || !pacote} onClick={paguei}>{busy ? "Avisando" : "Já paguei"}</button></>}>
      <Saldo c={c} />
      <div className="ia-pacotes" role="radiogroup" aria-label="Quantos pedidos comprar">
        {c.pacotes.map((x) => (
          <button key={x.qtd} type="button" role="radio" aria-checked={x.qtd === pacote?.qtd} className={`ia-pacote ${x.qtd === pacote?.qtd ? "on" : ""}`}
            onClick={() => setQtd(x.qtd)}>
            <b className="num">{x.qtd}</b><span>{x.qtd === 1 ? "pedido" : "pedidos"}</span><span className="num ia-pacote-preco">{reais(x.preco)}</span>
          </button>
        ))}
      </div>
      {pacote && (
        <div className="plano-total"><span className="muted">{nPedidos(pacote.qtd)} de IA {c.para}</span><b className="num">{reais(pacote.preco)}</b></div>
      )}
      {d.pix ? (
        <div className="pix-box">
          {qr ? <img src={qr} alt="QR code do Pix do Navid" /> : <div className="pix-qr-espera" aria-hidden />}
          <div className="col" style={{ gap: 8, minWidth: 0 }}>
            <b>Pix copia e cola</b>
            <div className="code" id="pix-ia">{code}</div>
            <div><button type="button" className="btn sm" onClick={copiar}>{copiado ? "Código copiado" : "Copiar código"}</button></div>
            <span className="tiny muted">Vai para {d.pix.nome}, chave {d.pix.chave}.</span>
          </div>
        </div>
      ) : (
        <p className="note brand small">O pagamento é combinado com a equipe do Navid, que passa os dados do Pix. Depois de pagar, avise aqui.</p>
      )}
      <p className="small muted">Depois de pagar, toque em Já paguei. A equipe confere e libera os pedidos em até 1 dia útil.</p>
      {err && <p className="note small" role="alert" style={{ background: "var(--bad-soft)", borderColor: "transparent", color: "var(--bad)" }}>{err}</p>}
    </Drawer>
  );
}

/** Where the feature stands, inside the purchase. Without purchases (the test phase), only the extras the team gave. */
function Saldo({ c, compra = true }: { c: CotaRecurso; compra?: boolean }): ReactNode {
  return (
    <dl className="mini-facts ia-saldo">
      <div><dt>{c.periodo === "mes" ? "Grátis que restam este mês" : "Grátis que restam"}</dt><dd className="num">{c.restantes_gratis} de {c.gratis}</dd></div>
      {(compra || c.creditos > 0) && <div><dt>{c.comprados === 0 && c.dados > 0 ? "Extras para usar" : "Comprados para usar"}</dt><dd className="num">{c.creditos.toLocaleString("pt-BR")}</dd></div>}
    </dl>
  );
}
