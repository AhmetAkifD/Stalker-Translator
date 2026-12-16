// METAL GEAR SOLID glossaries by type (names from the Metal Gear Wiki), named like the other Metal Gear
// glossaries (MG1_Karakterler, ...). Turkish translations and readings are filled in by the translator;
// terms without a translation are not sent to the AI.
// Wiki qualifiers in parentheses are left out, because the glossary matches the term inside the game text.
const CHARACTERS = [
  'Donald Anderson', 'Kenneth Baker', 'Big Boss', 'Matt Campbell', 'Roy Campbell', 'Carlos Esmeralda',
  'Charles de Gaulle', 'Decoy Octopus', 'Drago Pettrovich Madnar', 'Emmerich', 'Hal Emmerich', 'Genola',
  'Gray Fox', 'Jim Houseman', 'Naomi Hunter', "Naomi Hunter's parents", 'Kazuhira Miller', 'Mei Ling',
  'Liquid Snake', "Liquid Snake's Pentagon spy", "Miller's assassin", 'Next-Generation Special Forces',
  'Para-Medic', 'President of the United States', 'Psycho Mantis', "Psycho Mantis's parents",
  'Revolver Ocelot', 'Nastasha Romanenko', 'Johnny Sasaki', 'Sergei Gurlukovich', 'Meryl Silverburgh',
  'Sniper Wolf', 'Solid Snake', "Solid Snake's Huskies", 'Solidus Snake', 'Venom Snake', 'Vulcan Raven',
];
const ITEMS = [
  'Bandana', 'Binoculars', 'Body armor', 'Camera', 'Card key', 'Cardboard box', 'Cigarette', 'Cold medicine',
  'Handkerchief', 'Ketchup', 'Kuidaore', 'Mine detector', 'Night vision goggles', 'Optical disc', 'Pentazemin',
  'Permissive Action Link', 'Ration', 'Rope', 'Stealth Camouflage', 'Suppressor', 'Thermal goggles', 'Time bomb',
];
const VEHICLES = [
  'Boeing E-3 Sentry', 'Fighter aircraft', 'Light utility vehicle', 'M1 Abrams', 'Metal Gear REX', 'Mil Mi-24',
  'Railroad car', 'Stealth aircraft', 'Submarine', 'Swimmer Delivery Vehicle', 'Tank', 'Truck', 'USS Discovery',
];

const WEAPONS = [
  'Chaff grenade', 'Colt Single Action Army Revolver', 'Desert Eagle', 'FAMAS', 'FIM-92 Stinger', 'FOXDIE',
  'High-frequency blade', 'M18 Claymore anti-personnel mine', 'M2 Heavy Machinegun', 'M61 Vulcan', 'M67', 'MP5',
  'Nikita', 'Plastic explosive', 'Poison gas', 'PSG1', 'SOCOM', 'Solar Gun', 'SPAS-12', 'Stun grenade',
];

const make =(prefix, list) => list.map((original, i) => ({ id: `${prefix}_${i + 1}`, original, translation: '', pronunciation: '' }));

// glossary file name -> terms
export const MGS1_GLOSSARIES = {
  MGS1_Karakterler: make('mgs1_karakterler', CHARACTERS),
  MGS1_Esyalar: make('mgs1_esyalar', ITEMS),
  MGS1_Araclar: make('mgs1_araclar', VEHICLES),
  MGS1_Silahlar: make('mgs1_silahlar', WEAPONS),
};
