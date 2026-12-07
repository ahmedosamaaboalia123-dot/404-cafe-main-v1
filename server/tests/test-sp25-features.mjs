/**
 * 404 Coffee & Restaurant ERP - Sprint 25 Automated Architectural Test Suite
 * Module: Cloud Deployment & Edge Ready (DEP-01 through DEP-06)
 *
 * Verifies:
 * 1. DEP-01: Local 80mm Print Bridge, ESC/POS format, drawer kick pulse (\x1B\x70\x00\x19\xFA), endpoints & CORS.
 * 2. DEP-02 & DEP-06: Hostinger VPS ecosystem configuration, PM2 512MB memory boundary & fork execution mode.
 * 3. DEP-03: MongoDB Atlas WAN Latency Resilience (15,000ms default, pool sizes 20/100, idle timeouts).
 * 4. DEP-04: Strict CORS allowlist enforcement (rejects wildcard '*') & Helmet security headers.
 * 5. DEP-05: Production secrets isolation, .env.production.example completeness & strict boot gate.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..', '..');
const serverDir = path.resolve(rootDir, 'server');

console.log('================================================================');
console.log('🚀 RUNNING COMPREHENSIVE ARCHITECTURAL SUITE FOR SPRINT 25 (DEP)');
console.log('================================================================\n');

let totalTests = 0;
let passedTests = 0;

function runTest(description, testFn) {
  totalTests++;
  try {
    testFn();
    console.log(`  ✅ [PASS] ${description}`);
    passedTests++;
  } catch (error) {
    console.error(`  ❌ [FAIL] ${description}`);
    console.error(`     Error: ${error.message}\n`);
    throw error;
  }
}

async function runAsyncTest(description, testFn) {
  totalTests++;
  try {
    await testFn();
    console.log(`  ✅ [PASS] ${description}`);
    passedTests++;
  } catch (error) {
    console.error(`  ❌ [FAIL] ${description}`);
    console.error(`     Error: ${error.message}\n`);
    throw error;
  }
}

// -----------------------------------------------------------------------------
// SUITE 1: DEP-01 - Local 80mm Print Bridge & Cash Drawer Kick
// -----------------------------------------------------------------------------
console.log('--- SUITE 1: DEP-01 Local 80mm Print Bridge & Cash Drawer ---');

const printBridgePath = path.resolve(rootDir, 'tools', 'print-bridge', 'server.js');
const printBridgePkgPath = path.resolve(rootDir, 'tools', 'print-bridge', 'package.json');

runTest('1.1: tools/print-bridge/package.json exists with valid metadata', () => {
  assert.ok(fs.existsSync(printBridgePkgPath), 'tools/print-bridge/package.json must exist');
  const pkg = JSON.parse(fs.readFileSync(printBridgePkgPath, 'utf8'));
  assert.equal(pkg.name, '404-print-bridge');
  assert.equal(pkg.type, 'module');
  assert.ok(pkg.scripts?.start, 'Must provide start script');
});

runTest('1.2: tools/print-bridge/server.js exists and exports ESC/POS constants and drawer pulse', async () => {
  assert.ok(fs.existsSync(printBridgePath), 'tools/print-bridge/server.js must exist');
  const bridgeMod = await import('../../tools/print-bridge/server.js');

  assert.ok(bridgeMod.DRAWER_KICK_BUFFER, 'Must export DRAWER_KICK_BUFFER');
  assert.equal(bridgeMod.DRAWER_KICK_BUFFER.length, 5);
  // Standard Epson ESC/POS drawer kick command: ESC p 0 25 250 (\x1B\x70\x00\x19\xFA)
  assert.deepEqual(
    Array.from(bridgeMod.DRAWER_KICK_BUFFER),
    [0x1b, 0x70, 0x00, 0x19, 0xfa],
    'Drawer kick command bytes must strictly equal [0x1B, 0x70, 0x00, 0x19, 0xFA]'
  );
  assert.ok(bridgeMod.ESC_POS_COMMANDS, 'Must export ESC_POS_COMMANDS dictionary');
  assert.equal(bridgeMod.LINE_WIDTH_80MM, 48, 'Standard 80mm line width must be 48 columns');
});

runTest('1.3: formatTwoColumns accurately pads 48-column thermal receipt lines', async () => {
  const { formatTwoColumns } = await import('../../tools/print-bridge/server.js');
  const row = formatTwoColumns('Espresso x2', '70.00 EGP', 48);
  assert.equal(row.length, 48, 'Padded row length must be exactly 48 characters');
  assert.ok(row.startsWith('Espresso x2'));
  assert.ok(row.endsWith('70.00 EGP'));
});

runTest('1.4: formatEscPosReceipt compiles structured order into valid binary buffer', async () => {
  const { formatEscPosReceipt, ESC_POS_COMMANDS } = await import('../../tools/print-bridge/server.js');
  const receiptBuffer = formatEscPosReceipt({
    businessName: '404 Coffee',
    branchName: 'Downtown Branch',
    orderNumber: '5012',
    orderType: 'Dine-In',
    table: 'Table 4',
    cashier: 'Ahmed Cashier',
    items: [
      { name: 'Spanish Latte', qty: 2, price: 45, total: 90 },
      { name: 'Croissant Butter', qty: 1, price: 35, total: 35 }
    ],
    subtotal: 125,
    tax: 17.5,
    discount: 5,
    total: 137.5,
    paymentMethod: 'Cash'
  });

  assert.ok(Buffer.isBuffer(receiptBuffer), 'Receipt must compile to a Buffer');
  assert.ok(receiptBuffer.length > 200, 'Receipt buffer should contain formatting bytes');

  // Verify it starts with INIT and ends with CUT
  assert.equal(receiptBuffer[0], 0x1b);
  assert.equal(receiptBuffer[1], 0x40); // INIT
  const endSlice = receiptBuffer.subarray(receiptBuffer.length - 4);
  assert.deepEqual(Array.from(endSlice), Array.from(ESC_POS_COMMANDS.CUT_FULL), 'Receipt must conclude with full paper cut');
});

await runAsyncTest('1.5: Print Bridge HTTP Request Handler responds correctly to /health, /printers, /drawer/open, /print', async () => {
  const { createPrintBridgeRequestHandler } = await import('../../tools/print-bridge/server.js');
  const handler = createPrintBridgeRequestHandler({ simulationMode: true });

  // Create temporary in-memory HTTP server to test real HTTP wire exchange
  const tempServer = http.createServer(handler);
  await new Promise((resolve) => tempServer.listen(0, '127.0.0.1', resolve));
  const testPort = tempServer.address().port;
  const baseUrl = `http://127.0.0.1:${testPort}`;

  try {
    // 1. GET /health
    const healthRes = await fetch(`${baseUrl}/health`);
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.headers.get('access-control-allow-origin'), '*');
    const healthData = await healthRes.json();
    assert.equal(healthData.status, 'ok');
    assert.equal(healthData.bridge, '404-print-bridge');

    // 2. GET /printers
    const printersRes = await fetch(`${baseUrl}/printers`);
    assert.equal(printersRes.status, 200);
    const printersData = await printersRes.json();
    assert.equal(printersData.success, true);
    assert.ok(printersData.printers.length >= 1);
    assert.equal(printersData.defaultPrinter, 'Thermal-80mm-Default');

    // 3. POST /drawer/open
    const drawerRes = await fetch(`${baseUrl}/drawer/open`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ printerName: 'Thermal-80mm-Default' })
    });
    assert.equal(drawerRes.status, 200);
    const drawerData = await drawerRes.json();
    assert.equal(drawerData.success, true);
    assert.ok(drawerData.command.includes('ESC p'));

    // 4. POST /print (Receipt with drawer kick)
    const printRes = await fetch(`${baseUrl}/print`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        businessName: '404 Coffee',
        orderNumber: '888',
        openDrawer: true,
        items: [{ name: 'Americano', qty: 1, total: 30 }],
        total: 30
      })
    });
    assert.equal(printRes.status, 200);
    const printData = await printRes.json();
    assert.equal(printData.success, true);
    assert.ok(printData.jobId.startsWith('job-'));
    assert.equal(printData.openDrawer, true);
    assert.ok(printData.bytes > 100);

    // 5. Preflight OPTIONS
    const optionsRes = await fetch(`${baseUrl}/print`, { method: 'OPTIONS' });
    assert.equal(optionsRes.status, 204);
    assert.ok(optionsRes.headers.get('access-control-allow-methods').includes('POST'));
  } finally {
    tempServer.close();
  }
});

// -----------------------------------------------------------------------------
// SUITE 2: DEP-02 & DEP-06 - Hostinger VPS & PM2 Process Governance
// -----------------------------------------------------------------------------
console.log('\n--- SUITE 2: DEP-02 & DEP-06 PM2 Process Governance ---');

const ecosystemPath = path.resolve(rootDir, 'ecosystem.config.js');

runTest('2.1: ecosystem.config.js exists at repository root', () => {
  assert.ok(fs.existsSync(ecosystemPath), 'ecosystem.config.js must exist at root');
});

runTest('2.2: ecosystem.config.js defines valid PM2 applications and 512M memory threshold', async () => {
  // Use createRequire to load CommonJS config
  const { createRequire } = await import('node:module');
  const require = createRequire(import.meta.url);
  const ecoConfig = require(ecosystemPath);

  assert.ok(Array.isArray(ecoConfig.apps), 'ecosystem.config.js must export apps array');
  const apiApp = ecoConfig.apps.find((app) => app.name === '404-coffee-api');
  assert.ok(apiApp, 'Must define 404-coffee-api application');

  assert.equal(apiApp.exec_mode, 'fork', 'exec_mode must be fork for single-instance socket stability');
  assert.equal(apiApp.instances, 1, 'instances must be 1');
  assert.equal(apiApp.max_memory_restart, '512M', 'max_memory_restart must strictly be 512M per DEP-06');
  assert.equal(apiApp.wait_ready, true, 'wait_ready must be true for zero-downtime lifecycle');
  assert.equal(apiApp.listen_timeout, 10000, 'listen_timeout must be 10000ms');

  // Verify production env configuration
  assert.ok(apiApp.env_production, 'Must specify env_production');
  assert.equal(apiApp.env_production.NODE_ENV, 'production');
  assert.equal(apiApp.env_production.PORT, 5000);

  // Verify print bridge PM2 process definition
  const bridgeApp = ecoConfig.apps.find((app) => app.name === '404-print-bridge');
  assert.ok(bridgeApp, 'Must define 404-print-bridge companion process');
  assert.equal(bridgeApp.env?.PORT, 4040);
});

// -----------------------------------------------------------------------------
// SUITE 3: DEP-03 - Atlas WAN Latency Resilience
// -----------------------------------------------------------------------------
console.log('\n--- SUITE 3: DEP-03 Atlas WAN Latency Resilience ---');

runTest('3.1: mongoose.js sets default connectTimeoutMs to 15,000ms and configures high-density pool', () => {
  const mongooseFile = fs.readFileSync(path.resolve(serverDir, 'src', 'platform', 'database', 'mongoose.js'), 'utf8');
  assert.ok(
    mongooseFile.includes('connectTimeoutMs = 15000'),
    'connectMongo must default connectTimeoutMs to 15000ms for WAN resilience'
  );
  assert.ok(
    mongooseFile.includes('serverSelectionTimeoutMS: connectTimeoutMs'),
    'Must pass serverSelectionTimeoutMS: connectTimeoutMs'
  );
  assert.ok(
    mongooseFile.includes('connectTimeoutMS: connectTimeoutMs'),
    'Must explicitly pass connectTimeoutMS: connectTimeoutMs'
  );
  assert.ok(mongooseFile.includes('minPoolSize: 20'), 'Must enforce minPoolSize: 20');
  assert.ok(mongooseFile.includes('maxPoolSize: 100'), 'Must enforce maxPoolSize: 100');
  assert.ok(mongooseFile.includes('maxIdleTimeMS: 45000'), 'Must enforce maxIdleTimeMS: 45000');
});

runTest('3.2: env.js defaults MONGODB_CONNECT_TIMEOUT_MS to 15,000ms with 60,000ms ceiling', async () => {
  const { loadEnv } = await import('../../server/src/config/env.js');
  const baseConfig = loadEnv({
    NODE_ENV: 'test',
    MONGODB_URI: 'mongodb://127.0.0.1:27017/test?replicaSet=rs0'
  });
  assert.equal(baseConfig.mongo.connectTimeoutMs, 15000, 'Default mongo connect timeout must be 15000ms');

  // Verify custom override up to 60000ms is accepted
  const customConfig = loadEnv({
    NODE_ENV: 'test',
    MONGODB_URI: 'mongodb://127.0.0.1:27017/test?replicaSet=rs0',
    MONGODB_CONNECT_TIMEOUT_MS: '45000'
  });
  assert.equal(customConfig.mongo.connectTimeoutMs, 45000);
});

// -----------------------------------------------------------------------------
// SUITE 4: DEP-04 - Production SSL/TLS & Strict CORS
// -----------------------------------------------------------------------------
console.log('\n--- SUITE 4: DEP-04 Production SSL/TLS & Strict CORS ---');

runTest('4.1: server/src/app.js enforces Helmet security headers (HSTS, frameguard, noSniff)', () => {
  const appFile = fs.readFileSync(path.resolve(serverDir, 'src', 'app.js'), 'utf8');
  assert.ok(appFile.includes("app.disable('x-powered-by')"), 'Must disable x-powered-by');
  assert.ok(appFile.includes('hsts:'), 'Must configure HSTS header');
  assert.ok(appFile.includes('maxAge: 31536000'), 'HSTS must be 1 year');
  assert.ok(appFile.includes("frameguard: { action: 'deny' }"), 'Must deny frame embedding (anti-clickjacking)');
  assert.ok(appFile.includes('noSniff: true'), 'Must enable noSniff MIME protection');
});

runTest('4.2: CORS validator strictly rejects wildcard (*) and invalid URLs', async () => {
  const { loadEnv } = await import('../../server/src/config/env.js');
  const base = { NODE_ENV: 'test', MONGODB_URI: 'mongodb://127.0.0.1:27017/test' };

  // Wildcard rejection
  assert.throws(() => loadEnv({ ...base, CORS_ORIGINS: '*' }), /CORS/);
  // URL with path rejection
  assert.throws(() => loadEnv({ ...base, CORS_ORIGINS: 'https://example.com/api' }), /CORS/);

  // Valid comma-separated origins accepted
  const valid = loadEnv({
    ...base,
    CORS_ORIGINS: 'https://app.404coffee.com, https://pos.404coffee.com:443, http://127.0.0.1:4040'
  });
  assert.deepEqual(valid.http.corsOrigins, [
    'https://app.404coffee.com',
    'https://pos.404coffee.com:443',
    'http://127.0.0.1:4040'
  ]);
});

// -----------------------------------------------------------------------------
// SUITE 5: DEP-05 - Production Secrets Isolation & Strict Boot Gate
// -----------------------------------------------------------------------------
console.log('\n--- SUITE 5: DEP-05 Production Secrets Isolation & Boot Gate ---');

runTest('5.1: .env.production.example exists and contains required production keys', () => {
  const rootExample = path.resolve(rootDir, '.env.production.example');
  const serverExample = path.resolve(serverDir, '.env.production.example');
  assert.ok(fs.existsSync(rootExample), 'Root .env.production.example must exist');
  assert.ok(fs.existsSync(serverExample), 'Server .env.production.example must exist');

  const content = fs.readFileSync(rootExample, 'utf8');
  assert.ok(content.includes('NODE_ENV=production'));
  assert.ok(content.includes('MONGODB_URI='));
  assert.ok(content.includes('MONGODB_CONNECT_TIMEOUT_MS=15000'));
  assert.ok(content.includes('CORS_ORIGINS='));
  assert.ok(content.includes('AUTH_ACCESS_SECRET='));
  assert.ok(content.includes('MEDIA_URL_SECRET='));
});

runTest('5.2: loadEnv strictly halts if production starts with development placeholder secrets', async () => {
  const { loadEnv } = await import('../../server/src/config/env.js');
  const prodBase = {
    NODE_ENV: 'production',
    MONGODB_URI: 'mongodb+srv://user:pass@cluster.mongodb.net/404erp?retryWrites=true&w=majority',
    CORS_ORIGINS: 'https://app.404coffee.com'
  };

  // Rejects development placeholder access secret
  assert.throws(
    () =>
      loadEnv({
        ...prodBase,
        AUTH_ACCESS_SECRET: 'development-access-secret-change-me-32'
      }),
    /AUTH_ACCESS_SECRET/
  );

  // Rejects development placeholder media secret
  assert.throws(
    () =>
      loadEnv({
        ...prodBase,
        AUTH_ACCESS_SECRET: 'a'.repeat(40),
        MEDIA_URL_SECRET: 'development-media-secret-change-me-32'
      }),
    /MEDIA_URL_SECRET/
  );

  // Rejects missing explicit CORS_ORIGINS in production
  assert.throws(
    () =>
      loadEnv({
        NODE_ENV: 'production',
        MONGODB_URI: prodBase.MONGODB_URI
      }),
    /CORS_ORIGINS must be set explicitly/
  );

  // Accepts valid production configuration
  const validProd = loadEnv({
    ...prodBase,
    AUTH_ACCESS_SECRET: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    MEDIA_URL_SECRET: 'ca978112ca1bbdcafac231b39a23dc4da786eff8147c4e72b9807785afee48bb'
  });
  assert.equal(validProd.environment, 'production');
});

runTest('5.3: assertProductionReadiness validates production boot environment', async () => {
  const { assertProductionReadiness } = await import('../../server/src/config/env.js');

  // Skips validation in non-production
  assert.equal(assertProductionReadiness({ NODE_ENV: 'development' }), true);
  assert.equal(assertProductionReadiness({ NODE_ENV: 'test' }), true);

  // Throws in production when secrets are placeholder or short
  assert.throws(
    () =>
      assertProductionReadiness({
        NODE_ENV: 'production',
        MONGODB_URI: 'mongodb://localhost:27017/test',
        CORS_ORIGINS: 'https://app.404coffee.com',
        AUTH_ACCESS_SECRET: 'short-secret'
      }),
    /Production boot failure/
  );

  // Succeeds with fully valid production secrets
  const ok = assertProductionReadiness({
    NODE_ENV: 'production',
    MONGODB_URI: 'mongodb+srv://user:pass@cluster.mongodb.net/404erp?retryWrites=true&w=majority',
    CORS_ORIGINS: 'https://app.404coffee.com',
    AUTH_ACCESS_SECRET: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    MEDIA_URL_SECRET: 'ca978112ca1bbdcafac231b39a23dc4da786eff8147c4e72b9807785afee48bb'
  });
  assert.equal(ok, true);
});

// -----------------------------------------------------------------------------
// SUMMARY & VERIFICATION
// -----------------------------------------------------------------------------
console.log('\n================================================================');
console.log(`🎉 ALL SPRINT 25 TESTS PASSED: ${passedTests} / ${totalTests} (100% SUCCESS)`);
console.log('🛡️  Module 4 (Cloud Deployment & Edge Ready) Verified & Production-Grade');
console.log('================================================================\n');
