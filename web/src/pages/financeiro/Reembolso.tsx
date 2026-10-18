/** The report a private patient sends to their health plan to get the sessions refunded: who was seen, each session's
 *  date and what was paid, and the psychologist's name, CRP and signature. On paper or as a PDF (the browser's print). */
import { useState } from "react";
import { Printer } from "lucide-react";
import { useApp } from "../../App";
import { MESES_LONGOS, dm, parse } from "../../lib/format";
import { navigate } from "../../lib/router";
import { Drawer, ErrorBox, Field, Loading, useData } from "../../components/ui";
import { Retrato } from "../../components/Marca";
import type { CatalogoFinanceiro, Reembolso } from "../../lib/types";
import { reais, somaDias } from "./comum";

const dataLonga = (d: string) => { const x = parse(d); return `${x.getDate()} de ${MESES_LONGOS[x.getMonth()]} de ${x.getFullYear()}`; };
const dataBr = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;

/** The month before, by default: what a plan usually asks for. */
function mesPassado(hoje: string): [string, string] {
  const inicio = `${hoje.slice(0, 8)}01`;
  const fim = somaDias(inicio, -1);
  return [`${fim.slice(0, 8)}01`, fim];
}

export const linkReembolso = (pid: number, de: string, ate: string) => `/financeiro?aba=cobranca&reembolso=${pid}&de=${de}&ate=${ate}`;

/** Choose the patient and the period, then open the report. */
export function EscolherReembolso({ pid, onClose }: { pid?: number; onClose: () => void }) {
  const { ov } = useApp();
  const hoje = ov?.agora.slice(0, 10) ?? "";
  const { data: cat, error, reload } = useData<CatalogoFinanceiro>(pid ? null : "/financeiro/catalogo");
  const [quem, setQuem] = useState(pid ? String(pid) : "");
  const [[de, ate], setPeriodo] = useState(() => mesPassado(hoje));
  const ok = quem && de && ate && de <= ate;
  return (
    <Drawer title="Relatório para reembolso" sub="Para o paciente particular pedir o reembolso ao plano de saúde dele. Sai pronto para imprimir ou salvar em PDF." onClose={onClose}
      footer={<><button type="button" className="btn ghost" onClick={onClose}>Cancelar</button><button type="button" className="btn primary" disabled={!ok} onClick={() => { onClose(); navigate(linkReembolso(Number(quem), de, ate)); }}>Abrir relatório</button></>}>
      <div className="form">
        {!pid && (error ? <ErrorBox msg={error} retry={reload} /> : !cat ? <Loading /> : (
          <Field label="Paciente">
            <select className="input" value={quem} onChange={(e) => setQuem(e.target.value)}>
              <option value="">Escolha</option>
              {cat.pacientes.filter((p) => p.tipo !== "convenio").map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}
            </select>
          </Field>
        ))}
        <div className="two">
          <Field label="De"><input className="input" type="date" value={de} max={hoje} onChange={(e) => setPeriodo([e.target.value, ate])} /></Field>
          <Field label="Até"><input className="input" type="date" value={ate} max={hoje} onChange={(e) => setPeriodo([de, e.target.value])} /></Field>
        </div>
        <p className="small muted">Entram as sessões pagas no período. As de convênio ficam de fora.</p>
      </div>
    </Drawer>
  );
}

export function RelatorioReembolso({ pid, de, ate }: { pid: number; de: string; ate: string }) {
  const { data: r, error, reload } = useData<Reembolso>(`/patients/${pid}/reembolso?de=${de}&ate=${ate}`);
  const [cpf, setCpf] = useState("");
  if (error) return <ErrorBox msg={error} retry={reload} />;
  if (!r) return <Loading />;
  const s = r.assinatura, m = r.marca, p = r.paciente;
  const voltar = () => (history.length > 1 ? history.back() : navigate("/financeiro?aba=cobranca"));
  return (
    <>
      <div className="row wrap no-print fin-relatorio-barra">
        <button type="button" className="btn ghost" onClick={voltar}>Voltar</button>
        <label className="row small" style={{ gap: 8 }}>Seu CPF no relatório
          <input className="input" style={{ width: 160 }} inputMode="numeric" maxLength={14} value={cpf} placeholder="opcional" onChange={(e) => setCpf(e.target.value)} />
        </label>
        <button type="button" className="btn primary" onClick={() => window.print()} disabled={!r.sessoes.length}><Printer size={16} />Imprimir ou salvar em PDF</button>
      </div>
      {!r.sessoes.length && <p className="note no-print">Nenhuma sessão paga de {p.nome} entre {dataBr(r.de)} e {dataBr(r.ate)}. Volte e escolha outro período.</p>}
      <article className="folha fin-relatorio" aria-label="Relatório para reembolso">
        <header className="folha-topo">
          <Retrato m={m} size={52} />
          <div className="col" style={{ gap: 0 }}>
            <b>{m.nome_consultorio}</b>
            <span className="small muted">{m.nome_consultorio === s.nome ? (s.titulo_prof || "Psicologia") : `${s.titulo_prof ? `${s.titulo_prof} ` : ""}${s.nome}`}{s.crp ? `, CRP ${s.crp}` : ""}</span>
          </div>
        </header>
        <h1>Declaração de atendimento psicológico para reembolso</h1>
        <p className="folha-texto">
          Declaro, para fins de reembolso junto ao plano de saúde, que <b>{p.nome}</b>{p.cpf ? `, CPF ${p.cpf},` : ""} esteve em atendimento psicológico comigo
          entre {dataLonga(r.de)} e {dataLonga(r.ate)}, nas sessões abaixo, todas pagas{p.responsavel_nome ? ` por ${p.responsavel_nome}${p.responsavel_cpf ? `, CPF ${p.responsavel_cpf}` : ""}` : ""}.
        </p>
        <table className="fin-relatorio-t">
          <thead><tr><th>Data da sessão</th><th>Atendimento</th><th>Pago em</th><th className="r">Valor</th></tr></thead>
          <tbody>
            {r.sessoes.map((x) => (
              <tr key={x.id}><td>{dataBr(x.data)}</td><td>{/^sess[ãa]o/i.test(x.descricao) ? "Sessão de psicoterapia" : x.descricao}</td><td>{dm(x.pago_em)}/{x.pago_em.slice(0, 4)}</td><td className="r">{reais(x.valor)}</td></tr>
            ))}
          </tbody>
          <tfoot><tr><td colSpan={3}><b>Total pago ({r.sessoes.length === 1 ? "1 sessão" : `${r.sessoes.length} sessões`})</b></td><td className="r"><b>{reais(r.total)}</b></td></tr></tfoot>
        </table>
        <p className="folha-data">{s.cidade ? `${s.cidade}, ` : ""}{dataLonga(r.hoje)}.</p>
        <div className="folha-assina">
          <span className="linha" aria-hidden />
          <b>{s.nome || "Assinatura"}</b>
          <span>{s.titulo_prof || "Psicólogo(a)"}{s.crp ? `, CRP ${s.crp}` : ""}</span>
          <span>CPF {cpf.trim() || "________________"}</span>
        </div>
        <footer className="folha-rodape">{[s.email, s.telefone, s.cidade].filter(Boolean).join("   ")}</footer>
      </article>
    </>
  );
}
