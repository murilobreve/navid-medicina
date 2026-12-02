import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ChevronDown, Download, Moon, Sun } from "lucide-react";
import { api, baixar, type ApiError } from "../lib/api";
import { DIAS as DIAS_SEMANA, dm, first, isoDate, money, plural } from "../lib/format";
import { navigate, onLink, useLocation } from "../lib/router";
import { pixCode } from "../lib/pix";
import { abreConfig, GRUPOS_CONFIG, linkConfig, nomeConfig } from "../lib/configuracoes";
import { Chip, Drawer, Field, Loading, PageHead, changed, useAction, useAvisoAoSair, useData, useToast } from "../components/ui";
import { AbordagensPicker, MUDA } from "../components/Abordagens";
import { aplicarMarca, enderecoPublico, ESTILO_PADRAO, naCidade, PADRAO, PALETAS, sobre, type Estilo } from "../lib/marca";
import { useAcesso, useApp } from "../App";
import { useFotoPerfil } from "../components/Fotos";
import { responsavelTecnico, Retrato, tema } from "../components/Marca";
import type { AbordagemResumo, ConfirmarQuando, CotasIA, DoisFatores, MensagemPadrao, PatientRow, PedidoDominio, Profile, SituacaoDominio, StatusPedido, VerificacaoDominio } from "../lib/types";
import { SalaConfig } from "../components/Meet";
import { CalendarioConfig } from "../components/Calendario";
import { CampoSenha } from "../components/Senha";
import { LembretesConfig } from "../components/Lembretes";
import { EditorContrato, type EditorContratoApi } from "../components/EditorContrato";
import "../contrato.css";
// the bigger tabs load the first time they open: Configurações itself opens without them
const Personalizar = lazy(() => import("./Personalizar"));
const PedidosIA = lazy(() => import("./PedidosIA"));
const ContratoModelo = lazy(() => import("./ContratoModelo"));
const Equipe = lazy(() => import("./Equipe"));
const QuestionarioInicial = lazy(() => import("./QuestionarioInicial"));
const PlanoAba = lazy(() => import("./Plano").then((m) => ({ default: m.PlanoAba })));
const ConfigTranscricao = lazy(() => import("../components/Transcricao").then((m) => ({ default: m.ConfigTranscricao })));
const SegurancaAba = lazy(() => import("../components/Seguranca").then((m) => ({ default: m.SegurancaAba })));
const ConfigNotaFiscal = lazy(() => import("../components/NotaFiscal").then((m) => ({ default: m.ConfigNotaFiscal })));
// the clinic's LGPD and NR checklist, with the look of a checklist in Financeiro, Impostos
const ChecklistSst = lazy(() => Promise.all([import("../components/Seguranca"), import("../tributos.css")]).then(([m]) => ({ default: m.ChecklistSst })));

const DIAS = ["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"];

// the tabs in groups (lib/configuracoes, where the texts that point to a tab take its name from)
const GRUPOS = GRUPOS_CONFIG;
const caminho = linkConfig;
/** Items of the side list that open another screen instead of a tab here: the exam table (prices, eSocial codes,
 *  preparation) lives in eSocial, Tabela de exames. */
const ATALHOS: Record<string, string> = { "exames-precos": "/esocial?aba=tabela" };
const ATALHO_EXAMES: [string, string] = ["exames-precos", "Exames e preços"];
const destino = (k: string) => ATALHOS[k] ?? caminho(k);

/** A phone as it is read, "(19) 98888-7777", while it is typed too; the value kept is only the digits. Longer than a
 *  Brazilian number (a country code in front), it stays as typed. */
function mascaraFone(v: string): string {
  const d = (v || "").replace(/\D/g, "");
  if (!d || d.length > 11) return d;
  if (d.length <= 2) return `(${d}`;
  const fim = d.slice(2);
  const corte = d.length === 11 ? 5 : 4;
  return fim.length <= corte ? `(${d.slice(0, 2)}) ${fim}` : `(${d.slice(0, 2)}) ${fim.slice(0, corte)}-${fim.slice(corte)}`;
}
/** "13000-000"; the value kept is only the digits. */
const mascaraCep = (v: string) => { const d = (v || "").replace(/\D/g, "").slice(0, 8); return d.length > 5 ? `${d.slice(0, 5)}-${d.slice(5)}` : d; };
const soDigitos = (v: string) => v.replace(/\D/g, "");

// what each tab saves: only these fields go to the server, and only the ones that changed
const CAMPOS: Record<string, (keyof Profile)[]> = {
  // the clinic's address and WhatsApp: the clinic's page shows them to the companies when its switches are on
  consultorio: ["nome", "crp", "email", "telefone", "mostrar_whatsapp", "end_cep", "end_logradouro", "end_bairro", "cidade", "end_uf", "mostrar_endereco"],
  aparencia: ["nome_consultorio", "cor", "cor_escura", "apresentacao", "boas_vindas"],
  layout: ["estilo"],
  mensagens: ["mensagens"],
  abordagens: ["abordagens"],
  atendimento: ["valor_sessao", "duracao", "antecedencia_cancelamento", "antecedencia_agendamento", "horarios"],
  pagamentos: ["chave_pix", "cidade"],
};
// besides the overview (the menu's name, photo and colours), what a save of each tab changes elsewhere on the screen
const RECARREGA: Record<string, string[]> = { atendimento: ["/c/"], abordagens: ["/patients", "/abordagens"], mensagens: ["/mensagens", "/automations"] };
// the fields the server checks: a refusal of a save with only one of them is that field's
const CONFERIDOS = new Set<string>(["nome", "crp", "email", "telefone", "chave_pix", "valor_sessao", "duracao", "antecedencia_cancelamento",
  "antecedencia_agendamento", "horarios", "cor", "cor_escura", "estilo", "mensagens", "abordagens", "end_uf", "end_cep"]);

/** The same value, whatever the order of an object's keys (the layout choices) or how a number came (160 and 160.0). */
function igual(a: unknown, b: unknown): boolean {
  const norm = (v: unknown): unknown => v && typeof v === "object" && !Array.isArray(v)
    ? Object.fromEntries(Object.keys(v as object).sort().map((k) => [k, norm((v as Record<string, unknown>)[k])])) : Array.isArray(v) ? v.map(norm) : v;
  return JSON.stringify(norm(a ?? "")) === JSON.stringify(norm(b ?? ""));
}

const minutos = (s: string) => (/^\d\d:\d\d$/.test(s) ? Number(s.slice(0, 2)) * 60 + Number(s.slice(3)) : NaN);

/** What the server would refuse (app/main.py put_profile), said under each field before anything is sent. */
function conferir(f: Profile, base: Profile): Record<string, string> {
  const e: Record<string, string> = {};
  if (f.nome.trim().length < 3) e.nome = "Escreva o seu nome profissional, com pelo menos 3 letras.";
  // medicina do trabalho: the field holds the CRM of the technical director (app/main.py put_profile)
  if (f.crp.trim() && !/^(CRM[\s/-]*)?([A-Z]{2}[\s/-]*)?\d{3,7}([\s/-]*[A-Z]{2})?$/i.test(f.crp.trim())) e.crp = "Escreva o CRM com o número e a UF, por exemplo 123456/SP.";
  if (f.email.trim() && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(f.email.trim())) e.email = "Esse e-mail não parece certo. Confira.";
  const fone = f.telefone.replace(/\D/g, "");
  if (fone && fone !== base.telefone.replace(/\D/g, "") && (fone.length < 10 || fone.length > 13)) e.telefone = "Escreva o WhatsApp com DDD, por exemplo (11) 98765-4321.";
  if (f.mostrar_whatsapp && !fone) e.telefone = "Escreva o WhatsApp da clínica para ele aparecer na página.";
  const cep = (f.end_cep || "").replace(/\D/g, "");
  if (cep && cep.length !== 8) e.end_cep = "O CEP tem 8 números.";
  if ((f.end_uf || "").trim() && !/^[A-Za-z]{2}$/.test(f.end_uf.trim())) e.end_uf = "O estado é a sigla de duas letras, por exemplo SP.";
  if (!(f.valor_sessao >= 1 && f.valor_sessao <= 100000)) e.valor_sessao = "Escreva um valor entre R$ 1 e R$ 100.000.";
  if (!(f.duracao >= 15 && f.duracao <= 240)) e.duracao = "Escreva uma duração entre 15 e 240 minutos.";
  const h = f.horarios, ini = minutos(h.inicio), fim = minutos(h.fim);
  if (Number.isNaN(ini) || Number.isNaN(fim)) e.fim = "Preencha os dois horários.";
  else if (fim - ini < (f.duracao || 50)) e.fim = fim <= ini ? "A última sessão precisa terminar depois do horário da primeira."
    : `Entre ${h.inicio} e ${h.fim} não cabe uma sessão de ${f.duracao} minutos.`;
  if (h.intervalo.length === 2) {
    const [de, ate] = h.intervalo.map(minutos);
    if (Number.isNaN(de) || Number.isNaN(ate)) e.intervalo = "Preencha o começo e o fim do intervalo.";
    else if (ate <= de) e.intervalo = "O intervalo precisa terminar depois de começar.";
    else if (!e.fim && (de < ini || ate > fim)) e.intervalo = `O intervalo precisa ficar entre ${h.inicio} e ${h.fim}.`;
  }
  return e;
}
// the checks of each tab ("fim" and "intervalo" are the hours')
const ERROS_DA_ABA: Record<string, string[]> = { consultorio: ["nome", "crp", "email", "telefone", "end_cep", "end_uf"], atendimento: ["valor_sessao", "duracao", "fim", "intervalo"] };

/** "seg a sex, das 08:00 às 20:00, com intervalo das 12:00 às 13:00" */
function resumoHorarios(h: Profile["horarios"]): string {
  const d = [...h.dias].sort((a, b) => a - b), nome = (i: number) => DIAS[i].toLowerCase();
  const seguidos = d.every((x, i) => i === 0 || x === d[i - 1] + 1);
  const dias = d.length === 7 ? "todos os dias" : d.length === 1 ? nome(d[0]) : seguidos && d.length > 2 ? `${nome(d[0])} a ${nome(d[d.length - 1])}`
    : `${d.slice(0, -1).map(nome).join(", ")} e ${nome(d[d.length - 1])}`;
  return `Atende ${dias}, das ${h.inicio} às ${h.fim}${h.intervalo.length === 2 ? `, com intervalo das ${h.intervalo[0]} às ${h.intervalo[1]}` : ""}.`;
}

/** A field with its error under it, tied to the input for screen readers. */
function Campo({ id, label, hint, erro, children }: { id: string; label: string; hint?: string; erro?: string; children: ReactNode }) {
  return (
    <label className="field" htmlFor={id}>
      <span>{label}</span>
      {children}
      {erro ? <span id={`${id}-erro`} className="hint end-erro">{erro}</span> : hint && <span className="hint">{hint}</span>}
    </label>
  );
}
const marcar = (id: string, erro?: string) => ({ id, className: `input ${erro ? "erro" : ""}`, "aria-invalid": erro ? true : undefined, "aria-describedby": erro ? `${id}-erro` : undefined });

/** A tab's save: the row stays at the bottom of the screen while something is not saved, with Descartar beside it. */
function Acoes({ sujo, salvar, descartar, rotulo = "Salvar", children }: { sujo: boolean; salvar: () => void; descartar: () => void; rotulo?: string; children?: ReactNode }) {
  return (
    <div className={`cfg-acoes ${sujo ? "sujo" : ""}`}>
      <button type="button" className="btn primary" disabled={!sujo} onClick={salvar}>{rotulo}</button>
      {sujo && <button type="button" className="btn ghost" onClick={descartar}>Descartar</button>}
      {children}
      {sujo && <span className="small muted cfg-aviso" role="status">Alterações não salvas</span>}
    </div>
  );
}

/** The sections: a list in groups at the side on a wide screen, a single choice on a narrow one. */
function Navegacao({ grupos, aba, sujas }: { grupos: [string, [string, string][]][]; aba: string; sujas: string[] }) {
  // a tab replaces the address; a shortcut to another screen is a new step, so Voltar comes back here
  const ir = (k: string) => (k in ATALHOS ? navigate(ATALHOS[k]) : navigate(caminho(k), true));
  return (
    <>
      <nav className="cfg-nav" aria-label="Seções das configurações">
        {grupos.map(([g, itens]) => (
          <div key={g} className="cfg-grupo">
            <span className="cfg-grupo-t" aria-hidden>{g}</span>
            <ul aria-label={g}>
              {itens.map(([k, l]) => (
                <li key={k}>
                  <a href={destino(k)} aria-current={aba === k ? "page" : undefined}
                    onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return; e.preventDefault(); ir(k); }}>
                    <span>{l}</span>
                    {sujas.includes(k) && <i className="cfg-sujo" title="Alterações não salvas"><span className="sr-only">, com alterações não salvas</span></i>}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>
      <label className="cfg-sel field">
        <span>Seção</span>
        <select className="input" value={aba} onChange={(e) => ir(e.target.value)}>
          {grupos.map(([g, itens]) => (
            <optgroup key={g} label={g}>
              {itens.map(([k, l]) => <option key={k} value={k}>{l}{sujas.includes(k) ? " (não salvo)" : ""}</option>)}
            </optgroup>
          ))}
        </select>
      </label>
    </>
  );
}

export default function Settings() {
  const loc = useLocation();
  const acesso = useAcesso();
  const { cobranca } = useApp();
  // Segurança is the member's own account (the authenticator app): every member has it
  const podeBase = (k: string) => (k !== "plano" || !!cobranca) && abreConfig(acesso, k);
  const { data: cotas } = useData<CotasIA>(acesso.master ? "/ia/cotas" : null);
  // a member does not see the AI requests, but whoever reaches Personalizar com IA learns from it whether the AI is on
  const { data: pz } = useData<{ ia: boolean }>(!acesso.master && podeBase("personalizar") ? "/personalizar" : null);
  const ia = acesso.master ? cotas?.ia ?? null : pz?.ia ?? null;
  // Personalizar com IA does nothing while the AI is off: out of the list then (and its address goes to the first tab)
  const podeAba = (k: string) => podeBase(k) && (k !== "personalizar" || ia !== false);
  const naLista = (k: string) => podeAba(k) && (k !== "personalizar" || ia === true);
  const chaves = GRUPOS.flatMap(([, itens]) => itens.map(([k]) => k)).filter(podeAba);
  // the exam table's shortcut, for who sees it (as Esocial.tsx podeTabela); not on "Minha conta" (a member with only
  // Segurança), where it would stand alone: that person reaches it by eSocial in the menu
  const verExames = (acesso.master || acesso.pode("esocial") || acesso.pode("pcmso")) && chaves.length > 1;
  const grupos = GRUPOS.map(([g, itens], i) => [g, [...itens.filter(([k]) => naLista(k)), ...(i === 0 && verExames ? [ATALHO_EXAMES] : [])]] as [string, [string, string][]])
    .filter(([, itens]) => itens.length > 0);
  const pedida = loc.params.get("aba") ?? "consultorio";
  const aba = chaves.includes(pedida) ? pedida : chaves[0];
  // a member who came to a tab that stays with the psychologist reads so above the one shown, while it is shown
  const [fora, setFora] = useState<{ pedida: string; em: string } | null>(null);
  // an address of a tab that is not there (or not for this person): the first one, and the address says so
  useEffect(() => {
    if (aba === pedida || loc.path !== "/configuracoes") return;
    // only when the address names the tab: the menu's plain /configuracoes asks for none
    setFora(acesso.membro && loc.params.has("aba") && GRUPOS.some(([, itens]) => itens.some(([k]) => k === pedida)) ? { pedida, em: aba } : null);
    navigate(caminho(aba), true);
  }, [aba, pedida, loc.path]);  // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (fora && aba !== fora.em) setFora(null); }, [aba, fora]);
  const { data } = useData<Profile>("/profile");
  const act = useAction();
  const [f, setF] = useState<Profile | null>(null);
  // what the server has: each field the person did not touch follows it, what is being typed stays
  const [base, setBase] = useState<Profile | null>(null);
  const baseRef = useRef<Profile | null>(null);
  const receber = useCallback((novo: Profile, salvos?: Partial<Profile>) => {
    const antes = baseRef.current;
    baseRef.current = novo;
    setBase(novo);
    setF((x) => {
      if (!x || !antes) return novo;
      const m = { ...novo } as Record<string, unknown>;
      for (const k of Object.keys(novo) as (keyof Profile)[]) {
        const meu = !igual(x[k], antes[k]);
        const foi = !!salvos && k in salvos && igual(x[k], salvos[k]);  // just saved: as the server wrote it
        if (meu && !foi) m[k] = x[k];
      }
      return m as unknown as Profile;
    });
  }, []);
  useEffect(() => { if (data) receber(data); }, [data, receber]);
  const { data: cat } = useData<AbordagemResumo[]>(aba === "abordagens" ? "/abordagens" : null);
  const { data: pts } = useData<PatientRow[]>(aba === "abordagens" ? "/patients" : null);
  const [tentou, setTentou] = useState<Record<string, boolean>>({});
  const [doServidor, setDoServidor] = useState<Record<string, string>>({});
  const mudados = (k: string) => (f && base ? (CAMPOS[k] ?? []).filter((c) => !igual(f[c], base[c])) : []);
  const sujas = Object.keys(CAMPOS).filter((k) => mudados(k).length > 0);
  useAvisoAoSair(sujas.length > 0);
  // colours repaint the whole app while they are being picked; leaving without saving puts the saved ones back
  useEffect(() => { if (f) aplicarMarca(f); }, [f?.cor, f?.cor_escura, JSON.stringify(f?.estilo ?? null)]);  // eslint-disable-line react-hooks/exhaustive-deps
  const salvo = useRef(data);
  salvo.current = base ?? data;
  useEffect(() => () => { if (salvo.current) aplicarMarca(salvo.current); }, []);
  if (!f || !base) return <Loading />;
  const set = <K extends keyof Profile>(k: K, v: Profile[K]) => {
    setF((x) => (x ? { ...x, [k]: v } : x));
    if (doServidor[k]) setDoServidor((e) => { const n = { ...e }; delete n[k]; return n; });
  };
  const erros = { ...conferir(f, base), ...doServidor };
  // an error shows once its field changed, or after a try to save
  const ver = (c: string, campo: keyof Profile = c as keyof Profile) => (tentou[aba] || doServidor[c] || !igual(f[campo], base[campo]) ? erros[c] : undefined);
  const focar = (c: string) => { const el = document.getElementById(`cfg-${c}`); el?.scrollIntoView({ block: "center" }); el?.focus({ preventScroll: true }); };
  const salvar = async (k: string, msg: string) => {
    const ruins = (ERROS_DA_ABA[k] ?? []).filter((c) => erros[c]);
    if (ruins.length) { setTentou((t) => ({ ...t, [k]: true })); focar(ruins[0]); return; }
    const ks = mudados(k);
    if (!ks.length) return;
    const corpo = Object.fromEntries(ks.map((c) => [c, f[c]])) as Partial<Profile>;
    let recusa: ApiError | null = null;
    // the answer is the profile itself: only the screens that show what this tab changes ask again
    const r = await act(async () => {
      try { return await api.put<Profile>("/profile", { ...corpo, _antes: Object.fromEntries(ks.map((c) => [c, base[c]])) }); }
      catch (e) { recusa = e as ApiError; throw e; }
    }, msg, ["/overview", ...(RECARREGA[k] ?? [])]);
    if (r) { receber(r, corpo); setTentou((t) => ({ ...t, [k]: false })); return; }
    const so = ks.filter((c) => CONFERIDOS.has(c));
    const e = recusa as ApiError | null;
    if (e?.status === 422 && so.length === 1) { setDoServidor((x) => ({ ...x, [so[0]]: e.message })); focar(so[0]); }
  };
  const descartar = (k: string) => {
    setF({ ...f, ...Object.fromEntries((CAMPOS[k] ?? []).map((c) => [c, base[c]])) });
    setTentou((t) => ({ ...t, [k]: false }));
    setDoServidor({});
  };
  const acoes = (k: string, msg: string, rotulo?: string, extra?: ReactNode) => (
    <Acoes sujo={sujas.includes(k)} salvar={() => salvar(k, msg)} descartar={() => descartar(k)} rotulo={rotulo}>{extra}</Acoes>
  );
  const intervalo = f.horarios.intervalo.length === 2;
  const sub = !acesso.membro ? "A clínica e o responsável técnico, a marca, o site, os pagamentos e quem tem acesso."
    : chaves.length === 1 ? "Sua senha e a entrada em duas etapas." : "Sua conta e o que a sua função permite mudar na clínica.";

  return (
    <>
      {/* a member who only has Segurança came by "Minha conta", and the page says so */}
      <PageHead title={acesso.membro && chaves.length === 1 ? "Minha conta" : "Configurações"} sub={sub} />
      {fora && <p className="note small" role="status" style={{ maxWidth: 720 }}>A seção <b>{nomeConfig(fora.pedida)}</b> fica com o(a) responsável pela clínica. Se precisar mudar algo ali, peça a essa pessoa.</p>}
      <div className={`cfg ${chaves.length > 1 ? "" : "so-uma"}`}>
        {chaves.length > 1 && <Navegacao grupos={grupos} aba={aba} sujas={sujas} />}
        <div className="cfg-corpo">
          <Suspense fallback={<Loading />}>
          {aba === "consultorio" && (
            <section className="card" style={{ maxWidth: 720 }}>
              <div className="form">
                <Campo id="cfg-nome" label="Seu nome" hint="Como aparece nas mensagens, nas faturas e no portal das empresas. O nome da clínica fica em Aparência." erro={ver("nome")}>
                  <input {...marcar("cfg-nome", ver("nome"))} value={f.nome} onChange={(e) => set("nome", e.target.value)} placeholder="Seu nome" autoComplete="name" />
                </Campo>
                <Campo id="cfg-crp" label="CRM do diretor técnico" hint="Número e UF, por exemplo 123456/SP. O médico responsável pelo PCMSO de cada empresa fica no cadastro da empresa." erro={ver("crp")}>
                  <input {...marcar("cfg-crp", ver("crp"))} value={f.crp} onChange={(e) => set("crp", e.target.value)} />
                </Campo>
                <div className="two">
                  <Campo id="cfg-email" label="E-mail profissional" erro={ver("email")}>
                    <input {...marcar("cfg-email", ver("email"))} type="email" value={f.email} onChange={(e) => set("email", e.target.value)} autoComplete="email" />
                  </Campo>
                  <Campo id="cfg-telefone" label="WhatsApp da clínica" erro={ver("telefone")}>
                    <input {...marcar("cfg-telefone", ver("telefone"))} value={mascaraFone(f.telefone)} inputMode="tel" onChange={(e) => set("telefone", soDigitos(e.target.value))} autoComplete="tel" placeholder="(19) 98888-7777" />
                  </Campo>
                </div>
                <label className="row small" style={{ gap: 10 }}>
                  <input type="checkbox" className="switch" checked={!!f.mostrar_whatsapp} onChange={(e) => set("mostrar_whatsapp", e.target.checked)} />
                  <span>Mostrar o WhatsApp na página e no site da clínica, para as empresas pedirem uma proposta</span>
                </label>
                <p className="small muted" style={{ margin: 0 }}>Quem assina cada exame e cada ASO é o médico da ficha do atendimento, com o CRM dele (Configurações, Equipe e acessos).</p>
                <EnderecoClinica f={f} set={set} ver={ver} />
                {acoes("consultorio", "Dados da clínica salvos.", undefined,
                  <a className="btn ghost" href={enderecoPublico(f.slug, f.dominio)} target="_blank" rel="noreferrer">Ver a página da clínica</a>)}
              </div>
            </section>
          )}

          {aba === "personalizar" && <Personalizar />}
          {aba === "aparencia" && <Aparencia f={f} set={set} ia={ia} acoes={acoes("aparencia", "Aparência salva.", "Salvar aparência",
            (f.cor || f.cor_escura) && !((f.cor || PADRAO.cor).toUpperCase() === PADRAO.cor && (f.cor_escura || PADRAO.cor_escura).toUpperCase() === PADRAO.cor_escura)
              ? <button type="button" className="btn ghost" onClick={() => { set("cor", ""); set("cor_escura", ""); }}>Voltar às cores do Navid</button> : null)} />}
          {aba === "layout" && <Layout f={f} set={set} acoes={acoes("layout", "Layout salvo.", "Salvar layout", <>
            {!igual({ ...ESTILO_PADRAO, ...f.estilo }, ESTILO_PADRAO) && <button type="button" className="btn ghost" onClick={() => set("estilo", { ...ESTILO_PADRAO })}>Voltar ao padrão</button>}
            <a className="btn ghost" href={enderecoPublico(f.slug, f.dominio)} target="_blank" rel="noreferrer">Ver a página da clínica</a>
          </>)} />}
          {aba === "endereco" && <Endereco f={f} onTrocado={(p) => receber(p)} />}
          {aba === "mensagens" && <LembretesConfig />}
          {aba === "mensagens" && <Mensagens f={f} base={base} set={set} acoes={acoes("mensagens", "Mensagens salvas.", "Salvar mensagens")} />}

          {aba === "abordagens" && (() => {
            const saem = (pts ?? []).filter((p) => !f.abordagens.includes(p.abordagem));
            const principal = cat?.find((a) => a.chave === f.abordagens[0]);
            return (
              <section className="card col" style={{ gap: 14 }}>
                <div className="col" style={{ gap: 4 }}>
                  <h2 className="h3">As abordagens da clínica</h2>
                  <p className="small muted">Cada paciente é atendido numa delas, escolhida no cadastro dele. A principal é a que os pacientes novos recebem.</p>
                </div>
                {cat ? <AbordagensPicker catalogo={cat} value={f.abordagens} onChange={(v) => set("abordagens", v)} /> : <Loading />}
                {cat?.some((a) => a.wiki) && (
                  <p className="small">Wiki: {cat.filter((a) => a.wiki).map((a, i) => <span key={a.chave}>{i > 0 && ", "}<a href={`/abordagens/${a.chave}`} onClick={onLink(`/abordagens/${a.chave}`)}>{a.curto}</a></span>)}. A história, os conceitos e o que a pesquisa mostra.</p>
                )}
                <ul className="small" style={{ margin: 0, paddingLeft: 18, display: "grid", gap: 4 }}>
                  {MUDA.map(([t, d]) => <li key={t}><b>{t}:</b> {d}.</li>)}
                </ul>
                {saem.length > 0 && f.abordagens.length > 0 && (
                  <div className="note small">{saem.length === 1 ? `${saem[0].nome} está` : `${saem.length} pacientes estão`} numa abordagem que você tirou e {saem.length === 1 ? "passa" : "passam"} para {principal?.curto} ao salvar. O prontuário e os registros continuam como estão.</div>
                )}
                {f.abordagens.length === 0 && <p className="small" style={{ color: "var(--warn)", margin: 0 }}>Escolha pelo menos uma abordagem.</p>}
                <Acoes sujo={sujas.includes("abordagens")} salvar={() => { if (f.abordagens.length) void salvar("abordagens", "Abordagens salvas."); }} descartar={() => descartar("abordagens")} rotulo="Salvar abordagens" />
              </section>
            );
          })()}

          {aba === "atendimento" && <Atendimento f={f} base={base} set={set} ver={ver} intervalo={intervalo} acoes={acoes("atendimento", "Sessões e horários salvos.")} />}
          {aba === "atendimento" && <SalaConfig />}
          {aba === "atendimento" && acesso.master && <CalendarioConfig />}

          {aba === "questionario" && <QuestionarioInicial />}
          {aba === "contrato" && <ContratoModelo />}
          {aba === "transcricao" && <ConfigTranscricao />}
          {aba === "plano" && <PlanoAba />}
          {aba === "seguranca" && <SegurancaAba />}
          {/* the clinic's own checklist for the LGPD and the occupational rules (sigilo médico, NR-7, NR-1) */}
          {aba === "seguranca" && acesso.master && <section className="col" style={{ gap: 12, marginTop: 8, maxWidth: 720 }} aria-labelledby="cfg-lgpd">
            <h2 id="cfg-lgpd" className="h3">LGPD e normas da medicina do trabalho</h2>
            <ChecklistSst />
          </section>}
          {aba === "nota-fiscal" && <ConfigNotaFiscal />}
          {aba === "equipe" && <Equipe />}
          {aba === "ia" && <PedidosIA />}

          {aba === "pagamentos" && (
            <section className="card" style={{ maxWidth: 720 }}>
              <div className="form">
                <Campo id="cfg-chave_pix" label="Chave Pix" hint="De preferência a do CNPJ da clínica. Vai no Pix de cada fatura das empresas, com o valor da fatura." erro={ver("chave_pix")}>
                  <input {...marcar("cfg-chave_pix", ver("chave_pix"))} value={f.chave_pix} onChange={(e) => set("chave_pix", e.target.value)} />
                </Campo>
                <Field label="Cidade" hint="Vai no código Pix, junto com o nome da clínica. É a mesma do endereço da clínica."><input className="input" value={f.cidade} onChange={(e) => set("cidade", e.target.value)} placeholder="São Paulo" /></Field>
                {f.chave_pix && !ver("chave_pix") && (
                  <Field label={`Código de teste, ${money(1)}`} hint="Cole no app do banco para conferir o nome e a chave antes de mandar as faturas para as empresas.">
                    <div className="code">{pixCode({ chave: f.chave_pix, nome: f.nome_consultorio.trim() || f.nome, cidade: f.cidade, valor: 1 })}</div>
                  </Field>
                )}
                {acoes("pagamentos", "Chave Pix salva.")}
              </div>
            </section>
          )}
          {/* the Pix automático (Asaas) confirms the Pix of each patient's charge; the companies' invoices carry the clinic's
              own key above, so its card stays out (components/PixAsaas.tsx) */}

          {aba === "dados" && <Dados />}
          </Suspense>
        </div>
      </div>
    </>
  );
}

type SetF = <K extends keyof Profile>(k: K, v: Profile[K]) => void;

/** Where the clinic is: the address the companies send their people to, with the CEP search. The clinic's page and
 *  site show it (with the map) only with the switch on; the same address as Meu site, Onde atende. */
function EnderecoClinica({ f, set, ver }: { f: Profile; set: SetF; ver: (c: string, campo?: keyof Profile) => string | undefined }) {
  const toast = useToast();
  const [buscando, setBuscando] = useState(false);
  const buscar = async () => {
    const n = (f.end_cep || "").replace(/\D/g, "");
    if (n.length !== 8) { toast("O CEP tem 8 números.", true); return; }
    setBuscando(true);
    try {
      const d = await api.get<{ rua: string; bairro: string; cidade: string; uf: string }>(`/cep/${n}`);
      if (!f.end_logradouro && d.rua) set("end_logradouro", d.rua);
      if (d.bairro) set("end_bairro", d.bairro);
      if (d.cidade) set("cidade", d.cidade);
      if (d.uf) set("end_uf", d.uf);
    } catch (e) { toast((e as Error).message, true); } finally { setBuscando(false); }
  };
  return (
    <div role="group" aria-labelledby="cfg-endereco-t" style={{ display: "grid", gap: 12, marginTop: 6 }}>
      <h2 className="h3" id="cfg-endereco-t" style={{ margin: 0 }}>Endereço da clínica</h2>
      <div className="row" style={{ gap: 8, alignItems: "flex-end" }}>
        <Campo id="cfg-end_cep" label="CEP" erro={ver("end_cep")}>
          <input {...marcar("cfg-end_cep", ver("end_cep"))} inputMode="numeric" maxLength={9} value={mascaraCep(f.end_cep || "")} onChange={(e) => set("end_cep", soDigitos(e.target.value).slice(0, 8))} placeholder="13000-000" autoComplete="postal-code" style={{ maxWidth: 160 }} />
        </Campo>
        <button type="button" className="btn" disabled={buscando} onClick={buscar} style={{ marginBottom: ver("end_cep") ? 22 : 0 }}>{buscando ? "Buscando" : "Buscar pelo CEP"}</button>
      </div>
      <Field label="Rua e número"><input className="input" maxLength={120} value={f.end_logradouro || ""} onChange={(e) => set("end_logradouro", e.target.value)} placeholder="Av. das Indústrias, 1200, sala 3" autoComplete="street-address" /></Field>
      <div className="tres">
        <Field label="Bairro"><input className="input" maxLength={60} value={f.end_bairro || ""} onChange={(e) => set("end_bairro", e.target.value)} /></Field>
        <Field label="Cidade"><input className="input" maxLength={60} value={f.cidade} onChange={(e) => set("cidade", e.target.value)} placeholder="Campinas" /></Field>
        <Campo id="cfg-end_uf" label="Estado" erro={ver("end_uf")}>
          <input {...marcar("cfg-end_uf", ver("end_uf"))} maxLength={2} value={f.end_uf || ""} onChange={(e) => set("end_uf", e.target.value.toUpperCase())} placeholder="SP" />
        </Campo>
      </div>
      <label className="row small" style={{ gap: 10 }}>
        <input type="checkbox" className="switch" checked={!!f.mostrar_endereco} onChange={(e) => set("mostrar_endereco", e.target.checked)} />
        <span>Mostrar o endereço na página e no site da clínica, com o mapa</span>
      </label>
      {!!f.mostrar_endereco && !(f.end_logradouro || "").trim() && !(f.end_bairro || "").trim() && <p className="small muted" style={{ margin: 0 }}>Preencha a rua ou o bairro para o endereço aparecer.</p>}
    </div>
  );
}

/** Values, length, the cancellation rule, the days and hours of work, with what the page will offer said in a line. */
function Atendimento({ f, base, set, ver, intervalo, acoes }: { f: Profile; base: Profile; set: SetF; ver: (c: string, campo?: keyof Profile) => string | undefined;
  intervalo: boolean; acoes: ReactNode }) {
  // the free times the page offers, with the hours as they are saved (the public page's own answer)
  const { data: livres } = useData<{ livres: string[] }>(f.mostrar_horarios ? `/c/${f.slug}/livres` : null);
  const salvas = igual(f.horarios, base.horarios) && f.duracao === base.duracao;
  const erroFim = ver("fim", "horarios"), erroIntervalo = ver("intervalo", "horarios");
  return (
    <section className="card" style={{ maxWidth: 720 }}>
      <div className="form">
        <div className="two">
          <Campo id="cfg-valor_sessao" label="Valor padrão da sessão (R$)" hint="Cada paciente pode ter o seu." erro={ver("valor_sessao")}>
            <input {...marcar("cfg-valor_sessao", ver("valor_sessao"))} type="number" min={1} step={5} value={f.valor_sessao} onChange={(e) => set("valor_sessao", Number(e.target.value))} />
          </Campo>
          <Campo id="cfg-duracao" label="Duração da sessão (minutos)" erro={ver("duracao")}>
            <input {...marcar("cfg-duracao", ver("duracao"))} type="number" min={15} max={240} step={5} value={f.duracao} onChange={(e) => set("duracao", Number(e.target.value))} />
          </Campo>
        </div>
        <Field label="Cancelamento sem cobrança até" hint="Quando o paciente desmarca com menos tempo, a sessão continua cobrada.">
          <select className="input" value={f.antecedencia_cancelamento} onChange={(e) => set("antecedencia_cancelamento", Number(e.target.value))}>
            {[0, 12, 24, 48].map((h) => <option key={h} value={h}>{h === 0 ? "Sem regra" : `${h} horas antes`}</option>)}
          </select>
        </Field>
        <Field label="Antecedência para marcar e remarcar" hint="O paciente remarca sozinho pelo celular, e quem chega pela sua página escolhe um horário livre, sempre com pelo menos este tempo.">
          <select className="input" value={f.antecedencia_agendamento} onChange={(e) => set("antecedencia_agendamento", Number(e.target.value))}>
            {[2, 12, 24, 48, 72].map((h) => <option key={h} value={h}>{h} horas</option>)}
          </select>
        </Field>
        <fieldset className="field" style={{ border: 0, padding: 0, margin: 0 }}>
          <legend style={{ padding: 0, marginBottom: 7, fontSize: 12.5, fontWeight: 500 }}>Dias de atendimento</legend>
          <div className="toggle-row">
            {DIAS.map((d, i) => {
              const on = f.horarios.dias.includes(i);
              return <button key={d} type="button" aria-pressed={on} className={`opt ${on ? "on" : ""}`}
                onClick={() => set("horarios", { ...f.horarios, dias: on ? f.horarios.dias.filter((x) => x !== i) : [...f.horarios.dias, i].sort((a, b) => a - b) })}>{d}</button>;
            })}
          </div>
        </fieldset>
        <div className="two">
          <Field label="Primeira sessão às"><input className="input" type="time" value={f.horarios.inicio} onChange={(e) => set("horarios", { ...f.horarios, inicio: e.target.value })} /></Field>
          <Campo id="cfg-fim" label="Última termina às" erro={erroFim}>
            <input {...marcar("cfg-fim", erroFim)} type="time" value={f.horarios.fim} onChange={(e) => set("horarios", { ...f.horarios, fim: e.target.value })} />
          </Campo>
        </div>
        <label className="row" style={{ gap: 10, fontSize: 14 }}>
          <input type="checkbox" className="switch" checked={intervalo} onChange={(e) => set("horarios", { ...f.horarios, intervalo: e.target.checked ? ["12:00", "13:00"] : [] })} />
          Intervalo para almoço
        </label>
        {intervalo && (
          <div className="two">
            <Field label="Das"><input id="cfg-intervalo" className={`input ${erroIntervalo ? "erro" : ""}`} aria-invalid={erroIntervalo ? true : undefined} aria-describedby={erroIntervalo ? "cfg-intervalo-erro" : undefined}
              type="time" value={f.horarios.intervalo[0]} onChange={(e) => set("horarios", { ...f.horarios, intervalo: [e.target.value, f.horarios.intervalo[1] as string] })} /></Field>
            <Field label="Até"><input className={`input ${erroIntervalo ? "erro" : ""}`} aria-invalid={erroIntervalo ? true : undefined} aria-describedby={erroIntervalo ? "cfg-intervalo-erro" : undefined}
              type="time" value={f.horarios.intervalo[1]} onChange={(e) => set("horarios", { ...f.horarios, intervalo: [f.horarios.intervalo[0] as string, e.target.value] })} /></Field>
            {erroIntervalo && <span id="cfg-intervalo-erro" className="hint end-erro" style={{ gridColumn: "1 / -1", marginTop: -6 }}>{erroIntervalo}</span>}
          </div>
        )}
        {f.horarios.dias.length === 0
          ? <p className="note small" style={{ margin: 0 }}>Sem nenhum dia marcado, a sua página e os pacientes não encontram horários para marcar ou remarcar.</p>
          : !erroFim && !erroIntervalo && <p className="small" style={{ margin: 0 }}>{resumoHorarios(f.horarios)}</p>}
        {salvas && f.horarios.dias.length > 0 && livres && livres.livres.length === 0 && (
          <p className="note small" style={{ margin: 0 }}>Nas próximas duas semanas, a sua página não tem nenhum horário livre para oferecer. Confira os dias e horários, os bloqueios da agenda e a antecedência para marcar.</p>
        )}
        <p className="small muted" style={{ margin: 0 }}>O contrato com o paciente usa a duração e a regra de cancelamento daqui. <a href="/configuracoes?aba=contrato" onClick={(e) => { e.preventDefault(); navigate("/configuracoes?aba=contrato", true); }}>Ver o contrato</a></p>
        {acoes}
      </div>
    </section>
  );
}

/** Erasing the clinic's data: what goes and what stays (app/seed.reset empties the companies, their workers, the exams
 *  and records, the SST documents, the invoices and the portal's logins), the NR-7's twenty years, and APAGAR with the
 *  password (and the app's code). */
function Dados() {
  const toast = useToast();
  const { data: emp } = useData<{ empresas: { id: number }[] }>("/oc/empresas");
  const { data: dois } = useData<DoisFatores>("/conta/2fa");
  const [abrir, setAbrir] = useState(false);
  const [txt, setTxt] = useState("");
  const [senha, setSenha] = useState("");
  const [codigo, setCodigo] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const app = !!dois?.ativo;
  const pode = txt.trim().toUpperCase() === "APAGAR" && !!senha && (!app || codigo.trim().length >= 6) && !busy;
  const fechar = () => { setAbrir(false); setTxt(""); setSenha(""); setCodigo(""); setErro(null); };
  const apagar = async () => {
    setBusy(true); setErro(null);
    try {
      await api.post("/reset", { confirmar: txt, senha, codigo });
      fechar();
      toast("Pronto. Os dados da clínica foram apagados.");
      changed();
      navigate("/");
    } catch (e) { setErro((e as Error).message); } finally { setBusy(false); }
  };
  const n = emp?.empresas.length ?? null;
  // the whole clinic in one file (LGPD, art. 18): the server writes it while this waits
  const [baixando, setBaixando] = useState(false);
  const baixarTudo = async () => {
    if (baixando) return;
    setBaixando(true);
    try {
      await baixar("/exportar", `navid-dados-${isoDate(new Date())}.zip`);
      toast("Pronto. O arquivo com os dados da clínica foi baixado.");
    } catch (e) { toast((e as Error).message, true); } finally { setBaixando(false); }
  };
  return (
    <section className="card col" style={{ maxWidth: 720, gap: 16 }}>
      <div>
        <h2 className="h3" style={{ marginBottom: 6 }}>Onde ficam os dados</h2>
        <p className="small">Os dados da clínica ficam num arquivo só dela, separado das outras clínicas do Navid, num disco criptografado em São Paulo, com uma cópia por dia e uma cópia cifrada toda noite fora dele.</p>
      </div>
      <div className="col" style={{ gap: 8 }}>
        <h2 className="h3">Baixar todos os dados</h2>
        <p className="small muted" style={{ margin: 0 }}>Um arquivo ZIP com os dados da clínica, em planilhas (CSV) e textos. Abre no Excel, no Google Planilhas ou em outro sistema.</p>
        <p className="small muted" style={{ margin: 0 }}>O arquivo pode ter dados de saúde dos colaboradores das empresas: guarde num lugar protegido.</p>
        <div><button type="button" className="btn" disabled={baixando} onClick={baixarTudo}><Download size={16} aria-hidden />{baixando ? "Preparando o arquivo..." : "Baixar todos os dados da clínica (ZIP)"}</button></div>
      </div>
      <div className="col" style={{ gap: 8 }}>
        <h2 className="h3">Apagar todos os dados da clínica</h2>
        <p className="small muted" style={{ margin: 0 }}>Apaga as empresas e os colaboradores, os atendimentos, os exames, os prontuários e os ASOs, o PGR, o PCMSO e os documentos de SST, os eventos do eSocial, as faturas e os lançamentos do fluxo de caixa, e os acessos do portal das empresas. O seu nome, o CRM, a marca, a equipe e os custos ficam.</p>
        <p className="note small" style={{ margin: 0 }}>O prontuário de cada colaborador precisa ser guardado por no mínimo 20 anos depois do desligamento (NR-7, item 7.6.1.1). Antes de apagar, baixe todos os dados acima e guarde o arquivo.</p>
      </div>
      <div><button type="button" className="btn perigo" disabled={n === 0} onClick={() => setAbrir(true)}>Apagar todos os dados da clínica</button></div>
      {n === 0 && <p className="small muted" style={{ margin: 0 }}>Não há empresas cadastradas.</p>}
      {abrir && (
        <Drawer centro pequeno title="Apagar todos os dados da clínica?" onClose={fechar} sujo={!!(txt || senha || codigo)}
          footer={<>
            <button type="button" className="btn ghost" onClick={fechar}>Manter os dados</button>
            <button type="button" className="btn perigo" disabled={!pode} onClick={apagar}>{busy ? "Apagando..." : "Apagar todos os dados da clínica"}</button>
          </>}>
          <div className="form">
            <p style={{ margin: 0 }}>{n ? `${plural(n, "empresa", "empresas")}, com os colaboradores, os atendimentos, os prontuários, os documentos de SST e as faturas, saem da clínica.` : "As empresas, os colaboradores, os atendimentos, os prontuários e as faturas saem da clínica."} <b>Não dá para desfazer.</b></p>
            <Field label="Para confirmar, digite APAGAR"><input className="input" value={txt} onChange={(e) => setTxt(e.target.value)} autoComplete="off" spellCheck={false} autoFocus /></Field>
            <CampoSenha label="Sua senha" value={senha} set={setSenha} autoComplete="current-password" />
            {app && <Field label="Código do aplicativo autenticador, ou um de recuperação"><input className="input" value={codigo} onChange={(e) => setCodigo(e.target.value)} autoComplete="one-time-code" maxLength={9} /></Field>}
            {erro && <p className="note small" role="alert" style={{ margin: 0 }}>{erro}</p>}
          </div>
        </Drawer>
      )}
    </section>
  );
}

/** Name, photo, colours and words: what turns the platform into this clinic's own. */
function Aparencia({ f, set, ia, acoes }: { f: Profile; set: SetF; ia: boolean | null; acoes: ReactNode }) {
  const { reloadOv } = useApp();
  const [copiado, setCopiado] = useState(false);
  // the clinic's page as a visitor sees it: the theme chosen for it in Layout, or the app's own; either can be tried
  const appEscuro = () => document.documentElement.dataset.theme ? document.documentElement.dataset.theme === "dark" : window.matchMedia("(prefers-color-scheme: dark)").matches;
  const tp = f.estilo?.tema_paciente;
  const [escuro, setEscuro] = useState(() => tp === "escuro" || (tp !== "claro" && appEscuro()));
  const link = enderecoPublico(f.slug, f.dominio);
  const nomeC = f.nome_consultorio.trim() || f.nome || "Sua clínica";
  const cor = f.cor || PADRAO.cor, escura = f.cor_escura || PADRAO.cor_escura;
  // each picture is cropped (components/Fotos.tsx) and saved at once; the form keeps its new address (another version:
  // the new picture shows at once), and "Salvar" never sends it
  const icone = useFotoPerfil("foto", (url, t) => { set("foto", url); if (url) set("foto_tipo", t); reloadOv(); }, [cor, escura]);
  const psi = useFotoPerfil("foto_psi", (url) => { set("foto_psi", url); reloadOv(); }, [cor, escura]);
  // a member of the team changes the photo of whoever runs the clinic, not their own
  const membro = useAcesso().membro;
  const dono = first(f.nome || "") || "quem atende";
  return (
    <>
    {ia === true && (
      <section className="card ia-convite" aria-label="Personalizar com IA">
        <div className="col" style={{ gap: 4 }}>
          <h2 className="h3">Montar com IA a partir do seu site antigo</h2>
          <p className="small muted">Mande prints do site ou dos posts, o logo e fotos do espaço. A IA propõe cores, letras, capa e textos, e você vê a prévia antes de aplicar.</p>
        </div>
        <button type="button" className="btn primary" onClick={() => navigate("/configuracoes?aba=personalizar", true)}>Personalizar com IA</button>
      </section>
    )}
    <div className="grid g-wide" style={{ alignItems: "start" }}>
      <section className="card col" style={{ gap: 18 }}>
        <div className="form">
          <Field label="Nome da clínica" hint="Aparece no menu, na página da clínica, no portal das empresas e nas faturas. Vazio: aparece o seu nome.">
            <input className="input" value={f.nome_consultorio} maxLength={80} onChange={(e) => set("nome_consultorio", e.target.value)} placeholder={`Clínica ${f.nome}`} />
          </Field>
          <div className="field">
            <span>Ícone da clínica</span>
            <div className="row wrap" style={{ gap: 14 }}>
              <Retrato m={{ foto: f.foto, foto_tipo: f.foto_tipo, nome_consultorio: nomeC }} size={72} />
              <div className="col" style={{ gap: 6 }}>
                <div className="row wrap">
                  <button type="button" className="btn" onClick={() => icone.escolher("foto")}>{f.foto && f.foto_tipo !== "logo" ? "Trocar foto" : "Enviar foto"}</button>
                  {icone.toque && <button type="button" className="btn" onClick={icone.tirarFoto}>Tirar foto</button>}
                  <button type="button" className="btn" onClick={() => icone.escolher("logo")}>{f.foto && f.foto_tipo === "logo" ? "Trocar logo" : "Enviar logo"}</button>
                  {f.foto && icone.podeAjustar && <button type="button" className="btn" onClick={() => icone.ajustar(f.foto_tipo === "logo" ? "logo" : "foto")}>Ajustar o recorte</button>}
                  {f.foto && <button type="button" className="btn ghost" onClick={icone.tirar}>Tirar</button>}
                </div>
                <span className="hint">Aparece no menu, na página da clínica e no portal das empresas. Antes de salvar, você posiciona e dá zoom. Logo: um quadrado de 512 px com o fundo transparente. Foto: vira um círculo. Sem imagem, aparecem as iniciais.</span>
              </div>
              {icone.elemento}
            </div>
          </div>
          <div className="field">
            <span>{membro ? `Foto de ${dono}` : "Sua foto"}</span>
            <div className="row wrap" style={{ gap: 14 }}>
              {f.foto_psi ? <img className="foto-psi-mini" src={f.foto_psi} alt={membro ? `Foto de ${dono}` : "A sua foto"} style={{ width: 72 }} /> : <span className="retrato ini" style={{ width: 72, height: 72, fontSize: 27 }} aria-hidden>{(f.nome || "?")[0].toUpperCase()}</span>}
              <div className="col" style={{ gap: 6 }}>
                <div className="row wrap">
                  <button type="button" className="btn" onClick={() => psi.escolher()}>{f.foto_psi ? (membro ? "Trocar a foto" : "Trocar a sua foto") : membro ? "Enviar a foto" : "Enviar a sua foto"}</button>
                  {psi.toque && <button type="button" className="btn" onClick={psi.tirarFoto}>Tirar foto</button>}
                  {f.foto_psi && psi.podeAjustar && <button type="button" className="btn" onClick={() => psi.ajustar()}>Ajustar o recorte</button>}
                  {f.foto_psi && <button type="button" className="btn ghost" onClick={psi.tirar}>Tirar</button>}
                </div>
                <span className="hint">{membro ? `A foto de ${dono} aparece` : "A sua foto aparece"} na página e no site da clínica, ao lado do nome do(a) responsável. Retrato 4:5, em 800 × 1000. Fica salva na hora.</span>
              </div>
              {psi.elemento}
            </div>
          </div>
          <div className="field">
            <span>Cores</span>
            <div className="lp-swatches" role="radiogroup" aria-label="Combinações prontas">
              {PALETAS.map((x) => {
                const on = x.cor.toLowerCase() === cor.toLowerCase() && x.cor_escura.toLowerCase() === escura.toLowerCase();
                return <button key={x.nome} type="button" role="radio" aria-checked={on} title={x.nome}
                  onClick={() => { set("cor", x.cor); set("cor_escura", x.cor_escura); }}
                  style={{ background: `linear-gradient(135deg, ${x.cor} 0 55%, ${x.cor_escura} 55% 100%)` }}><span className="sr-only">{x.nome}</span></button>;
              })}
            </div>
            <div className="two" style={{ marginTop: 8 }}>
              <label className="cor-campo"><input type="color" value={cor} onChange={(e) => set("cor", e.target.value)} /><span><b>Cor de destaque</b><span className="hint">{cor.toUpperCase()}, botões, avisos e marcadores</span></span></label>
              <label className="cor-campo"><input type="color" value={escura} onChange={(e) => set("cor_escura", e.target.value)} /><span><b>Cor do menu</b><span className="hint">{escura.toUpperCase()}, menu lateral e cartões escuros</span></span></label>
            </div>
            {sobre(escura) !== "#FFFFFF" && <span className="small" style={{ color: "var(--warn)" }}>A cor do menu está clara: o texto do menu é claro e pode ficar difícil de ler. Escolha um tom mais escuro.</span>}
          </div>
          <Field label="Apresentação" hint="Na página da clínica. O que a clínica faz, para quais empresas e em que horários.">
            <textarea className="input" rows={4} maxLength={1200} value={f.apresentacao} onChange={(e) => set("apresentacao", e.target.value)}
              placeholder="Exames ocupacionais, audiometria, PCMSO e PGR para empresas da região. De segunda a sexta, das 7h às 17h." />
          </Field>
          {acoes}
        </div>
      </section>
      <section className="col cfg-lado" style={{ gap: 14 }}>
        <div className="card col" style={{ gap: 8 }}>
          <h2 className="h3">Página da sua clínica</h2>
          <p className="small muted">As empresas conhecem a clínica e entram no portal por aqui. Dá para pôr na assinatura do e-mail, nas propostas e no cartão.</p>
          <div className="invite-link"><div className="code">{link}</div></div>
          <div className="row wrap">
            <button type="button" className="btn sm" onClick={async () => { try { await navigator.clipboard.writeText(link); setCopiado(true); window.setTimeout(() => setCopiado(false), 2000); } catch { /* the link is on screen to select */ } }}>{copiado ? "Copiado" : "Copiar link"}</button>
            <a className="btn sm ghost" href={`/c/${f.slug}`} target="_blank" rel="noreferrer">Abrir numa aba</a>
          </div>
        </div>
        <div className="row" style={{ justifyContent: "space-between", gap: 8, maxWidth: 340, width: "100%", justifySelf: "center", alignSelf: "center" }}>
          <span className="small muted">Prévia da página</span>
          <div className="toggle-row" role="group" aria-label="Tema da prévia">
            <button type="button" className={`opt ${!escuro ? "on" : ""}`} aria-pressed={!escuro} onClick={() => setEscuro(false)} aria-label="Prévia clara"><Sun size={14} aria-hidden /></button>
            <button type="button" className={`opt ${escuro ? "on" : ""}`} aria-pressed={escuro} onClick={() => setEscuro(true)} aria-label="Prévia escura"><Moon size={14} aria-hidden /></button>
          </div>
        </div>
        <div className="lp-phone-mock" data-tema={escuro ? "escuro" : "claro"} style={{ ...tema({ cor, cor_escura: escura }, escuro), maxWidth: 340 }} aria-label="Prévia da página da clínica no celular">
          <div className="lp-pm-head"><Retrato m={{ foto: f.foto, foto_tipo: f.foto_tipo, nome_consultorio: nomeC }} size={40} /><b>{nomeC}</b></div>
          <div className="lp-pm-card">
            <b style={{ fontFamily: "var(--font-display)", fontSize: 21, fontWeight: 500 }}>{nomeC}</b>
            <p className="small">Medicina e segurança do trabalho{f.cidade ? ` ${naCidade(f.cidade)}` : ""}</p>
            {responsavelTecnico(f) && <p className="small muted">{responsavelTecnico(f)}</p>}
            {f.apresentacao && <p className="small muted" style={{ whiteSpace: "pre-wrap" }}>{f.apresentacao.slice(0, 220)}{f.apresentacao.length > 220 ? " (continua)" : ""}</p>}
            <span className="lp-pm-btn">Portal da empresa: entrar</span>
          </div>
          <span className="lp-pm-foot">Navid · Medicina do Trabalho</span>
        </div>
      </section>
    </div>
    </>
  );
}

/** One choice among a few, each shown as a small sample of what it does. */
function Escolha<K extends keyof Estilo>({ f, set, chave, titulo, dica, opcoes }: {
  f: Profile; set: SetF; chave: K; titulo: string; dica: string; opcoes: { v: Estilo[K]; nome: string; desc: string; amostra?: React.ReactNode }[];
}) {
  const atual = (f.estilo ?? ESTILO_PADRAO)[chave];
  return (
    <fieldset className="lay-grupo">
      <legend>{titulo}</legend>
      <span className="hint">{dica}</span>
      <div className="lay-opcoes" role="radiogroup" aria-label={titulo}>
        {opcoes.map((o) => (
          <button key={o.v} type="button" role="radio" aria-checked={atual === o.v} className={`lay-op ${atual === o.v ? "on" : ""}`}
            onClick={() => set("estilo", { ...ESTILO_PADRAO, ...f.estilo, [chave]: o.v })}>
            {o.amostra}
            <b>{o.nome}</b>
            <span className="tiny muted">{o.desc}</span>
          </button>
        ))}
      </div>
    </fieldset>
  );
}

const FONTES: Record<Estilo["fonte"], string> = {
  atual: '"Inter Tight", system-ui, sans-serif',
  editorial: '"Newsreader", Georgia, serif',
  moderna: '"IBM Plex Sans", system-ui, sans-serif',
  classica: 'Georgia, "Iowan Old Style", "Palatino Linotype", serif',
  sistema: "system-ui, -apple-system, \"Segoe UI\", Roboto, sans-serif",
};

/** Everything about the look besides colours and pictures: type, corners, density, menu, the clinic's page and its theme. */
function Layout({ f, set, acoes }: { f: Profile; set: SetF; acoes: ReactNode }) {
  const amostraFonte = (k: Estilo["fonte"]) => <span className="lay-amostra" style={{ fontFamily: FONTES[k] }}>Aa Clínica</span>;
  const amostraCanto = (r: string) => <span className="lay-canto" style={{ borderRadius: r }} aria-hidden />;
  return (
    <section className="card col" style={{ gap: 22, maxWidth: 860 }}>
      <div className="col" style={{ gap: 4 }}>
        <h2 className="h3">Layout da clínica</h2>
        <p className="small muted">Muda na hora, para você ver. Vale para o painel da equipe, o portal das empresas e a página da clínica. Salve para guardar.</p>
      </div>
      <Escolha f={f} set={set} chave="fonte" titulo="Letra dos títulos" dica="O texto corrido continua na letra de leitura do app."
        opcoes={[
          { v: "atual", nome: "Atual", desc: "Sem serifa, firme e leve. A padrão.", amostra: amostraFonte("atual") },
          { v: "editorial", nome: "Editorial", desc: "Serifada e elegante.", amostra: amostraFonte("editorial") },
          { v: "moderna", nome: "Moderna", desc: "Sem serifa, direta.", amostra: amostraFonte("moderna") },
          { v: "classica", nome: "Clássica", desc: "Serifada tradicional.", amostra: amostraFonte("classica") },
          { v: "sistema", nome: "Do aparelho", desc: "A letra do celular ou do computador, em tudo.", amostra: amostraFonte("sistema") },
        ]} />
      <Escolha f={f} set={set} chave="cantos" titulo="Cantos" dica="Botões, cartões e campos."
        opcoes={[
          { v: "suaves", nome: "Suaves", desc: "Levemente arredondados.", amostra: amostraCanto("10px") },
          { v: "retos", nome: "Retos", desc: "Sóbrio, quase quadrado.", amostra: amostraCanto("3px") },
          { v: "redondos", nome: "Redondos", desc: "Botões em pílula, mais acolhedor.", amostra: amostraCanto("18px") },
        ]} />
      <Escolha f={f} set={set} chave="densidade" titulo="Espaçamento" dica="Compacto mostra mais coisas por tela."
        opcoes={[
          { v: "confortavel", nome: "Confortável", desc: "Mais respiro entre os blocos." },
          { v: "compacta", nome: "Compacto", desc: "Mais informação de uma vez." },
        ]} />
      <Escolha f={f} set={set} chave="menu" titulo="Menu lateral" dica="O escuro usa a cor do menu escolhida em Aparência."
        opcoes={[
          { v: "escuro", nome: "Escuro", desc: "Na sua cor escura.", amostra: <span className="lay-menu" style={{ background: f.cor_escura || PADRAO.cor_escura }} aria-hidden /> },
          { v: "claro", nome: "Claro", desc: "Da cor da página, com o destaque na sua cor.", amostra: <span className="lay-menu claro" aria-hidden /> },
        ]} />
      <Escolha f={f} set={set} chave="pagina" titulo="Página da clínica" dica="A página do link da clínica, onde as empresas chegam."
        opcoes={[
          { v: "capa", nome: "Com capa", desc: "Uma faixa na sua cor escura no topo." },
          { v: "simples", nome: "Simples", desc: "Sem faixa, só o logo, o nome e o texto." },
        ]} />
      <Escolha f={f} set={set} chave="tema_paciente" titulo="Tema da página da clínica" dica="Para quem visita a página e o site da clínica."
        opcoes={[
          { v: "aparelho", nome: "Do aparelho", desc: "Claro ou escuro, como o celular ou o computador de quem visita." },
          { v: "claro", nome: "Sempre claro", desc: "Fundo claro." },
          { v: "escuro", nome: "Sempre escuro", desc: "Fundo escuro." },
        ]} />
      {acoes}
    </section>
  );
}

/** The clinic's address: the link of its page and of every invite (the team's and the company portal's). */
function Endereco({ f, onTrocado }: { f: Profile; onTrocado: (p: Profile) => void }) {
  const act = useAction();
  const [novo, setNovo] = useState(f.slug);
  useEffect(() => { setNovo(f.slug); }, [f.slug]);  // after a change, the field shows the address as it was saved
  const [check, setCheck] = useState<{ slug: string; livre: boolean; motivo: string } | null>(null);
  const [copiado, setCopiado] = useState(false);
  const limpo = novo.trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9-]+/g, "-").replace(/^-+/, "");
  useEffect(() => {
    if (limpo === f.slug) { setCheck(null); return; }
    const t = window.setTimeout(() => { api.get<{ slug: string; livre: boolean; motivo: string }>(`/endereco/disponivel?slug=${encodeURIComponent(limpo)}`).then(setCheck, () => setCheck(null)); }, 350);
    return () => window.clearTimeout(t);
  }, [limpo, f.slug]);
  const atual = enderecoPublico(f.slug, f.dominio);
  const prefixo = f.dominio ? "" : `${location.host}/c/`;
  const sufixo = f.dominio ? `.${f.dominio}` : "";
  const trocar = async () => {
    const r = await act(() => api.post<Profile>("/endereco", { slug: limpo }), "Endereço trocado. O antigo continua levando para o novo.");
    if (r) onTrocado(r);
  };
  const copiar = async () => {
    try { await navigator.clipboard.writeText(atual); setCopiado(true); window.setTimeout(() => setCopiado(false), 2000); } catch { /* the address stays selectable on screen */ }
  };
  return (
    <div className="col" style={{ gap: 18, maxWidth: 720 }}>
    <section className="card col" style={{ gap: 18 }}>
      <div className="col" style={{ gap: 4 }}>
        <h2 className="h3">O link da sua página</h2>
        <p className="small muted">É o link da página da clínica: vai no cartão, nas propostas e em cada convite da equipe e do portal das empresas. As empresas e a equipe entram por ele.</p>
      </div>
      <div className="row wrap" style={{ gap: 10 }}>
        <code className="end-atual">{atual}</code>
        <button type="button" className="btn sm" onClick={copiar}>{copiado ? "Copiado" : "Copiar"}</button>
        <a className="btn sm ghost" href={atual} target="_blank" rel="noreferrer">Abrir</a>
      </div>
      <label className="field">
        <span>Novo endereço</span>
        <div className="end-campo">
          {prefixo && <span className="end-fixo">{prefixo}</span>}
          <input id="novo-endereco" className="input" value={novo} maxLength={40} spellCheck={false} autoCapitalize="none" onChange={(e) => setNovo(e.target.value)} aria-describedby="end-status" />
          {sufixo && <span className="end-fixo">{sufixo}</span>}
        </div>
        <span id="end-status" className={`hint ${check && !check.livre ? "end-erro" : ""}`} role="status">
          {limpo === f.slug ? "Esse é o endereço atual." : !check ? "Conferindo..." : check.livre ? `Disponível: ${enderecoPublico(limpo, f.dominio)}` : check.motivo}
        </span>
      </label>
      <p className="small muted">De 3 a 40 letras minúsculas, números e hífen. Use o nome da clínica, por exemplo ocupar ou saude-ocupacional-campinas. Quando você troca, o endereço antigo continua funcionando e leva para o novo, então convites e links já enviados não quebram.</p>
      <div><button type="button" className="btn primary" disabled={limpo === f.slug || !check?.livre} onClick={trocar}>Trocar endereço</button></div>
    </section>
    <DominioProprio f={f} atual={atual} />
    </div>
  );
}

const SITUACAO: Record<SituacaoDominio, [string, "ok" | "bad" | "warn"]> = { livre: ["Livre", "ok"], ocupado: ["Já tem dono", "bad"], incerto: ["Não deu para ver agora", "warn"] };
const PEDIDO_PSI: Record<StatusPedido, [string, "ok" | "bad" | "warn" | "brand" | "outline"]> = {
  novo: ["Recebido", "brand"], andamento: ["Em andamento", "warn"], concluido: ["Concluído", "ok"], recusado: ["Não deu certo", "bad"], cancelado: ["Cancelado", "outline"],
};

/** Ready-made names from the clinic's own: ocupar.com.br, clinicaocupar.com.br, ocuparsaude.com.br,
 *  ocuparcampinas.com.br... (the person's name only when the clinic has none). */
function sugestoesDominio(nome: string, consultorio: string, cidade: string): string[] {
  const palavras = (s: string, fora: string[]) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().split(/[^a-z0-9]+/)
    .filter((w) => w.length > 1 && !fora.includes(w));
  const genericas = ["de", "da", "do", "das", "dos", "e", "dra", "dr", "clinica", "consultorio", "espaco", "centro", "saude", "ocupacional", "medicina",
    "trabalho", "seguranca", "sst", "ltda", "me", "eireli", "sa"];
  const c = palavras(consultorio, genericas), todas = palavras(consultorio, ["de", "da", "do", "das", "dos", "e", "ltda", "me", "eireli", "sa"]);
  const base = c.join("") || palavras(nome, genericas)[0] || "";
  if (!base) return [];
  const lugar = palavras(cidade, ["de", "da", "do", "das", "dos"]).join("");
  const ideias = [`${base}.com.br`, `clinica${base}.com.br`, `${base}saude.com.br`, lugar && `${base}${lugar}.com.br`,
    todas.length > 1 && `${todas.join("")}.com.br`, `${base}sst.com.br`];
  return [...new Set(ideias.filter((x): x is string => !!x && x.split(".")[0].length <= 26))].slice(0, 5);
}

/** A domain of their own: see whether it is free, and ask Navid's team to buy it or to point the one they have. */
function DominioProprio({ f, atual }: { f: Profile; atual: string }) {
  const act = useAction();
  const { data, error } = useData<{ pedidos: PedidoDominio[]; ligados: string[] }>("/dominio/pedidos");
  const [nome, setNome] = useState("");
  const [vistos, setVistos] = useState<Record<string, VerificacaoDominio>>({});
  const [vendo, setVendo] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [erroContato, setErroContato] = useState<string | null>(null);
  const [tipo, setTipo] = useState<"comprar" | "apontar">("comprar");
  const [outras, setOutras] = useState("");
  const [contato, setContato] = useState(f.telefone || "");
  const [obs, setObs] = useState("");
  const [outro, setOutro] = useState(false);
  const sugestoes = useMemo(() => sugestoesDominio(f.nome, f.nome_consultorio, f.cidade), [f.nome, f.nome_consultorio, f.cidade]);
  const r = vistos[nome.trim().toLowerCase()];
  const ver = async (alvo: string) => {
    if (!alvo.trim()) { setErro("Escreva o domínio que você quer."); return; }
    setVendo(alvo); setErro(null);
    try {
      const v = await api.get<VerificacaoDominio>(`/dominio/verificar?nome=${encodeURIComponent(alvo.trim())}`);
      setVistos((x) => ({ ...x, [v.dominio]: v }));
      setNome(v.dominio);
    } catch (e) { setErro((e as Error).message); } finally { setVendo(null); }
  };
  const pedir = async () => {
    if (!nome.trim()) { setErro("Escreva o domínio que você quer."); document.getElementById("dom-nome")?.focus(); return; }
    const fone = contato.replace(/\D/g, "");
    if (fone.length < 10 || fone.length > 13) {
      setErroContato("Escreva o WhatsApp com DDD, para a equipe falar com você. Por exemplo, 11987654321.");
      document.getElementById("dom-contato")?.focus();
      return;
    }
    const ok = await act(() => api.post("/dominio/pedidos", { dominio: nome.trim(), tipo, alternativas: outras.split(/[\s,;]+/).filter(Boolean), contato, observacao: obs }),
      "Pedido enviado. A equipe do Navid vai falar com você pelo WhatsApp.");
    if (ok) { setNome(""); setOutras(""); setObs(""); setErro(null); }
  };
  const ligados = data?.ligados ?? [];
  const pedidos = data?.pedidos ?? [];
  return (
    <section className="card col" style={{ gap: 18 }}>
      <div className="col" style={{ gap: 4 }}>
        <h2 className="h3">Domínio próprio</h2>
        <p className="small muted">O endereço <b>{atual.replace(/^https?:\/\//, "")}</b> continua funcionando. Com um domínio próprio, as empresas também chegam por um endereço só da clínica, como <b>{sugestoes[1] ?? sugestoes[0] ?? "suaclinica.com.br"}</b>.</p>
      </div>
      {ligados.length > 0 && (
        <ul className="dom-no-ar">
          {ligados.map((h) => <li key={h}><Chip tone="ok" dot>No ar</Chip><a href={`https://${h}`} target="_blank" rel="noreferrer">{h}</a></li>)}
        </ul>
      )}
      {ligados.length > 0 && !outro ? (
        <div><button type="button" className="btn" onClick={() => setOutro(true)}>Pedir outro domínio</button></div>
      ) : <>
      <div className="field">
        <span id="dom-rotulo">Domínio que você quer</span>
        <form className="dom-busca" onSubmit={(e) => { e.preventDefault(); ver(nome); }}>
          <input id="dom-nome" className={`input ${erro ? "erro" : ""}`} value={nome} onChange={(e) => setNome(e.target.value)} placeholder={sugestoes[1] ?? sugestoes[0] ?? "suaclinica.com.br"} aria-labelledby="dom-rotulo"
            aria-invalid={erro ? true : undefined} aria-describedby={erro ? "dom-erro" : undefined} spellCheck={false} autoCapitalize="none" autoComplete="off" />
          <button type="submit" className="btn" disabled={!!vendo}>{vendo && vendo === nome ? "Vendo..." : "Ver se está livre"}</button>
        </form>
        {erro && <span id="dom-erro" className="hint end-erro" role="alert">{erro}</span>}
      </div>
      {r && (
        <div className="dom-resultado" role="status">
          <span className="row wrap" style={{ gap: 8 }}><code>{r.dominio}</code><Chip tone={SITUACAO[r.situacao][1]} dot>{SITUACAO[r.situacao][0]}</Chip></span>
          <span className="small">{r.motivo}</span>
          <span className="tiny muted">Preço de referência: {r.preco}{r.preco.endsWith(".") ? "" : "."} {r.aviso}</span>
        </div>
      )}
      {sugestoes.length > 0 && (
        <div className="col" style={{ gap: 8 }}>
          <span className="small strong">Ideias a partir do nome da clínica</span>
          <ul className="dom-sugestoes">
            {sugestoes.map((s) => {
              const v = vistos[s];
              return (
                <li key={s}>
                  <code>{s}</code>
                  {v && <Chip tone={SITUACAO[v.situacao][1]}>{SITUACAO[v.situacao][0]}</Chip>}
                  <button type="button" className="btn sm" disabled={!!vendo} onClick={() => ver(s)}>{vendo === s ? "Vendo..." : "Ver"}</button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      <fieldset className="dom-tipo">
        <legend className="sr-only">Como você quer o domínio</legend>
        <label>
          <input type="radio" name="dom-tipo" checked={tipo === "comprar"} onChange={() => setTipo("comprar")} />
          <span className="col" style={{ gap: 2 }}><b>Quero que o Navid compre para mim</b><span className="tiny muted">A equipe registra no nome da clínica e liga à página.</span></span>
        </label>
        <label>
          <input type="radio" name="dom-tipo" checked={tipo === "apontar"} onChange={() => setTipo("apontar")} />
          <span className="col" style={{ gap: 2 }}><b>Já tenho esse domínio</b><span className="tiny muted">A equipe só aponta o domínio para a sua clínica no Navid.</span></span>
        </label>
      </fieldset>
      {tipo === "comprar" && (
        <div className="dom-precos">
          <span className="small strong">Quanto custa e de quem fica</span>
          <ul className="g-lista">
            <li><span>.com.br</span><b>R$ 40 por ano no Registro.br</b></li>
            <li><span>.com</span><b>Em torno de R$ 60 a R$ 90 por ano</b></li>
          </ul>
          <p className="tiny muted">O domínio fica no nome da clínica, com o CNPJ: ele é da clínica, mesmo se um dia ela sair do Navid.</p>
        </div>
      )}
      <div className="form">
        <div className="two">
          <Campo id="dom-contato" label="WhatsApp para a equipe falar com você" erro={erroContato ?? undefined}>
            <input {...marcar("dom-contato", erroContato ?? undefined)} inputMode="tel" value={contato} onChange={(e) => { setContato(e.target.value); setErroContato(null); }} placeholder="11987654321" />
          </Campo>
          <Field label="Outras opções, se essa não der"><input className="input" value={outras} onChange={(e) => setOutras(e.target.value)} placeholder={sugestoes.slice(2, 4).join(", ") || "suaclinica.com.br"} spellCheck={false} autoCapitalize="none" /></Field>
        </div>
        <Field label="Observação">
          <textarea className="input" rows={2} maxLength={600} value={obs} onChange={(e) => setObs(e.target.value)}
            placeholder={tipo === "apontar" ? "Onde o domínio está registrado e se ele já tem e-mail funcionando." : "Alguma preferência? Conte aqui."} />
        </Field>
        <div><button type="button" className="btn primary" onClick={pedir}>Pedir para a equipe do Navid</button></div>
      </div>
      </>}
      {error && !data && <p className="small muted">Não deu para carregar os seus pedidos agora.</p>}
      {pedidos.length > 0 && (
        <div className="col" style={{ gap: 8 }}>
          <h3 className="small strong">Seus pedidos</h3>
          <ul className="dom-pedidos">
            {pedidos.map((p) => (
              <li key={p.id}>
                <span className="row wrap" style={{ gap: 8 }}><code>{p.dominio}</code><Chip tone={PEDIDO_PSI[p.status][1]}>{PEDIDO_PSI[p.status][0]}</Chip></span>
                <span className="tiny muted">{p.tipo === "comprar" ? "O Navid compra para você" : "Apontar o domínio que você já tem"}. Pedido em {p.criado_em.slice(8, 10)}/{p.criado_em.slice(5, 7)}/{p.criado_em.slice(0, 4)}.</span>
                {p.resposta && <p className="callout small"><b>Recado da equipe:</b> {p.resposta}</p>}
                {p.status === "novo" && <div><button type="button" className="btn sm ghost" onClick={() => act(() => api.del(`/dominio/pedidos/${p.id}`), "Pedido cancelado.")}>Cancelar pedido</button></div>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

const CONFIRMAR: Record<ConfirmarQuando, string> = { dia: "No dia da sessão", vespera: "Um dia antes", manha: "Sessões da manhã um dia antes, as outras no dia" };

/** The words of every message the consultório sends: a list to open one at a time, each with a preview for an example patient. */
function Mensagens({ f, base, set, acoes }: { f: Profile; base: Profile; set: SetF; acoes: ReactNode }) {
  const act = useAction();
  const { data } = useData<{ mensagens: MensagemPadrao[]; campos: Record<string, string> }>("/mensagens");
  const refs = useRef<Record<string, EditorContratoApi | null>>({});
  const [aberta, setAberta] = useState<string | null>(null);
  // a rule's "Editar o texto" (Automações) comes to its message: /configuracoes?aba=mensagens#msg-<chave> opens it in sight,
  // once: /mensagens loads again after every save, and that must not close the message being edited
  const peloLink = useRef(true);
  useEffect(() => {
    if (!data || !peloLink.current) return;
    peloLink.current = false;
    const chave = location.hash.startsWith("#msg-") ? decodeURIComponent(location.hash.slice(5)) : "";
    if (!data.mensagens.some((m) => m.chave === chave)) return;
    setAberta(chave);
    requestAnimationFrame(() => document.getElementById(`msg-${chave}`)?.scrollIntoView({ block: "center" }));
  }, [data]);
  if (!data) return <Loading />;
  const psi = f.nome || "quem atende você";
  // filled in as the server fills the rules' previews (logic.previa_msg): a session tomorrow at 14:00, a charge due 3
  // days ago, and the Pix sentence only with a key (logic.pix_texto). The date as the saved texts say it: never "amanhã"
  const daqui = (n: number) => { const d = new Date(); d.setDate(d.getDate() + n); return d; };
  const sessao = daqui(1), venceu = isoDate(daqui(-3));
  const chave = (base.chave_pix || "").trim();
  const exemplo: Record<string, string> = {
    nome: "Marina", paciente: "Marina Souza", psicologo: psi, Psicologo: psi, consultorio: f.nome_consultorio.trim() || psi, questionario: "PHQ-9",
    quando: `${DIAS_SEMANA[sessao.getDay()]}, ${dm(isoDate(sessao))} às 14:00`, hora: "14:00", titulo: "Registro de pensamentos", descricao: `sessão de ${dm(venceu)}`,
    valor: money(f.valor_sessao), vencimento: dm(venceu), assinatura: `${psi}${f.crp ? `, CRP ${f.crp}` : ""}`,
    pix: chave ? `Pix de ${money(f.valor_sessao)} para a chave ${chave}.` : "Me avise como prefere pagar.", link: enderecoPublico(f.slug, f.dominio, `/c/${f.slug}/convite/...`),
  };
  // only the words this message fills (a word of another message stays in braces, as the patient would get it)
  const preencher = (t: string, palavras?: string[]) => t.replace(/\{(\w+)\}/g, (m, k: string) => (!palavras || palavras.includes(k) ? exemplo[k] ?? m : m));
  // a text equal to the standard one (or empty) is kept out, so a better standard text later reaches this consultório too
  const mudar = (k: string, v: string, padrao: string) => {
    const m = { ...f.mensagens };
    if (!v.trim() || v.trim() === padrao.trim()) delete m[k]; else m[k] = v;
    set("mensagens", m);
  };
  const rotulos: Record<string, string> = Object.fromEntries(Object.entries({ ...data.campos, Psicologo: data.campos.psicologo ?? "seu nome" })
    .map(([k, v]) => [k, v[0].toUpperCase() + v.slice(1)]));
  const quando = f.confirmar_quando ?? "manha";
  const confirmar = async (q: ConfirmarQuando) => {
    set("confirmar_quando", q);
    await act(() => api.put("/profile", { confirmar_quando: q }), "Pronto. As confirmações seguem essa regra.");
  };
  return (
    <>
    <section className="card col" style={{ gap: 10 }}>
      <div className="col" style={{ gap: 4 }}>
        <h2 className="h3">Como as mensagens chegam ao paciente</h2>
        <p className="small muted">Cada mensagem fica pronta em <a href="/automacoes?aba=mensagens" onClick={onLink("/automacoes?aba=mensagens")}>Automações, Mensagens</a>, com o texto exato, para você enviar pelo seu WhatsApp ou e-mail. As de WhatsApp do dia também aparecem nas Pendências da Visão geral, com o botão Enviar pelo WhatsApp: ele abre a conversa com o texto pronto e você só aperta enviar.</p>
      </div>
      <div className="col" style={{ gap: 6 }} role="radiogroup" aria-label="Quando mandar a confirmação das sessões">
        <b className="small">Quando mandar a confirmação das sessões</b>
        {(Object.entries(CONFIRMAR) as [ConfirmarQuando, string][]).map(([k, nome]) => (
          <label key={k} className="row" style={{ gap: 8, fontSize: 14 }}>
            <input type="radio" name="confirmar_quando" checked={quando === k} onChange={() => confirmar(k)} />
            <span>{nome}{k === "manha" && <span className="small muted"> (sugerido: quem atende às 8h recebe a mensagem na véspera)</span>}</span>
          </label>
        ))}
        <span className="tiny muted">Muda na hora, sem precisar salvar.</span>
      </div>
    </section>
    <section className="card col" style={{ gap: 6 }}>
      <div className="col" style={{ gap: 4, marginBottom: 6 }}>
        <h2 className="h3">As mensagens da clínica</h2>
        <p className="small muted">Os textos que o Navid prepara para cada paciente. Abra uma para mudar: as etiquetas, como Nome do paciente, viram os dados de cada um. Se apagar todo o texto, volta o texto padrão.</p>
      </div>
      <ul className="msg-lista">
        {data.mensagens.map((m) => {
          const atual = f.mensagens[m.chave] ?? "";
          // the chips: every word this message fills (not only those its standard text happens to use)
          const usados = Object.keys(rotulos).filter((c) => (m.palavras ? m.palavras.includes(c) : m.padrao.includes(`{${c}}`)) && c !== "Psicologo");
          const aberto = aberta === m.chave;
          const naoSalvo = (f.mensagens[m.chave] ?? "") !== (base.mensagens[m.chave] ?? "");
          return (
            <li key={m.chave} id={`msg-${m.chave}`} className={`msg-ed ${aberto ? "aberta" : ""}`}>
              <button type="button" className="msg-cab" aria-expanded={aberto} aria-controls={`msg-${m.chave}-texto`} onClick={() => setAberta(aberto ? null : m.chave)}>
                <span className="col" style={{ gap: 2, minWidth: 0, flex: 1 }}>
                  <span><b>{m.assunto}</b> <span className="small muted">{m.quando}</span></span>
                  {!aberto && <span className="small muted msg-linha">{preencher(atual || m.padrao, m.palavras)}</span>}
                </span>
                <span className="row" style={{ gap: 6, flex: "none" }}>
                  {naoSalvo ? <Chip tone="warn">Não salvo</Chip> : atual ? <Chip tone="brand">Seu texto</Chip> : null}
                  <ChevronDown size={18} aria-hidden className="msg-seta" />
                </span>
              </button>
              {aberto && (
                <div id={`msg-${m.chave}-texto`} className="col" style={{ gap: 8 }}>
                  <EditorContrato ref={(el) => { refs.current[m.chave] = el; }} valor={atual || m.padrao} onChange={(t) => mudar(m.chave, t, m.padrao)}
                    campos={rotulos} blocos={{}} rotulo={m.assunto} />
                  <div className="row wrap" style={{ gap: 6 }}>
                    <span className="tiny muted">Pôr no texto:</span>
                    {usados.map((c) => <button key={c} type="button" className="chip outline" style={{ cursor: "pointer" }} onClick={() => refs.current[m.chave]?.inserir(c)}>{rotulos[c]}</button>)}
                    {atual && <button type="button" className="btn sm ghost" style={{ marginLeft: "auto" }} onClick={() => mudar(m.chave, "", m.padrao)}>Voltar ao texto padrão</button>}
                  </div>
                  <p className="msg-prev"><span className="tiny muted">Marina recebe:</span> {preencher(atual || m.padrao, m.palavras)}</p>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {acoes}
    </section>
    </>
  );
}
