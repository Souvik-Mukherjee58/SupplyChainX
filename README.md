# SupplyChainX AI

Production-grade multi-tenant Supply Chain Management & Classic ML Intelligence platform built as a modular monolith (Express + MongoDB + Redis/BullMQ + React/Vite) with a dedicated FastAPI ML service (`pandas`, `numpy`, `scikit-learn`, `xgboost`).

> **Zero Generative AI**: All intelligence is classic ML and statistical modeling with measured validation metrics, SHA-256 verified model registry artifacts, walk-forward/time-based leakage protection, and PSI drift monitoring.

## Stack

- **Frontend**: React 19, Vite, Tailwind CSS, React Router, TanStack Query, React Hook Form + Zod, Recharts (JavaScript only)
- **Backend**: Node.js 22 (ESM), Express, MongoDB + Mongoose (Replica Set transactions), Redis, BullMQ, JWT (access in memory + rotating httpOnly refresh cookie), Socket.IO
- **ML Service**: Python FastAPI, pandas, numpy, scikit-learn, xgboost
- **Infrastructure**: Docker Compose, GitHub Actions

## 5-Minute Local Run

### Option A: Docker Compose (Recommended)

```bash
cp .env.example .env
docker compose up --build
```

Services:

- Web UI: `http://localhost:5173`
- Backend API: `http://localhost:4000` (`/health`, `/ready`)
- ML Service: `http://localhost:8000` (`/health`, `/forecast`)

### Option B: Local Development

1. **Prerequisites**: Node.js 22+, Python 3.12+, MongoDB 7+ (configured as replica set `rs0`), Redis 7+.
2. **Environment**:
   ```bash
   cp .env.example .env
   ```
3. **Install dependencies**:
   ```bash
   npm install
   npm --prefix backend install
   npm --prefix frontend install
   python -m venv ml-service/.venv
   ml-service/.venv/Scripts/pip install -r ml-service/requirements.txt
   ```
4. **Download dataset & train demand forecast model (UCI Online Retail II, CC BY 4.0)**:
   ```bash
   ml-service/.venv/Scripts/python ml-service/scripts/download_online_retail_ii.py
   ml-service/.venv/Scripts/python ml-service/scripts/train_forecast.py
   ```
5. **Run services**:
   ```bash
   # Terminal 1 - ML Service
   uvicorn app.main:app --app-dir ml-service --port 8000

   # Terminal 2 - Backend API
   npm --prefix backend run dev

   # Terminal 3 - Frontend
   npm --prefix frontend run dev
   ```

## Scripts

- `npm run lint` — ESLint across backend and frontend (`--max-warnings=0`)
- `npm run format:check` — Prettier formatting check
- `npm --prefix backend test` — Backend unit & integration tests (Vitest + Supertest + `mongodb-memory-server`)
- `npm --prefix backend run test:coverage` — Backend test coverage report
- `npm --prefix frontend test` — Frontend unit/component tests (Vitest + Testing Library + MSW)
- `npm --prefix frontend run test:e2e` — Playwright end-to-end tests
- `ml-service/.venv/Scripts/pytest ml-service/tests` — ML service tests

## Architecture & Decisions

- [Architecture Overview](docs/architecture.md)
- [ADR-001: Modular Monolith](docs/adr/001-modular-monolith.md)
- [ADR-002: Multi-Tenancy & Org Scoping](docs/adr/002-multi-tenancy.md)
- [ADR-003: Integer Money (Paise) & Quantities](docs/adr/003-money-and-quantities.md)
- [ADR-004: SHA-256 Verified Model Registry](docs/adr/004-model-registry.md)
