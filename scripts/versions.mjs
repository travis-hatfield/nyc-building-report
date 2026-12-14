#!/usr/bin/env node
// Cache-busting versions for index.html. Every local script and stylesheet is loaded
// as /path?v=<first 8 hex of the file's SHA-1>, so a changed file always gets a new
// URL and nobody has to remember to bump a number.
//   node scripts/versions.mjs          rewrite index.html (npm run versions)
//   node scripts/versions.mjs --check  exit 1 if any ?v= is stale (run by npm test)
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const indexPath = join(root, 'index.html');
const ASSET = /((?:src|href)=")\/((?:js|css)\/[^"?]+\.(?:js|css))(?:\?v=[^"]*)?(")/g;

export function hashOf(rel){
  return createHash('sha1').update(readFileSync(join(root, rel))).digest('hex').slice(0, 8);
}

export function withVersions(html){
  const stale = [];
  const out = html.replace(ASSET, (whole, pre, rel, post) => {
    if(!existsSync(join(root, rel))) throw new Error(`index.html points at missing file ${rel}`);
    const next = `${pre}/${rel}?v=${hashOf(rel)}${post}`;
    if(next !== whole) stale.push(rel);
    return next;
  });
  return {html: out, stale};
}

if(process.argv[1] === fileURLToPath(import.meta.url)){
  const {html, stale} = withVersions(readFileSync(indexPath, 'utf8'));
  if(process.argv.includes('--check')){
    if(stale.length){
      console.error(`Stale ?v= in index.html for: ${stale.join(', ')}\nRun: npm run versions`);
      process.exit(1);
    }
    console.log('asset versions up to date');
  } else {
    writeFileSync(indexPath, html);
    console.log(stale.length ? `updated ${stale.length}: ${stale.join(', ')}` : 'asset versions already up to date');
  }
}
