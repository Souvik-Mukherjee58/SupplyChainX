import mongoose from 'mongoose';

export async function connectDb(uri) {
  await mongoose.connect(uri);
  return mongoose.connection;
}

export async function disconnectDb() {
  await mongoose.disconnect();
}

export async function checkDbReady() {
  if (mongoose.connection.readyState !== 1 || !mongoose.connection.db) {
    throw new Error('MongoDB not connected');
  }
  await mongoose.connection.db.admin().ping();
  return { db: 'up' };
}
