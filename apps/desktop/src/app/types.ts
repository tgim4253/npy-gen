export type ShapeType = "circle" | "ellipse" | "line" | "bow" | "composite";
export type PositionMode = "center-fixed" | "random-in-range";
export type DirectionMode = "random" | "horizontal" | "vertical" | "diagonal";
export type BoundaryFunction =
  | "tanh-sigmoid"
  | "hard-step"
  | "smoothstep"
  | "logistic";

export interface RangeF32 {
  min: number;
  max: number;
}

export interface RangeI32 {
  min: number;
  max: number;
}

export interface RangeU32 {
  min: number;
  max: number;
}

export interface ImageSize {
  width: number;
  height: number;
}

export interface CircleRange {
  radius: RangeF32;
}

export interface EllipseRange {
  rx: RangeF32;
  ry: RangeF32;
  rotationDeg: RangeF32;
}

export interface LineRange {
  length: RangeF32;
  thickness: RangeF32;
  angleDeg: RangeF32;
}

export interface BowRange {
  radius: RangeF32;
  arcDeg: RangeF32;
  thickness: RangeF32;
  rotationDeg: RangeF32;
}

export interface ShapeRanges {
  circle: CircleRange;
  ellipse: EllipseRange;
  line: LineRange;
  bow: BowRange;
}

export interface PositionRange {
  x: RangeF32;
  y: RangeF32;
}

export interface ValueRanges {
  shape: RangeI32;
  background: RangeI32;
  vail: RangeI32;
}

export interface CompositeValueRanges {
  primary: RangeI32;
  bow: RangeI32;
  line: RangeI32;
}

export interface CompositeCountRanges {
  primary: RangeU32;
  bow: RangeU32;
  line: RangeU32;
}

export interface BoundaryConfig {
  function: BoundaryFunction;
  steepness: number;
}

export interface GeneratorConfig {
  imageSize: ImageSize;
  shapeType: ShapeType;
  compositeMode: boolean;
  compositeValueRanges?: CompositeValueRanges;
  compositeCountRanges?: CompositeCountRanges;
  shapeRanges: ShapeRanges;
  positionMode: PositionMode;
  positionRange: PositionRange;
  valueRanges: ValueRanges;
  boundary: BoundaryConfig;
  countRange: RangeU32;
  spacingRange: RangeF32;
  directionMode: DirectionMode;
  seed?: number | null;
}

export interface Point {
  x: number;
  y: number;
}

export type ShapeParams =
  | { type: "circle"; radius: number }
  | { type: "ellipse"; rx: number; ry: number; rotationDeg: number }
  | { type: "line"; length: number; thickness: number; angleDeg: number }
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
}

export interface SampleMeta {
  seed: number;
  shapeType: ShapeType;
  instances: ShapeInstance[];
  backgroundValue: number;
  vailValue: number;
  boundary: BoundaryConfig;
  spacing: number[];
  directionDeg: number;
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
