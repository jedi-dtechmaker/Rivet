# Enzonic public backup pilot

This is a testnet pilot for one public repository. Private repositories and the existing restore workflow are unchanged. The Enzonic host has passed a small public Git and encryption smoke test; it has not yet completed a Rivet/IPFS/CKB backup. Do not advertise the pilot as verified until the acceptance steps pass.

## Before enabling

- Run the pilot against a staging deployment and database with a separate testnet treasury and a small test repository whenever possible. The worker is capable of signing CKB transactions, so the host and its operators must be trusted with the pilot treasury key.
- Confirm `Amentor-coder/smile` is public and that the Rivet test account owns it or has GitHub write permission. The backup API verifies this before enqueueing.
- Drain existing backup jobs and avoid manual GitHub Actions runs throughout the test. The application serializes its own registered GitHub and pilot backup jobs, but cannot prevent manually triggered workflows or another deployment from spending the same treasury. Never reuse a treasury that can be used by an uncontrolled worker.
- Back up the database according to the operator's existing process, then apply `pnpm --filter @rivet/web run dedicated-worker:setup` to the **intended test database**. The migration adds one table and does not enable the pilot by itself. Deploy the app code with the pilot setting unset before enabling it.
- Obtain an operator-controlled Pinata token and a funded **CKB testnet** treasury key for the worker. Never place credentials in Git, chat, public workflow inputs, the worker package, or the public HTTP endpoint.

## Configuration

Generate a fresh, random dedicated worker secret with `openssl rand -base64 32` and set it as `RIVET_WORKER_SECRET` on both Rivet and the Enzonic worker. Use the same existing `BACKUP_CALLBACK_SECRET` on the app, GitHub Actions worker and Enzonic worker; the pilot requires at least 32 bytes. If the current installation relies on the `NEXTAUTH_SECRET` fallback, first coordinate a separate callback-secret change across the app and GitHub Actions and drain active jobs. Do not copy `NEXTAUTH_SECRET` to Enzonic.

Set `RIVET_DEDICATED_PILOT_REPO=Amentor-coder/smile` on the app and worker. Set `RIVET_APP_ORIGIN` on the worker to the Rivet deployment's canonical **HTTPS origin**, and set its `BACKUP_CALLBACK_SECRET`, `PINATA_JWT`, and `TREASURY_PRIVATE_KEY` privately in Enzonic. The app also needs its normal `NEXT_PUBLIC_APP_URL`, database and backup settings. Redeploy after changing app environment variables.

Build a worker package with `node apps/web/scripts/package-dedicated-worker.mjs`. The target directory must not already exist; pass a different output path to create another package. Upload its four files to the Enzonic app and start `index.js`. The worker polls Rivet over HTTPS and does not accept jobs on the public HTTP port. The pilot rejects repositories whose GitHub-reported size exceeds 50 MiB and bundles over 20 MiB. These limits do not strictly bound Git clone disk use or peak memory, so monitor the small free host.

Only the named repository routes to the dedicated queue; other backups continue through GitHub Actions. While a pilot backup is claimed, new application-dispatched GitHub backups are temporarily rejected to avoid simultaneous treasury use. Claims are deliberately not retried automatically: an interrupted or uncertain job must be reconciled using its saved checkpoint before another attempt. Do not clear a claim or reassign the job while its worker may still be running.

## Acceptance

1. Verify the deployed app exposes the authenticated worker health endpoint and the Enzonic process starts without printing secrets. A successful health check is connectivity only, not a backup.
2. Start a new backup of the chosen public repository from the authorized Rivet account. Check that its job was inserted into `DedicatedWorkerJob` and claimed by Enzonic; no GitHub Actions run should execute that job.
3. Wait for the normal confirmed status. Independently verify the CKB anchor, fetch the encrypted IPFS bundle and restore with the account's recovery file using the existing CLI. Compare refs and commit IDs with the saved source snapshot.
4. Check ownership isolation and verify logs contain no token, treasury key, recovery key or decrypted data. Test failure handling only with disposable test data and a testnet treasury.
5. Record the deployment commit, job, transaction, CID, verification results and limitations without publishing secrets. Then remove the pilot setting and drain/reconcile any claimed work before altering worker credentials or shutting down the host.

The worker's storage and memory limits, upstream availability, and crash cleanup must be tested with representative repositories before expanding beyond the pilot. Free hosting and IPFS availability are not guaranteed. Private backups require separate design and acceptance work.
