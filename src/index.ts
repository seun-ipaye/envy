import { Client, Events, GatewayIntentBits, REST, Routes } from "discord.js";
import cron from "node-cron";
import { config } from "./config.js";
import { commandData, handle, handleModal, handleSelect } from "./commands.js";
import { refreshAll, syncAll, weeklyPost } from "./refresh.js";

const client = new Client({ intents: [GatewayIntentBits.Guilds] });

client.once(Events.ClientReady, async (c) => {
  await new REST().setToken(config.token).put(Routes.applicationGuildCommands(config.clientId, config.guildId), {
    body: commandData,
  });
  console.log(`Logged in as ${c.user.tag}, commands registered`);

  const guild = await c.guilds.fetch(config.guildId);
  await syncAll(guild).catch((e) => console.error("Role setup failed:", e));

  cron.schedule("0 6 * * *", () => refreshAll(client).catch(console.error), { timezone: "UTC" });
  cron.schedule("0 15 * * 1", () => weeklyPost(client).catch(console.error), { timezone: "UTC" });
});

client.on(Events.InteractionCreate, async (i) => {
  try {
    if (i.isChatInputCommand()) await handle(i);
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
