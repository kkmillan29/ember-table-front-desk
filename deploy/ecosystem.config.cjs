// pm2 process definition, used when the server has no systemd (MANAGER=pm2 in release.conf).
module.exports = {
  apps: [{
    name: 'ember-front-desk',
    cwd: '/opt/ember-front-desk/current',
    // Start the app the way the repo says to (package.json "start" script),
    // so this file doesn't depend on where the entry point lives.
    script: 'npm',
    args: 'start',
    autorestart: true,
    max_restarts: 10,
  }],
};
