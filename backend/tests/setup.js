import { afterAll, afterEach, beforeAll } from 'vitest';
import mongoose from 'mongoose';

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

  if (mongoose.connection.readyState === 0) {
    await mongoose.connect(process.env.MONGO_URI);
  }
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
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
});
