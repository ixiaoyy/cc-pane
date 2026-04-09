/**
 * 标签与终端相关类型定义
 */

/** CLI 工具类型（已知值自动补全 + 允许任意字符串） */
export type KnownCliTool = "none" | "claude" | "codex" | "gemini" | "opencode";
export type CliTool = KnownCliTool | (string & {});

/** CLI 工具元信息（来自 Rust cc-cli-adapters crate） */
export interface CliToolInfo {
  id: string;
  displayName: string;
  executable: string;
  installed: boolean;
  version: string | null;
  path: string | null;
}

/** CLI 工具能力声明 */
export interface CliToolCapabilities {
  supportsProvider: boolean;
  supportsResume: boolean;
  supportsMcp: boolean;
  supportsSystemPrompt: boolean;
  supportsWorkspace: boolean;
  compatibleProviderTypes: string[];
}

export type TerminalLaunchState = "idle" | "launching" | "ready" | "failed";

/** WSL 启动信息 */
export interface WslLaunchInfo {
  remotePath: string;
  distro?: string;
}

export type TerminalPaneNode = TerminalPaneLeaf | TerminalPaneSplit;

export interface TerminalPaneLeaf {
  type: "leaf";
  id: string;
  sessionId: string | null;
  resumeId?: string;
  workspaceName?: string;
  providerId?: string;
  workspacePath?: string;
  launchClaude?: boolean;
  cliTool?: CliTool;
  ssh?: import("./workspace").SshConnectionInfo;
  wsl?: WslLaunchInfo;
  machineName?: string;
  disconnected?: boolean;
  restoring?: boolean;
  savedSessionId?: string;
  orchestratorTaskId?: string;
  launchState?: TerminalLaunchState;
  launchError?: string;
}

export interface TerminalPaneSplit {
  type: "split";
  id: string;
  direction: "horizontal" | "vertical";
  children: TerminalPaneNode[];
  sizes: number[];
}

/** 通用标签 */
export interface Tab {
  id: string;
  title: string;
  contentType: "terminal" | "mcp-config" | "skill-manager" | "memory-manager" | "file-explorer" | "editor";
  projectId: string;
  projectPath: string;
  sessionId: string | null;
  pinned?: boolean;
  minimized?: boolean;
  resumeId?: string; // Claude resume 会话 ID
  workspaceName?: string; // 所属工作空间名称（用于启动 TUI）
  providerId?: string; // 关联的 Provider ID
  workspacePath?: string; // 工作空间根目录路径（用于 claude --add-dir 模式）
  launchClaude?: boolean; // 是否启动 Claude Code CLI（兼容旧版）
  cliTool?: CliTool; // CLI 工具类型（优先于 launchClaude）
  filePath?: string; // 编辑器打开的文件绝对路径
  dirty?: boolean; // 是否有未保存修改
  reclaimKey?: number; // 回收时递增，作为 React key 触发 remount
  ssh?: import("./workspace").SshConnectionInfo; // SSH 远程连接信息
  wsl?: WslLaunchInfo; // WSL 远程启动信息
  machineName?: string; // SSH 机器名称（用于 Tab 标题显示）
  disconnected?: boolean; // SSH 终端断连状态（用于显示重连 UI）
  orchestratorTaskId?: string; // 编排器任务 ID（用于回写启动状态）
  launchState?: TerminalLaunchState; // 终端启动状态
  launchError?: string; // 启动失败原因
  restoring?: boolean; // 是否正在恢复中（重启后标记，恢复完成后清除）
  savedSessionId?: string; // 关闭前的 session ID（用于加载输出文件）
  terminalRootPane?: TerminalPaneNode; // 终端分屏根节点
  activeTerminalPaneId?: string; // 当前激活的终端子 pane
}

/** 终端会话状态 */
export interface TerminalSession {
  id: string;
  projectPath: string;
  cols: number;
  rows: number;
  running: boolean;
}

/** 创建终端会话请求 */
export interface CreateSessionRequest {
  projectPath: string;
  cols: number;
  rows: number;
  workspaceName?: string;
  providerId?: string;
  workspacePath?: string;
  launchClaude?: boolean;
  cliTool?: CliTool;
  resumeId?: string;
  skipMcp?: boolean;
  appendSystemPrompt?: string;
  initialPrompt?: string;
  ssh?: import("./workspace").SshConnectionInfo;
  wsl?: WslLaunchInfo;
}

/** 打开终端的选项 */
export interface OpenTerminalOptions {
  path: string;
  workspaceName?: string;
  providerId?: string;
  workspacePath?: string;
  cliTool?: CliTool;
  resumeId?: string;
  ssh?: import("./workspace").SshConnectionInfo;
  wsl?: WslLaunchInfo;
  machineName?: string;
}

/** 终端输出事件 */
export interface TerminalOutput {
  sessionId: string;
  data: string;
}

/** 终端调整大小请求 */
export interface ResizeRequest {
  sessionId: string;
  cols: number;
  rows: number;
}
