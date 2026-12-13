# Luma Subtitle

[English](README.md)

Luma Subtitle 是一款桌面端视频字幕生成与翻译工具。导入视频后，应用会通过 FFmpeg 抽取音频，调用本地 whisper.cpp 生成原文字幕，再通过 OpenAI 兼容接口、本机 Hy-MT3 模型或 CLI 完成翻译并输出标准 SRT 文件。

项目面向个人创作者、课程剪辑、访谈整理和跨语言内容制作场景，将视频转写、字幕翻译、模型准备、依赖检查、任务队列和任务输出集中在同一个本地工作台中完成。

macOS 版本面向 Apple Silicon 设备。自动编译 FFmpeg 和 whisper.cpp 需要 macOS 11.0 或更高版本、Xcode Command Line Tools 和 `cmake`；whisper.cpp 会以 Metal 后端构建。

## 项目效果

![Luma Subtitle 首页](screenshots/homepage.jpg)

## 核心能力

- 视频导入与任务管理：选择视频、输出目录、源语言、目标语言和翻译配置后启动任务。
- 本地转写：使用 whisper.cpp 在本机完成语音识别，支持选择本地 Whisper 模型文件。
- 字幕校对：支持全文搜索、按编号跳转、原译文对照，以及逐条修改原文或译文，保留序号和时间轴。改原文后需重新翻译；改译文后需重新导出，已有导出文件会保留。
- 结果版本：重新转写或更换翻译配置时自动失效旧译文；预览随结果版本刷新。任务配置未保存时，运行会先保存当前配置。
- 重复语气词清理：每条字幕内识别到的语气词连续重复 6 次及以上时，在翻译前缩成 3 次加省略号，保留正常台词和时间轴。
- 字幕翻译：支持 OpenAI 兼容 API、本机 Hy-MT3 GGUF（llama.cpp）或本地 CLI（如 opencode）。
- SRT 输出：每次任务生成原文字幕和目标语言字幕，便于直接导入剪辑软件或播放器。
- 任务队列：支持批量转写、翻译和导出，也可以开启从转写到翻译再到导出的自动链路。
- 环境面板：检查 FFmpeg、whisper.cpp、模型目录和依赖目录，支持下载运行依赖与模型预设。
- 平台支持：当前重点支持 Windows x64 与 macOS Apple Silicon。

## 隐私与凭据

- 视频、音频抽取和 whisper.cpp 转写在本机执行。
- API 翻译会把字幕文本发到用户配置的 OpenAI 兼容接口。本地模型翻译在本机运行 llama.cpp 和 Hy-MT3 GGUF。
- API Key 保存在应用用户数据目录的本地 SQLite 数据库中。
- 仓库不应提交本地模型、FFmpeg/whisper 二进制、任务中间文件、开发日志、个人配置或 API Key。

## 技术栈

- Tauri 2
- React 18
- TypeScript
- Vite
- Rust
- whisper.cpp
- llama.cpp
- FFmpeg

## 支持平台

- Windows x64：检测到 NVIDIA GPU 时使用 CUDA 版 whisper.cpp，否则使用 BLAS/CPU 版。本地翻译会安装官方 llama.cpp：有 NVIDIA 用 CUDA 12，否则优先 Vulkan，再退回 CPU。
- macOS Apple Silicon：优先使用本机已安装或随应用内置的 arm64 `ffmpeg` 与 `whisper-cli`；缺失时可从官方源码自动编译 FFmpeg 与 Metal 版 whisper.cpp。本地翻译下载官方 Metal 版 llama.cpp macOS arm64 包。

暂不适配 Intel Mac。

## 开发环境

- Node.js 20+
- pnpm 9+
- Rust 1.80+
- Windows：NVIDIA 驱动与 CUDA 可用 GPU 可用于加速转写，非必需
- macOS Apple Silicon：macOS 11.0+、Xcode Command Line Tools、`cmake`

## 安装依赖

```powershell
pnpm install
```

## 准备本地依赖

应用内“环境”面板会显示固定的“依赖目录”和“模型目录”。

点击“下载到依赖目录”会：

- Windows：下载并解压 `ffmpeg.exe` 与最匹配当前环境的 CUDA、BLAS 或 CPU 版 `whisper-cli.exe`。
- macOS Apple Silicon：优先使用本机已安装或内置的成品依赖；缺失时下载官方源码并在本机编译，不调用 Homebrew，也不下载非官方 macOS 二进制。

macOS 自动编译条件：

- Apple Silicon 设备，macOS 11.0 或更高版本。
- 已安装 Xcode Command Line Tools，确保 `clang`、`make`、`tar` 和 `sh` 可用。
- 已安装 `cmake`，用于配置和构建 whisper.cpp。
- 构建过程需要访问 FFmpeg 官方源码包和 `ggml-org/whisper.cpp` GitHub release 源码包。

macOS 自动编译来源与配置：

- FFmpeg 从 `https://ffmpeg.org/releases/` 下载官方源码包，本机编译时启用 `VideoToolbox`、`AudioToolbox` 和 `AVFoundation`。
- whisper.cpp 从 `ggml-org/whisper.cpp` 官方 GitHub release 源码包下载，本机通过 CMake 编译启用 `GGML_METAL=ON` 的 `whisper-cli`。
- whisper.cpp 构建会显式使用 `macOS 11.0` deployment target，以满足 Apple Silicon 和 C++17 `std::filesystem` 的系统要求。

如需跳过应用内编译，可以在发布流程中预置依赖，或在用户本机提前安装到 PATH。开发时也可以把可执行文件放到：

- `src-tauri/resources/bin/macos-arm64/ffmpeg`
- `src-tauri/resources/bin/macos-arm64/whisper-cli`

发布构建会打包 `src-tauri/resources` 下的内容。macOS 可执行文件需要保留执行权限：

```zsh
chmod +x src-tauri/resources/bin/macos-arm64/ffmpeg
chmod +x src-tauri/resources/bin/macos-arm64/whisper-cli
```

应用查找顺序：应用数据目录、内置资源、常见 macOS 可执行路径、系统 PATH。

Whisper 模型可以放在任意位置，在应用内选择模型文件即可。Apple Silicon 推荐优先使用 `large-v3-turbo-q5_0` 或 `small`，根据内存和转写速度取舍。

本地翻译模型同样下载到应用 `models` 目录，不打进安装包。

| 预设 | 文件 | 大小 | 下载 |
| --- | --- | --- | --- |
| Hy-MT3 1.8B Q8_0 | `Hy-MT3-1.8B-Q8_0.gguf` | 1.8 GB | https://huggingface.co/tencent/Hy-MT3-1.8B-GGUF/resolve/main/Hy-MT3-1.8B-Q8_0.gguf |
| Hy-MT3 7B Q4 | `Hy-MT3-7B-Q4_K_M.gguf` | 4.8 GB | https://huggingface.co/tencent/Hy-MT3-7B-GGUF/resolve/main/Hy-MT3-7B-Q4_K_M.gguf |

在设置里把翻译方式选成「本地模型」，再点「安装本地翻译」。应用会把 `llama-server` 装进依赖目录；如果还没选 GGUF，会接着下载 1.8B 预设。已经下载到本地的预设会直接出现在「本地翻译模型」下拉里（带「已下载」标记），选中即可使用，不用再去文件夹里找；想用其他 GGUF 文件时点下拉旁的文件夹按钮选择。

## Whisper 模型预设

应用内“模型预设”会自动下载到应用数据目录的 `models` 文件夹，并自动写入“Whisper 模型”路径。也可以手动下载以下文件后在应用内选择：

| 预设 | 文件 | 大小 | 下载 |
| --- | --- | --- | --- |
| tiny | `ggml-tiny.bin` | 75 MiB | https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-tiny.bin |
| base | `ggml-base.bin` | 142 MiB | https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin |
| small | `ggml-small.bin` | 466 MiB | https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-small.bin |
| large-v3-turbo-q5_0 | `ggml-large-v3-turbo-q5_0.bin` | 547 MiB | https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-turbo-q5_0.bin |
| large-v3-q5_0 | `ggml-large-v3-q5_0.bin` | 1031 MiB | https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-large-v3-q5_0.bin |

## 可选转写引擎（实验性）

默认仍为 whisper.cpp，包括上方已有的 Turbo 预设。现有模型、任务结果和设置无需安装 Python，也无需手动迁移。

可在全局设置或任务配置中主动选择常驻本地 MLX/faster-whisper 引擎，或 Qwen3-ASR 0.6B/1.7B + 强制对齐模型。在应用内按需安装独立引擎组件，再单独选择模型下载，无需自行安装 Python、运行终端命令或修改系统 PATH。下载只在主动点击后开始，展示体积，并在校验通过后启用。托管组件提供 Windows x64 Whisper CPU、Apple Silicon MLX Whisper/Metal，以及两平台的 Qwen CPU；这些组件不包含 CUDA。已有外部运行环境可在高级设置中继续使用。

[离线安装指南](docs/OPTIONAL_ASR.md)提供应用内安装、模型格式、存储规划、故障恢复，以及可选的外部运行环境高级配置示例，设置页面也内置了同一份指南。新引擎尚未完成 Luma 实际音频基准测试，使用前应以自己的样本检查结果；不会替换原来的默认引擎。

应用会使用自己的私有 pip，在离线状态下安装版本与哈希固定的二进制依赖。安装前会展示来源与适用条款；无需手动输入 pip 命令，不在线解析依赖，也不改动系统 Python。已发布的 Windows CPU wheel 由源码构建；应用安装时只下载该固定版本，不在用户设备上编译。

Windows Whisper 使用已发布的 CPU 专用 CTranslate2 组件，并采用单线程策略以可靠释放模型。源码 `401c344b6e9786ba52af280639b57b7c3ed27dbf` 的[四个原生运行环境检查均已通过](https://github.com/csic21/luma-subtitle/actions/runs/38026666599)。Windows CPU 检查包含 Tiny 模型真实冷启动与热复用推理，以及通过安装回执选择组件的 Rust SRT/导出、取消/恢复、进程及使用锁清理。通过应用内置组件清单选择全局托管路径的流程，以及完整桌面界面/队列，仍未实测；1.2.0 应用发布前，最终源码仍须通过完整检查和独立审核。同一源码的[受限 Windows CPU Qwen 0.6B + 强制对齐测试](https://github.com/csic21/luma-subtitle/actions/runs/38028126893)已将 11 秒 JFK 音频生成三个带有效时间戳的片段。冷启动工作进程耗时约 37 秒，包含进程启动、模型加载、转写/对齐及进程退出，不含安装和下载；这不代表实时性能、普遍的内存适用性，也未验证 Qwen 1.7B/macOS 推理、热复用或 Qwen 取消/导出/界面流程。MLX 的真实语音推理仍未验证；已通过的 Metal 检查仅为张量运算。四个托管方案均保持实验性，未做性能基准承诺。

## 运行

```powershell
pnpm tauri:dev
```

macOS 上也可以直接运行同一条命令。

## 打包

```powershell
pnpm tauri:build
```

正式分发 macOS 包时，还需要在 macOS 机器上处理 `.icns` 图标、codesign 和 notarization。

## 应用更新

Luma Subtitle 使用官方 Tauri updater 插件。发布构建会把签名更新包和 `latest.json` 上传到 GitHub Releases。

首次配置时生成 updater 签名密钥：

```zsh
pnpm tauri signer generate -w ~/.tauri/luma-subtitle.key
```

将私钥内容保存为 GitHub Secret `TAURI_SIGNING_PRIVATE_KEY`。如果生成密钥时设置了密码，将密码保存为 `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`。公钥已提交到 `src-tauri/tauri.conf.json`。

应用检查的更新清单地址：

```text
https://github.com/csic21/luma-subtitle/releases/latest/download/latest.json
```

## 输出

每次任务可以生成：

- `{video_name}.source.srt`
- `{video_name}.{target_language}.srt`

任务中间文件会写入输出目录下的 `.luma-subtitle-work`。

## 仓库卫生

提交前建议确认：

- 不提交 `.env`、`.env.*`、私钥、证书、token 或真实 API Key。
- 不提交 `node_modules/`、`dist/`、`src-tauri/target/`。
- 不提交本地开发日志、布局检查截图、Whisper 模型和 FFmpeg/whisper 二进制。

## 开源协议

Luma Subtitle 使用 GNU General Public License v3.0 or later 授权。详情见 [LICENSE](LICENSE)。
