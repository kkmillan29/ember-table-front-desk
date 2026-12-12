// pm2 process definition, used when the server has no systemd (MANAGER=pm2 in release.conf).
module.exports = {
  apps: [{
    name: 'ember-front-desk',
    cwd: '/opt/ember-front-desk/current',
    script: 'src/server.js',
    autorestart: true,
    max_restarts: 10,
  }],
};
