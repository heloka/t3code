import { useAtomValue } from "@effect/atom-react";
import { refreshUsageLimits } from "@t3tools/client-runtime/state/usage";
import type { ServerProvider } from "@t3tools/contracts/server";
import {
  type LimitAccount,
  type LimitPoolWindow,
  remainingPercent,
} from "@t3tools/shared/usageLimits";
import { cursorUsageWindowDetails, formatResetsIn } from "@t3tools/shared/usageLimitsCopy";
import { Link } from "@tanstack/react-router";
import { part, plural, useGT, useMessages } from "gt-react";
import { ArrowUpRightIcon, RefreshCwIcon } from "lucide-react";
import { useState } from "react";

import { useNowMinute } from "../../hooks/useNowMinute";
import { useFormattingLocale } from "../../i18n/I18nProvider";
import { cn } from "../../lib/utils";
import { environmentPresentations } from "../../state/presentation";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { providerClients } from "../settings/providerDriverMeta";
import { Button } from "../ui/button";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../ui/popover";
import { readUsagePagePreferences, saveUsagePagePreferences } from "../usage/usagePagePreferences";
import { ComposerMetricPlaceholder } from "./ComposerMetricPlaceholder";
import { ComposerControl } from "./ComposerControl";
import { composerFloatingLayerProps } from "./composerEventScope";
import {
  type ComposerLimitPoolSummary,
  deriveComposerUsageLimits,
  stripPoolWindowPrefix,
} from "./ComposerUsageLimitsControl.logic";

type LimitTone = "error" | "warning" | null;

function limitTone(remaining: number): LimitTone {
  if (remaining <= 10) return "error";
  if (remaining <= 20) return "warning";
  return null;
}

function RemainingQuotaIcon({ remaining }: { remaining: number | null }) {
  const tone = remaining === null ? null : limitTone(remaining);
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="currentColor"
      className={cn(
        tone === "error" && "text-error-foreground",
        tone === "warning" && "text-warning-foreground",
      )}
    >
      {[0, 1, 2, 3, 4].map((index) => (
        <rect
          key={index}
          x={1 + index * 4.6}
          y="5"
          width="3.1"
          height="14"
          rx="1.3"
          opacity={
            remaining === null
              ? 0.55
              : 0.22 + 0.78 * Math.max(0, Math.min(1, remaining / 20 - index))
          }
        />
      ))}
    </svg>
  );
}

function formatAccountName(account: LimitAccount): string {
  return (
    account.displayName ??
    account.email ??
    providerClients.get(account.driver)?.label ??
    String(account.driver)
  );
}

function windowDisplayLabel(
  summary: ComposerLimitPoolSummary,
  window: LimitPoolWindow,
  resolve: ReturnType<typeof useMessages>,
): string {
  if (summary.driver === "antigravity" && summary.geminiOnly) {
    return stripPoolWindowPrefix(window.label);
  }
  if (summary.driver === "cursor") {
    return cursorUsageWindowDetails(window.id, summary.pool, resolve)?.label ?? window.label;
  }
  return window.label;
}

function poolDisplayLabel(summary: ComposerLimitPoolSummary): string {
  const base = providerClients.get(summary.driver)?.label ?? String(summary.driver);
  // oxlint-disable-next-line t3code/no-untranslated-copy -- provider and model proper nouns stay in English
  return summary.driver === "antigravity" && summary.geminiOnly ? `${base} · Gemini` : base;
}

export function ComposerUsageLimitsControl({
  enabled = true,
  centered = false,
  activeDriver,
}: {
  readonly enabled?: boolean;
  readonly centered?: boolean;
  readonly activeDriver: ServerProvider["driver"] | null;
}) {
  if (!enabled) return null;
  return <ComposerUsageLimitsControlInner centered={centered} activeDriver={activeDriver} />;
}

function ComposerUsageLimitsControlInner({
  centered,
  activeDriver,
}: {
  readonly centered: boolean;
  readonly activeDriver: ServerProvider["driver"] | null;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useFormattingLocale();
  const nowMinute = useNowMinute();
  const [open, setOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshedAt, setRefreshedAt] = useState<number | null>(null);
  const presentations = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });

  const minuteNow = Date.parse(`${nowMinute}:00Z`);
  const now = refreshedAt !== null && refreshedAt > minuteNow ? refreshedAt : minuteNow;
  const summary = deriveComposerUsageLimits(presentations, activeDriver, now);
  if (summary === null) {
    return centered ? (
      <ComposerMetricPlaceholder label={gt`Usage limits`} usageLimits>
        <RemainingQuotaIcon remaining={null} />
      </ComposerMetricPlaceholder>
    ) : null;
  }

  const wholePercent = new Intl.NumberFormat(locale, {
    style: "percent",
    maximumFractionDigits: 0,
  });
  const formatWholePercent = (value: number) =>
    wholePercent.format(Math.max(0, Math.min(100, value)) / 100);

  const triggerRemaining = summary.triggerWindow.remainingPercent;
  const triggerText = formatWholePercent(triggerRemaining);
  const triggerPoolTitle = poolDisplayLabel(summary.triggerPool);
  const triggerAriaLabel = gt`${{ provider: triggerPoolTitle }}: ${{ remaining: triggerText }} left`;

  const handleRefresh = async () => {
    if (refreshing) return;
    const refreshes = Array.from(presentations, ([environmentId, presentation]) => {
      if (presentation.connection.phase !== "connected" || presentation.serverConfig === null) {
        return;
      }
      return refreshUsageLimits(
        environmentId,
        () =>
          refreshProviders({
            environmentId,
            input: { limitsOnly: true, fresh: true },
          }),
        false,
      );
    });
    setRefreshing(true);
    await Promise.allSettled(refreshes);
    setRefreshedAt(Date.now());
    setRefreshing(false);
  };

  return (
    <div
      data-slot="composer-limits-control"
      className="flex min-w-0 shrink-0 items-center @max-sm/composer-surface:shrink"
    >
      {centered ? null : (
        <span
          aria-hidden="true"
          className="mx-0.5 h-3 shrink-0 border-s border-border [[data-slot=composer-limits-control]:first-child>&]:hidden"
          data-composer-context-control
        />
      )}
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          openOnHover
          render={
            <ComposerControl
              size="xs"
              data-composer-context-control
              data-composer-stats-control
              data-composer-usage-limits-control
              aria-label={triggerAriaLabel}
              className="min-w-0 shrink-0 tabular-nums @max-sm/composer-surface:shrink"
            />
          }
        >
          <RemainingQuotaIcon remaining={triggerRemaining} />
          <span
            className={cn("truncate", centered && "@max-[34rem]/composer-surface:hidden")}
            data-composer-control-label
          >
            {triggerText}
          </span>
        </PopoverTrigger>
        <PopoverPopup {...composerFloatingLayerProps} side="top" align="end" width="md">
          <div className="mb-1 flex items-center justify-between gap-2 border-b border-border pb-2">
            <div className="flex items-center gap-1.5">
              <span aria-hidden="true" className="[&_svg]:size-3.5">
                <RemainingQuotaIcon remaining={triggerRemaining} />
              </span>
              <PopoverTitle>{gt`Usage limits`}</PopoverTitle>
            </div>
            <div className="flex items-center gap-0.5">
              <Button
                size="icon-xs"
                variant="ghost-muted"
                aria-label={gt`Refresh usage limits`}
                disabled={refreshing}
                onClick={() => void handleRefresh()}
              >
                <RefreshCwIcon aria-hidden="true" className={cn(refreshing && "animate-spin")} />
              </Button>
              <Button
                size="icon-xs"
                variant="ghost-muted"
                aria-label={gt`Open usage limits`}
                render={<Link to="/usage" />}
                onClick={() => {
                  saveUsagePagePreferences({ ...readUsagePagePreferences(), metric: "limits" });
                  setOpen(false);
                }}
              >
                <ArrowUpRightIcon aria-hidden="true" />
              </Button>
            </div>
          </div>
          <div className="divide-y divide-border">
            {summary.pools.map((poolSummary) => {
              const accountCount = poolSummary.accounts.length;
              return (
                <section
                  key={poolSummary.driver}
                  className="py-2 first:pt-1.5 last:pb-0"
                  aria-label={poolDisplayLabel(poolSummary)}
                >
                  <div className="mb-1.5 flex items-baseline justify-between gap-2 text-xs">
                    <span className="truncate font-medium text-foreground">
                      {poolDisplayLabel(poolSummary)}
                    </span>
                    {accountCount > 1 ? (
                      <span className="shrink-0 text-muted-foreground tabular-nums">
                        {gt`${plural(
                          { count: accountCount },
                          {
                            one: part`${{ count: accountCount }} account`,
                            other: part`${{ count: accountCount }} accounts`,
                          },
                        )}`}
                      </span>
                    ) : null}
                  </div>
                  <div className="space-y-2">
                    {poolSummary.windows.map((window) => {
                      const remaining = Math.max(0, Math.min(100, window.remainingPercent));
                      const tone = limitTone(remaining);
                      const nextReset =
                        window.columns.length > 1
                          ? (window.resets.find(
                              (reset) => reset.at > now && reset.restoresPercent > 0,
                            ) ?? window.resets.find((reset) => reset.at > now))
                          : undefined;
                      const resetWindow =
                        window.columns.length > 1
                          ? nextReset?.member.window
                          : window.members[0]?.window;
                      const resetText = resetWindow
                        ? formatResetsIn(resetWindow, now, m, "in")
                        : null;
                      return (
                        <div key={`${window.kind}:${window.id}`} className="text-xs">
                          <div className="flex items-baseline justify-between gap-2">
                            <span className="truncate text-muted-foreground">
                              {windowDisplayLabel(poolSummary, window, m)}
                            </span>
                            <span className="flex shrink-0 items-baseline gap-1.5 tabular-nums">
                              {resetText ? (
                                <span className="text-muted-foreground">{resetText}</span>
                              ) : null}
                              <span
                                className={cn(
                                  "font-medium",
                                  tone === "error"
                                    ? "text-error-foreground"
                                    : tone === "warning"
                                      ? "text-warning-foreground"
                                      : "text-foreground",
                                )}
                              >
                                {formatWholePercent(remaining)}
                              </span>
                            </span>
                          </div>
                          <div
                            aria-hidden="true"
                            className="mt-1 h-[3px] overflow-hidden rounded-full bg-muted-foreground/25 dark:bg-muted-foreground/20"
                          >
                            {remaining > 0 ? (
                              <div
                                className={cn(
                                  "h-full rounded-full",
                                  tone === "error"
                                    ? "bg-error"
                                    : tone === "warning"
                                      ? "bg-warning"
                                      : "bg-foreground/75",
                                )}
                                style={{ width: `${remaining}%` }}
                              />
                            ) : null}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                  {accountCount > 1 ? (
                    <details className="mt-2 border-t border-border/60 pt-1.5 text-xs">
                      <summary className="cursor-pointer select-none text-muted-foreground">
                        {gt`Accounts`}
                      </summary>
                      <table className="mt-1 w-full border-separate border-spacing-x-0 border-spacing-y-1 text-xs">
                        <thead>
                          <tr className="text-muted-foreground">
                            <td />
                            {poolSummary.windows.map((window) => (
                              <th
                                key={`${window.kind}:${window.id}`}
                                scope="col"
                                className="ps-2 text-end font-normal"
                              >
                                {windowDisplayLabel(poolSummary, window, m)}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {poolSummary.accounts.map((account, accountIndex) => {
                            const accountName = formatAccountName(account);
                            return (
                              <tr key={account.key}>
                                <th
                                  scope="row"
                                  className="max-w-32 truncate text-start font-normal text-muted-foreground"
                                >
                                  {accountName}
                                </th>
                                {poolSummary.windows.map((window) => {
                                  const column = window.columns[accountIndex];
                                  const value = column?.window
                                    ? remainingPercent(column.window)
                                    : null;
                                  const cellTone = value === null ? null : limitTone(value);
                                  return (
                                    <td
                                      key={`${window.kind}:${window.id}`}
                                      className={cn(
                                        "ps-2 text-end font-medium tabular-nums",
                                        cellTone === "error"
                                          ? "text-error-foreground"
                                          : cellTone === "warning"
                                            ? "text-warning-foreground"
                                            : value === null
                                              ? "text-muted-foreground"
                                              : "text-foreground",
                                      )}
                                    >
                                      {value === null ? gt`N/A` : formatWholePercent(value)}
                                    </td>
                                  );
                                })}
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </details>
                  ) : null}
                </section>
              );
            })}
          </div>
        </PopoverPopup>
      </Popover>
    </div>
  );
}
