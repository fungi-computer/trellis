import type { Story, StoryDefault } from "@ladle/react";
import { Workflows } from "./workflows-home.stories.js";
import { CanvasRead } from "./redesign-s1.stories.js";
export default { title: "Trellis" } satisfies StoryDefault;
export const ReadmeWorkflows: Story = () => <Workflows />;
ReadmeWorkflows.meta = {
  mockDate: "2026-12-05T09:20:00Z",
  width: 1280,
  readme: {
    height: 800,
    ready: ".trellis",
    clip: { x: 0, y: 0, width: 1280, height: 400 },
    files: ["apps/trellis/docs/media/editor-light.png"],
  },
};
export const ReadmeEditor: Story = () => <CanvasRead />;
ReadmeEditor.meta = {
  mockDate: "2026-12-05T09:20:00Z",
  width: 1280,
  readme: {
    height: 800,
    ready: ".react-flow__node",
    clip: { x: 0, y: 0, width: 1280, height: 250 },
    files: [
      "apps/trellis/docs/media/editor.png",
      "packages/oyster/docs/media/workflows-editor.png",
    ],
  },
};
