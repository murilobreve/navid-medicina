import { useState } from "react";
import { Send } from "lucide-react";
import { useApp } from "../App";
import { api } from "../lib/api";
import { ago, plural } from "../lib/format";
import { navigate } from "../lib/router";
import { Chip, Field, Kpi, Loading, PageHead, useAction, useData } from "../components/ui";
import { useAbordagens } from "../components/Abordagens";
import type { PatientRow, Task } from "../lib/types";
import { Vazio } from "../components/ui";

export default function Tasks() {
  const { ov } = useApp();
  const { data } = useData<Task[]>("/tasks");
  const { data: pts } = useData<PatientRow[]>("/patients");
  const act = useAction();
  const [filtro, setFiltro] = useState<"pendentes" | "feitas" | "todas">("pendentes");
  const [pid, setPid] = useState<number | "">("");
  const ab = useAbordagens();
  const [mod, setMod] = useState(-2);  // -2: not picked yet, -1: a task of your own
  const [titulo, setTitulo] = useState("");
  const [desc, setDesc] = useState("");
  if (!data || !pts || !ov || !ab.lista) return <Loading />;
  const ativos = pts.filter((p) => p.status === "ativo");
  // the templates follow the chosen patient's approach (the main one until someone is chosen)
  const cfg = ab.lista.find((a) => a.chave === pts.find((x) => x.id === pid)?.abordagem) ?? ab.lista[0];
  const modelos = cfg.tarefas;
  const escolher = (i: number) => { setMod(i); setTitulo(i >= 0 ? modelos[i].titulo : ""); setDesc(i >= 0 ? modelos[i].descricao : ""); };
  const list = data.filter((t) => filtro === "todas" || (filtro === "feitas" ? t.feita_em : !t.feita_em));
  const pend = data.filter((t) => !t.feita_em);
  const quest = pend.filter((t) => t.titulo.startsWith("Responder "));
  const semana = data.filter((t) => t.feita_em && t.feita_em >= isoDaysAgo(ov.agora, 7)).length;

  return (
    <>
      <PageHead eyebrow="Entre as sessões" title="Tarefas e questionários" sub="O paciente recebe no celular e marca quando fizer. Os questionários saem sozinhos a cada 4 semanas." />
      <div className="kstrip k3">
        <Kpi lead label="Pendentes" value={pend.length} sub={plural(new Set(pend.map((t) => t.patient_id)).size, "paciente", "pacientes")} />
        <Kpi label="Feitas nos últimos 7 dias" value={semana} />
        <Kpi label="Questionários a responder" value={quest.length} sub={quest.length ? quest.map((t) => t.nome?.split(" ")[0]).join(", ") : "nenhum"} />
      </div>
      <div className="grid g-wide" style={{ alignItems: "start" }}>
        <section className="card flush">
          <div className="row wrap" style={{ padding: "14px 16px", justifyContent: "space-between" }}>
            <h2 className="h3">Enviadas</h2>
            <div className="toggle-row" role="group" aria-label="Filtro">
              {(["pendentes", "feitas", "todas"] as const).map((k) => <button key={k} type="button" className={`opt ${filtro === k ? "on" : ""}`} onClick={() => setFiltro(k)}>{k[0].toUpperCase() + k.slice(1)}</button>)}
            </div>
          </div>
          {list.length === 0 ? <Vazio compacto cena="tarefas" titulo="Nada por aqui">As tarefas e os questionários enviados aos pacientes aparecem nesta lista.</Vazio> : (
            <div className="table-scroll">
              <table className="t">
                <thead><tr><th>Paciente</th><th>Tarefa</th><th>Enviada</th><th>Situação</th></tr></thead>
                <tbody>
                  {list.map((t) => (
                    <tr key={t.id} className="click" onClick={() => navigate(`/pacientes/${t.patient_id}?aba=tarefas`)}>
                      <td style={{ whiteSpace: "nowrap", fontWeight: 500 }}>{t.nome}</td>
                      <td><span>{t.titulo}</span><div className="tiny muted">{t.descricao}</div></td>
                      <td className="small muted" style={{ whiteSpace: "nowrap" }}>{ago(t.enviada_em, ov.agora)}</td>
                      <td>{t.feita_em ? <Chip tone="ok">Feita {ago(t.feita_em, ov.agora)}</Chip> : <Chip tone="outline">Pendente</Chip>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
        <section className="card col" style={{ gap: 10 }}>
          <h2 className="h3">Enviar tarefa</h2>
          <div className="form">
            <Field label="Paciente">
              <select className="input" value={pid} onChange={(e) => { setPid(Number(e.target.value) || ""); setMod(-2); setTitulo(""); setDesc(""); }}>
                <option value="">Escolha o paciente</option>
                {ativos.map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}
              </select>
            </Field>
            <Field label={ab.varias ? `Modelo de ${cfg.curto}` : "Modelo"}>
              <select className="input" value={mod} onChange={(e) => escolher(Number(e.target.value))}>
                <option value={-2} disabled>Escolha um modelo</option>
                {modelos.map((t, i) => <option key={t.titulo} value={i}>{t.titulo}</option>)}
                <option value={-1}>Outra tarefa</option>
              </select>
            </Field>
            <Field label="Título"><input className="input" value={titulo} onChange={(e) => setTitulo(e.target.value)} /></Field>
            <Field label="Como fazer"><textarea className="input" rows={3} value={desc} onChange={(e) => setDesc(e.target.value)} /></Field>
            <div><button type="button" className="btn primary" disabled={!pid || !titulo.trim()} onClick={() => act(() => api.post("/tasks", { patient_id: pid, titulo, descricao: desc }), "Tarefa enviada.")}><Send size={15} />Enviar para o celular</button></div>
          </div>
        </section>
      </div>
    </>
  );
}

function isoDaysAgo(now: string, n: number) {
  const d = new Date(now); d.setDate(d.getDate() - n);
  const p = (x: number) => String(x).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}
