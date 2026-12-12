import { credentialScope, hasScopedCredential } from "@/lib/credential-scope";
import { useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import {
  AlertCircle,
  BookOpenCheck,
  CheckCircle2,
  Download,
  FolderOpen,
  KeyRound,
  Loader2,
  RefreshCw,
  Save,
  Terminal,
} from "lucide-react";

import { AsrSettingsFields } from "@/components/app/asr-settings-fields";
import { asrConfigurationIssues, normalizeAsrConfig } from "@/lib/asr-config";
import { DownloadProgress, FieldBlock, IconAction, SectionTitle, StatusBadge } from "@/components/app/shared";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardHeader } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { FieldGroup } from "@/components/ui/field";
import { Progress } from "@/components/ui/progress";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  CUSTOM_MODEL_SELECT_VALUE,
  defaultSettings,
  languageOptions,
  translationLocalModelPresets,
  whisperLanguageOptions,
  whisperModelPresets,
} from "@/config";
import type { useI18n } from "@/i18n";
import {
  bytesLabel,
  errorText,
  fileName,
  hasTauriRuntime,
  isCliTranslationProvider,
  isLocalTranslationProvider,
  progressLabel,
  progressValue,
} from "@/lib/app-utils";
import { checkTranslationCli, listTranslationCliModels } from "@/lib/tauri-api";
import { cn } from "@/lib/utils";
import type { AppUpdateState, DependencyInstallEvent, EnvironmentState, ModelDownloadEvent, SettingsState, TranslationCliStatus } from "@/types";

type Translate = ReturnType<typeof useI18n>["t"];

export const CHOOSE_MODEL_FILE_VALUE = "__choose_model_file__";

type ModelPresetOption = { id: string; fileName: string; labelKey: string };

function presetOptions({
  currentPath,
  customSelected,
  downloadedFiles,
  presets,
  t,
}: {
  currentPath: string;
  customSelected: boolean;
  downloadedFiles: Set<string>;
  presets: readonly ModelPresetOption[];
  t: Translate;
}) {
  const currentFileName = fileName(currentPath);
  return (
    <>
      {presets.map((preset) => {
        const downloaded = downloadedFiles.has(preset.fileName);
        const current = currentFileName !== "" && preset.fileName === currentFileName;
        return (
          <SelectItem key={preset.id} value={preset.id}>
            <span className="preset-option">
              <span>{t(preset.labelKey)}</span>
              {downloaded && (
                <Badge variant="secondary" className="downloaded-badge">
                  <CheckCircle2 />
                  {t("model.downloaded")}
                </Badge>
              )}
              {current && (
                <Badge variant="secondary" className="downloaded-badge">
                  {t("model.current")}
                </Badge>
              )}
            </span>
          </SelectItem>
        );
      })}
      {customSelected && currentPath.trim() && (
        <SelectItem value={CUSTOM_MODEL_SELECT_VALUE}>
          <span className="preset-option">
            <span>{fileName(currentPath)}</span>
            <Badge variant="secondary" className="downloaded-badge">
              {t("model.customFile")}
            </Badge>
            <Badge variant="secondary" className="downloaded-badge">
              {t("model.current")}
            </Badge>
          </span>
        </SelectItem>
      )}
      <SelectItem value={CHOOSE_MODEL_FILE_VALUE}>
        <span className="preset-option">
          <FolderOpen size={14} aria-hidden="true" />
          <span>{t("settings.chooseModelFile")}</span>
        </span>
      </SelectItem>
    </>
  );
}

function ModelSelectionStatus({
  currentDownloaded,
  currentPath,
  currentPresetId,
  customSelected,
  selectedDownloaded,
  selectedPresetId,
  t,
}: {
  currentDownloaded: boolean;
  currentPath: string;
  currentPresetId?: string;
  customSelected: boolean;
  selectedDownloaded: boolean;
  selectedPresetId: string;
  t: Translate;
}) {
  if (customSelected && currentPath.trim()) {
    return (
      <p className="field-hint model-path-hint" title={currentPath}>
        {t("model.customFile")} · {currentPath}
      </p>
    );
  }
  const selectedIsCurrent =
    !customSelected && selectedPresetId !== "" && selectedPresetId === currentPresetId;
  if (selectedIsCurrent) {
    return (
      <div className="preset-status">
        <CheckCircle2 />
        <span>{currentDownloaded ? t("model.usingDownloaded") : t("model.current")}</span>
      </div>
    );
  }
  return (
    <p className="field-hint">
      {selectedDownloaded ? t("model.downloadedReady") : t("model.notDownloadedHint")}
    </p>
  );
}

export function ModelApiSettingsCard({
  showSaveAction = true,
  apiKey,
  downloadedTranslationModelFiles,
  downloadedWhisperModelFiles,
  hasApiCredential,
  llamaBackend,
  llamaInstalling,
  llamaReady,
  modelDownload,
  modelDownloading,
  selectedTranslationPreset,
  selectedWhisperPreset,
  settings,
  t,
  translationPresetId,
  whisperPresetId,
  onChooseTranslationPreset,
  onChooseWhisperPreset,
  onDownloadTranslationPreset,
  onDownloadWhisperPreset,
  onInstallLocalTranslation,
  onPickTranslationModel,
  onPickWhisperModel,
  onSaveSettings,
  setApiKey,
  setSettings,
}: {
  showSaveAction?: boolean;
  apiKey: string;
  downloadedTranslationModelFiles: Set<string>;
  downloadedWhisperModelFiles: Set<string>;
  hasApiCredential: boolean;
  llamaBackend?: string | null;
  llamaInstalling: boolean;
  llamaReady: boolean;
  modelDownload: ModelDownloadEvent | null;
  modelDownloading: boolean;
  selectedTranslationPreset: (typeof translationLocalModelPresets)[number];
  selectedWhisperPreset: (typeof whisperModelPresets)[number];
  settings: SettingsState;
  t: Translate;
  translationPresetId: string;
  whisperPresetId: string;
  onChooseTranslationPreset: (presetId: string) => void;
  onChooseWhisperPreset: (presetId: string) => void;
  onDownloadTranslationPreset: () => void | Promise<void>;
  onDownloadWhisperPreset: () => void | Promise<void>;
  onInstallLocalTranslation: () => void | Promise<void>;
  onPickTranslationModel: () => void | Promise<void>;
  onPickWhisperModel: () => void | Promise<void>;
  onSaveSettings: () => void | Promise<void>;
  setApiKey: Dispatch<SetStateAction<string>>;
  setSettings: Dispatch<SetStateAction<SettingsState>>;
}) {
  const selectedPresetDownloaded = downloadedWhisperModelFiles.has(selectedWhisperPreset.fileName);
  const selectedTranslationDownloaded = downloadedTranslationModelFiles.has(selectedTranslationPreset.fileName);
  const currentWhisperPreset = whisperModelPresets.find(
    (preset) => preset.fileName === fileName(settings.whisper_model_path),
  );
  const currentTranslationPreset = translationLocalModelPresets.find(
    (preset) => preset.fileName === fileName(settings.translation_local_model_path),
  );
  const whisperCustomSelected = whisperPresetId === CUSTOM_MODEL_SELECT_VALUE;
  const translationCustomSelected = translationPresetId === CUSTOM_MODEL_SELECT_VALUE;
  const handleWhisperSelect = (value: string) => {
    if (value === CHOOSE_MODEL_FILE_VALUE) {
      void onPickWhisperModel();
      return;
    }
    if (value === CUSTOM_MODEL_SELECT_VALUE) return;
    onChooseWhisperPreset(value);
  };
  const handleTranslationSelect = (value: string) => {
    if (value === CHOOSE_MODEL_FILE_VALUE) {
      void onPickTranslationModel();
      return;
    }
    if (value === CUSTOM_MODEL_SELECT_VALUE) return;
    onChooseTranslationPreset(value);
  };
  const missingWhisperModel = normalizeAsrConfig(settings.asr).engine === "whisper-cpp" && !settings.whisper_model_path.trim();
  const translationProvider = settings.translation_provider ?? defaultSettings.translation_provider;
  const isCliProvider = isCliTranslationProvider(translationProvider);
  const isLocalProvider = isLocalTranslationProvider(translationProvider);
  const cliTool = settings.translation_cli_tool ?? defaultSettings.translation_cli_tool;
  const isCustomCli = cliTool === "custom";
  const missingBaseUrl = !settings.base_url.trim();
  const missingTranslationModel = !settings.model.trim();
  const missingApiKey = !hasApiCredential;
  const missingCliCommand = !(settings.translation_cli_command ?? "").trim();
  const missingCliModel = !isCustomCli && !(settings.translation_cli_model ?? "").trim();
  const missingLocalModel = !(settings.translation_local_model_path ?? "").trim();
  const missingLlama = !llamaReady;
  const [cliStatus, setCliStatus] = useState<TranslationCliStatus | null>(null);
  const [cliChecking, setCliChecking] = useState(false);
  const [cliModels, setCliModels] = useState<string[]>([]);
  const [cliModelsLoading, setCliModelsLoading] = useState(false);
  const [cliNotice, setCliNotice] = useState("");
  const normalizedBaseUrl = settings.base_url.trim();
  const baseUrlEndpoint = normalizedBaseUrl
    ? settings.base_url_is_complete
      ? normalizedBaseUrl
      : `${normalizedBaseUrl.replace(/\/+$/, "")}/v1/chat/completions`
    : "-";
  const missingRequiredLabels = [
    missingWhisperModel ? t("requirement.missingWhisperModel") : "",
    ...asrConfigurationIssues(settings.asr).map((issue) => t(`requirement.${issue}`)),
    ...(isCliProvider
      ? [
          missingCliCommand ? t("requirement.missingCliCommand") : "",
          missingCliModel ? t("requirement.missingCliModel") : "",
        ]
      : isLocalProvider
        ? [
            missingLocalModel ? t("requirement.missingLocalTranslationModel") : "",
            missingLlama ? t("requirement.missingLocalTranslationEngine") : "",
          ]
        : [
            missingBaseUrl ? t("requirement.missingBaseUrl") : "",
            missingTranslationModel ? t("requirement.missingTranslationModel") : "",
            missingApiKey ? t("requirement.missingApiKey") : "",
          ]),
  ].filter(Boolean);

  const handleCheckCli = async () => {
    if (!hasTauriRuntime()) {
      setCliNotice(t("notice.requireTauriConfig"));
      return;
    }
    setCliChecking(true);
    setCliNotice("");
    try {
      const status = await checkTranslationCli(
        settings.translation_cli_command || defaultSettings.translation_cli_command,
        cliTool,
      );
      setCliStatus(status);
      if (!status.available && status.error) setCliNotice(status.error);
    } catch (error) {
      setCliStatus(null);
      setCliNotice(errorText(error));
    } finally {
      setCliChecking(false);
    }
  };

  const handleLoadCliModels = async () => {
    if (!hasTauriRuntime()) {
      setCliNotice(t("notice.requireTauriConfig"));
      return;
    }
    setCliModelsLoading(true);
    setCliNotice("");
    try {
      const models = await listTranslationCliModels(
        settings.translation_cli_command || defaultSettings.translation_cli_command,
      );
      setCliModels(models);
      if (models.length === 0) setCliNotice(t("settings.cliModelsEmpty"));
    } catch (error) {
      setCliModels([]);
      setCliNotice(errorText(error));
    } finally {
      setCliModelsLoading(false);
    }
  };

  return (
    <div className="model-settings-card">
      <div className="settings-form">
        {missingRequiredLabels.length > 0 && (
          <Alert className="required-alert">
            <AlertCircle />
            <AlertTitle>{t("settings.requiredMissing")}</AlertTitle>
            <AlertDescription>
              {t("settings.requiredMissingDescription", {
                requirements: missingRequiredLabels.join(t("requirement.separator")),
              })}
            </AlertDescription>
          </Alert>
        )}

        {modelDownload && <DownloadProgress event={modelDownload} />}

        <section className="settings-section" aria-labelledby="speech-settings-title">
          <h2 id="speech-settings-title">{t("settings.speechSection")}</h2>
          <FieldGroup className="settings-section-fields">
            <AsrSettingsFields
              value={settings.asr}
              onChange={(asr) => setSettings((current) => ({ ...current, asr }))}
              t={t}
            >
              <FieldBlock
                label={t("common.whisperModel")}
                invalid={missingWhisperModel}
                description={missingWhisperModel ? t("settings.requiredForTranscribe") : undefined}
              >
                <div className="preset-control">
                  <div className="input-action model-select-action">
                    <Select value={whisperPresetId} onValueChange={handleWhisperSelect}>
                      <SelectTrigger
                        aria-label={t("common.whisperModel")}
                        className="w-full"
                        aria-invalid={missingWhisperModel}
                      >
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectGroup>
                          {presetOptions({
                            currentPath: settings.whisper_model_path,
                            customSelected: whisperCustomSelected,
                            downloadedFiles: downloadedWhisperModelFiles,
                            presets: whisperModelPresets,
                            t,
                          })}
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                    {!whisperCustomSelected && (
                      <IconAction
                        label={t("download.pickPreset", { fileName: selectedWhisperPreset.fileName })}
                        onClick={onDownloadWhisperPreset}
                        disabled={modelDownloading}
                      >
                        {modelDownloading ? <Loader2 className="spin" /> : <Download />}
                      </IconAction>
                    )}
                    <IconAction
                      label={t("settings.chooseModelFile")}
                      onClick={onPickWhisperModel}
                      disabled={modelDownloading}
                    >
                      <FolderOpen />
                    </IconAction>
                  </div>
                  <ModelSelectionStatus
                    currentDownloaded={
                      currentWhisperPreset
                        ? downloadedWhisperModelFiles.has(currentWhisperPreset.fileName)
                        : false
                    }
                    currentPath={settings.whisper_model_path}
                    currentPresetId={currentWhisperPreset?.id}
                    customSelected={whisperCustomSelected}
                    selectedDownloaded={selectedPresetDownloaded}
                    selectedPresetId={whisperPresetId}
                    t={t}
                  />
                </div>
              </FieldBlock>

            </AsrSettingsFields>
          </FieldGroup>
        </section>

        <section className="settings-section" aria-labelledby="translation-settings-title">
          <h2 id="translation-settings-title">{t("settings.translationSection")}</h2>
          <FieldGroup className="settings-section-fields">
            <FieldBlock
              label={t("settings.translationProvider")}
              description={t("settings.translationProviderDescription")}
            >
              <Select
                value={isCliProvider ? "cli" : isLocalProvider ? "local" : "api"}
                onValueChange={(value) =>
                  setSettings((current) => ({
                    ...current,
                    translation_provider: value,
                    translation_shard_size:
                      value === "local" && current.translation_shard_size > 16
                        ? 12
                        : current.translation_shard_size,
                  }))
                }
              >
                <SelectTrigger aria-label={t("settings.translationProvider")} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectItem value="api">{t("settings.translationProviderApi")}</SelectItem>
                    <SelectItem value="local">{t("settings.translationProviderLocal")}</SelectItem>
                    <SelectItem value="cli">{t("settings.translationProviderCli")}</SelectItem>
                  </SelectGroup>
                </SelectContent>
              </Select>
            </FieldBlock>

            {isLocalProvider && (
              <>
                <FieldBlock
                  label={t("settings.localTranslationModel")}
                  invalid={missingLocalModel}
                  description={missingLocalModel ? t("settings.requiredForTranslate") : undefined}
                >
                  <div className="preset-control">
                    <div className="input-action model-select-action">
                      <Select value={translationPresetId} onValueChange={handleTranslationSelect}>
                        <SelectTrigger
                          aria-label={t("settings.localTranslationModel")}
                          className="w-full"
                          aria-invalid={missingLocalModel}
                        >
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectGroup>
                            {presetOptions({
                              currentPath: settings.translation_local_model_path,
                              customSelected: translationCustomSelected,
                              downloadedFiles: downloadedTranslationModelFiles,
                              presets: translationLocalModelPresets,
                              t,
                            })}
                          </SelectGroup>
                        </SelectContent>
                      </Select>
                      {!translationCustomSelected && (
                        <IconAction
                          label={t("download.pickPreset", { fileName: selectedTranslationPreset.fileName })}
                          onClick={onDownloadTranslationPreset}
                          disabled={modelDownloading}
                        >
                          {modelDownloading ? <Loader2 className="spin" /> : <Download />}
                        </IconAction>
                      )}
                      <IconAction
                        label={t("settings.chooseModelFile")}
                        onClick={onPickTranslationModel}
                        disabled={modelDownloading}
                      >
                        <FolderOpen />
                      </IconAction>
                    </div>
                    <ModelSelectionStatus
                      currentDownloaded={
                        currentTranslationPreset
                          ? downloadedTranslationModelFiles.has(currentTranslationPreset.fileName)
                          : false
                      }
                      currentPath={settings.translation_local_model_path}
                      currentPresetId={currentTranslationPreset?.id}
                      customSelected={translationCustomSelected}
                      selectedDownloaded={selectedTranslationDownloaded}
                      selectedPresetId={translationPresetId}
                      t={t}
                    />
                  </div>
                </FieldBlock>

                <div className="action-row">
                  <Button variant="secondary" onClick={onInstallLocalTranslation} disabled={llamaInstalling || modelDownloading}>
                    {llamaInstalling || modelDownloading ? (
                      <Loader2 data-icon="inline-start" className="spin" />
                    ) : (
                      <Download data-icon="inline-start" />
                    )}
                    {t("settings.installLocalTranslation")}
                  </Button>
                </div>
                <p className="field-hint">
                  {llamaReady
                    ? `${t("settings.llamaReady")}${llamaBackend ? ` · ${t("settings.llamaBackend", { backend: llamaBackend })}` : ""}`
                    : t("settings.llamaMissing")}
                </p>
                <Alert className="credential-alert warn">
                  <AlertCircle />
                  <AlertTitle>{t("settings.translationProviderLocal")}</AlertTitle>
                  <AlertDescription>{t("settings.localNote")}</AlertDescription>
                </Alert>
              </>
            )}

            {!isCliProvider && !isLocalProvider && (
              <>
                <div className="grid-two">
                  <FieldBlock
                    label="Base URL"
                    invalid={missingBaseUrl}
                    description={missingBaseUrl ? t("settings.requiredForTranslate") : undefined}
                  >
                    <Input
                      aria-label="Base URL"
                      value={settings.base_url}
                      onChange={(event) => setSettings((current) => ({ ...current, base_url: event.target.value, bind_legacy_api_key: false }))}
                      aria-invalid={missingBaseUrl}
                    />
                    <label className="checkbox-row">
                      <Checkbox
                        checked={settings.base_url_is_complete}
                        onCheckedChange={(checked) =>
                          setSettings((current) => ({ ...current, base_url_is_complete: checked === true }))
                        }
                      />
                      <span>{t("settings.baseUrlComplete")}</span>
                    </label>
                    <p className="field-hint">
                      {settings.base_url_is_complete
                        ? t("settings.baseUrlCompleteDescription", { endpoint: baseUrlEndpoint })
                        : t("settings.baseUrlAppendDescription", { endpoint: baseUrlEndpoint })}
                    </p>
                  </FieldBlock>
                  <FieldBlock
                    label={t("settings.translationModel")}
                    invalid={missingTranslationModel}
                    description={missingTranslationModel ? t("settings.requiredForTranslate") : undefined}
                  >
                    <Input
                      aria-label={t("settings.translationModel")}
                      value={settings.model}
                      onChange={(event) => setSettings((current) => ({ ...current, model: event.target.value }))}
                      aria-invalid={missingTranslationModel}
                    />
                  </FieldBlock>
                </div>

                <div className="api-credential-field">
                  <FieldBlock
                    label="API Key"
                    invalid={missingApiKey}
                    description={missingApiKey ? t("settings.requiredForTranslate") : undefined}
                  >
                    <div className="key-field">
                      <KeyRound />
                      <Input
                        aria-label="API Key"
                        type="password"
                        value={apiKey}
                        onChange={(event) => setApiKey(event.target.value)}
                        placeholder={hasScopedCredential(settings) ? t("settings.apiKeySaved") : t("settings.apiKeyUnset")}
                        aria-invalid={missingApiKey}
                      />
                    </div>
                    <p className="field-hint">{t("settings.apiKeyScope", { origin: credentialScope(translationProvider, settings.base_url)?.slice(4) ?? t("settings.invalidApiOrigin") })}</p>
                    {settings.legacy_api_key_available && (
                      <label className="checkbox-row">
                        <Checkbox checked={settings.bind_legacy_api_key === true}
                          onCheckedChange={(checked) => setSettings((current) => ({ ...current, bind_legacy_api_key: checked === true }))} />
                        <span>{t("settings.bindLegacyApiKey", { origin: credentialScope(translationProvider, settings.base_url)?.slice(4) ?? t("settings.invalidApiOrigin") })}</span>
                      </label>
                    )}
                  </FieldBlock>

                </div>
              </>
            )}

            {isCliProvider && (
              <>
                <div className="grid-two">
                  <FieldBlock label={t("settings.cliTool")}>
                    <Select
                      value={cliTool}
                      onValueChange={(value) =>
                        setSettings((current) => ({ ...current, translation_cli_tool: value }))
                      }
                    >
                      <SelectTrigger aria-label={t("settings.cliTool")} className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectGroup>
                          <SelectItem value="opencode">{t("settings.cliToolOpencode")}</SelectItem>
                          <SelectItem value="custom">{t("settings.cliToolCustom")}</SelectItem>
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                  </FieldBlock>
                  <FieldBlock
                    label={t("settings.cliCommand")}
                    invalid={missingCliCommand}
                    description={missingCliCommand ? t("settings.requiredForTranslate") : undefined}
                  >
                    <div className="input-action">
                      <Input
                        aria-label={t("settings.cliCommand")}
                        value={settings.translation_cli_command}
                        placeholder={t("settings.cliCommandPlaceholder")}
                        onChange={(event) =>
                          setSettings((current) => ({ ...current, translation_cli_command: event.target.value }))
                        }
                        aria-invalid={missingCliCommand}
                      />
                      <IconAction label={t("settings.cliCheck")} onClick={handleCheckCli} disabled={cliChecking}>
                        {cliChecking ? <Loader2 className="spin" /> : <Terminal />}
                      </IconAction>
                    </div>
                    {cliStatus && (
                      <p className="field-hint">
                        {cliStatus.available
                          ? `${t("settings.cliAvailable")}${cliStatus.version ? ` · ${cliStatus.version}` : ""}${cliStatus.path ? ` · ${cliStatus.path}` : ""}`
                          : `${t("settings.cliUnavailable")}${cliStatus.error ? ` · ${cliStatus.error}` : ""}`}
                      </p>
                    )}
                    {cliNotice && !cliStatus?.available && <p className="field-hint">{cliNotice}</p>}
                  </FieldBlock>
                </div>

                {!isCustomCli && (
                  <FieldBlock
                    label={t("settings.cliModel")}
                    invalid={missingCliModel}
                    description={missingCliModel ? t("settings.requiredForTranslate") : undefined}
                  >
                    <div className="input-action">
                      <Input
                        aria-label={t("settings.cliModel")}
                        value={settings.translation_cli_model}
                        placeholder={t("settings.cliModelPlaceholder")}
                        onChange={(event) =>
                          setSettings((current) => ({ ...current, translation_cli_model: event.target.value }))
                        }
                        aria-invalid={missingCliModel}
                      />
                      <IconAction
                        label={t("settings.cliLoadModels")}
                        onClick={handleLoadCliModels}
                        disabled={cliModelsLoading}
                      >
                        {cliModelsLoading ? <Loader2 className="spin" /> : <RefreshCw />}
                      </IconAction>
                    </div>
                    {cliModels.length > 0 && (
                      <Select
                        value={settings.translation_cli_model}
                        onValueChange={(value) =>
                          setSettings((current) => ({ ...current, translation_cli_model: value }))
                        }
                      >
                        <SelectTrigger aria-label={t("settings.cliModel")} className="w-full">
                          <SelectValue placeholder={t("settings.cliModelPlaceholder")} />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectGroup>
                            {cliModels.map((model) => (
                              <SelectItem key={model} value={model}>
                                {model}
                              </SelectItem>
                            ))}
                          </SelectGroup>
                        </SelectContent>
                      </Select>
                    )}
                  </FieldBlock>
                )}

                {isCustomCli && (
                  <>
                    <FieldBlock label={t("settings.cliModel")}>
                      <Input
                        aria-label={t("settings.cliModel")}
                        value={settings.translation_cli_model}
                        placeholder={t("settings.cliModelPlaceholder")}
                        onChange={(event) =>
                          setSettings((current) => ({ ...current, translation_cli_model: event.target.value }))
                        }
                      />
                    </FieldBlock>
                    <FieldBlock
                      label={t("settings.cliArgs")}
                      description={t("settings.cliArgsHint")}
                    >
                      <Input
                        aria-label={t("settings.cliArgs")}
                        value={settings.translation_cli_args}
                        placeholder={t("settings.cliArgsPlaceholder")}
                        onChange={(event) =>
                          setSettings((current) => ({ ...current, translation_cli_args: event.target.value }))
                        }
                      />
                    </FieldBlock>
                  </>
                )}

                <Alert className="credential-alert warn">
                  <AlertCircle />
                  <AlertTitle>{t("settings.translationProviderCli")}</AlertTitle>
                  <AlertDescription>{t("settings.cliNote")}</AlertDescription>
                </Alert>
              </>
            )}

            {!isCliProvider && !isLocalProvider && (
              <Alert className={cn("credential-alert", hasApiCredential ? "ready" : "warn")}>
                {hasApiCredential ? <CheckCircle2 /> : <AlertCircle />}
                <AlertTitle>{hasApiCredential ? t("settings.apiReady") : t("settings.apiWarn")}</AlertTitle>
                <AlertDescription>
                  {hasApiCredential ? t("settings.apiReadyDescription") : t("settings.apiWarnDescription")}
                </AlertDescription>
              </Alert>
            )}

            <details className="settings-disclosure">
              <summary>{t("settings.advanced")}</summary>
              <FieldGroup className="grid-two settings-advanced-fields">
                {!isCliProvider && !isLocalProvider && (
                  <FieldBlock label="Temperature">
                    <Input
                      aria-label="Temperature"
                      type="number"
                      min="0"
                      max="1"
                      step="0.1"
                      value={settings.temperature}
                      onChange={(event) =>
                        setSettings((current) => ({ ...current, temperature: Number.parseFloat(event.target.value) || 0 }))
                      }
                    />
                  </FieldBlock>
                )}
                <FieldBlock
                  label={t("settings.shardSize")}
                  description={isLocalProvider ? t("settings.localShardHint") : undefined}
                >
                  <Input
                    aria-label={t("settings.shardSize")}
                    type="number"
                    min="1"
                    max={isLocalProvider ? 16 : 1000}
                    step="1"
                    value={settings.translation_shard_size}
                    onChange={(event) =>
                      setSettings((current) => ({
                        ...current,
                        translation_shard_size:
                          Number.parseInt(event.target.value, 10) || defaultSettings.translation_shard_size,
                      }))
                    }
                  />
                </FieldBlock>
              </FieldGroup>
            </details>
          </FieldGroup>
        </section>

        <section className="settings-section" aria-labelledby="defaults-settings-title">
          <h2 id="defaults-settings-title">{t("settings.defaultsSection")}</h2>
          <FieldGroup className="settings-section-fields">
            <div className="grid-two">
              <FieldBlock label={t("settings.sourceLanguage")}>
                <Select
                  value={settings.whisper_language}
                  onValueChange={(value) => setSettings((current) => ({ ...current, whisper_language: value }))}
                >
                  <SelectTrigger aria-label={t("settings.sourceLanguage")} className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {whisperLanguageOptions.map((language) => (
                        <SelectItem key={language.value} value={language.value}>
                          {t(language.labelKey)}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </FieldBlock>
              <FieldBlock label={t("common.targetLanguage")}>
                <Select
                  value={settings.target_language}
                  onValueChange={(value) => setSettings((current) => ({ ...current, target_language: value }))}
                >
                  <SelectTrigger aria-label={t("common.targetLanguage")} className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {languageOptions.map((language) => (
                        <SelectItem key={language.value} value={language.value}>
                          {t(language.labelKey)}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </FieldBlock>
            </div>

          </FieldGroup>
        </section>

        {showSaveAction && (
          <div className="action-row end settings-save-row">
            <Button onClick={onSaveSettings} title={t("common.save")}>
              <Save data-icon="inline-start" />
              {t("common.save")}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

export function EnvironmentSettingsCard({
  dependencyInstall,
  dependencyInstalling,
  environmentReady,
  env,
  envRows,
  t,
  onInstallDependencies,
  onOpenManagedDir,
  onRefreshEnvironment,
}: {
  dependencyInstall: DependencyInstallEvent | null;
  dependencyInstalling: boolean;
  environmentReady: boolean;
  env: EnvironmentState | null;
  envRows: string[][];
  t: Translate;
  onInstallDependencies: () => void | Promise<void>;
  onOpenManagedDir: (path?: string | null) => void | Promise<void>;
  onRefreshEnvironment: () => void | Promise<void>;
}) {
  return (
    <Card className="settings-support-card environment-settings-card">
      <CardHeader>
        <SectionTitle icon={<Terminal />} title={t("env.section")} />
        <CardAction>
          <StatusBadge status={environmentReady ? "ready" : "warn"} label={environmentReady ? t("env.ready") : t("env.warn")} />
        </CardAction>
      </CardHeader>
      <CardContent className="stack-panel">
        {!environmentReady && (
          <Alert className="required-alert">
            <AlertCircle />
            <AlertTitle>{t("env.requiredMissing")}</AlertTitle>
            <AlertDescription>{t("env.requiredMissingDescription")}</AlertDescription>
          </Alert>
        )}
        <details className="settings-disclosure">
          <summary>{t("env.details")}</summary>
          <div className="env-table">
            {envRows.map(([name, value]) => (
              <div className="env-row" key={name}>
                <span>{name}</span>
                <code>{value}</code>
              </div>
            ))}
          </div>
        </details>
        <div className="action-row">
          <Button variant="secondary" onClick={onRefreshEnvironment}>
            <RefreshCw data-icon="inline-start" />
            {t("common.refresh")}
          </Button>
          <Button variant="secondary" onClick={() => onOpenManagedDir(env?.sidecar_dir)} disabled={!env?.sidecar_dir}>
            <FolderOpen data-icon="inline-start" />
            {t("common.openDir")}
          </Button>
          <Button variant="secondary" onClick={onInstallDependencies} disabled={dependencyInstalling}>
            {dependencyInstalling ? <Loader2 data-icon="inline-start" className="spin" /> : <Download data-icon="inline-start" />}
            {t("download.installDependencies")}
          </Button>
        </div>
        {dependencyInstall && <DownloadProgress event={dependencyInstall} />}
      </CardContent>
    </Card>
  );
}

export function QuickStartGuideCard({ t }: { t: Translate }) {
  const steps = [
    {
      title: t("guide.stepEnvironmentTitle"),
      body: t("guide.stepEnvironmentBody"),
    },
    {
      title: t("guide.stepModelTitle"),
      body: t("guide.stepModelBody"),
    },
    {
      title: t("guide.stepApiTitle"),
      body: t("guide.stepApiBody"),
    },
    {
      title: t("guide.stepRunTitle"),
      body: t("guide.stepRunBody"),
    },
  ];

  return (
    <details className="settings-disclosure guide-card">
      <summary><BookOpenCheck aria-hidden="true" />{t("guide.section")}</summary>
      <div className="guide-content">
        <ol className="guide-steps">
          {steps.map((step, index) => (
            <li key={step.title}>
              <span className="guide-index">{index + 1}</span>
              <div>
                <strong>{step.title}</strong>
                <p>{step.body}</p>
              </div>
            </li>
          ))}
        </ol>
      </div>
    </details>
  );
}

export function UpdateSettingsCard({
  appUpdate,
  appUpdating,
  t,
  onCheckForUpdates,
  onInstallUpdate,
}: {
  appUpdate: AppUpdateState;
  appUpdating: boolean;
  t: Translate;
  onCheckForUpdates: () => void | Promise<void>;
  onInstallUpdate: () => void | Promise<void>;
}) {
  const statusLabel = updateStatusLabel(appUpdate.status, t);
  const canInstall = appUpdate.status === "available";
  const progressMeta = updateProgressMeta(appUpdate);

  return (
    <Card className="settings-support-card update-settings-card">
      <CardHeader>
        <SectionTitle icon={<RefreshCw />} title={t("update.section")} />
        <CardAction>
          <StatusBadge status={updateBadgeStatus(appUpdate.status)} label={statusLabel} />
        </CardAction>
      </CardHeader>
      <CardContent className="stack-panel">
        <p className="field-hint">{t("update.description")}</p>
        <div className="update-version-grid">
          <span>{t("update.currentVersion")}</span>
          <code>{appUpdate.currentVersion || t("settings.notSet")}</code>
          {appUpdate.availableVersion && (
            <>
              <span>{t("update.availableVersion")}</span>
              <code>{appUpdate.availableVersion}</code>
            </>
          )}
        </div>

        {appUpdate.body && <div className="update-notes">{appUpdate.body}</div>}

        {appUpdate.status === "downloading" && (
          <div className="download-card">
            <div className="progress-head compact">
              <span>{t("update.downloading")}</span>
              <strong>{progressLabel(appUpdate.progress)}</strong>
            </div>
            <Progress className="hotdog-progress" value={progressValue(appUpdate.progress)} />
            {progressMeta && <div className="download-meta">{progressMeta}</div>}
          </div>
        )}

        {appUpdate.error && (
          <Alert className="credential-alert warn">
            <AlertCircle />
            <AlertTitle>{t("update.failed")}</AlertTitle>
            <AlertDescription>{appUpdate.error}</AlertDescription>
          </Alert>
        )}

        <div className="action-row end">
          <Button variant="secondary" onClick={onCheckForUpdates} disabled={appUpdating}>
            {appUpdate.status === "checking" ? (
              <Loader2 data-icon="inline-start" className="spin" />
            ) : (
              <RefreshCw data-icon="inline-start" />
            )}
            {t("update.check")}
          </Button>
          <Button variant="secondary" onClick={onInstallUpdate} disabled={!canInstall || appUpdating}>
            {appUpdate.status === "downloading" ? (
              <Loader2 data-icon="inline-start" className="spin" />
            ) : (
              <Download data-icon="inline-start" />
            )}
            {t("update.install")}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

function updateStatusLabel(status: AppUpdateState["status"], t: Translate) {
  const labels: Record<AppUpdateState["status"], string> = {
    unsupported: t("update.unsupported"),
    idle: t("update.idle"),
    checking: t("update.checking"),
    available: t("update.available"),
    downloading: t("update.downloading"),
    ready: t("update.ready"),
    unavailable: t("update.none"),
    failed: t("update.failed"),
  };
  return labels[status];
}

function updateBadgeStatus(status: AppUpdateState["status"]) {
  if (status === "available") return "warn";
  if (status === "failed") return "failed";
  if (status === "checking" || status === "downloading") return "running";
  if (status === "ready" || status === "unavailable") return "ready";
  return "pending";
}

function updateProgressMeta(appUpdate: AppUpdateState) {
  const downloaded = bytesLabel(appUpdate.downloadedBytes);
  const total = bytesLabel(appUpdate.totalBytes);
  if (downloaded && total) return `${downloaded} / ${total}`;
  return downloaded;
}
