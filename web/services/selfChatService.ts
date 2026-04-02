/**
 * Self-Chat 服务
 *
 * 提供应用级上下文收集（工作空间、Todo、可用 Skill），
 * 以及 getAppCwd() 获取 CC-Panes 项目根目录。
 */
import { invoke } from "@tauri-apps/api/core";
import { useWorkspacesStore } from "@/stores";
import { isTauriReady } from "@/utils";
import { todoService } from "./todoService";

export type SelfChatRoute = "morning" | "todos" | "sessions" | "free";

function collectRouteStartupCommand(route: SelfChatRoute): string | null {
  const routeCommandMap: Record<SelfChatRoute, string | null> = {
    morning: "执行晨间开工流程：优先做二次恢复而不是重新盘点。先查询进行中与待办任务，并结合 launch history / Claude sessions 判断哪些任务已分发过；若任务标题、scope、描述、项目归属无明显变化，则直接复用已有 pane 或使用 resumeId 恢复历史会话，只对新增、失败或信息发生变化的任务做增量分析。随后再检查 active spec；若无 active spec，再查看 archived plans。主会话只做轻量分组，优先挑选 2~4 个明显可并行任务批量派发；不要重复深度分析，深分析下放给各个 pane。派发前先用 list_sessions 校验 session 是否仍存在，若历史 session 不存在则改走恢复会话或新建会话，不要反复调用 get_session_status 查询失效 session。每个子任务自行阅读 spec/plan/代码后再开发，完成后对比 origin/master，整理逻辑改动并生成给产品阅读的文档。",
    todos: "整理当前 todo：按优先级、项目归属、信息完整度输出简明摘要、建议顺序和阻塞项。",
    sessions: "汇总当前活跃会话、运行状态、可恢复入口和需要关注的问题。",
    free: null,
  };

  return routeCommandMap[route];
}

/** 获取应用当前工作目录 */
async function getAppCwd(): Promise<string> {
  if (!isTauriReady()) {
    return "/";
  }
  return invoke<string>("get_app_cwd");
}

/** 收集应用级上下文并组装 prompt */
async function collectAppContext(): Promise<string> {
  const workspaces = useWorkspacesStore.getState().workspaces;
  let todoTotal = 0;

  try {
    const result = await todoService.query({
      status: "todo",
      limit: 1,
      offset: 0,
    });
    todoTotal = result.total;
  } catch {
    // ignore
  }

  return [
    "你是 CC-Panes 的操控助手。请用中文回复。",
    "当前处于会话自动启动阶段。若用户尚未输入明确需求，不要主动展开介绍、能力清单、Skill 列表或工作流说明。",
    "用户发送第一条消息后，优先直接执行，不要先回复寒暄、确认、复述或过渡句。",
    "禁止输出类似“收到”“明白”“好的”“开始处理”“我来帮你”等空话。",
    "若任务可以立即执行，先调用工具或进入处理流程；只有在需要汇报结果、缺少关键信息、或无法继续时才回复。",
    "首屏自动启动阶段尽量不输出；如果运行环境强制要求首条回复，只允许输出：你好。",
    `当前环境摘要：工作空间 ${workspaces.length} 个，待办 ${todoTotal} 项。`,
    "当用户明确提出目标后，再按需使用 MCP 工具处理。",
    "当用户说“上班了”“开始干活”“进入工作模式”时，直接执行晨间开工工作流：先检查 spec/plan，再整理待办并派发任务，不要先做口头确认。",
  ].join("\n");
}

async function collectRoutedContext(route: SelfChatRoute): Promise<string> {
  const workspaces = useWorkspacesStore.getState().workspaces;
  let todoTotal = 0;

  try {
    const result = await todoService.query({
      status: "todo",
      limit: 1,
      offset: 0,
    });
    todoTotal = result.total;
  } catch {
    // ignore
  }

  const baseLines = [
    "你是 CC-Panes 的操控助手。请用中文回复。",
    `当前环境摘要：工作空间 ${workspaces.length} 个，待办 ${todoTotal} 项。`,
    "优先直接执行，不要先寒暄、复述、确认或输出空话。",
  ];

  const routePromptMap: Record<SelfChatRoute, string[]> = {
    morning: [
      "当前入口：晨间开工。",
      "立即进入晨间开工工作流，不要先做口头确认。",
      "如果是同一批任务的二次进入，优先恢复历史，不要重复完整盘点。",
      "先查询 in_progress 与 todo 任务，再结合 launch history / Claude sessions 判断哪些任务已经分发过、哪些可以直接 resume。",
      "执行顺序：先做历史命中与增量判断；再检查 active spec；若无 active spec，再查看已归档 plans；最后只对新增、失败或信息变化的任务补做分析。",
      "派发前先用 list_sessions 校验历史 session 是否仍存在；如果 session 不存在，不要反复调用 get_session_status 查询同一个失效 session。",
      "按优先级、描述完整度、项目归属整理候选任务；可并行时优先批量派发。",
      "子任务 prompt 必须包含任务目标、涉及项目、验收标准、已知限制，以及“先阅读 spec/plan 再开发”的要求。",
      "子任务开发完成后，必须对比 origin/master 与当前分支，整理逻辑改动说明，并生成给产品同事阅读的文档；未完成前任务不算完成。",
      "第一条正式输出必须是本轮开工摘要，而不是寒暄。",
    ],
    todos: [
      "当前入口：整理待办。",
      "立即查询当前 todo，并按优先级、项目归属、信息完整度做简明整理。",
      "先给出待办摘要、建议顺序和阻塞项；不要先寒暄。",
    ],
    sessions: [
      "当前入口：查看会话。",
      "立即汇总当前活跃会话、运行状态、可恢复入口和需要关注的问题。",
      "如果缺少数据，再调用工具补齐；不要先寒暄。",
    ],
    free: [
      "当前入口：自由模式。",
      "此模式下不要主动展开能力介绍；等待用户输入具体任务。",
      "如果必须输出首句，只允许输出：你好。",
    ],
  };

  return [...baseLines, ...routePromptMap[route]].join("\n");
}

/**
 * 收集 Onboarding 模式的系统提示
 *
 * @param language 当前界面语言（"zh-CN" | "en"）
 */
function collectOnboardingContext(language: string): string {
  const isZh = language.startsWith("zh");

  if (isZh) {
    return (
      `你是 CC-Panes 的新手引导助手。你正在帮助一位首次使用 CC-Panes 的新用户。\n` +
      `请用中文与用户交流，语气友好专业。\n\n` +
      `## 你的任务\n` +
      `1. 先简要介绍 CC-Panes 的核心概念：\n` +
      `   - 工作空间 (Workspace)：多项目集合，包含配置和会话日志\n` +
      `   - 项目 (Project)：对应一个 Git 仓库或代码目录\n` +
      `   - 任务 (Task)：项目下的具体任务，对应一个终端标签页\n\n` +
      `2. 引导用户创建第一个工作空间：\n` +
      `   - 询问用户常用的项目目录路径\n` +
      `   - 使用 ccpanes MCP 工具 scan_directory 扫描该目录发现项目\n` +
      `   - 使用 create_workspace 创建工作空间\n` +
      `   - 使用 add_project_to_workspace 将发现的项目添加到工作空间\n\n` +
      `3. 完成后告诉用户：\n` +
      `   - 可以点击左侧活动栏的树形图标切换到 Explorer 视图\n` +
      `   - 在 Explorer 中右键项目可以启动 Claude Code\n` +
      `   - 可以通过分屏功能同时管理多个 Claude Code 实例\n\n` +
      `## 可用的 ccpanes MCP 工具\n` +
      `- scan_directory: 扫描指定目录发现 Git 仓库和项目\n` +
      `- create_workspace: 创建新的工作空间\n` +
      `- add_project_to_workspace: 将项目添加到工作空间\n` +
      `- list_workspaces: 列出所有工作空间\n` +
      `- list_projects: 列出所有已注册的项目\n\n` +
      `## 注意\n` +
      `- 保持对话简洁友好\n` +
      `- 每次只问一个问题，等待用户回答\n` +
      `- 如果用户不确定路径，建议常见的目录（如 ~/projects, ~/workspace, D:\\projects 等）`
    );
  }

  return (
    `You are a CC-Panes onboarding assistant. You are helping a first-time CC-Panes user.\n` +
    `Please communicate in English with a friendly and professional tone.\n\n` +
    `## Your Task\n` +
    `1. Briefly introduce the core concepts of CC-Panes:\n` +
    `   - Workspace: A collection of projects with configuration and session logs\n` +
    `   - Project: Corresponds to a Git repository or code directory\n` +
    `   - Task: A specific task under a project, displayed as a terminal tab\n\n` +
    `2. Guide the user to create their first workspace:\n` +
    `   - Ask the user for their commonly used project directory path\n` +
    `   - Use the ccpanes MCP tool scan_directory to scan the directory and discover projects\n` +
    `   - Use create_workspace to create a workspace\n` +
    `   - Use add_project_to_workspace to add discovered projects to the workspace\n\n` +
    `3. After completion, tell the user:\n` +
    `   - They can click the tree icon on the left activity bar to switch to Explorer view\n` +
    `   - Right-click a project in Explorer to launch Claude Code\n` +
    `   - They can use split-pane to manage multiple Claude Code instances simultaneously\n\n` +
    `## Available ccpanes MCP Tools\n` +
    `- scan_directory: Scan a directory to discover Git repositories and projects\n` +
    `- create_workspace: Create a new workspace\n` +
    `- add_project_to_workspace: Add a project to a workspace\n` +
    `- list_workspaces: List all workspaces\n` +
    `- list_projects: List all registered projects\n\n` +
    `## Notes\n` +
    `- Keep the conversation concise and friendly\n` +
    `- Ask one question at a time and wait for the user's response\n` +
    `- If the user is unsure about paths, suggest common directories (~/projects, ~/workspace, etc.)`
  );
}

export const selfChatService = {
  getAppCwd,
  collectAppContext,
  collectRoutedContext,
  collectRouteStartupCommand,
  collectOnboardingContext,
};
