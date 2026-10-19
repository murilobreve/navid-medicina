import { useEffect, useRef, useState } from "react";
import { UploadCloud } from "lucide-react";
import { api } from "../lib/api";
import { dm } from "../lib/format";
import { Chip, ErrorBox, Field, Loading, useAction, useData } from "../components/ui";
import { CamposParaInserir, ContratoTexto, ExportarContrato, rotulosDe } from "../components/Contrato";
import { EditorContrato, type EditorContratoApi } from "../components/EditorContrato";
import { CotaIA, useCotaIA } from "../components/CotaIA";
import { preparar } from "./migracao/comum";
import type { ContratoImportado, ModeloContrato, PatientRow, PreviaContrato } from "../lib/types";
import "../contrato.css";

const ACEITA = ".jpg,.jpeg,.png,.webp,.heic,.docx,.pdf,.txt,image/jpeg,image/png,image/webp,application/pdf,text/plain,application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const MAX_ARQUIVO = 10 * 1024 * 1024;

/** Configurações, Contrato: the model that follows the CFP, the few blanks only the psychologist can fill, the
 *  preview with an example or a real patient, and how the contract is sent. The text is edited without codes
 *  (components/EditorContrato), or brought from the psychologist's own contract (app/contrato_ia.py). */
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
  const [importando, setImportando] = useState(false);
  const [importado, setImportado] = useState<ContratoImportado | null>(null);
  const [erroImport, setErroImport] = useState("");
  const editor = useRef<EditorContratoApi>(null);
  const arquivo = useRef<HTMLInputElement>(null);
  const cota = useCotaIA("contrato");
  // only when what is saved changes: another save on the screen (the switch) must not wipe what is being typed
  const salvoTexto = m?.texto, salvoCampos = JSON.stringify(m?.campos ?? null);
  useEffect(() => { if (m) { setTexto(m.texto); setCampos(m.campos); setImportado(null); } }, [salvoTexto, salvoCampos]);  // eslint-disable-line react-hooks/exhaustive-deps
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
  const ativos = (pts ?? []).filter((p) => p.status === "ativo");
  const r = m.pacientes;
  const semPedidos = !!cota && cota.restantes <= 0;

  const importar = async (f: File) => {
    setErroImport("");
    setImportando(true);
    try {
      const a = await preparar(f);
      if (a.bytes > MAX_ARQUIVO) throw new Error("O arquivo passou de 10 MB. Envie um arquivo menor ou só as páginas do contrato.");
      const x = await api.post<ContratoImportado>("/contrato/ia/importar", { nome: a.nome, dados: a.dados });
      setTexto(x.texto);
      setImportado(x);
    } catch (e) {
      setErroImport((e as Error).message);
    } finally {
      setImportando(false);
      if (arquivo.current) arquivo.current.value = "";
    }
  };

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
          <p className="small muted">Pronto conforme o Código de Ética, as Resoluções CFP 01/2009, 06/2019 e 09/2024, o ECA e a LGPD. Clique no texto para mudar o que quiser. Os campos destacados são preenchidos para cada paciente, e os trechos com moldura só aparecem quando valem.</p>

          <div className="ct-importar">
            <div className="col" style={{ gap: 4, minWidth: 0 }}>
              <b className="small">Já tem um contrato seu?</b>
              <span className="small muted">Envie uma foto, o arquivo do Word, um PDF ou um texto. A IA mantém as suas cláusulas e troca os dados do paciente pelos campos. Nada é salvo antes de você revisar.</span>
              {m.ia && <CotaIA recurso="contrato" />}
            </div>
            <input ref={arquivo} type="file" accept={ACEITA} hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) importar(f); }} />
            <button type="button" className="btn" disabled={!m.ia || importando || semPedidos} onClick={() => arquivo.current?.click()}>
              <UploadCloud size={16} aria-hidden />{importando ? "Lendo o seu contrato..." : "Importar o meu modelo"}</button>
            {!m.ia && <span className="tiny muted">A IA ainda não foi ligada neste servidor. Você pode colar o texto do seu contrato no editor.</span>}
          </div>
          {importando && <p className="small muted" aria-live="polite">Lendo o seu contrato. Pode levar até um minuto.</p>}
          {erroImport && <ErrorBox msg={erroImport} />}
          {importado && texto === importado.texto && (
            <div className="note brand col" style={{ gap: 6 }} aria-live="polite">
              <b>Seu contrato entrou no editor. Revise e salve.</b>
              <span>Confira os dados que viraram campos e os trechos com moldura. Até salvar, o modelo de antes continua valendo.</span>
              {importado.avisos.length > 0 && <>
                <span>Pontos para conferir:</span>
                <ul className="ct-avisos">{importado.avisos.map((a, i) => <li key={i}>{a}</li>)}</ul>
              </>}
            </div>
          )}

          <div className="field">
            <span>Contrato</span>
            <EditorContrato ref={editor} valor={texto} onChange={setTexto} campos={m.rotulos} blocos={m.blocos} />
          </div>
          <CamposParaInserir variaveis={m.variaveis} blocos={m.blocos} editor={editor} aberto />
          <div className="row wrap" style={{ gap: 8 }}>
            <button type="button" className="btn primary" disabled={!sujo} onClick={salvar}>Salvar o modelo</button>
            {texto.trim() !== m.padrao.trim() && <button type="button" className="btn" onClick={() => { setTexto(m.padrao); setImportado(null); }}>Voltar ao modelo do Navid</button>}
            {sujo && <button type="button" className="btn ghost" onClick={() => { setTexto(m.texto); setCampos(m.campos); setImportado(null); }}>Desfazer</button>}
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
        <ExportarContrato sm fonte={() => ({ caminho: "/contrato/folha", corpo: { texto, campos, ...(/^\d+$/.test(ver) ? { patient_id: Number(ver) } : { exemplo: ver }) } })} />
        <p className="tiny muted">Sublinhado, o que o Navid preencheu sozinho. Em destaque, o que ainda falta.</p>
        {erroPrevia ? <ErrorBox msg={erroPrevia} /> : !previa ? <Loading /> : (
          <div className="ct-folha" tabIndex={0} role="region" aria-label="Prévia do contrato"><ContratoTexto pecas={previa.pecas} rotulos={rotulosDe(previa.faltam)} destacar /></div>
        )}
      </section>
    </div>
  );
}
