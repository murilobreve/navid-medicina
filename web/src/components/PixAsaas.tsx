import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { api } from "../lib/api";
import { dm, hm, money, parse } from "../lib/format";
import type { AsaasEstado, Charge, PixCobranca } from "../lib/types";
import { Chip, ErrorBox, Field, Loading, changed, useAction, useData, useToast } from "./ui";

/** Pix com baixa automática through the psychologist's own Asaas account (app/asaas.py): the card in Configurações,
 *  Pagamentos, and the patient's Pix of one charge, which confirms itself. */

const SITUACAO: Record<string, string> = {
  PENDING: "O cadastro da sua conta no Asaas ainda tem pendências. Termine o cadastro no site do Asaas para receber sem interrupção.",
  AWAITING_APPROVAL: "O Asaas ainda está analisando o cadastro da sua conta. Enquanto isso, confira no site do Asaas se falta algum documento.",
  REJECTED: "O Asaas recusou o cadastro da sua conta. Veja o motivo no site do Asaas antes de mandar Pix para pacientes.",
};

export function AsaasConfig() {
  const { data: e, error, reload } = useData<AsaasEstado>("/asaas");
  const act = useAction();
  const [chave, setChave] = useState("");
  const [sair, setSair] = useState(false);
  if (error) return <ErrorBox msg={error} retry={reload} />;
  if (!e) return <section className="card" style={{ maxWidth: 720 }}><Loading /></section>;
  const conectar = async () => {
    if (await act(() => api.post<AsaasEstado>("/asaas/conectar", { chave }), "Conta do Asaas conectada. O Pix dos pacientes passa a se confirmar sozinho.")) setChave("");
  };
  const taxa = <p className="small muted">O Asaas cobra {e.taxa}, segundo a página de preços do Asaas em {e.taxa_em}. O valor cai na sua conta do Asaas, já sem a taxa.</p>;
  return (
    <section className="card col" style={{ gap: 14, maxWidth: 720 }} aria-labelledby="asaas-h">
      <div className="row wrap" style={{ justifyContent: "space-between", gap: 8 }}>
        <h2 className="h3" id="asaas-h">Receber pelo Asaas (o Pix se confirma sozinho)</h2>
        <span className="row" style={{ gap: 6 }}>
          {e.conectado && e.ambiente === "sandbox" && <Chip tone="warn">Modo de teste</Chip>}
          {e.conectado ? <Chip tone="ok" dot>Conectado</Chip> : e.reconectar ? <Chip tone="warn">Conecte de novo</Chip> : <Chip tone="outline">Não conectado</Chip>}
        </span>
      </div>
      {e.conectado ? (
        <>
          <p className="small">Cada cobrança ganha um Pix só dela, feito na sua conta do Asaas. Quando o paciente paga, o Navid marca como pago, manda o comprovante e registra no dia, sem você conferir o extrato.</p>
          <p className="small muted">Conectado desde {dm(e.conectado_em ?? "")}. {e.confirmados_mes === 1 ? "1 pagamento confirmado sozinho" : `${e.confirmados_mes} pagamentos confirmados sozinhos`} neste mês.</p>
          {e.ambiente === "sandbox" && <p className="note small">Esta é uma chave do modo de teste do Asaas: os Pix servem só para testar e nenhum dinheiro de verdade entra. Para receber de verdade, conecte a chave da sua conta normal do Asaas.</p>}
          {SITUACAO[e.situacao] && <p className="note small">{SITUACAO[e.situacao]}</p>}
          {!e.aviso_automatico && (
            <p className="note small">{e.aviso || "O Asaas não alcança este endereço (no seu computador, por exemplo)."} O Navid confere o pagamento enquanto o paciente espera na tela e, depois, a cada 10 minutos.</p>
          )}
          {taxa}
          <p className="small muted">No Asaas, cadastre uma chave Pix na conta: sem ela, o código do Pix vale só até o fim do dia. O Asaas recebe o nome e o CPF de quem paga, e nada sobre as sessões.</p>
          {sair ? (
            <div className="note row wrap" style={{ gap: 8, justifyContent: "space-between" }}>
              <span className="small">Desconectar? Os Pix em aberto são apagados no Asaas e o paciente volta a pagar pela sua chave Pix, com a confirmação à mão.</span>
              <span className="row" style={{ gap: 8 }}>
                <button type="button" className="btn sm" onClick={() => setSair(false)}>Manter</button>
                <button type="button" className="btn sm primary" onClick={async () => { if (await act(() => api.post("/asaas/desconectar"), "Conta do Asaas desconectada.")) setSair(false); }}>Desconectar</button>
              </span>
            </div>
          ) : <div><button type="button" className="btn" onClick={() => setSair(true)}>Desconectar</button></div>}
        </>
      ) : (
        <>
          <p className="small">O paciente paga por um Pix feito para cada cobrança, na sua conta do Asaas, e o Navid marca como pago sozinho em alguns segundos. Sem o Asaas, o Pix é pela sua chave abaixo e você confirma cada pagamento.</p>
          {e.reconectar && <p className="note small">A chave do Asaas guardada não abre mais. Cole a chave de novo para continuar.</p>}
          <ol className="small" style={{ margin: 0, paddingLeft: 18, display: "grid", gap: 4 }}>
            <li>Abra uma conta grátis em asaas.com, com o seu CPF ou CNPJ.</li>
            <li>No site do Asaas, em Integrações, Chaves de API, gere uma chave e copie.</li>
            <li>Cole a chave aqui. Para testar antes, use uma chave do modo de teste do Asaas (sandbox.asaas.com): nenhum dinheiro de verdade.</li>
          </ol>
          <div className="form">
            <Field label="Chave de API do Asaas" hint="Começa com $aact_. Fica guardada cifrada e só serve para criar e conferir os Pix.">
              <div className="row" style={{ gap: 8 }}>
                <input className="input grow" type="password" autoComplete="off" spellCheck={false} value={chave} placeholder="$aact_..." onChange={(ev) => setChave(ev.target.value)} />
                <button type="button" className="btn primary" disabled={!chave.trim()} onClick={conectar}>Conectar</button>
              </div>
            </Field>
          </div>
          {taxa}
          <p className="small muted">O Asaas recebe o nome e o CPF de quem paga (pede o CPF para gerar o Pix), e nada sobre as sessões: a descrição é sempre "Sessões de psicologia".</p>
        </>
      )}
    </section>
  );
}

/* ---------------------------------------------------------------- the patient pays */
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
                {pix.expira_em && parse(pix.expira_em).getTime() - Date.now() < PERTO_MS && <span className="tiny muted">O código vale até {dm(pix.expira_em)} às {hm(pix.expira_em)}.</span>}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
