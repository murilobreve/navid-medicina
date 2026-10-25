/** Session transcripts: the psychologist's setting and terms, the patient's authorization, and reading them. */
import { useState, type ReactNode } from "react";
import { AlertTriangle, Copy, FileText, Lock, RotateCcw, Search, Sparkles, Trash2 } from "lucide-react";
import { api } from "../lib/api";
import { dm, hm } from "../lib/format";
import { navegadorTranscreve } from "../lib/transcrever";
import { changed, Chip, Drawer, Field, Loading, useAction, useConfirmar, useData, useToast } from "./ui";
import type { Note, Patient, RascunhoIA, Transcricao, TranscricaoConfig, TranscricaoPaciente } from "../lib/types";
import { Cena } from "./Desenhos";
import { CotaIA, useCotaIA } from "./CotaIA";

const quando = (s: string) => `${dm(s)}/${s.slice(0, 4)}`;
const tempo = (ms: number) => { const s = Math.floor(ms / 1000); return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`; };

/* ---------------------------------------------------------------- the psychologist's setting (Configurações) */
export function ConfigTranscricao() {
  const { data: cfg } = useData<TranscricaoConfig>("/transcricao");
  const act = useAction();
  const [aceito, setAceito] = useState(false);
  if (!cfg) return <Loading />;
  const valeTermo = cfg.versao === cfg.versao_atual;
  const salvar = (b: Partial<TranscricaoConfig> & { aceito?: boolean }, ok: string) => act(() => api.put("/transcricao", b), ok);
  return (
    <div className="col" style={{ gap: 14, maxWidth: 760 }}>
      <section className="card col" style={{ gap: 12 }}>
        <Cena nome="transcricao" className="cena-lado" />
        <div className="row wrap" style={{ justifyContent: "space-between" }}>
          <h2 className="h3">Transcrição das sessões</h2>
          {cfg.ativa ? <Chip tone="ok">Ligada</Chip> : <Chip tone="outline">Desligada</Chip>}
        </div>
        <p className="small">O que é dito na sessão vira texto, para apoiar o seu registro. Só funciona com o seu aceite aqui e a autorização de cada paciente, e o paciente vê na tela quando a sessão está sendo transcrita.</p>
        <div className="col callout small" style={{ gap: 6 }}>
          <b className="row" style={{ gap: 6 }}><Lock size={14} />Como fica guardado</b>
          <span>Nenhum áudio é guardado: o som existe só enquanto vira texto. O texto é cifrado (AES-256) antes de ser guardado, com uma chave da sua clínica que fica, ela mesma, cifrada por uma chave mestra guardada à parte. Uma cópia dos dados sozinha não abre nenhuma transcrição.</span>
          <span>Só você lê, e cada leitura fica registrada na atividade. A transcrição se apaga sozinha no prazo que você escolher, ou na hora, com um clique.</span>
        </div>
        {!cfg.ativa && (
          <div className="col" style={{ gap: 8 }}>
            <b className="small">{valeTermo ? "Você já aceitou este termo." : "Termo de uso, para o psicólogo"}</b>
            <ol className="termo">{cfg.termo.map((t) => <li key={t}>{t}</li>)}</ol>
            {!valeTermo && <label className="row small" style={{ gap: 8 }}><input type="checkbox" checked={aceito} onChange={(e) => setAceito(e.target.checked)} />Li e aceito o termo de uso da transcrição</label>}
            <div><button type="button" className="btn primary" disabled={!valeTermo && !aceito} onClick={() => salvar({ ativa: true, aceito: !valeTermo }, "Transcrição ligada. Agora peça a autorização de cada paciente.")}>Ligar a transcrição</button></div>
          </div>
        )}
        {cfg.ativa && !valeTermo && (
          <div className="col callout small" style={{ gap: 8 }}>
            <b>O termo mudou: agora fala das sessões pelo Google Meet e do rascunho com IA</b>
            <span>Até você aceitar, nenhuma sessão é transcrita.</span>
            <ol className="termo">{cfg.termo.map((t) => <li key={t}>{t}</li>)}</ol>
            <label className="row small" style={{ gap: 8 }}><input type="checkbox" checked={aceito} onChange={(e) => setAceito(e.target.checked)} />Li e aceito o termo novo</label>
            <div><button type="button" className="btn primary" disabled={!aceito} onClick={() => salvar({ ativa: true, aceito: true }, "Termo novo aceito.")}>Aceitar o termo novo</button></div>
          </div>
        )}
        {cfg.ativa && (
          <div className="form">
            <span className="tiny muted">Termo aceito em {quando(cfg.aceite_em!)} às {hm(cfg.aceite_em!)}.</span>
            <Field label="Por quanto tempo guardar" hint="Depois disso a transcrição se apaga sozinha. A evolução que você escreve no prontuário não é afetada.">
              <select className="input" value={cfg.retencao_dias} onChange={(e) => salvar({ retencao_dias: Number(e.target.value) }, "Prazo salvo. Vale para as próximas transcrições.")}>
                {cfg.retencoes.map((r) => <option key={r.dias} value={r.dias}>{r.nome}</option>)}
              </select>
            </Field>
            <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}>
              <span style={{ color: "var(--muted)" }}>Como transcrever</span>
              <label className="row small escolha-motor"><input type="radio" name="motor" checked={cfg.motor === "navegador"} onChange={() => salvar({ motor: "navegador" }, "Modo navegador.")} />
                <span><b>No navegador</b>, sem instalar nada. O Chrome ou o Edge transcrevem o que o seu microfone ouve (o som vai ao serviço de voz do Google ou da Microsoft). Melhor para sessões presenciais.{!navegadorTranscreve && <b style={{ color: "var(--bad)" }}> Este navegador não tem esse recurso.</b>}</span></label>
              <label className="row small escolha-motor"><input type="radio" name="motor" checked={cfg.motor === "servidor"} disabled={!cfg.servidor} onChange={() => salvar({ motor: "servidor" }, "Modo servidor.")} />
                <span><b>No servidor</b>, separando a sua fala e a do paciente. {cfg.servidor === "local" ? "No servidor do Navid: o áudio não sai do Brasil." : cfg.servidor === "api" ? "Usa o serviço de transcrição configurado." : "Ainda não está disponível neste servidor: fale com a equipe do Navid."} As sessões pelo Google Meet usam sempre este modo.</span></label>
            </fieldset>
            <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}>
              <span style={{ color: "var(--muted)" }}>Rascunho da evolução com IA</span>
              <label className="row small escolha-motor"><input type="checkbox" checked={cfg.ia} disabled={!cfg.ia_disponivel && !cfg.ia}
                onChange={(e) => salvar({ ia: e.target.checked }, e.target.checked ? "Rascunho com IA ligado." : "Rascunho com IA desligado.")} />
                <span><b>Sugerir a evolução com IA.</b> Depois da sessão, a IA da Anthropic lê a transcrição e as suas anotações e sugere a evolução nos tópicos da sua abordagem, com os temas, o que retomar e as falas que pedem atenção. Você revisa antes de usar. O nome e o cadastro do paciente não vão junto.
                  {!cfg.ia_disponivel && <b style={{ color: "var(--bad)" }}> A IA ainda não foi ligada neste servidor.</b>}</span></label>
              {cfg.ia && <CotaIA recurso="sessao" />}
            </fieldset>
            <details className="small"><summary>O que o paciente lê antes de autorizar</summary><ul className="termo">{cfg.termo_paciente.map((t) => <li key={t}>{t}</li>)}</ul></details>
            <div><button type="button" className="btn danger" onClick={() => salvar({ ativa: false }, "Transcrição desligada. As já feitas continuam até o prazo.")}>Desligar a transcrição</button></div>
          </div>
        )}
      </section>
    </div>
  );
}

/* ---------------------------------------------------------------- the patient's authorization, in their app */
export function ConsentimentoPaciente({ pid, t, psi }: { pid: number; t: TranscricaoPaciente; psi: string }) {
  const act = useAction();
  const [ler, setLer] = useState(false);
  if (!t.disponivel && !t.autorizada) return null;
  const mudar = (aceito: boolean) => act(() => api.post(`/patients/${pid}/transcricao/consentimento`, { aceito }),
    aceito ? "Autorização registrada. Você pode retirar quando quiser." : "Autorização retirada. Nenhuma sessão será transcrita.");
  return (
    <section className="card col" style={{ gap: 10, maxWidth: 720 }}>
      <div className="row wrap" style={{ justifyContent: "space-between" }}>
        <h2 className="h3">Transcrição das sessões</h2>
        {t.autorizada ? <Chip tone="ok">Autorizada</Chip> : <Chip tone="outline">Não autorizada</Chip>}
      </div>
      {t.autorizada && !t.termo_novo && t.disponivel ? (
        <>
          <p className="small">O termo mudou: agora fala das sessões pelo Google Meet e do rascunho do registro feito com IA. A sua autorização de {quando(t.autorizada_em!)} continua valendo para as sessões na sala do Navid.</p>
          {ler ? <ul className="termo small">{t.termo.map((x) => <li key={x}>{x}</li>)}</ul> : <button type="button" className="btn sm ghost" style={{ alignSelf: "flex-start" }} onClick={() => setLer(true)}>Ler o termo novo</button>}
          <div className="row wrap" style={{ gap: 8 }}>
            <button type="button" className="btn sm primary" onClick={() => mudar(true)}>Autorizo com o termo novo</button>
            <button type="button" className="btn sm" onClick={() => mudar(false)}>Retirar a autorização</button>
          </div>
        </>
      ) : t.autorizada ? (
        <>
          <p className="small muted">Você autorizou em {quando(t.autorizada_em!)}{t.via === "termo assinado" ? ", por termo assinado" : ""}. Quando uma sessão for transcrita, o aviso aparece na sua tela.</p>
          <div><button type="button" className="btn sm" onClick={() => mudar(false)}>Retirar a autorização</button></div>
        </>
      ) : (
        <>
          <p className="small">{psi} pode transcrever as sessões em texto para registrar melhor o atendimento, se você autorizar. É opcional e não muda nada no seu atendimento.</p>
          {ler ? <ul className="termo small">{t.termo.map((x) => <li key={x}>{x}</li>)}</ul> : <button type="button" className="btn sm ghost" style={{ alignSelf: "flex-start" }} onClick={() => setLer(true)}>Ler como funciona</button>}
          <div className="row wrap" style={{ gap: 8 }}>
            <button type="button" className="btn sm primary" onClick={() => mudar(true)}>Autorizo a transcrição</button>
          </div>
        </>
      )}
    </section>
  );
}

/* ---------------------------------------------------------------- in the prontuário: authorization and transcripts */
export function TranscricoesDoPaciente({ p }: { p: Patient }) {
  const act = useAction();
  const [aberta, setAberta] = useState<number | null>(null);
  const t = p.transcricao;
  if (!t.disponivel && !t.autorizada && !t.lista?.length) return null;
  const nome = p.nome.split(" ")[0];
  return (
    <section className="card col" style={{ gap: 10 }}>
      <div className="row wrap" style={{ justifyContent: "space-between" }}>
        <h2 className="h3">Transcrições</h2>
        {t.autorizada ? <Chip tone="ok">{nome} autorizou{t.via === "termo assinado" ? " (termo assinado)" : " pelo app"}</Chip> : <Chip tone="outline">Sem autorização</Chip>}
      </div>
      {!t.autorizada && t.disponivel && (
        <div className="col small" style={{ gap: 6 }}>
          <span className="muted">{nome} vê o pedido de autorização no app. Se {nome} assinou o termo em papel, registre aqui e guarde o papel.</span>
          <div><button type="button" className="btn sm" onClick={() => act(() => api.post(`/patients/${p.id}/transcricao/consentimento`, { aceito: true }), "Termo assinado registrado.")}>Registrar termo assinado</button></div>
        </div>
      )}
      {t.autorizada && <span className="tiny muted">Desde {quando(t.autorizada_em!)}. <button type="button" className="linkish" onClick={() => act(() => api.post(`/patients/${p.id}/transcricao/consentimento`, { aceito: false }), "Autorização retirada.")}>Retirar a autorização</button></span>}
      {t.autorizada && !t.termo_novo && t.disponivel && (
        <div className="col small" style={{ gap: 6 }}>
          <span className="muted">Esta autorização é do termo antigo: vale para a Sala do Navid e o presencial. Para sessões pelo Google Meet e o rascunho com IA, {nome} renova no app (o pedido já aparece lá), ou registre aqui o termo novo assinado.</span>
          <div><button type="button" className="btn sm" onClick={() => act(() => api.post(`/patients/${p.id}/transcricao/consentimento`, { aceito: true }), "Termo novo assinado registrado.")}>Registrar termo novo assinado</button></div>
        </div>
      )}
      {t.lista && t.lista.length > 0 ? (
        <ul className="g-lista">
          {t.lista.map((x) => (
            <li key={x.id}>
              <button type="button" className="linkish row" style={{ gap: 6 }} onClick={() => setAberta(x.id)}><FileText size={14} />Sessão de {quando(x.inicio_sessao)}</button>
              <span className="small muted">{x.trechos} {x.trechos === 1 ? "trecho" : "trechos"}{x.via === "meet" ? ", pelo Google Meet" : ""}{x.ia_em ? ", com rascunho da IA" : ""}{x.apagar_em ? `, apaga em ${quando(x.apagar_em)}` : ""}</span>
            </li>
          ))}
        </ul>
      ) : <p className="small muted">Nenhuma sessão transcrita.</p>}
      {aberta && <LerTranscricao id={aberta} notas={p.notas} onClose={() => setAberta(null)} />}
    </section>
  );
}

function LerTranscricao({ id, notas, onClose }: { id: number; notas: Note[]; onClose: () => void }) {
  const { data, reload } = useData<Transcricao>(`/transcricoes/${id}`);
  const act = useAction();
  const toast = useToast();
  const confirmar = useConfirmar();
  const [busca, setBusca] = useState("");
  const nome = data?.nome.split(" ")[0] ?? "";
  const rotulo = (q: string) => (q === "pac" ? nome : q === "psi" ? "Você" : "Sala");
  const trechos = (data?.trechos ?? []).filter((x) => !busca.trim() || x.texto.toLowerCase().includes(busca.trim().toLowerCase()));
  const copiar = async () => {
    const texto = (data?.trechos ?? []).map((x) => `[${tempo(x.t_ms)}] ${rotulo(x.quem)}: ${x.texto}`).join("\n");
    try { await navigator.clipboard.writeText(texto); toast("Transcrição copiada. Cole na evolução só o que for necessário."); }
    catch { toast("Não deu para copiar.", true); }
  };
  const apagar = async () => {
    if (!await confirmar({ titulo: "Apagar esta transcrição?", texto: "Não dá para desfazer.", confirmar: "Apagar", cancelar: "Manter a transcrição", perigo: true })) return;
    if (await act(() => api.del(`/transcricoes/${id}`), "Transcrição apagada.") !== null) onClose();
  };
  return (
    <Drawer title={data ? `Sessão de ${quando(data.inicio_sessao)}` : "Transcrição"} onClose={onClose}
      sub={data ? `${data.nome}. ${data.apagar_em ? `Apaga sozinha em ${quando(data.apagar_em)}.` : "Fica até você apagar."} Texto automático: pode ter erros.` : undefined}
      footer={<><button type="button" className="btn danger" onClick={apagar}><Trash2 size={14} />Apagar</button><button type="button" className="btn" onClick={copiar}><Copy size={14} />Copiar</button></>}>
      {!data ? <Loading /> : (
        <div className="col" style={{ gap: 10 }}>
          <RascunhoNaTranscricao t={data} nota={notas.find((n) => n.appointment_id === data.appointment_id)} onFeito={reload} onUsado={onClose} />
          <label className="row input-ico"><Search size={15} /><input className="input" placeholder="Procurar na transcrição" value={busca} onChange={(e) => setBusca(e.target.value)} /></label>
          {trechos.length === 0 ? <p className="small muted">{busca ? "Nada encontrado." : "Nenhum trecho ainda."}</p> : (
            <ol className="transcricao">
              {trechos.map((x) => (
                <li key={x.id} className={x.quem}>
                  <span className="t num">{tempo(x.t_ms)}</span>
                  <span><b>{rotulo(x.quem)}</b> {x.texto}</span>
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
    </Drawer>
  );
}

/* ---------------------------------------------------------------- the AI's draft of the evolution (app/evolucao.py) */
/** Asks for the draft. It takes a while (a minute or so for a long session): the caller shows that it is working. */
export function useRascunho() {
  const toast = useToast();
  const [pensando, setPensando] = useState(false);
  const pedir = async (tid: number): Promise<RascunhoIA | null> => {
    if (pensando) return null;
    setPensando(true);
    try { const r = await api.post<RascunhoIA>(`/transcricoes/${tid}/ia`, {}); changed(); return r; }
    catch (e) { toast((e as Error).message, true); return null; }
    finally { setPensando(false); }
  };
  return { pensando, pedir };
}

const lista = (titulo: string, xs: string[]) => xs.length > 0 && (
  <div className="col" style={{ gap: 4 }}><b className="small">{titulo}</b><ul className="lista-ia">{xs.map((x) => <li key={x}>{x}</li>)}</ul></div>
);

/** What the AI suggested: the evolution in the approach's topics, and what it noticed. */
export function ConteudoRascunho({ r }: { r: RascunhoIA }) {
  return (
    <div className="col rascunho-ia" style={{ gap: 12 }}>
      {r.aviso && <p className="callout small" style={{ margin: 0 }}>{r.aviso}</p>}
      {r.atencao.length > 0 && (
        <div className="col atencao-ia" role="note" style={{ gap: 6 }}>
          <b className="row small" style={{ gap: 6 }}><AlertTriangle size={15} />Falas que pedem atenção</b>
          <ul>{r.atencao.map((a) => <li key={a.trecho}>"{a.trecho}" <span className="muted">{a.motivo}</span></li>)}</ul>
          <span className="tiny muted">A IA só aponta o que foi dito com clareza e pode deixar coisas de fora. A avaliação é sua.</span>
        </div>
      )}
      <div className="col" style={{ gap: 4 }}><b className="small">Evolução sugerida</b><p className="evolucao-ia">{r.evolucao}</p></div>
      {r.temas.length > 0 && <div className="row wrap" style={{ gap: 6 }}>{r.temas.map((x) => <Chip key={x} tone="outline">{x}</Chip>)}</div>}
      {lista("Para retomar na próxima sessão", r.proxima)}
      {lista("Combinados", r.combinados)}
    </div>
  );
}

/** The draft in its own drawer: in the room, its actions put it into the session's notes. */
export function RascunhoDrawer({ r, onClose, acoes }: { r: RascunhoIA; onClose: () => void; acoes: ReactNode }) {
  return (
    <Drawer title="Rascunho da evolução" onClose={onClose} footer={acoes}
      sub={`Sugestão da IA às ${hm(r.em)}, a partir da transcrição e das suas anotações. Revise antes de usar: a IA erra e pode deixar coisas de fora.`}>
      <ConteudoRascunho r={r} />
    </Drawer>
  );
}

/** In the prontuário's transcript: the draft kept with it, or the button to ask for one. While the session's evolution
 *  is not finished, the suggestion goes straight into it as a draft, to review and finish in the prontuário. */
function RascunhoNaTranscricao({ t, nota, onFeito, onUsado }: { t: Transcricao; nota?: Note; onFeito: () => void; onUsado: () => void }) {
  const toast = useToast();
  const act = useAction();
  const { pensando, pedir } = useRascunho();
  const cota = useCotaIA("sessao");
  const semPedidos = !!cota && cota.restantes <= 0;
  const e = t.ia_estado;
  if (!t.ia && (!e.ligada || (e.motivo && !e.em))) return e.ligada && e.motivo ? <p className="tiny muted">{e.motivo}</p> : null;
  const fazer = async () => { if (await pedir(t.id)) onFeito(); };
  const copiar = async () => {
    try { await navigator.clipboard.writeText(t.ia!.evolucao); toast("Evolução sugerida copiada. Revise antes de colar no prontuário."); }
    catch { toast("Não deu para copiar.", true); }
  };
  const ok = "Sugestão na evolução da sessão, como rascunho. Revise e finalize no prontuário.";
  const usar = async () => {
    const texto = t.ia!.evolucao;
    const r = nota
      ? await act(() => api.patch(`/notes/${nota.id}`, { texto: nota.texto.trim() ? `${nota.texto.trimEnd()}\n\n${texto}` : texto, patient_id: nota.patient_id, criada_em: nota.criada_em }), ok)
      : await act(() => api.post(`/patients/${t.patient_id}/notes`, { rascunho: true, appointment_id: t.appointment_id, texto }), ok);
    if (r !== null) onUsado();
  };
  const podeUsar = !nota || (!!nota.rascunho && !nota.texto.includes(t.ia?.evolucao ?? ""));
  if (!t.ia) return (
    <div className="col callout small" style={{ gap: 6 }}>
      <span>A IA pode sugerir a evolução desta sessão nos tópicos da abordagem, com os temas e o que retomar. Você revisa antes de usar.</span>
      <div><button type="button" className="btn sm primary" disabled={pensando || semPedidos} onClick={fazer}><Sparkles size={14} />{pensando ? "A IA está escrevendo..." : "Rascunhar a evolução com IA"}</button></div>
      <CotaIA recurso="sessao" compacto />
    </div>
  );
  return (
    <details className="card-ia" open>
      <summary><Sparkles size={14} /> Rascunho da IA, de {quando(t.ia.em)} às {hm(t.ia.em)}</summary>
      <ConteudoRascunho r={t.ia} />
      <div className="row wrap" style={{ gap: 8, marginTop: 10 }}>
        {podeUsar && <button type="button" className="btn sm primary" onClick={usar}><FileText size={14} />{nota ? "Juntar à evolução da sessão" : "Usar na evolução da sessão"}</button>}
        <button type="button" className="btn sm" onClick={copiar}><Copy size={14} />Copiar a evolução sugerida</button>
        {!e.motivo && <button type="button" className="btn sm ghost" disabled={pensando || semPedidos} onClick={fazer}><RotateCcw size={14} />{pensando ? "Escrevendo..." : "Fazer de novo"}</button>}
      </div>
      {!e.motivo && <div style={{ marginTop: 8 }}><CotaIA recurso="sessao" compacto /></div>}
    </details>
  );
}
