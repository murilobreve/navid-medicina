import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { api } from "../lib/api";
import { DIAS, DIAS_CURTOS, dm, first, hm, parse } from "../lib/format";
import { navigate, onLink, useLocation } from "../lib/router";
import { aplicarMarca, aplicarTemaPaciente, lerPrevia, limparPrevia, PALETAS, type Marca } from "../lib/marca";
import { Field } from "../components/ui";
import { Assinatura, Cena } from "../components/Desenhos";
import { AbordagensPicker } from "../components/Abordagens";
import { BoasVindas, Capa, FeitoCom, Galeria, QuemAtende, Retrato } from "../components/Marca";
import type { AbordagemResumo, Livres, User } from "../lib/types";

/** Navid's own doors (entrar, criar): the consultório at night on the left, the form on the right. A patient's
 *  door (the invite) keeps the consultório's own name and colours on one card, and the wide steps too. */
function Frame({ title, sub, children, wide, marca }: { title: string; sub?: ReactNode; children: ReactNode; wide?: boolean; marca?: Marca | null }) {
  useEffect(() => { aplicarMarca(marca ?? null); }, [marca]);
  if (!marca && !wide) return (
    <div className="auth-dupla">
      <aside className="auth-arte" aria-hidden="true">
        <Cena nome="consultorio-noite" />
        <h2>Um espaço para o seu trabalho.</h2>
        <p>O consultório organizado para você estar presente em cada encontro.</p>
      </aside>
      <main className="auth-form" id="conteudo">
        <a href="/" onClick={onLink("/")} aria-label="Navid, página inicial"><Assinatura largura={130} /></a>
        <div className="col" style={{ gap: 8 }}>
          <h1>{title}</h1>
          {sub && <div className="muted">{sub}</div>}
        </div>
        {children}
      </main>
    </div>
  );
  const comCapa = !!marca && marca.estilo?.pagina !== "simples";
  return (
    <div className={`auth-wrap ${comCapa ? "com-capa" : ""}`}>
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
      {marca && <FeitoCom />}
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
  return { err, busy, submit };
}

const Err = ({ msg }: { msg: string | null }) => msg ? <p className="note" role="alert" style={{ background: "var(--bad-soft)", borderColor: "transparent", color: "var(--bad)" }}>{msg}</p> : null;

/** A psychologist's own consultório: the account, then the approaches. */
export function Setup({ onDone, codigo }: { onDone: () => void; codigo?: boolean }) {
  const previa = useState(lerPrevia)[0];  // what was tried in "Ver como fica o seu", if anything
  const [f, setF] = useState({ nome: "", nome_consultorio: previa?.nome ?? "", crp: "", email: "", senha: "", codigo: "" });
  const [abs, setAbs] = useState<string[]>([]);
  const [cat, setCat] = useState<AbordagemResumo[] | null>(null);
  const [passo, setPasso] = useState<1 | 2>(1);
  useEffect(() => { api.get<AbordagemResumo[]>("/abordagens").then(setCat, () => setCat([])); }, []);
  const s = useSubmit(async () => {
    await api.post("/auth/criar-consultorio", { ...f, abordagens: abs });
    const cor = previa && PALETAS[previa.paleta];
    if (previa) {
      await api.put("/profile", { ...(cor ? { cor: cor.cor, cor_escura: cor.cor_escura } : {}),
        ...(previa.logo ? { foto: previa.logo, foto_tipo: "logo" } : {}), ...(previa.foto_psi ? { foto_psi: previa.foto_psi } : {}) });
      limparPrevia();
    }
  }, () => { navigate("/", true); onDone(); });
  if (passo === 2) return (
    <Frame wide title="Como você atende?" sub="Escolha uma ou mais abordagens. O consultório se ajusta a cada uma: modelos do prontuário, formulação do caso, roteiro da sessão, tarefas e o que o paciente preenche no celular.">
      <form className="form" onSubmit={s.submit}>
        {cat ? <AbordagensPicker catalogo={cat} value={abs} onChange={setAbs} /> : <p className="muted">Carregando as abordagens.</p>}
        <p className="small muted">{abs.length === 0 ? "Escolha pelo menos uma." : abs.length === 1 ? "Todos os pacientes ficam nessa abordagem." : "A principal é a que os pacientes novos recebem. Em cada paciente você escolhe a dele."}</p>
        <Err msg={s.err} />
        <div className="row wrap">
          <button type="button" className="btn lg" onClick={() => setPasso(1)}>Voltar</button>
          <button type="submit" className="btn primary lg" disabled={s.busy || abs.length === 0}>{s.busy ? "Criando" : "Criar consultório"}</button>
        </div>
      </form>
    </Frame>
  );
  return (
    <Frame title="Seu consultório começa aqui" sub="Primeiro, o essencial. Cada psicólogo tem o seu, com os próprios pacientes, cores e mensagens.">
      <form className="form" onSubmit={(e) => { e.preventDefault(); setPasso(2); }}>
        {previa && <p className="note small">O consultório vai nascer com o nome, as cores{previa.logo ? ", o ícone" : ""}{previa.foto_psi ? " e a sua foto" : ""} que você montou na prévia. Dá para mudar depois em Configurações, Aparência.</p>}
        <Field label="Seu nome profissional"><input className="input" required value={f.nome} onChange={(e) => setF({ ...f, nome: e.target.value })} autoComplete="name" autoFocus /></Field>
        <Field label="Nome do consultório (opcional)" hint="Como os pacientes vão ver. Sem nome, aparece o seu."><input className="input" value={f.nome_consultorio} onChange={(e) => setF({ ...f, nome_consultorio: e.target.value })} placeholder={f.nome ? `Consultório ${f.nome}` : "Espaço Terapêutico Ipê"} /></Field>
        <Field label="CRP (opcional)" hint="Região e número, por exemplo 06/123456."><input className="input" value={f.crp} onChange={(e) => setF({ ...f, crp: e.target.value })} /></Field>
        <Field label="E-mail"><input className="input" type="email" required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} autoComplete="email" /></Field>
        <Field label="Senha" hint="Pelo menos 8 caracteres."><input className="input" type="password" required minLength={8} value={f.senha} onChange={(e) => setF({ ...f, senha: e.target.value })} autoComplete="new-password" /></Field>
        {codigo && <Field label="Código de cadastro" hint="Este Navid ainda está em teste: peça o código a quem administra."><input className="input" required value={f.codigo} onChange={(e) => setF({ ...f, codigo: e.target.value })} /></Field>}
        <button type="submit" className="btn primary lg">Continuar: abordagens</button>
        <span className="tiny muted" style={{ textAlign: "center" }}>Passo 1 de 2. Já tem consultório? <a href="/entrar" onClick={onLink("/entrar")}>Entrar</a></span>
      </form>
    </Frame>
  );
}

function LoginForm({ onDone, slug }: { onDone: () => void; slug?: string }) {
  const [f, setF] = useState({ email: "", senha: "" });
  const s = useSubmit(() => api.post("/auth/entrar", { ...f, slug }), () => { navigate("/", true); onDone(); });
  return (
    <form className="form" onSubmit={s.submit}>
      <Field label="E-mail"><input className="input" type="email" required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} autoComplete="email" autoFocus /></Field>
      <Field label="Senha"><input className="input" type="password" required value={f.senha} onChange={(e) => setF({ ...f, senha: e.target.value })} autoComplete="current-password" /></Field>
      <Err msg={s.err} />
      <button type="submit" className="btn primary lg" disabled={s.busy}>{s.busy ? "Entrando" : "Entrar"}</button>
    </form>
  );
}

export function Login({ onDone }: { onDone: () => void }) {
  return (
    <Frame title="Entrar no seu consultório" sub="Psicólogo ou paciente: o e-mail leva você ao seu consultório.">
      <LoginForm onDone={onDone} />
      <p className="small muted" style={{ marginTop: 14 }}>Paciente sem conta ainda? Use o link de convite que o seu psicólogo enviou. Esqueceu a senha? Peça um convite novo a ele. Psicólogo sem consultório? <a href="/criar" onClick={onLink("/criar")}>Criar o seu</a>.</p>
    </Frame>
  );
}

/** The consultório's own page, /c/<slug>: the link in the Instagram bio. Who it is, a way to ask for a first
 *  conversation (it lands in the waiting list), WhatsApp and Instagram, and the door for its patients. */
export function ConsultorioPage({ slug, onDone, logado }: { slug: string; onDone: () => void; logado: User | null }) {
  const [m, setM] = useState<Marca | null>(null);
  const [bad, setBad] = useState<string | null>(null);
  const [modo, setModo] = useState<"inicio" | "conversa" | "enviado" | "entrar">("inicio");
  const [quem, setQuem] = useState("");
  const [pedido, setPedido] = useState<string | null>(null);
  // ?previa=<token>: the page as a proposal of Personalizar com IA would make it (only the parts in ?partes=)
  const params = useLocation().params;
  const previa = params.get("previa"), partes = params.get("partes"), temaPrevia = params.get("tema");
  useEffect(() => {
    const q = previa ? `?previa=${encodeURIComponent(previa)}${partes ? `&partes=${encodeURIComponent(partes)}` : ""}` : "";
    api.get<Marca>(`/c/${slug}${q}`).then(setM, (e: Error) => setBad(e.message));
  }, [slug, previa, partes]);
  useEffect(() => {
    if (!m) return;
    aplicarMarca(m);
    aplicarTemaPaciente(m.estilo);
    if (m.previa) {  // the preview shows the theme chosen beside it, unless the proposal fixes one for the patient
      const t = m.estilo?.tema_paciente;
      document.documentElement.dataset.theme = t === "claro" ? "light" : t === "escuro" ? "dark" : temaPrevia === "escuro" ? "dark" : "light";
    }
    document.title = m.nome_consultorio;
    // an old address (the consultório changed it): show the new one in the address bar
    if (!m.previa && m.slug && m.slug !== slug && location.pathname.startsWith(`/c/${slug}`)) navigate(`/c/${m.slug}`, true);
  }, [m, slug, temaPrevia]);
  if (bad) return <Frame title="Consultório não encontrado" sub={bad}><a className="btn" href="/" onClick={onLink("/")}>Ir para o Navid</a></Frame>;
  if (!m) return <div className="auth-wrap"><p className="muted">Um instante.</p></div>;
  const psi = first(m.nome) || "o consultório";
  const zap = m.whatsapp ? `https://wa.me/${m.whatsapp.length <= 11 ? "55" : ""}${m.whatsapp}?text=${encodeURIComponent(`Oi, ${psi}. Vi a sua página e queria saber sobre o atendimento.`)}` : "";
  return (
    <div className={`bio ${m.estilo?.pagina === "simples" ? "simples" : ""}`}>
      {m.previa && <div className="previa-faixa" role="status"><i aria-hidden />Prévia: ainda não está no ar</div>}
      <Capa m={m} className="bio-capa" />
      <main className="bio-corpo" id="conteudo">
        <header className="bio-topo">
          <Retrato m={m} size={104} />
          <h1>{m.nome_consultorio}</h1>
          {m.frase && <p className="bio-frase">{m.frase}</p>}
          <span className="muted row" style={{ gap: 8, justifyContent: "center" }}>
            {m.foto_psi && <img className="retrato" src={m.foto_psi} alt="" width={28} height={28} />}
            {m.nome_consultorio === m.nome ? (m.titulo_prof || "Psicologia") : m.titulo_prof ? `${m.titulo_prof} ${m.nome}` : m.nome}{m.crp ? `, CRP ${m.crp}` : ""}
          </span>
          <span className="small muted">Atendimento online{m.cidade ? `, de ${m.cidade}` : ""}</span>
        </header>
        {m.apresentacao && <p className="bio-texto">{m.apresentacao}</p>}
        {m.abordagens.length > 0 && <div className="row wrap" style={{ gap: 6, justifyContent: "center" }}>{m.abordagens.map((a) => <span key={a} className="chip brand">{a}</span>)}</div>}

        {modo === "inicio" && (
          <div className="bio-acoes">
            <button type="button" className="btn primary lg" onClick={() => setModo("conversa")}>{m.aceitando === false || m.aceitando === 0 ? "Entrar na lista de espera" : "Quero marcar uma conversa"}</button>
            {zap && <a className="btn lg" href={zap} target="_blank" rel="noreferrer">Conversar no WhatsApp</a>}
            {m.instagram && <a className="btn lg" href={`https://instagram.com/${m.instagram}`} target="_blank" rel="noreferrer">@{m.instagram} no Instagram</a>}
            {logado && !m.previa ? <a className="btn lg ghost" href="/" onClick={onLink(logado.papel === "pac" ? "/paciente" : "/")}>Voltar ao consultório</a>
              : <button type="button" className="btn lg ghost" onClick={() => setModo("entrar")}>Já sou paciente, entrar</button>}
          </div>
        )}
        {modo === "inicio" && <QuemAtende m={m} />}
        {modo === "inicio" && <Galeria m={m} />}
        {modo === "conversa" && <Interesse m={m} slug={slug} onVoltar={() => setModo("inicio")} onEnviado={(n, h) => { setQuem(n); setPedido(h); setModo("enviado"); }} />}
        {modo === "enviado" && (
          <div className="card col" style={{ gap: 8 }}>
            <h2 className="h3">Pronto, {first(quem)}.</h2>
            <p>{psi[0].toUpperCase() + psi.slice(1)} recebeu o seu contato e vai responder pelo WhatsApp{pedido ? ` para confirmar ${DIAS[parse(pedido).getDay()]}, ${dm(pedido)} às ${hm(pedido)}` : ""}.</p>
            <div><button type="button" className="btn" onClick={() => setModo("inicio")}>Voltar</button></div>
          </div>
        )}
        {modo === "entrar" && (
          <div className="card col" style={{ gap: 12 }}>
            <h2 className="h3">Entrar no consultório</h2>
            <LoginForm onDone={onDone} slug={slug} />
            <p className="small muted">Primeira vez? A conta é criada pelo link de convite que {psi} envia no WhatsApp.</p>
            <div><button type="button" className="btn ghost" onClick={() => setModo("inicio")}>Voltar</button></div>
          </div>
        )}
        <p className="tiny muted" style={{ textAlign: "center" }}>Em emergência, ligue 188 (CVV, 24 horas) ou 192 (SAMU).</p>
        <div style={{ textAlign: "center" }}><FeitoCom /></div>
      </main>
    </div>
  );
}

function Interesse({ m, slug, onVoltar, onEnviado }: { m: Marca; slug: string; onVoltar: () => void; onEnviado: (nome: string, horario: string | null) => void }) {
  const [f, setF] = useState({ nome: "", telefone: "", preferencia: "", mensagem: "", aceite: false, site: "" });
  const [horario, setHorario] = useState<string | null>(null);
  const [livres, setLivres] = useState<string[] | null>(null);
  const carregar = () => { if (m.mostrar_horarios) api.get<Livres>(`/c/${slug}/livres`).then((d) => setLivres(d.livres), () => setLivres([])); };
  useEffect(carregar, [slug, m.mostrar_horarios]);  // eslint-disable-line react-hooks/exhaustive-deps
  const s = useSubmit(async () => {
    if (m.previa) throw new Error("Na prévia o envio fica desligado. Na página de verdade, o contato chega na sua lista de espera.");
    try { await api.post(`/c/${slug}/interesse`, { ...f, horario }); }
    catch (e) { if (horario) { setHorario(null); carregar(); } throw e; }  // the time was taken meanwhile: show the ones still free
  }, () => onEnviado(f.nome, horario));
  const psi = first(m.nome) || "o consultório";
  return (
    <form className="card form" onSubmit={s.submit}>
      <h2 className="h3">{m.aceitando === false || m.aceitando === 0 ? "Lista de espera" : "Marcar uma conversa"}</h2>
      <p className="small muted">Deixe o seu contato: {psi} responde pelo WhatsApp para combinar um horário.</p>
      <Field label="Seu nome"><input className="input" required maxLength={80} value={f.nome} onChange={(e) => setF({ ...f, nome: e.target.value })} autoComplete="name" autoFocus /></Field>
      <Field label="WhatsApp, com DDD"><input className="input" required inputMode="tel" maxLength={30} value={f.telefone} onChange={(e) => setF({ ...f, telefone: e.target.value })} autoComplete="tel" placeholder="(11) 99999-0000" /></Field>
      {livres && livres.length > 0 ? <EscolherHorario livres={livres} valor={horario} set={setHorario} psi={psi} />
        : <Field label="Dias e horários que servem (opcional)"><input className="input" maxLength={200} value={f.preferencia} onChange={(e) => setF({ ...f, preferencia: e.target.value })} placeholder="Terça ou quinta, à noite" /></Field>}
      <Field label="Quer contar algo? (opcional)" hint="Não precisa detalhar. Só o que quiser."><textarea className="input" rows={3} maxLength={500} value={f.mensagem} onChange={(e) => setF({ ...f, mensagem: e.target.value })} /></Field>
      <input className="campo-robo" tabIndex={-1} autoComplete="off" aria-hidden name="site" value={f.site} onChange={(e) => setF({ ...f, site: e.target.value })} />
      <label className="row small" style={{ gap: 8, alignItems: "flex-start" }}>
        <input type="checkbox" required checked={f.aceite} onChange={(e) => setF({ ...f, aceite: e.target.checked })} style={{ marginTop: 3 }} />
        <span>Concordo que {psi} entre em contato comigo pelo WhatsApp sobre o atendimento. Meus dados ficam só com o consultório.</span>
      </label>
      <Err msg={s.err} />
      <div className="row wrap">
        <button type="submit" className="btn primary lg" disabled={s.busy}>{s.busy ? "Enviando" : "Enviar contato"}</button>
        <button type="button" className="btn lg ghost" onClick={onVoltar}>Voltar</button>
      </div>
    </form>
  );
}

/** The free times of the next two weeks, by day. Choosing one is optional: the psychologist confirms it. */
function EscolherHorario({ livres, valor, set, psi }: { livres: string[]; valor: string | null; set: (h: string | null) => void; psi: string }) {
  const porDia = new Map<string, string[]>();
  for (const x of livres) porDia.set(x.slice(0, 10), [...(porDia.get(x.slice(0, 10)) ?? []), x]);
  const dias = [...porDia.keys()].slice(0, 10);
  const [dia, setDia] = useState(dias[0]);
  return (
    <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}>
      <span>Escolha um horário para a primeira conversa (opcional)</span>
      <div className="dias-livres" role="group" aria-label="Dia">
        {dias.map((x) => <button key={x} type="button" aria-pressed={x === dia} onClick={() => setDia(x)}><b>{DIAS_CURTOS[parse(x).getDay()]}</b>{dm(x)}</button>)}
      </div>
      <div className="slots" role="group" aria-label="Horário">
        {(porDia.get(dia) ?? []).map((x) => <button key={x} type="button" aria-pressed={x === valor} onClick={() => set(x === valor ? null : x)}>{hm(x)}</button>)}
      </div>
      <span className="hint">{valor ? `Você vai pedir ${DIAS[parse(valor).getDay()]}, ${dm(valor)} às ${hm(valor)}. A sessão fica marcada quando ${psi} confirmar pelo WhatsApp.` : "Online, por vídeo. Se nenhum servir, envie sem escolher e combine pelo WhatsApp."}</span>
    </fieldset>
  );
}

function Apresentacao({ m }: { m: Marca }) {
  return (
    <div className="col" style={{ gap: 8 }}>
      {m.frase && <p className="bio-frase" style={{ fontSize: 15, margin: 0 }}>{m.frase}</p>}
      {m.apresentacao && <p style={{ whiteSpace: "pre-wrap" }}>{m.apresentacao}</p>}
      {m.abordagens.length > 0 && <div className="row wrap" style={{ gap: 6 }}>{m.abordagens.map((a) => <span key={a} className="chip brand">{a}</span>)}</div>}
      <QuemAtende m={m} compacto />
      <Galeria m={m} />
    </div>
  );
}

/** A patient opens the invite: the consultório first (photo, name, the psychologist's words), then the account. */
export function Invite({ slug, token, onDone }: { slug: string; token: string; onDone: () => void }) {
  const [inv, setInv] = useState<{ nome: string; email: string; psicologo: string; marca: Marca } | null>(null);
  const [bad, setBad] = useState<string | null>(null);
  const [f, setF] = useState({ email: "", senha: "" });
  useEffect(() => {
    api.get<{ nome: string; email: string; psicologo: string; marca: Marca }>(`/c/${slug}/convites/${token}`).then(
      (d) => { setInv(d); aplicarTemaPaciente(d.marca.estilo); setF((x) => ({ ...x, email: d.email && !d.email.endsWith("@exemplo.com.br") ? d.email : "" })); },
      (e: Error) => setBad(e.message));
  }, [slug, token]);
  const s = useSubmit(() => api.post(`/c/${slug}/convites/${token}`, f), () => { navigate("/paciente", true); onDone(); });
  if (bad) return <Frame title="Convite vencido" sub={bad}><a className="btn" href={`/c/${slug}`} onClick={onLink(`/c/${slug}`)}>Ir para o consultório</a></Frame>;
  if (!inv) return <Frame title="Abrindo o convite"><p className="muted">Um instante.</p></Frame>;
  const m = inv.marca;
  return (
    <Frame marca={m} title={`Olá, ${first(inv.nome)}`} sub={
      <div className="col" style={{ gap: 10 }}>
        <p>{inv.psicologo[0].toUpperCase() + inv.psicologo.slice(1)} convidou você para o {m.nome_consultorio === m.nome ? "consultório online" : m.nome_consultorio}. Com a sua conta você vê as sessões, entra na sala de espera, faz as tarefas e paga pelo Pix.</p>
        <BoasVindas m={m} />
        <Apresentacao m={m} />
      </div>
    }>
      <form className="form" onSubmit={s.submit}>
        <Field label="Seu e-mail"><input className="input" type="email" required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} autoComplete="email" autoFocus /></Field>
        <Field label="Crie uma senha" hint="Pelo menos 8 caracteres."><input className="input" type="password" required minLength={8} value={f.senha} onChange={(e) => setF({ ...f, senha: e.target.value })} autoComplete="new-password" /></Field>
        <Err msg={s.err} />
        <button type="submit" className="btn primary lg" disabled={s.busy}>{s.busy ? "Criando" : "Criar conta e entrar"}</button>
        <p className="tiny muted">Só você e {first(m.nome) || "o seu psicólogo"} veem o que fica aqui. As anotações das sessões não aparecem para você.</p>
      </form>
    </Frame>
  );
}
