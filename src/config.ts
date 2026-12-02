function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing env var ${name}`);
  return v;
}

export const config = {
  token: required("DISCORD_TOKEN"),
  clientId: required("CLIENT_ID"),
  guildId: required("GUILD_ID"),
  verifiedRoleId: process.env.VERIFIED_ROLE_ID || null,
  weeklyChannelId: process.env.WEEKLY_CHANNEL_ID || null,
  dbPath: process.env.DB_PATH || "envy.db",
};
