# SupplyChainX Operations Runbook

## 1. Starting & Stopping the Stack

### Start (Docker Compose)

```bash
cp .env.example .env
docker compose up -d --build --wait
```

Verify all services (`mongo`, `redis`, `ml`, `api`, `worker`, `web`):

```bash
docker compose ps
curl -fsS http://localhost:5173/health
curl -fsS http://localhost:5173/ready
```

### Graceful Stop

```bash
docker compose down
```

Use `docker compose down -v` only in ephemeral CI/dev environments to wipe Mongo/Redis volumes.

## 2. Failed Background Jobs & Dead-Letter Queue (DLQ) Replay

BullMQ retries transient worker failures 3 times with exponential backoff (`2000ms` base). Jobs exhausting all attempts are moved to `supplychainx-dlq` and recorded in MongoDB `DeadLetterRecord` (`status: PENDING`).

1. **Inspect pending failures**:
   - UI: Navigate to **DLQ Admin** (`/dlq`) as `owner` or `supply_chain_manager`.
   - API: `GET /api/v1/dlq?status=PENDING` (scoped automatically to the caller's `orgId`).
2. **Resolve root cause** (e.g., verify ML service health `curl -fsS http://localhost:8000/health` or check `worker` logs: `docker compose logs -f worker`).
3. **Trigger safe idempotent replay**:
   - UI: Click **Replay Job** on the record.
   - API: `POST /api/v1/dlq/<recordId>/replay`
   - Replay clears any stale failure lock, re-executes idempotently inside a MongoDB transaction (`ProcessedJob`), writes an audit entry (`dlq.replay`), and marks the record `REPLAYED`.

## 3. Handling ML Drift Alerts (PSI Check)

`ml-service/scripts/check_drift.py` computes Population Stability Index (PSI) per numeric feature comparing new serving/window distributions against the active model's training reference bins:

- **PSI < 0.10**: Stable distribution (no action).
- **0.10 <= PSI < 0.25**: Moderate shift; schedule dataset review.
- **PSI >= 0.25**: Significant drift alert; investigate upstream data quality before retraining:

```bash
ml-service/.venv/Scripts/python ml-service/scripts/check_drift.py --model demand_forecast
```

When retraining on validated updated data, always run compare-and-swap gated retraining (never auto-promotes a worse candidate):

```bash
ml-service/.venv/Scripts/python ml-service/scripts/retrain_and_compare.py --model delivery_delay
```

## 4. Rolling Back an ML Model

If an active model shows degraded field accuracy or unexpected outputs:

1. Check `ml-service/registry/<model_name>/active.json` (`active_version`, `previous_version`, `cas_seq`).
2. Execute atomic compare-and-swap rollback:

```python
from app.registry import ModelRegistry
reg = ModelRegistry("./registry")
reg.rollback("delivery_delay", expected_cas_seq=<current_cas_seq>)
```

3. Restart `ml-service` (`docker compose restart ml`) so workers immediately load the verified SHA-256 previous version. Startup automatically aborts if any artifact checksum fails verification.

