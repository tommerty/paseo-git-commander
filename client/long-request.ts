let count = 0;

/** Repeats a request until its job is finished. See `server/jobs.ts`. */
export async function untilDone<Input extends object, Result>(
  call: (input: Input & { job: string }) => Promise<{ result: Result | null }>,
  input: Input,
): Promise<Result> {
  count += 1;
  const job = `${Date.now()}-${Math.random()}-${count}`;
  for (;;) {
    const { result } = await call({ ...input, job });
    if (result !== null) return result;
  }
}
