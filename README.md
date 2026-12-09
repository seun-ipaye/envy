# Envy

Discord bot for competitive programmers: members verify a LeetCode or Codeforces account, get a score, a tier role, and a spot on the leaderboard.

## Scoring (`src/scoring.ts`)

- **Points** = 1×Easy + 3×Medium + 6×Hard
- **Codeforces buckets** by problem rating: under 1200 Easy, 1200–1699 Medium, 1700+ Hard (gym and unrated problems skipped)
- **Contest multiplier** = 1 + clamp((rating − base) / 5000, 0, 0.15), with base 1500 for LeetCode and 1100 for Codeforces. No contests means ×1.0; max ×1.15.
- Linked both? Your score is the higher of the two.

| Tier | Score |
|---|---|
| Bronze | 0 |
| Silver | 250 |
| Gold | 600 |
| Platinum | 1100 |
| Diamond | 1800 |
| Master | 2800 |
| Grandmaster | 4500 |

## Verification

- **LeetCode:** the bot gives you a code to paste into your profile summary, then `/verify` checks for it.
- **Codeforces:** submit a compile error to a problem the bot picks within 5 minutes, then `/verify`.

## Commands

| Command | What it does |
|---|---|
| `/link` | Pick a site and enter your username to start verifying |
| `/verify` | Finish verifying any pending accounts |
| `/unlink` | Remove a linked account |
| `/profile [user]` | Score, tier, solved counts and rating |
| `/leaderboard` | Top 15 members |
| `/ping` | Check the bot is alive |
| `/setup` | Admins: create tier roles and check the bot's permissions |
| `/panel` | Admins: post a verify panel with Link / Verify / My rank buttons |
| `/weekly [channel]` | Admins: turn the weekly Mediums post on in a channel, or off with no channel |

Stats refresh daily at 06:00 UTC. The "most Mediums this week" post goes out Mondays at 15:00 UTC.

## Setup

1. Create an app at https://discord.com/developers/applications and add a bot. Copy the token (Bot tab) and Application ID (General Information).
2. Invite it with the `bot` and `applications.commands` scopes and the **Manage Roles** permission.
3. In Server Settings → Roles, put the bot's role above the tier roles.
4. Copy `.env.example` to `.env` and fill it in.
5. In each server, an admin runs `/setup`, and optionally `/weekly channel:#channel`.
6. Install and run:

   ```bash
   npm install
   npm start
   ```

### Hosting on Railway

1. Push the repo to GitHub, then in Railway: **New Project → Deploy from GitHub repo**.
2. Add a **Volume** to the service, mounted at `/data`.
3. Under **Variables**, add everything from `.env.example`, with `DB_PATH=/data/envy.db`.
4. No port or domain is needed; the bot connects out to Discord.

Tier roles are created automatically on startup. Run `npm test` for the scoring tests.
