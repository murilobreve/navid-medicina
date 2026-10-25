/** The agenda in Google Agenda, on the iPhone or in Outlook: a private subscription link (app/calendario.py). Only the
 *  token's hash is kept, so the link shows once, when it is made; a new one or turning it off kills the old one. */
import { useState } from "react";
import { Copy } from "lucide-react";
import { api } from "../lib/api";
import { dm } from "../lib/format";
import { Chip, ErrorBox, Loading, useAction, useData, useToast } from "./ui";
import type { CalendarioEstado, TituloCalendario } from "../lib/types";

const TITULOS: [TituloCalendario, string, string][] = [
  ["sessao", "Só Sessão", "Sessão"],
  ["iniciais", "Iniciais", "Sessão · A. C."],
  ["nome", "Primeiro nome", "Sessão · Ana"],
];

/* ---------------------------------------------------------------- Configurações, Atendimento */
export function CalendarioConfig() {
  const { data: c, error, reload } = useData<CalendarioEstado>("/calendario");
  const act = useAction();
  const toast = useToast();
  const [link, setLink] = useState("");  // the whole address, only right after it was made
  const [pergunta, setPergunta] = useState<"novo" | "desligar" | null>(null);
  if (error) return <ErrorBox msg={error} retry={reload} />;
  if (!c) return <section className="card" style={{ maxWidth: 720 }}><Loading /></section>;
  const criar = async () => {
    const r = await act(() => api.post<CalendarioEstado>("/calendario"), c.ativo ? "Link novo criado. O anterior parou de funcionar." : "Link criado. Copie e cole na sua agenda.");
    if (r?.caminho) { setLink(`${window.location.origin}${r.caminho}`); setPergunta(null); }
  };
  const desligar = async () => {
    if (await act(() => api.del<CalendarioEstado>("/calendario"), "Link desligado. As agendas que usavam ele param de atualizar.")) { setLink(""); setPergunta(null); }
  };
  const copiar = async () => {
    try { await navigator.clipboard.writeText(link); toast("Link copiado. Agora cole na sua agenda."); }
    catch { toast("Selecione o link e copie.", true); }
  };
  const exemplo = TITULOS.find(([k]) => k === c.titulo)?.[2] ?? "Sessão";
  return (
    <section className="card col" style={{ gap: 16, maxWidth: 720 }} aria-labelledby="cal-h">
      <div className="col" style={{ gap: 4 }}>
        <div className="row wrap" style={{ justifyContent: "space-between", gap: 8 }}>
          <h2 className="h3" id="cal-h">Ver a agenda no Google Agenda ou no celular</h2>
          {c.ativo && <Chip tone="ok" dot>Link ativo</Chip>}
        </div>
        <p className="small muted">Um link particular que o Google Agenda, o iPhone ou o Outlook leem sozinhos. As sessões, os seus eventos e os bloqueios aparecem junto da sua agenda pessoal. Lá só dá para ver: marcar e mudar continua sendo aqui.</p>
      </div>

      <div className="col" style={{ gap: 8 }}>
        <b className="small">Como a sessão aparece lá</b>
        <div className="toggle-row" role="radiogroup" aria-label="Como a sessão aparece">
          {TITULOS.map(([k, l]) => (
            <button key={k} type="button" role="radio" aria-checked={c.titulo === k} className={`opt ${c.titulo === k ? "on" : ""}`}
              onClick={() => { if (c.titulo !== k) act(() => api.put("/calendario", { titulo: k }), "Pronto. A agenda muda na próxima atualização."); }}>{l}</button>
          ))}
        </div>
        <span className="small muted">Fica assim: <b>{exemplo}</b>{exemplo.endsWith(".") ? "" : "."} O Google e a Apple guardam a agenda nos servidores deles, por isso o padrão são só as iniciais. Anotações, abordagem e nada do prontuário vão para lá.</span>
      </div>

      {link ? (
        <div className="col" style={{ gap: 8 }}>
          <div className="invite-link"><div className="code">{link}</div>
            <button type="button" className="btn" onClick={copiar}><Copy size={14} />Copiar</button></div>
          <span className="small muted">Copie agora: por segurança, o Navid mostra o link só nesta hora. Quem tiver o link vê os seus horários, então não compartilhe.</span>
        </div>
      ) : c.ativo && (
        <p className="small">Link criado em {dm(c.criado_em ?? "")}. Por segurança, ele aparece só na hora em que é criado. Para pôr em outra agenda, gere um novo e cole o novo em todas.</p>
      )}

      {pergunta ? (
        <div className="confirm">
          <span className="small">{pergunta === "novo" ? "Gerar um link novo? O de agora para de funcionar, e as agendas que usam ele deixam de atualizar até você colar o novo."
            : "Desligar o link? As agendas que usam ele param de atualizar."}</span>
          <div className="row">
            <button type="button" className="btn sm danger" onClick={pergunta === "novo" ? criar : desligar}>{pergunta === "novo" ? "Gerar link novo" : "Desligar"}</button>
            <button type="button" className="btn sm ghost" onClick={() => setPergunta(null)}>Cancelar</button>
          </div>
        </div>
      ) : (
        <div className="row wrap" style={{ gap: 8 }}>
          {c.ativo ? (
            <>
              <button type="button" className="btn" onClick={() => setPergunta("novo")}>Gerar um link novo</button>
              <button type="button" className="btn ghost" onClick={() => setPergunta("desligar")}>Desligar o link</button>
            </>
          ) : <button type="button" className="btn primary" onClick={criar}>Criar o link</button>}
        </div>
      )}

      <div className="col small" style={{ gap: 6 }}>
        <b>Onde colar o link</b>
        <span><b>Google Agenda:</b> no computador, ao lado de Outras agendas, toque em + e escolha Do URL. Cole o link e toque em Adicionar agenda. Ela aparece também no app do celular.</span>
        <span><b>iPhone:</b> Ajustes, Calendário, Contas, Adicionar conta, Outra, Adicionar calendário assinado. Cole o link e toque em Seguinte.</span>
        <span><b>Outlook:</b> Adicionar calendário, Da internet. Cole o link e dê um nome.</span>
        <span className="muted">O Google atualiza a assinatura a cada poucas horas, então uma sessão marcada agora pode demorar para aparecer lá. O iPhone e o Outlook costumam atualizar antes.</span>
      </div>
    </section>
  );
}
