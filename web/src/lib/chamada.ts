import { useCallback, useEffect, useMemo, useRef, useState } from "react";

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

/** What the room can tell about a connection that does not come up ("Detalhes da conexão"): how far the two sides got
 *  and which ways each device found (local network, the internet, the relay). */
export interface DiagChamada {
  sala: boolean;          // this side's room socket is open
  outro: boolean;         // the other person's is
  oferta: boolean;        // an offer went (psychologist) or arrived (patient)
  resposta: boolean;      // the answer arrived (psychologist) or went (patient)
  meus: Record<string, number>;   // this device's ways, by type: host, srflx, relay
  deles: Record<string, number>;  // the other device's, as they arrived
  ice: string;            // RTCPeerConnection.iceConnectionState
}
/** A message of the call's text chat. Passed on by the server as it is typed and kept nowhere: it is gone with the page. */
export interface MsgChat { id: number; meu: boolean; texto: string; em: string }
export const MAX_CHAT = 2000;  // app/sala.py MAX_CHAT

const DIAG0: DiagChamada = { sala: false, outro: false, oferta: false, resposta: false, meus: {}, deles: {}, ice: "new" };
const tipoCandidato = (c: string) => / typ (host|srflx|prflx|relay)/.exec(c)?.[1] ?? "?";

// how long a connection may take to come up before the screen says so and the psychologist's side tries a fresh one
const ESPERA_CONEXAO = 15000;
/** The room's socket checked every 10 s; a ping unanswered for 15 s means it is dead and is replaced. Counted from the
 *  ping, not from the last message: a hidden tab's timers may run once a minute, and a slow tick is not a dead socket. */
const PING_A_CADA = 10000, SEM_RESPOSTA_MAX = 15000;
const sala = (aid: number, extra = "") => `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/api/sala/${aid}/ws${extra}`;
const agoraHm = () => new Date().toTimeString().slice(0, 5);

export function useChamada(aid: number, papel: Papel, ativo: boolean, local: MediaStream | null) {
  const [estado, setEstado] = useState<EstadoChamada>("desligada");
  const [remoto, setRemoto] = useState<MediaStream | null>(null);
  const [midiaOutro, setMidiaOutro] = useState({ cam: true, mic: true, tela: false });
  const [qualidade, setQualidade] = useState<"boa" | "fraca" | null>(null);  // from the connection's own numbers, every few seconds
  const minhaMidia = useRef<{ cam: boolean; mic: boolean; tela: boolean } | null>(null);
  const [transcrevendo, setTranscrevendo] = useState<boolean | null>(null);  // null: no word from the psychologist's room yet  // the patient's screen: the psychologist is transcribing
  const [saiuEm, setSaiuEm] = useState<string | null>(null);  // "10:32": the other person left the call on purpose
  // both in the room and the video not coming up: the networks don't let the two devices meet (no relay, a strict Wi-Fi)
  const [demorando, setDemorando] = useState(false);
  const [retransmissao, setRetransmissao] = useState<boolean | null>(null);  // the server gave this call a TURN relay
  const [diag, setDiag] = useState<DiagChamada>(DIAG0);
  const [chat, setChat] = useState<MsgChat[]>([]);  // the whole page's: it outlives a dropped call, never the page
  // the psychologist's room: the patient stopped the transcript of this session (or took the authorization back)
  const [pedidoParar, setPedidoParar] = useState<{ retirada: boolean; n: number } | null>(null);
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
    let vivo = true, tentativas = 0, timer = 0, queda = 0, espera = 0;
    let tentandoDesde = 0;  // when this round of trying to connect began (fresh offers included); 0: not trying
    // every offer has a number; answers and candidates carry it, so one meant for an older offer is dropped
    let numero = 0;
    let presente = false;  // the other person's room socket is open
    let ofertaEm = 0;  // when the psychologist's side last offered: a "reiniciar" right after it is the same request
    let ouvidoEm = 0, checando = 0;  // when the current room socket last spoke; a pending quick check of it
    let envioFraco = false, envioBons = 0;  // what the other side receives from this one is suffering (remote-inbound-rtp)
    let qRuins = 0, qBoas = 0;  // windows in a row of a weak and of a good link, for the badge

    const fechar = () => {
      window.clearTimeout(queda);
      window.clearTimeout(checando); checando = 0;
      window.clearTimeout(espera);
      pc.current?.close();
      pc.current = null;
      fila.current = [];
      setRemoto(null);
    };
    const sozinho = () => { fechar(); setEstado("sozinho"); setDemorando(false); tentandoDesde = 0; };
    /** A connection that does not come up in a while (ICE may never even fail: no route at all) is said on the screen,
     *  and the psychologist's side makes a fresh offer: a network that changed may let the next one through. */
    const vigiar = (p: RTCPeerConnection) => {
      window.clearTimeout(espera);
      tentandoDesde ||= Date.now();
      // the psychologist's side offers again now and then; the patient's counts from the first offer, which those reset
      const em = papel === "psi" ? ESPERA_CONEXAO : Math.max(1000, tentandoDesde + ESPERA_CONEXAO - Date.now());
      espera = window.setTimeout(() => {
        if (pc.current !== p || p.connectionState === "connected") return;
        setDemorando(true);
        setEstado((e) => (e === "conectada" ? "ligando" : e));  // a fresh connection over a call that was up: no black picture without a word
        // a relay can take a while: the fresh offer only after as long again
        if (papel === "psi") espera = window.setTimeout(() => { if (pc.current === p && p.connectionState !== "connected" && presente) void oferecer(); }, ESPERA_CONEXAO);
      }, em);
    };
    const novaConexao = () => {
      fechar();
      const p = new RTCPeerConnection({ iceServers: ice.current });
      pc.current = p;
      setDiag((d) => ({ ...d, oferta: false, resposta: false, meus: {}, deles: {}, ice: "new" }));
      p.oniceconnectionstatechange = () => { if (pc.current === p) setDiag((d) => ({ ...d, ice: p.iceConnectionState })); };
      const stream = new MediaStream();
      p.ontrack = (e) => {
        stream.addTrack(e.track);
        setRemoto(new MediaStream(stream.getTracks()));  // a new object, so the video element picks up the new track
      };
      p.onicecandidate = (e) => {
        if (!e.candidate || pc.current !== p) return;
        const t = tipoCandidato(e.candidate.candidate);
        setDiag((d) => ({ ...d, meus: { ...d.meus, [t]: (d.meus[t] ?? 0) + 1 } }));
        enviar({ tipo: "ice", c: e.candidate.toJSON(), n: numero });  // the current offer: an ICE restart keeps this connection
      };
      p.onconnectionstatechange = () => {
        if (pc.current !== p) return;
        const s = p.connectionState;
        window.clearTimeout(queda);
        if (s === "connected") {
          window.clearTimeout(espera);
          tentandoDesde = 0;
          setDemorando(false);
          setEstado("conectada");
          ajustarEnvio(p, envioFraco, !!minhaMidia.current?.tela);
          const v = localRef.current?.getVideoTracks()[0], a = localRef.current?.getAudioTracks()[0];
          enviar({ tipo: "midia", ...(minhaMidia.current ?? { cam: !!v?.enabled, mic: !!a?.enabled, tela: false }) });
        } else if (s === "disconnected" || s === "failed") {
          setEstado("instavel");
          checarSocket();  // the network that dropped the media probably took the room's socket with it
          // ICE comes back by itself from drops of up to ~15 s (Chrome calls it failed after that): wait for it,
          // then new network paths on this same connection (ICE restart), not a new one
          queda = window.setTimeout(() => {
            if (pc.current !== p) return;
            if (!presente) { sozinho(); return; }
            recomecar();
          }, s === "failed" ? 0 : 10000);
        }
      };
      return p;
    };
    const recomecar = () => {
      if (papel === "psi") void reiniciarIce();
      else enviar({ tipo: "reiniciar" });
    };
    /** New network paths for the connection that exists (keeps tracks, stream, encryption): an ICE restart. */
    const reiniciarIce = async () => {
      const p = pc.current;
      if (!p || p.signalingState !== "stable" || !p.remoteDescription) { void oferecer(); return; }
      numero += 1;
      ofertaEm = Date.now();
      const meu = numero;
      try {
        const o = await p.createOffer({ iceRestart: true });
        if (pc.current !== p || numero !== meu) return;
        await p.setLocalDescription(o);
        enviar({ tipo: "oferta", sdp: p.localDescription, n: numero, reinicio: true });
        vigiar(p);
      } catch { void oferecer(); }
    };
    /** A quick check of the room's socket: no word back in 3 s and it is replaced now. */
    const checarSocket = () => {
      const s = ws.current;
      if (!s || s.readyState !== WebSocket.OPEN || checando) return;
      const desde = Date.now();
      s.send(JSON.stringify({ tipo: "ping" }));
      checando = window.setTimeout(() => { checando = 0; if (ws.current === s && ouvidoEm < desde) trocarSocket(s); }, 3000);
    };
    const oferecer = async () => {
      numero += 1;
      ofertaEm = Date.now();
      const p = novaConexao();
      const ta = p.addTransceiver("audio", { direction: "sendrecv" });
      // audio redundancy (RED) first: each packet carries the one before, so lost packets cost far less of the voice
      // (concealed audio at 10% loss: 7% without, 0.6% with; it costs about one more voice's worth of bits)
      const cs = RTCRtpReceiver.getCapabilities?.("audio")?.codecs ?? [];
      const red = cs.filter((c) => /\/red$/i.test(c.mimeType));
      if (red.length && "setCodecPreferences" in ta) try { ta.setCodecPreferences([...red, ...cs.filter((c) => !/\/red$/i.test(c.mimeType))]); } catch { /* an older browser: Opus with its own FEC */ }
      p.addTransceiver("video", { direction: "sendrecv" });
      colocarFaixas();
      setEstado("ligando");
      try {
        const o = await p.createOffer();
        if (pc.current !== p) return;
        await p.setLocalDescription(o);
        enviar({ tipo: "oferta", sdp: p.localDescription, n: numero });
        setDiag((d) => ({ ...d, oferta: true }));
        vigiar(p);
      } catch { /* a newer offer replaced this one */ }
    };
    const responder = async (sdp: RTCSessionDescriptionInit, n: number, reinicio = false) => {
      const atual = pc.current;
      if (reinicio && atual && atual.signalingState === "stable" && atual.remoteDescription) {  // an ICE restart: the same connection, new paths
        numero = n;
        try {
          await atual.setRemoteDescription(sdp);
          for (const c of fila.current.splice(0)) await atual.addIceCandidate(c).catch(() => {});
          const r = await atual.createAnswer();
          if (pc.current !== atual) return;
          await atual.setLocalDescription(r);
          enviar({ tipo: "resposta", sdp: atual.localDescription, n });
          vigiar(atual);
        } catch { enviar({ tipo: "reiniciar" }); }
        return;
      }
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
        setDiag((d) => ({ ...d, oferta: true, resposta: true }));
        setEstado((e) => (e === "conectada" ? e : "ligando"));
        vigiar(p);
      } catch { /* the offer was replaced while this one was being answered */ }
    };
    const aceitar = async (sdp: RTCSessionDescriptionInit, n: number) => {
      const p = pc.current;
      if (!p || n !== numero || p.signalingState !== "have-local-offer") return;  // an answer to an older offer
      try {
        await p.setRemoteDescription(sdp);
        setDiag((d) => ({ ...d, resposta: true }));
        for (const c of fila.current.splice(0)) await p.addIceCandidate(c).catch(() => {});
      } catch { /* the connection was replaced meanwhile */ }
    };
    const candidato = async (c: RTCIceCandidateInit, n: number) => {
      if (n !== numero) return;  // from a connection that no longer exists
      const t = tipoCandidato(c.candidate ?? "");
      setDiag((d) => ({ ...d, deles: { ...d.deles, [t]: (d.deles[t] ?? 0) + 1 } }));
      const p = pc.current;
      if (!p || !p.remoteDescription) { fila.current.push(c); return; }
      await p.addIceCandidate(c).catch(() => {});
    };

    const abrir = () => {
      if (!vivo) return;
      setEstado((e) => (e === "conectada" || e === "instavel" ? e : "conectando"));
      const s = new WebSocket(sala(aid));
      ws.current = s;
      s.onopen = () => { if (ws.current === s) setDiag((d) => ({ ...d, sala: true })); };
      // a socket can die without a word (the phone changed networks, Wi-Fi came back): the server answers each ping,
      // and a socket silent for too long is replaced at once, not when the next message happens to fail
      let esperando = 0;  // when the ping still unanswered went (0: none)
      const batimento = window.setInterval(() => {
        if (ws.current !== s) { window.clearInterval(batimento); return; }
        if (s.readyState !== WebSocket.OPEN) return;
        if (esperando && Date.now() - esperando > SEM_RESPOSTA_MAX) { window.clearInterval(batimento); trocarSocket(s); return; }
        if (!esperando) { esperando = Date.now(); s.send(JSON.stringify({ tipo: "ping" })); }
      }, PING_A_CADA);
      s.onmessage = (ev) => {
        esperando = 0;  // anything that arrives says the socket is alive
        if (ws.current === s) ouvidoEm = Date.now();
        let m: Msg;
        try { m = JSON.parse(ev.data); } catch { return; }
        tentativas = 0;
        if (m.tipo === "pong") return;
        const n = Number(m.n) || 0;
        if (m.tipo === "estado") {
          ice.current = (m.ice as RTCIceServer[]) ?? [];
          setRetransmissao(m.retransmissao === true);
          presente = !!m.outro;
          setDiag((d) => ({ ...d, outro: presente }));
          if (m.outro) setSaiuEm(null);
          const ligado = pc.current?.connectionState === "connected";
          if (!m.outro) { if (!ligado) sozinho(); }
          else if (papel === "psi" && !ligado) void oferecer();
          else if (papel === "pac" && !ligado) {
            setEstado("ligando");
            // back in a room where the psychologist already is, with no video: ask for an offer (the psychologist's
            // side keeps a video that still flows when only the patient's socket blinked)
            enviar({ tipo: "reiniciar" });
          }
        } else if (m.tipo === "chegou") {
          presente = true;
          setDiag((d) => ({ ...d, outro: true }));
          setSaiuEm(null);
          // the patient (re)opened the room: a fresh connection, unless the video is still flowing (only the patient's
          // socket blinked); a patient page that lost its video asks with "reiniciar"
          if (papel === "psi" && pc.current?.connectionState !== "connected") void oferecer();
        } else if (m.tipo === "saiu") {
          presente = false;
          setDiag((d) => ({ ...d, outro: false }));
          // the video may keep flowing (only the room's socket blinked); a connection that is not up ends here
          if (pc.current?.connectionState !== "connected") sozinho();
        } else if (m.tipo === "tchau") {
          // left on purpose (Sair, closed or reloaded the page): no frozen picture while waiting for the connection to time out
          presente = false;
          setDiag((d) => ({ ...d, outro: false }));
          sozinho();
          setSaiuEm(agoraHm());
        } else if (m.tipo === "oferta" && papel === "pac") {
          void responder(m.sdp as RTCSessionDescriptionInit, n, m.reinicio === true);
        } else if (m.tipo === "resposta" && papel === "psi") {
          void aceitar(m.sdp as RTCSessionDescriptionInit, n);
        } else if (m.tipo === "ice") {
          void candidato(m.c as RTCIceCandidateInit, n);
        } else if (m.tipo === "reiniciar" && papel === "psi") {
          // the patient lost the connection; an offer of mine already on its way answers that
          if (pc.current?.signalingState !== "have-local-offer" && Date.now() - ofertaEm > 3000) void reiniciarIce();
        } else if (m.tipo === "chat" && typeof m.texto === "string") {
          const texto = m.texto.slice(0, MAX_CHAT);
          setChat((c) => [...c, { id: c.length + 1, meu: false, texto, em: agoraHm() }]);
        } else if (m.tipo === "midia") {
          setMidiaOutro({ cam: m.cam !== false, mic: m.mic !== false, tela: m.tela === true });
        } else if (m.tipo === "transcricao" && papel === "pac") {
          setTranscrevendo(m.ativo === true);
        } else if (m.tipo === "transcricao" && papel === "psi" && (m.pedido || m.retirada)) {
          setPedidoParar((x) => ({ retirada: m.retirada === true, n: (x?.n ?? 0) + 1 }));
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
        setDiag((d) => ({ ...d, sala: false }));
        if (!vivo) return;
        if (ev.code === 4000) { vivo = false; fechar(); setEstado("outra_aba"); return; }
        if (ev.code === 4401 || ev.code === 4403 || ev.code === 4404) { vivo = false; fechar(); setEstado("negada"); return; }
        // the network blinked: the video may keep flowing; the room comes back in a moment
        tentativas++;
        timer = window.setTimeout(abrir, Math.min(10000, 1000 * 2 ** Math.min(tentativas, 3)));
      };
    };
    /** A socket that stopped answering: let it go and open a new one now (the video may keep flowing meanwhile). */
    const trocarSocket = (s: WebSocket) => {
      if (ws.current !== s) return;
      ws.current = null;
      setDiag((d) => ({ ...d, sala: false }));
      try { s.close(); } catch { /* already gone */ }
      window.clearTimeout(timer);
      abrir();
    };
    // the network is back: a socket waiting for its next try opens now; an open one is checked
    const voltouRede = () => {
      if (!vivo) return;
      if (ws.current?.readyState === WebSocket.OPEN) checarSocket();
      else if (!ws.current) { window.clearTimeout(timer); tentativas = 0; abrir(); }
    };
    window.addEventListener("online", voltouRede);
    abrir();
    // closing or reloading the page is leaving too: the other side hears it now, not when the video times out
    const tchau = () => { if (ws.current?.readyState === WebSocket.OPEN) ws.current.send(JSON.stringify({ tipo: "tchau" })); };
    window.addEventListener("pagehide", tchau);

    // a weak connection (packets lost, a long round trip) shows before it drops: like Meet's signal bars
    let antes = { perdidos: 0, recebidos: 0, conexao: null as RTCPeerConnection | null };
    const medir = window.setInterval(async () => {
      const p = pc.current;
      if (!p || p.connectionState !== "connected") { setQualidade(null); return; }
      try {
        let rtt = 0, perdidos = 0, recebidos = 0, perdaEnvio = 0, saida = Infinity;
        (await p.getStats()).forEach((r) => {
          if (r.type === "remote-inbound-rtp" && r.kind === "video" && typeof r.fractionLost === "number") perdaEnvio = r.fractionLost;
          if (r.type === "candidate-pair" && r.state === "succeeded" && r.nominated) {
            if (r.currentRoundTripTime) rtt = r.currentRoundTripTime;
            if (typeof r.availableOutgoingBitrate === "number") saida = r.availableOutgoingBitrate;  // this side's upload, as the call measures it
          }
          if (r.type === "inbound-rtp") { perdidos += r.packetsLost ?? 0; recebidos += r.packetsReceived ?? 0; }
        });
        if (antes.conexao !== p) { antes = { perdidos, recebidos, conexao: p }; qRuins = qBoas = 0; }  // a new connection counts from zero
        const dp = Math.max(0, perdidos - antes.perdidos), dr = Math.max(0, recebidos - antes.recebidos);
        antes = { perdidos, recebidos, conexao: p };
        const perda = dp + dr > 0 ? dp / (dp + dr) : 0;
        // the badge: on after two weak windows (8 s), off after three good ones; a weak link is said once, not every 4 s
        // (it flapped 9 to 20 times in 90 s). A choked upload counts too: on 4G it freezes the other side's picture
        // with little loss or delay to show for it
        const ruimQ = rtt > 0.6 || perda > 0.08 || saida < 150_000, boaQ = rtt < 0.4 && perda < 0.04 && saida >= 200_000;
        qRuins = ruimQ ? qRuins + 1 : 0;
        qBoas = boaQ ? qBoas + 1 : 0;
        setQualidade((q) => (qRuins >= 2 ? "fraca" : q === "fraca" && qBoas < 3 ? "fraca" : "boa"));
        // what this side sends: down at once when the other side loses it and the upload has little room (random loss
        // with bandwidth to spare keeps the picture), back up only after ~12 s of good link
        const ruim = rtt > 0.6 || saida < 200_000 || (perdaEnvio >= 0.05 && saida < 2 * VIDEO_MAX);  // the estimate starts near 300k: not below it
        envioBons = ruim ? 0 : envioBons + 1;
        if (ruim !== envioFraco && (ruim || envioBons >= 3)) { envioFraco = ruim; ajustarEnvio(p, envioFraco, !!minhaMidia.current?.tela); }
      } catch { /* the connection closed meanwhile */ }
    }, 4000);

    return () => {
      vivo = false;
      window.clearInterval(medir);
      window.removeEventListener("pagehide", tchau);
      window.removeEventListener("online", voltouRede);
      setQualidade(null);
      window.clearTimeout(timer);
      tchau();  // leaving the call on purpose
      const s = ws.current;
      ws.current = null;
      s?.close(1000);
      fechar();
      setEstado((e) => (e === "encerrada" ? e : "desligada"));  // the end stays the end: the patient's page must not offer the room again
      setMidiaOutro({ cam: true, mic: true, tela: false });
      setSaiuEm(null);
      setDemorando(false);
      setDiag(DIAG0);
    };
  }, [aid, papel, ativo, enviar, colocarFaixas]);

  /** Tell the other side that the camera or the microphone changed (they see "câmera desligada"). */
  const avisarMidia = useCallback((cam: boolean, mic: boolean, tela = false) => {
    const antes = minhaMidia.current?.tela;
    minhaMidia.current = { cam, mic, tela };
    enviar({ tipo: "midia", cam, mic, tela });
    if (antes !== tela && pc.current?.connectionState === "connected") ajustarEnvio(pc.current, false, tela);  // a screen needs more room
  }, [enviar]);
  const encerrar = useCallback(() => enviar({ tipo: "encerrar" }), [enviar]);
  /** A chat message: it goes only while the other person is in the room (the server keeps nothing to hand over later). */
  const enviarChat = useCallback((t: string): boolean => {
    const texto = t.trim().slice(0, MAX_CHAT);
    if (!texto || ws.current?.readyState !== WebSocket.OPEN) return false;
    enviar({ tipo: "chat", texto });
    setChat((c) => [...c, { id: c.length + 1, meu: true, texto, em: agoraHm() }]);
    return true;
  }, [enviar]);
  /** Tell the patient's screen that the session is (or is no longer) being transcribed. */
  const avisarTranscricao = useCallback((ativo: boolean) => enviar({ tipo: "transcricao", ativo }), [enviar]);
  /** The patient's own "stop": this session only (the server pauses it), or the authorization taken back for good. */
  const pararTranscricao = useCallback((retirada: boolean) => {
    enviar({ tipo: "transcricao", ativo: false, pedido: !retirada, retirada });
    setTranscrevendo(false);
  }, [enviar]);
  return { estado, remoto, midiaOutro, qualidade, avisarMidia, encerrar, transcrevendo, avisarTranscricao, pararTranscricao, saiuEm, pedidoParar, demorando, retransmissao, diag, chat, enviarChat };
}

/** The room's page before the psychologist joins the call: whether the patient is in the room, the moment it changes.
 *  The server tells this page without counting it as the psychologist being there. null: not known (yet). */
export function usePresenca(aid: number, ativo: boolean) {
  const [presente, setPresente] = useState<boolean | null>(null);
  useEffect(() => {
    setPresente(null);
    if (!ativo) return;
    let vivo = true, timer = 0, tentativas = 0, s: WebSocket | null = null;
    const abrir = () => {
      if (!vivo) return;
      s = new WebSocket(sala(aid, "?vigiar=1"));
      s.onmessage = (ev) => {
        let m: Msg;
        try { m = JSON.parse(ev.data); } catch { return; }
        tentativas = 0;
        if (m.tipo === "estado") setPresente(!!m.outro);
        else if (m.tipo === "chegou") setPresente(true);
        else if (m.tipo === "saiu") setPresente(false);
      };
      s.onclose = (ev) => {
        if (!vivo || ev.code >= 4000) return;  // refused: the page's own refresh still tells
        setPresente(null);
        tentativas++;
        timer = window.setTimeout(abrir, Math.min(30000, 1000 * 2 ** Math.min(tentativas, 5)));
      };
    };
    abrir();
    return () => { vivo = false; window.clearTimeout(timer); s?.close(1000); };
  }, [aid, ativo]);
  return presente;
}

/* ---------------------------------------------------------------- camera, microphone and speaker */
export type TipoErroMidia = "bloqueado" | "sistema" | "ocupado" | "ausente" | "inseguro" | "sem_suporte" | "outro";
export interface ErroMidia { tipo: TipoErroMidia; texto: string }
export interface Aparelho { id: string; nome: string }
export interface Aparelhos { mic: Aparelho[]; cam: Aparelho[]; alto: Aparelho[] }
type Escolhidos = { mic?: string; cam?: string; alto?: string; ruido?: boolean; portao?: boolean; limite?: number };

const PREF = "navid:aparelhos";
const lerPref = (): Escolhidos => { try { return JSON.parse(localStorage.getItem(PREF) || "{}") as Escolhidos; } catch { return {}; } };
const gravarPref = (e: Escolhidos) => { try { localStorage.setItem(PREF, JSON.stringify(e)); } catch { /* private window: the choice lasts this visit */ } };

const MOVEL = typeof navigator !== "undefined" && /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
/** The browser's own noise suppression, unless the noise reduction with AI runs (useMidia): the two together swallowed
 *  soft words and cut their ends (measured). Mono: a voice. */
let nsDoNavegador = true;
const audioPedido = (): MediaTrackConstraints => ({ echoCancellation: true, noiseSuppression: nsDoNavegador, autoGainControl: true, channelCount: 1 });
// a face in a one-to-one session: 540p (360p on a phone) at 24 fps is plenty, and leaves the voice room on a weak link
const VIDEO: MediaTrackConstraints = MOVEL ? { width: { ideal: 640 }, height: { ideal: 360 }, frameRate: { ideal: 24, max: 24 } }
  : { width: { ideal: 960 }, height: { ideal: 540 }, frameRate: { ideal: 24, max: 24 } };
/** The video's ceiling (bits per second): what keeps the call light and the voice ahead when the network tightens
 *  (an uncapped 720p took 1.6–2.5 Mbps and lost 13% of the voice under a 700 kbps squeeze; capped, 0.4%). A weak
 *  connection halves the picture and the frame rate; a shared screen gets more, for text. */
const VIDEO_MAX = MOVEL ? 500_000 : 800_000, VIDEO_FRACO = 250_000, TELA_MAX = 1_200_000;
/** What this side sends: the video under its ceiling (lower on a weak link, higher for a shared screen), keeping its frame
 *  rate and giving up resolution when squeezed; the voice ahead of the picture. Applied once connected and when that changes. */
function ajustarEnvio(p: RTCPeerConnection, fraco: boolean, tela: boolean) {
  for (const t of p.getTransceivers()) {
    const kind = t.receiver.track?.kind;
    const pr = t.sender.getParameters() as RTCRtpSendParameters & { degradationPreference?: string };
    if (!pr.encodings?.length) continue;
    if (kind === "video") {
      Object.assign(pr.encodings[0], tela ? { maxBitrate: TELA_MAX, maxFramerate: 15, scaleResolutionDownBy: 1 }
        : fraco ? { maxBitrate: VIDEO_FRACO, maxFramerate: 15, scaleResolutionDownBy: 2 } : { maxBitrate: VIDEO_MAX, maxFramerate: 24, scaleResolutionDownBy: 1 });
      pr.degradationPreference = tela ? "maintain-resolution" : "maintain-framerate";
    } else if (kind === "audio") Object.assign(pr.encodings[0], { priority: "high", networkPriority: "high" });
    void t.sender.setParameters(pr).catch(() => { /* renegotiating: the next change applies it */ });
  }
}
const pedir = (tipo: "audio" | "video", id?: string, exato = true): MediaTrackConstraints => {
  const base = tipo === "audio" ? audioPedido() : VIDEO;
  if (id) return { ...base, deviceId: exato ? { exact: id } : { ideal: id } };
  return tipo === "video" ? { ...base, facingMode: "user" } : base;
};

// the microphone's noise reduction with AI and its gate (lib/ruido.ts) need an AudioWorklet; without one, the browser's own stays
export const suportaRuido = typeof window !== "undefined" && typeof window.AudioWorkletNode !== "undefined" && typeof WebAssembly !== "undefined";
export const LIMITE_PADRAO = -50, LIMITE_MIN = -80, LIMITE_MAX = -10;  // the gate's limit, in dB (portao.worklet.js)
export const suportaAlto = typeof HTMLMediaElement !== "undefined" && "setSinkId" in HTMLMediaElement.prototype;
export const suportaTela = typeof navigator !== "undefined" && !!navigator.mediaDevices?.getDisplayMedia && !/Android|iPhone|iPad|iPod/i.test(navigator.userAgent);

/** Where this browser keeps a site's permissions: the iPhone's "aA" menu, the icon beside the address on Android's
 *  Chrome, the padlock on a computer. */
function ondePermitir(): string {
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/i.test(ua)) return "Toque em aA, ao lado do endereço, depois em Ajustes do site";
  if (/Android/i.test(ua)) return "Toque no ícone ao lado do endereço (o cadeado ou os ajustes), depois em Permissões";
  return "Clique no cadeado ao lado do endereço";
}

/** What went wrong with the camera or the microphone, in words that say what to do. Every browser names the same
 *  failures alike: refused (by the site's permission or by the computer's system), busy (another program or tab
 *  holds it: Meet, Zoom, Teams), missing (no camera on this computer). */
export function classificar(e: unknown, tipo: "audio" | "video"): ErroMidia {
  const nome = (e as DOMException)?.name ?? "", msg = String((e as Error)?.message ?? "");
  const cam = tipo === "video";
  const coisa = cam ? "a câmera" : "o microfone", Coisa = cam ? "A câmera" : "O microfone";
  if (!window.isSecureContext) return { tipo: "inseguro", texto: "A câmera e o microfone só funcionam com https. Abra a clínica pelo endereço com https." };
  if (nome === "NotAllowedError" || nome === "PermissionDeniedError" || nome === "SecurityError") {
    if (/system|sistema/i.test(msg)) return { tipo: "sistema", texto: `O computador está bloqueando ${coisa} para o navegador. No Windows: Configurações, Privacidade e segurança, ${cam ? "Câmera" : "Microfone"}, e permita para os aplicativos e para o navegador. No Mac: Ajustes do Sistema, Privacidade e Segurança, ${cam ? "Câmera" : "Microfone"}.` };
    return { tipo: "bloqueado", texto: `O navegador bloqueou ${coisa}. ${ondePermitir()}, permita ${coisa} e toque em Tentar de novo.` };
  }
  if (nome === "NotReadableError" || nome === "TrackStartError" || nome === "AbortError")
    return { tipo: "ocupado", texto: `${Coisa} está ${cam ? "ocupada" : "ocupado"} por outro programa ou aba (Google Meet, Zoom, Teams, WhatsApp). Feche o outro e toque em Tentar de novo.` };
  if (nome === "NotFoundError" || nome === "DevicesNotFoundError" || nome === "OverconstrainedError")
    return { tipo: "ausente", texto: cam ? "Nenhuma câmera encontrada neste aparelho. Dá para conversar só com o microfone." : "Nenhum microfone encontrado. Conecte um fone com microfone e toque em Tentar de novo." };
  return { tipo: "outro", texto: `Não deu para abrir ${coisa}${nome ? ` (${nome})` : ""}. Toque em Tentar de novo.` };
}

/** The words to show: one sentence when the camera and the microphone failed the same way. */
export function avisosMidia(e: { mic?: ErroMidia; cam?: ErroMidia }): string[] {
  if (e.mic && e.cam && e.mic.tipo === e.cam.tipo) {
    const t = e.mic.tipo;
    if (t === "bloqueado") return [`O navegador bloqueou a câmera e o microfone. ${ondePermitir()}, permita os dois e toque em Tentar de novo.`];
    if (t === "sistema") return ["O computador está bloqueando a câmera e o microfone para o navegador. No Windows: Configurações, Privacidade e segurança, Câmera e depois Microfone, e permita para os aplicativos e para o navegador. No Mac: Ajustes do Sistema, Privacidade e Segurança."];
    if (t === "ocupado") return ["A câmera e o microfone estão ocupados por outro programa ou aba (Google Meet, Zoom, Teams, WhatsApp). Feche o outro e toque em Tentar de novo."];
    if (t === "ausente") return ["Nenhuma câmera e nenhum microfone encontrados neste aparelho. Conecte um fone com microfone e toque em Tentar de novo."];
    return [e.mic.texto];  // https, an old browser: the same sentence for both
  }
  return [e.mic?.texto, e.cam?.texto].filter((x): x is string => !!x);
}

/** One device: the one chosen before, or the default when it is gone or busy. */
async function abrir(tipo: "audio" | "video", id?: string): Promise<MediaStreamTrack> {
  try {
    return falar((await navigator.mediaDevices.getUserMedia({ [tipo]: pedir(tipo, id) })).getTracks()[0]);
  } catch (e) {
    const n = (e as DOMException)?.name;
    if (id && (n === "OverconstrainedError" || n === "NotFoundError" || n === "NotReadableError"))
      return falar((await navigator.mediaDevices.getUserMedia({ [tipo]: pedir(tipo) })).getTracks()[0]);
    throw e;
  }
}
/** A microphone is a voice: the encoder is told so. */
const falar = (t: MediaStreamTrack) => { if (t?.kind === "audio" && "contentHint" in t) t.contentHint = "speech"; return t; };

/** The camera, the microphone and the speaker of this side of the call, as Meet does it: one permission prompt when
 *  both work, and each one on its own when one fails, so a busy or missing camera never takes the microphone with it.
 *  The microphone mutes by switching its track off (it comes back at once); the camera stops (its light goes off) and
 *  opens again. Devices are chosen from a list, remembered on this browser, and followed when unplugged. A shared
 *  screen goes in place of the camera. `stream` is what the call sends: a new object whenever a track changes. */
export function useMidia(ativo = true) {
  const [audio, setAudio] = useState<MediaStreamTrack | null>(null);
  const [video, setVideo] = useState<MediaStreamTrack | null>(null);
  const [tela, setTela] = useState<MediaStreamTrack | null>(null);
  const [mic, setMic] = useState(true);
  const [cam, setCam] = useState(true);
  const [erros, setErros] = useState<{ mic?: ErroMidia; cam?: ErroMidia }>({});
  const [aparelhos, setAparelhos] = useState<Aparelhos>({ mic: [], cam: [], alto: [] });
  const [escolhidos, setEscolhidos] = useState<Escolhidos>(lerPref);
  const [pediu, setPediu] = useState(false);  // asked at least once: the page says what failed only after that
  // noise reduction with AI, off unless turned on on this browser (the browser's own suppression keeps soft words better
  // and costs nothing; this one is for a noisy room); `limpa` is the cleaned microphone once it is running
  const [ruido, setRuido] = useState(() => lerPref().ruido === true);
  // the gate (Discord's input sensitivity): off unless turned on, a soft voice must not be cut in a session
  const [portao, setPortao] = useState(() => lerPref().portao === true);
  const [limite, setLimite] = useState(() => lerPref().limite ?? LIMITE_PADRAO);
  const limiteRef = useRef(limite);
  limiteRef.current = limite;
  const limpeza = useRef<import("./ruido").Limpeza | null>(null);
  const ouvintes = useRef(new Set<(n: import("./ruido").NivelPortao) => void>());
  const [ouvindo, setOuvindo] = useState(0);  // meters of the gate open (the devices panel): its level is needed before the call
  const [limpa, setLimpa] = useState<MediaStreamTrack | null>(null);
  const [falhou, setFalhou] = useState(false);  // the cleaning never passed sound on with this microphone: the plain one goes
  const pedindo = useRef(false);
  const vivo = useRef(true);
  const faixas = useRef<{ audio: MediaStreamTrack | null; video: MediaStreamTrack | null; tela: MediaStreamTrack | null }>({ audio: null, video: null, tela: null });
  faixas.current = { audio, video, tela };
  const micRef = useRef(mic);
  micRef.current = mic;

  const listar = useCallback(async () => {
    if (!navigator.mediaDevices?.enumerateDevices) return;
    try {
      const ds = await navigator.mediaDevices.enumerateDevices();
      const de = (k: MediaDeviceKind, padrao: string) => ds.filter((d) => d.kind === k && d.deviceId)
        .map((d, i) => ({ id: d.deviceId, nome: d.label || `${padrao} ${i + 1}` }));
      if (vivo.current) setAparelhos({ mic: de("audioinput", "Microfone"), cam: de("videoinput", "Câmera"), alto: de("audiooutput", "Alto-falante") });
    } catch { /* the list stays as it was */ }
  }, []);

  useEffect(() => {
    vivo.current = true;
    const md = navigator.mediaDevices;
    md?.addEventListener?.("devicechange", listar);
    return () => {
      vivo.current = false;
      md?.removeEventListener?.("devicechange", listar);
      const f = faixas.current;
      [f.audio, f.video, f.tela].forEach((t) => t?.stop());
    };
  }, [listar]);

  // a device unplugged (or taken by the system): the default one takes its place, or the page says what happened
  const seguir = useCallback((t: MediaStreamTrack, tipo: "audio" | "video") => {
    t.addEventListener("ended", async () => {
      if (!vivo.current || faixas.current[tipo] !== t) return;
      try {
        const novo = await abrir(tipo);
        if (!vivo.current) { novo.stop(); return; }
        if (tipo === "audio") { novo.enabled = micRef.current; setAudio(novo); } else setVideo(novo);
        seguir(novo, tipo);
        void listar();
      } catch (e) {
        if (tipo === "audio") setAudio(null); else setVideo(null);
        setErros((x) => ({ ...x, [tipo === "audio" ? "mic" : "cam"]: classificar(e, tipo) }));
      }
    });
  }, [listar]);

  /** Opens what is missing. `querCam: false` keeps the camera off (joining with the camera off). */
  const ligar = useCallback(async (querCam = true): Promise<MediaStream | null> => {
    if (pedindo.current) return null;
    pedindo.current = true;
    setPediu(true);
    try {
      const novos: { mic?: ErroMidia; cam?: ErroMidia } = {};
      if (!navigator.mediaDevices?.getUserMedia) {
        const e = window.isSecureContext ? { tipo: "sem_suporte" as const, texto: "Este navegador não abre câmera nem microfone. Use o Chrome, o Edge, o Firefox ou o Safari atualizados." }
          : { tipo: "inseguro" as const, texto: "A câmera e o microfone só funcionam com https. Abra a clínica pelo endereço com https." };
        setErros({ mic: e, cam: e });
        return null;
      }
      const pref = lerPref();
      let a = faixas.current.audio, v = faixas.current.video;
      const precisaV = querCam && !v;
      if (!a && precisaV) {
        try {  // both at once: one permission prompt
          const s = await navigator.mediaDevices.getUserMedia({ audio: pedir("audio", pref.mic, false), video: pedir("video", pref.cam, false) });
          a = s.getAudioTracks()[0] ? falar(s.getAudioTracks()[0]) : null;
          v = s.getVideoTracks()[0] ?? null;
        } catch { /* each one on its own below: keep what works, say what failed */ }
      }
      if (!a) { try { a = await abrir("audio", pref.mic); } catch (e) { novos.mic = classificar(e, "audio"); } }
      if (querCam && !v) { try { v = await abrir("video", pref.cam); } catch (e) { novos.cam = classificar(e, "video"); } }
      if (!vivo.current) { a?.stop(); v?.stop(); return null; }
      if (a && a !== faixas.current.audio) { a.enabled = micRef.current; seguir(a, "audio"); setAudio(a); }
      if (v && v !== faixas.current.video) { seguir(v, "video"); setVideo(v); }
      setCam(!!v && querCam);
      setErros(novos);
      void listar();  // the names show only after the permission
      const t = [a, v].filter((x): x is MediaStreamTrack => !!x);
      return t.length ? new MediaStream(t) : null;
    } finally {
      pedindo.current = false;
    }
  }, [listar, seguir]);

  const desligar = useCallback(() => {
    const f = faixas.current;
    [f.audio, f.video, f.tela].forEach((t) => t?.stop());
    setAudio(null); setVideo(null); setTela(null);
  }, []);

  const alternarMic = useCallback(() => {
    const v = !micRef.current;
    if (faixas.current.audio) faixas.current.audio.enabled = v;
    setMic(v);
    return v;
  }, []);

  /** The camera off stops it (the light goes off); on opens it again. Returns whether it is on. */
  const alternarCam = useCallback(async (): Promise<boolean> => {
    const v = faixas.current.video;
    if (v) { v.stop(); setVideo(null); setCam(false); return false; }
    try {
      const t = await abrir("video", lerPref().cam);
      if (!vivo.current) { t.stop(); return false; }
      seguir(t, "video");
      setVideo(t); setCam(true);
      setErros((x) => ({ ...x, cam: undefined }));
      void listar();
      return true;
    } catch (e) {
      setErros((x) => ({ ...x, cam: classificar(e, "video") }));
      return false;
    }
  }, [listar, seguir]);

  /** Another microphone, camera or speaker, chosen from the list; remembered on this browser. */
  const trocar = useCallback(async (tipo: "mic" | "cam" | "alto", id: string) => {
    const pref = { ...lerPref(), [tipo]: id };
    gravarPref(pref);
    setEscolhidos(pref);
    if (tipo === "alto") return;
    const kind = tipo === "mic" ? "audio" : "video";
    const velha = faixas.current[kind];
    if (kind === "video" && !velha) return;  // the camera is off: it opens with this one next time
    if (kind === "video") velha?.stop();  // a phone opens one camera at a time
    try {
      const t = await abrir(kind, id);
      if (!vivo.current) { t.stop(); return; }
      if (kind === "audio") { t.enabled = micRef.current; velha?.stop(); setAudio(t); } else setVideo(t);
      seguir(t, kind);
      setErros((x) => ({ ...x, [tipo]: undefined }));
    } catch (e) {
      if (kind === "video") { setVideo(null); setCam(false); }
      setErros((x) => ({ ...x, [tipo]: classificar(e, kind) }));
    }
  }, [seguir]);

  /** The screen (a window, a tab) in place of the camera, until the person stops it. */
  const compartilharTela = useCallback(async (): Promise<boolean> => {
    try {
      const s = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 15, max: 30 } }, audio: false });
      const t = s.getVideoTracks()[0];
      if ("contentHint" in t) t.contentHint = "detail";
      t.addEventListener("ended", () => setTela((x) => (x === t ? null : x)));
      setTela(t);
      return true;
    } catch { return false; }  // the person closed the picker
  }, []);
  const pararTela = useCallback(() => { faixas.current.tela?.stop(); setTela(null); }, []);

  // the microphone through the noise reduction and the gate. Until their sound is seen coming out (a phone starts the
  // audio only after a tap) and whenever it stops, the call sends the microphone as it is: never a silent one. Muting switches the microphone itself
  // off, so the cleaned sound goes quiet with it
  const usarRuido = ruido && !falhou;
  const processar = (ativo || ouvindo > 0) && !!audio && (usarRuido || portao) && suportaRuido;
  useEffect(() => {
    setLimpa(null);
    // before the call (the preview, the waiting room) nothing runs: two audio contexts and the network ran for nothing
    if (!processar || !audio) return;
    let vivo = true, conferir = 0, feito: import("./ruido").Limpeza | null = null;
    const acordar = () => { void feito?.ctx.resume().catch(() => {}); };
    // the import on its own: a failure of the cleaning itself must not look like a chunk that failed to load (main.tsx
    // reloads the page for those, which would drop the call)
    const modulo = import("./ruido");
    modulo.then((m) => m.limpar(audio, { ruido: usarRuido, limite: portao ? limiteRef.current : null })).then((l) => {
      if (!vivo) { l.parar(); return; }
      feito = l;
      limpeza.current = l;
      l.limite(limiteRef.current);  // moved while it was loading
      l.aoNivel(ouvintes.current.size ? (n) => ouvintes.current.forEach((f) => f(n)) : null);
      // the cleaned sound goes into the call only once it came out at the end while the microphone had sound: a binary
      // that did not start, or an audio graph that passes nothing on, never sends silence. Clear sound in and nothing out
      // for a second and a half (the binary takes a moment to start): the plain microphone stays for good
      let provado = false, ruins = 0;
      const pronto = () => { if (vivo) setLimpa(provado && l.ctx.state === "running" ? l.faixa : null); };
      l.ctx.onstatechange = pronto;
      acordar();
      conferir = window.setInterval(() => {
        if (l.ctx.state !== "running") return;
        const ok = l.funciona();
        if (ok && !provado) { provado = true; pronto(); }
        else if (ok === false && !provado && ++ruins >= 5) {
          window.clearInterval(conferir); l.ctx.onstatechange = null; setFalhou(true);
          if (limpeza.current === l) limpeza.current = null;
          l.parar(); feito = null;
        }
        if (provado) window.clearInterval(conferir);
      }, 300);
      document.addEventListener("pointerdown", acordar);
      document.addEventListener("keydown", acordar);
    }, () => { /* no worklet, a blocked download: the browser's own noise suppression stays */ });
    return () => {
      vivo = false;
      window.clearInterval(conferir);
      document.removeEventListener("pointerdown", acordar);
      document.removeEventListener("keydown", acordar);
      if (limpeza.current === feito) limpeza.current = null;
      feito?.parar();
      setLimpa(null);
    };
  }, [audio, processar, usarRuido, portao]);  // eslint-disable-line react-hooks/exhaustive-deps
  // the browser's own noise suppression follows the noise reduction with AI: on when it is off or failed. Chrome ignores
  // the change on a live microphone, so it opens again (the same device), as choosing another one does
  const ns = !(usarRuido && suportaRuido);
  useEffect(() => {
    if (nsDoNavegador === ns) return;
    nsDoNavegador = ns;
    const velha = faixas.current.audio;
    if (!velha) return;
    let vivo2 = true;
    abrir("audio", velha.getSettings().deviceId ?? lerPref().mic).then((t) => {
      if (!vivo2 || !vivo.current || faixas.current.audio !== velha) { t.stop(); return; }
      t.enabled = micRef.current; velha.stop(); seguir(t, "audio"); setAudio(t);
    }, () => { /* the old one goes on */ });
    return () => { vivo2 = false; };
  }, [ns, seguir]);
  const alternarRuido = useCallback((v: boolean) => {
    gravarPref({ ...lerPref(), ruido: v });
    setFalhou(false);  // tried again on purpose
    setRuido(v);
  }, []);
  const alternarPortao = useCallback((v: boolean) => {
    gravarPref({ ...lerPref(), portao: v });
    setPortao(v);
  }, []);
  /** The gate's limit, in dB: it changes at once in the running audio, and stays on this browser. */
  const mudarLimite = useCallback((db: number) => {
    gravarPref({ ...lerPref(), limite: db });
    setLimite(db);
    limpeza.current?.limite(db);
  }, []);
  /** The gate's level and whether it is open, for a meter; returns how to stop listening. */
  const assinarNivel = useCallback((f: (n: import("./ruido").NivelPortao) => void) => {
    ouvintes.current.add(f);
    setOuvindo(ouvintes.current.size);
    limpeza.current?.aoNivel((n) => ouvintes.current.forEach((g) => g(n)));
    return () => {
      ouvintes.current.delete(f);
      setOuvindo(ouvintes.current.size);
      if (!ouvintes.current.size) limpeza.current?.aoNivel(null);  // nobody looking: the gate stops reporting its level
    };
  }, []);

  // what the call sends: the microphone (cleaned when the noise reduction runs), and the screen when shared, else the camera
  const stream = useMemo(() => {
    const t = [limpa ?? audio, tela ?? video].filter((x): x is MediaStreamTrack => !!x);
    return t.length ? new MediaStream(t) : null;
  }, [audio, limpa, video, tela]);
  // the self-view and the level meter
  const camera = useMemo(() => (video ? new MediaStream([video]) : null), [video]);

  const telaStream = useMemo(() => (tela ? new MediaStream([tela]) : null), [tela]);
  const erro = avisosMidia(erros).join(" ") || null;
  return { stream, camera, audio, tela: !!tela, telaStream,
    cam: cam && !!video, mic, erro, erros, pediu, aparelhos, escolhidos, ligar, desligar, alternarCam, alternarMic, trocar,
    compartilharTela, pararTela, listar, ruido, ruidoAtivo: !!limpa, alternarRuido,
    portao, limite, portaoAtivo: !!limpa && portao, alternarPortao, mudarLimite, assinarNivel, processamentoFalhou: falhou };
}
export type Midia = ReturnType<typeof useMidia>;
