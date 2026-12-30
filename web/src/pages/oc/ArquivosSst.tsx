/** The files of an SST document: the PDF already signed by who is responsible, or any copy to keep with it. In a document
 *  that exists a file goes up at once; in one still being registered it waits in the line and goes up with it.
 *  (app/sst_arquivos.py) */
import { useState } from "react";
import { Download, FileSignature, FileText, Trash2 } from "lucide-react";
import { api } from "../../lib/api";
import { dataBr, lerArquivo, type ArquivoSst } from "../../lib/oc";
import { Chip, Field, useAction, useConfirmar, useToast } from "../../components/ui";
import { EnviarArquivo } from "../../components/EnviarArquivo";
import "./sst.css";

export const ACEITA_SST = ".pdf,.docx,.xlsx,.ods,.jpg,.jpeg,.png,.webp";
const MAX_MB = 15;
export interface ArquivoAEnviar { arquivo: File; assinado: boolean; por: string; em: string }

export const tamanho = (b: number) => (b >= 1048576 ? `${(b / 1048576).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
const naTela = (a: ArquivoSst) => a.mime === "application/pdf" || a.mime.startsWith("image/");
/** The address that opens a file in the browser, or downloads what the browser does not show (Word, Excel). */
export const enderecoArquivo = (base: string, a: ArquivoSst, baixar = false) => `/api${base}/${a.id}${baixar || !naTela(a) ? "?baixar=1" : ""}`;

/** "3 páginas · 1,2 MB · assinado por Carla em 02/05/2026" */
export function detalheArquivo(a: ArquivoSst): string {
  return [a.paginas ? `${a.paginas} ${a.paginas === 1 ? "página" : "páginas"}` : "", tamanho(a.bytes),
    a.assinado && (a.assinado_por || a.assinado_em) ? `assinado${a.assinado_por ? ` por ${a.assinado_por}` : ""}${a.assinado_em ? ` em ${dataBr(a.assinado_em)}` : ""}` : "",
  ].filter(Boolean).join(" · ");
}

export async function enviarFila(did: number, fila: ArquivoAEnviar[]): Promise<void> {
  for (const x of fila) {
    const f = await lerArquivo(x.arquivo);
    // not marked: the server looks for a digital signature in the file by itself
    await api.post(`/oc/sst/documentos/${did}/arquivos`, { ...f, ...(x.assinado ? { assinado: true, assinado_por: x.por.trim(), assinado_em: x.em || null } : {}) });
  }
}

/** The picked files, each with its signature, before they go up. */
export function FilaArquivos({ fila, setFila, responsavel, hoje }: { fila: ArquivoAEnviar[]; setFila: (f: ArquivoAEnviar[]) => void; responsavel: string; hoje: string }) {
  const toast = useToast();
  const muda = (i: number, m: Partial<ArquivoAEnviar>) => setFila(fila.map((x, j) => (j === i ? { ...x, ...m } : x)));
  const escolher = (fs: File[]) => {
    const grandes = fs.filter((f) => f.size > MAX_MB * 1048576);
    if (grandes.length) toast(`${grandes.map((f) => f.name).join(", ")}: passa de ${MAX_MB} MB. Salve o PDF em tamanho reduzido e tente de novo.`, true);
    setFila([...fila, ...fs.filter((f) => f.size <= MAX_MB * 1048576).map((arquivo) => ({ arquivo, assinado: false, por: responsavel, em: "" }))]);
  };
  return (
    <>
      {fila.map((x, i) => (
        <div key={`${x.arquivo.name}${i}`} className="sst-envio">
          <div className="sst-envio-h">
            <span className="col"><b className="small">{x.arquivo.name}</b><span className="tiny muted">{tamanho(x.arquivo.size)}</span></span>
            <button type="button" className="btn sm ghost" aria-label={`Tirar ${x.arquivo.name}`} onClick={() => setFila(fila.filter((_, j) => j !== i))}>Tirar</button>
          </div>
          <label className="sst-check small"><input type="checkbox" checked={x.assinado} onChange={(e) => muda(i, { assinado: e.target.checked })} />Já está com a assinatura de quem é responsável</label>
          {x.assinado && (
            <div className="two">
              <Field label="Assinado por"><input className="input" maxLength={160} value={x.por} onChange={(e) => muda(i, { por: e.target.value })} /></Field>
              <Field label="Assinado em"><input className="input" type="date" max={hoje} value={x.em} onChange={(e) => muda(i, { em: e.target.value })} /></Field>
            </div>
          )}
        </div>
      ))}
      <EnviarArquivo aoEscolher={escolher} accept={ACEITA_SST} multiplos rotulo={fila.length ? "Escolher mais um" : "Escolher arquivo"} />
      <span className="tiny muted">PDF, Word, Excel ou foto, até {MAX_MB} MB cada.</span>
    </>
  );
}

/** The files already kept. `base`: where they are read from (the clinic's address or the portal's). */
export function ListaArquivos({ arquivos, base, apagar }: { arquivos: ArquivoSst[]; base: string; apagar?: (a: ArquivoSst) => void }) {
  return (
    <ul className="sst-arquivos">
      {arquivos.map((a) => (
        <li key={a.id}>
          {a.assinado ? <FileSignature size={18} aria-hidden /> : <FileText size={18} aria-hidden />}
          <span className="col">
            <a className="small" href={enderecoArquivo(base, a)} target="_blank" rel="noopener">{a.nome}</a>
            <span className="tiny muted">{detalheArquivo(a)}</span>
            {a.assinado && <span><Chip tone="ok">{a.assinatura_digital ? "Assinatura digital" : "Assinado"}</Chip></span>}
          </span>
          <span className="sst-arquivos-a">
            <a className="icon-btn" href={enderecoArquivo(base, a, true)} aria-label={`Baixar ${a.nome}`} title="Baixar"><Download size={16} /></a>
            {apagar && <button type="button" className="icon-btn" aria-label={`Apagar ${a.nome}`} title="Apagar" onClick={() => apagar(a)}><Trash2 size={16} /></button>}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** The files of a document that exists: the list, and sending more. */
export function ArquivosDocumento({ did, arquivos, edita, responsavel, hoje, setPendente }: {
  did: number; arquivos: ArquivoSst[]; edita: boolean; responsavel: string; hoje: string; setPendente?: (n: number) => void;
}) {
  const act = useAction();
  const confirmar = useConfirmar();
  const [fila, setFilaLocal] = useState<ArquivoAEnviar[]>([]);
  const [enviando, setEnviando] = useState(false);
  const setFila = (f: ArquivoAEnviar[]) => { setFilaLocal(f); setPendente?.(f.length); };
  const enviar = async () => {
    setEnviando(true);
    // one by one, so a refused file stays in the line and the ones already sent do not go twice
    let resto = fila;
    for (const x of fila) {
      if (await act(() => enviarFila(did, [x]), undefined, ["/oc/"]) === null) break;
      resto = resto.filter((y) => y !== x);
      setFila(resto);
    }
    setEnviando(false);
  };
  const apagar = async (a: ArquivoSst) => {
    if (await confirmar({ titulo: `Apagar ${a.nome}?`, confirmar: "Apagar", cancelar: "Manter o arquivo", perigo: true, texto: "O arquivo sai do documento e do portal da empresa. Não dá para desfazer." })) {
      void act(() => api.del(`/oc/sst/documentos/${did}/arquivos/${a.id}`), "Arquivo apagado.", ["/oc/"]);
    }
  };
  return (
    <>
      {arquivos.length > 0 && <ListaArquivos arquivos={arquivos} base={`/oc/sst/documentos/${did}/arquivos`} apagar={edita ? (a) => void apagar(a) : undefined} />}
      {arquivos.length === 0 && !edita && <p className="small muted">Nenhum arquivo guardado.</p>}
      {edita && <FilaArquivos fila={fila} setFila={setFila} responsavel={responsavel} hoje={hoje} />}
      {fila.length > 0 && (
        <button type="button" className="btn primary" disabled={enviando} onClick={() => void enviar()}>{enviando ? "Enviando..." : fila.length === 1 ? "Enviar o arquivo" : `Enviar os ${fila.length} arquivos`}</button>
      )}
    </>
  );
}
