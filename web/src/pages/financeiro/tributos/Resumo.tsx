import { useState } from "react";
import { AlertTriangle, Info } from "lucide-react";
import { useApp } from "../../../App";
import { dm } from "../../../lib/format";
import { onLink } from "../../../lib/router";
import { ErrorBox, Kpi, Loading, useData } from "../../../components/ui";
import type { ResumoFiscal as ResumoFiscalBase } from "../../../lib/types";
import { ePf, LinkSecao, ListaDatas, PerfilFiscalDrawer, RegimePendente, brl, descricaoPerfil, mesNome, pct, quando } from "./comum";

/** darf_previsto: the month in progress, if what is expected comes in (app/tributos.darf_previsto). */
type ResumoFiscal = ResumoFiscalBase & { darf_previsto?: number | null };

/** The month at a glance: the clinic's fiscal profile, what came in and what goes to taxes, the next dates and what
 *  deserves a look. Navid Medicina do Trabalho: the clinic is a company (Simples Nacional or Lucro Presumido). While its
 *  profile is still the server's default (an individual, CPF), it chooses the regime first: an individual's numbers
 *  (Carnê-Leão, the Receita Saúde receipts) are never shown as the clinic's. */
export default function Resumo() {
  const { ov } = useApp();
  const { data, error, reload } = useData<ResumoFiscal>("/tributos/resumo");
  const [perfil, setPerfil] = useState(false);
  if (error) return <ErrorBox msg={error} retry={reload} />;
  if (!data || !ov) return <Loading />;
  if (ePf(data.perfil)) return <RegimePendente />;
  const hoje = ov.agora;
  const mes = mesNome(data.mes);
  const corrente = data.mes === data.atual;
  // the next date with something to pay or hand in; the reform's news waits in the list
  const prox = data.proximas.find((v) => v.tipo !== "reforma" && v.tipo !== "receita_saude" && !v.pago) ?? data.proximas[0];
  const nomes = data.itens.map((i) => i.nome.replace(/ \(.*\)$/, ""));
  const compoe = nomes.length ? nomes.length === 1 ? nomes[0] : `${nomes.slice(0, -1).join(", ")} e ${nomes[nomes.length - 1]}` : "nada no mês";
  return (
    <>
      <section className="card trib-perfil" aria-label="O perfil fiscal da clínica">
        <div className="col" style={{ gap: 4 }}>
          <span className="small muted">O perfil fiscal da clínica</span>
          <b>{descricaoPerfil(data.perfil)[0]}</b>
          <span className="small muted">{descricaoPerfil(data.perfil).slice(1).join(" · ")}</span>
        </div>
        <button type="button" className="btn sm" onClick={() => setPerfil(true)}>Mudar</button>
      </section>

      <div className="kstrip">
        <Kpi lead label={`Receita bruta de ${mes}`} value={brl(data.recebido)} sub={corrente ? "até hoje, a base dos impostos" : "a base dos impostos"}
          hint="Tudo o que a clínica recebeu no mês, as faturas das empresas e as outras entradas, antes do imposto retido na fonte. É sobre ela que os impostos são calculados." />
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
            <div><dt>Recebido de empresas<span>{data.retido ? `${brl(data.retido)} já retidos na fonte` : "as faturas e as outras entradas de empresas"}</span></dt><dd className="num">{brl(data.pj)}</dd></div>
            {data.pf > 0 && <div><dt>Recebido de pessoas físicas</dt><dd className="num">{brl(data.pf)}</dd></div>}
            {data.exterior > 0 && <div><dt>Recebido do exterior</dt><dd className="num">{brl(data.exterior)}</dd></div>}
          </dl>
          <dl className="trib-linhas impostos">
            {data.itens.map((i) => <div key={i.chave}><dt>{i.nome}<span>{i.detalhe}</span></dt><dd className="num">{brl(i.valor)}</dd></div>)}
            <div className="total"><dt>Total estimado{data.proporcao !== null && <span>{pct(data.proporcao, 1)} do que entrou</span>}</dt><dd className="num">{brl(data.total)}</dd></div>
          </dl>
          <p className="tiny muted">Estimativa para planejar, com as regras de 2026. Confirme com o seu contador.</p>
          <div className="row wrap" style={{ gap: 8 }}>
            <LinkSecao secao="simulador">Comparar regimes</LinkSecao>
          </div>
        </section>

        <section className="card col" style={{ gap: 10 }} aria-labelledby="trib-prox">
          <h2 className="h3" id="trib-prox">Próximas datas</h2>
          {data.proximas.length ? <ListaDatas itens={data.proximas} hoje={hoje} compacta /> : <p className="small muted">Nenhuma data nos próximos meses.</p>}
          <LinkSecao secao="calendario" className="btn sm ghost">Ver o calendário inteiro</LinkSecao>
        </section>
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
