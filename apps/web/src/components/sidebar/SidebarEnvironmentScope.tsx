import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { EnvironmentMachineKind } from "@t3tools/contracts/environment";
import { useGT } from "gt-react";
import { MonitorIcon } from "lucide-react";

import { useRef } from "react";

import { useUiStateStore } from "~/uiStateStore";
import { EnvironmentMachineIcon } from "../EnvironmentMachineIcon";
import {
  Menu,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuRadioItemIndicator,
  MenuTrigger,
} from "../ui/menu";
import { SidebarHeaderIconButton } from "./SidebarThreadHeader";

export function SidebarEnvironmentScope({
  environments,
  machineByEnvironmentId,
  excludedEnvironmentIds,
  onChangeExcluded,
}: {
  readonly environments: readonly {
    readonly environmentId: EnvironmentId;
    readonly label: string;
  }[];
  readonly machineByEnvironmentId: ReadonlyMap<EnvironmentId, EnvironmentMachineKind>;
  readonly excludedEnvironmentIds: ReadonlySet<EnvironmentId>;
  readonly onChangeExcluded: (next: ReadonlySet<EnvironmentId>) => void;
}) {
  const gt = useGT();
  const savedScope = useRef<{
    readonly original: readonly string[];
    readonly filtered: readonly string[];
  } | null>(null);
  if (environments.length <= 1) return null;
  const included = environments.filter(
    ({ environmentId }) => !excludedEnvironmentIds.has(environmentId),
  );
  const selected =
    excludedEnvironmentIds.size > 0 && included.length === 1 ? included[0] : undefined;
  const isFiltered = excludedEnvironmentIds.size > 0 && included.length < environments.length;
  const allLabel = gt`All environments`;
  const label = selected
    ? gt`Environment: ${{ environment: selected.label }}`
    : gt({ context: "filter menu heading" })`Environment`;
  return (
    <Menu>
      <MenuTrigger render={<SidebarHeaderIconButton label={label} isActive={isFiltered} />}>
        {selected ? (
          <EnvironmentMachineIcon
            kind={machineByEnvironmentId.get(selected.environmentId) ?? "desktop"}
          />
        ) : (
          <MonitorIcon />
        )}
      </MenuTrigger>
      <MenuPopup align="end" finalFocus={(closeType) => closeType === "keyboard"}>
        <MenuRadioGroup
          value={selected?.environmentId ?? (isFiltered ? "__partial__" : "")}
          onValueChange={(value) => {
            const { sidebarProjectScopeKeys, setSidebarProjectScopeKeys } =
              useUiStateStore.getState();
            // The filter updates the store synchronously. A later project edit replaces the array.
            const saved = savedScope.current;
            const original = isFiltered
              ? saved?.filtered === sidebarProjectScopeKeys
                ? saved.original
                : null
              : sidebarProjectScopeKeys;
            if (value === "") {
              savedScope.current = null;
              onChangeExcluded(new Set());
              if (original) setSidebarProjectScopeKeys(original);
              return;
            }
            if (!environments.some(({ environmentId }) => environmentId === value)) return;
            onChangeExcluded(
              new Set(
                environments
                  .filter(({ environmentId }) => environmentId !== value)
                  .map(({ environmentId }) => environmentId),
              ),
            );
            savedScope.current = original
              ? {
                  original,
                  filtered: useUiStateStore.getState().sidebarProjectScopeKeys,
                }
              : null;
          }}
        >
          <MenuRadioItem value="" label={allLabel} closeOnClick>
            <span className="flex items-center gap-2">
              <MonitorIcon aria-hidden />
              <span className="min-w-0 flex-1 truncate">{allLabel}</span>
              <MenuRadioItemIndicator />
            </span>
          </MenuRadioItem>
          {environments.map(({ environmentId, label }) => (
            <MenuRadioItem key={environmentId} value={environmentId} label={label} closeOnClick>
              <span className="flex items-center gap-2">
                <EnvironmentMachineIcon
                  kind={machineByEnvironmentId.get(environmentId) ?? "desktop"}
                  aria-hidden
                />
                <span className="min-w-0 flex-1 truncate">{label}</span>
                <MenuRadioItemIndicator />
              </span>
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
      </MenuPopup>
    </Menu>
  );
}
