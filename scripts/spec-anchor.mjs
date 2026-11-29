/**
 * The normative anchor, in one place.
 *
 * This constant is the identifier of the specification copy that
 * REGISTRY-DESIGN.md is written against. `scripts/verify-spec.mjs` checks a
 * file against it; `test/spec-anchor.test.ts` checks the PROSE against it, so
 * the README and the design document cannot go on describing a pin the code
 * has moved past.
 *
 * That second check exists because it has now happened twice: a fact is
 * corrected in code and left standing in the sentence beside it. On 16
 * September the pin moved here and in the design document while the README
 * still named the 8 September working copy — the code right, the prose
 * describing the state before it, and nothing to notice.
 *
 * `abbreviate()` is exported for the same reason: the shortened form the
 * README prints is DERIVED from the hash rather than typed beside it.
 */

export const SPEC_ANCHOR = {
  /**
   * Where a copy sits, relative to the directory holding this repository: a
   * checkout of OSTERA's Working Group repository
   * (github.com/OSTERA-org-Working-Groups/cnscp). `verify-spec` also takes a path.
   */
  file: 'cnscp/03-Work-Items/cnscp/v1.0/draft-ts-cnscp-01.pdf',
  // SHA-512, because that is the checksum OSTERA publishes for the file: the
  // pin is OSTERA's number, checkable against its SHA512SUMS, not one of ours.
  sha512: 'afcb5f5f70320dc991583c9811ef1c2a1eb79ed84a396496497caba9103cba6ff14dbec1cb0ecb00c709bd1d6dcbf66d9a1b84c1186b77aa29730402b6179223',
  bytes: 672109,
  assembled: 'released 17 November 2026',
  sections: '§1–§11 and Appendices 1–5 · editors Toby Considine and Anto Budiardjo',
  // Version 1.0, Working Group Draft 01 (draft-ts-cnscp-01). OSTERA serves the
  // same bytes here, so the pin can be checked by anyone:
  published: 'https://wg.ostera.org/cnscp/work-items/cnscp/v1.0/draft-ts-cnscp-01.pdf',
  checksums: 'https://wg.ostera.org/cnscp/work-items/cnscp/v1.0/SHA512SUMS',
};

// Prior anchors, for the record:
//   072d4435…be6c0e   16 Sept 2026, 136,899 bytes (SHA-256) — the published 2026
//                     revision, cnscp-2026-specification.md at
//                     github.com/CNSCP/specification, where it is kept as history.
//                     Draft 01 changed no normative text: every sentence carrying a
//                     requirement keyword in §1–§10 appears verbatim, and §6–§10 are
//                     word for word identical. What changed is structure — OSTERA's
//                     template relocated §2.2 → §5.5, §2.3 → §9.8, §4 → §3.3 and
//                     §5 → §6.9, and Appendices A–C became 3–5 — so fourteen
//                     citations here moved and the rest did not.
//   442043a7…8a712c8  8 Sept 2026, 134,887 bytes — the working copy this design
//                     was written against, one directory above the repository as
//                     cnscp_2026_spec_clean_read_s1-10.md. The 16 Sept publication
//                     changed no normative text: the same 108 normative sentences,
//                     every §1–§10 subsection heading identical; what was added is
//                     front matter (provenance, requirements language, terminology,
//                     clause status, reading order) and Appendix C, open issues.
//   bbeec3f7…22be09b  26 Aug 2026, 88,501 bytes — archived alongside it. The re-read
//                     that moved that pin: Unpublished rename, Registry-holds-no-
//                     unpublished-content, Channels, Default; design v0.6 has the deltas.

/** The short form the README prints: first eight, ellipsis, last six. */
export function abbreviate(hash = SPEC_ANCHOR.sha512) {
  return `${hash.slice(0, 8)}…${hash.slice(-6)}`;
}
