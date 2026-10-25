import { useEffect, useRef, useState } from "react";
import { Check, X } from "lucide-react";
import { api } from "../lib/api";
import { plural } from "../lib/format";
import { onLink, useLocation } from "../lib/router";
import { Carregando, changed, ErrorBox, PageHead, useConfirmar, useData, useToast } from "../components/ui";
import { Cena } from "../components/Desenhos";
import type { MigDesfeito, Migracao as MigracaoT, MigracaoResumo, MigracoesLista } from "../lib/types";
import { CONTAGENS, dataCurta, PASSOS } from "./migracao/comum";
import { Enviar } from "./migracao/Enviar";
import { Conferir } from "./migracao/Conferir";
import "../migracao.css";

type Passo = "enviar" | "ler" | "conferir" | "importar" | "pronto";
interface Etapa { texto: string; estado: "agora" | "feito" | "erro" }

/** Importar dados: spreadsheets, exports, pages and photos from another system, mapped by the AI and checked by the
 *  psychologist before anything goes in. (frente migração) */
export default function Migracao() {
  const loc = useLocation();
  const inicio = loc.params.get("inicio") === "1";
  const toast = useToast();
  const confirmar = useConfirmar();
  const { data: lista, error, reload } = useData<MigracoesLista>("/migracoes");
  const [m, setMEstado] = useState<MigracaoT | null>(null);
  const mRef = useRef<MigracaoT | null>(null);
  const criando = useRef<Promise<MigracaoT> | null>(null);
  const [passo, setPasso] = useState<Passo>("enviar");
  const [usarIa, setUsarIa] = useState(true);
  const [etapas, setEtapas] = useState<Etapa[]>([]);
  const [avisoIa, setAvisoIa] = useState<{ texto: string; semCota: boolean } | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [desfeito, setDesfeito] = useState<MigDesfeito | null>(null);
  const [abriu, setAbriu] = useState(false);

  const setM = (x: MigracaoT | null) => { mRef.current = x; setMEstado(x); };

  // an import left open (files sent, not imported yet) comes back where it was
  useEffect(() => {
    if (!lista || abriu) return;
    setAbriu(true);
    if (!lista.aberta && lista.ia.restantes <= 0) setUsarIa(false);  // no AI imports left: the choice starts off
    if (lista.aberta) {
      api.get<MigracaoT>(`/migracoes/${lista.aberta}`).then((x) => {
        setM(x);
        setUsarIa(x.usar_ia);
        setPasso(x.status === "conferir" && x.previa ? "conferir" : "enviar");
      }, (e: Error) => toast(e.message, true));
    }
  }, [lista, abriu, toast]);

  const garantir = () => {
    if (mRef.current) return Promise.resolve(mRef.current);
    if (!criando.current) {
      criando.current = api.post<MigracaoT>("/migracoes", { usar_ia: usarIa }).then((x) => { setM(x); return x; });
      criando.current.catch(() => { criando.current = null; });
    }
    return criando.current;
  };

  const nEtapas = useRef(0);
  const marcar = (i: number, estado: Etapa["estado"]) => setEtapas((xs) => xs.map((x, k) => (k === i ? { ...x, estado } : x)));
  const etapa = (texto: string) => {
    const i = nEtapas.current++;
    setEtapas((xs) => [...xs, { texto, estado: "agora" }]);
    return i;
  };

  /** Reading: the code first (always), then, if the psychologist wants it, the AI for the pictures, the PDFs and the
   *  columns in doubt, each as its own request so the screen can say what is happening. */
  const ler = async () => {
    const atual = mRef.current;
    if (!atual) return;
    setAvisoIa(null);
    setPasso("ler");
    setEtapas([{ texto: `Lendo ${plural(atual.arquivos.length, "arquivo", "arquivos")} e conferindo as colunas`, estado: "agora" }]);
    nEtapas.current = 1;
    let x: MigracaoT;
    try {
      x = await api.post<MigracaoT>(`/migracoes/${atual.id}/ler`, { ia: false, usar_ia: usarIa });
      setM(x);
      marcar(0, "feito");
    } catch (e) {
      toast((e as Error).message, true);
      setPasso("enviar");
      return;
    }
    if (usarIa && x.ia.configurada && x.ia.precisa) {
      try {
        for (const aid of x.ia.extrair) {
          if (!x.ia.pode_ler) {  // the reads of one import are over: what is left waits for the next import
            setAvisoIa({ texto: `Esta importação já leu ${plural(x.ia.max_leituras, "arquivo", "arquivos")} com a IA. Importe o que já está aqui e comece outra importação para ler o resto.`, semCota: false });
            break;
          }
          const a = x.arquivos.find((f) => f.id === aid);
          const i = etapa(`Lendo ${a?.tipo === "imagem" ? "a foto" : a?.tipo === "pdf" ? "o PDF" : "o texto"} ${a?.nome ?? ""} com a IA`);
          x = await api.post<MigracaoT>(`/migracoes/${x.id}/arquivos/${aid}/extrair`, {});
          setM(x);
          marcar(i, "feito");
        }
        if (x.ia.duvidas.length && x.ia.pode_mapear) {
          const i = etapa("Pedindo à IA para entender as colunas");
          x = await api.post<MigracaoT>(`/migracoes/${x.id}/ia`, {});
          setM(x);
          marcar(i, "feito");
        } else {
          const i = etapa("Conferindo os números");
          x = await api.post<MigracaoT>(`/migracoes/${x.id}/conferir`, {});
          setM(x);
          marcar(i, "feito");
        }
      } catch (e) {
        setEtapas((xs) => xs.map((s) => (s.estado === "agora" ? { ...s, estado: "erro" } : s)));
        // whatever the AI could not do, what the code read is all there: the review goes on without it
        const depois = await api.get<MigracaoT>(`/migracoes/${x.id}`).catch(() => x);
        setM(depois);
        setAvisoIa(!depois.ia.pode
          ? { texto: "Os pedidos de IA para importação acabaram. O que deu para ler sem a IA está aqui: confira as colunas e importe, ou compre mais pedidos.", semCota: true }
          : { texto: `${(e as Error).message} O que deu para ler sem a IA está aqui.`, semCota: false });
      }
    } else if (usarIa && x.ia.configurada) {
      const i = etapa("Conferindo os números");
      try { x = await api.post<MigracaoT>(`/migracoes/${x.id}/conferir`, {}); setM(x); marcar(i, "feito"); } catch { marcar(i, "erro"); }
    }
    if (usarIa && x.ia.configurada && x.ia.precisa) changed();  // the AI requests left, everywhere they show, count this import
    setPasso("conferir");
  };

  const pedirIa = async () => {
    setUsarIa(true);
    await ler();
  };

  const importar = async () => {
    const atual = mRef.current;
    if (!atual) return;
    setPasso("importar");
    try {
      const x = await api.post<MigracaoT>(`/migracoes/${atual.id}/importar`, {});
      setM(x);
      setDesfeito(null);
      setPasso("pronto");
      reload();
      changed();
      window.scrollTo(0, 0);
    } catch (e) {
      toast((e as Error).message, true);
      setPasso("conferir");
    }
  };

  const desfazer = async (mid: number) => {
    if (!await confirmar({ titulo: "Desfazer esta importação?", confirmar: "Desfazer", cancelar: "Manter a importação", perigo: true,
      texto: "O que ela criou sai da clínica e o que ela completou volta a ser como era. O que você mexeu depois fica." })) return;
    setOcupado(true);
    try {
      const x = await api.post<MigracaoT>(`/migracoes/${mid}/desfazer`, {});
      if (mRef.current?.id === mid) setM(x);
      setDesfeito(x.resultado?.desfeito ?? null);
      const d = x.resultado?.desfeito;  // said here too: undone from the history, the screen shows no summary of it
      toast(d ? `Importação desfeita: ${plural(d.apagados, "registro saiu", "registros saíram")}${d.mantidos ? ` e ${plural(d.mantidos, "mexido depois ficou", "mexidos depois ficaram")}` : ""}.` : "Importação desfeita.");
      reload();
      changed();
    } catch (e) {
      toast((e as Error).message, true);
    } finally {
      setOcupado(false);
    }
  };

  const descartar = async () => {
    const atual = mRef.current;
    if (!atual || !await confirmar({ titulo: "Descartar esta importação?", confirmar: "Descartar", cancelar: "Continuar a importação", perigo: true,
      texto: "Os arquivos enviados são apagados agora e nada entra na clínica. Não dá para desfazer." })) return;
    try {
      await api.del(`/migracoes/${atual.id}`);
      recomecar();
      toast("Importação descartada. Os arquivos foram apagados.");
    } catch (e) {
      toast((e as Error).message, true);
    }
  };

  const recomecar = () => {
    setM(null);
    criando.current = null;
    setEtapas([]);
    setAvisoIa(null);
    setDesfeito(null);
    setPasso("enviar");
    reload();
  };

  if (error && !lista) return <ErrorBox msg={error} retry={reload} />;
  if (!lista) return <Carregando />;
  const idx = PASSOS.indexOf(passo === "enviar" ? "Enviar" : passo === "ler" ? "Ler" : passo === "conferir" ? "Conferir" : passo === "importar" ? "Importar" : "Pronto");

  return (
    <div className="mig">
      <PageHead eyebrow="Clínica" title="Importar dados" sub="Traga pacientes, agenda e finanças de outro sistema ou de planilhas. Você confere tudo antes de entrar." />
      <ol className="mig-passos" aria-label="Etapas da importação">
        {PASSOS.map((p, i) => (
          <li key={p} className={i < idx ? "feita" : i === idx ? "on" : ""} aria-current={i === idx ? "step" : undefined}>
            <span className="n" aria-hidden>{i < idx ? <Check size={12} /> : i + 1}</span><span className="rot">{p}</span>
          </li>
        ))}
      </ol>

      {passo === "enviar" && (
        <Enviar m={m} limites={lista.limites} iaLista={lista.ia} garantir={garantir} setM={setM} usarIa={usarIa} setUsarIa={setUsarIa} onLer={ler}
          inicio={inicio || (!lista.migracoes.length && !m)} />
      )}

      {(passo === "ler" || passo === "importar") && (
        <section className="card trabalhando-ia mig-trabalhando" aria-live="polite" aria-busy="true">
          <Cena nome="caderno" />
          <h2>{passo === "ler" ? "Lendo os seus arquivos" : "Importando"}</h2>
          {passo === "ler" ? (
            <ol>{etapas.map((s) => <li key={s.texto} className={s.estado === "feito" ? "feito" : s.estado === "agora" ? "agora" : "erro"}>
              {s.estado === "feito" ? <Check size={14} /> : s.estado === "erro" ? <X size={14} /> : <i />}{s.texto}</li>)}</ol>
          ) : <p className="small muted">Tudo entra de uma vez. Se algo der errado no meio, nada fica pela metade.</p>}
          <p className="tiny muted">Pode ficar nesta tela.</p>
        </section>
      )}

      {passo === "conferir" && m && (
        <Conferir m={m} setM={setM} ocupado={ocupado} setOcupado={setOcupado} onImportar={importar} onVoltar={() => setPasso("enviar")}
          onDescartar={descartar} avisoIa={avisoIa} onIa={pedirIa} />
      )}

      {passo === "pronto" && m && <Pronto m={m} desfeito={desfeito} ocupado={ocupado} onDesfazer={() => desfazer(m.id)} onNova={recomecar} />}

      {passo !== "ler" && passo !== "importar" && (() => {
        // the import open in the card above is not repeated here, with a second "Desfazer"
        const antes = lista.migracoes.filter((h) => !(passo === "pronto" && h.id === m?.id));
        return antes.length > 0 && <Historico itens={antes} ocupado={ocupado} onDesfazer={desfazer} />;
      })()}
    </div>
  );
}

function Contagem({ c }: { c: Record<string, number> }) {
  const itens = CONTAGENS.filter(([k]) => c[k]);
  if (!itens.length) return <span className="muted">Nada novo</span>;
  return <>{itens.map(([k, um, varios]) => plural(c[k], um, varios)).join(", ")}</>;
}

function Pronto({ m, desfeito, ocupado, onDesfazer, onNova }: { m: MigracaoT; desfeito: MigDesfeito | null; ocupado: boolean; onDesfazer: () => void; onNova: () => void }) {
  const c = m.resultado?.contagem ?? {};
  if (m.status === "desfeita") {
    const d = desfeito ?? m.resultado?.desfeito;
    return (
      <section className="card mig-pronto">
        <h2>Importação desfeita</h2>
        <p className="small muted">
          {d ? `${plural(d.apagados, "registro saiu", "registros saíram")} e ${plural(d.devolvidos, "cadastro voltou", "cadastros voltaram")} a ser como era.` : ""}
          {d && d.mantidos > 0 ? ` ${plural(d.mantidos, "registro mexido", "registros mexidos")} depois da importação ${d.mantidos === 1 ? "ficou" : "ficaram"}${d.exemplos.length ? `, como ${d.exemplos.join(", ")}` : ""}.` : ""}
        </p>
        <button type="button" className="btn primary" onClick={onNova}>Começar outra importação</button>
      </section>
    );
  }
  const links: [string, string, boolean][] = [["/pacientes", "Ver os pacientes", !!(c.pacientes || c.completados)], ["/agenda", "Abrir a agenda", !!(c.sessoes || c.eventos)],
    ["/financeiro", "Ver o financeiro", !!(c.cobrancas || c.custos || c.entradas || c.pagas)], ["/pacientes?aba=espera", "Ver a lista de espera", !!c.lista_espera]];
  return (
    <section className="card mig-pronto" aria-labelledby="mig-pronto-h">
      <Cena nome="atencao-em-dia" />
      <h2 id="mig-pronto-h">Pronto. Seus dados chegaram.</h2>
      <ul className="mig-contagem">
        {CONTAGENS.filter(([k]) => c[k]).map(([k, um, varios]) => <li key={k}><Check size={15} aria-hidden />{plural(c[k], um, varios)}</li>)}
      </ul>
      <div className="row wrap mig-links">
        {links.filter((l) => l[2]).map(([href, rot]) => <a key={href} className="btn" href={href} onClick={onLink(href)}>{rot}</a>)}
      </div>
      <p className="small muted">Os arquivos já foram apagados daqui. Mudou de ideia? Dá para desfazer até {dataCurta(m.desfazer_ate)}, e o que você mexer até lá fica como está.</p>
      <div className="row wrap mig-links">
        <button type="button" className="btn ghost danger" onClick={onDesfazer} disabled={ocupado || !m.pode_desfazer}>Desfazer esta importação</button>
        <button type="button" className="btn" onClick={onNova}>Importar mais arquivos</button>
      </div>
    </section>
  );
}

function Historico({ itens, ocupado, onDesfazer }: { itens: MigracaoResumo[]; ocupado: boolean; onDesfazer: (mid: number) => void }) {
  return (
    <section className="card mig-hist" aria-labelledby="mig-hist-h">
      <div className="card-h"><h2 id="mig-hist-h" className="h3">Importações anteriores</h2></div>
      <ul>
        {itens.map((h) => (
          <li key={h.id}>
            <span className="mig-hist-data">{dataCurta(h.importado_em)}</span>
            <span className="col" style={{ gap: 2, minWidth: 0 }}>
              <span className="small ellipsis">{h.arquivos.map((a) => a.nome).join(", ") || "Sem arquivos"}</span>
              <span className="tiny muted"><Contagem c={h.contagem} /></span>
            </span>
            <span className="tiny muted mig-hist-ia">{h.ia_origem === "gratis" ? "Com IA, grátis" : h.ia_origem === "compra" ? "Com IA, pedido comprado" : "Sem IA"}</span>
            <span className="mig-hist-acao">
              {h.status === "desfeita" ? <span className="tiny muted">Desfeita em {dataCurta(h.desfeito_em)}</span>
                : h.pode_desfazer ? <button type="button" className="btn sm" disabled={ocupado} onClick={() => onDesfazer(h.id)}>Desfazer</button>
                  : <span className="tiny muted">Ficou de vez</span>}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
