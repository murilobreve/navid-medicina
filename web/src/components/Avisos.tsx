import { useCallback, useEffect, useState } from "react";
import { api } from "../lib/api";
import { Chip, useToast } from "./ui";
import type { PushChave } from "../lib/types";

/** Notices on this phone (app/push.py, public/sw.js): the psychologist's in Configurações, the patient's on the home.
 *  Every state has its own words: a browser without notices, an iPhone that must add Navid to the home screen first,
 *  notices blocked (and how to allow them again), the server without its keys, off and on. */

type Estado = "conferindo" | "erro" | "sem-suporte" | "iphone-instalar" | "iphone-antigo" | "servidor" | "bloqueado" | "desligado" | "ligado";

const ua = () => navigator.userAgent;
const iphone = () => /iPad|iPhone|iPod/.test(ua()) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const instalado = () => window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
const suporta = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

function bytes(b64: string): Uint8Array<ArrayBuffer> {
  const s = atob(b64.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((b64.length + 3) % 4));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}
const igual = (a: ArrayBuffer | null, b: Uint8Array) => !!a && a.byteLength === b.length && new Uint8Array(a).every((x, i) => x === b[i]);

/** The worker that shows the notices. The built app registers it on load (main.tsx); `npm run dev` does it here. */
async function registro(): Promise<ServiceWorkerRegistration> {
  if (!(await navigator.serviceWorker.getRegistration("/"))) await navigator.serviceWorker.register("/sw.js", { scope: "/" });
  return Promise.race([
    navigator.serviceWorker.ready,
    new Promise<never>((_, nao) => window.setTimeout(() => nao(new Error("O navegador não preparou os avisos. Recarregue a página e tente de novo.")), 10000)),
  ]);
}

async function inscricaoAtual(): Promise<PushSubscription | null> {
  const r = await navigator.serviceWorker.getRegistration("/");
  return r ? r.pushManager.getSubscription() : null;
}

/** How to allow notices again once they were blocked, where this person is. */
function comoLiberar(): string {
  if (iphone()) return "Abra os Ajustes do iPhone, toque em Notificações, depois em Navid, e ligue Permitir Notificações.";
  if (instalado() && /Android/.test(ua())) return "Toque e segure o ícone do Navid, abra Informações do app, depois Notificações, e permita.";
  return "Toque no cadeado ao lado do endereço do site, abra Permissões ou Configurações do site, e permita Notificações.";
}

export function AvisosAparelho({ papel }: { papel: "psi" | "pac" }) {
  const toast = useToast();
  const [estado, setEstado] = useState<Estado>("conferindo");
  const [chave, setChave] = useState<string | null>(null);
  const [busy, setBusy] = useState<"ativar" | "testar" | "desativar" | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  const conferir = useCallback(async () => {
    setErro(null);
    if (!suporta()) {
      setEstado(iphone() ? (instalado() ? "iphone-antigo" : "iphone-instalar") : "sem-suporte");
      return;
    }
    let k: PushChave;
    try { k = await api.get<PushChave>("/push/chave"); } catch (e) { setErro((e as Error).message); setEstado("erro"); return; }
    setChave(k.chave);
    if (!k.ligado || !k.chave) { setEstado("servidor"); return; }
    if (Notification.permission === "denied") { setEstado("bloqueado"); return; }
    const sub = Notification.permission === "granted" ? await inscricaoAtual().catch(() => null) : null;
    if (sub && igual(sub.options.applicationServerKey, bytes(k.chave))) {
      setEstado("ligado");
      api.post("/push/inscricao", sub.toJSON()).catch(() => { /* the next visit tries again */ });  // the server may have dropped it
    } else setEstado("desligado");
  }, []);
  useEffect(() => { conferir(); }, [conferir]);

  const rodar = async (qual: "ativar" | "testar" | "desativar", fn: () => Promise<void>) => {
    setBusy(qual); setErro(null);
    try { await fn(); } catch (e) {
      // the browser's own errors come in English and name its internals: say what to do instead
      setErro(e instanceof DOMException ? "O navegador não conseguiu ligar os avisos. Recarregue a página e tente de novo."
        : (e as Error).message || "Não deu certo. Tente de novo.");
    } finally { setBusy(null); }
  };

  const ativar = () => rodar("ativar", async () => {
    // asked from the click itself: browsers refuse a permission request that no tap started
    const p = await Notification.requestPermission();
    if (p === "denied") { setEstado("bloqueado"); return; }
    if (p !== "granted") throw new Error("A permissão não foi dada. Toque em Ativar de novo e escolha Permitir.");
    const reg = await registro();
    const velha = await reg.pushManager.getSubscription();
    if (velha && !igual(velha.options.applicationServerKey, bytes(chave!))) await velha.unsubscribe();  // made with an older key of the server
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(chave!) });
    await api.post("/push/inscricao", sub.toJSON());
    setEstado("ligado");
    toast("Avisos ligados neste aparelho.");
  });

  const testar = () => rodar("testar", async () => {
    const sub = await inscricaoAtual();
    if (!sub) { setEstado("desligado"); throw new Error("Este aparelho não está mais com os avisos ligados. Ative de novo."); }
    await api.post("/push/teste", { endpoint: sub.endpoint });
    toast("Aviso de teste enviado. Ele chega em alguns segundos.");
  });

  const desativar = () => rodar("desativar", async () => {
    const sub = await inscricaoAtual();
    if (sub) {
      await api.del("/push/inscricao", { endpoint: sub.endpoint });
      await sub.unsubscribe();
    }
    setEstado("desligado");
    toast("Avisos desligados neste aparelho.");
  });

  // the patient can do nothing about the server's keys: the card waits until the consultório has them
  if (papel === "pac" && estado === "servidor") return null;

  const titulo = papel === "psi" ? "Avisos neste aparelho" : "Receber avisos no celular";
  const oQue = papel === "psi"
    ? "Avisa quando um paciente entra na sala de espera e você ainda não está nela, quando alguém pede horário pela sua página e quando um paciente informa um pagamento."
    : "Lembrete da sessão, tarefa nova, documento para ler e pagamento em aberto.";
  const sigilo = papel === "psi" ? "O aviso mostra no máximo o primeiro nome do paciente, nunca nada clínico."
    : "O aviso só diz que há algo no seu espaço. Nada do que é conversado aparece na tela do celular.";
  const chip: Record<Estado, [string, "ok" | "warn" | "bad" | "brand" | "outline"]> = {
    conferindo: ["Conferindo", "outline"], erro: ["Sem resposta", "warn"], "sem-suporte": ["Indisponível aqui", "outline"], "iphone-instalar": ["Falta um passo", "brand"],
    "iphone-antigo": ["Indisponível aqui", "outline"], servidor: ["Desligado no servidor", "outline"], bloqueado: ["Bloqueado", "bad"],
    desligado: ["Desligado", "outline"], ligado: ["Ligado neste aparelho", "ok"],
  };

  return (
    <section className="card col" style={{ gap: 12, maxWidth: 720 }} aria-labelledby={`avisos-${papel}`}>
      <div className="card-h" style={{ marginBottom: 0 }}>
        <h2 className="h3" id={`avisos-${papel}`}>{titulo}</h2>
        <Chip tone={chip[estado][1]} dot={estado === "ligado"}>{chip[estado][0]}</Chip>
      </div>

      {estado === "conferindo" && <p className="small muted">Conferindo se este aparelho recebe avisos.</p>}

      {estado === "erro" && <div><button type="button" className="btn" onClick={conferir}>Tentar de novo</button></div>}

      {estado === "sem-suporte" && (
        <p className="small">Este navegador não recebe avisos. No celular, abra o Navid no Chrome, se for Android, ou no Safari, se for iPhone.</p>
      )}

      {estado === "iphone-instalar" && (
        <>
          <p className="small">No iPhone, os avisos chegam pelo Navid instalado na Tela de Início. Leva meio minuto:</p>
          <ol className="small" style={{ margin: 0, paddingLeft: 20, display: "grid", gap: 4 }}>
            <li>No Safari, toque em <b>Compartilhar</b>, o quadrado com a seta para cima.</li>
            <li>Escolha <b>Adicionar à Tela de Início</b> e confirme.</li>
            <li>Abra o Navid pelo ícone novo, entre e volte aqui para ativar.</li>
          </ol>
          <p className="tiny muted">Precisa do iOS 16.4 ou mais novo.</p>
        </>
      )}

      {estado === "iphone-antigo" && (
        <p className="small">Este iPhone precisa do iOS 16.4 ou mais novo para receber avisos. Atualize em Ajustes, Geral, Atualização de Software, e volte aqui.</p>
      )}

      {estado === "servidor" && (
        <p className="small">Os avisos no celular ainda não estão ligados neste servidor. Quem administra o Navid cria as chaves uma vez, como explica o README em "App no celular e avisos", e este cartão passa a oferecer a ativação.</p>
      )}

      {estado === "bloqueado" && (
        <>
          <p className="small">Os avisos do Navid estão bloqueados neste aparelho. Para liberar: {comoLiberar()}</p>
          <div><button type="button" className="btn" onClick={conferir}>Já liberei</button></div>
        </>
      )}

      {(estado === "desligado" || estado === "ligado") && (
        <>
          <p className="small">{oQue} {sigilo}</p>
          {estado === "desligado" ? (
            <div className="row wrap">
              <button type="button" className="btn primary" disabled={busy !== null} onClick={ativar}>{busy === "ativar" ? "Ativando" : "Ativar avisos neste aparelho"}</button>
            </div>
          ) : (
            <div className="row wrap">
              <button type="button" className="btn" disabled={busy !== null} onClick={testar}>{busy === "testar" ? "Enviando" : "Enviar um aviso de teste"}</button>
              <button type="button" className="btn ghost" disabled={busy !== null} onClick={desativar}>{busy === "desativar" ? "Desativando" : "Desativar"}</button>
            </div>
          )}
          {estado === "desligado" && <p className="tiny muted">O navegador vai perguntar se pode mostrar notificações: escolha Permitir. Vale só para este aparelho; ative em cada um que você usa.</p>}
        </>
      )}

      {erro && <p className="note small" role="alert">{erro}</p>}
    </section>
  );
}
