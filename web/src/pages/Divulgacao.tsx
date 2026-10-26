import { useEffect, useMemo, useRef, useState } from "react";
import { CalendarCheck, Copy, Download, Share2, Smartphone } from "lucide-react";
import { useAcesso, useApp } from "../App";
import { api } from "../lib/api";
import { DIAS, dm, monthName, parse } from "../lib/format";
import { navigate, onLink, useLocation } from "../lib/router";
import { PECA_AO_RESPONSAVEL } from "../lib/configuracoes";
import { assinatura, FORMATOS, MODELOS, preencher, proximas, type Formato, type Fundo, type Modelo, type Quem, type Slide } from "../lib/posts";
import { baixar, baixarZip, desenhar, type Assina } from "../lib/desenho";
import { verificar } from "../lib/etica";
import { enderecoPublico, PADRAO } from "../lib/marca";
import { Field, Loading, PageHead, useAction, useAvisoAoSair, useData, useToast } from "../components/ui";
import type { ArtigosLista, Livres, Profile } from "../lib/types";
import { CartaoQr, NoGoogle } from "./Vitrine";

export default function Divulgacao() {
  const loc = useLocation();
  const aba = loc.params.get("aba") ?? "posts";
  const { data: perfil, reload } = useData<Profile>("/profile");
  const { data: arts, error: semArtigos } = useData<ArtigosLista>("/artigos");
  const { marca } = useApp();
  // each published article of the site becomes a post: its title, its strongest sentence and the way to read it
  const deArtigos = useMemo<Modelo[]>(() => (arts?.artigos ?? []).filter((a) => a.status === "publicado").map((a) => ({
    id: `artigo-${a.id}`, nome: a.titulo, grupo: "Seus artigos", formato: "feed" as const, fundo: "cor" as const,
    slides: [
      { layout: "capa" as const, chamada: "Artigo novo", titulo: a.titulo, texto: a.resumo },
      ...(a.post?.frase ? [{ layout: "frase" as const, titulo: a.post.frase }] : []),
      { layout: "capa" as const, chamada: "Leia no site", titulo: "O texto completo está no link da bio" },
    ],
    legenda: a.post?.legenda || `${a.resumo}\n\nLeia o texto completo no link da bio.`,
  })), [arts]);
  const pronto = !!perfil && !!marca && (!!arts || !!semArtigos);
  // on a phone the tabs scroll sideways: the one open is brought into view
  useEffect(() => { if (pronto) document.querySelector('.toggle-row[role="tablist"] .opt.on')?.scrollIntoView({ block: "nearest", inline: "center" }); }, [aba, pronto]);
  if (!perfil || !marca || !pronto) return <Loading />;
  const tabs: [string, string][] = [["posts", "Posts"], ["bio", "Link na bio"], ["cartao", "Cartão e QR code"], ["google", "No Google"], ["calendario", "Datas de saúde mental"]];
  return (
    <>
      <PageHead title="Divulgação" sub="Posts para o Instagram com a cara da sua clínica, a sua página para o link na bio, o cartão com QR code, a página no Google e as datas de saúde mental do ano." />
      <div className="toggle-row" role="tablist" aria-label="Partes da Divulgação">
        {tabs.map(([k, l]) => <button key={k} id={`div-aba-${k}`} type="button" role="tab" aria-selected={aba === k} aria-controls={`div-painel-${k}`} className={`opt ${aba === k ? "on" : ""}`}
          onClick={() => navigate(`/divulgacao${k === "posts" ? "" : `?aba=${k}`}`, true)}>{l}</button>)}
      </div>
      <div id={`div-painel-${aba}`} role="tabpanel" aria-labelledby={`div-aba-${aba}`} className="col" style={{ gap: "inherit", minWidth: 0 }}>
        {aba === "posts" && <Estudio key={loc.params.get("modelo") ?? ""} perfil={perfil} abordagens={marca.abordagens} inicial={loc.params.get("modelo")} extra={deArtigos} />}
        {aba === "bio" && <LinkNaBio perfil={perfil} />}
        {aba === "cartao" && <CartaoQr perfil={perfil} />}
        {aba === "google" && <NoGoogle perfil={perfil} onSalvo={reload} />}
        {aba === "calendario" && <Calendario />}
      </div>
    </>
  );
}

/* ---------------------------------------------------------------- the post studio */
function Estudio({ perfil, abordagens, inicial, extra }: { perfil: Profile; abordagens: string[]; inicial: string | null; extra: Modelo[] }) {
  const toast = useToast();
  const quem: Quem = { nome: perfil.nome, titulo_prof: perfil.titulo_prof, abordagens, nome_consultorio: perfil.nome_consultorio.trim() || perfil.nome, crp: perfil.crp, instagram: perfil.instagram };
  // the consultório's own approaches first; the others stay out of the way
  const modelos = useMemo(() => [...extra, ...MODELOS.filter((m) => !m.abordagem || perfil.abordagens.includes(m.abordagem))], [perfil.abordagens, extra]);
  const grupos = [...new Set(modelos.map((m) => m.grupo))];
  const [id, setId] = useState(inicial && modelos.some((m) => m.id === inicial) ? inicial : modelos[0].id);
  const modelo = modelos.find((m) => m.id === id)!;
  const [slides, setSlides] = useState<Slide[]>([]);
  const [legenda, setLegenda] = useState("");
  const [formato, setFormato] = useState<Formato>("feed");
  const [fundo, setFundo] = useState<Fundo>("cor");
  const [atual, setAtual] = useState(0);
  const [baixando, setBaixando] = useState(false);
  const [celular, setCelular] = useState<{ link: string; qr: string } | null>(null);
  const [enviando, setEnviando] = useState(false);
  const escolher = (m: Modelo) => {
    setId(m.id);
    setSlides(m.slides.map((s) => ({ ...s, chamada: s.chamada && preencher(s.chamada, quem), titulo: preencher(s.titulo, quem), texto: s.texto && preencher(s.texto, quem), itens: s.itens?.map((x) => preencher(x, quem)), cta: s.cta })));
    setLegenda(preencher(m.legenda, quem) + (m.legenda ? "\n\n" : "") + assinatura(quem));
    setFormato(m.formato); setFundo(m.fundo); setAtual(0);
  };
  useEffect(() => { escolher(modelo); }, []);  // eslint-disable-line react-hooks/exhaustive-deps

  const assina: Assina = { nome: perfil.nome, linha: `${perfil.titulo_prof || "Psicologia"}${perfil.crp ? `, CRP ${perfil.crp}` : ""}`, instagram: perfil.instagram, foto: perfil.foto, nome_consultorio: quem.nome_consultorio };
  const cores = { cor: perfil.cor, cor_escura: perfil.cor_escura };
  const slide = slides[atual];
  const mudar = (k: keyof Slide, v: string | string[]) => setSlides(slides.map((s, i) => (i === atual ? { ...s, [k]: v } : s)));
  const texto = slides.map((s) => [s.chamada, s.titulo, s.texto, ...(s.itens ?? []), s.cta].filter(Boolean).join("\n")).join("\n") + "\n" + legenda;
  const avisos = verificar(texto, perfil);

  const renderizar = async () => {
    const out: HTMLCanvasElement[] = [];
    for (let i = 0; i < slides.length; i++) {
      const cv = document.createElement("canvas");
      await desenhar(cv, slides[i], formato, fundo, cores, assina, { i, n: slides.length });
      out.push(cv);
    }
    return out;
  };
  // the images go to the phone, where Instagram is: a link for 30 minutes, opened by the QR code
  const paraCelular = async () => {
    setEnviando(true);
    try {
      const cvs = await renderizar();
      const r = await api.post<{ caminho: string }>("/posts/celular", { imagens: cvs.map((c) => c.toDataURL("image/png")), legenda });
      const link = `${location.origin}${r.caminho}`;
      const { default: QRCode } = await import("qrcode");
      setCelular({ link, qr: await QRCode.toDataURL(link, { width: 360, margin: 1, color: { dark: "#0A101B", light: "#FFFFFF" } }) });
    } catch (e) { toast((e as Error).message, true); } finally { setEnviando(false); }
  };
  // on a phone: straight to the share sheet (Instagram is one of the options)
  const noCelular = typeof navigator !== "undefined" && "canShare" in navigator && /Android|iPhone|iPad/i.test(navigator.userAgent);
  const compartilhar = async () => {
    try {
      const cvs = await renderizar();
      const files = await Promise.all(cvs.map((c, i) => new Promise<File>((ok, no) => c.toBlob((b) => (b ? ok(new File([b], `${perfil.slug}-${i + 1}.png`, { type: "image/png" })) : no(new Error("imagem"))), "image/png"))));
      if (navigator.canShare?.({ files })) await navigator.share({ files, text: legenda });
      else toast("Este navegador não compartilha imagens. Use Baixar.", true);
    } catch { /* closed the share sheet */ }
  };
  // the "open slots" posts filled from the agenda: the real free times of the next two weeks
  const usarLivres = async () => {
    try {
      const d = await api.get<Livres>("/livres?dias=14&publico=1");  // with the booking lead time: a post is read later
      const porDia = new Map<string, string[]>();
      for (const x of d.livres) porDia.set(x.slice(0, 10), [...(porDia.get(x.slice(0, 10)) ?? []), x]);
      const hora = (x: string) => (x.slice(14, 16) === "00" ? `${Number(x.slice(11, 13))}h` : `${Number(x.slice(11, 13))}h${x.slice(14, 16)}`);
      const itens = [...porDia.entries()].slice(0, 4).map(([dia, hs]) => {
        const nomes = hs.map(hora);
        const lista = nomes.length > 4 ? `${nomes.slice(0, 3).join(", ")} e mais ${nomes.length - 3}`
          : nomes.length > 1 ? `${nomes.slice(0, -1).join(", ")} e ${nomes[nomes.length - 1]}` : nomes[0];
        return `${DIAS[parse(dia).getDay()][0].toUpperCase()}${DIAS[parse(dia).getDay()].slice(1)}, ${dm(dia)}: ${lista}`;
      });
      if (!itens.length) { toast("A agenda não tem horários livres nas próximas duas semanas.", true); return; }
      mudar("itens", itens);
      toast("Horários livres da sua agenda no post. Confira antes de publicar.");
    } catch (e) { toast((e as Error).message, true); }
  };

  // a carousel on a computer is one .zip (the browser would ask about several downloads); on a phone, the images
  // one by one, for the gallery
  const baixarTudo = async () => {
    setBaixando(true);
    try {
      if (slides.length > 1 && !noCelular) {
        const cvs = await renderizar();
        await baixarZip(cvs.map((cv, i) => ({ cv, nome: `${perfil.slug}-${id}-${i + 1}.png` })), `${perfil.slug}-${id}.zip`);
        toast(`As ${slides.length} imagens foram baixadas num arquivo .zip, na ordem do carrossel.`);
        return;
      }
      const cv = document.createElement("canvas");
      for (let i = 0; i < slides.length; i++) {
        await desenhar(cv, slides[i], formato, fundo, cores, assina, { i, n: slides.length });
        await baixar(cv, `${perfil.slug}-${id}${slides.length > 1 ? `-${i + 1}` : ""}.png`);
      }
      toast(slides.length > 1 ? `${slides.length} imagens baixadas, na ordem do carrossel.` : "Imagem baixada.");
    } catch (e) { toast((e as Error).message, true); } finally { setBaixando(false); }
  };
  if (!slide) return <Loading />;

  return (
    <div className="estudio">
      {/* on a phone and a tablet, a list of 25 models in a scrolling box shows three: one field to choose from instead */}
      <label className="field modelos-select">
        <span>Modelo</span>
        <select className="input" value={id} onChange={(ev) => escolher(modelos.find((m) => m.id === ev.target.value)!)}>
          {grupos.map((g) => <optgroup key={g} label={g}>{modelos.filter((m) => m.grupo === g).map((m) => <option key={m.id} value={m.id}>{m.nome}</option>)}</optgroup>)}
        </select>
      </label>
      <nav className="modelos card" aria-label="Modelos">
        {grupos.map((g) => (
          <div key={g} className="col" style={{ gap: 2 }}>
            <span className="tiny muted" style={{ padding: "8px 10px 2px" }}>{g}</span>
            {modelos.filter((m) => m.grupo === g).map((m) => (
              <button key={m.id} type="button" aria-pressed={m.id === id} onClick={() => escolher(m)}>
                <span>{m.nome}</span><span className="tiny muted">{m.slides.length > 1 ? `carrossel, ${m.slides.length}` : FORMATOS[m.formato].nome.toLowerCase()}</span>
              </button>
            ))}
          </div>
        ))}
      </nav>

      <section className="card col" style={{ gap: 14 }}>
        <div className="row wrap" style={{ gap: 12, justifyContent: "space-between", alignItems: "flex-end" }}>
          <div className="col" style={{ gap: 4 }}>
            <span className="small muted" id="formato-t">Formato</span>
            <div className="toggle-row" role="group" aria-labelledby="formato-t">
              {(Object.keys(FORMATOS) as Formato[]).map((f) => <button key={f} type="button" title={FORMATOS[f].dica} aria-pressed={formato === f} className={`opt ${formato === f ? "on" : ""}`} onClick={() => setFormato(f)}>{FORMATOS[f].nome}</button>)}
            </div>
          </div>
          <div className="col" style={{ gap: 4 }}>
            <span className="small muted" id="fundo-t">Fundo</span>
            <div className="toggle-row" role="group" aria-labelledby="fundo-t">
              {([["claro", "Claro"], ["cor", "Na cor da clínica"], ["escuro", "Escuro"]] as const).map(([f, l]) => <button key={f} type="button" aria-pressed={fundo === f} className={`opt ${fundo === f ? "on" : ""}`} onClick={() => setFundo(f)}>{l}</button>)}
            </div>
          </div>
        </div>
        {slides.length > 1 && (
          <div className="miniaturas" role="group" aria-label="Imagens do carrossel">
            {slides.map((s, i) => <Previa key={i} s={s} formato={formato} fundo={fundo} cores={cores} assina={assina} pos={{ i, n: slides.length }} mini ativo={i === atual} onClick={() => setAtual(i)} />)}
          </div>
        )}
        <div className="estudio-ed">
          <div className="form">
            {slides.length > 1 && <b className="small">Imagem {atual + 1} de {slides.length}</b>}
            {slide.chamada !== undefined && <Field label="Chamada"><input className="input" value={slide.chamada} maxLength={60} onChange={(e) => mudar("chamada", e.target.value)} /></Field>}
            <Field label={slide.layout === "frase" ? "Frase" : "Título"}><textarea className="input" rows={3} value={slide.titulo} maxLength={220} onChange={(e) => mudar("titulo", e.target.value)} /></Field>
            {slide.itens && <Field label={slide.layout === "agenda" ? "Horários" : "Itens"} hint="Um por linha."><textarea className="input" rows={4} value={slide.itens.join("\n")} onChange={(e) => mudar("itens", e.target.value.split("\n"))} /></Field>}
            {slide.layout === "agenda" && <div><button type="button" className="btn sm" onClick={usarLivres}><CalendarCheck size={14} />Usar os horários livres da agenda</button></div>}
            {slide.texto !== undefined && <Field label="Texto"><textarea className="input" rows={3} value={slide.texto} maxLength={300} onChange={(e) => mudar("texto", e.target.value)} /></Field>}
            {slide.cta !== undefined && <Field label="Botão"><input className="input" value={slide.cta} maxLength={50} onChange={(e) => mudar("cta", e.target.value)} /></Field>}
          </div>
          <div className="col" style={{ gap: 10, alignItems: "center" }}>
            <Previa s={slide} formato={formato} fundo={fundo} cores={cores} assina={assina} pos={{ i: atual, n: slides.length }} />
            <button type="button" className="btn primary" disabled={baixando} onClick={baixarTudo}><Download size={16} />{baixando ? "Baixando" : slides.length > 1 ? `Baixar as ${slides.length} imagens${noCelular ? "" : " (.zip)"}` : "Baixar imagem"}</button>
            {noCelular ? <button type="button" className="btn" onClick={compartilhar}><Share2 size={16} />Compartilhar no celular</button>
              : <button type="button" className="btn" disabled={enviando} onClick={paraCelular}><Smartphone size={16} />{enviando ? "Preparando" : "Mandar para o celular"}</button>}
            <span className="tiny muted">{FORMATOS[formato].dica}, PNG.</span>
            {celular && (
              <div className="celular-qr card col" style={{ gap: 8, alignItems: "center" }} role="status">
                <img src={celular.qr} alt="QR code para abrir os posts no celular" width={180} height={180} />
                <span className="small" style={{ textAlign: "center" }}>Aponte a câmera do celular. As imagens e a legenda abrem lá, prontas para o Instagram.</span>
                <span className="tiny muted" style={{ wordBreak: "break-all", textAlign: "center" }}>{celular.link}</span>
                <span className="tiny muted">O link vale por 30 minutos.</span>
                <button type="button" className="btn sm ghost" onClick={() => setCelular(null)}>Fechar</button>
              </div>
            )}
          </div>
        </div>
        <Field label="Legenda" hint="A assinatura com o CRP já vai no fim.">
          <textarea className="input" rows={6} value={legenda} onChange={(e) => setLegenda(e.target.value)} />
        </Field>
        <div className="row wrap">
          <button type="button" className="btn" onClick={async () => { try { await navigator.clipboard.writeText(legenda); toast("Legenda copiada. No Instagram, é só colar."); } catch { toast("Selecione o texto da legenda e copie.", true); } }}><Copy size={15} />Copiar legenda</button>
          <span className="small muted">{legenda.length} de 2.200 caracteres</span>
        </div>
        <div className={`etica ${avisos.some((a) => a.grave) ? "ruim" : avisos.length ? "atencao" : "ok"}`} role="status">
          <b>{avisos.length === 0 ? "Nada no texto vai contra as regras de publicidade do CFP." : avisos.some((a) => a.grave) ? "Revise antes de publicar" : "Pode publicar, com um cuidado"}</b>
          {avisos.length > 0 && <ul>{avisos.map((a) => <li key={a.texto}>{a.texto}</li>)}</ul>}
          <span className="tiny">Leitura automática das palavras do post, pelo Código de Ética (art. 20) e pelas resoluções do CFP. Não substitui o seu julgamento.</span>
        </div>
      </section>
    </div>
  );
}

function Previa({ s, formato, fundo, cores, assina, pos, mini, ativo, onClick }: {
  s: Slide; formato: Formato; fundo: Fundo; cores: { cor: string; cor_escura: string }; assina: Assina; pos: { i: number; n: number }; mini?: boolean; ativo?: boolean; onClick?: () => void;
}) {
  const cv = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const t = window.setTimeout(() => { if (cv.current) desenhar(cv.current, s, formato, fundo, cores, assina, pos); }, mini ? 120 : 30);
    return () => window.clearTimeout(t);
  }, [s, formato, fundo, cores.cor, cores.cor_escura, assina.foto, assina.instagram, assina.linha, pos.i, pos.n, mini]);  // eslint-disable-line react-hooks/exhaustive-deps
  const el = <canvas ref={cv} className={mini ? "post-mini" : "post-previa"} role="img" aria-label={`Prévia: ${s.titulo}`} />;
  return mini ? <button type="button" className={`mini ${ativo ? "on" : ""}`} aria-pressed={ativo} onClick={onClick}>{el}</button> : el;
}

/* ---------------------------------------------------------------- the link in bio */
function LinkNaBio({ perfil }: { perfil: Profile }) {
  const act = useAction();
  const toast = useToast();
  const [f, setF] = useState({ instagram: perfil.instagram, aceitando: !!perfil.aceitando, mostrar_whatsapp: !!perfil.mostrar_whatsapp, titulo_prof: perfil.titulo_prof as string,
    mostrar_horarios: !!perfil.mostrar_horarios });
  // what was last saved: the links on this tab (and the other tabs) ask before leaving what changed unsaved
  const [salvo, setSalvo] = useState(() => JSON.stringify(f));
  useAvisoAoSair(JSON.stringify(f) !== salvo, true);
  const [versao, setVersao] = useState(0);
  const qr = useRef<HTMLCanvasElement>(null);
  const link = enderecoPublico(perfil.slug, perfil.dominio);
  useEffect(() => {
    import("qrcode").then(({ default: QRCode }) => qr.current && QRCode.toCanvas(qr.current, link, { width: 520, margin: 2, color: { dark: perfil.cor_escura || PADRAO.cor_escura, light: "#FFFFFF" } }))
      .catch(() => {});
  }, [link, perfil.cor_escura]);
  const fone = perfil.telefone.replace(/\D/g, "");
  const ir = (para: string, texto: string) => <a href={para} onClick={onLink(para)}>{texto}</a>;
  const master = useAcesso().master;  // the WhatsApp is in the psychologist's own profile
  return (
    <div className="grid g-wide" style={{ alignItems: "start" }}>
      <section className="card col" style={{ gap: 16 }}>
        <div className="col" style={{ gap: 4 }}>
          <h2 className="h3">A sua página, para o link na bio</h2>
          <p className="small muted">Quem toca no link vê a sua clínica e deixa o nome e o WhatsApp. Quem escolhe um horário aparece em {ir("/agenda?aba=pedidos", "Agenda, Pedidos de horário")}; quem só deixa o contato entra na {ir("/pacientes?aba=espera", "lista de espera")}. Nos dois casos, chega um aviso na Visão geral.</p>
        </div>
        <div className="invite-link"><div className="code">{link}</div>
          <button type="button" className="btn" onClick={async () => { try { await navigator.clipboard.writeText(link); toast("Link copiado. No Instagram: Editar perfil, Links, Adicionar link."); } catch { toast("Selecione o link e copie.", true); } }}>Copiar</button></div>
        <div className="form">
          <Field label="Seu Instagram" hint="Aparece na página e no canto de cada post.">
            <div className="row" style={{ gap: 6 }}><span className="muted">@</span><input className="input" value={f.instagram} maxLength={30} onChange={(e) => setF({ ...f, instagram: e.target.value.replace(/^@/, "") })} placeholder="seu.perfil" /></div>
          </Field>
          <Field label="Como você assina" hint="Vai nos posts junto do CRP, como pede a Resolução CFP 03/2007.">
            <select className="input" value={f.titulo_prof} onChange={(e) => setF({ ...f, titulo_prof: e.target.value })}>
              <option value="">Escolha</option><option value="Psicóloga">Psicóloga</option><option value="Psicólogo">Psicólogo</option>
            </select>
          </Field>
          <label className="row" style={{ gap: 10, fontSize: 14 }}>
            <input type="checkbox" className="switch" checked={f.aceitando} onChange={(e) => setF({ ...f, aceitando: e.target.checked })} />
            <span>Estou com horários para novos pacientes<span className="hint" style={{ display: "block" }}>{f.aceitando ? "O botão da página diz \"Quero marcar uma conversa\"." : "O botão diz \"Entrar na lista de espera\"."}</span></span>
          </label>
          <label className="row" style={{ gap: 10, fontSize: 14 }}>
            <input type="checkbox" className="switch" checked={f.mostrar_horarios} disabled={!f.aceitando} onChange={(e) => setF({ ...f, mostrar_horarios: e.target.checked })} />
            <span>Mostrar os horários livres<span className="hint" style={{ display: "block" }}>{f.aceitando
              ? <>Quem chega escolhe um horário das próximas duas semanas, com pelo menos {perfil.antecedencia_agendamento} horas de antecedência. Você confirma com um clique em {ir("/agenda?aba=pedidos", "Agenda, Pedidos de horário")}.</>
              : "Só com horários para novos pacientes."}</span></span>
          </label>
          <label className="row" style={{ gap: 10, fontSize: 14 }}>
            <input type="checkbox" className="switch" checked={f.mostrar_whatsapp} disabled={fone.length < 10} onChange={(e) => setF({ ...f, mostrar_whatsapp: e.target.checked })} />
            <span>Mostrar um botão do WhatsApp da clínica<span className="hint" style={{ display: "block" }}>{fone.length < 10 ? (master ? <>Cadastre o WhatsApp em {ir("/configuracoes", "Configurações, Perfil profissional")}.</> : `Falta o WhatsApp da clínica. ${PECA_AO_RESPONSAVEL}`) : perfil.telefone}</span></span>
          </label>
          <div><button type="button" className="btn primary" onClick={async () => { if (await act(() => api.put("/profile", f), "Página atualizada.")) { setSalvo(JSON.stringify(f)); setVersao((v) => v + 1); } }}>Salvar</button></div>
        </div>
        <div className="row wrap" style={{ gap: 18, alignItems: "flex-start" }}>
          <canvas ref={qr} className="qr" aria-label="QR code da sua página" />
          <div className="col" style={{ gap: 8, flex: "1 1 200px" }}>
            <b>QR code da página</b>
            <span className="small muted">Para um post ou um stories. Leva direto para a sua página. O cartão de visita e o cartão digital, com o QR, ficam em {ir("/divulgacao?aba=cartao", "Cartão e QR code")}.</span>
            <div className="row wrap">
              <button type="button" className="btn sm" onClick={() => qr.current && baixar(qr.current, `${perfil.slug}-qr.png`)}><Download size={14} />Baixar QR</button>
              <button type="button" className="btn sm ghost" onClick={() => navigate("/divulgacao?aba=cartao", true)}>Fazer o cartão</button>
            </div>
          </div>
        </div>
      </section>
      <section className="col" style={{ gap: 8, alignItems: "center", position: "sticky", top: 90 }}>
        <div className="tela-celular"><iframe key={versao} src={`/c/${perfil.slug}`} title="Como a sua página aparece no celular" /></div>
        <a className="small" href={`/c/${perfil.slug}`} target="_blank" rel="noreferrer">Abrir numa aba</a>
      </section>
    </div>
  );
}

/* ---------------------------------------------------------------- the year's dates */
function Calendario() {
  const { ov } = useApp();
  const hoje = ov ? parse(ov.agora) : new Date();
  const lista = proximas(hoje);
  return (
    <section className="card flush">
      <div className="card-h" style={{ padding: "16px 20px 0" }}><h2 className="h3">Datas de saúde mental</h2><span className="small muted">as próximas primeiro</span></div>
      <ul className="list calendario">
        {lista.map((c) => {
          const dias = Math.round((c.data.getTime() - new Date(hoje.getFullYear(), hoje.getMonth(), hoje.getDate()).getTime()) / 86400000);
          const quando = c.dia ? `${c.dia} de ${monthName(c.mes - 1)}, ${DIAS[c.data.getDay()]}` : `o mês de ${monthName(c.mes - 1)}`;
          return (
            <li key={c.id}>
              <div className="col grow" style={{ gap: 1 }}>
                <b style={{ fontWeight: 500 }}>{c.nome}</b>
                <span className="small muted">{quando}. {c.sobre}</span>
              </div>
              <span className="small muted" style={{ whiteSpace: "nowrap" }}>{dias <= 0 ? (c.dia ? "hoje" : "este mês") : dias < 45 ? `em ${dias} dias` : ""}</span>
              <div className="row wrap" style={{ gap: 6, justifyContent: "flex-end" }}>
                <button type="button" className="btn sm" onClick={() => navigate(`/divulgacao?modelo=${c.id}`)}>Criar o post</button>
                <button type="button" className="btn sm ghost" onClick={() => navigate(`/site?aba=artigos&ideia=${encodeURIComponent(c.nome)}&pontos=${encodeURIComponent(c.sobre)}`)}>Escrever artigo</button>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
