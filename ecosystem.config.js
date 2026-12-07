/**
 * 404 Coffee & Restaurant ERP - PM2 Production Ecosystem Configuration
 * Module: Cloud Deployment & Edge Ready (DEP-02 & DEP-06)
 * Target Environment: Hostinger Cloud VPS (Node.js v20 LTS)
 *
 * Provides zero-downtime execution, automatic memory threshold restarts (512MB),
 * graceful shutdown lifecycle hooks, and isolated log streaming.
 */

module.exports = {
  apps: [
    {
      name: '404-coffee-api',
      cwd: './server',
      script: 'src/server.js',
      instances: 1,
      exec_mode: 'fork',
      max_memory_restart: '512M',
      autorestart: true,
      watch: false,
      wait_ready: true,
      listen_timeout: 10000,
      kill_timeout: 5000,
      exp_backoff_restart_delay: 100,
      max_restarts: 10,
      restart_delay: 1000,
      error_file: '../logs/pm2-api-error.log',
      out_file: '../logs/pm2-api-out.log',
      log_date_format: 'YYYY-MM-DD HH:mm:ss Z',
      merge_logs: true,
      env: {
        NODE_ENV: 'development',
        PORT: 5000
      },
      env_production: {
        NODE_ENV: 'production',
        PORT: 5000
      }
    },
    {
      name: '404-print-bridge',
      cwd: './tools/print-bridge',
      script: 'server.js',
      instances: 1,
      exec_mode: 'fork',
      max_memory_restart: '128M',
      autorestart: true,
      watch: false,
      exp_backoff_restart_delay: 100,
      max_restarts: 10,
      restart_delay: 1000,
      error_file: '../../logs/pm2-bridge-error.log',
      out_file: '../../logs/pm2-bridge-out.log',
      log_date_format: 'YYYY-MM-DD HH:mm:ss Z',
      merge_logs: true,
      env: {
        NODE_ENV: 'production',
        PORT: 4040,
        PRINT_BRIDGE_PORT: 4040
      }
    }
  ]
};
