# Deploying NurtureHer

Backend + PostgreSQL + Redis on **Render** (`render.yaml`), frontend on **Vercel** (`frontend/vercel.json`).
Local development is unaffected by anything here: production behaviour switches on only with
`ENVIRONMENT=production` or in `vite build`.

## 1. Backend on Render

1. Render → **New → Blueprint** → pick this repo. It creates `nurtureher-api` (Docker, `Dockerfile.prod`),
   `nurtureher-db` (PostgreSQL) and `nurtureher-redis` (Key Value).
2. Fill in the prompted values (table below). Secrets marked *generated* are created by Render.
3. On each start the container runs `alembic upgrade head`, then the production config audit (it refuses to
   start on placeholder secrets and prints WARNINGs for missing SMTP/FRONTEND_URL), then Gunicorn on `$PORT`.
4. Check `https://<api>.onrender.com/ready` returns `{"status":"ready"}` (database and Redis both up).

| Variable | Required | Value |
|---|---|---|
| `ENVIRONMENT` | yes | `production` (set by the Blueprint) |
| `DATABASE_URL` | yes | from `nurtureher-db` (Blueprint); `postgres://` is rewritten automatically |
| `SYNC_DATABASE_URL` | no | derived from `DATABASE_URL` when unset |
| `REDIS_URL` | **yes** | from `nurtureher-redis` (Blueprint). Holds refresh tokens, single-use reset tokens, rate limits |
| `CELERY_BROKER_URL`, `CELERY_RESULT_BACKEND` | only for SMS | from `nurtureher-redis` (Blueprint) |
| `JWT_SECRET_KEY`, `ENCRYPTION_KEY` | yes | *generated*. Changing them logs everyone out / breaks encrypted fields |
| `BACKEND_CORS_ORIGINS` | yes | your Vercel URL, e.g. `https://nurtureher.vercel.app` (comma-separate several) |
| `FRONTEND_URL` | yes | same Vercel URL; used in password-reset links |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM` | yes for password reset | Gmail: `smtp.gmail.com`, `587`, your address, a Google **App Password**. Brevo: `smtp-relay.brevo.com`, `587`, SMTP login, SMTP key. `SMTP_FROM` e.g. `NurtureHer <you@gmail.com>` |
| `GEMINI_API_KEY` | recommended | without it chat uses the local fallback and the crisis classifier is off (keywords only) |
| `SMS_PROVIDER` | yes | `none` (Blueprint default), or `twilio` / `fast2sms` with their credentials and a Celery worker |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER` / `FAST2SMS_API_KEY` | if SMS on | provider credentials |
| `FORWARDED_ALLOW_IPS` | yes | `*` on Render (only its proxy can reach the container) |
| `PORT`, `GUNICORN_WORKERS` | no | `8000`, `1` on the free plan (`2` on starter or larger) |
| `METRICS_TOKEN` | no | *generated*; `/metrics` returns 404 without `Authorization: Bearer <token>` |
| `ACCESS_TOKEN_EXPIRE_MINUTES` | no | `15` (the audit rejects more than 60) |
| `RATE_LIMIT_LOGIN`, `RATE_LIMIT_FORGOT_PASSWORD`, `RATE_LIMIT_RESET_PASSWORD` | no | defaults `10/minute;50/hour`, `5/minute;20/hour`, `10/minute;30/hour` |
| `RUN_SEED_ON_STARTUP` | no | `false`. Set `true` once to create demo accounts, then back to `false` |
| `NURTUREHER_DEMO_PASSWORD`, `NURTUREHER_ADMIN_PASSWORD` | only when seeding | both strong (12+ chars, upper, lower, digit, symbol) and different, or seeding fails |
| `SENTRY_DSN`, `GEMINI_MODEL`, `GOOGLE_MAPS_API_KEY`, `LOG_LEVEL` | no | optional |

In production `/docs`, `/redoc` and `/openapi.json` are not served, the reset token is never returned
(it is emailed), and demo SMS simulation is off.

## 2. Frontend on Vercel

1. Vercel → **Add New Project** → this repo → **Root Directory: `frontend`**. `vercel.json` sets the Vite build,
   the SPA rewrite and security headers.
2. Environment variable (Production): `VITE_API_BASE_URL=https://<api>.onrender.com/api/v1`.
   It is baked in at build time, so **redeploy after changing it**. `VITE_DEMO_*` is ignored in production builds.
3. Put the resulting URL into `BACKEND_CORS_ORIGINS` and `FRONTEND_URL` on Render.

The production build adds a Content-Security-Policy that only allows API calls to the `VITE_API_BASE_URL`
origin. HTTPS (Vercel's default) is required for the service worker, camera (Care Circle QR), microphone
and location.

The landing videos in `frontend/public/media/videos/` are Git LFS files, so turn on **Git LFS** in the Vercel
project settings. Hindi, Telugu and Malayalam are re-encoded to under 20 MB (720p H.264, faststart). English
(~197 MB, 30 min), Tamil (~167 MB) and Kannada (~99 MB) are too long to reach 20 MB without visible loss; if the
deploy rejects them, host those three elsewhere (e.g. object storage/CDN or a video host) and point the page
at those URLs.

## 3. Notes

- **Demo accounts:** `/demo` exists only in development builds. To create demo users in production, set
  `RUN_SEED_ON_STARTUP=true` with strong, different `NURTUREHER_DEMO_PASSWORD` and `NURTUREHER_ADMIN_PASSWORD`,
  deploy once, then set it back to `false`.
- **Admin login:** `https://<frontend>/internal/admin/login`.
- **Free plans:** the free web service sleeps when idle (first request takes ~1 min), free Key Value data is
  not persisted (users may need to sign in again after a restart), and free Postgres has a time limit. Use paid
  plans for anything beyond a demo.
- **SMS:** to send SMS, set `SMS_PROVIDER` and credentials, then add a Render *Background Worker* from the same
  image with start command `sh scripts/docker/start_worker.sh`.
- **Other hosts:** Railway works the same way (Dockerfile.prod, add Postgres + Redis plugins, same variables);
  Netlify uses `frontend/public/_redirects` for the SPA fallback.
