import { afterAll, afterEach, beforeAll } from 'vitest';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import mongoose from 'mongoose';

let replSet;

beforeAll(async () => {
  process.env.NODE_ENV = 'test';
  process.env.JWT_ACCESS_SECRET = 'test-access-secret-minimum-32-chars-long';
  process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-minimum-32-chars-long';
  process.env.JWT_ACCESS_TTL = '15m';
  process.env.JWT_REFRESH_TTL_DAYS = '7';
  process.env.CORS_ORIGIN = 'http://localhost:5173';
  process.env.ML_SERVICE_URL = 'http://localhost:8000';
  process.env.ML_INTERNAL_TOKEN = 'test-ml-internal-token';
  process.env.LOG_LEVEL = 'silent';

  replSet = await MongoMemoryReplSet.create({
    replSet: { count: 1, storageEngine: 'wiredTiger' },
  });
  const uri = replSet.getUri();
  process.env.MONGO_URI = uri;
  await mongoose.connect(uri);
});

afterEach(async () => {
  if (mongoose.connection.readyState === 1) {
    const collections = await mongoose.connection.db.collections();
    for (const collection of collections) {
      await collection.deleteMany({});
    }
  }
});

afterAll(async () => {
  await mongoose.disconnect();
  if (replSet) {
    await replSet.stop();
  }
});
