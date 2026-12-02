'use strict';

/**
 * Antigravity 一鍵還原官方英文原版 app.asar
 *
 * 支援 --dry-run 模式做隔離測試。
 */

const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const childProcess = require('child_process');

const WORKSPACE_ROOT = path.resolve(__dirname, '..');
const TW_DIR = path.join(WORKSPACE_ROOT, 'antigravity2-TW');
const CV_DIR = path.join(WORKSPACE_ROOT, 'antigravity-context-viewer');

const {
  inspectAsarProfile,
  resolveMacPlistPath,
  resolveMacAppBundlePath,
  assertTargetWriteAccess,
  verifyMacAsarIntegrity,
  verifyMacCodeSignature,
} = require('./apply_tw_with_meter');
const { findAsarPath, getStateDir } = require(path.join(CV_DIR, 'asar-engine.js'));
const { setupRunLogger } = require('./run_logger');

function parseArgs(argv) {
  const args = { dryRun: false, dryRunDir: null, noKill: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run') args.dryRun = true;
    else if (a === '--no-kill') args.noKill = true;
    else if (a === '--help' || a === '-h') args.help = true;
    else if (a === '--dry-run-dir' && argv[i + 1]) args.dryRunDir = path.resolve(argv[++i]);
  }
  return args;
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

function closeAntigravityProcesses() {
  const buf = new SharedArrayBuffer(4);
  const arr = new Int32Array(buf);
  if (process.platform === 'darwin') {
    console.log('[步驟] 偵測到 Antigravity 正在執行，正在嘗試安全退出...');
    try { childProcess.spawnSync('/usr/bin/osascript', ['-e', 'tell application "Antigravity" to quit'], { stdio: 'ignore' }); } catch { }
    for (let i = 0; i < 15; i++) {
      Atomics.wait(arr, 0, 0, 300);
      if (!isAntigravityRunning()) break;
    }
    if (isAntigravityRunning()) {
      try { childProcess.spawnSync('/usr/bin/pkill', ['-x', 'Antigravity'], { stdio: 'ignore' }); } catch { }
      for (let i = 0; i < 10; i++) {
        Atomics.wait(arr, 0, 0, 300);
        if (!isAntigravityRunning()) break;
      }
    }
    if (isAntigravityRunning()) {
      throw new Error('無法自動關閉 Antigravity，請手動按 Cmd+Q 完全退出後再重試。');
    }
    return;
  }
  console.log('[步驟] 偵測到 Antigravity.exe 正在執行，正在關閉以解除檔案鎖...');
  try { childProcess.execSync('taskkill /im Antigravity.exe >nul 2>nul'); } catch { }
  for (let i = 0; i < 10; i++) {
    Atomics.wait(arr, 0, 0, 300);
    if (!isAntigravityRunning()) break;
  }
  if (isAntigravityRunning()) {
    try { childProcess.execSync('taskkill /f /im Antigravity.exe /t >nul 2>nul'); } catch { }
    for (let i = 0; i < 10; i++) {
      Atomics.wait(arr, 0, 0, 300);
      if (!isAntigravityRunning()) break;
    }
  }
  if (isAntigravityRunning()) {
    throw new Error('無法自動關閉 Antigravity.exe，請手動完全退出後再重試。');
  }
}

function findOfficialBackup(targetAsar, stateDir) {
  const targetInfo = inspectAsarProfile(targetAsar);
  if (!targetInfo.valid) {
    throw new Error(`無法讀取目標 app.asar：${targetInfo.reason}`);
  }
  const targetVersion = targetInfo.version;
  const targetKey = crypto.createHash('sha256').update(path.resolve(targetAsar)).digest('hex').slice(0, 8);
  const resDir = path.dirname(targetAsar);

  const candidates = [
    path.join(resDir, 'app.asar.bak'),
    path.join(stateDir, 'backups', `app-${targetVersion}-${targetKey}-base.asar`),
  ];

  const backupDir = path.join(stateDir, 'backups');
  try {
    if (fs.existsSync(backupDir)) {
      for (const f of fs.readdirSync(backupDir)) {
        if (f.startsWith(`app-${targetVersion}-`) && f.endsWith('-base.asar')) {
          candidates.push(path.join(backupDir, f));
        }
      }
    }
  } catch { }

  const repoBackupDir = path.join(WORKSPACE_ROOT, 'backups');
  try {
    if (fs.existsSync(repoBackupDir)) {
      for (const f of fs.readdirSync(repoBackupDir)) {
        if (f.endsWith('.asar')) {
          candidates.push(path.join(repoBackupDir, f));
        }
      }
    }
  } catch { }

  for (const cand of candidates) {
    if (!fs.existsSync(cand)) continue;
    const info = inspectAsarProfile(cand);
    if (info.valid && info.isClean && info.version === targetVersion) {
      return { path: cand, version: info.version };
    }
  }
  throw new Error(`找不到版本 v${targetVersion} 的乾淨官方英文備份檔，無法自動還原。`);
}

function restoreOfficial(args) {
  const isDryRun = Boolean(args.dryRun);
  let targetAsar;
  let stateDir;

  if (isDryRun) {
    if (!args.dryRunDir) {
      throw new Error('--dry-run 模式需指定 --dry-run-dir <dir>');
    }
    targetAsar = path.join(args.dryRunDir, 'app', 'resources', 'app.asar');
    stateDir = path.join(args.dryRunDir, 'state');
  } else {
    targetAsar = findAsarPath();
    stateDir = getStateDir();
  }

  const resDir = path.dirname(targetAsar);
  const macPlistPath = isDryRun ? null : resolveMacPlistPath(resDir);
  const macAppBundlePath = isDryRun ? null : resolveMacAppBundlePath(resDir);

  const currentInfo = inspectAsarProfile(targetAsar);
  if (currentInfo.valid && currentInfo.isClean) {
    console.log(`[提示] 目前的 app.asar (v${currentInfo.version}) 已經是官方原版英文，無須還原。`);
    return { ok: true, alreadyClean: true };
  }

  if (!isDryRun) {
    assertTargetWriteAccess(resDir, macPlistPath);
  }

  if (!isDryRun && !args.noKill && isAntigravityRunning()) {
    closeAntigravityProcesses();
  } else if (!isDryRun && args.noKill && isAntigravityRunning()) {
    const procLabel = process.platform === 'darwin' ? 'Antigravity（請按 Cmd+Q 完全退出）' : 'Antigravity.exe';
    throw new Error(`偵測到 ${procLabel} 正在執行且使用了 --no-kill，請先手動完全退出 Antigravity 後再執行。`);
  }

  const backup = findOfficialBackup(targetAsar, stateDir);
  console.log(`[步驟] 找到官方英文備份 (v${backup.version})：${backup.path}`);

  const snapshotDir = path.join(stateDir, 'backups', 'snapshots');
  fs.mkdirSync(snapshotDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const preRestoreAsar = path.join(snapshotDir, `pre-restore-${backup.version}-${stamp}.asar`);
  fs.copyFileSync(targetAsar, preRestoreAsar);
  let preRestorePlist = null;
  if (macPlistPath) {
    preRestorePlist = path.join(snapshotDir, `pre-restore-${backup.version}-${stamp}-Info.plist`);
    fs.copyFileSync(macPlistPath, preRestorePlist);
  }

  let targetTouched = false;
  let macResignAttempted = false;
  let afterInfo;

  try {
    const tmpFile = path.join(resDir, `app.asar.restore_${Date.now()}`);
    fs.copyFileSync(backup.path, tmpFile);
    targetTouched = true;
    fs.renameSync(tmpFile, targetAsar);

    afterInfo = inspectAsarProfile(targetAsar);
    if (!afterInfo.valid || !afterInfo.isClean) {
      throw new Error('還原後驗證失敗：目標檔案非乾淨官方原版。');
    }

    if (!isDryRun && process.platform === 'darwin' && macPlistPath) {
      const engine = require(path.join(TW_DIR, 'localization_engine.js'));
      if (typeof engine.resignAppOnMac !== 'function') {
        throw new Error('localization_engine.js 未匯出 resignAppOnMac，無法完成 macOS 重簽。');
      }
      console.log('[macOS] 正在同步更新 Info.plist ElectronAsarIntegrity 並執行本機 ad-hoc 重簽...');
      macResignAttempted = true;
      const resigned = engine.resignAppOnMac(resDir);
      if (!resigned) {
        throw new Error('macOS ad-hoc 重簽失敗，請檢查終端機輸出或重新下載官方安裝檔。');
      }
      const integrityRes = verifyMacAsarIntegrity(targetAsar, macPlistPath);
      if (!integrityRes.skipped) {
        console.log(`[macOS] ElectronAsarIntegrity 獨立雜湊驗證通過 (${integrityRes.hash.slice(0, 16)}...)`);
      }
      verifyMacCodeSignature(macAppBundlePath);
      console.log('[macOS] codesign --verify --deep --strict 簽章驗證通過。');
    }

    if (!isDryRun) {
      try {
        const engine = require(path.join(TW_DIR, 'localization_engine.js'));
        if (typeof engine.cleanElectronCache === 'function') {
          engine.cleanElectronCache();
        }
      } catch { }
    }
  } catch (err) {
    if (targetTouched) {
      try {
        if (fs.existsSync(preRestoreAsar)) {
          const rbTmp = path.join(resDir, `app.asar.rb_${Date.now()}`);
          fs.copyFileSync(preRestoreAsar, rbTmp);
          fs.renameSync(rbTmp, targetAsar);
          if (macPlistPath && preRestorePlist && fs.existsSync(preRestorePlist)) {
            fs.copyFileSync(preRestorePlist, macPlistPath);
          }
          if (macResignAttempted && process.platform === 'darwin' && macPlistPath) {
            try {
              const engine = require(path.join(TW_DIR, 'localization_engine.js'));
              if (typeof engine.resignAppOnMac === 'function') {
                engine.resignAppOnMac(resDir);
              }
            } catch { }
          }
          console.error(`[已回滾] 還原流程異常，已復原至執行前狀態 (${preRestoreAsar})。`);
        }
      } catch (rbErr) {
        console.error(`[嚴重] 自動回滾失敗：${rbErr.message}，執行前快照位於 ${preRestoreAsar}`);
      }
    }
    throw err;
  }

  console.log(`[成功] 已還原為官方原版英文 (v${afterInfo.version})：${targetAsar}`);
  return { ok: true, version: afterInfo.version };
}

if (require.main === module) {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log('用法: node scripts/restore_official.js [--dry-run --dry-run-dir <dir>] [--no-kill]');
    process.exit(0);
  }
  const logger = setupRunLogger(WORKSPACE_ROOT, 'Antigravity 官方原版英文還原程式', args.dryRun);
  try {
    restoreOfficial(args);
  } catch (err) {
    console.error(`[錯誤] ${err && err.stack ? err.stack : err.message}`);
    if (logger.logPath) {
      console.error(`[日誌] 完整執行紀錄已保存至：${logger.logPath}`);
    }
    process.exit(1);
  }
}

module.exports = { restoreOfficial };

