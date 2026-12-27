module.exports = {
  apps: [
    {
      name: "eventnexus-saas",
      script: "server/app.js",
      cwd: __dirname,
      instances: "max",
      exec_mode: "cluster",
      autorestart: true,
      watch: false,
      max_memory_restart: "512M",
      kill_timeout: 10000,
      listen_timeout: 15000,
      env: {
        NODE_ENV: "production",
        PORT: 2000,
        HOST: "0.0.0.0",
        TRUST_PROXY: "true"
      }
    }
  ]
};
