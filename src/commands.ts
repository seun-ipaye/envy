import { randomBytes } from "node:crypto";
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  EmbedBuilder,
  InteractionContextType,
  MessageFlags,
  ModalBuilder,
  PermissionFlagsBits,
  SlashCommandBuilder,
  StringSelectMenuBuilder,
  TextInputBuilder,
  TextInputStyle,
  type ButtonInteraction,
  type ChatInputCommandInteraction,
  type ModalSubmitInteraction,
  type StringSelectMenuInteraction,
} from "discord.js";
import { accounts, guildSettings, snapshots, today, type Account } from "./db.js";
import { syncEverywhere, syncGuild, tierRoles } from "./refresh.js";
import { fetchLeetCode } from "./fetchers/leetcode.js";
import { CHALLENGE_PROBLEMS, fetchCfUser, fetchCodeforces, hasCompileError } from "./fetchers/codeforces.js";
import { score, TIERS, tierFor, type Platform, type Stats } from "./scoring.js";

const CF_WINDOW_SEC = 5 * 60;
const NAMES: Record<Platform, string> = { lc: "LeetCode", cf: "Codeforces" };

export const commandData = [
  new SlashCommandBuilder().setName("ping").setDescription("Check that the bot is alive"),
  new SlashCommandBuilder().setName("link").setDescription("Link a LeetCode or Codeforces account"),
  new SlashCommandBuilder().setName("verify").setDescription("Finish verifying your linked account"),
  new SlashCommandBuilder().setName("unlink").setDescription("Remove a linked account"),
  new SlashCommandBuilder().setName("profile").setDescription("Show someone's stats")
    .addUserOption((o) => o.setName("user").setDescription("Defaults to you")),
  new SlashCommandBuilder().setName("leaderboard").setDescription("Top members by score"),
  new SlashCommandBuilder().setName("setup").setDescription("Create tier roles and check permissions (admins)")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),
  new SlashCommandBuilder().setName("panel").setDescription("Post the verify panel in this channel (admins)")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),
  new SlashCommandBuilder().setName("weekly").setDescription("Turn the weekly Mediums post on or off (admins)")
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .addChannelOption((o) =>
      o.setName("channel").setDescription("Where to post. Leave empty to turn it off")
        .addChannelTypes(ChannelType.GuildText, ChannelType.GuildAnnouncement)
    ),
].map((c) => ({ ...c.toJSON(), contexts: [InteractionContextType.Guild] }));

function menu(customId: string, placeholder: string, options: { label: string; value: string }[]) {
  return new ActionRowBuilder<StringSelectMenuBuilder>().addComponents(
    new StringSelectMenuBuilder().setCustomId(customId).setPlaceholder(placeholder).addOptions(options)
  );
}

// ---- slash commands ----

export async function handle(i: ChatInputCommandInteraction) {
  switch (i.commandName) {
    case "ping":
      return i.reply(`Pong! ${i.client.ws.ping}ms`);
    case "link":
      return linkPrompt(i);
    case "verify":
      return verify(i);
    case "profile":
      return profile(i);
    case "leaderboard":
      return leaderboard(i);
    case "setup":
      return setup(i);
    case "weekly":
      return weekly(i);
    case "panel":
      return panel(i);
    case "unlink": {
      const linked = accounts.forUser(i.user.id);
      if (linked.length === 0) return i.reply({ content: "You haven't linked anything.", flags: MessageFlags.Ephemeral });
      return i.reply({
        flags: MessageFlags.Ephemeral,
        content: "Which account do you want to remove?",
        components: [menu("unlink", "Pick an account", linked.map((a) => ({ label: `${NAMES[a.platform]} · ${a.handle}`, value: a.platform })))],
      });
    }
  }
}

// ---- dropdowns ----

export async function handleSelect(i: StringSelectMenuInteraction) {
  const platform = i.values[0] as Platform;
  if (i.customId === "link") {
    const input = new TextInputBuilder()
      .setCustomId("handle")
      .setLabel(`Your ${NAMES[platform]} ${platform === "lc" ? "username" : "handle"}`)
      .setStyle(TextInputStyle.Short)
      .setRequired(true)
      .setMaxLength(40);
    return i.showModal(
      new ModalBuilder()
        .setCustomId(`link:${platform}`)
        .setTitle(`Link ${NAMES[platform]}`)
        .addComponents(new ActionRowBuilder<TextInputBuilder>().addComponents(input))
    );
  }
  if (i.customId === "unlink") {
    accounts.remove(i.user.id, platform);
    await syncEverywhere(i.client, i.user.id);
    return i.update({ content: `Unlinked ${NAMES[platform]}.`, components: [] });
  }
}

// ---- username form ----

export async function handleModal(i: ModalSubmitInteraction) {
  const [kind, platform] = i.customId.split(":") as [string, Platform];
  if (kind !== "link") return;
  const content = startLink(i.user.id, platform, i.fields.getTextInputValue("handle").trim());
  if (i.isFromMessage()) return i.update({ content, components: [] });
  return i.reply({ content, flags: MessageFlags.Ephemeral });
}

function startLink(discordId: string, platform: Platform, handle: string): string {
  if (accounts.takenBy(platform, handle, discordId)) return `That ${NAMES[platform]} account is already linked to someone else.`;

  if (platform === "lc") {
    const code = `envy-${randomBytes(3).toString("hex")}`;
    accounts.startLink({ discord_id: discordId, platform, handle, code, challenge: null, challenge_started: null });
    return (
      `1. Go to https://leetcode.com/profile/ and paste \`${code}\` anywhere in your **Summary**, then save.\n` +
      `2. Run \`/verify\`.\nYou can delete the code once you're verified.`
    );
  }

  const challenge = CHALLENGE_PROBLEMS[Math.floor(Math.random() * CHALLENGE_PROBLEMS.length)];
  const started = Math.floor(Date.now() / 1000);
  accounts.startLink({ discord_id: discordId, platform, handle, code: null, challenge, challenge_started: started });
  const [contest, index] = [challenge.slice(0, -1), challenge.slice(-1)];
  return (
    `Within 5 minutes, submit anything that **fails to compile** to ` +
    `https://codeforces.com/problemset/problem/${contest}/${index} as **${handle}**, then run \`/verify\`.`
  );
}

// ---- verification ----

function linkPrompt(i: ChatInputCommandInteraction | ButtonInteraction) {
  return i.reply({
    flags: MessageFlags.Ephemeral,
    content: "Which site do you want to link?",
    components: [menu("link", "Pick a site", [
      { label: "LeetCode", value: "lc" },
      { label: "Codeforces", value: "cf" },
    ])],
  });
}

async function verify(i: ChatInputCommandInteraction | ButtonInteraction) {
  const all = accounts.forUser(i.user.id);
  const pending = all.filter((a) => !a.verified);
  if (pending.length === 0) {
    const content = all.length ? "You're already verified. Use `/link` to add another account." : "Run `/link` first.";
    return i.reply({ content, flags: MessageFlags.Ephemeral });
  }
  await i.deferReply({ flags: MessageFlags.Ephemeral });
  const lines: string[] = [];
  for (const a of pending) lines.push(await verifyOne(i.user.id, a));
  await syncEverywhere(i.client, i.user.id);
  return i.editReply(lines.join("\n"));
}

async function verifyOne(discordId: string, acc: Account): Promise<string> {
  const name = NAMES[acc.platform];
  try {
    let handle: string;
    let stats: Stats;

    if (acc.platform === "lc") {
      const p = await fetchLeetCode(acc.handle);
      if (!p) return `${name}: user **${acc.handle}** not found.`;
      if (!acc.code || !p.aboutMe.includes(acc.code))
        return `${name}: couldn't find \`${acc.code}\` in your summary yet. Save it and try again.`;
      handle = p.username;
      stats = p.stats;
    } else {
      if (!acc.challenge || !acc.challenge_started) return `${name}: no active challenge. Run \`/link\` again.`;
      if (Date.now() / 1000 - acc.challenge_started > CF_WINDOW_SEC)
        return `${name}: the 5-minute window expired. Run \`/link\` again for a new problem.`;
      const u = await fetchCfUser(acc.handle);
      if (!u) return `${name}: user **${acc.handle}** not found.`;
      if (!(await hasCompileError(u.handle, acc.challenge, acc.challenge_started)))
        return `${name}: no compile error on ${acc.challenge} yet. It can take a few seconds to show up.`;
      handle = u.handle;
      const s = await fetchCodeforces(handle);
      if (!s) return `${name}: user **${handle}** not found.`;
      stats = s;
    }

    if (accounts.takenBy(acc.platform, handle, discordId)) return `${name}: that account is already linked to someone else.`;

    accounts.markVerified(discordId, acc.platform, handle);
    const pts = score(acc.platform, stats);
    snapshots.insert({ discord_id: discordId, platform: acc.platform, date: today(), ...stats, score: pts });
    return `✅ ${name}: verified **${handle}**. Score **${pts}** (${tierFor(pts).name}).`;
  } catch (e) {
    console.error(e);
    return `${name} isn't responding right now. Try again in a minute.`;
  }
}

// ---- stats ----

/** One line block per verified account, or null if the user has none. */
function profileText(discordId: string): string | null {
  const lines: string[] = [];
  for (const a of accounts.forUser(discordId)) {
    if (!a.verified) continue;
    const s = snapshots.latest(discordId, a.platform);
    if (!s) continue;
    lines.push(
      `**${NAMES[a.platform]}** · ${a.handle} — score **${s.score}** (${tierFor(s.score).name})\n` +
        `E ${s.easy} · M ${s.medium} · H ${s.hard}` + (s.rating ? ` · rating ${s.rating}` : "")
    );
  }
  return lines.length ? lines.join("\n") : null;
}

async function profile(i: ChatInputCommandInteraction) {
  const user = i.options.getUser("user") ?? i.user;
  const text = profileText(user.id);
  if (!text) return i.reply({ content: `${user} hasn't linked an account yet.`, allowedMentions: { parse: [] } });
  return i.reply({ content: `${user}\n${text}`, allowedMentions: { parse: [] } });
}

async function leaderboard(i: ChatInputCommandInteraction) {
  if (!i.guildId) return;
  const rows = snapshots.leaderboard(i.guildId, 15);
  if (rows.length === 0) return i.reply("Nobody's on the board yet.");
  const lines = rows.map((r, n) => `${n + 1}. <@${r.discord_id}> — **${r.score}** (${tierFor(r.score).name}, ${NAMES[r.platform]})`);
  return i.reply({ content: `**Leaderboard**\n${lines.join("\n")}`, allowedMentions: { parse: [] } });
}

// ---- admin ----

async function setup(i: ChatInputCommandInteraction) {
  const guild = i.guild;
  if (!guild) return;
  await i.deferReply({ flags: MessageFlags.Ephemeral });

  const me = await guild.members.fetchMe();
  if (!me.permissions.has(PermissionFlagsBits.ManageRoles))
    return i.editReply("⚠️ I need the **Manage Roles** permission. Give my role that permission, then run `/setup` again.");

  const roles = await tierRoles(guild);
  const blocked = TIERS.filter((t) => (guild.roles.cache.get(roles.get(t.name)!)?.position ?? 0) >= me.roles.highest.position);
  if (blocked.length)
    return i.editReply(
      `⚠️ My role is below ${blocked.map((t) => `<@&${roles.get(t.name)}>`).join(" ")}, so I can't give those out. ` +
        "Drag my role above them in Server Settings → Roles, then run `/setup` again."
    );

  await syncGuild(guild);
  const weekly = guildSettings.get(guild.id)?.weekly_channel_id;
  return i.editReply(
    `✅ Envy is set up.\n` +
      `Tier roles: ${TIERS.map((t) => `<@&${roles.get(t.name)}>`).join(" ")}\n` +
      `Weekly post: ${weekly ? `<#${weekly}>` : "off (turn it on with `/weekly`)"}`
  );
}

async function weekly(i: ChatInputCommandInteraction) {
  if (!i.guildId) return;
  const channel = i.options.getChannel("channel");
  guildSettings.set(i.guildId, { weekly_channel_id: channel?.id ?? null });
  return i.reply({
    flags: MessageFlags.Ephemeral,
    content: channel ? `Weekly post will go to <#${channel.id}> on Mondays.` : "Weekly post turned off.",
  });
}

// ---- verify panel ----

async function panel(i: ChatInputCommandInteraction) {
  const channel = i.channel;
  if (!channel?.isSendable()) return i.reply({ content: "I can't post in this channel.", flags: MessageFlags.Ephemeral });

  const embed = new EmbedBuilder()
    .setColor(0xe67e22)
    .setTitle(`妒 Welcome to ${i.guild?.name ?? "the server"}`)
    .setDescription(
      "Link your **LeetCode** or **Codeforces** account to get your rank and tier role.\n\n" +
        "**1.** Click **Link account** and enter your username.\n" +
        "**2.** Follow the quick step to prove it's yours.\n" +
        "**3.** Click **Verify**. You'll get a tier role from Bronze to Grandmaster."
    )
    .setFooter({ text: "Envy only reads public profile stats. It never asks for a password." });

  const buttons = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId("panel:link").setLabel("Link account").setStyle(ButtonStyle.Primary).setEmoji("🔗"),
    new ButtonBuilder().setCustomId("panel:verify").setLabel("Verify").setStyle(ButtonStyle.Success).setEmoji("✅"),
    new ButtonBuilder().setCustomId("panel:profile").setLabel("My rank").setStyle(ButtonStyle.Secondary).setEmoji("📊")
  );

  const msg = await channel.send({ embeds: [embed], components: [buttons] });
  const pinned = await msg.pin().then(() => true, () => false);
  return i.reply({
    flags: MessageFlags.Ephemeral,
    content: pinned ? "Panel posted and pinned." : "Panel posted. Pin it yourself (I need **Pin Messages** to do it).",
  });
}

export async function handleButton(i: ButtonInteraction) {
  switch (i.customId) {
    case "panel:link":
      return linkPrompt(i);
    case "panel:verify":
      return verify(i);
    case "panel:profile": {
      const content = profileText(i.user.id);
      return i.reply({ flags: MessageFlags.Ephemeral, content: content ?? "You haven't verified an account yet. Click **Link account** to start." });
    }
  }
}
