import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { useApp } from "../App";
import { api } from "../lib/api";
import { dm, first, hm, money, parse, until, when } from "../lib/format";
import { onLink, useLocation } from "../lib/router";
import { pixCode } from "../lib/pix";
import { PixAutomatico } from "../components/PixAsaas";
import { CHARGE, Chip, Field, Loading, PageHead, useAction, useData } from "../components/ui";
import { BoasVindas, FaixaConsultorio } from "../components/Marca";
import { RegistroItem } from "./Patient";
import { CartaAlta, CheckinFeito, CheckinForm, Escala10, janelaCheckin, Remarcar, RetornoCard, SeuDia } from "./Jornada";
import { ContratoPendente } from "../components/Contrato";
import { FileText, ShieldCheck } from "lucide-react";
import type { Campo, Patient, ScaleDef } from "../lib/types";
import { ConsentimentoPaciente } from "../components/Transcricao";
import { LembretesPortal } from "../components/Lembretes";
import { chegouPeloMeet } from "../components/Meet";
import { AvisosAparelho } from "../components/Avisos";
import { LinkNotaFiscal, useNotasDoPaciente } from "../components/NotaFiscal";

function usePatient(pid: number) {
  return useData<Patient>(`/patients/${pid}`, 20000);
}

export function PortalHome({ pid }: { pid: number }) {
  const { pub: ov, marca } = useApp();
  const { data: p } = usePatient(pid);
  const act = useAction();
  const [humor, setHumor] = useState<number | null>(null);
  const [txt, setTxt] = useState("");
  const [desmarcar, setDesmarcar] = useState(false);
  const [remarcar, setRemarcar] = useState(false);
  const [mudarCk, setMudarCk] = useState(false);
  if (!p || !ov) return <Loading />;
  const now = ov.agora;
  const psi = ov.perfil.nome || "seu psicólogo";
  const prox = p.sessoes.filter((s) => ["agendada", "confirmada", "andamento"].includes(s.status) && addMin(s.inicio, s.duracao) > now).sort((a, b) => a.inicio.localeCompare(b.inicio))[0];
  const abre = prox ? addMin(prox.inicio, -10) : "";
  const pode = prox && now >= abre;
  const hoursLeft = prox ? (parse(prox.inicio).getTime() - parse(now).getTime()) / 3600000 : 0;
  const limite = ov.perfil.antecedencia_cancelamento;
  const humorHoje = p.humor.find((m) => m.criado_em.slice(0, 10) === now.slice(0, 10));
  const pendentes = p.tarefas.filter((t) => !t.feita_em);
  const aberto = p.cobrancas.filter((c) => c.status === "pendente" && c.vencimento <= now.slice(0, 10) || c.status === "atrasado");
  // the questionário inicial, while it waits (the psychologist may have switched it off)
  const novo = p.status !== "alta" && !!p.questionario_inicial?.ativo && p.questionario_inicial.perguntas.length > 0 && Object.keys(p.anamnese ?? {}).length === 0;
  const podeRemarcar = !!prox && prox.status !== "andamento" && !prox.sala_espera_em && (limite === 0 || hoursLeft >= limite);
  const alta = p.status === "alta";
  // 24 hours before, the check-in takes the place of "how are you now": the same question, about the session
  const ck = janelaCheckin(p, prox, now);
  const formCk = ck.aberta && (!ck.feito || mudarCk);
  // a session on Google Meet: the patient opens the link (a new tab) and asks to join; opening it counts as arriving
  const meetProx = prox?.sala?.tipo === "meet" ? prox.sala.link : null;

  return (
    <>
      <FaixaConsultorio m={marca} />
      <div className="portal-hello">
        <span className="contexto">Seu espaço com {psi}</span>
        <h1>Olá, {first(p.nome)}</h1>
      </div>
      {marca && p.status !== "alta" && <BoasVindas m={marca} style={{ maxWidth: 720 }} />}
      <CartaAlta p={p} psi={psi} />
      {/* what the patient has to do comes first: the contract sent for acceptance, then the questionário inicial */}
      <ContratoPendente key={p.contrato_atual?.id ?? 0} p={p} psi={psi} />
      {novo && <Intake p={p} psi={psi} />}
      <RetornoCard p={p} now={now} psi={psi} />
      <div className={`grid ${formCk || (p.config.recursos.humor && !alta) ? "g2" : ""}`} style={{ alignItems: "start" }}>
        <section className="card dark next">
          <h2 className="h3" style={{ color: "#EEF2F8" }}>{prox ? "Sua próxima sessão" : "Sessões"}</h2>
          {prox ? (
            <>
              <span className="when">{hm(prox.inicio)}</span>
              <span className="who">{when(prox.inicio, now).replace(/ às.*/, "")}, {meetProx ? "pelo Google Meet" : "por vídeo"}</span>
              {meetProx ? <span className="small muted">{pode || prox.status === "andamento" ? `O link já está aberto. Você vai pedir para entrar e ${first(psi)} aceita.` : `O link abre às ${hm(abre)}, ${until(abre, now)}.`}</span>
                : prox.status === "andamento" ? <span className="wait"><i />{first(psi)} está com você na sala</span>
                : prox.sala_espera_em ? <span className="wait"><i />Você está na sala de espera. {psi} entra em instantes.</span>
                : <span className="small muted">{pode ? "A sala de espera já está aberta." : `A sala de espera abre às ${hm(abre)}, ${until(abre, now)}.`}</span>}
              {ck.aberta && ck.feito && !mudarCk && <CheckinFeito c={ck.feito} psi={psi} onMudar={() => setMudarCk(true)} />}
              <div className="row wrap" style={{ marginTop: 4 }}>
                {prox.inicio.slice(0, 10) === now.slice(0, 10) && meetProx ? <>
                  {(pode || prox.status === "andamento") && <a className="btn primary" href={meetProx} target="_blank" rel="noopener noreferrer" onClick={() => chegouPeloMeet(prox)}>Entrar pelo Google Meet</a>}
                  <a className="btn" href={`/paciente/sessao/${prox.id}`} onClick={onLink(`/paciente/sessao/${prox.id}`)}>Preparar a sessão</a>
                </> : prox.inicio.slice(0, 10) === now.slice(0, 10) && <a className="btn primary" href={`/paciente/sessao/${prox.id}`} onClick={onLink(`/paciente/sessao/${prox.id}`)}>
                  {prox.status === "andamento" ? "Entrar na sessão" : pode ? "Entrar na sala de espera" : "Preparar a sessão"}</a>}
                {prox.status === "agendada" && <button type="button" className="btn" onClick={() => act(() => api.patch(`/appointments/${prox.id}`, { status: "confirmada" }), "Presença confirmada.")}>Confirmar presença</button>}
                {podeRemarcar && !alta && !remarcar && !desmarcar && <button type="button" className="btn" onClick={() => setRemarcar(true)}>Remarcar</button>}
                {prox.status !== "andamento" && !desmarcar && !remarcar && <button type="button" className="btn" onClick={() => setDesmarcar(true)}>Desmarcar</button>}
              </div>
              {remarcar && <div className="next-acao" style={{ borderTop: "1px solid #2A3650", paddingTop: 10 }}><Remarcar a={prox} now={now} onFim={() => setRemarcar(false)} /></div>}
              {desmarcar && (
                <div className="col next-acao" style={{ gap: 8, borderTop: "1px solid #2A3650", paddingTop: 10 }}>
                  <span className="small">{hoursLeft < limite && limite > 0 ? `Faltam menos de ${limite} horas: pela regra combinada, a sessão continua cobrada.` : (limite > 0 ? `Sem custo: faltam mais de ${limite} horas.` : "Sem custo.")}</span>
                  <div className="row"><button type="button" className="btn sm primary" onClick={async () => { if (await act(() => api.patch(`/appointments/${prox.id}`, { status: "cancelada", por: "pac" }), "Sessão desmarcada. Seu psicólogo foi avisado.")) setDesmarcar(false); }}>Desmarcar sessão</button>
                    <button type="button" className="btn sm" onClick={() => setDesmarcar(false)}>Voltar</button></div>
                </div>
              )}
            </>
          ) : <p className="muted">{p.status === "alta" ? "Sem sessões marcadas." : `Nada marcado por enquanto. Fale com ${psi} para marcar.`}</p>}
        </section>

        {formCk && prox ? <CheckinForm a={prox} now={now} psi={psi} inicial={ck.feito} onFeito={() => setMudarCk(false)} onVoltar={ck.feito ? () => setMudarCk(false) : undefined} />
          : p.config.recursos.humor && !alta && <section className="card col" style={{ gap: 12 }}>
          <h2 className="h3">Como você está agora?</h2>
          {humorHoje && humor === null ? (
            <p className="muted">Hoje você registrou <b style={{ color: "var(--ink)" }}>{humorHoje.valor} de 10</b> às {hm(humorHoje.criado_em)}. {first(psi)} vê isso antes da sessão.</p>
          ) : (
            <>
              <div className="mood" role="group" aria-label="De 0 a 10">
                {Array.from({ length: 11 }, (_, i) => <button key={i} type="button" aria-pressed={humor === i} onClick={() => setHumor(i)}>{i}</button>)}
              </div>
              <div className="row tiny muted" style={{ justifyContent: "space-between" }}><span>0, muito mal</span><span>10, muito bem</span></div>
              <label className="sr-only" htmlFor="humor-txt">Quer contar algo?</label>
              <textarea id="humor-txt" className="input" rows={2} placeholder="Quer contar algo? (opcional)" value={txt} onChange={(e) => setTxt(e.target.value)} />
              <div><button type="button" className="btn primary" disabled={humor === null} onClick={async () => { if (await act(() => api.post(`/patients/${pid}/moods`, { valor: humor, texto: txt }), "Humor registrado.")) { setHumor(null); setTxt(""); } }}>Registrar humor</button></div>
            </>
          )}
        </section>}
      </div>
      {!alta && <SeuDia p={p} now={now} />}
      {!alta && <ConsentimentoPaciente pid={pid} t={p.transcricao} psi={first(psi)} />}
      {!alta && <LembretesPortal pid={pid} w={p.whatsapp} psi={first(psi)} />}
      {(p.plano || p.documentos.length > 0) && (
        <div className="grid g2">
          {p.plano && (
            <a className="card col" style={{ gap: 4, textDecoration: "none", color: "inherit" }} href="/paciente/plano" onClick={onLink("/paciente/plano")}>
              <span className="small muted row" style={{ gap: 6 }}><ShieldCheck size={15} />Seu plano de segurança</span><b style={{ fontSize: 20 }}>Abrir o plano</b>
              <span className="small muted">Os passos combinados com {first(psi)} para um momento difícil, com os telefones.</span>
            </a>
          )}
          {p.documentos.length > 0 && (
            <a className="card col" style={{ gap: 4, textDecoration: "none", color: "inherit" }} href="/paciente/documentos" onClick={onLink("/paciente/documentos")}>
              <span className="small muted row" style={{ gap: 6 }}><FileText size={15} />Documentos</span><b style={{ fontSize: 20 }}>{p.documentos.length === 1 ? "1 documento" : `${p.documentos.length} documentos`}</b>
              <span className="small muted">{p.documentos[0].titulo}, {dm(p.documentos[0].criado_em)}</span>
            </a>
          )}
        </div>
      )}
      <div className="grid g3">
        {p.config.recursos.tarefas || pendentes.length > 0 ? (
          <a className="card col" style={{ gap: 4, textDecoration: "none", color: "inherit" }} href="/paciente/tarefas" onClick={onLink("/paciente/tarefas")}>
            <span className="small muted">Tarefas</span><b style={{ fontSize: 20 }} className="num">{pendentes.length ? `${pendentes.length} para fazer` : "Tudo feito"}</b>
            <span className="small muted">{pendentes[0]?.titulo ?? "Nada pendente"}</span>
          </a>
        ) : (
          <a className="card col" style={{ gap: 4, textDecoration: "none", color: "inherit" }} href="/paciente/registros" onClick={onLink("/paciente/registros")}>
            <span className="small muted">{p.config.registros[0].nome}</span><b style={{ fontSize: 20 }}>Escrever</b>
            <span className="small muted">{p.registros[0] ? `o último em ${dm(p.registros[0].criado_em)}` : "quando quiser, para levar à sessão"}</span>
          </a>
        )}
        <a className="card col" style={{ gap: 4, textDecoration: "none", color: "inherit" }} href="/paciente/pagamentos" onClick={onLink("/paciente/pagamentos")}>
          <span className="small muted">Pagamentos</span><b style={{ fontSize: 20 }} className="num">{aberto.length ? money(aberto.reduce((a, c) => a + c.valor, 0)) : "Em dia"}</b>
          <span className="small muted">{aberto.length ? "pagar com Pix" : "nada em aberto"}</span>
        </a>
        <div className="card col" style={{ gap: 4 }}>
          <span className="small muted">Se precisar de ajuda agora</span><b style={{ fontSize: 20 }}>CVV 188</b>
          <span className="small muted">24 horas, ligação gratuita. Em emergência, SAMU 192.</span>
        </div>
      </div>
      {!alta && <AvisosAparelho papel="pac" />}
    </>
  );
}

/** The questionário inicial: the psychologist's questions (Configurações, Questionário inicial), before the first session. */
function Intake({ p, psi }: { p: Patient; psi: string }) {
  const act = useAction();
  const perguntas = p.questionario_inicial.perguntas;
  const [f, setF] = useState<Record<string, string>>(() => Object.fromEntries(perguntas.map((q) => [q.chave, p.anamnese?.[q.chave] ?? ""])));
  const [cpf, setCpf] = useState(p.cpf ?? "");
  const done = Object.keys(p.anamnese ?? {}).length > 0;
  const falta = perguntas.some((q) => q.obrigatoria && !(f[q.chave] ?? "").trim());
  const set = (k: string, v: string) => setF((x) => ({ ...x, [k]: v }));
  return (
    <section className="card col" style={{ gap: 12, borderColor: "var(--brand-line)" }}>
      <div className="card-h" style={{ marginBottom: 0 }}><h2 className="h3">Questionário inicial</h2><Chip tone="brand">{done ? "Pronto" : "Leva poucos minutos"}</Chip></div>
      {!done && <p className="small muted" style={{ marginTop: -4 }}>Antes da primeira sessão, para {first(psi)} conhecer um pouco de você. Responda do seu jeito.</p>}
      {!done && (
        <div className="form">
          {perguntas.map((q) => (
            <Field key={q.chave} label={q.obrigatoria ? q.rotulo : `${q.rotulo} (opcional)`}>
              {q.tipo === "escolha" ? (
                <div className="toggle-row" role="radiogroup" aria-label={q.rotulo} style={{ flexWrap: "wrap" }}>
                  {q.opcoes.map((o) => <button key={o} type="button" role="radio" aria-checked={f[q.chave] === o} className={`opt ${f[q.chave] === o ? "on" : ""}`}
                    onClick={() => set(q.chave, f[q.chave] === o ? "" : o)}>{o}</button>)}
                </div>
              ) : q.tipo === "curta" ? <input className="input" value={f[q.chave] ?? ""} onChange={(e) => set(q.chave, e.target.value)} placeholder={q.dica || undefined} />
                : <textarea className="input" rows={3} value={f[q.chave] ?? ""} onChange={(e) => set(q.chave, e.target.value)} placeholder={q.dica || undefined} />}
            </Field>
          ))}
          {!p.cpf && <Field label="CPF (opcional)" hint="Vai no recibo do Receita Saúde, o que vale no Imposto de Renda. Se quem paga é outra pessoa, combine com o seu psicólogo.">
            <input className="input" inputMode="numeric" autoComplete="off" maxLength={14} value={cpf} onChange={(e) => setCpf(e.target.value)} placeholder="000.000.000-00" />
          </Field>}
        </div>
      )}
      <div><button type="button" className="btn primary" disabled={!done && falta}
        onClick={() => act(() => api.patch(`/patients/${p.id}`, { ...(done ? {} : { anamnese: f }), ...(cpf.trim() && !p.cpf ? { cpf } : {}) }), "Enviado para o seu psicólogo.")}>Enviar para {first(psi)}</button></div>
    </section>
  );
}

export function PortalTasks({ pid }: { pid: number }) {
  const { pub: ov } = useApp();
  const { data: p } = usePatient(pid);
  const act = useAction();
  const [resp, setResp] = useState<Record<number, string>>({});
  if (!p || !ov) return <Loading />;
  const hoje = ov.agora.slice(0, 10);
  // what is closest to its deadline first, then the newest
  const pend = p.tarefas.filter((t) => !t.feita_em).sort((a, b) => (a.prazo ?? "9").localeCompare(b.prazo ?? "9") || b.enviada_em.localeCompare(a.enviada_em));
  const feitas = p.tarefas.filter((t) => t.feita_em);
  // a task made from a template that has a form opens that form
  const form = (titulo: string) => p.config.tarefas.find((x) => x.titulo === titulo)?.registro ?? null;
  return (
    <>
      <PageHead title="Suas tarefas" sub={`Combinadas com ${ov.perfil.nome || "seu psicólogo"} para fazer entre as sessões.`} />
      {pend.length === 0 && <div className="card empty"><b>Nada pendente.</b><span>Quando chegar uma tarefa nova, ela aparece aqui e no seu WhatsApp.</span></div>}
      <div className="grid g2">
        {pend.map((t) => (
          <section key={t.id} className="card col" style={{ gap: 10 }}>
            <div className="card-h" style={{ marginBottom: 0 }}><h2 className="h3">{t.titulo}</h2>
              <span className="tiny muted">recebida {dm(t.enviada_em)}{t.prazo ? `, prazo até ${dm(t.prazo)}` : ""}</span>
              {t.prazo && t.prazo < hoje ? <Chip tone="bad">Prazo passou</Chip> : t.prazo === hoje ? <Chip tone="warn">Vence hoje</Chip> : null}</div>
            {t.descricao && <p className="small muted">{t.descricao}</p>}
            {t.questionario ? (() => { const u = `/paciente/questionarios?q=${encodeURIComponent(t.questionario)}`; return <div><a className="btn primary" href={u} onClick={onLink(u)}>Responder agora</a></div>; })()
              : form(t.titulo) ? <div><a className="btn primary" href={`/paciente/registros?tipo=${form(t.titulo)}`} onClick={onLink(`/paciente/registros?tipo=${form(t.titulo)}`)}>Preencher o registro</a></div> : (
              <>
                <label className="sr-only" htmlFor={`r${t.id}`}>Comentário</label>
                <textarea id={`r${t.id}`} className="input" rows={2} placeholder="Quer deixar um comentário? (opcional)" value={resp[t.id] ?? ""} onChange={(e) => setResp({ ...resp, [t.id]: e.target.value })} />
                <div><button type="button" className="btn primary" onClick={() => act(() => api.patch(`/tasks/${t.id}`, { feita: true, resposta: resp[t.id] ?? "" }), "Tarefa marcada como feita.")}>Marcar como feita</button></div>
              </>
            )}
          </section>
        ))}
      </div>
      {feitas.length > 0 && (
        <section className="card">
          <div className="card-h"><h2 className="h3">Feitas</h2></div>
          <ul className="list">{feitas.map((t) => <li key={t.id} className="done"><span className="grow">{t.titulo}</span><Chip tone="ok">Feita em {dm(t.feita_em!)}</Chip></li>)}</ul>
        </section>
      )}
    </>
  );
}

export function PortalScales({ pid }: { pid: number }) {
  const { data: p } = usePatient(pid);
  const { data: cat } = useData<Record<string, ScaleDef>>("/scales");
  const act = useAction();
  const loc = useLocation();
  const [tipo, setTipo] = useState<string | null>(loc.params.get("q"));
  const [resp, setResp] = useState<(number | string | null)[]>([]);
  const [res, setRes] = useState<{ pontos: number; faixa: string; item9: boolean } | null>(null);
  // what the psychologist sent and is waiting, then the patient's usual one
  const pendentes = (p?.tarefas ?? []).filter((x) => !x.feita_em && x.questionario).map((x) => x.questionario!).filter((k) => cat?.[k]);
  const abas = [...new Set([...pendentes, p?.escala ?? "PHQ-9"])];
  const t = tipo && cat?.[tipo] ? tipo : abas[0];
  if (tipo && cat?.[tipo] && !abas.includes(tipo)) abas.unshift(tipo);
  const ready = !!cat;
  // a new questionnaire starts blank; a refresh of the catalog after sending must not wipe the result
  useEffect(() => { if (cat && cat[t]) setResp(cat[t].itens.map((i) => (i.opcoes ? null : ""))); setRes(null); }, [t, ready]);
  if (!p || !cat) return <Loading />;
  const def = cat[t];
  const missing = def.itens.filter((it, i) => it.opcoes && resp[i] === null).length;
  const set = (i: number, v: number | string) => setResp(resp.map((r, j) => (j === i ? v : r)));

  return (
    <>
      <PageHead title="Questionários" sub="Ajudam a ver como você está ao longo das semanas. Não existe resposta certa." >
        {abas.length > 1 && (
          <div className="toggle-row" role="group" aria-label="Questionário">
            {abas.map((k) => <button key={k} type="button" className={`opt ${t === k ? "on" : ""}`} onClick={() => setTipo(k)}>{cat[k].nome}</button>)}
          </div>
        )}
      </PageHead>
      {res ? (
        <section className="card col" style={{ gap: 10, maxWidth: 720 }}>
          <h2>Obrigado, {first(p.nome)}.</h2>
          <p>Suas respostas foram para o seu psicólogo, que vai conversar sobre elas na próxima sessão.</p>
          {res.item9 && (
            <div className="note" style={{ background: "var(--bad-soft)", borderColor: "color-mix(in srgb, var(--bad) 40%, transparent)" }}>
              <b>Você marcou que pensou em se ferir.</b> Se estiver em perigo agora, ligue para o CVV no 188 (24 horas, gratuito) ou para o SAMU no 192. Seu psicólogo foi avisado.
            </div>
          )}
          <div><button type="button" className="btn" onClick={() => { setRes(null); setResp(def.itens.map((i) => (i.opcoes ? null : ""))); }}>Responder de novo</button></div>
        </section>
      ) : (
        <section className="card" style={{ maxWidth: 880 }}>
          <div className="card-h"><h2 className="h3">{def.nome}{def.sobre ? `: ${def.sobre.toLowerCase()}` : ""}</h2><span className="small muted">{def.itens.length === 1 ? "1 pergunta" : `${def.itens.length} perguntas`}</span></div>
          {def.pergunta && <p className="muted">{def.pergunta}</p>}
          {def.itens.map((item, i) => (
            <fieldset key={i} className="q-item" style={{ border: 0, margin: 0, padding: "14px 0", borderBottom: "1px solid var(--line-soft)" }}>
              <legend style={{ padding: 0, fontWeight: 500, marginBottom: 8 }}>{i + 1}. {item.texto}</legend>
              {item.opcoes ? (
                <div className="q-opts">
                  {item.opcoes.map((o) => (
                    <label key={o.valor}><input type="radio" name={`q${i}`} checked={resp[i] === o.valor} onChange={() => set(i, o.valor)} />{o.rotulo}</label>
                  ))}
                </div>
              ) : <textarea className="input" rows={3} value={String(resp[i] ?? "")} onChange={(e) => set(i, e.target.value)} aria-label={item.texto} />}
            </fieldset>
          ))}
          <div className="row wrap" style={{ marginTop: 14 }}>
            <button type="button" className="btn primary" disabled={missing > 0}
              onClick={async () => { setTipo(t); const r = await act(() => api.post<{ pontos: number; faixa: string; item9: boolean }>(`/patients/${pid}/scales`, { tipo: t, respostas: resp }), "Respostas enviadas."); if (r) setRes(r); }}>Enviar respostas</button>
            {missing > 0 && <span className="small muted">{missing === 1 ? "Falta 1 pergunta." : `Faltam ${missing} perguntas.`}</span>}
          </div>
        </section>
      )}
    </>
  );
}

export function PortalPay({ pid }: { pid: number }) {
  const { pub: ov } = useApp();
  const { data: p } = usePatient(pid);
  const act = useAction();
  const [qr, setQr] = useState<string>("");
  const [copied, setCopied] = useState(false);
  const notas = useNotasDoPaciente(pid);
  const hoje = ov?.agora.slice(0, 10) ?? "";
  const aberto = (p?.cobrancas ?? []).filter((c) => (c.status === "pendente" && c.vencimento <= hoje) || c.status === "atrasado").sort((a, b) => a.vencimento.localeCompare(b.vencimento));
  const total = aberto.reduce((a, c) => a + c.valor, 0);
  const chave = ov?.perfil.chave_pix ?? "";
  const code = chave && total > 0 ? pixCode({ chave, nome: ov!.perfil.nome, cidade: ov!.perfil.cidade, valor: total, txid: `NAVID${pid}` }) : "";
  useEffect(() => {
    if (!code) { setQr(""); return; }
    QRCode.toDataURL(code, { margin: 1, width: 360, color: { dark: "#0A101B", light: "#FFFFFF" } }).then(setQr, () => setQr(""));
  }, [code]);
  if (!p || !ov) return <Loading />;
  const pagos = p.cobrancas.filter((c) => c.status === "pago").slice(0, 8);

  const copy = async () => {
    try { await navigator.clipboard.writeText(code); setCopied(true); window.setTimeout(() => setCopied(false), 2500); }
    catch { const el = document.getElementById("pix-code"); if (el) { const r = document.createRange(); r.selectNodeContents(el); getSelection()?.removeAllRanges(); getSelection()?.addRange(r); } }
  };

  // the consultório's static Pix (BR Code for its key): the whole flow when Asaas is off, the way out when it fails
  const estatico = chave ? (
    <div className="pix-box">
      {qr ? <img src={qr} alt="QR code do Pix" /> : <div style={{ width: 180, height: 180 }} />}
      <div className="col" style={{ gap: 8 }}>
        <b>Pix copia e cola</b>
        <div className="code" id="pix-code">{code}</div>
        <div className="row wrap">
          <button type="button" className="btn" onClick={copy}>{copied ? "Código copiado" : "Copiar código"}</button>
          <button type="button" className="btn primary" onClick={() => act(async () => { for (const c of aberto) await api.post(`/charges/${c.id}/pagar`, { por: "pac" }); return true; }, "Pagamento informado. O recibo chega no seu e-mail.")}>Já paguei</button>
        </div>
        <span className="tiny muted">O valor vai para {ov.perfil.nome || "a clínica"}, chave {chave}.</span>
      </div>
    </div>
  ) : <p className="note small">A clínica ainda não cadastrou a chave Pix. Combine o pagamento direto com seu psicólogo.</p>;

  return (
    <>
      <PageHead title="Pagamentos" sub="Pague pelo Pix da clínica. O recibo chega no seu e-mail." />
      {aberto.length === 0 ? (
        <div className="card empty"><b>Tudo em dia.</b><span>Nenhum pagamento em aberto.</span></div>
      ) : (
        <section className="card col" style={{ gap: 14, maxWidth: 820 }}>
          <div className="card-h" style={{ marginBottom: 0 }}><h2 className="h3">Em aberto</h2><b className="num" style={{ fontSize: 20 }}>{money(total)}</b></div>
          <ul className="list">{aberto.map((c) => <li key={c.id}><span className="grow">{c.descricao}</span><Chip tone={CHARGE[c.status][1]}>{c.status === "atrasado" ? "Atrasado" : `Vence ${dm(c.vencimento)}`}</Chip><span className="num strong">{money(c.valor)}</span></li>)}</ul>
          {p.pix_automatico ? <PixAutomatico pid={pid} cobrancas={aberto} temChave={!!chave} estatico={estatico} /> : estatico}
        </section>
      )}
      {pagos.length > 0 && (
        <section className="card" style={{ maxWidth: 820 }}>
          <div className="card-h"><h2 className="h3">Pagos</h2></div>
          <ul className="list">{pagos.map((c) => {
            const nota = notas?.find((n) => n.charge_id === c.id);
            return <li key={c.id} style={{ flexWrap: "wrap" }}><span className="grow">{c.descricao}</span>{nota ? <LinkNotaFiscal n={nota} /> : <span className="small muted">{c.recibo_em ? "recibo enviado" : ""}</span>}<span className="num">{money(c.valor)}</span></li>;
          })}</ul>
        </section>
      )}
    </>
  );
}

function addMin(s: string, m: number) {
  const d = parse(s); d.setMinutes(d.getMinutes() + m);
  const p = (x: number) => String(x).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** The forms of the patient's approach: thought record, dream diary, ABC... */
export function PortalRegistros({ pid }: { pid: number }) {
  const { pub: ov } = useApp();
  const loc = useLocation();
  const { data: p } = usePatient(pid);
  const act = useAction();
  const [tipo, setTipo] = useState<string | null>(loc.params.get("tipo"));
  const [f, setF] = useState<Record<string, string>>({});
  const [privado, setPrivado] = useState(false);
  if (!p || !ov) return <Loading />;
  const psi = first(ov.perfil.nome || "Seu psicólogo");
  const form = p.config.registros.find((r) => r.chave === tipo) ?? p.config.registros[0];
  const algo = form.campos.some((c) => (f[c.chave] ?? "").trim());
  const campo = (c: Campo) => {
    const v = f[c.chave] ?? "";
    const set = (x: string) => setF({ ...f, [c.chave]: x });
    if (c.tipo === "0a10") return (
      <Escala10 key={c.chave} titulo={c.rotulo} valor={v === "" ? null : Number(v)} set={(x) => set(x === null ? "" : String(x))} />
    );
    if (c.tipo === "linha") return <Field key={c.chave} label={c.rotulo}><input className="input" value={v} onChange={(e) => set(e.target.value)} /></Field>;
    return <Field key={c.chave} label={c.rotulo}><textarea className="input" rows={3} value={v} onChange={(e) => set(e.target.value)} /></Field>;
  };
  return (
    <>
      <PageHead title="Seus registros" sub={`Escreva quando quiser. Você escolhe se envia para ${psi} ou guarda só para você.`}>
        {p.config.registros.length > 1 && (
          <div className="toggle-row" role="group" aria-label="Registro">
            {p.config.registros.map((r) => <button key={r.chave} type="button" className={`opt ${form.chave === r.chave ? "on" : ""}`} onClick={() => { setTipo(r.chave); setF({}); }}>{r.nome}</button>)}
          </div>
        )}
      </PageHead>
      <div className="grid g-wide" style={{ alignItems: "start" }}>
        <section className="card col" style={{ gap: 12 }}>
          <div className="col" style={{ gap: 2 }}><h2 className="h3">{form.nome}</h2><span className="small muted">{form.intro}</span></div>
          <div className="form">{form.campos.map(campo)}</div>
          <div className="toggle-row" role="radiogroup" aria-label="Quem lê">
            <button type="button" role="radio" aria-checked={!privado} className={`opt ${!privado ? "on" : ""}`} onClick={() => setPrivado(false)}>Enviar para {psi}</button>
            <button type="button" role="radio" aria-checked={privado} className={`opt ${privado ? "on" : ""}`} onClick={() => setPrivado(true)}>Guardar só para mim</button>
          </div>
          <p className="small muted">{privado ? `Só você vê. ${psi} não recebe nem fica sabendo. Se quiser, envia depois.` : `${psi} lê antes da sessão. Não é um canal de urgência: em crise, ligue 188 (CVV) ou 192 (SAMU).`}</p>
          <div><button type="button" className="btn primary" disabled={!algo}
            onClick={async () => { if (await act(() => api.post(`/patients/${pid}/registros`, { tipo: form.chave, campos: f, privado }), privado ? "Guardado só para você." : `Registro enviado para ${psi}.`)) setF({}); }}>{privado ? "Guardar" : "Enviar registro"}</button></div>
        </section>
        <section className="card col" style={{ gap: 14 }}>
          <h2 className="h3">Seus registros</h2>
          {p.registros.length === 0 ? <p className="small muted">O que você escrever aparece aqui.</p>
            : p.registros.slice(0, 20).map((r) => (
              <div key={r.id} className="col" style={{ gap: 6 }}>
                <RegistroItem r={r} now={ov.agora} novo={false} />
                {r.privado ? (
                  <div className="row wrap" style={{ gap: 6, alignItems: "center" }}>
                    <span className="tiny muted">Só para você</span>
                    <button type="button" className="btn sm" onClick={() => act(() => api.patch(`/registros/${r.id}`, { privado: false }), `Enviado para ${psi}.`)}>Enviar para {psi}</button>
                    <button type="button" className="btn sm ghost" onClick={() => { if (window.confirm("Apagar este registro? Não dá para desfazer.")) act(() => api.del(`/registros/${r.id}`), "Registro apagado."); }}>Apagar</button>
                  </div>
                ) : <span className="tiny muted">Enviado para {psi}</span>}
              </div>
            ))}
        </section>
      </div>
    </>
  );
}
