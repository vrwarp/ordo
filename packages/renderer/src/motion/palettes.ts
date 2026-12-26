import type { GeneratedSpec } from '@ordo/domain';

/** The palettes: ground, body and light of each. */
export const PALETTE = {
  // Night blues
  lapis: ['#070b1f', '#1f3a8a', '#e0b354'],
  midnight: ['#05070f', '#16264f', '#9db7e8'],
  indigo: ['#080618', '#2c2a78', '#b9b4f2'],
  cobalt: ['#040b1c', '#0f4c9a', '#8fd0ff'],
  smalt: ['#060d18', '#234b74', '#c7d9e6'],
  azurite: ['#03101c', '#14628c', '#bfe7ec'],
  galilee: ['#03131a', '#1b6a7a', '#f1dda8'],
  moonstone: ['#0a0e16', '#46587a', '#e6ecf5'],
  frost: ['#070d14', '#3c6e8f', '#eaf7ff'],
  woad: ['#070b14', '#2f4a6d', '#d8c9a4'],
  // Golds
  beeswax: ['#120c05', '#8a5a1f', '#f6dfa6'],
  goldLeaf: ['#100a02', '#9a6a10', '#ffd97a'],
  honey: ['#140b02', '#a85f0c', '#ffc861'],
  saffron: ['#160802', '#b8480a', '#ffbe4d'],
  wheat: ['#110d06', '#7e6532', '#f2e2b0'],
  amber: ['#150902', '#9c4a08', '#ffb14a'],
  brass: ['#0e0c06', '#6f6326', '#e9db8c'],
  oilLamp: ['#0e0704', '#7a3b12', '#ffd08a'],
  ochre: ['#120b05', '#8c5524', '#e8c48c'],
  frankincense: ['#0f0c08', '#6b5540', '#f3e3c3'],
  // Violets
  vigil: ['#0e0718', '#4b2a6b', '#c9a9d6'],
  tyrian: ['#12030f', '#6a1646', '#f0a6c4'],
  murex: ['#10051a', '#5b1f86', '#e3b5ff'],
  amethyst: ['#0c0718', '#5a3e9e', '#d9cbff'],
  heather: ['#0d0912', '#5c4a6e', '#e2cfe0'],
  adventRose: ['#14060e', '#8a3558', '#ffc6cf'],
  wine: ['#12040a', '#6e1230', '#f2b38a'],
  hyacinth: ['#07081a', '#3b3fa0', '#f0c8e8'],
  iris: ['#0a0618', '#46309a', '#ffd98c'],
  fig: ['#0f0710', '#4e2a4a', '#e6b9a0'],
  // Reds
  vermilion: ['#140604', '#8c2a12', '#f2a03d'],
  madder: ['#130405', '#7c1a22', '#f6b0a0'],
  cinnabar: ['#150402', '#a52a14', '#ffb07a'],
  scarlet: ['#160203', '#a0121c', '#ffc9b0'],
  ember: ['#120302', '#7e1f08', '#ff9a4a'],
  pomegranate: ['#14030a', '#8e1438', '#ffb3a1'],
  terracotta: ['#130805', '#8a4228', '#f0c2a0'],
  sunset: ['#12050f', '#93304a', '#ffbe73'],
  coral: ['#10060a', '#9a3f3a', '#ffd3b8'],
  rust: ['#100604', '#6e3014', '#e8a86c'],
  // Greens
  verdigris: ['#04110e', '#1f5e50', '#bfd8b8'],
  malachite: ['#03110a', '#12694a', '#bdf0c8'],
  olive: ['#0b0e04', '#55601e', '#e6e0a0'],
  cedar: ['#06100b', '#2a5240', '#e4d3a6'],
  jordan: ['#041012', '#1f6460', '#d6f0dc'],
  sage: ['#0a0f0c', '#4b6656', '#e1ead6'],
  emerald: ['#02120b', '#0c6b3e', '#ffe59a'],
  moss: ['#080d05', '#3f5522', '#d9e3a8'],
  tidepool: ['#03110f', '#0e6a66', '#ffd9b0'],
  jasper: ['#07100c', '#2f6b4c', '#f5c6a5'],
  // Earth and grey
  ash: ['#0b0b0c', '#3a3a3d', '#cfc8bc'],
  linen: ['#0f0e0c', '#5e584c', '#f4eedf'],
  stone: ['#0c0d0e', '#4a5056', '#dadfe2'],
  iron: ['#08090b', '#333b47', '#b8c6d8'],
  clay: ['#110b08', '#6e4c3a', '#ebcdb4'],
  sackcloth: ['#0e0b09', '#4a3b30', '#cdb79c'],
  pearl: ['#0c0c11', '#5b5b70', '#f5f1f6'],
  smoke: ['#0a0a0c', '#45424c', '#d5ccd2'],
  bone: ['#0f0d0a', '#6a604f', '#fbf2dc'],
  silver: ['#090b0e', '#4c5b68', '#edf4fa'],
} satisfies Record<string, GeneratedSpec['colors']>;

/** A palette's name in the mixer: `adventRose` is Advent rose. */
export const paletteName = (id: string) =>
  id.replace(/^[a-z]/, (c) => c.toUpperCase()).replace(/[A-Z]/g, (c, at) => (at ? ` ${c.toLowerCase()}` : c));

/** The palettes by family, as the mixer lists them. */
export const PALETTE_GROUPS: readonly (readonly [string, readonly (keyof typeof PALETTE)[]])[] = [
  [
    'Night blues',
    ['lapis', 'midnight', 'indigo', 'cobalt', 'smalt', 'azurite', 'galilee', 'moonstone', 'frost', 'woad'],
  ],
  [
    'Golds',
    [
      'beeswax',
      'goldLeaf',
      'honey',
      'saffron',
      'wheat',
      'amber',
      'brass',
      'oilLamp',
      'ochre',
      'frankincense',
    ],
  ],
  [
    'Violets',
    ['vigil', 'tyrian', 'murex', 'amethyst', 'heather', 'adventRose', 'wine', 'hyacinth', 'iris', 'fig'],
  ],
  [
    'Reds',
    [
      'vermilion',
      'madder',
      'cinnabar',
      'scarlet',
      'ember',
      'pomegranate',
      'terracotta',
      'sunset',
      'coral',
      'rust',
    ],
  ],
  [
    'Greens',
    ['verdigris', 'malachite', 'olive', 'cedar', 'jordan', 'sage', 'emerald', 'moss', 'tidepool', 'jasper'],
  ],
  [
    'Earth and gray',
    ['ash', 'linen', 'stone', 'iron', 'clay', 'sackcloth', 'pearl', 'smoke', 'bone', 'silver'],
  ],
];
