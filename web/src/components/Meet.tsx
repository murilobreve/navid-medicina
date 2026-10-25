/** Google Meet as the session's room: the consultório's choice (Configurações, Atendimento) and each session's link
 *  (the agenda's window and the room). Which link counts is decided on the server (video.link_da_sessao). */
import { useEffect, useState } from "react";
import { ExternalLink, Link2, Video } from "lucide-react";
import { api } from "../lib/api";
import { dm } from "../lib/format";
import { navigate, onLink, useLocation } from "../lib/router";
import { linkConfig, ondeConfig, PECA_AO_RESPONSAVEL } from "../lib/configuracoes";
import { useAcesso } from "../App";
import { changed, Chip, ErrorBox, Field, Loading, useAction, useData, useToast } from "./ui";
import { Icone } from "./Desenhos";
import type { Appointment, SalaDaSessao, SalaSessao, VideoConfig } from "../lib/types";

export const ORIGEM: Record<SalaSessao["origem"], string> = {
  fixo: "Sua sala fixa", manual: "Colado nesta sessão", google: "Criado pela sua conta Google", navid: "Sala do Navid",
};

const VOLTA: Record<string, string> = {
  estado: "A conexão não terminou: o pedido venceu ou veio de outra janela. Tente conectar de novo.",
  negado: "Você não autorizou o Navid na sua conta Google. Nada foi conectado.",
  permissao: "Faltou a permissão do Meet. Conecte de novo e deixe marcada a opção de criar reuniões.",
  rede: "O Google não respondeu agora. Tente de novo em instantes.",
};

/** The session's room for one appointment: where it happens and what the psychologist can do with its link. */
export function useSala(aid: number | null | undefined) {
  return useData<SalaDaSessao>(aid ? `/appointments/${aid}/meet` : null);
}

/** The patient opened the Meet link: that counts as arriving in the waiting room, so the psychologist sees them coming
 *  and knows to let them in. The link opens in its own tab whatever this answers. */
export function chegouPeloMeet(a: Appointment) {
  if (a.sala_espera_em || a.status === "andamento") return;
  api.patch(`/appointments/${a.id}`, { status: "sala_espera" }).then(() => changed(), () => {});
}

/* ---------------------------------------------------------------- Configurações, Atendimento */
export function SalaConfig() {
  const loc = useLocation();
  const { data: v, error, reload } = useData<VideoConfig>("/video");
  const act = useAction();
  const toast = useToast();
  const [link, setLink] = useState<string | null>(null);
  const [aviso, setAviso] = useState("");
  // back from Google's consent page: say how it went, then tidy the address
  const volta = loc.params.get("google"), motivo = loc.params.get("motivo") ?? "";
  useEffect(() => {
    if (!volta) return;
    if (volta === "ok") { toast("Conta Google conectada. As próximas sessões ganham um Meet sozinhas."); setAviso(""); }
    else setAviso(VOLTA[motivo] ?? "Não deu para conectar o Google. Tente de novo.");
    navigate("/configuracoes?aba=atendimento", true);
  }, [volta, motivo, toast]);
  if (error) return <ErrorBox msg={error} retry={reload} />;
  if (!v) return <section className="card" style={{ maxWidth: 720 }}><Loading /></section>;
  const g = v.google;
  const meet = v.video === "meet";
  const valor = link ?? v.meet_link;
  const salvar = (body: Partial<VideoConfig>, ok: string) => act(() => api.put<VideoConfig>("/video", body), ok);
  const conectar = async () => {
    setAviso("");
    const r = await act(() => api.get<{ url: string }>("/google/conectar"));
    if (r) window.location.href = r.url;
  };
  return (
    <section className="card col sala-config" style={{ gap: 16, maxWidth: 720 }} aria-labelledby="sala-h">
      <div className="col" style={{ gap: 4 }}>
        <h2 className="h3" id="sala-h">Sala da sessão</h2>
        <p className="small muted">Onde você e o paciente se encontram nas sessões online.</p>
      </div>
      <div className="sala-opcoes" role="radiogroup" aria-label="Sala da sessão">
        <label className={`sala-opcao ${!meet ? "on" : ""}`}>
          <input type="radio" name="sala" checked={!meet} onChange={() => salvar({ video: "navid" }, "As sessões ficam na sala do Navid.")} />
          <span><b>Sala do Navid</b><span className="small muted">Vídeo no navegador, sem instalar nada. Com sala de espera e transcrição.</span></span>
        </label>
        <label className={`sala-opcao ${meet ? "on" : ""}`}>
          <input type="radio" name="sala" checked={meet} onChange={() => salvar({ video: "meet" }, "As sessões passam para o Google Meet.")} />
          <span><b>Google Meet</b><span className="small muted">O paciente entra pelo link do Meet. Anotações, roteiro e check-in continuam aqui.</span></span>
        </label>
      </div>
      {meet && (
        <>
          <div className="form">
            <Field label="Link fixo da sua sala no Meet (opcional)" hint="Abra meet.google.com/new, copie o link e cole aqui. Ele vale para todas as sessões.">
              <div className="row" style={{ gap: 8 }}>
                <input className="input grow" value={valor} placeholder="https://meet.google.com/abc-defg-hij" inputMode="url" spellCheck={false}
                  onChange={(e) => setLink(e.target.value)} />
                <button type="button" className="btn" disabled={valor.trim() === v.meet_link}
                  onClick={async () => { if (await salvar({ meet_link: valor }, valor.trim() ? "Link fixo salvo." : "Link fixo apagado.")) setLink(null); }}>Salvar</button>
              </div>
            </Field>
          </div>
          <div className="col google-box" style={{ gap: 10 }}>
            <div className="row wrap" style={{ justifyContent: "space-between", gap: 8 }}>
              <b>Criar um Meet para cada sessão com a sua conta Google</b>
              {!g.disponivel ? <Chip tone="outline">Indisponível</Chip> : g.conectado ? <Chip tone="ok" dot>Conectada</Chip> : g.expirado ? <Chip tone="warn">Expirou</Chip> : null}
            </div>
            {!g.disponivel ? (
              <>
                <p className="small">A conexão com o Google ainda não foi ligada neste servidor. Por enquanto, use um link fixo ou cole o link em cada sessão.</p>
                <div className="row wrap" style={{ gap: 8 }}>
                  <button type="button" className="btn" disabled>Conectar o Google</button>
                  {g.email && <button type="button" className="btn ghost" onClick={() => act(() => api.post("/google/desconectar"), "Conta Google desconectada.")}>Esquecer a conta {g.email}</button>}
                </div>
              </>
            ) : g.conectado ? (
              <>
                <p className="small"><b>{g.email || "Conta Google"}</b>{g.conectado_em ? <span className="muted">, desde {dm(g.conectado_em)}</span> : null}</p>
                <p className="small muted">{v.meet_link ? "Com o link fixo preenchido, ele vale para todas as sessões e nenhuma sala nova é criada. Apague o link fixo para ter um Meet por sessão."
                  : "Cada sessão que você marcar ganha uma sala do Meet, criada na sua conta. Nas sessões já marcadas, crie pela agenda."}</p>
                <div><button type="button" className="btn" onClick={() => act(() => api.post("/google/desconectar"), "Conta Google desconectada.")}>Desconectar</button></div>
              </>
            ) : (
              <>
                <p className="small">{g.expirado ? "A conexão com o Google expirou. Por segurança, o Google pede para reconectar a cada 7 dias. Reconecte para continuar criando as salas."
                  : "Cada sessão que você marcar ganha uma sala nova do Meet, criada na sua conta. O Navid só cria as salas: não lê a sua agenda nem os seus e-mails."}</p>
                <div><button type="button" className="btn primary" onClick={conectar}>{g.expirado ? "Reconectar o Google" : "Conectar o Google"}</button></div>
              </>
            )}
            {aviso && <p className="small aviso-google" role="alert">{aviso}</p>}
          </div>
          <div className="col small" style={{ gap: 4 }}>
            <b>Como o paciente entra</b>
            <span className="muted">Pelo link, ele escreve o nome e pede para entrar. Você aceita no Meet e a sessão começa. Quem receber o link por engano não entra sem você deixar.</span>
          </div>
        </>
      )}
    </section>
  );
}

/* ---------------------------------------------------------------- one session's link */
/** The session's Meet link in the agenda's window and in the room: open it, paste or change it, create one with Google,
 *  send it on WhatsApp. On a consultório that uses Navid's room, only a quiet "use a Meet link in this session". */
export function MeetDaSessao({ s, onWhatsapp }: { s: SalaDaSessao; onWhatsapp?: () => void }) {
  const act = useAction();
  const master = useAcesso().master;  // the Google account is the psychologist's: only they connect it again
  const [editar, setEditar] = useState(false);
  const [link, setLink] = useState("");
  const meet = s.sala.tipo === "meet";
  if (!meet && s.video !== "meet" && !editar) {
    return <div><button type="button" className="btn sm ghost" onClick={() => setEditar(true)}><Link2 size={14} aria-hidden />Usar um link do Meet nesta sessão</button></div>;
  }
  const colar = async (valor: string) => {
    const ok = await act(() => api.put(`/appointments/${s.id}/meet`, { link: valor }), valor ? "Link do Meet guardado nesta sessão." : "Link tirado desta sessão.");
    if (ok) { setEditar(false); setLink(""); }
  };
  const proprio = s.sala.origem === "manual" || s.sala.origem === "google";
  return (
    <div className="meet-sessao">
      <div className="row" style={{ gap: 8, justifyContent: "space-between" }}>
        <b className="row" style={{ gap: 6 }}><Video size={15} aria-hidden />{meet ? "Google Meet" : "Sem link do Meet"}</b>
        {meet && <span className="tiny muted">{ORIGEM[s.sala.origem]}</span>}
      </div>
      {meet ? <a className="meet-link" href={s.sala.link} target="_blank" rel="noopener noreferrer">{s.sala.link.replace("https://", "")}<ExternalLink size={13} aria-hidden /></a>
        : <span className="small muted">Esta sessão ainda não tem link do Meet. Enquanto isso, vale a sala do Navid.</span>}
      {editar ? (
        <div className="row wrap" style={{ gap: 6 }}>
          <input className="input grow" style={{ minWidth: 180 }} value={link} onChange={(e) => setLink(e.target.value)} placeholder="meet.google.com/abc-defg-hij"
            aria-label="Link do Meet desta sessão" inputMode="url" spellCheck={false} autoFocus onKeyDown={(e) => { if (e.key === "Enter" && link.trim()) void colar(link); }} />
          <button type="button" className="btn sm primary" disabled={!link.trim()} onClick={() => colar(link)}>Salvar</button>
          <button type="button" className="btn sm ghost" onClick={() => { setEditar(false); setLink(""); }}>Cancelar</button>
        </div>
      ) : (
        <div className="row wrap" style={{ gap: 6 }}>
          <button type="button" className="btn sm" onClick={() => setEditar(true)}>{meet ? "Trocar o link" : "Colar um link"}</button>
          {s.google.conectado && s.sala.origem !== "google" && (
            <button type="button" className="btn sm" onClick={() => act(() => api.post(`/appointments/${s.id}/meet`), "Sala do Meet criada na sua conta Google.")}>Criar link pelo Google</button>
          )}
          {proprio && <button type="button" className="btn sm ghost" onClick={() => colar("")}>Tirar o link</button>}
          {meet && onWhatsapp && <button type="button" className="btn sm" onClick={onWhatsapp}><Icone nome="contato-whatsapp" size={15} />Enviar o link no WhatsApp</button>}
        </div>
      )}
      {s.google.expirado && !meet && <span className="tiny muted">A conexão com o Google expirou. {master
        ? <>Reconecte em <a href={linkConfig("atendimento")} onClick={onLink(linkConfig("atendimento"))}>{ondeConfig("atendimento")}</a>.</> : PECA_AO_RESPONSAVEL}</span>}
    </div>
  );
}
