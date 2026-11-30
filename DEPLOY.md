# Deployment Guide — Bolbahi

This guide moves Bolbahi from a local Docker run to a live production URL.
It covers the recommended platform, environment configuration, build commands,
and the CI/CD pipeline that is already wired up in this repo.

---

## 1. Recommended platform

**Render** is the recommended host for this prototype.

Why Render fits Bolbahi:
- **Docker native** — deploys the existing `Dockerfile` unchanged.
- **Persistent disk** — SQLite needs a volume that survives restarts; Render
  attaches one at `/data` (see `render.yaml`).
- **Free tier** + automatic HTTPS + a health check on `/health`.
- **Blueprint (IaC)** — `render.yaml` defines the whole service for one-click
  deploys and continuous deploys from `main`.

### Alternatives

| Platform | Fit | Notes |
|----------|-----|-------|
| **Railway** | Very good | Docker + volume; set `PORT` (image already honors `$PORT`). |
| **Fly.io** | Good | `fly launch --dockerfile Dockerfile`; attach a volume at `/data`. |
| **Google Cloud Run** | Good (stateless) | Needs a writable DB; mount a volume or switch `BOLBAHI_DB`. |
| **AWS App Runner / ECS** | Good | ECR image + persistent task volume. |
| **GitHub Pages** | Not suitable | Static only; Bolbahi needs the FastAPI backend. |

> The image is published to **GitHub Container Registry (GHCR)** automatically
> by CI (see §5), so any platform that can pull `ghcr.io/<owner>/bolbahi:latest`
> can run it.

---

## 2. Prerequisites

- A GitHub account with this repo pushed (CI/CD uses GitHub Actions).
- A Render account (free) — <https://render.com> (sign in with GitHub).
- *(Optional)* A Token Harbor key + model id to enable the AI assist.
- Docker (only if you build/run locally).

---

## 3. Environment configuration

All variables are **optional** — the app runs fully with none of them (the
rule-based parser is the default).

| Variable | Default | Purpose |
|----------|---------|---------|
| `BOLBAHI_DB` | `/data/bolbahi.db` | SQLite path (must be on the persistent disk). |
| `PORT` | `3000` | Listen port. Render/Railway/Fly set this automatically; the image honors it. |
| `TOKENHARBOR_API_KEY` | _(empty)_ | Bearer key for the AI assist. Never logged/returned. |
| `TOKENHARBOR_MODEL` | _(empty)_ | Model id (AI off if unset). |
| `TOKENHARBOR_BASE_URL` | `https://tokenharbor.ai/v1` | OpenAI-compatible gateway base URL. |
| `LLM_DAILY_CAP` | `200` | Global daily AI-call cap. |

Set secrets in your host's dashboard (e.g. Render → Service → Environment),
**never** in the repo. `.env` is git-ignored.

---

## 4. Deploy path A — Render Blueprint (recommended, one click)

1. Push the repo to GitHub (done — `main`).
2. In Render: **New + → Blueprint**, select `SAINADHPERURI/bolbahi`.
3. Render reads `render.yaml` and provisions:
   - a **Docker web service** (builds `./Dockerfile`),
   - a **1 GB persistent disk** mounted at `/data`,
   - health check on `/health`, auto-deploy on push to `main`.
4. (Optional) Add `TOKENHARBOR_API_KEY` and `TOKENHARBOR_MODEL` in the
   service's **Environment** tab to enable the AI assist.
5. Click **Apply**. The first build takes a few minutes; when the health check
   passes you get a live URL like `https://bolbahi.onrender.com`.

Continuous deploy is automatic: every push to `main` rebuilds and redeploys.

---

## 5. Deploy path B — CI/CD image (GHCR) to any platform

This repo ships two GitHub Actions workflows:

- **`.github/workflows/ci.yml`** — on every push/PR: installs deps, runs
  `pytest -q` (263 tests) and a JS syntax check.
- **`.github/workflows/docker-publish.yml`** — on push to `main`: builds the
  image, pushes it to **GHCR** as `ghcr.io/<owner>/bolbahi:latest` (and a
  `sha-<commit>` tag), then smoke-tests it (`/health`).

Trigger a build manually: GitHub → repo → **Actions → Build and Publish Image →
Run workflow**.

Then deploy the published image on your platform, e.g.:

```bash
# Any Docker host
docker pull ghcr.io/sainadhperuri/bolbahi:latest
docker run -d -p 3000:3000 \
  -e BOLBAHI_DB=/data/bolbahi.db \
  -v bolbahi_data:/data \
  ghcr.io/sainadhperuri/bolbahi:latest
```

On Railway/Fly/Cloud Run, point the service at the same image and attach a
volume at `/data` (or set `BOLBAHI_DB` to a writable path).

---

## 6. Deploy path C — local production run

```bash
# Build and run the production image locally
docker build -t bolbahi:prod .
docker run -d -p 3000:3000 -e BOLBAHI_DB=/data/bolbahi.db \
  -v bolbahi_data:/data --name bolbahi bolbahi:prod

# Verify
curl http://localhost:3000/health      # -> {"status":"ok"}
```

Or with Compose (dev-friendly):

```bash
docker compose up --build -d
```

---

## 7. Build commands (reference)

| Task | Command |
|------|---------|
| Build image | `docker build -t bolbahi:prod .` |
| Run image | `docker run -d -p 3000:3000 -v bolbahi_data:/data bolbahi:prod` |
| Compose up | `docker compose up --build -d` |
| Tests | `pytest -q` |
| Migrate/merge names | automatic on startup (`db.canonicalize_all()`) |

---

## 8. CI/CD pipeline summary

```
push/PR ──► ci.yml ─────────► pytest (263) + JS syntax check
push to main ──► docker-publish.yml ──► build ──► push GHCR (latest, sha)
                                            └─► smoke test /health
Render Blueprint ── watches main ──► rebuild ──► rolling deploy ──► live URL
```

Secrets used: only the auto-provided `GITHUB_TOKEN` (for GHCR). No cloud keys
are stored in the repo.

---

## 9. Data, backups, and scaling

- **Persistence:** the SQLite file lives on the mounted disk (`/data`). On
  Render this is the `bolbahi-data` disk; on other hosts attach any volume.
- **Backup:** download `/data/bolbahi.db` from the host, or add a scheduled job
  that copies it to object storage.
- **Scaling:** SQLite + a single volume is **single-instance**. For multiple
  instances, move to a managed Postgres and update `app/db.py`.

---

## 10. Troubleshooting

| Symptom | Fix |
|---------|-----|
| Health check fails | Ensure the app binds `$PORT` (image does: `${PORT:-3000}`); check `/health`. |
| Data resets on deploy | The disk isn't mounted at `/data` (or `BOLBAHI_DB` points elsewhere). |
| AI not working | Set both `TOKENHARBOR_API_KEY` and `TOKENHARBOR_MODEL`; check `/api/ai-status`. |
| Free-model timeouts | Expected on the free tier; calls > 20s fall back to rules. |
| GHCR pull denied | Make the package **public** (GitHub → Packages → Settings) or use a PAT with `read:packages`. |

---

Built for the hackathon. No external services required to run; the optional AI
is off by default.