/** Session transcripts: the psychologist's setting and terms, the patient's authorization, and reading them. */
import { useState } from "react";
import { Copy, FileText, Lock, Search, Trash2 } from "lucide-react";
import { api } from "../lib/api";
import { dm, hm } from "../lib/format";
import { navegadorTranscreve } from "../lib/transcrever";
import { Chip, Drawer, Field, Loading, useAction, useData, useToast } from "./ui";
import type { Patient, Transcricao, TranscricaoConfig, TranscricaoPaciente } from "../lib/types";
import { Cena } from "./Desenhos";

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
          <span>Nenhum áudio é guardado: o som existe só enquanto vira texto. O texto é cifrado (AES-256) antes de entrar no banco, com uma chave do seu consultório que fica, ela mesma, cifrada por uma chave mestra fora do banco. Uma cópia do banco sozinha não abre nenhuma transcrição.</span>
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
                <span><b>No servidor</b>, separando a sua fala e a do paciente. {cfg.servidor === "local" ? "Roda neste computador (faster-whisper): o som não sai daqui." : cfg.servidor === "api" ? "Usa o serviço de transcrição configurado." : "Precisa do faster-whisper instalado ou de um serviço configurado (veja o README)."}</span></label>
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
      {t.autorizada ? (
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
      {t.lista && t.lista.length > 0 ? (
        <ul className="g-lista">
          {t.lista.map((x) => (
            <li key={x.id}>
              <button type="button" className="linkish row" style={{ gap: 6 }} onClick={() => setAberta(x.id)}><FileText size={14} />Sessão de {quando(x.inicio_sessao)}</button>
              <span className="small muted">{x.trechos} {x.trechos === 1 ? "trecho" : "trechos"}{x.apagar_em ? `, apaga em ${quando(x.apagar_em)}` : ""}</span>
            </li>
          ))}
        </ul>
      ) : <p className="small muted">Nenhuma sessão transcrita.</p>}
      {aberta && <LerTranscricao id={aberta} onClose={() => setAberta(null)} />}
    </section>
  );
}

function LerTranscricao({ id, onClose }: { id: number; onClose: () => void }) {
  const { data } = useData<Transcricao>(`/transcricoes/${id}`);
  const act = useAction();
  const toast = useToast();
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
    if (!window.confirm("Apagar esta transcrição? Não tem como desfazer.")) return;
    if (await act(() => api.del(`/transcricoes/${id}`), "Transcrição apagada.") !== null) onClose();
  };
  return (
    <Drawer title={data ? `Sessão de ${quando(data.inicio_sessao)}` : "Transcrição"} onClose={onClose}
      sub={data ? `${data.nome}. ${data.apagar_em ? `Apaga sozinha em ${quando(data.apagar_em)}.` : "Fica até você apagar."} Texto automático: pode ter erros.` : undefined}
      footer={<><button type="button" className="btn danger" onClick={apagar}><Trash2 size={14} />Apagar</button><button type="button" className="btn" onClick={copiar}><Copy size={14} />Copiar</button></>}>
      {!data ? <Loading /> : (
        <div className="col" style={{ gap: 10 }}>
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
