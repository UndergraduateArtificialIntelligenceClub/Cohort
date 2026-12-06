// Keeps sexual, hateful and other explicit GIFs out of the study buddy chat (lib/gifs.ts). Cohort is a university
// app and GIFs land in someone else's chat, so this errs toward hiding a harmless GIF over showing a bad one.
//
// The word list is the "obscenity" package's English set (sexual words, slurs and swearing), which also catches
// spelling tricks like "s3xy" and spaced-out letters, plus the words below that it leaves out because they
// aren't swearing. Keeping slurs in the package means they never have to be typed into this repo.
import {
  DataSet,
  RegExpMatcher,
  englishDataset,
  englishRecommendedTransformers,
  parseRawPattern,
} from "obscenity";

// Each is matched at the start of a word, so "nude" also blocks "nudes" and "nazi" blocks "nazis", but
// "Essex" and "grape" are fine. A "|" at the end means the whole word only ("heil|" leaves "heilo" alone).
// Add to this list when a bad GIF gets through.
const EXTRA_WORDS = [
  // Sexual or suggestive
  "nude", "naked", "nsfw", "bikini", "lingerie", "underwear", "thong", "shirtless", "topless", "twerk",
  "thirst", "horny", "hentai", "onlyfans", "stripper", "striptease", "pole danc", "booty", "cleavage",
  "seduc", "sensual", "kinky", "fetish", "bdsm", "playboy", "milf", "ahegao", "lewd", "erotic", "smut",
  "make out", "makeout", "making out", "spank", "grind on", "lap danc", "sugar daddy", "daddy issues",
  // Hate
  "nazi", "hitler", "swastika", "kkk", "heil|", "white power", "white pride", "isis", "terroris", "genocide",
  "holocaust", "lynch|", "lynching", "racis", "homophob", "transphob",
  // Violence and self-harm
  "gore", "suicid", "self harm", "kill yourself", "kys",
];

const dataset = new DataSet<{ originalWord: string }>().addAll(englishDataset);
for (const word of EXTRA_WORDS) {
  dataset.addPhrase((phrase) => phrase.setMetadata({ originalWord: word }).addPattern(parseRawPattern(`|${word}`)));
}

const matcher = new RegExpMatcher({ ...dataset.build(), ...englishRecommendedTransformers });

// Letters typed one at a time with something between them ("s e x y", "n.s.f.w"), joined back into a word
const SPACED_LETTERS = /(?<=(?:^|[^\p{L}\p{N}])\p{L})[^\p{L}\p{N}]+(?=\p{L}(?:$|[^\p{L}\p{N}]))/gu;

// True when a search or a GIF's title has a blocked word in it
export function isBlockedText(text: string): boolean {
  return matcher.hasMatch(text) || matcher.hasMatch(text.replace(SPACED_LETTERS, ""));
}

// GIPHY's own ratings, from its moderators, for GIFs sent before the switch to KLIPY (lib/giphy.ts). "g" is fine
// for everyone and "y" is made for kids; anything else (pg, pg-13, r) can be suggestive, so it isn't shown.
const SAFE_RATINGS = new Set(["g", "y"]);

export function isSafeRating(rating: unknown): boolean {
  return typeof rating === "string" && SAFE_RATINGS.has(rating.toLowerCase());
}
