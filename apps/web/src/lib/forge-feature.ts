export function forgeFeatureEnabled(environment: Record<string, string | undefined> = process.env): boolean {
  return environment.RIVET_FORGE_ENABLED?.trim() === 'true';
}
