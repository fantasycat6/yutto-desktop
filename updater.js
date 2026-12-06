'use strict';

// yutto version check + one-click update.
//
// The bundled runtime lives under Program Files in an installed app, which is
// not writable for a normal user. Updates therefore go into an "overlay"
// directory under Electron's userData. At serve start we prepend that overlay
// to PYTHONPATH, so Python imports the updated yutto while the bundled copy
// stays untouched as a fallback. Removing the overlay restores the built-in
// version instantly.

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { app } = require('electron');

const PYPI_URL = 'https://pypi.org/pypi/yutto/json';
const DEFAULT_INDEX_URL = 'https://pypi.org/simple';
const VERSION_RE = /^\d+\.\d+(?:\.\d+)?(?:[a-zA-Z0-9.+-]*)?$/;

function overlayDir() {
  return path.join(app.getPath('userData'), 'yutto-overlay');
}

function overlayMetaFile() {
  return path.join(overlayDir(), 'overlay.json');
}

function sitePackagesDir(pythonExecutable) {
  const dir = path.dirname(pythonExecutable);
  // Standalone runtime: runtime/python/python.exe -> runtime/python/Lib/site-packages
  const candidate = path.join(dir, 'Lib', 'site-packages');
  if (fs.existsSync(candidate)) return candidate;
  // venv layout: .venv/Scripts/python.exe -> .venv/Lib/site-packages
  const venvCandidate = path.join(dir, '..', 'Lib', 'site-packages');
  if (fs.existsSync(venvCandidate)) return venvCandidate;
  // POSIX: runtime/python/bin/python -> runtime/python/lib/pythonX.Y/site-packages
  const lib = path.join(dir, '..', 'lib');
  try {
    for (const entry of fs.readdirSync(lib)) {
      if (entry.startsWith('python')) {
        const p = path.join(lib, entry, 'site-packages');
        if (fs.existsSync(p)) return p;
      }
    }
  } catch (_) { /* ignore */ }
  return null;
}

function readDistVersion(directory) {
  if (!directory || !fs.existsSync(directory)) return null;
  try {
    const names = fs.readdirSync(directory);
    for (const name of names) {
      const match = /^yutto-(.+?)\.dist-info$/i.exec(name);
      if (match && VERSION_RE.test(match[1])) return match[1];
    }
  } catch (_) { /* ignore */ }
  return null;
}

function readOverlayMeta() {
  try {
    return JSON.parse(fs.readFileSync(overlayMetaFile(), 'utf8'));
  } catch (_) {
    return null;
  }
}

function parseVersion(value) {
  const match = /^(\d+)\.(\d+)(?:\.(\d+))?/.exec(String(value || ''));
  if (!match) return [0, 0, 0];
  return [Number(match[1]), Number(match[2]), Number(match[3] || 0)];
}

function compareVersions(a, b) {
  const av = parseVersion(a);
  const bv = parseVersion(b);
  for (let i = 0; i < 3; i += 1) {
    if (av[i] !== bv[i]) return av[i] > bv[i] ? 1 : -1;
  }
  return 0;
}

function isNewer(candidate, current) {
  return compareVersions(candidate, current) > 0;
}

// Returns local version info without touching the network.
function localInfo(settings) {
  const overlay = overlayDir();
  const overlayVersion = readDistVersion(overlay);
  const meta = readOverlayMeta();
  const builtinVersion = readDistVersion(sitePackagesDir(settings.pythonExecutable));
  const hasOverlay = Boolean(overlayVersion && fs.existsSync(path.join(overlay, 'yutto')));
  return {
    current: hasOverlay ? overlayVersion : builtinVersion,
    builtin: builtinVersion,
    overlay: hasOverlay ? overlayVersion : null,
    source: hasOverlay ? 'overlay' : 'builtin',
    updatedAt: meta && meta.updatedAt ? meta.updatedAt : null,
    updateTarget: meta && meta.target ? meta.target : null
  };
}

function fetchJson(url, timeoutMs) {
  return new Promise((resolve, reject) => {
    const https = require('https');
    const req = https.get(url, { headers: { 'User-Agent': 'yutto-desktop' } }, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        reject(new Error(`HTTP ${res.statusCode}`));
        return;
      }
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        body += chunk;
        if (body.length > 1024 * 1024) req.destroy(new Error('响应过大'));
      });
      res.on('end', () => {
        try { resolve(JSON.parse(body)); } catch (error) { reject(error); }
      });
    });
    req.setTimeout(timeoutMs, () => req.destroy(new Error('连接超时')));
    req.on('error', reject);
  });
}

async function checkLatest(currentVersion) {
  let data;
  try {
    data = await fetchJson(PYPI_URL, 8000);
  } catch (error) {
    return {
      ok: false,
      error: `无法连接 PyPI：${error.message}。请检查网络后重试。`
    };
  }
  const latest = data && data.info && data.info.version;
  if (!latest || !VERSION_RE.test(latest)) {
    return { ok: false, error: 'PyPI 未返回有效的版本号' };
  }
  return {
    ok: true,
    latest,
    current: currentVersion || null,
    hasUpdate: currentVersion ? isNewer(latest, currentVersion) : false
  };
}

function runPip(pythonExecutable, args, onLog) {
  return new Promise((resolve, reject) => {
    const child = spawn(pythonExecutable, args, {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, PYTHONIOENCODING: 'utf-8' }
    });
    let stderr = '';
    child.stdout.on('data', (chunk) => {
      for (const line of chunk.toString('utf8').split(/\r?\n/)) {
        if (line.trim() && onLog) onLog(line);
      }
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
      for (const line of chunk.toString('utf8').split(/\r?\n/)) {
        if (line.trim() && onLog) onLog(line);
      }
    });
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stderr }));
  });
}

function removeDir(target) {
  try {
    fs.rmSync(target, { recursive: true, force: true });
  } catch (_) { /* ignore */ }
}

async function installUpdate(settings, version, onLog) {
  if (!version || !VERSION_RE.test(version)) throw new Error('版本号不合法');
  const userData = app.getPath('userData');
  const dest = overlayDir();
  const staging = path.join(userData, `yutto-overlay-staging-${Date.now()}`);
  const previous = path.join(userData, `yutto-overlay-previous-${Date.now()}`);
  const indexUrl = settings.pipIndexUrl || DEFAULT_INDEX_URL;

  removeDir(staging);
  onLog && onLog(`开始下载 yutto ${version}（来源 ${indexUrl}）…`);

  const args = [
    '-m', 'pip', 'install',
    '--disable-pip-version-check',
    '--no-input',
    '--upgrade',
    '--index-url', indexUrl,
    '--target', staging,
    `yutto==${version}`
  ];
  const { code, stderr } = await runPip(settings.pythonExecutable, args, onLog);
  if (code !== 0) {
    removeDir(staging);
    throw new Error(`pip 安装失败（退出码 ${code}）：${stderr.trim().split(/\r?\n/).pop() || '未知错误'}`);
  }

  const installedVersion = readDistVersion(staging);
  if (!installedVersion) {
    removeDir(staging);
    throw new Error('安装完成但未找到 yutto 包，已回滚');
  }

  // Swap in the staged overlay. Keep the previous one for a short moment so a
  // failed move can be reversed.
  try {
    if (fs.existsSync(dest)) fs.renameSync(dest, previous);
    fs.renameSync(staging, dest);
  } catch (error) {
    if (fs.existsSync(previous) && !fs.existsSync(dest)) {
      try { fs.renameSync(previous, dest); } catch (_) { /* ignore */ }
    }
    removeDir(staging);
    throw new Error(`切换版本失败：${error.message}`);
  }

  try {
    fs.writeFileSync(overlayMetaFile(), JSON.stringify({
      target: version,
      installed: installedVersion,
      updatedAt: new Date().toISOString()
    }, null, 2) + '\n', 'utf8');
  } catch (_) { /* metadata is best-effort */ }
  removeDir(previous);
  onLog && onLog(`yutto 已更新到 ${installedVersion}，重启服务后生效。`);
  return { version: installedVersion };
}

function rollback(settings, onLog) {
  const dest = overlayDir();
  const builtinVersion = readDistVersion(sitePackagesDir(settings.pythonExecutable));
  if (!fs.existsSync(dest)) {
    onLog && onLog('当前没有更新版本，已是内置版本。');
    return { version: builtinVersion, changed: false };
  }
  // Renaming is atomic and never blocked by file locks on Windows, unlike
  // deleting a directory that a just-stopped Python process may still hold.
  const retired = path.join(app.getPath('userData'), `yutto-overlay-retired-${Date.now()}`);
  try {
    fs.renameSync(dest, retired);
  } catch (_) {
    removeDir(dest);
  }
  // Best-effort cleanup of the retired copy; startup cleanup catches leftovers.
  removeDir(retired);
  onLog && onLog('已恢复内置 yutto 版本，重启服务后生效。');
  return { version: builtinVersion, changed: true };
}

// Prepend the overlay to PYTHONPATH so updated packages take precedence.
function applyOverlayToEnv(env) {
  const overlay = overlayDir();
  if (!fs.existsSync(path.join(overlay, 'yutto'))) return env;
  const existing = env.PYTHONPATH || '';
  env.PYTHONPATH = existing ? `${overlay}${path.delimiter}${existing}` : overlay;
  return env;
}

function cleanupStaging() {
  try {
    const userData = app.getPath('userData');
    for (const name of fs.readdirSync(userData)) {
      if (/^yutto-overlay-(staging|previous|retired)-/.test(name)) removeDir(path.join(userData, name));
    }
  } catch (_) { /* ignore */ }
}

module.exports = {
  overlayDir,
  localInfo,
  checkLatest,
  installUpdate,
  rollback,
  applyOverlayToEnv,
  cleanupStaging,
  compareVersions,
  isNewer,
  readDistVersion
};
