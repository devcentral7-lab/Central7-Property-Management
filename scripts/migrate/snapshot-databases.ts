/** Read-only snapshot entry point. No migration, schema or authentication writes. */
import { loadEnvFile } from './load-env.js';
import { captureSnapshot } from './cutover-snapshot.js';
import { blockLegacyWrite, entryPoint, safeError } from './cutover-safety.js';

export async function snapshotMain(args = process.argv.slice(2)) {
  blockLegacyWrite('snapshot-databases', args);
  if (args.includes('--help')) {
    console.log('npm run migrate:snapshot — immutable redacted source/target comparison snapshots; read-only.'); return;
  }
  if (args.length) throw new Error('Unknown snapshot option. Use --help.');
  loadEnvFile(); loadEnvFile('.env.local');
  await captureSnapshot();
}
if (entryPoint(import.meta.url)) snapshotMain().catch(error => { console.error(safeError(error)); process.exitCode = 1; });
