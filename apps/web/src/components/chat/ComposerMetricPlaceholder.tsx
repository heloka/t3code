import { useGT } from "gt-react";
import type { ReactNode } from "react";

import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { ComposerControl } from "./ComposerControl";
import { composerFloatingLayerProps } from "./composerEventScope";

export function ComposerMetricPlaceholder({
  label,
  children,
  usageLimits,
}: {
  label: string;
  children: ReactNode;
  usageLimits?: boolean;
}) {
  const gt = useGT();
  return (
    <Popover>
      <PopoverTrigger
        openOnHover
        render={
          <ComposerControl
            size="xs"
            aria-label={label}
            data-composer-context-control
            data-composer-stats-control
            data-composer-usage-limits-control={usageLimits}
          />
        }
      >
        {children}
      </PopoverTrigger>
      <PopoverPopup {...composerFloatingLayerProps} side="top" tooltipStyle aria-label={label}>
        {label} · {gt`Not available`}
      </PopoverPopup>
    </Popover>
  );
}
