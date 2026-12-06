'use strict';

const api = window.yuttoDesktop;
const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const state = {
  settings: null,
  status: null,
  items: [],
  selected: new Set(),
  tasks: new Map(),
  seenSeq: new Set(),
  logFilter: 'all',
  logLines: []
};

const terminalStates = new Set(['completed', 'failed', 'cancelled']);

function addLog(text, level = 'muted') {
  const time = new Date().toLocaleTimeString('zh-CN', { hour12: false });
  state.logLines.push({ time, text, level });
  if (state.logLines.length > 300) state.logLines.shift();
  renderLog();
}

function renderLog() {
  const box = $('log');
  if (!box) return;
  box.innerHTML = '';
  const keep = state.logLines.filter((line) => {
    if (state.logFilter === 'all') return true;
    if (state.logFilter === 'err') return line.level === 'err';
    return line.level === 'out';
  });
  for (const line of keep) {
    const div = document.createElement('div');
    div.className = line.level;
    const stamp = document.createElement('span');
    stamp.className = 'log-time';
    stamp.textContent = `[${line.time}] `;
    div.appendChild(stamp);
    div.appendChild(document.createTextNode(line.text));
    box.appendChild(div);
  }
  box.scrollTop = box.scrollHeight;
}

function fillForm(settings) {
  const fields = [
    'pythonExecutable', 'yuttoExecutable', 'pipIndexUrl', 'ffmpeg', 'downloadRoot', 'tmpRoot', 'authFile',
    'subDirectory', 'danmakuSubdir', 'episodes', 'port', 'jobs', 'maxFetchWorkers', 'maxDownloadWorkers',
    'videoQuality', 'audioQuality', 'videoCodec', 'audioCodec'
  ];
  for (const id of fields) {
    const el = $(id);
    if (!el) continue;
    const key = id === 'subDirectory' ? 'subdirectory' : id;
    if (settings[key] !== undefined) el.value = String(settings[key]);
  }
  for (const key of ['danmaku', 'subtitle', 'cover', 'metadata']) {
    if ($(key)) $(key).checked = Boolean(settings[key]);
  }
}

function collectSettings() {
  const base = state.settings || {};
  const get = (id) => $(id) ? $(id).value.trim() : '';
  const num = (id, fallback) => {
    const value = Number(get(id));
    return Number.isFinite(value) && value > 0 ? value : fallback;
  };
  return {
    ...base,
    pythonExecutable: get('pythonExecutable'),
    yuttoExecutable: get('yuttoExecutable'),
    pipIndexUrl: get('pipIndexUrl') || 'https://pypi.org/simple',
    ffmpeg: get('ffmpeg'),
    downloadRoot: get('downloadRoot'),
    tmpRoot: get('tmpRoot'),
    authFile: get('authFile'),
    subdirectory: get('subDirectory'),
    danmakuSubdir: get('danmakuSubdir'),
    episodes: get('episodes') || '1~-1',
    port: num('port', 11223),
    jobs: num('jobs', 2),
    maxFetchWorkers: num('maxFetchWorkers', 16),
    maxDownloadWorkers: num('maxDownloadWorkers', 16),
    videoQuality: num('videoQuality', 127),
    audioQuality: num('audioQuality', 30251),
    videoCodec: get('videoCodec') || 'avc:copy',
    audioCodec: get('audioCodec') || 'mp4a:copy',
    danmaku: $('danmaku').checked,
    subtitle: $('subtitle').checked,
    cover: $('cover').checked,
    metadata: $('metadata').checked
  };
}

const TEMPLATE_FIELDS = new Set([
  'auto', 'title', 'id', 'aid', 'bvid', 'name', 'username',
  'series_title', 'pubdate', 'download_date', 'owner_uid', 'owner_uname'
]);

function sanitizeDir(value) {
  return String(value || '')
    .trim()
    .replace(/\\/g, '/')
    .replace(/^[A-Za-z]:/, '')
    .replace(/^\/+/, '')
    .split('/')
    .filter((part) => part && part !== '.' && part !== '..')
    .join('/');
}

function unsupportedField(value) {
  const pattern = /\{([A-Za-z_][A-Za-z0-9_]*)(?::[^}]*)?\}/g;
  let match;
  while ((match = pattern.exec(String(value || '')))) {
    if (!TEMPLATE_FIELDS.has(match[1])) return match[1];
  }
  return null;
}

function toSubpathTemplate(dir) {
  const safe = sanitizeDir(dir);
  if (!safe) return '{auto}';
  const bad = unsupportedField(safe);
  if (bad) {
    addLog(`子目录含 yutto 不支持的变量 {${bad}}，已按默认路径下载`, 'err');
    return '{auto}';
  }
  if (safe.endsWith('{name}')) return safe;
  return `${safe}/{name}`;
}

function defaultSubpathTemplate() {
  const configured = sanitizeDir(collectSettings().subdirectory);
  return configured ? toSubpathTemplate(configured) : '{auto}';
}

function dirFromPlannedPath(item) {
  const planned = sanitizeDir(item && item.planned_path);
  const slash = planned.lastIndexOf('/');
  return slash > 0 ? planned.slice(0, slash) : '';
}

function detectItemDir(item) {
  const fromPlan = dirFromPlannedPath(item);
  if (fromPlan) return fromPlan;
  const fallback = sanitizeDir(collectSettings().subdirectory);
  if (fallback) return fallback;
  return sanitizeDir(item && (item.title || item.name || item.uploader)) || '';
}

function suggestBulkDir(items) {
  const dirs = items.map((item) => sanitizeDir(item.dir)).filter(Boolean);
  if (!dirs.length) return '';
  const parts = dirs[0].split('/');
  let depth = 0;
  for (; depth < parts.length; depth += 1) {
    if (!dirs.every((dir) => dir.split('/')[depth] === parts[depth])) break;
  }
  return parts.slice(0, depth).join('/');
}

function refreshDirHint() {
  if (!$('dirHint')) return;
  const chosen = state.items.filter((_, index) => state.selected.has(index));
  if (!chosen.length) {
    $('dirHint').textContent = '';
    return;
  }
  const changed = chosen.filter((item) => item.dir !== item.autoDir).length;
  $('dirHint').textContent = `选中 ${chosen.length} 条 · 已修改 ${changed} 条`;
}

function buildRequest(url, batch, options = {}) {
  const s = collectSettings();
  const [vDownload, vSave = 'copy'] = s.videoCodec.split(':');
  const [aDownload, aSave = 'copy'] = s.audioCodec.split(':');
  return {
    source: { url },
    scope: { batch },
    output: {
      directory: '',
      subpath_template: options.subpathTemplate || defaultSubpathTemplate()
    },
    selection: {
      episodes: s.episodes || '1~-1'
    },
    stream: {
      video_quality: Number(s.videoQuality),
      audio_quality: Number(s.audioQuality),
      video_download_codec: vDownload,
      video_save_codec: vSave,
      audio_download_codec: aDownload,
      audio_save_codec: aSave
    },
    resources: {
      video: true,
      audio: true,
      danmaku: s.danmaku,
      subtitle: s.subtitle,
      cover: s.cover,
      metadata: s.metadata
    },
    network: {
      fetch_workers: Number(s.maxFetchWorkers),
      download_workers: Number(s.maxDownloadWorkers)
    }
  };
}

function formatBytes(value, unit) {
  const n = Number(value) || 0;
  if (unit === 'byte' || unit === 'bytes') {
    if (n > 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MiB`;
    if (n > 1024) return `${(n / 1024).toFixed(1)} KiB`;
    return `${n.toFixed(0)} B`;
  }
  return `${n.toFixed(1)} ${unit || ''}`.trim();
}

function formatSpeed(bytesPerSecond) {
  const n = Number(bytesPerSecond) || 0;
  if (n >= 1024 * 1024) return `${(n / 1024 / 1024).toFixed(2)} MB/s`;
  if (n >= 1024) return `${(n / 1024).toFixed(1)} KiB/s`;
  return `${n.toFixed(0)} B/s`;
}

function formatDuration(seconds) {
  const n = Number(seconds) || 0;
  if (!n) return '-';
  const m = Math.floor(n / 60);
  const s = Math.floor(n % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

async function call(method, params, silent = false) {
  try {
    const res = await api.call(method, params || {});
    if (!res || !res.ok) {
      if (!silent) addLog(`${method} 失败：${res?.error || '未知错误'}`, 'err');
      return null;
    }
    return res.result;
  } catch (error) {
    if (!silent) addLog(`${method} 失败：${error.message}`, 'err');
    return null;
  }
}

async function ensureRunning() {
  // The cached status can lag behind a dropped connection. Ask the main
  // process for the authoritative state before every resolve/download.
  try {
    const fresh = await api.getStatus();
    if (fresh) {
      state.status = fresh;
      renderStatus();
    }
  } catch (_) { /* fall back to the cached status */ }
  if (state.status && state.status.state === 'running') return true;
  addLog('服务未运行，请点击左侧「启动服务」', 'err');
  return false;
}

function renderStatus() {
  const status = state.status || { state: 'stopped', detail: '服务未启动' };
  const state$ = status.state || 'stopped';
  const dot = $('statusDot');
  if (dot) dot.className = `status-dot ${state$}`;
  const badge = $('statusBadge');
  badge.className = `status-text ${state$}`;
  const labels = { stopped: '未运行', starting: '启动中', running: '运行中', error: '错误' };
  badge.textContent = labels[state$] || state$;
  $('statusDetail').textContent = status.detail || '';
  $('version').textContent = status.version ? `v${status.version}` : '';
  $('startBtn').disabled = state$ === 'running' || state$ === 'starting';
  $('stopBtn').disabled = state$ !== 'running';
  $('resolveBtn').disabled = state$ !== 'running';
  $('downloadBtn').disabled = state$ !== 'running';
}

function renderItems() {
  const box = $('items');
  box.innerHTML = '';
  if (!state.items.length) {
    box.innerHTML = '<div class="empty">解析后，分集会显示在这里</div>';
    $('downloadBar').classList.add('hidden');
    refreshDirHint();
    return;
  }
  const list = document.createElement('div');
  list.className = 'list';
  state.items.forEach((item, index) => {
    const row = document.createElement('div');
    row.className = 'item';
    const check = document.createElement('input');
    check.type = 'checkbox';
    check.checked = state.selected.has(index);
    check.addEventListener('change', () => {
      if (check.checked) state.selected.add(index);
      else state.selected.delete(index);
      $('selectedCount').textContent = `${state.selected.size} / ${state.items.length}`;
      refreshDirHint();
    });
    const main = document.createElement('div');
    const title = document.createElement('div');
    title.className = 'title';
    title.textContent = item.name || item.title || `条目 ${index + 1}`;
    const meta = document.createElement('div');
    meta.className = 'meta';
    meta.textContent = [item.uploader, item.planned_path].filter(Boolean).join(' · ');
    main.appendChild(title);
    main.appendChild(meta);

    const dirRow = document.createElement('div');
    dirRow.className = 'dir-row';
    const dirLabel = document.createElement('span');
    dirLabel.className = 'dir-label';
    dirLabel.textContent = '子目录';
    const dirInput = document.createElement('input');
    dirInput.type = 'text';
    dirInput.className = 'dir-input';
    dirInput.value = item.dir || '';
    dirInput.placeholder = '（根目录）';
    dirInput.spellcheck = false;
    dirInput.addEventListener('input', () => {
      item.dir = dirInput.value;
      refreshDirHint();
    });
    dirRow.appendChild(dirLabel);
    dirRow.appendChild(dirInput);
    main.appendChild(dirRow);

    const dur = document.createElement('div');
    dur.className = 'dur';
    dur.textContent = formatDuration(item.duration);
    row.appendChild(check);
    row.appendChild(main);
    row.appendChild(dur);
    list.appendChild(row);
  });
  box.appendChild(list);
  $('selectedCount').textContent = `${state.selected.size} / ${state.items.length}`;
  $('downloadBar').classList.remove('hidden');
  refreshDirHint();
}

function renderTasks() {
  const box = $('tasks');
  box.innerHTML = '';
  if (!state.tasks.size) {
    box.innerHTML = '<div class="empty">暂无任务</div>';
    return;
  }
  for (const [id, task] of state.tasks) {
    const row = document.createElement('div');
    row.className = 'task';
    const head = document.createElement('div');
    head.className = 'task-head';
    const idEl = document.createElement('span');
    idEl.className = 'id';
    idEl.textContent = id.slice(0, 8);
    const label = document.createElement('span');
    label.textContent = task.label || task.kind || '任务';
    label.style.overflow = 'hidden';
    label.style.textOverflow = 'ellipsis';
    label.style.whiteSpace = 'nowrap';
    const stateEl = document.createElement('span');
    stateEl.className = `state ${task.state || ''}`;
    stateEl.textContent = task.state || '-';
    head.appendChild(idEl);
    head.appendChild(label);
    head.appendChild(stateEl);
    row.appendChild(head);

    const body = document.createElement('div');
    body.className = 'task-body';
    const progress = task.progress;
    if (progress && progress.total) {
      const ratio = Math.min(100, (Number(progress.current) / Number(progress.total)) * 100);
      body.textContent = `${progress.phase || '下载'} ${formatBytes(progress.current, progress.unit)} / ${formatBytes(progress.total, progress.unit)} · ${formatSpeed(progress.speed_per_second)}`;
      const bar = document.createElement('div');
      bar.className = 'progress';
      const fill = document.createElement('div');
      fill.style.width = `${ratio}%`;
      bar.appendChild(fill);
      row.appendChild(body);
      row.appendChild(bar);
    } else {
      body.textContent = task.error ? task.error.message : (task.url || '');
      row.appendChild(body);
    }
    if (!terminalStates.has(task.state)) {
      const cancel = document.createElement('button');
      cancel.className = 'danger';
      cancel.style.marginTop = '8px';
      cancel.textContent = '取消';
      cancel.addEventListener('click', () => cancelTask(id));
      row.appendChild(cancel);
    }
    box.appendChild(row);
  }
}

function handleTaskEvent(event) {
  if (!event || event.seq === undefined) return;
  if (state.seenSeq.has(event.seq)) return;
  state.seenSeq.add(event.seq);
  if (state.seenSeq.size > 5000) state.seenSeq.clear();
  const id = event.task_id;
  const task = state.tasks.get(id) || { task_id: id, state: event.state };
  task.state = event.state || task.state;
  if (event.kind === 'progress' && event.data) {
    task.progress = event.data;
  }
  if (event.data && event.data.item !== undefined) {
    task.item = event.data.item;
  }
  if (event.kind === 'artifact_created' && event.data && event.data.path) {
    addLog(`产物：${event.data.path}`);
  }
  if (event.kind === 'stage' && event.data && event.data.name) {
    task.stage = event.data.name;
  }
  state.tasks.set(id, task);
  renderTasks();
}

async function cancelTask(id) {
  const snap = await call('task.cancel', { task_id: id });
  if (snap) {
    state.tasks.set(id, { ...state.tasks.get(id), ...snap });
    renderTasks();
  }
}

async function waitTask(id, label) {
  const started = Date.now();
  while (Date.now() - started < 10 * 60 * 1000) {
    const snap = await call('task.get', { task_id: id });
    if (!snap) return null;
    state.tasks.set(id, { ...state.tasks.get(id), ...snap, label });
    renderTasks();
    if (terminalStates.has(snap.state)) return snap;
    await sleep(600);
  }
  addLog(`任务 ${id.slice(0, 8)} 等待超时`, 'err');
  return null;
}

async function startResolve() {
  if (!(await ensureRunning())) return;
  const url = $('url').value.trim();
  if (!url) {
    addLog('请输入 B 站链接', 'err');
    return;
  }
  const request = buildRequest(url, $('batch').checked);
  const snap = await call('resolve.start', { request });
  if (!snap) return;
  state.tasks.set(snap.task_id, { task_id: snap.task_id, kind: 'resolve', state: snap.state, label: `解析 ${url}` });
  const replay = await call('task.subscribe', { task_id: snap.task_id, after_seq: 0 });
  if (replay && Array.isArray(replay.events)) replay.events.forEach(handleTaskEvent);
  addLog(`解析任务已提交：${snap.task_id.slice(0, 8)}`);
  const done = await waitTask(snap.task_id, `解析 ${url}`);
  if (!done) return;
  if (done.state === 'completed' && done.result && Array.isArray(done.result.items)) {
    state.items = done.result.items.map((item) => {
      const autoDir = detectItemDir(item);
      return { ...item, autoDir, dir: autoDir };
    });
    state.selected = new Set(state.items.map((_, index) => index));
    $('subDirBulk').value = suggestBulkDir(state.items);
    renderItems();
    addLog(`解析完成，共 ${state.items.length} 条；子目录已自动识别，可直接修改`);
  } else if (done.error) {
    addLog(`解析失败：${done.error.message}`, 'err');
  }
}

async function startDownload() {
  if (!(await ensureRunning())) return;
  const chosen = state.items.filter((_, index) => state.selected.has(index));
  if (!chosen.length) {
    addLog('请先解析并勾选要下载的分集', 'err');
    return;
  }
  addLog(`提交 ${chosen.length} 个下载任务`);
  for (const item of chosen) {
    const request = buildRequest(item.url, false, { subpathTemplate: toSubpathTemplate(item.dir) });
    const snap = await call('download.start', { request });
    if (!snap) continue;
    state.tasks.set(snap.task_id, { task_id: snap.task_id, kind: 'download', state: snap.state, label: item.name || item.title || item.url });
    const replay = await call('task.subscribe', { task_id: snap.task_id, after_seq: 0 });
    if (replay && Array.isArray(replay.events)) replay.events.forEach(handleTaskEvent);
    waitTask(snap.task_id, item.name || item.title || item.url).then((done) => {
      if (!done) return;
      if (done.state === 'completed') addLog(`下载完成：${item.name || item.url}`);
      if (done.error) addLog(`下载失败：${done.error.message}`, 'err');
    });
  }
}

async function refreshTaskList() {
  // Background poll: stay quiet when the service is not running, and do not
  // spam the log if the connection drops between two polls.
  if (!state.status || state.status.state !== 'running') return;
  const list = await call('task.list', { offset: 0, limit: 100 }, true);
  if (!list || !Array.isArray(list.tasks)) return;
  for (const summary of list.tasks) {
    const existing = state.tasks.get(summary.task_id);
    state.tasks.set(summary.task_id, { ...existing, ...summary, label: existing && existing.label ? existing.label : summary.url });
  }
  renderTasks();
}

async function saveSettings() {
  const next = collectSettings();
  state.settings = await api.saveSettings(next);
  addLog('设置已保存，重启服务后生效');
}

async function startServer() {
  addLog('正在启动 yutto serve…');
  try {
    await api.startServer();
  } catch (error) {
    addLog(`启动失败：${error.message}`, 'err');
  }
}

async function stopServer() {
  await api.stopServer();
  addLog('服务已停止');
}

async function openDownloadDir() {
  const target = collectSettings().downloadRoot;
  const result = await api.openPath(target);
  if (result) addLog(`打开目录失败：${result}`, 'err');
}

function applyBulkDir() {
  if (!state.items.length) {
    addLog('请先解析链接', 'err');
    return;
  }
  if (!state.selected.size) {
    addLog('请先勾选要应用的分集', 'err');
    return;
  }
  const value = sanitizeDir($('subDirBulk').value);
  state.items.forEach((item, index) => {
    if (state.selected.has(index)) item.dir = value;
  });
  renderItems();
  addLog(`已将 ${state.selected.size} 条的子目录设为：${value || '（根目录）'}`);
}

function redetectDirs() {
  if (!state.items.length) {
    addLog('请先解析链接', 'err');
    return;
  }
  state.items.forEach((item) => {
    const autoDir = detectItemDir(item);
    item.autoDir = autoDir;
    item.dir = autoDir;
  });
  $('subDirBulk').value = suggestBulkDir(state.items);
  renderItems();
  addLog('已按解析结果重新识别子目录');
}

function refreshBatchHint() {
  const isBatch = $('batch').checked;
  $('batchHint').textContent = isBatch
    ? '批量：按选集范围展开全部分 P'
    : '未勾选批量：只解析当前 ?p= 分 P（默认 p=1）';
}

function autoBatchFromUrl() {
  const url = $('url').value.trim();
  const isUgc = /(?:^|\/\/)(?:[a-z0-9-]+\.)?bilibili\.com\/video\/(?:av\d+|bv\w+)/i.test(url)
    || /(?:^|\/\/)(?:www\.)?b23\.tv\//i.test(url);
  const hasPage = /[?&]p=\d+/.test(url);
  if (isUgc && !hasPage) $('batch').checked = true;
  refreshBatchHint();
}

function applyTheme(theme) {
  const value = theme === 'dark' ? 'dark' : 'light';
  document.documentElement.setAttribute('data-theme', value);
  for (const btn of document.querySelectorAll('.theme-option')) {
    btn.classList.toggle('active', btn.dataset.theme === value);
  }
}

function openDrawer(tab) {
  $('drawer').classList.remove('hidden');
  $('drawerMask').classList.remove('hidden');
  switchTab(tab);
}

function closeDrawer() {
  $('drawer').classList.add('hidden');
  $('drawerMask').classList.add('hidden');
}

function switchTab(tab) {
  for (const t of document.querySelectorAll('.tab')) {
    t.classList.toggle('active', t.dataset.tab === tab);
  }
  for (const p of document.querySelectorAll('.tab-panel')) {
    p.classList.toggle('hidden', p.dataset.panel !== tab);
  }
  if (tab === 'logs') renderLog();
}

function setVersionHint(text, kind = '') {
  const el = $('versionHint');
  el.textContent = text || '';
  el.className = `version-hint ${kind || ''}`.trim();
}

async function refreshLocalVersion() {
  try {
    const info = await api.getLocalVersion();
    $('versionCurrent').textContent = info.current || '未知';
    $('versionBuiltin').textContent = info.builtin || '未知';
    $('versionLatest').textContent = '点击检查';
    setVersionHint('');
    const overlay = Boolean(info.overlay);
    $('versionSource').textContent = overlay ? `已更新到 ${info.overlay}` : '内置版本';
    $('versionSource').className = `version-source ${overlay ? 'updated' : ''}`.trim();
    $('rollbackYuttoBtn').classList.toggle('hidden', !overlay);
    $('updateYuttoBtn').classList.add('hidden');
  } catch (error) {
    setVersionHint(`读取版本失败：${error.message}`, 'warn');
  }
}

async function checkForUpdate() {
  setVersionHint('正在检查 PyPI…');
  $('checkUpdateBtn').disabled = true;
  try {
    const result = await api.checkUpdate();
    if (!result.ok) {
      $('versionLatest').textContent = '检查失败';
      setVersionHint(result.error, 'warn');
      $('updateYuttoBtn').classList.add('hidden');
      return;
    }
    $('versionLatest').textContent = result.latest;
    if (result.hasUpdate) {
      setVersionHint(`发现新版本 ${result.latest}，可一键更新。`, 'info');
      $('updateYuttoBtn').textContent = `更新到 ${result.latest}`;
      $('updateYuttoBtn').classList.remove('hidden');
    } else {
      setVersionHint('已是最新版本。', 'ok');
      $('updateYuttoBtn').classList.add('hidden');
    }
  } catch (error) {
    setVersionHint(`检查失败：${error.message}`, 'warn');
  } finally {
    $('checkUpdateBtn').disabled = false;
  }
}

async function doUpdateYutto() {
  const version = $('versionLatest').textContent.trim();
  if (!version || version === '点击检查' || version === '检查失败') {
    await checkForUpdate();
    return;
  }
  if (!window.confirm(`将 yutto 更新到 ${version}？\n\n服务会短暂停止并自动重启；更新装到用户目录，可随时恢复内置版本。`)) return;
  $('updateYuttoBtn').disabled = true;
  setVersionHint(`正在更新到 ${version}，请稍候…`);
  addLog(`开始更新 yutto 到 ${version}…`);
  try {
    const result = await api.updateYutto(version);
    if (!result.ok) {
      setVersionHint(`更新失败：${result.error}`, 'warn');
      addLog(`更新失败：${result.error}`, 'err');
      return;
    }
    setVersionHint(`已更新到 ${result.version}${result.restarted ? '，服务已重启' : '，下次启动服务生效'}。`, 'ok');
    addLog(`yutto 已更新到 ${result.version}`);
    await refreshLocalVersion();
  } catch (error) {
    setVersionHint(`更新失败：${error.message}`, 'warn');
  } finally {
    $('updateYuttoBtn').disabled = false;
  }
}

async function doRollbackYutto() {
  if (!window.confirm('恢复内置 yutto 版本？已下载到用户目录的更新会被删除。')) return;
  $('rollbackYuttoBtn').disabled = true;
  setVersionHint('正在恢复内置版本…');
  try {
    const result = await api.rollbackYutto();
    setVersionHint(`已恢复内置版本 ${result.version || ''}${result.restarted ? '，服务已重启' : '，下次启动服务生效'}。`, 'ok');
    addLog('已恢复内置 yutto 版本');
    await refreshLocalVersion();
  } catch (error) {
    setVersionHint(`恢复失败：${error.message}`, 'warn');
  } finally {
    $('rollbackYuttoBtn').disabled = false;
  }
}

function bindEvents() {
  $('checkUpdateBtn').addEventListener('click', checkForUpdate);
  $('updateYuttoBtn').addEventListener('click', doUpdateYutto);
  $('rollbackYuttoBtn').addEventListener('click', doRollbackYutto);
  $('settingsBtn').addEventListener('click', () => openDrawer('settings'));
  $('helpBtn').addEventListener('click', () => openDrawer('help'));
  $('logQuickBtn').addEventListener('click', () => openDrawer('logs'));
  $('drawerCloseBtn').addEventListener('click', closeDrawer);
  $('drawerMask').addEventListener('click', closeDrawer);
  for (const tab of document.querySelectorAll('.tab')) {
    tab.addEventListener('click', () => switchTab(tab.dataset.tab));
  }
  for (const btn of document.querySelectorAll('.theme-option')) {
    btn.addEventListener('click', () => {
      applyTheme(btn.dataset.theme);
      const next = { ...(state.settings || {}), theme: btn.dataset.theme };
      state.settings = next;
      api.saveSettings(next);
    });
  }
  for (const filter of document.querySelectorAll('.log-filter')) {
    filter.addEventListener('click', () => {
      state.logFilter = filter.dataset.level;
      for (const f of document.querySelectorAll('.log-filter')) {
        f.classList.toggle('active', f === filter);
      }
      renderLog();
    });
  }
  $('copyLogBtn').addEventListener('click', async () => {
    const text = state.logLines.map((l) => `[${l.time}] ${l.text}`).join('\n');
    try {
      await navigator.clipboard.writeText(text);
      addLog('日志已复制', 'out');
    } catch (_) {
      addLog('复制失败，请手动选择', 'err');
    }
  });
  $('clearLogBtn').addEventListener('click', () => {
    state.logLines = [];
    renderLog();
  });

  $('saveBtn').addEventListener('click', saveSettings);
  $('startBtn').addEventListener('click', startServer);
  $('stopBtn').addEventListener('click', stopServer);
  $('openDirBtn').addEventListener('click', openDownloadDir);
  $('quitBtn').addEventListener('click', () => {
    if (confirm('退出后正在进行的下载会停止，确定退出吗？')) api.quit();
  });
  $('resolveBtn').addEventListener('click', startResolve);
  $('downloadBtn').addEventListener('click', startDownload);
  $('applyDirBtn').addEventListener('click', applyBulkDir);
  $('redetectDirBtn').addEventListener('click', redetectDirs);
  $('selectAllBtn').addEventListener('click', () => {
    state.selected = new Set(state.items.map((_, index) => index));
    renderItems();
  });
  $('selectNoneBtn').addEventListener('click', () => {
    state.selected.clear();
    renderItems();
  });
  $('url').addEventListener('input', autoBatchFromUrl);
  $('url').addEventListener('change', autoBatchFromUrl);
  $('batch').addEventListener('change', refreshBatchHint);
  $('url').addEventListener('keydown', (event) => {
    if (event.key === 'Enter') startResolve();
  });

  api.onStatus((status) => {
    state.status = status;
    renderStatus();
  });
  api.onLog((line) => addLog(line.text, line.level));
  api.onTaskEvent(handleTaskEvent);
}

async function init() {
  bindEvents();
  state.settings = await api.getSettings();
  fillForm(state.settings);
  applyTheme(state.settings && state.settings.theme);
  autoBatchFromUrl();
  state.status = await api.getStatus();
  renderStatus();
  renderItems();
  renderTasks();
  addLog('就绪。设置确认后点击「启动服务」，再输入 B 站链接解析。');
  refreshLocalVersion();
  setInterval(refreshTaskList, 2000);
}

init();
