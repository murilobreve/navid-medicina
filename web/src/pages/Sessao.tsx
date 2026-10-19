/** The patient's side of the video session: get ready (camera, a breath, the check-in), wait, talk. */
import { useEffect, useState } from "react";
import { ExternalLink, Mic, MicOff, PhoneOff, Video, VideoOff } from "lucide-react";
import { useApp } from "../App";
import { api } from "../lib/api";
import { first, hm, isoMin, parse } from "../lib/format";
import { navigate } from "../lib/router";
import { useChamada, useMidia } from "../lib/chamada";
import { Loading, useAction, useData } from "../components/ui";
import { Tela } from "../components/Tela";
import { CheckinFeito, CheckinForm, janelaCheckin, Respirar, RetornoCard } from "./Jornada";
import type { Patient } from "../lib/types";
import { chegouPeloMeet } from "../components/Meet";

export default function Sessao({ pid, aid }: { pid: number; aid: number }) {
  const { pub, marca, user } = useApp();
  const { data: p } = useData<Patient>(`/patients/${pid}`, 20000);
  const act = useAction();
  const midia = useMidia();
  const [dentro, setDentro] = useState(false);
  const [mudarCk, setMudarCk] = useState(false);
  // the psychologist's "Ver como paciente" shows this page, but the call is the patient's own
  const previa = user?.papel === "psi";
  const ch = useChamada(aid, "pac", dentro && !previa, midia.stream);
  const terminou = ch.estado === "encerrada" || p?.sessoes.find((s) => s.id === aid)?.status === "realizada";
  // the call ended (by the message, or seen on the next refresh), moved to another tab or was refused: camera off
  useEffect(() => {
    if (terminou || ch.estado === "outra_aba" || ch.estado === "negada") midia.desligar();
    if (terminou) setDentro(false);
  }, [terminou, ch.estado]);  // eslint-disable-line react-hooks/exhaustive-deps
  if (!p || !pub) return <Loading />;
  const psi = pub.perfil.nome || "seu psicólogo";
  const a = p.sessoes.find((s) => s.id === aid);
  const now = pub.agora;
  if (!a) return <div className="card empty"><b>Sessão não encontrada.</b><button type="button" className="btn" onClick={() => navigate("/paciente")}>Voltar</button></div>;
  const abre = parse(a.inicio).getTime() - 10 * 60000;
  const cedo = parse(now).getTime() < abre;
  const hoje = a.inicio.slice(0, 10) === now.slice(0, 10);
  const acabou = terminou;
  const ck = janelaCheckin(p, a, now);
  // on Google Meet the call happens in Meet's own tab: this page keeps the check-in and the minute to arrive
  const meet = a.sala?.tipo === "meet" ? a.sala.link : null;

  const entrar = async () => {
    await midia.ligar();  // without a camera the patient still hears and is heard if the microphone works; or just listens
    if (!a.sala_espera_em && a.status !== "andamento") await act(() => api.patch(`/appointments/${a.id}`, { status: "sala_espera" }));
    setDentro(true);
  };
  const sair = () => {
    setDentro(false); midia.desligar();
    // left before the session began: the home and the psychologist stop showing them as waiting
    if (!previa && a.sala_espera_em && a.status !== "andamento") api.patch(`/appointments/${a.id}`, { status: "saiu_espera" }).catch(() => { /* the next visit fixes it */ });
    navigate("/paciente");
  };
  const retirar = async () => {
    if (!window.confirm(`Parar a transcrição e retirar a autorização? ${first(psi)} recebe o aviso, e nenhuma sessão nova é transcrita.`)) return;
    await act(() => api.post(`/patients/${pid}/transcricao/consentimento`, { aceito: false }), "Autorização retirada. A transcrição parou.");
  };

  if (a.status === "cancelada" || a.status === "faltou") return (
    <div className="card empty"><b>{a.status === "cancelada" ? "Esta sessão foi desmarcada." : "Esta sessão já passou."}</b>
      <button type="button" className="btn" onClick={() => navigate("/paciente")}>Voltar</button></div>
  );
  if (acabou) return (
    <div className="col" style={{ gap: 14, maxWidth: 720 }}>
      <section className="card col" style={{ gap: 6 }}>
        <h1 className="h3" style={{ fontSize: 24 }}>A sessão terminou</h1>
        <p className="muted">Obrigado por hoje, {first(p.nome)}. Se algo ficou pesado, respire com calma antes de voltar às suas coisas.</p>
      </section>
      <RetornoCard p={p} now={now} psi={psi} aid={a.id} />
      <div><button type="button" className="btn" onClick={() => navigate("/paciente")}>Voltar ao início</button></div>
    </div>
  );

  if (!dentro) return (
    <div className="grid g-wide" style={{ alignItems: "start" }}>
      {meet ? (
        <section className="card col" style={{ gap: 14 }}>
          <div className="col" style={{ gap: 2 }}>
            <span className="contexto">{marca && marca.nome_consultorio !== psi ? `${marca.nome_consultorio}, sessão pelo Google Meet` : "Sessão pelo Google Meet"}</span>
            <h1 style={{ fontSize: "clamp(24px, 3vw, 30px)" }}>Sua sessão com {psi}, {hoje ? "hoje" : "em " + a.inicio.slice(8, 10) + "/" + a.inicio.slice(5, 7)} às {hm(a.inicio)}</h1>
          </div>
          {p.transcricao.autorizada && p.transcricao.agora.includes(a.id) && (
            <div className="transcrevendo pac fixo" role="status">
              <i />Esta sessão está sendo transcrita em texto
              <button type="button" onClick={retirar}>Parar</button>
            </div>
          )}
          <p className="meet-frase">Você vai pedir para entrar e {first(psi)} aceita.</p>
          <ol className="meet-passos small">
            <li>Toque em <b>Entrar pelo Google Meet</b>. O Meet abre em outra aba.</li>
            <li>Escreva o seu nome e toque em <b>Pedir para participar</b>.</li>
            <li>Espere {first(psi)} aceitar. Não precisa ter conta no Google.</li>
          </ol>
          <div className="row wrap">
            {cedo || !hoje || previa || a.status === "realizada"
              ? <button type="button" className="btn primary lg" disabled><ExternalLink size={16} />Entrar pelo Google Meet</button>
              : <a className="btn primary lg" href={meet} target="_blank" rel="noopener noreferrer" onClick={() => chegouPeloMeet(a)}><ExternalLink size={16} />Entrar pelo Google Meet</a>}
          </div>
          {previa && <p className="note small">Esta é a prévia do que o paciente vê. Você abre o Meet pela sala de atendimento, na agenda.</p>}
          <span className="small muted">{!hoje ? `O link abre no dia da sessão, às ${hm(isoMin(new Date(abre)))}.` : cedo ? `O link abre às ${hm(isoMin(new Date(abre)))}, 10 minutos antes.`
            : "Use fone de ouvido, num lugar reservado, onde ninguém escute."}</span>
          {ck.aberta && ck.feito && !mudarCk && <CheckinFeito c={ck.feito} psi={psi} onMudar={() => setMudarCk(true)} claro />}
          {p.transcricao.autorizada && <p className="tiny muted">Nada é gravado em áudio. Você autorizou a transcrição em texto: quando ela estiver ligada, o aviso aparece aqui e no chat do Meet.</p>}
        </section>
      ) : (
      <section className="card col" style={{ gap: 14 }}>
        <div className="col" style={{ gap: 2 }}>
          <span className="contexto">{marca && marca.nome_consultorio !== psi ? `${marca.nome_consultorio}, sessão por vídeo` : "Sessão por vídeo"}</span>
          <h1 style={{ fontSize: "clamp(24px, 3vw, 30px)" }}>Sua sessão com {psi}, {hoje ? "hoje" : "em " + a.inicio.slice(8, 10) + "/" + a.inicio.slice(5, 7)} às {hm(a.inicio)}</h1>
        </div>
        <div className="previa-cam">
          {midia.stream ? <Tela stream={midia.stream} muted rotulo="Sua câmera" /> : <span>{midia.erro ?? "A câmera aparece aqui para você conferir a luz e o enquadramento."}</span>}
        </div>
        {midia.erro && <p className="small" style={{ color: "var(--bad)" }}>{midia.erro}</p>}
        <div className="row wrap">
          {!midia.stream && <button type="button" className="btn" onClick={() => midia.ligar()}>Testar câmera e microfone</button>}
          <button type="button" className="btn primary lg" disabled={cedo || !hoje || previa} onClick={entrar}>{a.status === "andamento" ? "Entrar na sessão" : "Entrar na sala de espera"}</button>
        </div>
        {previa && <p className="note small">Esta é a prévia do que o paciente vê. A chamada acontece pela sala de atendimento, na agenda.</p>}
        <span className="small muted">{cedo ? `A sala abre às ${hm(isoMin(new Date(abre)))}, 10 minutos antes.` : "Use fone de ouvido, num lugar reservado, onde ninguém escute."}</span>
        {ck.aberta && ck.feito && !mudarCk && <CheckinFeito c={ck.feito} psi={psi} onMudar={() => setMudarCk(true)} claro />}
        <p className="tiny muted">A chamada vai direto do seu aparelho para o de {first(psi)}, criptografada. Nada é gravado{p.transcricao.autorizada ? " em áudio. Você autorizou a transcrição em texto e vê na tela quando ela estiver ligada" : ""}.</p>
      </section>
      )}
      <div className="col" style={{ gap: 14 }}>
        {ck.aberta && (!ck.feito || mudarCk) && <CheckinForm a={a} now={now} psi={psi} inicial={ck.feito} onFeito={() => setMudarCk(false)} onVoltar={ck.feito ? () => setMudarCk(false) : undefined} />}
        <section className="card col" style={{ gap: 10, alignItems: "center" }}>
          <h2 className="h3" style={{ alignSelf: "flex-start" }}>Um minuto para chegar</h2>
          <Respirar />
        </section>
      </div>
    </div>
  );

  const conectado = ch.remoto && (ch.estado === "conectada" || ch.estado === "instavel");
  const transcrevendo = p.transcricao.autorizada && (ch.transcrevendo ?? p.transcricao.agora.includes(aid));
  const aviso = ch.estado === "outra_aba" ? "A sala foi aberta em outra aba ou aparelho. Feche a outra ou recarregue esta página."
    : ch.estado === "negada" ? "Esta sala não está aberta para a sua conta agora."
    : ch.estado === "conectando" ? "Abrindo a sala"
    : ch.estado === "ligando" ? `Conectando com ${first(psi)}`
    : `Você está na sala de espera. ${first(psi)} entra em instantes.`;
  return (
    <section className="room chamada" aria-label="Sessão por vídeo">
      <div className="stage">
        <div className="remote">
          {conectado ? <Tela stream={ch.remoto} className="remoto" rotulo={`Vídeo de ${psi}`} /> : (
            <div className="col" style={{ alignItems: "center", gap: 14 }}>
              {ch.estado !== "outra_aba" && ch.estado !== "negada" && <Respirar escuro />}
              <p aria-live="polite">{aviso}</p>
              {ch.estado === "outra_aba" && <button type="button" className="btn primary" onClick={() => location.reload()}>Trazer a sessão para cá</button>}
            </div>
          )}
          {conectado && !ch.midiaOutro.cam && <span className="aviso-midia">Câmera de {first(psi)} desligada</span>}
          {conectado && ch.estado === "instavel" && <span className="aviso-midia">Conexão instável, reconectando</span>}
          {transcrevendo && (
            <div className="transcrevendo pac" role="status">
              <i />Esta sessão está sendo transcrita em texto
              <button type="button" onClick={retirar}>Parar</button>
            </div>
          )}
        </div>
        <div className="self">{midia.stream && midia.cam ? <Tela stream={midia.stream} muted rotulo="Sua câmera" /> : <span>{midia.stream ? "Câmera desligada" : "Sem câmera"}</span>}</div>
        <div className="bar">
          <button type="button" aria-pressed={!midia.mic} disabled={!midia.stream} onClick={() => ch.avisarMidia(midia.cam, midia.alternarMic())}>{midia.mic ? <Mic size={17} /> : <MicOff size={17} />}{midia.mic ? "Silenciar" : "Microfone desligado"}</button>
          <button type="button" aria-pressed={!midia.cam} disabled={!midia.stream} onClick={() => ch.avisarMidia(midia.alternarCam(), midia.mic)}>{midia.cam ? <Video size={17} /> : <VideoOff size={17} />}{midia.cam ? "Desligar câmera" : "Câmera desligada"}</button>
          <button type="button" className="end" onClick={sair}><PhoneOff size={17} />Sair</button>
        </div>
      </div>
    </section>
  );
}
