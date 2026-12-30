import dotenv from 'dotenv';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createEmbeddings } from '../ai/providers.js';
import { loadConfig } from '../config.js';
import { splitLegalText } from '../legal/chunks.js';
import { createLegalStore } from '../legal/store.js';
import { appendAuditEvent } from '../legal/lifecycle.js';

dotenv.config({ path: fileURLToPath(new URL('../.env', import.meta.url)) });

function argumentValue(name) {
  const index = process.argv.indexOf(name);
  return index < 0 ? null : process.argv[index + 1] || null;
}

function validateSource(source) {
  const required = ['id', 'title', 'documentType', 'issuingAuthority', 'sourceUrl', 'language', 'text'];
  if (!source || typeof source !== 'object' || required.some((field) => typeof source[field] !== 'string' || !source[field].trim())) {
    throw new Error('Input must include id, title, documentType, issuingAuthority, sourceUrl, language, and text.');
  }

  let sourceUrl;
  try {
    sourceUrl = new URL(source.sourceUrl);
  } catch {
    throw new Error('sourceUrl must be a valid HTTPS URL.');
  }
  if (sourceUrl.protocol !== 'https:') {
    throw new Error('sourceUrl must use HTTPS.');
  }
  if (sourceUrl.username || sourceUrl.password || !/^[a-z0-9][a-z0-9._-]{0,99}$/i.test(source.id)) {
    throw new Error('Source ID or sourceUrl credentials are invalid.');
  }
  if (!['en', 'ne', 'mixed'].includes(source.language)) {
    throw new Error('language must be en, ne, or mixed.');
  }
  if (source.text.length > 5_000_000) {
    throw new Error('Source text exceeds the 5 MB text limit.');
  }
}

async function main() {
  const inputPath = argumentValue('--file');
  if (!inputPath) {
    throw new Error('Usage: npm run legal:ingest -- --file <source.json>');
  }

  let input;
  try {
    input = JSON.parse(await readFile(inputPath, 'utf8'));
  } catch {
    throw new Error('Unable to read the source JSON file.');
  }
  validateSource(input);

  if (process.argv.includes('--verified') || process.argv.includes('--verification-note')) {
    throw new Error('CLI imports cannot verify documents. Use the authenticated structured-review workflow.');
  }

  const config = loadConfig();
  const chunks = splitLegalText(input.text);
  let embedded = false;
  if (chunks.length > 0) {
    try {
      const embeddings = [];
      for (let start = 0; start < chunks.length; start += 24) {
        const batch = chunks.slice(start, start + 24);
        embeddings.push(...await createEmbeddings(batch.map((chunk) => chunk.content), config));
      }
      chunks.forEach((chunk, index) => { chunk.embedding = embeddings[index]; });
      embedded = true;
    } catch {
      console.warn('Ollama embeddings are unavailable; this source will use keyword retrieval.');
    }
  }

  const store = createLegalStore();
  if (await store.get(input.id.trim())) {
    throw new Error('A document with this ID already exists; imports do not overwrite existing records.');
  }
  const source = {
    id: input.id.trim(),
    title: input.title.trim(),
    documentType: input.documentType.trim(),
    issuingAuthority: input.issuingAuthority.trim(),
    sourceUrl: input.sourceUrl.trim(),
    publicationDate: input.publicationDate || null,
    actIdentifier: input.actIdentifier || null,
    language: input.language,
    version: input.version || null,
    schemaVersion: 2,
    lifecycle: 'imported',
    verificationState: 'unverified',
    reviewRecords: [],
    auditHistory: [],
    importedAt: new Date().toISOString(),
    text: input.text,
    checksum: await checksum(input.text),
    chunks
  };

  appendAuditEvent(source, { action: 'document_imported' });
  await store.upsert(source);
  console.log(`Imported ${source.id}: ${chunks.length} chunks; lifecycle imported; verification unverified; embeddings ${embedded ? 'available' : 'not stored'}.`);
}

function checksum(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
