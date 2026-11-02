/** Configurações, "Pedidos de IA": each AI feature's free requests, the ones bought and left, the price, buying more
 *  and the purchases. The counting is the server's (app/creditos.py); the psychologist sees requests and reais. */
import { useEffect } from "react";
import { money } from "../lib/format";
import { useLocation } from "../lib/router";
import { Carregando, Chip, ErrorBox, useData } from "../components/ui";
import { nPedidos, useCompraIA, useCotasIA } from "../components/CotaIA";
import type { CompraIA, CotaRecurso } from "../lib/types";

const reais = (v: number) => money(v, true);
const dmy = (s: string) => `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}`;
const STATUS: Record<CompraIA["status"], [string, "warn" | "ok" | "bad"]> = {
  informado: ["Esperando confirmação", "warn"], confirmado: ["Confirmada", "ok"], recusado: ["Pagamento não encontrado", "bad"],
};
/** Navid Medicina do Trabalho: the AI features of the psychology record (the session's evolution draft, the therapy
 *  contract, the CFP documents, the psychologist's handwritten notes and the import from a psychology system) have no
 *  screen here: out of the list, unless the clinic still has requests bought for one. The spreadsheets of companies
 *  and workers come in without the AI (Importar dados), or through the Íris (Secretária). */
const SO_PSICOLOGIA = new Set(["sessao", "contrato", "documento", "manuscrito", "migracao"]);

export default function PedidosIA() {
  const { data, error, reload } = useCotasIA();
  const { data: hist } = useData<{ compras: CompraIA[] }>("/ia/compras");
  const { abrir, janela } = useCompraIA("*");
  const loc = useLocation();
  const pedido = loc.params.get("comprar");
  // a link straight to one feature's purchase (/configuracoes?aba=ia&comprar=site)
  useEffect(() => { if (pedido && data?.recursos[pedido]) abrir(pedido); }, [pedido, !!data]);  // eslint-disable-line react-hooks/exhaustive-deps
  if (error && !data) return <ErrorBox msg={error} retry={reload} />;
  if (!data) return <Carregando />;
  const recursos = Object.values(data.recursos).filter((c) => !SO_PSICOLOGIA.has(c.recurso) || c.creditos > 0 || !!c.compra_pendente);
  const compras = hist?.compras ?? [];
  return (
    <div className="col pia" style={{ gap: 16 }}>
      <section className="card pia-intro">
        <div className="col" style={{ gap: 6 }}>
          <h2 className="h3">Uso da IA</h2>
          <p className="small muted">{data.compra === false ? "Cada parte da IA do Navid tem pedidos grátis. Na fase de testes não há compra: se precisar de mais, fale com a equipe do Navid."
            : "Cada parte da IA do Navid tem pedidos grátis. Quando eles acabam, você compra mais pelo Pix e a equipe libera em até 1 dia útil. Os pedidos comprados não vencem e só são usados depois dos grátis."}</p>
        </div>
        {!data.ia && <p className="note brand small">A IA ainda não foi ligada neste servidor. Quando ela chegar, os pedidos grátis já estarão aqui.</p>}
      </section>

      <div className="pia-grade">
        {recursos.map((c) => <Recurso key={c.recurso} c={c} ia={data.ia} compra={data.compra !== false} comprar={() => abrir(c.recurso)} />)}
      </div>

      {(data.compra !== false || compras.length > 0) && <section className="card">
        <div className="card-h"><h2 className="h3">Compras</h2></div>
        {!hist ? <p className="small muted">Carregando as compras.</p> : compras.length === 0 ? (
          <p className="small muted" style={{ textAlign: "center" }}>Nenhuma compra ainda. As que você fizer aparecem aqui.</p>
        ) : (
          <ul className="list plano-pags">
            {compras.map((x) => (
              <li key={x.id}>
                <span className="grow col" style={{ gap: 2 }}>
                  <b>{nPedidos(x.qtd)} de IA {data.recursos[x.recurso]?.para ?? `para ${x.nome.toLowerCase()}`}</b>
                  <span className="tiny muted">Avisada em {dmy(x.informado_em)}{x.resolvido_em ? `, ${x.status === "confirmado" ? "confirmada" : "respondida"} em ${dmy(x.resolvido_em)}` : ""}</span>
                  {x.status === "recusado" && x.observacao && <span className="tiny muted">Recado da equipe: {x.observacao}</span>}
                </span>
                <Chip tone={STATUS[x.status][1]}>{STATUS[x.status][0]}</Chip>
                <span className="num strong">{reais(x.valor)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>}
      {janela}
    </div>
  );
}

/** One feature: what is left now, the free ones used in the period, the bought ones, the price and buying. */
function Recurso({ c, ia, compra, comprar }: { c: CotaRecurso; ia: boolean; compra: boolean; comprar: () => void }) {
  const mes = c.periodo === "mes";
  const usadosGratis = Math.min(c.usados, c.gratis);
  const acabou = c.restantes <= 0;
  const tom = c.restantes_gratis === 0 ? (acabou ? "bad" : "warn") : "";
  return (
    <article className={`card pia-rec${acabou ? " acabou" : ""}`} aria-labelledby={`pia-${c.recurso}`}>
      <header className="pia-cab">
        <h3 className="h3" id={`pia-${c.recurso}`}>{c.nome}</h3>
        <Chip tone="outline">{mes ? "Grátis todo mês" : "Grátis uma vez"}</Chip>
      </header>
      <div className="pia-total">
        <b className={`num ${ia ? "" : "muted"}`}>{c.restantes.toLocaleString("pt-BR")}</b>
        <span className="small muted">{c.restantes === 1 ? "pedido" : "pedidos"} {ia ? "para usar agora" : c.restantes === 1 ? "disponível quando a IA for ligada" : "disponíveis quando a IA for ligada"}</span>
      </div>
      {c.gratis > 0 && (
        <div className="col" style={{ gap: 6 }}>
          <div className="pia-linha small"><span>{mes ? "Grátis deste mês" : "Grátis"}</span>
            <span className="num muted">{usadosGratis} de {c.gratis} {c.gratis === 1 ? "usado" : "usados"}</span></div>
          <div className={`g-medidor ${tom}`} role="meter" aria-valuemin={0} aria-valuemax={c.gratis} aria-valuenow={usadosGratis}
            aria-label={`${c.nome}: ${usadosGratis} de ${c.gratis} pedidos grátis usados`}>
            <i style={{ width: `${(usadosGratis / c.gratis) * 100}%` }} />
          </div>
        </div>
      )}
      {(compra || c.creditos > 0) && (
        <dl className="pia-fatos">
          <div><dt>{c.comprados === 0 && c.dados > 0 ? "Extras para usar" : "Comprados para usar"}</dt><dd className="num">{c.creditos.toLocaleString("pt-BR")}</dd></div>
          {compra && <div><dt>Cada pedido</dt><dd className="num">{reais(c.preco)}</dd></div>}
        </dl>
      )}
      <div className="pia-acao">
        {c.compra_pendente ? (
          <>
            <span className="pia-espera small" role="status">Compra de {nPedidos(c.compra_pendente.qtd)} esperando confirmação.</span>
            {compra && <button type="button" className="linkish small" onClick={comprar}>Ver a compra</button>}
          </>
        ) : compra && (
          <button type="button" className={`btn sm${acabou ? " primary" : ""}`} disabled={!ia} onClick={comprar}>Comprar pedidos</button>
        )}
      </div>
    </article>
  );
}
