# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

NurtureHer: maternal/women's health platform. FastAPI + async SQLAlchemy 2.0 backend (`app/`), React 18 + TypeScript + Vite + Tailwind SPA/PWA (`frontend/`). Screening and chatbot outputs are decision-support only — never describe them as clinically validated, diagnostic, or production-certified.

## Commands

Backend (Python 3.11, run from repo root):

```powershell
python -m uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload   # dev server; /docs, /health
alembic upgrade head                                                    # uses SYNC_DATABASE_URL, no SQLite fallback
python scripts/seed.py                                                  # demo users; needs NURTUREHER_DEMO_PASSWORD
ruff check .                                                            # line-length 140
python -m pytest -q                                                     # full suite, enforces 80% coverage gate
python -m pytest tests/test_auth_portals.py --no-cov -p no:cacheprovider -q   # focused run
python -m pytest tests/test_triage.py::test_name --no-cov -q            # single test
python scripts/ops/generate_openapi.py                                  # regenerate docs/openapi.json
python -m eval.run_all                                                  # paper evaluation (eval/README.md); Gemini replayed from eval/cache
```

`pyproject.toml` adds `--cov ... --cov-fail-under=80` to every pytest run, so **always pass `--no-cov` when running a subset** or it fails on coverage. Tests use an in-memory SQLite `db_session` fixture (`tests/conftest.py`); `asyncio_mode = "auto"`. CI (`.github/workflows/ci.yml`) runs `ruff check .`, `pytest -q` against Postgres 16 + Redis 7, then `generate_openapi.py` — when API routes/schemas change, regenerate and commit `docs/openapi.json`.

Frontend (Node 20.19+/22.12+, from `frontend/`):

```powershell
npm run dev          # http://localhost:5173, API defaults to http://localhost:8000/api/v1 (VITE_API_BASE_URL)
npm run test         # vitest run; single file: npx vitest run src/pages/HerReach.test.tsx
npx tsc -b
npm run lint         # --max-warnings 0
npm run build
```

Docker: `docker compose up --build` also loads `docker-compose.override.yml`, which runs with `ENVIRONMENT=production`. For dev use `docker compose -f docker-compose.yml up --build` (or just `... up -d db redis` and point `.env` hosts at `localhost`).

## Architecture

**Backend layering:** `app/api/routes/*` (FastAPI routers, aggregated in `app/api/router.py`, mounted at `settings.api_v1_prefix` = `/api/v1`) → `app/services/*` (business logic) → `app/repositories/*` + `app/models/*` (SQLAlchemy ORM). Pydantic schemas live in `app/schemas/`. Auth/role dependencies are in `app/api/deps.py` and `app/core/security.py`. The top-level `app/api/*.py` files (e.g. `app/api/auth.py`) are thin re-export shims kept because `tests/test_structure.py` imports them — edit the `routes/` versions.

- `app/main.py` builds the app and middleware stack (rate limiting, logging, request tracking, auth context, audit logging, input sanitization). `app/production_main.py` wraps it with gzip, response cache, security headers, `/ready`.
- `app/core/database.py`: if the DB host is Docker's `db` and unreachable, runtime falls back to `sqlite+aiosqlite:///./nurtureher.db`; `ensure_sqlite_schema` hand-patches missing columns on SQLite. New columns need both an Alembic migration (`database/alembic/versions/`, sequential `00NN_*.py`) and, if they must work on the SQLite fallback, an entry in `ensure_sqlite_schema`.
- Celery worker/beat in `app/workers/` (Redis broker). Notifications/SMS via `app/services/notification*.py`, `sms_provider.py` (fail-closed in production).
- ML: `app/ml/` — PCOS random-forest (`artifacts/pcos_random_forest.pkl`), PPD/EPDS scoring, sentiment.

**Roles & authorization:** roles are `mother`, `caregiver`, `doctor`, `admin` (ASHA role was removed — `tests/test_asha_removal.py`). Login is portal-aware (portal must match role); doctor/admin self-registration is disabled; doctors need `is_verified=true`; admin logs in at `/internal/admin/login`. Doctor/caregiver access to a mother's data is gated on an approved `CareCircleAccess` (with per-field share flags like `share_nutrition`, `share_chat_history`, default off) or an active `DoctorPatient` link; admin bypasses doctor-object consent checks. See `docs/AUTH_AND_RBAC.md`.

**Chat pipeline** (`app/services/ai_chat_engine.py`, entered via `ChatService` in `app/services/health.py`): one engine serves all three roles with `ChatSession`-isolated conversations and per-message language detection (en, kn, hi, ta, te, ml). Order: two-stage urgent/crisis detection (keyword gate in `safety.py`, then `safety_classifier.py`) and `triage.py` → escalation (`escalation.py`, creates `HighRiskCase`) → role-scoped context (consent-gated patient data) → retrieval from `knowledge_retriever.py` (pure-NumPy TF-IDF over `data/knowledge_corpus/chunks.json`, built by `scripts/ops/build_knowledge_corpus.py` from PDFs in `data/medical_corpus/`) → `gemini_service.py` generation (local fallback when `GEMINI_API_KEY` unset) → `translation_service.py`. A non-negated keyword match (on the message or its English translation) always alerts, without calling the LLM. Negated keyword matches and unmatched messages go to the Gemini classifier (`safety_classifier.py`), which can escalate them to `self_harm`/`urgent_medical` or clear them; any classifier failure (error, unparseable or unsure reply) fails safe to urgent. With no API key the classifier is off, the keyword result stands, and the app logs a warning. Caregiver and doctor have separate chat models/routes (`caregiver_chat`, `doctor_chat`).

**Frontend:** routes in `frontend/src/App.tsx` (public: landing, `/login`, `/register`, `/demo`, `/library`; authed role-specific pages under `AppShell`). All API calls go through `frontend/src/lib/api.ts` (Bearer token). Auth/language/theme via React contexts in `src/context/`. i18n: `src/i18n/translations/{en,hi,kn,ml,ta,te}.ts` all conform to `TranslationSchema` in `src/i18n/types.ts` — adding a string means adding it to the type and all six languages or `tsc` fails. All other visible text is written in place as `tr("English text {0}", value)` (`msg("…")` for constants translated later with `tr()`), with the English text as the key in `src/i18n/ui/{hi,kn,ml,ta,te}.ts`; server text goes in `src/i18n/serverPhrases.ts`. `phrases.test.ts` fails if a phrase lacks a translation. Never pass translated text to state or the API, only to what is displayed. Service worker in `public/sw.js` caches the app shell only (no offline clinical/API data).

## Documentation caveats

`docs/` (start with `docs/SESSION_START_HERE.md`, `docs/PROJECT_MEMORY.md`) is useful orientation but was written 2026-10-21 against an older branch and is partly stale: it references `app/rag_v2`/`corpus_evidence.py` and a MiniLM index (now replaced by the NumPy TF-IDF retriever), Alembic head `0005` (now `0015_pcos_top_factors`), and says password reset is absent (it has since been added). Treat source code as authoritative.

Never print or commit `.env` values, demo passwords, API keys, or patient/chat content.
