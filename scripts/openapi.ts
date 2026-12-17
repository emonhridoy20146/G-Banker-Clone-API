import { writeFileSync } from 'node:fs';
import { createApp } from '../src/app.js';
import { buildOpenApi } from '../src/openapi.js';

const OUTPUT = 'docs/openapi.json';
const INDENT = 2;

const document = buildOpenApi(createApp(), process.env.npm_package_version ?? '0.1.0');
writeFileSync(OUTPUT, `${JSON.stringify(document, null, INDENT)}\n`);
console.log(`Wrote ${OUTPUT} (${Object.keys((document as { paths: object }).paths).length} paths)`);
process.exit(0);
