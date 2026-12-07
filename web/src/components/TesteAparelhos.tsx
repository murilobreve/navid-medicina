/** The camera and microphone check outside a session (the home's first steps): loaded only when asked, so the first
 *  screen does not carry the call's code. */
import { ConfigAparelhos } from "./Chamada";
import { useMidia } from "../lib/chamada";

export default function TesteAparelhos({ onClose }: { onClose: () => void }) {
  const midia = useMidia(false);
  return <ConfigAparelhos midia={midia} onClose={() => { midia.desligar(); onClose(); }} />;
}
