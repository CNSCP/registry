#!/usr/bin/env node
/**
 * Verify the normative anchor.
 *
 * REGISTRY-DESIGN.md is written against one identifiable copy of the CNS/CP
 * specification: Version 1.0, Working Group Draft 01, released by the OSTERA
 * CNSCP Working Group on 17 November 2026 as draft-ts-cnscp-01.pdf. Every
 * `spec §n` citation in the design means that file and no other. OSTERA serves
 * the file and publishes its SHA-512, so anyone can check the pin — but not
 * the need for one: a Working Group draft still revises.
 *
 *   node scripts/verify-spec.mjs                 the default location (see SPEC_ANCHOR.file)
 *   node scripts/verify-spec.mjs <path>          a copy held anywhere
 *   CNSCP_SPEC=<path> node scripts/verify-spec.mjs
 *
 * The hazard this guards against is silent drift: the working copy is revised,
 * the design's citations quietly stop matching, and nothing notices until
 * someone implements to a section that has moved. A hash turns "the 2026
 * revision" from a description into an identifier.
 *
 * Semantics are deliberate:
 *
 *   absent   → SKIP. The spec is not in this repository and is not expected to
 *              be; a contributor without a copy is not failing anything.
 *   present, matching   → PASS.
 *   present, different  → FAIL, loudly, naming both hashes. The revision moved,
 *              and the design must be re-read against it before anything built
 *              on those citations is trusted.
 *
 * Update the expected hash ONLY together with a re-read of the design against
 * the new revision. Bumping it to make this pass is the one thing that makes
 * the check worthless.
 */

import { createHash } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SPEC_ANCHOR } from './spec-anchor.mjs';

// The pin itself lives in one place, so the documents can be checked against
// the same constant this script checks the file against (test/spec-anchor.test.ts).
const EXPECTED = SPEC_ANCHOR;

const here = dirname(fileURLToPath(import.meta.url));
// The specification is a work item of the OSTERA CNSCP Working Group, held in
// OSTERA's repository and outside THIS repository's version control, so the
// hash remains the identifier rather than a commit of ours. By default the
// file is looked for in a checkout of that repository beside this one; a path
// on the command line, or in CNSCP_SPEC, names a copy held anywhere else.
const given = process.argv[2] ?? process.env.CNSCP_SPEC;
const specPath = given ? resolve(given) : resolve(here, '../..', EXPECTED.file);

if (!existsSync(specPath)) {
  console.log(`SKIP  ${given ?? EXPECTED.file} is not present.`);
  console.log(`      This repository does not carry the specification. It is public — fetch the pinned`);
  console.log(`      file and pass its path, or clone OSTERA's Working Group repository beside this one:`);
  console.log(`        ${EXPECTED.published}`);
  console.log(`      Expected at: ${specPath}`);
  process.exit(0);
}

const bytes = readFileSync(specPath);
const actual = createHash('sha512').update(bytes).digest('hex');

if (actual === EXPECTED.sha512) {
  console.log(`OK    ${given ?? EXPECTED.file}`);
  console.log(`      sha512 ${actual}`);
  console.log(`      ${bytes.length.toLocaleString()} bytes · ${EXPECTED.assembled}`);
  console.log(`      ${EXPECTED.sections}`);
  console.log(`      published at ${EXPECTED.published}`);
  console.log(`      checksum also published by OSTERA at ${EXPECTED.checksums}`);
  process.exit(0);
}

console.error(`FAIL  the normative anchor has changed.\n`);
console.error(`      expected  ${EXPECTED.sha512}  (${EXPECTED.bytes.toLocaleString()} bytes)`);
console.error(`      found     ${actual}  (${bytes.length.toLocaleString()} bytes)\n`);
console.error(`      REGISTRY-DESIGN.md cites this document by section throughout, and its`);
console.error(`      §22 conformance checklist is written against it. A revision may have`);
console.error(`      renumbered, reworded, or reversed something this design depends on.\n`);
console.error(`      Re-read the design against the new revision, then update EXPECTED in`);
console.error(`      this file. Do not update it to make this pass.`);
process.exit(1);
