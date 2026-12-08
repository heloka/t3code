import { useAtomValue } from "@effect/atom-react";
import {
  AuthProvidersManageScope,
  normalizeCprEndpoint,
  SETTINGS_SECRET_REDACTED,
  UsageLimitSourceId,
  type EnvironmentId,
  type SecretReference,
  type UsageLimitSourceConfig,
} from "@t3tools/contracts";
import { cprErrorMessage } from "@t3tools/client-runtime/state/cpr-usage";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { T, useGT, useMessages, Var } from "gt-react";
import { useId, useState } from "react";

import { cprUsage } from "../../state/cprUsage";
import { useAtomCommand } from "../../state/use-atom-command";
import { useEnvironments } from "../../state/environments";
import { useEnvironmentsWithScope } from "../../state/session";
import { useEnvironmentSettings, useUpdateEnvironmentSettings } from "../../hooks/useSettings";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { sourceIdFromUrl } from "./AddUsageLimitSourceDialog.logic";
import { SecretSourceInput, useSecretSources } from "./SecretSourceInput";
import { Label } from "../ui/label";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { Checkbox } from "../ui/checkbox";

/** Send the management key once to server secret storage; settings retain only a redaction marker. */
export function AddUsageLimitSourceDialog({
  open,
  onOpenChange,
  environmentId: initialEnvironmentId,
  environmentLabel,
  kind: initialKind = "cliproxy",
  editing,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly kind?: "cliproxy" | "http";
  readonly editing?: { readonly id: string; readonly source: UsageLimitSourceConfig };
}) {
  const gt = useGT();
  const m = useMessages();
  const formId = useId();
  const [kind, setKind] = useState(editing?.source.kind ?? initialKind);
  const [environmentId, setEnvironmentId] = useState(initialEnvironmentId);
  const { environments } = useEnvironments();
  const writable = useEnvironmentsWithScope(environments, AuthProvidersManageScope);
  const environmentChoices = environments.filter(
    (entry) =>
      entry.connection.phase === "connected" &&
      entry.serverConfig !== null &&
      writable.has(entry.environmentId),
  );
  const target = environmentChoices.find((entry) => entry.environmentId === environmentId);
  const targetLabel = target?.label ?? environmentLabel;
  const sources = useEnvironmentSettings(environmentId, (settings) => settings.usageLimitSources);
  const updateSettings = useUpdateEnvironmentSettings(environmentId);
  const [label, setLabel] = useState(editing?.source.label ?? "");
  const [url, setUrl] = useState(editing?.source.url ?? "");
  const [enabled, setEnabled] = useState(editing?.source.enabled ?? true);
  const secretSources = useSecretSources(environmentId);
  const [keyDraft, setKeyDraft] = useState<string | SecretReference>(
    editing?.source.managementKey ?? "",
  );
  const [keyValid, setKeyValid] = useState(true);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; error: boolean } | null>(null);
  const canTest = useAtomValue(cprUsage.test.permissionAtom(environmentId));
  const testHub = useAtomCommand(cprUsage.test, { reportFailure: false });

  const managementKey = typeof keyDraft === "string" ? keyDraft.trim() : keyDraft;
  const trimmedUrl = url.trim();
  const http = kind === "http";
  const cpr = kind === "cpr";
  const cprEndpoint = normalizeCprEndpoint(trimmedUrl);
  const endpoint = URL.parse(trimmedUrl);
  const savedKey = editing?.source.managementKey;
  const keepKey =
    editing !== undefined &&
    (managementKey === SETTINGS_SECRET_REDACTED ||
      (typeof managementKey !== "string" &&
        typeof savedKey === "object" &&
        managementKey.provider === savedKey.provider &&
        managementKey.reference === savedKey.reference));
  const changedCprEndpoint =
    cpr && keepKey && cprEndpoint !== normalizeCprEndpoint(editing.source.url);
  const canSave =
    !busy &&
    keyValid &&
    (http
      ? endpoint !== null &&
        /^https?:$/.test(endpoint.protocol) &&
        !endpoint.username &&
        !endpoint.password
      : cpr
        ? canTest && cprEndpoint !== null && managementKey !== "" && !changedCprEndpoint
        : trimmedUrl.length > 0 && managementKey !== "");

  const test = async () => {
    if (!cpr || !canSave || cprEndpoint === null) return;
    setBusy(true);
    setFeedback(null);
    const result = await testHub({
      environmentId,
      input: keepKey
        ? { kind: "saved", sourceId: UsageLimitSourceId.make(editing.id) }
        : { kind: "draft", url: cprEndpoint, managementKey },
    });
    setBusy(false);
    setFeedback(
      result._tag === "Success"
        ? { text: gt`Connection verified.`, error: false }
        : { text: m(cprErrorMessage(squashAtomCommandFailure(result))), error: true },
    );
  };

  const save = () => {
    if (!canSave) return;
    const savedUrl = cpr && cprEndpoint !== null ? cprEndpoint : trimmedUrl;
    const id = editing?.id ?? sourceIdFromUrl(savedUrl, sources, kind);
    setBusy(true);
    updateSettings(
      {
        usageLimitSources: {
          [id]: {
            kind,
            ...(label.trim() ? { label: label.trim() } : {}),
            url: savedUrl,
            managementKey,
            enabled,
          },
        },
      },
      {
        onSaved: () => onOpenChange(false),
        onFailed: () => setBusy(false),
      },
    );
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className="max-w-md">
        <DialogHeader>
          <DialogTitle>
            {editing ? (
              <T>Edit CPR hub</T>
            ) : http ? (
              <T>Add an HTTP quota source</T>
            ) : (
              <T>Add hub</T>
            )}
          </DialogTitle>
          <DialogDescription>
            {http ? (
              <T>
                Read quotas from an endpoint on <Var>{targetLabel}</Var>.
              </T>
            ) : cpr ? (
              <T>
                Read gateway and client key usage from <Var>{targetLabel}</Var>. The Admin API key
                stays on that environment.
              </T>
            ) : (
              <T>
                Show the quota of every Codex, Claude, and Grok account the hub pools, next to the
                providers on <Var>{targetLabel}</Var>. The key stays on that server.
              </T>
            )}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <form
            id={formId}
            className="grid gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              save();
            }}
          >
            {!http && !editing ? (
              <>
                <div className="grid gap-1.5">
                  <Label htmlFor="usage-source-kind">
                    <T>Hub type</T>
                  </Label>
                  <Select
                    value={kind}
                    onValueChange={(value) => {
                      if (value !== "cpr" && value !== "cliproxy") return;
                      setKind(value);
                      setKeyDraft("");
                      setKeyValid(true);
                      setFeedback(null);
                    }}
                  >
                    <SelectTrigger id="usage-source-kind" disabled={busy}>
                      <SelectValue>{cpr ? gt`CPR` : "CLIProxyAPI"}</SelectValue>
                    </SelectTrigger>
                    <SelectPopup>
                      <SelectItem value="cliproxy">CLIProxyAPI</SelectItem>
                      <SelectItem value="cpr">
                        <T>CPR</T>
                      </SelectItem>
                    </SelectPopup>
                  </Select>
                </div>
                {environmentChoices.length > 1 ? (
                  <div className="grid gap-1.5">
                    <Label htmlFor="usage-source-environment">
                      <T>Environment</T>
                    </Label>
                    <Select
                      value={environmentId}
                      onValueChange={(value) => {
                        if (!value) return;
                        setEnvironmentId(value);
                        setKeyDraft("");
                        setKeyValid(true);
                        setFeedback(null);
                      }}
                    >
                      <SelectTrigger id="usage-source-environment" disabled={busy}>
                        <SelectValue>{targetLabel}</SelectValue>
                      </SelectTrigger>
                      <SelectPopup>
                        {environmentChoices.map((entry) => (
                          <SelectItem key={entry.environmentId} value={entry.environmentId}>
                            {entry.label}
                          </SelectItem>
                        ))}
                      </SelectPopup>
                    </Select>
                  </div>
                ) : null}
              </>
            ) : null}
            <div className="grid gap-1.5">
              <Label htmlFor="usage-source-url">
                {http ? <T>Endpoint URL</T> : <T>Hub URL</T>}
              </Label>
              <Input
                id="usage-source-url"
                placeholder="https://hub.example.ts.net:8318"
                value={url}
                disabled={busy}
                onChange={(event) => {
                  setUrl(event.target.value);
                  setFeedback(null);
                }}
                autoFocus
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="usage-source-key">
                {http ? (
                  <T>Bearer token (optional)</T>
                ) : cpr ? (
                  <T>Admin API key</T>
                ) : (
                  <T>Management key</T>
                )}
              </Label>
              <SecretSourceInput
                key={`${environmentId}:${kind}`}
                id="usage-source-key"
                aria-label={
                  http ? gt`Bearer token (optional)` : cpr ? gt`Admin API key` : gt`Management key`
                }
                value={keyDraft === SETTINGS_SECRET_REDACTED ? "" : keyDraft}
                configured={keyDraft === SETTINGS_SECRET_REDACTED}
                sources={secretSources}
                environmentId={environmentId}
                disabled={busy}
                onChange={(event) => {
                  setKeyDraft(event.target.value);
                  setFeedback(null);
                }}
                onSecretChange={(secret) => {
                  setKeyDraft(secret ?? "");
                  setFeedback(null);
                }}
                onValidityChange={setKeyValid}
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="usage-source-label">
                <T>Label (optional)</T>
              </Label>
              <Input
                id="usage-source-label"
                placeholder={gt`Defaults to the hub's host name`}
                value={label}
                onChange={(event) => setLabel(event.target.value)}
              />
            </div>
            {changedCprEndpoint ? (
              <p className="text-xs text-muted-foreground">
                <T>Enter the Admin API key again when changing the hub URL.</T>
              </p>
            ) : null}
            {editing ? (
              <div className="flex items-center gap-2">
                <Checkbox
                  id="usage-source-enabled"
                  checked={enabled}
                  disabled={busy}
                  onCheckedChange={setEnabled}
                />
                <Label htmlFor="usage-source-enabled">
                  <T>Enabled</T>
                </Label>
              </div>
            ) : null}
            {feedback ? (
              <p
                role="status"
                className={
                  feedback.error ? "text-sm text-destructive" : "text-sm text-muted-foreground"
                }
              >
                {feedback.text}
              </p>
            ) : null}
          </form>
        </DialogPanel>
        <DialogFooter variant="bare">
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            <T>Cancel</T>
          </Button>
          {cpr ? (
            <Button variant="outline" disabled={!canSave} onClick={() => void test()}>
              <T>Test connection</T>
            </Button>
          ) : null}
          <Button type="submit" form={formId} disabled={!canSave}>
            {editing ? <T>Save changes</T> : http ? <T>Add source</T> : <T>Add hub</T>}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
