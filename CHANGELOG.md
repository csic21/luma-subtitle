# Changelog

## 2.1.4 — 2026-12-31

### Bug Fixes & Reliability (Batch 1)
- **Windows translation & API connection test**: Replace hardcoded `/tmp/luma-subtitle-req-<pid>.json` with a cross-platform `temp_dir()` helper (`TEMP` / `TMP` / `TMPDIR` / `/tmp`) with guaranteed temp-file cleanup.
- **Windows TinyASR model decompression without `gzip.exe`**: Replace external `gzip -df` subprocess with pure Blood `std.compress.gzip.decompress`, and verify existing archive SHA-256 before re-downloading on "Re-verify".
- **Environment check & macOS Homebrew resolution**: Reject exit codes `127` / `126` / `9009` in `probe_binary_available` so missing binaries on Windows are never reported as Ready; resolve `/opt/homebrew/bin` and `/usr/local/bin` fallbacks on macOS for GUI launches.
- **Translation API compatibility & diagnostics**: Remove hardcoded `max_tokens: 32768` so `gpt-4o-mini` and other OpenAI-compatible models use their native limit; capture HTTP status codes and API error response snippets instead of swallowing them with `curl -fsS`; add linear backoff between retries and surface checkpoint write warnings; clear stale `api_key` when switching provider presets.
- **Subtitle editing, import/export & queue safety**: Auto-flush pending cue edits on cue/tab switch or export; validate edited timestamps with clear warnings and allow clearing translations; protect imported `.srt` files from being overwritten by default export (`.luma.<ext>`); deduplicate queue entries by path; parse `.srt`/`.vtt`/`.json` directly when entered in the manual path input; clear stale translations/checkpoint on re-transcribe, add a "Clear Cache" button, and only mark workflow step 4 done after an actual export.
- **TinyASR fixes**: Correct the supported language hint (`zh / en / ja / ko / yue / es / fr / de / it / pt`) and prioritize `self_exe_dir()` in `resolve_tinyasr_bin`.
- **Atomic model downloads & auto-save settings**: Download Whisper models to `.part` files with non-empty verification and atomic rename; auto-save `settings.json` on engine, format, bilingual layout, preset, and model path changes.
- **Task queue persistence**: Atomically persist and restore the task queue, segments, translations, and export state in `tasks.json` across app restarts (resetting any interrupted in-flight tasks to Pending).

## 2.1.3 — 2026-12-31

### Feature parity & UX polish vs original Tauri v1.2.9
- **Task Queue**: added color-coded source type badges (`VIDEO` / `AUDIO` / `SRT`), status filter pills (`All` / `Active` / `Done` / `Failed`), a one-click **Retry Failed** action when failures exist, inline red error callouts on failed tasks, and compact translated/total cue counts (`12/48`).
- **Subtitle Workbench**: added inline **Start / End timestamp editing** (`HH:MM:SS,mmm` with validation), one-click **global time-offset shift** (`-1.0s` / `-0.5s` / `+0.5s` / `+1.0s`), **Next Untranslated** cue navigation, translation completion percentage badge, and **Reveal Exported File** right beside Export.
- **Settings & Translation API**: added one-click **LLM Provider Presets** (`OpenAI`, `DeepSeek`, `OpenRouter`, `SiliconFlow`, `Ollama (Local)`), a live **Test API Connection** button (validates cloud API keys, runs via `run_status_hidden` on Windows with zero console flash), **masked API Key** display with Edit/Hide toggle, and native **Browse...** pickers for Whisper model `.bin` and TinyASR model directory.
- **Models, Environment & Localization**: added a live **Environment Readiness** panel (`ffmpeg`, `whisper-cli`, Whisper model, `tinyasr-cli`, TinyASR VAD/packs) with Re-check button, **Installed** status badges on already-downloaded Whisper and TinyASR packs, and cleaned up mixed Chinese/English strings across `简体中文` and `English` locales.
## 2.1.2 — 2026-12-30

### Windows: real installer and no console window
- `luma_subtitle.exe` is now linked as a Windows GUI subsystem binary (`-Wl,/SUBSYSTEM:WINDOWS`, PE subsystem 2) and embeds the original Luma icon plus `ProductName` "Luma Subtitle" via the Blood package `windows` manifest. Double-clicking it or launching it from the Start Menu no longer opens a console / PowerShell-looking window behind the app.
- CLI stays usable: when a subcommand such as `version`, `help` or `convert` runs and stdout/stderr are not already redirected, the program attaches to the parent console (`AttachConsole(ATTACH_PARENT_PROCESS)`) so output still appears in cmd.exe / PowerShell. GUI launches (no arguments or `--gui`) never attach or allocate a console.
- Console child programs started by the GUI (curl, ffmpeg, whisper-cli, gzip, tinyasr-cli) now run through the bundled GUI subsystem helper `luma-nowindow.exe`, which starts them with `CREATE_NO_WINDOW`, forwards captured stdout/stderr and the exit code, so no console flashes during downloads, transcription or update checks.
- Windows releases now ship a real NSIS installer `luma-subtitle-<tag>-windows-x86_64-setup.exe` (per-user install into `%LOCALAPPDATA%\Programs\Luma Subtitle`, no admin prompt) with the original icon, Start Menu and Desktop shortcuts named "Luma Subtitle", and an uninstall entry in Windows Settings. It supports silent install (`/S`, optional `/D=<dir>` as the last argument). The Windows `.zip` is no longer published.
- Built-in updater on Windows downloads the setup exe, verifies its SHA-256, then uses `luma-nowindow.exe --update` (no PowerShell, no visible window) to wait for the app to exit, run the installer silently into the current install folder and relaunch the app.
- **Windows upgrade note:** v2.1.1 and earlier expect a `.zip` and cannot install the new setup exe automatically. Install v2.1.2 on Windows once by running `luma-subtitle-v2.1.2-windows-x86_64-setup.exe`; later versions can then update in-app.
- macOS continues to ship only the `.dmg`; Linux continues to ship the `.tar.gz`.

## 2.1.1 — 2026-12-30

### macOS title bar and UI polish
- macOS: Blood draws the window with a transparent full-size title bar, so the traffic-light buttons sat on top of the sidebar logo. The sidebar and the main pane now reserve a 30 pt title-bar safe area on macOS, so the logo and page header sit below the window controls. Windows and Linux are unchanged.
- Sidebar narrowed to 180 pt with the 26 px Luma logo and the "Luma" brand mark, matching the original Tauri layout.
- Active navigation item is now a filled pill with a subtle left accent bar instead of a gold outline.
- Task summary cards show the label and a larger 24 pt bold number on one row with balanced padding, in both light and dark themes.

### One-click download, install and relaunch
- "下载并安装更新（自动重启）" / "Download & Install Update" and `luma_subtitle update install` now check `update.json`, download the platform package, verify its SHA-256 (aborting on mismatch), then start a detached helper and quit: macOS mounts the verified `.dmg`, stages and swaps `Luma Subtitle.app`, detaches and reopens it; Windows expands the verified `.zip` and replaces `luma_subtitle.exe` and `tinyasr-cli.exe`; Linux extracts the verified `.tar.gz` and replaces the binaries. Each helper relaunches the app and removes itself.
- If the macOS app runs from a read-only disk image (`/Volumes/...`) or another non-writable location, the updater keeps the verified download, opens the `.dmg`, and asks the user to drag `Luma Subtitle.app` into `/Applications` first.
- The update card shows step-by-step status and keeps "打开发布页" as a manual fallback.

## 2.1.0 — 2026-12-30

### Windows x86_64 first-class support
- Vendored Blood v0.0.27 ui.desktop as the local workspace member luma_desktop (vendor/luma_desktop + workspace.blood) so the Windows MSVC x86_64 build no longer fails Blood's external-package strict asm scanner on Clang <intrin.h> pulled in by <shlobj.h>.
- windows-x86_64 is now a required CI and Release job (experimental: false), with the MSVC x64 developer environment (ilammy/msvc-dev-cmd@v1).
- Windows releases ship luma-subtitle-<tag>-windows-x86_64.zip containing both luma_subtitle.exe and tinyasr-cli.exe.

### Telegram TinyASR integration
- Added Telegram TinyASR (dkaraush/tinyasr, Apache-2.0, vendored at tools/tinyasr-cli/vendor/tinyasr) as a first-class ASR engine alongside whisper.cpp.
- Bundled zero-dependency tinyasr-cli next to luma_subtitle: inside Luma Subtitle.app/Contents/MacOS/ in the macOS .dmg, in the Linux .tar.gz, and in the Windows .zip.
- Desktop UI: engine selector between Whisper.cpp and TinyASR (Telegram) in Engine & API Settings, plus a Models & Tools card that shows tinyasr-cli status and one-click download + SHA-256 verification of pinned TelegramMessenger/TinyASR packs (en-es-it-pt, zh, ja, ko, fr-de, yue, plus shared Silero VAD).
- CLI: transcribe / run / pipeline accept --engine whisper|tinyasr and --language <lang>; luma_subtitle models download-tinyasr <pack|lang> [dir] downloads and verifies a pack. Existing settings JSON without TinyASR fields still loads with whisper as the default engine.

### Restored original Tauri app logo, workbench UI and features
- Restored the original Luma Subtitle app logo from the pre-Blood Tauri releases (v1.2.9): `packaging/AppIcon.icns` for the macOS `.app` bundle, `packaging/icons/icon.ico` shipped in the Windows `.zip`, and the same logo mark drawn natively in the sidebar brand area.
- Restored the original "sidebar + workbench" layout with the light workbench theme (`#f5f6f7` / `#ffffff` background, warm gold accent `#edb95e`) and the dark Luma theme, switchable at runtime, plus live `简体中文` / `English` UI language switching (`src/theme.blood`).
- Task queue: four status summary cards, separate create actions for video / audio / SRT import, custom output directory with reset, concurrency (1-4) and auto-next toggles, multi-select batch transcribe / translate / export / delete, and open containing folder.
- Subtitle workbench: four-step flow bar, side-by-side original + translated subtitle editing, previous / next / add / delete cue, keyword search and "untranslated only" filter.
- Settings & translation: Whisper source language and target language quick presets, `Temperature`, `Max Retries`, and custom translation prompt (`custom_prompt`), while keeping Telegram TinyASR and the built-in updater.

## 2.0.1 — 2026-12-30

### macOS .app + .dmg packaging
- macOS (Apple Silicon) releases now ship `luma-subtitle-<tag>-macos-arm64.dmg` containing a native `Luma Subtitle.app` bundle (`Contents/MacOS/luma_subtitle`, `Info.plist` with bundle id `com.csic21.luma-subtitle`, minimum macOS 13.0, `AppIcon.icns`) plus an `Applications` shortcut for drag-and-drop install. The macOS `.tar.gz` archive is no longer produced.
- The `.app` bundle is ad-hoc signed (`codesign --sign -`); each DMG is verified in CI (`hdiutil verify`, mount, `codesign --verify`, CLI smoke test).
- `update.json` now points the `macos-arm64` platform at the `.dmg`, so the built-in updater downloads and SHA-256-verifies the disk image.

### Windows CI diagnostics
- Windows jobs now set up the MSVC x64 developer environment (`ilammy/msvc-dev-cmd`) and print `clang` / `INCLUDE` / `LIB` diagnostics. Windows remains an experimental `continue-on-error` job while the Blood v0.0.27 `__asm__` rejection is investigated.

## 2.0.0 — 2026-12-30

### Full Blood v0.0.27 Native Rewrite (Zero Tauri / Zero WebView)
- Replaced the entire Tauri + React + Node.js desktop stack with a single native Blood v0.0.27 executable (`pkg/ui` + `pkg/desktop`, ~1.9 MB).
- Unified native desktop GUI (5 tabs: Task Queue, Subtitle Editor, Engine & API Settings, Models & Tools, Runtime Logs) and full CLI (`convert`, `transcribe`, `translate`, `run`, `models`, `settings`, `update`).
- Preserved full subtitle pipeline: SRT / VTT / Whisper JSON parsing, SRT / VTT / ASS bilingual export, `ffmpeg` 16kHz audio extraction, `whisper-cli` + Silero VAD transcription, pinned Hugging Face model presets, Windows x64 `whisper.cpp` nightly selector, and OpenAI-compatible sharded translation with `translation-checkpoint.json` resume.
- Routed all HTTPS translation API calls, model downloads, and update checks through system `curl` (audited OS TLS).

### Built-in Lightweight Updater & Multi-Platform Blood CI/CD
- Added `src/update.blood` with semver comparison, `update.json` manifest parsing, SHA-256 verification (`std.crypto.sha256`), GUI update checker in the Models & Tools tab, and CLI commands (`luma_subtitle update check` / `update download <platform> <dest>`).
- Replaced legacy Tauri/ASR GitHub Actions workflows with native Blood v0.0.27 CI (`ci.yml`) and tag-driven multi-platform Release (`release.yml`) generating platform archives, `SHA256SUMS.txt`, and `update.json`.

## 1.2.9 — 2026-12-13

### Transcription reliability
- Enable Silero VAD segmentation for every whisper.cpp pass (previously only on the hallucination retry), using the existing conservative parameters. Whole-file decoding could seek past speech after long silent stretches and drop sentences; VAD segmentation avoids that and is faster. Standard passes degrade to no-VAD with a visible notice if the VAD model cannot be prepared.
- Add the full large-v3 Q5_0 Whisper preset (1031 MiB) alongside large-v3-turbo for higher Japanese/Korean accuracy.
- Chunk long audio in the Qwen3-ASR worker (bounded ~25s chunks snapped to quiet points, pure-silence chunks skipped). Whole-file Qwen decoding dropped content on long inputs; chunked decoding restores completeness.

## 1.2.8 — 2026-12-12

### Local translation model
- Replace the Hy-MT2 download presets with Hy-MT3: 1.8B Q8_0 (default) and 7B Q4_K_M, pinned to reviewed revisions, sizes and SHA-256 values. Hy-MT3 uses the same `hunyuan-dense` llama.cpp architecture and official delimiter prompt, so the existing local translation flow is unchanged. Hy-MT2 files already on disk keep working through manual model selection.
- Merge each model path picker and preset dropdown into a single control for both Whisper and local translation models. Presets already downloaded locally are marked in the dropdown and selecting one applies it immediately; the saved model is reflected on load, custom files stay visible as their own entry, and the folder button remains for choosing any other model file.

## 1.2.7 — 2026-11-01

### Local translation reliability
- Force local llama-server health checks and translation requests to connect directly, bypassing system and environment proxies. This prevents Windows proxy settings from routing loopback requests through a proxy even when its system bypass list includes localhost.
- Include the last health-check HTTP status or connection error when engine readiness times out. Preserve timestamped llama.cpp startup failures while continuing to redact model paths, credentials, URLs and model metadata.
- Add isolated proxy-environment and timestamped-diagnostic regression coverage. These changes address identified code defects; the earlier Windows timeout has not been reproduced in the application.

## 1.2.6 — 2026-10-24

### Export reliability
- Export subtitles to SMB/NFS network shares again. macOS implements `File::sync_all` as `fcntl(F_FULLFSYNC)`, which these clients reject with `ENOTSUP` (`os error 45`) after the copy has already succeeded. That refusal is now treated as a best-effort flush instead of failing the whole export; local disks keep the existing durable write, and genuine write errors such as `ENOSPC` or `EIO` still fail and roll back the new files.
- Add regression coverage for publishing through a share that refuses the flush, and for rolling back when the copy itself fails.