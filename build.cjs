const fs = require('node:fs');
const esbuild = require('esbuild');
async function build() {
  const app = await esbuild.transform(['src/app.ts', 'src/features.ts'].map(p => fs.readFileSync(p, 'utf8')).join('\n'), { loader: 'ts', target: 'es2022' });
  fs.writeFileSync('public/app.js', app.code);
  await esbuild.build({ entryPoints: ['src/ambient.tsx'], outfile: 'public/ambient.js', bundle: true, minify: true, define: { 'process.env.NODE_ENV': '"production"' } });
  await esbuild.build({ entryPoints: ['src/map.ts'], outfile: 'public/map.js', bundle: true, minify: true, loader: { '.png': 'file' }, assetNames: 'map-assets/[name]-[hash]' });
}
build().catch(error => { console.error(error); process.exitCode = 1; });
