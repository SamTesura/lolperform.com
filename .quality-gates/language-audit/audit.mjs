// The checks of language-audit. See README.md for what each rule means.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, extname, join, relative, resolve } from 'node:path';
import {
  englishName,
  foreignDate,
  foreignTo,
  hasOwnWords,
  hasWords,
  isCode,
  isRtl,
  langKey,
  namesLanguage,
  readsAs,
  sameText,
} from './languages.mjs';
import { readPage } from './page.mjs';

/** What each rule found and how to fix it, in one line. */
export const RULES = {
  'missing-page':
    'This page has no version in a language the site offers. Translate it, or stop offering the language until everything is translated, and tell the owner.',
  'link-leaves-language':
    'A link takes the visitor to a page in another language. Point it to the translated page; if there is none, translate it. A note such as "(in English)" is not a fix.',
  'switch-target':
    'The language switch must open the same page in the other language, not its homepage or another page.',
  'untranslated-text':
    'Text left in another language. Translate it. Mark a real name with translate="no", and a quote or title with its own lang attribute.',
  'page-not-translated':
    'The page says it is in one language but its text is in another. Translate the text, or correct its lang.',
  'foreign-date':
    "A date written in another language. Format it for the page's language, for example with Intl.DateTimeFormat.",
  'missing-lang': "Give <html> a lang attribute with the page's language.",
  'wrong-lang': "The lang attribute of <html> doesn't match the language this address is for.",
  'wrong-dir':
    'Set dir="rtl" on <html> for languages written from right to left, and only for those.',
  'wrong-locale':
    'og:locale names another language than the page, so link cards get the wrong one.',
  'language-name': 'Name each language in its own language on the switch: Español, 中文, العربية.',
  'language-note':
    'A link to a file is marked as being in another language. Translate the file, or have the exception allowed.',
  'broken-alternate':
    "An hreflang link points to a page that doesn't exist or is in another language.",
  'similar-text': 'The same short text in two languages. Translate it unless it is a name.',
  'no-switch':
    'This page has a translation but no link to it. If a script adds the switch, check it in a browser.',
  'no-alternate':
    'This page has a translation but no <link rel="alternate" hreflang>, so search engines can show the wrong one.',
  'shared-file':
    'Pages in different languages link to the same file. Check that it needs no translation.',
  'unlinked-page':
    'This page has no version in a language the site offers, but no page links to it either.',
};
const WARNINGS = new Set([
  'similar-text',
  'no-switch',
  'no-alternate',
  'shared-file',
  'unlinked-page',
]);

// ---------------------------------------------------------------- finding the site

const PAGE = /\.html?$/i;
const NOT_PAGES = /^(node_modules|\..*)$/i;
// Folders of a project that hold pages which are not the site's. In a folder of finished pages they are ordinary names.
const PROJECT_ONLY =
  /^(coverage|reports?|tests?|__tests__|fixtures|e2e|playwright-report|storybook-static|layout-audit-out|templates?|_.*)$/i;
const MAX_PAGES = 5000;

function htmlFiles(dir, out = [], depth = 0) {
  const project =
    depth === 0 && ['package.json', '.git', '.quality-gates'].some((n) => existsSync(join(dir, n)));
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
    if (out.length > MAX_PAGES) break;
    if (e.isDirectory()) {
      if (!NOT_PAGES.test(e.name) && !(project && PROJECT_ONLY.test(e.name)) && depth < 12)
        htmlFiles(join(dir, e.name), out, depth + 1);
    } else if (PAGE.test(e.name)) out.push(join(dir, e.name));
  }
  return out;
}
// Windows tools may save a byte order mark, which JSON.parse refuses.
const read = (p) => {
  try {
    return readFileSync(p, 'utf8').replace(/^\uFEFF/, '');
  } catch {
    return '';
  }
};
const buildScript = (root) => {
  try {
    return JSON.parse(read(join(root, 'package.json')) || '{}').scripts?.build || null;
  } catch {
    return null;
  }
};

function cloudflareFolder(root) {
  const conf =
    ['wrangler.jsonc', 'wrangler.json', 'wrangler.toml']
      .map((n) => read(join(root, n)))
      .find(Boolean) || '';
  const m =
    conf.match(/pages_build_output_dir"?\s*[:=]\s*["']([^"']+)["']/) ||
    conf.match(/assets"?\s*[:=]\s*\{[^}]*?directory"?\s*[:=]\s*["']([^"']+)["']/) ||
    conf.match(/\[assets\][^[]*?directory\s*=\s*["']([^"']+)["']/);
  return m ? m[1] : null;
}
const inside = (root, dir) => {
  const r = relative(root, dir);
  return !r.startsWith('..') && resolve(root, r) === dir;
};

/** The folder of finished pages in a project: { dir, built } or null. `built` means a build writes it. */
export function findSite(root) {
  const build = buildScript(root),
    told = cloudflareFolder(root);
  const output = ['dist/client', 'dist', 'out', 'build/client', 'build', '.output/public', '_site'];
  const plain = !told && !existsSync(join(root, 'package.json'));
  const candidates = plain
    ? ['.', ...output, 'public', 'docs']
    : [...(told ? [told] : []), ...output, 'public', 'docs', ...(build ? [] : ['.'])];
  for (const c of candidates) {
    const dir = resolve(root, c);
    if (inside(root, dir) && holdsSite(dir)) return { dir, built: !!build };
  }
  return null;
}
/** A first page, or first pages by language only: /en/ and /es/. */
const holdsSite = (dir) =>
  existsSync(join(dir, 'index.html')) ||
  subfolders(dir).some((n) => isCode(n) && existsSync(join(dir, n, 'index.html')));
const subfolders = (dir) => {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name);
  } catch {
    return [];
  }
};
/** The project itself, and the folders of a repo that holds several. */
function projectsIn(root) {
  if (findSite(root) || looksMultilingual(root)) return [root];
  const groups = ['apps', 'packages', 'sites'].flatMap((g) =>
    subfolders(join(root, g)).map((n) => join(root, g, n)),
  );
  const inner = [
    ...groups,
    ...['web', 'website', 'site', 'frontend', 'client', 'www'].map((n) => join(root, n)),
  ]
    .slice(0, 40)
    .filter((d) => findSite(d) || looksMultilingual(d));
  return inner.length ? inner : [root];
}
/**
 * Does the build say that a server makes some of the pages, so that a missing file may still be a page? A Worker or a
 * functions folder alone says little: most only answer an API next to finished pages.
 */
const hasServer = (dir) => ['_worker.js', '_routes.json'].some((n) => existsSync(join(dir, n)));

const SOURCE = /\.(astro|[jt]sx?|mjs|vue|svelte|html?|njk|liquid|hbs|ejs)$/i;
/** Does the source of an unbuilt site look like it offers several languages? */
export function looksMultilingual(root) {
  const configs = [
    'astro.config',
    'next.config',
    'nuxt.config',
    'next-i18next.config',
    'gatsby-config',
  ].flatMap((n) => ['.mjs', '.js', '.ts', '.cjs', '.mts'].map((x) => read(join(root, n + x))));
  for (const c of configs) {
    const at = c.search(/\b(i18n|locales)\b/);
    if (
      at >= 0 &&
      new Set(
        (c.slice(at).match(/["'`][a-z]{2,3}(-[A-Za-z]{2,4})?["'`]/g) || []).filter((m) =>
          isCode(m.slice(1, -1)),
        ),
      ).size > 1
    )
      return true;
  }
  // Files of translations count when there is a page to put them in: a bot has them too.
  let left = 800,
    texts = ['locales', 'i18n', 'messages', 'translations'].some(
      (d) => textFiles(join(root, d)) > 1,
    ),
    pages = existsSync(join(root, 'index.html'));
  const codes = new Set();
  const search = (dir, depth) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (left <= 0 || codes.size > 1) return;
      const p = join(dir, e.name);
      if (e.isDirectory()) {
        if (
          /^(locales?|i18n|messages|translations|langs?|languages)$/i.test(e.name) &&
          textFiles(p) > 1
        )
          texts = true;
        if (!/^(\.|node_modules|dist|build|coverage|tests?$|fixtures$)/.test(e.name) && depth < 8)
          search(p, depth + 1);
      } else if (SOURCE.test(e.name) && !/\.(test|spec)\./.test(e.name) && size(p) < 300_000) {
        left--;
        if (/\.(astro|[jt]sx|vue|svelte|html?|njk|liquid|hbs|ejs)$/i.test(e.name)) pages = true;
        // hreflang="es" names one language, hreflang={lang} as many as the site has.
        for (const [, code, open] of read(p).matchAll(
          /\bhref[lL]ang\s*=\s*(?:["']([\w-]+)["']|([{"'$]))/g,
        ))
          for (const c of open ? ['en', 'es'] : code === 'x-default' ? [] : [langKey(code)])
            codes.add(c);
      }
    }
  };
  for (const d of ['src', 'app', 'pages', 'components', 'layouts', 'public'])
    search(join(root, d), 0);
  return codes.size > 1 || (texts && pages);
}
/** How many languages a folder of translations holds: en.json and es.json, or en/ and es/. */
const textFiles = (dir) => {
  try {
    return new Set(
      readdirSync(dir)
        .map((n) => n.replace(/\.(json|[mc]?[jt]s|ya?ml|po|ftl)$/i, ''))
        .filter(isCode)
        .map(langKey),
    ).size;
  } catch {
    return 0;
  }
};
const size = (p) => {
  try {
    return statSync(p).size;
  } catch {
    return Infinity;
  }
};

/** Reads the exceptions, each with a reason. Throws with a plain message when an entry is not valid. */
export function readAllowlist(file) {
  if (!file) return [];
  let entries;
  try {
    entries = JSON.parse(read(file));
  } catch (e) {
    throw new Error(`${file} is not valid JSON: ${e.message}`, { cause: e });
  }
  if (!Array.isArray(entries)) throw new Error(`${file} must hold a list of exceptions.`);
  const fields = ['rule', 'page', 'target', 'text', 'language', 'reason'];
  entries.forEach((e, i) => {
    const bad = (why) => {
      throw new Error(`${file}, entry ${i + 1}: ${why}`);
    };
    if (!e || typeof e !== 'object') bad('must be an object.');
    const extra = Object.keys(e).find((k) => !fields.includes(k) || typeof e[k] !== 'string');
    if (extra) bad(`"${extra}" is not a text field this file knows (${fields.join(', ')}).`);
    if (!RULES[e.rule]) bad(`"rule" must be one of: ${Object.keys(RULES).join(', ')}.`);
    if (!(e.reason || '').trim()) bad('needs a "reason" that says why this is meant to be so.');
    if (
      !['page', 'target', 'text'].some(
        (k) => (e[k] || '').replace(/\*/g, '').trim() && e[k] !== '/*',
      )
    )
      bad("needs a page, target or text, so that it can't turn off a whole rule.");
  });
  return entries;
}
/** language-allowlist.json next to the gates or at the top of the project. */
export const findAllowlist = (root) =>
  ['.quality-gates/language-allowlist.json', 'language-allowlist.json']
    .map((n) => join(root, n))
    .find(existsSync) || null;
const like = (pattern, value) =>
  new RegExp(
    '^' +
      pattern
        .split('*')
        .map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
        .join('.*') +
      '$',
    'su',
  ).test(value ?? '');
const allows = (entry, f) =>
  ['rule', 'page', 'target', 'text', 'language'].every(
    (k) => entry[k] === undefined || like(entry[k], f[k]),
  );

// ---------------------------------------------------------------- reading the site

const HERE = 'site.invalid';
const slash = (p) => p.replace(/\\/g, '/');
const cleanPath = (rel) => '/' + rel.replace(/(^|\/)index\.html?$/i, '$1').replace(/\.html?$/i, '');

class TooSlow extends Error {}
/** Called in every loop over pages: a hook that takes too long is stopped, and its older checks with it. */
const inTime = (site) => {
  if (Date.now() > site.until) throw new TooSlow();
};
function load(dir, until) {
  const files = htmlFiles(dir),
    pages = [],
    at = new Map();
  for (const file of files) {
    if (Date.now() > until) throw new TooSlow();
    const rel = slash(relative(dir, file)),
      page = readPage(read(file));
    if (!page.isPage) continue;
    Object.assign(page, {
      file: rel,
      path: cleanPath(rel),
      declared: page.lang ? langKey(page.lang) : null,
    });
    pages.push(page);
    for (const p of [
      '/' + rel,
      page.path,
      page.path.replace(/\/$/, '') || '/',
      page.path.endsWith('/') ? page.path : page.path + '/',
    ])
      if (!at.has(p)) at.set(p, page);
  }
  const redirects = new Map(
    read(join(dir, '_redirects'))
      .split('\n')
      .map((l) => l.trim().split(/\s+/))
      .filter(([a, b]) => b && a.startsWith('/') && !/[*:]/.test(a)),
  );
  return {
    dir,
    pages,
    at,
    redirects,
    followed: new Map(),
    base: '',
    until,
    truncated: files.length > MAX_PAGES,
  };
}
/** A site that lives under a folder of its address, such as /shop/: its links start with a name that isn't a folder here. */
function basePath(site) {
  const seen = new Map();
  for (const p of site.pages)
    for (const l of (inTime(site), [...p.links, ...p.alternates])) {
      let url;
      try {
        url = new URL(l.href, `https://${HERE}/${p.file}`);
      } catch {
        continue;
      }
      const first = url.pathname.match(/^\/([^/]+)(\/.*)?$/);
      if (
        !site.hosts.has(url.host.toLowerCase()) ||
        !first ||
        site.at.has(url.pathname) ||
        existsSync(join(site.dir, first[1]))
      )
        continue;
      const n = seen.get(first[1]) || { all: new Set(), fit: new Set() },
        rest = first[2] || '/';
      if (rest === '/' && first[1].includes('.')) continue;
      n.all.add(rest);
      if (site.at.has(rest)) n.fit.add(rest);
      seen.set(first[1], n);
    }
  const [name, n] = [...seen].sort((a, b) => b[1].fit.size - a[1].fit.size)[0] || [];
  return n && n.fit.size >= 2 && n.fit.size / n.all.size > 0.6 ? '/' + name : '';
}

/** The site's own web addresses, so that a full link to itself is not taken for an outside link. */
function ownHosts(pages, given = []) {
  const hosts = new Set([HERE, ...given.map((h) => h.toLowerCase())]);
  for (const p of pages)
    for (const u of [p.canonical, p.metas['og:url']]) {
      try {
        hosts.add(new URL(u).host.toLowerCase());
      } catch {
        /* relative or missing */
      }
    }
  for (const h of [...hosts]) hosts.add(h.startsWith('www.') ? h.slice(4) : 'www.' + h);
  return hosts;
}

/** Where a link leads: { outside } or { path, page, file }; null for mail, phone, script and same-page links. */
function follow(site, page, href, hops = 0) {
  if (href === null || /^\s*(#|$)/.test(href)) return null;
  if (hops) return resolveLink(site, page, href, hops);
  // The same menu is on every page: an address that doesn't depend on the page is worked out once.
  const id = /^(\/|https?:)/i.test(href)
    ? href
    : `${/^[?]/.test(href) ? page.file : dirname(page.file)}\n${href}`;
  if (!site.followed.has(id)) site.followed.set(id, resolveLink(site, page, href, hops));
  return site.followed.get(id);
}
function resolveLink(site, page, href, hops) {
  let url;
  try {
    url = new URL(href, `https://${HERE}/${page.file}`);
  } catch {
    return null;
  }
  if (!/^https?:$/.test(url.protocol)) return null;
  if (!site.hosts.has(url.host.toLowerCase())) return { outside: true };
  let path = url.pathname;
  try {
    path = decodeURIComponent(path);
  } catch {
    /* keep it as written */
  }
  if (site.base && (path + '/').startsWith(site.base + '/'))
    path = path.slice(site.base.length) || '/';
  const found = site.at.get(path) || site.at.get(path.replace(/\/$/, ''));
  if (!found && hops < 3 && site.redirects.has(path))
    return follow(site, page, site.redirects.get(path), hops + 1);
  if (found?.refresh && hops < 3) return follow(site, found, found.refresh, hops + 1);
  const ext = extname(path);
  return { path, page: found || null, file: !found && ext && !PAGE.test(ext) ? path : null };
}

/** The language in an address, and the address without it: /es/about/ and /about.es.html are both es, /about. */
function splitPath(path, known) {
  const parts = path.split('/');
  for (let i = 1; i < parts.length - 1; i++) {
    if (isCode(parts[i]) && known(langKey(parts[i]), parts[i]))
      return {
        lang: langKey(parts[i]),
        key: normal([...parts.slice(0, i), ...parts.slice(i + 1)].join('/')),
      };
  }
  const last = parts.at(-1),
    m = last.match(/^(?:(.*)[._-])?([a-z]{2,3}(?:-[a-z0-9]{2,8})?)$/i);
  if (m && isCode(m[2]) && known(langKey(m[2]), m[2]))
    return {
      lang: langKey(m[2]),
      bySuffix: !!m[1],
      key: normal([...parts.slice(0, -1), m[1] || ''].join('/')),
    };
  return { lang: null, key: normal(path) };
}
/** The same for a page. A file name such as /contact-it.html says Italian only if the page does too. */
function splitPage(p, known) {
  const s = splitPath(p.path, known);
  if (!s.bySuffix || p.declared === s.lang || p.named === s.lang) return s;
  return readsAs(sample(p), [...new Set([p.declared, 'en', s.lang].filter(Boolean))]) === s.lang
    ? s
    : { lang: null, key: normal(p.path) };
}
const normal = (key) => key.replace(/\/(index)?$/, '') || '/';
const sample = (p) =>
  p.texts
    .filter((t) => !t.lang)
    .map((t) => t.text)
    .join(' ')
    .slice(0, 20000);

/**
 * The languages a visitor is offered: named by hreflang, by a switch, or by an address such as /es/ whose page
 * really is in Spanish. A lone page with an odd lang attribute offers nothing.
 */
function offered(site) {
  const langs = new Set(),
    offer = (...keys) => keys.forEach((k) => k && langs.add(k));
  for (const p of site.pages) {
    inTime(site);
    for (const a of p.alternates) {
      const key = langKey(a.hreflang),
        to = follow(site, p, a.href);
      if (key && to && !to.outside) offer(key, p.declared);
    }
    for (const l of p.links) {
      const to = follow(site, p, l.href);
      if (!to?.page || to.page === p) continue;
      const there = to.page.declared,
        inPath = langKey(splitPath(to.page.path, () => true).lang),
        atTop = isCode(to.page.path.split('/')[1] || '');
      if (l.hreflang && langKey(l.hreflang)) offer(langKey(l.hreflang), p.declared);
      for (const key of new Set([there, inPath, ...COMMON])) {
        const how = key && key !== p.declared && l.text && namesLanguage(l.text, key, p.declared);
        if (!how) continue;
        // A label may also open an English page about Spanish classes: the page has to be in the language itself.
        const reads =
          there === key
            ? key
            : readsAs(sample(to.page), [...new Set([key, p.declared, 'en'])].filter(Boolean));
        // At the top of the site, "Español" to /es/ is the switch even when that page was left in English.
        if (reads === key || (how === 'own' && inPath === key && atTop)) {
          offer(key, p.declared);
          if (there !== key && reads === key) to.page.named = key;
        }
      }
    }
    const { lang } = splitPath(p.path, () => true);
    if (
      lang &&
      (p.declared === lang ||
        readsAs(sample(p), [
          'en',
          'es',
          'fr',
          'pt',
          'it',
          'de',
          'nl',
          'pl',
          'ro',
          'tr',
          'id',
          'vi',
          lang,
        ]) === lang)
    )
      offer(lang);
  }
  const home = site.at.get('/')?.declared;
  if (langs.size && home) offer(home);
  return langs;
}

/** A switch that works by script leaves nothing to follow: the texts it swaps in are not in these files. */
function scriptSwitch(site) {
  const named = (text) => COMMON.find((k) => namesLanguage(text, k, null) === 'own');
  for (const p of site.pages) {
    inTime(site);
    if (
      p.i18n > 2 ||
      p.swaps.some(
        (codes) =>
          new Set(codes.map(langKey)).size > 1 &&
          codes.some((c) => langKey(c) === (p.declared || 'en')),
      )
    )
      return p.path;
    const other = (marks) =>
      new Set(
        marks
          .map(
            (m) =>
              named(m.text) ||
              (m.code &&
              isCode(m.code) &&
              ['own', 'code', 'other'].includes(namesLanguage(m.text, langKey(m.code), p.declared))
                ? langKey(m.code)
                : null),
          )
          .filter(Boolean),
      );
    // A menu that lists languages, unless it is a question in a form: "Preferred language".
    const menus = new Map();
    for (const m of p.languageMarks)
      if (m.select && !m.select.asks)
        menus.set(m.select.id, [...(menus.get(m.select.id) || []), m]);
    if (
      [...menus.values()].some(
        (m) => other(m).size > 1 && other(m).size >= m.filter((x) => x.text).length / 2,
      )
    )
      return p.path;
    const buttons = p.languageMarks.filter((m) => !m.select),
      loose = other(buttons.filter((m) => !m.menu)),
      inMenu = other(buttons.filter((m) => m.menu));
    for (const set of [loose, inMenu]) set.delete(p.declared);
    // Outside a menu, one language on a button is a switch, and several are more likely a choice of classes or tutors.
    if (inMenu.size || loose.size === 1) return p.path;
    // Links that stay on the page: "#", or the same address with ?lang=es.
    const stay = p.links.filter(
      (l) =>
        l.tag === 'a' &&
        l.text &&
        (l.href === null || /^\s*(#|javascript:|$|\?)/i.test(l.href) || ASKS.test(l.href)),
    );
    if (
      stay.some(
        (l) =>
          (named(l.text) && named(l.text) !== p.declared) ||
          (ASKS.test(l.href || '') && langKey(l.href.match(ASKS)[1]) !== p.declared),
      )
    )
      return p.path;
    // EN | ES
    const short = [...buttons.filter((m) => m.menu).map((m) => m.text), ...stay.map((l) => l.text)]
      .filter((t) => /^[A-Z]{2}$/.test(t))
      .map((t) => t.toLowerCase())
      .filter((t) => COMMON.includes(t));
    if (
      new Set(short).size > 1 ||
      short.some((t) => t !== p.declared && /^(es|fr|zh|pt|ru|ar|ht|ko|bn|de|ja|pl|ur)$/.test(t))
    )
      return p.path;
  }
  return null;
}
const ASKS = /[?&](?:lang|language|locale|hl)=([a-z]{2,3}(?:-\w+)?)/i;
const COMMON =
  'en es fr pt it de nl pl ru uk zh zh-Hant ja ko ar he fa ur hi bn pa gu ne ta te ht vi fil tr el sq ro ka hy uz yi km th my am so sw id'.split(
    ' ',
  );

// ---------------------------------------------------------------- the checks

/** Checks a folder of pages. Returns { languages, source, pages, findings, allowed, unused, notes, unchecked }. */
export function auditSite(
  dir,
  { allowlist = [], hosts = [], server = hasServer(dir), until = Infinity } = {},
) {
  const site = load(dir, until);
  site.hosts = ownHosts(site.pages, hosts);
  site.base = basePath(site);
  site.followed.clear();
  const result = {
    dir,
    languages: [],
    source: null,
    pages: site.pages.length,
    findings: [],
    allowed: [],
    unused: [],
    notes: [],
    unchecked: null,
  };
  if (site.truncated) result.notes.push(`Only the first ${MAX_PAGES} pages were read.`);
  const langs = offered(site),
    known = (key) => langs.has(key);
  if (langs.size < 2) {
    result.languages = [...langs];
    const at = scriptSwitch(site);
    if (at)
      result.unchecked = `${at} has a language switch that works by script. The texts it puts in are not in these files, so nothing was checked.`;
    return result;
  }

  const homes = site.pages.filter((p) => splitPage(p, known).key === '/');
  const first = site.at.get('/'),
    forward = first?.refresh && follow(site, first, first.refresh)?.page;
  const original = homes
    .flatMap((p) =>
      p.alternates
        .filter((a) => /^x-default$/i.test(a.hreflang))
        .map((a) => follow(site, p, a.href)?.page),
    )
    .find((p) => p && !p.refresh);
  const source = [
    forward?.declared,
    first?.declared,
    original?.declared,
    langs.has('en') && 'en',
    ...homes.map((p) => p.declared),
    ...langs,
  ].find((k) => k && langs.has(k));
  const linked = new Set(
    site.pages.flatMap((p) =>
      p.links.map((l) => follow(site, p, l.href)?.page).filter((q) => q && q !== p),
    ),
  );
  // Pages that only forward, and admin or draft pages that say noindex and that no page links to, are not for visitors.
  const pages = site.pages.filter(
    (p) =>
      p.refresh === null &&
      (linked.has(p) ||
        !/noindex/i.test(p.metas.robots || '') ||
        p.path === '/404' ||
        p.path === '/'),
  );
  for (const p of pages) {
    const s = splitPage(p, known);
    p.key = s.key;
    p.pathLang = s.lang;
    // A page copied with the first language's lang still in it is told by the link that names it, or by its text.
    const reads =
      !s.lang && !p.named && (!langs.has(p.declared) || p.declared === source)
        ? readsAs(sample(p), [...langs])
        : null;
    p.is = s.lang || p.named || reads || (langs.has(p.declared) ? p.declared : source);
  }
  Object.assign(result, {
    languages: [source, ...[...langs].filter((k) => k !== source).sort()],
    source,
    pages: pages.length,
  });
  const ctx = {
    site,
    pages,
    langs,
    known,
    source,
    twin: twins(site, pages),
    raw: [],
    look: new Set(),
    unseen: new Set(),
    served: new Set(),
    server,
  };
  ctx.linked = new Set(pages.filter((p) => p.key === '/' || p.key === '/404'));
  for (const p of pages)
    for (const l of [...p.links, ...p.alternates]) {
      const to = follow(site, p, l.href);
      if (to?.page && to.page !== p) ctx.linked.add(to.page);
    }
  for (const p of pages) p.inside = langsInside(p, langs, ctx.twin);
  checkPages(ctx);
  checkLinks(ctx);
  checkTexts(ctx);

  const reached = new Set(pages.filter((p) => ctx.linked.has(p)).map((p) => p.path)),
    used = new Set();
  for (const f of ctx.raw) {
    // A viewer, an embed or a verification file that no page leads to is worth a word, not a stop.
    f.severity = WARNINGS.has(f.rule) || !reached.has(f.page) ? 'warn' : 'error';
    const by = allowlist.find((e) => allows(e, f));
    if (by) {
      used.add(by);
      result.allowed.push({ ...f, reason: by.reason });
    } else result.findings.push(f);
  }
  result.unused = allowlist.filter((e) => !used.has(e));
  const noList = result.languages.filter((k) => !hasWords(k));
  if (noList.length)
    result.notes.push(
      `No word list for ${noList.map(englishName).join(', ')}: there, only text that is the same on two pages is found.`,
    );
  if (ctx.look.size)
    result.notes.push(
      `The same in two languages, probably names. READ THIS LIST, a word to translate can be in it: ${[...ctx.look].slice(0, 30).join(' · ')}${ctx.look.size > 30 ? ` and ${ctx.look.size - 30} more` : ''}.`,
    );
  result.unseen = [...ctx.unseen];
  result.served = [...ctx.served];
  if (ctx.unseen.size)
    result.notes.push(
      `NOT CHECKED, addresses that are not files here: ${[...ctx.unseen].slice(0, 8).join(', ')}${ctx.unseen.size > 8 ? ` and ${ctx.unseen.size - 8} more` : ''}.`,
    );
  return result;
}

/**
 * Languages that a page holds side by side, as one 404 page for all may: each has a fair part of the page. When there
 * is a page of its own for a language, a part in it here is text that was not translated.
 */
function langsInside(p, langs, twin) {
  const size = new Map();
  let all = 0;
  for (const t of p.texts) {
    if (t.control) continue;
    const k = t.part ? langKey(t.part) : t.lang ? null : p.is;
    all += t.text.length;
    if (k && langs.has(k) && (k === p.is || !twin(p, k)))
      size.set(k, (size.get(k) || 0) + t.text.length);
  }
  const fair = [...size]
    .filter(([, n]) => n >= 15 && n / all >= 0.6 / Math.max(2, size.size))
    .map(([k]) => k);
  return new Set(fair.includes(p.is) ? fair : []);
}

/** (page, language) -> the same page in that language, or null. */
function twins(site, pages) {
  const byKey = new Map(),
    pairs = new Map(),
    claims = new Map();
  // More than one page can be right: /en-us/ and /en-gb/ are both English.
  const put = (map, a, lang, b) => {
    if (!map.has(a)) map.set(a, new Map());
    if (!map.get(a).has(lang)) map.get(a).set(lang, new Set());
    map.get(a).get(lang).add(b);
  };
  for (const p of pages) put(byKey, p.key, p.is, p);
  const claim = (p, to) => {
    if (to?.page && to.page !== p && to.page.is && to.page.is !== p.is) {
      if (!claims.has(p)) claims.set(p, new Set());
      claims.get(p).add(to.page);
    }
  };
  for (const p of pages) {
    inTime(site);
    for (const a of p.alternates) claim(p, follow(site, p, a.href));
    for (const l of p.links) {
      const to = follow(site, p, l.href);
      if (to?.page && switchTo(l, to.page.is, p.is)) claim(p, to);
    }
  }
  // Translated addresses (/about/, /es/nosotros/) are paired by the pages themselves, when both say so.
  for (const [p, others] of claims)
    for (const q of others) if (claims.get(q)?.has(p)) put(pairs, p, q.is, q);
  const all = (p, lang) => [
    ...(pairs.get(p)?.get(lang) || []),
    ...(byKey.get(p.key)?.get(lang) || []),
  ];
  const twin = (p, lang) => (p.is === lang ? p : all(p, lang)[0] || null);
  twin.has = (p, q) => all(p, q.is).includes(q);
  return twin;
}
const switchTo = (link, lang, pageLang, same = false) => {
  if (link.hreflang && langKey(link.hreflang) === lang) return 'tag';
  const texts = [link.text && (stripNote(link.text) || link.text), link.label].filter(Boolean);
  return texts.map((t) => namesLanguage(t, lang, pageLang, { loose: same })).find(Boolean) || null;
};
// "About us (in English)" names a language in a note. That doesn't make it a switch.
const NOTE = /[([（［]([^)\]）］]{2,40})[)\]）］]\s*$/;
const stripNote = (text) => text.replace(NOTE, '').trim();
const noteOf = (text, langs, pageLang) => {
  const m = stripNote(text) && text.match(NOTE);
  return m
    ? [...langs].find((k) => k !== pageLang && namesLanguage(m[1], k, pageLang)) || null
    : null;
};

function checkPages({
  site,
  pages,
  langs,
  known,
  source,
  twin,
  linked,
  raw,
  unseen,
  served: made,
  server,
}) {
  // The address of a translation that a server makes: there is no file to read, and no reason to call it missing.
  const served = (p, lang) =>
    server &&
    [...p.alternates, ...p.links]
      .map((l) => follow(site, p, l.href))
      .find((to) => to && !to.outside && !to.page && splitPath(to.path, known).lang === lang)?.path;
  for (const p of pages) {
    inTime(site);
    const where = { page: p.path };
    if (!p.declared)
      raw.push({
        rule: 'missing-lang',
        ...where,
        language: p.is,
        message: `should be lang="${p.is}"`,
      });
    else if (p.declared !== p.is)
      raw.push({
        rule: 'wrong-lang',
        ...where,
        language: p.is,
        message: `says lang="${p.lang}", but it is the ${englishName(p.is)} page`,
      });
    const rtl = /^rtl$/i.test(p.dir || '');
    if (rtl !== isRtl(p.is))
      raw.push({
        rule: 'wrong-dir',
        ...where,
        language: p.is,
        message: isRtl(p.is)
          ? `${englishName(p.is)} is written from right to left, but the page has no dir="rtl"`
          : `has dir="rtl", but ${englishName(p.is)} is written from left to right`,
      });
    const locale = p.metas['og:locale'];
    if (locale && langKey(locale) && langKey(locale) !== p.is)
      raw.push({
        rule: 'wrong-locale',
        ...where,
        language: p.is,
        text: locale,
        message: `og:locale is ${locale} on a page in ${englishName(p.is)}`,
      });

    for (const lang of langs) {
      const other = twin(p, lang);
      if (lang === p.is) continue;
      if (other) {
        const links = p.links.some((l) => follow(site, p, l.href)?.page?.is === lang);
        if (!links)
          raw.push({
            rule: 'no-switch',
            ...where,
            language: lang,
            target: other.path,
            message: `no link to ${other.path}`,
          });
        if (p.key !== '/404' && !p.alternates.some((a) => langKey(a.hreflang) === lang))
          raw.push({
            rule: 'no-alternate',
            ...where,
            language: lang,
            target: other.path,
            message: `no hreflang link to ${other.path}`,
          });
        continue;
      }
      if (p.inside.has(lang)) continue;
      const elsewhere = served(p, lang);
      if (elsewhere) {
        made.add(elsewhere);
        unseen.add(elsewhere);
        continue;
      }
      // A page and its translations miss the same language together: say it once, on the original.
      const first = [...langs]
        .map((k) => twin(p, k))
        .filter(Boolean)
        .sort((a, b) => (b.is === source) - (a.is === source) || (a.path < b.path ? -1 : 1))[0];
      if (first && first !== p) continue;
      raw.push({
        rule: linked.has(p) ? 'missing-page' : 'unlinked-page',
        ...where,
        language: lang,
        message: `not available in ${englishName(lang)}`,
      });
    }
    for (const a of p.alternates) {
      const key = langKey(a.hreflang),
        to = follow(site, p, a.href);
      if (!key || !to || to.outside) continue;
      if (!to.page && server) unseen.add(to.path);
      else if (!to.page)
        raw.push({
          rule: 'broken-alternate',
          ...where,
          language: key,
          target: to.path,
          message: `hreflang="${a.hreflang}" points to ${to.path}, which doesn't exist`,
        });
      else if (to.page.is !== key)
        raw.push({
          rule: 'broken-alternate',
          ...where,
          language: key,
          target: to.path,
          message: `hreflang="${a.hreflang}" points to ${to.path}, which is in ${englishName(to.page.is)}`,
        });
    }
  }
}

function checkLinks({ site, pages, langs, known, twin, raw, unseen }) {
  const files = new Map();
  for (const p of pages)
    for (const l of (inTime(site), p.links)) {
      const to = follow(site, p, l.href),
        part = l.part && langKey(l.part);
      if (!to || to.outside || to.page === p) continue;
      if (part && part !== p.is && p.inside.has(part) && to.page?.is === part) continue;
      const at = { page: p.path, language: p.is, target: to.path, text: l.text };
      if (to.file) {
        if (!/\.(pdf|docx?|pptx?|xlsx?|odt|epub|mp4|webm|mp3)$/i.test(to.file)) continue;
        if (!files.has(to.file)) files.set(to.file, new Map());
        files.get(to.file).set(p.is, p.path);
        const note = noteOf(l.text, langs, p.is);
        if (note)
          raw.push({ rule: 'language-note', ...at, message: `"${l.text}" opens ${to.path}` });
        continue;
      }
      // A page made by a server is not here, but its address can still say which language it is in.
      const lang = to.page ? to.page.is : splitPath(to.path, known).lang;
      if (!lang) {
        unseen.add(to.path);
        continue;
      }
      const says = [...langs].find((k) => switchTo(l, k, p.is));
      const sw = switchTo(l, lang, p.is, !!to.page && twin.has(p, to.page));
      if (lang === p.is) {
        if (
          says &&
          says !== p.is &&
          switchTo(l, says, p.is) === 'own' &&
          !noteOf(l.text, langs, p.is)
        )
          raw.push({
            rule: 'switch-target',
            ...at,
            message: `"${l.text}" opens ${to.path}, which is in ${englishName(lang)}`,
          });
        continue;
      }
      if (to.page?.inside.has(p.is)) continue;
      if (sw) {
        const right = twin(p, lang);
        // An unknown address has no translation to open, so the error page may lead to the other homepage.
        const lost = p.key === '/404' && to.page?.key === '/';
        if (right && to.page && !twin.has(p, to.page) && !lost)
          raw.push({
            rule: 'switch-target',
            ...at,
            message: `"${l.text || l.hreflang}" opens ${to.path} instead of ${right.path}`,
          });
        if (
          sw === 'other' ||
          (sw === 'tag' && l.text && namesLanguage(l.text, lang, p.is) === 'other')
        )
          raw.push({
            rule: 'language-name',
            ...at,
            message: `the switch says "${l.text}" for ${englishName(lang)}`,
          });
        continue;
      }
      const right = to.page && twin(to.page, p.is);
      raw.push({
        rule: 'link-leaves-language',
        ...at,
        message:
          `${l.form ? 'a form sends to' : `"${l.text || '(no text)'}" opens`} ${to.path}, in ${englishName(lang)}` +
          (right
            ? `; it should open ${right.path}`
            : `; that page has no version in ${englishName(p.is)}`),
      });
    }
  for (const [file, by] of files)
    if (by.size > 1)
      raw.push({
        rule: 'shared-file',
        page: [...by.values()][0],
        target: file,
        message: `linked from pages in ${[...by.keys()].map(englishName).join(' and ')}`,
      });
}

function checkTexts({ site, pages, langs, source, twin, raw, look }) {
  const written = new Map(); // text -> the languages whose pages hold it
  for (const p of pages)
    for (const t of p.texts)
      if (!t.lang) {
        if (!written.has(t.text)) written.set(t.text, new Set());
        written.get(t.text).add(p.is);
      }
  for (const p of pages)
    for (const l of p.links)
      if (l.text && !l.form && !l.part) {
        if (!written.has(l.text)) written.set(l.text, new Set());
        written.get(l.text).add(p.is);
      }
  const siteNames = [...new Set(pages.map((p) => p.metas['og:site_name']).filter(Boolean))];
  const judged = new Map();
  const judge = (text, is) => {
    const id = is + '\n' + text;
    if (!judged.has(id)) judged.set(id, verdict(text, is));
    return judged.get(id);
  };
  function verdict(text, is) {
    const others = [...langs].filter((k) => k !== is);
    const bare = siteNames.reduce((s, n) => s.split(n).join(' '), text);
    const key = foreignTo(bare, is, others);
    if (key) return { rule: 'untranslated-text', key };
    const date = foreignDate(bare, is, others);
    if (date) return { rule: 'foreign-date', key: date.key, date: date.date };
    // The same words on a page in the site's first language: the translation was forgotten.
    const twin =
      is === source
        ? null
        : [source, ...others.filter((k) => k.split('-')[0] === is.split('-')[0])].find((k) =>
            written.get(text)?.has(k),
          );
    const same = twin && sameText(bare, is, twin);
    return same
      ? {
          rule: same === 'error' ? 'untranslated-text' : same === 'warn' ? 'similar-text' : 'look',
          key: twin,
        }
      : null;
  }

  for (const p of pages) {
    inTime(site);
    const found = [],
      seen = new Set(),
      marked = new Map();
    let total = 0,
      foreign = 0,
      copied = false;
    const names = (text) =>
      [...langs].some((k) => ['own', 'code'].includes(namesLanguage(text, k, p.is)));
    const labels = p.links
      .filter((l) => l.text && !l.form)
      .map((l) => {
        const to = follow(site, p, l.href),
          lang = to?.page?.is;
        return {
          text: l.text,
          lang: l.part,
          part: l.part,
          control: true,
          frame: true,
          where: 'a',
          isSwitch: !!lang && lang !== p.is && !!switchTo(l, lang, p.is, twin.has(p, to.page)),
        };
      });
    const switches = new Set(labels.filter((l) => l.isSwitch).map((l) => l.text));
    for (const t of [...p.texts, ...labels]) {
      if (seen.has(t.text) || switches.has(t.text) || names(t.text)) continue;
      const own = t.lang && langKey(t.lang);
      // Text marked as another language is a quote, a title or a part of its own, unless it is a control the visitor has to use.
      if (own && own !== p.is && !(t.control && langs.has(own) && !(t.part && p.inside.has(own)))) {
        if (t.part && langs.has(own) && !p.inside.has(own)) {
          marked.set(own, (marked.get(own) || 0) + t.text.length);
          if (/^h[12]$/.test(t.where) && written.get(t.text)?.has(own)) copied = true;
        }
        continue;
      }
      seen.add(t.text);
      let v = own && own !== p.is ? { rule: 'untranslated-text', key: own } : judge(t.text, p.is);
      // The same English words on a button or a menu are not a name: names there keep their capitals.
      if (v?.rule === 'similar-text' && t.control && v.key === 'en' && !hasOwnWords(t.text, p.is))
        v = { ...v, rule: 'untranslated-text' };
      if (t.where !== 'a') {
        total += t.text.length;
        if (v?.rule === 'untranslated-text') foreign += t.text.length;
      }
      if (v?.rule === 'look') {
        look.add(t.text);
        continue;
      }
      if (v)
        found.push({
          rule: v.rule,
          page: p.path,
          language: p.is,
          text: t.text,
          message: v.date
            ? `"${v.date}" is written in ${englishName(v.key)}`
            : `${t.where}: "${t.text.length > 110 ? t.text.slice(0, 110) + '…' : t.text}" ${v.rule === 'similar-text' ? `is the same in ${englishName(v.key)}` : `is in ${englishName(v.key)}`}`,
          key: v.key,
        });
    }
    // Showing the original page under a translated menu, marked with its own lang, is honest but not a translation.
    const [kept, size] = [...marked].sort((a, b) => b[1] - a[1])[0] || [null, 0];
    if (
      copied ||
      (total + size >= 80 &&
        ((foreign + size) / (total + size) > 0.6 || size / (total + size) > 0.35))
    ) {
      const key = foreign > size ? found.find((f) => f.rule === 'untranslated-text').key : kept;
      raw.push({
        rule: 'page-not-translated',
        page: p.path,
        language: p.is,
        message: `should be in ${englishName(p.is)}, but most of its text, or a large part marked as such, is in ${englishName(key)}`,
      });
      raw.push(...found.filter((f) => f.rule !== 'untranslated-text'));
    } else raw.push(...found);
  }
}

// ---------------------------------------------------------------- telling people

const errors = (r) => r.findings.filter((f) => f.severity === 'error');
export const failed = (r) => errors(r).length > 0;

/** What no check of files can tell. Shown whenever a site has several languages. */
export const LIMITS =
  'Not seen here: text that a script adds or swaps in (form messages, menus, widgets), words inside pictures, video and PDF files, text in structured data or in links that start a message, pages a server makes, and whether a translation is good. Open each language in a browser at phone size, use the forms and the error page, and have a person who speaks the language read it.';

// Rules that are read best as one line for each language, with every page it concerns.
const LACKS = {
  'missing-page': (l) => `${l} is missing`,
  'unlinked-page': (l) => `${l} is missing`,
  'no-switch': (l) => `No link to ${l} on`,
  'no-alternate': (l) => `No hreflang to ${l} on`,
};

/** Findings that are the same on many pages are said once, with the pages. */
export function report(r, { max = 12, name = r.dir } = {}) {
  const lines = [],
    list = (paths, n) =>
      paths.slice(0, n).join(', ') + (paths.length > n ? ` and ${paths.length - n} more` : '');
  if (r.unchecked)
    return `language-audit: NOT CHECKED. ${r.unchecked}\nOpen every page in each language in a browser and look for text that stays in the other one.`;
  if (r.languages.length < 2)
    return `language-audit: ${name} has one language (${r.pages} pages). Nothing to check.`;
  lines.push(
    `language-audit: ${name}, ${r.pages} pages, ${r.languages.map((k) => `${englishName(k)} (${k})`).join(', ')}`,
  );
  for (const severity of ['error', 'warn']) {
    const rules = new Map();
    for (const f of r.findings.filter((f) => f.severity === severity)) {
      if (!rules.has(f.rule)) rules.set(f.rule, new Map());
      const id =
        f.rule in LACKS
          ? f.language
          : ['switch-target', 'broken-alternate'].includes(f.rule)
            ? f.page + f.message
            : f.message;
      const same = rules.get(f.rule);
      if (!same.has(id)) same.set(id, { f, pages: [] });
      if (!same.get(id).pages.includes(f.page)) same.get(id).pages.push(f.page);
    }
    for (const [rule, same] of rules) {
      lines.push(`\n${severity === 'error' ? 'FAIL' : 'warn'} ${rule}: ${RULES[rule]}`);
      for (const { f, pages } of [...same.values()].slice(0, max)) {
        if (rule in LACKS)
          lines.push(
            `  ${LACKS[rule](englishName(f.language))} ${pages.length} page${pages.length > 1 ? 's' : ''}: ${list(pages, max)}`,
          );
        else lines.push(`  ${list(pages, 3)}: ${f.message}`);
      }
      if (same.size > max) lines.push(`  and ${same.size - max} more (--json lists them all)`);
    }
  }
  lines.push('');
  for (const f of r.allowed.slice(0, max))
    lines.push(`allowed: ${f.rule} on ${f.page}, ${f.reason}`);
  for (const e of r.unused) lines.push(`unused exception: ${JSON.stringify(e)}. Remove it.`);
  lines.push(...r.notes, LIMITS);
  const bad = errors(r).length;
  lines.push(
    bad
      ? `\nFAILED: ${bad} problem${bad > 1 ? 's' : ''}. A site is offered in a language only when all of it is in that language.`
      : `\nPASSED${r.findings.length ? ` with ${r.findings.length} warning${r.findings.length > 1 ? 's' : ''}` : ''}${r.unseen?.length ? ' for the pages that are files here' : ''}: every page exists in every language, and no text left in the wrong one was found.`,
  );
  return lines.join('\n');
}

const newest = (paths) =>
  Math.max(
    0,
    ...paths.map((p) => {
      try {
        return statSync(p).mtimeMs;
      } catch {
        return 0;
      }
    }),
  );

/**
 * For the hook and the gates: checks a project, wherever its pages are.
 * { state: "none" | "unbuilt" | "stale" | "unchecked" | "failed" | "passed", text, site }
 * `changed` (paths) tells whether the built pages are older than the work; `seconds` is how long it may take.
 */
export function auditProject(
  root,
  { site: given, changed = [], max = 6, seconds = Infinity } = {},
) {
  const until = Date.now() + seconds * 1000,
    options = { changed, max, until };
  if (given) {
    const dir = resolve(root, given);
    if (!htmlFiles(dir).length)
      return {
        state: 'failed',
        text: `There are no finished pages in "${given}", the folder that the settings name for the language check.`,
        findings: [],
      };
    return auditFolder(root, { dir, built: true }, options);
  }
  const order = ['failed', 'unchecked', 'stale', 'unbuilt', 'passed', 'none'];
  const all = projectsIn(root)
    .map((project) => {
      const site = findSite(project);
      if (site) return auditFolder(project, site, options, root);
      return looksMultilingual(project)
        ? {
            state: 'unbuilt',
            text: 'The source offers several languages, but there is no built site to check.',
          }
        : { state: 'none', text: '' };
    })
    .sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state));
  // A repo with several sites: every one that fails is told.
  const bad = all.filter((r) => r.state === 'failed');
  return bad.length > 1
    ? {
        ...bad[0],
        text: bad.map((r) => r.text).join('\n\n'),
        findings: bad.flatMap((r) => r.findings),
      }
    : all[0];
}
function auditFolder(project, site, { changed, max, until }, root = project) {
  const name = slash(relative(root, site.dir)) || basename(root),
    old = site.built && isOlder(site.dir, changed);
  const allowlist = readAllowlist(findAllowlist(project) || findAllowlist(root));
  let result;
  try {
    result = auditSite(site.dir, { allowlist, until });
  } catch (e) {
    if (e instanceof TooSlow)
      return {
        state: 'unchecked',
        text: `The site in ${name} is too large to check at the end of a turn, so its languages were NOT CHECKED. Run the check by hand.`,
        site,
      };
    throw e;
  }
  if (result.languages.length < 2 && !result.unchecked) {
    if (!looksMultilingual(project)) return { state: 'none', text: '', site };
    if (old)
      return {
        state: 'stale',
        text: `The built pages in ${name} are older than the last edit.`,
        site,
      };
    result.unchecked = `The source offers several languages, but the finished pages in ${name} hold only one. The others are put in by a script or a server, so nothing was checked.`;
  }
  if (result.unchecked) return { state: 'unchecked', text: report(result, { name }), site };
  if (old)
    return {
      state: 'stale',
      text: `The built pages in ${name} are older than the last edit.`,
      site,
    };
  return {
    state: failed(result) ? 'failed' : 'passed',
    text: report(result, { name, max }),
    site,
    result,
    findings: errors(result).map((f) => ({ ...f, site: name })),
  };
}
/** A deleted file leaves its time on the folder it was in. */
const lastTouched = (p) => {
  let d = p;
  for (let i = 0; i < 40 && !existsSync(d); i++) d = dirname(d);
  return d;
};
const isOlder = (dir, changed) =>
  changed.length > 0 && newest(htmlFiles(dir).slice(0, 500)) < newest(changed.map(lastTouched));
export const projectOf = (dir) => {
  let d = resolve(dir);
  for (let i = 0; i < 40; i++) {
    if (existsSync(join(d, '.git')) || existsSync(join(d, '.quality-gates'))) return d;
    const up = dirname(d);
    if (up === d) break;
    d = up;
  }
  return resolve(dir);
};
