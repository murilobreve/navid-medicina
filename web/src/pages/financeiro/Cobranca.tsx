import { useEffect, useState, type ReactNode } from "react";
import { FileText, Search } from "lucide-react";
import { dm, plural } from "../../lib/format";
import { onLink, useLocation } from "../../lib/router";
import { CHARGE, Chip, ErrorBox, Kpi, Loading, PageHead, Vazio, useData } from "../../components/ui";
import type { Cobrancas as CobrancasT, Devedor, FiltroCobranca } from "../../lib/types";
import { AvisoNotaFiscal, NotaDaCobranca, useNotasDasCobrancas } from "../../components/NotaFiscal";
import { AcoesCobranca, CobrarTudo, NotaSessao, nomeForma, reais, Secao } from "./comum";
import Convenios from "./Convenios";
import { EscolherReembolso, RelatorioReembolso } from "./Reembolso";

const FILTROS: [FiltroCobranca, string][] = [["aberto", "Em aberto"], ["atrasadas", "Atrasadas"], ["pagas", "Pagas"], ["todas", "Todas"]];
const PASSO = 150;

/** Cobrança: every charge of the patients and the health plans, with the actions to collect. (frente financeiro) */
export default function Cobranca({ abas }: { abas: ReactNode }) {
  const loc = useLocation();
  const reembolso = Number(loc.params.get("reembolso")) || 0;
  if (reembolso) return <RelatorioReembolso pid={reembolso} de={loc.params.get("de") ?? ""} ate={loc.params.get("ate") ?? ""} />;
  const pedido = loc.params.get("filtro");
  return <Painel abas={abas} inicial={FILTROS.find(([f]) => f === pedido)?.[0] ?? "aberto"} />;
}

function Painel({ abas, inicial }: { abas: ReactNode; inicial: FiltroCobranca }) {
  const [filtro, setFiltro] = useState<FiltroCobranca>(inicial);
  const [busca, setBusca] = useState("");
  const [q, setQ] = useState("");             // the search sent, a moment after typing stops
  const [limite, setLimite] = useState(PASSO);
  const [reembolso, setReembolso] = useState(false);
  const [cobrar, setCobrar] = useState<Devedor | null>(null);
  useEffect(() => { const t = window.setTimeout(() => setQ(busca.trim()), 250); return () => window.clearTimeout(t); }, [busca]);
  useEffect(() => setLimite(PASSO), [filtro, q]);
  const { data, error, reload } = useData<CobrancasT>(`/cobrancas?filtro=${filtro}&busca=${encodeURIComponent(q)}&limite=${limite}`, 0, true);
  // the NFS-e of each private charge on the screen (components/NotaFiscal.tsx): issued on paid ones, and still shown on
  // one whose payment was undone, so it can be cancelled
  const nf = useNotasDasCobrancas((data?.linhas ?? []).filter((c) => !c.convenio_id).map((c) => c.id));
  const cabeca = (
    <PageHead title="Cobrança" sub="Cada sessão vira uma cobrança. Aqui você vê quem pagou, quem deve e o que o convênio ainda vai pagar.">
      <button type="button" className="btn" onClick={() => setReembolso(true)}><FileText size={15} />Relatório para reembolso</button>
    </PageHead>
  );
  if (error && !data) return <>{cabeca}{abas}<ErrorBox msg={error} retry={reload} /></>;
  if (!data) return <>{cabeca}{abas}<Loading /></>;
  const k = data.kpis, cont = data.contagens[filtro];
  const pct = `${Math.round(k.inadimplencia * 100)}%`;

  return (
    <>
      {cabeca}
      {abas}
      {!data.chave_pix && (
        <div className="note brand row wrap" style={{ justifyContent: "space-between" }}>
          <span><b>Falta a sua chave Pix.</b> Sem ela, o paciente não vê o QR code para pagar.</span>
          <a className="btn sm primary" href="/configuracoes?aba=pagamentos" onClick={onLink("/configuracoes?aba=pagamentos")}>Cadastrar chave Pix</a>
        </div>
      )}
      <div className="kstrip">
        <Kpi lead label="Em aberto" value={reais(k.em_aberto)} sub="até hoje e nos próximos 7 dias" />
        <Kpi label="Em atraso" value={reais(k.em_atraso)} bad={k.em_atraso > 0} sub="venceu e não foi pago" />
        <Kpi label="Recebido no mês" value={reais(k.recebido_mes)} sub="sessões e convênios" />
        <Kpi label="Inadimplência" value={pct} bad={k.inadimplencia >= 0.1} hint="O que está em atraso dividido pelo que venceu nos últimos 90 dias."
          sub={k.faturado_90 ? `${reais(k.atrasado_90)} de ${reais(k.faturado_90)} em 90 dias` : "sem cobranças nos últimos 90 dias"} />
      </div>

      {data.devedores.length > 0 && (
        <Secao titulo="Quem está devendo" sub={`${plural(data.devedores.length, "paciente", "pacientes")} com sessões vencidas. A mensagem junta tudo num Pix só.`}>
          <ul className="fin-devedores">
            {data.devedores.map((d) => (
              <li key={d.patient_id}>
                <span className="col" style={{ gap: 2, minWidth: 0 }}>
                  <a className="fin-link" href={`/pacientes/${d.patient_id}?aba=financeiro`} onClick={onLink(`/pacientes/${d.patient_id}?aba=financeiro`)}>{d.nome}</a>
                  <span className="tiny muted">{plural(d.n, "sessão", "sessões")} desde {dm(d.mais_antiga)}, há {plural(d.dias, "dia", "dias")}{d.cobrado_em ? `. Cobrado em ${dm(d.cobrado_em)}` : ""}</span>
                </span>
                <b className="num">{reais(d.total)}</b>
                <button type="button" className="btn sm" onClick={() => setCobrar(d)}>Cobrar tudo</button>
              </li>
            ))}
          </ul>
        </Secao>
      )}

      {nf && (filtro === "pagas" || filtro === "todas") && <AvisoNotaFiscal nf={nf} />}

      <section className="card fin-secao" aria-label="Cobranças">
        <div className="fin-secao-h">
          <div className="toggle-row wrap" role="group" aria-label="Filtro">
            {FILTROS.map(([f, l]) => (
              <button key={f} type="button" aria-pressed={filtro === f} className={`opt ${filtro === f ? "on" : ""}`} onClick={() => setFiltro(f)}>
                {l}<span className="n">{data.contagens[f].n}</span>
              </button>
            ))}
          </div>
          <label className="search fin-busca"><Search size={15} aria-hidden /><input className="input" type="search" placeholder="Buscar paciente ou convênio" value={busca} onChange={(e) => setBusca(e.target.value)} aria-label="Buscar paciente ou convênio" /></label>
        </div>
        <p className="small muted" style={{ margin: 0 }} aria-live="polite">
          {plural(cont.n, "cobrança", "cobranças")}{cont.n ? `, ${reais(cont.total)}` : ""}{filtro === "aberto" ? ". Inclui as que vencem nos próximos 7 dias." : "."}
        </p>
        {data.linhas.length === 0 ? (
          <Vazio compacto cena={filtro === "pagas" ? "chave-pix" : "atencao-em-dia"}
            titulo={q ? "Nenhuma cobrança com essa busca" : !data.contagens.todas.n ? "Nenhuma cobrança ainda" : filtro === "aberto" || filtro === "atrasadas" ? "Nada em aberto" : "Nenhuma cobrança aqui"}>
            {q ? "Confira o nome ou limpe a busca." : !data.contagens.todas.n ? "Cada sessão marcada na agenda vira uma cobrança, com o Pix junto."
              : filtro === "aberto" || filtro === "atrasadas" ? "Tudo recebido. As próximas cobranças saem sozinhas com as sessões." : "Cada sessão marcada vira uma cobrança, com o Pix junto."}
          </Vazio>
        ) : (
          <table className="t fin-t fin-cobrancas">
            <thead><tr><th>Paciente</th><th>Referente a</th><th>Vencimento</th><th className="r">Valor</th><th>Situação</th><th><span className="sr-only">Ações</span></th></tr></thead>
            <tbody>
              {data.linhas.map((c) => (
                <tr key={c.id}>
                  <td data-rotulo=""><a className="fin-link" href={`/pacientes/${c.patient_id}?aba=financeiro`} onClick={onLink(`/pacientes/${c.patient_id}?aba=financeiro`)}>{c.nome}</a>
                    {c.convenio_nome && <span className="tiny muted fin-sub-linha">{c.convenio_nome}{c.guia ? `, guia ${c.guia}` : ""}</span>}</td>
                  <td data-rotulo="Referente a">{c.descricao} <NotaSessao c={c} /></td>
                  <td className="num" data-rotulo="Vencimento">{dm(c.vencimento)}</td>
                  <td className="r num" data-rotulo="Valor">{reais(c.valor)}{c.glosa ? <span className="tiny muted fin-sub-linha">glosa {reais(c.glosa)}</span> : null}</td>
                  <td data-rotulo="Situação"><Chip tone={CHARGE[c.status][1]}>{CHARGE[c.status][0]}</Chip>
                    {c.status === "pago" && c.pago_em && <span className="tiny muted"> {dm(c.pago_em)}{c.forma ? `, ${nomeForma(c.forma)}` : ""}</span>}
                    {c.status === "pago" && c.pago_via === "asaas" && <> <Chip tone="brand">Pix automático</Chip></>}
                    {c.cobrado_em && c.status !== "pago" && c.status !== "cancelada" && <span className="tiny muted"> cobrado {dm(c.cobrado_em)}</span>}
                    {nf && !c.convenio_id && <NotaDaCobranca c={c} nf={nf} />}</td>
                  <td className="r" data-rotulo=""><AcoesCobranca c={c} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {data.total_linhas > data.linhas.length && (
          <button type="button" className="btn sm" style={{ alignSelf: "center" }} onClick={() => setLimite((l) => l + PASSO)}>
            Mostrar mais ({data.total_linhas - data.linhas.length} de {data.total_linhas})
          </button>
        )}
      </section>

      <Convenios />

      {reembolso && <EscolherReembolso onClose={() => setReembolso(false)} />}
      {cobrar && <CobrarTudo d={cobrar} onClose={() => setCobrar(null)} />}
    </>
  );
}
