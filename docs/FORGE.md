# Rivet Forge

Forge is the optional AI workspace for asking questions about verified Rivet backup snapshots. It is deliberately separate from backup, restore, wallet, and Vellum flows.

## Enable a preview

Set these server-side environment variables:

```env
RIVET_FORGE_ENABLED=true
OPENROUTER_API_KEY=your-server-only-key
RIVET_IPFS_GATEWAY=https://ipfs.io/ipfs/
```

The key is used only by the Next.js API route. Forge pins the model to `openrouter/free`; it does not silently fall back to a paid model. A free router still requires an OpenRouter account key.

Open `/dashboard/forge` after signing in. Choose a backed-up public repository, select a branch and up to 20 text files, review the exact context, and tick the consent box before asking a question.

## Safety boundaries

- The server checks the repository belongs to the signed-in Rivet account and is a completed public backup.
- The backup anchor and encrypted bundle are verified before selected files are read.
- Forge blocks recovery files, `.env` files, credential names, private-key material, and encryption key fields.
- Questions and files are sent only after explicit user consent.
- Forge returns explanations and suggestions. It cannot push, restore, or modify a repository.
- The provider receives selected text with line numbers, never the recovery proof, encryption key, wallet data, or the full repository.
