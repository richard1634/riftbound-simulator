/**
 * Scrapes card data from the official Riftbound card gallery.
 * Extracts __NEXT_DATA__ JSON from the server-rendered page.
 */

export interface RiotGalleryCard {
  id: string;
  name: string;
  collectorNumber: number;
  publicCode?: string;
  set: { label: string; value: { id: string; label: string } };
  domain: { label: string; values: { id: string; label: string }[] };
  rarity: { label: string; value: { id: string; label: string } };
  cardType: { label: string; type: { id: string; label: string }[] };
  cardImage?: {
    url?: string;
    dimensions?: { height: number; width: number };
  };
  illustrator?: string[];
  text?: string;
  energy?: number | null;
  might?: number | null;
  tags?: string[] | null;
  flags?: string[];
}

const GALLERY_URL = 'https://riftbound.leagueoflegends.com/en-us/card-gallery/';

/**
 * Fetch all cards from the official Riftbound card gallery.
 */
export async function fetchRiotGalleryCards(): Promise<RiotGalleryCard[]> {
  console.log('Fetching card data from official Riftbound card gallery...');

  const response = await fetch(GALLERY_URL, {
    headers: {
      'User-Agent': 'RiftboundSimulator/0.1 (card-importer)',
      'Accept': 'text/html',
    },
  });

  if (!response.ok) {
    throw new Error(`Failed to fetch gallery: ${response.status} ${response.statusText}`);
  }

  const html = await response.text();

  // Extract __NEXT_DATA__ JSON
  const nextDataMatch = html.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/);
  if (!nextDataMatch?.[1]) {
    throw new Error('Could not find __NEXT_DATA__ in page HTML');
  }

  const nextData = JSON.parse(nextDataMatch[1]);

  // Navigate to the card gallery blade: props.pageProps.page.blades[N].cards.items
  const blades = nextData?.props?.pageProps?.page?.blades;
  if (!Array.isArray(blades)) {
    throw new Error('Could not find blades in __NEXT_DATA__');
  }

  const galleryBlade = blades.find(
    (b: { type?: string }) => b.type === 'riftboundCardGallery'
  );

  if (!galleryBlade?.cards?.items) {
    throw new Error('Could not find riftboundCardGallery blade with cards.items');
  }

  const cards = galleryBlade.cards.items as RiotGalleryCard[];
  console.log(`Fetched ${cards.length} cards from official gallery.`);

  return cards;
}
