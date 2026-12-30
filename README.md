# Luma Subtitle (Blood Native Edition)

Luma Subtitle is a local-first subtitle transcription and translation desktop workbench, migrated completely from Tauri (Rust + React/TypeScript) to Anomaly/OpenCode's **Blood** programming language (`v0.0.27`).

- **Zero Tauri, zero Electron, zero Node/WebView**: Native desktop GUI built directly on Blood's `pkg/ui` (`ui.app.run`, `ui.kit`, `ui.desktop.Host`).
- **Single small native binary** (~1.9 MB on Linux x86_64) providing both the **Desktop GUI** and a **headless CLI**.
- **Local speech-to-text**: Extracts 16 kHz mono WAV via `ffmpeg` and runs local `whisper.cpp` (`whisper-cli`) with Silero VAD support and pinned Whisper model presets.
- **OpenAI-compatible translation with resume-from-failure (续翻)**: Supports OpenAI, DeepSeek, Qwen/DashScope, Ollama, and LM Studio with sharding, retry, Qwen/DeepSeek thinking-off controls, and per-shard checkpoint persistence (`translation-checkpoint.json`).
- **Audited OS TLS via `curl`**: Because Blood's `pkg/tls` is unaudited pre-alpha, all HTTPS API calls and model/binary downloads use the system `curl` subprocess through a swappable `HttpTransport` Blood service.
- **Windows x64 `whisper.cpp` nightly asset selection**: Automatically skips releases without binary assets (such as formal tags like `v1.9.4`) and picks the latest release with matching Windows x64 CUDA/CPU zip assets.
- **Multi-format & bilingual export**: Parse SRT / VTT / Whisper JSON and export SRT / VTT / ASS in translated-only, source-only, or bilingual layouts.

## Prerequisites

- **Blood `v0.0.27`** (https://github.com/anomalyco/blood/releases/tag/v0.0.27)
- **Clang 16+** (required by Blood native linking)
- Runtime tools on `PATH` (or configured in Settings): `ffmpeg`, `whisper-cli` (`whisper.cpp`), and `curl`

## Build, Test & Run

```bash
# Typecheck & ownership check
blood check

# Run unit tests (subtitles, settings, ffmpeg/whisper builders, Windows x64 picker, resume translation, UI Host.Memory)
blood test

# Build native binary (./luma_subtitle)
blood build

# Launch native Desktop GUI
./luma_subtitle

# Or use CLI mode
./luma_subtitle --help
./luma_subtitle models
./luma_subtitle settings init
./luma_subtitle convert input.srt output.ass
./luma_subtitle transcribe video.mp4 output.srt
./luma_subtitle translate input.srt translated.srt
./luma_subtitle run video.mp4 translated.srt
```

## Project Layout

- `package.blood` / `package.lock` — Blood package manifest (`ui`, `ui.app`, `ui.desktop`)
- `src/subtitles.blood` — SRT / VTT / Whisper JSON parsers, SRT / VTT / ASS renderers, bilingual modes, vocalization collapse, FNV-1a fingerprinting
- `src/settings.blood` — JSON settings persistence (`settings.json`), config dir resolution, OpenAI endpoint normalization
- `src/media.blood` — `ffmpeg` & `whisper-cli` command builders/runners, pinned Whisper & Silero VAD model catalog, Windows x64 nightly release picker, `curl` downloader
- `src/translate.blood` — `HttpTransport` service (`CurlTransport`), prompt/payload builder, `<think>`/fence-stripping response parser, sharded retry & checkpoint resume engine
- `src/app.blood` — Native desktop workbench GUI (`ui.app.run`, `ui.kit`, `ui.desktop.Host`)
- `src/main.blood` — Unified GUI + CLI entry point
- `src/luma_tests.blood` — Unit & in-memory UI test suite

## Platform Notes

- **macOS (Apple Silicon) & Linux**: Supported by Blood `v0.0.27` prebuilt toolchains.
- **Windows x86_64**: Blood `v0.0.27` ships an experimental Windows x86_64 toolchain; GUI windowing, native file dialogs, and `curl.exe` behavior should be verified on a Windows host before cutting a Windows release.
- Multi-platform Blood CI/CD workflows live in `.github/workflows/ci.yml` and `.github/workflows/release.yml` (producing a macOS `Luma Subtitle.app` inside a `.dmg`, the Linux `.tar.gz`, `SHA256SUMS.txt`, and `update.json`).
