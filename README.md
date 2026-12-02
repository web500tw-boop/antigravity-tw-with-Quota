# Antigravity 台灣繁體中文 ＋ 右上角儀表（Context Meter）一鍵共存整合

[![Platform](https://img.shields.io/badge/Platform-Windows%20%7C%20macOS-blue.svg)](#快速開始)
[![Locale](https://img.shields.io/badge/Locale-繁體中文%20(台灣%20zh--TW)-brightgreen.svg)](#功能特色)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.12.0-339933.svg)](#環境需求)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](./LICENSE)

讓 **Google Antigravity 桌面版** 同時擁有 **完整台灣繁體中文介面**（主畫面、設定頁、原生選單、系統匣、Sidecar 面板）與 **右上角對話上下文／生成速度／Token 用量儀表（含全繁體面板設定）** 的 Windows / macOS 一鍵整合方案。

---

## 🙏 上游專案來源與感謝聲明

本專案為整合啟動腳本與介面隔離調校，核心功能完整歸功於以下兩個優秀的開源社群專案：

1. **🙏 繁中翻譯來自臺灣開源社群專案 [atonnyshen/antigravity2-TW](https://github.com/atonnyshen/antigravity2-TW)。感謝作者維護！這是社群提供的非官方中文化方案。**
2. **📊 右上角對話上下文、生成速度與 Token 用量儀表來自開源專案 [elviscjn-cjn/antigravity-context-viewer](https://github.com/elviscjn-cjn/antigravity-context-viewer)（`https://github.com/elviscjn-cjn/antigravity-context-viewer`）。感謝作者與社群貢獻者維護！**

完整授權資訊與上游元件清單請見 [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md)。

---

## 💡 為什麼需要這個整合方案？

兩套上游專案各自都會直接修改 Antigravity 的 `resources\app.asar`，直接先後安裝會遇到兩個問題：
1. **後裝覆蓋前裝**：安裝 `antigravity2-TW` 會重建 `app.asar`，導致原本裝好的 Context Meter 右上角儀表完全消失。
2. **簡繁引擎衝突**：`antigravity-context-viewer` 內建的宿主語言模組僅提供簡體中文（`zh-CN`），若同時啟用會先將英文 DOM 轉成簡體，導致後跑的繁體字典全部失配。

本專案透過以下流程解決上述問題：
1. 以乾淨的官方英文原版 `app.asar` 為基底，先套用 `antigravity2-TW`（`--tw` 模式，不含背景守護）。
2. 在 `antigravity2-TW` 的 `CODE_ISOLATION_SELECTOR` 加入 Context Meter 所有 UI 與 Shadow DOM 容器隔離規則，避免重複翻譯或干擾儀表介面。
3. 再疊加安裝 `antigravity-context-viewer`，**僅啟用右上角儀表模組（`meter`）並停用衝突的內建簡體模組（`chinese`）**。
4. 自動將 Context Meter 面板本身的語言偏好（`panelLanguage`）切換為內建的 **`zh-TW`**，並對最終產出的 `app.asar` 執行結構、語法（`vm.Script`）與內容斷言檢查，失敗時自動回滾快照。

---

## ✨ 功能特色

- **全介面台灣繁體中文**：涵蓋對話區、側邊欄、所有設定分頁、原生頂部選單（檔案／編輯／檢視／視窗／說明）、命令選擇區、系統匣選單、Sidecar 伴生面板與 SSH／更新提示視窗。
- **完整保留右上角儀表功能**：上下文占用率、生成速度（tok/s）、Token 用量熱力圖、模型配額與 CLI 啟動器皆正常運作，且儀表與設定面板皆為繁體中文。
- **交易式安全防護與一鍵還原**：寫入前先建立快照並驗證 JavaScript 語法與 ASAR 完整性；隨時可透過一鍵還原還原回官方英文原版。
- **隔離乾跑測試（`--dry-run`）**：不改動本機真實 Antigravity 與設定檔即可完整演練並驗證打包結果。

---

## 🚀 快速開始

### 環境需求
- 作業系統：Windows 10 / 11 或 macOS（已於 macOS Antigravity v2.36.0 實測通過）
- [Node.js](https://nodejs.org/) **v22.12.0 以上**（安裝時一路點「下一步」即可，執行期無須額外執行 `npm install`）
- 本機已安裝官方 **Antigravity 桌面版**（含乾淨英文原版備份或尚未受損的 `app.asar`）

### 方法一（推薦給新手）：交給 AI 自動協助安裝 🤖

本專案已內建 AI 安裝手冊 [`AI_INSTALL_GUIDE.md`](./AI_INSTALL_GUIDE.md)。只要把下面這段話連同你的本機資料夾路徑（或本 GitHub 連結）貼給 **Antigravity、Codex、Claude Code 或 Gemini CLI**：

```text
請幫我下載（或讀取）這個專案並依照裡面的 AI_INSTALL_GUIDE.md 執行：
幫我把 Antigravity 介面改成台灣繁體中文，同時保留右上角儀表功能並將儀表面板也設為繁體中文。
請自動檢查本機 Antigravity 與 Node.js（>= 22.12.0）環境，缺少時幫我補齊；無法使用 Git 時改用 GitHub ZIP 下載；先跑隔離乾跑預檢與備份原檔，完成後告訴我結果與下一步。
```

- 若使用 **Codex / Claude Code / Gemini CLI**：會在你關閉 Antigravity（或同意後由它協助關閉）直接幫你完成套用。
- 若使用 **Antigravity 自身對話**：AI 會幫你補齊 Node.js、下載解壓、跑完預檢並打開資料夾，你只需**完全關閉 Antigravity → 點兩下 `點兩下安裝繁體中文與右上角儀表.bat` → 重開 Antigravity** 即可。

### 方法二：手動下載點兩下安裝

1. 點擊 GitHub 頁面右上角 **`Code`** → **`Download ZIP`** 並完整解壓縮（或使用 `git clone` 下載本專案）。
2. **完全關閉 Antigravity**（請確認已結束所有視窗與系統匣圖示）。
3. 點兩下執行 **`點兩下安裝繁體中文與右上角儀表.bat`**。
4. 看到 **`[成功] Antigravity 台灣繁體中文 ＋ 右上角儀表 安裝完成！`** 後，重新開啟 Antigravity 即可。

### 還原官方英文原版
1. 完全關閉 Antigravity（macOS 請按 `Cmd + Q`）。
2. Windows：點兩下執行 **`點兩下還原官方原版.bat`**；macOS：於終端機執行 `npm run restore`。

### 🍎 macOS 使用說明
macOS 版 `/Applications/Antigravity.app` 啟用了 `ElectronAsarIntegrity`（SHA-256）與官方簽章，因此本專案在 macOS 上會自動：
1. 寫入前先進行目錄權限預檢（避免缺少權限時誤觸回滾警報），並備份 `Contents/Info.plist` 快照。
2. 於疊加 Context Meter 時啟用 `allowIntegrityOverride` 並保護原有繁中補丁。
3. 套用完成後呼叫 `antigravity2-TW` 內建的 `resignAppOnMac()`，同步更新 `Contents/Info.plist` 內的 `ElectronAsarIntegrity` 雜湊值、執行本機 ad-hoc 重簽（`codesign --force --deep --sign -`），並獨立比對 `Info.plist` 雜湊與執行 `codesign --verify --deep --strict` 驗證（不符則自動回滾）。

**前置權限需求（macOS 13 以上）：**
- 請先至 **「系統設定 → 隱私權與安全性 → App 管理」**，為要執行指令的終端機（如 終端機、iTerm2 等）開啟權限並重開終端機，否則寫入 `/Applications/Antigravity.app` 會被系統以 `EPERM` 擋下。

**macOS 安裝步驟：**
1. 按 **`Cmd + Q`** 完全退出 Antigravity。
2. 於終端機進入本專案目錄並執行：
   ```bash
   npm run dry-run        # 先做隔離乾跑預檢（不改動真實 App）
   npm run install-patch  # 實際套用台灣繁體中文＋右上角儀表並重簽
   ```
3. 重新開啟 Antigravity 即可（首次以 ad-hoc 重簽開啟時，macOS 可能會重新詢問檔案／鑰匙圈權限）。

**macOS 還原方式：**
- **快速還原英文介面**：完全退出 Antigravity 後於終端機執行 `npm run restore`（此方式會還原官方英文原版 `app.asar` 並重新 ad-hoc 簽章，讓 App 可正常啟動）。
- **完全還原官方原簽章狀態（替代方案）**：若希望完全回到含 Google 官方簽章的純淨狀態，直接將 `/Applications/Antigravity.app` 移至垃圾桶，再從官網重新下載安裝最乾淨；您的對話紀錄與設定皆保存在 `~/Library/Application Support/Antigravity`，完全不受影響。

---

## 🛠️ 進階命令列用法

於專案根目錄開啟終端機執行：

```powershell
# 1. 隔離乾跑測試（絕不修改本機真實 Antigravity 與設定檔）
npm run dry-run

# 2. 靜態語法檢查
npm run check

# 3. 實際執行安裝（亦可加上 --no-kill 跳過自動關閉 Antigravity.exe）
npm run install-patch

# 4. 還原官方英文原版
npm run restore
```

---

## ⚠️ 重要使用注意事項

1. **切勿啟用 `antigravity2-TW` 的背景自動守護（Windows 排程 / macOS LaunchAgent）**：背景守護會定期偵測並重寫 `app.asar`，進而洗掉右上角儀表功能。
2. **切勿在 Context Meter 面板中開啟內建簡體「中文漢化」開關或執行「線上更新」**：面板內線上更新會以下游簡中版覆蓋目前整合狀態。
3. **Antigravity 官方升級後如何處理**：若官方更新後介面變回英文或儀表消失，只需完全關閉 Antigravity，再次點兩下 `點兩下安裝繁體中文與右上角儀表.bat`（macOS 則重新執行 `npm run install-patch`）即可重新套用。

---

## 🩺 疑難排解

- 實際執行 `.bat` 或 `npm run install-patch` 時，完整輸出與錯誤堆疊會自動記錄於專案根目錄的 **`last_run.log`**。
- 若遇到寫入權限問題：Windows（例如安裝於 `C:\Program Files\Antigravity`）請對 `.bat` 按右鍵選擇「以系統管理員身分執行」；macOS 13 以上請至「系統設定 → 隱私權與安全性 → App 管理」為終端機開啟權限後重開終端機。
- 若找不到乾淨官方原版 `app.asar` 基準檔，請先重新執行 Antigravity 官方安裝程式進行修復後，再重跑本專案一鍵安裝。

---

## 📜 授權與免責聲明

- 本整合專案採 [MIT License](./LICENSE) 授權。
- 本專案為社群維護之非官方在地化與功能整合腳本，與 Google 或 Antigravity 官方無任何隸屬或贊助關係；修改本地用戶端檔案前請自行評估並保留官方原版備份。

