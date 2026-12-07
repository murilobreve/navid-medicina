/** A package of sessions paid at once: one amount that settles several open charges of the patient. A discount (an
 *  amount below the sum) is split among the sessions, so each one shows what was really paid for it. */
import { useState } from "react";
import { useApp } from "../../App";
import { api } from "../../lib/api";
import { dm } from "../../lib/format";
import { Drawer, Field, useAction } from "../../components/ui";
import type { FormaPg, Patient } from "../../lib/types";
import { FORMAS, numero, Opcoes, reais } from "./comum";

export function RegistrarPacote({ p, onClose }: { p: Patient; onClose: () => void }) {
  const { ov } = useApp();
  const act = useAction();
  const hoje = ov?.agora.slice(0, 10) ?? "";
  const abertas = p.cobrancas.filter((c) => (c.status === "pendente" || c.status === "atrasado") && !c.convenio_id)
    .sort((a, b) => a.vencimento.localeCompare(b.vencimento));
  const [marcadas, setMarcadas] = useState(() => new Set(abertas.slice(0, 4).map((c) => c.id)));
  const [total, setTotal] = useState("");
  const [forma, setForma] = useState<FormaPg>(((p.forma_pagamento || "pix") as FormaPg));
  const [quando, setQuando] = useState(hoje);
  const escolhidas = abertas.filter((c) => marcadas.has(c.id));
  const soma = escolhidas.reduce((t, c) => t + c.valor, 0);
  const valor = total.trim() ? numero(total) : soma;
  const erro = !escolhidas.length ? "Marque as sessões do pacote." : !(valor > 0) ? "Escreva o valor recebido." : !quando || quando > hoje ? "Escolha um dia até hoje." : "";
  const alternar = (id: number) => setMarcadas((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const salvar = async () => {
    const body = { ids: escolhidas.map((c) => c.id), total: valor, forma, pago_em: quando };
    if (await act(() => api.post("/cobrancas/receber", body), "Pacote registrado.") !== null) onClose();
  };
  return (
    <Drawer title="Registrar pacote" sub={`Um pagamento de ${p.nome.split(" ")[0]} que quita várias sessões de uma vez.`} onClose={onClose}
      footer={<>{erro && <span className="small muted fin-falta" role="status">{erro}</span>}<button type="button" className="btn ghost" onClick={onClose}>Cancelar</button><button type="button" className="btn primary" disabled={!!erro} onClick={salvar}>Registrar pacote</button></>}>
      <div className="form">
        {abertas.length === 0 ? <p className="small muted">Não há sessões em aberto. Marque as sessões na agenda e volte aqui.</p> : (
          <fieldset className="fin-pacote">
            <legend className="small muted">Sessões do pacote</legend>
            {abertas.map((c) => (
              <label key={c.id} className="row small" style={{ gap: 8 }}>
                <input type="checkbox" checked={marcadas.has(c.id)} onChange={() => alternar(c.id)} />
                <span>{c.descricao}</span><span className="muted">vence {dm(c.vencimento)}</span>
                <b className="num" style={{ marginLeft: "auto" }}>{reais(c.valor)}</b>
              </label>
            ))}
          </fieldset>
        )}
        <div className="two">
          <Field label="Valor recebido (R$)"><input className="input" inputMode="decimal" value={total} placeholder={soma ? String(soma.toFixed(2)).replace(".", ",") : "0,00"} onChange={(e) => setTotal(e.target.value)} /></Field>
          <Field label="Recebido em"><input className="input" type="date" value={quando} max={hoje} onChange={(e) => setQuando(e.target.value)} /></Field>
        </div>
        <Opcoes rotulo="Como foi pago" opcoes={FORMAS} value={forma} onChange={setForma} />
        {escolhidas.length > 0 && valor > 0 && Math.abs(valor - soma) >= 0.01 && (
          <p className="small">{valor < soma ? "Com desconto" : "Com acréscimo"}: cada sessão fica com {reais(valor / escolhidas.length)}.</p>
        )}
        <p className="tiny muted">Só dá para quitar sessões já marcadas na agenda. As que forem marcadas depois viram cobranças novas.</p>
      </div>
    </Drawer>
  );
}
