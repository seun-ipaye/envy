// All scoring lives here so tuning means changing constants in one file.

export type Platform = "lc" | "cf";

export interface Stats {
  easy: number;
  medium: number;
  hard: number;
  /** Current contest rating, or null if the user has never done a rated contest. */
  rating: number | null;
}

export const WEIGHTS = { easy: 1, medium: 3, hard: 6 } as const;

/** Contest multiplier: 1 + clamp((rating - base) / scale, 0, cap). */
export const CONTEST = {
  lc: { base: 1500, scale: 5000, cap: 0.15 },
  cf: { base: 1100, scale: 5000, cap: 0.15 },
} as const;

/** Codeforces problem-rating cutoffs into LeetCode-style buckets. */
export const CF_BUCKETS = { mediumFrom: 1200, hardFrom: 1700 } as const;

export function cfBucket(problemRating: number): "easy" | "medium" | "hard" {
  if (problemRating >= CF_BUCKETS.hardFrom) return "hard";
  if (problemRating >= CF_BUCKETS.mediumFrom) return "medium";
  return "easy";
}

export function contestMultiplier(
  platform: Platform,
  rating: number | null,
): number {
  if (rating === null) return 1;
  const { base, scale, cap } = CONTEST[platform];
  return 1 + Math.min(Math.max((rating - base) / scale, 0), cap);
}

export function basePoints(s: Stats): number {
  return (
    s.easy * WEIGHTS.easy + s.medium * WEIGHTS.medium + s.hard * WEIGHTS.hard
  );
}

export function score(platform: Platform, s: Stats): number {
  return Math.round(basePoints(s) * contestMultiplier(platform, s.rating));
}

export const TIERS = [
  { name: "Bronze", min: 0 },
  { name: "Silver", min: 250 },
  { name: "Gold", min: 600 },
  { name: "Platinum", min: 1100 },
  { name: "Diamond", min: 1800 },
  { name: "Master", min: 2800 },
  { name: "Grandmaster", min: 4500 },
] as const;

export function tierFor(points: number): (typeof TIERS)[number] {
  let tier: (typeof TIERS)[number] = TIERS[0];
  for (const t of TIERS) if (points >= t.min) tier = t;
  return tier;
}
