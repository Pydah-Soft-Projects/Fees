const path = require('path');

module.exports = {
  apps: [
    {
      name: 'fee-backend-demo',
      script: 'server.js',
      cwd: __dirname,
      instances: 1,
      autorestart: true,
      watch: false,
      max_memory_restart: '1G',
      env: {
        NODE_ENV: 'production',
        ENV_FILE: '.env.demo',
        NODE_PATH: path.resolve(__dirname, 'node_modules'),
      },
      error_file: './logs/pm2-demo-error.log',
      out_file: './logs/pm2-demo-out.log',
      log_date_format: 'YYYY-MM-DD HH:mm:ss Z',
      merge_logs: true,
    },
  ],
};
