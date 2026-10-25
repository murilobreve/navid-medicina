import { Fragment, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { FileCheck, FileDown, Printer } from "lucide-react";
import { useAcesso, useApp } from "../App";
import { api, ApiError } from "../lib/api";
import { dm, first, hm } from "../lib/format";
import { navigate, onLink, useLocation } from "../lib/router";
import { abreConfig, linkConfig, PECA_AO_RESPONSAVEL } from "../lib/configuracoes";
import { Chip, Drawer, ErrorBox, Loading, Field, useAction, useData, useToast } from "./ui";
import { Retrato } from "./Marca";
import { EditorContrato, type EditorContratoApi } from "./EditorContrato";
import type { ContratoAceito, ContratoPaciente, EnvioContrato, FaltaContrato, FolhaContrato, Patient, PecaContrato } from "../lib/types";
import "../contrato.css";

const data = (s: string) => `${dm(s)}/${s.slice(0, 4)}`;
const quando = (s: string) => `${data(s)} às ${hm(s)}`;
// "Foro (comarca)" reads "foro (comarca)" in a sentence; "CPF do paciente" and "WhatsApp do consultório" keep their capitals
const minuscula = (r: string) => { const w = r.split(" ")[0]; return w === w.toUpperCase() || /[A-Z]/.test(w.slice(1)) ? r : r[0].toLowerCase() + r.slice(1); };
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
          : x.v && destacar ? <span key={j} className="ct-v">{x.t}</span>
          // a document's gap for the psychologist (app/documentos.py), marked like a blank
          : destacar && /\[completar/i.test(x.t) ? <Fragment key={j}>{x.t.split(/(\[completar[^\]]*\])/i).map((s, k) => (k % 2 ? <mark key={k} className="ct-falta ct-completar">{s}</mark> : s))}</Fragment>
          : <Fragment key={j}>{x.t}</Fragment>);
        if (i === 0 && txt === txt.toUpperCase() && txt.length < 90) return <h3 key={i} className="ct-titulo">{corpo}</h3>;
        if (/^\d{1,2}\.\s+\S/.test(txt) && txt.length < 80) return <h4 key={i} className="ct-clausula">{corpo}</h4>;
        return <p key={i}>{corpo}</p>;
      })}
    </div>
  );
}

export const rotulosDe = (f: FaltaContrato[]) => Object.fromEntries(f.map((x) => [x.chave, x.rotulo]));

/* ---------------------------------------------------------------- on paper: print, PDF and Word */
/** The contract on the letterhead (app/contrato_folha.py): the title in the middle, the clauses in bold, the text
 *  justified, the city and date, the signature lines and, when it was accepted in the app, when and by whom.
 *  A blank prints as a line to fill by hand. The documents of the CFP (pages/Documento.tsx) use the same sheet. */
export function FolhaContratoView({ f }: { f: FolhaContrato }) {
  const { marca } = useApp();
  return (
    <article className="folha ct-imp" aria-label={f.titulo}>
      <header className="folha-topo">
        {marca && <Retrato m={marca} size={48} />}
        <div className="col" style={{ gap: 0 }}>
          <b>{f.cabecalho.consultorio}</b>
          {f.cabecalho.linha && <span className="small muted">{f.cabecalho.linha}</span>}
        </div>
      </header>
      <h1>{f.titulo}</h1>
      <div className="ct-imp-texto">
        {f.blocos.map((b, i) => {
          const corpo = b.pecas.map((x, j) => (x.falta ? <span key={j} className="ct-branco"><span className="sr-only">em branco</span></span> : <Fragment key={j}>{x.t}</Fragment>));
          if (b.tipo === "clausula") return <h2 key={i}>{corpo}</h2>;
          return <p key={i} className={b.tipo === "data" ? "folha-data" : undefined}>{corpo}</p>;
        })}
      </div>
      <div className={`ct-imp-assina${f.assinaturas.length === 1 ? " um" : ""}`}>
        {f.assinaturas.map((a, i) => (
          <div key={i} className="folha-assina">
            <span className="linha" aria-hidden />
            <b>{a.nome || "\u00a0"}</b>
            <span>{a.papel}</span>
          </div>
        ))}
      </div>
      {f.aceite && <p className="ct-imp-aceite">{f.aceite}</p>}
      {f.cabecalho.contato && <footer className="folha-rodape">{f.cabecalho.contato}</footer>}
    </article>
  );
}

/** Where the sheet comes from: GET a patient's (`?id=` for one that was sent), or POST the model's draft. */
export interface FonteFolha { caminho: string; corpo?: unknown }

export async function baixarWord(fonte: FonteFolha) {
  const url = `/api${fonte.caminho.replace("/folha", "/word")}`;
  let res: Response;
  try {
    res = await fetch(url, fonte.corpo === undefined ? undefined : { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(fonte.corpo) });
  } catch {
    throw new ApiError("O servidor não respondeu. Confira a internet e tente de novo.");
  }
  if (!res.ok) {
    let msg = `Não deu para gerar o arquivo (erro ${res.status}).`;
    try { const j = await res.json(); if (typeof j.detail === "string") msg = j.detail; } catch { /* not JSON */ }
    throw new ApiError(msg);
  }
  const nome = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? "contrato.docx";
  const blob = await res.blob();
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = nome;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(a.href), 30_000);
}

/** "Imprimir ou salvar em PDF" and "Baixar em Word". The sheet goes into the page only while printing: on paper,
 *  only the sheet (styles.css, body.imprimindo-contrato). */
export function ExportarContrato({ fonte, sm, nota }: { fonte: FonteFolha | (() => FonteFolha); sm?: boolean; nota?: ReactNode }) {
  const toast = useToast();
  const [folha, setFolha] = useState<FolhaContrato | null>(null);
  const [busy, setBusy] = useState<"" | "pdf" | "word">("");
  const pegar = () => (typeof fonte === "function" ? fonte() : fonte);
  useEffect(() => {
    if (!folha) return;
    document.body.classList.add("imprimindo-contrato");
    const acabar = () => { document.body.classList.remove("imprimindo-contrato"); window.removeEventListener("afterprint", acabar); setFolha(null); };
    window.addEventListener("afterprint", acabar);
    // the photo on the letterhead decoded before the print dialog takes its picture
    const imgs = [...document.querySelectorAll<HTMLImageElement>("#folha-contrato img")];
    Promise.all(imgs.map((i) => i.decode().catch(() => null))).then(() => window.requestAnimationFrame(() => window.print()));
    return () => { window.removeEventListener("afterprint", acabar); document.body.classList.remove("imprimindo-contrato"); };
  }, [folha]);
  const imprimir = async () => {
    setBusy("pdf");
    try {
      const f = pegar();
      setFolha(await (f.corpo === undefined ? api.get<FolhaContrato>(f.caminho) : api.post<FolhaContrato>(f.caminho, f.corpo)));
    } catch (e) { toast((e as Error).message, true); } finally { setBusy(""); }
  };
  const word = async () => {
    setBusy("word");
    try { await baixarWord(pegar()); } catch (e) { toast((e as Error).message, true); } finally { setBusy(""); }
  };
  const cls = `btn${sm ? " sm" : ""}`;
  return (
    <div className="row wrap ct-exportar" style={{ gap: 8 }}>
      <button type="button" className={cls} disabled={!!busy} onClick={imprimir}><Printer size={sm ? 14 : 16} aria-hidden />{busy === "pdf" ? "Preparando..." : "Imprimir ou salvar em PDF"}</button>
      <button type="button" className={cls} disabled={!!busy} onClick={word}><FileDown size={sm ? 14 : 16} aria-hidden />{busy === "word" ? "Gerando..." : "Baixar em Word"}</button>
      {nota}
      {folha && createPortal(<div id="folha-contrato"><FolhaContratoView f={folha} /></div>, document.body)}
    </div>
  );
}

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
      <ExportarContrato sm fonte={{ caminho: `/patients/${p.id}/contrato/folha?id=${c.id}` }} />
      {/* in the portal's reader the acceptance stays at the bottom of the window while the text scrolls */}
      <div className="col ct-aceitar" style={{ gap: 12 }}>
        {menor && (
          <Field label="Nome completo do responsável legal">
            <input className="input" value={resp} autoComplete="name" onChange={(e) => setResp(e.target.value)} />
          </Field>
        )}
        <label className="row small ct-aceite"><input type="checkbox" checked={ok} onChange={(e) => setOk(e.target.checked)} />
          {menor ? `Li e aceito o contrato como responsável legal por ${first(p.nome)}.` : "Li e aceito o contrato"}</label>
        <div className="row wrap" style={{ gap: 10 }}>
          <button type="button" className="btn primary" disabled={!pode}
            onClick={() => act(() => api.post(`/patients/${p.id}/contrato/aceitar`, { id: c.id, ...(menor ? { responsavel_nome: resp } : {}) }), "Contrato aceito. Ele fica em Documentos para você reler.")}>Aceitar o contrato</button>
          <span className="tiny muted">O aceite fica registrado com a data, a hora e a versão do contrato.</span>
        </div>
      </div>
    </section>
  );
}

/** In Documentos: the contracts accepted, to read again exactly as they were. */
export function ContratosAceitos({ lista, pid }: { lista: ContratoAceito[]; pid: number }) {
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
            {aberto === c.id && <>
              <div className="ct-caixa"><ContratoTexto texto={c.texto} /></div>
              <ExportarContrato sm fonte={{ caminho: `/patients/${pid}/contrato/folha?id=${c.id}` }} />
            </>}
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
  const acesso = useAcesso();
  const editar = acesso.pode("pacientes_editar");  // sending and adjusting go with editing the cadastro; the others read it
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
        {s.estado === "enviado" && s.pendente ? `Enviado em ${quando(s.pendente.enviado_em)}. Está no app de ${nome} para aceitar.`
          : s.estado === "aceito" && s.aceito ? `Aceito em ${quando(s.aceito.aceito_em!)}${s.aceito.menor ? ` por ${s.aceito.aceito_por}` : ""}, versão ${s.aceito.versao}.`
          : s.estado === "aceito_antes" && s.antigo_em ? `Aceito em ${quando(s.antigo_em)}, no contrato curto de antes.`
          : d.auto ? "O envio automático está ligado, mas este paciente ainda não recebeu." : `O envio é manual: ${nome} recebe quando você enviar.`}
      </span>
      {s.desatualizado && <span className="small" style={{ color: "var(--warn)" }}>O contrato mudou depois disso.{editar && ` Envie a versão nova para ${nome} aceitar.`}</span>}
      {bloqueado && <span className="small">Para enviar, complete no modelo: {d.faltam_consultorio.map((f) => minuscula(f.rotulo)).join(", ")}. {abreConfig(acesso, "contrato")
        ? <a href={linkConfig("contrato")} onClick={onLink(linkConfig("contrato"))}>Abrir o contrato</a> : PECA_AO_RESPONSAVEL}</span>}
      {!bloqueado && faltaPac.length > 0 && <span className="small muted">Faltam no cadastro: {faltaPac.map((f) => minuscula(f.rotulo)).join(", ")}. No contrato fica escrito "não informado".</span>}
      {p.acesso.estado === "sem" && rotulo && <span className="small muted">Ele chega no app quando {nome} criar o acesso pelo convite.</span>}
      <div className="row wrap" style={{ gap: 8 }}>
        <button type="button" className="btn sm" onClick={() => setAberto(true)}>Ver o contrato</button>
        {rotulo && editar && <button type="button" className="btn sm primary" disabled={bloqueado || p.status === "alta"} onClick={enviar}>{rotulo}</button>}
      </div>
      {aberto && <ContratoDrawer p={p} d={d} onClose={fechar} onEnviar={editar && !bloqueado && p.status !== "alta" ? enviar : undefined} rotulo={rotulo ?? "Enviar de novo"} editar={editar} />}
    </section>
  );
}

function ContratoDrawer({ p, d, onClose, onEnviar, rotulo, editar }: { p: Patient; d: ContratoPaciente; onClose: () => void; onEnviar?: () => void; rotulo: string; editar: boolean }) {
  const act = useAction();
  const [aba, setAba] = useState<"texto" | "ajustar" | "historico">("texto");
  const [txt, setTxt] = useState(d.texto_proprio || d.modelo);
  const [ver, setVer] = useState<number | null>(null);
  useEffect(() => { setTxt(d.texto_proprio || d.modelo); }, [d.texto_proprio, d.modelo]);
  const nome = first(p.nome);
  const mudou = txt.trim() !== (d.texto_proprio || d.modelo).trim();
  const s = d.situacao;
  const aceitoAtual = s.estado === "aceito" && s.aceito && !s.desatualizado ? s.aceito.id : null;
  const editor = useRef<EditorContratoApi>(null);
  return (
    <Drawer title={`Contrato de ${p.nome}`} sub={d.ajustado ? `Texto ajustado só para ${nome}.` : `Do seu modelo, versão ${d.versao_modelo}, com os dados de ${nome}.`} onClose={onClose}
      footer={onEnviar && aba === "texto" ? <button type="button" className="btn primary" onClick={onEnviar}>{rotulo}</button> : undefined}>
      <div className="toggle-row" role="tablist" style={{ marginBottom: 14 }}>
        {([["texto", "Contrato"], ["ajustar", `Ajustar para ${nome}`], ["historico", "Envios e aceites"]] as const).filter(([k]) => editar || k !== "ajustar").map(([k, l]) => (
          <button key={k} type="button" role="tab" aria-selected={aba === k} className={`opt ${aba === k ? "on" : ""}`} onClick={() => setAba(k)}>{l}</button>
        ))}
      </div>
      {aba === "texto" && (
        <div className="col" style={{ gap: 10 }}>
          <ExportarContrato fonte={{ caminho: `/patients/${p.id}/contrato/folha${aceitoAtual ? `?id=${aceitoAtual}` : ""}` }}
            nota={aceitoAtual ? <span className="tiny muted">Sai a versão que {nome} aceitou, com a data do aceite.</span> : undefined} />
          {d.faltam.length > 0 && <p className="small muted">Em destaque, o que falta preencher. No papel, sai uma linha em branco.</p>}
          <div className="ct-folha"><ContratoTexto pecas={d.pecas} rotulos={rotulosDe(d.faltam)} destacar /></div>
        </div>
      )}
      {aba === "ajustar" && (
        <div className="form">
          <p className="small muted">O que você mudar aqui vale só para {nome}. Os campos em destaque continuam sendo preenchidos sozinhos. Depois de salvar, envie de novo para aceite.</p>
          <div className="field"><span>Texto do contrato de {nome}</span>
            <EditorContrato ref={editor} valor={txt} onChange={setTxt} campos={d.rotulos} blocos={d.blocos} rotulo={`Texto do contrato de ${nome}`} /></div>
          <CamposParaInserir variaveis={Object.entries(d.rotulos).filter(([k]) => !LEGADO.includes(k)).map(([chave, rotulo]) => ({ chave, rotulo }))}
            blocos={d.blocos} editor={editor} />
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
              {ver === h.id && <>
                <div className="ct-caixa"><ContratoTexto texto={h.texto} /></div>
                <ExportarContrato sm fonte={{ caminho: `/patients/${p.id}/contrato/folha?id=${h.id}` }} />
              </>}
            </li>
          ))}
        </ul>
      ))}
    </Drawer>
  );
}

/* ---------------------------------------------------------------- the editor's buttons */
const GRUPOS: [string, string][] = [["consultorio", "Da clínica"], ["paciente", "Do paciente"], ["campo", "Você preenche"], ["sistema", "Automático"]];
const LEGADO = ["duracao", "psicologo", "antecedencia"];   // the first contract's words: shown, never offered

/** The fields that fill themselves, put where the cursor is, and the passages that show only in some cases. */
export function CamposParaInserir({ variaveis, blocos, editor, aberto }: {
  variaveis: { chave: string; rotulo: string; grupo?: string }[]; blocos: Record<string, string>; editor: RefObject<EditorContratoApi | null>; aberto?: boolean;
}) {
  const grupos = variaveis.some((v) => v.grupo) ? GRUPOS : [["", ""] as [string, string]];
  // a click on a button must not take the cursor out of the text
  const manter = (e: { preventDefault: () => void }) => e.preventDefault();
  return (
    <details className="small ct-inserir" open={aberto}>
      <summary>Campos que você pode usar</summary>
      <div className="col" style={{ gap: 10, marginTop: 10 }}>
        <p className="tiny muted">Clique no texto onde o campo deve entrar e depois no campo. Ele é preenchido com os dados de cada paciente.</p>
        {grupos.map(([g, nome]) => (
          <div key={g} className="col" style={{ gap: 6 }}>
            {nome && <span className="tiny muted">{nome}</span>}
            <div className="ct-vars">{variaveis.filter((v) => !g || v.grupo === g).map((v) => (
              <button key={v.chave} type="button" onMouseDown={manter} onClick={() => editor.current?.inserir(v.chave)}>{v.rotulo}</button>
            ))}</div>
          </div>
        ))}
        <div className="col" style={{ gap: 6 }}>
          <span className="tiny muted">Trechos que só aparecem em alguns casos</span>
          <div className="ct-vars ct-vars-bloco">{Object.entries(blocos).map(([k, r]) => (
            <button key={k} type="button" onMouseDown={manter} onClick={() => editor.current?.condicao(k)}>{r}</button>
          ))}</div>
          <p className="tiny muted">Selecione as palavras e escolha o caso. Sem nada selecionado, entra um trecho novo abaixo da linha.</p>
        </div>
      </div>
    </details>
  );
}
