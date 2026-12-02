import { test } from "node:test";
import assert from "node:assert/strict";
import { cfBucket, contestMultiplier, score, tierFor } from "./scoring.js";

test("typical LC profile, no contests", () => {
  assert.equal(score("lc", { easy: 150, medium: 250, hard: 50, rating: null }), 1200);
});

test("LC contest multiplier curve", () => {
  assert.equal(contestMultiplier("lc", 1400), 1);
  assert.equal(contestMultiplier("lc", 1500), 1);
  assert.ok(Math.abs(contestMultiplier("lc", 2000) - 1.1) < 1e-9);
  assert.equal(contestMultiplier("lc", 3000), 1.15);
});

test("CF curve is shifted 400 below LC", () => {
  assert.equal(contestMultiplier("cf", 1600), contestMultiplier("lc", 2000));
  assert.equal(contestMultiplier("cf", 1100), 1);
});

test("CF buckets", () => {
  assert.equal(cfBucket(800), "easy");
  assert.equal(cfBucket(1100), "easy");
  assert.equal(cfBucket(1200), "medium");
  assert.equal(cfBucket(1600), "medium");
  assert.equal(cfBucket(1700), "hard");
});

test("tiers", () => {
  assert.equal(tierFor(0).name, "Bronze");
  assert.equal(tierFor(599).name, "Silver");
  assert.equal(tierFor(1200).name, "Platinum");
  assert.equal(tierFor(2800).name, "Master");
  assert.equal(tierFor(9999).name, "Grandmaster");
});
