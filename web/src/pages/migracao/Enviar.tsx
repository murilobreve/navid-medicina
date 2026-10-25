import { useRef, useState, type DragEvent } from "react";
import { CalendarDays, Camera, Contact, Download, FileSpreadsheet, FileText, Image as ImageIcon, Lock, Sparkles, Trash2, UploadCloud } from "lucide-react";
import { api } from "../../lib/api";
import { plural } from "../../lib/format";
import { useToast } from "../../components/ui";
import { CotaIA } from "../../components/CotaIA";
import type { MigArquivo, Migracao } from "../../lib/types";
import { ACEITA, dataCurta, preparar, subir, tamanho, tipoIcone } from "./comum";

interface Envio { chave: string; nome: string; bytes: number; progresso: number; erro?: string }

const ICONES = { planilha: FileSpreadsheet, texto: FileText, imagem: ImageIcon, agenda: CalendarDays, contatos: Contact };

/** Step 1: the files (dragged, chosen or photographed), each read by the server as soon as it arrives. */
export function Enviar({ m, limites, iaLista, garantir, setM, usarIa, setUsarIa, onLer, inicio }: {
  m: Migracao | null; limites: { arquivos: number; bytes: number; dias: number }; iaLista: { configurada: boolean; so_brasil?: boolean; restantes: number; gratis: number };
  garantir: () => Promise<Migracao>; setM: (m: Migracao) => void; usarIa: boolean; setUsarIa: (v: boolean) => void; onLer: () => void; inicio: boolean;
}) {
  const toast = useToast();
  const [envios, setEnvios] = useState<Envio[]>([]);
  const [arrastando, setArrastando] = useState(false);
  const [tirando, setTirando] = useState<number | null>(null);
  const escolher = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const fila = useRef<Promise<void>>(Promise.resolve());
  const arquivos = m?.arquivos ?? [];
  const enviando = envios.some((e) => !e.erro);
  const ia = m?.ia ?? { configurada: iaLista.configurada, so_brasil: iaLista.so_brasil, restantes: iaLista.restantes, gratis: iaLista.gratis, usada: false };
  const precisaIa = arquivos.some((a) => ["imagem", "pdf", "texto"].includes(a.tipo));
  // the AI can read whole files here only when it is on and the data may leave the country
  const leArquivos = usarIa && ia.configurada && !ia.so_brasil;
  const fora = (a: MigArquivo) => ["pdf", "texto"].includes(a.tipo) && !a.extraido && !leArquivos;
  const paraLer = arquivos.filter((a) => !fora(a)).length;

  const atualizar = (chave: string, d: Partial<Envio>) => setEnvios((xs) => xs.map((x) => (x.chave === chave ? { ...x, ...d } : x)));

  // one file at a time, in the order they came: the server reads each before the next one arrives
  const receber = (lista: FileList | File[]) => {
    const fs = Array.from(lista);
    if (!fs.length) return;
    const vagas = limites.arquivos - arquivos.length - envios.filter((e) => !e.erro).length;
    if (vagas <= 0) { toast(`Uma importação leva até ${limites.arquivos} arquivos. Importe estes e comece outra.`, true); return; }
    if (fs.length > vagas) toast(`Só cabem mais ${plural(vagas, "arquivo", "arquivos")} nesta importação.`, true);
    for (const f of fs.slice(0, vagas)) {
      const chave = `${f.name}:${f.size}:${Math.random().toString(36).slice(2, 7)}`;
      setEnvios((xs) => [...xs, { chave, nome: f.name, bytes: f.size, progresso: 0 }]);
      fila.current = fila.current.then(async () => {
        try {
          const p = await preparar(f);
          if (p.bytes > limites.bytes) throw new Error(`Passou de ${Math.round(limites.bytes / (1024 * 1024))} MB. Divida em arquivos menores.`);
          const mig = await garantir();
          const novo = await subir(mig.id, p.nome, p.dados, (x) => atualizar(chave, { progresso: x }));
          setM(novo);
          setEnvios((xs) => xs.filter((x) => x.chave !== chave));
        } catch (e) {
          atualizar(chave, { erro: (e as Error).message });
        }
      });
    }
  };

  const soltar = (e: DragEvent) => {
    e.preventDefault();
    setArrastando(false);
    receber(e.dataTransfer.files);
  };

  const tirar = async (a: MigArquivo) => {
    if (!m) return;
    setTirando(a.id);
    try { setM(await api.del<Migracao>(`/migracoes/${m.id}/arquivos/${a.id}`)); } catch (e) { toast((e as Error).message, true); } finally { setTirando(null); }
  };

  const textoIa = !ia.configurada ? "A IA não está ligada neste servidor. As planilhas com títulos claros entram do mesmo jeito."
    : ia.usada ? "Esta importação já usa um pedido de IA: pode pedir à vontade nela."
      : ia.restantes > 0 ? (ia.restantes === 1 && ia.gratis === 1 ? "Sua primeira importação com IA é grátis." : `Você tem ${plural(ia.restantes, "importação", "importações")} com IA.`)
        : "Os pedidos de IA para importação acabaram. Sem a IA, as planilhas com títulos claros entram do mesmo jeito, e você ajusta o resto à mão.";

  return (
    <div className="mig-envio">
      {inicio && (ia.configurada && !ia.usada && ia.restantes > 0 && ia.gratis > 0
        ? <p className="note brand mig-boas"><b>Sua primeira importação com IA é grátis.</b> Traga a planilha de pacientes, a agenda e o financeiro do sistema antigo. Nada entra antes de você conferir.</p>
        : <p className="note brand mig-boas"><b>Traga os dados do sistema antigo.</b> A planilha de pacientes, a agenda e o financeiro. Nada entra antes de você conferir.</p>)}
      <section className={`card mig-soltar ${arrastando ? "on" : ""}`} aria-label="Enviar arquivos"
        onDragOver={(e) => { e.preventDefault(); setArrastando(true); }} onDragLeave={() => setArrastando(false)} onDrop={soltar}>
        <UploadCloud size={30} aria-hidden />
        <h2 className="h3">Arraste os arquivos para cá</h2>
        <p className="small muted">Planilhas, exportações de outro sistema, PDFs, fotos da agenda de papel, contatos do celular e o calendário do Google ou do Outlook.</p>
        <div className="row wrap mig-botoes">
          <button type="button" className="btn primary" onClick={() => escolher.current?.click()}>Escolher arquivos</button>
          <button type="button" className="btn mig-camera" onClick={() => camera.current?.click()}><Camera size={16} />Tirar foto</button>
        </div>
        <span className="tiny muted">XLSX, CSV, ODS, HTML, XML, JSON, Word, PDF, JPG, PNG, VCF e ICS. Até {limites.arquivos} arquivos de {Math.round(limites.bytes / (1024 * 1024))} MB.</span>
        <input ref={escolher} type="file" multiple accept={ACEITA} hidden onChange={(e) => { receber(e.target.files ?? []); e.target.value = ""; }} />
        <input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { receber(e.target.files ?? []); e.target.value = ""; }} />
      </section>

      {(arquivos.length > 0 || envios.length > 0) && (
        <section className="card flush" aria-label="Arquivos enviados">
          <ul className="mig-arqs">
            {arquivos.map((a) => {
              const Ico = ICONES[tipoIcone(a.tipo)];
              const naoEntra = fora(a);
              return (
                <li key={a.id} className={naoEntra ? "fora" : ""}>
                  <span className="mig-ico" aria-hidden><Ico size={18} /></span>
                  <div className="grow col" style={{ gap: 2 }}>
                    <b className="ellipsis">{a.nome}</b>
                    <span className="tiny muted">{a.tipo_nome} · {tamanho(a.bytes)}</span>
                    <span className={`small${naoEntra ? " mig-aviso" : ""}`}>{naoEntra
                      ? (ia.configurada && !ia.so_brasil ? "Não vai entrar sem a IA: ligue a IA aqui embaixo ou tire o arquivo da lista." : "Não vai entrar: sem a IA, este tipo de arquivo não é lido. Tire da lista.")
                      : resumoArquivo(a, leArquivos)}</span>
                    {a.repetido && <span className="small mig-aviso">Esse arquivo já foi importado em {dataCurta(a.repetido.quando)}. O que já está na clínica não se repete.</span>}
                    {a.avisos.map((x) => <span key={x} className="tiny muted">{x}</span>)}
                  </div>
                  {naoEntra
                    ? <button type="button" className="btn sm" onClick={() => tirar(a)} disabled={tirando === a.id}><Trash2 size={14} aria-hidden />Tirar</button>
                    : <button type="button" className="icon-btn" onClick={() => tirar(a)} disabled={tirando === a.id} aria-label={`Tirar ${a.nome}`}><Trash2 size={16} /></button>}
                </li>
              );
            })}
            {envios.map((e) => (
              <li key={e.chave} className={e.erro ? "erro" : ""}>
                <span className="mig-ico" aria-hidden><FileText size={18} /></span>
                <div className="grow col" style={{ gap: 4 }}>
                  <b className="ellipsis">{e.nome}</b>
                  {e.erro ? <span className="small mig-erro" role="alert">{e.erro}</span> : (
                    <>
                      <span className="tiny muted">{e.progresso < 1 ? `Enviando ${Math.round(e.progresso * 100)}%` : "Lendo o arquivo"} · {tamanho(e.bytes)}</span>
                      <span className="mig-barra-prog" role="progressbar" aria-label={`Envio de ${e.nome}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(e.progresso * 100)}>
                        <i style={{ width: `${Math.max(4, e.progresso * 100)}%` }} />
                      </span>
                    </>
                  )}
                </div>
                {e.erro && <button type="button" className="icon-btn" onClick={() => setEnvios((xs) => xs.filter((x) => x.chave !== e.chave))} aria-label={`Tirar ${e.nome} da lista`}><Trash2 size={16} /></button>}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="card mig-ia">
        <label className="mig-ia-l" htmlFor="mig-usar-ia">
          <Sparkles size={18} aria-hidden />
          <span className="grow col" style={{ gap: 2 }}>
            <b>Usar IA para entender colunas confusas, fotos e PDFs</b>
            <span className="small muted">A IA vê só os títulos das colunas e algumas linhas com os nomes trocados por iniciais e os números embaralhados. Fotos, PDFs e textos soltos ela lê por inteiro, porque não dá para esconder nada numa imagem.</span>
          </span>
          <input id="mig-usar-ia" className="switch" type="checkbox" checked={usarIa && ia.configurada} disabled={!ia.configurada} onChange={(e) => setUsarIa(e.target.checked)} />
        </label>
        <p className="small">{textoIa}{ia.configurada && (ia.usada || ia.restantes > 0) ? " Planilhas com títulos claros entram sem gastar nada." : ""}</p>
        {precisaIa && ia.so_brasil && <p className="small mig-aviso">Neste servidor os dados dos pacientes não saem do Brasil, então a IA não lê fotos, PDFs nem textos soltos (iriam inteiros). Ela só olha as colunas das planilhas, mascaradas. Mande a agenda como planilha ou exportação.</p>}
        {precisaIa && !ia.so_brasil && !(usarIa && ia.configurada) && <p className="small mig-aviso">{ia.configurada
          ? "PDFs e textos soltos só entram com a IA ligada. Sem ela, uma foto pode virar foto da clínica."
          : "Sem a IA neste servidor, PDFs e textos soltos não entram: tire-os da lista. Uma foto pode virar foto da clínica."}</p>}
        <CotaIA recurso="migracao" compacto />
      </section>

      <div className="mig-rodape">
        <p className="tiny muted mig-lgpd"><Lock size={13} aria-hidden />Os arquivos ficam guardados cifrados só até a importação terminar, ou por {limites.dias} dias se ela parar no meio. Depois são apagados.</p>
        <div className="mig-modelos">
          <span className="small muted">Não tem planilha? Comece por um modelo:</span>
          <div className="row wrap" style={{ gap: 6, justifyContent: "center" }}>
            {(["pacientes", "agenda", "financeiro"] as const).map((k) => (
              <a key={k} className="btn sm" href={`/api/migracoes/modelos/${k}.csv`} download><Download size={14} aria-hidden />Modelo de {k}</a>
            ))}
          </div>
        </div>
      </div>

      <div className="mig-acoes">
        <button type="button" className="btn primary lg" disabled={!paraLer || enviando} onClick={onLer}>
          {enviando ? "Esperando o envio terminar" : paraLer ? `Ler ${plural(paraLer, "arquivo", "arquivos")}` : arquivos.length ? "Nada para ler sem a IA" : "Ler os arquivos"}
        </button>
      </div>
    </div>
  );
}

function resumoArquivo(a: MigArquivo, comIa: boolean): string {
  if (a.tipo === "imagem") return a.extraido ? "Foto lida pela IA." : comIa ? "Foto: a IA lê no próximo passo." : "Foto: sem a IA, pode virar foto da clínica.";
  if (a.tipo === "pdf") return a.extraido ? "PDF lido pela IA." : comIa ? `PDF${a.paginas ? ` de ${plural(a.paginas, "página", "páginas")}` : ""}: a IA lê no próximo passo.` : "PDF: só entra com a IA.";
  if (a.tipo === "texto") return a.extraido ? "Texto organizado pela IA." : comIa ? "Texto solto: a IA organiza no próximo passo." : "Texto solto: só entra com a IA.";
  const linhas = a.tabelas.reduce((s, t) => s + t.linhas, 0);
  if (a.tipo === "vcf") return `${plural(linhas, "contato", "contatos")}.`;
  if (a.tipo === "ics") return `${plural(linhas, "evento", "eventos")} no calendário.`;
  // sheets of a workbook are "abas"; a zip, a page or a Word file holds "tabelas"
  const partes = ["xlsx", "ods"].includes(a.tipo) ? "abas" : "tabelas";
  return a.tabelas.length > 1 ? `${a.tabelas.length} ${partes}, ${plural(linhas, "linha", "linhas")}.` : `${plural(linhas, "linha", "linhas")}.`;
}
