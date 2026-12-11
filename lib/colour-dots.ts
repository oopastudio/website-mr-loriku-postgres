// The colour dots on product cards (snippets/ml-card-meta.liquid), shared by the store's cards and the
// embroidery item picker.

// Specific names first, so "royal blue" matches royal before blue
export const COLOUR_MAP: [string, string][] = 'lightblue:#9cc7e8,skyblue:#8ec5e8,royal:#2549b8,navy:#1f2a44,bottlegreen:#1e4d2b,forest:#1e4d2b,ranger:#4b5a3a,olive:#6b6b3a,lime:#a4d03c,green:#2e7d32,charcoal:#3a3a3c,black:#111111,white:#ffffff,grey:#8e8e93,gray:#8e8e93,silver:#c7c7cc,orange:#ff6a13,yellow:#e6e21e,red:#c62828,maroon:#6b1e2e,burgundy:#6b1e2e,pink:#e889a8,purple:#6a3d9a,blue:#1e5aa8,teal:#1f8a8a,khaki:#b8a47a,stone:#c9bfae,bone:#e3dac9,cream:#f1e8d4,beige:#d9cbb0,wheat:#c9a66b,sand:#d6c29a,tan:#c8a27a,cedar:#8a5a3c,brown:#6d4c41,chocolate:#4e342e,graphite:#4a4a4f,gunmetal:#53565a,gunpowder:#4a4d50,army:#4b5320,snow:#f2f2f2,bottle:#1e4d2b,oldgold:#c9a227,gold:#e0b100,aqua:#2bb5c8,cyan:#1fb3d1,turquoise:#30c4c0,jade:#00a36c,indigo:#3f3f8f,cobal:#1f4fbf,denim:#4a6a8a,chambray:#7f9bb8,regatta:#2f5d9e,marine:#1f3f6e,midnight:#1c2340,iris:#5a4fcf,slate:#5f6b7a,storm:#6b7480,natural:#e8dfcc,ivory:#f6f1e1,latte:#c8a888,mushroom:#a99a86,taupe:#8b7d6b,pecan:#7a4f2e,cinnamon:#a0522d,auburn:#7c2b1a,rust:#a5441c,kangaroo:#a67b5b,moose:#6b4e3a,tundra:#8a8a78,melon:#ff8f6b,cardinal:#a51c30,cherry:#b0102c,raspberry:#c0245a,merlot:#6e1630,chili:#b22222,fuchsia:#d1268b,magenta:#c2185b,dustyrose:#c9a0a0,rose:#e7a1b0,sage:#9caf88,moss:#5b6b3a,volcanic:#4a4a4a,ash:#c8c8c8,multicam:linear-gradient(135deg, #7a7354 33%, #a89f78 33% 66%, #5a4d3a 66%),camo:linear-gradient(135deg, #5b5a3a 33%, #8a7f5a 33% 66%, #3e3a2a 66%),marle:#a7a9ac,sky:#8ec5e8'
  .split(/,(?![^(]*\))/)
  .map((pair) => { const i = pair.indexOf(':'); return [pair.slice(0, i), pair.slice(i + 1)] as [string, string]; });

export function dotBackground(value: string): string {
  const hexes = value
    .toLowerCase()
    .split('/')
    .slice(0, 2)
    .map((part) => {
      const key = part.replace(/[ .-]/g, '');
      return COLOUR_MAP.find(([k]) => key.includes(k))?.[1] ?? '#d1d1d6';
    });
  const pattern = hexes.find((h) => h.startsWith('linear')); // camo prints are a pattern, not two colours
  if (pattern) return pattern;
  return hexes.length > 1 ? `linear-gradient(135deg, ${hexes[0]} 50%, ${hexes[1]} 50%)` : hexes[0];
}
