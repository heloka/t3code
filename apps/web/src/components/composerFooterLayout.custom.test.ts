import { describe, expect, it } from "vite-plus/test";

import { resolveRestingComposerControlsLayout } from "./composerFooterLayout";

describe("progressive composer controls (custom compact layout)", () => {
  const measurement = {
    gap: 4,
    naturalFixedWidth: 140,
    minimumFixedWidth: 80,
    blockWidths: [80, 140],
    iconOnlyBlockWidths: [40, 60],
    overflowWidth: 24,
  };

  it("keeps compact controls visible when the model label can shrink to fit them", () => {
    expect(resolveRestingComposerControlsLayout({ ...measurement, hostWidth: 210 })).toEqual({
      hiddenCount: 0,
      iconOnlyCount: 2,
      visible: true,
    });
  });
});
