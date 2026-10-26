import { useState } from "react";
import { useApp } from "../../../App";
import { isoDate, parse } from "../../../lib/format";
import { ErrorBox, Loading, Vazio, useData } from "../../../components/ui";
import type { Vencimento } from "../../../lib/types";
import { ListaDatas, mesAno } from "./comum";
import { CartaoCnpjTecnico } from "./CnpjTecnico";

const PERIODOS: [number, string][] = [[3, "3 meses"], [6, "6 meses"], [12, "12 meses"]];

/** The coming tax dates for this profile, month by month, each one ready to go into the fluxo de caixa. */
export default function Calendario() {
  const { ov } = useApp();
  const [meses, setMeses] = useState(6);
  const hoje = ov?.agora.slice(0, 10) ?? "";
  const ate = hoje ? (() => { const d = parse(hoje); d.setMonth(d.getMonth() + meses); return isoDate(d); })() : "";
  const { data, error, reload } = useData<{ itens: Vencimento[]; hoje: string }>(hoje ? `/tributos/calendario?de=${hoje}&ate=${ate}` : null, 0, true);
  if (error) return <ErrorBox msg={error} retry={reload} />;
  if (!data || !ov) return <Loading />;
  const grupos = new Map<string, Vencimento[]>();
  for (const v of data.itens) grupos.set(v.data.slice(0, 7), [...(grupos.get(v.data.slice(0, 7)) ?? []), v]);
  return (
    <>
      <div className="row wrap" style={{ justifyContent: "space-between" }}>
        <p className="small muted" style={{ maxWidth: 620 }}>As datas seguem o seu perfil fiscal. Os valores são estimativas com o que já entrou e a média dos últimos meses. Lance no fluxo de caixa para não esquecer: lá você marca como pago.</p>
        <div className="toggle-row" role="group" aria-label="Período">
          {PERIODOS.map(([n, l]) => <button key={n} type="button" aria-pressed={meses === n} className={`opt ${meses === n ? "on" : ""}`} onClick={() => setMeses(n)}>{l}</button>)}
        </div>
      </div>
      {/* the CNPJ's dates are in the list for whoever works by the CPF: the card says what they are about */}
      {data.itens.some((v) => v.tipo === "reforma" && v.titulo.includes("CNPJ")) && <CartaoCnpjTecnico hoje={ov.agora} compacto />}
      {data.itens.length === 0 ? <div className="card"><Vazio cena="agenda" titulo="Nenhuma data neste período" /></div> : [...grupos].map(([m, itens]) => (
        <section key={m} className="card col trib-mesbloco" style={{ gap: 10 }} aria-labelledby={`cal-${m}`}>
          <h2 className="h3" id={`cal-${m}`}>{mesAno(m).replace(/^./, (c) => c.toUpperCase())}</h2>
          <ListaDatas itens={itens} hoje={ov.agora} />
        </section>
      ))}
    </>
  );
}
