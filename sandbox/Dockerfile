FROM python:3.11-slim-bookworm

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates \
    && rm -rf /var/lib/apt/lists/*

# 非特权沙箱用户（uid=10001），无登录 shell
RUN groupadd -g 10001 sandbox \
    && useradd -u 10001 -g 10001 -m -d /run/claude -s /usr/sbin/nologin sandbox

WORKDIR /app

COPY sandbox/requirements.txt /app/requirements.txt
RUN pip install --no-cache-dir -r /app/requirements.txt

# 仅复制纯只读独立检索引擎与沙箱服务端（严禁引入主库/业务代码）
COPY backend/app/services/sag2/sag2_retriever.py /app/sag2_retriever.py
COPY sandbox/sandbox_server.py /app/sandbox_server.py

RUN mkdir -p /run/claude /workspace/corpus \
    && chown -R sandbox:sandbox /app /run/claude

ENV PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    HOME=/run/claude \
    CLAUDE_CONFIG_DIR=/run/claude \
    XDG_CONFIG_HOME=/run/claude \
    XDG_CACHE_HOME=/tmp/cache \
    TMPDIR=/tmp \
    SAG2_DATA_DIR=/workspace/corpus \
    ANTHROPIC_BASE_URL=http://magpie:3425 \
    SANDBOX_CLAUDE_MODEL=group/blog-main \
    SANDBOX_PORT=7865

USER sandbox
EXPOSE 7865

HEALTHCHECK --interval=60s --timeout=5s --start-period=15s --retries=3 \
    CMD python3 -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:7865/health', timeout=3).read()" || exit 1

CMD ["uvicorn", "sandbox_server:app", "--host", "0.0.0.0", "--port", "7865", "--workers", "1"]
