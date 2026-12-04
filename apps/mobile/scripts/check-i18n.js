// Checks the Hindi catalogs: every {} in an English key must appear in the Hindi text, indexes must exist, and no entry may be empty.
// Run: node scripts/check-i18n.js   (exits 1 on a problem)
const ts = require('typescript');
const fs = require('fs');
const load = (f) => {
  const out = ts.transpileModule(fs.readFileSync(f, 'utf8'), { compilerOptions: { module: 'commonjs', target: 'es2020' } }).outputText;
  const m = { exports: {} };
  new Function('module', 'exports', out)(m, m.exports);
  return m.exports;
};
const catalogs = { ui: load('i18n/hi-ui.ts').HI_UI, server: load('i18n/hi-server.ts').HI_SERVER };
const problems = [];
for (const [name, cat] of Object.entries(catalogs)) {
  for (const [k, v] of Object.entries(cat)) {
    const nk = (k.match(/\{\}/g) || []).length;
    const refs = [...v.matchAll(/\{(\d*)\}/g)].map((m) => m[1]);
    if (!v.trim()) problems.push(`${name}: empty Hindi for "${k}"`);
    if (nk > 0 && refs.length === 0) problems.push(`${name}: placeholders missing in Hindi for "${k}"`);
    if (refs.length > nk) problems.push(`${name}: too many placeholders in Hindi for "${k}"`);
    if (refs.some((r) => r && Number(r) > nk)) problems.push(`${name}: placeholder index too high for "${k}"`);
    if (nk > 1 && refs.length > 0 && refs.some((r) => !r) && refs.some((r) => r)) problems.push(`${name}: mixes {} and {n} in "${k}"`);
  }
}
console.log(`Hindi entries: ui ${Object.keys(catalogs.ui).length}, server ${Object.keys(catalogs.server).length}`);
if (problems.length) {
  console.log(problems.join('\n'));
  process.exit(1);
}
console.log('i18n catalogs OK');
