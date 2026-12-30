import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { splitLegalText } from '../legal/chunks.js';
import { documentFingerprint } from '../legal/lifecycle.js';
import { searchLegalSources } from '../legal/retrieval.js';
import { createLegalStore } from '../legal/store.js';

function currentVerifiedSource(overrides = {}) {
  const source = {
    id: 'verified-fixture',
    title: 'Verified test fixture',
    documentType: 'fixture',
    issuingAuthority: 'Test fixture',
    sourceUrl: 'https://example.invalid/fixture',
    language: 'en',
    version: 'test',
    checksum: 'a'.repeat(64),
    lifecycle: 'active',
    verificationState: 'verified',
    chunks: [{
      section: 'Fixture topic',
      content: 'Fixture material about lease renewal and contract notice.',
      embedding: null
    }],
    ...overrides
  };
  const fingerprint = documentFingerprint(source);
  source.reviewRecords = [
    { reviewerId: 'reviewer-one', decision: 'approve', documentFingerprint: fingerprint },
    { reviewerId: 'reviewer-two', decision: 'approve', documentFingerprint: fingerprint }
  ];
  return source;
}

test('splits source text into bounded chunks while retaining section headings', () => {
  const chunks = splitLegalText(
    `Section 1: TEST FIXTURE HEADING\n${'Fixture text '.repeat(20)}\nSection 2: SECOND TEST FIXTURE\nFixture closing text.`,
    90
  );

  assert.ok(chunks.length > 1);
  assert.ok(chunks.every((chunk) => chunk.content.length <= 90));
  assert.equal(chunks[0].section, 'Section 1: TEST FIXTURE HEADING');
  assert.ok(chunks.some((chunk) => chunk.section === 'Section 2: SECOND TEST FIXTURE'));
  assert.ok(chunks.every((chunk) => chunk.embedding === null));
});

test('retrieves matching verified sources without returning unverified sources', async () => {
  const store = {
    async list() {
      return [
        currentVerifiedSource({ id: 'test-fixture', title: 'Test fixture (not legal authority)' }),
        {
          id: 'unverified-fixture',
          title: 'Unverified fixture',
          documentType: 'fixture',
          issuingAuthority: 'Test fixture',
          sourceUrl: 'https://example.invalid/unverified-fixture',
          language: 'en',
          lifecycle: 'pending_verification',
          verificationState: 'unverified',
          chunks: [{
            section: null,
            content: 'Fixture material about lease renewal and contract notice.',
            embedding: null
          }]
        }
      ];
    }
  };

  const result = await searchLegalSources('lease renewal notice', {
    store,
    config: {},
    fetchImpl: async () => {
      throw new Error('Embeddings should not be requested for keyword-only fixtures.');
    }
  });

  assert.equal(result.retrievalMode, 'keyword');
  assert.equal(result.results.length, 1);
  assert.equal(result.results[0].sourceId, 'test-fixture');
});

test('uses local embeddings for hybrid retrieval when available', async () => {
  const store = {
    async list() {
      const source = {
        id: 'semantic-fixture',
        title: 'Semantic test fixture',
        documentType: 'fixture',
        issuingAuthority: 'Test fixture',
        sourceUrl: 'https://example.invalid/semantic-fixture',
        language: 'en',
        lifecycle: 'active',
        verificationState: 'verified',
        checksum: 'b'.repeat(64),
        chunks: [{ section: null, content: 'Unrelated fixture wording.', embedding: [1, 0] }]
      };
      const fingerprint = documentFingerprint(source);
      source.reviewRecords = [
        { reviewerId: 'reviewer-one', decision: 'approve', documentFingerprint: fingerprint },
        { reviewerId: 'reviewer-two', decision: 'approve', documentFingerprint: fingerprint }
      ];
      return [source];
    }
  };
  const result = await searchLegalSources('different terms', {
    store,
    config: {
      ollamaBaseUrl: 'http://127.0.0.1:11434',
      ollamaEmbeddingModel: 'test-embedding-model',
      aiTimeoutMs: 1000
    },
    fetchImpl: async () => new Response(JSON.stringify({ embeddings: [[1, 0]] }))
  });

  assert.equal(result.retrievalMode, 'hybrid');
  assert.equal(result.results[0].sourceId, 'semantic-fixture');
});

test('falls back to keyword retrieval when local embeddings are unavailable', async () => {
  const store = {
    async list() {
      const source = {
        id: 'fallback-fixture',
        title: 'Fallback test fixture',
        documentType: 'fixture',
        issuingAuthority: 'Test fixture',
        sourceUrl: 'https://example.invalid/fallback-fixture',
        language: 'en',
        lifecycle: 'active',
        verificationState: 'verified',
        checksum: 'c'.repeat(64),
        chunks: [{ section: null, content: 'Fixture topic includes a matching procedure.', embedding: [1, 0] }]
      };
      const fingerprint = documentFingerprint(source);
      source.reviewRecords = [
        { reviewerId: 'reviewer-one', decision: 'approve', documentFingerprint: fingerprint },
        { reviewerId: 'reviewer-two', decision: 'approve', documentFingerprint: fingerprint }
      ];
      return [source];
    }
  };
  const result = await searchLegalSources('matching procedure', {
    store,
    config: {
      ollamaBaseUrl: 'http://127.0.0.1:11434',
      ollamaEmbeddingModel: 'test-embedding-model',
      aiTimeoutMs: 1000
    },
    fetchImpl: async () => { throw new Error('Local embeddings are unavailable.'); }
  });

  assert.equal(result.retrievalMode, 'keyword');
  assert.equal(result.results[0].sourceId, 'fallback-fixture');
});

test('retrieves only active, verified documents with two current independent approvals', async () => {
  const candidates = [
    currentVerifiedSource({ id: 'eligible-source' }),
    currentVerifiedSource({ id: 'imported-source', lifecycle: 'imported' }),
    currentVerifiedSource({ id: 'superseded-source', lifecycle: 'superseded' }),
    currentVerifiedSource({ id: 'outdated-source', lifecycle: 'outdated' }),
    currentVerifiedSource({ id: 'repealed-source', lifecycle: 'repealed' }),
    currentVerifiedSource({ id: 'withdrawn-source', lifecycle: 'withdrawn' }),
    currentVerifiedSource({ id: 'pending-source', verificationState: 'pending_review' }),
    currentVerifiedSource({ id: 'rejected-source', verificationState: 'rejected' })
  ];
  for (const candidate of candidates) candidate.chunks[0].content = 'lease renewal notice';
  const result = await searchLegalSources('lease renewal notice', {
    store: { async list() { return candidates; } },
    config: {}
  });
  assert.deepEqual(result.results.map((source) => source.sourceId), ['eligible-source']);
});

test('migrates legacy verified records with a recoverable backup and is repeatable', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'legal-migration-test-'));
  const storagePath = join(directory, 'library.json');
  const original = [{
    id: 'legacy-fixture',
    title: 'Legacy fixture',
    verificationStatus: 'verified',
    verificationNote: 'Old free-form note is not verification evidence.',
    checksum: 'd'.repeat(64),
    chunks: [{ id: '1', content: 'Original fixture content.' }]
  }];
  try {
    await writeFile(storagePath, JSON.stringify(original), 'utf8');
    const store = createLegalStore(storagePath);
    const result = await store.migrateLegacyRecords();
    assert.equal(result.migrated, true);
    assert.equal(result.documentCount, 1);
    assert.deepEqual(JSON.parse(await readFile(result.backupPath, 'utf8')), original);

    const migrated = await store.get('legacy-fixture');
    assert.equal(migrated.lifecycle, 'pending_verification');
    assert.equal(migrated.verificationState, 'unverified');
    assert.equal(migrated.legacyVerificationStatus, 'verified');
    assert.equal(migrated.legacyVerificationNote, 'Old free-form note is not verification evidence.');
    assert.equal(migrated.reviewRecords.length, 0);
    assert.equal(migrated.chunks[0].content, 'Original fixture content.');
    assert.equal(migrated.auditHistory[0].action, 'legacy_migration');

    const repeated = await store.migrateLegacyRecords();
    assert.equal(repeated.migrated, false);
    assert.equal(repeated.backupPath, null);
    assert.equal((await store.get('legacy-fixture')).auditHistory.length, 1);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('persists imported local library records', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'legal-library-test-'));
  const storagePath = join(directory, 'library.json');
  try {
    const store = createLegalStore(storagePath);
    await store.upsert({
      id: 'persistence-fixture',
      title: 'Persistence test fixture',
      verificationStatus: 'unverified',
      chunks: []
    });

    assert.equal((await store.list())[0].id, 'persistence-fixture');
    assert.equal(JSON.parse(await readFile(storagePath, 'utf8'))[0].title, 'Persistence test fixture');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('preserves chapter and section hierarchy in synthetic section fixtures', () => {
  const chunks = splitLegalText(
    'CHAPTER 1: TEST CHAPTER\nSection 3: TEST SECTION\nSynthetic fixture provision text.',
    500
  );
  const sectionChunk = chunks.find((chunk) => chunk.section === 'Section 3: TEST SECTION');
  assert.ok(sectionChunk);
  assert.equal(sectionChunk.chapter, 'CHAPTER 1: TEST CHAPTER');
  assert.deepEqual(sectionChunk.hierarchy, ['CHAPTER 1: TEST CHAPTER', 'Section 3: TEST SECTION']);
  assert.equal(sectionChunk.structureUncertain, false);
});

test('marks heading-less fixture text as structurally uncertain', () => {
  const chunks = splitLegalText('Synthetic heading-less fixture text.', 500);
  assert.equal(chunks[0].section, null);
  assert.equal(chunks[0].structureUncertain, true);
});
