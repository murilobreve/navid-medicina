"""Uma clínica de medicina do trabalho de exemplo, para testar o Navid Medicina do Trabalho no seu computador.

Cria, na pasta "dados" (a mesma do rodar-local), a clínica "Ocupar Saúde Ocupacional" com:
- a equipe com cada função (médico, enfermagem, fonoaudiologia, psicologia, engenharia de segurança, recepção, financeiro);
- três empresas clientes com setores, funções, riscos do PGR e a matriz de exames do PCMSO;
- colaboradores em todas as situações (em dia, vence em breve, vencido, sem ASO, retorno, mudança de função, demissional);
- a fila de hoje em cada etapa, um pedido feito pelo portal, audiometrias com desencadeamento, ASOs, eventos do eSocial,
  documentos de SST com vencimento, uma CAT e as faturas do mês passado;
- o portal de duas empresas (o master e um acesso restrito a um setor).

Rode uma vez, com o Navid parado:   uv run python ferramentas/exemplo_medicina_trabalho.py
Depois ligue o Navid (./rodar-local.sh ou rodar-local.bat) e entre com os e-mails que o script mostra no fim.
No servidor de teste do Fly (fly.medicina-teste.toml), o publicar-teste-medicina.bat roda este script lá dentro, com uma
senha sorteada (NAVID_DEMO_SENHA); num servidor do Navid de verdade ele se recusa a rodar.
Todos os nomes, CPFs e CNPJs são inventados (com dígitos válidos)."""

from __future__ import annotations

import os
import random
import sys
from datetime import date, datetime, timedelta
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(RAIZ))
# só neste processo (o servidor continua pedindo o código): os convites e logins de exemplo não pedem código
CODIGO_NO_SERVIDOR = os.environ.get("NAVID_2FA") != "0"
os.environ["NAVID_2FA"] = "0"

from fastapi.testclient import TestClient  # noqa: E402

from app import central, db, main  # noqa: E402

SENHA = os.environ.get("NAVID_DEMO_SENHA") or "navid-demo-1"  # no servidor de teste, uma senha só dele
SERVIDOR = os.environ.get("FLY_APP_NAME") or ""
DONO = "helena@ocupar.exemplo.com.br"
random.seed(42)


def cpf() -> str:
    while True:
        b = [random.randint(0, 9) for _ in range(9)]
        if len(set(b)) > 1:
            break
    for n in (9, 10):
        s = sum(b[i] * (n + 1 - i) for i in range(n))
        b.append((s * 10 % 11) % 10)
    d = "".join(map(str, b))
    return f"{d[:3]}.{d[3:6]}.{d[6:9]}-{d[9:]}"


def cnpj(raiz: str) -> str:
    d = raiz + "0001"

    def dv(base: str, pesos: list[int]) -> str:
        r = sum(int(x) * p for x, p in zip(base, pesos)) % 11
        return "0" if r < 2 else str(11 - r)
    p1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]
    d += dv(d, p1)
    d += dv(d, [6] + p1)
    return f"{d[:2]}.{d[2:5]}.{d[5:8]}/{d[8:12]}-{d[12:]}"


def ok(r, o_que: str):
    if r.status_code >= 400:
        raise SystemExit(f"Não deu para {o_que}: {r.status_code} {r.text}")
    return r.json()


def main_() -> None:
    hoje = db.now().date()
    agora = db.now()
    if SERVIDOR and os.environ.get("NAVID_SERVIDOR_TESTE") != "1":
        raise SystemExit("Este é um servidor do Navid de verdade: a clínica de exemplo só entra no servidor de teste (fly.medicina-teste.toml).")
    if len(SENHA) < 8:
        raise SystemExit("A senha de exemplo (NAVID_DEMO_SENHA) precisa ter pelo menos 8 caracteres.")
    c = TestClient(main.app)
    if central.psi_existe(DONO):
        if os.environ.get("NAVID_DEMO_SENHA"):
            # o servidor de teste pediu de novo (de outro computador, ou o .fly-teste-medicina se perdeu): as contas de exemplo
            # passam a usar a senha nova, para valer a que o script mostrou e guardou
            from app import auth
            for slug in central.consultorios_do_email(DONO):
                with db.usar(central.caminho(slug)), db.tx() as t:
                    ids = [r[0] for r in t.execute("SELECT id FROM users WHERE email LIKE '%.exemplo.com.br' AND senha != '!'")]
                    t.execute("UPDATE users SET senha = ? WHERE email LIKE '%.exemplo.com.br' AND senha != '!'", (auth.hash_senha(SENHA),))
                    t.executemany("DELETE FROM auth_sessions WHERE user_id = ?", [(i,) for i in ids])
            print(f"A clínica de exemplo já existe (e-mail {DONO}). As contas de exemplo passam a usar a senha: {SENHA}")
            return
        print(f"A clínica de exemplo já existe (e-mail {DONO})." + ("" if SERVIDOR else " Para criar de novo, apague a pasta dados (com o Navid parado)."))
        return
    print("Criando a clínica de exemplo...")
    ok(c.post("/api/auth/criar-consultorio", json={"nome": "Dra. Helena Prado", "email": DONO, "senha": SENHA, "crp": "123456",
                                                   "nome_consultorio": "Ocupar Saúde Ocupacional", "ramo": "medicina_trabalho",
                                                   "codigo": os.environ.get("NAVID_CODIGO_CADASTRO") or ""}), "criar a clínica")
    slug = c.get("/api/auth/estado").json()["user"]["slug"]
    with db.usar(central.caminho(slug)), db.tx() as t:
        t.execute("UPDATE profile SET telefone = '19988887777', cidade = 'Campinas', end_uf = 'SP', end_logradouro = 'Av. das Indústrias, 1200', "
                  "end_bairro = 'Distrito Industrial', end_cep = '13000000' WHERE id = 1")

    # ---------------------------------------------------------------- a equipe
    equipe = [("Dr. Marcos Lima", "marcos@ocupar.exemplo.com.br", "medico", "CRM 223344", "SP"),
              ("Ana Souza", "ana.enf@ocupar.exemplo.com.br", "enfermagem", "COREN 556677", "SP"),
              ("Bia Ramos", "bia.fono@ocupar.exemplo.com.br", "fono", "CRFa 2-12345", "SP"),
              ("Caio Mendes", "caio.psi@ocupar.exemplo.com.br", "psicologo", "CRP 06/98765", "SP"),
              ("Davi Torres", "davi.eng@ocupar.exemplo.com.br", "engenharia", "CREA 5061234", "SP"),
              ("Rita Alves", "rita.recepcao@ocupar.exemplo.com.br", "recepcionista", "", ""),
              ("Fábio Nunes", "fabio.fin@ocupar.exemplo.com.br", "financeiro", "", "")]
    for nome, email, funcao, reg, uf in equipe:
        d = ok(c.post("/api/colaboradores", json={"nome": nome, "email": email, "funcao": funcao, "registro": reg, "registro_uf": uf}), f"convidar {nome}")
        ok(TestClient(main.app).post(f"/api/c/{slug}/equipe/{d['token']}", json={"senha": SENHA, "termo": True}), f"aceitar o convite de {nome}")

    # ---------------------------------------------------------------- as empresas, a estrutura, o PGR e o PCMSO
    def empresa(dados: dict, setores: list[str], funcoes: list[dict]) -> dict:
        eid = ok(c.post("/api/oc/empresas", json=dados), "cadastrar a empresa")["id"]
        sids = {s: ok(c.post(f"/api/oc/empresas/{eid}/setores", json={"nome": s}), "criar o setor")["id"] for s in setores}
        cids = {}
        for f in funcoes:
            cid = ok(c.post(f"/api/oc/empresas/{eid}/cargos", json={"nome": f["nome"], "setor_id": sids[f["setor"]], "cbo": f.get("cbo", ""),
                                                                    "descricao": f.get("descricao", ""), "aptidoes": f.get("aptidoes", [])}), "criar a função")["id"]
            cids[f["nome"]] = cid
            for r in f.get("riscos", []):
                ok(c.post(f"/api/oc/empresas/{eid}/pgr/riscos", json={**r, "setor_id": sids[f["setor"]], "cargos": [cid]}), "incluir o risco")
        ok(c.post(f"/api/oc/empresas/{eid}/pgr/aplicar", json={}), "aplicar o PGR")
        for nome, cid in cids.items():
            sug = ok(c.get(f"/api/oc/cargos/{cid}/sugestoes"), "sugerir exames")["sugestoes"]
            if sug:
                ok(c.put(f"/api/oc/cargos/{cid}/exames", json={"exames": sug}), "definir o PCMSO")
        return {"id": eid, "setores": sids, "cargos": cids}

    metal = empresa({"razao_social": "Metalúrgica Vale do Aço Ltda", "nome_fantasia": "Metal Vale", "inscricao": cnpj("11222333"), "cnae": "2511-0/00",
                     "cidade": "Campinas", "uf": "SP", "contato_nome": "Rita Ramos", "contato_cargo": "RH", "contato_telefone": "19998765432",
                     "contato_email": "rita.rh@metalvale.exemplo.com.br", "num_trabalhadores": 120,
                     "medico_pcmso": {"nome": "Dr. Marcos Lima", "crm": "223344", "uf": "SP"},
                     "responsavel_pgr": {"nome": "Davi Torres", "conselho": "CREA", "registro": "5061234"},
                     "contrato": {"modelo": "por_exame", "dia_vencimento": 10, "precos": {"clinico": 70, "audiometria": 50},
                                  "servicos": [{"descricao": "Revisão do PGR", "valor": 1800, "competencia": (hoje.replace(day=1) - timedelta(days=1)).strftime("%Y-%m")}]}},
                    ["Produção", "Manutenção", "Escritório"],
                    [{"nome": "Operador de prensa", "setor": "Produção", "cbo": "722410", "descricao": "Opera prensas hidráulicas e excêntricas.",
                      "riscos": [{"tipo": "fisico", "agente": "Ruído contínuo", "fonte": "Prensas", "lesoes": "Perda auditiva", "medicao": "89 dB(A)",
                                  "limite": "85 dB(A)", "probabilidade": 4, "severidade": 4},
                                 {"tipo": "acidente", "agente": "Prensamento de mãos", "fonte": "Prensas", "probabilidade": 3, "severidade": 5, "controle_medico": False}]},
                     {"nome": "Soldador", "setor": "Produção", "cbo": "724315", "descricao": "Solda MIG e eletrodo revestido.",
                      "riscos": [{"tipo": "quimico", "agente": "Fumos metálicos (manganês)", "fonte": "Solda", "probabilidade": 3, "severidade": 4},
                                 {"tipo": "fisico", "agente": "Ruído intermitente", "fonte": "Esmerilhadeira", "probabilidade": 3, "severidade": 3}]},
                     {"nome": "Eletricista de manutenção", "setor": "Manutenção", "cbo": "951105", "aptidoes": ["eletricidade", "altura"],
                      "descricao": "Manutenção elétrica de painéis e iluminação, inclusive em altura.",
                      "riscos": [{"tipo": "acidente", "agente": "Eletricidade (NR-10)", "fonte": "Painéis", "probabilidade": 2, "severidade": 5},
                                 {"tipo": "acidente", "agente": "Trabalho em altura (NR-35)", "fonte": "Escadas e plataformas", "probabilidade": 2, "severidade": 5}]},
                     {"nome": "Assistente administrativo", "setor": "Escritório", "cbo": "411010", "descricao": "Rotinas de RH e compras.",
                      "riscos": [{"tipo": "ergonomico", "agente": "Postura sentada prolongada", "probabilidade": 3, "severidade": 2, "controle_medico": False},
                                 {"tipo": "psicossocial", "agente": "Metas excessivas ou inalcançáveis", "probabilidade": 2, "severidade": 3, "controle_medico": False}]}])
    mercado = empresa({"razao_social": "Supermercado Bom Preço Ltda", "nome_fantasia": "Bom Preço", "inscricao": cnpj("22333444"), "cnae": "4711-3/02",
                       "cidade": "Valinhos", "uf": "SP", "contato_nome": "Joana Lopes", "contato_telefone": "19997776655",
                       "contato_email": "joana.rh@bompreco.exemplo.com.br", "medico_pcmso": {"nome": "Dr. Marcos Lima", "crm": "223344", "uf": "SP"},
                       "contrato": {"modelo": "por_vida", "valor_vida": 14.9, "exames_inclusos": False, "dia_vencimento": 5}},
                      ["Loja", "Açougue", "Padaria"],
                      [{"nome": "Operador de caixa", "setor": "Loja", "riscos": [{"tipo": "ergonomico", "agente": "Movimentos repetitivos", "probabilidade": 3, "severidade": 2}]},
                       {"nome": "Açougueiro", "setor": "Açougue", "aptidoes": ["alimentos"], "descricao": "Corte e manipulação de carnes em câmara fria.",
                        "riscos": [{"tipo": "fisico", "agente": "Frio (câmara fria)", "probabilidade": 3, "severidade": 3},
                                   {"tipo": "acidente", "agente": "Cortes com faca e serra", "probabilidade": 3, "severidade": 4}]},
                       {"nome": "Padeiro", "setor": "Padaria", "aptidoes": ["alimentos"], "descricao": "Produção de pães e manipulação de alimentos.",
                        "riscos": [{"tipo": "fisico", "agente": "Calor dos fornos", "probabilidade": 3, "severidade": 3}]}])
    translog = empresa({"razao_social": "TransLog Transportes e Logística Ltda", "nome_fantasia": "TransLog", "inscricao": cnpj("33444555"), "cnae": "4930-2/02",
                        "cidade": "Sumaré", "uf": "SP", "contato_nome": "Paulo Reis", "contato_telefone": "19996665544",
                        "contrato": {"modelo": "fixo", "valor_fixo": 1200, "exames_inclusos": True, "dia_vencimento": 15}},
                       ["Frota", "Armazém"],
                       [{"nome": "Motorista de caminhão", "setor": "Frota", "aptidoes": ["direcao"], "descricao": "Transporte rodoviário de cargas.",
                         "riscos": [{"tipo": "fisico", "agente": "Ruído e vibração de corpo inteiro", "probabilidade": 3, "severidade": 3},
                                    {"tipo": "psicossocial", "agente": "Jornadas extensas, horas extras frequentes ou falta de pausas", "probabilidade": 4, "severidade": 3}]},
                        {"nome": "Conferente", "setor": "Armazém", "aptidoes": ["movimentacao"], "descricao": "Confere cargas e opera empilhadeira.",
                         "riscos": [{"tipo": "acidente", "agente": "Operação de empilhadeira", "probabilidade": 2, "severidade": 4}]}])

    # ---------------------------------------------------------------- os colaboradores
    nomes = iter(["João Batista Souza", "Maria das Dores Lima", "Carlos Eduardo Nunes", "Fernanda Alves", "Ricardo Gomes", "Patrícia Rocha",
                  "Luiz Henrique Prado", "Juliana Martins", "Eduardo Santos", "Camila Ferreira", "Rafael Oliveira", "Aline Barbosa",
                  "Bruno Carvalho", "Letícia Ribeiro", "Diego Araújo", "Vanessa Costa", "Thiago Moreira", "Larissa Pinto", "Gustavo Teixeira",
                  "Priscila Duarte", "Marcelo Cunha", "Renata Freitas", "André Batista", "Tatiane Moura", "Felipe Cardoso"])

    def colaborador(e: dict, cargo: str, admissao: date, **extra) -> int:
        body = {"empresa_id": e["id"], "nome": next(nomes), "cpf": cpf(), "nascimento": f"{random.randint(1970, 2002)}-{random.randint(1, 12):02d}-{random.randint(1, 28):02d}",
                "sexo": random.choice("MF"), "admissao": admissao.isoformat(), "cargo_id": e["cargos"][cargo], "telefone": f"1999{random.randint(1000000, 9999999)}",
                "matricula": f"M{random.randint(1000, 9999)}", **extra}
        return ok(c.post("/api/oc/trabalhadores", json=body), "cadastrar o colaborador")["id"]

    def exame_passado(tid: int, tipo: str, quando: date, audio: dict | None = None, conclusao: str = "apto") -> int:
        aid = ok(c.post("/api/oc/atendimentos", json={"trabalhador_id": tid, "tipo": tipo, "agora": True}), "marcar o exame")["id"]
        ok(c.put(f"/api/oc/atendimentos/{aid}/triagem", json={"pa_sistolica": random.randint(110, 135), "pa_diastolica": random.randint(70, 88),
                                                              "fc": random.randint(62, 88), "peso": random.randint(58, 98), "altura": random.randint(155, 190),
                                                              "acuidade_od": "20/20", "acuidade_oe": "20/25"}), "lançar a triagem")
        for x in ok(c.get(f"/api/oc/atendimentos/{aid}"), "abrir a ficha")["exames"]:
            if x["exame"] == "audiometria":
                ok(c.patch(f"/api/oc/atendimento-exames/{x['id']}", json={"status": "realizado", "data": quando.isoformat(), "valores": audio or AUDIO_NORMAL}),
                   "lançar a audiometria")
            elif x["exame"] == "psicossocial":
                ok(c.patch(f"/api/oc/atendimento-exames/{x['id']}", json={"status": "realizado", "data": quando.isoformat(),
                                                                         "valores": {"parecer": "favoravel", "instrumentos": ["Entrevista psicológica"]}}),
                   "lançar a avaliação psicossocial")
            else:
                ok(c.patch(f"/api/oc/atendimento-exames/{x['id']}", json={"status": "realizado", "data": quando.isoformat(), "resultado": "normal"}),
                   "lançar o exame")
        ok(c.put(f"/api/oc/atendimentos/{aid}/clinico", json={"anamnese": {"respostas": {"tabagismo": False}, "queixa": "Sem queixas."},
                                                              "exame_fisico": {"cardiovascular": {"normal": True, "texto": ""}}}), "lançar o exame clínico")
        ok(c.post(f"/api/oc/atendimentos/{aid}/concluir", json={"conclusao": conclusao, "data": quando.isoformat(),
                                                                "medico": {"nome": "Dr. Marcos Lima", "crm": "223344", "uf": "SP"}}), "concluir")
        ok(c.post(f"/api/oc/atendimentos/{aid}/entregar", json={}), "entregar o ASO")
        q = f"{quando.isoformat()}T09:00"  # the visit happened on that day, not today
        with db.usar(central.caminho(slug)), db.tx() as x:
            x.execute("UPDATE atendimentos SET agendado_para = ?, chegada_em = ?, triagem_em = ?, clinico_em = ?, concluido_em = ?, solicitado_em = ?, "
                      "aso_entregue_em = ? WHERE id = ?", (q, q, q, q, q, q, q, aid))
        return aid

    mes_passado = hoje.replace(day=1) - timedelta(days=5)
    # em dia, vence em breve, vencido
    for e, cargo in ((metal, "Operador de prensa"), (metal, "Soldador"), (metal, "Assistente administrativo"), (mercado, "Açougueiro"),
                     (mercado, "Operador de caixa"), (translog, "Motorista de caminhão"), (translog, "Conferente")):
        t = colaborador(e, cargo, hoje - timedelta(days=900))
        exame_passado(t, "periodico", mes_passado - timedelta(days=random.randint(0, 20)))
    for e, cargo in ((metal, "Operador de prensa"), (mercado, "Padeiro"), (translog, "Motorista de caminhão")):
        t = colaborador(e, cargo, hoje - timedelta(days=1200))
        exame_passado(t, "periodico", hoje - timedelta(days=350))  # vence nos próximos dias
    for e, cargo in ((metal, "Soldador"), (metal, "Eletricista de manutenção"), (mercado, "Açougueiro")):
        t = colaborador(e, cargo, hoje - timedelta(days=1500))
        exame_passado(t, "periodico", hoje - timedelta(days=400))  # vencido
    # sem ASO (admissão nova)
    for e, cargo in ((metal, "Operador de prensa"), (mercado, "Operador de caixa")):
        colaborador(e, cargo, hoje + timedelta(days=3))
    # retorno: afastado 45 dias, voltando
    t = colaborador(metal, "Soldador", hoje - timedelta(days=2000))
    exame_passado(t, "periodico", hoje - timedelta(days=200))
    ok(c.post(f"/api/oc/trabalhadores/{t}/afastamentos", json={"inicio": (hoje - timedelta(days=46)).isoformat(), "fim": (hoje - timedelta(days=1)).isoformat(),
                                                               "motivo": "doenca"}), "registrar o afastamento")
    # mudança de função depois do último ASO
    t = colaborador(metal, "Assistente administrativo", hoje - timedelta(days=700))
    exame_passado(t, "periodico", hoje - timedelta(days=150))
    ok(c.patch(f"/api/oc/trabalhadores/{t}", json={"cargo_id": metal["cargos"]["Operador de prensa"]}), "mudar a função")
    # desligamento com demissional
    t = colaborador(translog, "Conferente", hoje - timedelta(days=800))
    exame_passado(t, "periodico", hoje - timedelta(days=300))
    ok(c.post(f"/api/oc/trabalhadores/{t}/desligar", json={"data": (hoje + timedelta(days=5)).isoformat()}), "registrar o desligamento")
    # audiometria: a de referência normal e a de hoje com entalhe em 4 kHz (desencadeamento)
    t_audio = colaborador(metal, "Operador de prensa", hoje - timedelta(days=1100))
    exame_passado(t_audio, "periodico", hoje - timedelta(days=372))  # a de referência; a de hoje fica para a fono lançar

    # ---------------------------------------------------------------- a fila de hoje
    def hora(h: int, m: int = 0) -> str:
        return datetime.combine(hoje, datetime.min.time()).replace(hour=h, minute=m).isoformat(timespec="minutes")

    fila = [colaborador(metal, "Soldador", hoje - timedelta(days=500)), colaborador(mercado, "Padeiro", hoje - timedelta(days=600)),
            colaborador(translog, "Motorista de caminhão", hoje - timedelta(days=400))]
    a1 = ok(c.post("/api/oc/atendimentos", json={"trabalhador_id": fila[0], "tipo": "periodico", "agendado_para": hora(max(agora.hour + 1, 8), 30)}), "marcar")["id"]
    a2 = ok(c.post("/api/oc/atendimentos", json={"trabalhador_id": fila[1], "tipo": "periodico", "agendado_para": hora(8)}), "marcar")["id"]
    ok(c.post(f"/api/oc/atendimentos/{a2}/chegou", json={}), "registrar a chegada")
    a3 = ok(c.post("/api/oc/atendimentos", json={"trabalhador_id": t_audio, "tipo": "periodico", "agendado_para": hora(8, 15)}), "marcar")["id"]
    ok(c.post(f"/api/oc/atendimentos/{a3}/chegou", json={}), "registrar a chegada")
    ok(c.put(f"/api/oc/atendimentos/{a3}/triagem", json={"pa_sistolica": 128, "pa_diastolica": 84, "peso": 82, "altura": 176, "acuidade_od": "20/20",
                                                         "acuidade_oe": "20/20", "queixa": "Zumbido no fim do turno."}), "lançar a triagem")
    a4 = ok(c.post("/api/oc/atendimentos", json={"trabalhador_id": fila[2], "tipo": "periodico", "agendado_para": hora(7, 45)}), "marcar")["id"]
    ok(c.post(f"/api/oc/atendimentos/{a4}/chegou", json={}), "registrar a chegada")
    ok(c.put(f"/api/oc/atendimentos/{a4}/triagem", json={"pa_sistolica": 122, "pa_diastolica": 80, "peso": 90, "altura": 180}), "lançar a triagem")
    for x in ok(c.get(f"/api/oc/atendimentos/{a4}"), "abrir")["exames"]:
        ok(c.patch(f"/api/oc/atendimento-exames/{x['id']}", json={"status": "realizado", "resultado": "normal",
                                                                 **({"valores": AUDIO_NORMAL} if x["exame"] == "audiometria" else {}),
                                                                 **({"valores": {"parecer": "favoravel"}} if x["exame"] == "psicossocial" else {})}), "lançar")
    t_hoje = colaborador(mercado, "Açougueiro", hoje - timedelta(days=20))
    a5 = ok(c.post("/api/oc/atendimentos", json={"trabalhador_id": t_hoje, "tipo": "admissional", "agendado_para": hora(7, 30)}), "marcar")["id"]
    ok(c.post(f"/api/oc/atendimentos/{a5}/chegou", json={}), "registrar a chegada")
    ok(c.put(f"/api/oc/atendimentos/{a5}/triagem", json={"pa_sistolica": 118, "pa_diastolica": 76, "peso": 70, "altura": 168}), "lançar a triagem")
    for x in ok(c.get(f"/api/oc/atendimentos/{a5}"), "abrir")["exames"]:
        ok(c.patch(f"/api/oc/atendimento-exames/{x['id']}", json={"status": "realizado", "resultado": "normal"}), "lançar")
    ok(c.put(f"/api/oc/atendimentos/{a5}/clinico", json={"anamnese": {"queixa": "Sem queixas."}}), "lançar o exame clínico")
    ok(c.post(f"/api/oc/atendimentos/{a5}/concluir", json={"conclusao": "apto", "aptidoes": {"alimentos": "apto"}}), "concluir")
    del a1

    # ---------------------------------------------------------------- SST, CAT, faturas
    um_ano = hoje - timedelta(days=700)
    for e, tipo, emitido, resp in ((metal, "pgr", um_ano, "Davi Torres"), (metal, "pcmso", hoje - timedelta(days=100), "Dr. Marcos Lima"),
                                   (metal, "ltcat", hoje - timedelta(days=300), "Davi Torres"), (mercado, "pcmso", hoje - timedelta(days=380), "Dr. Marcos Lima"),
                                   (translog, "treinamento_nr35", hoje - timedelta(days=760), "Davi Torres"), (translog, "pgr", hoje - timedelta(days=200), "Davi Torres")):
        ok(c.post("/api/oc/sst/documentos", json={"empresa_id": e["id"], "tipo": tipo, "emitido_em": emitido.isoformat(), "responsavel": resp, "status": "vigente"}),
           "registrar o documento")
    vitima = colaborador(translog, "Conferente", hoje - timedelta(days=300))
    ok(c.post("/api/oc/cats", json={"trabalhador_id": vitima, "data_acidente": (hoje - timedelta(days=3)).isoformat(), "hora": "14:20", "tipo": "tipico",
                                    "local": "Armazém, doca 3", "descricao": "Entorse do tornozelo ao descer da empilhadeira.", "parte_corpo": "Tornozelo direito",
                                    "agente_causador": "Empilhadeira", "afastamento": True}), "registrar a CAT")
    comp = mes_passado.strftime("%Y-%m")
    for e in (metal, mercado, translog):
        r = c.post("/api/oc/faturas", json={"empresa_id": e["id"], "competencia": comp})
        if r.status_code == 200 and e is mercado:
            ok(c.post(f"/api/oc/faturas/{r.json()['id']}/pagar", json={"pago_em": hoje.isoformat()}), "registrar o pagamento")

    # o histórico do eSocial: o que venceu há mais de um mês já foi enviado (fica pendente o que é recente, para ver os prazos)
    for ev in ok(c.get("/api/oc/esocial"), "ler o eSocial")["eventos"]:
        if ev["prazo"] < (hoje - timedelta(days=30)).isoformat():
            ok(c.post(f"/api/oc/esocial/{ev['id']}/enviado", json={"recibo": f"1.1.{random.randint(10**17, 10**18 - 1)}"}), "marcar o evento como enviado")
    with db.usar(central.caminho(slug)), db.tx() as t:  # sent in time, as a clinic does (one in seven a little late), on the day it was sent
        for i, r in enumerate(t.execute("SELECT id, prazo FROM esocial_eventos WHERE status = 'enviado' ORDER BY id").fetchall()):
            quando = date.fromisoformat(r["prazo"]) - timedelta(days=-2 if i % 7 == 3 else 6)
            t.execute("UPDATE esocial_eventos SET enviado_em = ? WHERE id = ?", (quando.isoformat() + "T10:00:00", r["id"]))

    # ---------------------------------------------------------------- o portal das empresas
    for e, nome, email in ((metal, "Rita Ramos", "rita.rh@metalvale.exemplo.com.br"), (mercado, "Joana Lopes", "joana.rh@bompreco.exemplo.com.br")):
        d = ok(c.post(f"/api/oc/empresas/{e['id']}/acessos", json={"nome": nome, "email": email, "cargo": "RH"}), "liberar o portal")
        ok(TestClient(main.app).post(f"/api/c/{slug}/empresa/{d['token']}", json={"senha": SENHA, "termo": True}), "aceitar o convite do portal")
    rh = TestClient(main.app)
    ok(rh.post("/api/auth/entrar", json={"email": "joana.rh@bompreco.exemplo.com.br", "senha": SENHA}), "entrar no portal")
    sub = ok(rh.post("/api/portal/acessos", json={"nome": "Sérgio do Açougue", "email": "sergio.acougue@bompreco.exemplo.com.br", "setores": [mercado["setores"]["Açougue"]],
                                                  "permissoes": ["colaboradores_ver", "colaboradores_editar", "exames_solicitar", "asos_ver"]}), "criar o acesso restrito")
    ok(TestClient(main.app).post(f"/api/c/{slug}/empresa/{sub['token']}", json={"senha": SENHA, "termo": True}), "aceitar o acesso restrito")
    novo = ok(rh.post("/api/portal/colaboradores", json={"nome": "Paula Nascimento", "cpf": cpf(), "admissao": (hoje + timedelta(days=7)).isoformat(),
                                                         "setor_id": mercado["setores"]["Padaria"], "cargo_id": mercado["cargos"]["Padeiro"]}), "cadastrar pelo portal")["id"]
    ok(rh.post("/api/portal/atendimentos", json={"trabalhador_id": novo, "tipo": "admissional", "data_preferida": (hoje + timedelta(days=2)).isoformat(),
                                                 "observacao": "Começa na padaria na semana que vem."}), "pedir o exame pelo portal")
    s = ok(c.post(f"/api/oc/empresas/{mercado['id']}/solicitacoes", json={"texto": "Mandem a descrição das atividades do repositor, por favor."}), "pedir dados")
    ok(rh.post(f"/api/portal/solicitacoes/{s['id']}/responder", json={"resposta": "Repõe mercadorias nas gôndolas e no estoque, com carrinho e escada."}),
       "responder o pedido")
    ok(c.post(f"/api/oc/empresas/{metal['id']}/solicitacoes", json={"texto": "Precisamos do CPF e da data de nascimento de quem entra na prensa na semana que vem."}),
       "pedir dados")

    print(f"\nPronto. Abra https://{SERVIDOR}.fly.dev/entrar" if SERVIDOR else
          "\nPronto. Ligue o Navid (./rodar-local.sh ou rodar-local.bat) e abra http://localhost:8000/entrar")
    print(f"Senha de todos: {SENHA}\n")
    print("Clínica (acesso principal, vê tudo):  ", DONO)
    for nome, email, funcao, _, _ in equipe:
        print(f"Equipe, {funcao:<14}", email, f"({nome})")
    print("\nPortal das empresas:")
    print("  Metal Vale, master:               rita.rh@metalvale.exemplo.com.br")
    print("  Bom Preço, master:                joana.rh@bompreco.exemplo.com.br")
    print("  Bom Preço, só o Açougue:          sergio.acougue@bompreco.exemplo.com.br")
    if CODIGO_NO_SERVIDOR:
        print(f"\n{'No servidor de teste' if SERVIDOR else 'No seu computador'}, o código de entrada aparece na própria tela (NAVID_CODIGOS_NA_TELA).")


AUDIO_NORMAL = {"od": {"aerea": {"250": 10, "500": 10, "1000": 15, "2000": 15, "3000": 20, "4000": 20, "6000": 20, "8000": 15}},
                "oe": {"aerea": {"250": 10, "500": 10, "1000": 10, "2000": 15, "3000": 15, "4000": 20, "6000": 20, "8000": 15}},
                "repouso_horas": 14, "audiometro": "Interacoustics AD226", "aferido_em": "2026-03-10", "meatoscopia_od": "normal", "meatoscopia_oe": "normal"}

if __name__ == "__main__":
    main_()
