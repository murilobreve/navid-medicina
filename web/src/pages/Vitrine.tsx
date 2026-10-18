/** Divulgação, the consultório outside the app: the business card and the digital card with the QR code, and how the
 *  page shows on Google (the address for Maps, the title and description of the result). */
import { useEffect, useRef, useState } from "react";
import { Copy, Download, MapPin, Printer, Share2 } from "lucide-react";
import { api } from "../lib/api";
import { baixar } from "../lib/desenho";
import { desenharCartao, imprimirFolha, type DadosCartao } from "../lib/cartao";
import { enderecoPublico } from "../lib/marca";
import { onLink } from "../lib/router";
import { Field, Loading, useAction, useData, useToast } from "../components/ui";
import { Icone } from "../components/Desenhos";
import type { Busca, Profile } from "../lib/types";

const foneLegivel = (t: string) => { const n = t.replace(/\D/g, ""); return n.length === 11 ? `(${n.slice(0, 2)}) ${n.slice(2, 7)}-${n.slice(7)}` : t; };

/* ---------------------------------------------------------------- the card and the QR code */
export function CartaoQr({ perfil }: { perfil: Profile }) {
  const toast = useToast();
  const url = enderecoPublico(perfil.slug, perfil.dominio);
  const fone = perfil.telefone.replace(/\D/g, "");
  const [com, setCom] = useState({ whatsapp: !!perfil.mostrar_whatsapp && fone.length >= 10, instagram: !!perfil.instagram, local: !!perfil.mostrar_endereco });
  const visita = useRef<HTMLCanvasElement>(null);
  const digital = useRef<HTMLCanvasElement>(null);
  const nome = perfil.nome_consultorio.trim() || perfil.nome || "Consultório";
  const local = [perfil.end_logradouro, perfil.end_bairro, perfil.cidade].filter(Boolean).join(", ");
  const dados: DadosCartao = {
    nome_consultorio: nome, frase: perfil.frase ?? "",
    quem: [nome !== perfil.nome ? `${perfil.titulo_prof || "Psicologia"} ${perfil.nome}` : perfil.titulo_prof || "Psicologia", perfil.crp && `CRP ${perfil.crp}`].filter(Boolean).join(", "),
    url, endereco_curto: url.replace(/^https?:\/\//, "").replace(/\/$/, ""),
    whatsapp: com.whatsapp ? foneLegivel(perfil.telefone) : "", instagram: com.instagram ? perfil.instagram : "",
    // the street on one line, the neighbourhood and the city on the next
    local: com.local && local ? [perfil.end_logradouro, [perfil.end_bairro, perfil.cidade].filter(Boolean).join(", ")].filter(Boolean).join("\n") : "",
    foto: perfil.foto, foto_tipo: perfil.foto_tipo, cor: perfil.cor, cor_escura: perfil.cor_escura,
  };
  const chave = JSON.stringify(dados);
  useEffect(() => {
    if (visita.current) desenharCartao(visita.current, dados, "visita").catch(() => {});
    if (digital.current) desenharCartao(digital.current, dados, "digital").catch(() => {});
  }, [chave]);  // eslint-disable-line react-hooks/exhaustive-deps

  const compartilhar = async () => {
    const cv = digital.current;
    if (!cv) return;
    const blob = await new Promise<Blob | null>((ok) => cv.toBlob(ok, "image/png"));
    const arquivo = blob && new File([blob], `${perfil.slug}-cartao.png`, { type: "image/png" });
    // on a phone: straight to WhatsApp, Instagram or wherever; on a computer, the image is saved
    if (arquivo && navigator.canShare?.({ files: [arquivo] })) {
      try { await navigator.share({ files: [arquivo], text: `${nome}: ${url}` }); return; } catch { return; }
    }
    await baixar(cv, `${perfil.slug}-cartao.png`);
    toast("Cartão salvo. No WhatsApp ou no Instagram, é só anexar a imagem.");
  };
  const zap = `https://wa.me/?text=${encodeURIComponent(`Este é o ${nome}. Por aqui você conhece o consultório e marca uma conversa: ${url}`)}`;
  const opcao = (k: keyof typeof com, rotulo: string, pode: boolean, porque: string) => (
    <label className="row" style={{ gap: 10, fontSize: 14, opacity: pode ? 1 : 0.6 }}>
      <input type="checkbox" className="switch" checked={com[k] && pode} disabled={!pode} onChange={(e) => setCom({ ...com, [k]: e.target.checked })} />
      <span>{rotulo}{!pode && <span className="hint" style={{ display: "block" }}>{porque}</span>}</span>
    </label>
  );
  return (
    <div className="grid g-wide" style={{ alignItems: "start" }}>
      <section className="card col" style={{ gap: 18 }}>
        <div className="col" style={{ gap: 4 }}>
          <h2 className="h3">Cartão de visita</h2>
          <p className="small muted">Nas cores do consultório, com o QR code que abre a sua página. Imprima numa folha A4 (dez cartões de 9 por 5 cm) ou leve o arquivo a uma gráfica.</p>
        </div>
        <canvas ref={visita} className="cartao-previa visita" role="img" aria-label="Prévia do cartão de visita" />
        <div className="row wrap">
          <button type="button" className="btn primary" onClick={() => visita.current && imprimirFolha(visita.current.toDataURL("image/png"))}><Printer size={15} />Imprimir dez cartões</button>
          <button type="button" className="btn" onClick={() => visita.current && baixar(visita.current, `${perfil.slug}-cartao-de-visita.png`)}><Download size={15} />Baixar para a gráfica</button>
        </div>
        <div className="col" style={{ gap: 10 }}>
          <b className="small">O que vai no cartão</b>
          {opcao("whatsapp", `WhatsApp ${foneLegivel(perfil.telefone)}`, fone.length >= 10, "Cadastre o WhatsApp em Configurações, Consultório.")}
          {opcao("instagram", perfil.instagram ? `@${perfil.instagram}` : "Instagram", !!perfil.instagram, "Escreva o seu Instagram na aba Link na bio.")}
          {opcao("local", local || "Endereço do consultório", !!local, "Escreva o endereço na aba No Google.")}
        </div>
      </section>
      <section className="col" style={{ gap: 14 }}>
        <div className="card col" style={{ gap: 12 }}>
          <div className="col" style={{ gap: 4 }}>
            <h2 className="h3">Cartão digital</h2>
            <p className="small muted">Para mandar no WhatsApp, pôr nos stories ou fixar no Instagram. Quem aponta a câmera para o QR code cai na sua página.</p>
          </div>
          <canvas ref={digital} className="cartao-previa digital" role="img" aria-label="Prévia do cartão digital" />
          <div className="row wrap">
            <button type="button" className="btn primary" onClick={compartilhar}><Share2 size={15} />Compartilhar</button>
            <button type="button" className="btn" onClick={() => digital.current && baixar(digital.current, `${perfil.slug}-cartao.png`)}><Download size={15} />Baixar</button>
          </div>
        </div>
        <div className="card col" style={{ gap: 10 }}>
          <b>O link da sua página</b>
          <div className="invite-link"><div className="code">{url}</div></div>
          <div className="row wrap">
            <button type="button" className="btn sm" onClick={async () => { try { await navigator.clipboard.writeText(url); toast("Link copiado."); } catch { toast("Selecione o link e copie.", true); } }}><Copy size={14} />Copiar</button>
            <a className="btn sm" href={zap} target="_blank" rel="noopener noreferrer"><Icone nome="contato-whatsapp" size={14} />Mandar no WhatsApp</a>
          </div>
          <span className="tiny muted">Na página, o paciente também pode tocar em "Salvar contato" para guardar o consultório no celular.</span>
        </div>
      </section>
    </div>
  );
}

/* ---------------------------------------------------------------- on Google */
export function NoGoogle({ perfil, onSalvo }: { perfil: Profile; onSalvo: () => void }) {
  const act = useAction();
  const toast = useToast();
  const { data: b, reload } = useData<Busca>("/busca");
  const [f, setF] = useState({ end_logradouro: perfil.end_logradouro, end_bairro: perfil.end_bairro, cidade: perfil.cidade, end_uf: perfil.end_uf,
    end_cep: perfil.end_cep, mostrar_endereco: !!perfil.mostrar_endereco, seo_titulo: perfil.seo_titulo, seo_descricao: perfil.seo_descricao });
  const [buscandoCep, setBuscandoCep] = useState(false);
  // how the consultório sees people is answered in Meu site (app/meusite.py). Only online (or not answered), this
  // switch still means "in person too"; in person, it only says whether the address shows (off: the city only)
  const modo = (perfil as Profile & { modalidade?: string }).modalidade ?? "";
  const presencial = modo === "presencial" || modo === "ambos";
  if (!b) return <Loading />;
  const titulo = f.seo_titulo.trim() || b.titulo_sugerido, descricao = f.seo_descricao.trim() || b.descricao_sugerida;
  const cep = async () => {
    const n = f.end_cep.replace(/\D/g, "");
    if (n.length !== 8) return toast("O CEP tem 8 números.", true);
    setBuscandoCep(true);
    try {
      const d = await api.get<{ rua: string; bairro: string; cidade: string; uf: string }>(`/cep/${n}`);
      setF((x) => ({ ...x, end_logradouro: x.end_logradouro || d.rua, end_bairro: d.bairro || x.end_bairro, cidade: d.cidade || x.cidade, end_uf: d.uf || x.end_uf }));
    } catch (e) { toast((e as Error).message, true); } finally { setBuscandoCep(false); }
  };
  const salvar = async () => {
    if (await act(() => api.put("/profile", f), "Pronto. O Google lê a página de novo na próxima visita.") !== null) { reload(); onSalvo(); }
  };
  const mapa = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([f.end_logradouro, f.end_bairro, f.cidade, f.end_uf].filter(Boolean).join(", "))}`;
  const endereco = b.url.replace(/^https?:\/\//, "").replace(/\/$/, "").split("/");
  return (
    <div className="grid g-wide" style={{ alignItems: "start" }}>
      <section className="card col" style={{ gap: 18 }}>
        <div className="col" style={{ gap: 4 }}>
          <h2 className="h3">Como a sua página aparece no Google</h2>
          <p className="small muted">A página já vai pronta para as buscas: o título e o resumo do resultado, o seu nome com o CRP e, se você atende presencialmente, o endereço para o Google Maps.</p>
        </div>
        <div className="serp" aria-label="Prévia do resultado no Google">
          <span className="serp-site">{endereco[0]}{endereco.length > 1 && <span> › {endereco.slice(1).join(" › ")}</span>}</span>
          <span className="serp-titulo">{titulo}</span>
          <span className="serp-desc">{descricao}</span>
        </div>
        <div className="form">
          <Field label="Título do resultado" hint={`${titulo.length} de 70. O que as pessoas digitam primeiro: a profissão, a abordagem e o bairro.`}>
            <input className="input" maxLength={70} value={f.seo_titulo} placeholder={b.titulo_sugerido} onChange={(e) => setF({ ...f, seo_titulo: e.target.value })} />
          </Field>
          <Field label="Resumo" hint={`${descricao.length} de 160. Vazio, vale o texto sugerido que aparece em cinza.`}>
            <textarea className="input" rows={3} maxLength={160} value={f.seo_descricao} placeholder={b.descricao_sugerida} onChange={(e) => setF({ ...f, seo_descricao: e.target.value })} />
          </Field>
        </div>
        <div className="col" style={{ gap: 10 }}>
          <b>Onde você atende</b>
          <label className="row" style={{ gap: 10, fontSize: 14 }}>
            <input type="checkbox" className="switch" checked={f.mostrar_endereco} onChange={(e) => setF({ ...f, mostrar_endereco: e.target.checked })} />
            <span>{presencial ? "Mostrar o endereço na página e no Google" : "Atendo também presencialmente, neste endereço"}<span className="hint" style={{ display: "block" }}>{f.mostrar_endereco
              ? "O endereço aparece na sua página, com o botão do mapa, e vai para o Google."
              : presencial ? "Desligado: a página mostra só a cidade, e o endereço fica só com você." : "Desligado: a página diz atendimento online, e o endereço fica só com você."}</span></span>
          </label>
          {presencial && (
            <span className="small muted">Você atende {modo === "presencial" ? "só presencialmente" : "online e presencialmente"}. Para mudar,{" "}
              <a href="/site?passo=onde" onClick={onLink("/site?passo=onde")}>veja o passo Como e onde</a> do assistente do site.</span>
          )}
          <div className="form">
            <div className="row" style={{ gap: 8, alignItems: "flex-end" }}>
              <Field label="CEP"><input className="input" inputMode="numeric" maxLength={9} value={f.end_cep} onChange={(e) => setF({ ...f, end_cep: e.target.value })} placeholder="04010000" /></Field>
              <button type="button" className="btn" disabled={buscandoCep} onClick={cep}>{buscandoCep ? "Buscando" : "Buscar"}</button>
            </div>
            <Field label="Rua e número"><input className="input" maxLength={120} value={f.end_logradouro} onChange={(e) => setF({ ...f, end_logradouro: e.target.value })} placeholder="Rua Domingos de Morais, 100, sala 12" /></Field>
            <div className="tres">
              <Field label="Bairro"><input className="input" maxLength={60} value={f.end_bairro} onChange={(e) => setF({ ...f, end_bairro: e.target.value })} /></Field>
              <Field label="Cidade"><input className="input" maxLength={60} value={f.cidade} onChange={(e) => setF({ ...f, cidade: e.target.value })} /></Field>
              <Field label="Estado"><input className="input" maxLength={2} value={f.end_uf} onChange={(e) => setF({ ...f, end_uf: e.target.value.toUpperCase() })} placeholder="SP" /></Field>
            </div>
          </div>
          {f.end_logradouro && <a className="small" href={mapa} target="_blank" rel="noopener noreferrer"><MapPin size={13} style={{ verticalAlign: -2 }} /> Conferir no Google Maps</a>}
        </div>
        <div><button type="button" className="btn primary" onClick={salvar}>Salvar</button></div>
      </section>
      <section className="card col" style={{ gap: 12 }}>
        <h2 className="h3">Para aparecer mais</h2>
        <ol className="passos-google">
          <li><b>A página já está pronta.</b> Título, resumo, o seu nome com o CRP, a abordagem, o Instagram e, se houver, o endereço vão no formato que o Google lê.</li>
          <li><b>Perfil da Empresa no Google.</b> É ele que põe o consultório no Maps. Crie em <a href="https://business.google.com" target="_blank" rel="noopener noreferrer">business.google.com</a> com o mesmo nome e endereço daqui, e use o link da sua página como site.</li>
          <li><b>Avise o Google da página.</b> No <a href="https://search.google.com/search-console" target="_blank" rel="noopener noreferrer">Search Console</a>, adicione o endereço e envie o mapa do site: <span className="code-inline">{b.sitemap}</span></li>
          <li><b>Instagram.</b> O link da página na bio e o QR code nos stories (aba Cartão e QR code) levam gente para a página, e isso conta para o Google.</li>
          <li><b>Com domínio próprio, melhor.</b> Um endereço só seu (aba Endereço, em Configurações) é lembrado com mais facilidade e fica no seu nome.</li>
        </ol>
        <span className="tiny muted">Ninguém consegue garantir a posição no Google. O que está aqui são os cuidados que ajudam.</span>
      </section>
    </div>
  );
}
