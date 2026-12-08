// Friendly generated names for guest players, e.g. "StillOwl4821".

const ADJECTIVES = [
  'Steady', 'Still', 'Iron', 'Calm', 'Bold', 'Silent', 'Stony', 'Glassy', 'Laser', 'Sharp',
  'Wide', 'Fierce', 'Frozen', 'Hollow', 'Cosmic', 'Velvet', 'Neon', 'Lunar', 'Granite', 'Electric',
] as const;

const NOUNS = [
  'Owl', 'Hawk', 'Lynx', 'Gecko', 'Statue', 'Sphinx', 'Moth', 'Raven', 'Tiger', 'Viper',
  'Falcon', 'Mantis', 'Cobra', 'Panther', 'Golem', 'Gargoyle', 'Heron', 'Wolf', 'Kraken', 'Cyclops',
] as const;

function pick<T>(items: readonly T[], random: () => number): T {
  return items[Math.floor(random() * items.length)] as T;
}

export function generateGuestName(random: () => number = Math.random): string {
  const digits = String(Math.floor(random() * 10_000)).padStart(4, '0');
  return `${pick(ADJECTIVES, random)}${pick(NOUNS, random)}${digits}`;
}
