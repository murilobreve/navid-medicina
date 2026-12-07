# Navid no Fly.io: as telas montadas com Node, o servidor em Python, os dados em /data (o disco do Fly).

# 1. as telas
FROM node:22-slim AS telas
WORKDIR /web
COPY web/package.json web/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY web/ ./
RUN npm run build

# 2. o servidor
FROM python:3.12-slim
RUN pip install --no-cache-dir "uv>=0.11,<0.12"
WORKDIR /app
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy PYTHONUNBUFFERED=1
COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project
COPY app/ ./app/
# a clínica de exemplo da Medicina do Trabalho, para o servidor de teste (fly.medicina-teste.toml); no Navid de verdade
# ela se recusa a rodar
COPY ferramentas/exemplo_medicina_trabalho.py ./ferramentas/
COPY --from=telas /web/dist ./web/dist
ENV DIVA_DB=/data/diva.db DIVA_TZ=America/Sao_Paulo
EXPOSE 8080
CMD ["/app/.venv/bin/uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8080", "--proxy-headers", "--forwarded-allow-ips", "*"]
