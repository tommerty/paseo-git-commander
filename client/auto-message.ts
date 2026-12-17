import type { ChangedFile, GitStatus } from "../shared/contracts";
import type { WorkspaceState } from "./store";

/** Tells one set of changes from another, so the same one is not written up twice. */
export const changesKey = (files: readonly ChangedFile[], amend: boolean): string =>
  JSON.stringify([
    amend,
    files.map(({ path, kind, additions, deletions }) => [path, kind, additions, deletions]),
  ]);

/** The files to write a message for when the dropdown opens, or null to leave the box alone. */
export function filesToDescribe(status: GitStatus, state: WorkspaceState): ChangedFile[] | null {
  const { message, generated, generatedFor, generating, amend, unticked } = state;
  // While amending, an empty box keeps the current message.
  if (generating || amend || status.inProgress) return null;
  if (message.trim() && message !== generated) return null;
  const files = status.files.filter((file) => !unticked.has(file.path));
  return files.length > 0 && changesKey(files, false) !== generatedFor ? files : null;
}
