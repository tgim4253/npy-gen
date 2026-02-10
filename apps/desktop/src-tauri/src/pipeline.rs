use std::{
    fs::{self, OpenOptions},
    io::{Cursor, Write},
    path::{Path, PathBuf},
};

use base64::{engine::general_purpose, Engine as _};
use chrono::Local;
use image::{DynamicImage, ImageBuffer, ImageFormat, Luma};
use ndarray::Array2;
use ndarray_npy::write_npy;

use crate::{
    errors::NpyPipelineError,
    models::{
        BoundaryConfig, BoundaryFunction, GeneratorConfig, ImageSize,
        ManifestRecord, Point, SampleMeta, ShapeInstance, ShapeParams,
    },
};

pub struct SampleOutput {
    pub array: Array2<i32>,
    pub meta: SampleMeta,
}

pub fn generate_preview(
    config: GeneratorConfig,
) -> Result<crate::models::PreviewResponse, NpyPipelineError> {
    validate_config(&config)?;
    let sample = generate_sample(&config)?;
    let (min_val, max_val) = preview_min_max(&sample.meta);
    let png_base64 = encode_preview_base64(&sample.array, min_val, max_val)?;
    let raw_values_base64 = encode_raw_values_base64(&sample.array);

    Ok(crate::models::PreviewResponse {
        png_base64,
        raw_values_base64,
        sample_meta: sample.meta,
    })
}

pub fn generate_and_save(
    config: GeneratorConfig,
    count: u32,
    output_dir: PathBuf,
    preset_name: Option<String>,
    save_png: bool,
    mut progress: impl FnMut(u32, u32),
) -> Result<crate::models::GenerateResponse, NpyPipelineError> {
    validate_config(&config)?;
    if count == 0 {
        return Err(NpyPipelineError::InvalidCountRange { min: 0, max: 0 });
    }

    ensure_dir(&output_dir)?;
    let run_dir = create_run_dir(&output_dir)?;
    let samples_dir = run_dir.join("samples");
    ensure_dir(&samples_dir)?;

    let manifest_path = run_dir.join("manifest.jsonl");
    let mut manifest = OpenOptions::new()
        .create(true)
        .append(true)
        .open(&manifest_path)
        .map_err(|source| NpyPipelineError::CreateFile {
            path: manifest_path.clone(),
            source,
        })?;

    let preset_safe = preset_name.as_ref().map(|name| sanitize_name(name));

    for index in 0..count {
        let sample = generate_sample(&config)?;
        let file_name = format_file_name(preset_safe.as_deref(), index + 1);
        let file_path = samples_dir.join(format!("{file_name}.npy"));

        write_npy(&file_path, &sample.array).map_err(|source| {
            NpyPipelineError::WriteNpy { path: file_path.clone(), source }
        })?;

        if save_png {
            let (min_val, max_val) = preview_min_max(&sample.meta);
            let png_path = samples_dir.join(format!("{file_name}.png"));
            write_preview_png(&sample.array, &png_path, min_val, max_val)?;
        }

        let record = ManifestRecord {
            file: file_path
                .strip_prefix(&run_dir)
                .unwrap_or(&file_path)
                .to_string_lossy()
                .to_string(),
            preset_name: preset_name.clone(),
            index: index + 1,
            meta: sample.meta,
        };

        let line = serde_json::to_string(&record)
            .map_err(|source| NpyPipelineError::ManifestSerialize { source })?;
        writeln!(manifest, "{line}").map_err(|source| {
            NpyPipelineError::CreateFile { path: manifest_path.clone(), source }
        })?;

        progress(index + 1, count);
    }

    Ok(crate::models::GenerateResponse {
        run_dir: run_dir.to_string_lossy().to_string(),
        count_saved: count,
    })
}

fn validate_config(config: &GeneratorConfig) -> Result<(), NpyPipelineError> {
    if config.image_size.width == 0 || config.image_size.height == 0 {
        return Err(NpyPipelineError::InvalidDimensions {
            width: config.image_size.width,
            height: config.image_size.height,
        });
    }

    if !config.boundary.steepness.is_finite() || config.boundary.steepness <= 0.0
    {
        return Err(NpyPipelineError::InvalidValue {
            value: config.boundary.steepness,
        });
    }

    for shape in &config.shapes {
        validate_shape(shape)?;
    }

    Ok(())
}

fn validate_shape(shape: &ShapeInstance) -> Result<(), NpyPipelineError> {
    if !shape.center.x.is_finite() || !shape.center.y.is_finite() {
        return Err(NpyPipelineError::InvalidValue { value: shape.center.x });
    }
    match shape.params {
        ShapeParams::Circle { radius } => validate_positive(radius),
        ShapeParams::Ellipse { rx, ry, rotation_deg } => {
            validate_positive(rx)?;
            validate_positive(ry)?;
            validate_finite(rotation_deg)?;
            Ok(())
        }
        ShapeParams::Line { thickness, angle_deg } => {
            validate_positive(thickness)?;
            validate_finite(angle_deg)?;
            Ok(())
        }
        ShapeParams::Bow { radius, arc_deg, thickness, rotation_deg } => {
            validate_positive(radius)?;
            validate_positive(arc_deg)?;
            validate_positive(thickness)?;
            validate_finite(rotation_deg)?;
            Ok(())
        }
    }
}

fn validate_positive(value: f32) -> Result<(), NpyPipelineError> {
    if !value.is_finite() || value <= 0.0 {
        return Err(NpyPipelineError::InvalidValue { value });
    }
    Ok(())
}

fn validate_finite(value: f32) -> Result<(), NpyPipelineError> {
    if !value.is_finite() {
        return Err(NpyPipelineError::InvalidValue { value });
    }
    Ok(())
}

fn generate_sample(
    config: &GeneratorConfig,
) -> Result<SampleOutput, NpyPipelineError> {
    let height = config.image_size.height as usize;
    let width = config.image_size.width as usize;
    let mut canvas =
        Array2::<f32>::from_elem((height, width), config.vail_value as f32);

    for shape in &config.shapes {
        apply_instance_over(&mut canvas, shape, config.image_size, config.boundary);
    }

    let mut array = Array2::<i32>::zeros((height, width));
    for y in 0..height {
        for x in 0..width {
            array[(y, x)] = canvas[(y, x)].round() as i32;
        }
    }

    Ok(SampleOutput {
        array,
        meta: SampleMeta {
            shapes: config.shapes.clone(),
            vail_value: config.vail_value,
            boundary: config.boundary,
            image_size: config.image_size,
        },
    })
}

fn apply_instance_over(
    canvas: &mut Array2<f32>,
    instance: &ShapeInstance,
    image_size: ImageSize,
    boundary: BoundaryConfig,
) {
    let height = image_size.height as usize;
    let width = image_size.width as usize;
    let background = instance.background_value as f32;
    let target = instance.value as f32;

    for y in 0..height {
        for x in 0..width {
            let point = Point { x: x as f32 + 0.5, y: y as f32 + 0.5 };
            let distance = signed_distance(instance, point);
            let weight = boundary_weight(distance, boundary).clamp(0.0, 1.0);
            if weight <= 0.0 {
                continue;
            }
            let candidate = background + (target - background) * weight;
            let current = canvas[(y, x)];
            if target < background {
                if candidate < current {
                    canvas[(y, x)] = candidate;
                }
            } else if candidate > current {
                canvas[(y, x)] = candidate;
            }
        }
    }
}

fn signed_distance(instance: &ShapeInstance, point: Point) -> f32 {
    match instance.params {
        ShapeParams::Circle { radius } => {
            distance_circle(point, instance.center, radius)
        }
        ShapeParams::Ellipse { rx, ry, rotation_deg } => {
            distance_ellipse(point, instance.center, rx, ry, rotation_deg)
        }
        ShapeParams::Line { thickness, angle_deg } => {
            distance_line(point, instance.center, thickness, angle_deg)
        }
        ShapeParams::Bow { radius, arc_deg, thickness, rotation_deg } => {
            distance_bow(
                point,
                instance.center,
                radius,
                arc_deg,
                thickness,
                rotation_deg,
            )
        }
    }
}

fn distance_circle(point: Point, center: Point, radius: f32) -> f32 {
    let dx = point.x - center.x;
    let dy = point.y - center.y;
    let dist = (dx * dx + dy * dy).sqrt();
    radius - dist
}

fn distance_ellipse(
    point: Point,
    center: Point,
    rx: f32,
    ry: f32,
    rotation_deg: f32,
) -> f32 {
    let (dx, dy) = (point.x - center.x, point.y - center.y);
    let (ux, uy) = rotate(dx, dy, -rotation_deg.to_radians());
    let nx = ux / rx.max(0.0001);
    let ny = uy / ry.max(0.0001);
    let norm = (nx * nx + ny * ny).sqrt();
    let scale = rx.min(ry).max(1.0);
    (1.0 - norm) * scale
}

fn distance_line(
    point: Point,
    center: Point,
    thickness: f32,
    angle_deg: f32,
) -> f32 {
    let (dx, dy) = (point.x - center.x, point.y - center.y);
    let (_ux, uy) = rotate(dx, dy, -angle_deg.to_radians());
    let half_thick = thickness.max(1.0) * 0.5;
    half_thick - uy.abs()
}

fn distance_bow(
    point: Point,
    center: Point,
    radius: f32,
    arc_deg: f32,
    thickness: f32,
    rotation_deg: f32,
) -> f32 {
    let (dx, dy) = (point.x - center.x, point.y - center.y);
    let r = radius.max(1.0);
    let t = thickness.max(1.0);
    let dist = (dx * dx + dy * dy).sqrt();
    let angle = dy.atan2(dx);
    let center_angle = rotation_deg.to_radians();
    let half_span = arc_deg.to_radians().abs() * 0.5;
    let delta = angle_diff(angle, center_angle);
    let span = half_span.max(0.0001);
    let taper = 1.0 - (delta.abs().min(span) / span);
    let taper = taper.clamp(0.0, 1.0);
    let min_factor = 0.2;
    let thickness_at = (t * (min_factor + (1.0 - min_factor) * taper)).max(1.0);

    let distance_to_curve = if delta.abs() <= half_span {
        (dist - r).abs()
    } else {
        let end_angle = if delta > 0.0 {
            center_angle + half_span
        } else {
            center_angle - half_span
        };
        let end_x = center.x + r * end_angle.cos();
        let end_y = center.y + r * end_angle.sin();
        let ex = point.x - end_x;
        let ey = point.y - end_y;
        (ex * ex + ey * ey).sqrt()
    };

    (thickness_at * 0.5) - distance_to_curve
}

fn boundary_weight(distance: f32, boundary: BoundaryConfig) -> f32 {
    match boundary.function {
        BoundaryFunction::HardStep => {
            if distance >= 0.0 {
                1.0
            } else {
                0.0
            }
        }
        BoundaryFunction::TanhSigmoid => {
            (boundary.steepness * distance).tanh() * 0.5 + 0.5
        }
        BoundaryFunction::Smoothstep => {
            let t = (distance * boundary.steepness + 1.0) * 0.5;
            let t = t.clamp(0.0, 1.0);
            t * t * (3.0 - 2.0 * t)
        }
        BoundaryFunction::Logistic => {
            1.0 / (1.0 + (-boundary.steepness * distance).exp())
        }
    }
}

fn encode_preview_base64(
    array: &Array2<i32>,
    min_val: i32,
    max_val: i32,
) -> Result<String, NpyPipelineError> {
    let png = encode_preview_png(array, min_val, max_val)?;
    Ok(general_purpose::STANDARD.encode(png))
}

fn encode_raw_values_base64(array: &Array2<i32>) -> String {
    let mut bytes = Vec::with_capacity(array.len() * 4);
    for &value in array.iter() {
        bytes.extend_from_slice(&value.to_le_bytes());
    }
    general_purpose::STANDARD.encode(bytes)
}

fn encode_preview_png(
    array: &Array2<i32>,
    min_val: i32,
    max_val: i32,
) -> Result<Vec<u8>, NpyPipelineError> {
    let (width, height, buffer) =
        normalize_to_u8_with_range(array, min_val, max_val);
    let image = ImageBuffer::<Luma<u8>, _>::from_vec(width, height, buffer)
        .ok_or_else(|| NpyPipelineError::InvalidPath {
            path: "preview".to_string(),
        })?;

    let dynamic = DynamicImage::ImageLuma8(image);
    let mut bytes = Cursor::new(Vec::new());
    dynamic.write_to(&mut bytes, ImageFormat::Png).map_err(|source| {
        NpyPipelineError::WriteImage { path: PathBuf::from("preview"), source }
    })?;
    Ok(bytes.into_inner())
}

fn write_preview_png(
    array: &Array2<i32>,
    path: &Path,
    min_val: i32,
    max_val: i32,
) -> Result<(), NpyPipelineError> {
    let png = encode_preview_png(array, min_val, max_val)?;
    fs::write(path, png).map_err(|source| NpyPipelineError::CreateFile {
        path: path.to_path_buf(),
        source,
    })
}

fn normalize_to_u8_with_range(
    array: &Array2<i32>,
    min_val: i32,
    max_val: i32,
) -> (u32, u32, Vec<u8>) {
    let (height, width) = array.dim();
    let min = min_val;
    let max = max_val;

    let mut buffer = Vec::with_capacity(width * height);
    if min == max {
        buffer.resize(width * height, 128);
        return (width as u32, height as u32, buffer);
    }

    let range = (max as f32 - min as f32).max(1.0);
    for &value in array.iter() {
        let clamped = value.clamp(min, max);
        let scaled = ((clamped - min) as f32 / range) * 255.0;
        buffer.push(scaled.round().clamp(0.0, 255.0) as u8);
    }

    (width as u32, height as u32, buffer)
}

fn preview_min_max(meta: &SampleMeta) -> (i32, i32) {
    let mut min = meta.vail_value;
    let mut max = meta.vail_value;
    for shape in &meta.shapes {
        min = min.min(shape.value).min(shape.background_value);
        max = max.max(shape.value).max(shape.background_value);
    }
    (min, max)
}

fn ensure_dir(path: &Path) -> Result<(), NpyPipelineError> {
    fs::create_dir_all(path).map_err(|source| NpyPipelineError::CreateDir {
        path: path.to_path_buf(),
        source,
    })
}

fn create_run_dir(root: &Path) -> Result<PathBuf, NpyPipelineError> {
    let timestamp = Local::now().format("%Y%m%d_%H%M%S");
    let run_dir = root.join(format!("run_{timestamp}"));
    ensure_dir(&run_dir)?;
    Ok(run_dir)
}

fn format_file_name(preset: Option<&str>, index: u32) -> String {
    let preset_part = preset.unwrap_or("default");
    format!("sample__{}__{:06}", preset_part, index)
}

fn sanitize_name(value: &str) -> String {
    value
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '_' })
        .collect()
}

fn angle_diff(angle: f32, center: f32) -> f32 {
    let mut diff = angle - center;
    while diff > std::f32::consts::PI {
        diff -= std::f32::consts::PI * 2.0;
    }
    while diff < -std::f32::consts::PI {
        diff += std::f32::consts::PI * 2.0;
    }
    diff
}

fn rotate(x: f32, y: f32, angle: f32) -> (f32, f32) {
    let cos = angle.cos();
    let sin = angle.sin();
    (x * cos - y * sin, x * sin + y * cos)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn boundary_weight_is_clamped() {
        let boundary = BoundaryConfig {
            function: BoundaryFunction::TanhSigmoid,
            steepness: 6.0,
        };
        let w1 = boundary_weight(10.0, boundary);
        let w2 = boundary_weight(-10.0, boundary);
        assert!((0.0..=1.0).contains(&w1));
        assert!((0.0..=1.0).contains(&w2));
    }

    #[test]
    fn rasterize_circle_respects_bounds() {
        let config = GeneratorConfig {
            image_size: ImageSize { width: 64, height: 64 },
            vail_value: 0,
            boundary: BoundaryConfig {
                function: BoundaryFunction::HardStep,
                steepness: 6.0,
            },
            shapes: vec![ShapeInstance {
                center: Point { x: 32.0, y: 32.0 },
                params: ShapeParams::Circle { radius: 10.0 },
                value: -10,
                background_value: 10,
            }],
        };

        let sample = generate_sample(&config).expect("sample");
        assert_eq!(sample.array.shape(), &[64, 64]);
    }
}
