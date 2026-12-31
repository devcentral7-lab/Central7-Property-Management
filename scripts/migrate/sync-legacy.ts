/** Deprecated sync entry point: comparison only. Old destructive apply modes are retired. */
import { compareMain } from './compare-databases.js';
import { entryPoint, safeError } from './cutover-safety.js';
if (entryPoint(import.meta.url)) compareMain().catch(error => { console.error(safeError(error)); process.exitCode = 1; });
