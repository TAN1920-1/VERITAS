FROM python:3.11-slim

WORKDIR /app

COPY apps/api/requirements.txt /app/requirements.txt
RUN pip install --no-cache-dir -r /app/requirements.txt

COPY apps/api /app
COPY packages/prompts /app/packages/prompts
COPY eval /app/eval

EXPOSE 8000

# Render (and most PaaS) assign the listening port through $PORT and expect the
# service to bind it. Locally neither docker compose nor a plain `docker run`
# sets PORT, so the fallback keeps the original 8000.
CMD ["sh", "-c", "uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000}"]
