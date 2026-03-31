import { writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchRiotGalleryCards } from './riot-scraper.js';
import { fetchGistCards } from './gist-import.js';
import { normalizeRiotCards, normalizeCards } from './normalize.js';
import type { NormalizedCard } from './normalize.js';
import { validateCards } from './validate.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

async function main() {
  console.log('=== Riftbound Card Importer ===\n');

  let normalized: NormalizedCard[];

  // Try official Riot gallery first (has all sets including Spiritforged)
  try {
    console.log('--- Source: Official Riot Card Gallery ---');
    const riotCards = await fetchRiotGalleryCards();
    console.log(`Raw cards fetched: ${riotCards.length}\n`);
    normalized = normalizeRiotCards(riotCards);
  } catch (err) {
    console.log(`Official gallery failed: ${err instanceof Error ? err.message : err}`);
    console.log('Falling back to OwenMelbz gist...\n');

    console.log('--- Source: OwenMelbz Gist (fallback) ---');
    const gistCards = await fetchGistCards();
    console.log(`Raw cards fetched: ${gistCards.length}\n`);
    normalized = normalizeCards(gistCards);
  }

  console.log(`Normalized: ${normalized.length} cards\n`);

  // Validate
  const { valid, errors } = validateCards(normalized);
  console.log(`Valid cards: ${valid.length}`);
  console.log(`Cards with errors: ${errors.length}\n`);

  if (errors.length > 0) {
    console.log('--- Validation Errors ---');
    for (const { card, issues } of errors.slice(0, 15)) {
      console.log(`  ${card.id} (${card.name}):`);
      for (const issue of issues) {
        console.log(`    - ${issue}`);
      }
    }
    if (errors.length > 15) {
      console.log(`  ... and ${errors.length - 15} more errors`);
    }
    console.log();
  }

  // Write output
  const outputDir = join(__dirname, '..', '..', '..', 'packages', 'cards', 'src', 'data');
  mkdirSync(outputDir, { recursive: true });

  const outputPath = join(outputDir, 'cards.json');
  writeFileSync(outputPath, JSON.stringify(valid, null, 2), 'utf-8');
  console.log(`Wrote ${valid.length} valid cards to ${outputPath}`);

  if (errors.length > 0) {
    const errorsPath = join(outputDir, 'import-errors.json');
    writeFileSync(
      errorsPath,
      JSON.stringify(
        errors.map(e => ({ id: e.card.id, name: e.card.name, issues: e.issues })),
        null,
        2,
      ),
      'utf-8',
    );
    console.log(`Wrote ${errors.length} error records to ${errorsPath}`);
  }

  // Summary by set
  const setCounts = new Map<string, number>();
  for (const card of valid) {
    setCounts.set(card.set, (setCounts.get(card.set) ?? 0) + 1);
  }
  console.log('\n--- Set Summary ---');
  for (const [set, count] of [...setCounts.entries()].sort()) {
    console.log(`  ${set}: ${count}`);
  }

  // Summary by type
  const typeCounts = new Map<string, number>();
  for (const card of valid) {
    typeCounts.set(card.cardType, (typeCounts.get(card.cardType) ?? 0) + 1);
  }
  console.log('\n--- Card Type Summary ---');
  for (const [type, count] of typeCounts) {
    console.log(`  ${type}: ${count}`);
  }

  // Summary by domain
  const domainCounts = new Map<string, number>();
  for (const card of valid) {
    for (const domain of card.domains) {
      domainCounts.set(domain, (domainCounts.get(domain) ?? 0) + 1);
    }
  }
  console.log('\n--- Domain Summary ---');
  for (const [domain, count] of [...domainCounts.entries()].sort()) {
    console.log(`  ${domain}: ${count}`);
  }

  console.log('\nDone!');
}

main().catch(console.error);
