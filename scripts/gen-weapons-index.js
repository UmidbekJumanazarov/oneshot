#!/usr/bin/env node
// Generates /client/public/models/weapons/index.json listing all .glb files.
// Run after adding/removing weapon models.
//   node scripts/gen-weapons-index.js
import { readdirSync, writeFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const dir = join(__dirname, '..', 'client', 'public', 'models', 'weapons');
const files = readdirSync(dir)
  .filter(f => f.endsWith('.glb'))
  .map(f => f.replace(/\.glb$/, ''))
  .sort();
writeFileSync(join(dir, 'index.json'), JSON.stringify(files, null, 2));
console.log(`Wrote ${files.length} weapons to ${join(dir, 'index.json')}`);
console.log(files.join(', '));
