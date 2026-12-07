"""Builds web/public/instituicoes.json, the list the site builder suggests for "Instituição", from INEP's Censo da
Educação Superior (every institution e-MEC knows that year, public and private).

    python ferramentas/instituicoes.py MICRODADOS_ED_SUP_IES_2023.CSV

The CSV comes inside https://download.inep.gov.br/microdados/microdados_censo_da_educacao_superior_<ano>.zip
(dados/MICRODADOS_ED_SUP_IES_<ano>.CSV, Latin-1, separated by ;). Each line of the JSON is [nome, sigla, cidade, uf].
Names written all in capitals get the usual casing ("UNIVERSIDADE DE SÃO PAULO" -> "Universidade de São Paulo"),
keeping acronyms ("FATEC", "SENAI") and what follows " - " ("... Distrito Federal - UNIPLAN")."""

import csv
import io
import json
import re
import sys
from pathlib import Path

MINUSCULAS = {"de", "da", "do", "das", "dos", "e", "em", "a", "o", "as", "os", "para", "na", "no", "nas", "nos", "à", "ao", "aos", "com", "por"}
# words that show up inside acronyms but are words when they stand in a name
PALAVRAS = {"rio", "são", "sao", "santa", "santo", "norte", "sul", "leste", "oeste", "vale", "mar", "serra", "campo", "minas", "nova", "novo",
            "alto", "baixo", "grande", "mato", "porto", "belo", "boa", "bom", "vila", "monte", "cruz", "luz", "paz", "fé", "vida"}
ROMANOS = re.compile(r"^(i{1,3}|iv|v|vi{1,3}|ix|x{1,3}i{0,3}|xx?iv|xx?v|xxi{1,3})$", re.I)
SIGLAS = {"senai", "senac", "sesi", "sesc", "senat", "senar", "fatec", "unip", "fgv", "puc", "ibmec", "fmu", "faap", "espm", "insper", "cesmac",
          "uniceub", "unicamp", "unesp", "unifesp", "ufrj", "usp", "uff", "iesb", "iesp", "isecensa", "fapi", "cesuca", "ceunsp", "ceub"}


def _palavra(t: str, primeira: bool, siglas: set[str]) -> str:
    b = t.lower()
    if not primeira and b in MINUSCULAS:
        return b
    if ROMANOS.match(t) or b in SIGLAS or (b in siglas and len(b) <= 5 and b not in PALAVRAS) or not re.search(r"[aeiouáéíóúâêôãõà]", b):
        return t.upper()
    # hyphenated and apostrophed pieces each get their capital: "Sant'Ana", "Teresa-Cristina"
    return re.sub(r"(^|[-'’])(\w)", lambda m: m.group(1) + m.group(2).upper(), b)


def caixa(nome: str, sigla: str) -> str:
    if re.search(r"[a-zà-ú]", nome):
        return nome  # already written with lowercase letters: the institution's own casing
    corpo, _, sufixo = nome.partition(" - ")
    siglas = {s.lower() for s in re.split(r"[\s\-/]+", sigla) if s}
    out = " ".join(_palavra(t, i == 0, siglas) for i, t in enumerate(corpo.split()))
    return f"{out} - {sufixo.strip()}" if sufixo else out


def main(csv_path: str) -> None:
    linhas = list(csv.DictReader(io.open(csv_path, encoding="latin-1"), delimiter=";"))
    lista = []
    for r in linhas:
        nome = " ".join(r["NO_IES"].split())
        sigla = " ".join(r["SG_IES"].split())
        lista.append([caixa(nome, sigla), sigla, r["NO_MUNICIPIO_IES"].strip(), r["SG_UF_IES"].strip()])
    lista.sort(key=lambda x: (x[0].lower(), x[3], x[2]))
    destino = Path(__file__).resolve().parent.parent / "web" / "public" / "instituicoes.json"
    destino.write_text(json.dumps(lista, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"{len(lista)} instituições em {destino}")


if __name__ == "__main__":
    main(sys.argv[1])
