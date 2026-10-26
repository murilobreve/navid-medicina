/** What the patient's app shows of features whose settings and day-to-day are the psychologist's: the transcripts'
 *  authorization, the WhatsApp reminders' switch, the invoices, the Pix that confirms itself and arriving by the Meet
 *  link. Apart from those features' own modules so the patient's screens never download the psychologist's side of
 *  them, nor what it brings along (the AI requests, the WhatsApp window, the settings). */
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { FileText } from "lucide-react";
import { api } from "../lib/api";
import { dm, dmHora, money, parse } from "../lib/format";
import { changed, Chip, Field, useAction, useData, useToast } from "./ui";
import type { Appointment, Charge, NotaPaciente, PixCobranca, TranscricaoPaciente, WhatsappPaciente } from "../lib/types";

const quando = (s: string) => `${dm(s)}/${s.slice(0, 4)}`;

/* ---------------------------------------------------------------- the transcripts' authorization (Transcricao.tsx) */
export function ConsentimentoPaciente({ pid, t, psi }: { pid: number; t: TranscricaoPaciente; psi: string }) {
  const act = useAction();
  const [ler, setLer] = useState(false);
  if (!t.disponivel && !t.autorizada) return null;
  const mudar = (aceito: boolean) => act(() => api.post(`/patients/${pid}/transcricao/consentimento`, { aceito }),
    aceito ? "Autorização registrada. Você pode retirar quando quiser." : "Autorização retirada. Nenhuma sessão será transcrita.");
  return (
    <section className="card col" style={{ gap: 10, maxWidth: 720 }}>
      <div className="row wrap" style={{ justifyContent: "space-between" }}>
        <h2 className="h3">Transcrição das sessões</h2>
        {t.autorizada ? <Chip tone="ok">Autorizada</Chip> : <Chip tone="outline">Não autorizada</Chip>}
      </div>
      {t.autorizada && !t.termo_novo && t.disponivel ? (
        <>
          <p className="small">O termo mudou: agora fala das sessões pelo Google Meet e do rascunho do registro feito com IA. A sua autorização de {quando(t.autorizada_em!)} continua valendo para as sessões na sala do Navid.</p>
          {ler ? <ul className="termo small">{t.termo.map((x) => <li key={x}>{x}</li>)}</ul> : <button type="button" className="btn sm ghost" style={{ alignSelf: "flex-start" }} onClick={() => setLer(true)}>Ler o termo novo</button>}
          <div className="row wrap" style={{ gap: 8 }}>
            <button type="button" className="btn sm primary" onClick={() => mudar(true)}>Autorizo com o termo novo</button>
            <button type="button" className="btn sm" onClick={() => mudar(false)}>Retirar a autorização</button>
          </div>
        </>
      ) : t.autorizada ? (
        <>
          <p className="small muted">Você autorizou em {quando(t.autorizada_em!)}{t.via === "termo assinado" ? ", por termo assinado" : ""}. Quando uma sessão for transcrita, o aviso aparece na sua tela.</p>
          <div><button type="button" className="btn sm" onClick={() => mudar(false)}>Retirar a autorização</button></div>
        </>
      ) : (
        <>
          <p className="small">{psi} pode transcrever as sessões em texto para registrar melhor o atendimento, se você autorizar. É opcional e não muda nada no seu atendimento.</p>
          {ler ? <ul className="termo small">{t.termo.map((x) => <li key={x}>{x}</li>)}</ul> : <button type="button" className="btn sm ghost" style={{ alignSelf: "flex-start" }} onClick={() => setLer(true)}>Ler como funciona</button>}
          <div className="row wrap" style={{ gap: 8 }}>
            <button type="button" className="btn sm primary" onClick={() => mudar(true)}>Autorizo a transcrição</button>
          </div>
        </>
      )}
    </section>
  );
}

/* ---------------------------------------------------------------- the WhatsApp reminders (Lembretes.tsx) */
/** In the portal: the patient's own switch. */
export function LembretesPortal({ pid, w, psi }: { pid: number; w: WhatsappPaciente; psi: string }) {
  const act = useAction();
  if (!w?.disponivel) return null;
  const mudar = (autorizado: boolean) => act(() => api.post(`/patients/${pid}/whatsapp`, { autorizado }),
    autorizado ? "Pronto. Os lembretes chegam no seu WhatsApp." : "Pronto. Você não recebe mais lembretes no WhatsApp.");
  return (
    <section className="card col" style={{ gap: 8, maxWidth: 720 }}>
      <div className="row" style={{ justifyContent: "space-between", gap: 12 }}>
        <h2 className="h3">Lembretes no WhatsApp</h2>
        <input className="switch" type="checkbox" aria-label="Receber lembretes no WhatsApp" checked={w.autorizado} onChange={(e) => mudar(e.target.checked)} />
      </div>
      <p className="small muted">{w.autorizado
        ? `Você recebe o lembrete 24 horas e 1 hora antes de cada sessão com ${psi}, com um botão para confirmar. A mensagem fala só do horário, nada sobre o atendimento. Para parar, desligue aqui ou responda SAIR.`
        : `Receba o lembrete das sessões com ${psi} no seu WhatsApp, com um botão para confirmar. A mensagem fala só do horário, nada sobre o atendimento.`}</p>
    </section>
  );
}

/* ---------------------------------------------------------------- the invoices (NotaFiscal.tsx) */
export function useNotasDoPaciente(pid: number) {
  return useData<NotaPaciente[]>(`/patients/${pid}/notas-fiscais`).data;
}

export function LinkNotaFiscal({ n }: { n: NotaPaciente }) {
  const href = n.pdf || n.url;
  if (!href) return null;
  return <a className="small row" style={{ gap: 4 }} href={href} target="_blank" rel="noopener noreferrer"><FileText size={13} />Nota fiscal{n.teste ? " (teste)" : ""}</a>;
}

/* ---------------------------------------------------------------- the Pix that confirms itself (PixAsaas.tsx) */
const ESPERA_MS = 4000;          // the screen asks every 4 seconds...
const ESPERA_MAX = 5 * 60000;    // ...for 5 minutes after the code shows up
const PERTO_MS = 7 * 86400000;   // the code's end shown only when it is near (with a Pix key at Asaas it lasts a year)

/** The open charges' Pix when the consultório receives through Asaas: one code per charge, confirmed by itself.
 *  `estatico` is the consultório's static Pix, shown as before when Asaas is off, and as a way out when it fails. */
export function PixAutomatico({ pid, cobrancas, estatico, temChave }: { pid: number; cobrancas: Charge[]; estatico: ReactNode; temChave: boolean }) {
  const toast = useToast();
  const [sel, setSel] = useState<number>(cobrancas[0]?.id ?? 0);
  const [pix, setPix] = useState<PixCobranca | null>(null);
  const [falha, setFalha] = useState("");
  const [esperando, setEsperando] = useState(true);
  const [chave, setChave] = useState(false);       // the patient chose the consultório's key instead
  const [cpf, setCpf] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [qr, setQr] = useState("");
  const [copiado, setCopiado] = useState(false);
  const desde = useRef(0);
  const atual = cobrancas.find((c) => c.id === sel) ?? cobrancas[0];
  const cid = atual?.id ?? 0;

  const abrir = useCallback(async () => {
    if (!cid) return;
    setFalha("");
    try {
      setPix(await api.post<PixCobranca>(`/charges/${cid}/pix`));
      desde.current = Date.now();
      setEsperando(true);
    } catch (e) { setFalha((e as Error).message); }
  }, [cid]);

  useEffect(() => { setPix(null); setChave(false); abrir(); }, [abrir]);

  // while the code is on the screen, the charge is asked about every few seconds
  const aguardando = pix?.modo === "asaas" && pix.estado === "aguardando" && pix.charge_id === cid;
  useEffect(() => {
    if (!aguardando || !esperando) return;
    const t = window.setInterval(async () => {
      if (document.hidden) return;
      if (Date.now() - desde.current > ESPERA_MAX) { setEsperando(false); return; }
      try {
        const r = await api.get<PixCobranca>(`/charges/${cid}/pix`);
        if (r.estado === "pago") { toast("Pagamento confirmado. A clínica já recebeu."); changed(); }
        if (r.estado === "novo") { abrir(); return; }  // the old code was replaced meanwhile
        if (r.estado !== "aguardando") setPix(r);
      } catch { /* a missed beat: the next one asks again */ }
    }, ESPERA_MS);
    return () => window.clearInterval(t);
  }, [aguardando, esperando, cid, abrir, toast]);

  const codigo = pix?.copia_cola ?? "";
  useEffect(() => {
    if (!codigo || pix?.imagem) { setQr(""); return; }
    // the QR library comes only when a code is drawn
    import("qrcode").then((m) => m.default.toDataURL(codigo, { margin: 1, width: 360, color: { dark: "#0A101B", light: "#FFFFFF" } })).then(setQr, () => setQr(""));
  }, [codigo, pix?.imagem]);

  if (pix?.modo === "estatico" || chave) return <>{estatico}</>;

  const copiar = async () => {
    try { await navigator.clipboard.writeText(codigo); setCopiado(true); window.setTimeout(() => setCopiado(false), 2500); }
    catch { const el = document.getElementById("pix-auto-code"); if (el) { const r = document.createRange(); r.selectNodeContents(el); getSelection()?.removeAllRanges(); getSelection()?.addRange(r); } }
  };
  const salvarCpf = async () => {
    if (!pix?.campo) return;
    setEnviando(true);
    try { await api.patch(`/patients/${pid}`, { [pix.campo]: cpf }); setCpf(""); await abrir(); }
    catch (e) { toast((e as Error).message, true); }
    finally { setEnviando(false); }
  };
  const outraForma = temChave && <button type="button" className="btn ghost sm" onClick={() => setChave(true)}>Pagar pela chave Pix</button>;

  return (
    <div className="col" style={{ gap: 12 }}>
      {cobrancas.length > 1 && (
        <div className="col" style={{ gap: 6 }}>
          <span className="small muted">Cada sessão tem o seu Pix. Escolha qual pagar agora:</span>
          <div className="toggle-row wrap" role="group" aria-label="Qual pagar">
            {cobrancas.map((c) => (
              <button key={c.id} type="button" aria-pressed={c.id === cid} className={`opt ${c.id === cid ? "on" : ""}`} onClick={() => setSel(c.id)}>
                {c.descricao}, {money(c.valor)}
              </button>
            ))}
          </div>
        </div>
      )}
      {falha ? (
        <div className="col" style={{ gap: 10 }}>
          <p className="note small">{falha}</p>
          <div className="row wrap" style={{ gap: 8 }}><button type="button" className="btn" onClick={abrir}>Tentar de novo</button>{outraForma}</div>
        </div>
      ) : !pix || (pix.modo === "asaas" && pix.charge_id !== cid) ? (
        <div className="pix-box" aria-busy="true"><div className="pix-qr-espera" aria-hidden /><div className="col" style={{ gap: 8 }}><b>Gerando o Pix</b><span className="small muted">Leva só um instante.</span></div></div>
      ) : pix.estado === "sem_cpf" ? (
        <div className="col" style={{ gap: 10 }}>
          <p className="small">Para gerar o Pix que se confirma sozinho, o banco pede o CPF de quem paga. Ele fica guardado no seu cadastro e vai só para o banco da clínica.</p>
          <div className="form">
            <Field label={pix.campo === "responsavel_cpf" ? `CPF do responsável, ${pix.pagador}` : `CPF de ${pix.pagador}`}>
              <div className="row" style={{ gap: 8 }}>
                <input className="input grow" inputMode="numeric" autoComplete="off" maxLength={14} value={cpf} placeholder="000.000.000-00" onChange={(ev) => setCpf(ev.target.value)} />
                <button type="button" className="btn primary" disabled={enviando || cpf.replace(/\D/g, "").length !== 11} onClick={salvarCpf}>{enviando ? "Gerando" : "Gerar o Pix"}</button>
              </div>
            </Field>
          </div>
          {outraForma && <div className="row wrap" style={{ gap: 8 }}><span className="small muted">Prefere não informar?</span>{outraForma}</div>}
        </div>
      ) : pix.estado === "erro" || pix.estado === "novo" ? (
        <div className="col" style={{ gap: 10 }}>
          <p className="note small">O Pix que se confirma sozinho não saiu agora. {pix.mensagem ?? "Tente de novo em instantes."}</p>
          <div className="row wrap" style={{ gap: 8 }}><button type="button" className="btn" onClick={abrir}>Tentar de novo</button>{outraForma}</div>
        </div>
      ) : pix.estado === "pago" ? (
        <p className="row small" style={{ gap: 8 }}><Chip tone="ok">Pago</Chip>Pagamento confirmado. A clínica já recebeu.</p>
      ) : pix.estado === "cancelada" ? (
        <p className="note small">Essa cobrança foi cancelada pela clínica. Nada a pagar.</p>
      ) : (
        <div className="pix-box">
          {pix.estado === "expirado" ? <div className="pix-qr-espera" aria-hidden /> : <img src={pix.imagem ? `data:image/png;base64,${pix.imagem}` : qr} alt="QR code do Pix" />}
          <div className="col" style={{ gap: 8 }}>
            <div className="row wrap" style={{ gap: 6, justifyContent: "space-between" }}>
              <b>Pix copia e cola, {money(pix.valor ?? 0, true)}</b>
              {pix.ambiente === "sandbox" && <Chip tone="warn">Teste</Chip>}
            </div>
            {pix.estado === "expirado" ? (
              <>
                <p className="note small">Este código venceu. Gere um novo para pagar.</p>
                <div><button type="button" className="btn primary" onClick={abrir}>Gerar um novo código</button></div>
              </>
            ) : (
              <>
                <div className="code" id="pix-auto-code">{codigo}</div>
                <div className="row wrap" style={{ gap: 8 }}>
                  <button type="button" className="btn primary" onClick={copiar}>{copiado ? "Código copiado" : "Copiar código"}</button>
                  {esperando ? <Chip tone="brand" dot>Esperando o pagamento</Chip>
                    : <button type="button" className="btn" onClick={() => { desde.current = Date.now(); setEsperando(true); }}>Já paguei, conferir</button>}
                </div>
                <span className="small" aria-live="polite">O pagamento é confirmado sozinho em alguns segundos. Não precisa avisar.</span>
                {pix.ambiente === "sandbox" && <span className="tiny muted">Pix do modo de teste do Asaas: nenhum dinheiro de verdade.</span>}
                {pix.expira_em && parse(pix.expira_em).getTime() - Date.now() < PERTO_MS && <span className="tiny muted">O código vale até {dmHora(pix.expira_em)}.</span>}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/* ---------------------------------------------------------------- the session's Meet link (Meet.tsx) */
/** The patient opened the Meet link: that counts as arriving in the waiting room, so the psychologist sees them coming
 *  and knows to let them in. The link opens in its own tab whatever this answers. */
export function chegouPeloMeet(a: Appointment) {
  if (a.sala_espera_em || a.status === "andamento") return;
  api.patch(`/appointments/${a.id}`, { status: "sala_espera" }).then(() => changed(), () => {});
}
