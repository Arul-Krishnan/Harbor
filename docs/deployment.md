# Production deployment

Harbor stays local-first. The API does not call a cloud language model. Compose publishes the API on `127.0.0.1:8765` only. `HARBOR_ALLOW_REMOTE=1` is set inside the container so the process can bind the container interface; the published port is still loopback on the host.

## Run

From the repository root:

```bash
docker compose -f docker/docker-compose.yml up --build
```

The data directory is the `harbor-data` volume. The desktop app reaches this API with `HARBOR_BACKEND_URL=http://127.0.0.1:8765`.

Do not put a provider key in the environment. Set `HARBOR_PROVIDER` to `ollama` or `llama.cpp` only when that engine is reachable on a loopback address the container can route to. The default provider is `none`, which refuses generation.

## What this image is not

It does not download model weights. It does not start Ollama. It does not replace the Electron app. Windows and Linux desktop packages are still the AppImage and the portable zip.
