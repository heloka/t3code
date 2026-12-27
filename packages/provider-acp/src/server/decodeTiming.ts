import * as DateTime from "effect/DateTime";

export class AcpTurnTiming {
  private readonly startedAt: DateTime.Utc;
  private readonly trackDecode: boolean;
  private firstTokenLatencyMs: number | undefined;
  private start: number | undefined;
  private streamed = false;
  private sawThought = false;
  private elapsed = 0;
  private incomplete = false;

  constructor(startedAt: DateTime.Utc, trackDecode: boolean) {
    this.startedAt = startedAt;
    this.trackDecode = trackDecode;
  }

  recordFirstToken(at: DateTime.Utc): void {
    if (this.firstTokenLatencyMs !== undefined) return;
    const elapsed = DateTime.toEpochMillis(at) - DateTime.toEpochMillis(this.startedAt);
    if (elapsed >= 0) this.firstTokenLatencyMs = Math.trunc(elapsed);
  }

  chunk(at: number, kind: "assistant" | "reasoning"): void {
    if (!this.trackDecode) return;
    this.start ??= at;
    this.streamed ||= at > this.start;
    this.sawThought ||= kind === "reasoning";
  }

  snapshot(): void {
    if (!this.trackDecode) return;
    if (this.start === undefined) this.incomplete = true;
  }

  close(at: number, boundary: "tool" | "usage"): void {
    if (!this.trackDecode) return;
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
      this.trackDecode &&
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
