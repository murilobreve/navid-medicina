/** The posts the psychologist drew on the computer, opened on the phone by the QR code: save the images
 *  (or send them straight to Instagram with the phone's share sheet) and copy the caption. No login: the link
 *  is random and lasts 30 minutes. */
import { useEffect, useState } from "react";
import { Copy, Download, Share2 } from "lucide-react";
import { api } from "../lib/api";
import { FeitoCom } from "../components/Marca";
import { Vazio } from "../components/ui";

interface Info { n: number; legenda: string; consultorio: string }

export default function PostsCelular({ token }: { token: string }) {
  const [info, setInfo] = useState<Info | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState("");
  useEffect(() => { api.get<Info>(`/p/${token}`).then(setInfo, (e: Error) => setErro(e.message)); }, [token]);
  useEffect(() => { document.title = "Seus posts"; }, []);
  if (erro) return (
    <div className="auth-wrap">
      <div className="card" role="alert">
        <Vazio compacto cena="pagina-nao-encontrada" titulo={/venceu/i.test(erro) ? "Este link não vale mais" : "Não deu para abrir os posts"}>{erro}</Vazio>
      </div>
    </div>
  );
  if (!info) return <div className="auth-wrap"><p className="muted">Um instante.</p></div>;
  const urls = Array.from({ length: info.n }, (_, i) => `/api/p/${token}/${i}.png`);
  const arquivos = async () => Promise.all(urls.map(async (u, i) => new File([await (await fetch(u)).blob()], `post-${i + 1}.png`, { type: "image/png" })));
  const compartilhar = async () => {
    try {
      const files = await arquivos();
      if (navigator.canShare?.({ files })) { await navigator.share({ files, text: info.legenda }); return; }
      setAviso("Este celular não compartilha imagens direto. Toque e segure cada imagem para salvar.");
    } catch { /* closed the share sheet */ }
  };
  const copiar = async () => {
    try { await navigator.clipboard.writeText(info.legenda); setAviso("Legenda copiada. No Instagram, é só colar."); }
    catch { setAviso("Toque e segure a legenda para copiar."); }
  };
  return (
    <main className="posts-cel" id="conteudo">
      <header className="col" style={{ gap: 2 }}>
        <span className="contexto">{info.consultorio}</span>
        <h1 style={{ fontSize: 26 }}>{info.n > 1 ? `Seu carrossel, ${info.n} imagens` : "Seu post"}</h1>
        <span className="small muted">Salve as imagens na galeria e poste no Instagram, na ordem. O link vale por 30 minutos.</span>
      </header>
      <div className="row wrap">
        <button type="button" className="btn primary lg" onClick={compartilhar}><Share2 size={17} />Salvar ou compartilhar</button>
        {info.legenda && <button type="button" className="btn lg" onClick={copiar}><Copy size={16} />Copiar legenda</button>}
      </div>
      {aviso && <p className="note brand small" role="status">{aviso}</p>}
      <div className={`posts-cel-grade ${info.n === 1 ? "um" : ""}`}>
        {urls.map((u, i) => (
          <figure key={u}>
            <img src={u} alt={`Imagem ${i + 1} de ${info.n}`} />
            <a className="btn sm" href={u} download={`post-${i + 1}.png`}><Download size={14} />Imagem {i + 1}</a>
          </figure>
        ))}
      </div>
      {info.legenda && <section className="card col" style={{ gap: 6 }}><b className="small">Legenda</b><p className="small" style={{ whiteSpace: "pre-wrap", userSelect: "all" }}>{info.legenda}</p></section>}
      <div style={{ textAlign: "center" }}><FeitoCom /></div>
    </main>
  );
}
