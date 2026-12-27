import type { ConnectionTarget, PreparedConnection } from "@t3tools/client-runtime/connection";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ServerConfig } from "@t3tools/contracts/server";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";

import { environmentCatalog } from "../connection/catalog";
import { browserClientOs } from "../connection/clientMetadata";
import {
  isDesktopLocalConnectionTarget,
  isSavedLoopbackConnection,
} from "../connection/desktopLocal";
import { isLocalEnvironmentDisabled } from "../localEnvironment";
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

export type HostPlatformOs = ServerConfig["environment"]["platform"]["os"];

export function currentDesktopHostOs(): HostPlatformOs | null {
  if (typeof navigator === "undefined") return null;
  switch (
    browserClientOs({
      userAgent: navigator.userAgent,
      platform: navigator.platform,
      maxTouchPoints: navigator.maxTouchPoints,
    })
  ) {
    case "macOS":
      return "darwin";
    case "Linux":
      return "linux";
    case "Windows":
      return "windows";
    default:
      return null;
  }
}

// This computer's environment: the primary, a service sharing the app's T3 home,
// or on desktop (only when its built-in local environment is disabled) a direct
// saved loopback service on the same OS (e.g. running under another --base-dir).
export function createLocalEnvironmentIdAtom(input: {
  readonly primaryEnvironmentIdAtom: Atom.Atom<EnvironmentId | null>;
  readonly hostEnvironmentIdAtom: Atom.Atom<string | null>;
  readonly catalogValueAtom: Atom.Atom<{
    readonly entries: ReadonlyMap<EnvironmentId, { readonly target: ConnectionTarget } | null>;
  }>;
  readonly preparedConnectionValueAtom?: (
    environmentId: EnvironmentId,
  ) => Atom.Atom<Option.Option<Pick<PreparedConnection, "target" | "httpBaseUrl">>>;
  readonly initialConfigValueAtom?: (
    environmentId: EnvironmentId,
  ) => Atom.Atom<Pick<ServerConfig, "environment"> | null>;
  readonly isLocalEnvironmentDisabled?: () => boolean;
  readonly hostPlatformOs?: () => HostPlatformOs | null;
}) {
  return Atom.make((get) => {
    const primaryEnvironmentId = get(input.primaryEnvironmentIdAtom);
    if (primaryEnvironmentId !== null) return primaryEnvironmentId;
    const hostEnvironmentId = get(input.hostEnvironmentIdAtom);
    const entries = get(input.catalogValueAtom).entries;
    for (const environmentId of entries.keys()) {
      if (environmentId === hostEnvironmentId) return environmentId;
    }
    if (input.isLocalEnvironmentDisabled?.() && input.preparedConnectionValueAtom) {
      const hostOs = input.hostPlatformOs?.() ?? null;
      for (const [environmentId, entry] of entries) {
        if (
          entry !== null &&
          (entry.target._tag !== "BearerConnectionTarget" ||
            isDesktopLocalConnectionTarget(entry.target))
        ) {
          continue;
        }
        const connection = Option.getOrNull(get(input.preparedConnectionValueAtom(environmentId)));
        if (connection === null || !isSavedLoopbackConnection(connection)) {
          continue;
        }
        if (hostOs !== null && input.initialConfigValueAtom) {
          const config = get(input.initialConfigValueAtom(environmentId));
          if (config === null || config.environment.platform.os !== hostOs) {
            continue;
          }
        }
        return environmentId;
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
  initialConfigValueAtom: environmentSession.initialConfigValueAtom,
  isLocalEnvironmentDisabled,
  hostPlatformOs: currentDesktopHostOs,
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
