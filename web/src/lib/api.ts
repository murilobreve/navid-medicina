/** The server's API. Every call answers JSON; an error carries the server's message in Portuguese.
 *  `cota`: the AI feature with no requests left (a 402 from app/ia.py), to offer the purchase (components/CotaIA). */
export class ApiError extends Error {
  status?: number;
  cota?: string;
}

const IA = /\/(ia|extrair)(\/[a-z]+)?$/;

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError("O servidor não respondeu. Veja se a janela do rodar-local continua aberta.");
  }
  if (res.status === 401 && !path.startsWith("/auth/")) window.dispatchEvent(new Event("diva:auth"));
  if (!res.ok) {
    const erro = new ApiError(`Erro ${res.status}`);
    erro.status = res.status;
    try {
      const j = await res.json();
      if (typeof j.detail === "string") erro.message = j.detail;
      else if (Array.isArray(j.detail)) erro.message = "Confira os campos: algum ficou vazio ou num formato que não deu para ler.";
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

export const api = {
  get: <T>(p: string) => call<T>("GET", p),
  post: <T>(p: string, b: unknown = {}) => call<T>("POST", p, b),
  put: <T>(p: string, b: unknown) => call<T>("PUT", p, b),
  patch: <T>(p: string, b: unknown) => call<T>("PATCH", p, b),
  del: <T>(p: string, b?: unknown) => call<T>("DELETE", p, b),
};
