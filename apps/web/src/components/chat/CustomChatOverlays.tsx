import { useAtomValue } from "@effect/atom-react";
import * as Atom from "effect/reactivity/Atom";

import { appAtomRegistry } from "~/rpc/atomRegistry";
import { CommandDialog } from "../ui/command";
import { PromptHistoryPicker, type PromptHistoryPickerProps } from "./PromptHistoryPicker";
import { registerChatOverlay } from "./threadOverlayRetention";

const promptHistoryAtom = Atom.make<{
  readonly threadKey: string;
  readonly value: true;
} | null>(null).pipe(Atom.keepAlive, Atom.withLabel("chat:prompt-history"));

registerChatOverlay((shown) => {
  const entry = appAtomRegistry.get(promptHistoryAtom);
  if (entry !== null && !shown(entry.threadKey)) {
    appAtomRegistry.set(promptHistoryAtom, null);
  }
});

export function openPromptHistory(threadKey: string): void {
  appAtomRegistry.set(promptHistoryAtom, { threadKey, value: true });
}

export function PromptHistoryHost(props: PromptHistoryPickerProps & { threadKey: string }) {
  const entry = useAtomValue(promptHistoryAtom);
  const open = entry?.threadKey === props.threadKey;
  const close = () => appAtomRegistry.set(promptHistoryAtom, null);
  return (
    <CommandDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) close();
      }}
    >
      {open && <PromptHistoryPicker {...props} onClose={close} />}
    </CommandDialog>
  );
}
