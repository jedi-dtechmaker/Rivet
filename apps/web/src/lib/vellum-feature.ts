export function vellumFeatureEnabled(environment: Record<string, string | undefined> = process.env): boolean {
  return environment.RIVET_VELLUM_ENABLED?.trim() === 'true';
}
