import { hasScopedCredential } from "@/lib/credential-scope";
import { normalizeAsrConfig, normalizeSettings } from "@/lib/asr-config";
import { useCallback, useEffect, useMemo, useRef, useState, type SetStateAction } from "react";
import { listen } from "@tauri-apps/api/event";

import { CUSTOM_MODEL_SELECT_VALUE, defaultSettings, translationLocalModelPresets, whisperModelPresets } from "@/config";
import { errorText, fileName, hasTauriRuntime, joinPath } from "@/lib/app-utils";
import {
  checkAppUpdate,
  currentAppVersion,
  downloadAndInstallAppUpdate,
  relaunchApp,
  type AvailableAppUpdate,
} from "@/lib/updater";
import {
  checkEnvironment,
  downloadStatus,
  downloadTranslationModel,
  downloadWhisperModel,
  installDependencies as installDependenciesCommand,
  installLlamaCpp as installLlamaCppCommand,
  loadSettings,
  openPath,
  saveSettings as saveSettingsCommand,
  selectTranslationModel,
  selectWhisperModel,
} from "@/lib/tauri-api";
import type {
  AppUpdateState,
  DependencyInstallEvent,
  DownloadStatus,
  EnvironmentState,
  ModelDownloadEvent,
  SettingsState,
  TFunction,
} from "@/types";

function downloadStatusRunning(status: DownloadStatus | null | undefined) {
  return status?.model?.status === "running" || status?.dependency?.status === "running";
}

function presetIdForModelPath(
  presets: readonly { id: string; fileName: string }[],
  path?: string | null,
) {
  const name = fileName(path ?? "");
  return presets.find((preset) => preset.fileName === name)?.id;
}

function selectionForModelPath(
  presets: readonly { id: string; fileName: string }[],
  path?: string | null,
) {
  if (!path?.trim()) return undefined;
  return presetIdForModelPath(presets, path) ?? CUSTOM_MODEL_SELECT_VALUE;
}

export function useSettingsPageState(t: TFunction) {
  const [settings, setSettings] = useState<SettingsState>(defaultSettings);
  const [apiKey, setApiKey] = useState("");
  const [env, setEnv] = useState<EnvironmentState | null>(null);
  const [notice, setNotice] = useState("");
  const [whisperPresetId, setWhisperPresetId] = useState(whisperModelPresets[1].id);
  const [translationPresetId, setTranslationPresetId] = useState(translationLocalModelPresets[0].id);
  const [modelDownload, setModelDownload] = useState<ModelDownloadEvent | null>(null);
  const [dependencyInstall, setDependencyInstall] = useState<DependencyInstallEvent | null>(null);
  const [localTranslationInstalling, setLocalTranslationInstalling] = useState(false);
  const [modelDownloadPending, setModelDownloadPending] = useState(false);
  const [appUpdate, setAppUpdate] = useState<AppUpdateState>({
    status: hasTauriRuntime() ? "idle" : "unsupported",
    currentVersion: "",
    progress: 0,
  });
  const availableUpdateRef = useRef<AvailableAppUpdate | null>(null);
  const autoCheckedUpdatesRef = useRef(false);
  const downloadStatusTimerRef = useRef<number | null>(null);
  const downloadStatusRequestRef = useRef(0);
  const modelDownloadRevisionRef = useRef(0);
  const dependencyInstallRevisionRef = useRef(0);
  const localTranslationInstallingRef = useRef(false);
  const llamaCommandRef = useRef<"idle" | "running" | "settled">("idle");
  const modelCommandRef = useRef<{ pending: boolean; presetId: string | null }>({ pending: false, presetId: null });

  // Events and command results take precedence over polls that started earlier.
  const updateModelDownload = useCallback((update: SetStateAction<ModelDownloadEvent | null>) => {
    modelDownloadRevisionRef.current += 1;
    setModelDownload(update);
  }, []);
  const updateDependencyInstall = useCallback((update: SetStateAction<DependencyInstallEvent | null>) => {
    dependencyInstallRevisionRef.current += 1;
    setDependencyInstall(update);
  }, []);

  const selectedWhisperPreset = useMemo(
    () => whisperModelPresets.find((preset) => preset.id === whisperPresetId) ?? whisperModelPresets[0],
    [whisperPresetId],
  );
  const selectedTranslationPreset = useMemo(
    () =>
      translationLocalModelPresets.find((preset) => preset.id === translationPresetId) ??
      translationLocalModelPresets[0],
    [translationPresetId],
  );
  const downloadedWhisperModelFiles = useMemo(
    () => new Set(env?.downloaded_model_files ?? []),
    [env?.downloaded_model_files],
  );
  const downloadedTranslationModelFiles = useMemo(
    () => new Set(env?.downloaded_translation_model_files ?? []),
    [env?.downloaded_translation_model_files],
  );
  const modelDownloading = modelDownloadPending || modelDownload?.status === "running";
  const dependencyInstalling = localTranslationInstalling || dependencyInstall?.status === "running";
  const hasApiCredential = hasScopedCredential(settings) || apiKey.trim().length > 0;
  const environmentReady = Boolean(env?.ffmpeg_path && (normalizeAsrConfig(settings.asr).engine !== "whisper-cpp" || env?.whisper_path));
  const llamaReady = Boolean(env?.llama_path);
  const tauriReady = hasTauriRuntime();
  const appUpdating = appUpdate.status === "checking" || appUpdate.status === "downloading";

  const envRows = useMemo(() => {
    if (!env) return [];
    return [
      ["FFmpeg", env.ffmpeg_path ?? t("env.missing")],
      ["whisper.cpp", env.whisper_path ?? t("env.missing")],
      [
        "llama.cpp",
        env.llama_path
          ? `${env.llama_path}${env.llama_backend ? ` / ${env.llama_backend}` : ""}`
          : t("env.missing"),
      ],
      ["GPU", env.gpu_name ? `${env.gpu_name}${env.cuda_driver ? ` / ${env.cuda_driver}` : ""}` : t("env.gpuMissing")],
      [t("env.dependencyDir"), env.sidecar_dir],
      [t("env.modelDir"), env.model_dir],
      [t("env.resourceDir"), env.resource_dir],
      [t("env.configDir"), env.config_dir],
    ];
  }, [env, t]);

  const refreshSettings = useCallback(async () => {
    try {
      const loaded = normalizeSettings(await loadSettings());
      setSettings(loaded);
      // Reflect the saved model in the preset dropdowns instead of always
      // showing the first preset.
      const whisperSelection = selectionForModelPath(whisperModelPresets, loaded.whisper_model_path);
      if (whisperSelection) setWhisperPresetId(whisperSelection);
      const translationSelection = selectionForModelPath(
        translationLocalModelPresets,
        loaded.translation_local_model_path,
      );
      if (translationSelection) setTranslationPresetId(translationSelection);
    } catch (error) {
      setNotice(errorText(error));
    }
  }, []);

  const refreshEnvironment = useCallback(async () => {
    try {
      setEnv(await checkEnvironment());
    } catch (error) {
      setNotice(errorText(error));
    }
  }, []);

  const refreshAppVersion = useCallback(async () => {
    try {
      const version = await currentAppVersion();
      setAppUpdate((current) => ({ ...current, currentVersion: version }));
    } catch {
      // Version is informational; updater checks still report their own errors.
    }
  }, []);

  const stopDownloadStatusPolling = useCallback(() => {
    if (downloadStatusTimerRef.current === null) return;
    window.clearInterval(downloadStatusTimerRef.current);
    downloadStatusTimerRef.current = null;
  }, []);

  const refreshDownloadStatus = useCallback(async () => {
    const request = ++downloadStatusRequestRef.current;
    const modelRevision = modelDownloadRevisionRef.current;
    const dependencyRevision = dependencyInstallRevisionRef.current;
    try {
      const status = await downloadStatus();
      if (request !== downloadStatusRequestRef.current) return undefined;
      const modelUnchanged = modelRevision === modelDownloadRevisionRef.current;
      const dependencyUnchanged = dependencyRevision === dependencyInstallRevisionRef.current;
      if (modelUnchanged && status.model) setModelDownload(status.model);
      if (dependencyUnchanged && status.dependency) setDependencyInstall(status.dependency);
      if (modelUnchanged && dependencyUnchanged) return status;
      // An unaffected running channel can still start polling, but a stale
      // snapshot must never stop polling a newer operation.
      const unchangedStatus = {
        model: modelUnchanged ? status.model : undefined,
        dependency: dependencyUnchanged ? status.dependency : undefined,
      };
      return downloadStatusRunning(unchangedStatus) ? unchangedStatus : undefined;
    } catch {
      // Event updates still work if polling is unavailable in an older backend.
      if (request !== downloadStatusRequestRef.current
        || modelRevision !== modelDownloadRevisionRef.current
        || dependencyRevision !== dependencyInstallRevisionRef.current) return undefined;
      return null;
    }
  }, []);

  const refreshDownloadStatusAndStopWhenIdle = useCallback(async () => {
    const status = await refreshDownloadStatus();
    if (status !== undefined && !downloadStatusRunning(status)) stopDownloadStatusPolling();
  }, [refreshDownloadStatus, stopDownloadStatusPolling]);

  const startDownloadStatusPolling = useCallback(() => {
    if (downloadStatusTimerRef.current !== null) return;
    downloadStatusTimerRef.current = window.setInterval(() => {
      void refreshDownloadStatusAndStopWhenIdle();
    }, 1000);
  }, [refreshDownloadStatusAndStopWhenIdle]);

  const checkForUpdates = useCallback(async () => {
    if (!tauriReady) {
      setAppUpdate((current) => ({ ...current, status: "unsupported", error: null }));
      setNotice(t("notice.requireTauriUpdater"));
      return;
    }

    setNotice("");
    availableUpdateRef.current = null;
    setAppUpdate((current) => ({
      ...current,
      status: "checking",
      availableVersion: null,
      body: null,
      date: null,
      error: null,
      progress: 0,
      downloadedBytes: null,
      totalBytes: null,
    }));

    try {
      const update = await checkAppUpdate();
      if (!update) {
        const version = await currentAppVersion();
        setAppUpdate((current) => ({
          ...current,
          status: "unavailable",
          currentVersion: version,
          availableVersion: null,
          body: null,
          date: null,
          error: null,
          progress: 0,
        }));
        return;
      }

      availableUpdateRef.current = update;
      setAppUpdate({
        status: "available",
        currentVersion: update.currentVersion,
        availableVersion: update.version,
        body: update.body ?? null,
        date: update.date ?? null,
        progress: 0,
        downloadedBytes: null,
        totalBytes: null,
        error: null,
      });
    } catch (error) {
      const message = errorText(error);
      setAppUpdate((current) => ({
        ...current,
        status: "failed",
        error: message,
        progress: 0,
      }));
      setNotice(t("update.checkFailed", { error: message }));
    }
  }, [t, tauriReady]);

  useEffect(() => {
    if (!tauriReady) {
      setNotice(t("notice.requireTauriConfig"));
      return;
    }

    void refreshSettings();
    void refreshEnvironment();
    void refreshDownloadStatus().then((status) => {
      if (downloadStatusRunning(status)) startDownloadStatusPolling();
    });
    void refreshAppVersion();
    if (!autoCheckedUpdatesRef.current) {
      autoCheckedUpdatesRef.current = true;
      void checkForUpdates();
    }

    let disposed = false;
    let unlistenModelDownload: (() => void) | undefined;
    let unlistenDependencyInstall: (() => void) | undefined;

    listen<ModelDownloadEvent>("model-download-event", (event) => {
      // The command result is authoritative after this page's request settles.
      // Queued events from that request must not resurrect its busy state.
      if (!modelCommandRef.current.pending && modelCommandRef.current.presetId === event.payload.preset_id) return;
      updateModelDownload(event.payload);
      if (event.payload.status === "running") startDownloadStatusPolling();
      if (event.payload.status === "failed") setNotice(event.payload.error ?? event.payload.message);
    }).then((fn) => {
      if (disposed) {
        fn();
        return;
      }
      unlistenModelDownload = fn;
    });

    listen<DependencyInstallEvent>("dependency-install-event", (event) => {
      if (event.payload.item === "llama.cpp" && llamaCommandRef.current === "settled") return;
      updateDependencyInstall(event.payload);
      if (event.payload.status === "running") startDownloadStatusPolling();
      if (event.payload.status === "failed") setNotice(event.payload.error ?? event.payload.message);
    }).then((fn) => {
      if (disposed) {
        fn();
        return;
      }
      unlistenDependencyInstall = fn;
    });

    return () => {
      disposed = true;
      downloadStatusRequestRef.current += 1;
      stopDownloadStatusPolling();
      unlistenModelDownload?.();
      unlistenDependencyInstall?.();
    };
  }, [
    checkForUpdates,
    refreshAppVersion,
    refreshDownloadStatus,
    refreshEnvironment,
    refreshSettings,
    startDownloadStatusPolling,
    stopDownloadStatusPolling,
    t,
    tauriReady,
    updateModelDownload,
    updateDependencyInstall,
  ]);

  const saveSettings = useCallback(
    async (showNotice = true) => {
      try {
        const saved = await saveSettingsCommand({
          ...settings,
          api_key: apiKey,
        });
        setSettings(normalizeSettings(saved));
      setApiKey("");
        if (showNotice) setNotice(t("notice.settingsSaved"));
      } catch (error) {
        if (showNotice) setNotice(t("error.saveSettings", { error: errorText(error) }));
        throw error;
      }
    },
    [apiKey, settings, t],
  );

  const pickWhisperModel = useCallback(async () => {
    try {
      const picked = await selectWhisperModel();
      if (picked) {
        setSettings((current) => ({ ...current, whisper_model_path: picked }));
        const selection = selectionForModelPath(whisperModelPresets, picked);
        if (selection) setWhisperPresetId(selection);
      }
    } catch (error) {
      setNotice(t("error.pickWhisperModel", { error: errorText(error) }));
    }
  }, [t]);

  const pickTranslationModel = useCallback(async () => {
    try {
      const picked = await selectTranslationModel();
      if (picked) {
        setSettings((current) => ({ ...current, translation_local_model_path: picked }));
        const selection = selectionForModelPath(translationLocalModelPresets, picked);
        if (selection) setTranslationPresetId(selection);
      }
    } catch (error) {
      setNotice(t("error.pickTranslationModel", { error: errorText(error) }));
    }
  }, [t]);

  // Choosing a preset that is already on disk selects it immediately, so the
  // user never has to hunt for it in the file picker. Choosing one that is
  // not downloaded yet only changes the download target; the download flow
  // selects it automatically once finished.
  const chooseWhisperPreset = useCallback(
    (presetId: string) => {
      setWhisperPresetId(presetId);
      const preset = whisperModelPresets.find((candidate) => candidate.id === presetId);
      const modelDir = env?.model_dir;
      if (preset && modelDir && downloadedWhisperModelFiles.has(preset.fileName)) {
        const path = joinPath(modelDir, preset.fileName);
        setSettings((current) => ({ ...current, whisper_model_path: path }));
      }
    },
    [downloadedWhisperModelFiles, env?.model_dir],
  );

  const chooseTranslationPreset = useCallback(
    (presetId: string) => {
      setTranslationPresetId(presetId);
      const preset = translationLocalModelPresets.find((candidate) => candidate.id === presetId);
      const modelDir = env?.model_dir;
      if (preset && modelDir && downloadedTranslationModelFiles.has(preset.fileName)) {
        const path = joinPath(modelDir, preset.fileName);
        setSettings((current) => ({ ...current, translation_local_model_path: path }));
      }
    },
    [downloadedTranslationModelFiles, env?.model_dir],
  );

  const downloadWhisperPreset = useCallback(async () => {
    if (modelCommandRef.current.pending || modelDownloading) return;
    modelCommandRef.current = { pending: true, presetId: selectedWhisperPreset.id };
    setModelDownloadPending(true);
    setNotice("");
    updateModelDownload({
      preset_id: selectedWhisperPreset.id,
      file_name: selectedWhisperPreset.fileName,
      status: "running",
      message: t("download.modelPreparing"),
      progress: 0,
    });
    startDownloadStatusPolling();

    try {
      const modelPath = await downloadWhisperModel(selectedWhisperPreset.id);
      const nextSettings = { ...settings, whisper_model_path: modelPath };
      setSettings(nextSettings);
      const saved = await saveSettingsCommand({
        ...nextSettings,
        api_key: apiKey,
      });
      setSettings(normalizeSettings(saved));
      setApiKey("");
      updateModelDownload((current) => ({
        ...(current ?? {}),
        preset_id: selectedWhisperPreset.id,
        file_name: selectedWhisperPreset.fileName,
        status: "completed",
        message: t("download.completed"),
        progress: 1,
        path: modelPath,
        error: null,
      }));
      await refreshEnvironment();
      setNotice(t("notice.downloadedAndSelected", { fileName: fileName(modelPath) }));
    } catch (error) {
      updateModelDownload((current) =>
        current
          ? {
              ...current,
              status: "failed",
              message: t("download.failed"),
              progress: 0,
              error: String(error),
            }
          : null,
      );
      setNotice(String(error));
    } finally {
      modelCommandRef.current.pending = false;
      setModelDownloadPending(false);
    }
  }, [apiKey, modelDownloading, refreshEnvironment, selectedWhisperPreset, settings, startDownloadStatusPolling, t, updateModelDownload]);

  const downloadTranslationPreset = useCallback(async () => {
    if (modelCommandRef.current.pending || modelDownloading) return;
    modelCommandRef.current = { pending: true, presetId: selectedTranslationPreset.id };
    setModelDownloadPending(true);
    setNotice("");
    updateModelDownload({
      preset_id: selectedTranslationPreset.id,
      file_name: selectedTranslationPreset.fileName,
      status: "running",
      message: t("download.modelPreparing"),
      progress: 0,
    });
    startDownloadStatusPolling();

    try {
      const modelPath = await downloadTranslationModel(selectedTranslationPreset.id);
      const nextSettings = {
        ...settings,
        translation_provider: "local",
        translation_local_model_path: modelPath,
        translation_shard_size: settings.translation_shard_size > 16 ? 12 : settings.translation_shard_size,
      };
      setSettings(nextSettings);
      const saved = await saveSettingsCommand({
        ...nextSettings,
        api_key: apiKey,
      });
      setSettings(normalizeSettings(saved));
      setApiKey("");
      updateModelDownload((current) => ({
        ...(current ?? {}),
        preset_id: selectedTranslationPreset.id,
        file_name: selectedTranslationPreset.fileName,
        status: "completed",
        message: t("download.completed"),
        progress: 1,
        path: modelPath,
        error: null,
      }));
      await refreshEnvironment();
      setNotice(t("notice.downloadedAndSelected", { fileName: fileName(modelPath) }));
    } catch (error) {
      updateModelDownload((current) =>
        current
          ? {
              ...current,
              status: "failed",
              message: t("download.failed"),
              progress: 0,
              error: String(error),
            }
          : null,
      );
      setNotice(String(error));
    } finally {
      modelCommandRef.current.pending = false;
      setModelDownloadPending(false);
    }
  }, [apiKey, modelDownloading, refreshEnvironment, selectedTranslationPreset, settings, startDownloadStatusPolling, t, updateModelDownload]);

  const installLocalTranslation = useCallback(async () => {
    if (localTranslationInstallingRef.current || dependencyInstalling || modelDownloading) return;
    // Keep the entire engine/model/settings chain locked, even if an old terminal
    // event arrives before the current command has settled.
    localTranslationInstallingRef.current = true;
    llamaCommandRef.current = "running";
    setLocalTranslationInstalling(true);
    setNotice("");
    updateDependencyInstall({
      item: "llama.cpp",
      status: "running",
      message: t("download.dependencyPreparing"),
      progress: 0,
    });
    startDownloadStatusPolling();
    try {
      await installLlamaCppCommand();
      llamaCommandRef.current = "settled";
      await refreshEnvironment();
      updateDependencyInstall((current) => ({
        item: current?.item ?? "llama.cpp",
        ...(current ?? {}),
        status: "completed",
        message: t("download.dependencyCompleted"),
        progress: 1,
        error: null,
      }));
      if (!settings.translation_local_model_path.trim()) {
        await downloadTranslationPreset();
      } else {
        const nextSettings = {
          ...settings,
          translation_provider: "local",
          translation_shard_size: settings.translation_shard_size > 16 ? 12 : settings.translation_shard_size,
        };
        const saved = await saveSettingsCommand({
          ...nextSettings,
          api_key: apiKey,
        });
        setSettings(normalizeSettings(saved));
      setApiKey("");
        setNotice(t("notice.llamaInstalled"));
      }
    } catch (error) {
      updateDependencyInstall((current) =>
        current
          ? {
              ...current,
              status: "failed",
              message: t("download.dependencyFailed"),
              progress: 0,
              error: String(error),
            }
          : null,
      );
      setNotice(String(error));
    } finally {
      llamaCommandRef.current = "settled";
      localTranslationInstallingRef.current = false;
      setLocalTranslationInstalling(false);
    }
  }, [apiKey, dependencyInstalling, downloadTranslationPreset, modelDownloading, refreshEnvironment, settings, startDownloadStatusPolling, t, updateDependencyInstall]);

  const installDependencies = useCallback(async () => {
    setNotice("");
    updateDependencyInstall({
      item: t("download.dependencyItem"),
      status: "running",
      message: t("download.dependencyPreparing"),
      progress: 0,
    });
    startDownloadStatusPolling();

    try {
      const installedPaths = await installDependenciesCommand();
      await refreshEnvironment();
      updateDependencyInstall((current) => ({
        item: current?.item ?? t("download.dependencyItem"),
        ...(current ?? {}),
        status: "completed",
        message: t("download.dependencyCompleted"),
        progress: 1,
        path: installedPaths[installedPaths.length - 1] ?? current?.path ?? null,
        error: null,
      }));
      setNotice(t("notice.depsInstalled"));
    } catch (error) {
      updateDependencyInstall((current) =>
        current
          ? {
              ...current,
              status: "failed",
              message: t("download.dependencyFailed"),
              progress: 0,
              error: String(error),
            }
          : null,
      );
      setNotice(String(error));
    }
  }, [refreshEnvironment, startDownloadStatusPolling, t, updateDependencyInstall]);

  const installUpdate = useCallback(async () => {
    if (!availableUpdateRef.current) {
      await checkForUpdates();
      return;
    }

    const update = availableUpdateRef.current;
    setNotice("");
    setAppUpdate((current) => ({
      ...current,
      status: "downloading",
      error: null,
      progress: 0,
      downloadedBytes: 0,
      totalBytes: null,
    }));

    try {
      await downloadAndInstallAppUpdate(update, (progress) => {
        setAppUpdate((current) => ({
          ...current,
          status: "downloading",
          progress: progress.progress,
          downloadedBytes: progress.downloadedBytes,
          totalBytes: progress.totalBytes,
        }));
      });
      setAppUpdate((current) => ({ ...current, status: "ready", progress: 1 }));
      setNotice(t("update.installedRestarting"));
      await relaunchApp();
    } catch (error) {
      const message = errorText(error);
      setAppUpdate((current) => ({
        ...current,
        status: "failed",
        error: message,
      }));
      setNotice(t("update.installFailed", { error: message }));
    }
  }, [checkForUpdates, t]);

  const openManagedDir = useCallback(async (path?: string | null) => {
    if (!path) return;
    await openPath(path);
  }, []);

  return {
    apiKey,
    appUpdate,
    appUpdating,
    checkForUpdates,
    chooseTranslationPreset,
    chooseWhisperPreset,
    dependencyInstall,
    dependencyInstalling,
    downloadedTranslationModelFiles,
    downloadedWhisperModelFiles,
    downloadTranslationPreset,
    downloadWhisperPreset,
    env,
    environmentReady,
    envRows,
    hasApiCredential,
    installUpdate,
    installDependencies,
    installLocalTranslation,
    llamaReady,
    modelDownload,
    modelDownloading,
    notice,
    openManagedDir,
    pickTranslationModel,
    pickWhisperModel,
    refreshEnvironment,
    saveSettings,
    selectedWhisperPreset,
    setApiKey,
    selectedTranslationPreset,
    setSettings,
    setTranslationPresetId,
    setWhisperPresetId,
    settings,
    translationPresetId,
    whisperPresetId,
  };
}
