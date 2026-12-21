import { NextResponse } from 'next/server';
import { readForgeSnapshot } from '../../../../../scripts/forge-snapshot.mjs';
import { forgeAccount, forgeGateway, forgeHeaders, forgeProof, forgeRpcUrl } from '@/lib/forge-access';
import { forgeFeatureEnabled } from '@/lib/forge-feature';
import { forgeFileContainsSensitiveMaterial, forgePathMayContainSensitiveMaterial } from '@/lib/forge-provider';
import { walletRequestOrigin } from '@/lib/wallet-request';

export const runtime = 'nodejs';

function invalidBody(body: any) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return true;
  if (typeof body.repositoryId !== 'string' || body.repositoryId.length < 1 || body.repositoryId.length > 100) return true;
  if (body.ref !== undefined && (typeof body.ref !== 'string' || !/^refs\/heads\/[A-Za-z0-9._/-]{1,240}$/.test(body.ref))) return true;
  if (!Array.isArray(body.paths) || body.paths.length > 20 || body.paths.some((path: unknown) => typeof path !== 'string' || path.length < 1 || path.length > 1024)) return true;
  return new Set(body.paths).size !== body.paths.length;
}

export async function POST(request: Request) {
  if (!forgeFeatureEnabled()) return NextResponse.json({ error: 'Not found.' }, { status: 404, headers: forgeHeaders });
  const account = await forgeAccount();
  if (!account) return NextResponse.json({ error: 'Sign in to use Rivet Forge.' }, { status: 401, headers: forgeHeaders });
  try { walletRequestOrigin(request); } catch { return NextResponse.json({ error: 'Invalid request origin.' }, { status: 403, headers: forgeHeaders }); }

  try {
    const body = await request.json();
    if (invalidBody(body)) return NextResponse.json({ error: 'Choose a valid snapshot and file selection.' }, { status: 400, headers: forgeHeaders });
    const requestedPaths = body.paths as string[];
    if (requestedPaths.some(forgePathMayContainSensitiveMaterial)) {
      return NextResponse.json({ error: 'Recovery and credential files cannot be sent to Forge.' }, { status: 400, headers: forgeHeaders });
    }
    const proof = await forgeProof(account.user.id, body.repositoryId);
    if (!proof) return NextResponse.json({ error: 'Backed-up public repository not found.' }, { status: 404, headers: forgeHeaders });
    const result: any = await (readForgeSnapshot as any)(proof.proof, {
      ref: body.ref,
      paths: requestedPaths,
      gateway: forgeGateway(),
      rpcUrl: forgeRpcUrl(),
    });
    if ('files' in result && result.files.some(forgeFileContainsSensitiveMaterial)) {
      return NextResponse.json({ error: 'A selected file may contain recovery or credential material.' }, { status: 400, headers: forgeHeaders });
    }
    if ('files' in result) {
      const files = result.files as Array<{ path: string; content: string }>;
      return NextResponse.json({
        ref: result.ref,
        commit: result.commit,
        files,
        legacy: result.legacy,
      }, { headers: forgeHeaders });
    }
    if ('paths' in result) {
      return NextResponse.json({ ref: result.ref, commit: result.commit, paths: (result.paths as string[]).filter((path: string) => !forgePathMayContainSensitiveMaterial(path)), truncated: result.truncated, legacy: result.legacy }, { headers: forgeHeaders });
    }
    return NextResponse.json({ refs: result.refs, legacy: result.legacy }, { headers: forgeHeaders });
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    if (/unavailable|could not|exceeds|invalid|mismatch|committed|bundle/i.test(message)) {
      return NextResponse.json({ error: 'This backup could not be verified or read. Try another snapshot.' }, { status: 422, headers: forgeHeaders });
    }
    return NextResponse.json({ error: 'Forge could not prepare this context.' }, { status: 503, headers: forgeHeaders });
  }
}
