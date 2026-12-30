import { createEmbeddings } from '../ai/providers.js';
import { isAuthoritativeCurrent } from './lifecycle.js';

const STOP_WORDS = new Set([
  'about', 'after', 'against', 'among', 'and', 'are', 'can', 'could', 'for',
  'from', 'have', 'into', 'is', 'legal', 'law', 'more', 'should', 'that',
  'the', 'their', 'this', 'what', 'when', 'where', 'which', 'with', 'would'
]);

function tokenize(text) {
  return new Set(
    (text.toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu) || [])
      .filter((token) => token.length > 1 && !STOP_WORDS.has(token))
  );
}

function cosineSimilarity(left, right) {
  if (!Array.isArray(left) || left.length !== right.length || left.length === 0) {
    return 0;
  }

  let dot = 0;
  let leftMagnitude = 0;
  let rightMagnitude = 0;
  for (let index = 0; index < left.length; index += 1) {
    dot += left[index] * right[index];
    leftMagnitude += left[index] ** 2;
    rightMagnitude += right[index] ** 2;
  }

  if (leftMagnitude === 0 || rightMagnitude === 0) {
    return 0;
  }
  return dot / (Math.sqrt(leftMagnitude) * Math.sqrt(rightMagnitude));
}

function keywordScore(queryTerms, content) {
  if (queryTerms.size === 0) {
    return 0;
  }
  const contentTerms = tokenize(content);
  let matches = 0;
  for (const term of queryTerms) {
    if (contentTerms.has(term)) {
      matches += 1;
    }
  }
  return matches / queryTerms.size;
}

export async function searchLegalSources(query, {
  store,
  config,
  fetchImpl = fetch,
  limit = 6,
  filters = {}
}) {
  const sources = await store.list();
  const verifiedSources = sources.filter((source) => {
    if (!isAuthoritativeCurrent(source)) return false;
    if (filters.issuingAuthority && source.issuingAuthority !== filters.issuingAuthority) return false;
    if (filters.documentType && source.documentType !== filters.documentType) return false;
    if (filters.language && source.language !== filters.language) return false;
    if (filters.verificationStatus && source.verificationState !== filters.verificationStatus) return false;
    if (filters.sourceId && source.id !== filters.sourceId) return false;
    return true;
  });
  const queryTerms = tokenize(query);
  let queryEmbedding = null;
  let retrievalMode = 'keyword';

  if (verifiedSources.some((source) => source.chunks.some((chunk) => chunk.embedding))) {
    try {
      [queryEmbedding] = await createEmbeddings([query], config, fetchImpl);
      retrievalMode = 'hybrid';
    } catch {
      retrievalMode = 'keyword';
    }
  }

  const candidates = [];
  const seen = new Set();
  for (const source of verifiedSources) {
    for (const chunk of Array.isArray(source.chunks) ? source.chunks : []) {
      const keywords = keywordScore(queryTerms, `${chunk.chapter || ''}\n${chunk.section || ''}\n${chunk.content}`);
      const semantic = queryEmbedding && chunk.embedding
        ? Math.max(0, cosineSimilarity(queryEmbedding, chunk.embedding))
        : 0;
      const score = queryEmbedding && chunk.embedding
        ? (semantic * 0.7) + (keywords * 0.3)
        : keywords;

      if (keywords >= 0.2 || semantic >= 0.58) {
        const duplicateKey = `${source.id}:${chunk.section || ''}:${chunk.content.trim().slice(0, 500)}`;
        if (!seen.has(duplicateKey)) {
          seen.add(duplicateKey);
          candidates.push({ source, chunk, score });
        }
      }
    }
  }

  return {
    retrievalMode,
    results: candidates
      .sort((left, right) => right.score - left.score)
      .slice(0, limit)
      .map(({ source, chunk }) => ({
        sourceId: source.id,
        title: source.title,
        documentType: source.documentType,
        issuingAuthority: source.issuingAuthority,
        sourceUrl: source.sourceUrl,
        language: source.language,
        version: source.version || null,
        publicationDate: source.publicationDate || null,
        actIdentifier: source.actIdentifier || null,
        lifecycle: source.lifecycle,
        verificationState: source.verificationState,
        verificationStatus: 'verified',
        section: chunk.section,
        chapter: chunk.chapter || null,
        hierarchy: chunk.hierarchy || [],
        pageRange: chunk.pageRange || null,
        structureUncertain: Boolean(chunk.structureUncertain),
        excerpt: chunk.content
      }))
  };
}
