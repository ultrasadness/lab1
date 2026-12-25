// The bot's configuration, kept in git (config/assistant.json) and changed only through ops/upgrade.
// Tokens never appear here: they are files in the credentials directory systemd hands the bot.
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { SharedHosts } from './root-domain.ts';

/** The model roles brought up so far. Each maps to `role@provider` names in new-api. */
export const ROLES = ['miner', 'registration', 'mail'] as const;
export type Role = (typeof ROLES)[number];

/** The roles that read mail text (ADR 0010): the mail role, of mail runs and Corrections of mail (#61). */
export const MAIL_CLEARED_ROLES = ['mail'];

/** Every kind of Pi run the Assistant makes. Each one is capped. */
export const RUN_KINDS = ['miner-judging', 'dossier', 'walkthrough-preparation', 'amended-walkthrough', 'fill', 'mail', 'question', 'correction-sorting'] as const;
export type RunKind = (typeof RUN_KINDS)[number];

/** What one run may use before it is aborted: wall-clock time, turns, and tokens as Pi reports them. */
export interface RunCaps {
  wallClockMinutes: number;
  turns: number;
  tokens: number;
}

/** One of a role's providers: its name in the role's `role@provider` model name, and the model its channel serves. */
export interface Provider {
  name: string;
  model: string;
}

/** What a provider is, whichever roles list it. */
export interface ProviderInfo {
  /** Its name on Discord, such as `ChatGPT Plus`. */
  label: string;
  /** Whether its route is in new-api's `mail` group, the only routes a mail-cleared role may list (ADR 0010). */
  mailGroup: boolean;
}

/** A model's list price, in dollars per 1M tokens: uncached input, cached input, and output. */
export interface ListPrice {
  input: number;
  cached: number;
  output: number;
}

export interface Config {
  /** The live store and the raw inputs kept for 90 days, outside git. */
  dataDir: string;
  personalDatabase: {
    /** The bot's checkout of the person's Personal database repo, cloned from GitHub with its `main` checked out. */
    dir: string;
    /** The ssh command git reaches GitHub through; the bot adds the deploy key to it. */
    ssh: string[];
    /** How long a refused push, or a history that has diverged, waits before the bot tries again. */
    retryMinutes: number;
  };
  discord: {
    apiBaseUrl: string;
    /** The only Discord user the bot acts for. */
    personUserId: string;
    minerDaysForumId: string;
    /** The forum holding one post per Product, its Dossier first; the person makes its tags (#12). */
    productsForumId: string;
    /** The plain text channel for operational lines, every one silent. */
    statusChannelId: string;
    /** The text channel holding everything that waits on the person, each card mentioning them. */
    needsYouChannelId: string;
  };
  productHunt: { apiUrl: string };
  /**
   * The browser service's Unix socket, which only the bot's user can reach (ADR 0006), and where a Takeover's link
   * opens its view (#60): the tailnet's HTTPS address that `tailscale serve` passes to the view's socket, with its port.
   */
  browser: { socketPath: string; takeoverUrl: string };
  /** How the bot runs `bw`, the Bitwarden CLI that `ops/install` pins, once per operation (ADR 0009). */
  bitwarden: {
    command: string[];
    /** How long one `bw` command may take, its own sync with Bitwarden included. */
    timeoutSeconds: number;
  };
  /**
   * Whether Walkthroughs are on (#99). While they are off, no Walkthrough is prepared. Turning them on prepares one for
   * each open or waitlisted Product posted while they were off.
   */
  walkthroughs: { on: boolean };
  /**
   * The Signup mailbox's own address (ADR 0003). Each Product's Signup identity is its plus-address, with this one as
   * the fallback for a form that refuses `+`, and the Gmail token must read this mailbox (#57).
   */
  signupMailbox: string;
  /** How the bot reads the Signup mailbox (#57). */
  gmail: {
    /** The Gmail API for the token's own mailbox: `https://gmail.googleapis.com/gmail/v1/users/me`. */
    apiUrl: string;
    /** Google's token endpoint, which trades the refresh token for an access token. */
    tokenUrl: string;
    /** How often the bot reads the mailbox's history for new mail. */
    pollSeconds: number;
    /**
     * The domains whose mail with DMARC pass raises a card at once in `#needs-you`, naming only the sender, each with
     * the name the card calls it by (#38 §8). Google alone, as the person settled on #57.
     */
    alertDomains: Record<string, string>;
  };
  gateway: {
    /** new-api's OpenAI-compatible base URL, reached only by the forwarder. */
    baseUrl: string;
    /** How long a provider that dropped out with no reset time waits before it is tried again. */
    retryMinutes: number;
  };
  /** Each provider any role lists, by the name in its `role@provider` model names. */
  providers: Record<string, ProviderInfo>;
  /** Each role's providers, in priority order: the first that can serve a request serves it. #72 moves this to `ops/pins`. */
  roles: Record<Role, { providers: Provider[] }>;
  /** The list price of each model a role's provider serves, by model, which notional dollars are counted at. */
  prices: Record<string, ListPrice>;
  /**
   * What each role may spend, in notional dollars (ADR 0011): the Miner per Miner date, and registration and mail per
   * Pacific day. Only the Miner's holds runs yet; the registration and mail budgets do from #69.
   */
  budgets: Record<Role, number>;
  /** Where the forwarder listens for the Pi container, and the URL Pi uses to reach it. */
  forwarder: { host: string; port: number; urlForPi?: string };
  /** How one Pi run starts: a command the bot spawns, with the run's settings in its environment. */
  pi: { command: string[]; env: Record<string, string>; cwd?: string };
  miner: {
    /** Pacific wall-clock time the Miner starts each day. */
    startsAt: string;
    launchesPerRun: number;
    lineFloor: number;
    /** How many of the latest dates the Miner still works on; older ones are dropped. */
    catchUpDates: number;
    /** How long a date that can't finish waits before the Miner tries again. */
    retryMinutes: number;
    /** Pacific wall-clock time by which a date's list should be out, or #status hears it's late. */
    lateAt: string;
  };
  runCaps: Record<RunKind, RunCaps>;
  /**
   * How many tries at a Launch's Dossier may end without one before the bot stops trying (#100): a run that fails or
   * hits its cap, or a landing page that won't load. Each one not written is tried again at the Miner's next start.
   */
  dossiers: {
    tries: number;
    /**
     * The hosts where one site holds many Products (#66), each with the pattern, tried on an address's path and query,
     * whose one group names the project: `{"github.com": "^/([^/?#]+/[^/?#]+)"}` keys a repository by owner and name.
     */
    sharedHosts: SharedHosts;
  };
  /** The Rule budget (ADR 0002): about how many tokens the Rules loaded into one run may take, checked at each Keep. */
  rules: { budgetTokens: number };
  rawInputs: { keepDays: number };
  /** Keeping running through outages and dead tokens (#70). */
  health: {
    /** Pacific wall-clock time of each morning's reminder of a dead token, and of the daily look at Tailscale's keys. */
    morningAt: string;
    /** The report of `ops/token`'s checks, root's, which `ops/token --check --daily` writes and the bot only reads. */
    tokenReport: string;
    /** The command that prints Tailscale's machines and their key expiries as JSON. */
    tailscale: string[];
  };
}

/** Reads the config file. Relative paths in it are taken from the file's own folder. */
export function loadConfig(path: string): Config {
  const config = JSON.parse(readFileSync(path, 'utf8')) as Config;
  const base = dirname(resolve(path));
  config.dataDir = resolve(base, config.dataDir);
  config.personalDatabase.dir = resolve(base, config.personalDatabase.dir);
  if (config.pi.cwd) config.pi.cwd = resolve(base, config.pi.cwd);
  return config;
}

/** What makes a config unusable, if anything. The bot checks before it starts. */
export function checkConfig(config: Config): string[] {
  const problems: string[] = [];
  const snowflake = /^\d{17,20}$/;
  if (!snowflake.test(config.discord?.personUserId ?? '')) problems.push("discord.personUserId must be the person's Discord user id");
  if (!snowflake.test(config.discord?.minerDaysForumId ?? '')) problems.push('discord.minerDaysForumId must be the Miner days forum id');
  if (!snowflake.test(config.discord?.productsForumId ?? '')) problems.push('discord.productsForumId must be the Products forum id');
  if (!snowflake.test(config.discord?.statusChannelId ?? '')) problems.push('discord.statusChannelId must be the #status channel id');
  if (!snowflake.test(config.discord?.needsYouChannelId ?? '')) problems.push('discord.needsYouChannelId must be the #needs-you channel id');
  for (const role of ROLES) {
    const providers = config.roles?.[role]?.providers ?? [];
    if (providers.length === 0) problems.push(`roles.${role}.providers needs at least one provider`);
    for (const { name, model } of providers) {
      if (!config.prices?.[model]) problems.push(`roles.${role}: ${name} serves ${model}, which has no price in prices`);
    }
    if (!(config.budgets?.[role] > 0)) problems.push(`budgets.${role} must be above 0`);
  }
  // Every role in the file, the ones not brought up yet among them, since a mail-cleared role's mistake is what this stops.
  for (const [role, { providers }] of Object.entries<{ providers: Provider[] }>(config.roles ?? {})) {
    for (const { name } of providers ?? []) {
      const provider = config.providers?.[name];
      if (!provider?.label) problems.push(`roles.${role}: ${name} needs its label in providers`);
      else if (MAIL_CLEARED_ROLES.includes(role) && provider.mailGroup !== true) {
        problems.push(`roles.${role}: ${name} isn't in the mail group, and a mail-cleared role may list only routes that are (ADR 0010)`);
      }
    }
  }
  if (!(config.gateway?.retryMinutes > 0)) problems.push('gateway.retryMinutes must be above 0');
  for (const [model, price] of Object.entries(config.prices ?? {})) {
    for (const part of ['input', 'cached', 'output'] as const) {
      if (!(Number(price?.[part]) >= 0)) problems.push(`prices.${model}.${part} must be 0 or above, in dollars per 1M tokens`);
    }
  }
  if (!/^\d{2}:\d{2}$/.test(config.miner?.startsAt ?? '')) problems.push('miner.startsAt must look like 01:00');
  if (!(config.miner?.launchesPerRun > 0)) problems.push('miner.launchesPerRun must be above 0');
  if (!(Number.isInteger(config.miner?.catchUpDates) && config.miner.catchUpDates > 0)) problems.push('miner.catchUpDates must be a whole number above 0');
  if (!(config.miner?.retryMinutes > 0)) problems.push('miner.retryMinutes must be above 0');
  if (!/^\d{2}:\d{2}$/.test(config.miner?.lateAt ?? '')) problems.push('miner.lateAt must look like 06:00');
  if (!config.browser?.socketPath?.startsWith('/')) problems.push("browser.socketPath must be the browser service's socket, as an absolute path");
  // The view's port speaks only HTTPS, so a link without it fails on the phone (#21).
  if (!/^https:\/\/[^/?#\s]+$/.test(config.browser?.takeoverUrl ?? '')) problems.push("browser.takeoverUrl must be the Takeover view's https:// address, with its port and no path");
  if (!(config.bitwarden?.command?.length > 0)) problems.push('bitwarden.command must name the command that runs bw');
  if (!(config.bitwarden?.timeoutSeconds > 0)) problems.push('bitwarden.timeoutSeconds must be above 0');
  if (typeof config.walkthroughs?.on !== 'boolean') problems.push('walkthroughs.on must be true or false');
  if (!/^[^\s@+]+@[^\s@]+\.[^\s@]+$/.test(config.signupMailbox ?? '')) problems.push("signupMailbox must be the Signup mailbox's address, with no +");
  if (!/^https?:\/\//.test(config.gmail?.apiUrl ?? '')) problems.push("gmail.apiUrl must be the Gmail API's URL for the token's own mailbox");
  if (!/^https?:\/\//.test(config.gmail?.tokenUrl ?? '')) problems.push("gmail.tokenUrl must be Google's token endpoint");
  if (!(config.gmail?.pollSeconds > 0)) problems.push('gmail.pollSeconds must be above 0');
  for (const [domain, name] of Object.entries<unknown>(config.gmail?.alertDomains ?? {})) {
    if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(domain) || typeof name !== 'string' || !name) problems.push(`gmail.alertDomains: ${domain} needs to be a domain, with the name its card calls it by`);
  }
  if (!(config.personalDatabase?.ssh?.length > 0)) problems.push('personalDatabase.ssh must name the ssh command');
  if (!(config.personalDatabase?.retryMinutes > 0)) problems.push('personalDatabase.retryMinutes must be above 0');
  if (!(config.pi?.command?.length > 0)) problems.push('pi.command must name the command that starts a run');
  if (!(config.rules?.budgetTokens > 0)) problems.push('rules.budgetTokens must be above 0');
  if (!(Number.isInteger(config.dossiers?.tries) && config.dossiers.tries > 0)) problems.push('dossiers.tries must be a whole number above 0');
  if (typeof config.dossiers?.sharedHosts !== 'object' || config.dossiers.sharedHosts === null) problems.push('dossiers.sharedHosts must map each shared host to its pattern');
  for (const [host, pattern] of Object.entries<unknown>(config.dossiers?.sharedHosts ?? {})) {
    if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host) || !onePattern(pattern)) {
      problems.push(`dossiers.sharedHosts: ${host} needs to be a host, with a pattern of one group naming the project`);
    }
  }
  if (!/^\d{2}:\d{2}$/.test(config.health?.morningAt ?? '')) problems.push('health.morningAt must look like 08:00');
  if (!config.health?.tokenReport?.startsWith('/')) problems.push("health.tokenReport must be ops/token's report, as an absolute path");
  if (!(config.health?.tailscale?.length > 0)) problems.push("health.tailscale must name the command that prints Tailscale's status as JSON");
  for (const kind of RUN_KINDS) {
    const caps = config.runCaps?.[kind];
    for (const cap of ['wallClockMinutes', 'turns', 'tokens'] as const) {
      if (!(Number(caps?.[cap]) > 0)) problems.push(`runCaps.${kind}.${cap} must be above 0`);
    }
  }
  return problems;
}

/** Whether a value is a pattern with exactly one group, which names a project on a shared host. */
function onePattern(pattern: unknown): boolean {
  if (typeof pattern !== 'string') return false;
  try {
    return new RegExp(`${pattern}|`).exec('')!.length === 2;
  } catch {
    return false;
  }
}
