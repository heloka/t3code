import type { ContextWindowSnapshot } from "@t3tools/client-runtime/state/context-window";
import { useGT, useMessages } from "gt-react";

import { useFormattingLocale } from "../../i18n/I18nProvider";
import { cn } from "~/lib/utils";
import { formatContextWindowTokens } from "~/lib/contextWindow";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { formatContextWindowCompactionMessage } from "./compaction.logic";
import {
  type ContextBreakdownCategory,
  type ContextBreakdownSource,
  deriveContextWindowBreakdown,
} from "./ComposerContextMeter.logic";
import { composerFloatingLayerProps } from "./composerEventScope";

const BREAKDOWN_SWATCH_CLASS: Record<ContextBreakdownCategory, string> = {
  system: "bg-muted-foreground/75",
  tools: "bg-violet-500/80 dark:bg-violet-400/80",
  system_and_tools: "bg-violet-500/80 dark:bg-violet-400/80",
  messages: "bg-blue-500/85 dark:bg-blue-400/85",
};

export function ComposerContextMeter({
  usage,
  showPercentage = false,
  breakdownSource,
}: {
  readonly showPercentage?: boolean;
  readonly usage: Pick<ContextWindowSnapshot, "maxTokens" | "usedPercentage" | "usedTokens"> &
    Partial<Pick<ContextWindowSnapshot, "autoCompactThreshold">>;
  readonly breakdownSource?: ContextBreakdownSource | null;
}) {
  const gt = useGT();
  const formattingLocale = useFormattingLocale();
  const usedTokens = formatContextWindowTokens(usage.usedTokens, formattingLocale);
  const maxTokens = usage.maxTokens != null && usage.maxTokens > 0 ? usage.maxTokens : null;
  const used =
    maxTokens === null || usage.usedPercentage === null
      ? null
      : Math.max(0, Math.min(100, usage.usedPercentage));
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
        openOnHover={showPercentage}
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
              className={showPercentage ? "stroke-muted-foreground" : "stroke-info"}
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
        align={showPercentage ? "center" : "end"}
        tooltipStyle={!showPercentage}
        width={showPercentage ? "sm" : "auto"}
        padding={showPercentage ? "compact" : "default"}
        aria-label={gt`Context window`}
      >
        {showPercentage ? (
          <ContextWindowDetails
            usage={usage}
            maxTokens={maxTokens}
            used={used}
            percentage={percentage}
            breakdownSource={breakdownSource}
          />
        ) : (
          label
        )}
      </PopoverPopup>
    </Popover>
  );
}

function ContextWindowDetails({
  usage,
  maxTokens,
  used,
  percentage,
  breakdownSource,
}: {
  readonly usage: Pick<ContextWindowSnapshot, "usedTokens"> &
    Partial<Pick<ContextWindowSnapshot, "autoCompactThreshold">>;
  readonly maxTokens: number | null;
  readonly used: number | null;
  readonly percentage: string | null;
  readonly breakdownSource?: ContextBreakdownSource | null | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const formattingLocale = useFormattingLocale();
  const usedTokens = usage.usedTokens.toLocaleString(formattingLocale);
  const threshold = usage.autoCompactThreshold;
  const breakdown = deriveContextWindowBreakdown(
    { usedTokens: usage.usedTokens, maxTokens },
    breakdownSource,
  );
  const categoryLabel = (category: ContextBreakdownCategory): string => {
    switch (category) {
      case "system":
        return gt`System & definitions`;
      case "tools":
        return gt`Tool calls & outputs`;
      case "system_and_tools":
        return gt`System & tool context`;
      case "messages":
        return gt`Conversation messages`;
    }
  };

  return (
    <div className="grid gap-2 py-1 text-xs">
      <div className="flex items-baseline justify-between gap-2">
        <span className="font-medium">
          {percentage === null ? gt`Context window` : gt`Context used ${{ percentage }}`}
        </span>
        {maxTokens !== null ? (
          <span className="shrink-0 text-muted-foreground tabular-nums">
            {formatContextWindowTokens(usage.usedTokens, formattingLocale)} /{" "}
            {formatContextWindowTokens(maxTokens, formattingLocale)}
          </span>
        ) : null}
      </div>
      {breakdown !== null ? (
        <div
          aria-hidden="true"
          className="flex h-1.5 overflow-hidden rounded-full bg-muted-foreground/20"
        >
          {breakdown.segments.map((segment, index) => (
            <div
              key={segment.category}
              className={cn(
                "h-full min-w-[2px] first:rounded-s-full last:rounded-e-full",
                index > 0 && "ms-px",
                BREAKDOWN_SWATCH_CLASS[segment.category],
              )}
              style={{ width: `${segment.shareOfWindow}%` }}
            />
          ))}
        </div>
      ) : used !== null ? (
        <div
          aria-hidden="true"
          className="h-1.5 overflow-hidden rounded-full bg-muted-foreground/20"
        >
          <div className="h-full rounded-full bg-muted-foreground" style={{ width: `${used}%` }} />
        </div>
      ) : null}
      {breakdown !== null ? (
        <>
          <dl className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1.5 text-muted-foreground">
            {breakdown.segments.map((segment) => (
              <div key={segment.category} className="contents">
                <dt className="flex items-center gap-2">
                  <span
                    aria-hidden="true"
                    className={cn(
                      "size-2 shrink-0 rounded-xs",
                      BREAKDOWN_SWATCH_CLASS[segment.category],
                    )}
                  />
                  {categoryLabel(segment.category)}
                </dt>
                <dd className="text-end font-medium text-foreground tabular-nums">
                  {formatContextWindowTokens(segment.tokens, formattingLocale)}
                </dd>
              </div>
            ))}
          </dl>
          {maxTokens !== null ? (
            <div className="flex items-baseline justify-between gap-2 border-t border-border pt-1.5 text-muted-foreground">
              <span>{gt({ context: "context window token count" })`Remaining`}</span>
              <span className="text-foreground tabular-nums">
                {formatContextWindowTokens(
                  Math.max(0, maxTokens - usage.usedTokens),
                  formattingLocale,
                )}
              </span>
            </div>
          ) : null}
        </>
      ) : maxTokens !== null ? (
        <dl className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1 text-muted-foreground">
          <dt className="flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="size-1.5 shrink-0 rounded-full bg-muted-foreground"
            />
            {gt({ context: "context window token count" })`Used`}
          </dt>
          <dd className="text-end text-foreground tabular-nums">{usedTokens}</dd>
          <dt className="flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="size-1.5 shrink-0 rounded-full bg-muted-foreground/20"
            />
            {gt({ context: "context window token count" })`Remaining`}
          </dt>
          <dd className="text-end text-foreground tabular-nums">
            {Math.max(0, maxTokens - usage.usedTokens).toLocaleString(formattingLocale)}
          </dd>
          <dt className="ps-3">{gt({ context: "context window token count" })`Limit`}</dt>
          <dd className="text-end text-foreground tabular-nums">
            {maxTokens.toLocaleString(formattingLocale)}
          </dd>
        </dl>
      ) : (
        <span className="text-muted-foreground">{gt`${{ usedTokens }} tokens used`}</span>
      )}
      {threshold != null && threshold > 0 ? (
        <span className="text-muted-foreground">
          {formatContextWindowCompactionMessage(threshold, m, formattingLocale)}
        </span>
      ) : null}
    </div>
  );
}
