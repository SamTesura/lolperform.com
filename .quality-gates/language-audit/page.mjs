// Reads one HTML file into what language-audit needs: its language, its texts, its links and its head. A small
// tolerant reader, not a browser: it runs no scripts, applies no CSS and never fails on bad markup.

import { isCode } from './languages.mjs';

const VOID = new Set(
  'area base br col embed hr img input link meta param source track wbr'.split(' '),
);
// Elements that sit inside a sentence. Everything else starts a new text.
const INLINE = new Set(
  'a abbr b bdi bdo br cite code data dfn em font i kbd mark q s samp small span strong sub sup time u var wbr'.split(
    ' ',
  ),
);
const SKIP = new Set('code pre kbd samp var'.split(' '));
// A `lang` attribute explains a quote or a title in another language. It doesn't excuse a control.
const CONTROL = new Set('a nav button label form select option summary legend'.split(' '));
const FRAME = new Set(
  'nav footer header button label form select option summary legend a h1 h2 h3 h4 h5 h6 th figcaption'.split(
    ' ',
  ),
);
// Elements whose `lang` marks a quote or a title. On others it marks a part of the page: one 404 page can hold a part
// for each language.
const QUOTE = new Set('q cite blockquote'.split(' '));
const DEEPEST = 300; // far more than real pages use; keeps broken markup from slowing the reader down
const BLOCK_ENDS_P =
  /^(address|article|aside|blockquote|div|dl|fieldset|figure|footer|form|h[1-6]|header|hr|main|nav|ol|p|pre|section|table|ul)$/;
const SIBLING = {
  li: ['li'],
  option: ['option'],
  dt: ['dt', 'dd'],
  dd: ['dt', 'dd'],
  tr: ['tr', 'td', 'th'],
  td: ['td', 'th'],
  th: ['td', 'th'],
};
const HOLDS = /^(ul|ol|menu|select|datalist|optgroup|dl|table|tbody|thead|tfoot)$/;
const META_TEXT =
  /^(description|og:title|og:description|og:image:alt|twitter:title|twitter:description|twitter:image:alt)$/i;

const NAMED = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  copy: '©',
  reg: '®',
  trade: '™',
  hellip: '…',
  mdash: '—',
  ndash: '–',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  laquo: '«',
  raquo: '»',
  middot: '·',
  bull: '•',
  larr: '←',
  rarr: '→',
  iquest: '¿',
  iexcl: '¡',
  aacute: 'á',
  eacute: 'é',
  iacute: 'í',
  oacute: 'ó',
  uacute: 'ú',
  ntilde: 'ñ',
  uuml: 'ü',
  ouml: 'ö',
  auml: 'ä',
  szlig: 'ß',
  agrave: 'à',
  egrave: 'è',
  ograve: 'ò',
  ugrave: 'ù',
  igrave: 'ì',
  acirc: 'â',
  ecirc: 'ê',
  icirc: 'î',
  ocirc: 'ô',
  ucirc: 'û',
  ccedil: 'ç',
  atilde: 'ã',
  otilde: 'õ',
  Aacute: 'Á',
  Eacute: 'É',
  Iacute: 'Í',
  Oacute: 'Ó',
  Uacute: 'Ú',
  Ntilde: 'Ñ',
  Uuml: 'Ü',
  Ouml: 'Ö',
  Auml: 'Ä',
  Ccedil: 'Ç',
  Agrave: 'À',
  Egrave: 'È',
};
export const decode = (s) =>
  s.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|([a-z]{2,8}));?/gi, (all, hex, dec, name) => {
    if (name) return NAMED[name] ?? all;
    try {
      return String.fromCodePoint(hex ? parseInt(hex, 16) : Number(dec));
    } catch {
      return all;
    }
  });
const tidy = (s) =>
  decode(s)
    .replace(/[\u200b\u200e\u200f\u00ad]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

function attributes(html, from) {
  const attrs = {},
    re = /[\s/]*([^\s=>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/y;
  let i = from;
  for (;;) {
    re.lastIndex = i;
    const m = re.exec(html);
    if (!m) break;
    const name = m[1].toLowerCase();
    if (!(name in attrs)) attrs[name] = decode(m[2] ?? m[3] ?? m[4] ?? '');
    i = re.lastIndex;
  }
  const end = html.indexOf('>', i);
  return { attrs, end: end < 0 ? html.length : end + 1 };
}

/** { isPage, lang, dir, title, metas, alternates, canonical, refresh, texts, links, languageMarks } */
export function readPage(html) {
  const page = {
    isPage: /<(html|body|title)[\s>]/i.test(html),
    lang: null,
    dir: null,
    metas: {},
    alternates: [],
    canonical: null,
    refresh: null,
    texts: [],
    links: [],
    languageMarks: [],
    i18n: 0,
    swaps: [],
  };
  const stack = [];
  let selects = 0;
  // `beside` is the part of the text that is not in a link: a row of links is no sentence, and each link is read alone.
  let buffer = '',
    beside = '',
    link = null;
  const top = () =>
    stack[stack.length - 1] || {
      tag: '',
      lang: null,
      part: null,
      control: false,
      frame: false,
      skip: false,
    };
  const add = (raw, where, at = top()) => {
    const text = tidy(raw);
    if (text && !at.skip && /\p{L}/u.test(text))
      page.texts.push({
        text,
        where,
        lang: at.lang,
        part: at.part,
        control: at.control,
        frame: at.frame,
      });
  };
  const flush = () => {
    if (/\p{L}/u.test(beside) || (stack.some((s) => s.tag === 'a') && !link))
      add(buffer, top().tag || 'body');
    buffer = beside = '';
  };
  const closeLink = () => {
    if (link) {
      // A flag or an icon alone says nothing: then its description is the text.
      link.text = tidy(link.text);
      if (!/[\p{L}\p{N}]/u.test(link.text)) link.text = link.label;
      page.links.push(link);
      link = null;
    }
  };
  const pop = () => {
    const el = stack.at(-1);
    if (el.breaks) flush();
    stack.pop();
    if (el.tag === 'a') closeLink();
    if (el.mark) {
      el.mark.text = tidy(el.mark.text);
      if (el.mark.text) page.languageMarks.push(el.mark);
    }
  };
  const popTo = (tags, stop) => {
    for (let k = stack.length - 1; k >= 0; k--) {
      if (tags.includes(stack[k].tag)) {
        while (stack.length > k) pop();
        return;
      }
      if (stop?.test(stack[k].tag)) return;
    }
  };

  function open(tag, attrs, selfClosed) {
    if (tag === 'html') {
      page.lang ??= attrs.lang ?? null;
      page.dir ??= attrs.dir ?? null;
      return;
    }
    if (tag === 'body') {
      page.dir = attrs.dir || page.dir;
      if (attrs.lang) page.lang ??= attrs.lang;
      return;
    }
    if (BLOCK_ENDS_P.test(tag)) popTo(['p'], /^(button|li|td|th|div|section|a)$/);
    if (SIBLING[tag]) popTo(SIBLING[tag], HOLDS);
    const up = top();
    const breaks =
      !INLINE.has(tag) || !!attrs.lang || !!attrs.translate || (tag === 'a' && up.control);
    if (breaks) flush();
    const at = {
      tag,
      breaks,
      lang: attrs.lang ? attrs.lang : up.lang,
      part:
        attrs.lang && !INLINE.has(tag) && !QUOTE.has(tag) && !CONTROL.has(tag) && !up.control
          ? attrs.lang
          : up.part,
      skip: up.skip || SKIP.has(tag) || /^no$/i.test(attrs.translate || ''),
      control: up.control || CONTROL.has(tag),
      frame: up.frame || FRAME.has(tag),
    };
    head(tag, attrs);
    for (const name of ['alt', 'aria-label', 'aria-description', 'placeholder', 'title'])
      if (attrs[name]) add(attrs[name], `${tag} ${name}`, at);
    if (tag === 'input' && /^(submit|button|reset)$/i.test(attrs.type || '') && attrs.value)
      add(attrs.value, 'button', { ...at, control: true, frame: true });
    if (tag === 'br') say(' ');
    if (link && attrs.alt) link.text += ` ${attrs.alt} `;
    // Other ways to send a visitor on: a form, the address a form service returns to, a button with a script.
    const sends =
      tag === 'form'
        ? attrs.action
        : tag === 'input' &&
            /^(_?next|_?redirect(_?to|_?url)?|return_?(to|url))$/i.test(attrs.name || '')
          ? attrs.value
          : (attrs.onclick || '').match(/location(?:\.href)?\s*=\s*['"]([^'"]+)['"]/)?.[1];
    if (sends)
      page.links.push({ href: sends, text: '', label: '', form: true, part: up.part, tag });
    switcher(tag, attrs, at, up);
    if (tag === 'a' || tag === 'area') {
      closeLink();
      link = {
        href: attrs.href ?? null,
        hreflang: attrs.hreflang || null,
        label: tidy(attrs['aria-label'] || attrs.title || ''),
        text: '',
        part: up.part,
        tag,
      };
      if (tag === 'area') {
        link.text = attrs.alt || '';
        closeLink();
      }
    }
    if (!VOID.has(tag) && !selfClosed && stack.length < DEEPEST) stack.push(at);
  }
  /** Notes controls that may switch the language by script: buttons, menus, and elements that carry a language code. */
  function switcher(tag, attrs, at, up) {
    if (up.skip || at.skip) return;
    if (tag === 'form') at.form = true;
    if (tag === 'select')
      at.select = {
        id: ++selects,
        asks:
          !!attrs.name &&
          !attrs.onchange &&
          !/lang|locale|i18n|idioma/i.test(`${attrs.id || ''} ${attrs.class || ''}`),
      };
    if (attrs['data-i18n'] || attrs['data-i18n-key']) page.i18n++;
    // Both texts on one element: <p data-en="Hello" data-es="Hola">
    const both = Object.keys(attrs).filter(
      (k) => /^data-[a-z]{2}$/.test(k) && /\p{L}{2}/u.test(attrs[k]) && isCode(k.slice(5)),
    );
    if (both.length > 1) page.swaps.push(both.map((k) => k.slice(5)));
    const code =
      attrs['data-lang'] ||
      attrs['data-language'] ||
      attrs['data-locale'] ||
      attrs['data-set-lang'];
    const select = stack.findLast((s) => s.select)?.select;
    const acts =
      tag === 'button' ||
      (tag !== 'a' &&
        tag !== 'input' &&
        (/^(button|menuitem|option|tab)$/.test(attrs.role || '') || !!attrs.onclick));
    if (!acts && !(tag === 'option' && select) && !code) return;
    const about = `${attrs.id || ''} ${attrs.class || ''} ${attrs.name || ''}`;
    at.mark = {
      tag,
      text: attrs['aria-label'] || '',
      code: code || '',
      select,
      menu:
        !!code ||
        /lang|locale|i18n|idioma/i.test(about) ||
        stack.some((s) => /^(nav|header|footer)$/.test(s.tag)),
    };
  }
  function head(tag, attrs) {
    const rel = (attrs.rel || '').toLowerCase();
    if (tag === 'link' && attrs.href && /\bcanonical\b/.test(rel)) page.canonical = attrs.href;
    if (tag === 'link' && attrs.href && /\balternate\b/.test(rel) && attrs.hreflang)
      page.alternates.push({ hreflang: attrs.hreflang, href: attrs.href });
    if (tag !== 'meta') return;
    if (/^refresh$/i.test(attrs['http-equiv'] || '') && /url\s*=/i.test(attrs.content || ''))
      page.refresh = attrs.content.match(/url\s*=\s*['"]?([^'"\s]+)/i)?.[1] || '';
    const name = (attrs.property || attrs.name || '').toLowerCase();
    if (!name || !attrs.content) return;
    page.metas[name] ??= attrs.content;
    if (META_TEXT.test(name))
      add(attrs.content, `meta ${name}`, {
        lang: null,
        part: null,
        control: true,
        frame: true,
        skip: false,
      });
  }

  const TAG = /<(\/?)([a-z][^\s/>]*)/iy;
  for (let i = 0; i < html.length;) {
    const lt = html.indexOf('<', i),
      stop = lt < 0 ? html.length : lt;
    if (stop > i) say(html.slice(i, stop));
    if (lt < 0) break;
    if (html.startsWith('<!--', lt)) {
      const e = html.indexOf('-->', lt + 4);
      i = e < 0 ? html.length : e + 3;
      continue;
    }
    if (/[!?]/.test(html[lt + 1] || '')) {
      const e = html.indexOf('>', lt);
      i = e < 0 ? html.length : e + 1;
      continue;
    }
    TAG.lastIndex = lt;
    const m = TAG.exec(html);
    if (!m) {
      say('<');
      i = lt + 1;
      continue;
    }
    const tag = m[2].toLowerCase(),
      { attrs, end } = attributes(html, TAG.lastIndex);
    i = end;
    if (m[1]) {
      if (!INLINE.has(tag)) flush();
      popTo([tag]);
      continue;
    }
    if (
      tag === 'script' ||
      tag === 'style' ||
      tag === 'textarea' ||
      (tag === 'title' && !stack.some((s) => s.tag === 'svg'))
    ) {
      open(tag, attrs, true);
      const close = new RegExp(`</${tag}[\\s>]`, 'gi');
      close.lastIndex = end;
      const c = close.exec(html),
        text = html.slice(end, c ? c.index : html.length);
      if (tag === 'title' && !page.title) {
        page.title = tidy(text);
        add(text, 'title', { lang: null, part: null, control: true, frame: true, skip: false });
      }
      const gt = c ? html.indexOf('>', c.index) : -1;
      i = gt < 0 ? html.length : gt + 1;
      continue;
    }
    open(tag, attrs, html[end - 2] === '/' && stack.some((s) => /^(svg|math)$/.test(s.tag)));
  }
  while (stack.length) pop();
  flush();
  closeLink();
  return page;

  function say(text) {
    const at = top();
    if (!at.skip) {
      buffer += text;
      if (!link) beside += text;
    }
    if (link) link.text += text;
    const marked = stack.findLast((s) => s.mark);
    if (marked) marked.mark.text += text;
  }
}
