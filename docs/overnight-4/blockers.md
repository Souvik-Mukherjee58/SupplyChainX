# Overnight 4: blockers

Items that could not be completed under the brief's rules, with the evidence.

## B1. J6/G3 on Render: supplier documents need a persistent disk

- **What is blocked:** `render.yaml` stores uploads in `/tmp/uploads`, which Render wipes on every deploy and restart. A persistent Render disk is a paid add-on, and the brief forbids deploying, creating accounts and calling paid services.
- **What was done instead:** a document whose file is missing now answers `404 DOCUMENT_FILE_MISSING` instead of 500 (`backend/tests/integration/audit2/g3-missing-document-file.test.js`), and `docker-compose.prod.yml` mounts a named `uploads_data` volume at `/app/uploads` for the API.
- **To finish:** attach a persistent disk to the Render API service and point `UPLOAD_DIR` at it, or move documents to object storage. With more than one API replica, a shared store is needed either way.
