import type { GeneratorConfig, Preset } from "./types";

export const defaultConfig: GeneratorConfig = {
  imageSize: {
    width: 64,
    height: 64,
  },
  shapeType: "circle",
  compositeMode: false,
  compositeValueRanges: {
    primary: { min: -11000000, max: -11000000 },
    bow: { min: -11000000, max: -11000000 },
    line: { min: -11000000, max: -11000000 },
  },
  compositeCountRanges: {
    primary: { min: 1, max: 1 },
    bow: { min: 1, max: 1 },
    line: { min: 1, max: 1 },
  },
  shapeRanges: {
    circle: {
      radius: { min: 2.5, max: 10 },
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
    shape: { min: -11000000, max: -11000000 },
    background: { min: 11000000, max: 11000000 },
    vail: { min: 11000000, max: 11000000 },
  },
  boundary: {
    function: "tanh-sigmoid",
    steepness: 6,
  },
  countRange: { min: 1, max: 1 },
  spacingRange: { min: 6, max: 18 },
  directionMode: "random",
  seed: null,
};

export const examplePresets: Preset[] = [
  {
    id: "example-circle-chain",
    name: "Circle default",
    config: {
      ...defaultConfig,
      shapeType: "circle",
      countRange: { min: 1, max: 1 },
      spacingRange: { min: 8, max: 14 },
      directionMode: "horizontal",
      valueRanges: {
        shape: { min: -11000000, max: -11000000 },
        background: { min: 11000000, max: 11000000 },
        vail: { min: 0, max: 0 },
      },
    },
  },
  {
    id: "trans1-circle-chain",
    name: "Circle trans1",
    config: {
      ...defaultConfig,
      shapeType: "circle",
      countRange: { min: 1, max: 1 },
      spacingRange: { min: 8, max: 14 },
      shapeRanges: {
        ...defaultConfig.shapeRanges,
        circle: {
          radius: { min: 5, max: 5 },
        },
      },
      directionMode: "horizontal",
      valueRanges: {
        shape: { min: -4000000, max: -4000000 },
        background: { min: 4000000, max: 4000000 },
        vail: { min: 0, max: 0 },
      },
    },
  },
  {
    id: "trans2-circle-chain",
    name: "Circle trans2",
    config: {
      ...defaultConfig,
      shapeType: "circle",
      countRange: { min: 1, max: 1 },
      spacingRange: { min: 8, max: 14 },
      shapeRanges: {
        ...defaultConfig.shapeRanges,
        circle: {
          radius: { min: 5, max: 5 },
        },
      },
      directionMode: "horizontal",
      valueRanges: {
        shape: { min: -4000000, max: -4000000 },
        background: { min: 11000000, max: 11000000 },
        vail: { min: 0, max: 0 },
      },
    },
  },
  {
    id: "trans3-circle-chain",
    name: "Circle trans3",
    config: {
      ...defaultConfig,
      shapeType: "circle",
      shapeRanges: {
        ...defaultConfig.shapeRanges,
        circle: {
          radius: { min: 5, max: 5 },
        },
      },
      countRange: { min: 1, max: 1 },
      spacingRange: { min: 8, max: 14 },
      directionMode: "horizontal",
      valueRanges: {
        shape: { min: -11000000, max: -11000000 },
        background: { min: 4000000, max: 4000000 },
        vail: { min: 0, max: 0 },
      },
    },
  },
  {
    id: "trans-pos-circle-chain",
    name: "Circle pos trans",
    config: {
      ...defaultConfig,
      shapeType: "circle",
      countRange: { min: 1, max: 1 },
      spacingRange: { min: 8, max: 14 },
      shapeRanges: {
        ...defaultConfig.shapeRanges,
        circle: {
          radius: { min: 5, max: 5 },
        },
      },
      directionMode: "horizontal",
      valueRanges: {
        shape: { min: -11000000, max: -11000000 },
        background: { min: 11000000, max: 11000000 },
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
      countRange: { min: 1, max: 2 },
      boundary: { function: "logistic", steepness: 5 },
      positionRange: {
        x: { min: -20, max: 0 },
        y: { min: -20, max: 0 },
      },
      shapeRanges: {
        ...defaultConfig.shapeRanges,
        bow: {
          radius: { min: 20, max: 20 },
          arcDeg: { min: 90, max: 220 },
          thickness: { min: 3, max: 9 },
          rotationDeg: { min: 0, max: 360 },
        },
      },
    },
  },
];
