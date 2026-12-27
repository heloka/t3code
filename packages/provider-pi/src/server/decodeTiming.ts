import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

function readString(value: unknown, key: string): string | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const field = (value as Record<string, unknown>)[key];
  return typeof field === "string" ? field : undefined;
}

export class PiTurnTiming {
  private readonly startedAt: DateTime.Utc;
  private firstTokenLatencyMs: number | undefined;
  private decodeDurationMs: number | undefined;
  private stepFirstTokenAt: DateTime.Utc | undefined;

  constructor(startedAt: DateTime.Utc) {
    this.startedAt = startedAt;
  }

  resetStep(): void {
    this.stepFirstTokenAt = undefined;
  }

  onMessageUpdate(delta: unknown) {
    const self = this;
    return Effect.gen(function* () {
      const deltaType = readString(delta, "type");
      const hasContentDelta =
        (deltaType === "text_delta" || deltaType === "thinking_delta") &&
        (readString(delta, "delta") ?? "").length > 0;
      const hasStepToken =
        hasContentDelta ||
        deltaType === "toolcall_start" ||
        (deltaType === "toolcall_delta" && (readString(delta, "delta") ?? "").length > 0);
      if (
        (self.firstTokenLatencyMs === undefined && hasContentDelta) ||
        (self.stepFirstTokenAt === undefined && hasStepToken)
      ) {
        const receivedAt = yield* DateTime.now;
        if (self.firstTokenLatencyMs === undefined && hasContentDelta) {
          const elapsed =
            DateTime.toEpochMillis(receivedAt) - DateTime.toEpochMillis(self.startedAt);
          if (elapsed >= 0) self.firstTokenLatencyMs = Math.trunc(elapsed);
        }
        if (self.stepFirstTokenAt === undefined && hasStepToken) {
          self.stepFirstTokenAt = receivedAt;
        }
      }
    });
  }

  onMessageEnd(stopReason: string | undefined) {
    const self = this;
    return Effect.gen(function* () {
      const stepFirstTokenAt = self.stepFirstTokenAt;
      self.stepFirstTokenAt = undefined;
      if (stepFirstTokenAt === undefined || stopReason === "error") return;
      const endedAt = yield* DateTime.now;
      const elapsed = DateTime.toEpochMillis(endedAt) - DateTime.toEpochMillis(stepFirstTokenAt);
      if (elapsed > 0) {
        self.decodeDurationMs = (self.decodeDurationMs ?? 0) + Math.trunc(elapsed);
      }
    });
  }

  turnTimingFields(): {
    readonly firstTokenLatencyMs?: number;
    readonly decodeDurationMs?: number;
  } {
    return {
      ...(this.firstTokenLatencyMs === undefined
        ? {}
        : { firstTokenLatencyMs: this.firstTokenLatencyMs }),
      ...(this.decodeDurationMs === undefined ? {} : { decodeDurationMs: this.decodeDurationMs }),
    };
  }
}
