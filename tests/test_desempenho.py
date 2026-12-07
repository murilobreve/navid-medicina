"""What keeps the server fast with many consultórios and years of data: each file has its own lock and is migrated once,
the gate reads the database outside the event loop, the built files are cached and compressed once, the overview is
light and the money queries use their indexes. The clock is Monday, 2026-10-05, 13:00 (tests/conftest.py)."""
import asyncio
import base64
import gzip
import threading
from datetime import date

import pytest
from fastapi.testclient import TestClient

from app import auth, central, db, financeiro, gestao, main, migracao
from tests import exemplo

SLUG: dict[str, str] = {}


@pytest.fixture(scope="module")
def api():
    with TestClient(main.app) as c:
        r = c.post("/api/auth/criar-consultorio", json={"nome": "Davi Desempenho", "email": "davi.desempenho@exemplo.com.br",
                                                       "senha": "senha-desempenho-1"})
        assert r.status_code == 200, r.text
        SLUG["a"] = r.json()["slug"]
        with consultorio():
            exemplo.preencher()
        yield c


def consultorio():
    return db.usar(central.caminho(SLUG["a"]))


# ------------------------------------------------------------------ files and locks
def test_arquivo_migrado_uma_vez_so(tmp_path, monkeypatch):
    arq = tmp_path / "uma-vez.db"
    chamadas = []
    original = db._migrar
    monkeypatch.setattr(db, "_migrar", lambda c: (chamadas.append(1), original(c)))
    with db.usar(arq):
        assert db.value("SELECT COUNT(*) FROM patients") == 0
        assert db.value("PRAGMA user_version") == db.VERSAO
    assert len(chamadas) == 2                  # a new file: before and after the tables are created
    db._fechar(str(arq))
    with db.usar(arq):                         # opened again (the admin's list, the minute loop): nothing to migrate
        assert db.value("SELECT COUNT(*) FROM patients") == 0
    assert len(chamadas) == 2
    db._fechar(str(arq))
    monkeypatch.setattr(db, "VERSAO", db.VERSAO + 1)  # a newer SCHEMA or column: every file migrates once more
    with db.usar(arq):
        assert db.value("PRAGMA user_version") == db.VERSAO
    assert len(chamadas) == 4
    db._fechar(str(arq))


def test_um_consultorio_nao_espera_pelo_outro(tmp_path):
    a, b = tmp_path / "a.db", tmp_path / "b.db"
    for arq in (a, b):
        with db.usar(arq):
            db.value("SELECT 1")
    segurando, soltar, em_b, em_a = threading.Event(), threading.Event(), threading.Event(), threading.Event()

    def transacao_longa():  # an import in consultório A
        with db.usar(a), db.tx():
            segurando.set()
            soltar.wait(10)

    def ler(arq, feito):
        with db.usar(arq):
            db.value("SELECT COUNT(*) FROM patients")
        feito.set()

    t = threading.Thread(target=transacao_longa)
    t.start()
    try:
        assert segurando.wait(5)
        threading.Thread(target=ler, args=(b, em_b)).start()
        assert em_b.wait(5), "consultório B esperou pela transação de A"
        threading.Thread(target=ler, args=(a, em_a)).start()
        assert not em_a.wait(0.3)  # A's own file waits for its transaction, as it always did
    finally:
        soltar.set()
        t.join()
    assert em_a.wait(5)


def test_arquivo_em_uso_nao_fecha_quando_abrem_outros(tmp_path, monkeypatch):
    monkeypatch.setattr(db, "MAX_ABERTAS", 2)
    usado, outro = tmp_path / "usado.db", tmp_path / "de-outra-thread.db"
    segurando, soltar = threading.Event(), threading.Event()

    def segurar():
        with db.usar(outro), db.tx() as c:
            segurando.set()
            soltar.wait(10)
            c.execute("INSERT INTO blocks (inicio, fim) VALUES ('2026-10-05T10:00', '2026-10-05T11:00')")

    t = threading.Thread(target=segurar)
    t.start()
    assert segurando.wait(5)
    with db.usar(usado), db.tx() as c:  # this thread's own file, and another thread's, while many others open
        for i in range(5):
            with db.usar(tmp_path / f"mais-{i}.db"):
                db.value("SELECT 1")
        c.execute("INSERT INTO blocks (inicio, fim) VALUES ('2026-10-05T10:00', '2026-10-05T11:00')")
    soltar.set()
    t.join()
    for arq in (usado, outro):
        with db.usar(arq):
            assert db.value("SELECT COUNT(*) FROM blocks") == 1


def test_previa_da_importacao_espera_a_transacao_aberta_no_consultorio(api, monkeypatch):
    mid = api.post("/api/migracoes", json={}).json()["id"]
    csv = "Nome;Celular\nMariana Lopes Ávila;(11) 98765-4321\nHeitor Brandão Lima;(11) 91234-5678\n".encode()
    assert api.post(f"/api/migracoes/{mid}/arquivos", json={"nome": "pacientes.csv", "dados": base64.b64encode(csv).decode()}).status_code == 200
    assert api.post(f"/api/migracoes/{mid}/ler", json={}).status_code == 200
    lida, segurando, soltar = threading.Event(), threading.Event(), threading.Event()
    original = migracao.responder

    def responder(*args):  # the preview has read the import; another request opens a transaction just then
        original(*args)
        lida.set()
        segurando.wait(5)

    def outra_transacao():  # the minute loop or another import: a patient written and then undone
        try:
            with consultorio(), db.tx() as c:
                c.execute("INSERT INTO patients (nome, telefone, desde) VALUES ('Mariana Lopes Ávila', '11987654321', '2026-10-01')")
                segurando.set()
                soltar.wait(10)
                raise RuntimeError("desfeita")
        except RuntimeError:
            pass

    previa = {}

    def recalcular():
        with consultorio():
            previa.update(migracao.recalcular(mid))

    monkeypatch.setattr(migracao, "responder", responder)
    b = threading.Thread(target=recalcular)
    b.start()
    assert lida.wait(5)
    a = threading.Thread(target=outra_transacao)
    a.start()
    try:
        assert segurando.wait(5)
        b.join(0.3)  # time enough to read the patient not yet committed, if the preview did not wait for it
    finally:
        soltar.set()
        a.join()
        b.join()
    pac = next(c for c in previa["cartoes"] if c["chave"] == "pacientes")
    assert pac["novos"] == 2 and pac["iguais"] == pac["completados"] == 0  # the undone patient was never there


def test_porteiro_le_o_banco_fora_do_event_loop(api, monkeypatch):
    no_loop = []

    def onde(fn):
        def espia(*args):
            try:
                asyncio.get_running_loop()
                no_loop.append(fn.__name__)
            except RuntimeError:
                pass
            return fn(*args)
        return espia

    monkeypatch.setattr(auth, "user_da_sessao", onde(auth.user_da_sessao))
    monkeypatch.setattr(central, "assinatura", onde(central.assinatura))
    monkeypatch.setattr(central, "canonico", onde(central.canonico))
    assert api.get("/api/patients").status_code == 200
    assert api.get("/api/admin/consultorios").status_code == 403  # the admin's gate too
    assert no_loop == []


# ------------------------------------------------------------------ the built files
def test_arquivos_das_telas_com_cache_304_e_compressao_feita_uma_vez(api, tmp_path, monkeypatch):
    (tmp_path / "assets").mkdir()
    (tmp_path / "fonts").mkdir()
    js = "console.log('navid');\n" * 200
    (tmp_path / "assets" / "index-abc123.js").write_bytes(js.encode())  # bytes: Windows would turn \n into \r\n
    (tmp_path / "fonts" / "fonte.woff2").write_bytes(b"wOF2" + bytes(3000))
    (tmp_path / "index.html").write_text("<!doctype html><title>Navid</title>" + " " * 1200)
    monkeypatch.setattr(main, "DIST", tmp_path)

    url = "/assets/index-abc123.js"
    r = api.get(url, headers={"Accept-Encoding": "gzip"})
    assert r.status_code == 200 and r.text == js and r.headers["content-encoding"] == "gzip"
    assert r.headers["cache-control"] == "public, max-age=31536000, immutable" and r.headers["vary"] == "Accept-Encoding"
    assert str(tmp_path / "assets" / "index-abc123.js") in main._gzip  # compressed once, then kept
    volta = api.get(url, headers={"Accept-Encoding": "gzip", "If-None-Match": r.headers["etag"]})
    assert volta.status_code == 304 and volta.content == b""
    assert api.get(url, headers={"Accept-Encoding": "identity"}).headers.get("content-encoding") is None
    h = api.head(url, headers={"Accept-Encoding": "gzip"})  # link checkers and CDNs ask with HEAD
    assert h.status_code == 200 and h.headers["etag"] == r.headers["etag"] and h.headers["cache-control"] == r.headers["cache-control"]

    # the build's own .gz and .br, when there, go as they are
    (tmp_path / "assets" / "index-abc123.js.gz").write_bytes(gzip.compress(b"feito pelo build"))
    assert api.get(url, headers={"Accept-Encoding": "gzip"}).text == "feito pelo build"
    (tmp_path / "assets" / "index-abc123.js.br").write_bytes(b"brotli")
    with api.stream("GET", url, headers={"Accept-Encoding": "gzip, br"}) as s:
        assert s.headers["content-encoding"] == "br" and s.headers["etag"].endswith('-br"')
    assert api.get(url, headers={"Accept-Encoding": "gzip, br;q=0"}).headers["content-encoding"] == "gzip"  # br refused

    # fonts, icons and lists: a week, then asked again with the ETag
    f = api.get("/fonts/fonte.woff2")
    assert f.status_code == 200 and f.headers["cache-control"] == "public, max-age=604800" and "content-encoding" not in f.headers
    assert api.get("/fonts/fonte.woff2", headers={"If-None-Match": f.headers["etag"]}).status_code == 304
    assert api.get("/fonts/fonte.woff2", headers={"If-Modified-Since": f.headers["last-modified"]}).status_code == 304

    # a file that is not there is a 404, never the app's page
    for faltando in ("/fonts/nao-tem.woff2", "/assets/nao-tem.js", "/icones/nao-tem.png", "/instituicoes.json"):
        assert api.get(faltando).status_code == 404, faltando
    pagina = api.get("/pacientes/3")
    assert pagina.status_code == 200 and pagina.headers["cache-control"] == "no-cache" and "<title>Navid" in pagina.text
    assert api.get("/pacientes/3", headers={"If-None-Match": pagina.headers["etag"]}).status_code == 304
    # no hash in the name, a new content at each build: never a week in the cache (by its own path too)
    (tmp_path / "tema.js").write_text("document.documentElement.dataset.tema = 'claro';")
    (tmp_path / "offline.html").write_text("<!doctype html><title>Sem conexão</title>")
    for sem_hash in ("/index.html", "/tema.js", "/offline.html"):
        r = api.get(sem_hash)
        assert r.status_code == 200 and r.headers["cache-control"] == "no-cache", sem_hash
        assert api.get(sem_hash, headers={"If-None-Match": r.headers["etag"]}).status_code == 304, sem_hash


# ------------------------------------------------------------------ the overview
def test_visao_geral_leve(api):
    with consultorio(), db.tx() as c:
        for h in range(8, 13):
            for m in ("00", "30"):
                c.execute("INSERT INTO activity (quando, tipo, autor, texto) VALUES (?, 'psi', 'Davi', ?)", (f"2026-10-05T{h:02d}:{m}", f"Feito às {h}:{m}"))
    o = api.get("/api/overview").json()
    assert set(o["perfil"]) <= set(main.PERFIL_VISAO) and o["perfil"]["slug"] == SLUG["a"] and o["perfil"]["horarios"]
    assert not {"contrato_padrao", "contrato_texto", "site_rascunho", "site_publicado", "site_respostas", "google", "nfse"} & set(o["perfil"])
    with consultorio():  # the home shows the latest six
        assert o["atividade"] == db.rows("SELECT * FROM activity WHERE quando >= '2026-10-05' ORDER BY quando DESC, id DESC LIMIT 6")
    assert "contrato_texto" in api.get("/api/profile").json()  # the screens that need the rest still read it there
    # the contract's model goes only to its own screen
    assert "contrato_padrao" not in api.get("/api/profile").json() and api.get("/api/contrato").json()["padrao"]


# ------------------------------------------------------------------ the profile's pictures
def _jpeg(n: int, semente: int = 0) -> str:
    """A data URL of about n bytes that passes as a JPEG (the server reads the type from the first bytes)."""
    return "data:image/jpeg;base64," + base64.b64encode(b"\xff\xd8\xff\xe0" + bytes((i * 7 + semente) % 256 for i in range(n))).decode()


def test_fotos_do_perfil_vao_por_endereco_e_nunca_dentro_do_json(api):
    sem_foto = len(api.get("/api/overview").content)
    foto, rosto = _jpeg(150_000), _jpeg(280_000, 1)
    r = api.post("/api/fotos/perfil", json={"campo": "foto", "dados": foto, "tipo": "logo"}).json()
    assert r["url"] == f"/api/c/{SLUG['a']}/foto?v={auth.versao_foto(foto)}" and "dados" not in r
    url_psi = api.post("/api/fotos/perfil", json={"campo": "foto_psi", "dados": rosto}).json()["url"]
    assert url_psi == f"/api/c/{SLUG['a']}/foto-psi?v={auth.versao_foto(rosto)}"
    # what the screens ask for (every 30 s, some of them) carries the addresses, never the bytes
    with TestClient(main.app) as anon:
        respostas = {p: api.get(p) for p in ("/api/overview", "/api/profile", "/api/me", "/api/auth/estado", "/api/personalizar")}
        respostas["/api/c (público)"] = anon.get(f"/api/c/{SLUG['a']}")
        respostas["/c (a página)"] = anon.get(f"/c/{SLUG['a']}")
        for p, resp in respostas.items():
            assert resp.status_code == 200 and b"data:image" not in resp.content, p
        assert len(respostas["/api/overview"].content) - sem_foto < 200  # two short addresses more, whatever the pictures weigh
        assert len(respostas["/api/me"].content) < 2000 and len(respostas["/api/auth/estado"].content) < 2000
        o = respostas["/api/overview"].json()["perfil"]
        assert (o["foto"], o["foto_tipo"], o["foto_psi"]) == (r["url"], "logo", url_psi)
        assert respostas["/api/me"].json()["marca"]["foto_psi"] == url_psi == respostas["/api/c (público)"].json()["foto_psi"]

        # the picture at its own address: kept for good, the bytes spared with the ETag, never gzipped
        f = anon.get(r["url"], headers={"Accept-Encoding": "gzip"})
        assert f.status_code == 200 and f.headers["content-type"] == "image/jpeg" and f.content == base64.b64decode(foto.split(",")[1])
        assert f.headers["cache-control"] == "public, max-age=31536000, immutable" and f.headers["etag"] == f'"{auth.versao_foto(foto)}"'
        assert "content-encoding" not in f.headers
        assert anon.get(r["url"], headers={"If-None-Match": f.headers["etag"]}).status_code == 304
        assert anon.get(url_psi).content == base64.b64decode(rosto.split(",")[1])
        # without its version (the old links) or with an old one: the same picture, asked again each time
        for antiga in (f"/api/c/{SLUG['a']}/foto", f"/api/c/{SLUG['a']}/foto?v=0000aaaa"):
            v = anon.get(antiga)
            assert v.headers["cache-control"] == "no-cache" and v.content == f.content, antiga
            assert anon.get(antiga, headers={"If-None-Match": v.headers["etag"]}).status_code == 304

        # a screen that sends back what it loaded never turns the address into the picture, nor its type
        assert api.put("/api/profile", json={"foto": r["url"], "foto_tipo": "foto", "foto_psi": "https://outro.site/x.jpg", "cidade": "Recife"}).status_code == 200
        with consultorio():
            p = db.row("SELECT foto, foto_tipo, foto_psi, cidade FROM profile WHERE id = 1")
        assert (p["foto"], p["foto_tipo"], p["foto_psi"], p["cidade"]) == (foto, "logo", rosto, "Recife")

        # a new picture is a new address, and the old one stops being kept
        nova = _jpeg(1000, 2)
        r2 = api.post("/api/fotos/perfil", json={"campo": "foto", "dados": nova, "tipo": "foto"}).json()
        assert r2["url"] != r["url"] and api.get("/api/overview").json()["perfil"]["foto"] == r2["url"]
        assert anon.get(r["url"]).headers["cache-control"] == "no-cache" and anon.get(r2["url"]).content == base64.b64decode(nova.split(",")[1])
        # taken off: no address, and the file is gone
        for campo in ("foto", "foto_psi"):
            assert api.post("/api/fotos/perfil", json={"campo": campo, "dados": ""}).json()["url"] == ""
        assert (api.get("/api/overview").json()["perfil"]["foto"], api.get("/api/me").json()["marca"]["foto_psi"]) == ("", "")
        assert anon.get(r2["url"]).status_code == 404 and anon.get(url_psi).status_code == 404


def test_fotos_do_espaco_ficam_em_cache_e_as_da_equipe_nao(api):
    png = "data:image/png;base64," + base64.b64encode(b"\x89PNG\r\n\x1a\n" + bytes(range(200))).decode()
    espaco = api.post("/api/fotos", json={"papel": "espaco", "dados": png}).json()
    pessoa = api.post("/api/personalizar/imagens", json={"papel": "equipe", "dados": png}).json()
    assert api.post("/api/equipe", json={"nome": "Caio Reis", "titulo": "Psicólogo", "foto": pessoa["id"], "autorizou": True}).status_code == 200
    with consultorio(), db.tx() as c:
        c.execute("UPDATE profile SET galeria = ? WHERE id = 1", (f'["{espaco["id"]}"]',))
    with TestClient(main.app) as anon:
        # a photo of the space never changes at its address (cropped again, it gets a new one)
        e = anon.get(f"/api/c/{SLUG['a']}/img/{espaco['id']}")
        assert e.status_code == 200 and e.headers["cache-control"] == "public, max-age=31536000, immutable" and e.headers["etag"]
        assert anon.get(f"/api/c/{SLUG['a']}/img/{espaco['id']}", headers={"If-None-Match": e.headers["etag"]}).status_code == 304
        # a team photo stays short-lived: a revoked authorization takes it off soon; asked again, the ETag spares the bytes
        t = anon.get(f"/api/c/{SLUG['a']}/img/{pessoa['id']}")
        assert t.status_code == 200 and t.headers["cache-control"] == "public, max-age=600"
        assert anon.get(f"/api/c/{SLUG['a']}/img/{pessoa['id']}", headers={"If-None-Match": t.headers["etag"]}).status_code == 304


def test_copias_menores_para_o_avatar_e_o_srcset(api):
    # the menu's avatar: the small copy made with the picture, at the same version
    foto, mini = _jpeg(90_000, 3), _jpeg(4_000, 4)
    url = api.post("/api/fotos/perfil", json={"campo": "foto_psi", "dados": foto, "menores": {
        "160": mini, "320": mini, "999": mini, "abc": mini, "²": mini}}).json()["url"]  # only the widths asked for (160, 320 and 640)
    with TestClient(main.app) as anon:
        assert anon.get(url + "&w=320").content == base64.b64decode(mini.split(",")[1])  # the public page's portrait, not the whole photo
        p = anon.get(url + "&w=160")
        assert p.content == base64.b64decode(mini.split(",")[1]) and p.headers["cache-control"] == "public, max-age=31536000, immutable"
        assert p.headers["etag"] != anon.get(url).headers["etag"]
        assert anon.get(url + "&w=160", headers={"If-None-Match": p.headers["etag"]}).status_code == 304
        for outra in ("&w=999", "&w=640", "&w=x", "&w=99999999999999999999"):  # no such copy: the picture itself
            assert anon.get(url + outra).content == base64.b64decode(foto.split(",")[1]), outra
        # the picture changed elsewhere (a look applied, the profile saved with one): its old copy is never served
        nova = _jpeg(5_000, 5)
        url2 = api.put("/api/profile", json={"foto_psi": nova}).json()["foto_psi"]
        assert anon.get(url2 + "&w=160").content == base64.b64decode(nova.split(",")[1])
        # a new crop replaces the copies; a copy that is not an image is dropped
        url3 = api.post("/api/fotos/perfil", json={"campo": "foto_psi", "dados": foto, "menores": {"160": "data:image/png;base64,PGh0bWw+"}}).json()["url"]
        assert anon.get(url3 + "&w=160").content == base64.b64decode(foto.split(",")[1])
        with consultorio():
            assert db.value("SELECT COUNT(*) FROM imagens_menores WHERE id LIKE 'foto_psi:%'") == 0
        api.post("/api/fotos/perfil", json={"campo": "foto_psi", "dados": ""})

        # the photos of the space: their srcset copies, sent right after the photo
        png = "data:image/png;base64," + base64.b64encode(b"\x89PNG\r\n\x1a\n" + bytes(range(256)) * 4).decode()
        menor = "data:image/png;base64," + base64.b64encode(b"\x89PNG\r\n\x1a\n" + bytes(64)).decode()
        e = api.post("/api/fotos", json={"papel": "espaco", "dados": png}).json()
        assert api.post(f"/api/fotos/{e['id']}/menores", json={"menores": {"640": menor, "1024": menor, "160": menor}}).json()["larguras"] == [640, 1024]
        with consultorio(), db.tx() as c:
            c.execute("UPDATE profile SET galeria = ? WHERE id = 1", (f'["{e["id"]}"]',))
        assert anon.get(f"/api/c/{SLUG['a']}/img/{e['id']}?w=640").content == base64.b64decode(menor.split(",")[1])
        assert anon.get(f"/api/c/{SLUG['a']}/img/{e['id']}?w=300").content == base64.b64decode(png.split(",")[1])
        assert anon.get(f"/api/c/{SLUG['a']}/img/{e['id']}?w=640").headers["cache-control"] == "public, max-age=31536000, immutable"
        # the cover's srcset too (a 1920 px cover never goes whole to a phone); only for the photos that have them, and
        # taken off with the photo
        capa = api.post("/api/fotos", json={"papel": "capa", "dados": png}).json()
        assert api.post(f"/api/fotos/{capa['id']}/menores", json={"menores": {"640": menor, "1024": menor, "1600": menor, "160": menor}}).json()["larguras"] == [640, 1024, 1600]
        logo = api.post("/api/fotos", json={"papel": "logo", "dados": png}).json()
        assert api.post(f"/api/fotos/{logo['id']}/menores", json={"menores": {"640": menor}}).status_code == 404
        assert api.post("/api/fotos/nao-existe-aqui/menores", json={"menores": {"640": menor}}).status_code == 404
        assert api.delete(f"/api/fotos/{e['id']}").json()["ok"]
        assert anon.get(f"/api/c/{SLUG['a']}/img/{e['id']}?w=640").status_code == 404
        with consultorio():
            assert db.value("SELECT COUNT(*) FROM imagens_menores WHERE id = ?", e["id"]) == 0

        # a team photo's copy leaves the page with it when the authorization is taken back
        pessoa = api.post("/api/fotos", json={"papel": "equipe", "dados": png}).json()
        api.post(f"/api/fotos/{pessoa['id']}/menores", json={"menores": {"160": menor}})
        m = api.post("/api/equipe", json={"nome": "Lia Prado", "titulo": "Psicóloga", "foto": pessoa["id"], "autorizou": True}).json()
        assert anon.get(f"/api/c/{SLUG['a']}/img/{pessoa['id']}?w=160").content == base64.b64decode(menor.split(",")[1])
        api.patch(f"/api/equipe/{m['id']}", json={"autorizou": False})
        assert anon.get(f"/api/c/{SLUG['a']}/img/{pessoa['id']}?w=160").status_code == 404


def test_resposta_longa_escrita_direto_em_json():
    assert main._Json({"dia": date(2026, 10, 5), "b": b"x", "c": {1}, "n": None}).body == b'{"dia":"2026-10-05","b":"x","c":[1],"n":null}'


# ------------------------------------------------------------------ money
def test_dinheiro_por_faixa_no_indice_e_por_mes_numa_consulta(api):
    with consultorio():
        pid = db.value("SELECT id FROM patients ORDER BY id LIMIT 1")
        with db.tx() as c:
            c.execute("DELETE FROM charges")
            for venc, pago, valor, glosa, cancelada in (("2026-09-30", "2026-09-30T23:59", 100, 0, None), ("2026-09-15", "2026-09-15", 50, 10, None),
                                                        ("2026-10-01", "2026-10-01T00:00", 70, 0, None), ("2026-10-02", "2026-10-02T09:00", 30, 0, "2026-10-03T10:00"),
                                                        ("2026-10-20", None, 90, 0, None)):
                c.execute("INSERT INTO charges (patient_id, descricao, valor, vencimento, pago_em, glosa, cancelada_em) VALUES (?, 'Sessão', ?, ?, ?, ?, ?)",
                          (pid, valor, venc, pago, glosa, cancelada))
        assert financeiro.recebido("2026-09-01", "2026-09-30") == 140.0
        assert financeiro.recebido("2026-09-01", "2026-09-31") == 140.0   # a 31st that September lacks, as the overview asks
        assert financeiro.recebido("2026-10-01", "2026-10-01") == 70.0
        assert financeiro.recebido_por_mes("2026-08-01", "2026-10-31") == {"2026-09": 140.0, "2026-10": 70.0}
        assert financeiro.previsto_por_mes("2026-08-01", "2026-10-31") == {"2026-09": 150.0, "2026-10": 160.0}
        plano = " ".join(r["detail"] for r in db.rows("EXPLAIN QUERY PLAN SELECT SUM(valor) FROM charges WHERE cancelada_em IS NULL "
                                                       "AND pago_em >= ? AND pago_em < ?", "2026-09-01", "2026-09-30~"))
        assert "charges_pago" in plano
        plano = " ".join(r["detail"] for r in db.rows("EXPLAIN QUERY PLAN SELECT a.id FROM appointments a WHERE a.status = 'realizada' "
                                                       "AND NOT EXISTS (SELECT 1 FROM notes n WHERE n.appointment_id = a.id)"))
        assert "notes_appointment" in plano
        p = gestao.painel("3")
        assert [m["mes"] for m in p["serie"]] == ["2026-08", "2026-09", "2026-10"]
        for m in p["serie"]:  # the month-by-month queries give what each month's own query gives
            assert m["recebido"] == financeiro.recebido(f"{m['mes']}-01", f"{m['mes']}-31")
            assert m["previsto"] == financeiro.previsto(f"{m['mes']}-01", f"{m['mes']}-31")
            assert m["realizadas"] == db.value("SELECT COUNT(*) FROM appointments WHERE status = 'realizada' AND substr(inicio, 1, 7) = ? "
                                               "AND inicio <= '2026-10-05T13:00'", m["mes"])
        assert p["sessoes"]["realizadas"] == sum(m["realizadas"] for m in p["serie"])
