import { useCallback, useEffect, useRef, useState } from "react";

/** The video call between the psychologist and the patient, browser to browser (WebRTC).
 *  The server only introduces them over a WebSocket; video and sound go encrypted from one device to the other.
 *  The psychologist always makes the offer (when both are in the room); the patient answers. Every new offer
 *  is a new connection, which keeps the two sides simple and lets a dropped call come back by itself. */

export type Papel = "psi" | "pac";
export type EstadoChamada =
  | "desligada"     // not in the call
  | "conectando"    // opening the room
  | "sozinho"       // in the room, the other person isn't
  | "ligando"       // both here, the connection is being set up
  | "conectada"     // talking
  | "instavel"      // the connection dropped for a moment, trying again
  | "outra_aba"     // the same person opened the room in another tab or device
  | "negada"        // the room isn't open for this account (another patient, another day)
  | "encerrada";    // the psychologist ended the session

type Msg = { tipo: string; [k: string]: unknown };

export function useChamada(aid: number, papel: Papel, ativo: boolean, local: MediaStream | null) {
  const [estado, setEstado] = useState<EstadoChamada>("desligada");
  const [remoto, setRemoto] = useState<MediaStream | null>(null);
  const [midiaOutro, setMidiaOutro] = useState({ cam: true, mic: true });
  const [transcrevendo, setTranscrevendo] = useState<boolean | null>(null);  // null: no word from the psychologist's room yet  // the patient's screen: the psychologist is transcribing
  const ws = useRef<WebSocket | null>(null);
  const pc = useRef<RTCPeerConnection | null>(null);
  const ice = useRef<RTCIceServer[]>([]);
  const fila = useRef<RTCIceCandidateInit[]>([]);
  const localRef = useRef<MediaStream | null>(local);
  localRef.current = local;

  const enviar = useCallback((m: Msg) => {
    if (ws.current?.readyState === WebSocket.OPEN) ws.current.send(JSON.stringify(m));
  }, []);

  /** Put this side's camera and microphone on the connection (or take them off), without a new offer. */
  const colocarFaixas = useCallback(() => {
    const p = pc.current;
    if (!p) return;
    for (const t of p.getTransceivers()) {
      const tipo = t.receiver.track?.kind;
      const faixa = localRef.current?.getTracks().find((x) => x.kind === tipo) ?? null;
      if (t.sender.track !== faixa) t.sender.replaceTrack(faixa).catch(() => {});
    }
  }, []);

  useEffect(() => { colocarFaixas(); }, [local, colocarFaixas]);

  useEffect(() => {
    if (!ativo) return;
    let vivo = true, tentativas = 0, timer = 0, queda = 0;
    // every offer has a number; answers and candidates carry it, so one meant for an older offer is dropped
    let numero = 0;
    let presente = false;  // the other person's room socket is open

    const fechar = () => {
      window.clearTimeout(queda);
      pc.current?.close();
      pc.current = null;
      fila.current = [];
      setRemoto(null);
    };
    const novaConexao = () => {
      fechar();
      const p = new RTCPeerConnection({ iceServers: ice.current });
      pc.current = p;
      const meu = numero;
      const stream = new MediaStream();
      p.ontrack = (e) => {
        stream.addTrack(e.track);
        setRemoto(new MediaStream(stream.getTracks()));  // a new object, so the video element picks up the new track
      };
      p.onicecandidate = (e) => { if (e.candidate && pc.current === p) enviar({ tipo: "ice", c: e.candidate.toJSON(), n: meu }); };
      p.onconnectionstatechange = () => {
        if (pc.current !== p) return;
        const s = p.connectionState;
        window.clearTimeout(queda);
        if (s === "connected") {
          setEstado("conectada");
          const v = localRef.current?.getVideoTracks()[0], a = localRef.current?.getAudioTracks()[0];
          enviar({ tipo: "midia", cam: !!v?.enabled, mic: !!a?.enabled });
        } else if (s === "disconnected" || s === "failed") {
          setEstado("instavel");
          // a short drop comes back by itself; a long one gets a new connection, if the other person is still there
          queda = window.setTimeout(() => {
            if (pc.current !== p) return;
            if (!presente) { fechar(); setEstado("sozinho"); return; }
            recomecar();
          }, s === "failed" ? 0 : 5000);
        }
      };
      return p;
    };
    const recomecar = () => {
      if (papel === "psi") void oferecer();
      else enviar({ tipo: "reiniciar" });
    };
    const oferecer = async () => {
      numero += 1;
      const p = novaConexao();
      p.addTransceiver("audio", { direction: "sendrecv" });
      p.addTransceiver("video", { direction: "sendrecv" });
      colocarFaixas();
      setEstado("ligando");
      try {
        const o = await p.createOffer();
        if (pc.current !== p) return;
        await p.setLocalDescription(o);
        enviar({ tipo: "oferta", sdp: p.localDescription, n: numero });
      } catch { /* a newer offer replaced this one */ }
    };
    const responder = async (sdp: RTCSessionDescriptionInit, n: number) => {
      numero = n;
      const p = novaConexao();
      try {
        await p.setRemoteDescription(sdp);
        for (const t of p.getTransceivers()) t.direction = "sendrecv";
        colocarFaixas();
        for (const c of fila.current.splice(0)) await p.addIceCandidate(c).catch(() => {});
        const r = await p.createAnswer();
        if (pc.current !== p) return;
        await p.setLocalDescription(r);
        enviar({ tipo: "resposta", sdp: p.localDescription, n });
        setEstado((e) => (e === "conectada" ? e : "ligando"));
      } catch { /* the offer was replaced while this one was being answered */ }
    };
    const aceitar = async (sdp: RTCSessionDescriptionInit, n: number) => {
      const p = pc.current;
      if (!p || n !== numero || p.signalingState !== "have-local-offer") return;  // an answer to an older offer
      try {
        await p.setRemoteDescription(sdp);
        for (const c of fila.current.splice(0)) await p.addIceCandidate(c).catch(() => {});
      } catch { /* the connection was replaced meanwhile */ }
    };
    const candidato = async (c: RTCIceCandidateInit, n: number) => {
      if (n !== numero) return;  // from a connection that no longer exists
      const p = pc.current;
      if (!p || !p.remoteDescription) { fila.current.push(c); return; }
      await p.addIceCandidate(c).catch(() => {});
    };

    const abrir = () => {
      if (!vivo) return;
      setEstado((e) => (e === "conectada" || e === "instavel" ? e : "conectando"));
      const s = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/api/sala/${aid}/ws`);
      ws.current = s;
      s.onmessage = (ev) => {
        let m: Msg;
        try { m = JSON.parse(ev.data); } catch { return; }
        tentativas = 0;
        const n = Number(m.n) || 0;
        if (m.tipo === "estado") {
          ice.current = (m.ice as RTCIceServer[]) ?? [];
          presente = !!m.outro;
          const ligado = pc.current?.connectionState === "connected";
          if (!m.outro) { if (!ligado) setEstado("sozinho"); }
          else if (papel === "psi" && !ligado) void oferecer();
          else if (papel === "pac" && !ligado) setEstado("ligando");
        } else if (m.tipo === "chegou") {
          presente = true;
          if (papel === "psi") void oferecer();  // the patient (re)opened the room: always a fresh connection
        } else if (m.tipo === "saiu") {
          presente = false;
          // the video may keep flowing (only the room's socket blinked); a connection that is not up ends here
          if (pc.current?.connectionState !== "connected") { fechar(); setEstado("sozinho"); }
        } else if (m.tipo === "oferta" && papel === "pac") {
          void responder(m.sdp as RTCSessionDescriptionInit, n);
        } else if (m.tipo === "resposta" && papel === "psi") {
          void aceitar(m.sdp as RTCSessionDescriptionInit, n);
        } else if (m.tipo === "ice") {
          void candidato(m.c as RTCIceCandidateInit, n);
        } else if (m.tipo === "reiniciar" && papel === "psi") {
          // the patient lost the connection; an offer of mine already on its way answers that
          if (pc.current?.signalingState !== "have-local-offer") void oferecer();
        } else if (m.tipo === "midia") {
          setMidiaOutro({ cam: m.cam !== false, mic: m.mic !== false });
        } else if (m.tipo === "transcricao" && papel === "pac") {
          setTranscrevendo(m.ativo === true);
        } else if (m.tipo === "encerrar" && papel === "pac") {
          vivo = false;
          fechar();
          setEstado("encerrada");
          s.close(1000);
        }
      };
      s.onclose = (ev) => {
        if (ws.current !== s) return;
        ws.current = null;
        if (!vivo) return;
        if (ev.code === 4000) { vivo = false; fechar(); setEstado("outra_aba"); return; }
        if (ev.code === 4401 || ev.code === 4403 || ev.code === 4404) { vivo = false; fechar(); setEstado("negada"); return; }
        // the network blinked: the video may keep flowing; the room comes back in a moment
        tentativas++;
        timer = window.setTimeout(abrir, Math.min(10000, 1000 * 2 ** Math.min(tentativas, 3)));
      };
    };
    abrir();

    return () => {
      vivo = false;
      window.clearTimeout(timer);
      const s = ws.current;
      ws.current = null;
      s?.close(1000);
      fechar();
      setEstado("desligada");
      setMidiaOutro({ cam: true, mic: true });
    };
  }, [aid, papel, ativo, enviar, colocarFaixas]);

  /** Tell the other side that the camera or the microphone changed (they see "câmera desligada"). */
  const avisarMidia = useCallback((cam: boolean, mic: boolean) => enviar({ tipo: "midia", cam, mic }), [enviar]);
  const encerrar = useCallback(() => enviar({ tipo: "encerrar" }), [enviar]);
  /** Tell the patient's screen that the session is (or is no longer) being transcribed. */
  const avisarTranscricao = useCallback((ativo: boolean) => enviar({ tipo: "transcricao", ativo }), [enviar]);
  return { estado, remoto, midiaOutro, avisarMidia, encerrar, transcrevendo, avisarTranscricao };
}

/** Camera and microphone, asked once. Turning them off keeps the tracks (only disabled), so the call goes on. */
export function useMidia() {
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [cam, setCam] = useState(true);
  const [mic, setMic] = useState(true);
  const [erro, setErro] = useState<string | null>(null);
  const pedindo = useRef(false);
  const vivo = useRef(true);
  const atual = useRef<MediaStream | null>(null);
  useEffect(() => { vivo.current = true; return () => { vivo.current = false; atual.current?.getTracks().forEach((t) => t.stop()); }; }, []);

  const ligar = useCallback(async (): Promise<MediaStream | null> => {
    if (atual.current) return atual.current;
    if (pedindo.current) return null;
    pedindo.current = true;
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error("sem câmera");
      const s = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: "user" },
        audio: { echoCancellation: true, noiseSuppression: true },
      });
      if (!vivo.current) { s.getTracks().forEach((t) => t.stop()); return null; }
      atual.current = s;
      setStream(s); setErro(null); setCam(true); setMic(true);
      return s;
    } catch {
      if (vivo.current) setErro(window.isSecureContext
        ? "O navegador não liberou a câmera ou o microfone. Toque no cadeado ao lado do endereço e permita."
        : "A câmera só funciona em https. Abra o consultório pelo endereço com https.");
      return null;
    } finally {
      pedindo.current = false;
    }
  }, []);
  const desligar = useCallback(() => {
    atual.current?.getTracks().forEach((t) => t.stop());
    atual.current = null;
    setStream(null);
  }, []);
  const alternarCam = useCallback(() => {
    const v = !cam;
    atual.current?.getVideoTracks().forEach((t) => (t.enabled = v));
    setCam(v);
    return v;
  }, [cam]);
  const alternarMic = useCallback(() => {
    const v = !mic;
    atual.current?.getAudioTracks().forEach((t) => (t.enabled = v));
    setMic(v);
    return v;
  }, [mic]);
  return { stream, cam, mic, erro, ligar, desligar, alternarCam, alternarMic };
}
