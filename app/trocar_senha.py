"""Troca a senha de uma conta pelo terminal (o psicólogo esqueceu a dele), ou desliga o aplicativo autenticador
(perdeu o celular e os códigos de recuperação).

    uv run python -m app.trocar_senha email@exemplo.com
    uv run python -m app.trocar_senha email@exemplo.com --sem-app
    uv run python -m app.trocar_senha --hash      # o hash de uma senha nova do admin, para NAVID_ADMIN_SENHA_HASH

No Fly: fly ssh console -C "/app/.venv/bin/python -m app.trocar_senha email@exemplo.com"
"""
import getpass
import sys

from . import auth, autenticador, central, db


def main() -> None:
    if sys.argv[1:] == ["--hash"]:
        senha = getpass.getpass("Senha nova do admin (pelo menos 12 caracteres): ")
        if len(senha) < 12 or senha != getpass.getpass("De novo: "):
            sys.exit("As senhas não conferem, ou têm menos de 12 caracteres.")
        print(auth.hash_senha(senha))
        print("No Fly: fly secrets set NAVID_ADMIN_SENHA_HASH='<o hash acima>'")
        return
    args = [a for a in sys.argv[1:] if a != "--sem-app"]
    sem_app = "--sem-app" in sys.argv[1:]
    if len(args) != 1:
        print("Uso: uv run python -m app.trocar_senha email@exemplo.com [--sem-app]")
        sys.exit(1)
    email = args[0].strip().lower()
    slugs = central.consultorios_do_email(email)
    if not slugs:
        print(f"Nenhuma conta com o e-mail {email}.")
        sys.exit(1)
    if sem_app:
        for slug in slugs:
            with db.usar(central.caminho(slug)):
                uid = db.value("SELECT id FROM users WHERE email = ?", email)
                if uid:
                    autenticador.desligar(uid)
                    with db.tx() as c:
                        c.execute("DELETE FROM auth_sessions WHERE user_id = ?", (uid,))
        central._w("DELETE FROM dispositivos WHERE email = ?", email)
        print("Aplicativo autenticador desligado em " + ", ".join(slugs) + ". No próximo login o código vai por e-mail; "
              "depois, ligue o aplicativo de novo em Configurações, Segurança.")
        return
    senha = getpass.getpass("Nova senha (pelo menos 8 caracteres): ")
    if len(senha) < 8:
        print("A senha precisa ter pelo menos 8 caracteres.")
        sys.exit(1)
    for slug in slugs:  # the same person in two consultórios gets the same new password in both
        with db.usar(central.caminho(slug)), db.tx() as c:
            c.execute("UPDATE users SET senha = ? WHERE email = ?", (auth.hash_senha(senha), email))
            c.execute("DELETE FROM auth_sessions WHERE user_id = (SELECT id FROM users WHERE email = ?)", (email,))
    print("Senha trocada em " + ", ".join(slugs) + ". Entre de novo no navegador.")


if __name__ == "__main__":
    main()
