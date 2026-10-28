/** Sending a file the way chat apps do: "Tirar foto" opens the camera at once (only where pictures are accepted, and
 *  only on a touch screen: on a computer it would just open the same file picker), "Escolher arquivo" opens the
 *  gallery or the files with the place's own list of kinds. */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Camera, Paperclip } from "lucide-react";

const TOQUE = "(pointer: coarse)";

/** A phone or a tablet: the screen is touched, so a camera button makes sense. */
export function useToque(): boolean {
  const [toque, setToque] = useState(() => !!window.matchMedia?.(TOQUE).matches);
  useEffect(() => {
    const m = window.matchMedia?.(TOQUE);
    if (!m) return;
    const mudou = () => setToque(m.matches);
    m.addEventListener("change", mudou);
    return () => m.removeEventListener("change", mudou);
  }, []);
  return toque;
}

/** Whether a list of kinds (an input's accept) takes pictures. */
export const aceitaFoto = (accept: string) => /image\/|\.(jpe?g|png|webp|heic|heif)\b/i.test(accept);

/** The hidden camera input and the function that opens it, for places that draw their own buttons. */
export function useCamera(aoEscolher: (arquivos: File[]) => void): [() => void, ReactNode] {
  const ref = useRef<HTMLInputElement>(null);
  const el = <input ref={ref} type="file" accept="image/*" capture="environment" hidden
    onChange={(e) => { const f = Array.from(e.target.files ?? []); e.target.value = ""; if (f.length) aoEscolher(f); }} />;
  return [() => ref.current?.click(), el];
}

export function EnviarArquivo({ aoEscolher, accept, multiplos, desativado, rotulo = "Escolher arquivo", icone, classe = "btn sm", primario, foto, ordemFotoPrimeiro, rotuloAria }: {
  aoEscolher: (arquivos: File[]) => void; accept: string; multiplos?: boolean; desativado?: boolean; rotulo?: ReactNode; icone?: ReactNode;
  classe?: string; primario?: boolean; foto?: boolean; ordemFotoPrimeiro?: boolean; rotuloAria?: string;
}) {
  const toque = useToque();
  const arquivo = useRef<HTMLInputElement>(null);
  const [abrirCamera, camera] = useCamera(aoEscolher);
  const comFoto = (foto ?? aceitaFoto(accept)) && toque;
  const btFoto = comFoto && (
    <button key="foto" type="button" className={classe} disabled={desativado} onClick={abrirCamera}><Camera size={15} aria-hidden />Tirar foto</button>
  );
  const btArquivo = (
    <button key="arquivo" type="button" className={`${classe}${primario ? " primary" : ""}`} disabled={desativado} aria-label={rotuloAria}
      onClick={() => arquivo.current?.click()}>{icone ?? <Paperclip size={15} aria-hidden />}{rotulo}</button>
  );
  return (
    <span className="enviar-arquivo">
      {ordemFotoPrimeiro ? <>{btFoto}{btArquivo}</> : <>{btArquivo}{btFoto}</>}
      <input ref={arquivo} type="file" accept={accept} multiple={multiplos} hidden
        onChange={(e) => { const f = Array.from(e.target.files ?? []); e.target.value = ""; if (f.length) aoEscolher(f); }} />
      {comFoto && camera}
    </span>
  );
}
