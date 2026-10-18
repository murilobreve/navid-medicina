/** The patient's side of before, during and after each session: the check-in before, the return after,
 *  the daily questions, rescheduling by themselves, the safety plan, documents, the contract and the discharge letter. */
import { useEffect, useId, useState } from "react";
import { FileText, Phone } from "lucide-react";
import { useApp } from "../App";
import { api } from "../lib/api";
import { DIAS, DIAS_CURTOS, dm, first, hm, parse, when } from "../lib/format";
import { navigate, onLink } from "../lib/router";
import { Chip, Field, Loading, PageHead, useAction, useData } from "../components/ui";
import type { Appointment, Checkin, Contato, Livres, Patient, PlanoCampos } from "../lib/types";

/* ---------------------------------------------------------------- small pieces */
/** A 0 to 10 answer. Not inside a <label>: a label would lend its text to the first button. */
export function Escala10({ titulo, valor, set, min, max }: { titulo: string; valor: number | null; set: (v: number | null) => void; min?: string; max?: string }) {
  const id = useId();
  return (
    <div className="field">
      <span id={id}>{titulo}</span>
      <div className="scale10" role="group" aria-labelledby={id}>
        {Array.from({ length: 11 }, (_, i) => (
          <button key={i} type="button" aria-pressed={valor === i} onClick={() => set(valor === i ? null : i)}>{i}</button>
        ))}
      </div>
      {(min || max) && <div className="row tiny muted" style={{ justifyContent: "space-between", maxWidth: 420 }}><span>0, {min}</span><span>10, {max}</span></div>}
    </div>
  );
}

/** Breathe with the circle: in for 4 seconds, out for 6. Slow out-breaths calm the body down. */
export function Respirar({ escuro }: { escuro?: boolean }) {
  const [fase, setFase] = useState<"in" | "out">("in");
  useEffect(() => {
    let t = 0;
    const passo = (f: "in" | "out") => { setFase(f); t = window.setTimeout(() => passo(f === "in" ? "out" : "in"), f === "in" ? 4000 : 6000); };
    t = window.setTimeout(() => passo("out"), 4000);
    return () => window.clearTimeout(t);
  }, []);
  return (
    <div className={`respirar ${escuro ? "escuro" : ""}`} aria-live="off">
      <div className={`circulo ${fase}`} aria-hidden><span>{fase === "in" ? "Inspire" : "Solte devagar"}</span></div>
      <span className="small muted">Inspire em 4 tempos e solte em 6, acompanhando o círculo.</span>
    </div>
  );
}

const quandoSessao = (inicio: string, now: string) => when(inicio, now).replace(" às ", ", às ");

/* ---------------------------------------------------------------- before the session */
/** Whether the check-in of this session is open now (from 24 hours before) and the one already sent. */
export function janelaCheckin(p: Patient, a: Appointment | undefined, now: string): { aberta: boolean; feito?: Checkin } {
  if (!a || p.status === "alta" || !p.config.recursos.checkin || !["agendada", "confirmada"].includes(a.status)) return { aberta: false };
  const horas = (parse(a.inicio).getTime() - parse(now).getTime()) / 3600000;
  return { aberta: horas <= 24 && horas > -1, feito: p.checkins.find((c) => c.appointment_id === a.id) };
}

/** How the person arrives (0 to 10) and what they want to bring. Only the psychologist reads it, before the session. */
export function CheckinForm({ a, now, psi, inicial, onFeito, onVoltar }: { a: Appointment; now: string; psi: string; inicial?: Checkin; onFeito?: () => void; onVoltar?: () => void }) {
  const act = useAction();
  const [chegada, setChegada] = useState<number | null>(inicial?.chegada ?? null);
  const [trazer, setTrazer] = useState(inicial?.trazer ?? "");
  return (
    <section className="card col" style={{ gap: 12, borderColor: "var(--brand-line)" }}>
      <div className="col" style={{ gap: 2 }}>
        <h2 className="h3">Antes da sessão de {quandoSessao(a.inicio, now)}</h2>
        <span className="small muted">Um minuto para chegar com mais clareza. Só {first(psi)} vê.</span>
      </div>
      <Escala10 titulo="Como você está chegando para esta sessão?" valor={chegada} set={setChegada} min="muito mal" max="muito bem" />
      <Field label="O que você quer trazer? (opcional)">
        <textarea className="input" rows={2} maxLength={600} value={trazer} onChange={(e) => setTrazer(e.target.value)} placeholder="Um assunto, uma situação da semana, uma pergunta" />
      </Field>
      <div className="row wrap">
        <button type="button" className="btn primary" disabled={chegada === null && !trazer.trim()}
          onClick={async () => { if (await act(() => api.post(`/appointments/${a.id}/checkin`, { chegada, trazer }), "Check-in enviado.")) onFeito?.(); }}>Enviar check-in</button>
        {onVoltar && <button type="button" className="btn ghost" onClick={onVoltar}>Voltar</button>}
      </div>
    </section>
  );
}

/** The line that says the check-in went, with the way to change it. */
export function CheckinFeito({ c, psi, onMudar, claro }: { c: Checkin; psi: string; onMudar: () => void; claro?: boolean }) {
  return (
    <span className="small row wrap" style={{ gap: 8, color: claro ? undefined : "#DDE4EE" }}>
      <span>Check-in feito{c.chegada !== null ? `: você chega ${c.chegada} de 10` : ""}. {first(psi)} lê antes da sessão.</span>
      <button type="button" className="btn sm ghost" style={claro ? undefined : { color: "#DDE4EE" }} onClick={onMudar}>Mudar</button>
    </span>
  );
}

/* ---------------------------------------------------------------- after the session */
export function RetornoCard({ p, now, psi, aid }: { p: Patient; now: string; psi: string; aid?: number }) {
  const act = useAction();
  const [ouvido, setOuvido] = useState<number | null>(null);
  const [importante, setImportante] = useState<number | null>(null);
  const [comentario, setComentario] = useState("");
  const [enviado, setEnviado] = useState(false);
  if (!p.config.recursos.retorno) return null;
  const feitas = p.sessoes.filter((s) => s.status === "realizada").sort((a, b) => b.inicio.localeCompare(a.inicio));
  const s = aid ? p.sessoes.find((x) => x.id === aid) : feitas[0];
  if (enviado) return <section className="card col" style={{ gap: 4 }}><h2 className="h3">Obrigado.</h2><p className="small muted">{first(psi)} vai ler antes da próxima sessão.</p></section>;
  if (!s || (!aid && (parse(now).getTime() - parse(s.inicio).getTime()) / 86400000 > 3)) return null;
  if (p.retornos.some((r) => r.appointment_id === s.id)) return null;
  return (
    <section className="card col" style={{ gap: 12 }}>
      <div className="col" style={{ gap: 2 }}>
        <h2 className="h3">Como foi a sessão de {dm(s.inicio)}?</h2>
        <span className="small muted">Duas perguntas rápidas, só para {first(psi)}. Uma nota baixa ajuda a ajustar o caminho; não é crítica a ninguém.</span>
      </div>
      <Escala10 titulo="Você se sentiu ouvido(a) e respeitado(a)?" valor={ouvido} set={setOuvido} min="nada" max="totalmente" />
      <Escala10 titulo="Vocês trabalharam no que você queria trabalhar?" valor={importante} set={setImportante} min="nada" max="totalmente" />
      <Field label="Quer dizer mais alguma coisa? (opcional)"><textarea className="input" rows={2} maxLength={600} value={comentario} onChange={(e) => setComentario(e.target.value)} /></Field>
      <div><button type="button" className="btn primary" disabled={ouvido === null || importante === null}
        onClick={async () => { if (await act(() => api.post(`/appointments/${s.id}/retorno`, { ouvido, importante, comentario }))) setEnviado(true); }}>Enviar</button></div>
    </section>
  );
}

/* ---------------------------------------------------------------- the daily questions */
export function SeuDia({ p, now }: { p: Patient; now: string }) {
  const act = useAction();
  const hoje = now.slice(0, 10);
  const ativas = p.medidas.filter((m) => m.ativa);
  const [v, setV] = useState<Record<number, number | null>>({});
  const [mudar, setMudar] = useState(false);
  if (!ativas.length) return null;
  const deHoje = (id: number) => ativas.find((m) => m.id === id)?.respostas.find((r) => r.data === hoje)?.valor;
  const tudo = ativas.every((m) => deHoje(m.id) !== undefined);
  if (tudo && !mudar) return (
    <section className="card col" style={{ gap: 8 }}>
      <div className="card-h" style={{ marginBottom: 0 }}><h2 className="h3">Seu dia</h2><Chip tone="ok">Respondido</Chip></div>
      {ativas.map((m) => <span key={m.id} className="small"><span className="muted">{m.pergunta}</span> <b className="num">{deHoje(m.id)}</b></span>)}
      <div><button type="button" className="btn sm ghost" onClick={() => { setV(Object.fromEntries(ativas.map((m) => [m.id, deHoje(m.id) ?? null]))); setMudar(true); }}>Mudar as respostas</button></div>
    </section>
  );
  const preenchidas = Object.entries(v).filter(([, x]) => x !== null && x !== undefined);
  return (
    <section className="card col" style={{ gap: 14 }}>
      <div className="col" style={{ gap: 2 }}>
        <h2 className="h3">Seu dia</h2>
        <span className="small muted">{ativas.length === 1 ? "Uma pergunta" : `${ativas.length} perguntas`} combinadas com o seu psicólogo. Leva alguns segundos, uma vez por dia.</span>
      </div>
      {ativas.map((m) => (
        <Escala10 key={m.id} titulo={m.pergunta} valor={v[m.id] ?? null} set={(x) => setV({ ...v, [m.id]: x })} min={m.rotulo_min || "nada"} max={m.rotulo_max || "muito"} />
      ))}
      <div><button type="button" className="btn primary" disabled={preenchidas.length === 0}
        onClick={async () => { if (await act(() => api.post(`/patients/${p.id}/medidas/respostas`, { respostas: Object.fromEntries(preenchidas) }), "Respostas de hoje enviadas.")) { setMudar(false); setV({}); } }}>Enviar</button></div>
    </section>
  );
}

/* ---------------------------------------------------------------- moving a session */
export function Remarcar({ a, now, onFim }: { a: Appointment; now: string; onFim: () => void }) {
  const { data } = useData<Livres>(`/livres?dias=21&sessao=${a.id}`);  // where this session fits whole, at its own length
  const act = useAction();
  const [dia, setDia] = useState<string | null>(null);
  const [h, setH] = useState<string | null>(null);
  if (!data) return <Loading />;
  const porDia = new Map<string, string[]>();
  for (const x of data.livres) porDia.set(x.slice(0, 10), [...(porDia.get(x.slice(0, 10)) ?? []), x]);
  const dias = [...porDia.keys()].slice(0, 12);
  if (!dias.length) return <p className="small">Não há horários livres nas próximas semanas. Fale com o seu psicólogo pelo WhatsApp.</p>;
  const d = dia ?? dias[0];
  return (
    <div className="col remarcar" style={{ gap: 10 }}>
      <span className="small">Escolha o novo horário. A sessão de {when(a.inicio, now)} fica livre para outra pessoa.</span>
      <div className="dias-livres" role="group" aria-label="Dia">
        {dias.map((x) => <button key={x} type="button" aria-pressed={x === d} onClick={() => { setDia(x); setH(null); }}><b>{DIAS_CURTOS[parse(x).getDay()]}</b>{dm(x)}</button>)}
      </div>
      <div className="slots" role="group" aria-label="Horário">
        {(porDia.get(d) ?? []).map((x) => <button key={x} type="button" aria-pressed={x === h} onClick={() => setH(x)}>{hm(x)}</button>)}
      </div>
      <div className="row wrap">
        <button type="button" className="btn sm primary" disabled={!h}
          onClick={async () => { if (h && await act(() => api.patch(`/appointments/${a.id}`, { inicio: h }), `Sessão remarcada para ${DIAS[parse(h).getDay()]}, ${dm(h)} às ${hm(h)}.`)) onFim(); }}>
          {h ? `Remarcar para ${DIAS[parse(h).getDay()]}, ${dm(h)} às ${hm(h)}` : "Escolha um horário"}</button>
        <button type="button" className="btn sm" onClick={onFim}>Voltar</button>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- the contract and the discharge */
export function NovoContrato({ p }: { p: Patient }) {
  const act = useAction();
  const [ok, setOk] = useState(false);
  if (!p.contrato_pendente || !p.contrato_aceito_em || p.status === "alta") return null;  // the first one is in "Antes da primeira sessão"
  return (
    <section className="card col" style={{ gap: 10, borderColor: "var(--brand-line)" }}>
      <h2 className="h3">O contrato de atendimento mudou</h2>
      <p className="small muted">Leia a versão nova. O atendimento segue normalmente.</p>
      <div className="callout small" style={{ whiteSpace: "pre-wrap" }}>{p.contrato_texto}</div>
      <label className="row small" style={{ gap: 8 }}><input type="checkbox" checked={ok} onChange={(e) => setOk(e.target.checked)} />Li e aceito a versão nova</label>
      <div><button type="button" className="btn primary" disabled={!ok} onClick={() => act(() => api.patch(`/patients/${p.id}`, { contrato: true }), "Contrato aceito.")}>Enviar</button></div>
    </section>
  );
}

export function CartaAlta({ p, psi }: { p: Patient; psi: string }) {
  if (p.status !== "alta") return null;
  return (
    <section className="card col carta" style={{ gap: 10 }}>
      <span className="contexto">Encerramos o processo em {p.alta_em ? `${dm(p.alta_em)}/${p.alta_em.slice(0, 4)}` : "comum acordo"}</span>
      {p.alta_mensagem ? <p style={{ whiteSpace: "pre-wrap", fontFamily: "var(--font-display)", fontSize: 19, lineHeight: 1.5 }}>{p.alta_mensagem}</p>
        : <p>O nosso processo terminou. O que você construiu aqui continua com você.</p>}
      <span className="small muted">{psi}</span>
      <span className="tiny muted">Se quiser voltar a conversar, mande uma mensagem pelo WhatsApp do consultório. Seus registros continuam guardados.</span>
    </section>
  );
}

/* ---------------------------------------------------------------- the safety plan, on the phone */
export const PLANO_PASSOS: [keyof PlanoCampos, string, string][] = [
  ["sinais", "Sinais de que uma crise pode estar começando", "Pensamentos, sentimentos, situações e comportamentos que avisam"],
  ["estrategias", "O que eu posso fazer sozinho para atravessar o momento", "Coisas simples, que dá para fazer sem ninguém"],
  ["distracoes", "Pessoas e lugares que me ajudam a mudar o foco", "Não precisa contar o que está acontecendo"],
  ["contatos", "Pessoas para quem eu posso pedir ajuda", "Quem você chamaria e o telefone"],
  ["profissionais", "Profissionais e serviços para procurar numa crise", "Psiquiatra, pronto-socorro, CAPS da sua região"],
  ["ambiente", "Como deixar o ambiente mais seguro", "O que tirar de perto, com quem deixar"],
  ["razoes", "O que é importante para mim e vale a pena", "Pessoas, planos, coisas que você quer viver"],
];

const tel = (t: string) => `tel:${t.replace(/[^\d+]/g, "")}`;

export function PortalPlano({ pid }: { pid: number }) {
  const { pub } = useApp();
  const { data: p } = useData<Patient>(`/patients/${pid}`);
  const act = useAction();
  const [ed, setEd] = useState<PlanoCampos | null>(null);
  if (!p || !pub) return <Loading />;
  const psi = pub.perfil.nome || "seu psicólogo";
  const c = p.plano?.campos;
  const salvar = async () => { if (ed && await act(() => api.put(`/patients/${pid}/plano`, { campos: ed, versao: p.plano?.versao ?? 0 }), "Plano salvo.")) setEd(null); };
  return (
    <>
      <PageHead title="Seu plano de segurança" sub={`Feito com ${psi}, para os momentos difíceis. Fica aqui no seu acesso, para abrir quando precisar.`} />
      <section className="card dark col sos" style={{ gap: 10 }}>
        <b style={{ color: "#EEF2F8" }}>Se estiver em perigo agora</b>
        <div className="row wrap" style={{ gap: 8 }}>
          <a className="btn primary lg" href="tel:188"><Phone size={16} />CVV 188</a>
          <a className="btn lg" href="tel:192"><Phone size={16} />SAMU 192</a>
          {(c?.contatos ?? []).filter((x) => x.telefone).slice(0, 2).map((x) => <a key={x.nome + x.telefone} className="btn lg" href={tel(x.telefone)}><Phone size={16} />{first(x.nome)}</a>)}
        </div>
        <span className="small muted">O CVV atende de graça, 24 horas, pelo 188. Também tem chat em cvv.org.br.</span>
      </section>
      {!c && !ed ? (
        <div className="card empty"><b>Ainda não há um plano.</b><span>Ele é escrito junto com {first(psi)}, numa sessão. Se quiser, comece por aqui e leve para conversar.</span>
          <button type="button" className="btn" onClick={() => setEd({ sinais: "", estrategias: "", distracoes: "", contatos: [], profissionais: "", ambiente: "", razoes: "" })}>Começar</button></div>
      ) : ed ? (
        <section className="card col" style={{ gap: 14 }}>
          <PlanoForm campos={ed} set={setEd} />
          <div className="row wrap"><button type="button" className="btn primary" onClick={salvar}>Salvar o plano</button><button type="button" className="btn ghost" onClick={() => setEd(null)}>Cancelar</button></div>
        </section>
      ) : (
        <>
          <ol className="plano">
            {PLANO_PASSOS.map(([k, t], i) => (
              <li key={k}>
                <span className="n" aria-hidden>{i + 1}</span>
                <div className="col" style={{ gap: 4 }}>
                  <b>{t}</b>
                  {k === "contatos" ? ((c!.contatos ?? []).length === 0 ? <span className="small muted">Ainda vazio.</span> : (
                    <ul className="contatos">{c!.contatos.map((x: Contato) => <li key={x.nome + x.telefone}><span>{x.nome}</span>{x.telefone && <a className="btn sm" href={tel(x.telefone)}><Phone size={13} />{x.telefone}</a>}</li>)}</ul>
                  )) : <p className="small" style={{ whiteSpace: "pre-wrap" }}>{(c![k] as string) || <span className="muted">Ainda vazio.</span>}</p>}
                </div>
              </li>
            ))}
          </ol>
          <div className="row wrap">
            <button type="button" className="btn" onClick={() => setEd(JSON.parse(JSON.stringify(c)))}>Completar o plano</button>
            {p.plano && <span className="tiny muted">Atualizado por {p.plano.atualizado_por === "pac" ? "você" : first(psi)} em {dm(p.plano.atualizado_em)}.</span>}
          </div>
        </>
      )}
    </>
  );
}

/** The plan's fields, used by the patient on the phone and by the psychologist in session. */
export function PlanoForm({ campos, set }: { campos: PlanoCampos; set: (c: PlanoCampos) => void }) {
  const contatos = campos.contatos.length ? campos.contatos : [{ nome: "", telefone: "" }];
  const mudarContato = (i: number, k: keyof Contato, v: string) => set({ ...campos, contatos: contatos.map((x, j) => (j === i ? { ...x, [k]: v } : x)) });
  return (
    <div className="form">
      {PLANO_PASSOS.map(([k, t, dica], i) => k === "contatos" ? (
        <fieldset key={k} className="field" style={{ border: 0, padding: 0, margin: 0 }}>
          <span>{i + 1}. {t}</span>
          {contatos.map((x, j) => (
            <div key={j} className="two" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
              <input className="input" aria-label={`Nome ${j + 1}`} placeholder="Nome" value={x.nome} onChange={(e) => mudarContato(j, "nome", e.target.value)} />
              <input className="input" aria-label={`Telefone ${j + 1}`} placeholder="Telefone" inputMode="tel" value={x.telefone} onChange={(e) => mudarContato(j, "telefone", e.target.value)} />
            </div>
          ))}
          {contatos.length < 6 && <div><button type="button" className="btn sm ghost" onClick={() => set({ ...campos, contatos: [...contatos, { nome: "", telefone: "" }] })}>Mais uma pessoa</button></div>}
          <span className="hint">{dica}</span>
        </fieldset>
      ) : (
        <Field key={k} label={`${i + 1}. ${t}`} hint={dica}>
          <textarea className="input" rows={2} value={campos[k] as string} onChange={(e) => set({ ...campos, [k]: e.target.value })} />
        </Field>
      ))}
    </div>
  );
}

/* ---------------------------------------------------------------- documents */
export function PortalDocumentos({ pid }: { pid: number }) {
  const { data: p } = useData<Patient>(`/patients/${pid}`);
  if (!p) return <Loading />;
  return (
    <>
      <PageHead title="Seus documentos" sub="Declarações, comprovantes e cartas do consultório. Abra e salve em PDF pelo botão de imprimir." />
      {p.documentos.length === 0 ? <div className="card empty"><b>Nenhum documento ainda.</b><span>Precisa de uma declaração de acompanhamento ou de um comprovante? Peça ao seu psicólogo.</span></div> : (
        <section className="card flush">
          <ul className="list" style={{ padding: "4px 16px" }}>
            {p.documentos.map((d) => (
              <li key={d.id}>
                <FileText size={17} />
                <a className="grow" href={`/paciente/documentos/${d.id}`} onClick={onLink(`/paciente/documentos/${d.id}`)} style={{ color: "inherit", fontWeight: 500 }}>{d.titulo}</a>
                <span className="small muted">{dm(d.criado_em)}/{d.criado_em.slice(0, 4)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      <div><button type="button" className="btn ghost" onClick={() => navigate("/paciente")}>Voltar ao início</button></div>
    </>
  );
}
