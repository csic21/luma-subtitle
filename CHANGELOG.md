# Changelog

## 2.3.0 — 2026-12-31

### In-process native TinyASR & Whisper integration (zero ASR subprocesses)
- **Built-in Telegram TinyASR (`native/luma_tinyasr`)**: Compiled `vendor/tinyasr` into a Rust `staticlib` linked directly into `luma_subtitle` via Blood C FFI (`src/native_asr.blood`), with `panic = "unwind"` + `catch_unwind` guards at every FFI boundary so Rust panics can never abort the GUI.
- **Built-in Whisper (`native/luma_whisper`)**: Integrated `ggml-org/whisper.cpp v1.8.3` as a single merged static library linked directly into `luma_subtitle` on macOS ARM64 (Metal embedded shaders + Accelerate), Windows x86_64, and Linux x86_64 — eliminating external `whisper-cli` and `tinyasr-cli` binaries across all three platforms (including Linux where no official `whisper-cli` prebuilt exists).
- **Warm in-memory model caching**: Both built-in engines cache their loaded model weights across batch jobs so multi-video queues no longer reload weights between files.
- **Live transcription progress (0%–100%) & cooperative cancellation**: Both engines report real-time progress via atomic counters polled by `worker.blood` (displayed in task progress bars and the bottom status bar) and honor cooperative cancel flags cleanly without killing child processes.
- **Cleaner single-binary packaging**: Removed standalone `tinyasr-cli` from macOS `.dmg`, Windows NSIS `setup.exe`, and Linux `.tar.gz`; Environment Readiness now reports both **TinyASR** and **Whisper** as built-in and ready out of the box.

## 2.2.0 — 2026-12-31

### Background execution, concurrency, managed tools, per-task overrides & CLI translation (Batch 2)
- **Non-blocking background jobs**: Transcription, translation, batch runs, model/tool downloads, translation connection tests, and update check/install now run on a Blood `PoolTasks` worker. The window stays responsive, and the status bar shows the running job plus live task status. A **停止当前任务 / Stop Job** button cancels the job, aborts the in-flight child process (Windows children are tied to a Job Object so the helper cannot leave orphans), and keeps completed translation shards for resume.
- **Real multi-task concurrency**: Batch transcribe, translate, pipeline, and retry-failed honor `max_concurrency` (clamped to 1..4) and run up to that many tasks in parallel, writing results back to the UI and `tasks.json`.
- **One-click managed tool install**: 「环境就绪状态」 now has **一键安装 ffmpeg** and **一键安装 whisper-cli**. Windows downloads the verified GyanD ffmpeg essentials zip and the latest whisper.cpp Windows x64 zip, extracts them with hidden PowerShell `Expand-Archive` into the config `tools/` directory, and binds the discovered binary. macOS uses an existing Homebrew binary or `brew install`. Linux installs the BtbN static ffmpeg tarball into `tools/ffmpeg`; whisper.cpp publishes no official Linux binary, so Linux reuses an existing whisper-cli or Homebrew install and otherwise reports that limitation.
- **Per-task overrides**: 「字幕与详情」 can override ASR engine, source language, target language, export format, and bilingual mode for one task. Empty means follow global settings. Overrides persist in `tasks.json` and older v2.1.4 task files still load.
- **External CLI translation backend**: Settings can switch between OpenAI-compatible HTTP and an external CLI command. The command receives the shard prompt on stdin, or via a `{prompt_file}` argument, and prints translation JSON to stdout. Shard checkpoints and resume work for both backends, including the `translate` and `run` CLI commands. Windows launches the CLI through `luma-nowindow.exe`.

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

## 1.2.5 — 2026-10-13

### Subtitle workbench
- Put readable, aligned source and translated cues at the center of task details. Keep task settings in a collapsible inspector and logs in a bounded drawer so controls remain reachable in compact windows.
- Carry cue selection into editing and show missing, duplicate, or mismatched cue references explicitly. Preserve snapshot-checked saving and unsaved-draft navigation protection.
- Unify the task queue, settings, keyboard focus, selection, and status styling. Keep advanced explanations behind disclosures and retain one-click local setup consent.
- Use lowercase luma in the interface. Installed application, executable, data-directory, and updater identities stay compatible.

### Validation boundary
- Add component and browser-fixture regression coverage for compact layouts, cue pairing, edit continuity, queue actions, and settings drafts. Browser previews use sample data and are excluded from the shipping application.
- Preserve the native Windows/macOS installation IPC and ASR compatibility gates. No new inference, hardware-performance, or credential-storage claims.

## 1.2.4 — 2026-10-11

### One-click local subtitle setup
- Replace the optional-engine component wall with a compact setup card: ready components, remaining download size and one primary action. Move model choices, versions, sources, repair/removal and detailed environment guidance into advanced sections.
- Confirm the missing runtime, recognition model and required Qwen timing model together, then install them sequentially through the existing verified installer. Exact runtime plan and third-party terms acceptance remain required; model licenses are disclosed separately.
- Stop on failure or cancellation and keep completed components. Retry rechecks installed files and skips exact, verified matches. Leaving the setup page stops the owned queue; cancellation after activation may finish the current component but never starts another. Model downloads do not gain byte-level pause/resume.
- Enable the explicit configuration action only when all required managed components are verified. Filling the configuration still requires the existing Settings or task Save action.

### Validation boundary
- Add planner, queue and UI regression coverage for duplicate clicks, interrupted steps, stale selections and terms, cancellation, consent reuse, fresh retries and validated configuration use. The developer-only browser preview uses deterministic data and cannot download or install real components.
- Retain native Windows/macOS installation IPC gates, production fixture isolation and the existing optional-ASR compatibility gates. Default Whisper behavior, local translation, credential storage and installer trust checks are unchanged. This UI change makes no new inference, speed, GPU or memory-fit claims.

## 1.2.3 — 2026-10-11

### Local translation installation reliability
- Move the 64 KiB asynchronous SHA-256 read buffer to the heap, reducing stack pressure through the installation IPC futures while retaining exact sizes, SHA-256 pins, redirect restrictions and extraction limits.
- Bound GPU detection by time and output on an owned worker. A missing or unresponsive NVIDIA driver no longer blocks an async executor indefinitely.
- Report model activation/rename failures as terminal failures in backend download status. Guard settings polls against newer progress events and keep the entire local install/download/save operation locked against repeated clicks.
- Validate managed llama.cpp installations against the current reviewed artifact identities and a complete bounded file-integrity receipt. Missing DLLs, corrupt files and stale installs trigger staged repair. Preserve the previous directory and its incidental user-added files in a recoverable backup, leave external binaries and the standard model directory untouched, and prefer the newly installed managed bundle over legacy copies. Repair is refused when a currently selected model/runtime lives inside the engine tree; historical/custom paths within a repaired tree may need reselection from its backup.
- Prefer the reviewed CPU package for new Windows installs without an NVIDIA hint. Absence of NVIDIA is no longer treated as proof of Vulkan support; CPU translation can be slower. Previously verified current managed backend choices are retained. NVIDIA selection is still a hint, not a guarantee of CUDA compatibility.
- Retain a bounded, sanitized llama-server startup diagnostic tail and process exit status, including Windows hexadecimal status. Successful startup stops diagnostic retention; no automatic retry of generated translation output is added.

### Validation boundary
- Add native release-mode installation IPC regression checks with a real webview, generated Tauri command wrappers, fixed small fixture data, isolated temporary directories and a separate subprocess per case. Shipping app builds keep the fixture features disabled.
- The inline-buffer comparison isolates the old versus heap buffer representation in the candidate command path. It is not a full v1.2.2 reproduction. The reported Windows application exit has not been reproduced on the user's machine, and this release does not claim a confirmed stack-overflow root cause.
- Native fixture checks establish installation/error-state behavior, not real model inference, GPU compatibility, performance, or user-hardware coverage. Existing credential storage and optional/default transcription-engine behavior are unchanged.

## 1.2.2 — 2026-10-11

### Local translation engine
- Update the reviewed llama.cpp pins from b11243 to the current upstream b11552 build for macOS arm64 and Windows x64 (CUDA 12.4, Vulkan, CPU and CPU arm64). The previous pin could break local translation on some systems after 1.2.1 changed the installer from an upstream “latest release” download to a fixed, reviewed build.
- Re-verify every executable pin against the upstream release metadata: exact byte sizes and SHA-256 digests were re-downloaded and confirmed for all five llama.cpp payloads and the byte-identical CUDA runtime package.
- Re-validate the extraction bounds against the new payloads: the reviewed CUDA/Vulkan/CPU zips and the macOS tar were fully extracted under the production limits, and the reviewed Metal tar bound now accounts for the materialized dylib links.
- The CUDA runtime (`cudart-llama-bin-win-cuda-12.4-x64.zip`) is byte-identical between builds; the pin now points at the current release while preserving the same digest.

### Validation boundary
- Rust regression tests pass on the new pins. The new Metal tar extraction test runs the reviewed tar against the real b11552 archive; it is skipped when the local validation fixture is absent.
- The prior 1.2.1 review boundary is unchanged: no new inference, performance or physical-hardware claims. Windows engine compatibility was not re-tested on native Windows hardware in this environment; the platform matrix in the Release workflow remains the native build gate.

## 1.2.1 — 2026-10-10

### Security and reliability
- Bind API credentials to normalized provider/origin. Saved tasks cannot borrow a key from a different current endpoint. Existing ambiguous keys require explicit one-origin binding in Settings; API redirects are refused.
- Run OpenCode only through an isolated text-only profile for reviewed version 1.18.35. Global/project plugins, MCP, inherited overrides, tool use and subagents are disabled; effective configuration and tool-denial checks run before subtitle submission. Unsupported versions and managed/custom provider profiles fail closed. Existing built-in provider logins remain usable; no new credentials or login is created automatically.
- Bound CLI detection, model listing and translation by time/output, with owned process groups or Windows Jobs and cancellation/reaping. Abandoned source-build requests also stop owned processes before staging cleanup.
- Pin new FFmpeg, whisper.cpp, llama.cpp, Whisper/Silero and Hy-MT2 downloads to reviewed URLs, revisions, SHA-256 and exact sizes. Strict resume, redirect, extraction and atomic activation checks preserve an existing working install on failure. Existing user-supplied/bundled binaries are not retroactively certified.
- Restrict renderer content/network policy. Existing SQLite credential storage is intentionally retained; it remains readable to sufficiently privileged local software and backups. This release does not encrypt or migrate stored keys.

### Queue and memory
- Fix fresh optional-engine tasks incorrectly requiring a legacy whisper.cpp model path. Original-engine tasks keep that requirement.
- Remove the unused completed-subtitle memory cache entirely. In-flight results stay operation-owned; persisted previews and exports load on demand, avoiding cumulative retained subtitle text after jobs complete.

### Validation boundary
- Regression coverage includes saved-task credential mismatches, explicit legacy binding, fresh-settings optional-engine queue UI flows, bounded child-process lifecycle and legacy artifact trust/extraction.
- The pinned native OpenCode proof uses a disposable loopback dummy provider, forced filesystem/command/MCP/subagent tool calls and a private-file canary. It uses no real credentials or paid model service. It establishes the reviewed profile's capability boundary, not a general OS sandbox for arbitrary custom commands or malicious user-installed executables.
- Native app checks, applicable existing optional-runtime tests and independent review are release gates. This patch does not add new Qwen/MLX/CUDA inference, performance, peak-memory or physical-desktop GUI claims; 1.2.0's documented limitations still apply.

## 1.2.0 — 2026-10-10

### Optional local transcription engines
- Add experimental Whisper acceleration with faster-whisper on CPU/CUDA and MLX Whisper on native Apple Silicon. Keep the existing whisper.cpp engine and GGML/Turbo models as the default path.
- Add experimental Qwen3-ASR 0.6B/1.7B with a separate mandatory Qwen3-ForcedAligner model for validated subtitle timestamps. The Qwen adapter supports CPU/CUDA; macOS Qwen uses CPU.
- Reuse an optional engine's loaded model between jobs, report the observed device and cold/warm timings, and release its process and memory on cancellation or shutdown.
- Add local capability/model checks, actionable setup errors, storage estimates, and forced-alignment/CJK subtitle validation.

### Setup and compatibility
- Add user-triggered installation of verified private engine components and separate model downloads, with size/storage information, progress, cancellation, repair, removal and atomic activation. No user-installed Python, terminal commands, system PATH changes or automatic first-launch downloads.
- Assemble exact pinned binary wheels with the app's private pinned pip, fully offline, after the user reviews sources and applicable terms. The published Windows CPU wheel was source-built; app setup downloads that pinned wheel and does not compile or resolve dependencies over the network.
- Enable all four opt-in experimental managed recipes with exact input pins and applicable terms. Windows Whisper uses the separately published CPU-only CTranslate2 wheel with its full native notices and one-thread cleanup policy; no vendor CUDA/MKL/OpenMP wheel is substituted.
- Managed components provide Windows Whisper CPU, Apple Silicon MLX Whisper/Metal, and Qwen CPU on both platforms. They do not include CUDA; advanced external runtimes remain optional. Failed setup retains the previous component and never deletes external models.
- Existing settings, downloaded GGML models, results, subtitle import/export and updater configuration are preserved. Existing users do not need Python or receive optional-runtime requirements unless they select a new engine.
- Qwen CPU keeps both ASR and aligner weights resident as float32. The 0.6B pair needs roughly 7.5 GB for weights alone, plus runtime/audio/activation memory; do not assume an 8 GB device can run it.

### Validation boundary
- Windows/macOS regression coverage includes the optional worker protocol, cancellation, shutdown, stale-result handling, Unicode paths and legacy defaults.
- A real Linux CPU faster-whisper tiny-model smoke passed transcription, timed SRT/export, warm reuse, cancellation and recovery. Actual Qwen package imports/API compatibility were checked without loading Qwen weights.
- All four native runtime jobs passed at source `401c344b6e9786ba52af280639b57b7c3ed27dbf` in [run 38026666599](https://github.com/csic21/luma-subtitle/actions/runs/38026666599), including private install/repair/cancel/remove. A real Metal tensor check passed; MLX speech inference remains unverified.
- The published Windows CPU wheel passed fresh fixed-path byte repeatability. Native reference checks passed Tiny/JFK cold/warm timed inference, model switch, unload and normal EOF under the one-thread policy. Actual Rust receipt-selected tests passed SRT/export, active cancellation/recovery and process/lease cleanup under a test-owned managed root/catalog. Global embedded-catalog path selection and full desktop UI/queue behavior remain untested.
- Exact-final-source app checks, all four native runtime jobs and independent review remain separate gates before merge and the 1.2.0 application release.
- A bounded Windows CPU Qwen3-ASR 0.6B + ForcedAligner-0.6B proof passed at source `401c344b6e9786ba52af280639b57b7c3ed27dbf` in [run 38028126893](https://github.com/csic21/luma-subtitle/actions/runs/38028126893). The exact pinned 3,720,689,099-byte model pair downloaded successfully, and the 11-second JFK fixture produced three valid timestamped segments. Cold-worker elapsed was 36.875 seconds, including startup/model loading, ASR/alignment and process completion, excluding setup/downloads. Resource gating and owned cache/private-output cleanup passed. This is a single-host functional check, not a real-time or performance claim.
- The earlier bounded Windows Qwen attempt at source `0875deb4430ac84de1fabc80a9f4454589e13fba` in [run 38024179671](https://github.com/csic21/luma-subtitle/actions/runs/38024179671) passed fresh native readiness and resource gates, downloaded five metadata/tokenizer files (1,736,805 bytes), then rejected the first model-weight redirect before inference. Owned child/cache/private-output cleanup was confirmed; the exact rejected host was not recorded. The two-host CDN compatibility correction was independently documented; the later successful run does not establish the earlier rejected host.
- Qwen 1.7B/macOS inference, warm reuse, Qwen managed-worker lifecycle/cancellation/export/GUI, general memory fit and peak memory, MLX speech and CUDA inference/GPU performance, representative quality/speed comparisons, and a full native desktop UI/queue smoke remain unverified. New engines remain opt-in and experimental; no speed or quality improvement is promised.

## 1.1.15 — 2026-10-09

### Subtitle editing
- Search subtitle text, jump to cue IDs, compare source and translation, and edit translated cues without changing IDs or timing.
- Save pending task settings before starting an operation, prevent duplicate submissions, and refresh previews when result content changes.

### Reliable jobs and exports
- Version results and guard publication by the current task attempt so cancelled or obsolete work cannot replace newer results.
- Invalidate translations after retranscription or translation-setting changes. Preserve previous exports and roll back new export files when publication fails.
- Make API, CLI, and local-model translation cancellation responsive, and clean up owned processes and output readers.

### Translation and transcription
- Refill bounded translation slots as each shard finishes, checkpoint completed shards immediately, and retry transient API failures with a limited budget.
- Accept valid translated dialogue containing phrases such as “I cannot” without unnecessary retry; reject duplicate IDs and blank translations.
- Report transcription progress, elapsed time, timing breakdowns, and the observed inference backend. Avoid oversubscribing low-core machines.
- Fix the macOS Whisper source-release URL and response contract.

### Validation and compatibility
- Add Windows/macOS pull-request checks and focused lifecycle, parser, editing, and cancellation regressions.
- API-key storage, updater keys, and model-quality defaults are unchanged.
- Actual inference-speed gains have not been benchmarked on user hardware. Native desktop UI and visual checks were not performed in this validation environment.
