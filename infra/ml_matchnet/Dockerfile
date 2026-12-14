# Build with the unmodified Modal export as a separate BuildKit context.
# docker buildx build --build-context frozen=/path/to/bundle -f infra/ml_matchnet/Dockerfile .
FROM python:3.12-slim@sha256:5b5fe805d367f8f5a359ded6ab2652b7f9a206453ee6ee789c0045ba6ec15016

ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 \
    VEGA_MATCHNET_BUNDLE_ROOT=/opt/matchnet/bundle TMPDIR=/work
WORKDIR /app
COPY infra/ml_matchnet/requirements.txt .
# Pin LightGBM's transitive dependency while keeping the release's three
# numerical pins byte-for-byte identical to the exported requirements.txt.
RUN apt-get update && apt-get install -y --no-install-recommends libgomp1 \
    && rm -rf /var/lib/apt/lists/* \
    && python -m pip install --no-cache-dir --only-binary=:all: -r requirements.txt narwhals==2.31.0 \
    && useradd --uid 10001 --no-create-home --shell /usr/sbin/nologin matchnet \
    && install -d -o 10001 -g 10001 -m 0700 /work
COPY infra/ml_matchnet/entrypoint.py backend/vega/ml_matchnet_wire.py ./
COPY --from=frozen --chown=0:0 / /opt/matchnet/bundle/
# ECS populates the task-local volume with this directory's owner and mode.
VOLUME ["/work"]
USER 10001
ENTRYPOINT ["python", "-I", "-B", "/app/entrypoint.py"]
CMD ["verify"]
