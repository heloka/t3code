import type { ContextWindowSnapshot } from "@t3tools/client-runtime/state/context-window";
import { useGT } from "gt-react";

import { useFormattingLocale } from "../../i18n/I18nProvider";
import { cn } from "~/lib/utils";
import { formatContextWindowTokens } from "~/lib/contextWindow";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { composerFloatingLayerProps } from "./composerEventScope";

export function ComposerContextMeter({
  usage,
  showPercentage = false,
}: {
  readonly showPercentage?: boolean;
  readonly usage: Pick<ContextWindowSnapshot, "maxTokens" | "usedPercentage" | "usedTokens">;
}) {
  const used =
    usage.usedPercentage === null ? null : Math.max(0, Math.min(100, usage.usedPercentage));
  const gt = useGT();
  const formattingLocale = useFormattingLocale();
  const usedTokens = formatContextWindowTokens(usage.usedTokens, formattingLocale);
  const maxTokens = usage.maxTokens ?? null;
  const percentage =
    used === null
      ? null
      : new Intl.NumberFormat(formattingLocale, {
          style: "percent",
          maximumFractionDigits: 0,
        }).format(used / 100);
  const label =
    percentage !== null && maxTokens !== null
      ? gt`Context: ${{ usedTokens }} / ${{ limit: formatContextWindowTokens(maxTokens, formattingLocale) }} (${{ percentage }})`
      : gt`Context: ${{ usedTokens }} tokens used`;

  return (
    <Popover>
      <PopoverTrigger
        render={
          <button
            type="button"
            data-composer-context-meter
            aria-label={label}
            className={cn(
              "inline-flex h-6 shrink-0 cursor-pointer items-center justify-center rounded-md outline-none transition-colors hover:bg-muted-foreground/15 hover:shadow-xs focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
              showPercentage ? "gap-1 px-1.5 whitespace-nowrap tabular-nums" : "w-6",
            )}
          />
        }
      >
        <svg className="size-4 -rotate-90" viewBox="0 0 20 20" fill="none" aria-hidden="true">
          <circle cx="10" cy="10" r="8" strokeWidth="2.5" className="stroke-muted-foreground/35" />
          {used !== null && used > 0 ? (
            <circle
              cx="10"
              cy="10"
              r="8"
              pathLength="100"
              strokeWidth="2.5"
              strokeLinecap="round"
              strokeDasharray="100"
              strokeDashoffset={100 - used}
              className="stroke-info"
            />
          ) : null}
        </svg>
        {showPercentage && percentage !== null ? (
          <span data-composer-control-label>{percentage}</span>
        ) : null}
      </PopoverTrigger>
      <PopoverPopup
        {...composerFloatingLayerProps}
        side="top"
        align="end"
        tooltipStyle
        aria-label={gt`Context window`}
      >
        {label}
      </PopoverPopup>
    </Popover>
  );
}
