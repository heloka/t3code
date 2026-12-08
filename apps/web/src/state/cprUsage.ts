import { useAtomValue } from "@effect/atom-react";
import {
  AuthDiagnosticsReadScope,
  type CprClientKeys,
  type CprUsageRange,
  type CprUsageResult,
} from "@t3tools/contracts";
import { collectCprHubs, createCprUsageAtoms } from "@t3tools/client-runtime/state/cpr-usage";
import { executeAtomQuery } from "@t3tools/client-runtime/state/runtime";
import { AsyncResult, Atom } from "effect/reactivity";

import { connectionAtomRuntime } from "../connection/runtime";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { environmentPresentations } from "./presentation";
import { environmentSession, sessionHasScope } from "./session";

export const cprUsage = createCprUsageAtoms(connectionAtomRuntime);

export const cprHubsAtom = Atom.make((get) =>
  collectCprHubs(
    [...get(environmentPresentations.presentationsAtom)].flatMap(([environmentId, presentation]) =>
      presentation.serverConfig === null ||
      !sessionHasScope(
        get(environmentSession.sessionStateAtom(environmentId)),
        AuthDiagnosticsReadScope,
      )
        ? []
        : [
            {
              environmentId,
              connected: presentation.connection.phase === "connected",
              sources: presentation.serverConfig.settings.usageLimitSources,
            },
          ],
    ),
  ),
);

type Hub = ReturnType<typeof collectCprHubs>[number];
const noKeys = Atom.make(AsyncResult.initial<CprClientKeys>());
const noUsage = Atom.make(AsyncResult.initial<CprUsageResult>());

export function useCprUsage(hub: Hub | undefined, range: CprUsageRange, keyId: string | undefined) {
  const target = hub && { environmentId: hub.environmentId, input: { sourceId: hub.sourceId } };
  const keysAtom = target ? cprUsage.keys(target) : noKeys;
  const usageAtom = target
    ? cprUsage.usage({
        ...target,
        input: { ...target.input, range, ...(keyId === undefined ? {} : { keyId }) },
      })
    : noUsage;
  const keys = useAtomValue(keysAtom);
  const usage = useAtomValue(usageAtom);

  const refresh = async () => {
    appAtomRegistry.refresh(keysAtom);
    appAtomRegistry.refresh(usageAtom);
    await executeAtomQuery(appAtomRegistry, usageAtom, { reportFailure: false });
  };
  return { keys, usage, refresh };
}
