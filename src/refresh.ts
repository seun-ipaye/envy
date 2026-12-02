import type { Client, Guild } from "discord.js";
import { accounts, bestScore, daysAgo, snapshots, today, type Account, type Snapshot } from "./db.js";
import { fetchLeetCode } from "./fetchers/leetcode.js";
import { fetchCodeforces } from "./fetchers/codeforces.js";
import { score, TIERS, tierFor } from "./scoring.js";
import { config } from "./config.js";

/** Fetch fresh stats for one account and save today's snapshot. */
export async function refreshAccount(a: Pick<Account, "discord_id" | "platform" | "handle">): Promise<Snapshot> {
  const stats = a.platform === "lc" ? (await fetchLeetCode(a.handle))?.stats : await fetchCodeforces(a.handle);
  if (!stats) throw new Error(`${a.platform} account ${a.handle} not found`);
  const snap: Snapshot = { discord_id: a.discord_id, platform: a.platform, date: today(), ...stats, score: score(a.platform, stats) };
  snapshots.insert(snap);
  return snap;
}

/** Find the tier roles by name, creating any that are missing. */
export async function tierRoles(guild: Guild) {
  const roles = await guild.roles.fetch();
  const map = new Map<string, string>();
  for (const t of TIERS) {
    let role = roles.find((r) => r.name === t.name);
    role ??= await guild.roles.create({ name: t.name, reason: "Envy tier role" });
    map.set(t.name, role.id);
  }
  return map;
}

/** Apply verified + tier roles from what's in the DB. A failed fetch never strips roles. */
/** On startup: make sure tier roles exist and everyone verified has the right roles. */
export async function syncAll(guild: Guild) {
  await tierRoles(guild);
  const ids = new Set(accounts.allVerified().map((a) => a.discord_id));
  for (const id of ids) await syncMember(guild, id).catch((e) => console.warn(`role sync failed for ${id}`, e));
  console.log(`Roles ready, synced ${ids.size} verified members`);
}

export async function syncMember(guild: Guild, discordId: string) {
  const member = await guild.members.fetch(discordId).catch(() => null);
  if (!member) return;
  const verified = accounts.forUser(discordId).some((a) => a.verified);
  if (config.verifiedRoleId) {
    if (verified) await member.roles.add(config.verifiedRoleId);
    else await member.roles.remove(config.verifiedRoleId);
  }
  const best = bestScore(discordId);
  const target = best === null ? null : tierFor(best).name;
  for (const [name, id] of await tierRoles(guild)) {
    const has = member.roles.cache.has(id);
    if (name === target && !has) await member.roles.add(id);
    if (name !== target && has) await member.roles.remove(id);
  }
}

/** Daily: refresh every verified account, then re-sync roles. Failed fetches keep the last snapshot. */
export async function refreshAll(client: Client) {
  const guild = await client.guilds.fetch(config.guildId);
  const users = new Set<string>();
  for (const a of accounts.allVerified()) {
    try {
      await refreshAccount(a);
    } catch (e) {
      console.warn(`refresh failed for ${a.platform}:${a.handle}, keeping last snapshot`, e);
    }
    users.add(a.discord_id);
  }
  for (const id of users) await syncMember(guild, id).catch((e) => console.warn(`role sync failed for ${id}`, e));
  console.log(`Refreshed ${users.size} users`);
}

/** Weekly: post the top 5 by Mediums gained over the last 7 days. */
export async function weeklyPost(client: Client) {
  if (!config.weeklyChannelId) return;
  const since = daysAgo(7);
  const gains = new Map<string, number>();
  for (const a of accounts.allVerified()) {
    const now = snapshots.latest(a.discord_id, a.platform);
    const then = snapshots.onOrBefore(a.discord_id, a.platform, since);
    if (!now || !then) continue;
    gains.set(a.discord_id, Math.max(gains.get(a.discord_id) ?? 0, now.medium - then.medium));
  }
  const top = [...gains].filter(([, g]) => g > 0).sort((x, y) => y[1] - x[1]).slice(0, 5);
  if (top.length === 0) return;
  const channel = await client.channels.fetch(config.weeklyChannelId);
  if (!channel?.isSendable()) return;
  const lines = top.map(([id, g], i) => `${i + 1}. <@${id}> — **${g}** Mediums`);
  await channel.send({ content: `🏆 **Most Mediums this week**\n${lines.join("\n")}`, allowedMentions: { parse: [] } });
}
