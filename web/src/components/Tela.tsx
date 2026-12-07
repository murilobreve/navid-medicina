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

/** The other person's sound, apart from their picture: a video element whose camera sends no frames (off, busy, none)
 *  never starts, and its sound would wait with it. `alto`: the speaker it goes to; `onSemSom`: held back until a tap. */
export function Som({ stream, alto, onSemSom, elRef }: { stream: MediaStream | null; alto?: string; onSemSom?: () => void; elRef?: RefObject<HTMLAudioElement | null> }) {
  const ref = useRef<HTMLAudioElement>(null);
  const semSom = useRef(onSemSom);
  semSom.current = onSemSom;
  useEffect(() => {
    const a = ref.current;
    if (elRef) elRef.current = a;
    if (!a || a.srcObject === stream) return;
    a.srcObject = stream;
    if (stream) a.play().catch((e: DOMException) => { if (e?.name === "NotAllowedError") semSom.current?.(); });
  }, [stream, elRef]);
  useEffect(() => {
    const a = ref.current as (HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> }) | null;
    if (a?.setSinkId && alto) a.setSinkId(alto).catch(() => { /* the speaker was unplugged: the default one plays */ });
  }, [alto]);
  return <audio ref={ref} autoPlay />;
}
