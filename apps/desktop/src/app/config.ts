import type { GeneratorConfig, Preset } from "./types";

export const defaultConfig: GeneratorConfig = {
  imageSize: {
    width: 64,
    height: 64,
  },
  shapeType: "circle",
  compositeMode: false,
  compositeValueRanges: {
    primary: { min: -100000, max: -100000 },
    bow: { min: -100000, max: -100000 },
    line: { min: -100000, max: -100000 },
  },
  compositeCountRanges: {
    primary: { min: 1, max: 1 },
    bow: { min: 1, max: 1 },
    line: { min: 1, max: 1 },
  },
  shapeRanges: {
    circle: {
      radius: { min: 10, max: 18 },
    },
    ellipse: {
      rx: { min: 8, max: 16 },
      ry: { min: 5, max: 12 },
      rotationDeg: { min: -45, max: 45 },
    },
    line: {
      length: { min: 46, max: 54 },
      thickness: { min: 4, max: 10 },
      angleDeg: { min: 0, max: 180 },
    },
    bow: {
      radius: { min: 26, max: 60 },
      arcDeg: { min: 90, max: 220 },
      thickness: { min: 3, max: 9 },
      rotationDeg: { min: 0, max: 360 },
    },
  },
  positionMode: "center-fixed",
  positionRange: {
    x: { min: 0, max: 12 },
    y: { min: 0, max: 12 },
  },
  valueRanges: {
    shape: { min: -100000, max: -100000 },
    background: { min: 100000, max: 100000 },
    vail: { min: 0, max: 0 },
  },
  boundary: {
    function: "tanh-sigmoid",
    steepness: 6,
  },
  countRange: { min: 1, max: 2 },
  spacingRange: { min: 6, max: 18 },
  directionMode: "random",
  seed: null,
};

export const examplePresets: Preset[] = [
  {
    id: "example-circle-chain",
    name: "Circle Chain",
    config: {
      ...defaultConfig,
      shapeType: "circle",
      countRange: { min: 2, max: 3 },
      spacingRange: { min: 8, max: 14 },
      directionMode: "horizontal",
      valueRanges: {
        shape: { min: -180000, max: -180000 },
        background: { min: 180000, max: 180000 },
        vail: { min: 0, max: 0 },
      },
    },
  },
  {
    id: "example-ellipse-swarm",
    name: "Ellipse Drift",
    config: {
      ...defaultConfig,
      shapeType: "ellipse",
      positionMode: "random-in-range",
      countRange: { min: 1, max: 2 },
      directionMode: "diagonal",
      boundary: { function: "smoothstep", steepness: 4 },
      valueRanges: {
        shape: { min: -140000, max: -140000 },
        background: { min: 140000, max: 140000 },
        vail: { min: 0, max: 0 },
      },
    },
  },
  {
    id: "example-bow-arc",
    name: "Bow Arc",
    config: {
      ...defaultConfig,
      shapeType: "bow",
      countRange: { min: 1, max: 1 },
      boundary: { function: "logistic", steepness: 5 },
      valueRanges: {
        shape: { min: -160000, max: -160000 },
        background: { min: 160000, max: 160000 },
        vail: { min: 0, max: 0 },
      },
    },
  },
];
