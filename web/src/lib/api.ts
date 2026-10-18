/** The server's API. Every call answers JSON; an error carries the server's message in Portuguese. */
export class ApiError extends Error {}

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
  // the free month ended meanwhile: the app asks again who is here and shows the plan screen
  if (res.status === 402) window.dispatchEvent(new Event("diva:auth"));
  if (!res.ok) {
    let msg = `Erro ${res.status}`;
    try {
      const j = await res.json();
      if (typeof j.detail === "string") msg = j.detail;
      else if (Array.isArray(j.detail)) msg = "Confira os campos: algum ficou vazio ou num formato que não deu para ler.";
    } catch { /* not JSON */ }
    throw new ApiError(msg);
  }
  return res.json() as Promise<T>;
}

export const api = {
  get: <T>(p: string) => call<T>("GET", p),
  post: <T>(p: string, b: unknown = {}) => call<T>("POST", p, b),
  put: <T>(p: string, b: unknown) => call<T>("PUT", p, b),
  patch: <T>(p: string, b: unknown) => call<T>("PATCH", p, b),
  del: <T>(p: string) => call<T>("DELETE", p),
};
