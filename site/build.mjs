// Bundles the site into ../dist, then: wrangler pages deploy dist --project-name qtumd (serves qtumd.pages.dev)
import { build, transform } from '../js/node_modules/esbuild/lib/main.js';
import { readFileSync, writeFileSync, rmSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';

const dir = new URL('.', import.meta.url).pathname;
const out = dir + '../dist/';
rmSync(out, { recursive: true, force: true });
mkdirSync(out);

const { metafile } = await build({
  entryPoints: [dir + 'app.js', dir + 'check.js'],
  bundle: true, splitting: true, format: 'esm', minify: true, target: 'es2022',
  define: { CHECK_PAGE: '"check"' }, entryNames: '[name]-[hash]', chunkNames: 'c-[hash]', outdir: out + 'assets',
  nodePaths: [dir + '../js/node_modules'], metafile: true, legalComments: 'none',
});

const entry = {};
for (const [file, info] of Object.entries(metafile.outputs))
  if (info.entryPoint) entry[info.entryPoint.split('/').pop()] = file.split('/').pop();

const { code: css } = await transform(readFileSync(dir + 'style.css', 'utf8'), { loader: 'css', minify: true });
const cssName = `style-${createHash('sha256').update(css).digest('hex').slice(0, 8)}.css`;
writeFileSync(out + 'assets/' + cssName, css);

for (const page of ['index.html', 'check.html', '404.html']) {
  let html = readFileSync(dir + page, 'utf8')
    .replace(/\s*<script type="importmap">.*?<\/script>/, '')
    .replaceAll('href="check.html"', 'href="check"')
    .replace('href="style.css"', `href="/assets/${cssName}"`);
  for (const [src, hashed] of Object.entries(entry)) {
    if (!html.includes(`src="${src}"`)) continue;
    html = html.replace(`src="${src}"`, `src="/assets/${hashed}"`)
      .replace('</head>', `  <link rel="modulepreload" href="/assets/${hashed}">\n</head>`);
  }
  writeFileSync(out + page, html);
}

writeFileSync(out + '_headers', '/assets/*\n  Cache-Control: public, max-age=31536000, immutable\n');
console.log(Object.keys(metafile.outputs).map(f => f.split('/').pop()).join('\n'));
