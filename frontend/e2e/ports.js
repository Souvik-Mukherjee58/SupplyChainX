// Purpose: Where the end-to-end stack listens, from environment variables, so e2e can run next to a Compose stack without reusing (and writing into) its services.
// Defaults match CI. To run beside Compose: E2E_API_PORT=4100 E2E_WEB_PORT=5273 E2E_ML_PORT=8100.

const port = (/** @type {string} */ name, /** @type {number} */ fallback) =>
  Number(process.env[name] || fallback);

export const E2E_PORTS = {
  api: port('E2E_API_PORT', 4000),
  web: port('E2E_WEB_PORT', 5173),
  ml: port('E2E_ML_PORT', 8000),
};
export const E2E_API_ORIGIN = `http://localhost:${E2E_PORTS.api}`;
export const E2E_WEB_ORIGIN = `http://localhost:${E2E_PORTS.web}`;
export const E2E_ML_ORIGIN = `http://127.0.0.1:${E2E_PORTS.ml}`;
