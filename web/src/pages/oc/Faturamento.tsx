import { useEffect, useRef, useState } from "react";
import { Plus, Printer, Send, X } from "lucide-react";
import { useAcesso, useApp } from "../../App";
import { api, type ApiError } from "../../lib/api";
import { isoDate, plural } from "../../lib/format";
import { abreConfig, linkConfig, ondeConfig, PECA_AO_RESPONSAVEL } from "../../lib/configuracoes";
import { onLink } from "../../lib/router";
import { Chip, Drawer, ErrorBox, Field, Kpi, Loading, Vazio, recarregar, useAction, useConfirmar, useData, useToast } from "../../components/ui";
import { Copiar, Dado, EmpresaSelect, MensagemPronta } from "../../components/Ocupacional";
import { abrirFolha, dataBr, reais, type Fatura, type Tom } from "../../lib/oc";
import { erroValor, Ferramentas, Lido, Menu, numero, Secao } from "../financeiro/comum";
import "./sst.css";
import "./gestao.css";

/** Faturas das empresas, a tab of Financeiro: each company's invoice of the month (the exams done, the monthly fee of
 *  the contract and the services), what is still to be invoiced, and the payments. Each invoice is an entry of the
 *  fluxo de caixa, so the balance and the taxes never disagree with it. (app/faturamento.py) */

type Situacao = Fatura["situacao"];
/** An invoice with its Pix "copia e cola" (GET /oc/faturas): null when paid or cancelled, or while the clinic has no Pix key. */
type FaturaPix = Fatura & { pix?: string | null };
interface AFaturar { empresa_id: number; empresa: string; competencia: string; competencia_nome: string; itens: number; total: number }
interface ListaFaturas { faturas: Fatura[]; a_faturar: AFaturar[]; resumo: { abertas: number; atrasadas: number; pagas: number } }
interface ItemFatura { descricao: string; quantidade: number; valor_unitario: number; total: number }
interface Previa { empresa: string; competencia: string; competencia_nome: string; itens: (ItemFatura & { ref: string })[]; total: number; vencimento: string; ja_existe: boolean }
type Envio = Fatura & { mensagem: string; telefone: string; whatsapp: string | null; email: string };

const SITUACOES: readonly (readonly ["" | Situacao, string])[] = [["", "Todas"], ["aberta", "Em aberto"], ["atrasada", "Em atraso"], ["paga", "Pagas"], ["cancelada", "Canceladas"]];
const CHIP: Record<Situacao, [string, Tom]> = { paga: ["Paga", "ok"], aberta: ["Em aberto", "outline"], atrasada: ["Em atraso", "bad"], cancelada: ["Cancelada", "outline"] };
const NADA: Record<Situacao, string> = { aberta: "Nenhuma fatura em aberto", atrasada: "Nenhuma fatura em atraso", paga: "Nenhuma fatura paga", cancelada: "Nenhuma fatura cancelada" };
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const mesAnterior = (hoje: string) => {
  const y = Number(hoje.slice(0, 4)), m = Number(hoje.slice(5, 7));
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
};
const nomeFatura = (f: Pick<Fatura, "competencia_nome" | "empresa">) => `${f.competencia_nome}, ${f.empresa}`;

export default function Faturamento() {
  const { pode } = useAcesso();
  const cobra = pode("financeiro_cobrar");
  const { ov } = useApp();
  const hoje = ov?.agora.slice(0, 10) ?? isoDate(new Date());
  const act = useAction();
  const toast = useToast();
  const [empresa, setEmpresa] = useState("");
  const [situacao, setSituacao] = useState<"" | Situacao>("");
  // the situation filters here: the totals above always count every invoice of the company (or of all of them)
  const caminho = `/oc/faturas${empresa ? `?empresa_id=${empresa}` : ""}`;
  const { data, error, reload } = useData<ListaFaturas>(caminho, 0, true);
  const [deQual, setDeQual] = useState(caminho);
  useEffect(() => { if (data) setDeQual(caminho); }, [data]);  // eslint-disable-line react-hooks/exhaustive-deps
  const antigo = !!data && deQual !== caminho;
  const [gerar, setGerar] = useState<{ empresa_id?: number; competencia?: string } | null>(null);
  const [ver, setVer] = useState<Fatura | null>(null);
  const [pagar, setPagar] = useState<Fatura | null>(null);
  const [mensagem, setMensagem] = useState<Envio | null>(null);

  const enviar = async (id: number) => {
    const r = await act(() => api.post<Envio>(`/oc/faturas/${id}/enviar`, {}));
    if (r) setMensagem(r);
  };
  const gerada = (id: number, qual: string) => toast(`Fatura ${qual} gerada. Ela já está no fluxo de caixa.`, false,
    cobra ? { rotulo: "Enviar à empresa", fazer: () => void enviar(id) } : undefined);
  const gerarDireto = async (a: AFaturar) => {
    const r = await act(() => api.post<{ id: number }>("/oc/faturas", { empresa_id: a.empresa_id, competencia: a.competencia }));
    if (r) gerada(r.id, `de ${a.competencia_nome} de ${a.empresa}`);
  };

  const cabeca = (
    <Ferramentas acoes={cobra ? <button type="button" className="btn primary" onClick={() => setGerar({})}><Plus size={15} />Nova fatura</button> : undefined}>
      <EmpresaSelect todas value={empresa} onChange={setEmpresa} />
    </Ferramentas>
  );
  const paineis = (
    <>
      {gerar && <GerarFatura inicial={gerar} hoje={hoje} cobra={cobra} onClose={() => setGerar(null)} onGerada={gerada} />}
      {ver && <VerFatura f={data?.faturas.find((x) => x.id === ver.id) ?? ver} onClose={() => setVer(null)} />}
      {pagar && <PagarDrawer f={pagar} hoje={hoje} onClose={() => setPagar(null)} />}
      {mensagem && <MensagemPronta titulo={`Fatura de ${mensagem.competencia_nome}`} mensagem={mensagem.mensagem} telefone={mensagem.telefone}
        whatsapp={mensagem.whatsapp} onClose={() => setMensagem(null)} />}
    </>
  );
  if (error && (!data || antigo)) return <>{cabeca}<ErrorBox msg={error} retry={reload} />{paineis}</>;
  if (!data) return <>{cabeca}<Loading />{paineis}</>;
  const faturas = data.faturas;
  const conta = (k: "" | Situacao) => (k ? faturas.filter((f) => f.situacao === k).length : faturas.length);
  const lista = situacao ? faturas.filter((f) => f.situacao === situacao) : faturas;
  const r = data.resumo;
  const esmaece = { opacity: antigo ? 0.55 : 1, transition: "opacity .15s" };
  return (
    <>
      {cabeca}
      <div className="kstrip k3" style={esmaece} aria-busy={antigo}>
        <Kpi lead label="Em aberto" value={reais(r.abertas)} sub={plural(conta("aberta"), "fatura a vencer", "faturas a vencer")} />
        <Kpi label="Em atraso" value={reais(r.atrasadas)} bad={r.atrasadas > 0} sub={plural(conta("atrasada"), "fatura vencida", "faturas vencidas")} />
        <Kpi label="Pagas" value={reais(r.pagas)} sub={plural(conta("paga"), "fatura paga", "faturas pagas")} />
      </div>

      {data.a_faturar.length > 0 && (
        <Secao titulo="A faturar" sub={`${cap(data.a_faturar[0].competencia_nome)}: empresas ativas com exames, mensalidade ou serviços ainda sem fatura.`}>
          <ul className="fin-devedores" style={esmaece}>
            {data.a_faturar.map((a) => (
              <li key={`${a.empresa_id}-${a.competencia}`}>
                <span className="col" style={{ gap: 2, minWidth: 0 }}>
                  <b>{a.empresa}</b>
                  <span className="tiny muted">{cap(a.competencia_nome)} · {plural(a.itens, "item", "itens")}</span>
                </span>
                <b className="num">{reais(a.total)}</b>
                <span className="fin-acoes">
                  <button type="button" className="btn sm" aria-label={`Ver prévia: ${a.empresa}`} onClick={() => setGerar({ empresa_id: a.empresa_id, competencia: a.competencia })}>Ver prévia</button>
                  {cobra && <button type="button" className="btn sm primary" aria-label={`Gerar fatura: ${a.empresa}`} onClick={() => void gerarDireto(a)}>Gerar fatura</button>}
                </span>
              </li>
            ))}
          </ul>
        </Secao>
      )}

      <section className="card fin-secao" aria-labelledby="faturas-h" aria-busy={antigo}>
        <div className="fin-secao-h">
          <h2 className="h3" id="faturas-h">Faturas</h2>
          <div className="toggle-row wrap" role="group" aria-label="Situação das faturas">
            {SITUACOES.map(([k, l]) => (
              <button key={k} type="button" aria-pressed={situacao === k} className={`opt ${situacao === k ? "on" : ""}`} onClick={() => setSituacao(k)}>
                {l}<span className="n">{conta(k)}</span>
              </button>
            ))}
          </div>
        </div>
        {lista.length === 0 ? (
          <Vazio compacto cena="faturas" titulo={faturas.length === 0 ? "Nenhuma fatura ainda" : situacao ? NADA[situacao] : "Nenhuma fatura"}
            acao={faturas.length === 0 && cobra ? <button type="button" className="btn sm" onClick={() => setGerar({})}><Plus size={14} />Nova fatura</button> : undefined}>
            {faturas.length === 0 ? "No começo do mês, gere a fatura de cada empresa: os exames do mês, a mensalidade e os serviços." : "Escolha outra situação para ver as demais."}
          </Vazio>
        ) : (
          <table className="t fin-t sst-faturas" style={esmaece}>
            <thead><tr><th>Empresa</th><th>Competência</th><th>Vencimento</th><th className="r">Valor</th><th>Situação</th><th><span className="sr-only">Ações</span></th></tr></thead>
            <tbody>
              {lista.map((f) => {
                const [rotulo, tom] = CHIP[f.situacao];
                return (
                  <tr key={f.id}>
                    <td data-rotulo=""><button type="button" className="sst-abrir" onClick={() => setVer(f)}>{f.empresa}</button></td>
                    <td data-rotulo="Competência">{cap(f.competencia_nome)}</td>
                    <td className="num" data-rotulo="Vencimento">{dataBr(f.vencimento)}</td>
                    <td className="r num" data-rotulo="Valor">{reais(f.valor)}</td>
                    <td data-rotulo="Situação">
                      <Chip tone={tom} dot={f.situacao === "atrasada"}>{rotulo}</Chip>
                      {f.situacao === "paga" && f.pago_em && <span className="tiny muted"> em {dataBr(f.pago_em)}</span>}
                      {f.enviada_em && (f.situacao === "aberta" || f.situacao === "atrasada") && <span className="tiny muted sst-sub">enviada em {dataBr(f.enviada_em)}</span>}
                    </td>
                    <td className="r" data-rotulo="">
                      <AcoesFatura f={f} cobra={cobra} onVer={() => setVer(f)} onEnviar={() => void enviar(f.id)} onPagar={() => setPagar(f)} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        <p className="small muted fin-rodape">
          Cada fatura é um lançamento do fluxo de caixa (<a href="/financeiro?aba=fluxo" onClick={onLink("/financeiro?aba=fluxo")}>Financeiro, Fluxo de caixa</a>): o saldo e os impostos já contam com ela.
        </p>
      </section>
      {paineis}
    </>
  );
}

/** An invoice's actions where it is listed: send and register the payment while open; the less used ones in the menu. */
function AcoesFatura({ f, cobra, onVer, onEnviar, onPagar }: { f: Fatura; cobra: boolean; onVer: () => void; onEnviar: () => void; onPagar: () => void }) {
  const act = useAction();
  const confirmar = useConfirmar();
  const imprimir = () => abrirFolha(`/oc/faturas/${f.id}/folha`);
  const rotulo = `Mais ações: fatura de ${nomeFatura(f)}`;
  const desfazer = async () => {
    if (await confirmar({ titulo: "Desfazer o pagamento?", confirmar: "Desfazer pagamento", cancelar: "Manter como paga", perigo: true,
      texto: `Fatura de ${nomeFatura(f)}, ${reais(f.valor)}. Ela volta a ficar em aberto e o fluxo de caixa deixa de contar o recebimento.` }))
      act(() => api.post(`/oc/faturas/${f.id}/desfazer`, {}), "Pagamento desfeito. A fatura voltou a ficar em aberto.");
  };
  const cancelar = async () => {
    if (await confirmar({ titulo: "Cancelar esta fatura?", confirmar: "Cancelar a fatura", cancelar: "Manter a fatura", perigo: true,
      texto: `Fatura de ${nomeFatura(f)}, ${reais(f.valor)}. Ela sai do fluxo de caixa e os exames dela voltam para o que falta faturar. `
        + "Não dá para reabrir: para cobrar de novo, gere outra fatura do mês." }))
      act(async () => {
        try {
          return await api.post(`/oc/faturas/${f.id}/cancelar`, {});
        } catch (e) {
          // paid (or cancelled) meanwhile, on another screen: the notice says what to do and the list shows the invoice as it is
          if ((e as ApiError).status === 409) recarregar(["/oc/faturas"]);
          throw e;
        }
      }, "Fatura cancelada.");
  };
  const verItens = { texto: "Ver os itens", fazer: onVer };
  const imprimirItem = { texto: "Imprimir", fazer: imprimir };
  const botaoImprimir = <button type="button" className="btn sm" onClick={imprimir}><Printer size={14} aria-hidden />Imprimir</button>;
  if (f.situacao === "cancelada") return <span className="fin-acoes"><span className="tiny muted">cancelada</span><Menu rotulo={rotulo} itens={[verItens, imprimirItem]} /></span>;
  if (!cobra) return <span className="fin-acoes">{botaoImprimir}<Menu rotulo={rotulo} itens={[verItens]} /></span>;
  if (f.situacao === "paga") return (
    <span className="fin-acoes">{botaoImprimir}<Menu rotulo={rotulo} itens={[verItens, { texto: "Desfazer pagamento", perigo: true, fazer: () => void desfazer() }]} /></span>
  );
  return (
    <span className="fin-acoes">
      <button type="button" className="btn sm" onClick={onEnviar}><Send size={14} aria-hidden />{f.enviada_em ? "Enviar de novo" : "Enviar"}</button>
      <button type="button" className="btn sm" onClick={onPagar}>Registrar pagamento</button>
      <Menu rotulo={rotulo} itens={[verItens, imprimirItem, { texto: "Cancelar a fatura", perigo: true, fazer: () => void cancelar() }]} />
    </span>
  );
}

function Itens({ itens, total }: { itens: ItemFatura[]; total: number }) {
  return (
    <div className="sst-bloco">
      <div className="table-scroll">
        <table className="t sst-t">
          <thead><tr><th>Descrição</th><th className="r">Qtd.</th><th className="r">Valor unitário</th><th className="r">Total</th></tr></thead>
          <tbody>
            {itens.map((i, k) => (
              <tr key={k}>
                <td className="larga">{i.descricao}</td>
                <td className="r num">{i.quantidade.toLocaleString("pt-BR")}</td>
                <td className="r num">{reais(i.valor_unitario)}</td>
                <td className="r num">{reais(i.total)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot><tr><td>Total</td><td /><td /><td className="r num">{reais(total)}</td></tr></tfoot>
        </table>
      </div>
    </div>
  );
}

function VerFatura({ f, onClose }: { f: FaturaPix; onClose: () => void }) {
  const [rotulo, tom] = CHIP[f.situacao];
  return (
    <Drawer title={`Fatura de ${f.competencia_nome}`} sub={f.empresa} onClose={onClose}
      footer={<>
        <button type="button" className="btn ghost" onClick={onClose}>Fechar</button>
        <button type="button" className="btn" onClick={() => abrirFolha(`/oc/faturas/${f.id}/folha`)}><Printer size={16} aria-hidden />Imprimir</button>
      </>}>
      <div className="sst-dados">
        <Dado rotulo="Número">{`nº ${f.id}`}</Dado>
        <Dado rotulo="Vencimento">{dataBr(f.vencimento)}</Dado>
        <Dado rotulo="Situação"><Chip tone={tom}>{rotulo}</Chip></Dado>
        {f.pago_em && <Dado rotulo="Paga em">{dataBr(f.pago_em)}</Dado>}
        {f.enviada_em && <Dado rotulo="Enviada à empresa">{dataBr(f.enviada_em)}</Dado>}
      </div>
      <PixFatura f={f} />
      {f.itens.length ? <Itens itens={f.itens} total={f.valor} /> : <p className="small muted">Esta fatura não tem itens.</p>}
      {f.observacao && <p className="small">{f.observacao}</p>}
    </Drawer>
  );
}

/** The Pix of an invoice still to be paid: the QR code and the "copia e cola", the same the message to the company
 *  carries (POST /oc/faturas/{id}/enviar). Without the clinic's Pix key, where to register it. */
function PixFatura({ f }: { f: FaturaPix }) {
  const acesso = useAcesso();
  const [qr, setQr] = useState("");
  const aPagar = f.situacao === "aberta" || f.situacao === "atrasada";
  const codigo = aPagar ? f.pix ?? "" : "";
  useEffect(() => {
    if (!codigo) { setQr(""); return; }
    let vivo = true;
    // the QR library loads only here, not with the rest of the app
    import("qrcode").then((m) => m.default.toDataURL(codigo, { margin: 1, width: 240, color: { dark: "#081113", light: "#FFFFFF" } }))
      .then((u) => { if (vivo) setQr(u); }, () => { if (vivo) setQr(""); });
    return () => { vivo = false; };
  }, [codigo]);
  if (!aPagar) return null;
  if (!codigo) {
    const link = linkConfig("pagamentos");
    return (
      <p className="note brand small" style={{ margin: 0 }}>Esta fatura vai sem Pix: a clínica ainda não tem chave Pix cadastrada.{" "}
        {abreConfig(acesso, "pagamentos") ? <>Cadastre em <a href={link} onClick={onLink(link)}>{ondeConfig("pagamentos")}</a> e o código entra na fatura e na mensagem.</>
          : PECA_AO_RESPONSAVEL}</p>
    );
  }
  return (
    <section className="sst-bloco gt-pix" aria-labelledby={`gt-pix-${f.id}`}>
      <h3 id={`gt-pix-${f.id}`}>Pagar com Pix</h3>
      <div className="pix-box">
        {qr ? <img src={qr} alt={`QR code do Pix da fatura, ${reais(f.valor)}`} /> : <div className="pix-qr-espera" aria-hidden />}
        <div className="col" style={{ gap: 8, minWidth: 0 }}>
          <b>Pix copia e cola, {reais(f.valor)}</b>
          <div className="code">{codigo}</div>
          <div><Copiar texto={codigo} rotulo="Copiar código" /></div>
          <span className="tiny muted">O mesmo código vai na mensagem quando a fatura é enviada à empresa.</span>
        </div>
      </div>
    </section>
  );
}

function PagarDrawer({ f, hoje, onClose }: { f: Fatura; hoje: string; onClose: () => void }) {
  const act = useAction();
  const [dia, setDia] = useState(hoje);
  const erro = !dia ? "Escolha o dia do pagamento." : dia > hoje ? "O pagamento vai até hoje." : "";
  const salvar = async () => {
    if (await act(() => api.post(`/oc/faturas/${f.id}/pagar`, { pago_em: dia }), "Pagamento registrado. Ele já conta no fluxo de caixa.") !== null) onClose();
  };
  return (
    <Drawer centro pequeno title="Registrar o pagamento" sub={`Fatura de ${nomeFatura(f)}: ${reais(f.valor)}`} onClose={onClose}
      footer={<>
        <button type="button" className="btn ghost" onClick={onClose}>Cancelar</button>
        <button type="button" className="btn primary" disabled={!!erro} onClick={salvar}>Registrar pagamento</button>
      </>}>
      <div className="form">
        <Field label="Pago em"><input className="input" type="date" value={dia} max={hoje} onChange={(e) => setDia(e.target.value)} /></Field>
        {erro && <p className="small sst-erro" role="alert" style={{ margin: 0 }}>{erro}</p>}
      </div>
    </Drawer>
  );
}

/** "Nova fatura", or the preview of one still to be invoiced: the company and the month, the items the server finds
 *  (Conferir), lines of one-off services, and Gerar. */
function GerarFatura({ inicial, hoje, cobra, onClose, onGerada }: {
  inicial: { empresa_id?: number; competencia?: string }; hoje: string; cobra: boolean; onClose: () => void; onGerada: (id: number, qual: string) => void;
}) {
  const act = useAction();
  const [empresa, setEmpresa] = useState(inicial.empresa_id ? String(inicial.empresa_id) : "");
  const [comp, setComp] = useState(inicial.competencia ?? mesAnterior(hoje));
  const [previa, setPrevia] = useState<Previa | null>(null);
  const [conferindo, setConferindo] = useState(false);
  const [erro, setErro] = useState("");
  const [extras, setExtras] = useState<{ k: number; descricao: string; valor: string }[]>([]);
  const proximo = useRef(1);
  const pedido = useRef(0);
  const compOk = /^\d{4}-(0[1-9]|1[0-2])$/.test(comp);
  const conferir = async () => {
    const n = ++pedido.current;
    setConferindo(true);
    setErro("");
    try {
      const p = await api.post<Previa>("/oc/faturas/previa", { empresa_id: Number(empresa), competencia: comp });
      if (n === pedido.current) setPrevia(p);
    } catch (e) {
      if (n === pedido.current) { setErro((e as Error).message); setPrevia(null); }
    } finally {
      if (n === pedido.current) setConferindo(false);
    }
  };
  // opened from "A faturar": the preview comes at once
  useEffect(() => { if (inicial.empresa_id && inicial.competencia) void conferir(); }, []);  // eslint-disable-line react-hooks/exhaustive-deps
  const mudar = (fazer: () => void) => { fazer(); setPrevia(null); setErro(""); pedido.current++; setConferindo(false); };
  const linhas = extras.map((x) => ({ ...x, v: numero(x.valor) }));
  const extrasRuins = linhas.some((x) => (x.descricao.trim() || x.valor.trim()) && (!x.descricao.trim() || !(x.v > 0)));
  const validos = linhas.filter((x) => x.descricao.trim() && x.v > 0);
  const total = (previa?.total ?? 0) + validos.reduce((s, x) => s + x.v, 0);
  const podeGerar = cobra && !!previa && !previa.ja_existe && (previa.itens.length > 0 || validos.length > 0) && !extrasRuins;
  const motivo = !previa ? "" : previa.ja_existe ? "A fatura deste mês já existe."
    : extrasRuins ? "Confira os itens avulsos: cada um com descrição e valor." : !previa.itens.length && !validos.length ? "Nada a faturar: inclua um item avulso." : "";
  const gerarFatura = async () => {
    if (!previa) return;
    const r = await act(() => api.post<{ id: number }>("/oc/faturas", {
      empresa_id: Number(empresa), competencia: comp, extras: validos.map((x) => ({ descricao: x.descricao.trim(), valor: x.v })),
    }));
    if (!r) return;
    onClose();
    onGerada(r.id, `de ${previa.competencia_nome} de ${previa.empresa}`);
  };
  const setExtra = (k: number, campo: "descricao" | "valor", v: string) => setExtras((xs) => xs.map((x) => (x.k === k ? { ...x, [campo]: v } : x)));
  return (
    <Drawer title={inicial.empresa_id ? "Prévia da fatura" : "Nova fatura"} onClose={onClose} sujo={extras.some((x) => x.descricao.trim() || x.valor.trim())}
      sub="Entram a mensalidade do contrato, os exames concluídos no mês que ainda não foram faturados e os serviços do mês."
      footer={<>
        {motivo && <span className="small muted" role="status" style={{ marginRight: "auto" }}>{motivo}</span>}
        <button type="button" className="btn ghost" onClick={onClose}>{cobra ? "Cancelar" : "Fechar"}</button>
        {cobra && <button type="button" className="btn primary" disabled={!podeGerar} onClick={gerarFatura}>Gerar fatura{previa && podeGerar ? ` de ${reais(total)}` : ""}</button>}
      </>}>
      <div className="form">
        <div className="two">
          <Field label="Empresa" obrigatorio><EmpresaSelect value={empresa} onChange={(v) => mudar(() => setEmpresa(v))} /></Field>
          <Field label="Competência" obrigatorio hint="O mês dos exames e da mensalidade.">
            <input className="input" type="month" value={comp} placeholder="AAAA-MM" onChange={(e) => { const v = e.target.value; mudar(() => setComp(v)); }} />
          </Field>
        </div>
        {!previa && (
          <button type="button" className="btn" style={{ justifySelf: "start" }} disabled={!empresa || !compOk || conferindo} onClick={() => void conferir()}>
            {conferindo ? "Conferindo..." : "Conferir"}
          </button>
        )}
        {erro && <p className="small sst-erro" role="alert" style={{ margin: 0 }}>{erro}</p>}
      </div>
      {previa && <>
        {previa.ja_existe && <p className="note small" style={{ margin: 0 }}>A fatura de {previa.competencia_nome} desta empresa já existe. Para gerar outra, cancele a que está na lista.</p>}
        <p className="small" style={{ margin: 0 }}>Fatura de {previa.competencia_nome} em nome de <b>{previa.empresa}</b>, com vencimento em <b className="num">{dataBr(previa.vencimento)}</b>.</p>
        {previa.itens.length ? <Itens itens={previa.itens} total={previa.total} /> : (
          <p className="small muted" style={{ margin: 0 }}>Nada do contrato a faturar em {previa.competencia_nome}: nenhum exame concluído sem fatura, mensalidade nem serviço do mês.
            {cobra && !previa.ja_existe ? " Dá para gerar só com itens avulsos." : ""}</p>
        )}
        {cobra && !previa.ja_existe && (
          <fieldset className="sst-grupo">
            <legend>Itens avulsos</legend>
            <span className="hint">Um serviço fora do contrato, como uma palestra ou um laudo. Entra só nesta fatura.</span>
            {extras.map((x, i) => (
              <div key={x.k} className="sst-avulso">
                <input className="input" value={x.descricao} maxLength={160} placeholder="Descrição" aria-label={`Descrição do item avulso ${i + 1}`}
                  onChange={(e) => setExtra(x.k, "descricao", e.target.value)} />
                <span className="col" style={{ gap: 2 }}>
                  <input className="input num" inputMode="decimal" value={x.valor} placeholder="0,00" aria-label={`Valor do item avulso ${i + 1} (R$)`}
                    aria-invalid={!!erroValor(x.valor)} onChange={(e) => setExtra(x.k, "valor", e.target.value)} />
                  <Lido texto={x.valor} />
                </span>
                <button type="button" className="icon-btn" aria-label={`Tirar o item avulso ${i + 1}`} onClick={() => setExtras((xs) => xs.filter((y) => y.k !== x.k))}><X size={16} /></button>
              </div>
            ))}
            <button type="button" className="btn sm" style={{ alignSelf: "flex-start" }} disabled={extras.length >= 30}
              onClick={() => setExtras((xs) => [...xs, { k: proximo.current++, descricao: "", valor: "" }])}><Plus size={14} aria-hidden />Item avulso</button>
          </fieldset>
        )}
        {validos.length > 0 && <p className="small" style={{ margin: 0 }}><b>Total com os avulsos: <span className="num">{reais(total)}</span></b></p>}
      </>}
    </Drawer>
  );
}
