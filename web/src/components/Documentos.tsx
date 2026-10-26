/** The patient's Documentos tab: one tab for each document the CFP lists (Resolução CFP 06/2019: declaração, atestado,
 *  relatório, relatório multiprofissional, laudo, parecer) and the others (encaminhamento, comprovante, carta). Each
 *  one has how it must be written, a ready model filled with the patient's data (edited without codes, in the
 *  contract's editor), the AI's draft from what was registered of the patient (app/documentos_ia.py), the
 *  psychologist's own model, and issuing. Nothing is issued before "Emitir e abrir". */
import { useEffect, useRef, useState } from "react";
import { BookOpen, FileText, Plus, RotateCcw, Save, Sparkles, UploadCloud, X } from "lucide-react";
import { useAcesso, useApp } from "../App";
import { api } from "../lib/api";
import { dm, first, monthName } from "../lib/format";
import { guardarRascunho, lerRascunho } from "../lib/rascunho";
import { navigate, onLink } from "../lib/router";
import { Chip, ErrorBox, Field, Loading, useAction, useConfirmar, useData, Vazio } from "./ui";
import { CamposParaInserir, rotulosDe } from "./Contrato";
import { ContratoTexto } from "./ContratoLeitura";
import { EditorContrato, type EditorContratoApi } from "./EditorContrato";
import { CotaIA, useCotaIA } from "./CotaIA";
import { preparar } from "../pages/migracao/comum";
import type { CatalogoDocumentos, ContratoImportado, MaterialDocumento, ProfissionalEquipe, Patient, PreviaDocumento, RascunhoDocumento, TipoDocumento } from "../lib/types";
import "../contrato.css";
import "../documentos.css";

/** A document issued, with what became of it (app/documentos.py com_estado). */
type DocEmitido = Patient["documentos"][number] & { anulado_em?: string | null; substituido_por?: { id: number; criado_em: string } | null };

const ACEITA = ".jpg,.jpeg,.png,.webp,.heic,.docx,.pdf,.txt,image/jpeg,image/png,image/webp,application/pdf,text/plain,application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const MAX_ARQUIVO = 10 * 1024 * 1024;
const FONTES: [string, string][] = [["evolucoes", "Evoluções"], ["anamnese", "Anamnese e formulação"], ["escalas", "Questionários"], ["tarefas", "Tarefas"], ["transcricoes", "Sessões transcritas"]];
const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;

/** "4 evoluções, 1 questionário e a anamnese" */
function oQueVai(m: MaterialDocumento, fontes: string[]): string {
  const partes = [
    fontes.includes("evolucoes") && m.evolucoes ? plural(m.evolucoes, "evolução", "evoluções") : "",
    fontes.includes("escalas") && m.escalas ? plural(m.escalas, "questionário", "questionários") : "",
    fontes.includes("tarefas") && m.tarefas ? plural(m.tarefas, "tarefa", "tarefas") : "",
    fontes.includes("transcricoes") && m.transcricoes ? plural(m.transcricoes, "sessão transcrita", "sessões transcritas") : "",
    fontes.includes("anamnese") && m.anamnese ? "a anamnese e a formulação" : "",
    m.demanda ? "a demanda" : "",
  ].filter(Boolean);
  if (!partes.length) return "Ainda não há registros no período.";
  return `Vai usar ${partes.length === 1 ? partes[0] : `${partes.slice(0, -1).join(", ")} e ${partes[partes.length - 1]}`}.`;
}

export function TabDocumentos({ p }: { p: Patient }) {
  const { data: cat, error, reload } = useData<CatalogoDocumentos>("/documentos/tipos");
  if (error) return <ErrorBox msg={error} retry={reload} />;
  if (!cat) return <Loading />;
  // a member of the team without clinical access: only the declaration and the receipt, and no draft from the record
  const adm = p.acesso_clinico === false;
  return <Documentos p={p} cat={adm ? { ...cat, ia: false, tipos: cat.tipos.filter((x) => x.chave === "declaracao" || x.chave === "comprovante") } : cat} reload={reload} />;
}

type Escrito = { chave: TipoDocumento["chave"]; textos: Record<string, string>; origem: Record<string, "ia" | "importado">; visivel: Record<string, boolean>;
  campos: Record<string, string>; equipe: ProfissionalEquipe[] };
const EQUIPE_VAZIA: ProfissionalEquipe[] = [{ nome: "", profissao: "", registro: "" }];
/** Kept only when something was written: a text changed from its model, a field, a name in the team. */
const algoEscrito = (e: Escrito, cat: CatalogoDocumentos) => Object.entries(e.textos).some(([k, v]) => v.trim() !== (cat.tipos.find((x) => x.chave === k)?.modelo ?? "").trim())
  || Object.values(e.campos).some((v) => v.trim()) || e.equipe.some((m) => m.nome.trim() || m.profissao.trim() || m.registro.trim());

function Documentos({ p, cat, reload }: { p: Patient; cat: CatalogoDocumentos; reload: () => void }) {
  const act = useAction();
  const confirmar = useConfirmar();
  const { user } = useApp();
  const acesso = useAcesso();
  // what is being written in each tab stays while another one is open, and in this browser when the patient's tab
  // changes or the page closes: a report takes hours (the same draft store as the sign-up, gone on logout)
  const guardado = `documento:${user?.slug}:${user?.id}:${p.id}`;
  const [rasc, setRasc] = useState(() => lerRascunho<Escrito>(guardado));
  const [chave, setChave] = useState<TipoDocumento["chave"]>(() => (rasc && cat.tipos.some((x) => x.chave === rasc.dados.chave) ? rasc.dados.chave : "declaracao"));
  const t = cat.tipos.find((x) => x.chave === chave) ?? cat.tipos[0];
  const [textos, setTextos] = useState<Record<string, string>>(() => rasc?.dados.textos ?? {});
  const [origem, setOrigem] = useState<Record<string, "ia" | "importado">>(() => rasc?.dados.origem ?? {});
  const [antes, setAntes] = useState<Record<string, string>>({});
  const [avisos, setAvisos] = useState<Record<string, string[]>>({});
  const [visivel, setVisivel] = useState<Record<string, boolean>>(() => rasc?.dados.visivel ?? {});
  const [campos, setCampos] = useState<Record<string, string>>(() => rasc?.dados.campos ?? {});
  const [equipe, setEquipe] = useState<ProfissionalEquipe[]>(() => rasc?.dados.equipe?.length ? rasc.dados.equipe : EQUIPE_VAZIA);
  const guardar = (e: Escrito) => guardarRascunho(guardado, algoEscrito(e, cat) ? e : null);
  useEffect(() => { guardar({ chave, textos, origem, visivel, campos, equipe }); }, [chave, textos, origem, visivel, campos, equipe]);  // eslint-disable-line react-hooks/exhaustive-deps
  const recomecar = () => { setTextos({}); setOrigem({}); setVisivel({}); setCampos({}); setEquipe(EQUIPE_VAZIA); setAntes({}); setAvisos({}); setRasc(null); };
  // the whole draft, every kind of document: the button in the editor goes back to the model of just the one open
  const descartar = async () => {
    if (await confirmar({ titulo: "Descartar o rascunho?", texto: "O que foi escrito em todos os tipos de documento é apagado, e cada um volta ao modelo. Não dá para desfazer.", confirmar: "Descartar", cancelar: "Continuar escrevendo", perigo: true })) recomecar();
  };
  const emitidos: DocEmitido[] = p.documentos;  // with what became of each one (app/documentos.py com_estado)
  const pagos = p.cobrancas.filter((c) => c.status === "pago" && c.pago_em);
  const meses = [...new Set(pagos.map((c) => c.pago_em!.slice(0, 7)))].sort().reverse();
  const [mes, setMes] = useState(meses[0] ?? "");
  const [previa, setPrevia] = useState<PreviaDocumento | null>(null);
  const [erroPrevia, setErroPrevia] = useState("");
  const editor = useRef<EditorContratoApi>(null);
  const barra = useRef<HTMLDivElement>(null);
  // on a phone the kinds scroll sideways: the open one comes into view (only the bar scrolls, never the page)
  useEffect(() => {
    const el = barra.current, on = el?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (el && on && el.scrollWidth > el.clientWidth) el.scrollLeft += on.getBoundingClientRect().left - el.getBoundingClientRect().left - (el.clientWidth - on.offsetWidth) / 2;
  }, [chave]);
  const texto = textos[chave] ?? t.modelo;
  const setTexto = (v: string) => setTextos((x) => ({ ...x, [chave]: v }));
  const ver = visivel[chave] ?? t.visivel;
  const nome = first(p.nome);

  useEffect(() => {
    const id = window.setTimeout(() => {
      api.post<PreviaDocumento>(`/patients/${p.id}/documentos/previa`, { tipo: chave, texto, campos, mes, equipe })
        .then((r) => { setPrevia(r); setErroPrevia(""); }, (e: Error) => setErroPrevia(e.message));
    }, 300);
    return () => window.clearTimeout(id);
  }, [p.id, chave, texto, campos, mes, equipe]);

  const escolher = (k: TipoDocumento["chave"]) => { setChave(k); setPrevia(null); };
  const campo = (k: string, v: string) => setCampos((x) => ({ ...x, [k]: v }));
  // the fields of this kind, and anything else the text uses that the records leave blank
  const pedidos = [...t.campos, ...(previa?.faltam ?? []).filter((f) => !t.campos.some((c) => c.chave === f.chave) && !["sistema"].includes(f.grupo))
    .map((f) => ({ chave: f.chave, rotulo: f.rotulo, dica: f.dica, grupo: f.grupo }))];
  const faltaSistema = (previa?.faltam ?? []).filter((f) => f.grupo === "sistema" && !t.campos.some((c) => c.chave === f.chave));
  const faltam = previa?.faltam ?? [];
  const completar = previa?.completar ?? [];
  const pronto = !!previa && !faltam.length && !completar.length && !!texto.trim();
  const mudou = texto.trim() !== t.modelo.trim();

  const emitir = async () => {
    const r = await act(() => api.post<{ id: number }>(`/patients/${p.id}/documentos`, { tipo: chave, modelo: texto, campos, mes, equipe: t.equipe ? equipe : [], visivel: ver }),
      !ver ? "Documento emitido e guardado." : p.acesso.estado === "ativo" ? `Documento emitido. ${nome} já vê no app.` : `Documento emitido. ${nome} vê no app quando criar o acesso.`);
    if (r) {
      // kept right away, before the page changes: what was issued leaves the draft, the other kinds stay
      const resto = { ...textos }, resto2 = { ...origem };
      delete resto[chave]; delete resto2[chave];
      guardar({ chave, textos: resto, origem: resto2, visivel, campos: {}, equipe: EQUIPE_VAZIA });
      setTextos(resto); setOrigem(resto2);
      navigate(`/documento/${r.id}`);
    }
  };

  return (
    <div className="grid g-wide" style={{ alignItems: "start" }}>
      <section className="card col doc-novo" style={{ gap: 14, minWidth: 0 }} aria-labelledby="doc-novo-t">
        <h2 className="h3" id="doc-novo-t">Novo documento</h2>
        {rasc && (
          <p className="note small row wrap" role="status" style={{ gap: 8, margin: 0 }}>
            <span className="grow">Continuando o rascunho de {new Date(rasc.em).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}, guardado neste navegador.</span>
            <button type="button" className="btn sm ghost" onClick={descartar}><RotateCcw size={14} aria-hidden />Descartar o rascunho</button>
          </p>
        )}
        <div className="doc-abas" role="tablist" aria-label="Tipo de documento" ref={barra}>
          {cat.tipos.map((x) => (
            <button key={x.chave} type="button" role="tab" aria-selected={x.chave === chave} className={x.chave === chave ? "on" : ""} onClick={() => escolher(x.chave)}>
              {x.nome}{textos[x.chave] !== undefined && textos[x.chave].trim() !== x.modelo.trim() && <span className="doc-aba-ponto" aria-label="com rascunho" />}
            </button>
          ))}
        </div>

        <p className="small" style={{ margin: 0 }}>{t.instrucoes.resumo}</p>
        <ComoFazer t={t} gerais={cat.gerais} />

        {(pedidos.length > 0 || t.mes || t.equipe) && (
          <div className="form doc-campos">
            {t.mes && (meses.length === 0 ? <p className="small muted">Nenhum pagamento registrado ainda.</p> : (
              <Field label="Mês dos pagamentos">
                <select className="input" value={mes} onChange={(e) => setMes(e.target.value)}>{meses.map((m) => <option key={m} value={m}>{monthName(Number(m.slice(5)) - 1)} de {m.slice(0, 4)}</option>)}</select>
              </Field>
            ))}
            {pedidos.length > 0 && <div className="two">
              {pedidos.map((c) => {
                const grupo = "grupo" in c ? c.grupo : "campo";
                const vazio = faltam.some((f) => f.chave === c.chave);
                return (
                  <div key={c.chave} className={vazio ? "ct-campo-falta" : ""}>
                    <Field label={c.rotulo} hint={grupo === "paciente" ? `Vazio no cadastro. Preencha aqui só para este documento${acesso.pode("pacientes_editar") ? ", ou na aba Cadastro" : ""}.`
                      : grupo === "consultorio" ? (acesso.master ? "Vazio no seu perfil. Preencha aqui ou em Configurações." : "Vazio no perfil da clínica. Preencha aqui só para este documento.") : undefined}>
                      <input className="input" value={campos[c.chave] ?? ""} placeholder={c.dica ? `Por exemplo, ${c.dica}` : ""} onChange={(e) => campo(c.chave, e.target.value)} />
                    </Field>
                  </div>
                );
              })}
            </div>}
            {t.equipe && <Equipe lista={equipe} set={setEquipe} />}
          </div>
        )}
        {faltaSistema.length > 0 && <p className="small muted">Sem dado no Navid para: {faltaSistema.map((f) => f.rotulo.toLowerCase()).join(", ")}. Escreva no texto ou tire o campo.</p>}

        {t.ia && <GerarComIA p={p} t={t} cat={cat} campos={campos} proprio={origem[chave] !== "ia" ? texto : ""}
          onRascunho={(r) => { setAntes((x) => ({ ...x, [chave]: texto })); setTexto(r.texto); setOrigem((x) => ({ ...x, [chave]: "ia" })); setAvisos((x) => ({ ...x, [chave]: r.avisos })); }} />}
        {origem[chave] === "ia" && (
          <div className="note brand col" style={{ gap: 6 }} aria-live="polite">
            <b>O rascunho da IA está no editor.</b>
            <span>Revise cada frase, complete os trechos marcados com [completar] e tire o que não for necessário para a finalidade. Você responde pelo documento e pela assinatura.</span>
            {(avisos[chave] ?? []).length > 0 && <><span>Pontos para conferir:</span><ul className="ct-avisos">{avisos[chave].map((a, i) => <li key={i}>{a}</li>)}</ul></>}
            {antes[chave] !== undefined && <div><button type="button" className="btn sm ghost" onClick={() => { setTexto(antes[chave]); setOrigem((x) => { const y = { ...x }; delete y[chave]; return y; }); }}>
              <RotateCcw size={14} aria-hidden />Voltar ao texto de antes</button></div>}
          </div>
        )}

        <div className="field">
          <span>Texto do documento</span>
          <EditorContrato key={chave} ref={editor} valor={texto} onChange={setTexto} campos={cat.rotulos} blocos={cat.blocos} rotulo={`Texto: ${t.titulo}`} />
          <span className="hint">Clique no texto para mudar o que quiser. Os campos destacados se preenchem com os dados de {nome}. O cabeçalho, a assinatura e o CRP entram sozinhos.</span>
        </div>
        <CamposParaInserir variaveis={cat.variaveis} blocos={cat.blocos} editor={editor} />
        <MeuModelo t={t} texto={texto} deIA={origem[chave] === "ia"} ia={cat.ia} reload={reload}
          onImportado={(x) => { setAntes((a) => ({ ...a, [chave]: texto })); setTexto(x.texto); setOrigem((o) => ({ ...o, [chave]: "importado" })); setAvisos((a) => ({ ...a, [chave]: x.avisos })); }}
          onRecomecar={mudou ? () => { setTextos((x) => { const y = { ...x }; delete y[chave]; return y; }); setOrigem((x) => { const y = { ...x }; delete y[chave]; return y; }); } : undefined}
          onNavid={() => setTexto(t.padrao)} />
        {origem[chave] === "importado" && (
          <div className="note brand col" style={{ gap: 6 }} aria-live="polite">
            <b>O seu modelo entrou no editor.</b>
            <span>Confira os dados que viraram campos. Para usar sempre, toque em Salvar como meu modelo.</span>
            {(avisos[chave] ?? []).length > 0 && <ul className="ct-avisos">{avisos[chave].map((a, i) => <li key={i}>{a}</li>)}</ul>}
          </div>
        )}

        <details className="doc-previa" open>
          <summary>Como vai ficar</summary>
          {erroPrevia ? <ErrorBox msg={erroPrevia} /> : !previa ? <Loading /> : (
            <div className="ct-folha"><ContratoTexto pecas={previa.pecas} rotulos={rotulosDe(previa.faltam)} destacar /></div>
          )}
        </details>

        <div className="col doc-emitir" style={{ gap: 10 }}>
          {previa && (faltam.length > 0 || completar.length > 0) && (
            <div className="note small col" style={{ gap: 4 }} role="status">
              {faltam.length > 0 && <span>Falta preencher: {faltam.map((f) => f.rotulo.toLowerCase()).join(", ")}.</span>}
              {completar.length > 0 && <span>{completar.length === 1 ? "1 trecho marcado com [completar] para escrever ou apagar." : `${completar.length} trechos marcados com [completar] para escrever ou apagar.`}</span>}
            </div>
          )}
          <label className="row small" style={{ gap: 8 }}><input type="checkbox" checked={ver} onChange={(e) => setVisivel((x) => ({ ...x, [chave]: e.target.checked }))} />Este documento aparece no app de {nome}</label>
          <div className="row wrap" style={{ gap: 10 }}>
            <button type="button" className="btn primary" disabled={!pronto} onClick={emitir}><FileText size={15} aria-hidden />Emitir e abrir</button>
            <span className="tiny muted">O Navid guarda a cópia emitida. A guarda mínima é de 5 anos.</span>
          </div>
        </div>
      </section>

      <section className="card col" style={{ gap: 10 }}>
        <h2 className="h3">Emitidos</h2>
        {emitidos.length === 0 ? <Vazio compacto cena="documentos" titulo="Nenhum documento ainda">Declarações, atestados, relatórios, laudos e os outros documentos emitidos ficam guardados aqui.</Vazio> : (
          <ul className="list">
            {emitidos.map((d) => (
              <li key={d.id} className={d.anulado_em ? "doc-anulado" : undefined}>
                <a className="grow" href={`/documento/${d.id}`} onClick={onLink(`/documento/${d.id}`)} style={{ color: "inherit", fontWeight: 500 }}>{d.titulo}</a>
                <span className="small muted">{dm(d.criado_em)}/{d.criado_em.slice(0, 4)}</span>
                {d.anulado_em ? <Chip tone="outline">{d.substituido_por ? "Substituído" : "Anulado"}</Chip> : !d.visivel && <Chip tone="outline">Só você</Chip>}
              </li>
            ))}
          </ul>
        )}
        <p className="tiny muted">Cada documento sai no papel timbrado da clínica, com páginas numeradas, local, data, a sua assinatura e o CRP. Dá para imprimir, salvar em PDF ou baixar em Word.</p>
      </section>
    </div>
  );
}

/* ---------------------------------------------------------------- how it must be written */
function ComoFazer({ t, gerais }: { t: TipoDocumento; gerais: string[] }) {
  const i = t.instrucoes;
  return (
    <details className="doc-como">
      <summary><BookOpen size={15} aria-hidden />Como fazer este documento</summary>
      <div className="doc-como-corpo">
        {i.itens.length > 0 && <div className="col" style={{ gap: 4 }}>
          <b className="small">O que precisa ter</b>
          <ol>{i.itens.map((x) => <li key={x}>{x.replace(/^\d\.\s*/, "")}</li>)}</ol>
        </div>}
        {i.cuidados.length > 0 && <div className="col" style={{ gap: 4 }}>
          <b className="small">Cuidados</b>
          <ul>{i.cuidados.map((x) => <li key={x}>{x}</li>)}</ul>
        </div>}
        {t.chave !== "carta" && t.chave !== "comprovante" && <div className="col" style={{ gap: 4 }}>
          <b className="small">Para todo documento</b>
          <ul>{gerais.map((x) => <li key={x}>{x}</li>)}</ul>
        </div>}
        {i.norma && <p className="tiny muted" style={{ margin: 0 }}>Base: {i.norma} e Código de Ética Profissional do Psicólogo.</p>}
      </div>
    </details>
  );
}

/* ---------------------------------------------------------------- the team that signs a team's report */
function Equipe({ lista, set }: { lista: ProfissionalEquipe[]; set: (l: ProfissionalEquipe[]) => void }) {
  const mudar = (i: number, k: keyof ProfissionalEquipe, v: string) => set(lista.map((m, j) => (j === i ? { ...m, [k]: v } : m)));
  return (
    <fieldset className="doc-equipe">
      <legend className="small"><b>Equipe</b> <span className="muted">(cada um assina a parte da sua área)</span></legend>
      {lista.map((m, i) => (
        <div key={i} className="doc-membro">
          <input className="input" aria-label="Nome" placeholder="Nome" value={m.nome} onChange={(e) => mudar(i, "nome", e.target.value)} />
          <input className="input" aria-label="Profissão" placeholder="Profissão" value={m.profissao} onChange={(e) => mudar(i, "profissao", e.target.value)} />
          <input className="input" aria-label="Registro" placeholder="Registro (CRM, CRP...)" value={m.registro} onChange={(e) => mudar(i, "registro", e.target.value)} />
          <button type="button" className="btn sm ghost" aria-label="Tirar da equipe" disabled={lista.length === 1} onClick={() => set(lista.filter((_, j) => j !== i))}><X size={15} aria-hidden /></button>
        </div>
      ))}
      <div><button type="button" className="btn sm" disabled={lista.length >= 8} onClick={() => set([...lista, { nome: "", profissao: "", registro: "" }])}><Plus size={14} aria-hidden />Mais um profissional</button></div>
    </fieldset>
  );
}

/* ---------------------------------------------------------------- the AI's draft from the record */
function GerarComIA({ p, t, cat, campos, proprio, onRascunho }: {
  p: Patient; t: TipoDocumento; cat: CatalogoDocumentos; campos: Record<string, string>; proprio: string; onRascunho: (r: RascunhoDocumento) => void;
}) {
  const [periodo, setPeriodo] = useState<"tudo" | "desde">("tudo");
  const [desde, setDesde] = useState("");
  const [fontes, setFontes] = useState<string[]>(FONTES.map(([k]) => k));
  const [gerando, setGerando] = useState(false);
  const [erro, setErro] = useState("");
  const data = periodo === "desde" && /^\d{4}-\d{2}-\d{2}$/.test(desde) ? desde : "";
  const { data: m } = useData<MaterialDocumento>(cat.ia_prontuario ? `/patients/${p.id}/documentos/material${data ? `?desde=${data}` : ""}` : null);
  const cota = useCotaIA("documento");
  const semPedidos = !!cota && cota.restantes <= 0;
  const vazio = !!m && !oQueVai(m, fontes).startsWith("Vai usar");
  const gerar = async () => {
    setErro("");
    setGerando(true);
    try {
      onRascunho(await api.post<RascunhoDocumento>(`/patients/${p.id}/documentos/ia`, { tipo: t.chave, campos, desde: data || null, fontes, texto: proprio }));
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setGerando(false);
    }
  };
  return (
    <div className="doc-ia">
      <div className="col" style={{ gap: 4, minWidth: 0 }}>
        <b className="small row" style={{ gap: 6 }}><Sparkles size={15} aria-hidden />Gerar com a IA a partir do prontuário</b>
        <span className="small muted">O Navid junta o que você registrou de {first(p.nome)} e a IA escreve um rascunho na estrutura do CFP, só com o necessário para a finalidade. Nome, CPF e contatos não vão para a IA.</span>
      </div>
      {cat.ia_prontuario ? <>
        <div className="row wrap doc-ia-op" style={{ gap: 10 }}>
          <Field label="Período">
            <select className="input" value={periodo} onChange={(e) => setPeriodo(e.target.value as "tudo" | "desde")}>
              <option value="tudo">Todo o acompanhamento</option>
              <option value="desde">Desde uma data</option>
            </select>
          </Field>
          {periodo === "desde" && <Field label="Desde"><input className="input" type="date" value={desde} onChange={(e) => setDesde(e.target.value)} /></Field>}
        </div>
        <div className="doc-fontes" role="group" aria-label="O que a IA pode ler">
          {FONTES.map(([k, r]) => (
            <label key={k} className={fontes.includes(k) ? "on" : ""}>
              <input type="checkbox" checked={fontes.includes(k)} onChange={(e) => setFontes(e.target.checked ? [...fontes, k] : fontes.filter((x) => x !== k))} />{r}
            </label>
          ))}
        </div>
        {m && <span className="small">{oQueVai(m, fontes)}</span>}
        <CotaIA recurso="documento" />
        <div className="row wrap" style={{ gap: 10 }}>
          <button type="button" className="btn" disabled={gerando || semPedidos || vazio} onClick={gerar}><Sparkles size={15} aria-hidden />{gerando ? "Escrevendo o rascunho..." : "Gerar rascunho"}</button>
          <span className="tiny muted">O rascunho entra no editor. Nada é emitido sem você.</span>
        </div>
        {gerando && <p className="small muted" aria-live="polite" style={{ margin: 0 }}>Lendo o prontuário e escrevendo. Pode levar até um minuto.</p>}
        {erro && <ErrorBox msg={erro} />}
      </> : <span className="small muted">{cat.so_brasil ? "Neste servidor os dados dos pacientes não saem do Brasil, então a IA não lê o prontuário. Escreva o documento no editor, a partir do modelo."
        : "A IA ainda não foi ligada neste servidor. Escreva o documento no editor, a partir do modelo."}</span>}
    </div>
  );
}

/* ---------------------------------------------------------------- the psychologist's own model of this kind */
function MeuModelo({ t, texto, deIA, ia, reload, onImportado, onRecomecar, onNavid }: {
  t: TipoDocumento; texto: string; deIA: boolean; ia: boolean; reload: () => void; onImportado: (x: ContratoImportado) => void; onRecomecar?: () => void; onNavid: () => void;
}) {
  const act = useAction();
  const [importando, setImportando] = useState(false);
  const [erro, setErro] = useState("");
  const arquivo = useRef<HTMLInputElement>(null);
  const cota = useCotaIA("documento");
  const importar = async (f: File) => {
    setErro("");
    setImportando(true);
    try {
      const a = await preparar(f);
      if (a.bytes > MAX_ARQUIVO) throw new Error("O arquivo passou de 10 MB. Envie um arquivo menor ou só as páginas do documento.");
      onImportado(await api.post<ContratoImportado>(`/documentos/modelos/${t.chave}/importar`, { nome: a.nome, dados: a.dados }));
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setImportando(false);
      if (arquivo.current) arquivo.current.value = "";
    }
  };
  const salvar = async () => { if (await act(() => api.put(`/documentos/modelos/${t.chave}`, { texto }), "Modelo salvo. Os próximos começam dele.")) reload(); };
  const navid = async () => { if (await act(() => api.put(`/documentos/modelos/${t.chave}`, { texto: "" }), "Voltou ao modelo do Navid.")) { onNavid(); reload(); } };
  return (
    <div className="doc-modelo">
      <div className="col" style={{ gap: 2, minWidth: 0 }}>
        <b className="small">{t.proprio ? "Este tipo usa o seu modelo" : "Usar o meu modelo"}</b>
        <span className="small muted">Envie uma foto, um Word, um PDF ou um texto do seu modelo de {t.titulo.toLowerCase()}. A IA mantém as suas palavras e troca os dados pelos campos.</span>
      </div>
      <input ref={arquivo} type="file" accept={ACEITA} hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) importar(f); }} />
      <div className="row wrap" style={{ gap: 8 }}>
        <button type="button" className="btn sm" disabled={!ia || importando || (!!cota && cota.restantes <= 0)} onClick={() => arquivo.current?.click()}>
          <UploadCloud size={14} aria-hidden />{importando ? "Lendo..." : "Importar o meu modelo"}</button>
        {!deIA && texto.trim() !== t.modelo.trim() && <button type="button" className="btn sm" onClick={salvar}><Save size={14} aria-hidden />Salvar como meu modelo</button>}
        {onRecomecar && <button type="button" className="btn sm ghost" onClick={onRecomecar}><RotateCcw size={14} aria-hidden />Recomeçar do modelo</button>}
        {t.proprio && <button type="button" className="btn sm ghost" onClick={navid}>Voltar ao modelo do Navid</button>}
      </div>
      {ia && !t.ia && <CotaIA recurso="documento" compacto />}
      {!ia && <span className="tiny muted">Sem a IA neste servidor, cole o seu texto no editor e salve como seu modelo.</span>}
      {deIA && <span className="tiny muted">Um rascunho da IA tem dados deste paciente: ele não vira modelo.</span>}
      {importando && <span className="small muted" aria-live="polite">Lendo o seu modelo. Pode levar até um minuto.</span>}
      {erro && <ErrorBox msg={erro} />}
    </div>
  );
}
