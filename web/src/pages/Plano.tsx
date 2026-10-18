import { useEffect, useState } from "react";
import { Check, X } from "lucide-react";
import { api } from "../lib/api";
import { pixCode } from "../lib/pix";
import { dm, isoDate, money } from "../lib/format";
import { aplicarMarca } from "../lib/marca";
import { onLink, useLocation } from "../lib/router";
import { Carregando, changed, Chip, ErrorBox, useData } from "../components/ui";
import { Assinatura, Cena } from "../components/Desenhos";
import type { PagamentoNavid, PlanoDetalhe, PlanoNavid } from "../lib/types";

/** What the Plano Básico includes: the landing page, the plan tab and the blocked page say the same. */
export const INCLUI = [
  "Agenda com lembretes e confirmação pelo WhatsApp",
  "Sessões por vídeo, com sala de espera",
  "Prontuário, evoluções, tarefas e questionários",
  "Cobranças pelo Pix e recibos prontos",
  "O espaço do paciente no celular",
  "A página do consultório para o link na bio",
];
export const PRECO_BASICO = 49.9;

/** "R$ 49,90": the plan's values always with the cents. */
export const reais = (v: number) => money(v, true);
const dmy = (s: string) => `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}`;
const nMeses = (n: number) => (n === 1 ? "1 mês" : `${n} meses`);
const avisar = () => { changed(); window.dispatchEvent(new Event("diva:auth")); };  // the screens and the top notice catch up

/** The team's WhatsApp: the app on a phone, WhatsApp Web on a computer. */
function linkWhatsapp(numero: string, texto: string) {
  const n = numero.length <= 11 ? `55${numero}` : numero;
  const celular = window.matchMedia?.("(pointer: coarse)").matches;
  return celular ? `https://wa.me/${n}?text=${encodeURIComponent(texto)}` : `https://web.whatsapp.com/send?phone=${n}&text=${encodeURIComponent(texto)}`;
}

export function Inclui({ duas }: { duas?: boolean }) {
  return <ul className={`plano-inclui ${duas ? "duas" : ""}`}>{INCLUI.map((x) => <li key={x}><Check size={16} aria-hidden />{x}</li>)}</ul>;
}

function Preco({ preco }: { preco: number }) {
  return <div className="plano-preco"><span className="contexto">Plano Básico</span><b className="num">{reais(preco)}</b><span className="muted">por mês</span></div>;
}

const Erro = ({ msg }: { msg: string | null }) => msg ? <p className="note small" role="alert" style={{ background: "var(--bad-soft)", borderColor: "transparent", color: "var(--bad)" }}>{msg}</p> : null;

/** Navid's Pix: how many months, the QR code and the "copia e cola", and "Já paguei" (the team confirms it). */
function PagarPix({ p }: { p: PlanoDetalhe }) {
  const [meses, setMeses] = useState(p.meses[0] ?? 1);
  const [qr, setQr] = useState("");
  const [copiado, setCopiado] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const total = Math.round(p.preco * meses * 100) / 100;
  // the consultório's address in the Pix identifier, so the team knows whose payment it is
  const code = p.pix ? pixCode({ ...p.pix, valor: total, txid: `NAVID${p.slug.replace(/[^a-z0-9]/gi, "")}`.slice(0, 25) }) : "";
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
    catch { const el = document.getElementById("pix-navid"); if (el) { const r = document.createRange(); r.selectNodeContents(el); getSelection()?.removeAllRanges(); getSelection()?.addRange(r); } }
  };
  const paguei = async () => {
    setBusy(true); setErr(null);
    try { await api.post("/plano/paguei", { meses }); avisar(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  const zap = p.suporte ? linkWhatsapp(p.suporte, `Oi, equipe do Navid. Quero ativar o Plano Básico do consultório ${p.slug}.`) : "";
  return (
    <div className="col plano-pagar" style={{ gap: 14 }}>
      {p.meses.length > 1 && (
        <div className="toggle-row plano-meses" role="radiogroup" aria-label="Quantos meses pagar">
          {p.meses.map((n) => <button key={n} type="button" role="radio" aria-checked={n === meses} className={`opt ${n === meses ? "on" : ""}`} onClick={() => setMeses(n)}>{nMeses(n)}</button>)}
        </div>
      )}
      <div className="plano-total"><span className="muted">{meses === 1 ? "1 mês do Plano Básico" : `${meses} meses de ${reais(p.preco)}`}</span><b className="num">{reais(total)}</b></div>
      {p.pix ? (
        <div className="pix-box">
          {qr ? <img src={qr} alt="QR code do Pix do Navid" /> : <div className="pix-qr-espera" aria-hidden />}
          <div className="col" style={{ gap: 8, minWidth: 0 }}>
            <b>Pix copia e cola</b>
            <div className="code" id="pix-navid">{code}</div>
            <div><button type="button" className="btn sm" onClick={copiar}>{copiado ? "Código copiado" : "Copiar código"}</button></div>
            <span className="tiny muted">Vai para {p.pix.nome}, chave {p.pix.chave}.</span>
          </div>
        </div>
      ) : (
        <p className="note brand small">O pagamento é combinado com a equipe do Navid, que passa os dados do Pix. Depois de pagar, avise aqui.</p>
      )}
      <Erro msg={err} />
      <div className="row wrap">
        <button type="button" className="btn primary" disabled={busy} onClick={paguei}>{busy ? "Avisando" : "Já paguei"}</button>
        {zap && <a className="btn" href={zap} target="_blank" rel="noreferrer">Fale com a equipe</a>}
      </div>
    </div>
  );
}

function Esperando({ p, bloqueado }: { p: { pagamento_informado: PlanoNavid["pagamento_informado"] }; bloqueado?: boolean }) {
  if (!p.pagamento_informado) return null;
  return (
    <div className="plano-espera" role="status">
      <b>Você avisou o pagamento em {dm(p.pagamento_informado.informado_em)}.</b>
      <span>A equipe confirma em até 1 dia útil.{bloqueado ? " Assim que confirmar, tudo volta a abrir." : " Assim que confirmar, o plano aparece como ativo."}</span>
    </div>
  );
}

/** The free month ended and nothing was paid: the psychologist's area waits here (the patients keep coming in). */
export function PlanoBloqueado({ assinatura, sair, admin }: { assinatura: PlanoNavid; sair: () => void; admin?: boolean }) {
  useEffect(() => { aplicarMarca(null); document.title = "Plano Básico | Navid"; }, []);
  const { data: p, error, reload } = useData<PlanoDetalhe>("/plano", 60000);
  // the team confirmed the payment (or gave more days): the consultório opens again
  useEffect(() => { if (p && p.status !== "bloqueado") window.dispatchEvent(new Event("diva:auth")); }, [p]);
  const a = p ?? assinatura;
  return (
    <div className="auth-dupla">
      <aside className="auth-arte" aria-hidden="true">
        <Cena nome="consultorio-noite" />
        <h2>O seu consultório continua guardado.</h2>
        <p>Pacientes, prontuários e agenda ficam como você deixou. Tudo volta a abrir assim que o plano for ativado.</p>
      </aside>
      <main className="auth-form plano-bloq" id="conteudo">
        <Assinatura largura={130} />
        <div className="col" style={{ gap: 8 }}>
          <h1>O seu mês grátis acabou</h1>
          <div className="muted">Para voltar a usar o consultório, ative o Plano Básico.</div>
        </div>
        <div className="plano-cartao">
          <Preco preco={a.preco} />
          <Inclui />
        </div>
        {a.pagamento_informado ? (
          <>
            <Esperando p={a} bloqueado />
            <div><button type="button" className="btn" onClick={reload}>Ver se já foi confirmado</button></div>
          </>
        ) : p ? <PagarPix p={p} />
          : error ? <Erro msg={error} /> : <p className="small muted">Carregando os dados do pagamento.</p>}
        <p className="note brand small">Seus pacientes continuam entrando normalmente.</p>
        <div className="row wrap">
          <button type="button" className="btn ghost" onClick={sair}>Sair</button>
          {admin && <a className="btn ghost" href="/admin" onClick={onLink("/admin")}>Abrir a área admin</a>}
        </div>
      </main>
    </div>
  );
}

const STATUS_PAG: Record<PagamentoNavid["status"], [string, "warn" | "ok" | "bad"]> = {
  informado: ["Esperando confirmação", "warn"], confirmado: ["Confirmado", "ok"], recusado: ["Não encontrado", "bad"],
};

/** Configurações, Plano: the free month, the price, paying and what was paid. */
export function PlanoAba() {
  const { data: p, error, reload } = useData<PlanoDetalhe>("/plano");
  if (error && !p) return <ErrorBox msg={error} retry={reload} />;
  if (!p) return <Carregando />;
  const [rotulo, tom]: [string, "ok" | "brand" | "bad"] = p.isento ? ["Isento", "ok"] : p.status === "gratis" ? ["Mês grátis", "brand"]
    : p.status === "ativo" ? ["Ativo", "ok"] : ["Bloqueado", "bad"];
  const falta = p.dias === 0 ? "O mês grátis acaba hoje" : p.dias === 1 ? "Falta 1 dia do mês grátis" : `Faltam ${p.dias} dias do mês grátis`;
  return (
    <div className="col" style={{ gap: 16, maxWidth: 720 }}>
      <section className="card col plano-situacao" style={{ gap: 16 }}>
        <div className="plano-topo">
          <Chip tone={tom}>{rotulo}</Chip>
          <Preco preco={p.preco} />
          {p.isento ? <p>Este consultório não paga o plano.</p>
            : p.status === "gratis" && p.ate ? (
              <>
                <p><b>{falta}</b>, até {dm(p.ate)}.</p>
                <p className="small muted">Depois, o Plano Básico por {reais(p.preco)} por mês. Se pagar antes, os dias pagos começam quando o mês grátis acabar.</p>
              </>
            ) : p.status === "ativo" && p.ate ? <p><b>Plano Básico ativo</b> até {dm(p.ate)}.</p>
            : <p>O mês grátis acabou. Ative o Plano Básico para voltar a usar o consultório.</p>}
        </div>
        <Esperando p={p} />
        <Inclui duas />
      </section>

      {!p.isento && !p.pagamento_informado && (
        <section className="card">
          <div className="card-h"><h2 className="h3">{p.status === "gratis" ? "Pagar adiantado pelo Pix" : p.status === "ativo" ? "Pagar os próximos meses" : "Ativar o plano"}</h2>
            <span className="small muted">Você paga, avisa aqui e a equipe confirma em até 1 dia útil.</span></div>
          <PagarPix p={p} />
        </section>
      )}

      <section className="card">
        <div className="card-h"><h2 className="h3">Pagamentos</h2></div>
        {p.pagamentos.length === 0 ? <p className="small muted" style={{ textAlign: "center" }}>Nenhum pagamento ainda. Os que você avisar aparecem aqui.</p> : (
          <ul className="list plano-pags">
            {p.pagamentos.map((x) => (
              <li key={x.id}>
                <span className="grow col" style={{ gap: 2 }}>
                  <b>{nMeses(x.meses)} do Plano Básico</b>
                  <span className="tiny muted">Avisado em {dmy(x.informado_em)}{x.resolvido_em ? `, ${x.status === "confirmado" ? "confirmado" : "respondido"} em ${dmy(x.resolvido_em)}` : ""}</span>
                  {x.status === "recusado" && x.observacao && <span className="tiny muted">{x.observacao}</span>}
                </span>
                <Chip tone={STATUS_PAG[x.status][1]}>{STATUS_PAG[x.status][0]}</Chip>
                <span className="num strong">{reais(x.valor)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

const FECHADO = "navid:aviso-plano";

/** A thin notice at the top while the free month runs out (7 days or less). Closed, it stays away for the day. */
export function AvisoPlano({ assinatura: a }: { assinatura: PlanoNavid | null | undefined }) {
  const loc = useLocation();
  const hoje = isoDate(new Date());
  const [fechado, setFechado] = useState(() => { try { return localStorage.getItem(FECHADO) === hoje; } catch { return false; } });
  if (!a || a.isento || a.status !== "gratis" || a.dias === null || a.dias > 7 || a.pagamento_informado || fechado) return null;
  if (loc.path === "/configuracoes" && loc.params.get("aba") === "plano") return null;
  const fechar = () => { try { localStorage.setItem(FECHADO, hoje); } catch { /* private mode: closed until the page reloads */ } setFechado(true); };
  const falta = a.dias === 0 ? "O seu mês grátis acaba hoje." : a.dias === 1 ? "Falta 1 dia do seu mês grátis." : `Faltam ${a.dias} dias do seu mês grátis.`;
  return (
    <div className="aviso-plano no-print" role="status">
      <span>{falta} Ative o Plano Básico por {reais(a.preco)} por mês.</span>
      <a href="/configuracoes?aba=plano" onClick={onLink("/configuracoes?aba=plano")}>Ativar o plano</a>
      <button type="button" className="icon-btn" onClick={fechar} aria-label="Fechar o aviso por hoje" title="Fechar por hoje"><X size={15} /></button>
    </div>
  );
}
