use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum BoundaryFunction {
    TanhSigmoid,
    HardStep,
    Smoothstep,
    Logistic,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BoundaryConfig {
    pub function: BoundaryFunction,
    pub steepness: f32,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageSize {
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Point {
    pub x: f32,
    pub y: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "kebab-case")]
pub enum ShapeParams {
    #[serde(rename_all = "camelCase")]
    Circle { radius: f32 },
    #[serde(rename_all = "camelCase")]
    Ellipse { rx: f32, ry: f32, rotation_deg: f32 },
    #[serde(rename_all = "camelCase")]
    Line { thickness: f32, angle_deg: f32 },
    #[serde(rename_all = "camelCase")]
    Bow { radius: f32, arc_deg: f32, thickness: f32, rotation_deg: f32 },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShapeInstance {
    pub center: Point,
    pub params: ShapeParams,
    pub value: i32,
    pub background_value: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GeneratorConfig {
    pub image_size: ImageSize,
    pub vail_value: i32,
    pub boundary: BoundaryConfig,
    pub shapes: Vec<ShapeInstance>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SampleMeta {
    pub shapes: Vec<ShapeInstance>,
    pub vail_value: i32,
    pub boundary: BoundaryConfig,
    pub image_size: ImageSize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PreviewResponse {
    pub png_base64: String,
    pub raw_values_base64: String,
    pub sample_meta: SampleMeta,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GenerateResponse {
    pub run_dir: String,
    pub count_saved: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ManifestRecord {
    pub file: String,
    pub preset_name: Option<String>,
    pub index: u32,
    pub meta: SampleMeta,
}
