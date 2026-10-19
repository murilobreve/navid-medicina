import { useState } from "react";
import { useAcesso, useApp } from "../App";
import { api } from "../lib/api";
import { ago, dm, hm, plural } from "../lib/format";
import { navigate, useLocation } from "../lib/router";
import { Chip, Loading, PageHead, useAction, useData } from "../components/ui";
import { Feed } from "./Home";
import type { Activity, Automation, Message } from "../lib/types";
import { Vazio } from "../components/ui";

export default function Automations() {
  const loc = useLocation();
  // the activity record names what each patient did: for clinical access to every patient (app/equipe.py)
  const registro = useAcesso().clinico();
  const pedida = loc.params.get("aba") ?? "regras";
  const aba = pedida === "registro" && !registro ? "regras" : pedida;
  const tabs = ([["regras", "Regras"], ["mensagens", "Mensagens enviadas"], ["registro", "Registro de atividade"]] as [string, string][]).filter(([k]) => k !== "registro" || registro);
  return (
    <>
      <PageHead eyebrow="Consultório" title="Automações" sub="O que a plataforma faz sozinha, e tudo o que ela já mandou." />
      <div className="tabs" role="tablist">
        {tabs.map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={aba === k} className={aba === k ? "on" : ""} onClick={() => navigate(`/automacoes${k === "regras" ? "" : `?aba=${k}`}`, true)}>{l}</button>)}
      </div>
      {aba === "regras" && <Rules />}
      {aba === "mensagens" && <Messages />}
      {aba === "registro" && <Log />}
    </>
  );
}

function Rules() {
  const { data } = useData<Automation[]>("/automations");
  const act = useAction();
  if (!data) return <Loading />;
  return (
    <section className="card">
      <ul className="list">
        {data.map((a) => (
          <li key={a.chave}>
            <label htmlFor={`r-${a.chave}`} className="col grow" style={{ gap: 2, cursor: "pointer" }}>
              <b style={{ fontWeight: 600 }}>{a.titulo}</b>
              <span className="small muted">{a.descricao}</span>
            </label>
            <span className="small muted hide-sm" style={{ whiteSpace: "nowrap" }}>{a.envios_30d ? plural(a.envios_30d, "envio", "envios") + " em 30 dias" : ""}</span>
            <input id={`r-${a.chave}`} className="switch" type="checkbox" checked={a.ligada}
              onChange={(e) => act(() => api.patch(`/automations/${a.chave}`, { ligada: e.target.checked }), `${a.titulo}: ${e.target.checked ? "ligada" : "desligada"}.`)} />
          </li>
        ))}
      </ul>
      <p className="small muted" style={{ marginTop: 12 }}>O aviso do item 9 do PHQ-9 (pensamentos de se ferir) aparece sempre, mesmo com o aviso de piora desligado.</p>
    </section>
  );
}

function Messages() {
  const { ov } = useApp();
  const { data } = useData<Message[]>("/outbox");
  const [open, setOpen] = useState<number | null>(null);
  if (!data || !ov) return <Loading />;
  return (
    <>
      <div className="callout">Por enquanto, nenhuma mensagem sai sozinha. Cada uma fica guardada aqui, com o texto exato, e aparece nas Pendências do dia com o botão Enviar pelo WhatsApp, que abre a conversa no seu WhatsApp com o texto pronto.</div>
      <section className="card flush">
        {data.length === 0 ? <Vazio cena="automacoes" titulo="Nenhuma mensagem ainda">Os lembretes, as cobranças e os questionários que o consultório enviar sozinho aparecem aqui.</Vazio> : (
          <div className="table-scroll">
            <table className="t">
              <thead><tr><th>Quando</th><th>Para</th><th>Canal</th><th>Mensagem</th></tr></thead>
              <tbody>
                {data.map((m) => (
                  <tr key={m.id} className="click" onClick={() => setOpen(open === m.id ? null : m.id)} aria-expanded={open === m.id}>
                    <td className="num small" style={{ whiteSpace: "nowrap" }}>{m.quando.slice(0, 10) === ov.agora.slice(0, 10) ? `hoje ${hm(m.quando)}` : `${dm(m.quando)} ${hm(m.quando)}`}</td>
                    <td style={{ whiteSpace: "nowrap", fontWeight: 500 }}>{m.nome ?? "Lista de espera"}</td>
                    <td><Chip tone={m.canal === "WhatsApp" ? "ok" : "outline"}>{m.canal}</Chip></td>
                    <td><b style={{ fontWeight: 500 }}>{m.assunto}</b>
                      <div className={`small muted ${open === m.id ? "" : "ellipsis"}`} style={{ maxWidth: open === m.id ? 640 : 460 }}>{m.texto}</div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}

function Log() {
  const { ov } = useApp();
  const { data } = useData<Activity[]>("/activity");
  if (!data || !ov) return <Loading />;
  return (
    <section className="card">
      <div className="card-h"><h2 className="h3">Tudo o que aconteceu</h2><span className="small muted">os mais recentes primeiro, {ago(data[data.length - 1]?.quando ?? ov.agora, ov.agora)} até agora</span></div>
      <Feed items={data} now={ov.agora} full />
    </section>
  );
}
