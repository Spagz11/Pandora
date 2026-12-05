export type ResKey = 'steel' | 'timber' | 'food' | 'filters' | 'samples' | 'medicine';

export interface BuildingDef {
  id: string;
  name: string;
  w: number;
  h: number;
  cost: Partial<Record<ResKey, number>>;
  /** Construction effort in skilled work-minutes. */
  work: number;
  /** Positive = produces kW, negative = consumes kW. */
  power: number;
  solar?: boolean;
  /** Battery capacity in kWh. */
  battery?: number;
  /** Pressurized: people inside breathe without exopacks. */
  sealed?: boolean;
  /** Impassable once built. */
  blocks?: boolean;
  beds?: number;
  /** Max worker slots for a workplace. */
  slots?: number;
  /** People supported by this scrubber. */
  air?: number;
  /** Light radius in tiles at night. */
  light?: number;
  /** Supplies are stored and handed out here. */
  storage?: boolean;
  /** Radio relay range in tiles. */
  radio?: number;
  /** Patient beds in a med bay. */
  patientBeds?: number;
  /** Turret range in tiles. */
  range?: number;
  buildable: boolean;
  category: 'Life support' | 'Power' | 'Production' | 'Structure';
  desc: string;
}

export const BUILDINGS: Record<string, BuildingDef> = {
  pad: {
    id: 'pad', name: 'Landing pad', w: 4, h: 4, cost: {}, work: 0, power: 0, storage: true, light: 4,
    buildable: false, category: 'Structure',
    desc: 'Where shuttles land. Supplies are stored and handed out here.',
  },
  habitat: {
    id: 'habitat', name: 'Habitat module', w: 3, h: 3, cost: { steel: 40 }, work: 240, power: -2,
    sealed: true, beds: 4, light: 3, buildable: true, category: 'Life support',
    desc: 'Pressurized living quarters with 4 beds. Colonists eat and sleep here.',
  },
  scrubber: {
    id: 'scrubber', name: 'Air scrubber', w: 2, h: 2, cost: { steel: 25 }, work: 150, power: -3,
    air: 6, blocks: true, buildable: true, category: 'Life support',
    desc: 'Keeps the base atmosphere breathable for 6 people. Needs power.',
  },
  generator: {
    id: 'generator', name: 'Generator', w: 2, h: 2, cost: { steel: 35 }, work: 180, power: 8,
    blocks: true, buildable: true, category: 'Power',
    desc: 'Steady 8 kW day and night.',
  },
  solar: {
    id: 'solar', name: 'Solar array', w: 2, h: 2, cost: { steel: 15 }, work: 90, power: 5, solar: true,
    blocks: true, buildable: true, category: 'Power',
    desc: 'Up to 5 kW in daylight, nothing at night.',
  },
  battery: {
    id: 'battery', name: 'Battery bank', w: 1, h: 1, cost: { steel: 20 }, work: 60, power: 0, battery: 60,
    blocks: true, buildable: true, category: 'Power',
    desc: 'Stores 60 kWh of surplus power for the night.',
  },
  hydroponics: {
    id: 'hydroponics', name: 'Hydroponics bay', w: 3, h: 3, cost: { steel: 30, timber: 10 }, work: 200,
    power: -3, sealed: true, slots: 2, light: 2, buildable: true, category: 'Production',
    desc: 'Grows food. Needs power and workers; botany skill speeds it up.',
  },
  workshop: {
    id: 'workshop', name: 'Workshop', w: 3, h: 2, cost: { steel: 25, timber: 15 }, work: 180, power: -2,
    sealed: true, slots: 2, light: 2, buildable: true, category: 'Production',
    desc: 'Turns 1 steel into 2 exopack filters. Needs power and workers.',
  },
  helipad: {
    id: 'helipad', name: 'Helipad', w: 3, h: 3, cost: {}, work: 0, power: 0, light: 3, radio: 45,
    buildable: false, category: 'Structure',
    desc: 'Home of the colony\'s Samson tiltrotor. Expedition teams board here. The base radio mast reaches 45 tiles.',
  },
  relay: {
    id: 'relay', name: 'Radio relay', w: 1, h: 1, cost: { steel: 20 }, work: 90, power: -1, radio: 35, light: 1,
    blocks: true, buildable: true, category: 'Structure',
    desc: 'Extends radio contact with field teams by 35 tiles around it. Needs power.',
  },
  medbay: {
    id: 'medbay', name: 'Med bay', w: 3, h: 3, cost: { steel: 35, timber: 10 }, work: 220, power: -2, sealed: true,
    slots: 1, patientBeds: 2, light: 2, buildable: true, category: 'Life support',
    desc: 'Two patient beds. A medic treats the injured much faster, using medicine when there is some.',
  },
  turret: {
    id: 'turret', name: 'Sentry turret', w: 1, h: 1, cost: { steel: 30 }, work: 120, power: -1, range: 9, blocks: true,
    buildable: true, category: 'Structure',
    desc: 'Automatically fires at predators and raiders within 9 tiles. Needs power.',
  },
  storage: {
    id: 'storage', name: 'Supply depot', w: 2, h: 2, cost: { timber: 20 }, work: 60, power: 0, storage: true,
    buildable: true, category: 'Structure',
    desc: 'Another place to collect food and filters, saving long walks.',
  },
  floodlight: {
    id: 'floodlight', name: 'Floodlight', w: 1, h: 1, cost: { steel: 6 }, work: 30, power: -1, light: 7,
    blocks: true, buildable: true, category: 'Structure',
    desc: 'Lights the perimeter at night.',
  },
  fence: {
    id: 'fence', name: 'Fence', w: 1, h: 1, cost: { timber: 2 }, work: 10, power: 0, blocks: true,
    buildable: true, category: 'Structure',
    desc: 'Simple perimeter fence.',
  },
};

export const BUILD_ORDER = [
  'habitat', 'scrubber', 'hydroponics', 'workshop', 'medbay', 'generator', 'solar', 'battery', 'storage', 'relay', 'turret', 'floodlight', 'fence',
];

export type Skill = 'construction' | 'botany' | 'crafting' | 'forestry' | 'shooting' | 'medicine' | 'science' | 'social';
export const SKILLS: Skill[] = ['construction', 'botany', 'crafting', 'forestry', 'shooting', 'medicine', 'science', 'social'];

export interface Dept {
  id: string;
  name: string;
  color: number;
  roles: { name: string; skills: Partial<Record<Skill, number>> }[];
}

export const DEPTS: Record<string, Dept> = {
  ops: {
    id: 'ops', name: 'Operations', color: 0xd08a2e,
    roles: [
      { name: 'Engineer', skills: { construction: 8, crafting: 7 } },
      { name: 'Builder', skills: { construction: 9, forestry: 6 } },
    ],
  },
  sci: {
    id: 'sci', name: 'Science', color: 0x3e8fd0,
    roles: [
      { name: 'Botanist', skills: { botany: 9, science: 7 } },
      { name: 'Xenobiologist', skills: { science: 9, botany: 5, social: 7 } },
    ],
  },
  sec: {
    id: 'sec', name: 'Security', color: 0x6b7a4a,
    roles: [{ name: 'Soldier', skills: { shooting: 9, forestry: 5, construction: 4 } }],
  },
  med: {
    id: 'med', name: 'Medical', color: 0xe8e8e8,
    roles: [{ name: 'Medic', skills: { medicine: 9, botany: 4, social: 5 } }],
  },
};

export interface TraitDef {
  id: string;
  name: string;
  desc: string;
  mood?: number;
  work?: number;
  walk?: number;
  filter?: number;
  nightOwl?: boolean;
  botany?: number;
  /** Added to a mission leader's threat tolerance. */
  nerve?: number;
}

export const TRAITS: Record<string, TraitDef> = {
  hardworker: { id: 'hardworker', name: 'Hard worker', desc: 'Works 20% faster.', work: 1.2 },
  lazy: { id: 'lazy', name: 'Lazy', desc: 'Works 20% slower.', work: 0.8 },
  optimist: { id: 'optimist', name: 'Optimist', desc: '+8 mood.', mood: 8 },
  pessimist: { id: 'pessimist', name: 'Pessimist', desc: '-8 mood.', mood: -8 },
  ironlungs: { id: 'ironlungs', name: 'Steady breather', desc: 'Exopack filters last 30% longer.', filter: 0.7 },
  heavybreather: { id: 'heavybreather', name: 'Heavy breather', desc: 'Exopack filters wear 30% faster.', filter: 1.3 },
  nightowl: { id: 'nightowl', name: 'Night owl', desc: 'Sleeps late and works into the night.', nightOwl: true },
  fastwalker: { id: 'fastwalker', name: 'Quick on their feet', desc: 'Walks 20% faster.', walk: 1.2 },
  greenthumb: { id: 'greenthumb', name: 'Green thumb', desc: 'Grows food 25% faster.', botany: 1.25 },
  junglelover: { id: 'junglelover', name: 'Jungle lover', desc: 'Happier when working outside the wire.' },
  claustrophobic: { id: 'claustrophobic', name: 'Claustrophobic', desc: 'Dislikes long stretches inside modules.' },
  brave: { id: 'brave', name: 'Brave', desc: 'Keeps a mission going when others would turn back.', nerve: 20 },
  cautious: { id: 'cautious', name: 'Cautious', desc: 'Calls a retreat at the first sign of danger.', nerve: -20 },
};

export const TRAIT_IDS = Object.keys(TRAITS);
/** Pairs of traits that can't appear together. */
export const TRAIT_CONFLICTS: [string, string][] = [
  ['hardworker', 'lazy'],
  ['optimist', 'pessimist'],
  ['ironlungs', 'heavybreather'],
  ['junglelover', 'claustrophobic'],
  ['brave', 'cautious'],
];
