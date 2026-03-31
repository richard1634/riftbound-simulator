import type { RawGistCard } from './types.js';

const GIST_RAW_URL =
  'https://gist.githubusercontent.com/OwenMelbz/e04dadf641cc9b81cb882b4612343112/raw';

/**
 * Fetch raw card data from the OwenMelbz community gist.
 */
export async function fetchGistCards(): Promise<RawGistCard[]> {
  console.log('Fetching card data from OwenMelbz gist...');

  const response = await fetch(GIST_RAW_URL);
  if (!response.ok) {
    throw new Error(`Failed to fetch gist: ${response.status} ${response.statusText}`);
  }

  const data = await response.json() as unknown;

  // The gist may be a flat array or nested structure
  if (Array.isArray(data)) {
    console.log(`Fetched ${data.length} cards from gist.`);
    return data as RawGistCard[];
  }

  // If it's an object with a cards/data field
  if (typeof data === 'object' && data !== null) {
    const obj = data as Record<string, unknown>;
    if (Array.isArray(obj['cards'])) {
      console.log(`Fetched ${(obj['cards'] as unknown[]).length} cards from gist.`);
      return obj['cards'] as RawGistCard[];
    }
    if (Array.isArray(obj['data'])) {
      console.log(`Fetched ${(obj['data'] as unknown[]).length} cards from gist.`);
      return obj['data'] as RawGistCard[];
    }
  }

  throw new Error('Unexpected gist data format. Expected an array of cards.');
}
