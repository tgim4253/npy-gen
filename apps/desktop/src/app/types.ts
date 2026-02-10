export type ShapeType = "circle" | "ellipse" | "line" | "bow";
export type BoundaryFunction =
  | "tanh-sigmoid"
  | "hard-step"
  | "smoothstep"
  | "logistic";

export interface ImageSize {
  width: number;
  height: number;
}

export interface BoundaryConfig {
  function: BoundaryFunction;
  steepness: number;
}

export interface Point {
  x: number;
  y: number;
}

export type ShapeParams =
  | { type: "circle"; radius: number }
  | { type: "ellipse"; rx: number; ry: number; rotationDeg: number }
  | { type: "line"; thickness: number; angleDeg: number }
  | {
      type: "bow";
      radius: number;
      arcDeg: number;
      thickness: number;
      rotationDeg: number;
    };

export interface ShapeInstance {
  center: Point;
  params: ShapeParams;
  value: number;
  backgroundValue: number;
}

export interface GeneratorConfig {
  imageSize: ImageSize;
  vailValue: number;
  boundary: BoundaryConfig;
  shapes: ShapeInstance[];
}

export interface SampleMeta {
  shapes: ShapeInstance[];
  vailValue: number;
  boundary: BoundaryConfig;
  imageSize: ImageSize;
}

export interface PreviewResponse {
  pngBase64: string;
  rawValuesBase64: string;
  sampleMeta: SampleMeta;
}

export interface GenerateResponse {
  runDir: string;
  countSaved: number;
}

export interface Preset {
  id: string;
  name: string;
  config: GeneratorConfig;
}
