/**
 * Riftbound Exhaustive Simulator — Runner
 *
 * Entry point that imports and runs all test suites.
 * Usage: npx tsx tools/simulator/run-all.ts
 */

import type { TestResult } from './simulate.js';

// Import test suites (these files will be created separately)
// For now, provide a smoke test to verify the engine loads correctly.
import { runSmokeTests } from './test-smoke.js';

/** Try to dynamically import an optional test module. */
async function tryLoadSuite(
  modulePath: string,
  exportName: string,
): Promise<(() => Promise<TestResult>) | null> {
  try {
    const mod = await import(/* @vite-ignore */ modulePath) as Record<string, unknown>;
    const fn = mod[exportName];
    if (typeof fn === 'function') return fn as () => Promise<TestResult>;
  } catch {
    // Module doesn't exist yet — that's fine
  }
  return null;
}

async function main() {
  console.log('=== Riftbound Exhaustive Simulator ===\n');

  const suites: Record<string, () => Promise<TestResult>> = {
    smoke: runSmokeTests,
  };

  // Dynamically try to load optional test suites
  const optionalSuites = [
    ['cards', './test-all-cards.js', 'runCardTests'],
    ['combat', './test-combat.js', 'runCombatTests'],
    ['triggers', './test-triggers.js', 'runTriggerTests'],
    ['spells', './test-spells.js', 'runSpellTests'],
    ['gameflows', './test-gameflows.js', 'runGameFlowTests'],
  ] as const;

  for (const [name, path, exportName] of optionalSuites) {
    const fn = await tryLoadSuite(path, exportName);
    if (fn) suites[name] = fn;
  }

  const results: Record<string, TestResult> = {};

  for (const [name, runner] of Object.entries(suites)) {
    console.log(`--- ${name.toUpperCase()} ---`);
    try {
      results[name] = await runner();
    } catch (err) {
      console.log(`  x Suite "${name}" threw an error: ${err}`);
      results[name] = { total: 1, passed: 0, failed: 1, failures: [{ name: `${name} suite`, reason: String(err) }] };
    }
    console.log('');
  }

  // Print summary
  const total = Object.values(results).reduce((sum, r) => sum + r.total, 0);
  const passed = Object.values(results).reduce((sum, r) => sum + r.passed, 0);
  const failed = Object.values(results).reduce((sum, r) => sum + r.failed, 0);

  console.log(`=== SUMMARY: ${passed}/${total} PASS, ${failed} FAIL ===`);
  if (failed > 0) {
    console.log('\nFailed tests:');
    for (const [category, r] of Object.entries(results)) {
      for (const f of r.failures) {
        console.log(`  x [${category}] ${f.name}: ${f.reason}`);
      }
    }
    process.exit(1);
  }
}

main().catch(err => {
  console.error('Fatal error:', err);
  process.exit(1);
});
