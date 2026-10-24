import { useEffect, useState } from "react";
import { Plus, Search } from "lucide-react";
import { useAcesso, useApp } from "../App";
import { api } from "../lib/api";
import { ago, faixa, money, when } from "../lib/format";
import { navigate, onLink, useLocation } from "../lib/router";
import { Avatar, changed, Chip, Drawer, Field, Loading, PageHead, Spark, useAction, useData, useToast, Vazio } from "../components/ui";
import { guardarRascunho, lerRascunho } from "../lib/rascunho";
import { Cena } from "../components/Desenhos";
import { useAbordagens } from "../components/Abordagens";
import { Celular, CONTATO_VAZIO, Cpf, DisponibilidadeCampo, Formacao, Pessoa, Emergencia, Endereco, FREQUENCIAS, ModalidadeCampo, Pagamento, pendencias, PreferenciaContato, resumoDisponibilidade, TipoPaciente, type Contato, type Disponibilidade, type Modalidade } from "../components/CadastroCampos";
import type { PatientRow, Waiting } from "../lib/types";

type Aba = "ativo" | "espera" | "alta" | "todos";

/** Everyone in one place: in care, waiting for a slot (the agenda is full), discharged. */
export default function Patients() {
  const loc = useLocation();
  const { ov } = useApp();
  const acesso = useAcesso();
  const veEspera = acesso.pode("espera");
  const pedida = loc.params.get("aba");
  const aba: Aba = (pedida === "espera" && veEspera) || pedida === "alta" || pedida === "todos" ? pedida : "ativo";
  const { data } = useData<PatientRow[]>("/patients");
  const { data: fila0 } = useData<Waiting[]>(veEspera ? "/waitlist" : null);
  const fila = veEspera ? fila0 : [];
  const [novo, setNovo] = useState<null | "agora" | "espera">(null);
  const [q, setQ] = useState("");
  if (!data || !fila || !ov) return <Loading />;
  const ativos = data.filter((p) => p.status === "ativo").length;
  const altas = data.length - ativos;
  const abas = ([["ativo", "Em atendimento", ativos], ["espera", "Em espera", fila.length], ["alta", "Alta", altas], ["todos", "Todos", data.length]] as [Aba, string, number][])
    .filter(([k]) => k !== "espera" || veEspera);
  const podeNovo = aba === "espera" ? veEspera : acesso.pode("pacientes_editar");
  return (
    <>
      <PageHead title="Pacientes" sub={aba === "espera" ? "Quem quer começar e ainda não tem horário." : "O vínculo começa pelo cuidado com cada detalhe."} />
      <div className="toolbar-p">
        <div className="search"><Search size={15} /><input className="input" type="search" placeholder={aba === "espera" ? "Buscar na lista de espera" : acesso.algumClinico ? "Buscar por nome ou demanda" : "Buscar por nome"} value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar" /></div>
        {podeNovo && <button type="button" className="btn primary" onClick={() => setNovo(aba === "espera" ? "espera" : "agora")}><Plus size={16} />{aba === "espera" ? "Pôr na lista de espera" : "Novo paciente"}</button>}
      </div>
      <section className="card">
        <div className="toggle-row" role="tablist" aria-label="Pacientes" style={{ justifyContent: "flex-start", marginBottom: 6 }}>
          {abas.map(([k, l, n]) => (
            <button key={k} type="button" role="tab" aria-selected={aba === k} className={`opt ${aba === k ? "on" : ""}`} onClick={() => navigate(`/pacientes${k === "ativo" ? "" : `?aba=${k}`}`, true)}>{l}<span className="n">{n}</span></button>
          ))}
        </div>
        {aba === "espera" ? <WaitList data={fila} q={q} onNovo={() => setNovo("espera")} /> : <PatientList data={data} st={aba} q={q} limpar={() => setQ("")} onNovo={() => setNovo("agora")} />}
      </section>
      {aba === "espera" && <Jornada />}
      {novo && <NewPatient inicial={novo} onClose={() => setNovo(null)} valor={ov.perfil.valor_sessao} dias={ov.perfil.horarios?.dias} />}
    </>
  );
}

/** From the waiting list to the first session, in three pictures. */
function Jornada() {
  return (
    <section className="card">
      <h2 className="h3" style={{ marginBottom: 20 }}>Da espera ao primeiro encontro</h2>
      <div className="jornada-espera">
        <div><Cena nome="fila-entrada" /><b>1. O pedido chega</b><p>Você registra o interesse, com os dados de sempre e os horários que servem. Quem pede pela sua página também entra aqui.</p></div>
        <div><Cena nome="fila-vaga" /><b>2. Um horário fica livre</b><p>Quando alguém desmarca, o horário é oferecido para a primeira pessoa da lista.</p></div>
        <div><Cena nome="fila-inicio" /><b>3. O acompanhamento começa</b><p>Ao marcar a primeira sessão, ela vira paciente com o cadastro já preenchido e recebe o acesso.</p></div>
      </div>
    </section>
  );
}

function PatientList({ data, st, q, limpar, onNovo }: { data: PatientRow[]; st: Exclude<Aba, "espera">; q: string; limpar: () => void; onNovo: () => void }) {
  const { ov } = useApp();
  const ab = useAbordagens();
  // a member of the team: the questionnaire column with some clinical access, the money with its switch
  const acesso = useAcesso();
  const colQuest = acesso.algumClinico, colAtraso = acesso.pode("financeiro_ver");
  if (!ov) return <Loading />;
  const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const list = data.filter((p) => (st === "todos" || p.status === st) && (!q || norm(p.nome + " " + p.demanda).includes(norm(q))));

  return (
    <>
        {data.length === 0 ? (
          <Vazio cena="escuta" titulo="Nenhum paciente ainda" acao={<button type="button" className="btn primary" onClick={onNovo}><Plus size={16} />Novo paciente</button>}>
            Cadastre o primeiro: ele recebe o acesso à clínica, com o questionário inicial e o contrato.</Vazio>
        ) : list.length === 0 ? (
          <Vazio compacto cena={st === "alta" && !q ? "alta" : "escuta"} titulo={q ? "Ninguém com essa busca" : st === "alta" ? "Ninguém de alta" : "Ninguém em atendimento"}
            acao={q ? <button type="button" className="btn sm" onClick={limpar}>Limpar a busca</button> : undefined} />
        ) : (
          <div className="table-scroll lista-pac">
            <table className="t">
              <thead><tr><th>Paciente</th><th>Próxima sessão</th>{colQuest && <th>Questionário</th>}{colAtraso && <th className="r">Em atraso</th>}<th className="hide-sm">Última</th><th><span className="sr-only">Ficha</span></th></tr></thead>
              <tbody>
                {list.map((p) => (
                  <tr key={p.id} className="click" onClick={() => navigate(`/pacientes/${p.id}`)}>
                    <td>
                      <div className="name-cell">
                        <Avatar nome={p.nome} />
                        <div className="col" style={{ gap: 0, minWidth: 0 }}>
                          <span className="row" style={{ gap: "4px 6px", flexWrap: "wrap" }}>
                            <a className="nm" href={`/pacientes/${p.id}`} onClick={(e) => { e.stopPropagation(); onLink(`/pacientes/${p.id}`)(e); }}>{p.nome}</a>
                            {p.alerta === "risco" && <Chip tone="bad" dot>Atenção</Chip>}
                            {p.fora_trajetoria && <span title="Melhorando menos que o esperado: veja a aba Medidas"><Chip tone="warn">Fora da trajetória</Chip></span>}
                            {p.status === "alta" && <Chip tone="outline">Alta</Chip>}
                            {p.acesso === "ativo" && <Chip tone="ok">Com acesso</Chip>}
                            {p.acesso === "convidado" && <Chip tone="outline">Convidado</Chip>}
                            {p.acesso === "vencido" && <Chip tone="warn">Convite vencido</Chip>}
                            {p.registros_novos > 0 && <Chip tone="brand">{p.registros_novos === 1 ? "1 registro novo" : `${p.registros_novos} registros novos`}</Chip>}
                            {!!p.tarefas_pendentes && (
                              <a className="tq-sinal" href={`/pacientes/${p.id}?aba=tarefas`} onClick={(e) => { e.stopPropagation(); onLink(`/pacientes/${p.id}?aba=tarefas`)(e); }}>
                                <Chip tone={p.tarefas_atrasadas ? "warn" : "outline"}>{p.tarefas_atrasadas
                                  ? (p.tarefas_atrasadas === 1 ? "1 tarefa atrasada" : `${p.tarefas_atrasadas} tarefas atrasadas`)
                                  : (p.tarefas_pendentes === 1 ? "1 tarefa pendente" : `${p.tarefas_pendentes} tarefas pendentes`)}</Chip>
                              </a>
                            )}
                          </span>
                          <span className="sub ellipsis" style={{ maxWidth: 300 }}>{acesso.clinico(p.id)
                            ? <>{ab.varias && <b style={{ fontWeight: 500, marginRight: 8 }}>{ab.nome(p.abordagem)}</b>}{p.demanda || "Demanda a definir"}</>
                            : p.telefone}</span>
                        </div>
                      </div>
                    </td>
                    <td className="num" style={{ whiteSpace: "nowrap" }}>{p.proxima ? when(p.proxima, ov.agora) : <span className="faint">Nada marcado</span>}</td>
                    {colQuest && <td>
                      {acesso.clinico(p.id) && <div className="row" style={{ gap: 8 }}>
                        {p.pontos.length === 0 && !ab.lista?.find((a) => a.chave === p.abordagem)?.recursos.questionarios ? <span className="tiny faint">não usa</span> : <Spark points={p.pontos} tipo={p.escala} />}
                        {p.pontos.length > 0 && <span className="small" style={{ whiteSpace: "nowrap" }}><b className="num">{p.pontos[p.pontos.length - 1]}</b> <span className="muted">{p.escala}, {faixa(p.escala, p.pontos[p.pontos.length - 1])}</span></span>}
                      </div>}
                    </td>}
                    {colAtraso && <td className="r num">{p.em_aberto > 0 ? <span style={{ color: "var(--bad)", fontWeight: 600 }}>{money(p.em_aberto)}</span> : <span className="faint">0</span>}</td>}
                    <td className="hide-sm small muted" style={{ whiteSpace: "nowrap" }}>{p.ultima ? ago(p.ultima, ov.agora) : "ainda não veio"}</td>
                    <td className="r"><a className="btn sm" href={`/pacientes/${p.id}`} onClick={(e) => { e.stopPropagation(); onLink(`/pacientes/${p.id}`)(e); }}>Abrir ficha</a></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
    </>
  );
}

const ETAPAS = ["Pessoa e contato", "Endereço e apoio", "Atendimento"];

/** A new patient who starts now, or who waits on the list because the agenda is full. The same sign-up either
 *  way, in three steps; the waiting one becomes a patient with it when a slot opens. */
function NewPatient({ inicial, onClose, valor, dias }: { inicial: "agora" | "espera"; onClose: () => void; valor: number; dias?: number[] }) {
  const act = useAction();
  const toast = useToast();
  const ab = useAbordagens();
  const { ov, user } = useApp();
  const acesso = useAcesso();
  const modo = inicial;  // where it was opened from: Pacientes (a patient) or Em espera (the waiting list)
  const vazio = useState(() => ({ nome: "", telefone: "", cpf: "", email: "", nascimento: "", demanda: "", frequencia: "semanal", valor: String(valor), escala: "PHQ-9", abordagem: "", preferencia: "", modalidade: "" as Modalidade, disponibilidade: {} as Disponibilidade, ...CONTATO_VAZIO }))[0];
  // a sign-up left halfway (closed by mistake, or stopped in the middle) opens where it was, in this browser only
  const chave = `paciente:${user?.slug}:${user?.id}:${modo}`;
  const [rasc, setRasc] = useState(() => lerRascunho<{ f: typeof vazio; etapa: number }>(chave));
  const [etapa, setEtapa] = useState(() => Math.min(rasc?.dados.etapa ?? 0, ETAPAS.length - 1));
  const [f, setF] = useState(() => (rasc ? { ...vazio, ...rasc.dados.f } : vazio));
  const preenchido = JSON.stringify(f) !== JSON.stringify(vazio);
  useEffect(() => { guardarRascunho(chave, preenchido ? { f, etapa } : null); }, [chave, f, etapa, preenchido]);
  const zerar = () => { setF(vazio); setEtapa(0); setRasc(null); };
  const fechar = () => {
    if (preenchido) toast("O cadastro ficou guardado neste aparelho. Em Novo paciente, ele continua de onde parou.");
    onClose();
  };
  const setC = <K extends keyof Contato>(k: K, v: Contato[K]) => setF((x) => ({ ...x, [k]: v }));
  const cfg = ab.lista?.find((a) => a.chave === f.abordagem) ?? ab.lista?.[0];
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  const espera = modo === "espera";
  // what is missing so far: the first step checks the person, the second also the emergency contact. Required: the
  // full name, the mobile and the CPF (the waiting list goes without the CPF); the rest can be filled in later
  const exigir = { cpf: !espera };
  const faltaAte = (e: number) => pendencias({ ...f, emergencia_telefone: e >= 1 ? f.emergencia_telefone : "" }, exigir);
  const falta = faltaAte(etapa);
  const ultima = etapa === ETAPAS.length - 1;
  const save = async () => {
    if (pendencias(f, exigir)) return;
    if (espera) {
      const { nome, telefone, preferencia: _p, ...dados } = f;
      const preferencia = resumoDisponibilidade(f.disponibilidade).join(", ");
      if (await act(() => api.post("/waitlist", { nome, telefone, preferencia, dados: { ...dados, valor: String(dados.valor).trim() } }), `${nome} está na lista de espera.`) !== null) {
        guardarRascunho(chave, null); onClose(); navigate("/pacientes?aba=espera", true);
      }
      return;
    }
    const { preferencia: _p, ...dados } = f;
    const r = await act(() => api.post<{ id: number }>("/patients", { ...dados, valor: String(f.valor).trim() }), `Cadastro de ${f.nome.trim()} feito.`);
    // the patient's page opens with the welcome message ready for the psychologist's own WhatsApp
    if (r) { guardarRascunho(chave, null); onClose(); navigate(`/pacientes/${r.id}?whatsapp=boas-vindas`); }
  };
  const etapas = (
    <ol className="etapas" aria-label="Etapas do cadastro">
      {ETAPAS.map((t, i) => (
        <li key={t} className={i === etapa ? "on" : i < etapa ? "feita" : ""} aria-current={i === etapa ? "step" : undefined}>
          <button type="button" className="linkbtn mudo" style={{ display: "inline-flex", gap: 6, alignItems: "center", color: "inherit", fontWeight: "inherit" }}
            disabled={i > etapa && !!faltaAte(i - 1)} onClick={() => setEtapa(i)}><span className="n">{i + 1}</span>{t}</button>
        </li>
      ))}
    </ol>
  );
  return (
    <Drawer centro title={espera ? "Pôr na lista de espera" : "Novo paciente"} sub={etapas} onClose={fechar}
      footer={<>
        {etapa === 0 ? <button type="button" className="btn" onClick={fechar}>Cancelar</button> : <button type="button" className="btn" onClick={() => setEtapa(etapa - 1)}>Voltar</button>}
        <div className="row" style={{ gap: 10 }}>
          {falta && <span className="small muted">{falta}</span>}
          {ultima
            ? <button type="button" className="btn primary" disabled={!!falta} onClick={save}>{espera ? "Pôr na lista de espera" : "Cadastrar paciente"}</button>
            : <button type="button" className="btn primary" disabled={!!falta} onClick={() => setEtapa(etapa + 1)}>Continuar</button>}
        </div>
      </>}>
      {rasc && (
        <p className="note small row wrap" role="status" style={{ gap: 8, margin: "0 0 12px" }}>
          <span className="grow">Continuando o cadastro que ficou pela metade, guardado em {new Date(rasc.em).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}.</span>
          <button type="button" className="btn sm ghost" onClick={zerar}>Começar do zero</button>
        </p>
      )}
      <div className="form" key={etapa}>
        {etapa === 0 && <>
          <p className="etapa-t">Comece pelo essencial</p>
          <Field label="Nome completo" obrigatorio><input className="input" value={f.nome} onChange={set("nome")} autoFocus aria-required /></Field>
          <div className="tres">
            <Celular label="Celular (WhatsApp)" marcar value={f.telefone} onChange={(v) => setF((x) => ({ ...x, telefone: v }))} />
            <Cpf value={f.cpf} obrigatorio={!espera} onChange={(v) => setF((x) => ({ ...x, cpf: v }))} />
            <Field label="E-mail"><input className="input" type="email" value={f.email} onChange={set("email")} /></Field>
          </div>
          <div className="tres">
            <Pessoa f={f} set={setC} />
            <Field label="Nascimento"><input className="input" type="date" min="1900-01-01" max={ov?.agora.slice(0, 10)} value={f.nascimento} onChange={set("nascimento")} /></Field>
          </div>
          <Formacao f={f} set={setC} />
          <PreferenciaContato f={f} set={setC} />
          <p className="small muted legenda-obrig"><i className="obrig" aria-hidden>*</i> Obrigatório. O resto é opcional: dá para avançar sem preencher e completar depois, no cadastro do paciente.</p>
        </>}
        {etapa === 1 && <>
          <p className="etapa-t">Onde mora e a quem chamar</p>
          <Endereco f={f} set={setC} />
          <Emergencia f={f} set={setC} />
          <p className="small muted legenda-obrig">Nada aqui é obrigatório: dá para avançar sem preencher.</p>
        </>}
        {etapa === 2 && <>
          <p className="etapa-t">Como vai ser o atendimento</p>
          {(acesso.clinico() || espera) && <Field label="Demanda inicial"><textarea className="input" rows={2} value={f.demanda} onChange={set("demanda")} autoFocus /></Field>}
          <TipoPaciente f={f} set={setC} />
          <ModalidadeCampo value={f.modalidade} onChange={(v) => setF((x) => ({ ...x, modalidade: v }))} />
          <DisponibilidadeCampo value={f.disponibilidade} dias={dias} onChange={(v) => setF((x) => ({ ...x, disponibilidade: v }))} />
          <Pagamento f={f} set={setC}
            frequencia={<Field label="Frequência"><select className="input" value={f.frequencia} onChange={set("frequencia")}>{FREQUENCIAS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>}
            valor={<Field label="Valor por sessão (R$)"><input className="input" inputMode="decimal" value={f.valor} onChange={set("valor")} /></Field>} />
          {ab.varias && (
            <Field label="Abordagem" hint={cfg?.resumo}>
              <select className="input" value={f.abordagem || cfg?.chave} onChange={set("abordagem")}>
                {ab.lista!.map((a) => <option key={a.chave} value={a.chave}>{a.nome}</option>)}
              </select>
            </Field>
          )}
          <p className="small muted legenda-obrig">Nada aqui é obrigatório: dá para {espera ? "pôr na lista" : "cadastrar"} sem preencher.</p>
        </>}
      </div>
    </Drawer>
  );
}

function WaitList({ data: todos, q, onNovo }: { data: Waiting[]; q: string; onNovo: () => void }) {
  const loc = useLocation();
  const { ov } = useApp();
  const act = useAction();
  const preW = Number(loc.params.get("w")) || null;
  const preH = loc.params.get("h") ?? "";
  const [open, setOpen] = useState<number | null>(preW);
  const [dia, setDia] = useState(preH.slice(0, 10));
  const [hora, setHora] = useState(preH.slice(11, 16));
  if (!ov) return <Loading />;
  const norm = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const data = todos.filter((w) => !q || norm(w.nome + " " + (w.preferencia || "")).includes(norm(q)));

  return (
    <>
          {todos.length > 0 && <p className="small muted" style={{ margin: "8px 0 0" }}>{todos.length === 1 ? "1 pessoa, por ordem de chegada." : `${todos.length} pessoas, por ordem de chegada.`}</p>}
          {todos.length === 0 ? (
            <Vazio cena="em-espera" titulo="Ninguém esperando" acao={<button type="button" className="btn primary" onClick={onNovo}><Plus size={16} />Pôr na lista de espera</button>}>
              Quando a agenda estiver cheia, cadastre aqui quem quer começar.</Vazio>
          ) : data.length === 0 ? (
            <Vazio compacto cena="em-espera" titulo="Ninguém com essa busca" />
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
                      {w.origem === "pagina" && (w.tipo || w.frequencia) && <a className="chip outline" href={`/agenda?aba=pedidos&p=${w.id}`} onClick={onLink(`/agenda?aba=pedidos&p=${w.id}`)}>
                        {w.tipo === "recorrente" ? (w.frequencia === "unica" ? "Paciente: sessão extra" : "Paciente: novo horário fixo") : ({ semanal: "Quer horário fixo toda semana", quinzenal: "Quer a cada 15 dias", unica: "Só a primeira conversa" } as Record<string, string>)[w.frequencia ?? ""] ?? "Ver o pedido"}</a>}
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
                    {w.tipo === "recorrente" ? (
                      // already in care: never a second record; the request is answered (and the patient confirmed) in Pedidos do site
                      <a className="btn sm primary" href={`/agenda?aba=pedidos&p=${w.id}`} onClick={onLink(`/agenda?aba=pedidos&p=${w.id}`)}>Responder em Pedidos do site</a>
                    ) : <>
                      {pediu && <button type="button" className="btn sm primary" onClick={async () => { const r = await act(() => api.post<{ patient_id: number }>(`/waitlist/${w.id}/agendar`, {}), `${w.nome} marcada ${when(pediu, ov.agora)} e cadastrada.`); if (r) navigate(`/pacientes/${r.patient_id}`); }}>Confirmar o horário</button>}
                      <button type="button" className="btn sm" onClick={() => setOpen(open === w.id ? null : w.id)}>{pediu ? "Outro horário" : "Marcar horário"}</button>
                      <button type="button" className="btn sm" onClick={async () => { const r = await act(() => api.post<{ patient_id: number }>(`/waitlist/${w.id}/cadastrar`, {}), `${w.nome} agora está em atendimento.`); if (r) navigate(`/pacientes/${r.patient_id}`); }}>Começar sem horário</button>
                    </>}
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
                        <span className="tiny muted">Ela vira paciente e recebe o acesso à clínica.</span>
                      </div>
                    </div>
                  )}
                </li>
                );
              })}
            </ol>
          )}
    </>
  );
}
