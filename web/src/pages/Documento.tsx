/** A document on the consultório's letterhead (app/documentos.py): the title in the middle, the numbered items as
 *  headings, the place and date and the signatures with the CRP. Printed by the browser (or saved as PDF there), or
 *  downloaded in Word. */
import { useState } from "react";
import { FileDown, Printer } from "lucide-react";
import { ErrorBox, Loading, useData, useToast } from "../components/ui";
import { baixarWord, FolhaContratoView } from "../components/Contrato";
import type { FolhaDocumento } from "../lib/types";
import "../contrato.css";
import "../documentos.css";

export default function Documento({ id, voltar }: { id: number; voltar: () => void }) {
  const toast = useToast();
  const { data: f, error, reload } = useData<FolhaDocumento>(`/documentos/${id}/folha`);
  const [baixando, setBaixando] = useState(false);
  if (error) return <ErrorBox msg={error} retry={reload} />;
  if (!f) return <Loading />;
  const word = async () => {
    setBaixando(true);
    try { await baixarWord({ caminho: `/documentos/${id}/folha` }); } catch (e) { toast((e as Error).message, true); } finally { setBaixando(false); }
  };
  return (
    <>
      <div className="row wrap no-print" style={{ justifyContent: "space-between", gap: 8 }}>
        <button type="button" className="btn ghost" onClick={voltar}>Voltar</button>
        <div className="row wrap" style={{ gap: 8 }}>
          <button type="button" className="btn" disabled={baixando} onClick={word}><FileDown size={16} aria-hidden />{baixando ? "Gerando..." : "Baixar em Word"}</button>
          <button type="button" className="btn primary" onClick={() => window.print()}><Printer size={16} aria-hidden />Imprimir ou salvar em PDF</button>
        </div>
      </div>
      <div className="doc-papel"><FolhaContratoView f={f} /></div>
    </>
  );
}
