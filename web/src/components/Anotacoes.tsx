/** Anotações do teste (app/anotacoes.py): no Navid montado para alguém testar no próprio computador
 *  (ferramentas/pacote_teste.py), um botão em toda tela para escrever o que a pessoa mudaria. Cada anotação leva a tela e
 *  quem estava usando, e fica em dados/anotacoes-do-teste.txt, que a pessoa manda de volta. Só existe nesse pacote
 *  (VITE_ANOTACOES=1, main.tsx). */
import { useEffect, useRef, useState } from "react";
import { Download, NotebookPen, Trash2, X } from "lucide-react";
import { api, baixar } from "../lib/api";
import type { AuthState } from "../lib/types";
import "../anotacoes.css";

interface Anotacao { id: number; quando: string; tela: string; titulo: string; quem: string; texto: string }

const nomeDaTela = () => document.title.split(" | ")[0].trim();
const quando = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)} ${iso.slice(11, 16)}`;

export default function Anotacoes() {
  const [aberto, setAberto] = useState(false);
  const [texto, setTexto] = useState("");
  const [lista, setLista] = useState<Anotacao[]>([]);
  const [verLista, setVerLista] = useState(false);
  const [aviso, setAviso] = useState<{ msg: string; erro: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [tela, setTela] = useState("");
  const caixa = useRef<HTMLTextAreaElement>(null);
  const lancador = useRef<HTMLButtonElement>(null);

  const carregar = () => api.get<{ anotacoes: Anotacao[] }>("/anotacoes").then((r) => setLista(r.anotacoes)).catch(() => { /* fora do pacote */ });
  useEffect(() => { carregar(); }, []);
  useEffect(() => {
    if (!aberto) return;
    setTela(nomeDaTela());
    caixa.current?.focus();
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") fechar(); };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [aberto]);

  const fechar = () => { setAberto(false); setAviso(null); lancador.current?.focus(); };

  const salvar = async () => {
    if (!texto.trim() || busy) return;
    setBusy(true);
    setAviso(null);
    try {
      // quem estava usando: a clínica, alguém da equipe ou o RH da empresa, para saber de que olhos veio a sugestão
      const st = await api.get<AuthState>("/auth/estado").catch(() => null);
      const u = st?.user;
      const r = await api.post<{ total: number }>("/anotacoes", {
        texto, tela: location.pathname + location.search, titulo: nomeDaTela(),
        nome: u?.nome ?? "", papel: u?.papel ?? "", funcao: u?.equipe?.funcao_nome ?? "",
      });
      setTexto("");
      setAviso({ msg: `Anotado. ${r.total === 1 ? "É a primeira anotação" : `São ${r.total} anotações`} até agora.`, erro: false });
      carregar();
      caixa.current?.focus();  // pronta para a próxima
    } catch (e) {
      setAviso({ msg: e instanceof Error ? e.message : "Não deu para guardar. Tente de novo.", erro: true });
    } finally {
      setBusy(false);
    }
  };

  const apagar = async (a: Anotacao) => {
    if (!window.confirm("Apagar esta anotação?")) return;
    try {
      await api.del(`/anotacoes/${a.id}`);
      carregar();
    } catch (e) {
      setAviso({ msg: e instanceof Error ? e.message : "Não deu para apagar.", erro: true });
    }
  };

  const baixarTudo = () => baixar("/anotacoes/arquivo", "anotacoes-navid.txt")
    .catch((e) => setAviso({ msg: e instanceof Error ? e.message : "Não deu para baixar.", erro: true }));

  return (
    <>
      {!aberto && (
        <button ref={lancador} type="button" className="anot-lancador" onClick={() => setAberto(true)} aria-haspopup="dialog">
          <NotebookPen size={17} aria-hidden />
          <span>Anotar</span>
          {lista.length > 0 && <span className="anot-conta" aria-label={`${lista.length} anotações`}>{lista.length}</span>}
        </button>
      )}
      {aberto && (
        <div className="anot-janela" role="dialog" aria-labelledby="anot-titulo">
          <div className="anot-cabeca">
            <div>
              <h2 id="anot-titulo">O que você mudaria aqui?</h2>
              <p className="anot-tela">Tela: {tela || "esta tela"}</p>
            </div>
            <button type="button" className="anot-fechar" onClick={fechar} aria-label="Fechar"><X size={18} aria-hidden /></button>
          </div>
          <textarea ref={caixa} className="input anot-texto" rows={5} value={texto} maxLength={4000}
            placeholder="Escreva do seu jeito: o que ficou confuso, o que faltou, o que você faria diferente."
            onChange={(e) => setTexto(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); salvar(); } }} />
          <div className="anot-acoes">
            <button type="button" className="btn primary" onClick={salvar} disabled={busy || !texto.trim()}>{busy ? "Guardando" : "Guardar anotação"}</button>
            {lista.length > 0 && (
              <button type="button" className="btn ghost" onClick={() => setVerLista(!verLista)} aria-expanded={verLista}>
                {verLista ? "Esconder" : `Ver as ${lista.length}`}
              </button>
            )}
          </div>
          {aviso && <p className={`anot-aviso ${aviso.erro ? "erro" : ""}`} role="status">{aviso.msg}</p>}
          {verLista && lista.length > 0 && (
            <ol className="anot-lista">
              {[...lista].reverse().map((a) => (
                <li key={a.id}>
                  <div className="anot-item-cabeca">
                    <span>{quando(a.quando)} · {a.titulo || a.tela}</span>
                    <button type="button" className="anot-apagar" onClick={() => apagar(a)} aria-label="Apagar esta anotação"><Trash2 size={15} aria-hidden /></button>
                  </div>
                  <p>{a.texto}</p>
                </li>
              ))}
            </ol>
          )}
          <div className="anot-rodape">
            <button type="button" className="btn ghost" onClick={baixarTudo} disabled={!lista.length}><Download size={15} aria-hidden /> Baixar as anotações</button>
            <span>Mande o arquivo para quem te passou o Navid.</span>
          </div>
        </div>
      )}
    </>
  );
}
