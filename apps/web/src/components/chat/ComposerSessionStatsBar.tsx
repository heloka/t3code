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
import { ComposerControl } from "./ComposerControl";
import { composerFloatingLayerProps } from "./composerEventScope";

type StatsRow = readonly [
  label: string,
  session: string | null,
  latest: string | null,
  hint?: string,
];

function StatsTable({
  rows,
  sessionLabel,
  compare,
}: {
  rows: readonly StatsRow[];
  sessionLabel?: string;
  compare: boolean;
}) {
  const gt = useGT();
  return (
    <table className="w-full border-separate border-spacing-x-0 border-spacing-y-1.5 text-xs">
      {sessionLabel !== undefined || compare ? (
        <thead>
          <tr className="text-muted-foreground">
            <td />
            <th scope="col" className="pb-1 ps-2 text-end font-medium">
              {sessionLabel ?? gt`Session`}
            </th>
            {compare ? (
              <th scope="col" className="pb-1 ps-2 text-end font-medium">
                {gt`Latest turn`}
              </th>
            ) : null}
          </tr>
        </thead>
      ) : null}
      <tbody>
        {rows.map(([label, session, latest, hint]) =>
          session !== null || (compare && latest !== null) ? (
            <tr key={label}>
              <th scope="row" className="text-start font-normal text-muted-foreground">
                {hint ? (
                  <SharedTooltipTrigger render={<span tabIndex={0} />} label={hint}>
                    {label}
                  </SharedTooltipTrigger>
                ) : (
                  label
                )}
              </th>
              <td className="ps-2 text-end font-medium tabular-nums">{session ?? gt`N/A`}</td>
              {compare ? (
                <td className="ps-2 text-end font-medium tabular-nums">{latest ?? gt`N/A`}</td>
              ) : null}
            </tr>
          ) : null,
        )}
      </tbody>
    </table>
  );
}

function StatsPopover({
  title,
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
  trigger: string;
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
        <span
          className={cn("truncate", collapseLabel && "@max-[34rem]/composer-surface:hidden")}
          data-composer-control-label
        >
          {trigger}
        </span>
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
            <PopoverTitle>{title}</PopoverTitle>
          </div>
          {total ? <span className="text-xs font-medium tabular-nums">{total}</span> : null}
          {badge ? <Badge variant="success">{badge}</Badge> : null}
        </div>
        {children}
      </PopoverPopup>
    </Popover>
  );
}

function StatsBreakdown({
  centered,
  ...props
}: Parameters<typeof StatsTable>[0] & { centered: boolean }) {
  const gt = useGT();
  if (!centered) return <StatsTable {...props} />;
  return (
    <>
      <StatsTable rows={props.rows} compare={false} />
      {props.compare ? (
        <details className="mt-1 border-t border-border pt-2 text-xs">
          <summary className="cursor-pointer text-muted-foreground">{gt`Latest turn`}</summary>
          <StatsTable
            compare={false}
            rows={props.rows.map<StatsRow>(([label, , latest, ...hint]) => [
              label,
              latest,
              null,
              ...hint,
            ])}
          />
        </details>
      ) : null}
    </>
  );
}

export function ComposerSessionStatsBar({
  enabled,
  centered = false,
  hasMoreHistory = false,
  providerTurns,
  turnItems,
}: {
  enabled?: boolean;
  centered?: boolean;
  hasMoreHistory?: boolean;
  providerTurns: Parameters<typeof deriveSessionStats>[0];
  turnItems: Parameters<typeof deriveSessionStats>[1];
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useFormattingLocale();
  const stats =
    enabled === false ? null : deriveSessionStats(providerTurns, turnItems, { hasMoreHistory });
  if (stats === null || stats.session.turnCount === 0) return null;

  const { session, latestTurn } = stats;
  const compare = session.turnCount > 1 && latestTurn !== null;
  const integer = new Intl.NumberFormat(locale);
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
  const formatRate = (value: number | null | undefined) =>
    value == null ? null : gt`${{ speed: decimal.format(value) }} tok/s`;
  const formatSeconds = (ms: number | null | undefined) =>
    ms == null ? null : gt`${{ seconds: decimal.format(ms / 1_000) }} s`;
  const formatElapsed = (ms: number | null | undefined) =>
    ms != null && ms >= 60_000 ? formatDuration(ms, m) : formatSeconds(ms);
  const formatFirstTokenLatency = (ms: number | null | undefined) =>
    ms != null && ms < 1_000 ? gt`${{ milliseconds: integer.format(ms) }} ms` : formatElapsed(ms);
  const formatTurnsAndSteps = (turns: number, steps: number) => {
    const turnCount = integer.format(turns);
    const stepCount = integer.format(steps);
    return gt`${plural({ turns }, { one: part`${{ turnCount }} turn`, other: part`${{ turnCount }} turns` })} ${plural({ steps }, { one: part`${{ stepCount }} step`, other: part`${{ stepCount }} steps` })}`;
  };

  const turnsAndSteps = formatTurnsAndSteps(session.turnCount, session.stepCount);
  const compactSpeed =
    session.tokensPerSecond === null
      ? null
      : session.tokensPerSecond >= 10
        ? integer.format(Math.round(session.tokensPerSecond))
        : decimal.format(session.tokensPerSecond);
  const overviewLabel =
    compactSpeed !== null
      ? gt`${{ speed: compactSpeed }} tok/s`
      : session.firstTokenLatencyMs !== null
        ? gt`Speed`
        : null;
  const cacheHit = formatPercent(session.cacheHitRate);
  const compactCacheHit = formatWholePercent(session.cacheHitRate);
  const totalTokens = formatTokens(session.totalTokens);
  const compactTotalTokens = centered ? null : formatCompactTokens(session.totalTokens);
  const tokenRows: StatsRow[] = [
    [
      gt`Uncached input`,
      formatTokens(session.uncachedInputTokens),
      formatTokens(latestTurn?.uncachedInputTokens),
    ],
    [
      gt`Input tokens`,
      session.uncachedInputTokens === null ? formatTokens(session.inputTokens) : null,
      latestTurn?.uncachedInputTokens === null ? formatTokens(latestTurn.inputTokens) : null,
    ],
    [
      gt`Cache read`,
      formatTokens(session.cachedInputTokens),
      formatTokens(latestTurn?.cachedInputTokens),
    ],
    [
      gt`Cache write`,
      (session.cacheCreationTokens ?? 0) > 0 || (latestTurn?.cacheCreationTokens ?? 0) > 0
        ? formatTokens(session.cacheCreationTokens)
        : null,
      (session.cacheCreationTokens ?? 0) > 0 || (latestTurn?.cacheCreationTokens ?? 0) > 0
        ? formatTokens(latestTurn?.cacheCreationTokens)
        : null,
    ],
    [gt`Cache hit rate`, cacheHit, formatPercent(latestTurn?.cacheHitRate)],
    [gt`Output tokens`, formatTokens(session.outputTokens), formatTokens(latestTurn?.outputTokens)],
    [
      gt`Reasoning tokens`,
      formatTokens(session.reasoningTokens),
      formatTokens(latestTurn?.reasoningTokens),
    ],
    [gt`Total tokens`, centered ? null : totalTokens, formatTokens(latestTurn?.totalTokens)],
  ];
  const hasTokenStats = tokenRows.some(
    ([, sessionValue, latestValue]) => sessionValue !== null || (compare && latestValue !== null),
  );
  const tokensLabel =
    centered && compactCacheHit !== null
      ? gt`Cache hit ${{ cacheHit: compactCacheHit }}`
      : compactTotalTokens === null
        ? gt`Tokens & cache`
        : compactCacheHit === null
          ? compactTotalTokens
          : gt`${{ totalTokens: compactTotalTokens }} · Cache ${{ cacheHit: compactCacheHit }}`;

  if (overviewLabel === null && !hasTokenStats) return null;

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
          align="start"
          label={centered ? overviewLabel : undefined}
          icon={centered ? <GaugeIcon aria-hidden="true" /> : undefined}
          trigger={overviewLabel}
        >
          <StatsBreakdown
            centered={centered}
            compare={compare}
            rows={[
              [
                centered ? gt`Average TTFT` : gt`Time to first token`,
                formatFirstTokenLatency(session.firstTokenLatencyMs) ?? gt`N/A`,
                formatFirstTokenLatency(latestTurn?.firstTokenLatencyMs),
                gt`Time from turn start to the first streamed reasoning or reply.`,
              ],
              [
                gt`Effective output rate`,
                formatRate(session.tokensPerSecond),
                formatRate(latestTurn?.tokensPerSecond),
                gt`Output tokens per second across completed turns, measuring pure decode speed (first token to last token per step), excluding time to first token, tool execution, and time waiting for your approval or answer.`,
              ],
              [
                gt`Model time`,
                formatElapsed(session.modelTimeMs),
                formatElapsed(latestTurn?.modelTimeMs),
                gt`Estimated active time outside tool execution.`,
              ],
              [
                gt`Tool execution`,
                formatElapsed(session.toolTimeMs),
                formatElapsed(latestTurn?.toolTimeMs),
              ],
              [
                gt`Turns and steps`,
                turnsAndSteps,
                latestTurn && formatTurnsAndSteps(latestTurn.turnCount, latestTurn.stepCount),
              ],
            ]}
          />
        </StatsPopover>
      ) : null}
      {hasTokenStats ? (
        <StatsPopover
          title={tokenTitle}
          align="end"
          badge={centered ? null : cacheBadge}
          total={centered && totalTokens !== null ? gt`${{ count: totalTokens }} tok` : null}
          label={tokensLabel}
          icon={centered ? <DatabaseIcon aria-hidden="true" /> : undefined}
          collapseLabel={centered}
          trigger={
            centered && compactCacheHit !== null
              ? compactCacheHit
              : compactTotalTokens === null || compactCacheHit === null
                ? tokensLabel
                : [compactTotalTokens, compactCacheHit].join(" · ")
          }
        >
          <StatsBreakdown
            centered={centered}
            rows={tokenRows}
            sessionLabel={gt`Session total`}
            compare={compare}
          />
        </StatsPopover>
      ) : null}
    </div>
  );
}
