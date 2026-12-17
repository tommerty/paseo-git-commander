/** The daemon drops a plugin request after 30 seconds, so a slow one answers "not yet" before that. */
const ANSWER_WITHIN = 20_000;
/** How long a result waits for an app that went away. */
const KEEP_FOR = 10 * 60_000;

const jobs = new Map<string, Promise<unknown>>();

/**
 * Starts a task once per job ID and waits for it. Null means it is still running, and the caller
 * asks again with the same ID.
 */
export async function awaitJob<T>(
  id: string,
  start: () => Promise<T>,
  answerWithin = ANSWER_WITHIN,
): Promise<{ result: T | null }> {
  let job = jobs.get(id) as Promise<T> | undefined;
  if (!job) {
    job = start();
    jobs.set(id, job);
    const expire = () => void setTimeout(() => jobs.delete(id), KEEP_FOR).unref();
    job.then(expire, expire);
  }
  let timer: NodeJS.Timeout | undefined;
  const notYet = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), answerWithin);
  });
  try {
    return { result: await Promise.race([job, notYet]) };
  } finally {
    clearTimeout(timer);
  }
}
