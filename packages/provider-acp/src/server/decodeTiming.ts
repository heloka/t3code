import * as DateTime from "effect/DateTime";

export class AcpTurnTiming {
  private readonly startedAt: DateTime.Utc;
  private firstTokenLatencyMs: number | undefined;
  private start: number | undefined;
  private streamed = false;
  private sawThought = false;
  private elapsed = 0;
  private incomplete = false;

  constructor(startedAt: DateTime.Utc) {
    this.startedAt = startedAt;
  }

  private recordFirstToken(at: number): void {
    if (this.firstTokenLatencyMs !== undefined) return;
    const elapsed = at - DateTime.toEpochMillis(this.startedAt);
    if (elapsed >= 0) this.firstTokenLatencyMs = Math.trunc(elapsed);
  }

  chunk(at: number, kind: "assistant" | "reasoning"): void {
    this.recordFirstToken(at);
    this.start ??= at;
    this.streamed ||= at > this.start;
    this.sawThought ||= kind === "reasoning";
  }

  snapshot(at: number): void {
    this.recordFirstToken(at);
    if (this.start === undefined) this.incomplete = true;
  }

  interruptStep(): void {
    if (this.start === undefined) return;
    this.incomplete = true;
    this.start = undefined;
    this.streamed = false;
  }

  close(at: number, boundary: "tool" | "usage"): void {
    if (this.start === undefined) {
      // A tool without a preceding stream has no observable argument generation time.
      if (boundary === "tool") this.incomplete = true;
      return;
    }
    if (!this.streamed || at <= this.start) this.incomplete = true;
    else this.elapsed += at - this.start;
    this.start = undefined;
    this.streamed = false;
  }

  turnTimingFields(
    status: string,
    usage: { readonly thoughtTokens?: number | null } | undefined,
  ): {
    readonly firstTokenLatencyMs?: number;
    readonly decodeDurationMs?: number;
  } {
    const decodeDurationMs =
      status === "completed" &&
      !this.incomplete &&
      this.start === undefined &&
      this.elapsed > 0 &&
      usage !== undefined &&
      (this.sawThought || (usage.thoughtTokens ?? 0) <= 0)
        ? this.elapsed
        : undefined;
    return {
      ...(this.firstTokenLatencyMs === undefined
        ? {}
        : { firstTokenLatencyMs: this.firstTokenLatencyMs }),
      ...(decodeDurationMs === undefined ? {} : { decodeDurationMs }),
    };
  }
}
