/**
 * Orchestrator 事件监听 Hook
 *
 * 监听后端 Orchestrator 事件：
 * - orchestrator-launch-task: 自动创建新标签页并连接 PTY 会话
 * - orchestrator-open-folder: 文件浏览器导航到目录
 * - orchestrator-open-file: 编辑器打开文件标签
 * - orchestrator-close-file: 关闭编辑器标签
 * - orchestrator-query-open-files: 查询已打开文件并响应
 * - orchestrator-query-panes: 查询当前面板布局并响应
 */
import { useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import {
  usePanesStore,
  useActivityBarStore,
  useFileBrowserStore,
  useEditorTabsStore,
  useSettingsStore,
} from "@/stores";
import { isTauriReady } from "@/utils";

import type { CliTool, Panel } from "@/types";

function pickAutoSplitTarget(panels: Panel[]): { basePaneId: string | null; direction: "right" | "down" } {
  if (panels.length === 0) {
    return { basePaneId: null, direction: "right" };
  }

  if (panels.length === 1) {
    return { basePaneId: panels[0].id, direction: "right" };
  }

  if (panels.length === 2) {
    return { basePaneId: panels[0].id, direction: "down" };
  }

  if (panels.length === 3) {
    return { basePaneId: panels[1].id, direction: "down" };
  }

  const target = [...panels].sort((a, b) => a.tabs.length - b.tabs.length)[0];
  return { basePaneId: target?.id ?? panels[0].id, direction: "down" };
}

interface OrchestratorLaunchPayload {
  taskId: string;
  sessionId: string;
  projectPath: string;
  projectId: string;
  workspaceName?: string;
  providerId?: string;
  workspacePath?: string;
  title?: string;
  resumeId?: string;  // 对应 Rust OrchestratorLaunchEvent.resume_id
  paneId?: string;
  cliTool?: string;
}

export function useOrchestratorListener() {
  useEffect(() => {
    if (!isTauriReady()) return;

    const unlisteners: (() => void)[] = [];

    // 1. launch-task 事件
    getCurrentWebview()
      .listen<OrchestratorLaunchPayload>(
        "orchestrator-launch-task",
        (event) => {
          const {
            taskId,
            sessionId,
            projectPath,
            projectId,
            workspaceName,
            providerId,
            workspacePath,
            title,
            paneId: targetPaneId,
            cliTool: rawCliTool,
          } = event.payload;

          console.info(
            "[Orchestrator] Received launch-task event:",
            event.payload
          );

          const activityBar = useActivityBarStore.getState();
          const previousViewMode = activityBar.appViewMode;

          const panesStore = usePanesStore.getState();
          const activePane = panesStore.activePane();
          const previousActivePaneId = panesStore.activePaneId;
          const defaultCliTool = useSettingsStore.getState().settings?.general.defaultCliTool ?? "codex";

          // 编排任务默认静默创建：
          // - 不强制切换到 panes 视图
          // - 未指定 paneId 时，优先形成稳定的 2x2 布局，再继续追加
          let paneId: string;
          if (targetPaneId) {
            const targetPane = panesStore.findPaneById(targetPaneId);
            paneId = targetPane?.type === "panel"
              ? targetPane.id
              : (activePane?.id ?? panesStore.rootPane.id);
          } else {
            const panels = panesStore.allPanels();
            const { basePaneId, direction } = pickAutoSplitTarget(panels);
            const resolvedBasePaneId = basePaneId ?? activePane?.id ?? panesStore.rootPane.id;

            if (direction === "down") {
              panesStore.splitDown(resolvedBasePaneId);
            } else {
              panesStore.splitRight(resolvedBasePaneId);
            }
            paneId = usePanesStore.getState().activePaneId;
          }

          const resolvedCliTool = (rawCliTool || defaultCliTool) as CliTool;
          panesStore.addTab(paneId, {
            projectId,
            projectPath,
            sessionId,           // 后端已创建的 PTY session，避免前端重复创建
            resumeId: event.payload.resumeId,
            workspaceName,
            providerId,
            workspacePath,
            cliTool: resolvedCliTool,
            customTitle: title,
            launchState: "ready",
            orchestratorTaskId: taskId,
          }, true);

          const updatedState = usePanesStore.getState();

          if (previousActivePaneId) {
            updatedState.setActivePane(previousActivePaneId);
          }
          if (useActivityBarStore.getState().appViewMode !== previousViewMode) {
            useActivityBarStore.getState().setAppViewMode(previousViewMode);
          }
        }
      )
      .then((fn) => unlisteners.push(fn));

    // 2. open-folder 事件
    getCurrentWebview()
      .listen<{ path: string }>("orchestrator-open-folder", (event) => {
        console.info(
          "[Orchestrator] Received open-folder event:",
          event.payload
        );
        useFileBrowserStore.getState().navigateTo(event.payload.path);
        const activity = useActivityBarStore.getState();
        if (activity.appViewMode !== "files") {
          activity.toggleFilesMode();
        }
      })
      .then((fn) => unlisteners.push(fn));

    // 3. open-file 事件
    getCurrentWebview()
      .listen<{ filePath: string; projectPath: string; title: string }>(
        "orchestrator-open-file",
        (event) => {
          const { filePath, projectPath, title } = event.payload;
          console.info(
            "[Orchestrator] Received open-file event:",
            event.payload
          );
          useEditorTabsStore.getState().openFile(projectPath, filePath, title);
          const activity = useActivityBarStore.getState();
          if (activity.appViewMode !== "files") {
            activity.toggleFilesMode();
          }
        }
      )
      .then((fn) => unlisteners.push(fn));

    // 4. close-file 事件
    getCurrentWebview()
      .listen<{ filePath: string }>("orchestrator-close-file", (event) => {
        console.info(
          "[Orchestrator] Received close-file event:",
          event.payload
        );
        const store = useEditorTabsStore.getState();
        const tab = store.tabs.find(
          (t) => t.filePath === event.payload.filePath
        );
        if (tab) {
          store.closeTab(tab.id);
        }
      })
      .then((fn) => unlisteners.push(fn));

    // 5. query-open-files 事件
    getCurrentWebview()
      .listen<{ requestId: string }>(
        "orchestrator-query-open-files",
        async (event) => {
          console.info(
            "[Orchestrator] Received query-open-files event:",
            event.payload
          );
          const store = useEditorTabsStore.getState();
          const files = store.tabs.map((t) => ({
            filePath: t.filePath,
            projectPath: t.projectPath,
            title: t.title,
            dirty: t.dirty,
            pinned: t.pinned ?? false,
            active: t.id === store.activeTabId,
          }));
          const data = JSON.stringify({ files, total: files.length });
          await invoke("respond_orchestrator_query", {
            requestId: event.payload.requestId,
            data,
          }).catch((e: unknown) =>
            console.error("[Orchestrator] respond query failed:", e)
          );
        }
      )
      .then((fn) => unlisteners.push(fn));

    // 6. query-panes 事件
    getCurrentWebview()
      .listen<{ requestId: string }>(
        "orchestrator-query-panes",
        async (event) => {
          console.info(
            "[Orchestrator] Received query-panes event:",
            event.payload
          );
          const panesStore = usePanesStore.getState();
          const panels = panesStore.allPanels();
          const activePaneId = panesStore.activePaneId;
          const panes = panels.map((p) => ({
            paneId: p.id,
            tabCount: p.tabs.length,
            isActive: p.id === activePaneId,
            tabs: p.tabs.map((t) => ({
              id: t.id,
              title: t.title,
              contentType: t.contentType,
              projectPath: t.projectPath,
              sessionId: t.sessionId,
            })),
          }));
          const data = JSON.stringify({ panes, total: panes.length });
          await invoke("respond_orchestrator_query", {
            requestId: event.payload.requestId,
            data,
          }).catch((e: unknown) =>
            console.error("[Orchestrator] respond query-panes failed:", e)
          );
        }
      )
      .then((fn) => unlisteners.push(fn));

    return () => {
      for (const unlisten of unlisteners) {
        unlisten();
      }
    };
  }, []);
}
