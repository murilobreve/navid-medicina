import type { ReactNode } from "react";
import { ArrowRight, BookOpen, Building2, CalendarPlus, ChevronRight, FolderInput, Users } from "lucide-react";
import { useAcesso, useApp } from "../../App";
import { ErrorBox, Hint, Loading, PageHead, Vazio, useData } from "../../components/ui";
import { ConclusaoChip } from "../../components/Ocupacional";
import { onLink } from "../../lib/router";
import { DIAS, MESES_LONGOS, first, plural } from "../../lib/format";
import { dataHoraBr, reais, type AtendimentoLinha, type Etapa, type PainelOc, type PendenciaOc } from "../../lib/oc";
import "./painel.css";

/** GET /oc/painel's numbers, with the time of care (app/painel_ocupacional.py): the average minutes from the arrival to
 *  the ASO today, null before the day's first ASO. */
type KpisOc = PainelOc["kpis"] & { tempo_medio?: number | null };
type KpiDef = { key: string; label: string; value: ReactNode; sub?: string; bad?: boolean; href?: string; hint?: string };
/** The pendências (app/painel_ocupacional.py, by their key) that are each function's own work. */
const MEUS: Record<string, string[]> = {
  medico: ["fila:medico", "aso"], enfermagem: ["fila:triagem", "fila:exames"], fono: ["fila:exames"], psicologo: ["fila:exames"],
  recepcionista: ["fila:agendado", "fila:recepcao", "aso", "pedidos", "lembretes"], financeiro: ["faturas"], engenharia: ["docs", "pgr", "pcmso", "esocial"],
  tecnico: ["docs", "pgr", "esocial"],
};
/** Who works the queue (app/recepcao.py FILA): the others (finance, engineering) see no queue nor its numbers. */
const FILA = ["atend_ver", "atend_editar", "triagem", "audiometria", "psicossocial", "exames_lancar", "exame_clinico", "aso_emitir"] as const;
/** "48 min", "1 h 12 min", "2 h". */
const duracao = (min: number) => (min < 60 ? `${min} min` : `${Math.floor(min / 60)} h${min % 60 ? ` ${String(min % 60).padStart(2, "0")} min` : ""}`);

/** The clinic's day in occupational medicine: the numbers, today's queue by step and every area's pending items, each
 *  one leading to the screen where it is solved. What a member sees follows their switches (the server filters). */
export default function Painel() {
  const { data, error, reload } = useData<PainelOc>("/oc/painel", 30000, true);
  const { user } = useApp();
  const acesso = useAcesso();
  const fila = FILA.some((p) => acesso.pode(p));
  if (error && !data) return <ErrorBox msg={error} retry={reload} />;
  if (!data) return <Loading />;
  const k: KpisOc = data.kpis;
  const d = new Date(`${data.hoje}T12:00`);
  const dia = `${DIAS[d.getDay()]}${d.getDay() >= 1 && d.getDay() <= 5 ? "-feira" : ""}, ${d.getDate()} de ${MESES_LONGOS[d.getMonth()]}`;
  const nome = first(user?.nome || "");  // the person logged in (the nurse is greeted by her own name, not the clinic's owner's)
  const semEmpresas = k.empresas === 0;
  // what is this person's own work comes first, under its own heading: the doctor's queue, the reception's arrivals, the
  // finance's invoices (the owner sees everything in the order of the day)
  const meus = MEUS[user?.equipe?.funcao ?? ""] ?? [];
  const eMeu = (p: PendenciaOc) => meus.some((m) => p.chave === m || p.chave.startsWith(`${m}:`));
  const ordenadas = meus.length ? [...data.pendencias.filter(eMeu).map((p) => ({ ...p, grupo: "Para você agora" })), ...data.pendencias.filter((p) => !eMeu(p))] : data.pendencias;
  const grupos = ordenadas.reduce<Record<string, PendenciaOc[]>>((acc, p) => ((acc[p.grupo] ??= []).push(p), acc), {});
  const tempo = k.tempo_medio ?? null;
  // the numbers this person sees (the server sends only those of their areas): today's queue first, with the time of
  // care, for whoever works it; the first one shown carries the brand's line
  const kpis = ([
    fila && { key: "hoje", label: "Atendimentos hoje", value: k.hoje, sub: `${k.aguardando} na clínica agora · ${k.concluidos} concluído(s)`, href: "/atendimentos" },
    fila && { key: "tempo", label: "Tempo de atendimento", value: tempo === null ? "—" : duracao(tempo),
      sub: tempo === null ? "da chegada ao ASO: aparece com o primeiro ASO de hoje" : "da chegada ao ASO, a média de hoje",
      hint: "Quanto tempo, em média, cada colaborador passou na clínica hoje: da chegada à conclusão do ASO. Conta só quem já concluiu." },
    k.vencidos !== undefined && { key: "vencidos", label: "Precisam de exame", value: k.vencidos, bad: k.vencidos > 0,
      sub: `vencidos ou com retorno, mudança ou demissional · ${k.sem_aso ?? 0} sem ASO`, href: "/colaboradores?situacao=urgente" },
    k.vencendo !== undefined && { key: "vencendo", label: "Vencem em 30 dias", value: k.vencendo, sub: "para convocar com antecedência", href: "/colaboradores?situacao=vencendo" },
    k.pedidos !== undefined ? { key: "pedidos", label: "Pedidos das empresas", value: k.pedidos, bad: k.pedidos > 0, sub: "esperando a clínica marcar", href: "/atendimentos?aba=pedidos" }
      : k.esocial !== undefined ? { key: "esocial", label: "eSocial pendente", value: k.esocial, href: "/esocial" }
        : k.a_receber !== undefined && { key: "receber", label: "A receber das empresas", value: reais(k.a_receber), href: "/financeiro?aba=faturamento" },
  ] as (KpiDef | false)[]).filter((x): x is KpiDef => !!x);
  // one sentence that says where to look: who is in the clinic, what is ready, what is late
  const naClinica = data.fila.filter((a) => ["recepcao", "triagem", "exames", "medico"].includes(a.etapa)).length;
  const prontos = data.fila.filter((a) => a.etapa === "aso").length;
  const daFuncao = ordenadas.filter((p) => p.grupo === "Para você agora").slice(0, 3).map((p) => p.titulo);
  const resumo = daFuncao.length ? daFuncao.join(" · ") : meus.length ? "" : [
    fila && (naClinica ? `${plural(naClinica, "pessoa", "pessoas")} na clínica agora` : data.fila.length ? "Ninguém na clínica agora" : ""),
    fila && prontos > 0 && `${plural(prontos, "ASO pronto", "ASOs prontos")} para entregar`,
    (k.vencidos ?? 0) > 0 && `${plural(k.vencidos!, "colaborador precisa", "colaboradores precisam")} de exame`,
    (k.pedidos ?? 0) > 0 && `${plural(k.pedidos!, "pedido de empresa esperando", "pedidos de empresas esperando")}`,
  ].filter(Boolean).join(" · ");
  // the numbers beside the pendências: the deadlines and the requests (the day's own numbers sit on the flow)
  const prazos = kpis.filter((x) => x.key !== "hoje" && x.key !== "tempo");
  const total = data.pendencias.reduce((n, p) => n + (p.n ?? 1), 0);
  return (
    <>
      <PageHead title={nome ? `Olá, ${nome}` : "Visão geral"} sub={resumo || `${dia.charAt(0).toUpperCase()}${dia.slice(1)}. ${fila ? "O fluxo de hoje e o que pede alguém na clínica." : "O que pede alguém na clínica hoje."}`}>
        <div className="row wrap" style={{ gap: 8 }}>
          {acesso.pode("empresas_editar") && <a className="btn" href="/importar" onClick={onLink("/importar")}><FolderInput size={16} />Importar</a>}
          {acesso.pode("atend_editar") && <a className="btn primary" href="/atendimentos?novo=sim" onClick={onLink("/atendimentos?novo=sim")}><CalendarPlus size={16} />Novo atendimento</a>}
        </div>
      </PageHead>

      {semEmpresas && acesso.master && <PrimeirosPassos />}

      {fila && <Fluxo fila={data.fila} hoje={k.hoje} concluidos={k.concluidos} tempo={tempo} />}

      <div className={`painel-oc ${prazos.length ? "" : "rc-so"}`}>
        <section className="card pend-card" aria-labelledby="pend-h">
          <div className="pend-h">
            <h2 className="h3" id="pend-h">O que pede ação</h2>
            {total > 0 && <span className="pend-total num">{total}</span>}
          </div>
          {data.pendencias.length === 0 ? (
            <Vazio compacto cena="atencao-em-dia" titulo="Tudo em dia por aqui">
              Exames vencendo, pedidos das empresas, prazos do eSocial, documentos e faturas aparecem nesta lista.
            </Vazio>
          ) : Object.entries(grupos).map(([g, itens]) => (
            <div key={g} className="pend-grupo">
              <span className="pend-rotulo">{g}</span>
              <ul>
                {itens.map((p) => (
                  <li key={p.chave}>
                    <a className={`pend ${p.tom}`} href={p.link} onClick={onLink(p.link)}>
                      <span className="pend-n num">{p.n ?? "!"}</span>
                      <span className="pend-t">
                        <b>{p.titulo}</b>
                        {p.detalhe && <span className="ellipsis">{p.detalhe}</span>}
                      </span>
                      <ChevronRight size={16} aria-hidden />
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </section>
        {prazos.length > 0 && (
          <aside className="prazos" aria-label="Prazos e pedidos">
            {prazos.map((x) => {
              const dentro = (
                <>
                  <span className="prazo-l">{x.label}{x.hint && <Hint text={x.hint} />}</span>
                  <span className={`prazo-v num ${x.bad ? "bad" : ""}`}>{x.value}</span>
                  {x.sub && <span className="prazo-s">{x.sub}</span>}
                </>
              );
              return x.href ? <a key={x.key} className={`prazo ${x.bad ? "bad" : ""}`} href={x.href} onClick={onLink(x.href)}>{dentro}<ArrowRight size={15} className="prazo-ir" aria-hidden /></a>
                : <div key={x.key} className="prazo">{dentro}</div>;
            })}
            <p className="tiny muted prazos-guia">
              Dúvida sobre prazo, periodicidade ou eSocial? Veja o <a href="/guia" onClick={onLink("/guia")}><BookOpen size={12} /> Guia de medicina do trabalho</a> ou pergunte à Íris.
            </p>
          </aside>
        )}
      </div>
    </>
  );
}

/** The day's steps, in the order a worker walks them. */
const ORDEM: [string, string, Etapa[]][] = [
  ["Agendados", "ainda não chegaram", ["agendado", "pedido"]], ["Recepção e triagem", "chegada e enfermagem", ["recepcao", "triagem"]],
  ["Exames", "complementares", ["exames"]], ["Exame clínico", "com o médico", ["medico"]], ["ASO", "pronto ou entregue", ["aso", "entregue"]],
];

/** The day as a line: the five steps side by side, each with who is in it now. A step with someone waiting has its lamp
 *  lit (the mark's amber); the ASO's lamp is green. On a phone the steps come one under the other, the empty ones hidden. */
function Fluxo({ fila, hoje, concluidos, tempo }: { fila: AtendimentoLinha[]; hoje: number; concluidos: number; tempo: number | null }) {
  const faltaram = fila.filter((a) => a.etapa === "faltou");
  return (
    <section className="fluxo" aria-labelledby="fila-h">
      <div className="fluxo-h">
        <div className="fluxo-titulo">
          <h2 id="fila-h">Fluxo de hoje</h2>
          <span>{hoje === 0 ? "Ninguém marcado para hoje" : `${plural(hoje, "atendimento", "atendimentos")} · ${plural(concluidos, "concluído", "concluídos")}`}{tempo !== null && ` · ${duracao(tempo)} da chegada ao ASO, em média`}</span>
        </div>
        <a className="fluxo-abrir" href="/atendimentos" onClick={onLink("/atendimentos")}>Abrir a fila <ArrowRight size={14} aria-hidden /></a>
      </div>
      {fila.length === 0 ? (
        <div className="fluxo-vazio">
          <Vazio compacto cena="fila-vazia" titulo="Ninguém marcado para hoje">
            Os exames marcados e quem chega por ordem de chegada aparecem aqui, por etapa: recepção, triagem, exames, médico e ASO.
          </Vazio>
        </div>
      ) : (
        <ol className="fluxo-etapas">
          {ORDEM.map(([titulo, sub, etapas], i) => {
            const itens = fila.filter((a) => etapas.includes(a.etapa));
            return (
              <li key={titulo} className={`fluxo-etapa ${itens.length ? "tem" : "sem"} ${i === 4 ? "fim" : ""}`}>
                <div className="fluxo-topo">
                  <span className="fluxo-luz" aria-hidden />
                  <span className="fluxo-n num">{itens.length}</span>
                  <span className="fluxo-nome"><b>{titulo}</b><span>{sub}</span></span>
                </div>
                <ul className="fluxo-pessoas">
                  {itens.map((a) => (
                    <li key={a.id}>
                      <a className="fluxo-p" href={`/atendimentos/${a.id}`} onClick={onLink(`/atendimentos/${a.id}`)}>
                        <span className="fluxo-hora"><span>{i > 0 && a.chegada_em ? "chegou" : a.agendado_para ? "marcado" : ""}</span> <b className="num">{((i > 0 && a.chegada_em) || a.agendado_para || a.chegada_em || "").slice(11, 16) || "sem hora"}</b></span>
                        <b className="ellipsis">{a.nome}</b>
                        <span className="fluxo-quem ellipsis">{a.empresa} · {a.tipo_nome}</span>
                        {a.conclusao ? <ConclusaoChip c={a.conclusao} />
                          : a.etapa === "pedido" ? <span className="chip bad">Pedido a marcar</span>
                            : a.pendentes ? <span className="fluxo-falta">{plural(a.pendentes, "exame pendente", "exames pendentes")}</span>
                              : a.etapa === "aso" ? <span className="chip ok">ASO pronto</span> : null}
                      </a>
                    </li>
                  ))}
                  {itens.length === 0 && <li className="fluxo-ninguem" aria-hidden>Ninguém nesta etapa</li>}
                </ul>
              </li>
            );
          })}
        </ol>
      )}
      {faltaram.length > 0 && (
        <p className="fluxo-faltas">Não compareceram: {faltaram.map((a) => `${a.nome} (${dataHoraBr(a.agendado_para)})`).join(", ")}</p>
      )}
    </section>
  );
}

function Passo({ n, titulo, href, children }: { n: number; titulo: string; href: string; children: ReactNode }) {
  return (
    <li className="row" style={{ alignItems: "flex-start", gap: 12, padding: "10px 0" }}>
      <span className="chip brand num" style={{ minWidth: 26, justifyContent: "center" }}>{n}</span>
      <div className="col grow" style={{ gap: 2 }}>
        <a className="small" style={{ fontWeight: 600 }} href={href} onClick={onLink(href)}>{titulo}</a>
        <span className="tiny muted">{children}</span>
      </div>
    </li>
  );
}

/** A clinic with no company yet: the path from the first company to the first ASO. */
function PrimeirosPassos() {
  return (
    <section className="card col" style={{ gap: 6 }} aria-labelledby="passos-h">
      <div className="row" style={{ gap: 10 }}><Building2 size={18} /><h2 className="h3" id="passos-h">Primeiros passos da clínica</h2></div>
      <ol className="list" style={{ listStyle: "none" }}>
        <Passo n={1} titulo="Cadastre a primeira empresa cliente" href="/empresas">CNPJ, CNAE (o grau de risco vem dele), contato do RH e o modelo do contrato.</Passo>
        <Passo n={2} titulo="Monte setores, funções e riscos (PGR)" href="/sst?aba=pgr">O inventário de riscos e o plano de ação; depois, leve os riscos para as funções.</Passo>
        <Passo n={3} titulo="Defina os exames de cada função (PCMSO)" href="/empresas">Na empresa, aba PCMSO: o Navid sugere os exames por agente, com a fonte de cada um.</Passo>
        <Passo n={4} titulo="Traga os colaboradores" href="/importar">Planilha do Excel, CSV ou colando as linhas; ou deixe o RH cadastrar pelo portal.</Passo>
        <Passo n={5} titulo="Libere o portal para a empresa" href="/empresas">O RH pede exames, acompanha o ASO e cria os acessos de cada setor.</Passo>
        <Passo n={6} titulo="Convide a equipe" href="/configuracoes?aba=equipe">Médico, enfermagem, fonoaudiologia, psicologia, engenharia, recepção e financeiro, cada um com o seu acesso.</Passo>
      </ol>
      <p className="tiny muted"><Users size={12} /> A Íris, a secretária com IA, faz quase tudo isso por conversa: "cadastra a empresa X", "marca o periódico do João amanhã às 9h".</p>
    </section>
  );
}
