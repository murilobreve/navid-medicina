import { useEffect, useState } from "react";
import { ChevronRight, Plus, Search } from "lucide-react";
import { useAcesso, useApp } from "../App";
import { api } from "../lib/api";
import { ago, dmy, faixa, first, money, when } from "../lib/format";
import { navigate, onLink, useLocation } from "../lib/router";
import { Avatar, changed, Chip, Drawer, Field, Hint, Loading, PageHead, Spark, useAction, useConfirmar, useData, useToast, Vazio } from "../components/ui";
import { guardarRascunho, lerRascunho } from "../lib/rascunho";
import { Cena, Icone } from "../components/Desenhos";
import { useAbordagens } from "../components/Abordagens";
import { Celular, CONTATO_VAZIO, Cpf, digitos, DisponibilidadeCampo, emailOk, Formacao, hojeLocal, menorDeIdade, nascimentoErro, Pessoa, Emergencia, Endereco, FREQUENCIAS, ModalidadeCampo, Pagamento, pendencias, PreferenciaContato, resumoDisponibilidade, telefoneParaCampo, TipoPaciente, valorErro, type Contato, type Disponibilidade, type Modalidade } from "../components/CadastroCampos";
import { linkWhatsapp, numeroWhatsapp } from "../components/WhatsApp";
import type { Arquivado, Conferencia, PatientRow, Waiting } from "../lib/types";

type Aba = "ativo" | "espera" | "alta" | "todos" | "arquivados";
type Linha = PatientRow & { cpf?: string };  // the CPF comes for whoever sees the sign-up, for the search

/** Everyone in one place: in care, waiting for a slot (the agenda is full), discharged; and, for the psychologist only,
 *  the archived ones (excluded with a history the CFP asks to keep, app/exclusao.py). */
export default function Patients() {
  const loc = useLocation();
  const { ov } = useApp();
  const acesso = useAcesso();
  const veEspera = acesso.pode("espera");
  const pedida = loc.params.get("aba");
  const aba: Aba = (pedida === "espera" && veEspera) || (pedida === "arquivados" && acesso.master) || pedida === "alta" || pedida === "todos" ? pedida : "ativo";
  const { data } = useData<Linha[]>("/patients");
  const { data: fila0 } = useData<Waiting[]>(veEspera ? "/waitlist" : null);
  const { data: arq0 } = useData<Arquivado[]>(acesso.master ? "/patients/arquivados" : null);
  const arquivados = acesso.master ? arq0 : [];
  // a request from the page with a time chosen is answered in Agenda, Pedidos de horário, and shows only there (unless a
  // link here points to it: the offer of a freed time)
  const preW = Number(loc.params.get("w")) || null;
  const nosPedidos = (w: Waiting) => w.origem === "pagina" && !!w.horario && w.id !== preW;
  const fila = veEspera ? fila0?.filter((w) => !nosPedidos(w)) : [];
  const emPedidos = veEspera ? fila0?.filter(nosPedidos).length ?? 0 : 0;
  // ?novo=1: straight to the form (the home's first steps)
  const [novo, setNovo] = useState<null | "agora" | "espera">(() => (loc.params.get("novo") === "1" ? "agora" : null));
  const [editar, setEditar] = useState<Waiting | null>(null);
  const [q, setQ] = useState("");
  const cel = useTela("(max-width: 640px)");  // a phone: the search's hint in fewer words, whole in the field
  const carregou = !!data && !!fila && !!ov;
  // on a phone the tabs scroll sideways: the open one comes into view
  useEffect(() => { document.querySelector('.abas-pac .opt.on')?.scrollIntoView({ block: "nearest", inline: "center" }); }, [aba, carregou]);
  if (!data || !fila || !arquivados || !ov) return <Loading />;
  const ativos = data.filter((p) => p.status === "ativo").length;
  const altas = data.length - ativos;
  const abas = ([["ativo", "Em atendimento", "Atendimento", ativos], ["espera", "Em espera", "Espera", fila.length], ["alta", "Alta", "Alta", altas], ["todos", "Todos", "Todos", data.length],
    ["arquivados", "Arquivados", "Arquivados", arquivados.length]] as [Aba, string, string, number][])
    // the archive shows once there is someone in it
    .filter(([k]) => (k !== "espera" || veEspera) && (k !== "arquivados" || arquivados.length > 0 || aba === "arquivados"));
  const podeNovo = aba === "arquivados" ? false : aba === "espera" ? veEspera : acesso.pode("pacientes_editar");
  return (
    <>
      <PageHead title="Pacientes" sub={aba === "espera" ? "Quem quer começar e ainda não tem horário." : undefined} />
      <div className="toolbar-p">
        <div className="search"><Search size={15} /><input className="input" type="search" placeholder={aba === "espera" ? "Buscar na lista de espera" : cel ? (acesso.algumClinico ? "Nome, demanda, telefone ou CPF" : "Nome, telefone ou CPF")
          : acesso.algumClinico ? "Buscar por nome, demanda, telefone ou CPF" : "Buscar por nome, telefone ou CPF"} value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar" /></div>
        {podeNovo && <button type="button" className="btn primary" onClick={() => setNovo(aba === "espera" ? "espera" : "agora")}><Plus size={16} />{aba === "espera" ? "Pôr na lista de espera" : "Novo paciente"}</button>}
      </div>
      <section className="card">
        <div className="toggle-row abas-pac" role="tablist" aria-label="Pacientes" style={{ justifyContent: "flex-start", marginBottom: 6 }}>
          {abas.map(([k, l, curto, n]) => (
            <button key={k} type="button" role="tab" id={`pacs-aba-${k}`} aria-controls="pacs-painel" aria-selected={aba === k} className={`opt ${aba === k ? "on" : ""}`} onClick={() => navigate(`/pacientes${k === "ativo" ? "" : `?aba=${k}`}`, true)}>
              {curto === l ? l : <><span className="longo">{l}</span><span className="curto">{curto}</span></>}<span className="n">{n}</span></button>
          ))}
        </div>
        <div role="tabpanel" id="pacs-painel" aria-labelledby={`pacs-aba-${aba}`}>
          {aba === "espera" ? <WaitList data={fila} q={q} emPedidos={emPedidos} onNovo={() => setNovo("espera")} onEditar={setEditar} />
            : aba === "arquivados" ? <Arquivados data={arquivados} q={q} limpar={() => setQ("")} />
            : <PatientList data={data} st={aba} q={q} limpar={() => setQ("")} onNovo={() => setNovo("agora")} />}
        </div>
      </section>
      {aba === "espera" && <Jornada />}
      {novo && <NewPatient inicial={novo} pacientes={data} onClose={() => setNovo(null)} valor={ov.perfil.valor_sessao} dias={ov.perfil.horarios?.dias} />}
      {editar && <NewPatient inicial="espera" pacientes={data} editar={editar} onClose={() => setEditar(null)} valor={ov.perfil.valor_sessao} dias={ov.perfil.horarios?.dias} />}
    </>
  );
}

/** From the waiting list to the first session, in three pictures. */
function Jornada() {
  return (
    <section className="card">
      <h2 className="h3" style={{ marginBottom: 20 }}>Da espera ao primeiro encontro</h2>
      <div className="jornada-espera">
        <div><Cena nome="fila-entrada" /><b>1. O pedido chega</b><p>Você registra o interesse, com os dados de sempre e os horários que servem. Quem deixa o contato pela sua página também entra aqui; quem escolhe um horário vai para Agenda, Pedidos de horário.</p></div>
        <div><Cena nome="fila-vaga" /><b>2. Um horário fica livre</b><p>Quando alguém desmarca, o horário é oferecido para a primeira pessoa da lista.</p></div>
        <div><Cena nome="fila-inicio" /><b>3. O acompanhamento começa</b><p>Ao marcar a primeira sessão, a pessoa vira paciente com o cadastro já preenchido. Depois, é só enviar o convite para o app.</p></div>
      </div>
    </section>
  );
}

type Ordem = { col: "nome" | "proxima" | "quest" | "atraso" | "ultima"; asc: boolean };
const ORDEM_PADRAO: Ordem = { col: "nome", asc: true };
const COLUNAS: Ordem["col"][] = ["nome", "proxima", "quest", "atraso", "ultima"];
const lerOrdem = (): Ordem => { try { const o = JSON.parse(localStorage.getItem("navid:pacientes:ordem") ?? "null"); return o && COLUNAS.includes(o.col) ? { col: o.col, asc: !!o.asc } : ORDEM_PADRAO; } catch { return ORDEM_PADRAO; } };
const tela = (q: string) => !!window.matchMedia?.(q).matches;
/** tela(), kept up to date as the window changes size. */
function useTela(q: string) {
  const [sim, setSim] = useState(() => tela(q));
  useEffect(() => {
    const m = window.matchMedia?.(q);
    if (!m) return;
    const mudou = () => setSim(m.matches);
    m.addEventListener("change", mudou);
    return () => m.removeEventListener("change", mudou);
  }, [q]);
  return sim;
}

/** The archived records: read only, kept until the date the CFP's 5 years end (the last record plus 5 years). */
function Arquivados({ data, q, limpar }: { data: Arquivado[]; q: string; limpar: () => void }) {
  const act = useAction();
  const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const list = data.filter((a) => !q || norm(a.nome).includes(norm(q)));
  return (
    <div className="col" style={{ gap: 12 }}>
      <p className="small muted" style={{ margin: "6px 0 0" }}>Pacientes excluídos que têm registros de atendimento. O prontuário, os documentos e os pagamentos
        ficam guardados por pelo menos 5 anos, contados do último registro (Resolução CFP 01/2009 e 06/2019). Só você vê. Confirme as regras do seu CRP.</p>
      {list.length === 0 ? (
        <Vazio compacto cena="escuta" titulo={q ? "Ninguém com essa busca" : "Nenhum paciente arquivado"}
          acao={q ? <button type="button" className="btn sm" onClick={limpar}>Limpar a busca</button> : undefined} />
      ) : (
        <div className="table-scroll lista-arquivados">
          <table className="t">
            <thead><tr><th>Paciente</th><th className="col-data">Arquivado em</th><th className="col-data">Guardar até</th><th className="r"><span className="sr-only">Ações</span></th></tr></thead>
            <tbody>
              {list.map((a) => (
                <tr key={a.id}>
                  <td><div className="name-cell"><Avatar nome={a.nome} />
                    <div className="col" style={{ gap: 0, minWidth: 0 }}>
                      <a className="nm" href={`/pacientes/${a.id}`} onClick={onLink(`/pacientes/${a.id}`)}>{a.nome}</a>
                      {/* on a phone the dates go under the name */}
                      {a.guardar_ate && <span className="sub small muted">Guardar até {dmy(a.guardar_ate)}</span>}
                    </div></div></td>
                  <td className="num col-data" style={{ whiteSpace: "nowrap" }}>{dmy(a.arquivado_em)}</td>
                  <td className="num col-data" style={{ whiteSpace: "nowrap" }}>{a.guardar_ate ? dmy(a.guardar_ate) : ""}</td>
                  <td className="r"><button type="button" className="btn sm" onClick={() => act(() => api.post(`/patients/${a.id}/desarquivar`, {}), `${first(a.nome)} voltou para a lista de pacientes.`)}>Desarquivar</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function PatientList({ data, st, q, limpar, onNovo }: { data: Linha[]; st: Exclude<Aba, "espera" | "arquivados">; q: string; limpar: () => void; onNovo: () => void }) {
  const { ov } = useApp();
  const ab = useAbordagens();
  // a member of the team: the questionnaire column with some clinical access, the money with its switch
  const acesso = useAcesso();
  const colQuest = acesso.algumClinico, colAtraso = acesso.pode("financeiro_ver");
  const [salva, setOrdem] = useState<Ordem>(lerOrdem);
  // a column that is not on screen orders nothing (the last session below 1440 px, the phone's rows, a member's columns)
  const naTela = (c: Ordem["col"]) => c === "quest" ? colQuest && !tela("(max-width: 760px)") : c === "atraso" ? colAtraso && !tela("(max-width: 760px)")
    : c === "ultima" ? tela("(min-width: 1440px)") : true;
  const ordem = naTela(salva.col) ? salva : ORDEM_PADRAO;
  if (!ov) return <Loading />;
  const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  // the phone or the CPF of whoever called, typed any way ("11 9", "529.982")
  const qd = digitos(q);
  const acha = (p: Linha) => norm(p.nome + " " + p.demanda).includes(norm(q)) || (qd.length >= 3 && (digitos(p.telefone).includes(qd) || digitos(p.cpf ?? "").includes(qd)));
  // the server's order is the names (in care first); a column picked orders by it, the empty ones always last
  const chave = (p: Linha): string | number | null => ordem.col === "proxima" ? p.proxima : ordem.col === "ultima" ? p.ultima
    : ordem.col === "atraso" ? p.em_aberto || null : ordem.col === "quest" ? (p.pontos.length ? p.pontos[p.pontos.length - 1] : null) : null;
  const filtrada = data.filter((p) => (st === "todos" || p.status === st) && (!q || acha(p)));
  const list = ordem.col === "nome" ? (ordem.asc ? filtrada : [...filtrada].reverse())
    : [...filtrada].sort((a, b) => { const x = chave(a), y = chave(b); return x === y ? 0 : x === null ? 1 : y === null ? -1 : (x < y ? -1 : 1) * (ordem.asc ? 1 : -1); });
  const ordenar = (col: Ordem["col"]) => {
    const o = { col, asc: ordem.col === col ? !ordem.asc : col === "nome" || col === "proxima" };
    setOrdem(o);
    try { localStorage.setItem("navid:pacientes:ordem", JSON.stringify(o)); } catch { /* the order just isn't kept */ }
  };
  const th = (col: Ordem["col"], rotulo: string, className = "") => (
    <th className={className} aria-sort={ordem.col === col ? (ordem.asc ? "ascending" : "descending") : "none"}>
      <button type="button" className="th-ordem" onClick={() => ordenar(col)}>{rotulo}<span aria-hidden>{ordem.col === col ? (ordem.asc ? "↑" : "↓") : ""}</span></button>
    </th>
  );

  return (
    <>
        {data.length === 0 ? (
          <Vazio cena="escuta" titulo="Nenhum paciente ainda" acao={<button type="button" className="btn primary" onClick={onNovo}><Plus size={16} />Novo paciente</button>}>
            Cadastre o primeiro. Depois, convide para o app do paciente, onde ficam as sessões, o questionário inicial e o contrato.</Vazio>
        ) : list.length === 0 ? (
          <Vazio compacto cena={st === "alta" && !q ? "alta" : "escuta"} titulo={q ? "Ninguém com essa busca" : st === "alta" ? "Ninguém de alta" : "Ninguém em atendimento"}
            acao={q ? <button type="button" className="btn sm" onClick={limpar}>Limpar a busca</button> : undefined} />
        ) : (
          <div className="table-scroll lista-pac">
            <table className="t">
              <thead><tr>{th("nome", "Paciente", "col-nome")}{th("proxima", "Próxima sessão")}{colQuest && th("quest", "Questionário", "col-quest")}{colAtraso && th("atraso", "Em atraso", "r col-atraso")}{th("ultima", "Última", "col-ultima")}<th className="col-abrir"><span className="sr-only">Ficha</span></th></tr></thead>
              <tbody>
                {list.map((p) => (
                  <tr key={p.id} className="click" onClick={() => navigate(`/pacientes/${p.id}`)}>
                    <td className="col-nome">
                      <div className="name-cell">
                        <Avatar nome={p.nome} />
                        <div className="col" style={{ gap: 0, minWidth: 0 }}>
                          <span className="row" style={{ gap: "4px 6px", flexWrap: "wrap" }}>
                            <a className="nm" href={`/pacientes/${p.id}`} onClick={(e) => { e.stopPropagation(); onLink(`/pacientes/${p.id}`)(e); }}>{p.nome}</a>
                            {p.alerta === "risco" && <Chip tone="bad" dot>Atenção</Chip>}
                            {p.fora_trajetoria && <span className="row" style={{ gap: 2 }}><Chip tone="warn">Fora da trajetória</Chip><Hint text="Melhorando menos que o esperado. Veja a aba Medidas da ficha." /></span>}
                            {p.status === "alta" && <Chip tone="outline">Alta</Chip>}
                            {p.acesso === "ativo" && <Chip tone="ok">Com acesso</Chip>}
                            {p.acesso === "convidado" && <Chip tone="outline">Convidado</Chip>}
                            {p.acesso === "vencido" && <Chip tone="warn">Convite vencido</Chip>}
                            {p.registros_novos > 0 && <Chip tone="brand">{p.registros_novos === 1 ? "1 registro novo" : `${p.registros_novos} registros novos`}</Chip>}
                            {!!p.tarefas_pendentes && (
                              <a className="tq-sinal" href={`/pacientes/${p.id}?aba=tarefas`} onClick={(e) => { e.stopPropagation(); onLink(`/pacientes/${p.id}?aba=tarefas`)(e); }}>
                                <Chip tone={p.tarefas_atrasadas ? "warn" : "outline"}>{p.tarefas_atrasadas
                                  ? (p.tarefas_atrasadas === 1 ? "1 tarefa atrasada" : `${p.tarefas_atrasadas} tarefas atrasadas`)
                                  : (p.tarefas_pendentes === 1 ? "1 tarefa pendente" : `${p.tarefas_pendentes} tarefas pendentes`)}</Chip>
                              </a>
                            )}
                          </span>
                          <span className="sub ellipsis" style={{ maxWidth: 300 }}>{acesso.clinico(p.id)
                            ? <>{ab.varias && <b style={{ fontWeight: 500, marginRight: 8 }}>{ab.nome(p.abordagem)}</b>}{p.demanda || "Demanda a definir"}</>
                            : p.telefone}</span>
                        </div>
                      </div>
                    </td>
                    <td className="num col-proxima" style={{ whiteSpace: "nowrap" }}>{p.proxima ? when(p.proxima, ov.agora) : <span className="faint">Nada marcado</span>}</td>
                    {colQuest && <td className="col-quest">
                      {acesso.clinico(p.id) && <div className="row" style={{ gap: 8 }}>
                        {p.pontos.length === 0 && !ab.lista?.find((a) => a.chave === p.abordagem)?.recursos.questionarios ? <span className="tiny faint">não usa</span> : <Spark points={p.pontos} tipo={p.escala} />}
                        {/* the band in words stays in the tooltip and for screen readers: the line and the number fit beside the others */}
                        {p.pontos.length > 0 && <span className="small" style={{ whiteSpace: "nowrap" }} title={`${p.escala}, ${faixa(p.escala, p.pontos[p.pontos.length - 1])}`}>
                          <b className="num">{p.pontos[p.pontos.length - 1]}</b> <span className="muted">{p.escala}</span><span className="sr-only">, {faixa(p.escala, p.pontos[p.pontos.length - 1])}</span></span>}
                      </div>}
                    </td>}
                    {colAtraso && <td className="r num col-atraso">{p.em_aberto > 0 ? <span style={{ color: "var(--bad)", fontWeight: 600 }}>{money(p.em_aberto)}</span> : <span className="faint"><span aria-hidden>—</span><span className="sr-only">nada</span></span>}</td>}
                    <td className="small muted col-ultima" style={{ whiteSpace: "nowrap" }}>{p.ultima ? ago(p.ultima, ov.agora) : "ainda não veio"}</td>
                    <td className="r col-abrir"><a className="icon-btn" href={`/pacientes/${p.id}`} aria-label={`Abrir a ficha de ${p.nome}`} title="Abrir a ficha" onClick={(e) => { e.stopPropagation(); onLink(`/pacientes/${p.id}`)(e); }}><ChevronRight size={18} /></a></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
    </>
  );
}

const ETAPAS = ["Pessoa e contato", "Endereço e apoio", "Atendimento"];

/** Where a refusal from the server takes the sign-up back to: the step and the field it is about. */
function campoDoErro(msg: string): [number, string] {
  if (/emergência/i.test(msg)) return [1, "emergencia_telefone"];
  if (/CEP|Estado desconhecido/i.test(msg)) return [1, "cep"];
  if (/respons/i.test(msg)) return [0, "responsavel_cpf"];
  if (/CPF/.test(msg)) return [0, "cpf"];
  if (/e-mail/i.test(msg)) return [0, "email"];
  if (/nascimento/i.test(msg)) return [0, "nascimento"];
  if (/WhatsApp|celular/i.test(msg)) return [0, "telefone"];
  if (/nome/i.test(msg)) return [0, "nome"];
  return [2, /valor/i.test(msg) ? "valor" : ""];
}

/** A new patient who starts now, or who waits on the list because the agenda is full. The same sign-up either
 *  way, in three steps; the waiting one becomes a patient with it when a slot opens. `editar`: someone already on the
 *  list, whose data is corrected here. */
function NewPatient({ inicial, pacientes, onClose, valor, dias, editar }: { inicial: "agora" | "espera"; pacientes: Linha[]; onClose: () => void; valor: number; dias?: number[]; editar?: Waiting }) {
  const toast = useToast();
  const confirmar = useConfirmar();
  const ab = useAbordagens();
  const { ov, user } = useApp();
  const acesso = useAcesso();
  const modo = inicial;  // where it was opened from: Pacientes (a patient) or Em espera (the waiting list)
  const vazio = useState(() => ({ nome: "", telefone: "", cpf: "", email: "", nascimento: "", demanda: "", frequencia: "semanal", valor: String(valor), escala: "PHQ-9", abordagem: "", preferencia: "",
    modalidade: "" as Modalidade, disponibilidade: {} as Disponibilidade, responsavel_nome: "", responsavel_cpf: "", ...CONTATO_VAZIO }))[0];
  // someone on the list: the form starts from what was left when they joined it
  const doEditado = (w: Waiting): typeof vazio => {
    const d = w.dados ?? {};
    const out: Record<string, unknown> = { ...vazio };
    for (const k of Object.keys(vazio)) if (k !== "disponibilidade" && d[k] !== undefined && d[k] !== null) out[k] = String(d[k]);
    return { ...(out as typeof vazio), disponibilidade: (d.disponibilidade ?? {}) as Disponibilidade, convenio_id: d.convenio_id ? Number(d.convenio_id) : null,
      carteirinha: d.carteirinha ? String(d.carteirinha) : "", nome: w.nome, telefone: telefoneParaCampo(w.telefone), cpf: digitos(String(d.cpf ?? "")) };
  };
  // a sign-up left halfway (closed by mistake, or stopped in the middle) opens where it was, in this browser only
  const chave = editar ? "" : `paciente:${user?.slug}:${user?.id}:${modo}`;
  const [rasc, setRasc] = useState(() => (chave ? lerRascunho<{ f: typeof vazio; etapa: number }>(chave) : null));
  const [etapa, setEtapa] = useState(() => Math.min(rasc?.dados.etapa ?? 0, ETAPAS.length - 1));
  const [f, setF] = useState(() => (editar ? doEditado(editar) : rasc ? { ...vazio, ...rasc.dados.f } : vazio));
  const antes = useState(f)[0];
  const preenchido = JSON.stringify(f) !== JSON.stringify(editar ? antes : vazio);
  useEffect(() => { if (chave) guardarRascunho(chave, preenchido ? { f, etapa } : null); }, [chave, f, etapa, preenchido]);
  const zerar = () => { setF(vazio); setEtapa(0); setRasc(null); };
  const fechar = async () => {
    if (editar) {
      if (!preenchido || await confirmar({ titulo: "Descartar as alterações?", texto: "O que você mudou nos dados ainda não foi salvo.", confirmar: "Descartar", cancelar: "Continuar editando", perigo: true })) onClose();
      return;
    }
    if (preenchido) toast("O cadastro ficou guardado neste aparelho. Em Novo paciente, ele continua de onde parou.");
    onClose();
  };
  const setC = <K extends keyof Contato>(k: K, v: Contato[K]) => setF((x) => ({ ...x, [k]: v }));
  const cfg = ab.lista?.find((a) => a.chave === f.abordagem) ?? ab.lista?.[0];
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  const espera = modo === "espera";
  const hoje = ov?.agora.slice(0, 10) ?? hojeLocal();
  // each field says what is wrong with it once it was left (the date and the price as soon as they are typed)
  const [saiu, setSaiu] = useState<Record<string, boolean>>({});
  const sair = (k: string) => () => setSaiu((x) => ({ ...x, [k]: true }));
  const erroEmail = saiu.email && !emailOk(f.email) ? "Confira o e-mail: algo como nome@gmail.com." : "";
  const erroNasc = nascimentoErro(f.nascimento, hoje);
  const erroValor = valorErro(f.valor);
  // the CPF of someone already in a record, said as soon as it is typed (and not at the last step)
  const repetido = digitos(f.cpf).length === 11 ? pacientes.find((x) => x.cpf === digitos(f.cpf)) : undefined;
  const menor = menorDeIdade(f.nascimento, hoje);
  // what is missing so far: the first step checks the person, the second also the emergency contact, the last the
  // price. Required: the full name, the mobile and the CPF (the waiting list goes without the CPF); the rest can wait
  const exigir = { cpf: !espera };
  // a second record is blocked; on the waiting list (a former patient coming back, say) it is only said
  const faltaAte = (e: number) => pendencias({ ...f, emergencia_telefone: e >= 1 ? f.emergencia_telefone : "", valor: e >= 2 ? f.valor : undefined }, exigir)
    || (repetido && !espera ? `Esse CPF já está no cadastro de ${repetido.nome}.` : "");
  const falta = faltaAte(etapa);
  const ultima = etapa === ETAPAS.length - 1;
  const [salvando, setSalvando] = useState(false);
  const [foco, setFoco] = useState("");
  useEffect(() => {
    if (!foco) return;
    document.querySelector<HTMLElement>(`.drawer [name="${foco}"]`)?.focus();
    setFoco("");
  }, [foco, etapa]);
  // a refusal goes back to the step of the field it names, with the cursor in it
  const falhou = (e: unknown) => {
    const msg = (e as Error).message;
    toast(msg, true);
    const [passo, campo] = campoDoErro(msg);
    setEtapa(passo);
    setFoco(campo);
  };
  const save = async () => {
    if (faltaAte(ETAPAS.length - 1) || salvando) return;
    setSalvando(true);
    try {
      if (espera) {
        const { nome, telefone, preferencia: _p, ...resto } = f;
        const resumo = resumoDisponibilidade(f.disponibilidade).join(", ");
        const todos: Record<string, unknown> = { ...resto, valor: String(resto.valor).trim() };
        // a correction sends only what changed: a default never typed (today's price, the country) stays out of the entry
        const dados = editar ? Object.fromEntries(Object.entries(todos).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify((antes as Record<string, unknown>)[k]))) : todos;
        // a request from the page keeps what the person wrote about the times, unless the grid says it now
        const corpo = { nome, telefone, preferencia: resumo || (editar?.preferencia ?? ""), dados };
        if (editar) await api.patch(`/waitlist/${editar.id}`, corpo);
        else await api.post("/waitlist", corpo);
        toast(editar ? `Dados de ${nome.trim()} salvos.` : `${nome} está na lista de espera.`);
        changed();
        if (chave) guardarRascunho(chave, null);
        onClose();
        if (!editar) navigate("/pacientes?aba=espera", true);
        return;
      }
      const { preferencia: _p, ...dados } = f;
      const r = await api.post<{ id: number }>("/patients", { ...dados, valor: String(f.valor).trim() });
      toast(`Cadastro de ${f.nome.trim()} feito.`);
      changed();
      // the patient's page opens with the welcome message ready for the psychologist's own WhatsApp
      guardarRascunho(chave, null); onClose(); navigate(`/pacientes/${r.id}?whatsapp=boas-vindas`);
    } catch (e) {
      falhou(e);
    } finally {
      setSalvando(false);
    }
  };
  const etapas = (
    <ol className="etapas" aria-label="Etapas do cadastro">
      {ETAPAS.map((t, i) => (
        <li key={t} className={i === etapa ? "on" : i < etapa ? "feita" : ""} aria-current={i === etapa ? "step" : undefined}>
          <button type="button" className="linkbtn mudo" style={{ display: "inline-flex", gap: 6, alignItems: "center", color: "inherit", fontWeight: "inherit" }}
            disabled={i > etapa && !!faltaAte(i - 1)} onClick={() => setEtapa(i)}><span className="n">{i + 1}</span>{t}</button>
        </li>
      ))}
    </ol>
  );
  return (
    <Drawer centro title={editar ? `Dados de ${editar.nome}` : espera ? "Pôr na lista de espera" : "Novo paciente"} sub={etapas} onClose={fechar}
      footer={<>
        {etapa === 0 ? <button type="button" className="btn" onClick={fechar}>Cancelar</button> : <button type="button" className="btn" onClick={() => setEtapa(etapa - 1)}>Voltar</button>}
        <div className="row" style={{ gap: 10 }}>
          {falta && <span className="small muted">{falta}</span>}
          {ultima
            ? <button type="button" className="btn primary" disabled={!!falta || salvando} onClick={save}>{editar ? "Salvar alterações" : espera ? "Pôr na lista de espera" : "Cadastrar paciente"}</button>
            : <>
              {/* the next steps are all optional: whoever has only the essentials saves now and completes them later */}
              {!editar && !espera && !faltaAte(ETAPAS.length - 1) && <button type="button" className="btn" disabled={salvando} onClick={save}>Cadastrar agora</button>}
              <button type="button" className="btn primary" disabled={!!falta} onClick={() => setEtapa(etapa + 1)}>Continuar</button>
            </>}
        </div>
      </>}>
      {rasc && (
        <p className="note small row wrap" role="status" style={{ gap: 8, margin: "0 0 12px" }}>
          <span className="grow">Continuando o cadastro que ficou pela metade, guardado em {new Date(rasc.em).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}.</span>
          <button type="button" className="btn sm ghost" onClick={zerar}>Começar do zero</button>
        </p>
      )}
      <div className="form" key={etapa}>
        {etapa === 0 && <>
          <p className="etapa-t">Comece pelo essencial</p>
          <Field label="Nome completo" obrigatorio><input className="input" name="nome" value={f.nome} onChange={set("nome")} autoFocus aria-required /></Field>
          <div className="tres">
            <Celular label="Celular (WhatsApp)" name="telefone" marcar value={f.telefone} onChange={(v) => setF((x) => ({ ...x, telefone: v }))} />
            <Cpf name="cpf" value={f.cpf} obrigatorio={!espera} leve={espera} onChange={(v) => setF((x) => ({ ...x, cpf: v }))}
              aviso={repetido && <>Já está no cadastro de {repetido.nome}. <a href={`/pacientes/${repetido.id}`} onClick={(e) => { onClose(); onLink(`/pacientes/${repetido.id}`)(e); }}>Abrir a ficha</a></>} />
            <Field label="E-mail" hint={erroEmail || undefined}><input className={`input ${erroEmail ? "erro" : ""}`} name="email" type="email" value={f.email} onChange={set("email")} onBlur={sair("email")} aria-invalid={!!erroEmail} /></Field>
          </div>
          <div className="tres">
            <Pessoa f={f} set={setC} />
            <Field label="Nascimento" hint={erroNasc || undefined}><input className={`input ${erroNasc ? "erro" : ""}`} name="nascimento" type="date" min="1900-01-01" max={hoje} value={f.nascimento} onChange={set("nascimento")} aria-invalid={!!erroNasc} /></Field>
          </div>
          {/* a minor: the guardian accepts the contract and appears in the documents */}
          {(menor || f.responsavel_nome || f.responsavel_cpf) && (
            <div className="two">
              <Field label="Responsável legal" hint={menor ? "Menor de idade: é quem aceita o contrato e aparece nos documentos." : undefined}>
                <input className="input" name="responsavel_nome" value={f.responsavel_nome} onChange={set("responsavel_nome")} /></Field>
              <Cpf label="CPF do responsável" name="responsavel_cpf" value={f.responsavel_cpf} onChange={(v) => setF((x) => ({ ...x, responsavel_cpf: v }))} />
            </div>
          )}
          <Formacao f={f} set={setC} />
          <PreferenciaContato f={f} set={setC} />
          <p className="small muted legenda-obrig"><i className="obrig" aria-hidden>*</i> Obrigatório. O resto é opcional: dá para avançar sem preencher e completar depois, no cadastro do paciente.</p>
        </>}
        {etapa === 1 && <>
          <p className="etapa-t">Onde mora e a quem chamar</p>
          <Endereco f={f} set={setC} />
          <Emergencia f={f} set={setC} />
          <p className="small muted legenda-obrig">Nada aqui é obrigatório: dá para avançar sem preencher.</p>
        </>}
        {etapa === 2 && <>
          <p className="etapa-t">Como vai ser o atendimento</p>
          {(acesso.clinico() || espera) && <Field label="Demanda inicial"><textarea className="input" rows={2} value={f.demanda} onChange={set("demanda")} autoFocus /></Field>}
          <TipoPaciente f={f} set={setC} />
          <ModalidadeCampo value={f.modalidade} onChange={(v) => setF((x) => ({ ...x, modalidade: v }))} />
          <DisponibilidadeCampo value={f.disponibilidade} dias={dias} onChange={(v) => setF((x) => ({ ...x, disponibilidade: v }))} />
          <Pagamento f={f} set={setC}
            frequencia={<Field label="Frequência"><select className="input" value={f.frequencia} onChange={set("frequencia")}>{FREQUENCIAS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>}
            valor={<Field label="Valor por sessão (R$)" hint={erroValor || undefined}><input className={`input ${erroValor ? "erro" : ""}`} name="valor" inputMode="decimal" value={f.valor} onChange={set("valor")} aria-invalid={!!erroValor} /></Field>} />
          {ab.varias && (
            <Field label="Abordagem" hint={cfg?.resumo}>
              <select className="input" value={f.abordagem || cfg?.chave} onChange={set("abordagem")}>
                {ab.lista!.map((a) => <option key={a.chave} value={a.chave}>{a.nome}</option>)}
              </select>
            </Field>
          )}
          <p className="small muted legenda-obrig">Nada aqui é obrigatório: dá para {editar ? "salvar" : espera ? "pôr na lista" : "cadastrar"} sem preencher.</p>
        </>}
      </div>
    </Drawer>
  );
}

function WaitList({ data: todos, q, emPedidos, onNovo, onEditar }: { data: Waiting[]; q: string; emPedidos: number; onNovo: () => void; onEditar: (w: Waiting) => void }) {
  const loc = useLocation();
  const { ov } = useApp();
  const act = useAction();
  const confirmar = useConfirmar();
  const preW = Number(loc.params.get("w")) || null;
  const preH = loc.params.get("h") ?? "";
  const [open, setOpen] = useState<number | null>(preW);
  const [dia, setDia] = useState(preH.slice(0, 10));
  const [hora, setHora] = useState(preH.slice(11, 16));
  const [conf, setConf] = useState<Conferencia["datas"][number] | null>(null);
  const [forcar, setForcar] = useState(false);
  // only for the open date form (a patient's request has none) and for whoever may book: the check is the agenda's
  const acessoEspera = useAcesso();
  const conferir = acessoEspera.pode("agenda_editar") && todos.some((w) => w.id === open && w.tipo !== "recorrente");
  // after booking or signing someone up: their record, for whoever may open it (a member who only handles the list stays here)
  const irPara = (pid: number) => { if (acessoEspera.pode("pacientes_ver")) navigate(`/pacientes/${pid}`); };
  useEffect(() => {
    setConf(null);
    setForcar(false);
    if (!conferir || open === null || !dia || !hora) return;
    let vivo = true;
    const t = window.setTimeout(() => {
      api.post<Conferencia>("/agenda/conferir", { inicio: `${dia}T${hora}`, waitlist_id: open }).then((c) => { if (vivo) setConf(c.datas[0] ?? null); }, () => {});
    }, 250);
    return () => { vivo = false; window.clearTimeout(t); };
  }, [conferir, open, dia, hora]);
  if (!ov) return <Loading />;
  const passou = !!dia && !!hora && `${dia}T${hora}` < ov.agora;
  const brando = !!conf && !conf.firme && !!conf.tipo;
  const norm = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const data = todos.filter((w) => !q || norm(w.nome + " " + (w.preferencia || "")).includes(norm(q)));
  // what someone left on the list goes with them: asked first, in the app's own window
  const tirar = async (w: Waiting) => {
    if (await confirmar({ titulo: `Tirar ${first(w.nome)} da lista de espera?`, texto: "Saem junto o contato, a demanda e os horários que a pessoa deixou. Não dá para desfazer.",
      confirmar: "Tirar da lista", cancelar: "Manter na lista", perigo: true })) act(() => api.del(`/waitlist/${w.id}`), `${w.nome} saiu da lista.`);
  };

  return (
    <>
          {(todos.length > 0 || emPedidos > 0) && (
            <p className="small muted" style={{ margin: "8px 0 0" }}>{todos.length === 1 ? "1 pessoa, por ordem de chegada. " : todos.length > 1 ? `${todos.length} pessoas, por ordem de chegada. ` : ""}
              {emPedidos > 0 && <>{emPedidos === 1 ? "1 pedido com horário escolhido está" : `${emPedidos} pedidos com horário escolhido estão`} em <a href="/agenda?aba=pedidos" onClick={onLink("/agenda?aba=pedidos")}>Agenda, Pedidos de horário</a>.</>}</p>
          )}
          {todos.length === 0 ? (
            <Vazio cena="em-espera" titulo="Ninguém esperando" acao={<button type="button" className="btn primary" onClick={onNovo}><Plus size={16} />Pôr na lista de espera</button>}>
              Quando a agenda estiver cheia, cadastre aqui quem quer começar.</Vazio>
          ) : data.length === 0 ? (
            <Vazio compacto cena="em-espera" titulo="Ninguém com essa busca" />
          ) : (
            <ol className="prio-list">
              {data.map((w, i) => {
                const pediu = w.horario && w.horario > ov.agora ? w.horario : null;
                const pagina = w.origem === "pagina";
                // someone who wrote through the page gets an answer; someone put on the list by hand, a first word
                const texto = `Oi, ${first(w.nome)}. Aqui é ${ov.perfil.nome}, ${pagina ? "recebi o seu contato pela minha página." : "sobre o atendimento que você procurou."}`
                  + (pediu ? ` O horário de ${when(pediu, ov.agora)} está reservado para você. Posso confirmar?` : "");
                return (
                <li key={w.id} style={{ flexWrap: "wrap" }}>
                  <span className="avatar">{i + 1}</span>
                  <div className="col grow" style={{ gap: 2 }}>
                    <span className="row wrap" style={{ gap: 8 }}><b>{w.nome}</b>{pagina && <Chip tone="brand">Pela sua página</Chip>}
                      {pagina && (w.tipo || w.frequencia) && <a className="chip outline" href={`/agenda?aba=pedidos&p=${w.id}`} onClick={onLink(`/agenda?aba=pedidos&p=${w.id}`)}>
                        {w.tipo === "recorrente" ? (w.frequencia === "unica" ? "Paciente: sessão extra" : "Paciente: novo horário fixo") : ({ semanal: "Quer horário fixo toda semana", quinzenal: "Quer a cada 15 dias", unica: "Só a primeira sessão" } as Record<string, string>)[w.frequencia ?? ""] ?? "Ver o pedido"}</a>}
                      {pediu && <Chip tone="ok">Pediu {when(pediu, ov.agora)}</Chip>}
                      {w.horario && !pediu && <Chip tone="outline">O horário pedido já passou</Chip>}
                      {w.contatado_em && <Chip tone="outline">Contato feito {ago(w.contatado_em, ov.agora)}</Chip>}</span>
                    <span className="small muted">{w.preferencia || (w.horario ? "Escolheu o horário na sua página" : "Sem preferência de horário")}{w.telefone ? `, ${w.telefone}` : ""}. Na lista {ago(w.criado_em, ov.agora)}.</span>
                    {!!w.dados?.demanda && <span className="small">Demanda: {String(w.dados.demanda)}</span>}
                    {resumoDisponibilidade(w.dados?.disponibilidade as unknown as Disponibilidade).length > 0 && (
                      <span className="row wrap" style={{ gap: 4 }}>{resumoDisponibilidade(w.dados?.disponibilidade as unknown as Disponibilidade).map((r) => <span key={r} className="chip brand">{r}</span>)}
                        {!!w.dados?.modalidade && <span className="chip outline">{({ online: "Online", presencial: "Presencial", tanto_faz: "Online ou presencial" } as Record<string, string>)[String(w.dados.modalidade)]}</span>}</span>
                    )}
                    {w.mensagem && <span className="small" style={{ whiteSpace: "pre-wrap" }}>"{w.mensagem}"</span>}
                  </div>
                  <div className="prio-act espera-act">
                    {numeroWhatsapp(w.telefone) && <a className="btn sm" href={linkWhatsapp(w.telefone, texto)} target="_blank" rel="noopener noreferrer"
                      onClick={() => { if (!w.contatado_em) api.post(`/waitlist/${w.id}/contatado`).then(changed, () => {}); }}><Icone nome="contato-whatsapp" size={15} />{pagina ? "Responder no WhatsApp" : "Conversar no WhatsApp"}</a>}
                    {w.tipo === "recorrente" ? (
                      // already in care: never a second record; the request is answered (and the patient confirmed) in Pedidos de horário
                      <a className="btn sm primary" href={`/agenda?aba=pedidos&p=${w.id}`} onClick={onLink(`/agenda?aba=pedidos&p=${w.id}`)}>Responder em Pedidos de horário</a>
                    ) : <>
                      {pediu && <button type="button" className="btn sm primary" onClick={async () => { const r = await act(() => api.post<{ patient_id: number }>(`/waitlist/${w.id}/agendar`, {}), `Primeira sessão de ${first(w.nome)} marcada ${when(pediu, ov.agora)}; o cadastro foi criado.`); if (r) irPara(r.patient_id); }}>Confirmar o horário</button>}
                      <button type="button" className="btn sm" onClick={() => setOpen(open === w.id ? null : w.id)}>{pediu ? "Outro horário" : "Marcar horário"}</button>
                      <button type="button" className="btn sm" onClick={async () => { const r = await act(() => api.post<{ patient_id: number }>(`/waitlist/${w.id}/cadastrar`, {}), `${w.nome} agora está em atendimento.`); if (r) irPara(r.patient_id); }}>Começar sem horário</button>
                      <button type="button" className="btn sm ghost" onClick={() => onEditar(w)}>Editar</button>
                    </>}
                    <button type="button" className="btn sm ghost tirar" onClick={() => tirar(w)}>Tirar da lista</button>
                  </div>
                  {open === w.id && w.tipo !== "recorrente" && (
                    <div className="card col" style={{ width: "100%", gap: 10, marginTop: 6 }}>
                      <div className="form"><div className="two">
                        <Field label="Dia"><input className="input" type="date" value={dia} onChange={(e) => setDia(e.target.value)} /></Field>
                        <Field label="Horário"><input className="input" type="time" step={900} value={hora} onChange={(e) => setHora(e.target.value)} /></Field>
                      </div></div>
                      <div aria-live="polite" className="col" style={{ gap: 6 }}>
                        {passou ? <p className="note small espera-ruim" role="alert" style={{ margin: 0 }}>Esse horário já passou. Escolha um dia e um horário a partir de agora.</p>
                          : conf?.firme ? <p className="note small espera-ruim" role="alert" style={{ margin: 0 }}>Esse horário já está ocupado: {conf.motivo}. Escolha outro.</p>
                          : brando && (
                            <label className="note small row" style={{ gap: 10, alignItems: "flex-start", margin: 0 }}>
                              <input type="checkbox" checked={forcar} onChange={(e) => setForcar(e.target.checked)} style={{ marginTop: 2 }} />
                              <span>Nesse horário: {conf.motivo}. <b>Marcar mesmo assim</b>.</span>
                            </label>
                          )}
                      </div>
                      <div className="row wrap">
                        <button type="button" className="btn primary sm" disabled={!dia || !hora || passou || !!conf?.firme || (brando && !forcar)}
                          onClick={async () => { const r = await act(() => api.post<{ patient_id: number }>(`/waitlist/${w.id}/agendar`, { inicio: `${dia}T${hora}`, forcar }), `Primeira sessão de ${first(w.nome)} marcada; o cadastro foi criado.`); if (r) irPara(r.patient_id); }}>
                          Cadastrar e marcar a primeira sessão</button>
                        <span className="tiny muted">A pessoa vira paciente; depois, envie o convite para o app.</span>
                      </div>
                    </div>
                  )}
                </li>
                );
              })}
            </ol>
          )}
    </>
  );
}
