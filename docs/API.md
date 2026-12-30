# API

- `GET /api/health` — minimal readiness response.
- `GET /api/ai/status` — provider availability and configured OpenRouter model.
- `POST /api` — source-grounded chat.
- `GET /api/legal/documents` — local library metadata.
- `POST /api/legal/documents` — administrator imports source text as `imported` / `unverified`.
- `PUT /api/legal/documents/:id` — administrator edits metadata; fingerprinted changes invalidate verification.
- `POST /api/legal/documents/:id/reprocess` — administrator reprocesses text and resets lifecycle/review state.
- `POST /api/legal/documents/:id/reviews` — legal reviewer submits structured approval/rejection evidence.
- `PATCH /api/legal/documents/:id/lifecycle` — administrator performs a validated lifecycle transition.
- `DELETE /api/legal/documents/:id` — administrator soft-withdraws, retaining source and audit history.
- `GET /api/legal/documents/:id/audit` — administrator or legal reviewer reads review and audit history.
- `GET /api/legal/documents/:id/review-material` — authenticated administrator/reviewer reads retained extracted text for comparison.
- `GET /api/legal/search?q=...` — search only active, verified source excerpts with two current independent approvals.
- `GET /api/legal/registry` — official source registry.

All mutating routes require `Authorization: Bearer <configured-token>`. Administrator credentials are configured only in the backend `LEGAL_ADMIN_CREDENTIALS`; missing configuration disables mutations with `503`. Reviewer credentials have the `legal_reviewer` role. Configure unique reviewer IDs/tokens for two-person review.

Review request fields: `decision` (`approve` or `reject`), `officialSourceUrlChecked` (HTTPS), `publicationEvidence`, `comparisonMethod` (`manual_full_text`, `source_file_hash`, or `page_by_page`), `comparisonResult` (`match` or `mismatch`), and `extractedTextSha256` (must match stored text). Optional fields: `originalFileSha256`, `reviewNotes`; rejection also requires `rejectionReason`. Reviewer identity and role come from the authenticated credential, never the request body.

Chat request fields are `prompt`, `history`, `evidence`, `provider`, `model`, and `language`.
