import { describe, expect, it } from "vitest";

import { canRunOperation, joinPath, operationRequirementIssues } from "./app-utils";
import type { TaskRecord } from "@/types";

function task(overrides: Partial<TaskRecord> = {}): TaskRecord {
  return {
    id: "task-1",
    source_type: "video",
    video_path: "/tmp/video.mp4",
    audio_path: null,
    file_name: "video.mp4",
    status: "created",
    stage: "created",
    message: "Waiting",
    progress: 0,
    settings: {
      target_language: "zh-CN",
      whisper_model_path: "/models/whisper.gguf",
      whisper_language: "auto",
      base_url: "https://api.openai.com",
      base_url_is_complete: false,
      model: "gpt-4.1-mini",
      temperature: 0.2,
      translation_shard_size: 30,
      translation_provider: "api",
      translation_cli_tool: "opencode",
      translation_cli_command: "opencode",
      translation_cli_model: "",
      translation_cli_args: "",
      translation_local_model_path: "",
    },
    created_at: 1,
    updated_at: 1,
    ...overrides,
  };
}

describe("joinPath", () => {
  it("joins with the directory separator style", () => {
    expect(joinPath("/models", "a.gguf")).toBe("/models/a.gguf");
    expect(joinPath("/models/", "a.gguf")).toBe("/models/a.gguf");
    expect(joinPath("C:\\Users\\me\\models", "a.gguf")).toBe("C:\\Users\\me\\models\\a.gguf");
    expect(joinPath("C:\\Users\\me\\models\\", "a.gguf")).toBe("C:\\Users\\me\\models\\a.gguf");
    expect(joinPath("", "a.gguf")).toBe("a.gguf");
  });
});

describe("operation readiness", () => {
  it("blocks transcription until the model and local tools are configured", () => {
    const pending = task({
      settings: {
        ...task().settings,
        whisper_model_path: "",
      },
    });

    expect(operationRequirementIssues(pending, "transcribe", { environmentReady: false, hasApiCredential: false, llamaReady: false })).toEqual([
      "missingWhisperModel",
      "missingEnvironment",
    ]);
    expect(canRunOperation(pending, "transcribe", { environmentReady: false, hasApiCredential: false, llamaReady: false })).toBe(false);
  });

  it("allows audio tasks to be transcribed with the same local prerequisites", () => {
    const ready = task({
      source_type: "audio",
      video_path: null,
      audio_path: "/tmp/interview.m4a",
      file_name: "interview.m4a",
    });

    expect(operationRequirementIssues(ready, "transcribe", { environmentReady: true, hasApiCredential: false, llamaReady: false })).toEqual([]);
    expect(canRunOperation(ready, "transcribe", { environmentReady: true, hasApiCredential: false, llamaReady: false })).toBe(true);
  });

  it("blocks translation until source subtitles and translation API configuration are ready", () => {
    const pending = task({
      source_srt_path: "",
      settings: {
        ...task().settings,
        base_url: "",
        model: "",
      },
    });

    expect(operationRequirementIssues(pending, "translate", { environmentReady: true, hasApiCredential: false, llamaReady: false })).toEqual([
      "missingSourceSubtitles",
      "missingBaseUrl",
      "missingTranslationModel",
      "missingApiKey",
    ]);
    expect(canRunOperation(pending, "translate", { environmentReady: true, hasApiCredential: false, llamaReady: false })).toBe(false);
  });

  it("allows export with source subtitles even when translation configuration is missing", () => {
    const ready = task({
      source_srt_path: "/tmp/video.srt",
      settings: {
        ...task().settings,
        base_url: "",
        model: "",
      },
    });

    expect(operationRequirementIssues(ready, "export", { environmentReady: false, hasApiCredential: false, llamaReady: false })).toEqual([]);
    expect(canRunOperation(ready, "export", { environmentReady: false, hasApiCredential: false, llamaReady: false })).toBe(true);
  });

  it("blocks CLI translation until command and model are configured", () => {
    const pending = task({
      source_srt_path: "/tmp/video.srt",
      settings: {
        ...task().settings,
        translation_provider: "cli",
        translation_cli_tool: "opencode",
        translation_cli_command: "",
        translation_cli_model: "",
      },
    });

    expect(operationRequirementIssues(pending, "translate", { environmentReady: true, hasApiCredential: false, llamaReady: false })).toEqual([
      "missingCliCommand",
      "missingCliModel",
    ]);
  });

  it("allows CLI translation without API credentials", () => {
    const ready = task({
      source_srt_path: "/tmp/video.srt",
      settings: {
        ...task().settings,
        base_url: "",
        model: "",
        translation_provider: "cli",
        translation_cli_tool: "opencode",
        translation_cli_command: "opencode",
        translation_cli_model: "opencode/muse-spark-1.3-contributor-free",
      },
    });

    expect(operationRequirementIssues(ready, "translate", { environmentReady: true, hasApiCredential: false, llamaReady: false })).toEqual([]);
    expect(canRunOperation(ready, "translate", { environmentReady: true, hasApiCredential: false, llamaReady: false })).toBe(true);
  });

  it("blocks local translation until the engine and GGUF model are ready", () => {
    const pending = task({
      source_srt_path: "/tmp/video.srt",
      settings: {
        ...task().settings,
        translation_provider: "local",
        translation_local_model_path: "",
      },
    });

    expect(
      operationRequirementIssues(pending, "translate", {
        environmentReady: true,
        hasApiCredential: false,
        llamaReady: false,
      }),
    ).toEqual(["missingLocalTranslationModel", "missingLocalTranslationEngine"]);
  });

  it("allows local translation without API credentials", () => {
    const ready = task({
      source_srt_path: "/tmp/video.srt",
      settings: {
        ...task().settings,
        base_url: "",
        model: "",
        translation_provider: "local",
        translation_local_model_path: "/models/Hy-MT3-7B-Q4_K_M.gguf",
      },
    });

    expect(
      operationRequirementIssues(ready, "translate", {
        environmentReady: false,
        hasApiCredential: false,
        llamaReady: true,
      }),
    ).toEqual([]);
    expect(
      canRunOperation(ready, "translate", {
        environmentReady: false,
        hasApiCredential: false,
        llamaReady: true,
      }),
    ).toBe(true);
  });

  it("allows resume translation only when partial progress exists", () => {
    const withoutProgress = task({
      source_srt_path: "/tmp/source.srt",
      translation_completed_count: 0,
    });
    const withProgress = task({
      source_srt_path: "/tmp/source.srt",
      translation_completed_count: 64,
      segment_count: 95,
    });
    const context = { environmentReady: true, hasApiCredential: true, llamaReady: false };

    expect(operationRequirementIssues(withoutProgress, "resume_translate", context)).toContain(
      "missingTranslationProgress",
    );
    expect(canRunOperation(withoutProgress, "resume_translate", context)).toBe(false);
    expect(operationRequirementIssues(withProgress, "resume_translate", context)).toEqual([]);
    expect(canRunOperation(withProgress, "resume_translate", context)).toBe(true);
  });
});

