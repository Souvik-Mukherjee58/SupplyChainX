# Overnight 5: blockers

## B1. G3: supplier documents on Render need a persistent disk (carried over from overnight 4)

- **Status:** the code part is done (a missing file answers `404 DOCUMENT_FILE_MISSING`; `docker-compose.prod.yml` mounts `uploads_data`). The deployment part is blocked: `render.yaml` stores uploads in `/tmp/uploads`, which Render wipes on every deploy and restart, and a Render persistent disk is a paid add-on. The brief forbids buying or configuring one.
- **Evidence:** `render.yaml` sets `UPLOAD_DIR` to `/tmp/uploads`; overnight-4 blocker B1 (`docs/overnight-4/blockers.md`).
- **What the owner needs to do:** attach a persistent disk to the Render API service and set `UPLOAD_DIR` to its mount path (or move documents to object storage). The README's "Deploying: supplier documents need persistent storage" section says the same.
