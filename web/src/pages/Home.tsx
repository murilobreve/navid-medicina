import { useApp } from "../App";
import { api } from "../lib/api";
import { ago, dm, first, hm, money, monthName, parse, plural, signedPct, until } from "../lib/format";
import { navigate, onLink } from "../lib/router";
import { Chip, Kpi, Loading, PageHead, StatusChip, useAction } from "../components/ui";
import type { Activity } from "../lib/types";

export default function Home() {
  const { ov } = useApp();
  const act = useAction();
  if (!ov) return <Loading />;
  const k = ov.kpis;
  const mes = monthName(parse(ov.agora).getMonth());
  const delta = k.recebido_mes_anterior > 0 ? k.recebido_mes / k.recebido_mes_anterior - 1 : null;
  const p = ov.proxima;
  const restantes = ov.sessoes.filter((s) => ["agendada", "confirmada", "andamento"].includes(s.status) && s.inicio >= ov.agora.slice(0, 11) + "00:00");

  return (
    <>
      <PageHead title="Visão geral do consultório" sub="As sessões de hoje, o que pede atenção e o dinheiro do mês" />

      {!ov.perfil.nome && (
        <div className="note brand row wrap" style={{ justifyContent: "space-between" }}>
          <span><b>Comece pelo seu nome, CRP e chave Pix.</b> Eles aparecem nas mensagens, nos recibos e no Pix dos pacientes.</span>
          <a className="btn sm primary" href="/configuracoes" onClick={onLink("/configuracoes")}>Abrir configurações</a>
        </div>
      )}

      <div className="kstrip">
        <Kpi lead label="Sessões hoje" value={`${k.feitas_hoje} de ${k.sessoes_hoje}`}
          sub={p ? `a próxima às ${hm(p.inicio)}, ${until(p.inicio, ov.agora)}` : k.sessoes_hoje ? "todas feitas" : "nenhuma marcada"} />
        <Kpi label={`Recebido em ${mes}`} value={money(k.recebido_mes)}
          sub={delta !== null ? <span><b className="num" style={{ color: delta >= 0 ? "var(--ok)" : "var(--bad)" }}>{signedPct(delta)}</b> sobre o mesmo ponto do mês passado</span> : "primeiro mês com recebimentos"} />
        <Kpi label="A receber até hoje" value={money(k.a_receber)} href="/financeiro" onClick={onLink("/financeiro")}
          sub={k.atrasado > 0 ? <span style={{ color: "var(--bad)" }}>{money(k.atrasado)} em atraso</span> : "nada em atraso"} />
        <Kpi label="Pacientes ativos" value={k.ativos} sub={`${plural(k.proximos_7_dias, "sessão marcada", "sessões marcadas")} nos próximos 7 dias`} />
      </div>

      <div className="grid g-wide2" style={{ alignItems: "start" }}>
        <section className="card" aria-labelledby="att-h">
          <div className="card-h"><h2 id="att-h">O que merece sua atenção</h2>{ov.alertas.length > 0 && <span className="small muted">{plural(ov.alertas.length, "item", "itens")}</span>}</div>
          {ov.alertas.length === 0 ? (
            <p className="muted" style={{ padding: "8px 0" }}>Nada pendente. Os avisos de piora, follow-ups e horários abertos aparecem aqui.</p>
          ) : (
            <ol className="prio-list">
              {ov.alertas.slice(0, 6).map((a) => (
                <li key={a.id}>
                  <i className={`sev ${a.tipo}`} aria-hidden />
                  <div className="col grow" style={{ gap: 2 }}>
                    <b>{a.titulo}</b>
                    <span className="small muted">{a.texto}</span>
                  </div>
                  <div className="prio-act">
                    {a.link && <button type="button" className="btn sm" onClick={() => navigate(a.link)}>Abrir</button>}
                    <button type="button" className="btn sm ghost" onClick={() => act(() => api.post(`/alerts/${a.id}/resolver`), "Marcado como resolvido.")}>Resolvido</button>
                  </div>
                </li>
              ))}
            </ol>
          )}
        </section>

        <section className="card dark next" aria-labelledby="next-h">
          <div className="row" style={{ justifyContent: "space-between" }}>
            <h2 id="next-h" className="h3" style={{ color: "#EEF2F8" }}>{p?.status === "andamento" ? "Sessão em andamento" : "Próxima sessão"}</h2>
            {p && <span className="small muted">{until(p.inicio, ov.agora)}</span>}
          </div>
          {p ? (
            <>
              <span className="when num">{hm(p.inicio)}</span>
              <div className="col" style={{ gap: 2 }}>
                <span className="who">{p.nome}</span>
                <span className="small muted">{p.demanda}{p.primeira ? ". Primeira consulta" : ""}</span>
              </div>
              {p.sala_espera_em && p.status !== "andamento" && <span className="wait"><i />Na sala de espera desde {hm(p.sala_espera_em)}</span>}
              {p.status === "agendada" && <span className="small muted">Ainda não confirmou. O lembrete já foi enviado.</span>}
              <div className="row wrap" style={{ marginTop: 4 }}>
                <a className="btn primary" href={`/sala/${p.id}`} onClick={onLink(`/sala/${p.id}`)}>{p.status === "andamento" ? "Voltar para a sala" : "Entrar na sala"}</a>
                <a className="btn" href={`/pacientes/${p.patient_id}`} onClick={onLink(`/pacientes/${p.patient_id}`)}>Ver prontuário</a>
              </div>
            </>
          ) : (
            <>
              <p className="muted">{k.sessoes_hoje ? "As sessões de hoje acabaram." : "Nenhuma sessão hoje."}</p>
              <div><a className="btn primary" href="/agenda" onClick={onLink("/agenda")}>Abrir a agenda</a></div>
            </>
          )}
        </section>
      </div>

      {ov.pendencias.length > 0 && (
        <section className="card pendencias" aria-labelledby="pend-h">
          <div className="card-h"><h2 id="pend-h" className="h3">Para fechar o dia</h2><span className="small muted">o que ficou para fazer, com o caminho de cada coisa</span></div>
          <ul>
            {ov.pendencias.map((x) => (
              <li key={x.chave}>
                <span className="n num" aria-hidden>{x.n}</span>
                <div className="col grow" style={{ gap: 2 }}>
                  <b>{x.titulo}</b>
                  <span className="small muted">{x.texto}</span>
                  {x.itens && x.itens.length > 1 && (
                    <div className="row wrap" style={{ gap: 6, marginTop: 2 }}>
                      {x.itens.map((i) => <a key={i.link + i.inicio} className="chip" href={i.link} onClick={onLink(i.link)}>{first(i.nome)}, {dm(i.inicio)}</a>)}
                    </div>
                  )}
                </div>
                <button type="button" className="btn sm" onClick={() => navigate(x.link)}>Abrir</button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="grid g-wide2" style={{ alignItems: "start" }}>
        <section className="card" aria-labelledby="day-h">
          <div className="card-h"><h2 id="day-h" className="h3">Agenda de hoje</h2>
            <a className="btn sm" href="/agenda" onClick={onLink("/agenda")}>Ver a semana</a></div>
          {ov.sessoes.length === 0 ? <p className="muted">Nenhuma sessão hoje.</p> : (
            <ul className="list">
              {ov.sessoes.map((s) => (
                <li key={s.id} className={s.status === "andamento" ? "now" : ["realizada", "cancelada", "faltou"].includes(s.status) ? "done" : ""}>
                  <span className="time">{hm(s.inicio)}</span>
                  <a className="grow ellipsis" style={{ color: "inherit", textDecoration: "none", fontWeight: 500 }} href={`/pacientes/${s.patient_id}`} onClick={onLink(`/pacientes/${s.patient_id}`)}>{s.nome}</a>
                  {s.sala_espera_em && ["agendada", "confirmada"].includes(s.status) && <Chip tone="brand" dot>Na sala de espera</Chip>}
                  <StatusChip s={s.status} primeira={s.status !== "realizada" ? s.primeira : 0} />
                </li>
              ))}
            </ul>
          )}
          {restantes.length === 0 && ov.sessoes.length > 0 && <p className="small muted" style={{ marginTop: 10 }}>Tudo feito por hoje.</p>}
        </section>

        <section className="card" aria-labelledby="feed-h">
          <div className="card-h"><h2 id="feed-h" className="h3">O que aconteceu hoje</h2>
            <a className="btn sm ghost" href="/automacoes?aba=registro" onClick={onLink("/automacoes?aba=registro")}>Ver tudo</a></div>
          <Feed items={ov.atividade} now={ov.agora} />
          <div className="legend" style={{ marginTop: 12 }}>
            <span><i className="who-mark auto" />a plataforma, sozinha</span>
            <span><i className="who-mark psi" />você</span>
            <span><i className="who-mark pac" />paciente</span>
          </div>
        </section>
      </div>
    </>
  );
}

export function Feed({ items, now, full }: { items: Activity[]; now: string; full?: boolean }) {
  if (!items.length) return <p className="muted small">Nada registrado ainda hoje.</p>;
  return (
    <ul className="feed" style={full ? { maxHeight: "none" } : undefined}>
      {items.map((a) => (
        <li key={a.id}>
          <span className="t" title={a.quando.replace("T", " ")}>{full && a.quando.slice(0, 10) !== now.slice(0, 10) ? ago(a.quando, now) : hm(a.quando)}</span>
          <i className={`who-mark ${a.tipo}`} aria-label={a.tipo === "auto" ? "plataforma" : a.tipo === "psi" ? "psicólogo" : "paciente"} />
          <span><b style={{ fontWeight: 600 }}>{a.tipo === "auto" ? "Navid" : first(a.autor)}</b> {a.texto}</span>
        </li>
      ))}
    </ul>
  );
}
