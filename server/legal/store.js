import { randomUUID } from 'node:crypto';
import { copyFile, mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { appendAuditEvent } from './lifecycle.js';

const defaultPath = resolve(import.meta.dirname, '..', 'data', 'legal-library.json');

export function createLegalStore(storagePath = defaultPath) {
  let pendingWrite = Promise.resolve();

  async function list() {
    try {
      const contents = await readFile(storagePath, 'utf8');
      const sources = JSON.parse(contents);
      if (!Array.isArray(sources)) {
        throw new Error('Legal library data must be an array.');
      }
      if (sources.some((source) => !source || typeof source !== 'object' || Array.isArray(source))) {
        throw new Error('Legal library contains an invalid document record; migration was not started.');
      }
      return sources;
    } catch (error) {
      if (error.code === 'ENOENT') {
        return [];
      }
      throw new Error('Unable to read the local legal library.');
    }
  }

  async function save(sources) {
    const operation = pendingWrite.then(async () => {
      await mkdir(dirname(storagePath), { recursive: true });
      const temporaryPath = `${storagePath}.${randomUUID()}.tmp`;
      try {
        await writeFile(temporaryPath, JSON.stringify(sources), { encoding: 'utf8', flag: 'wx', mode: 0o600 });
        await rename(temporaryPath, storagePath);
      } catch (error) {
        await unlink(temporaryPath).catch(() => {});
        throw error;
      }
    });
    pendingWrite = operation.catch(() => {});
    await operation;
  }

  async function migrateLegacyRecords() {
    let sources;
    try {
      sources = JSON.parse(await readFile(storagePath, 'utf8'));
    } catch (error) {
      if (error.code === 'ENOENT') return { migrated: false, backupPath: null, documentCount: 0 };
      throw new Error('Unable to read the local legal library for migration.');
    }
    if (!Array.isArray(sources)) {
      throw new Error('Legal library data must be an array.');
    }
    if (sources.some((source) => !source || typeof source !== 'object' || Array.isArray(source))) {
      throw new Error('Legal library contains an invalid document record; migration was not started.');
    }

    const needsMigration = sources.some((source) =>
      source.schemaVersion !== 2 ||
      !['imported', 'pending_verification', 'active', 'superseded', 'outdated', 'repealed', 'withdrawn'].includes(source.lifecycle) ||
      !['unverified', 'pending_review', 'verified', 'rejected'].includes(source.verificationState) ||
      !Array.isArray(source.reviewRecords) ||
      !Array.isArray(source.auditHistory)
    );
    if (!needsMigration) {
      return { migrated: false, backupPath: null, documentCount: sources.length };
    }

    const backupPath = `${storagePath}.pre-lifecycle-migration.${new Date().toISOString().replaceAll(':', '-')}.${randomUUID()}.bak`;
    await copyFile(storagePath, backupPath);
    const migratedAt = new Date().toISOString();
    const migratedSources = sources.map((source) => {
      if (
        source.schemaVersion === 2 &&
        ['imported', 'pending_verification', 'active', 'superseded', 'outdated', 'repealed', 'withdrawn'].includes(source.lifecycle) &&
        ['unverified', 'pending_review', 'verified', 'rejected'].includes(source.verificationState) &&
        Array.isArray(source.reviewRecords) &&
        Array.isArray(source.auditHistory)
      ) {
        return source;
      }

      const previousState = {
        lifecycle: source.lifecycle ?? null,
        verificationState: source.verificationState ?? null
      };
      if (source.verificationStatus !== undefined) {
        source.legacyVerificationStatus = source.verificationStatus;
        delete source.verificationStatus;
      }
      if (source.verificationNote !== undefined) {
        source.legacyVerificationNote = source.verificationNote;
        delete source.verificationNote;
      }
      if (source.verifiedAt !== undefined) {
        source.legacyVerifiedAt = source.verifiedAt;
        delete source.verifiedAt;
      }
      if (Array.isArray(source.reviewRecords)) {
        source.legacyReviewRecords = source.reviewRecords;
      }
      source.schemaVersion = 2;
      source.lifecycle = 'pending_verification';
      source.verificationState = 'unverified';
      source.reviewRecords = [];
      if (!Array.isArray(source.auditHistory)) source.auditHistory = [];
      appendAuditEvent(source, {
        action: 'legacy_migration',
        previousState,
        timestamp: migratedAt
      });
      return source;
    });

    try {
      await save(migratedSources);
    } catch (error) {
      throw new Error(`Migration failed; the original backup is retained at ${backupPath}.`, { cause: error });
    }
    return { migrated: true, backupPath, documentCount: migratedSources.length };
  }

  return {
    list,
    migrateLegacyRecords,
    async get(id) {
      const sources = await list();
      return sources.find((entry) => entry.id === id) || null;
    },
    async upsert(source) {
      const sources = await list();
      const index = sources.findIndex((entry) => entry.id === source.id);
      if (index === -1) {
        sources.push(source);
      } else {
        sources[index] = source;
      }
      await save(sources);
      return source;
    },
    async remove(id) {
      const sources = await list();
      const remaining = sources.filter((entry) => entry.id !== id);
      if (remaining.length === sources.length) return false;
      await save(remaining);
      return true;
    }
  };
}
