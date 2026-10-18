import { useEffect, useRef, useState } from "react";
import { api } from "../lib/api";
import { onLink } from "../lib/router";
import { aplicarMarca, guardarPrevia, lerPrevia, PALETAS, prepararFoto, sobre } from "../lib/marca";
import { Assinatura, Cena, Emblema, Icone, Simbolo, temEmblema } from "../components/Desenhos";
import { BoasVindas, Retrato, tema } from "../components/Marca";
import type { AbordagemResumo } from "../lib/types";
import { Inclui, PRECO_BASICO, reais } from "./Plano";

/** Navid's public page: what a psychologist gets, a consultório repainted live, and the patient's door. */
export default function Landing() {
  useEffect(() => { aplicarMarca(null); document.title = "Navid Plataforma de Psicologia"; }, []);
  const [cat, setCat] = useState<AbordagemResumo[]>([]);
  useEffect(() => { api.get<AbordagemResumo[]>("/abordagens").then(setCat, () => {}); }, []);

  return (
    <div className="lp">
      <header className="lp-top">
        <a className="lp-logo" href="/" onClick={onLink("/")} aria-label="Navid, página inicial"><Assinatura largura={130} /></a>
        <nav className="row" style={{ gap: 6 }}>
          <a className="btn ghost lp-largo" href="#preco">Preço</a>
          <a className="btn ghost lp-largo" href="#paciente">Sou paciente</a>
          <a className="btn ghost" href="/entrar" onClick={onLink("/entrar")}><span className="hide-sm">Já tenho consultório</span><span className="so-cel">Entrar</span></a>
          <a className="btn primary" href="/criar" onClick={onLink("/criar")}>Criar consultório</a>
        </nav>
      </header>

      <section className="lp-hero">
        <div className="lp-hero-t">
          <span className="contexto">Navid Plataforma de Psicologia, para o seu consultório</span>
          <h1>Mais espaço para a escuta.</h1>
          <p className="lp-lead">Agenda, sala de vídeo, prontuário e recebimentos no mesmo lugar, com o nome, as cores e as palavras de cada psicólogo. Para cuidar do consultório com mais tranquilidade.</p>
          <div className="row wrap" style={{ gap: 10 }}>
            <a className="btn primary lg" href="/criar" onClick={onLink("/criar")}>Criar meu consultório</a>
            <a className="btn lg" href="#seu">Ver como fica o seu</a>
          </div>
          <p className="small muted"><b className="selo-gratis">30 dias grátis, sem cartão.</b> Com a sua marca e o seu jeito de trabalhar. O consultório começa vazio: você cadastra os seus pacientes e convida cada um pelo link.</p>
        </div>
        <Cena nome="consultorio-noite" className="lp-cena" />
      </section>

      <section className="lp-sec" style={{ paddingTop: 0 }}>
        <div className="lp-recursos">
          <div className="card"><Icone nome="agenda" size={28} aceso /><h3>Seu dia de relance</h3><p>Veja os horários, quem está na sala de espera e abra a sala de atendimento sem procurar.</p></div>
          <div className="card"><Icone nome="prontuario" size={28} aceso /><h3>Cada história em seu lugar</h3><p>Evoluções, registros, tarefas e questionários de cada pessoa, juntos e só com você.</p></div>
          <div className="card"><Icone nome="automacoes" size={28} aceso /><h3>Menos tarefas repetidas</h3><p>Lembretes, cobranças com Pix e mensagens saem sozinhos. Você só confere.</p></div>
        </div>
      </section>

      <Demo />

      <section className="lp-sec lp-semana">
        <h2>O que acontece em volta de cada sessão</h2>
        <dl>
          <div><dt>Antes</dt><dd>Lembrete no WhatsApp com o botão de confirmar. No dia anterior, o paciente faz o check-in pelo celular: como está chegando e o que quer trazer. Na hora, testa a câmera e respira um minuto antes de entrar.</dd></div>
          <div><dt>Na sessão</dt><dd>Vídeo direto do seu computador para o celular do paciente, criptografado e sem gravação. Ao lado, o check-in, o plano de crise, o roteiro da sua abordagem e as anotações que viram evolução quando você encerra.</dd></div>
          <div><dt>Depois</dt><dd>Duas perguntas no celular: se a pessoa se sentiu ouvida e se vocês trabalharam no que importa. Uma nota baixa vira aviso para você puxar o assunto na próxima vez.</dd></div>
          <div><dt>Entre as sessões</dt><dd>Tarefas, registros e até três perguntas do dia escritas por vocês. PHQ-9 e GAD-7 com a curva e um aviso quando alguém está melhorando menos que o esperado. O plano de segurança fica no celular, com o CVV e as pessoas da lista a um toque. E o paciente remarca sozinho, nos seus horários livres, dentro da sua regra.</dd></div>
          <div><dt>Na divulgação</dt><dd>Posts com as suas cores, foto e CRP, um aviso quando o texto vai contra as regras de publicidade do CFP, e a sua página para o link na bio, onde quem chega escolhe um dos seus horários livres. Você confirma com um clique.</dd></div>
          <div><dt>No fim do dia e do mês</dt><dd>Uma lista do que ficou para fazer, Pix em cada sessão, os dados de cada recibo do Receita Saúde prontos para copiar, declarações no seu papel timbrado e a carta de alta, com uma mensagem três meses depois.</dd></div>
        </dl>
      </section>

      {cat.length > 0 && (
        <section className="lp-sec lp-abs">
          <div className="lp-abs-t">
            <h2>Feito para a sua abordagem</h2>
            <p className="muted">Na criação você marca como atende. Os modelos do prontuário, a formulação do caso, o roteiro da sala e o que o paciente preenche no celular mudam com isso.</p>
          </div>
          <ul>
            {cat.map((a) => (
              <li key={a.chave} className="lp-ab">{temEmblema(a.chave) && <Emblema chave={a.chave} largura={52} />}<div className="col" style={{ gap: 2 }}><b>{a.curto}</b><span>{a.resumo}</span></div></li>
            ))}
          </ul>
        </section>
      )}

      <section className="lp-sec lp-preco" id="preco">
        <div className="lp-preco-t">
          <h2>Quanto custa</h2>
          <p className="muted">Um plano com tudo o que o Navid faz. O primeiro mês é por nossa conta: você confirma o seu e‑mail e o seu celular e já começa a atender.</p>
          <p className="muted">Depois do mês grátis, o pagamento é pelo Pix, mês a mês.</p>
        </div>
        <div className="lp-preco-card">
          <span className="chip brand">Primeiro mês grátis, sem cartão</span>
          <div className="col" style={{ gap: 2 }}>
            <h3>Plano Básico</h3>
            <div className="lp-preco-valor"><b className="num">{reais(PRECO_BASICO)}</b><span>por mês</span></div>
          </div>
          <Inclui />
          <a className="btn primary lg" href="/criar" onClick={onLink("/criar")}>Começar o mês grátis</a>
        </div>
      </section>

      <section className="lp-sec lp-pac" id="paciente">
        <div>
          <h2>Sou paciente</h2>
          <p>Seu psicólogo manda um link de convite pelo WhatsApp. Ao abrir, você vê o consultório dele e cria a sua conta com e-mail e senha. Pelo celular você entra na sessão por vídeo, remarca quando precisa, faz as tarefas, guarda o seu plano de segurança e paga pelo Pix.</p>
          <p className="small" style={{ opacity: 0.75 }}>As anotações que ele faz sobre as sessões ficam só com ele.</p>
        </div>
        <div className="lp-pac-a">
          <a className="btn primary lg" href="/entrar" onClick={onLink("/entrar")}>Já tenho conta, entrar</a>
          <span className="small" style={{ opacity: 0.75 }}>Ainda sem convite? Peça o link ao seu psicólogo.</span>
        </div>
      </section>

      <footer className="lp-foot">
        <span className="row" style={{ gap: 8 }}><Simbolo largura={34} /><span>Navid Plataforma de Psicologia</span></span>
        <span className="row" style={{ gap: 14 }}>
          <a href="/entrar" onClick={onLink("/entrar")}>Entrar</a>
          <a href="/criar" onClick={onLink("/criar")}>Criar consultório</a>
        </span>
      </footer>
    </div>
  );
}

/** The one interactive moment: pick a name, colours, an icon and a photo, the patient's invite repaints. What was
 * tried here goes into the consultório created next. */
function Demo() {
  const salva = useRef(lerPrevia()).current;
  const [nome, setNome] = useState(salva?.nome ?? "Espaço Ipê, Helena Duarte");
  const [p, setP] = useState(salva && PALETAS[salva.paleta] ? salva.paleta : 2);
  const [logo, setLogo] = useState(salva?.logo ?? "");
  const [fotoPsi, setFotoPsi] = useState(salva?.foto_psi ?? "");
  const [mexeu, setMexeu] = useState(!!salva);
  const [erro, setErro] = useState<string | null>(null);
  const arqLogo = useRef<HTMLInputElement>(null), arqFoto = useRef<HTMLInputElement>(null);
  const cor = PALETAS[p];
  useEffect(() => { if (mexeu) guardarPrevia({ nome, paleta: p, logo, foto_psi: fotoPsi }); }, [mexeu, nome, p, logo, fotoPsi]);
  const enviar = (tipo: "logo" | "foto", guardar: (v: string) => void) => async (e: React.ChangeEvent<HTMLInputElement>) => {
    const a = e.target.files?.[0];
    e.target.value = "";
    if (!a) return;
    try { guardar(await prepararFoto(a, tipo)); setMexeu(true); setErro(null); } catch (x) { setErro((x as Error).message); }
  };
  return (
    <section className="lp-sec lp-demo" id="seu">
      <div className="lp-demo-t">
        <h2>Cada consultório com a cara do seu psicólogo</h2>
        <p className="muted">Nome, foto, cores, uma apresentação e o texto de cada mensagem que sai no WhatsApp. O Navid aparece só numa linha pequena no rodapé.</p>
        <label className="field" style={{ marginTop: 6 }}>
          <span>Nome do consultório</span>
          <input className="input" value={nome} maxLength={60} onChange={(e) => { setNome(e.target.value); setMexeu(true); }} />
        </label>
        <div className="lp-swatches" role="radiogroup" aria-label="Cores">
          {PALETAS.map((x, i) => (
            <button key={x.nome} type="button" role="radio" aria-checked={i === p} title={x.nome} onClick={() => { setP(i); setMexeu(true); }}
              style={{ background: `linear-gradient(135deg, ${x.cor} 0 55%, ${x.cor_escura} 55% 100%)` }}><span className="sr-only">{x.nome}</span></button>
          ))}
        </div>
        <span className="small muted">{cor.nome}</span>
        <div className="row wrap" style={{ gap: 8 }}>
          <button type="button" className="btn" onClick={() => arqLogo.current?.click()}>{logo ? "Trocar o ícone" : "Enviar ícone ou logo"}</button>
          <button type="button" className="btn" onClick={() => arqFoto.current?.click()}>{fotoPsi ? "Trocar a sua foto" : "Enviar a sua foto"}</button>
          <input ref={arqLogo} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={enviar("logo", setLogo)} />
          <input ref={arqFoto} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={enviar("foto", setFotoPsi)} />
        </div>
        {erro && <span className="small" style={{ color: "var(--bad)" }}>{erro}</span>}
        <span className="small muted">As imagens ficam só neste navegador até você criar o consultório.</span>
        {mexeu && <a className="btn primary" style={{ alignSelf: "flex-start" }} href="/criar" onClick={onLink("/criar")}>Criar meu consultório com esta cara</a>}
      </div>
      <div className="lp-phone-mock" style={tema(cor)} aria-label="Como o paciente vê o convite">
        <div className="lp-pm-head">
          <Retrato m={{ foto: logo, foto_tipo: "logo", nome_consultorio: nome }} size={40} />
          <b>{nome || "Seu consultório"}</b>
        </div>
        <div className="lp-pm-card">
          <b style={{ fontFamily: "var(--font-display)", fontSize: 22, fontWeight: 500 }}>Olá, Marina</b>
          <p className="small">Helena convidou você para a Navid Plataforma de Psicologia.</p>
          <BoasVindas m={{ boas_vindas: "Que bom que você chegou. Aqui ficam nossas sessões e o que combinarmos entre elas.", nome: "Helena Duarte", foto_psi: fotoPsi }} style={{ fontSize: 14 }} />
          <span className="lp-pm-input">marina@email.com</span>
          <span className="lp-pm-btn" style={{ background: cor.cor_escura, color: sobre(cor.cor_escura) }}>Criar conta e entrar</span>
        </div>
        <span className="lp-pm-foot">Navid Plataforma de Psicologia</span>
      </div>
    </section>
  );
}
