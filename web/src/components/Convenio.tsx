/** A health plan registered right where it is needed (a patient's sign-up, a new entry), without leaving the form:
 *  the name, what it pays per session and in how many days. The rest is in Financeiro, Cobrança. */
import { useState } from "react";
import { api } from "../lib/api";
import { changed, useToast } from "./ui";
import "../pages/financeiro/financeiro.css";

import { numero } from "../pages/financeiro/comum";

export function ConvenioRapido({ onCriado, onCancelar }: { onCriado: (id: number, nome: string) => void; onCancelar?: () => void }) {
  const toast = useToast();
  const [nome, setNome] = useState("");
  const [valor, setValor] = useState("");
  const [prazo, setPrazo] = useState("30");
  const [salvando, setSalvando] = useState(false);
  const v = valor.trim() ? numero(valor) : 0;
  const ok = nome.trim() && !Number.isNaN(v) && v >= 0 && Number(prazo) >= 0 && Number(prazo) <= 180;
  const salvar = async () => {
    setSalvando(true);
    try {
      const r = await api.post<{ id: number; nome: string }>("/convenios", { nome, valor_sessao: v, prazo_dias: Number(prazo) });
      toast(`Convênio ${r.nome} cadastrado.`);
      changed();
      onCriado(r.id, r.nome);
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setSalvando(false);
    }
  };
  return (
    <fieldset className="convenio-rapido">
      <legend>Cadastrar convênio</legend>
      <label className="field"><span>Nome do convênio</span><input className="input" value={nome} maxLength={80} onChange={(e) => setNome(e.target.value)} /></label>
      <div className="convenio-rapido-dois">
        <label className="field"><span>Paga por sessão (R$)</span><input className="input" inputMode="decimal" value={valor} placeholder="0,00" onChange={(e) => setValor(e.target.value)} /></label>
        <label className="field"><span>Paga em quantos dias</span><input className="input" inputMode="numeric" value={prazo} onChange={(e) => setPrazo(e.target.value.replace(/\D/g, "").slice(0, 3))} /></label>
      </div>
      <div className="row wrap" style={{ gap: 8 }}>
        <button type="button" className="btn sm primary" disabled={!ok || salvando} onClick={salvar}>{salvando ? "Salvando" : "Salvar convênio"}</button>
        {onCancelar && <button type="button" className="btn sm ghost" onClick={onCancelar}>Cancelar</button>}
      </div>
    </fieldset>
  );
}
