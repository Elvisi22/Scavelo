#!/usr/bin/env node
/* Builds the translated copy of every page under /sq/, /it/, /de/, /fr/ and /es/, and rewrites sitemap.xml.
   Run it after changing any English text or language file:   node tools/build-languages.js

   English pages are the source. Each copy is the English page with:
   - every piece of text swapped for its translation from i18n/<code>.js, matched on the exact English text
     (spaces collapsed), the same way the old in-browser translation matched it;
   - the title, description, structured data and accessible labels translated the same way;
   - links to other pages pointed at the same language (or at English, if that page has no copy in it);
   - hreflang links on every copy, the English page included, so search engines show each searcher their language.
   A page can limit its languages with data-langs="en sq" on <html>; an element with data-only-langs="en sq"
   is left out of the other languages. Text with no translation stays in English and is listed at the end.
   No dependencies; needs Node 18 or later. */
const fs = require('fs'), path = require('path'), vm = require('vm'), { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const SITE = 'https://scavelostudio.co.uk';
const LANGS = ['sq', 'it', 'de', 'fr', 'es']; // English is the source
const ALL = ['en', ...LANGS];
const SKIP_DIRS = new Set(['.git', '.claude', 'assets', 'i18n', 'tools', 'node_modules', ...LANGS]);
const ASSET = /^\/(?:assets|i18n)\/|^\/(?:favicon\.ico|og\.png|llms\.txt|sitemap\.xml|robots\.txt)$/;
const ATTRS = ['aria-label', 'placeholder', 'alt', 'title'];
/* Text that is the same in every language (names, and labels in the illustrations): not reported as missing */
const SAME_IN_EVERY_LANGUAGE = new Set(['Scavelo', 'E-commerce', 'Studio', 'SEO', 'CET', 'Staging', 'Docker', 'example.com', 'lumora', 'Aa', 'Inter',
  'SVG · PNG · PDF', 'orders-service', 'OpenAPI 3.1', 'GET', 'POST', 'PATCH', 'DELETE', '/orders', '/orders/{id}', '/orders/{id}/status',
  'Elasticsearch', 'MCP', 'MySQL', 'Terraform', 'Angular', 'I', 'II', 'III', 'IV']);

/* ---- Pages and dictionaries ---- */
function findPages(dir = '') {
  const out = [];
  for (const e of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const rel = dir ? dir + '/' + e.name : e.name;
    if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) out.push(...findPages(rel)); }
    else if (e.name === 'index.html' || rel === 'privacy.html') out.push(rel);
  }
  return out;
}
const urlPath = file => '/' + file.replace(/index\.html$/, '');
const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');

const DICT = {};
for (const code of LANGS) {
  const ctx = { window: {} };
  vm.runInNewContext(read(`i18n/${code}.js`), ctx);
  DICT[code] = ctx.window.SCAVELO_I18N[code];
}

const pages = findPages().sort();
const PAGE_LANGS = new Map(pages.map(f => {
  const m = read(f).match(/<html\b[^>]*\bdata-langs="([^"]*)"/);
  return [urlPath(f), m ? m[1].split(/\s+/).filter(l => ALL.includes(l)) : ALL];
}));
const langUrl = (code, p) => (code === 'en' ? '' : '/' + code) + p;
const hasCopy = (code, p) => (PAGE_LANGS.get(p) || []).includes(code);

/* ---- Text helpers ---- */
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', middot: '·' };
const decode = s => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) =>
  e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : +e.slice(1)) : (ENT[e.toLowerCase()] ?? m));
const encText = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const encAttr = s => encText(s).replace(/"/g, '&quot;');
const norm = s => s.replace(/\s+/g, ' ').trim();

/* Return the end index of the element whose start tag begins at `start`. */
function elementEnd(html, start) {
  const tag = html.slice(start + 1).match(/^[a-z0-9]+/i)[0];
  const re = new RegExp('<(/?)' + tag + '\\b[^>]*>', 'gi');
  re.lastIndex = start; let depth = 0, m;
  while ((m = re.exec(html))) {
    if (m[1]) { if (--depth === 0) return re.lastIndex; } else if (!m[0].endsWith('/>')) depth++;
  }
  throw new Error('unclosed <' + tag + '>');
}

/* Rewrite a link to the same page in `code`, when that page has a copy in it. */
function localLink(href, code) {
  if (!href.startsWith('/') || href.startsWith('//')) return href;
  const p = href.replace(/[?#].*$/, '');
  if (ASSET.test(p) || !PAGE_LANGS.has(p) || !hasCopy(code, p)) return href;
  return langUrl(code, href);
}
function localUrl(url, code) {
  if (!url.startsWith(SITE + '/')) return url;
  const rest = url.slice(SITE.length);
  const p = rest.replace(/[?#].*$/, '');
  if (ASSET.test(p) || !PAGE_LANGS.has(p) || !hasCopy(code, p)) return url;
  return SITE + langUrl(code, rest);
}

/* hreflang links for a page: one per language it exists in, plus x-default (English). */
function hreflangBlock(p) {
  const langs = PAGE_LANGS.get(p);
  return langs.map(l => `<link rel="alternate" hreflang="${l}" href="${SITE}${langUrl(l, p)}">`).join('\n')
    + `\n<link rel="alternate" hreflang="x-default" href="${SITE}${p}">\n`;
}
function withHreflang(html, p) {
  html = html.replace(/<link rel="alternate" hreflang="[^"]*" href="[^"]*">\r?\n/g, '');
  const m = html.match(/<link rel="canonical" href="[^"]*">\r?\n/);
  if (!m) return html;
  return html.replace(m[0], m[0] + hreflangBlock(p));
}

/* ---- Translating one page ---- */
function translatePage(src, file, code) {
  const p = urlPath(file), d = DICT[code], isHome = p === '/', isPrivacy = file === 'privacy.html';
  const strings = isPrivacy ? { ...d.strings, ...(d.privacy && d.privacy.strings) } : d.strings;
  const missing = new Set();
  const translatedProposals = new Set((d.proposals || []).flatMap(x => [x.project, x.problem, x.time, x.price, ...(x.items || [])]).filter(Boolean).map(norm));
  const quiet = en => { const k = norm(en); return (k && strings[k]) || null; };
  const tr = en => {
    const t = quiet(en), k = norm(en);
    if (!t && /[A-Za-z]{2}/.test(k) && !SAME_IN_EVERY_LANGUAGE.has(k) && !/^#[0-9a-f]{6}$/i.test(k) && !translatedProposals.has(k)) missing.add(k);
    return t;
  };
  const titleText = en => (isHome && d.meta ? d.meta.title : isPrivacy && d.privacy ? d.privacy.title : tr(en)) || en;
  const descText = en => (isHome && d.meta ? d.meta.description : tr(en)) || en;

  let html = src;
  // Elements meant only for some languages
  for (let i; (i = html.search(/<[a-z0-9]+\b[^>]*\bdata-only-langs="/i)) >= 0;) {
    const tag = html.slice(i).match(/^<[^>]+>/)[0], langs = tag.match(/data-only-langs="([^"]*)"/)[1].split(/\s+/);
    const end = elementEnd(html, i);
    html = langs.includes(code) ? html.slice(0, i) + tag.replace(/\s*data-only-langs="[^"]*"/, '') + html.slice(i + tag.length)
      : html.slice(0, i).replace(/[ \t]*$/, '') + html.slice(end);
  }
  // Form options keep their English value, so submitted briefs stay in English
  html = html.replace(/<option(?![^>]*\bvalue=)([^>]*)>([^<]*)<\/option>/g, (m, a, t) => `<option value="${encAttr(norm(decode(t)))}"${a}>${t}</option>`);
  // Example proposal fields come from the language file's "proposals" list (same order as the home page)
  const pi = +((html.match(/data-proposal="(\d+)"/) || [])[1] || 0), prop = d.proposals && d.proposals[pi];
  if (prop) html = html.replace(/<(span|ul)([^>]*\bdata-f="(project|problem|time|price|items)"[^>]*)>([\s\S]*?)<\/\1>/g, (m, tag, attrs, f) =>
    prop[f] == null ? m : `<${tag}${attrs}>${f === 'items' ? prop.items.map(x => `<li>${encText(x)}</li>`).join('') : encText(prop[f])}</${tag}>`);

  const out = [];
  let raw = null, inTitle = false;
  for (const tok of html.match(/<!--[\s\S]*?-->|<[^>]+>|[^<]+/g)) {
    if (raw) { // inside <script> or <style>
      if (new RegExp('^</' + raw.tag + '\\s*>', 'i').test(tok)) {
        out.push(raw.ld ? translateLd(raw.body, code, quiet) : raw.body, tok); raw = null;
      } else raw.body += tok;
      continue;
    }
    if (tok.startsWith('<!--')) { out.push(tok); continue; }
    if (tok[0] === '<') {
      let t = tok;
      const name = (t.match(/^<\/?([a-z0-9]+)/i) || [])[1]?.toLowerCase();
      if (name === 'html' && t[1] !== '/') t = t.replace(/\blang="[^"]*"/, `lang="${code}"`);
      if (name === 'title') inTitle = t[1] !== '/';
      if (name === 'meta') {
        const prop = (t.match(/\b(?:name|property)="([^"]*)"/) || [])[1];
        t = t.replace(/\bcontent="([^"]*)"/, (m, v) => {
          const en = decode(v);
          if (prop === 'description' || prop === 'og:description') return `content="${encAttr(descText(en))}"`;
          if (prop === 'og:title') return `content="${encAttr(titleText(en))}"`;
          if (prop === 'og:url') return `content="${localUrl(en, code)}"`;
          return m;
        });
      }
      if (name === 'link' && /\brel="canonical"/.test(t)) t = t.replace(/\bhref="([^"]*)"/, (m, v) => `href="${localUrl(v, code)}"`);
      else if (!(name === 'link' && /\brel="alternate"/.test(t))) t = t.replace(/\bhref="([^"]*)"/, (m, v) => `href="${encAttr(localLink(decode(v), code))}"`);
      for (const a of ATTRS) t = t.replace(new RegExp('\\b' + a + '="([^"]*)"'), (m, v) => { const x = tr(decode(v)); return x ? `${a}="${encAttr(x)}"` : m; });
      out.push(t);
      if (name === 'script' && t[1] !== '/' && !t.endsWith('/>')) {
        raw = { tag: 'script', body: '', ld: /type="application\/ld\+json"/.test(t) };
        if (/\bsrc="\/i18n\/i18n\.js"/.test(t)) out.push('</script>\n<script src="/i18n/' + code + '.js">');
      }
      if (name === 'style' && t[1] !== '/') raw = { tag: 'style', body: '', ld: false };
      continue;
    }
    // Text
    if (inTitle) { out.push(encText(titleText(decode(tok)))); continue; }
    const en = decode(tok), x = tr(en);
    out.push(x ? tok.match(/^\s*/)[0] + encText(x) + tok.match(/\s*$/)[0] : tok);
  }
  return { html: out.join(''), missing };
}

/* Structured data: translate text that has a translation; point page addresses at the same language. */
function translateLd(json, code, tr) {
  let data;
  try { data = JSON.parse(json); } catch (e) { return json; }
  const KEEP = new Set(['@context', '@type', 'priceCurrency', 'areaServed', 'addressCountry', 'addressLocality', 'datePublished', 'dateModified', 'slogan']);
  const walk = (v, key, parentType) => {
    if (Array.isArray(v)) return v.map(x => walk(x, key, parentType));
    if (v && typeof v === 'object') {
      const type = v['@type'] || parentType, o = {};
      for (const [k, x] of Object.entries(v)) o[k] = walk(x, k, type);
      return o;
    }
    if (typeof v !== 'string' || KEEP.has(key)) return v;
    if (key === 'inLanguage') return code;
    if (/^https?:/.test(v)) {
      // The studio itself keeps one address; pages, offers and breadcrumbs point at this language
      if (v === SITE + '/#organization' || (v === SITE + '/' && parentType === 'ProfessionalService')) return v;
      return localUrl(v, code);
    }
    return tr(v) || v;
  };
  return '\n' + JSON.stringify(walk(data), null, 2) + '\n';
}

/* ---- Build ---- */
for (const code of LANGS) fs.rmSync(path.join(ROOT, code), { recursive: true, force: true });
const missingByLang = Object.fromEntries(LANGS.map(c => [c, new Map()]));
let written = 0;
for (const file of pages) {
  const p = urlPath(file);
  let src = read(file);
  const withLinks = withHreflang(src, p);
  if (withLinks !== src) { fs.writeFileSync(path.join(ROOT, file), withLinks); src = withLinks; }
  for (const code of PAGE_LANGS.get(p).filter(l => l !== 'en')) {
    const { html, missing } = translatePage(src, file, code);
    const outFile = path.join(ROOT, code, file);
    fs.mkdirSync(path.dirname(outFile), { recursive: true });
    fs.writeFileSync(outFile, html);
    written++;
    for (const m of missing) { const s = missingByLang[code]; if (!s.has(m)) s.set(m, p); }
  }
}

/* ---- Sitemap: every page that has a canonical address, in every language it exists in ---- */
const lastmod = file => {
  try { return execFileSync('git', ['log', '-1', '--format=%cs', '--', file], { cwd: ROOT, encoding: 'utf8' }).trim() || today(); } catch (e) { return today(); }
};
const today = () => new Date().toISOString().slice(0, 10);
const entries = [];
for (const file of pages) {
  if (!/<link rel="canonical"/.test(read(file))) continue;
  const p = urlPath(file), date = lastmod(file);
  for (const l of PAGE_LANGS.get(p)) entries.push(`  <url>\n    <loc>${SITE}${langUrl(l, p)}</loc>\n    <lastmod>${date}</lastmod>\n  </url>`);
}
fs.writeFileSync(path.join(ROOT, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries.join('\n')}\n</urlset>\n`);

console.log(`Wrote ${written} translated pages from ${pages.length} English pages, and ${entries.length} addresses to sitemap.xml.`);
for (const code of LANGS) {
  const m = missingByLang[code];
  if (m.size) console.log(`${code}: ${m.size} texts have no translation and stay in English: ${[...m.keys()].slice(0, 12).map(s => JSON.stringify(s.length > 50 ? s.slice(0, 47) + '…' : s)).join(', ')}${m.size > 12 ? ', …' : ''}`);
}
