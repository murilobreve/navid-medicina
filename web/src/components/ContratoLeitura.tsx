/** The contract as it is read: the text, the sheet on paper (print, PDF and Word) and, in the patient's app, accepting
 *  it and reading again the ones accepted. Apart from Contrato.tsx (the psychologist's sending, adjusting and editor),
 *  so the patient's screens never download the editor. */
import { Fragment, useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { FileCheck, FileDown, Printer } from "lucide-react";
import { useApp } from "../App";
import { api, ApiError } from "../lib/api";
import { dm, first, hm } from "../lib/format";
import { Chip, Field, useAction, useToast } from "./ui";
import { Retrato } from "./Marca";
import type { ContratoAceito, FolhaContrato, Patient, PecaContrato } from "../lib/types";
import "../contrato.css";

const data = (s: string) => `${dm(s)}/${s.slice(0, 4)}`;
const quando = (s: string) => `${data(s)} às ${hm(s)}`;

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
