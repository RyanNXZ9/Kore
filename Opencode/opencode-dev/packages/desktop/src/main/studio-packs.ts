const react = ["react@18.3.1", "react-dom@18.3.1"]
export const packs: Record<string, string[]> = {
  marp: ["@marp-team/marp-cli@4.5.1"],
  slidev: ["@slidev/cli@53.4.0", "@slidev/theme-default@0.25.0"],
  remotion: ["remotion@4.0.550", "@remotion/cli@4.0.550", ...react],
  motion: [
    "@motion-canvas/player@3.17.2",
    "@motion-canvas/core@3.17.2",
    "@motion-canvas/2d@3.17.2",
    "@motion-canvas/ui@3.17.2",
    "@motion-canvas/vite-plugin@3.17.2",
    "vite@5.4.21",
  ],
  fabric: ["fabric@7.4.0", "vite@6.4.1"],
  excalidraw: ["@excalidraw/excalidraw@0.18.1", "vite@6.4.1", ...react],
}
