# Legal Sources

The application does not bundle a legal corpus. Do not import real legal documents until the publisher, text, version, and rights have been checked.

Prepare UTF-8 JSON with `id`, `title`, `documentType`, `issuingAuthority`, `sourceUrl`, `language`, and `text`. Optional fields include publication date, act identifier, version, and amendment metadata. CLI imports always start as lifecycle `imported` and verification state `unverified`; CLI flags cannot verify a document.

```powershell
npm run legal:ingest --prefix server -- --file .\source.json
```

### Lifecycle and verification

Document lifecycle values: `imported`, `pending_verification`, `active`, `superseded`, `outdated`, `repealed`, and `withdrawn`.

Verification states: `unverified`, `pending_review`, `verified`, and `rejected`.

Legal answer retrieval accepts only `active` documents with `verified` state and two distinct approval records matching the current document fingerprint. Imported or pending materials, rejected materials, and superseded/outdated/repealed/withdrawn materials cannot be used as authoritative legal sources. Activation is a separate administrator action after verification.

An administrator moves an import to `pending_verification`. Two separately configured `legal_reviewer` credentials must each submit:

- The HTTPS official source page checked.
- Publication/document evidence.
- A comparison method and matching result.
- The SHA-256 of the extracted text (must match the stored checksum).
- Optional original-file SHA-256 and review notes.

The authenticated credential supplies reviewer identity and role; request bodies cannot impersonate reviewers. Approvals are immutable through ordinary API endpoints. Rejected documents must be reprocessed before another review. Reprocessing or changing fingerprinted metadata invalidates verification and requires fresh approvals. An administrator then transitions the verified document to `active`.

### Legacy store migration

Migration is explicit, repeatable, and does not run at server startup. It creates a unique `.bak` copy before writing changes. Old records are preserved, but old `verified` labels become `legacyVerificationStatus`; every legacy record is mapped to `pending_verification` + `unverified` with no review approvals. It does not delete documents or invent review records.

```powershell
npm run legal:migrate --prefix server
```

An optional `--file <path>` targets a specific JSON file. Inspect and protect the printed backup path before any manual recovery. The migration has not been run against the local workspace store in this milestone because `server/data/legal-library.json` was absent.

Verification is a human attestation, not automatic proof of authenticity, accuracy, copyright permission, or current legal force. Two configured reviewers reduce single-reviewer error but do not establish the reviewers' real-world identities. The current storage/audit format is not tamper-evident.

New imports retain the extracted source text and expose it only through the authenticated review-material endpoint; public document listings do not return it. PDF original bytes are not retained by this milestone. An optional original-file hash is recorded as reviewer-supplied evidence and is not independently recomputed by the server. Current imports still accept extracted text JSON; the human reviewer must compare it to the publisher's source. Migrated legacy documents without preserved full text must be reprocessed before review.
