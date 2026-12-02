// Official API: https://codeforces.com/apiHelp — roughly 1 request per 2 seconds.
import { cfBucket, type Stats } from "../scoring.js";

const MIN_GAP_MS = 2100;
let lastCall = 0;
let queue: Promise<unknown> = Promise.resolve();

class CfError extends Error {}

function cf<T>(method: string, params: Record<string, string | number>): Promise<T> {
  const run = async () => {
    const wait = lastCall + MIN_GAP_MS - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastCall = Date.now();
    const url = new URL(`https://codeforces.com/api/${method}`);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));
    const res = await fetch(url);
    const json = (await res.json()) as { status: string; comment?: string; result: T };
    if (json.status !== "OK") throw new CfError(json.comment ?? `Codeforces ${method} failed`);
    return json.result;
  };
  const p = queue.then(run, run);
  queue = p.catch(() => {});
  return p;
}

interface CfSubmission {
  contestId?: number;
  creationTimeSeconds: number;
  verdict?: string;
  problem: { contestId?: number; index: string; rating?: number };
}

const isNotFound = (e: unknown) => e instanceof CfError && /not found/i.test(e.message);

export async function fetchCfUser(handle: string): Promise<{ handle: string; rating: number | null } | null> {
  try {
    const [u] = await cf<{ handle: string; rating?: number }[]>("user.info", { handles: handle });
    return { handle: u.handle, rating: u.rating ?? null };
  } catch (e) {
    if (isNotFound(e)) return null;
    throw e;
  }
}

export async function fetchCodeforces(handle: string): Promise<Stats | null> {
  const user = await fetchCfUser(handle);
  if (!user) return null;
  const subs = await cf<CfSubmission[]>("user.status", { handle });

  const seen = new Set<string>();
  const stats: Stats = { easy: 0, medium: 0, hard: 0, rating: user.rating };
  for (const s of subs) {
    const contestId = s.problem.contestId;
    // Skip non-OK, gym (contestId >= 100000), and unrated problems.
    if (s.verdict !== "OK" || !contestId || contestId >= 100000 || !s.problem.rating) continue;
    const key = `${contestId}${s.problem.index}`;
    if (seen.has(key)) continue;
    seen.add(key);
    stats[cfBucket(s.problem.rating)]++;
  }
  return stats;
}

/** Did `handle` submit a compile error to `problemId` (e.g. "4A") at or after `since` (unix seconds)? */
export async function hasCompileError(handle: string, problemId: string, since: number): Promise<boolean> {
  const subs = await cf<CfSubmission[]>("user.status", { handle, from: 1, count: 20 });
  return subs.some(
    (s) =>
      `${s.problem.contestId}${s.problem.index}` === problemId &&
      s.verdict === "COMPILATION_ERROR" &&
      s.creationTimeSeconds >= since
  );
}

/** Old, always-available problems used for the verification challenge. */
export const CHALLENGE_PROBLEMS = ["4A", "1A", "71A", "158A", "231A", "282A", "50A", "263A", "112A", "339A"];
