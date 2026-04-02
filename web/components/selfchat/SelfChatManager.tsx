import { useCallback, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Bot, CheckSquare, FolderKanban, ListTodo, Loader2, MessageSquareText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { TerminalView } from "@/components/panes";
import type { TerminalViewHandle } from "@/components/panes";
import SelfChatContextBar from "./SelfChatContextBar";
import { useSelfChatStore, useSettingsStore, usePanesStore } from "@/stores";
import { selfChatService, specService, terminalService } from "@/services";
import { isTauriReady } from "@/utils";

const LOG_PREFIX = "[SelfChat]";

type QuickActionKey = "morning" | "todos" | "sessions" | "free";

const QUICK_ACTIONS: Array<{
  key: QuickActionKey;
  title: string;
  description: string;
  icon: typeof Bot;
}> = [
  {
    key: "morning",
    title: "上班了",
    description: "进入晨间开工流程：检查 spec/plan、整理待办、批量派发任务。",
    icon: FolderKanban,
  },
  {
    key: "todos",
    title: "整理待办",
    description: "先看当前 Todo，做简要归类和下一步建议。",
    icon: ListTodo,
  },
  {
    key: "sessions",
    title: "查看会话",
    description: "汇总当前活跃会话、运行状态和可恢复入口。",
    icon: CheckSquare,
  },
  {
    key: "free",
    title: "自由模式",
    description: "直接进入普通助手模式，等待我输入具体任务。",
    icon: MessageSquareText,
  },
];

export default function SelfChatManager() {
  const { t } = useTranslation("common");

  const defaultCliTool = useSettingsStore((s) => s.settings?.general.defaultCliTool ?? "codex");
  // 从当前活跃 Tab 继承 providerId（SelfChat 无自身 provider 配置）
  const activeProviderId = usePanesStore((s) => {
    const pane = s.rootPane;
    if (pane.type === "panel") {
      const tab = pane.tabs.find((t) => t.id === pane.activeTabId);
      return tab?.providerId;
    }
    return undefined;
  });
  const activeSession = useSelfChatStore((s) => s.activeSession);
  const startSession = useSelfChatStore((s) => s.startSession);
  const updatePtySessionId = useSelfChatStore((s) => s.updatePtySessionId);
  const setStatus = useSelfChatStore((s) => s.setStatus);
  const endSession = useSelfChatStore((s) => s.endSession);

  const terminalRef = useRef<TerminalViewHandle>(null);
  const autoStartedRef = useRef(false);
  const terminalKeyRef = useRef(0);
  const [launching, setLaunching] = useState(false);

  const startRoutedSession = useCallback(async (action: QuickActionKey) => {
    if (launching) return;
    setLaunching(true);
    autoStartedRef.current = true;

    try {
      const onboarding = useSelfChatStore.getState().isOnboarding;
      const prompt = onboarding
        ? selfChatService.collectOnboardingContext(
            useSettingsStore.getState().settings?.general.language ?? "zh-CN"
          )
        : await selfChatService.collectRoutedContext(action);
      const startupCommand = onboarding ? null : selfChatService.collectRouteStartupCommand(action);
      const cwd = await selfChatService.getAppCwd();
      const activeSpec = onboarding ? null : await specService.getActiveSummary(cwd).catch((err) => {
        console.warn(`${LOG_PREFIX} Failed to load active spec summary:`, err);
        return null;
      });

      if (useSelfChatStore.getState().activeSession) {
        console.warn(`${LOG_PREFIX} Race condition: session already exists, skipping start`);
        return;
      }

      console.info(
        `${LOG_PREFIX} Starting routed session, action=${action}, appCwd=${cwd}, promptLen=${prompt.length}, startupCommandLen=${startupCommand?.length ?? 0}, activeSpec=${activeSpec?.specId ?? "none"}`
      );
      startSession(cwd, prompt, startupCommand, activeSpec);
      terminalKeyRef.current += 1;
    } catch (err) {
      console.error(`${LOG_PREFIX} FAILED to init routed session:`, err);
      autoStartedRef.current = false;
    } finally {
      setLaunching(false);
    }
  }, [launching, startSession]);

  const handleRestart = useCallback(() => {
    console.info(`${LOG_PREFIX} Restart requested`);
    if (activeSession) {
      if (activeSession.ptySessionId) {
        console.info(`${LOG_PREFIX} Killing PTY session: ${activeSession.ptySessionId}`);
        terminalService.killSession(activeSession.ptySessionId).catch((err) => {
          console.error(`${LOG_PREFIX} Kill session failed:`, err);
        });
      }
      endSession(activeSession.id);
    }
    autoStartedRef.current = false;
    // 重置后 useEffect 会自动重新启动
  }, [activeSession, endSession]);

  const handleEndSession = useCallback(() => {
    if (!activeSession) return;
    console.info(`${LOG_PREFIX} End session requested, id=${activeSession.id}`);
    if (activeSession.ptySessionId) {
      terminalService.killSession(activeSession.ptySessionId).catch((err) => {
        console.error(`${LOG_PREFIX} Kill session failed:`, err);
      });
    }
    endSession(activeSession.id);
    autoStartedRef.current = false;
  }, [activeSession, endSession]);

  const handleSessionCreated = useCallback(
    (ptySessionId: string) => {
      const session = useSelfChatStore.getState().activeSession;
      if (session) {
        console.info(`${LOG_PREFIX} PTY session created: ${ptySessionId}, selfChatId=${session.id}`);
        updatePtySessionId(session.id, ptySessionId);
        setStatus(session.id, "running");

        // Onboarding 模式：延时自动发送初始消息触发引导回复
        if (useSelfChatStore.getState().isOnboarding) {
          console.info(`${LOG_PREFIX} Onboarding mode: will auto-send initial message in 5s`);
          setTimeout(() => {
            const current = useSelfChatStore.getState().activeSession;
            if (current?.ptySessionId === ptySessionId && current.status === "running") {
              console.info(`${LOG_PREFIX} Sending onboarding initial message`);
              terminalService.write(ptySessionId, "你好，我是新用户\r").catch((err) => {
                console.error(`${LOG_PREFIX} Failed to send onboarding initial message:`, err);
              });
            } else {
              console.info(`${LOG_PREFIX} Skipped onboarding message: session changed or not running`);
            }
          }, 5000);
        }

        if (!useSelfChatStore.getState().isOnboarding && defaultCliTool === "codex" && session.startupCommand) {
          console.info(`${LOG_PREFIX} Codex mode: will auto-send startup command in 800ms`);
          setTimeout(() => {
            const current = useSelfChatStore.getState().activeSession;
            if (current?.ptySessionId === ptySessionId && current.status === "running" && current.startupCommand) {
              console.info(`${LOG_PREFIX} Sending codex startup command`);
              terminalService.write(ptySessionId, `${current.startupCommand}\r`).catch((err) => {
                console.error(`${LOG_PREFIX} Failed to send codex startup command:`, err);
              });
            } else {
              console.info(`${LOG_PREFIX} Skipped codex startup command: session changed or not running`);
            }
          }, 800);
        }
      } else {
        console.warn(`${LOG_PREFIX} PTY session created but no active selfChat session`);
      }
    },
    [updatePtySessionId, setStatus]
  );

  const handleSessionExited = useCallback(
    (exitCode: number) => {
      const session = useSelfChatStore.getState().activeSession;
      if (session) {
        console.warn(
          `${LOG_PREFIX} PTY session EXITED: exitCode=${exitCode}, ptySession=${session.ptySessionId}`
        );
        setStatus(session.id, "exited");
      }
    },
    [setStatus]
  );

  // 会话存在 → 显示终端
  if (activeSession) {
    return (
      <div className="flex h-full flex-col overflow-hidden">
        <SelfChatContextBar
          session={activeSession}
          onRestart={handleRestart}
          onEndSession={handleEndSession}
        />
        <div className="flex-1 overflow-hidden">
          <TerminalView
            key={terminalKeyRef.current}
            ref={terminalRef}
            sessionId={activeSession.ptySessionId}
            projectPath={activeSession.appCwd}
            isActive={true}
            launchClaude={defaultCliTool === "claude"}
            cliTool={defaultCliTool}
            providerId={activeProviderId}
            skipMcp={false}
            appendSystemPrompt={defaultCliTool === "claude" ? (activeSession.systemPrompt ?? undefined) : undefined}
            initialPrompt={undefined}
            onSessionCreated={handleSessionCreated}
            onSessionExited={handleSessionExited}
          />
        </div>
      </div>
    );
  }

  // 浏览器模式下不尝试启动 Tauri 终端
  if (!isTauriReady()) {
    return (
      <div className="flex-1 flex items-center justify-center">
        <div className="text-center space-y-3 max-w-md px-6">
          <p className="text-sm text-muted-foreground">
            SelfChat 需要在 Tauri 桌面环境中运行；当前浏览器预览模式下已跳过终端初始化。
          </p>
        </div>
      </div>
    );
  }

  // 空状态：先展示快捷入口，由用户显式选择分流
  return (
    <div className="flex-1 flex items-center justify-center p-6">
      <div className="w-full max-w-3xl space-y-6">
        <div className="text-center space-y-2">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full border border-border/60 bg-muted/40">
            <Bot className="h-6 w-6 text-muted-foreground" />
          </div>
          <h2 className="text-xl font-semibold">选择开始方式</h2>
          <p className="text-sm text-muted-foreground">
            先选一个入口，我再按对应流程启动，不再默认先说一堆话。
          </p>
        </div>

        <div className="grid gap-3 md:grid-cols-2">
          {QUICK_ACTIONS.map((action) => {
            const Icon = action.icon;
            return (
              <Button
                key={action.key}
                type="button"
                variant="outline"
                className="h-auto justify-start p-4 text-left"
                disabled={launching}
                onClick={() => { void startRoutedSession(action.key); }}
              >
                <div className="flex items-start gap-3">
                  <Icon className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" />
                  <div className="space-y-1">
                    <div className="font-medium text-foreground">{action.title}</div>
                    <div className="text-xs leading-5 text-muted-foreground whitespace-normal">
                      {action.description}
                    </div>
                  </div>
                </div>
              </Button>
            );
          })}
        </div>

        <div className="text-center text-xs text-muted-foreground">
          {launching ? (
            <span className="inline-flex items-center gap-2">
              <Loader2 className="h-4 w-4 animate-spin" /> 正在启动所选流程...
            </span>
          ) : (
            <span>也可以直接选“自由模式”，再手动输入具体任务。</span>
          )}
        </div>
      </div>
    </div>
  );
}
