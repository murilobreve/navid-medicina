/** What keeps a broken screen from becoming a blank page. After a new version goes up, the old version's pieces of
 *  code are gone from the server: opening a screen not loaded yet fails, and the page reloads once to get the new
 *  version. Any other error shows a card with the way back instead of nothing. */
import { Component, type ReactNode } from "react";

const MARCA = "navid:recarregou";

/** Reloads the page once a minute at most (a version that really doesn't load must not loop). */
export function recarregarUmaVez(): boolean {
  try {
    const antes = Number(sessionStorage.getItem(MARCA) || 0);
    if (Date.now() - antes < 60000) return false;
    sessionStorage.setItem(MARCA, String(Date.now()));
  } catch { /* no storage: reload anyway, the minute guard is a nicety */ }
  location.reload();
  return true;
}

const versaoNova = (e: unknown) => /dynamically imported module|Importing a module script failed|Failed to fetch|Loading chunk|error loading dynamically/i
  .test(String((e as Error)?.message ?? e));

export class Falha extends Component<{ children: ReactNode }, { erro: unknown }> {
  state = { erro: null as unknown };

  static getDerivedStateFromError(erro: unknown) {
    return { erro };
  }

  componentDidCatch(erro: unknown) {
    if (versaoNova(erro)) recarregarUmaVez();
  }

  render() {
    if (!this.state.erro) return this.props.children;
    return (
      <div className="auth-wrap">
        <div className="card col" role="alert" style={{ width: "min(520px, 100%)", gap: 12 }}>
          <b style={{ fontSize: 20 }}>Esta tela não abriu</b>
          <p className="muted" style={{ margin: 0 }}>{versaoNova(this.state.erro)
            ? "O Navid acabou de ganhar uma versão nova. Recarregue a página para abrir a versão de agora."
            : "Algo deu errado ao montar esta tela. Recarregue a página; se continuar, volte ao início."}</p>
          <div className="row wrap" style={{ gap: 8 }}>
            <button type="button" className="btn primary" onClick={() => location.reload()}>Recarregar</button>
            <a className="btn" href="/">Voltar ao início</a>
          </div>
        </div>
      </div>
    );
  }
}
