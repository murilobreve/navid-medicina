import { useState } from "react";
import { useApp } from "../App";
import { api } from "../lib/api";
import { ago, dm, fimDe, first, hm, money, monthName, parse, plural, signedPct, until } from "../lib/format";
import { navigate, onLink } from "../lib/router";
import { Carregando, Chip, Kpi, PageHead, StatusChip, useAction, useData } from "../components/ui";
import { Cena, type NomeCena } from "../components/Desenhos";
import { useSala } from "../components/Meet";
import type { Activity, MigracoesLista, Overview } from "../lib/types";

export default function Home() {
  const { ov } = useApp();
  const act = useAction();
  const [tudo, setTudo] = useState(false);
  const { data: sala } = useSala(ov?.proxima?.id);
  if (!ov) return <Carregando />;
  const k = ov.kpis;
  const mes = monthName(parse(ov.agora).getMonth());
  const delta = k.recebido_mes_anterior > 0 ? k.recebido_mes / k.recebido_mes_anterior - 1 : null;
  const p = ov.proxima;
  const meet = p && sala?.id === p.id && sala.sala.tipo === "meet" ? sala.sala.link : null;
  const restantes = ov.sessoes.filter((s) => ["agendada", "confirmada", "andamento"].includes(s.status) && s.inicio >= ov.agora.slice(0, 11) + "00:00");
  const novo = k.ativos === 0;
  const itens = ov.alertas.length + ov.pendencias.length;

  return (
    <>
      {novo
        ? <PageHead title="Seu consultório começa aqui" sub="Um passo de cada vez. Deixe o essencial pronto para atender." />
        : <PageHead title="Seu dia, com mais espaço" sub="O próximo atendimento e o que precisa de você agora." />}

      {novo && <PrimeirosPassos ov={ov} />}

      <div className="grid g-wide2" style={{ alignItems: "stretch" }}>
        {p ? (
          <section className="card dark heroi-sessao" aria-labelledby="next-h">
            <div className="conteudo">
              <span className="sobre" id="next-h">{p.status === "andamento" ? "Sessão em andamento" : p.primeira ? "Próxima sessão, primeira consulta" : "Próxima sessão"}</span>
              <span className="hora">{hm(p.inicio)}<small>até {fimDe(p.inicio, p.duracao)}</small></span>
              <h2>{p.nome}</h2>
              <StatusChip s={p.status} />
              <span className="linha">{until(p.inicio, ov.agora)}{p.demanda ? `. ${p.demanda}` : ""}</span>
              {p.sala_espera_em && p.status !== "andamento" && <span className="wait next"><i />Na sala de espera desde {hm(p.sala_espera_em)}</span>}
              {p.status === "agendada" && <span className="linha">Ainda não confirmou. O lembrete já foi enviado.</span>}
              <div className="acoes">
                {meet ? <>
                  <a className="btn brand" href={meet} target="_blank" rel="noopener noreferrer">Abrir o Meet</a>
                  <a className="btn" href={`/sala/${p.id}`} onClick={onLink(`/sala/${p.id}`)}>Anotações</a>
                </> : <a className="btn brand" href={`/sala/${p.id}`} onClick={onLink(`/sala/${p.id}`)}>{p.status === "andamento" ? "Voltar para a sala" : "Abrir sala de atendimento"}</a>}
                <a className="btn" href={`/pacientes/${p.patient_id}`} onClick={onLink(`/pacientes/${p.patient_id}`)}>Ver prontuário</a>
              </div>
            </div>
            <Cena nome="escuta" />
          </section>
        ) : (
          <section className="card dark heroi-sessao vazio-dia" aria-labelledby="next-h">
            <Cena nome="noite" />
            <h2 id="next-h" className="h3" style={{ fontSize: 19 }}>{k.sessoes_hoje ? "As sessões de hoje acabaram" : "Seu dia tem espaço"}</h2>
            <span className="linha">{k.sessoes_hoje ? "Bom descanso. Amanhã a agenda continua aqui." : "Quando você marcar uma sessão, ela aparece aqui."}</span>
            <div className="acoes"><a className="btn brand" href="/agenda" onClick={onLink("/agenda")}>Abrir a agenda</a></div>
          </section>
        )}

        <section className="card" aria-labelledby="att-h">
          <div className="cab-card"><h2 id="att-h">O que pede atenção</h2>{itens > 0 && <span className="chip">{plural(itens, "item", "itens")}</span>}</div>
          {itens === 0 ? (
            <div className="vazio compacto"><Cena nome="atencao-em-dia" /><b>Tudo em ordem por aqui</b><p>Os avisos de piora, as evoluções para registrar e os pedidos de horário aparecem neste espaço.</p></div>
          ) : (
            <>
            <ul className="atencao">
              {[...ov.alertas.map((a) => ({ a, x: null })), ...ov.pendencias.map((x) => ({ a: null, x }))].slice(0, tudo ? undefined : 4).map(({ a, x }) => a ? (
                <li key={`a${a.id}`}>
                  <i className={`sinal ${a.tipo}`} aria-hidden />
                  <div className="grow">
                    <b>{a.titulo}</b>
                    <p>{a.texto}</p>
                    <div className="acoes">
                      {a.link && <button type="button" className="linkbtn" onClick={() => navigate(a.link)}>Abrir</button>}
                      <button type="button" className="linkbtn mudo" onClick={() => act(() => api.post(`/alerts/${a.id}/resolver`), "Marcado como resolvido.")}>Marcar como resolvido</button>
                    </div>
                  </div>
                </li>
              ) : x && (
                <li key={x.chave}>
                  <i className={`sinal ${x.chave === "pedidos" ? "info" : "aviso"}`} aria-hidden />
                  <div className="grow">
                    <b>{x.titulo}</b>
                    <p>{x.texto}</p>
                    {x.itens && x.itens.length > 1 && (
                      <div className="row wrap" style={{ gap: 6, margin: "-2px 0 8px" }}>
                        {x.itens.map((i) => <a key={i.link + i.inicio} className="chip" href={i.link} onClick={onLink(i.link)}>{first(i.nome)}, {dm(i.inicio)}</a>)}
                      </div>
                    )}
                    <div className="acoes"><button type="button" className="linkbtn" onClick={() => navigate(x.link)}>Abrir</button></div>
                  </div>
                </li>
              ))}
            </ul>
            {itens > 4 && <button type="button" className="linkbtn" style={{ marginTop: 10 }} onClick={() => setTudo(!tudo)}>{tudo ? "Mostrar menos" : `Ver mais ${itens - 4}`}</button>}
            </>
          )}
        </section>
      </div>

      <div className="kstrip">
        <Kpi lead label="Sessões hoje" value={`${k.feitas_hoje} de ${k.sessoes_hoje}`}
          sub={p ? `a próxima às ${hm(p.inicio)}` : k.sessoes_hoje ? "todas feitas" : "nenhuma marcada"} />
        <Kpi label={`Recebido em ${mes}`} value={money(k.recebido_mes)}
          sub={delta !== null ? <span><b className="num" style={{ color: delta >= 0 ? "var(--ok)" : "var(--bad)" }}>{signedPct(delta)}</b> sobre o mesmo ponto do mês passado</span> : "primeiro mês com recebimentos"} />
        <Kpi label="A receber até hoje" value={money(k.a_receber)} href="/financeiro" onClick={onLink("/financeiro")}
          sub={k.atrasado > 0 ? <span style={{ color: "var(--bad)" }}>{money(k.atrasado)} em atraso</span> : "nada em atraso"} />
        <Kpi label="Pacientes em atendimento" value={k.ativos} sub={`${plural(k.proximos_7_dias, "sessão", "sessões")} nos próximos 7 dias`} />
      </div>

      <div className="grid g-wide2" style={{ alignItems: "start" }}>
        <section className="card" aria-labelledby="day-h">
          <div className="cab-card"><h2 id="day-h">Agenda de hoje</h2><a className="linkbtn" href="/agenda" onClick={onLink("/agenda")}>Ver semana</a></div>
          {ov.sessoes.length === 0 ? <p className="muted small" style={{ padding: "14px 0 0" }}>Nenhuma sessão hoje.</p> : (
            <ul className="dia-lista">
              {ov.sessoes.map((s) => (
                <li key={s.id} className={["realizada", "cancelada", "faltou"].includes(s.status) ? "done" : ""}>
                  <span className="h">{hm(s.inicio)}</span>
                  <a className="nm" href={`/pacientes/${s.patient_id}`} onClick={onLink(`/pacientes/${s.patient_id}`)}>{s.nome}</a>
                  {s.sala_espera_em && ["agendada", "confirmada"].includes(s.status) && <Chip tone="brand" dot>Na sala de espera</Chip>}
                  {p && s.id === p.id && s.status !== "andamento" ? <Chip tone="brand">A seguir</Chip> : <StatusChip s={s.status} primeira={s.status !== "realizada" ? s.primeira : 0} />}
                </li>
              ))}
            </ul>
          )}
          {restantes.length === 0 && ov.sessoes.length > 0 && <p className="small muted" style={{ marginTop: 10 }}>Tudo feito por hoje.</p>}
        </section>

        <section className="card" aria-labelledby="feed-h">
          <div className="cab-card" style={{ flexDirection: "column", alignItems: "flex-start", gap: 4 }}><h2 id="feed-h">O consultório está cuidando</h2>
            <span className="small muted">O que já aconteceu hoje, sem tirar o seu tempo.</span></div>
          <Cuidando items={ov.atividade.slice(0, 6)} />
          <a className="linkbtn" href="/automacoes?aba=registro" onClick={onLink("/automacoes?aba=registro")}>Ver todo o registro</a>
        </section>
      </div>
    </>
  );
}

/** A new consultório: four steps, each with its scene; a step done says so. */
function PrimeirosPassos({ ov }: { ov: Overview }) {
  // whoever brought patients and agenda from another system already did that step
  const { data: importacoes } = useData<MigracoesLista>("/migracoes");
  const importou = !!importacoes?.migracoes.some((x) => x.status === "importada");
  const passos: { cena: NomeCena; titulo: string; texto: string; link: string; feito: boolean; acao?: string }[] = [
    { cena: "inicio-endereco", titulo: "Seu endereço", texto: "Nome, CRP e o link do seu consultório.", link: "/configuracoes", feito: !!(ov.perfil.nome && ov.perfil.crp) },
    { cena: "documentos", titulo: "Trazer seus dados", texto: "Pacientes, agenda e finanças de outro sistema ou planilha. A primeira importação é grátis.",
      link: "/importar?inicio=1", feito: importou, acao: "Importar" },
    { cena: "inicio-paciente", titulo: "Primeiro paciente", texto: "Guarde o que importa sobre cada pessoa.", link: "/pacientes", feito: ov.kpis.ativos > 0 },
    { cena: "inicio-horarios", titulo: "Seus horários", texto: "Os dias e as horas em que você atende.", link: "/configuracoes?aba=atendimento", feito: ov.kpis.proximos_7_dias > 0 },
    { cena: "inicio-pagamento", titulo: "Recebimentos", texto: "Cadastre sua chave Pix.", link: "/configuracoes?aba=pagamentos", feito: !!ov.perfil.chave_pix },
  ];
  return (
    <div className="primeiros cinco">
      {passos.map((x, i) => (
        <section key={x.titulo} className={`card primeiro ${x.feito ? "feito" : ""}`}>
          <Cena nome={x.cena} />
          <span className="passo">Passo {i + 1}</span>
          <b>{x.titulo}</b>
          <p>{x.texto}</p>
          {x.feito ? <span className="feito-t">Feito</span> : <a className="btn sm" href={x.link} onClick={onLink(x.link)}>{x.acao ?? "Configurar"}</a>}
        </section>
      ))}
    </div>
  );
}

/** What happened today, as a line of dots: the platform's own work in the brand colour, yours in ink, the patient's hollow. */
function Cuidando({ items }: { items: Activity[] }) {
  if (!items.length) return <p className="muted small" style={{ margin: "14px 0" }}>Nada registrado ainda hoje.</p>;
  return (
    <ul className="cuidando">
      {items.map((a) => (
        <li key={a.id} className={a.tipo}>
          <span className="t">{hm(a.quando)}</span>
          <b>{a.tipo === "auto" ? "Navid" : first(a.autor)}</b> <span className="x">{a.texto}</span>
        </li>
      ))}
    </ul>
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
