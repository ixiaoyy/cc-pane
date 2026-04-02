use crate::services::{PlanService, SpecService};
use crate::utils::{output_with_timeout, AppResult, GIT_LOCAL_TIMEOUT, GIT_NETWORK_TIMEOUT};
use serde::Serialize;
use std::path::Path;
use std::process::Command;
use std::sync::Arc;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChangeReport {
    pub project_path: String,
    pub base_ref: String,
    pub branch: String,
    pub changed_files: Vec<ChangedFile>,
    pub diff_stat: String,
    pub summary: Vec<String>,
    pub product_summary_markdown: String,
    pub test_report_markdown: String,
    pub suggested_test_commands: Vec<String>,
    pub executed_test_results: Vec<TestExecutionResult>,
    pub has_active_spec: bool,
    pub active_spec_title: Option<String>,
    pub latest_plan_title: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChangedFile {
    pub status: String,
    pub path: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TestExecutionResult {
    pub command: String,
    pub success: bool,
    pub exit_code: Option<i32>,
    pub stdout: String,
    pub stderr: String,
}

pub struct ChangeReportService {
    spec_service: Arc<SpecService>,
    plan_service: Arc<PlanService>,
}

impl ChangeReportService {
    pub fn new(spec_service: Arc<SpecService>, plan_service: Arc<PlanService>) -> Self {
        Self {
            spec_service,
            plan_service,
        }
    }

    pub fn generate_report(&self, project_path: &str, run_tests: bool) -> AppResult<ChangeReport> {
        let project = Path::new(project_path);
        let branch = self.read_git_stdout(project, &["rev-parse", "--abbrev-ref", "HEAD"]);
        let base_ref = self.resolve_base_ref(project);
        let diff_stat = self.read_git_stdout(project, &["diff", "--stat", &base_ref]);
        let name_status = self.read_git_stdout(project, &["diff", "--name-status", &base_ref]);
        let changed_files = Self::parse_name_status(&name_status);
        let summary = self.build_summary(&changed_files, &diff_stat);
        let suggested_test_commands = self.suggest_test_commands(project);
        let executed_test_results = if run_tests {
            self.execute_test_commands(project, &suggested_test_commands)
        } else {
            Vec::new()
        };

        let active_spec = self.spec_service.get_active_spec_summary(project_path).ok().flatten();
        let latest_plan = self
            .plan_service
            .list_plans(project_path)
            .ok()
            .and_then(|mut plans| {
                plans.sort_by(|a, b| b.archived_at.cmp(&a.archived_at));
                plans.into_iter().next()
            });

        let report = ChangeReport {
            project_path: project_path.to_string(),
            base_ref: base_ref.clone(),
            branch,
            changed_files: changed_files.clone(),
            diff_stat: diff_stat.clone(),
            summary: summary.clone(),
            product_summary_markdown: Self::render_product_summary(
                project_path,
                &base_ref,
                active_spec.as_ref().map(|s| s.title.as_str()),
                latest_plan.as_ref().map(|p| p.original_name.as_str()),
                &summary,
                &changed_files,
                &diff_stat,
            ),
            test_report_markdown: Self::render_test_report(
                project_path,
                &base_ref,
                &suggested_test_commands,
                &executed_test_results,
            ),
            suggested_test_commands,
            executed_test_results,
            has_active_spec: active_spec.is_some(),
            active_spec_title: active_spec.map(|s| s.title),
            latest_plan_title: latest_plan.map(|p| p.original_name),
        };

        Ok(report)
    }

    fn resolve_base_ref(&self, project: &Path) -> String {
        let candidates = ["origin/master...HEAD", "origin/main...HEAD", "master...HEAD", "main...HEAD", "HEAD"];
        for candidate in candidates {
            let output = output_with_timeout(
                Command::new("git")
                    .args(["diff", "--stat", candidate])
                    .current_dir(project),
                GIT_LOCAL_TIMEOUT,
            );
            if let Ok(output) = output {
                if output.status.success() {
                    return candidate.to_string();
                }
            }
        }
        "HEAD".to_string()
    }

    fn read_git_stdout(&self, project: &Path, args: &[&str]) -> String {
        match output_with_timeout(Command::new("git").args(args).current_dir(project), GIT_LOCAL_TIMEOUT) {
            Ok(output) if output.status.success() => String::from_utf8_lossy(&output.stdout).trim().to_string(),
            Ok(output) => {
                let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
                if stderr.is_empty() {
                    String::new()
                } else {
                    stderr
                }
            }
            Err(_) => String::new(),
        }
    }

    fn parse_name_status(input: &str) -> Vec<ChangedFile> {
        input
            .lines()
            .filter_map(|line| {
                let mut parts = line.split_whitespace();
                let status = parts.next()?.to_string();
                let path = parts.next()?.to_string();
                Some(ChangedFile { status, path })
            })
            .collect()
    }

    fn build_summary(&self, changed_files: &[ChangedFile], diff_stat: &str) -> Vec<String> {
        let mut bullets = Vec::new();
        if changed_files.is_empty() {
            bullets.push("No changed files were detected from the current diff base.".to_string());
        } else {
            bullets.push(format!("Changed files: {}", changed_files.len()));
        }

        let added = changed_files.iter().filter(|f| f.status.starts_with('A')).count();
        let modified = changed_files.iter().filter(|f| f.status.starts_with('M')).count();
        let deleted = changed_files.iter().filter(|f| f.status.starts_with('D')).count();
        let renamed = changed_files.iter().filter(|f| f.status.starts_with('R')).count();

        if added > 0 {
            bullets.push(format!("Added files: {}", added));
        }
        if modified > 0 {
            bullets.push(format!("Modified files: {}", modified));
        }
        if deleted > 0 {
            bullets.push(format!("Deleted files: {}", deleted));
        }
        if renamed > 0 {
            bullets.push(format!("Renamed files: {}", renamed));
        }
        if !diff_stat.is_empty() {
            bullets.push("Diff stat collected for product/test reporting.".to_string());
        }

        bullets
    }

    fn suggest_test_commands(&self, project: &Path) -> Vec<String> {
        let mut commands = Vec::new();
        if project.join("package.json").exists() {
            commands.push("npm test -- --runInBand".to_string());
        }
        if project.join("Cargo.toml").exists() {
            commands.push("cargo test".to_string());
        }
        if project.join("phpunit.xml").exists() || project.join("phpunit.xml.dist").exists() {
            commands.push("vendor\\bin\\phpunit".to_string());
        }
        if project.join("artisan").exists() && project.join("composer.json").exists() {
            commands.push("php artisan test".to_string());
        }
        commands
    }

    fn execute_test_commands(&self, project: &Path, commands: &[String]) -> Vec<TestExecutionResult> {
        commands
            .iter()
            .map(|command| self.execute_single_test_command(project, command))
            .collect()
    }

    fn execute_single_test_command(&self, project: &Path, command: &str) -> TestExecutionResult {
        let output = output_with_timeout(
            Command::new("cmd").args(["/C", command]).current_dir(project),
            GIT_NETWORK_TIMEOUT,
        );

        match output {
            Ok(output) => TestExecutionResult {
                command: command.to_string(),
                success: output.status.success(),
                exit_code: output.status.code(),
                stdout: String::from_utf8_lossy(&output.stdout).trim().to_string(),
                stderr: String::from_utf8_lossy(&output.stderr).trim().to_string(),
            },
            Err(err) => TestExecutionResult {
                command: command.to_string(),
                success: false,
                exit_code: None,
                stdout: String::new(),
                stderr: err.to_string(),
            },
        }
    }

    fn render_product_summary(
        project_path: &str,
        base_ref: &str,
        active_spec_title: Option<&str>,
        latest_plan_title: Option<&str>,
        summary: &[String],
        changed_files: &[ChangedFile],
        diff_stat: &str,
    ) -> String {
        let mut md = String::new();
        md.push_str("# Product Summary\n\n");
        md.push_str(&format!("- Project: `{}`\n", project_path));
        md.push_str(&format!("- Diff Base: `{}`\n", base_ref));
        if let Some(spec) = active_spec_title {
            md.push_str(&format!("- Active Spec: `{}`\n", spec));
        }
        if let Some(plan) = latest_plan_title {
            md.push_str(&format!("- Latest Plan: `{}`\n", plan));
        }
        md.push_str("\n## High-level Changes\n\n");
        for item in summary {
            md.push_str(&format!("- {}\n", item));
        }
        md.push_str("\n## Changed Files\n\n");
        if changed_files.is_empty() {
            md.push_str("- No changed files detected.\n");
        } else {
            for file in changed_files {
                md.push_str(&format!("- [{}] {}\n", file.status, file.path));
            }
        }
        if !diff_stat.is_empty() {
            md.push_str("\n## Diff Stat\n\n```text\n");
            md.push_str(diff_stat);
            md.push_str("\n```\n");
        }
        md
    }

    fn render_test_report(
        project_path: &str,
        base_ref: &str,
        suggested_test_commands: &[String],
        executed_test_results: &[TestExecutionResult],
    ) -> String {
        let mut md = String::new();
        md.push_str("# Test Report\n\n");
        md.push_str(&format!("- Project: `{}`\n", project_path));
        md.push_str(&format!("- Diff Base: `{}`\n", base_ref));
        md.push_str("\n## Suggested Commands\n\n");
        if suggested_test_commands.is_empty() {
            md.push_str("- No test command could be inferred automatically.\n");
        } else {
            for command in suggested_test_commands {
                md.push_str(&format!("- `{}`\n", command));
            }
        }

        md.push_str("\n## Execution Results\n\n");
        if executed_test_results.is_empty() {
            md.push_str("- Tests were not executed in this run.\n");
        } else {
            for result in executed_test_results {
                let status = if result.success { "PASS" } else { "FAIL" };
                md.push_str(&format!("### {} - `{}`\n\n", status, result.command));
                md.push_str(&format!("- Exit Code: `{:?}`\n\n", result.exit_code));
                if !result.stdout.is_empty() {
                    md.push_str("```text\n");
                    md.push_str(&result.stdout);
                    md.push_str("\n```\n\n");
                }
                if !result.stderr.is_empty() {
                    md.push_str("```text\n");
                    md.push_str(&result.stderr);
                    md.push_str("\n```\n\n");
                }
            }
        }
        md
    }
}
