import { useState } from "react";
import { Plus, Search } from "lucide-react";
import { useApp } from "../App";
import { api } from "../lib/api";
import { ago, faixa, money, when } from "../lib/format";
import { navigate, onLink, useLocation } from "../lib/router";
import { Avatar, changed, Chip, Drawer, Field, Loading, PageHead, Spark, useAction, useData } from "../components/ui";
import { useAbordagens } from "../components/Abordagens";
import { Celular, CONTATO_VAZIO, Cpf, DisponibilidadeCampo, Emergencia, Endereco, FREQUENCIAS, ModalidadeCampo, pendencias, PreferenciaContato, resumoDisponibilidade, TipoPaciente, type Contato, type Disponibilidade, type Modalidade } from "../components/CadastroCampos";
import type { PatientRow, Waiting } from "../lib/types";

type Aba = "ativo" | "espera" | "alta" | "todos";

/** Everyone in one place: in care, waiting for a slot (the agenda is full), discharged. */
export default function Patients() {
  const loc = useLocation();
  const { ov } = useApp();
  const pedida = loc.params.get("aba");
  const aba: Aba = pedida === "espera" || pedida === "alta" || pedida === "todos" ? pedida : "ativo";
  const { data } = useData<PatientRow[]>("/patients");
  const { data: fila } = useData<Waiting[]>("/waitlist");
  const [novo, setNovo] = useState<null | "agora" | "espera">(null);
  if (!data || !fila || !ov) return <Loading />;
  const ativos = data.filter((p) => p.status === "ativo").length;
  const sub = aba === "espera" ? "Quem quer começar e ainda não tem horário. Quando abre uma vaga, o horário é oferecido para a primeira pessoa da lista."
    : `${ativos} em atendimento, ${fila.length} em espera. Clique num nome para abrir o prontuário.`;
  return (
    <>
      <PageHead eyebrow="Consultório" title="Pacientes" sub={sub}>
        <button type="button" className="btn primary" onClick={() => setNovo(aba === "espera" ? "espera" : "agora")}><Plus size={16} />{aba === "espera" ? "Pôr na lista de espera" : "Novo paciente"}</button>
      </PageHead>
      <div className="toggle-row" role="tablist" aria-label="Pacientes">
        {([["ativo", `Em atendimento (${ativos})`], ["espera", `Em espera (${fila.length})`], ["alta", "Alta"], ["todos", "Todos"]] as const).map(([k, l]) => (
          <button key={k} type="button" role="tab" aria-selected={aba === k} className={`opt ${aba === k ? "on" : ""}`} onClick={() => navigate(`/pacientes${k === "ativo" ? "" : `?aba=${k}`}`, true)}>{l}</button>
        ))}
      </div>
      {aba === "espera" ? <WaitList data={fila} onNovo={() => setNovo("espera")} /> : <PatientList data={data} st={aba} onNovo={() => setNovo("agora")} />}
      {novo && <NewPatient inicial={novo} onClose={() => setNovo(null)} valor={ov.perfil.valor_sessao} />}
    </>
  );
}

function PatientList({ data, st, onNovo }: { data: PatientRow[]; st: Exclude<Aba, "espera">; onNovo: () => void }) {
  const { ov } = useApp();
  const [q, setQ] = useState("");
  const ab = useAbordagens();
  if (!ov) return <Loading />;
  const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const list = data.filter((p) => (st === "todos" || p.status === st) && (!q || norm(p.nome + " " + p.demanda).includes(norm(q))));

  return (
    <>
      <div className="toolbar" style={{ justifyContent: "center" }}>
        <div className="search"><Search size={15} /><input className="input" type="search" placeholder="Buscar por nome ou demanda" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar paciente" /></div>
      </div>
      <section className="card flush">
        {data.length === 0 ? (
          <div className="empty"><b>Nenhum paciente ainda.</b><span>Cadastre o primeiro: ele recebe o acesso para preencher a anamnese e aceitar o contrato.</span>
            <button type="button" className="btn primary" onClick={onNovo}><Plus size={16} />Novo paciente</button></div>
        ) : list.length === 0 ? (
          <div className="empty"><b>{q ? "Ninguém com essa busca." : st === "alta" ? "Ninguém de alta." : "Ninguém em atendimento."}</b>{q && <button type="button" className="btn sm" onClick={() => setQ("")}>Limpar a busca</button>}</div>
        ) : (
          <div className="table-scroll">
            <table className="t">
              <thead><tr><th>Paciente</th><th>Próxima sessão</th><th>Questionário</th><th className="r">Sessões</th><th className="r">Em atraso</th><th className="hide-sm">Última</th></tr></thead>
              <tbody>
                {list.map((p) => (
                  <tr key={p.id} className="click" onClick={() => navigate(`/pacientes/${p.id}`)}>
                    <td>
                      <div className="name-cell">
                        <Avatar nome={p.nome} />
                        <div className="col" style={{ gap: 0, minWidth: 0 }}>
                          <span className="row" style={{ gap: 6 }}>
                            <a className="nm" href={`/pacientes/${p.id}`} onClick={(e) => { e.stopPropagation(); onLink(`/pacientes/${p.id}`)(e); }}>{p.nome}</a>
                            {p.alerta === "risco" && <Chip tone="bad" dot>Atenção</Chip>}
                            {p.fora_trajetoria && <span title="Melhorando menos que o esperado: veja a aba Medidas"><Chip tone="warn">Fora da trajetória</Chip></span>}
                            {p.status === "alta" && <Chip tone="outline">Alta</Chip>}
                            {p.acesso === "ativo" && <Chip tone="ok">Com acesso</Chip>}
                            {p.acesso === "convidado" && <Chip tone="outline">Convidado</Chip>}
                            {p.registros_novos > 0 && <Chip tone="brand">{p.registros_novos === 1 ? "1 registro novo" : `${p.registros_novos} registros novos`}</Chip>}
                          </span>
                          <span className="sub ellipsis" style={{ maxWidth: 300 }}>{ab.varias && <b style={{ fontWeight: 500, marginRight: 8 }}>{ab.nome(p.abordagem)}</b>}{p.demanda || "Demanda a definir"}</span>
                        </div>
                      </div>
                    </td>
                    <td className="num" style={{ whiteSpace: "nowrap" }}>{p.proxima ? when(p.proxima, ov.agora) : <span className="faint">Nada marcado</span>}</td>
                    <td>
                      <div className="row" style={{ gap: 8 }}>
                        {p.pontos.length === 0 && !ab.lista?.find((a) => a.chave === p.abordagem)?.recursos.questionarios ? <span className="tiny faint">não usa</span> : <Spark points={p.pontos} tipo={p.escala} />}
                        {p.pontos.length > 0 && <span className="small" style={{ whiteSpace: "nowrap" }}><b className="num">{p.pontos[p.pontos.length - 1]}</b> <span className="muted">{p.escala}, {faixa(p.escala, p.pontos[p.pontos.length - 1])}</span></span>}
                      </div>
                    </td>
                    <td className="r num">{p.sessoes}</td>
                    <td className="r num">{p.em_aberto > 0 ? <span style={{ color: "var(--bad)", fontWeight: 600 }}>{money(p.em_aberto)}</span> : <span className="faint">0</span>}</td>
                    <td className="hide-sm small muted" style={{ whiteSpace: "nowrap" }}>{p.ultima ? ago(p.ultima, ov.agora) : "ainda não veio"}</td>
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

/** A new patient who starts now, or who waits on the list because the agenda is full. Either way the whole
 *  sign-up is filled in once: the waiting one becomes a patient with it when a slot opens. */
function NewPatient({ inicial, onClose, valor }: { inicial: "agora" | "espera"; onClose: () => void; valor: number }) {
  const act = useAction();
  const ab = useAbordagens();
  const [modo, setModo] = useState(inicial);
  const [f, setF] = useState({ nome: "", telefone: "", cpf: "", email: "", nascimento: "", demanda: "", frequencia: "semanal", valor: String(valor), escala: "PHQ-9", abordagem: "", preferencia: "", modalidade: "" as Modalidade, disponibilidade: {} as Disponibilidade, ...CONTATO_VAZIO });
  const setC = <K extends keyof Contato>(k: K, v: Contato[K]) => setF((x) => ({ ...x, [k]: v }));
  const cfg = ab.lista?.find((a) => a.chave === f.abordagem) ?? ab.lista?.[0];
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  const espera = modo === "espera";
  const falta = pendencias(f);
  const save = async () => {
    if (falta) return;
    if (espera) {
      const { nome, telefone, preferencia, ...dados } = f;
      if (await act(() => api.post("/waitlist", { nome, telefone, preferencia, dados: { ...dados, valor: String(dados.valor).trim() } }), `${nome} está na lista de espera.`) !== null) {
        onClose(); navigate("/pacientes?aba=espera", true);
      }
      return;
    }
    const { preferencia: _p, ...dados } = f;
    const r = await act(() => api.post<{ id: number }>("/patients", { ...dados, valor: String(f.valor).trim() }), `${f.nome} cadastrado. O acesso foi enviado no WhatsApp.`);
    if (r) { onClose(); navigate(`/pacientes/${r.id}`); }
  };
  return (
    <Drawer centro title={espera ? "Pôr na lista de espera" : "Novo paciente"} onClose={onClose}
      sub={espera ? "Para quando a agenda está cheia. O cadastro fica guardado e vira paciente quando abrir um horário." : "O paciente recebe o acesso para preencher a anamnese e aceitar o contrato."}
      footer={<>{falta && <span className="small muted" style={{ marginRight: "auto", alignSelf: "center" }}>{falta}</span>}<button type="button" className="btn ghost" onClick={onClose}>Cancelar</button><button type="button" className="btn primary" disabled={!!falta} onClick={save}>{espera ? "Pôr na lista de espera" : "Cadastrar paciente"}</button></>}>
      <div className="form">
        <div className="toggle-row" role="radiogroup" aria-label="Quando começa">
          <button type="button" role="radio" aria-checked={!espera} className={`opt ${!espera ? "on" : ""}`} onClick={() => setModo("agora")}>Começa agora</button>
          <button type="button" role="radio" aria-checked={espera} className={`opt ${espera ? "on" : ""}`} onClick={() => setModo("espera")}>Agenda cheia: lista de espera</button>
        </div>
        <Field label="Nome completo"><input className="input" value={f.nome} onChange={set("nome")} autoFocus /></Field>
        <div className="two">
          <Celular label="WhatsApp" value={f.telefone} onChange={(v) => setF((x) => ({ ...x, telefone: v }))} />
          <Field label="Nascimento"><input className="input" type="date" value={f.nascimento} onChange={set("nascimento")} /></Field>
        </div>
        {espera && <Field label="Horários que servem" hint="Ajuda a escolher quem chamar quando um horário abrir."><input className="input" value={f.preferencia} placeholder="Terça ou quinta à tarde" onChange={set("preferencia")} /></Field>}
        <div className="two">
          <Field label="E-mail" hint="Para os recibos."><input className="input" type="email" value={f.email} onChange={set("email")} /></Field>
          <Cpf value={f.cpf} onChange={(v) => setF((x) => ({ ...x, cpf: v }))} />
        </div>
        <PreferenciaContato f={f} set={setC} />
        <Endereco f={f} set={setC} />
        <Field label="Demanda inicial"><textarea className="input" rows={2} value={f.demanda} onChange={set("demanda")} /></Field>
        <Emergencia f={f} set={setC} />
        <TipoPaciente f={f} set={setC} />
        <ModalidadeCampo value={f.modalidade} onChange={(v) => setF((x) => ({ ...x, modalidade: v }))} />
        <DisponibilidadeCampo value={f.disponibilidade} onChange={(v) => setF((x) => ({ ...x, disponibilidade: v }))} />
        <div className="two">
          <Field label="Frequência"><select className="input" value={f.frequencia} onChange={set("frequencia")}>{FREQUENCIAS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
          <Field label="Valor por sessão (R$)"><input className="input" inputMode="decimal" value={f.valor} onChange={set("valor")} /></Field>
        </div>
        {ab.varias && (
          <Field label="Abordagem" hint={cfg?.resumo}>
            <select className="input" value={f.abordagem || cfg?.chave} onChange={set("abordagem")}>
              {ab.lista!.map((a, i) => <option key={a.chave} value={a.chave}>{a.curto}{i === 0 ? " (principal)" : ""}</option>)}
            </select>
          </Field>
        )}
        {cfg?.recursos.questionarios !== false && (
          <Field label="Questionário de acompanhamento" hint="Respondido no celular a cada 4 semanas.">
            <select className="input" value={f.escala} onChange={set("escala")}><option value="PHQ-9">PHQ-9 (depressão)</option><option value="GAD-7">GAD-7 (ansiedade)</option></select>
          </Field>
        )}
      </div>
    </Drawer>
  );
}

function WaitList({ data, onNovo }: { data: Waiting[]; onNovo: () => void }) {
  const loc = useLocation();
  const { ov } = useApp();
  const act = useAction();
  const preW = Number(loc.params.get("w")) || null;
  const preH = loc.params.get("h") ?? "";
  const [open, setOpen] = useState<number | null>(preW);
  const [dia, setDia] = useState(preH.slice(0, 10));
  const [hora, setHora] = useState(preH.slice(11, 16));
  if (!ov) return <Loading />;

  return (
    <>
      <div className="grid g-wide2" style={{ alignItems: "start" }}>
        <section className="card">
          <div className="card-h"><h2 className="h3">Em espera</h2><span className="small muted">{data.length === 1 ? "1 pessoa, por ordem de chegada" : `${data.length} pessoas, por ordem de chegada`}</span></div>
          {data.length === 0 ? (
            <div className="empty"><b>Ninguém esperando.</b><span>Quando a agenda estiver cheia, cadastre aqui quem quer começar.</span>
              <button type="button" className="btn primary" onClick={onNovo}><Plus size={16} />Pôr na lista de espera</button></div>
          ) : (
            <ol className="prio-list">
              {data.map((w, i) => {
                const pediu = w.horario && w.horario > ov.agora ? w.horario : null;
                const fone = w.telefone.replace(/\D/g, "").replace(/^55(?=\d{10,11}$)/, "");
                const texto = `Oi, ${w.nome.split(" ")[0]}. Aqui é ${ov.perfil.nome}, recebi o seu contato pela minha página.` + (pediu ? ` O horário de ${when(pediu, ov.agora)} está reservado para você. Posso confirmar?` : "");
                return (
                <li key={w.id} style={{ flexWrap: "wrap" }}>
                  <span className="avatar">{i + 1}</span>
                  <div className="col grow" style={{ gap: 2 }}>
                    <span className="row wrap" style={{ gap: 8 }}><b>{w.nome}</b>{w.origem === "pagina" && <Chip tone="brand">Pela sua página</Chip>}
                      {pediu && <Chip tone="ok">Pediu {when(pediu, ov.agora)}</Chip>}
                      {w.horario && !pediu && <Chip tone="outline">O horário pedido já passou</Chip>}
                      {w.contatado_em && <Chip tone="outline">Respondida {ago(w.contatado_em, ov.agora)}</Chip>}</span>
                    <span className="small muted">{w.preferencia || (w.horario ? "Escolheu o horário na sua página" : "Sem preferência de horário")}{w.telefone ? `, ${w.telefone}` : ""}. Na lista {ago(w.criado_em, ov.agora)}.</span>
                    {!!w.dados?.demanda && <span className="small">Demanda: {String(w.dados.demanda)}</span>}
                    {resumoDisponibilidade(w.dados?.disponibilidade as unknown as Disponibilidade).length > 0 && (
                      <span className="row wrap" style={{ gap: 4 }}>{resumoDisponibilidade(w.dados?.disponibilidade as unknown as Disponibilidade).map((r) => <span key={r} className="chip brand">{r}</span>)}
                        {!!w.dados?.modalidade && <span className="chip outline">{({ online: "Online", presencial: "Presencial", tanto_faz: "Online ou presencial" } as Record<string, string>)[String(w.dados.modalidade)]}</span>}</span>
                    )}
                    {w.mensagem && <span className="small" style={{ whiteSpace: "pre-wrap" }}>"{w.mensagem}"</span>}
                  </div>
                  <div className="prio-act">
                    {fone.length >= 10 && <a className="btn sm" href={`https://wa.me/55${fone}?text=${encodeURIComponent(texto)}`} target="_blank" rel="noreferrer"
                      onClick={() => { if (!w.contatado_em) api.post(`/waitlist/${w.id}/contatado`).then(changed, () => {}); }}>Responder no WhatsApp</a>}
                    {pediu && <button type="button" className="btn sm primary" onClick={async () => { const r = await act(() => api.post<{ patient_id: number }>(`/waitlist/${w.id}/agendar`, {}), `${w.nome} marcada ${when(pediu, ov.agora)} e cadastrada.`); if (r) navigate(`/pacientes/${r.patient_id}`); }}>Confirmar o horário</button>}
                    <button type="button" className="btn sm" onClick={() => setOpen(open === w.id ? null : w.id)}>{pediu ? "Outro horário" : "Marcar horário"}</button>
                    <button type="button" className="btn sm" onClick={async () => { const r = await act(() => api.post<{ patient_id: number }>(`/waitlist/${w.id}/cadastrar`, {}), `${w.nome} agora está em atendimento.`); if (r) navigate(`/pacientes/${r.patient_id}`); }}>Começar sem horário</button>
                    <button type="button" className="btn sm ghost" onClick={() => act(() => api.del(`/waitlist/${w.id}`), `${w.nome} saiu da lista.`)}>Tirar da lista</button>
                  </div>
                  {open === w.id && (
                    <div className="card col" style={{ width: "100%", gap: 10, marginTop: 6 }}>
                      <div className="form"><div className="two">
                        <Field label="Dia"><input className="input" type="date" value={dia} onChange={(e) => setDia(e.target.value)} /></Field>
                        <Field label="Horário"><input className="input" type="time" step={900} value={hora} onChange={(e) => setHora(e.target.value)} /></Field>
                      </div></div>
                      <div className="row wrap">
                        <button type="button" className="btn primary sm" disabled={!dia || !hora}
                          onClick={async () => { const r = await act(() => api.post<{ patient_id: number }>(`/waitlist/${w.id}/agendar`, { inicio: `${dia}T${hora}` }), `${w.nome} marcada e cadastrada.`); if (r) navigate(`/pacientes/${r.patient_id}`); }}>
                          Cadastrar e marcar a primeira sessão</button>
                        <span className="tiny muted">Ela vira paciente e recebe o acesso para a anamnese.</span>
                      </div>
                    </div>
                  )}
                </li>
                );
              })}
            </ol>
          )}
        </section>
        <section className="card col" style={{ gap: 10 }}>
          <div className="card-h"><h2 className="h3">Como funciona</h2></div>
          <ul className="small" style={{ margin: 0, paddingLeft: 18, display: "flex", flexDirection: "column", gap: 6 }}>
            <li>Agenda cheia? Cadastre a pessoa aqui, com os dados de sempre e os horários que servem.</li>
            <li>Quando alguém desmarca, o horário é oferecido para a primeira da lista.</li>
            <li>Ao marcar a primeira sessão (ou começar sem horário), ela vira paciente em atendimento com o cadastro já preenchido e recebe o acesso.</li>
            <li>Quem pede horário pela sua página também cai aqui.</li>
          </ul>
          <div style={{ alignSelf: "center" }}><button type="button" className="btn primary" onClick={onNovo}><Plus size={16} />Pôr na lista de espera</button></div>
        </section>
      </div>
    </>
  );
}
