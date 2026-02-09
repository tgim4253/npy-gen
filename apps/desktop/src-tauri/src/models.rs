use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum ShapeType {
    Circle,
    Ellipse,
    Line,
    Bow,
    Composite,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum PositionMode {
    CenterFixed,
    RandomInRange,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum DirectionMode {
    Random,
    Horizontal,
    Vertical,
    Diagonal,
}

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
pub struct RangeF32 {
    pub min: f32,
    pub max: f32,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RangeI32 {
    pub min: i32,
    pub max: i32,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RangeU32 {
    pub min: u32,
    pub max: u32,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageSize {
    pub width: u32,
    pub height: u32,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CircleRange {
    pub radius: RangeF32,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EllipseRange {
    pub rx: RangeF32,
    pub ry: RangeF32,
    pub rotation_deg: RangeF32,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LineRange {
    pub length: RangeF32,
    pub thickness: RangeF32,
    pub angle_deg: RangeF32,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BowRange {
    pub radius: RangeF32,
    pub arc_deg: RangeF32,
    pub thickness: RangeF32,
    pub rotation_deg: RangeF32,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShapeRanges {
    pub circle: CircleRange,
    pub ellipse: EllipseRange,
    pub line: LineRange,
    pub bow: BowRange,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PositionRange {
    pub x: RangeF32,
    pub y: RangeF32,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ValueRanges {
    pub shape: RangeI32,
    pub background: RangeI32,
    pub vail: RangeI32,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompositeValueRanges {
    pub primary: RangeI32,
    pub bow: RangeI32,
    pub line: RangeI32,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompositeCountRanges {
    pub primary: RangeU32,
    pub bow: RangeU32,
    pub line: RangeU32,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BoundaryConfig {
    pub function: BoundaryFunction,
    pub steepness: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GeneratorConfig {
    pub image_size: ImageSize,
    pub shape_type: ShapeType,
    #[serde(default)]
    pub composite_mode: bool,
    #[serde(default)]
    pub composite_value_ranges: Option<CompositeValueRanges>,
    #[serde(default)]
    pub composite_count_ranges: Option<CompositeCountRanges>,
    pub shape_ranges: ShapeRanges,
    pub position_mode: PositionMode,
    pub position_range: PositionRange,
    pub value_ranges: ValueRanges,
    pub boundary: BoundaryConfig,
    pub count_range: RangeU32,
    pub spacing_range: RangeF32,
    pub direction_mode: DirectionMode,
    pub seed: Option<u64>,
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
    Line { length: f32, thickness: f32, angle_deg: f32 },
    #[serde(rename_all = "camelCase")]
    Bow { radius: f32, arc_deg: f32, thickness: f32, rotation_deg: f32 },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShapeInstance {
    pub center: Point,
    pub params: ShapeParams,
    pub value: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SampleMeta {
    pub seed: u64,
    pub shape_type: ShapeType,
    pub instances: Vec<ShapeInstance>,
    pub background_value: i32,
    pub vail_value: i32,
    pub boundary: BoundaryConfig,
    pub spacing: Vec<f32>,
    pub direction_deg: f32,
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
    pub shape_type: ShapeType,
    pub preset_name: Option<String>,
    pub seed: u64,
    pub index: u32,
    pub meta: SampleMeta,
}
