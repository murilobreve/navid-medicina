/** The patient's side of before, during and after each session: the check-in before, the return after,
 *  the daily questions, rescheduling by themselves, the safety plan, documents, the contract and the discharge letter. */
import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { FileText, Phone, X } from "lucide-react";
import { useApp } from "../App";
import { api } from "../lib/api";
import { DIAS, DIAS_CURTOS, dm, first, hm, parse, when } from "../lib/format";
import type { Marca } from "../lib/marca";
import { guardarRascunho, lerRascunho } from "../lib/rascunho";
import { navigate, onLink } from "../lib/router";
import { Chip, ErrorBox, Field, Loading, PageHead, useAction, useConfirmar, useData, Vazio } from "../components/ui";
import type { Appointment, Checkin, Contato, Livres, Patient, PlanoCampos } from "../lib/types";
import { ContratosAceitos } from "../components/ContratoLeitura";

/* ---------------------------------------------------------------- small pieces */
/** The patient's own data, shared by the portal's screens: a screen opens at once with the last answer (no blank page on
 *  every tab) and asks again in the background, after each save and every `every` ms while the tab is visible. An answer
 *  younger than FRESCO is not asked again (switching tabs). Kept per login, so another person on the same browser never
 *  sees it. */
const guardados = new Map<string, { p: Patient; em: number }>();
const pedidos = new Map<string, Promise<Patient>>();
const FRESCO = 30000;
// a save makes every kept answer old (ui.recarregar): the next screen asks again, never joining a request made before it
window.addEventListener("diva:changed", () => {
  pedidos.clear();
  for (const g of guardados.values()) g.em = 0;
});
function pedirPaciente(chave: string, caminho: string): Promise<Patient> {
  let pedido = pedidos.get(chave);
  if (!pedido) {
    const novo = api.get<Patient>(caminho).then((p) => { guardados.set(chave, { p, em: Date.now() }); return p; });
    novo.then(() => {}, () => {}).finally(() => { if (pedidos.get(chave) === novo) pedidos.delete(chave); });
    pedidos.set(chave, novo);
    pedido = novo;
  }
  return pedido;
}
export function usePaciente(pid: number, every = 60000) {
  const { user } = useApp();
  const chave = `${user?.slug}:${user?.id}:${pid}`;
  const caminho = `/patients/${pid}`;
  const [dados, setDados] = useState<{ chave: string; p: Patient } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);
  const reload = useCallback(() => {
    const n = ++seq.current;
    pedirPaciente(chave, caminho).then((p) => { if (n === seq.current) { setDados({ chave, p }); setError(null); } },
      (e: Error) => { if (n === seq.current) setError(e.message); });
  }, [chave, caminho]);
  useEffect(() => {
    const g = guardados.get(chave);
    if (!g || Date.now() - g.em > FRESCO) reload();
    let velho = false;
    const tick = () => { if (document.hidden) velho = true; else reload(); };  // a hidden tab asks nothing
    const volta = () => { if (!document.hidden && velho) { velho = false; reload(); } };
    const mudou = (e: Event) => { const c = (e as CustomEvent<string[] | undefined>).detail; if (!c || c.some((x) => caminho.startsWith(x))) reload(); };
    window.addEventListener("diva:changed", mudou);
    document.addEventListener("visibilitychange", volta);
    const t = window.setInterval(tick, every);
    return () => {
      seq.current++;  // an answer still on its way is for a screen that is gone
      window.removeEventListener("diva:changed", mudou);
      document.removeEventListener("visibilitychange", volta);
      window.clearInterval(t);
    };
  }, [reload, chave, caminho, every]);
  const data = (dados?.chave === chave ? dados.p : null) ?? guardados.get(chave)?.p ?? null;
  return { data, error: data ? null : error, reload };
}

/** Who the patient's screens name: the psychologist's first name, or the clinic while the profile has no name. */
export const quem = (nome: string | undefined, inicio = false) => (nome?.trim() ? first(nome.trim()) : inicio ? "A clínica" : "a clínica");
/** quem() after "de" or "por", which the clinic contracts: "de Helena", "da clínica", "pela clínica". */
export const quemCom = (prep: "de" | "por", nome: string | undefined) => (nome?.trim() ? `${prep} ${first(nome.trim())}` : prep === "de" ? "da clínica" : "pela clínica");

/** The clinic's WhatsApp, when the psychologist shows it (Configurações): the link to write there, or null. */
export function zapDaClinica(m: Marca | null): string | null {
  const d = (m?.whatsapp ?? "").replace(/\D/g, "");
  return d.length >= 10 ? `https://wa.me/${d.length <= 11 ? `55${d}` : d}` : null;
}

/** What is left of a field with a limit, from 80% of it on (over the limit the text is refused, never cut). */
export function Limite({ n, max }: { n: number; max: number }) {
  if (n < max * 0.8) return null;
  return <span className={`limite ${n >= max ? "cheio" : ""}`}>{n.toLocaleString("pt-BR")}/{max.toLocaleString("pt-BR")}</span>;
}

/** A form kept in this browser while it is written (lib/rascunho: one login, 7 days, gone at logout): a reload, the phone
 *  switching apps or another tab does not lose it. Back to `vazio`, the draft goes away. Keyed by clinic and user: ids
 *  restart in each clinic, and a session that expires leaves its drafts behind for whoever signs in next. */
export function useRascunho<T>(chave: string, vazio: T): [T, (v: T) => void, () => void] {
  const { user } = useApp();
  const k = `portal:${user?.slug}:${user?.id}:${chave}`;
  const [v, setV] = useState<T>(() => lerRascunho<T>(k)?.dados ?? vazio);
  const base = useRef(JSON.stringify(vazio));
  const set = useCallback((x: T) => { setV(x); guardarRascunho(k, JSON.stringify(x) === base.current ? null : x); }, [k]);
  const limpar = useCallback(() => { setV(JSON.parse(base.current) as T); guardarRascunho(k, null); }, [k]);
  return [v, set, limpar];
}

/** The crisis numbers as buttons that dial: on the phone, one tap. `children`: more buttons on the same row. */
export function Crise({ lg, children }: { lg?: boolean; children?: ReactNode }) {
  return (
    <div className="row wrap" style={{ gap: 8 }}>
      <a className={`btn primary ${lg ? "lg" : ""}`} href="tel:188"><Phone size={16} aria-hidden />CVV 188</a>
      <a className={`btn ${lg ? "lg" : ""}`} href="tel:192"><Phone size={16} aria-hidden />SAMU 192</a>
      {children}
    </div>
  );
}

/** A 0 to 10 answer: one group of radio buttons, one Tab stop, the arrows move along it; 44 px to touch, 6 + 5 on the
 *  phone. Not inside a <label>: a label would lend its text to the first button. `oculto`: the title only for screen readers.
 *  `extra`: shown beside the title, left out of the group's name. */
export function Escala10({ titulo, extra, valor, set, min, max, oculto }: { titulo: ReactNode; extra?: ReactNode; valor: number | null; set: (v: number | null) => void; min?: string; max?: string; oculto?: boolean }) {
  const id = useId();
  const grupo = useRef<HTMLDivElement>(null);
  const tecla = (e: KeyboardEvent, i: number) => {
    const para = ({ ArrowRight: i + 1, ArrowDown: i + 1, ArrowLeft: i - 1, ArrowUp: i - 1, Home: 0, End: 10 } as Record<string, number>)[e.key];
    if (para === undefined) return;
    e.preventDefault();
    const n = Math.max(0, Math.min(10, para));
    set(n);
    grupo.current?.querySelectorAll<HTMLButtonElement>("button")[n]?.focus();
  };
  return (
    <div className="field">
      <span className={oculto ? "sr-only" : undefined}><span id={id}>{titulo}</span>{extra && <> {extra}</>}</span>
      <div className="scale10" role="radiogroup" aria-labelledby={id} ref={grupo}>
        {Array.from({ length: 11 }, (_, i) => (
          <button key={i} type="button" role="radio" aria-checked={valor === i} tabIndex={(valor ?? 0) === i ? 0 : -1}
            onClick={() => set(valor === i ? null : i)} onKeyDown={(e) => tecla(e, i)}>{i}</button>
        ))}
      </div>
      {(min || max) && <div className="row tiny muted escala10-pontas"><span>0, {min}</span><span>10, {max}</span></div>}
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
  const [ck, setCk, limpar] = useRascunho(`${a.patient_id}:checkin:${a.id}`, { chegada: inicial?.chegada ?? null, trazer: inicial?.trazer ?? "" });
  const { chegada, trazer } = ck;
  return (
    <section className="card col" style={{ gap: 12, borderColor: "var(--brand-line)" }}>
      <div className="col" style={{ gap: 2 }}>
        <h2 className="h3">Antes da sessão de {quandoSessao(a.inicio, now)}</h2>
        <span className="small muted">Um minuto para chegar com mais clareza. Só {quem(psi)} vê.</span>
      </div>
      <Escala10 titulo="Como você está chegando para esta sessão?" valor={chegada} set={(x) => setCk({ ...ck, chegada: x })} min="muito mal" max="muito bem" />
      <Field label="O que você quer trazer? (opcional)">
        <textarea className="input" rows={2} maxLength={600} value={trazer} onChange={(e) => setCk({ ...ck, trazer: e.target.value })} placeholder="Um assunto, uma situação da semana, uma pergunta" />
        <Limite n={trazer.length} max={600} />
      </Field>
      <div className="row wrap">
        <button type="button" className="btn primary" disabled={chegada === null && !trazer.trim()}
          onClick={async () => { if (await act(() => api.post(`/appointments/${a.id}/checkin`, { chegada, trazer }), "Check-in enviado.")) { limpar(); onFeito?.(); } }}>Enviar check-in</button>
        {onVoltar && <button type="button" className="btn ghost" onClick={onVoltar}>Cancelar</button>}
      </div>
    </section>
  );
}

/** The line that says the check-in went, with the way to change it. */
export function CheckinFeito({ c, psi, onMudar, claro }: { c: Checkin; psi: string; onMudar: () => void; claro?: boolean }) {
  return (
    <span className="small row wrap" style={{ gap: 8, color: claro ? undefined : "#DDE4EE" }}>
      <span>Check-in feito{c.chegada !== null ? `: você chega ${c.chegada} de 10` : ""}. {quem(psi, true)} lê antes da sessão.</span>
      <button type="button" className="btn sm ghost" style={claro ? undefined : { color: "#DDE4EE" }} onClick={onMudar}>Mudar</button>
    </span>
  );
}

/* ---------------------------------------------------------------- the daily questions */
export function SeuDia({ p, now, psi }: { p: Patient; now: string; psi: string }) {
  const act = useAction();
  const hoje = now.slice(0, 10);
  const ativas = p.medidas.filter((m) => m.ativa);
  // what was changed on the screen; the rest shows today's answer, so a partial send keeps what went
  const [v, setV] = useState<Record<number, number | null>>({});
  const [mudar, setMudar] = useState(false);
  if (!ativas.length) return null;
  const deHoje = (id: number) => ativas.find((m) => m.id === id)?.respostas.find((r) => r.data === hoje)?.valor;
  const valor = (id: number) => (id in v ? v[id] : deHoje(id) ?? null);
  const tudo = ativas.every((m) => deHoje(m.id) !== undefined);
  if (tudo && !mudar) return (
    <section className="card col" style={{ gap: 8 }}>
      <div className="card-h" style={{ marginBottom: 0 }}><h2 className="h3">Seu dia</h2><Chip tone="ok">Respondido</Chip></div>
      {ativas.map((m) => <span key={m.id} className="small"><span className="muted">{m.pergunta}</span> <b className="num">{deHoje(m.id)}</b></span>)}
      <div><button type="button" className="btn sm ghost" onClick={() => setMudar(true)}>Mudar as respostas</button></div>
    </section>
  );
  const novas = ativas.filter((m) => valor(m.id) !== null && valor(m.id) !== deHoje(m.id));
  const faltam = ativas.filter((m) => valor(m.id) === null).length;
  const enviadas = !faltam ? "Respostas de hoje enviadas." : `${novas.length === 1 ? "Resposta enviada" : "Respostas enviadas"}. ${faltam === 1 ? "A outra fica" : "As outras ficam"} para quando quiser.`;
  return (
    <section className="card col" style={{ gap: 14 }}>
      <div className="col" style={{ gap: 2 }}>
        <h2 className="h3">Seu dia</h2>
        <span className="small muted">{ativas.length === 1 ? "Uma pergunta" : `${ativas.length} perguntas`} combinadas com {quem(psi)}. Leva alguns segundos, uma vez por dia.</span>
      </div>
      {ativas.map((m) => (
        <Escala10 key={m.id} titulo={m.pergunta} extra={deHoje(m.id) !== undefined && <Chip tone="ok">Respondida</Chip>}
          valor={valor(m.id)} set={(x) => setV({ ...v, [m.id]: x })} min={m.rotulo_min || "nada"} max={m.rotulo_max || "muito"} />
      ))}
      <div className="row wrap">
        <button type="button" className="btn primary" disabled={novas.length === 0}
          onClick={async () => { if (await act(() => api.post(`/patients/${p.id}/medidas/respostas`, { respostas: Object.fromEntries(novas.map((m) => [m.id, valor(m.id)])) }), enviadas)) { setMudar(false); setV({}); } }}>Enviar</button>
        {mudar && <button type="button" className="btn ghost" onClick={() => { setMudar(false); setV({}); }}>Cancelar</button>}
      </div>
    </section>
  );
}

/* ---------------------------------------------------------------- moving a session */
export function Remarcar({ a, now, onFim }: { a: Appointment; now: string; onFim: () => void }) {
  const { pub, marca } = useApp();
  const { data, error, reload } = useData<Livres>(`/livres?dias=21&sessao=${a.id}`);  // where this session fits whole, at its own length
  const act = useAction();
  const [dia, setDia] = useState<string | null>(null);
  const [h, setH] = useState<string | null>(null);
  if (error && !data) return <p className="small row wrap" style={{ gap: 8 }}>Não deu para ver os horários livres. <button type="button" className="btn sm" onClick={reload}>Tentar de novo</button><button type="button" className="btn sm" onClick={onFim}>Fechar</button></p>;
  if (!data) return <Loading />;
  const porDia = new Map<string, string[]>();
  for (const x of data.livres.filter((x) => x !== a.inicio)) porDia.set(x.slice(0, 10), [...(porDia.get(x.slice(0, 10)) ?? []), x]);
  const dias = [...porDia.keys()].slice(0, 12);
  const zap = zapDaClinica(marca);
  if (!dias.length) return (
    <div className="col" style={{ gap: 8 }}>
      <p className="small">Não há horários livres nas próximas semanas. Para combinar outro, fale com {quem(pub?.perfil.nome)}{zap ? <> pelo <a href={zap} target="_blank" rel="noopener noreferrer">WhatsApp da clínica</a></> : ""}.</p>
      <div><button type="button" className="btn sm" onClick={onFim}>Fechar</button></div>
    </div>
  );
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
        <button type="button" className="btn sm" onClick={onFim}>Cancelar</button>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- the discharge (the contract is in components/Contrato) */
export function CartaAlta({ p, psi }: { p: Patient; psi: string }) {
  const { marca } = useApp();
  if (p.status !== "alta") return null;
  const zap = zapDaClinica(marca);
  return (
    <section className="card col carta" style={{ gap: 10 }}>
      <span className="contexto">Encerramos o processo em {p.alta_em ? `${dm(p.alta_em)}/${p.alta_em.slice(0, 4)}` : "comum acordo"}</span>
      {p.alta_mensagem ? <p style={{ whiteSpace: "pre-wrap", fontFamily: "var(--font-display)", fontSize: 19, lineHeight: 1.5 }}>{p.alta_mensagem}</p>
        : <p>O nosso processo terminou. O que você construiu aqui continua com você.</p>}
      <span className="small muted">{psi}</span>
      <span className="tiny muted">Se quiser voltar a conversar, {zap ? <>mande uma mensagem pelo <a href={zap} target="_blank" rel="noopener noreferrer">WhatsApp da clínica</a></> : `fale com ${quem(psi)}`}. Seus registros continuam guardados.</span>
    </section>
  );
}

/* ---------------------------------------------------------------- the safety plan, on the phone */
export const PLANO_PASSOS: [keyof PlanoCampos, string, string][] = [
  ["sinais", "Sinais de que uma crise pode estar começando", "Pensamentos, sentimentos, situações e comportamentos que avisam"],
  ["estrategias", "O que eu posso fazer por conta própria para atravessar o momento", "Coisas simples, que dá para fazer sem ninguém"],
  ["distracoes", "Pessoas e lugares que me ajudam a mudar o foco", "Não precisa contar o que está acontecendo"],
  ["contatos", "Pessoas para quem eu posso pedir ajuda", "Quem você chamaria e o telefone"],
  ["profissionais", "Profissionais e serviços para procurar numa crise", "Psiquiatra, pronto-socorro, CAPS da sua região"],
  ["ambiente", "Como deixar o ambiente mais seguro", "O que tirar de perto, com quem deixar"],
  ["razoes", "O que é importante para mim e vale a pena", "Pessoas, planos, coisas que você quer viver"],
];

const tel = (t: string) => `tel:${t.replace(/[^\d+]/g, "")}`;
const PLANO_MAX = 1500;  // each written step (app/jornada.py)
/** A phone the "call" button can dial: the area code and the number (10 to 13 digits). Empty is fine: no phone. */
export const telValido = (t: string) => !t.trim() || (/^[\d\s()+.-]+$/.test(t.trim()) && t.replace(/\D/g, "").length >= 10 && t.replace(/\D/g, "").length <= 13);
const telBonito = (t: string) => {
  const d = t.replace(/\D/g, "");
  return d.length === 11 ? `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}` : d.length === 10 ? `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}` : t.trim();
};
/** What keeps the plan from being saved: a phone that would not dial, a phone without a name, a step over the limit. */
export function problemaDoPlano(c: PlanoCampos): string | null {
  for (const x of c.contatos) {
    if (!telValido(x.telefone)) return `Confira o telefone de ${x.nome.trim() || "um dos contatos"}: o DDD e o número.`;
    if (x.telefone.trim() && !x.nome.trim()) return `Escreva o nome de quem atende no ${x.telefone.trim()}.`;
  }
  const longo = PLANO_PASSOS.find(([k]) => k !== "contatos" && (c[k] as string).trim().length > PLANO_MAX);
  return longo ? `"${longo[1]}" passou de 1.500 caracteres.` : null;
}
const PLANO_VAZIO: PlanoCampos = { sinais: "", estrategias: "", distracoes: "", contatos: [], profissionais: "", ambiente: "", razoes: "" };

export function PortalPlano({ pid }: { pid: number }) {
  const { pub } = useApp();
  const { data: p, error, reload } = usePaciente(pid);
  const act = useAction();
  const confirmar = useConfirmar();
  // the plan being written, kept on this phone until it is saved (with the version it started from: the other person may save meanwhile)
  const [ed, setEd, descartar] = useRascunho<{ campos: PlanoCampos; versao: number } | null>(`${pid}:plano`, null);
  const [tentou, setTentou] = useState(false);
  if (error && !p) return <ErrorBox msg={error} retry={reload} />;
  if (!p || !pub) return <Loading />;
  const psi = pub.perfil.nome;
  const c = p.plano?.campos;
  const problema = ed ? problemaDoPlano(ed.campos) : null;
  const salvar = async () => {
    setTentou(true);
    if (ed && !problema && await act(() => api.put(`/patients/${pid}/plano`, { campos: ed.campos, versao: ed.versao }), "Plano salvo.")) { descartar(); setTentou(false); }
  };
  const cancelar = async () => {
    const mudou = ed && JSON.stringify(ed.campos) !== JSON.stringify(c ?? PLANO_VAZIO);
    if (!mudou || await confirmar({ titulo: "Descartar o que você escreveu?", texto: "As mudanças no plano ainda não foram salvas.", confirmar: "Descartar", cancelar: "Continuar escrevendo", perigo: true })) descartar();
  };
  const ligaveis = (c?.contatos ?? []).filter((x) => x.telefone.trim() && telValido(x.telefone));
  return (
    <>
      <PageHead title="Seu plano de segurança" sub={`Feito com ${quem(psi)}, para os momentos difíceis. Fica aqui no seu acesso, para abrir quando precisar.`} />
      <section className="card dark col sos" style={{ gap: 10 }}>
        <b style={{ color: "#EEF2F8" }}>Se estiver em perigo agora</b>
        <Crise lg>
          {ligaveis.slice(0, 2).map((x) => <a key={x.nome + x.telefone} className="btn lg" href={tel(x.telefone)}><Phone size={16} aria-hidden />{first(x.nome) || x.telefone}</a>)}
        </Crise>
        <span className="small muted">O CVV atende de graça, 24 horas, pelo 188. Também tem chat em cvv.org.br.</span>
      </section>
      {!c && !ed ? (
        <div className="card"><Vazio compacto cena="plano-de-seguranca" titulo="Ainda não há um plano"
          acao={<button type="button" className="btn" onClick={() => setEd({ campos: PLANO_VAZIO, versao: p.plano?.versao ?? 0 })}>Começar</button>}>
          Ele é escrito junto com {quem(psi)}, numa sessão. Se quiser, comece por aqui e leve para conversar.</Vazio></div>
      ) : ed ? (
        <section className="card col" style={{ gap: 14 }}>
          <PlanoForm campos={ed.campos} set={(x) => setEd({ ...ed, campos: x })} />
          {tentou && problema && <p className="small" role="alert" style={{ color: "var(--bad)", margin: 0 }}>{problema}</p>}
          <div className="row wrap"><button type="button" className="btn primary" onClick={salvar}>Salvar o plano</button><button type="button" className="btn ghost" onClick={cancelar}>Cancelar</button>
            <span className="tiny muted">O que você escreve fica guardado neste aparelho até salvar.</span></div>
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
                    <ul className="contatos">{c!.contatos.map((x: Contato) => <li key={x.nome + x.telefone}><span>{x.nome}</span>
                      {x.telefone && (telValido(x.telefone) ? <a className="btn sm" href={tel(x.telefone)}><Phone size={13} aria-hidden />{x.telefone}</a>
                        : <span className="small muted">{x.telefone} (confira o número)</span>)}</li>)}</ul>
                  )) : <p className="small" style={{ whiteSpace: "pre-wrap" }}>{(c![k] as string) || <span className="muted">Ainda vazio.</span>}</p>}
                </div>
              </li>
            ))}
          </ol>
          <div className="row wrap">
            <button type="button" className="btn" onClick={() => setEd({ campos: JSON.parse(JSON.stringify(c)), versao: p.plano?.versao ?? 0 })}>Completar o plano</button>
            {p.plano && <span className="tiny muted">Atualizado {p.plano.atualizado_por === "pac" ? "por você" : quemCom("por", psi)} em {dm(p.plano.atualizado_em)}.</span>}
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
  const [foco, setFoco] = useState<number | null>(null);  // the phone being typed: its error waits for the person to leave it
  const antes = useRef("");  // that phone as it was on focus: only a number typed now is formatted, a saved one stays as is
  return (
    <div className="form">
      {PLANO_PASSOS.map(([k, t, dica], i) => k === "contatos" ? (
        <fieldset key={k} className="field" style={{ border: 0, padding: 0, margin: 0 }}>
          <span>{i + 1}. {t}</span>
          {contatos.map((x, j) => {
            const errado = !telValido(x.telefone) && foco !== j;
            return (
              <div key={j} className="col" style={{ gap: 4 }}>
                <div className="plano-contato">
                  <input className="input" aria-label={`Nome ${j + 1}`} placeholder="Nome" maxLength={60} value={x.nome} onChange={(e) => mudarContato(j, "nome", e.target.value)} />
                  <input className="input" aria-label={`Telefone ${j + 1}`} placeholder="(11) 98765-4321" inputMode="tel" autoComplete="off" maxLength={20} value={x.telefone}
                    aria-invalid={errado || undefined} aria-describedby={errado ? `tel-erro-${j}` : undefined}
                    onChange={(e) => mudarContato(j, "telefone", e.target.value)} onFocus={() => { setFoco(j); antes.current = x.telefone; }}
                    onBlur={() => { setFoco(null); if (x.telefone !== antes.current && telValido(x.telefone) && x.telefone.trim()) mudarContato(j, "telefone", telBonito(x.telefone)); }} />
                  {(x.nome || x.telefone || contatos.length > 1) && (
                    <button type="button" className="btn sm ghost" aria-label={`Tirar ${x.nome.trim() || `o contato ${j + 1}`}`} title="Tirar"
                      onClick={() => set({ ...campos, contatos: contatos.filter((_, n) => n !== j) })}><X size={15} /></button>
                  )}
                </div>
                {errado && <span id={`tel-erro-${j}`} className="small" style={{ color: "var(--bad)" }}>Escreva o DDD e o número, como (11) 98765-4321.</span>}
              </div>
            );
          })}
          {contatos.length < 6 && <div><button type="button" className="btn sm ghost" onClick={() => set({ ...campos, contatos: [...contatos, { nome: "", telefone: "" }] })}>Mais uma pessoa</button></div>}
          <span className="hint">{dica}</span>
        </fieldset>
      ) : (
        <Field key={k} label={`${i + 1}. ${t}`} hint={dica}>
          <textarea className="input" rows={2} maxLength={PLANO_MAX} value={campos[k] as string} onChange={(e) => set({ ...campos, [k]: e.target.value })} />
          <Limite n={(campos[k] as string).length} max={PLANO_MAX} />
        </Field>
      ))}
    </div>
  );
}

/* ---------------------------------------------------------------- documents */
export function PortalDocumentos({ pid }: { pid: number }) {
  const { pub } = useApp();
  const { data: p, error, reload } = usePaciente(pid);
  if (error && !p) return <ErrorBox msg={error} retry={reload} />;
  if (!p) return <Loading />;
  return (
    <>
      <PageHead title="Seus documentos" sub="Declarações, comprovantes e cartas da clínica. Abra e salve em PDF pelo botão de imprimir." />
      <ContratosAceitos lista={p.contratos_aceitos} pid={p.id} />
      {p.documentos.length === 0 ? p.contratos_aceitos.length > 0 ? null : (
        <div className="card"><Vazio compacto cena="documentos" titulo="Nenhum documento ainda">
          Precisa de uma declaração de acompanhamento ou de um comprovante? Fale com {quem(pub?.perfil.nome)}.</Vazio></div>
      ) : (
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
