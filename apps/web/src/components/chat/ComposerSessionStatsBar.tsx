import type { ThreadStructure } from "@t3tools/client-runtime/state/models";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useThreadStructureValue } from "~/state/entities";
import { deriveSessionStats } from "@t3tools/client-runtime/state/session-stats";
import { formatDuration } from "@t3tools/shared/orchestrationTimingCopy";
import { part, plural, useGT, useMessages } from "gt-react";
import { DatabaseIcon, GaugeIcon } from "lucide-react";
import type { ReactNode } from "react";

import { useFormattingLocale } from "~/i18n/I18nProvider";
import { cn } from "~/lib/utils";

import { Badge } from "../ui/badge";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../ui/popover";
import { ComposerMetricPlaceholder } from "./ComposerMetricPlaceholder";
import { ComposerControl } from "./ComposerControl";
import { composerFloatingLayerProps } from "./composerEventScope";

type StatsRow = readonly [label: string, value: string | null, hint?: string];

function StatsTable({ rows }: { rows: readonly StatsRow[] }) {
  return (
    <table className="w-full border-separate border-spacing-x-0 border-spacing-y-1.5 text-xs">
      <tbody>
        {rows.map(([label, value, hint]) =>
          value !== null ? (
            <tr key={label}>
              <th scope="row" className="text-start font-normal text-muted-foreground">
                {hint ? (
                  <SharedTooltipTrigger
                    render={
                      <span
                        tabIndex={0}
                        className="underline decoration-dotted underline-offset-3"
                      />
                    }
                    label={hint}
                  >
                    {label}
                  </SharedTooltipTrigger>
                ) : (
                  label
                )}
              </th>
              <td className="ps-2 text-end font-medium tabular-nums">{value}</td>
            </tr>
          ) : null,
        )}
      </tbody>
    </table>
  );
}

function StatsPopover({
  title,
  hint,
  trigger,
  align,
  label,
  badge,
  total,
  icon,
  collapseLabel = false,
  children,
}: {
  title: string;
  hint: string;
  trigger: string | null;
  align: "start" | "end";
  label?: string | undefined;
  badge?: string | null;
  total?: string | null;
  icon?: ReactNode;
  collapseLabel?: boolean;
  children: ReactNode;
}) {
  return (
    <Popover>
      <PopoverTrigger
        openOnHover
        render={
          <ComposerControl
            size="xs"
            data-composer-context-control
            data-composer-stats-control
            {...(label === undefined ? {} : { "aria-label": label })}
            className="min-w-0 shrink-0 tabular-nums @max-sm/composer-surface:shrink"
          />
        }
      >
        {icon}
        {trigger !== null ? (
          <span
            className={cn("truncate", collapseLabel && "@max-[34rem]/composer-surface:hidden")}
            data-composer-control-label
          >
            {trigger}
          </span>
        ) : null}
      </PopoverTrigger>
      <PopoverPopup {...composerFloatingLayerProps} side="top" align={align} width="md">
        <div
          className={cn(
            "mb-1 flex items-center justify-between gap-2",
            icon && "border-b border-border pb-2",
          )}
        >
          <div className="flex items-center gap-1.5">
            {icon ? (
              <span aria-hidden="true" className="[&_svg]:size-3.5">
                {icon}
              </span>
            ) : null}
            <PopoverTitle>
              {hint ? (
                <SharedTooltipTrigger render={<span tabIndex={0} />} label={hint}>
                  {title}
                </SharedTooltipTrigger>
              ) : (
                title
              )}
            </PopoverTitle>
          </div>
          {total ? <span className="text-xs font-medium tabular-nums">{total}</span> : null}
          {badge ? <Badge variant="success">{badge}</Badge> : null}
        </div>
        {children}
      </PopoverPopup>
    </Popover>
  );
}

const selectTurnItems = (structure: ThreadStructure | null) => structure?.turnItems;

export function ComposerSessionStatsBar({
  enabled,
  centered = false,
  hasMoreHistory = false,
  providerTurns,
  turnItems,
  threadRef,
}: {
  enabled?: boolean;
  centered?: boolean;
  hasMoreHistory?: boolean;
  providerTurns: Parameters<typeof deriveSessionStats>[0];
  turnItems?: Parameters<typeof deriveSessionStats>[1];
  threadRef?: ScopedThreadRef | null;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useFormattingLocale();
  const rows = useThreadStructureValue(
    enabled === false ? null : (threadRef ?? null),
    selectTurnItems,
  );
  const session =
    enabled === false
      ? null
      : deriveSessionStats(providerTurns, turnItems ?? rows ?? [], { hasMoreHistory });
  if (session === null || (!centered && session.turnCount === 0)) return null;

  const integer = new Intl.NumberFormat(locale, { maximumFractionDigits: 0 });
  const compactTokens = new Intl.NumberFormat("en", {
    notation: "compact",
    maximumFractionDigits: 1,
  });
  const decimal = new Intl.NumberFormat(locale, { maximumFractionDigits: 1 });
  const wholePercent = new Intl.NumberFormat(locale, {
    style: "percent",
    maximumFractionDigits: 0,
  });
  const percent = new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 1 });
  const formatTokens = (count: number | null | undefined) =>
    count == null ? null : integer.format(count);
  const formatCompactTokens = (count: number | null | undefined) =>
    count == null ? null : compactTokens.format(count);
  const formatPercent = (value: number | null | undefined) => {
    if (value == null) return null;
    const clamped = value < 100 ? Math.min(99.9, Math.round(value * 10) / 10) : 100;
    return percent.format(clamped / 100);
  };
  const formatWholePercent = (value: number | null | undefined) => {
    if (value == null) return null;
    const clamped = value < 100 ? Math.min(99, Math.round(value)) : 100;
    return wholePercent.format(clamped / 100);
  };
  const formatRate = (value: number | null) =>
    value === null ? null : gt`${{ speed: integer.format(value) }} tok/s`;
  const formatSeconds = (ms: number | null | undefined) =>
    ms == null ? null : gt`${{ seconds: decimal.format(ms / 1_000) }} s`;
  const formatElapsed = (ms: number | null | undefined) =>
    ms != null && ms >= 60_000 ? formatDuration(ms, m) : formatSeconds(ms);
  const formatFirstTokenLatency = (ms: number | null | undefined) =>
    ms != null && ms < 1_000 ? gt`${{ milliseconds: integer.format(ms) }} ms` : formatElapsed(ms);
  const completedTurns = session.completedTurnCount;
  const coverageHint = (hint: string, samples: number, turns = completedTurns) =>
    samples > 0 && samples < turns
      ? gt`${{ hint }} Based on ${{ sampled: integer.format(samples) }} of ${{ total: integer.format(turns) }} turns.`
      : hint;
  const formatTurnsAndSteps = (turns: number, steps: number) => {
    const turnCount = integer.format(turns);
    const stepCount = integer.format(steps);
    return gt`${plural({ turns }, { one: part`${{ turnCount }} turn`, other: part`${{ turnCount }} turns` })} ${plural({ steps }, { one: part`${{ stepCount }} step`, other: part`${{ stepCount }} steps` })}`;
  };

  const turnsAndSteps = formatTurnsAndSteps(session.turnCount, session.stepCount);
  const speed = formatRate(session.tokensPerSecond);
  const historyHint = hasMoreHistory ? gt`Based on loaded history.` : "";
  const overviewLabel =
    speed ??
    (session.effectiveTokensPerSecond !== null ||
    session.firstTokenLatencyMs !== null ||
    session.firstActivityLatencyMs !== null ||
    session.modelTimeMs !== null
      ? gt`Session overview`
      : null);
  const cacheHit = formatPercent(session.cacheHitRate);
  const compactCacheHit = formatWholePercent(session.cacheHitRate);
  const totalTokens = formatTokens(session.totalTokens);
  const compactTotalTokens = centered ? null : formatCompactTokens(session.totalTokens);
  const tokenRows: StatsRow[] = [
    [
      gt`Input tokens`,
      formatTokens(session.inputTokens),
      gt`Reported input includes cache reads and writes.`,
    ],
    [
      gt`Uncached input`,
      formatTokens(session.uncachedInputTokens),
      gt`Input after subtracting reported cache reads and writes.`,
    ],
    [gt`Cache read`, formatTokens(session.cachedInputTokens)],
    [
      gt`Cache write`,
      (session.cacheCreationTokens ?? 0) > 0 ? formatTokens(session.cacheCreationTokens) : null,
    ],
    [
      gt`Cache hit rate`,
      cacheHit,
      coverageHint(
        gt`Cache reads divided by input tokens across turns with valid cache counts.`,
        session.cacheSamples,
        session.turnCount,
      ),
    ],
    [gt`Output tokens`, formatTokens(session.outputTokens)],
    [
      gt`Reasoning tokens`,
      formatTokens(session.reasoningTokens),
      gt`Reasoning tokens are included in output totals.`,
    ],
    [gt`Total tokens`, centered ? null : totalTokens],
  ];
  const hasTokenStats = tokenRows.some(([, value]) => value !== null);
  const tokensLabel =
    centered && compactCacheHit !== null
      ? gt`Cache hit ${{ cacheHit: compactCacheHit }}`
      : compactTotalTokens === null
        ? gt`Tokens & cache`
        : compactCacheHit === null
          ? compactTotalTokens
          : gt`${{ totalTokens: compactTotalTokens }} · Cache ${{ cacheHit: compactCacheHit }}`;

  if (!centered && overviewLabel === null && !hasTokenStats) return null;

  const tokenTitle = gt`Tokens & cache`;
  const cacheBadge = cacheHit === null ? null : gt`Hit ${{ cacheHit }}`;

  return (
    <div
      data-slot="composer-stats-strip"
      className={cn(
        "flex min-w-0 shrink-0 items-center",
        centered ? "gap-1" : "@max-sm/composer-surface:shrink",
      )}
    >
      {centered ? null : (
        <span
          aria-hidden="true"
          className="mx-0.5 h-3 shrink-0 border-s border-border [[data-slot=composer-stats-strip]:first-child>&]:hidden"
          data-composer-context-control
        />
      )}
      {overviewLabel !== null ? (
        <StatsPopover
          title={gt`Session overview`}
          hint={historyHint}
          align="start"
          label={overviewLabel}
          icon={centered ? <GaugeIcon aria-hidden="true" /> : undefined}
          trigger={centered ? speed : (speed ?? gt`${{ speed: "–" }} tok/s`)}
        >
          <StatsTable
            rows={[
              [
                gt`First response (TTFT)`,
                formatFirstTokenLatency(session.firstTokenLatencyMs) ?? gt`N/A`,
                coverageHint(
                  gt`Average time from turn start to the first streamed content or tool signal seen by T3. Includes provider and transport latency.`,
                  session.firstTokenSamples,
                ),
              ],
              [
                gt`First activity (estimate)`,
                formatFirstTokenLatency(session.firstActivityLatencyMs),
                coverageHint(
                  gt`Uses timeline timestamps when a turn has no recorded TTFT.`,
                  session.firstActivitySamples,
                ),
              ],
              [
                gt`Streaming output rate`,
                speed ?? gt`N/A`,
                coverageHint(
                  speed === null
                    ? gt`No completed turn has enough timing and token data to calculate speed.`
                    : session.hasEstimatedSpeed
                      ? gt`Estimated from turn timelines. Waiting for a response can lower this rate.`
                      : gt`Reported output divided by captured streaming time. Buffered or missing stream events can affect this rate.`,
                  session.decodeSamples,
                ),
              ],
              [
                gt`Effective output rate`,
                formatRate(session.effectiveTokensPerSecond),
                coverageHint(
                  gt`Output tokens divided by total turn time, including waits and tools.`,
                  session.effectiveSamples,
                ),
              ],
              [
                gt`Time outside tools`,
                formatElapsed(session.modelTimeMs),
                gt`Estimated from completed turn timelines after excluding recorded tools, approvals and compaction.`,
              ],
              [gt`Tool execution`, formatElapsed(session.toolTimeMs)],
              [gt`Turns and steps`, turnsAndSteps],
            ]}
          />
        </StatsPopover>
      ) : centered ? (
        <ComposerMetricPlaceholder label={gt`Session overview`}>
          <GaugeIcon aria-hidden="true" />
        </ComposerMetricPlaceholder>
      ) : null}
      {hasTokenStats ? (
        <StatsPopover
          title={tokenTitle}
          hint={[
            historyHint,
            session.completeUsageTurnCount < session.turnCount
              ? gt`Some turns have incomplete token counts. Totals show reported usage.`
              : "",
            session.invalidCacheTurnCount > 0
              ? gt`Cache counts exceeding reported input were omitted.`
              : "",
          ]
            .filter(Boolean)
            .join(" ")}
          align="end"
          badge={centered ? null : cacheBadge}
          total={centered && totalTokens !== null ? gt`${{ count: totalTokens }} tok` : null}
          label={tokensLabel}
          icon={centered ? <DatabaseIcon aria-hidden="true" /> : undefined}
          collapseLabel={centered}
          trigger={
            centered
              ? compactCacheHit
              : compactTotalTokens === null || compactCacheHit === null
                ? tokensLabel
                : [compactTotalTokens, compactCacheHit].join(" · ")
          }
        >
          <StatsTable rows={tokenRows} />
        </StatsPopover>
      ) : centered ? (
        <ComposerMetricPlaceholder label={tokenTitle}>
          <DatabaseIcon aria-hidden="true" />
        </ComposerMetricPlaceholder>
      ) : null}
    </div>
  );
}
