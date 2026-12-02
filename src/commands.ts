import { SlashCommandBuilder, type ChatInputCommandInteraction } from "discord.js";

export const commandData = [
  new SlashCommandBuilder().setName("ping").setDescription("Check that the bot is alive"),
].map((c) => c.toJSON());

export async function handle(i: ChatInputCommandInteraction) {
  switch (i.commandName) {
    case "ping":
      return i.reply(`Pong! ${i.client.ws.ping}ms`);
  }
}
