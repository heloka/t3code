import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useUiStateStore } from "~/uiStateStore";

// Only arrays written by the environment filter carry a hidden selection. A manual
// project edit replaces that array, and no saved state survives a page reload.
const originalBySelection = new WeakMap<readonly string[], readonly string[]>();

export function applySidebarEnvironmentFilter(
  excluded: ReadonlySet<EnvironmentId>,
  filter?: (original: readonly string[]) => readonly string[],
) {
  const { sidebarProjectScopeKeys: current } = useUiStateStore.getState();
  const original = originalBySelection.get(current) ?? current;
  const keys = excluded.size === 0 ? [...original] : [...(filter?.(original) ?? current)];
  if (excluded.size > 0) originalBySelection.set(keys, original);
  useUiStateStore.setState({
    sidebarExcludedEnvironmentIds: [...excluded],
    sidebarProjectScopeKeys: keys,
  });
}
