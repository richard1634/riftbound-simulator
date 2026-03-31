/**
 * Raw card data shape from OwenMelbz gist.
 */
export interface RawGistCard {
  id: string;
  name: string;
  collectorNumber: string | number;
  publicCode: string;
  set: string;
  setName: string;
  domains: { id: string; label: string }[];
  rarity: { id: string; label: string };
  cardType: { id: string; label: string }[];
  cardImage: {
    url: string;
    colors?: {
      primary?: string;
      secondary?: string;
      label?: string;
    };
    accessibilityText?: string;
  };
  illustrator: string[];
  text: string;
  energy: number;
  power?: number;
}
