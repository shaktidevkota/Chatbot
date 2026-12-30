# Security

- Helmet headers and explicit CORS origin allow-list.
- In-memory API rate limiting.
- 64 KB JSON body limit and validated chat fields.
- Server-only provider credentials.
- Local legal library writes use atomic temporary files and private modes.
- PDF files remain in browser storage and are not uploaded.
- Retrieved text is wrapped as untrusted evidence.
- Legal source mutation endpoints require a configured bearer credential with an appropriate role; with no configured credentials, mutations return `503`.
- Verification evidence is structured, bound to the extracted-text checksum and document metadata fingerprint, and requires approvals from two distinct `legal_reviewer` principals.
- Lifecycle transitions and review actions append actor, timestamp, state, and review-reference audit events.
- Document deletion is a soft withdrawal, preserving source and audit records.

Configure unique 32-character-or-longer tokens in `LEGAL_ADMIN_CREDENTIALS` in `server/.env` or the server environment. Keep reviewer and admin tokens private. The application stores only SHA-256 token hashes in runtime configuration and never returns them through the API. Use HTTPS for any non-loopback deployment; bearer credentials sent over plain HTTP can be intercepted.

This is a small shared-secret administrator mechanism, not user accounts, SSO, credential rotation tooling, or identity proofing. Reviewer IDs/roles are only as trustworthy as the person controlling each configured token. The JSON audit history is not cryptographically tamper-evident and a filesystem administrator can rewrite it. There is no authentication or multi-user isolation for general chat/case data. Do not expose confidential case materials publicly. Browser IndexedDB is not encrypted.
