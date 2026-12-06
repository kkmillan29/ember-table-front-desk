// `npm start` entry point. Local only: binds 127.0.0.1. Set DEMO_OVERLAY=1 for the demo user.
import { readFileSync } from 'node:fs';
import { createApp, startServer } from './index.js';
import { log } from '../log/index.js';

const SEED_URL = new URL('../../fixtures/solution-architect/seed.json', import.meta.url);
const seed = JSON.parse(readFileSync(SEED_URL, 'utf8'));
const port = Number(process.env.PORT) || 3000;

const server = startServer(createApp(seed, process.env), port);
server.on('listening', () => log.info('listening', { host: '127.0.0.1', port: server.address().port }));
