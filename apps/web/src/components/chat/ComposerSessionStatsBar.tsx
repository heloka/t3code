import { deriveSessionStats } from "@t3tools/client-runtime/state/session-stats";
import { part, plural, useGT } from "gt-react";
import { DatabaseIcon, GaugeIcon } from "lucide-react";
import type { ReactNode } from "react";

import { useFormattingLocale } from "~/i18n/I18nProvider";
import { cn } from "~/lib/utils";

import { Badge } from "../ui/badge";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../ui/popover";
import { ComposerControl } from "./ComposerControl";
import { composerFloatingLayerProps } from "./composerEventScope";

type StatsRow = readonly [label: string, session: string | null, latest: string | null];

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
        {rows.map(([label, session, latest]) =>
          session !== null || (compare && latest !== null) ? (
            <tr key={label}>
              <th scope="row" className="text-start font-normal text-muted-foreground">
                {label}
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
  icon,
  className,
  children,
}: {
  title: string;
  trigger: string;
  align: "start" | "end";
  label?: string | undefined;
  badge?: string | null;
  icon?: ReactNode;
  className?: string | undefined;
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
            className={cn(
              "min-w-0 shrink-0 tabular-nums @max-sm/composer-surface:shrink",
              className,
            )}
          />
        }
      >
        {icon}
        <span className="truncate" data-composer-control-label>
          {trigger}
        </span>
      </PopoverTrigger>
      <PopoverPopup {...composerFloatingLayerProps} side="top" align={align} width="md">
        <div className="mb-1 flex items-center justify-between gap-2">
          <PopoverTitle>{title}</PopoverTitle>
          {badge ? <Badge variant="success">{badge}</Badge> : null}
        </div>
        {children}
      </PopoverPopup>
    </Popover>
  );
}

export function ComposerSessionStatsBar({
  enabled,
  centered = false,
  providerTurns,
  turnItems,
}: {
  enabled?: boolean;
  centered?: boolean;
  providerTurns: Parameters<typeof deriveSessionStats>[0];
  turnItems: Parameters<typeof deriveSessionStats>[1];
}) {
  const gt = useGT();
  const locale = useFormattingLocale();
  const stats = enabled === false ? null : deriveSessionStats(providerTurns, turnItems);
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
  const formatPercent = (value: number | null | undefined) =>
    value == null ? null : percent.format(value / 100);
  const formatWholePercent = (value: number | null | undefined) =>
    value == null ? null : wholePercent.format(value / 100);
  const formatRate = (value: number | null | undefined) =>
    value == null ? null : gt`${{ rate: decimal.format(value) }} /s`;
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
  const overviewLabel = compactSpeed === null ? null : gt`${{ speed: compactSpeed }} tok/s`;
  const cacheHit = formatPercent(session.cacheHitRate);
  const compactCacheHit = formatWholePercent(session.cacheHitRate);
  const totalTokens = formatTokens(session.totalTokens);
  const compactTotalTokens = centered ? null : formatCompactTokens(session.totalTokens);
  const tokenRows: StatsRow[] = [
    [gt`Total tokens`, totalTokens, formatTokens(latestTurn?.totalTokens)],
    [
      gt`Cache read`,
      formatTokens(session.cachedInputTokens),
      formatTokens(latestTurn?.cachedInputTokens),
    ],
    [gt`Cache hit rate`, cacheHit, formatPercent(latestTurn?.cacheHitRate)],
    [
      gt`Cache write`,
      formatTokens(session.cacheCreationTokens),
      formatTokens(latestTurn?.cacheCreationTokens),
    ],
    [gt`Input tokens`, formatTokens(session.inputTokens), formatTokens(latestTurn?.inputTokens)],
    [gt`Output tokens`, formatTokens(session.outputTokens), formatTokens(latestTurn?.outputTokens)],
    [
      gt`Reasoning tokens`,
      formatTokens(session.reasoningTokens),
      formatTokens(latestTurn?.reasoningTokens),
    ],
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

  const combinedOverview = centered && overviewLabel !== null && hasTokenStats;
  const tokenTitle = gt`Tokens & cache`;
  const cacheBadge = cacheHit === null ? null : gt`Hit ${{ cacheHit }}`;
  const tokenTable = (
    <StatsTable rows={tokenRows} sessionLabel={gt`Session total`} compare={compare} />
  );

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
          className="mx-0.5 h-3 shrink-0 border-s border-border"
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
          <StatsTable
            compare={compare}
            rows={[
              [
                gt`Turns and steps`,
                turnsAndSteps,
                latestTurn && formatTurnsAndSteps(latestTurn.turnCount, latestTurn.stepCount),
              ],
              [
                gt`Average rate`,
                formatRate(session.tokensPerSecond),
                formatRate(latestTurn?.tokensPerSecond),
              ],
              [
                gt`Model thinking`,
                formatPercent(session.modelThinkingPercent),
                formatPercent(latestTurn?.modelThinkingPercent),
              ],
              [
                gt`Tool execution`,
                formatPercent(session.toolExecutionPercent),
                formatPercent(latestTurn?.toolExecutionPercent),
              ],
            ]}
          />
          {combinedOverview ? (
            <section className="mt-2 border-t border-border pt-3">
              <div className="mb-1 flex items-center justify-between gap-2">
                <h3 className="text-sm leading-none font-semibold">{tokenTitle}</h3>
                {cacheBadge ? <Badge variant="success">{cacheBadge}</Badge> : null}
              </div>
              {tokenTable}
            </section>
          ) : null}
        </StatsPopover>
      ) : null}
      {hasTokenStats ? (
        <StatsPopover
          title={tokenTitle}
          align="end"
          badge={cacheBadge}
          label={tokensLabel}
          icon={centered ? <DatabaseIcon aria-hidden="true" /> : undefined}
          className={combinedOverview ? "@max-[34rem]/composer-surface:hidden" : undefined}
          trigger={
            centered && compactCacheHit !== null
              ? compactCacheHit
              : compactTotalTokens === null || compactCacheHit === null
                ? tokensLabel
                : [compactTotalTokens, compactCacheHit].join(" · ")
          }
        >
          {tokenTable}
        </StatsPopover>
      ) : null}
    </div>
  );
}
