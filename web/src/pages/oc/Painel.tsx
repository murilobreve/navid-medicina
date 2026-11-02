import type { CSSProperties, ReactNode } from "react";
import { ArrowRight, BookOpen, Building2, CalendarPlus, FolderInput, Users } from "lucide-react";
import { useAcesso, useApp } from "../../App";
import { ErrorBox, Kpi, Loading, PageHead, Vazio, useData } from "../../components/ui";
import { ConclusaoChip, EtapaChip } from "../../components/Ocupacional";
import { onLink } from "../../lib/router";
import { DIAS, MESES_LONGOS, first, plural } from "../../lib/format";
import { dataHoraBr, reais, type AtendimentoLinha, type Etapa, type PainelOc, type PendenciaOc } from "../../lib/oc";
import "./painel.css";

/** GET /oc/painel's numbers, with the time of care (app/painel_ocupacional.py): the average minutes from the arrival to
 *  the ASO today, null before the day's first ASO. */
type KpisOc = PainelOc["kpis"] & { tempo_medio?: number | null };
type KpiDef = { key: string; label: string; value: ReactNode; sub?: string; bad?: boolean; href?: string; hint?: string };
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
  const grupos = data.pendencias.reduce<Record<string, PendenciaOc[]>>((acc, p) => ((acc[p.grupo] ??= []).push(p), acc), {});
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
  return (
    <>
      <PageHead title={nome ? `Olá, ${nome}` : "Visão geral"} sub={`${dia.charAt(0).toUpperCase()}${dia.slice(1)}. ${fila ? "A fila de hoje e o que pede alguém na clínica." : "O que pede alguém na clínica hoje."}`}>
        <div className="row wrap" style={{ gap: 8 }}>
          {acesso.pode("atend_editar") && <a className="btn primary" href="/atendimentos?novo=sim" onClick={onLink("/atendimentos?novo=sim")}><CalendarPlus size={16} />Novo atendimento</a>}
          {acesso.pode("empresas_editar") && <a className="btn" href="/importar" onClick={onLink("/importar")}><FolderInput size={16} />Importar</a>}
        </div>
      </PageHead>

      {kpis.length > 0 && (
        <div className={`kstrip rc-kpis ${kpis.length % 2 ? "rc-impar" : ""}`} style={{ "--rc-n": kpis.length } as CSSProperties}>
          {kpis.map(({ key, href, ...x }, i) => <Kpi key={key} {...x} lead={i === 0} href={href} onClick={href ? onLink(href) : undefined} />)}
        </div>
      )}

      {semEmpresas && acesso.master && <PrimeirosPassos />}

      <div className={`grid painel-oc ${fila ? "" : "rc-sem-fila"}`}>
        {fila && <section className="card col" style={{ gap: 12 }} aria-labelledby="fila-h">
          <div className="card-h" style={{ marginBottom: 0 }}>
            <h2 className="h3" id="fila-h">Fila de hoje</h2>
            <a className="small" href="/atendimentos" onClick={onLink("/atendimentos")}>Abrir a fila <ArrowRight size={13} /></a>
          </div>
          {data.fila.length === 0 ? (
            <Vazio compacto cena="inicio-paciente" titulo="Ninguém marcado para hoje">
              Os exames marcados e quem chega por ordem de chegada aparecem aqui, por etapa: recepção, triagem, exames, médico e ASO.
            </Vazio>
          ) : <Fila fila={data.fila} />}
        </section>}
        <section className="card col" style={{ gap: 14 }} aria-labelledby="pend-h">
          <h2 className="h3" id="pend-h">Pendências do dia</h2>
          {data.pendencias.length === 0 ? (
            <p className="small muted">Tudo em dia por aqui. Exames vencendo, pedidos das empresas, prazos do eSocial, documentos e faturas aparecem nesta lista.</p>
          ) : Object.entries(grupos).map(([g, itens]) => (
            <div key={g} className="col" style={{ gap: 6 }}>
              <span className="tiny muted" style={{ textTransform: "uppercase", letterSpacing: ".05em" }}>{g}</span>
              <ul className="list">
                {itens.map((p) => (
                  <li key={p.chave} style={{ padding: "9px 0" }}>
                    <span className={`chip ${p.tom}`} style={{ minWidth: 34, justifyContent: "center" }}>{p.n ?? "!"}</span>
                    <a className="grow col" style={{ gap: 1, textDecoration: "none", color: "inherit" }} href={p.link} onClick={onLink(p.link)}>
                      <span className="small" style={{ fontWeight: 500 }}>{p.titulo}</span>
                      {p.detalhe && <span className="tiny muted ellipsis">{p.detalhe}</span>}
                    </a>
                    <ArrowRight size={15} className="faint" aria-hidden />
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </section>
      </div>
      <p className="tiny muted" style={{ textAlign: "center" }}>
        Dúvida sobre prazo, periodicidade ou eSocial? Veja o <a href="/guia" onClick={onLink("/guia")}><BookOpen size={12} /> Guia de medicina do trabalho</a> ou pergunte à Íris.
      </p>
    </>
  );
}

const ORDEM: [string, Etapa[]][] = [
  ["Agendados", ["agendado", "pedido"]], ["Recepção e triagem", ["recepcao", "triagem"]], ["Exames complementares", ["exames"]],
  ["Exame clínico", ["medico"]], ["ASO", ["aso", "entregue"]],
];

function Fila({ fila }: { fila: AtendimentoLinha[] }) {
  return (
    <div className="col" style={{ gap: 12 }}>
      {ORDEM.map(([titulo, etapas]) => {
        const itens = fila.filter((a) => etapas.includes(a.etapa));
        if (!itens.length) return null;
        return (
          <div key={titulo} className="col" style={{ gap: 4 }}>
            <span className="tiny muted">{titulo} · {plural(itens.length, "pessoa", "pessoas")}</span>
            <ul className="list">
              {itens.map((a) => (
                <li key={a.id} style={{ padding: "8px 0" }}>
                  <span className="time num small">{(a.agendado_para ?? a.chegada_em ?? "").slice(11, 16) || "—"}</span>
                  <a className="grow col" style={{ gap: 0, textDecoration: "none", color: "inherit", minWidth: 0 }} href={`/atendimentos/${a.id}`} onClick={onLink(`/atendimentos/${a.id}`)}>
                    <span className="small ellipsis" style={{ fontWeight: 500 }}>{a.nome}</span>
                    <span className="tiny muted ellipsis">{a.tipo_nome} · {a.empresa}{a.pendentes ? ` · ${plural(a.pendentes, "exame pendente", "exames pendentes")}` : ""}</span>
                  </a>
                  {a.conclusao ? <ConclusaoChip c={a.conclusao} /> : <EtapaChip e={a.etapa} />}
                </li>
              ))}
            </ul>
          </div>
        );
      })}
      {fila.some((a) => a.etapa === "faltou") && (
        <span className="tiny muted">Não compareceram: {fila.filter((a) => a.etapa === "faltou").map((a) => `${a.nome} (${dataHoraBr(a.agendado_para)})`).join(", ")}</span>
      )}
    </div>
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
