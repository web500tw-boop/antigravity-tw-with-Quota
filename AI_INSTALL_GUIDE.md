# AI 自動安裝引導手冊（AI_INSTALL_GUIDE.md）

本手冊專供 **Antigravity 內部 AI 對話** 或外部 AI 代理（**Codex、Claude Code、Gemini CLI**）自動協助使用者完成「Antigravity 台灣繁體中文 ＋ 右上角儀表（Context Meter）」整合安裝。

---

## 執行前判斷：目前是哪一種 AI 環境？

- **外部 AI 代理（Codex / Claude Code / Gemini CLI）**：可執行完整步驟 1～4，包含在確認使用者同意後協助關閉 Antigravity 並直接執行套用。
- **Antigravity 自身內部對話**：**嚴禁**在對話執行中強制關閉 `Antigravity.exe` 或直接改寫正在執行的 `app.asar`（會造成檔案鎖定失敗或自我中斷對話）。請完成 **步驟 1～3（補齊環境＋下載專案＋`--dry-run` 預檢）** 後，在步驟 4 自動開啟資料夾並引導使用者關閉 Antigravity 再點兩下 `.bat`。

---

## 步驟 1：檢查並自動補齊環境（Windows / macOS）

### macOS 環境檢查
```bash
plutil -p /Applications/Antigravity.app/Contents/Info.plist | grep -E "CFBundleShortVersionString|CFBundleVersion"
node -v
git --version
```
- 若缺少 Node.js 或版本低於 `22.12.0`，可透過 Homebrew（`brew install node`）或官方安裝程式補齊。
- macOS 13 以上執行實際套用前，請提醒使用者確認終端機已於「系統設定 → 隱私權與安全性 → App 管理」開啟權限，否則寫入 `/Applications/Antigravity.app` 會被系統攔截（腳本已內建寫入前預檢與提示）。
- 在 **Antigravity 內部對話** 中完成 `npm run check` 與 `npm run dry-run` 後，請引導使用者按 **`Cmd + Q`** 完全退出 Antigravity，再於系統終端機執行 `npm run install-patch`（腳本會自動同步更新 `Info.plist` 的 `ElectronAsarIntegrity`、進行本機 ad-hoc 重簽並獨立驗證雜湊與簽章）。

### Windows 環境檢查

不要讓使用者自己查版本，請先檢查 Antigravity 安裝位置與 Node.js 版本（需要 **Node.js >= 22.12.0**）：

```powershell
$exe = "$env:LOCALAPPDATA\Programs\Antigravity\Antigravity.exe"
if (-not (Test-Path $exe)) { $exe = "C:\Program Files\Antigravity\Antigravity.exe" }
if (Test-Path $exe) {
  (Get-Item $exe).VersionInfo | Select-Object ProductVersion, FileVersion
} else {
  Write-Warning "未在預設路徑找到 Antigravity.exe"
}
node -v
git --version
```

若系統缺少 Node.js 或版本低於 `22.12.0`：
1. 優先透過 `winget` 自動安裝／升級（告知使用者若跳出 UAC 授權視窗確認是 Node.js LTS 再按「是」）：
   ```powershell
   winget install -e --id OpenJS.NodeJS.LTS --accept-package-agreements --accept-source-agreements
   # 若已安裝舊版則改執行：
   # winget upgrade -e --id OpenJS.NodeJS.LTS --accept-package-agreements --accept-source-agreements
   ```
2. 安裝／升級後立即刷新目前工作階段的 `PATH`：
   ```powershell
   $env:Path = [System.Environment]::GetEnvironmentVariable("Path","Machine") + ";" + [System.Environment]::GetEnvironmentVariable("Path","User")
   node -v
   ```

---

## 步驟 2：取得或確認整合專案目錄

以下以 `<REPO_DIR>` 代表本專案解壓／複製後的本機目錄（若使用者未提供且尚未下載，預設可下載至 `$env:USERPROFILE\Desktop\antigravity-tw-with-Quota`）：

- **優先使用 Git**：
  ```powershell
  git clone <使用者的_REPO_URL> "<REPO_DIR>"
  ```
- **若無 Git 或環境受限，改用 GitHub ZIP 下載解壓**（不要求使用者安裝 Git）：
  ```powershell
  $zipUrl = "<使用者的_REPO_URL>/archive/refs/heads/main.zip"
  $tmpZip = Join-Path $env:TEMP "antigravity-tw-with-Quota.zip"
  Invoke-WebRequest -Uri $zipUrl -OutFile $tmpZip -UseBasicParsing
  Expand-Archive -Path $tmpZip -DestinationPath $env:TEMP -Force
  # 將解壓後的 antigravity-tw-with-Quota-main 移至 <REPO_DIR>
  ```

---

## 步驟 3：先執行隔離乾跑預檢（不改動真實主程式）

進入 `<REPO_DIR>` 後，先執行靜態檢查與隔離乾跑測試：

```powershell
cd "<REPO_DIR>"
npm run check
npm run dry-run
```

- 此步驟完全在系統暫存目錄驗證「台灣繁中化＋DOM 隔離＋Context Meter 儀表＋`panelLanguage: zh-TW`」，**絕不觸碰真實 `app.asar` 與使用者設定檔**。
- **異常處理**：若回報找不到符合目前 Antigravity 版本的乾淨官方英文基準 `app.asar`，表示主程式先前曾被其他工具破壞且無原版備份；請停止並請使用者先重跑一次 Antigravity 官方安裝程式修復，再重新執行。

---

## 步驟 4：依 AI 環境分流完成套用

### 情境 A：你是 **外部 AI（Codex / Claude Code / Gemini CLI）**
1. 確認使用者已儲存目前工作，徵得同意後執行：
   ```powershell
   cd "<REPO_DIR>"
   node scripts/apply_tw_with_meter.js
   ```
   （本腳本會在必要時自動結束 `Antigravity.exe` 解除檔案鎖、套用整合包、設定面板為 `zh-TW`、清理 Electron 快取並保存乾淨原版備份。）
2. 若 Antigravity 安裝於 `C:\Program Files\Antigravity` 導致寫入權限不足，請提示使用者以系統管理員身分執行終端機或右鍵以系統管理員身分執行 `點兩下安裝繁體中文與右上角儀表.bat`。
3. 完成後向使用者明確回報：Antigravity 版本、安裝結果、原版備份路徑與重開驗證方式。

### 情境 B：你是 **Antigravity 自身內部對話**
1. 乾跑預檢通過後，幫使用者開啟專案資料夾以方便操作：
   ```powershell
   explorer.exe "<REPO_DIR>"
   ```
2. 明確告知使用者接下來的 3 個動作：
   1. **完全關閉 Antigravity**（包含右下角系統匣圖示）。
   2. 在已開啟的資料夾中點兩下執行 **`點兩下安裝繁體中文與右上角儀表.bat`**，等待出現 `[成功]`。
   3. 重新開啟 Antigravity，確認主選單、設定頁面與右上角儀表皆已成為繁體中文。

---

## 重要相容性與安全規範
1. **切勿啟用 `antigravity2-TW` 的 Windows 背景守護**：背景守護每 5 分鐘會重寫 `app.asar`，將洗掉右上角儀表。
2. **切勿開啟 Context Meter 面板內的簡體「中文漢化」開關或點擊面板內線上更新**。
3. **Antigravity 官方更新後變回英文**：重複上述流程（或關閉 Antigravity 後點兩下 `點兩下安裝繁體中文與右上角儀表.bat`）即可重新套用。
4. **還原官方英文原版**：關閉 Antigravity 後點兩下 `點兩下還原官方原版.bat`（或執行 `node scripts/restore_official.js`）。
5. **故障排錯**：實際執行的完整輸出都會記錄於 `<REPO_DIR>\last_run.log`。

