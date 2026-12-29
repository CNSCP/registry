/**
 * The operator's command line — design §9.2, §15.2.
 *
 *   npm run operator -- user find --email jane@cimetrics.com
 *   npm run operator -- user add --email jane@cimetrics.com --name "Jane Doe" --by anto@padi.io
 *   npm run operator -- member add --org "Cimetrics Inc." --user jane@cimetrics.com --by anto@padi.io
 *   npm run operator -- member remove --org "Cimetrics Inc." --user jane@cimetrics.com --by anto@padi.io
 *   npm run operator -- role grant --org "Cimetrics Inc." --user jane@cimetrics.com --branch '*' --roles admin,register,publish --by anto@padi.io
 *   npm run operator -- role grant --org "Acme" --user fred@acme.com --branch acme.xyz.temp --name-only --roles publish --by anto@padi.io
 *   npm run operator -- role revoke --org "Cimetrics Inc." --id <role id> --by anto@padi.io
 *   npm run operator -- role list --org "Cimetrics Inc."
 *   npm run operator -- credential mint --user jane@cimetrics.com --kind human \
 *       --scopes register,steward,release,publish --label "Jane, Cimetrics author" --by anto@padi.io
 *   npm run operator -- credential mint --user anto@padi.io --kind agent --principal anto@padi.io \
 *       --scopes register,steward,release --label "Claude Desktop" --by anto@padi.io
 *   npm run operator -- credential list
 *   npm run operator -- credential revoke --id <uuid> --reason "rotated" --by anto@padi.io
 *   npm run operator -- allocation transfer --tlp ibb --to "C4SB (Coalition for Smarter Buildings)" [--create] \
 *       --evidence "<why this organization is the holder>" --by anto@padi.io
 *   npm run operator -- allocation withhold --tlp account --by anto@padi.io
 *   npm run operator -- allocation withhold --all [--dry-run] --by anto@padi.io
 *   npm run operator -- anchor trust --key-id cp-anchor-2026-09 --public-key <base64url> --by anto@padi.io
 *   npm run operator -- anchor publish --by anto@padi.io   (signed document on stdin)
 *   npm run operator -- organization rename --org "Padi, Inc." --to "CNS/CP" --by anto@padi.io
 *
 * Runs against DATABASE_URL directly — inside the cluster via
 * `kubectl -n cnscp-registry exec deploy/registry -- npm run operator -- …` —
 * so it needs no token of its own; --by names the operator principal every
 * act is recorded under (§4.3). A minted token is printed ONCE, to this
 * terminal, and exists nowhere else: hand it over out of band
 * (deploy/CREDENTIALS.md), never through chat or email.
 *
 * Users are looked up by email or id; organizations by name or id.
 *
 * Since §15.3 people create their own accounts by signing in and mint their
 * own tokens on /account, so the everyday operator act is `member add` on an
 * email the person has already used to sign in — `user find` shows what the
 * Registry knows about that email first. `user add` and `credential mint`
 * remain for bootstrap and for agents that have no person to sign in.
 */

import { parseArgs } from 'node:util';
import type pg from 'pg';
import { closePool, getPool, inTransaction } from '../db.ts';
import { record } from '../audit.ts';
import { list, mint, revoke } from '../credentials/store.ts';
import { transferTlp } from '../part-one/transfer.ts';
import { custodyGaps, withholdTlp } from '../part-one/withhold.ts';
import { addKey, latestAnchor, recordAnchor } from '../distribution/anchor-store.ts';
import { keyIsTrusted, verifyAnchor, type AnchorDocument } from '../distribution/anchor.ts';
import { keyList } from '../distribution/anchor-store.ts';
import { renameOrganization } from '../part-one/organization.ts';
import { parseScopes, SCOPES } from '../part-two/routes.ts';
import { addMember, grantRole, liveRolesOfOrg, parseRoles, removeMember, revokeRole, type RoleActor } from '../part-one/roles.ts';

const [noun, verb, ...rest] = process.argv.slice(2);

const { values } = parseArgs({
  args: rest,
  options: {
    'email': { type: 'string' },
    'name': { type: 'string' },
    'org': { type: 'string' },
    'user': { type: 'string' },
    'role': { type: 'string' },
    'roles': { type: 'string' },
    'branch': { type: 'string' },
    'name-only': { type: 'boolean' },
    'kind': { type: 'string' },
    'principal': { type: 'string' },
    'scopes': { type: 'string' },
    'label': { type: 'string' },
    'id': { type: 'string' },
    'reason': { type: 'string' },
    'by': { type: 'string' },
    'tlp': { type: 'string' },
    'to': { type: 'string' },
    'create': { type: 'boolean' },
    'evidence': { type: 'string' },
    'website': { type: 'string' },
    'contact': { type: 'string' },
    'all': { type: 'boolean' },
    'dry-run': { type: 'boolean' },
    'key-id': { type: 'string' },
    'public-key': { type: 'string' },
    'vouched-by': { type: 'string' },
    'vouch-signature': { type: 'string' },
  },
});

function usage(problem?: string): never {
  if (problem) console.error(`${problem}\n`);
  console.error(`Usage:
  npm run operator -- user find --email <email>
  npm run operator -- user add --email <email> --name "<display name>" --by <operator email>
  npm run operator -- member add --org "<org name or id>" --user <email or id> [--role author|admin] --by <operator email>
  npm run operator -- member remove --org "<org name or id>" --user <email or id> --by <operator email>
  npm run operator -- role grant --org "<org>" --user <email or id> --branch <'*' | prefix | name> [--name-only]
                                 --roles <register,publish,admin> --by <operator email>
  npm run operator -- role revoke --org "<org>" --id <role id> --by <operator email>
  npm run operator -- role list --org "<org>"
  npm run operator -- credential mint --user <email or id> --kind human|service|agent [--principal <email>]
                                        --scopes <a,b,c> --label "<what it is for>" --by <operator email>
  npm run operator -- credential list
  npm run operator -- credential revoke --id <uuid> --reason "<why>" --by <operator email>
  npm run operator -- allocation transfer --tlp <prefix> --to "<org name or id>" [--create [--website <url>] [--contact <email>]]
                                          --evidence "<why this organization is the holder>" --by <operator email>
  npm run operator -- allocation withhold --tlp <prefix> | --all [--dry-run] --by <operator email>
  npm run operator -- organization rename --org "<org name or id>" --to "<new name>" --by <operator email>
  npm run operator -- anchor trust --key-id <id> --public-key <base64url> [--vouched-by <id> --vouch-signature <sig>] --by <operator email>
  npm run operator -- anchor publish --by <operator email>   (the signed document on stdin)

Scopes: ${SCOPES.join(' · ')}`);
  process.exit(1);
}

const by = values.by ?? process.env['CP_AUTHOR_PRINCIPAL'];
function requireBy(): string {
  if (!by) usage('--by (or CP_AUTHOR_PRINCIPAL in the environment) is required: every operator act names the person who did it (§4.3).');
  return by;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function userId(db: pg.PoolClient, ref: string): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    UUID.test(ref) ? `SELECT id FROM app_user WHERE id = $1` : `SELECT id FROM app_user WHERE email = $1`,
    [ref],
  );
  if (!rows[0]) throw new Error(`no app_user "${ref}" — create one first: npm run operator -- user add --email ${ref} --name "…"`);
  return rows[0].id;
}

async function orgId(db: pg.PoolClient, ref: string): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    UUID.test(ref) ? `SELECT id FROM organization WHERE id = $1` : `SELECT id FROM organization WHERE name = $1`,
    [ref],
  );
  if (!rows[0]) throw new Error(`no organization "${ref}" (names are matched exactly; try the id)`);
  return rows[0].id;
}

async function main(): Promise<void> {
  if (noun === 'user' && verb === 'find') {
    if (!values.email) usage('user find needs --email.');
    const email = values.email;
    const users = await getPool().query<{ id: string; email: string; display_name: string | null; created: Date }>(
      `SELECT id, email, display_name, created FROM app_user WHERE lower(email) = lower($1) ORDER BY created`,
      [email],
    );
    if (users.rows.length === 0) {
      console.log(`no user carries ${email}. They can create one by signing in at /account; or: npm run operator -- user add --email ${email} --name "…"`);
      return;
    }
    for (const u of users.rows) {
      console.log(`user ${u.id}  ${u.email}  ${u.display_name ?? ''}  created ${u.created.toISOString().slice(0, 10)}`);
      const ids = await getPool().query<{ provider: string; email: string; last_seen: Date }>(
        `SELECT provider::text AS provider, email, last_seen FROM user_identity WHERE app_user_id = $1 ORDER BY first_seen`, [u.id]);
      for (const i of ids.rows) console.log(`  identity   ${i.provider.padEnd(7)} ${i.email}  last seen ${i.last_seen.toISOString().slice(0, 10)}`);
      if (ids.rows.length === 0) console.log(`  identity   none — has not signed in yet`);
      const ms = await getPool().query<{ name: string; role: string; prefixes: string[] | null }>(
        `SELECT o.name,
                coalesce((SELECT string_agg(array_to_string(g.roles, '+') || ' on ' || CASE WHEN g.reach = 'name' THEN 'name ' ELSE '' END || g.branch, '; ' ORDER BY g.branch)
                            FROM role_grant g WHERE g.org_id = o.id AND g.user_id = m.user_id AND g.revoked_at IS NULL), 'no roles') AS role,
                (SELECT array_agg(a.tlp ORDER BY a.tlp) FROM allocation a WHERE a.org_id = o.id AND a.status IN ('active','locked')) AS prefixes
           FROM member m JOIN organization o ON o.id = m.org_id WHERE m.user_id = $1 ORDER BY o.name`, [u.id]);
      for (const m of ms.rows) console.log(`  member     ${m.name}  [${m.role}]  →  ${(m.prefixes ?? []).map((t) => `cp:${t}`).join(' ') || '(no Prefix held)'}`);
      if (ms.rows.length === 0) console.log(`  member     of nothing — tokens will be refused with no-membership until: npm run operator -- member add --org "…" --user ${u.email} --by <you>`);
      const cs = await getPool().query<{ id: string; label: string; kind: string; scopes: string[]; revoked_at: Date | null; last_used_at: Date | null }>(
        `SELECT id, label, kind, scopes, revoked_at, last_used_at FROM credential WHERE app_user_id = $1 ORDER BY created_at`, [u.id]);
      for (const c of cs.rows) console.log(`  credential ${c.id}  ${c.kind.padEnd(7)} ${c.scopes.join(',')}  "${c.label}"  ${c.revoked_at ? 'REVOKED' : c.last_used_at ? `last used ${c.last_used_at.toISOString().slice(0, 10)}` : 'never used'}`);
    }
    return;
  }

  if (noun === 'user' && verb === 'add') {
    if (!values.email || !values.name) usage('user add needs --email and --name.');
    const who = requireBy();
    const id = await inTransaction(async (db) => {
      const { rows } = await db.query<{ id: string }>(
        `INSERT INTO app_user (oidc_subject, email, display_name) VALUES ($1, $2, $3) RETURNING id`,
        [`local|${values.email}`, values.email, values.name],
      );
      await record(db, {
        actor: who, actor_kind: 'operator', principal: who,
        action: 'user.create', subject_type: 'app_user', subject_id: rows[0]!.id,
        after: { email: values.email, display_name: values.name },
        rationale: `Created by ${who} for credential issuance (§15.2).`,
      });
      return rows[0]!.id;
    });
    console.log(`user ${id} created for ${values.email}`);
    return;
  }

  if (noun === 'member' && verb === 'add') {
    if (!values.org || !values.user) usage('member add needs --org and --user.');
    // Membership alone authorizes nothing (§6.2). --role is kept as a shorthand
    // for the common case — author: register+publish on *, admin: admin besides —
    // so the runbooks that use it keep working; without it, grant with `role grant`.
    const role = values.role;
    if (role !== undefined && role !== 'author' && role !== 'admin') usage('--role is author or admin.');
    const who = requireBy();
    const actor: RoleActor = { kind: 'operator', principal: who };
    const result = await inTransaction(async (db) => {
      const org = await orgId(db, values.org!);
      const user = await userId(db, values.user!);
      const { added } = await addMember(db, { orgId: org, userId: user, actor });
      if (role) {
        await grantRole(db, { orgId: org, userId: user, branch: '*', roles: role === 'admin' ? ['admin', 'register', 'publish'] : ['register', 'publish'], actor });
      }
      return { org, user, added };
    });
    console.log(
      (result.added ? `member added: user ${result.user} → org ${result.org}` : 'already a member') +
        (role ? `; ${role === 'admin' ? 'admin+register+publish' : 'register+publish'} on *` : '; no roles yet — grant with: npm run operator -- role grant …'),
    );
    return;
  }

  if (noun === 'member' && verb === 'remove') {
    if (!values.org || !values.user) usage('member remove needs --org and --user.');
    const who = requireBy();
    const result = await inTransaction(async (db) => {
      const org = await orgId(db, values.org!);
      const user = await userId(db, values.user!);
      return removeMember(db, { orgId: org, userId: user, actor: { kind: 'operator', principal: who } });
    });
    console.log(result.removed ? `member removed; ${result.revoked} role(s) revoked with it` : 'not a member; nothing changed');
    return;
  }

  if (noun === 'role' && verb === 'grant') {
    if (!values.org || !values.user || !values.branch || !values.roles) usage('role grant needs --org, --user, --branch and --roles.');
    const who = requireBy();
    const row = await inTransaction(async (db) => {
      const org = await orgId(db, values.org!);
      const user = await userId(db, values.user!);
      return grantRole(db, {
        orgId: org,
        userId: user,
        branch: values.branch!,
        reach: values['name-only'] ? 'name' : 'branch',
        roles: parseRoles(values.roles!),
        actor: { kind: 'operator', principal: who },
      });
    });
    console.log(`role ${row.id}: ${row.roles.join('+')} on ${row.reach === 'name' ? 'the name ' : ''}${row.branch}`);
    return;
  }

  if (noun === 'role' && verb === 'revoke') {
    if (!values.org || !values.id) usage('role revoke needs --org and --id.');
    const who = requireBy();
    const row = await inTransaction(async (db) => {
      const org = await orgId(db, values.org!);
      return revokeRole(db, { orgId: org, roleId: values.id!, actor: { kind: 'operator', principal: who } });
    });
    console.log(`revoked ${row.roles.join('+')} on ${row.branch}`);
    return;
  }

  if (noun === 'role' && verb === 'list') {
    if (!values.org) usage('role list needs --org.');
    const db = getPool();
    const client = await db.connect();
    try {
      const org = await orgId(client, values.org);
      const rows = await liveRolesOfOrg(client, org);
      const emails = await client.query<{ id: string; email: string }>(`SELECT id, email FROM app_user WHERE id = ANY($1::uuid[])`, [rows.map((r) => r.user_id)]);
      const email = new Map(emails.rows.map((e) => [e.id, e.email]));
      for (const r of rows) {
        console.log(`${r.id}  ${(email.get(r.user_id) ?? r.user_id).padEnd(32)} ${r.roles.join('+').padEnd(24)} ${r.reach === 'name' ? 'name   ' : 'branch '} ${r.branch}`);
      }
      if (rows.length === 0) console.log('no live roles');
    } finally {
      client.release();
    }
    return;
  }

  if (noun === 'credential' && verb === 'mint') {
    if (!values.user || !values.kind || !values.scopes || !values.label) usage('credential mint needs --user, --kind, --scopes and --label.');
    const kind = values.kind;
    if (kind !== 'human' && kind !== 'service' && kind !== 'agent') usage('--kind is human, service or agent.');
    const scopes = parseScopes(values.scopes);
    if (scopes.length === 0) usage(`--scopes named nothing known. Known: ${SCOPES.join(', ')}`);
    const who = requireBy();
    const { token, id } = await inTransaction(async (db) => {
      const user = await userId(db, values.user!);
      return mint(db, { userId: user, kind, ...(values.principal ? { principal: values.principal } : {}), scopes, label: values.label!, by: who });
    });
    console.log(`credential ${id} minted — ${kind}, scopes ${scopes.join(',')}, "${values.label}"`);
    console.log(`\nThe token, shown once and stored nowhere:\n\n  ${token}\n\nHand it over out of band. To revoke: npm run operator -- credential revoke --id ${id} --reason "…"`);
    return;
  }

  if (noun === 'credential' && verb === 'list') {
    const rows = await list(getPool());
    if (rows.length === 0) { console.log('no credentials in the table'); return; }
    for (const r of rows) {
      const state = r.revoked_at ? `REVOKED ${r.revoked_at.toISOString().slice(0, 10)} by ${r.revoked_by}` : 'active';
      const used = r.last_used_at ? r.last_used_at.toISOString().slice(0, 16).replace('T', ' ') : 'never';
      console.log(`${r.id}  ${state.padEnd(34)} ${r.kind.padEnd(7)} ${r.scopes.join(',').padEnd(44)} used ${used}  "${r.label}"${r.principal ? `  for ${r.principal}` : ''}`);
    }
    return;
  }

  if (noun === 'credential' && verb === 'revoke') {
    if (!values.id || !values.reason) usage('credential revoke needs --id and --reason.');
    const who = requireBy();
    const done = await inTransaction((db) => revoke(db, values.id!, who, values.reason!));
    console.log(done ? `credential ${values.id} revoked; it answers 401 from now on` : `credential ${values.id} was already revoked, or does not exist`);
    return;
  }

  if (noun === 'allocation' && verb === 'transfer') {
    if (!values.tlp || !values.to || !values.evidence) usage('allocation transfer needs --tlp, --to and --evidence.');
    const who = requireBy();
    const outcome = await inTransaction((db) =>
      transferTlp(db, {
        tlp: values.tlp!, to: values.to!, evidence: values.evidence!,
        ...(values.create ? { create: true } : {}),
        ...(values.website ? { website: values.website } : {}),
        ...(values.contact ? { contactEmail: values.contact } : {}),
        actor: { id: who, kind: 'operator', principal: who },
      }),
    );
    if (!outcome.transferred) {
      console.error(`refused (${outcome.code}): ${outcome.message}`);
      process.exitCode = 2;
      return;
    }
    console.log(`cp:${outcome.tlp}  ${outcome.from.name}  →  ${outcome.to.name}${outcome.to.created ? '  (organization created)' : ''}`);
    return;
  }

  // Custody of a Prefix the operator's own policy withholds (§3.2). Narrow by
  // construction: only the operator organization, only the infrastructure and
  // path-shadowing classes, never a spec-reserved name, and no --evidence,
  // because the published policy entry is the evidence. See withhold.ts.
  if (noun === 'allocation' && verb === 'withhold') {
    if (!values.tlp && !values.all) usage('allocation withhold needs --tlp <prefix>, or --all to close every gap.');
    if (values.tlp && values.all) usage('allocation withhold takes --tlp or --all, not both.');
    const who = requireBy();

    const gaps = values.all
      ? await inTransaction((db) => custodyGaps(db))
      : [values.tlp!];

    if (values.all && gaps.length === 0) {
      console.log('every withheld Prefix the operator is responsible for already has an allocation; nothing to do');
      return;
    }

    if (values['dry-run']) {
      for (const tlp of gaps) console.log(`would take custody of cp:${tlp}`);
      console.log(`${gaps.length} allocation${gaps.length === 1 ? '' : 's'} would be created; nothing was written`);
      return;
    }

    // One transaction per Prefix: a refusal on the fourth must not undo the
    // three that were sound.
    let created = 0;
    for (const tlp of gaps) {
      const outcome = await inTransaction((db) =>
        withholdTlp(db, { tlp, actor: { id: who, kind: 'operator', principal: who } }),
      );
      if (!outcome.withheld) {
        console.error(`refused (${outcome.code}): ${outcome.message}`);
        process.exitCode = 2;
        continue;
      }
      created += 1;
      console.log(`cp:${outcome.tlp}  →  ${outcome.holder.name}  (withheld: ${outcome.class})`);
    }
    if (gaps.length > 1) console.log(`${created} of ${gaps.length} created`);
    return;
  }

  // --- §20.2. The Registry holds public keys and verifies; it never signs. --

  if (noun === 'anchor' && verb === 'trust') {
    if (!values['key-id'] || !values['public-key']) usage('anchor trust needs --key-id and --public-key.');
    requireBy();
    const vouchedBy = values['vouched-by'] ?? null;
    const vouchSignature = values['vouch-signature'] ?? null;
    if ((vouchedBy === null) !== (vouchSignature === null)) {
      usage('--vouched-by and --vouch-signature go together: a vouch without a signature vouches for nothing.');
    }
    await inTransaction((db) =>
      addKey(db, {
        key_id: values['key-id']!,
        public_key: values['public-key']!,
        valid_from: new Date().toISOString(),
        valid_to: null,
        vouched_by: vouchedBy,
        vouch_signature: vouchSignature,
      }),
    );
    console.log(`anchor key ${values['key-id']} registered${vouchedBy ? ` (vouched for by ${vouchedBy})` : ' as a root key — publish its fingerprint where a person can check it'}`);
    return;
  }

  if (noun === 'anchor' && verb === 'publish') {
    requireBy();
    const raw = await new Promise<string>((resolvePromise, rejectPromise) => {
      let buffer = '';
      process.stdin.setEncoding('utf8');
      process.stdin.on('data', (chunk) => { buffer += chunk; });
      process.stdin.on('end', () => resolvePromise(buffer));
      process.stdin.on('error', rejectPromise);
    });
    let document: AnchorDocument;
    try {
      document = JSON.parse(raw) as AnchorDocument;
    } catch {
      usage('anchor publish reads the signed document on stdin; that was not JSON.');
    }

    const outcome = await inTransaction(async (db) => {
      // Verify before storing. A Registry that stores an anchor it cannot
      // verify is publishing someone else's claim under its own name.
      const keys = await keyList(db);
      const key = keys.find((k) => k.key_id === document.key_id);
      if (!key) return { refused: `no such anchor key "${document.key_id}" — register it first with \`anchor trust\`` };
      if (!verifyAnchor(document, key.public_key)) return { refused: 'the signature does not verify against that key' };

      const outcome = await recordAnchor(db, document, undefined, {
        verifyStored: (stored) => verifyAnchor(stored, key.public_key),
      });

      // Verify what will be SERVED, not what arrived. The first anchor this
      // Registry published verified in memory and failed as served, because
      // `at` went through a timestamptz and came back with milliseconds it
      // was not signed with. A Registry must not serve an anchor it cannot
      // itself verify, so the round trip is checked here and the transaction
      // rolls back if the bytes moved.
      if (outcome.recorded) {
        const served = await latestAnchor(db);
        if (!served) throw new Error('the anchor was recorded but cannot be read back');
        const { verdict: _verdict, ...document2 } = served;
        if (!verifyAnchor(document2 as AnchorDocument, key.public_key)) {
          throw new Error(
            'the anchor verifies as received but NOT as it would be served — the stored form differs from the signed bytes. ' +
              'Nothing was published.',
          );
        }
      }
      return outcome;
    });

    if ('refused' in outcome) {
      console.error(`refused: ${outcome.refused}`);
      process.exitCode = 2;
      return;
    }
    if (!outcome.recorded) {
      console.error(`refused (${outcome.code}): ${outcome.message}`);
      console.error(`  signed now:  ${document.head_event_hash}`);
      console.error(`  signed before: ${outcome.held}`);
      process.exitCode = 2;
      return;
    }
    console.log(
      outcome.already
        ? `anchor at head ${document.head_seq} was already published; nothing changed`
        : outcome.superseded
          ? `anchor at head ${document.head_seq} REPLACED: the stored one did not verify as served, this one does`
          : `anchor published: head ${document.head_seq} signed by ${document.key_id} at ${document.at}`,
    );
    return;
  }

  if (noun === 'organization' && verb === 'rename') {
    if (!values.org || !values.to) usage('organization rename needs --org and --to.');
    const who = requireBy();
    const outcome = await inTransaction((db) => renameOrganization(db, { org: values.org!, to: values.to!, actor: { id: who, kind: 'operator', principal: who } }));
    if (!outcome.renamed) {
      console.error(`refused (${outcome.code}): ${outcome.message}`);
      process.exitCode = 2;
      return;
    }
    console.log(`organization ${outcome.id}  "${outcome.from}"  →  "${outcome.to}"`);
    return;
  }

  usage();
}

try {
  await main();
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 1;
} finally {
  await closePool();
}
