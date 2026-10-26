/** The video call's own pieces, shared by the psychologist's room and the patient's session: the preview before
 *  entering, the devices, the microphone's level, the other person's video and the bar of controls. Built after
 *  Google Meet, so what a person already knows from it works the same here: join with the camera off, choose the
 *  microphone, camera and speaker, test the sound, share the screen, Ctrl+D and Ctrl+E. */
import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { Maximize, Mic, MicOff, Minimize, MonitorUp, MonitorX, PictureInPicture2, RefreshCw, Settings, Video, VideoOff, Volume2, WifiOff } from "lucide-react";
import { avisosMidia, suportaAlto, suportaTela, type DiagChamada, type Midia } from "../lib/chamada";
import { Drawer, useToast } from "./ui";
import { Som, Tela } from "./Tela";

/* ---------------------------------------------------------------- the microphone's level */
type CtxAudio = typeof AudioContext;

/** How loud the microphone is now, from 0 to 1: the bar that moves while the person speaks. */
export function useNivel(faixa: MediaStreamTrack | null) {
  const [nivel, setNivel] = useState(0);
  useEffect(() => {
    setNivel(0);
    if (!faixa || faixa.readyState !== "live") return;
    const Ctx: CtxAudio | undefined = window.AudioContext ?? (window as unknown as { webkitAudioContext?: CtxAudio }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const fonte = ctx.createMediaStreamSource(new MediaStream([faixa]));
    const an = ctx.createAnalyser();
    an.fftSize = 512;
    fonte.connect(an);
    const buf = new Uint8Array(an.fftSize);
    let raf = 0, ultimo = 0;
    const passo = (t: number) => {
      raf = requestAnimationFrame(passo);
      if (t - ultimo < 66) return;  // fifteen times a second is enough for the eye
      ultimo = t;
      an.getByteTimeDomainData(buf);
      let soma = 0;
      for (const x of buf) { const v = (x - 128) / 128; soma += v * v; }
      setNivel(Math.min(1, Math.sqrt(soma / buf.length) * 5));
    };
    raf = requestAnimationFrame(passo);
    // a page opened without a tap starts its sound paused: the first tap anywhere wakes the meter
    const acordar = () => { void ctx.resume().catch(() => {}); };
    acordar();
    document.addEventListener("pointerdown", acordar, { once: true });
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener("pointerdown", acordar);
      fonte.disconnect();
      void ctx.close().catch(() => {});
    };
  }, [faixa]);
  return nivel;
}

export function MedidorMic({ faixa, ligado }: { faixa: MediaStreamTrack | null; ligado: boolean }) {
  const n = useNivel(ligado ? faixa : null);
  return (
    <div className="medidor" role="meter" aria-label="Volume do microfone" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(n * 100)}>
      <i style={{ transform: `scaleX(${n})` }} />
    </div>
  );
}

/* ---------------------------------------------------------------- the speaker's test */
/** A short two-note chime, made here (a WAV in memory): nothing to download, it plays on the chosen speaker. */
function chime(): string {
  const taxa = 22050, dur = 0.8, n = Math.floor(taxa * dur);
  const d = new DataView(new ArrayBuffer(44 + n * 2));
  const txt = (o: number, s: string) => { for (let i = 0; i < s.length; i++) d.setUint8(o + i, s.charCodeAt(i)); };
  txt(0, "RIFF"); d.setUint32(4, 36 + n * 2, true); txt(8, "WAVE"); txt(12, "fmt ");
  d.setUint32(16, 16, true); d.setUint16(20, 1, true); d.setUint16(22, 1, true); d.setUint32(24, taxa, true);
  d.setUint32(28, taxa * 2, true); d.setUint16(32, 2, true); d.setUint16(34, 16, true); txt(36, "data"); d.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) {
    const t = i / taxa, f = t < dur / 2 ? 660 : 880;
    const env = Math.max(0, Math.min(1, (t % (dur / 2)) * 40, (dur / 2 - (t % (dur / 2))) * 8));
    d.setInt16(44 + i * 2, Math.sin(2 * Math.PI * f * t) * 0.3 * env * 32767, true);
  }
  return URL.createObjectURL(new Blob([d], { type: "audio/wav" }));
}

async function testarSom(alto?: string, volume = 1) {
  const url = chime();
  const a = new Audio(url) as HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> };
  a.volume = volume;
  if (alto && a.setSinkId) await a.setSinkId(alto).catch(() => {});
  a.onended = () => URL.revokeObjectURL(url);
  await a.play().catch(() => URL.revokeObjectURL(url));
}
/** The same chime, softly, when the patient arrives in the waiting room. */
export const somDeChegada = (alto?: string) => testarSom(alto, 0.5);

/* ---------------------------------------------------------------- the devices */
const idDe = (t: MediaStreamTrack | null | undefined) => t?.getSettings().deviceId;

/** The microphone, camera and speaker lists, the microphone's level, the speaker's test and what went wrong. */
export function PainelAparelhos({ midia }: { midia: Midia }) {
  const { aparelhos: ap, escolhidos: e } = midia;
  const micAtual = idDe(midia.audio) ?? e.mic;
  const camAtual = idDe(midia.camera?.getVideoTracks()[0]) ?? e.cam;
  const lista = (tipo: "mic" | "cam" | "alto", rotulo: string, itens: { id: string; nome: string }[], atual?: string) => itens.length > 0 && (
    <label className="field">
      <span>{rotulo}</span>
      <select className="input" value={itens.some((d) => d.id === atual) ? atual : itens[0].id} onChange={(x) => void midia.trocar(tipo, x.target.value)}>
        {itens.map((d) => <option key={d.id} value={d.id}>{d.nome}</option>)}
      </select>
    </label>
  );
  const erros = avisosMidia(midia.erros);
  // nothing to play the test on: no speaker listed (the list comes with the permission) and no sound open
  const semSaida = !midia.audio && !ap.alto.length;
  return (
    <div className="midia-painel">
      {erros.map((x) => <p key={x} className="midia-erro" role="alert">{x}</p>)}
      {erros.length > 0 && <div><button type="button" className="btn sm" onClick={() => void midia.ligar(true)}><RefreshCw size={14} />Tentar de novo</button></div>}
      {lista("mic", "Microfone", ap.mic, micAtual)}
      {midia.audio && (
        <div className="col" style={{ gap: 4 }}>
          <MedidorMic faixa={midia.audio} ligado={midia.mic} />
          <span className="tiny muted">{midia.mic ? "Fale algo: a barra deve se mexer." : "Microfone desligado: ligue para ver a barra."}</span>
        </div>
      )}
      {lista("cam", "Câmera", ap.cam, camAtual)}
      {suportaAlto && lista("alto", "Alto-falante", ap.alto, e.alto)}
      {!semSaida && (
        <div className="row wrap" style={{ gap: 8, alignItems: "center" }}>
          <button type="button" className="btn sm" onClick={() => void testarSom(e.alto)}><Volume2 size={14} />Testar o som</button>
          {!suportaAlto && <span className="tiny muted">Para trocar a saída de som, use as configurações do aparelho.</span>}
        </div>
      )}
      {midia.pediu && !erros.length && !ap.mic.length && !ap.cam.length && <span className="tiny muted">Nenhum aparelho de som ou vídeo apareceu. Confira se o fone ou a câmera estão conectados.</span>}
    </div>
  );
}

/** The preview before entering: the camera as the other person will see it, with the switches over it. */
export function Previa({ midia, aviso }: { midia: Midia; aviso?: string }) {
  const texto = midia.erros.cam ? "Câmera indisponível. O aviso está logo abaixo."
    : (midia.camera ? "" : midia.pediu ? (midia.audio ? "Câmera desligada. Você entra só com o microfone." : "Sem câmera e sem microfone por enquanto.")
      : aviso ?? "A câmera aparece aqui para você conferir a luz e o enquadramento.");
  return (
    <div className="previa-cam">
      {midia.camera ? <Tela stream={midia.camera} muted rotulo="Sua câmera" /> : <span>{texto}</span>}
      {midia.pediu && (
        <div className="previa-ctl">
          <button type="button" className={midia.mic && midia.audio ? "" : "off"} aria-pressed={!(midia.mic && midia.audio)} disabled={!midia.audio}
            title={midia.mic ? "Desligar o microfone" : "Ligar o microfone"} aria-label={midia.mic ? "Desligar o microfone" : "Ligar o microfone"}
            onClick={() => midia.alternarMic()}>{midia.mic && midia.audio ? <Mic size={20} /> : <MicOff size={20} />}</button>
          <button type="button" className={midia.cam ? "" : "off"} aria-pressed={!midia.cam}
            title={midia.cam ? "Desligar a câmera" : "Ligar a câmera"} aria-label={midia.cam ? "Desligar a câmera" : "Ligar a câmera"}
            onClick={() => void midia.alternarCam()}>{midia.cam ? <Video size={20} /> : <VideoOff size={20} />}</button>
        </div>
      )}
      {midia.audio && midia.mic && <div className="previa-nivel"><MedidorMic faixa={midia.audio} ligado={midia.mic} /></div>}
    </div>
  );
}

/** Camera, microphone and speaker in a window: during the call, and before it to check them. */
export function ConfigAparelhos({ midia, onClose }: { midia: Midia; onClose: () => void }) {
  useEffect(() => { if (!midia.audio && !midia.camera) void midia.ligar(true); }, []);  // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Drawer centro title="Câmera e microfone" sub="A escolha fica guardada neste navegador." onClose={onClose}
      footer={<button type="button" className="btn primary" onClick={onClose}>Pronto</button>}>
      <div className="col" style={{ gap: 14 }}>
        <Previa midia={midia} />
        <PainelAparelhos midia={midia} />
      </div>
    </Drawer>
  );
}

/* ---------------------------------------------------------------- the other person */
/** The other person's video. The element stays even with their camera off: it also plays their voice. */
export function Remoto({ stream, nome, outro, alto, elRef }: {
  stream: MediaStream | null; nome: string; outro: { cam: boolean; mic: boolean; tela: boolean }; alto?: string; elRef: RefObject<HTMLVideoElement | null>;
}) {
  const [semSom, setSemSom] = useState(false);
  const somEl = useRef<HTMLAudioElement | null>(null);
  // the picture and the sound apart: with the other camera off or busy the video never starts, and the sound must not wait
  const imagem = useMemo(() => (stream ? new MediaStream(stream.getVideoTracks()) : null), [stream]);
  const som = useMemo(() => (stream ? new MediaStream(stream.getAudioTracks()) : null), [stream]);
  return (
    <>
      <Tela stream={imagem} muted className={`remoto ${outro.tela ? "tela" : ""}`} rotulo={`Vídeo de ${nome}`} elRef={elRef} />
      <Som stream={som} alto={alto} elRef={somEl} onSemSom={() => setSemSom(true)} />
      {!outro.cam && !outro.tela && (
        <div className="remoto-off" aria-hidden="true">
          <span className="ini">{(nome || "?")[0].toUpperCase()}</span>
          <b>{nome}</b>
        </div>
      )}
      {semSom && (
        <button type="button" className="btn primary som-bloqueado" onClick={() => somEl.current?.play().then(() => setSemSom(false), () => {})}>
          <Volume2 size={16} />Toque para ouvir {nome}
        </button>
      )}
    </>
  );
}

export function Qualidade({ q, nome }: { q: "boa" | "fraca" | null; nome: string }) {
  if (q !== "fraca") return null;
  return <span className="qualidade" role="status" title={`A imagem ou o som de ${nome} podem falhar`}><WifiOff size={14} />Conexão fraca</span>;
}

const ICE: Record<string, string> = { new: "ainda não começou", checking: "testando os caminhos", connected: "conectada", completed: "conectada",
  failed: "nenhum caminho funcionou", disconnected: "caiu, tentando de novo", closed: "fechada" };

/** A call that does not come up: how far it got, so a print of it says where it stops (the other side never answered,
 *  no relay way on this device, every way tried and none worked). */
export function DetalhesConexao({ d, retransmissao, nome, psi }: { d: DiagChamada; retransmissao: boolean | null; nome: string; psi: boolean }) {
  const n = (r: Record<string, number>, t: string) => r[t] ?? 0;
  const caminhos = (r: Record<string, number>) => `rede local ${n(r, "host")}, internet ${n(r, "srflx") + n(r, "prflx")}, retransmissão ${n(r, "relay")}`;
  const convite = psi ? (d.oferta ? (d.resposta ? "enviado e respondido" : `enviado, sem resposta de ${nome}`) : "ainda não enviado")
    : (d.oferta ? "recebido e respondido" : `ainda não chegou de ${nome}`);
  return (
    <details className="diag-chamada">
      <summary>Detalhes da conexão</summary>
      <dl>
        <div><dt>Sala</dt><dd>{d.sala ? "aberta" : "reconectando"}</dd></div>
        <div><dt>{nome} na sala</dt><dd>{d.outro ? "sim" : "não"}</dd></div>
        <div><dt>Convite de vídeo</dt><dd>{convite}</dd></div>
        <div><dt>Retransmissão</dt><dd>{retransmissao ? "disponível" : retransmissao === false ? "não disponível" : "sem informação"}</dd></div>
        <div><dt>Caminhos deste aparelho</dt><dd>{caminhos(d.meus)}</dd></div>
        <div><dt>Caminhos de {nome}</dt><dd>{caminhos(d.deles)}</dd></div>
        <div><dt>Conexão</dt><dd>{ICE[d.ice] ?? d.ice}</dd></div>
      </dl>
    </details>
  );
}

/* ---------------------------------------------------------------- the bar */
/** Microphone, camera, screen, devices, full screen and the floating window, plus the page's own end button.
 *  `ativo`: in the call. Before it, nothing is shown in red (nothing is wrong yet) and the shortcuts stay the browser's. */
export function Barra({ midia, palco, remoto, conectado, ativo = true, children }: {
  midia: Midia; palco: RefObject<HTMLElement | null>; remoto: RefObject<HTMLVideoElement | null>; conectado: boolean; ativo?: boolean; children: ReactNode;
}) {
  const [config, setConfig] = useState(false);
  const [cheia, setCheia] = useState(false);
  const toast = useToast();
  const atual = useRef(midia);
  atual.current = midia;
  useEffect(() => {
    const mudou = () => setCheia(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", mudou);
    return () => document.removeEventListener("fullscreenchange", mudou);
  }, []);
  useEffect(() => {
    if (!ativo) return;
    // Meet's shortcuts: Ctrl+D the microphone, Ctrl+E the camera (Cmd on a Mac); never while typing (the notes)
    const tecla = async (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
      const alvo = e.target as HTMLElement | null;
      if (alvo?.closest("input, textarea, select, [contenteditable=''], [contenteditable='true']")) return;
      const k = e.key.toLowerCase();
      if (k === "d") {
        e.preventDefault();
        if (atual.current.audio) toast(atual.current.alternarMic() ? "Microfone ligado (Ctrl+D)." : "Microfone desligado (Ctrl+D).");
      }
      if (k === "e") { e.preventDefault(); toast(await atual.current.alternarCam() ? "Câmera ligada (Ctrl+E)." : "Câmera desligada (Ctrl+E)."); }
    };
    document.addEventListener("keydown", tecla);
    return () => document.removeEventListener("keydown", tecla);
  }, [ativo, toast]);
  const semMic = !midia.audio;
  const micLigado = midia.mic && !semMic;
  const off = ativo ? "off" : "neutro";
  const telaCheia = () => (document.fullscreenElement ? document.exitFullscreen() : palco.current?.requestFullscreen())?.catch(() => {});
  const flutuante = () => {
    const v = remoto.current as (HTMLVideoElement & { requestPictureInPicture?: () => Promise<unknown> }) | null;
    if (document.pictureInPictureElement) void document.exitPictureInPicture().catch(() => {});
    else void v?.requestPictureInPicture?.().catch(() => {});
  };
  return (
    <>
      <div className="bar">
        <button type="button" className={micLigado ? "" : off} aria-pressed={!micLigado} title={semMic ? "Abrir o microfone" : micLigado ? "Desligar o microfone (Ctrl+D)" : "Ligar o microfone (Ctrl+D)"}
          aria-label={semMic ? (ativo ? "Sem microfone" : "Microfone fechado") : micLigado ? "Silenciar" : "Microfone desligado"}
          onClick={() => (semMic ? setConfig(true) : midia.alternarMic())}>
          {micLigado ? <Mic size={17} /> : <MicOff size={17} />}<span className="rot">{semMic ? (ativo ? "Sem microfone" : "Microfone fechado") : micLigado ? "Silenciar" : "Microfone desligado"}</span>
        </button>
        <button type="button" className={midia.cam ? "" : off} aria-pressed={!midia.cam} title={midia.cam ? "Desligar a câmera (Ctrl+E)" : "Ligar a câmera (Ctrl+E)"}
          aria-label={midia.cam ? "Desligar câmera" : "Ligar câmera"}
          onClick={() => void midia.alternarCam()}>
          {midia.cam ? <Video size={17} /> : <VideoOff size={17} />}<span className="rot">{midia.cam ? "Desligar câmera" : "Ligar câmera"}</span>
        </button>
        {suportaTela && (
          <button type="button" className={midia.tela ? "ativo" : ""} aria-pressed={midia.tela} title={midia.tela ? "Parar de apresentar" : "Apresentar a tela"}
            aria-label={midia.tela ? "Parar de apresentar" : "Apresentar a tela"}
            onClick={() => void (midia.tela ? midia.pararTela() : midia.compartilharTela())}>
            {midia.tela ? <MonitorX size={17} /> : <MonitorUp size={17} />}<span className="rot">{midia.tela ? "Parar de apresentar" : "Apresentar"}</span>
          </button>
        )}
        <button type="button" title="Câmera, microfone e alto-falante" aria-label="Câmera, microfone e alto-falante" onClick={() => setConfig(true)}>
          <Settings size={17} /><span className="rot">Aparelhos</span>
        </button>
        {document.fullscreenEnabled && (
          <button type="button" title={cheia ? "Sair da tela cheia" : "Tela cheia"} aria-label={cheia ? "Sair da tela cheia" : "Tela cheia"} onClick={() => void telaCheia()}>
            {cheia ? <Minimize size={17} /> : <Maximize size={17} />}
          </button>
        )}
        {conectado && document.pictureInPictureEnabled && (
          <button type="button" title="Janela flutuante: o vídeo fica por cima das outras janelas" aria-label="Janela flutuante" onClick={flutuante}>
            <PictureInPicture2 size={17} />
          </button>
        )}
        {children}
      </div>
      {/* out of the room's layers (the video would cover it), or inside the full screen when it is on */}
      {config && createPortal(<ConfigAparelhos midia={midia} onClose={() => setConfig(false)} />, document.fullscreenElement ?? document.body)}
    </>
  );
}
