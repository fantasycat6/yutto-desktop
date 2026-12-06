'use strict';

const { app, BrowserWindow, ipcMain, shell, Tray, Menu, nativeImage } = require('electron');
const { spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const settingsStore = require('./settings');
const { RpcClient } = require('./rpc');
const updater = require('./updater');

let mainWindow = null;
let tray = null;
let child = null;
let rpc = null;
let currentToken = null;
let currentSettings = null;
let logBuffer = [];
let status = { state: 'stopped', detail: '服务未启动', version: '' };

// A second launch should restore the existing window instead of starting a
// second yutto serve on the same port.
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) app.quit();

// userData is always writable, even when installed under Program Files.
const runLockFile = path.join(app.getPath('userData'), '.running.pid');
function writeRunLock() {
  try { fs.writeFileSync(runLockFile, String(process.pid), 'utf8'); } catch (_) { /* ignore */ }
}
function clearRunLock() {
  try { fs.unlinkSync(runLockFile); } catch (_) { /* ignore */ }
}

function sendToRenderer(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, payload);
  }
}

function sendStatus() {
  sendToRenderer('server:status', status);
}

function appendLog(level, text) {
  const line = { level, text: String(text).replace(/\s+$/, ''), time: new Date().toISOString() };
  logBuffer.push(line);
  if (logBuffer.length > 300) logBuffer.shift();
  sendToRenderer('server:log', line);
}

function archiveDanmaku(artifactPath) {
  try {
    if (path.extname(artifactPath).toLowerCase() !== '.ass') return;
    const configured = String(settingsStore.load().danmakuSubdir || '').trim();
    if (!configured) return;
    const parts = configured
      .replace(/\\/g, '/')
      .replace(/^[A-Za-z]:/, '')
      .replace(/^\/+/, '')
      .split('/')
      .filter((part) => part && part !== '.' && part !== '..');
    if (!parts.length) return;
    const targetDir = path.join(path.dirname(artifactPath), ...parts);
    const target = path.join(targetDir, path.basename(artifactPath));
    if (fs.existsSync(target)) {
      appendLog('err', `弹幕归档失败，目标已存在：${target}`);
      return;
    }
    fs.mkdirSync(targetDir, { recursive: true });
    fs.renameSync(artifactPath, target);
    appendLog('out', `弹幕已归档：${target}`);
  } catch (error) {
    appendLog('err', `弹幕归档失败：${error.message}`);
  }
}

function buildArgs(settings) {
  const args = [
    '-m', 'yutto', 'serve',
    '--host', '127.0.0.1',
    '--port', String(settings.port),
    '--download-root', settings.downloadRoot,
    '--ffmpeg-path', settings.ffmpeg,
    '--jobs', String(settings.jobs),
    '--max-fetch-workers', String(settings.maxFetchWorkers),
    '--max-download-workers', String(settings.maxDownloadWorkers)
  ];
  if (settings.tmpRoot) args.push('--tmp-root', settings.tmpRoot);
  if (settings.authFile) args.push('--auth-file', settings.authFile);
  return args;
}

function createTray() {
  if (tray) return;
  // Multi-size ICO is the most reliable format for the Windows tray.
  const assetDir = app.isPackaged ? path.join(process.resourcesPath, 'assets') : path.join(__dirname, 'assets');
  const icoPath = path.join(assetDir, 'tray.ico');
  const pngPath = path.join(assetDir, 'tray.png');
  let icon = nativeImage.createFromPath(icoPath);
  if (icon.isEmpty()) icon = nativeImage.createFromPath(pngPath);
  tray = new Tray(icon.isEmpty() ? nativeImage.createEmpty() : icon);
  tray.setToolTip('yutto desktop');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: '打开应用', click: showWindow },
    { type: 'separator' },
    { label: '退出', click: quitApp }
  ]));
  // Left click toggles the window; right click shows the context menu above.
  tray.on('click', toggleWindow);
}

function quitApp() {
  stopServer();
  clearRunLock();
  if (tray) { tray.destroy(); tray = null; }
  app.quit();
}

function showWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function toggleWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow();
    return;
  }
  if (mainWindow.isVisible() && !mainWindow.isMinimized()) {
    mainWindow.hide();
  } else {
    showWindow();
  }
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1300,
    height: 840,
    minWidth: 1040,
    minHeight: 680,
    title: 'yutto desktop',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });
  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  mainWindow.on('close', (event) => {
    // Close hides the window and leaves the app in the system tray.
    // Minimize is NOT intercepted: it still minimizes to the taskbar.
    event.preventDefault();
    mainWindow.hide();
    appendLog('out', '窗口已关闭，程序驻留在系统托盘；左键托盘图标打开界面，右键菜单可退出。');
  });
  mainWindow.on('closed', () => { mainWindow = null; });
}

function attachRpc(client) {
  rpc = client;
  client.onNotification((method, params) => {
    if (method !== 'task.event') return;
    sendToRenderer('task:event', params);
    if (params && params.kind === 'artifact_created' && params.data && params.data.path) {
      archiveDanmaku(params.data.path);
    }
  });
  // A dropped WebSocket must be reflected immediately, otherwise the UI keeps
  // showing "running" and sends rpc:call into a null connection.
  client.onClose(() => {
    if (rpc !== client) return;
    rpc = null;
    status = { state: 'stopped', detail: '与 yutto serve 的连接已断开', version: '' };
    sendStatus();
    appendLog('err', '与 yutto serve 的连接已断开');
  });
}

async function ensureRpc() {
  if (rpc) return rpc;
  if (!currentToken || !currentSettings) return null;
  if (!child || child.killed) return null;
  const client = new RpcClient(`ws://127.0.0.1:${currentSettings.port}`, currentToken);
  try {
    const info = await client.connect(2000);
    attachRpc(client);
    status = {
      state: 'running',
      detail: `已重连 ws://127.0.0.1:${currentSettings.port}`,
      version: info && info.version ? info.version : ''
    };
    sendStatus();
    appendLog('out', '已重新连接到 yutto serve');
    return rpc;
  } catch (_) {
    client.close();
    return null;
  }
}

async function waitForServer(token, settings, attempt = 0) {
  if (!child || child.killed) throw new Error('yutto serve 进程已退出');
  let client = null;
  try {
    client = new RpcClient(`ws://127.0.0.1:${settings.port}`, token);
    const info = await client.connect(1500);
    attachRpc(client);
    status = {
      state: 'running',
      detail: `已连接 ws://127.0.0.1:${settings.port}`,
      version: info && info.version ? info.version : ''
    };
    sendStatus();
    appendLog('out', `yutto serve 就绪，协议版本 ${info && info.protocol_version}`);
    return status;
  } catch (error) {
    if (client) client.close();
    if (attempt < 30) {
      await new Promise((resolve) => setTimeout(resolve, 350));
      return waitForServer(token, settings, attempt + 1);
    }
    status = { state: 'error', detail: error.message, version: '' };
    sendStatus();
    throw error;
  }
}

async function startServer() {
  if (rpc) return status;
  // The process may still be alive while the WebSocket dropped. Reuse it
  // instead of spawning a second server on the same port.
  if (child && !child.killed && await ensureRpc()) return status;

  const settings = settingsStore.load();
  const token = crypto.randomBytes(24).toString('hex');
  currentToken = token;
  currentSettings = settings;
  const env = updater.applyOverlayToEnv({ ...process.env, YUTTO_SERVER_TOKEN: token, PYTHONIOENCODING: 'utf-8' });
  status = { state: 'starting', detail: '正在启动 yutto serve…', version: '' };
  sendStatus();

  // Run from the Python runtime directory so its bundled DLLs and stdlib
  // resolve correctly; __dirname points inside asar in a packaged app.
  const runtimeDir = path.dirname(settings.pythonExecutable);
  const spawned = spawn(settings.pythonExecutable, buildArgs(settings), {
    cwd: fs.existsSync(runtimeDir) ? runtimeDir : app.getPath('userData'),
    env,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe']
  });
  child = spawned;

  spawned.stdout.on('data', (chunk) => {
    for (const line of chunk.toString('utf8').split(/\r?\n/)) {
      if (line.trim()) appendLog('out', line);
    }
  });
  spawned.stderr.on('data', (chunk) => {
    for (const line of chunk.toString('utf8').split(/\r?\n/)) {
      if (line.trim()) appendLog('err', line);
    }
  });
  spawned.on('error', (error) => {
    if (child !== spawned) return;
    appendLog('err', `启动失败：${error.message}`);
    status = { state: 'error', detail: error.message, version: '' };
    sendStatus();
  });
  spawned.on('exit', (code) => {
    // A stale child's exit event can arrive after a replacement was spawned.
    // Never let it tear down the new connection or status.
    if (child !== spawned) return;
    if (rpc) { rpc.close(); rpc = null; }
    child = null;
    currentToken = null;
    currentSettings = null;
    appendLog('err', `yutto serve 进程退出，退出码 ${code}`);
    status = { state: 'stopped', detail: `进程退出（${code}）`, version: '' };
    sendStatus();
  });

  return waitForServer(token, settings);
}

function stopServer() {
  if (rpc) { rpc.close(); rpc = null; }
  const target = child;
  // Clear the reference first so the pending exit event is ignored.
  child = null;
  currentToken = null;
  currentSettings = null;
  if (target && !target.killed) target.kill();
  status = { state: 'stopped', detail: '服务已停止', version: '' };
  sendStatus();
  return status;
}

function registerIpc() {
  ipcMain.handle('settings:get', () => settingsStore.load());
  ipcMain.handle('settings:save', (_event, next) => {
    const saved = settingsStore.save(next);
    appendLog('out', '设置已保存，重启服务后生效');
    return saved;
  });
  ipcMain.handle('server:start', startServer);
  ipcMain.handle('server:stop', stopServer);
  ipcMain.handle('server:status', () => status);
  ipcMain.handle('server:logs', () => logBuffer);
  ipcMain.handle('rpc:call', async (_event, method, params) => {
    try {
      if (!rpc) await ensureRpc();
      if (!rpc) return { ok: false, error: 'yutto serve 未运行，请点击「启动服务」' };
      return { ok: true, result: await rpc.call(method, params || {}) };
    } catch (error) {
      return { ok: false, error: error.message, code: error.code };
    }
  });
  ipcMain.handle('shell:openPath', async (_event, target) => shell.openPath(target));

  // ---- yutto version check / update -------------------------------------
  ipcMain.handle('version:local', () => updater.localInfo(settingsStore.load()));
  ipcMain.handle('version:check', async () => {
    const info = updater.localInfo(settingsStore.load());
    return updater.checkLatest(info.current);
  });
  ipcMain.handle('version:update', async (_event, version) => {
    const wasRunning = Boolean(rpc || child);
    if (wasRunning) stopServer();
    try {
      const result = await updater.installUpdate(settingsStore.load(), version, (line) => appendLog('out', line));
      if (wasRunning) {
        try { await startServer(); } catch (_) { /* status already reports the error */ }
      }
      return { ok: true, ...result, restarted: wasRunning };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  });
  ipcMain.handle('version:rollback', async () => {
    const wasRunning = Boolean(rpc || child);
    if (wasRunning) stopServer();
    const result = updater.rollback(settingsStore.load(), (line) => appendLog('out', line));
    if (result.changed && wasRunning) {
      try { await startServer(); } catch (_) { /* status already reports the error */ }
    }
    return { ok: true, ...result, restarted: wasRunning && result.changed };
  });

  ipcMain.handle('app:quit', () => quitApp());
}

app.whenReady().then(() => {
  if (!gotSingleInstanceLock) return;
  registerIpc();
  updater.cleanupStaging();
  createTray();
  createWindow();
  writeRunLock();
  app.on('activate', showWindow);
});

app.on('second-instance', showWindow);

app.on('window-all-closed', () => {
  // Downloads continue in the background. Use the Quit button to stop them.
});

app.on('before-quit', () => {
  if (!gotSingleInstanceLock) return;
  stopServer();
  clearRunLock();
});
