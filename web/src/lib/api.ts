/** The server's API. Every call answers JSON; an error carries the server's message in Portuguese.
 *  `cota`: the AI feature with no requests left (a 402 from app/ia.py), to offer the purchase (components/CotaIA). */
export class ApiError extends Error {
  status?: number;
  cota?: string;
}

const IA = /\/(ia|extrair)(\/[a-z]+)?$/;

// the names the server gives the fields, as the forms call them (a 422 from FastAPI names the field it could not read)
const CAMPOS: Record<string, string> = {
  nome: "Nome", email: "E-mail", telefone: "Celular", celular: "Celular", cpf: "CPF", crp: "CRP", cnpj: "CNPJ", senha: "Senha",
  valor: "Valor", inicio: "Início", fim: "Fim", data: "Data", dia: "Dia", hora: "Hora", duracao: "Duração", vencimento: "Vencimento",
  titulo: "Título", texto: "Texto", nascimento: "Data de nascimento", cep: "CEP", codigo: "Código",
};

// the framework's own sentences, in English, are not for the person using the app
const PADRAO_EN = /^(Not Found|Method Not Allowed|Bad Request|Unauthorized|Forbidden|Too Many Requests|Internal Server Error)$/;

/** Why a request failed, in words for the person using it (never only "Erro 502"). */
function motivo(status: number, detail: unknown): string {
  if (typeof detail === "string" && !PADRAO_EN.test(detail)) return detail;
  if (Array.isArray(detail) && detail.length) {
    const loc: unknown[] = Array.isArray(detail[0]?.loc) ? detail[0].loc : [];
    // a broken address (a letter where the patient's number goes): nothing on the form to fix
    if (loc[0] === "path") return "O endereço está incompleto ou não existe mais.";
    const k = loc.filter((x): x is string => typeof x === "string" && x !== "body" && x !== "query").pop();
    return k ? `Confira o campo “${CAMPOS[k] ?? k.replace(/_/g, " ")}”: ficou vazio ou num formato que não deu para ler.`
      : "Confira os campos: algum ficou vazio ou num formato que não deu para ler.";
  }
  if (status === 401) return "Sua sessão terminou. Entre de novo para continuar.";
  if (status === 403) return "Você não tem acesso a isto.";
  if (status === 404) return "Não encontramos o que você procurou.";
  if (status === 405) return "Esta página ficou desatualizada. Recarregue e tente de novo.";
  if (status === 413) return "O arquivo é grande demais para enviar.";
  if (status === 429) return "Muitas tentativas seguidas. Espere um pouco e tente de novo.";
  if (status >= 500) return "O Navid está instável agora. Tente de novo em alguns instantes.";
  return "Não deu certo desta vez. Tente de novo.";
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    window.dispatchEvent(new Event("navid:sem-rede"));  // the band at the top (components/ui SemRede)
    throw new ApiError(navigator.onLine === false
      ? "Você está sem internet. Confira a conexão e tente de novo."
      : `Sem conexão com o Navid. Confira a internet e tente de novo.${import.meta.env.DEV ? " (Veja se a janela do rodar-local continua aberta.)" : ""}`);
  }
  window.dispatchEvent(new Event("navid:com-rede"));
  if (res.status === 401 && !path.startsWith("/auth/")) window.dispatchEvent(new Event("diva:auth"));
  if (!res.ok) {
    const erro = new ApiError(motivo(res.status, undefined));
    erro.status = res.status;
    try {
      const j = await res.json();
      erro.message = motivo(res.status, j.detail);
      // two different 402s: the free month ended meanwhile (the app asks again who is here and shows the plan screen),
      // or an AI feature has no requests left (components/CotaIA opens the purchase of that feature)
      if (res.status === 402 && j.plano === "bloqueado") window.dispatchEvent(new Event("diva:auth"));
      if (res.status === 402 && typeof j.cota === "string") {
        erro.cota = j.cota;
        window.dispatchEvent(new CustomEvent("navid:comprar-ia", { detail: j.cota }));
      }
    } catch { /* not JSON */ }
    throw erro;
  }
  // a request that may have spent an AI request (/site/ia/secao, /artigos/3/ia, .../extrair): the counts on the screen
  // catch up (components/CotaIA), also where the screen keeps its state instead of announcing a save
  if (method === "POST" && IA.test(path.split("?")[0])) window.dispatchEvent(new Event("navid:ia-usada"));
  return res.json() as Promise<T>;
}

/** Downloads a file the server makes (a ZIP, a document): saved under the name the server gives, or `nome`. An error
 *  carries the server's message, as call() does. */
export async function baixar(path: string, nome: string): Promise<void> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`);
  } catch {
    throw new ApiError("Sem conexão com o Navid. Confira a internet e tente de novo.");
  }
  if (!res.ok) {
    if (res.status === 401) window.dispatchEvent(new Event("diva:auth"));
    const erro = new ApiError(motivo(res.status, undefined));
    erro.status = res.status;
    try { erro.message = motivo(res.status, (await res.json()).detail); } catch { /* not JSON */ }
    throw erro;
  }
  const blob = await res.blob();
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = /filename="?([^";]+)"?/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? nome;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}

/** Sends what is on the screen and opens the sheet the server makes of it, in a new tab (the ASO before it is issued). */
export async function abrirPrevia(path: string, corpo: unknown): Promise<void> {
  const aba = window.open("", "_blank");  // inside the click, or the browser blocks it
  try {
    const r = await api.post<{ caminho: string }>(path, corpo);
    if (!aba) throw new ApiError("O navegador bloqueou a aba da prévia. Libere as janelas deste site e tente de novo.");
    aba.opener = null;
    aba.location.replace(`/api${r.caminho}`);
  } catch (e) {
    aba?.close();
    throw e;
  }
}

export const api = {
  get: <T>(p: string) => call<T>("GET", p),
  post: <T>(p: string, b: unknown = {}) => call<T>("POST", p, b),
  put: <T>(p: string, b: unknown) => call<T>("PUT", p, b),
  patch: <T>(p: string, b: unknown) => call<T>("PATCH", p, b),
  del: <T>(p: string, b?: unknown) => call<T>("DELETE", p, b),
};
