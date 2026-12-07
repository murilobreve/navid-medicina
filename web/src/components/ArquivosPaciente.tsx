/** Every file attached to this patient's records, in one place in the Prontuário tab: the photographed pages, the
 *  tablet's PDFs, and the children's drawings and paintings kept the same way. Each shows a small picture, its date and
 *  the record it belongs to, opens, downloads, and leads to its record. The list comes with the patient's records
 *  (p.notas), so it follows their access: whoever does not see the records sees no files. "Adicionar arquivo" keeps
 *  a file in a new loose record of today, finished with the file as its content (app/manuscrito.py). */
import { useState } from "react";
import { Download, ExternalLink, FileText, Image as ImageIcon } from "lucide-react";
import { api } from "../lib/api";
import { dmy } from "../lib/format";
import { preparar, tamanho } from "../pages/migracao/comum";
import type { AnexoNota, Note, Patient } from "../lib/types";
import { ACEITA_NOTA, notasComArquivo } from "./AnexosNota";
import { EnviarArquivo } from "./EnviarArquivo";
import { changed, ErrorBox, useToast } from "./ui";

const MAX_ARQUIVO = 10 * 1024 * 1024;
export const DICA_ARQUIVOS = "Desenhos, pinturas e anotações à mão também podem ficar guardados aqui.";

type Item = { a: AnexoNota; n: Note };

const rotuloTipo = (a: AnexoNota) => a.tipo === "imagem" ? "Foto" : a.tipo === "pdf" ? "PDF" : a.tipo === "documento" ? "Word" : "Texto";

/** The record a file belongs to, in words: its session, or a loose record, and its date. */
function doRegistro(n: Note, p: Patient): string {
  const s = n.appointment_id ? p.sessoes.find((x) => x.id === n.appointment_id) : undefined;
  return `${s ? "Sessão" : "Registro avulso"} de ${dmy(s?.inicio ?? n.data)}${n.rascunho ? " (rascunho)" : ""}`;
}

/** Scrolls to the record in the list of evolutions above and lights it up for a moment. */
export function irAoRegistro(n: Note) {
  const el = document.getElementById(n.appointment_id ? `evo-s${n.appointment_id}` : `evo-n${n.id}`) ?? document.getElementById(`evo-n${n.id}`);
  if (!el) return;
  el.scrollIntoView({ behavior: "smooth", block: "center" });
  el.classList.add("evo-destaque");
  window.setTimeout(() => el.classList.remove("evo-destaque"), 2000);
}

export function ArquivosPaciente({ p }: { p: Patient }) {
  const toast = useToast();
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState("");
  const itens: Item[] = p.notas.flatMap((n) => (n.anexos ?? []).map((a) => ({ a, n })))
    .sort((x, y) => (y.n.data + y.a.criado_em).localeCompare(x.n.data + x.a.criado_em));

  /** The files chosen go into one new loose record of today, which is kept with the files as its content. */
  const adicionar = async (arquivos: File[]) => {
    setErro("");
    setEnviando(true);
    let nota: { id: number; criada_em: string } | null = null;
    let chegou = 0;
    try {
      nota = await api.post<{ id: number; criada_em: string }>(`/patients/${p.id}/notes`, { texto: "", rascunho: true, avulsa: true });
      for (const f of arquivos) {
        const a = await preparar(f);
        if (a.bytes > MAX_ARQUIVO) throw new Error(`“${f.name}” passou de 10 MB. Envie um arquivo menor (num PDF, só as páginas que importam).`);
        await api.post(`/notes/${nota.id}/anexos`, { nome: a.nome, dados: a.dados });
        notasComArquivo.add(nota.id);
        chegou++;
      }
    } catch (e) {
      setErro((e as Error).message);
    }
    try {
      if (nota && chegou) {
        await api.patch(`/notes/${nota.id}`, { texto: "", finalizar: true, rascunho: true, patient_id: p.id, criada_em: nota.criada_em });
        toast(chegou > 1 ? "Os arquivos ficaram guardados num registro avulso de hoje." : "O arquivo ficou guardado num registro avulso de hoje.");
      } else if (nota) {
        await api.del(`/notes/${nota.id}?patient_id=${p.id}&criada_em=${encodeURIComponent(nota.criada_em)}`);
      }
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setEnviando(false);
      changed();
    }
  };

  return (
    <section className="card" aria-labelledby="arquivos-paciente">
      <div className="row wrap" style={{ justifyContent: "space-between", gap: 10, marginBottom: 12 }}>
        <div className="col" style={{ gap: 2, minWidth: 0, flex: "1 1 260px" }}>
          <h2 className="h3" id="arquivos-paciente">Arquivos</h2>
          <span className="small muted">{itens.length ? `${itens.length} ${itens.length > 1 ? "arquivos" : "arquivo"} nos registros do prontuário. ` : ""}{DICA_ARQUIVOS}</span>
        </div>
        <EnviarArquivo accept={ACEITA_NOTA} multiplos desativado={enviando} aoEscolher={adicionar} rotulo={enviando ? "Enviando..." : "Adicionar arquivo"} />
      </div>
      {erro && <ErrorBox msg={erro} />}
      {itens.length === 0 ? (
        <p className="small muted" style={{ margin: 0 }}>Nenhum arquivo ainda. Os arquivos anexados a uma evolução ou a um registro avulso aparecem aqui; "Adicionar arquivo" guarda um num registro avulso de hoje.</p>
      ) : (
        <ul className="pac-arqs" aria-label="Arquivos dos registros">
          {itens.map(({ a, n }) => {
            const ve = a.tipo === "imagem" && a.mime !== "image/heic";
            const Ico = a.tipo === "imagem" ? ImageIcon : FileText;
            return (
              <li key={a.id} className="pac-arq">
                <a className="pac-arq-mini" href={a.url} target="_blank" rel="noreferrer" aria-label={`Abrir ${a.nome}`}>
                  {ve ? <img src={a.url} alt="" loading="lazy" /> : <Ico size={28} aria-hidden />}
                </a>
                <div className="pac-arq-txt">
                  <a href={a.url} target="_blank" rel="noreferrer" className="ellipsis" title={a.nome}>{a.nome}</a>
                  <span className="tiny muted">{rotuloTipo(a)} · {tamanho(a.bytes)}</span>
                  <button type="button" className="linkbtn pac-arq-reg" onClick={() => irAoRegistro(n)}>{doRegistro(n, p)}</button>
                </div>
                <div className="pac-arq-acoes">
                  <a className="icon-btn" href={a.url} target="_blank" rel="noreferrer" aria-label={`Ver ${a.nome}`} title="Ver"><ExternalLink size={15} /></a>
                  <a className="icon-btn" href={`${a.url}?baixar=1`} download={a.nome} aria-label={`Baixar ${a.nome}`} title="Baixar"><Download size={15} /></a>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
