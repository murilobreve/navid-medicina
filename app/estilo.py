"""How the consultório looks beyond its colours: type, corners, density, the menu, the public page and the
theme the patient sees. Every option is a closed list; the screens turn each choice into CSS."""

import json

OPCOES: dict[str, list[str]] = {
    "fonte": ["atual", "editorial", "moderna", "classica", "sistema"],   # the first of each list is the default
    "cantos": ["suaves", "retos", "redondos"],
    "densidade": ["confortavel", "compacta"],
    "menu": ["escuro", "claro"],
    "pagina": ["capa", "simples"],
    "tema_paciente": ["aparelho", "claro", "escuro"],
    "capa": ["cor", "degrade", "foto", "textura"],   # the band at the top of the public page and the patient's home
    "fundo": ["neutro", "tingido"],                  # the page background: Navid's grey, or a hint of the brand colour
}


# options that came later: present only once chosen (the screens fill in the default), so a consultório that never
# touched them reads exactly as it did before they existed
NOVAS = {"capa", "fundo"}


def com_padrao(salvo: str | None) -> dict:
    try:
        e = json.loads(salvo or "{}")
    except ValueError:
        e = {}
    if not isinstance(e, dict):
        e = {}
    return {k: (e.get(k) if e.get(k) in v else v[0]) for k, v in OPCOES.items()
            if k not in NOVAS or (e.get(k) in v and e.get(k) != v[0])}


def valida(estilo) -> str:
    if not isinstance(estilo, dict) or any(k not in OPCOES or v not in OPCOES[k] for k, v in estilo.items()):
        raise ValueError("Opção de aparência desconhecida.")
    return json.dumps(estilo)
