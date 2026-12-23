export interface CreatureFact {
  name: string
  fact: string
}

/** Fish species, by `CreatureType.variant`. Each matches the scan in SCHOOL_FISH_MODEL_PATHS. */
const FISH: readonly CreatureFact[] = [
  {
    // https://www.pbs.org/wgbh/nova/nature/beaches-fish-poo.html
    name: 'Knobsnout parrotfish',
    fact: 'Parrotfish grind up coral as they feed and pass it out as fine sand.',
  },
  {
    // https://pmc.ncbi.nlm.nih.gov/articles/PMC6568253
    name: 'Snooty wrasse',
    fact: 'Many wrasses start life female and become male later on.',
  },
  {
    // https://fishbase.se/summary/11124
    name: 'Blue-striped angelfish',
    fact: 'Young ones look very different from the adults.',
  },
  {
    // https://eprints.cmfri.org.in/13385/1/IUCN_2018_Cephalopholis%20igarashiensis.pdf
    name: 'Neptune grouper',
    fact: 'It usually lives far deeper than this, between about 64 and 250 metres down.',
  },
]

/** The other simulated animals, by `CreatureType.type`. */
const BY_TYPE: Readonly<Record<number, CreatureFact>> = {
  1: {
    // https://www.livescience.com/5921-hammerhead-sharks-360-degrees-stereo.html
    name: 'Scalloped hammerhead',
    fact: 'With an eye at each end of its head, it can see all the way around itself.',
  },
  2: {
    // https://www.nationalgeographic.com/animals/article/130722-dolphins-whistle-names-identity-animals-science
    name: 'Bottlenose dolphin',
    fact: 'Each dolphin has its own whistle, which others use much like a name.',
  },
  3: {
    // https://oceanservice.noaa.gov/facts/jellyfish.html
    name: 'Jellyfish',
    fact: 'It has no brain, no heart and no blood.',
  },
  4: {
    // https://en.wikipedia.org/wiki/Japanese_eagle_ray
    name: 'Japanese eagle ray',
    fact: 'It spends most of its time near the bottom, eating crustaceans and fish.',
  },
  5: {
    // https://doaj.org/article/bd94552fb31a48aeb54d66df8b6a7e64
    name: 'Flatback turtle',
    fact: 'It nests in only one country in the world: Australia.',
  },
  6: {
    // https://wsgcrabteam.uw.edu/?p=65127
    name: 'Crab',
    fact: 'A lost claw grows back a little at each moult. Full size takes about three.',
  },
  7: {
    // https://oceanexplorer.noaa.gov/okeanos/explorations/ex1504/logs/sept23/media/seastar.html
    name: 'Starfish',
    fact: 'It eats by pushing its stomach out through its mouth.',
  },
  8: {
    // https://depts.washington.edu/embryology/index.php?id=anaphys
    name: 'Sea urchin',
    fact: "Its mouth has five teeth, in a structure called Aristotle's lantern.",
  },
  9: {
    // https://sanctuaries.noaa.gov/news/sep22/mysteries-of-humpback-whale-song.html
    name: 'Humpback whale',
    fact: 'Scientists believe that only the males sing.',
  },
}

/** Ambient reef animals, by the `userData.kind` that ExtraOceanLife sets. */
export const EXTRA_LIFE_FACTS: Readonly<Record<string, CreatureFact>> = {
  clownfish: {
    // https://www.nationalgeographic.com/animals/fish/facts/clownfish
    name: 'Clownfish',
    fact: 'All are born male. The leader of each group is the one that turns female.',
  },
  sardine: {
    // https://en.wikipedia.org/wiki/Bait_ball
    name: 'Sardines',
    fact: 'Under attack they pack into a ball that seldom lasts more than ten minutes.',
  },
  cowfish: {
    // https://en.wikipedia.org/wiki/Longhorn_cowfish
    name: 'Longhorn cowfish',
    fact: 'It blows jets of water into the sand to uncover food.',
  },
  angler: {
    // https://ocean.si.edu/ocean-life/fish/meet-tiny-bacteria-give-anglerfishes-their-spooky-glow
    name: 'Anglerfish',
    fact: 'Millions of glowing bacteria light the lure on her head.',
  },
  octopus: {
    // https://www.nhm.ac.uk/discover/octopuses-keep-surprising-us-here-are-eight-examples-how.html
    name: 'Common octopus',
    fact: 'It has three hearts and blue blood.',
  },
  cuttlefish: {
    // https://pmc.ncbi.nlm.nih.gov/articles/PMC3107294
    name: 'Golden cuttlefish',
    fact: 'Most cuttlefish are colour-blind, yet they match the colours around them.',
  },
  combjelly: {
    // https://ocean.si.edu/ocean-life/invertebrates/comb-jelly-reflecting-colors
    name: 'Comb jelly',
    fact: 'The rainbow is not a glow. Its beating combs scatter the light.',
  },
  hermitcrab: {
    // https://scientificamerican.com/article/life-shell-game-hermit-crabs-exchange-shells
    name: 'Blue-striped hermit crab',
    fact: 'Hermit crabs line up by size, then each moves into the next shell up.',
  },
  nautilus: {
    // https://oceana.org/?p=16151
    name: 'Chambered nautilus',
    fact: 'It has about 90 tentacles, and none of them has suckers.',
  },
  giantclam: {
    // https://en.wikipedia.org/wiki/Crocus_clam
    name: 'Boring clam',
    fact: 'The smallest giant clam. It bores into coral rock, and algae in its mantle feed it.',
  },
  seacucumber: {
    // https://pmc.ncbi.nlm.nih.gov/articles/PMC9501386
    name: 'Japanese sea cucumber',
    fact: 'It can throw out its own gut and grow a new one in about three weeks.',
  },
  squid: {
    // https://en.wikipedia.org/wiki/Bigfin_reef_squid
    name: 'Bigfin reef squid',
    fact: 'It lives for less than a year.',
  },
  pufferfish: {
    // https://www.aquarium-larochelle.com/?p=5497
    name: 'Porcupinefish',
    fact: 'When frightened, it swallows water and blows up like a balloon.',
  },
  seasnake: {
    // https://www.nhm.ac.uk/discover/sea-snakes-sea-kraits-and-their-aquatic-adaptations.html
    name: 'Sea snake',
    fact: 'It has lungs and no gills, so it must come up for air.',
  },
  seahorse: {
    // https://en.wikipedia.org/wiki/Seahorse
    name: 'Seahorse',
    fact: 'The male carries the eggs, in a pouch.',
  },
  eel: {
    // https://www.ucdavis.edu/news/alien-jaws-help-moray-eels-feed
    name: 'Moray eel',
    fact: 'A second set of jaws in its throat shoots forward to drag prey in.',
  },
  lobster: {
    // https://pateklab.biology.duke.edu/research/acoustic-biomechanics/sound-in-the-sea-spiny-lobsters/
    name: 'Japanese spiny lobster',
    fact: 'Spiny lobsters scare off attackers by rasping their antennae like a violin bow.',
  },
  nudibranch: {
    // https://ocean.si.edu/ocean-life/invertebrates/how-sea-slugs-steal-defenses-their-prey
    name: 'Nudibranch',
    fact: 'Some nudibranchs steal stinging cells from their prey and use them in defence.',
  },
}

/** What to say about a simulated animal. */
export function creatureFact(type: number, variant: number): CreatureFact | undefined {
  return type === 0 ? FISH[variant % FISH.length] : BY_TYPE[type]
}
