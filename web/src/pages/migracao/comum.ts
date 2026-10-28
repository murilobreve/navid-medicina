import type { Migracao } from "../../lib/types";

/** What the file picker offers: everything the server reads (the type is decided by the bytes, not the name). */
export const ACEITA = ".csv,.tsv,.txt,.xlsx,.xlsm,.xls,.ods,.html,.htm,.xml,.json,.docx,.pdf,.jpg,.jpeg,.png,.webp,.gif,.heic,.heif,.vcf,.ics,.zip,image/*";

export const PASSOS = ["Enviar", "Ler", "Conferir", "Importar", "Pronto"] as const;

export const ORIGEM_MAPA: Record<string, string> = {
  sinonimos: "pelos títulos das colunas", ia: "pela IA", manual: "ajustado por você", fixo: "formato conhecido", texto: "texto solto",
};

/** The counts of a finished import, said the way the screens say them. */
export const CONTAGENS: [string, string, string][] = [
  ["pacientes", "paciente novo", "pacientes novos"], ["completados", "cadastro completado", "cadastros completados"], ["sessoes", "sessão", "sessões"],
  ["cobrancas", "cobrança", "cobranças"], ["pagas", "cobrança marcada como paga", "cobranças marcadas como pagas"], ["evolucoes", "evolução", "evoluções"],
  ["custos", "custo", "custos"], ["entradas", "entrada", "entradas"], ["convenios", "convênio", "convênios"],
  ["lista_espera", "pessoa na lista de espera", "pessoas na lista de espera"], ["eventos", "evento", "eventos"], ["fotos", "foto", "fotos"],
];

export function tamanho(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} MB`;
}

export function dataCurta(iso: string | null | undefined): string {
  return iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : "";
}

/** One file to the server, in JSON with base64, with the upload's progress (fetch can't report it). */
export function subir(mid: number, nome: string, dados: string, progresso: (p: number) => void): Promise<Migracao> {
  return new Promise((ok, falha) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `/api/migracoes/${mid}/arquivos`);
    xhr.setRequestHeader("Content-Type", "application/json");
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) progresso(e.loaded / e.total); };
    xhr.onload = () => {
      let j: { detail?: unknown } | null = null;
      try { j = JSON.parse(xhr.responseText); } catch { /* not JSON */ }
      if (xhr.status >= 200 && xhr.status < 300 && j) { ok(j as unknown as Migracao); return; }
      if (xhr.status === 401) window.dispatchEvent(new Event("diva:auth"));
      falha(new Error(typeof j?.detail === "string" ? j.detail : xhr.status === 413 ? "Esse arquivo é grande demais." : `Não deu para enviar (erro ${xhr.status}).`));
    };
    xhr.onerror = () => falha(new Error("O servidor não respondeu. Confira a internet e tente de novo."));
    xhr.send(JSON.stringify({ nome, dados }));
  });
}

function comoDataUrl(b: Blob): Promise<string> {
  return new Promise((ok, falha) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result));
    r.onerror = () => falha(new Error("Não deu para abrir esse arquivo no seu aparelho."));
    r.readAsDataURL(b);
  });
}

/** A picture goes smaller before leaving (a phone photo has many MB) and HEIC becomes JPG where the browser can open
 *  it; where it can't, the HEIC goes as it is and the server turns it into a JPEG (app/imagem.py). Anything else goes
 *  as it is. */
export async function preparar(f: File): Promise<{ nome: string; dados: string; bytes: number }> {
  const heic = /\.(heic|heif)$/i.test(f.name) || /heic|heif/i.test(f.type);
  const imagem = heic || /^image\/(jpeg|png|webp)$/.test(f.type);
  if (imagem && (heic || f.size > 1_400_000)) {
    try {
      const bmp = await createImageBitmap(f);
      const k = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
      const c = document.createElement("canvas");
      c.width = Math.round(bmp.width * k);
      c.height = Math.round(bmp.height * k);
      c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
      const blob = await new Promise<Blob | null>((r) => c.toBlob(r, "image/jpeg", 0.85));
      if (blob) return { nome: f.name.replace(/\.(heic|heif|png|webp|jpe?g)$/i, "") + ".jpg", dados: await comoDataUrl(blob), bytes: blob.size };
    } catch { /* this browser doesn't open it: it goes as it came */ }
  }
  return { nome: f.name, dados: await comoDataUrl(f), bytes: f.size };
}

/** Which illustration-free icon a file gets in the list. */
export function tipoIcone(tipo: string): "planilha" | "texto" | "imagem" | "agenda" | "contatos" {
  if (tipo === "imagem") return "imagem";
  if (tipo === "ics") return "agenda";
  if (tipo === "vcf") return "contatos";
  if (["pdf", "docx", "texto"].includes(tipo)) return "texto";
  return "planilha";
}
