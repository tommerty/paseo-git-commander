import { spawn } from "node:child_process";
import { isAbsolute, resolve } from "node:path";

export class GitError extends Error {
  constructor(
    readonly code: number | null,
    readonly stderr: string,
    readonly stdout: string,
    timedOut: boolean,
  ) {
    super(
      timedOut
        ? "Git took too long and was stopped."
        : cleanMessage(stderr) || cleanMessage(stdout) || `Git failed (exit ${code})`,
    );
  }
}

function cleanMessage(text: string): string {
  return text
    .split("\n")
    .filter((line) => line.trim() && !line.startsWith("hint:"))
    .map((line) => line.replace(/^(fatal|error): /, ""))
    .join("\n")
    .trim()
    .slice(0, 600);
}

export interface GitOptions {
  input?: string;
  timeout?: number;
  /**
   * Takes paths as they are, so a file named `*.txt` is one file. Set it only on commands given
   * paths: `git stash` relies on path patterns itself and leaves untracked files behind with it.
   */
  literalPaths?: boolean;
  /** Exit codes returned instead of thrown. */
  accept?: readonly number[];
}

export interface GitResult {
  code: number;
  stdout: string;
  stderr: string;
}

const READ_TIMEOUT = 30_000;
/** Leaves time to approve a signature and for commit hooks to run. */
export const WRITE_TIMEOUT = 5 * 60_000;

function gitEnv(read: boolean): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  // A daemon started from a hook or worktree tool must not redirect every command.
  for (const name of ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_PREFIX"]) delete env[name];
  return {
    ...env,
    // Nobody can answer a prompt here. Agents and credential helpers still work.
    GIT_TERMINAL_PROMPT: "0",
    GIT_ASKPASS: "",
    SSH_ASKPASS: "",
    SSH_ASKPASS_REQUIRE: "never",
    GCM_INTERACTIVE: "0",
    GIT_EDITOR: "true",
    GIT_SEQUENCE_EDITOR: "true",
    GIT_MERGE_AUTOEDIT: "no",
    // English messages, for recognising auth errors and rejected pushes.
    LC_ALL: "C.UTF-8",
    LANGUAGE: "",
    // A read must never take the index lock from an agent's own Git command.
    ...(read ? { GIT_OPTIONAL_LOCKS: "0" } : null),
  };
}

function run(cwd: string, args: string[], options: GitOptions, read: boolean): Promise<GitResult> {
  return new Promise((done, fail) => {
    const child = spawn("git", options.literalPaths ? ["--literal-pathspecs", ...args] : args, {
      cwd,
      env: gitEnv(read),
      windowsHide: true,
    });
    let timedOut = false;
    const timer = setTimeout(
      () => {
        timedOut = true;
        child.kill("SIGTERM");
      },
      options.timeout ?? (read ? READ_TIMEOUT : WRITE_TIMEOUT),
    );
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => out.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => err.push(chunk));
    child.on("error", (error: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      fail(error.code === "ENOENT" ? new Error("Git or the workspace folder was not found.") : error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      const stdout = Buffer.concat(out).toString("utf8");
      const stderr = Buffer.concat(err).toString("utf8");
      if (code === 0 || (code !== null && options.accept?.includes(code)))
        done({ code, stdout, stderr });
      else fail(new GitError(code, stderr, stdout, timedOut));
    });
    // Git may exit before it reads all of stdin; its exit code already says why.
    child.stdin.on("error", () => {});
    child.stdin.end(options.input ?? "");
  });
}

export const gitRead = (cwd: string, args: string[], options: GitOptions = {}) =>
  run(cwd, args, options, true);
export const gitWrite = (cwd: string, args: string[], options: GitOptions = {}) =>
  run(cwd, args, options, false);

export interface Repo {
  /** Top of this worktree. Status paths are relative to it. */
  root: string;
  gitDir: string;
  /** Shared by every worktree of the repository. */
  commonDir: string;
}

export async function findRepo(cwd: string): Promise<Repo> {
  const { stdout } = await gitRead(cwd, [
    "rev-parse",
    "--show-toplevel",
    "--absolute-git-dir",
    "--git-common-dir",
  ]);
  const [root, gitDir, commonDir] = stdout.split("\n");
  return { root, gitDir, commonDir: isAbsolute(commonDir) ? commonDir : resolve(cwd, commonDir) };
}

const queues = new Map<string, Promise<unknown>>();

/** Runs tasks with the same key one after another. */
export function inOrder<T>(key: string, task: () => Promise<T>): Promise<T> {
  const previous = queues.get(key) ?? Promise.resolve();
  const next = previous.then(task, task);
  queues.set(key, next);
  const clear = () => {
    if (queues.get(key) === next) queues.delete(key);
  };
  next.then(clear, clear);
  return next;
}

const operations = new Map<string, string>();

export const currentOperation = (repo: Repo) => operations.get(repo.root) ?? null;

/** One write at a time per worktree, with a step the dropdown can show. */
export function writing<T>(
  repo: Repo,
  step: string,
  task: (setStep: (step: string) => void) => Promise<T>,
): Promise<T> {
  return inOrder(`worktree:${repo.root}`, async () => {
    const setStep = (next: string) => void operations.set(repo.root, next);
    setStep(step);
    try {
      return await task(setStep);
    } finally {
      operations.delete(repo.root);
    }
  });
}

const AUTH_ERROR =
  /terminal prompts disabled|could not read (username|password)|authentication failed|invalid (username|credentials)|bad credentials|permission denied|host key verification failed|agent refused operation|returned error: (401|403)|too many authentication failures/i;

export const isAuthError = (error: unknown) =>
  error instanceof GitError && AUTH_ERROR.test(error.stderr);

export const errorText = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

export const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? "" : "s"}`;
