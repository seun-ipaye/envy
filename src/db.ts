import Database from "better-sqlite3";
import { config } from "./config.js";
import type { Platform, Stats } from "./scoring.js";

export const db = new Database(config.dbPath);
db.pragma("journal_mode = WAL");
db.exec(`
CREATE TABLE IF NOT EXISTS accounts (
  discord_id TEXT NOT NULL,
  platform TEXT NOT NULL,
  handle TEXT NOT NULL,
  verified INTEGER NOT NULL DEFAULT 0,
  code TEXT,               -- LC: code to put in profile summary
  challenge TEXT,          -- CF: problem id to submit a compile error to
  challenge_started INTEGER,
  PRIMARY KEY (discord_id, platform)
);
CREATE TABLE IF NOT EXISTS snapshots (
  discord_id TEXT NOT NULL,
  platform TEXT NOT NULL,
  date TEXT NOT NULL,      -- YYYY-MM-DD (UTC)
  easy INTEGER NOT NULL,
  medium INTEGER NOT NULL,
  hard INTEGER NOT NULL,
  rating REAL,
  score INTEGER NOT NULL,
  PRIMARY KEY (discord_id, platform, date)
);
CREATE TABLE IF NOT EXISTS guild_members (
  guild_id TEXT NOT NULL,
  discord_id TEXT NOT NULL,
  PRIMARY KEY (guild_id, discord_id)
);
CREATE TABLE IF NOT EXISTS guild_settings (
  guild_id TEXT PRIMARY KEY,
  weekly_channel_id TEXT
);
`);

export interface Account {
  discord_id: string;
  platform: Platform;
  handle: string;
  verified: number;
  code: string | null;
  challenge: string | null;
  challenge_started: number | null;
}

export interface Snapshot extends Stats {
  discord_id: string;
  platform: Platform;
  date: string;
  score: number;
}

export interface GuildSettings {
  guild_id: string;
  weekly_channel_id: string | null;
}

export const today = () => new Date().toISOString().slice(0, 10);
export const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);

export const accounts = {
  startLink(a: Omit<Account, "verified">) {
    db.prepare(
      `INSERT INTO accounts (discord_id, platform, handle, verified, code, challenge, challenge_started)
       VALUES (@discord_id, @platform, @handle, 0, @code, @challenge, @challenge_started)
       ON CONFLICT (discord_id, platform) DO UPDATE SET
         handle = excluded.handle, verified = 0, code = excluded.code,
         challenge = excluded.challenge, challenge_started = excluded.challenge_started`
    ).run(a);
  },
  get(discordId: string, platform: Platform): Account | undefined {
    return db.prepare(`SELECT * FROM accounts WHERE discord_id = ? AND platform = ?`).get(discordId, platform) as
      | Account
      | undefined;
  },
  markVerified(discordId: string, platform: Platform, handle: string) {
    db.prepare(
      `UPDATE accounts SET verified = 1, handle = ?, code = NULL, challenge = NULL, challenge_started = NULL
       WHERE discord_id = ? AND platform = ?`
    ).run(handle, discordId, platform);
  },
  remove(discordId: string, platform: Platform) {
    db.prepare(`DELETE FROM accounts WHERE discord_id = ? AND platform = ?`).run(discordId, platform);
    db.prepare(`DELETE FROM snapshots WHERE discord_id = ? AND platform = ?`).run(discordId, platform);
  },
  /** Is this handle already verified by a different Discord user? */
  takenBy(platform: Platform, handle: string, exceptDiscordId: string): string | undefined {
    const row = db
      .prepare(
        `SELECT discord_id FROM accounts WHERE platform = ? AND lower(handle) = lower(?) AND verified = 1 AND discord_id != ?`
      )
      .get(platform, handle, exceptDiscordId) as { discord_id: string } | undefined;
    return row?.discord_id;
  },
  forUser(discordId: string): Account[] {
    return db.prepare(`SELECT * FROM accounts WHERE discord_id = ?`).all(discordId) as Account[];
  },
  allVerified(): Account[] {
    return db.prepare(`SELECT * FROM accounts WHERE verified = 1`).all() as Account[];
  },
};

export const snapshots = {
  insert(s: Snapshot) {
    db.prepare(
      `INSERT OR REPLACE INTO snapshots (discord_id, platform, date, easy, medium, hard, rating, score)
       VALUES (@discord_id, @platform, @date, @easy, @medium, @hard, @rating, @score)`
    ).run(s);
  },
  latest(discordId: string, platform: Platform): Snapshot | undefined {
    return db
      .prepare(`SELECT * FROM snapshots WHERE discord_id = ? AND platform = ? ORDER BY date DESC LIMIT 1`)
      .get(discordId, platform) as Snapshot | undefined;
  },
  onOrBefore(discordId: string, platform: Platform, date: string): Snapshot | undefined {
    return db
      .prepare(
        `SELECT * FROM snapshots WHERE discord_id = ? AND platform = ? AND date <= ? ORDER BY date DESC LIMIT 1`
      )
      .get(discordId, platform, date) as Snapshot | undefined;
  },
  /** Best score per member of a server: latest snapshot per verified account, then the higher platform. */
  leaderboard(guildId: string, limit: number): { discord_id: string; platform: Platform; score: number }[] {
    return db
      .prepare(
        `WITH latest AS (
           SELECT s.* FROM snapshots s
           JOIN accounts a ON a.discord_id = s.discord_id AND a.platform = s.platform AND a.verified = 1
           JOIN guild_members m ON m.discord_id = s.discord_id AND m.guild_id = ?
           WHERE s.date = (SELECT MAX(date) FROM snapshots s2
                           WHERE s2.discord_id = s.discord_id AND s2.platform = s.platform)
         ), ranked AS (
           SELECT *, ROW_NUMBER() OVER (PARTITION BY discord_id ORDER BY score DESC) AS rn FROM latest
         )
         SELECT discord_id, platform, score FROM ranked WHERE rn = 1 ORDER BY score DESC LIMIT ?`
      )
      .all(guildId, limit) as { discord_id: string; platform: Platform; score: number }[];
  },
};

export function bestScore(discordId: string): number | null {
  let best: number | null = null;
  for (const a of accounts.forUser(discordId)) {
    if (!a.verified) continue;
    const s = snapshots.latest(discordId, a.platform);
    if (s && (best === null || s.score > best)) best = s.score;
  }
  return best;
}

export const guildSettings = {
  get(guildId: string): GuildSettings | undefined {
    return db.prepare(`SELECT * FROM guild_settings WHERE guild_id = ?`).get(guildId) as GuildSettings | undefined;
  },
  set(guildId: string, patch: Partial<Omit<GuildSettings, "guild_id">>) {
    const current = guildSettings.get(guildId) ?? { guild_id: guildId, weekly_channel_id: null };
    db.prepare(
      `INSERT OR REPLACE INTO guild_settings (guild_id, weekly_channel_id) VALUES (@guild_id, @weekly_channel_id)`
    ).run({ ...current, ...patch });
  },
  all(): GuildSettings[] {
    return db.prepare(`SELECT * FROM guild_settings`).all() as GuildSettings[];
  },
};

/** Which servers each verified user is in, kept up to date by role syncs. */
export const guildMembers = {
  add(guildId: string, discordId: string) {
    db.prepare(`INSERT OR IGNORE INTO guild_members (guild_id, discord_id) VALUES (?, ?)`).run(guildId, discordId);
  },
  remove(guildId: string, discordId: string) {
    db.prepare(`DELETE FROM guild_members WHERE guild_id = ? AND discord_id = ?`).run(guildId, discordId);
  },
  idsIn(guildId: string): Set<string> {
    const rows = db.prepare(`SELECT discord_id FROM guild_members WHERE guild_id = ?`).all(guildId) as { discord_id: string }[];
    return new Set(rows.map((r) => r.discord_id));
  },
  /** Bot left the server: forget its members and settings. */
  forgetGuild(guildId: string) {
    db.prepare(`DELETE FROM guild_members WHERE guild_id = ?`).run(guildId);
    db.prepare(`DELETE FROM guild_settings WHERE guild_id = ?`).run(guildId);
  },
};
