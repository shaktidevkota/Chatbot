import { createHash, randomUUID } from 'node:crypto';

export const DOCUMENT_LIFECYCLES = Object.freeze([
  'imported',
  'pending_verification',
  'active',
  'superseded',
  'outdated',
  'repealed',
  'withdrawn'
]);

export const VERIFICATION_STATES = Object.freeze([
  'unverified',
  'pending_review',
  'verified',
  'rejected'
]);

const transitions = {
  imported: new Set(['pending_verification', 'withdrawn']),
  pending_verification: new Set(['active', 'withdrawn']),
  active: new Set(['superseded', 'outdated', 'repealed', 'withdrawn']),
  superseded: new Set(['withdrawn']),
  outdated: new Set(['withdrawn']),
  repealed: new Set(['withdrawn']),
  withdrawn: new Set()
};

export function documentFingerprint(source) {
  const identity = {
    id: source.id,
    title: source.title,
    documentType: source.documentType,
    issuingAuthority: source.issuingAuthority,
    sourceUrl: source.sourceUrl,
    publicationDate: source.publicationDate || null,
    actIdentifier: source.actIdentifier || null,
    language: source.language,
    version: source.version || null,
    amendmentMetadata: source.amendmentMetadata || null,
    checksum: source.checksum
  };
  return createHash('sha256').update(JSON.stringify(identity), 'utf8').digest('hex');
}

export function countCurrentApprovals(source) {
  const fingerprint = documentFingerprint(source);
  const approvers = new Set(
    (Array.isArray(source.reviewRecords) ? source.reviewRecords : [])
      .filter((record) =>
        record.decision === 'approve' &&
        record.documentFingerprint === fingerprint &&
        typeof record.reviewerId === 'string'
      )
      .map((record) => record.reviewerId)
  );
  return approvers.size;
}

export function isAuthoritativeCurrent(source) {
  return source?.lifecycle === 'active' &&
    source?.verificationState === 'verified' &&
    countCurrentApprovals(source) >= 2;
}

export function assertLifecycleTransition(current, next) {
  if (!DOCUMENT_LIFECYCLES.includes(next)) {
    throw new Error('Document lifecycle value is invalid.');
  }
  if (!transitions[current]?.has(next)) {
    throw new Error(`Document lifecycle cannot transition from ${current} to ${next}.`);
  }
}

export function appendAuditEvent(source, {
  action,
  actorId = null,
  reviewReference = null,
  previousState = {
    lifecycle: source.lifecycle ?? null,
    verificationState: source.verificationState ?? null
  },
  timestamp = new Date().toISOString()
}) {
  if (!Array.isArray(source.auditHistory)) source.auditHistory = [];
  source.auditHistory.push({
    id: randomUUID(),
    documentId: source.id,
    previousState,
    newState: {
      lifecycle: source.lifecycle ?? null,
      verificationState: source.verificationState ?? null
    },
    action,
    actorId,
    timestamp,
    reviewReference
  });
}
