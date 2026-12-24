// Purpose: Mongo connection lifecycle and readiness probe, kept separate so health checks never import models.
// @ts-check
import mongoose from 'mongoose';

/**
 * @param {string} uri
 * @returns {Promise<import('mongoose').Connection>}
 */
export async function connectDb(uri) {
  await mongoose.connect(uri);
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
