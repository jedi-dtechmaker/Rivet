import { NextResponse } from 'next/server';
import { readForgeSnapshot } from '../../../../../scripts/forge-snapshot.mjs';
import { forgeAccount, forgeGateway, forgeHeaders, forgeProof, forgeRpcUrl } from '@/lib/forge-access';
import { forgeFeatureEnabled } from '@/lib/forge-feature';
import { askForge, forgeFileContainsSensitiveMaterial, forgePathMayContainSensitiveMaterial } from '@/lib/forge-provider';
import { walletRequestOrigin } from '@/lib/wallet-request';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  if (!forgeFeatureEnabled()) return NextResponse.json({ error: 'Not found.' }, { status: 404, headers: forgeHeaders });
  const account = await forgeAccount();
  if (!account) return NextResponse.json({ error: 'Sign in to use Rivet Forge.' }, { status: 401, headers: forgeHeaders });
  try { walletRequestOrigin(request); } catch { return NextResponse.json({ error: 'Invalid request origin.' }, { status: 403, headers: forgeHeaders }); }

  try {
    const body = await request.json();
    if (!body || typeof body.question !== 'string' || body.question.trim().length === 0 || Buffer.byteLength(body.question) > 4_000
      || typeof body.repositoryId !== 'string' || body.repositoryId.length > 100
      || typeof body.ref !== 'string' || !/^refs\/heads\/[A-Za-z0-9._/-]{1,240}$/.test(body.ref)
      || !Array.isArray(body.paths) || body.paths.length < 1 || body.paths.length > 20
      || body.paths.some((path: unknown) => typeof path !== 'string' || path.length < 1 || path.length > 1024)
      || new Set(body.paths).size !== body.paths.length || body.consent !== true) {
      return NextResponse.json({ error: 'Review the selected context and give consent before asking Forge.' }, { status: 400, headers: forgeHeaders });
    }
    const paths = body.paths as string[];
    if (paths.some(forgePathMayContainSensitiveMaterial)) return NextResponse.json({ error: 'Recovery and credential files cannot be sent to Forge.' }, { status: 400, headers: forgeHeaders });
    const proof = await forgeProof(account.user.id, body.repositoryId);
    if (!proof) return NextResponse.json({ error: 'Backed-up public repository not found.' }, { status: 404, headers: forgeHeaders });
    const result: any = await (readForgeSnapshot as any)(proof.proof, { ref: body.ref, paths, gateway: forgeGateway(), rpcUrl: forgeRpcUrl() });
    if (!('files' in result) || result.files.some(forgeFileContainsSensitiveMaterial)) {
      return NextResponse.json({ error: 'A selected file may contain recovery or credential material.' }, { status: 400, headers: forgeHeaders });
    }
    const files = result.files as Array<{ path: string; content: string }>;
    const answer = await askForge(body.question, files);
    return NextResponse.json({
      answer,
      context: files.map(file => ({ path: file.path, bytes: Buffer.byteLength(file.content), lines: file.content.split('\n').length })),
      ref: result.ref,
      commit: result.commit,
    }, { headers: forgeHeaders });
  } catch (error) {
    if (error && typeof error === 'object' && 'reason' in error) {
      const reason = (error as { reason?: string }).reason;
      const status = reason === 'configuration' ? 503 : reason === 'sensitive_context' || reason === 'invalid_context' ? 400 : reason === 'rate_limit' ? 429 : 503;
      return NextResponse.json({ error: error instanceof Error ? error.message : 'Forge could not answer this question.' }, { status, headers: forgeHeaders });
    }
    return NextResponse.json({ error: 'Forge could not answer this question from the selected snapshot.' }, { status: 503, headers: forgeHeaders });
  }
}
