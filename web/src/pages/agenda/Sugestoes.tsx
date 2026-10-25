/** Sugestões: what could be better in the agenda, the most useful first, each with what to do. No AI: open rules the
 *  psychologist can adjust (sessions a day, a pause every few hours, holidays, how many weeks make a fixed time). */
import { useEffect, useRef, useState } from "react";
import { useAcesso, useApp } from "../../App";
import { api } from "../../lib/api";
import { dm, first, plural } from "../../lib/format";
import { navigate, onLink } from "../../lib/router";
import { changed, Chip, ErrorBox, Field, Kpi, Loading, useAction, useData, useToast, Vazio } from "../../components/ui";
import type { AcaoSugestao, Encaixe, Ocupacao, PassoMudanca, PatientRow, PrefsAgenda, Sugestao, SugestoesAgenda, TipoSugestao, Waiting } from "../../lib/types";
import { NewSession } from "./Sessao";
import { DIAS_SEG, DIAS_SEG_CURTOS, HorarioBotao, Motivos, ZapLink, art, avisar, haQuanto, marcarDaEspera, quandoTxt, type AvisoPaciente } from "./comum";

const GRUPOS: Record<TipoSugestao, [string, string]> = {
  conflito: ["Conflitos", "Sessões num feriado, num evento seu, num horário bloqueado ou em cima de outra."],
  espera: ["Lista de espera", "Quem espera e cabe num horário fixo livre."],
  remanejar: ["Mudanças para encaixar alguém", "Nenhum horário fixo livre cabe para essa pessoa. Um paciente mudando de horário abre espaço."],
  serie: ["Séries acabando", "A repetição não se renova sozinha. As datas já foram conferidas."],
  semproxima: ["Sem próxima sessão", "Pacientes em atendimento sem nada marcado."],
  buraco: ["Intervalos vagos", "Um horário vazio entre duas sessões."],
  cheio: ["Dias cheios", "Dias acima do seu máximo ou sem pausa."],
  quinzenal: ["Quinzenais", "Dois pacientes de 15 em 15 dias podem dividir um horário."],
  faltas: ["Faltas no mesmo horário", "Quem falta sempre no mesmo horário talvez precise de outro."],
  ocupacao: ["Ocupação", "Quanto da semana está ocupado."],
};

/* ---------------------------------------------------------------- the chart: sessions per day against the limit */
function useLargura<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.floor(e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

const coluna = (x: number, y: number, w: number, h: number, r = 4) => {
  if (h <= 0) return "";
  const rr = Math.min(r, w / 2, h);
  return `M${x},${y + h}V${y + rr}Q${x},${y} ${x + rr},${y}H${x + w - rr}Q${x + w},${y} ${x + w},${y + rr}V${y + h}Z`;
};

function horasTxt(h: number): string {
  const m = Math.round(h * 60);
  return m % 60 ? `${Math.floor(m / 60)}h${String(m % 60).padStart(2, "0")}` : `${m / 60}h`;
}

function SessoesPorDia({ oc, titulo }: { oc: Ocupacao; titulo: string }) {
  const [ref, w] = useLargura<HTMLDivElement>();
  const [dica, setDica] = useState<{ i: number; x: number; y: number } | null>(null);
  const [teclado, setTeclado] = useState(false);  // the chart has the keyboard's focus: the day read is marked
  const dias = oc.por_dia;
  const H = 168, base = H - 26, topo = 14;
  const max = Math.max(oc.max_dia, ...dias.map((d) => d.sessoes)) + 1;
  const y = (v: number) => base - (v / max) * (base - topo);
  const banda = dias.length ? (w - 8) / dias.length : 0;
  const larg = Math.min(24, banda * 0.5);
  const d = dica !== null ? dias[dica.i] : null;
  const ir = (i: number) => setDica({ i, x: 4 + banda * i + banda / 2, y: y(dias[i].sessoes) });
  const tecla = (e: React.KeyboardEvent) => {
    const i = dica?.i ?? 0;
    const n = e.key === "ArrowRight" ? i + 1 : e.key === "ArrowLeft" ? i - 1 : e.key === "Home" ? 0 : e.key === "End" ? dias.length - 1 : null;
    if (n === null) return;
    e.preventDefault();
    ir(Math.max(0, Math.min(dias.length - 1, n)));
  };
  return (
    <div className="g-grafico" ref={ref}>
      {w > 0 && dias.length > 0 && (
        <svg width={w} height={H} role="img" aria-label={`${titulo}: ${dias.map((x) => `${DIAS_SEG[x.dia]} ${x.sessoes}`).join(", ")}. Máximo por dia: ${oc.max_dia}. Use as setas para ler cada dia.`}
          tabIndex={0} onFocus={() => { setTeclado(true); ir(dica?.i ?? 0); }} onBlur={() => { setTeclado(false); setDica(null); }} onKeyDown={tecla}>
          <line className="g-base" x1={0} x2={w} y1={base + 0.5} y2={base + 0.5} />
          <line className="ag-limite" x1={0} x2={w} y1={Math.round(y(oc.max_dia)) + 0.5} y2={Math.round(y(oc.max_dia)) + 0.5} />
          <text className="g-eixo" x={w} y={y(oc.max_dia) - 5} textAnchor="end">máximo {oc.max_dia} por dia</text>
          {dias.map((x, i) => {
            const cx = 4 + banda * i + banda / 2;
            const acima = x.sessoes > oc.max_dia;
            return (
              <g key={x.data}>
                <path d={coluna(cx - larg / 2, y(x.sessoes), larg, base - y(x.sessoes))} className={`ag-barra-col ${acima ? "acima" : ""}`} />
                {x.sessoes > 0 && <text className="g-eixo ag-valor" x={cx} y={y(x.sessoes) - 5} textAnchor="middle">{x.sessoes}</text>}
                <text className="g-eixo" x={cx} y={H - 8} textAnchor="middle">{DIAS_SEG_CURTOS[x.dia]} {x.data.slice(8, 10)}</text>
                <rect className={`g-alvo ${teclado && dica?.i === i ? "ativo" : ""}`} x={4 + banda * i} y={topo} width={banda} height={base - topo} fill="transparent"
                  onPointerMove={(e) => { const b = ref.current!.getBoundingClientRect(); setDica({ i, x: e.clientX - b.left, y: e.clientY - b.top }); }}
                  onPointerLeave={() => { if (!teclado) setDica(null); }} />
              </g>
            );
          })}
        </svg>
      )}
      {d && dica && (
        <div className="g-dica" style={{ left: Math.min(dica.x + 12, w - 170), top: Math.max(dica.y - 12, 0) }} role="status">
          <span className="t">{DIAS_SEG[d.dia]}, {dm(d.data)}</span>
          <span className="r"><i style={{ background: "var(--viz-1)" }} /><b>{d.sessoes}</b>{d.sessoes === 1 ? "sessão" : "sessões"}</span>
          <span className="r"><b>{horasTxt(d.horas)}</b>ocupadas de {horasTxt(d.capacidade)} de atendimento</span>
          {d.sessoes > oc.max_dia && <span className="r">Acima do seu máximo</span>}
        </div>
      )}
      <details className="ag-tabela">
        <summary className="small">Ver em tabela</summary>
        <div className="table-scroll">
          <table className="t">
            <thead><tr><th>Dia</th><th>Sessões</th><th>Ocupadas</th><th>Atendimento</th></tr></thead>
            <tbody>{dias.map((x) => <tr key={x.data}><td>{DIAS_SEG_CURTOS[x.dia]}, {dm(x.data)}</td><td className="num">{x.sessoes}</td><td className="num">{horasTxt(x.horas)}</td><td className="num">{horasTxt(x.capacidade)}</td></tr>)}</tbody>
          </table>
        </div>
      </details>
    </div>
  );
}

/* ---------------------------------------------------------------- moving a patient: propose, then move */
function Passos({ chave, passos }: { chave: string; passos: PassoMudanca[] }) {
  const { ov } = useApp();
  const act = useAction();  // a second click on "Mudar" while the first is on its way does nothing (no move, no message twice)
  const toast = useToast();
  const editar = useAcesso().pode("agenda_editar");
  const [confirma, setConfirma] = useState<number | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);  // the new time falls on an event of the psychologist's own: move anyway?
  const [feriados, setFeriados] = useState<string[]>([]);  // a fixed time moving: the dates left without a session, said before
  const abrir = (i: number, p: PassoMudanca) => {
    setConfirma(i); setAviso(null); setFeriados([]);
    if (p.modo === "serie") api.post<{ feriados: { inicio: string; feriado: string }[] }>("/agenda/mover-serie",
      { patient_id: p.patient_id, de_inicio: p.de_inicio, para_inicio: p.para_inicio, a_partir: p.a_partir, forcar: true, simular: true })
      .then((r) => setFeriados(r.feriados.map((f) => `${dm(f.inicio)} (${f.feriado})`)), () => {});
  };
  const mover = async (p: PassoMudanca, forcar = false) => {
    type Movido = { feriados?: { inicio: string; feriado: string }[]; aviso?: AvisoPaciente | null };
    const r = await act(async () => {
      try {
        return p.modo === "serie"
          ? await api.post<Movido>("/agenda/mover-serie", { patient_id: p.patient_id, de_inicio: p.de_inicio, para_inicio: p.para_inicio, a_partir: p.a_partir, forcar })
          : await api.patch<Movido>(`/appointments/${p.appointment_id}`, { inicio: p.para_inicio, forcar });
      } catch (e) {
        if ((e as Error).message.includes("mesmo assim")) { setAviso((e as Error).message); return null; }
        throw e;
      }
    });
    if (!r) return;
    const fer = r.feriados ?? [];
    avisar(toast, (p.modo === "serie" ? `Horário de ${first(p.nome)} mudado.` : `Sessão de ${first(p.nome)} remarcada.`)
      + (fer.length ? ` Sem sessão no feriado: ${fer.map((f) => `${dm(f.inicio)} (${f.feriado})`).join(", ")}.` : ""), r.aviso);
    setConfirma(null);
    setAviso(null);
  };
  return (
    <ol className="ag-passos">
      {passos.map((p, i) => (
        <li key={`${p.patient_id}-${p.de_inicio}`}>
          <span className="n" aria-hidden>{i + 1}</span>
          <div className="col grow" style={{ gap: 6 }}>
            <span><b>{first(p.nome)}</b>: {p.modo === "serie" ? `${art("das", p.de_txt)} para ${art("as", p.para_txt)}, a partir de ${dm(p.para_inicio)}` : `de ${p.de_txt} para ${p.para_txt}`}</span>
            <div className="row wrap" style={{ gap: 6 }}>
              {p.confirmar && <Chip tone="warn">Sem disponibilidade cadastrada: confirme com {first(p.nome)}</Chip>}
              {p.proposta_em && ov && <Chip tone="outline">Proposto {haQuanto(p.proposta_em, ov.agora)}</Chip>}
            </div>
            {!editar ? null : confirma === i ? (
              <div className="confirm neutro">
                <span className="small">{p.modo === "serie" ? `Mudar as sessões de ${first(p.nome)} a partir de ${dm(p.para_inicio)}?` : `Remarcar a sessão de ${first(p.nome)}?`} As cobranças em aberto acompanham.
                  {feriados.length > 0 && ` ${feriados.join(", ")} ${feriados.length === 1 ? "fica" : "ficam"} sem sessão, por ser feriado.`}</span>
                {aviso && <span className="small ag-ruim" role="alert">{aviso}</span>}
                <div className="row wrap">{aviso ? <button type="button" className="btn sm primary" onClick={() => mover(p, true)}>Mudar mesmo assim</button>
                  : <button type="button" className="btn sm primary" onClick={() => mover(p)}>Mudar</button>}
                  <button type="button" className="btn sm ghost" onClick={() => { setConfirma(null); setAviso(null); }}>Cancelar</button></div>
              </div>
            ) : (
              <div className="row wrap" style={{ gap: 6 }}>
                <ZapLink tel={p.telefone} texto={p.texto_whatsapp} onAbrir={() => { if (p.modo === "serie") api.post(`/agenda/sugestoes/${chave}/proposta`, { patient_id: p.patient_id }).then(changed, () => {}); }}>
                  Propor a {first(p.nome)} pelo WhatsApp</ZapLink>
                <button type="button" className="btn sm" onClick={() => abrir(i, p)}>{first(p.nome)} aceitou: mudar o horário</button>
              </div>
            )}
          </div>
        </li>
      ))}
    </ol>
  );
}

/* ---------------------------------------------------------------- one suggestion */
function ItemSugestao({ s, onMarcar, aberto }: { s: Sugestao; onMarcar: (pid: number, inicio: string) => void; aberto: boolean }) {
  const act = useAction();
  const toast = useToast();
  const editar = useAcesso().pode("agenda_editar");  // a member who only sees the agenda reads the suggestions
  const [opc, setOpc] = useState<string | null>(null);
  const [remarcar, setRemarcar] = useState<Extract<AcaoSugestao, { tipo: "remarcar" }> | null>(null);  // moving a session asks first
  const escolhida = s.opcoes?.find((o) => o.inicio === opc);
  const fazer = async (a: AcaoSugestao) => {
    if (a.tipo === "abrir") return navigate(a.link);
    if (a.tipo === "renovar") {
      const r = await act(() => api.post<{ ids: number[]; fora: { inicio: string; motivo: string }[] }>("/agenda/renovar", { patient_id: a.patient_id, n: a.n }));
      if (r) toast(`${plural(r.ids.length, "sessão marcada", "sessões marcadas")}.${r.fora.length ? ` ${r.fora.length === 1 ? "1 data ficou" : `${r.fora.length} datas ficaram`} de fora.` : ""}`);
    } else if (a.tipo === "perfil") await act(() => api.put("/profile", a.campos), "Pronto. Os horários livres aparecem na sua página.");
    else if (a.tipo === "remarcar") setRemarcar(a);
    else if (a.tipo === "espera") await marcarDaEspera(act, toast, a.waitlist_id, a.inicio, a.repetir);
    else if (a.tipo === "marcar") onMarcar(a.patient_id, a.inicio);
  };
  const mover = async (a: Extract<AcaoSugestao, { tipo: "remarcar" }>) => {
    const r = await act(() => api.patch<{ aviso: AvisoPaciente | null }>(`/appointments/${a.appointment_id}`, { inicio: a.inicio }));
    if (r) { setRemarcar(null); avisar(toast, `Sessão remarcada para ${quandoTxt(a.inicio)}.`, r.aviso); }
  };
  const comOpcoes = (s.tipo === "semproxima" || s.tipo === "faltas") && !!s.opcoes?.length;
  const acoes = s.acoes.filter((a) => !(comOpcoes && a.tipo === "marcar") && (editar || a.tipo === "abrir"));
  const quem = first(s.paciente?.nome ?? "");
  return (
    <li className={`ag-sug ${s.impacto} ${aberto ? "destaque" : ""}`} id={`sug-${s.chave}`}>
      <i className="sev" aria-hidden />
      <div className="col grow" style={{ gap: 8, minWidth: 0 }}>
        <div className="col" style={{ gap: 2 }}>
          <b>{s.titulo}</b>
          <span className="small muted">{s.texto}</span>
        </div>
        {comOpcoes && (
          <div className="field">
            <span>{s.tipo === "faltas" ? "Horários fixos livres que cabem" : "Melhores horários"}</span>
            <div className="ag-horas">
              {s.opcoes!.map((o) => <HorarioBotao key={o.inicio} h={o} on={o.inicio === opc} rotulo={s.tipo === "faltas" && o.fixo ? o.fixo : undefined}
                onClick={() => s.tipo === "semproxima" && s.paciente && editar ? onMarcar(s.paciente.id, o.inicio) : setOpc(opc === o.inicio ? null : o.inicio)} />)}
            </div>
            {escolhida && <Motivos h={escolhida} compacto />}
          </div>
        )}
        {s.passos && <Passos chave={s.chave} passos={s.passos} />}
        {s.destino?.waitlist_id && editar && (
          <div className="row wrap small" style={{ gap: 8 }}>
            <span className="muted">Depois que {s.passos && s.passos.length > 1 ? "todos aceitarem" : "a mudança for feita"}:</span>
            <button type="button" className="btn sm primary" onClick={() => fazer({ tipo: "espera", rotulo: "", waitlist_id: s.destino!.waitlist_id!, inicio: s.destino!.inicio, repetir: s.destino!.repetir ?? 12 })}>
              Marcar {first(s.destino.nome ?? "")}: {s.destino.texto}</button>
          </div>
        )}
        {!!s.outras?.length && <p className="tiny muted">Outra opção: {s.outras.map((o) => o.titulo).join("; ")}.</p>}
        {remarcar ? (
          <div className="confirm neutro">
            <span className="small">Remarcar a sessão de {quem || "paciente"} para <b>{quandoTxt(remarcar.inicio)}</b>? Se ainda não combinou com {quem || "o paciente"}, proponha antes pelo WhatsApp.</span>
            <div className="row wrap">
              <button type="button" className="btn sm primary" onClick={() => mover(remarcar)}>Remarcar</button>
              <button type="button" className="btn sm ghost" onClick={() => setRemarcar(null)}>Cancelar</button>
            </div>
          </div>
        ) : (
          <div className="row wrap" style={{ gap: 6 }}>
            {acoes.map((a, i) => a.tipo === "whatsapp" ? (
              <ZapLink key={i} className={`btn sm ${i === 0 ? "primary" : ""}`} tel={a.telefone} texto={a.texto} onAbrir={() => { if (a.waitlist_id) api.post(`/waitlist/${a.waitlist_id}/contatado`).then(changed, () => {}); }}>{a.rotulo}</ZapLink>
            ) : (
              <button key={i} type="button" className={`btn sm ${i === 0 && a.tipo !== "abrir" ? "primary" : ""}`} onClick={() => fazer(a)}>{a.rotulo}</button>
            ))}
            {editar && <button type="button" className="btn sm ghost" onClick={() => act(() => api.post(`/agenda/sugestoes/${encodeURIComponent(s.chave)}/dispensar`), "Sugestão dispensada por 14 dias.")}>Dispensar</button>}
          </div>
        )}
      </div>
    </li>
  );
}

function Grupo({ tipo, itens, onMarcar, aberta }: { tipo: TipoSugestao; itens: Sugestao[]; onMarcar: (pid: number, inicio: string) => void; aberta: string | null }) {
  const act = useAction();
  const editar = useAcesso().pode("agenda_editar");
  const [todas, setTodas] = useState(false);
  const [nome, sobre] = GRUPOS[tipo];
  const vis = todas || itens.some((s) => s.chave === aberta) ? itens : itens.slice(0, 4);
  const renovarTodas = async () => {
    await act(async () => {
      for (const s of itens) {
        const a = s.acoes.find((x) => x.tipo === "renovar");
        if (a && a.tipo === "renovar") await api.post("/agenda/renovar", { patient_id: a.patient_id, n: a.n });
      }
    }, `${itens.length} séries renovadas.`);
  };
  return (
    <section className="card ag-grupo" aria-labelledby={`g-${tipo}`}>
      <div className="card-h">
        <h2 className="h3" id={`g-${tipo}`}>{nome} <span className="muted num">({itens.length})</span></h2>
        {tipo === "serie" && itens.length > 1 && editar && <button type="button" className="btn sm" onClick={renovarTodas}>Renovar todas</button>}
      </div>
      <p className="small muted" style={{ margin: "-6px 0 6px" }}>{sobre}</p>
      <ul className="ag-sug-lista">{vis.map((s) => <ItemSugestao key={s.chave} s={s} onMarcar={onMarcar} aberto={s.chave === aberta} />)}</ul>
      {!todas && vis.length < itens.length && <button type="button" className="linkbtn small" onClick={() => setTodas(true)}>Mostrar mais {itens.length - vis.length}</button>}
    </section>
  );
}

/* ---------------------------------------------------------------- where does someone fit */
const PERIODOS: [string, number[]][] = [["Manhã", [7, 8, 9, 10, 11]], ["Tarde", [12, 13, 14, 15, 16, 17]], ["Noite", [18, 19, 20, 21]]];

function Encaixar({ onMarcar }: { onMarcar: (pid: number, inicio: string, repetir?: number, frequencia?: string) => void }) {
  const act = useAction();
  const { ov } = useApp();  // Sunday only for whoever works on Sundays
  const acesso = useAcesso();
  const editar = acesso.pode("agenda_editar");
  const toast = useToast();
  const { data: pts } = useData<PatientRow[]>("/patients");
  const { data: todos } = useData<Waiting[]>(acesso.pode("espera") ? "/waitlist" : null);
  const fila = todos?.filter((w) => w.tipo !== "recorrente");  // someone already in care is answered in Pedidos de horário
  const [quem, setQuem] = useState("novo");
  const [freq, setFreq] = useState<"semanal" | "quinzenal">("semanal");
  const [dias, setDias] = useState<number[]>([1, 3]);
  const [periodos, setPeriodos] = useState<string[]>(["Noite"]);
  const q = new URLSearchParams({ frequencia: freq });
  if (quem.startsWith("p")) q.set("patient_id", quem.slice(1));
  if (quem.startsWith("w")) q.set("waitlist_id", quem.slice(1));
  if (quem === "novo") {
    const horas = PERIODOS.filter(([n]) => periodos.includes(n)).flatMap(([, h]) => h);
    q.set("disponibilidade_json", JSON.stringify(Object.fromEntries(dias.map((d) => [String(d), horas]))));
  }
  const pronto = quem !== "novo" || (dias.length > 0 && periodos.length > 0);
  const { data, error } = useData<Encaixe>(pronto ? `/agenda/encaixe?${q}` : null);
  const alterna = <T,>(lista: T[], v: T) => (lista.includes(v) ? lista.filter((x) => x !== v) : [...lista, v]);
  const marcar = async (inicio: string) => {
    if (quem.startsWith("p")) onMarcar(Number(quem.slice(1)), inicio, 12, freq);
    else if (quem.startsWith("w")) await marcarDaEspera(act, toast, Number(quem.slice(1)), inicio, 12);
  };
  return (
    <section className="card" aria-labelledby="enc-t">
      <div className="card-h"><h2 className="h3" id="enc-t">Encaixar alguém com horário fixo</h2></div>
      <div className="form">
        <Field label="Quem">
          <select className="input" value={quem} onChange={(e) => {
            const f = pts?.find((p) => `p${p.id}` === e.target.value)?.frequencia;  // starts at the patient's own frequency
            setQuem(e.target.value);
            if (f === "semanal" || f === "quinzenal") setFreq(f);
          }}>
            <option value="novo">Alguém novo</option>
            {!!fila?.length && <optgroup label="Lista de espera">{fila.map((w) => <option key={w.id} value={`w${w.id}`}>{w.nome}</option>)}</optgroup>}
            <optgroup label="Pacientes">{(pts ?? []).filter((p) => p.status === "ativo").map((p) => <option key={p.id} value={`p${p.id}`}>{p.nome}</option>)}</optgroup>
          </select>
        </Field>
        <div className="toggle-row" role="radiogroup" aria-label="Frequência">
          {([["semanal", "Toda semana"], ["quinzenal", "A cada 15 dias"]] as const).map(([k, l]) => (
            <button key={k} type="button" role="radio" aria-checked={freq === k} className={`opt ${freq === k ? "on" : ""}`} onClick={() => setFreq(k)}>{l}</button>
          ))}
        </div>
        {quem === "novo" && (
          <>
            <div className="field"><span>Dias que pode</span>
              <div className="ag-dias" role="group" aria-label="Dias que pode">
                {DIAS_SEG_CURTOS.slice(0, ov?.perfil.horarios?.dias?.includes(6) ? 7 : 6).map((n, i) => <button key={n} type="button" aria-pressed={dias.includes(i)} onClick={() => setDias(alterna(dias, i))}>{n}</button>)}
              </div></div>
            <div className="field"><span>Período</span>
              <div className="ag-dias" role="group" aria-label="Período">
                {PERIODOS.map(([n]) => <button key={n} type="button" aria-pressed={periodos.includes(n)} onClick={() => setPeriodos(alterna(periodos, n))}>{n}</button>)}
              </div></div>
          </>
        )}
      </div>
      <div className="ag-encaixe" aria-live="polite">
        {!pronto ? <p className="small muted">Escolha pelo menos um dia e um período.</p> : error ? <p className="small ag-ruim">{error}</p> : !data ? <p className="small faint">Procurando.</p> : (
          <>
            {data.disponibilidade_txt ? <p className="small muted">Pode {data.disponibilidade_txt}.</p>
              : <p className="small muted">Sem disponibilidade cadastrada: vale qualquer horário livre.</p>}
            {data.melhores.length > 0 ? (
              <ul className="ag-melhores">
                {data.melhores.slice(0, 3).map((h, i) => (
                  <li key={h.inicio}>
                    <i className="rank" aria-hidden>{i + 1}</i>
                    <div className="col grow" style={{ gap: 2 }}><b>{h.fixo ? `${h.fixo[0].toUpperCase()}${h.fixo.slice(1)}` : quandoTxt(h.inicio)}, a partir de {dm(h.inicio)}</b><Motivos h={h} compacto /></div>
                    {quem !== "novo" && editar && <button type="button" className="btn sm" onClick={() => marcar(h.inicio)}>Marcar</button>}
                  </li>
                ))}
              </ul>
            ) : data.remanejamentos.length > 0 ? (
              <div className="col" style={{ gap: 12 }}>
                <p className="small">Nenhum horário fixo livre cabe. Com uma mudança:</p>
                {data.remanejamentos.map((r) => (
                  <div key={r.titulo} className="ag-remanejo">
                    <b className="small">{r.titulo}</b>
                    <Passos chave={data.chave} passos={r.passos} />
                  </div>
                ))}
              </div>
            ) : <p className="small muted">Nenhum horário fixo livre cabe, nem com um paciente mudando de horário. Tente outros dias ou períodos.</p>}
          </>
        )}
      </div>
    </section>
  );
}

/* ---------------------------------------------------------------- the rules */
function Preferencias({ p }: { p: PrefsAgenda }) {
  const act = useAction();
  const ajustar = useAcesso().pode("configuracoes");  // the rules are the consultório's settings: a member without them reads
  const [f, setF] = useState(p);
  useEffect(() => setF(p), [p]);
  const mudou = JSON.stringify(f) !== JSON.stringify(p);
  return (
    <section className="card" aria-labelledby="pref-t">
      <div className="card-h"><h2 className="h3" id="pref-t">Como as sugestões são feitas</h2></div>
      <p className="small muted" style={{ marginTop: -6 }}>Sem IA: a agenda pontua cada horário livre. Ganha ponto o que fica colado a outra sessão, dentro da disponibilidade da pessoa e no dia mais leve. Perde o que deixa um intervalo vago ou passa do seu limite.</p>
      <fieldset className="form ag-sem-borda" disabled={!ajustar}>
        <div className="two">
          <Field label="Máximo de sessões por dia">
            <select className="input" value={f.max_dia} onChange={(e) => setF({ ...f, max_dia: Number(e.target.value) })}>
              {[4, 5, 6, 7, 8, 9, 10, 12].map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </Field>
          <Field label="Uma pausa a cada">
            <select className="input" value={f.pausa_horas} onChange={(e) => setF({ ...f, pausa_horas: Number(e.target.value) })}>
              {[[2, "2 horas"], [3, "3 horas"], [4, "4 horas"], [5, "5 horas"], [6, "6 horas"], [0, "Sem limite"]].map(([n, l]) => <option key={n} value={n}>{l}</option>)}
            </select>
          </Field>
        </div>
        <Field label="Para contar como horário fixo, livre nas próximas">
          <select className="input" value={f.ocorrencias} onChange={(e) => setF({ ...f, ocorrencias: Number(e.target.value) })}>
            {[4, 6, 8, 12].map((n) => <option key={n} value={n}>{n} vezes</option>)}
          </select>
        </Field>
        <label className="row" style={{ gap: 10, fontSize: 14, alignItems: "flex-start" }}>
          <input type="checkbox" className="switch" checked={f.feriados} onChange={(e) => setF({ ...f, feriados: e.target.checked })} />
          <span>Não sugerir em feriados<span className="hint" style={{ display: "block" }}>Feriados nacionais, com Carnaval, Sexta-feira Santa e Corpus Christi. Também ficam fora da sua página.</span></span>
        </label>
        {ajustar ? <div><button type="button" className="btn primary sm" disabled={!mudou} onClick={() => act(() => api.put("/agenda/preferencias", f), "Pronto. As sugestões seguem as suas regras.")}>Salvar</button></div>
          : <p className="small muted" style={{ margin: 0 }}>Quem muda essas regras é quem tem acesso às configurações.</p>}
      </fieldset>
    </section>
  );
}

export default function Sugestoes({ aberta }: { aberta: string | null }) {
  const { ov } = useApp();
  const { data, error, reload } = useData<SugestoesAgenda>("/agenda/sugestoes", 60000, true);
  const [novo, setNovo] = useState<{ pid: number; inicio: string; repetir?: number; frequencia?: string } | null>(null);
  useEffect(() => {
    if (aberta && data) document.getElementById(`sug-${aberta}`)?.scrollIntoView({ block: "center" });
  }, [aberta, data]);
  if (error && !data) return <ErrorBox msg={error} retry={reload} />;
  if (!data || !ov) return <Loading />;
  const grupos = new Map<TipoSugestao, Sugestao[]>();
  for (const s of data.sugestoes) grupos.set(s.tipo, [...(grupos.get(s.tipo) ?? []), s]);
  const ordem = [...grupos.entries()].sort((a, b) => b[1][0].prioridade - a[1][0].prioridade);
  const marcar = (pid: number, inicio: string, repetir?: number, frequencia?: string) => setNovo({ pid, inicio, repetir, frequencia });
  return (
    <>
      <div className="kstrip">
        {data.ocupacao.capacidade > 0
          ? <Kpi lead label="Ocupação desta semana" value={`${Math.round(data.ocupacao.pct * 100)}%`} sub={`${horasTxt(data.ocupacao.ocupadas)} de ${horasTxt(data.ocupacao.capacidade)} de atendimento`} />
          : <Kpi lead label="Ocupação desta semana" value="Encerrada" sub="Sem atendimento até o fim da semana" />}
        <Kpi label="Próxima semana" value={`${Math.round(data.proxima_semana.pct * 100)}%`} sub={plural(data.proxima_semana.por_dia.reduce((t, d) => t + d.sessoes, 0), "sessão marcada", "sessões marcadas")} />
        <Kpi label="Horários fixos livres" value={data.fixos_livres.length} sub={`livres nas próximas ${data.preferencias.ocorrencias} semanas`} />
        <Kpi label="Sugestões" value={data.sugestoes.length} sub={data.dispensadas ? `${plural(data.dispensadas, "dispensada", "dispensadas")} por 14 dias` : "as mais úteis primeiro"} />
      </div>
      <div className="grid g-wide ag-sug-grade">
        <div className="col" style={{ gap: 14 }}>
          {ordem.length === 0 ? (
            <section className="card"><Vazio cena="agenda" titulo="Nada para ajustar agora">A agenda está em ordem: sem conflitos, séries em dia e ninguém da lista de espera com horário livre esperando.</Vazio></section>
          ) : ordem.map(([tipo, itens]) => <Grupo key={tipo} tipo={tipo} itens={itens} onMarcar={marcar} aberta={aberta} />)}
        </div>
        <div className="col" style={{ gap: 14 }}>
          <section className="card" aria-labelledby="dias-t">
            <div className="card-h"><h2 className="h3" id="dias-t">Sessões por dia nesta semana</h2>
              <a className="small" href="/agenda" onClick={onLink("/agenda")}>Ver a semana</a></div>
            {data.ocupacao.por_dia.length ? <SessoesPorDia oc={data.ocupacao} titulo="Sessões por dia nesta semana" /> : <p className="small muted">Nenhum dia de atendimento até o fim da semana.</p>}
          </section>
          <Encaixar onMarcar={marcar} />
          <Preferencias p={data.preferencias} />
        </div>
      </div>
      {novo && <NewSession inicio={novo.inicio} patientId={novo.pid} repetir={novo.repetir} frequencia={novo.frequencia} onClose={() => setNovo(null)} />}
    </>
  );
}
