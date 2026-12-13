import type { AsrConfig, SettingsState, TargetLanguageOption, WhisperLanguageOption, ModelPresetView } from "@/types";

export const defaultAsrConfig: AsrConfig = {
  engine: "whisper-cpp",
  python_path: "",
  model_path: "",
  aligner_path: "",
  device: "auto",
};

export const defaultSettings: SettingsState = {
  base_url: "https://api.openai.com",
  base_url_is_complete: false,
  model: "gpt-4o-mini",
  temperature: 0.2,
  translation_shard_size: 200,
  whisper_model_path: "",
  asr: { ...defaultAsrConfig },
  whisper_language: "auto",
  target_language: "简体中文",
  has_api_key: false,
  translation_provider: "api",
  translation_cli_tool: "opencode",
  translation_cli_command: "opencode",
  translation_cli_model: "",
  translation_cli_args: "",
  translation_local_model_path: "",
};

export const languageOptions: TargetLanguageOption[] = [
  { value: "简体中文", labelKey: "language.simplifiedChinese" },
  { value: "繁体中文", labelKey: "language.traditionalChinese" },
  { value: "English", labelKey: "language.en" },
  { value: "日本語", labelKey: "language.ja" },
  { value: "한국어", labelKey: "language.ko" },
  { value: "Deutsch", labelKey: "language.de" },
  { value: "Français", labelKey: "language.fr" },
  { value: "Español", labelKey: "language.es" },
];

export const whisperLanguageOptions: WhisperLanguageOption[] = [
  { value: "auto", labelKey: "language.auto" },
  { value: "zh", labelKey: "language.chinese" },
  { value: "en", labelKey: "language.en" },
  { value: "ja", labelKey: "language.ja" },
  { value: "ko", labelKey: "language.ko" },
  { value: "de", labelKey: "language.de" },
  { value: "fr", labelKey: "language.fr" },
  { value: "es", labelKey: "language.es" },
  { value: "it", labelKey: "language.it" },
  { value: "pt", labelKey: "language.pt" },
  { value: "ru", labelKey: "language.ru" },
];

export const CUSTOM_MODEL_SELECT_VALUE = "__custom_model__";

export const translationLocalModelPresets: ModelPresetView[] = [
  {
    id: "hy-mt3-1.8b-q8",
    labelKey: "model.hyMt318b",
    fileName: "Hy-MT3-1.8B-Q8_0.gguf",
  },
  {
    id: "hy-mt3-7b-q4",
    labelKey: "model.hyMt37b",
    fileName: "Hy-MT3-7B-Q4_K_M.gguf",
  },
];

export const whisperModelPresets: ModelPresetView[] = [
  {
    id: "tiny",
    labelKey: "model.tiny",
    fileName: "ggml-tiny.bin",
  },
  {
    id: "base",
    labelKey: "model.base",
    fileName: "ggml-base.bin",
  },
  {
    id: "small",
    labelKey: "model.small",
    fileName: "ggml-small.bin",
  },
  {
    id: "large-v3-turbo-q5_0",
    labelKey: "model.largeTurbo",
    fileName: "ggml-large-v3-turbo-q5_0.bin",
  },
  {
    id: "large-v3-q5_0",
    labelKey: "model.largeV3",
    fileName: "ggml-large-v3-q5_0.bin",
  },
];

