import type { ContextWindowSnapshot } from "@t3tools/client-runtime/state/context-window";
import { useGT, useMessages } from "gt-react";

import { useFormattingLocale } from "../../i18n/I18nProvider";
import { useThreadVisibleTurnItems } from "~/state/entities";
import { cn } from "~/lib/utils";
import { formatContextWindowTokens } from "~/lib/contextWindow";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { formatContextWindowCompactionMessage } from "./compaction.logic";
import {
  type ContextBreakdown,
  type ContextBreakdownCategory,
  type ContextBreakdownThread,
  type ContextReferenceKind,
  deriveContextWindowBreakdown,
} from "./ComposerContextMeter.logic";
import { composerFloatingLayerProps } from "./composerEventScope";

const BREAKDOWN_SWATCH_CLASS: Record<ContextBreakdownCategory, string> = {
  user: "bg-blue-500/85 dark:bg-blue-400/85",
  assistant: "bg-teal-600/85 dark:bg-teal-400/85",
  tool_calls: "bg-violet-500/85 dark:bg-violet-400/85",
  tool_results: "bg-fuchsia-600/85 dark:bg-fuchsia-400/85",
  summaries: "bg-amber-600/85 dark:bg-amber-400/85",
  unattributed: "bg-muted-foreground/65",
};

export function ComposerContextMeter({
  usage,
  showPercentage = false,
  breakdownSource,
}: {
  readonly showPercentage?: boolean;
  readonly usage:
    | null
    | (Pick<ContextWindowSnapshot, "maxTokens" | "usedPercentage" | "usedTokens"> &
        Partial<Pick<ContextWindowSnapshot, "autoCompactThreshold" | "updatedAt">>);
  readonly breakdownSource?: ContextBreakdownThread | null;
}) {
  const gt = useGT();
  const formattingLocale = useFormattingLocale();
  const showDetails = usage !== null && (showPercentage || breakdownSource != null);
  const usedTokens = usage && formatContextWindowTokens(usage.usedTokens, formattingLocale);
  const maxTokens = usage?.maxTokens != null && usage.maxTokens > 0 ? usage.maxTokens : null;
  const used =
    maxTokens === null || usage?.usedPercentage == null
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
    usedTokens === null
      ? gt`Context window`
      : percentage !== null && maxTokens !== null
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
            data-context-level={
              used != null && used >= 80 ? (used >= 90 ? "error" : "warning") : undefined
            }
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
        tooltipStyle={!showDetails}
        width={showDetails ? "md" : "auto"}
        padding={showDetails ? "compact" : "default"}
        aria-label={gt`Context window`}
      >
        {usage === null ? (
          <>
            {label} · {gt`Not available`}
          </>
        ) : showDetails ? (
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

function ContextReferences({ breakdown }: { breakdown: ContextBreakdown }) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const referenceLabel = (kind: ContextReferenceKind): string => {
    switch (kind) {
      case "image":
        return gt`Image references`;
      case "file":
        return gt`File references`;
      case "terminal":
        return gt`Terminal selections`;
      case "element":
        return gt`Page elements`;
      case "preview-annotation":
        return gt`Preview annotations`;
      case "review-comment":
        return gt`Review comments`;
      case "mention":
        return gt`Mentions`;
      case "skill":
        return gt`Skill references`;
      case "thread":
        return gt`Thread references`;
      case "environment":
        return gt`Environment references`;
      case "response":
        return gt`Response references`;
      case "other":
        return gt`Other references`;
    }
  };
  const rows = [...breakdown.references].map(
    ([kind, count]) => [referenceLabel(kind), count] as const,
  );
  if (breakdown.attachmentCount > 0) rows.push([gt`Attachments`, breakdown.attachmentCount]);
  if (breakdown.omittedToolBodies > 0) {
    rows.push([gt`Tool entries with omitted text`, breakdown.omittedToolBodies]);
  }
  return (
    <details className="border-t border-border pt-1.5">
      <summary className="cursor-pointer font-medium">{gt`References & attachments`}</summary>
      <dl className="mt-1.5 grid grid-cols-[1fr_auto] gap-x-3 gap-y-1">
        {rows.map(([label, count]) => (
          <div key={label} className="contents">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="text-end tabular-nums">{count.toLocaleString(locale)}</dd>
          </div>
        ))}
      </dl>
    </details>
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
    Partial<Pick<ContextWindowSnapshot, "autoCompactThreshold" | "updatedAt">>;
  readonly maxTokens: number | null;
  readonly used: number | null;
  readonly percentage: string | null;
  readonly breakdownSource?: ContextBreakdownThread | null | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const formattingLocale = useFormattingLocale();
  const usedTokens = usage.usedTokens.toLocaleString(formattingLocale);
  const threshold = usage.autoCompactThreshold;
  const visibleTurnItems = useThreadVisibleTurnItems(breakdownSource?.threadRef ?? null);
  const breakdown = deriveContextWindowBreakdown(
    { ...usage, maxTokens },
    breakdownSource && { ...breakdownSource, visibleTurnItems },
  );
  const title = percentage === null ? gt`Context window` : gt`Context used ${{ percentage }}`;
  const hint = [
    breakdown
      ? breakdown.scaled
        ? gt`Visible text estimates were scaled to fit reported usage.`
        : gt`The total is reported. The split is estimated from visible text.`
      : "",
    breakdown?.hasMoreHistory ? gt`Based on loaded history.` : "",
    threshold != null && threshold > 0
      ? formatContextWindowCompactionMessage(threshold, m, formattingLocale)
      : "",
  ]
    .filter(Boolean)
    .join(" ");
  const categoryLabel = (category: ContextBreakdownCategory): string => {
    switch (category) {
      case "user":
        return gt`Your messages`;
      case "assistant":
        return gt`Assistant replies`;
      case "tool_calls":
        return gt`Tool calls`;
      case "tool_results":
        return gt`Visible tool results`;
      case "summaries":
        return gt`Context summaries`;
      case "unattributed":
        return gt`Unattributed context`;
    }
  };

  return (
    <div className="grid gap-2 py-1 text-xs">
      <div className="flex items-baseline justify-between gap-2">
        <span className="font-medium">
          {hint ? (
            <SharedTooltipTrigger render={<span tabIndex={0} />} label={hint}>
              {title}
            </SharedTooltipTrigger>
          ) : (
            title
          )}
        </span>
        {maxTokens !== null || breakdown !== null ? (
          <span className="shrink-0 text-muted-foreground tabular-nums">
            {breakdown === null
              ? formatContextWindowTokens(usage.usedTokens, formattingLocale)
              : usedTokens}
            {maxTokens !== null ? (
              <>
                {" "}
                /{" "}
                {breakdown === null
                  ? formatContextWindowTokens(maxTokens, formattingLocale)
                  : maxTokens.toLocaleString(formattingLocale)}
              </>
            ) : null}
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
                "h-full first:rounded-s-full last:rounded-e-full",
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
                  {segment.category === "unattributed" ? (
                    <SharedTooltipTrigger
                      render={<span tabIndex={0} />}
                      label={gt`The reported total minus visible estimates. This can include unloaded history, omitted tool results and hidden instructions.`}
                    >
                      {categoryLabel(segment.category)}
                    </SharedTooltipTrigger>
                  ) : (
                    categoryLabel(segment.category)
                  )}
                </dt>
                <dd className="text-end font-medium text-foreground tabular-nums">
                  {segment.tokens.toLocaleString(formattingLocale)}
                </dd>
              </div>
            ))}
          </dl>
          {breakdown.references.size > 0 ||
          breakdown.attachmentCount > 0 ||
          breakdown.omittedToolBodies > 0 ? (
            <ContextReferences breakdown={breakdown} />
          ) : null}
          {maxTokens !== null ? (
            <div className="flex items-baseline justify-between gap-2 border-t border-border pt-1.5 text-muted-foreground">
              <span>{gt({ context: "context window token count" })`Remaining`}</span>
              <span className="text-foreground tabular-nums">
                {Math.max(0, maxTokens - usage.usedTokens).toLocaleString(formattingLocale)}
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
    </div>
  );
}
