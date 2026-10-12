/** A document on the consultório's letterhead, ready to print or save as PDF (the browser's own print). */
import { Printer } from "lucide-react";
import { MESES_LONGOS } from "../lib/format";
import { ErrorBox, Loading, useData } from "../components/ui";
import { Retrato } from "../components/Marca";
import type { Documento as DocT } from "../lib/types";

export default function Documento({ id, voltar }: { id: number; voltar: () => void }) {
  const { data: d, error, reload } = useData<DocT>(`/documentos/${id}`);
  if (error) return <ErrorBox msg={error} retry={reload} />;
  if (!d) return <Loading />;
  const s = d.assinatura, m = d.marca;
  const data = new Date(d.criado_em);
  const dataTxt = `${s.cidade ? `${s.cidade}, ` : ""}${data.getDate()} de ${MESES_LONGOS[data.getMonth()]} de ${data.getFullYear()}`;
  return (
    <>
      <div className="row wrap no-print" style={{ justifyContent: "space-between" }}>
        <button type="button" className="btn ghost" onClick={voltar}>Voltar</button>
        <button type="button" className="btn primary" onClick={() => window.print()}><Printer size={16} />Imprimir ou salvar em PDF</button>
      </div>
      <article className="folha" aria-label={d.titulo}>
        <header className="folha-topo">
          <Retrato m={m} size={52} />
          <div className="col" style={{ gap: 0 }}>
            <b>{m.nome_consultorio}</b>
            <span className="small muted">{m.nome_consultorio === s.nome ? (s.titulo_prof || "Psicologia") : `${s.titulo_prof ? `${s.titulo_prof} ` : ""}${s.nome}`}{s.crp ? `, CRP ${s.crp}` : ""}</span>
          </div>
        </header>
        <h1>{d.titulo}</h1>
        <div className="folha-texto">{d.texto}</div>
        <p className="folha-data">{dataTxt}.</p>
        <div className="folha-assina">
          <span className="linha" aria-hidden />
          <b>{s.nome || "Assinatura"}</b>
          <span>{s.titulo_prof || "Psicólogo(a)"}{s.crp ? `, CRP ${s.crp}` : ""}</span>
        </div>
        <footer className="folha-rodape">
          {[s.email, s.telefone, s.cidade].filter(Boolean).join("   ")}
        </footer>
      </article>
    </>
  );
}
