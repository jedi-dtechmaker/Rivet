# Vellum integration

Rivet can link one controller-verified `did:ckb` identity to a GitHub account, show that identity's current Vellum reputation on a public profile, and issue one `rivet.repository-backup.v1` Claim Cell for each eligible public repository backup.

The integration is optional and disabled by default. `RIVET_VELLUM_ENABLED=true` enables the identity interface and API; without it, the interface stays hidden, public profiles do not request Vellum data, and claim issuance is disabled even if issuer credentials exist. Repository backup and recovery do not depend on Vellum, and a Vellum RPC, reputation API, or issuer failure cannot change a successful backup into a failed one.

## Identity linking

The optional Vellum page, available from the account menu, (`/dashboard/vellum`) accepts a canonical active `did:ckb`. Rivet resolves the live DID controller and creates a five-minute challenge containing the deployment origin, immutable GitHub account ID, DID, controller lock hash, random nonce, and expiry. The connected controller wallet signs that exact message. Rivet resolves the DID again, rejects controller rotation, verifies both the message signature and controller lock, and consumes the challenge once.

A DID can belong to only one Rivet account. Relinking requires a fresh controller proof. Public display and backup claim issuance require an explicit public opt-in. Public sharing also opts eligible historical public backups into permanent claims. Making the binding private or unlinking it stops new claim records from being created; it cannot cancel an exact transaction already prepared for safe retry or remove a Claim Cell already published on-chain.

Public profile reads resolve the current controller again. An inactive, changed, or unavailable controller is shown as such, and reputation is not presented as current until the binding verifies. Reputation comes from Vellum's public API and is display-only: Rivet backup and recovery paths do not use it for authorization or availability.

## Backup claim

Schema: `rivet.repository-backup.v1`

Schema hash: `0x53165e4ecfb86396f39b777bd7dca5b15994ae5ae2c330f0a4e49b733ab1b780`

The payload contains:

- immutable GitHub user and repository IDs;
- the public repository name;
- the committed backup transaction and output index;
- anchor version `2`, commit count, and block timestamp.

Before reserving a claim, Rivet verifies that the repository and linked identity are public, the DID controller is unchanged, the GitHub IDs are canonical decimal IDs, the saved transaction is committed at the expected outpoint, and the output contains a matching v2 anchor. Visibility is checked anonymously against GitHub’s immutable repository endpoint immediately before evidence is accepted, so a repository that was later made private, renamed, deleted, or returned with an unverifiable response is rejected. Private repository contents, encryption material, GitHub credentials, IPFS credentials, and recovery secrets never enter the claim.

The database enforces one issuance record per repository. A cryptographic nonce and exact payload are persisted before preparation. Rivet then persists the exact signed transaction and its hash before broadcasting it. Retries reuse those bytes. A database-backed issuer lease serializes transaction preparation and broadcast across concurrent claim processing. Rejected or mismatched committed transactions are retained for review instead of being rebuilt silently. Claim rows cascade when an account or repository is deleted so ordinary cleanup is not blocked. If deletion removes a row after a signed transaction has been reserved, the issuer lease remains until the chain reports that transaction committed or was rejected; an RPC outage never releases those inputs optimistically.

## Deployment

Install the additive tables before enabling the UI in a deployment:

```sh
pnpm --filter @rivet/web vellum:setup
```

Run this setup explicitly for each intended database; the ordinary `release:setup` does not run the Vellum migration. The setup is additive and was tested against a disposable database with sample users and backup records. For tables created by `prisma db push`, it adds the missing CHECK constraints when all expected columns, keys, and indexes are present and none of those CHECK constraints have been installed. Existing rows must satisfy the constraints. It refuses an incomplete or partially constrained Vellum schema so an interrupted or unexpected schema requires inspection.

Set `RIVET_VELLUM_ENABLED=true` on the intended deployment only after the Vellum tables are installed. Identity linking and reputation reads do not require issuer credentials. Claim issuance also requires every issuer value below:

```dotenv
RIVET_VELLUM_ENABLED="true"
RIVET_VELLUM_ISSUER_ENABLED="true"
RIVET_VELLUM_ISSUER_DID="did:ckb:..."
RIVET_VELLUM_ISSUER_CKB_PRIVATE_KEY="0x..."
RIVET_VELLUM_MIN_CONFIRMATIONS="1"
VELLUM_API_URL="https://dashboard.usevellum.xyz"
VELLUM_PROFILE_URL="https://usevellum.xyz"
```

Use a dedicated funded issuer key. On every preparation Rivet resolves `RIVET_VELLUM_ISSUER_DID` and confirms that the configured key controls its live controller lock. Keep the private key in the deployment secret store; never expose it through a `NEXT_PUBLIC_` variable, worker payload, log, fixture, or browser response.

## Background claim reconciliation

Configure the worker before enabling the funded issuer. Run it with the same database, issuer settings, and CKB RPC configuration as the web deployment. It loads `apps/web/.env.local` and `apps/web/.env` for local use; existing environment variables take precedence. Keep credentials in the worker host's secret store in production.

For a continuously supervised process:

```sh
pnpm --filter @rivet/web vellum:worker
```

The worker discovers a bounded page of eligible public backups and reconciles the persisted claim queue, then waits 15 seconds. It advances through candidates with a cursor and starts a new sweep after the last page. Restarts safely start discovery again; existing issuance records and signed transactions prevent duplicate preparation. SIGINT and SIGTERM stop it after its current operation and disconnect the database. Set the process supervisor to restart on failure.

For an existing scheduler, run this command regularly (for example, once per minute):

```sh
pnpm --filter @rivet/web vellum:worker --once
```

`--once` completes one discovery sweep, processing one queued claim after each page, and then exits. It still reconciles the queue when no candidates are found. A single invocation does not guarantee that every queued transaction is confirmed: schedule repeated runs. Give a sweep enough time to inspect all candidates, and prevent overlapping scheduler invocations. The database issuer lease also coordinates the worker with authenticated requests.

When issuance is disabled, either command exits successfully without opening the database. Invalid enabled configuration or a failed `--once` run exits nonzero. The continuous worker logs a generic failure and retries on its next tick; it never prints raw provider errors or secrets. Monitor its process health and persisted claim statuses, especially records requiring review.

The worker retries anchors that have not reached `RIVET_VELLUM_MIN_CONFIRMATIONS`, including when a deployment requires more than one confirmation. It also discovers eligible historical public backups after a user opts in. Claims continue progressing without keeping the Vellum page open.

## Rollout and acceptance

Start with `RIVET_VELLUM_ENABLED="false"` and `RIVET_VELLUM_ISSUER_ENABLED="false"`. Test migrations and identity linking on an isolated staging deployment before enabling identity in production. Keep issuance disabled until the companion Vellum PR #81's schema registration is merged and available in the target Vellum deployment, the dedicated issuer credentials are funded and verified, and the target deployment has completed the real public-backup acceptance. Repository visibility and deletion handling are covered by the isolated test suite; issuance still requires a separate staging run with the target Vellum issuer. Issuing a claim does not automatically grant reputation credit: Vellum must separately configure trust in the Rivet issuer and scoring for this schema.

Apply Rivet's database setup, configure the scheduled or supervised worker, and verify a disabled worker run. Then coordinate activation of the worker and web deployment using the same funded issuer configuration. A disabled continuous worker exits, so start or restart its supervised process when enabling issuance.

After enabling issuance, link a DID, opt into public sharing, and complete a public backup. Confirm that the claim progresses from preparation through submission and confirmation even when the Vellum page is closed. Check at least two queued backups and an anchor waiting for the configured confirmation depth. Confirm the Claim Cell's subject, issuer, schema hash, payload, source anchor, and transaction through Vellum and the explorer before treating the deployment as accepted. Backup callbacks do not invoke Vellum. The worker discovers eligible backups independently; authenticated retry requests can also reconcile claims. If the worker is stopped, backups still complete and claims can be discovered when it resumes.

## Dedicated issuer setup for staging

Use a separate CKB Testnet key for the Rivet issuer. Do not reuse the backup treasury, a production wallet, or a user wallet. Keep the key in an owner-only local file or deployment secret store.

1. Generate a secp256k1 key locally and derive its `ckt1...` address with CCC. Request test CKB from the official Nervos Pudge faucet. The issuer needs enough capacity for its DID cell, Claim Cells, and transaction fees.
2. Create one active `did:ckb` DID cell controlled by that same address. Save the returned DID and wait for the creation transaction to commit. The DID is the public issuer identity; the private key remains secret.
3. Verify the key/DID pair before configuring Rivet. Rivet's issuer check resolves the live DID and rejects the configuration unless the key controls the current DID controller lock.
4. Apply `pnpm --filter @rivet/web vellum:setup` to an isolated staging database. Configure these values only in the staging web and worker environments:

```dotenv
RIVET_VELLUM_ENABLED="true"
RIVET_VELLUM_ISSUER_ENABLED="true"
RIVET_VELLUM_ISSUER_DID="did:ckb:..."
RIVET_VELLUM_ISSUER_CKB_PRIVATE_KEY="0x..."
RIVET_VELLUM_MIN_CONFIRMATIONS="1"
CKB_TESTNET_RPC_URL="https://testnet.ckb.dev/"
```

5. Run `pnpm --filter @rivet/web vellum:worker --once` from the same environment. Link a test account to an active subject DID, make the identity public, and use a confirmed public Rivet backup. Confirm the worker records `preparing`, `prepared`, `submitted`, and `confirmed`, then verify the Claim Cell's issuer, subject, schema hash, payload, and source anchor in the CKB explorer and Vellum.

The current dedicated staging issuer used for acceptance is `did:ckb:6jqzdh52zsc7ywbtfrexcewuor3vyxt3`. Its DID creation transaction is `0x37536986d5381c6dccc3264f9a773cdb3c765633bc869e0082bae823ed9bba60`, and the real Rivet backup claim test committed as `0x4fd7f0415051ad4c18629b6729c5532e72c3d200952cd5d5489776a33c949aee`. These are CKB Testnet credentials and evidence only. Keep `RIVET_VELLUM_ISSUER_ENABLED="false"` in production until the companion Vellum schema PR is merged, the target Vellum deployment recognizes the schema, and staging acceptance is repeated with the deployment's own secret store.
