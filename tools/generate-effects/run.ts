/**
 * Generate structured effects for all cards using Claude API and merge into cards.json.
 *
 * This is a convenience wrapper around llm-generate.ts.
 *
 * Usage:
 *   npx tsx tools/generate-effects/run.ts          # Preview changes (diff mode)
 *   npx tsx tools/generate-effects/run.ts --apply   # Apply changes
 */

console.log('Use llm-generate.ts directly:');
console.log('  npx tsx tools/generate-effects/llm-generate.ts --diff     # Preview changes');
console.log('  npx tsx tools/generate-effects/llm-generate.ts --apply    # Apply changes');
console.log('');
console.log('To regenerate cards-with-effects.json from existing cards.json:');
console.log('  npx tsx tools/generate-effects/generate.ts');
