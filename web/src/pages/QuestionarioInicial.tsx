/** Configurações, Questionário inicial: the patient's first form (the anamnese). The master switch, then each question:
 *  on or off, its wording, its place, the psychologist's own questions, and Navid's form back (app/questionario_inicial.py). */
import { useEffect, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Plus, Trash2, X } from "lucide-react";
import { api } from "../lib/api";
import { Chip, ErrorBox, Loading, useAction, useAvisoAoSair, useData } from "../components/ui";
import type { PerguntaConfig, QuestionarioConfig, TipoPergunta } from "../lib/types";

type Rascunho = PerguntaConfig & { _k: string };

const TIPOS: [TipoPergunta, string][] = [["curta", "Resposta curta"], ["longa", "Resposta longa"], ["escolha", "Escolher uma opção"]];
let seq = 0;
const comChave = (qs: PerguntaConfig[]): Rascunho[] => qs.map((q) => ({ ...q, _k: q.chave || `nova-${++seq}` }));
const limpo = (qs: Rascunho[]) => qs.map(({ _k, origem, abordagem, abordagem_nome, ...q }) => q);  // eslint-disable-line @typescript-eslint/no-unused-vars

export default function QuestionarioInicial() {
  const { data, error, reload } = useData<QuestionarioConfig>("/questionario-inicial");
  const act = useAction();
  const [qs, setQs] = useState<Rascunho[] | null>(null);
  const [ativo, setAtivo] = useState<boolean | null>(null);
  const [voltar, setVoltar] = useState(false);
  // the question a save refused, with why ("A pergunta 3 está curta demais."): marked in place
  const [erro, setErro] = useState<{ i: number; msg: string; opcao: boolean } | null>(null);
  // the list as the server last sent it: a new answer (the master switch saves too) replaces only a list nobody touched,
  // or the one just saved, whose new questions come back with their keys
  const servidor = useRef<string | null>(null);
  const tomar = useRef(false);
  useEffect(() => {
    if (!data) return;
    const antes = servidor.current, aceitar = tomar.current;
    servidor.current = JSON.stringify(limpo(comChave(data.perguntas)));
    tomar.current = false;
    setQs((x) => (!x || aceitar || antes === null || JSON.stringify(limpo(x)) === antes ? comChave(data.perguntas) : x));
    setAtivo(null);
  }, [data]);
  useEffect(() => {
    if (!erro || !qs?.[erro.i]) return;
    const el = document.getElementById(erro.opcao ? `qi-${qs[erro.i]._k}-op0` : `qi-${qs[erro.i]._k}`);
    el?.scrollIntoView({ block: "center" });
    el?.focus({ preventScroll: true });
  }, [erro]);  // eslint-disable-line react-hooks/exhaustive-deps
  // edited questions not saved yet: leaving the tab, the menu, Back or reload ask first
  useAvisoAoSair(!!qs && servidor.current !== null && JSON.stringify(limpo(qs)) !== servidor.current, true);
  if (error) return <ErrorBox msg={error} retry={reload} />;
  if (!data || !qs) return <Loading />;
  const ligado = ativo ?? data.ativo;
  const mudou = JSON.stringify(limpo(qs)) !== JSON.stringify(limpo(comChave(data.perguntas)));
  const ligadas = qs.filter((q) => q.ativa).length;
  const set = (i: number, d: Partial<Rascunho>) => { setQs(qs.map((q, j) => (j === i ? { ...q, ...d } : q))); if (erro?.i === i) setErro(null); };
  const mover = (i: number, para: number) => {
    if (para < 0 || para >= qs.length) return;
    const n = [...qs];
    [n[i], n[para]] = [n[para], n[i]];
    setQs(n);
    setErro(null);
  };
  const nova = () => setQs([...qs, { chave: "", rotulo: "", tipo: "longa", dica: "", obrigatoria: false, opcoes: [], ativa: true, origem: "propria", abordagem: "", abordagem_nome: "", _k: `nova-${++seq}` }]);
  const salvar = async () => {
    let recusa = "";
    tomar.current = true;
    const r = await act(async () => {
      try { return await api.put("/questionario-inicial", { perguntas: limpo(qs) }); } catch (e) { recusa = (e as Error).message; throw e; }
    }, "Questionário inicial salvo.");
    if (r !== null) { setErro(null); return; }
    tomar.current = false;
    const n = /pergunta (\d+)/i.exec(recusa);
    if (n && qs[Number(n[1]) - 1]) setErro({ i: Number(n[1]) - 1, msg: recusa, opcao: /op[çc][ãa]o|op[çc][õo]es/i.test(recusa) });
  };

  return (
    <div className="col" style={{ gap: 16, maxWidth: 820 }}>
      <section className="card col" style={{ gap: 12 }}>
        <div className="card-h" style={{ marginBottom: 0 }}><h2 className="h3">Questionário inicial (anamnese)</h2></div>
        <label className="row" style={{ gap: 10, fontSize: 14, alignItems: "flex-start" }}>
          <input type="checkbox" className="switch" checked={ligado} onChange={async (e) => {
            const v = e.target.checked;
            setAtivo(v);
            if (!await act(() => api.put("/questionario-inicial", { ativo: v }), v ? "Questionário inicial ligado." : "Questionário inicial desligado.")) setAtivo(null);
          }} />
          <span className="col" style={{ gap: 2 }}>
            <span>Enviar o questionário inicial aos pacientes</span>
            <span className="small muted">{ligado
              ? "Cada paciente novo responde pelo próprio acesso, antes da primeira sessão. Para o paciente ele se chama Questionário inicial; as respostas chegam na ficha dele, em Anamnese."
              : "Desligado, nenhum paciente recebe. As respostas que já chegaram continuam na ficha de cada paciente."}</span>
          </span>
        </label>
      </section>

      <section className="card col qi" style={{ gap: 14, opacity: ligado ? 1 : 0.75 }}>
        <div className="card-h" style={{ marginBottom: 0 }}>
          <h2 className="h3">Perguntas</h2>
          <span className="small muted">{ligadas} {ligadas === 1 ? "ligada" : "ligadas"}, {qs.length} de {data.max}</span>
          {data.personalizado && <Chip tone="outline">Editado por você</Chip>}
        </div>
        <p className="small muted" style={{ marginTop: -6 }}>Ligue as que importam para você, mude o texto e a ordem, ou crie as suas. Vale para quem ainda não respondeu: quem já respondeu continua com as perguntas que viu.</p>
        <ol className="qi-lista">
          {qs.map((q, i) => (
            <li key={q._k} className={`qi-item ${q.ativa ? "" : "off"}`}>
              <div className="qi-topo">
                <input type="checkbox" className="switch" checked={q.ativa} onChange={(e) => set(i, { ativa: e.target.checked })}
                  aria-label={`Pergunta ${i + 1}: ${q.rotulo || "sem texto"}`} title={q.ativa ? "Ligada: o paciente vê" : "Desligada: o paciente não vê"} />
                <span className="tiny muted num">{i + 1}</span>
                {q.origem === "padrao" && <Chip tone="outline">Padrão do Navid</Chip>}
                {q.origem === "abordagem" && <Chip tone="brand">Só para {q.abordagem_nome}</Chip>}
                {q.origem === "propria" && <Chip tone="ok">Sua</Chip>}
                <span className="grow" />
                <button type="button" className="btn sm ghost" onClick={() => mover(i, i - 1)} disabled={i === 0} aria-label="Subir" title="Subir"><ArrowUp size={15} /></button>
                <button type="button" className="btn sm ghost" onClick={() => mover(i, i + 1)} disabled={i === qs.length - 1} aria-label="Descer" title="Descer"><ArrowDown size={15} /></button>
                {q.origem === "propria" && <button type="button" className="btn sm ghost" onClick={() => setQs(qs.filter((_, j) => j !== i))} aria-label="Apagar a pergunta" title="Apagar a pergunta"><Trash2 size={15} /></button>}
              </div>
              <label className="sr-only" htmlFor={`qi-${q._k}`}>Pergunta {i + 1}</label>
              <textarea id={`qi-${q._k}`} className={`input ${erro?.i === i && !erro.opcao ? "erro" : ""}`} rows={q.rotulo.length > 34 ? 2 : 1} value={q.rotulo} maxLength={300}
                aria-invalid={erro?.i === i && !erro.opcao ? true : undefined} aria-describedby={erro?.i === i ? `qi-${q._k}-erro` : undefined}
                placeholder="Escreva a pergunta" onChange={(e) => set(i, { rotulo: e.target.value.replace(/\n/g, " ") })} />
              {erro?.i === i && <span id={`qi-${q._k}-erro`} className="hint end-erro small" role="alert">{erro.msg}</span>}
              <div className="qi-opcoes">
                <select className="input" value={q.tipo} aria-label="Tipo de resposta" onChange={(e) => {
                  const tipo = e.target.value as TipoPergunta;
                  set(i, { tipo, opcoes: tipo === "escolha" && q.opcoes.length < 2 ? ["", ""] : q.opcoes });
                }}>{TIPOS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
                <label className="row small" style={{ gap: 8 }}><input type="checkbox" checked={q.obrigatoria} onChange={(e) => set(i, { obrigatoria: e.target.checked })} />Obrigatória</label>
              </div>
              {q.tipo === "escolha" && (
                <div className="col" style={{ gap: 6 }}>
                  {q.opcoes.map((o, j) => (
                    <div key={j} className="row" style={{ gap: 6 }}>
                      <input id={j === 0 ? `qi-${q._k}-op0` : undefined} className={`input ${erro?.i === i && erro.opcao ? "erro" : ""}`} value={o} maxLength={80} placeholder={`Opção ${j + 1}`} aria-label={`Opção ${j + 1}`}
                        aria-invalid={erro?.i === i && erro.opcao ? true : undefined} aria-describedby={erro?.i === i && erro.opcao ? `qi-${q._k}-erro` : undefined}
                        onChange={(e) => set(i, { opcoes: q.opcoes.map((x, k) => (k === j ? e.target.value : x)) })} />
                      <button type="button" className="btn sm ghost" disabled={q.opcoes.length <= 2} onClick={() => set(i, { opcoes: q.opcoes.filter((_, k) => k !== j) })}
                        aria-label={`Tirar a opção ${j + 1}`} title="Tirar a opção"><X size={15} /></button>
                    </div>
                  ))}
                  {q.opcoes.length < 12 && <div><button type="button" className="btn sm" onClick={() => set(i, { opcoes: [...q.opcoes, ""] })}><Plus size={14} />Adicionar opção</button></div>}
                </div>
              )}
            </li>
          ))}
        </ol>
        <div className="row wrap" style={{ gap: 10 }}>
          <button type="button" className="btn" onClick={nova} disabled={qs.length >= data.max}><Plus size={15} />Adicionar pergunta</button>
          <span className="grow" />
          {mudou && <span className="small muted">Alterações não salvas</span>}
          <button type="button" className="btn primary" disabled={!mudou} onClick={salvar}>Salvar perguntas</button>
        </div>
        {ligado && ligadas === 0 && <p className="note small">Deixe pelo menos uma pergunta ligada, ou desligue o questionário inicial acima.</p>}
      </section>

      <section className="card col" style={{ gap: 10 }}>
        <h2 className="h3">Voltar ao padrão do Navid</h2>
        <p className="small muted">Volta as perguntas do Navid, com as das suas abordagens, no texto e na ordem originais. As suas perguntas são apagadas. As respostas que já chegaram não mudam.</p>
        {!voltar ? <div><button type="button" className="btn" disabled={!data.personalizado && !mudou} onClick={() => setVoltar(true)}>Voltar ao padrão do Navid</button></div> : (
          <div className="confirm"><span className="small">Voltar ao padrão? As suas mudanças nas perguntas se perdem.</span>
            <div className="row"><button type="button" className="btn sm danger" onClick={async () => {
              tomar.current = true;
              if (await act(() => api.put("/questionario-inicial", { perguntas: null }), "Perguntas do padrão de volta.")) { setVoltar(false); setErro(null); } else tomar.current = false;
            }}>Voltar ao padrão</button>
              <button type="button" className="btn sm ghost" onClick={() => setVoltar(false)}>Cancelar</button></div></div>
        )}
      </section>
    </div>
  );
}
