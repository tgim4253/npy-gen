import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { MouseEvent, PointerEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { open } from "@tauri-apps/plugin-dialog";
import { relaunch } from "@tauri-apps/plugin-process";
import { Store } from "@tauri-apps/plugin-store";
import { check } from "@tauri-apps/plugin-updater";
import type {
  BoundaryFunction,
  GeneratorConfig,
  Preset,
  PreviewResponse,
  ShapeInstance,
  ShapeParams,
  ShapeType,
} from "./types";
import { defaultConfig, examplePresets } from "./config";
import "./app.css";

const STORE_KEY = "presets";
const PREVIEW_COUNT = 4;

type ProgressState = {
  current: number;
  total: number;
};

type ToastState = {
  message: string;
  tone: "success" | "error" | "info";
};

type HoverValue = {
  x: number;
  y: number;
  value: number;
};

const shapeOptions: { value: ShapeType; label: string }[] = [
  { value: "circle", label: "Circle" },
  { value: "ellipse", label: "Ellipse" },
  { value: "line", label: "Line" },
  { value: "bow", label: "Bow / Arc" },
];

const defaultParamsFor = (type: ShapeType): ShapeParams => {
  switch (type) {
    case "ellipse":
      return { type: "ellipse", rx: 8, ry: 5, rotationDeg: 0 };
    case "line":
      return { type: "line", thickness: 6, angleDeg: 45 };
    case "bow":
      return {
        type: "bow",
        radius: 28,
        arcDeg: 160,
        thickness: 6,
        rotationDeg: 45,
      };
    case "circle":
    default:
      return { type: "circle", radius: 10 };
  }
};

const createShape = (config: GeneratorConfig, type: ShapeType = "circle") => ({
  center: {
    x: (config.imageSize.width - 1) * 0.5,
    y: (config.imageSize.height - 1) * 0.5,
  },
  params: defaultParamsFor(type),
  value: -11000000,
  backgroundValue: 11000000,
});

export default function App() {
  const [config, setConfig] = useState<GeneratorConfig>(defaultConfig);
  const [previews, setPreviews] = useState<PreviewResponse[]>([]);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [progress, setProgress] = useState<ProgressState | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [presets, setPresets] = useState<Preset[]>([]);
  const [selectedPresetId, setSelectedPresetId] = useState("");
  const [generateCount, setGenerateCount] = useState(10);
  const [savePng, setSavePng] = useState(false);
  const [hoverValues, setHoverValues] = useState<(HoverValue | null)[]>(
    Array(PREVIEW_COUNT).fill(null),
  );
  const storeRef = useRef<Store | null>(null);

  const validationErrors = useMemo(() => validateConfig(config), [config]);
  const hasErrors = validationErrors.length > 0;

  const loadPresets = useCallback(async () => {
    if (!storeRef.current) return;
    try {
      const stored = (await storeRef.current.get(STORE_KEY)) as
        | Preset[]
        | null;
      if (stored && Array.isArray(stored)) {
        setPresets(stored);
      }
    } catch (error) {
      const raw = window.localStorage.getItem(STORE_KEY);
      const parsed = raw ? parsePresets(raw) : null;
      if (parsed) {
        setPresets(parsed);
      }
      setToast({
        message: `Preset store fallback: ${getErrorMessage(error)}`,
        tone: "info",
      });
    }
  }, []);

  const persistPresets = useCallback(
    async (next: Preset[]) => {
      if (!storeRef.current) return;
      try {
        await storeRef.current.set(STORE_KEY, next);
        await storeRef.current.save();
      } catch (error) {
        window.localStorage.setItem(STORE_KEY, JSON.stringify(next));
        setToast({
          message: `Preset store fallback: ${getErrorMessage(error)}`,
          tone: "info",
        });
      }
    },
    [setToast],
  );

  useEffect(() => {
    const cancel = { current: false };
    void (async () => {
      try {
        const store = await Store.load("presets.json");
        if (cancel.current) return;
        storeRef.current = store;
        void loadPresets();
      } catch (error) {
        if (cancel.current) return;
        const raw = window.localStorage.getItem(STORE_KEY);
        const parsed = raw ? parsePresets(raw) : null;
        if (parsed) {
          setPresets(parsed);
        }
        setToast({
          message: `Preset store fallback: ${getErrorMessage(error)}`,
          tone: "info",
        });
      }
    })();
    return () => {
      cancel.current = true;
    };
  }, [loadPresets]);

  useEffect(() => {
    if (import.meta.env.DEV) return;
    let cancelled = false;
    const run = async () => {
      try {
        const update = await check();
        if (!update || cancelled) return;
        await update.downloadAndInstall();
        if (!cancelled) {
          await relaunch();
        }
      } catch (error) {
        console.warn("Updater check failed", error);
      }
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, []);

  const requestPreview = useCallback(async () => {
    if (hasErrors) return;
    setPreviewLoading(true);
    try {
      const responses = await Promise.all(
        Array.from({ length: PREVIEW_COUNT }, () =>
          invoke<PreviewResponse>("generate_preview", { config }),
        ),
      );
      setPreviews(responses);
      setHoverValues(new Array(responses.length).fill(null));
    } catch (error) {
      setToast({
        message: String(error),
        tone: "error",
      });
    } finally {
      setPreviewLoading(false);
    }
  }, [config, hasErrors]);

  const previewRawValues = useMemo(
    () =>
      previews.map((preview) =>
        decodeRawValues(preview.rawValuesBase64, preview.sampleMeta.imageSize),
      ),
    [previews],
  );

  const handlePreviewMove = useCallback(
    (index: number, event: MouseEvent<HTMLImageElement>) => {
      const raw = previewRawValues[index];
      if (!raw) return;
      const rect = event.currentTarget.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const { width, height } = raw;
      const offsetX = event.clientX - rect.left;
      const offsetY = event.clientY - rect.top;
      const x = Math.min(
        width - 1,
        Math.max(0, Math.floor((offsetX / rect.width) * width)),
      );
      const y = Math.min(
        height - 1,
        Math.max(0, Math.floor((offsetY / rect.height) * height)),
      );
      const value = raw.values[y * width + x];
      setHoverValues((prev) => {
        const next = [...prev];
        next[index] = { x, y, value };
        return next;
      });
    },
    [previewRawValues],
  );

  const handlePreviewLeave = useCallback((index: number) => {
    setHoverValues((prev) => {
      const next = [...prev];
      next[index] = null;
      return next;
    });
  }, []);

  useEffect(() => {
    const handle = window.setTimeout(() => {
      void requestPreview();
    }, 250);
    return () => {
      window.clearTimeout(handle);
    };
  }, [requestPreview]);

  useEffect(() => {
    if (!toast) return;
    const handle = window.setTimeout(() => {
      setToast(null);
    }, 3200);
    return () => {
      window.clearTimeout(handle);
    };
  }, [toast]);

  useEffect(() => {
    const unlisten = listen("generation-progress", (event) => {
      const payload = event.payload as { current: number; total: number };
      setProgress(payload);
      if (payload.current >= payload.total) {
        window.setTimeout(() => setProgress(null), 600);
      }
    });
    return () => {
      void unlisten.then((fn) => fn());
    };
  }, []);

  const onSavePreset = async () => {
    const name = window.prompt("Preset name");
    if (!name) return;
    const preset: Preset = {
      id: crypto.randomUUID(),
      name,
      config,
    };
    const next = [...presets, preset];
    setPresets(next);
    setSelectedPresetId(preset.id);
    await persistPresets(next);
  };

  const onRenamePreset = async () => {
    if (!selectedPresetId) return;
    const preset = presets.find((item) => item.id === selectedPresetId);
    if (!preset) return;
    const name = window.prompt("New preset name", preset.name);
    if (!name) return;
    const next = presets.map((item) =>
      item.id === preset.id ? { ...item, name } : item,
    );
    setPresets(next);
    await persistPresets(next);
  };

  const onDeletePreset = async () => {
    if (!selectedPresetId) return;
    const next = presets.filter((preset) => preset.id !== selectedPresetId);
    setPresets(next);
    setSelectedPresetId("");
    await persistPresets(next);
  };

  const onLoadPreset = () => {
    const preset = presets.find((item) => item.id === selectedPresetId);
    if (!preset) return;
    setConfig(preset.config);
  };

  const onApplyExample = (preset: Preset) => {
    setConfig(preset.config);
  };

  const updateShape = (index: number, next: ShapeInstance) => {
    setConfig((prev) => {
      const shapes = [...prev.shapes];
      shapes[index] = next;
      return { ...prev, shapes };
    });
  };

  const addShape = () => {
    setConfig((prev) => ({
      ...prev,
      shapes: [...prev.shapes, createShape(prev)],
    }));
  };

  const removeShape = (index: number) => {
    setConfig((prev) => ({
      ...prev,
      shapes: prev.shapes.filter((_, i) => i !== index),
    }));
  };

  const onGenerate = async () => {
    if (hasErrors) return;
    const dir = await open({
      directory: true,
      multiple: false,
      title: "Select output folder",
    });
    if (!dir || typeof dir !== "string") return;

    try {
      const response = await invoke<{ runDir: string; countSaved: number }>(
        "generate_and_save",
        {
          config,
          count: generateCount,
          outputDir: dir,
          presetName: selectedPresetId
            ? presets.find((item) => item.id === selectedPresetId)?.name
            : null,
          savePng,
        },
      );
      setToast({
        message: `Saved ${response.countSaved} samples to ${response.runDir}`,
        tone: "success",
      });
    } catch (error) {
      setToast({
        message: String(error),
        tone: "error",
      });
    }
  };

  return (
    <div className="app-shell">
      <header className="app-header">
        <h1>NPY Generator</h1>
        <div className="header-actions">
          <button className="btn" onClick={onGenerate} disabled={hasErrors}>
            Generate
          </button>
        </div>
      </header>

      <div className="app-body">
        <section className="panel control-panel">
          <h2>Controls</h2>

          <div className="section">
            <h3>Image Size</h3>
            <div className="grid-two">
              <NumberInput
                label="Width"
                value={config.imageSize.width}
                integer
                step={1}
                onChange={(value) => {
                  setConfig((prev) => ({
                    ...prev,
                    imageSize: { ...prev.imageSize, width: value },
                  }));
                }}
              />
              <NumberInput
                label="Height"
                value={config.imageSize.height}
                integer
                step={1}
                onChange={(value) => {
                  setConfig((prev) => ({
                    ...prev,
                    imageSize: { ...prev.imageSize, height: value },
                  }));
                }}
              />
            </div>
          </div>

          <div className="section">
            <h3>Values</h3>
            <NumberInput
              label="Vail value"
              value={config.vailValue}
              step={100000}
              integer
              onChange={(value) => {
                setConfig((prev) => ({ ...prev, vailValue: value }));
              }}
            />
          </div>

          <div className="section">
            <h3>Boundary</h3>
            <SelectInput
              label="Function"
              value={config.boundary.function}
              onChange={(value) => {
                setConfig((prev) => ({
                  ...prev,
                  boundary: { ...prev.boundary, function: value },
                }));
              }}
              options={[
                { value: "tanh-sigmoid", label: "Tanh-sigmoid" },
                { value: "hard-step", label: "Hard step" },
                { value: "smoothstep", label: "Smoothstep" },
                { value: "logistic", label: "Logistic" },
              ]}
            />
            <NumberInput
              label="Steepness"
              value={config.boundary.steepness}
              step={0.1}
              onChange={(value) => {
                setConfig((prev) => ({
                  ...prev,
                  boundary: { ...prev.boundary, steepness: value },
                }));
              }}
            />
          </div>

          <div className="section">
            <h3>Shapes</h3>
            {config.shapes.map((shape, index) => (
              <div className="shape-card" key={`shape-${String(index)}`}>
                <div className="shape-header">
                  <strong>Shape {index + 1}</strong>
                  <button
                    className="btn ghost"
                    onClick={() => removeShape(index)}
                  >
                    Remove
                  </button>
                </div>
                <SelectInput
                  label="Type"
                  value={shape.params.type}
                  onChange={(value) => {
                    const updated: ShapeInstance = {
                      ...shape,
                      params: defaultParamsFor(value),
                    };
                    updateShape(index, updated);
                  }}
                  options={shapeOptions}
                />
                <div className="grid-two">
                  <NumberInput
                    label="Center X"
                    value={shape.center.x}
                    step={1}
                    onChange={(value) => {
                      updateShape(index, {
                        ...shape,
                        center: { ...shape.center, x: value },
                      });
                    }}
                  />
                  <NumberInput
                    label="Center Y"
                    value={shape.center.y}
                    step={1}
                    onChange={(value) => {
                      updateShape(index, {
                        ...shape,
                        center: { ...shape.center, y: value },
                      });
                    }}
                  />
                </div>
                <div className="grid-two">
                  <NumberInput
                    label="Shape value"
                    value={shape.value}
                    step={100000}
                    integer
                    onChange={(value) => {
                      updateShape(index, { ...shape, value });
                    }}
                  />
                  <NumberInput
                    label="Background value"
                    value={shape.backgroundValue}
                    step={100000}
                    integer
                    onChange={(value) => {
                      updateShape(index, { ...shape, backgroundValue: value });
                    }}
                  />
                </div>
                {shape.params.type === "circle" && (
                  <NumberInput
                    label="Radius"
                    value={shape.params.radius}
                    step={1}
                    onChange={(value) => {
                      if (shape.params.type !== "circle") return;
                      updateShape(index, {
                        ...shape,
                        params: { ...shape.params, radius: value },
                      });
                    }}
                  />
                )}
                {shape.params.type === "ellipse" && (
                  <>
                    <div className="grid-two">
                      <NumberInput
                        label="Radius X"
                        value={shape.params.rx}
                        step={1}
                        onChange={(value) => {
                          if (shape.params.type !== "ellipse") return;
                          updateShape(index, {
                            ...shape,
                            params: { ...shape.params, rx: value },
                          });
                        }}
                      />
                      <NumberInput
                        label="Radius Y"
                        value={shape.params.ry}
                        step={1}
                        onChange={(value) => {
                          if (shape.params.type !== "ellipse") return;
                          updateShape(index, {
                            ...shape,
                            params: { ...shape.params, ry: value },
                          });
                        }}
                      />
                    </div>
                    <NumberInput
                      label="Rotation (deg)"
                      value={shape.params.rotationDeg}
                      step={1}
                      onChange={(value) => {
                        if (shape.params.type !== "ellipse") return;
                        updateShape(index, {
                          ...shape,
                          params: { ...shape.params, rotationDeg: value },
                        });
                      }}
                    />
                  </>
                )}
                {shape.params.type === "line" && (
                  <>
                    <NumberInput
                      label="Thickness"
                      value={shape.params.thickness}
                      step={1}
                      onChange={(value) => {
                        if (shape.params.type !== "line") return;
                        updateShape(index, {
                          ...shape,
                          params: { ...shape.params, thickness: value },
                        });
                      }}
                    />
                    <NumberInput
                      label="Angle (deg)"
                      value={shape.params.angleDeg}
                      step={1}
                      onChange={(value) => {
                        if (shape.params.type !== "line") return;
                        updateShape(index, {
                          ...shape,
                          params: { ...shape.params, angleDeg: value },
                        });
                      }}
                    />
                  </>
                )}
                {shape.params.type === "bow" && (
                  <>
                    <div className="grid-two">
                      <NumberInput
                        label="Radius"
                        value={shape.params.radius}
                        step={1}
                        onChange={(value) => {
                          if (shape.params.type !== "bow") return;
                          updateShape(index, {
                            ...shape,
                            params: { ...shape.params, radius: value },
                          });
                        }}
                      />
                      <NumberInput
                        label="Arc span (deg)"
                        value={shape.params.arcDeg}
                        step={1}
                        onChange={(value) => {
                          if (shape.params.type !== "bow") return;
                          updateShape(index, {
                            ...shape,
                            params: { ...shape.params, arcDeg: value },
                          });
                        }}
                      />
                    </div>
                    <div className="grid-two">
                      <NumberInput
                        label="Thickness"
                        value={shape.params.thickness}
                        step={1}
                        onChange={(value) => {
                          if (shape.params.type !== "bow") return;
                          updateShape(index, {
                            ...shape,
                            params: { ...shape.params, thickness: value },
                          });
                        }}
                      />
                      <NumberInput
                        label="Rotation (deg)"
                        value={shape.params.rotationDeg}
                        step={1}
                        onChange={(value) => {
                          if (shape.params.type !== "bow") return;
                          updateShape(index, {
                            ...shape,
                            params: { ...shape.params, rotationDeg: value },
                          });
                        }}
                      />
                    </div>
                  </>
                )}
              </div>
            ))}
            <button className="btn" onClick={addShape}>
              + Add shape
            </button>
          </div>

          <div className="section">
            <h3>Presets</h3>
            <div className="preset-actions">
              <button className="btn ghost" onClick={() => void onSavePreset()}>
                Save preset
              </button>
              <button
                className="btn ghost"
                onClick={() => void onRenamePreset()}
              >
                Rename
              </button>
              <button
                className="btn ghost"
                onClick={() => void onDeletePreset()}
              >
                Delete
              </button>
            </div>
            <select
              className="preset-select"
              value={selectedPresetId}
              onChange={(event) => {
                setSelectedPresetId(event.target.value);
              }}
            >
              <option value="">Select preset</option>
              {presets.map((preset) => (
                <option key={preset.id} value={preset.id}>
                  {preset.name}
                </option>
              ))}
            </select>
            <button
              className="btn"
              onClick={() => {
                onLoadPreset();
              }}
            >
              Load
            </button>
            <div className="example-presets">
              <p className="caption">Example presets</p>
              <div className="chip-row">
                {examplePresets.map((preset) => (
                  <button
                    key={preset.id}
                    className="chip"
                    onClick={() => {
                      onApplyExample(preset);
                    }}
                  >
                    {preset.name}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="section">
            <h3>Output</h3>
            <NumberInput
              label="Generate count"
              value={generateCount}
              integer
              step={1}
              onChange={setGenerateCount}
            />
            <label className="checkbox">
              <input
                type="checkbox"
                checked={savePng}
                onChange={(event) => {
                  setSavePng(event.target.checked);
                }}
              />
              Save PNG alongside NPY
            </label>
          </div>

          {validationErrors.length > 0 && (
            <div className="validation">
              <h4>Validation</h4>
              <ul>
                {validationErrors.map((error) => (
                  <li key={error}>{error}</li>
                ))}
              </ul>
            </div>
          )}
        </section>

        <section className="panel preview-panel">
          <div className="preview-card">
            <div className="preview-header">
              <h2>Preview</h2>
              {previewLoading && <span className="badge">Rendering…</span>}
            </div>
            {previews.length > 0 ? (
              <div className="preview-grid">
                {previews.map((item, index) => (
                  <div
                    className="preview-item"
                    key={`${String(index)}-${String(item.pngBase64.length)}`}
                  >
                    <img
                      className="preview-image"
                      src={`data:image/png;base64,${item.pngBase64}`}
                      alt={`preview-${String(index + 1)}`}
                      onMouseMove={(event) => {
                        handlePreviewMove(index, event);
                      }}
                      onMouseLeave={() => {
                        handlePreviewLeave(index);
                      }}
                    />
                    <div className="preview-value">
                      {hoverValues[index]
                        ? `(${String(hoverValues[index]?.x)}, ${String(
                            hoverValues[index]?.y,
                          )}) = ${String(hoverValues[index]?.value ?? "-")}`
                        : "Hover to inspect value"}
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="preview-placeholder">No preview yet</div>
            )}
            <div className="preview-actions">
              <button className="btn ghost" onClick={() => void requestPreview()}>
                Reload
              </button>
            </div>
          </div>

          <div className="meta-card">
            <h3>Sample Metadata</h3>
            {previews.length > 0 ? (
              <div className="meta-grid">
                <div>
                  <span className="meta-label">Shapes</span>
                  <span>{previews[0].sampleMeta.shapes.length}</span>
                </div>
                <div>
                  <span className="meta-label">Vail</span>
                  <span>{previews[0].sampleMeta.vailValue}</span>
                </div>
                <div>
                  <span className="meta-label">Boundary</span>
                  <span>{previews[0].sampleMeta.boundary.function}</span>
                </div>
              </div>
            ) : (
              <p className="caption">Generate a preview to inspect metadata.</p>
            )}
            {previews.length > 0 && (
              <pre>{JSON.stringify(previews[0].sampleMeta, null, 2)}</pre>
            )}
          </div>
        </section>
      </div>

      {progress && (
        <div className="progress-bar">
          <div
            className="progress-bar__fill"
            style={{
              width: `${((progress.current / progress.total) * 100).toFixed(2)}%`,
            }}
          />
          <span>
            Saving {progress.current} / {progress.total}
          </span>
        </div>
      )}

      {toast && (
        <div className={`toast toast--${toast.tone}`}>{toast.message}</div>
      )}
    </div>
  );
}

function getErrorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }
  return String(error);
}

function parsePresets(raw: string): Preset[] | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.every(isPreset)) {
      return parsed;
    }
  } catch {
    return null;
  }
  return null;
}

function isPreset(value: unknown): value is Preset {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const record = value as { id?: unknown; name?: unknown; config?: unknown };
  return (
    typeof record.id === "string" &&
    typeof record.name === "string" &&
    typeof record.config === "object" &&
    record.config !== null
  );
}

type RawPreviewValues = {
  width: number;
  height: number;
  values: Int32Array;
};

function decodeRawValues(
  base64: string,
  size: { width: number; height: number },
): RawPreviewValues | null {
  if (!base64) return null;
  try {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    if (bytes.length % 4 !== 0) return null;
    const values = new Int32Array(bytes.buffer);
    if (values.length < size.width * size.height) {
      return null;
    }
    return { width: size.width, height: size.height, values };
  } catch {
    return null;
  }
}

function NumberInput({
  label,
  value,
  onChange,
  step = 1,
  integer = false,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
  step?: number;
  integer?: boolean;
}) {
  const dragState = useRef<{
    pointerId: number | null;
    startX: number;
    startValue: number;
    dragging: boolean;
  }>({
    pointerId: null,
    startX: 0,
    startValue: value,
    dragging: false,
  });

  const getDragStep = (event: PointerEvent<HTMLInputElement>) => {
    let stepValue = step;
    if (event.shiftKey) stepValue *= 10;
    if (event.altKey) stepValue *= 0.1;
    if (integer) {
      stepValue = Math.max(1, Math.round(stepValue));
    }
    return stepValue;
  };

  const applyDrag = (event: PointerEvent<HTMLInputElement>, dx: number) => {
    const stepValue = getDragStep(event);
    const pixelsPerStep = 6;
    const steps = Math.round(dx / pixelsPerStep);
    let next = dragState.current.startValue + steps * stepValue;
    if (integer) {
      next = Math.round(next);
    }
    onChange(next);
  };

  return (
    <label className="field">
      <span>{label}</span>
      <input
        type="number"
        value={Number.isFinite(value) ? value : 0}
        step={step}
        onChange={(event) => {
          const parsed = Number(event.target.value);
          if (!Number.isFinite(parsed)) {
            onChange(0);
            return;
          }
          onChange(integer ? Math.round(parsed) : parsed);
        }}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          dragState.current = {
            pointerId: event.pointerId,
            startX: event.clientX,
            startValue: value,
            dragging: false,
          };
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
          const state = dragState.current;
          if (state.pointerId !== event.pointerId) return;
          const dx = event.clientX - state.startX;
          if (!state.dragging && Math.abs(dx) < 3) return;
          state.dragging = true;
          event.preventDefault();
          applyDrag(event, dx);
        }}
        onPointerUp={(event) => {
          const state = dragState.current;
          if (state.pointerId !== event.pointerId) return;
          state.pointerId = null;
          state.dragging = false;
          event.currentTarget.releasePointerCapture(event.pointerId);
        }}
        onPointerCancel={(event) => {
          const state = dragState.current;
          if (state.pointerId !== event.pointerId) return;
          state.pointerId = null;
          state.dragging = false;
        }}
      />
    </label>
  );
}

function SelectInput<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <label className="field">
      <span>{label}</span>
      <select
        value={value}
        onChange={(event) => {
          onChange(event.target.value as T);
        }}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}

function validateConfig(config: GeneratorConfig): string[] {
  const errors: string[] = [];
  if (config.imageSize.width <= 0 || config.imageSize.height <= 0) {
    errors.push("Image size must be positive.");
  }
  if (!Number.isFinite(config.boundary.steepness) || config.boundary.steepness <= 0) {
    errors.push("Boundary steepness must be positive.");
  }

  config.shapes.forEach((shape, index) => {
    const prefix = `Shape ${index + 1}`;
    if (!Number.isFinite(shape.center.x) || !Number.isFinite(shape.center.y)) {
      errors.push(`${prefix}: center must be finite`);
    }
    switch (shape.params.type) {
      case "circle":
        if (shape.params.radius <= 0) {
          errors.push(`${prefix}: radius must be > 0`);
        }
        break;
      case "ellipse":
        if (shape.params.rx <= 0 || shape.params.ry <= 0) {
          errors.push(`${prefix}: rx/ry must be > 0`);
        }
        if (!Number.isFinite(shape.params.rotationDeg)) {
          errors.push(`${prefix}: rotation must be finite`);
        }
        break;
      case "line":
        if (shape.params.thickness <= 0) {
          errors.push(`${prefix}: thickness must be > 0`);
        }
        if (!Number.isFinite(shape.params.angleDeg)) {
          errors.push(`${prefix}: angle must be finite`);
        }
        break;
      case "bow":
        if (shape.params.radius <= 0 || shape.params.arcDeg <= 0 || shape.params.thickness <= 0) {
          errors.push(`${prefix}: radius/arc/thickness must be > 0`);
        }
        if (!Number.isFinite(shape.params.rotationDeg)) {
          errors.push(`${prefix}: rotation must be finite`);
        }
        break;
      default:
        break;
    }
  });

  return errors;
}
