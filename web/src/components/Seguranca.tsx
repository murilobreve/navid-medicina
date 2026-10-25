import { useEffect, useState, type FormEvent } from "react";
import { Copy, ExternalLink, LogOut } from "lucide-react";
import { useAcesso, useApp } from "../App";
import { api } from "../lib/api";
import { dm, first, hm, plural } from "../lib/format";
import { limparRascunhos } from "../lib/rascunho";
import { onLink } from "../lib/router";
import { Carregando, Chip, ErrorBox, Field, PageHead, useAction, useConfirmar, useData, useToast } from "./ui";
import { CampoSenha, SenhaNova, senhaPronta } from "./Senha";
import { LembretesPortal } from "./Lembretes";
import { AvisosAparelho } from "./Avisos";
import type { DoisFatores, Patient } from "../lib/types";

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

/** The secret in groups of four that never break in the middle, with a button to copy it whole. */
function Chave({ segredo }: { segredo: string }) {
  const toast = useToast();
  const copiar = () => navigator.clipboard.writeText(segredo).then(() => toast("Chave copiada. Cole no aplicativo autenticador."), () => toast("Não deu para copiar. Digite a chave no aplicativo.", true));
  return (
    <div className="col" style={{ gap: 8 }}>
      <code className="chave-2fa" aria-label={`Chave: ${segredo}`}>{(segredo.match(/.{1,4}/g) ?? []).map((g, i) => <span key={i}>{g}</span>)}</code>
      <div><button type="button" className="btn sm" onClick={copiar}><Copy size={14} aria-hidden />Copiar a chave</button></div>
    </div>
  );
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

/** Turning the app on: the password again, the QR code (or, on the phone itself, a button that opens the app), the first
 *  code, then the recovery codes. */
function Ligar({ trocar, fim }: { trocar: boolean; fim: (codigos?: string[]) => void }) {
  const [senha, setSenha] = useState("");
  const [qr, setQr] = useState<{ segredo: string; uri: string } | null>(null);
  const [codigo, setCodigo] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // a phone can't read a QR code on its own screen: there the app opens from a link, and the QR is for another device
  const [toque] = useState(() => window.matchMedia("(pointer: coarse)").matches);
  const run = async (e: FormEvent, fn: () => Promise<void>) => {
    e.preventDefault(); setBusy(true); setErr(null);
    try { await fn(); } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  };
  if (!qr) return (
    <form className="form" onSubmit={(e) => run(e, async () => setQr(await api.post<{ segredo: string; uri: string }>("/conta/2fa/iniciar", { senha })))}>
      <p className="small muted">{trocar ? "Para levar o aplicativo a um celular novo, confirme a sua senha. O celular antigo para de valer quando o novo estiver pronto." : "Primeiro, confirme a sua senha."}</p>
      <CampoSenha label="Sua senha" value={senha} set={setSenha} autoComplete="current-password" autoFocus />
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
        <li>{toque ? "Toque em Abrir no aplicativo autenticador, ou copie a chave e cole no aplicativo." : "No aplicativo, toque em adicionar e leia o QR code abaixo."}</li>
        <li>Digite o código de 6 números que aparece para o Navid.</li>
      </ol>
      {toque ? (
        <div className="col" style={{ gap: 12 }}>
          <div><a className="btn primary" href={qr.uri}><ExternalLink size={16} aria-hidden />Abrir no aplicativo autenticador</a></div>
          <span className="small muted">O botão não abriu o aplicativo? Copie a chave e cole no aplicativo, em adicionar e digitar a chave:</span>
          <Chave segredo={qr.segredo} />
          <details className="small">
            <summary>Está em outro aparelho? Mostrar o QR code</summary>
            <div style={{ marginTop: 10 }}><Qr uri={qr.uri} /></div>
          </details>
        </div>
      ) : (
        <div className="row wrap" style={{ gap: 20, alignItems: "flex-start" }}>
          <Qr uri={qr.uri} />
          <div className="col" style={{ gap: 6, maxWidth: 300 }}>
            <span className="small muted">Não dá para ler o QR code? Digite esta chave no aplicativo:</span>
            <Chave segredo={qr.segredo} />
          </div>
        </div>
      )}
      <Field label="Código do aplicativo">
        <input className="input codigo" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]*" placeholder="000000" value={codigo}
          onChange={(e) => setCodigo(e.target.value.replace(/\D/g, "").slice(0, 6))} autoFocus={!toque} />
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
      <CampoSenha label="Sua senha" value={senha} set={setSenha} autoComplete="current-password" autoFocus />
      {acao === "desligar" && <Field label="Código do aplicativo, ou um de recuperação"><input className="input" required value={codigo} onChange={(e) => setCodigo(e.target.value)} autoComplete="one-time-code" maxLength={9} /></Field>}
      {err && <p className="note small" role="alert">{err}</p>}
      <div className="row wrap">
        <button type="submit" className={`btn ${acao === "desligar" ? "danger" : "primary"}`} disabled={busy || !senha}>{busy ? "Conferindo" : acao === "desligar" ? "Desligar o aplicativo" : "Gerar códigos novos"}</button>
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
        <CampoSenha label="Senha atual" value={f.atual} set={(v) => setF({ ...f, atual: v })} autoComplete="current-password" />
        <SenhaNova label="Senha nova" hint="Pelo menos 8 caracteres. Uma frase que só você conhece é mais forte que uma palavra com símbolos."
          senha={f.nova} setSenha={(v) => setF({ ...f, nova: v })} repetir={f.repetir} setRepetir={(v) => setF({ ...f, repetir: v })} />
        {err && <p className="note small" role="alert">{err}</p>}
        <div><button type="submit" className="btn primary" disabled={busy || !f.atual || !senhaPronta(f.nova, f.repetir)}>{busy ? "Trocando" : "Trocar a senha"}</button></div>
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
  const acesso = useAcesso();
  const [adiado, setAdiado] = useState(lerAdiado);
  if (!data || data.ativo || adiado > Date.now()) return null;
  const adiar = () => {
    const ate = Date.now() + 14 * 86400_000;
    try { localStorage.setItem(ADIADO, String(ate)); } catch { /* private mode: hidden until the page reloads */ }
    setAdiado(ate);
  };
  return (
    <section className="note brand row wrap" style={{ gap: 12, alignItems: "center", justifyContent: "space-between" }} aria-label="Proteja a sua conta">
      <span className="small" style={{ flex: "1 1 320px" }}><b>{acesso.membro ? "Proteja o seu acesso à clínica." : "Proteja o acesso aos prontuários."}</b> Ligue o aplicativo autenticador no seu celular: mesmo com a sua senha, ninguém entra sem o código dele.</span>
      <span className="row" style={{ gap: 8 }}>
        <a className="btn sm primary" href="/configuracoes?aba=seguranca" onClick={onLink("/configuracoes?aba=seguranca")}>Ligar agora</a>
        <button type="button" className="btn sm ghost" onClick={adiar}>Agora não</button>
      </span>
    </section>
  );
}

const cpfComPontos = (c: string) => (/^\d{11}$/.test(c) ? `${c.slice(0, 3)}.${c.slice(3, 6)}.${c.slice(6, 9)}-${c.slice(9)}` : c);
const celularComDdd = (t: string) => { const d = t.replace(/\D/g, ""); return d.length === 11 ? `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}` : t; };

/** The patient's own account (/paciente/conta): their data as the clinic has it, the reminders, the password and leaving. */
export function MinhaConta({ email }: { email: string }) {
  const { user, pub } = useApp();
  const patientId = user?.papel === "pac" ? user.patient_id : null;
  const { data: p } = useData<Patient>(patientId ? `/patients/${patientId}` : null);
  const psi = first(pub?.perfil.nome || "") || "a clínica";
  const pac = user?.papel === "pac";
  const sair = () => {
    api.post("/auth/sair").catch(() => {}).finally(() => { limparRascunhos(); location.assign(user?.slug ? `/c/${user.slug}/entrar` : "/entrar"); });
  };
  const cpf = p?.responsavel_cpf ? `${cpfComPontos(p.responsavel_cpf)} (de ${p.responsavel_nome || "quem responde por você"})` : p?.cpf ? cpfComPontos(p.cpf) : "";
  return (
    <>
      <PageHead title="Minha conta" sub="Os seus dados, os lembretes e a sua senha." />
      <div className="col" style={{ gap: 16, maxWidth: 720, width: "100%", margin: "0 auto" }}>
        <section className="card col" style={{ gap: 10 }}>
          <h2 className="h3">Seus dados</h2>
          {!p ? <Carregando /> : (
            <dl className="conta-dados">
              <div><dt>Nome</dt><dd>{p.nome}</dd></div>
              <div><dt>Celular</dt><dd>{p.telefone ? celularComDdd(p.telefone) : "Não informado"}</dd></div>
              <div><dt>CPF do recibo</dt><dd>{cpf || "Não informado"}</dd></div>
              <div><dt>E-mail de acesso</dt><dd>{email}</dd></div>
            </dl>
          )}
          <p className="small muted" style={{ margin: 0 }}>Algum dado errado? Peça a correção a {psi}: é a clínica que cuida do seu cadastro. Se esquecer a senha, use "Esqueci a senha" na tela de entrada: o código chega no seu e-mail.</p>
        </section>
        {p && p.status !== "alta" && <LembretesPortal pid={p.id} w={p.whatsapp} psi={psi} />}
        <AvisosAparelho papel="pac" />
        <TrocarSenha />
        {pac && <button type="button" className="btn sair-conta" onClick={sair}><LogOut size={18} aria-hidden />Sair da conta</button>}
      </div>
    </>
  );
}

interface Aparelhos {
  sessoes: { id: string; desde: string; atual: boolean; aparelho: string; rede: string }[];
  confiaveis: number; este_confiavel: boolean;
  entradas: { quando: string; ok: boolean; aparelho: string; rede: string }[];
}

/** Where the account is open now, each one with Sair, all the others at once (a lost phone), and the latest logins. */
function AparelhosConta() {
  const { data: d, error, reload } = useData<Aparelhos>("/conta/aparelhos");
  const act = useAction();
  const confirmar = useConfirmar();
  const [todasSessoes, setTodasSessoes] = useState(false);
  if (error && !d) return <ErrorBox msg={error} retry={reload} />;
  if (!d) return <section className="card"><Carregando /></section>;
  const outros = d.sessoes.filter((s) => !s.atual).length;
  const VISIVEIS = 5;  // this one and the newest others; the rest on request
  const lista = todasSessoes ? d.sessoes : d.sessoes.slice(0, VISIVEIS);
  const confiaveisOutros = d.confiaveis - (d.este_confiavel ? 1 : 0);
  const todos = async () => {
    if (!await confirmar({ titulo: "Sair de todos os outros aparelhos?", perigo: true, confirmar: "Sair dos outros", cancelar: "Voltar",
      texto: "Cada um deles vai pedir o e-mail, a senha e o código para entrar de novo. Este aparelho continua conectado." })) return;
    await act(() => api.post("/conta/aparelhos/sair-dos-outros", {}), "Pronto. Só este aparelho continua na sua conta.");
  };
  return (
    <section className="card col" style={{ gap: 14 }}>
      <div className="card-h" style={{ marginBottom: 0 }}>
        <h2 className="h3">Aparelhos e sessões</h2>
        <Chip tone="outline">{plural(d.sessoes.length, "aparelho conectado", "aparelhos conectados")}</Chip>
      </div>
      <p className="small muted" style={{ margin: 0 }}>Onde a sua conta está aberta agora. Perdeu um celular ou entrou num computador que não é seu? Tire o aparelho daqui.</p>
      <ul className="aparelhos">
        {lista.map((s) => (
          <li key={s.id}>
            <span className="col" style={{ gap: 2, minWidth: 0 }}>
              <span className="row wrap" style={{ gap: 8 }}><b>{s.aparelho || "Aparelho não identificado"}</b>{s.atual && <Chip tone="ok">Este aparelho</Chip>}</span>
              <span className="tiny muted">Entrou em {dm(s.desde)} às {hm(s.desde)}{s.rede ? `, pela rede ${s.rede}` : ""}</span>
            </span>
            {!s.atual && <button type="button" className="btn sm" onClick={() => act(() => api.del(`/conta/aparelhos/${s.id}`), "Pronto. Esse aparelho saiu da sua conta.")}>Sair</button>}
          </li>
        ))}
      </ul>
      {d.sessoes.length > VISIVEIS && (
        <div><button type="button" className="linkbtn small" aria-expanded={todasSessoes} onClick={() => setTodasSessoes(!todasSessoes)}>
          {todasSessoes ? "Mostrar menos" : `Mostrar ${plural(d.sessoes.length - VISIVEIS, "outro aparelho", "outros aparelhos")}`}</button></div>
      )}
      <p className="small" style={{ margin: 0 }}>{d.confiaveis === 0 ? "Nenhum aparelho confiável: cada aparelho novo pede o código para entrar."
        : `${plural(d.confiaveis, "aparelho confiável entra", "aparelhos confiáveis entram")} sem pedir o código por 30 dias${d.este_confiavel ? ", este incluído" : ""}.`}</p>
      {(outros > 0 || confiaveisOutros > 0) && <div><button type="button" className="btn" onClick={todos}><LogOut size={16} aria-hidden />Sair de todos os outros aparelhos</button></div>}
      {d.entradas.length > 0 && (
        <div className="col" style={{ gap: 6 }}>
          <h3 className="small strong" style={{ margin: 0 }}>Últimas entradas</h3>
          <ul className="entradas">
            {d.entradas.map((e, i) => (
              <li key={i}>
                <span className="num">{dm(e.quando)} {hm(e.quando)}</span>
                <span>{e.ok ? "Entrou" : <span style={{ color: "var(--bad)" }}>Senha errada</span>}</span>
                <span className="muted ellipsis">{[e.aparelho, e.rede && `rede ${e.rede}`].filter(Boolean).join(", ")}</span>
              </li>
            ))}
          </ul>
          <p className="tiny muted" style={{ margin: 0 }}>Não reconhece uma entrada? Troque a senha: os outros aparelhos saem na hora.</p>
        </div>
      )}
    </section>
  );
}

/** Configurações, Segurança: the second step of the login, the devices, the password. */
export function SegurancaAba() {
  const { data: d, error, reload } = useData<DoisFatores>("/conta/2fa");
  const acesso = useAcesso();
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
          : `Neste servidor os códigos por e-mail estão desligados. Ligue o aplicativo autenticador para proteger ${acesso.membro ? "o seu acesso à clínica" : "o prontuário dos seus pacientes"}.`}</p>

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
      <AparelhosConta />
      {!acesso.membro && <AvisosAparelho papel="psi" />}
      <TrocarSenha />
      <p className="small muted">{acesso.membro
        ? "Perdeu o celular e os códigos de recuperação? Peça ajuda ao(à) responsável pela clínica: junto com a equipe do Navid, o aplicativo é desligado e o próximo login recebe o código por e-mail."
        : "Perdeu o celular e os códigos de recuperação? Fale com a equipe do Navid: depois de confirmar que é você, ela desliga o aplicativo e o próximo login recebe o código por e-mail."}</p>
    </div>
  );
}
