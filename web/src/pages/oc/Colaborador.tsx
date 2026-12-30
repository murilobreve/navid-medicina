import { Fragment, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { CalendarClock, CalendarPlus, ChevronDown, FileText, Megaphone, Pencil, TriangleAlert, UserX } from "lucide-react";
import { useAcesso } from "../../App";
import { api } from "../../lib/api";
import { first, isoDate, plural } from "../../lib/format";
import { onLink } from "../../lib/router";
import { Chip, Drawer, ErrorBox, Field, Loading, Vazio, useAction, useData } from "../../components/ui";
import { Audiograma, ConclusaoChip, Dado, EtapaChip, MensagemPronta, SituacaoChip, useCatalogoOc } from "../../components/Ocupacional";
import {
  TIPO_NOME, abrirFolha, dataBr,
  type Afastamento, type AudiometriaHistorico, type CatalogoOc, type ClasseOrelha, type Empresa, type Prontuario, type Tom, type Triagem, type ValoresAudiometria,
} from "../../lib/oc";
import { foneBr, linhaClicavel } from "./Empresas";
import { CamposColaborador, corpoTrab, faltaTrab, formTrabDe } from "./Colaboradores";
import "./empresas.css";

/** The worker's record (prontuário): the register, how the exams are and when they fall due, every visit with its ASO,
 *  the leaves, and the clinical history of each area for whoever is of it (the physician sees all of it). */

const STATUS: Record<Prontuario["status"], [string, Tom]> = { ativo: ["Ativo", "ok"], afastado: ["Afastado", "warn"], desligado: ["Desligado", "outline"] };
const SEXO: Record<string, string> = { F: "Feminino", M: "Masculino" };
const ABERTOS = ["solicitado", "agendado", "aguardando", "em_atendimento"];
/** Today on this device's calendar ("2026-11-02"), for the dates the forms start with. */
const hoje = () => isoDate(new Date());
interface Convocacao { mensagem: string; telefone?: string | null; whatsapp?: string | null }

export default function Colaborador({ id }: { id: number }) {
  const acesso = useAcesso();
  const act = useAction();
  const { data: p, error, reload } = useData<Prontuario>(`/oc/trabalhadores/${id}`);
  const { data: cat } = useCatalogoOc();
  const [janela, setJanela] = useState<"editar" | "afastar" | "desligar" | null>(null);
  const [encerrar, setEncerrar] = useState<Afastamento | null>(null);
  const [conv, setConv] = useState<Convocacao | null>(null);
  if (error && !p) return <ErrorBox msg={error} retry={reload} voltar={{ href: "/colaboradores", rotulo: "Ver os colaboradores" }} />;
  if (!p) return <Loading />;

  const editar = p.acesso.editar;
  const marcar = acesso.pode("atend_editar");
  const desligado = p.status === "desligado";
  const aberto = p.atendimentos.find((a) => ABERTOS.includes(a.status));
  const funcao = [p.cargo, p.setor].filter(Boolean).join(" · ");
  const convocar = async () => {
    // previa: the message only; the convocation is recorded when it is copied or opened in WhatsApp (MensagemPronta)
    const r = await act(() => api.post<Convocacao>(`/oc/trabalhadores/${id}/convocar`, { previa: true }));
    // the server's text can end a pending item's sentence twice ("atividades.. Qual"): one period, and the WhatsApp
    // link made here from the text as shown
    if (r) setConv({ mensagem: r.mensagem.replace(/(?<!\.)\.\.(?=\s)/g, "."), telefone: r.telefone });
  };

  return (
    <>
      <header className="page-h oce-cab">
        <div className="t">
          <span className="contexto"><a href="/colaboradores" onClick={onLink("/colaboradores")}>Colaboradores</a></span>
          <h1>{p.nome}</h1>
          <span className="sub">
            <a href={`/empresas/${p.empresa_id}`} onClick={onLink(`/empresas/${p.empresa_id}`)}>{p.empresa}</a>
            {funcao && <span>{funcao}</span>}
            {p.cpf_fmt && <span className="num">CPF {p.cpf_fmt}</span>}
            {p.idade !== null && <span>{p.idade} anos</span>}
            {p.admissao && <span>admissão em <span className="num">{dataBr(p.admissao)}</span></span>}
            <Chip tone={STATUS[p.status][1]}>{STATUS[p.status][0]}</Chip>
            {p.status === "ativo" && <SituacaoChip s={p.situacao.situacao} />}
          </span>
        </div>
        <div className="oce-acoes">
          {marcar && (aberto
            ? <a className="btn primary" href={`/atendimentos/${aberto.id}`} onClick={onLink(`/atendimentos/${aberto.id}`)}><CalendarPlus size={16} aria-hidden />Ver o exame em aberto</a>
            : <a className="btn primary" href={`/atendimentos?novo=${id}`} onClick={onLink(`/atendimentos?novo=${id}`)}><CalendarPlus size={16} aria-hidden />Marcar exame</a>)}
          {editar && !desligado && <button type="button" className="btn" onClick={convocar}><Megaphone size={16} aria-hidden />Convocar</button>}
          {editar && <button type="button" className="btn ghost" onClick={() => setJanela("editar")}><Pencil size={16} aria-hidden />Editar cadastro</button>}
          {editar && !desligado && <MenuMais rotulo={`Mais ações: ${first(p.nome)}`} itens={[
            { texto: "Registrar afastamento", icone: <CalendarClock size={15} aria-hidden />, fazer: () => setJanela("afastar") },
            { texto: "Desligamento", icone: <UserX size={15} aria-hidden />, fazer: () => setJanela("desligar") },
          ]} />}
        </div>
      </header>

      <div className="grid g-wide" style={{ alignItems: "start" }}>
        <div className="col" style={{ gap: 18, minWidth: 0 }}>
          <Exames p={p} />
          <Atendimentos p={p} />
        </div>
        <div className="col" style={{ gap: 18, minWidth: 0 }}>
          <Cadastro p={p} />
          <Afastamentos p={p} cat={cat} editar={editar} onEncerrar={setEncerrar} />
        </div>
      </div>
      {p.acesso.audiometria && p.audiometrias && p.audiometrias.length > 0 && <Audiometrias lista={p.audiometrias} />}
      {p.acesso.psicossocial && p.psicossociais && p.psicossociais.length > 0 && <Psicossociais lista={p.psicossociais} />}
      {p.acesso.clinico && p.historico && <Clinico p={p} />}

      {janela === "editar" && <EditarCadastro p={p} onClose={() => setJanela(null)} />}
      {janela === "afastar" && <RegistrarAfastamento p={p} cat={cat} onClose={() => setJanela(null)} />}
      {janela === "desligar" && <Desligamento p={p} marcar={marcar} onClose={() => setJanela(null)} />}
      {encerrar && <EncerrarAfastamento a={encerrar} onClose={() => setEncerrar(null)} />}
      {conv && <MensagemPronta titulo={`Convocação de ${first(p.nome)}`} mensagem={conv.mensagem} telefone={conv.telefone} whatsapp={conv.whatsapp}
        onClose={() => setConv(null)} onEnviado={() => { void api.post(`/oc/trabalhadores/${id}/convocar`, {}).then(reload, () => {}); }} />}
    </>
  );
}

/** "Mais": the header's less frequent actions in a small menu, as the invoices' menu (pages/financeiro/comum, Menu),
 *  with its name written on the button. Below the button, or above it when the window ends first. */
function MenuMais({ rotulo, itens }: { rotulo: string; itens: { texto: string; icone?: ReactNode; fazer: () => void }[] }) {
  const [pos, setPos] = useState<{ top?: number; bottom?: number; right: number } | null>(null);
  const botao = useRef<HTMLButtonElement>(null);
  const lista = useRef<HTMLDivElement>(null);
  const aberto = !!pos;
  const lugar = () => {
    const r = botao.current?.getBoundingClientRect();
    if (!r || r.bottom < 0 || r.top > window.innerHeight) return null;
    const alto = itens.length * 40 + 12;
    const right = Math.max(8, window.innerWidth - r.right);
    const chao = window.innerHeight - (document.querySelector<HTMLElement>(".bottom-nav")?.offsetHeight ?? 0);
    return r.bottom + 4 + alto <= chao ? { top: r.bottom + 4, right } : { bottom: Math.max(8, window.innerHeight - r.top + 4), right };
  };
  useEffect(() => {
    if (!aberto) return;
    lista.current?.querySelector("button")?.focus({ preventScroll: true });
    const fora = (e: MouseEvent) => { if (!lista.current?.contains(e.target as Node) && !botao.current?.contains(e.target as Node)) setPos(null); };
    const tecla = (e: KeyboardEvent) => {
      if (e.key === "Escape") { setPos(null); botao.current?.focus(); return; }
      // the arrows walk the items, as in any menu
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      const bs = [...(lista.current?.querySelectorAll("button") ?? [])];
      const i = bs.indexOf(document.activeElement as HTMLButtonElement);
      bs[(i + (e.key === "ArrowDown" ? 1 : bs.length - 1)) % bs.length]?.focus();
      e.preventDefault();
    };
    const seguir = () => setPos(lugar());
    document.addEventListener("mousedown", fora);
    document.addEventListener("keydown", tecla);
    window.addEventListener("scroll", seguir, true);
    window.addEventListener("resize", seguir);
    return () => {
      document.removeEventListener("mousedown", fora);
      document.removeEventListener("keydown", tecla);
      window.removeEventListener("scroll", seguir, true);
      window.removeEventListener("resize", seguir);
    };
  }, [aberto]);  // eslint-disable-line react-hooks/exhaustive-deps
  if (!itens.length) return null;
  return (
    <>
      <button ref={botao} type="button" className="btn ghost" aria-label={rotulo} aria-haspopup="menu" aria-expanded={aberto} onClick={() => setPos(pos ? null : lugar())}>
        Mais<ChevronDown size={16} aria-hidden />
      </button>
      {pos && (
        <div ref={lista} className="oce-menu" role="menu" style={pos}>
          {itens.map((i) => <button key={i.texto} type="button" role="menuitem" onClick={() => { setPos(null); i.fazer(); }}>{i.icone}{i.texto}</button>)}
        </div>
      )}
    </>
  );
}

/* ---------------------------------------------------------------- the exams and their due dates */
function Exames({ p }: { p: Prontuario }) {
  const s = p.situacao;
  const desligado = p.status === "desligado";
  return (
    <section className="card col" style={{ gap: 12 }} aria-labelledby="oce-exames-h">
      <div className="oce-secao-h">
        <div className="col">
          <h2 className="h3" id="oce-exames-h">Exames e vencimentos</h2>
          <span className="small muted">
            {s.proximo && !desligado ? `Próximo vencimento: ${dataBr(s.proximo)}.` : desligado ? "Desligado: não há exames a vencer." : "Ainda sem vencimentos."}
            {p.convocado_em ? ` Convocado em ${dataBr(p.convocado_em)}.` : ""}
          </span>
        </div>
        <SituacaoChip s={s.situacao} />
      </div>
      {s.ultimo_aso && (
        <p className="small">Último ASO em <span className="num">{dataBr(s.ultimo_aso.data)}</span>, {(TIPO_NOME[s.ultimo_aso.tipo] ?? "").toLowerCase()} <ConclusaoChip c={s.ultimo_aso.conclusao} /></p>
      )}
      {s.pendencias.length > 0 && (
        <ul className="oce-pend" aria-label="O que está pendente">
          {s.pendencias.map((x, i) => (
            <li key={i}>
              <TriangleAlert size={15} aria-hidden />
              <span>{x.texto}{x.prazo && <b> {x.tipo === "afastado" ? `Completa 30 dias em ${dataBr(x.prazo)}.` : `Prazo: ${dataBr(x.prazo)}.`}</b>}</span>
            </li>
          ))}
        </ul>
      )}
      {s.itens.length === 0 ? (
        !desligado && <p className="small muted">{s.ultimo_aso ? "Nenhum exame com vencimento." : "O primeiro exame é o admissional, antes de a pessoa começar as atividades."}</p>
      ) : (
        <div className="table-scroll">
          <table className="t oce-t">
            <thead><tr><th>Exame</th><th>Último</th><th>Vence em</th><th className="r">A cada</th><th>Situação</th></tr></thead>
            <tbody>
              {s.itens.map((i) => (
                <tr key={i.exame}>
                  <td className="small">{i.nome}</td>
                  <td className="num small">{i.ultimo ? dataBr(i.ultimo) : <span className="faint">nunca feito</span>}</td>
                  <td className="num small">{dataBr(i.vence_em)}</td>
                  <td className="r num small">{plural(i.meses, "mês", "meses")}</td>
                  <td><SituacaoChip s={i.situacao} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/* ---------------------------------------------------------------- the visits */
function Atendimentos({ p }: { p: Prontuario }) {
  const acesso = useAcesso();
  const veAso = acesso.pode("aso_emitir") || acesso.pode("exame_clinico") || acesso.pode("atend_ver") || acesso.pode("atend_editar");
  return (
    <section className="card flush" aria-labelledby="oce-atend-h">
      <div className="oce-secao-h"><div className="col"><h2 className="h3" id="oce-atend-h">Atendimentos</h2><span className="small muted">Cada exame ocupacional, com o ASO.</span></div></div>
      {p.atendimentos.length === 0 ? (
        <Vazio compacto cena="exames" titulo="Nenhum exame ainda">Os exames ocupacionais marcados e feitos aparecem aqui, com o ASO de cada um.</Vazio>
      ) : (
        <div className="table-scroll">
          <table className="t oce-t">
            <thead><tr><th>Data</th><th>Tipo</th><th>Etapa</th><th>Conclusão</th><th className="r">ASO</th>{veAso && <th><span className="sr-only">Folha do ASO</span></th>}</tr></thead>
            <tbody>
              {p.atendimentos.map((a) => {
                const href = `/atendimentos/${a.id}`;
                const quando = a.aso_data ?? a.agendado_para ?? a.chegada_em ?? a.solicitado_em;
                return (
                  <tr key={a.id} {...linhaClicavel(href)}>
                    <td className="num small"><a className="oce-nome" href={href} onClick={onLink(href)}>{quando ? dataBr(quando) : "Sem data"}</a></td>
                    <td className="small">{a.tipo_nome}{a.origem === "portal" && <span className="oce-sub tiny muted">pedido pela empresa</span>}</td>
                    <td><EtapaChip e={a.etapa} /></td>
                    <td><ConclusaoChip c={a.conclusao} />{!a.conclusao && <span className="faint">—</span>}</td>
                    <td className="r num small">{a.aso_numero ? `nº ${a.aso_numero}` : <span className="faint">—</span>}</td>
                    {veAso && (
                      <td className="oce-acao">
                        {a.status === "concluido" && <button type="button" className="btn sm" onClick={() => abrirFolha(`/oc/atendimentos/${a.id}/aso`)}><FileText size={14} aria-hidden />ASO</button>}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/* ---------------------------------------------------------------- the register */
function Cadastro({ p }: { p: Prontuario }) {
  const origem = p.origem === "portal" ? "Cadastrado pelo portal da empresa." : p.origem === "importacao" ? "Veio de uma planilha importada." : "";
  return (
    <section className="card col" style={{ gap: 12 }} aria-labelledby="oce-cad-h">
      <h2 className="h3" id="oce-cad-h">Cadastro</h2>
      <div className="oce-fatos">
        <Dado rotulo="CPF"><span className="num">{p.cpf_fmt}</span></Dado>
        <Dado rotulo="Nascimento">{p.nascimento ? `${dataBr(p.nascimento)}${p.idade !== null ? ` (${p.idade} anos)` : ""}` : ""}</Dado>
        <Dado rotulo="Sexo">{SEXO[p.sexo] ?? ""}</Dado>
        <Dado rotulo="Matrícula">{p.matricula}</Dado>
        <Dado rotulo="Empresa"><a href={`/empresas/${p.empresa_id}`} onClick={onLink(`/empresas/${p.empresa_id}`)}>{p.empresa}</a></Dado>
        {p.unidade && <Dado rotulo="Unidade">{p.unidade}</Dado>}
        <Dado rotulo="Setor">{p.setor}</Dado>
        <Dado rotulo="Função">{p.cargo}</Dado>
        <Dado rotulo="Admissão">{dataBr(p.admissao)}</Dado>
        {p.desligamento && <Dado rotulo="Desligamento">{dataBr(p.desligamento)}</Dado>}
        <Dado rotulo="Celular">{foneBr(p.telefone)}</Dado>
        <Dado rotulo="E-mail">{p.email}</Dado>
        {!!p.pcd && <Dado rotulo="Pessoa com deficiência">Sim</Dado>}
      </div>
      {p.observacoes && <p className="small muted" style={{ whiteSpace: "pre-line" }}>{p.observacoes}</p>}
      {origem && <p className="tiny faint">{origem}</p>}
    </section>
  );
}

/* ---------------------------------------------------------------- leaves and CATs */
const TIPO_CAT: Record<string, string> = { tipico: "Acidente típico", trajeto: "Acidente de trajeto", doenca: "Doença do trabalho" };
const EMISSAO_CAT: Record<string, string> = { inicial: "CAT inicial", reabertura: "Reabertura", obito: "Comunicação de óbito" };

/** Days from the start to the end (or to today, while it lasts), both counted. */
function diasDe(a: Afastamento, dia: string): number {
  const ms = (s: string) => new Date(`${s.slice(0, 10)}T12:00`).getTime();
  const acabou = !!a.fim && a.fim < dia;
  return Math.max(0, Math.round((ms(acabou && a.fim ? a.fim : dia) - ms(a.inicio)) / 86400000) + (acabou ? 1 : 0));
}

function Afastamentos({ p, cat, editar, onEncerrar }: { p: Prontuario; cat: CatalogoOc | null; editar: boolean; onEncerrar: (a: Afastamento) => void }) {
  const dia = hoje();
  return (
    <section className="card col" style={{ gap: 10 }} aria-labelledby="oce-afast-h">
      <h2 className="h3" id="oce-afast-h">Afastamentos</h2>
      {p.afastamentos.length === 0 ? <p className="small muted">Nenhum afastamento registrado.</p> : (
        <ul className="oce-lista">
          {p.afastamentos.map((a) => {
            const emCurso = !a.fim || a.fim >= dia;
            return (
              <li key={a.id}>
                <div className="col">
                  <span className="oce-chips"><b className="small">{cat?.motivos_afastamento[a.motivo] ?? a.motivo}</b>{emCurso && <Chip tone="warn">{a.fim ? `Até ${dataBr(a.fim)}` : "Em aberto"}</Chip>}</span>
                  <span className="tiny muted">{a.fim ? `De ${dataBr(a.inicio)} a ${dataBr(a.fim)}` : `Desde ${dataBr(a.inicio)}`} · {plural(diasDe(a, dia), "dia", "dias")}{a.informado_por ? ` · informado por ${a.informado_por}` : ""}</span>
                  {a.observacao && <span className="tiny muted">{a.observacao}</span>}
                </div>
                {editar && emCurso && <button type="button" className="btn sm" onClick={() => onEncerrar(a)}>Encerrar</button>}
              </li>
            );
          })}
        </ul>
      )}
      {p.cats.length > 0 && (
        <>
          <h3 className="h3 oce-form-h">CATs</h3>
          <ul className="oce-lista">
            {p.cats.map((c) => (
              <li key={c.id}>
                <div className="col">
                  <span className="oce-chips"><b className="small">{TIPO_CAT[c.tipo] ?? c.tipo}</b><Chip tone="outline">{EMISSAO_CAT[c.tipo_cat] ?? c.tipo_cat}</Chip>
                    {!!c.afastamento && <Chip tone="warn">Com afastamento</Chip>}{!!c.obito && <Chip tone="bad">Óbito</Chip>}</span>
                  <span className="tiny muted">Em {dataBr(c.data_acidente)}</span>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

/* ---------------------------------------------------------------- audiometry */
type Classificacao = NonNullable<ValoresAudiometria["classificacao"]>;
const classeDe = (a: AudiometriaHistorico): Classificacao | null => ((a.classificacao as Partial<Classificacao> | undefined)?.od ? a.classificacao as Classificacao : null);
const CLASSE_CURTA: Record<string, string> = { aceitavel: "Aceitável", sugestivo: "Sugestiva de PAINPSE", nao_sugestivo: "Alterada, não sugestiva de PAINPSE", incompleto: "Incompleta" };
const EVOLUCAO: Record<string, [string, Tom, number]> = {
  agravamento: ["Agravamento", "bad", 4], desencadeamento: ["Desencadeamento", "bad", 3], piora: ["Piora", "warn", 2], estavel: ["Estável", "ok", 1],
};

/** The worse of the two ears' change against the reference exam; the first exam is the reference itself. */
function evolucao(a: AudiometriaHistorico): [string, Tom] {
  const c = classeDe(a);
  if (!a.referencia_id || !c) return ["Referência", "outline"];
  const evs = [c.od.evolucao, c.oe.evolucao].map((x) => (x ? EVOLUCAO[x] : undefined)).filter((x): x is [string, Tom, number] => !!x);
  const pior = evs.sort((x, y) => y[2] - x[2])[0];
  return pior ? [pior[0], pior[1]] : ["Sem comparação", "outline"];
}

function Orelha({ o }: { o: ClasseOrelha | undefined }) {
  if (!o) return null;
  const ev = o.evolucao ? EVOLUCAO[o.evolucao] : undefined;
  return (
    <div className="col" style={{ gap: 4 }}>
      <span className="small">{o.classe_nome}</span>
      {ev && <span><Chip tone={ev[1]}>{o.evolucao_nome || ev[0]}</Chip></span>}
      {o.motivos && o.motivos.length > 0 && <span className="tiny muted">{o.motivos.join(" ")}</span>}
    </div>
  );
}

/** The latest audiometry's two audiograms over the reference exam's thresholds, and every one before it. */
function Audiometrias({ lista }: { lista: AudiometriaHistorico[] }) {
  const ultimo = lista[lista.length - 1];
  const ref = ultimo.referencia_id ? lista.find((a) => a.id === ultimo.referencia_id) : undefined;
  const cls = classeDe(ultimo);
  const historico = [...lista].reverse();
  return (
    <section className="card col" style={{ gap: 14 }} aria-labelledby="oce-audio-h">
      <div className="oce-secao-h">
        <div className="col">
          <h2 className="h3" id="oce-audio-h">Audiometrias</h2>
          <span className="small muted">
            A última, de {dataBr(ultimo.data)} ({(TIPO_NOME[ultimo.tipo] ?? "").toLowerCase()}){ref ? `, comparada com a de referência de ${dataBr(ref.data)} (a linha tracejada).` : ", é a de referência."}
          </span>
        </div>
        <button type="button" className="btn sm" onClick={() => abrirFolha(`/oc/atendimento-exames/${ultimo.id}/laudo`)}><FileText size={14} aria-hidden />Laudo</button>
      </div>
      <div className="oce-audio">
        {(["od", "oe"] as const).map((l) => (
          <div key={l} className="col" style={{ gap: 8 }}>
            <Audiograma orelha={ultimo.valores[l]} lado={l} referencia={ref?.valores[l]} />
            <Orelha o={cls?.[l]} />
          </div>
        ))}
      </div>
      {cls && cls.avisos.length > 0 && (
        <ul className="oce-pend">{cls.avisos.map((x) => <li key={x}><TriangleAlert size={15} aria-hidden /><span>{x}</span></li>)}</ul>
      )}
      {lista.length > 1 && (
        <div className="table-scroll">
          <table className="t oce-t">
            <thead><tr><th>Data</th><th>Exame</th><th>Orelha direita</th><th>Orelha esquerda</th><th>Evolução</th><th><span className="sr-only">Laudo</span></th></tr></thead>
            <tbody>
              {historico.map((a) => {
                const c = classeDe(a);
                const [ev, tom] = evolucao(a);
                return (
                  <tr key={a.id}>
                    <td className="num small">{dataBr(a.data)}</td>
                    <td className="small">{TIPO_NOME[a.tipo] ?? a.tipo}</td>
                    <td className="small">{c ? CLASSE_CURTA[c.od.classe] ?? c.od.classe_nome : <span className="faint">—</span>}</td>
                    <td className="small">{c ? CLASSE_CURTA[c.oe.classe] ?? c.oe.classe_nome : <span className="faint">—</span>}</td>
                    <td><Chip tone={tom}>{ev}</Chip></td>
                    <td className="oce-acao"><button type="button" className="btn sm ghost" onClick={() => abrirFolha(`/oc/atendimento-exames/${a.id}/laudo`)}>Laudo</button></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/* ---------------------------------------------------------------- psychosocial */
const PARECER: Record<string, [string, Tom]> = {
  favoravel: ["Favorável", "ok"], favoravel_ressalvas: ["Favorável com recomendações", "warn"], desfavoravel: ["Desfavorável", "bad"],
};

function Psicossociais({ lista }: { lista: NonNullable<Prontuario["psicossociais"]> }) {
  return (
    <section className="card col" style={{ gap: 10 }} aria-labelledby="oce-psi-h">
      <div className="oce-secao-h">
        <div className="col">
          <h2 className="h3" id="oce-psi-h">Avaliações psicossociais</h2>
          <span className="small muted">Só a psicologia e o(a) médico(a) veem.</span>
        </div>
      </div>
      <ul className="oce-lista">
        {lista.map((x) => {
          const parecer = typeof x.valores.parecer === "string" ? PARECER[x.valores.parecer] : undefined;
          const instrumentos = Array.isArray(x.valores.instrumentos) ? (x.valores.instrumentos as unknown[]).filter((i): i is string => typeof i === "string") : [];
          const recomendacoes = typeof x.valores.recomendacoes === "string" ? x.valores.recomendacoes : "";
          return (
            <li key={x.id}>
              <div className="col">
                <span className="oce-chips"><b className="small num">{dataBr(x.data)}</b>{parecer && <Chip tone={parecer[1]}>{parecer[0]}</Chip>}</span>
                <span className="tiny muted">{[x.responsavel, instrumentos.join(", ")].filter(Boolean).join(" · ")}</span>
                {x.laudo && <p className="small" style={{ whiteSpace: "pre-line" }}>{x.laudo}</p>}
                {recomendacoes && <p className="small"><span className="muted">Recomendações: </span>{recomendacoes}</p>}
              </div>
              <button type="button" className="btn sm ghost" onClick={() => abrirFolha(`/oc/atendimento-exames/${x.id}/laudo`)}><FileText size={14} aria-hidden />Laudo</button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/* ---------------------------------------------------------------- the clinical history (the physician only) */
// the labels of app/normas.py (ANAMNESE_PERGUNTAS, ANAMNESE_TEXTOS, EXAME_FISICO); a key not here shows prettified
const ANAMNESE: Record<string, string> = {
  hipertensao: "Pressão alta", diabetes: "Diabetes", cardiaca: "Doença do coração, dor no peito ou palpitações", epilepsia: "Epilepsia, convulsões ou desmaios",
  tontura: "Tonturas, labirintite ou vertigem", respiratoria: "Asma, bronquite ou outra doença pulmonar", coluna: "Dor ou problema de coluna",
  ler_dort: "LER/DORT", renal: "Doença dos rins ou do fígado", infecciosa: "Hepatite, tuberculose ou outra doença infecciosa", hernia: "Hérnia ou varizes",
  atividade_fisica: "Pratica atividade física", audicao: "Perda de audição ou zumbido", visao: "Problema de visão", pele: "Doença de pele ou alergia de contato",
  cirurgia: "Cirurgias ou internações", fratura: "Fraturas ou acidentes graves", medicamentos: "Remédio de uso contínuo", alergia: "Alergia a medicamentos",
  tabagismo: "Fuma", alcool: "Bebe álcool com frequência", substancias: "Usa outras substâncias", altura_medo: "Medo de altura ou de lugares fechados",
  sono: "Problemas de sono ou sonolência", saude_mental: "Acompanhamento de saúde mental", inss: "Já foi afastado pelo INSS",
  acidente_trabalho: "Já teve acidente de trabalho", doenca_ocupacional: "Já teve doença relacionada ao trabalho", gestacao: "Gestação atual",
};
const ANAMNESE_TEXTOS: [string, string][] = [
  ["queixa", "Queixas atuais"], ["historia_ocupacional", "História ocupacional"], ["antecedentes_pessoais", "Antecedentes pessoais"],
  ["antecedentes_familiares", "Antecedentes familiares"], ["habitos", "Hábitos de vida"], ["vacinas", "Vacinas"], ["observacoes", "Outras observações"],
  ["epi_quais", "EPI que usa"], ["outro_trabalho", "Outro trabalho na época"], ["avaliacao", "Avaliação"], ["conduta", "Conduta"],
];
const EXAME_FISICO: Record<string, string> = {
  estado_geral: "Estado geral", pele: "Pele e mucosas", cabeca_pescoco: "Cabeça e pescoço", olhos: "Olhos", ouvidos: "Ouvidos", respiratorio: "Aparelho respiratório",
  cardiovascular: "Aparelho cardiovascular", abdome: "Abdome", membros_superiores: "Membros superiores", membros_inferiores: "Membros inferiores",
  coluna: "Coluna vertebral", neurologico: "Neurológico", psiquico: "Estado mental",
};
const bonito = (k: string) => { const s = k.replace(/_/g, " "); return s.charAt(0).toUpperCase() + s.slice(1); };
const RESULTADO: Record<string, [string, Tom]> = { normal: ["Normal", "ok"], alterado: ["Alterado", "bad"] };

/** The vital signs and measures of the triage in one line. */
function linhaTriagem(t: Triagem | undefined): string {
  if (!t) return "";
  const n = (v: number) => v.toLocaleString("pt-BR");
  const acuidade = [t.acuidade_od && `OD ${t.acuidade_od}`, t.acuidade_oe && `OE ${t.acuidade_oe}`, t.acuidade_ao && `AO ${t.acuidade_ao}`].filter(Boolean).join(", ");
  return [
    t.pa_sistolica && t.pa_diastolica ? `PA ${t.pa_sistolica}/${t.pa_diastolica} mmHg` : "", t.fc ? `FC ${t.fc} bpm` : "", t.fr ? `FR ${t.fr} irpm` : "",
    t.temperatura ? `Temp. ${n(t.temperatura)} °C` : "", t.spo2 ? `SpO₂ ${t.spo2}%` : "", t.peso ? `Peso ${n(t.peso)} kg` : "", t.altura ? `Altura ${n(t.altura)} cm` : "",
    t.imc ? `IMC ${n(t.imc)}` : "", t.cintura ? `Cintura ${n(t.cintura)} cm` : "", t.glicemia ? `Glicemia ${n(t.glicemia)} mg/dL` : "",
    acuidade ? `Acuidade ${acuidade}${t.correcao ? " (com correção)" : ""}` : "",
  ].filter(Boolean).join(" · ");
}

type Visita = NonNullable<Prontuario["historico"]>[number];

function VisitaClinica({ h }: { h: Visita }) {
  const an = h.anamnese ?? {};
  const sim = Object.entries(an.respostas ?? {}).filter(([, v]) => v).map(([k]) => `${ANAMNESE[k] ?? bonito(k)}${an.detalhes?.[k] ? ` (${an.detalhes[k]})` : ""}`);
  const textos = ANAMNESE_TEXTOS.filter(([k]) => typeof an[k] === "string" && an[k]).map(([k, l]) => [l, String(an[k])] as const);
  const empregos = (an.empregos ?? []).map((e) => [e.empresa, e.funcao, e.tempo, e.exposicao].filter(Boolean).join(", ")).filter(Boolean);
  const ef = h.exame_fisico ?? {};
  const alterados = Object.entries(ef).flatMap(([k, v]) => (typeof v === "object" && v && !v.normal ? [`${EXAME_FISICO[k] ?? bonito(k)}: ${v.texto || "alterado"}`] : []));
  const obsFisico = typeof ef.observacoes === "string" ? ef.observacoes : "";
  const temFisico = Object.keys(ef).length > 0;
  const triagem = linhaTriagem(h.triagem);
  const exames = h.exames.filter((x) => x.exame !== "clinico");
  const med = h.medico ?? {};
  return (
    <article aria-label={`${h.tipo_nome} de ${dataBr(h.data)}`}>
      <div className="oce-secao-h">
        <span className="small"><b className="num">{dataBr(h.data)}</b> · {h.tipo_nome}</span>
        <span className="oce-chips">{h.conclusao ? <ConclusaoChip c={h.conclusao} /> : <Chip tone="brand">Em atendimento</Chip>}</span>
      </div>
      <dl>
        {triagem && <><dt>Triagem</dt><dd>{triagem}</dd></>}
        {h.triagem?.queixa && <><dt>Queixa na triagem</dt><dd>{h.triagem.queixa}</dd></>}
        {(h.triagem?.alergias || h.triagem?.medicamentos) && (
          <><dt>Alergias e remédios</dt><dd>{[h.triagem.alergias && `Alergias: ${h.triagem.alergias}`, h.triagem.medicamentos && `Remédios: ${h.triagem.medicamentos}`].filter(Boolean).join(". ")}</dd></>
        )}
        {(Object.keys(an.respostas ?? {}).length > 0 || textos.length > 0) && <><dt>Anamnese</dt><dd>{sim.length ? `Respondeu sim: ${sim.join("; ")}.` : "Nada a apontar nas perguntas."}</dd></>}
        {empregos.length > 0 && <><dt>Trabalhos anteriores</dt><dd>{empregos.join("; ")}</dd></>}
        {textos.map(([l, t]) => <Fragment key={l}><dt>{l}</dt><dd style={{ whiteSpace: "pre-line" }}>{t}</dd></Fragment>)}
        {temFisico && <><dt>Exame físico</dt><dd>{alterados.length ? `${alterados.join("; ").replace(/[.;\s]*$/, "")}.` : "Sem alterações."}{obsFisico ? ` ${obsFisico}` : ""}</dd></>}
        {exames.length > 0 && (
          <><dt>Exames complementares</dt><dd>
            <ul className="col" style={{ gap: 4, margin: 0, padding: 0, listStyle: "none" }}>
              {exames.map((x) => {
                const r = x.status === "realizado" && x.resultado ? RESULTADO[x.resultado] : undefined;
                return (
                  <li key={x.id}>
                    <span className="oce-chips">{x.nome}{r ? <Chip tone={r[1]}>{r[0]}</Chip> : <Chip tone="outline">{x.status === "dispensado" ? "Dispensado" : x.status === "pendente" ? "Pendente" : "Feito"}</Chip>}</span>
                    {x.laudo && <span className="oce-sub tiny muted" style={{ whiteSpace: "pre-line" }}>{x.laudo}</span>}
                  </li>
                );
              })}
            </ul>
          </dd></>
        )}
        {h.observacoes_aso && <><dt>Observações do ASO</dt><dd>{h.observacoes_aso}</dd></>}
        {med.nome && <><dt>Médico(a)</dt><dd>{med.nome}{med.crm ? `, CRM ${med.crm}${med.uf ? `/${med.uf}` : ""}` : ""}</dd></>}
      </dl>
    </article>
  );
}

function Clinico({ p }: { p: Prontuario }) {
  const hist = p.historico ?? [];
  return (
    <section className="card col" style={{ gap: 14 }} aria-labelledby="oce-clin-h">
      <div className="oce-secao-h">
        <div className="col">
          <h2 className="h3" id="oce-clin-h">Prontuário clínico</h2>
          <span className="small muted">Só o(a) médico(a) vê. Fica guardado por 20 anos depois do desligamento (NR-7).</span>
        </div>
      </div>
      <Periodicidade p={p} />
      {hist.length === 0 ? <p className="small muted">Nenhum exame clínico ainda.</p> : <div className="oce-hist">{hist.map((h) => <VisitaClinica key={h.id} h={h} />)}</div>}
    </section>
  );
}

/** The interval the physician set for this person (a chronic disease, a closer follow-up). */
function Periodicidade({ p }: { p: Prontuario }) {
  const act = useAction();
  const inicial = p.proximo_meses ? String(p.proximo_meses) : "";
  const [meses, setMeses] = useState(inicial);
  // what the due date counts today: the last ASO's own interval, when it set one, comes before this one
  const vale = p.situacao.itens.find((i) => i.exame === "clinico")?.meses;
  const n = meses.trim() ? Number(meses) : null;
  const erro = n !== null && !(Number.isInteger(n) && n >= 1 && n <= 60) ? "De 1 a 60 meses." : "";
  const salvar = async (valor: number | null) => {
    const r = await act(() => api.patch(`/oc/trabalhadores/${p.id}`, { proximo_meses: valor }), valor ? `Periódico a cada ${valor} meses para ${first(p.nome)}.` : "Volta a valer a periodicidade da função.");
    if (r && valor === null) setMeses("");
  };
  return (
    <form className="col" style={{ gap: 6 }} onSubmit={(ev) => { ev.preventDefault(); if (!erro && meses !== inicial) void salvar(n); }}>
      <div className="row wrap" style={{ gap: 10, alignItems: "flex-end" }}>
        <div style={{ width: 260, maxWidth: "100%" }}>
          <Field label="Periodicidade definida pelo médico (meses)">
            <input className="input num" type="number" min={1} max={60} value={meses} onChange={(ev) => setMeses(ev.target.value)} placeholder="A da função" />
          </Field>
        </div>
        <button type="submit" className="btn" disabled={!!erro || meses === inicial}>Salvar</button>
        {p.proximo_meses ? <button type="button" className="btn ghost" onClick={() => void salvar(null)}>Usar a da função</button> : null}
      </div>
      {erro && <span className="tiny oce-erro" role="alert">{erro}</span>}
      <span className="tiny muted">
        A empresa vê só a data do próximo exame, nunca o motivo.{vale ? ` Hoje o próximo exame clínico conta ${plural(vale, "mês", "meses")} a partir do último ASO.` : ""}
      </span>
    </form>
  );
}

/* ---------------------------------------------------------------- the windows */
function EditarCadastro({ p, onClose }: { p: Prontuario; onClose: () => void }) {
  const act = useAction();
  const fid = useId();
  const [ini] = useState(() => formTrabDe(p));
  const [f, setF] = useState(ini);
  const { data: est } = useData<Empresa>(`/oc/empresas/${p.empresa_id}`);
  const falta = faltaTrab(f);
  const salvar = async () => {
    if (falta) return;
    if (await act(() => api.patch(`/oc/trabalhadores/${p.id}`, corpoTrab(f)), "Cadastro atualizado.")) onClose();
  };
  const mudouFuncao = f.cargo_id !== ini.cargo_id;
  return (
    <Drawer title="Editar cadastro" sub={`${p.nome}, ${p.empresa}`} onClose={onClose} sujo={JSON.stringify(f) !== JSON.stringify(ini)}
      footer={<>
        <button type="button" className="btn ghost" onClick={onClose}>Cancelar</button>
        <button type="submit" form={fid} className="btn primary" disabled={!!falta}>Salvar</button>
      </>}>
      <form id={fid} className="form" onSubmit={(ev) => { ev.preventDefault(); void salvar(); }}>
        <CamposColaborador f={f} setF={setF} estrutura={est} />
        {mudouFuncao && <p className="note small">Mudou de função? Se os riscos mudam, o exame de mudança de riscos é feito antes da mudança (NR-7).</p>}
        {falta && f.nome && <p className="tiny muted" role="status">{falta}</p>}
      </form>
    </Drawer>
  );
}

function RegistrarAfastamento({ p, cat, onClose }: { p: Prontuario; cat: CatalogoOc | null; onClose: () => void }) {
  const act = useAction();
  const fid = useId();
  const [ini] = useState(() => ({ inicio: hoje(), fim: "", motivo: "doenca", observacao: "" }));
  const [f, setF] = useState(ini);
  const erro = !f.inicio ? "Diga quando o afastamento começou." : f.fim && f.fim < f.inicio ? "O fim não pode ser antes do início." : "";
  const salvar = async () => {
    if (erro) return;
    if (await act(() => api.post(`/oc/trabalhadores/${p.id}/afastamentos`, { inicio: f.inicio, fim: f.fim || null, motivo: f.motivo, observacao: f.observacao.trim() }), "Afastamento registrado.")) onClose();
  };
  return (
    <Drawer centro pequeno title="Registrar afastamento" sub={p.nome} onClose={onClose} sujo={JSON.stringify(f) !== JSON.stringify(ini)}
      footer={<>
        <button type="button" className="btn ghost" onClick={onClose}>Cancelar</button>
        <button type="submit" form={fid} className="btn primary" disabled={!!erro}>Registrar</button>
      </>}>
      <form id={fid} className="form" onSubmit={(ev) => { ev.preventDefault(); void salvar(); }}>
        <div className="two">
          <Field label="Início" obrigatorio><input className="input" type="date" value={f.inicio} onChange={(ev) => setF({ ...f, inicio: ev.target.value })} /></Field>
          <Field label="Fim" hint="Vazio enquanto não se sabe."><input className="input" type="date" value={f.fim} onChange={(ev) => setF({ ...f, fim: ev.target.value })} /></Field>
        </div>
        <Field label="Motivo">
          <select className="input" value={f.motivo} onChange={(ev) => setF({ ...f, motivo: ev.target.value })}>
            {Object.entries(cat?.motivos_afastamento ?? { doenca: "Doença" }).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </Field>
        <Field label="Observação" hint="Sem diagnóstico: o motivo basta."><input className="input" value={f.observacao} onChange={(ev) => setF({ ...f, observacao: ev.target.value })} maxLength={300} /></Field>
        <p className="tiny muted">Com 30 dias ou mais por doença ou acidente, a volta ao trabalho pede o exame de retorno antes (NR-7).</p>
        {erro && f.inicio && <p className="tiny oce-erro" role="alert">{erro}</p>}
      </form>
    </Drawer>
  );
}

function EncerrarAfastamento({ a, onClose }: { a: Afastamento; onClose: () => void }) {
  const act = useAction();
  const fid = useId();
  const [fim, setFim] = useState(hoje);
  const erro = !fim ? "Escolha o dia." : fim < a.inicio ? "O fim não pode ser antes do início." : "";
  const salvar = async () => {
    if (erro) return;
    if (await act(() => api.patch(`/oc/afastamentos/${a.id}`, { fim }), "Afastamento encerrado.")) onClose();
  };
  return (
    <Drawer centro pequeno title="Encerrar o afastamento" sub={`Desde ${dataBr(a.inicio)}`} onClose={onClose}
      footer={<>
        <button type="button" className="btn ghost" onClick={onClose}>Cancelar</button>
        <button type="submit" form={fid} className="btn primary" disabled={!!erro}>Encerrar</button>
      </>}>
      <form id={fid} className="form" onSubmit={(ev) => { ev.preventDefault(); void salvar(); }}>
        <Field label="Último dia do afastamento"><input className="input" type="date" value={fim} onChange={(ev) => setFim(ev.target.value)} autoFocus /></Field>
        {erro && <p className="tiny oce-erro" role="alert">{erro}</p>}
      </form>
    </Drawer>
  );
}

interface Demissional { dispensavel: boolean; limite: number; prazo: string; dias?: number; texto: string }

/** The company's notice of the dismissal: the Navid says whether the dismissal exam can be waived (NR-7, 7.5.11). */
function Desligamento({ p, marcar, onClose }: { p: Prontuario; marcar: boolean; onClose: () => void }) {
  const act = useAction();
  const fid = useId();
  const [data, setData] = useState(hoje);
  const [r, setR] = useState<Demissional | null>(null);
  const salvar = async () => {
    if (!data) return;
    const res = await act(() => api.post<Demissional>(`/oc/trabalhadores/${p.id}/desligar`, { data }), "Desligamento registrado.");
    if (res) setR(res);
  };
  return (
    <Drawer centro pequeno title={r ? "Desligamento registrado" : "Desligamento"} sub={p.nome} onClose={onClose}
      footer={r ? <>
        <button type="button" className="btn ghost" onClick={onClose}>Fechar</button>
        {!r.dispensavel && marcar && <a className="btn primary" href={`/atendimentos?novo=${p.id}`} onClick={onLink(`/atendimentos?novo=${p.id}`)}>Marcar o demissional</a>}
      </> : <>
        <button type="button" className="btn ghost" onClick={onClose}>Cancelar</button>
        <button type="submit" form={fid} className="btn primary" disabled={!data}>Registrar</button>
      </>}>
      {r ? (
        <div className="col" style={{ gap: 10 }}>
          <p className={`note ${r.dispensavel ? "brand" : ""} small`}>{r.texto}</p>
          {!r.dispensavel && <p className="small">Prazo para o exame demissional: <b className="num">{dataBr(r.prazo)}</b>.</p>}
        </div>
      ) : (
        <form id={fid} className="form" onSubmit={(ev) => { ev.preventDefault(); void salvar(); }}>
          <Field label="Último dia de trabalho" hint="O fim do contrato. O demissional é feito em até 10 dias depois dele.">
            <input className="input" type="date" value={data} onChange={(ev) => setData(ev.target.value)} autoFocus />
          </Field>
          <p className="tiny muted">Depois de registrar, o Navid diz se o exame demissional pode ser dispensado: último exame clínico há menos de 135 dias (graus de risco 1 e 2) ou de 90 dias (graus 3 e 4).</p>
        </form>
      )}
    </Drawer>
  );
}
