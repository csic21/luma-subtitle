# Luma Subtitle（Blood 原生版）

Luma Subtitle 是一款本地优先的视频字幕转写与翻译桌面工作台，现已从 Tauri（Rust + React/TypeScript）全量迁移至 Anomaly / OpenCode 出品的 **Blood** 语言（`v0.0.27`）。

- **彻底告别 Tauri / Electron / Node / WebView**：基于 Blood 自带的原生桌面窗口框架 `pkg/ui`（`ui.app.run`、`ui.kit`、`ui.desktop.Host`）构建。
- **单文件轻量原生可执行程序**（Linux x86_64 仅约 1.9 MB），同时内置**原生桌面 GUI** 与**无头 CLI**。
- **本地离线转写**：调用 `ffmpeg` 提取 16 kHz 单声道 WAV，再调用 `whisper.cpp`（`whisper-cli`）本地转写；默认支持 Silero VAD，内置固定版本 Whisper 模型预设清单。
- **OpenAI 兼容接口翻译 + 断点续翻**：支持 OpenAI、DeepSeek、Qwen/DashScope、Ollama、LM Studio；自动分片、重试、关闭 Qwen/DeepSeek 思考输出，每完成一个分片立即落盘 `translation-checkpoint.json`，中途断连（如本地 Ollama/LM Studio 超时）后可一键从失败处续翻。
- **系统 `curl` 承载 HTTPS**：鉴于 Blood 自带 `pkg/tls` 仍处于未审计 pre-alpha 阶段，所有 HTTPS API 调用与模型下载均通过可替换的 `HttpTransport` 服务委托给系统 `curl`，走操作系统标准 TLS。
- **Windows x64 `whisper.cpp` Nightly 选包**：自动跳过无附件的正式版（如 `v1.9.4`），从近期包含 Windows x64 CUDA/CPU 压缩包的 nightly 发布中挑选。
- **多格式与双语导出**：支持导入 SRT / VTT / Whisper JSON，支持导出 SRT / VTT / ASS，支持仅译文、仅原文、译文在上、原文在上四种双语排布。

## 环境要求

- **Blood `v0.0.27`**（https://github.com/anomalyco/blood/releases/tag/v0.0.27）
- **Clang 16+**（Blood 原生链接所需）
- 运行期外部工具（在 `PATH` 中或在设置页配置）：`ffmpeg`、`whisper-cli`（`whisper.cpp`）、`curl`

## 编译、测试与运行

```bash
# 类型与所有权检查
blood check

# 运行单元测试（字幕解析/导出、配置持久化、ffmpeg/whisper 命令构建、Windows x64 nightly 选包、分片断点续翻、ui.desktop.Host.Memory 界面状态测试）
blood test

# 编译原生二进制（生成 ./luma_subtitle）
blood build

# 启动原生桌面 GUI
./luma_subtitle

# 或使用 CLI 子命令
./luma_subtitle --help
./luma_subtitle models
./luma_subtitle settings init
./luma_subtitle convert input.srt output.ass
./luma_subtitle transcribe video.mp4 output.srt
./luma_subtitle translate input.srt translated.srt
./luma_subtitle run video.mp4 translated.srt
```

## 目录结构

- `package.blood` / `package.lock` — Blood 包清单（依赖 `ui`、`ui.app`、`ui.desktop`）
- `src/subtitles.blood` — SRT / VTT / Whisper JSON 解析、SRT / VTT / ASS 渲染、双语排布、重复语气词折叠、FNV-1a 指纹
- `src/settings.blood` — JSON 配置持久化（`settings.json`）、标准配置目录解析、OpenAI 接口地址规范化
- `src/media.blood` — `ffmpeg` 与 `whisper-cli` 命令构建与执行、固定版本 Whisper/Silero VAD 模型目录、Windows x64 nightly 选包、`curl` 下载器
- `src/translate.blood` — `HttpTransport` 服务（默认 `CurlTransport`）、翻译 Prompt 与请求构建、`<think>` 与代码块清理、分片重试与断点续翻引擎
- `src/app.blood` — 原生桌面工作台 GUI（任务队列 / 字幕编辑 / 引擎与 API 设置 / 模型与工具 / 运行日志）
- `src/main.blood` — GUI + CLI 统一入口
- `src/luma_tests.blood` — 单元测试与内存桌面宿主（`ui.desktop.Host.Memory`）UI 测试

## 平台说明

- **Linux / macOS (Apple Silicon)**：Blood `v0.0.27` 提供官方预编译工具链。
- **Windows x86_64**：Blood `v0.0.27` 的 Windows 预编译包仍标注为实验状态，正式发布 Windows 安装包前建议在 Windows 真机上实测窗口渲染、文件选择对话框与 `curl.exe` 行为。
- 多平台 Blood CI/CD 工作流位于 `.github/workflows/ci.yml` 与 `.github/workflows/release.yml`（macOS 打包为内含 `Luma Subtitle.app` 的 `.dmg`，Linux 打包为 `.tar.gz`，并生成 `SHA256SUMS.txt` 与 `update.json`）。
