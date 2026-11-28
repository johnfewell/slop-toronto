// tools/build-site.mjs: fingerprints code and copies the published site into dist/ (Cloudflare serves dist/ as a Worker's static
// assets, see wrangler.jsonc; dist/_headers sets the response headers).
// usage: node tools/build-site.mjs [outDir]   (default dist; node builtins only, no install needed)
// Ships the two pages and the paper's story pages (news/*.html, which name their stylesheet as ../css/), css/, assets/ (minus the git-ignored Abuja leftovers), data/ (the city database,
// data/toronto-geodata.bin) and only the js/ files the pages load:
// every ./js/*.js named in index.html / explore.html, plus whatever those files import or reference in turn
// (e.g. sky-clouds.js -> import('./clouds.js')). tools/, tests/, vendor/ and node_modules never ship.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { geoPath, indexPath, landingIndex } from './search/landing-index.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const PAGES = ['index.html', 'explore.html'];
const TEXT = ['LICENSE', 'CREDITS.md'];
// git-ignored local leftovers that must never ship even when they sit in a local checkout
// and the provenance sidecars (<image>.webp.json: an image's recorded origin, written by impeccable embed-prompt) and the
// brand art's full-size transparent masters (assets/brand/slop-toronto-logo.png, the tall logo, and slop-toronto-mark.png,
// the square mark; only their web sizes ship) stay in the repo
const SKIP = [/^assets\/landing(\/|$)/, /^assets\/og-image\.jpg$/, /(^|\/)\.DS_Store$/, /\.(?:webp|png|jpe?g)\.json$/,
  /^assets\/brand\/slop-toronto-(?:logo|mark)\.png$/];

// the site's pages: the two top-level ones and every story page of the paper
function sitePages(root) {
  const news = path.join(root, 'news');
  const stories = fs.existsSync(news) ? fs.readdirSync(news).filter((n) => n.endsWith('.html')).sort().map((n) => `news/${n}`) : [];
  return [...PAGES, ...stories];
}

export function buildSite({ root = ROOT, out = path.join(root, 'dist') } = {}) {
  const OUT = path.resolve(out);
  const pageList = sitePages(root);
  if (!OUT.startsWith(path.resolve(root) + path.sep)) throw new Error(`refusing to build into ${OUT}`);
  fs.rmSync(OUT, { recursive: true, force: true }); // dist/ is this script's own output (git-ignored)

  let bytes = 0;
  let files = 0;
  const copy = (rel) => {
    if (SKIP.some((re) => re.test(rel))) return;
    const src = path.join(root, rel);
    if (fs.statSync(src).isDirectory()) {
      for (const name of fs.readdirSync(src)) copy(`${rel}/${name}`);
      return;
    }
    const dst = path.join(OUT, rel);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
    bytes += fs.statSync(src).size;
    files++;
  };

  // js/ files the pages load, followed through relative imports / script paths
  const scripts = new Set();
  const queue = [];
  const want = (rel) => {
    rel = path.posix.normalize(rel);
    if (!rel.startsWith('js/') || scripts.has(rel)) return;
    if (!fs.existsSync(path.join(root, rel))) throw new Error(`missing script ${rel}`);
    scripts.add(rel);
    queue.push(rel);
  };
  for (const page of pageList) {
    const html = fs.readFileSync(path.join(root, page), 'utf8');
    for (const m of html.matchAll(/['"]\.\/(js\/[\w./-]+\.m?js)/g)) want(m[1]);
  }
  while (queue.length) {
    const rel = queue.shift();
    const src = fs.readFileSync(path.join(root, rel), 'utf8');
    // './js/x.js' paths (relative to the page) and import('./x.js') / from './x.js' (relative to the module)
    for (const m of src.matchAll(/['"`]\.\/(js\/[\w./-]+\.m?js)['"`?]/g)) want(m[1]);
    for (const m of src.matchAll(/(?:import\s*\(\s*|from\s+)['"`](\.\.?\/[\w./-]+\.m?js)['"`]/g)) {
      want(path.posix.join(path.posix.dirname(rel), m[1]));
    }
  }

  // Hash the emitted contents, including rewritten lazy-import dependencies. Keep the ordered classic scripts and
  // external Three.js import map intact rather than bundling globals or making every code edit invalidate geodata.
  const hash = (source) => createHash('sha256').update(source).digest('hex').slice(0, 12);
  const assets = new Map(), visiting = new Set();
  function rewrite(source, rel) {
    source = source.replace(/(['"`])(\.\/(?:js|css)\/[\w./-]+\.(?:m?js|css))(?:\?[^'"`]*)?\1/g,
      (_, quote, ref) => `${quote}./${emit(ref.slice(2))}${quote}`);
    // a page in a subdirectory (news/x.html) names code relative to itself: ../css/news.css
    const dir = path.posix.dirname(rel);
    if (dir !== '.' && !/^(?:js|css)\//.test(rel)) source = source.replace(/(['"`])((?:\.\.\/)+(?:js|css)\/[\w./-]+\.(?:m?js|css))(?:\?[^'"`]*)?\1/g,
      (_, quote, ref) => `${quote}${path.posix.relative(dir, emit(path.posix.normalize(path.posix.join(dir, ref))))}${quote}`);
    if (rel.startsWith('js/')) source = source.replace(/((?:import\s*\(\s*|from\s+)['"`])(\.\.?\/[\w./-]+\.m?js)(['"`])/g,
      (_, before, ref, after) => {
        const target = path.posix.normalize(path.posix.join(path.posix.dirname(rel), ref));
        // A page-relative ./js/ path above may already have been rewritten.
        if ([...assets.values()].includes(target)) return `${before}${ref}${after}`;
        const result = path.posix.relative(path.posix.dirname(rel), emit(target));
        return `${before}${result.startsWith('.') ? result : './' + result}${after}`;
      });
    return source;
  }
  function write(rel, source) {
    const dst = path.join(OUT, rel); fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.writeFileSync(dst, source); bytes += Buffer.byteLength(source); files++;
  }
  function emit(rel) {
    if (assets.has(rel)) return assets.get(rel);
    if (visiting.has(rel)) throw new Error(`cyclic local asset imports: ${rel}`);
    if (!/^(?:js|css)\//.test(rel)) throw new Error(`unexpected code asset ${rel}`);
    visiting.add(rel);
    const source = rewrite(fs.readFileSync(path.join(root, rel), 'utf8'), rel);
    const ext = path.posix.extname(rel), name = `${rel.slice(0, -ext.length)}.${hash(source)}${ext}`;
    assets.set(rel, name); visiting.delete(rel); write(name, source); return name;
  }
  for (const rel of [...TEXT, 'assets', 'data']) if (fs.existsSync(path.join(root, rel))) copy(rel);
  // The whole City's tile files (docs/streaming-tiles.md): built in the private pipeline (`node tools/build-tiles.mjs --map city`),
  // never in git, so the public snapshot has none. SLOP_CITY_TILES names their folder; the deploy uploads them with the site.
  const cityTiles = process.env.SLOP_CITY_TILES;
  if (cityTiles) {
    if (!fs.existsSync(path.join(cityTiles, 'index.json'))) throw new Error(`SLOP_CITY_TILES=${cityTiles} has no index.json`);
    for (const name of fs.readdirSync(cityTiles)) {
      const dst = path.join(OUT, 'data/tiles/city', name);
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      fs.copyFileSync(path.join(cityTiles, name), dst);
      bytes += fs.statSync(dst).size; files++;
    }
  }
  for (const map of ['detail', 'eglinton']) {
    if (fs.existsSync(path.join(root, geoPath(map)))) write(indexPath(map), JSON.stringify(landingIndex(root, map)));
  }
  for (const rel of [...scripts].sort()) emit(rel);
  if (fs.existsSync(path.join(root, 'css'))) for (const name of fs.readdirSync(path.join(root, 'css'))) {
    if (name.endsWith('.css')) emit(`css/${name}`);
  }
  const pages = new Map(pageList.map((rel) => [rel, rewrite(fs.readFileSync(path.join(root, rel), 'utf8'), rel)]));
  const manifest = { build: hash([...pages.values()].join('\n')), assets: Object.fromEntries([...assets].sort()) };
  // Stamp the identifier into the same document that loaded the scripts. A later manifest fetch could name a
  // newer deployment than the running app. The build digest deliberately excludes its own inserted stamp.
  for (const [rel, source] of pages) write(rel, source.replaceAll('__CITY_BUILD__', manifest.build));
  write('asset-manifest.json', JSON.stringify(manifest, null, 2) + '\n');
  // Only fingerprinted code is immutable. HTML/manifest and unhashed media revalidate; never join conflicting
  // Cache-Control values via overlapping Cloudflare _headers rules.
  fs.writeFileSync(path.join(OUT, '_headers'), [
    '/*', '  X-Content-Type-Options: nosniff', '  Referrer-Policy: strict-origin-when-cross-origin',
    // '/*.html' also covers news/*.html (a splat crosses '/'); a story is served at its extensionless path, named
    // exactly so that no two rules overlap
    ...['/', '/index', '/explore', ...pageList.filter((p) => p.includes('/')).map((p) => '/' + p.slice(0, -'.html'.length)),
      '/*.html', '/asset-manifest.json', '/assets/*'].flatMap((p) => [p, '  Cache-Control: no-cache']),
    ...['/js/*', '/css/*'].flatMap((p) => [p, '  Cache-Control: public, max-age=31536000, immutable']),
    // the city database (data/toronto-geodata.bin): the page asks for it by its hash (?v=, set by tools/build-geodata.mjs).
    // It ships gzip'd inside (js/geodata-loader.js inflates it): Cloudflare compresses JS but not
    // application/octet-stream, and the file's own gzip -9 is smaller than the edge's brotli of the JS it replaces
    '/data/*', '  Cache-Control: public, max-age=31536000, immutable',
    // (the Content-Type is its own rule, for the .bin files only: a rule that named it for every file under /data/ joined with
    // another rule's value for the tile indexes, "application/octet-stream, application/json", which the edge does not compress;
    // the indexes are JSON by their extension, and the edge compresses them: 29 kB to about 8 kB)
    '/data/*.bin', '  Content-Type: application/octet-stream',
    '/*.glb', '  Content-Type: model/gltf-binary'
  ].join('\n') + '\n');
  return { files, bytes, scripts: scripts.size, manifest };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const out = path.resolve(ROOT, process.argv[2] || 'dist');
  const result = buildSite({ out });
  console.log(`build-site: ${result.files} files, ${(result.bytes / 1e6).toFixed(1)} MB -> ${path.relative(ROOT, out)}/ (${result.scripts} fingerprinted scripts, build ${result.manifest.build})`);
}
