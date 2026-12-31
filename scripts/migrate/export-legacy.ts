/** Immutable redacted snapshots replace the old data/raw overwrite exporter. Both databases are read-only. */
import { snapshotMain } from './snapshot-databases.js';
import { entryPoint, safeError } from './cutover-safety.js';
if (entryPoint(import.meta.url)) snapshotMain().catch(error => { console.error(safeError(error)); process.exitCode = 1; });
