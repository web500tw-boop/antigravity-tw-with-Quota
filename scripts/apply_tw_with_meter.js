'use strict';

/**
 * Antigravity 台灣繁體中文 (antigravity2-TW) + 右上角儀表 (Context Meter) 共存一鍵安裝腳本
 *
 * 設計原則：
 * 1. 先以乾淨官方英文原版 app.asar 為基底，於暫存區套用 antigravity2-TW (--tw)，
 *    完整繁體化主介面、設定頁、原生選單、系統匣與 Sidecar 面板（不含背景守護）。
 * 2. 接著疊加安裝 antigravity-context-viewer，僅啟用 meter 模組並關閉內建 chinese 模組，
 *    避免簡中與繁中兩套 DOM 翻譯引擎互相衝突。
 * 3. 自動將 Context Meter 面板語言 (panelLanguage) 設定為 zh-TW，達成全介面與儀表設定皆繁體中文。
 * 4. 支援 --dry-run 模式：於隔離暫存目錄執行完整流程與驗證，完全不觸碰本機真實 Antigravity 與設定檔。
 */

const fs = require('fs');
const path = require('path');
const os = require('os');
const vm = require('vm');
const crypto = require('crypto');
const childProcess = require('child_process');

const WORKSPACE_ROOT = path.resolve(__dirname, '..');
const TW_DIR = path.join(WORKSPACE_ROOT, 'antigravity2-TW');
const CV_DIR = path.join(WORKSPACE_ROOT, 'antigravity-context-viewer');

const { readAsarLayout } = require(path.join(TW_DIR, 'src', 'asar_patcher.js'));
const { loadModulesConfig, saveModulesConfig } = require(path.join(CV_DIR, 'modules-config.js'));
const { install: installContextViewer } = require(path.join(CV_DIR, 'install.js'));
const { savePluginSettings, getPluginSettings } = require(path.join(CV_DIR, 'meter-collector.js'));
const { findAsarPath, getStateDir } = require(path.join(CV_DIR, 'asar-engine.js'));
const { setupRunLogger } = require('./run_logger');

const MARKERS = {
  TW_META: 'ANTIGRAVITY L10N META',
  TW_FLAG: 'const USE_TW = true;',
  TW_ISOLATION: '#ag-context-meter',
  TW_MENU: 'MENU TRANSLATION START',
  TW_MENU_TERM: '命令選擇區',
  TW_SIDECAR: 'SIDECAR TRANSLATION START',
  CV_METER_UTILS: '// --- Antigravity Context Meter utils Injection Start ---',
  CV_METER_PRELOAD: '// --- Antigravity Context Meter preload Injection Start ---',
  CV_CHINESE_PRELOAD: '// --- Antigravity Chinese Localization Injection Start ---',
  CV_MAIN_FUNC: 'installContextMeter',
};

function parseArgs(argv) {
  const args = {
    dryRun: false,
    dryRunDir: null,
    dryRunSourceAsar: null,
    noKill: false,
    keepDryRun: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run') args.dryRun = true;
    else if (a === '--no-kill') args.noKill = true;
    else if (a === '--keep-dry-run') args.keepDryRun = true;
    else if (a === '--help' || a === '-h') args.help = true;
    else if (a === '--dry-run-dir' && argv[i + 1]) args.dryRunDir = path.resolve(argv[++i]);
    else if (a === '--source-asar' && argv[i + 1]) args.dryRunSourceAsar = path.resolve(argv[++i]);
  }
  return args;
}

function printHelp() {
  console.log([
    '用法: node scripts/apply_tw_with_meter.js [選項]',
    '',
    '選項:',
    '  --dry-run            在隔離暫存目錄模擬完整安裝與驗證，絕不修改真實 Antigravity 或設定檔',
    '  --dry-run-dir <dir>  指定 --dry-run 使用的暫存目錄（預設建立於 os.tmpdir()）',
    '  --source-asar <path> 指定 --dry-run 要模擬的初始目標 app.asar（例如測試二次/舊版升級情境）',
    '  --keep-dry-run       --dry-run 結束後保留暫存目錄供檢查',
    '  --no-kill            跳過自動關閉 Antigravity.exe 的步驟',
    '  --help, -h           顯示此說明',
  ].join('\n'));
}

function checkNodeVersion() {
  const parts = String(process.versions.node || '0.0.0').split('.').map(Number);
  if (parts[0] < 22 || (parts[0] === 22 && parts[1] < 12)) {
    throw new Error(`目前 Node.js 版本為 ${process.versions.node}，需要 >= 22.12.0。請先升級 Node.js。`);
  }
}

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

function readAsarFileText(asarPath, relPath) {
  const layout = readAsarLayout(asarPath);
  const entry = layout.files.get(relPath);
  if (!entry || !entry.body) return null;
  return entry.body.toString('utf8');
}

function inspectAsarProfile(asarPath) {
  if (!asarPath || !fs.existsSync(asarPath)) {
    return { valid: false, reason: '檔案不存在' };
  }
  try {
    const layout = readAsarLayout(asarPath);
    const pkgEntry = layout.files.get('package.json');
    const utilsEntry = layout.files.get('dist/utils.js');
    const preloadEntry = layout.files.get('dist/preload.js');
    const menuEntry = layout.files.get('dist/menu.js');
    if (!pkgEntry || !utilsEntry || !preloadEntry) {
      return { valid: false, reason: '缺少必要檔案 (package.json / dist/utils.js / dist/preload.js)' };
    }
    const pkg = JSON.parse(pkgEntry.body.toString('utf8'));
    const utils = utilsEntry.body.toString('utf8');
    const preload = preloadEntry.body.toString('utf8');
    const menu = menuEntry && menuEntry.body ? menuEntry.body.toString('utf8') : '';

    const hasTw = preload.includes(MARKERS.TW_META) || utils.includes(MARKERS.TW_SIDECAR) || menu.includes(MARKERS.TW_MENU);
    const hasMeter = utils.includes(MARKERS.CV_METER_UTILS) || utils.includes(MARKERS.CV_MAIN_FUNC) || preload.includes(MARKERS.CV_METER_PRELOAD) || layout.files.has('dist/meter-main.js');
    const hasCvChinese = preload.includes(MARKERS.CV_CHINESE_PRELOAD);
    const isClean = !hasTw && !hasMeter && !hasCvChinese;

    return {
      valid: true,
      version: String(pkg.version || '').trim(),
      hasTw,
      hasMeter,
      hasCvChinese,
      isClean,
      fileCount: layout.files.size,
      layout,
      utils,
      preload,
      menu,
    };
  } catch (err) {
    return { valid: false, reason: err.message };
  }
}

function detectAntigravityWatchers() {
  const found = [];
  if (process.platform === 'win32') {
    const taskNames = ['AntigravityLocalizationWatcher', 'Antigravity Localization Watcher', 'AntigravityAutoLocalize'];
    for (const name of taskNames) {
      try {
        const res = childProcess.spawnSync('schtasks', ['/Query', '/TN', name], { encoding: 'utf8', stdio: 'pipe' });
        if (res.status === 0) found.push(name);
      } catch { }
    }
    return found;
  }
  if (process.platform === 'darwin') {
    const plistCandidates = [
      path.join(os.homedir(), 'Library', 'LaunchAgents', 'com.antigravity.autolocalize.plist'),
      '/Library/LaunchDaemons/com.antigravity.autolocalize.plist',
    ];
    for (const p of plistCandidates) {
      try {
        if (fs.existsSync(p)) found.push(p);
      } catch { }
    }
  }
  return found;
}

function isAntigravityRunning() {
  if (process.platform === 'win32') {
    try {
      const out = childProcess.execSync('tasklist /fi "imagename eq Antigravity.exe" /nh', { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
      return out.toLowerCase().includes('antigravity.exe');
    } catch {
      return false;
    }
  }
  if (process.platform === 'darwin') {
    try {
      const res = childProcess.spawnSync('/usr/bin/pgrep', ['-x', 'Antigravity'], { stdio: 'ignore' });
      return res.status === 0;
    } catch {
      return false;
    }
  }
  return false;
}

function sleepSync(ms) {
  const buf = new SharedArrayBuffer(4);
  const arr = new Int32Array(buf);
  Atomics.wait(arr, 0, 0, ms);
}

function closeAntigravityProcesses() {
  if (process.platform === 'darwin') {
    console.log('[步驟] 偵測到 Antigravity 正在執行，正在嘗試安全退出...');
    try { childProcess.spawnSync('/usr/bin/osascript', ['-e', 'tell application "Antigravity" to quit'], { stdio: 'ignore' }); } catch { }
    for (let i = 0; i < 15; i++) {
      sleepSync(300);
      if (!isAntigravityRunning()) break;
    }
    if (isAntigravityRunning()) {
      try { childProcess.spawnSync('/usr/bin/pkill', ['-x', 'Antigravity'], { stdio: 'ignore' }); } catch { }
      for (let i = 0; i < 10; i++) {
        sleepSync(300);
        if (!isAntigravityRunning()) break;
      }
    }
    if (isAntigravityRunning()) {
      throw new Error('無法自動關閉 Antigravity，請手動按 Cmd+Q 完全退出 Antigravity 後再重試。');
    }
    return;
  }
  console.log('[步驟] 偵測到 Antigravity.exe 正在執行，正在關閉以解除檔案鎖...');
  try { childProcess.execSync('taskkill /im Antigravity.exe >nul 2>nul'); } catch { }
  for (let i = 0; i < 10; i++) {
    sleepSync(300);
    if (!isAntigravityRunning()) break;
  }
  if (isAntigravityRunning()) {
    try { childProcess.execSync('taskkill /f /im Antigravity.exe /t >nul 2>nul'); } catch { }
    for (let i = 0; i < 10; i++) {
      sleepSync(300);
      if (!isAntigravityRunning()) break;
    }
  }
  if (isAntigravityRunning()) {
    throw new Error('無法自動關閉 Antigravity.exe，請手動完全退出 Antigravity（包含系統匣圖示）後再重試。');
  }
}

function resolveMacPlistPath(resDir) {
  if (process.platform !== 'darwin') return null;
  const resolved = path.resolve(resDir);
  if (path.basename(resolved) === 'Resources' && path.basename(path.dirname(resolved)) === 'Contents') {
    const plistPath = path.join(path.dirname(resolved), 'Info.plist');
    if (fs.existsSync(plistPath)) return plistPath;
  }
  return null;
}

function resolveMacAppBundlePath(resDir) {
  const plistPath = resolveMacPlistPath(resDir);
  if (!plistPath) return null;
  const bundlePath = path.dirname(path.dirname(plistPath));
  return bundlePath.endsWith('.app') ? bundlePath : null;
}

function peekDefaultStateDir() {
  if (process.env.AG_METER_STATE_DIR) {
    return path.resolve(process.env.AG_METER_STATE_DIR);
  }
  const home = os.homedir();
  const base = process.platform === 'win32'
    ? (process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'))
    : process.platform === 'darwin'
      ? path.join(home, 'Library', 'Application Support')
      : (process.env.XDG_STATE_HOME || path.join(home, '.local', 'state'));
  return path.join(base, 'AntigravityContextMeter');
}

function assertTargetWriteAccess(targetResDir, macPlistPath = null) {
  const dirsToProbe = [targetResDir];
  if (macPlistPath) {
    const contentsDir = path.dirname(macPlistPath);
    if (path.resolve(contentsDir) !== path.resolve(targetResDir)) {
      dirsToProbe.push(contentsDir);
    }
  }
  for (const dir of dirsToProbe) {
    const probePath = path.join(dir, `.ag_write_probe_${process.pid}_${Date.now()}`);
    try {
      const fd = fs.openSync(probePath, 'wx');
      fs.closeSync(fd);
      fs.unlinkSync(probePath);
    } catch (err) {
      try { if (fs.existsSync(probePath)) fs.unlinkSync(probePath); } catch { }
      if (process.platform === 'darwin' && (err.code === 'EPERM' || err.code === 'EACCES')) {
        const appBundle = resolveMacAppBundlePath(targetResDir) || '/Applications/Antigravity.app';
        throw new Error(
          `沒有寫入 ${appBundle} 的權限 (${err.code})。\n` +
          'macOS 13 起，請前往「系統設定 → 隱私權與安全性 → App 管理」，為目前使用的終端機（例如 終端機 / iTerm2）開啟權限，重新開啟終端機後再執行一次。\n' +
          '（本次尚未改動任何 Antigravity 檔案）'
        );
      }
      if (process.platform === 'win32' && (err.code === 'EPERM' || err.code === 'EACCES')) {
        throw new Error(
          `沒有寫入 ${dir} 的權限 (${err.code})，請以「系統管理員身分」重新執行終端機或 .bat 批次檔。\n` +
          '（本次尚未改動任何 Antigravity 檔案）'
        );
      }
      throw new Error(`無法寫入目標目錄 (${dir})：${err.message}`);
    }
  }
}

function computeAsarHeaderSha256(asarPath) {
  const buf = fs.readFileSync(asarPath);
  if (buf.length < 16) {
    throw new Error(`ASAR 檔案過小，無法計算標頭雜湊：${asarPath}`);
  }
  const headerStrSize = buf.readUInt32LE(12);
  if (16 + headerStrSize > buf.length) {
    throw new Error(`ASAR 標頭長度異常 (${headerStrSize})：${asarPath}`);
  }
  return crypto.createHash('sha256').update(buf.subarray(16, 16 + headerStrSize)).digest('hex');
}

function verifyMacAsarIntegrity(targetAsar, macPlistPath) {
  if (!macPlistPath || !fs.existsSync(macPlistPath)) return { skipped: true };
  const plistContent = fs.readFileSync(macPlistPath, 'utf8');
  if (!plistContent.includes('ElectronAsarIntegrity')) {
    return { skipped: true };
  }
  const integrityRegex = /<key>ElectronAsarIntegrity<\/key>[\s\S]*?<key>Resources\/app\.asar<\/key>[\s\S]*?<key>hash<\/key>\s*<string>([a-fA-F0-9]{64})<\/string>/;
  const match = plistContent.match(integrityRegex);
  if (!match) {
    throw new Error(`無法從 ${macPlistPath} 解析 ElectronAsarIntegrity 的 Resources/app.asar SHA-256 雜湊值。`);
  }
  const recordedHash = match[1].toLowerCase();
  const actualHash = computeAsarHeaderSha256(targetAsar).toLowerCase();
  if (recordedHash !== actualHash) {
    throw new Error(
      `macOS Info.plist ElectronAsarIntegrity 雜湊驗證不符！\n` +
      `  Info.plist 記錄值：${recordedHash}\n` +
      `  實際 app.asar 標頭：${actualHash}`
    );
  }
  return { skipped: false, hash: actualHash };
}

function verifyMacCodeSignature(appBundlePath) {
  if (!appBundlePath || !fs.existsSync(appBundlePath)) return;
  const res = childProcess.spawnSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', appBundlePath], {
    encoding: 'utf8',
    stdio: 'pipe',
  });
  if (res.status !== 0) {
    const detail = String(res.stderr || res.stdout || '').trim();
    throw new Error(`macOS codesign 驗證失敗 (${appBundlePath})：${detail || `exit=${res.status}`}`);
  }
}

function findCleanBaseAsar(targetAsar, stateDir, extraSearchDirs = []) {
  const targetInfo = inspectAsarProfile(targetAsar);
  if (!targetInfo.valid) {
    throw new Error(`目標 app.asar 無法讀取 (${targetAsar})：${targetInfo.reason}`);
  }
  const targetVersion = targetInfo.version;
  const targetKey = crypto.createHash('sha256').update(path.resolve(targetAsar)).digest('hex').slice(0, 8);
  const resDir = path.dirname(targetAsar);

  const candidates = [];
  if (targetInfo.isClean) {
    candidates.push({ label: '目前目標 app.asar（本身即為乾淨官方版）', path: targetAsar });
  }
  candidates.push({ label: 'resources\\app.asar.bak', path: path.join(resDir, 'app.asar.bak') });
  candidates.push({ label: `ContextMeter 基準備份 (app-${targetVersion}-${targetKey}-base.asar)`, path: path.join(stateDir, 'backups', `app-${targetVersion}-${targetKey}-base.asar`) });

  const realStateDir = peekDefaultStateDir();
  if (path.resolve(realStateDir) !== path.resolve(stateDir)) {
    const realBackupDir = path.join(realStateDir, 'backups');
    try {
      if (fs.existsSync(realBackupDir)) {
        for (const f of fs.readdirSync(realBackupDir)) {
          if (f.startsWith(`app-${targetVersion}-`) && f.endsWith('-base.asar')) {
            candidates.push({ label: `本機真實備份 (${f})`, path: path.join(realBackupDir, f) });
          }
        }
      }
    } catch { }
  }
  const defaultLocalApp = process.platform === 'win32'
    ? (process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'))
    : realStateDir;
  const fallbackBackupDir = process.platform === 'win32'
    ? path.join(defaultLocalApp, 'AntigravityContextMeter', 'backups')
    : path.join(realStateDir, 'backups');
  try {
    if (fs.existsSync(fallbackBackupDir)) {
      for (const f of fs.readdirSync(fallbackBackupDir)) {
        if (f.startsWith(`app-${targetVersion}-`) && f.endsWith('-base.asar')) {
          candidates.push({ label: `系統預設 ContextMeter 備份 (${f})`, path: path.join(fallbackBackupDir, f) });
        }
      }
    }
  } catch { }

  const repoBackupDir = path.join(WORKSPACE_ROOT, 'backups');
  for (const dir of [...extraSearchDirs, repoBackupDir]) {
    try {
      if (dir && fs.existsSync(dir)) {
        for (const f of fs.readdirSync(dir)) {
          if (f.endsWith('.asar')) {
            candidates.push({ label: `額外備份 (${f})`, path: path.join(dir, f) });
          }
        }
      }
    } catch { }
  }

  const seen = new Set();
  for (const cand of candidates) {
    const resolved = path.resolve(cand.path);
    if (seen.has(resolved) || !fs.existsSync(resolved)) continue;
    seen.add(resolved);
    const info = inspectAsarProfile(resolved);
    if (info.valid && info.isClean && info.version === targetVersion) {
      return { path: resolved, label: cand.label, version: info.version };
    }
  }

  throw new Error(
    `找不到符合目前 Antigravity 版本 (v${targetVersion}) 的乾淨官方原版 app.asar 基準檔。\n` +
    '請先執行 Antigravity 官方安裝程式進行修復（或還原官方原版），再重新執行本腳本。'
  );
}

function runAntigravityTwPatch(stageResDir) {
  const inlineCode = [
    "const path = require('path');",
    "const engine = require(path.join(process.argv[1], 'localization_engine.js'));",
    "const ok = engine.install20(process.argv[2], true, true);",
    "if (!ok) process.exit(2);",
  ].join(' ');

  const res = childProcess.spawnSync(
    process.execPath,
    ['-e', inlineCode, TW_DIR, stageResDir, '--tw'],
    {
      cwd: TW_DIR,
      encoding: 'utf8',
      stdio: 'pipe',
    }
  );
  if (res.stdout) process.stdout.write(res.stdout);
  if (res.stderr) process.stderr.write(res.stderr);
  if (res.status !== 0) {
    throw new Error(`antigravity2-TW 繁中化套用失敗 (exit=${res.status})`);
  }
}

function verifyFinalAsar(asarPath) {
  const info = inspectAsarProfile(asarPath);
  if (!info.valid) {
    throw new Error(`最終 app.asar 無法解析：${info.reason}`);
  }

  const checks = [
    ['dist/preload.js 包含 L10N META 標記', info.preload.includes(MARKERS.TW_META)],
    ['dist/preload.js 啟用台灣繁體模式 (USE_TW = true)', info.preload.includes(MARKERS.TW_FLAG)],
    ['dist/preload.js 包含 Context Meter DOM 隔離選擇器', info.preload.includes(MARKERS.TW_ISOLATION)],
    ['dist/preload.js 包含 Context Meter preload 注入', info.preload.includes(MARKERS.CV_METER_PRELOAD)],
    ['dist/preload.js 未注入衝突的簡體漢化模組', !info.preload.includes(MARKERS.CV_CHINESE_PRELOAD)],
    ['dist/utils.js 包含 Sidecar 繁體翻譯掛鉤', info.utils.includes(MARKERS.TW_SIDECAR)],
    ['dist/utils.js 包含 Context Meter utils 注入', info.utils.includes(MARKERS.CV_METER_UTILS)],
    ['dist/menu.js 包含原生選單繁體翻譯', info.menu.includes(MARKERS.TW_MENU) && info.menu.includes(MARKERS.TW_MENU_TERM)],
    ['ASAR 內包含 dist/meter-main.js', info.layout.files.has('dist/meter-main.js')],
    ['ASAR 內包含 dist/meter-renderer.js', info.layout.files.has('dist/meter-renderer.js')],
  ];

  const failed = checks.filter(([, ok]) => !ok).map(([msg]) => msg);
  if (failed.length > 0) {
    throw new Error(`最終 app.asar 驗證失敗：\n- ${failed.join('\n- ')}`);
  }

  // 對最終產出之核心 JS 做語法編譯檢查
  for (const [label, code] of [
    ['dist/utils.js', info.utils],
    ['dist/preload.js', info.preload],
    ['dist/menu.js', info.menu],
  ]) {
    try {
      new vm.Script(code, { filename: label });
    } catch (e) {
      throw new Error(`最終產出 ${label} JavaScript 語法檢查失敗：${e.message}`);
    }
  }

  return info;
}

async function runIntegration(args) {
  checkNodeVersion();

  const isDryRun = Boolean(args.dryRun);
  const originalStateDir = isDryRun ? peekDefaultStateDir() : getStateDir();
  let dryRoot = null;
  let targetAsar;
  let stateDir;
  let agSettingsDir = null;

  if (isDryRun) {
    dryRoot = args.dryRunDir || fs.mkdtempSync(path.join(os.tmpdir(), 'agy-tw-meter-dry-'));
    const dryResDir = path.join(dryRoot, 'app', 'resources');
    stateDir = path.join(dryRoot, 'state');
    agSettingsDir = path.join(dryRoot, 'ag_dir');
    fs.mkdirSync(dryResDir, { recursive: true });
    fs.mkdirSync(stateDir, { recursive: true });
    fs.mkdirSync(agSettingsDir, { recursive: true });

    targetAsar = path.join(dryResDir, 'app.asar');
    if (args.dryRunSourceAsar) {
      fs.copyFileSync(args.dryRunSourceAsar, targetAsar);
    } else {
      const realLive = findAsarPath();
      const cleanReal = findCleanBaseAsar(realLive, originalStateDir, [path.join(originalStateDir, 'backups')]);
      fs.copyFileSync(cleanReal.path, targetAsar);
    }
    // 確保後續呼叫 getStateDir() / savePluginSettings() 都隔離在暫存目錄，絕不觸碰真實環境
    process.env.AG_METER_STATE_DIR = stateDir;
    process.env.AG_DIR = agSettingsDir;
    console.log(`[乾跑模式] 暫存工作目錄: ${dryRoot}`);
  } else {
    targetAsar = findAsarPath();
    stateDir = originalStateDir;
  }

  const targetResDir = path.dirname(targetAsar);
  const macPlistPath = isDryRun ? null : resolveMacPlistPath(targetResDir);
  const macAppBundlePath = isDryRun ? null : resolveMacAppBundlePath(targetResDir);

  if (!isDryRun) {
    // 寫入權限預檢：先確認目標目錄可寫再關閉 Antigravity 或建立快照，避免無權限時誤觸回滾警報
    assertTargetWriteAccess(targetResDir, macPlistPath);
  }

  const watchers = isDryRun ? [] : detectAntigravityWatchers();
  if (watchers.length > 0) {
    console.warn(`[警告] 偵測到 antigravity2-TW 背景守護排程 (${watchers.join(', ')})。請務必卸載背景守護，否則背景定期覆寫 app.asar 會清除右上角儀表！`);
  }

  if (!isDryRun && !args.noKill && isAntigravityRunning()) {
    closeAntigravityProcesses();
  } else if (!isDryRun && args.noKill && isAntigravityRunning()) {
    const procLabel = process.platform === 'darwin' ? 'Antigravity（請按 Cmd+Q 完全退出）' : 'Antigravity.exe';
    throw new Error(`偵測到 ${procLabel} 正在執行且使用了 --no-kill，請先手動完全退出 Antigravity 後再執行。`);
  }

  console.log(`[1/6] 正在定位乾淨官方英文基準 app.asar (目標: ${targetAsar})...`);
  const cleanBase = findCleanBaseAsar(targetAsar, stateDir);
  console.log(`      已找到乾淨基準 (v${cleanBase.version})：${cleanBase.label}`);

  // 建立緊急快照（僅非乾跑或乾跑備份）
  const snapshotDir = path.join(stateDir, 'backups', 'snapshots');
  fs.mkdirSync(snapshotDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const emergencySnapshot = path.join(snapshotDir, `pre-tw-meter-${cleanBase.version}-${stamp}.asar`);
  fs.copyFileSync(targetAsar, emergencySnapshot);
  const cleanBaseCopy = path.join(snapshotDir, `clean-base-${cleanBase.version}-${stamp}.asar`);
  fs.copyFileSync(cleanBase.path, cleanBaseCopy);

  let emergencyPlistSnapshot = null;
  if (macPlistPath) {
    emergencyPlistSnapshot = path.join(snapshotDir, `pre-tw-meter-${cleanBase.version}-${stamp}-Info.plist`);
    fs.copyFileSync(macPlistPath, emergencyPlistSnapshot);
  }

  const stageRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-tw-stage-'));
  const stageResDir = path.join(stageRoot, 'resources');
  fs.mkdirSync(stageResDir, { recursive: true });
  let targetTouched = false;
  let macResignAttempted = false;

  try {
    // 階段一：於暫存目錄以乾淨基準套用 antigravity2-TW (--tw)
    console.log('[2/6] 正在於暫存區套用 antigravity2-TW 台灣繁體中文（含原生選單、系統匣與 DOM 隔離）...');
    const stageAsar = path.join(stageResDir, 'app.asar');
    fs.copyFileSync(cleanBaseCopy, stageAsar);
    runAntigravityTwPatch(stageResDir);

    const stageInfo = inspectAsarProfile(stageAsar);
    if (!stageInfo.valid || !stageInfo.hasTw) {
      throw new Error('階段一驗證失敗：antigravity2-TW 套用後未產生預期的繁體中文標記。');
    }

    // 預備安全備份檔：確保 ContextMeter 的 base 備份與 app.asar.bak 都是乾淨官方英文原版
    console.log('[3/6] 正在確保官方原版英文備份與 Context Meter 模組設定...');
    const targetKey = crypto.createHash('sha256').update(path.resolve(targetAsar)).digest('hex').slice(0, 8);
    const cvBaseBackup = path.join(stateDir, 'backups', `app-${cleanBase.version}-${targetKey}-base.asar`);
    const cvBaseInfo = inspectAsarProfile(cvBaseBackup);
    if (!cvBaseInfo.valid || !cvBaseInfo.isClean || cvBaseInfo.version !== cleanBase.version) {
      fs.mkdirSync(path.dirname(cvBaseBackup), { recursive: true });
      fs.copyFileSync(cleanBaseCopy, cvBaseBackup);
    }

    const hostBak = path.join(targetResDir, 'app.asar.bak');
    const hostBakInfo = inspectAsarProfile(hostBak);
    if (!hostBakInfo.valid || !hostBakInfo.isClean || hostBakInfo.version !== cleanBase.version) {
      fs.copyFileSync(cleanBaseCopy, hostBak);
    }

    // 明確設定 Context Meter 模組：啟用 meter、關閉內建簡中 chinese
    const modulesConfig = loadModulesConfig({ stateDir });
    modulesConfig.modules.meter.enabled = true;
    modulesConfig.modules.chinese.enabled = false;
    modulesConfig.modules.chinese.language = 'en';
    modulesConfig.modules.chinese.brandTitle = 'english';
    saveModulesConfig(modulesConfig, { stateDir });

    // 先將已繁中化（尚無 Context Meter）的 stageAsar 原子交換到 targetAsar
    // 確保 installContextViewer() 偵測到 hasPluginTrace === false（場景 A），直接在此繁中版上疊加儀表
    const tmpTargetAsar = path.join(targetResDir, `app.asar.twtmp_${Date.now()}`);
    fs.copyFileSync(stageAsar, tmpTargetAsar);
    targetTouched = true;
    fs.renameSync(tmpTargetAsar, targetAsar);

    // 階段二：疊加安裝 antigravity-context-viewer（僅儀表，不注入簡中）
    // 注意：絕不傳入 backup 參數，否則 install.js 會改用乾淨英文備份當基底而覆蓋掉繁中化！
    // 不傳 backup 時，目標 app.asar 僅含 antigravity2-TW（無 Context Meter 痕跡），install.js 會走場景 A 原位保留所有繁中補丁
    console.log('[4/6] 正在疊加安裝 Context Meter 右上角儀表（已停用衝突的簡體漢化模組）...');
    const installRes = await installContextViewer({
      path: targetAsar,
      stateDir,
      allowIntegrityOverride: process.platform === 'darwin',
      modules: {
        meter: { enabled: true },
        chinese: { enabled: false, language: 'en', brandTitle: 'english' },
      },
    });
    if (
      !installRes ||
      !installRes.patchedSha256 ||
      !Array.isArray(installRes.added) ||
      !installRes.added.includes('dist/meter-main.js')
    ) {
      throw new Error(`Context Meter 安裝未回傳預期的安裝清單：${JSON.stringify(installRes)}`);
    }

    // 再次確認 modules.json 維持關閉 chinese、開啟 meter
    const finalModulesCfg = loadModulesConfig({ stateDir });
    finalModulesCfg.modules.meter.enabled = true;
    finalModulesCfg.modules.chinese.enabled = false;
    finalModulesCfg.modules.chinese.language = 'en';
    finalModulesCfg.modules.chinese.brandTitle = 'english';
    saveModulesConfig(finalModulesCfg, { stateDir });

    // 階段三：將 Context Meter 面板語言設定為繁體中文 (zh-TW)
    console.log('[5/6] 正在將 Context Meter 面板語言設定為台灣繁體中文 (zh-TW)...');
    const settingsOpts = agSettingsDir ? { targetDir: agSettingsDir } : {};
    const saveRes = savePluginSettings({ panelLanguage: 'zh-TW' }, settingsOpts);
    if (!saveRes || saveRes.ok === false) {
      throw new Error(`設定 Context Meter 面板語言失敗：${saveRes?.error || '未知錯誤'}`);
    }
    const readBackSettings = getPluginSettings(settingsOpts);
    if (readBackSettings.panelLanguage !== 'zh-TW') {
      throw new Error(`Context Meter 面板語言讀回驗證失敗：實際為 ${readBackSettings.panelLanguage}`);
    }

    // 階段四：嚴格驗證最終 app.asar
    console.log('[6/6] 正在執行最終 ASAR 完整性、繁體中文與儀表模組驗證...');
    const finalInfo = verifyFinalAsar(targetAsar);

    if (!isDryRun && process.platform === 'darwin' && macPlistPath) {
      console.log('[macOS] 正在同步更新 Info.plist ElectronAsarIntegrity 並執行本機 ad-hoc 重簽...');
      const engine = require(path.join(TW_DIR, 'localization_engine.js'));
      if (typeof engine.resignAppOnMac !== 'function') {
        throw new Error('localization_engine.js 未匯出 resignAppOnMac，無法完成 macOS 重簽。');
      }
      macResignAttempted = true;
      const resigned = engine.resignAppOnMac(targetResDir);
      if (!resigned) {
        throw new Error('macOS ad-hoc 重簽失敗，為避免啟動閃退已觸發自動回滾。');
      }
      const integrityRes = verifyMacAsarIntegrity(targetAsar, macPlistPath);
      if (!integrityRes.skipped) {
        console.log(`[macOS] ElectronAsarIntegrity 獨立雜湊驗證通過 (${integrityRes.hash.slice(0, 16)}...)`);
      }
      verifyMacCodeSignature(macAppBundlePath);
      console.log('[macOS] codesign --verify --deep --strict 簽章驗證通過。');
    }

    if (!isDryRun) {
      // 清除 Electron 快取（僅清除快取目錄，絕不動對話紀錄或設定）
      try {
        const engine = require(path.join(TW_DIR, 'localization_engine.js'));
        if (typeof engine.cleanElectronCache === 'function') {
          engine.cleanElectronCache();
        }
      } catch (cacheErr) {
        console.warn(`[提示] 清理 Electron 快取時發生非致命警告：${cacheErr.message}`);
      }
    }

    console.log('');
    console.log('==========================================================');
    console.log(isDryRun ? '[成功] 乾跑驗證全數通過！' : '[成功] Antigravity 台灣繁體中文 ＋ 右上角儀表 安裝完成！');
    console.log(`- 宿主版本：v${finalInfo.version}`);
    console.log(`- 目標 ASAR：${targetAsar}`);
    console.log(`- ASAR SHA-256：${sha256File(targetAsar).slice(0, 16)}...`);
    console.log(`- 面板語言 (panelLanguage)：${readBackSettings.panelLanguage}`);
    console.log(`- 原版備份：${cvBaseBackup}`);
    if (!isDryRun) {
      console.log('- 下一步：請重新啟動 Antigravity 即可看到全繁體中文介面＋右上角儀表功能。');
    }
    console.log('==========================================================');

    return { ok: true, dryRoot, targetAsar, stateDir, version: finalInfo.version };
  } catch (err) {
    console.error(`\n[錯誤] 套用過程發生異常：${err.message}`);
    if (targetTouched) {
      try {
        if (fs.existsSync(emergencySnapshot)) {
          const rbTmp = path.join(targetResDir, `app.asar.rb_${Date.now()}`);
          fs.copyFileSync(emergencySnapshot, rbTmp);
          fs.renameSync(rbTmp, targetAsar);
          if (macPlistPath && emergencyPlistSnapshot && fs.existsSync(emergencyPlistSnapshot)) {
            fs.copyFileSync(emergencyPlistSnapshot, macPlistPath);
          }
          if (macResignAttempted && process.platform === 'darwin' && macPlistPath) {
            try {
              const engine = require(path.join(TW_DIR, 'localization_engine.js'));
              if (typeof engine.resignAppOnMac === 'function') {
                engine.resignAppOnMac(targetResDir);
              }
            } catch { }
          }
          console.error(`[已回滾] 已將目標 app.asar 還原至執行前狀態 (${emergencySnapshot})。`);
        }
      } catch (rbErr) {
        console.error(`[嚴重] 自動回滾失敗：${rbErr.message}，緊急備份位於 ${emergencySnapshot}`);
      }
    }
    throw err;
  } finally {
    try { fs.rmSync(stageRoot, { recursive: true, force: true }); } catch { }
    if (isDryRun && dryRoot && !args.keepDryRun && !args.dryRunDir) {
      try { fs.rmSync(dryRoot, { recursive: true, force: true }); } catch { }
    }
  }
}

if (require.main === module) {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printHelp();
    process.exit(0);
  }
  const logger = setupRunLogger(WORKSPACE_ROOT, 'Antigravity 台灣繁體中文 + 右上角儀表 安裝程式', args.dryRun);
  runIntegration(args).catch((err) => {
    console.error(`[失敗] ${err && err.stack ? err.stack : (err && err.message ? err.message : err)}`);
    if (logger.logPath) {
      console.error(`[日誌] 完整執行紀錄已保存至：${logger.logPath}`);
    }
    process.exit(1);
  });
}

module.exports = {
  runIntegration,
  inspectAsarProfile,
  verifyFinalAsar,
  resolveMacPlistPath,
  resolveMacAppBundlePath,
  assertTargetWriteAccess,
  computeAsarHeaderSha256,
  verifyMacAsarIntegrity,
  verifyMacCodeSignature,
};
