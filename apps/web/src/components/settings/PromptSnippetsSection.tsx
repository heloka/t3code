import {
  MAX_PROMPT_SNIPPETS,
  MAX_PROMPT_SNIPPET_CONTENT_LENGTH,
  MAX_PROMPT_SNIPPET_TITLE_LENGTH,
  type PromptSnippet,
} from "@t3tools/contracts/settings";
import { T, useGT } from "gt-react";
import { PencilIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";

import { updateClientSettings, useClientSettings } from "../../hooks/useSettings";
import { randomUUID } from "../../lib/utils";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Textarea } from "../ui/textarea";
import { SettingsSection } from "./settingsLayout";
import { useSearchableSetting } from "./settingsSearch";

function previewSnippetContent(content: string): string {
  return content.replace(/\s+/g, " ").trim();
}

export function PromptSnippetsSection() {
  const gt = useGT();
  const setting = useSearchableSetting();
  const snippets = useClientSettings((settings) => settings.promptSnippets);
  const [editingId, setEditingId] = useState<string | "new" | null>(null);
  const [titleDraft, setTitleDraft] = useState("");
  const [contentDraft, setContentDraft] = useState("");

  const startAdding = () => {
    setEditingId("new");
    setTitleDraft("");
    setContentDraft("");
  };

  const startEditing = (snippet: PromptSnippet) => {
    setEditingId(snippet.id);
    setTitleDraft(snippet.title);
    setContentDraft(snippet.content);
  };

  const cancelEditing = () => {
    setEditingId(null);
    setTitleDraft("");
    setContentDraft("");
  };

  const trimmedTitle = titleDraft.trim();
  const canSave =
    trimmedTitle.length > 0 &&
    trimmedTitle.length <= MAX_PROMPT_SNIPPET_TITLE_LENGTH &&
    contentDraft.trim().length > 0 &&
    contentDraft.length <= MAX_PROMPT_SNIPPET_CONTENT_LENGTH &&
    (editingId !== "new" || snippets.length < MAX_PROMPT_SNIPPETS);

  const saveDraft = () => {
    if (!canSave || editingId === null) return;
    const nextSnippets =
      editingId === "new"
        ? [
            ...snippets,
            {
              id: randomUUID(),
              title: trimmedTitle,
              content: contentDraft,
            },
          ]
        : snippets.map((snippet) =>
            snippet.id === editingId
              ? { ...snippet, title: trimmedTitle, content: contentDraft }
              : snippet,
          );
    void updateClientSettings({ promptSnippets: nextSnippets });
    cancelEditing();
  };

  const removeSnippet = (id: string) => {
    void updateClientSettings({
      promptSnippets: snippets.filter((snippet) => snippet.id !== id),
    });
    if (editingId === id) cancelEditing();
  };

  const anchor = setting("prompt-snippets");

  return (
    <SettingsSection
      id={anchor.id}
      title={gt`Prompt snippets`}
      description={gt`Save reusable prompts and insert them from the composer's / menu or command palette.`}
      headerAction={
        editingId === null && snippets.length < MAX_PROMPT_SNIPPETS ? (
          <Button size="xs" variant="outline" onClick={startAdding}>
            <PlusIcon className="size-3.5" />
            <T>Add snippet</T>
          </Button>
        ) : null
      }
    >
      {editingId !== null && (
        <div className="p-3 sm:p-4">
          <div className="space-y-2.5 rounded-lg border border-border/80 bg-muted/20 p-3">
            <div className="space-y-1">
              <label
                htmlFor="prompt-snippet-title"
                className="block text-xs font-medium text-foreground"
              >
                <T>Title</T>
              </label>
              <Input
                id="prompt-snippet-title"
                size="sm"
                value={titleDraft}
                maxLength={MAX_PROMPT_SNIPPET_TITLE_LENGTH}
                placeholder={gt`e.g. Analyze root cause first`}
                onChange={(event) => setTitleDraft(event.target.value)}
              />
            </div>
            <div className="space-y-1">
              <label
                htmlFor="prompt-snippet-content"
                className="block text-xs font-medium text-foreground"
              >
                <T>Prompt text</T>
              </label>
              <Textarea
                id="prompt-snippet-content"
                size="sm"
                rows={4}
                value={contentDraft}
                maxLength={MAX_PROMPT_SNIPPET_CONTENT_LENGTH}
                placeholder={gt`Write the prompt text to insert into the composer...`}
                onChange={(event) => setContentDraft(event.target.value)}
              />
            </div>
            <div className="flex items-center justify-end gap-2">
              <Button type="button" size="xs" variant="ghost" onClick={cancelEditing}>
                <T>Cancel</T>
              </Button>
              <Button type="button" size="xs" disabled={!canSave} onClick={saveDraft}>
                {editingId === "new" ? <T>Save snippet</T> : <T>Update snippet</T>}
              </Button>
            </div>
          </div>
        </div>
      )}

      {snippets.length === 0 ? (
        editingId === null ? (
          <p className="px-3 py-3 text-xs text-muted-foreground sm:px-4">
            <T>No saved prompt snippets yet.</T>
          </p>
        ) : null
      ) : (
        <ul className="divide-y divide-border/50">
          {snippets.map((snippet) => (
            <li
              key={snippet.id}
              className="flex items-center justify-between gap-3 px-3 py-3 sm:px-4"
            >
              <div className="min-w-0 flex-1 space-y-1">
                <div className="truncate text-sm font-medium text-foreground">{snippet.title}</div>
                <p className="truncate text-xs text-muted-foreground">
                  {previewSnippetContent(snippet.content)}
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  aria-label={gt`Edit ${{ title: snippet.title }}`}
                  onClick={() => startEditing(snippet)}
                >
                  <PencilIcon className="size-3.5" />
                </Button>
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  aria-label={gt`Delete ${{ title: snippet.title }}`}
                  onClick={() => removeSnippet(snippet.id)}
                >
                  <Trash2Icon className="size-3.5" />
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </SettingsSection>
  );
}
