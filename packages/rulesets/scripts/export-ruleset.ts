/** Writes dist/ruleset-<version>.json (rules + datasets + questions + hash) for DB seeding and audit. */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { questions, registry } from '../src';

const out = resolve(dirname(fileURLToPath(import.meta.url)), '../dist');
mkdirSync(out, { recursive: true });
const file = resolve(out, `ruleset-${registry.version}.json`);
writeFileSync(file, JSON.stringify({ ...registry, questions, exportedAt: new Date().toISOString() }, null, 2) + '\n');
console.log(`${file}\n${registry.hash}`);
