/** The psychologist's side of what happens around each session, inside the patient's page: measures (questionnaires, the
 *  patient's own daily questions, how each session felt), the safety plan, documents and the discharge. */
import { useState, type ReactNode } from "react";
import { FileText, Pause, Play, Plus } from "lucide-react";
import { useApp } from "../App";
import { api } from "../lib/api";
import { dm, first, money, monthName, plural } from "../lib/format";
import { navigate, onLink } from "../lib/router";
import { Chip, Field, useAction } from "../components/ui";
import { PLANO_PASSOS, PlanoForm } from "./Jornada";
import type { Medida, Patient, PlanoCampos, TipoDoc } from "../lib/types";
import { Vazio } from "../components/ui";
import { Cena } from "../components/Desenhos";

/* ---------------------------------------------------------------- measures */
export function TabMedidas({ p, questionarios }: { p: Patient; questionarios: ReactNode }) {
  return (
    <>
      {p.trajetoria && (
        <div className="note col" style={{ gap: 4 }}>
          <b>{first(p.nome)} está melhorando menos que o esperado.</b>
          <span>O {p.escala} foi de {p.trajetoria.inicio} para {p.trajetoria.atual} em {p.trajetoria.semanas} semanas, menos de 20% de queda. Vale conversar com {first(p.nome)} sobre como sente o processo, rever a formulação e os objetivos, ou pensar num encaminhamento. É um lembrete para olhar, não um diagnóstico.</span>
          <div><a className="btn sm" href={`/pacientes/${p.id}?aba=formulacao`} onClick={onLink(`/pacientes/${p.id}?aba=formulacao`)}>Abrir a formulação</a></div>
        </div>
      )}
      <PerguntasDoDia p={p} />
      {(p.config.recursos.retorno || p.retornos.length > 0) && <Retornos p={p} />}
      {questionarios}
    </>
  );
}

function PerguntasDoDia({ p }: { p: Patient }) {
  const act = useAction();
  const [f, setF] = useState({ pergunta: "", rotulo_min: "nada", rotulo_max: "muito" });
  const ativas = p.medidas.filter((m) => m.ativa);
  const sugestoes = p.config.medidas.filter((s) => !p.medidas.some((m) => m.pergunta === s.pergunta));
  const criar = async (x: typeof f) => { if (await act(() => api.post(`/patients/${p.id}/medidas`, x), `Pergunta enviada para o celular de ${first(p.nome)}.`)) setF({ pergunta: "", rotulo_min: "nada", rotulo_max: "muito" }); };
  return (
    <section className="card col" style={{ gap: 14 }}>
      <div className="card-h" style={{ marginBottom: 0 }}>
        <h2 className="h3">Perguntas do dia</h2>
        <span className="small muted">{ativas.length} de 3 ativas</span>
      </div>
      <p className="small muted">Uma, duas ou três perguntas do processo de {first(p.nome)}, respondidas de 0 a 10 no celular, uma vez por dia. Mostram o que acontece entre as sessões, com as palavras de vocês.</p>
      {p.medidas.length === 0 && <p className="small">Nenhuma pergunta ainda.</p>}
      {p.medidas.map((m) => <LinhaMedida key={m.id} m={m} />)}
      {ativas.length < 3 && (
        <div className="col" style={{ gap: 10, borderTop: "1px solid var(--line-soft)", paddingTop: 12 }}>
          {sugestoes.length > 0 && (
            <div className="col" style={{ gap: 6 }}>
              <span className="small muted">Sugestões de {p.config.curto}</span>
              <div className="row wrap" style={{ gap: 6 }}>
                {sugestoes.map((s) => <button key={s.pergunta} type="button" className="btn sm" onClick={() => criar(s)}><Plus size={13} />{s.pergunta}</button>)}
              </div>
            </div>
          )}
          <div className="form">
            <Field label="Ou escreva uma pergunta de vocês"><input className="input" maxLength={160} value={f.pergunta} onChange={(e) => setF({ ...f, pergunta: e.target.value })} placeholder="Quanto a vontade de checar o celular atrapalhou hoje?" /></Field>
            <div className="two">
              <Field label="O 0 quer dizer"><input className="input" maxLength={30} value={f.rotulo_min} onChange={(e) => setF({ ...f, rotulo_min: e.target.value })} /></Field>
              <Field label="O 10 quer dizer"><input className="input" maxLength={30} value={f.rotulo_max} onChange={(e) => setF({ ...f, rotulo_max: e.target.value })} /></Field>
            </div>
            <div><button type="button" className="btn primary" disabled={!f.pergunta.trim()} onClick={() => criar(f)}>Enviar para o celular</button></div>
          </div>
        </div>
      )}
    </section>
  );
}

function LinhaMedida({ m }: { m: Medida }) {
  const act = useAction();
  const r = m.respostas;
  const W = 520, H = 92, L = 22, R = 8, T = 8, B = 18;
  const x = (i: number) => (r.length <= 1 ? (L + W - R) / 2 : L + (i * (W - L - R)) / (r.length - 1));
  const y = (v: number) => T + (1 - v / 10) * (H - T - B);
  const media = (xs: number[]) => xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
  const ult = media(r.slice(-7).map((e) => e.valor)), ant = media(r.slice(-14, -7).map((e) => e.valor));
  return (
    <div className={`medida ${m.ativa ? "" : "pausada"}`}>
      <div className="row wrap" style={{ justifyContent: "space-between", gap: 8 }}>
        <div className="col" style={{ gap: 0 }}>
          <b style={{ fontWeight: 500 }}>{m.pergunta}</b>
          <span className="tiny muted">0, {m.rotulo_min || "nada"}; 10, {m.rotulo_max || "muito"}. {plural(r.length, "resposta", "respostas")} em 60 dias{ult !== null ? `; média dos últimos 7: ${ult.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}` : ""}{ult !== null && ant !== null ? ` (antes, ${ant.toLocaleString("pt-BR", { maximumFractionDigits: 1 })})` : ""}</span>
        </div>
        <button type="button" className="btn sm ghost" onClick={() => act(() => api.patch(`/medidas/${m.id}`, { ativa: !m.ativa }), m.ativa ? "Pergunta pausada." : "Pergunta ativa de novo.")}>
          {m.ativa ? <><Pause size={13} />Pausar</> : <><Play size={13} />Ativar</>}</button>
      </div>
      {r.length > 0 && (
        <svg className="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${m.pergunta}: ${r.map((e) => `${dm(e.data)} ${e.valor}`).join(", ")}`}>
          {[0, 5, 10].map((t) => <g key={t}><line className="grid-l" x1={L} x2={W - R} y1={y(t)} y2={y(t)} /><text x={L - 5} y={y(t) + 4} textAnchor="end">{t}</text></g>)}
          <path d={r.map((e, i) => `${i ? "L" : "M"}${x(i)},${y(e.valor)}`).join("")} fill="none" stroke="var(--ink)" strokeWidth="1.8" strokeLinejoin="round" />
          {r.map((e, i) => <circle key={e.data} cx={x(i)} cy={y(e.valor)} r={i === r.length - 1 ? 4 : 2.4} fill={i === r.length - 1 ? "var(--brand)" : "var(--ink)"} stroke="var(--ink)" strokeWidth="1" />)}
          <text x={L} y={H - 4}>{dm(r[0].data)}</text>
          <text x={W - R} y={H - 4} textAnchor="end">{dm(r[r.length - 1].data)}</text>
        </svg>
      )}
    </div>
  );
}

function Retornos({ p }: { p: Patient }) {
  const lista = [...p.retornos].reverse().slice(0, 12);
  const baixo = (v: number) => (v <= 6 ? { color: "var(--bad)", fontWeight: 700 } : undefined);
  return (
    <section className="card flush">
      <div className="card-h" style={{ padding: "16px 20px 0" }}>
        <h2 className="h3">Como foram as sessões, para {first(p.nome)}</h2>
        <span className="small muted">0 a 10, respondido no celular depois de cada sessão</span>
      </div>
      {lista.length === 0 ? <p className="small muted" style={{ padding: "0 20px 16px" }}>Ainda sem respostas. Depois de cada sessão, o celular pergunta se {first(p.nome)} se sentiu ouvido(a) e se trabalharam no que importa.</p> : (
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
  const modelo = (t: TipoDoc): string => {
    if (t === "declaracao") return `Declaro, para os devidos fins, que ${p.nome}${cpf ? `${cpf},` : ""} está em acompanhamento psicológico comigo desde ${dm(p.desde)}/${p.desde.slice(0, 4)}, com sessões ${p.frequencia === "quinzenal" ? "quinzenais" : p.frequencia === "mensal" ? "mensais" : "semanais"} de ${perfil?.duracao ?? 50} minutos, em atendimento online.\n\nEsta declaração foi emitida a pedido do(a) interessado(a)${finalidade.trim() ? `, para ${finalidade.trim()}` : ""}.`;
    if (t === "comprovante") {
      const doMes = pagos.filter((c) => c.pago_em!.startsWith(mes)).sort((a, b) => a.vencimento.localeCompare(b.vencimento));
      const total = doMes.reduce((a, c) => a + c.valor, 0);
      if (!doMes.length) return "";
      return `Declaro que recebi de ${p.nome}${cpf} a quantia de ${money(total, true)}, referente a ${plural(doMes.length, "sessão", "sessões")} de psicoterapia online, nos dias ${doMes.map((c) => dm(c.vencimento)).join(", ")} de ${monthName(Number(mes.slice(5)) - 1)} de ${mes.slice(0, 4)}.`;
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
