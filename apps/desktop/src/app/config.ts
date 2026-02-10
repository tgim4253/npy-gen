import type { GeneratorConfig, Preset } from "./types";

export const defaultConfig: GeneratorConfig = {
  imageSize: {
    width: 64,
    height: 64,
  },
  vailValue: 11000000,
  boundary: {
    function: "tanh-sigmoid",
    steepness: 6,
  },
  shapes: [
    {
      center: { x: 32, y: 32 },
      params: { type: "circle", radius: 10 },
      value: -11000000,
      backgroundValue: 11000000,
    },
  ],
};

export const examplePresets: Preset[] = [
  {
    id: "example-circle",
    name: "Circle default",
    config: defaultConfig,
  },
  {
    id: "example-bow",
    name: "Bow default",
    config: {
      ...defaultConfig,
      shapes: [
        {
          center: { x: 32, y: 32 },
          params: {
            type: "bow",
            radius: 28,
            arcDeg: 160,
            thickness: 6,
            rotationDeg: 45,
          },
          value: -11000000,
          backgroundValue: 11000000,
        },
      ],
    },
  },
];
