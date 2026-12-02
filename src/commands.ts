import { randomBytes } from "node:crypto";
import { SlashCommandBuilder, MessageFlags, type ChatInputCommandInteraction, type SlashCommandStringOption } from "discord.js";
import { accounts, snapshots, today } from "./db.js";
import { fetchLeetCode } from "./fetchers/leetcode.js";
import { score, tierFor, type Platform } from "./scoring.js";

const NAMES: Record<Platform, string> = { lc: "LeetCode", cf: "Codeforces" };
const platformOption = (o: SlashCommandStringOption) =>
  o.setName("platform").setDescription("Which site").setRequired(true).addChoices({ name: "LeetCode", value: "lc" });

export const commandData = [
  new SlashCommandBuilder().setName("ping").setDescription("Check that the bot is alive"),
  new SlashCommandBuilder().setName("link").setDescription("Link a LeetCode account")
    .addStringOption(platformOption)
    .addStringOption((o) => o.setName("handle").setDescription("Your username").setRequired(true)),
  new SlashCommandBuilder().setName("verify").setDescription("Finish verifying a linked account").addStringOption(platformOption),
].map((c) => c.toJSON());

export async function handle(i: ChatInputCommandInteraction) {
  const platform = i.options.getString("platform") as Platform | null;
  switch (i.commandName) {
    case "ping":
      return i.reply(`Pong! ${i.client.ws.ping}ms`);
    case "link":
      return link(i, platform!, i.options.getString("handle", true).trim());
    case "verify":
      return verify(i, platform!);
  }
}

async function link(i: ChatInputCommandInteraction, platform: Platform, handle: string) {
  const code = `envy-${randomBytes(3).toString("hex")}`;
  accounts.startLink({ discord_id: i.user.id, platform, handle, code, challenge: null, challenge_started: null });
  return i.reply({
    flags: MessageFlags.Ephemeral,
    content:
      `1. Go to https://leetcode.com/profile/ and paste \`${code}\` anywhere in your **Summary**, then save.\n` +
      `2. Run \`/verify platform:LeetCode\`.\nYou can delete the code once you're verified.`,
  });
}

async function verify(i: ChatInputCommandInteraction, platform: Platform) {
  const acc = accounts.get(i.user.id, platform);
  if (!acc) return i.reply({ content: "Run `/link` first.", flags: MessageFlags.Ephemeral });
  if (acc.verified) return i.reply({ content: `Already verified as **${acc.handle}**.`, flags: MessageFlags.Ephemeral });
  await i.deferReply({ flags: MessageFlags.Ephemeral });

  try {
    const p = await fetchLeetCode(acc.handle);
    if (!p) return i.editReply(`LeetCode user **${acc.handle}** not found.`);
    if (!acc.code || !p.aboutMe.includes(acc.code))
      return i.editReply(`Couldn't find \`${acc.code}\` in your LeetCode summary yet. Save it and try again.`);

    accounts.markVerified(i.user.id, platform, p.username);
    const s = score(platform, p.stats);
    snapshots.insert({ discord_id: i.user.id, platform, date: today(), ...p.stats, score: s });
    return i.editReply(`✅ Verified **${p.username}** on ${NAMES[platform]}. Score: **${s}** (${tierFor(s).name}).`);
  } catch (e) {
    console.error(e);
    return i.editReply(`${NAMES[platform]} isn't responding right now. Try again in a minute.`);
  }
}
