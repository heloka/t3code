import {
  BearerConnectionTarget,
  type ConnectionTarget,
  type PreparedConnection,
} from "@t3tools/client-runtime/connection";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { type ServerConfig } from "@t3tools/contracts/server";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { describe, expect, it } from "vite-plus/test";

import { isClientHostEnvironment } from "./clientHostEnvironment";
import { createLocalEnvironmentIdAtom } from "./primaryEnvironment";

const LOOPBACK = EnvironmentId.make("loopback");
const FORWARDED_WIN = EnvironmentId.make("forwarded-win");
const REMOTE = EnvironmentId.make("remote");

function configWithOs(os: ServerConfig["environment"]["platform"]["os"]) {
  return {
    environment: {
      platform: { os },
    },
  } as Pick<ServerConfig, "environment">;
}

function localEnvironmentId(input: {
  primary: EnvironmentId | null;
  host: string | null;
  catalog: readonly (readonly [EnvironmentId, ConnectionTarget])[];
  prepared?: ReadonlyMap<EnvironmentId, Pick<PreparedConnection, "target" | "httpBaseUrl">>;
  configs?: ReadonlyMap<EnvironmentId, Pick<ServerConfig, "environment">>;
  localEnvironmentDisabled?: boolean;
  hostPlatformOs?: ServerConfig["environment"]["platform"]["os"] | null;
}) {
  const atom = createLocalEnvironmentIdAtom({
    primaryEnvironmentIdAtom: Atom.make(input.primary),
    hostEnvironmentIdAtom: Atom.make(input.host),
    catalogValueAtom: Atom.make({
      entries: new Map(input.catalog.map(([id, target]) => [id, { target }])),
    }),
    ...(input.prepared
      ? {
          preparedConnectionValueAtom: (environmentId) =>
            Atom.make(Option.fromUndefinedOr(input.prepared?.get(environmentId))),
        }
      : {}),
    ...(input.configs
      ? {
          initialConfigValueAtom: (environmentId) =>
            Atom.make(input.configs?.get(environmentId) ?? null),
        }
      : {}),
    ...(input.localEnvironmentDisabled !== undefined
      ? { isLocalEnvironmentDisabled: () => input.localEnvironmentDisabled === true }
      : {}),
    ...(input.hostPlatformOs !== undefined
      ? { hostPlatformOs: () => input.hostPlatformOs ?? null }
      : {}),
  });
  return AtomRegistry.make().get(atom);
}

describe("localEnvironmentIdAtom loopback fallback", () => {
  it("falls back only when desktop local environment is disabled and the loopback server matches host OS", () => {
    const forwardedWinTarget = new BearerConnectionTarget({
      environmentId: FORWARDED_WIN,
      label: "Forwarded Windows",
      connectionId: "saved-win",
    });
    const loopbackTarget = new BearerConnectionTarget({
      environmentId: LOOPBACK,
      label: "Local custom base-dir",
      connectionId: "saved-1",
    });
    const remoteTarget = new BearerConnectionTarget({
      environmentId: REMOTE,
      label: "Remote",
      connectionId: "saved-2",
    });
    const prepared = new Map<EnvironmentId, Pick<PreparedConnection, "target" | "httpBaseUrl">>([
      [REMOTE, { target: remoteTarget, httpBaseUrl: "https://remote.example" }],
      [FORWARDED_WIN, { target: forwardedWinTarget, httpBaseUrl: "http://127.0.0.1:13773" }],
      [LOOPBACK, { target: loopbackTarget, httpBaseUrl: "http://127.0.0.1:3774" }],
    ]);
    const configs = new Map<EnvironmentId, Pick<ServerConfig, "environment">>([
      [FORWARDED_WIN, configWithOs("windows")],
      [LOOPBACK, configWithOs("linux")],
    ]);
    const catalog = [
      [REMOTE, remoteTarget],
      [FORWARDED_WIN, forwardedWinTarget],
      [LOOPBACK, loopbackTarget],
    ] as const;

    expect(
      localEnvironmentId({
        primary: null,
        host: "other-home",
        catalog,
        prepared,
        configs,
        localEnvironmentDisabled: true,
        hostPlatformOs: "linux",
      }),
    ).toBe(LOOPBACK);

    expect(
      localEnvironmentId({
        primary: null,
        host: "other-home",
        catalog,
        prepared,
        configs,
        localEnvironmentDisabled: false,
        hostPlatformOs: "darwin",
      }),
    ).toBeNull();
  });

  it("recognizes loopback bearer targets only when local environment is disabled", () => {
    const loopbackBearer = new BearerConnectionTarget({
      environmentId: LOOPBACK,
      label: "Loopback",
      connectionId: "saved-1",
    });
    const isLocal = (serverOs?: "darwin" | "windows") =>
      isClientHostEnvironment(
        LOOPBACK,
        "other",
        loopbackBearer,
        true,
        { target: loopbackBearer, httpBaseUrl: "http://localhost:3774" },
        true,
        "darwin",
        serverOs,
      );
    expect(isLocal("windows")).toBe(false);
    expect(isLocal()).toBe(false);
    expect(isLocal("darwin")).toBe(true);
    expect(
      isClientHostEnvironment(
        LOOPBACK,
        "other",
        loopbackBearer,
        true,
        {
          target: loopbackBearer,
          httpBaseUrl: "http://127.0.0.1:3774",
        },
        true,
      ),
    ).toBe(true);
    expect(
      isClientHostEnvironment(
        LOOPBACK,
        "other",
        loopbackBearer,
        true,
        {
          target: loopbackBearer,
          httpBaseUrl: "http://127.0.0.1:3774",
        },
        false,
      ),
    ).toBe(false);
    expect(
      isClientHostEnvironment(
        LOOPBACK,
        "other",
        loopbackBearer,
        true,
        {
          target: loopbackBearer,
          httpBaseUrl: "https://remote.example",
        },
        true,
      ),
    ).toBe(false);
  });
});
