import { Client, Events, GatewayIntentBits, REST, Routes } from "discord.js";
import cron from "node-cron";
import { config } from "./config.js";
import { guildMembers } from "./db.js";
import { commandData, handle, handleButton, handleModal, handleSelect } from "./commands.js";
import { refreshAll, syncAll, syncGuild, weeklyPost } from "./refresh.js";

const client = new Client({ intents: [GatewayIntentBits.Guilds] });
const rest = new REST().setToken(config.token);

client.once(Events.ClientReady, async (c) => {
  await rest.put(Routes.applicationCommands(config.clientId), { body: commandData });
  // Clear old per-server copies so commands don't show up twice.
  for (const g of c.guilds.cache.values())
    await rest.put(Routes.applicationGuildCommands(config.clientId, g.id), { body: [] }).catch(() => {});
  console.log(`Logged in as ${c.user.tag}, commands registered globally (${c.guilds.cache.size} servers)`);

  await syncAll(client);

  cron.schedule("0 6 * * *", () => refreshAll(client).catch(console.error), { timezone: "UTC" });
  cron.schedule("0 15 * * 1", () => weeklyPost(client).catch(console.error), { timezone: "UTC" });
});

client.on(Events.GuildCreate, (guild) => {
  console.log(`Joined ${guild.name}`);
  syncGuild(guild).catch((e) => console.error(`Role setup failed in ${guild.name}:`, e));
});

client.on(Events.GuildDelete, (guild) => {
  console.log(`Left ${guild.name}`);
  guildMembers.forgetGuild(guild.id);
});

client.on(Events.InteractionCreate, async (i) => {
  try {
    if (i.isChatInputCommand()) await handle(i);
    else if (i.isButton()) await handleButton(i);
    else if (i.isStringSelectMenu()) await handleSelect(i);
    else if (i.isModalSubmit()) await handleModal(i);
  } catch (e) {
    console.error(e);
    if (!i.isRepliable()) return;
    if (i.deferred || i.replied) await i.editReply("Something went wrong.").catch(() => {});
    else await i.reply({ content: "Something went wrong.", ephemeral: true }).catch(() => {});
  }
});

client.login(config.token);
