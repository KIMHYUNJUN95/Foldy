import { writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildWebCopy, renderWebCopy } from './web-copy.mjs';

const target = resolve(dirname(fileURLToPath(import.meta.url)), '../src/i18n/webCopy.generated.ts');
writeFileSync(target, renderWebCopy(await buildWebCopy()));
console.log(`wrote ${target}`);
