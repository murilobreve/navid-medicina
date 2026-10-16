/** The psychologist's side of what happens around each session, inside the patient's page: measures (questionnaires, the
 *  ready or the psychologist's own, and how each session felt), the safety plan, documents and the discharge. */
import { useState } from "react";
import { FileText, Plus, Send, X } from "lucide-react";
import { useApp } from "../App";
import { api } from "../lib/api";
import { dm, first, money, monthName, plural } from "../lib/format";
import { navigate, onLink } from "../lib/router";
import { Chip, Drawer, Field, Loading, useAction, useData } from "../components/ui";
import { ScaleChart } from "./Patient";
import { PLANO_PASSOS, PlanoForm } from "./Jornada";
import type { Patient, PlanoCampos, Scale, ScaleDef, TipoDoc } from "../lib/types";
import { Vazio } from "../components/ui";
import { Cena } from "../components/Desenhos";

/* ---------------------------------------------------------------- measures */
export function TabMedidas({ p }: { p: Patient }) {
  const { data: cat } = useData<Record<string, ScaleDef>>("/scales");
  const [criar, setCriar] = useState(false);
  const respondidos = [...new Set(p.escalas.map((e) => e.tipo))];
  return (
    <>
      <section className="card col" style={{ gap: 6 }}>
        <h2 className="h3">Para que servem</h2>
        <p className="small muted">Questionários breves mostram, em números, como {first(p.nome)} está entre as sessões. Ajudam a perceber uma piora cedo, a ver o caminho ao longo das semanas e a conversar sobre o processo. {first(p.nome)} responde no app, onde o questionário aparece como pendência, e o resultado chega aqui.</p>
      </section>
      {p.trajetoria && (
        <div className="note col" style={{ gap: 4 }}>
          <b>{first(p.nome)} está melhorando menos que o esperado.</b>
          <span>O {p.escala} foi de {p.trajetoria.inicio} para {p.trajetoria.atual} em {p.trajetoria.semanas} semanas, menos de 20% de queda. Vale conversar com {first(p.nome)} sobre como sente o processo, rever a formulação e os objetivos, ou pensar num encaminhamento. É um lembrete para olhar, não um diagnóstico.</span>
          <div><a className="btn sm" href={`/pacientes/${p.id}?aba=formulacao`} onClick={onLink(`/pacientes/${p.id}?aba=formulacao`)}>Abrir a formulação</a></div>
        </div>
      )}
      {cat ? <Enviar p={p} cat={cat} onCriar={() => setCriar(true)} /> : <section className="card"><Loading /></section>}
      {cat && respondidos.map((t) => cat[t] && <Resultados key={t} d={cat[t]} list={p.escalas.filter((e) => e.tipo === t)} />)}
      {(p.retorno_na_abordagem || p.retornos.length > 0) && <Retornos p={p} />}
      {criar && <CriarQuestionario onClose={() => setCriar(false)} />}
    </>
  );
}

function Enviar({ p, cat, onCriar }: { p: Patient; cat: Record<string, ScaleDef>; onCriar: () => void }) {
  const act = useAction();
  const sugeridos = p.questionarios_sugeridos.filter((k) => cat[k]);
  const outros = Object.values(cat).filter((d) => !d.proprio && !sugeridos.includes(d.chave));
  const proprios = Object.values(cat).filter((d) => d.proprio && !d.arquivado);
  const pend = (k: string) => p.tarefas.find((t) => !t.feita_em && (t.questionario === k || t.titulo === `Responder ${k}`));
  const linha = (d: ScaleDef) => {
    const espera = pend(d.chave);
    const ult = [...p.escalas].reverse().find((e) => e.tipo === d.chave);
    return (
      <div key={d.chave} className="q-linha">
        <div className="col" style={{ gap: 0, minWidth: 0 }}>
          <b>{d.nome}</b>
          <span className="small muted">{[d.sobre, plural(d.itens.length, "pergunta", "perguntas")].filter(Boolean).join(", ")}{ult ? `. Última resposta em ${dm(ult.data)}` : ""}</span>
        </div>
        {espera ? <span className="chip">Esperando resposta desde {dm(espera.enviada_em)}</span>
          : <button type="button" className="btn sm" onClick={() => act(() => api.post(`/patients/${p.id}/questionarios`, { chave: d.chave }), `${d.nome} enviado. Já aparece como pendência no app de ${first(p.nome)}.`)}><Send size={14} />Enviar para o paciente</button>}
      </div>
    );
  };
  return (
    <section className="card col" style={{ gap: 14 }}>
      <div className="card-h" style={{ marginBottom: 0 }}><h2 className="h3">Questionários</h2><button type="button" className="btn sm" onClick={onCriar}><Plus size={14} />Criar questionário</button></div>
      {sugeridos.length > 0 && <div className="col" style={{ gap: 4 }}><span className="eyebrow-s">Indicados para {p.config.curto}</span>{sugeridos.map((k) => linha(cat[k]))}</div>}
      {proprios.length > 0 && <div className="col" style={{ gap: 4 }}><span className="eyebrow-s">Criados por você</span>{proprios.map(linha)}</div>}
      {outros.length > 0 && (
        <details className="q-mais" open={sugeridos.length === 0}>
          <summary className="eyebrow-s">{sugeridos.length ? "Outros prontos" : "Prontos"}</summary>
          <div className="col" style={{ gap: 4 }}>{outros.map(linha)}</div>
        </details>
      )}
      <p className="tiny muted">Os prontos são de domínio público, na versão validada no Brasil, e servem para triagem e acompanhamento: não substituem uma avaliação psicológica. Testes psicológicos do SATEPSI não entram aqui, porque são de uso restrito e têm regras próprias de aplicação.</p>
    </section>
  );
}

function Resultados({ d, list }: { d: ScaleDef; list: Scale[] }) {
  const numerico = d.max > 0;
  const subs = list.some((e) => e.subescalas.length > 0);
  return (
    <section className="card">
      <div className="card-h"><h2 className="h3">{d.nome}</h2><span className="small muted">{[d.sobre.toLowerCase(), numerico ? `0 a ${d.max}, ${d.menor_melhor ? "menor é melhor" : "maior é melhor"}` : ""].filter(Boolean).join(", ")}</span></div>
      {numerico && <ScaleChart list={list} tipo={d.chave} teto={d.max} />}
      <div className="col" style={{ gap: 10, marginTop: 10 }}>
        {[...list].reverse().slice(0, 12).map((e) => (
          <details key={e.id} className="q-resp">
            <summary>
              <span className="num">{dm(e.data)}/{e.data.slice(2, 4)}</span>
              {numerico && <b className="num">{e.pontos} pontos</b>}
              {e.faixa && <Chip tone={tom(d, e.faixa)}>{e.faixa}</Chip>}
              {subs && <span className="small muted">{e.subescalas.map((s) => `${s.nome} ${s.pontos}${s.faixa ? ` (${s.faixa})` : ""}`).join(", ")}</span>}
              <span className="small muted q-ver">Ver respostas</span>
            </summary>
            <ol className="q-lista">
              {d.itens.map((it, i) => {
                const r = e.respostas[i];
                const rot = it.opcoes ? it.opcoes.find((o) => o.valor === r)?.rotulo ?? String(r ?? "") : String(r ?? "");
                const alerta = d.chave === "PHQ-9" && i === 8 && typeof r === "number" && r > 0;
                return <li key={i}><span className="muted">{it.texto}</span><b style={alerta ? { color: "var(--bad)" } : undefined}>{rot || "sem resposta"}{it.opcoes && typeof r === "number" ? ` (${r})` : ""}</b></li>;
              })}
            </ol>
          </details>
        ))}
      </div>
      {d.fonte && <p className="tiny muted" style={{ marginTop: 10 }}>{d.fonte}</p>}
    </section>
  );
}

/** The band's colour: the top band in red (with the one below it, when there are five), the middle ones in yellow. */
function tom(d: ScaleDef, faixa: string): "bad" | "warn" | undefined {
  const i = d.faixas.findIndex((f) => f[1] === faixa), n = d.faixas.length;
  if (i < 0 || !d.menor_melhor) return undefined;
  if (i === n - 1 || (n >= 5 && i === n - 2)) return "bad";
  return i > 0 && i === (n >= 5 ? n - 3 : n - 2) ? "warn" : undefined;
}

type ItemNovo = { texto: string; tipo: "escala" | "texto" };

function CriarQuestionario({ onClose }: { onClose: () => void }) {
  const act = useAction();
  const { data: escalas } = useData<{ chave: string; nome: string; opcoes: { rotulo: string }[] }[]>("/questionarios/escalas");
  const [f, setF] = useState({ titulo: "", sobre: "", pergunta: "", escala: "0a3" });
  const [itens, setItens] = useState<ItemNovo[]>([{ texto: "", tipo: "escala" }]);
  const esc = escalas?.find((e) => e.chave === f.escala);
  const validos = itens.filter((i) => i.texto.trim());
  const setI = (i: number, x: Partial<ItemNovo>) => setItens(itens.map((it, j) => (j === i ? { ...it, ...x } : it)));
  const salvar = async () => { if (await act(() => api.post("/questionarios", { ...f, itens: validos }), "Questionário criado. Já dá para enviar.")) onClose(); };
  return (
    <Drawer centro title="Criar questionário" onClose={onClose}
      footer={<><button type="button" className="btn" onClick={onClose}>Cancelar</button><button type="button" className="btn primary" disabled={!f.titulo.trim() || validos.length === 0} onClick={salvar}>Criar questionário</button></>}>
      <div className="form">
        <Field label="Nome"><input className="input" maxLength={120} value={f.titulo} onChange={(e) => setF({ ...f, titulo: e.target.value })} placeholder="Como foi a semana" autoFocus /></Field>
        <Field label="Para que serve (opcional)"><input className="input" maxLength={200} value={f.sobre} onChange={(e) => setF({ ...f, sobre: e.target.value })} placeholder="Acompanhar a ansiedade no trabalho" /></Field>
        <Field label="Instrução para o paciente (opcional)"><input className="input" maxLength={400} value={f.pergunta} onChange={(e) => setF({ ...f, pergunta: e.target.value })} placeholder="Pensando na última semana:" /></Field>
        <Field label="Respostas">
          <select className="input" value={f.escala} onChange={(e) => setF({ ...f, escala: e.target.value })}>{(escalas ?? []).map((e) => <option key={e.chave} value={e.chave}>{e.nome}</option>)}</select>
        </Field>
        {esc && <p className="tiny muted" style={{ marginTop: -6 }}>{esc.opcoes.map((o) => o.rotulo).join(", ")}</p>}
        <div className="col" style={{ gap: 8 }}>
          <b className="small">Perguntas</b>
          {itens.map((it, i) => (
            <div key={i} className="q-novo">
              <span className="num muted">{i + 1}.</span>
              <input className="input" maxLength={400} value={it.texto} onChange={(e) => setI(i, { texto: e.target.value })} aria-label={`Pergunta ${i + 1}`} />
              <select className="input" value={it.tipo} onChange={(e) => setI(i, { tipo: e.target.value as ItemNovo["tipo"] })} aria-label={`Tipo da resposta ${i + 1}`}>
                <option value="escala">Escala</option><option value="texto">Resposta escrita</option>
              </select>
              <button type="button" className="btn sm ghost" aria-label={`Tirar a pergunta ${i + 1}`} disabled={itens.length === 1} onClick={() => setItens(itens.filter((_, j) => j !== i))}><X size={14} /></button>
            </div>
          ))}
          <div><button type="button" className="btn sm" disabled={itens.length >= 60} onClick={() => setItens([...itens, { texto: "", tipo: "escala" }])}><Plus size={14} />Adicionar pergunta</button></div>
        </div>
        <p className="tiny muted">Depois da primeira resposta, as perguntas ficam fixas, para que os resultados continuem comparáveis.</p>
      </div>
    </Drawer>
  );
}

function Retornos({ p }: { p: Patient }) {
  const act = useAction();
  const lista = [...p.retornos].reverse().slice(0, 12);
  const ligado = !p.retorno_desligado;
  const baixo = (v: number) => (v <= 6 ? { color: "var(--bad)", fontWeight: 700 } : undefined);
  return (
    <section className="card flush">
      <div className="card-h" style={{ padding: "16px 20px 0" }}>
        <h2 className="h3">Como foram as sessões, para {first(p.nome)}</h2>
        <label className="row small" style={{ gap: 6, cursor: "pointer" }}>
          <input type="checkbox" checked={ligado} onChange={() => act(() => api.patch(`/patients/${p.id}`, { retorno_desligado: ligado }), ligado ? "Não vai mais perguntar depois das sessões." : "Vai perguntar depois de cada sessão.")} />
          Perguntar depois de cada sessão
        </label>
      </div>
      <p className="small muted" style={{ padding: "0 20px" }}>Duas perguntas de 0 a 10 no app, depois de cada sessão: se {first(p.nome)} se sentiu ouvido(a) e se trabalharam no que importa. Por escrito fica mais fácil dizer o que incomodou; vale trazer a resposta para a sessão seguinte.</p>
      {lista.length === 0 ? <p className="small muted" style={{ padding: "8px 20px 16px" }}>{ligado ? "Ainda sem respostas." : "Desligado para este paciente."}</p> : (
        <div className="table-scroll">
          <table className="t">
            <thead><tr><th>Sessão</th><th className="r">Ouvido(a)</th><th className="r">No que importa</th><th>Comentário</th></tr></thead>
            <tbody>{lista.map((r) => <tr key={r.appointment_id}><td className="num">{dm(r.inicio)}</td><td className="r num" style={baixo(r.ouvido)}>{r.ouvido}</td><td className="r num" style={baixo(r.importante)}>{r.importante}</td><td className="small">{r.comentario}</td></tr>)}</tbody>
          </table>
        </div>
      )}
      <p className="tiny muted" style={{ padding: "8px 20px 14px" }}>A aliança terapêutica é um dos preditores de resultado mais consistentes na pesquisa em psicoterapia. Uma nota baixa vira um alerta na visão geral, para conversar na próxima sessão.</p>
    </section>
  );
}

/* ---------------------------------------------------------------- the safety plan */
const PLANO_VAZIO: PlanoCampos = { sinais: "", estrategias: "", distracoes: "", contatos: [], profissionais: "", ambiente: "", razoes: "" };

export function TabPlano({ p }: { p: Patient }) {
  const act = useAction();
  const [ed, setEd] = useState<PlanoCampos>(() => ({ ...PLANO_VAZIO, ...(p.plano?.campos ?? {}) }));
  const mudou = JSON.stringify(ed) !== JSON.stringify({ ...PLANO_VAZIO, ...(p.plano?.campos ?? {}) });
  return (
    <div className="grid g-wide" style={{ alignItems: "start" }}>
      <section className="card col" style={{ gap: 14 }}>
        <div className="card-h" style={{ marginBottom: 0 }}>
          <h2 className="h3">Plano de segurança</h2>
          {p.plano && <span className="small muted">atualizado por {p.plano.atualizado_por === "pac" ? first(p.nome) : "você"} em {dm(p.plano.atualizado_em)}</span>}
        </div>
        <PlanoForm campos={ed} set={setEd} />
        <div className="row wrap">
          <button type="button" className="btn primary" disabled={!mudou} onClick={() => act(() => api.put(`/patients/${p.id}/plano`, { campos: ed, versao: p.plano?.versao ?? 0 }), `Plano salvo. Já está no celular de ${first(p.nome)}.`)}>Salvar o plano</button>
          {mudou && <span className="small muted">Alterações não salvas</span>}
        </div>
      </section>
      <section className="card col" style={{ gap: 10 }}>
        {!p.plano && <Cena nome="plano-de-seguranca" className="cena-lado" />}
        <h2 className="h3">Como usar</h2>
        <p className="small muted">Escreva junto com {first(p.nome)}, numa sessão, com as palavras dela ou dele. Os passos seguem o plano de segurança de Stanley e Brown, com um sétimo campo para o que dá sentido. No celular, o plano fica com botões para ligar para o CVV (188), o SAMU (192) e as pessoas da lista, e {first(p.nome)} pode completar quando quiser.</p>
        <ol className="small muted" style={{ margin: 0, paddingLeft: 18 }}>{PLANO_PASSOS.map(([k, t]) => <li key={k}>{t}</li>)}</ol>
        <p className="tiny muted">O plano não substitui a avaliação de risco nem o encaminhamento quando ele é necessário.</p>
      </section>
    </div>
  );
}

/* ---------------------------------------------------------------- documents */
const TIPOS: Record<TipoDoc, string> = { declaracao: "Declaração de acompanhamento", comprovante: "Comprovante de pagamento", carta: "Carta" };

export function TabDocumentos({ p }: { p: Patient }) {
  const { ov } = useApp();
  const act = useAction();
  const perfil = ov?.perfil;
  const pagos = p.cobrancas.filter((c) => c.status === "pago" && c.pago_em);
  const meses = [...new Set(pagos.map((c) => c.pago_em!.slice(0, 7)))].sort().reverse();
  const [tipo, setTipo] = useState<TipoDoc>("declaracao");
  const [finalidade, setFinalidade] = useState("");
  const [mes, setMes] = useState(meses[0] ?? "");
  const [texto, setTexto] = useState<string | null>(null);
  const [visivel, setVisivel] = useState(true);
  const cpf = p.cpf ? `, CPF ${p.cpf.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, "$1.$2.$3-$4")}` : "";
  const modelo = (t: TipoDoc): string => {
    if (t === "declaracao") return `Declaro, para os devidos fins, que ${p.nome}${cpf ? `${cpf},` : ""} está em acompanhamento psicológico comigo desde ${dm(p.desde)}/${p.desde.slice(0, 4)}, com sessões ${p.frequencia === "quinzenal" ? "quinzenais" : p.frequencia === "mensal" ? "mensais" : "semanais"} de ${perfil?.duracao ?? 50} minutos, em atendimento online.\n\nEsta declaração foi emitida a pedido do(a) interessado(a)${finalidade.trim() ? `, para ${finalidade.trim()}` : ""}.`;
    if (t === "comprovante") {
      const doMes = pagos.filter((c) => c.pago_em!.startsWith(mes)).sort((a, b) => a.vencimento.localeCompare(b.vencimento));
      const total = doMes.reduce((a, c) => a + c.valor, 0);
      if (!doMes.length) return "";
      return `Declaro que recebi de ${p.nome}${cpf} a quantia de ${money(total, true)}, referente a ${plural(doMes.length, "sessão", "sessões")} de psicoterapia online, nos dias ${doMes.map((c) => dm(c.vencimento)).join(", ")} de ${monthName(Number(mes.slice(5)) - 1)} de ${mes.slice(0, 4)}.`;
    }
    return `${first(p.nome)},\n\n`;
  };
  const atual = texto ?? modelo(tipo);
  const escolher = (t: TipoDoc) => { setTipo(t); setTexto(null); setVisivel(t !== "carta"); };
  const emitir = async () => {
    const r = await act(() => api.post<{ id: number }>(`/patients/${p.id}/documentos`, { tipo, titulo: TIPOS[tipo], texto: atual, visivel }), visivel ? `Documento pronto. ${first(p.nome)} já vê no acesso.` : "Documento guardado.");
    if (r) { setTexto(null); navigate(`/documento/${r.id}`); }
  };
  return (
    <div className="grid g-wide" style={{ alignItems: "start" }}>
      <section className="card col" style={{ gap: 12 }}>
        <h2 className="h3">Novo documento</h2>
        <div className="toggle-row" role="group" aria-label="Tipo de documento">
          {(Object.keys(TIPOS) as TipoDoc[]).map((t) => <button key={t} type="button" className={`opt ${tipo === t ? "on" : ""}`} onClick={() => escolher(t)}>{TIPOS[t]}</button>)}
        </div>
        {tipo === "declaracao" && <>
          <Field label="Para que é (opcional)" hint="Fica no fim do texto."><input className="input" value={finalidade} onChange={(e) => { setFinalidade(e.target.value); setTexto(null); }} placeholder="apresentar no trabalho" /></Field>
          <p className="note small">A declaração registra só o acompanhamento, os dias e os horários. Sintomas, diagnóstico e CID não entram, como pede a Resolução CFP 06/2019.</p>
        </>}
        {tipo === "comprovante" && (meses.length === 0 ? <p className="small muted">Nenhum pagamento registrado ainda.</p> : <>
          <Field label="Mês"><select className="input" value={mes} onChange={(e) => { setMes(e.target.value); setTexto(null); }}>{meses.map((m) => <option key={m} value={m}>{monthName(Number(m.slice(5)) - 1)} de {m.slice(0, 4)}</option>)}</select></Field>
          <p className="note small">Para o Imposto de Renda, o recibo que vale é o do Receita Saúde (Financeiro, Receita Saúde). Este comprovante serve, por exemplo, para o reembolso do plano de saúde.</p>
        </>)}
        {tipo === "carta" && <p className="small muted">Uma carta para {first(p.nome)}, ou de encaminhamento. Começa guardada só com você; marque abaixo se {first(p.nome)} deve ver.</p>}
        {!p.cpf_ok && tipo !== "carta" && <p className="small muted">Sem CPF no cadastro. Se precisar, inclua na aba Cadastro antes de emitir.</p>}
        <Field label="Texto" hint="Edite à vontade. O cabeçalho, a data e a assinatura com o CRP entram sozinhos.">
          <textarea className="input" rows={8} value={atual} onChange={(e) => setTexto(e.target.value)} />
        </Field>
        <label className="row small" style={{ gap: 8 }}><input type="checkbox" checked={visivel} onChange={(e) => setVisivel(e.target.checked)} />{first(p.nome)} vê este documento no acesso dele(a)</label>
        <div><button type="button" className="btn primary" disabled={!atual.trim()} onClick={emitir}><FileText size={15} />Emitir e abrir</button></div>
      </section>
      <section className="card col" style={{ gap: 10 }}>
        <h2 className="h3">Emitidos</h2>
        {p.documentos.length === 0 ? <Vazio compacto cena="documentos" titulo="Nenhum documento ainda">Declarações, comprovantes e cartas emitidos ficam guardados aqui.</Vazio> : (
          <ul className="list">
            {p.documentos.map((d) => (
              <li key={d.id}>
                <a className="grow" href={`/documento/${d.id}`} onClick={onLink(`/documento/${d.id}`)} style={{ color: "inherit", fontWeight: 500 }}>{d.titulo}</a>
                <span className="small muted">{dm(d.criado_em)}</span>
                {!d.visivel && <Chip tone="outline">Só você</Chip>}
              </li>
            ))}
          </ul>
        )}
        <p className="tiny muted">Cada documento sai com o nome do consultório, a data, a sua assinatura e o CRP. O paciente imprime ou salva em PDF pelo celular.</p>
      </section>
    </div>
  );
}

/* ---------------------------------------------------------------- discharge */
export function AltaForm({ p, onVoltar, agora }: { p: Patient; onVoltar: () => void; agora: string }) {
  const act = useAction();
  const [carta, setCarta] = useState(`${first(p.nome)}, foi bonito acompanhar o seu caminho nesses meses.\n\n`);
  const [seguir, setSeguir] = useState(true);
  const futuras = p.sessoes.filter((s) => ["agendada", "confirmada"].includes(s.status) && s.inicio > agora).length;
  const [desmarcar, setDesmarcar] = useState(true);
  return (
    <div className="confirm" style={{ borderColor: "var(--line)", background: "var(--surface-2)" }}>
      <Cena nome="alta" className="cena-lado" />
      <b>Alta de {p.nome}</b>
      <span className="small">O prontuário fica guardado. {first(p.nome)} vê a carta no acesso.</span>
      <Field label="Carta de alta (opcional)" hint="O que mudou, o que ajudou e o que fazer se algo voltar. Aparece no acesso do paciente.">
        <textarea className="input" rows={6} value={carta} onChange={(e) => setCarta(e.target.value)} />
      </Field>
      <label className="row small" style={{ gap: 8 }}><input type="checkbox" checked={seguir} onChange={(e) => setSeguir(e.target.checked)} />Mandar uma mensagem em 3 meses perguntando como {first(p.nome)} está</label>
      {futuras > 0 && <label className="row small" style={{ gap: 8 }}><input type="checkbox" checked={desmarcar} onChange={(e) => setDesmarcar(e.target.checked)} />Desmarcar {futuras === 1 ? "a sessão que ainda está na agenda" : `as ${futuras} sessões que ainda estão na agenda`}, sem cobrança</label>}
      <div className="row">
        <button type="button" className="btn sm primary" onClick={() => act(() => api.patch(`/patients/${p.id}`, { status: "alta", alta_mensagem: carta.trim() === `${first(p.nome)}, foi bonito acompanhar o seu caminho nesses meses.` ? "" : carta, alta_followup: seguir, alta_desmarcar: futuras > 0 && desmarcar }), "Alta registrada.")}>Dar alta</button>
        <button type="button" className="btn sm ghost" onClick={onVoltar}>Voltar</button>
      </div>
    </div>
  );
}
