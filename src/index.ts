import { Client, Events, GatewayIntentBits, REST, Routes } from "discord.js";
import { config } from "./config.js";
import { commandData, handle } from "./commands.js";

const client = new Client({ intents: [GatewayIntentBits.Guilds] });

client.once(Events.ClientReady, async (c) => {
  await new REST().setToken(config.token).put(Routes.applicationGuildCommands(config.clientId, config.guildId), {
    body: commandData,
  });
  console.log(`Logged in as ${c.user.tag}, commands registered`);
});

client.on(Events.InteractionCreate, async (i) => {
  if (!i.isChatInputCommand()) return;
  try {
    await handle(i);
  } catch (e) {
    console.error(e);
    if (i.deferred || i.replied) await i.editReply("Something went wrong.").catch(() => {});
    else await i.reply({ content: "Something went wrong.", ephemeral: true }).catch(() => {});
  }
});

client.login(config.token);
