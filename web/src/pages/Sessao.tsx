/** The patient's side of the video session: get ready (camera, a breath, the check-in), wait, talk. */
import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ExternalLink, MicOff, MonitorUp, PhoneOff, Settings } from "lucide-react";
import { useApp } from "../App";
import { api } from "../lib/api";
import { dm, first, hora, isoMin, parse, when } from "../lib/format";
import { navigate, onLink } from "../lib/router";
import { avisosMidia, useChamada, useMidia } from "../lib/chamada";
import { Drawer, ErrorBox, Loading, useAction, useConfirmar, useData, Vazio } from "../components/ui";
import { Tela } from "../components/Tela";
import { CheckinFeito, CheckinForm, janelaCheckin, quem, quemCom, Respirar } from "./Jornada";
import type { Appointment, Patient } from "../lib/types";
import { chegouPeloMeet } from "../components/DoPaciente";
import { Barra, ChatChamada, DetalhesConexao, PainelAparelhos, Previa, Qualidade, Remoto, somDeChegada } from "../components/Chamada";

/** The session's room: open from 10 minutes before until an hour after its end, and while it runs, up to three hours past
 *  its length (app/sala.py), so a session at 23:45 that goes past midnight lets the patient back in. */
function janelaDaSala(a: Appointment, agora: string): "cedo" | "aberta" | "fechou" {
  const t = parse(agora).getTime(), ini = parse(a.inicio).getTime();
  if (a.status === "andamento" && a.iniciada_em && t <= parse(a.iniciada_em).getTime() + (a.duracao + 180) * 60000) return "aberta";
  if (t < ini - 10 * 60000) return "cedo";
  return t <= ini + (a.duracao + 60) * 60000 ? "aberta" : "fechou";
}

/** "às 9h50", "amanhã (25/10) às 9h50", "em 28/10, às 9h50": when the room (or the link) opens, in the title's words. */
function abreEm(abre: number, agora: string): string {
  const s = isoMin(new Date(abre)), q = when(s, agora);
  return q.startsWith("hoje") ? `às ${hora(s)}` : q.startsWith("amanhã") ? `amanhã (${dm(s)}) às ${hora(s)}` : `em ${dm(s)}, às ${hora(s)}`;
}

/** The server's time going on by itself: the page is asked for once (the top bar does not refresh during a call), and a
 *  page opened before the room opens must see it open, at its minute, without a reload. */
function useAgora(servidor: string | undefined): string | undefined {
  const desvio = useRef<number | null>(null);
  const [, bater] = useState(0);
  useEffect(() => { if (servidor) desvio.current = parse(servidor).getTime() - Date.now(); }, [servidor]);
  useEffect(() => { const t = window.setInterval(() => bater((x) => x + 1), 15000); return () => window.clearInterval(t); }, []);
  if (!servidor) return undefined;
  return isoMin(new Date(Date.now() + (desvio.current ?? parse(servidor).getTime() - Date.now())));
}

export default function Sessao({ pid, aid }: { pid: number; aid: number }) {
  const { pub: pubServidor, marca, user } = useApp();
  const agoraVivo = useAgora(pubServidor?.agora);
  const pub = pubServidor && agoraVivo ? { ...pubServidor, agora: agoraVivo } : pubServidor;
  const [dentro, setDentro] = useState(false);
  const act = useAction();
  const confirmar = useConfirmar();
  const midia = useMidia(dentro);  // the noise reduction and the gate run only in the room (or while their panel is open)
  const [mudarCk, setMudarCk] = useState(false);
  const [ajustar, setAjustar] = useState(false);  // the device lists, folded under the preview
  const [parar, setParar] = useState(false);  // stopping the transcript: this session only, or the authorization
  // the call's text chat: open or not, and how many of the other person's messages were seen
  const [chatAberto, setChatAberto] = useState(false);
  const [vistas, setVistas] = useState(0);
  // the psychologist's "Ver como paciente" shows this page, but the call is the patient's own
  const previa = user?.papel === "psi";
  const ch = useChamada(aid, "pac", dentro && !previa, midia.stream);
  useEffect(() => { if (chatAberto) setVistas(ch.chat.length); }, [chatAberto, ch.chat.length]);
  const novas = ch.chat.slice(vistas).filter((m) => !m.meu).length;
  // talking with the psychologist, the room's own messages say when it ends: the page stops asking for the whole record.
  // Waiting in the room, once a minute, for an end made outside the call (the session marked as done from the agenda)
  const emConversa = dentro && !!ch.remoto && (ch.estado === "conectada" || ch.estado === "instavel");
  const { data: p, error, reload } = useData<Patient>(`/patients/${pid}`, emConversa ? 0 : dentro ? 60000 : 20000, true);
  // the psychologist arrives: a soft sound and, on a phone, a buzz (the patient may be looking away while waiting)
  const chegou = useRef(false);
  useEffect(() => {
    if (!dentro) { chegou.current = false; return; }
    if (emConversa && !chegou.current) { chegou.current = true; void somDeChegada(midia.escolhidos.alto); navigator.vibrate?.(200); }
  }, [emConversa, dentro]);  // eslint-disable-line react-hooks/exhaustive-deps
  // waiting or talking, the phone's screen stays on (it would lock during a ten-minute wait)
  useEffect(() => {
    if (!dentro || !("wakeLock" in navigator)) return;
    let trava: WakeLockSentinel | null = null, vivo = true;
    const pedir = () => { if (vivo && document.visibilityState === "visible") navigator.wakeLock.request("screen").then((t) => { if (vivo) trava = t; else void t.release(); }, () => {}); };
    pedir();
    document.addEventListener("visibilitychange", pedir);
    return () => { vivo = false; document.removeEventListener("visibilitychange", pedir); void trava?.release().catch(() => {}); };
  }, [dentro]);
  const palco = useRef<HTMLDivElement>(null);
  const remotoEl = useRef<HTMLVideoElement | null>(null);
  // the psychologist sees at once when the camera or the microphone goes off, or the screen is shared
  useEffect(() => { ch.avisarMidia(midia.cam, midia.mic && !!midia.audio, midia.tela); }, [midia.cam, midia.mic, midia.audio, midia.tela]);  // eslint-disable-line react-hooks/exhaustive-deps
  // camera and microphone allowed before (another session, this browser): the preview opens by itself, as in Meet,
  // once the room is open (from 10 minutes before); a page opened days ahead keeps the camera off
  const sessao = p?.sessoes.find((s) => s.id === aid);
  const janela = sessao && pub ? janelaDaSala(sessao, pub.agora) : null;
  const salaAberta = !!sessao && sessao.sala?.tipo !== "meet" && janela === "aberta";
  useEffect(() => {
    if (!salaAberta || previa || !navigator.permissions?.query) return;
    let vivo = true;
    Promise.all(["camera", "microphone"].map((n) => navigator.permissions.query({ name: n as PermissionName }).then((r) => r.state, () => "prompt")))
      .then((st) => { if (vivo && st.every((x) => x === "granted")) void midia.ligar(true); }, () => {});
    return () => { vivo = false; };
  }, [salaAberta]);  // eslint-disable-line react-hooks/exhaustive-deps
  // the end, by the room's message or seen on the refresh, stays the end until a refresh says otherwise: the session
  // reopened by the psychologist (ended by mistake) offers the room again
  const [fimEm, setFimEm] = useState<{ p: Patient | null | undefined } | null>(null);
  const pAgora = useRef(p);
  pAgora.current = p;
  useEffect(() => {
    if (ch.estado === "encerrada") setFimEm({ p: pAgora.current });
    if (ch.estado === "encerrada" || ch.estado === "negada") reload();  // refused: most often, it ended meanwhile
  }, [ch.estado, reload]);
  const terminou = sessao?.status === "realizada" || (!!fimEm && fimEm.p === p);
  // the call ended, moved to another tab or was refused: camera off
  useEffect(() => {
    if (terminou || ch.estado === "outra_aba" || ch.estado === "negada") midia.desligar();
    if (terminou) setDentro(false);
  }, [terminou, ch.estado]);  // eslint-disable-line react-hooks/exhaustive-deps
  const entrar = async () => {
    if (!sessao) return;
    // what is not open yet opens now; without a camera the patient talks with the microphone, or just listens
    let comMic = !!midia.audio;
    if (!midia.audio && !midia.camera) comMic = !!(await midia.ligar(true))?.getAudioTracks().length;
    // without a microphone the psychologist won't hear: said before, never found out in the call
    if (!comMic && !(await confirmar({ titulo: "Entrar sem microfone?", confirmar: "Entrar assim mesmo", cancelar: "Voltar e arrumar",
      texto: `Sem o microfone, ${quem(pub?.perfil.nome ?? "")} não vai ouvir você. Dá para conversar pelo chat da chamada, ou arrumar o microfone antes de entrar.` }))) return;
    // in only once the server took it: refused (the room closed meanwhile), the page shows how the session is now
    if (!sessao.sala_espera_em && sessao.status !== "andamento" && await act(() => api.patch(`/appointments/${sessao.id}`, { status: "sala_espera" })) === null) { reload(); return; }
    setDentro(true);
  };
  // "Trazer a sessão para cá" reloads this tab: it goes straight back in (the camera was already allowed)
  const voltar = useRef(false);
  useEffect(() => {
    if (!sessao || !janela || voltar.current) return;
    voltar.current = true;
    let marcado = false;
    try { marcado = sessionStorage.getItem(`navid:entrar:${aid}`) === "1"; sessionStorage.removeItem(`navid:entrar:${aid}`); } catch { /* no storage */ }
    if (marcado && janela === "aberta" && !previa && !terminou) void entrar();
  }, [sessao, janela]);  // eslint-disable-line react-hooks/exhaustive-deps

  if (error && !p) return <ErrorBox msg={error} retry={reload} />;
  if (!p || !pub) return <Loading />;
  // the psychologist's first name, or "a clínica" when the profile has no name
  const nome = pub.perfil.nome ?? "";
  const psi = quem(nome), Psi = quem(nome, true);
  const a = sessao;
  const now = pub.agora;
  const voltarInicio = <a className="small muted wiki-voltar sessao-voltar" href="/paciente" onClick={onLink("/paciente")}><ArrowLeft size={14} />Voltar ao início</a>;
  if (!a) return (
    <div className="card">
      <Vazio cena="pagina-nao-encontrada" titulo="Sessão não encontrada" acao={<button type="button" className="btn" onClick={() => navigate("/paciente")}>Voltar ao início</button>}>
        O link pode estar incompleto. As suas sessões aparecem no início.
      </Vazio>
    </div>
  );
  const abre = parse(a.inicio).getTime() - 10 * 60000;
  // once it began (past midnight too: one at 23h45 is not "ontem" at 0h10), the time it started; before, when it is
  const quando = janela === "aberta" && a.inicio <= now ? `que começou às ${hora(a.inicio)}` : when(a.inicio, now);
  const ck = janelaCheckin(p, a, now);
  // on Google Meet the call happens in Meet's own tab: this page keeps the check-in and the minute to arrive
  const meet = a.sala?.tipo === "meet" ? a.sala.link : null;

  const sair = () => {
    setDentro(false); midia.desligar();
    // left before the session began: the home and the psychologist stop showing them as waiting
    if (!previa && a.sala_espera_em && a.status !== "andamento") api.patch(`/appointments/${a.id}`, { status: "saiu_espera" }).catch(() => { /* the next visit fixes it */ });
    navigate("/paciente");
  };
  const pararSoAgora = () => {
    setParar(false);
    ch.pararTranscricao(false);  // the server pauses it as the message passes
  };
  const retirar = async () => {
    setParar(false);
    if (await act(() => api.post(`/patients/${pid}/transcricao/consentimento`, { aceito: false }), "Autorização retirada. A transcrição parou e nenhuma sessão nova será transcrita.")) ch.pararTranscricao(true);
  };
  const trazerParaCa = () => {
    try { sessionStorage.setItem(`navid:entrar:${aid}`, "1"); } catch { /* it reloads all the same */ }
    location.reload();
  };
  const janelaTxt = janela === "cedo" ? `A sala abre ${abreEm(abre, now)}, 10 minutos antes.`
    : janela === "fechou" ? `A sala desta sessão já fechou. Se precisar, fale com ${psi}.`
    : "Use fone de ouvido, num lugar reservado, onde ninguém escute.";
  const pararDialogo = parar && (
    <Drawer centro pequeno={!dentro} title="Parar a transcrição?" onClose={() => setParar(false)} footer={<>
      <button type="button" className="btn ghost" onClick={() => setParar(false)}>Manter a transcrição</button>
      <span className="row wrap" style={{ gap: 8 }}>
        <button type="button" className="btn" onClick={() => void retirar()}>Retirar a autorização</button>
        {dentro && <button type="button" className="btn primary" onClick={pararSoAgora}>Parar só nesta sessão</button>}
      </span>
    </>}>
      <p style={{ margin: 0 }}>{dentro
        ? `Você pode parar só nesta sessão, ou retirar a autorização: aí nenhuma sessão nova é transcrita. Nos dois casos, ${psi} recebe o aviso na hora.`
        : `Retirar a autorização para a transcrição: ${psi} recebe o aviso, e nenhuma sessão nova é transcrita. Para parar só nesta sessão, diga ${nome.trim() ? `a ${psi}` : "à clínica"} no Meet.`}</p>
    </Drawer>
  );

  if (a.status === "cancelada" || a.status === "faltou") return (
    <div className="card">
      <Vazio cena="agenda" titulo={a.status === "cancelada" ? "Esta sessão foi desmarcada." : "Esta sessão já passou."} acao={<button type="button" className="btn" onClick={() => navigate("/paciente")}>Voltar ao início</button>} />
    </div>
  );
  if (terminou) return (
    <div className="col" style={{ gap: 14, maxWidth: 720 }}>
      <section className="card col" style={{ gap: 6 }}>
        <h1 className="h3" style={{ fontSize: 24 }}>A sessão terminou</h1>
        <p className="muted">Obrigado por hoje, {first(p.nome)}. Se algo ficou pesado, respire com calma antes de voltar às suas coisas.</p>
      </section>
      <div><button type="button" className="btn" onClick={() => navigate("/paciente")}>Voltar ao início</button></div>
    </div>
  );

  // the check-in sits above the button: on a phone the form itself is far below
  const checkin = ck.aberta && (ck.feito && !mudarCk ? <CheckinFeito c={ck.feito} psi={nome} onMudar={() => setMudarCk(true)} claro />
    : !mudarCk && <span className="small sessao-ck-atalho">Se quiser, conte como você chega hoje (opcional). <a href="#checkin" onClick={(e) => { e.preventDefault(); irAoCheckin(); }}>Fazer o check-in</a></span>);
  const verAparelhos = midia.pediu && (ajustar || avisosMidia(midia.erros).length > 0);
  // the form's title comes to the top, below the fixed bar (scroll-margin-top), and takes the focus: a reader starts there
  const irAoCheckin = () => {
    const el = document.getElementById("checkin");
    el?.scrollIntoView({ behavior: "smooth", block: "start" });
    const t = el?.querySelector<HTMLElement>("h2, h3");
    if (t) { t.tabIndex = -1; t.focus({ preventScroll: true }); }
  };

  if (!dentro) return (
    <div className="grid g-wide" style={{ alignItems: "start" }}>
      {meet ? (
        <section className="card col" style={{ gap: 14 }}>
          {voltarInicio}
          <div className="col" style={{ gap: 2 }}>
            <span className="contexto">{marca && marca.nome_consultorio !== nome ? `${marca.nome_consultorio}, sessão pelo Google Meet` : "Sessão pelo Google Meet"}</span>
            <h1 style={{ fontSize: "clamp(24px, 3vw, 30px)" }}>Sua sessão com {psi}, {quando}</h1>
          </div>
          {p.transcricao.autorizada && p.transcricao.agora.includes(a.id) && (
            <div className="transcrevendo pac fixo" role="status">
              <i />Esta sessão está sendo transcrita em texto
              <button type="button" onClick={() => setParar(true)}>Parar</button>
            </div>
          )}
          <p className="meet-frase">Você vai pedir para entrar e {psi} aceita.</p>
          <ol className="meet-passos small">
            <li>Toque em <b>Entrar pelo Google Meet</b>. O Meet abre em outra aba.</li>
            <li>Escreva o seu nome e toque em <b>Pedir para participar</b>.</li>
            <li>Espere {psi} aceitar. Não precisa ter conta no Google.</li>
          </ol>
          {checkin}
          <div className="row wrap">
            {janela !== "aberta" || previa
              ? <button type="button" className="btn primary lg" disabled><ExternalLink size={16} />Entrar pelo Google Meet</button>
              : <a className="btn primary lg" href={meet} target="_blank" rel="noopener noreferrer" onClick={() => chegouPeloMeet(a)}><ExternalLink size={16} />Entrar pelo Google Meet</a>}
          </div>
          {previa && <p className="note small">Esta é a prévia do que o paciente vê. Você abre o Meet pela sala de atendimento, na agenda.</p>}
          <span className="small muted">{janela === "cedo" ? `O link abre ${abreEm(abre, now)}, 10 minutos antes.` : janelaTxt}</span>
          {p.transcricao.autorizada && <p className="tiny muted">Nada é gravado em áudio. Você autorizou a transcrição em texto: quando ela estiver ligada, o aviso aparece aqui e no chat do Meet.</p>}
        </section>
      ) : (
      <section className="card col" style={{ gap: 14 }}>
        {voltarInicio}
        <div className="col" style={{ gap: 2 }}>
          <span className="contexto">{marca && marca.nome_consultorio !== nome ? `${marca.nome_consultorio}, sessão por vídeo` : "Sessão por vídeo"}</span>
          <h1 style={{ fontSize: "clamp(24px, 3vw, 30px)" }}>Sua sessão com {psi}, {quando}</h1>
        </div>
        <Previa midia={midia} />
        {/* the browser's own question comes next: said before, in plain words */}
        {!midia.pediu && <p className="small" style={{ margin: 0 }}>O navegador vai perguntar se pode usar a câmera e o microfone. Toque em <b>Permitir</b>.</p>}
        <div className="row wrap">
          {/* the room still closed: testing the camera is what there is to do now, so it leads */}
          <button type="button" className={`btn lg ${janela === "aberta" ? "primary" : ""}`} disabled={janela !== "aberta" || previa} onClick={entrar}>{a.status === "andamento" ? "Entrar na sessão" : "Entrar na sala de espera"}</button>
          {!midia.pediu ? <button type="button" className={`btn ${janela !== "aberta" ? "primary lg" : ""}`} onClick={() => void midia.ligar(true)}>Testar câmera e microfone</button>
            : <button type="button" className="btn ghost" aria-expanded={verAparelhos} onClick={() => setAjustar(!verAparelhos)}><Settings size={15} />Ajustar câmera e som</button>}
        </div>
        {checkin}
        {verAparelhos && <PainelAparelhos midia={midia} comPrevia />}
        {previa && <p className="note small">Esta é a prévia do que o paciente vê. A chamada acontece pela sala de atendimento, na agenda.</p>}
        <span className="small muted">{janelaTxt}</span>
        <p className="tiny muted">A chamada vai direto do seu aparelho para o {quemCom("de", nome)}, criptografada. Nada é gravado{p.transcricao.autorizada ? " em áudio. Você autorizou a transcrição em texto e vê na tela quando ela estiver ligada" : ""}.</p>
      </section>
      )}
      <div className="col" style={{ gap: 14 }}>
        {ck.aberta && (!ck.feito || mudarCk) && <div id="checkin"><CheckinForm a={a} now={now} psi={nome} inicial={ck.feito} onFeito={() => setMudarCk(false)} onVoltar={ck.feito ? () => setMudarCk(false) : undefined} /></div>}
        <section className="card col" style={{ gap: 10, alignItems: "center" }}>
          <h2 className="h3" style={{ alignSelf: "flex-start" }}>Um minuto para chegar</h2>
          <Respirar />
        </section>
      </div>
      {pararDialogo}
    </div>
  );

  const conectado = ch.remoto && (ch.estado === "conectada" || ch.estado === "instavel");
  const transcrevendo = p.transcricao.autorizada && (ch.transcrevendo ?? p.transcricao.agora.includes(aid));
  const aviso = ch.estado === "outra_aba" ? "A sala foi aberta em outra aba ou aparelho. Feche a outra, ou use esta aba para a sessão."
    : ch.estado === "negada" ? "A sala desta sessão não está aberta agora."
    : ch.estado === "conectando" ? "Abrindo a sala"
    : ch.estado === "ligando" && ch.demorando ? `A conexão com ${psi} está demorando. Fique nesta tela: a sala continua tentando. Se não conectar, troque de rede (Wi-Fi ou dados do celular) e recarregue a página.`
    : ch.estado === "ligando" ? `Conectando com ${psi}`
    : ch.estado === "instavel" ? `Reconectando com ${psi}`
    : ch.saiuEm ? `${Psi} saiu da chamada por um instante. Fique nesta tela: o vídeo volta sozinho.`
    : a.status === "andamento" ? `A sessão já começou. ${Psi} volta em instantes: fique nesta tela.`
    : a.inicio > now ? `Você chegou cedo. A sessão começa às ${hora(a.inicio)} e ${psi} entra nesse horário. Pode deixar esta tela aberta.`
    : `Você está na sala de espera. ${Psi} entra em instantes.`;
  return (
    <>
    <section className="room chamada" aria-label="Sessão por vídeo">
      <div className="stage" ref={palco}>
        <div className="remote">
          {conectado ? <Remoto stream={ch.remoto} nome={psi} outro={ch.midiaOutro} alto={midia.escolhidos.alto} elRef={remotoEl} /> : (
            <div className="col" style={{ alignItems: "center", gap: 14 }}>
              {ch.estado !== "outra_aba" && ch.estado !== "negada" && <Respirar escuro />}
              <p aria-live="polite">{aviso}</p>
              {ch.demorando && <DetalhesConexao d={ch.diag} retransmissao={ch.retransmissao} nome={psi} psi={false} />}
              {ch.estado === "outra_aba" && <button type="button" className="btn primary" onClick={trazerParaCa}>Usar esta aba</button>}
            </div>
          )}
          {conectado && <Qualidade q={ch.qualidade} nome={psi} />}
        </div>
        {/* the notices over the video, one under the other: they never cover each other */}
        {(transcrevendo || conectado) && (
          <div className="avisos-topo">
            {transcrevendo && (
              <div className="transcrevendo pac" role="status">
                <i />Esta sessão está sendo transcrita em texto
                {/* the question opens out of the full screen, where it can be seen */}
                <button type="button" onClick={() => { if (document.fullscreenElement) void document.exitFullscreen().catch(() => {}); setParar(true); }}>Parar</button>
              </div>
            )}
            {conectado && ch.estado === "instavel" ? <span className="aviso-midia">Conexão instável, reconectando</span>
              : conectado && ch.midiaOutro.tela ? <span className="aviso-midia"><MonitorUp size={14} />{Psi} está apresentando a tela</span>
              : conectado && !ch.midiaOutro.mic ? <span className="aviso-midia"><MicOff size={14} />Microfone {quemCom("de", nome)} desligado</span> : null}
          </div>
        )}
        <div className="self">{midia.tela ? <Tela stream={midia.telaStream} muted rotulo="Sua tela" className="tela" />
          : midia.camera ? <Tela stream={midia.camera} muted rotulo="Sua câmera" />
          : <span>{midia.erros.cam ? "Câmera indisponível" : midia.audio || midia.camera ? "Câmera desligada" : "Sem câmera"}</span>}</div>
        {midia.erro && !midia.audio && <p className="midia-erro flutua" role="alert">{midia.erro}</p>}
        {chatAberto && <ChatChamada mensagens={ch.chat} enviar={ch.enviarChat} nome={psi} pode={ch.diag.outro} onFechar={() => setChatAberto(false)} />}
        <Barra midia={midia} palco={palco} remoto={remotoEl} conectado={!!conectado} chat={{ aberto: chatAberto, alternar: () => setChatAberto((x) => !x), novas }}>
          {conectado || a.status === "andamento"
            ? <button type="button" className="end" onClick={sair} aria-label="Sair da chamada"><PhoneOff size={17} /><span className="rot">Sair da chamada</span></button>
            : <button type="button" className="end" onClick={sair} aria-label="Sair da sala de espera"><PhoneOff size={17} /><span className="rot">Sair da sala de espera</span></button>}
        </Barra>
      </div>
    </section>
    {/* out of the room's dark colours */}
    {pararDialogo}
    </>
  );
}
