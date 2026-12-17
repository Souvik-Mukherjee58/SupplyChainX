FROM python:3.12-slim

RUN groupadd -r appuser && useradd -r -g appuser appuser

WORKDIR /app

COPY ml-service/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

# Build context is the repo root; shared/ lands at /shared, parents[2] of app/shared_catalog.py.
COPY shared /shared
COPY ml-service/app ./app
COPY ml-service/registry ./registry
COPY ml-service/docs ./docs

RUN chown -R appuser:appuser /app

USER appuser

EXPOSE 8000
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=3 \
  CMD python -c "import urllib.request,sys; r=urllib.request.urlopen('http://127.0.0.1:8000/health',timeout=3); sys.exit(0 if r.status==200 else 1)"

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--workers", "2"]
