/** The psychologist's side of what happens around each session, inside the patient's page: tasks and questionnaires sent
 *  to the app, measures (the results, the daily questions and how each session felt), the safety plan, documents and the
 *  discharge. */
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { Check, ClipboardList, FileText, ListChecks, Pause, Play, Plus, Send, Undo2, X } from "lucide-react";
import { useApp } from "../App";
import { api } from "../lib/api";
import { enderecoPublico } from "../lib/marca";
import { ago, dm, first, money, monthName, parse, plural } from "../lib/format";
import { navigate, onLink } from "../lib/router";
import { Chip, Drawer, Field, Loading, useAction, useData } from "../components/ui";
import { ScaleChart } from "./Patient";
import { PLANO_PASSOS, PlanoForm } from "./Jornada";
import type { Medida, Patient, PlanoCampos, Scale, ScaleDef, Task, TipoDoc } from "../lib/types";
import { Vazio } from "../components/ui";
import { Cena, Icone } from "../components/Desenhos";
import { linkWhatsapp, numeroWhatsapp } from "../components/WhatsApp";

/* ---------------------------------------------------------------- tasks and questionnaires */
// Everything the patient has to do between sessions lives here, inside the patient: what was sent, how it is going,
// and sending more. The patient gets each item as a pending one in the app (never as a WhatsApp chore).
type Modo = "tarefa" | "questionario";
type Filtro = "pendentes" | "feitas" | "todas";

/** Where an item stands: overdue first, then due today, then the rest of what is pending, then what is done. */
function situacao(t: Task, hoje: string): { rotulo: string; tom: "ok" | "warn" | "bad" | "outline"; peso: number } {
  if (t.feita_em) return { rotulo: t.questionario ? "Respondido" : "Feita", tom: "ok", peso: 3 };
  if (t.prazo && t.prazo < hoje) return { rotulo: "Atrasada", tom: "bad", peso: 0 };
  if (t.prazo === hoje) return { rotulo: "Vence hoje", tom: "warn", peso: 1 };
  return { rotulo: "Pendente", tom: "outline", peso: 2 };
}

function ordenar(lista: Task[], hoje: string): Task[] {
  return [...lista].sort((a, b) => {
    if (a.feita_em || b.feita_em) return a.feita_em && b.feita_em ? b.feita_em.localeCompare(a.feita_em) : a.feita_em ? 1 : -1;
    const pa = situacao(a, hoje).peso, pb = situacao(b, hoje).peso;
    if (pa !== pb) return pa - pb;
    if (a.prazo !== b.prazo) return !a.prazo ? 1 : !b.prazo ? -1 : a.prazo.localeCompare(b.prazo);
    return b.enviada_em.localeCompare(a.enviada_em);
  });
}

const amanha = (hoje: string) => { const d = parse(hoje); d.setDate(d.getDate() + 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

export function TabTarefas({ p, now, modoInicial }: { p: Patient; now: string; modoInicial: Modo }) {
  const { ov } = useApp();
  const { data: cat } = useData<Record<string, ScaleDef>>("/scales");
  const hoje = now.slice(0, 10);
  const pendentes = p.tarefas.filter((t) => !t.feita_em);
  const [filtro, setFiltro] = useState<Filtro>(pendentes.length || !p.tarefas.length ? "pendentes" : "todas");
  const [modo, setModo] = useState<Modo>(modoInicial);
  const [criar, setCriar] = useState(false);
  const [mais, setMais] = useState(false);
  const enviar = useRef<HTMLElement>(null);
  // coming from Medidas to send a questionnaire: on one column the sender is below the list, so it comes into view
  useEffect(() => {
    if (modoInicial === "questionario" && window.matchMedia?.("(max-width: 900px)").matches) enviar.current?.scrollIntoView({ block: "start" });
  }, [modoInicial]);
  const contagem: Record<Filtro, number> = { pendentes: pendentes.length, feitas: p.tarefas.length - pendentes.length, todas: p.tarefas.length };
  const lista = ordenar(p.tarefas.filter((t) => filtro === "todas" || (filtro === "feitas" ? t.feita_em : !t.feita_em)), hoje);
  const visiveis = mais ? lista : lista.slice(0, 12);
  const acesso = ov ? enderecoPublico(ov.perfil.slug, ov.perfil.dominio) : location.origin;
  const nome = first(p.nome);
  return (
    <div className="grid g-wide" style={{ alignItems: "start" }}>
      <section className="card col" style={{ gap: 12 }} aria-labelledby="tq-enviados">
        <div className="card-h" style={{ marginBottom: 0 }}>
          <h2 className="h3" id="tq-enviados">Enviados para {nome}</h2>
          {p.tarefas.length > 0 && (
            <div className="toggle-row" role="group" aria-label="Mostrar">
              {(["pendentes", "feitas", "todas"] as const).map((k) => (
                <button key={k} type="button" className={`opt ${filtro === k ? "on" : ""}`} aria-pressed={filtro === k} onClick={() => { setFiltro(k); setMais(false); }}>
                  {k === "pendentes" ? "Pendentes" : k === "feitas" ? "Feitas" : "Todas"}<span className="n">{contagem[k]}</span>
                </button>
              ))}
            </div>
          )}
        </div>
        {p.status !== "alta" && p.acesso.estado !== "ativo" && (
          <p className="note brand small">{p.acesso.estado === "convidado"
            ? `${nome} já recebeu o convite, mas ainda não criou a conta. O que você enviar fica guardado e aparece no app assim que a conta for criada.`
            : `${nome} ainda não tem acesso ao app. O que você enviar fica guardado e aparece lá quando a conta for criada. O convite sai pelo botão "Convidar para o consultório", aqui em cima.`}</p>
        )}
        {p.tarefas.length === 0 ? (
          <Vazio compacto cena="tarefas" titulo="Nada enviado ainda">O que ficar combinado na sessão vai para o app de {nome} como pendência. {nome} marca quando fizer, e você acompanha por aqui.</Vazio>
        ) : lista.length === 0 ? (
          <Vazio compacto cena="tarefas" titulo={filtro === "pendentes" ? "Nada pendente" : "Nada feito ainda"}>
            {filtro === "pendentes" ? `Tudo o que foi enviado para ${nome} já foi feito.` : `Quando ${nome} fizer uma tarefa ou responder um questionário, aparece aqui.`}</Vazio>
        ) : (
          <>
            <ul className="tq-lista">{visiveis.map((t) => <ItemEnviado key={t.id} t={t} p={p} cat={cat} hoje={hoje} now={now} acesso={acesso} />)}</ul>
            {lista.length > visiveis.length && <div><button type="button" className="btn sm ghost" onClick={() => setMais(true)}>Ver mais {lista.length - visiveis.length}</button></div>}
          </>
        )}
      </section>
      <section className="card col" style={{ gap: 14 }} ref={enviar} aria-labelledby="tq-enviar">
        <h2 className="h3" id="tq-enviar">Enviar para {nome}</h2>
        {p.status === "alta" ? (
          <p className="small muted">{nome} teve alta. Para enviar algo novo, retome o atendimento na aba Cadastro.</p>
        ) : (
          <>
            <div className="toggle-row" role="group" aria-label="O que enviar">
              <button type="button" className={`opt ${modo === "tarefa" ? "on" : ""}`} aria-pressed={modo === "tarefa"} onClick={() => setModo("tarefa")}><ListChecks size={14} style={{ verticalAlign: -2, marginRight: 6 }} />Tarefa</button>
              <button type="button" className={`opt ${modo === "questionario" ? "on" : ""}`} aria-pressed={modo === "questionario"} onClick={() => setModo("questionario")}><ClipboardList size={14} style={{ verticalAlign: -2, marginRight: 6 }} />Questionário</button>
            </div>
            {modo === "tarefa" ? <EnviarTarefa p={p} now={now} />
              : cat ? <EnviarQuestionario p={p} cat={cat} onCriar={() => setCriar(true)} /> : <Loading />}
          </>
        )}
      </section>
      {criar && <CriarQuestionario onClose={() => setCriar(false)} />}
    </div>
  );
}

/** One thing sent: what it is, where it stands, the answer or the result, and what can be done about it. */
function ItemEnviado({ t, p, cat, hoje, now, acesso }: { t: Task; p: Patient; cat: Record<string, ScaleDef> | null; hoje: string; now: string; acesso: string }) {
  const act = useAction();
  const [cancelar, setCancelar] = useState(false);
  const nome = first(p.nome);
  const def = t.questionario ? cat?.[t.questionario] : undefined;
  const ehQ = !!t.questionario;
  const titulo = ehQ ? def?.nome ?? t.titulo.replace(/^Responder /, "") : t.titulo;
  const s = situacao(t, hoje);
  // the answer that closed it: the one given between sending and done (a questionnaire marked by hand has none)
  const res = ehQ && t.feita_em ? p.escalas.filter((e) => e.tipo === t.questionario && e.data >= t.enviada_em.slice(0, 10) && e.data <= t.feita_em!.slice(0, 10)).at(-1) : undefined;
  const prazo = !t.feita_em && t.prazo ? (t.prazo < hoje ? `venceu em ${dm(t.prazo)}` : t.prazo === hoje ? "" : t.prazo === amanha(hoje) ? "vence amanhã" : `vence em ${dm(t.prazo)}`) : "";
  const meta = t.feita_em
    ? `${ehQ ? "Respondido" : "Feita"} em ${dm(t.feita_em)}${t.feita_por === "psi" ? ", marcada por você" : ""}`
    : `${ehQ ? "Questionário enviado" : "Tarefa enviada"} ${ago(t.enviada_em, now)}`;
  const lembrete = ehQ
    ? `Oi, ${nome}! Passando para lembrar do questionário ${titulo}, que está esperando por você no seu acesso. Leva poucos minutos:\n${acesso}`
    : `Oi, ${nome}! Passando para lembrar da tarefa "${t.titulo}"${t.prazo ? `, combinada para até ${dm(t.prazo)}` : ""}. Ela está no seu acesso:\n${acesso}`;
  const temZap = !!numeroWhatsapp(p.telefone);
  const medidas = `/pacientes/${p.id}?aba=medidas`;
  return (
    <li className={`tq-item ${t.feita_em ? "feita" : ""}`}>
      <span className="tq-ico" aria-hidden="true">{t.feita_em ? <Check size={16} /> : ehQ ? <ClipboardList size={16} /> : <ListChecks size={16} />}</span>
      <div className="tq-corpo">
        <div className="tq-topo">
          <b>{titulo}</b>
          <Chip tone={s.tom}>{s.rotulo}</Chip>
        </div>
        {t.descricao && <p className="tq-desc">{t.descricao}</p>}
        <span className="tq-meta">{meta}{prazo && <>, <span className={t.prazo! < hoje ? "atraso" : undefined}>{prazo}</span></>}</span>
        {t.resposta && <p className="tq-resp"><span className="muted">Comentário de {nome}: </span>{t.resposta}</p>}
        {res && def && (
          <div className="tq-res">
            {def.max > 0 ? <b className="num">{res.pontos} pontos</b> : <span>Respostas escritas</span>}
            {res.faixa && <Chip tone={tom(def, res.faixa)}>{res.faixa}</Chip>}
            <a href={medidas} onClick={onLink(medidas)}>{def.max > 0 ? "Ver nos gráficos" : "Ver as respostas"}</a>
          </div>
        )}
        {!t.feita_em && !cancelar && (
          <div className="tq-acoes">
            {!ehQ && <button type="button" className="btn sm" onClick={() => act(() => api.patch(`/tasks/${t.id}`, { feita: true }), "Marcada como feita.")}><Check size={14} />Marcar como feita</button>}
            {temZap
              ? <a className="btn sm" href={linkWhatsapp(p.telefone, lembrete)} target="_blank" rel="noopener noreferrer"><Icone nome="contato-whatsapp" size={15} />Lembrar pelo WhatsApp</a>
              : <button type="button" className="btn sm" disabled title="Sem WhatsApp no cadastro"><Icone nome="contato-whatsapp" size={15} />Lembrar pelo WhatsApp</button>}
            <button type="button" className="btn sm ghost" onClick={() => setCancelar(true)}>Cancelar</button>
          </div>
        )}
        {cancelar && (
          <div className="confirm" role="group" aria-label="Cancelar o envio">
            <span className="small">Cancelar {ehQ ? (def?.proprio ? `o questionário "${titulo}"` : `o ${titulo}`) : `"${t.titulo}"`}? Sai do app de {nome} agora.</span>
            <div className="row wrap" style={{ gap: 6 }}>
              <button type="button" className="btn sm danger" autoFocus onClick={() => act(() => api.del(`/tasks/${t.id}`), ehQ ? "Questionário cancelado." : "Tarefa cancelada.")}>{ehQ ? "Cancelar o questionário" : "Cancelar a tarefa"}</button>
              <button type="button" className="btn sm ghost" onClick={() => setCancelar(false)}>Voltar</button>
            </div>
          </div>
        )}
        {t.feita_em && t.feita_por === "psi" && (
          <div className="tq-acoes"><button type="button" className="btn sm ghost" onClick={() => act(() => api.patch(`/tasks/${t.id}`, { feita: false }), "Voltou para pendente.")}><Undo2 size={14} />Desfazer</button></div>
        )}
      </div>
    </li>
  );
}

function EnviarTarefa({ p, now }: { p: Patient; now: string }) {
  const act = useAction();
  const hoje = now.slice(0, 10);
  const modelos = p.config.tarefas;
  const [mod, setMod] = useState(modelos.length ? 0 : -1);
  const [titulo, setTitulo] = useState(modelos[0]?.titulo ?? "");
  const [desc, setDesc] = useState(modelos[0]?.descricao ?? "");
  const [prazo, setPrazo] = useState("");
  const form = mod >= 0 ? p.config.registros.find((r) => r.chave === modelos[mod]?.registro) : undefined;
  const escolher = (i: number) => { setMod(i); setTitulo(i >= 0 ? modelos[i].titulo : ""); setDesc(i >= 0 ? modelos[i].descricao : ""); };
  // the natural deadline for something agreed in session: the next one (one later today is the session at hand)
  const proxima = p.sessoes.filter((s) => ["agendada", "confirmada"].includes(s.status) && s.inicio.slice(0, 10) > hoje).sort((a, b) => a.inicio.localeCompare(b.inicio))[0];
  // a template renamed is a task of one's own: its form no longer marks it done
  const mudarTitulo = (v: string) => { setTitulo(v); if (mod >= 0 && v !== modelos[mod].titulo) setMod(-1); };
  const enviar = async () => {
    const r = await act(() => api.post("/tasks", { patient_id: p.id, titulo, descricao: desc, prazo: prazo || null }), `Tarefa enviada. Já aparece no app de ${first(p.nome)}.`);
    if (r !== null) { escolher(modelos.length ? 0 : -1); setPrazo(""); }  // a clean form: the same task is not sent twice by mistake
  };
  return (
    <div className="form">
      {!p.config.recursos.tarefas && <p className="small muted">Em {p.config.curto} não há tarefas por padrão. Envie só se fizer sentido no processo.</p>}
      {modelos.length > 0 && (
        <Field label={`Modelo de ${p.config.curto}`} hint={form ? `No celular, abre o formulário "${form.nome}". A tarefa conta como feita quando ele chega.` : undefined}>
          <select className="input" value={mod} onChange={(e) => escolher(Number(e.target.value))}>
            {modelos.map((t, i) => <option key={t.titulo} value={i}>{t.titulo}</option>)}
            <option value={-1}>Outra tarefa</option>
          </select>
        </Field>
      )}
      <Field label="Título"><input className="input" maxLength={200} value={titulo} onChange={(e) => mudarTitulo(e.target.value)} /></Field>
      <Field label="Como fazer"><textarea className="input" rows={3} value={desc} onChange={(e) => setDesc(e.target.value)} /></Field>
      <div className="col" style={{ gap: 8 }}>
        <Field label="Prazo (opcional)"><input className="input" type="date" min={hoje} value={prazo} onChange={(e) => setPrazo(e.target.value)} /></Field>
        {(proxima || prazo) && (
          <div className="row wrap tq-prazos" style={{ gap: 6 }}>
            {proxima && <button type="button" className="btn sm" aria-pressed={prazo === proxima.inicio.slice(0, 10)} onClick={() => setPrazo(proxima.inicio.slice(0, 10))}>Até a próxima sessão, {dm(proxima.inicio)}</button>}
            {prazo && <button type="button" className="btn sm ghost" onClick={() => setPrazo("")}>Sem prazo</button>}
          </div>
        )}
      </div>
      <div><button type="button" className="btn primary" disabled={!titulo.trim() || (!!prazo && prazo < hoje)} onClick={enviar}><Send size={15} />Enviar para o celular</button></div>
    </div>
  );
}

function EnviarQuestionario({ p, cat, onCriar }: { p: Patient; cat: Record<string, ScaleDef>; onCriar: () => void }) {
  const act = useAction();
  const sugeridos = p.questionarios_sugeridos.filter((k) => cat[k]);
  const outros = Object.values(cat).filter((d) => !d.proprio && !sugeridos.includes(d.chave));
  const proprios = Object.values(cat).filter((d) => d.proprio && !d.arquivado);
  const pend = (k: string) => p.tarefas.find((t) => !t.feita_em && t.questionario === k);
  const linha = (d: ScaleDef) => {
    const espera = pend(d.chave);
    const ult = [...p.escalas].reverse().find((e) => e.tipo === d.chave);
    return (
      <div key={d.chave} className="q-linha">
        <div className="col" style={{ gap: 0, minWidth: 0 }}>
          <b>{d.nome}</b>
          <span className="small muted">{[d.sobre, plural(d.itens.length, "pergunta", "perguntas")].filter(Boolean).join(", ")}{ult ? `. Última resposta em ${dm(ult.data)}` : ""}</span>
        </div>
        {espera ? <span className="chip">Esperando desde {dm(espera.enviada_em)}</span>
          : <button type="button" className="btn sm" aria-label={`Enviar o ${d.nome}`} onClick={() => act(() => api.post(`/patients/${p.id}/questionarios`, { chave: d.chave }), `${d.proprio ? `Questionário "${d.nome}"` : d.nome} enviado. Já aparece como pendência no app de ${first(p.nome)}.`)}><Send size={14} />Enviar</button>}
      </div>
    );
  };
  return (
    <div className="col" style={{ gap: 14 }}>
      <div className="row wrap" style={{ justifyContent: "space-between", gap: 10 }}>
        <span className="small muted" style={{ flex: "1 1 200px" }}>Vai para o app de {first(p.nome)} como pendência, e o resultado aparece em Medidas.</span>
        <button type="button" className="btn sm" onClick={onCriar}><Plus size={14} />Criar questionário</button>
      </div>
      {sugeridos.length > 0 && <div className="col" style={{ gap: 4 }}><span className="eyebrow-s">Indicados para {p.config.curto}</span>{sugeridos.map((k) => linha(cat[k]))}</div>}
      {proprios.length > 0 && <div className="col" style={{ gap: 4 }}><span className="eyebrow-s">Criados por você</span>{proprios.map(linha)}</div>}
      {outros.length > 0 && (
        <details className="q-mais" open={sugeridos.length === 0}>
          <summary className="eyebrow-s">{sugeridos.length ? "Outros prontos" : "Prontos"}</summary>
          <div className="col" style={{ gap: 4 }}>{outros.map(linha)}</div>
        </details>
      )}
      <p className="tiny muted">Os prontos são de domínio público, na versão validada no Brasil, e servem para triagem e acompanhamento: não substituem uma avaliação psicológica. Testes psicológicos do SATEPSI não entram aqui, porque são de uso restrito e têm regras próprias de aplicação.</p>
    </div>
  );
}

/* ---------------------------------------------------------------- measures */
export function TabMedidas({ p }: { p: Patient }) {
  const { data: cat } = useData<Record<string, ScaleDef>>("/scales");
  const respondidos = [...new Set(p.escalas.map((e) => e.tipo))];
  const esperando = p.tarefas.filter((t) => !t.feita_em && t.questionario);
  const nome = first(p.nome);
  const enviar = () => navigate(`/pacientes/${p.id}?aba=questionarios`, true);
  const botao = <button type="button" className="btn sm primary" onClick={enviar}><Send size={14} />Enviar questionário</button>;
  return (
    <>
      <section className="card col" style={{ gap: 8 }}>
        <div className="card-h" style={{ marginBottom: 0 }}><h2 className="h3">Para que servem</h2>{botao}</div>
        <p className="small muted">Questionários breves mostram, em números, como {nome} está entre as sessões. Ajudam a perceber uma piora cedo, a ver o caminho ao longo das semanas e a conversar sobre o processo. {nome} responde no app, onde o questionário aparece como pendência, e o resultado chega aqui.</p>
        {esperando.length > 0 && cat && (
          <p className="small"><b>Esperando resposta:</b> {esperando.map((t) => `${cat[t.questionario!]?.nome ?? t.titulo.replace(/^Responder /, "")}, desde ${dm(t.enviada_em)}`).join("; ")}.</p>
        )}
      </section>
      {p.trajetoria && (
        <div className="note col" style={{ gap: 4 }}>
          <b>{nome} está melhorando menos que o esperado.</b>
          <span>O {p.escala} foi de {p.trajetoria.inicio} para {p.trajetoria.atual} em {p.trajetoria.semanas} semanas, menos de 20% de queda. Vale conversar com {nome} sobre como sente o processo, rever a formulação e os objetivos, ou pensar num encaminhamento. É um lembrete para olhar, não um diagnóstico.</span>
          <div><a className="btn sm" href={`/pacientes/${p.id}?aba=formulacao`} onClick={onLink(`/pacientes/${p.id}?aba=formulacao`)}>Abrir a formulação</a></div>
        </div>
      )}
      {!cat ? <section className="card"><Loading /></section>
        : respondidos.filter((t) => cat[t]).length === 0 ? (
          <section className="card"><Vazio compacto cena="medidas" titulo="Nenhum questionário respondido ainda" acao={botao}>Quando {nome} responder no app, o resultado e o gráfico aparecem aqui.</Vazio></section>
        ) : respondidos.map((t) => cat[t] && <Resultados key={t} d={cat[t]} list={p.escalas.filter((e) => e.tipo === t)} />)}
      <PerguntasDoDia p={p} />
      {(p.retorno_na_abordagem || p.retornos.length > 0) && <Retornos p={p} />}
    </>
  );
}

/* the patient's own daily questions, 0 to 10, answered on the phone once a day (at most 3 at a time) */
function PerguntasDoDia({ p }: { p: Patient }) {
  const act = useAction();
  const VAZIA = { pergunta: "", rotulo_min: "nada", rotulo_max: "muito" };
  const [f, setF] = useState(VAZIA);
  const nome = first(p.nome);
  const ativas = p.medidas.filter((m) => m.ativa);
  const sugestoes = p.config.medidas.filter((s) => !p.medidas.some((m) => m.pergunta === s.pergunta));
  const criar = async (x: typeof f) => { if (await act(() => api.post(`/patients/${p.id}/medidas`, x), `Pergunta criada. Já aparece no app de ${nome}.`)) setF(VAZIA); };
  return (
    <section className="card col" style={{ gap: 12 }} aria-labelledby="perguntas-dia">
      <div className="card-h" style={{ marginBottom: 0 }}>
        <h2 className="h3" id="perguntas-dia">Perguntas do dia</h2>
        <span className="small muted">{ativas.length} de 3 ativas</span>
      </div>
      <p className="small muted">Até três perguntas do processo de {nome}, respondidas de 0 a 10 no app, uma vez por dia. Mostram o que acontece entre as sessões, com as palavras de vocês.</p>
      {p.medidas.length === 0
        ? <p className="small">Nenhuma pergunta ainda. Crie a primeira abaixo.</p>
        : <div className="col" style={{ gap: 0 }}>{p.medidas.map((m) => <LinhaMedida key={m.id} m={m} cheia={ativas.length >= 3} />)}</div>}
      {ativas.length < 3 ? (
        <div className="col" style={{ gap: 12, borderTop: "1px solid var(--line-soft)", paddingTop: 14 }}>
          {sugestoes.length > 0 && (
            <div className="col" style={{ gap: 6 }}>
              <span className="small muted">Sugestões de {p.config.curto}</span>
              <div className="row wrap" style={{ gap: 6 }}>
                {sugestoes.map((s) => <button key={s.pergunta} type="button" className="btn sm" onClick={() => criar(s)}><Plus size={13} />{s.pergunta}</button>)}
              </div>
            </div>
          )}
          <div className="form">
            <Field label={sugestoes.length ? "Ou escreva uma pergunta de vocês" : "Uma pergunta de vocês"}><input className="input" maxLength={160} value={f.pergunta} onChange={(e) => setF({ ...f, pergunta: e.target.value })} placeholder="Quanto a vontade de checar o celular atrapalhou hoje?" /></Field>
            <div className="two">
              <Field label="O 0 quer dizer"><input className="input" maxLength={30} value={f.rotulo_min} onChange={(e) => setF({ ...f, rotulo_min: e.target.value })} /></Field>
              <Field label="O 10 quer dizer"><input className="input" maxLength={30} value={f.rotulo_max} onChange={(e) => setF({ ...f, rotulo_max: e.target.value })} /></Field>
            </div>
            <div><button type="button" className="btn primary" disabled={!f.pergunta.trim()} onClick={() => criar(f)}><Send size={15} />Enviar para o celular</button></div>
          </div>
        </div>
      ) : <p className="tiny muted">Com três ativas, pause uma para criar outra: responder precisa levar só alguns segundos.</p>}
    </section>
  );
}

function LinhaMedida({ m, cheia }: { m: Medida; cheia: boolean }) {
  const act = useAction();
  const r = m.respostas;
  const media = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
  const um = (v: number) => v.toLocaleString("pt-BR", { maximumFractionDigits: 1 });
  const ult = media(r.slice(-7).map((e) => e.valor)), ant = media(r.slice(-14, -7).map((e) => e.valor));
  return (
    <div className={`medida ${m.ativa ? "" : "pausada"}`}>
      <div className="row wrap" style={{ justifyContent: "space-between", gap: 8, alignItems: "flex-start" }}>
        <div className="col" style={{ gap: 2, minWidth: 0, flex: "1 1 240px" }}>
          <b style={{ fontWeight: 600 }}>{m.pergunta}{!m.ativa && <span className="small muted" style={{ fontWeight: 400 }}> (pausada)</span>}</b>
          <span className="tiny muted">0 é {m.rotulo_min || "nada"}, 10 é {m.rotulo_max || "muito"}. {r.length ? `${plural(r.length, "resposta", "respostas")} nos últimos 60 dias` : "Ainda sem respostas"}{ult !== null ? `; média dos últimos 7: ${um(ult)}` : ""}{ult !== null && ant !== null ? ` (antes, ${um(ant)})` : ""}.</span>
        </div>
        {m.ativa
          ? <button type="button" className="btn sm ghost" onClick={() => act(() => api.patch(`/medidas/${m.id}`, { ativa: false }), "Pergunta pausada. Ela sai do app até você ativar de novo.")}><Pause size={13} />Pausar</button>
          : <button type="button" className="btn sm" disabled={cheia} title={cheia ? "Já há três ativas: pause uma antes" : undefined} onClick={() => act(() => api.patch(`/medidas/${m.id}`, { ativa: true }), "Pergunta ativa de novo.")}><Play size={13} />Ativar</button>}
      </div>
      {r.length > 0 && <GraficoMedida m={m} />}
    </div>
  );
}

/** The width a chart has to draw in, followed as the page resizes (text stays at its size, unlike a stretched viewBox). */
function useLargura<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    setW(el.clientWidth);
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

/** One daily question over the last 60 days: one line, time to scale (a day without an answer breaks it), the latest
 *  answer marked, and the value of any day under the pointer or the arrow keys. The list of answers is the table view. */
function GraficoMedida({ m }: { m: Medida }) {
  const r = m.respostas;
  const [ref, w] = useLargura<HTMLDivElement>();
  const [i, setI] = useState<number | null>(null);
  const H = 128, L = 26, R = 12, T = 10, B = 24;
  const dia = (s: string) => parse(s).getTime() / 86400000;
  const d0 = dia(r[0].data), d1 = dia(r[r.length - 1].data);
  const x = (k: number) => (d1 === d0 ? (L + w - R) / 2 : L + ((dia(r[k].data) - d0) / (d1 - d0)) * (w - L - R));
  const y = (v: number) => T + (1 - v / 10) * (H - T - B);
  // consecutive answers join; more than two days apart, the line breaks
  const trechos: number[][] = [];
  r.forEach((_, k) => { if (k && dia(r[k].data) - dia(r[k - 1].data) <= 2) trechos[trechos.length - 1].push(k); else trechos.push([k]); });
  const perto = (px: number) => r.reduce((best, _, k) => (Math.abs(x(k) - px) < Math.abs(x(best) - px) ? k : best), 0);
  const mover = (e: PointerEvent<SVGRectElement>) => { const box = e.currentTarget.getBoundingClientRect(); setI(perto(e.clientX - box.left + L)); };
  const tecla = (e: KeyboardEvent<SVGSVGElement>) => {
    if (e.key === "ArrowLeft" || e.key === "ArrowRight") { e.preventDefault(); setI((k) => Math.max(0, Math.min(r.length - 1, (k ?? r.length - 1) + (e.key === "ArrowLeft" ? -1 : 1)))); }
    else if (e.key === "Escape") setI(null);
  };
  const ultimo = r.length - 1;
  return (
    <div className="g-grafico">
      <div ref={ref} style={{ width: "100%" }}>
        {w > 0 && (
          <svg width={w} height={H} role="img" tabIndex={0} className="medida-svg" onKeyDown={tecla} onFocus={() => setI((k) => k ?? ultimo)} onBlur={() => setI(null)}
            aria-label={`${m.pergunta}, de 0 a 10: ${r.map((e) => `${dm(e.data)}, ${e.valor}`).join("; ")}. Use as setas para ver dia a dia.`}>
            {[0, 5, 10].map((t) => <g key={t}><line x1={L} x2={w - R} y1={y(t)} y2={y(t)} className={t === 0 ? "g-base" : "g-grade"} /><text x={L - 7} y={y(t) + 4} textAnchor="end" className="g-eixo">{t}</text></g>)}
            {trechos.map((tr) => tr.length > 1
              ? <path key={tr[0]} d={tr.map((k, j) => `${j ? "L" : "M"}${x(k)},${y(r[k].valor)}`).join("")} fill="none" stroke="var(--viz-1)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
              : <circle key={tr[0]} cx={x(tr[0])} cy={y(r[tr[0]].valor)} r={2.5} fill="var(--viz-1)" />)}
            {i !== null && <line x1={x(i)} x2={x(i)} y1={T} y2={H - B} stroke="var(--line)" strokeWidth={1} />}
            {[...new Set([ultimo, i ?? ultimo])].map((k) => <circle key={k} cx={x(k)} cy={y(r[k].valor)} r={4} fill="var(--viz-1)" stroke="var(--surface)" strokeWidth={2} />)}
            <text x={L} y={H - 6} className="g-eixo">{dm(r[0].data)}</text>
            {r.length > 1 && <text x={w - R} y={H - 6} textAnchor="end" className="g-eixo">{dm(r[ultimo].data)}</text>}
            <rect x={L} y={T} width={Math.max(0, w - L - R)} height={H - T - B} fill="transparent" onPointerMove={mover} onPointerLeave={() => setI(null)} />
          </svg>
        )}
      </div>
      {i !== null && w > 0 && (
        <div className="g-dica" style={{ left: Math.max(0, Math.min(x(i) + 12, w - 170)), top: Math.max(y(r[i].valor) - 44, 0) }} role="status">
          <span className="t">{dm(r[i].data)}/{r[i].data.slice(0, 4)}</span>
          <span className="r"><i style={{ background: "var(--viz-1)" }} /><b>{r[i].valor}</b>de 10</span>
        </div>
      )}
      <details className="medida-tabela">
        <summary>Ver as respostas, dia a dia</summary>
        <ol>{[...r].reverse().map((e) => <li key={e.data}><span>{dm(e.data)}</span><b className="num">{e.valor}</b></li>)}</ol>
      </details>
    </div>
  );
}

function Resultados({ d, list }: { d: ScaleDef; list: Scale[] }) {
  const numerico = d.max > 0;
  const subs = list.some((e) => e.subescalas.length > 0);
  return (
    <section className="card">
      <div className="card-h"><h2 className="h3">{d.nome}</h2><span className="small muted">{[d.sobre.toLowerCase(), numerico ? `0 a ${d.max}, ${d.menor_melhor ? "menor é melhor" : "maior é melhor"}` : ""].filter(Boolean).join(", ")}</span></div>
      {numerico && <ScaleChart list={list} tipo={d.chave} teto={d.max} />}
      <div className="col" style={{ gap: 10, marginTop: 10 }}>
        {[...list].reverse().slice(0, 12).map((e) => (
          <details key={e.id} className="q-resp">
            <summary>
              <span className="num">{dm(e.data)}/{e.data.slice(2, 4)}</span>
              {numerico && <b className="num">{e.pontos} pontos</b>}
              {e.faixa && <Chip tone={tom(d, e.faixa)}>{e.faixa}</Chip>}
              {subs && <span className="small muted">{e.subescalas.map((s) => `${s.nome} ${s.pontos}${s.faixa ? ` (${s.faixa})` : ""}`).join(", ")}</span>}
              <span className="small muted q-ver">Ver respostas</span>
            </summary>
            <ol className="q-lista">
              {d.itens.map((it, i) => {
                const r = e.respostas[i];
                const rot = it.opcoes ? it.opcoes.find((o) => o.valor === r)?.rotulo ?? String(r ?? "") : String(r ?? "");
                const alerta = d.chave === "PHQ-9" && i === 8 && typeof r === "number" && r > 0;
                return <li key={i}><span className="muted">{it.texto}</span><b style={alerta ? { color: "var(--bad)" } : undefined}>{rot || "sem resposta"}{it.opcoes && typeof r === "number" ? ` (${r})` : ""}</b></li>;
              })}
            </ol>
          </details>
        ))}
      </div>
      {d.fonte && <p className="tiny muted" style={{ marginTop: 10 }}>{d.fonte}</p>}
    </section>
  );
}

/** The band's colour: the top band in red (with the one below it, when there are five), the middle ones in yellow. */
function tom(d: ScaleDef, faixa: string): "bad" | "warn" | undefined {
  const i = d.faixas.findIndex((f) => f[1] === faixa), n = d.faixas.length;
  if (i < 0 || !d.menor_melhor) return undefined;
  if (i === n - 1 || (n >= 5 && i === n - 2)) return "bad";
  return i > 0 && i === (n >= 5 ? n - 3 : n - 2) ? "warn" : undefined;
}

type ItemNovo = { texto: string; tipo: "escala" | "texto" };

function CriarQuestionario({ onClose }: { onClose: () => void }) {
  const act = useAction();
  const { data: escalas } = useData<{ chave: string; nome: string; opcoes: { rotulo: string }[] }[]>("/questionarios/escalas");
  const [f, setF] = useState({ titulo: "", sobre: "", pergunta: "", escala: "0a3" });
  const [itens, setItens] = useState<ItemNovo[]>([{ texto: "", tipo: "escala" }]);
  const esc = escalas?.find((e) => e.chave === f.escala);
  const validos = itens.filter((i) => i.texto.trim());
  const setI = (i: number, x: Partial<ItemNovo>) => setItens(itens.map((it, j) => (j === i ? { ...it, ...x } : it)));
  const salvar = async () => { if (await act(() => api.post("/questionarios", { ...f, itens: validos }), "Questionário criado. Já dá para enviar.")) onClose(); };
  return (
    <Drawer centro title="Criar questionário" onClose={onClose}
      footer={<><button type="button" className="btn" onClick={onClose}>Cancelar</button><button type="button" className="btn primary" disabled={!f.titulo.trim() || validos.length === 0} onClick={salvar}>Criar questionário</button></>}>
      <div className="form">
        <Field label="Nome"><input className="input" maxLength={120} value={f.titulo} onChange={(e) => setF({ ...f, titulo: e.target.value })} placeholder="Como foi a semana" autoFocus /></Field>
        <Field label="Para que serve (opcional)"><input className="input" maxLength={200} value={f.sobre} onChange={(e) => setF({ ...f, sobre: e.target.value })} placeholder="Acompanhar a ansiedade no trabalho" /></Field>
        <Field label="Instrução para o paciente (opcional)"><input className="input" maxLength={400} value={f.pergunta} onChange={(e) => setF({ ...f, pergunta: e.target.value })} placeholder="Pensando na última semana:" /></Field>
        <Field label="Respostas">
          <select className="input" value={f.escala} onChange={(e) => setF({ ...f, escala: e.target.value })}>{(escalas ?? []).map((e) => <option key={e.chave} value={e.chave}>{e.nome}</option>)}</select>
        </Field>
        {esc && <p className="tiny muted" style={{ marginTop: -6 }}>{esc.opcoes.map((o) => o.rotulo).join(", ")}</p>}
        <div className="col" style={{ gap: 8 }}>
          <b className="small">Perguntas</b>
          {itens.map((it, i) => (
            <div key={i} className="q-novo">
              <span className="num muted">{i + 1}.</span>
              <input className="input" maxLength={400} value={it.texto} onChange={(e) => setI(i, { texto: e.target.value })} aria-label={`Pergunta ${i + 1}`} />
              <select className="input" value={it.tipo} onChange={(e) => setI(i, { tipo: e.target.value as ItemNovo["tipo"] })} aria-label={`Tipo da resposta ${i + 1}`}>
                <option value="escala">Escala</option><option value="texto">Resposta escrita</option>
              </select>
              <button type="button" className="btn sm ghost" aria-label={`Tirar a pergunta ${i + 1}`} disabled={itens.length === 1} onClick={() => setItens(itens.filter((_, j) => j !== i))}><X size={14} /></button>
            </div>
          ))}
          <div><button type="button" className="btn sm" disabled={itens.length >= 60} onClick={() => setItens([...itens, { texto: "", tipo: "escala" }])}><Plus size={14} />Adicionar pergunta</button></div>
        </div>
        <p className="tiny muted">Depois da primeira resposta, as perguntas ficam fixas, para que os resultados continuem comparáveis.</p>
      </div>
    </Drawer>
  );
}

function Retornos({ p }: { p: Patient }) {
  const act = useAction();
  const lista = [...p.retornos].reverse().slice(0, 12);
  const ligado = !p.retorno_desligado;
  const baixo = (v: number) => (v <= 6 ? { color: "var(--bad)", fontWeight: 700 } : undefined);
  return (
    <section className="card flush">
      <div className="card-h" style={{ padding: "16px 20px 0" }}>
        <h2 className="h3">Como foram as sessões, para {first(p.nome)}</h2>
        <label className="row small" style={{ gap: 6, cursor: "pointer" }}>
          <input type="checkbox" checked={ligado} onChange={() => act(() => api.patch(`/patients/${p.id}`, { retorno_desligado: ligado }), ligado ? "Não vai mais perguntar depois das sessões." : "Vai perguntar depois de cada sessão.")} />
          Perguntar depois de cada sessão
        </label>
      </div>
      <p className="small muted" style={{ padding: "0 20px" }}>Duas perguntas de 0 a 10 no app, depois de cada sessão: se {first(p.nome)} se sentiu ouvido(a) e se trabalharam no que importa. Por escrito fica mais fácil dizer o que incomodou; vale trazer a resposta para a sessão seguinte.</p>
      {lista.length === 0 ? <p className="small muted" style={{ padding: "8px 20px 16px" }}>{ligado ? "Ainda sem respostas." : "Desligado para este paciente."}</p> : (
        <div className="table-scroll">
          <table className="t">
            <thead><tr><th>Sessão</th><th className="r">Ouvido(a)</th><th className="r">No que importa</th><th>Comentário</th></tr></thead>
            <tbody>{lista.map((r) => <tr key={r.appointment_id}><td className="num">{dm(r.inicio)}</td><td className="r num" style={baixo(r.ouvido)}>{r.ouvido}</td><td className="r num" style={baixo(r.importante)}>{r.importante}</td><td className="small">{r.comentario}</td></tr>)}</tbody>
          </table>
        </div>
      )}
      <p className="tiny muted" style={{ padding: "8px 20px 14px" }}>A aliança terapêutica é um dos preditores de resultado mais consistentes na pesquisa em psicoterapia. Uma nota baixa vira um alerta na visão geral, para conversar na próxima sessão.</p>
    </section>
  );
}

/* ---------------------------------------------------------------- the safety plan */
const PLANO_VAZIO: PlanoCampos = { sinais: "", estrategias: "", distracoes: "", contatos: [], profissionais: "", ambiente: "", razoes: "" };

export function TabPlano({ p }: { p: Patient }) {
  const act = useAction();
  const [ed, setEd] = useState<PlanoCampos>(() => ({ ...PLANO_VAZIO, ...(p.plano?.campos ?? {}) }));
  const mudou = JSON.stringify(ed) !== JSON.stringify({ ...PLANO_VAZIO, ...(p.plano?.campos ?? {}) });
  return (
    <div className="grid g-wide" style={{ alignItems: "start" }}>
      <section className="card col" style={{ gap: 14 }}>
        <div className="card-h" style={{ marginBottom: 0 }}>
          <h2 className="h3">Plano de segurança</h2>
          {p.plano && <span className="small muted">atualizado por {p.plano.atualizado_por === "pac" ? first(p.nome) : "você"} em {dm(p.plano.atualizado_em)}</span>}
        </div>
        <PlanoForm campos={ed} set={setEd} />
        <div className="row wrap">
          <button type="button" className="btn primary" disabled={!mudou} onClick={() => act(() => api.put(`/patients/${p.id}/plano`, { campos: ed, versao: p.plano?.versao ?? 0 }), `Plano salvo. Já está no celular de ${first(p.nome)}.`)}>Salvar o plano</button>
          {mudou && <span className="small muted">Alterações não salvas</span>}
        </div>
      </section>
      <section className="card col" style={{ gap: 10 }}>
        {!p.plano && <Cena nome="plano-de-seguranca" className="cena-lado" />}
        <h2 className="h3">Como usar</h2>
        <p className="small muted">Escreva junto com {first(p.nome)}, numa sessão, com as palavras dela ou dele. Os passos seguem o plano de segurança de Stanley e Brown, com um sétimo campo para o que dá sentido. No celular, o plano fica com botões para ligar para o CVV (188), o SAMU (192) e as pessoas da lista, e {first(p.nome)} pode completar quando quiser.</p>
        <ol className="small muted" style={{ margin: 0, paddingLeft: 18 }}>{PLANO_PASSOS.map(([k, t]) => <li key={k}>{t}</li>)}</ol>
        <p className="tiny muted">O plano não substitui a avaliação de risco nem o encaminhamento quando ele é necessário.</p>
      </section>
    </div>
  );
}

/* ---------------------------------------------------------------- documents */
const TIPOS: Record<TipoDoc, string> = { declaracao: "Declaração de acompanhamento", comprovante: "Comprovante de pagamento", carta: "Carta" };

export function TabDocumentos({ p }: { p: Patient }) {
  const { ov } = useApp();
  const act = useAction();
  const perfil = ov?.perfil;
  const pagos = p.cobrancas.filter((c) => c.status === "pago" && c.pago_em);
  const meses = [...new Set(pagos.map((c) => c.pago_em!.slice(0, 7)))].sort().reverse();
  const [tipo, setTipo] = useState<TipoDoc>("declaracao");
  const [finalidade, setFinalidade] = useState("");
  const [mes, setMes] = useState(meses[0] ?? "");
  const [texto, setTexto] = useState<string | null>(null);
  const [visivel, setVisivel] = useState(true);
  const cpf = p.cpf ? `, CPF ${p.cpf.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, "$1.$2.$3-$4")}` : "";
  // what the record says about how they meet: a patient who comes in person is not "online"
  const modo = p.modalidade === "presencial" ? "presencial" : "online";
  const modelo = (t: TipoDoc): string => {
    if (t === "declaracao") return `Declaro, para os devidos fins, que ${p.nome}${cpf ? `${cpf},` : ""} está em acompanhamento psicológico comigo desde ${dm(p.desde)}/${p.desde.slice(0, 4)}, com sessões ${p.frequencia === "quinzenal" ? "quinzenais" : p.frequencia === "mensal" ? "mensais" : "semanais"} de ${perfil?.duracao ?? 50} minutos, em atendimento ${modo}.\n\nEsta declaração foi emitida a pedido do(a) interessado(a)${finalidade.trim() ? `, para ${finalidade.trim()}` : ""}.`;
    if (t === "comprovante") {
      const doMes = pagos.filter((c) => c.pago_em!.startsWith(mes)).sort((a, b) => a.vencimento.localeCompare(b.vencimento));
      const total = doMes.reduce((a, c) => a + c.valor, 0);
      if (!doMes.length) return "";
      return `Declaro que recebi de ${p.nome}${cpf} a quantia de ${money(total, true)}, referente a ${plural(doMes.length, "sessão", "sessões")} de psicoterapia ${modo}, nos dias ${doMes.map((c) => dm(c.vencimento)).join(", ")} de ${monthName(Number(mes.slice(5)) - 1)} de ${mes.slice(0, 4)}.`;
    }
    return `${first(p.nome)},\n\n`;
  };
  const atual = texto ?? modelo(tipo);
  const escolher = (t: TipoDoc) => { setTipo(t); setTexto(null); setVisivel(t !== "carta"); };
  const emitir = async () => {
    const r = await act(() => api.post<{ id: number }>(`/patients/${p.id}/documentos`, { tipo, titulo: TIPOS[tipo], texto: atual, visivel }), visivel ? `Documento pronto. ${first(p.nome)} já vê no acesso.` : "Documento guardado.");
    if (r) { setTexto(null); navigate(`/documento/${r.id}`); }
  };
  return (
    <div className="grid g-wide" style={{ alignItems: "start" }}>
      <section className="card col" style={{ gap: 12 }}>
        <h2 className="h3">Novo documento</h2>
        <div className="toggle-row" role="group" aria-label="Tipo de documento">
          {(Object.keys(TIPOS) as TipoDoc[]).map((t) => <button key={t} type="button" className={`opt ${tipo === t ? "on" : ""}`} onClick={() => escolher(t)}>{TIPOS[t]}</button>)}
        </div>
        {tipo === "declaracao" && <>
          <Field label="Para que é (opcional)" hint="Fica no fim do texto."><input className="input" value={finalidade} onChange={(e) => { setFinalidade(e.target.value); setTexto(null); }} placeholder="apresentar no trabalho" /></Field>
          <p className="note small">A declaração registra só o acompanhamento, os dias e os horários. Sintomas, diagnóstico e CID não entram, como pede a Resolução CFP 06/2019.</p>
        </>}
        {tipo === "comprovante" && (meses.length === 0 ? <p className="small muted">Nenhum pagamento registrado ainda.</p> : <>
          <Field label="Mês"><select className="input" value={mes} onChange={(e) => { setMes(e.target.value); setTexto(null); }}>{meses.map((m) => <option key={m} value={m}>{monthName(Number(m.slice(5)) - 1)} de {m.slice(0, 4)}</option>)}</select></Field>
          <p className="note small">Para o Imposto de Renda, o recibo que vale é o do Receita Saúde (Financeiro, Receita Saúde). Este comprovante serve, por exemplo, para o reembolso do plano de saúde.</p>
        </>)}
        {tipo === "carta" && <p className="small muted">Uma carta para {first(p.nome)}, ou de encaminhamento. Começa guardada só com você; marque abaixo se {first(p.nome)} deve ver.</p>}
        {!p.cpf_ok && tipo !== "carta" && <p className="small muted">Sem CPF no cadastro. Se precisar, inclua na aba Cadastro antes de emitir.</p>}
        <Field label="Texto" hint="Edite à vontade. O cabeçalho, a data e a assinatura com o CRP entram sozinhos.">
          <textarea className="input" rows={8} value={atual} onChange={(e) => setTexto(e.target.value)} />
        </Field>
        <label className="row small" style={{ gap: 8 }}><input type="checkbox" checked={visivel} onChange={(e) => setVisivel(e.target.checked)} />{first(p.nome)} vê este documento no acesso dele(a)</label>
        <div><button type="button" className="btn primary" disabled={!atual.trim()} onClick={emitir}><FileText size={15} />Emitir e abrir</button></div>
      </section>
      <section className="card col" style={{ gap: 10 }}>
        <h2 className="h3">Emitidos</h2>
        {p.documentos.length === 0 ? <Vazio compacto cena="documentos" titulo="Nenhum documento ainda">Declarações, comprovantes e cartas emitidos ficam guardados aqui.</Vazio> : (
          <ul className="list">
            {p.documentos.map((d) => (
              <li key={d.id}>
                <a className="grow" href={`/documento/${d.id}`} onClick={onLink(`/documento/${d.id}`)} style={{ color: "inherit", fontWeight: 500 }}>{d.titulo}</a>
                <span className="small muted">{dm(d.criado_em)}</span>
                {!d.visivel && <Chip tone="outline">Só você</Chip>}
              </li>
            ))}
          </ul>
        )}
        <p className="tiny muted">Cada documento sai com o nome do consultório, a data, a sua assinatura e o CRP. O paciente imprime ou salva em PDF pelo celular.</p>
      </section>
    </div>
  );
}

/* ---------------------------------------------------------------- discharge */
export function AltaForm({ p, onVoltar, agora }: { p: Patient; onVoltar: () => void; agora: string }) {
  const act = useAction();
  const [carta, setCarta] = useState(`${first(p.nome)}, foi bonito acompanhar o seu caminho nesses meses.\n\n`);
  const [seguir, setSeguir] = useState(true);
  const futuras = p.sessoes.filter((s) => ["agendada", "confirmada"].includes(s.status) && s.inicio > agora).length;
  const [desmarcar, setDesmarcar] = useState(true);
  return (
    <div className="confirm" style={{ borderColor: "var(--line)", background: "var(--surface-2)" }}>
      <Cena nome="alta" className="cena-lado" />
      <b>Alta de {p.nome}</b>
      <span className="small">O prontuário fica guardado. {first(p.nome)} vê a carta no acesso.</span>
      <Field label="Carta de alta (opcional)" hint="O que mudou, o que ajudou e o que fazer se algo voltar. Aparece no acesso do paciente.">
        <textarea className="input" rows={6} value={carta} onChange={(e) => setCarta(e.target.value)} />
      </Field>
      <label className="row small" style={{ gap: 8 }}><input type="checkbox" checked={seguir} onChange={(e) => setSeguir(e.target.checked)} />Mandar uma mensagem em 3 meses perguntando como {first(p.nome)} está</label>
      {futuras > 0 && <label className="row small" style={{ gap: 8 }}><input type="checkbox" checked={desmarcar} onChange={(e) => setDesmarcar(e.target.checked)} />Desmarcar {futuras === 1 ? "a sessão que ainda está na agenda" : `as ${futuras} sessões que ainda estão na agenda`}, sem cobrança</label>}
      <div className="row">
        <button type="button" className="btn sm primary" onClick={() => act(() => api.patch(`/patients/${p.id}`, { status: "alta", alta_mensagem: carta.trim() === `${first(p.nome)}, foi bonito acompanhar o seu caminho nesses meses.` ? "" : carta, alta_followup: seguir, alta_desmarcar: futuras > 0 && desmarcar }), "Alta registrada.")}>Dar alta</button>
        <button type="button" className="btn sm ghost" onClick={onVoltar}>Voltar</button>
      </div>
    </div>
  );
}
