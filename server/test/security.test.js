import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { dirname, resolve } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createApp } from '../app.js';
import { loadConfig } from '../config.js';

const serverDirectory = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const allowedOrigin = 'http://localhost:5173';
const adminToken = 'test-only-admin-token-0123456789abcdef';
const reviewerOneToken = 'test-only-reviewer-one-0123456789abcdef';
const reviewerTwoToken = 'test-only-reviewer-two-0123456789abcdef';
const legalAdminPrincipals = [
  { actorId: 'test-admin', role: 'admin', tokenHash: tokenHash(adminToken) },
  { actorId: 'reviewer-one', role: 'legal_reviewer', tokenHash: tokenHash(reviewerOneToken) },
  { actorId: 'reviewer-two', role: 'legal_reviewer', tokenHash: tokenHash(reviewerTwoToken) }
];

function tokenHash(token) {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

const testLogger = {
  errors: [],
  error(...args) {
    this.errors.push(args);
  }
};

function providerResponse(url) {
  if (url.endsWith('/api/tags')) {
    return new Response(JSON.stringify({ models: [{ name: 'llama3.2:latest' }] }));
  }
  if (url.endsWith('/api/chat')) {
    return new Response(JSON.stringify({ message: { content: 'Test reply' } }));
  }
  if (url.endsWith('/api/embed')) {
    return new Response(JSON.stringify({ embeddings: [[1, 0]] }));
  }
  return new Response(JSON.stringify({
    choices: [{ message: { content: 'Test reply' } }]
  }));
}

function makeApp(overrides = {}) {
  const config = {
    aiProvider: 'ollama',
    aiTimeoutMs: 1000,
    ollamaBaseUrl: 'http://127.0.0.1:11434',
    ollamaModel: 'llama3.2:latest',
    ollamaEmbeddingModel: 'nomic-embed-text:latest',
    openRouterApiKey: 'test-only-key',
    openRouterModel: 'openai/test-model',
    allowedOrigins: [allowedOrigin],
    legalAdminPrincipals,
    ...overrides.config
  };
  return createApp({
    ...overrides,
    config,
    logger: testLogger,
    fetchImpl: overrides.fetchImpl || (async (url) => providerResponse(url.toString()))
  });
}

function jsonRequest(baseUrl, method, path, body, token) {
  return fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {})
    },
    body: JSON.stringify(body)
  });
}

function pendingReviewSource() {
  const text = 'Section 1: TEST\nVerified comparison fixture text.';
  return {
    id: 'review-fixture',
    title: 'Review fixture',
    documentType: 'fixture',
    issuingAuthority: 'Test fixture',
    sourceUrl: 'https://official.example.test/law',
    language: 'en',
    version: 'test',
    text,
    checksum: createHash('sha256').update(text, 'utf8').digest('hex'),
    lifecycle: 'pending_verification',
    verificationState: 'unverified',
    reviewRecords: [],
    auditHistory: [],
    chunks: [{ id: '1', content: text, section: 'Section 1: TEST', embedding: null }]
  };
}

function memoryLegalStore(initialSources = []) {
  const records = new Map(initialSources.map((source) => [source.id, source]));
  return {
    async list() { return [...records.values()]; },
    async get(id) { return records.get(id) || null; },
    async upsert(source) { records.set(source.id, source); return source; },
    async remove(id) { return records.delete(id); }
  };
}

function validReview(decision = 'approve') {
  const source = pendingReviewSource();
  return {
    decision,
    officialSourceUrlChecked: source.sourceUrl,
    publicationEvidence: 'Official publication number fixture 123.',
    comparisonMethod: 'manual_full_text',
    comparisonResult: decision === 'approve' ? 'match' : 'mismatch',
    extractedTextSha256: source.checksum,
    ...(decision === 'reject' ? { rejectionReason: 'The extracted text does not match.' } : {})
  };
}

async function withServer(app, run) {
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  try {
    await run(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise((resolveClose, rejectClose) => {
      server.close((error) => error ? rejectClose(error) : resolveClose());
    });
  }
}

async function postChat(baseUrl, body, headers = {}) {
  return fetch(`${baseUrl}/api`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body)
  });
}

async function getFreePort() {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  await new Promise((resolveClose, rejectClose) => {
    server.close((error) => error ? rejectClose(error) : resolveClose());
  });
  return port;
}

const documentEvidence = [{
  title: 'User supplied test material',
  pageNumber: 1,
  content: 'The test evidence describes a legal procedure.'
}];

test('uses Ollama by default and validates safe configuration', () => {
  const config = loadConfig({});
  assert.equal(config.aiProvider, 'ollama');
  assert.equal(config.openRouterApiKey, null);
  assert.equal(config.ollamaBaseUrl, 'http://127.0.0.1:11434');
  assert.throws(() => loadConfig({ AI_PROVIDER: 'unknown' }), /AI_PROVIDER/);
  assert.throws(
    () => loadConfig({ AI_PROVIDER: 'openrouter' }),
    /OPENROUTER_API_KEY is required when AI_PROVIDER is openrouter/
  );
  assert.throws(() => loadConfig({ PORT: 'invalid' }), /PORT/);
  assert.throws(
    () => loadConfig({ OLLAMA_BASE_URL: 'http://user:password@localhost:11434' }),
    /credentials/
  );
  assert.deepEqual(
    loadConfig({ CORS_ORIGINS: 'https://one.example, https://two.example' }).allowedOrigins,
    ['https://one.example', 'https://two.example']
  );
  const credentials = [
    { token: reviewerOneToken, actorId: 'reviewer-one', role: 'legal_reviewer' },
    { token: reviewerTwoToken, actorId: 'reviewer-two', role: 'legal_reviewer' }
  ];
  const securedConfig = loadConfig({ LEGAL_ADMIN_CREDENTIALS: JSON.stringify(credentials) });
  assert.equal(securedConfig.legalAdminPrincipals.length, 2);
  assert.ok(securedConfig.legalAdminPrincipals.every((principal) => !('token' in principal)));
  assert.throws(() => loadConfig({
    LEGAL_ADMIN_CREDENTIALS: JSON.stringify([{ token: 'short', actorId: 'reviewer', role: 'legal_reviewer' }])
  }), /32-character token/);
});

test('anonymous callers cannot mutate or verify legal documents; public search remains available', async () => {
  const app = makeApp({ legalStore: memoryLegalStore() });
  await withServer(app, async (baseUrl) => {
    const mutations = [
      ['POST', '/api/legal/documents', {}],
      ['PUT', '/api/legal/documents/missing', {}],
      ['POST', '/api/legal/documents/missing/reprocess', { text: 'replacement text' }],
      ['DELETE', '/api/legal/documents/missing', {}],
      ['POST', '/api/legal/documents/missing/reviews', { decision: 'approve' }],
      ['PATCH', '/api/legal/documents/missing/lifecycle', { lifecycle: 'active' }]
    ];
    for (const [method, path, body] of mutations) {
      const response = await jsonRequest(baseUrl, method, path, body);
      assert.equal(response.status, 401, `${method} ${path}`);
      assert.doesNotMatch(await response.text(), /test-only/);
    }
    const privateText = await fetch(`${baseUrl}/api/legal/documents/missing/review-material`);
    assert.equal(privateText.status, 401);

    assert.equal((await fetch(`${baseUrl}/api/legal/documents`)).status, 200);
    const search = await fetch(`${baseUrl}/api/legal/search?q=lease`);
    assert.equal(search.status, 200);
    assert.deepEqual((await search.json()).sources, []);
  });
});

test('legal mutations fail closed when no administrator credentials are configured', async () => {
  const app = makeApp({
    config: { legalAdminPrincipals: [] },
    legalStore: memoryLegalStore()
  });
  await withServer(app, async (baseUrl) => {
    const response = await jsonRequest(baseUrl, 'DELETE', '/api/legal/documents/missing', {}, adminToken);
    assert.equal(response.status, 503);
    assert.match((await response.json()).error, /not configured/);
  });
});

test('administrator imports remain unverified and import actions are audited', async () => {
  const store = memoryLegalStore();
  const app = makeApp({ legalStore: store });
  await withServer(app, async (baseUrl) => {
    const body = {
      id: 'api-import-fixture',
      title: 'API import fixture',
      documentType: 'fixture',
      issuingAuthority: 'Test fixture',
      sourceUrl: 'https://official.example.test/fixture',
      language: 'en',
      text: 'Section 1: TEST\nExample text for an imported fixture.'
    };
    const forbiddenReviewerImport = await jsonRequest(
      baseUrl,
      'POST',
      '/api/legal/documents',
      body,
      reviewerOneToken
    );
    assert.equal(forbiddenReviewerImport.status, 403);

    const imported = await jsonRequest(baseUrl, 'POST', '/api/legal/documents', body, adminToken);
    assert.equal(imported.status, 201);
    const record = await store.get('api-import-fixture');
    assert.equal(record.lifecycle, 'imported');
    assert.equal(record.verificationState, 'unverified');
    assert.equal(record.text, body.text);
    assert.deepEqual(record.reviewRecords, []);
    assert.equal(record.auditHistory[0].action, 'document_imported');
    assert.equal(record.auditHistory[0].actorId, 'test-admin');

    const invalidActivation = await jsonRequest(
      baseUrl,
      'PATCH',
      '/api/legal/documents/api-import-fixture/lifecycle',
      { lifecycle: 'active' },
      adminToken
    );
    assert.equal(invalidActivation.status, 409);

    const listing = await fetch(`${baseUrl}/api/legal/documents`);
    const data = await listing.json();
    assert.equal(data.sources[0].lifecycle, 'imported');
    assert.equal(data.sources[0].verificationState, 'unverified');
    assert.equal(JSON.stringify(data).includes('reviewRecords'), false);
  });
});

test('structured reviews require two distinct reviewers before administrator activation', async () => {
  const store = memoryLegalStore([pendingReviewSource()]);
  const app = makeApp({ legalStore: store });
  await withServer(app, async (baseUrl) => {
    const missingEvidence = await jsonRequest(
      baseUrl,
      'POST',
      '/api/legal/documents/review-fixture/reviews',
      { decision: 'approve' },
      reviewerOneToken
    );
    assert.equal(missingEvidence.status, 400);

    const reviewMaterial = await fetch(`${baseUrl}/api/legal/documents/review-fixture/review-material`, {
      headers: { Authorization: `Bearer ${reviewerOneToken}` }
    });
    const material = await reviewMaterial.json();
    assert.equal(reviewMaterial.status, 200);
    assert.equal(material.reviewable, true);
    assert.equal(material.text, pendingReviewSource().text);

    const invalidTransition = await jsonRequest(
      baseUrl,
      'PATCH',
      '/api/legal/documents/review-fixture/lifecycle',
      { lifecycle: 'active' },
      adminToken
    );
    assert.equal(invalidTransition.status, 409);

    const first = await jsonRequest(
      baseUrl,
      'POST',
      '/api/legal/documents/review-fixture/reviews',
      validReview(),
      reviewerOneToken
    );
    assert.equal(first.status, 201);
    assert.equal((await first.json()).verificationState, 'pending_review');

    const duplicateReviewer = await jsonRequest(
      baseUrl,
      'POST',
      '/api/legal/documents/review-fixture/reviews',
      validReview(),
      reviewerOneToken
    );
    assert.equal(duplicateReviewer.status, 409);

    const second = await jsonRequest(
      baseUrl,
      'POST',
      '/api/legal/documents/review-fixture/reviews',
      validReview(),
      reviewerTwoToken
    );
    assert.equal(second.status, 201);
    assert.equal((await second.json()).verificationState, 'verified');
    assert.equal((await store.get('review-fixture')).lifecycle, 'pending_verification');

    const activate = await jsonRequest(
      baseUrl,
      'PATCH',
      '/api/legal/documents/review-fixture/lifecycle',
      { lifecycle: 'active' },
      adminToken
    );
    assert.equal(activate.status, 200);

    const search = await fetch(`${baseUrl}/api/legal/search?q=comparison+fixture`);
    const results = await search.json();
    assert.equal(results.sources.length, 1);
    assert.equal(results.sources[0].lifecycle, 'active');
    assert.equal(results.sources[0].verificationStatus, 'verified');

    const auditResponse = await fetch(`${baseUrl}/api/legal/documents/review-fixture/audit`, {
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    const audit = await auditResponse.json();
    assert.equal(audit.reviews.length, 2);
    assert.deepEqual(audit.reviews.map((review) => review.reviewerId), ['reviewer-one', 'reviewer-two']);
    assert.deepEqual(audit.auditHistory.map((entry) => entry.action), [
      'review_approved',
      'review_approved',
      'lifecycle_changed'
    ]);
    assert.equal(audit.auditHistory[0].reviewReference, audit.reviews[0].id);
    assert.equal(audit.auditHistory[2].reviewReference.length, 2);

    const withdraw = await jsonRequest(
      baseUrl,
      'DELETE',
      '/api/legal/documents/review-fixture',
      {},
      adminToken
    );
    assert.equal(withdraw.status, 204);
    assert.equal((await store.get('review-fixture')).lifecycle, 'withdrawn');
    assert.equal((await store.get('review-fixture')).auditHistory.at(-1).action, 'document_withdrawn');
  });
});

test('starts with local provider configuration and no OpenRouter key', async () => {
  const port = await getFreePort();
  const child = spawn(process.execPath, ['--watch', 'index.js'], {
    cwd: serverDirectory,
    env: {
      ...process.env,
      AI_PROVIDER: 'ollama',
      OPENROUTER_API_KEY: '',
      PORT: String(port)
    },
    stdio: ['ignore', 'ignore', 'pipe']
  });
  let stderr = '';
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => { stderr += chunk; });

  try {
    const deadline = Date.now() + 5000;
    let response;
    while (Date.now() < deadline) {
      try {
        response = await fetch(`http://127.0.0.1:${port}/api/health`);
        break;
      } catch {
        await new Promise((resolveDelay) => setTimeout(resolveDelay, 50));
      }
    }

    assert.ok(response, `Server did not start. ${stderr}`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { status: 'ok' });
  } finally {
    if (child.exitCode === null) {
      const exited = once(child, 'exit');
      child.kill();
      await exited;
    }
  }
});

test('health endpoint is minimal, safe, and has security headers', async () => {
  await withServer(makeApp(), async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: allowedOrigin }
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { status: 'ok' });
    assert.equal(response.headers.get('access-control-allow-origin'), allowedOrigin);
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  });
});

test('AI status exposes availability but no provider URL or credentials', async () => {
  await withServer(makeApp(), async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/ai/status`);
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.defaultProvider, 'ollama');
    assert.equal(body.providers.ollama.available, true);
    assert.deepEqual(body.providers.ollama.models, ['llama3.2:latest']);
    assert.equal(body.providers.openrouter.configured, true);
    assert.doesNotMatch(JSON.stringify(body), /test-only-key|127\.0\.0\.1|11434/);
  });
});

test('rejects disallowed CORS origins', async () => {
  await withServer(makeApp(), async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/health`, {
      headers: { Origin: 'https://not-allowed.example' }
    });
    assert.equal(response.status, 403);
    assert.deepEqual(await response.json(), { error: 'Request origin is not allowed.' });
    assert.equal(response.headers.get('access-control-allow-origin'), null);
  });
});

test('validates prompt, conversation history, provider, and evidence', async () => {
  await withServer(makeApp(), async (baseUrl) => {
    const invalidRequests = [
      { prompt: ' ' },
      { prompt: 'question', history: [{ role: 'system', content: 'not allowed' }] },
      { prompt: 'question', history: Array.from({ length: 21 }, () => ({ role: 'user', content: 'old' })) },
      { prompt: 'question', history: Array.from({ length: 6 }, () => ({ role: 'user', content: 'x'.repeat(4000) })) },
      { prompt: 'x'.repeat(4001) },
      { prompt: 'question', history: [{ role: 'user', content: 'x'.repeat(4001) }] },
      { prompt: 'question', provider: 'untrusted' },
      { prompt: 'question', language: 'unknown' },
      { prompt: 'question', evidence: [{ title: 'Missing content' }] },
      { prompt: 'question', evidence: [{ title: 'Long evidence', content: 'x'.repeat(4001) }] }
    ];

    for (const body of invalidRequests) {
      const response = await postChat(baseUrl, body);
      assert.equal(response.status, 400);
      assert.equal(typeof (await response.json()).error, 'string');
    }
  });
});

test('rejects request bodies over the configured size limit', async () => {
  await withServer(makeApp(), async (baseUrl) => {
    const response = await postChat(baseUrl, { prompt: 'x'.repeat(70 * 1024) });
    assert.equal(response.status, 413);
    assert.deepEqual(await response.json(), { error: 'Request body is too large.' });
  });
});

test('preserves the reply contract and avoids a duplicate current prompt', async () => {
  let providerRequest;
  const app = makeApp({
    fetchImpl: async (url, options) => {
      if (url.toString().startsWith('https://openrouter.ai/')) {
        providerRequest = { url, options };
        return new Response(JSON.stringify({
          choices: [{ message: { content: 'Grounded test response' } }]
        }), { headers: { 'Content-Type': 'application/json' } });
      }
      return providerResponse(url.toString());
    }
  });

  await withServer(app, async (baseUrl) => {
    const response = await postChat(baseUrl, {
      prompt: 'current question',
      provider: 'openrouter',
      history: [{ role: 'user', content: 'current question' }],
      evidence: documentEvidence
    });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.reply, 'Grounded test response');
    assert.equal(body.provider.name, 'openrouter');
    assert.equal(body.sources[0].localDocument, true);
    assert.equal(body.sources[0].verificationStatus, 'user-provided');
    assert.equal(body.sources[0].lifecycle, undefined);
    assert.equal(body.sources[0].sourceId, undefined);
    const sentMessages = JSON.parse(providerRequest.options.body).messages;
    assert.equal(sentMessages.filter((message) => message.content.includes('current question')).length, 1);
    assert.equal(providerRequest.options.headers.Authorization, 'Bearer test-only-key');
  });
});

test('declines legal answers when no verified source or document evidence exists', async () => {
  let providerCalled = false;
  const app = makeApp({
    legalStore: { async list() { return []; } },
    fetchImpl: async () => {
      providerCalled = true;
      return providerResponse('http://127.0.0.1/api/chat');
    }
  });

  await withServer(app, async (baseUrl) => {
    const response = await postChat(baseUrl, { prompt: 'What does Nepal law say?' });
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.match(body.reply, /not have enough verified legal sources/i);
    assert.deepEqual(body.sources, []);
    assert.equal(providerCalled, false);
  });
});

test('does not silently fall back when OpenRouter is selected without a key', async () => {
  const app = makeApp({
    config: {
      aiProvider: 'ollama',
      aiTimeoutMs: 1000,
      ollamaBaseUrl: 'http://127.0.0.1:11434',
      ollamaModel: 'llama3.2:latest',
      ollamaEmbeddingModel: 'nomic-embed-text:latest',
      openRouterApiKey: null,
      openRouterModel: 'openai/test-model',
      allowedOrigins: [allowedOrigin]
    },
    fetchImpl: async () => {
      throw new Error('A provider request should not be made.');
    }
  });

  await withServer(app, async (baseUrl) => {
    const response = await postChat(baseUrl, {
      prompt: 'Explain this test excerpt.',
      provider: 'openrouter',
      evidence: documentEvidence
    });
    assert.equal(response.status, 502);
    assert.deepEqual(await response.json(), {
      reply: 'The selected AI provider is temporarily unavailable.'
    });
  });
});

test('rate limits API requests with a safe response', async () => {
  await withServer(makeApp({ rateLimitMax: 2 }), async (baseUrl) => {
    for (let request = 0; request < 3; request += 1) {
      const response = await fetch(`${baseUrl}/api/health`);
      assert.equal(response.status, 200);
    }

    const first = await fetch(`${baseUrl}/api/ai/status`);
    const second = await fetch(`${baseUrl}/api/legal/documents`);
    assert.equal(first.status, 200);
    assert.equal(second.status, 200);
    const limited = await fetch(`${baseUrl}/api/ai/status`);
    assert.equal(limited.status, 429);
    assert.deepEqual(await limited.json(), { error: 'Too many requests. Please try again later.' });
  });
});

test('provider failures do not expose provider details or user content', async () => {
  const privatePrompt = 'private test prompt';
  const privateKey = 'test-only-sensitive-key';
  const logger = { errors: [], error(...args) { this.errors.push(args); } };
  const app = makeApp({
    config: {
      ...makeApp().locals?.config,
      aiProvider: 'ollama',
      aiTimeoutMs: 1000,
      ollamaBaseUrl: 'http://127.0.0.1:11434',
      ollamaModel: 'llama3.2:latest',
      ollamaEmbeddingModel: 'nomic-embed-text:latest',
      openRouterApiKey: privateKey,
      openRouterModel: 'openai/test-model',
      allowedOrigins: [allowedOrigin]
    },
    logger,
    fetchImpl: async () => {
      throw new Error(`${privateKey} ${privatePrompt} internal provider detail`);
    }
  });

  await withServer(app, async (baseUrl) => {
    const response = await postChat(baseUrl, {
      prompt: privatePrompt,
      provider: 'openrouter',
      evidence: documentEvidence
    });
    assert.equal(response.status, 502);
    const responseText = await response.text();
    assert.doesNotMatch(responseText, new RegExp(privateKey));
    assert.doesNotMatch(responseText, new RegExp(privatePrompt));
    assert.doesNotMatch(JSON.stringify(logger.errors), new RegExp(privateKey));
    assert.doesNotMatch(JSON.stringify(logger.errors), new RegExp(privatePrompt));
  });
});

test('provider timeouts return a safe service error', async () => {
  const app = makeApp({
    config: {
      aiProvider: 'ollama',
      aiTimeoutMs: 10,
      ollamaBaseUrl: 'http://127.0.0.1:11434',
      ollamaModel: 'llama3.2:latest',
      ollamaEmbeddingModel: 'nomic-embed-text:latest',
      openRouterApiKey: null,
      openRouterModel: 'openai/test-model',
      allowedOrigins: [allowedOrigin]
    },
    fetchImpl: (_url, { signal }) => new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => {
        const error = new Error('request aborted');
        error.name = 'AbortError';
        reject(error);
      }, { once: true });
    })
  });

  await withServer(app, async (baseUrl) => {
    const response = await postChat(baseUrl, {
      prompt: 'timeout test',
      evidence: documentEvidence
    });
    assert.equal(response.status, 502);
    assert.deepEqual(await response.json(), {
      reply: 'The selected AI provider is temporarily unavailable.'
    });
  });
});
