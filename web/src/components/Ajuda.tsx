import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";

/** A small circled "?" beside a field's label: a tap opens a short explanation in plain words, with where to find the
 *  number, and it stays open to be read (unlike the ⓘ of ui.Hint, which is a passing bubble). Closes on Esc, on the X,
 *  on a tap outside it and on a resize. The bubble lives in the page's body, so a tap inside it never lands in the
 *  field's <label>, and it scrolls with the page. */
export function Ajuda({ titulo, children, onde }: { titulo: string; children: ReactNode; onde?: ReactNode }) {
  const [aberta, setAberta] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const botao = useRef<HTMLButtonElement>(null);
  const caixa = useRef<HTMLDivElement>(null);
  const id = useId();
  const fechar = (devolver = false) => { setAberta(false); if (devolver) botao.current?.focus(); };
  const posicionar = () => {
    const b = botao.current, c = caixa.current;
    if (!b) return;
    const r = b.getBoundingClientRect();
    const largura = c?.offsetWidth ?? Math.min(320, innerWidth - 24);
    const left = Math.min(Math.max(12, r.left + r.width / 2 - largura / 2), innerWidth - largura - 12);
    setPos({ left: left + scrollX, top: r.bottom + 8 + scrollY });
  };
  useLayoutEffect(() => { if (aberta) posicionar(); }, [aberta]);  // eslint-disable-line react-hooks/exhaustive-deps
  // near the bottom of a phone the bubble would open under the fold (and the tab bar): bring it into view
  useEffect(() => { if (aberta && pos) caixa.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }); }, [aberta, pos]);
  useEffect(() => {
    if (!aberta) return;
    const fora = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!caixa.current?.contains(t) && !botao.current?.contains(t)) fechar();
    };
    const tecla = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); fechar(true); } };
    const redimensionou = () => fechar();
    document.addEventListener("pointerdown", fora, true);
    document.addEventListener("keydown", tecla, true);
    window.addEventListener("resize", redimensionou);
    return () => {
      document.removeEventListener("pointerdown", fora, true);
      document.removeEventListener("keydown", tecla, true);
      window.removeEventListener("resize", redimensionou);
    };
  }, [aberta]);
  return (
    <>
      <button ref={botao} type="button" className="ajuda-b" aria-label="O que é isto?" aria-expanded={aberta} aria-controls={aberta ? id : undefined}
        onClick={(e) => { e.preventDefault(); e.stopPropagation(); setAberta((a) => !a); }}>?</button>
      {aberta && createPortal(
        <div ref={caixa} id={id} className="ajuda-caixa" role="dialog" aria-label={titulo}
          style={pos ? { left: pos.left, top: pos.top } : { visibility: "hidden" }}>
          <div className="ajuda-cab">
            <b>{titulo}</b>
            <button type="button" className="ajuda-x" aria-label="Fechar" onClick={() => fechar(true)}><X size={14} /></button>
          </div>
          <div className="ajuda-txt">{children}</div>
          {onde && <div className="ajuda-onde"><span>Onde encontrar</span>{onde}</div>}
        </div>,
        document.body,
      )}
    </>
  );
}
