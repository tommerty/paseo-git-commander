import { fetchAll, fetchState } from "./fetch";
import { errorText, findRepo, type Repo } from "./git";

export interface AutoFetchOptions {
  listDirectories(): Promise<string[]>;
  /** Null while auto-fetch is off. */
  intervalMs(): Promise<number | null>;
  /** How often to look for repositories that are due. */
  tickMs?: number;
}

export async function fetchDue(
  directories: readonly string[],
  intervalMs: number,
  now = Date.now(),
  attempts = new Map<string, number>(),
): Promise<string[]> {
  const repos = new Map<string, Repo>();
  for (const directory of directories) {
    // A workspace can be a plain folder, or its folder can be gone.
    const repo = await findRepo(directory).catch(() => null);
    if (repo && !repos.has(repo.commonDir)) repos.set(repo.commonDir, repo);
  }
  const fetched: string[] = [];
  for (const [key, repo] of repos) {
    const { lastFetchedAt, autoFetchPaused } = fetchState(repo);
    // Failed attempts count too, so an unreachable remote is tried once per interval.
    const last = Math.max(lastFetchedAt ?? 0, attempts.get(key) ?? 0);
    if (autoFetchPaused || now - last < intervalMs) continue;
    attempts.set(key, now);
    try {
      await fetchAll(repo);
      fetched.push(key);
    } catch (error) {
      console.error(`Auto-fetch failed in ${repo.root}: ${errorText(error)}`);
    }
  }
  return fetched;
}

export function startAutoFetch(options: AutoFetchOptions): () => void {
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;
  const attempts = new Map<string, number>();
  async function tick() {
    try {
      const intervalMs = await options.intervalMs();
      if (intervalMs !== null && !stopped)
        await fetchDue(await options.listDirectories(), intervalMs, Date.now(), attempts);
    } catch (error) {
      console.error(`Auto-fetch could not run: ${errorText(error)}`);
    }
    if (!stopped) timer = setTimeout(() => void tick(), options.tickMs ?? 30_000);
  }
  void tick();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
