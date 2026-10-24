import { useEffect, useId, useRef, useState, type ClipboardEvent, type DragEvent } from "react";
import { Eye, EyeOff } from "lucide-react";

const barrar = (e: ClipboardEvent | DragEvent) => e.preventDefault();

/** A password field with the eye button that shows what was typed (on a phone a missed key is easy). Copying and
 *  cutting are off, so the password never sits on the clipboard; `semColar` also turns pasting off (the repeat field:
 *  typing it again is the check). The eye button sits outside the label, so the field's name stays just `label`.
 *  `invalido`: the browser holds the form back with this message, as it does with an empty required field. */
export function CampoSenha({ label, hint, value, set, autoComplete = "new-password", autoFocus, minLength, semColar, erro, invalido }: {
  label: string; hint?: string; value: string; set: (v: string) => void; autoComplete?: "new-password" | "current-password";
  autoFocus?: boolean; minLength?: number; semColar?: boolean; erro?: boolean; invalido?: string;
}) {
  const id = useId();
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => { ref.current?.setCustomValidity(invalido ?? ""); }, [invalido]);
  const [ver, setVer] = useState(false);
  const [colou, setColou] = useState(false);
  const aviso = colou ? "Digite a senha de novo, sem colar: é assim que a gente confere." : hint;
  return (
    <div className="field">
      <label htmlFor={id} className="rotulo">{label}</label>
      <div className="senha">
        <input ref={ref} id={id} className={`input ${erro ? "erro" : ""}`} type={ver ? "text" : "password"} required minLength={minLength} value={value}
          onChange={(e) => { set(e.target.value); setColou(false); }} autoComplete={autoComplete} autoFocus={autoFocus}
          autoCapitalize="none" autoCorrect="off" spellCheck={false} aria-describedby={aviso ? `${id}-dica` : undefined}
          onCopy={barrar} onCut={barrar} onDragStart={barrar}
          onPaste={semColar ? (e) => { e.preventDefault(); setColou(true); } : undefined} onDrop={semColar ? barrar : undefined} />
        <button type="button" className="icon-btn senha-olho" onClick={() => setVer(!ver)} aria-pressed={ver} aria-controls={id}
          aria-label={ver ? "Esconder a senha" : "Mostrar a senha"} title={ver ? "Esconder a senha" : "Mostrar a senha"}>
          {ver ? <EyeOff size={18} aria-hidden /> : <Eye size={18} aria-hidden />}
        </button>
      </div>
      {aviso && <span id={`${id}-dica`} className="hint" role={colou ? "alert" : undefined}>{aviso}</span>}
    </div>
  );
}

/** At least 8 characters, typed the same way twice. */
export const senhaPronta = (senha: string, repetir: string, minimo = 8) => senha.length >= minimo && senha === repetir;

/** Creating a password: the field, and the same password typed again. Until both match, the form doesn't send. */
export function SenhaNova({ senha, repetir, setSenha, setRepetir, label = "Crie uma senha", hint = "Pelo menos 8 caracteres.", autoFocus, minimo = 8 }: {
  senha: string; repetir: string; setSenha: (v: string) => void; setRepetir: (v: string) => void; label?: string; hint?: string;
  autoFocus?: boolean; minimo?: number;
}) {
  const diferente = !!repetir && repetir !== senha && (repetir.length >= senha.length || !senha.startsWith(repetir));
  return (
    <>
      <CampoSenha label={label} hint={hint} value={senha} set={setSenha} minLength={minimo} autoFocus={autoFocus} />
      <CampoSenha label="Repita a senha" value={repetir} set={setRepetir} semColar erro={diferente}
        invalido={repetir && repetir !== senha ? "As duas senhas não são iguais." : undefined}
        hint={diferente ? "As duas senhas ainda não são iguais." : repetir && repetir === senha && senha.length >= minimo ? "As duas são iguais." : undefined} />
    </>
  );
}
