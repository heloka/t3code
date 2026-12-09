import { isClientHostEnvironment } from "./clientHostEnvironment";
import {
  BearerConnectionTarget,
  type ConnectionTarget,
  type PreparedConnection,
  PrimaryConnectionTarget,
  SshConnectionTarget,
  RelayConnectionTarget,
} from "@t3tools/client-runtime/connection";
import { EnvironmentId, type ServerConfig } from "@t3tools/contracts";
import * as Option from "effect/Option";
import { Atom, AtomRegistry } from "effect/reactivity";
import { describe, expect, it } from "vite-plus/test";

import { createLocalEnvironmentIdAtom } from "./primaryEnvironment";

const PRIMARY = EnvironmentId.make("primary");
const SERVICE = EnvironmentId.make("service");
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
  catalog: ReadonlyArray<EnvironmentId | readonly [EnvironmentId, ConnectionTarget]>;
  prepared?: ReadonlyMap<EnvironmentId, Pick<PreparedConnection, "target" | "httpBaseUrl">>;
  configs?: ReadonlyMap<EnvironmentId, Pick<ServerConfig, "environment">>;
  localEnvironmentDisabled?: boolean;
  hostPlatformOs?: ServerConfig["environment"]["platform"]["os"] | null;
}) {
  const atom = createLocalEnvironmentIdAtom({
    primaryEnvironmentIdAtom: Atom.make(input.primary),
    hostEnvironmentIdAtom: Atom.make(input.host),
    catalogValueAtom: Atom.make({
      entries: new Map(
        input.catalog.map((entry) =>
          Array.isArray(entry) ? [entry[0], { target: entry[1] }] : [entry, null],
        ),
      ),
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

describe("localEnvironmentIdAtom", () => {
  it("uses the connected background service sharing the app's T3 home when there is no primary", () => {
    expect(localEnvironmentId({ primary: null, host: "service", catalog: [REMOTE, SERVICE] })).toBe(
      SERVICE,
    );
  });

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

    // Linux desktop with localEnvironmentEnabled: false skips forwarded Windows loopback and picks Linux loopback.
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

    // macOS desktop with localEnvironmentEnabled: true never steals a loopback connection during boot.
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
});

it("recognizes the desktop host service and direct browser loopback, excluding remote primaries", () => {
  const target = (httpBaseUrl: string) =>
    new PrimaryConnectionTarget({
      environmentId: PRIMARY,
      label: "Local",
      httpBaseUrl,
      wsBaseUrl: "ws://localhost/ws",
    });
  const loopbackBearer = new BearerConnectionTarget({
    environmentId: LOOPBACK,
    label: "Loopback",
    connectionId: "saved-1",
  });
  expect(isClientHostEnvironment(SERVICE, "service", null, true)).toBe(true);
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
  expect(isClientHostEnvironment(REMOTE, "service", target("https://remote.example"), false)).toBe(
    false,
  );
  expect(isClientHostEnvironment(PRIMARY, null, target("http://localhost:3000"), false)).toBe(true);
  expect(isClientHostEnvironment(PRIMARY, null, target("http://127.0.0.1:3000"), false)).toBe(true);
  expect(isClientHostEnvironment(PRIMARY, null, target("https://remote.example"), true)).toBe(true);
  expect(isClientHostEnvironment(REMOTE, null, null, true)).toBe(false);
  for (const target of [
    new SshConnectionTarget({ environmentId: REMOTE, label: "SSH", connectionId: "ssh-1" }),
    new RelayConnectionTarget({ environmentId: REMOTE, label: "Relay" }),
  ]) {
    expect(isClientHostEnvironment(REMOTE, "service", target, true)).toBe(false);
  }
});
