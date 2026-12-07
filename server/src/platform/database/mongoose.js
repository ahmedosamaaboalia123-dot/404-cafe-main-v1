import mongoose from 'mongoose';

let connectionState = { connected: false, lastError: null };

export async function connectMongo({ uri, connectTimeoutMs = 15000, queryMaxTimeMs = 3000 }) {
  mongoose.set('strictQuery', true);
  mongoose.set('autoIndex', false);
  mongoose.set('maxTimeMS', queryMaxTimeMs);
  
  // EMP-D20 / DEP-03 / ISSUE-46: Dual Environment Resilient Connection Pool (Atlas WAN & Local)
  const isAtlas = String(uri).includes('.mongodb.net');
  const poolConfig = {
    serverSelectionTimeoutMS: connectTimeoutMs,
    connectTimeoutMS: connectTimeoutMs,
    minPoolSize: isAtlas ? 20 : 10,
    maxPoolSize: isAtlas ? 100 : 50,
    maxIdleTimeMS: 45000,
    socketTimeoutMS: isAtlas ? 45000 : 30000,
    waitQueueTimeoutMS: 10000
  };

  await mongoose.connect(uri, poolConfig);

  connectionState = { connected: true, lastError: null };
  return mongoose.connection;
}

export async function disconnectMongo() {
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  connectionState = { connected: false, lastError: null };
}

export function markMongoConnectionFailure(error) {
  connectionState = { connected: false, lastError: error?.message ?? 'Unknown database error' };
}

export function getMongoHealth() {
  const connected = mongoose.connection.readyState === 1 && connectionState.connected;
  return {
    status: connected ? 'UP' : 'DOWN',
    readyState: mongoose.connection.readyState,
    error: connected ? null : connectionState.lastError
  };
}
