/** The automatic reminders by WhatsApp: sent from Navid's own number, with the templates Meta approved, only to patients
 *  who agreed. The consultório's switch (Configurações, Textos das mensagens), the agreement in the prontuário and in the portal,
 *  and what happened to each message (Automações). Nothing in a template speaks of therapy: it shows on a lock screen. */
import { useState } from "react";
import { api } from "../lib/api";
import { onLink } from "../lib/router";
import { abreConfig, linkConfig, ondeConfig } from "../lib/configuracoes";
import { useAcesso } from "../App";
import { numeroWhatsapp } from "./WhatsApp";
import { Chip, Loading, useAction, useData } from "./ui";
import type { Message, Patient, WaStatus, WhatsappConfig, WhatsappPaciente } from "../lib/types";

const dia = (s: string) => `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}`;

const STATUS: Record<Exclude<WaStatus, "">, [string, "ok" | "bad" | "outline", string]> = {
  sem_autorizacao: ["Sem aceite", "outline", "Não saiu: o paciente ainda não aceitou receber lembretes no WhatsApp."],
  falhou: ["Não saiu", "bad", ""],
  vencido: ["Dispensado", "outline", "Não saiu: a sessão foi desmarcada ou já passou, ou o pagamento chegou antes."],
  enviando: ["Enviando", "outline", ""],
  enviado: ["Enviado", "ok", "Saiu pelo WhatsApp do Navid."],
  entregue: ["Entregue", "ok", "Chegou no celular do paciente."],
  lido: ["Lido", "ok", "O paciente abriu a mensagem."],
};

/** Automações, Mensagens: what happened to a message that went (or would have gone) by Navid's WhatsApp. */
export function StatusWhatsapp({ m }: { m: Message }) {
  if (!m.wa_status) return null;
  const [rotulo, tom, dica] = STATUS[m.wa_status];
  // why it failed, in words beside the chip (a title shows on no phone and reaches few screen readers)
  if (m.wa_status === "falhou") return <span className="row wrap" style={{ gap: 6 }}><Chip tone={tom}>{rotulo}</Chip><span className="tiny" style={{ color: "var(--bad)" }}>{m.wa_erro || "O WhatsApp recusou a mensagem."}</span></span>;
  return <span title={dica}><Chip tone={tom}>{rotulo}</Chip>{dica && <span className="sr-only">. {dica}</span>}</span>;
}

/** Configurações, Textos das mensagens: the consultório's switch, how many patients agreed and the templates as they arrive. */
export function LembretesConfig() {
  const { data } = useData<WhatsappConfig>("/whatsapp");
  const act = useAction();
  const [ver, setVer] = useState(false);
  if (!data) return <Loading />;
  const saiu = (data.mes.enviado ?? 0) + (data.mes.entregue ?? 0) + (data.mes.lido ?? 0);
  const mudar = (ligado: boolean) => act(() => api.put("/whatsapp", { ligado }), ligado ? "Lembretes no WhatsApp ligados." : "Lembretes no WhatsApp desligados.");
  return (
    <section className="card col" style={{ gap: 10 }}>
      <div className="row" style={{ justifyContent: "space-between", gap: 12, alignItems: "flex-start" }}>
        <div className="col" style={{ gap: 4 }}>
          <h2 className="h3">Lembretes automáticos no WhatsApp</h2>
          <span className="small muted">Saem do número do Navid, com o nome da clínica, só para quem aceitou receber.</span>
        </div>
        <input className="switch" type="checkbox" aria-label="Lembretes automáticos no WhatsApp" checked={data.ligado} disabled={!data.servidor}
          onChange={(e) => mudar(e.target.checked)} />
      </div>
      {!data.servidor ? (
        <p className="small muted">Ainda não disponível neste servidor. Enquanto isso, os textos ficam em Automações, prontos para você mandar pelo seu WhatsApp.</p>
      ) : (
        <>
          <p className="small">{data.autorizados} de {data.pacientes} {data.pacientes === 1 ? "paciente ativo aceitou" : "pacientes ativos aceitaram"}.
            {data.ligado && ` ${saiu === 1 ? "1 mensagem enviada" : `${saiu} mensagens enviadas`} este mês.`}
            {(data.mes.falhou ?? 0) > 0 && ` ${data.mes.falhou} não ${data.mes.falhou === 1 ? "saiu" : "saíram"}: veja em Automações.`}</p>
          <p className="small muted">O paciente aceita no convite ou no app, e sai quando quiser respondendo SAIR. Se aceitou com você, registre no cadastro dele. As mensagens não falam de terapia nem de saúde: só a clínica, o horário e o link. Uma resposta escrita vira um aviso para você.</p>
          <div><button type="button" className="btn sm ghost" aria-expanded={ver} onClick={() => setVer(!ver)}>{ver ? "Esconder as mensagens" : "Ver as mensagens"}</button></div>
          {ver && data.modelos.map((m) => (
            <div key={m.nome} className="msg-ed">
              <span className="small muted">{m.quando}</span>
              <p className="msg-prev" style={{ margin: 0 }}>{m.previa}</p>
              {m.botoes.length > 0 && <div className="row wrap" style={{ gap: 6 }}>{m.botoes.map((b) => <Chip key={b} tone="outline">{b}</Chip>)}</div>}
            </div>
          ))}
          {ver && <p className="tiny muted">Estes textos são aprovados pelo WhatsApp e não mudam. Os textos abaixo são os que você manda pelo seu próprio WhatsApp.</p>}
        </>
      )}
    </section>
  );
}

const POR: Record<string, string> = { paciente: "pelo app", convite: "no convite", psicologo: "com você" };

/** In the prontuário's cadastro: whether the patient gets the reminders, and recording an agreement made in person
 *  (`editar`: whoever edits the cadastro; the others only read it). */
export function LembretesPaciente({ p, editar }: { p: Patient; editar: boolean }) {
  const act = useAction();
  const acesso = useAcesso();
  const w = p.whatsapp;
  if (!w || (!w.disponivel && !w.autorizado)) return null;
  const nome = p.nome.split(" ")[0];
  const mudar = (autorizado: boolean) => act(() => api.post(`/patients/${p.id}/whatsapp`, { autorizado }),
    autorizado ? `Registrado: ${nome} recebe os lembretes no WhatsApp.` : `${nome} não recebe mais os lembretes no WhatsApp.`);
  return (
    <div className="col small" style={{ gap: 4 }}>
      <span className="row wrap" style={{ gap: 8 }}>
        <b style={{ fontWeight: 500 }}>Lembretes automáticos no WhatsApp</b>
        {w.autorizado ? <Chip tone="ok">Aceitou</Chip> : <Chip tone="outline">Sem aceite</Chip>}
      </span>
      {w.autorizado ? (
        <span className="muted">
          {nome} aceitou {w.por === "psicologo" && acesso.membro ? "com a clínica" : POR[w.por] ?? ""} em {dia(w.autorizado_em!)}.
          {!numeroWhatsapp(p.telefone) && " Falta um celular válido no cadastro para o lembrete sair."}
          {!w.disponivel && (abreConfig(acesso, "mensagens")
            ? <> Os lembretes estão desligados em <a href={linkConfig("mensagens")} onClick={onLink(linkConfig("mensagens"))}>{ondeConfig("mensagens")}</a>.</>
            : " Os lembretes estão desligados nas configurações da clínica.")}
          {editar && <>{" "}<button type="button" className="linkish" onClick={() => mudar(false)}>Parar de enviar</button></>}
        </span>
      ) : (
        <span className="muted">
          {w.saiu_em ? `${nome} pediu para sair em ${dia(w.saiu_em)}.${editar ? ` Registre de novo só se ${nome} voltar a aceitar.` : ""}`
            : `${nome} pode aceitar pelo app.${editar ? " Se aceitou com você, registre aqui." : ""}`}
          {editar && <>{" "}<button type="button" className="linkish" onClick={() => mudar(true)}>Registrar o aceite</button></>}
        </span>
      )}
    </div>
  );
}

/** In the portal: the patient's own switch. */
export function LembretesPortal({ pid, w, psi }: { pid: number; w: WhatsappPaciente; psi: string }) {
  const act = useAction();
  if (!w?.disponivel) return null;
  const mudar = (autorizado: boolean) => act(() => api.post(`/patients/${pid}/whatsapp`, { autorizado }),
    autorizado ? "Pronto. Os lembretes chegam no seu WhatsApp." : "Pronto. Você não recebe mais lembretes no WhatsApp.");
  return (
    <section className="card col" style={{ gap: 8, maxWidth: 720 }}>
      <div className="row" style={{ justifyContent: "space-between", gap: 12 }}>
        <h2 className="h3">Lembretes no WhatsApp</h2>
        <input className="switch" type="checkbox" aria-label="Receber lembretes no WhatsApp" checked={w.autorizado} onChange={(e) => mudar(e.target.checked)} />
      </div>
      <p className="small muted">{w.autorizado
        ? `Você recebe o lembrete 24 horas e 1 hora antes de cada sessão com ${psi}, com um botão para confirmar. A mensagem fala só do horário, nada sobre o atendimento. Para parar, desligue aqui ou responda SAIR.`
        : `Receba o lembrete das sessões com ${psi} no seu WhatsApp, com um botão para confirmar. A mensagem fala só do horário, nada sobre o atendimento.`}</p>
    </section>
  );
}
