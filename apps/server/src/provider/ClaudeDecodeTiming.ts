import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";

interface ClaudeTurnTimingContext {
  readonly startedAt: DateTime.Utc;
}

interface ClaudeTurnTimingState {
  firstTokenLatencyMs?: number;
  decodeDurationMs?: number;
  stepFirstTokenAt?: DateTime.Utc | undefined;
  arrivalStepFirstTokenRecorded?: boolean | undefined;
}

export class ClaudeDecodeTimingTracker {
  private readonly states = new WeakMap<ClaudeTurnTimingContext, ClaudeTurnTimingState>();
  private readonly firstContentFrameArrival = new WeakMap<SDKMessage, DateTime.Utc>();
  private readonly stepDecodeFrameArrival = new WeakMap<SDKMessage, DateTime.Utc>();

  private stateFor(context: ClaudeTurnTimingContext): ClaudeTurnTimingState {
    let state = this.states.get(context);
    if (state === undefined) {
      state = {};
      this.states.set(context, state);
    }
    return state;
  }

  recordArrival(context: ClaudeTurnTimingContext, message: SDKMessage) {
    const self = this;
    return Effect.gen(function* () {
      if (message.type !== "stream_event" || message.parent_tool_use_id) return;
      const state = self.stateFor(context);
      const event = message.event;
      if (event.type === "message_start") {
        state.arrivalStepFirstTokenRecorded = false;
        return;
      }
      if (event.type === "message_stop") {
        if (state.arrivalStepFirstTokenRecorded === true) {
          self.stepDecodeFrameArrival.set(message, yield* DateTime.now);
        }
        return;
      }
      const isFirstContentFrame =
        (event.type === "content_block_start" &&
          ((event.content_block.type === "thinking" && event.content_block.thinking.length > 0) ||
            (event.content_block.type === "text" && event.content_block.text.length > 0))) ||
        (event.type === "content_block_delta" &&
          ((event.delta.type === "thinking_delta" && event.delta.thinking.length > 0) ||
            (event.delta.type === "text_delta" && event.delta.text.length > 0)));
      const isStepDecodeFrame =
        isFirstContentFrame ||
        (event.type === "content_block_start" && event.content_block.type === "tool_use") ||
        (event.type === "content_block_delta" &&
          event.delta.type === "input_json_delta" &&
          event.delta.partial_json.length > 0);
      if (
        (state.firstTokenLatencyMs === undefined && isFirstContentFrame) ||
        (state.arrivalStepFirstTokenRecorded !== true && isStepDecodeFrame)
      ) {
        // Prompt-echo gating may hold these frames until much later.
        const now = yield* DateTime.now;
        if (state.firstTokenLatencyMs === undefined && isFirstContentFrame) {
          self.firstContentFrameArrival.set(message, now);
        }
        if (state.arrivalStepFirstTokenRecorded !== true && isStepDecodeFrame) {
          state.arrivalStepFirstTokenRecorded = true;
          self.stepDecodeFrameArrival.set(message, now);
        }
      }
    });
  }

  observeStreamEvent(
    context: ClaudeTurnTimingContext,
    message: Extract<SDKMessage, { readonly type: "stream_event" }>,
  ) {
    const self = this;
    return Effect.gen(function* () {
      const state = self.stateFor(context);
      const receivedAt = self.firstContentFrameArrival.get(message);
      if (state.firstTokenLatencyMs === undefined && receivedAt !== undefined) {
        const ms = DateTime.toEpochMillis(receivedAt) - DateTime.toEpochMillis(context.startedAt);
        if (ms >= 0) state.firstTokenLatencyMs = ms;
      }
      const event = message.event;
      if (event.type === "message_start") {
        state.stepFirstTokenAt = undefined;
        return;
      }
      if (event.type === "message_stop") {
        const stepFirstTokenAt = state.stepFirstTokenAt;
        state.stepFirstTokenAt = undefined;
        if (stepFirstTokenAt !== undefined) {
          const endedAt = self.stepDecodeFrameArrival.get(message) ?? (yield* DateTime.now);
          const elapsed =
            DateTime.toEpochMillis(endedAt) - DateTime.toEpochMillis(stepFirstTokenAt);
          if (elapsed > 0) {
            state.decodeDurationMs = (state.decodeDurationMs ?? 0) + Math.trunc(elapsed);
          }
        }
        return;
      }
      if (state.stepFirstTokenAt === undefined) {
        const stepArrival = self.stepDecodeFrameArrival.get(message);
        if (stepArrival !== undefined) state.stepFirstTokenAt = stepArrival;
      }
    });
  }

  turnTimingFields(context: ClaudeTurnTimingContext): {
    readonly firstTokenLatencyMs?: number;
    readonly decodeDurationMs?: number;
  } {
    const state = this.states.get(context);
    if (state === undefined) return {};
    return {
      ...(state.firstTokenLatencyMs === undefined
        ? {}
        : { firstTokenLatencyMs: state.firstTokenLatencyMs }),
      ...(state.decodeDurationMs === undefined ? {} : { decodeDurationMs: state.decodeDurationMs }),
    };
  }
}
