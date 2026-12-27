import { create } from "zustand";

interface CustomDiffReviewState {
  reviewedFingerprintsByScopeKey: Record<string, Readonly<Record<string, string>>>;
  discardingKeys: ReadonlySet<string>;
  setFileReviewed: (scopeKey: string, filePath: string, fingerprint: string | null) => void;
  setDiscarding: (key: string, discarding: boolean) => void;
}

export const EMPTY_REVIEWED_FINGERPRINTS: Readonly<Record<string, string>> = {};

export const useCustomDiffReviewStore = create<CustomDiffReviewState>((set) => ({
  reviewedFingerprintsByScopeKey: {},
  discardingKeys: new Set(),
  setFileReviewed: (scopeKey, filePath, fingerprint) =>
    set((state) => {
      const current = state.reviewedFingerprintsByScopeKey[scopeKey] ?? {};
      if (fingerprint === null) {
        if (!(filePath in current)) return state;
        const { [filePath]: _removed, ...rest } = current;
        return {
          reviewedFingerprintsByScopeKey: {
            ...state.reviewedFingerprintsByScopeKey,
            [scopeKey]: rest,
          },
        };
      }
      if (current[filePath] === fingerprint) return state;
      return {
        reviewedFingerprintsByScopeKey: {
          ...state.reviewedFingerprintsByScopeKey,
          [scopeKey]: { ...current, [filePath]: fingerprint },
        },
      };
    }),
  setDiscarding: (key, discarding) =>
    set((state) => {
      const discardingKeys = new Set(state.discardingKeys);
      if (discarding) discardingKeys.add(key);
      else discardingKeys.delete(key);
      return { discardingKeys };
    }),
}));
