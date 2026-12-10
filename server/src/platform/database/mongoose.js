import mongoose from 'mongoose';

let connectionState = {
  connected: false,
  transactionsSupported: null,
  topologyType: 'UNKNOWN',
  lastError: null,
  lastCheckedAt: null
};

let listenersAttached = false;

function attachConnectionListeners() {
  if (listenersAttached) return;
  listenersAttached = true;
  mongoose.connection.on('disconnected', () => {
    connectionState = {
      ...connectionState,
      connected: false,
      lastError: connectionState.lastError ?? 'Database disconnected',
      lastCheckedAt: new Date().toISOString()
    };
  });
  mongoose.connection.on('error', (error) => {
    connectionState = {
      ...connectionState,
      connected: mongoose.connection.readyState === 1,
      lastError: error?.message ?? 'Database connection error',
      lastCheckedAt: new Date().toISOString()
    };
  });
  mongoose.connection.on('reconnected', () => {
    connectionState = {
      ...connectionState,
      connected: true,
      lastError: null,
      lastCheckedAt: new Date().toISOString()
    };
  });
}

export async function probeMongoTransactionSupport(connection = mongoose.connection) {
  if (!connection || connection.readyState !== 1 || !connection.db) {
    connectionState = {
      ...connectionState,
      connected: false,
      transactionsSupported: false,
      topologyType: 'UNKNOWN',
      lastCheckedAt: new Date().toISOString()
    };
    return { supported: false, topologyType: 'UNKNOWN' };
  }
  try {
    const admin = connection.db.admin();
    let hello;
    try {
      hello = await admin.command({ hello: 1 });
    } catch {
      hello = await admin.command({ ismaster: 1 });
    }
    const isReplicaSet = Boolean(hello?.setName);
    const isSharded = hello?.msg === 'isdbgrid';
    const hasLogicalSessions = Number(hello?.logicalSessionTimeoutMinutes) > 0;
    const topologyType = isSharded ? 'SHARDED' : isReplicaSet ? 'REPLICA_SET' : 'STANDALONE';
    const supported = (isReplicaSet || isSharded) && hasLogicalSessions;
    connectionState = {
      ...connectionState,
      connected: true,
      transactionsSupported: supported,
      topologyType,
      lastError: supported ? null : 'MongoDB topology does not support multi-document transactions',
      lastCheckedAt: new Date().toISOString()
    };
    return { supported, topologyType };
  } catch (error) {
    connectionState = {
      ...connectionState,
      transactionsSupported: false,
      topologyType: 'UNKNOWN',
      lastError: error?.message ?? 'Failed to probe MongoDB topology',
      lastCheckedAt: new Date().toISOString()
    };
    return { supported: false, topologyType: 'UNKNOWN', error: error?.message ?? String(error) };
  }
}

export async function connectMongo({ uri, connectTimeoutMs = 15000, queryMaxTimeMs = 3000, requireTransactions = process.env.NODE_ENV === 'production' }) {
  mongoose.set('strictQuery', true);
  mongoose.set('autoIndex', false);
  mongoose.set('maxTimeMS', queryMaxTimeMs);
  attachConnectionListeners();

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
  const probe = await probeMongoTransactionSupport(mongoose.connection);

  connectionState = {
    connected: true,
    transactionsSupported: probe.supported,
    topologyType: probe.topologyType,
    lastError: probe.supported ? null : 'MongoDB topology does not support multi-document transactions',
    lastCheckedAt: new Date().toISOString()
  };
  if ((requireTransactions || process.env.NODE_ENV === 'production') && !probe.supported) {
    const error = Object.assign(new Error('MongoDB transaction-capable topology is required'), {
      code: 'TRANSACTIONS_UNAVAILABLE'
    });
    try {
      await mongoose.disconnect();
    } finally {
      connectionState = {
        ...connectionState,
        connected: false,
        transactionsSupported: false,
        lastError: error.message
      };
    }
    throw error;
  }
  return mongoose.connection;
}

export async function disconnectMongo() {
  if (mongoose.connection.readyState !== 0) await mongoose.disconnect();
  connectionState = {
    connected: false,
    transactionsSupported: null,
    topologyType: 'UNKNOWN',
    lastError: null,
    lastCheckedAt: new Date().toISOString()
  };
}

export function markMongoConnectionFailure(error) {
  connectionState = {
    ...connectionState,
    connected: false,
    lastError: error?.message ?? 'Unknown database error',
    lastCheckedAt: new Date().toISOString()
  };
}

export function setMongoTopologyStateForTests(patch = {}) {
  connectionState = { ...connectionState, ...patch };
}

export function getMongoTopologyState() {
  return { ...connectionState };
}

export function getMongoHealth({ requireTransactions = process.env.NODE_ENV === 'production' } = {}) {
  const connected = mongoose.connection.readyState === 1 && connectionState.connected;
  const transactionsOk =
    !requireTransactions || connectionState.transactionsSupported === true;
  const up = connected && transactionsOk;
  return {
    status: up ? 'UP' : 'DOWN',
    readyState: mongoose.connection.readyState,
    topologyType: connectionState.topologyType,
    transactionsSupported: connectionState.transactionsSupported,
    error: up
      ? null
      : !connected
        ? connectionState.lastError ?? 'Database not connected'
        : 'MongoDB replica set or sharded topology is required for production transactions'
  };
}
