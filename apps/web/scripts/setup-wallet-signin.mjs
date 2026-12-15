import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { PrismaClient } from '@prisma/client';

dotenv.config({ path: [fileURLToPath(new URL('../.env.local', import.meta.url)), fileURLToPath(new URL('../.env', import.meta.url))], quiet: true });
if (!process.env.DATABASE_URL) throw new Error('Configure DATABASE_URL first.');
const schema = new URL(process.env.DATABASE_URL).searchParams.get('schema') || 'public';
const client = new PrismaClient();
try {
  const sql = await readFile(new URL('../prisma/wallet-signin.sql', import.meta.url), 'utf8');
  await client.$transaction(async tx => {
    await tx.$executeRawUnsafe("SET LOCAL lock_timeout = '5s'");
    await tx.$executeRawUnsafe(`SET LOCAL search_path TO "${schema.replaceAll('"', '""')}"`);
    await tx.$queryRawUnsafe('SELECT 1 FROM pg_advisory_xact_lock(7824110)');
    for (const statement of sql.split(';').filter(part => part.trim())) await tx.$executeRawUnsafe(statement);
  }, { timeout: 45000 });
  console.log('Wallet sign-in schema ready.');
} finally { await client.$disconnect(); }
