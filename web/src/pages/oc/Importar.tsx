import { useState } from "react";
import { Building2, ClipboardPaste, Download, FileSpreadsheet, Users } from "lucide-react";
import { useAcesso } from "../../App";
import { api } from "../../lib/api";
import { plural } from "../../lib/format";
import { onLink, useLocation } from "../../lib/router";
import { Chip, Field, PageHead, Vazio, useAction, useConfirmar, useData, useToast } from "../../components/ui";
import { EmpresaSelect } from "../../components/Ocupacional";
import { EnviarArquivo } from "../../components/EnviarArquivo";
import { dataBr, lerArquivo, mascaraCpf, type EmpresasLista } from "../../lib/oc";
import "./empresas.css";

/** Importar dados: the workers of a company from a spreadsheet (Excel, CSV or lines pasted from Excel), checked line by
 *  line before anything is saved, and the client companies from a spreadsheet of their own. */

interface LinhaPrevia { n: number; dados: Record<string, string>; erros: string[]; avisos: string[]; acao: "novo" | "atualizar"; trabalhador_id: number | null }
interface Previa {
  colunas: string[]; mapa: Record<string, number>; campos: Record<string, string>; linhas: LinhaPrevia[]; avisos: string[];
  resumo: { total: number; novos: number; atualizar: number; com_erro: number };
}
interface Falha { linha: number; nome: string; erro: string }
interface Resultado { criados: number; atualizados: number; falhas: Falha[] }
interface ResultadoEmpresas { criadas: number; existentes: number; falhas: Falha[]; confirmado: boolean }
type Arquivo = { nome: string; dados: string };
type Fonte = { arquivo: Arquivo } | { texto: string };

const ACEITA = ".xlsx,.xlsm,.ods,.csv,.tsv,.txt";
const LIMITE_MB = 10;
const PASSO = 100;

export default function Importar() {
  const editar = useAcesso().pode("empresas_editar");
  return (
    <>
      <PageHead title="Importar dados" sub="Traga os colaboradores (e as empresas) de uma planilha do Excel, de um CSV ou colando as linhas." />
      {editar ? <><ImportarColaboradores /><ImportarEmpresas /></> : (
        <div className="card">
          <Vazio cena="importar" titulo="Importar fica com quem cadastra empresas">
            Seu acesso não inclui cadastrar empresas e colaboradores. Se precisar, peça ao(à) responsável pela clínica.
          </Vazio>
        </div>
      )}
    </>
  );
}

/** A file chosen by the person, read as the API takes it; null (with the reason told) when it can't be. */
function useLerArquivo() {
  const toast = useToast();
  return async (fs: File[]): Promise<Arquivo | null> => {
    const f = fs[0];
    if (!f) return null;
    if (f.size > LIMITE_MB * 1024 * 1024) { toast(`A planilha passou de ${LIMITE_MB} MB. Divida em partes menores.`, true); return null; }
    try { return await lerArquivo(f); } catch (e) { toast((e as Error).message, true); return null; }
  };
}

/** The model spreadsheets: the column titles the import reads at once (app/ocupacional.py SINONIMOS and
 *  importar_empresas, by their main names) and two made-up lines to show the format. A CSV with ";" and a BOM, so Excel
 *  in Portuguese opens it in columns and with the accents right. */
const MODELO_COLABORADORES = [
  ["Nome", "CPF", "Nascimento", "Sexo", "Admissão", "Matrícula", "Setor", "Função", "Unidade", "Celular", "E-mail", "Desligamento"],
  ["Maria Exemplo da Silva", "123.456.780-62", "12/03/1990", "F", "01/02/2024", "1023", "Produção", "Operadora de máquinas", "Matriz", "(19) 98888-7777", "maria.exemplo@empresa.com.br", ""],
  ["João Exemplo Souza", "987.654.320-29", "25/08/1985", "M", "15/07/2022", "1024", "Manutenção", "Eletricista de manutenção", "Matriz", "(19) 97777-6666", "", ""],
];
const MODELO_EMPRESAS = [
  ["Razão social", "Nome fantasia", "CNPJ", "CNAE", "Grau de risco", "Cidade", "UF", "Telefone", "E-mail", "Contato", "Celular", "E-mail do contato"],
  ["Exemplo Metalúrgica Ltda", "Exemplo Metal", "58.391.742/0001-75", "2511-0/00", "3", "Campinas", "SP", "(19) 3333-4444", "contato@exemplometal.com.br", "Ana Exemplo", "(19) 98888-1111", "ana@exemplometal.com.br"],
  ["Exemplo Comércio de Alimentos Ltda", "Mercado Exemplo", "44.555.666/0001-81", "4711-3/02", "2", "Sumaré", "SP", "(19) 3555-6666", "", "Carlos Exemplo", "(19) 97777-2222", ""],
];

function baixarModelo(linhas: string[][], nome: string) {
  const celula = (v: string) => (/[";\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const csv = "\uFEFF" + linhas.map((l) => l.map(celula).join(";")).join("\r\n") + "\r\n";
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = nome;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function BaixarModelo({ linhas, nome }: { linhas: string[][]; nome: string }) {
  return (
    <button type="button" className="btn ghost" onClick={() => baixarModelo(linhas, nome)}>
      <Download size={15} aria-hidden />Baixar planilha modelo
    </button>
  );
}

/** A date the server read ("2026-03-01" as 01/03/2026), or the text as it came when it could not. */
const dataOuTexto = (v?: string) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? dataBr(v) : v ?? "");

/* ---------------------------------------------------------------- workers */
function ImportarColaboradores() {
  const loc = useLocation();
  const act = useAction();
  const confirmar = useConfirmar();
  const lerArq = useLerArquivo();
  const { data: lista } = useData<EmpresasLista>("/oc/empresas");
  const [empresa, setEmpresa] = useState(() => (/^\d+$/.test(loc.params.get("empresa") ?? "") ? loc.params.get("empresa")! : ""));
  const [modo, setModo] = useState<"arquivo" | "colar">("arquivo");
  const [arquivo, setArquivo] = useState<Arquivo | null>(null);
  const [texto, setTexto] = useState("");
  const [previa, setPrevia] = useState<Previa | null>(null);
  const [fonte, setFonte] = useState<Fonte | null>(null);   // what the preview on the screen was read from
  const [resultado, setResultado] = useState<Resultado | null>(null);
  const [lendo, setLendo] = useState(false);
  const [erro, setErro] = useState("");
  const [soErros, setSoErros] = useState(false);
  const [limite, setLimite] = useState(PASSO);
  const nomeEmpresa = lista?.empresas.find((e) => String(e.id) === empresa)?.nome ?? "a empresa";
  const fonteAgora: Fonte | null = modo === "arquivo" ? (arquivo ? { arquivo } : null) : texto.trim() ? { texto } : null;

  const ler = async (f: Fonte, mapa?: Record<string, number>) => {
    setLendo(true);
    setErro("");
    try {
      const r = await api.post<Previa>("/oc/importar/previa", { empresa_id: Number(empresa), ...f, ...(mapa ? { mapa } : {}) });
      setPrevia(r);
      setFonte(f);
      setResultado(null);
      setLimite(PASSO);
    } catch (e) {
      setErro((e as Error).message);
    } finally {
      setLendo(false);
    }
  };
  const mudarMapa = (campo: string, coluna: number) => {
    if (!previa || !fonte) return;
    const mapa: Record<string, number> = {};
    // one column fills one field: the one chosen here leaves the field it was in
    for (const [k, v] of Object.entries(previa.mapa)) if (k !== campo && v !== coluna) mapa[k] = v;
    if (coluna >= 0) mapa[campo] = coluna;
    void ler(fonte, mapa);
  };
  const recomecar = () => { setPrevia(null); setFonte(null); setResultado(null); setArquivo(null); setTexto(""); setErro(""); };
  const trocarEmpresa = (v: string) => { setEmpresa(v); setPrevia(null); setResultado(null); };
  const importar = async () => {
    if (!previa) return;
    const boas = previa.linhas.filter((l) => !l.erros.length);
    if (!boas.length) return;
    const { novos, atualizar, com_erro } = previa.resumo;
    if (!(await confirmar({
      titulo: `Importar ${plural(boas.length, "colaborador", "colaboradores")} para ${nomeEmpresa}?`,
      texto: [novos ? plural(novos, "cadastro novo", "cadastros novos") : "", atualizar ? plural(atualizar, "cadastro atualizado", "cadastros atualizados") : ""].filter(Boolean).join(" e ")
        + `.${com_erro ? ` ${plural(com_erro, "linha com erro fica", "linhas com erro ficam")} de fora.` : ""} Os setores e as funções que ainda não existem são criados.`,
      confirmar: "Importar",
    }))) return;
    const r = await act(() => api.post<Resultado>("/oc/importar/confirmar", { empresa_id: Number(empresa), linhas: boas }),
      "Importação concluída.");
    if (r) { setResultado(r); setPrevia(null); setFonte(null); setArquivo(null); setTexto(""); }
  };

  const linhas = previa ? (soErros ? previa.linhas.filter((l) => l.erros.length) : previa.linhas) : [];
  const usadas = previa ? new Set(Object.values(previa.mapa)) : new Set<number>();
  const prontas = previa ? previa.resumo.novos + previa.resumo.atualizar : 0;

  return (
    <section className="card col" style={{ gap: 16 }} aria-labelledby="oce-imp-trab">
      <div className="oce-secao-h">
        <div className="col">
          <h2 className="h3" id="oce-imp-trab"><Users size={18} aria-hidden style={{ verticalAlign: "-3px", marginRight: 6 }} />Colaboradores de uma empresa</h2>
          <span className="small muted">Nada é gravado antes de você conferir: o Navid lê cada linha, mostra o que entra, o que atualiza um cadastro (mesmo CPF ou matrícula) e o que tem erro.</span>
        </div>
      </div>

      {resultado ? (
        <div className="col" style={{ gap: 12 }} role="status">
          <p className="note brand">
            Pronto: {plural(resultado.criados, "colaborador novo", "colaboradores novos")} e {plural(resultado.atualizados, "cadastro atualizado", "cadastros atualizados")} em {nomeEmpresa}.
          </p>
          <Falhas falhas={resultado.falhas} titulo="Não entraram" />
          <div className="oce-acoes">
            <a className="btn primary" href={`/empresas/${empresa}`} onClick={onLink(`/empresas/${empresa}`)}>Ver os colaboradores de {nomeEmpresa}</a>
            <button type="button" className="btn" onClick={recomecar}>Importar outra planilha</button>
          </div>
        </div>
      ) : (
        <>
          <div className="grid g2" style={{ alignItems: "start" }}>
            <div className="form">
              <Field label="Empresa" obrigatorio><EmpresaSelect value={empresa} onChange={trocarEmpresa} /></Field>
              <div className="col" style={{ gap: 8 }}>
                <div className="toggle-row" role="radiogroup" aria-label="De onde vêm os dados">
                  {([["arquivo", "Escolher um arquivo"], ["colar", "Colar do Excel"]] as const).map(([k, l]) => (
                    <button key={k} type="button" role="radio" aria-checked={modo === k} className={`opt ${modo === k ? "on" : ""}`} onClick={() => setModo(k)}>{l}</button>
                  ))}
                </div>
                {modo === "arquivo" ? (
                  <div className="row wrap" style={{ gap: 10 }}>
                    <EnviarArquivo accept={ACEITA} rotulo={arquivo ? "Trocar a planilha" : "Escolher a planilha"} icone={<FileSpreadsheet size={15} aria-hidden />}
                      classe="btn" aoEscolher={async (fs) => { const a = await lerArq(fs); if (a) { setArquivo(a); setPrevia(null); } }} />
                    <BaixarModelo linhas={MODELO_COLABORADORES} nome="modelo-colaboradores.csv" />
                    <span className="small muted ellipsis">{arquivo ? arquivo.nome : "Excel (.xlsx), planilha do LibreOffice (.ods) ou CSV."}</span>
                  </div>
                ) : (
                  <Field label="As linhas copiadas da planilha" hint="Selecione no Excel com a linha dos títulos, copie e cole aqui.">
                    <textarea className="input oce-colar" value={texto} onChange={(ev) => { setTexto(ev.target.value); setPrevia(null); }} spellCheck={false}
                      placeholder={"Nome\tCPF\tNascimento\tAdmissão\tSetor\tFunção\nMaria da Silva\t529.982.247-25\t12/03/1990\t01/02/2024\tProdução\tOperadora de máquinas"} />
                  </Field>
                )}
              </div>
              <div className="row wrap" style={{ gap: 10 }}>
                <button type="button" className="btn primary" disabled={!empresa || !fonteAgora || lendo} onClick={() => fonteAgora && void ler(fonteAgora)}>
                  <ClipboardPaste size={16} aria-hidden />{lendo ? "Lendo…" : "Conferir"}
                </button>
                {!empresa && <span className="tiny muted">Escolha a empresa antes.</span>}
              </div>
              {erro && <p className="small oce-erro" role="alert">{erro}</p>}
            </div>
            <div className="col" style={{ gap: 8 }}>
              <b className="small">Para dar certo</b>
              <ul className="oce-dicas">
                <li>A primeira linha precisa ter os títulos das colunas: Nome, CPF, Nascimento, Admissão, Setor, Função... A planilha modelo já vem com eles e com duas linhas de exemplo para apagar.</li>
                <li>Datas como dd/mm/aaaa. O CPF pode vir com ou sem pontos.</li>
                <li>Quem já está cadastrado (mesmo CPF ou matrícula) é atualizado, não duplicado.</li>
                <li>Os setores e as funções que ainda não existem na empresa são criados. Depois, ponha os riscos e os exames de cada função na página da empresa.</li>
                <li>Uma coluna com o título diferente? Você escolhe qual é qual depois de conferir.</li>
              </ul>
            </div>
          </div>

          {previa && (
            <div className="col" style={{ gap: 14 }} aria-live="polite">
              <div className="oce-chips">
                <Chip tone="outline">{plural(previa.resumo.total, "linha lida", "linhas lidas")}</Chip>
                <Chip tone="ok">{plural(previa.resumo.novos, "novo", "novos")}</Chip>
                <Chip tone="brand">{plural(previa.resumo.atualizar, "para atualizar", "para atualizar")}</Chip>
                {previa.resumo.com_erro > 0 && <Chip tone="bad">{plural(previa.resumo.com_erro, "com erro", "com erro")}</Chip>}
              </div>
              {previa.avisos.length > 0 && <ul className="oce-pend">{previa.avisos.map((a) => <li key={a}><span>{a}</span></li>)}</ul>}

              <fieldset className="oce-grupo" disabled={lendo}>
                <legend>Qual coluna da planilha é cada dado</legend>
                <div className="oce-mapa">
                  {Object.entries(previa.campos).map(([campo, rotulo]) => (
                    <Field key={campo} label={rotulo}>
                      <select className="input" value={String(previa.mapa[campo] ?? -1)} onChange={(ev) => mudarMapa(campo, Number(ev.target.value))}>
                        {campo !== "nome" && <option value="-1">Não usar</option>}
                        {previa.colunas.map((c, j) => (
                          <option key={j} value={String(j)}>{c || `Coluna ${j + 1}`}{usadas.has(j) && previa.mapa[campo] !== j ? " (em outro campo)" : ""}</option>
                        ))}
                      </select>
                    </Field>
                  ))}
                </div>
              </fieldset>

              <div className="row wrap" style={{ justifyContent: "space-between", gap: 10 }}>
                {previa.resumo.com_erro > 0 ? (
                  <label className="row small" style={{ gap: 8 }}>
                    <input type="checkbox" checked={soErros} onChange={(ev) => { setSoErros(ev.target.checked); setLimite(PASSO); }} />Só as linhas com erro
                  </label>
                ) : <span className="small muted">Nenhuma linha com erro.</span>}
                <div className="oce-acoes">
                  <button type="button" className="btn ghost" onClick={recomecar}>Recomeçar</button>
                  <button type="button" className="btn primary" disabled={!prontas || lendo} onClick={importar}>Importar {plural(prontas, "colaborador", "colaboradores")}</button>
                </div>
              </div>

              <div className="table-scroll" style={{ border: "1px solid var(--line)", borderRadius: 10 }}>
                <table className="t oce-previa">
                  <thead>
                    <tr><th className="r">Linha</th><th>Nome</th><th>CPF</th><th>Nascimento</th><th>Admissão</th><th>Setor</th><th>Função</th><th>O que acontece</th><th>Observações</th></tr>
                  </thead>
                  <tbody>
                    {linhas.slice(0, limite).map((l) => (
                      <tr key={l.n} className={l.erros.length ? "com-erro" : ""}>
                        <td className="r num muted">{l.n}</td>
                        <td>{l.dados.nome || <span className="faint">—</span>}</td>
                        <td className="num" style={{ whiteSpace: "nowrap" }}>{l.dados.cpf ? mascaraCpf(l.dados.cpf) : <span className="faint">—</span>}</td>
                        <td className="num">{dataOuTexto(l.dados.nascimento)}</td>
                        <td className="num">{dataOuTexto(l.dados.admissao)}</td>
                        <td>{l.dados.setor}</td>
                        <td>{l.dados.cargo}</td>
                        <td>{l.erros.length ? <Chip tone="bad">Fica de fora</Chip> : l.acao === "novo" ? <Chip tone="ok">Novo</Chip> : <Chip tone="brand">Atualizar</Chip>}</td>
                        <td style={{ minWidth: 200 }}>
                          {l.erros.map((x) => <span key={x} className="oce-sub tiny oce-erro">{x}</span>)}
                          {l.avisos.map((x) => <span key={x} className="oce-sub tiny muted">{x}</span>)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {linhas.length > limite && (
                <div style={{ textAlign: "center" }}>
                  <button type="button" className="btn sm" onClick={() => setLimite((x) => x + PASSO * 5)}>Mostrar mais ({linhas.length - limite} de {linhas.length})</button>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </section>
  );
}

function Falhas({ falhas, titulo }: { falhas: Falha[]; titulo: string }) {
  if (!falhas.length) return null;
  return (
    <div className="col" style={{ gap: 6 }}>
      <b className="small">{titulo} ({falhas.length})</b>
      <ul className="oce-pend">
        {falhas.map((x, i) => <li key={`${x.linha}-${i}`}><span><b>Linha {x.linha}{x.nome ? `, ${x.nome}` : ""}:</b> {x.erro}</span></li>)}
      </ul>
    </div>
  );
}

/* ---------------------------------------------------------------- companies */
function ImportarEmpresas() {
  const act = useAction();
  const lerArq = useLerArquivo();
  const [arquivo, setArquivo] = useState<Arquivo | null>(null);
  const [previa, setPrevia] = useState<ResultadoEmpresas | null>(null);
  const [feito, setFeito] = useState<ResultadoEmpresas | null>(null);
  const [lendo, setLendo] = useState(false);
  const [erro, setErro] = useState("");
  const conferir = async (a: Arquivo) => {
    setLendo(true);
    setErro("");
    setFeito(null);
    try { setPrevia(await api.post<ResultadoEmpresas>("/oc/importar/empresas", { arquivo: a, confirmar: false })); }
    catch (e) { setPrevia(null); setErro((e as Error).message); }
    finally { setLendo(false); }
  };
  const criar = async () => {
    if (!arquivo || !previa?.criadas) return;
    const r = await act(() => api.post<ResultadoEmpresas>("/oc/importar/empresas", { arquivo, confirmar: true }), "Empresas importadas.");
    if (r) { setFeito(r); setPrevia(null); setArquivo(null); }
  };
  return (
    <section className="card col" style={{ gap: 14 }} aria-labelledby="oce-imp-emp">
      <div className="oce-secao-h">
        <div className="col">
          <h2 className="h3" id="oce-imp-emp"><Building2 size={18} aria-hidden style={{ verticalAlign: "-3px", marginRight: 6 }} />Empresas de uma planilha</h2>
          <span className="small muted">Para começar com a carteira de clientes de uma vez: razão social, CNPJ, CNAE, cidade, UF e contato. Quem já está cadastrado (mesmo CNPJ) fica como está.</span>
        </div>
      </div>
      {feito ? (
        <div className="col" style={{ gap: 12 }} role="status">
          <p className="note brand">{plural(feito.criadas, "empresa criada", "empresas criadas")}{feito.existentes ? `; ${plural(feito.existentes, "já estava cadastrada", "já estavam cadastradas")}` : ""}.</p>
          <Falhas falhas={feito.falhas} titulo="Não entraram" />
          <div className="oce-acoes">
            <a className="btn primary" href="/empresas" onClick={onLink("/empresas")}>Ver as empresas</a>
            <button type="button" className="btn" onClick={() => setFeito(null)}>Importar outra planilha</button>
          </div>
        </div>
      ) : (
        <>
          <div className="row wrap" style={{ gap: 10 }}>
            <EnviarArquivo accept={ACEITA} rotulo={arquivo ? "Trocar a planilha" : "Escolher a planilha"} icone={<FileSpreadsheet size={15} aria-hidden />} classe="btn" desativado={lendo}
              aoEscolher={async (fs) => { const a = await lerArq(fs); if (a) { setArquivo(a); void conferir(a); } }} />
            <BaixarModelo linhas={MODELO_EMPRESAS} nome="modelo-empresas.csv" />
            <span className="small muted ellipsis">{lendo ? "Lendo…" : arquivo ? arquivo.nome : "A primeira linha com os títulos: Razão social, CNPJ, CNAE, Cidade, UF, Contato, Celular, E-mail."}</span>
          </div>
          {erro && <p className="small oce-erro" role="alert">{erro}</p>}
          {previa && (
            <div className="col" style={{ gap: 10 }} aria-live="polite">
              <div className="oce-chips">
                <Chip tone="ok">{plural(previa.criadas, "empresa nova", "empresas novas")}</Chip>
                <Chip tone="outline">{plural(previa.existentes, "já cadastrada", "já cadastradas")}</Chip>
                {previa.falhas.length > 0 && <Chip tone="bad">{plural(previa.falhas.length, "com problema", "com problema")}</Chip>}
              </div>
              <Falhas falhas={previa.falhas} titulo="Com problema" />
              <p className="tiny muted">Ao criar, o Navid confere o CNPJ de cada uma; as que tiverem problema aparecem na lista e ficam de fora.</p>
              <div className="oce-acoes">
                <button type="button" className="btn primary" disabled={!previa.criadas} onClick={criar}>Criar {plural(previa.criadas, "empresa", "empresas")}</button>
                <button type="button" className="btn ghost" onClick={() => { setPrevia(null); setArquivo(null); }}>Cancelar</button>
              </div>
            </div>
          )}
        </>
      )}
    </section>
  );
}
