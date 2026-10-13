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
}


def com_padrao(salvo: str | None) -> dict:
    try:
        e = json.loads(salvo or "{}")
    except ValueError:
        e = {}
    return {k: (e.get(k) if e.get(k) in v else v[0]) for k, v in OPCOES.items()}


def valida(estilo) -> str:
    if not isinstance(estilo, dict) or any(k not in OPCOES or v not in OPCOES[k] for k, v in estilo.items()):
        raise ValueError("Opção de aparência desconhecida.")
    return json.dumps(estilo)
