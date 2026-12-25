// The Personal database writer (ADR 0008): the bot's own checkout of the person's private repo of Markdown on GitHub.
// Every write goes through one lock that fast-forwards the checkout to GitHub's `main`, writes the files queued in
// the live store, commits each one and pushes with the deploy key, which reaches that repo only (ADR 0009). The files
// are views the bot writes from the store, and it never reads state back from them (ADR 0007). A push GitHub refuses
// leaves the commits in the checkout, and the bot tries again a while later, and at each sync until then.
// When the checkout and GitHub's `main` each hold commits the other lacks, the bot stops committing (#14) and pushes
// its own commits to a branch of their own. One #needs-you card asks the person to merge that branch with a merge
// commit, and the bot commits again once `main` holds its commits (ADR 0012). Work that doesn't commit carries on.
// A git command that dies can leave its lock file in the checkout, and each sync starts by removing any it finds (#103).
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { inMinutes, type Clock } from './clock.ts';
import { failedTry, type WorkSeen } from './parts.ts';
import { escapeMarkdown, linkButton, section, text } from './discord/components.ts';
import { refused } from './discord/rest.ts';
import type { TokenWatch } from './dead-tokens.ts';
import { errorText, type Log } from './log.ts';
import type { NeedsYou } from './needs-you.ts';
import { shortTime } from './pacific.ts';
import { kill } from './process-group.ts';
import type { SecretGuard } from './secret-guard.ts';
import type { Divergence, PersonalDatabaseWrite, Store } from './store.ts';

/** How long one git command may take, a fetch or push to GitHub included, before it is killed. */
const GIT_TIMEOUT_MS = 120_000;
const OUTPUT_KEPT = 4000;

/** Outside text written into a file as one plain line, as on Discord. GitHub also reads $…$ as math. */
export const plain = (value: string) => escapeMarkdown(value).replace(/\$/g, '\\$');

/** GitHub's branch the checkout follows, and where the bot pushes. */
const MAIN = 'refs/heads/main';
const ORIGIN_MAIN = 'refs/remotes/origin/main';

/**
 * The lock files under the checkout's `.git` that stop a sync once a git command has died holding one, as #103's trial
 * found on git 2.34.1. Each other one it tried stopped nothing. It names them rather than taking every `*.lock`, since
 * the part of git's auto gc that carries on after its command takes lock files too, none of them these. That was traced
 * on 2.34.1 alone: an upgrade of the VM's git traces it again, and `gc.autoDetach=false` is the way out if a later gc
 * holds one of these (#103).
 */
const LOCKS_THAT_STOP_A_SYNC = ['index.lock', 'HEAD.lock', 'ORIG_HEAD.lock', 'refs/heads/main.lock', 'refs/remotes/origin/main.lock'];

interface GitResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

export class PersonalDatabase {
  #dir: string;
  #ssh: string[];
  #deployKey: string;
  #retryMinutes: number;
  #store: Store;
  #needsYou: NeedsYou;
  #secrets: SecretGuard;
  #clock: Clock;
  #log: Log;
  /** The lock: each sync starts once the one before it has ended. */
  #lock: Promise<void> = Promise.resolve();
  /** Since when syncs have failed to reach GitHub, for a reason other than the key, and what the latest met (#70). */
  #failing: WorkSeen = 'unseen';
  /** What the sync under way met at GitHub, other than a refused key: undefined while it went through. */
  #syncFailure: string | undefined;
  #tokens: Pick<TokenWatch, 'dead' | 'works'>;
  #cancelRetry = () => {};
  #stopped = false;
  /** The repo's page on GitHub, once read from the checkout's remote. */
  #page: Promise<string | undefined> | undefined;

  constructor(options: {
    /** The bot's checkout of the repo, cloned from GitHub. */
    dir: string;
    /** The ssh command git reaches GitHub through. */
    ssh: string[];
    /** The deploy key's file. */
    deployKey: string;
    /** How long work left after a sync waits before the next try. */
    retryMinutes: number;
    store: Store;
    needsYou: NeedsYou;
    secrets: SecretGuard;
    /** What each fetch and push says of the deploy key (#70). */
    tokens: Pick<TokenWatch, 'dead' | 'works'>;
    clock: Clock;
    log: Log;
  }) {
    this.#tokens = options.tokens;
    this.#dir = options.dir;
    this.#ssh = options.ssh;
    this.#deployKey = options.deployKey;
    this.#retryMinutes = options.retryMinutes;
    this.#store = options.store;
    this.#needsYou = options.needsYou;
    this.#secrets = options.secrets;
    this.#clock = options.clock;
    this.#log = options.log;
  }

  /** A file the person keeps in the repo, such as the Interest scope, as the checkout last fast-forwarded it. */
  read(path: string): string {
    return readFileSync(join(this.#dir, path), 'utf8');
  }

  /** A file the person may keep in the repo, such as their Profile, or undefined while they keep none. */
  find(path: string): string | undefined {
    const file = join(this.#dir, path);
    return existsSync(file) ? readFileSync(file, 'utf8') : undefined;
  }

  /**
   * The files under a folder that `keep` keeps, as the checkout's last commit holds them, with that commit. They are
   * read from the commit itself, so a sync writing the checkout meanwhile can't change what is read.
   */
  async filesAt(folder: string, keep: (path: string) => boolean): Promise<{ commit: string; files: { path: string; content: string }[] }> {
    const commit = await this.#rev('HEAD');
    const listed = await this.#git('ls-tree', '-r', '-z', '--name-only', commit, '--', `${folder}/`);
    const files: { path: string; content: string }[] = [];
    for (const path of listed.split('\0').filter((p) => p && keep(p))) {
      files.push({ path, content: await this.#git('cat-file', 'blob', `${commit}:${path}`) });
    }
    return { commit, files };
  }

  /** A file's page on GitHub, on `main`, or undefined when the checkout's remote isn't on GitHub. */
  async fileUrl(path: string): Promise<string | undefined> {
    this.#page ??= this.#git('remote', 'get-url', 'origin').then(
      (remote) => gitHubPage(remote.trim()),
      () => undefined,
    );
    const page = await this.#page;
    return page && `${page}/blob/main/${path.split('/').map(encodeURIComponent).join('/')}`;
  }

  /** Queues a file to write in a commit of its own. It is written at the next sync. */
  queue(write: Omit<PersonalDatabaseWrite, 'queuedAt'>): void {
    this.#store.queuePersonalDatabaseWrite({ ...write, queuedAt: this.#clock.now().toISOString() });
  }

  /**
   * Under the lock: fast-forwards the checkout to GitHub, runs `prepare` on the checkout as that leaves it, then writes
   * and commits every queued file, and pushes. `prepare` may read the checkout and queue files, such as a Keep that
   * must check what it replaces, so nothing the person pushes meanwhile is written over. Work a sync leaves, such as
   * commits GitHub refused, gets another sync after the retry time.
   */
  sync(prepare?: () => Promise<void>): Promise<void> {
    const run = this.#lock.then(async () => {
      let left = true;
      this.#syncFailure = undefined;
      try {
        left = await this.#sync(prepare);
      } catch (error) {
        this.#log('personal-database.sync-failed', { error: errorText(error) });
        this.#syncFailure = errorText(error);
      }
      this.#failing = this.#syncFailure === undefined ? undefined : failedTry(this.#failing, this.#syncFailure, this.#clock.now());
      this.#cancelRetry();
      if (left && !this.#stopped) this.#cancelRetry = inMinutes(this.#clock, this.#retryMinutes, () => void this.sync());
    });
    this.#lock = run;
    return run;
  }

  /** Since when syncs have failed, if the latest did: GitHub down, as a part (#70). A refused key is a dead token. */
  failing(): WorkSeen {
    return this.#failing;
  }

  /** Stops trying again later. A sync already started runs to its end. */
  stop(): void {
    this.#stopped = true;
    this.#cancelRetry();
  }

  /** Resolves once no sync is waiting or running. */
  async whenIdle(): Promise<void> {
    for (let lock = this.#lock; ; lock = this.#lock) {
      await lock;
      if (lock === this.#lock) return;
    }
  }

  /** Returns whether work is left for a later sync. */
  async #sync(prepare: (() => Promise<void>) | undefined): Promise<boolean> {
    this.#removeLocksLeft();
    // The checkout is the bot's alone, so anything uncommitted in it is a write that stopped before its commit. That
    // file is still queued in the store, and is written again below.
    await this.#git('reset', '--quiet', '--hard');
    await this.#git('clean', '--quiet', '--force', '-d');
    const github = await this.#fastForward();
    await prepare?.();
    const open = this.#store.openDivergence();
    if (github === 'diverged') {
      await this.#diverged(open);
      return true;
    }
    if (open) {
      // Until a fetch shows `main` holding the bot's commits, it still commits nothing.
      if (github === 'unreachable') return true;
      await this.#rejoined(open);
    }
    for (const write of this.#store.personalDatabaseWrites()) await this.#commit(write);
    return !(await this.#push());
  }

  /**
   * Removes each lock file a git command left when it died. Syncs run one at a time, and no git command of the bot's
   * outside a sync takes one of these, so no command can still hold one found here.
   */
  #removeLocksLeft(): void {
    for (const lock of LOCKS_THAT_STOP_A_SYNC) {
      const file = join(this.#dir, '.git', lock);
      if (!existsSync(file)) continue;
      rmSync(file);
      this.#log('personal-database.lock-removed', { lock: `.git/${lock}` });
    }
  }

  /**
   * Fetches GitHub's `main`, and fast-forwards the checkout to it when it has moved on. Says whether GitHub couldn't
   * be reached, or each side holds commits the other lacks.
   */
  async #fastForward(): Promise<'fetched' | 'unreachable' | 'diverged'> {
    // No tags: the bot reads none, and a lock file left on a tag it fetched would stop every later fetch (#103).
    const fetched = await this.#tryGit('fetch', '--quiet', '--no-tags', 'origin', `+${MAIN}:${ORIGIN_MAIN}`);
    if (fetched.code !== 0) {
      this.#log('personal-database.fetch-failed', { error: whatGitSaid(fetched) });
      this.#keyRefused(fetched);
      return 'unreachable';
    }
    this.#tokens.works(DEPLOY_KEY);
    const [ours, theirs] = [await this.#rev('HEAD'), await this.#rev(ORIGIN_MAIN)];
    if (ours === theirs || (await this.#isAncestor(theirs, ours))) return 'fetched';
    if (!(await this.#isAncestor(ours, theirs))) return 'diverged';
    await this.#git('merge', '--quiet', '--ff-only', ORIGIN_MAIN);
    this.#log('personal-database.fast-forwarded', { from: ours, to: theirs });
    return 'fetched';
  }

  /** Puts the bot's own commits on a branch of their own on GitHub, and tells the person once. */
  async #diverged(open: Divergence | undefined): Promise<void> {
    if (!open) {
      const [ours, theirs] = [await this.#rev('HEAD'), await this.#rev(ORIGIN_MAIN)];
      const branch = `assistant/unmerged-${ours.slice(0, 8)}`;
      this.#store.saveDivergence({ foundAt: this.#clock.now().toISOString(), ours, theirs, branch });
      this.#log('personal-database.diverged', { ours, theirs, branch });
    }
    const d = this.#store.openDivergence()!;
    if (!d.branchPushedAt) {
      // Never forced: the branch may already hold the person's own commits, such as a conflict resolved on GitHub.
      const pushed = await this.#tryGit('push', '--quiet', 'origin', `${d.ours}:refs/heads/${d.branch}`);
      // The card asks the person to merge the branch, so it waits until the branch is on GitHub.
      if (pushed.code !== 0) {
        this.#log('personal-database.branch-push-refused', { branch: d.branch, error: whatGitSaid(pushed) });
        return;
      }
      this.#store.saveDivergenceBranchPushed(d.id, this.#clock.now().toISOString());
    }
    if (d.cardIntended) return;
    const commits = Number(await this.#git('rev-list', '--count', `${d.theirs}..${d.ours}`));
    const page = gitHubPage((await this.#git('remote', 'get-url', 'origin')).trim());
    const rejoin = [
      `To rejoin them, merge \`${d.branch}\` into \`main\` with **Create a merge commit**, so that \`main\` holds the Assistant's commits as they are; a squash or rebase doesn't. The Assistant commits again within ${this.#retryMinutes} minutes of the merge.`,
      `-# Found at ${shortTime(new Date(d.foundAt))}`,
    ].join('\n');
    // Marked before it is sent; an uncertain send counts as sent (ADR 0007).
    this.#store.saveDivergenceCardIntended(d.id, true);
    try {
      const { messageId } = await this.#needsYou.post('Personal database: the histories have diverged', [
        text(
          `GitHub's \`main\` has commits the Assistant's checkout doesn't, and the checkout has ${commits} commit${commits === 1 ? '' : 's'} that \`main\` doesn't. The Assistant has stopped committing to the Personal database. What it would write waits in the live store, and everything else carries on.`,
        ),
        page ? section(rejoin, linkButton('Merge on GitHub', `${page}/compare/main...${d.branch}?expand=1`)) : text(rejoin),
      ]);
      this.#store.saveDivergenceCard(d.id, messageId);
    } catch (error) {
      if (refused(error)) this.#store.saveDivergenceCardIntended(d.id, false);
      this.#log('personal-database.card-failed', { error: errorText(error) });
    }
  }

  /** `main` holds the bot's commits again: committing resumes, and the card shrinks to a line. */
  async #rejoined(d: Divergence): Promise<void> {
    const at = this.#clock.now();
    this.#store.saveDivergenceRejoined(d.id, at.toISOString());
    this.#log('personal-database.rejoined', { branch: d.branch });
    if (!d.cardMessageId) return;
    try {
      await this.#needsYou.shrink(
        d.cardMessageId,
        `Personal database: the histories rejoined at ${shortTime(at)}. The Assistant is committing again.`,
      );
    } catch (error) {
      this.#log('personal-database.card-failed', { error: errorText(error) });
    }
  }

  async #commit(write: PersonalDatabaseWrite): Promise<void> {
    // The last door (ADR 0009): git's history can't take a Secret back, so a file holding one is dropped, and the
    // Personal database keeps the file as it was until the next write of it holds none (settled on #54).
    if (this.#secrets.refuse({ path: write.path, content: write.content, message: write.message }, 'a commit to the Personal database').length > 0) {
      return this.#store.removePersonalDatabaseWrite(write.path, write.content);
    }
    const file = join(this.#dir, write.path);
    // The checkout holds GitHub's `main` here, so a file the person has there, even an empty one, stays theirs.
    if (write.createOnly && existsSync(file)) {
      this.#log('personal-database.kept', { path: write.path });
      return this.#store.removePersonalDatabaseWrite(write.path, write.content);
    }
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, write.content);
    await this.#git('add', '--', write.path);
    // A file written again just as it was changes nothing, and gets no commit.
    if ((await this.#tryGit('diff', '--cached', '--quiet')).code === 1) {
      await this.#git('commit', '--quiet', '-m', write.message);
      this.#log('personal-database.committed', { path: write.path, commit: await this.#rev('HEAD') });
    }
    this.#store.removePersonalDatabaseWrite(write.path, write.content);
  }

  /**
   * Marks the deploy key dead if GitHub refused it, as ssh says of a key GitHub doesn't know: a deploy key deleted, or
   * one the person replaced on GitHub and not yet on the VM. Anything else, such as no network, says nothing of it.
   */
  #keyRefused(result: GitResult): void {
    if (result.stderr.includes(KEY_REFUSED)) this.#tokens.dead(DEPLOY_KEY, `GitHub refused it (${KEY_REFUSED})`);
    else this.#syncFailure ??= whatGitSaid(result);
  }

  /** Pushes the commits GitHub's `main` doesn't have yet, if there are any. Returns whether GitHub has them all. */
  async #push(): Promise<boolean> {
    const unpushed = Number(await this.#git('rev-list', '--count', `${ORIGIN_MAIN}..HEAD`));
    if (unpushed === 0) return true;
    const pushed = await this.#tryGit('push', '--quiet', 'origin', `HEAD:${MAIN}`);
    if (pushed.code !== 0) {
      this.#log('personal-database.push-refused', { unpushed, error: whatGitSaid(pushed) });
      this.#keyRefused(pushed);
      return false;
    }
    this.#log('personal-database.pushed', { commits: unpushed, head: await this.#rev('HEAD') });
    return true;
  }

  async #rev(ref: string): Promise<string> {
    return (await this.#git('rev-parse', '--verify', '--quiet', ref)).trim();
  }

  async #isAncestor(ancestor: string, of: string): Promise<boolean> {
    const result = await this.#tryGit('merge-base', '--is-ancestor', ancestor, of);
    if (result.code !== 0 && result.code !== 1) throw new Error(`git merge-base failed: ${whatGitSaid(result)}`);
    return result.code === 0;
  }

  /** Runs git in the checkout, and throws unless it succeeds. */
  async #git(...args: string[]): Promise<string> {
    const result = await this.#tryGit(...args);
    if (result.code !== 0) throw new Error(`git ${args[0]} failed: ${whatGitSaid(result)}`);
    return result.stdout;
  }

  /**
   * Runs git in the checkout, and says how it ended, success or not. A command still running after the time limit
   * is killed, with all it started.
   */
  #tryGit(...args: string[]): Promise<GitResult> {
    return new Promise((resolve) => {
      const child = spawn('git', args, { cwd: this.#dir, env: this.#env(), stdio: ['ignore', 'pipe', 'pipe'], detached: true });
      let stdout = '';
      let stderr = '';
      child.stdout!.on('data', (chunk: Buffer) => (stdout += chunk.toString('utf8')));
      child.stderr!.on('data', (chunk: Buffer) => (stderr = (stderr + chunk.toString('utf8')).slice(-OUTPUT_KEPT)));
      const timer = setTimeout(() => {
        stderr += `\nkilled after ${GIT_TIMEOUT_MS / 1000} seconds`;
        kill(child);
      }, GIT_TIMEOUT_MS);
      child.on('error', (error) => (stderr += `\n${error.message}`));
      child.on('close', (code) => {
        clearTimeout(timer);
        resolve({ code, stdout, stderr });
      });
    });
  }

  /** Git's environment: only this checkout, no git config of the machine's, and the deploy key for GitHub. */
  #env(): NodeJS.ProcessEnv {
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_')));
    const at = `${Math.floor(this.#clock.now().getTime() / 1000)} +0000`;
    return {
      ...env,
      GIT_DIR: join(this.#dir, '.git'),
      GIT_WORK_TREE: this.#dir,
      GIT_CONFIG_GLOBAL: '/dev/null',
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_TERMINAL_PROMPT: '0',
      GIT_SSH_COMMAND: [...this.#ssh, '-i', this.#deployKey, '-o', 'IdentitiesOnly=yes', '-o', 'BatchMode=yes'].map(shellQuote).join(' '),
      GIT_AUTHOR_NAME: 'Assistant',
      GIT_AUTHOR_EMAIL: 'assistant@localhost',
      GIT_AUTHOR_DATE: at,
      GIT_COMMITTER_NAME: 'Assistant',
      GIT_COMMITTER_EMAIL: 'assistant@localhost',
      GIT_COMMITTER_DATE: at,
    };
  }
}

/** GitHub's page for the repo an ssh remote URL names, if it names one. */
function gitHubPage(remote: string): string | undefined {
  const m = remote.match(/^(?:ssh:\/\/)?git@([^/:]+)[:/](.+?)(?:\.git)?\/?$/);
  return m ? `https://${m[1]}/${m[2]}` : undefined;
}

/** The deploy key, by its name in the credentials folder, and what ssh says when GitHub refuses it. */
const DEPLOY_KEY = 'personal-database-deploy-key';
const KEY_REFUSED = 'Permission denied (publickey)';

/** What a failed git command said, in one line. */
const whatGitSaid = (result: GitResult) => result.stderr.trim().split('\n').slice(-3).join(' | ') || `exited with ${result.code}`;

const shellQuote = (word: string) => (/^[\w@%+=:,./-]+$/.test(word) ? word : `'${word.replace(/'/g, `'\\''`)}'`);
