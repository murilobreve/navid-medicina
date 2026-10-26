import { useState } from "react";
import { AlertTriangle, Info } from "lucide-react";
import { useApp } from "../../../App";
import { dm } from "../../../lib/format";
import { onLink } from "../../../lib/router";
import { ErrorBox, Kpi, Loading, useData } from "../../../components/ui";
import type { ResumoFiscal as ResumoFiscalBase } from "../../../lib/types";
import { LinkSecao, ListaDatas, PerfilFiscalDrawer, brl, descricaoPerfil, mesNome, pct, quando } from "./comum";
import { CartaoCnpjTecnico } from "./CnpjTecnico";

/** darf_previsto: the month in progress, if what is expected comes in (app/tributos.darf_previsto). */
type ResumoFiscal = ResumoFiscalBase & { darf_previsto?: number | null };

/** The month at a glance: the profile, what came in and what goes to taxes, the next dates and what deserves a look. */
export default function Resumo() {
  const { ov } = useApp();
  const { data, error, reload } = useData<ResumoFiscal>("/tributos/resumo");
  const [perfil, setPerfil] = useState(false);
  if (error) return <ErrorBox msg={error} retry={reload} />;
  if (!data || !ov) return <Loading />;
  const hoje = ov.agora;
  const pf = data.perfil.perfil === "pf" || data.perfil.perfil === "pf_2027";
  const mes = mesNome(data.mes);
  const corrente = data.mes === data.atual;
  // the next date with something to pay or hand in; the reform's news and the Receita Saúde reminder wait in the list
  const prox = data.proximas.find((v) => v.tipo !== "reforma" && v.tipo !== "receita_saude" && !v.pago) ?? data.proximas[0];
  const nomes = data.itens.map((i) => i.nome.replace(/ \(.*\)$/, ""));
  const compoe = nomes.length ? nomes.length === 1 ? nomes[0] : `${nomes.slice(0, -1).join(", ")} e ${nomes[nomes.length - 1]}` : "nada no mês";
  return (
    <>
      <section className="card trib-perfil" aria-label="Seu perfil fiscal">
        <div className="col" style={{ gap: 4 }}>
          <span className="small muted">Seu perfil fiscal</span>
          <b>{descricaoPerfil(data.perfil)[0]}</b>
          <span className="small muted">{descricaoPerfil(data.perfil).slice(1).join(" · ")}</span>
        </div>
        <button type="button" className="btn sm" onClick={() => setPerfil(true)}>Mudar</button>
      </section>

      {/* the reform's registration concerns whoever works by the CPF; it stays here through the first half of 2027 */}
      {pf && hoje.slice(0, 10) < "2027-07-01" && <CartaoCnpjTecnico hoje={hoje} receita12={data.receita_12m} />}

      <div className="kstrip">
        <Kpi lead label={`Receita bruta de ${mes}`} value={brl(data.recebido)} sub={corrente ? "até hoje, a base dos impostos" : "a base dos impostos"}
          hint="Tudo o que você recebeu no mês, de pacientes, empresas, convênios e do exterior, antes do imposto retido na fonte. É sobre ela que os impostos são calculados." />
        <Kpi label="Impostos estimados" value={brl(data.total)} sub={compoe} />
        {data.proporcao === null ? <Kpi label="Do que entrou" value="Nada ainda" sub={`nenhuma entrada em ${mes}`} />
          : <Kpi label="Do que entrou" value={pct(data.proporcao, 1)} sub="vai para impostos" />}
        {prox ? <Kpi label="Próximo vencimento" value={dm(prox.data)} sub={`${prox.titulo}, ${quando(prox.data, hoje)}`} />
          : <Kpi label="Próximo vencimento" value="Nenhum" sub="nos próximos meses" />}
      </div>

      <div className="grid g-wide" style={{ alignItems: "start" }}>
        <section className="card col" style={{ gap: 12 }} aria-labelledby="trib-mes">
          <h2 className="h3" id="trib-mes">{corrente ? `${mes[0].toUpperCase()}${mes.slice(1)}, até hoje` : mes}</h2>
          <dl className="trib-linhas">
            <div><dt>Recebido de pacientes<span>pessoa física, entra no Carnê-Leão</span></dt><dd className="num">{brl(data.pf)}</dd></div>
            <div><dt>Recebido de empresas e convênios<span>{data.retido ? `${brl(data.retido)} já retidos na fonte` : "com retenção na fonte, vai na declaração anual"}</span></dt><dd className="num">{brl(data.pj)}</dd></div>
            {data.exterior > 0 && <div><dt>Recebido do exterior</dt><dd className="num">{brl(data.exterior)}</dd></div>}
            {pf && <div><dt>Livro-caixa<span>despesas dedutíveis pagas no mês</span></dt><dd className="num">{brl(data.livro_caixa)}</dd></div>}
          </dl>
          <dl className="trib-linhas impostos">
            {data.itens.map((i) => <div key={i.chave}><dt>{i.nome}<span>{i.detalhe}</span></dt><dd className="num">{brl(i.valor)}</dd></div>)}
            <div className="total"><dt>Total estimado{data.proporcao !== null && <span>{pct(data.proporcao, 1)} do que entrou</span>}</dt><dd className="num">{brl(data.total)}</dd></div>
          </dl>
          {corrente && data.darf_previsto != null && data.carne_leao && (
            <p className="small trib-previsto">Até hoje, o DARF do Carnê-Leão fica em {brl(data.carne_leao.darf ?? 0)}. Se entrar o previsto até o fim do mês, fica em torno de <b className="num">{brl(data.darf_previsto)}</b>.</p>
          )}
          <p className="tiny muted">Estimativa para planejar, com as regras de 2026{data.carne_leao?.redutor ? " e o redutor da Lei 15.270/2025" : ""}. Confirme com o seu contador.</p>
          <div className="row wrap" style={{ gap: 8 }}>
            {pf && <LinkSecao secao="carne-leao">Ver o ano mês a mês</LinkSecao>}
            <LinkSecao secao="simulador">Comparar regimes</LinkSecao>
          </div>
        </section>

        <div className="col" style={{ gap: 20 }}>
          <section className="card col" style={{ gap: 10 }} aria-labelledby="trib-prox">
            <h2 className="h3" id="trib-prox">Próximas datas</h2>
            {data.proximas.length ? <ListaDatas itens={data.proximas} hoje={hoje} compacta /> : <p className="small muted">Nenhuma data nos próximos meses.</p>}
            <LinkSecao secao="calendario" className="btn sm ghost">Ver o calendário inteiro</LinkSecao>
          </section>
          {pf && (
            <section className={`card col trib-recibos ${data.receita_pendentes ? "tem" : ""}`} style={{ gap: 6 }} aria-labelledby="trib-rec">
              <h2 className="h3" id="trib-rec">Receita Saúde</h2>
              <p className="small">{data.receita_pendentes ? <><b className="num">{data.receita_pendentes}</b> {data.receita_pendentes === 1 ? "pagamento ainda sem recibo." : "pagamentos ainda sem recibo."}</>
                : "Todos os pagamentos de pacientes têm recibo."}</p>
              <a className={`btn sm ${data.receita_pendentes ? "primary" : ""}`} href="/financeiro?aba=receita" onClick={onLink("/financeiro?aba=receita")}>{data.receita_pendentes ? "Ver os pagos sem recibo" : "Abrir o Receita Saúde"}</a>
            </section>
          )}
        </div>
      </div>

      {data.alertas.length > 0 && (
        <section className="card col" style={{ gap: 10 }} aria-labelledby="trib-avisos">
          <h2 className="h3" id="trib-avisos">Para ficar de olho</h2>
          <ul className="trib-avisos">
            {data.alertas.map((a) => (
              <li key={a.titulo} className={a.nivel}>
                {a.nivel === "aviso" ? <AlertTriangle size={16} aria-label="Atenção" /> : <Info size={16} aria-label="Informação" />}
                <span><b>{a.titulo}.</b> {a.texto}{a.link && <> <a href={a.link} onClick={onLink(a.link)}>Ver</a></>}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {perfil && <PerfilFiscalDrawer onClose={() => setPerfil(false)} />}
    </>
  );
}
