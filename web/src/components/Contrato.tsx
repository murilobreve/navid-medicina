import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { useAcesso } from "../App";
import { api } from "../lib/api";
import { dm, first, hm } from "../lib/format";
import { navigate, onLink, useLocation } from "../lib/router";
import { abreConfig, linkConfig, PECA_AO_RESPONSAVEL } from "../lib/configuracoes";
import { Chip, Drawer, ErrorBox, Loading, useAction, useData } from "./ui";
import { EditorContrato, type EditorContratoApi } from "./EditorContrato";
import { ContratoTexto, ExportarContrato } from "./ContratoLeitura";
import type { ContratoPaciente, EnvioContrato, FaltaContrato, Patient } from "../lib/types";
import "../contrato.css";

const data = (s: string) => `${dm(s)}/${s.slice(0, 4)}`;
const quando = (s: string) => `${data(s)} às ${hm(s)}`;
// "Foro (comarca)" reads "foro (comarca)" in a sentence; "CPF do paciente" and "WhatsApp do consultório" keep their capitals
const minuscula = (r: string) => { const w = r.split(" ")[0]; return w === w.toUpperCase() || /[A-Z]/.test(w.slice(1)) ? r : r[0].toLowerCase() + r.slice(1); };
const VIA: Record<string, string> = { manual: "enviado por você", automatico: "enviado junto com o cadastro", todos: "enviado para todos", app: "aceito no app" };

export const rotulosDe = (f: FaltaContrato[]) => Object.fromEntries(f.map((x) => [x.chave, x.rotulo]));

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
