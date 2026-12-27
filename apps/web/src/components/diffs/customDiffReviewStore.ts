import { create } from "zustand";

interface CustomDiffReviewState {
  reviewedFingerprintsByScopeKey: Record<string, Readonly<Record<string, string>>>;
  discardingPath: string | null;
  setFileReviewed: (scopeKey: string, filePath: string, fingerprint: string | null) => void;
  setDiscardingPath: (filePath: string | null) => void;
}

export const EMPTY_REVIEWED_FINGERPRINTS: Readonly<Record<string, string>> = {};

export const useCustomDiffReviewStore = create<CustomDiffReviewState>((set) => ({
  reviewedFingerprintsByScopeKey: {},
  discardingPath: null,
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
  setDiscardingPath: (filePath) => set({ discardingPath: filePath }),
}));
