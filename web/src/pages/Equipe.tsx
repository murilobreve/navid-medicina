import { useState } from "react";
import { KeyRound, LogOut, UserPlus } from "lucide-react";
import { useApp } from "../App";
import { api } from "../lib/api";
import { ago, dm, dmHora, first, hm, plural } from "../lib/format";
import { enderecoPublico } from "../lib/marca";
import { linkConfig, ondeConfig } from "../lib/configuracoes";
import { onLink } from "../lib/router";
import { Chip, Drawer, ErrorBox, Field, Loading, Vazio, useAction, useConfirmar, useData, useToast } from "../components/ui";
import type { CatalogoEquipe, Colaborador, ConviteEquipe, EquipeLista, Historico, Permissao } from "../lib/types";

/** Configurações, Equipe: the clinic's owner (the master) invites people to work in the clinic, gives each one the
 *  switches of their função and reads who did what. Only the master sees it. Navid Medicina do Trabalho: what each
 *  person opens comes from the occupational switches (app/equipe.py AREAS: empresas, atendimentos, the clinical areas,
 *  SST, financeiro...), and each clinical area sees only its part of the exam (app/atendimentos.py). The psychology
 *  areas (the agenda of sessions, the patients, the waiting list, their documents and messages) and the per-patient
 *  clinical access stay on the server and out of this screen. */
const VISTAS = [["pessoas", "Pessoas"], ["historico", "Histórico"]] as const;

/** The switches' areas that belong to the psychology practice: kept as they are, never shown. */
const AREAS_PSICOLOGIA = new Set(["agenda", "pacientes", "espera", "documentos", "mensagens"]);
/** A clinic's words for the switches the server still names for a psychology practice: [rótulo, dica]. */
const ROTULOS_OC: Record<string, [string, string]> = {
  financeiro_ver: ["Ver as faturas e os recebimentos", ""],
  financeiro_cobrar: ["Gerar e enviar as faturas e registrar os pagamentos", ""],
  financeiro_caixa: ["Custos, fluxo de caixa e impostos", ""],
  site: ["Editar o site, os artigos e a aparência", ""],
  configuracoes: ["Mudar a chave Pix da clínica", "Ela vai no Pix das faturas. A equipe, o plano e os dados da clínica ficam só com você."],
};
/** The catalog as a clinic sees it: the occupational areas, in the clinic's words. */
function catalogoOc(cat: CatalogoEquipe): CatalogoEquipe {
  return { ...cat, areas: cat.areas.filter((a) => !AREAS_PSICOLOGIA.has(a.chave)).map((a) => ({ ...a,
    itens: a.itens.map((i) => (ROTULOS_OC[i.chave] ? { ...i, rotulo: ROTULOS_OC[i.chave][0], dica: ROTULOS_OC[i.chave][1] } : i)) })) };
}
/** In the list, what each person opens, short: the clinical areas and SST one by one, the others by area. */
const CURTOS: Record<string, string> = {
  triagem: "Triagem", exames_lancar: "Exames complementares", audiometria: "Audiometria", psicossocial: "Avaliação psicossocial",
  exame_clinico: "Exame clínico e prontuário", pcmso: "PCMSO", pgr: "PGR", documentos_sst: "Documentos de SST", esocial: "eSocial",
};
function areasDe(m: Colaborador, cat: CatalogoEquipe): string[] {
  return cat.areas.flatMap((a) => {
    const ligados = a.itens.filter((i) => m.permissoes.includes(i.chave));
    if (!ligados.length) return [];
    return a.chave === "clinico_oc" || a.chave === "sst" ? ligados.map((i) => CURTOS[i.chave] ?? i.rotulo) : [a.chave === "configuracoes" ? "Chave Pix" : a.nome];
  });
}
/** The council of each função, for the registry field (the number only goes on the ASO and the reports). */
const CONSELHO: Record<string, string> = { medico: "CRM", enfermagem: "Coren", tec_enfermagem: "Coren", fono: "CRFa", psicologo: "CRP", estagiario: "CRP", engenharia: "CREA" };
/** The functions a clinic invites: the psychology intern stays with whoever already has it. */
const FUNCOES_FORA = new Set(["estagiario"]);

export default function Equipe() {
  const [vista, setVista] = useState<"pessoas" | "historico">("pessoas");
  const { data: bruto, error, reload } = useData<EquipeLista>("/colaboradores");
  const data = bruto && { ...bruto, ...catalogoOc(bruto) };
  const [convidar, setConvidar] = useState(false);
  const [editar, setEditar] = useState<number | null>(null);
  const [link, setLink] = useState<{ convite: ConviteEquipe; nome: string; telefone: string } | null>(null);
  if (error) return <ErrorBox msg={error} retry={reload} />;
  if (!data) return <Loading />;
  const membro = data.membros.find((m) => m.id === editar) ?? null;
  // the arrows move between the two tabs, as in any tab list
  const setas = (e: React.KeyboardEvent) => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    e.preventDefault();
    const outra = vista === "pessoas" ? "historico" : "pessoas";
    setVista(outra);
    document.getElementById(`eq-aba-${outra}`)?.focus();
  };
  return (
    <>
      <section className="card col" style={{ gap: 14 }}>
        <div className="row wrap" style={{ justifyContent: "space-between", gap: 12 }}>
          <div className="col" style={{ gap: 4, maxWidth: 620 }}>
            <h2 className="h3">Equipe da clínica</h2>
            <p className="small muted">Médicos, enfermagem, fonoaudiologia, psicologia, engenharia de segurança, recepção e financeiro: cada pessoa entra com o próprio e-mail e vê só o que a função permite. Cada área clínica vê só a sua parte do atendimento.</p>
          </div>
          <div className="toggle-row" role="tablist" aria-label="Equipe" onKeyDown={setas}>
            {VISTAS.map(([k, l]) => (
              <button key={k} id={`eq-aba-${k}`} type="button" role="tab" aria-selected={vista === k} aria-controls={`eq-painel-${k}`} tabIndex={vista === k ? 0 : -1}
                className={`opt ${vista === k ? "on" : ""}`} onClick={() => setVista(k)}>{l}</button>
            ))}
          </div>
        </div>
        {vista === "pessoas" && (
          <div id="eq-painel-pessoas" role="tabpanel" aria-labelledby="eq-aba-pessoas" className="col" style={{ gap: 14 }}>
            <div><button type="button" className="btn primary" onClick={() => setConvidar(true)}><UserPlus size={16} />Convidar pessoa</button></div>
            {data.membros.length === 0 ? (
              <Vazio compacto cena="inicio-paciente" titulo="Ninguém na equipe ainda">
                Convide quem trabalha com você. A pessoa recebe um link para criar a senha e aceitar o termo de confidencialidade.
              </Vazio>
            ) : (
              <ul className="equipe-lista">
                {data.membros.map((m) => <LinhaMembro key={m.id} m={m} cat={data} abrir={() => setEditar(m.id)} />)}
              </ul>
            )}
            <p className="tiny muted">Você é o acesso principal: só você convida, muda permissões, vê o plano e apaga os dados da clínica. Esta lista é de quem entra no Navid; para mostrar profissionais na página da clínica, use <a href={linkConfig("personalizar")} onClick={onLink(linkConfig("personalizar"))}>{ondeConfig("personalizar")}</a>, Profissionais na página.</p>
          </div>
        )}
      </section>
      {vista === "historico" && <div id="eq-painel-historico" role="tabpanel" aria-labelledby="eq-aba-historico"><HistoricoEquipe /></div>}
      {convidar && <Convidar cat={data} onClose={() => setConvidar(false)} onConvite={(c, nome, telefone) => { setConvidar(false); setLink({ convite: c, nome, telefone }); }} />}
      {membro && <Editar m={membro} cat={data} onClose={() => setEditar(null)}
        onConvite={(c) => { setEditar(null); setLink({ convite: c, nome: membro.nome, telefone: membro.telefone }); }} />}
      {link && <LinkConvite {...link} onClose={() => setLink(null)} />}
    </>
  );
}

// an invite whose link no longer opens (cancelled when the person was deactivated, or past its days)
const conviteParou = (m: Colaborador, agora?: string) => m.status === "convite" && (!m.convite_expira || (!!agora && m.convite_expira <= agora));

function statusChip(m: Colaborador, agora?: string) {
  if (m.status === "desativado") return <Chip tone="outline">Desativado</Chip>;
  if (conviteParou(m, agora)) return <Chip tone="warn">Precisa de um link novo</Chip>;
  if (m.status === "convite") return <Chip tone="warn">Convite pendente</Chip>;
  return <Chip tone="ok">Ativo</Chip>;
}

function LinhaMembro({ m, cat, abrir }: { m: Colaborador; cat: CatalogoEquipe; abrir: () => void }) {
  const { ov } = useApp();
  const areas = areasDe(m, cat);
  const conselho = CONSELHO[m.funcao];
  // the council from the função, unless the number was typed with it ("CRM 223344", from before the field asked for the number only)
  const registro = m.registro ? `${conselho && !/^[A-Za-z]/.test(m.registro) ? `${conselho} ` : ""}${m.registro}${m.registro_uf ? `/${m.registro_uf}` : ""}` : "";
  return (
    <li className={m.status === "desativado" ? "off" : ""}>
      <span className="retrato ini" style={{ width: 40, height: 40, fontSize: 16 }} aria-hidden>{(m.nome || "?")[0].toUpperCase()}</span>
      <div className="col" style={{ gap: 2, minWidth: 0 }}>
        <div className="row wrap" style={{ gap: 8 }}><b>{m.nome}</b>{statusChip(m, ov?.agora)}</div>
        <span className="small muted ellipsis">{[m.funcao_nome, registro, m.email].filter(Boolean).join(", ")}</span>
        <span className="tiny muted">{areas.length ? `Abre: ${areas.join(", ")}.` : "Nenhuma área liberada."}</span>
        <span className="tiny faint">{m.status === "desativado" ? (m.ultimo_acesso && ov ? `Último acesso ${ago(m.ultimo_acesso, ov.agora)}` : "Nunca entrou")
          : conviteParou(m, ov?.agora) ? "O link de acesso parou de valer e a pessoa ainda não criou a senha. Gere um link novo em Gerenciar."
          : m.status === "convite" ? `Convite enviado em ${dm(m.convidado_em)}${m.convite_expira ? `, vale até ${dm(m.convite_expira)}` : ""}`
          : m.ultimo_acesso && ov ? `Último acesso ${ago(m.ultimo_acesso, ov.agora)}` : "Ainda não entrou"}</span>
      </div>
      <button type="button" className="btn sm" onClick={abrir}>Gerenciar</button>
    </li>
  );
}

/* ---------------------------------------------------------------- switches */
/** The switches of every area, with the ones a switch needs turned on along with it. */
function Permissoes({ cat, valor, set }: { cat: CatalogoEquipe; valor: Permissao[]; set: (v: Permissao[]) => void }) {
  const alternar = (k: Permissao, on: boolean) => {
    let nova = on ? [...valor, k] : valor.filter((x) => x !== k);
    if (on && cat.depende[k]) nova = [...nova, cat.depende[k]!];
    // turning off a switch that others need turns those off too
    if (!on) nova = nova.filter((x) => cat.depende[x] !== k);
    set(Array.from(new Set(nova)));
  };
  return (
    <div className="perm-areas">
      {cat.areas.map((a) => (
        <fieldset key={a.chave} className="perm-area">
          <legend>{a.nome}</legend>
          {a.itens.map((i) => (
            <label key={i.chave} className="perm">
              <input type="checkbox" className="switch" checked={valor.includes(i.chave)} onChange={(e) => alternar(i.chave, e.target.checked)} />
              <span className="col" style={{ gap: 1 }}><span>{i.rotulo}</span>{i.dica && <span className="tiny muted">{i.dica}</span>}</span>
            </label>
          ))}
        </fieldset>
      ))}
    </div>
  );
}

/** `padrao`: a new função brings its default switches along (the invite); editing keeps the ones already chosen. */
function FuncaoCampos({ cat, f, setF, padrao }: { cat: CatalogoEquipe; f: Dados; setF: (f: Dados) => void; padrao?: boolean }) {
  return (
    <>
      <Field label="Função">
        <select className="input" value={f.funcao} onChange={(e) => setF({ ...f, funcao: e.target.value, ...(padrao ? { permissoes: cat.funcoes.find((x) => x.chave === e.target.value)?.padrao ?? [] } : {}) })}>
          {cat.funcoes.filter((x) => !FUNCOES_FORA.has(x.chave) || x.chave === f.funcao).map((x) => <option key={x.chave} value={x.chave}>{x.nome}</option>)}
        </select>
      </Field>
      {f.funcao === "outro" && <Field label="Qual função" hint="Como aparece para a equipe, por exemplo Auxiliar de limpeza."><input className="input" value={f.funcao_outra} maxLength={60} onChange={(e) => setF({ ...f, funcao_outra: e.target.value })} /></Field>}
    </>
  );
}

interface Dados { nome: string; email: string; funcao: string; funcao_outra: string; telefone: string; permissoes: Permissao[]; registro: string; registro_uf: string }

/** The professional registry (CRM, Coren, CRFa, CRP, CREA): the number only, as it goes on the ASO, the reports and
 *  the eSocial (the council comes from the função). */
function RegistroCampos({ f, setF }: { f: Dados; setF: (d: Dados) => void }) {
  const conselho = CONSELHO[f.funcao];
  return (
    <div className="two">
      <Field label={conselho ? `Número do ${conselho} (opcional)` : "Número do registro profissional (opcional)"}
        hint={`Só o número, sem a sigla${conselho ? ` do ${conselho}` : " do conselho"}. Vai no ASO e nos laudos.`}>
        <input className="input" inputMode="numeric" value={f.registro} onChange={(e) => setF({ ...f, registro: e.target.value })} placeholder="123456" />
      </Field>
      <Field label="UF do registro"><input className="input" value={f.registro_uf} maxLength={2} onChange={(e) => setF({ ...f, registro_uf: e.target.value.toUpperCase() })} placeholder="SP" /></Field>
    </div>
  );
}

/* ---------------------------------------------------------------- invite */
function Convidar({ cat, onClose, onConvite }: { cat: CatalogoEquipe; onClose: () => void; onConvite: (c: ConviteEquipe, nome: string, telefone: string) => void }) {
  const act = useAction();
  const [f, setF] = useState<Dados>({ nome: "", email: "", funcao: cat.funcoes[0].chave, funcao_outra: "", telefone: "", permissoes: cat.funcoes[0].padrao,
    registro: "", registro_uf: "" });
  const enviar = async () => {
    const r = await act(() => api.post<ConviteEquipe>("/colaboradores", f), "Convite criado.");
    if (r) onConvite(r, f.nome, f.telefone);
  };
  return (
    <Drawer title="Convidar pessoa" sub="A pessoa recebe um link para criar a senha. As permissões começam pelas da função e você ajusta como quiser." onClose={onClose}
      sujo={!!(f.nome.trim() || f.email.trim() || f.telefone.trim())}
      footer={<div className="row wrap"><button type="button" className="btn primary" disabled={!f.nome.trim() || !f.email.trim()} onClick={enviar}>Criar convite</button>
        <button type="button" className="btn ghost" onClick={onClose}>Cancelar</button></div>}>
      <div className="form">
        <Field label="Nome"><input className="input" value={f.nome} onChange={(e) => setF({ ...f, nome: e.target.value })} autoFocus /></Field>
        <Field label="E-mail" hint="O e-mail de acesso da pessoa. Não pode ser de outra conta no Navid, nem de um acesso do portal das empresas."><input className="input" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
        <FuncaoCampos cat={cat} f={f} setF={setF} padrao />
        <RegistroCampos f={f} setF={setF} />
        <Field label="Celular (opcional)" hint="Para mandar o convite pelo WhatsApp e o código de entrada por SMS. Só números, por exemplo 11987654321.">
          <input className="input" inputMode="tel" value={f.telefone} onChange={(e) => setF({ ...f, telefone: e.target.value })} placeholder="11987654321" />
        </Field>
        <div className="col" style={{ gap: 6 }}>
          <b className="small">O que essa pessoa pode fazer</b>
          <Permissoes cat={cat} valor={f.permissoes} set={(v) => setF({ ...f, permissoes: v })} />
        </div>
        <p className="note brand small">Cada área clínica vê só a sua parte do atendimento: o médico, o prontuário inteiro; a enfermagem, a triagem e a ficha aberta; a fonoaudiologia, as audiometrias; a psicologia, a avaliação psicossocial. Recepção, financeiro e engenharia veem no máximo apto ou inapto.</p>
      </div>
    </Drawer>
  );
}

/** The link to send: copy it, or open WhatsApp with the message ready. */
function LinkConvite({ convite, nome, telefone, onClose }: { convite: ConviteEquipe; nome: string; telefone: string; onClose: () => void }) {
  const { ov } = useApp();
  const [copiado, setCopiado] = useState(false);
  const link = enderecoPublico(convite.slug, ov?.perfil.dominio, convite.caminho);
  const msg = convite.mensagem.replace("{link}", link);
  const fone = telefone.replace(/\D/g, "");
  const copiar = async () => {
    try { await navigator.clipboard.writeText(msg); setCopiado(true); window.setTimeout(() => setCopiado(false), 2500); }
    catch { const el = document.getElementById("convite-equipe"); if (el) { const r = document.createRange(); r.selectNodeContents(el); getSelection()?.removeAllRanges(); getSelection()?.addRange(r); } }
  };
  return (
    <Drawer title={`Link de acesso de ${first(nome)}`} sub={`O link funciona uma vez e vale até ${dm(convite.expira_em)}.`} onClose={onClose}>
      <div className="col" style={{ gap: 10 }}>
        <div className="code" id="convite-equipe">{msg}</div>
        <div className="row wrap">
          <button type="button" className="btn primary" onClick={copiar}>{copiado ? "Mensagem copiada" : "Copiar mensagem"}</button>
          {fone.length >= 10 && <a className="btn" href={`https://wa.me/55${fone}?text=${encodeURIComponent(msg)}`} target="_blank" rel="noreferrer">Abrir no WhatsApp</a>}
        </div>
        <p className="tiny muted">Ao abrir, {first(nome)} vê a sua clínica, lê o termo de confidencialidade e cria a senha. Depois entra pela página de entrada do Navid, com o e-mail.</p>
      </div>
    </Drawer>
  );
}

/* ---------------------------------------------------------------- manage one person */
/** One person: the name, the função, the registry, the phone and the switches; then the access (a new link, out of
 *  every device, deactivate, remove). Navid Medicina do Trabalho: the per-patient clinical access of a psychology
 *  practice is not offered: each clinical area comes with its função's switches and sees only its part of the exam. */
function Editar({ m, cat, onClose, onConvite }: { m: Colaborador; cat: CatalogoEquipe; onClose: () => void; onConvite: (c: ConviteEquipe) => void }) {
  const act = useAction();
  const toast = useToast();
  const perguntar = useConfirmar();
  const { ov } = useApp();
  const [f, setF] = useState<Dados>({ nome: m.nome, email: m.email, funcao: m.funcao, funcao_outra: m.funcao_outra, telefone: m.telefone, permissoes: m.permissoes,
    registro: m.registro ?? "", registro_uf: m.registro_uf ?? "" });
  const [remover, setRemover] = useState(false);
  const desativado = m.status === "desativado";
  const salvar = async () => {
    const corpo = { nome: f.nome, funcao: f.funcao, funcao_outra: f.funcao_outra, telefone: f.telefone, permissoes: f.permissoes, registro: f.registro, registro_uf: f.registro_uf };
    if (await act(() => api.patch(`/colaboradores/${m.id}`, corpo), "Acesso atualizado.")) onClose();
  };
  const acao = async (caminho: string, ok: string) => { if (await act(() => api.post(`/colaboradores/${m.id}/${caminho}`, {}), ok)) onClose(); };
  const novoLink = async () => { const r = await act(() => api.post<ConviteEquipe>(`/colaboradores/${m.id}/convite`, {}), "Link novo criado."); if (r) onConvite(r); };
  const desativar = async () => {
    if (await perguntar({ titulo: `Desativar o acesso de ${first(m.nome)}?`, confirmar: "Desativar", perigo: true,
      texto: m.status === "convite" ? "O link do convite para de valer. Ao reativar, você recebe um link novo para mandar."
        : `${first(m.nome)} sai de todos os aparelhos na hora e não entra até você reativar. O histórico continua guardado.` }))
      await acao("desativar", m.status === "convite" ? "Convite cancelado. Ao reativar, você recebe um link novo." : `Acesso desativado. ${first(m.nome)} saiu de todos os aparelhos.`);
  };
  // someone who never created a password comes back with a new link (the old one stopped working when deactivated)
  const reativar = async () => {
    const r = await act(() => api.post<Colaborador & { convite?: ConviteEquipe }>(`/colaboradores/${m.id}/reativar`, {}));
    if (!r) return;
    if (r.convite) { toast("Acesso reativado. O convite anterior parou de valer: mande este link novo."); onConvite(r.convite); }
    else { toast("Acesso reativado."); onClose(); }
  };
  const mudouAlgo = f.nome !== m.nome || f.funcao !== m.funcao || f.funcao_outra !== m.funcao_outra || f.telefone !== m.telefone
    || f.registro !== (m.registro ?? "") || f.registro_uf !== (m.registro_uf ?? "")
    || f.permissoes.slice().sort().join() !== m.permissoes.slice().sort().join();
  return (
    <Drawer title={m.nome} sub={`${m.funcao_nome}, ${m.email}`} onClose={onClose} sujo={mudouAlgo}
      footer={<div className="row wrap"><button type="button" className="btn primary" disabled={!f.nome.trim()} onClick={() => salvar()}>Salvar</button>
        <button type="button" className="btn ghost" onClick={onClose}>Cancelar</button></div>}>
      <div className="form">
        {desativado && <p className="note small">Acesso desativado em {m.desativado_em ? dm(m.desativado_em) : ""}. A pessoa não entra até você reativar.</p>}
        <Field label="Nome"><input className="input" value={f.nome} onChange={(e) => setF({ ...f, nome: e.target.value })} /></Field>
        <FuncaoCampos cat={cat} f={f} setF={setF} />
        <RegistroCampos f={f} setF={setF} />
        <Field label="Celular (opcional)" hint="Só números, por exemplo 11987654321."><input className="input" inputMode="tel" value={f.telefone} onChange={(e) => setF({ ...f, telefone: e.target.value })} /></Field>
        <div className="col" style={{ gap: 6 }}>
          <div className="row wrap" style={{ justifyContent: "space-between", gap: 8 }}>
            <b className="small">O que essa pessoa pode fazer</b>
            <button type="button" className="linkbtn small" onClick={() => setF({ ...f, permissoes: cat.funcoes.find((x) => x.chave === f.funcao)?.padrao ?? [] })}>Voltar ao padrão da função</button>
          </div>
          <Permissoes cat={cat} valor={f.permissoes} set={(v) => setF({ ...f, permissoes: v })} />
          <span className="tiny muted">Nas áreas clínicas, cada profissional vê só a sua parte do atendimento, e quem abre um dado clínico fica no Histórico.</span>
        </div>
        <div className="col" style={{ gap: 8 }}>
          <b className="small">Acesso</b>
          <span className="tiny muted">{m.termo_em ? `Aceitou o termo de confidencialidade em ${dmHora(m.termo_em)}.` : "Ainda não aceitou o termo de confidencialidade."} {plural(m.sessoes, "aparelho conectado", "aparelhos conectados")}.</span>
          <div className="row wrap">
            {!desativado && <button type="button" className="btn sm" onClick={novoLink}><KeyRound size={14} />{conviteParou(m, ov?.agora) ? "Gerar link novo" : m.status === "convite" ? "Reenviar convite" : "Link para senha nova"}</button>}
            {!desativado && m.sessoes > 0 && <button type="button" className="btn sm" onClick={() => acao("sair", "Sessões encerradas em todos os aparelhos.")}><LogOut size={14} />Sair de todos os aparelhos</button>}
            {desativado ? <button type="button" className="btn sm" onClick={reativar}>Reativar</button>
              : <button type="button" className="btn sm" onClick={desativar}>Desativar</button>}
            <button type="button" className="btn sm ghost" onClick={() => setRemover(true)}>Remover</button>
          </div>
          {remover && (
            <div className="confirm"><span className="small">Remover {m.nome} da equipe? A conta é apagada e o e-mail fica livre. O que a pessoa fez continua no Histórico. Para só bloquear, use Desativar.</span>
              <div className="row"><button type="button" className="btn sm danger" onClick={async () => { if (await act(() => api.del(`/colaboradores/${m.id}`), "Pessoa removida da equipe.")) onClose(); }}>Remover</button>
                <button type="button" className="btn sm ghost" onClick={() => setRemover(false)}>Manter na equipe</button></div></div>
          )}
        </div>
      </div>
    </Drawer>
  );
}

/* ---------------------------------------------------------------- history */
const ACOES: [string, string][] = [["", "Tudo"], ["entradas", "Entradas e saídas"], ["clinico", "Dados clínicos abertos"], ["alteracao", "Alterações"], ["equipe", "Equipe"], ["termo", "Termo"]];
const ROTULO: Record<string, string> = { entrou: "Entrada", saiu: "Saída", clinico: "Dado clínico", alteracao: "Alteração", equipe: "Equipe", termo: "Termo" };

function HistoricoEquipe() {
  const { ov } = useApp();
  const [pessoa, setPessoa] = useState("");
  const [acao, setAcao] = useState("");
  const [mais, setMais] = useState<Historico["itens"]>([]);
  const [fim, setFim] = useState<boolean | null>(null);
  const qs = new URLSearchParams({ ...(pessoa ? { pessoa } : {}), ...(acao ? { acao } : {}) }).toString();
  const { data, error, reload } = useData<Historico>(`/colaboradores/historico${qs ? `?${qs}` : ""}`);
  const itens = [...(data?.itens ?? []), ...mais];
  const carregarMais = async () => {
    const ultimo = itens[itens.length - 1];
    if (!ultimo) return;
    const r = await api.get<Historico>(`/colaboradores/historico?${qs}${qs ? "&" : ""}antes=${ultimo.id}`);
    setMais((x) => [...x, ...r.itens]);
    setFim(!r.mais);
  };
  const trocar = (f: () => void) => { setMais([]); setFim(null); f(); };
  if (error) return <ErrorBox msg={error} retry={reload} />;
  return (
    <section className="card col" style={{ gap: 12 }}>
      <div className="col" style={{ gap: 4 }}>
        <h2 className="h3">Histórico de acessos e alterações</h2>
        <p className="small muted">Quem entrou, quem abriu dados clínicos dos colaboradores e o que cada pessoa mudou nos atendimentos, nas empresas e no financeiro. Fica guardado mesmo depois que a pessoa sai da equipe.</p>
      </div>
      <div className="row wrap" style={{ gap: 10 }}>
        <label className="field" style={{ minWidth: 200 }}><span>Pessoa</span>
          <select className="input" value={pessoa} onChange={(e) => trocar(() => setPessoa(e.target.value))}>
            <option value="">Todas</option>
            {data?.pessoas.map((p) => <option key={p.user_id} value={p.user_id}>{p.nome}{p.papel === "psi" ? " (você)" : ""}</option>)}
          </select>
        </label>
        <label className="field" style={{ minWidth: 200 }}><span>O quê</span>
          <select className="input" value={acao} onChange={(e) => trocar(() => setAcao(e.target.value))}>
            {ACOES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </label>
      </div>
      {!data ? <Loading /> : itens.length === 0 ? <p className="small muted">Nada registrado ainda.</p> : (
        <ul className="historico">
          {itens.map((i) => (
            <li key={i.id}>
              <span className="quando num" title={i.quando.replace("T", " ")}>{dm(i.quando)} {hm(i.quando)}</span>
              <span className="col" style={{ gap: 1, minWidth: 0 }}>
                <span><b>{i.nome}</b>{i.papel === "psi" && <span className="tiny muted"> (responsável)</span>} <span className={`hist-tag ${i.acao}`}>{ROTULO[i.acao] ?? i.acao}</span></span>
                <span className="small">{i.texto}</span>
                {i.ip && <span className="tiny faint">Rede {i.ip}{ov && i.quando.slice(0, 10) === ov.agora.slice(0, 10) ? ", hoje" : ""}</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
      {data && (fim === null ? data.mais : !fim) && <div><button type="button" className="btn sm" onClick={carregarMais}>Carregar mais</button></div>}
    </section>
  );
}
