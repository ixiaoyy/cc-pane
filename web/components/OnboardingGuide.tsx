/**
 * 新手引导 Dialog — 环境检测 + 欢迎概念 + AI 引导入口
 */
import { useState, useEffect, useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { CheckCircle2, XCircle, Loader2, FolderTree, FolderOpen, Wrench, ArrowRight, ArrowLeft, RefreshCw, Download, KeyRound } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useDialogStore, useSettingsStore, useActivityBarStore, useSelfChatStore } from "@/stores";
import { terminalService, providerService } from "@/services";
import type { EnvironmentInfo, Provider } from "@/types";

type Step = "env-check" | "cli-choice" | "provider-config" | "welcome";

export default function OnboardingGuide() {
  const { t } = useTranslation("onboarding");
  const open = useDialogStore((s) => s.onboardingOpen);
  const closeOnboarding = useDialogStore((s) => s.closeOnboarding);

  const [step, setStep] = useState<Step>("env-check");
  const [envInfo, setEnvInfo] = useState<EnvironmentInfo | null>(null);
  const [checking, setChecking] = useState(false);
  const [cliChoice, setCliChoice] = useState<string>("codex");
  const [installingToolId, setInstallingToolId] = useState<string | null>(null);
  const [installLog, setInstallLog] = useState<string>("");
  const [providerApiKey, setProviderApiKey] = useState("");
  const [providerBaseUrl, setProviderBaseUrl] = useState("");
  const [providerSaved, setProviderSaved] = useState(false);
  const [providerSaving, setProviderSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string>("");

  const selectedCli = envInfo?.cliTools.find((t) => t.id === cliChoice) ?? null;
  const selectedCliReady = selectedCli?.installed ?? false;
  const envReady = selectedCliReady;
  const providerRequired = useMemo(() => cliChoice === "codex" || cliChoice === "claude", [cliChoice]);
  const providerReady = !providerRequired || providerSaved;

  const refreshEnvironment = useCallback(async () => {
    setChecking(true);
    setErrorMessage("");
    try {
      const info = await terminalService.checkEnvironment();
      setEnvInfo(info);
    } catch (error) {
      console.error(error);
      setErrorMessage(t("envCheckFailed"));
    } finally {
      setChecking(false);
    }
  }, [t]);

  // 打开时自动检测环境 + 从设置恢复 CLI 选择
  useEffect(() => {
    if (!open) return;
    setStep("env-check");
    setInstallLog("");
    setProviderApiKey("");
    setProviderBaseUrl("");
    setProviderSaved(false);
    setErrorMessage("");
    const saved = useSettingsStore.getState().settings?.general.defaultCliTool;
    if (saved && saved !== "none") setCliChoice(saved);
    void refreshEnvironment();
  }, [open, refreshEnvironment]);

  useEffect(() => {
    setProviderSaved(false);
    setProviderApiKey("");
    setProviderBaseUrl("");
    setErrorMessage("");
  }, [cliChoice]);

  const handleInstallCli = useCallback(async (toolId: string) => {
    setInstallingToolId(toolId);
    setInstallLog("");
    setErrorMessage("");
    try {
      const result = await providerService.installCliTool(toolId);
      const chunks = [result.command, result.stdout, result.stderr].filter(Boolean);
      setInstallLog(chunks.join("\n\n"));
      if (!result.success) {
        setErrorMessage(t("installCliFailed"));
      }
      await refreshEnvironment();
    } catch (error) {
      console.error(error);
      setErrorMessage(t("installCliFailed"));
    } finally {
      setInstallingToolId(null);
    }
  }, [refreshEnvironment, t]);

  const handleSaveProvider = useCallback(async () => {
    const apiKey = providerApiKey.trim();
    const baseUrl = providerBaseUrl.trim();

    if (!apiKey) {
      setErrorMessage(t("providerApiKeyRequired"));
      return;
    }

    setProviderSaving(true);
    setErrorMessage("");

    try {
      const providers = await providerService.listProviders();
      const providerId = `onboarding-${cliChoice}`;
      const provider: Provider = {
        id: providerId,
        name: cliChoice === "codex" ? "Codex Onboarding" : "Claude Onboarding",
        providerType: cliChoice === "codex" ? "open_ai" : "anthropic",
        apiKey,
        baseUrl: baseUrl || null,
        isDefault: true,
      };

      const exists = providers.some((item) => item.id === providerId);
      if (exists) {
        await providerService.updateProvider(provider);
      } else {
        await providerService.addProvider(provider);
      }
      await providerService.setDefaultProvider(providerId);
      setProviderSaved(true);
      setStep("welcome");
    } catch (error) {
      console.error(error);
      setErrorMessage(t("saveProviderFailed"));
    } finally {
      setProviderSaving(false);
    }
  }, [cliChoice, providerApiKey, providerBaseUrl, t]);

  const handleSkip = useCallback(async () => {
    // 仅标记 onboarding 已完成，不覆盖用户已有的 CLI 选择
    const settings = useSettingsStore.getState().settings;
    if (settings) {
      await useSettingsStore.getState().saveSettings({
        ...settings,
        general: { ...settings.general, onboardingCompleted: true },
      });
    }
    closeOnboarding();
  }, [closeOnboarding]);

  const handleStartAiGuide = useCallback(async () => {
    // 标记 onboarding 已完成 + 保存 CLI 选择
    const settings = useSettingsStore.getState().settings;
    if (settings) {
      await useSettingsStore.getState().saveSettings({
        ...settings,
        general: { ...settings.general, onboardingCompleted: true, defaultCliTool: cliChoice },
      });
    }
    closeOnboarding();
    // 切换到 SelfChat 模式 + 标记 onboarding
    useSelfChatStore.getState().setOnboarding(true);
    useActivityBarStore.getState().toggleSelfChatMode();
  }, [closeOnboarding, cliChoice]);

  const handleOpenChange = useCallback(
    (value: boolean) => {
      if (!value) closeOnboarding();
    },
    [closeOnboarding]
  );

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="sm:max-w-[480px]" showCloseButton={false}>
        {step === "env-check" ? (
          <>
            <DialogHeader>
              <DialogTitle>{t("envCheck")}</DialogTitle>
              <DialogDescription>{t("envCheckDesc")}</DialogDescription>
            </DialogHeader>

            <div className="flex flex-col gap-3 py-2">
              {/* Node.js */}
              <EnvItem
                label={t("nodeJs")}
                installed={envInfo?.node.installed ?? null}
                version={envInfo?.node.version ?? null}
                hint={t("installNodeHint")}
                checking={checking}
              />
              {/* CLI 工具（动态渲染） */}
              {(envInfo?.cliTools ?? []).map((tool) => (
                <EnvItem
                  key={tool.id}
                  label={tool.displayName}
                  installed={tool.installed}
                  version={tool.version}
                  hint={t("installClaudeHint")}
                  checking={checking}
                />
              ))}

              {/* 状态提示 */}
              {!checking && envInfo && (
                <p
                  className="text-xs mt-1"
                  style={{ color: envReady ? "var(--app-success, #22c55e)" : "var(--app-accent)" }}
                >
                  {envReady ? t("envReady") : t("envNotReady")}
                </p>
              )}
            </div>

            {errorMessage && (
              <p className="text-xs" style={{ color: "var(--destructive, #ef4444)" }}>
                {errorMessage}
              </p>
            )}
            {installLog && (
              <div className="max-h-32 overflow-auto rounded border p-2 text-[11px] font-mono" style={{ borderColor: "var(--app-border)", color: "var(--app-text-secondary)" }}>
                <pre className="whitespace-pre-wrap break-all">{installLog}</pre>
              </div>
            )}

            <DialogFooter className="flex-wrap gap-2 sm:justify-between">
              <div className="flex gap-2">
                <Button variant="ghost" size="sm" onClick={handleSkip}>
                  {t("skip")}
                </Button>
                <Button variant="outline" size="sm" onClick={() => void refreshEnvironment()} disabled={checking}>
                  <RefreshCw className={`w-4 h-4 mr-1 ${checking ? "animate-spin" : ""}`} />
                  {t("recheck")}
                </Button>
              </div>
              <Button
                size="sm"
                onClick={() => setStep("cli-choice")}
                disabled={checking || !envInfo}
              >
                {t("next")} <ArrowRight className="w-4 h-4 ml-1" />
              </Button>
            </DialogFooter>
          </>
        ) : step === "cli-choice" ? (
          <>
            <DialogHeader>
              <DialogTitle>{t("cliChoice")}</DialogTitle>
              <DialogDescription>{t("cliChoiceDesc")}</DialogDescription>
            </DialogHeader>

            <div className={`grid gap-3 py-2 ${(envInfo?.cliTools.length ?? 0) > 2 ? 'grid-cols-3' : 'grid-cols-2'}`}>
              {(envInfo?.cliTools ?? []).map((tool) => (
                <CliOptionCard
                  key={tool.id}
                  selected={cliChoice === tool.id}
                  onClick={() => setCliChoice(tool.id)}
                  name={tool.displayName}
                  description={t(`${tool.id}CliDesc`, { defaultValue: tool.displayName })}
                  detected={tool.installed}
                  detectedLabel={t("cliDetected")}
                  notDetectedLabel={t("cliNotDetected")}
                  action={
                    !tool.installed ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="mt-2"
                        onClick={(e) => {
                          e.stopPropagation();
                          void handleInstallCli(tool.id);
                        }}
                        disabled={installingToolId !== null}
                      >
                        {installingToolId === tool.id ? (
                          <Loader2 className="w-4 h-4 mr-1 animate-spin" />
                        ) : (
                          <Download className="w-4 h-4 mr-1" />
                        )}
                        {t("installCli")}
                      </Button>
                    ) : null
                  }
                />
              ))}
            </div>

            {errorMessage && (
              <p className="text-xs" style={{ color: "var(--destructive, #ef4444)" }}>
                {errorMessage}
              </p>
            )}

            <DialogFooter>
              <Button variant="ghost" size="sm" onClick={() => setStep("env-check")}>
                <ArrowLeft className="w-4 h-4 mr-1" /> {t("back")}
              </Button>
              <Button size="sm" onClick={() => setStep("provider-config")}>
                {t("next")} <ArrowRight className="w-4 h-4 ml-1" />
              </Button>
            </DialogFooter>
          </>
        ) : step === "provider-config" ? (
          <>
            <DialogHeader>
              <DialogTitle>{t("providerConfig")}</DialogTitle>
              <DialogDescription>{t("providerConfigDesc", { cliName: selectedCli?.displayName ?? cliChoice })}</DialogDescription>
            </DialogHeader>

            <div className="flex flex-col gap-3 py-2">
              <div className="rounded-lg border p-3" style={{ borderColor: "var(--app-border)" }}>
                <div className="flex items-center gap-2 text-sm font-medium" style={{ color: "var(--app-text-primary)" }}>
                  <KeyRound className="w-4 h-4" />
                  {t("providerApiKeyLabel")}
                </div>
                <Input
                  className="mt-2"
                  type="password"
                  value={providerApiKey}
                  onChange={(e) => setProviderApiKey(e.target.value)}
                  placeholder={cliChoice === "codex" ? "sk-..." : "sk-ant-..."}
                />
              </div>

              <div>
                <div className="text-sm font-medium mb-1" style={{ color: "var(--app-text-primary)" }}>
                  {t("providerBaseUrlLabel")}
                </div>
                <Input
                  value={providerBaseUrl}
                  onChange={(e) => setProviderBaseUrl(e.target.value)}
                  placeholder={t("providerBaseUrlPlaceholder")}
                />
                <p className="text-xs mt-1" style={{ color: "var(--app-text-tertiary)" }}>
                  {t("providerBaseUrlHint")}
                </p>
              </div>

              {providerSaved && (
                <p className="text-xs" style={{ color: "var(--app-success, #22c55e)" }}>
                  {t("providerSaved")}
                </p>
              )}
              {errorMessage && (
                <p className="text-xs" style={{ color: "var(--destructive, #ef4444)" }}>
                  {errorMessage}
                </p>
              )}
            </div>

            <DialogFooter>
              <Button variant="ghost" size="sm" onClick={() => setStep("cli-choice")}>
                <ArrowLeft className="w-4 h-4 mr-1" /> {t("back")}
              </Button>
              <Button variant="ghost" size="sm" onClick={() => setStep("welcome")}>
                {t("skipProvider")}
              </Button>
              <Button size="sm" onClick={handleSaveProvider} disabled={providerSaving}>
                {providerSaving ? <Loader2 className="w-4 h-4 mr-1 animate-spin" /> : null}
                {t("saveProvider")}
              </Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>{t("welcome")}</DialogTitle>
              <DialogDescription>{t("welcomeDesc")}</DialogDescription>
            </DialogHeader>

            <div className="flex flex-col gap-3 py-2">
              <h4 className="text-sm font-medium" style={{ color: "var(--app-text-primary)" }}>
                {t("conceptTitle")}
              </h4>
              <p className="text-xs" style={{ color: "var(--app-text-secondary)" }}>
                {t("conceptDesc")}
              </p>
              <div className="flex flex-col gap-2 pl-1">
                <ConceptRow
                  icon={<FolderTree className="w-4 h-4 shrink-0" style={{ color: "var(--app-accent)" }} />}
                  text={t("conceptWorkspace")}
                />
                <ConceptRow
                  icon={<FolderOpen className="w-4 h-4 shrink-0" style={{ color: "var(--app-accent)" }} />}
                  text={t("conceptProject")}
                />
                <ConceptRow
                  icon={<Wrench className="w-4 h-4 shrink-0" style={{ color: "var(--app-accent)" }} />}
                  text={t("conceptTask")}
                />
              </div>

              <p className="text-xs mt-2" style={{ color: "var(--app-text-secondary)" }}>
                {t("aiGuideIntro")}
              </p>
            </div>

            <DialogFooter>
              <Button variant="ghost" size="sm" onClick={() => setStep("cli-choice")}>
                <ArrowLeft className="w-4 h-4 mr-1" /> {t("back")}
              </Button>
              <Button variant="ghost" size="sm" onClick={handleSkip}>
                {t("skip")}
              </Button>
              <Button
                size="sm"
                onClick={handleStartAiGuide}
                disabled={!envReady || !providerReady}
                title={!envReady || !providerReady ? t("startAiGuideDisabled") : undefined}
              >
                {t("startAiGuide")} <ArrowRight className="w-4 h-4 ml-1" />
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** 环境检测行 */
function EnvItem({
  label,
  installed,
  version,
  hint,
  checking,
}: {
  label: string;
  installed: boolean | null;
  version: string | null;
  hint: string;
  checking: boolean;
}) {
  const { t } = useTranslation("onboarding");

  return (
    <div className="flex items-center gap-3">
      {checking ? (
        <Loader2 className="w-4 h-4 animate-spin text-muted-foreground" />
      ) : installed ? (
        <CheckCircle2 className="w-4 h-4" style={{ color: "var(--app-success, #22c55e)" }} />
      ) : installed === false ? (
        <XCircle className="w-4 h-4" style={{ color: "var(--destructive, #ef4444)" }} />
      ) : (
        <div className="w-4 h-4" />
      )}
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2">
          <span className="text-sm font-medium" style={{ color: "var(--app-text-primary)" }}>
            {label}
          </span>
          {!checking && installed && version && (
            <span className="text-xs font-mono" style={{ color: "var(--app-text-tertiary)" }}>
              {version}
            </span>
          )}
        </div>
        {!checking && installed === false && (
          <p className="text-xs mt-0.5" style={{ color: "var(--app-text-tertiary)" }}>
            {hint}
          </p>
        )}
      </div>
      <span
        className="text-xs"
        style={{
          color: checking
            ? "var(--app-text-tertiary)"
            : installed
              ? "var(--app-success, #22c55e)"
              : "var(--destructive, #ef4444)",
        }}
      >
        {!checking && installed !== null && (installed ? t("installed") : t("notInstalled"))}
      </span>
    </div>
  );
}

/** 概念介绍行 */
function ConceptRow({ icon, text }: { icon: React.ReactNode; text: string }) {
  return (
    <div className="flex items-start gap-2">
      {icon}
      <span className="text-xs" style={{ color: "var(--app-text-secondary)" }}>
        {text}
      </span>
    </div>
  );
}

/** CLI 工具选择卡片 */
function CliOptionCard({
  selected,
  onClick,
  name,
  description,
  detected,
  detectedLabel,
  notDetectedLabel,
  action,
}: {
  selected: boolean;
  onClick: () => void;
  name: string;
  description: string;
  detected: boolean;
  detectedLabel: string;
  notDetectedLabel: string;
  action?: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex flex-col items-center gap-2 rounded-lg border-2 p-4 text-center transition-colors cursor-pointer"
      style={{
        borderColor: selected ? "var(--app-accent)" : "var(--app-border)",
        backgroundColor: selected ? "var(--app-accent-muted, rgba(var(--app-accent-rgb, 59,130,246), 0.08))" : "transparent",
      }}
    >
      <div
        className="w-3 h-3 rounded-full border-2 flex items-center justify-center"
        style={{ borderColor: selected ? "var(--app-accent)" : "var(--app-text-tertiary)" }}
      >
        {selected && (
          <div
            className="w-1.5 h-1.5 rounded-full"
            style={{ backgroundColor: "var(--app-accent)" }}
          />
        )}
      </div>
      <span className="text-sm font-medium" style={{ color: "var(--app-text-primary)" }}>
        {name}
      </span>
      <span className="text-xs" style={{ color: "var(--app-text-secondary)" }}>
        {description}
      </span>
      <span
        className="text-xs flex items-center gap-1"
        style={{ color: detected ? "var(--app-success, #22c55e)" : "var(--app-text-tertiary)" }}
      >
        {detected ? (
          <CheckCircle2 className="w-3 h-3" />
        ) : (
          <XCircle className="w-3 h-3" />
        )}
        {detected ? detectedLabel : notDetectedLabel}
      </span>
      {action}
    </button>
  );
}
