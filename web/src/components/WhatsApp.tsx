/** A conversation with a patient on the psychologist's own WhatsApp: a link that opens it (wa.me on a phone, WhatsApp Web
 *  on a computer) with a suggested text, changed first if they want. Nothing is sent by Navid. Only conversation goes this
 *  way: anything the patient has to do (a questionnaire, a task, a document) reaches them as a pending item in the app. */
import { useEffect, useRef, useState } from "react";
import { Copy } from "lucide-react";
import { useApp } from "../App";
import { api } from "../lib/api";
import { enderecoPublico } from "../lib/marca";
import { Celular, celularOk, DICA_CELULAR } from "./CadastroCampos";
import { changed, Drawer, ErrorBox, Field, Loading, useAction, useData, useToast } from "./ui";
import { Icone } from "./Desenhos";
import type { ChaveModelo, LinkAcesso, MensagemWhatsapp } from "../lib/types";

/** The number with its country code, digits only: 55 and the area code for a Brazilian one (10 or 11 digits),
 *  a number from abroad as written after the +. '' when there is no usable number. */
export function numeroWhatsapp(tel: string): string {
  const t = (tel || "").trim(), n = t.replace(/\D/g, "");
  if (t.startsWith("+")) return n.length >= 8 && n.length <= 15 ? n : "";
  if (n.length === 10 || n.length === 11) return `55${n}`;
  if ((n.length === 12 || n.length === 13) && n.startsWith("55")) return n;
  return "";
}

const noCelular = () => typeof window !== "undefined" && !!window.matchMedia?.("(pointer: coarse)").matches;

/** Opens the conversation, with the text ready when there is one. */
export function linkWhatsapp(tel: string, texto = ""): string {
  const n = numeroWhatsapp(tel);
  const t = texto.trim() ? encodeURIComponent(texto) : "";
  return noCelular() ? `https://wa.me/${n}${t ? `?text=${t}` : ""}` : `https://web.whatsapp.com/send?phone=${n}${t ? `&text=${t}` : ""}`;
}

/** Opens the conversation with a text still being prepared (one with a new invite link): the tab opens on the click
 *  itself, since one opened after the answer is blocked, and gets its address when the text is ready. */
export async function abrirWhatsappDepois(tel: string, texto: Promise<string>): Promise<void> {
  const aba = window.open("", "_blank");
  try {
    const url = linkWhatsapp(tel, await texto);
    if (aba) { aba.opener = null; aba.location.href = url; } else window.location.href = url;
  } catch (e) {
    aba?.close();
    throw e;
  }
}

/** Copies a text still being prepared. Where the browser lets the copy wait for it (ClipboardItem), the click still
 *  counts; else it is copied when ready. Fails when the browser refuses or the text could not be made. */
export async function copiarDepois(texto: Promise<string>): Promise<void> {
  if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
    try {
      await navigator.clipboard.write([new ClipboardItem({ "text/plain": texto.then((t) => new Blob([t], { type: "text/plain" })) })]);
      return;
    } catch { /* the plain way below */ }
  }
  await navigator.clipboard.writeText(await texto);
}

/** (11) 98765-4321 for a Brazilian mobile number; anything else as it is. */
function foneLegivel(tel: string): string {
  const n = tel.replace(/\D/g, "");
  return !tel.trim().startsWith("+") && n.length === 11 ? `(${n.slice(0, 2)}) ${n.slice(2, 7)}-${n.slice(7)}` : tel;
}

const ESPERA = "[link do convite]";
export const MODELOS: ChaveModelo[] = ["proxima", "convite", "boas-vindas", "lembrete", "livre"];

/** "Mensagem no WhatsApp": the templates as chips, the text editable, then "Abrir no WhatsApp" or "Copiar texto".
 *  `sessao`: a given session instead of the next one (the agenda's window, the room). `modelo`: the template to start with.
 *  A text with a new invite gets its link only when it goes (opened in WhatsApp or copied): an invite nobody sent never
 *  shows the patient as invited. */
export function WhatsAppDrawer({ pid, sessao, modelo, onClose }: { pid: number; sessao?: number; modelo?: ChaveModelo; onClose: () => void }) {
  const { ov } = useApp();
  const act = useAction();
  const toast = useToast();
  const { data: d, error, reload } = useData<MensagemWhatsapp>(`/patients/${pid}/whatsapp${sessao ? `?sessao=${sessao}` : ""}`);
  const [chave, setChave] = useState<ChaveModelo | null>(modelo ?? null);
  const [texto, setTexto] = useState("");
  const [convite, setConvite] = useState<string | null>(null);
  const [erroConvite, setErroConvite] = useState("");
  const [copiado, setCopiado] = useState(false);
  const [fone, setFone] = useState("");
  const pedido = useRef<Promise<string> | null>(null);
  const caixa = useRef<HTMLTextAreaElement>(null);
  // how the access was when the panel opened: the invite made here does not count as an earlier one it replaces
  const acessoAntes = useRef<string | null>(null);
  if (d && acessoAntes.current === null) acessoAntes.current = d.acesso;

  // the patient's way in: the clinic's page, open on the login form
  const acesso = ov ? enderecoPublico(ov.perfil.slug, ov.perfil.dominio, `/c/${ov.perfil.slug}/entrar`) : location.origin;
  const livres = d?.modelos.filter((m) => !m.indisponivel) ?? [];
  // the template asked for when it can be used; else the session's link, else a message of their own
  const atual: ChaveModelo | null = !d ? null : livres.some((m) => m.chave === chave) ? chave : livres.some((m) => m.chave === "proxima") ? "proxima" : "livre";
  const m = d?.modelos.find((x) => x.chave === atual);
  const precisaConvite = !!m?.texto.includes("{convite}");
  const [gerando, setGerando] = useState(false);
  const [mesmo, setMesmo] = useState<string | null>(null);  // the invite still waiting goes again as it is: when it expires
  const buscado = useRef(false);

  // a new invite link cancels the one sent before, so it is made only when the message goes (or a new one is asked for)
  const gerarConvite = (): Promise<string> => {
    if (pedido.current) return pedido.current;
    setGerando(true);
    pedido.current = api.post<{ caminho: string; slug: string }>(`/patients/${pid}/convite`).then(
      (r) => { const l = enderecoPublico(r.slug, ov?.perfil.dominio, r.caminho); setConvite(l); setMesmo(null); changed(); return l; },
      (e: Error) => { setErroConvite(e.message); pedido.current = null; throw e; },
    ).finally(() => setGerando(false));
    return pedido.current;
  };
  // an invite still waiting: its own link goes again, so the one sent before keeps working
  useEffect(() => {
    if (!precisaConvite || d?.acesso !== "convidado" || convite || buscado.current) return;
    buscado.current = true;
    api.get<LinkAcesso>(`/patients/${pid}/convite`).then((r) => {
      if (r.caminho && r.estado === "convidado" && !pedido.current) { setConvite(enderecoPublico(r.slug, ov?.perfil.dominio, r.caminho)); setMesmo(r.expira_em); }
    }, () => {});
  }, [precisaConvite, d?.acesso]);  // eslint-disable-line react-hooks/exhaustive-deps

  // choosing a template writes its text; from then on the text is the psychologist's to change
  useEffect(() => {
    if (!m) return;
    setTexto(m.texto.replace(/\{acesso\}/g, acesso).replace(/\{convite\}/g, convite ?? (erroConvite ? acesso : ESPERA)));
  }, [m?.chave, m?.texto, acesso]);  // eslint-disable-line react-hooks/exhaustive-deps
  // the invite link arrives after the text was written: it takes the placeholder's place, keeping any change made meanwhile
  const anterior = useRef<string | null>(null);
  useEffect(() => {
    if (convite || erroConvite) setTexto((t) => {
      const antes = anterior.current;  // a new link in place of the one shown (the same invite, then a new one)
      return (antes && convite ? t.split(antes).join(convite) : t).split(ESPERA).join(convite ?? acesso);
    });
    anterior.current = convite;
  }, [convite, erroConvite, acesso]);

  // the text as it goes: with the invite's link, made now if it is still a placeholder
  const comLink = (): Promise<string> => (texto.includes(ESPERA) ? gerarConvite().then((l) => texto.split(ESPERA).join(l)) : Promise.resolve(texto));
  const copiar = async () => {
    const pronto = comLink();
    pronto.catch(() => {});
    try { await copiarDepois(pronto); setCopiado(true); window.setTimeout(() => setCopiado(false), 2500); }
    catch { try { await pronto; caixa.current?.select(); toast("O texto ficou selecionado: copie com Ctrl+C (ou toque e segure, no celular)."); } catch (e) { toast((e as Error).message, true); } }
  };
  const abrir = () => { abrirWhatsappDepois(d!.whatsapp, comLink()).catch((e: Error) => toast(e.message, true)); };
  const salvarFone = async () => {
    if (await act(() => api.patch(`/patients/${pid}`, { telefone: fone }), "WhatsApp salvo no cadastro.")) reload();
  };

  const nome = d?.primeiro_nome || "o paciente";
  const pronto = !!d?.whatsapp && !!texto.trim();
  return (
    <Drawer title="Mensagem no WhatsApp" onClose={onClose}
      sub={d ? `Para ${d.nome}${d.whatsapp ? `, ${foneLegivel(d.telefone)}` : ""}` : undefined}
      footer={d && <>
        <button type="button" className="btn" onClick={copiar} disabled={!texto.trim() || gerando}><Copy size={15} />{copiado ? "Texto copiado" : "Copiar texto"}</button>
        {pronto && !texto.includes(ESPERA)
          ? <a className="btn primary" href={linkWhatsapp(d.whatsapp, texto)} target="_blank" rel="noopener noreferrer"><Icone nome="contato-whatsapp" size={16} />Abrir no WhatsApp</a>
          : <button type="button" className="btn primary" disabled={!pronto || gerando} onClick={abrir}><Icone nome="contato-whatsapp" size={16} />Abrir no WhatsApp</button>}
      </>}>
      {error ? <ErrorBox msg={error} retry={reload} /> : !d ? <Loading /> : (
        <>
          {!d.whatsapp && (
            <div className="col zap-sem-fone" style={{ gap: 10 }}>
              <b>Falta o WhatsApp de {nome}</b>
              <span className="small muted">Com o número no cadastro, a conversa abre direto no seu WhatsApp. Enquanto isso, dá para copiar o texto.</span>
              <Celular label="WhatsApp do paciente" hint={DICA_CELULAR} value={fone} onChange={setFone} obrigatorio={false} />
              <div><button type="button" className="btn sm" disabled={!celularOk(fone)} onClick={salvarFone}>Salvar o número</button></div>
            </div>
          )}
          <div className="col" style={{ gap: 8 }}>
            <span className="small muted">Modelo</span>
            <div className="zap-modelos" role="radiogroup" aria-label="Modelo da mensagem">
              {d.modelos.map((x) => (
                <button key={x.chave} type="button" role="radio" aria-checked={x.chave === atual} disabled={!!x.indisponivel}
                  title={x.indisponivel || undefined} onClick={() => setChave(x.chave)}>{x.nome}</button>
              ))}
            </div>
            {d.modelos.some((x) => x.indisponivel) && <span className="tiny muted">O link e o lembrete aparecem quando houver uma sessão marcada.</span>}
          </div>
          <Field label="Mensagem">
            <textarea ref={caixa} className="input" rows={8} value={texto} onChange={(e) => setTexto(e.target.value)} />
          </Field>
          {d.sessao && (atual === "proxima" || atual === "lembrete") && (
            <p className="tiny muted">Sessão de {d.sessao.quando}: {d.sessao.sala.tipo === "meet" ? "link do Google Meet desta sessão." : "sala do Navid, pelo app do paciente."}</p>
          )}
          {precisaConvite && texto.includes(ESPERA) && (
            <p className="tiny muted" role="status">{gerando ? "Criando o link do convite..." : `O link do convite entra no lugar de ${ESPERA} quando você abrir no WhatsApp ou copiar o texto. Vale por 7 dias e funciona uma vez.`}
              {acessoAntes.current === "convidado" && !gerando ? ` ${nome.charAt(0).toUpperCase() + nome.slice(1)} já tem um convite: o link novo cancela o anterior.` : ""}</p>
          )}
          {precisaConvite && mesmo && convite && (
            <div className="row wrap" style={{ gap: 10 }}>
              <span className="tiny muted" role="status">É o mesmo link do convite enviado antes, válido até {mesmo.slice(8, 10)}/{mesmo.slice(5, 7)}.</span>
              <button type="button" className="btn sm ghost" onClick={() => { pedido.current = null; gerarConvite().catch(() => {}); }} disabled={gerando}>{gerando ? "Criando o link" : "Gerar link novo"}</button>
            </div>
          )}
          {precisaConvite && !mesmo && (convite || erroConvite) && (
            <p className="tiny muted" role="status">{erroConvite ? `${erroConvite} No lugar do convite vai o endereço da clínica.`
              : `O link do convite vale por 7 dias e funciona uma vez.${acessoAntes.current === "convidado" ? " Ele substitui o convite anterior." : ""}`}</p>
          )}
          <p className="small muted">A conversa abre no seu WhatsApp, com o texto pronto. Você confere e envia de lá.</p>
        </>
      )}
    </Drawer>
  );
}
