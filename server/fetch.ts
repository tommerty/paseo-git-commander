import { errorText, gitWrite, inOrder, isAuthError, type Repo } from "./git";

export interface FetchState {
  lastFetchedAt: number | null;
  fetchError: string | null;
  /** An auth error will repeat until the user acts, so auto-fetch waits for a manual Fetch. */
  autoFetchPaused: boolean;
}

const states = new Map<string, FetchState>();
const NEVER: FetchState = { lastFetchedAt: null, fetchError: null, autoFetchPaused: false };

export const fetchState = (repo: Repo): FetchState => states.get(repo.commonDir) ?? NEVER;

/** Fetches every remote. Worktrees of one repository share the fetch and its state. */
export function fetchAll(repo: Repo): Promise<void> {
  return inOrder(`fetch:${repo.commonDir}`, async () => {
    const args = [
      "-c",
      "gc.auto=0",
      "-c",
      "maintenance.auto=false",
      "fetch",
      "--all",
      "--prune",
      "--no-recurse-submodules",
      // An agent may be about to read the FETCH_HEAD of its own fetch.
      "--no-write-fetch-head",
    ];
    const attempt = () => gitWrite(repo.root, args, { timeout: 120_000 });
    try {
      await attempt().catch((error: unknown) => {
        // Paseo's own background fetch can hold a ref lock for a moment.
        if (!/cannot lock ref|unable to update local ref/i.test(errorText(error))) throw error;
        return new Promise((done) => setTimeout(done, 1000)).then(attempt);
      });
      states.set(repo.commonDir, {
        lastFetchedAt: Date.now(),
        fetchError: null,
        autoFetchPaused: false,
      });
    } catch (error) {
      states.set(repo.commonDir, {
        lastFetchedAt: fetchState(repo).lastFetchedAt,
        fetchError: errorText(error),
        autoFetchPaused: isAuthError(error),
      });
      throw error;
    }
  });
}
