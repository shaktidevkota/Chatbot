import { createHash } from 'node:crypto';

const defaultCorsOrigins = [
  'https://chatbot-sand-sigma-94.vercel.app',
  'https://chatbot-sotf.onrender.com',
  'http://localhost:5173'
];

function loadLegalAdminPrincipals(env) {
  const raw = env.LEGAL_ADMIN_CREDENTIALS?.trim();
  if (!raw) return [];

  let credentials;
  try {
    credentials = JSON.parse(raw);
  } catch {
    throw new Error('LEGAL_ADMIN_CREDENTIALS must be a valid JSON array.');
  }
  if (!Array.isArray(credentials) || credentials.length === 0 || credentials.length > 20) {
    throw new Error('LEGAL_ADMIN_CREDENTIALS must contain between 1 and 20 credentials.');
  }

  const actorIds = new Set();
  const tokenHashes = new Set();
  return credentials.map((credential) => {
    if (
      !credential ||
      typeof credential !== 'object' ||
      typeof credential.token !== 'string' ||
      credential.token.length < 32 ||
      typeof credential.actorId !== 'string' ||
      !/^[\w.@:-]{1,100}$/.test(credential.actorId) ||
      !['admin', 'legal_reviewer'].includes(credential.role)
    ) {
      throw new Error('Each legal administrator credential requires a 32-character token, valid actor ID, and supported role.');
    }

    const tokenHash = createHash('sha256').update(credential.token, 'utf8').digest('hex');
    if (actorIds.has(credential.actorId) || tokenHashes.has(tokenHash)) {
      throw new Error('Legal administrator credentials must have distinct actor IDs and tokens.');
    }
    actorIds.add(credential.actorId);
    tokenHashes.add(tokenHash);
    return {
      actorId: credential.actorId,
      role: credential.role,
      tokenHash
    };
  });
}

function readInteger(env, key, fallback, minimum, maximum) {
  const value = Number(env[key] || fallback);
  if (!Number.isInteger(value) || value < minimum || value > maximum) {
    throw new Error(`${key} must be an integer between ${minimum} and ${maximum}.`);
  }
  return value;
}

function normalizeBaseUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error('OLLAMA_BASE_URL must be a valid HTTP or HTTPS URL.');
  }

  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) {
    throw new Error('OLLAMA_BASE_URL must not include credentials, a query, or a fragment.');
  }
  return url.toString().replace(/\/$/, '');
}

export function loadConfig(env = process.env) {
  const provider = env.AI_PROVIDER?.trim().toLowerCase() || 'ollama';
  if (!['ollama', 'openrouter'].includes(provider)) {
    throw new Error('AI_PROVIDER must be ollama or openrouter.');
  }
  const openRouterApiKey = env.OPENROUTER_API_KEY?.trim() || null;
  if (provider === 'openrouter' && !openRouterApiKey) {
    throw new Error('OPENROUTER_API_KEY is required when AI_PROVIDER is openrouter.');
  }

  const configuredOrigins = env.CORS_ORIGINS === undefined
    ? defaultCorsOrigins
    : env.CORS_ORIGINS.split(',').map((origin) => origin.trim()).filter(Boolean);

  return {
    aiProvider: provider,
    aiTimeoutMs: readInteger(env, 'AI_TIMEOUT_MS', 60000, 1000, 300000),
    allowedOrigins: [...new Set(configuredOrigins)],
    ollamaBaseUrl: normalizeBaseUrl(env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434'),
    ollamaModel: env.OLLAMA_MODEL?.trim() || 'llama3.2:latest',
    ollamaEmbeddingModel: env.OLLAMA_EMBEDDING_MODEL?.trim() || 'nomic-embed-text:latest',
    openRouterApiKey,
    openRouterModel: env.OPENROUTER_MODEL?.trim() || 'openai/gpt-3.5-turbo',
    legalAdminPrincipals: loadLegalAdminPrincipals(env),
    port: readInteger(env, 'PORT', 5000, 1, 65535)
  };
}
