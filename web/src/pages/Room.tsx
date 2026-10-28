import { useCallback, useEffect, useRef, useState } from "react";
import { CircleCheck, Copy, ExternalLink, MicOff, MonitorUp, PhoneOff, RefreshCw, Settings, Sparkles } from "lucide-react";
import { api } from "../lib/api";
import { dm, faixa, fimDe, first, hm, parse } from "../lib/format";
import { navigate, onLink, saidaGuardas } from "../lib/router";
import { avisosMidia, useChamada, useMidia, usePresenca } from "../lib/chamada";
import { capturarAbaDoMeet, compartilhaAba, useTranscritor } from "../lib/transcrever";
import { ErrorBox, Loading, useAction, useConfirmar, useData, useToast, Vazio } from "../components/ui";
import { Tela } from "../components/Tela";
import type { QuemFala, RascunhoIA, Room as RoomT } from "../lib/types";
import { Cena } from "../components/Desenhos";
import { MeetDaSessao, useSala } from "../components/Meet";
import { WhatsAppDrawer } from "../components/WhatsApp";
import { SessaoAgora } from "./agenda/Sessao";
import { RascunhoDrawer, useRascunho } from "../components/Transcricao";
import { CotaIA, useCotaIA } from "../components/CotaIA";
import { Barra, ChatChamada, ConfigAparelhos, DetalhesConexao, Qualidade, Remoto, somDeChegada } from "../components/Chamada";

/** What the psychologist pastes in Meet's chat: the patient in Meet does not see this room's notice. */
const AVISO_CHAT = "Aviso do Navid: esta sessão está sendo transcrita em texto, com a sua autorização. Nenhum áudio é gravado. "
  + "Se quiser parar, é só me dizer ou tocar em Parar na página da sessão no Navid.";
/** A "Notas pessoais" heading, the same rule as app/sala.py PESSOAIS (which takes that part out of the evolution):
 *  ending in a colon, or alone on its line, with or without a parenthesis. */
const PESSOAIS = /^\s*notas pessoais\b(?:[^:\n]*:|\s*(?:\([^)\n]*\))?\s*$)/im;
/** The room's data, with this session's own evolution (finished or still a draft) and the psychologist's personal
 *  notes kept out of it, once the session is closed. */
type Sala = RoomT & { evolucao?: { data: string; rascunho: number } | null; notas_pessoais?: string;
  /** the other sessions happening right now: opening this one only warns about them */
  outras_agora?: { id: number; nome: string; inicio: string; andamento: boolean }[] };
const ler = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const gravar = (k: string, v: string | null) => { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* private window: it lasts this visit */ } };

/** Text saved by itself 0.9 s after the last key, and at once when the page goes away (another screen, the tab closed or
 *  reloaded): the last words typed before leaving are never lost. While a change waits, the tab asks before closing. */
function useRascunhoSalvo(path: string | null) {
  const toast = useToast();
  const pendente = useRef<string | null>(null);
  const timer = useRef(0);
  const vivo = useRef(true);
  const [st, setSt] = useState<{ estado: "" | "salvando" | "erro"; hora: string | null }>({ estado: "", hora: null });
  // the page is going away: keepalive lets the request finish after it is gone (a hidden tab that comes back shows how it went)
  const ja = useCallback(() => {
    window.clearTimeout(timer.current);
    const v = pendente.current;
    if (v === null || !path) return;
    pendente.current = null;
    void fetch(`/api${path}`, { method: "PATCH", keepalive: true, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ rascunho: v }) })
      .then((r) => {
        if (!r.ok) throw new Error();
        if (vivo.current && pendente.current === null) setSt({ estado: "", hora: new Date().toTimeString().slice(0, 5) });
      })
      .catch(() => {
        if (pendente.current === null) pendente.current = v;  // goes again with the next change
        if (vivo.current) setSt((s) => ({ ...s, estado: "erro" }));
      });
  }, [path]);
  useEffect(() => {
    vivo.current = true;
    const antes = (e: BeforeUnloadEvent) => { if (pendente.current !== null) { ja(); e.preventDefault(); e.returnValue = ""; } };
    const oculta = () => { if (document.visibilityState === "hidden") ja(); };
    window.addEventListener("beforeunload", antes);
    window.addEventListener("pagehide", ja);
    document.addEventListener("visibilitychange", oculta);
    return () => {
      vivo.current = false;
      window.removeEventListener("beforeunload", antes);
      window.removeEventListener("pagehide", ja);
      document.removeEventListener("visibilitychange", oculta);
      ja();
    };
  }, [ja]);
  const mudar = useCallback((v: string) => {
    pendente.current = v;
    setSt((s) => ({ ...s, estado: "salvando" }));
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(async () => {
      const x = pendente.current;
      if (x === null || !path) return;
      pendente.current = null;
      try {
        await api.patch(path, { rascunho: x });
        if (vivo.current && pendente.current === null) setSt({ estado: "", hora: new Date().toTimeString().slice(0, 5) });
      } catch (e) {
        if (pendente.current === null) pendente.current = x;  // goes again with the next change, or when leaving
        if (vivo.current) { setSt((s) => ({ ...s, estado: "erro" })); toast((e as Error).message, true); }
      }
    }, 900);
  }, [path, toast]);
  /** The text goes another way (closing the session sends it): nothing left to save. */
  const descartar = useCallback(() => { window.clearTimeout(timer.current); pendente.current = null; setSt((s) => ({ ...s, estado: "" })); }, []);
  return { mudar, descartar, ...st };
}

export default function Room({ id }: { id: number }) {
  const valido = Number.isInteger(id) && id > 0;
  const [naChamada, setNaChamada] = useState(false);
  // a session on Google Meet: the call happens in Meet's own tab, this page keeps the notes, the script and the check-in
  const { data: sd } = useSala(valido ? id : null);
  // the call's own messages say who arrives and leaves: the refresh is only for the rest. On Meet there is no such
  // message, so the patient opening the link is seen sooner
  const { data: a, error, reload } = useData<Sala>(valido ? `/appointments/${id}` : null, naChamada ? 60000 : sd?.sala.tipo === "meet" ? 15000 : 30000, true);
  const act = useAction();
  const toast = useToast();
  const confirmar = useConfirmar();
  const [txt, setTxt] = useState<string | null>(null);
  const rascunho = useRascunhoSalvo(valido ? `/appointments/${id}` : null);
  const [tick, setTick] = useState(Date.now());
  // the script's ticks survive a reload or a dropped call, on this browser
  const chaveRoteiro = `navid:roteiro:${id}`;
  const [feito, setFeito] = useState<number[]>(() => { try { return JSON.parse(ler(chaveRoteiro) || "[]") as number[]; } catch { return []; } });
  const [zap, setZap] = useState(false);
  const [outraAgora, setOutraAgora] = useState(false);  // "Abrir outra sessão agora": a new one starting this minute
  const [esperando, setEsperando] = useState(false);  // in the call before the session began: it begins when the patient connects
  const midia = useMidia(naChamada);  // the noise reduction and the gate run only in the call (or while their panel is open)
  const fechada = !!a && ["realizada", "cancelada", "faltou"].includes(a.status);
  // the call's text chat: open or not, and how many of the other person's messages were seen
  const [chatAberto, setChatAberto] = useState(false);
  const [vistas, setVistas] = useState(0);
  const ch = useChamada(id, "psi", naChamada && !!a && !fechada, midia.stream);
  useEffect(() => { if (chatAberto) setVistas(ch.chat.length); }, [chatAberto, ch.chat.length]);
  const novas = ch.chat.slice(vistas).filter((m) => !m.meu).length;
  const palco = useRef<HTMLDivElement>(null);
  const remotoEl = useRef<HTMLVideoElement | null>(null);
  const [conferir, setConferir] = useState(false);  // camera and microphone, checked before the session
  // the patient's page, the moment they open it (before the psychologist joins the call)
  const naSala = usePresenca(id, valido && !naChamada && !!a && !fechada && sd?.sala.tipo !== "meet");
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
  useEffect(() => {
    if (!esperando || !conectadoAgora || !a || a.status === "andamento") return;
    setEsperando(false);
    void act(() => api.post(`/appointments/${a.id}/iniciar`), `${first(a.nome)} chegou. A sessão começou.`).then((r) => { if (r) reload(); });
  }, [esperando, conectadoAgora]);  // eslint-disable-line react-hooks/exhaustive-deps
  const fontes: { quem: QuemFala; stream: MediaStream }[] = tr && ehMeet && micSala
    ? [{ quem: "psi", stream: micSala }, ...(abaMeet ? [{ quem: "pac" as const, stream: abaMeet }] : [])]
    : conectadoAgora && midia.stream
    ? [{ quem: "psi", stream: midia.stream }, { quem: "pac", stream: ch.remoto! }]
    // in person, the microphone as it is: the voice gate is for a call, and would drop the patient's quieter speech
    : naChamada && midia.stream ? [{ quem: "psi", stream: midia.stream }] : midia.audio ? [{ quem: "sala", stream: new MediaStream([midia.audio]) }]
    : micSala ? [{ quem: "sala", stream: micSala }] : [];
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
  // the patient stopped it from the call, or took the authorization back: it stops here too, and says so
  useEffect(() => {
    if (!ch.pedidoParar || !a) return;
    const n = first(a.nome);
    void pararTranscricao(ch.pedidoParar.retirada ? `${n} retirou a autorização. A transcrição parou.` : `${n} pediu para parar a transcrição desta sessão. Ela parou.`);
  }, [ch.pedidoParar]);  // eslint-disable-line react-hooks/exhaustive-deps
  // the authorization gone, seen on the refresh (taken back from the patient's app, outside the call)
  const motivoAgora = a ? (ehMeet ? a.transcricao.motivo_meet : a.transcricao.motivo) : null;
  useEffect(() => { if (tr && motivoAgora) void pararTranscricao(`A transcrição parou. ${motivoAgora}`); }, [motivoAgora]);  // eslint-disable-line react-hooks/exhaustive-deps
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

  useEffect(() => { if (a && txt === null) setTxt(a.rascunho); }, [a, txt]);
  // the timer runs on the server's clock: the difference to this browser's clock is taken once per load
  const [skew, setSkew] = useState(0);
  useEffect(() => { if (a) setSkew(parse(a.agora).getTime() - Date.now()); }, [a]);
  useEffect(() => { const t = window.setInterval(() => setTick(Date.now()), 1000); return () => window.clearInterval(t); }, []);
  // a patient who arrives while the psychologist is on this screen shows up without waiting for the next refresh
  useEffect(() => { if (ch.estado === "ligando" || ch.estado === "conectada") reload(); }, [ch.estado, reload]);
  // ...and before the call: the waiting room's time, a sound and the tab's title, so it is seen from another tab too
  const antes = useRef<boolean | null>(null);
  useEffect(() => {
    if (naSala) reload();
    if (naSala && antes.current === false) void somDeChegada(midia.escolhidos.alto);
    antes.current = naSala;
  }, [naSala]);  // eslint-disable-line react-hooks/exhaustive-deps
  const nomeCurto = a ? first(a.nome) : "";
  useEffect(() => {
    if (!naSala || naChamada || !nomeCurto) return;
    const titulo = document.title;
    document.title = `(1) ${nomeCurto} chegou | ${titulo}`;
    return () => { document.title = titulo; };
  }, [naSala, naChamada, nomeCurto]);
  // the room went to another tab, or was refused: this one lets go of the camera
  useEffect(() => { if (ch.estado === "outra_aba" || ch.estado === "negada") midia.desligar(); }, [ch.estado]);  // eslint-disable-line react-hooks/exhaustive-deps
  const entrar = async () => { if (!midia.audio && !midia.camera) await midia.ligar(true); setNaChamada(true); };
  // "Usar esta aba" reloads this tab: it goes straight back into the call (the camera was already allowed)
  const voltar = useRef(false);
  useEffect(() => {
    if (!a || voltar.current) return;
    voltar.current = true;
    let marcado = false;
    try { marcado = sessionStorage.getItem(`navid:entrar:${id}`) === "1"; sessionStorage.removeItem(`navid:entrar:${id}`); } catch { /* no storage */ }
    if (marcado && a.status === "andamento") void entrar();
  }, [a]);  // eslint-disable-line react-hooks/exhaustive-deps

  // in the call, another screen of the app takes this page away and the call with it: it asks first (the record and the
  // safety plan open in another tab instead)
  useEffect(() => {
    if (!naChamada || !a) return;
    const nome = first(a.nome);
    const guarda = (para: string) => new URL(para, location.href).pathname !== `/sala/${id}` && {
      titulo: "Sair da chamada?", texto: `Sair desta tela tira você da chamada com ${nome}. Para ver o prontuário sem sair, use Abrir prontuário: ele abre em outra aba.`,
      confirmar: "Sair da chamada", cancelar: "Continuar na chamada" };
    saidaGuardas.add(guarda);
    return () => { saidaGuardas.delete(guarda); };
  }, [naChamada, a?.nome, id]);  // eslint-disable-line react-hooks/exhaustive-deps
  if (!valido || (error && !a && /não encontrada/i.test(error))) return (
    <div className="card">
      <Vazio cena="pagina-nao-encontrada" titulo="Sessão não encontrada" acao={<a className="btn" href="/agenda" onClick={onLink("/agenda")}>Voltar para a agenda</a>}>
        O endereço pode estar incompleto, ou a sessão foi apagada. Abra a sala pela agenda.
      </Vazio>
    </div>
  );
  if (error && !a) return <ErrorBox msg={error} retry={reload} />;
  if (!a || txt === null) return <Loading />;

  const started = a.status === "andamento" || a.status === "realizada";
  const realizada = a.status === "realizada";
  const desmarcada = a.status === "cancelada" || a.status === "faltou";
  const secs = a.iniciada_em ? Math.max(0, Math.floor((tick + skew - parse(a.iniciada_em).getTime()) / 1000)) : 0;
  const mm = Math.floor(secs / 60), ss = secs % 60;
  // psicanálise and junguiana: no "time to close" warning, the session ends when it ends
  const avisa = a.abordagem.recursos.aviso_tempo;
  const esgotado = avisa && mm >= a.duracao;
  const late = avisa && mm >= a.duracao - 10;
  const lastNote = a.notas.find((n) => n.appointment_id !== a.id);
  const evolucao = a.evolucao;
  const pend = a.tarefas.filter((t) => !t.feita_em);
  const recentDone = a.tarefas.filter((t) => t.feita_em);
  const nome = first(a.nome);
  const hojeNaSala = a.inicio.slice(0, 10) === a.agora.slice(0, 10);
  const duracaoReal = a.iniciada_em && a.encerrada_em ? Math.max(1, Math.round((parse(a.encerrada_em).getTime() - parse(a.iniciada_em).getTime()) / 60000)) : null;
  const comPessoais = PESSOAIS.test(txt);

  const onText = (v: string) => { setTxt(v); rascunho.mudar(v); };
  const marcar = (i: number) => {
    const novo = feito.includes(i) ? feito.filter((x) => x !== i) : [...feito, i];
    setFeito(novo);
    gravar(chaveRoteiro, novo.length ? JSON.stringify(novo) : null);
  };
  // leaving the call is not ending the session: the patient waits, and "Entrar na chamada" brings it back
  const sairDaChamada = () => {
    if (tr) void pararTranscricao("A transcrição pausou: você saiu da chamada.");
    setNaChamada(false);
    midia.desligar();
  };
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
  // any time, early or late: a session of another day (from a link, or the agenda) starts when the psychologist says so,
  // and another session happening now is only said, never a reason to stop
  const outroDia = async () => {
    const outra = (a.outras_agora ?? [])[0];
    const choque = outra ? (outra.andamento ? `A sessão de ${first(outra.nome)} está em andamento agora.` : `Você tem a sessão de ${first(outra.nome)} às ${hm(outra.inicio)} agora.`) : "";
    if (hojeNaSala && !outra) return true;
    return confirmar({
      titulo: outra ? "Abrir mesmo assim?" : "Começar a sessão agora?", confirmar: outra ? "Abrir mesmo assim" : "Começar agora",
      texto: [choque, hojeNaSala ? "" : `Esta sessão ${a.inicio > a.agora ? "está" : "estava"} marcada para ${dm(a.inicio)}, às ${hm(a.inicio)}.`,
        "O tempo da sessão passa a contar a partir de agora."].filter(Boolean).join(" "),
    });
  };
  const comecar = async () => {
    if (!(await outroDia())) return;
    if (await act(() => api.post(`/appointments/${a.id}/iniciar`), `Sessão com ${nome} começou.`)) await entrar();
  };
  // early, with nobody there: in the call with the camera on, and the time starts by itself when the patient arrives
  const esperar = async () => {
    if (!(await outroDia())) return;
    setEsperando(true);
    await entrar();
  };
  const meet = sd?.sala.tipo === "meet" ? sd.sala.link : null;
  const motivoAqui = meet ? a.transcricao.motivo_meet : a.transcricao.motivo;
  const comecarMeet = async () => {
    if (!(await outroDia())) return;
    await act(() => api.post(`/appointments/${a.id}/iniciar`), `Sessão com ${nome} começou. O tempo conta a partir de agora.`);
  };
  // ending is not leaving: it asks first and says what happens to the notes (a click meant for "Sair da chamada" never
  // ends it). Any time after it began, even a minute in. Ended by mistake, it reopens for a few hours
  const end = async () => {
    if (document.fullscreenElement) await document.exitFullscreen().catch(() => {});  // the question is not seen in full screen
    const vazio = !txt.trim();
    const cedo = Date.now() < parse(a.inicio).getTime() + (a.duracao - 10) * 60000;
    const ok = await confirmar({
      titulo: `Encerrar a sessão com ${nome}?`, perigo: true, confirmar: "Encerrar sessão", cancelar: "Continuar a sessão",
      texto: <>
        {conectado && !meet && <b>{nome} ainda está na chamada. Para só sair dela, use Sair da chamada. </b>}
        {(vazio ? "As anotações estão vazias: a evolução pode ser escrita depois, no prontuário. " : "As anotações viram a evolução no prontuário. ")
          + (comPessoais ? "A parte de notas pessoais fica fora dela, guardada só para você. " : "")
          + (meet ? "A chamada no Meet continua aberta: saia dela por lá." : "A chamada termina para os dois.")}
        {cedo && <> Ainda faltam {Math.max(1, Math.round((parse(a.inicio).getTime() + a.duracao * 60000 - Date.now()) / 60000))} minutos da sessão.</>}
      </>,
    });
    if (!ok) return;
    rascunho.descartar();
    if (tr) { setTr(null); ch.avisarTranscricao(false); }  // the last stretch still goes; the server closes the transcript
    const r = await act(() => api.post<{ nota: boolean; evolucao: boolean; pessoais: boolean }>(`/appointments/${a.id}/encerrar`, { nota: txt }));
    if (!r) { onText(txt); return; }
    toast(r.nota ? `Sessão encerrada. Evolução de ${nome} salva no prontuário${r.pessoais ? ", sem as notas pessoais" : ""}.`
      : r.evolucao ? `Sessão encerrada. A evolução de ${nome} já está no prontuário.`
      : r.pessoais ? "Sessão encerrada. As notas pessoais ficaram guardadas só para você, e nenhuma evolução foi criada."
      : "Sessão encerrada. A evolução pode ser escrita depois, no prontuário.");
    gravar(chaveRoteiro, null);
    // the room stays, ended: the evolution, reopening and a next session right away are a click from here
    ch.encerrar(); midia.desligar(); setNaChamada(false); reload();
  };
  // the wrong button: back in progress, and into the room again (the patient's page offers the room again by itself)
  const reabrir = async (voltar = false) => {
    const r = await act(() => api.post<{ rascunho?: string }>(`/appointments/${a.id}/retomar`, {}), "Sessão reaberta. As anotações voltaram; entre na chamada para continuar.");
    if (!r) return;
    if (voltar) navigate(`/sala/${a.id}`); else { setTxt(r.rascunho ?? ""); reload(); }  // the notes as they were at the end
  };
  const reabreAte = realizada && a.iniciada_em && a.encerrada_em ? parse(a.encerrada_em).getTime() + 3 * 3600000 : 0;
  const trazerParaCa = () => {
    try { sessionStorage.setItem(`navid:entrar:${id}`, "1"); } catch { /* it reloads all the same */ }
    location.reload();
  };
  const conectado = !!ch.remoto && (ch.estado === "conectada" || ch.estado === "instavel");
  const situacao = ch.estado === "outra_aba" ? "Esta sala foi aberta em outra aba. Continue por lá, ou use esta aba para a chamada."
    : ch.estado === "negada" ? "A sala não abriu para esta conta."
    // both here and the video not coming up for a while: what is going on, and what to do while it keeps trying
    : ch.estado === "ligando" && ch.demorando ? (ch.retransmissao === false
      ? `O vídeo com ${nome} não está conectando: as redes dos dois aparelhos não deixam a chamada passar direto, e o servidor de retransmissão do Navid não está ligado. A sala continua tentando; se não conectar, siga a sessão pelo WhatsApp ou pelo Google Meet.`
      : `O vídeo com ${nome} está demorando para conectar. A sala continua tentando; se não conectar, peça para ${nome} recarregar a página ou trocar de rede (Wi-Fi ou dados do celular).`)
    : ch.estado === "ligando" ? `Conectando o vídeo com ${nome}.`
    : ch.estado === "instavel" ? `Reconectando o vídeo com ${nome}.`
    : ch.estado === "conectando" ? "Abrindo a sala."
    : ch.saiuEm ? `Você está na sala. ${nome} saiu da chamada às ${ch.saiuEm}. Quando ${nome} voltar, o vídeo reconecta sozinho.`
    : started ? `Você está na sala. Quando ${nome} abrir a página da sessão, o vídeo conecta sozinho.`
    : a.sala_espera_em ? `Você está na sala. ${nome} entrou na sala de espera às ${hm(a.sala_espera_em)}; o vídeo conecta em instantes.`
    : `Você está na sala. ${nome} ainda não entrou: a sala de espera abre 10 minutos antes.${esperando ? " A sessão começa a contar quando " + nome + " chegar." : ""}`;
  // before the call: whether the patient is waiting, right now (the room's socket), or the last thing the refresh saw
  const espera = naSala === true ? (
    <p className="na-espera" role="status"><i aria-hidden />{started ? `${nome} está na sala, esperando você.` : `${nome} está na sala de espera${a.sala_espera_em ? ` desde ${hm(a.sala_espera_em)}` : ""}.`}</p>
  ) : started ? <p>A sessão está em andamento. {naSala === false ? `${nome} não está na sala agora. ` : ""}Entre na chamada para ver e ouvir {nome}.</p>
    : a.sala_espera_em && naSala === null ? <p className="na-espera" role="status"><i aria-hidden />Na sala de espera desde {hm(a.sala_espera_em)}.</p>
    : a.sala_espera_em ? <p>{nome} entrou na sala de espera às {hm(a.sala_espera_em)} e saiu da página. O aviso aparece aqui quando voltar.</p>
    : <p>{nome} ainda não entrou na sala de espera, que abre 10 minutos antes.</p>;
  // early (more than 5 minutes before) with nobody waiting: the main way in does not start the clock
  const cedo = !started && parse(a.inicio).getTime() - Date.now() > 5 * 60000 && naSala !== true;
  const semPaciente = !started && naSala !== true && !a.sala_espera_em;
  const tempo = `${String(mm).padStart(2, "0")}:${String(ss).padStart(2, "0")}`;

  return (
    <>
      <div className="sala-topo">
        <div className="col" style={{ gap: 2, minWidth: 0 }}>
          <h1>Sala de atendimento</h1>
          <span className="muted small">{a.nome}. Sessão {hojeNaSala ? "de hoje" : `de ${dm(a.inicio)}`}, das {hm(a.inicio)} às {fimDe(a.inicio, a.duracao)}</span>
        </div>
        {naChamada ? <a className="btn" href={`/pacientes/${a.patient_id}`} target="_blank" rel="noopener">Abrir prontuário<ExternalLink size={14} aria-hidden /></a>
          : <a className="btn" href={`/pacientes/${a.patient_id}`} onClick={onLink(`/pacientes/${a.patient_id}`)}>Abrir prontuário</a>}
      </div>
      <section className={`room ${meet ? "meet" : ""}`} aria-label="Sala de atendimento">
        <div className="stage" ref={palco}>
          <div className="remote">
            {desmarcada ? (
              <div className="cena-sala">
                <Cena nome="agenda" />
                <b>{a.status === "cancelada" ? "Sessão desmarcada" : "Falta registrada"}</b>
                <p>{a.status === "cancelada" ? `A sessão de ${dm(a.inicio)} às ${hm(a.inicio)} foi desmarcada, então a sala não abre.` : `${nome} faltou à sessão de ${dm(a.inicio)} às ${hm(a.inicio)}.`} Para atender, marque uma sessão nova na agenda.</p>
                <a className="btn primary" style={{ marginTop: 16 }} href="/agenda" onClick={onLink("/agenda")}>Abrir a agenda</a>
              </div>
            ) : realizada ? (
              <div className="cena-sala">
                <Cena nome="sessao-encerrada" />
                <b>Sessão encerrada</b>
                <p>{a.encerrada_em ? `Encerrada às ${hm(a.encerrada_em)}${duracaoReal ? `, ${duracaoReal} min` : ""}.` : "Esta sessão já foi encerrada."}</p>
                <div className="row wrap" style={{ gap: 8, marginTop: 16, justifyContent: "center" }}>
                  <button type="button" className="btn primary" onClick={() => setOutraAgora(true)}>Abrir outra sessão agora</button>
                  <a className="btn" href={`/pacientes/${a.patient_id}?aba=prontuario`} onClick={onLink(`/pacientes/${a.patient_id}?aba=prontuario`)}>{evolucao ? "Ver evolução" : "Escrever a evolução"}</a>
                </div>
                {reabreAte > parse(a.agora).getTime() && <>
                  <button type="button" className="btn ghost" style={{ marginTop: 8 }} onClick={() => void reabrir()}>Reabrir a sessão</button>
                  <p className="tiny">Encerrou sem querer? Dá para reabrir até as {`${String((Number(a.encerrada_em!.slice(11, 13)) + 3) % 24).padStart(2, "0")}:${a.encerrada_em!.slice(14, 16)}`}.</p>
                </>}
              </div>
            ) : meet && !conectado ? (
              <div className="cena-sala meet-palco">
                <Cena nome="aguardando-paciente" />
                <b>Sessão pelo Google Meet</b>
                <p aria-live="polite">{a.sala_espera_em ? `${nome} abriu o link às ${hm(a.sala_espera_em)}. Aceite o pedido para entrar quando ele aparecer no Meet.`
                  : `${nome} entra pelo link do Meet e pede para entrar. Aceite quando o pedido aparecer.`}</p>
                <div className="row wrap meet-acoes">
                  <a className="btn primary lg" href={meet} target="_blank" rel="noopener noreferrer"><ExternalLink size={16} />{started ? "Voltar para o Meet" : "Abrir o Meet"}</a>
                  {!started && <button type="button" className="btn lg" onClick={comecarMeet}>Começar a sessão</button>}
                </div>
                <p className="tiny">O Meet abre em outra aba. As anotações, o roteiro e o check-in ficam aqui.</p>
              </div>
            ) : conectado ? <Remoto stream={ch.remoto} nome={nome} outro={ch.midiaOutro} alto={midia.escolhidos.alto} elRef={remotoEl} /> : (
              <div className="cena-sala">
                <Cena nome="aguardando-paciente" />
                <b>{started ? a.nome : "Tudo pronto para receber"}</b>
                {naChamada ? <>
                    <p aria-live="polite">{situacao}</p>
                    {ch.demorando && <DetalhesConexao d={ch.diag} retransmissao={ch.retransmissao} nome={nome} psi />}
                    {ch.estado === "outra_aba" && <button type="button" className="btn primary" style={{ marginTop: 12 }} onClick={trazerParaCa}>Usar esta aba</button>}
                  </>
                  : espera}
                {!started && !naChamada && cedo ? <>
                  <button type="button" className="btn primary lg" style={{ marginTop: 16 }} onClick={esperar}>Entrar e esperar {nome}</button>
                  <span className="tiny" style={{ marginTop: 6 }}>O tempo da sessão começa a contar quando {nome} chegar.</span>
                  <button type="button" className="btn ghost" style={{ marginTop: 4 }} onClick={comecar}>Começar agora</button>
                </> : !started && <button type="button" className="btn primary lg" style={{ marginTop: 16 }} onClick={comecar}>Começar a sessão</button>}
                {/* nobody in the waiting room yet: the link is one tap away (the "próxima sessão" message carries the invite too) */}
                {semPaciente && <button type="button" className="btn ghost" style={{ marginTop: 8 }} onClick={() => setZap(true)}>Mandar o link para {nome}</button>}
                {started && !naChamada && <button type="button" className="btn primary lg" style={{ marginTop: 16 }} onClick={entrar}>Entrar na chamada</button>}
                {!naChamada && <button type="button" className="btn ghost" style={{ marginTop: 8 }} onClick={() => setConferir(true)}><Settings size={15} />Conferir câmera e microfone</button>}
              </div>
            )}
            {conectado && <Qualidade q={ch.qualidade} nome={nome} />}
          </div>
          {/* the notices over the video, one under the other: they never cover each other */}
          {(tr || conectado) && (
            <div className="avisos-topo">
              {tr && <div className="transcrevendo" role="status"><i />Transcrevendo</div>}
              {conectado && ch.estado === "instavel" ? <span className="aviso-midia">Conexão instável, reconectando</span>
                : conectado && ch.midiaOutro.tela ? <span className="aviso-midia"><MonitorUp size={14} />{nome} está apresentando a tela</span>
                : conectado && !ch.midiaOutro.mic ? <span className="aviso-midia"><MicOff size={14} />Microfone de {nome} desligado</span> : null}
            </div>
          )}
          {started && !realizada && (
            <div key={esgotado ? "esgotado" : late ? "fechar" : "tempo"} className={`timer ${esgotado ? "esgotado" : late ? "late" : ""}`} aria-live="off">
              {tempo}{avisa ? ` de ${a.duracao}:00` : ""}{esgotado ? ", tempo esgotado" : late ? ", hora de começar a fechar" : ""}
            </div>
          )}
          {!meet && !fechada && <div className="self">{midia.tela ? <Tela stream={midia.telaStream} muted rotulo="Sua tela" className="tela" />
            : midia.camera ? <Tela stream={midia.camera} muted rotulo="Sua câmera" />
            : <span>{midia.erros.cam ? "Câmera indisponível" : "Câmera desligada"}</span>}</div>}
          {!fechada && !meet && naChamada && chatAberto && <ChatChamada mensagens={ch.chat} enviar={ch.enviarChat} nome={nome} pode={ch.diag.outro} onFechar={() => setChatAberto(false)} />}
          {!fechada && !meet && (
            <Barra midia={midia} palco={palco} remoto={remotoEl} conectado={conectado} ativo={naChamada}
              chat={naChamada ? { aberto: chatAberto, alternar: () => setChatAberto((x) => !x), novas } : undefined}>
              {naChamada && (
                <button type="button" className="end" onClick={sairDaChamada} title="Sai só da chamada: a sessão continua e dá para voltar"><PhoneOff size={17} aria-hidden /><span className="rot">Sair da chamada</span></button>
              )}
            </Barra>
          )}
        </div>
        <div className="side-p">
          {sd && !fechada && (meet || sd.video === "meet") && <MeetDaSessao s={sd} onWhatsapp={() => setZap(true)} />}
          {a.checkin && (
            <div className="checkin-p">
              <b>Check-in de {nome}</b>
              {a.checkin.chegada !== null && <span>Chegou se sentindo <b className="num">{a.checkin.chegada}</b> de 10</span>}
              {a.checkin.trazer && <span>Quer trazer: "{a.checkin.trazer}"</span>}
            </div>
          )}
          {/* within reach the whole session, before anything that scrolls */}
          <div className="crisis">
            <b style={{ color: "#EEF2F8" }}>Plano de segurança</b>
            <span>{a.contato_emergencia ? `Contato de emergência: ${a.contato_emergencia}` : "Contato de emergência não cadastrado"}</span>
            <span className="muted small">CVV 188, 24 horas. SAMU 192.{a.tem_plano && <> <a style={{ color: "var(--brand)" }} href={`/pacientes/${a.patient_id}?aba=plano`} {...(naChamada ? { target: "_blank", rel: "noopener" } : { onClick: onLink(`/pacientes/${a.patient_id}?aba=plano`) })}>Ver o plano de {nome}</a></>}</span>
          </div>
          {realizada ? (
            <div className="col" style={{ gap: 6 }}>
              <h2 className="h3">Anotações da sessão</h2>
              <p className="small" style={{ margin: 0 }}>{!evolucao ? (a.notas_pessoais ? "As anotações tinham só notas pessoais, então nenhuma evolução foi criada."
                  : "Nenhuma evolução foi criada nesta sessão: as anotações estavam vazias.")
                : evolucao.rascunho ? `A evolução de ${dm(evolucao.data)} está como rascunho no prontuário. Revise e finalize por lá.`
                : `As anotações viraram a evolução de ${dm(evolucao.data)}.`}</p>
              <div><a className="btn sm" href={`/pacientes/${a.patient_id}?aba=prontuario`} onClick={onLink(`/pacientes/${a.patient_id}?aba=prontuario`)}>{evolucao ? "Ver evolução" : "Abrir prontuário"}</a></div>
            </div>
          ) : desmarcada ? null : (
            <div className="col" style={{ gap: 6 }}>
              <h2 className="h3">Anotações da sessão</h2>
              <span className="small muted">Só você vê. Ao encerrar, viram a evolução no prontuário.</span>
              {a.abordagem.notas.length > 0 && (
                <div className="templates">{a.abordagem.notas.map((m) => (
                  <button key={m} type="button" onClick={() => onText((txt && !txt.endsWith("\n") ? txt + "\n" : txt) + m)}>{m.replace(": ", "")}</button>
                ))}</div>
              )}
              <label className="sr-only" htmlFor="sala-nota">Anotações da sessão</label>
              <textarea id="sala-nota" value={txt} onChange={(e) => onText(e.target.value)} placeholder="Escreva enquanto conversa" />
              {comPessoais && <span className="small pessoais-aviso">A parte de notas pessoais não vai para a evolução: ao encerrar, ela fica guardada à parte, cifrada, só para você.</span>}
              <span className="tiny muted" aria-live="polite">{rascunho.estado === "salvando" ? "Salvando…"
                : rascunho.estado === "erro" ? "O rascunho não foi guardado. Ele vai de novo quando você continuar escrevendo."
                : rascunho.hora ? `Rascunho guardado às ${rascunho.hora}` : "O rascunho é guardado sozinho."}</span>
              <span className="tiny muted">Prefere escrever à mão ou em outro dispositivo? Depois de encerrar, suba a foto ou o arquivo na evolução, no prontuário.</span>
              {/* away from the call's buttons: ending is a decision, not the way out of the call */}
              {started && (
                <div className="encerrar-p">
                  <button type="button" className="btn sm" onClick={end}><CircleCheck size={15} aria-hidden />Encerrar a sessão</button>
                  <span className="tiny muted">{meet ? "Salva a evolução e fecha a sessão aqui. A chamada no Meet continua aberta."
                    : "Salva a evolução e fecha a sala para os dois. Para só sair da chamada, use o botão vermelho."}</span>
                </div>
              )}
              <button type="button" className="linkish small" style={{ alignSelf: "flex-start" }} onClick={() => setOutraAgora(true)}>Abrir outra sessão agora</button>
            </div>
          )}
          {realizada && a.notas_pessoais && (
            <div className="col pessoais" style={{ gap: 4 }}>
              <b style={{ color: "#EEF2F8" }}>Notas pessoais</b>
              <span className="small muted">Só você vê. Ficaram fora da evolução e do prontuário.</span>
              <p className="small" style={{ margin: 0, whiteSpace: "pre-wrap" }}>{a.notas_pessoais}</p>
            </div>
          )}
          {avisosMidia(midia.erros).map((x) => (
            <p key={x} className="small" style={{ color: "#EF8A80" }}>{x} <button type="button" className="linkish" onClick={() => setConferir(true)}>Ver aparelhos</button></p>
          ))}
          {!fechada && a.transcricao.motivo !== "A transcrição está desligada nas configurações." && (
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
                  {transcritor.erro && (
                    <span className="small" style={{ color: "#EF8A80" }}>{transcritor.erro} <button type="button" className="linkish" onClick={transcritor.tentar}><RefreshCw size={12} /> Tentar de novo</button></span>
                  )}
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
          {lastNote && <div className="prev"><b>Da última sessão, {dm(lastNote.data)}</b><p style={{ marginTop: 4 }}>{lastNote.texto}</p></div>}
          {a.abordagem.roteiro.length > 0 && !fechada && (
            <div className="prev">
              <b>Roteiro, {a.abordagem.curto}</b>
              <ul className="roteiro" style={{ marginTop: 6 }}>
                {a.abordagem.roteiro.map((r, i) => (
                  <li key={r}><label><input type="checkbox" checked={feito.includes(i)} onChange={() => marcar(i)} /><span>{r}</span></label></li>
                ))}
              </ul>
            </div>
          )}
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
      {outraAgora && <SessaoAgora pacienteId={a.patient_id} onClose={() => setOutraAgora(false)} />}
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
