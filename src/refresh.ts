import type { Client, Guild } from "discord.js";
import { accounts, bestScore, daysAgo, guildMembers, guildSettings, snapshots, today, type Account, type Snapshot } from "./db.js";
import { fetchLeetCode } from "./fetchers/leetcode.js";
import { fetchCodeforces } from "./fetchers/codeforces.js";
import { score, TIERS, tierFor } from "./scoring.js";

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

/** Give a member the tier role for their score in one server. A failed fetch never strips roles. */
export async function syncMember(guild: Guild, discordId: string) {
  const member = await guild.members.fetch(discordId).catch((e) => {
    // Only forget membership when Discord says they're really not there, not on a network blip.
    if (e?.code === 10007 || e?.code === 10013) guildMembers.remove(guild.id, discordId);
    return null;
  });
  if (!member) return;
  guildMembers.add(guild.id, discordId);
  const best = bestScore(discordId);
  const target = best === null ? null : tierFor(best).name;
  for (const [name, id] of await tierRoles(guild)) {
    const has = member.roles.cache.has(id);
    if (name === target && !has) await member.roles.add(id);
    if (name !== target && has) await member.roles.remove(id);
  }
}

/** Sync one user's roles in every server the bot is in. */
export async function syncEverywhere(client: Client, discordId: string) {
  for (const guild of client.guilds.cache.values())
    await syncMember(guild, discordId).catch((e) => console.warn(`role sync failed for ${discordId} in ${guild.name}`, e));
}

/** Make sure tier roles exist in a server and every verified member there has the right roles. */
export async function syncGuild(guild: Guild) {
  await tierRoles(guild);
  const ids = new Set(accounts.allVerified().map((a) => a.discord_id));
  for (const id of ids) await syncMember(guild, id).catch((e) => console.warn(`role sync failed for ${id} in ${guild.name}`, e));
}

export async function syncAll(client: Client) {
  for (const guild of client.guilds.cache.values())
    await syncGuild(guild).catch((e) => console.error(`Role setup failed in ${guild.name}:`, e));
  console.log(`Roles synced in ${client.guilds.cache.size} servers`);
}

/** Daily: refresh every verified account, then re-sync roles everywhere. Failed fetches keep the last snapshot. */
export async function refreshAll(client: Client) {
  for (const a of accounts.allVerified()) {
    try {
      await refreshAccount(a);
    } catch (e) {
      console.warn(`refresh failed for ${a.platform}:${a.handle}, keeping last snapshot`, e);
    }
  }
  await syncAll(client);
}

/** Weekly: in each server with a weekly channel, post its top 5 members by Mediums gained over the last 7 days. */
export async function weeklyPost(client: Client) {
  const since = daysAgo(7);
  const gains = new Map<string, number>();
  for (const a of accounts.allVerified()) {
    const now = snapshots.latest(a.discord_id, a.platform);
    const then = snapshots.onOrBefore(a.discord_id, a.platform, since);
    if (!now || !then) continue;
    gains.set(a.discord_id, Math.max(gains.get(a.discord_id) ?? 0, now.medium - then.medium));
  }

  for (const s of guildSettings.all()) {
    if (!s.weekly_channel_id || !client.guilds.cache.has(s.guild_id)) continue;
    const members = guildMembers.idsIn(s.guild_id);
    const top = [...gains].filter(([id, g]) => g > 0 && members.has(id)).sort((x, y) => y[1] - x[1]).slice(0, 5);
    if (top.length === 0) continue;
    const lines = top.map(([id, g], i) => `${i + 1}. <@${id}> — **${g}** Mediums`);
    const channel = await client.channels.fetch(s.weekly_channel_id).catch(() => null);
    if (channel?.isSendable())
      await channel.send({ content: `🏆 **Most Mediums this week**\n${lines.join("\n")}`, allowedMentions: { parse: [] } }).catch(console.error);
  }
}
