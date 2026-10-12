import { useEffect, useRef } from "react";

/** A video element showing a live stream (this camera, or the other person). */
export function Tela({ stream, muted, rotulo, className }: { stream: MediaStream | null; muted?: boolean; rotulo: string; className?: string }) {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const v = ref.current;
    if (v && v.srcObject !== stream) v.srcObject = stream;
  }, [stream]);
  return <video ref={ref} className={className} autoPlay playsInline muted={muted} aria-label={rotulo} />;
}
