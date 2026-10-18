/** Meu site: the consultório's own site (app/meusite.py) and its articles (app/artigos.py), on the psychologist's side.
 *  The AI makes the first draft from three short steps; the psychologist turns sections on and off, puts them in order,
 *  rewrites any of them (by hand or asking the AI), sees the draft beside it and publishes when ready. */
import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowDown, ArrowLeft, ArrowUp, Bold, Check, Copy, ExternalLink, Heading2, List, Monitor, Pencil, Plus, Smartphone, Sparkles, Trash2, Undo2, X } from "lucide-react";
import { useApp } from "../App";
import { api } from "../lib/api";
import { hm, parse } from "../lib/format";
import { navigate, onLink, useLocation } from "../lib/router";
import { proximas } from "../lib/posts";
import { capaComoImagem, desenharCapa, fotoComoCapa } from "../lib/capaArtigo";
import { verificar } from "../lib/etica";
import { changed, Chip, Drawer, Field, Loading, PageHead, useAction, useData, useToast, Vazio } from "../components/ui";
import { Cena } from "../components/Desenhos";
import { Corpo } from "../components/Corpo";
import type { Marca } from "../lib/marca";
import type { Artigo, ArtigosLista, BaseSite, CapaTipo, ItemSite, SecaoSite, SiteEstado, TipoSecao, TomSite } from "../lib/types";

const COM_IA: TipoSecao[] = ["sobre", "como", "temas", "primeira", "perguntas", "contato"];
const PEDIDOS = ["Mais curto", "Mais acolhedor", "Mais simples", "Outra versão"];
const TONS: Record<TomSite, string> = { acolhedor: "Caloroso e gentil", direto: "Claro e objetivo", leve: "Leve e próximo" };
const DE_ONDE: Partial<Record<TipoSecao, string>> = {
  horarios: "Os horários vêm da sua agenda. Para eles aparecerem, ligue Horários livres em Divulgação, Link na bio.",
  equipe: "A equipe vem de Configurações, Personalizar com IA, em Equipe.",
  espaco: "As fotos do espaço vêm de Configurações, Personalizar com IA.",
  artigos: "Mostra os três artigos publicados mais recentes. Escreva na aba Artigos.",
  onde: "O endereço vem de Divulgação, No Google, quando você atende presencialmente.",
};
const ancora = (t: TipoSecao) => (t === "capa" ? "inicio" : t);
const quando = (s: string) => { const d = parse(s); return `${d.getDate()}/${d.getMonth() + 1} às ${hm(s)}`; };

export default function MeuSite() {
  const loc = useLocation();
  const seg = loc.path.split("/").filter(Boolean);
  if (seg[1] === "artigos" && seg[2]) return <EditorArtigo key={seg[2]} id={Number(seg[2])} />;
  const aba = loc.params.get("aba") === "artigos" ? "artigos" : "site";
  return (
    <>
      <PageHead title="Meu site" sub="O site do seu consultório: a IA monta a base com o que você conta, você ajusta cada seção e publica. E os artigos, que levam o site ao Google." />
      <div className="toggle-row" role="tablist">
        {([["site", "Site"], ["artigos", "Artigos"]] as const).map(([k, l]) => (
          <button key={k} type="button" role="tab" aria-selected={aba === k} className={`opt ${aba === k ? "on" : ""}`}
            onClick={() => navigate(k === "site" ? "/site" : "/site?aba=artigos", true)}>{l}</button>
        ))}
      </div>
      {aba === "site" ? <AbaSite /> : <AbaArtigos ideia={loc.params.get("ideia")} />}
    </>
  );
}

/* ================================================================ the site */
function AbaSite() {
  const { data } = useData<SiteEstado>("/site");
  const [e, setE] = useState<SiteEstado | null>(null);
  const [montar, setMontar] = useState(false);
  useEffect(() => { if (data) setE(data); }, [data]);
  if (!e) return <Loading />;
  if (!e.rascunho || montar) return <Assistente e={e} onPronto={(n) => { setE(n); setMontar(false); }} onVoltar={e.rascunho ? () => setMontar(false) : undefined} />;
  return <EditorSite e={e} setE={setE} onMontar={() => setMontar(true)} />;
}

/** Chips to choose from, and one of the psychologist's own. */
function Escolhas({ opcoes, valor, set, max, outro, rotulo }: { opcoes: string[]; valor: string[]; set: (v: string[]) => void; max: number; outro?: string; rotulo: string }) {
  const [novo, setNovo] = useState("");
  const todas = [...opcoes, ...valor.filter((v) => !opcoes.includes(v))];
  const alternar = (x: string) => set(valor.includes(x) ? valor.filter((v) => v !== x) : valor.length < max ? [...valor, x] : valor);
  const somar = (ev: FormEvent) => { ev.preventDefault(); const t = novo.trim(); if (t && !valor.includes(t) && valor.length < max) set([...valor, t]); setNovo(""); };
  return (
    <div className="col" style={{ gap: 10 }}>
      <div className="pz-fichas" role="group" aria-label={rotulo}>
        {todas.map((x) => <button key={x} type="button" className="pz-ficha" aria-pressed={valor.includes(x)} onClick={() => alternar(x)}>{x}</button>)}
      </div>
      {outro && (
        <form className="row" style={{ gap: 8 }} onSubmit={somar}>
          <input className="input" value={novo} maxLength={40} onChange={(ev) => setNovo(ev.target.value)} placeholder={outro} aria-label={outro} />
          <button type="submit" className="btn sm" disabled={!novo.trim()}><Plus size={14} />Somar</button>
        </form>
      )}
    </div>
  );
}

const PASSOS = [
  ["Sobre você", "Fale do seu jeito. A IA usa as suas palavras e não inventa formação, números ou métodos."],
  ["Quem você atende", "Escolha quantos quiser. Se faltar algum, escreva e some."],
  ["Do seu jeito", "O tom dos textos e alguns detalhes práticos que entram nas perguntas frequentes."],
];

function Assistente({ e, onPronto, onVoltar }: { e: SiteEstado; onPronto: (n: SiteEstado) => void; onVoltar?: () => void }) {
  const { marca } = useApp();
  const toast = useToast();
  const salvo = e.rascunho?.base;
  const [b, setB] = useState<BaseSite>({ sobre_voce: salvo?.sobre_voce || marca?.apresentacao || "", publico: salvo?.publico ?? [], temas: salvo?.temas ?? [],
    tom: salvo?.tom ?? "acolhedor", reembolso: salvo?.reembolso ?? null, idiomas: salvo?.idiomas ?? [], link: salvo?.link ?? "" });
  const [passo, setPasso] = useState(0);
  const [trabalhando, setTrabalhando] = useState<"ia" | "modelo" | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const restam = e.cota.por_mes - e.cota.usados_mes;
  const montar = async (comIa: boolean) => {
    setTrabalhando(comIa ? "ia" : "modelo"); setErro(null);
    try {
      const r = await api.post<SiteEstado>(comIa ? "/site/ia" : "/site/padrao", { base: b });
      toast(comIa ? "Rascunho pronto. Revise cada seção e publique quando quiser." : "Rascunho pronto, feito com o seu cadastro. Ajuste os textos com as suas palavras.");
      changed();
      onPronto(r);
    } catch (x) { setErro((x as Error).message); } finally { setTrabalhando(null); }
  };
  if (trabalhando === "ia") return <Trabalhando link={!!b.link} />;
  return (
    <section className="card assistente-site" aria-labelledby="assistente-t">
      <div className="assistente-topo">
        <Cena nome="inicio-endereco" className="cena-lado" />
        <div className="col" style={{ gap: 4 }}>
          <span className="contexto">Passo {passo + 1} de 3</span>
          <h2 id="assistente-t">{passo === 0 && !e.rascunho ? "Seu site, pronto em alguns minutos" : PASSOS[passo][0]}</h2>
          <p className="small muted" style={{ margin: 0 }}>{passo === 0 && !e.rascunho ? "Três passos curtos. A IA escreve a base, com a sua cara, e você revisa tudo antes de publicar." : PASSOS[passo][1]}</p>
        </div>
      </div>
      <ol className="assistente-passos" aria-hidden>{PASSOS.map(([t], i) => <li key={t} className={i === passo ? "on" : i < passo ? "feito" : ""}>{i < passo ? <Check size={13} /> : <b>{i + 1}</b>}<span>{t}</span></li>)}</ol>
      {passo === 0 && (
        <div className="form">
          <Field label="Como você se apresentaria numa primeira conversa?" hint="Formação, como chegou à psicologia, como trabalha, o que mais gosta no seu trabalho.">
            <textarea className="input" rows={7} maxLength={2000} value={b.sobre_voce} onChange={(ev) => setB({ ...b, sobre_voce: ev.target.value })}
              placeholder="Sou psicóloga formada pela UFMG, com especialização em terapia cognitivo-comportamental. Atendo adultos, principalmente pessoas que vivem com ansiedade e cansaço no trabalho." />
          </Field>
          <Field label="Tem um site antigo? (opcional)" hint="A IA lê os textos dele para aproveitar o que já existe. Só o site: Instagram e LinkedIn não abrem para leitura.">
            <input className="input" inputMode="url" maxLength={300} value={b.link} onChange={(ev) => setB({ ...b, link: ev.target.value })} placeholder="seusite.com.br" />
          </Field>
        </div>
      )}
      {passo === 1 && (
        <div className="form">
          <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}>
            <span>Para quem</span>
            <Escolhas opcoes={e.opcoes.publicos} valor={b.publico} set={(publico) => setB({ ...b, publico })} max={8} rotulo="Para quem" outro="Outro público" />
          </fieldset>
          <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}>
            <span>Temas com que você trabalha</span>
            <Escolhas opcoes={e.opcoes.temas} valor={b.temas} set={(temas) => setB({ ...b, temas })} max={12} rotulo="Temas" outro="Outro tema" />
          </fieldset>
        </div>
      )}
      {passo === 2 && (
        <div className="form">
          <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}>
            <span>O tom dos textos</span>
            <div className="tons-site" role="radiogroup" aria-label="O tom dos textos">
              {(Object.keys(TONS) as TomSite[]).map((t) => (
                <button key={t} type="button" role="radio" aria-checked={b.tom === t} className={`tom-site ${b.tom === t ? "on" : ""}`} onClick={() => setB({ ...b, tom: t })}>
                  <b>{e.opcoes.tons[t]}</b><span className="small muted">{TONS[t]}</span>
                </button>
              ))}
            </div>
          </fieldset>
          <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}>
            <span>Você emite recibo para reembolso do plano de saúde?</span>
            <div className="toggle-row" role="radiogroup" aria-label="Recibo para reembolso">
              {([[true, "Sim"], [false, "Não"], [null, "Prefiro não dizer"]] as const).map(([v, l]) => (
                <button key={l} type="button" role="radio" aria-checked={b.reembolso === v} className={`opt ${b.reembolso === v ? "on" : ""}`} onClick={() => setB({ ...b, reembolso: v })}>{l}</button>
              ))}
            </div>
          </fieldset>
          <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}>
            <span>Também atende em outro idioma? (opcional)</span>
            <Escolhas opcoes={e.opcoes.idiomas} valor={b.idiomas} set={(idiomas) => setB({ ...b, idiomas })} max={6} rotulo="Idiomas" />
          </fieldset>
        </div>
      )}
      {erro && <p className="note" role="alert" style={{ background: "var(--bad-soft)", borderColor: "transparent", color: "var(--bad)" }}>{erro}</p>}
      <div className="row wrap assistente-acoes">
        {passo > 0 ? <button type="button" className="btn" onClick={() => setPasso(passo - 1)}>Voltar</button>
          : onVoltar ? <button type="button" className="btn ghost" onClick={onVoltar}>Cancelar</button> : null}
        <div className="grow" />
        {passo < 2 ? <button type="button" className="btn primary" onClick={() => setPasso(passo + 1)}>Continuar</button> : (
          <>
            <button type="button" className="btn" disabled={!!trabalhando} onClick={() => montar(false)}>{trabalhando === "modelo" ? "Montando" : "Montar sem IA"}</button>
            <button type="button" className="btn brand" disabled={!e.ia || restam <= 0 || !!trabalhando} onClick={() => montar(true)}><Sparkles size={16} />Montar meu site com IA</button>
          </>
        )}
      </div>
      {passo === 2 && (
        <p className="tiny muted" style={{ margin: 0 }}>
          {!e.ia ? "A IA ainda não foi ligada neste servidor: o modelo sem IA usa o seu cadastro. " : restam > 0 ? `Você tem ${restam} de ${e.cota.por_mes} pedidos de IA para o site este mês. ` : "Os pedidos de IA deste mês acabaram: voltam no dia 1º. "}
          A IA segue as regras de divulgação do CFP: não fala de preço, não promete resultado e não usa depoimentos. Nada vai ao ar antes de você publicar.
        </p>
      )}
    </section>
  );
}

const ETAPAS = ["Lendo o que você contou", "Escrevendo o Sobre mim e o Como eu trabalho", "Organizando os temas e a primeira conversa", "Montando as perguntas frequentes", "Conferindo as regras do CFP"];

function Trabalhando({ link }: { link: boolean }) {
  const etapas = link ? ["Lendo o seu site antigo", ...ETAPAS] : ETAPAS;
  const [i, setI] = useState(0);
  useEffect(() => { const t = window.setInterval(() => setI((x) => Math.min(x + 1, etapas.length - 1)), 7000); return () => window.clearInterval(t); }, [etapas.length]);
  return (
    <section className="card trabalhando-ia" aria-live="polite" aria-busy="true">
      <Cena nome="caderno" />
      <h2>Montando o seu site</h2>
      <ol>{etapas.map((x, k) => <li key={x} className={k < i ? "feito" : k === i ? "agora" : ""}>{k < i ? <Check size={14} /> : <i />}{x}</li>)}</ol>
      <p className="tiny muted">Leva cerca de um minuto. Pode ficar nesta tela.</p>
    </section>
  );
}

function resumoSecao(s: SecaoSite, m: Marca | null): string {
  const corta = (t?: string) => (t ? (t.length > 90 ? `${t.slice(0, 88).replace(/\s+\S*$/, "")}...` : t) : "");
  switch (s.tipo) {
    case "capa": return corta(s.frase || m?.frase) || "Nome, foto, frase e CRP";
    case "sobre": case "como": case "contato": return corta(s.texto) || "Sem texto ainda";
    case "temas": return s.itens?.map((i) => i.titulo).join(", ") || "Nenhum tema ainda";
    case "primeira": return `${s.passos?.length ?? 0} passos`;
    case "perguntas": return `${s.itens?.length ?? 0} perguntas`;
    case "horarios": return m?.mostrar_horarios ? "Os horários livres da sua agenda" : "Os horários livres estão escondidos na página";
    case "equipe": return Array.isArray(m?.equipe) && m.equipe.length ? `${m.equipe.length} ${m.equipe.length === 1 ? "pessoa" : "pessoas"}` : "Sem equipe cadastrada: não aparece";
    case "espaco": {
      const fotos = Array.isArray(m?.galeria) ? m.galeria : [];  // the profile's own row carries it as text: only the list counts
      return fotos.length ? `${fotos.length} ${fotos.length === 1 ? "foto" : "fotos"}` : "Sem fotos ainda: não aparece";
    }
    case "artigos": return "Os artigos publicados mais recentes";
    case "onde": return m?.endereco ? [m.endereco.logradouro, m.endereco.bairro].filter(Boolean).join(", ") : "Só online: não aparece";
  }
}

function EditorSite({ e, setE, onMontar }: { e: SiteEstado; setE: (n: SiteEstado) => void; onMontar: () => void }) {
  const { marca } = useApp();
  const act = useAction();
  const [editando, setEditando] = useState<TipoSecao | null>(null);
  const [versao, setVersao] = useState(0);
  const [foco, setFoco] = useState("");
  const [avisosIa, setAvisosIa] = useState<string[]>(e.avisos_ia ?? []);
  const d = e.rascunho!;
  const atualizar = (r: SiteEstado, tipo?: TipoSecao) => { setE(r); setFoco(tipo ? ancora(tipo) : ""); setVersao((v) => v + 1); };
  // the switch and the arrows answer at once; the server's answer then confirms (or the list goes back as it was)
  const salvar = async (secoes: SecaoSite[], tipo?: TipoSecao) => {
    setE({ ...e, rascunho: { ...d, secoes } });
    const r = await act(() => api.put<SiteEstado>("/site", { secoes }));
    if (r) atualizar(r, tipo); else setE(e);
  };
  const mover = (i: number, dir: -1 | 1) => {
    const xs = [...d.secoes], j = i + dir;
    if (j < 1 || j >= xs.length) return;
    [xs[i], xs[j]] = [xs[j], xs[i]];
    void salvar(xs, xs[j].tipo);
  };
  const ligar = (i: number) => void salvar(d.secoes.map((s, k) => (k === i ? { ...s, ligada: !s.ligada } : s)), d.secoes[i].tipo);
  const publicar = async () => { const r = await act(() => api.post<SiteEstado>("/site/publicar", {}), e.no_ar ? "Mudanças publicadas." : "Site publicado. Já está no ar."); if (r) setE(r); };
  const tirar = async () => {
    if (!window.confirm("Tirar o site do ar? A página volta ao formato simples, e o rascunho continua aqui.")) return;
    const r = await act(() => api.post<SiteEstado>("/site/tirar", {}), "O site saiu do ar. A página voltou ao formato simples.");
    if (r) setE(r);
  };
  const status = e.no_ar ? (e.pendente ? "No ar, com mudanças não publicadas" : "No ar") : "Rascunho, ainda não publicado";
  const avisos = [...new Set([...avisosIa, ...e.avisos])];
  return (
    <div className="editor-site">
      <div className="col" style={{ gap: 14, minWidth: 0 }}>
        <section className="card col site-status" style={{ gap: 10, alignItems: "center", textAlign: "center" }}>
          <Chip tone={e.no_ar && !e.pendente ? "ok" : e.no_ar ? "warn" : "outline"} dot>{status}</Chip>
          <a className="small site-endereco" href={e.url} target="_blank" rel="noopener noreferrer">{e.url.replace(/^https?:\/\//, "")}</a>
          {e.editado_em && <span className="tiny muted">Salvo {quando(e.editado_em)}</span>}
          <div className="row wrap" style={{ gap: 8, justifyContent: "center" }}>
            <button type="button" className="btn brand" disabled={e.no_ar && !e.pendente} onClick={publicar}>{e.no_ar ? "Publicar as mudanças" : "Publicar o site"}</button>
            {e.no_ar && <a className="btn" href={e.url} target="_blank" rel="noopener noreferrer"><ExternalLink size={15} />Abrir o site</a>}
            <button type="button" className="btn ghost" onClick={onMontar}><Sparkles size={15} />Montar de novo</button>
            {e.no_ar && <button type="button" className="btn ghost" onClick={tirar}>Tirar do ar</button>}
          </div>
        </section>
        {avisos.length > 0 && (
          <section className="card col avisos-site" aria-label="Avisos">
            <div className="row" style={{ justifyContent: "space-between" }}>
              <b className="small">{e.no_ar && !e.pendente ? "Pontos para revisar" : "Revise antes de publicar"}</b>
              {avisosIa.length > 0 && <button type="button" className="icon-btn" aria-label="Fechar os avisos da IA" onClick={() => setAvisosIa([])}><X size={16} /></button>}
            </div>
            <ul>{avisos.map((a) => <li key={a} className="small">{a}</li>)}</ul>
          </section>
        )}
        <section className="card col" style={{ gap: 12 }} aria-labelledby="secoes-t">
          <div className="col" style={{ gap: 2 }}>
            <h2 className="h3" id="secoes-t">Seções</h2>
            <span className="small muted">Ligue, desligue e mude a ordem. A capa abre o site e sempre mostra o seu nome e o CRP.</span>
          </div>
          <ol className="secoes-site">
            {d.secoes.map((s, i) => (
              <li key={s.tipo} className={s.ligada ? "" : "desligada"}>
                {i === 0 ? <span className="secao-fixa" title="A capa fica sempre no começo">1</span> : (
                  <span className="secao-ordem">
                    <button type="button" className="icon-btn" aria-label={`Subir ${e.nomes[s.tipo]}`} disabled={i === 1} onClick={() => mover(i, -1)}><ArrowUp size={15} /></button>
                    <button type="button" className="icon-btn" aria-label={`Descer ${e.nomes[s.tipo]}`} disabled={i === d.secoes.length - 1} onClick={() => mover(i, 1)}><ArrowDown size={15} /></button>
                  </span>
                )}
                <button type="button" className="secao-nome" onClick={() => setEditando(s.tipo)}>
                  <b>{s.tipo === "capa" ? "Capa" : s.titulo || e.nomes[s.tipo]}</b>
                  <span className="small muted">{resumoSecao(s, marca)}</span>
                </button>
                {i > 0 && <input type="checkbox" className="switch" checked={s.ligada} onChange={() => ligar(i)} aria-label={`Mostrar ${e.nomes[s.tipo]} no site`} />}
                <button type="button" className="btn sm" onClick={() => setEditando(s.tipo)} aria-label={`Editar ${e.nomes[s.tipo]}`}><Pencil size={14} /><span className="hide-sm">Editar</span></button>
              </li>
            ))}
          </ol>
        </section>
        {d.pautas.length > 0 && (
          <section className="card col" style={{ gap: 10 }} aria-labelledby="pautas-t">
            <div className="col" style={{ gap: 2 }}>
              <h2 className="h3" id="pautas-t">Ideias de artigos</h2>
              <span className="small muted">A partir dos seus temas. Artigos levam o site ao Google e ajudam quem procura ajuda a te conhecer.</span>
            </div>
            <ul className="pautas">
              {d.pautas.map((p) => (
                <li key={p.titulo}>
                  <div className="col grow" style={{ gap: 2, minWidth: 0 }}><b>{p.titulo}</b>{p.angulo && <span className="small muted">{p.angulo}</span>}</div>
                  <button type="button" className="btn sm" onClick={() => navigate(`/site?aba=artigos&ideia=${encodeURIComponent(p.titulo)}&pontos=${encodeURIComponent(p.angulo)}`)}>Escrever</button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
      <Previa slug={marca?.slug ?? ""} versao={versao} foco={foco} noAr={e.no_ar} pendente={e.pendente} />
      {editando && <EditarSecao key={editando} e={e} tipo={editando} onClose={() => setEditando(null)}
        onSalvo={(r, fechar) => { atualizar(r, editando); if (r.avisos_ia?.length) setAvisosIa(r.avisos_ia); if (fechar) setEditando(null); }} />}
    </div>
  );
}

/** The draft as the patients will see it, in a phone or on a computer. Only the psychologist sees it (?site=rascunho). */
function Previa({ slug, versao, foco, noAr, pendente }: { slug: string; versao: number; foco: string; noAr: boolean; pendente: boolean }) {
  const [disp, setDisp] = useState<"celular" | "computador">("celular");
  const caixa = useRef<HTMLDivElement>(null);
  const [larg, setLarg] = useState(400);
  useEffect(() => {
    const el = caixa.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setLarg(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const tema = document.documentElement.dataset.theme;
  const escuro = tema ? tema === "dark" : window.matchMedia("(prefers-color-scheme: dark)").matches;
  const src = `/c/${slug}?site=rascunho&tema=${escuro ? "escuro" : "claro"}&v=${versao}${foco ? `#${foco}` : ""}`;
  const base = disp === "celular" ? 390 : 1280, alto = disp === "celular" ? 760 : 860;
  const escala = Math.min(1, Math.max(0.2, larg / base));
  return (
    <aside className="previa-site" aria-label="Prévia do site">
      <div className="row wrap" style={{ justifyContent: "space-between", gap: 8 }}>
        <b className="small">{noAr && !pendente ? "Prévia do site" : "Prévia do rascunho"}</b>
        <div className="toggle-row" role="radiogroup" aria-label="Ver em">
          <button type="button" role="radio" aria-checked={disp === "celular"} className={`opt ${disp === "celular" ? "on" : ""}`} onClick={() => setDisp("celular")}><Smartphone size={14} />Celular</button>
          <button type="button" role="radio" aria-checked={disp === "computador"} className={`opt ${disp === "computador" ? "on" : ""}`} onClick={() => setDisp("computador")}><Monitor size={14} />Computador</button>
        </div>
      </div>
      <div className="previa-caixa" ref={caixa}>
        <div className={`moldura ${disp}`} style={{ width: base * escala, height: alto * escala }}>
          {slug && <iframe key={src} title="Prévia do site" src={src} style={{ width: base, height: alto, transform: `scale(${escala})` }} />}
        </div>
      </div>
      <p className="tiny muted" style={{ margin: 0, textAlign: "center" }}>
        {!noAr ? "Só você vê o rascunho. Ele vai ao ar quando você publicar." : pendente ? "Só você vê as mudanças. Elas vão ao ar quando você publicar."
          : "Igual ao site no ar. O que você mudar fica no rascunho até publicar."}
      </p>
    </aside>
  );
}

/** Cards with a title and a text (or a question and its answer): add, remove and move. */
function ItensEditor({ itens, set, max, chaves, rotulos, novo }: {
  itens: ItemSite[]; set: (v: ItemSite[]) => void; max: number; chaves: ["titulo" | "pergunta", "texto" | "resposta"]; rotulos: [string, string]; novo: string;
}) {
  const [k1, k2] = chaves;
  const mudar = (i: number, k: keyof ItemSite, v: string) => set(itens.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
  const mover = (i: number, dir: -1 | 1) => { const xs = [...itens]; [xs[i], xs[i + dir]] = [xs[i + dir], xs[i]]; set(xs); };
  return (
    <div className="col" style={{ gap: 10 }}>
      {itens.map((it, i) => (
        <div key={i} className="item-site">
          <div className="row" style={{ justifyContent: "space-between", gap: 6 }}>
            <span className="tiny muted">{rotulos[0]} {i + 1}</span>
            <span className="row" style={{ gap: 0 }}>
              <button type="button" className="icon-btn" aria-label="Subir" disabled={i === 0} onClick={() => mover(i, -1)}><ArrowUp size={14} /></button>
              <button type="button" className="icon-btn" aria-label="Descer" disabled={i === itens.length - 1} onClick={() => mover(i, 1)}><ArrowDown size={14} /></button>
              <button type="button" className="icon-btn" aria-label="Tirar" onClick={() => set(itens.filter((_, j) => j !== i))}><Trash2 size={14} /></button>
            </span>
          </div>
          <input className="input" aria-label={`${rotulos[0]} ${i + 1}`} maxLength={k1 === "pergunta" ? 120 : 60} value={it[k1] ?? ""} onChange={(ev) => mudar(i, k1, ev.target.value)} />
          <textarea className="input" aria-label={`${rotulos[1]} ${i + 1}`} rows={2} maxLength={k2 === "resposta" ? 500 : 240} value={it[k2] ?? ""} onChange={(ev) => mudar(i, k2, ev.target.value)} placeholder={rotulos[1]} />
        </div>
      ))}
      {itens.length < max && <div><button type="button" className="btn sm" onClick={() => set([...itens, { [k1]: "", [k2]: "" }])}><Plus size={14} />{novo}</button></div>}
    </div>
  );
}

function EditarSecao({ e, tipo, onClose, onSalvo }: { e: SiteEstado; tipo: TipoSecao; onClose: () => void; onSalvo: (r: SiteEstado, fechar: boolean) => void }) {
  const { marca } = useApp();
  const toast = useToast();
  const act = useAction();
  const [s, setS] = useState<SecaoSite>(() => e.rascunho!.secoes.find((x) => x.tipo === tipo)!);
  const [antes, setAntes] = useState<SecaoSite | null>(null);
  const [pedido, setPedido] = useState("");
  const [refazendo, setRefazendo] = useState(false);
  const nome = e.nomes[tipo];
  const avisos = e.avisos.filter((a) => a.startsWith(`Em ${nome},`));
  const restam = e.cota.por_mes - e.cota.usados_mes;
  const comS = (secoes: SecaoSite[]) => secoes.map((x) => (x.tipo === tipo ? s : x));
  const salvar = async () => {
    const r = await act(() => api.put<SiteEstado>("/site", { secoes: comS(e.rascunho!.secoes) }), "Seção salva.");
    if (r) onSalvo(r, true);
  };
  const refazer = async (p: string) => {
    if (!p.trim()) return;
    setRefazendo(true);
    try {
      // the AI starts from the words on the screen: they are saved first
      await api.put("/site", { secoes: comS(e.rascunho!.secoes) });
      const r = await api.post<SiteEstado>("/site/ia/secao", { tipo, pedido: p });
      setAntes(s);
      setS(r.rascunho!.secoes.find((x) => x.tipo === tipo)!);
      setPedido("");
      onSalvo(r, false);
      toast("Pronto. Confira o texto novo; se preferir, volte ao anterior.");
    } catch (x) { toast((x as Error).message, true); } finally { setRefazendo(false); }
  };
  const texto = (k: "texto" | "intro", rotulo: string, limite: number, linhas = 6, hint?: string) => (
    <Field label={rotulo} hint={hint ?? `${(s[k] ?? "").length} de ${limite} caracteres.`}>
      <textarea className="input" rows={linhas} maxLength={limite} value={s[k] ?? ""} onChange={(ev) => setS({ ...s, [k]: ev.target.value })} />
    </Field>
  );
  const titulo = <Field label="Título da seção"><input className="input" maxLength={60} value={s.titulo ?? ""} onChange={(ev) => setS({ ...s, titulo: ev.target.value })} /></Field>;
  return (
    <Drawer title={tipo === "capa" ? "Capa" : nome} onClose={onClose}
      sub={tipo === "capa" ? "Abre o site com o seu nome, foto e CRP." : DE_ONDE[tipo] ?? "O que aparece nesta seção do site."}
      footer={<><button type="button" className="btn" onClick={onClose}>Fechar</button><button type="button" className="btn primary" onClick={salvar} disabled={refazendo}>Salvar</button></>}>
      <div className="form">
        {tipo === "capa" && (
          <Field label="Frase embaixo do nome" hint={`Diz quem você atende e como. Vazia, usa a frase do consultório${marca?.frase ? `: "${marca.frase}"` : ""}.`}>
            <input className="input" maxLength={140} value={s.frase ?? ""} onChange={(ev) => setS({ ...s, frase: ev.target.value })} placeholder="Psicoterapia para adultos, online" />
          </Field>
        )}
        {tipo !== "capa" && titulo}
        {tipo === "sobre" && (
          <>
            {texto("texto", "Texto", 1500, 9)}
            <Field label="Formação (uma por linha, opcional)" hint="Só o que você tem de fato: graduação, especializações, cursos.">
              <textarea className="input" rows={4} value={(s.formacao ?? []).join("\n")} onChange={(ev) => setS({ ...s, formacao: ev.target.value.split("\n").slice(0, 8) })} />
            </Field>
            {!marca?.foto_psi && <p className="tiny muted" style={{ margin: 0 }}>Uma foto sua aparece ao lado do texto. Envie em Configurações, Consultório.</p>}
          </>
        )}
        {tipo === "como" && (
          <>
            {texto("texto", "Texto", 1200, 6)}
            <span className="small" style={{ fontWeight: 600 }}>Como funcionam as sessões</span>
            <ItensEditor itens={s.itens ?? []} set={(itens) => setS({ ...s, itens })} max={4} chaves={["titulo", "texto"]} rotulos={["Item", "Explicação"]} novo="Somar um item" />
          </>
        )}
        {tipo === "temas" && (
          <>
            {texto("intro", "Introdução (opcional)", 300, 2)}
            <ItensEditor itens={s.itens ?? []} set={(itens) => setS({ ...s, itens })} max={8} chaves={["titulo", "texto"]} rotulos={["Tema", "Em uma ou duas frases (opcional)"]} novo="Somar um tema" />
          </>
        )}
        {tipo === "primeira" && (
          <ItensEditor itens={s.passos ?? []} set={(passos) => setS({ ...s, passos: passos as { titulo: string; texto: string }[] })} max={4} chaves={["titulo", "texto"]} rotulos={["Passo", "Explicação"]} novo="Somar um passo" />
        )}
        {tipo === "perguntas" && (
          <ItensEditor itens={s.itens ?? []} set={(itens) => setS({ ...s, itens })} max={8} chaves={["pergunta", "resposta"]} rotulos={["Pergunta", "Resposta"]} novo="Somar uma pergunta" />
        )}
        {tipo === "contato" && texto("texto", "Convite", 300, 3)}
        {avisos.length > 0 && <div className="note small" style={{ background: "var(--warn-soft)", borderColor: "transparent" }}>{avisos.map((a) => <p key={a} style={{ margin: 0 }}>{a}</p>)}</div>}
        {COM_IA.includes(tipo) && e.ia && (
          <div className="refazer-ia col" style={{ gap: 8 }}>
            <b className="small row" style={{ gap: 6 }}><Sparkles size={14} />Pedir à IA para reescrever</b>
            <div className="pz-fichas">{PEDIDOS.map((p) => <button key={p} type="button" className="pz-ficha" disabled={refazendo || restam <= 0} onClick={() => refazer(p)}>{p}</button>)}</div>
            <form className="row" style={{ gap: 8 }} onSubmit={(ev) => { ev.preventDefault(); void refazer(pedido); }}>
              <input className="input" maxLength={300} value={pedido} onChange={(ev) => setPedido(ev.target.value)} placeholder="Ou diga como: fale mais de casais" aria-label="O que mudar" />
              <button type="submit" className="btn sm" disabled={refazendo || restam <= 0 || !pedido.trim()}>Pedir</button>
            </form>
            <span className="tiny muted">{refazendo ? "A IA está reescrevendo esta seção..." : restam > 0 ? `Você tem ${restam} de ${e.cota.por_mes} pedidos de IA para o site este mês.` : "Os pedidos de IA deste mês acabaram."}</span>
            {antes && <div><button type="button" className="btn sm ghost" onClick={() => { setS(antes); setAntes(null); }}><Undo2 size={14} />Voltar ao texto anterior</button></div>}
          </div>
        )}
      </div>
    </Drawer>
  );
}

/* ================================================================ the articles */
function AbaArtigos({ ideia }: { ideia: string | null }) {
  const { ov } = useApp();
  const loc = useLocation();
  const { data } = useData<ArtigosLista>("/artigos");
  const act = useAction();
  const [escrever, setEscrever] = useState<{ ideia: string; pontos: string } | null>(ideia ? { ideia, pontos: loc.params.get("pontos") ?? "" } : null);
  if (!data) return <Loading />;
  const restam = data.cota.por_mes - data.cota.usados_mes;
  const novo = async () => { const a = await act(() => api.post<Artigo>("/artigos", { titulo: "Artigo sem título" })); if (a) navigate(`/site/artigos/${a.id}`); };
  const datas = proximas(ov ? parse(ov.agora) : new Date()).slice(0, 3);
  return (
    <div className="artigos-psi">
      <section className="card col" style={{ gap: 14 }} aria-labelledby="artigos-t">
        <div className="row wrap" style={{ justifyContent: "space-between", gap: 10 }}>
          <div className="col" style={{ gap: 2 }}>
            <h2 className="h3" id="artigos-t">Seus artigos</h2>
            <span className="small muted">{data.ia ? (restam > 0 ? `Você tem ${restam} de ${data.cota.por_mes} pedidos de IA para artigos este mês.` : "Os pedidos de IA deste mês acabaram: voltam no dia 1º.") : "Escreva do seu jeito: a IA ainda não foi ligada neste servidor."}</span>
          </div>
          <div className="row wrap" style={{ gap: 8 }}>
            <button type="button" className="btn" onClick={novo}><Pencil size={15} />Escrever do zero</button>
            {data.ia && <button type="button" className="btn brand" disabled={restam <= 0} onClick={() => setEscrever({ ideia: "", pontos: "" })}><Sparkles size={15} />Escrever com IA</button>}
          </div>
        </div>
        {data.artigos.length === 0 ? (
          <Vazio cena="caderno" titulo="Nenhum artigo ainda" compacto>
            Artigos ajudam quem procura ajuda a te conhecer e levam o seu site ao Google. Comece por uma das ideias ao lado, ou pela sua.
          </Vazio>
        ) : (
          <ul className="lista-artigos">
            {data.artigos.map((a) => (
              <li key={a.id}>
                <a href={`/site/artigos/${a.id}`} onClick={onLink(`/site/artigos/${a.id}`)}>
                  {a.capa_url ? <img src={a.capa_url} alt="" loading="lazy" /> : <span className="sem-capa" aria-hidden />}
                  <span className="col grow" style={{ gap: 2, minWidth: 0 }}>
                    <b className="ellipsis">{a.titulo}</b>
                    <span className="small muted">{a.status === "publicado" && a.publicado_em ? `Publicado em ${quando(a.publicado_em)}` : `Rascunho, editado em ${quando(a.atualizado_em)}`}. {a.leitura} min de leitura</span>
                  </span>
                  <Chip tone={a.status === "publicado" ? "ok" : "outline"}>{a.status === "publicado" ? "No ar" : "Rascunho"}</Chip>
                </a>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="card col" style={{ gap: 12 }} aria-labelledby="ideias-t">
        <div className="col" style={{ gap: 2 }}>
          <h2 className="h3" id="ideias-t">Ideias para escrever</h2>
          <span className="small muted">Dos seus temas e das próximas datas de saúde mental.</span>
        </div>
        <ul className="pautas">
          {data.pautas.map((p) => (
            <li key={p.titulo}>
              <div className="col grow" style={{ gap: 2, minWidth: 0 }}><b>{p.titulo}</b>{p.angulo && <span className="small muted">{p.angulo}</span>}</div>
              <button type="button" className="btn sm" disabled={!data.ia || restam <= 0} onClick={() => setEscrever({ ideia: p.titulo, pontos: p.angulo })}>Escrever</button>
            </li>
          ))}
          {datas.map((c) => (
            <li key={c.id}>
              <div className="col grow" style={{ gap: 2, minWidth: 0 }}><b>{c.nome}</b><span className="small muted">{c.sobre}</span></div>
              <button type="button" className="btn sm" disabled={!data.ia || restam <= 0} onClick={() => setEscrever({ ideia: `${c.nome}: ${c.sobre}`, pontos: "" })}>Escrever</button>
            </li>
          ))}
        </ul>
        {data.pautas.length === 0 && <p className="tiny muted" style={{ margin: 0 }}>Monte o site com IA, na aba Site, para receber ideias a partir dos temas com que você trabalha.</p>}
      </section>
      {escrever && <EscreverComIA inicial={escrever} cota={data.cota} onClose={() => setEscrever(null)} />}
    </div>
  );
}

const TAMANHOS = [["curto", "Curto", "uns 2 minutos de leitura"], ["medio", "Médio", "uns 4 minutos"], ["longo", "Longo", "uns 5 minutos"]] as const;

function EscreverComIA({ inicial, cota, onClose }: { inicial: { ideia: string; pontos: string }; cota: { por_mes: number; usados_mes: number }; onClose: () => void }) {
  const toast = useToast();
  const [f, setF] = useState({ ideia: inicial.ideia, pontos: inicial.pontos, publico: "", tamanho: "medio" });
  const [escrevendo, setEscrevendo] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const enviar = async (ev: FormEvent) => {
    ev.preventDefault();
    setEscrevendo(true); setErro(null);
    try {
      const a = await api.post<Artigo>("/artigos/ia", f);
      toast(a.avisos_ia?.length ? a.avisos_ia[0] : "Rascunho pronto. Revise, ajuste com as suas palavras e publique.");
      changed();
      navigate(`/site/artigos/${a.id}`);
    } catch (x) { setErro((x as Error).message); setEscrevendo(false); }
  };
  return (
    <Drawer title="Escrever com IA" sub="A IA escreve um rascunho com o seu tom e a sua abordagem. Você revisa tudo antes de publicar." onClose={onClose}
      footer={<><button type="button" className="btn" onClick={onClose}>Cancelar</button><button type="submit" form="escrever-ia" className="btn brand" disabled={escrevendo || !f.ideia.trim()}><Sparkles size={15} />{escrevendo ? "Escrevendo" : "Escrever o rascunho"}</button></>}>
      <form id="escrever-ia" className="form" onSubmit={enviar}>
        <Field label="Sobre o que é o artigo?"><input className="input" required maxLength={300} value={f.ideia} onChange={(ev) => setF({ ...f, ideia: ev.target.value })} placeholder="Ansiedade antes de dormir" autoFocus /></Field>
        <Field label="O que você quer que ele diga? (opcional)" hint="Pontos, exemplos do dia a dia, o que costuma explicar nas sessões. Números e pesquisas, só se você der a fonte.">
          <textarea className="input" rows={5} maxLength={1200} value={f.pontos} onChange={(ev) => setF({ ...f, pontos: ev.target.value })} />
        </Field>
        <Field label="Para quem? (opcional)"><input className="input" maxLength={120} value={f.publico} onChange={(ev) => setF({ ...f, publico: ev.target.value })} placeholder="Adultos que trabalham muito" /></Field>
        <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}>
          <span>Tamanho</span>
          <div className="toggle-row" role="radiogroup" aria-label="Tamanho">
            {TAMANHOS.map(([k, l, d]) => <button key={k} type="button" role="radio" aria-checked={f.tamanho === k} title={d} className={`opt ${f.tamanho === k ? "on" : ""}`} onClick={() => setF({ ...f, tamanho: k })}>{l}</button>)}
          </div>
        </fieldset>
        {escrevendo && <p className="small muted" aria-live="polite" style={{ margin: 0 }}>Escrevendo o rascunho. Leva uns trinta segundos.</p>}
        {erro && <p className="note" role="alert" style={{ background: "var(--bad-soft)", borderColor: "transparent", color: "var(--bad)" }}>{erro}</p>}
        <p className="tiny muted" style={{ margin: 0 }}>Este rascunho usa 1 dos {cota.por_mes - cota.usados_mes} pedidos de IA que você ainda tem para artigos este mês. A IA segue as regras do CFP: sem promessa de resultado, sem diagnóstico do leitor, sem números inventados, e com o CVV quando o tema pede.</p>
      </form>
    </Drawer>
  );
}

/* ---------------------------------------------------------------- one article */
function CapaPrevia({ a, marca }: { a: Artigo; marca: Marca | null }) {
  const cv = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (!cv.current || !marca) return;
    const t = window.setTimeout(() => {
      void desenharCapa(cv.current!, { titulo: a.titulo, tema: a.temas[0] ?? "", nome_consultorio: marca.nome_consultorio, cor: marca.cor, cor_escura: marca.cor_escura, foto: marca.foto, foto_tipo: marca.foto_tipo });
    }, 250);
    return () => window.clearTimeout(t);
  }, [a.titulo, a.temas, marca]);
  return <canvas ref={cv} className="capa-artigo-previa" aria-label="A arte da capa" />;
}

function EditorArtigo({ id }: { id: number }) {
  const { marca } = useApp();
  const { data, error } = useData<Artigo>(`/artigos/${id}`);
  const toast = useToast();
  const act = useAction();
  const [a, setA] = useState<Artigo | null>(null);
  const [mudou, setMudou] = useState(false);
  const [salvo, setSalvo] = useState<string | null>(null);
  const [antes, setAntes] = useState<Artigo["antes"] | null>(null);
  const [revisando, setRevisando] = useState(false);
  const [pedido, setPedido] = useState("");
  const [enviandoFoto, setEnviandoFoto] = useState(false);
  const corpoRef = useRef<HTMLTextAreaElement>(null);
  const timer = useRef(0);
  const ultimo = useRef<Artigo | null>(null);
  ultimo.current = a;
  useEffect(() => { if (data && !ultimo.current) setA(data); }, [data]);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  if (error) return <div className="card"><Vazio cena="pagina-nao-encontrada" titulo="Artigo não encontrado" acao={<a className="btn" href="/site?aba=artigos" onClick={onLink("/site?aba=artigos")}>Ver os artigos</a>}>{error}</Vazio></div>;
  if (!a || !marca) return <Loading />;
  const publicado = a.status === "publicado";
  const textos = (x: Artigo) => ({ titulo: x.titulo, resumo: x.resumo, corpo: x.corpo ?? "", temas: x.temas });
  const gravar = async (campos: Partial<Artigo>) => {
    const r = await api.patch<Artigo>(`/artigos/${id}`, campos);
    setA((x) => x && { ...x, slug: r.slug, avisos: r.avisos, leitura: r.leitura, atualizado_em: r.atualizado_em, capa: r.capa, capa_url: r.capa_url, capa_de: r.capa_de, capa_tipo: r.capa_tipo, status: r.status });
    setSalvo(hm(r.atualizado_em));
    return r;
  };
  // a draft saves itself as it is written; one on the air only when the psychologist saves (the site shows it at once)
  const mudar = (campos: Partial<Artigo>) => {
    setA({ ...a, ...campos });
    setMudou(true);
    if (publicado) return;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => { const x = ultimo.current; if (x) gravar(textos(x)).then(() => setMudou(false), (e: Error) => toast(e.message, true)); }, 900);
  };
  /** The art cover is drawn again when the title changed since it was made. */
  const garantirCapa = async (x: Artigo) => {
    if (x.capa_tipo !== "arte" || (x.capa && x.capa_de === x.titulo)) return;
    const dados = await capaComoImagem({ titulo: x.titulo, tema: x.temas[0] ?? "", nome_consultorio: marca.nome_consultorio, cor: marca.cor, cor_escura: marca.cor_escura, foto: marca.foto, foto_tipo: marca.foto_tipo });
    const img = await api.post<{ id: string }>("/personalizar/imagens", { papel: "artigo", dados });
    await gravar({ capa: img.id, capa_de: x.titulo });
  };
  const salvarTudo = async () => {
    window.clearTimeout(timer.current);
    const r = await act(async () => { await gravar(textos(a)); if (publicado) await garantirCapa(a); }, publicado ? "Alterações no ar." : "Salvo.");
    if (r !== null) setMudou(false);
  };
  const publicar = async () => {
    window.clearTimeout(timer.current);
    const r = await act(async () => {
      await gravar(textos(a));
      await garantirCapa(a);
      return api.post<Artigo>(`/artigos/${id}/publicar`, {});
    }, "Artigo publicado no seu site.");
    if (r) { setA((x) => x && { ...x, status: r.status, publicado_em: r.publicado_em }); setMudou(false); changed(); }
  };
  const despublicar = async () => {
    const r = await act(() => api.post<Artigo>(`/artigos/${id}/despublicar`, {}), "O artigo saiu do ar. Continua aqui como rascunho.");
    if (r) setA((x) => x && { ...x, status: r.status });
  };
  const apagar = async () => {
    if (!window.confirm(`Apagar "${a.titulo}"? Não tem como desfazer.`)) return;
    if (await act(() => api.del(`/artigos/${id}`), "Artigo apagado.") !== null) navigate("/site?aba=artigos");
  };
  const revisar = async (p: string) => {
    if (!p.trim()) return;
    setRevisando(true);
    try {
      window.clearTimeout(timer.current);
      await gravar(textos(a));  // the AI starts from the words on the screen
      const r = await api.post<Artigo>(`/artigos/${id}/ia`, { pedido: p });
      setAntes(r.antes ?? null);
      setA(r); setMudou(false); setPedido("");
      toast(r.avisos_ia?.length ? r.avisos_ia[0] : "Pronto. Confira o texto revisado; se preferir, volte ao anterior.");
    } catch (e) { toast((e as Error).message, true); } finally { setRevisando(false); }
  };
  const desfazer = async () => {
    if (!antes) return;
    const r = await act(() => gravar({ titulo: antes.titulo, resumo: antes.resumo, corpo: antes.corpo, temas: antes.temas, post: antes.post }), "Texto anterior de volta.");
    if (r) { setA((x) => x && { ...x, ...antes }); setAntes(null); }
  };
  const capa = async (tipo: CapaTipo) => {
    const r = await act(() => gravar({ capa_tipo: tipo }));
    if (r && tipo === "arte" && publicado) await act(() => garantirCapa({ ...a, capa_tipo: "arte" }));
  };
  const enviarFoto = async (arquivo: File | undefined) => {
    if (!arquivo) return;
    setEnviandoFoto(true);
    try {
      const dados = await fotoComoCapa(arquivo);
      const img = await api.post<{ id: string }>("/personalizar/imagens", { papel: "artigo", dados });
      await gravar({ capa: img.id, capa_tipo: "foto", capa_de: "" });
    } catch (e) { toast((e as Error).message, true); } finally { setEnviandoFoto(false); }
  };
  const inserir = (marcaTexto: string, fim = "", linha = false) => {
    const el = corpoRef.current;
    if (!el) return;
    const { selectionStart: i, selectionEnd: f, value: v } = el;
    let novo: string, pos: number;
    if (linha) { const ini = v.lastIndexOf("\n", i - 1) + 1; novo = v.slice(0, ini) + marcaTexto + v.slice(ini); pos = f + marcaTexto.length; }
    else { novo = v.slice(0, i) + marcaTexto + (v.slice(i, f) || "texto") + fim + v.slice(f); pos = (f > i ? f : i + 5) + marcaTexto.length + fim.length; }
    mudar({ corpo: novo });
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(pos, pos); });
  };
  const raiz = `/c/${marca.slug}`;
  const linkSite = `${raiz}/artigos/${a.slug}${publicado ? "" : "?previa=1"}`;
  const urlPublica = `${location.origin}${raiz}/artigos/${a.slug}`;
  const avisosLocais = verificar(`${a.titulo}\n${a.resumo}\n${a.corpo ?? ""}`, { crp: marca.crp, titulo_prof: marca.titulo_prof ?? "", nome: marca.nome });
  const avisos = [...new Set([...(a.avisos ?? []), ...avisosLocais.map((x) => x.texto)])];
  const copiar = async () => { try { await navigator.clipboard.writeText(urlPublica); toast("Link copiado."); } catch { toast("Não deu para copiar.", true); } };
  return (
    <>
      <div className="row" style={{ marginBottom: 6 }}><a className="linkbtn row" style={{ gap: 4 }} href="/site?aba=artigos" onClick={onLink("/site?aba=artigos")}><ArrowLeft size={14} />Artigos</a></div>
      <PageHead title={a.titulo || "Artigo sem título"} sub={publicado ? `No ar desde ${a.publicado_em ? quando(a.publicado_em) : ""}. ${a.leitura} min de leitura.` : `Rascunho. ${a.leitura} min de leitura.`} />
      <div className="editor-artigo">
        <section className="card form" aria-label="Texto do artigo">
          <Field label="Título" hint={`${a.titulo.length} de 120. O jeito que as pessoas procuram no Google funciona bem.`}>
            <input className="input titulo-artigo" maxLength={120} value={a.titulo} onChange={(ev) => mudar({ titulo: ev.target.value })} />
          </Field>
          <Field label="Resumo" hint={`${a.resumo.length} de 160. Aparece no Google e no cartão do artigo.`}>
            <textarea className="input" rows={2} maxLength={200} value={a.resumo} onChange={(ev) => mudar({ resumo: ev.target.value })} />
          </Field>
          <div className="field">
            <span id="corpo-rotulo">Texto</span>
            <div className="barra-texto" role="toolbar" aria-label="Formatação">
              <button type="button" className="btn sm" onClick={() => inserir("## ", "", true)}><Heading2 size={15} />Subtítulo</button>
              <button type="button" className="btn sm" onClick={() => inserir("- ", "", true)}><List size={15} />Lista</button>
              <button type="button" className="btn sm" onClick={() => inserir("**", "**")}><Bold size={15} />Negrito</button>
            </div>
            <textarea ref={corpoRef} className="input corpo-editor" rows={20} aria-labelledby="corpo-rotulo" value={a.corpo ?? ""} onChange={(ev) => mudar({ corpo: ev.target.value })}
              placeholder={"Comece pelo que a pessoa sente ou pergunta.\n\n## Um subtítulo\n\nParágrafos curtos.\n\n- Um item de lista\n- Outro item"} />
            <span className="hint">"## " no começo da linha faz um subtítulo, "- " um item de lista e **duas estrelas** deixam em negrito.</span>
          </div>
          <Field label="Temas (separe por vírgula)">
            <input className="input" value={a.temas.join(", ")} onChange={(ev) => mudar({ temas: ev.target.value.split(",").map((x) => x.trimStart()).slice(0, 6) })} placeholder="Ansiedade, Sono" />
          </Field>
        </section>
        <aside className="col" style={{ gap: 14, minWidth: 0 }}>
          <section className="card col" style={{ gap: 10 }} aria-labelledby="capa-t">
            <b id="capa-t" className="small">Capa</b>
            <div className="toggle-row" role="radiogroup" aria-label="Capa">
              {([["arte", "Arte com as suas cores"], ["foto", "Foto"], ["nenhuma", "Sem capa"]] as const).map(([k, l]) => (
                <button key={k} type="button" role="radio" aria-checked={a.capa_tipo === k} className={`opt ${a.capa_tipo === k ? "on" : ""}`} onClick={() => capa(k)}>{l}</button>
              ))}
            </div>
            {a.capa_tipo === "arte" && <CapaPrevia a={a} marca={marca} />}
            {a.capa_tipo === "foto" && (
              <>
                {a.capa_url && a.capa_de === "" ? <img className="capa-artigo-previa" src={a.capa_url} alt="A foto da capa" /> : <p className="small muted" style={{ margin: 0 }}>Escolha uma foto horizontal, sem pessoas identificáveis.</p>}
                <label className="btn sm" style={{ alignSelf: "flex-start" }}>{enviandoFoto ? "Enviando" : a.capa_url && a.capa_de === "" ? "Trocar a foto" : "Escolher a foto"}
                  <input type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={(ev) => void enviarFoto(ev.target.files?.[0])} /></label>
              </>
            )}
            <span className="tiny muted">A capa aparece no site e quando alguém compartilha o link no WhatsApp ou no Instagram.</span>
          </section>
          {avisos.length > 0 && (
            <section className="card col avisos-site" aria-label="Avisos do Código de Ética">
              <b className="small">Revise antes de publicar</b>
              <ul>{avisos.map((x) => <li key={x} className="small">{x}</li>)}</ul>
            </section>
          )}
          <section className="card col refazer-ia" style={{ gap: 8 }} aria-labelledby="revisar-t">
            <b id="revisar-t" className="small row" style={{ gap: 6 }}><Sparkles size={14} />Revisar com IA</b>
            <div className="pz-fichas">{["Mais curto", "Linguagem mais simples", "Mais exemplos do dia a dia", "Título mais claro"].map((p) => (
              <button key={p} type="button" className="pz-ficha" disabled={revisando} onClick={() => revisar(p)}>{p}</button>
            ))}</div>
            <form className="row" style={{ gap: 8 }} onSubmit={(ev) => { ev.preventDefault(); void revisar(pedido); }}>
              <input className="input" maxLength={300} value={pedido} onChange={(ev) => setPedido(ev.target.value)} placeholder="Ou diga como" aria-label="O que mudar no artigo" />
              <button type="submit" className="btn sm" disabled={revisando || !pedido.trim()}>Pedir</button>
            </form>
            <span className="tiny muted">{revisando ? "A IA está revisando o artigo..." : publicado ? "O artigo está no ar: a revisão aparece no site assim que fica pronta." : "Conta como um pedido de IA para artigos."}</span>
            {antes && <div><button type="button" className="btn sm ghost" onClick={desfazer}><Undo2 size={14} />Voltar ao texto anterior</button></div>}
          </section>
          <section className="card col" style={{ gap: 8 }} aria-labelledby="levar-t">
            <b id="levar-t" className="small">Levar o artigo adiante</b>
            <div className="row wrap" style={{ gap: 8 }}>
              <a className="btn sm" href={linkSite} target="_blank" rel="noopener noreferrer"><ExternalLink size={14} />{publicado ? "Ver no site" : "Ver a prévia"}</a>
              {publicado && <button type="button" className="btn sm" onClick={copiar}><Copy size={14} />Copiar o link</button>}
              {publicado && <button type="button" className="btn sm" onClick={() => navigate(`/divulgacao?modelo=artigo-${a.id}`)}>Virar post</button>}
            </div>
            {!publicado && <span className="tiny muted">Depois de publicado, o artigo vira post para o Instagram em Divulgação.</span>}
          </section>
        </aside>
      </div>
      <section className="card previa-artigo" aria-label="Prévia do artigo">
        <span className="contexto">Prévia</span>
        <article className="artigo" style={{ padding: 0 }}>
          <h1>{a.titulo}</h1>
          {a.resumo && <p className="artigo-lead">{a.resumo}</p>}
          <Corpo texto={a.corpo ?? ""} />
        </article>
      </section>
      <div className="barra-artigo" role="region" aria-label="Ações do artigo">
        <Chip tone={publicado ? "ok" : "outline"} dot>{publicado ? "No ar" : "Rascunho"}</Chip>
        <span className="tiny muted" aria-live="polite">{mudou ? (publicado ? "Alterações não salvas" : "Salvando...") : salvo ? `Salvo às ${salvo}` : ""}</span>
        <div className="grow" />
        <button type="button" className="btn ghost danger" onClick={apagar}><Trash2 size={15} /><span className="hide-sm">Apagar</span></button>
        {publicado && <button type="button" className="btn" onClick={despublicar}>Tirar do ar</button>}
        {publicado ? <button type="button" className="btn brand" disabled={!mudou} onClick={salvarTudo}>Salvar no site</button>
          : <button type="button" className="btn brand" onClick={publicar}>Publicar</button>}
      </div>
    </>
  );
}
