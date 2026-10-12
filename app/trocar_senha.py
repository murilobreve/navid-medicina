"""Troca a senha de uma conta pelo terminal (o psicólogo esqueceu a dele).

    uv run python -m app.trocar_senha email@exemplo.com
"""
import getpass
import sys

from . import auth, central, db


def main() -> None:
    if len(sys.argv) != 2:
        print("Uso: uv run python -m app.trocar_senha email@exemplo.com")
        sys.exit(1)
    email = sys.argv[1].strip().lower()
    slugs = central.consultorios_do_email(email)
    if not slugs:
        print(f"Nenhuma conta com o e-mail {email}.")
        sys.exit(1)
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
