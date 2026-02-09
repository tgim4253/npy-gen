#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod errors;
mod models;
mod pipeline;

use crate::models::{GenerateResponse, GeneratorConfig, PreviewResponse};
use tauri::Emitter;

#[tauri::command]
fn generate_preview(
    config: GeneratorConfig,
) -> Result<PreviewResponse, String> {
    pipeline::generate_preview(config)
        .map_err(|error| error.to_client_message())
}

#[tauri::command]
fn generate_and_save(
    window: tauri::Window,
    config: GeneratorConfig,
    count: u32,
    output_dir: String,
    preset_name: Option<String>,
    save_png: bool,
) -> Result<GenerateResponse, String> {
    pipeline::generate_and_save(
        config,
        count,
        output_dir.into(),
        preset_name,
        save_png,
        |current, total| {
            let _ = window.emit(
                "generation-progress",
                serde_json::json!({
                    "current": current,
                    "total": total,
                }),
            );
        },
    )
    .map_err(|error| error.to_client_message())
}

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            generate_preview,
            generate_and_save
        ])
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_store::Builder::default().build())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|_app| Ok(()))
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
