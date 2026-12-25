// A Product's folder in the Personal database (#33): `products/<key>/`, its key the root domain or, on a shared host, the
// project its address names (#66), with one file per writer.
// - `dossier.md` is always the whole Dossier, never shortened (#40 §4), its citations named links in brackets. The bot
//   rewrites it whenever the Dossier changes, so git keeps every version, and it ends with what made each version
//   after the first and what came of each Correction (#66). While a Correction has withdrawn it, it says so first.
// - `registration.md` holds the Registration's milestone lines, appended from the live store, and until there is a
//   Registration says so on one line (`bot/src/walkthrough/registration-file.ts`).
// - `notes.md` is the person's. The bot creates it once, empty, and never writes it again.
// Every date in them carries its year and zone (#37).
import { launchUrl } from '../miner/day-post.ts';
import { fullDate, fullTime } from '../pacific.ts';
import { plain } from '../personal-database.ts';
import { sortKey, sortNote } from '../rules/sorting.ts';
import type { Store } from '../store.ts';
import { asReadText, fromYouText, headLine, launchText, NO_OFFER, offerText, postTitle } from './card.ts';
import { registrationFile, registrationPath } from '../walkthrough/registration-file.ts';
import { SOURCE_NAMES, type Dossier, type FromYouOffer, type Part, type SourceKey } from './dossier.ts';

/** A file to write, with its commit's message; one written only if the file isn't there yet is never overwritten. */
export interface ProductFile {
  path: string;
  content: string;
  message: string;
  createOnly?: boolean;
}

export const productFolder = (rootDomain: string) => `products/${rootDomain}`;
export const dossierPath = (rootDomain: string) => `${productFolder(rootDomain)}/dossier.md`;

/** The Interest scope's file, as linked from a Product's folder, however deep its key puts it. */
const interestScopeFrom = (key: string) => `${'../'.repeat(1 + key.split('/').length)}profile/interest-scope.md`;

/** The files a Product's first Dossier brings: its Dossier, its Registration file, and the person's notes file. */
export function newProductFiles(d: Dossier, version: number): ProductFile[] {
  const title = plain(postTitle(d));
  const folder = productFolder(d.rootDomain);
  const product = `${d.name.trim()} (${d.rootDomain})`;
  return [
    { path: dossierPath(d.rootDomain), content: dossierFile(d), message: `Dossier v${version}: ${product}` },
    {
      path: registrationPath(d.rootDomain),
      content: registrationFile(title, { noWalkthrough: null, registered: false, lines: [] }),
      message: `Registration file: ${product}, none yet`,
    },
    { path: `${folder}/notes.md`, content: '', message: `Notes file for the person: ${product}`, createOnly: true },
  ];
}

/** What a Dossier's file holds beside the Dossier: the Offers the person added, its history, and a withdrawal. */
export interface FileExtra {
  fromYou: FromYouOffer[];
  /** What made each version after the first, and what came of each Correction, oldest first. */
  history: string[];
  /** What withdrew it, while it is withdrawn. */
  withdrawn: string | null;
}

const NOTHING_MORE: FileExtra = { fromYou: [], history: [], withdrawn: null };

/** The Product's `dossier.md` as the store now has it, with its commit's message saying what changed. */
export function dossierFileOf(store: Store, productId: number, change: string, withdrawn?: string | null): ProductFile {
  const product = store.product(productId)!;
  const latest = store.latestDossier(productId)!;
  const d = latest.dossier;
  const corrections = store.dossierCorrectionsOf(productId);
  const history = store.dossierVersions(productId).flatMap(({ version, dossier }) => {
    const made = dossier.change;
    if (!made) return [];
    if (made.kind === 'launch') {
      const launch = dossier.launches.find((l) => l.postId === made.postId);
      return [`v${version} · its Launch of ${launch ? fullDate(launch.date) : `Post id ${made.postId}`} added`];
    }
    if (made.kind === 'put-back') return [`v${version} · written again as your Correction put it back above its day's line`];
    const c = corrections.find((x) => x.redoneVersion === version);
    const sorted = c ? sortNote(store.sortOf(sortKey('dossier', c.id))) : null;
    return [`v${version} · after your Correction ${fullTime(new Date(made.at))}: “${plain(made.text)}”${sorted ? ` · ${sorted}` : ''}`];
  });
  return {
    path: dossierPath(product.rootDomain),
    content: dossierFile(d, { fromYou: store.fromYouOffers(productId), history, withdrawn: withdrawn !== undefined ? withdrawn : product.withdrawnAt ? product.withdrawnNote : null }),
    message: `Dossier v${latest.version}: ${d.name.trim()} (${product.rootDomain}), ${change}`,
  };
}

/** The whole Dossier as Markdown. */
export function dossierFile(d: Dossier, extra: FileExtra = NOTHING_MORE): string {
  const cite = (sources: SourceKey[]) =>
    ` (${sources.map((k) => (k === 'interest-scope' ? `[your Interest scope](${interestScopeFrom(d.rootDomain)})` : `[${SOURCE_NAMES[k]}](${d.links[k]})`)).join(', ')})`;
  const claim = (label: string, part: Part) => `**${label}:** ${plain(part.text)}${cite(part.sources)}`;
  const { record } = d;
  const first = launchUrl(d.launches[0]!.slug);
  const rules = record.rulesApplied.length > 0 ? record.rulesApplied.map(plain).join(', ') : 'none';
  return [
    `# ${plain(postTitle(d))}`,
    '',
    ...(extra.withdrawn ? [`**Withdrawn:** ${plain(extra.withdrawn)}`, ''] : []),
    `${headLine(d, fullDate, extra.fromYou.length)} · \`${d.rootDomain}\``,
    '',
    claim('Register', record.register),
    '',
    claim('What it is', record.whatItIs),
    '',
    claim('For you', record.forYou),
    '',
    ...(record.offers.length + extra.fromYou.length > 0
      ? ['**Offers**', '', ...record.offers.map((o) => `- ${offerText(o, plain)}${cite(o.sources)}`), ...extra.fromYou.map((o) => `- ${fromYouText(o, plain)}`)]
      : [`**Offers:** ${NO_OFFER(first)}`]),
    ...(record.note ? ['', claim('Note', record.note)] : []),
    '',
    `**Launches:** ${d.launches.map((l) => launchText(l, fullDate)).join('; ')}`,
    '',
    `<sub>Rules applied: ${rules} · read ${fullTime(new Date(d.readAt))}${asReadText(d, fullTime)} · Data sourced from [Product Hunt](${first})</sub>`,
    '',
    ...extra.history.flatMap((line) => [`<sub>${line}</sub>`, '']),
    '<sub>The bot rewrites this file whenever the Dossier changes. [Registration](registration.md) · [Notes](notes.md)</sub>',
    '',
  ].join('\n');
}
