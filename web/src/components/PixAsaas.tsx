import { useState } from "react";
import { api } from "../lib/api";
import { dm } from "../lib/format";
import type { AsaasEstado } from "../lib/types";
import { Chip, ErrorBox, Field, Loading, useAction, useData } from "./ui";

/** Pix com baixa automática through the clinic's own Asaas account (app/asaas.py): the card in Configurações,
 *  Pagamentos (the Pix of one charge, which confirms itself: DoPaciente.tsx). Navid Medicina do Trabalho: the server
 *  makes it for the patients' charges only, and the companies' invoices carry the clinic's own Pix key, so
 *  Configurações leaves the card out; its words are the clinic's for when the invoices come through it. */

const SITUACAO: Record<string, string> = {
  PENDING: "O cadastro da sua conta no Asaas ainda tem pendências. Termine o cadastro no site do Asaas para receber sem interrupção.",
  AWAITING_APPROVAL: "O Asaas ainda está analisando o cadastro da sua conta. Enquanto isso, confira no site do Asaas se falta algum documento.",
  REJECTED: "O Asaas recusou o cadastro da sua conta. Veja o motivo no site do Asaas antes de mandar Pix para as empresas.",
};

export function AsaasConfig() {
  const { data: e, error, reload } = useData<AsaasEstado>("/asaas");
  const act = useAction();
  const [chave, setChave] = useState("");
  const [sair, setSair] = useState(false);
  if (error) return <ErrorBox msg={error} retry={reload} />;
  if (!e) return <section className="card" style={{ maxWidth: 720 }}><Loading /></section>;
  const conectar = async () => {
    if (await act(() => api.post<AsaasEstado>("/asaas/conectar", { chave }), "Conta do Asaas conectada. O Pix das cobranças passa a se confirmar sozinho.")) setChave("");
  };
  const taxa = <p className="small muted">O Asaas cobra {e.taxa}, segundo a página de preços do Asaas em {e.taxa_em}. O valor cai na sua conta do Asaas, já sem a taxa.</p>;
  return (
    <section className="card col" style={{ gap: 14, maxWidth: 720 }} aria-labelledby="asaas-h">
      <div className="row wrap" style={{ justifyContent: "space-between", gap: 8 }}>
        <h2 className="h3" id="asaas-h">Receber pelo Asaas (o Pix se confirma sozinho)</h2>
        <span className="row" style={{ gap: 6 }}>
          {e.conectado && e.ambiente === "sandbox" && <Chip tone="warn">Modo de teste</Chip>}
          {e.conectado ? <Chip tone="ok" dot>Conectado</Chip> : e.reconectar ? <Chip tone="warn">Conecte de novo</Chip> : <Chip tone="outline">Não conectado</Chip>}
        </span>
      </div>
      {e.conectado ? (
        <>
          <p className="small">Cada cobrança ganha um Pix só dela, feito na sua conta do Asaas. Quando a empresa paga, o Navid marca como pago, manda o comprovante e registra no dia, sem você conferir o extrato.</p>
          <p className="small muted">Conectado desde {dm(e.conectado_em ?? "")}. {e.confirmados_mes === 1 ? "1 pagamento confirmado sozinho" : `${e.confirmados_mes} pagamentos confirmados sozinhos`} neste mês.</p>
          {e.ambiente === "sandbox" && <p className="note small">Esta é uma chave do modo de teste do Asaas: os Pix servem só para testar e nenhum dinheiro de verdade entra. Para receber de verdade, conecte a chave da sua conta normal do Asaas.</p>}
          {SITUACAO[e.situacao] && <p className="note small">{SITUACAO[e.situacao]}</p>}
          {!e.aviso_automatico && (
            <p className="note small">{e.aviso || "O Asaas não alcança este endereço (no seu computador, por exemplo)."} O Navid confere o pagamento enquanto quem paga espera na tela e, depois, a cada 10 minutos.</p>
          )}
          {taxa}
          <p className="small muted">No Asaas, cadastre uma chave Pix na conta: sem ela, o código do Pix vale só até o fim do dia. O Asaas recebe o nome e o CPF ou CNPJ de quem paga, e nada sobre os exames.</p>
          {sair ? (
            <div className="note row wrap" style={{ gap: 8, justifyContent: "space-between" }}>
              <span className="small">Desconectar? Os Pix em aberto são apagados no Asaas e quem paga volta a usar a chave Pix da clínica, com a confirmação à mão.</span>
              <span className="row" style={{ gap: 8 }}>
                <button type="button" className="btn sm" onClick={() => setSair(false)}>Manter</button>
                <button type="button" className="btn sm primary" onClick={async () => { if (await act(() => api.post("/asaas/desconectar"), "Conta do Asaas desconectada.")) setSair(false); }}>Desconectar</button>
              </span>
            </div>
          ) : <div><button type="button" className="btn" onClick={() => setSair(true)}>Desconectar</button></div>}
        </>
      ) : (
        <>
          <p className="small">Quem paga usa um Pix feito para cada cobrança, na conta do Asaas da clínica, e o Navid marca como pago sozinho em alguns segundos. Sem o Asaas, o Pix é pela chave Pix da clínica, acima, e você confirma cada pagamento.</p>
          {e.reconectar && <p className="note small">A chave do Asaas guardada não abre mais. Cole a chave de novo para continuar.</p>}
          <ol className="small" style={{ margin: 0, paddingLeft: 18, display: "grid", gap: 4 }}>
            <li>Abra uma conta grátis em asaas.com, com o CNPJ da clínica.</li>
            <li>No site do Asaas, em Integrações, Chaves de API, gere uma chave e copie.</li>
            <li>Cole a chave aqui. Para testar antes, use uma chave do modo de teste do Asaas (sandbox.asaas.com): nenhum dinheiro de verdade.</li>
          </ol>
          <div className="form">
            <Field label="Chave de API do Asaas" hint="Começa com $aact_. Fica guardada cifrada e só serve para criar e conferir os Pix.">
              <div className="row" style={{ gap: 8 }}>
                <input className="input grow" type="password" autoComplete="off" spellCheck={false} value={chave} placeholder="$aact_..." onChange={(ev) => setChave(ev.target.value)} />
                <button type="button" className="btn primary" disabled={!chave.trim()} onClick={conectar}>Conectar</button>
              </div>
            </Field>
          </div>
          {taxa}
          <p className="small muted">O Asaas recebe o nome e o CPF ou CNPJ de quem paga (pede o documento para gerar o Pix), e nada sobre os exames: a descrição é sempre "Serviços de saúde ocupacional".</p>
        </>
      )}
    </section>
  );
}
