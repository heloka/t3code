import type { ConnectionTarget, PreparedConnection } from "@t3tools/client-runtime/connection";
import type { EnvironmentId } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { Atom } from "effect/reactivity";

import { environmentCatalog } from "../connection/catalog";
import {
  isDesktopLocalConnectionTarget,
  isSavedLoopbackConnection,
} from "../connection/desktopLocal";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { environmentSession } from "./session";

export const primaryEnvironmentIdAtom = Atom.make((get) => {
  for (const [environmentId, entry] of get(environmentCatalog.catalogValueAtom).entries) {
    if (entry.target._tag === "PrimaryConnectionTarget") {
      return environmentId;
    }
  }
  return null;
}).pipe(Atom.withLabel("web-primary-environment-id"));

export const hostEnvironmentIdAtom = Atom.make<string | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("web-host-environment-id"),
);

// This computer's environment: the primary, a service sharing the app's T3 home,
// or on desktop a direct saved loopback service (e.g. running under another --base-dir).
export function createLocalEnvironmentIdAtom(input: {
  readonly primaryEnvironmentIdAtom: Atom.Atom<EnvironmentId | null>;
  readonly hostEnvironmentIdAtom: Atom.Atom<string | null>;
  readonly catalogValueAtom: Atom.Atom<{
    readonly entries: ReadonlyMap<EnvironmentId, { readonly target: ConnectionTarget } | null>;
  }>;
  readonly preparedConnectionValueAtom?: (
    environmentId: EnvironmentId,
  ) => Atom.Atom<Option.Option<Pick<PreparedConnection, "target" | "httpBaseUrl">>>;
  readonly isDesktopRenderer?: () => boolean;
}) {
  return Atom.make((get) => {
    const primaryEnvironmentId = get(input.primaryEnvironmentIdAtom);
    if (primaryEnvironmentId !== null) return primaryEnvironmentId;
    const hostEnvironmentId = get(input.hostEnvironmentIdAtom);
    const entries = get(input.catalogValueAtom).entries;
    for (const environmentId of entries.keys()) {
      if (environmentId === hostEnvironmentId) return environmentId;
    }
    if (input.isDesktopRenderer?.() && input.preparedConnectionValueAtom) {
      for (const [environmentId, entry] of entries) {
        if (
          entry !== null &&
          (entry.target._tag !== "BearerConnectionTarget" ||
            isDesktopLocalConnectionTarget(entry.target))
        ) {
          continue;
        }
        const connection = Option.getOrNull(get(input.preparedConnectionValueAtom(environmentId)));
        if (connection !== null && isSavedLoopbackConnection(connection)) {
          return environmentId;
        }
      }
    }
    return null;
  }).pipe(Atom.withLabel("web-local-environment-id"));
}

export const localEnvironmentIdAtom = createLocalEnvironmentIdAtom({
  primaryEnvironmentIdAtom,
  hostEnvironmentIdAtom,
  catalogValueAtom: environmentCatalog.catalogValueAtom,
  preparedConnectionValueAtom: environmentSession.preparedConnectionValueAtom,
  isDesktopRenderer: () => typeof window !== "undefined" && window.desktopBridge !== undefined,
});

export function readHostEnvironmentId(): string | null {
  return appAtomRegistry.get(hostEnvironmentIdAtom);
}

export function startHostEnvironmentLookup(): void {
  void window.desktopBridge
    ?.getHostEnvironmentId?.()
    .then((environmentId) => appAtomRegistry.set(hostEnvironmentIdAtom, environmentId))
    .catch(() => {});
}
