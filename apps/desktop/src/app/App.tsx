import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { MouseEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { open } from "@tauri-apps/plugin-dialog";
import { relaunch } from "@tauri-apps/plugin-process";
import { Store } from "@tauri-apps/plugin-store";
import { check } from "@tauri-apps/plugin-updater";
import type {
  BoundaryFunction,
  DirectionMode,
  GeneratorConfig,
  PositionMode,
  Preset,
  PreviewResponse,
  RangeF32,
  RangeI32,
  RangeU32,
  ShapeType,
} from "./types";
import { defaultConfig, examplePresets } from "./config";
import "./app.css";

const STORE_KEY = "presets";

type ProgressState = {
  current: number;
  total: number;
};

type ToastState = {
  message: string;
  tone: "success" | "error" | "info";
};

export default function App() {
  const [config, setConfig] = useState<GeneratorConfig>(defaultConfig);
  const [previews, setPreviews] = useState<PreviewResponse[]>([]);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [progress, setProgress] = useState<ProgressState | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [presets, setPresets] = useState<Preset[]>([]);
  const [selectedPresetId, setSelectedPresetId] = useState<string>("");
  const [savePng, setSavePng] = useState(false);
  const [generateCount, setGenerateCount] = useState(8);
  const [hoverValues, setHoverValues] = useState<
    Array<{ x: number; y: number; value: number } | null>
  >([]);
  const [valueLocks, setValueLocks] = useState({
    shape: true,
    background: true,
    vail: true,
    compositePrimary: true,
    compositeBow: true,
    compositeLine: true,
    circleRadius: false,
    ellipseRx: false,
    ellipseRy: false,
    ellipseRotation: false,
    lineLength: false,
    lineThickness: false,
    lineAngle: false,
    bowRadius: false,
    bowArc: false,
    bowThickness: false,
    bowRotation: false,
    positionDistance: false,
    boundarySteepness: false,
    countRange: false,
    spacingRange: false,
    compositeCountPrimary: false,
    compositeCountBow: false,
    compositeCountLine: false,
  });
  const storeRef = useRef<Store | null>(null);

  const validationErrors = useMemo(() => validateConfig(config), [config]);
  const hasErrors = validationErrors.length > 0;

  const loadPresets = useCallback(async () => {
    const store = storeRef.current;
    if (!store) return;
    try {
      const stored = (await store.get<Preset[]>(STORE_KEY)) ?? [];
      setPresets(stored);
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
  }, [setToast]);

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

  const requestPreview = useCallback(
    async (seedOverride?: number | null) => {
      if (hasErrors) return;
      setPreviewLoading(true);
      try {
        const previewCount = 4;
        const responses = await Promise.all(
          Array.from({ length: previewCount }, () =>
            invoke<PreviewResponse>("generate_preview", {
              config: {
                ...config,
                seed: seedOverride ?? null,
              },
            }),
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
    },
    [config, hasErrors],
  );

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
    await persistPresets(next);
    setToast({ message: `Saved preset "${name}"`, tone: "success" });
  };

  const onLoadPreset = () => {
    const preset = presets.find((item) => item.id === selectedPresetId);
    if (!preset) return;
    setConfig(preset.config);
    setToast({ message: `Loaded preset "${preset.name}"`, tone: "info" });
  };

  const onDeletePreset = async () => {
    const preset = presets.find((item) => item.id === selectedPresetId);
    if (!preset) return;
    const confirmed = window.confirm(`Delete preset "${preset.name}"?`);
    if (!confirmed) return;
    const next = presets.filter((item) => item.id !== preset.id);
    setPresets(next);
    setSelectedPresetId("");
    await persistPresets(next);
    setToast({ message: `Deleted preset "${preset.name}"`, tone: "info" });
  };

  const onRenamePreset = async () => {
    const preset = presets.find((item) => item.id === selectedPresetId);
    if (!preset) return;
    const name = window.prompt("Rename preset", preset.name);
    if (!name) return;
    const next = presets.map((item) =>
      item.id === preset.id ? { ...item, name } : item,
    );
    setPresets(next);
    await persistPresets(next);
    setToast({ message: `Renamed preset to "${name}"`, tone: "success" });
  };

  const onGenerate = async () => {
    if (hasErrors) {
      setToast({ message: "Fix validation errors first.", tone: "error" });
      return;
    }
    const count = Math.round(generateCount);
    if (!Number.isFinite(count) || count <= 0) {
      setToast({ message: "Invalid count.", tone: "error" });
      return;
    }
    let outputDir: string | null = null;
    try {
      const selected = await open({ directory: true, multiple: false });
      if (selected && !Array.isArray(selected)) {
        outputDir = selected;
      }
    } catch (error) {
      setToast({
        message: `Open dialog failed: ${getErrorMessage(error)}`,
        tone: "error",
      });
      return;
    }
    if (!outputDir) return;

    setProgress({ current: 0, total: count });
    let unlisten: (() => void) | null = null;
    try {
      unlisten = await listen<ProgressState>("generation-progress", (event) => {
        setProgress(event.payload);
      });
      const presetName =
        presets.find((item) => item.id === selectedPresetId)?.name ?? null;
      const response = await invoke<{ runDir: string; countSaved: number }>(
        "generate_and_save",
        {
          config: { ...config, seed: null },
          count,
          outputDir,
          presetName,
          savePng,
        },
      );
      setToast({
        message: `Saved ${String(response.countSaved)} samples to ${response.runDir}`,
        tone: "success",
      });
    } catch (error) {
      setToast({ message: String(error), tone: "error" });
    } finally {
      setProgress(null);
      if (unlisten) unlisten();
    }
  };

  const onApplyExample = (preset: Preset) => {
    setConfig(preset.config);
    setToast({ message: `Loaded example "${preset.name}"`, tone: "info" });
  };

  const setShapeType = (value: ShapeType) => {
    setConfig((prev) => ({ ...prev, shapeType: value }));
  };

  const toggleComposite = (enabled: boolean) => {
    setConfig((prev) => ({
      ...prev,
      compositeMode: enabled,
      shapeType:
        enabled &&
        (prev.shapeType === "line" ||
          prev.shapeType === "bow" ||
          prev.shapeType === "composite")
          ? "circle"
          : prev.shapeType,
    }));
  };

  const shapeOptions: { value: ShapeType; label: string }[] =
    config.compositeMode
      ? [
          { value: "circle", label: "Circle" },
          { value: "ellipse", label: "Ellipse" },
        ]
      : [
          { value: "circle", label: "Circle" },
          { value: "ellipse", label: "Ellipse" },
          { value: "line", label: "Line" },
          { value: "bow", label: "Bow / Arc" },
        ];

  const setPositionMode = (value: PositionMode) => {
    setConfig((prev) => ({ ...prev, positionMode: value }));
  };

  const setDirectionMode = (value: DirectionMode) => {
    setConfig((prev) => ({ ...prev, directionMode: value }));
  };

  const setBoundaryFunction = (value: BoundaryFunction) => {
    setConfig((prev) => ({
      ...prev,
      boundary: { ...prev.boundary, function: value },
    }));
  };

  const applyLockedRange = <T extends RangeF32 | RangeU32>(
    range: T,
    next: Partial<T>,
    locked: boolean,
  ): T => {
    const updated = { ...range, ...next } as T;
    if (!locked) return updated;
    const nextMin = (next as { min?: number }).min;
    const nextMax = (next as { max?: number }).max;
    const value = nextMin ?? nextMax ?? updated.min;
    return { ...updated, min: value, max: value };
  };

  const updateRangeI32 = (
    range: RangeI32,
    next: Partial<RangeI32>,
  ): RangeI32 => ({
    ...range,
    ...next,
  });

  const applyLockedRangeI32 = (
    range: RangeI32,
    next: Partial<RangeI32>,
    locked: boolean,
  ): RangeI32 => {
    const updated = updateRangeI32(range, next);
    if (!locked) return updated;
    const value = next.min ?? next.max ?? updated.min;
    return { min: value, max: value };
  };

  return (
    <div className="app-shell">
      <header className="app-header">
        <div>
          <p className="app-eyebrow">Synthetic Shape Image Generator</p>
          <h1>NPY Pipeline Studio</h1>
        </div>
        <div className="header-actions">
          <button className="btn primary" onClick={() => void onGenerate()}>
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
            <h3>Shape</h3>
            <label className="checkbox">
              <input
                type="checkbox"
                checked={config.compositeMode}
                onChange={(event) => {
                  toggleComposite(event.target.checked);
                }}
              />
              Composite (circle/ellipse + bow + line)
            </label>
            <SelectInput
              label="Shape Type"
              value={config.shapeType}
              onChange={setShapeType}
              options={shapeOptions}
            />

            {config.shapeType === "circle" && (
              <RangeInput
                label="Radius"
                range={config.shapeRanges.circle.radius}
                step={1}
                locked={valueLocks.circleRadius}
                onLockedChange={(locked) => {
                  setValueLocks((prev) => ({ ...prev, circleRadius: locked }));
                  if (locked) {
                    setConfig((prev) => ({
                      ...prev,
                      shapeRanges: {
                        ...prev.shapeRanges,
                        circle: {
                          radius: {
                            min: prev.shapeRanges.circle.radius.min,
                            max: prev.shapeRanges.circle.radius.min,
                          },
                        },
                      },
                    }));
                  }
                }}
                onChange={(next) => {
                  setConfig((prev) => ({
                    ...prev,
                    shapeRanges: {
                      ...prev.shapeRanges,
                      circle: {
                        radius: applyLockedRange(
                          prev.shapeRanges.circle.radius,
                          next,
                          valueLocks.circleRadius,
                        ),
                      },
                    },
                  }));
                }}
              />
            )}

            {config.shapeType === "ellipse" && (
              <>
                <RangeInput
                  label="Radius X"
                  range={config.shapeRanges.ellipse.rx}
                  step={1}
                  locked={valueLocks.ellipseRx}
                  onLockedChange={(locked) => {
                    setValueLocks((prev) => ({ ...prev, ellipseRx: locked }));
                    if (locked) {
                      setConfig((prev) => ({
                        ...prev,
                        shapeRanges: {
                          ...prev.shapeRanges,
                          ellipse: {
                            ...prev.shapeRanges.ellipse,
                            rx: {
                              min: prev.shapeRanges.ellipse.rx.min,
                              max: prev.shapeRanges.ellipse.rx.min,
                            },
                          },
                        },
                      }));
                    }
                  }}
                  onChange={(next) => {
                    setConfig((prev) => ({
                      ...prev,
                      shapeRanges: {
                        ...prev.shapeRanges,
                        ellipse: {
                          ...prev.shapeRanges.ellipse,
                          rx: applyLockedRange(
                            prev.shapeRanges.ellipse.rx,
                            next,
                            valueLocks.ellipseRx,
                          ),
                        },
                      },
                    }));
                  }}
                />
                <RangeInput
                  label="Radius Y"
                  range={config.shapeRanges.ellipse.ry}
                  step={1}
                  locked={valueLocks.ellipseRy}
                  onLockedChange={(locked) => {
                    setValueLocks((prev) => ({ ...prev, ellipseRy: locked }));
                    if (locked) {
                      setConfig((prev) => ({
                        ...prev,
                        shapeRanges: {
                          ...prev.shapeRanges,
                          ellipse: {
                            ...prev.shapeRanges.ellipse,
                            ry: {
                              min: prev.shapeRanges.ellipse.ry.min,
                              max: prev.shapeRanges.ellipse.ry.min,
                            },
                          },
                        },
                      }));
                    }
                  }}
                  onChange={(next) => {
                    setConfig((prev) => ({
                      ...prev,
                      shapeRanges: {
                        ...prev.shapeRanges,
                        ellipse: {
                          ...prev.shapeRanges.ellipse,
                          ry: applyLockedRange(
                            prev.shapeRanges.ellipse.ry,
                            next,
                            valueLocks.ellipseRy,
                          ),
                        },
                      },
                    }));
                  }}
                />
                <RangeInput
                  label="Rotation (deg)"
                  range={config.shapeRanges.ellipse.rotationDeg}
                  locked={valueLocks.ellipseRotation}
                  onLockedChange={(locked) => {
                    setValueLocks((prev) => ({
                      ...prev,
                      ellipseRotation: locked,
                    }));
                    if (locked) {
                      setConfig((prev) => ({
                        ...prev,
                        shapeRanges: {
                          ...prev.shapeRanges,
                          ellipse: {
                            ...prev.shapeRanges.ellipse,
                            rotationDeg: {
                              min: prev.shapeRanges.ellipse.rotationDeg.min,
                              max: prev.shapeRanges.ellipse.rotationDeg.min,
                            },
                          },
                        },
                      }));
                    }
                  }}
                  onChange={(next) => {
                    setConfig((prev) => ({
                      ...prev,
                      shapeRanges: {
                        ...prev.shapeRanges,
                        ellipse: {
                          ...prev.shapeRanges.ellipse,
                          rotationDeg: applyLockedRange(
                            prev.shapeRanges.ellipse.rotationDeg,
                            next,
                            valueLocks.ellipseRotation,
                          ),
                        },
                      },
                    }));
                  }}
                />
              </>
            )}

            {(config.shapeType === "line" || config.compositeMode) && (
              <>
                <RangeInput
                  label="Length"
                  range={config.shapeRanges.line.length}
                  step={1}
                  locked={valueLocks.lineLength}
                  onLockedChange={(locked) => {
                    setValueLocks((prev) => ({ ...prev, lineLength: locked }));
                    if (locked) {
                      setConfig((prev) => ({
                        ...prev,
                        shapeRanges: {
                          ...prev.shapeRanges,
                          line: {
                            ...prev.shapeRanges.line,
                            length: {
                              min: prev.shapeRanges.line.length.min,
                              max: prev.shapeRanges.line.length.min,
                            },
                          },
                        },
                      }));
                    }
                  }}
                  onChange={(next) => {
                    setConfig((prev) => ({
                      ...prev,
                      shapeRanges: {
                        ...prev.shapeRanges,
                        line: {
                          ...prev.shapeRanges.line,
                          length: applyLockedRange(
                            prev.shapeRanges.line.length,
                            next,
                            valueLocks.lineLength,
                          ),
                        },
                      },
                    }));
                  }}
                />
                <RangeInput
                  label="Thickness"
                  range={config.shapeRanges.line.thickness}
                  step={1}
                  locked={valueLocks.lineThickness}
                  onLockedChange={(locked) => {
                    setValueLocks((prev) => ({
                      ...prev,
                      lineThickness: locked,
                    }));
                    if (locked) {
                      setConfig((prev) => ({
                        ...prev,
                        shapeRanges: {
                          ...prev.shapeRanges,
                          line: {
                            ...prev.shapeRanges.line,
                            thickness: {
                              min: prev.shapeRanges.line.thickness.min,
                              max: prev.shapeRanges.line.thickness.min,
                            },
                          },
                        },
                      }));
                    }
                  }}
                  onChange={(next) => {
                    setConfig((prev) => ({
                      ...prev,
                      shapeRanges: {
                        ...prev.shapeRanges,
                        line: {
                          ...prev.shapeRanges.line,
                          thickness: applyLockedRange(
                            prev.shapeRanges.line.thickness,
                            next,
                            valueLocks.lineThickness,
                          ),
                        },
                      },
                    }));
                  }}
                />
                <RangeInput
                  label="Angle (deg)"
                  range={config.shapeRanges.line.angleDeg}
                  locked={valueLocks.lineAngle}
                  onLockedChange={(locked) => {
                    setValueLocks((prev) => ({ ...prev, lineAngle: locked }));
                    if (locked) {
                      setConfig((prev) => ({
                        ...prev,
                        shapeRanges: {
                          ...prev.shapeRanges,
                          line: {
                            ...prev.shapeRanges.line,
                            angleDeg: {
                              min: prev.shapeRanges.line.angleDeg.min,
                              max: prev.shapeRanges.line.angleDeg.min,
                            },
                          },
                        },
                      }));
                    }
                  }}
                  onChange={(next) => {
                    setConfig((prev) => ({
                      ...prev,
                      shapeRanges: {
                        ...prev.shapeRanges,
                        line: {
                          ...prev.shapeRanges.line,
                          angleDeg: applyLockedRange(
                            prev.shapeRanges.line.angleDeg,
                            next,
                            valueLocks.lineAngle,
                          ),
                        },
                      },
                    }));
                  }}
                />
              </>
            )}

            {(config.shapeType === "bow" || config.compositeMode) && (
              <>
                <RangeInput
                  label="Radius"
                  range={config.shapeRanges.bow.radius}
                  step={1}
                  locked={valueLocks.bowRadius}
                  onLockedChange={(locked) => {
                    setValueLocks((prev) => ({ ...prev, bowRadius: locked }));
                    if (locked) {
                      setConfig((prev) => ({
                        ...prev,
                        shapeRanges: {
                          ...prev.shapeRanges,
                          bow: {
                            ...prev.shapeRanges.bow,
                            radius: {
                              min: prev.shapeRanges.bow.radius.min,
                              max: prev.shapeRanges.bow.radius.min,
                            },
                          },
                        },
                      }));
                    }
                  }}
                  onChange={(next) => {
                    setConfig((prev) => ({
                      ...prev,
                      shapeRanges: {
                        ...prev.shapeRanges,
                        bow: {
                          ...prev.shapeRanges.bow,
                          radius: applyLockedRange(
                            prev.shapeRanges.bow.radius,
                            next,
                            valueLocks.bowRadius,
                          ),
                        },
                      },
                    }));
                  }}
                />
                <RangeInput
                  label="Arc Span (deg)"
                  range={config.shapeRanges.bow.arcDeg}
                  locked={valueLocks.bowArc}
                  onLockedChange={(locked) => {
                    setValueLocks((prev) => ({ ...prev, bowArc: locked }));
                    if (locked) {
                      setConfig((prev) => ({
                        ...prev,
                        shapeRanges: {
                          ...prev.shapeRanges,
                          bow: {
                            ...prev.shapeRanges.bow,
                            arcDeg: {
                              min: prev.shapeRanges.bow.arcDeg.min,
                              max: prev.shapeRanges.bow.arcDeg.min,
                            },
                          },
                        },
                      }));
                    }
                  }}
                  onChange={(next) => {
                    setConfig((prev) => ({
                      ...prev,
                      shapeRanges: {
                        ...prev.shapeRanges,
                        bow: {
                          ...prev.shapeRanges.bow,
                          arcDeg: applyLockedRange(
                            prev.shapeRanges.bow.arcDeg,
                            next,
                            valueLocks.bowArc,
                          ),
                        },
                      },
                    }));
                  }}
                />
                <RangeInput
                  label="Thickness"
                  range={config.shapeRanges.bow.thickness}
                  step={1}
                  locked={valueLocks.bowThickness}
                  onLockedChange={(locked) => {
                    setValueLocks((prev) => ({
                      ...prev,
                      bowThickness: locked,
                    }));
                    if (locked) {
                      setConfig((prev) => ({
                        ...prev,
                        shapeRanges: {
                          ...prev.shapeRanges,
                          bow: {
                            ...prev.shapeRanges.bow,
                            thickness: {
                              min: prev.shapeRanges.bow.thickness.min,
                              max: prev.shapeRanges.bow.thickness.min,
                            },
                          },
                        },
                      }));
                    }
                  }}
                  onChange={(next) => {
                    setConfig((prev) => ({
                      ...prev,
                      shapeRanges: {
                        ...prev.shapeRanges,
                        bow: {
                          ...prev.shapeRanges.bow,
                          thickness: applyLockedRange(
                            prev.shapeRanges.bow.thickness,
                            next,
                            valueLocks.bowThickness,
                          ),
                        },
                      },
                    }));
                  }}
                />
                <RangeInput
                  label="Rotation (deg)"
                  range={config.shapeRanges.bow.rotationDeg}
                  locked={valueLocks.bowRotation}
                  onLockedChange={(locked) => {
                    setValueLocks((prev) => ({
                      ...prev,
                      bowRotation: locked,
                    }));
                    if (locked) {
                      setConfig((prev) => ({
                        ...prev,
                        shapeRanges: {
                          ...prev.shapeRanges,
                          bow: {
                            ...prev.shapeRanges.bow,
                            rotationDeg: {
                              min: prev.shapeRanges.bow.rotationDeg.min,
                              max: prev.shapeRanges.bow.rotationDeg.min,
                            },
                          },
                        },
                      }));
                    }
                  }}
                  onChange={(next) => {
                    setConfig((prev) => ({
                      ...prev,
                      shapeRanges: {
                        ...prev.shapeRanges,
                        bow: {
                          ...prev.shapeRanges.bow,
                          rotationDeg: applyLockedRange(
                            prev.shapeRanges.bow.rotationDeg,
                            next,
                            valueLocks.bowRotation,
                          ),
                        },
                      },
                    }));
                  }}
                />
              </>
            )}
          </div>

          <div className="section">
            <h3>Position</h3>
            <div className="radio-row">
              <label>
                <input
                  type="radio"
                  name="position-mode"
                  checked={config.positionMode === "center-fixed"}
                  onChange={() => {
                    setPositionMode("center-fixed");
                  }}
                />
                Center fixed
              </label>
              <label>
                <input
                  type="radio"
                  name="position-mode"
                  checked={config.positionMode === "random-in-range"}
                  onChange={() => {
                    setPositionMode("random-in-range");
                  }}
                />
                Random in range
              </label>
            </div>
            {config.positionMode === "random-in-range" && (
              <>
                <RangeInput
                  label="Distance from center"
                  range={config.positionRange.x}
                  step={1}
                  locked={valueLocks.positionDistance}
                  onLockedChange={(locked) => {
                    setValueLocks((prev) => ({
                      ...prev,
                      positionDistance: locked,
                    }));
                    if (locked) {
                      setConfig((prev) => ({
                        ...prev,
                        positionRange: {
                          x: {
                            min: prev.positionRange.x.min,
                            max: prev.positionRange.x.min,
                          },
                          y: {
                            min: prev.positionRange.y.min,
                            max: prev.positionRange.y.min,
                          },
                        },
                      }));
                    }
                  }}
                  onChange={(next) => {
                    setConfig((prev) => ({
                      ...prev,
                      positionRange: {
                        x: applyLockedRange(
                          prev.positionRange.x,
                          next,
                          valueLocks.positionDistance,
                        ),
                        y: applyLockedRange(
                          prev.positionRange.y,
                          next,
                          valueLocks.positionDistance,
                        ),
                      },
                    }));
                  }}
                />
                <p className="caption">
                  Direction decides where it moves away from center.
                </p>
              </>
            )}
          </div>

          <div className="section">
            <h3>Values</h3>
            <div className="header-actions">
              <button
                className="btn"
                onClick={() => {
                  setConfig((prev) => ({
                    ...prev,
                    valueRanges: {
                      shape: invertRange(prev.valueRanges.shape),
                      background: invertRange(prev.valueRanges.background),
                      vail: invertRange(prev.valueRanges.vail),
                    },
                    compositeValueRanges: prev.compositeValueRanges
                      ? {
                          primary: invertRange(
                            prev.compositeValueRanges.primary,
                          ),
                          bow: invertRange(prev.compositeValueRanges.bow),
                          line: invertRange(prev.compositeValueRanges.line),
                        }
                      : prev.compositeValueRanges,
                  }));
                }}
              >
                Invert values
              </button>
            </div>
            {config.compositeMode ? (
              <>
                <RangeInput
                  label="Primary (circle/ellipse)"
                  range={
                    config.compositeValueRanges?.primary ??
                    config.valueRanges.shape
                  }
                  step={100000}
                  locked={valueLocks.compositePrimary}
                  onLockedChange={(locked) => {
                    setValueLocks((prev) => ({
                      ...prev,
                      compositePrimary: locked,
                    }));
                    if (locked) {
                      setConfig((prev) => ({
                        ...prev,
                        compositeValueRanges: {
                          primary: {
                            min:
                              prev.compositeValueRanges?.primary.min ??
                              prev.valueRanges.shape.min,
                            max:
                              prev.compositeValueRanges?.primary.min ??
                              prev.valueRanges.shape.min,
                          },
                          bow:
                            prev.compositeValueRanges?.bow ??
                            prev.valueRanges.shape,
                          line:
                            prev.compositeValueRanges?.line ??
                            prev.valueRanges.shape,
                        },
                      }));
                    }
                  }}
                  onChange={(next) => {
                    setConfig((prev) => ({
                      ...prev,
                      compositeValueRanges: {
                        primary: applyLockedRangeI32(
                          prev.compositeValueRanges?.primary ??
                            prev.valueRanges.shape,
                          next,
                          valueLocks.compositePrimary,
                        ),
                        bow:
                          prev.compositeValueRanges?.bow ??
                          prev.valueRanges.shape,
                        line:
                          prev.compositeValueRanges?.line ??
                          prev.valueRanges.shape,
                      },
                    }));
                  }}
                  integer
                />
                <RangeInput
                  label="Bow value"
                  range={
                    config.compositeValueRanges?.bow ?? config.valueRanges.shape
                  }
                  step={100000}
                  locked={valueLocks.compositeBow}
                  onLockedChange={(locked) => {
                    setValueLocks((prev) => ({
                      ...prev,
                      compositeBow: locked,
                    }));
                    if (locked) {
                      setConfig((prev) => ({
                        ...prev,
                        compositeValueRanges: {
                          primary:
                            prev.compositeValueRanges?.primary ??
                            prev.valueRanges.shape,
                          bow: {
                            min:
                              prev.compositeValueRanges?.bow.min ??
                              prev.valueRanges.shape.min,
                            max:
                              prev.compositeValueRanges?.bow.min ??
                              prev.valueRanges.shape.min,
                          },
                          line:
                            prev.compositeValueRanges?.line ??
                            prev.valueRanges.shape,
                        },
                      }));
                    }
                  }}
                  onChange={(next) => {
                    setConfig((prev) => ({
                      ...prev,
                      compositeValueRanges: {
                        primary:
                          prev.compositeValueRanges?.primary ??
                          prev.valueRanges.shape,
                        bow: applyLockedRangeI32(
                          prev.compositeValueRanges?.bow ??
                            prev.valueRanges.shape,
                          next,
                          valueLocks.compositeBow,
                        ),
                        line:
                          prev.compositeValueRanges?.line ??
                          prev.valueRanges.shape,
                      },
                    }));
                  }}
                  integer
                />
                <RangeInput
                  label="Line value"
                  range={
                    config.compositeValueRanges?.line ??
                    config.valueRanges.shape
                  }
                  step={100000}
                  locked={valueLocks.compositeLine}
                  onLockedChange={(locked) => {
                    setValueLocks((prev) => ({
                      ...prev,
                      compositeLine: locked,
                    }));
                    if (locked) {
                      setConfig((prev) => ({
                        ...prev,
                        compositeValueRanges: {
                          primary:
                            prev.compositeValueRanges?.primary ??
                            prev.valueRanges.shape,
                          bow:
                            prev.compositeValueRanges?.bow ??
                            prev.valueRanges.shape,
                          line: {
                            min:
                              prev.compositeValueRanges?.line.min ??
                              prev.valueRanges.shape.min,
                            max:
                              prev.compositeValueRanges?.line.min ??
                              prev.valueRanges.shape.min,
                          },
                        },
                      }));
                    }
                  }}
                  onChange={(next) => {
                    setConfig((prev) => ({
                      ...prev,
                      compositeValueRanges: {
                        primary:
                          prev.compositeValueRanges?.primary ??
                          prev.valueRanges.shape,
                        bow:
                          prev.compositeValueRanges?.bow ??
                          prev.valueRanges.shape,
                        line: applyLockedRangeI32(
                          prev.compositeValueRanges?.line ??
                            prev.valueRanges.shape,
                          next,
                          valueLocks.compositeLine,
                        ),
                      },
                    }));
                  }}
                  integer
                />
              </>
            ) : (
              <RangeInput
                label="Shape value"
                range={config.valueRanges.shape}
                step={100000}
                locked={valueLocks.shape}
                onLockedChange={(locked) => {
                  setValueLocks((prev) => ({ ...prev, shape: locked }));
                  if (locked) {
                    setConfig((prev) => ({
                      ...prev,
                      valueRanges: {
                        ...prev.valueRanges,
                        shape: {
                          min: prev.valueRanges.shape.min,
                          max: prev.valueRanges.shape.min,
                        },
                      },
                    }));
                  }
                }}
                onChange={(next) => {
                  setConfig((prev) => ({
                    ...prev,
                    valueRanges: {
                      ...prev.valueRanges,
                      shape: applyLockedRangeI32(
                        prev.valueRanges.shape,
                        next,
                        valueLocks.shape,
                      ),
                    },
                  }));
                }}
                integer
              />
            )}
            <RangeInput
              label="Background value"
              range={config.valueRanges.background}
              step={100000}
              locked={valueLocks.background}
              onLockedChange={(locked) => {
                setValueLocks((prev) => ({ ...prev, background: locked }));
                if (locked) {
                  setConfig((prev) => ({
                    ...prev,
                    valueRanges: {
                      ...prev.valueRanges,
                      background: {
                        min: prev.valueRanges.background.min,
                        max: prev.valueRanges.background.min,
                      },
                    },
                  }));
                }
              }}
              onChange={(next) => {
                setConfig((prev) => ({
                  ...prev,
                  valueRanges: {
                    ...prev.valueRanges,
                    background: applyLockedRangeI32(
                      prev.valueRanges.background,
                      next,
                      valueLocks.background,
                    ),
                  },
                }));
              }}
              integer
            />
            <RangeInput
              label="Vail value"
              range={config.valueRanges.vail}
              step={100000}
              locked={valueLocks.vail}
              onLockedChange={(locked) => {
                setValueLocks((prev) => ({ ...prev, vail: locked }));
                if (locked) {
                  setConfig((prev) => ({
                    ...prev,
                    valueRanges: {
                      ...prev.valueRanges,
                      vail: {
                        min: prev.valueRanges.vail.min,
                        max: prev.valueRanges.vail.min,
                      },
                    },
                  }));
                }
              }}
              onChange={(next) => {
                setConfig((prev) => ({
                  ...prev,
                  valueRanges: {
                    ...prev.valueRanges,
                    vail: applyLockedRangeI32(
                      prev.valueRanges.vail,
                      next,
                      valueLocks.vail,
                    ),
                  },
                }));
              }}
              integer
            />
          </div>

          <div className="section">
            <h3>Boundary</h3>
            <SelectInput
              label="Function"
              value={config.boundary.function}
              onChange={setBoundaryFunction}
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
              onChange={(value) => {
                setConfig((prev) => ({
                  ...prev,
                  boundary: { ...prev.boundary, steepness: value },
                }));
              }}
              step={0.1}
            />
          </div>

          <div className="section">
            <h3>Series</h3>
            {config.compositeMode && (
              <p className="caption">
                Series settings are ignored in composite mode.
              </p>
            )}
            <RangeInput
              label="Count"
              range={config.countRange}
              locked={valueLocks.countRange}
              onLockedChange={(locked) => {
                setValueLocks((prev) => ({ ...prev, countRange: locked }));
                if (locked) {
                  setConfig((prev) => ({
                    ...prev,
                    countRange: {
                      min: prev.countRange.min,
                      max: prev.countRange.min,
                    },
                  }));
                }
              }}
              onChange={(next) => {
                setConfig((prev) => ({
                  ...prev,
                  countRange: applyLockedRange(
                    prev.countRange,
                    next,
                    valueLocks.countRange,
                  ),
                }));
              }}
              integer
            />
            <RangeInput
              label="Spacing"
              range={config.spacingRange}
              step={1}
              locked={valueLocks.spacingRange}
              onLockedChange={(locked) => {
                setValueLocks((prev) => ({ ...prev, spacingRange: locked }));
                if (locked) {
                  setConfig((prev) => ({
                    ...prev,
                    spacingRange: {
                      min: prev.spacingRange.min,
                      max: prev.spacingRange.min,
                    },
                  }));
                }
              }}
              onChange={(next) => {
                setConfig((prev) => ({
                  ...prev,
                  spacingRange: applyLockedRange(
                    prev.spacingRange,
                    next,
                    valueLocks.spacingRange,
                  ),
                }));
              }}
            />
            <SelectInput
              label="Direction"
              value={config.directionMode}
              onChange={setDirectionMode}
              options={[
                { value: "random", label: "Random" },
                { value: "horizontal", label: "Horizontal" },
                { value: "vertical", label: "Vertical" },
                { value: "diagonal", label: "Diagonal" },
              ]}
            />
          </div>

          {config.compositeMode && (
            <div className="section">
              <h3>Composite counts</h3>
              <RangeInput
                label="Primary count"
                range={
                  config.compositeCountRanges?.primary ?? { min: 1, max: 1 }
                }
                locked={valueLocks.compositeCountPrimary}
                onLockedChange={(locked) => {
                  setValueLocks((prev) => ({
                    ...prev,
                    compositeCountPrimary: locked,
                  }));
                  if (locked) {
                    setConfig((prev) => ({
                      ...prev,
                      compositeCountRanges: {
                        primary: {
                          min:
                            prev.compositeCountRanges?.primary.min ??
                            prev.countRange.min,
                          max:
                            prev.compositeCountRanges?.primary.min ??
                            prev.countRange.min,
                        },
                        bow: prev.compositeCountRanges?.bow ?? prev.countRange,
                        line:
                          prev.compositeCountRanges?.line ?? prev.countRange,
                      },
                    }));
                  }
                }}
                onChange={(next) => {
                  setConfig((prev) => ({
                    ...prev,
                    compositeCountRanges: {
                      primary: applyLockedRange(
                        prev.compositeCountRanges?.primary ?? {
                          min: 1,
                          max: 1,
                        },
                        next,
                        valueLocks.compositeCountPrimary,
                      ),
                      bow: prev.compositeCountRanges?.bow ?? { min: 1, max: 1 },
                      line: prev.compositeCountRanges?.line ?? {
                        min: 1,
                        max: 1,
                      },
                    },
                  }));
                }}
                integer
              />
              <RangeInput
                label="Bow count"
                range={config.compositeCountRanges?.bow ?? { min: 1, max: 1 }}
                locked={valueLocks.compositeCountBow}
                onLockedChange={(locked) => {
                  setValueLocks((prev) => ({
                    ...prev,
                    compositeCountBow: locked,
                  }));
                  if (locked) {
                    setConfig((prev) => ({
                      ...prev,
                      compositeCountRanges: {
                        primary:
                          prev.compositeCountRanges?.primary ?? prev.countRange,
                        bow: {
                          min:
                            prev.compositeCountRanges?.bow.min ??
                            prev.countRange.min,
                          max:
                            prev.compositeCountRanges?.bow.min ??
                            prev.countRange.min,
                        },
                        line:
                          prev.compositeCountRanges?.line ?? prev.countRange,
                      },
                    }));
                  }
                }}
                onChange={(next) => {
                  setConfig((prev) => ({
                    ...prev,
                    compositeCountRanges: {
                      primary: prev.compositeCountRanges?.primary ?? {
                        min: 1,
                        max: 1,
                      },
                      bow: applyLockedRange(
                        prev.compositeCountRanges?.bow ?? { min: 1, max: 1 },
                        next,
                        valueLocks.compositeCountBow,
                      ),
                      line: prev.compositeCountRanges?.line ?? {
                        min: 1,
                        max: 1,
                      },
                    },
                  }));
                }}
                integer
              />
              <RangeInput
                label="Line count"
                range={config.compositeCountRanges?.line ?? { min: 1, max: 1 }}
                locked={valueLocks.compositeCountLine}
                onLockedChange={(locked) => {
                  setValueLocks((prev) => ({
                    ...prev,
                    compositeCountLine: locked,
                  }));
                  if (locked) {
                    setConfig((prev) => ({
                      ...prev,
                      compositeCountRanges: {
                        primary:
                          prev.compositeCountRanges?.primary ?? prev.countRange,
                        bow: prev.compositeCountRanges?.bow ?? prev.countRange,
                        line: {
                          min:
                            prev.compositeCountRanges?.line.min ??
                            prev.countRange.min,
                          max:
                            prev.compositeCountRanges?.line.min ??
                            prev.countRange.min,
                        },
                      },
                    }));
                  }
                }}
                onChange={(next) => {
                  setConfig((prev) => ({
                    ...prev,
                    compositeCountRanges: {
                      primary: prev.compositeCountRanges?.primary ?? {
                        min: 1,
                        max: 1,
                      },
                      bow: prev.compositeCountRanges?.bow ?? { min: 1, max: 1 },
                      line: applyLockedRange(
                        prev.compositeCountRanges?.line ?? { min: 1, max: 1 },
                        next,
                        valueLocks.compositeCountLine,
                      ),
                    },
                  }));
                }}
                integer
              />
            </div>
          )}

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
                    key={`${String(item.sampleMeta.seed)}-${String(index)}`}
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
              <button
                className="btn ghost"
                onClick={() => void requestPreview(null)}
              >
                Reload
              </button>
            </div>
          </div>

          <div className="meta-card">
            <h3>Sample Metadata</h3>
            {previews.length > 0 ? (
              <div className="meta-grid">
                <div>
                  <span className="meta-label">Seed</span>
                  <span>{previews[0].sampleMeta.seed}</span>
                </div>
                <div>
                  <span className="meta-label">Shape</span>
                  <span>{previews[0].sampleMeta.shapeType}</span>
                </div>
                <div>
                  <span className="meta-label">Instances</span>
                  <span>{previews[0].sampleMeta.instances.length}</span>
                </div>
                <div>
                  <span className="meta-label">Direction</span>
                  <span>{previews[0].sampleMeta.directionDeg.toFixed(1)}°</span>
                </div>
                <div>
                  <span className="meta-label">Background</span>
                  <span>{previews[0].sampleMeta.backgroundValue}</span>
                </div>
                <div>
                  <span className="meta-label">Sample shape value</span>
                  <span>
                    {previews[0].sampleMeta.instances[0]?.value ?? "-"}
                  </span>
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
              <>
                <p className="caption">
                  Seeds:{" "}
                  {previews.map((item) => item.sampleMeta.seed).join(", ")}
                </p>
                <pre>{JSON.stringify(previews[0].sampleMeta, null, 2)}</pre>
              </>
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
  const record = value as {
    id?: unknown;
    name?: unknown;
    config?: unknown;
  };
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
      />
    </label>
  );
}

function RangeInput({
  label,
  range,
  onChange,
  integer = false,
  step,
  locked,
  onLockedChange,
}: {
  label: string;
  range: RangeF32 | RangeI32 | RangeU32;
  onChange: (next: { min?: number; max?: number }) => void;
  integer?: boolean;
  step?: number;
  locked?: boolean;
  onLockedChange?: (next: boolean) => void;
}) {
  const invalid = range.min > range.max;
  const stepValue = step ?? (integer ? 1 : 0.1);
  const parseValue = (value: string) => {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return 0;
    return integer ? Math.round(parsed) : parsed;
  };
  return (
    <div
      className={`field range ${invalid ? "invalid" : ""} ${
        locked ? "range--locked" : ""
      }`}
    >
      <span>{label}</span>
      <div className="range-row">
        {onLockedChange && (
          <input
            className="range-lock"
            type="checkbox"
            checked={Boolean(locked)}
            title="Lock min/max"
            onChange={(event) => {
              onLockedChange(event.target.checked);
            }}
          />
        )}
        <input
          type="number"
          value={range.min}
          step={stepValue}
          onChange={(event) => {
            onChange({ min: parseValue(event.target.value) });
          }}
        />
        <span className="range-sep">to</span>
        <input
          type="number"
          value={range.max}
          step={stepValue}
          disabled={Boolean(locked)}
          onChange={(event) => {
            onChange({ max: parseValue(event.target.value) });
          }}
        />
      </div>
      {invalid && <span className="error">min &gt; max</span>}
    </div>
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

  const checkRange = (range: RangeF32 | RangeI32 | RangeU32, label: string) => {
    if (!Number.isFinite(range.min) || !Number.isFinite(range.max)) {
      errors.push(`${label}: invalid number`);
      return;
    }
    if (range.min > range.max) {
      errors.push(`${label}: min > max`);
    }
  };

  const checkNonNegative = (range: RangeF32, label: string) => {
    checkRange(range, label);
    if (range.min < 0 || range.max < 0) {
      errors.push(`${label}: must be >= 0`);
    }
  };

  if (config.imageSize.width <= 0 || config.imageSize.height <= 0) {
    errors.push("Image size must be positive.");
  }

  checkNonNegative(config.shapeRanges.circle.radius, "Circle radius");
  checkNonNegative(config.shapeRanges.ellipse.rx, "Ellipse rx");
  checkNonNegative(config.shapeRanges.ellipse.ry, "Ellipse ry");
  checkRange(config.shapeRanges.ellipse.rotationDeg, "Ellipse rotation");
  checkNonNegative(config.shapeRanges.line.length, "Line length");
  checkNonNegative(config.shapeRanges.line.thickness, "Line thickness");
  checkRange(config.shapeRanges.line.angleDeg, "Line angle");
  checkNonNegative(config.shapeRanges.bow.radius, "Bow radius");
  checkNonNegative(config.shapeRanges.bow.arcDeg, "Bow arc");
  checkNonNegative(config.shapeRanges.bow.thickness, "Bow thickness");
  checkRange(config.shapeRanges.bow.rotationDeg, "Bow rotation");
  checkRange(config.positionRange.x, "Position X");
  checkRange(config.positionRange.y, "Position Y");
  checkRange(config.valueRanges.shape, "Shape value");
  if (config.compositeValueRanges) {
    checkRange(config.compositeValueRanges.primary, "Composite primary value");
    checkRange(config.compositeValueRanges.bow, "Composite bow value");
    checkRange(config.compositeValueRanges.line, "Composite line value");
  }
  checkRange(config.valueRanges.background, "Background value");
  checkRange(config.valueRanges.vail, "Vail value");
  if (config.compositeCountRanges) {
    checkRange(config.compositeCountRanges.primary, "Composite primary count");
    checkRange(config.compositeCountRanges.bow, "Composite bow count");
    checkRange(config.compositeCountRanges.line, "Composite line count");
  }
  checkRange(config.countRange, "Count");
  checkNonNegative(config.spacingRange, "Spacing");

  if (config.boundary.steepness <= 0) {
    errors.push("Boundary steepness must be > 0.");
  }

  if (config.countRange.min < 1) {
    errors.push("Count min must be >= 1.");
  }

  return errors;
}

function invertRange(range: RangeI32): RangeI32 {
  return {
    min: -range.max,
    max: -range.min,
  };
}
