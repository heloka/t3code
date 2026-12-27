import type { ConnectionTarget, PreparedConnection } from "@t3tools/client-runtime/connection";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import { useAtomValue } from "@effect/atom-react";
import * as Atom from "effect/reactivity/Atom";
import { isSavedLoopbackConnection } from "../connection/desktopLocal";
import { isLoopbackHostname } from "../environments/primary/target";
import { isLocalEnvironmentDisabled } from "../localEnvironment";
import { environmentPresentations } from "./presentation";
import {
  currentDesktopHostOs,
  hostEnvironmentIdAtom,
  type HostPlatformOs,
} from "./primaryEnvironment";
import { environmentSession } from "./session";

export function isClientHostEnvironment(
  environmentId: EnvironmentId,
  hostEnvironmentId: string | null,
  target: ConnectionTarget | null,
  isDesktopRenderer: boolean,
  preparedConnection?: Pick<PreparedConnection, "target" | "httpBaseUrl"> | null,
  localEnvironmentDisabled = false,
  hostOs: HostPlatformOs | null = null,
  serverOs?: HostPlatformOs,
): boolean {
  if (isDesktopRenderer && environmentId === hostEnvironmentId) return true;
  if (
    isDesktopRenderer &&
    localEnvironmentDisabled &&
    preparedConnection != null &&
    isSavedLoopbackConnection(preparedConnection) &&
    (hostOs === null || hostOs === serverOs)
  ) {
    return true;
  }
  if (target?._tag !== "PrimaryConnectionTarget") return false;
  if (isDesktopRenderer) return true;
  try {
    return isLoopbackHostname(new URL(target.httpBaseUrl).hostname);
  } catch {
    return false;
  }
}

export const clientHostEnvironmentAtom = Atom.family((environmentId: EnvironmentId | null) =>
  Atom.make((get) => {
    if (environmentId === null) return false;
    const target =
      get(environmentPresentations.presentationAtom(environmentId))?.entry.target ?? null;
    const isDesktopRenderer = window.desktopBridge !== undefined;
    const localEnvironmentDisabled = isLocalEnvironmentDisabled();
    const preparedConnection =
      isDesktopRenderer && localEnvironmentDisabled && target?._tag === "BearerConnectionTarget"
        ? Option.getOrNull(get(environmentSession.preparedConnectionValueAtom(environmentId)))
        : null;
    const hostOs = preparedConnection === null ? null : currentDesktopHostOs();
    return isClientHostEnvironment(
      environmentId,
      get(hostEnvironmentIdAtom),
      target,
      isDesktopRenderer,
      preparedConnection,
      localEnvironmentDisabled,
      hostOs,
      hostOs === null
        ? undefined
        : get(environmentSession.initialConfigValueAtom(environmentId))?.environment.platform.os,
    );
  }),
);

/** Whether the environment runs on the machine this client is on. */
export function useIsClientHostEnvironment(environmentId: EnvironmentId | null): boolean {
  return useAtomValue(clientHostEnvironmentAtom(environmentId));
}
