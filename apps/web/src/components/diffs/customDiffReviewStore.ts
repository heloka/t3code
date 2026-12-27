import { create } from "zustand";

interface CustomDiffReviewState {
  reviewedFingerprintsByScopeKey: Record<string, Readonly<Record<string, string>>>;
  discardingKeys: ReadonlySet<string>;
  setFileReviewed: (scopeKey: string, fileKey: string, fingerprint: string | null) => void;
  setDiscarding: (key: string, discarding: boolean) => void;
}

export const EMPTY_REVIEWED_FINGERPRINTS: Readonly<Record<string, string>> = {};

export const useCustomDiffReviewStore = create<CustomDiffReviewState>((set) => ({
  reviewedFingerprintsByScopeKey: {},
  discardingKeys: new Set(),
  setFileReviewed: (scopeKey, fileKey, fingerprint) =>
    set((state) => {
      const { [scopeKey]: current = {}, ...scopes } = state.reviewedFingerprintsByScopeKey;
      if ((current[fileKey] ?? null) === fingerprint) return state;
      const files = { ...current };
      if (fingerprint === null) delete files[fileKey];
      else files[fileKey] = fingerprint;
      if (Object.keys(files).length > 0) scopes[scopeKey] = files;
      const keys = Object.keys(scopes);
      if (keys.length > 100) delete scopes[keys[0]!];
      return { reviewedFingerprintsByScopeKey: scopes };
    }),
  setDiscarding: (key, discarding) =>
    set((state) => {
      const discardingKeys = new Set(state.discardingKeys);
      if (discarding) discardingKeys.add(key);
      else discardingKeys.delete(key);
      return { discardingKeys };
    }),
}));
