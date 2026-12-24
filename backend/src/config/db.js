// Purpose: Mongo connection lifecycle and readiness probe, kept separate so health checks never import models.
// @ts-check
import mongoose from 'mongoose';

/**
 * How long an operation waits for a usable server (a primary, for writes) before failing (H6).
 * The driver's default is 30 s; during an election a request would hang that long. At 5 s it
 * fails as a retryable 503 well inside a client's timeout, and an election normally ends sooner.
 */
export const MONGO_SERVER_SELECTION_TIMEOUT_MS = 5000;

/**
 * @param {string} uri
 * @returns {Promise<import('mongoose').Connection>}
 */
export async function connectDb(uri) {
  await mongoose.connect(uri, { serverSelectionTimeoutMS: MONGO_SERVER_SELECTION_TIMEOUT_MS });
  return mongoose.connection;
}

export async function disconnectDb() {
  await mongoose.disconnect();
}

/** @param {import('mongoose').Connection} [connection] */
export async function checkDbReady(connection = mongoose.connection) {
  if (connection.readyState !== 1 || !connection.db) {
    throw new Error('MongoDB not connected');
  }
  await connection.db.admin().ping();
  return { db: 'up' };
}
