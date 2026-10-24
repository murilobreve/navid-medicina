import { useEffect, useRef, useState } from "react";
import { Copy, ExternalLink, MicOff, MonitorUp, PhoneOff, Settings, Sparkles } from "lucide-react";
import { api } from "../lib/api";
import { dm, faixa, fimDe, first, hm, parse } from "../lib/format";
import { navigate, onLink } from "../lib/router";
import { avisosMidia, useChamada, useMidia } from "../lib/chamada";
import { capturarAbaDoMeet, compartilhaAba, useTranscritor } from "../lib/transcrever";
import { ErrorBox, Loading, useAction, useData, useToast } from "../components/ui";
import { Tela } from "../components/Tela";
import type { QuemFala, RascunhoIA, Room as RoomT } from "../lib/types";
import { Cena } from "../components/Desenhos";
import { MeetDaSessao, useSala } from "../components/Meet";
import { WhatsAppDrawer } from "../components/WhatsApp";
import { RascunhoDrawer, useRascunho } from "../components/Transcricao";
import { CotaIA, useCotaIA } from "../components/CotaIA";
import { Barra, ConfigAparelhos, Qualidade, Remoto } from "../components/Chamada";

/** What the psychologist pastes in Meet's chat: the patient in Meet does not see this room's notice. */
const AVISO_CHAT = "Aviso do Navid: esta sessão está sendo transcrita em texto, com a sua autorização. Nenhum áudio é gravado. "
  + "Se quiser parar, é só me dizer ou tocar em Parar na página da sessão no Navid.";

export default function Room({ id }: { id: number }) {
  const { data: a, error, reload } = useData<RoomT>(`/appointments/${id}`, 15000);
  const act = useAction();
  const toast = useToast();
  const [txt, setTxt] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [tick, setTick] = useState(Date.now());
  const [feito, setFeito] = useState<number[]>([]);
  const [naChamada, setNaChamada] = useState(false);
  // a session on Google Meet: the call happens in Meet's own tab, this page keeps the notes, the script and the check-in
  const { data: sd } = useSala(id);
  const [zap, setZap] = useState(false);
  const midia = useMidia();
  const ch = useChamada(id, "psi", naChamada && !!a && a.status !== "realizada", midia.stream);
  const palco = useRef<HTMLDivElement>(null);
  const remotoEl = useRef<HTMLVideoElement | null>(null);
  const [conferir, setConferir] = useState(false);  // camera and microphone, checked before the session
  // the patient sees at once when the camera or the microphone goes off, or the screen is shared
  useEffect(() => { ch.avisarMidia(midia.cam, midia.mic && !!midia.audio, midia.tela); }, [midia.cam, midia.mic, midia.audio, midia.tela]);  // eslint-disable-line react-hooks/exhaustive-deps
  // the transcript: on only with the psychologist's and the patient's acceptance (the server checks both)
  const [tr, setTr] = useState<{ id: number; inicio: number } | null>(null);
  const [micSala, setMicSala] = useState<MediaStream | null>(null);  // in-person, with no call: just the microphone
  // on Google Meet: the shared Meet tab (its sound is the patient) and the microphone (the psychologist)
  const ehMeet = sd?.sala.tipo === "meet";
  const [abaMeet, setAbaMeet] = useState<MediaStream | null>(null);
  const [abaParou, setAbaParou] = useState(false);
  const [rasc, setRasc] = useState<RascunhoIA | null>(null);
  const ia = useRascunho();
  const cotaIA = useCotaIA("sessao");
  const conectadoAgora = !!ch.remoto && (ch.estado === "conectada" || ch.estado === "instavel");
  const fontes: { quem: QuemFala; stream: MediaStream }[] = tr && ehMeet && micSala
    ? [{ quem: "psi", stream: micSala }, ...(abaMeet ? [{ quem: "pac" as const, stream: abaMeet }] : [])]
    : conectadoAgora && midia.stream
    ? [{ quem: "psi", stream: midia.stream }, { quem: "pac", stream: ch.remoto! }]
    : midia.stream ? [{ quem: naChamada ? "psi" : "sala", stream: midia.stream }] : micSala ? [{ quem: "sala", stream: micSala }] : [];
  const pararTranscricao = async (aviso?: string) => {
    if (!tr) return;
    setTr(null);
    ch.avisarTranscricao(false);
    micSala?.getTracks().forEach((t) => t.stop());
    setMicSala(null);
    abaMeet?.getTracks().forEach((t) => t.stop());
    setAbaMeet(null);
    setAbaParou(false);
    await api.post(`/appointments/${id}/transcricao`, { parar: true }).catch(() => {});
    if (aviso) toast(aviso, true);
    reload();
  };
  const transcritor = useTranscritor(tr?.id ?? null, tr?.inicio ?? 0, a?.transcricao.motor ?? "navegador", fontes, (m) => { void pararTranscricao(`Transcrição parada: ${m}`); });
  // the patient (re)entering the room learns at once that the session is being transcribed
  useEffect(() => { if (tr && (ch.estado === "conectada" || ch.estado === "ligando")) ch.avisarTranscricao(true); }, [ch.estado, tr]);  // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { micSala?.getTracks().forEach((t) => t.stop()); }, [micSala]);
  useEffect(() => {
    if (!abaMeet) return;
    // "Parar de compartilhar" in the browser's bar: the patient's side stops, the psychologist's goes on
    const faixa = abaMeet.getAudioTracks()[0];
    const parou = () => { setAbaMeet(null); setAbaParou(true); toast("A aba do Meet parou de ser compartilhada: só a sua voz está sendo transcrita.", true); };
    faixa?.addEventListener("ended", parou);
    return () => { faixa?.removeEventListener("ended", parou); abaMeet.getTracks().forEach((t) => t.stop()); };
  }, [abaMeet]);  // eslint-disable-line react-hooks/exhaustive-deps
  // a transcript left running by a closed tab hears nothing: it is paused, so the patient's screen does not say otherwise
  const sobrou = useRef(false);
  useEffect(() => {
    if (a?.transcricao.ativa && !tr && !sobrou.current) { sobrou.current = true; void api.post(`/appointments/${id}/transcricao`, { parar: true }).then(reload, () => {}); }
  }, [a?.transcricao.ativa]);  // eslint-disable-line react-hooks/exhaustive-deps
  const saveT = useRef(0);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; window.clearTimeout(saveT.current); }; }, []);

  useEffect(() => { if (a && txt === null) setTxt(a.rascunho); }, [a, txt]);
  // the timer runs on the server's clock: the difference to this browser's clock is taken once per load
  const [skew, setSkew] = useState(0);
  useEffect(() => { if (a) setSkew(parse(a.agora).getTime() - Date.now()); }, [a]);
  useEffect(() => { const t = window.setInterval(() => setTick(Date.now()), 1000); return () => window.clearInterval(t); }, []);
  // a patient who arrives while the psychologist is on this screen shows up without waiting for the next refresh
  useEffect(() => { if (ch.estado === "ligando" || ch.estado === "conectada") reload(); }, [ch.estado, reload]);
  // the room went to another tab, or was refused: this one lets go of the camera
  useEffect(() => { if (ch.estado === "outra_aba" || ch.estado === "negada") midia.desligar(); }, [ch.estado]);  // eslint-disable-line react-hooks/exhaustive-deps

  if (error) return <ErrorBox msg={error} retry={reload} />;
  if (!a || txt === null) return <Loading />;

  const started = a.status === "andamento" || a.status === "realizada";
  const secs = a.iniciada_em ? Math.max(0, Math.floor((tick + skew - parse(a.iniciada_em).getTime()) / 1000)) : 0;
  const mm = Math.floor(secs / 60), ss = secs % 60;
  // psicanálise and junguiana: no "time to close" warning, the session ends when it ends
  const avisa = a.abordagem.recursos.aviso_tempo;
  const late = avisa && mm >= a.duracao - 10;
  const lastNote = a.notas.find((n) => n.appointment_id !== a.id);
  const pend = a.tarefas.filter((t) => !t.feita_em);
  const recentDone = a.tarefas.filter((t) => t.feita_em);
  const nome = first(a.nome);

  const onText = (v: string) => {
    setTxt(v);
    window.clearTimeout(saveT.current);
    saveT.current = window.setTimeout(async () => {
      try { await api.patch(`/appointments/${a.id}`, { rascunho: v }); if (alive.current) setSaved(new Date().toTimeString().slice(0, 5)); }
      catch (e) { toast((e as Error).message, true); }
    }, 900);
  };
  const entrar = async () => { if (!midia.audio && !midia.camera) await midia.ligar(true); setNaChamada(true); };
  const transcrever = async () => {
    if (a.transcricao.motor === "servidor" && !midia.stream) {
      try { setMicSala(await navigator.mediaDevices.getUserMedia({ audio: true })); }
      catch { toast("O navegador não deixou usar o microfone.", true); return; }
    }
    const r = await act(() => api.post<{ id: number; iniciada_em: string }>(`/appointments/${a.id}/transcricao`, {}), "Transcrição ligada. O paciente vê o aviso na tela.");
    if (!r) return;
    setTr({ id: r.id, inicio: Date.now() });
    ch.avisarTranscricao(true);
  };
  // the tab first: the browser only opens its picker straight from the click
  const transcreverMeet = async () => {
    let aba: MediaStream, mic: MediaStream;
    try { aba = await capturarAbaDoMeet(); } catch (e) { toast((e as Error).message, true); return; }
    try { mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); }
    catch { aba.getTracks().forEach((t) => t.stop()); toast("O navegador não deixou usar o microfone.", true); return; }
    const r = await act(() => api.post<{ id: number; iniciada_em: string }>(`/appointments/${a.id}/transcricao`, { meet: true }),
      "Transcrição ligada. Avise o paciente e cole o aviso no chat do Meet.");
    if (!r) { aba.getTracks().forEach((t) => t.stop()); mic.getTracks().forEach((t) => t.stop()); return; }
    setMicSala(mic); setAbaMeet(aba); setAbaParou(false);
    setTr({ id: r.id, inicio: Date.now() });
  };
  const compartilharDeNovo = async () => {
    try { setAbaMeet(await capturarAbaDoMeet()); setAbaParou(false); } catch (e) { toast((e as Error).message, true); }
  };
  const copiarAviso = async () => {
    try { await navigator.clipboard.writeText(AVISO_CHAT); toast("Aviso copiado. Cole no chat do Meet."); }
    catch { toast("Não deu para copiar.", true); }
  };
  const rascunhar = async () => {
    const tid = tr?.id ?? a.transcricao.id;
    if (!tid) return;
    const r = await ia.pedir(tid);
    if (r) setRasc(r);
  };
  const usarRascunho = (juntar: boolean) => {
    if (!rasc) return;
    onText(juntar && txt?.trim() ? `${txt.trimEnd()}\n\n${rasc.evolucao}` : rasc.evolucao);
    setRasc(null);
    toast(juntar ? "Rascunho juntado às anotações. Revise antes de encerrar." : "Rascunho nas anotações. Revise antes de encerrar.");
  };
  const comecar = async () => {
    if (await act(() => api.post(`/appointments/${a.id}/iniciar`), `Sessão com ${nome} começou.`)) await entrar();
  };
  const meet = sd?.sala.tipo === "meet" ? sd.sala.link : null;
  const motivoAqui = meet ? a.transcricao.motivo_meet : a.transcricao.motivo;
  const comecarMeet = () => act(() => api.post(`/appointments/${a.id}/iniciar`), `Sessão com ${nome} começou. O tempo e as anotações contam a partir de agora.`);
  const end = async () => {
    window.clearTimeout(saveT.current);
    if (tr) { setTr(null); ch.avisarTranscricao(false); }  // the last stretch still goes; the server closes the transcript
    const r = await act(() => api.post<{ nota: boolean }>(`/appointments/${a.id}/encerrar`, { nota: txt }), txt.trim() ? `Sessão encerrada. Evolução de ${nome} salva no prontuário.` : "Sessão encerrada.");
    if (r) { ch.encerrar(); midia.desligar(); navigate(`/pacientes/${a.patient_id}?aba=prontuario`); }
  };
  const conectado = !!ch.remoto && (ch.estado === "conectada" || ch.estado === "instavel");
  const situacao = ch.estado === "outra_aba" ? "Esta sala foi aberta em outra aba. Continue por lá, ou recarregue esta página para trazer a chamada para cá."
    : ch.estado === "negada" ? "A sala não abriu para esta conta."
    : ch.estado === "ligando" ? `Conectando o vídeo com ${nome}.`
    : ch.estado === "conectando" ? "Abrindo a sala."
    : a.sala_espera_em ? `${nome} entrou na sala de espera às ${hm(a.sala_espera_em)}. Assim que abrir a página da sessão, o vídeo conecta.`
    : `${nome} ainda não entrou. O link vai no lembrete de 1 hora antes, e a sala de espera abre 10 minutos antes.`;

  return (
    <>
      <div className="col" style={{ gap: 10, alignItems: "center", textAlign: "center" }}>
        <div className="col" style={{ gap: 6, alignItems: "center" }}>
          <h1>Sala de atendimento</h1>
          <span className="muted">{a.nome}. Sessão das {hm(a.inicio)} às {fimDe(a.inicio, a.duracao)}</span>
        </div>
        <a className="btn" href={`/pacientes/${a.patient_id}`} onClick={onLink(`/pacientes/${a.patient_id}`)}>Abrir prontuário</a>
      </div>
      <section className={`room ${meet ? "meet" : ""}`} aria-label="Sala de atendimento">
        <div className="stage" ref={palco}>
          <div className="remote">
            {meet && !conectado ? (
              <div className="cena-sala meet-palco">
                <Cena nome={a.status === "realizada" ? "sessao-encerrada" : "aguardando-paciente"} />
                <b>{a.status === "realizada" ? "Sessão encerrada" : "Sessão pelo Google Meet"}</b>
                {a.status === "realizada" ? <p>Sessão encerrada às {a.encerrada_em ? hm(a.encerrada_em) : ""}.</p> : <>
                  <p aria-live="polite">{a.sala_espera_em ? `${nome} abriu o link às ${hm(a.sala_espera_em)}. Aceite o pedido para entrar quando ele aparecer no Meet.`
                    : `${nome} entra pelo link do Meet e pede para entrar. Aceite quando o pedido aparecer.`}</p>
                  <div className="row wrap meet-acoes">
                    <a className="btn primary lg" href={meet} target="_blank" rel="noopener noreferrer"><ExternalLink size={16} />{started ? "Voltar para o Meet" : "Abrir o Meet"}</a>
                    {!started && <button type="button" className="btn lg" onClick={comecarMeet}>Começar a sessão</button>}
                  </div>
                  <p className="tiny">O Meet abre em outra aba. As anotações, o roteiro e o check-in ficam aqui.</p>
                </>}
              </div>
            ) : conectado ? <Remoto stream={ch.remoto} nome={nome} outro={ch.midiaOutro} alto={midia.escolhidos.alto} elRef={remotoEl} /> : (
              <div className="cena-sala">
                <Cena nome={a.status === "realizada" ? "sessao-encerrada" : "aguardando-paciente"} />
                <b>{a.status === "realizada" ? "Sessão encerrada" : started ? a.nome : "Tudo pronto para receber"}</b>
                {a.status === "realizada" ? <p>Sessão encerrada às {a.encerrada_em ? hm(a.encerrada_em) : ""}.</p>
                  : naChamada ? <>
                    <p aria-live="polite">{ch.estado === "sozinho" ? `Você está na sala. ${situacao}` : situacao}</p>
                    {ch.estado === "outra_aba" && <button type="button" className="btn primary" style={{ marginTop: 12 }} onClick={() => location.reload()}>Trazer a chamada para cá</button>}
                  </>
                  : started ? <p>A sessão está em andamento. Entre na chamada para ver e ouvir {nome}.</p>
                  : a.sala_espera_em ? <p style={{ color: "var(--brand)" }}>Na sala de espera desde {hm(a.sala_espera_em)}.</p>
                  : <p>Ainda não entrou na sala de espera. O link vai no lembrete de 1 hora antes.</p>}
                {!started && <button type="button" className="btn primary lg" style={{ marginTop: 16 }} onClick={comecar}>Começar a sessão</button>}
                {started && a.status !== "realizada" && !naChamada && <button type="button" className="btn primary lg" style={{ marginTop: 16 }} onClick={entrar}>Entrar na chamada</button>}
                {a.status !== "realizada" && !naChamada && <button type="button" className="btn ghost" style={{ marginTop: 8 }} onClick={() => setConferir(true)}><Settings size={15} />Conferir câmera e microfone</button>}
              </div>
            )}
            {conectado && ch.estado === "instavel" ? <span className="aviso-midia">Conexão instável, reconectando</span>
              : conectado && ch.midiaOutro.tela ? <span className="aviso-midia"><MonitorUp size={14} />{nome} está apresentando a tela</span>
              : conectado && !ch.midiaOutro.mic ? <span className="aviso-midia"><MicOff size={14} />Microfone de {nome} desligado</span> : null}
            {conectado && <Qualidade q={ch.qualidade} nome={nome} />}
          </div>
          {tr && <div className="transcrevendo" role="status"><i />Transcrevendo</div>}
          {started && a.status !== "realizada" && <div className={`timer ${late ? "late" : ""}`} aria-live="off">{String(mm).padStart(2, "0")}:{String(ss).padStart(2, "0")}{avisa ? ` de ${a.duracao}:00` : ""}{late && mm < a.duracao ? ", hora de começar a fechar" : avisa && mm >= a.duracao ? ", tempo esgotado" : ""}</div>}
          {!meet && <div className="self">{midia.tela ? <Tela stream={midia.telaStream} muted rotulo="Sua tela" className="tela" />
            : midia.camera ? <Tela stream={midia.camera} muted rotulo="Sua câmera" />
            : <span>{midia.erros.cam ? "Câmera indisponível" : "Câmera desligada"}</span>}</div>}
          {a.status !== "realizada" && !meet && (
            <Barra midia={midia} palco={palco} remoto={remotoEl} conectado={conectado}>
              {started && <button type="button" className="end" onClick={end}><PhoneOff size={17} /><span className="rot">Encerrar sessão</span></button>}
            </Barra>
          )}
          {a.status !== "realizada" && meet && started && (
            <div className="bar"><button type="button" className="end" onClick={end}><PhoneOff size={17} />Encerrar sessão</button></div>
          )}
        </div>
        <div className="side-p">
          {sd && a.status !== "realizada" && (meet || sd.video === "meet") && <MeetDaSessao s={sd} onWhatsapp={() => setZap(true)} />}
          {a.checkin && (
            <div className="checkin-p">
              <b>Check-in de {nome}</b>
              {a.checkin.chegada !== null && <span>Chega <b className="num">{a.checkin.chegada}</b> de 10</span>}
              {a.checkin.trazer && <span>Quer trazer: "{a.checkin.trazer}"</span>}
            </div>
          )}
          <div className="col" style={{ gap: 6 }}>
            <h3>Anotações da sessão</h3>
            <span className="small muted">Só você vê. Ao encerrar, viram a evolução no prontuário.</span>
            {a.status !== "realizada" && (
              <div className="templates">{a.abordagem.notas.map((m) => (
                <button key={m} type="button" onClick={() => onText((txt && !txt.endsWith("\n") ? txt + "\n" : txt) + m)}>{m.replace(": ", "")}</button>
              ))}</div>
            )}
            <label className="sr-only" htmlFor="sala-nota">Anotações da sessão</label>
            <textarea id="sala-nota" value={txt} onChange={(e) => onText(e.target.value)} placeholder="Escreva enquanto conversa" disabled={a.status === "realizada"} />
            <span className="tiny muted" aria-live="polite">{saved ? `Rascunho guardado às ${saved}` : "O rascunho é guardado sozinho."}</span>
          </div>
          {avisosMidia(midia.erros).map((x) => (
            <p key={x} className="small" style={{ color: "#EF8A80" }}>{x} <button type="button" className="linkish" onClick={() => setConferir(true)}>Ver aparelhos</button></p>
          ))}
          {a.status !== "realizada" && a.transcricao.motivo !== "A transcrição está desligada nas configurações." && (
            <div className="prev col transcricao-p" style={{ gap: 6 }}>
              <b>Transcrição{meet ? " pelo Google Meet" : ""}</b>
              {motivoAqui ? <span className="small">{motivoAqui}</span> : tr ? (
                <>
                  <span className="small">{meet ? (abaMeet ? `Ouvindo a aba do Meet (a voz de ${nome}) e o seu microfone. Os trechos chegam a cada 15 segundos.` : "Ouvindo só o seu microfone.")
                    : a.transcricao.motor === "servidor" ? "Os trechos chegam a cada 15 segundos, com quem falou." : "O navegador transcreve o que o seu microfone ouve."} Só o texto fica guardado, cifrado.</span>
                  {meet && abaParou && (
                    <>
                      <span className="small" style={{ color: "#EF8A80" }}>A aba do Meet parou de ser compartilhada: a voz de {nome} não está sendo transcrita.</span>
                      <button type="button" className="btn sm" onClick={compartilharDeNovo}>Compartilhar a aba de novo</button>
                    </>
                  )}
                  {meet && <button type="button" className="btn sm ghost" onClick={copiarAviso}><Copy size={14} />Copiar o aviso para o chat do Meet</button>}
                  {transcritor.linhas.length > 0 && (
                    <div className="ao-vivo" aria-live="polite">
                      {transcritor.linhas.map((l, i) => <p key={i} className={l.provisoria ? "prov" : ""}><b>{l.quem === "pac" ? nome : l.quem === "psi" ? "Você" : "Sala"}:</b> {l.texto}</p>)}
                    </div>
                  )}
                  {transcritor.erro && <span className="small" style={{ color: "#EF8A80" }}>{transcritor.erro}</span>}
                  <button type="button" className="btn sm" onClick={() => pararTranscricao()}>Pausar a transcrição</button>
                </>
              ) : meet ? (
                <>
                  <span className="small">{nome} autorizou. Ao começar, o navegador pede uma aba: escolha a do Meet e deixe marcado "Compartilhar o áudio da guia". Use fone de ouvido, porque sem ele o microfone também ouve {nome}.</span>
                  <span className="small">Avise {nome} em voz alta antes. Dentro do Meet, {nome} não vê o aviso do Navid: cole o aviso no chat da chamada.</span>
                  {!compartilhaAba && <span className="small" style={{ color: "#EF8A80" }}>Este navegador não compartilha o som de outra aba. Use o Chrome ou o Edge, no computador.</span>}
                  <button type="button" className="btn sm" disabled={!started || !compartilhaAba} onClick={transcreverMeet}>{a.transcricao.id ? "Continuar a transcrição" : "Transcrever pelo Meet"}</button>
                  {!started && <span className="tiny muted">Comece a sessão para transcrever.</span>}
                </>
              ) : (
                <>
                  <span className="small">{nome} autorizou. Avise antes de começar: a tela de {nome} mostra o aviso durante toda a transcrição.</span>
                  <button type="button" className="btn sm" disabled={!started} onClick={transcrever}>{a.transcricao.ativa || a.transcricao.id ? "Continuar a transcrição" : "Transcrever esta sessão"}</button>
                  {!started && <span className="tiny muted">Comece a sessão para transcrever.</span>}
                </>
              )}
              {a.transcricao.ia.ligada && (tr || a.transcricao.trechos > 0) && (a.transcricao.ia.motivo
                ? (motivoAqui ? null : <span className="tiny muted">{a.transcricao.ia.motivo}</span>)
                : <>
                  <button type="button" className="btn sm" disabled={ia.pensando || (!!cotaIA && cotaIA.restantes <= 0)} onClick={rascunhar}><Sparkles size={14} />{ia.pensando ? "A IA está escrevendo o rascunho..." : "Rascunhar a evolução com IA"}</button>
                  <CotaIA recurso="sessao" compacto />
                </>)}
            </div>
          )}
          {a.abordagem.roteiro.length > 0 && a.status !== "realizada" && (
            <div className="prev">
              <b>Roteiro, {a.abordagem.curto}</b>
              <ul className="roteiro" style={{ marginTop: 6 }}>
                {a.abordagem.roteiro.map((r, i) => (
                  <li key={r}><label><input type="checkbox" checked={feito.includes(i)} onChange={() => setFeito(feito.includes(i) ? feito.filter((x) => x !== i) : [...feito, i])} /><span>{r}</span></label></li>
                ))}
              </ul>
            </div>
          )}
          <div className="crisis">
            <b style={{ color: "#EEF2F8" }}>Plano de crise</b>
            <span>{a.contato_emergencia || "Contato de emergência não cadastrado"}</span>
            {a.tem_plano && <a className="small" style={{ color: "var(--brand)" }} href={`/pacientes/${a.patient_id}?aba=plano`} onClick={onLink(`/pacientes/${a.patient_id}?aba=plano`)}>Plano de segurança de {nome}</a>}
            <span className="muted small">CVV 188, 24 horas. SAMU 192.</span>
          </div>
          {a.ultimo_retorno && (
            <div className="prev"><b>Retorno da sessão de {dm(a.ultimo_retorno.inicio)}</b>
              <p style={{ marginTop: 4 }}>Se sentiu ouvido(a): <b className="num">{a.ultimo_retorno.ouvido}</b>. Trabalharam no que importa: <b className="num">{a.ultimo_retorno.importante}</b>.{a.ultimo_retorno.comentario ? ` "${a.ultimo_retorno.comentario}"` : ""}</p>
            </div>
          )}
          {lastNote && <div className="prev"><b>Da última sessão, {dm(lastNote.data)}</b><p style={{ marginTop: 4 }}>{lastNote.texto}</p></div>}
          {a.medidas.length > 0 && (
            <div className="prev"><b>Perguntas do dia, últimos 14 dias</b>
              {a.medidas.map((m) => <p key={m.id} style={{ marginTop: 4 }}>{m.pergunta} <span className="num" style={{ color: "#EEF2F8" }}>{m.respostas.slice(-7).map((r) => r.valor).join(" ") || "sem respostas"}</span></p>)}
            </div>
          )}
          <div className="prev">
            <b>{a.escala}</b>{" "}
            {a.escala_pontos.length ? <>{a.escala_pontos.slice(-4).join(", ")} ({faixa(a.escala, a.escala_pontos[a.escala_pontos.length - 1])})</> : "sem respostas"}
            {a.humor[0] && <p style={{ marginTop: 4 }}>Humor {a.humor[0].valor} de 10 em {dm(a.humor[0].criado_em)}{a.humor[0].texto ? `: "${a.humor[0].texto}"` : ""}</p>}
          </div>
          {(pend.length > 0 || recentDone.length > 0) && (
            <div className="prev"><b>Tarefas</b>
              <ul style={{ margin: "4px 0 0", paddingLeft: 18 }}>
                {recentDone.map((t) => <li key={t.id}>{t.titulo}: feita</li>)}
                {pend.map((t) => <li key={t.id}>{t.titulo}: pendente</li>)}
              </ul>
            </div>
          )}
        </div>
      </section>
      {zap && <WhatsAppDrawer pid={a.patient_id} sessao={a.id} onClose={() => setZap(false)} />}
      {conferir && <ConfigAparelhos midia={midia} onClose={() => setConferir(false)} />}
      {rasc && (
        <RascunhoDrawer r={rasc} onClose={() => setRasc(null)} acoes={txt.trim() ? (
          <>
            <button type="button" className="btn" onClick={() => usarRascunho(false)}>Substituir as anotações</button>
            <button type="button" className="btn primary" onClick={() => usarRascunho(true)}>Juntar às anotações</button>
          </>
        ) : <button type="button" className="btn primary" onClick={() => usarRascunho(false)}>Usar nas anotações</button>} />
      )}
    </>
  );
}
