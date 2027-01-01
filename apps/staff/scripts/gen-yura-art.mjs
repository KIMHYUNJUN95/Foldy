import { writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { YURA_ART } from '../../../src/components/ai/yura-art.ts';
import { buildYuraArt, renderYuraArt } from './yura-art.mjs';

const target = resolve(dirname(fileURLToPath(import.meta.url)), '../src/yura/yuraArt.generated.ts');
writeFileSync(target, renderYuraArt(buildYuraArt(YURA_ART)));
console.log(`wrote ${target}`);
