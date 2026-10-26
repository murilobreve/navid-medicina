import { lazy, Suspense, useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { MapPin } from "lucide-react";
import { api, type ApiError } from "../lib/api";
import { baixarTexto, vcard } from "../lib/vcard";
import { DIAS, DIAS_CURTOS, dm, first, hm, parse } from "../lib/format";
import { navigate, onLink, useLocation } from "../lib/router";
import { aplicarMarca, aplicarTemaPaciente, lerPrevia, limparPrevia, menor, PALETAS, textoModalidade, type Marca } from "../lib/marca";
import { Field } from "../components/ui";
import { CampoSenha, SenhaNova, senhaPronta } from "../components/Senha";
import { Assinatura, Cena } from "../components/Desenhos";
import { AbordagensPicker } from "../components/Abordagens";
import { BoasVindas, Capa, FeitoCom, Galeria, QuemAtende, Retrato } from "../components/Marca";
import type { AbordagemResumo, CadastroIniciado, Entrada, Enviado, LivresPublicos, Reenviado, User } from "../lib/types";
import { LinksLegais } from "../components/LinksLegais";
// the consultório's own site, when it has one published: loaded only then
const SitePublico = lazy(() => import("./Site").then((m) => ({ default: m.SitePublico })));

// the Terms and the Privacy Policy under every door: in their own module, since the patient's space shows them too
export { LinksLegais };

/** Where the sign-up is: "1 Seus dados · 2 Confirmação · 3 Abordagens" (no Confirmação when no code is sent). */
function Passos({ atual, total }: { atual: number; total: number }) {
  const nomes = total === 3 ? ["Seus dados", "Confirmação", "Abordagens"] : ["Seus dados", "Abordagens"];
  return (
    <ol className="passos" aria-label={`Passo ${atual} de ${total}`}>
      {nomes.map((n, i) => <li key={n} className={i + 1 === atual ? "on" : i + 1 < atual ? "feito" : undefined} aria-current={i + 1 === atual ? "step" : undefined}><b>{i + 1}</b>{n}</li>)}
    </ol>
  );
}

/** Navid's own doors (entrar, criar): the consultório at night on the left, the form on the right (`largo`: a wider
 *  form, for the approaches). A patient's door (the invite) keeps the consultório's own name and colours on one card,
 *  and the wide steps too. `aba`: the browser tab's title. */
function Frame({ title, sub, children, wide, largo, marca, aba, passos }: { title: string; sub?: ReactNode; children: ReactNode; wide?: boolean; largo?: boolean;
  marca?: Marca | null; aba?: string; passos?: { atual: number; total: number } }) {
  useEffect(() => { aplicarMarca(marca ?? null); }, [marca]);
  useEffect(() => { document.title = aba ?? (marca ? marca.nome_consultorio : "Navid"); }, [aba, marca]);
  if (!marca && !wide) return (
    <div className={`auth-dupla ${largo ? "largo" : ""}`}>
      <aside className="auth-arte" aria-hidden="true">
        <Cena nome="consultorio-noite" />
        <h2>Um espaço para o seu trabalho.</h2>
        <p>A clínica organizada para você estar presente em cada encontro.</p>
      </aside>
      <main className="auth-form" id="conteudo">
        <a href="/" onClick={onLink("/")} aria-label="Navid, página inicial"><Assinatura largura={130} /></a>
        {passos && <Passos {...passos} />}
        <div className="col" style={{ gap: 8 }}>
          <h1>{title}</h1>
          {sub && <div className="muted">{sub}</div>}
        </div>
        {children}
        <LinksLegais />
      </main>
    </div>
  );
  const comCapa = !!marca && marca.estilo?.pagina !== "simples";
  return (
    <div className={`auth-wrap ${comCapa ? "com-capa" : ""} ${marca ? "com-marca" : ""}`}>
      {comCapa && marca && <Capa m={marca} className="auth-capa" />}
      {marca ? (
        <div className="auth-lockup c"><Retrato m={marca} size={44} /><span className="col" style={{ gap: 0 }}><b>{marca.nome_consultorio}</b>{marca.crp && <span className="tiny muted">{marca.nome}, CRP {marca.crp}</span>}</span></div>
      ) : (
        <a className="auth-lockup" href="/" onClick={onLink("/")} aria-label="Navid, página inicial"><Assinatura largura={130} /></a>
      )}
      <main className={`auth-card card ${wide ? "wide" : ""}`} id="conteudo">
        <div className="col" style={{ gap: 6, marginBottom: 18 }}>
          <h1 style={{ fontSize: 30 }}>{title}</h1>
          {sub && <div className="muted">{sub}</div>}
        </div>
        {children}
      </main>
      <div className="auth-pe">{marca && <FeitoCom />}<LinksLegais /></div>
    </div>
  );
}

function useSubmit(fn: () => Promise<unknown>, done: () => void) {
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setErr(null);
    try { await fn(); done(); } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  };
  return { err, busy, submit, limpar: () => setErr(null) };
}

const Err = ({ msg, id }: { msg: string | null; id?: string }) => msg ? <p className="note" role="alert" id={id} tabIndex={id ? -1 : undefined} style={{ background: "var(--bad-soft)", borderColor: "transparent", color: "var(--bad)" }}>{msg}</p> : null;
const Ok = ({ msg }: { msg: string }) => msg ? <p className="note small" role="status" style={{ margin: 0, background: "var(--ok-soft)", borderColor: "transparent", color: "var(--ok)" }}>{msg}</p> : null;

/** sessionStorage, for what survives a reload of the tab only (never a password). A private window may refuse it. */
function guardado<T>(chave: string): T | null {
  try { return JSON.parse(sessionStorage.getItem(chave) ?? "null") as T | null; } catch { return null; }
}
function guardar(chave: string, valor: unknown) {
  try { if (valor === null) sessionStorage.removeItem(chave); else sessionStorage.setItem(chave, JSON.stringify(valor)); } catch { /* private window */ }
}

/** Six digits from an e-mail or an SMS: the phone's keyboard of numbers, and the code from the SMS offered above it. */
function CodigoInput({ value, set, label, autoFocus }: { value: string; set: (v: string) => void; label: string; autoFocus?: boolean }) {
  return <input className="input codigo" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]*" aria-label={label} placeholder="000000"
    value={value} onChange={(e) => set(e.target.value.replace(/\D/g, "").slice(0, 6))} autoFocus={autoFocus} />;
}

/** The seconds left before new codes can be asked for. */
function useEspera(inicial: number) {
  const [fim, setFim] = useState(() => Date.now() + inicial * 1000);
  const [, tick] = useState(0);
  useEffect(() => { const t = window.setInterval(() => tick((x) => x + 1), 1000); return () => window.clearInterval(t); }, []);
  return { s: Math.max(0, Math.ceil((fim - Date.now()) / 1000)), reiniciar: (seg: number) => setFim(Date.now() + seg * 1000) };
}

/** A code that didn't go out (the server's e-mail or SMS isn't set up, or failed): say so instead of leaving them waiting. */
function FalhaEnvio({ enviado, teste }: { enviado?: Enviado; teste: boolean }) {
  if (teste || !enviado) return null;
  const falhou = [enviado.email === false && "o e-mail", enviado.sms === false && "o SMS"].filter(Boolean);
  if (!falhou.length) return null;
  return <p className="note small">Não conseguimos mandar {falhou.join(" e ")} agora. Tente reenviar daqui a pouco. Se continuar, fale com a equipe do Navid.</p>;
}

function Reenviar({ espera, onClick, rotulo }: { espera: { s: number }; onClick: () => void; rotulo: string }) {
  return <button type="button" className="btn ghost" disabled={espera.s > 0} onClick={onClick}>{espera.s > 0 ? `${rotulo} em ${espera.s} s` : rotulo}</button>;
}

/** Sign-up, step 2: the code sent to the e-mail and the one sent by SMS (only the e-mail's when the server sends no SMS). */
function ConfirmarCadastro({ cad, voltar, pronto, total }: { cad: CadastroIniciado; voltar: () => void; pronto: () => void; total: number }) {
  const sms = cad.sms !== false;
  const [c, setC] = useState({ email: "", celular: "" });
  const [teste, setTeste] = useState(cad.codigos);
  const [enviado, setEnviado] = useState(cad.enviado);
  const [novo, setNovo] = useState<string | null>(null);
  const espera = useEspera(cad.espera ?? 60);
  const s = useSubmit(() => api.post("/auth/cadastro/confirmar", { cadastro: cad.cadastro, codigo_email: c.email, codigo_celular: c.celular }), pronto);
  const reenviar = async () => {
    setNovo(null);
    try {
      const r = await api.post<Reenviado>("/auth/cadastro/reenviar", { cadastro: cad.cadastro });
      setEnviado(r.enviado); setTeste(r.codigos && { ...teste, ...r.codigos }); espera.reiniciar(r.espera);
      // the old codes stopped working: the boxes start empty (a confirmed channel keeps its code, nothing new went to it)
      setC((x) => ({ email: r.enviado.email === null ? x.email : "", celular: r.enviado.sms === null ? x.celular : "" }));
      setNovo("Mandamos códigos novos. Os anteriores não valem mais.");
    } catch (e) { setNovo((e as Error).message); }
  };
  return (
    <Frame aba="Criar clínica | Navid" passos={{ atual: 2, total }} title={sms ? "Confirme o seu e‑mail e o seu celular" : "Confirme o seu e‑mail"}
      sub={sms ? "Mandamos um código de 6 números para cada um. Eles valem por 15 minutos." : "Mandamos um código de 6 números para o seu e-mail. Ele vale por 15 minutos."}>
      <form className="form" onSubmit={s.submit}>
        {teste && <p className="note brand small"><b>Modo de teste.</b> O código do e-mail é {teste.email ?? "o mesmo de antes"}{sms ? ` e o do celular é ${teste.celular ?? "o mesmo de antes"}` : ""}.</p>}
        <Field label={`Código do e-mail, enviado para ${cad.email}`}><CodigoInput label="Código do e-mail" value={c.email} set={(v) => setC({ ...c, email: v })} autoFocus /></Field>
        {sms && <Field label={`Código do SMS, enviado para ${cad.celular}`}><CodigoInput label="Código do SMS" value={c.celular} set={(v) => setC({ ...c, celular: v })} /></Field>}
        <FalhaEnvio enviado={enviado} teste={!!teste} />
        {novo && <p className="small muted" role="status">{novo}</p>}
        <Err msg={s.err} />
        <button type="submit" className="btn primary lg" disabled={s.busy || c.email.length < 6 || (sms && c.celular.length < 6)}>{s.busy ? "Conferindo" : "Confirmar e continuar"}</button>
        <div className="row wrap" style={{ justifyContent: "space-between" }}>
          <button type="button" className="btn ghost" onClick={voltar}>Voltar</button>
          <Reenviar espera={espera} onClick={reenviar} rotulo={sms ? "Reenviar os códigos" : "Reenviar o código"} />
        </div>
        <span className="tiny muted" style={{ textAlign: "center" }}>Não chegou? Confira o lixo eletrônico{sms ? " e se o celular está certo" : ""}.</span>
      </form>
    </Frame>
  );
}

type CampoCadastro = "nome" | "email" | "celular" | "codigo";
/** Which field a refusal is about, so the message sits under it and the field gets the focus (the server answers text only). */
function campoDoErro(msg: string | null): CampoCadastro | null {
  if (!msg) return null;
  if (/celular/i.test(msg)) return "celular";
  if (/código de cadastro/i.test(msg)) return "codigo";
  if (/e-mail/i.test(msg)) return "email";
  if (/seu nome/i.test(msg)) return "nome";
  return null;
}
/** A Brazilian mobile with its area code, typed any way: (21) 98765-4100, 21987654100, +55 21 98765-4100 (plano.celular). */
const celularOk = (v: string) => { const d = v.replace(/\D/g, ""); return /^\d\d9\d{8}$/.test(d.length === 13 && d.startsWith("55") ? d.slice(2) : d); };

/** What a reload of the sign-up keeps (sessionStorage, never the password): the first step's fields and, for half an
 *  hour, the codes' step, so a reload on step 2 doesn't send another SMS. */
const CADASTRO = "navid:cadastro";
type CadastroGuardado = { f: Record<string, string | boolean>; cad: CadastroIniciado | null; passo: number; confirmado: { email: string; celular: string } | null; em: number };

/** A psychologist's own consultório: the account, the e-mail and the phone confirmed by codes, then the approaches.
 *  The free month starts with it, without a card. */
export function Setup({ onDone, codigo, sms = true, cobranca = false }: { onDone: () => void; codigo?: boolean; sms?: boolean; cobranca?: boolean }) {
  const previa = useState(lerPrevia)[0];  // what was tried in "Ver como fica o seu", if anything
  const salvo = useState(() => { const g = guardado<CadastroGuardado>(CADASTRO); return g && Date.now() - g.em < 30 * 60000 ? g : null; })[0];
  const [f, setF] = useState({ nome: "", nome_consultorio: previa?.nome ?? "", crp: "", email: "", celular: "", termos: false, ...salvo?.f, senha: "", codigo: "" });
  const [repetir, setRepetir] = useState("");
  const [abs, setAbs] = useState<string[]>([]);
  const [cat, setCat] = useState<AbordagemResumo[] | null>(null);
  const [passo, setPasso] = useState<1 | 2 | 3>(salvo?.passo === 2 && salvo.cad ? 2 : 1);
  const [cad, setCad] = useState<CadastroIniciado | null>(salvo?.cad ?? null);
  // the e-mail and the phone already confirmed: going back to fix the name doesn't send new codes
  const [confirmado, setConfirmado] = useState<{ email: string; celular: string } | null>(salvo?.confirmado ?? null);
  // patients and agenda in another system: the consultório opens on Importar dados (the first import is free)
  const [trazer, setTrazer] = useState(false);
  const total = cad && !cad.dois_fatores ? 2 : 3;
  const carregarAbordagens = useCallback(() => { setCat(null); api.get<AbordagemResumo[]>("/abordagens").then(setCat, () => setCat([])); }, []);
  useEffect(carregarAbordagens, [carregarAbordagens]);
  useEffect(() => { guardar(CADASTRO, { f: { ...f, senha: "", codigo: "" }, cad, passo, confirmado, em: Date.now() }); }, [f, cad, passo, confirmado]);
  useEffect(() => { window.scrollTo(0, 0); }, [passo]);  // each step starts at its title, not where the last button was
  const ini = useSubmit(async () => {
    if (!celularOk(f.celular)) throw new Error("Escreva o celular com DDD, por exemplo (11) 98765-4321.");
    if (confirmado && confirmado.email === f.email && confirmado.celular === f.celular) { setPasso(3); return; }
    const r = await api.post<CadastroIniciado>("/auth/cadastro/iniciar", f);
    setCad(r); setConfirmado(null); setPasso(r.dois_fatores ? 2 : 3);
  }, () => {});
  const campo = campoDoErro(ini.err);
  useEffect(() => { if (campo) document.getElementById(`cad-${campo}`)?.focus(); }, [campo, ini.err]);
  // the refusal under its field, in the field's red; typing there again clears it
  const erroDe = (c: CampoCadastro) => (campo === c ? ini.err : null) ?? undefined;
  const mudar = (c: CampoCadastro, v: Partial<typeof f>) => { setF({ ...f, ...v }); if (campo === c) ini.limpar(); };
  const s = useSubmit(async () => {
    await api.post("/auth/criar-consultorio", { ...f, abordagens: abs, cadastro: cad?.cadastro });
    guardar(CADASTRO, null);
    const cor = previa && PALETAS[previa.paleta];
    if (previa) {
      await api.put("/profile", { ...(cor ? { cor: cor.cor, cor_escura: cor.cor_escura } : {}),
        ...(previa.logo ? { foto: previa.logo, foto_tipo: "logo" } : {}), ...(previa.foto_psi ? { foto_psi: previa.foto_psi } : {}) });
      limparPrevia();
    }
  }, () => { navigate(trazer ? "/importar?inicio=1" : "/", true); onDone(); });
  // on a phone the last step's buttons stay at the bottom while the refusal sits far above them, past the approaches
  useEffect(() => {
    const el = s.err ? document.getElementById("erro-criar") : null;
    if (!el) return;
    const r = el.getBoundingClientRect();
    if (r.top < 0 || r.bottom > window.innerHeight - 96) el.scrollIntoView({ block: "center" });
    el.focus({ preventScroll: true });
  }, [s.err]);
  // after a reload the password is gone (it is never kept): the codes' step leads back to it, then to the approaches
  if (passo === 2 && cad) return <ConfirmarCadastro cad={cad} total={total} voltar={() => setPasso(1)} pronto={() => { setConfirmado({ email: f.email, celular: f.celular }); setPasso(f.senha ? 3 : 1); }} />;
  if (passo === 3) return (
    <Frame largo aba="Criar clínica | Navid" passos={{ atual: total, total }} title="Como você atende?" sub="Escolha uma ou mais abordagens. A clínica se ajusta a cada uma: modelos do prontuário, formulação do caso, roteiro da sessão, tarefas e o que o paciente preenche no celular.">
      <form className="form" onSubmit={s.submit}>
        {cat === null ? <p className="muted">Carregando as abordagens.</p>
          : cat.length === 0 ? <div className="note small row wrap" role="alert" style={{ justifyContent: "space-between" }}>Não deu para carregar as abordagens.<button type="button" className="btn sm" onClick={carregarAbordagens}>Tentar de novo</button></div>
          : <AbordagensPicker catalogo={cat} value={abs} onChange={setAbs} />}
        <p className="small muted">{abs.length === 0 ? "Escolha pelo menos uma." : abs.length === 1 ? "Todos os pacientes ficam nessa abordagem." : "A principal é a que os pacientes novos recebem. Em cada paciente você escolhe a dele."}</p>
        <label className="trazer-dados">
          <input type="checkbox" checked={trazer} onChange={(e) => setTrazer(e.target.checked)} />
          <span className="col" style={{ gap: 2 }}>
            <b>Já tenho pacientes e agenda em outro sistema ou planilha</b>
            <span className="small muted">Depois de criar, você traz tudo de uma vez: planilhas, exportações, fotos da agenda. A primeira importação é grátis.</span>
          </span>
        </label>
        <Err msg={s.err} id="erro-criar" />
        <div className="acoes-fixas">
          <button type="button" className="btn lg" onClick={() => setPasso(1)}>Voltar</button>
          <button type="submit" className="btn primary lg" disabled={s.busy || abs.length === 0}>{s.busy ? "Criando" : cobranca ? "Criar clínica e começar os 30 dias grátis" : "Criar minha clínica"}</button>
        </div>
      </form>
    </Frame>
  );
  return (
    <Frame aba="Criar clínica | Navid" passos={{ atual: 1, total }} title="Sua clínica começa aqui" sub={<><b className="selo-gratis">{cobranca ? "30 dias grátis, sem cartão." : "Gratuito durante a fase de testes."}</b></>}>
      <form className="form" onSubmit={ini.submit}>
        {previa && <p className="note small">A clínica vai nascer com o nome, as cores{previa.logo ? ", o ícone" : ""}{previa.foto_psi ? " e a sua foto" : ""} que você montou na prévia. Dá para mudar depois em Configurações, Aparência.</p>}
        {confirmado && !f.senha && <p className="note brand small" role="status" style={{ margin: 0 }}>O seu e-mail{confirmado.celular && sms ? " e o seu celular já estão confirmados" : " já está confirmado"}. A senha não fica guardada no navegador: crie de novo para continuar.</p>}
        <Field label="Seu nome profissional" hint={erroDe("nome")}><input id="cad-nome" className={`input ${erroDe("nome") ? "erro" : ""}`} aria-invalid={!!erroDe("nome")} required value={f.nome} onChange={(e) => mudar("nome", { nome: e.target.value })} autoComplete="name" autoFocus /></Field>
        <Field label="Nome da clínica (opcional)" hint="Como os pacientes vão ver. Sem nome, aparece o seu."><input className="input" value={f.nome_consultorio} onChange={(e) => setF({ ...f, nome_consultorio: e.target.value })} placeholder={f.nome ? `Clínica ${f.nome}` : "Espaço Terapêutico Ipê"} /></Field>
        <Field label="CRP (opcional)" hint="Região e número, por exemplo 06/123456."><input className="input" value={f.crp} onChange={(e) => setF({ ...f, crp: e.target.value })} /></Field>
        <Field label="E-mail" hint={erroDe("email")}><input id="cad-email" className={`input ${erroDe("email") ? "erro" : ""}`} aria-invalid={!!erroDe("email")} type="email" required value={f.email} onChange={(e) => mudar("email", { email: e.target.value })} autoComplete="email" /></Field>
        <Field label="Celular (WhatsApp)" hint={erroDe("celular") ?? (sms ? "Com DDD. Mandamos um código por SMS para confirmar." : "Com DDD.")}>
          <input id="cad-celular" className={`input ${erroDe("celular") ? "erro" : ""}`} aria-invalid={!!erroDe("celular")} type="tel" inputMode="tel" required value={f.celular} onChange={(e) => mudar("celular", { celular: e.target.value })} autoComplete="tel-national" placeholder="(11) 98765-4321" />
        </Field>
        <SenhaNova label="Senha" senha={f.senha} setSenha={(v) => setF({ ...f, senha: v })} repetir={repetir} setRepetir={setRepetir} />
        {codigo && <Field label="Código de cadastro" hint={erroDe("codigo") ?? "Este Navid ainda está em teste: peça o código a quem administra."}><input id="cad-codigo" className={`input ${erroDe("codigo") ? "erro" : ""}`} aria-invalid={!!erroDe("codigo")} required value={f.codigo} onChange={(e) => mudar("codigo", { codigo: e.target.value })} /></Field>}
        <label className="aceite">
          <input type="checkbox" required checked={f.termos} onChange={(e) => setF({ ...f, termos: e.target.checked })} />
          <span>Li e aceito os <a href="/termos" target="_blank" rel="noopener">Termos de Uso</a> e a <a href="/privacidade" target="_blank" rel="noopener">Política de Privacidade</a> do Navid.</span>
        </label>
        {!campo && <Err msg={ini.err} />}
        <button type="submit" className="btn primary lg" disabled={ini.busy}>{ini.busy ? "Enviando os códigos" : "Continuar"}</button>
        <span className="tiny muted" style={{ textAlign: "center" }}>Já tem clínica? <a className="link-alvo" href="/entrar" onClick={onLink("/entrar")}>Entrar</a></span>
      </form>
    </Frame>
  );
}

/** A psychologist's login from a device not trusted yet: the authenticator app's code (or a recovery code), or the code
 *  sent to the e-mail and the phone. */
function SegundoFator({ fator, voltar, pronto, novoCodigo }: { fator: Entrada & { mesmo?: boolean }; voltar: () => void; pronto: () => void; novoCodigo: (codigo?: string) => void }) {
  const app = fator.metodo === "app";
  const [rec, setRec] = useState(false);  // a recovery code in place of the app's
  const [codigo, setCodigo] = useState("");
  const [confiar, setConfiar] = useState(false);
  const [teste, setTeste] = useState(fator.codigo);
  const [enviado, setEnviado] = useState(fator.enviado);
  // back and in again a moment later: the code sent then still works, nothing new went out
  const [novo, setNovo] = useState<string | null>(fator.mesmo ? "O código que mandamos há pouco continua valendo." : null);
  const espera = useEspera(fator.espera ?? 60);
  const s = useSubmit(() => api.post("/auth/entrar/codigo", { login: fator.login, codigo, confiar }), pronto);
  const reenviar = async () => {
    setNovo(null);
    try {
      const r = await api.post<Reenviado>("/auth/entrar/reenviar", { login: fator.login });
      setEnviado(r.enviado); setTeste(r.codigo); espera.reiniciar(r.espera); setCodigo(""); novoCodigo(r.codigo);
      setNovo("Mandamos um código novo. O anterior não vale mais.");
    } catch (e) { setNovo((e as Error).message); }
  };
  const pronto_ = rec ? codigo.replace(/[^a-z0-9]/gi, "").length === 8 : codigo.length === 6;
  return (
    <form className="form" onSubmit={s.submit}>
      {app ? (
        <div className="col" style={{ gap: 4 }}>
          <p>{rec ? "Digite um dos seus códigos de recuperação." : "Abra o aplicativo autenticador e digite o código de 6 números do Navid."}</p>
          <span className="small muted">{rec ? "Cada código de recuperação funciona uma vez." : "Sem o celular? Use um dos códigos de recuperação que você guardou."}</span>
        </div>
      ) : (
        <div className="col" style={{ gap: 4 }}>
          <p>Digite o código que enviamos para {fator.celular ? "o seu e-mail e o seu celular" : "o seu e-mail"}.</p>
          <span className="small muted">{fator.email}{fator.celular ? ` e ${fator.celular}. É o mesmo código nos dois e vale` : ". Ele vale"} por 15 minutos.</span>
        </div>
      )}
      {teste && <p className="note brand small"><b>Modo de teste.</b> O código é {teste}.</p>}
      {rec ? <Field label="Código de recuperação"><input className="input" value={codigo} onChange={(e) => setCodigo(e.target.value.slice(0, 9))} autoComplete="off" autoCapitalize="none" spellCheck={false} placeholder="abcd-efgh" autoFocus /></Field>
        : <Field label={app ? "Código do aplicativo" : "Código"}><CodigoInput label={app ? "Código do aplicativo" : "Código"} value={codigo} set={setCodigo} autoFocus /></Field>}
      <label className="aceite">
        <input type="checkbox" checked={confiar} onChange={(e) => setConfiar(e.target.checked)} />
        <span className="col" style={{ gap: 2 }}>Confiar neste aparelho por 30 dias<span className="tiny muted">Assim ele não pede código. Não marque em computador compartilhado.</span></span>
      </label>
      <FalhaEnvio enviado={enviado} teste={!!teste} />
      {novo && <p className="small muted" role="status">{novo}</p>}
      <Err msg={s.err} />
      <button type="submit" className="btn primary lg" disabled={s.busy || !pronto_}>{s.busy ? "Entrando" : "Entrar"}</button>
      <div className="row wrap" style={{ justifyContent: "space-between" }}>
        <button type="button" className="btn ghost" onClick={voltar}>Voltar</button>
        {app ? <button type="button" className="btn ghost" onClick={() => { setRec(!rec); setCodigo(""); }}>{rec ? "Usar o código do aplicativo" : "Usar um código de recuperação"}</button>
          : <Reenviar espera={espera} onClick={reenviar} rotulo="Reenviar código" />}
      </div>
    </form>
  );
}

type PedidoSenha = { pedido: string; email: string; minutos: number; espera: number; codigo?: string };

/** "Esqueci a senha": the e-mail, then the code that went to it and the new password. The same for psychologists and
 *  patients; the password changes in every consultório of that e-mail. */
function EsqueciSenha({ email: inicial, voltar }: { email: string; voltar: (email: string, aviso?: string) => void }) {
  const [email, setEmail] = useState(inicial);
  const [p, setP] = useState<PedidoSenha | null>(null);
  const [f, setF] = useState({ codigo: "", senha: "" });
  const [repetir, setRepetir] = useState("");
  const [novo, setNovo] = useState<string | null>(null);
  const espera = useEspera(0);
  const pedir = useSubmit(async () => {
    const r = await api.post<PedidoSenha>("/auth/senha/pedir", { email });
    // asking again keeps the new password being typed; only the old code goes
    if (p) { setF((x) => ({ ...x, codigo: "" })); setNovo("Mandamos um código novo. O anterior não vale mais."); }
    else { setF({ codigo: "", senha: "" }); setRepetir(""); setNovo(null); }
    setP(r); espera.reiniciar(r.espera);
  }, () => {});
  const trocar = useSubmit(() => api.post("/auth/senha/trocar", { pedido: p?.pedido, codigo: f.codigo, senha: f.senha }),
    () => voltar(email, "Senha nova criada. Entre com ela."));
  if (!p) return (
    <form className="form" onSubmit={pedir.submit}>
      <p className="small muted" style={{ margin: 0 }}>Escreva o e-mail da sua conta. Mandamos um código para você criar uma senha nova.</p>
      <Field label="E-mail"><input className="input" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" autoFocus /></Field>
      <Err msg={pedir.err} />
      <button type="submit" className="btn primary lg" disabled={pedir.busy}>{pedir.busy ? "Enviando" : "Enviar o código"}</button>
      <button type="button" className="btn ghost" onClick={() => voltar(email)}>Voltar para entrar</button>
    </form>
  );
  return (
    <form className="form" onSubmit={trocar.submit}>
      <p className="small muted" style={{ margin: 0 }}>Se houver uma conta com {p.email}, o código chegou nesse e-mail. Ele vale por {p.minutos} minutos. Confira também o lixo eletrônico.{" "}
        <button type="button" className="linkbtn" onClick={() => { setP(null); setNovo(null); trocar.limpar(); }}>Usar outro e-mail</button></p>
      {p.codigo && <p className="note brand small"><b>Modo de teste.</b> O código é {p.codigo}.</p>}
      <Field label="Código"><CodigoInput label="Código" value={f.codigo} set={(v) => setF({ ...f, codigo: v })} autoFocus /></Field>
      <SenhaNova label="Senha nova" senha={f.senha} setSenha={(v) => setF({ ...f, senha: v })} repetir={repetir} setRepetir={setRepetir} />
      {novo && <p className="small muted" role="status">{novo}</p>}
      <Err msg={trocar.err ?? pedir.err} />
      <button type="submit" className="btn primary lg" disabled={trocar.busy || f.codigo.length !== 6}>{trocar.busy ? "Trocando" : "Criar a senha nova"}</button>
      <div className="row wrap" style={{ justifyContent: "space-between" }}>
        <button type="button" className="btn ghost" onClick={() => voltar(email)}>Voltar para entrar</button>
        <Reenviar espera={espera} rotulo="Pedir outro código" onClick={() => pedir.submit({ preventDefault() {} } as FormEvent)} />
      </div>
    </form>
  );
}

/** `mesmo`: the same e-mail again within the minute, so the code already sent stands (the server can't show it twice). */
type CodigoConvite = { confirmar: true; email: string; minutos: number; espera: number; enviado?: boolean; codigo?: string; mesmo?: boolean };
const pediuCodigo = (r: unknown): r is CodigoConvite => !!r && typeof r === "object" && "confirmar" in r;

/** An invite's last step (a patient's, a team member's): the code that went to the e-mail. The account is made only
 *  once it's right, so "Esqueci a senha" and the login codes reach this person. "Reenviar" sends the form again. */
function CodigoDoConvite({ pedido, marca, enviar, voltar, voltarRotulo, pronto, onNovo }: { pedido: CodigoConvite; marca: Marca; enviar: (codigo?: string, pular?: boolean) => Promise<unknown>;
  voltar: () => void; voltarRotulo: string; pronto: () => void; onNovo?: (p: CodigoConvite) => void }) {
  const [p, setP] = useState(pedido);
  const [codigo, setCodigo] = useState("");
  const [novo, setNovo] = useState<string | null>(pedido.mesmo ? "O código que mandamos continua valendo." : null);
  const espera = useEspera(pedido.espera);
  const s = useSubmit(() => enviar(codigo), pronto);
  // the e-mail did not go out (the server's mail is down): the account is made without the code, never a dead end
  const semCodigo = useSubmit(() => enviar(undefined, true), pronto);
  const falhou = p.enviado === false && !p.codigo;
  const reenviar = async () => {
    setNovo(null);
    try {
      const r = await enviar();
      if (pediuCodigo(r) && r.mesmo) { espera.reiniciar(r.espera); setNovo("O código que mandamos continua valendo."); }
      else if (pediuCodigo(r)) { setP(r); setCodigo(""); espera.reiniciar(r.espera); onNovo?.(r); setNovo("Mandamos um código novo. O anterior não vale mais."); }
    } catch (e) { setNovo((e as Error).message); }
  };
  return (
    <Frame marca={marca} aba={`Convite | ${marca.nome_consultorio}`} title="Confirme o seu e‑mail" sub={falhou
      ? `Não conseguimos mandar o código para ${p.email} agora. Você pode criar a conta mesmo assim.`
      : `Mandamos um código de 6 números para ${p.email}. Ele vale por ${p.minutos} minutos.`}>
      <form className="form" onSubmit={s.submit}>
        {p.codigo && <p className="note brand small"><b>Modo de teste.</b> O código é {p.codigo}.</p>}
        {falhou && <>
          <button type="button" className="btn primary lg" disabled={semCodigo.busy} onClick={semCodigo.submit}>{semCodigo.busy ? "Criando" : "Criar a conta sem o código"}</button>
          <Err msg={semCodigo.err} />
          <p className="tiny muted" style={{ margin: 0 }}>Se o código chegar depois, também pode digitar aqui embaixo.</p>
        </>}
        <Field label="Código do e-mail"><CodigoInput label="Código do e-mail" value={codigo} set={setCodigo} autoFocus={!falhou} /></Field>
        {novo && <p className="small muted" role="status">{novo}</p>}
        <Err msg={s.err} />
        <button type="submit" className={`btn ${falhou ? "" : "primary"} lg`} disabled={s.busy || codigo.length < 6}>{s.busy ? "Conferindo" : "Confirmar e entrar"}</button>
        <div className="row wrap" style={{ justifyContent: "space-between" }}>
          <button type="button" className="btn ghost" onClick={voltar}>{voltarRotulo}</button>
          <Reenviar espera={espera} onClick={reenviar} rotulo="Reenviar o código" />
        </div>
        <span className="tiny muted" style={{ textAlign: "center" }}>Não chegou? Confira o lixo eletrônico e se o e-mail está certo.</span>
      </form>
    </Frame>
  );
}

/** Where the login is: the e-mail and password, the new device's code, or "Esqueci a senha" (the parent titles each). */
export type EtapaEntrada = "entrar" | "codigo" | "senha";

/** The title of a login card on a clinic's page (its own page and its site), at each step of the form. */
export const tituloEntrada = (e: EtapaEntrada) => (e === "senha" ? "Criar uma senha nova" : e === "codigo" ? "Confirme que é você" : "Entrar na clínica");

/** The login a browser started (its token and, on a test server, its code): back on the form, the same e-mail and the
 *  right password bring the same code back instead of sending another one (plano.segundo_fator). For this tab only. */
const ENTRADA = "navid:entrada";
type EntradaGuardada = { email: string; login: string; codigo?: string };

export function LoginForm({ onDone, slug, onEtapa }: { onDone: () => void; slug?: string; onEtapa?: (e: EtapaEntrada) => void }) {
  const [f, setF] = useState({ email: "", senha: "" });
  const [fator, setFator] = useState<(Entrada & { mesmo?: boolean }) | null>(null);
  const [esqueci, setEsqueci] = useState(false);
  const [aviso, setAviso] = useState("");
  const pronto = () => { guardar(ENTRADA, null); navigate("/", true); onDone(); };
  const etapa = (e: EtapaEntrada) => onEtapa?.(e);
  const s = useSubmit(async () => {
    const antes = guardado<EntradaGuardada>(ENTRADA);
    const mesmo = antes && antes.email === f.email.trim().toLowerCase() ? antes : null;
    const r = await api.post<Entrada & { mesmo?: boolean }>("/auth/entrar", { ...f, slug, login: mesmo?.login });
    if (r.segundo_fator) {
      const codigo = r.codigo ?? (r.mesmo ? mesmo?.codigo : undefined);
      if (r.login && r.metodo === "email") guardar(ENTRADA, { email: f.email.trim().toLowerCase(), login: r.login, codigo });
      setFator({ ...r, codigo }); etapa("codigo");
    } else pronto();
  }, () => {});
  const novoCodigo = (codigo?: string) => { const g = guardado<EntradaGuardada>(ENTRADA); if (g) guardar(ENTRADA, { ...g, codigo }); };
  if (fator) return <SegundoFator fator={fator} novoCodigo={novoCodigo} voltar={() => { setFator(null); etapa("entrar"); }} pronto={pronto} />;
  if (esqueci) return <EsqueciSenha email={f.email} voltar={(email, a) => { setEsqueci(false); setF({ email, senha: "" }); setAviso(a ?? ""); etapa("entrar"); }} />;
  return (
    <form className="form" onSubmit={s.submit}>
      <Ok msg={aviso} />
      <Field label="E-mail"><input className="input" type="email" required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} autoComplete="email" autoFocus /></Field>
      <CampoSenha label="Senha" value={f.senha} set={(v) => setF({ ...f, senha: v })} autoComplete="current-password" autoFocus={!!aviso} />
      <Err msg={s.err} />
      <button type="submit" className="btn primary lg" disabled={s.busy}>{s.busy ? "Entrando" : "Entrar"}</button>
      <button type="button" className="btn ghost" onClick={() => { setEsqueci(true); setAviso(""); etapa("senha"); }}>Esqueci a senha</button>
    </form>
  );
}

export function Login({ onDone, cobranca = false }: { onDone: () => void; cobranca?: boolean }) {
  const [etapa, setEtapa] = useState<EtapaEntrada>("entrar");
  const titulo = etapa === "codigo" ? "Confirme que é você" : etapa === "senha" ? "Criar uma senha nova" : "Entrar na sua clínica";
  return (
    <Frame aba={etapa === "senha" ? "Esqueci a senha | Navid" : "Entrar | Navid"} title={titulo} sub={etapa === "entrar" ? "Para psicólogos e equipes. O e-mail leva você à sua clínica." : undefined}>
      <LoginForm onDone={onDone} onEtapa={setEtapa} />
      {etapa === "entrar" && <p className="small muted" style={{ marginTop: 14 }}>Paciente? Entre pela página da sua clínica, pelo link que a clínica envia. Para psicólogas, psicólogos e equipes: ainda sem clínica? <a className="link-alvo" href="/criar" onClick={onLink("/criar")}>Criar a sua</a>{cobranca ? ", com 30 dias grátis" : ", de graça durante a fase de testes"}.</p>}
    </Frame>
  );
}

/** What the server sent with a public page (busca.cabecalho): the title and description of the consultório's front page
 *  on Google, as chosen in Divulgação, No Google, and the page's data: the consultório as /api/c/slug answers it
 *  (`marca`), its articles (`lista`) or the article shown (`artigo`). */
const PAGINA: ({ slug: string; titulo: string; descricao: string } & Record<string, unknown>) | null = (() => {
  try { return JSON.parse(document.getElementById("navid-pagina")?.textContent || "null"); } catch { return null; }
})();
const usados = new Set<string>();

/** The page's title and description, as the server writes them: the browser's tab, and Google reading the page. */
export function cabecalhoDaPagina(titulo: string, descricao?: string) {
  document.title = titulo;
  if (descricao !== undefined) document.querySelector('meta[name="description"]')?.setAttribute("content", descricao);
}

/** Public data of the page: on its first drawing, what came with it (no second trip to the server); afterwards, or
 *  when `serve` says it is not this one (a preview, another article), asked at `caminho`. */
export function useDaPagina<T>(chave: string, slug: string, caminho: string, serve: (d: T) => boolean = () => true) {
  const [veio] = useState(() => {
    const d = !usados.has(chave) && PAGINA?.slug === slug ? (PAGINA[chave] as T | undefined) ?? null : null;
    return d && serve(d) ? d : null;
  });
  const [dados, setDados] = useState<T | null>(veio);
  const [erro, setErro] = useState<string | null>(null);
  useEffect(() => {
    const primeira = !!veio && !usados.has(chave);
    usados.add(chave);
    if (!primeira) api.get<T>(caminho).then(setDados, (e: Error) => setErro(e.message));
  }, [caminho]);  // eslint-disable-line react-hooks/exhaustive-deps
  return { dados, erro };
}

/** The consultório's public data (`q`: a preview, ?previa or ?site=rascunho, always asked). */
export function useMarcaPublica(slug: string, q = "") {
  const { dados, erro } = useDaPagina<Marca>("marca", slug, `/c/${slug}${q ? `?${q}` : ""}`, () => !q);
  return { m: dados, bad: erro };
}

/** The title and description Google reads on the consultório's front page (never only its name). */
export const tituloDaClinica = (m: Marca): [string, string | undefined] => (PAGINA?.slug === m.slug ? [PAGINA.titulo, PAGINA.descricao] : [m.nome_consultorio, undefined]);

/** The consultório's own page, /c/<slug>: the link in the Instagram bio. Who it is, a way to ask for a first
 *  conversation (it lands in the waiting list), WhatsApp and Instagram, and the door for its patients. */
export function ConsultorioPage({ slug, onDone, logado, entrar = false }: { slug: string; onDone: () => void; logado: User | null; entrar?: boolean }) {
  // /c/<slug>/entrar (the link the psychologist sends a patient who lost the address) opens on the login form
  const [modo, setModo] = useState<"inicio" | "conversa" | "enviado" | "entrar">(entrar ? "entrar" : "inicio");
  const [quem, setQuem] = useState("");
  const [pedido, setPedido] = useState<string | null>(null);
  const [escolhido, setEscolhido] = useState<string | null>(null);  // a time picked on the page itself
  const [etapa, setEtapa] = useState<EtapaEntrada>("entrar");  // the login card's step: its title follows it
  // ?previa=<token>: the page as a proposal of Personalizar com IA would make it (only the parts in ?partes=)
  const params = useLocation().params;
  const previa = params.get("previa"), partes = params.get("partes"), temaPrevia = params.get("tema");
  // ?site=rascunho: the site's draft, in the psychologist's preview (the server shows it only to them)
  const site = params.get("site");
  const q = new URLSearchParams();
  if (previa) q.set("previa", previa);
  if (previa && partes) q.set("partes", partes);
  if (site) q.set("site", site);
  const { m, bad } = useMarcaPublica(slug, q.toString());
  useEffect(() => {
    if (!m) return;
    aplicarMarca(m);
    aplicarTemaPaciente(m.estilo);
    if (m.previa) {  // the preview shows the theme chosen beside it, unless the proposal fixes one for the patient
      const t = m.estilo?.tema_paciente;
      document.documentElement.dataset.theme = t === "claro" ? "light" : t === "escuro" ? "dark" : temaPrevia === "escuro" ? "dark" : "light";
    }
    // the title the server wrote stays (Google reads the page after its script runs); a preview is not indexed
    if (!m.previa) { const [t, d] = entrar ? [`Entrar | ${m.nome_consultorio}`] : tituloDaClinica(m); cabecalhoDaPagina(t, d); }
    // an old address (the consultório changed it): show the new one in the address bar
    if (!m.previa && m.slug && m.slug !== slug && location.pathname.startsWith(`/c/${slug}`)) navigate(`/c/${m.slug}${entrar ? "/entrar" : ""}`, true);
  }, [m, slug, temaPrevia, entrar]);
  if (bad) return <Frame title="Clínica não encontrada" sub={bad}><a className="btn" href="/" onClick={onLink("/")}>Ir para o Navid</a></Frame>;
  if (!m) return <div className="auth-wrap"><p className="muted">Um instante.</p></div>;
  if (m.site && modo !== "entrar") return <Suspense fallback={<div className="auth-wrap"><p className="muted">Um instante.</p></div>}><SitePublico m={m} slug={slug} logado={logado} onDone={onDone} /></Suspense>;
  const psi = first(m.nome) || "a clínica";
  const fotoNoTopo = !m.foto && !!m.foto_psi;  // no logo: the psychologist's photo in the big circle, not initials
  const zap = m.whatsapp ? `https://wa.me/${m.whatsapp.length <= 11 ? "55" : ""}${m.whatsapp}?text=${encodeURIComponent(`Oi, ${psi}. Vi a sua página e queria saber sobre o atendimento.`)}` : "";
  return (
    <div className={`bio ${m.estilo?.pagina === "simples" ? "simples" : ""}`}>
      {m.previa && <div className="previa-faixa" role="status"><i aria-hidden />Prévia: ainda não está no ar</div>}
      <Capa m={m} className="bio-capa" />
      <main className="bio-corpo" id="conteudo">
        <header className="bio-topo">
          <Retrato m={fotoNoTopo ? { ...m, foto: m.foto_psi ?? "", foto_tipo: "foto" } : m} size={104} />
          <h1>{m.nome_consultorio}</h1>
          {m.frase && <p className="bio-frase">{m.frase}</p>}
          <span className="muted row" style={{ gap: 8, justifyContent: "center" }}>
            {m.foto_psi && !fotoNoTopo && <img className="retrato" src={menor(m.foto_psi, 160)} alt="" width={28} height={28} />}
            {m.nome_consultorio === m.nome ? (m.titulo_prof || "Psicologia") : m.titulo_prof ? `${m.titulo_prof} ${m.nome}` : m.nome}{m.crp ? `, CRP ${m.crp}` : ""}
          </span>
          <span className="small muted">{textoModalidade(m)}</span>
        </header>
        {m.apresentacao && <p className="bio-texto">{m.apresentacao}</p>}
        {m.abordagens.length > 0 && <div className="row wrap" style={{ gap: 6, justifyContent: "center" }}>{m.abordagens.map((a) => <span key={a} className="chip brand">{a}</span>)}</div>}

        {modo === "inicio" && (
          <div className="bio-acoes">
            <button type="button" className="btn primary lg" onClick={() => { setEscolhido(null); setModo("conversa"); }}>{m.aceitando === false || m.aceitando === 0 ? "Entrar na lista de espera" : "Quero marcar uma conversa"}</button>
            {zap && <a className="btn lg" href={zap} target="_blank" rel="noreferrer">Conversar no WhatsApp</a>}
            {m.instagram && <a className="btn lg" href={`https://instagram.com/${m.instagram}`} target="_blank" rel="noreferrer">@{m.instagram} no Instagram</a>}
            {logado && !m.previa ? <a className="btn lg ghost" href="/" onClick={onLink(logado.papel === "pac" ? "/paciente" : "/")}>Voltar à clínica</a>
              : <button type="button" className="btn lg ghost" onClick={() => setModo("entrar")}>Já sou paciente, entrar</button>}
          </div>
        )}
        {modo === "inicio" && m.mostrar_horarios && (m.aceitando ?? true) && <HorariosNaPagina slug={slug} psi={psi} onEscolher={(h) => { setEscolhido(h); setModo("conversa"); }} />}
        {modo === "inicio" && <OndeAtendo m={m} />}
        {modo === "inicio" && <QuemAtende m={m} />}
        {modo === "inicio" && <Galeria m={m} />}
        {modo === "conversa" && <Interesse m={m} slug={slug} inicial={escolhido} onVoltar={() => setModo("inicio")} onEnviado={(n, h) => { setQuem(n); setPedido(h); setModo("enviado"); }} />}
        {modo === "enviado" && (
          <div className="card col" style={{ gap: 8 }}>
            <h2 className="h3">Pronto, {first(quem)}.</h2>
            <p>{psi[0].toUpperCase() + psi.slice(1)} recebeu o seu contato e vai responder pelo WhatsApp{pedido ? ` para confirmar ${DIAS[parse(pedido).getDay()]}, ${dm(pedido)} às ${hm(pedido)}` : ""}.</p>
            <div><button type="button" className="btn" onClick={() => setModo("inicio")}>Voltar</button></div>
          </div>
        )}
        {modo === "entrar" && (
          <div className="card col" style={{ gap: 12 }}>
            <h2 className="h3">{tituloEntrada(etapa)}</h2>
            <LoginForm onDone={onDone} slug={slug} onEtapa={setEtapa} />
            {/* the code and the new password have their own way back to the form */}
            {etapa === "entrar" && <>
              <p className="small muted">Primeira vez? A conta é criada pelo link de convite que {psi} envia no WhatsApp.</p>
              <div><button type="button" className="btn ghost" onClick={() => setModo("inicio")}>Voltar</button></div>
            </>}
          </div>
        )}
        {modo === "inicio" && !m.previa && <div style={{ textAlign: "center" }}><button type="button" className="linkbtn small bio-contato" onClick={() => salvarContato(m)}>Salvar o contato no celular</button></div>}
        <p className="tiny muted" style={{ textAlign: "center" }}>Em emergência, ligue 188 (CVV, 24 horas) ou 192 (SAMU).</p>
        <div className="auth-pe"><FeitoCom /><LinksLegais /></div>
      </main>
    </div>
  );
}

/** The site's free times, kept fresh: every 30 seconds while the page is visible, and as soon as it comes back.
 *  `frequencia` (semanal, quinzenal): only the times free at the next weeks too. */
function useLivresPublicos(slug: string, ativo: boolean, frequencia: string) {
  const [dados, setDados] = useState<LivresPublicos | null>(null);
  const q = frequencia ? `?frequencia=${frequencia}` : "";
  const recarregar = useCallback(() => {
    if (!ativo) return;
    api.get<LivresPublicos>(`/c/${slug}/livres${q}`).then(setDados,
      () => setDados((x) => x ?? { livres: [], sugeridos: [], duracao: 50, frequencia: "", agora: "" }));
  }, [slug, ativo, q]);
  useEffect(() => {
    recarregar();
    const t = window.setInterval(() => { if (!document.hidden) recarregar(); }, 30000);
    const volta = () => { if (!document.hidden) recarregar(); };
    document.addEventListener("visibilitychange", volta);
    return () => { window.clearInterval(t); document.removeEventListener("visibilitychange", volta); };
  }, [recarregar]);
  return { dados: ativo ? dados : null, recarregar };
}

type QuemPede = "novo" | "paciente";
type FreqNovo = "unica" | "semanal" | "quinzenal";
type FreqPaciente = "extra" | "fixo";

export function Interesse({ m, slug, inicial, onVoltar, onEnviado, semTitulo, onSujo }: { m: Marca; slug: string; inicial?: string | null; onVoltar: () => void; onEnviado: (nome: string, horario: string | null) => void; semTitulo?: boolean;
  onSujo?: (sujo: boolean) => void }) {
  const [f, setF] = useState({ nome: "", telefone: "", preferencia: "", mensagem: "", aceite: false, site: "" });
  const [quem, setQuem] = useState<QuemPede>("novo");
  const [freqNovo, setFreqNovo] = useState<FreqNovo>("unica");
  const [freqPac, setFreqPac] = useState<FreqPaciente>("extra");
  const fixa = quem === "novo" ? freqNovo !== "unica" : freqPac === "fixo";
  const consulta = quem === "novo" ? (freqNovo === "unica" ? "" : freqNovo) : freqPac === "fixo" ? "semanal" : "";
  const [horario, setHorario] = useState<string | null>(inicial ?? null);
  const [aviso, setAviso] = useState<string | null>(null);
  // something typed: the window around the form asks before closing over it (Site.tsx)
  const escrito = !!(f.nome.trim() || f.telefone.trim() || f.preferencia.trim() || f.mensagem.trim());
  useEffect(() => onSujo?.(escrito), [escrito]);  // eslint-disable-line react-hooks/exhaustive-deps
  const { dados, recarregar } = useLivresPublicos(slug, !!m.mostrar_horarios, consulta);
  const livres = dados?.livres ?? null;
  // the time picked is no longer on the list (taken meanwhile, or not free every week): say so, keep what was typed
  useEffect(() => {
    if (horario && livres && !livres.includes(horario)) {
      setHorario(null);
      setAviso(fixa ? "Esse horário não fica livre nas próximas semanas. Escolha outro." : "O horário que você escolheu acabou de ser ocupado. Escolha outro.");
    }
  }, [livres]);  // eslint-disable-line react-hooks/exhaustive-deps
  const s = useSubmit(async () => {
    if (m.previa) throw new Error("Na prévia o envio fica desligado. Na página de verdade, quem escolhe um horário aparece em Pedidos de horário, e quem só deixa o contato, na lista de espera.");
    try {
      await api.post(`/c/${slug}/interesse`, { ...f, mensagem: quem === "novo" ? f.mensagem : "", horario, tipo: quem, frequencia: quem === "novo" ? freqNovo : freqPac });
    } catch (e) {
      // the time was taken meanwhile: show the ones still free (any other error keeps the choice, to send again)
      if (horario && (e as ApiError).status === 409) { setHorario(null); recarregar(); }
      throw e;
    }
  }, () => onEnviado(f.nome, horario));
  const psi = first(m.nome) || "a clínica";
  const Psi = psi[0].toUpperCase() + psi.slice(1);
  const escolher = (h: string | null) => { setHorario(h); setAviso(null); };
  return (
    <form className={semTitulo ? "form" : "card form"} onSubmit={s.submit}>
      {!semTitulo && <h2 className="h3">{m.aceitando === false || m.aceitando === 0 ? "Lista de espera" : "Marcar uma conversa"}</h2>}
      <div className="toggle-row interesse-quem" role="radiogroup" aria-label="Você já é paciente?">
        {([["novo", "É a primeira vez"], ["paciente", "Já sou paciente"]] as const).map(([k, l]) => (
          <button key={k} type="button" role="radio" aria-checked={quem === k} className={`opt ${quem === k ? "on" : ""}`} onClick={() => setQuem(k)}>{l}</button>
        ))}
      </div>
      <p className="small muted">{quem === "novo" ? `Deixe o seu contato: ${psi} responde pelo WhatsApp para combinar um horário.`
        : `Use o mesmo WhatsApp do seu cadastro. ${Psi} confirma por lá.`}</p>
      <Field label="Seu nome"><input className="input" required maxLength={80} value={f.nome} onChange={(e) => setF({ ...f, nome: e.target.value })} autoComplete="name" autoFocus /></Field>
      <Field label="WhatsApp, com DDD"><input className="input" required inputMode="tel" maxLength={30} value={f.telefone} onChange={(e) => setF({ ...f, telefone: e.target.value })} autoComplete="tel" placeholder="(11) 98765-4321" /></Field>
      <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}>
        <span>{quem === "novo" ? "Como você quer começar?" : "O que você precisa?"}</span>
        <div className="toggle-row interesse-freq" role="radiogroup" aria-label={quem === "novo" ? "Como você quer começar?" : "O que você precisa?"}>
          {quem === "novo"
            ? ([["semanal", "Horário fixo toda semana"], ["quinzenal", "A cada 15 dias"], ["unica", "Só a primeira conversa"]] as const).map(([k, l]) => (
              <button key={k} type="button" role="radio" aria-checked={freqNovo === k} className={`opt ${freqNovo === k ? "on" : ""}`} onClick={() => setFreqNovo(k)}>{l}</button>))
            : ([["extra", "Uma sessão extra"], ["fixo", "Um novo horário fixo"]] as const).map(([k, l]) => (
              <button key={k} type="button" role="radio" aria-checked={freqPac === k} className={`opt ${freqPac === k ? "on" : ""}`} onClick={() => setFreqPac(k)}>{l}</button>))}
        </div>
      </fieldset>
      {m.mostrar_horarios && livres === null ? <p className="small muted">Carregando os horários livres.</p>
        : livres && livres.length > 0 ? <EscolherHorario livres={livres} sugeridos={dados?.sugeridos ?? []} valor={horario} set={escolher} psi={psi} fixa={fixa}
          rotulo={fixa ? "Escolha o horário fixo (opcional)" : quem === "novo" ? "Escolha um horário para a primeira conversa (opcional)" : "Escolha o horário da sessão (opcional)"}
          quinzenal={quem === "novo" && freqNovo === "quinzenal"} modo={m.modalidade || (m.endereco ? "ambos" : "online")} />
        : <Field label="Dias e horários que servem (opcional)"><input className="input" maxLength={200} value={f.preferencia} onChange={(e) => setF({ ...f, preferencia: e.target.value })} placeholder="Terça ou quinta, à noite" /></Field>}
      {aviso && <p className="note small" role="status" style={{ margin: 0 }}>{aviso}</p>}
      {quem === "novo" && <Field label="Quer contar algo? (opcional)" hint="Não precisa detalhar. Só o que quiser."><textarea className="input" rows={3} maxLength={500} value={f.mensagem} onChange={(e) => setF({ ...f, mensagem: e.target.value })} /></Field>}
      <input className="campo-robo" tabIndex={-1} autoComplete="off" aria-hidden name="site" value={f.site} onChange={(e) => setF({ ...f, site: e.target.value })} />
      <label className="row small" style={{ gap: 8, alignItems: "flex-start" }}>
        <input type="checkbox" required checked={f.aceite} onChange={(e) => setF({ ...f, aceite: e.target.checked })} style={{ marginTop: 3 }} />
        <span>Concordo que {psi} entre em contato comigo pelo WhatsApp sobre o atendimento. Meus dados ficam com a clínica, guardados com sigilo pela plataforma Navid (<a href="/privacidade" target="_blank" rel="noopener">política de privacidade</a>).</span>
      </label>
      <Err msg={s.err} />
      <div className="row wrap">
        <button type="submit" className="btn primary lg" disabled={s.busy}>{s.busy ? "Enviando" : "Enviar contato"}</button>
        <button type="button" className="btn lg ghost" onClick={onVoltar}>Cancelar</button>
      </div>
    </form>
  );
}

/** The row of days scrolls sideways: while more of it is hidden to the right, its edge fades (styles.css). */
const maisADireita = (el: HTMLDivElement | null) => {
  if (!el) return;
  const medir = () => { el.dataset.mais = el.scrollLeft + el.clientWidth < el.scrollWidth - 4 ? "sim" : ""; };
  medir();
  el.addEventListener("scroll", medir, { passive: true });
  const ro = new ResizeObserver(medir);
  ro.observe(el);
  return () => { el.removeEventListener("scroll", medir); ro.disconnect(); };
};

/** The free times of the next two weeks, by day, the suggested ones first. Choosing one is optional: the psychologist
 *  confirms it. `fixa`: the times listed stay free at the next weeks (a fixed time). */
function EscolherHorario({ livres, sugeridos, valor, set, psi, fixa, quinzenal, rotulo, modo }: { livres: string[]; sugeridos: string[]; valor: string | null; set: (h: string | null) => void;
  psi: string; fixa: boolean; quinzenal: boolean; rotulo: string; modo: string }) {
  const porDia = new Map<string, string[]>();
  for (const x of livres) porDia.set(x.slice(0, 10), [...(porDia.get(x.slice(0, 10)) ?? []), x]);
  const dias = [...porDia.keys()].slice(0, 10);
  const [dia, setDia] = useState(valor && porDia.has(valor.slice(0, 10)) ? valor.slice(0, 10) : dias[0]);
  const atual = dia && porDia.has(dia) ? dia : dias[0];
  const sug = sugeridos.filter((x) => livres.includes(x));
  const pedir = (x: string) => fixa ? `${quinzenal ? "a cada 15 dias" : "toda semana"}, ${DIAS[parse(x).getDay()]} às ${hm(x)}, começando em ${dm(x)}` : `${DIAS[parse(x).getDay()]}, ${dm(x)} às ${hm(x)}`;
  return (
    <fieldset className="field escolher-horario" style={{ border: 0, padding: 0, margin: 0 }}>
      <span>{rotulo}</span>
      {sug.length > 0 && (
        <div className="slots sugeridos" role="group" aria-label="Sugeridos">
          <span className="tiny muted">Sugeridos</span>
          {sug.map((x) => <button key={x} type="button" className="sug" aria-pressed={x === valor} onClick={() => { set(x === valor ? null : x); setDia(x.slice(0, 10)); }}
            aria-label={`${DIAS_CURTOS[parse(x).getDay()]} ${dm(x)} ${hm(x)}, sugerido, ${DIAS[parse(x).getDay()]}`}><b>{DIAS_CURTOS[parse(x).getDay()]} {dm(x)}</b> {hm(x)}</button>)}
        </div>
      )}
      <div className="dias-livres" role="group" aria-label="Dia" ref={maisADireita}>
        {dias.map((x) => <button key={x} type="button" aria-pressed={x === atual} onClick={() => setDia(x)} className={sug.some((s) => s.startsWith(x)) ? "sug" : undefined}>
          <b>{DIAS_CURTOS[parse(x).getDay()]}</b>{dm(x)}</button>)}
      </div>
      <div className="slots" role="group" aria-label="Horário">
        {(porDia.get(atual) ?? []).map((x) => <button key={x} type="button" aria-pressed={x === valor} className={sug.includes(x) ? "sug" : undefined}
          onClick={() => set(x === valor ? null : x)}>{hm(x)}</button>)}
      </div>
      <span className="hint">{valor ? `Você vai pedir ${pedir(valor)}. A sessão fica marcada quando ${psi} confirmar pelo WhatsApp.`
        : fixa ? "Esses horários ficam livres nas próximas semanas. Se nenhum servir, envie sem escolher e combine pelo WhatsApp."
          : `${modo === "presencial" ? "Na clínica" : modo === "ambos" ? "Online ou na clínica, como vocês combinarem" : "Online, por vídeo"}. Se nenhum servir, envie sem escolher e combine pelo WhatsApp.`}</span>
    </fieldset>
  );
}

/** The free times right on the page, kept fresh: choosing one opens the short form with it already picked. The time
 *  is held for whoever asks first, until the psychologist confirms (72 hours without an answer). */
export function HorariosNaPagina({ slug, psi, onEscolher, titulo = "Horários livres" }: { slug: string; psi: string; onEscolher: (h: string) => void; titulo?: string }) {
  const { dados } = useLivresPublicos(slug, true, "");
  const [dia, setDia] = useState<string | null>(null);
  const livres = dados?.livres;
  if (!livres || livres.length === 0) return null;
  const sug = new Set(dados?.sugeridos ?? []);
  const porDia = new Map<string, string[]>();
  for (const x of livres) porDia.set(x.slice(0, 10), [...(porDia.get(x.slice(0, 10)) ?? []), x]);
  const dias = [...porDia.keys()].slice(0, 10);
  const atual = dia && porDia.has(dia) ? dia : dias[0];
  const comSugerido = (d: string) => (porDia.get(d) ?? []).some((x) => sug.has(x));
  return (
    <section className="card col bio-horarios" aria-labelledby="horarios-t">
      <div className="col" style={{ gap: 2 }}>
        <h2 className="h3" id="horarios-t">{titulo}</h2>
        <span className="small muted">Escolha um horário para a primeira conversa. {psi[0].toUpperCase() + psi.slice(1)} confirma pelo WhatsApp.</span>
      </div>
      <div className="dias-livres" role="group" aria-label="Dia" ref={maisADireita}>
        {dias.map((x) => <button key={x} type="button" aria-pressed={x === atual} onClick={() => setDia(x)} className={comSugerido(x) ? "sug" : undefined}
          aria-label={`${DIAS_CURTOS[parse(x).getDay()]} ${dm(x)}, ${DIAS[parse(x).getDay()]}${comSugerido(x) ? ", com horário sugerido" : ""}`}><b>{DIAS_CURTOS[parse(x).getDay()]}</b>{dm(x)}</button>)}
      </div>
      <div className="slots" role="group" aria-label="Horário">
        {(porDia.get(atual) ?? []).map((x) => <button key={x} type="button" className={sug.has(x) ? "sug" : undefined} onClick={() => onEscolher(x)}
          aria-label={`${hm(x)}, ${DIAS[parse(x).getDay()]}, ${dm(x)}${sug.has(x) ? ", sugerido" : ""}`}>{hm(x)}</button>)}
      </div>
      {/* the dot marks the days and the times the agenda suggests: the legend only when one of them is on screen */}
      {dias.some(comSugerido) && <span className="tiny muted slots-legenda"><i aria-hidden />{comSugerido(atual) ? "Sugeridos" : "Dias com horários sugeridos"}</span>}
    </section>
  );
}

/** Where the consultório sees people in person, with the map. Nothing when it is online only (the header says so). */
export function OndeAtendo({ m, titulo = "Onde atendo" }: { m: Marca; titulo?: string }) {
  const e = m.endereco;
  if (!e) return null;
  const linha = [e.logradouro, e.bairro].filter(Boolean).join(", "), cidade = [e.cidade, e.uf].filter(Boolean).join(", ");
  const mapa = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([e.logradouro, e.bairro, e.cidade, e.uf].filter(Boolean).join(", "))}`;
  return (
    <section className="card col bio-onde" aria-labelledby="onde-t">
      <h2 className="h3" id="onde-t">{titulo}</h2>
      <div className="row" style={{ gap: 12, alignItems: "flex-start" }}>
        <MapPin size={20} aria-hidden style={{ flex: "none", marginTop: 2, color: "var(--brand-ink)" }} />
        <div className="col" style={{ gap: 2 }}>
          <span>{linha}</span>
          <span className="small muted">{cidade}{e.cep ? `, CEP ${e.cep.replace(/^(\d{5})(\d{3})$/, "$1-$2")}` : ""}</span>
          {m.modalidade !== "presencial" && <span className="small muted">E também online, por vídeo.</span>}
        </div>
      </div>
      <div><a className="btn" href={mapa} target="_blank" rel="noopener noreferrer">Abrir no mapa</a></div>
    </section>
  );
}

/** "Salvar o contato no celular": the consultório as a contact card (only what the page itself shows). */
export function salvarContato(m: Marca) {
  const url = `${location.origin}${location.pathname}`;
  baixarTexto(vcard({ nome_consultorio: m.nome_consultorio, nome: m.nome, titulo: m.titulo_prof || "", crp: m.crp, whatsapp: m.whatsapp || "",
    url, instagram: m.instagram || "", frase: m.frase || "", endereco: m.endereco }), `${m.slug || "consultorio"}.vcf`, "text/vcard");
}

function Apresentacao({ m }: { m: Marca }) {
  return (
    <div className="col" style={{ gap: 8 }}>
      {m.frase && <p className="bio-frase" style={{ fontSize: 15, margin: 0 }}>{m.frase}</p>}
      {m.apresentacao && <p style={{ whiteSpace: "pre-wrap" }}>{m.apresentacao}</p>}
      <QuemAtende m={m} compacto />
      <Galeria m={m} />
    </div>
  );
}

/** A patient opens the invite: the consultório first (photo, name, the psychologist's words), then the account. */
/** Someone already logged in who opens /entrar or /criar: going on as them, or leaving to come in with another account.
 *  Without it, a psychologist who opened a patient's invite in their own browser could not get back to their area. */
export function JaConectado({ user, sair, marca }: { user: User; sair: () => void; marca?: Marca | null }) {
  const pac = user.papel === "pac";
  return (
    <Frame aba={`Conta aberta | ${marca?.nome_consultorio ?? "Navid"}`} marca={marca} title={`Este navegador já está na conta de ${first(user.nome)}`}
      sub={<>{pac ? "Conta de paciente" : "Conta da clínica"} de {user.nome} (<span style={{ whiteSpace: "nowrap" }}>{user.email}</span>).</>}>
      <div className="col" style={{ gap: 10 }}>
        <button type="button" className="btn primary lg" onClick={() => navigate(pac ? "/paciente" : "/", true)}>Continuar como {first(user.nome)}</button>
        <button type="button" className="btn lg" onClick={sair}>Sair e entrar com outra conta</button>
      </div>
    </Frame>
  );
}

interface ConviteInfo { nome: string; email: string; psicologo: string; marca: Marca; sessao?: string | null; whatsapp?: boolean; pix?: boolean; depois?: { questionario: boolean; contrato: boolean } }

/** "a, b e c" */
const lista = (xs: string[]) => xs.length > 1 ? `${xs.slice(0, -1).join(", ")} e ${xs[xs.length - 1]}` : xs[0] ?? "";

export function Invite({ slug, token, onDone, logado }: { slug: string; token: string; onDone: () => void; logado?: User | null }) {
  const [inv, setInv] = useState<ConviteInfo | null>(null);
  // an invite that can't be used: 410 when the account was already made with it, else expired. The clinic's look stays
  // `falha`: the link could not be read (no signal, the server restarting): a retry, never "vencido"
  const [bad, setBad] = useState<{ msg: string; usado: boolean; marca: Marca | null; semClinica?: boolean; falha?: boolean } | null>(null);
  const [f, setF] = useState({ email: "", senha: "", whatsapp: false });
  const [repetir, setRepetir] = useState("");
  const [tentativa, setTentativa] = useState(0);
  useEffect(() => {
    api.get<ConviteInfo>(`/c/${slug}/convites/${token}`).then(
      (d) => { setInv(d); aplicarTemaPaciente(d.marca.estilo); setF((x) => ({ ...x, email: d.email && !d.email.endsWith("@exemplo.com.br") ? d.email : "" })); },
      (e: ApiError) => {
        if (e.status !== 404 && e.status !== 410) { setBad({ msg: e.message, usado: false, marca: null, falha: true }); return; }
        const usado = e.status === 410;
        // the clinic's look, or that the link points to no clinic at all (then there is no page to send them to)
        api.get<Marca>(`/c/${slug}`).then((m) => { aplicarTemaPaciente(m.estilo); setBad({ msg: e.message, usado, marca: m }); },
          (e2: ApiError) => setBad({ msg: e.message, usado, marca: null, semClinica: e2.status === 404 }));
      });
  }, [slug, token, tentativa]);
  const [pedido, setPedido] = useState<CodigoConvite | null>(null);
  // "Corrigir o e-mail" without changing it: straight back to the code that was sent (it lasts 15 minutes)
  const [anterior, setAnterior] = useState<{ email: string; pedido: CodigoConvite; em: number } | null>(null);
  // the account made and the answer lost on the way (a weak signal): pressing again leads to the login, not to an error
  const enviar = (codigo?: string, pular?: boolean) => api.post(`/c/${slug}/convites/${token}`, { ...f, codigo, pular }).catch((e: ApiError) => {
    if (e.status === 410 && /já criou a sua conta/.test(e.message)) setBad({ msg: e.message, usado: true, marca: inv?.marca ?? null });
    throw e;
  });
  const sairDaConta = () => { api.post("/auth/sair").catch(() => {}).finally(() => location.reload()); };
  const entrar = () => { navigate("/paciente", true); onDone(); };
  const s = useSubmit(async () => {
    if (anterior && anterior.email === f.email.trim().toLowerCase() && Date.now() - anterior.em < anterior.pedido.minutos * 60000) {
      setPedido({ ...anterior.pedido, mesmo: true, espera: Math.max(0, anterior.pedido.espera - Math.round((Date.now() - anterior.em) / 1000)) }); return;
    }
    const r = await enviar();
    if (pediuCodigo(r)) { setPedido(r); setAnterior({ email: f.email.trim().toLowerCase(), pedido: r, em: Date.now() }); } else entrar();
  }, () => {});
  if (bad) {
    const mb = bad.marca;
    if (bad.usado) return (
      <Frame marca={mb} aba={`Convite | ${mb?.nome_consultorio ?? "Navid"}`} title="Você já criou a sua conta"
        sub="Entre com o e-mail e a senha que você criou. Esqueceu a senha? Na entrada, toque em “Esqueci a senha”.">
        {logado?.papel === "pac" ? <button type="button" className="btn primary lg" onClick={() => navigate("/paciente", true)}>Ir para o meu espaço</button>
          : <a className="btn primary lg" href={`/c/${slug}/entrar`} onClick={onLink(`/c/${slug}/entrar`)}>Entrar na clínica</a>}
      </Frame>
    );
    if (bad.falha) return (
      <Frame aba="Convite | Navid" title="Não deu para abrir o convite" sub={`${bad.msg} O seu convite continua valendo.`}>
        <button type="button" className="btn primary lg" onClick={() => { setBad(null); setTentativa((n) => n + 1); }}>Tentar de novo</button>
      </Frame>
    );
    if (bad.semClinica) return (
      <Frame aba="Convite | Navid" title="Clínica não encontrada" sub="O endereço deste convite não leva a nenhuma clínica. Confira o link com quem atende você ou peça um novo.">
        <a className="btn lg" href="/" onClick={onLink("/")}>Ir para o Navid</a>
      </Frame>
    );
    return (
      <Frame marca={mb} aba={`Convite | ${mb?.nome_consultorio ?? "Navid"}`} title="Este link não vale mais" sub={bad.msg}>
        <a className="btn lg" href={`/c/${slug}`} onClick={onLink(`/c/${slug}`)}>Ir para a página da clínica</a>
      </Frame>
    );
  }
  if (!inv) return <Frame aba="Convite | Navid" title="Abrindo o convite"><p className="muted">Um instante.</p></Frame>;
  const m = inv.marca;
  if (pedido) return <CodigoDoConvite pedido={pedido} marca={m} enviar={enviar} pronto={entrar} voltarRotulo="Corrigir o e-mail" voltar={() => setPedido(null)}
    onNovo={(r) => setAnterior({ email: f.email.trim().toLowerCase(), pedido: r, em: Date.now() })} />;
  // what waits after the account: the questionário inicial and the contract, when the psychologist uses them
  const depois = [inv.depois?.questionario ? "responder o questionário inicial" : "", inv.depois?.contrato ? "ler e aceitar o contrato" : ""].filter(Boolean);
  // the psychologist or the team checking the link in their own browser: creating the account here would swap their login for the patient's
  if (logado && logado.papel !== "pac") return (
    <Frame marca={m} aba={`Convite | ${m.nome_consultorio}`} title="Este link é do paciente" sub={`Este navegador está na conta de ${logado.nome}. Este convite é para ${inv.nome} criar a própria conta, no celular ou no computador que for usar. Envie o link em vez de abri-lo aqui.`}>
      <button type="button" className="btn primary lg" onClick={() => navigate("/", true)}>Voltar à clínica</button>
      <button type="button" className="btn lg" onClick={sairDaConta}>Sair da minha conta e criar a de {first(inv.nome)} aqui</button>
    </Frame>
  );
  const pode = lista(["entrar nas sessões por vídeo", "ver os seus horários", "fazer as tarefas", ...(inv.pix ? ["pagar pelo Pix"] : [])]);
  return (
    <Frame marca={m} aba={`Convite | ${m.nome_consultorio}`} title={`Olá, ${first(inv.nome)}`} sub={
      <div className="col" style={{ gap: 10 }}>
        {/* what the account is for, and when it is needed, before anything else: the form stays within the first screen */}
        {inv.sessao && <p className="note brand small" style={{ margin: 0 }}><b>Sua sessão: {inv.sessao}, por vídeo.</b> Você entra nela por esta conta.</p>}
        <p>{inv.psicologo[0].toUpperCase() + inv.psicologo.slice(1)} convidou você para o espaço de pacientes. Com a sua conta, você pode {pode}. Leva 2 minutos.</p>
        {depois.length > 0 && <p className="small">Antes da primeira sessão, se der tempo: {depois.join(" e ")}.</p>}
        <BoasVindas m={m} />
      </div>
    }>
      <form className="form" onSubmit={s.submit}>
        {logado?.papel === "pac" && <p className="note small" role="status" style={{ margin: 0 }}>Este navegador está na conta de {logado.nome}. Criar esta conta troca o acesso deste aparelho para a conta de {first(inv.nome)}.</p>}
        <Field label="Seu e-mail"><input className="input" type="email" required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} autoComplete="email" autoFocus /></Field>
        <SenhaNova senha={f.senha} setSenha={(v) => setF({ ...f, senha: v })} repetir={repetir} setRepetir={setRepetir} />
        {inv.whatsapp && (
          <label className="row small" style={{ gap: 8, alignItems: "flex-start" }}>
            <input type="checkbox" checked={f.whatsapp} onChange={(e) => setF({ ...f, whatsapp: e.target.checked })} style={{ marginTop: 3 }} />
            <span>Quero receber os lembretes das sessões no WhatsApp, com um botão para confirmar. Dá para desligar quando quiser.</span>
          </label>
        )}
        <Err msg={s.err} />
        <button type="submit" className="btn primary lg" disabled={s.busy}>{s.busy ? "Criando" : "Criar conta e entrar"}</button>
        <p className="tiny muted">Só você e {first(m.nome) || "quem atende você"} veem o que fica aqui. As anotações das sessões não aparecem para você.</p>
        <p className="tiny muted">Ao criar a conta, você concorda com os <a href="/termos" target="_blank" rel="noopener">Termos de Uso</a> e a <a href="/privacidade" target="_blank" rel="noopener">Política de Privacidade</a> do Navid, a plataforma que a clínica usa.</p>
      </form>
      {/* who the patient is coming to: after the form, so the button stays within the first screen on a phone */}
      <div style={{ marginTop: 18 }}><Apresentacao m={m} /></div>
    </Frame>
  );
}


/* ---------------------------------------------------------------- the team (app/equipe.py) */
interface ConviteEquipeInfo { nome: string; email: string; funcao: string; psicologo: string; marca: Marca; senha_nova: boolean; termo: { versao: number; texto: string[] }; termo_aceito: boolean }

/** The confidentiality term, numbered, with the box to accept it. */
function Termo({ texto, aceito, setAceito }: { texto: string[]; aceito: boolean; setAceito: (v: boolean) => void }) {
  return (
    <div className="col" style={{ gap: 10 }}>
      <ol className="termo">{texto.map((t) => <li key={t}>{t}</li>)}</ol>
      <label className="row small" style={{ gap: 8, alignItems: "flex-start" }}>
        <input type="checkbox" checked={aceito} onChange={(e) => setAceito(e.target.checked)} style={{ marginTop: 3 }} />
        <span>Li e aceito o termo de confidencialidade.</span>
      </label>
    </div>
  );
}

/** A member of the team opens the link the psychologist sent: the consultório, the função, the term and the password. */
export function ConviteEquipe({ slug, token, onDone, logado }: { slug: string; token: string; onDone: () => void; logado?: User | null }) {
  const [inv, setInv] = useState<ConviteEquipeInfo | null>(null);
  const [bad, setBad] = useState<{ msg: string; usado: boolean } | null>(null);
  const [senha, setSenha] = useState("");
  const [repetir, setRepetir] = useState("");
  const [aceito, setAceito] = useState(false);
  useEffect(() => {
    api.get<ConviteEquipeInfo>(`/c/${slug}/equipe/${token}`).then((d) => { setInv(d); setAceito(d.termo_aceito); },
      (e: ApiError) => setBad({ msg: e.message, usado: e.status === 410 }));
  }, [slug, token]);
  const [pedido, setPedido] = useState<CodigoConvite | null>(null);
  const enviar = (codigo?: string, pular?: boolean) => api.post(`/c/${slug}/equipe/${token}`, { senha, termo: aceito, codigo, pular });
  const entrar = () => { navigate("/", true); onDone(); };
  const s = useSubmit(async () => { const r = await enviar(); if (pediuCodigo(r)) setPedido(r); else entrar(); }, () => {});
  // 410: the password was already made with this link; otherwise used or expired alike, so whoever made it just logs in
  if (bad) return (
    <Frame aba="Acesso à equipe | Navid" title={bad.usado ? "Você já criou a sua senha" : "Este link não vale mais"} sub={bad.usado
      ? "Entre com o seu e-mail e a senha que você criou. Esqueceu a senha? Na entrada, toque em “Esqueci a senha”."
      : <>{/não vale mais/.test(bad.msg) ? "Peça um link novo a quem convidou você." : bad.msg} Se você já criou a sua senha por ele, é só entrar com o seu e-mail.
        Esqueceu a senha? Na entrada, toque em “Esqueci a senha”.</>}>
      <a className="btn primary lg" href="/entrar" onClick={onLink("/entrar")}>Ir para a entrada</a>
    </Frame>
  );
  if (!inv) return <Frame aba="Acesso à equipe | Navid" title="Abrindo o link"><p className="muted">Um instante.</p></Frame>;
  const aba = `Acesso à equipe | ${inv.marca.nome_consultorio}`;
  // someone else logged in on this browser: creating the password here would swap their login
  if (logado && logado.email.toLowerCase() !== inv.email.toLowerCase()) return (
    <Frame marca={inv.marca} aba={aba} title="Este link é de outra pessoa" sub={`Este navegador está na conta de ${logado.nome}. Este link é para ${inv.nome} criar a senha no próprio aparelho.`}>
      <button type="button" className="btn primary lg" onClick={() => navigate("/", true)}>Voltar à clínica</button>
    </Frame>
  );
  if (pedido) return <CodigoDoConvite pedido={pedido} marca={inv.marca} enviar={enviar} voltar={() => setPedido(null)} voltarRotulo="Voltar" pronto={entrar} />;
  // a clinic with no name of its own shows the psychologist's: "a equipe de Helena Duarte" would repeat who invited
  const onde = inv.marca.nome_consultorio !== inv.marca.nome ? `para a equipe de ${inv.marca.nome_consultorio}` : "para trabalhar na clínica";
  return (
    <Frame marca={inv.marca} aba={aba} wide title={`Olá, ${first(inv.nome)}`} sub={
      <p>{inv.psicologo} chamou você {onde}, como {inv.funcao}. {inv.senha_nova ? "Crie uma senha nova para entrar." : "Leia o termo e crie a sua senha."}</p>
    }>
      <form className="form" onSubmit={s.submit}>
        <Field label="Seu e-mail de acesso"><input className="input" type="email" value={inv.email} readOnly /></Field>
        <SenhaNova label={inv.senha_nova ? "Senha nova" : "Crie uma senha"} hint="Pelo menos 8 caracteres. Ela é só sua: não empreste."
          senha={senha} setSenha={setSenha} repetir={repetir} setRepetir={setRepetir} autoFocus />
        {!inv.termo_aceito && (
          <div className="col" style={{ gap: 6 }}>
            <h2 className="h3">Termo de confidencialidade</h2>
            <Termo texto={inv.termo.texto} aceito={aceito} setAceito={setAceito} />
          </div>
        )}
        <Err msg={s.err} />
        <button type="submit" className="btn primary lg" disabled={s.busy || !aceito || !senhaPronta(senha, repetir)}>{s.busy ? "Entrando" : "Criar senha e entrar"}</button>
        <p className="tiny muted">Depois, você entra pela página de entrada do Navid com este e-mail e vê só o que a sua função permite. Os dados clínicos dos pacientes ficam só com quem atende.</p>
        <p className="tiny muted">Ao criar a senha, você concorda com os <a href="/termos" target="_blank" rel="noopener">Termos de Uso</a> e a <a href="/privacidade" target="_blank" rel="noopener">Política de Privacidade</a> do Navid.</p>
      </form>
    </Frame>
  );
}

/** The term changed after the member accepted it (or was never accepted): nothing else opens before it. */
export function TermoEquipe({ user, marca, onDone, sair }: { user: User; marca: Marca | null; onDone: () => void; sair: () => void }) {
  const [termo, setTermo] = useState<string[] | null>(null);
  const [aceito, setAceito] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { api.get<{ termo: { texto: string[] } }>("/meu-acesso").then((d) => setTermo(d.termo.texto), (e: Error) => setErr(e.message)); }, []);
  const s = useSubmit(() => api.post("/meu-acesso/termo", { aceito: true }), onDone);
  return (
    <Frame marca={marca} wide title="Termo de confidencialidade" sub={`${first(user.nome)}, antes de continuar, leia e aceite o termo de sigilo da clínica. Ele vale para o seu acesso como ${user.equipe?.funcao_nome ?? "membro da equipe"}.`}>
      {!termo ? <p className="muted">{err ?? "Um instante."}</p> : (
        <form className="form" onSubmit={s.submit}>
          <Termo texto={termo} aceito={aceito} setAceito={setAceito} />
          <Err msg={s.err} />
          <div className="row wrap">
            <button type="submit" className="btn primary lg" disabled={s.busy || !aceito}>{s.busy ? "Salvando" : "Aceitar e continuar"}</button>
            <button type="button" className="btn lg ghost" onClick={sair}>Sair</button>
          </div>
        </form>
      )}
    </Frame>
  );
}

/** The consultório's plan is paused: a member can't do anything about it, only the psychologist. */
/** A patient's link from another clinic (a patient of two): its session is in the other login. The link may carry this
 *  clinic's old address, or a clinic that does not exist: then it simply goes on. */
export function OutraClinica({ slug, meu, atual, seguir, trocar }: { slug: string; meu: string; atual: string; seguir: () => void; trocar: () => void }) {
  const [m, setM] = useState<Marca | null>(null);
  useEffect(() => {
    api.get<Marca>(`/c/${slug}`).then((d) => { if (d.slug === meu) seguir(); else setM(d); }, () => seguir());
  }, [slug, meu]);  // eslint-disable-line react-hooks/exhaustive-deps
  if (!m) return <Frame title="Abrindo"><p className="muted">Um instante.</p></Frame>;
  return (
    <Frame marca={m} aba={`${m.nome_consultorio} | Navid`} title={`Este link é de ${m.nome_consultorio}`}
      sub={`Você está na sua conta de ${atual || "outra clínica"}. Para ver o que ${m.nome_consultorio} mandou, entre com a sua conta de lá.`}>
      <div className="col" style={{ gap: 10 }}>
        <button type="button" className="btn primary lg" onClick={trocar}>Entrar em {m.nome_consultorio}</button>
        <button type="button" className="btn lg" onClick={seguir}>Continuar em {atual || "minha clínica"}</button>
      </div>
    </Frame>
  );
}

export function EquipePausada({ user, psicologo, sair }: { user: User; psicologo: string; sair: () => void }) {
  return (
    <Frame title="O acesso à clínica está pausado" sub={`${first(user.nome)}, a clínica de ${psicologo || "quem chamou você"} está com o plano pausado. Assim que o plano for reativado, o seu acesso volta como estava.`}>
      <button type="button" className="btn lg" onClick={sair}>Sair</button>
    </Frame>
  );
}
