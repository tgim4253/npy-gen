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
use rand::{rngs::StdRng, Rng, SeedableRng};

use crate::{
    errors::NpyPipelineError,
    models::{
        BoundaryConfig, BoundaryFunction, DirectionMode, GeneratorConfig,
        ImageSize, ManifestRecord, Point, PositionMode, RangeF32, RangeI32,
        RangeU32, SampleMeta, ShapeInstance, ShapeParams, ShapeType,
    },
};

const MAX_ATTEMPTS: u32 = 30;

pub struct SampleOutput {
    pub array: Array2<i32>,
    pub meta: SampleMeta,
}

pub fn generate_preview(
    config: GeneratorConfig,
) -> Result<crate::models::PreviewResponse, NpyPipelineError> {
    validate_config(&config)?;
    let seed = config.seed.unwrap_or_else(random_seed);
    let sample = generate_sample(&config, seed)?;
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
    create_shape_dirs(&run_dir)?;

    let manifest_path = run_dir.join("manifest.jsonl");
    let mut manifest = OpenOptions::new()
        .create(true)
        .append(true)
        .open(&manifest_path)
        .map_err(|source| NpyPipelineError::CreateFile {
            path: manifest_path.clone(),
            source,
        })?;

    let seed = config.seed.unwrap_or_else(random_seed);
    let mut root_rng = StdRng::seed_from_u64(seed);
    let preset_safe = preset_name.as_ref().map(|name| sanitize_name(name));
    let output_shape = if config.composite_mode {
        ShapeType::Composite
    } else {
        config.shape_type
    };

    for index in 0..count {
        let sample_seed = root_rng.gen::<u64>();
        let sample = generate_sample(&config, sample_seed)?;
        let file_name = format_file_name(
            output_shape,
            preset_safe.as_deref(),
            sample_seed,
            index + 1,
        );
        let shape_dir = run_dir.join(shape_dir_name(output_shape));
        let file_path = shape_dir.join(format!("{file_name}.npy"));

        write_npy(&file_path, &sample.array).map_err(|source| {
            NpyPipelineError::WriteNpy { path: file_path.clone(), source }
        })?;

        if save_png {
            let (min_val, max_val) = preview_min_max(&sample.meta);
            let png_path = shape_dir.join(format!("{file_name}.png"));
            write_preview_png(&sample.array, &png_path, min_val, max_val)?;
        }

        let record = ManifestRecord {
            file: file_path
                .strip_prefix(&run_dir)
                .unwrap_or(&file_path)
                .to_string_lossy()
                .to_string(),
            shape_type: output_shape,
            preset_name: preset_name.clone(),
            seed: sample_seed,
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

    validate_range_non_negative(
        config.shape_ranges.circle.radius,
        "circle.radius",
    )?;
    validate_range_non_negative(config.shape_ranges.ellipse.rx, "ellipse.rx")?;
    validate_range_non_negative(config.shape_ranges.ellipse.ry, "ellipse.ry")?;
    validate_range_f32(
        config.shape_ranges.ellipse.rotation_deg,
        "ellipse.rotation",
    )?;
    validate_range_non_negative(
        config.shape_ranges.line.length,
        "line.length",
    )?;
    validate_range_non_negative(
        config.shape_ranges.line.thickness,
        "line.thickness",
    )?;
    validate_range_f32(config.shape_ranges.line.angle_deg, "line.angle")?;
    validate_range_non_negative(config.shape_ranges.bow.radius, "bow.radius")?;
    validate_range_non_negative(config.shape_ranges.bow.arc_deg, "bow.arc")?;
    validate_range_non_negative(
        config.shape_ranges.bow.thickness,
        "bow.thickness",
    )?;
    validate_range_f32(config.shape_ranges.bow.rotation_deg, "bow.rotation")?;

    validate_range_f32(config.position_range.x, "position.x")?;
    validate_range_f32(config.position_range.y, "position.y")?;
    validate_range_i32(config.value_ranges.shape, "value.shape")?;
    validate_range_i32(config.value_ranges.background, "value.background")?;
    validate_range_i32(config.value_ranges.vail, "value.vail")?;
    validate_range_non_negative(config.spacing_range, "spacing")?;

    if config.count_range.min == 0
        || config.count_range.min > config.count_range.max
    {
        return Err(NpyPipelineError::InvalidCountRange {
            min: config.count_range.min,
            max: config.count_range.max,
        });
    }

    if !config.boundary.steepness.is_finite()
        || config.boundary.steepness <= 0.0
    {
        return Err(NpyPipelineError::InvalidValue {
            value: config.boundary.steepness,
        });
    }

    Ok(())
}

fn validate_range_f32(
    range: RangeF32,
    field: &'static str,
) -> Result<(), NpyPipelineError> {
    if !range.min.is_finite() || !range.max.is_finite() || range.min > range.max
    {
        return Err(NpyPipelineError::InvalidRange {
            field,
            min: range.min,
            max: range.max,
        });
    }
    Ok(())
}

fn validate_range_non_negative(
    range: RangeF32,
    field: &'static str,
) -> Result<(), NpyPipelineError> {
    validate_range_f32(range, field)?;
    if range.min < 0.0 || range.max < 0.0 {
        return Err(NpyPipelineError::InvalidRange {
            field,
            min: range.min,
            max: range.max,
        });
    }
    Ok(())
}

fn validate_range_i32(
    range: RangeI32,
    field: &'static str,
) -> Result<(), NpyPipelineError> {
    if range.min > range.max {
        return Err(NpyPipelineError::InvalidRange {
            field,
            min: range.min as f32,
            max: range.max as f32,
        });
    }
    Ok(())
}

fn generate_sample(
    config: &GeneratorConfig,
    seed: u64,
) -> Result<SampleOutput, NpyPipelineError> {
    let mut rng = StdRng::seed_from_u64(seed);

    let background_value =
        sample_range_i32(&mut rng, config.value_ranges.background);
    let vail_value = sample_range_i32(&mut rng, config.value_ranges.vail);

    let height = config.image_size.height as usize;
    let width = config.image_size.width as usize;
    let mut feature_base =
        Array2::<f32>::from_elem((height, width), background_value as f32);

    if config.composite_mode {
        let instances = sample_composite_instances(config, &mut rng)?;

        let mut composite_value =
            Array2::<f32>::from_elem((height, width), f32::NEG_INFINITY);
        let mut union_distance =
            Array2::<f32>::from_elem((height, width), f32::NEG_INFINITY);

        for y in 0..height {
            for x in 0..width {
                let point = Point { x: x as f32 + 0.5, y: y as f32 + 0.5 };
                let mut max_value = f32::NEG_INFINITY;
                let mut max_distance = f32::NEG_INFINITY;
                for instance in &instances {
                    let distance = signed_distance(instance, point);
                    if distance > max_distance {
                        max_distance = distance;
                    }
                    if distance >= 0.0 {
                        let value = instance.value as f32;
                        if value > max_value {
                            max_value = value;
                        }
                    }
                }
                composite_value[(y, x)] = max_value;
                union_distance[(y, x)] = max_distance;
            }
        }

        let mut array = Array2::<i32>::zeros((height, width));
        let vail = vail_value as f32;
        let background = background_value as f32;
        for y in 0..height {
            for x in 0..width {
                let base = composite_value[(y, x)];
                let base = if base.is_finite() { base } else { background };
                let distance = union_distance[(y, x)];
                let weight = if distance.is_finite() {
                    boundary_weight(distance, config.boundary).clamp(0.0, 1.0)
                } else {
                    0.0
                };
                let blended = background + (base - background) * weight;
                let value = (blended + vail) * 0.5;
                array[(y, x)] = value.round() as i32;
            }
        }

        return Ok(SampleOutput {
            array,
            meta: SampleMeta {
                seed,
                shape_type: ShapeType::Composite,
                instances,
                background_value,
                vail_value,
                boundary: config.boundary,
                spacing: Vec::new(),
                direction_deg: 0.0,
                image_size: config.image_size,
            },
        });
    }

    let count = sample_range_u32(&mut rng, config.count_range);
    let spacing = sample_spacing(&mut rng, count, config.spacing_range);
    let direction_deg = sample_direction_deg(&mut rng, config.direction_mode);

    let (instances, _centers) =
        sample_instances(config, &mut rng, count, &spacing, direction_deg)?;

    for instance in &instances {
        apply_instance_max(
            &mut feature_base,
            instance,
            config.image_size,
            config.boundary,
            background_value,
        );
    }

    let mut array = Array2::<i32>::zeros((height, width));
    let vail = vail_value as f32;
    for y in 0..height {
        for x in 0..width {
            let base = feature_base[(y, x)];
            let value = (base + vail) * 0.5;
            array[(y, x)] = value.round() as i32;
        }
    }

    Ok(SampleOutput {
        array,
        meta: SampleMeta {
            seed,
            shape_type: config.shape_type,
            instances,
            background_value,
            vail_value,
            boundary: config.boundary,
            spacing,
            direction_deg,
            image_size: config.image_size,
        },
    })
}

fn sample_instances(
    config: &GeneratorConfig,
    rng: &mut StdRng,
    count: u32,
    spacing: &[f32],
    direction_deg: f32,
) -> Result<(Vec<ShapeInstance>, Vec<Point>), NpyPipelineError> {
    sample_instances_for_shape(
        config,
        rng,
        config.shape_type,
        count,
        spacing,
        direction_deg,
        config.value_ranges.shape,
    )
}

fn sample_instances_for_shape(
    config: &GeneratorConfig,
    rng: &mut StdRng,
    shape_type: ShapeType,
    count: u32,
    spacing: &[f32],
    direction_deg: f32,
    value_range: RangeI32,
) -> Result<(Vec<ShapeInstance>, Vec<Point>), NpyPipelineError> {
    let mut attempts = 0;
    let extent = shape_extent_from_ranges(config, shape_type);
    let position_extent = position_extent_for_shape(config, shape_type, extent);
    let align_angle = count > 1;
    let (jitter_min, jitter_max) = if shape_type == ShapeType::Bow && count > 1 {
        (0.0, 0.0)
    } else if config.position_mode == PositionMode::RandomInRange && count > 1 {
        (0.0, 5.0)
    } else {
        (0.0, 0.0)
    };
    let shared_params = if shape_type == ShapeType::Bow && count > 1 {
        Some(sample_shape_params(config, rng, shape_type))
    } else {
        None
    };

    while attempts < MAX_ATTEMPTS {
        attempts += 1;

        let base_center =
            sample_base_center(config, rng, position_extent, direction_deg);
        let direction = direction_unit(direction_deg.to_radians());

        let mut centers = build_centers(base_center, direction, spacing);
        if shape_type == ShapeType::Bow && count > 1 {
            centers =
                spread_bow_centers(&centers, rng, direction_deg, 5.0, 10.0);
        }
        if centers_fit(&centers, config.image_size, position_extent) {
            let instances = centers
                .iter()
                .map(|center| {
                    let mut params =
                        shared_params.clone().unwrap_or_else(|| {
                            sample_shape_params(config, rng, shape_type)
                        });
                    if align_angle {
                        match &mut params {
                            ShapeParams::Line { angle_deg, .. } => {
                                let jitter = rng.gen_range(-20.0..=20.0);
                                *angle_deg = clamp_angle(
                                    direction_deg + jitter,
                                    config.shape_ranges.line.angle_deg,
                                );
                            }
                            ShapeParams::Bow { rotation_deg, .. } => {
                                let jitter = rng.gen_range(-20.0..=20.0);
                                *rotation_deg = clamp_angle(
                                    direction_deg + jitter,
                                    config.shape_ranges.bow.rotation_deg,
                                );
                            }
                            _ => {}
                        }
                    }
                    ShapeInstance {
                        center: jitter_center_range(
                            *center,
                            rng,
                            jitter_min,
                            jitter_max,
                            config.image_size,
                            extent,
                        ),
                        params,
                        value: sample_range_i32(rng, value_range),
                    }
                })
                .collect();
            return Ok((instances, centers));
        }
    }

    let base_center =
        sample_base_center(config, rng, position_extent, direction_deg);
    let direction = direction_unit(direction_deg.to_radians());
        let mut centers = build_centers(base_center, direction, spacing);
        if shape_type == ShapeType::Bow && count > 1 {
            centers =
                spread_bow_centers(&centers, rng, direction_deg, 5.0, 10.0);
        }
        let centers = centers
            .into_iter()
            .map(|point| clamp_point(point, config.image_size, position_extent))
            .collect::<Vec<_>>();
    let instances = centers
        .iter()
        .map(|center| {
            let mut params = shared_params.clone().unwrap_or_else(|| {
                sample_shape_params(config, rng, shape_type)
            });
            if align_angle {
                match &mut params {
                    ShapeParams::Line { angle_deg, .. } => {
                        let jitter = rng.gen_range(-20.0..=20.0);
                        *angle_deg = clamp_angle(
                            direction_deg + jitter,
                            config.shape_ranges.line.angle_deg,
                        );
                    }
                    ShapeParams::Bow { rotation_deg, .. } => {
                        let jitter = rng.gen_range(-20.0..=20.0);
                        *rotation_deg = clamp_angle(
                            direction_deg + jitter,
                            config.shape_ranges.bow.rotation_deg,
                        );
                    }
                    _ => {}
                }
            }
            ShapeInstance {
                center: jitter_center_range(
                    *center,
                    rng,
                    jitter_min,
                    jitter_max,
                    config.image_size,
                    extent,
                ),
                params,
                value: sample_range_i32(rng, value_range),
            }
        })
        .collect();
    eprintln!("Sampling failed after {attempts} attempts; clamping to bounds.");
    Ok((instances, centers))
}

fn apply_instance_max(
    feature_base: &mut Array2<f32>,
    instance: &ShapeInstance,
    image_size: ImageSize,
    boundary: BoundaryConfig,
    background_value: i32,
) {
    let height = image_size.height as usize;
    let width = image_size.width as usize;
    let background = background_value as f32;

    for y in 0..height {
        for x in 0..width {
            let point = Point { x: x as f32 + 0.5, y: y as f32 + 0.5 };
            let distance = signed_distance(instance, point);
            let weight = boundary_weight(distance, boundary).clamp(0.0, 1.0);
            if weight <= 0.0 {
                continue;
            }
            let target = instance.value as f32;
            let candidate = background + (target - background) * weight;
            let current = feature_base[(y, x)];
            if target < background {
                if candidate < current {
                    feature_base[(y, x)] = candidate;
                }
            } else if candidate > current {
                feature_base[(y, x)] = candidate;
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
        ShapeParams::Line { length, thickness, angle_deg, .. } => {
            distance_line(point, instance.center, length, thickness, angle_deg)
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
    _length: f32,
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

fn sample_shape_params(
    config: &GeneratorConfig,
    rng: &mut StdRng,
    shape_type: ShapeType,
) -> ShapeParams {
    match shape_type {
        ShapeType::Circle => ShapeParams::Circle {
            radius: sample_range_f32(rng, config.shape_ranges.circle.radius),
        },
        ShapeType::Ellipse => ShapeParams::Ellipse {
            rx: sample_range_f32(rng, config.shape_ranges.ellipse.rx),
            ry: sample_range_f32(rng, config.shape_ranges.ellipse.ry),
            rotation_deg: sample_range_f32(
                rng,
                config.shape_ranges.ellipse.rotation_deg,
            ),
        },
        ShapeType::Line => ShapeParams::Line {
            length: sample_range_f32(rng, config.shape_ranges.line.length),
            thickness: sample_range_f32(
                rng,
                config.shape_ranges.line.thickness,
            ),
            angle_deg: sample_range_f32(
                rng,
                config.shape_ranges.line.angle_deg,
            ),
        },
        ShapeType::Bow => ShapeParams::Bow {
            radius: sample_range_f32(rng, config.shape_ranges.bow.radius),
            arc_deg: sample_range_f32(rng, config.shape_ranges.bow.arc_deg),
            thickness: sample_range_f32(rng, config.shape_ranges.bow.thickness),
            rotation_deg: sample_range_f32(
                rng,
                config.shape_ranges.bow.rotation_deg,
            ),
        },
        ShapeType::Composite => ShapeParams::Circle {
            radius: sample_range_f32(rng, config.shape_ranges.circle.radius),
        },
    }
}

fn shape_extent_from_ranges(
    config: &GeneratorConfig,
    shape_type: ShapeType,
) -> f32 {
    match shape_type {
        ShapeType::Circle => config.shape_ranges.circle.radius.max.max(1.0),
        ShapeType::Ellipse => config
            .shape_ranges
            .ellipse
            .rx
            .max
            .max(config.shape_ranges.ellipse.ry.max)
            .max(1.0),
        ShapeType::Line => {
            (config.shape_ranges.line.thickness.max * 0.5).max(1.0)
        }
        ShapeType::Bow => (config.shape_ranges.bow.radius.max
            + config.shape_ranges.bow.thickness.max * 0.5)
            .max(1.0),
        ShapeType::Composite => config.shape_ranges.circle.radius.max.max(1.0),
    }
}

fn composite_value_range(
    config: &GeneratorConfig,
    shape_type: ShapeType,
) -> RangeI32 {
    if let Some(ranges) = config.composite_value_ranges {
        return match shape_type {
            ShapeType::Bow => ranges.bow,
            ShapeType::Line => ranges.line,
            ShapeType::Circle | ShapeType::Ellipse | ShapeType::Composite => {
                ranges.primary
            }
        };
    }
    config.value_ranges.shape
}

fn composite_count_range(
    config: &GeneratorConfig,
    shape_type: ShapeType,
) -> RangeU32 {
    if let Some(ranges) = config.composite_count_ranges {
        return match shape_type {
            ShapeType::Bow => ranges.bow,
            ShapeType::Line => ranges.line,
            ShapeType::Circle | ShapeType::Ellipse | ShapeType::Composite => {
                ranges.primary
            }
        };
    }
    RangeU32 { min: 1, max: 1 }
}

fn position_extent_for_shape(
    config: &GeneratorConfig,
    shape_type: ShapeType,
    extent: f32,
) -> f32 {
    if shape_type == ShapeType::Ellipse {
        let min_dim =
            config.image_size.width.min(config.image_size.height) as f32;
        let max_extent = min_dim * 0.45;
        return extent.min(max_extent).max(1.0);
    }
    extent
}

fn sample_composite_instances(
    config: &GeneratorConfig,
    rng: &mut StdRng,
) -> Result<Vec<ShapeInstance>, NpyPipelineError> {
    let primary_shape = match config.shape_type {
        ShapeType::Circle | ShapeType::Ellipse => config.shape_type,
        _ => ShapeType::Circle,
    };

    let mut instances = Vec::new();
    for shape in [primary_shape, ShapeType::Bow, ShapeType::Line] {
        let count_range = composite_count_range(config, shape);
        let count = sample_range_u32(rng, count_range);
        if count == 0 {
            continue;
        }
        let spacing = sample_spacing(rng, count, config.spacing_range);
        let direction_deg = sample_direction_deg(rng, config.direction_mode);
        let value_range = composite_value_range(config, shape);
        let (shape_instances, _) = sample_instances_for_shape(
            config,
            rng,
            shape,
            count,
            &spacing,
            direction_deg,
            value_range,
        )?;
        instances.extend(shape_instances);
    }

    Ok(instances)
}

fn clamp_angle(value: f32, range: RangeF32) -> f32 {
    if value >= range.min && value <= range.max {
        return value;
    }
    let wrapped_up = value + 360.0;
    if wrapped_up >= range.min && wrapped_up <= range.max {
        return wrapped_up;
    }
    let wrapped_down = value - 360.0;
    if wrapped_down >= range.min && wrapped_down <= range.max {
        return wrapped_down;
    }
    if range.min <= range.max {
        value.clamp(range.min, range.max)
    } else {
        range.min
    }
}

fn sample_base_center(
    config: &GeneratorConfig,
    rng: &mut StdRng,
    extent: f32,
    direction_deg: f32,
) -> Point {
    let (allowed_min_x, allowed_max_x) =
        clamp_range(extent, config.image_size.width as f32 - 1.0 - extent);
    let (allowed_min_y, allowed_max_y) =
        clamp_range(extent, config.image_size.height as f32 - 1.0 - extent);
    let center_x = (config.image_size.width as f32 - 1.0) * 0.5;
    let center_y = (config.image_size.height as f32 - 1.0) * 0.5;

    match config.position_mode {
        PositionMode::CenterFixed => Point {
            x: clamp_value(center_x, allowed_min_x, allowed_max_x),
            y: clamp_value(center_y, allowed_min_y, allowed_max_y),
        },
        PositionMode::RandomInRange => {
            let distance = sample_range_f32(rng, config.position_range.x);
            let direction = direction_unit(direction_deg.to_radians());
            let x = clamp_value(
                center_x + direction.x * distance,
                allowed_min_x,
                allowed_max_x,
            );
            let y = clamp_value(
                center_y + direction.y * distance,
                allowed_min_y,
                allowed_max_y,
            );
            Point { x, y }
        }
    }
}

fn jitter_center(
    center: Point,
    rng: &mut StdRng,
    max_offset: f32,
    image_size: ImageSize,
    extent: f32,
) -> Point {
    let (min_x, max_x) =
        clamp_range(extent, image_size.width as f32 - 1.0 - extent);
    let (min_y, max_y) =
        clamp_range(extent, image_size.height as f32 - 1.0 - extent);
    let jitter_x = rng.gen_range(-max_offset..=max_offset);
    let jitter_y = rng.gen_range(-max_offset..=max_offset);
    Point {
        x: clamp_value(center.x + jitter_x, min_x, max_x),
        y: clamp_value(center.y + jitter_y, min_y, max_y),
    }
}

fn jitter_center_range(
    center: Point,
    rng: &mut StdRng,
    min_offset: f32,
    max_offset: f32,
    image_size: ImageSize,
    extent: f32,
) -> Point {
    if max_offset <= 0.0 {
        return center;
    }
    let (min_x, max_x) =
        clamp_range(extent, image_size.width as f32 - 1.0 - extent);
    let (min_y, max_y) =
        clamp_range(extent, image_size.height as f32 - 1.0 - extent);
    let jitter = |rng: &mut StdRng| {
        if min_offset <= 0.0 {
            rng.gen_range(-max_offset..=max_offset)
        } else {
            let magnitude = rng.gen_range(min_offset..=max_offset);
            if rng.gen_bool(0.5) {
                magnitude
            } else {
                -magnitude
            }
        }
    };
    let jitter_x = jitter(rng);
    let jitter_y = jitter(rng);
    Point {
        x: clamp_value(center.x + jitter_x, min_x, max_x),
        y: clamp_value(center.y + jitter_y, min_y, max_y),
    }
}

fn spread_bow_centers(
    centers: &[Point],
    rng: &mut StdRng,
    direction_deg: f32,
    min_offset: f32,
    max_offset: f32,
) -> Vec<Point> {
    if centers.len() <= 1 || max_offset <= 0.0 {
        return centers.to_vec();
    }
    let perpendicular =
        direction_unit((direction_deg + 90.0).to_radians());
    let mut out = Vec::with_capacity(centers.len());
    for (index, center) in centers.iter().enumerate() {
        let sign = if index % 2 == 0 { 1.0 } else { -1.0 };
        let magnitude = if min_offset <= 0.0 {
            rng.gen_range(0.0..=max_offset)
        } else {
            rng.gen_range(min_offset..=max_offset)
        };
        let offset = magnitude * sign;
        out.push(Point {
            x: center.x + perpendicular.x * offset,
            y: center.y + perpendicular.y * offset,
        });
    }
    out
}

fn build_centers(base: Point, direction: Point, spacing: &[f32]) -> Vec<Point> {
    let mut centers = Vec::with_capacity(spacing.len() + 1);
    centers.push(base);
    let mut current = base;
    for &dist in spacing {
        current = Point {
            x: current.x + direction.x * dist,
            y: current.y + direction.y * dist,
        };
        centers.push(current);
    }
    centers
}

fn centers_fit(centers: &[Point], image_size: ImageSize, extent: f32) -> bool {
    let (min_x, max_x) =
        clamp_range(extent, image_size.width as f32 - 1.0 - extent);
    let (min_y, max_y) =
        clamp_range(extent, image_size.height as f32 - 1.0 - extent);
    if min_x > max_x || min_y > max_y {
        return false;
    }

    centers.iter().all(|point| {
        point.x >= min_x
            && point.x <= max_x
            && point.y >= min_y
            && point.y <= max_y
    })
}

fn clamp_point(point: Point, image_size: ImageSize, extent: f32) -> Point {
    let (min_x, max_x) =
        clamp_range(extent, image_size.width as f32 - 1.0 - extent);
    let (min_y, max_y) =
        clamp_range(extent, image_size.height as f32 - 1.0 - extent);
    Point {
        x: clamp_value(point.x, min_x, max_x),
        y: clamp_value(point.y, min_y, max_y),
    }
}

fn sample_spacing(rng: &mut StdRng, count: u32, range: RangeF32) -> Vec<f32> {
    if count <= 1 {
        return Vec::new();
    }
    (0..count - 1).map(|_| sample_range_f32(rng, range)).collect()
}

fn sample_direction_deg(rng: &mut StdRng, mode: DirectionMode) -> f32 {
    match mode {
        DirectionMode::Random => rng.gen_range(0.0..360.0),
        DirectionMode::Horizontal => 0.0,
        DirectionMode::Vertical => 90.0,
        DirectionMode::Diagonal => {
            let options = [45.0, 135.0, 225.0, 315.0];
            let index = rng.gen_range(0..options.len());
            options[index]
        }
    }
}

fn direction_unit(angle_rad: f32) -> Point {
    Point { x: angle_rad.cos(), y: angle_rad.sin() }
}

fn sample_range_f32(rng: &mut StdRng, range: RangeF32) -> f32 {
    if (range.max - range.min).abs() < f32::EPSILON {
        range.min
    } else {
        rng.gen_range(range.min..=range.max)
    }
}

fn sample_range_i32(rng: &mut StdRng, range: RangeI32) -> i32 {
    if range.min == range.max {
        range.min
    } else {
        rng.gen_range(range.min..=range.max)
    }
}

fn sample_range_u32(rng: &mut StdRng, range: RangeU32) -> u32 {
    if range.min == range.max {
        range.min
    } else {
        rng.gen_range(range.min..=range.max)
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
    let mut min = meta.background_value.min(meta.vail_value);
    let mut max = meta.background_value.max(meta.vail_value);
    if let Some(first) = meta.instances.first() {
        let mut shape_min = first.value;
        let mut shape_max = first.value;
        for instance in &meta.instances {
            shape_min = shape_min.min(instance.value);
            shape_max = shape_max.max(instance.value);
        }
        min = min.min(shape_min);
        max = max.max(shape_max);
    }
    (min, max)
}

fn clamp_range(min: f32, max: f32) -> (f32, f32) {
    if max >= min {
        (min, max)
    } else {
        let mid = (min + max) * 0.5;
        (mid, mid)
    }
}

fn clamp_value(value: f32, min: f32, max: f32) -> f32 {
    if min <= max {
        value.clamp(min, max)
    } else {
        min
    }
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

fn create_shape_dirs(run_dir: &Path) -> Result<(), NpyPipelineError> {
    for name in ["circle", "ellipse", "line", "bow", "composite"] {
        ensure_dir(&run_dir.join(name))?;
    }
    Ok(())
}

fn shape_dir_name(shape: ShapeType) -> &'static str {
    match shape {
        ShapeType::Circle => "circle",
        ShapeType::Ellipse => "ellipse",
        ShapeType::Line => "line",
        ShapeType::Bow => "bow",
        ShapeType::Composite => "composite",
    }
}

fn format_file_name(
    shape: ShapeType,
    preset: Option<&str>,
    seed: u64,
    index: u32,
) -> String {
    let preset_part = preset.unwrap_or("default");
    format!(
        "{}__{}__seed{}__{:06}",
        shape_dir_name(shape),
        preset_part,
        seed,
        index
    )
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

fn random_seed() -> u64 {
    rand::random()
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
            shape_type: ShapeType::Circle,
            composite_mode: false,
            composite_value_ranges: None,
            composite_count_ranges: None,
            shape_ranges: crate::models::ShapeRanges {
                circle: crate::models::CircleRange {
                    radius: RangeF32 { min: 10.0, max: 10.0 },
                },
                ellipse: crate::models::EllipseRange {
                    rx: RangeF32 { min: 8.0, max: 8.0 },
                    ry: RangeF32 { min: 5.0, max: 5.0 },
                    rotation_deg: RangeF32 { min: 0.0, max: 0.0 },
                },
                line: crate::models::LineRange {
                    length: RangeF32 { min: 10.0, max: 10.0 },
                    thickness: RangeF32 { min: 2.0, max: 2.0 },
                    angle_deg: RangeF32 { min: 0.0, max: 0.0 },
                },
                bow: crate::models::BowRange {
                    radius: RangeF32 { min: 10.0, max: 10.0 },
                    arc_deg: RangeF32 { min: 90.0, max: 90.0 },
                    thickness: RangeF32 { min: 2.0, max: 2.0 },
                    rotation_deg: RangeF32 { min: 0.0, max: 0.0 },
                },
            },
            position_mode: PositionMode::CenterFixed,
            position_range: crate::models::PositionRange {
                x: RangeF32 { min: 32.0, max: 32.0 },
                y: RangeF32 { min: 32.0, max: 32.0 },
            },
            value_ranges: crate::models::ValueRanges {
                shape: RangeI32 { min: -10, max: -10 },
                background: RangeI32 { min: 10, max: 10 },
                vail: RangeI32 { min: 0, max: 0 },
            },
            boundary: BoundaryConfig {
                function: BoundaryFunction::HardStep,
                steepness: 6.0,
            },
            count_range: RangeU32 { min: 1, max: 1 },
            spacing_range: RangeF32 { min: 0.0, max: 0.0 },
            direction_mode: DirectionMode::Horizontal,
            seed: Some(42),
        };

        let sample = generate_sample(&config, 42).expect("sample");
        assert_eq!(sample.array.shape(), &[64, 64]);
    }
}
