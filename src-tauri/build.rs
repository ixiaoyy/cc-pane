use std::path::{Path, PathBuf};

fn main() {
    // 确保 bundled-claude-config 目录结构存在（dev 模式下创建占位文件）
    // Release 构建时 copy-hook.cjs 会用真实内容覆盖
    ensure_bundled_claude_config();

    tauri_build::build();
}

/// 确保 bundle.resources 中引用的 bundled-claude-config/ 目录存在
/// 否则 Tauri 构建脚本会因 glob 匹配不到文件而报错
fn ensure_bundled_claude_config() {
    let dirs = [
        "bundled-claude-config/.claude/commands/ccbook",
        "bundled-claude-config/.claude/agents",
        "bundled-claude-config/default-skills",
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
    let claude_md = Path::new("bundled-claude-config/CLAUDE.md");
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
}

fn write_if_missing(path: &PathBuf, content: &str) {
    if !path.exists() {
        std::fs::write(path, content).ok();
    }
}
