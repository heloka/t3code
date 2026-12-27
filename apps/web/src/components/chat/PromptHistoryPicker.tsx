import { TurnItemId } from "@t3tools/contracts/baseSchemas";
import { type ScopedThreadRef } from "@t3tools/contracts/environment";
import { replaceComposerContextReferences } from "@t3tools/shared/composerContextReferences";
import { T, useGT } from "gt-react";
import { HistoryIcon, MessagesSquareIcon } from "lucide-react";
import { useRef, useState } from "react";
import { orchestrationEnvironment } from "../../state/orchestration";
import { useThreadSearch } from "../../state/queries";
import { useAtomQueryRunner } from "../../state/use-atom-query-runner";
import {
  Command,
  CommandDialogPopup,
  CommandFooter,
  CommandFooterAction,
  CommandInput,
  CommandItem,
  CommandList,
} from "../ui/command";
import {
  buildComposerPromptHistoryEntries,
  type ComposerPromptHistory,
} from "./composerPromptHistory";

export interface PromptHistoryPickerProps {
  readonly thread: ScopedThreadRef;
  readonly read: () => ComposerPromptHistory;
  readonly insert: (entry: ComposerPromptHistory["entries"][number]) => boolean;
}

export function PromptHistoryPicker({
  thread,
  read,
  insert,
  onClose,
}: PromptHistoryPickerProps & { onClose: () => void }) {
  const gt = useGT();
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const popup = useRef<HTMLDivElement>(null);
  const { entries, earlier } = read();
  const search = useThreadSearch([thread.environmentId], query);
  const load = useAtomQueryRunner(orchestrationEnvironment.turnItem, { reportFailure: false });
  const words = query.toLowerCase().trim().split(/\s+/);
  const seen = new Set<string>();
  const local = entries.toReversed().flatMap((entry) => {
    const label = replaceComposerContextReferences(entry.prompt, (ref) => ref.label);
    const normalized = label.toLowerCase();
    if (seen.has(label) || !words.every((word) => normalized.includes(word))) return [];
    seen.add(label);
    return [{ entry, label }];
  });
  const other = search.matches.filter(
    (match) =>
      match.source === "user" &&
      match.messageId &&
      match.threadId !== thread.threadId &&
      !seen.has(match.snippet),
  );
  const select = (entry: ComposerPromptHistory["entries"][number] | undefined) => {
    if (!popup.current?.isConnected) return;
    if (entry && insert(entry)) onClose();
    else setError(true);
  };
  const selectOther = async (match: (typeof other)[number]) => {
    if (!match.messageId || busy) return;
    setBusy(true);
    // Search returns a snippet. Only recall the original, with the same attribution checks as ↑.
    const result = await load({
      environmentId: thread.environmentId,
      input: {
        threadId: match.threadId,
        itemId: TurnItemId.make(`turn-item:message:${encodeURIComponent(match.messageId)}`),
      },
    });
    setBusy(false);
    const item = result._tag === "Success" ? result.value.item : null;
    select(
      item?.type === "user_message" && item.messageId === match.messageId
        ? buildComposerPromptHistoryEntries([{ ...item, id: item.messageId, role: "user" }])[0]
        : undefined,
    );
  };
  const title = gt`Search prompt history`;
  return (
    <CommandDialogPopup aria-label={title}>
      <div ref={popup} className="flex min-h-0 flex-col">
        <Command
          mode="none"
          items={[...local.map(({ entry }) => entry.id), ...other.map((match) => match.threadId)]}
          value={query}
          onValueChange={(value) => {
            setQuery(value);
            setError(false);
          }}
          aria-label={title}
        >
          <CommandInput placeholder={title} readOnly={busy} />
          <CommandList className="max-h-72 overflow-y-auto">
            {local.map(({ entry, label }) => (
              <CommandItem
                key={entry.id}
                value={entry.id}
                disabled={busy}
                onClick={() => select(entry)}
              >
                <HistoryIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                <span dir="auto" className="line-clamp-2 wrap-anywhere">
                  {label}
                </span>
              </CommandItem>
            ))}
            {other.map((match) => (
              <CommandItem
                key={match.threadId}
                value={match.threadId}
                disabled={busy}
                onClick={() => void selectOther(match)}
              >
                <MessagesSquareIcon
                  aria-label={gt`Other threads`}
                  className="size-4 shrink-0 text-muted-foreground"
                />
                <span dir="auto" className="line-clamp-2 wrap-anywhere">
                  {match.snippet}
                </span>
              </CommandItem>
            ))}
            {local.length + other.length === 0 && (
              <div role="status" className="p-5 text-center text-sm text-muted-foreground">
                {search.isPending
                  ? gt`Searching…`
                  : search.failed
                    ? gt`Search failed`
                    : gt`No matching prompts`}
              </div>
            )}
          </CommandList>
        </Command>
        <CommandFooter>
          <span role="status" className="text-xs">
            {error
              ? gt`Couldn't restore this prompt.`
              : busy
                ? gt`Loading…`
                : gt`↑ ↓ to select · Enter to insert · Esc to cancel`}
          </span>
          {earlier && (
            <CommandFooterAction
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await earlier.load();
                } catch {
                  setError(true);
                }
                setBusy(false);
              }}
            >
              <T>Load earlier messages</T>
            </CommandFooterAction>
          )}
        </CommandFooter>
      </div>
    </CommandDialogPopup>
  );
}
