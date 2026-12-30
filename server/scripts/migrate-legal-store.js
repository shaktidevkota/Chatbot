import { resolve } from 'node:path';
import { createLegalStore } from '../legal/store.js';

function argumentValue(name) {
  const index = process.argv.indexOf(name);
  return index < 0 ? null : process.argv[index + 1] || null;
}

async function main() {
  const file = argumentValue('--file');
  const store = createLegalStore(file ? resolve(file) : undefined);
  const result = await store.migrateLegacyRecords();
  if (!result.migrated) {
    console.log(`No migration required; inspected ${result.documentCount} legal documents.`);
    return;
  }
  console.log(`Migrated ${result.documentCount} legal documents. Backup: ${result.backupPath}`);
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
