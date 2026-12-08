import type { EnvironmentId, EnvironmentMachineKind } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { MonitorIcon } from "lucide-react";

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
  environmentScopeId,
  onChange,
}: {
  readonly environments: readonly {
    readonly environmentId: EnvironmentId;
    readonly label: string;
  }[];
  readonly machineByEnvironmentId: ReadonlyMap<EnvironmentId, EnvironmentMachineKind>;
  readonly environmentScopeId: EnvironmentId | null;
  readonly onChange: (environmentId: EnvironmentId | null) => void;
}) {
  const gt = useGT();
  if (environments.length <= 1) return null;
  const selected = environments.find(({ environmentId }) => environmentId === environmentScopeId);
  const allLabel = gt`All environments`;
  const label = selected
    ? gt`Environment: ${{ environment: selected.label }}`
    : gt({ context: "filter menu heading" })`Environment`;
  return (
    <Menu>
      <MenuTrigger
        render={<SidebarHeaderIconButton label={label} isActive={selected !== undefined} />}
      >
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
          value={selected?.environmentId ?? ""}
          onValueChange={(value) =>
            onChange(
              environments.find(({ environmentId }) => environmentId === value)?.environmentId ??
                null,
            )
          }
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
