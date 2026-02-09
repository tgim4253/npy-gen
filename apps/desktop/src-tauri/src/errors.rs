use std::{io, path::PathBuf};

use thiserror::Error;

#[derive(Debug, Error)]
pub enum NpyPipelineError {
    #[error("invalid dimensions: width={width} height={height}")]
    InvalidDimensions { width: u32, height: u32 },
    #[error("invalid range for {field}: min={min} max={max}")]
    InvalidRange { field: &'static str, min: f32, max: f32 },
    #[error("invalid count range: min={min} max={max}")]
    InvalidCountRange { min: u32, max: u32 },
    #[error("invalid value: {value}. expected finite value")]
    InvalidValue { value: f32 },
    #[error("invalid path: {path}")]
    InvalidPath { path: String },
    #[error("failed to create output directory: {path}")]
    CreateDir { path: PathBuf, source: io::Error },
    #[error("failed to create file: {path}")]
    CreateFile { path: PathBuf, source: io::Error },
    #[error("failed to write npy file: {path}")]
    WriteNpy { path: PathBuf, source: ndarray_npy::WriteNpyError },
    #[error("failed to write image: {path}")]
    WriteImage { path: PathBuf, source: image::ImageError },
    #[error("failed to serialize manifest")]
    ManifestSerialize { source: serde_json::Error },
}

impl NpyPipelineError {
    pub fn code(&self) -> &'static str {
        match self {
            Self::InvalidDimensions { .. } => "invalid_dimensions",
            Self::InvalidRange { .. } => "invalid_range",
            Self::InvalidCountRange { .. } => "invalid_count_range",
            Self::InvalidValue { .. } => "invalid_value",
            Self::InvalidPath { .. } => "invalid_path",
            Self::CreateDir { .. } => "create_dir_failed",
            Self::CreateFile { .. } => "create_file_failed",
            Self::WriteNpy { .. } => "npy_write_failed",
            Self::WriteImage { .. } => "image_write_failed",
            Self::ManifestSerialize { .. } => "manifest_serialize_failed",
        }
    }

    pub fn to_client_message(&self) -> String {
        format!("[{}] {}", self.code(), self)
    }
}
