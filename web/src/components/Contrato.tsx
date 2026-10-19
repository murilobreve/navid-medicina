import { Fragment, useEffect, useState, type ReactNode } from "react";
import { FileCheck } from "lucide-react";
import { api } from "../lib/api";
import { dm, first, hm } from "../lib/format";
import { navigate, onLink, useLocation } from "../lib/router";
import { Chip, Drawer, ErrorBox, Field, Loading, useAction, useData } from "./ui";
import type { ContratoAceito, ContratoPaciente, EnvioContrato, FaltaContrato, Patient, PecaContrato } from "../lib/types";
import "../contrato.css";

const data = (s: string) => `${dm(s)}/${s.slice(0, 4)}`;
const quando = (s: string) => `${data(s)} às ${hm(s)}`;
// "Foro (comarca)" reads "foro (comarca)" in a sentence; "CPF do paciente" keeps its capitals
const minuscula = (r: string) => (r.split(" ")[0] === r.split(" ")[0].toUpperCase() ? r : r[0].toLowerCase() + r.slice(1));
const VIA: Record<string, string> = { manual: "enviado por você", automatico: "enviado junto com o cadastro", todos: "enviado para todos", app: "aceito no app" };

/** The contract as text: one paragraph per line, the numbered clauses as headings. In the psychologist's preview the
 *  filled-in {campos} are underlined and the blank ones marked with what is missing. */
export function ContratoTexto({ pecas, texto, rotulos, destacar }: { pecas?: PecaContrato[]; texto?: string; rotulos?: Record<string, string>; destacar?: boolean }) {
  const linhas: PecaContrato[][] = [[]];
  for (const p of pecas ?? [{ t: texto ?? "" }]) {
    const partes = p.t.split("\n");
    partes.forEach((t, i) => {
      if (i > 0) linhas.push([]);
      if (t || p.falta) linhas[linhas.length - 1].push({ ...p, t });
    });
  }
  return (
    <div className="ct-texto">
      {linhas.map((l, i) => {
        const txt = l.map((x) => x.t).join("").trim();
        if (!txt && !l.some((x) => x.falta)) return null;
        const corpo = l.map((x, j) => x.falta
          ? <mark key={j} className="ct-falta">{rotulos?.[x.v ?? ""] ?? "a preencher"}</mark>
          : x.v && destacar ? <span key={j} className="ct-v">{x.t}</span> : <Fragment key={j}>{x.t}</Fragment>);
        if (i === 0 && txt === txt.toUpperCase() && txt.length < 90) return <h3 key={i} className="ct-titulo">{corpo}</h3>;
        if (/^\d{1,2}\.\s+\S/.test(txt) && txt.length < 80) return <h4 key={i} className="ct-clausula">{corpo}</h4>;
        return <p key={i}>{corpo}</p>;
      })}
    </div>
  );
}

export const rotulosDe = (f: FaltaContrato[]) => Object.fromEntries(f.map((x) => [x.chave, x.rotulo]));

/* ---------------------------------------------------------------- the patient's app */
/** On the home screen while a contract waits: the whole text and "Li e aceito". A minor's guardian accepts with their name. */
export function ContratoPendente({ p, psi }: { p: Patient; psi: string }) {
  const act = useAction();
  const [ok, setOk] = useState(false);
  const [resp, setResp] = useState(p.responsavel_nome ?? "");
  const c = p.contrato_atual;
  if (!c || p.status === "alta") return null;
  const menor = !!c.menor;
  const nova = p.contratos_aceitos.length > 0 || !!p.contrato_aceito_em;
  const pode = ok && (!menor || resp.trim().length >= 3);
  return (
    <section className="card col ct-pendente" style={{ gap: 12 }} aria-labelledby="ct-pend-t">
      <div className="card-h" style={{ marginBottom: 0 }}>
        <h2 className="h3 row" id="ct-pend-t" style={{ gap: 8 }}><FileCheck size={18} aria-hidden />{nova ? "O contrato de atendimento mudou" : "Contrato de atendimento para aceitar"}</h2>
        <Chip tone="warn">Pendente</Chip>
      </div>
      <p className="small muted">{first(psi)} enviou em {data(c.enviado_em)}. {nova ? "Leia a versão nova. O atendimento segue normalmente." : "Ele explica como funcionam as sessões, o sigilo, os pagamentos e o que fazer numa emergência. Leia com calma."}</p>
      <div className="ct-caixa" tabIndex={0} role="region" aria-label="Texto do contrato"><ContratoTexto texto={p.contrato_texto} /></div>
      {menor && (
        <Field label="Nome completo do responsável legal">
          <input className="input" value={resp} autoComplete="name" onChange={(e) => setResp(e.target.value)} />
        </Field>
      )}
      <label className="row small ct-aceite"><input type="checkbox" checked={ok} onChange={(e) => setOk(e.target.checked)} />
        {menor ? `Sou o responsável legal por ${first(p.nome)}. Li e aceito o contrato em nome dele(a).` : "Li e aceito o contrato"}</label>
      <div className="row wrap" style={{ gap: 10 }}>
        <button type="button" className="btn primary" disabled={!pode}
          onClick={() => act(() => api.post(`/patients/${p.id}/contrato/aceitar`, { id: c.id, ...(menor ? { responsavel_nome: resp } : {}) }), "Contrato aceito. Ele fica em Documentos para você reler.")}>Aceitar o contrato</button>
        <span className="tiny muted">O aceite fica registrado com a data, a hora e a versão do contrato.</span>
      </div>
    </section>
  );
}

/** In Documentos: the contracts accepted, to read again exactly as they were. */
export function ContratosAceitos({ lista }: { lista: ContratoAceito[] }) {
  const [aberto, setAberto] = useState<number | null>(null);
  if (!lista.length) return null;
  return (
    <section className="card col" style={{ gap: 10 }}>
      <div className="card-h" style={{ marginBottom: 0 }}><h2 className="h3">Contrato de atendimento</h2></div>
      <ul className="list ct-lista">
        {lista.map((c, i) => (
          <li key={c.id} className="col" style={{ alignItems: "stretch", gap: 8 }}>
            <div className="row wrap" style={{ gap: 8 }}>
              <FileCheck size={17} aria-hidden />
              <span className="grow"><b>{i === 0 ? "Contrato em vigor" : "Versão anterior"}</b><span className="small muted">, aceito em {quando(c.aceito_em)}{c.menor ? ` por ${c.aceito_por}` : ""}</span></span>
              <button type="button" className="btn sm" aria-expanded={aberto === c.id} onClick={() => setAberto(aberto === c.id ? null : c.id)}>{aberto === c.id ? "Fechar" : "Ler"}</button>
            </div>
            {aberto === c.id && <div className="ct-caixa"><ContratoTexto texto={c.texto} /></div>}
          </li>
        ))}
      </ul>
    </section>
  );
}

/* ---------------------------------------------------------------- the psychologist: one patient */
function estadoChip(d: ContratoPaciente): ReactNode {
  const s = d.situacao;
  if (s.desatualizado) return <Chip tone="warn">Versão nova a enviar</Chip>;
  if (s.estado === "enviado") return <Chip tone="warn">Aguardando aceite</Chip>;
  if (s.estado === "aceito" || s.estado === "aceito_antes") return <Chip tone="ok">Aceito</Chip>;
  return <Chip tone="outline">Não enviado</Chip>;
}

/** The Cadastro tab's contract: the state, the sending, and the drawer with the text, a change only for this patient and the history. */
export function ContratoCard({ p }: { p: Patient }) {
  const loc = useLocation();
  const act = useAction();
  const { data: d, error, reload } = useData<ContratoPaciente>(`/patients/${p.id}/contrato`);
  const [aberto, setAberto] = useState(loc.params.get("contrato") === "1");
  if (error) return <ErrorBox msg={error} retry={reload} />;
  if (!d) return <section className="card"><Loading /></section>;
  const s = d.situacao;
  const nome = first(p.nome);
  const bloqueado = d.faltam_consultorio.length > 0;
  const enviar = () => act(() => api.post(`/patients/${p.id}/contrato/enviar`), `Contrato enviado para ${nome} aceitar.`);
  const rotulo = s.desatualizado ? "Enviar a versão nova" : s.estado === "enviado" ? "Enviar de novo" : s.estado === "nao_enviado" ? "Enviar contrato para aceite" : null;
  const fechar = () => { setAberto(false); if (loc.params.get("contrato")) navigate(`/pacientes/${p.id}?aba=cadastro`, true); };
  const faltaPac = d.faltam.filter((f) => f.grupo === "paciente");
  return (
    <section className="crisis ct-card" aria-labelledby="ct-card-t">
      <div className="row" style={{ justifyContent: "space-between", gap: 8 }}><b id="ct-card-t">Contrato</b>{estadoChip(d)}</div>
      <span className="small muted">
        {s.estado === "enviado" && s.pendente ? `Enviado em ${quando(s.pendente.enviado_em)}. Está no acesso de ${nome} para aceitar.`
          : s.estado === "aceito" && s.aceito ? `Aceito em ${quando(s.aceito.aceito_em!)}${s.aceito.menor ? ` por ${s.aceito.aceito_por}` : ""}, versão ${s.aceito.versao}.`
          : s.estado === "aceito_antes" && s.antigo_em ? `Aceito em ${quando(s.antigo_em)}, no contrato curto de antes.`
          : d.auto ? "O envio automático está ligado, mas este paciente ainda não recebeu." : `O envio é manual: ${nome} recebe quando você enviar.`}
      </span>
      {s.desatualizado && <span className="small" style={{ color: "var(--warn)" }}>O contrato mudou depois disso. Envie a versão nova para {nome} aceitar.</span>}
      {bloqueado && <span className="small">Para enviar, complete no modelo: {d.faltam_consultorio.map((f) => minuscula(f.rotulo)).join(", ")}. <a href="/configuracoes?aba=contrato" onClick={onLink("/configuracoes?aba=contrato")}>Abrir o contrato</a></span>}
      {!bloqueado && faltaPac.length > 0 && <span className="small muted">Faltam no cadastro: {faltaPac.map((f) => minuscula(f.rotulo)).join(", ")}. No contrato fica escrito "não informado".</span>}
      {p.acesso.estado === "sem" && rotulo && <span className="small muted">Ele chega no app quando {nome} criar o acesso pelo convite.</span>}
      <div className="row wrap" style={{ gap: 8 }}>
        <button type="button" className="btn sm" onClick={() => setAberto(true)}>Ver o contrato</button>
        {rotulo && <button type="button" className="btn sm primary" disabled={bloqueado || p.status === "alta"} onClick={enviar}>{rotulo}</button>}
      </div>
      {aberto && <ContratoDrawer p={p} d={d} onClose={fechar} onEnviar={!bloqueado && p.status !== "alta" ? enviar : undefined} rotulo={rotulo ?? "Enviar de novo"} />}
    </section>
  );
}

function ContratoDrawer({ p, d, onClose, onEnviar, rotulo }: { p: Patient; d: ContratoPaciente; onClose: () => void; onEnviar?: () => void; rotulo: string }) {
  const act = useAction();
  const [aba, setAba] = useState<"texto" | "ajustar" | "historico">("texto");
  const [txt, setTxt] = useState(d.texto_proprio || d.modelo);
  const [ver, setVer] = useState<number | null>(null);
  useEffect(() => { setTxt(d.texto_proprio || d.modelo); }, [d.texto_proprio, d.modelo]);
  const nome = first(p.nome);
  const mudou = txt.trim() !== (d.texto_proprio || d.modelo).trim();
  return (
    <Drawer title={`Contrato de ${p.nome}`} sub={d.ajustado ? `Texto ajustado só para ${nome}.` : `Do seu modelo, versão ${d.versao_modelo}, com os dados de ${nome}.`} onClose={onClose}
      footer={onEnviar && aba === "texto" ? <button type="button" className="btn primary" onClick={onEnviar}>{rotulo}</button> : undefined}>
      <div className="toggle-row" role="tablist" style={{ marginBottom: 14 }}>
        {([["texto", "Contrato"], ["ajustar", `Ajustar para ${nome}`], ["historico", "Envios e aceites"]] as const).map(([k, l]) => (
          <button key={k} type="button" role="tab" aria-selected={aba === k} className={`opt ${aba === k ? "on" : ""}`} onClick={() => setAba(k)}>{l}</button>
        ))}
      </div>
      {aba === "texto" && (
        <div className="col" style={{ gap: 10 }}>
          {d.faltam.length > 0 && <p className="small muted">Em destaque, o que falta preencher.</p>}
          <div className="ct-folha"><ContratoTexto pecas={d.pecas} rotulos={rotulosDe(d.faltam)} destacar /></div>
        </div>
      )}
      {aba === "ajustar" && (
        <div className="form">
          <p className="small muted">O que você mudar aqui vale só para {nome}. Os campos entre chaves continuam sendo preenchidos sozinhos. Depois de salvar, envie de novo para aceite.</p>
          <Field label={`Texto do contrato de ${nome}`}><textarea className="input ct-editor" rows={16} value={txt} onChange={(e) => setTxt(e.target.value)} /></Field>
          <div className="row wrap" style={{ gap: 8 }}>
            <button type="button" className="btn primary" disabled={!mudou} onClick={() => act(() => api.put(`/patients/${p.id}/contrato`, { texto: txt }), "Ajuste salvo.")}>Salvar ajuste</button>
            {d.ajustado && <button type="button" className="btn" onClick={() => act(() => api.put(`/patients/${p.id}/contrato`, { texto: "" }), "Voltou ao modelo.")}>Voltar ao modelo</button>}
          </div>
        </div>
      )}
      {aba === "historico" && (d.historico.length === 0 ? <p className="small muted">Nenhum contrato enviado ainda.</p> : (
        <ul className="list ct-lista">
          {d.historico.map((h: EnvioContrato) => (
            <li key={h.id} className="col" style={{ alignItems: "stretch", gap: 6 }}>
              <div className="row wrap" style={{ gap: 8 }}>
                <span className="grow"><b>Versão {h.versao}{h.ajustado ? ", ajustada" : ""}</b><span className="small muted">, {VIA[h.via] ?? "enviado"} em {quando(h.enviado_em)}</span></span>
                {h.aceito_em ? <Chip tone="ok">Aceito</Chip> : h.cancelado_em ? <Chip tone="outline">Substituído</Chip> : <Chip tone="warn">Aguardando</Chip>}
              </div>
              {h.aceito_em && <span className="small">Aceito em {quando(h.aceito_em)} por {h.aceito_por}{h.aceito_ip ? `, do endereço ${h.aceito_ip}` : ""}.</span>}
              <div><button type="button" className="btn sm ghost" aria-expanded={ver === h.id} onClick={() => setVer(ver === h.id ? null : h.id)}>{ver === h.id ? "Fechar o texto" : "Ver o texto enviado"}</button></div>
              {ver === h.id && <div className="ct-caixa"><ContratoTexto texto={h.texto} /></div>}
            </li>
          ))}
        </ul>
      ))}
    </Drawer>
  );
}
