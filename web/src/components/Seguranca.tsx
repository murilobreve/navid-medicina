import { useEffect, useState, type FormEvent } from "react";
import { api } from "../lib/api";
import { onLink } from "../lib/router";
import { Carregando, Chip, ErrorBox, Field, useData, useToast } from "./ui";
import type { DoisFatores } from "../lib/types";

type Passo = null | { acao: "ligar" | "recuperacao" | "desligar" };
const dmy = (s: string) => `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}`;

/** The QR code an authenticator app reads. Drawn here, in the browser: the secret never goes to another site. */
function Qr({ uri }: { uri: string }) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    import("qrcode").then((m) => m.default.toDataURL(uri, { margin: 1, width: 232, color: { dark: "#0A101B", light: "#FFFFFF" } })).then(setSrc, () => setSrc(""));
  }, [uri]);
  return src ? <img src={src} width={232} height={232} alt="QR code para o aplicativo autenticador" style={{ borderRadius: 8, background: "#fff" }} /> : <div style={{ width: 232, height: 232 }} />;
}

/** The ten recovery codes, shown once: copy, save as a file, and say they're kept before closing. */
function CodigosRecuperacao({ codigos, fechar }: { codigos: string[]; fechar: () => void }) {
  const toast = useToast();
  const [guardei, setGuardei] = useState(false);
  const texto = `Navid: códigos de recuperação do aplicativo autenticador\nCada código funciona uma vez, no lugar do código do aplicativo.\n\n${codigos.join("\n")}\n`;
  const baixar = () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([texto], { type: "text/plain" }));
    a.download = "navid-codigos-de-recuperacao.txt";
    a.click();
    URL.revokeObjectURL(a.href);
  };
  return (
    <div className="col" style={{ gap: 12 }}>
      <p><b>Guarde estes códigos num lugar seguro</b>, fora do celular: num gerenciador de senhas ou impressos. Se perder o celular, cada um entra uma vez no lugar do código do aplicativo. Eles não aparecem de novo.</p>
      <ol className="codigos-rec" style={{ columns: 2, fontFamily: "var(--mono, monospace)", fontSize: 16, margin: 0, paddingLeft: 24 }}>
        {codigos.map((c) => <li key={c}>{c}</li>)}
      </ol>
      <div className="row wrap">
        <button type="button" className="btn" onClick={() => navigator.clipboard.writeText(codigos.join("\n")).then(() => toast("Códigos copiados."), () => toast("Não deu para copiar. Baixe o arquivo.", true))}>Copiar</button>
        <button type="button" className="btn" onClick={baixar}>Baixar arquivo</button>
      </div>
      <label className="row small" style={{ gap: 8 }}>
        <input type="checkbox" checked={guardei} onChange={(e) => setGuardei(e.target.checked)} />
        <span>Guardei os códigos</span>
      </label>
      <div><button type="button" className="btn primary" disabled={!guardei} onClick={fechar}>Concluir</button></div>
    </div>
  );
}

/** Turning the app on: the password again, the QR code, the first code, then the recovery codes. */
function Ligar({ trocar, fim }: { trocar: boolean; fim: (codigos?: string[]) => void }) {
  const [senha, setSenha] = useState("");
  const [qr, setQr] = useState<{ segredo: string; uri: string } | null>(null);
  const [codigo, setCodigo] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (e: FormEvent, fn: () => Promise<void>) => {
    e.preventDefault(); setBusy(true); setErr(null);
    try { await fn(); } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  };
  if (!qr) return (
    <form className="form" onSubmit={(e) => run(e, async () => setQr(await api.post<{ segredo: string; uri: string }>("/conta/2fa/iniciar", { senha })))}>
      <p className="small muted">{trocar ? "Para levar o aplicativo a um celular novo, confirme a sua senha. O celular antigo para de valer quando o novo estiver pronto." : "Primeiro, confirme a sua senha."}</p>
      <Field label="Sua senha"><input className="input" type="password" required value={senha} onChange={(e) => setSenha(e.target.value)} autoComplete="current-password" autoFocus /></Field>
      {err && <p className="note small" role="alert">{err}</p>}
      <div className="row wrap">
        <button type="submit" className="btn primary" disabled={busy || !senha}>{busy ? "Conferindo" : "Continuar"}</button>
        <button type="button" className="btn ghost" onClick={() => fim()}>Cancelar</button>
      </div>
    </form>
  );
  return (
    <form className="form" onSubmit={(e) => run(e, async () => fim((await api.post<DoisFatores>("/conta/2fa/ativar", { codigo })).codigos))}>
      <ol className="col small" style={{ gap: 6, margin: 0, paddingLeft: 20 }}>
        <li>Instale um aplicativo autenticador no celular, se ainda não tiver: Google Authenticator, Microsoft Authenticator, 1Password ou Bitwarden.</li>
        <li>No aplicativo, toque em adicionar e leia o QR code abaixo.</li>
        <li>Digite o código de 6 números que aparece para o Navid.</li>
      </ol>
      <div className="row wrap" style={{ gap: 20, alignItems: "flex-start" }}>
        <Qr uri={qr.uri} />
        <div className="col" style={{ gap: 6, maxWidth: 300 }}>
          <span className="small muted">Não dá para ler o QR code? Digite esta chave no aplicativo:</span>
          <code style={{ wordBreak: "break-all", fontSize: 15 }}>{qr.segredo.match(/.{1,4}/g)?.join(" ")}</code>
        </div>
      </div>
      <Field label="Código do aplicativo">
        <input className="input codigo" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]*" placeholder="000000" value={codigo}
          onChange={(e) => setCodigo(e.target.value.replace(/\D/g, "").slice(0, 6))} autoFocus />
      </Field>
      {err && <p className="note small" role="alert">{err}</p>}
      <div className="row wrap">
        <button type="submit" className="btn primary" disabled={busy || codigo.length < 6}>{busy ? "Conferindo" : "Ligar"}</button>
        <button type="button" className="btn ghost" onClick={() => fim()}>Cancelar</button>
      </div>
    </form>
  );
}

/** New recovery codes (the password) or turning the app off (the password and a code). */
function Confirmar({ acao, fim }: { acao: "recuperacao" | "desligar"; fim: (codigos?: string[]) => void }) {
  const [senha, setSenha] = useState("");
  const [codigo, setCodigo] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const enviar = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setErr(null);
    try {
      const r = await api.post<DoisFatores>(acao === "desligar" ? "/conta/2fa/desativar" : "/conta/2fa/recuperacao", { senha, codigo });
      fim(r.codigos);
    } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  };
  return (
    <form className="form" onSubmit={enviar}>
      <p className="small muted">{acao === "desligar" ? "Sem o aplicativo, um aparelho novo volta a receber o código por e-mail." : "Os códigos de recuperação de antes param de valer."}</p>
      <Field label="Sua senha"><input className="input" type="password" required value={senha} onChange={(e) => setSenha(e.target.value)} autoComplete="current-password" autoFocus /></Field>
      {acao === "desligar" && <Field label="Código do aplicativo, ou um de recuperação"><input className="input" required value={codigo} onChange={(e) => setCodigo(e.target.value)} autoComplete="one-time-code" maxLength={9} /></Field>}
      {err && <p className="note small" role="alert">{err}</p>}
      <div className="row wrap">
        <button type="submit" className={`btn ${acao === "desligar" ? "danger" : "primary"}`} disabled={busy}>{busy ? "Conferindo" : acao === "desligar" ? "Desligar o aplicativo" : "Gerar códigos novos"}</button>
        <button type="button" className="btn ghost" onClick={() => fim()}>Cancelar</button>
      </div>
    </form>
  );
}

/** The password, changed from inside: the current one, then the new one twice. It changes in every consultório of the
 *  e-mail, the other devices leave the account and a notice goes to the e-mail. Psychologist, team and patient alike. */
export function TrocarSenha() {
  const toast = useToast();
  const vazio = { atual: "", nova: "", repetir: "" };
  const [f, setF] = useState(vazio);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const diferentes = f.repetir.length > 0 && f.nova !== f.repetir;
  const enviar = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setErr(null);
    try {
      await api.post("/conta/senha", { atual: f.atual, nova: f.nova });
      setF(vazio);
      toast("Senha trocada. Os outros aparelhos saíram da conta.");
    } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  };
  return (
    <section className="card col" style={{ gap: 14 }}>
      <h2 className="h3">Trocar a senha</h2>
      <form className="form" onSubmit={enviar}>
        <Field label="Senha atual"><input className="input" type="password" required value={f.atual} onChange={(e) => setF({ ...f, atual: e.target.value })} autoComplete="current-password" /></Field>
        <Field label="Senha nova" hint="Pelo menos 8 caracteres. Uma frase que só você conhece é mais forte que uma palavra com símbolos.">
          <input className="input" type="password" required minLength={8} value={f.nova} onChange={(e) => setF({ ...f, nova: e.target.value })} autoComplete="new-password" />
        </Field>
        <Field label="Repita a senha nova" hint={diferentes ? "As duas senhas novas ainda não são iguais." : undefined}>
          <input className="input" type="password" required value={f.repetir} onChange={(e) => setF({ ...f, repetir: e.target.value })} autoComplete="new-password" />
        </Field>
        {err && <p className="note small" role="alert">{err}</p>}
        <div><button type="submit" className="btn primary" disabled={busy || !f.atual || f.nova.length < 8 || f.nova !== f.repetir}>{busy ? "Trocando" : "Trocar a senha"}</button></div>
        <p className="small muted" style={{ margin: 0 }}>Os outros aparelhos em que a conta está aberta saem e entram de novo com a senha nova. Este continua conectado.</p>
      </form>
    </section>
  );
}

const ADIADO = "navid:autenticador-adiado";
const lerAdiado = () => { try { return Number(localStorage.getItem(ADIADO)) || 0; } catch { return 0; } };

/** On the psychologist's and the team's first screen until the authenticator app is on: the e-mail code depends on
 *  the inbox staying safe, the app doesn't. "Agora não" hides it for two weeks on this browser. */
export function AvisoAutenticador() {
  const { data } = useData<DoisFatores>("/conta/2fa");
  const [adiado, setAdiado] = useState(lerAdiado);
  if (!data || data.ativo || adiado > Date.now()) return null;
  const adiar = () => {
    const ate = Date.now() + 14 * 86400_000;
    try { localStorage.setItem(ADIADO, String(ate)); } catch { /* private mode: hidden until the page reloads */ }
    setAdiado(ate);
  };
  return (
    <section className="note brand row wrap" style={{ gap: 12, alignItems: "center", justifyContent: "space-between" }} aria-label="Proteja a sua conta">
      <span className="small" style={{ flex: "1 1 320px" }}><b>Proteja o acesso aos prontuários.</b> Ligue o aplicativo autenticador no seu celular: mesmo com a sua senha, ninguém entra sem o código dele.</span>
      <span className="row" style={{ gap: 8 }}>
        <a className="btn sm primary" href="/configuracoes?aba=seguranca" onClick={onLink("/configuracoes?aba=seguranca")}>Ligar agora</a>
        <button type="button" className="btn sm ghost" onClick={adiar}>Agora não</button>
      </span>
    </section>
  );
}

/** The patient's own account (/paciente/conta): the e-mail they enter with and the password. */
export function MinhaConta({ email }: { email: string }) {
  return (
    <div className="col" style={{ gap: 16, maxWidth: 720 }}>
      <section className="card col" style={{ gap: 6 }}>
        <h2 className="h3">Sua conta</h2>
        <p className="small" style={{ margin: 0 }}>Você entra com <b>{email}</b>. Se esquecer a senha, use "Esqueci a senha" na tela de entrada: o código chega nesse e-mail.</p>
      </section>
      <TrocarSenha />
    </div>
  );
}

/** Configurações, Segurança: the second step of the login. */
export function SegurancaAba() {
  const { data: d, error, reload } = useData<DoisFatores>("/conta/2fa");
  const toast = useToast();
  const [passo, setPasso] = useState<Passo>(null);
  const [codigos, setCodigos] = useState<string[] | null>(null);
  if (error && !d) return <ErrorBox msg={error} retry={reload} />;
  if (!d) return <Carregando />;
  const fim = (msg: string) => (novos?: string[]) => {
    setPasso(null);
    if (novos) { setCodigos(novos); toast(msg); }
    reload();
  };
  return (
    <div className="col" style={{ gap: 16, maxWidth: 720 }}>
      <section className="card col" style={{ gap: 14 }}>
        <div className="card-h">
          <h2 className="h3">Entrar em duas etapas</h2>
          {d.ativo ? <Chip tone="ok">Aplicativo autenticador</Chip> : d.email_codigo ? <Chip tone="brand">Código por e-mail</Chip> : <Chip tone="warn">Só a senha</Chip>}
        </div>
        <p className="small">Num aparelho novo, além da senha, o Navid pede um código. {d.ativo
          ? `O código vem do aplicativo autenticador no seu celular, ligado desde ${d.desde ? dmy(d.desde) : "hoje"}.`
          : d.email_codigo ? "Hoje ele vai para o seu e-mail. Com o aplicativo autenticador o código está sempre no seu celular, mesmo sem internet, e não depende de o e-mail chegar."
          : "Neste servidor os códigos por e-mail estão desligados. Ligue o aplicativo autenticador para proteger o prontuário dos seus pacientes."}</p>

        {codigos ? <CodigosRecuperacao codigos={codigos} fechar={() => setCodigos(null)} />
          : passo?.acao === "ligar" ? <Ligar trocar={d.ativo} fim={fim(d.ativo ? "Aplicativo trocado de celular." : "Aplicativo autenticador ligado.")} />
          : passo ? <Confirmar acao={passo.acao} fim={fim(passo.acao === "desligar" ? "Aplicativo autenticador desligado." : "Códigos de recuperação novos.")} />
          : d.ativo ? (
            <>
              <p className="small muted">{d.recuperacao === 0 ? "Você usou todos os códigos de recuperação. Gere novos." : `${d.recuperacao} ${d.recuperacao === 1 ? "código de recuperação restante" : "códigos de recuperação restantes"}.`}</p>
              <div className="row wrap">
                <button type="button" className="btn" onClick={() => setPasso({ acao: "recuperacao" })}>Gerar códigos de recuperação novos</button>
                <button type="button" className="btn" onClick={() => setPasso({ acao: "ligar" })}>Trocar de celular</button>
                <button type="button" className="btn ghost" onClick={() => setPasso({ acao: "desligar" })}>Desligar</button>
              </div>
            </>
          ) : <div><button type="button" className="btn primary" onClick={() => setPasso({ acao: "ligar" })}>Ligar o aplicativo autenticador</button></div>}
      </section>
      <TrocarSenha />
      <p className="small muted">Perdeu o celular e os códigos de recuperação? Fale com a equipe do Navid: depois de confirmar que é você, ela desliga o aplicativo e o próximo login recebe o código por e-mail.</p>
    </div>
  );
}
