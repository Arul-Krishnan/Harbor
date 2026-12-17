FROM python:3.12-slim

WORKDIR /srv/harbor
COPY apps/backend /srv/harbor
RUN pip install --no-cache-dir .

EXPOSE 8765
ENV HARBOR_HOST=0.0.0.0
ENV HARBOR_ALLOW_REMOTE=1
CMD ["python", "-m", "harbor_backend"]
