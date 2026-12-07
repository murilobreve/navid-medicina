/** Navid Medicina do Trabalho: a conferência pública de um ASO (/c/<clínica>/aso/<código>, sem login), o endereço do
 *  QR code impresso no ASO (app/atendimentos.py verificar_aso). Quem recebe o atestado (a empresa, o RH de outra
 *  empresa, um fiscal) confirma que ele é desta clínica: o número, a data, o tipo, a conclusão, o nome abreviado e parte
 *  do CPF, a função, a empresa e o médico examinador. Nada do resultado dos exames (sigilo médico, LGPD).
 *
 *  Com as cores e o nome da clínica, como as outras páginas públicas (a porta do portal da empresa, PortalEmpresa.tsx).
 *  Um código que não existe mostra a página da clínica com um campo para digitar o código de novo; o servidor limita as
 *  tentativas seguidas (429). */
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { BadgeCheck, CircleCheck, CircleX, Clock, SearchX, WifiOff } from "lucide-react";
import { api, type ApiError } from "../../lib/api";
import { aplicarMarca, type Marca } from "../../lib/marca";
import { dataBr } from "../../lib/oc";
import { navigate } from "../../lib/router";
import { Capa, Retrato } from "../../components/Marca";
import { Field } from "../../components/ui";
import { LinksLegais } from "../../components/LinksLegais";
import "./recepcao.css";

/** GET /c/{slug}/aso/{codigo}: only what confirms the certificate. */
interface AsoConferido {
  valido: true; numero: number; data: string; tipo: string; conclusao: "apto" | "inapto"; colaborador: string; cpf: string; funcao: string;
  empresa: string; empresa_inscricao: string; medico: { nome: string; crm: string; uf: string }; clinica: string; marca: Marca;
}
type Falha = { msg: string; status?: number };

/** The code as the ASO prints it: ten letters and digits (the server leaves out 0, O, 1 and I, easy to mix up). */
const limpar = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 10);

export default function VerificarAso({ slug, codigo }: { slug: string; codigo: string }) {
  const [aso, setAso] = useState<AsoConferido | null>(null);
  const [falha, setFalha] = useState<Falha | null>(null);
  const [marca, setMarca] = useState<Marca | null>(null);
  const [tentativa, setTentativa] = useState(0);
  const cod = limpar(codigo);
  useEffect(() => {
    let vivo = true;
    setAso(null);
    setFalha(null);
    api.get<AsoConferido>(`/c/${slug}/aso/${encodeURIComponent(codigo)}`).then(
      (d) => { if (vivo) { setAso(d); setMarca(d.marca); } },
      (e: ApiError) => {
        if (!vivo) return;
        setFalha({ msg: e.message, status: e.status });
        // no ASO to bring the clinic's look: its public page does, when the clinic exists
        if (e.status === 404 || e.status === 429) api.get<Marca>(`/c/${slug}`).then((m) => { if (vivo) setMarca(m); }, () => { /* Navid's own look */ });
      });
    return () => { vivo = false; };
  }, [slug, codigo, tentativa]);
  useEffect(() => { aplicarMarca(marca); }, [marca]);
  useEffect(() => () => aplicarMarca(null), []);
  const clinica = aso?.clinica || marca?.nome_consultorio || "";
  useEffect(() => { document.title = `Conferência de ASO${clinica ? ` | ${clinica}` : ""}`; }, [clinica]);
  const deNovo = <button type="button" className="btn primary lg" onClick={() => setTentativa((n) => n + 1)}>Tentar de novo</button>;
  return (
    <Porta marca={marca} clinica={clinica}>
      {aso ? <Valido a={aso} cod={cod} />
        : falha?.status === 404 ? (
          <>
            <Selo tom="ruim" icone={<SearchX aria-hidden />} titulo="ASO não encontrado">{falha.msg}</Selo>
            <OutroCodigo slug={slug} inicial={cod} />
          </>
        ) : falha?.status === 429 ? (
          <Selo tom="aviso" icone={<Clock aria-hidden />} titulo="Muitas tentativas seguidas">
            {falha.msg} Depois, confira o código impresso no ASO, embaixo do QR code.
          </Selo>
        ) : falha ? (
          <>
            <Selo tom="aviso" icone={<WifiOff aria-hidden />} titulo="Não deu para conferir agora">{falha.msg}</Selo>
            {deNovo}
          </>
        ) : (
          <div className="col" style={{ gap: 6 }} role="status">
            <h1 style={{ fontSize: 26 }}>Conferindo o ASO</h1>
            <p className="muted">Um instante.</p>
          </div>
        )}
    </Porta>
  );
}

/** The page around: the clinic's cover and name over one card, as its other public pages. */
function Porta({ marca, clinica, children }: { marca: Marca | null; clinica: string; children: ReactNode }) {
  const comCapa = !!marca && marca.estilo?.pagina !== "simples";
  return (
    <div className={`auth-wrap rc-aso ${comCapa ? "com-capa" : ""} ${marca ? "com-marca" : ""}`}>
      {comCapa && marca && <Capa m={marca} className="auth-capa" />}
      <div className={`auth-lockup ${marca ? "c" : ""}`}>
        {marca ? <Retrato m={marca} size={44} /> : <BadgeCheck size={34} aria-hidden />}
        <span className="col" style={{ gap: 0 }}>
          <b>{clinica || "Conferência de ASO"}</b>
          {clinica && <span className="tiny muted">Conferência de ASO</span>}
        </span>
      </div>
      <main className="auth-card card" id="conteudo">{children}</main>
      <div className="auth-pe"><LinksLegais /></div>
    </div>
  );
}

/** The state at the top of the card: an icon in its colour, the title, one line. */
function Selo({ tom, icone, titulo, children }: { tom: "ok" | "ruim" | "aviso"; icone: ReactNode; titulo: string; children?: ReactNode }) {
  return (
    <div className={`rc-aso-selo ${tom}`} role={tom === "ok" ? undefined : "alert"}>
      {icone}
      <div className="col" style={{ gap: 6 }}>
        <h1>{titulo}</h1>
        {children && <p className="muted">{children}</p>}
      </div>
    </div>
  );
}

function Valido({ a, cod }: { a: AsoConferido; cod: string }) {
  const apto = a.conclusao === "apto";
  const crm = a.medico.crm ? `CRM ${a.medico.crm}${a.medico.uf ? `/${a.medico.uf}` : ""}` : "";
  return (
    <>
      <Selo tom="ok" icone={<BadgeCheck aria-hidden />} titulo="ASO autêntico">
        Este atestado foi emitido pela {a.clinica || "clínica"} e confere com o registro dela.
      </Selo>
      <p className={`rc-aso-conclusao ${apto ? "apto" : "inapto"}`}>
        {apto ? <CircleCheck size={24} aria-hidden /> : <CircleX size={24} aria-hidden />}
        {apto ? "Apto para a função" : "Inapto para a função"}
      </p>
      <dl className="rc-aso-dados">
        <div><dt>ASO nº</dt><dd className="num">{a.numero}</dd></div>
        <div><dt>Data</dt><dd className="num">{dataBr(a.data)}</dd></div>
        <div><dt>Tipo de exame</dt><dd>{a.tipo}</dd></div>
        <div><dt>Colaborador(a)</dt><dd>{a.colaborador}</dd></div>
        <div><dt>CPF</dt><dd className="num">{a.cpf || "—"}</dd></div>
        <div><dt>Função</dt><dd>{a.funcao || "—"}</dd></div>
        <div className="largo"><dt>Empresa</dt><dd>{a.empresa}{a.empresa_inscricao && <small>{a.empresa_inscricao.includes("/") ? "CNPJ " : ""}{a.empresa_inscricao}</small>}</dd></div>
        <div className="largo"><dt>Médico(a) examinador(a)</dt><dd>{a.medico.nome || "—"}{crm && <small>{crm}</small>}</dd></div>
      </dl>
      <p className="rc-aso-pe">
        Por sigilo médico (LGPD), a conferência mostra só o que confirma o atestado: o nome abreviado, parte do CPF e a conclusão. O resultado dos
        exames não aparece. Código conferido: <b>{cod}</b>
      </p>
    </>
  );
}

/** A code typed again (the camera read it wrong, or it was typed from the paper). */
function OutroCodigo({ slug, inicial }: { slug: string; inicial: string }) {
  const [txt, setTxt] = useState(inicial);
  const novo = limpar(txt);
  const enviar = (e: FormEvent) => {
    e.preventDefault();
    if (novo.length === 10) navigate(`/c/${slug}/aso/${novo}`);
  };
  return (
    <form className="form" onSubmit={enviar}>
      <Field label="Código do ASO" hint="São 10 letras e números, impressos embaixo do QR code do ASO.">
        <input className="input rc-aso-codigo" value={txt} maxLength={14} autoComplete="off" autoCapitalize="characters" spellCheck={false}
          onChange={(e) => setTxt(e.target.value.toUpperCase())} />
      </Field>
      <button type="submit" className="btn primary lg" disabled={novo.length !== 10 || novo === inicial}>Conferir este código</button>
    </form>
  );
}
