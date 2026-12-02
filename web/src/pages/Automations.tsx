import { useEffect, useRef, useState } from "react";
import { Copy, Mail } from "lucide-react";
import { useAcesso, useApp } from "../App";
import { api } from "../lib/api";
import { DIAS, dm, first, hm, plural } from "../lib/format";
import { navigate, onLink, useLocation } from "../lib/router";
import { linkConfig, ondeConfig } from "../lib/configuracoes";
import { Chip, ErrorBox, Loading, PageHead, useData, useToast } from "../components/ui";
import type { Activity, Automation, Message, WhatsappConfig } from "../lib/types";
import { StatusWhatsapp } from "../components/Lembretes";
import { linkWhatsapp, numeroWhatsapp } from "../components/WhatsApp";
import { Icone } from "../components/Desenhos";
import { Vazio } from "../components/ui";

type Regra = Automation & { enviadas_30d: number; mensagens: { chave: string; assunto: string; previa: string }[] };
type Mensagem = Message & { enviada_em: string | null; email: string; telefone: string; email_status: "" | "enviando" | "enviado" | "falhou" | "sem_email" };

export default function Automations() {
  const loc = useLocation();
  // the activity record names what each patient did: for clinical access to every patient (app/equipe.py)
  const registro = useAcesso().clinico();
  const pedida = loc.params.get("aba") ?? "regras";
  const aba = pedida === "registro" && !registro ? "regras" : pedida;
  const tabs = ([["regras", "Regras"], ["mensagens", "Mensagens"], ["registro", "Registro de atividade"]] as [string, string][]).filter(([k]) => k !== "registro" || registro);
  // the same header as Financeiro: the title, the tabs right below (the arrows walk them, components/ui), then the tab
  return (
    <>
      <PageHead title="Automações" sub="O que a plataforma faz sozinha e as mensagens que ela prepara para os pacientes." />
      <div className="toggle-row" role="tablist" aria-label="Partes das Automações">
        {tabs.map(([k, l]) => <button key={k} id={`auto-aba-${k}`} type="button" role="tab" aria-selected={aba === k} aria-controls="auto-painel" className={`opt ${aba === k ? "on" : ""}`}
          onClick={() => navigate(`/automacoes${k === "regras" ? "" : `?aba=${k}`}`, true)}>{l}</button>)}
      </div>
      <div role="tabpanel" id="auto-painel" aria-labelledby={`auto-aba-${aba}`} className="col" style={{ gap: "inherit", minWidth: 0 }}>
        {aba === "regras" && <Rules />}
        {aba === "mensagens" && <Messages />}
        {aba === "registro" && <Log />}
      </div>
    </>
  );
}

/** Whether anything leaves by itself on this server: the same notice on Regras and Mensagens. */
function ComoSai() {
  const { data: zap } = useData<WhatsappConfig>("/whatsapp");
  if (!zap) return null;
  const config = linkConfig("mensagens");
  return (
    <div className="callout">
      {zap.ligado
        ? "Os lembretes e as cobranças saem sozinhos pelo WhatsApp do Navid para quem aceitou: em Mensagens, a etiqueta mostra se chegou. As outras mensagens ficam prontas em Mensagens, para você enviar pelo seu WhatsApp ou e-mail."
        : "Por enquanto, nenhuma mensagem sai sozinha pelo WhatsApp. Cada uma fica pronta em Mensagens, com o texto exato, para você enviar pelo seu WhatsApp ou e-mail. As de WhatsApp para pacientes aparecem também nas Pendências do dia."}
      {!zap.ligado && zap.servidor && <> Para os lembretes saírem sozinhos, <a href={config} onClick={onLink(config)}>ligue em {ondeConfig("mensagens")}</a>.</>}
    </div>
  );
}

// rules whose message goes to patients: turning one off says so, with a way back
const AO_PACIENTE = new Set(["lembrete", "questionario", "cobranca", "recibo", "espera", "followup", "pedido", "alta"]);

function Rules() {
  const { data, error, reload } = useData<Regra[]>("/automations");
  const [lista, setLista] = useState<Regra[] | null>(null);
  const [aberta, setAberta] = useState<string | null>(null);
  const toast = useToast();
  const ocupado = useRef(false);
  useEffect(() => { if (data) setLista(data); }, [data]);
  if (error && !lista) return <ErrorBox msg={error} retry={reload} />;
  if (!lista) return <Loading />;
  // the answer of the PATCH is the list itself: nothing else on the screen depends on it
  const mudar = async (a: Regra, ligada: boolean, desfazendo = false) => {
    if (ocupado.current) return;
    ocupado.current = true;
    setLista((xs) => xs && xs.map((x) => (x.chave === a.chave ? { ...x, ligada } : x)));
    try {
      setLista(await api.patch<Regra[]>(`/automations/${a.chave}`, { ligada }));
      if (desfazendo) toast(`Automação ligada de novo: ${a.titulo}.`);
      else if (ligada) toast(`Automação ligada: ${a.titulo}.`);
      else toast(`Automação desligada: ${a.titulo}.${AO_PACIENTE.has(a.chave) ? " As mensagens dela deixam de ser preparadas." : ""}`, false,
        { rotulo: "Desfazer", fazer: () => mudar(a, true, true) });
    } catch (e) {
      setLista((xs) => xs && xs.map((x) => (x.chave === a.chave ? { ...x, ligada: !ligada } : x)));
      toast((e as Error).message, true);
    } finally { ocupado.current = false; }
  };
  return (
    <>
      <ComoSai />
      <section className="card">
        <ul className="list auto-regras">
          {lista.map((a) => {
            const ver = aberta === a.chave;
            return (
              <li key={a.chave}>
                <div className="auto-regra">
                  <label htmlFor={`r-${a.chave}`} className="col grow" style={{ gap: 2, cursor: "pointer" }}>
                    <b style={{ fontWeight: 600 }}>{a.titulo}</b>
                    <span className="small muted">{a.descricao}</span>
                  </label>
                  <input id={`r-${a.chave}`} className="switch" type="checkbox" checked={a.ligada} onChange={(e) => mudar(a, e.target.checked)} />
                </div>
                {(a.mensagens.length > 0 || a.envios_30d > 0) && (
                  <div className="auto-regra-pe">
                    {a.envios_30d > 0 && (
                      <span className="tiny muted">{plural(a.envios_30d, "mensagem preparada", "mensagens preparadas")} em 30 dias,{" "}
                        {a.enviadas_30d ? `${a.enviadas_30d} ${a.enviadas_30d === 1 ? "enviada" : "enviadas"}` : "nenhuma enviada"}</span>
                    )}
                    {a.mensagens.length > 0 && (
                      <button type="button" className="linkbtn" aria-expanded={ver} aria-controls={`r-msg-${a.chave}`} onClick={() => setAberta(ver ? null : a.chave)}>
                        {a.mensagens.length > 1 ? (ver ? "Esconder as mensagens" : "Ver as mensagens") : ver ? "Esconder a mensagem" : "Ver a mensagem"}
                      </button>
                    )}
                  </div>
                )}
                {ver && (
                  <div id={`r-msg-${a.chave}`} className="auto-regra-msgs">
                    {a.mensagens.map((m) => {
                      const editar = `/configuracoes?aba=mensagens#msg-${m.chave}`;
                      return (
                        <div key={m.chave} className="col" style={{ gap: 6 }}>
                          <p className="msg-prev" style={{ margin: 0 }}><span className="tiny muted">{/[.!?…]$/.test(m.assunto.trim()) ? m.assunto.trim() : `${m.assunto.trim()}.`} Marina recebe:</span> {m.previa}</p>
                          <a className="linkbtn" href={editar} onClick={onLink(editar)} style={{ width: "fit-content" }}>Editar o texto em Configurações</a>
                        </div>
                      );
                    })}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
        <p className="small muted" style={{ marginTop: 12 }}>O aviso do item 9 do PHQ-9 (pensamentos de se ferir) aparece sempre, mesmo com o aviso de piora desligado.</p>
      </section>
    </>
  );
}

/* ---------------------------------------------------------------- the messages, with what happened to each */
const POR_PAGINA = 40;
type Estado = "todas" | "pendentes" | "enviadas";

function quando(s: string, agora: string) {
  return s.slice(0, 10) === agora.slice(0, 10) ? `hoje ${hm(s)}` : `${dm(s)} ${hm(s)}`;
}

function enviadaPeloNavid(m: Mensagem) {
  return ["enviando", "enviado", "entregue", "lido"].includes(m.wa_status ?? "");
}

/** A message that no longer holds (the session was cancelled or passed, the charge was paid, the task done): the
 *  server says so (`vencida`, or Navid's WhatsApp dropped it), and the list never offers to send it. */
const vencida = (m: Mensagem) => !!m.vencida || m.wa_status === "vencido";

function EstadoMsg({ m }: { m: Mensagem }) {
  if (m.vencida && !m.enviada_em && !enviadaPeloNavid(m)) return <span className="row wrap" style={{ gap: 6 }}><Chip tone="outline">Vencida</Chip><span className="tiny muted">Não vale mais: a sessão foi desmarcada ou já passou, ou o pagamento chegou.</span></span>;
  if (m.wa_status) return <StatusWhatsapp m={m} />;
  if (m.enviada_em) return <Chip tone="ok">{m.email_status === "enviado" ? `Enviada por e-mail em ${dm(m.enviada_em)}` : `Enviada por você em ${dm(m.enviada_em)}`}</Chip>;
  if (m.email_status === "falhou") return <span title="O servidor de e-mail não aceitou. O Navid tenta de novo; se preferir, envie pelo seu e-mail."><Chip tone="bad">E-mail não saiu</Chip></span>;
  if (m.email_status === "sem_email") return <span title="O paciente não tem e-mail no cadastro. Ao completar, o comprovante sai sozinho."><Chip tone="warn">Sem e-mail no cadastro</Chip></span>;
  return <Chip tone="outline">Pendente</Chip>;
}

function Messages() {
  const { ov } = useApp();
  const toast = useToast();
  const [estado, setEstado] = useState<Estado>("todas");
  const [canal, setCanal] = useState("");
  const [q, setQ] = useState("");
  const [busca, setBusca] = useState("");
  const [itens, setItens] = useState<Mensagem[] | null>(null);
  const [mais, setMais] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [carregando, setCarregando] = useState(false);
  const [aberta, setAberta] = useState<number | null>(null);
  const seq = useRef(0);
  useEffect(() => { const t = window.setTimeout(() => setBusca(q.trim()), 300); return () => window.clearTimeout(t); }, [q]);

  const buscar = (depois?: Mensagem) => {
    const n = ++seq.current;
    setCarregando(true);
    const qs = new URLSearchParams({ estado, canal, busca, limit: String(POR_PAGINA + 1), antes: depois ? `${depois.quando}|${depois.id}` : "" });
    api.get<Mensagem[]>(`/outbox?${qs}`).then((r) => {
      if (n !== seq.current) return;
      setItens((xs) => [...(depois && xs ? xs : []), ...r.slice(0, POR_PAGINA)]);
      setMais(r.length > POR_PAGINA);
      setErro(null);
    }, (e: Error) => { if (n === seq.current) setErro(e.message); }).finally(() => { if (n === seq.current) setCarregando(false); });
  };
  useEffect(() => { setItens(null); buscar(); }, [estado, canal, busca]);  // eslint-disable-line react-hooks/exhaustive-deps

  const marcar = async (m: Mensagem, silencio = false) => {
    try {
      await api.post(`/outbox/${m.id}/enviada`);
      const agora = ov?.agora ?? new Date().toISOString();
      setItens((xs) => xs && (estado === "pendentes" ? xs.filter((x) => x.id !== m.id) : xs.map((x) => (x.id === m.id ? { ...x, enviada_em: x.enviada_em ?? agora } : x))));
      if (!silencio) toast("Marcada como enviada.");
    } catch (e) { toast((e as Error).message, true); }
  };
  const copiar = async (m: Mensagem) => {
    try { await navigator.clipboard.writeText(m.texto); toast(m.enviada_em || enviadaPeloNavid(m) ? "Texto copiado." : "Texto copiado. Depois de enviar, marque como enviada."); }
    catch { toast("Não deu para copiar. Abra o texto e selecione.", true); }
  };

  if (!ov) return <Loading />;
  const filtrando = !!(canal || busca);
  return (
    <>
      <ComoSai />
      <div className="auto-filtros">
        <div className="toggle-row" aria-label="Quais mensagens">
          {([["todas", "Todas"], ["pendentes", "Para enviar"], ["enviadas", "Enviadas"]] as [Estado, string][]).map(([k, l]) => (
            <button key={k} type="button" className={`opt ${estado === k ? "on" : ""}`} aria-pressed={estado === k} onClick={() => setEstado(k)}>{l}</button>
          ))}
        </div>
        <select className="input" value={canal} onChange={(e) => setCanal(e.target.value)} aria-label="Canal">
          <option value="">Todos os canais</option><option value="WhatsApp">WhatsApp</option><option value="E-mail">E-mail</option>
        </select>
        <input className="input" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar pelo nome" aria-label="Buscar pelo nome do paciente" />
      </div>
      <section className="card flush">
        {erro && !itens ? <ErrorBox msg={erro} retry={() => buscar()} /> : !itens ? <div style={{ padding: 20 }}><Loading /></div> : itens.length === 0 ? (
          filtrando || estado !== "todas"
            ? <Vazio compacto cena="convocacao" titulo={estado === "pendentes" ? "Nada esperando envio" : estado === "enviadas" ? "Nenhuma mensagem enviada" : "Nenhuma mensagem encontrada"}>
                {filtrando ? "Nada com esses filtros." : estado === "pendentes" ? "Tudo o que a clínica preparou já foi enviado." : "As mensagens que você enviar, ou que saírem sozinhas, aparecem aqui."}</Vazio>
            : <Vazio cena="convocacao" titulo="Nenhuma mensagem ainda">Os lembretes, as cobranças, os comprovantes e os questionários que a clínica preparar aparecem aqui, prontos para enviar.</Vazio>
        ) : (
          <ul className="auto-msgs">
            {itens.map((m) => {
              const ver = aberta === m.id;
              const sozinha = enviadaPeloNavid(m);
              const passou = vencida(m) && !m.enviada_em && !sozinha;
              const zap = m.canal === "WhatsApp";
              const tel = numeroWhatsapp(m.telefone);
              const mailto = `mailto:${m.email.trim()}?subject=${encodeURIComponent(m.assunto)}&body=${encodeURIComponent(m.texto)}`;
              return (
                <li key={m.id}>
                  <span className="auto-msg-quando num small">{quando(m.quando, ov.agora)}</span>
                  <span className="auto-msg-para">
                    <b>{m.nome ?? "Lista de espera"}</b>
                    <Chip tone={zap ? "ok" : "outline"}>{m.canal}</Chip>
                  </span>
                  <div className="auto-msg-txt">
                    <button type="button" className="auto-msg-abrir" aria-expanded={ver} aria-controls={`msg-${m.id}`} onClick={() => setAberta(ver ? null : m.id)}>
                      {m.assunto}<span className="sr-only">{ver ? ", esconder o texto inteiro" : ", ver o texto inteiro"}</span>
                    </button>
                    <div id={`msg-${m.id}`} className={`small muted ${ver ? "" : "auto-msg-corte"}`} onClick={() => setAberta(ver ? null : m.id)}>{m.texto}</div>
                  </div>
                  <span className="auto-msg-estado"><EstadoMsg m={m} /></span>
                  {passou ? <span className="auto-msg-acoes" /> : <span className="auto-msg-acoes">
                    {!sozinha && zap && (tel
                      ? <a className="btn sm" href={linkWhatsapp(m.telefone, m.texto)} target="_blank" rel="noopener noreferrer" onClick={() => marcar(m, true)}>
                          <Icone nome="contato-whatsapp" size={14} />{m.enviada_em ? "Enviar de novo" : "Enviar pelo WhatsApp"}</a>
                      : <button type="button" className="btn sm" disabled title="Falta o WhatsApp no cadastro"><Icone nome="contato-whatsapp" size={14} />Enviar pelo WhatsApp</button>)}
                    {!zap && <a className="btn sm" href={mailto} onClick={() => { if (!m.enviada_em) marcar(m, true); }}><Mail size={14} aria-hidden />{m.enviada_em ? "Enviar de novo" : "Enviar por e-mail"}</a>}
                    {!zap && tel && <a className="btn sm ghost" href={linkWhatsapp(m.telefone, m.texto)} target="_blank" rel="noopener noreferrer" onClick={() => { if (!m.enviada_em) marcar(m, true); }}>
                      <Icone nome="contato-whatsapp" size={14} />Mandar pelo WhatsApp</a>}
                    <button type="button" className="btn sm ghost" onClick={() => copiar(m)}><Copy size={14} aria-hidden />Copiar texto</button>
                    {!sozinha && !m.enviada_em && <button type="button" className="linkbtn" onClick={() => marcar(m)}>Marcar como enviada</button>}
                  </span>}
                </li>
              );
            })}
          </ul>
        )}
        {itens && mais && (
          <div className="auto-mais"><button type="button" className="btn sm" disabled={carregando} onClick={() => buscar(itens[itens.length - 1])}>{carregando ? "Carregando" : "Carregar mais"}</button></div>
        )}
      </section>
    </>
  );
}

/* ---------------------------------------------------------------- the record, day by day */
function diaTitulo(d: string, hoje: string): string {
  const ms = (x: string) => new Date(`${x}T12:00`).getTime();
  const k = Math.round((ms(hoje) - ms(d)) / 86400000);
  if (k === 0) return "Hoje";
  if (k === 1) return "Ontem";
  const dia = DIAS[new Date(`${d}T12:00`).getDay()];
  return `${dia[0].toUpperCase()}${dia.slice(1)}, ${dm(d)}${d.slice(0, 4) !== hoje.slice(0, 4) ? `/${d.slice(0, 4)}` : ""}`;
}

const QUEM: [Activity["tipo"], string][] = [["auto", "Navid"], ["psi", "psicólogo(a)"], ["equipe", "equipe"], ["pac", "paciente"]];

function Log() {
  const { ov } = useApp();
  const { data, error, reload } = useData<Activity[]>("/activity");
  if (error && !data) return <ErrorBox msg={error} retry={reload} />;
  if (!data || !ov) return <Loading />;
  const hoje = ov.agora.slice(0, 10);
  const dias: [string, Activity[]][] = [];
  for (const a of data) {
    const d = a.quando.slice(0, 10);
    if (dias.length && dias[dias.length - 1][0] === d) dias[dias.length - 1][1].push(a);
    else dias.push([d, [a]]);
  }
  const desde = data[data.length - 1]?.quando;
  return (
    <section className="card">
      <div className="card-h">
        <h2 className="h3">Tudo o que aconteceu</h2>
        {desde && <span className="small muted">Do mais recente ao mais antigo, desde {dm(desde)}</span>}
      </div>
      {data.length === 0 ? <p className="muted small">Nada registrado ainda.</p> : (
        <>
          <p className="auto-legenda tiny muted" aria-hidden>{QUEM.map(([t, l]) => <span key={t}><i className={`who-mark ${t}`} />{l}</span>)}</p>
          {dias.map(([d, itens]) => (
            <div key={d} className="auto-dia">
              <h3 className="small strong">{diaTitulo(d, hoje)}</h3>
              <ul className="feed" style={{ maxHeight: "none" }}>
                {itens.map((a) => (
                  <li key={a.id}>
                    <span className="t" title={a.quando.replace("T", " ")}>{hm(a.quando)}</span>
                    <i className={`who-mark ${a.tipo}`} aria-hidden />
                    <span><span className="sr-only">{a.tipo === "auto" ? "plataforma" : QUEM.find(([t]) => t === a.tipo)?.[1]}: </span><b style={{ fontWeight: 600 }}>{a.tipo === "auto" ? "Navid" : first(a.autor)}</b> {a.texto}</span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </>
      )}
    </section>
  );
}
