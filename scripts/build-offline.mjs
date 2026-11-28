import fs from 'node:fs';
import path from 'node:path';
import * as esbuild from 'esbuild';

const rootDir = process.cwd();
const outDir = path.join(rootDir, 'dist-offline');
const outHtmlPath = path.join(outDir, 'hawkline-offline.html');

fs.mkdirSync(outDir, { recursive: true });

// Read index.html and inline CSS + IIFE JS bundle so it executes cleanly even over file://
const indexHtml = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
const cssPath = path.join(rootDir, 'src', 'styles', 'main.css');
const styles = await esbuild.build({
  entryPoints: [cssPath],
  bundle: true,
  write: false,
  minify: true,
  loader: { '.woff': 'dataurl', '.woff2': 'dataurl' }
});
const cssText = styles.outputFiles[0].text;

const result = await esbuild.build({
  entryPoints: [path.join(rootDir, 'src', 'main.ts')],
  bundle: true,
  minify: true,
  format: 'iife',
  target: ['es2022'],
  write: false,
  define: {
    'import.meta.env.DEV': 'false',
    'import.meta.env.VITE_OFFLINE_BUILD': 'true',
    'import.meta.env.VITE_SUPABASE_URL': '""',
    'import.meta.env.VITE_SUPABASE_ANON_KEY': '""',
    'import.meta.env.VITE_MULTIPLAYER_WS_URL': '""'
  },
  loader: {
    '.glsl': 'text',
    '.vert': 'text',
    '.frag': 'text',
    '.svg': 'text'
  }
});

const jsBundle = result.outputFiles[0].text;
// Escape </script> inside bundled strings safely
const safeJs = jsBundle.replace(/<\/script>/gi, '<\\/script>');
const safeCss = cssText.replace(/<\/style>/gi, '<\\/style>');

// Replace external manifest / module script / stylesheet tags with inline equivalents
let offlineHtml = indexHtml
  .replace(/<link[^>]*rel=["']manifest["'][^>]*>\s*/gi, '')
  .replace(/<link[^>]*rel=["']icon["'][^>]*>\s*/gi, '')
  .replace(/<link[^>]*href=["']\.?\/?src\/styles\/main\.css["'][^>]*>\s*/gi, () => `<style>\n${safeCss}\n</style>\n`)
  .replace(/<script[^>]*type=["']module["'][^>]*src=["'][^"']+["'][^>]*><\/script>/gi, '');

if (!offlineHtml.includes(`<style>\n${safeCss}`)) {
  offlineHtml = offlineHtml.replace('</head>', () => `<style>\n${safeCss}\n</style>\n</head>`);
}

offlineHtml = offlineHtml.replace(
  '</body>',
  () => `<script>\n${safeJs}\n</script>\n</body>`
);

fs.writeFileSync(outHtmlPath, offlineHtml, 'utf8');
const sizeKb = (Buffer.byteLength(offlineHtml, 'utf8') / 1024).toFixed(1);
console.log(`Built self-contained offline edition: ${outHtmlPath} (${sizeKb} KB)`);
