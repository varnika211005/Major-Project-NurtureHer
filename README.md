# NurtureHer

NurtureHer is a maternal and women's health platform for mothers, caregivers and doctors in India. It has a
FastAPI backend and a React/TypeScript progressive web app. It offers health tracking, PCOS and postpartum-depression
screening, consent-based sharing with caregivers and doctors, and a chat assistant in six languages (English,
Hindi, Kannada, Tamil, Telugu, Malayalam). Each chat message first passes a two-stage crisis gate. Answers are
grounded in WHO and Indian Ministry of Health guidance through a NumPy TF-IDF retriever and generated with Gemini.
Screening and chat outputs are decision support only. They are not clinically validated and are not a diagnosis.

## Architecture

```mermaid
flowchart LR
    UI["React PWA<br/>mother / caregiver / doctor / admin"] --> API["FastAPI /api/v1<br/>JWT, roles, consent checks"]
    API --> DB[("PostgreSQL<br/>SQLite fallback")]
    API --> PCOS["PCOS random forest<br/>+ exact SHAP"]
    API --> Chat
    subgraph Chat["Chat pipeline"]
        direction LR
        L["Language ID<br/>rules + Gemini fallback"] --> G["Crisis gate<br/>keywords + negation<br/>+ Gemini classifier"]
        G -->|"crisis"| E["Safety template<br/>+ escalation to care team"]
        G -->|"safe"| R["TF-IDF retrieval<br/>WHO / MoHFW corpus"] --> LLM["Gemini answer<br/>in user's language"]
    end
    API --> W["Celery + Redis<br/>reminders, alerts"]
```

## Results

Every number below is recomputed by `python -m eval.run_all` and checked against the paper in
[`eval/results/SUMMARY.md`](eval/results/SUMMARY.md).

| Experiment | Result | Script | Output |
|---|---|---|---|
| Crisis gate (149 held-out messages, 6 languages) | Recall 0.99, precision 0.94 (keyword gate alone: 0.48 / 0.77) | [`eval/safety/run.py`](eval/safety/run.py) | [results](eval/results/safety/README.md) |
| Language identification (278 messages) | 96.4% accuracy vs 74.5% for langdetect | [`eval/langid/run.py`](eval/langid/run.py) | [results](eval/results/langid/README.md) |
| Retrieval (73 judged questions) | TF-IDF + synonyms on par with BM25 + synonyms (recall@4 0.73 vs 0.77, MRR@10 0.85 vs 0.81, nDCG@4 0.69 vs 0.71; paired permutation p = 0.16–0.48); median 3–4 ms per query on a laptop CPU (2.96 ms in the paper's run, 3.69 ms in the committed run) | [`eval/retrieval/run.py`](eval/retrieval/run.py), [`eval/latency/run.py`](eval/latency/run.py) | [results](eval/results/retrieval/README.md) |
| Answer grounding (supported claims per answer) | 0.247 without retrieval → 0.576 with retrieval | [`eval/grounding/run.py`](eval/grounding/run.py) | [results](eval/results/grounding/README.md) |
| PCOS model, random forest | 97.5% accuracy with record-level CV vs 83.1% with patient-grouped CV (ROC-AUC 0.872); record-level CV leaks patients across folds | [`eval/pcos/run.py`](eval/pcos/run.py) | [results](eval/results/pcos/README.md) |

Limits: the safety and language test sets were written by the authors and have not yet been reviewed by
native speakers or a clinician. Retrieval relevance and claim support were graded by Gemini, and the
human audits have not been run yet. Details are in [`eval/README.md`](eval/README.md).

## Reproduce in 3 commands

```bash
git clone https://github.com/varnika211005/Major-Project-NurtureHer.git && cd Major-Project-NurtureHer
pip install -r eval/requirements-eval.txt          # Python 3.12; a virtual environment is recommended
python -m eval.run_all                             # ~5 min on a laptop CPU; no API key needed
```

This downloads the PCOS dataset (checksum-verified) and reruns the safety, language-ID, retrieval, PCOS and
latency experiments. Gemini responses are replayed from [`eval/cache/gemini.jsonl`](eval/cache/gemini.jsonl).
Grounding is re-run only if `GEMINI_API_KEY` is set; otherwise its saved outputs are reported.

## Setup

Requirements: Python 3.11 or 3.12, Node.js 20.19+ or 22.12+, and PostgreSQL 16 + Redis 7 (or Docker).

```powershell
# Backend
docker compose -f docker-compose.yml up -d db redis
Copy-Item .env.example .env            # change the @db and redis hosts to localhost; GEMINI_API_KEY is optional
python -m venv .venv; .\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
alembic upgrade head
# Demo users are created on first startup when .env has ENVIRONMENT=development (never in production).
# Optional: choose their password before the first start (default: DEV_FALLBACK_PASSWORD in scripts/seed.py)
$env:NURTUREHER_DEMO_PASSWORD = "<choose-a-local-password>"
python -m uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload   # API docs at /docs

# Frontend
cd frontend; npm install; npm run dev                                   # http://localhost:5173
```

Without `GEMINI_API_KEY`, chat uses a local fallback reply and the crisis gate uses keywords only.

**Production needs Redis.** Locally the app runs without it, but with `ENVIRONMENT=production` Redis is required:
refresh tokens, single-use password-reset tokens and shared rate limits live there, and `/ready` reports 503 without it.
Celery is only needed for SMS; set `SMS_PROVIDER=none` to run without Twilio/Fast2SMS (in-app live alerts still work).
Deployment (Render + Vercel) and every production variable: [`DEPLOY.md`](DEPLOY.md).
`docker compose up --build` also loads `docker-compose.override.yml`, which runs in production mode. See
[`docs/DEVELOPMENT_RUNBOOK.md`](docs/DEVELOPMENT_RUNBOOK.md) and [`docs/AUTH_AND_RBAC.md`](docs/AUTH_AND_RBAC.md).

## Tests

| Suite | Command | Count |
|---|---|---|
| Backend (pytest, 80% coverage gate) | `python -m pytest -q` | 263 passed, 1 skipped; 87% coverage |
| Frontend (Vitest) | `cd frontend; npm run test` | 170 passed (26 files) |

## Paper

A paper describing this system and its evaluation is under review at *Engineering Applications of Artificial
Intelligence* (Elsevier). The [`eval/`](eval/README.md) folder contains its experiments.

## License

Code: [MIT](LICENSE). The PCOS dataset is not included; see [`eval/README.md`](eval/README.md#pcos-dataset-licence)
for its source and licence. The medical guidance PDFs in `data/medical_corpus/` remain under their publishers' terms.
