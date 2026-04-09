use std::path::{Path, PathBuf};

fn main() {
    // 确保 claude-bundle 目录结构存在（dev 模式下创建占位文件）
    // Release 构建时 copy-hook.cjs 会用真实内容覆盖
    ensure_bundled_claude_config();

    tauri_build::build();
}

/// 确保 bundle.resources 中引用的 resources/claude-bundle/ 目录存在
/// 否则 Tauri 构建脚本会因 glob 匹配不到文件而报错
fn ensure_bundled_claude_config() {
    let dirs = [
        "resources/claude-bundle/.claude/commands/ccbook",
        "resources/claude-bundle/.claude/agents",
        "resources/claude-bundle/default-skills",
    ];
    for dir in &dirs {
        let path = Path::new(dir);
        if !path.exists() {
            std::fs::create_dir_all(path).ok();
            // 创建占位文件确保 glob 能匹配
            let placeholder = path.join(".placeholder");
            if !placeholder.exists() {
                std::fs::write(&placeholder, "# placeholder for dev build").ok();
            }
        }
    }
    let claude_md = Path::new("resources/claude-bundle/CLAUDE.md");
    if !claude_md.exists() {
        std::fs::write(claude_md, "# placeholder for dev build").ok();
    }

    ensure_default_skills_templates();
}

fn ensure_default_skills_templates() {
    let templates_dir = Path::new("bundled-claude-config/default-skills");
    let command_dir = Path::new("..").join(".claude").join("commands").join("ccbook");

    let command_mappings = [
        ("launch-task.md", "launch-task.md"),
        ("parallel-run.md", "parallel.md"),
        ("workspace.md", "workspace.md"),
        ("spec.md", "spec.md"),
        ("morning-dispatch.md", "morning-dispatch.md"),
    ];

    for (target_file, source_file) in command_mappings {
        let dest = templates_dir.join(target_file);
        if dest.exists() {
            continue;
        }
        let src = command_dir.join(source_file);
        if let Ok(content) = std::fs::read_to_string(&src) {
            std::fs::write(&dest, content).ok();
        }
    }

    write_if_missing(
        &templates_dir.join("fork-session.md"),
        r#"# Fork Session

使用 `${mcp_server_name}` MCP 服务器复制或延续当前任务上下文时，优先执行以下流程：

1. 明确当前任务目标、已有结论、未完成项。
2. 生成给新会话的精简上下文，包含文件、风险点、验证方式。
3. 如需并行处理，将拆分后的子任务写成明确、可执行的 prompt。
4. 启动后立即记录新的 task/session 标识，便于追踪。

## 推荐 MCP 顺序

1. `list_projects`
2. `launch_task`
3. `get_task_status`
4. `list_skills`

## 交接要求

- 保留原任务的背景、限制与验收标准
- 明确说明哪些文件已经修改、哪些仍待处理
- 避免让新会话重复调研已确认的结论
"#,
    );

    write_if_missing(
        &templates_dir.join("browse-sessions.md"),
        r#"# Browse Sessions

当需要查看 `${app_name}` 中现有任务或会话状态时，优先使用 `${mcp_server_name}` 提供的查询能力。

## 推荐流程

1. 使用 `list_projects` 确认目标项目
2. 对目标任务使用 `get_task_status` 轮询状态
3. 如需技能辅助，调用 `list_skills`
4. 汇总活跃任务、失败任务、待跟进任务

## 输出要求

- 按项目分组列出会话/任务状态
- 标明运行中、已完成、失败三类状态
- 对失败项附上下一步建议或补救动作
"#,
    );

    write_if_missing(
        &templates_dir.join("dispatch-todos.md"),
        r#"# Dispatch Todos

当需要把复杂需求拆分并分派为可追踪任务时，优先使用 `${mcp_server_name}` 的 Todo 工具链。

## 推荐 MCP 顺序

1. `query_todos`：查看现有任务，避免重复创建
2. `create_todo`：为每个子任务创建独立待办
3. `update_todo`：在执行过程中维护状态、优先级与说明
4. `launch_task`：需要交给独立会话处理时启动新任务

## 拆分原则

- 每个 Todo 只描述一个可验证结果
- 标明优先级、作用范围和关联项目
- 对并行任务写清楚依赖关系
- 定期回写状态，保持任务面板与真实进度一致
"#,
    );

    write_if_missing(
        &templates_dir.join("morning-dispatch.md"),
        r#"# Morning Dispatch

当用户说“上班了”“开始干活”“进入工作模式”等类似口令时，优先进入晨间自动分发流程。

仅在这种“自动开工 / 执行待办”场景下，才强制执行下面的完整流程；普通问答、普通启动会话、临时讨论不需要完全遵守。

## 目标

自动从 `${mcp_server_name}` 的 Todo 中找出适合今天立即推进的任务；如果是已经盘点并分发过的同批任务，优先恢复历史会话与既有 pane，只对增量变化部分补做判断，再批量下发多个并行会话。

## 推荐 MCP 顺序

1. 先 `query_todos`：同时查询 `status=in_progress` 与 `status=todo`，优先识别已分发但未完成的任务
2. `list_launch_history` / `list_claude_sessions`：按项目匹配最近会话，判断哪些任务可以直接 `resumeId` 恢复
3. `list_sessions`：校验当前 session 是否仍存活；不存在的 session 视为失效，不要继续轮询 `get_session_status`
4. 对历史命中的任务优先复用已有 pane / resume 历史会话，只对新增、失败、描述变化、scope 变化的任务做增量分析
5. 再按项目检查 active spec；若无 active spec，再查看已归档 plans
6. 按优先级、项目归属、描述完整度筛选 1~5 个可并行任务
7. `list_skills`：如任务归属明确，查看对应项目的技能模板
8. `launch_tasks`：批量启动多个并行任务；若只剩一个任务则使用 `launch_task`
9. `get_task_status`：仅在确认 session 有效后再回查派发结果

## 派发规则

- 仅在“上班了 / 开始干活 / 进入工作模式”时强制要求：先看需求分析文档、再看开发计划
- 对已经盘点并派发过的同批任务，默认走“历史优先、增量盘点”策略，而不是从零重做全量分析
- 优先使用 active spec 作为需求/计划来源；若没有 active spec，再回退到 plans 归档
- 如果某个 Todo 对应项目缺少需求分析或开发计划，先标记信息不足，提醒补齐；除非用户明确允许，否则不要直接开工
- 优先派发 high，再考虑 medium，low 只在没有更重要事项时使用
- 同一项目的多个 Todo 若强依赖彼此，不要盲目并行
- 对历史 session，必须先用 `list_sessions` 校验是否仍然存在；若不存在，改用 `list_launch_history` 或 `list_claude_sessions` 恢复，或直接新建会话
- 不要对已确认失效的 session 反复调用 `get_session_status`，避免无效轮询
- 子任务 prompt 必须包含：任务目标、涉及文件/模块、验收标准、已知约束，以及“先阅读 spec/plan 再开发”的要求
- 每个子会话在开发完成后，必须对比 `origin/master` 与当前分支，总结所有逻辑改动，并生成一份面向产品同事的说明文档；未完成该文档前，任务不算完成
- 如果 Todo 描述过短，先做简短整理总结，再生成 prompt
- 如果没有合适的 Todo，不要空启动会话，要明确说明原因

## 输出要求

- 先给出本轮开工摘要
- 说明派发了哪些 Todo、对应哪些项目/会话，以及各自是否已有 spec/plan
- 标出未派发的 Todo 及原因（如依赖阻塞、信息不足、优先级过低）
"#,
    );
}

fn write_if_missing(path: &PathBuf, content: &str) {
    if !path.exists() {
        std::fs::write(path, content).ok();
    }
}
