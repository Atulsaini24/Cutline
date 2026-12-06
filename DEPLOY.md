# Deploying Cutline

Cutline is one Docker image. It runs the API, the job workers (ffmpeg) and the built web app. It needs a disk for uploads and exports.

## Option A: Render (simplest)

The repository has a blueprint, `render.yaml`.

1. Make an account at render.com and connect your GitHub.
2. In the dashboard, choose **New → Blueprint** and pick this repository. Render reads `render.yaml` and creates:
   - one **Starter** web service, built from the `Dockerfile`;
   - a **20 GB disk** at `/data`;
   - a random `JWT_SECRET` and `METRICS_TOKEN`.

   The disk needs a paid instance, about $7 a month plus the disk. Free instances have no disk, so uploads would be lost on every restart.
3. Fill in the values marked *sync: false*:
   - `GEMINI_API_KEY`: free at https://aistudio.google.com/apikey. It powers the AI, frame understanding and dubbing.
   - `GROQ_API_KEY` and `OPENROUTER_API_KEY` (optional, free): backups the AI switches to when Gemini hits its limit. Groq also gives fast transcription.
   - `DATABASE_URL` (optional): a free Neon Postgres URL. Leave it empty to use SQLite on the disk.
   - `PUBLIC_URL` and `CORS_ORIGIN`: the address Render gives you, for example `https://cutline.onrender.com`.
4. Deploy. When `/api/health` answers, Render marks the service live.

## Option B: any machine with Docker

```
docker build -t cutline .
docker run -d -p 8787:8787 -v cutline-data:/data --env-file backend/.env --restart unless-stopped cutline
```

Put it behind HTTPS (Caddy or nginx), and set `PUBLIC_URL`, `CORS_ORIGIN` and a long random `JWT_SECRET`.

### More workers for more speed

Exports and indexing are bounded by CPU. To add workers, run more containers against the **same** database and storage. Each extra worker runs only the job queue:

```
docker run -d -v cutline-data:/data --env-file backend/.env cutline node_modules/.bin/tsx src/worker.ts
```

Workers on other machines need Postgres (`DATABASE_URL`) and shared storage. The Status page (`/#/status`) lists every worker and how CPU is shared.

## Watching it

- **Health:** `GET /api/health` returns 200 when the server is up and shows which AI providers are set.
- **Metrics:** `GET /api/metrics` uses the Prometheus text format. Send `Authorization: Bearer <METRICS_TOKEN>`. Without a token set, it answers only requests from the same machine. It reports:
  - requests and errors by route, and the 95th-percentile response time;
  - jobs waiting, running and failed;
  - live workers, memory, and threads per ffmpeg.

  Point any Prometheus-compatible service at it, such as Grafana Cloud's free tier.
- **Logs:** requests slower than 2 s are logged as `[slow]`. When an AI provider hits its limit, the log shows `[llm] … is resting`.

## Checking it under load

```
cd backend
USERS=20 SECONDS=30 API=https://your-address/api npx tsx src/dev/load.ts
```

The load test simulates many people editing at once: committing edits, opening projects and listing projects. It reports requests a second, p50/p95/p99 response times and errors, then deletes its test accounts. It doesn't upload video or call the AI, because those are limited by ffmpeg and the AI providers' quotas, not by the server.

## Limits to know

- **Free AI tiers.** These are rate limited. Cutline rests a provider that says "slow down" and moves to the next one, including a second Gemini model on the same key. It also reuses an identical answer from the last few minutes. With only one key, heavy use will still see "free again in N minutes". A paid key, or more free keys, removes that.
- **Dubbing speed.** Dubbing is paced to `TTS_RPM` speech requests a minute (default 8). A long dub on the free tier takes minutes, and lines already spoken are kept.
- **Transcription.** Local Whisper runs on the server's CPU, which is slow on small instances. A free `GROQ_API_KEY` is much faster.
