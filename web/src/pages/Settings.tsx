import { useEffect, useMemo, useRef, useState } from "react";
import { api } from "../lib/api";
import { money } from "../lib/format";
import { navigate, onLink, useLocation } from "../lib/router";
import { pixCode } from "../lib/pix";
import { Chip, Field, Loading, PageHead, useAction, useData } from "../components/ui";
import { AbordagensPicker, MUDA } from "../components/Abordagens";
import { aplicarMarca, enderecoPublico, ESTILO_PADRAO, PADRAO, PALETAS, sobre, type Estilo } from "../lib/marca";
import { useAcesso, useApp } from "../App";
import type { Permissao } from "../lib/types";
import { useFotoPerfil } from "../components/Fotos";
import { BoasVindas, Retrato, tema } from "../components/Marca";
import type { AbordagemResumo, ConfirmarQuando, MensagemPadrao, PatientRow, PedidoDominio, Profile, SituacaoDominio, StatusPedido, VerificacaoDominio } from "../lib/types";
import { ConfigTranscricao } from "../components/Transcricao";
import Personalizar from "./Personalizar";
import { PlanoAba } from "./Plano";
import PedidosIA from "./PedidosIA";
import { SalaConfig } from "../components/Meet";
import { CalendarioConfig } from "../components/Calendario";
import ContratoModelo from "./ContratoModelo";
import { SegurancaAba } from "../components/Seguranca";
import { LembretesConfig } from "../components/Lembretes";
import { AvisosAparelho } from "../components/Avisos";
import { ConfigNotaFiscal } from "../components/NotaFiscal";
import { AsaasConfig } from "../components/PixAsaas";
import { EditorContrato, type EditorContratoApi } from "../components/EditorContrato";
import "../contrato.css";
import Equipe from "./Equipe";
import QuestionarioInicial from "./QuestionarioInicial";

const DIAS = ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"];

// the tabs a member of the team reaches, by the switch that covers each (app/equipe.py); the others are the master's
const ABA_EQUIPE: Record<string, Permissao> = { personalizar: "site", aparencia: "site", layout: "site", mensagens: "mensagens", atendimento: "configuracoes",
  questionario: "configuracoes", contrato: "configuracoes", pagamentos: "configuracoes" };

export default function Settings() {
  const loc = useLocation();
  const acesso = useAcesso();
  // Segurança is the member's own account (the authenticator app): every member has it
  const podeAba = (k: string) => !acesso.membro || k === "seguranca" || (k in ABA_EQUIPE && acesso.pode(ABA_EQUIPE[k]));
  const pedida = loc.params.get("aba") ?? "consultorio";
  const primeira = acesso.membro ? Object.keys(ABA_EQUIPE).find((k) => acesso.pode(ABA_EQUIPE[k])) ?? "seguranca" : "consultorio";
  const aba = podeAba(pedida) ? pedida : primeira;
  const { cobranca } = useApp();
  const { data } = useData<Profile>("/profile");
  const act = useAction();
  const [f, setF] = useState<Profile | null>(null);
  const [apagar, setApagar] = useState(false);
  const { data: cat } = useData<AbordagemResumo[]>(aba === "abordagens" ? "/abordagens" : null);
  const { data: pts } = useData<PatientRow[]>(aba === "abordagens" ? "/patients" : null);
  useEffect(() => { if (data) setF(data); }, [data]);
  // colours repaint the whole app while they are being picked; leaving without saving puts the saved ones back
  useEffect(() => { if (f) aplicarMarca(f); }, [f?.cor, f?.cor_escura, JSON.stringify(f?.estilo ?? null)]);  // eslint-disable-line react-hooks/exhaustive-deps
  const salvo = useRef(data);
  salvo.current = data;
  useEffect(() => () => { if (salvo.current) aplicarMarca(salvo.current); }, []);
  // on a phone the tabs slide sideways in one line: the one open comes into view
  useEffect(() => { document.querySelector('.toggle-row[role="tablist"] .opt.on')?.scrollIntoView({ block: "nearest", inline: "center" }); }, [aba, !!f]);
  if (!f) return <Loading />;
  const set = <K extends keyof Profile>(k: K, v: Profile[K]) => setF((x) => (x ? { ...x, [k]: v } : x));
  // the contract has its own tab and its own saving: an old copy here must not overwrite it
  const save = (msg = "Configurações salvas.") => act(() => api.put("/profile", { ...f, contrato_texto: undefined }), msg);
  const tabs = ([["consultorio", "Clínica"], ["personalizar", "Personalizar com IA"], ["aparencia", "Aparência"], ["layout", "Layout"], ["endereco", "Endereço"], ["mensagens", "Mensagens"], ["abordagens", "Abordagens"], ["atendimento", "Atendimento"], ["questionario", "Questionário inicial"], ["contrato", "Contrato"], ["transcricao", "Transcrição"], ["pagamentos", "Pagamentos"], ["nota-fiscal", "Nota fiscal"], ["equipe", "Equipe"], ...(cobranca ? [["plano", "Plano"]] : []), ["ia", "Pedidos de IA"], ["seguranca", "Segurança"], ["dados", "Dados"]] as [string, string][])
    .filter(([k]) => podeAba(k));
  const intervalo = f.horarios.intervalo.length === 2;

  return (
    <>
      <PageHead eyebrow="Clínica" title="Configurações" sub="Seus dados profissionais, a aparência e as mensagens da clínica, horários, valores e Pix." />
      <div className="toggle-row" role="tablist">
        {tabs.map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={aba === k} className={`opt ${aba === k ? "on" : ""}`} onClick={() => navigate(`/configuracoes${k === "consultorio" ? "" : `?aba=${k}`}`, true)}>{l}</button>)}
      </div>

      {aba === "consultorio" && (
        <section className="card" style={{ maxWidth: 720 }}>
          <div className="form">
            <Field label="Nome profissional" hint="Como aparece nas mensagens, nos recibos e para o paciente."><input className="input" value={f.nome} onChange={(e) => set("nome", e.target.value)} placeholder="Seu nome" autoFocus={!f.nome} /></Field>
            <div className="two">
              <Field label="CRP" hint="Região e número, por exemplo 06/123456."><input className="input" value={f.crp} onChange={(e) => set("crp", e.target.value)} /></Field>
              <Field label="Abordagens" hint="Aparece para o paciente. Para mudar, use a aba Abordagens.">
                <button type="button" className="input" style={{ textAlign: "left", cursor: "pointer" }} onClick={() => navigate("/configuracoes?aba=abordagens", true)}>{f.abordagem || "Escolher"}</button>
              </Field>
            </div>
            <div className="two">
              <Field label="E-mail profissional"><input className="input" type="email" value={f.email} onChange={(e) => set("email", e.target.value)} /></Field>
              <Field label="WhatsApp da clínica"><input className="input" value={f.telefone} inputMode="tel" onChange={(e) => set("telefone", e.target.value)} /></Field>
            </div>
            <div><button type="button" className="btn primary" onClick={() => save()}>Salvar</button></div>
          </div>
          <p className="small muted" style={{ marginTop: 14 }}>O atendimento online segue a Resolução CFP 09/2024, que não exige mais o cadastro no e-Psi. O CRP precisa estar ativo.</p>
        </section>
      )}

      {aba === "personalizar" && <Personalizar />}
      {aba === "aparencia" && <Aparencia f={f} set={set} save={save} />}
      {aba === "layout" && <Layout f={f} set={set} save={save} />}
      {aba === "endereco" && <Endereco f={f} onTrocado={(p) => setF(p)} />}
      {aba === "mensagens" && <LembretesConfig />}
      {aba === "mensagens" && <Mensagens f={f} set={set} save={save} />}

      {aba === "abordagens" && (() => {
        const saem = (pts ?? []).filter((p) => !f.abordagens.includes(p.abordagem));
        const principal = cat?.find((a) => a.chave === f.abordagens[0]);
        return (
          <section className="card col" style={{ gap: 14 }}>
            <div className="col" style={{ gap: 4 }}>
              <h2 className="h3">As abordagens da clínica</h2>
              <p className="small muted">Cada paciente é atendido numa delas, escolhida no cadastro dele. A principal é a que os pacientes novos recebem.</p>
            </div>
            {cat ? <AbordagensPicker catalogo={cat} value={f.abordagens} onChange={(v) => set("abordagens", v)} /> : <Loading />}
            {cat?.some((a) => a.wiki) && (
              <p className="small">Wiki: {cat.filter((a) => a.wiki).map((a, i) => <span key={a.chave}>{i > 0 && ", "}<a href={`/abordagens/${a.chave}`} onClick={onLink(`/abordagens/${a.chave}`)}>{a.curto}</a></span>)}. A história, os conceitos e o que a pesquisa mostra.</p>
            )}
            <ul className="small" style={{ margin: 0, paddingLeft: 18, display: "grid", gap: 4 }}>
              {MUDA.map(([t, d]) => <li key={t}><b>{t}:</b> {d}.</li>)}
            </ul>
            {saem.length > 0 && f.abordagens.length > 0 && (
              <div className="note small">{saem.length === 1 ? `${saem[0].nome} está` : `${saem.length} pacientes estão`} numa abordagem que você tirou e {saem.length === 1 ? "passa" : "passam"} para {principal?.curto} ao salvar. O prontuário e os registros continuam como estão.</div>
            )}
            <div><button type="button" className="btn primary" disabled={f.abordagens.length === 0} onClick={() => save("Abordagens salvas.")}>Salvar abordagens</button></div>
          </section>
        );
      })()}

      {aba === "atendimento" && (
        <section className="card" style={{ maxWidth: 720 }}>
          <div className="form">
            <div className="two">
              <Field label="Valor padrão da sessão (R$)" hint="Cada paciente pode ter o seu."><input className="input" type="number" min={0} step={5} value={f.valor_sessao} onChange={(e) => set("valor_sessao", Number(e.target.value))} /></Field>
              <Field label="Duração da sessão (minutos)"><input className="input" type="number" min={20} step={5} value={f.duracao} onChange={(e) => set("duracao", Number(e.target.value))} /></Field>
            </div>
            <Field label="Cancelamento sem cobrança até" hint="Quando o paciente desmarca com menos tempo, a sessão continua cobrada.">
              <select className="input" value={f.antecedencia_cancelamento} onChange={(e) => set("antecedencia_cancelamento", Number(e.target.value))}>
                {[0, 12, 24, 48].map((h) => <option key={h} value={h}>{h === 0 ? "Sem regra" : `${h} horas antes`}</option>)}
              </select>
            </Field>
            <Field label="Antecedência para marcar e remarcar" hint="O paciente remarca sozinho pelo celular, e quem chega pela sua página escolhe um horário livre, sempre com pelo menos este tempo.">
              <select className="input" value={f.antecedencia_agendamento} onChange={(e) => set("antecedencia_agendamento", Number(e.target.value))}>
                {[2, 12, 24, 48, 72].map((h) => <option key={h} value={h}>{h} horas</option>)}
              </select>
            </Field>
            <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}>
              <span style={{ color: "var(--muted)" }}>Dias de atendimento</span>
              <div className="toggle-row">
                {DIAS.map((d, i) => {
                  const on = f.horarios.dias.includes(i);
                  return <button key={d} type="button" aria-pressed={on} className={`opt ${on ? "on" : ""}`}
                    onClick={() => set("horarios", { ...f.horarios, dias: on ? f.horarios.dias.filter((x) => x !== i) : [...f.horarios.dias, i].sort() })}>{d}</button>;
                })}
              </div>
            </fieldset>
            <div className="two">
              <Field label="Primeira sessão às"><input className="input" type="time" value={f.horarios.inicio} onChange={(e) => set("horarios", { ...f.horarios, inicio: e.target.value })} /></Field>
              <Field label="Última termina às"><input className="input" type="time" value={f.horarios.fim} onChange={(e) => set("horarios", { ...f.horarios, fim: e.target.value })} /></Field>
            </div>
            <label className="row" style={{ gap: 10, fontSize: 14 }}>
              <input type="checkbox" className="switch" checked={intervalo} onChange={(e) => set("horarios", { ...f.horarios, intervalo: e.target.checked ? ["12:00", "13:00"] : [] })} />
              Intervalo para almoço
            </label>
            {intervalo && (
              <div className="two">
                <Field label="Das"><input className="input" type="time" value={f.horarios.intervalo[0]} onChange={(e) => set("horarios", { ...f.horarios, intervalo: [e.target.value, f.horarios.intervalo[1] as string] })} /></Field>
                <Field label="Até"><input className="input" type="time" value={f.horarios.intervalo[1]} onChange={(e) => set("horarios", { ...f.horarios, intervalo: [f.horarios.intervalo[0] as string, e.target.value] })} /></Field>
              </div>
            )}
            <p className="small muted">O contrato com o paciente usa a duração e a regra de cancelamento daqui. <a href="/configuracoes?aba=contrato" onClick={onLink("/configuracoes?aba=contrato")}>Ver o contrato</a></p>
            <div><button type="button" className="btn primary" onClick={() => save()}>Salvar</button></div>
          </div>
        </section>
      )}

      {aba === "atendimento" && <SalaConfig />}
      {aba === "atendimento" && <AvisosAparelho papel="psi" />}
      {aba === "atendimento" && acesso.master && <CalendarioConfig />}

      {aba === "questionario" && <QuestionarioInicial />}
      {aba === "contrato" && <ContratoModelo />}
      {aba === "transcricao" && <ConfigTranscricao />}
      {aba === "plano" && cobranca && <PlanoAba />}
      {aba === "seguranca" && <SegurancaAba />}
      {aba === "nota-fiscal" && <ConfigNotaFiscal />}
      {aba === "equipe" && <Equipe />}
      {aba === "ia" && <PedidosIA />}

      {aba === "pagamentos" && (
        <section className="card" style={{ maxWidth: 720 }}>
          <div className="form">
            <Field label="Chave Pix" hint="CPF, CNPJ, e-mail, celular com +55 ou chave aleatória. Use uma chave só para a clínica."><input className="input" value={f.chave_pix} onChange={(e) => set("chave_pix", e.target.value)} /></Field>
            <Field label="Cidade" hint="Vai no código Pix, junto com o seu nome."><input className="input" value={f.cidade} onChange={(e) => set("cidade", e.target.value)} placeholder="São Paulo" /></Field>
            {f.chave_pix && (
              <Field label={`Código de teste, ${money(f.valor_sessao)}`} hint="Cole no app do banco para conferir o nome e a chave antes de mandar para pacientes.">
                <div className="code">{pixCode({ chave: f.chave_pix, nome: f.nome, cidade: f.cidade, valor: f.valor_sessao })}</div>
              </Field>
            )}
            <div><button type="button" className="btn primary" onClick={() => save("Chave Pix salva.")}>Salvar</button></div>
          </div>
        </section>
      )}
      {aba === "pagamentos" && acesso.master && <AsaasConfig />}

      {aba === "dados" && (
        <section className="card col" style={{ maxWidth: 720, gap: 14 }}>
          <div>
            <h2 className="h3" style={{ marginBottom: 6 }}>Onde ficam os dados</h2>
            <p className="small">Os pacientes, prontuários e pagamentos desta clínica ficam num arquivo só dela, separado das outras clínicas do Navid, num disco criptografado em São Paulo, com uma cópia por dia e uma cópia cifrada toda noite fora dele.</p>
          </div>
          <div>
            <h2 className="h3" style={{ marginBottom: 6 }}>Começar de novo</h2>
            <p className="small muted">Apaga os pacientes, sessões, prontuários, tarefas, pagamentos e lançamentos do fluxo de caixa, as importações de dados e os acessos dos pacientes. O seu nome, CRP, foto, cores, mensagens, horários e custos ficam.</p>
          </div>
          {!apagar ? (
            <div className="row wrap">
              <button type="button" className="btn" onClick={() => setApagar(true)}>Apagar todos os pacientes</button>
            </div>
          ) : (
            <div className="confirm">
              <span className="small">Apagar todos os pacientes, sessões, prontuários e pagamentos desta clínica? Isso não tem volta.</span>
              <div className="row">
                <button type="button" className="btn sm danger" onClick={async () => { if (await act(() => api.post("/reset", {}), "Pronto. A clínica está vazia.")) { setApagar(false); navigate("/"); } }}>
                  Apagar tudo</button>
                <button type="button" className="btn sm ghost" onClick={() => setApagar(false)}>Cancelar</button>
              </div>
            </div>
          )}
        </section>
      )}
    </>
  );
}

type SetF = <K extends keyof Profile>(k: K, v: Profile[K]) => void;

/** Name, photo, colours and words: what turns the platform into this psychologist's consultório. */
function Aparencia({ f, set, save }: { f: Profile; set: SetF; save: (msg?: string) => void }) {
  const { reloadOv } = useApp();
  const [copiado, setCopiado] = useState(false);
  const link = enderecoPublico(f.slug, f.dominio);
  const nomeC = f.nome_consultorio.trim() || f.nome || "Sua clínica";
  const cor = f.cor || PADRAO.cor, escura = f.cor_escura || PADRAO.cor_escura;
  // each picture is cropped (components/Fotos.tsx) and saved at once; the form keeps the same value, so "Salvar" never undoes it
  const icone = useFotoPerfil("foto", (dados, t) => { set("foto", dados); if (dados) set("foto_tipo", t); reloadOv(); }, [cor, escura]);
  const psi = useFotoPerfil("foto_psi", (dados) => { set("foto_psi", dados); reloadOv(); }, [cor, escura]);
  return (
    <>
    <section className="card ia-convite" aria-label="Personalizar com IA">
      <div className="col" style={{ gap: 4 }}>
        <h2 className="h3">Montar com IA a partir do seu site antigo</h2>
        <p className="small muted">Mande prints do site ou dos posts, o logo e fotos do espaço. A IA propõe cores, letras, capa e textos, e você vê a prévia antes de aplicar.</p>
      </div>
      <button type="button" className="btn primary" onClick={() => navigate("/configuracoes?aba=personalizar", true)}>Personalizar com IA</button>
    </section>
    <div className="grid g-wide" style={{ alignItems: "start" }}>
      <section className="card col" style={{ gap: 18 }}>
        <div className="form">
          <Field label="Nome da clínica" hint="Aparece no menu, no convite, no celular do paciente e nas mensagens. Vazio: aparece o seu nome.">
            <input className="input" value={f.nome_consultorio} maxLength={80} onChange={(e) => set("nome_consultorio", e.target.value)} placeholder={`Clínica ${f.nome}`} />
          </Field>
          <div className="field">
            <span>Ícone da clínica</span>
            <div className="row wrap" style={{ gap: 14 }}>
              <Retrato m={{ foto: f.foto, foto_tipo: f.foto_tipo, nome_consultorio: nomeC }} size={72} />
              <div className="col" style={{ gap: 6 }}>
                <div className="row wrap">
                  <button type="button" className="btn" onClick={() => icone.escolher("foto")}>{f.foto && f.foto_tipo !== "logo" ? "Trocar foto" : "Enviar foto"}</button>
                  <button type="button" className="btn" onClick={() => icone.escolher("logo")}>{f.foto && f.foto_tipo === "logo" ? "Trocar logo" : "Enviar logo"}</button>
                  {f.foto && icone.podeAjustar && <button type="button" className="btn" onClick={() => icone.ajustar(f.foto_tipo === "logo" ? "logo" : "foto")}>Ajustar o recorte</button>}
                  {f.foto && <button type="button" className="btn ghost" onClick={icone.tirar}>Tirar</button>}
                </div>
                <span className="hint">Aparece no menu, no convite e na página da clínica. Antes de salvar, você posiciona e dá zoom. Logo: um quadrado de 512 px com o fundo transparente. Foto: vira um círculo. Sem imagem, aparecem as iniciais.</span>
              </div>
              {icone.elemento}
            </div>
          </div>
          <div className="field">
            <span>Sua foto</span>
            <div className="row wrap" style={{ gap: 14 }}>
              {f.foto_psi ? <img className="foto-psi-mini" src={f.foto_psi} alt="A sua foto" style={{ width: 72 }} /> : <span className="retrato ini" style={{ width: 72, height: 72, fontSize: 27 }} aria-hidden>{(f.nome || "?")[0].toUpperCase()}</span>}
              <div className="col" style={{ gap: 6 }}>
                <div className="row wrap">
                  <button type="button" className="btn" onClick={() => psi.escolher()}>{f.foto_psi ? "Trocar a sua foto" : "Enviar a sua foto"}</button>
                  {f.foto_psi && psi.podeAjustar && <button type="button" className="btn" onClick={() => psi.ajustar()}>Ajustar o recorte</button>}
                  {f.foto_psi && <button type="button" className="btn ghost" onClick={psi.tirar}>Tirar</button>}
                </div>
                <span className="hint">O paciente vê o seu rosto ao lado do seu nome: no convite, na mensagem de boas-vindas, na página e no site. Retrato 4:5, em 800 × 1000. Fica salva na hora.</span>
              </div>
              {psi.elemento}
            </div>
          </div>
          <div className="field">
            <span>Cores</span>
            <div className="lp-swatches" role="radiogroup" aria-label="Combinações prontas">
              {PALETAS.map((x) => {
                const on = x.cor.toLowerCase() === cor.toLowerCase() && x.cor_escura.toLowerCase() === escura.toLowerCase();
                return <button key={x.nome} type="button" role="radio" aria-checked={on} title={x.nome}
                  onClick={() => { set("cor", x.cor); set("cor_escura", x.cor_escura); }}
                  style={{ background: `linear-gradient(135deg, ${x.cor} 0 55%, ${x.cor_escura} 55% 100%)` }}><span className="sr-only">{x.nome}</span></button>;
              })}
            </div>
            <div className="two" style={{ marginTop: 8 }}>
              <label className="cor-campo"><input type="color" value={cor} onChange={(e) => set("cor", e.target.value)} /><span><b>Cor de destaque</b><span className="hint">{cor.toUpperCase()}, botões da sala, avisos, marcadores</span></span></label>
              <label className="cor-campo"><input type="color" value={escura} onChange={(e) => set("cor_escura", e.target.value)} /><span><b>Cor do menu</b><span className="hint">{escura.toUpperCase()}, menu lateral e cartões escuros</span></span></label>
            </div>
            {sobre(escura) !== "#FFFFFF" && <span className="small" style={{ color: "var(--warn)" }}>A cor do menu está clara: o texto do menu é claro e pode ficar difícil de ler. Escolha um tom mais escuro.</span>}
          </div>
          <Field label="Apresentação" hint="Na página da clínica e no convite. Quem você atende, como, em que horários.">
            <textarea className="input" rows={4} maxLength={1200} value={f.apresentacao} onChange={(e) => set("apresentacao", e.target.value)}
              placeholder="Atendo adolescentes e adultos, online, de segunda a sexta. Trabalho com..." />
          </Field>
          <Field label="Mensagem de boas-vindas" hint="O paciente lê ao abrir o convite e no início do espaço dele.">
            <textarea className="input" rows={3} maxLength={600} value={f.boas_vindas} onChange={(e) => set("boas_vindas", e.target.value)}
              placeholder="Que bom que você chegou. Aqui ficam nossas sessões e o que combinarmos entre elas." />
          </Field>
          <div className="row wrap">
            <button type="button" className="btn primary" onClick={() => save("Aparência salva.")}>Salvar aparência</button>
            {(f.cor || f.cor_escura) && <button type="button" className="btn ghost" onClick={() => { set("cor", ""); set("cor_escura", ""); }}>Voltar ao amarelo e grafite</button>}
          </div>
        </div>
      </section>
      <section className="col" style={{ gap: 14, position: "sticky", top: 90 }}>
        <div className="card col" style={{ gap: 8 }}>
          <h2 className="h3">Página da sua clínica</h2>
          <p className="small muted">Os pacientes entram por aqui. Dá para pôr na bio do Instagram ou no cartão.</p>
          <div className="invite-link"><div className="code">{link}</div></div>
          <div className="row wrap">
            <button type="button" className="btn sm" onClick={async () => { try { await navigator.clipboard.writeText(link); setCopiado(true); window.setTimeout(() => setCopiado(false), 2000); } catch { /* the link is on screen to select */ } }}>{copiado ? "Copiado" : "Copiar link"}</button>
            <a className="btn sm ghost" href={`/c/${f.slug}`} target="_blank" rel="noreferrer">Abrir numa aba</a>
          </div>
        </div>
        <div className="lp-phone-mock" style={{ ...tema({ cor, cor_escura: escura }), maxWidth: 340 }} aria-label="Prévia do convite no celular do paciente">
          <div className="lp-pm-head"><Retrato m={{ foto: f.foto, foto_tipo: f.foto_tipo, nome_consultorio: nomeC }} size={40} /><b>{nomeC}</b></div>
          <div className="lp-pm-card">
            <b style={{ fontFamily: "var(--font-display)", fontSize: 21, fontWeight: 500 }}>Olá, Marina</b>
            <p className="small">{f.nome || "Você"} convidou você para a Navid Plataforma de Psicologia.</p>
            <BoasVindas m={f} style={{ fontSize: 14 }} />
            {f.apresentacao && <p className="small muted" style={{ whiteSpace: "pre-wrap" }}>{f.apresentacao.slice(0, 220)}{f.apresentacao.length > 220 ? " (continua)" : ""}</p>}
            <span className="lp-pm-btn" style={{ background: escura, color: sobre(escura) }}>Criar conta e entrar</span>
          </div>
          <span className="lp-pm-foot">Navid Plataforma de Psicologia</span>
        </div>
      </section>
    </div>
    </>
  );
}

/** The words of every message the consultório sends, each with a preview for an example patient. */
/** One choice among a few, each shown as a small sample of what it does. */
function Escolha<K extends keyof Estilo>({ f, set, chave, titulo, dica, opcoes }: {
  f: Profile; set: SetF; chave: K; titulo: string; dica: string; opcoes: { v: Estilo[K]; nome: string; desc: string; amostra?: React.ReactNode }[];
}) {
  const atual = (f.estilo ?? ESTILO_PADRAO)[chave];
  return (
    <fieldset className="lay-grupo">
      <legend>{titulo}</legend>
      <span className="hint">{dica}</span>
      <div className="lay-opcoes" role="radiogroup" aria-label={titulo}>
        {opcoes.map((o) => (
          <button key={o.v} type="button" role="radio" aria-checked={atual === o.v} className={`lay-op ${atual === o.v ? "on" : ""}`}
            onClick={() => set("estilo", { ...ESTILO_PADRAO, ...f.estilo, [chave]: o.v })}>
            {o.amostra}
            <b>{o.nome}</b>
            <span className="tiny muted">{o.desc}</span>
          </button>
        ))}
      </div>
    </fieldset>
  );
}

const FONTES: Record<Estilo["fonte"], string> = {
  atual: '"Inter Tight", system-ui, sans-serif',
  editorial: '"Newsreader", Georgia, serif',
  moderna: '"IBM Plex Sans", system-ui, sans-serif',
  classica: 'Georgia, "Iowan Old Style", "Palatino Linotype", serif',
  sistema: "system-ui, -apple-system, \"Segoe UI\", Roboto, sans-serif",
};

/** Everything about the look besides colours and pictures: type, corners, density, menu, public page, patient theme. */
function Layout({ f, set, save }: { f: Profile; set: SetF; save: (msg?: string) => void }) {
  const amostraFonte = (k: Estilo["fonte"]) => <span className="lay-amostra" style={{ fontFamily: FONTES[k] }}>Aa Clínica</span>;
  const amostraCanto = (r: string) => <span className="lay-canto" style={{ borderRadius: r }} aria-hidden />;
  return (
    <section className="card col" style={{ gap: 22, maxWidth: 860 }}>
      <div className="col" style={{ gap: 4 }}>
        <h2 className="h3">Layout da clínica</h2>
        <p className="small muted">Muda na hora, para você ver. Vale para o seu painel, o celular do paciente, o convite e a página da clínica. Salve para guardar.</p>
      </div>
      <Escolha f={f} set={set} chave="fonte" titulo="Letra dos títulos" dica="O texto corrido continua na letra de leitura do app."
        opcoes={[
          { v: "atual", nome: "Atual", desc: "Sem serifa, firme e leve. A padrão.", amostra: amostraFonte("atual") },
          { v: "editorial", nome: "Editorial", desc: "Serifada e elegante.", amostra: amostraFonte("editorial") },
          { v: "moderna", nome: "Moderna", desc: "Sem serifa, direta.", amostra: amostraFonte("moderna") },
          { v: "classica", nome: "Clássica", desc: "Serifada tradicional.", amostra: amostraFonte("classica") },
          { v: "sistema", nome: "Do aparelho", desc: "A letra do celular ou do computador, em tudo.", amostra: amostraFonte("sistema") },
        ]} />
      <Escolha f={f} set={set} chave="cantos" titulo="Cantos" dica="Botões, cartões e campos."
        opcoes={[
          { v: "suaves", nome: "Suaves", desc: "Levemente arredondados.", amostra: amostraCanto("10px") },
          { v: "retos", nome: "Retos", desc: "Sóbrio, quase quadrado.", amostra: amostraCanto("3px") },
          { v: "redondos", nome: "Redondos", desc: "Botões em pílula, mais acolhedor.", amostra: amostraCanto("18px") },
        ]} />
      <Escolha f={f} set={set} chave="densidade" titulo="Espaçamento" dica="Compacto mostra mais coisas por tela."
        opcoes={[
          { v: "confortavel", nome: "Confortável", desc: "Mais respiro entre os blocos." },
          { v: "compacta", nome: "Compacto", desc: "Mais informação de uma vez." },
        ]} />
      <Escolha f={f} set={set} chave="menu" titulo="Menu lateral" dica="O escuro usa a cor do menu escolhida em Aparência."
        opcoes={[
          { v: "escuro", nome: "Escuro", desc: "Na sua cor escura.", amostra: <span className="lay-menu" style={{ background: f.cor_escura || PADRAO.cor_escura }} aria-hidden /> },
          { v: "claro", nome: "Claro", desc: "Da cor da página, com o destaque na sua cor.", amostra: <span className="lay-menu claro" aria-hidden /> },
        ]} />
      <Escolha f={f} set={set} chave="pagina" titulo="Página da clínica" dica="A página do link na bio, onde os pacientes chegam."
        opcoes={[
          { v: "capa", nome: "Com capa", desc: "Uma faixa na sua cor escura no topo." },
          { v: "simples", nome: "Simples", desc: "Sem faixa, só a foto, o nome e o texto." },
        ]} />
      <Escolha f={f} set={set} chave="tema_paciente" titulo="Tema para o paciente" dica="O paciente ainda pode trocar no próprio celular."
        opcoes={[
          { v: "aparelho", nome: "Do aparelho", desc: "Claro ou escuro, como o celular dele." },
          { v: "claro", nome: "Sempre claro", desc: "Fundo claro." },
          { v: "escuro", nome: "Sempre escuro", desc: "Fundo escuro, mais discreto à noite." },
        ]} />
      <div className="row wrap" style={{ gap: 10 }}>
        <button type="button" className="btn primary" onClick={() => save("Layout salvo.")}>Salvar layout</button>
        <button type="button" className="btn ghost" onClick={() => set("estilo", { ...ESTILO_PADRAO })}>Voltar ao padrão</button>
        <a className="btn ghost" href={enderecoPublico(f.slug, f.dominio)} target="_blank" rel="noreferrer">Ver a página da clínica</a>
      </div>
    </section>
  );
}

/** The consultório's address: the link in the bio, in the invites and, on Navid's own domain, its subdomain. */
function Endereco({ f, onTrocado }: { f: Profile; onTrocado: (p: Profile) => void }) {
  const act = useAction();
  const [novo, setNovo] = useState(f.slug);
  useEffect(() => { setNovo(f.slug); }, [f.slug]);  // after a change, the field shows the address as it was saved
  const [check, setCheck] = useState<{ slug: string; livre: boolean; motivo: string } | null>(null);
  const [copiado, setCopiado] = useState(false);
  const limpo = novo.trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9-]+/g, "-").replace(/^-+/, "");
  useEffect(() => {
    if (limpo === f.slug) { setCheck(null); return; }
    const t = window.setTimeout(() => { api.get<{ slug: string; livre: boolean; motivo: string }>(`/endereco/disponivel?slug=${encodeURIComponent(limpo)}`).then(setCheck, () => setCheck(null)); }, 350);
    return () => window.clearTimeout(t);
  }, [limpo, f.slug]);
  const atual = enderecoPublico(f.slug, f.dominio);
  const prefixo = f.dominio ? "" : `${location.host}/c/`;
  const sufixo = f.dominio ? `.${f.dominio}` : "";
  const trocar = async () => {
    const r = await act(() => api.post<Profile>("/endereco", { slug: limpo }), "Endereço trocado. O antigo continua levando para o novo.");
    if (r) onTrocado(r);
  };
  const copiar = async () => {
    try { await navigator.clipboard.writeText(atual); setCopiado(true); window.setTimeout(() => setCopiado(false), 2000); } catch { /* the address stays selectable on screen */ }
  };
  return (
    <div className="col" style={{ gap: 18, maxWidth: 720 }}>
    <section className="card col" style={{ gap: 18 }}>
      <div className="col" style={{ gap: 4 }}>
        <h2 className="h3">O endereço da sua clínica</h2>
        <p className="small muted">É o link da bio do Instagram, do cartão e de cada convite. Os pacientes entram por ele.</p>
      </div>
      <div className="row wrap" style={{ gap: 10 }}>
        <code className="end-atual">{atual}</code>
        <button type="button" className="btn sm" onClick={copiar}>{copiado ? "Copiado" : "Copiar"}</button>
        <a className="btn sm ghost" href={atual} target="_blank" rel="noreferrer">Abrir</a>
      </div>
      <label className="field">
        <span>Novo endereço</span>
        <div className="end-campo">
          {prefixo && <span className="end-fixo">{prefixo}</span>}
          <input id="novo-endereco" className="input" value={novo} maxLength={40} spellCheck={false} autoCapitalize="none" onChange={(e) => setNovo(e.target.value)} aria-describedby="end-status" />
          {sufixo && <span className="end-fixo">{sufixo}</span>}
        </div>
        <span id="end-status" className={`hint ${check && !check.livre ? "end-erro" : ""}`} role="status">
          {limpo === f.slug ? "Esse é o endereço atual." : !check ? "Conferindo..." : check.livre ? `Disponível: ${enderecoPublico(limpo, f.dominio)}` : check.motivo}
        </span>
      </label>
      <p className="small muted">De 3 a 40 letras minúsculas, números e hífen. Use o seu nome ou o da clínica, por exemplo gustavodaniel ou espaco-ipe. Quando você troca, o endereço antigo continua funcionando e leva para o novo, então convites e posts já enviados não quebram.</p>
      {!f.dominio && <p className="note brand small">Quando o Navid estiver no domínio próprio (por exemplo navid.com.br), este mesmo nome vira o seu subdomínio: <b>{limpo || f.slug}.navid.com.br</b>.</p>}
      <div><button type="button" className="btn primary" disabled={limpo === f.slug || !check?.livre} onClick={trocar}>Trocar endereço</button></div>
    </section>
    <DominioProprio f={f} atual={atual} />
    </div>
  );
}

const SITUACAO: Record<SituacaoDominio, [string, "ok" | "bad" | "warn"]> = { livre: ["Livre", "ok"], ocupado: ["Já tem dono", "bad"], incerto: ["Não deu para ver agora", "warn"] };
const PEDIDO_PSI: Record<StatusPedido, [string, "ok" | "bad" | "warn" | "brand" | "outline"]> = {
  novo: ["Recebido", "brand"], andamento: ["Em andamento", "warn"], concluido: ["Concluído", "ok"], recusado: ["Não deu certo", "bad"], cancelado: ["Cancelado", "outline"],
};

/** Ready-made names from the psychologist's own: helena.psc.br, consultoriohelena.com.br, helenapsicologia.com.br... */
function sugestoesDominio(nome: string, consultorio: string): string[] {
  const palavras = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().split(/[^a-z0-9]+/)
    .filter((w) => w.length > 1 && !["de", "da", "do", "das", "dos", "dra", "dr", "psi", "psicologa", "psicologo", "consultorio", "clinica", "espaco"].includes(w));
  const p = palavras(nome), c = palavras(consultorio);
  const [primeiro, ultimo] = [p[0], p.length > 1 ? p[p.length - 1] : ""];
  if (!primeiro) return [];
  const ideias = [`${primeiro}.psc.br`, `consultorio${primeiro}.com.br`, `${primeiro}psicologia.com.br`, ultimo && `${primeiro}${ultimo}.com.br`,
    ultimo && `${primeiro}${ultimo}.psc.br`, c.length > 0 && `${c.join("")}.com.br`];
  return [...new Set(ideias.filter((x): x is string => !!x && x.split(".")[0].length <= 26))].slice(0, 5);
}

/** A domain of their own: see whether it is free, and ask Navid's team to buy it or to point the one they have. */
function DominioProprio({ f, atual }: { f: Profile; atual: string }) {
  const act = useAction();
  const { data, error } = useData<{ pedidos: PedidoDominio[]; ligados: string[] }>("/dominio/pedidos");
  const [nome, setNome] = useState("");
  const [vistos, setVistos] = useState<Record<string, VerificacaoDominio>>({});
  const [vendo, setVendo] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [tipo, setTipo] = useState<"comprar" | "apontar">("comprar");
  const [outras, setOutras] = useState("");
  const [contato, setContato] = useState(f.telefone || "");
  const [obs, setObs] = useState("");
  const [outro, setOutro] = useState(false);
  const sugestoes = useMemo(() => sugestoesDominio(f.nome, f.nome_consultorio), [f.nome, f.nome_consultorio]);
  const r = vistos[nome.trim().toLowerCase()];
  const ver = async (alvo: string) => {
    if (!alvo.trim()) { setErro("Escreva o domínio que você quer."); return; }
    setVendo(alvo); setErro(null);
    try {
      const v = await api.get<VerificacaoDominio>(`/dominio/verificar?nome=${encodeURIComponent(alvo.trim())}`);
      setVistos((x) => ({ ...x, [v.dominio]: v }));
      setNome(v.dominio);
    } catch (e) { setErro((e as Error).message); } finally { setVendo(null); }
  };
  const pedir = async () => {
    if (!nome.trim()) { setErro("Escreva o domínio que você quer."); return; }
    const ok = await act(() => api.post("/dominio/pedidos", { dominio: nome.trim(), tipo, alternativas: outras.split(/[\s,;]+/).filter(Boolean), contato, observacao: obs }),
      "Pedido enviado. A equipe do Navid vai falar com você pelo WhatsApp.");
    if (ok) { setNome(""); setOutras(""); setObs(""); setErro(null); }
  };
  const ligados = data?.ligados ?? [];
  const pedidos = data?.pedidos ?? [];
  return (
    <section className="card col" style={{ gap: 18 }}>
      <div className="col" style={{ gap: 4 }}>
        <h2 className="h3">Domínio próprio</h2>
        <p className="small muted">O endereço <b>{atual.replace(/^https?:\/\//, "")}</b> continua funcionando. Com um domínio próprio, os pacientes também entram por um endereço só seu, como <b>consultoriohelena.com.br</b>.</p>
      </div>
      {ligados.length > 0 && (
        <ul className="dom-no-ar">
          {ligados.map((h) => <li key={h}><Chip tone="ok" dot>No ar</Chip><a href={`https://${h}`} target="_blank" rel="noreferrer">{h}</a></li>)}
        </ul>
      )}
      {ligados.length > 0 && !outro ? (
        <div><button type="button" className="btn" onClick={() => setOutro(true)}>Pedir outro domínio</button></div>
      ) : <>
      <div className="field">
        <span id="dom-rotulo">Domínio que você quer</span>
        <form className="dom-busca" onSubmit={(e) => { e.preventDefault(); ver(nome); }}>
          <input className="input" value={nome} onChange={(e) => setNome(e.target.value)} placeholder="consultoriohelena.com.br" aria-labelledby="dom-rotulo"
            spellCheck={false} autoCapitalize="none" autoComplete="off" />
          <button type="submit" className="btn" disabled={!!vendo}>{vendo && vendo === nome ? "Vendo..." : "Ver se está livre"}</button>
        </form>
        {erro && <span className="hint end-erro" role="alert">{erro}</span>}
      </div>
      {r && (
        <div className="dom-resultado" role="status">
          <span className="row wrap" style={{ gap: 8 }}><code>{r.dominio}</code><Chip tone={SITUACAO[r.situacao][1]} dot>{SITUACAO[r.situacao][0]}</Chip></span>
          <span className="small">{r.motivo}</span>
          <span className="tiny muted">Preço de referência: {r.preco}{r.preco.endsWith(".") ? "" : "."} {r.aviso}</span>
        </div>
      )}
      {sugestoes.length > 0 && (
        <div className="col" style={{ gap: 8 }}>
          <span className="small strong">Ideias a partir do seu nome</span>
          <ul className="dom-sugestoes">
            {sugestoes.map((s) => {
              const v = vistos[s];
              return (
                <li key={s}>
                  <code>{s}</code>
                  {v && <Chip tone={SITUACAO[v.situacao][1]}>{SITUACAO[v.situacao][0]}</Chip>}
                  <button type="button" className="btn sm" disabled={!!vendo} onClick={() => ver(s)}>{vendo === s ? "Vendo..." : "Ver"}</button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      <fieldset className="dom-tipo">
        <legend className="sr-only">Como você quer o domínio</legend>
        <label>
          <input type="radio" name="dom-tipo" checked={tipo === "comprar"} onChange={() => setTipo("comprar")} />
          <span className="col" style={{ gap: 2 }}><b>Quero que o Navid compre para mim</b><span className="tiny muted">A equipe registra no seu nome e liga à clínica.</span></span>
        </label>
        <label>
          <input type="radio" name="dom-tipo" checked={tipo === "apontar"} onChange={() => setTipo("apontar")} />
          <span className="col" style={{ gap: 2 }}><b>Já tenho esse domínio</b><span className="tiny muted">A equipe só aponta o domínio para a sua clínica no Navid.</span></span>
        </label>
      </fieldset>
      {tipo === "comprar" && (
        <div className="dom-precos">
          <span className="small strong">Quanto custa e de quem fica</span>
          <ul className="g-lista">
            <li><span>.com.br e .psc.br</span><b>R$ 40 por ano no Registro.br</b></li>
            <li><span>.com</span><b>Em torno de R$ 60 a R$ 90 por ano</b></li>
          </ul>
          <p className="tiny muted">O domínio fica no seu nome, com o seu CPF: ele é seu, mesmo se um dia você sair do Navid. O .psc.br é só para psicólogos.</p>
        </div>
      )}
      <div className="form">
        <div className="two">
          <Field label="WhatsApp para a equipe falar com você"><input className="input" inputMode="tel" value={contato} onChange={(e) => setContato(e.target.value)} placeholder="11987654321" /></Field>
          <Field label="Outras opções, se essa não der"><input className="input" value={outras} onChange={(e) => setOutras(e.target.value)} placeholder={sugestoes.slice(0, 2).join(", ") || "helena.psc.br"} spellCheck={false} autoCapitalize="none" /></Field>
        </div>
        <Field label="Observação">
          <textarea className="input" rows={2} maxLength={600} value={obs} onChange={(e) => setObs(e.target.value)}
            placeholder={tipo === "apontar" ? "Onde o domínio está registrado e se ele já tem e-mail funcionando." : "Alguma preferência? Conte aqui."} />
        </Field>
        <div><button type="button" className="btn primary" onClick={pedir}>Pedir para a equipe do Navid</button></div>
      </div>
      </>}
      {error && !data && <p className="small muted">Não deu para carregar os seus pedidos agora.</p>}
      {pedidos.length > 0 && (
        <div className="col" style={{ gap: 8 }}>
          <h3 className="small strong">Seus pedidos</h3>
          <ul className="dom-pedidos">
            {pedidos.map((p) => (
              <li key={p.id}>
                <span className="row wrap" style={{ gap: 8 }}><code>{p.dominio}</code><Chip tone={PEDIDO_PSI[p.status][1]}>{PEDIDO_PSI[p.status][0]}</Chip></span>
                <span className="tiny muted">{p.tipo === "comprar" ? "O Navid compra para você" : "Apontar o domínio que você já tem"}. Pedido em {p.criado_em.slice(8, 10)}/{p.criado_em.slice(5, 7)}/{p.criado_em.slice(0, 4)}.</span>
                {p.resposta && <p className="callout small"><b>Recado da equipe:</b> {p.resposta}</p>}
                {p.status === "novo" && <div><button type="button" className="btn sm ghost" onClick={() => act(() => api.del(`/dominio/pedidos/${p.id}`), "Pedido cancelado.")}>Cancelar pedido</button></div>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

const CONFIRMAR: Record<ConfirmarQuando, string> = { dia: "No dia da sessão", vespera: "Um dia antes", manha: "Sessões da manhã um dia antes, as outras no dia" };

function Mensagens({ f, set, save }: { f: Profile; set: SetF; save: (msg?: string) => void }) {
  const act = useAction();
  const { data } = useData<{ mensagens: MensagemPadrao[]; campos: Record<string, string> }>("/mensagens");
  const refs = useRef<Record<string, EditorContratoApi | null>>({});
  if (!data) return <Loading />;
  const psi = f.nome || "seu psicólogo";
  const exemplo: Record<string, string> = {
    nome: "Marina", psicologo: psi, Psicologo: psi, consultorio: f.nome_consultorio.trim() || psi, questionario: "PHQ-9",
    quando: "amanhã às 14:00", hora: "14:00", titulo: "Registro de pensamentos", descricao: "sessão de 05/10",
    pix: `Pix de ${money(f.valor_sessao)}${f.chave_pix ? ` para a chave ${f.chave_pix}` : ""}.`, link: enderecoPublico(f.slug, f.dominio, `/c/${f.slug}/convite/...`),
  };
  const preencher = (t: string) => t.replace(/\{(\w+)\}/g, (m, k: string) => exemplo[k] ?? m);
  // a text equal to the standard one is kept empty, so a better standard text later reaches this consultório too
  const mudar = (k: string, v: string, padrao: string) => set("mensagens", { ...f.mensagens, [k]: v.trim() === padrao.trim() ? "" : v });
  const rotulos: Record<string, string> = Object.fromEntries(Object.entries({ ...data.campos, Psicologo: data.campos.psicologo ?? "seu nome" })
    .map(([k, v]) => [k, v[0].toUpperCase() + v.slice(1)]));
  const quando = f.confirmar_quando ?? "manha";
  const confirmar = async (q: ConfirmarQuando) => {
    set("confirmar_quando", q);
    await act(() => api.put("/profile", { confirmar_quando: q }), "Pronto. As confirmações seguem essa regra.");
  };
  return (
    <>
    <section className="card col" style={{ gap: 10 }}>
      <div className="col" style={{ gap: 4 }}>
        <h2 className="h3">Como as mensagens chegam ao paciente</h2>
        <p className="small muted">Por enquanto, as mensagens saem do seu próprio WhatsApp. Cada dia, as que precisam ir aparecem nas Pendências da Visão geral com o botão Enviar pelo WhatsApp: ele abre a conversa com o texto pronto e você só aperta enviar.</p>
      </div>
      <div className="col" style={{ gap: 6 }} role="radiogroup" aria-label="Quando mandar a confirmação das sessões">
        <b className="small">Quando mandar a confirmação das sessões</b>
        {(Object.entries(CONFIRMAR) as [ConfirmarQuando, string][]).map(([k, nome]) => (
          <label key={k} className="row" style={{ gap: 8, fontSize: 14 }}>
            <input type="radio" name="confirmar_quando" checked={quando === k} onChange={() => confirmar(k)} />
            <span>{nome}{k === "manha" && <span className="small muted"> (sugerido: quem atende às 8h recebe a mensagem na véspera)</span>}</span>
          </label>
        ))}
      </div>
    </section>
    <section className="card col" style={{ gap: 6 }}>
      <div className="col" style={{ gap: 4, marginBottom: 6 }}>
        <h2 className="h3">As mensagens da clínica</h2>
        <p className="small muted">Os textos que o Navid prepara para cada paciente. As etiquetas, como Nome do paciente, viram os dados de cada um. Mude o que quiser ou deixe como está.</p>
      </div>
      {data.mensagens.map((m) => {
        const atual = f.mensagens[m.chave] ?? "";
        const usados = Object.keys(rotulos).filter((c) => m.padrao.includes(`{${c}}`));
        return (
          <div key={m.chave} className="msg-ed">
            <div className="row wrap" style={{ justifyContent: "space-between", gap: 8 }}>
              <span><b>{m.assunto}</b> <span className="small muted">{m.quando}</span></span>
              {atual && <button type="button" className="btn sm ghost" onClick={() => mudar(m.chave, "", m.padrao)}>Voltar ao texto padrão</button>}
            </div>
            <EditorContrato ref={(el) => { refs.current[m.chave] = el; }} valor={atual || m.padrao} onChange={(t) => mudar(m.chave, t, m.padrao)}
              campos={rotulos} blocos={{}} rotulo={m.assunto} />
            <div className="row wrap" style={{ gap: 6 }}>
              <span className="tiny muted">Pôr no texto:</span>
              {usados.map((c) => <button key={c} type="button" className="chip outline" style={{ cursor: "pointer" }} onClick={() => refs.current[m.chave]?.inserir(c)}>{rotulos[c]}</button>)}
            </div>
            <p className="msg-prev"><span className="tiny muted">Marina recebe:</span> {preencher(atual || m.padrao)}</p>
          </div>
        );
      })}
      <div style={{ marginTop: 8 }}><button type="button" className="btn primary" onClick={() => save("Mensagens salvas.")}>Salvar mensagens</button></div>
    </section>
    </>
  );
}
