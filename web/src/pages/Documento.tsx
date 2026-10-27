/** A document on the consultório's letterhead (app/documentos.py): the title in the middle, the numbered items as
 *  headings, the place and date and the signatures with the CRP. Downloaded as a PDF (made by the server, the same on
 *  every phone), printed by the browser, or downloaded in Word. The psychologist can hide it from the patient (or show it again), annul it with a reason, or
 *  issue a new version from its text: an issued text never changes, and the old copy stays kept, marked. */
import { useState } from "react";
import { Download, FileDown, Printer } from "lucide-react";
import { useAcesso, useApp } from "../App";
import { api } from "../lib/api";
import { dm, first } from "../lib/format";
import { navigate, onLink } from "../lib/router";
import { Drawer, ErrorBox, Field, Loading, useAction, useConfirmar, useData, useToast, Vazio } from "../components/ui";
import { baixarWord, FolhaContratoView } from "../components/ContratoLeitura";
import type { Documento as DocumentoEmitido, FolhaDocumento, LinkAcesso } from "../lib/types";
import "../contrato.css";
import "../documentos.css";

/** What became of a document (app/documentos.py _estado): annulled, what it replaced and what replaced it. */
type Vida = { anulado_em?: string | null; anulado_motivo?: string; substitui?: { id: number; criado_em: string } | null; substituido_por?: { id: number; criado_em: string } | null };
const dia = (s: string) => `${dm(s)}/${s.slice(0, 4)}`;

/** A window's own "Cancelar" with something typed and not saved: it asks first, as the window's X and Esc do. */
function useDescartar(sujo: boolean, onClose: () => void) {
  const confirmar = useConfirmar();
  return async () => {
    if (sujo && !(await confirmar({ titulo: "Descartar o que foi escrito?", texto: "O que você digitou nesta janela ainda não foi salvo.",
      confirmar: "Descartar", cancelar: "Continuar escrevendo", perigo: true }))) return;
    onClose();
  };
}

export default function Documento({ id, voltar }: { id: number; voltar: () => void }) {
  const toast = useToast();
  const act = useAction();
  const { user } = useApp();
  const acesso = useAcesso();
  const psi = !!user && user.papel !== "pac";
  const { data: f, error, status, reload } = useData<FolhaDocumento>(`/documentos/${id}/folha`);
  const { data: doc } = useData<DocumentoEmitido & Vida>(psi ? `/documentos/${id}` : null);
  // whether the patient has the app yet: a visible document is there now, or once the account is created
  const { data: app } = useData<LinkAcesso>(doc && acesso.pode("pacientes_editar") ? `/patients/${doc.patient_id}/convite` : null);
  const [baixando, setBaixando] = useState(false);
  const [janela, setJanela] = useState<null | "anular" | "versao">(null);
  // gone (hidden from the patient, another patient's, a wrong link): trying again would never bring it
  if (error && (status === 404 || status === 422)) return (
    <div className="card" role="alert">
      <Vazio cena="documentos" titulo="Este documento não está disponível" acao={<button type="button" className="btn" onClick={voltar}>{psi ? "Voltar" : "Voltar aos documentos"}</button>}>
        {psi ? "Confira o endereço, ou procure o documento na ficha do paciente, em Documentos." : "Ele não está mais no seu app, ou o endereço está errado."}</Vazio>
    </div>
  );
  if (error) return <ErrorBox msg={error} retry={reload} />;
  if (!f) return <Loading />;
  const word = async () => {
    setBaixando(true);
    try { await baixarWord({ caminho: `/documentos/${id}/folha` }); } catch (e) { toast((e as Error).message, true); } finally { setBaixando(false); }
  };
  const anulado = !!doc?.anulado_em;
  const nome = doc ? first(doc.paciente) : "";
  const semApp = !!app && app.estado !== "ativo";
  const mostrar = () => doc && act(() => api.patch(`/documentos/${id}`, { visivel: !doc.visivel }),
    doc.visivel ? `Documento oculto: agora só você vê.` : semApp ? `Documento visível para ${nome}. Aparece no app quando ${nome} criar o acesso.` : `Documento visível no app de ${nome}.`);
  const link = (x: { id: number }, texto: string) => <a href={`/documento/${x.id}`} onClick={onLink(`/documento/${x.id}`)}>{texto}</a>;
  return (
    <>
      <div className="row wrap no-print" style={{ justifyContent: "space-between", gap: 8 }}>
        <button type="button" className="btn ghost" onClick={voltar}>Voltar</button>
        <div className="row wrap" style={{ gap: 8 }}>
          {doc && !anulado && <>
            <button type="button" className="btn" onClick={mostrar}>{doc.visivel ? "Ocultar do paciente" : "Mostrar ao paciente"}</button>
            <button type="button" className="btn" onClick={() => setJanela("versao")}>Emitir nova versão</button>
            <button type="button" className="btn ghost" onClick={() => setJanela("anular")}>Anular</button>
          </>}
          {psi && <button type="button" className="btn" disabled={baixando} onClick={word}><FileDown size={16} aria-hidden />{baixando ? "Gerando..." : "Baixar em Word"}</button>}
          <button type="button" className="btn" onClick={() => window.print()}><Printer size={16} aria-hidden />Imprimir</button>
          <a className="btn primary" href={`/api/documentos/${id}/pdf`} download><Download size={16} aria-hidden />Baixar PDF</a>
        </div>
      </div>
      {doc && !anulado && (
        <p className="small muted no-print" style={{ margin: 0 }}>{!doc.visivel ? "Só você vê este documento." : semApp ? `Aparece no app de ${nome} quando criar o acesso.` : app ? `Este documento aparece no app de ${nome}.` : `Este documento fica visível para ${nome} no app.`}
          {doc.substitui && <> Ele substitui {link(doc.substitui, `o documento de ${dia(doc.substitui.criado_em)}`)}, que ficou anulado.</>}</p>
      )}
      <div className="doc-papel">
        {anulado && doc && (
          <p className="doc-anulado-faixa" role="status">
            <b>Documento anulado em {dia(doc.anulado_em!)}.</b> {doc.anulado_motivo}
            {doc.substituido_por && <span className="no-print"> {link(doc.substituido_por, "Abrir a versão nova")}</span>}
          </p>
        )}
        <FolhaContratoView f={f} />
      </div>
      {janela === "anular" && doc && <Anular id={id} nome={nome} onClose={() => setJanela(null)} />}
      {janela === "versao" && doc && <NovaVersao doc={doc} onClose={() => setJanela(null)} />}
    </>
  );
}

/** Annulling keeps the copy (the CFP asks for 5 years of it), marked, with the date and the reason; it leaves the app. */
function Anular({ id, nome, onClose }: { id: number; nome: string; onClose: () => void }) {
  const act = useAction();
  const [motivo, setMotivo] = useState("");
  const anular = async () => { if (await act(() => api.patch(`/documentos/${id}`, { anular: true, motivo }), "Documento anulado. A cópia fica guardada, marcada como anulada.") !== null) onClose(); };
  const cancelar = useDescartar(!!motivo.trim(), onClose);
  return (
    <Drawer centro pequeno title="Anular este documento?" onClose={onClose} sujo={!!motivo.trim()}
      footer={<><button type="button" className="btn ghost" onClick={cancelar}>Cancelar</button><button type="button" className="btn perigo" disabled={!motivo.trim()} onClick={anular}>Anular documento</button></>}>
      <p className="small" style={{ margin: 0 }}>Ele sai do app de {nome} e fica guardado com você, marcado como anulado, com a data e o motivo. Não dá para desfazer. Para corrigir um dado, prefira emitir uma nova versão.</p>
      <div className="form" style={{ marginTop: 12 }}>
        <Field label="Motivo da anulação"><textarea className="input" rows={3} maxLength={500} value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Emitido com a data errada." autoFocus /></Field>
      </div>
    </Drawer>
  );
}

/** A corrected copy: the text of the one issued, changed here and issued again. The old one stays, annulled, and each
 *  points to the other. */
function NovaVersao({ doc, onClose }: { doc: DocumentoEmitido; onClose: () => void }) {
  const act = useAction();
  const [txt, setTxt] = useState(doc.texto);
  const [ver, setVer] = useState(!!doc.visivel);
  const mudou = txt.trim() !== doc.texto.trim();
  const cancelar = useDescartar(mudou, onClose);
  const emitir = async () => {
    const r = await act(() => api.post<{ id: number }>(`/patients/${doc.patient_id}/documentos`, { tipo: doc.tipo, titulo: doc.titulo, texto: txt, visivel: ver, substitui: doc.id }),
      "Nova versão emitida. A anterior ficou guardada, anulada.");
    if (r) { onClose(); navigate(`/documento/${r.id}`, true); }
  };
  return (
    <Drawer centro title="Nova versão" sub={`${doc.titulo} de ${dia(doc.criado_em)}`} onClose={onClose} sujo={mudou}
      footer={<><button type="button" className="btn" onClick={cancelar}>Cancelar</button><button type="button" className="btn primary" disabled={!txt.trim() || !mudou} onClick={emitir}>Emitir nova versão</button></>}>
      <div className="form">
        <p className="small muted" style={{ margin: 0 }}>Corrija o texto e emita. A versão de agora fica anulada e guardada, com o aviso de que foi substituída.</p>
        <textarea className="input" rows={16} value={txt} onChange={(e) => setTxt(e.target.value)} aria-label="Texto do documento" style={{ fontSize: 14, lineHeight: 1.6 }} />
        <label className="row small" style={{ gap: 8 }}><input type="checkbox" checked={ver} onChange={(e) => setVer(e.target.checked)} />Este documento aparece no app de {first(doc.paciente)}</label>
      </div>
    </Drawer>
  );
}
