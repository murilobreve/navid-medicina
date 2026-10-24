import { useEffect, useRef, type RefObject } from "react";

/** A video element showing a live stream (this camera, or the other person). `alto`: the speaker the sound goes to
 *  (where the browser lets a page choose it). `onSemSom`: the browser held the sound back until a tap (phones do). */
export function Tela({ stream, muted, rotulo, className, alto, onSemSom, elRef }: {
  stream: MediaStream | null; muted?: boolean; rotulo: string; className?: string; alto?: string; onSemSom?: () => void;
  elRef?: RefObject<HTMLVideoElement | null>;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  const semSom = useRef(onSemSom);
  semSom.current = onSemSom;
  useEffect(() => {
    const v = ref.current;
    if (elRef) elRef.current = v;
    if (!v || v.srcObject === stream) return;
    v.srcObject = stream;
    if (stream) v.play().catch((e: DOMException) => { if (e?.name === "NotAllowedError") semSom.current?.(); });
  }, [stream, elRef]);
  useEffect(() => {
    const v = ref.current as (HTMLVideoElement & { setSinkId?: (id: string) => Promise<void> }) | null;
    if (v?.setSinkId && alto) v.setSinkId(alto).catch(() => { /* the speaker was unplugged: the default one plays */ });
  }, [alto]);
  return <video ref={ref} className={className} autoPlay playsInline muted={muted} aria-label={rotulo} />;
}
