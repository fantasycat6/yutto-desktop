'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { app } = require('electron');

// In a packaged app, bundled files live under process.resourcesPath. In dev,
// they sit next to the source files. electron-builder maps extraResources
// "runtime/**" to resources/runtime/**.
function resourcePath(...parts) {
  const base = app.isPackaged ? process.resourcesPath : __dirname;
  return path.join(base, ...parts);
}

function defaultAuthFile() {
  if (process.platform === 'win32') {
    return path.join(app.getPath('appData'), 'yutto', 'auth.toml');
  }
  return path.join(os.homedir(), '.config', 'yutto', 'auth.toml');
}

function defaultDownloadRoot() {
  const preferred = 'D:/Media/Download/yutto';
  try {
    if (fs.existsSync(preferred)) return preferred;
  } catch (_) {
    // ignore
  }
  return path.join(app.getPath('downloads'), 'yutto');
}

function defaultPythonExecutable() {
  // Prefer the bundled relocatable runtime; fall back to the dev venv,
  // then to a system Python for source runs.
  const bundled = resourcePath('runtime', 'python', process.platform === 'win32' ? 'python.exe' : 'python');
  if (fs.existsSync(bundled)) return bundled;
  const local = path.join(__dirname, '.venv', process.platform === 'win32' ? 'Scripts' : 'bin', process.platform === 'win32' ? 'python.exe' : 'python');
  if (fs.existsSync(local)) return local;
  return 'python';
}

function defaultYuttoExecutable() {
  const bundled = resourcePath('runtime', 'python', process.platform === 'win32' ? 'Scripts' : 'bin', process.platform === 'win32' ? 'yutto.exe' : 'yutto');
  if (fs.existsSync(bundled)) return bundled;
  const local = path.join(__dirname, '.venv', process.platform === 'win32' ? 'Scripts' : 'bin', process.platform === 'win32' ? 'yutto.exe' : 'yutto');
  if (fs.existsSync(local)) return local;
  return 'yutto';
}

function defaultFfmpeg() {
  const bundled = resourcePath('runtime', 'bin', process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg');
  if (fs.existsSync(bundled)) return bundled;
  return 'ffmpeg';
}

function defaults() {
  return {
    pythonExecutable: defaultPythonExecutable(),
    yuttoExecutable: defaultYuttoExecutable(),
    pipIndexUrl: 'https://pypi.org/simple',
    ffmpeg: defaultFfmpeg(),
    downloadRoot: defaultDownloadRoot(),
    tmpRoot: '',
    authFile: defaultAuthFile(),
    subdirectory: '',
    danmakuSubdir: '',
    episodes: '1~-1',
    port: 11223,
    jobs: 2,
    maxFetchWorkers: 16,
    maxDownloadWorkers: 16,
    videoQuality: 127,
    audioQuality: 30251,
    videoCodec: 'avc:copy',
    audioCodec: 'mp4a:copy',
    theme: 'light',
    danmaku: true,
    subtitle: true,
    cover: true,
    metadata: false
  };
}

function settingsPath() {
  return path.join(app.getPath('userData'), 'settings.json');
}

function load() {
  const base = defaults();
  try {
    const raw = fs.readFileSync(settingsPath(), 'utf8');
    const saved = JSON.parse(raw);
    return { ...base, ...(saved && typeof saved === 'object' ? saved : {}) };
  } catch (_) {
    return base;
  }
}

function save(next) {
  const merged = { ...defaults(), ...(next || {}) };
  const target = settingsPath();
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, JSON.stringify(merged, null, 2) + '\n', 'utf8');
  return merged;
}

module.exports = { defaults, load, save, settingsPath };
