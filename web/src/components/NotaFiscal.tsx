import { useEffect, useRef, useState, type FormEvent } from "react";
import { FileText } from "lucide-react";
import { useAcesso } from "../App";
import { api } from "../lib/api";
import { MESES_LONGOS, money } from "../lib/format";
import { onLink } from "../lib/router";
import { Carregando, Chip, Drawer, ErrorBox, Field, changed, useAction, useAvisoAoSair, useData, useToast } from "./ui";
import type { ConfigNfse, EstadoNfse, NotaFiscal, NotasDasCobrancas, StatusNota } from "../lib/types";

/** NFS-e through Focus NFe (app/nfse.py): the settings tab, and the note of each paid charge in Cobrança (the
 *  patient's link in the app: DoPaciente.tsx). Navid Medicina do Trabalho: the clinic bills its client companies by
 *  monthly invoices (pages/oc/Faturamento.tsx), and each invoice needs its NFS-e. The server issues notes only for the
 *  patients' charges, as psychology (LC 116 item 4.16): the tab says how to issue the invoices' notes meanwhile, and
 *  the company's setup comes back when the server says it issues them (`faturas` in GET /api/nfse). */

const dmy = (s: string) => `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}`;
const competencia = (s: string) => `${MESES_LONGOS[Number(s.slice(5, 7)) - 1] ?? ""} de ${s.slice(0, 4)}`;
const CERTIFICADO_MAX = 64 * 1024;
const AJUSTES = "/configuracoes?aba=nota-fiscal";
/** NFS-e not offered by this Navid yet: where to issue it meanwhile. */
const EM_BREVE = "A emissão de NFS-e pelo Navid ainda não está disponível. Por enquanto, emita no Emissor Nacional (nfse.gov.br).";
/** GET /api/nfse, with whether the server issues the notes of the companies' invoices (not yet: app/nfse.py). */
type EstadoNfseOc = EstadoNfse & { faturas?: boolean };

export const STATUS_NOTA: Record<StatusNota, [string, "ok" | "warn" | "bad" | "brand" | "outline"]> = {
  fila: ["Nota na fila", "outline"], processando: ["Nota em processamento", "brand"], autorizada: ["Nota emitida", "ok"],
  erro: ["Nota não saiu", "bad"], cancelada: ["Nota cancelada", "outline"],
};

function lerArquivo(f: File): Promise<string> {
  return new Promise((ok, falhou) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result).split(",")[1] ?? "");
    r.onerror = () => falhou(new Error("Não deu para ler o arquivo. Escolha o certificado de novo."));
    r.readAsDataURL(f);
  });
}

/* ---------------------------------------------------------------- Configurações, Nota fiscal */
export function ConfigNotaFiscal() {
  const { data: d, error, reload } = useData<EstadoNfseOc>("/nfse");
  const act = useAction();
  const toast = useToast();
  const [f, setF] = useState<ConfigNfse | null>(null);
  const [buscando, setBuscando] = useState(false);
  // what the server has: the fields not touched follow it (the switches below save at once), what is being typed stays;
  // right after "Salvar" the form takes the server's answer whole
  const servidor = useRef<ConfigNfse | null>(null);
  const tomar = useRef(false);
  useEffect(() => {
    if (!d) return;
    const novo = { ...d.config, cnpj: d.config.cnpj_formatado || d.config.cnpj };
    const antes = servidor.current, aceitar = tomar.current;
    servidor.current = novo;
    tomar.current = false;
    setF((x) => {
      if (!x || !antes || aceitar) return novo;
      const m = { ...novo } as Record<string, unknown>;
      for (const k of Object.keys(novo) as (keyof ConfigNfse)[]) if (JSON.stringify(x[k]) !== JSON.stringify(antes[k])) m[k] = x[k];
      return m as unknown as ConfigNfse;
    });
  }, [d]);
  // the company's data typed and not saved: leaving (another tab of Configurações too) asks first
  const sujo = !!f && !!servidor.current && JSON.stringify(f) !== JSON.stringify(servidor.current);
  useAvisoAoSair(sujo, true);
  if (error && !d) return <ErrorBox msg={error} retry={reload} />;
  if (!d || !f) return <Carregando />;
  const set = <K extends keyof ConfigNfse>(k: K, v: ConfigNfse[K]) => setF((x) => (x ? { ...x, [k]: v } : x));
  const salvar = async () => { tomar.current = true; if (await act(() => api.put("/nfse", f), "Dados da nota fiscal salvos.") === null) tomar.current = false; };
  const buscarCep = async () => {
    setBuscando(true);
    try {
      const r = await api.get<Pick<ConfigNfse, "cep" | "logradouro" | "bairro" | "municipio" | "uf" | "codigo_municipio">>(`/nfse/cep/${f.cep.replace(/\D/g, "")}`);
      setF((x) => (x ? { ...x, ...r, logradouro: r.logradouro || x.logradouro, bairro: r.bairro || x.bairro } : x));
    } catch (e) { toast((e as Error).message, true); } finally { setBuscando(false); }
  };
  const teste = d.ambiente === "homologacao";
  // the notes of the companies' invoices: only when the server issues them (it issues the patients' charges only)
  const emite = d.servidor && !!d.faturas;

  return (
    <div className="col" style={{ gap: 16, maxWidth: 760 }}>
      <section className="card col" style={{ gap: 12 }}>
        <div className="card-h" style={{ marginBottom: 0 }}>
          <h2 className="h3">Nota fiscal de serviço (NFS-e)</h2>
          {!emite ? <Chip tone="outline">Pelo Navid, em breve</Chip>
            : d.pronta ? <span className="row" style={{ gap: 6 }}>{teste && <Chip tone="outline">Notas de teste</Chip>}<Chip tone="ok">Pronta para emitir</Chip></span>
            : <Chip tone="warn">Falta configurar</Chip>}
        </div>
        <p className="small">A clínica fatura as empresas clientes como pessoa jurídica (CNPJ), e cada fatura pede a sua NFS-e. Desde 1º de novembro de 2026, a empresa do Simples Nacional (ME e EPP) emite a NFS-e só no padrão nacional: pelo Emissor Nacional (nfse.gov.br) ou por um sistema ligado a ele.</p>
        {!d.perfil_pj && (
          <div className="note brand small">No perfil fiscal do Navid, a clínica ainda está como pessoa física (CPF). Escolha o regime da empresa, Simples Nacional ou Lucro Presumido, em <a href="/financeiro?aba=tributos" onClick={onLink("/financeiro?aba=tributos")}>Financeiro, Impostos</a>: as contas e os prazos de impostos seguem ele.</div>
        )}
        {!emite && <div className="note small">A nota de cada fatura ainda não sai pelo Navid. Por enquanto, emita no Emissor Nacional (nfse.gov.br), ou no sistema que a sua prefeitura indicar, com os dados da fatura em <a href="/financeiro" onClick={onLink("/financeiro")}>Financeiro, Faturas das empresas</a>.</div>}
        {emite && d.empresa.cnpj_mudou && <div className="note small">O CNPJ mudou. Envie o certificado digital da empresa nova para voltar a emitir.</div>}
        <div className="callout small col" style={{ gap: 4 }}>
          <b>O que vai na nota</b>
          <span>A empresa cliente como tomadora, com a razão social e o CNPJ, a competência, o valor e os serviços prestados, como exames ocupacionais, PCMSO e PGR. Nada de resultado de exame nem de outro dado de saúde dos colaboradores.</span>
          <span>O código de cada serviço, o contador confirma: os serviços de saúde ficam no item 4 da lista da Lei Complementar 116, e os laudos de engenharia de segurança, no item 7.</span>
        </div>
      </section>

      {emite && (
        <>
          <section className="card col" style={{ gap: 12 }}>
            <h2 className="h3">Dados da empresa</h2>
            <div className="form">
              <div className="two">
                <Field label="CNPJ"><input className="input" value={f.cnpj} inputMode="numeric" onChange={(e) => set("cnpj", e.target.value)} placeholder="00.000.000/0000-00" /></Field>
                <Field label="Razão social" hint="Como está no cartão do CNPJ."><input className="input" value={f.razao_social} maxLength={150} onChange={(e) => set("razao_social", e.target.value)} /></Field>
              </div>
              <div className="two">
                <Field label="Inscrição municipal" hint="Como está no cadastro da prefeitura. Algumas cidades não pedem."><input className="input" value={f.inscricao_municipal} maxLength={15} onChange={(e) => set("inscricao_municipal", e.target.value)} /></Field>
                <Field label="Regime da empresa">
                  <select className="input" value={f.regime} onChange={(e) => set("regime", e.target.value as ConfigNfse["regime"])}>
                    {d.regimes.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                  </select>
                </Field>
              </div>
              {f.regime === "simples" && (
                <label className="row small" style={{ gap: 10 }}>
                  <input type="checkbox" className="switch" checked={f.iss_no_das} onChange={(e) => set("iss_no_das", e.target.checked)} />
                  <span>O ISS vai junto no DAS. Desligue se você paga o ISS à prefeitura por fora, num valor fixo.</span>
                </label>
              )}
              <Field label="Alíquota do ISS (%), se a prefeitura pedir" hint="Em branco, vale a do município. No Simples, a da sua faixa: o contador sabe qual é.">
                <input className="input" value={f.aliquota} inputMode="decimal" placeholder="Em branco" onChange={(e) => set("aliquota", e.target.value)} style={{ maxWidth: 180 }} />
              </Field>
              <div className="row wrap" style={{ gap: 8, alignItems: "flex-end" }}>
                <div style={{ flex: "1 1 180px" }}><Field label="CEP"><input className="input" value={f.cep} inputMode="numeric" maxLength={9} onChange={(e) => set("cep", e.target.value)} placeholder="00000-000" /></Field></div>
                <button type="button" className="btn" disabled={buscando || f.cep.replace(/\D/g, "").length !== 8} onClick={buscarCep}>{buscando ? "Buscando" : "Buscar pelo CEP"}</button>
              </div>
              <div className="two">
                <Field label="Endereço"><input className="input" value={f.logradouro} maxLength={120} onChange={(e) => set("logradouro", e.target.value)} /></Field>
                <Field label="Número"><input className="input" value={f.numero} maxLength={60} onChange={(e) => set("numero", e.target.value)} /></Field>
              </div>
              <div className="two">
                <Field label="Complemento"><input className="input" value={f.complemento} maxLength={60} onChange={(e) => set("complemento", e.target.value)} /></Field>
                <Field label="Bairro"><input className="input" value={f.bairro} maxLength={60} onChange={(e) => set("bairro", e.target.value)} /></Field>
              </div>
              <div className="two">
                <Field label="Município"><input className="input" value={f.municipio} maxLength={60} onChange={(e) => set("municipio", e.target.value)} /></Field>
                <Field label="Estado"><input className="input" value={f.uf} maxLength={2} onChange={(e) => set("uf", e.target.value.toUpperCase())} placeholder="SP" /></Field>
              </div>
              <Field label="Código IBGE do município" hint="7 números. O Buscar pelo CEP preenche.">
                <input className="input" value={f.codigo_municipio} inputMode="numeric" maxLength={7} onChange={(e) => set("codigo_municipio", e.target.value)} style={{ maxWidth: 180 }} />
              </Field>
              {d.empresa.cadastrada && <p className="small muted" style={{ margin: 0 }}>A razão social, o endereço e o regime também mudam na Focus NFe quando você salva.</p>}
              <div className="row wrap" style={{ gap: 10 }}>
                <button type="button" className="btn primary" onClick={salvar}>Salvar dados da empresa</button>
                {sujo && <span className="small muted" role="status">Alterações não salvas</span>}
              </div>
            </div>
          </section>

          <Certificado d={d} />

          <section className="card col" style={{ gap: 12 }}>
            <h2 className="h3">Como emitir</h2>
            {d.ambiente_servidor === "producao" ? (
              <div className="field">
                <span aria-hidden>Notas</span>
                <div className="toggle-row wrap" role="radiogroup" aria-label="Notas">
                  {([["homologacao", "De teste (homologação)"], ["producao", "Que valem (produção)"]] as const).map(([k, l]) => (
                    <button key={k} type="button" role="radio" aria-checked={f.ambiente === k} className={`opt ${f.ambiente === k ? "on" : ""}`}
                      onClick={() => act(() => api.put("/nfse", { ambiente: k }), k === "producao" ? "Daqui em diante, as notas valem como documento fiscal." : "Daqui em diante, as notas são de teste.")}>{l}</button>
                  ))}
                </div>
                <span className="hint">Comece com uma nota de teste: ela segue o mesmo caminho e não vale como documento fiscal. Quando sair certa, passe para as notas que valem.</span>
              </div>
            ) : <p className="small muted" style={{ margin: 0 }}>Este servidor emite só notas de teste (homologação): elas seguem o caminho de verdade, mas não valem como documento fiscal.</p>}
          </section>

          {d.notas.length > 0 && (
            <section className="card col" style={{ gap: 6 }}>
              <div className="card-h" style={{ marginBottom: 0 }}>
                <h2 className="h3">Últimas notas</h2>
                <a className="small" href="/financeiro" onClick={onLink("/financeiro")}>Ver as faturas</a>
              </div>
              <ul className="list">
                {d.notas.map((n) => (
                  <li key={n.id} style={{ flexWrap: "wrap" }}>
                    <span className="col grow" style={{ gap: 2, minWidth: 0 }}>
                      <span>{n.tomador_nome || "Sem nome ainda"}</span>
                      <span className="tiny muted">{competencia(n.competencia)}{n.numero ? `, nº ${n.numero}` : ""}{n.ambiente === "homologacao" ? ", teste" : ""}</span>
                      {n.status === "erro" && n.erro && <span className="tiny" style={{ color: "var(--bad)" }}>{n.erro}</span>}
                    </span>
                    <span className="num">{money(n.valor, true)}</span>
                    <Chip tone={STATUS_NOTA[n.status][1]}>{STATUS_NOTA[n.status][0]}</Chip>
                    {n.status === "autorizada" && n.pdf && <a className="small" href={n.pdf} target="_blank" rel="noopener noreferrer">PDF</a>}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </div>
  );
}

/** The A1 and its password, sent straight to Focus NFe; Navid keeps neither. */
function Certificado({ d }: { d: EstadoNfse }) {
  const toast = useToast();
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [senha, setSenha] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [campo, setCampo] = useState(0);  // a new key empties the file field after sending
  const e = d.empresa;
  const chip = !e.cadastrada ? <Chip tone="outline">{e.cnpj_mudou ? "Falta o da empresa nova" : "Não enviado"}</Chip>
    : e.dias != null && e.dias < 0 ? <Chip tone="bad">Venceu em {dmy(e.certificado_ate!)}</Chip>
    : e.dias != null && e.dias <= 30 ? <Chip tone="warn">Vence em {e.dias === 1 ? "1 dia" : `${e.dias} dias`}</Chip>
    : e.certificado_ate ? <Chip tone="ok">Vale até {dmy(e.certificado_ate)}</Chip> : <Chip tone="ok">Enviado</Chip>;
  const enviar = async (ev: FormEvent) => {
    ev.preventDefault();
    if (!arquivo) return;
    setErr(null);
    if (arquivo.size > CERTIFICADO_MAX) { setErr("Esse arquivo é grande demais para um certificado A1. Confira se escolheu o arquivo .pfx certo."); return; }
    setBusy(true);
    try {
      await api.post("/nfse/certificado", { arquivo: await lerArquivo(arquivo), senha });
      setArquivo(null); setSenha(""); setCampo((k) => k + 1);
      toast("Certificado enviado. A empresa está pronta para emitir.");
      changed();
    } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
  };
  return (
    <section className="card col" style={{ gap: 12 }}>
      <div className="card-h" style={{ marginBottom: 0 }}><h2 className="h3">Certificado digital A1</h2>{chip}</div>
      <p className="small">O arquivo .pfx ou .p12 que a certificadora entregou, em nome da empresa (e-CNPJ A1). Ele e a senha vão direto para a Focus NFe, que guarda o certificado e assina as notas. O Navid não guarda nenhum dos dois.</p>
      {e.dias != null && e.dias <= 30 && <p className="small muted" style={{ margin: 0 }}>Renove o certificado com a sua certificadora e envie o arquivo novo aqui. Sem ele, as notas não saem.</p>}
      {d.falta.length > 0 ? (
        <div className="note small">Antes do certificado, preencha e salve: {d.falta.join(", ")}.</div>
      ) : (
        <form className="form" onSubmit={enviar}>
          <div className="two">
            <Field label="Arquivo do certificado">
              <input key={campo} className="input" type="file" accept=".pfx,.p12,application/x-pkcs12" onChange={(x) => setArquivo(x.target.files?.[0] ?? null)} />
            </Field>
            <Field label="Senha do certificado">
              <input className="input" type="password" value={senha} autoComplete="off" onChange={(x) => setSenha(x.target.value)} />
            </Field>
          </div>
          {err && <p className="note small" role="alert" style={{ margin: 0 }}>{err}</p>}
          <div><button type="submit" className="btn primary" disabled={busy || !arquivo || !senha}>{busy ? "Enviando" : e.cadastrada ? "Enviar o certificado novo" : "Enviar para a Focus NFe"}</button></div>
        </form>
      )}
    </section>
  );
}

/* ---------------------------------------------------------------- Financeiro, Cobrança */
/** The latest note of each charge given (the screen gives the paid ones), and whether notes can be issued here. Asked
 *  again every 30 s only while a note is queued or processing (it turns into a number on its own), never with no
 *  charge to ask about, and not while the tab is hidden (useData). */
export function useNotasDasCobrancas(ids: number[]) {
  const [andando, setAndando] = useState(false);
  const nf = useData<NotasDasCobrancas>(ids.length ? `/nfse/cobrancas?ids=${ids.join(",")}` : null, andando ? 30000 : 0, true).data;
  useEffect(() => {
    setAndando(!!nf && nf.servidor && nf.pronta && Object.values(nf.notas).some((n) => n.status === "fila" || n.status === "processando"));
  }, [nf]);
  return ids.length ? nf : null;
}

/** Above the paid charges, for whoever works with a CNPJ and can't issue yet: why, and where to set it up. */
export function AvisoNotaFiscal({ nf }: { nf: NotasDasCobrancas }) {
  const acesso = useAcesso();  // the company and its certificate stay with the psychologist (app/equipe.py)
  if (nf.pronta || !nf.perfil_pj) return null;
  if (!nf.servidor) return <div className="note small">{EM_BREVE}</div>;
  // whoever doesn't charge doesn't issue either (NotaDaCobranca): they only see the notes others issue
  if (!acesso.master) return <div className="note small"><b>A clínica atende com CNPJ.</b> Depois que o(a) responsável pela clínica configurar a nota fiscal, {acesso.pode("financeiro_cobrar")
    ? "a NFS-e de cada pagamento sai por aqui." : "a NFS-e de cada pagamento aparece aqui quando for emitida."}</div>;
  return (
    <div className="note brand row wrap" style={{ justifyContent: "space-between" }}>
      <span><b>Você atende com CNPJ.</b> Configure a nota fiscal e emita a NFS-e de cada pagamento por aqui.</span>
      <a className="btn sm primary" href={AJUSTES} onClick={onLink(AJUSTES)}>Configurar nota fiscal</a>
    </div>
  );
}

/** A charge's note, under its state: the chip and what can be done next. A new note only for a paid charge. */
export function NotaDaCobranca({ c, nf }: { c: { id: number; nome?: string; valor: number; descricao: string; status: string }; nf: NotasDasCobrancas }) {
  const act = useAction();
  const toast = useToast();
  const acesso = useAcesso();
  const [cancelar, setCancelar] = useState<NotaFiscal | null>(null);
  const n = nf.notas[String(c.id)];
  // issuing goes with charging; a cancellation stays with the psychologist (app/equipe.py)
  const cobra = acesso.pode("financeiro_cobrar");
  const pode = nf.pronta && c.status === "pago" && cobra;
  if (!n && !pode) return null;
  const emitir = async () => {
    const r = await act(() => api.post<{ nota: NotaFiscal | null; aviso: string }>("/nfse/emitir", { charge_id: c.id }));
    if (r) toast(r.aviso || (r.nota?.status === "erro" ? "A nota não saiu. O motivo está na linha." : "Nota pedida. A Focus NFe confirma em instantes."), !!r.aviso || r.nota?.status === "erro");
  };
  const atualizar = (id: number) => act(() => api.post(`/nfse/notas/${id}/atualizar`, {}));
  return (
    <div className="fin-acoes" style={{ display: "flex", justifyContent: "flex-start", marginTop: 6 }}>
      {!n ? <button type="button" className="btn sm" onClick={emitir}><FileText size={13} />Emitir nota</button> : (
        <>
          <Chip tone={STATUS_NOTA[n.status][1]}>{n.status === "autorizada" && n.numero ? `Nota nº ${n.numero}` : STATUS_NOTA[n.status][0]}</Chip>
          {n.ambiente === "homologacao" && <span className="tiny muted">teste</span>}
          {(n.status === "fila" || n.status === "processando") && cobra && <button type="button" className="btn sm ghost" onClick={() => atualizar(n.id)}>Atualizar</button>}
          {n.status === "autorizada" && (
            <>
              {(n.pdf || n.url) && <a className="small" href={n.pdf || n.url} target="_blank" rel="noopener noreferrer">PDF</a>}
              {acesso.master && <button type="button" className="btn sm ghost" onClick={() => setCancelar(n)}>Cancelar nota</button>}
            </>
          )}
          {(n.status === "erro" || n.status === "cancelada") && pode && <button type="button" className="btn sm" onClick={emitir}>{n.status === "erro" ? "Emitir de novo" : "Emitir nova nota"}</button>}
          {n.status === "erro" && n.erro && <span className="tiny" style={{ color: "var(--bad)", flexBasis: "100%", textAlign: "left", whiteSpace: "normal" }}>{n.erro}</span>}
        </>
      )}
      {cancelar && <CancelarNota n={cancelar} nome={c.nome} onClose={() => setCancelar(null)} />}
    </div>
  );
}

function CancelarNota({ n, nome, onClose }: { n: NotaFiscal; nome?: string; onClose: () => void }) {
  const act = useAction();
  const toast = useToast();
  const [motivo, setMotivo] = useState("");
  const curto = motivo.trim().length < 15;
  const enviar = async () => {
    const r = await act(() => api.post<{ nota: NotaFiscal; aviso: string }>(`/nfse/notas/${n.id}/cancelar`, { justificativa: motivo }));
    if (r) { toast(r.aviso || "Nota cancelada."); onClose(); }
  };
  return (
    <Drawer title={n.numero ? `Cancelar a nota nº ${n.numero}` : "Cancelar a nota"} sub={`${nome ?? n.tomador_nome}, ${money(n.valor, true)}`} onClose={onClose}
      footer={<><button type="button" className="btn ghost" onClick={onClose}>Manter a nota</button><button type="button" className="btn danger" disabled={curto} onClick={enviar}>Cancelar a nota</button></>}>
      <div className="form">
        <Field label="Motivo do cancelamento" hint={`Vai junto com o cancelamento, para a prefeitura. Pelo menos 15 letras${motivo.trim() ? `, você escreveu ${motivo.trim().length}` : ""}.`}>
          <textarea className="input" rows={3} maxLength={255} value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Por exemplo: valor da sessão cobrado errado" autoFocus />
        </Field>
        <p className="small muted" style={{ margin: 0 }}>A prefeitura aceita o cancelamento só por um tempo depois da emissão. O pagamento continua registrado: para desfazer o recebimento, use o menu da cobrança.</p>
      </div>
    </Drawer>
  );
}
