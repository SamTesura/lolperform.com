// What language-audit knows about languages: tags, scripts, names, and how to tell that a text is not in the
// language it should be in. Names and scripts come from Node's own Intl data, so any language works. The word
// lists below only help tell languages apart that share an alphabet; add a line to teach it another one.

const cache = (fn) => {
  const seen = new Map();
  return (k) => {
    if (!seen.has(k)) seen.set(k, fn(k));
    return seen.get(k);
  };
};

/** "es-MX" -> "es", "zh-TW" -> "zh-Hant", "sr-Latn" -> "sr-Latn"; null when it names no language. */
export const langKey = cache((tag) => {
  try {
    const loc = new Intl.Locale(String(tag).trim().replace(/_/g, '-'));
    if (/^(und|mul|zxx|mis|x)$/.test(loc.language)) return null;
    if (loc.language === 'no') return 'nb'; // "no" and "nb" are the same written Norwegian
    const script = loc.maximize().script,
      usual = new Intl.Locale(loc.language).maximize().script;
    return !script || script === usual ? loc.language : `${loc.language}-${script}`;
  } catch {
    return null;
  }
});

const namesOf = cache((inLang) => {
  const names = new Intl.DisplayNames([inLang], { type: 'language', fallback: 'none' });
  return cache((key) => {
    try {
      return names.of(key) || '';
    } catch {
      return '';
    }
  });
});
const nameIn = (key, inLang) => {
  try {
    return namesOf(inLang)(key);
  } catch {
    return '';
  }
};
export const englishName = cache((key) => nameIn(key, 'en') || key);

/** A folder or file ending such as "es" or "zh-hant" that is a real language code. */
export const isCode = cache(
  (s) =>
    /^[a-z]{2,3}([-_][a-z0-9]{2,8})*$/i.test(s) &&
    !!langKey(s) &&
    !!nameIn(langKey(s).split('-')[0], 'en'),
);

// Names people really put on a language switch where Node's own name differs or is missing.
const OWN_NAMES = {
  es: ['español', 'castellano'],
  nb: ['norsk', 'norsk bokmål', 'bokmål'],
  sr: ['српски', 'srpski'],
  'sr-Latn': ['srpski'],
  yo: ['yorùbá'],
  ht: ['kreyòl ayisyen', 'kreyòl', 'kreyol'],
  fil: ['tagalog', 'filipino'],
  id: ['bahasa indonesia'],
  zh: ['中文', '简体中文', '简体', '汉语', '中', '简'],
  'zh-Hant': ['繁體中文', '繁體', '中文（繁體）', '繁中', '繁'],
  pa: ['ਪੰਜਾਬੀ'],
  yi: ['ייִדיש', 'יידיש', 'אידיש'],
  fa: ['فارسی'],
  ku: ['kurdî'],
  ps: ['پښتو'],
  uz: ["o'zbekcha", "o'zbek"],
};
const ENGLISH_TOO = { bn: 'bengali', fil: 'tagalog', fa: 'farsi', zh: 'mandarin', ht: 'creole' };
const CODES_TOO = {
  es: ['esp'],
  en: ['eng'],
  fr: ['fra'],
  zh: ['cn', 'chn'],
  'zh-Hant': ['tw', 'hk'],
  ja: ['jp'],
  ko: ['kr'],
  uk: ['ua', 'укр'],
  ru: ['рус'],
};
// What may stand beside the name on a switch: "Read in English", "Versión en español".
const BESIDE = new Set(
  'read view see switch change to in this page site version language also available the en ver leer versión version cambiar a al idioma esta página pagina sitio también tambien disponible lire voir cette aussi em esta página ler auf diese seite in lingua li nan'.split(
    ' ',
  ),
);
// Emoji, flags, arrows and brackets around a label are decoration.
const plain = (s) =>
  s
    .toLowerCase()
    .replace(/[’ʻ`‘]/g, "'")
    .replace(/[^\p{L}\p{M}\p{N}\s'()（）-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
export const ownNames = cache((key) => {
  const own = nameIn(key, key),
    real = new Intl.DisplayNames([key], { type: 'language' }).resolvedOptions().locale;
  // Without data for a language, Node answers in English: that is not its own name. "Indonesia" is a country too.
  const known = langKey(real) === key && own && key !== 'id' ? [own] : [];
  return [...new Set([...(OWN_NAMES[key] || []), ...known].map(plain))].sort(
    (a, b) => b.length - a.length,
  );
});

/** The text without a name in it, or null when the name isn't there as a word of its own. */
function without(text, name) {
  const at = text.indexOf(name);
  if (at < 0) return null;
  const unspaced = /^[\p{Script=Han}]+$/u.test(name);
  if (
    !unspaced &&
    (/[\p{L}\p{M}]/u.test(text[at - 1] || ' ') ||
      /[\p{L}\p{M}]/u.test(text[at + name.length] || ' '))
  )
    return null;
  return (text.slice(0, at) + ' ' + text.slice(at + name.length))
    .replace(/\([^)]*\)|（[^）]*）/g, ' ')
    .replace(/[()（）-]/g, ' ')
    .trim();
}
const onlyBeside = (rest) => !rest || rest.split(/\s+/).every((w) => BESIDE.has(w));
/**
 * How a label names a language: "own" (Español), "code" (ES) or "other" (Spanish on an English page). Only a label
 * that says no more than that counts: "Spanish classes" is a page about something, not a switch. `loose` also takes a
 * whole sentence with the language's own name, for a link already known to open this page in that language.
 */
export function namesLanguage(label, key, pageKey, { loose = false } = {}) {
  if (label.length > (loose ? 300 : 80)) return null;
  // The same few labels are on every page.
  const id = `${key} ${pageKey} ${loose} ${label}`;
  if (named.size > 100_000) named.clear();
  if (!named.has(id)) named.set(id, readLabel(label, key, pageKey, loose));
  return named.get(id);
}
const named = new Map();
function readLabel(label, key, pageKey, loose) {
  const text = plain(label);
  if (!text) return null;
  for (const n of ownNames(key)) {
    const rest = without(text, n);
    if (rest !== null && (loose || onlyBeside(rest))) return 'own';
  }
  if ((isCode(text) && langKey(text) === key) || CODES_TOO[key]?.includes(text)) return 'code';
  for (const n of [nameIn(key, 'en'), ENGLISH_TOO[key], pageKey && nameIn(key, pageKey)]
    .filter(Boolean)
    .map(plain)) {
    const rest = without(text, n);
    if (rest !== null && onlyBeside(rest)) return 'other';
  }
  return null;
}

// ---------------------------------------------------------------- scripts

const PARTS = {
  Hans: ['Hani', 'Bopo'],
  Hant: ['Hani', 'Bopo'],
  Jpan: ['Hani', 'Hira', 'Kana'],
  Kore: ['Hang', 'Hani'],
};
const scriptOf = cache((key) => new Intl.Locale(key).maximize().script || 'Latn');
const lettersOf = cache((script) => {
  try {
    return new RegExp(
      `[${(PARTS[script] || [script]).map((s) => `\\p{Script=${s}}`).join('')}]`,
      'gu',
    );
  } catch {
    return /\p{L}/gu;
  }
});
const RTL = new Set(['Arab', 'Hebr', 'Syrc', 'Thaa', 'Nkoo', 'Adlm', 'Rohg', 'Mand', 'Samr']);
export const isRtl = (key) => RTL.has(scriptOf(key));
const count = (text, re) => (text.match(re) || []).length;
const inScriptOf = (text, key) => count(text, lettersOf(scriptOf(key)));

// ---------------------------------------------------------------- words

const list = (s) => new Set(s.split(' '));
export const WORDS = {
  en: list(
    'the of and to is are was were you your our we they their this that these those with for from have has had will would can what how why when where who which not but be been by or an it its at on in as if more about into than then there here all any do does us his her him she he between only other some every each also just over after before while through most many please because since during',
  ),
  es: list(
    'el la los las de del y que en un una unos unas es son está están fue con para por como más pero sus su se lo al no sí cuando donde qué cómo quién nuestro nuestra nuestros nuestras usted ustedes este esta estos estas ese esa hay muy también sin sobre entre desde hasta cada puede',
  ),
  fr: list(
    'le la les des du de et est sont un une que qui dans pour pas plus avec sur au aux ce cette ces nous vous notre nos votre vos il elle ils elles être avoir ou où mais par se sa son ses leur leurs tout tous très sans chez comme aussi peut',
  ),
  pt: list(
    'o a os as do da dos das de e é são um uma uns umas que em no na nos nas com para por como mais mas seu sua seus suas se ao não sim quando onde nosso nossa nossos nossas você vocês este esta isso há muito também sem sobre entre desde até cada pode foi pelo pela',
  ),
  it: list(
    'il lo la gli le di del della dei delle dello e è sono un una uno che in per con come più ma suo sua suoi si al alla ai non quando dove nostro nostra nostri nostre voi questo questa questi queste molto anche senza tra fra ogni può nel nella dal dalla sul sulla ed',
  ),
  de: list(
    'der die das den dem des und ist sind war ein eine einen einem einer nicht mit für von zu zum zur auf im in an als auch wir sie ihr ihre ihren unser unsere unseren es wie was wo wenn aber oder bei nach über aus durch kann können wird werden haben hat sich mehr alle will',
  ),
  nl: list(
    'de het een en van is zijn was met voor op aan in te dat die deze dit niet ook wij we ons onze uw je jouw hoe wat waar wanneer maar of bij naar over uit door kan kunnen wordt worden hebben heeft meer alle er om als',
  ),
  af: list(
    'die is en van het nie wat vir met ons julle hulle hierdie daardie ook maar of by na oor uit deur kan sal word moet meer alle elke waar wanneer hoe om te sy jy jou',
  ),
  da: list(
    'og i at det en den til er som på de med han af for ikke der var et har om vi min havde ham hun nu over da fra du ud sin dem os op man hvor eller hvad skal her alle vil blev kunne ind når være dog noget ville deres efter ned skulle denne dette vores jeres',
  ),
  nb: list(
    'og i at det en den til er som på de med han av for ikke der var et har om vi min hadde ham hun nå over da fra du ut sin dem oss opp man hvor eller hva skal her alle vil ble kunne inn når være noe ville deres etter ned skulle denne dette vår våre deg',
  ),
  sv: list(
    'och i att det en den till är som på de med han av för inte där var ett har om vi min hade honom hon nu över då från du ut sin dem oss upp man vad ska här alla vill blev kunde in när vara något ville deras efter ner skulle denna detta vår våra er eller',
  ),
  ca: list(
    'el la els les de del dels i que en un una uns unes és són està amb per com més però seus seva seu se al als no sí quan on què qui nostre nostra nostres vostre aquest aquesta aquests hi ha molt també sense sobre entre des fins cada pot som a',
  ),
  gl: list(
    'o a os as do da dos das de e é son un unha uns unhas que en no na nos nas con para por como máis pero seu súa seus súas se ao non si cando onde noso nosa nosos nosas vostede este esta hai moi tamén sen sobre entre dende ata cada pode foi',
  ),
  pl: list(
    'i w na z do nie się jest są to że jak dla od po przez o ale lub oraz nasz nasza nasze naszych nas was twój twoje pan pani który która które gdy gdzie co czy może być był była bardzo także ze we przy każdy więcej',
  ),
  ht: list(
    'nou ou yo ak pou nan ki se pa yon sa gen li mwen tout ka fè kijan kisa kote lè oswa men plis sou avèk ansanm sèvis paj lang kominote',
  ),
  vi: list(
    'và của là các những một được cho với trong không có người này để đã khi từ chúng tôi bạn về như tại hoặc nhưng nhiều cũng rất',
  ),
  fil: list(
    'mas ang ng mga sa at ay na para ito hindi kami namin natin ninyo kung ano paano saan may mayroon lahat aming inyong iyong po o pero dahil',
  ),
  tr: list(
    've bir bu için ile de da ne nasıl nerede biz bizim siz sizin çok daha ama veya olarak olan gibi kadar her değil var yok en gün tüm lütfen olmadan sonra önce ya hakkında',
  ),
  id: list(
    'yang dan di ke dari untuk dengan ini itu adalah tidak kami kita anda akan pada atau juga dalam bisa oleh sebagai lebih karena',
  ),
  ro: list(
    'și de la cu pentru în este sunt un o nu ce care din pe mai dar sau noastră nostru noștri noastre dumneavoastră această acest cum unde când foarte fără',
  ),
  sq: list(
    'dhe e të në një për me nga është janë që si ne jonë tonë juaj ju nuk por ose ku kur çfarë shumë më',
  ),
};
// Words a language shares with others. On a page in that language they are no sign of another one.
const ALSO = {
  en: list('a no me per plus son men may care door war pan dan come con die het of tout sin'),
  es: list('a o e u nos si has ha han he hemos me te les mi tu ya solo son era le di in'),
  fr: list('en y a as on es ne si me te même non in elle'),
  it: list('a se su o i ha ho hai no in da me te mi ci vi o'),
  pt: list('en à às te me lhe ha as eu ele ela is'),
  de: list('also just war so da um am man hier in alles'),
  ht: list('la le an a al on en e de lan ni si mete poul'),
  ro: list('are a o am ai ne se în an al in are te va si nu'),
  pl: list('a u o ja my on ten ta te za tak no ma'),
  ca: list('a o ho em et es us li ens son han hem tot'),
  gl: list('a me te lle ti eu era ou hai ten'),
  nl: list('just ze hij zo dan nu al den der u men her'),
  da: list('så mig dig sig jeg kan'),
  nb: list('så meg deg seg jeg kan'),
  sv: list('just så mig dig sig jag kan'),
  af: list('die een in was as so'),
};
// Function words that names use too: "Museum of the City", "School for the Arts".
const IN_NAMES = list(
  'of the and for in at on by to a an or de la las los el del y e et le les des du da do dos di della der die das und von van het',
);
// Enough alone to tell that a phrase of two or three words is English: no other list, name or loan uses them.
const ENGLISH = list(
  'your our we you with from what how why when where this these those that their they which about before after without',
);

// English labels that are not also everyday words of another language.
const LABELS = new Set(
  `about|about us|about me|contact us|contact me|home|home page|our work|our team|our story|our services|who we are|what we do|how it works|how we work|why us|send|send message|send a message|submit|read more|learn more|see more|view more|view all|see all|show more|search|next|previous|back|back to top|go back|back to home|go home|return home|close|closed|open now|close menu|open menu|toggle menu|main menu|skip to content|skip to main content|skip navigation|privacy|privacy policy|privacy notice|terms|terms of use|terms of service|terms and conditions|all rights reserved|get started|get in touch|get a quote|book now|book a call|book a table|book table|book appointment|book an appointment|let's talk|sign in|sign up|sign out|log in|log out|loading|required|optional|thank you|thanks|page not found|not found|follow us|subscribe|buy now|shop now|order online|order now|add to cart|your name|your email|your message|full name|first name|last name|email address|phone|phone number|message|questions|frequently asked questions|key terms|testimonials|pricing|careers|hours|opening hours|business hours|directions|breadcrumb|breadcrumbs|try again|last updated|search results|dark mode|light mode|older posts|newer posts|play video|pause|watch|donate|volunteer|join us|accept all|reject all|cookie settings|step|steps`.split(
    '|',
  ),
);
const SHARED = {
  fr: list('message questions pause'),
  de: list('optional home pause'),
  it: new Set(['privacy', 'privacy policy', 'home', 'donate']),
  nl: list('privacy home'),
  pt: list('home pause'),
  fil: list('home donate'),
  id: list('home'),
  da: list('send pause'),
  nb: list('send pause'),
  nn: list('send pause'),
  af: list('pause'),
  ro: list('home donate'),
  ht: list('home'),
};

/** The text without what reads the same in every language: mail and web addresses, handles, 78th. */
const bareText = (text) =>
  text.replace(
    /\S+@\S+|https?:\/\/\S+|(?<!\S)@\w\S*|(?<![\p{L}\d])(?:[\w-]+\.)+[a-z]{2,}(?:\/\S*)?|\b\d+(?:st|nd|rd|th)\b/giu,
    ' ',
  );
const wordsIn = (text) => text.match(/\p{L}[\p{L}\p{M}'’]*/gu) || [];
const lower = (words) => words.map((w) => w.toLowerCase().replace(/’/g, "'"));
const base = (key) => key.split('-')[0];
const listOf = (key) => WORDS[base(key)] || (base(key) === 'nn' ? WORDS.nb : null);
const latin = (key) => scriptOf(key) === 'Latn';
/** Can function words be used to judge a page in this language? */
export const hasWords = (key) => !latin(key) || !!listOf(key);
const hits = (words, own, page) => [
  ...new Set(
    words.filter(
      (w) => own.has(w) && !(page && (listOf(page)?.has(w) || ALSO[base(page)]?.has(w))),
    ),
  ),
];

/** Does the text hold small words of the page's own language? */
export const hasOwnWords = (text, own) =>
  !!listOf(own) && lower(wordsIn(text)).some((w) => listOf(own).has(w));

/** Is this only the name of something? Names keep capitals and use few small words. */
function looksLikeName(words, found) {
  return (
    found.every((w) => IN_NAMES.has(w)) &&
    words.every((w) => /^\p{Lu}/u.test(w) || IN_NAMES.has(w.toLowerCase()))
  );
}
const UNSPACED =
  /[\p{Script=Han}\p{Script=Hira}\p{Script=Kana}\p{Script=Thai}\p{Script=Khmr}\p{Script=Laoo}\p{Script=Mymr}]/u;
/** Long enough to be read as a sentence or a phrase, in scripts with spaces and without. */
const isPhrase = (text, words) =>
  UNSPACED.test(text) ? count(text, /\p{L}/gu) >= 4 : words.length >= 4;

/**
 * Which other language is this text in? Returns its key, or null when it reads as `own`, is a name, or can't be told.
 * `others` are the site's other languages. English is always tried: it is what templates and widgets leave behind.
 * It has to be sure: a wrong alarm on a correct page is worse than a miss that comparing the pages can still find.
 */
export function foreignTo(raw, own, others) {
  const whole = judge(raw, own, others);
  if (whole) return whole;
  // One sentence left behind in a longer text.
  const parts = raw.split(/(?<=[.!?…؟।])\s+|(?<=[。！？])/u);
  if (parts.length > 1)
    for (const part of parts)
      if (wordsIn(part).length >= 5 || UNSPACED.test(part)) {
        const key = judge(part, own, others);
        if (key) return key;
      }
  return null;
}
function judge(raw, own, others) {
  const text = bareText(raw),
    letters = count(text, /\p{L}/gu);
  if (letters < 2) return null;
  const rest = [...new Set([...others, 'en'])].filter((k) => k !== own && base(k) !== base(own));
  const words = wordsIn(text),
    low = lower(words),
    inOwn = inScriptOf(text, own) / letters;
  // Text in a third script: no words needed to see that it isn't the page's language.
  const other = inOwn < 0.2 && rest.find((k) => !latin(k) && inScriptOf(text, k) / letters > 0.6);
  if (other) return letters >= 3 ? other : null;
  if (!latin(own) && inOwn >= 0.2) return null;
  const label = low.join(' ');
  if (rest.includes('en') && LABELS.has(label) && !SHARED[base(own)]?.has(label)) return 'en';
  // Without a word list for the page's language, a shared word can't be told from a foreign one.
  if (!hasWords(own)) return null;
  const mine = latin(own) ? listOf(own) : null;
  if (!isPhrase(text, words)) {
    if (words.length < 2 || !rest.includes('en') || low.some((w) => mine?.has(w))) return null;
    return low.some((w) => ENGLISH.has(w) && !mine?.has(w)) ? 'en' : null;
  }
  const best = bestOf(low, rest.filter(latin), latin(own) ? own : null);
  if (
    best.found.length < 2 ||
    best.found.length / words.length < 0.15 ||
    looksLikeName(words, best.found)
  )
    return null;
  return best.found.length > 2 * (mine ? hits(low, mine, best.key).length : 0) ? best.key : null;
}
/** The language with the most words of its own in the text. Repeating a word doesn't count twice. */
function bestOf(low, keys, page) {
  let best = { key: null, found: [] };
  for (const key of keys) {
    const found = listOf(key) ? hits(low, listOf(key), page) : [];
    if (found.length > best.found.length) best = { key, found };
  }
  return best;
}

/** The language a longer text is most likely in, out of `keys`; null when unsure. */
export function readsAs(raw, keys) {
  const text = bareText(raw),
    letters = count(text, /\p{L}/gu);
  if (letters < 20) return null;
  const byScript = keys.filter((k) => inScriptOf(text, k) / letters > 0.6);
  if (byScript.length === 1 && !latin(byScript[0])) return byScript[0];
  const low = lower(wordsIn(text)).filter((w) => !IN_NAMES.has(w)),
    known = byScript.filter(listOf);
  // Only words that none of the other languages use.
  const score = known
    .map((k) => [
      k,
      hits(low, listOf(k)).filter(
        (w) => !known.some((o) => o !== k && (listOf(o).has(w) || ALSO[base(o)]?.has(w))),
      ).length,
    ])
    .sort((a, b) => b[1] - a[1]);
  return score.length && score[0][1] >= 3 && score[0][1] > 2 * (score[1]?.[1] ?? 0)
    ? score[0][0]
    : null;
}

/**
 * The same text on this page and on a page in another language: "error" when it is a phrase that should have been
 * translated, "warn" when it may be, "look" for one that is probably a name, null when there is nothing to compare.
 */
export function sameText(raw, own, other) {
  const text = bareText(raw),
    words = wordsIn(text),
    letters = count(text, /\p{L}/gu);
  if (letters < 2) return null;
  // The two ways to write Chinese or Serbian share short texts, but not whole paragraphs.
  if (base(own) === base(other)) return letters >= 30 ? 'warn' : null;
  if (inScriptOf(text, own) === 0) return 'look'; // foreignTo has judged it already
  if (!/\p{Lu}|\p{Ll}/u.test(text))
    return letters >= 12 && (UNSPACED.test(text) || words.length >= 4) ? 'error' : 'warn';
  const small = words.filter((w) => /^\p{Ll}/u.test(w) && !IN_NAMES.has(w)),
    low = lower(words);
  if (/^\s*\d+\s+\p{Lu}/u.test(text) && small.length < 3) return 'look'; // a street address
  const known = listOf(other),
    telling = known ? hits(low, known).some((w) => !IN_NAMES.has(w)) : small.length >= 3;
  if (small.length >= 2 && isPhrase(text, words) && (telling || small.length >= 5)) return 'error';
  return small.length >= 1 && words.length >= 2 ? 'warn' : 'look';
}

// ---------------------------------------------------------------- dates

// Node has no names for these languages and would answer in English.
const DATE_WORDS = {
  ht: {
    months: 'janvye fevriye mas avril me jen jiyè out septanm oktòb novanm desanm'.split(' '),
    days: 'lendi madi mèkredi jedi vandredi samdi dimanch'.split(' '),
  },
};
const datesOf = cache((key) => {
  if (DATE_WORDS[key]) return DATE_WORDS[key];
  const format = (o) => new Intl.DateTimeFormat(key, { timeZone: 'UTC', ...o });
  if (langKey(format({ month: 'long' }).resolvedOptions().locale) !== key) return null;
  const part = (o, type, d) =>
    format(o)
      .formatToParts(d)
      .find((p) => p.type === type)?.value;
  const months = new Set(),
    days = new Set();
  for (let m = 0; m < 12; m++) {
    const d = new Date(Date.UTC(2026, m, 15));
    months
      .add(format({ month: 'long' }).format(d))
      .add(part({ month: 'long', day: 'numeric' }, 'month', d));
    // Short names collide with small words in many languages. In English they keep their capital.
    if (key === 'en') months.add(format({ month: 'short' }).format(d)).add('Sept');
  }
  for (let i = 0; i < 7; i++)
    days.add(part({ weekday: 'long' }, 'weekday', new Date(Date.UTC(2026, 5, 1 + i))));
  const words = (set) => [...set].filter((n) => n && /^\p{L}[\p{L}\p{M}-]{2,}$/u.test(n));
  return { months: words(months), days: words(days) };
});
/** "Nov." and "nov": what a date in this language may use besides the full names. */
const shortMonths = cache((key) => {
  const names = [];
  for (let m = 0; m < 12; m++)
    for (const o of [{ month: 'short' }, { month: 'short', day: 'numeric' }]) {
      names.push(
        new Intl.DateTimeFormat(key, { timeZone: 'UTC', ...o })
          .formatToParts(new Date(Date.UTC(2026, m, 15)))
          .find((p) => p.type === 'month')
          ?.value.replace(/\.$/, '')
          .toLowerCase(),
      );
    }
  return names.filter(Boolean);
});
/** A date or weekday in another language: "December 24, 2026" or "Monday to Friday" on a Spanish page. */
export function foreignDate(raw, own, others) {
  const text = bareText(raw),
    mine = datesOf(own);
  const used = new Set(
    [...(mine?.months || []), ...(mine?.days || []), 'mar'].map((n) => n.toLowerCase()),
  );
  if (mine && !DATE_WORDS[own]) for (const n of shortMonths(own)) used.add(n);
  for (const key of new Set([...others, 'en'])) {
    // Without the page's own names, only English is certain enough.
    if (base(key) === base(own) || !datesOf(key) || (!mine && key !== 'en')) continue;
    const { months, days } = datesOf(key),
      only = (l) => l.filter((n) => !used.has(n.toLowerCase()));
    const month = only(months),
      day = only(days);
    if (month.length && /\d/.test(text)) {
      const name = `(?<![\\p{L}\\p{M}])(?:${month.join('|')})(?![\\p{L}\\p{M}])`;
      const m = text.match(
        new RegExp(
          `\\d{1,4}[\\s.,ºª]*(?:de |of )?${name}|${name}[\\s.,]*\\d{1,4}(?:,?\\s*\\d{4})?`,
          'u',
        ),
      );
      if (m) return { key, date: m[0] };
    }
    if (!day.length) continue;
    // One weekday alone or with "closed", or two with something between. "Black Friday" is a name.
    const found =
      text.match(new RegExp(`(?<![\\p{L}\\p{M}])(?:${day.join('|')})s?(?![\\p{L}\\p{M}])`, 'gu')) ||
      [];
    const plainDay =
      found.length === 1 &&
      lower(wordsIn(text)).every(
        (w) => found[0].toLowerCase() === w || w === 'am' || w === 'pm' || LABELS.has(w),
      );
    if (found.length > 1 || plainDay) return { key, date: found.join(' … ') };
  }
  return null;
}
