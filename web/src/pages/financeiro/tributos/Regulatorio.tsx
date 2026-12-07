import { CheckCircle2, CircleAlert } from "lucide-react";
import { useAcesso } from "../../../App";
import { abreConfig } from "../../../lib/configuracoes";
import { onLink } from "../../../lib/router";
import { ErrorBox, Loading, useData } from "../../../components/ui";
import type { Regulatorio as RegulatorioT } from "../../../lib/types";
import { LinkSecao } from "./comum";

/** The consultório's own checklist for the CFP's resolutions and the LGPD: what is in order and where to fix the rest. */
export default function Regulatorio() {
  const acesso = useAcesso();
  const { data, error, reload } = useData<RegulatorioT>("/tributos/regulatorio");
  if (error) return <ErrorBox msg={error} retry={reload} />;
  if (!data) return <Loading />;
  return (
    <>
      <div className="callout small col" style={{ gap: 6 }}>
        <span>O prontuário é obrigatório (Resolução CFP 01/2009), com guarda mínima de 5 anos. Os documentos seguem a Resolução CFP 06/2019, e a assinatura é ato exclusivo do psicólogo. No atendimento online, a Resolução CFP 09/2024 exige contrato de prestação de serviços. E dado de saúde é sensível para a LGPD.</span>
        <span>{data.pendentes ? `${data.pendentes === 1 ? "Um ponto pede" : `${data.pendentes} pontos pedem`} atenção na sua clínica.` : "Tudo em ordem na sua clínica."}</span>
      </div>
      <section className="card flush" aria-label="Checklist da clínica">
        <ul className="trib-checklist">
          {data.itens.map((i) => (
            <li key={i.chave} className={i.ok ? "ok" : "pendente"}>
              {i.ok ? <CheckCircle2 size={18} aria-label="Em ordem" /> : <CircleAlert size={18} aria-label="Pede atenção" />}
              <span className="col" style={{ gap: 3 }}>
                <b>{i.titulo}</b>
                <span className="small muted">{i.texto}</span>
                {i.pessoas && i.pessoas.length > 0 && (
                  <span className="small">
                    {i.pessoas.map((p, k) => <span key={p.id}>{k ? ", " : ""}<a href={`/pacientes/${p.id}${i.chave === "cpf" ? "?aba=cadastro" : i.chave === "prontuario" ? "?aba=prontuario" : ""}`}
                      onClick={onLink(`/pacientes/${p.id}${i.chave === "cpf" ? "?aba=cadastro" : i.chave === "prontuario" ? "?aba=prontuario" : ""}`)}>{p.nome}</a></span>)}
                  </span>
                )}
              </span>
              {i.link && <a className="btn sm" href={i.link} onClick={onLink(i.link)}>{i.ok ? "Ver" : "Resolver"}</a>}
            </li>
          ))}
        </ul>
      </section>
      <p className="small muted">A pessoa da secretaria pode ter o próprio acesso ao Navid, sem ver o prontuário{abreConfig(acesso, "equipe") ? <> (<a href="/configuracoes?aba=equipe" onClick={onLink("/configuracoes?aba=equipe")}>Configurações, Equipe e acessos</a>)</> : ""}. Contrato de operador e plano para incidentes ainda não estão no Navid. Nunca compartilhe a sua senha. <LinkSecao secao="entenda" className="">Ler o texto completo</LinkSecao></p>
    </>
  );
}
