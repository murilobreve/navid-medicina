# Navid Medicina do Trabalho

Sistema para **clínicas de medicina do trabalho**: exames ocupacionais e complementares, ASO, audiometria (NR-7, Anexo II), avaliação psicossocial, PGR, PCMSO, eSocial, faturamento por empresa e o portal do RH da empresa cliente, com a Íris (secretária com IA).

- **Como testar, o que tem e as regras aplicadas:** [MEDICINA-DO-TRABALHO.md](MEDICINA-DO-TRABALHO.md).
- **A base comum com o Navid de psicologia** (login, equipe, financeiro, impostos, site, IA): [NAVID-BASE.md](NAVID-BASE.md), o guia do Navid como era quando este repositório se separou de `murilobreve/navid`. Onde ele fala de publicar em `navid.com.br`, de `publicar.bat` ou de `fly.toml`, vale para o outro repositório, não para este.

## Rodar no seu computador

```bash
./rodar-local.sh
```

No Windows, dois cliques em `rodar-local.bat`. Abre em http://localhost:8000. Para ver tudo preenchido, com o Navid parado:

```bash
uv run python ferramentas/exemplo_medicina_trabalho.py
```

Depois entre em http://localhost:8000/entrar com `helena@ocupar.exemplo.com.br` e a senha `navid-demo-1`.

## Arquivos de dois cliques (Windows)

| Arquivo | Para que serve |
|---|---|
| `rodar-local.bat` | Roda no seu computador, em http://localhost:8000 |
| `rodar-na-internet.bat` | Roda no seu PC e abre um endereço `https` público e gratuito pelo Cloudflare |
| `publicar-teste-medicina.bat` | Cria (na primeira vez) e publica o servidor de teste no Fly, o app `navid-medicina-teste` |
| `Navid-medicina-fly.bat` | Funciona sozinho em qualquer PC: baixa este repositório e roda o `publicar-teste-medicina.bat` |
| `publicar-medicina.bat` | Cria (na primeira vez) e publica um servidor no Fly para uma clínica usar, em `NOME.fly.dev`, sem domínio |
| `Navid-medicina-servidor.bat` | Funciona sozinho em qualquer PC: baixa este repositório e roda o `publicar-medicina.bat`. Também cria a chave para outra pessoa publicar |
| `Navid-medicina-atualizar.bat` | Para quem recebeu a chave de publicação: publica a versão nova num servidor que outra pessoa criou, sem conta no Fly |

No Mac ou Linux: `./rodar-local.sh`, `./publicar-teste-medicina.sh` e `./publicar-medicina.sh`. Para mandar a alguém testar sem GitHub: `uv run python ferramentas/pacote_teste.py`.

## Desenvolvimento

```bash
uv run pytest -q
```

```bash
npm --prefix web run build
```
