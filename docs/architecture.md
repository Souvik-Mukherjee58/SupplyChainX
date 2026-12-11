# SupplyChainX AI — Architecture Overview

## System Architecture

```mermaid
flowchart LR
  Web["Web UI (React + Vite + Tailwind)\nIn-memory JWT + Refresh Cookie"] -->|"REST JSON /api/v1/*\n{success,data,error,meta}"| API["Backend API (Node.js + Express ESM)\nModular Monolith + RBAC + Zod"]
  API -->|"Mongoose Transactions\norgId-scoped queries"| Mongo[("MongoDB Replica Set (rs0)")]
  API -->|"POST /forecast\nX-Internal-Token"| ML["ML Service (FastAPI)\npandas + scikit-learn + xgboost"]
  ML -->|"SHA-256 verify + CAS"| Registry[("Model Registry\nversioned artifacts + active.json")]
  API -.->|"Phase 2: BullMQ + Rate Limits"| Redis[("Redis")]
```

## Key Architectural Decisions

1. **Modular Monolith Backend**: Domain boundaries (`auth`, `rbac`, `audit`, `warehouses`, `suppliers`, `products`, `inventory`, `procurement`, `dashboard`, `forecast`) live inside one Express process under `backend/src/modules/<name>/{routes,controller,service,repository,model,schema}.js`, keeping ACID MongoDB transactions across inventory, procurement, and audit logs simple and fast.
2. **Strict Multi-Tenancy**: Every tenant document has a required indexed `orgId`. `orgId` is extracted solely from the verified JWT payload (`req.user.orgId`) and enforced in every repository filter. Cross-tenant resource access returns `404`.
3. **Integer Money & Quantities**: Monetary values are stored and calculated exclusively in integer minor units (paise) using `BigInt` proportional math for weighted average cost valuation.
4. **Classic ML Production Registry**: Intelligence uses deterministic tabular ML (`seasonal_naive`, `random_forest`, `xgboost`) validated via expanding walk-forward splits with zero generative AI. Artifacts are SHA-256 verified before load, swapped via compare-and-swap, and the ML service refuses startup on missing or tampered artifacts.
