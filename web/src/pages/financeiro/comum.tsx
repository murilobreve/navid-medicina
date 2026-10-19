/** What the Financeiro tabs share: the period (day, week, month) kept in the address, the charge's actions, the
 *  "Recebi" panel, the bars of where the money comes from and goes, and the receipt of a payment. */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, MoreHorizontal, Paperclip, X } from "lucide-react";
import { useApp } from "../../App";
import { api } from "../../lib/api";
import { DIAS, dm, isoDate, money, monthName, parse } from "../../lib/format";
import { useLocation } from "../../lib/router";
import { Drawer, Field, useAction, useToast } from "../../components/ui";
import { linkWhatsapp, numeroWhatsapp } from "../../components/WhatsApp";
import { Icone } from "../../components/Desenhos";
import type { Charge, Devedor, FormaPg, LinhaCobranca, Periodo } from "../../lib/types";
import "./financeiro.css";

/* ---------------------------------------------------------------- numbers and days */
/** "1.234,56", "8.000", "1234.56" and "150" all read as numbers; NaN for anything else. */
export function numero(s: string): number {
  const t = s.trim().replace(/^R\$\s*/, "");
  if (t.includes(",")) return Number(t.replace(/\./g, "").replace(",", ".") || "NaN");
  return Number((/^-?\d{1,3}(\.\d{3})+$/.test(t) ? t.replace(/\./g, "") : t) || "NaN");  // a dot every three digits is thousands
}
export const reais = (v: number) => money(v, Math.round(v * 100) % 100 !== 0);
export const somaDias = (d: string, n: number) => { const x = parse(d); x.setDate(x.getDate() + n); return isoDate(x); };
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/** "14 de outubro", with the year when it is not this year's. */
export function diaLongo(d: string, hoje: string): string {
  const x = parse(d);
  return `${x.getDate()} de ${monthName(x.getMonth())}${d.slice(0, 4) !== hoje.slice(0, 4) ? ` de ${d.slice(0, 4)}` : ""}`;
}
/** "Hoje", "Ontem", "Amanhã" or "qui., 15/10". */
export function diaCurto(d: string, hoje: string): string {
  if (d === hoje) return "Hoje";
  if (d === somaDias(hoje, -1)) return "Ontem";
  if (d === somaDias(hoje, 1)) return "Amanhã";
  return `${DIAS[parse(d).getDay()].slice(0, 3)}, ${dm(d)}`;
}

/* ---------------------------------------------------------------- the period */
export const PERIODOS: [Periodo, string][] = [["dia", "Dia"], ["semana", "Semana"], ["mes", "Mês"]];

/** The first and last day of the day, week (Monday to Sunday) or month that has `d`. */
export function intervalo(p: Periodo, d: string): [string, string] {
  if (p === "dia") return [d, d];
  const x = parse(d);
  if (p === "semana") { const seg = somaDias(d, -((x.getDay() + 6) % 7)); return [seg, somaDias(seg, 6)]; }
  return [`${d.slice(0, 8)}01`, isoDate(new Date(x.getFullYear(), x.getMonth() + 1, 0))];
}
function mover(p: Periodo, d: string, n: number): string {
  if (p === "dia") return somaDias(d, n);
  if (p === "semana") return somaDias(intervalo("semana", d)[0], 7 * n);
  const x = parse(`${d.slice(0, 8)}01`);
  return isoDate(new Date(x.getFullYear(), x.getMonth() + n, 1));
}
/** "Quarta, 14 de outubro", "12 a 18 de outubro", "28 de setembro a 4 de outubro", "Outubro de 2026". */
export function rotuloPeriodo(p: Periodo, de: string, ate: string, hoje: string): string {
  if (p === "dia") return `${cap(DIAS[parse(de).getDay()])}, ${diaLongo(de, hoje)}`;
  if (p === "mes") return `${cap(monthName(parse(de).getMonth()))} de ${de.slice(0, 4)}`;
  const a = parse(de), b = parse(ate);
  const ano = ate.slice(0, 4) !== hoje.slice(0, 4) || de.slice(0, 4) !== ate.slice(0, 4) ? ` de ${ate.slice(0, 4)}` : "";
  if (a.getMonth() === b.getMonth()) return `${a.getDate()} a ${b.getDate()} de ${monthName(b.getMonth())}${ano}`;
  return `${a.getDate()} de ${monthName(a.getMonth())}${de.slice(0, 4) !== ate.slice(0, 4) ? ` de ${de.slice(0, 4)}` : ""} a ${b.getDate()} de ${monthName(b.getMonth())}${ano}`;
}
/** The overview's title: "Financeiro de outubro", "Financeiro da semana", "Financeiro de hoje"... */
export function tituloFinanceiro(p: Periodo, de: string, hoje: string): string {
  if (p === "mes") return `Financeiro de ${monthName(parse(de).getMonth())}${de.slice(0, 4) !== hoje.slice(0, 4) ? ` de ${de.slice(0, 4)}` : ""}`;
  if (p === "semana") return "Financeiro da semana";
  if (de === hoje) return "Financeiro de hoje";
  if (de === somaDias(hoje, -1)) return "Financeiro de ontem";
  return `Financeiro de ${diaLongo(de, hoje)}`;
}

/** The period chosen, from the address (&periodo=dia|semana|mes&data=YYYY-MM-DD): a link opens it, Back goes back. */
export function usePeriodo(hoje: string) {
  const loc = useLocation();
  const pedido = loc.params.get("periodo");
  const periodo: Periodo = pedido === "dia" || pedido === "semana" ? pedido : "mes";
  const bruto = loc.params.get("data") ?? "";
  const data = /^\d{4}-\d{2}-\d{2}$/.test(bruto) && !Number.isNaN(parse(bruto).getTime()) ? isoDate(parse(bruto)) : hoje;
  const [de, ate] = intervalo(periodo, data);
  const ir = (p: Periodo, d: string) => {
    const q = new URLSearchParams(loc.search);
    if (p === "mes") q.delete("periodo"); else q.set("periodo", p);
    if (d === hoje) q.delete("data"); else q.set("data", d);
    const s = q.toString();
    history.pushState(null, "", `${loc.path}${s ? `?${s}` : ""}`);  // a new entry, so Back returns to the period before
    window.dispatchEvent(new Event("diva:nav"));
  };
  return { periodo, data, de, ate, ir, atual: de <= hoje && hoje <= ate, hoje };
}
export type PeriodoEscolhido = ReturnType<typeof usePeriodo>;

export function SeletorPeriodo({ per }: { per: PeriodoEscolhido }) {
  const { periodo, data, de, ate, ir, atual, hoje } = per;
  const nomes = { dia: ["Dia anterior", "Próximo dia", "Hoje"], semana: ["Semana anterior", "Próxima semana", "Esta semana"], mes: ["Mês anterior", "Próximo mês", "Este mês"] }[periodo];
  return (
    <div className="fin-periodo">
      <div className="toggle-row" role="group" aria-label="Período">
        {PERIODOS.map(([k, l]) => (
          <button key={k} type="button" aria-pressed={periodo === k} className={`opt ${periodo === k ? "on" : ""}`} onClick={() => ir(k, atual ? hoje : data)}>{l}</button>
        ))}
      </div>
      <div className="fin-nav">
        <button type="button" className="icon-btn" aria-label={nomes[0]} onClick={() => ir(periodo, mover(periodo, data, -1))}><ChevronLeft size={18} /></button>
        <b aria-live="polite">{rotuloPeriodo(periodo, de, ate, hoje)}</b>
        <button type="button" className="icon-btn" aria-label={nomes[1]} onClick={() => ir(periodo, mover(periodo, data, 1))}><ChevronRight size={18} /></button>
        {!atual && <button type="button" className="btn sm ghost" onClick={() => ir(periodo, hoje)}>{nomes[2]}</button>}
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- a small menu of less frequent actions */
export function Menu({ rotulo, itens }: { rotulo: string; itens: { texto: string; perigo?: boolean; fazer: () => void }[] }) {
  const [pos, setPos] = useState<{ top?: number; bottom?: number; right: number } | null>(null);
  const botao = useRef<HTMLButtonElement>(null);
  const lista = useRef<HTMLDivElement>(null);
  const aberto = !!pos;
  /** Beside the button: below it, or above when the window (or the phone's tab bar) comes first; null once the button
   *  left the window. */
  const lugar = () => {
    const r = botao.current?.getBoundingClientRect();
    if (!r || r.bottom < 0 || r.top > window.innerHeight) return null;
    const alto = itens.length * 38 + 12;
    const right = Math.max(8, window.innerWidth - r.right);
    const chao = window.innerHeight - (document.querySelector<HTMLElement>(".bottom-nav")?.offsetHeight ?? 0);
    return r.bottom + 4 + alto <= chao ? { top: r.bottom + 4, right } : { bottom: Math.max(8, window.innerHeight - r.top + 4), right };
  };
  useEffect(() => {
    if (!aberto) return;
    lista.current?.querySelector("button")?.focus({ preventScroll: true });
    const fora = (e: MouseEvent) => { if (!lista.current?.contains(e.target as Node) && !botao.current?.contains(e.target as Node)) setPos(null); };
    const tecla = (e: KeyboardEvent) => { if (e.key === "Escape") { setPos(null); botao.current?.focus(); } };
    // a scroll right after the click (the page bringing the button into view, a trackpad's momentum) must not close
    // it: the menu follows its button instead
    const seguir = () => setPos(lugar());
    document.addEventListener("mousedown", fora);
    document.addEventListener("keydown", tecla);
    window.addEventListener("scroll", seguir, true);
    window.addEventListener("resize", seguir);
    return () => {
      document.removeEventListener("mousedown", fora);
      document.removeEventListener("keydown", tecla);
      window.removeEventListener("scroll", seguir, true);
      window.removeEventListener("resize", seguir);
    };
  }, [aberto]);  // eslint-disable-line react-hooks/exhaustive-deps
  const abrir = () => setPos(pos ? null : lugar());
  if (!itens.length) return null;
  return (
    <>
      <button ref={botao} type="button" className="icon-btn" aria-label={rotulo} aria-haspopup="menu" aria-expanded={!!pos} onClick={abrir}><MoreHorizontal size={17} /></button>
      {pos && (
        <div ref={lista} className="fin-menu" role="menu" style={pos}>
          {itens.map((i) => <button key={i.texto} type="button" role="menuitem" className={i.perigo ? "perigo" : ""} onClick={() => { setPos(null); i.fazer(); }}>{i.texto}</button>)}
        </div>
      )}
    </>
  );
}

/* ---------------------------------------------------------------- a choice among a few options */
/** Buttons in a named group. Never inside a <label>: it would name only the first button, with all the text. */
export function Opcoes<T extends string>({ rotulo, opcoes, value, onChange }: { rotulo: string; opcoes: readonly (readonly [T, string])[]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="field">
      <span aria-hidden>{rotulo}</span>
      <div className="toggle-row wrap" role="radiogroup" aria-label={rotulo}>
        {opcoes.map(([k, l]) => <button key={k} type="button" role="radio" aria-checked={value === k} className={`opt ${value === k ? "on" : ""}`} onClick={() => onChange(k)}>{l}</button>)}
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- receiving a payment */
export const FORMAS: [FormaPg, string][] = [["pix", "Pix"], ["dinheiro", "Dinheiro"], ["debito", "Débito"], ["credito", "Crédito"], ["transferencia", "Transferência"], ["link", "Link de pagamento"]];
export const nomeForma = (f?: string) => ({ pix: "Pix", dinheiro: "dinheiro", debito: "débito", credito: "crédito", transferencia: "transferência", link: "link de pagamento", convenio: "convênio" } as Record<string, string>)[f ?? ""] ?? "";

type Cobravel = Pick<Charge, "id" | "descricao" | "valor" | "vencimento" | "convenio_id"> & { nome?: string; sem_convenio?: boolean };

type RespostaCobrar = Charge & { cobranca?: { automatico: boolean; texto: string; telefone: string } };

/** "Cobrar via Pix": Navid's WhatsApp sends it by itself when it can (whatsapp.py); otherwise the psychologist's own
 *  WhatsApp opens with the message. The tab is opened on the click itself: one opened after the answer is blocked. */
export async function cobrarPix(act: ReturnType<typeof useAction>, toast: ReturnType<typeof useToast>, c: Pick<Charge, "id">, primeiro: string) {
  const aba = window.open("", "_blank");
  const r = await act(() => api.post<RespostaCobrar>(`/charges/${c.id}/cobrar`, { manual: true }));
  const cb = r?.cobranca;
  if (!r || !cb || cb.automatico || !numeroWhatsapp(cb.telefone)) {
    aba?.close();
    if (r) toast(cb?.automatico ? `Cobrança enviada pelo WhatsApp para ${primeiro}.` : `Cobrança registrada. Falta o WhatsApp de ${primeiro} no cadastro para enviar.`);
    return;
  }
  if (aba) aba.location.href = linkWhatsapp(cb.telefone, cb.texto);
  else window.location.href = linkWhatsapp(cb.telefone, cb.texto);
  toast(`Mensagem de cobrança pronta no seu WhatsApp para ${primeiro}.`);
}

/** A plan's session that did not happen (missed, called off too late) charged to the patient: a private charge with
 *  the patient's price and the Pix. */
export function cobrarDoPaciente(act: ReturnType<typeof useAction>, c: Cobravel) {
  const quem = c.nome ? ` para ${c.nome}` : " para o paciente";
  if (window.confirm(`Passar a cobrança “${c.descricao}”${quem}? O convênio não paga sessão que não aconteceu. Ela vira uma cobrança particular, com o valor do paciente e o Pix.`))
    act(() => api.post(`/charges/${c.id}/particular`, {}), "A cobrança passou para o paciente.");
}

/** "Recebi": how it was paid (the plan's sessions: what it refused, the glosa) and when. */
export function ReceberDrawer({ c, onClose }: { c: Cobravel; onClose: () => void }) {
  const { ov } = useApp();
  const act = useAction();
  const hoje = ov?.agora.slice(0, 10) ?? "";
  const conv = !!c.convenio_id;
  const [forma, setForma] = useState<FormaPg>(conv ? "convenio" : "pix");
  const [quando, setQuando] = useState(hoje);
  const [glosa, setGlosa] = useState("");
  const [motivo, setMotivo] = useState("");
  const g = glosa.trim() ? numero(glosa) : 0;
  const erro = Number.isNaN(g) || g < 0 ? "A glosa precisa ser um valor em reais." : g > c.valor ? "A glosa não pode passar do valor da sessão." : !quando || quando > hoje ? "Escolha um dia até hoje." : "";
  const salvar = async () => {
    const body: Record<string, unknown> = { forma, pago_em: quando };
    if (conv && g > 0) Object.assign(body, { glosa: g, glosa_motivo: motivo });
    if (await act(() => api.post(`/charges/${c.id}/pagar`, body), "Recebimento registrado.") !== null) onClose();
  };
  return (
    <Drawer title={c.nome ? `Recebi de ${c.nome.split(" ")[0]}` : "Registrar recebimento"} sub={`${c.descricao}, ${reais(c.valor)}`} onClose={onClose}
      footer={<><button type="button" className="btn ghost" onClick={onClose}>Cancelar</button><button type="button" className="btn primary" disabled={!!erro} onClick={salvar}>Registrar recebimento</button></>}>
      <div className="form">
        {conv ? <p className="small muted">Sessão paga pelo convênio. Se ele pagou menos, escreva a diferença como glosa.</p> : (
          <Opcoes rotulo="Como foi pago" opcoes={FORMAS} value={forma} onChange={setForma} />
        )}
        <Field label="Recebido em"><input className="input" type="date" value={quando} max={hoje} onChange={(e) => setQuando(e.target.value)} /></Field>
        {conv && (
          <div className="two">
            <Field label="Glosa (R$)"><input className="input" inputMode="decimal" value={glosa} placeholder="0,00" onChange={(e) => setGlosa(e.target.value)} /></Field>
            <Field label="Motivo da glosa"><input className="input" value={motivo} maxLength={200} onChange={(e) => setMotivo(e.target.value)} disabled={!(g > 0)} /></Field>
          </div>
        )}
        {erro && (glosa || quando) && <p className="small" role="alert" style={{ color: "var(--bad)" }}>{erro}</p>}
      </div>
    </Drawer>
  );
}

/** A charge's actions where it is listed: collect (Pix), received, receipt; less used ones in the menu (cancel,
 *  undo a payment registered by mistake). */
export function AcoesCobranca({ c }: { c: Cobravel & Pick<Charge, "status" | "cobrado_em" | "recibo_em" | "pago_em" | "valor_original"> }) {
  const act = useAction();
  const toast = useToast();
  const [receber, setReceber] = useState(false);
  const primeiro = c.nome?.split(" ")[0] ?? "o paciente";
  const conv = !!c.convenio_id;
  const cancelar = () => {
    if (window.confirm(`Cancelar a cobrança “${c.descricao}”${c.nome ? ` de ${c.nome}` : ""}? Ela sai do que falta receber.`))
      act(() => api.post(`/charges/${c.id}/cancelar`, {}), "Cobrança cancelada.");
  };
  const desfazer = () => {
    const volta = c.valor_original != null && Math.abs(c.valor_original - c.valor) >= 0.01 ? `, com o valor de antes do pacote (${reais(c.valor_original)})` : "";
    if (window.confirm(`Desfazer o recebimento de ${reais(c.valor)}? A cobrança volta a ficar em aberto${volta}.`))
      act(() => api.post(`/charges/${c.id}/desfazer`, {}), "Recebimento desfeito.");
  };
  if (c.status === "cancelada") return <span className="tiny muted">cancelada</span>;
  if (c.status === "pago") return (
    <span className="fin-acoes">
      {conv ? null : c.recibo_em ? <span className="tiny muted">recibo enviado</span>
        : <button type="button" className="btn sm" onClick={() => act(() => api.post(`/charges/${c.id}/recibo`, {}), "Comprovante enviado.")}>Enviar recibo</button>}
      <Menu rotulo={`Mais ações: ${c.descricao}`} itens={[{ texto: "Desfazer recebimento", fazer: desfazer }]} />
    </span>
  );
  // the plan won't pay a session that did not happen: the patient pays it, or nobody
  if (conv && c.sem_convenio) return (
    <span className="fin-acoes">
      <button type="button" className="btn sm" onClick={() => cobrarDoPaciente(act, c)}>Cobrar do paciente</button>
      <Menu rotulo={`Mais ações: ${c.descricao}`} itens={[{ texto: "Cancelar cobrança", perigo: true, fazer: cancelar }]} />
    </span>
  );
  return (
    <span className="fin-acoes">
      {!conv && <button type="button" className="btn sm" onClick={() => cobrarPix(act, toast, c, primeiro)}>{c.cobrado_em ? "Cobrar de novo" : "Cobrar via Pix"}</button>}
      <button type="button" className="btn sm" onClick={() => setReceber(true)}>Recebi</button>
      <Menu rotulo={`Mais ações: ${c.descricao}`} itens={[{ texto: "Cancelar cobrança", perigo: true, fazer: cancelar }]} />
      {receber && <ReceberDrawer c={c} onClose={() => setReceber(false)} />}
    </span>
  );
}

/** "Cobrar tudo": everything a patient owes in one message, from the psychologist's own WhatsApp. */
export function CobrarTudo({ d, onClose }: { d: Devedor; onClose: () => void }) {
  const act = useAction();
  const toast = useToast();
  const [texto, setTexto] = useState(d.mensagem);
  const fone = numeroWhatsapp(d.telefone);
  const copiar = async () => {
    try { await navigator.clipboard.writeText(texto); toast("Texto copiado."); } catch { toast("Não deu para copiar. Selecione o texto e copie.", true); }
  };
  const marcar = () => act(() => api.post("/cobrancas/cobrar-tudo", { patient_id: d.patient_id }));
  return (
    <Drawer title={`Cobrar tudo de ${d.nome.split(" ")[0]}`} sub={`${d.n === 1 ? "1 sessão" : `${d.n} sessões`} em atraso, ${reais(d.total)}`} onClose={onClose}
      footer={<>
        <button type="button" className="btn" onClick={() => { copiar(); marcar(); }}>Copiar texto</button>
        {fone ? <a className="btn primary" href={linkWhatsapp(d.telefone, texto)} target="_blank" rel="noopener noreferrer" onClick={() => { marcar(); onClose(); }}><Icone nome="contato-whatsapp" size={16} />Abrir no WhatsApp</a>
          : <button type="button" className="btn primary" disabled>Abrir no WhatsApp</button>}
      </>}>
      <Field label="Mensagem"><textarea className="input" rows={6} value={texto} onChange={(e) => setTexto(e.target.value)} /></Field>
      <p className="small muted">{fone ? "A conversa abre no seu WhatsApp com o texto pronto. Você confere e envia de lá." : "Falta o WhatsApp no cadastro do paciente. Dá para copiar o texto."}</p>
    </Drawer>
  );
}

/* ---------------------------------------------------------------- where the money comes from and goes */
export interface ItemBarra { chave: string; nome: string; valor: number; previsto: number }
/** One bar per item, largest first: what moved (solid) and what is still expected (hatched), the value beside it.
 *  `escala`: the largest value of lists drawn side by side, so their bars compare (money in and money out). */
export function Barras({ itens, cor, rotulo, previstos = true, escala }: { itens: ItemBarra[]; cor: string; rotulo: string; previstos?: boolean; escala?: number }) {
  const total = (i: ItemBarra) => i.valor + (previstos ? i.previsto : 0);
  const lista = itens.filter((i) => total(i) > 0);
  const max = Math.max(1, escala ?? 0, ...lista.map(total));
  if (!lista.length) return <p className="small muted">Nada neste período.</p>;
  return (
    <div className="fin-barras" role="list" aria-label={rotulo}>
      {lista.map((i) => (
        <div key={i.chave} className="fin-barra" role="listitem"
          aria-label={`${i.nome}: ${reais(i.valor)}${previstos && i.previsto ? `, mais ${reais(i.previsto)} previstos` : ""}`}>
          <span className="nome" title={i.nome}>{i.nome}</span>
          <span className="trilho" aria-hidden>
            {i.valor > 0 && <i className="real" style={{ width: `${(i.valor / max) * 100}%`, background: cor }} />}
            {previstos && i.previsto > 0 && <i className="prev" style={{ width: `${(i.previsto / max) * 100}%`, ["--cor" as string]: cor }} />}
          </span>
          <span className="num small">{i.valor > 0 || !previstos || !i.previsto ? <b>{reais(i.valor)}</b> : null}
            {previstos && i.previsto > 0 && <span className="muted">{i.valor > 0 ? " + " : ""}{reais(i.previsto)}{i.valor > 0 ? "" : " previsto"}</span>}</span>
        </div>
      ))}
    </div>
  );
}

/* ---------------------------------------------------------------- the receipt of a payment (photo or PDF) */
function dataUrl(f: Blob): Promise<string> {
  return new Promise((ok, falha) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => falha(new Error("Não deu para ler o arquivo.")); r.readAsDataURL(f); });
}
/** A photo goes smaller before it leaves (a phone's photo is 4 MB); a PDF goes as it is, up to 1.4 MB. */
async function prepararArquivo(f: File): Promise<string> {
  if (f.type === "application/pdf") {
    if (f.size > 1_400_000) throw new Error("O PDF passou de 1,4 MB. Tire uma foto do comprovante.");
    return dataUrl(f);
  }
  if (!f.type.startsWith("image/")) throw new Error("Envie uma foto ou um PDF.");
  const img = await createImageBitmap(f);
  const escala = Math.min(1, 1600 / Math.max(img.width, img.height));
  const cv = document.createElement("canvas");
  cv.width = Math.round(img.width * escala);
  cv.height = Math.round(img.height * escala);
  cv.getContext("2d")!.drawImage(img, 0, 0, cv.width, cv.height);
  return cv.toDataURL("image/jpeg", 0.82);
}

export function Comprovante({ value, onChange }: { value: string | null; onChange: (id: string | null) => void }) {
  const toast = useToast();
  const [enviando, setEnviando] = useState(false);
  const entrada = useRef<HTMLInputElement>(null);
  const escolher = async (f: File | undefined) => {
    if (!f) return;
    setEnviando(true);
    try {
      const r = await api.post<{ id: string }>("/comprovantes", { dados: await prepararArquivo(f) });
      onChange(r.id);
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setEnviando(false);
      if (entrada.current) entrada.current.value = "";
    }
  };
  return (
    <div className="fin-comprovante">
      <input ref={entrada} type="file" accept="image/*,application/pdf" hidden onChange={(e) => escolher(e.target.files?.[0])} />
      {value ? (
        <span className="row" style={{ gap: 8 }}>
          <Paperclip size={15} aria-hidden /><a href={`/api/comprovantes/${value}`} target="_blank" rel="noreferrer">Ver o comprovante</a>
          <button type="button" className="icon-btn" aria-label="Tirar o comprovante" onClick={() => onChange(null)}><X size={15} /></button>
        </span>
      ) : (
        <button type="button" className="btn sm" disabled={enviando} onClick={() => entrada.current?.click()}><Paperclip size={14} />{enviando ? "Enviando" : "Anexar comprovante"}</button>
      )}
    </div>
  );
}

/** A labelled value with its sign in words for screen readers: "+ R$ 200" (entrada) or "- R$ 180" (saída). */
export function Valor({ tipo, valor, previsto }: { tipo: "entrada" | "saida"; valor: number; previsto?: boolean }) {
  return (
    <span className={`fin-valor ${tipo} ${previsto ? "prev" : ""}`}>
      <span className="sr-only">{tipo === "entrada" ? "entrada de" : "saída de"} </span>
      <span aria-hidden>{tipo === "entrada" ? "+" : "-"} </span>{reais(valor)}
    </span>
  );
}

export const SITUACAO: Record<string, [string, "ok" | "warn" | "bad" | "outline"]> = {
  realizado: ["Realizado", "ok"], previsto: ["Previsto", "outline"], atrasado: ["Atrasado", "bad"],
};

export function NotaSessao({ c }: { c: Pick<LinhaCobranca, "nota"> }) {
  return c.nota ? <span className="fin-nota">{c.nota}</span> : null;
}

export function Secao({ titulo, sub, acoes, children, id }: { titulo: ReactNode; sub?: ReactNode; acoes?: ReactNode; children: ReactNode; id?: string }) {
  return (
    <section className="card fin-secao" id={id}>
      <div className="fin-secao-h">
        <div className="col" style={{ gap: 2 }}><h2 className="h3">{titulo}</h2>{sub && <span className="small muted">{sub}</span>}</div>
        {acoes && <div className="row wrap" style={{ gap: 8 }}>{acoes}</div>}
      </div>
      {children}
    </section>
  );
}
