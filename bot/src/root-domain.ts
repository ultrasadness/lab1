// A Product's key (ADR 0007): the root domain of the site its Launch's website redirect leads to, as Product Hunt's
// own six-month rule for re-Launches counts it, or on a shared host such as github.com, the project the address names
// (#66). The root domain is the public suffix and the one label before it.
// The Public Suffix List is long; this keeps the suffixes of more than one label that Product sites use. A suffix
// missing here makes every site under it one Product, so a new one is added here when a Dossier shows one.

const MULTI_LABEL_SUFFIXES = new Set([
  // Countries' second levels.
  'co.uk', 'org.uk', 'me.uk', 'ltd.uk', 'plc.uk', 'ac.uk', 'gov.uk',
  'com.au', 'net.au', 'org.au', 'co.nz', 'org.nz', 'co.za', 'co.jp', 'ne.jp', 'or.jp', 'co.kr', 'or.kr',
  'com.br', 'com.mx', 'com.ar', 'com.co', 'com.cn', 'net.cn', 'org.cn', 'com.hk', 'com.tw', 'com.sg', 'com.my',
  'co.in', 'net.in', 'org.in', 'firm.in', 'co.id', 'co.il', 'co.th', 'com.tr', 'com.ua', 'com.pl', 'com.vn',
  'com.ph', 'com.pk', 'com.ng', 'com.eg', 'com.sa', 'co.ke',
  // Hosts that give each customer a site of its own.
  'github.io', 'gitlab.io', 'vercel.app', 'netlify.app', 'pages.dev', 'workers.dev', 'web.app', 'firebaseapp.com',
  'herokuapp.com', 'fly.dev', 'onrender.com', 'railway.app', 'up.railway.app', 'replit.app', 'repl.co',
  'lovable.app', 'bolt.host', 'framer.website', 'framer.app', 'webflow.io', 'notion.site', 'carrd.co', 'super.site',
  'substack.com', 'gitbook.io', 'readthedocs.io', 'azurewebsites.net', 'cloudfront.net', 'appspot.com',
  'streamlit.app', 'hf.space', 'glitch.me', 'surge.sh', 'deno.dev', 'myshopify.com', 'wixsite.com', 'blogspot.com',
]);

/** The root domain of a host: `hindsight.vectorize.io` → `vectorize.io`, `x.github.io` stays itself. */
export function rootDomain(host: string): string {
  const labels = host.toLowerCase().replace(/\.$/, '').split('.');
  // An IP address, or a host of one label, is its own key.
  if (labels.length < 2 || /^\d+$/.test(labels.at(-1)!) || host.includes(':')) return labels.join('.');
  for (let i = 1; i < labels.length - 1; i++) {
    if (MULTI_LABEL_SUFFIXES.has(labels.slice(i).join('.'))) return labels.slice(i - 1).join('.');
  }
  return labels.slice(-2).join('.');
}

/** Whether a host is the root domain or one of its subdomains. */
export const onRootDomain = (host: string, root: string) => {
  const h = host.toLowerCase().replace(/\.$/, '');
  return h === root || h.endsWith(`.${root}`);
};

/**
 * The hosts where one site holds many Products, each named by part of its address (settled on #66): GitHub's
 * repositories, the App Store's apps, Google Play's. Each maps to a pattern, tried on the address's path and query,
 * whose one group names the project.
 */
export type SharedHosts = Readonly<Record<string, string>>;

/**
 * A Product's key, as its folder in the Personal database and its row in the store are named: the root domain of the
 * site its landing page is on, or on a shared host, the host and the project the address names, such as
 * `github.com/kernel-hunter/mudroom`. A shared host's address that names no project, such as GitHub's own pricing page,
 * is keyed by its host. Undefined for an address with no host.
 */
export function productKey(url: string, sharedHosts: SharedHosts): string | undefined {
  let address: URL;
  try {
    address = new URL(url);
  } catch {
    return undefined;
  }
  const host = address.hostname.toLowerCase().replace(/\.$/, '').replace(/^www\./, '');
  if (!host) return undefined;
  if (!Object.hasOwn(sharedHosts, host)) return rootDomain(host);
  const project = new RegExp(sharedHosts[host]!).exec(`${address.pathname}${address.search}`)?.[1];
  // The key names a folder in the Personal database, so each of its parts is a plain name: never empty, never `.` or
  // `..`, whatever the address escapes.
  const parts = (project ? decodeURIComponentOr(project) : '')
    .toLowerCase()
    .split('/')
    .map((part) => part.replace(/[^a-z0-9._~-]+/g, '-'))
    .filter((part) => part !== '' && !/^\.+$/.test(part));
  return parts.length > 0 ? `${host}/${parts.join('/')}` : host;
}

/** The host part of a Product's key, which a Product keyed by its project on a shared host shares with others. */
export const keyHost = (key: string) => key.split('/')[0]!;

/** Whether an address is the Product's own: on its root domain, or for a project on a shared host, under that project. */
export function ownAddress(url: string, key: string, sharedHosts: SharedHosts): boolean {
  if (key.includes('/')) return productKey(url, sharedHosts) === key;
  let host: string;
  try {
    host = new URL(url).hostname;
  } catch {
    return false;
  }
  return onRootDomain(host, key);
}

/** Whether an address is on a shared host but names a project other than this key's, or none. */
export function elsewhereOnSharedHost(url: string, key: string, sharedHosts: SharedHosts): boolean {
  const other = productKey(url, sharedHosts);
  return other !== undefined && Object.hasOwn(sharedHosts, keyHost(other)) && other !== key;
}

const decodeURIComponentOr = (value: string) => {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};
