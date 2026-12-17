import { lstat, open } from "node:fs/promises";
import { basename, join } from "node:path";
import { gitRead, type Repo } from "./git";
import { readWorkingTree, type Entry } from "./status";

const MAX_FILE_CHARS = 8_000;
const MAX_TOTAL_CHARS = 60_000;

const SAFE_ENV = /\.(example|sample|template|dist)$/i;
const SECRET =
  /^(\.env(\..+)?|.+\.env|\.npmrc|\.netrc|\.pgpass|\.git-credentials|id_(rsa|dsa|ecdsa|ed25519)|(.*[-_.])?(secrets?|credentials?)(\.(json|ya?ml|toml|ini|txt))?|.+\.(pem|key|p12|pfx|jks|keystore|kdbx|ppk|tfvars))$/i;
const GENERATED =
  /^(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?|cargo\.lock|composer\.lock|gemfile\.lock|poetry\.lock|uv\.lock|go\.sum|flake\.lock|.+\.min\.(js|css)|.+\.map)$/i;

export function isSecret(path: string): boolean {
  const name = basename(path);
  return SECRET.test(name) && !SAFE_ENV.test(name);
}

/** Why a file's contents stay out of the request, or null to include them. */
function leftOut(paths: readonly (string | null)[]): string | null {
  const known = paths.filter((path) => path !== null);
  if (known.some(isSecret)) return "may hold secrets, contents not included";
  if (known.some((path) => GENERATED.test(basename(path)))) return "generated, contents not included";
  return null;
}

const shorten = (text: string) =>
  text.length > MAX_FILE_CHARS ? `${text.slice(0, MAX_FILE_CHARS)}\n[cut short]\n` : text;

/** Plain output, whatever diff tools or colours the user set up. */
const DIFF = ["--no-ext-diff", "--no-textconv", "--no-color", "-M"];

async function readNewFile(repo: Repo, path: string): Promise<string> {
  const full = join(repo.root, path);
  // Following a link could read a file outside the repository.
  if (!(await lstat(full)).isFile()) return "[not a regular file]\n";
  const file = await open(full);
  try {
    const { buffer, bytesRead } = await file.read(Buffer.alloc(MAX_FILE_CHARS + 1), 0, MAX_FILE_CHARS + 1, 0);
    const bytes = buffer.subarray(0, bytesRead);
    return bytes.includes(0) ? "[binary]\n" : `${bytes.toString("utf8")}\n`;
  } finally {
    await file.close();
  }
}

async function describeEntry(repo: Repo, entry: Entry, hasCommits: boolean): Promise<string> {
  if (entry.index === "?" || !hasCommits)
    return `New file ${entry.path}\n${await readNewFile(repo, entry.path)}`;
  const paths = entry.origPath ? [entry.origPath, entry.path] : [entry.path];
  const { stdout } = await gitRead(repo.root, ["diff", ...DIFF, "HEAD", "--", ...paths], {
    literalPaths: true,
  });
  return stdout;
}

interface LastCommit {
  message: string;
  files: string[];
}

async function readLastCommit(repo: Repo): Promise<LastCommit> {
  const [message, files] = await Promise.all([
    gitRead(repo.root, ["log", "-1", "--format=%B"]),
    gitRead(repo.root, ["show", "--format=", "--name-only", "--no-renames", "-z", "HEAD"]),
  ]);
  return { message: message.stdout.trim(), files: files.stdout.split("\0").filter(Boolean) };
}

/**
 * The chosen changes as text for a model. Files that may hold secrets are named but never read.
 * Null when there is nothing to describe.
 */
export async function describeChanges(
  repo: Repo,
  { paths, amend }: { paths: readonly string[]; amend: boolean },
): Promise<string | null> {
  const wanted = new Set(paths);
  const tree = await readWorkingTree(repo);
  const entries = tree.entries.filter((entry) => wanted.has(entry.path));
  const list: string[] = [];
  const details: string[] = [];
  let used = 0;
  async function add(label: string, reason: string | null, read: () => Promise<string>) {
    if (!reason && used >= MAX_TOTAL_CHARS) reason = "left out to keep this short";
    list.push(reason ? `${label} (${reason})` : label);
    if (reason) return;
    const text = shorten(await read().catch(() => "[could not be read]\n"));
    used += text.length;
    details.push(text);
  }

  let intro = "";
  if (amend && tree.hasCommits) {
    const last = await readLastCommit(repo);
    intro = `These changes replace the last commit, which said:\n${last.message}\n\n`;
    for (const path of last.files)
      await add(`Already committed: ${path}`, leftOut([path]), async () => {
        const { stdout } = await gitRead(
          repo.root,
          ["show", "--format=", ...DIFF, "HEAD", "--", path],
          { literalPaths: true },
        );
        return stdout;
      });
  }
  for (const entry of entries) {
    const change = entry.index === "?" ? "New" : entry.worktree === "D" || entry.index === "D" ? "Deleted" : "Changed";
    const name = entry.origPath ? `${entry.origPath} -> ${entry.path}` : entry.path;
    await add(`${change}: ${name}`, leftOut([entry.path, entry.origPath]), () =>
      describeEntry(repo, entry, tree.hasCommits),
    );
  }
  if (list.length === 0) return null;
  return `${intro}Files:\n${list.join("\n")}\n\nContents:\n${details.join("\n")}`;
}
