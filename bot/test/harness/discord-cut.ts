// The bot's logins to Discord's gateway, and a cut of the gateway, as in an outage of Discord's (#70).
import { until } from './miner-day.ts';
import type { World } from './world.ts';

/** How many times the bot has logged in to Discord's gateway, a resumed session included. */
export const logins = (world: World) => world.logs.filter((e) => e.event === 'discord.connected' || e.event === 'discord.resumed').length;

/** Cuts the bot off Discord's gateway until the returned function lets it back on, and waits for its login. */
export async function offDiscord(world: World): Promise<() => Promise<void>> {
  // The gateway refusing the bot's next connection shows the bot knows it was dropped.
  const refused = world.discord.gatewayRefusals;
  world.discord.cutGateway();
  await until(() => world.discord.gatewayRefusals > refused);
  return async () => {
    const before = logins(world);
    world.discord.restoreGateway();
    await until(() => logins(world) > before, 30_000);
    await world.assistant.whenIdle();
  };
}
