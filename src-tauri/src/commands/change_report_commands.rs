use crate::services::ChangeReportService;
use crate::utils::{validate_path, AppResult};
use cc_panes_core::services::change_report_service::ChangeReport;
use std::sync::Arc;
use tauri::State;
use tracing::debug;

#[tauri::command]
pub fn generate_change_report(
    project_path: String,
    run_tests: Option<bool>,
    service: State<'_, Arc<ChangeReportService>>,
) -> AppResult<ChangeReport> {
    debug!(project_path = %project_path, run_tests = ?run_tests, "cmd::generate_change_report");
    validate_path(&project_path)?;
    service.generate_report(&project_path, run_tests.unwrap_or(false))
}
