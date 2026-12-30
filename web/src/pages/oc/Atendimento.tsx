/** Navid Medicina do Trabalho: a ficha de um atendimento (/atendimentos/:id). O cabeçalho com o que dá para fazer agora
 *  (a chegada, chamar no painel da sala de espera, a guia de encaminhamento, remarcar, cancelar, reabrir, o ASO), os
 *  dados do colaborador e da função, e a parte de cada profissional: a triagem da enfermagem (cada sinal vital na faixa
 *  que o servidor aceita), os exames complementares (a audiometria classificada pelo Anexo II da NR-7, a avaliação
 *  psicossocial e os demais), o exame clínico (cada sistema do exame físico respondido, nunca "sem alterações" por
 *  padrão) e a conclusão no ASO, com o que ainda falta para concluir.
 *
 *  O sigilo é do servidor (atendimentos.ficha): ele só manda o que a pessoa pode ver. Cada parte aparece quando os seus
 *  dados vieram (a triagem, a anamnese, o resultado de cada exame), e `acesso` diz o que ela pode lançar. Enquanto o
 *  atendimento está em aberto, a ficha se atualiza a cada 20 segundos; o que está sendo digitado não se perde. */
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { CalendarClock, CalendarPlus, Check, FileText, History, Megaphone, PackageCheck, Plus, Printer, RotateCcw, UserCheck, UserX, X } from "lucide-react";
import { useAcesso, useApp } from "../../App";
import { abrirPrevia, api } from "../../lib/api";
import { first, isoMin, plural } from "../../lib/format";
import { onLink } from "../../lib/router";
import { Chip, ErrorBox, Field, Hint, Loading, useAction, useAvisoAoSair, useConfirmar, useData, useToast } from "../../components/ui";
import { Audiograma, ConclusaoChip, Dado, EtapaChip, RiscoChip, useCatalogoOc } from "../../components/Ocupacional";
import {
  TIPO_NOME, abrirFolha, dataBr, dataHoraBr,
  type Anamnese, type AudiometriaHistorico, type CatalogoOc, type Emprego, type ExameFicha, type Ficha, type Orelha, type StatusAtendimento, type Tom, type Triagem,
  type ValoresAudiometria,
} from "../../lib/oc";
import { BotaoChamar, BotaoGuia, MarcarDrawer, agruparExames, chamadaDe, podeGuia, useCancelar, useChamadas, useRecepcao } from "./Atendimentos";
import "./atendimento.css";
import "./recepcao.css";

const EM_ABERTO: StatusAtendimento[] = ["solicitado", "agendado", "aguardando", "em_atendimento"];
const SEXO: Record<string, string> = { M: "Masculino", F: "Feminino" };
type Classif = NonNullable<ValoresAudiometria["classificacao"]>;
type Lado = "od" | "oe";
type Via = "aerea" | "ossea";
const LADOS: [Lado, string][] = [["od", "Orelha direita"], ["oe", "Orelha esquerda"]];

/* ---------------------------------------------------------------- small helpers */
/** A number as the clinic writes it (36,5) in a field; the server reads the comma too. */
const numTxt = (v?: number | null) => (v === undefined || v === null ? "" : String(v).replace(".", ","));
/** A number to read, with its unit ("36,5 °C"). */
const numBr = (v?: number | null, un = "") => (v === undefined || v === null ? "" : `${v.toLocaleString("pt-BR")}${un ? ` ${un}` : ""}`);
const lerNum = (s: string) => { const n = Number(s.replace(",", ".")); return s.trim() && Number.isFinite(n) ? n : null; };
const medicoTxt = (m?: { nome?: string; crm?: string; uf?: string } | null) =>
  (m?.nome ? `${m.nome}${m.crm ? `, CRM ${m.crm}${m.uf ? `/${m.uf}` : ""}` : ""}` : "");
const umDosDois = (ev?: string | null) => ev === "desencadeamento" || ev === "agravamento";
/** What GET /oc/atendimentos/{id} adds (app/atendimentos.py): `alertas`, the data the ASO lacks (a function without risks,
 *  a company without the PCMSO's physician); `falta_para_concluir`, what keeps the exam from being concluded (the server
 *  refuses with 409 meanwhile). Absent on an older server: the ficha then works as before. */
type Avisos = { alertas?: string[]; falta_para_concluir?: string[] };
const avisos = (f: Ficha) => f as Ficha & Avisos;
/** An exam the company's PCMSO asks for in this kind of exam: the physician dispenses it, nobody takes it out. */
const doPcmso = (e: ExameFicha) => !!e.do_pcmso;

/** JSON with the keys in order: the same answers given in another order read as the same. */
const json = (v: unknown) => JSON.stringify(v, (_k, x: unknown) => (x && typeof x === "object" && !Array.isArray(x)
  ? Object.fromEntries(Object.entries(x as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : x));

/** A form over what the server has. It follows the server (someone else saved, the 20-second refresh) while nothing was
 *  typed in it; `sujo` says something typed is not saved yet. After a save, set it from the answer. */
function useFormulario<T>(doServidor: T) {
  const txt = json(doServidor);
  const [f, setF] = useState<T>(doServidor);
  const [base, setBase] = useState(txt);
  if (txt !== base) {
    setBase(txt);
    if (json(f) === base) setF(doServidor);
  }
  return [f, setF, json(f) !== txt] as const;
}

/* ---------------------------------------------------------------- the page */
export default function Atendimento({ id }: { id: number }) {
  const { ov } = useApp();
  const [vivo, setVivo] = useState(true);
  const [focarAso, setFocarAso] = useState(false);  // just concluded: the ASO's card comes into view, its print button focused
  // `keep`: the refresh stops when the exam is closed without blanking the page
  const { data: f, error, reload } = useData<Ficha>(`/oc/atendimentos/${id}`, vivo ? 20000 : 0, true);
  const { data: cat, error: erroCat, reload: reloadCat } = useCatalogoOc();
  const aberto = !f || EM_ABERTO.includes(f.status);
  if (aberto !== vivo) setVivo(aberto);
  if (error && !f) return <ErrorBox msg={error} retry={reload} voltar={{ href: "/atendimentos", rotulo: "Ver os atendimentos" }} />;
  if (erroCat && !cat) return <ErrorBox msg={erroCat} retry={reloadCat} />;
  if (!f || !cat) return <Loading />;
  const hoje = (ov?.agora ?? isoMin(new Date())).slice(0, 10);
  return (
    <>
      <Cabecalho f={f} hoje={hoje} />
      <IndiceEtapas f={f} />
      {f.status === "cancelado" && <div className="note" role="status">Este exame foi cancelado{f.motivo_cancelamento ? `: ${f.motivo_cancelamento}` : "."}</div>}
      {f.status === "faltou" && (
        <div className="note" role="status">
          {first(f.trabalhador.nome)} não compareceu{f.agendado_para ? ` ao exame de ${dataHoraBr(f.agendado_para)}` : ""}.
          {f.acesso.agenda ? " Remarque, ou registre a chegada se a pessoa veio depois." : ""}
        </div>
      )}
      {f.status === "concluido" && <ResumoAso f={f} cat={cat} focar={focarAso} onFocado={() => setFocarAso(false)} />}
      <Dados f={f} cat={cat} />
      {f.triagem && <SecaoTriagem f={f} />}
      <Exames f={f} cat={cat} hoje={hoje} />
      {f.anamnese && <ExameClinico f={f} />}
      {aberto && !!avisos(f).alertas?.length && (
        <div className="note" role="status">
          {avisos(f).alertas!.length === 1 ? avisos(f).alertas![0] : <ul className="at-lista">{avisos(f).alertas!.map((x, i) => <li key={i}>{x}</li>)}</ul>}
        </div>
      )}
      {f.acesso.concluir && <Conclusao f={f} cat={cat} hoje={hoje} onConcluido={() => setFocarAso(true)} />}
      {!!f.audiometrias?.length && <HistoricoAudio f={f} />}
    </>
  );
}

/* ---------------------------------------------------------------- the steps' index */
type EstadoEtapa = "feito" | "pendente" | "fora";
type Passo = { id: string; nome: string; estado: EstadoEtapa };
const ESTADO_TXT: Record<EstadoEtapa, string> = { feito: "feito", pendente: "pendente", fora: "não se aplica a este perfil" };
const EM_CLINICA: StatusAtendimento[] = ["aguardando", "em_atendimento"];

/** The ficha's parts this person sees (the same conditions the page uses to draw them), each with its state for them:
 *  done, pending (theirs to fill) or not for this profile. */
function passosDa(f: Ficha): Passo[] {
  const estado = (feito: boolean, meu: boolean): EstadoEtapa => (feito ? "feito" : meu ? "pendente" : "fora");
  const out: Passo[] = [];
  if (f.triagem) out.push({ id: "at-triagem", nome: "Triagem", estado: estado(!!f.triagem_em, f.acesso.triagem_editar) });
  const pend = f.exames.filter((e) => e.status === "pendente");
  out.push({ id: "at-exames", nome: "Exames", estado: estado(!pend.length, pend.some((e) => f.acesso.areas_editar[e.area]) || f.acesso.clinico_editar) });
  if (f.anamnese) out.push({ id: "at-clinico", nome: "Exame clínico", estado: estado(!!f.clinico_em, f.acesso.clinico_editar) });
  if (f.status === "concluido") out.push({ id: "at-aso", nome: "Conclusão", estado: "feito" });
  else if (f.acesso.concluir) out.push({ id: "at-conclusao", nome: "Conclusão", estado: "pendente" });
  return out;
}
/** The height of the app's top bar while it stays on top of the page (0 when it scrolls away). */
function alturaDoTopo() {
  const bar = document.querySelector<HTMLElement>(".topbar");
  return bar && ["sticky", "fixed"].includes(getComputedStyle(bar).position) ? bar.getBoundingClientRect().height : 0;
}
/** Scrolls a part of the ficha to just under the top bar and the steps' strip, both held on top. */
function rolarAte(el: HTMLElement | null, suave = true) {
  if (!el) return;
  const folga = alturaDoTopo() + (document.querySelector<HTMLElement>(".at-indice")?.offsetHeight ?? 0) + 12;
  window.scrollTo({ top: Math.max(0, window.scrollY + el.getBoundingClientRect().top - folga), behavior: suave ? "smooth" : "auto" });
}
/** Where the exam stands, by the server's step. */
const PASSO_DA_ETAPA: Partial<Record<Ficha["etapa"], string>> = { recepcao: "at-triagem", triagem: "at-triagem", exames: "at-exames", medico: "at-clinico", aso: "at-conclusao" };

/** A strip held under the app's top bar with the ficha's parts (Triagem · Exames · Exame clínico · Conclusão) and the
 *  state of each; a touch scrolls to the part. On opening a ficha of someone in the clinic, the page goes by itself to the
 *  first part this person has to fill, else to the step the exam is in. On a phone the strip scrolls sideways. */
function IndiceEtapas({ f }: { f: Ficha }) {
  const passos = passosDa(f);
  const [topo, setTopo] = useState(0);
  const [atual, setAtual] = useState<string | null>(null);
  const nav = useRef<HTMLElement>(null);
  const rolou = useRef(false);
  // the app's top bar stays on top while scrolling: the strip goes right under it
  useEffect(() => {
    const medir = () => setTopo(alturaDoTopo());
    medir();
    window.addEventListener("resize", medir);
    return () => window.removeEventListener("resize", medir);
  }, []);
  const folga = () => alturaDoTopo() + (nav.current?.offsetHeight ?? 0) + 12;
  // the part in view, marked in the strip
  const ids = passos.map((p) => p.id).join(" ");
  useEffect(() => {
    const ver = () => {
      let em: string | null = null;
      for (const id of ids.split(" ")) {
        const el = document.getElementById(id);
        if (el && el.getBoundingClientRect().top <= folga() + 40) em = id;
      }
      setAtual(em);
    };
    ver();
    window.addEventListener("scroll", ver, { passive: true });
    return () => window.removeEventListener("scroll", ver);
  });  // eslint-disable-line react-hooks/exhaustive-deps
  const ir = (id: string, suave = true) => {
    rolarAte(document.getElementById(id), suave);
    // the active strip button follows on a phone
    nav.current?.querySelector<HTMLElement>(`[data-passo="${id}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest" });
  };
  // once, on opening: to this person's first part to fill, else to the step the exam is in
  useEffect(() => {
    if (rolou.current) return;
    rolou.current = true;
    if (!EM_CLINICA.includes(f.status) || window.scrollY > 40 || location.hash) return;
    const alvo = passos.find((p) => p.estado === "pendente")?.id ?? passos.find((p) => p.id === PASSO_DA_ETAPA[f.etapa])?.id;
    if (alvo) window.setTimeout(() => ir(alvo, false), 60);
  });  // eslint-disable-line react-hooks/exhaustive-deps
  if (passos.length < 2) return null;
  return (
    <nav ref={nav} className="at-indice" aria-label="Etapas do atendimento" style={{ top: topo }}>
      <ol>
        {passos.map((p) => (
          <li key={p.id}>
            <a href={`#${p.id}`} data-passo={p.id} className={`at-passo ${p.estado}`} aria-current={atual === p.id ? "location" : undefined}
              onClick={(e) => { e.preventDefault(); ir(p.id); }}>
              <span className="at-passo-marca" aria-hidden>{p.estado === "feito" ? <Check size={12} strokeWidth={3} /> : null}</span>
              <span className="at-passo-nome">{p.nome}</span>
              <span className="at-passo-estado">{p.estado === "fora" ? "não se aplica" : ESTADO_TXT[p.estado]}<span className="sr-only">{p.estado === "fora" ? " a este perfil" : ""}</span></span>
            </a>
          </li>
        ))}
      </ol>
    </nav>
  );
}

/* ---------------------------------------------------------------- header */
function Cabecalho({ f, hoje }: { f: Ficha; hoje: string }) {
  const act = useAction();
  const confirmar = useConfirmar();
  const cancelar = useCancelar();
  const { pode } = useAcesso();
  const rec = useRecepcao();
  const [marcar, setMarcar] = useState(false);
  const ag = f.acesso.agenda;
  const nome = f.trabalhador.nome;
  // in the clinic: the call on the waiting room's panel, with the last one today
  const dentro = f.status === "aguardando" || f.status === "em_atendimento";
  const { data: painel } = useChamadas(rec.fila && dentro);
  const chamada = dentro ? chamadaDe(painel, f.id) : null;
  const fazer = (acao: string, ok: string) => act(() => api.post<Ficha>(`/oc/atendimentos/${f.id}/${acao}`, {}), ok, ["/oc/"]);
  const naoVeio = async () => {
    if (await confirmar({ titulo: "Registrar que não compareceu?", confirmar: "Não compareceu", cancelar: "Voltar",
      texto: `${nome} não veio ao exame${f.agendado_para ? ` de ${dataHoraBr(f.agendado_para)}` : ""}. Dá para remarcar depois, ou registrar a chegada se vier mais tarde.` })) {
      void fazer("faltou", "Falta registrada.");
    }
  };
  const reabrir = async () => {
    if (await confirmar({ titulo: "Reabrir o atendimento?", confirmar: "Reabrir", cancelar: "Voltar",
      texto: `O ASO continua com o número ${f.aso_numero ?? ""} e o atendimento volta para o exame clínico. Se o S-2220 deste ASO ainda está na fila do eSocial, ele fica marcado para conferir antes de enviar.` })) {
      void fazer("reabrir", "Atendimento reaberto.");
    }
  };
  const antes = f.status === "solicitado" || f.status === "agendado" || f.status === "faltou";
  const concluido = f.status === "concluido";
  return (
    <>
      <span className="contexto"><a href="/atendimentos" onClick={onLink("/atendimentos")} style={{ color: "inherit" }}>Atendimentos</a></span>
      <div className="p-head at-cabeca">
        <div className="t">
          <h1><a href={`/colaboradores/${f.trabalhador_id}`} onClick={onLink(`/colaboradores/${f.trabalhador_id}`)}>{nome}</a></h1>
          <div className="facts">
            <span><b className="at-forte">{TIPO_NOME[f.tipo]}</b>{f.tipo === "mudanca" && f.novo_cargo_nome ? `, para a função ${f.novo_cargo_nome}` : ""}</span>
            <span>{f.empresa.nome}</span>
            <EtapaChip e={f.etapa} />
            <span>{f.status_nome}</span>
            {f.agendado_para && <span>Marcado para {dataHoraBr(f.agendado_para)}</span>}
            {f.chegada_em && <span>Chegou em {dataHoraBr(f.chegada_em)}</span>}
            {chamada && <span className="rc-chamado-fato"><Megaphone size={13} aria-hidden />Chamado(a) às {chamada.chamado_em.slice(11, 16)} para {chamada.sala}</span>}
            {f.origem === "portal" && <Chip tone="outline">Pedido pelo portal{f.solicitado_por ? `, por ${f.solicitado_por}` : ""}</Chip>}
          </div>
        </div>
        <div className="row wrap p-acoes">
          {dentro && rec.fila && painel && <BotaoChamar a={{ id: f.id, nome }} salas={painel.salas} chamada={chamada} principal />}
          {ag && antes && <button type="button" className="btn primary" onClick={() => void fazer("chegou", `Chegada de ${first(nome)} registrada.`)}><UserCheck size={16} />Registrar chegada</button>}
          {ag && f.status === "agendado" && <button type="button" className="btn" onClick={() => void naoVeio()}><UserX size={16} />Não compareceu</button>}
          {ag && antes && <button type="button" className="btn" onClick={() => setMarcar(true)}><CalendarClock size={16} />{f.agendado_para ? "Remarcar" : "Agendar"}</button>}
          {rec.fila && podeGuia(f.status) && <BotaoGuia a={{ id: f.id, nome }} grande />}
          {ag && (antes || f.status === "aguardando") && <button type="button" className="btn danger" onClick={() => void cancelar({ id: f.id, nome })}>Cancelar</button>}
          {f.status !== "cancelado" && !concluido && (pode("atend_editar") || pode("atend_ver") || pode("exame_clinico") || pode("triagem")) && (
            <button type="button" className="btn" title="Para preencher à mão" onClick={() => abrirFolha(`/oc/atendimentos/${f.id}/ficha?branco=1`)}><Printer size={16} />Ficha em branco</button>
          )}
          {f.acesso.reabrir && <button type="button" className="btn" onClick={() => void reabrir()}><RotateCcw size={16} />Reabrir</button>}
          {concluido && f.acesso.aso && <button type="button" className="btn" onClick={() => abrirFolha(`/oc/atendimentos/${f.id}/aso`)}><Printer size={16} />Imprimir ASO</button>}
          {concluido && f.acesso.aso && !f.aso_entregue_em && (
            <button type="button" className="btn primary" onClick={() => void fazer("entregar", "Entrega do ASO registrada.")}><PackageCheck size={16} />Entregar ASO</button>
          )}
          {f.status === "cancelado" && pode("atend_editar") && (
            <a className="btn" href={`/atendimentos?novo=${f.trabalhador_id}`} onClick={onLink(`/atendimentos?novo=${f.trabalhador_id}`)}><CalendarPlus size={16} />Marcar de novo</a>
          )}
        </div>
      </div>
      {marcar && <MarcarDrawer a={{ id: f.id, nome, agendado_para: f.agendado_para, observacao_empresa: f.observacao_empresa }} hoje={hoje} onClose={() => setMarcar(false)} />}
    </>
  );
}

/* ---------------------------------------------------------------- the ASO, once concluded */
function ResumoAso({ f, cat, focar, onFocado }: { f: Ficha; cat: CatalogoOc; focar: boolean; onFocado: () => void }) {
  const act = useAction();
  const aptidoes = Object.entries(f.aptidoes ?? {});
  const secao = useRef<HTMLElement>(null);
  const imprimir = useRef<HTMLButtonElement>(null);
  // after "Concluir e emitir o ASO" the page was at the bottom: bring this card into view and the print button to hand
  useEffect(() => {
    if (!focar) return;
    rolarAte(secao.current);
    (imprimir.current ?? secao.current)?.focus({ preventScroll: true });
    onFocado();
  }, [focar, onFocado]);
  return (
    <section ref={secao} className="card at-secao" id="at-aso" tabIndex={-1} aria-labelledby="at-aso-t">
      <div className="card-h">
        <h2 className="h3" id="at-aso-t">ASO nº {f.aso_numero}</h2>
        <span className="row wrap" style={{ gap: 6 }}>
          <ConclusaoChip c={f.conclusao} />
          {f.aso_entregue_em ? <Chip tone="ok">Entregue em {dataHoraBr(f.aso_entregue_em)}</Chip> : <Chip tone="warn">Ainda não entregue</Chip>}
        </span>
      </div>
      <div className="at-dados">
        <Dado rotulo="Data do ASO">{dataBr(f.aso_data)}</Dado>
        <Dado rotulo="Médico(a) examinador(a)">{medicoTxt(f.medico)}</Dado>
        {f.proximo_meses ? <Dado rotulo="Próximo periódico">{`em ${f.proximo_meses} meses`}</Dado> : null}
      </div>
      {aptidoes.length > 0 && (
        <div className="at-bloco">
          <h3 className="at-sub">Aptidões</h3>
          <ul className="at-aptidoes">
            {aptidoes.map(([k, v]) => <li key={k}><span className="small">{cat.aptidoes[k] ?? k}</span><Chip tone={v === "apto" ? "ok" : "bad"}>{v === "apto" ? "Apto" : "Inapto"}</Chip></li>)}
          </ul>
        </div>
      )}
      {f.observacoes_aso && <div className="at-bloco"><h3 className="at-sub">Observações do ASO</h3><p className="small at-texto">{f.observacoes_aso}</p></div>}
      {f.acesso.aso && (
        <div className="row wrap" style={{ marginTop: 20, gap: 8 }}>
          <button ref={imprimir} type="button" className="btn" onClick={() => abrirFolha(`/oc/atendimentos/${f.id}/aso`)}><Printer size={16} />Imprimir ASO</button>
          {!f.aso_entregue_em && (
            <button type="button" className="btn primary" onClick={() => void act(() => api.post<Ficha>(`/oc/atendimentos/${f.id}/entregar`, {}), "Entrega do ASO registrada.", ["/oc/"])}>
              <PackageCheck size={16} />Entregar ASO</button>
          )}
        </div>
      )}
    </section>
  );
}

/* ---------------------------------------------------------------- the worker and the function */
function Dados({ f, cat }: { f: Ficha; cat: CatalogoOc }) {
  const act = useAction();
  const t = f.trabalhador;
  const [autoriza, setAutoriza] = useState<boolean | null>(null);  // the switch moved, the server not yet answered
  const atual = !!f.autoriza_resultado;
  if (autoriza !== null && autoriza === atual) setAutoriza(null);
  const mudarAutoriza = async (v: boolean) => {
    setAutoriza(v);
    const r = await act(() => api.patch<Ficha>(`/oc/atendimentos/${f.id}`, { autoriza_resultado: v }),
      v ? "Autorização registrada: o resultado dos exames vai no eSocial." : "Autorização retirada: o eSocial leva só as datas dos exames.", ["/oc/"]);
    if (!r) setAutoriza(null);
  };
  const riscos = f.riscos.filter((r) => r.tipo !== "ausencia");
  const nomeRisco = (k: string) => cat.tipos_risco.find((x) => x.chave === k)?.nome ?? k;
  const insc = f.empresa.inscricao_fmt;
  return (
    <section className="card" aria-labelledby="at-dados-t">
      <div className="card-h"><h2 className="h3" id="at-dados-t">Colaborador e função</h2></div>
      <div className="at-dados">
        <Dado rotulo="CPF">{t.cpf_fmt}</Dado>
        <Dado rotulo="Idade">{t.idade !== null && t.idade !== undefined ? `${t.idade} anos` : ""}</Dado>
        <Dado rotulo="Sexo">{SEXO[t.sexo] ?? t.sexo}</Dado>
        <Dado rotulo="Matrícula">{t.matricula}</Dado>
        <Dado rotulo={f.tipo === "mudanca" ? "Nova função" : "Função"}>
          {f.cargo_nome}
          {f.funcao?.cbo && <span className="tiny muted at-sublinha">CBO {f.funcao.cbo}</span>}
          {f.funcao?.anterior && <span className="tiny muted at-sublinha">antes, {f.funcao.anterior}</span>}
        </Dado>
        <Dado rotulo="Setor">{f.setor_nome}</Dado>
        <Dado rotulo="Admissão">{dataBr(t.admissao)}</Dado>
        <Dado rotulo="Empresa">
          {f.empresa.razao_social || f.empresa.nome}
          {insc && <span className="tiny muted at-sublinha">{insc.includes("/") ? "CNPJ " : ""}{insc}{f.empresa.grau_risco ? `, grau de risco ${f.empresa.grau_risco}` : ""}</span>}
        </Dado>
        <Dado rotulo="Médico(a) responsável pelo PCMSO">{medicoTxt(f.empresa.medico_pcmso)}</Dado>
      </div>
      {f.funcao?.descricao && <div className="at-bloco"><h3 className="at-sub">O que faz</h3><p className="small at-texto">{f.funcao.descricao}</p></div>}
      <FuncaoMudou f={f} />
      <div className="at-bloco">
        <h3 className="at-sub">Riscos com controle médico</h3>
        {f.riscos.length === 0 ? <p className="small at-ruim">Os riscos desta função ainda não foram informados. O ASO sai dizendo isso, não que não há risco.</p>
          : riscos.length === 0 ? <p className="small muted">Ausência de riscos com controle médico.</p> : (
          <div className="row wrap at-riscos">{riscos.map((r, i) => <RiscoChip key={i} tipo={r.tipo}>{nomeRisco(r.tipo)}: {r.agente}</RiscoChip>)}</div>
        )}
      </div>
      <div className="at-bloco">
        <h3 className="at-sub">Aptidões pedidas no ASO</h3>
        {f.aptidoes_pedidas.length === 0 ? <p className="small muted">A função não pede aptidão específica.</p> : (
          <div className="row wrap at-riscos">{f.aptidoes_pedidas.map((k) => <Chip key={k}>{cat.aptidoes[k] ?? k}</Chip>)}</div>
        )}
      </div>
      {f.observacao_empresa && (
        <div className="at-bloco">
          <h3 className="at-sub">{f.origem === "portal" ? "Observação da empresa" : "Observação"}</h3>
          <p className="small at-texto">{f.observacao_empresa}</p>
        </div>
      )}
      <div className="at-bloco">
        <h3 className="at-sub">eSocial</h3>
        {f.acesso.agenda ? (
          <label className="at-interruptor">
            <input type="checkbox" className="switch" checked={autoriza ?? atual} onChange={(e) => void mudarAutoriza(e.target.checked)} />
            <span className="small">O colaborador autorizou enviar o resultado dos exames ao eSocial (indResult)</span>
          </label>
        ) : <p className="small">{atual ? "O colaborador autorizou enviar o resultado dos exames ao eSocial." : "O colaborador não autorizou enviar o resultado dos exames ao eSocial."}</p>}
        <p className="tiny muted">Sem a autorização, o S-2220 leva só as datas e os códigos dos exames, sem dizer se o resultado foi normal ou alterado (sigilo médico).</p>
      </div>
    </section>
  );
}

/** The function was completed or changed after this exam was opened, or the worker has none: what the ASO would print is
 *  brought up to date from here. No exam leaves the list. */
function FuncaoMudou({ f }: { f: Ficha }) {
  const act = useAction();
  const { pode } = useAcesso();
  const edita = EM_ABERTO.includes(f.status) && (pode("atend_editar") || pode("exame_clinico"));
  const sem = edita && !f.cargo_id && !f.cargo_nome;
  const { data: emp } = useData<{ cargos: { id: number; nome: string }[] }>(sem ? `/oc/empresas/${f.empresa_id}` : null);
  const [cargo, setCargo] = useState("");
  const atualizar = (corpo: object, msg: string) => void act(() => api.post<Ficha>(`/oc/atendimentos/${f.id}/atualizar-funcao`, corpo), msg, ["/oc/"]);
  if (sem) return (
    <div className="note at-bloco" role="status">
      <span className="small"><b>Sem função.</b> O ASO precisa dela, e é dela que vêm os riscos e os exames.</span>
      {emp && emp.cargos.length === 0 ? <span className="small">A empresa ainda não tem funções cadastradas.</span> : (
        <span className="row wrap" style={{ gap: 8 }}>
          <select className="input at-escolhe" aria-label="Função do colaborador" value={cargo} onChange={(e) => setCargo(e.target.value)}>
            <option value="">Escolha a função</option>
            {emp?.cargos.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
          </select>
          <button type="button" className="btn" disabled={!cargo} onClick={() => atualizar({ cargo_id: Number(cargo) }, "Função definida, com os riscos e os exames dela.")}>Usar esta função</button>
        </span>
      )}
    </div>
  );
  if (!f.funcao_mudou?.length) return null;
  return (
    <div className="note at-bloco" role="status">
      <span className="small"><b>A função mudou depois que este atendimento foi aberto.</b></span>
      <ul className="at-lista small">{f.funcao_mudou.map((x) => <li key={x}>{x}</li>)}</ul>
      {edita && <span><button type="button" className="btn sm" onClick={() => atualizar({}, "Atendimento atualizado pelos dados da função.")}>Atualizar este atendimento</button></span>}
    </div>
  );
}

/* ---------------------------------------------------------------- triagem (nursing) */
const VITAIS = [
  ["pa_sistolica", "PA sistólica", "mmHg"], ["pa_diastolica", "PA diastólica", "mmHg"], ["fc", "Frequência cardíaca", "bpm"],
  ["fr", "Frequência respiratória", "irpm"], ["temperatura", "Temperatura", "°C"], ["spo2", "Saturação (SpO₂)", "%"], ["peso", "Peso", "kg"],
  ["altura", "Altura", "cm"], ["cintura", "Circunferência abdominal", "cm"], ["glicemia", "Glicemia capilar", "mg/dL"],
] as const;
type Vital = (typeof VITAIS)[number][0];
const TEXTOS_TRIAGEM = [["queixa", "Queixa"], ["alergias", "Alergias"], ["medicamentos", "Medicamentos em uso"], ["observacoes", "Observações"]] as const;
type TextoTriagem = (typeof TEXTOS_TRIAGEM)[number][0];
type FormTriagem = Record<Vital | TextoTriagem | "acuidade_od" | "acuidade_oe" | "acuidade_ao" | "acuidade_resultado", string> & { correcao: boolean };
/** The ranges the server accepts for each vital sign (app/atendimentos.py): a value out of them is a typo. */
const FAIXA: Record<Vital, [number, number]> = {
  pa_sistolica: [50, 260], pa_diastolica: [30, 160], fc: [30, 220], fr: [6, 60], temperatura: [33, 42], spo2: [50, 100],
  peso: [25, 300], altura: [120, 230], cintura: [40, 200], glicemia: [20, 600],
};
/** What is wrong with a vital sign as typed (null: nothing, or still empty). A height in meters ("1,75") comes with its
 *  value in centimeters, to use with one touch. */
function erroVital(k: Vital, txt: string, un = ""): { texto: string; cm?: number } | null {
  if (!txt.trim()) return null;
  const n = lerNum(txt);
  if (n === null) return { texto: "Escreva só o número, como 36,5." };
  if (k === "altura" && n > 0.5 && n < 2.5) {
    const cm = Math.round(n * 100);
    return { texto: `A altura vai em centímetros: ${cm}?`, cm };
  }
  const [lo, hi] = FAIXA[k];
  return n < lo || n > hi ? { texto: `De ${numBr(lo)} a ${numBr(hi)}${un === "%" ? "%" : un ? ` ${un}` : ""}.` } : null;
}

/** One vital sign: its field and, once left (or on saving), what is wrong with it, under it. */
function CampoVital({ k, rotulo, un, valor, mostrar, onChange, onSair }: {
  k: Vital; rotulo: string; un: string; valor: string; mostrar: boolean; onChange: (v: string) => void; onSair: () => void;
}) {
  const id = useId();
  const erro = mostrar ? erroVital(k, valor, un) : null;
  return (
    <div className="rc-campo">
      <Field label={`${rotulo} (${un})`}>
        <input className="input num" inputMode="decimal" autoComplete="off" data-vital={k} value={valor} aria-invalid={erro ? true : undefined}
          aria-describedby={erro ? id : undefined} onChange={(e) => onChange(e.target.value)} onBlur={onSair} />
      </Field>
      {erro && (
        <p className="tiny at-ruim rc-erro" id={id}>
          {erro.texto}{erro.cm !== undefined && <> <button type="button" className="linkbtn" onClick={() => onChange(String(erro.cm))}>Usar {erro.cm}</button></>}
        </p>
      )}
    </div>
  );
}

function deTriagem(t: Triagem, acuidade?: ExameFicha): FormTriagem {
  const out = { correcao: !!t.correcao, acuidade_od: t.acuidade_od ?? "", acuidade_oe: t.acuidade_oe ?? "", acuidade_ao: t.acuidade_ao ?? "",
    acuidade_resultado: acuidade?.resultado ?? "" } as FormTriagem;
  for (const [k] of VITAIS) out[k] = numTxt(t[k]);
  for (const [k] of TEXTOS_TRIAGEM) out[k] = t[k] ?? "";
  return out;
}

function SecaoTriagem({ f }: { f: Ficha }) {
  const t = f.triagem ?? {};
  const lancada = Object.keys(t).some((k) => k !== "correcao");
  return (
    <section className="card at-secao" id="at-triagem" aria-labelledby="at-tri-t">
      <div className="card-h">
        <h2 className="h3" id="at-tri-t">Triagem</h2>
        {f.triagem_em && <span className="small muted">Lançada por {f.triagem_por || "alguém da equipe"} em {dataHoraBr(f.triagem_em)}.</span>}
      </div>
      {f.acesso.triagem_editar ? <FormTriagemSecao f={f} /> : lancada ? <TriagemLeitura t={t} /> : (
        <p className="small muted">{f.status === "solicitado" || f.status === "agendado" ? "A triagem é lançada quando o colaborador chega à clínica." : "A triagem não foi lançada."}</p>
      )}
    </section>
  );
}

function FormTriagemSecao({ f }: { f: Ficha }) {
  const act = useAction();
  const acuidade = f.exames.find((e) => e.exame === "acuidade_visual");
  const [form, setForm, sujo] = useFormulario(deTriagem(f.triagem ?? {}, acuidade));
  useAvisoAoSair(sujo);
  const set = <K extends keyof FormTriagem>(k: K, v: FormTriagem[K]) => setForm((x) => ({ ...x, [k]: v }));
  const [vistos, setVistos] = useState<Vital[]>([]);  // the fields already left: their errors show
  const [tentou, setTentou] = useState(false);         // saved with an error: every error shows
  const erros = VITAIS.filter(([k]) => erroVital(k, form[k])).map(([k]) => k);
  // the IMC only from a weight and a height that make sense, and only when it makes sense itself
  const peso = lerNum(form.peso), altura = lerNum(form.altura);
  const imc = peso && altura && form.peso.trim() && form.altura.trim() && !erroVital("peso", form.peso) && !erroVital("altura", form.altura)
    ? peso / (altura / 100) ** 2 : null;
  const imcOk = imc !== null && imc >= 10 && imc <= 80;
  // the triagem fills the acuity exam; its result goes along only while the exam has none (after that, in the exam itself)
  const comResultado = !!acuidade && !acuidade.resultado;
  // the eyes measured but no result: the acuity exam stays pending until Normal or Alterado is chosen (never guessed here)
  const semResultado = comResultado && !form.acuidade_resultado && !![form.acuidade_od, form.acuidade_oe, form.acuidade_ao].some((v) => v.trim());
  const [cobrar, setCobrar] = useState(false);  // saved without it: the select stands out
  const resultadoId = useId();
  const resultadoRef = useRef<HTMLSelectElement>(null);
  const salvar = async (ev: FormEvent<HTMLFormElement>) => {
    ev.preventDefault();
    if (erros.length) {
      setTentou(true);
      ev.currentTarget.querySelector<HTMLInputElement>(`[data-vital="${erros[0]}"]`)?.focus();
      return;
    }
    const corpo = {
      ...Object.fromEntries([...VITAIS.map(([k]) => k), ...TEXTOS_TRIAGEM.map(([k]) => k), "acuidade_od", "acuidade_oe", "acuidade_ao"].map((k) => [k, form[k as keyof FormTriagem]])),
      correcao: form.correcao, acuidade_resultado: comResultado && form.acuidade_resultado ? form.acuidade_resultado : undefined,
    };
    const r = await act(() => api.put<Ficha>(`/oc/atendimentos/${f.id}/triagem`, corpo), "Triagem salva.", ["/oc/"]);
    if (!r) return;
    setForm(deTriagem(r.triagem ?? {}, r.exames.find((e) => e.exame === "acuidade_visual")));
    if (semResultado) {
      setCobrar(true);
      resultadoRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
      resultadoRef.current?.focus({ preventScroll: true });
    }
  };
  return (
    <form className="form" onSubmit={salvar}>
      <div className="at-campos rc-vitais">
        {VITAIS.map(([k, rotulo, un]) => (
          <CampoVital key={k} k={k} rotulo={rotulo} un={un} valor={form[k]} mostrar={tentou || vistos.includes(k)} onChange={(v) => set(k, v)}
            onSair={() => setVistos((x) => (x.includes(k) ? x : [...x, k]))} />
        ))}
        <div className="field">
          <span id="at-imc-l">IMC</span>
          <output className="at-imc num" aria-labelledby="at-imc-l" aria-live="polite">{imcOk ? imc.toLocaleString("pt-BR", { maximumFractionDigits: 1 }) : "—"}</output>
        </div>
      </div>
      {tentou && erros.length > 0 && <p className="small at-ruim" role="alert">Confira os campos marcados em vermelho: a triagem não foi salva.</p>}
      <fieldset className="at-grupo">
        <legend>Acuidade visual</legend>
        <div className="at-campos">
          <Field label="Olho direito (OD)"><input className="input" maxLength={12} placeholder="20/20" value={form.acuidade_od} onChange={(e) => set("acuidade_od", e.target.value)} /></Field>
          <Field label="Olho esquerdo (OE)"><input className="input" maxLength={12} placeholder="20/20" value={form.acuidade_oe} onChange={(e) => set("acuidade_oe", e.target.value)} /></Field>
          <Field label="Ambos os olhos (AO)"><input className="input" maxLength={12} placeholder="20/20" value={form.acuidade_ao} onChange={(e) => set("acuidade_ao", e.target.value)} /></Field>
          {comResultado && (
            <div className={`at-acuidade-res ${semResultado && cobrar ? "cobrar" : ""}`}>
              <Field label="Resultado da acuidade">
                <select ref={resultadoRef} className="input" value={form.acuidade_resultado} aria-invalid={semResultado && cobrar ? true : undefined}
                  aria-describedby={semResultado ? resultadoId : undefined} onChange={(e) => set("acuidade_resultado", e.target.value)}>
                  <option value="">A definir</option><option value="normal">Normal</option><option value="alterado">Alterado</option>
                </select>
              </Field>
            </div>
          )}
        </div>
        {semResultado && (
          <p className={`small at-acuidade-aviso ${cobrar ? "cobrar" : ""}`} id={resultadoId} role={cobrar ? "alert" : undefined}>
            Escolha Normal ou Alterado para concluir a acuidade visual.{cobrar ? " Os valores foram salvos, mas o exame continua pendente." : ""}
          </p>
        )}
        <label className="at-check"><input type="checkbox" checked={form.correcao} onChange={(e) => set("correcao", e.target.checked)} /><span>Com correção (óculos ou lentes)</span></label>
        {acuidade && !comResultado && <p className="tiny muted">O resultado da acuidade visual está no exame, em Exames complementares.</p>}
      </fieldset>
      <div className="at-textos">
        {TEXTOS_TRIAGEM.map(([k, rotulo]) => (
          <Field key={k} label={rotulo}><textarea className="input" rows={3} maxLength={k === "observacoes" ? 1000 : 500} value={form[k]} onChange={(e) => set(k, e.target.value)} /></Field>
        ))}
      </div>
      <div className={`row wrap cad-salvar ${sujo ? "sujo" : ""}`}>
        <button type="submit" className="btn primary" disabled={!sujo}>Salvar a triagem</button>
        {sujo && <span className="tiny muted">Há mudanças não salvas.</span>}
      </div>
    </form>
  );
}

function TriagemLeitura({ t }: { t: Triagem }) {
  const pa = t.pa_sistolica || t.pa_diastolica ? `${numBr(t.pa_sistolica) || "?"} × ${numBr(t.pa_diastolica) || "?"} mmHg` : "";
  const olhos = [t.acuidade_od && `OD ${t.acuidade_od}`, t.acuidade_oe && `OE ${t.acuidade_oe}`, t.acuidade_ao && `AO ${t.acuidade_ao}`].filter(Boolean).join(" · ");
  const textos = TEXTOS_TRIAGEM.filter(([k]) => t[k]);
  return (
    <div className="col" style={{ gap: 16 }}>
      <div className="at-dados">
        <Dado rotulo="Pressão arterial">{pa}</Dado>
        <Dado rotulo="Frequência cardíaca">{numBr(t.fc, "bpm")}</Dado>
        <Dado rotulo="Frequência respiratória">{numBr(t.fr, "irpm")}</Dado>
        <Dado rotulo="Temperatura">{numBr(t.temperatura, "°C")}</Dado>
        <Dado rotulo="Saturação">{t.spo2 !== undefined && t.spo2 !== null ? `${numBr(t.spo2)}%` : ""}</Dado>
        <Dado rotulo="Peso">{numBr(t.peso, "kg")}</Dado>
        <Dado rotulo="Altura">{numBr(t.altura, "cm")}</Dado>
        <Dado rotulo="IMC">{numBr(t.imc)}</Dado>
        <Dado rotulo="Circunferência abdominal">{numBr(t.cintura, "cm")}</Dado>
        <Dado rotulo="Glicemia capilar">{numBr(t.glicemia, "mg/dL")}</Dado>
        <Dado rotulo="Acuidade visual">{olhos ? `${olhos}${t.correcao ? ", com correção" : ""}` : ""}</Dado>
      </div>
      {textos.length > 0 && (
        <div className="at-dados at-dados-largos">{textos.map(([k, l]) => <Dado key={k} rotulo={l}><span className="at-texto">{t[k]}</span></Dado>)}</div>
      )}
    </div>
  );
}

/* ---------------------------------------------------------------- exames complementares */
function Exames({ f, cat, hoje }: { f: Ficha; cat: CatalogoOc; hoje: string }) {
  const { pode } = useAcesso();
  const incluir = EM_ABERTO.includes(f.status) && (pode("atend_editar") || pode("exame_clinico") || pode("exames_lancar"));
  const faltam = f.exames.filter((e) => e.status === "pendente").length;
  return (
    <section className="card at-secao" id="at-exames" aria-labelledby="at-exames-t">
      <div className="card-h">
        <h2 className="h3" id="at-exames-t">Exames complementares</h2>
        {f.exames.length > 0 && <span className="small muted">{faltam ? `${plural(faltam, "pendente", "pendentes")} de ${f.exames.length}` : "Nenhum pendente"}</span>}
      </div>
      {/* nothing said of the PCMSO here: an exam taken out of this one leaves the list empty too */}
      {f.exames.length === 0 ? <p className="small muted">Nenhum exame complementar neste atendimento, só o exame clínico.{incluir ? " Se precisar de um, inclua abaixo." : ""}</p> : (
        <ul className="at-exames">{f.exames.map((e) => <LinhaExame key={e.id} e={e} f={f} cat={cat} hoje={hoje} />)}</ul>
      )}
      {incluir && <IncluirExame f={f} cat={cat} />}
    </section>
  );
}

const STATUS_EXAME: Record<ExameFicha["status"], [string, Tom | undefined]> = { pendente: ["Pendente", "outline"], realizado: ["Realizado", "ok"], dispensado: ["Dispensado", undefined] };

function LinhaExame({ e, f, cat, hoje }: { e: ExameFicha; f: Ficha; cat: CatalogoOc; hoje: string }) {
  const act = useAction();
  const confirmar = useConfirmar();
  const { pode } = useAcesso();
  const visivel = "resultado" in e;  // the server sends the result only to whoever is of the exam's area
  const lanca = f.acesso.areas_editar[e.area];
  // a specialist (audiology, psychology) finds their exam open, ready to launch
  const [aberto, setAberto] = useState(() => lanca && !f.acesso.clinico_editar && e.status === "pendente" && (e.exame === "audiometria" || e.exame === "psicossocial"));
  const dispensa = e.status === "pendente" && (lanca || f.acesso.clinico_editar);
  // an exam of the company's PCMSO stays (the physician dispenses it); one added to this exam can be taken out
  const tira = e.status === "pendente" && !doPcmso(e) && EM_ABERTO.includes(f.status) && (pode("atend_editar") || pode("exame_clinico"));
  const realizado = e.status === "realizado";
  const dispensar = async () => {
    if (!(await confirmar({ titulo: `Dispensar ${e.nome}?`, confirmar: "Dispensar", cancelar: "Voltar",
      texto: "O exame fica como dispensado: não conta como pendente e não entra no ASO." }))) return;
    void act(() => api.patch<Ficha>(`/oc/atendimento-exames/${e.id}`, { status: "dispensado" }), `${e.nome}: dispensado.`, ["/oc/"]);
  };
  const tirar = async () => {
    if (!(await confirmar({ titulo: `Tirar ${e.nome} do atendimento?`, confirmar: "Tirar", cancelar: "Voltar", perigo: true,
      texto: "Se for preciso depois, dá para incluir de novo." }))) return;
    void act(() => api.del<Ficha>(`/oc/atendimento-exames/${e.id}`), `${e.nome} saiu do atendimento.`, ["/oc/"]);
  };
  const [st, tom] = STATUS_EXAME[e.status];
  const meta = [cat.areas[e.area], doPcmso(e) ? "pedido pelo PCMSO" : "", e.data ? dataBr(e.data) : "",
    visivel && e.responsavel ? `${e.responsavel}${e.registro ? `, ${e.registro}` : ""}` : ""].filter(Boolean);
  return (
    <li>
      <div className="at-exame-cab">
        <span className="col grow" style={{ gap: 2 }}>
          <b>{e.nome}</b>
          {meta.length > 0 && <span className="tiny muted">{meta.join(" · ")}</span>}
          {!!e.motivos?.length && <span className="tiny muted">Por causa de: {e.motivos.join(", ")}</span>}
        </span>
        <span className="row wrap" style={{ gap: 6 }}>
          <Chip tone={tom}>{st}</Chip>
          {visivel && realizado && e.resultado && <Chip tone={e.resultado === "alterado" ? "warn" : undefined}>{e.resultado === "alterado" ? "Alterado" : "Normal"}</Chip>}
        </span>
        <span className="row wrap at-exame-acoes">
          {lanca && e.status !== "dispensado" && (
            <button type="button" className="btn sm" aria-expanded={aberto} onClick={() => setAberto(!aberto)}>
              {aberto ? "Fechar" : realizado ? "Editar" : "Lançar resultado"}</button>
          )}
          {visivel && realizado && !aberto && (
            <button type="button" className="btn sm ghost" aria-label={`Laudo: ${e.nome}`} onClick={() => abrirFolha(`/oc/atendimento-exames/${e.id}/laudo`)}><Printer size={14} />Laudo</button>
          )}
          {dispensa && <button type="button" className="btn sm ghost" onClick={() => void dispensar()}>Dispensar</button>}
          {e.status === "dispensado" && lanca && (
            <button type="button" className="btn sm ghost" onClick={() => void act(() => api.patch<Ficha>(`/oc/atendimento-exames/${e.id}`, { status: "pendente" }), `${e.nome}: de volta aos pendentes.`, ["/oc/"])}>
              Voltar para pendente</button>
          )}
          {tira && <button type="button" className="btn sm ghost danger" aria-label={`Tirar ${e.nome} do atendimento`} onClick={() => void tirar()}>Tirar</button>}
        </span>
      </div>
      {aberto ? (
        e.exame === "audiometria" ? <FormAudiometria e={e} f={f} cat={cat} hoje={hoje} onFechar={() => setAberto(false)} />
          : e.exame === "psicossocial" ? <FormPsicossocial e={e} f={f} hoje={hoje} onFechar={() => setAberto(false)} />
          : <FormGenerico e={e} hoje={hoje} onFechar={() => setAberto(false)} />
      ) : visivel && realizado ? <ResultadoExame e={e} f={f} /> : null}
    </li>
  );
}

function IncluirExame({ f, cat }: { f: Ficha; cat: CatalogoOc }) {
  const act = useAction();
  const [chave, setChave] = useState("");
  const grupos = agruparExames(cat, f.exames.map((e) => e.exame));
  if (!grupos.length) return null;
  const incluir = async () => {
    const nome = cat.exames.find((x) => x.chave === chave)?.nome ?? "O exame";
    const r = await act(() => api.post<{ id: number }>(`/oc/atendimentos/${f.id}/exames`, { exame: chave }), `${nome} entrou no atendimento.`, ["/oc/"]);
    if (r) setChave("");
  };
  return (
    <div className="row wrap at-incluir">
      <select className="input" aria-label="Exame para incluir" value={chave} onChange={(e) => setChave(e.target.value)}>
        <option value="">Incluir outro exame</option>
        {grupos.map(([g, xs]) => <optgroup key={g} label={g}>{xs.map((x) => <option key={x.chave} value={x.chave}>{x.nome}</option>)}</optgroup>)}
      </select>
      <button type="button" className="btn sm" disabled={!chave} onClick={() => void incluir()}><Plus size={14} />Incluir</button>
    </div>
  );
}

/* ---------------------------------------------------------------- a result, to read */
const ROTULOS_VALOR: Record<string, string> = { acuidade_od: "Olho direito", acuidade_oe: "Olho esquerdo", acuidade_ao: "Ambos os olhos", correcao: "Com correção" };
const rotuloValor = (k: string) => ROTULOS_VALOR[k] ?? (k.charAt(0).toUpperCase() + k.slice(1)).replace(/_/g, " ");
function valorTxt(v: unknown): string {
  if (typeof v === "boolean") return v ? "Sim" : "Não";
  if (typeof v === "number") return v.toLocaleString("pt-BR");
  if (Array.isArray(v)) return v.map(String).join(", ");
  return typeof v === "string" ? v : "";
}

function ResultadoExame({ e, f }: { e: ExameFicha; f: Ficha }) {
  if (e.exame === "audiometria") return <ResultadoAudio e={e} f={f} />;
  if (e.exame === "psicossocial") {
    const p = (e.valores ?? {}) as { parecer?: string; instrumentos?: string[]; fatores?: string; recomendacoes?: string };
    return (
      <div className="at-resultado">
        <div className="at-dados">
          <Dado rotulo="Parecer">{p.parecer ? f.formularios.parecer_psicossocial[p.parecer] ?? p.parecer : ""}</Dado>
          <Dado rotulo="Instrumentos">{(p.instrumentos ?? []).join(", ")}</Dado>
        </div>
        {p.fatores && <Dado rotulo="Fatores observados"><span className="at-texto">{p.fatores}</span></Dado>}
        {p.recomendacoes && <Dado rotulo="Recomendações"><span className="at-texto">{p.recomendacoes}</span></Dado>}
        {e.laudo && <Dado rotulo="Laudo"><span className="at-texto">{e.laudo}</span></Dado>}
      </div>
    );
  }
  const pares = Object.entries(e.valores ?? {}).filter(([k, v]) => k !== "classificacao" && valorTxt(v) !== "");
  if (!pares.length && !e.laudo) return null;
  return (
    <div className="at-resultado">
      {pares.length > 0 && <div className="at-dados">{pares.map(([k, v]) => <Dado key={k} rotulo={rotuloValor(k)}>{valorTxt(v)}</Dado>)}</div>}
      {e.laudo && <Dado rotulo="Laudo"><span className="at-texto">{e.laudo}</span></Dado>}
    </div>
  );
}

/* ---------------------------------------------------------------- audiometria (NR-7, Anexo II) */
type Limiares = Record<Lado, Record<Via, Record<string, string>>>;
interface FormAudio {
  data: string; lim: Limiares; repouso_horas: string; meatoscopia_od: string; meatoscopia_oe: string; audiometro: string; aferido_em: string;
  observacoes: string; laudo: string;
}
const LINHAS_AUDIO: [Lado, Via, string][] = [["od", "aerea", "OD aérea"], ["od", "ossea", "OD óssea"], ["oe", "aerea", "OE aérea"], ["oe", "ossea", "OE óssea"]];
const NR7 = "Pelo Anexo II da NR-7, limiares até 25 dB(NA) são aceitáveis. Acima disso, com a piora em 3, 4 e/ou 6 kHz, o exame sugere perda auditiva "
  + "induzida por ruído (PAINPSE). O desencadeamento e o agravamento saem da comparação com o exame de referência; quando aparecem, esse exame passa a ser a nova referência.";
const hzTxt = (hz: number) => (hz >= 1000 ? `${(hz / 1000).toLocaleString("pt-BR")} kHz` : `${hz} Hz`);

const valoresAudio = (e: { valores?: Record<string, unknown> }) => (e.valores ?? {}) as ValoresAudiometria;
const classificacaoDe = (c: unknown): Classif | null => (c && typeof c === "object" && "od" in c && "oe" in c ? (c as Classif) : null);
const textoLimiares = (r?: Record<string, number>) => Object.fromEntries(Object.entries(r ?? {}).map(([k, n]) => [k, String(n)]));
const numerosLimiares = (r: Record<string, string>): Record<string, number> =>
  Object.fromEntries(Object.entries(r).filter(([, s]) => s.trim() !== "" && Number.isFinite(Number(s))).map(([k, s]) => [k, Number(s)]));
const orelhaDe = (l: Record<Via, Record<string, string>>): Orelha => ({ aerea: numerosLimiares(l.aerea), ossea: numerosLimiares(l.ossea) });

function deAudio(e: ExameFicha, hoje: string): FormAudio {
  const v = valoresAudio(e);
  const lado = (o?: Orelha) => ({ aerea: textoLimiares(o?.aerea), ossea: textoLimiares(o?.ossea) });
  return {
    data: e.data ?? hoje, lim: { od: lado(v.od), oe: lado(v.oe) }, repouso_horas: numTxt(v.repouso_horas), meatoscopia_od: v.meatoscopia_od ?? "",
    meatoscopia_oe: v.meatoscopia_oe ?? "", audiometro: v.audiometro ?? "", aferido_em: v.aferido_em ?? "", observacoes: v.observacoes ?? "", laudo: e.laudo ?? "",
  };
}

/** The exam this one is compared with (Anexo II, 5.5): the one the server recorded with the classification; before the
 *  first save, as the server will choose it: the first audiometry, replaced by each later one that showed desencadeamento
 *  or agravamento. */
function referenciaDe(e: ExameFicha, lista: AudiometriaHistorico[] | undefined, data: string): AudiometriaHistorico | null {
  if (!lista?.length) return null;
  const c = classificacaoDe(valoresAudio(e).classificacao);
  if (c && e.status === "realizado") return c.referencia_id ? lista.find((x) => x.id === c.referencia_id) ?? null : null;
  let ref: AudiometriaHistorico | null = null;
  for (const x of lista) {
    if (x.id === e.id || (x.data ?? "") > data) continue;
    const cx = classificacaoDe(x.classificacao);
    if (!ref || (cx && (umDosDois(cx.od.evolucao) || umDosDois(cx.oe.evolucao)))) ref = x;
  }
  return ref;
}

const CLASSE: Record<string, [string, Tom]> = {
  aceitavel: ["Aceitável", "ok"], sugestivo: ["Sugestivo de PAINPSE", "bad"], nao_sugestivo: ["Alterado, não sugestivo de PAINPSE", "warn"], incompleto: ["Faltam limiares", "outline"],
};
const EVOLUCAO: Record<string, [string, Tom]> = {
  referencia: ["Referência", "outline"], estavel: ["Estável", "ok"], desencadeamento: ["Desencadeamento", "bad"], agravamento: ["Agravamento", "bad"], piora: ["Piora", "warn"],
};

function Classificacao({ c, refExame, desatualizada }: { c: Classif; refExame: AudiometriaHistorico | null; desatualizada?: boolean }) {
  return (
    <div className="at-classif" aria-live="polite">
      <p className="small">
        <b>{c.ord_exame === 1 ? "Exame de referência (inicial)" : "Exame sequencial"}</b>
        {c.ord_exame === 2 && refExame ? `, comparado com o de referência de ${dataBr(refExame.data)}` : ""}.
      </p>
      {desatualizada && <p className="small at-ruim">Os limiares ou a data mudaram: salve para classificar de novo.</p>}
      <div className="at-orelhas">
        {LADOS.map(([l, nome]) => {
          const o = c[l];
          const medias = [o.media_baixas !== undefined ? `0,5 a 2 kHz: ${numBr(o.media_baixas)} dB` : "", o.media_altas !== undefined ? `3 a 6 kHz: ${numBr(o.media_altas)} dB` : ""].filter(Boolean);
          return (
            <div key={l} className={`at-orelha at-${l}`}>
              <b className="small">{nome}</b>
              <span className="row wrap" style={{ gap: 6 }}>
                <Chip tone={CLASSE[o.classe]?.[1]}>{CLASSE[o.classe]?.[0] ?? o.classe_nome}</Chip>
                {o.evolucao && <Chip tone={EVOLUCAO[o.evolucao]?.[1]}>{EVOLUCAO[o.evolucao]?.[0] ?? o.evolucao_nome}</Chip>}
              </span>
              <span className="small">{o.classe_nome}{o.evolucao_nome ? `. ${o.evolucao_nome}.` : "."}</span>
              {medias.length > 0 && <span className="tiny muted">Médias: {medias.join(" · ")}</span>}
              {(o.motivos ?? []).map((m, i) => <span key={i} className="tiny muted">{m}</span>)}
            </div>
          );
        })}
      </div>
      {c.avisos.length > 0 && <ul className="note small at-avisos">{c.avisos.map((a, i) => <li key={i}>{a}</li>)}</ul>}
    </div>
  );
}

function ResultadoAudio({ e, f }: { e: ExameFicha; f: Ficha }) {
  const v = valoresAudio(e);
  const c = classificacaoDe(v.classificacao);
  const ref = referenciaDe(e, f.audiometrias, e.data ?? "");
  return (
    <div className="at-resultado">
      {c && <Classificacao c={c} refExame={ref} />}
      <div className="at-audios">
        <Audiograma orelha={v.od} lado="od" referencia={ref?.valores.od} />
        <Audiograma orelha={v.oe} lado="oe" referencia={ref?.valores.oe} />
      </div>
      {ref && <p className="tiny muted">Em cinza tracejado, a via aérea do exame de referência, de {dataBr(ref.data)}.</p>}
      <div className="at-dados">
        <Dado rotulo="Repouso auditivo">{v.repouso_horas !== undefined && v.repouso_horas !== null ? `${numBr(v.repouso_horas)} horas` : ""}</Dado>
        <Dado rotulo="Meatoscopia">{v.meatoscopia_od || v.meatoscopia_oe ? `OD: ${v.meatoscopia_od || "—"} · OE: ${v.meatoscopia_oe || "—"}` : ""}</Dado>
        <Dado rotulo="Audiômetro">{v.audiometro}</Dado>
        <Dado rotulo="Última aferição acústica">{dataBr(v.aferido_em)}</Dado>
      </div>
      {v.observacoes && <Dado rotulo="Observações"><span className="at-texto">{v.observacoes}</span></Dado>}
      {e.laudo && <Dado rotulo="Laudo"><span className="at-texto">{e.laudo}</span></Dado>}
    </div>
  );
}

function FormAudiometria({ e, f, cat, hoje, onFechar }: { e: ExameFicha; f: Ficha; cat: CatalogoOc; hoje: string; onFechar: () => void }) {
  const act = useAction();
  const servidor = deAudio(e, hoje);
  const [form, setForm, sujo] = useFormulario(servidor);
  useAvisoAoSair(sujo);
  const set = <K extends keyof FormAudio>(k: K, v: FormAudio[K]) => setForm((x) => ({ ...x, [k]: v }));
  const setLim = (lado: Lado, via: Via, hz: number, v: string) => setForm((x) => {
    const linha = { ...x.lim[lado][via] };
    if (v === "") delete linha[String(hz)]; else linha[String(hz)] = v;
    return { ...x, lim: { ...x.lim, [lado]: { ...x.lim[lado], [via]: linha } } };
  });
  const od = orelhaDe(form.lim.od), oe = orelhaDe(form.lim.oe);
  const ref = referenciaDe(e, f.audiometrias, form.data);
  const realizado = e.status === "realizado";
  const c = realizado ? classificacaoDe(valoresAudio(e).classificacao) : null;
  // the frequencies the Annex asks for in the air conduction of both ears (250 Hz is optional)
  const obrigatorias = cat.freq_aerea.filter((hz) => hz !== 250);
  const faltam = LADOS.flatMap(([l]) => obrigatorias.filter((hz) => (l === "od" ? od : oe).aerea?.[String(hz)] === undefined).map((hz) => `${l.toUpperCase()} ${hzTxt(hz)}`));
  const classificacaoMuda = json(form.lim) !== json(servidor.lim) || form.data !== servidor.data;
  const laudoMexido = form.laudo !== servidor.laudo;
  /** Without `laudo` the server writes it from the classification: so it goes when typed here, or kept when the thresholds
   *  did not change (only the conditions of the exam did); "" asks for it written again. */
  const salvar = async (laudo?: string) => {
    const valores = {
      od, oe, repouso_horas: form.repouso_horas.trim() || null, meatoscopia_od: form.meatoscopia_od.trim(), meatoscopia_oe: form.meatoscopia_oe.trim(),
      audiometro: form.audiometro.trim(), aferido_em: form.aferido_em || undefined, observacoes: form.observacoes.trim(),
    };
    const r = await act(() => api.patch<Ficha>(`/oc/atendimento-exames/${e.id}`, { status: "realizado", data: form.data, valores, laudo }),
      laudo === "" ? "Laudo escrito de novo pela classificação." : realizado ? "Audiometria salva." : "Audiometria salva e classificada.", ["/oc/"]);
    const novo = r?.exames.find((x) => x.id === e.id);
    if (novo) setForm(deAudio(novo, hoje));
  };
  const enviar = (ev: FormEvent) => {
    ev.preventDefault();
    void salvar(laudoMexido || (realizado && !classificacaoMuda) ? form.laudo : undefined);
  };
  return (
    <form className="form at-lancar" onSubmit={enviar} aria-label={`Lançar ${e.nome}`}>
      <div className="at-campos">
        <Field label="Data do exame"><input className="input" type="date" required max={hoje} value={form.data} onChange={(ev) => set("data", ev.target.value)} /></Field>
        <Field label="Repouso auditivo (horas)">
          <input className="input num" inputMode="decimal" autoComplete="off" value={form.repouso_horas} onChange={(ev) => set("repouso_horas", ev.target.value)} />
        </Field>
        <Field label="Meatoscopia OD"><input className="input" maxLength={120} placeholder="Sem alterações" value={form.meatoscopia_od} onChange={(ev) => set("meatoscopia_od", ev.target.value)} /></Field>
        <Field label="Meatoscopia OE"><input className="input" maxLength={120} placeholder="Sem alterações" value={form.meatoscopia_oe} onChange={(ev) => set("meatoscopia_oe", ev.target.value)} /></Field>
        <Field label="Audiômetro (marca e modelo)"><input className="input" maxLength={120} value={form.audiometro} onChange={(ev) => set("audiometro", ev.target.value)} /></Field>
        <Field label="Última aferição acústica"><input className="input" type="date" max={hoje} value={form.aferido_em} onChange={(ev) => set("aferido_em", ev.target.value)} /></Field>
      </div>
      <p className="tiny muted at-nota">O Anexo II pede 14 horas de repouso auditivo antes do exame.</p>
      <div className="field">
        <span className="row" style={{ gap: 6 }}><span id={`at-lim-${e.id}`}>Limiares em dB(NA)</span><Hint text={NR7} /></span>
        <div className="table-scroll">
          <table className="at-grade-audio" aria-labelledby={`at-lim-${e.id}`}>
            <thead>
              <tr><th scope="col"><span className="sr-only">Orelha e via</span></th>{cat.freq_aerea.map((hz) => <th key={hz} scope="col">{hzTxt(hz)}</th>)}</tr>
            </thead>
            <tbody>
              {LINHAS_AUDIO.map(([lado, via, rotulo]) => (
                <tr key={`${lado}${via}`}>
                  <th scope="row" className={`at-${lado}`}>{rotulo}</th>
                  {cat.freq_aerea.map((hz) => (
                    <td key={hz}>
                      {via === "aerea" || cat.freq_ossea.includes(hz) ? (
                        <input className="input num" type="number" min={-10} max={120} step={5} aria-label={`${rotulo}, ${hzTxt(hz)}`}
                          value={form.lim[lado][via][String(hz)] ?? ""} onChange={(ev) => setLim(lado, via, hz, ev.target.value)} />
                      ) : null}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <span className="hint">De -10 a 120, de 5 em 5. A 250 Hz é opcional; a via óssea vai de 500 Hz a 4 kHz e é pedida quando algum limiar passa de 25 dB.</span>
      </div>
      <div className="at-audios" aria-label="Prévia dos audiogramas">
        <Audiograma orelha={od} lado="od" referencia={ref?.valores.od} />
        <Audiograma orelha={oe} lado="oe" referencia={ref?.valores.oe} />
      </div>
      <p className="tiny muted">{ref ? `Em cinza tracejado, a via aérea do exame de referência, de ${dataBr(ref.data)}.` : "Sem audiometria anterior: esta é o exame de referência."}</p>
      <Field label="Observações"><textarea className="input" rows={2} maxLength={1000} value={form.observacoes} onChange={(ev) => set("observacoes", ev.target.value)} /></Field>
      {c && <Classificacao c={c} refExame={ref} desatualizada={classificacaoMuda} />}
      {realizado && (
        <Field label="Laudo" hint="O Navid escreve o texto pela classificação; complete à vontade. Se os limiares mudarem e o texto não for mexido, ele é escrito de novo.">
          <textarea className="input" rows={4} maxLength={4000} value={form.laudo} onChange={(ev) => set("laudo", ev.target.value)} />
        </Field>
      )}
      {faltam.length > 0 && (
        <p className="small muted">{faltam.length === obrigatorias.length * 2
          ? `Para classificar, preencha a via aérea de ${hzTxt(obrigatorias[0])} a ${hzTxt(obrigatorias[obrigatorias.length - 1])} nas duas orelhas.`
          : `Para classificar, faltam os limiares da via aérea em: ${faltam.join(", ")}.`}</p>
      )}
      <div className={`row wrap cad-salvar ${sujo ? "sujo" : ""}`}>
        <button type="submit" className="btn primary" disabled={faltam.length > 0 || (realizado && !sujo)}>{realizado ? (laudoMexido && !classificacaoMuda ? "Salvar o laudo" : "Salvar") : "Salvar e classificar"}</button>
        {realizado && <button type="button" className="btn" onClick={() => void salvar("")} disabled={faltam.length > 0}>Escrever o laudo de novo</button>}
        {realizado && <button type="button" className="btn ghost" onClick={() => abrirFolha(`/oc/atendimento-exames/${e.id}/laudo`)}><Printer size={16} />Imprimir laudo</button>}
        <button type="button" className="btn ghost" onClick={onFechar}>Fechar</button>
      </div>
    </form>
  );
}

/* ---------------------------------------------------------------- avaliação psicossocial */
interface FormPsi { data: string; instrumentos: string[]; fatores: string; parecer: string; recomendacoes: string; laudo: string }
function dePsi(e: ExameFicha, hoje: string): FormPsi {
  const v = (e.valores ?? {}) as { parecer?: string; instrumentos?: string[]; fatores?: string; recomendacoes?: string };
  return { data: e.data ?? hoje, instrumentos: v.instrumentos ?? [], fatores: v.fatores ?? "", parecer: v.parecer ?? "", recomendacoes: v.recomendacoes ?? "", laudo: e.laudo ?? "" };
}

function FormPsicossocial({ e, f, hoje, onFechar }: { e: ExameFicha; f: Ficha; hoje: string; onFechar: () => void }) {
  const act = useAction();
  const [form, setForm, sujo] = useFormulario(dePsi(e, hoje));
  useAvisoAoSair(sujo);
  const set = <K extends keyof FormPsi>(k: K, v: FormPsi[K]) => setForm((x) => ({ ...x, [k]: v }));
  const salvar = async (ev: FormEvent) => {
    ev.preventDefault();
    const r = await act(() => api.patch<Ficha>(`/oc/atendimento-exames/${e.id}`, {
      status: "realizado", data: form.data, laudo: form.laudo.trim(),
      valores: { parecer: form.parecer, instrumentos: form.instrumentos, fatores: form.fatores.trim(), recomendacoes: form.recomendacoes.trim() },
    }), "Avaliação psicossocial salva.", ["/oc/"]);
    const novo = r?.exames.find((x) => x.id === e.id);
    if (novo) { setForm(dePsi(novo, hoje)); onFechar(); }
  };
  return (
    <form className="form at-lancar" onSubmit={salvar} aria-label={`Lançar ${e.nome}`}>
      <div className="at-campos">
        <Field label="Data da avaliação"><input className="input" type="date" required max={hoje} value={form.data} onChange={(ev) => set("data", ev.target.value)} /></Field>
        <Field label="Parecer">
          <select className="input" required value={form.parecer} onChange={(ev) => set("parecer", ev.target.value)}>
            <option value="" disabled>Escolha o parecer</option>
            {Object.entries(f.formularios.parecer_psicossocial).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </Field>
      </div>
      <fieldset className="at-grupo">
        <legend>Instrumentos usados</legend>
        <div className="at-checks">
          {f.formularios.instrumentos.map((x) => (
            <label key={x} className="at-check">
              <input type="checkbox" checked={form.instrumentos.includes(x)}
                onChange={(ev) => set("instrumentos", ev.target.checked ? [...form.instrumentos, x] : form.instrumentos.filter((y) => y !== x))} />
              <span>{x}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <div className="at-textos">
        <Field label="Fatores observados"><textarea className="input" rows={3} maxLength={2000} value={form.fatores} onChange={(ev) => set("fatores", ev.target.value)} /></Field>
        <Field label="Recomendações"><textarea className="input" rows={3} maxLength={2000} value={form.recomendacoes} onChange={(ev) => set("recomendacoes", ev.target.value)} /></Field>
      </div>
      <Field label="Laudo (opcional)"><textarea className="input" rows={3} maxLength={4000} value={form.laudo} onChange={(ev) => set("laudo", ev.target.value)} /></Field>
      <div className={`row wrap cad-salvar ${sujo ? "sujo" : ""}`}>
        <button type="submit" className="btn primary" disabled={!form.parecer || (e.status === "realizado" && !sujo)}>Salvar a avaliação</button>
        <button type="button" className="btn ghost" onClick={onFechar}>Fechar</button>
      </div>
    </form>
  );
}

/* ---------------------------------------------------------------- the other exams */
interface FormGen { data: string; resultado: string; laudo: string; pares: { k: string; v: string }[] }
const editavel = (v: unknown) => typeof v === "string" || typeof v === "number";
const deGen = (e: ExameFicha, hoje: string): FormGen => ({
  data: e.data ?? hoje, resultado: e.resultado ?? "", laudo: e.laudo ?? "",
  pares: Object.entries(e.valores ?? {}).filter(([k, v]) => k !== "classificacao" && editavel(v)).map(([k, v]) => ({ k, v: String(v) })),
});

function FormGenerico({ e, hoje, onFechar }: { e: ExameFicha; hoje: string; onFechar: () => void }) {
  const act = useAction();
  const [form, setForm, sujo] = useFormulario(deGen(e, hoje));
  useAvisoAoSair(sujo);
  const setPar = (i: number, m: Partial<{ k: string; v: string }>) => setForm((x) => ({ ...x, pares: x.pares.map((p, j) => (j === i ? { ...p, ...m } : p)) }));
  const salvar = async (ev: FormEvent) => {
    ev.preventDefault();
    // what the form does not edit (the "com correção" of the acuity, lists) stays as it was
    const fixos = Object.entries(e.valores ?? {}).filter(([k, v]) => k !== "classificacao" && !editavel(v));
    const valores = Object.fromEntries([...fixos, ...form.pares.filter((p) => p.k.trim() && p.v.trim()).map((p) => [p.k.trim(), p.v.trim()] as [string, unknown])]);
    const r = await act(() => api.patch<Ficha>(`/oc/atendimento-exames/${e.id}`, { status: "realizado", data: form.data, resultado: form.resultado, laudo: form.laudo.trim(), valores }),
      `${e.nome}: resultado salvo.`, ["/oc/"]);
    if (r) onFechar();
  };
  return (
    <form className="form at-lancar" onSubmit={salvar} aria-label={`Lançar ${e.nome}`}>
      <div className="at-campos">
        <Field label="Data do exame"><input className="input" type="date" required max={hoje} value={form.data} onChange={(ev) => setForm((x) => ({ ...x, data: ev.target.value }))} /></Field>
        <div className="field">
          <span id={`at-res-${e.id}`}>Resultado</span>
          <div className="toggle-row" role="radiogroup" aria-labelledby={`at-res-${e.id}`}>
            {(["normal", "alterado"] as const).map((k) => (
              <button key={k} type="button" role="radio" aria-checked={form.resultado === k} className={`opt ${form.resultado === k ? "on" : ""}`}
                onClick={() => setForm((x) => ({ ...x, resultado: k }))}>{k === "normal" ? "Normal" : "Alterado"}</button>
            ))}
          </div>
        </div>
      </div>
      <div className="field">
        <span>Valores medidos (opcional)</span>
        {form.pares.map((p, i) => (
          <div key={i} className="row at-par">
            <input className="input" aria-label={`Medida ${i + 1}`} placeholder="Medida (ex.: VEF1)" maxLength={60} value={p.k} onChange={(ev) => setPar(i, { k: ev.target.value })} />
            <input className="input" aria-label={`Valor ${i + 1}`} placeholder="Valor (ex.: 3,8 L, 92%)" maxLength={120} value={p.v} onChange={(ev) => setPar(i, { v: ev.target.value })} />
            <button type="button" className="icon-btn" aria-label={`Tirar a medida ${p.k || i + 1}`}
              onClick={() => setForm((x) => ({ ...x, pares: x.pares.filter((_, j) => j !== i) }))}><X size={16} /></button>
          </div>
        ))}
        <span><button type="button" className="btn sm ghost" onClick={() => setForm((x) => ({ ...x, pares: [...x.pares, { k: "", v: "" }] }))}><Plus size={14} />Adicionar um valor</button></span>
      </div>
      <Field label="Laudo ou observação"><textarea className="input" rows={3} maxLength={4000} value={form.laudo} onChange={(ev) => setForm((x) => ({ ...x, laudo: ev.target.value }))} /></Field>
      <div className={`row wrap cad-salvar ${sujo ? "sujo" : ""}`}>
        <button type="submit" className="btn primary" disabled={!form.resultado || (e.status === "realizado" && !sujo)}>Salvar o resultado</button>
        <button type="button" className="btn ghost" onClick={onFechar}>Fechar</button>
      </div>
    </form>
  );
}

/* ---------------------------------------------------------------- exame clínico (the physician) */
/** `fisico[k].normal`: null while the system was not examined (never "sem alterações" by default). */
interface FormClinico {
  respostas: Record<string, boolean>; detalhes: Record<string, string>; textos: Record<string, string>; fisico: Record<string, Fisico>; observacoes: string;
  empregos: Emprego[]; soltos: Record<Solto, string>;
}
type Solto = "epi_uso" | "epi_quais" | "outro_trabalho" | "mao_dominante";
const SOLTOS: Solto[] = ["epi_uso", "epi_quais", "outro_trabalho", "mao_dominante"];
/** The texts written after the physical exam: the physician's own assessment. */
const DEPOIS_DO_FISICO = ["avaliacao", "conduta"];
const soltosDe = (an: Anamnese) => Object.fromEntries(SOLTOS.map((k) => [k, typeof an[k] === "string" ? an[k] : ""])) as Record<Solto, string>;
type Fisico = { normal: boolean | null; texto: string };
const SEM_RESPOSTA: Fisico = { normal: null, texto: "" };

function deClinico(f: Ficha): FormClinico {
  const an = f.anamnese ?? {};
  const ef = f.exame_fisico ?? {};
  const textos: Record<string, string> = {};
  for (const [k] of f.formularios.anamnese_textos) textos[k] = typeof an[k] === "string" ? (an[k] as string) : "";
  const fisico: FormClinico["fisico"] = {};
  for (const [k] of f.formularios.exame_fisico) {
    const x = ef[k];
    fisico[k] = x && typeof x === "object" ? { normal: x.normal !== false, texto: x.texto ?? "" } : SEM_RESPOSTA;
  }
  return { respostas: { ...(an.respostas ?? {}) }, detalhes: { ...(an.detalhes ?? {}) }, textos, fisico, observacoes: typeof ef.observacoes === "string" ? ef.observacoes : "",
    empregos: Array.isArray(an.empregos) ? an.empregos : [], soltos: soltosDe(an) };
}

function ExameClinico({ f }: { f: Ficha }) {
  const { pode } = useAcesso();
  return (
    <section className="card at-secao" id="at-clinico" aria-labelledby="at-cli-t">
      <div className="card-h">
        <h2 className="h3" id="at-cli-t">Exame clínico</h2>
        <span className="row wrap" style={{ gap: 10 }}>
          {f.clinico_em && <span className="small muted">Lançado por {f.clinico_por || "o(a) médico(a)"} em {dataHoraBr(f.clinico_em)}.</span>}
          {f.clinico_em && pode("exame_clinico") && <button type="button" className="btn sm" onClick={() => abrirFolha(`/oc/atendimentos/${f.id}/ficha`)}><Printer size={14} />Imprimir a ficha</button>}
        </span>
      </div>
      {f.acesso.clinico_editar ? <FormClinicoSecao f={f} /> : f.clinico_em ? <ClinicoLeitura f={f} />
        : <p className="small muted">O exame clínico ainda não foi lançado pelo(a) médico(a).</p>}
    </section>
  );
}

/** Não or Sim; a second click on the one chosen leaves the question unanswered. */
function SimNao({ valor, rotuloId, onChange }: { valor: boolean | undefined; rotuloId: string; onChange: (v: boolean | undefined) => void }) {
  return (
    <div className="toggle-row at-simnao" role="radiogroup" aria-labelledby={rotuloId}>
      {([[false, "Não"], [true, "Sim"]] as const).map(([v, l]) => (
        <button key={l} type="button" role="radio" aria-checked={valor === v} className={`opt ${valor === v ? "on" : ""}`} onClick={() => onChange(valor === v ? undefined : v)}>{l}</button>
      ))}
    </div>
  );
}

/** Why a question or a system asks for more attention: the risks of the function behind it. */
function Foco({ por }: { por?: string[] }) {
  return por?.length ? <span className="at-foco" title={por.join(", ")}>{por.slice(0, 2).join(", ")}{por.length > 2 ? ` e mais ${por.length - 2}` : ""}</span> : null;
}

function FormClinicoSecao({ f }: { f: Ficha }) {
  const act = useAction();
  const [form, setForm, sujo] = useFormulario(deClinico(f));
  useAvisoAoSair(sujo);
  const perguntas = f.formularios.anamnese;
  const faltam = perguntas.filter(([k]) => form.respostas[k] === undefined).length;
  const grupos = (() => {
    const nome = new Map(perguntas);
    const vistas = new Set(f.formularios.anamnese_grupos.flatMap(([, ks]) => ks));
    const outras = perguntas.filter(([k]) => !vistas.has(k)).map(([k]) => k);
    return [...f.formularios.anamnese_grupos, ...(outras.length ? [["Outras", outras] as [string, string[]]] : [])]
      .map(([g, ks]) => [g, ks.filter((k) => nome.has(k)).map((k) => [k, nome.get(k)!] as const)] as const);
  })();
  const foco = f.foco ?? { perguntas: {}, sistemas: {} };
  const ant = f.anterior;
  const emBranco = Object.keys(form.respostas).length === 0 && !form.empregos.length && Object.values(form.textos).every((v) => !v.trim());
  /** The history of the last exam, to correct instead of asking everything again. The complaint of the day, the physical
   *  exam, the assessment and what changes from one exam to the next (pregnancy) start blank. */
  const trazer = () => {
    if (!ant) return;
    const an = ant.anamnese;
    const respostas = Object.fromEntries(Object.entries(an.respostas ?? {}).filter(([k]) => k !== "gestacao"));
    setForm((x) => ({ ...x, respostas: { ...respostas, ...x.respostas }, detalhes: { ...(an.detalhes ?? {}), ...x.detalhes }, empregos: x.empregos.length ? x.empregos : an.empregos ?? [],
      soltos: Object.fromEntries(SOLTOS.map((k) => [k, x.soltos[k] || soltosDe(an)[k]])) as Record<Solto, string>,
      textos: Object.fromEntries(Object.entries(x.textos).map(([k, v]) => [k, v || (k !== "queixa" && !DEPOIS_DO_FISICO.includes(k) && typeof an[k] === "string" ? an[k] as string : "")])) }));
  };
  const tr = f.triagem;
  const daTriagem = [tr?.alergias && !form.detalhes.alergia ? ["alergia", tr.alergias] : null, tr?.medicamentos && !form.detalhes.medicamentos ? ["medicamentos", tr.medicamentos] : null].filter(Boolean) as [string, string][];
  const usarTriagem = () => setForm((x) => ({ ...x, respostas: { ...x.respostas, ...Object.fromEntries(daTriagem.map(([k]) => [k, true])) }, detalhes: { ...x.detalhes, ...Object.fromEntries(daTriagem) } }));
  const setSolto = (k: Solto, v: string) => setForm((x) => ({ ...x, soltos: { ...x.soltos, [k]: v } }));
  const setEmprego = (i: number, m: Partial<Emprego>) => setForm((x) => ({ ...x, empregos: x.empregos.map((e, j) => (j === i ? { ...e, ...m } : e)) }));
  const textoDe = ([k, rotulo]: [string, string]) => (
    <Field key={k} label={rotulo}>
      <textarea className="input" rows={3} maxLength={3000} value={form.textos[k] ?? ""} onChange={(ev) => setForm((x) => ({ ...x, textos: { ...x.textos, [k]: ev.target.value } }))} />
    </Field>
  );
  const responder = (k: string, v: boolean | undefined) => setForm((x) => {
    const r = { ...x.respostas };
    if (v === undefined) delete r[k]; else r[k] = v;
    return { ...x, respostas: r };
  });
  const naoAsQueFaltam = () => setForm((x) => ({ ...x, respostas: Object.fromEntries(perguntas.map(([k]) => [k, x.respostas[k] ?? false])) }));
  const setFisico = (k: string, m: Partial<Fisico>) => setForm((x) => ({ ...x, fisico: { ...x.fisico, [k]: { ...(x.fisico[k] ?? SEM_RESPOSTA), ...m } } }));
  const sistemas = f.formularios.exame_fisico;
  const semExame = sistemas.filter(([k]) => (form.fisico[k] ?? SEM_RESPOSTA).normal === null).length;
  // the ones not examined yet as "sem alterações"; a system marked "alterado" keeps its finding
  const restoNormal = () => setForm((x) => ({ ...x, fisico: Object.fromEntries(sistemas.map(([k]) => {
    const v = x.fisico[k] ?? SEM_RESPOSTA;
    return [k, v.normal === null ? { ...v, normal: true } : v];
  })) }));
  const salvar = async (ev: FormEvent) => {
    ev.preventDefault();
    const anamnese = {
      respostas: form.respostas,
      detalhes: Object.fromEntries(Object.entries(form.detalhes).filter(([k, v]) => form.respostas[k] && v.trim()).map(([k, v]) => [k, v.trim()])),
      ...Object.fromEntries(Object.entries(form.textos).map(([k, v]) => [k, v.trim()])),
      ...Object.fromEntries(SOLTOS.map((k) => [k, form.soltos[k].trim()])),
      empregos: form.empregos.filter((e) => Object.values(e).some((v) => v?.trim())),
    };
    // only the systems examined go: one left unanswered is not "sem alterações"
    const exame_fisico = {
      ...Object.fromEntries(Object.entries(form.fisico).filter(([, v]) => v.normal !== null).map(([k, v]) => [k, { normal: v.normal, texto: v.normal ? "" : v.texto.trim() }])),
      observacoes: form.observacoes.trim(),
    };
    const r = await act(() => api.put<Ficha>(`/oc/atendimentos/${f.id}/clinico`, { anamnese, exame_fisico }), "Exame clínico salvo.", ["/oc/"]);
    if (r) setForm(deClinico(r));
  };
  return (
    <form className="form" onSubmit={salvar}>
      <div className="row wrap" style={{ justifyContent: "space-between" }}>
        <h3 className="at-sub">Anamnese ocupacional</h3>
        {faltam > 0 && <button type="button" className="btn sm ghost" onClick={naoAsQueFaltam}>Responder “não” às {faltam} que faltam</button>}
      </div>
      {ant && emBranco && (
        <div className="at-traz">
          <History size={18} aria-hidden />
          <span className="small">Há a anamnese do exame de {dataBr(ant.data)} ({ant.tipo_nome.toLowerCase()}).</span>
          <button type="button" className="btn sm" onClick={trazer}>Trazer e conferir</button>
        </div>
      )}
      {daTriagem.length > 0 && (
        <div className="at-traz">
          <span className="small">Na triagem: {daTriagem.map(([k, v]) => `${k === "alergia" ? "alergia" : "remédios"}: ${v}`).join("; ")}.</span>
          <button type="button" className="btn sm" onClick={usarTriagem}>Usar na anamnese</button>
        </div>
      )}
      <fieldset className="at-grupo at-ocup">
        <legend>História ocupacional</legend>
        {form.empregos.length > 0 && (
          <ul className="at-empregos">
            {form.empregos.map((e, i) => (
              <li key={i}>
                {([["empresa", "Empresa anterior"], ["funcao", "Função"], ["tempo", "Tempo"], ["exposicao", "Exposição"]] as const).map(([k, l]) => (
                  <input key={k} className="input" aria-label={`${l} ${i + 1}`} placeholder={l} maxLength={160} value={e[k] ?? ""} onChange={(ev) => setEmprego(i, { [k]: ev.target.value })} />
                ))}
                <button type="button" className="icon-btn" aria-label={`Tirar o trabalho ${i + 1}`} onClick={() => setForm((x) => ({ ...x, empregos: x.empregos.filter((_, j) => j !== i) }))}><X size={16} /></button>
              </li>
            ))}
          </ul>
        )}
        <span><button type="button" className="btn sm" disabled={form.empregos.length >= 12} onClick={() => setForm((x) => ({ ...x, empregos: [...x.empregos, { empresa: "", funcao: "", tempo: "", exposicao: "" }] }))}><Plus size={14} />Trabalho anterior</button></span>
        <div className="at-campos">
          <Field label="Uso de EPI"><select className="input" value={form.soltos.epi_uso} onChange={(ev) => setSolto("epi_uso", ev.target.value)}><option value="">Não perguntado</option>{Object.entries(f.formularios.epi).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
          <Field label="Quais EPI"><input className="input" maxLength={300} value={form.soltos.epi_quais} onChange={(ev) => setSolto("epi_quais", ev.target.value)} /></Field>
          <Field label="Outro trabalho hoje"><input className="input" maxLength={300} value={form.soltos.outro_trabalho} onChange={(ev) => setSolto("outro_trabalho", ev.target.value)} /></Field>
          <Field label="Mão dominante"><select className="input" value={form.soltos.mao_dominante} onChange={(ev) => setSolto("mao_dominante", ev.target.value)}><option value="">Não perguntado</option>{Object.entries(f.formularios.mao).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
        </div>
        {f.formularios.anamnese_textos.filter(([k]) => k === "historia_ocupacional").map(([k]) => textoDe([k, "Outras exposições e observações do trabalho"]))}
      </fieldset>
      {Object.keys(foco.perguntas).length > 0 && <p className="small muted">As marcadas com <span className="at-foco">risco da função</span> pedem mais atenção pelos riscos e atividades deste colaborador.</p>}
      {grupos.map(([g, itens]) => (
        <div key={g} className="at-grupo-p">
          <h4>{g}</h4>
          <div className="at-perguntas">
            {itens.map(([k, rotulo]) => (
              <div key={k} className="at-pergunta">
                <div className="at-pergunta-l">
                  <span className="col" style={{ gap: 2 }}><span className="small" id={`at-p-${k}`}>{rotulo}</span><Foco por={foco.perguntas[k]} /></span>
                  <SimNao valor={form.respostas[k]} rotuloId={`at-p-${k}`} onChange={(v) => responder(k, v)} />
                </div>
                {form.respostas[k] && (
                  <input className="input" aria-label={`Detalhe: ${rotulo}`} placeholder="Detalhe: desde quando, tratamento, controle" maxLength={500}
                    value={form.detalhes[k] ?? ""} onChange={(ev) => setForm((x) => ({ ...x, detalhes: { ...x.detalhes, [k]: ev.target.value } }))} />
                )}
              </div>
            ))}
          </div>
        </div>
      ))}
      <div className="at-textos">{f.formularios.anamnese_textos.filter(([k]) => k !== "historia_ocupacional" && !DEPOIS_DO_FISICO.includes(k)).map(textoDe)}</div>
      <div className="row wrap" style={{ justifyContent: "space-between" }}>
        <h3 className="at-sub">Exame físico</h3>
        {semExame > 0 && (
          <button type="button" className="btn sm ghost" onClick={restoNormal}>
            {semExame === sistemas.length ? "Todos sem alterações" : semExame === 1 ? "O que falta: sem alterações" : `Os ${semExame} que faltam: sem alterações`}
          </button>
        )}
      </div>
      <div className="at-fisico">
        {sistemas.map(([k, rotulo]) => {
          const x = form.fisico[k] ?? SEM_RESPOSTA;
          return (
            <div key={k} className="at-fis">
              <span className="col at-fis-l" style={{ gap: 2 }}><span className="small" id={`at-f-${k}`}>{rotulo}</span><Foco por={foco.sistemas[k]} /></span>
              <div className="toggle-row at-simnao" role="radiogroup" aria-labelledby={`at-f-${k}`}>
                {([[true, "Sem alterações"], [false, "Alterado"]] as const).map(([v, l]) => (
                  <button key={l} type="button" role="radio" aria-checked={x.normal === v} className={`opt ${x.normal === v ? "on" : ""}`}
                    onClick={() => setFisico(k, { normal: x.normal === v ? null : v })}>{l}</button>
                ))}
              </div>
              {x.normal === false && (
                <input className="input" aria-label={`${rotulo}: o que foi encontrado`} placeholder="O que foi encontrado" maxLength={1000} value={x.texto}
                  onChange={(ev) => setFisico(k, { texto: ev.target.value })} />
              )}
            </div>
          );
        })}
      </div>
      <Field label="Observações do exame físico">
        <textarea className="input" rows={3} maxLength={2000} value={form.observacoes} onChange={(ev) => setForm((x) => ({ ...x, observacoes: ev.target.value }))} />
      </Field>
      <h3 className="at-sub">Avaliação do(a) médico(a)</h3>
      <p className="tiny muted at-nota">Fica no prontuário. Nada daqui vai para o ASO nem para a empresa.</p>
      <div className="at-textos">{f.formularios.anamnese_textos.filter(([k]) => DEPOIS_DO_FISICO.includes(k)).map(textoDe)}</div>
      <div className={`row wrap cad-salvar ${sujo ? "sujo" : ""}`}>
        <button type="submit" className="btn primary" disabled={!sujo}>Salvar o exame clínico</button>
        {sujo && <span className="tiny muted">Há mudanças não salvas.</span>}
      </div>
    </form>
  );
}

function ClinicoLeitura({ f }: { f: Ficha }) {
  const c = deClinico(f);
  const sim = f.formularios.anamnese.filter(([k]) => c.respostas[k] === true);
  const nao = f.formularios.anamnese.filter(([k]) => c.respostas[k] === false);
  const textos = f.formularios.anamnese_textos.filter(([k]) => c.textos[k]);
  const ocup = [["Uso de EPI", [f.formularios.epi[c.soltos.epi_uso], c.soltos.epi_quais].filter(Boolean).join(": ")], ["Outro trabalho hoje", c.soltos.outro_trabalho],
    ["Mão dominante", f.formularios.mao[c.soltos.mao_dominante] ?? ""]].filter(([, v]) => v);
  // only what was recorded: an item never examined is not "sem alterações"
  const ef = f.exame_fisico ?? {};
  const registrado = f.formularios.exame_fisico.filter(([k]) => typeof ef[k] === "object" && ef[k] !== null);
  const comFisico = registrado.length > 0 || !!c.observacoes;
  const alterados = registrado.filter(([k]) => !c.fisico[k]?.normal);
  const normais = registrado.filter(([k]) => c.fisico[k]?.normal);
  return (
    <div className="col" style={{ gap: 16 }}>
      <div className="col" style={{ gap: 6 }}>
        <h3 className="at-sub">Anamnese ocupacional</h3>
        {sim.length > 0 ? (
          <ul className="at-lista">{sim.map(([k, l]) => <li key={k} className="small"><b>{l}</b>{c.detalhes[k] ? `: ${c.detalhes[k]}` : ""}</li>)}</ul>
        ) : <p className="small muted">Nenhuma resposta “sim”.</p>}
        {nao.length > 0 && <p className="tiny muted">Respondeu “não”: {nao.map(([, l]) => l).join("; ")}.</p>}
      </div>
      {(c.empregos.length > 0 || ocup.length > 0) && (
        <div className="col" style={{ gap: 6 }}>
          <h3 className="at-sub">História ocupacional</h3>
          {c.empregos.length > 0 && <ul className="at-lista">{c.empregos.map((e, i) => <li key={i} className="small">{[e.empresa, e.funcao, e.tempo, e.exposicao].filter(Boolean).join(" · ")}</li>)}</ul>}
          {ocup.length > 0 && <div className="at-dados">{ocup.map(([l, v]) => <Dado key={l} rotulo={l}>{v}</Dado>)}</div>}
        </div>
      )}
      {textos.length > 0 && <div className="at-dados at-dados-largos">{textos.map(([k, l]) => <Dado key={k} rotulo={l}><span className="at-texto">{c.textos[k]}</span></Dado>)}</div>}
      {comFisico && (
        <div className="col" style={{ gap: 6 }}>
          <h3 className="at-sub">Exame físico</h3>
          {alterados.length > 0 && <ul className="at-lista">{alterados.map(([k, l]) => <li key={k} className="small"><b>{l}</b>{c.fisico[k]?.texto ? `: ${c.fisico[k].texto}` : ""}</li>)}</ul>}
          {normais.length > 0 && <p className="tiny muted">Sem alterações: {normais.map(([, l]) => l).join("; ")}.</p>}
          {c.observacoes && <p className="small at-texto">{c.observacoes}</p>}
        </div>
      )}
    </div>
  );
}

/* ---------------------------------------------------------------- conclusão e ASO */
interface FormConclusao {
  conclusao: "" | "apto" | "inapto"; aptidoes: Record<string, "apto" | "inapto">; observacoes_aso: string; proximo_meses: string; nome: string; crm: string; uf: string;
  data: string;
}
const deConclusao = (f: Ficha, hoje: string): FormConclusao => ({
  conclusao: f.conclusao ?? "", aptidoes: { ...(f.aptidoes ?? {}) }, observacoes_aso: f.observacoes_aso ?? "", proximo_meses: f.proximo_meses ? String(f.proximo_meses) : "",
  nome: f.medico?.nome ?? "", crm: f.medico?.crm ?? "", uf: f.medico?.uf ?? "", data: f.aso_data ?? hoje,
});

function Conclusao({ f, cat, hoje, onConcluido }: { f: Ficha; cat: CatalogoOc; hoje: string; onConcluido: () => void }) {
  const act = useAction();
  const toast = useToast();
  const [form, setForm, sujo] = useFormulario(deConclusao(f, hoje));
  useAvisoAoSair(sujo);
  const set = <K extends keyof FormConclusao>(k: K, v: FormConclusao[K]) => setForm((x) => ({ ...x, [k]: v }));
  const faltam = f.exames.filter((e) => e.status === "pendente").map((e) => e.nome);
  // what keeps the exam from being concluded: the server's list; an older server's ficha, the same checks made here
  const doServidor = avisos(f).falta_para_concluir;
  const falta = doServidor ?? [
    ...(faltam.length ? [`Faltam exames: ${faltam.join(", ")}. Lance o resultado ou dispense.`] : []),
    ...(!f.clinico_em ? ["O exame clínico ainda não foi lançado nesta ficha."] : []),
  ];
  const travado = !!doServidor?.length;
  // an aptitude not marked follows the conclusion, as the server does
  const apt = (k: string) => form.aptidoes[k] ?? (form.conclusao === "inapto" ? "inapto" : "apto");
  const medicoDoForm = () => Object.fromEntries(([["nome", form.nome], ["crm", form.crm], ["uf", form.uf]] as const).filter(([, v]) => v.trim()).map(([k, v]) => [k, v.trim()]));
  const previa = () => act(() => abrirPrevia(`/oc/atendimentos/${f.id}/aso/previa`, {
    conclusao: form.conclusao, aptidoes: form.conclusao ? Object.fromEntries(f.aptidoes_pedidas.map((k) => [k, apt(k)])) : {}, observacoes_aso: form.observacoes_aso.trim(), medico: medicoDoForm(), data: form.data,
  }));
  const riscos = f.riscos.filter((r) => r.tipo !== "ausencia");
  const noAso = f.exames.filter((e) => e.status === "realizado");
  const concluir = async (ev: FormEvent) => {
    ev.preventDefault();
    if (!form.conclusao || travado) return;
    const medico = medicoDoForm();
    const r = await act(() => api.post<Ficha>(`/oc/atendimentos/${f.id}/concluir`, {
      conclusao: form.conclusao, aptidoes: Object.fromEntries(f.aptidoes_pedidas.map((k) => [k, apt(k)])), observacoes_aso: form.observacoes_aso.trim(),
      proximo_meses: form.proximo_meses ? Number(form.proximo_meses) : undefined, medico, data: form.data,
    }), undefined, ["/oc/"]);
    if (r) { toast(`Atendimento concluído: ASO nº ${r.aso_numero}.`); onConcluido(); }
  };
  return (
    <section className="card at-secao" id="at-conclusao" aria-labelledby="at-conc-t">
      <div className="card-h"><h2 className="h3" id="at-conc-t">Conclusão e ASO</h2></div>
      <form className="form" onSubmit={concluir}>
        <dl className="at-resumo">
          <dt>Função</dt><dd>{f.cargo_nome ? `${f.cargo_nome}${f.funcao?.cbo ? ` (CBO ${f.funcao.cbo})` : ""}${f.setor_nome ? `, ${f.setor_nome}` : ""}` : <span className="at-ruim">Não informada</span>}</dd>
          <dt>Riscos</dt><dd>{f.riscos.length === 0 ? <span className="at-ruim">Não informados</span> : riscos.length === 0 ? "Ausência de riscos com controle médico"
            : cat.tipos_risco.filter((t) => riscos.some((r) => r.tipo === t.chave)).map((t) => <span key={t.chave} className="at-resumo-l"><b>{t.nome}:</b> {riscos.filter((r) => r.tipo === t.chave).map((r) => r.agente).join("; ")}</span>)}</dd>
          <dt>Exames no ASO</dt><dd><span className="at-resumo-l">Exame clínico</span>{noAso.map((e) => <span key={e.id} className="at-resumo-l">{e.nome}, {dataBr(e.data)}{e.motivos?.length ? <span className="muted"> ({e.motivos.join(", ")})</span> : null}</span>)}</dd>
        </dl>
        {falta.length > 0 && (
          <div className="note small" role="status">
            <b>Para concluir, falta:</b>
            <ul className="at-lista" style={{ marginTop: 4 }}>{falta.map((x, i) => <li key={i}>{x}</li>)}</ul>
          </div>
        )}
        <div className="field">
          <span id="at-conc-l">Conclusão</span>
          <div className="toggle-row" role="radiogroup" aria-labelledby="at-conc-l">
            {(["apto", "inapto"] as const).map((v) => (
              <button key={v} type="button" role="radio" aria-checked={form.conclusao === v} className={`opt ${form.conclusao === v ? "on" : ""}`}
                onClick={() => set("conclusao", v)}>{v === "apto" ? "Apto para a função" : "Inapto para a função"}</button>
            ))}
          </div>
        </div>
        {f.aptidoes_pedidas.length > 0 && (
          <fieldset className="at-grupo">
            <legend>Aptidões que a função pede</legend>
            <ul className="at-aptidoes">
              {f.aptidoes_pedidas.map((k) => (
                <li key={k}>
                  <span className="small" id={`at-apt-${k}`}>{cat.aptidoes[k] ?? k}</span>
                  <div className="toggle-row" role="radiogroup" aria-labelledby={`at-apt-${k}`}>
                    {(["apto", "inapto"] as const).map((v) => (
                      <button key={v} type="button" role="radio" aria-checked={apt(k) === v} className={`opt ${apt(k) === v ? "on" : ""}`}
                        onClick={() => set("aptidoes", { ...form.aptidoes, [k]: v })}>{v === "apto" ? "Apto" : "Inapto"}</button>
                    ))}
                  </div>
                </li>
              ))}
            </ul>
          </fieldset>
        )}
        <div className="field">
          <span>Observações que vão no ASO</span>
          <p className="note small" style={{ margin: 0 }}>A empresa lê o ASO: nunca escreva diagnóstico nem resultado de exame. Por exemplo: “Usar protetor auricular”.</p>
          <textarea className="input" rows={2} maxLength={600} aria-label="Observações que vão no ASO" value={form.observacoes_aso} onChange={(ev) => set("observacoes_aso", ev.target.value)} />
        </div>
        <div className="at-campos">
          <Field label="Próximo periódico em (meses)">
            <input className="input num" type="number" min={1} max={24} value={form.proximo_meses} onChange={(ev) => set("proximo_meses", ev.target.value)} />
          </Field>
          <Field label="Data do ASO"><input className="input" type="date" required max={hoje} value={form.data} onChange={(ev) => set("data", ev.target.value)} /></Field>
        </div>
        <p className="tiny muted at-nota">O próximo periódico é opcional: em branco, vale o intervalo já definido para o colaborador ou para a função, senão a regra da NR-7 (12 meses para quem está exposto a riscos, 24 para os demais). Para a empresa aparece só a data do próximo exame.</p>
        <fieldset className="at-grupo">
          <legend>Médico(a) examinador(a)</legend>
          <p className="tiny muted">Em branco, vão o nome e o CRM de quem está concluindo (cadastrados em Configurações, Equipe).</p>
          <div className="at-campos at-medico">
            <Field label="Nome"><input className="input" maxLength={80} value={form.nome} onChange={(ev) => set("nome", ev.target.value)} /></Field>
            <Field label="CRM"><input className="input" maxLength={20} value={form.crm} onChange={(ev) => set("crm", ev.target.value)} /></Field>
            <Field label="UF"><input className="input" maxLength={2} value={form.uf} onChange={(ev) => set("uf", ev.target.value.toUpperCase())} /></Field>
          </div>
        </fieldset>
        <div className={`row wrap cad-salvar ${sujo ? "sujo" : ""}`}>
          <button type="submit" className="btn primary" disabled={!form.conclusao || travado}>Concluir e emitir o ASO</button>
          <button type="button" className="btn" onClick={() => void previa()}><FileText size={16} />Ver a prévia do ASO</button>
          {travado ? <span className="tiny muted">Resolva o que falta, acima, para concluir.</span> : !form.conclusao && <span className="tiny muted">Escolha apto ou inapto.</span>}
        </div>
      </form>
    </section>
  );
}

/* ---------------------------------------------------------------- the worker's audiometries */
function HistoricoAudio({ f }: { f: Ficha }) {
  const { pode } = useAcesso();
  // an old exam's report prints for audiology and the physician; the nursing team only reads them while the ficha is open
  const imprime = pode("exame_clinico") || pode("audiometria");
  const lista = [...(f.audiometrias ?? [])].reverse();
  return (
    <section className="card flush" aria-labelledby="at-hist-t">
      <div className="at-card-topo">
        <h2 className="h3" id="at-hist-t">Audiometrias de {first(f.trabalhador.nome)}</h2>
        <span className="small muted">A de referência é a base da comparação (NR-7, Anexo II).</span>
      </div>
      <div className="table-scroll">
        <table className="t">
          <thead><tr><th>Data</th><th>Exame</th><th>Orelha direita</th><th>Orelha esquerda</th><th>Evolução</th><th><span className="sr-only">Laudo</span></th></tr></thead>
          <tbody>
            {lista.map((x) => {
              const c = classificacaoDe(x.classificacao);
              const novaRef = !x.referencia_id || (!!c && (umDosDois(c.od.evolucao) || umDosDois(c.oe.evolucao)));
              const evol = !c ? "" : !x.referencia_id ? "Referência inicial"
                : c.od.evolucao === c.oe.evolucao ? EVOLUCAO[c.od.evolucao ?? ""]?.[0] ?? "Sem comparação"
                : `OD: ${EVOLUCAO[c.od.evolucao ?? ""]?.[0] ?? "sem comparação"} · OE: ${EVOLUCAO[c.oe.evolucao ?? ""]?.[0] ?? "sem comparação"}`;
              const ruim = !!c && (umDosDois(c.od.evolucao) || umDosDois(c.oe.evolucao));
              return (
                <tr key={x.id}>
                  <td className="num">{dataBr(x.data)}</td>
                  <td className="small">
                    {TIPO_NOME[x.tipo]}
                    <span className="row wrap" style={{ gap: 4, marginTop: 2 }}>
                      {x.atendimento_id === f.id && <Chip tone="brand">este atendimento</Chip>}
                      {novaRef && <Chip tone="outline">referência</Chip>}
                    </span>
                  </td>
                  <td>{c ? <Chip tone={CLASSE[c.od.classe]?.[1]}>{CLASSE[c.od.classe]?.[0] ?? c.od.classe_nome}</Chip> : "—"}</td>
                  <td>{c ? <Chip tone={CLASSE[c.oe.classe]?.[1]}>{CLASSE[c.oe.classe]?.[0] ?? c.oe.classe_nome}</Chip> : "—"}</td>
                  <td className={`small ${ruim ? "at-ruim" : ""}`}>{evol || "—"}</td>
                  <td className="r">
                    {(imprime || x.atendimento_id === f.id) && (
                      <button type="button" className="btn sm ghost" aria-label={`Laudo de ${dataBr(x.data)}`} onClick={() => abrirFolha(`/oc/atendimento-exames/${x.id}/laudo`)}>
                        <Printer size={14} />Laudo</button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
