// Unofficial: this is the GraphQL endpoint leetcode.com itself uses. It can change without notice.
import type { Stats } from "../scoring.js";

const QUERY = `query ($username: String!) {
  matchedUser(username: $username) {
    username
    profile { aboutMe }
    submitStatsGlobal { acSubmissionNum { difficulty count } }
  }
  userContestRanking(username: $username) { rating attendedContestsCount }
}`;

export interface LcProfile {
  username: string;
  aboutMe: string;
  stats: Stats;
}

export async function fetchLeetCode(username: string): Promise<LcProfile | null> {
  const res = await fetch("https://leetcode.com/graphql", {
    method: "POST",
    headers: { "Content-Type": "application/json", Referer: "https://leetcode.com" },
    body: JSON.stringify({ query: QUERY, variables: { username } }),
  });
  if (!res.ok) throw new Error(`LeetCode HTTP ${res.status}`);
  const json = (await res.json()) as any;
  const user = json.data?.matchedUser;
  if (!user) return null;

  const counts: Record<string, number> = {};
  for (const x of user.submitStatsGlobal.acSubmissionNum) counts[x.difficulty] = x.count;
  const contest = json.data.userContestRanking;

  return {
    username: user.username,
    aboutMe: user.profile?.aboutMe ?? "",
    stats: {
      easy: counts.Easy ?? 0,
      medium: counts.Medium ?? 0,
      hard: counts.Hard ?? 0,
      rating: contest && contest.attendedContestsCount > 0 ? Math.round(contest.rating) : null,
    },
  };
}
