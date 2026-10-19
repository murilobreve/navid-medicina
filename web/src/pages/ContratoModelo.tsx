import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import { dm } from "../lib/format";
import { Chip, ErrorBox, Field, Loading, useAction, useData } from "../components/ui";
import { ContratoTexto, rotulosDe } from "../components/Contrato";
import type { ModeloContrato, PatientRow, PreviaContrato } from "../lib/types";
import "../contrato.css";

const GRUPOS: [string, string][] = [["consultorio", "Do consultório"], ["paciente", "Do paciente"], ["campo", "Você preenche"], ["sistema", "Automático"]];

/** Configurações, Contrato: the model that follows the CFP, the few blanks only the psychologist can fill, the
 *  preview with an example or a real patient, and how the contract is sent. */
export default function ContratoModelo() {
  const act = useAction();
  const { data: m, error, reload } = useData<ModeloContrato>("/contrato");
  const { data: pts } = useData<PatientRow[]>("/patients");
  const [texto, setTexto] = useState<string | null>(null);
  const [campos, setCampos] = useState<Record<string, string>>({});
  const [ver, setVer] = useState("adulto");
  const [previa, setPrevia] = useState<PreviaContrato | null>(null);
  const [erroPrevia, setErroPrevia] = useState("");
  const [todos, setTodos] = useState(false);
  const [auto, setAuto] = useState<boolean | null>(null);  // the switch moves at once; the server confirms
  const area = useRef<HTMLTextAreaElement>(null);
  // only when what is saved changes: another save on the screen (the switch) must not wipe what is being typed
  const salvoTexto = m?.texto, salvoCampos = JSON.stringify(m?.campos ?? null);
  useEffect(() => { if (m) { setTexto(m.texto); setCampos(m.campos); } }, [salvoTexto, salvoCampos]);  // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setAuto(null); }, [m?.auto]);
  // the preview follows what is being typed, a moment after the typing stops
  useEffect(() => {
    if (texto === null) return;
    const t = window.setTimeout(() => {
      const quem = /^\d+$/.test(ver) ? { patient_id: Number(ver) } : { exemplo: ver };
      api.post<PreviaContrato>("/contrato/previa", { texto, campos, ...quem }).then((r) => { setPrevia(r); setErroPrevia(""); }, (e: Error) => setErroPrevia(e.message));
    }, 350);
    return () => window.clearTimeout(t);
  }, [texto, campos, ver]);
  if (error) return <ErrorBox msg={error} retry={reload} />;
  if (!m || texto === null) return <Loading />;

  const mudouTexto = texto.trim() !== m.texto.trim();
  const mudouCampos = JSON.stringify(Object.fromEntries(Object.entries(campos).filter(([, v]) => v.trim()))) !== JSON.stringify(Object.fromEntries(Object.entries(m.campos).filter(([, v]) => v.trim())));
  const sujo = mudouTexto || mudouCampos;
  const salvar = () => act(() => api.put("/contrato", { texto, campos }), "Contrato salvo.");
  const faltamPsi = (previa?.faltam ?? []).filter((f) => f.grupo === "consultorio" || f.grupo === "campo");
  const inserir = (chave: string) => {
    const el = area.current;
    const v = `{${chave}}`;
    if (!el) { setTexto(texto + v); return; }
    const [a, b] = [el.selectionStart, el.selectionEnd];
    setTexto(texto.slice(0, a) + v + texto.slice(b));
    window.requestAnimationFrame(() => { el.focus(); el.setSelectionRange(a + v.length, a + v.length); });
  };
  const ativos = (pts ?? []).filter((p) => p.status === "ativo");
  const r = m.pacientes;

  return (
    <div className="grid g-wide2" style={{ alignItems: "start" }}>
      <div className="col" style={{ gap: 16, minWidth: 0 }}>
        <section className="card col" style={{ gap: 12 }}>
          <div className="card-h" style={{ marginBottom: 0 }}><h2 className="h3">Envio para os pacientes</h2></div>
          <label className="row" style={{ gap: 10, fontSize: 14, alignItems: "flex-start" }}>
            <input type="checkbox" className="switch" checked={auto ?? m.auto} onChange={async (e) => {
              const v = e.target.checked;
              setAuto(v);
              if (!await act(() => api.put("/contrato", { auto: v }), v ? "Envio automático ligado." : "Envio automático desligado.")) setAuto(null);
            }} />
            <span className="col" style={{ gap: 2 }}>
              <span>Enviar o contrato automaticamente ao cadastrar o paciente</span>
              <span className="small muted">{(auto ?? m.auto) ? "Cada paciente novo recebe o contrato junto com o cadastro, e o convite de quem já está cadastrado também leva."
                : "Desligado, você envia pela página de cada paciente, na aba Cadastro."}</span>
            </span>
          </label>
          {m.auto && m.faltam.length > 0 && <div className="note small">O envio automático espera você completar os campos abaixo.</div>}
          <p className="small">{r.ativos === 0 ? "Nenhum paciente ativo ainda." : `${r.aceitaram} de ${r.ativos} ${r.ativos === 1 ? "paciente ativo aceitou" : "pacientes ativos aceitaram"} a versão atual${r.aguardando ? `, ${r.aguardando} ${r.aguardando === 1 ? "está" : "estão"} com o contrato para aceitar` : ""}.`}</p>
          {r.faltam > 0 && (!todos ? (
            <div><button type="button" className="btn" disabled={m.faltam.length > 0 || sujo} onClick={() => setTodos(true)}>
              Enviar para todos os pacientes que ainda não aceitaram ({r.faltam})</button>
              {sujo && <span className="small muted" style={{ marginLeft: 10 }}>Salve as mudanças antes.</span>}</div>
          ) : (
            <div className="confirm">
              <span className="small">Enviar o contrato para {r.faltam === 1 ? "1 paciente" : `${r.faltam} pacientes`}? Cada um recebe uma mensagem no WhatsApp e o contrato aparece no app para aceitar.</span>
              <div className="row">
                <button type="button" className="btn sm primary" onClick={async () => {
                  const x = await act(() => api.post<{ enviados: number }>("/contrato/enviar-todos"));
                  if (x) setTodos(false);
                }}>Enviar agora</button>
                <button type="button" className="btn sm ghost" onClick={() => setTodos(false)}>Cancelar</button>
              </div>
            </div>
          ))}
        </section>

        <section className="card col" style={{ gap: 12 }}>
          <div className="card-h" style={{ marginBottom: 0 }}>
            <h2 className="h3">Para completar o contrato</h2>
            {m.faltam.length > 0 ? <Chip tone="warn">{m.faltam.length === 1 ? "Falta 1" : `Faltam ${m.faltam.length}`}</Chip> : <Chip tone="ok">Tudo preenchido</Chip>}
          </div>
          <p className="small muted">Seu nome, CRP, valores, duração, regra de cancelamento e os dados de cada paciente entram sozinhos. Só isto depende de você.</p>
          <div className="form">
            <div className="two">
              {m.pedir.map((c) => (
                <div key={c.chave} className={m.faltam.includes(c.chave) && !campos[c.chave]?.trim() ? "ct-campo-falta" : ""}>
                  <Field label={c.rotulo}>
                    <input className="input" value={campos[c.chave] ?? ""} placeholder={c.dica ? `Por exemplo, ${c.dica}` : ""}
                      onChange={(e) => setCampos({ ...campos, [c.chave]: e.target.value })} />
                  </Field>
                </div>
              ))}
            </div>
            <div><button type="button" className="btn primary" disabled={!sujo} onClick={salvar}>Salvar</button></div>
          </div>
        </section>

        <section className="card col" style={{ gap: 12 }}>
          <div className="card-h" style={{ marginBottom: 0 }}>
            <h2 className="h3">Texto do modelo</h2>
            <span className="tiny muted">Versão {m.versao}{m.atualizado_em ? `, de ${dm(m.atualizado_em)}/${m.atualizado_em.slice(0, 4)}` : ""}</span>
          </div>
          <p className="small muted">Pronto conforme o Código de Ética, as Resoluções CFP 01/2009, 06/2019 e 09/2024, o ECA e a LGPD. Ajuste o que quiser: as palavras entre chaves são preenchidas para cada paciente.</p>
          <Field label="Contrato">
            <textarea ref={area} className="input ct-editor" rows={18} value={texto} onChange={(e) => setTexto(e.target.value)} spellCheck />
          </Field>
          <details className="small">
            <summary style={{ cursor: "pointer" }}>Campos e trechos que você pode usar</summary>
            <div className="col" style={{ gap: 10, marginTop: 10 }}>
              {GRUPOS.map(([g, nome]) => (
                <div key={g} className="col" style={{ gap: 6 }}>
                  <span className="tiny muted">{nome}</span>
                  <div className="ct-vars">{m.variaveis.filter((v) => v.grupo === g).map((v) => (
                    <button key={v.chave} type="button" title={`Inserir {${v.chave}}`} onClick={() => inserir(v.chave)}>{v.rotulo}</button>
                  ))}</div>
                </div>
              ))}
              <p className="tiny muted">Trechos entre [[menor]] e [[/menor]] só aparecem para paciente menor de idade, e [[adulto]] para maior. Também valem [[online]], [[presencial]], [[convenio]] e [[particular]].</p>
            </div>
          </details>
          <div className="row wrap" style={{ gap: 8 }}>
            <button type="button" className="btn primary" disabled={!sujo} onClick={salvar}>Salvar o modelo</button>
            {texto.trim() !== m.padrao.trim() && <button type="button" className="btn" onClick={() => setTexto(m.padrao)}>Voltar ao modelo do Navid</button>}
            {sujo && <button type="button" className="btn ghost" onClick={() => { setTexto(m.texto); setCampos(m.campos); }}>Desfazer</button>}
          </div>
          {r.aceitaram > 0 && sujo && <p className="small muted">Quem já aceitou continua com a versão que aceitou. Depois de salvar, use "Enviar para todos" para mandar a versão nova.</p>}
        </section>
      </div>

      <section className="card col ct-previa" style={{ gap: 10, minWidth: 0 }} aria-labelledby="ct-previa-t">
        <div className="card-h" style={{ marginBottom: 0 }}>
          <h2 className="h3" id="ct-previa-t">Prévia</h2>
          {previa && (faltamPsi.length > 0 ? <Chip tone="warn">{faltamPsi.length === 1 ? "1 campo a preencher" : `${faltamPsi.length} campos a preencher`}</Chip> : <Chip tone="ok">Pronto para enviar</Chip>)}
        </div>
        <Field label="Ver com">
          <select className="input" value={ver} onChange={(e) => setVer(e.target.value)}>
            <option value="adulto">Paciente de exemplo, adulto</option>
            <option value="menor">Paciente de exemplo, menor de idade</option>
            {ativos.length > 0 && <optgroup label="Seus pacientes">{ativos.map((p) => <option key={p.id} value={String(p.id)}>{p.nome}</option>)}</optgroup>}
          </select>
        </Field>
        <p className="tiny muted">Sublinhado, o que o Navid preencheu sozinho. Em destaque, o que ainda falta.</p>
        {erroPrevia ? <ErrorBox msg={erroPrevia} /> : !previa ? <Loading /> : (
          <div className="ct-folha" tabIndex={0} role="region" aria-label="Prévia do contrato"><ContratoTexto pecas={previa.pecas} rotulos={rotulosDe(previa.faltam)} destacar /></div>
        )}
      </section>
    </div>
  );
}
