'use strict';

const { spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { RpcClient } = require('../rpc');

const root = path.join(__dirname, '..');
const python = path.join(root, '.venv', 'Scripts', 'python.exe');
const downloadRoot = path.join(root, '.test-downloads');
const port = 20000 + Math.floor(Math.random() * 20000);
const token = crypto.randomBytes(24).toString('hex');

fs.mkdirSync(downloadRoot, { recursive: true });

const child = spawn(python, [
  '-m', 'yutto', 'serve',
  '--host', '127.0.0.1',
  '--port', String(port),
  '--download-root', downloadRoot,
  '--ffmpeg-path', 'ffmpeg'
], {
  cwd: root,
  env: { ...process.env, YUTTO_SERVER_TOKEN: token, PYTHONIOENCODING: 'utf-8' },
  stdio: ['ignore', 'pipe', 'pipe']
});

child.stdout.on('data', (chunk) => process.stdout.write(`[yutto] ${chunk}`));
child.stderr.on('data', (chunk) => process.stderr.write(`[yutto:err] ${chunk}`));

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

(async () => {
  let client = null;
  try {
    for (let attempt = 0; attempt < 40; attempt++) {
      try {
        client = new RpcClient(`ws://127.0.0.1:${port}`, token);
        const info = await client.connect(1200);
        console.log('server.info =>', JSON.stringify(info));
        const list = await client.call('task.list', { offset: 0, limit: 10 });
        console.log('task.list =>', JSON.stringify(list));
        console.log('RPC_SMOKE_OK');
        break;
      } catch (error) {
        if (client) client.close();
        client = null;
        if (attempt === 39) throw error;
        await sleep(300);
      }
    }
  } catch (error) {
    console.error('RPC_SMOKE_FAILED:', error.message);
    process.exitCode = 1;
  } finally {
    if (client) client.close();
    if (!child.killed) child.kill();
    setTimeout(() => process.exit(process.exitCode || 0), 500);
  }
})();
