//! Codex CLI 适配器

use crate::{
    resolve_command_for_spawn, CliAdapterContext, CliCommandResult, CliToolAdapter,
    CliToolCapabilities, CliToolInfo,
};
use anyhow::{anyhow, Result};
use std::collections::HashMap;
use std::fs::{self, OpenOptions};
use std::path::PathBuf;
use std::thread;
use std::time::{Duration, Instant};
use tracing::{info, warn};

pub struct CodexAdapter {
    info: CliToolInfo,
    caps: CliToolCapabilities,
}

impl CodexAdapter {
    pub fn new() -> Self {
        Self {
            info: CliToolInfo {
                id: "codex".into(),
                display_name: "Codex CLI".into(),
                executable: "codex".into(),
                version_args: vec!["--version".into()],
                installed: false,
                version: None,
                path: None,
            },
            caps: CliToolCapabilities {
                supports_provider: true,
                supports_resume: true,
                supports_mcp: true,
                supports_system_prompt: true,
                supports_workspace: true,
                compatible_provider_types: vec!["openai".into(), "custom".into()],
            },
        }
    }

    fn codex_mcp_lock_path(&self, ctx: &CliAdapterContext) -> PathBuf {
        ctx.data_dir.join("locks").join("codex-mcp-add.lock")
    }

    fn with_mcp_registration_lock<F>(&self, ctx: &CliAdapterContext, f: F)
    where
        F: FnOnce(),
    {
        let lock_path = self.codex_mcp_lock_path(ctx);
        if let Some(parent) = lock_path.parent() {
            if let Err(e) = fs::create_dir_all(parent) {
                warn!(
                    session_id = %ctx.session_id,
                    path = %parent.display(),
                    err = %e,
                    "[codex] Failed to create MCP lock directory, continuing without lock"
                );
                f();
                return;
            }
        }

        let deadline = Instant::now() + Duration::from_secs(5);
        loop {
            match OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&lock_path)
            {
                Ok(lock_file) => {
                    f();
                    drop(lock_file);
                    if let Err(e) = fs::remove_file(&lock_path) {
                        warn!(
                            session_id = %ctx.session_id,
                            path = %lock_path.display(),
                            err = %e,
                            "[codex] Failed to remove MCP lock file"
                        );
                    }
                    return;
                }
                Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
                    if Instant::now() >= deadline {
                        warn!(
                            session_id = %ctx.session_id,
                            path = %lock_path.display(),
                            "[codex] Timed out waiting for MCP registration lock, skipping lock protection"
                        );
                        f();
                        return;
                    }
                    thread::sleep(Duration::from_millis(120));
                }
                Err(e) => {
                    warn!(
                        session_id = %ctx.session_id,
                        path = %lock_path.display(),
                        err = %e,
                        "[codex] Failed to acquire MCP registration lock, continuing without lock"
                    );
                    f();
                    return;
                }
            }
        }
    }

    /// 注册 CC-Panes MCP 服务器到 Codex 全局配置（幂等：已存在则覆盖）
    fn register_codex_mcp(&self, ctx: &CliAdapterContext, codex_cmd: &str) {
        let port = match ctx.orchestrator_port {
            Some(p) => p,
            None => {
                warn!(
                    session_id = %ctx.session_id,
                    "[codex] No orchestrator info, skipping MCP"
                );
                return;
            }
        };
        let token = match ctx.orchestrator_token.as_ref() {
            Some(t) => t,
            None => {
                warn!(
                    session_id = %ctx.session_id,
                    "[codex] No orchestrator token, skipping MCP"
                );
                return;
            }
        };

        // 健康检查
        let check_addr = format!("127.0.0.1:{}", port);
        if let Ok(addr) = check_addr.parse() {
            if std::net::TcpStream::connect_timeout(&addr, std::time::Duration::from_millis(200))
                .is_err()
            {
                warn!(
                    session_id = %ctx.session_id,
                    "[codex] Orchestrator not reachable at {}, skipping MCP",
                    check_addr
                );
                return;
            }
        } else {
            warn!(
                session_id = %ctx.session_id,
                "[codex] Invalid address: {}, skipping MCP",
                check_addr
            );
            return;
        }

        // 注册（已存在则覆盖，天然幂等）
        let url = format!("http://127.0.0.1:{}/mcp?token={}", port, token);
        let codex_path = std::path::Path::new(codex_cmd);
        let (program, mut spawn_args) = resolve_command_for_spawn(codex_path);
        spawn_args.extend([
            "mcp".to_string(),
            "add".to_string(),
            "ccpanes".to_string(),
            "--url".to_string(),
            url.clone(),
            "--bearer-token-env-var".to_string(),
            "CC_PANES_API_TOKEN".to_string(),
        ]);

        self.with_mcp_registration_lock(ctx, || {
            match crate::no_window_command(&program).args(&spawn_args).output() {
                Ok(output) if output.status.success() => {
                    info!(
                        session_id = %ctx.session_id,
                        "[codex] Registered ccpanes MCP: port={}",
                        port
                    );
                }
                Ok(output) => {
                    let stderr = String::from_utf8_lossy(&output.stderr);
                    warn!(
                        session_id = %ctx.session_id,
                        "[codex] codex mcp add failed: {}",
                        stderr
                    );
                }
                Err(e) => {
                    warn!(
                        session_id = %ctx.session_id,
                        "[codex] Failed to run codex mcp add: {}",
                        e
                    );
                }
            }
        });
    }
}

impl Default for CodexAdapter {
    fn default() -> Self {
        Self::new()
    }
}

impl CliToolAdapter for CodexAdapter {
    fn info(&self) -> &CliToolInfo {
        &self.info
    }

    fn capabilities(&self) -> &CliToolCapabilities {
        &self.caps
    }

    fn build_command(&self, ctx: &CliAdapterContext) -> Result<CliCommandResult> {
        let path = which::which("codex").map_err(|_| anyhow!("codex CLI not found in PATH"))?;
        let codex_cmd = path.to_string_lossy().into_owned();

        // MCP 注入（失败不阻塞启动）
        if ctx.skip_mcp {
            info!(
                session_id = %ctx.session_id,
                "codex: skip_mcp=true, skipping Codex MCP registration"
            );
        } else {
            self.register_codex_mcp(ctx, &codex_cmd);
        }

        let (command, mut args) = resolve_command_for_spawn(&path);

        // 默认使用 full-auto 模式
        args.push("--full-auto".to_string());

        // Resume: codex resume <id>
        if let Some(ref rid) = ctx.resume_id {
            args.push("resume".to_string());
            args.push(rid.clone());
        }

        // [PROMPT] 位置参数（必须在所有 --option 之后）
        if let Some(ref prompt) = ctx.initial_prompt {
            args.push(prompt.clone());
        }

        Ok(CliCommandResult {
            command,
            args,
            env_remove: vec![],
            env_inject: HashMap::new(),
        })
    }
}
