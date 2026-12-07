/** The files of an evolution or a loose record (app/manuscrito.py), under its editor: a photographed page, a tablet's
 *  PDF, a Word, a text. Right after a file arrives, two choices: keep only the file (the default: the file is the
 *  record, no AI) or turn it into text with the AI, which reads every file of the record and brings a draft to the
 *  editor. Nothing is saved by the AI: with text already in the editor, the psychologist chooses to replace or append. */
import { useEffect, useRef, useState } from "react";
import { Download, FileText, Image as ImageIcon, Sparkles, X } from "lucide-react";
import { api } from "../lib/api";
import { preparar, tamanho } from "../pages/migracao/comum";
import type { AnexoNota } from "../lib/types";
import { CotaIA, useCotaIA } from "./CotaIA";
import { EnviarArquivo, useToque } from "./EnviarArquivo";
import { ErrorBox, useConfirmar, useToast } from "./ui";

export const ACEITA_NOTA = "image/*,.heic,.heif,application/pdf,.pdf,.docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document,.txt,text/plain";
const MAX_ARQUIVO = 10 * 1024 * 1024;
export const DICA_ARQUIVO = "Prefere escrever à mão ou em outro dispositivo? Você pode subir o arquivo aqui depois.";

/** The records that got a file on this screen: an empty draft with a file is never thrown away for being empty. */
export const notasComArquivo = new Set<number>();

/** A file of a record, as the list shows it: a small picture or an icon, its name, and opening or downloading it. */
export function ArquivoDaNota({ a, onTirar }: { a: AnexoNota; onTirar?: () => void }) {
  const Ico = a.tipo === "imagem" ? ImageIcon : FileText;
  const ve = a.tipo === "imagem" && a.mime !== "image/heic";
  return (
    <li className="nota-arq">
      <a className="nota-arq-mini" href={a.url} target="_blank" rel="noreferrer" aria-label={`Abrir ${a.nome}`}>
        {ve ? <img src={a.url} alt="" loading="lazy" /> : <Ico size={18} aria-hidden />}
      </a>
      <span className="nota-arq-txt">
        <a href={a.url} target="_blank" rel="noreferrer" className="ellipsis">{a.nome}</a>
        <small className="muted">{a.tipo === "imagem" ? "Foto" : a.tipo === "pdf" ? `PDF${a.paginas ? `, ${a.paginas} ${a.paginas > 1 ? "páginas" : "página"}` : ""}` : a.tipo === "documento" ? "Word" : "Texto"} · {tamanho(a.bytes)}</small>
      </span>
      <a className="icon-btn" href={`${a.url}?baixar=1`} download={a.nome} aria-label={`Baixar ${a.nome}`} title="Baixar"><Download size={15} /></a>
      {onTirar && <button type="button" className="icon-btn" onClick={onTirar} aria-label={`Tirar ${a.nome}`} title="Tirar do registro"><X size={15} /></button>}
    </li>
  );
}

/** The files of a finished record, read only, with "Transformar em texto" to open its editor and read them. */
export function ArquivosDaNota({ anexos, onTransformar }: { anexos: AnexoNota[]; onTransformar?: () => void }) {
  if (!anexos.length) return null;
  return (
    <div className="nota-arqs-ver">
      <ul className="nota-arqs" aria-label="Arquivos do registro">{anexos.map((a) => <ArquivoDaNota key={a.id} a={a} />)}</ul>
      {onTransformar && <button type="button" className="btn sm ghost" onClick={onTransformar}><Sparkles size={14} aria-hidden />Transformar em texto</button>}
    </div>
  );
}

type Lido = { texto: string; avisos: string[] };

export function AnexosNota({ inicial, garantirNota, ia, texto, aoTexto, final, lerAoAbrir, onMudou }: {
  inicial: AnexoNota[]; garantirNota: () => Promise<number | null>; ia?: { ligada: boolean; motivo: string | null };
  texto: string; aoTexto: (t: string) => void; final: boolean; lerAoAbrir?: boolean; onMudou?: (anexos: AnexoNota[]) => void;
}) {
  const toast = useToast();
  const confirmar = useConfirmar();
  const cota = useCotaIA("manuscrito");
  const toque = useToque();
  const [anexos, setAnexosEstado] = useState<AnexoNota[]>(inicial);
  const [enviando, setEnviando] = useState(0);
  const [escolha, setEscolha] = useState(false);  // a file just arrived: keep it only, or turn it into text
  const [lendo, setLendo] = useState(false);
  const [lido, setLido] = useState<Lido | null>(null);
  const [avisos, setAvisos] = useState<string[]>([]);
  const [erro, setErro] = useState("");
  const nota = useRef<number | null>(null);
  const setAnexos = (xs: AnexoNota[]) => { setAnexosEstado(xs); onMudou?.(xs); };
  const iaLigada = !!ia?.ligada;
  const semPedidos = !!cota && cota.restantes <= 0;

  const enviar = async (arquivos: File[]) => {
    setErro(""); setLido(null); setAvisos([]);
    setEnviando(arquivos.length);
    let chegou = false;
    try {
      for (const f of arquivos) {
        try {
          const a = await preparar(f);  // a phone's photo goes smaller; an iPhone's HEIC becomes a JPEG here or on the server
          if (a.bytes > MAX_ARQUIVO) throw new Error(`“${f.name}” passou de 10 MB. Envie um arquivo menor (num PDF, só as páginas da anotação).`);
          const id = nota.current ?? (nota.current = await garantirNota());
          if (id === null) throw new Error("O registro ainda não foi criado. Tente de novo.");
          const r = await api.post<{ anexos: AnexoNota[] }>(`/notes/${id}/anexos`, { nome: a.nome, dados: a.dados });
          notasComArquivo.add(id);
          setAnexos(r.anexos);
          chegou = true;
        } catch (e) {
          setErro((e as Error).message);
          break;
        } finally {
          setEnviando((n) => Math.max(0, n - 1));
        }
      }
    } finally {
      setEnviando(0);
      if (chegou) setEscolha(true);
    }
  };

  const tirar = async (a: AnexoNota) => {
    if (!(await confirmar(final
      ? { titulo: `Tirar “${a.nome}” do registro?`, texto: "O registro já foi salvo: o arquivo sai da lista e fica guardado no histórico.", confirmar: "Tirar", cancelar: "Manter" }
      : { titulo: `Tirar “${a.nome}”?`, texto: "O arquivo sai deste rascunho.", confirmar: "Tirar", cancelar: "Manter", perigo: true }))) return;
    try {
      const id = nota.current ?? (nota.current = await garantirNota());
      const r = await api.del<{ anexos: AnexoNota[] }>(`/notes/${id}/anexos/${a.id}`);
      setAnexos(r.anexos);
      if (!r.anexos.length) { setEscolha(false); setLido(null); }
    } catch (e) { toast((e as Error).message, true); }
  };

  const ler = async () => {
    setEscolha(false); setErro(""); setLido(null); setAvisos([]);
    setLendo(true);
    try {
      const id = nota.current ?? (nota.current = await garantirNota());
      const r = await api.post<Lido>(`/notes/${id}/ia`, {});
      setAvisos(r.avisos);
      if (!texto.trim()) { aoTexto(r.texto); toast("O texto das suas anotações entrou no editor. Revise antes de salvar."); }
      else setLido(r);  // the editor has words already: the psychologist chooses
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setLendo(false);
    }
  };
  // "Transformar em texto" from a finished record: its editor opens and reads at once
  const lerJa = useRef(!!lerAoAbrir);
  useEffect(() => { if (lerJa.current && anexos.length && iaLigada) { lerJa.current = false; void ler(); } });  // eslint-disable-line react-hooks/exhaustive-deps

  const juntar = (modo: "trocar" | "somar") => {
    if (!lido) return;
    aoTexto(modo === "trocar" ? lido.texto : `${texto.trimEnd()}\n\n${lido.texto}`);
    setLido(null);
    toast(modo === "trocar" ? "O texto foi trocado pelo das suas anotações. Revise antes de salvar." : "O texto das suas anotações entrou no fim. Revise antes de salvar.");
  };

  return (
    <div className="nota-arqs-box">
      <div className="nota-arqs-cab">
        <span className="small muted">{DICA_ARQUIVO}</span>
        <EnviarArquivo accept={ACEITA_NOTA} multiplos ordemFotoPrimeiro desativado={enviando > 0 || lendo} aoEscolher={enviar}
          rotulo={enviando ? "Enviando..." : anexos.length ? "Anexar mais" : toque ? "Escolher arquivo" : "Anexar foto ou arquivo"} />
      </div>
      {anexos.length > 0 && (
        <ul className="nota-arqs" aria-label="Arquivos do registro">
          {anexos.map((a) => <ArquivoDaNota key={a.id} a={a} onTirar={lendo ? undefined : () => tirar(a)} />)}
        </ul>
      )}
      {escolha && anexos.length > 0 && !lendo && (
        <div className="nota-arqs-escolha" role="group" aria-label="O que fazer com o arquivo">
          <span className="small">O que fazer com {anexos.length > 1 ? "os arquivos" : "o arquivo"}?</span>
          <div className="row wrap" style={{ gap: 6 }}>
            <button type="button" className="btn sm primary" onClick={() => { setEscolha(false); toast(anexos.length > 1 ? "Os arquivos ficam no registro." : "O arquivo fica no registro."); }}>Manter só o arquivo</button>
            <button type="button" className="btn sm" disabled={!iaLigada || semPedidos} onClick={ler}><Sparkles size={14} aria-hidden />Transformar em texto com IA</button>
          </div>
          <span className="tiny muted">{!iaLigada ? ia?.motivo ?? "A IA não está disponível agora."
            : "Mantendo só o arquivo, ele vale como o registro, mesmo com o texto vazio. A IA lê os arquivos, organiza o que está escrito e você revisa antes de salvar."}</span>
        </div>
      )}
      {!escolha && anexos.length > 0 && !lendo && !lido && iaLigada && (
        <div className="row wrap" style={{ gap: 8, alignItems: "center" }}>
          <button type="button" className="btn sm ghost" disabled={semPedidos} onClick={ler}><Sparkles size={14} aria-hidden />Transformar em texto com IA</button>
          <CotaIA recurso="manuscrito" compacto />
        </div>
      )}
      {lendo && <p className="small muted nota-arqs-lendo" aria-live="polite"><Sparkles size={14} aria-hidden />Lendo suas anotações... Pode levar até um minuto.</p>}
      {erro && <ErrorBox msg={erro} />}
      {lido && (
        <div className="note brand col nota-arqs-lido" style={{ gap: 8 }} aria-live="polite">
          <b className="small">A IA organizou suas anotações. O editor já tem texto: o que fazer?</b>
          <p className="small nota-arqs-previa">{lido.texto}</p>
          <div className="row wrap" style={{ gap: 6 }}>
            <button type="button" className="btn sm primary" onClick={() => juntar("somar")}>Acrescentar ao fim</button>
            <button type="button" className="btn sm" onClick={() => juntar("trocar")}>Substituir o texto</button>
            <button type="button" className="btn sm ghost" onClick={() => setLido(null)}>Descartar</button>
          </div>
        </div>
      )}
      {avisos.length > 0 && !lendo && <ul className="tiny nota-arqs-avisos">{avisos.map((a) => <li key={a}>{a}</li>)}</ul>}
    </div>
  );
}
