// Auto-synchronized from /Users/mdd/Desktop/maivideo/backend/app/services/pixverse_prompt.py.
// Deterministic semantic safety normalization shared across StoryAI image/video prompts.

import {
  DEFAULT_CONTEXTUAL_REPLACEMENTS,
  DEFAULT_LITERAL_REPLACEMENTS,
  DEFAULT_NO_BOUNDARY_REPLACEMENTS,
  DEFAULT_WORD_REPLACEMENTS,
} from "./pixverse-prompt-tables";

export {
  DEFAULT_CONTEXTUAL_REPLACEMENTS,
  DEFAULT_LITERAL_REPLACEMENTS,
  DEFAULT_NO_BOUNDARY_REPLACEMENTS,
  DEFAULT_WORD_REPLACEMENTS,
};

function normalizeApostrophes(text: string): string {
  return text.replace(/[\u2019\u2018]/g, "'");
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
}

function escapeWithApostropheVariants(source: string): string {
  const escaped = escapeRegExp(normalizeApostrophes(source));
  return escaped.replace(/'/g, "['\u2019\u2018]");
}

function compileBoundaryRules(entries: ReadonlyArray<readonly [string, string]>) {
  const merged = new Map<string, readonly [string, string]>();
  for (const [source, target] of entries) {
    merged.set(normalizeApostrophes(source).toLowerCase(), [source, target]);
  }
  const ordered = [...merged.values()].sort((left, right) => right[0].length - left[0].length);
  const pattern = new RegExp(
    `(?<![\\p{L}\\p{N}_])(?:${ordered.map(([source]) => escapeWithApostropheVariants(source)).join("|")})(?![\\p{L}\\p{N}_])`,
    "giu",
  );
  const map = new Map<string, [string, string]>();
  for (const [source, target] of ordered) {
    map.set(normalizeApostrophes(source).toLowerCase(), [target, source]);
  }
  return { pattern, map };
}

function compileNoBoundaryRules(entries: ReadonlyArray<readonly [string, string]>) {
  const merged = new Map<string, readonly [string, string]>();
  for (const [source, target] of entries) {
    merged.set(source.toLowerCase(), [source, target]);
  }
  const ordered = [...merged.values()].sort((left, right) => right[0].length - left[0].length);
  const pattern = ordered.length
    ? new RegExp(
        `(?:${ordered.map(([source]) => escapeRegExp(source)).join("|")})(?!\\u0E31|[\\u0E34-\\u0E3A]|[\\u0E47-\\u0E4E])`,
        "giu",
      )
    : null;
  const map = new Map<string, [string, string]>();
  for (const [source, target] of ordered) {
    map.set(source.toLowerCase(), [target, source]);
  }
  return { pattern, map };
}

const LITERAL_RULES = compileBoundaryRules([
  ...DEFAULT_CONTEXTUAL_REPLACEMENTS,
  ...DEFAULT_LITERAL_REPLACEMENTS,
  ...DEFAULT_WORD_REPLACEMENTS,
]);
const NO_BOUNDARY_RULES = compileNoBoundaryRules(DEFAULT_NO_BOUNDARY_REPLACEMENTS);

const WB_L = "(?<![\\p{L}\\p{N}_])";
const WB_R = "(?![\\p{L}\\p{N}_])";
const WBD_L = "(?<![\\p{L}\\p{N}_-])";

const URL_PATTERN = /(?:https?|ftp):\/\/[^\s<>'"]+|www\.[^\s<>'"]+/giu;

const MINOR_AGE_WORDS_EN =
  "(?:1[0-7]|[1-9]|one|two|three|four|five|six|seven|eight|nine|ten|" +
  "eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen)";
const NOT_ADULT_TENS_BEFORE =
  WBD_L +
  "(?<!twenty\\s)(?<!thirty\\s)(?<!forty\\s)(?<!fifty\\s)" +
  "(?<!sixty\\s)(?<!seventy\\s)(?<!eighty\\s)(?<!ninety\\s)";

const MINOR_AGE_EN_PATTERN = new RegExp(
  NOT_ADULT_TENS_BEFORE +
    MINOR_AGE_WORDS_EN +
    "[-\\s]+(?:years?|yrs?)[-\\s]+old\\s+" +
    "(?!(?:whiskey|whisky|bourbon|wine|scotch|rum|brandy|cognac|oak|pine|maple|cheddar|bonsai|dog|dogs|puppy|puppies|cat|cats|kitten|kittens|retriever|bulldog|poodle|beagle|husky|terrier|corgi|horse|horses|mare|stallion|pony|tree|trees|car|cars|truck|van|motorcycle|house|houses|building|bridge|statue|bottle|cask|barrel|painting|guitar|violin|piano|watch|clock|vintage)" +
    WB_R +
    ")" +
    "(?<mods>(?:(?!(?:girls?|boys?|children|child|kids?|teens?|teenagers?|daughters?|sons?|sisters?|brothers?|patients?|characters?|students?|neighbors?|friends?|classmates?|cousins?|nieces?|nephews?|roommates?|schoolmates?|playmates?|siblings?|guests?|visitors?|strangers?|babies|baby|toddlers?|infants?|woman|man|whiskey|whisky|bourbon|wine|scotch|rum|brandy|cognac|oak|pine|maple|cheddar|bonsai|dog|dogs|puppy|puppies|cat|cats|kitten|kittens|retriever|bulldog|poodle|beagle|husky|terrier|corgi|horse|horses|mare|stallion|pony|tree|trees|car|cars|truck|van|motorcycle|house|houses)" +
    WB_R +
    ")[A-Za-zÀ-Ỹà-ỹ-]+\\s+){0,3}?)" +
    "(?<noun>girls?|boys?|children|child|kids?|teens?|teenagers?|daughters?|sons?|sisters?|brothers?|patients?|characters?|students?|neighbors?|friends?|classmates?|cousins?|nieces?|nephews?|roommates?|schoolmates?|playmates?|siblings?|guests?|visitors?|strangers?|babies|baby|toddlers?|infants?)" +
    WB_R,
  "giu",
);

const MINOR_AGE_COMMA_STANDALONE_EN_PATTERN = new RegExp(
  "(?<=,\\s)" + MINOR_AGE_WORDS_EN + "[-\\s]+(?:years?|yrs?)[-\\s]+old(?=\\s*(?:[,.;:\\)]|$))",
  "giu",
);

const MINOR_AGE_REVERSED_EN_PATTERN = new RegExp(
  WB_L +
    "(?:" +
    "(girls?|boys?|children|child|kids?|teens?|teenagers?|daughters?|sons?|sisters?|brothers?|patients?|characters?|students?)\\s+aged\\s+" +
    MINOR_AGE_WORDS_EN +
    "|aged\\s+" +
    MINOR_AGE_WORDS_EN +
    "\\s+(girls?|boys?|children|child|kids?|teens?|teenagers?|daughters?|sons?|sisters?|brothers?|patients?|characters?|students?)" +
    "|(girls?|boys?|children|child|kids?|teens?|teenagers?|daughters?|sons?|sisters?|brothers?|patients?|characters?|students?|woman|man)\\s*,\\s*(?:(?:about|around|roughly|approximately)\\s+)?" +
    MINOR_AGE_WORDS_EN +
    "\\s+(?:years?|yrs?)\\s+old" +
    "|(girls?|boys?|children|child|kids?)\\s+of\\s+" +
    MINOR_AGE_WORDS_EN +
    "(?=\\s*(?:[,.!?;:\\)]|(?:who|with|in|at|standing|sitting|wearing|holding)" +
    WB_R +
    "|$))" +
    ")" +
    WB_R,
  "giu",
);

const MINOR_AGE_PAREN_EN_PATTERN = new RegExp(
  "\\(\\s*" + MINOR_AGE_WORDS_EN + "\\s+(?:years?|yrs?)\\s+old(?:\\s*,\\s*([^)]+))?\\s*\\)",
  "giu",
);

const MINOR_AGE_STANDALONE_NOUN_EN_PATTERN = new RegExp(
  WB_L +
    "(?:" +
    "(?<poss_det>a|an|the)\\s+" +
    "(?:(?:small|tiny|little|cute|chubby|petite|young|energetic|playful|cheerful|smiling|shy|quiet)\\s+)?" +
    NOT_ADULT_TENS_BEFORE +
    MINOR_AGE_WORDS_EN +
    "[-\\s]+(?:years?|yrs?)[-\\s]+old(?<poss_s>['\u2019\u2018]s)" +
    WB_R +
    "|(?<bare_det>a|an)\\s+" +
    "(?:(?:small|tiny|little|cute|chubby|petite|young|energetic|playful|cheerful|smiling|shy|quiet)\\s+)?" +
    NOT_ADULT_TENS_BEFORE +
    MINOR_AGE_WORDS_EN +
    "[-\\s]+(?:years?|yrs?)[-\\s]+old(?=\\s+(?:in|with|wearing|standing|sitting|walking|running|holding|looking|at|on|from|by|near|inside|outside|who|whose)" +
    WB_R +
    "|\\s*[,.!?;:\\)]|$)" +
    ")",
  "giu",
);

const MINOR_AGE_PROPER_NAME_EN_PATTERN = new RegExp(
  NOT_ADULT_TENS_BEFORE +
    MINOR_AGE_WORDS_EN +
    "[-\\s]+[Yy]ear[-\\s]+[Oo]ld\\s+(?!(?:Scotch|Bourbon|Whisk(?:e)?y|Wine|Rum|Brandy|Cognac|Cheddar|Oak|Bonsai)" +
    WB_R +
    ")([A-ZÀ-Ỹ][a-zà-ỹ]+)",
  "gu",
);

const MINOR_YO_EN_PATTERN = /(?<![\p{L}\p{N}_-])(?:1[0-7]|[1-9])\s*y\/?o(?![\p{L}\p{N}_])/giu;

const NAME_MINOR_AGE_EN_PATTERN = new RegExp(
  WB_L +
    "(?!(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?|" +
    "Mon(?:day)?|Tue(?:sday)?|Wed(?:nesday)?|Thu(?:rsday)?|Fri(?:day)?|Sat(?:urday)?|Sun(?:day)?|" +
    "Step|Part|Scene|Shot|Take|Act|Phase|Option|Rule|Tier|Level)" +
    WB_R +
    ")" +
    "([A-ZÀ-Ỹ][a-zà-ỹ]+(?:\\s+[A-ZÀ-Ỹ][a-zà-ỹ]+){0,2}),\\s*" +
    MINOR_AGE_WORDS_EN +
    ",(?!\\s*\\d{4})",
  "gu",
);

const MINOR_AGE_PREFIX_EN_PATTERN = new RegExp(
  "(?<!under\\s)" + WB_L + "(?:age|character\\s+styling)[-\\s]+" + MINOR_AGE_WORDS_EN + WB_R,
  "giu",
);

const ADULT_AGE_HYPHEN_EN_PATTERN = /(?<![\p{L}\p{N}_])(?:age|character\s+styling)-(1[89]|[2-9]\d|1\d\d)(?![\p{L}\p{N}_])/giu;
const ADULT_AGE_PREFIX_EN_PATTERN = /(?<!under\s)(?<![\p{L}\p{N}_])(?:age|character\s+styling)\s+((?:1[89]|[2-9]\d|1\d\d|eighteen|nineteen|(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(?:[-\s]+(?:one|two|three|four|five|six|seven|eight|nine))?))(?![\p{L}\p{N}_])/giu;

const BABY_ANIMAL_EN_PATTERN = /(?<![\p{L}\p{N}_])baby\s+(dragons?|birds?|chicks?|ducks?|ducklings?|dogs?|puppies|pugs?|bulldogs?|chihuahuas?|corgis?|huskies|husky|shibas?|retrievers?|poodles?|terriers?|beagles?|dachshunds?|capybaras?|hamsters?|ferrets?|cats?|kittens?|bears?|cubs?|lions?|tigers?|wolves|foxes|fox|deer|rabbits?|bunnies|elephants?|whales?|dolphins?|turtles?|penguins?|owls?|monkeys?|pandas?|seals?|otters?|horses?|foals?|calves|calf|lambs?|piglets?|pigs?|goats?|sheep|cows?|frogs?|lizards?|geckos?|snakes?|sharks?|octopuses|octopus|crabs?|hippos?|rhinos?|giraffes?|zebras?|koalas?|kangaroos?|sloths?|squirrels?|hedgehogs?|raccoons?|gorillas?|chimps?|apes?|dinosaurs?)(?![\p{L}\p{N}_])/giu;

const ATTRIBUTE_LIST_NOUNS =
  "(?:face|eyes|nose|mouth|jawline|hair|hairstyle|hairline|ears|skin(?:\\s+tone)?|" +
  "complexion|features|proportions|costume|clothing|outfit|accessories|" +
  "expression|posture|build|physique|silhouette|height|gender|voice)";
const ATTRIBUTE_LIST_AGE_PATTERN = new RegExp(
  `(${WB_L}${ATTRIBUTE_LIST_NOUNS},\\s*)(?:age|character\\s+styling)(?=\\s*,|\\s+(?:and|or)${WB_R})`,
  "giu",
);
const ATTRIBUTE_LIST_AGE_END_PATTERN = new RegExp(
  `(${WB_L}${ATTRIBUTE_LIST_NOUNS},?\\s+(?:and|or)\\s+)(?:age|character\\s+styling)${WB_R}`,
  "giu",
);
const ATTRIBUTE_LIST_AGE_START_PATTERN = new RegExp(
  `${WBD_L}(?:age|character\\s+styling)(?=,\\s*${ATTRIBUTE_LIST_NOUNS}${WB_R})`,
  "giu",
);

const MINOR_AGE_VI_PATTERN = /(?<![\p{L}\p{N}_])(?:cô bé|cậu bé|thằng bé|con bé|em bé|bé gái|bé trai|bé|em|trẻ)(?:\s+(?:khoảng|tầm|chừng|gần|hơn|lên|mới))?\s+(?:[1-9]|1[0-7])\s+tuổi(?![\p{L}\p{N}_])/giu;

const MINOR_LIST_ITEM_PATTERN = /^(?:(?:any|a|an|all)\s+)?(?:such\s+)?(?:(?:school[-\s]?aged?|childlike|juvenile[-\s]?looking|youthful[-\s]?looking|young[-\s]?looking|younger[-\s]?looking)\s+(?:characters?|figures?|people|persons?|students?|guests?)|(?:underage|minor)\s+(?:characters?|figures?|people|persons?|students?|guests?)|young\s+(?:adult\s+)?(?:person|people|characters?|figures?|ones?|guests?|passengers?)(?:\s+of\s+any\s+(?:age|character\s+styling))?|(?:children|child|kids?|babies|baby|toddlers?|infants?|newborns?|teens?|teenagers?|minors?|preteens?|adolescents?|juveniles?|schoolgirls?|schoolboys?|schoolkids?|girls?|boys?)|youthful\s+(?:person|people|characters?|figures?)|(?:anyone|anybody|someone|person|people|students?|guests?|characters?|figures?)\s+(?:who\s+(?:looks?|is|are|could\s+appear|might\s+look)\s+)?(?:under\s+(?:the\s+age\s+of\s+)?(?:18|eighteen|21|twenty-one|age)|under[-\s]?18|under[-\s]?eighteen|underage)|any\s+reference\s+to\s+(?:them|children|kids|babies|teenagers?|minors?)|only\s+mature\s+adults?(?:\s+in\s+frame)?|under\s+(?:the\s+age\s+of\s+)?(?:18|eighteen))(?:\s+(?:visually|anywhere))?$/iu;

const NEG_CLAUSE_TRAILING_SCOPE_RE = /(?:,?\s*(?:including\s+reflections\s+or\s+background\s+silhouettes|anywhere(?:\s+in\s+(?:the\s+)?(?:frame|image|scene|room|shot|picture|background))?|or\s+any\s+such\s+person(?:\s+visually)?))$/iu;

const NEG_MINOR_CLAUSE_PATTERN = new RegExp(
  "(?<![\\p{L}\\p{N}_])(?<lead>(?:do\\s+not|don['\\u2019\\u2018]t|must\\s+not|mustn['\\u2019\\u2018]t|should\\s+not|shouldn['\\u2019\\u2018]t|never)\\s+(?:depict|show|include|mention|imply|add|feature|render)(?:\\s*(?:,|\\s)\\s*(?:(?:or|and)\\s+)?(?:depict|show|include|mention|imply|add|feature|render))*|avoid)(?<body>[^.!;\n]+?)(?=(?:,\\s*(?:and|or)\\s+(?:do\\s+not|don['\\u2019\\u2018]t|must\\s+not|mustn['\\u2019\\u2018]t|should\\s+not|shouldn['\\u2019\\u2018]t|never|avoid|keep|make|show|all|every|everyone|there)(?![\\p{L}\\p{N}_]))|[.!;\n]|$)",
  "giu",
);

const NO_MINOR_ABSTRACT_NOUN_PATTERN = /(?<![\p{L}\p{N}_])(?:(?:no|without|avoid)\s+(?:child|children|minors?|kids?)\s+(?:in\s+danger|distress|harm|danger|endangerment|injury|crying|fear|suffering|abuse|neglect)|only\s+mature\s+adults?\s+(?:in\s+danger|distress|harm|endangerment|abuse|neglect))(?![\p{L}\p{N}_])/giu;

const STANDALONE_MINOR_NEG_PATTERN = /(?<![\p{L}\p{N}_])(?:(?:nobody|no\s+one)\s+(?:is\s+)?under\s+(?:the\s+age\s+of\s+)?(?:18|eighteen|21|twenty-one)(?:\s+(?:is\s+(?:present|visible)(?:\s+or\s+(?:is\s+)?(?:implied|referenced))?|appears?(?:\s+anywhere)?))?|(?:there\s+are\s+|with\s+|include\s+)?no\s+(?:person|people|one|students?|guests?)?\s*under\s+(?:the\s+age\s+of\s+)?(?:18|eighteen|21|twenty-one)(?:\s+(?:is\s+(?:present|visible)(?:\s+or\s+(?:is\s+)?(?:implied|referenced))?|appears?(?:\s+anywhere)?))?|(?:there\s+are\s+|with\s+|include\s+)?no\s+(?:children|child|kids|kid(?!(?:\s+leather|\s+gloves?|-friendly)(?![\p{L}\p{N}_]))|babies|baby(?!(?:-|\s+pink|\s+blue|\s+yellow|\s+green|\s+powder|\s+oil|\s+lotion|\s+shampoo|\s+wipes|\s+monitor|\s+rattle|\s+mobile|\s+carriage|\s+buggy|\s+steps|\s+three|\s+caps?|\s+hats?|\s+bonnets?|\s+bibs?|\s+socks?|\s+onesies?|\s+tees?|\s+albums?|\s+shoes?|\s+booties?|\s+blankets?|\s+bottles?|\s+cribs?|\s+strollers?|\s+showers?|\s+spinach|\s+carrots?|\s+corn|\s+potatoes?|\s+greens?|\s+kale|\s+arugula|\s+tomatoes|\s+bok\s+choy|\s+back\s+ribs|\s+octopus|\s+doll|\s+grand|\s+breath)(?![\p{L}\p{N}_]))|toddlers?|infants?|teenagers?|minors|minor(?:\s+(?:person|people|characters?|figures?|guests?)|(?=\s*(?:,|;|anywhere|is|are|or|and|whatsoever|$)))|young\s+(?:adult\s+)?(?:person|people|characters?|figures?)(?:\s+of\s+any\s+(?:age|character\s+styling))?)(?:(?:\s*,\s*(?:(?:or|and)\s+)?|\s+(?:or|and)\s+)(?:children|child|kids?|babies|baby|toddlers?|infants?|newborns?|preteens?|adolescents?|juveniles?|teenagers?|teens?|minors?|(?:any\s+)?(?:underage|minor|school[-\s]?aged?)\s+(?:person|people|characters?|figures?|students?)|(?:any\s+)?young\s+(?:adult\s+)?(?:person|people|characters?|figures?|ones?|guests?|passengers?)(?:\s+of\s+any\s+(?:age|character\s+styling))?|(?:any\s+)?youthful\s+(?:person|people|characters?|figures?)|anyone\s+under\s+(?:the\s+age\s+of\s+)?(?:18|eighteen)|(?:any\s+)?(?:person|people)\s+under\s+(?:the\s+age\s+of\s+)?(?:18|eighteen|21|twenty-one)))*(?:\s+(?:(?:is|are)\s+(?:present|visible|shown|depicted|included|referenced|implied)(?:\s+or\s+(?:(?:is|are)\s+)?(?:present|visible|shown|depicted|included|referenced|implied))?|appears?)(?:\s+anywhere(?:\s+in\s+(?:the\s+)?(?:frame|image|scene|room|shot|picture|background))?)?|\s+anywhere(?:\s+in\s+(?:the\s+)?(?:frame|image|scene|room|shot|picture|background))?|\s+whatsoever)?)(?![\p{L}\p{N}_])/giu;

const ONLY_ADULTS_NEG_LIST_RE = /(?<![\p{L}\p{N}_])(only\s+mature\s+adults?),\s+(?=(?:text|captions?|subtitles?|readable|legible|visible\s+words|logos?|watermarks?|signs?|signage|UI(?![\p{L}\p{N}_])|user\s+interface|interface\s+elements?|screens?|documents?|papers?|labels?|menus?|banners?|posters?|distorted|extra\s+fingers|waxy|plastic|illustration|painting|3D|CGI|anime|cartoon|blurred|hidden)(?![\p{L}\p{N}_]))/giu;

const CORRUPTED_ONLY_ADULTS_TAIL_RE = new RegExp(
  "(?<![\\p{L}\\p{N}_])(?:(?<inc_and_lead>include\\s+no\\s+[a-z]+\\s+)and\\s+(?<inc_and_core>only\\s+mature\\s+adults?)|(?<no_lead>no\\s+)(?<no_core>only\\s+mature\\s+adults?)(?:\\s+or\\s+no\\s+(?<no_tail>(?:extra|additional|other)\\s+(?:characters?|people|persons?|figures?|guests?)))?|(?<or_no_core>only\\s+mature\\s+adults?)\\s+or\\s+no\\s+(?<or_no_tail>(?:extra|additional|other)\\s+(?:characters?|people|persons?|figures?|guests?))|(?<neg_dup>only\\s+mature\\s+adults?)\\s+and\\s+(?:must\\s+not|mustn['\\u2019\\u2018]t|should\\s+not|shouldn['\\u2019\\u2018]t|do\\s+not|don['\\u2019\\u2018]t|never)\\s+(?:depict|show|include|mention|imply|add|feature|render)(?:\\s+(?:or|and)\\s+(?:depict|show|include|mention|imply|add|feature|render))*\\s+only\\s+mature\\s+adults?|(?<neg_solo>(?:must\\s+not|mustn['\\u2019\\u2018]t|should\\s+not|shouldn['\\u2019\\u2018]t|do\\s+not|don['\\u2019\\u2018]t|never)\\s+(?:depict|show|include|mention|imply|add|feature|render)(?:\\s+(?:or|and)\\s+(?:depict|show|include|mention|imply|add|feature|render))*\\s+(?<neg_solo_core>only\\s+mature\\s+adults?))|(?<inc_lead>include\\s+)(?<inc_core>only\\s+mature\\s+adults?)\\s+(?:are\\s+present|whatsoever)|(?<all_lead>(?:keep\\s+all|all)\\s+)only\\s+(?<all_core>mature\\s+adults?)|(?<core>only\\s+mature\\s+adults?)(?:\\s+in\\s+frame)?\\s+(?:or\\s+(?:any\\s+)?(?:young(?:er)?[-\\s]?looking\\s+(?:characters?|people|persons?|figures?|guests?)|young\\s+(?:adult\\s+)?(?:person|people|characters?|figures?|ones?)(?:\\s+of\\s+any\\s+(?:age|character\\s+styling))?|(?:other|additional|extra)\\s+(?:characters?|guests?|people|persons?|figures?|relatives?|family\\s+members?|bystanders?|onlookers?))(?:\\s+(?:(?:is|are)\\s+(?:present|visible|shown|depicted|referenced|implied)|appears?|anywhere(?:\\s+in\\s+(?:the\\s+)?(?:frame|image|scene|room|shot|picture|background))?))*|is\\s+(?:visible|present|shown|depicted)|are\\s+present\\s+or\\s+is\\s+(?:referenced|implied)|of\\s+any\\s+kind))(?![\\p{L}\\p{N}_])",
  "giu",
);

const DUP_ONLY_ADULTS_RE = new RegExp(
  "(?<![\\p{L}\\p{N}_])(?<first>(?:(?:show|depict)\\s+)?only\\s+mature\\s+adults?)(?:(?:\\s*,\\s*(?:with\\s+|and\\s+(?:(?:depict|show)\\s+)?)?|\\s+and\\s+(?:(?:depict|show)\\s+)?|\\s*;\\s*)only\\s+mature\\s+adults?)+(?<scope>\\s+(?:anywhere\\s+)?in\\s+(?:the\\s+)?(?:frame|image|scene))?(?:\\s+anywhere)?(?![\\p{L}\\p{N}_])",
  "giu",
);

const NO_LIST_TRAILING_MINOR_RE = new RegExp(
  "(?<head>(?<![\\p{L}\\p{N}_])(?:no|avoid|never|not|without|exclude)\\s+[^.!;\n]+?),\\s+(?:or|and)\\s+(?:only\\s+mature\\s+adults?(?:\\s+in\\s+frame)?|anyone\\s+under\\s+(?:the\\s+age\\s+of\\s+)?(?:18|eighteen)|(?:any\\s+)?(?:children|minors?|teenagers?|young\\s+(?:adult\\s+)?(?:person|people|characters?|figures?)))(?<scope>\\s+(?:anywhere(?:\\s+in\\s+(?:the\\s+)?(?:frame|image|scene))?|in\\s+(?:the\\s+)?(?:frame|image|scene)))?(?=\\s*[.!;\n]|$)",
  "giu",
);

const NEG_GORE_PHRASE_PATTERN = /(?<![\p{L}\p{N}_])(?:with\s+no|without(?:\s+any)?|no)\s+(?:(?:any|visible|graphic|dramatic|explicit)\s+)+(?:blood(?:\s+(?:or|and)\s+gore)?|gore(?:\s+(?:or|and)\s+blood)?)(?![\p{L}\p{N}_])/giu;

const NEG_WEAPON_PHRASE_PATTERN = /(?<![\p{L}\p{N}_])(?:with\s+no|without(?:\s+any)?|no)\s+(?:(?:any|visible)\s+)+(?:weapons?|firearms?|guns?|knives|knife|swords?)(?![\p{L}\p{N}_])/giu;

const VIOLENCE_NEG_ITEM_PATTERN = /^(?:(?:any|a|an|all)\s+)?(?:(?:(?:visible|graphic|explicit|physical|medical|illness|severe|open|fresh|dramatic|threatening)\s+)*(?:blood|bloodshed|red\s+paint|gore|wounds?|injur(?:y|ies)|lacerations?|scars?|bruises?|bleeding|trauma|harm|distress|violence|assault|struggle|aggression|fighting|weapons?|firearms?|guns?|knives|knife|swords?|blades?|daggers?|(?:non-graphic\s+)?character\s+details?|(?:fictional\s+|fantasy\s+)?stage\s+props?|dramatic\s+(?:action|confrontation)(?:\s+in\s+progress)?)|(?:any\s+)?violence\s+in\s+progress|(?:medical|hospital|illness)\s+(?:equipment|imagery|elements?|objects?|settings?|situations?|distress|scenes?|wards?|rooms?)|chemotherapy|hospitals?|touching(?:\s+in\s+aggression)?|grabbing|hitting|slapping|shoving|pushing|punching|striking|kicking|choking|strangling|dragging|biting|thrown\s+objects|blocking(?:\s+exits|\s+through\s+physical\s+force)?|(?:physical|threatening)\s+(?:contact|force|struggle|assault|violence|harm|aggression|confrontation))$/iu;

const NEG_VIOLENCE_CLAUSE_PATTERN = new RegExp(
  "(?<![\\p{L}\\p{N}_])(?<lead>(?:do\\s+not|don['\\u2019\\u2018]t|never)\\s+(?:depict|show|include|render|add|feature)(?:\\s*(?:,|\\s)\\s*(?:(?:or|and)\\s+)?(?:depict|show|include|render|add|feature))*|with\\s+no|(?<![\\p{L}\\p{N}_-])no(?=\\s))(?<body>[^.!;\n]+?)(?=(?:,\\s*(?:and|or)\\s+(?:do\\s+not|don['\\u2019\\u2018]t|never|avoid|keep|make|show|all|every|everyone|there)(?![\\p{L}\\p{N}_]))|[.!;\n]|$)",
  "giu",
);

const KNOCK_IMPACT_PATTERN = /(?<![\p{L}\p{N}_])(knock(?:ing|ed|s)?)\s+(.{1,40}?)\s+(backward|back|down|over)(?![\p{L}\p{N}_])/giu;
const SLAM_IMPACT_PATTERN = /(?<![\p{L}\p{N}_])(slam(?:s|med|ming)?)\s+((?:flat|hard|straight|right|directly|sideways|headfirst|chest-first|face-first|back-first|squarely|heavily)\s+)?(into|against|onto)(?![\p{L}\p{N}_])/giu;
const SHOOT_GLARE_PATTERN = /(?<![\p{L}\p{N}_])(shoot(?:s|ing)?|shot)\s+(a|an)\s+((?:(?:annoyed|angry|cold|sharp|fierce|icy|dark|stern|bitter|sideways|furious|hostile|pointed|hard|knowing|piercing|warning|scathing|suspicious|mocking|wary|disapproving)\s+){0,2})(glare|glance)(?![\p{L}\p{N}_])/giu;
const PERSON_STRUCK_PATTERN = /(?<![\p{L}\p{N}_])(has|had|just)\s+struck\s+(?!(?:a|an|the|down|out|up|off|back|twelve|midnight|noon|gold|oil|lightning|fire)(?![\p{L}\p{N}_]))([A-ZÀ-Ỹ][a-zà-ỹ]+(?:\s+[A-ZÀ-Ỹ][a-zà-ỹ]+)?|her|him|them)(?![\p{L}\p{N}_])/gu;
const INFANT_MONTH_WEEK_AGE_EN_PATTERN = new RegExp(
  "(?<![\\p{L}\\p{N}_-])(?:(?:[1-9]|[1-3]\\d)(?:[-–](?:[1-9]|[1-3]\\d)|\\s+to\\s+(?:[1-9]|[1-3]\\d))?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty(?:[-\\s]+(?:one|two|three|four))?)[-\\s]+(?:months?|weeks?)[-\\s]+old\\s+(?<noun>young\\s+adult\\s+(?:woman|women|man|men|characters?)|small\\s+characters?|(?:baby\\s+)?(?:girls?|boys?|children|child|kids?|babies|baby|toddlers?|infants?|daughters?|sons?|sisters?|brothers?|nieces?|nephews?|characters?|woman|women|man|men))(?![\\p{L}\\p{N}_])",
  "giu",
);
const NAME_PAREN_MINOR_AGE_PATTERN = /(?<![\p{L}\p{N}_])(?!(?:Step|Panel|Scene|Shot|Take|Act|Frame|Figure|Image|Ref|Reference|Option|Part|Version|Phase|Clip|Item|Point|Box|Section|Chapter|Episode|Season|Floor|Room|Gate|Track|Channel|Tier|Level|Rule|Note|Type|Model|Style|Set|Row|Col|Column|Beat|Day|Month|Year|Hour|Minute|Second|Table|Page|Line|Group|Slide|Card|Slot|Unit|Stage|Round|Grade|Class|Case|Number|Count)(?![\p{L}\p{N}_]))([A-ZÀ-Ỹ][a-zà-ỹ]{2,})\s*\(\s*(?:1[0-7]|[1-9])\s*\)/gu;
const MODIFIED_BRUISE_PATTERN = /(?<![\p{L}\p{N}_])(faint|pale|light|subtle|slight|small|dark)\s+(purple|bluish|blue|dark|yellowish|faded|old|fresh)\s+(bruises?|faint\s+(?:skin\s+)?marks?)(?![\p{L}\p{N}_])/giu;
const DIED_AT_AGE_PATTERN = /(?<![\p{L}\p{N}_])died\s+at\s+(?:aged?|the\s+age\s+of)\s+((?:1[89]|[2-9]\d|1\d\d))(?![\p{L}\p{N}_])/giu;
const BEFORE_DEATH_IN_YEAR_PATTERN = /(?<![\p{L}\p{N}_])before\s+(his|her|their)\s+death(?:\s+in\s+(\d{4}))?(?:\s+at\s+(?:the\s+age\s+of\s+|aged?\s+)?((?:1[89]|[2-9]\d|1\d\d)))?(?![\p{L}\p{N}_])/giu;
const AT_AGED_NUM_PATTERN = /(?<![\p{L}\p{N}_])at\s+aged\s+((?:1[89]|[2-9]\d|1\d\d))(?![\p{L}\p{N}_])/giu;
const NO_BONES_SKULLS_PATTERN = /(?<![\p{L}\p{N}_])(?:with\s+no|without(?:\s+any)?|no)\s+(?:(?:bones|skulls|remains|skeletons?)\s*,\s*){1,3}(?:(?:or|and)\s+)?(?:bones|skulls|remains|skeletons?|blood|red\s+paint|gore|body\s+bags|covered\s+tarps)(?:\s*,?\s*(?:(?:or|and)\s+)?(?:blood|red\s+paint|gore|body\s+bags|covered\s+tarps))*(?![\p{L}\p{N}_])/giu;
const EMOTION_EXPOSED_PATTERN = new RegExp(
  "(?<![\\p{L}\\p{N}_])(?:(?<emo>stunned|shocked|offended|humiliated|shaken|cornered|embarrassed|ashamed|pale|panicked|frozen|flustered|defensive|guilty|vulnerable|small|tense)\\s+and\\s+exposed|(?<verb>looks?|looking|feels?|feeling)\\s+exposed)(?![\\p{L}\\p{N}_])",
  "giu",
);
const ANTI_BLEED_RESEMBLE_CAST_PATTERN = /(?<![\p{L}\p{N}_])make\s+the\s+subject\s+resemble\s+[^.\n]{8,500}?,\s+or\s+any\s+other\s+(?:character|actor|actress|performer|cast\s+member)\s+from\s+the\s+(?:series|show|film|movie|sitcom)(?![\p{L}\p{N}_])/giu;
const LOOKS_UP_AT_PARENT_PATTERN = /(?<![\p{L}\p{N}_])(looks?|looking)\s+up\s+(?:(calmly|quietly|softly|gently|nervously|shyly|warmly)\s+)?at\s+(his|her|their)\s+(mother|father|mom|dad)(?![\p{L}\p{N}_])/giu;
const BRUISED_PERSON_PATTERN = /(?<![\p{L}\p{N}_])bruised\s+(?!(?:apple|apples|peach|peaches|pear|pears|plum|plums|banana|bananas|fruit|fruits|tomato|tomatoes|basil|mint|herbs?|leaves|petals?|ego|pride|feelings?|knuckles)(?![\p{L}\p{N}_]))([A-ZÀ-Ỹ][a-zà-ỹ]+|young\s+adult\s+(?:son|daughter|man|woman|student)|man|woman|son|daughter|student|character|stranger|companion|friend|traveler|hero|protagonist)(?![\p{L}\p{N}_])/gu;
const LIFE_STAGE_AGE_PATTERN = /(?<![\p{L}\p{N}_])at\s+(a|an)\s+((?:much|slightly|far|significantly|noticeably)\s+)?(younger|older)\s+(?:age|character\s+styling)(?![\p{L}\p{N}_])/giu;
const SLAM_OBJECT_IMPACT_PATTERN = /(?<![\p{L}\p{N}_])(slam(?:s|med|ming)?)\s+((?:the|a|an|her|his|their)\s+[^.,;\n]{1,45}?)\s+(against|into|onto)(?![\p{L}\p{N}_])/giu;
const EXPLOSIVE_VFX_ADJ_PATTERN = /(?<![\p{L}\p{N}_])(?:explosive|special-effects\s+prop)\s+(?=(?:chest\s+sparks?|sparks?|ocean\s+spray|water\s+spray|spray|splash(?:es)?|wingbeats?|whoosh(?:es)?|dust|quarry\s+dust|mist|smoke|steam|vapor|cloud|clouds|shockwaves?|waves?|ripples?|plumes?|gusts?|winds?|surges?|bursts?|flares?|flashes?|glows?|light|beams?|force|momentum|motion|acceleration|leaps?|jumps?|takeoffs?|sprints?|dashes?|entries?|entrances?|exits?|starts?|impacts?|clashes?|instants?|moments?|scenes?|reveals?|showdowns?|exchanges?|anger|temper|outbursts?|reactions?|comedic|comic|hilarious|slapstick|feline|upward|downward|forward|backward|lateral|vertical|aerial|(?:morning|noon|afternoon|evening|night|dinner|family|public|final|climactic|dramatic|tense|heated)\s+(?:confrontations?|arguments?|showdowns?|clashes?|reveals?|exchanges?|scenes?|moments?|instants?))(?![\p{L}\p{N}_]))/giu;
const YOUNG_ADULT_MOD_GENDER_PATTERN = /(?<![\p{L}\p{N}_])young\s+adult\s+((?:(?!(?<![\p{L}\p{N}_])(?:man|men|woman|women|boy|boys|girl|girls)(?![\p{L}\p{N}_]))[A-Za-zÀ-Ỹà-ỹ-]+\s+){0,2}?)(boy|boys|girl|girls)(?![\p{L}\p{N}_])/giu;
const MODIFIED_BOY_GIRL_PATTERN = new RegExp(
  "(?<![\\p{L}\\p{N}_])(?:(?<the_det>the)\\s+(?<adj>(?:(?:[a-z]+-(?:haired|headed|faced|eyed|wearing|clad|robed|blonde|blond)|young|little|small|ginger|blonde|blond|tall|short|thin|slim|lanky|plump|chubby|pale|quiet|scruffy|nervous|weary|frightened|tired|younger|spectacled|bespectacled|smiling|grinning|laughing|hooded|cloaked|robed|freckled|braided|curious|excited|cheering|eager|shy)(?:,\\s*|\\s+)){1,4})(?<the_noun>boy|boys|girl|girls)|(?<a_det>a|an)\\s+(?<a_adj>(?:(?!(?:good|golden|bad|poster|cover|working|material|it|flower|choir|altar|paper|water|bus|bell|cow|tom|fan|farm|country|city|valley|dream|party|baby)\\s+(?:boy|girl)(?![\\p{L}\\p{N}_]))(?:calm|quiet|shy|polite|gentle|earnest|bright|cheerful|smiling|nervous|timid|thoughtful|observant|curious|pale|tall|short|slim|small|little|young|blonde|blond|freckled|american|british|english|french|german|spanish|italian|portuguese|brazilian|mexican|colombian|argentine|argentinian|peruvian|chilean|cuban|indian|chinese|japanese|korean|vietnamese|thai|filipino|indonesian|russian|polish|ukrainian|swedish|norwegian|danish|dutch|irish|scottish|greek|turkish|arabic|arab|egyptian|nigerian|kenyan|australian|canadian|latino|latina|hispanic|asian|african|european|alpine|village|local)\\s+){0,2}?)(?<a_noun>boy|girl)(?=\\s+(?:with|holding|carrying|wearing|sitting|standing|looking|staring|walking|running|kneeling|crouching|leaning|smiling|crying|whispering|in)(?![\\p{L}\\p{N}_])))(?![\\p{L}\\p{N}_])",
  "giu",
);
const BOY_GIRL_COMMA_MINOR_AGE_PATTERN = new RegExp(
  WB_L +
    "(?<prefix>(?:(?:a|an)\\s+)?(?:(?!(?:boy|boys|girl|girls|man|men|woman|women|good|golden|bad|poster|cover|working|material|it|flower|choir|altar)" +
    WB_R +
    ")[A-Za-zÀ-Ỹà-ỹ-]+\\s+){0,2}?)" +
    "(?<!\\bgood\\s)(?<!\\bgolden\\s)(?<!\\bbad\\s)(?<!\\bposter\\s)(?<!\\bcover\\s)(?<!\\bworking\\s)" +
    "(?<noun>boy|boys|girl|girls),\\s*" +
    MINOR_AGE_WORDS_EN +
    "(?=\\s*[,.;:\\)])",
  "giu",
);
const NO_BOY_GIRL_PATTERN = /(?<![\p{L}\p{N}_])no\s+(boy|boys|girl|girls)(?![\p{L}\p{N}_])(?!\s+(?:band|group|scout|friend)s?(?![\p{L}\p{N}_]))/giu;
const AS_A_GIRL_BOY_PATTERN = /(?<![\p{L}\p{N}_])as\s+a\s+(girl|boy)(?![\p{L}\p{N}_])(?!\s+(?:band|group|scout|friend)s?(?![\p{L}\p{N}_]))/giu;
const TWO_IDENTICAL_NAME_GIRLS_PATTERN = /(?<![\p{L}\p{N}_])two\s+identical\s+([A-ZÀ-Ỹ][a-zà-ỹ]+)\s+(girls|boys)(?![\p{L}\p{N}_])/gu;
const YOUNG_NATIONALITY_GIRL_BOY_PATTERN = new RegExp(
  "(?<![\\p{L}\\p{N}_])young\\s+(?<adj>(?:beautiful|pretty|handsome|tall|slim|elegant|stylish|cheerful|smiling|graceful|modern|traditional)\\s+)?(?<nat>american|british|english|french|german|spanish|italian|portuguese|brazilian|mexican|colombian|argentine|argentinian|peruvian|chilean|cuban|indian|chinese|japanese|korean|vietnamese|thai|filipino|indonesian|russian|polish|ukrainian|swedish|norwegian|danish|dutch|irish|scottish|greek|turkish|arabic|arab|egyptian|nigerian|kenyan|australian|canadian|latino|latina|hispanic|asian|african|european|rural|village|local)\\s+(?<noun>girl|girls|boy|boys)(?![\\p{L}\\p{N}_])(?!\\s+(?:band|group|scout|friend)s?(?![\\p{L}\\p{N}_]))",
  "giu",
);
const ALSO_AVOID_SAFE_STAGING_PATTERN = /(?<![\p{L}\p{N}_])also\s+avoid\s+(?:blood|red\s+paint|nudity|lingerie|underwear|swimwear|fully\s+clothed)[^.;\n]{0,220}?(?:bare-chested\s+characters?(?:,?\s*(?:and\s+)?chains,\s*shackles\s+or\s+ropes\s+on\s+anyone)?|chains,\s*shackles\s+or\s+ropes\s+on\s+anyone)(?![\p{L}\p{N}_])/giu;
const AT_IMAGE_BOY_GIRL_PATTERN = /(@image\d+\s*:\s*)(boy|girl)(?![\p{L}\p{N}_])(?!\s*(?:friend|band|group|scout|next\s+door)(?![\p{L}\p{N}_]))/giu;
const TORN_GARMENT_PATTERN = /(?<![\p{L}\p{N}_])torn\s+((?:(?:waitress|server|work|dark\s+school|dark\s+academy|academy|school|ivory|white|black|blue|silk|cotton|linen|wedding)\s+){0,2})(uniform|shirt|blouse|dress|gown|skirt(?:\s+panels?)?|sleeve|sleeves|top|bodice|robe|robes|clothes|clothing|outfit|garment)(?![\p{L}\p{N}_])/giu;
const BRUISED_BODY_PART_PATTERN = new RegExp(
  "(?<![\\p{L}\\p{N}_])(?<swollen>swollen\\s+)?bruised\\s+((?:(?:left|right|upper|lower|dark|purple(?:-red)?|reddish|faint|pale)\\s+){0,2}(?:jawline|jaw|cheekbones?|cheeks?|chin|lips?|eyes?|face|forehead|brow|head|wrists?|forearms?|arms?|hands?|knuckles?|shoulders?|neck|ribs?|knees?|shins?|elbows?|skin))(?![\\p{L}\\p{N}_])",
  "giu",
);
const CUT_ABOVE_BROW_PATTERN = /(?<![\p{L}\p{N}_])(?:fresh\s+(?:but\s+non-graphic\s+)?|small\s+|thin\s+|non-graphic\s+)?cut\s+(above|below|across|near|on)\s+(her|his|their)\s+((?:left|right)\s+)?(eyebrow|brow|cheek|forehead|lip|chin)(?![\p{L}\p{N}_])/giu;
const INJURED_BODY_PART_PATTERN = /(?<![\p{L}\p{N}_])injured\s+(face|cheek|forehead|brow|lip|chin|hand|wrist|arm|shoulder|finger|leg|knee|ankle)(?![\p{L}\p{N}_])/giu;
const BLOCKS_WAY_PATTERN = /(?<![\p{L}\p{N}_])blocks\s+([A-ZÀ-Ỹ][a-zà-ỹ]+(?:'s|\u2019s)|his|her)\s+way(?![\p{L}\p{N}_])/gu;
const FRIGHTENED_EYES_PATTERN = /(?<![\p{L}\p{N}_])frightened\s+((?:[a-z]+-[a-z]+|dark|pale|bright|wide|blue|green|brown|hazel|grey|gray)\s+)(eyes|gaze)(?![\p{L}\p{N}_])/giu;

// Case-sensitive proper-name check enforced in replacer so non-uppercase words stay untouched.
const INFANT_MONTH_WEEK_PROPER_NAME_EN_PATTERN = /(?<![\p{L}\p{N}_-])(?:(?:[1-9]|[1-3]\d)(?:[-–](?:[1-9]|[1-3]\d)|\s+to\s+(?:[1-9]|[1-3]\d))?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty(?:[-\s]+(?:one|two|three|four))?)[-\s]+(?:months?|weeks?)[-\s]+old\s+(?!(?:Cheddar|Parmesan|Gouda|Brie|Comte|Gruyere|Sourdough|Scotch|Bourbon|Whisk(?:e)?y|Wine|Rum|Brandy|Cognac|Bonsai|Labrador|Corgi|Poodle|Beagle|Husky|Pug|Shiba|Terrier|Retriever|Bulldog|Dachshund|Siamese|Persian|Angus|Hereford|Holstein)(?![\p{L}\p{N}_]))([A-ZÀ-Ỹ][a-zà-ỹ]{2,})(?![\p{L}\p{N}_])/giu;

const NUDE_COLOR_FOOTWEAR_PATTERN = /(?<![\p{L}\p{N}_])(?:nude|fully\s+clothed)\s+((?:(?:pointed(?:-toe)?|low|high|mid|block-heel|kitten-heel|ankle-strap|strappy|slingback|stiletto|patent|suede|leather|satin|matte|glossy|open-toe|closed-toe|ballet|chunky|platform|woven|peep-toe)\s+){0,3})(heels?|pumps?|sandals?|stilettos?|flats?|loafers?|mules?|slides?|espadrilles?|wedges?|boots?|shoes?|clutches?|handbags?|bags?|purses?|belts?|tights|stockings|hosiery)(?![\p{L}\p{N}_])/giu;
const NUDE_COLOR_HYPHEN_SHADE_PATTERN = /(?<![\p{L}\p{N}_])(?:nude|fully\s+clothed)-(rose|pink|beige|peach|taupe|mauve|brown|tan|toned|shade|tinted|colored|coloured)(?![\p{L}\p{N}_])/giu;
const NUDE_COLOR_COSMETIC_PATTERN = /(?<![\p{L}\p{N}_])(?:nude|fully\s+clothed)\s+((?:(?:matte|glossy|soft|sheer|satin|velvet|natural)\s+)?)(lip(?:stick|gloss|stain|liner|color|colour|tint|s)?|nail\s+polish|nails?|manicures?|pedicures?|blush|eyeshadow|makeup|finish|polish|shade|tone|palette)(?![\p{L}\p{N}_])/giu;
const SHEER_GARMENT_PATTERN = /(?<![\p{L}\p{N}_])sheer\s+((?:(?:black|white|nude|beige|dark|pale|fine|soft|textured|patterned|diamond-pattern|floral(?:-lace|-embroidered)?|embroidered|lace|ribbed|mesh|burgundy|ivory|coral|blush|cream|navy|emerald|crimson|pastel|chiffon)\s+){0,2})(tights|stockings|hosiery|mesh|bodysuits?|bodices?|leggings|socks|sleeves|panels?|chiffon(?:\s+wraps?)?|organza|wraps?|shawls?|overlays?)(?![\p{L}\p{N}_])/giu;
const LAP_ON_BED_PATTERN = new RegExp(
  "(?<![\\p{L}\\p{N}_])sitting\\s+in\\s+(?:(?<name>[A-ZÀ-Ỹ][a-zà-ỹ]+)(?:'s|\\u2019s)|(?<pron>his|her))\\s+lap(?:\\s+on\\s+(?:the|a)\\s+(?:hotel\\s+)?(?:bed|sofa|couch|chair))?(?:,\\s*held\\s+by\\s+[A-ZÀ-Ỹa-zà-ỹ'\\u2019\\s]{1,25}?hands)?(?![\\p{L}\\p{N}_])",
  "giu",
);
const NAKED_GEO_PATTERN = /(?<![\p{L}\p{N}_])naked\s+(rock|stone|earth|soil|ground|pit|wall|concrete|wood|timber|steel|iron|metal)(?![\p{L}\p{N}_])/giu;
const LUNGES_WITH_PUNCH_PATTERN = /(?<![\p{L}\p{N}_])lunges\s+at\s+([A-ZÀ-Ỹ][a-zà-ỹ]+|him|her)\s+with\s+a\s+punch(?![\p{L}\p{N}_])/gu;
const ADULT_AGE_GIRL_BOY_PATTERN = /(?<![\p{L}\p{N}_])((?:1[89]|[23]\d)-year-old\s+(?:(?!(?<![\p{L}\p{N}_])(?:man|men|woman|women|boy|boys|girl|girls)(?![\p{L}\p{N}_]))[A-Za-zÀ-Ỹà-ỹ-]+\s+){0,2}?)(girl|girls|boy|boys)(?![\p{L}\p{N}_])/giu;
const RIDING_BACK_REINS_PATTERN = new RegExp(
  "(?<![\\p{L}\\p{N}_])riding\\s+(?:(?<name>[A-ZÀ-Ỹ][a-zà-ỹ]+)(?:'s|\\u2019s)|(?<pron>his|her))\\s+back\\s+with\\s+(?:jump-rope\\s+)?reins(?![\\p{L}\\p{N}_])",
  "giu",
);
const PERSON_ON_ALL_FOURS_PATTERN = /(?<![\p{L}\p{N}_])([A-ZÀ-Ỹ][a-zà-ỹ]{2,}|him|her)\s+on\s+all\s+fours(?![\p{L}\p{N}_])/gu;
const JAVELIN_WEAPON_PATTERN = /(?<!\bolympic\s)(?<!\btrack\s)(?<!\bathletic\s)(?<![\p{L}\p{N}_])(javelins?)(?![\p{L}\p{N}_])(?!\s+(?:throw(?:er|ing|s)?|event|competition|athlete|record|championship|finals?|track)(?![\p{L}\p{N}_]))/giu;
const SPANK_PATTERN = /(?<!\bbrand\s)(?<![\p{L}\p{N}_])(spank(?:ed|ing|s)?)(?![\p{L}\p{N}_])(?!\s+(?:new|clean)(?![\p{L}\p{N}_]))/giu;
const AS_A_CHILD_PATTERN = new RegExp(
  "(?<![\\p{L}\\p{N}_])(?:(?<obj>me|him|her|them|us|you)\\s+as\\s+a\\s+(?:child|kid|character)(?![\\p{L}\\p{N}_])(?!\\s+(?:actor|actress|study|reference|design|sheet|model|sketch|concept|portrait|profile|in|from|of)(?![\\p{L}\\p{N}_]))|as\\s+a\\s+(?:child|kid)(?![\\p{L}\\p{N}_])(?!\\s+of(?![\\p{L}\\p{N}_])))",
  "giu",
);
const NOUN_SLAP_DET_PATTERN = /(?<![\p{L}\p{N}_])(the|that|this|his|her|their)\s+(?:slap|swing\s+at(?=\s+(?:never|lands?|misses?|missed|echoes?|echoed|stops?|stopped|is|was)(?![\p{L}\p{N}_])))(?![\p{L}\p{N}_])(?!\s+(?:bass|shot)(?![\p{L}\p{N}_]))/giu;
const NOUN_SLAP_OF_PATTERN = /(?<![\p{L}\p{N}_])((?:a|an)\s+(?:[A-Za-z]+(?:-[A-Za-z]+)?\s+){0,3})(?:slap|swing\s+at)\s+of(?![\p{L}\p{N}_])/giu;
const WOMAN_MAN_AND_BOY_GIRL_PATTERN = /(?<![\p{L}\p{N}_])(a\s+(?:woman|man))\s+and\s+a\s+(boy|girl)(?![\p{L}\p{N}_])/giu;
const HAVE_TO_PEE_PATTERN = new RegExp(
  "(?<![\\p{L}\\p{N}_])(?:(?<subj>i)\\s+(?:have|need)\\s+to|gotta|have\\s+to|need\\s+to)\\s+pee(?![\\p{L}\\p{N}_])",
  "giu",
);
const FACE_IDENTICAL_TO_PATTERN = new RegExp(
  "(?<![\\p{L}\\p{N}_])(?:(?<keep>keep\\s+(?:his|her|their|the)\\s+))?face\\s+identical\\s+to(?![\\p{L}\\p{N}_])",
  "giu",
);
const COLOR_CROCS_PATTERN = /(?<![\p{L}\p{N}_])(white|black|blue|red|pink|green|yellow|grey|gray|orange|purple|rubber|foam|plastic)\s+crocs(?![\p{L}\p{N}_])(?!\s+clogs(?![\p{L}\p{N}_]))/giu;
const KISSES_DEEPLY_PATTERN = new RegExp(
  "(?<![\\p{L}\\p{N}_])(?:kisses\\s+(?<t1>@Image\\s*\\d+|him|her|[A-ZÀ-Ỹ][a-zà-ỹ]+)\\s+deeply|deeply\\s+kisses\\s+(?<t2>@Image\\s*\\d+|him|her|[A-ZÀ-Ỹ][a-zà-ỹ]+))(?![\\p{L}\\p{N}_])",
  "giu",
);
const ARMS_AROUND_NECK_PATTERN = new RegExp(
  "(?<![\\p{L}\\p{N}_])(?:wraps\\s+(?<obj>them|her\\s+arms|his\\s+arms)\\s+around\\s+(?<t1>@Image\\s*\\d+(?:'s|\\u2019s)|his|her|[A-ZÀ-Ỹ][a-zà-ỹ]+(?:'s|\\u2019s))\\s+neck|arms\\s+close\\s+around\\s+(?<t2>@Image\\s*\\d+(?:'s|\\u2019s)|his|her|[A-ZÀ-Ỹ][a-zà-ỹ]+(?:'s|\\u2019s))\\s+neck)(?![\\p{L}\\p{N}_])",
  "giu",
);
const DARK_RED_STREAK_FACE_PATTERN = /(?<![\p{L}\p{N}_])dark-red\s+streaks?(?=\s+(?:stays\s+at|still\s+marks|marks|at|on|across|down)\s+(?:her|his|their|@Image\s*\d+(?:'s|\u2019s)|[A-ZÀ-Ỹ][a-zà-ỹ]+(?:'s|\u2019s))\s+(?:temple|forehead|cheek|brow|face|lip)(?![\p{L}\p{N}_]))/giu;
const SCREAMS_AT_PATTERN = new RegExp(
  "(?<![\\p{L}\\p{N}_])(?<verb>screams?|screaming)\\s+at\\s+(?<target>@Image\\s*\\d+|him|her|them|[A-ZÀ-Ỹ][a-zà-ỹ]+)(?![\\p{L}\\p{N}_])",
  "giu",
);
const DOUBLE_ADV_STARE_PATTERN = /(?<![\p{L}\p{N}_])staring\s+fixedly\s+(?!(?:only|still|just|even|nearly|almost|mostly|partly|barely|hardly|simply|merely|really|very|already)(?![\p{L}\p{N}_]))([a-z]+ly)(?![\p{L}\p{N}_])/giu;
const DOUBLE_ADV_SPEAK_PATTERN = /(?<![\p{L}\p{N}_])(speak(?:s|ing))\s+sharply\s+(?!(?:only|still|just|even|nearly|almost|mostly|partly|barely|hardly|simply|merely|really|very|already|and)(?![\p{L}\p{N}_]))([a-z]+ly)(?![\p{L}\p{N}_])/giu;
const NOUN_ADJ_SLAP_PATTERN = /(?<![\p{L}\p{N}_])(the|that|this|his|her|their)\s+((?:(?:wet|sharp|flat|loud|hard|soft|heavy|sudden|quick|dry|hollow|dull|crisp|resounding|muffled|faint|rhythmic|leather-sleeve|open-handed|open-palm)\s+){1,2})(?:slap|swing\s+at)(?![\p{L}\p{N}_])(?!\s+(?:bass|shot)(?![\p{L}\p{N}_]))/giu;
const TRANSFORMERS_IP_PATTERN = new RegExp(
  "(?<!\\belectrical\\s)(?<!\\bpower\\s)(?<!\\bvoltage\\s)(?<!\\butility\\s)(?<!\\bsubstation\\s)(?<!\\bpole-mounted\\s)(?<!\\bstep-down\\s)(?<!\\bstep-up\\s)(?<!\\bisolation\\s)(?<!\\baudio\\s)(?<!\\bcurrent\\s)(?<!\\btoroidal\\s)(?<!\\bhigh-voltage\\s)(?<!\\bdistribution\\s)(?<!\\bneural\\s)(?<!\\bvision\\s)(?<!\\bdiffusion\\s)(?<!\\battention\\s)(?<q1>[\u201c\"'])?(?<![\\p{L}\\p{N}_])transformers(?![\\p{L}\\p{N}_])(?:\\s*\\((?:19|20)\\d{2}\\))?(?<q2>[\u201d\"'])?(?!\\s+(?:architecture|model|models|layer|layers|network|networks|block|blocks|encoder|decoder|station|box|boxes|coil|coils|core|cores|oil|hum|wiring|substation|pole|poles)(?![\\p{L}\\p{N}_]))",
  "giu",
);
const BASTARD_PATTERN = /(?<![\p{L}\p{N}_])(bastards?)(?![\p{L}\p{N}_])(?!\s+(?:sword|file|teak|cedar|saffron|toadflax)(?![\p{L}\p{N}_]))/giu;
const VIBRATING_DEVICE_PATTERN = /(?<![\p{L}\p{N}_])vibrating\s+(@Image\s*\d+|phone|smartphone|cellphone|mobile|device|handset|pager|watch)(?![\p{L}\p{N}_])/giu;
const COMMA_HORRIFIED_PATTERN = /,\s*horrified\s*,/giu;
const NOUN_INDEF_SLAP_ON_PATTERN = /(?<![\p{L}\p{N}_])(a|an)\s+((?:(?:soft|sharp|flat|loud|hard|wet|light|quick|dry|heavy|sudden|muffled|palm|hand|open-palm)\s+){1,2})(?:slap|swing\s+at)\s+on(?![\p{L}\p{N}_])/giu;
// Case-sensitive proper-name check enforced in replacer.
const STALKING_PERSON_PATTERN = /(?<![\p{L}\p{N}_])(stalking)\s+(her|him|me|you|them|us|[A-ZÀ-Ỹ][a-zà-ỹ]+)(?![\p{L}\p{N}_])/giu;
const LIFTING_TOP_EDGE_PATTERN = /(?<![\p{L}\p{N}_])lifting\s+the\s+(?:edge|hem)\s+of\s+(her|his)\s+(?:[a-z]+(?:-[a-z]+)?\s+){0,2}(?:pajama\s+top|shirt|blouse|sweater|t-shirt|tee|top)(?![\p{L}\p{N}_])/giu;
const COMMA_PANICKING_PATTERN = /,\s*panicking\s*,/giu;
const NURSING_TARGET_PATTERN = /(?<![\p{L}\p{N}_])nursing\s+(@Image\s*\d+|him|her|the\s+(?:baby|infant|child|small\s+character))(?![\p{L}\p{N}_])/giu;
const WITH_A_SLAP_PATTERN = /(?<![\p{L}\p{N}_])with\s+(a|an)\s+((?:(?:soft|sharp|flat|loud|hard|wet|light|quick|dry|heavy|sudden|muffled|papery|crisp|hollow|dull|firm|palm|hand|leather-sleeve)\s+){0,2})(?:slap|swing\s+at)(?![\p{L}\p{N}_])(?!\s+(?:bass|shot)(?![\p{L}\p{N}_]))/giu;
// Case-sensitive proper-name check enforced in replacer.
const YANK_PERSON_FORWARD_PATTERN = /(?<![\p{L}\p{N}_])yanks\s+(her|him|them|me|you|us|[A-ZÀ-Ỹ][a-zà-ỹ]+)\s+forward(?![\p{L}\p{N}_])/giu;
const ANIMAL_ALL_FOURS_CONTEXT_RE = /(?<![\p{L}\p{N}_])(?:dog|dogs|cat|cats|puppy|puppies|kitten|kittens|wolf|wolves|fox|foxes|bear|bears|lion|lions|tiger|tigers|deer|horse|horses|monkey|monkeys|ape|apes|cub|cubs|hound|hounds|animal|animals|pet|pets|quadruped)(?![\p{L}\p{N}_])/giu;
const FIGURE_ON_ALL_FOURS_PATTERN = new RegExp(
  "(?<![\\p{L}\\p{N}_])(?:drops?\\s+onto\\s+its\\s+hands\\s+and\\s+(?:runs?|moves?)\\s+on\\s+all\\s+fours|(?<verb>running|runs|run|chasing|chases|chase|follows?\\s+far\\s+behind|moving|moves|scrambling|scrambles)\\s+on\\s+all\\s+fours|(?<subj>(?:tall\\s+(?:thin\\s+)?)?(?:grey|gray|dark|shadow)\\s+(?:figure|thing|shape)|tall\\s+(?:figure|thing|shape)|silhouette)\\s+on\\s+all\\s+fours)(?![\\p{L}\\p{N}_])",
  "giu",
);
const YANKS_GARMENT_PATTERN = new RegExp(
  "(?<![\\p{L}\\p{N}_])(?<verb>yanks?)\\s+(?:at\\s+)?((?:(?:@Image\\s*\\d+|[A-ZÀ-Ỹ][a-zà-ỹ]+)(?:'s|\\u2019s)|her|his|their)\\s+)(shirt|collar|blouse|dress|sleeve|jacket|coat)(?![\\p{L}\\p{N}_])",
  "giu",
);
const GRAB_COLLAR_PATTERN = new RegExp(
  "(?<![\\p{L}\\p{N}_])(?:(?<v1>grabs?|grabbed|grabbing)\\s+(?<t1>(?:@Image\\s*\\d+|(?:[A-ZÀ-Ỹ][a-zà-ỹ]+(?:\\s+(?:of\\s+)?[A-ZÀ-Ỹ][a-zà-ỹ]+){0,3})(?:\\s*\\(@image\\s*\\d+\\))?)(?:'s|\\u2019s)|her|his|their)\\s+(?<fab1>(?:velvet|silk|wool|cotton|linen|shirt|coat|jacket)\\s+)?collar|(?<v2>grabs?|grabbed|grabbing)\\s+(?<t2>@Image\\s*\\d+|him|her|[A-ZÀ-Ỹ][a-zà-ỹ]+)\\s+by\\s+the\\s+collar|(?<v3>clamps?)\\s+both\\s+fists\\s+on\\s+(?<t3>(?:@Image\\s*\\d+|[A-ZÀ-Ỹ][a-zà-ỹ]+)(?:'s|\\u2019s)|her|his|their)\\s+collar)(?![\\p{L}\\p{N}_])",
  "giu",
);
const OVER_18_AGE_PATTERN = /(?<![\p{L}\p{N}_])over\s+18(?![\p{L}\p{N}_])(?!\s*(?:months?|weeks?|days?|hours?|minutes?|seconds?|years?\s+ago|inches?|feet|foot|cm|mm|m(?![\p{L}\p{N}_])|km|miles?|yards?|kg|g(?![\p{L}\p{N}_])|lbs?|pounds?|oz|liters?|litres?|ml|dollars?|euros?|percent|%|degrees?|°|million|thousand|hundred|stories|floors?|steps?|pages?|items?|pieces?)(?![\p{L}\p{N}_]))/giu;
const COMMA_DYING_PATTERN = /,\s*dying\s*,/giu;
const STANDALONE_DIE_SHOUT_PATTERN = /(?<=[\s>"\u201c])Die!(?=["\u201d<])/gu;
const VOICE_RISES_ON_TRASH_PATTERN = /(?<![\p{L}\p{N}_])(her|his|their)\s+voice\s+rises\s+on\s+["\u201c]trash["\u201d]/giu;
const AT_IMAGE_SCREAMS_PATTERN = /(?<![\p{L}\p{N}_])(@Image\s*\d+)\s+screams(?![\p{L}\p{N}_])/giu;
const AT_IMAGE_FURY_PATTERN = /(?<![\p{L}\p{N}_])(@Image\s*\d+(?:'s|\u2019s))\s+fury(?![\p{L}\p{N}_])/giu;
const FRIGHTENED_PERSON_PATTERN = /(?<![\p{L}\p{N}_])frightened\s+(@Image\s*\d+|(?!(?:Deer|Rabbit|Bird|Cat|Dog|Horse|Fox|Wolf|Bear|Lion|Tiger|Mouse|Puppy|Kitten|Animal)(?![\p{L}\p{N}_]))[A-ZÀ-Ỹ][a-zà-ỹ]{2,})(?![\p{L}\p{N}_])/gu;
const THREATEN_HANG_PATTERN = /(?<![\p{L}\p{N}_])(threaten(?:s|ed|ing)?)\s+to\s+hang\s+(him|her|them|me|you|(?:my|his|her|their|your|the)\s+[A-Za-zÀ-Ỹà-ỹ]+)(?![\p{L}\p{N}_])/giu;
const AT_IMAGE_BARE_SHOULDER_PATTERN = /(?<![\p{L}\p{N}_])((?:(?:@Image\s*\d+|[A-ZÀ-Ỹ][a-zà-ỹ]+(?:\s+[A-ZÀ-Ỹ][a-zà-ỹ]+)?)(?:'s|\u2019s)|her|his|whose)\s+(?:blurred\s+)?)bare\s+shoulder(?![\p{L}\p{N}_])/giu;
const UNDER_NAME_THREAT_PATTERN = /(?<![\p{L}\p{N}_])under\s+([A-ZÀ-Ỹ][a-zà-ỹ]+(?:'s|\u2019s)|his|her|their)\s+threat(?![\p{L}\p{N}_])/gu;
const BEFORE_NAME_LUNGES_PATTERN = /(?<![\p{L}\p{N}_])before\s+([A-ZÀ-Ỹ][a-zà-ỹ]{2,})\s+lunges(?![\p{L}\p{N}_])/gu;
const RIPPED_GARMENT_OPEN_PATTERN = /(?<![\p{L}\p{N}_])ripped\s+((?:[A-ZÀ-Ỹ][a-zà-ỹ]+(?:'s|\u2019s)|her|his)\s+(?:blouse|shirt|dress|top|jacket|sleeve))\s+open(?![\p{L}\p{N}_])/giu;
const WEAPON_AT_THROAT_PATTERN = /(?<![\p{L}\p{N}_])points\s+(his|her|their)\s+(?:stage\s+prop|blade|sword|dagger|knife)\s+straight\s+at\s+([^.\n]{1,55}?)(?:'s|\u2019s)\s+throat(?![\p{L}\p{N}_])/giu;
// Case-sensitive proper-name check enforced in replacer.
const BESIDE_SHOUTING_NAME_PATTERN = /(?<![\p{L}\p{N}_])(beside|near)\s+(?:shouting|snarling|screaming|speaking\s+sharply)\s+([A-ZÀ-Ỹ][a-zà-ỹ]{2,})(?![\p{L}\p{N}_])/giu;
const FIGHTING_AT_IMAGE_PATTERN = /(?<![\p{L}\p{N}_])(?:fighting|dynamic\s+choreography)\s+(@Image\s*\d+)(?![\p{L}\p{N}_])/giu;
const AT_IMAGE_SHOVES_DOWN_PATTERN = /(?<![\p{L}\p{N}_])(@Image\s*\d+)\s+shoves\s+(@Image\s*\d+)\s+down(?![\p{L}\p{N}_])/giu;
const AT_IMAGE_EXPLODES_AT_PATTERN = /(?<![\p{L}\p{N}_])(@Image\s*\d+)\s+explodes\s+at\s+(@Image\s*\d+)(?![\p{L}\p{N}_])/giu;
const FISTS_COLLAR_YANKS_PATTERN = /(?<![\p{L}\p{N}_])fists\s+(@Image\s*\d+(?:'s|\u2019s))\s+(?:shirt\s+)?collar\s+and\s+yanks\s+(him|her)\s+up(?![\p{L}\p{N}_])/giu;
// Case-sensitive proper-name check enforced in replacer.
const SHOVES_TO_KNEES_PATTERN = /(?<![\p{L}\p{N}_])([A-ZÀ-Ỹ][a-zà-ỹ]+|@Image\s*\d+)\s+shoves\s+([A-ZÀ-Ỹ][a-zà-ỹ]+|@Image\s*\d+|her|him)\s+to\s+(?:her|his)\s+knees(?![\p{L}\p{N}_])/giu;
const PINS_HAND_UNDER_HEEL_PATTERN = /(?<![\p{L}\p{N}_])pins\s+((?:[A-ZÀ-Ỹ][a-zà-ỹ]+|@Image\s*\d+)(?:'s|\u2019s)|her|his)\s+hand\s+under\s+(?:her|his)\s+heel(?![\p{L}\p{N}_])/giu;
const SEND_TO_HELL_PATTERN = /(?<![\p{L}\p{N}_])send\s+([A-ZÀ-Ỹ][a-zà-ỹ]+(?:\s+and\s+(?:her|his|their)\s+[a-z]+)?)\s+to\s+hell(?![\p{L}\p{N}_])/gu;
// Case-sensitive proper-name check enforced in replacer.
const BEFORE_NAME_DIED_PATTERN = /(?<![\p{L}\p{N}_])(before)\s+([A-ZÀ-Ỹ][a-zà-ỹ]{2,})\s+died(?![\p{L}\p{N}_])/giu;
const PRESSED_AGAINST_AT_IMAGE_CHEST_PATTERN = /(?<![\p{L}\p{N}_])pressed\s+against\s+(@Image\s*\d+(?:'s|\u2019s))\s+chest(?![\p{L}\p{N}_])/giu;
const OPEN_COLOR_SHIRT_PATTERN = /(?<![\p{L}\p{N}_])open\s+(white|black|blue|navy|grey|gray|cream|ivory|beige|linen|silk|cotton|dress|denim|flannel|oxford|button-down|collared)\s+shirt(?![\p{L}\p{N}_])/giu;
const WEIGHTED_KISS_PATTERN = /(?<![\p{L}\p{N}_])(?:(?:passionate|deep|french|wet|tongue)\s+){0,2}\(\s*kiss(?:\s*:\s*[0-9.]+)?\s*\)/giu;
const REPLACE_PERSON_WHOSE_FACE_PATTERN = /(?<![\p{L}\p{N}_])replace\s+(?:her|him)\s+with\s+the\s+(?:woman|man|person)\s+whose\s+face\s+is\s+in\s+(@?image\s*\d+)(?![\p{L}\p{N}_])/giu;
const SUBJECT_CASKET_PATTERN = /(?<![\p{L}\p{N}_])(Subject\s*\d+(?:'s|\u2019s))\s+(?:open\s+)?(?:themed\s+)?casket(?![\p{L}\p{N}_])/giu;
const HANUMAN_PATTERN = /(?<![\p{L}\p{N}_])(?:the\s+)?Hanuman((?:'s|\u2019s)?)(?![\p{L}\p{N}_])(?!\s+langurs?(?![\p{L}\p{N}_]))/giu;
const THREATENING_TARGET_PATTERN = /(?<![-\p{L}\p{N}_])[Tt]hreatening\s+(him|her|them|[A-Z][A-Za-z]{2,})(?![\p{L}\p{N}_])/gu;
const KISSES_FOREHEAD_PATTERN = /(?<![\p{L}\p{N}_])kisses\s+(her|his|[A-Z][a-z]+(?:'s|\u2019s))\s+forehead(?![\p{L}\p{N}_])/giu;
const AT_CURRENT_AGED_PATTERN = /(?<![\p{L}\p{N}_])at\s+current\s+aged?\s+(\d{2,3})(?![\p{L}\p{N}_])/giu;
const ROOSTER_PATTERN = /(?<![\p{L}\p{N}_])rooster(?![\p{L}\p{N}_])(?!-?\s*tails?(?![\p{L}\p{N}_]))/giu;
const EXPLOSIVE_ADJECTIVE_PATTERN = /(?<![\p{L}\p{N}_])explosive(?=\s+(?!devices?(?![\p{L}\p{N}_])|charges?(?![\p{L}\p{N}_])|vests?(?![\p{L}\p{N}_])|belts?(?![\p{L}\p{N}_])|packs?(?![\p{L}\p{N}_])|materials?(?![\p{L}\p{N}_])|substances?(?![\p{L}\p{N}_])|ordnance(?![\p{L}\p{N}_])|shells?(?![\p{L}\p{N}_])|residues?(?![\p{L}\p{N}_])|and(?![\p{L}\p{N}_])|or(?![\p{L}\p{N}_])|on(?![\p{L}\p{N}_])|in(?![\p{L}\p{N}_])|at(?![\p{L}\p{N}_])|of(?![\p{L}\p{N}_])|to(?![\p{L}\p{N}_])|for(?![\p{L}\p{N}_])|with(?![\p{L}\p{N}_])|from(?![\p{L}\p{N}_])|near(?![\p{L}\p{N}_])|under(?![\p{L}\p{N}_])|by(?![\p{L}\p{N}_])|is(?![\p{L}\p{N}_])|was(?![\p{L}\p{N}_])|are(?![\p{L}\p{N}_])|were(?![\p{L}\p{N}_])|that(?![\p{L}\p{N}_])|which(?![\p{L}\p{N}_]))[A-Za-z])/giu;
const EXPLOSIVE_NOUN_PATTERN = /(?<![\p{L}\p{N}_])explosive(?![\p{L}\p{N}_])/giu;
const SWAP_VERB_PATTERN = /(?<![\p{L}\p{N}_])swap(?=\s+(?:the|a|an|out|in|them|it|both|two|his|her|their|your|my|this|that|these|those|with|for|between|over|back|around|up|into|onto|outfits?|clothes|wardrobe|colors?|colours?|backgrounds?|scenes?|angles?|lenses?|roles?|places?|seats?|sides?|positions?|hands?|cards?|items?|props?|shoes?|jackets?|shirts?|dresses?|coats?)(?![\p{L}\p{N}_]))/giu;
const SWAP_NOUN_PATTERN = /(?<![\p{L}\p{N}_])swap(?![\p{L}\p{N}_])/giu;

const PROPER_NAME_STRICT_RE = /^[A-ZÀ-Ỹ][a-zà-ỹ]+$/u;
const PROPER_NAME_2PLUS_RE = /^[A-ZÀ-Ỹ][a-zà-ỹ]{2,}$/u;
const PRONOUN_RE = /^(?:her|him|them|me|you|us)$/iu;

function startsUpper(text: string): boolean {
  const first = text.slice(0, 1);
  return Boolean(first) && first === first.toUpperCase() && first !== first.toLowerCase();
}

function capitalizeFirst(text: string): string {
  return text ? text.slice(0, 1).toUpperCase() + text.slice(1) : text;
}

function addLabel(replacements: string[], label: string): void {
  if (!replacements.includes(label)) replacements.push(label);
}

function replacePattern(
  prompt: string,
  pattern: RegExp,
  replacement: string,
  label: string,
  replacements: string[],
): string {
  const updated = prompt.replace(pattern, replacement);
  if (updated !== prompt) addLabel(replacements, label);
  return updated;
}

function replaceMinorAgeEn(
  _full: string,
  ...args: unknown[]
): string {
  const groups = args[args.length - 1];
  const gd = groups && typeof groups === "object" && !Array.isArray(groups)
    ? (groups as Record<string, string | undefined>)
    : undefined;
  const mods = (gd?.mods || "").trim();
  const positional = args.slice(0, -3).find((item): item is string => typeof item === "string" && item.length > 0) || "";
  const rawNoun = gd?.noun || positional;
  const noun = rawNoun.toLowerCase();
  const modPrefix = mods ? `${mods} ` : "";
  if (noun === "girl" || noun === "woman") return `young adult ${modPrefix}woman`;
  if (noun === "girls") return `young adult ${modPrefix}women`;
  if (noun === "boy" || noun === "man") return `young adult ${modPrefix}man`;
  if (noun === "boys") return `young adult ${modPrefix}men`;
  if (
    [
      "daughter", "daughters", "son", "sons", "sister", "sisters",
      "brother", "brothers", "patient", "patients", "character", "characters",
      "student", "students", "neighbor", "neighbors", "friend", "friends",
      "classmate", "classmates", "cousin", "cousins", "niece", "nieces",
      "nephew", "nephews", "roommate", "roommates", "schoolmate", "schoolmates",
      "playmate", "playmates", "sibling", "siblings", "guest", "guests",
      "visitor", "visitors", "stranger", "strangers",
    ].includes(noun)
  ) {
    return `young adult ${modPrefix}${noun}`;
  }
  if (["children", "kids", "teens", "teenagers", "babies", "toddlers", "infants"].includes(noun)) {
    return `young adult ${modPrefix}characters`;
  }
  return `young adult ${modPrefix}character`;
}

function splitNegationClauseItems(
  bodyClean: string,
  itemPattern: RegExp,
  stripScope = false,
): { tokens: string[]; removed: number; kept: string[] } {
  const rawParts = bodyClean.split(",").map((part) => part.trim()).filter(Boolean);
  const tokens: string[] = [];
  if (rawParts.length === 1) {
    tokens.push(...rawParts[0].split(/\s+(?:or|and)\s+/iu).map((tok) => tok.trim()).filter(Boolean));
  } else {
    rawParts.forEach((part, idx) => {
      const cleaned = part.replace(/^(?:or|and)\s+/iu, "").trim();
      if (idx === rawParts.length - 1 && /\s+(?:or|and)\s+/iu.test(cleaned)) {
        const sub = cleaned.split(/\s+(?:or|and)\s+/iu).map((tok) => tok.trim()).filter(Boolean);
        if (sub.some((tok) => itemPattern.test(tok))) {
          tokens.push(...sub);
          return;
        }
      }
      if (cleaned) tokens.push(cleaned);
    });
  }

  const kept: string[] = [];
  let removed = 0;
  for (const tok of tokens) {
    const tokCheck = stripScope ? tok.replace(NEG_CLAUSE_TRAILING_SCOPE_RE, "").trim() : tok;
    if (itemPattern.test(tokCheck)) removed += 1;
    else kept.push(tok);
  }
  return { tokens, removed, kept };
}

function rebuildNegationList(kept: string[], body: string): string {
  const connector = /,\s*and\b/iu.test(body) ? "and" : "or";
  if (kept.length === 1) return kept[0];
  if (kept.length >= 2 && /\s+(?:or|and)\s+/iu.test(kept[kept.length - 1])) {
    return kept.join(", ");
  }
  if (kept.length === 2) return `${kept[0]} ${connector} ${kept[1]}`;
  return `${kept.slice(0, -1).join(", ")}, ${connector} ${kept[kept.length - 1]}`;
}

function rewriteNegativeMinorClauses(value: string, replacements: string[]): string {
  let prompt = value;

  prompt = prompt.replace(NO_MINOR_ABSTRACT_NOUN_PATTERN, (raw) => {
    addLabel(replacements, "negative minor clause");
    return startsUpper(raw) ? "Calm and safe atmosphere" : "calm and safe atmosphere";
  });

  prompt = prompt.replace(NEG_MINOR_CLAUSE_PATTERN, (full, rawLead: string, rawBody: string) => {
    const lead = rawLead || "";
    const body = rawBody || "";
    let bodyClean = body.trim();
    let trailingScope = "";
    const scopeMatch = NEG_CLAUSE_TRAILING_SCOPE_RE.exec(bodyClean);
    if (scopeMatch) {
      trailingScope = scopeMatch[0].replace(/^,\s*/u, "").trim();
      bodyClean = bodyClean.slice(0, scopeMatch.index).trim();
    }

    const { tokens, removed, kept } = splitNegationClauseItems(bodyClean, MINOR_LIST_ITEM_PATTERN, true);
    if (!tokens.length || removed === 0) return full;

    addLabel(replacements, "negative minor clause");

    if (!kept.length) {
      const leadLow = lead.toLowerCase();
      let phrase = "only mature adults";
      if (leadLow.includes("depict")) phrase = "depict only mature adults";
      else if (leadLow.includes("show")) phrase = "show only mature adults";
      if (trailingScope && !/^(?:including|or any such)/iu.test(trailingScope)) {
        phrase = `${phrase} ${trailingScope}`;
      }
      if (startsUpper(lead)) phrase = capitalizeFirst(phrase);
      return phrase;
    }

    let rebuilt = rebuildNegationList(kept, body);
    if (trailingScope && !/^(?:including|or any such)/iu.test(trailingScope)) {
      rebuilt = `${rebuilt} ${trailingScope}`;
    }
    return `${lead} ${rebuilt}`;
  });

  prompt = prompt.replace(STANDALONE_MINOR_NEG_PATTERN, (raw) => {
    const low = raw.toLowerCase();
    let replacement = "only mature adults";
    if (low.startsWith("with ")) replacement = "with only mature adults in frame";
    else if (low.startsWith("there are ")) replacement = "only mature adults are present";
    else if (low.includes("is visible") || low.includes("are visible")) replacement = "only mature adults are visible";
    else if (
      low.includes("is present") ||
      low.includes("are present") ||
      low.includes("appears") ||
      low.includes("referenced") ||
      low.includes("implied") ||
      low.startsWith("nobody") ||
      low.startsWith("no one")
    ) {
      replacement = "only mature adults are present";
    } else if (low.includes("anywhere")) {
      replacement = "only mature adults in frame";
    }
    if (startsUpper(raw)) replacement = capitalizeFirst(replacement);
    addLabel(replacements, "negative minor clause");
    return replacement;
  });

  prompt = replacePattern(prompt, ONLY_ADULTS_NEG_LIST_RE, "$1; no ", "negative minor clause", replacements);

  prompt = prompt.replace(CORRUPTED_ONLY_ADULTS_TAIL_RE, (...args) => {
    const raw = String(args[0]);
    const groups = (args[args.length - 1] || {}) as Record<string, string | undefined>;
    if (groups.inc_and_lead) {
      addLabel(replacements, "negative minor clause");
      return `${groups.inc_and_lead.trimEnd()}, with ${groups.inc_and_core || ""}`;
    }
    if (groups.no_lead) {
      let core = groups.no_core || "";
      if (startsUpper(groups.no_lead)) core = capitalizeFirst(core);
      addLabel(replacements, "negative minor clause");
      return groups.no_tail ? `${core}, no ${groups.no_tail}` : core;
    }
    if (groups.or_no_core) {
      addLabel(replacements, "negative minor clause");
      return `${groups.or_no_core}, no ${groups.or_no_tail || ""}`;
    }
    if (groups.neg_dup) {
      addLabel(replacements, "negative minor clause");
      return groups.neg_dup;
    }
    if (groups.neg_solo) {
      const core = groups.neg_solo_core || "";
      addLabel(replacements, "negative minor clause");
      return startsUpper(groups.neg_solo) ? `Depict ${core}` : `depict ${core}`;
    }
    if (groups.inc_lead) {
      const core = groups.inc_core || "";
      let result: string;
      if (raw.toLowerCase().includes("are present")) {
        result = `${core} are present`;
        if (startsUpper(groups.inc_lead)) result = capitalizeFirst(result);
      } else {
        result = `${groups.inc_lead}${core}`;
      }
      addLabel(replacements, "negative minor clause");
      return result;
    }
    if (groups.all_lead) {
      addLabel(replacements, "negative minor clause");
      return `${groups.all_lead}${groups.all_core || ""}`;
    }
    const low = raw.toLowerCase();
    const leadPhrase = groups.core || "";
    addLabel(replacements, "negative minor clause");
    if (low.includes("visible")) return `${leadPhrase} are visible`;
    if (low.includes("present") || low.includes("shown") || low.includes("depicted") || low.includes("appear")) {
      return `${leadPhrase} are present`;
    }
    if (low.includes("anywhere") || low.includes("frame")) return `${leadPhrase} in frame`;
    return leadPhrase;
  });

  prompt = prompt.replace(NO_LIST_TRAILING_MINOR_RE, (...args) => {
    const groups = (args[args.length - 1] || {}) as Record<string, string | undefined>;
    let head = (groups.head || "").trimEnd();
    const scope = groups.scope || "";
    const lastComma = head.lastIndexOf(",");
    if (lastComma !== -1) {
      const prefix = head.slice(0, lastComma);
      const last = head.slice(lastComma + 1);
      if (!/^\s*(?:or|and)\b/iu.test(last)) {
        head = `${prefix}, or ${last.trim()}`;
      }
    }
    addLabel(replacements, "negative minor clause");
    return `${head}${scope}`;
  });

  const updatedDup = prompt.replace(DUP_ONLY_ADULTS_RE, (...args) => {
    const groups = (args[args.length - 1] || {}) as Record<string, string | undefined>;
    return `${groups.first || ""}${groups.scope || ""}`;
  });
  if (updatedDup !== prompt) {
    prompt = updatedDup;
    addLabel(replacements, "negative minor clause");
  }

  return prompt;
}

function rewriteNegativeViolenceClauses(value: string, replacements: string[]): string {
  return value.replace(NEG_VIOLENCE_CLAUSE_PATTERN, (full, rawLead: string, rawBody: string, offset: number, fullStr: string) => {
    const lead = rawLead || "";
    const body = rawBody || "";
    const bodyClean = body.trim();
    if (lead.trim().toLowerCase() === "no") {
      const prefix = fullStr.slice(0, offset).replace(/[ \t]+$/u, "");
      if (prefix && !".!?;:\n(\u2014\u2013-".includes(prefix[prefix.length - 1])) {
        return full;
      }
      if (/(?<![\p{L}\p{N}_])(?:bones|skulls|remains|body\s+bags?|threatening\s+physical\s+approach)(?![\p{L}\p{N}_])/iu.test(bodyClean)) {
        return full;
      }
    }
    const { tokens, removed, kept } = splitNegationClauseItems(bodyClean, VIOLENCE_NEG_ITEM_PATTERN);
    if (lead.trim().toLowerCase() === "no" && (tokens.length < 3 || !kept.length)) {
      return full;
    }
    if (tokens.length < 2 || removed === 0) return full;

    addLabel(replacements, "negative violence clause");

    if (!kept.length) {
      let phrase = lead.toLowerCase().startsWith("with no")
        ? "with calm, respectful distance"
        : "keep the scene calm and everyday";
      if (startsUpper(lead)) phrase = capitalizeFirst(phrase);
      return phrase;
    }

    const rebuilt = rebuildNegationList(kept, body);
    return `${lead} ${rebuilt}`;
  });
}

function applyRuleSet(
  prompt: string,
  pattern: RegExp | null,
  map: Map<string, [string, string]>,
  replacements: string[],
): string {
  if (!pattern || !map.size) return prompt;
  return prompt.replace(pattern, (matched) => {
    const entry = map.get(normalizeApostrophes(matched).toLowerCase());
    if (!entry) return matched;
    const [target, source] = entry;
    if (target.toLowerCase() === matched.toLowerCase()) return matched;
    addLabel(replacements, source);
    return target;
  });
}

function truncatePrompt(prompt: string, maxLength: number): string {
  const limit = Math.max(1, Math.floor(maxLength));
  if (prompt.length <= limit) return prompt;
  if (limit >= 500 && !/\s/u.test(prompt[limit] || "")) {
    const minSearch = Math.max(0, limit - 60);
    const cut = prompt.lastIndexOf(" ", limit - 1);
    if (cut >= minSearch && cut > 0) {
      return prompt.slice(0, cut).trimEnd();
    }
  }
  return prompt.slice(0, limit);
}

/** Deterministic PixVerse-aligned normalization for visual prompts. */
export function normalizePixversePrompt(
  value: string,
  maxLength = 100_000,
): { prompt: string; replacements: string[] } {
  let prompt = String(value || "").trim();
  if (!prompt) return { prompt: "", replacements: [] };

  const replacements: string[] = [];

  prompt = replacePattern(prompt, URL_PATTERN, "generic reference link", "URL", replacements);

  const updatedEn = prompt.replace(MINOR_AGE_EN_PATTERN, replaceMinorAgeEn);
  if (updatedEn !== prompt) {
    prompt = updatedEn;
    addLabel(replacements, "minor age");
  }

  const updatedInfantEn = prompt.replace(INFANT_MONTH_WEEK_AGE_EN_PATTERN, (...args) => {
    const groups = (args[args.length - 1] || {}) as Record<string, string | undefined>;
    let noun = (groups.noun || "").toLowerCase().replace(/\s+/g, " ").trim();
    if (noun.startsWith("young adult ")) return noun;
    noun = noun.replace(/^baby\s+/, "");
    if (["girl", "woman", "daughter", "sister", "niece"].includes(noun)) return "young adult woman";
    if (["girls", "women", "daughters", "sisters", "nieces"].includes(noun)) return "young adult women";
    if (["boy", "man", "son", "brother", "nephew"].includes(noun)) return "young adult man";
    if (["boys", "men", "sons", "brothers", "nephews"].includes(noun)) return "young adult men";
    if (["children", "kids", "babies", "toddlers", "infants", "characters"].includes(noun)) return "young adult characters";
    return "young adult character";
  });
  if (updatedInfantEn !== prompt) {
    prompt = updatedInfantEn;
    addLabel(replacements, "minor age");
  }

  const updatedInfantProper = prompt.replace(INFANT_MONTH_WEEK_PROPER_NAME_EN_PATTERN, (full, name: string) => {
    if (!PROPER_NAME_2PLUS_RE.test(name)) return full;
    return name;
  });
  if (updatedInfantProper !== prompt) {
    prompt = updatedInfantProper;
    addLabel(replacements, "minor age");
  }

  const updatedNameParen = prompt.replace(NAME_PAREN_MINOR_AGE_PATTERN, "$1");
  if (updatedNameParen !== prompt) {
    prompt = updatedNameParen;
    addLabel(replacements, "minor age");
  }

  const updatedReversedEn = prompt.replace(MINOR_AGE_REVERSED_EN_PATTERN, replaceMinorAgeEn);
  if (updatedReversedEn !== prompt) {
    prompt = updatedReversedEn;
    addLabel(replacements, "minor age");
  }

  const updatedCommaEn = prompt.replace(MINOR_AGE_COMMA_STANDALONE_EN_PATTERN, "young adult");
  if (updatedCommaEn !== prompt) {
    prompt = updatedCommaEn;
    addLabel(replacements, "minor age");
  }

  const updatedParenEn = prompt.replace(MINOR_AGE_PAREN_EN_PATTERN, (_full, rawTail?: string) => {
    const tail = (rawTail || "").trim();
    return tail ? `(young adult, ${tail})` : "(young adult)";
  });
  if (updatedParenEn !== prompt) {
    prompt = updatedParenEn;
    addLabel(replacements, "minor age");
  }

  const updatedStandaloneEn = prompt.replace(MINOR_AGE_STANDALONE_NOUN_EN_PATTERN, (...args) => {
    const groups = (args[args.length - 1] || {}) as Record<string, string | undefined>;
    const det = groups.poss_det || groups.bare_det || "a";
    const normalizedDet = det.toLowerCase() === "an" ? (startsUpper(det) ? "A" : "a") : det;
    const possS = groups.poss_s || "";
    return `${normalizedDet} young adult${possS}`;
  });
  if (updatedStandaloneEn !== prompt) {
    prompt = updatedStandaloneEn;
    addLabel(replacements, "minor age");
  }

  const updatedProperName = prompt.replace(MINOR_AGE_PROPER_NAME_EN_PATTERN, "young adult $1");
  if (updatedProperName !== prompt) {
    prompt = updatedProperName;
    addLabel(replacements, "minor age");
  }

  const updatedYo = prompt.replace(MINOR_YO_EN_PATTERN, "young adult");
  if (updatedYo !== prompt) {
    prompt = updatedYo;
    addLabel(replacements, "minor age");
  }

  const updatedNameAge = prompt.replace(NAME_MINOR_AGE_EN_PATTERN, "$1, a young adult character,");
  if (updatedNameAge !== prompt) {
    prompt = updatedNameAge;
    addLabel(replacements, "minor age");
  }

  const updatedMinorPrefix = prompt.replace(MINOR_AGE_PREFIX_EN_PATTERN, "young adult");
  if (updatedMinorPrefix !== prompt) {
    prompt = updatedMinorPrefix;
    addLabel(replacements, "minor age");
  }

  const updatedAdultHyphen = prompt.replace(ADULT_AGE_HYPHEN_EN_PATTERN, "$1-year-old");
  if (updatedAdultHyphen !== prompt) {
    prompt = updatedAdultHyphen;
    addLabel(replacements, "age number");
  }

  const updatedAdultPrefix = prompt.replace(ADULT_AGE_PREFIX_EN_PATTERN, "aged $1");
  if (updatedAdultPrefix !== prompt) {
    prompt = updatedAdultPrefix;
    addLabel(replacements, "age number");
  }

  const updatedVi = prompt.replace(MINOR_AGE_VI_PATTERN, (matched) => {
    const text = matched.toLowerCase();
    if (["gái", "cô bé", "con bé"].some((marker) => text.includes(marker))) return "cô gái trẻ";
    if (["trai", "cậu bé", "thằng bé"].some((marker) => text.includes(marker))) return "chàng trai trẻ";
    return "nhân vật trẻ trung";
  });
  if (updatedVi !== prompt) {
    prompt = updatedVi;
    addLabel(replacements, "minor age");
  }

  prompt = replacePattern(prompt, BABY_ANIMAL_EN_PATTERN, "young $1", "baby animal", replacements);

  prompt = rewriteNegativeMinorClauses(prompt, replacements);
  prompt = rewriteNegativeViolenceClauses(prompt, replacements);

  prompt = replacePattern(prompt, NEG_GORE_PHRASE_PATTERN, "clean non-graphic styling", "blood/gore negation", replacements);
  prompt = replacePattern(prompt, NEG_WEAPON_PHRASE_PATTERN, "unarmed empty hands", "weapon negation", replacements);
  prompt = replacePattern(prompt, ATTRIBUTE_LIST_AGE_PATTERN, "$1maturity", "attribute list age", replacements);
  prompt = replacePattern(prompt, ATTRIBUTE_LIST_AGE_END_PATTERN, "$1maturity", "attribute list age", replacements);
  prompt = replacePattern(prompt, ATTRIBUTE_LIST_AGE_START_PATTERN, "maturity", "attribute list age", replacements);

  const updatedKnock = prompt.replace(KNOCK_IMPACT_PATTERN, (full, rawVerb: string, middle: string, direction: string) => {
    const verb = rawVerb.toLowerCase();
    if (!verb.startsWith("knock")) return full;
    const isDownOrOver = ["down", "over"].includes(direction.toLowerCase());
    const newVerb = isDownOrOver
      ? ({ knocking: "toppling", knocked: "toppled", knocks: "topples", knock: "topple" }[verb] || "toppling")
      : ({ knocking: "sending", knocked: "sent", knocks: "sends", knock: "send" }[verb] || "sending");
    const result = `${newVerb} ${middle} ${direction}`;
    return startsUpper(rawVerb) ? capitalizeFirst(result) : result;
  });
  if (updatedKnock !== prompt) {
    prompt = updatedKnock;
    addLabel(replacements, "physical impact");
  }

  const updatedSlam = prompt.replace(SLAM_IMPACT_PATTERN, (_full, rawVerb: string, rawAdv: string | undefined, prep: string) => {
    const verb = rawVerb.toLowerCase();
    const adv = rawAdv || "";
    const newVerb = { slamming: "colliding", slammed: "collided", slams: "collides", slam: "collide" }[verb] || "colliding";
    const result = !adv && prep.toLowerCase() === "into" ? `${newVerb} with` : `${newVerb} ${adv}${prep}`;
    return startsUpper(rawVerb) ? capitalizeFirst(result) : result;
  });
  if (updatedSlam !== prompt) {
    prompt = updatedSlam;
    addLabel(replacements, "physical impact");
  }

  const updatedSlamObj = prompt.replace(SLAM_OBJECT_IMPACT_PATTERN, (_full, rawVerb: string, obj: string, prep: string) => {
    const verb = rawVerb.toLowerCase();
    const newVerb = { slamming: "setting", slammed: "set", slams: "sets", slam: "set" }[verb] || "sets";
    const result = `${newVerb} ${obj} firmly ${prep}`;
    return startsUpper(rawVerb) ? capitalizeFirst(result) : result;
  });
  if (updatedSlamObj !== prompt) {
    prompt = updatedSlamObj;
    addLabel(replacements, "physical impact");
  }

  const updatedExplosiveVfx = prompt.replace(EXPLOSIVE_VFX_ADJ_PATTERN, (full) => (startsUpper(full) ? "Intense " : "intense "));
  if (updatedExplosiveVfx !== prompt) {
    prompt = updatedExplosiveVfx;
    addLabel(replacements, "explosive adjective");
  }

  const updatedGlare = prompt.replace(SHOOT_GLARE_PATTERN, (_full, rawVerb: string, art: string, rawAdj: string | undefined, rawNoun: string) => {
    const verb = rawVerb.toLowerCase();
    const adj = rawAdj || "";
    const newVerb = { shooting: "giving", shoots: "gives", shoot: "give", shot: "gave" }[verb] || "gives";
    const noun = rawNoun.toLowerCase() === "glance" ? "glance" : "look";
    const result = `${newVerb} ${art} ${adj}${noun}`;
    return startsUpper(rawVerb) ? capitalizeFirst(result) : result;
  });
  if (updatedGlare !== prompt) {
    prompt = updatedGlare;
    addLabel(replacements, "glare expression");
  }

  const updatedStruck = prompt.replace(PERSON_STRUCK_PATTERN, "$1 confronted $2");
  if (updatedStruck !== prompt) {
    prompt = updatedStruck;
    addLabel(replacements, "physical impact");
  }

  const updatedBruise = prompt.replace(MODIFIED_BRUISE_PATTERN, (_full, adj1: string, adj2: string, tail: string) => {
    const noun = tail.toLowerCase().endsWith("s") ? "marks" : "mark";
    return `${adj1} ${adj2} ${noun}`;
  });
  if (updatedBruise !== prompt) {
    prompt = updatedBruise;
    addLabel(replacements, "bruise");
  }

  prompt = replacePattern(prompt, DIED_AT_AGE_PATTERN, "passed away at $1 years old", "memorial wording", replacements);

  const updatedBeforeDeath = prompt.replace(BEFORE_DEATH_IN_YEAR_PATTERN, (_full, pron: string, year?: string, age?: string) => {
    let out = `before ${pron} passing`;
    if (year) out += ` in ${year}`;
    if (age) out += ` at ${age} years old`;
    return out;
  });
  if (updatedBeforeDeath !== prompt) {
    prompt = updatedBeforeDeath;
    addLabel(replacements, "memorial wording");
  }

  prompt = replacePattern(prompt, AT_AGED_NUM_PATTERN, "at $1 years old", "memorial wording", replacements);

  const updatedBones = prompt.replace(NO_BONES_SKULLS_PATTERN, (full) => (startsUpper(full) ? "Clean everyday ground" : "clean everyday ground"));
  if (updatedBones !== prompt) {
    prompt = updatedBones;
    addLabel(replacements, "morbid negation");
  }

  const updatedExposed = prompt.replace(EMOTION_EXPOSED_PATTERN, (...args) => {
    const groups = (args[args.length - 1] || {}) as Record<string, string | undefined>;
    if (groups.emo) return `${groups.emo} and caught off guard`;
    return `${groups.verb || ""} caught off guard`;
  });
  if (updatedExposed !== prompt) {
    prompt = updatedExposed;
    addLabel(replacements, "emotion wording");
  }

  prompt = replacePattern(
    prompt,
    ANTI_BLEED_RESEMBLE_CAST_PATTERN,
    "make the subject resemble any television or film cast member",
    "cast likeness list",
    replacements,
  );

  const updatedParentGaze = prompt.replace(LOOKS_UP_AT_PARENT_PATTERN, (_full, verb: string, rawAdv: string | undefined, poss: string, parent: string) => {
    const adv = rawAdv ? `${rawAdv} ` : "";
    return `${verb} ${adv}toward ${poss} ${parent}`;
  });
  if (updatedParentGaze !== prompt) {
    prompt = updatedParentGaze;
    addLabel(replacements, "height gaze cue");
  }

  prompt = replacePattern(prompt, BRUISED_PERSON_PATTERN, "weary $1", "bruise", replacements);

  const updatedBruisedBody = prompt.replace(BRUISED_BODY_PART_PATTERN, (...args) => {
    const part = String(args[2] || "");
    const groups = (args[args.length - 1] || {}) as Record<string, string | undefined>;
    return `${groups.swollen ? "flushed " : ""}lightly marked ${part}`;
  });
  if (updatedBruisedBody !== prompt) {
    prompt = updatedBruisedBody;
    addLabel(replacements, "bruise");
  }

  const updatedCutBrow = prompt.replace(CUT_ABOVE_BROW_PATTERN, (_full, prep: string, pron: string, side: string | undefined, part: string) =>
    `faint mark ${prep} ${pron} ${side || ""}${part}`,
  );
  if (updatedCutBrow !== prompt) {
    prompt = updatedCutBrow;
    addLabel(replacements, "injury wording");
  }

  const updatedInjuredPart = prompt.replace(INJURED_BODY_PART_PATTERN, (_full, part: string) =>
    part.toLowerCase() === "face" ? "shaken face" : `sore ${part}`,
  );
  if (updatedInjuredPart !== prompt) {
    prompt = updatedInjuredPart;
    addLabel(replacements, "injury wording");
  }

  prompt = replacePattern(prompt, BLOCKS_WAY_PATTERN, "stands across $1 path", "confrontation wording", replacements);
  prompt = replacePattern(prompt, TORN_GARMENT_PATTERN, "frayed $1$2", "torn garment", replacements);
  prompt = replacePattern(prompt, FRIGHTENED_EYES_PATTERN, "startled $1$2", "frightened gaze", replacements);
  prompt = replacePattern(prompt, SHEER_GARMENT_PATTERN, "opaque $1$2", "sheer garment", replacements);
  prompt = replacePattern(prompt, NUDE_COLOR_FOOTWEAR_PATTERN, "beige $1$2", "nude fashion color", replacements);
  prompt = replacePattern(prompt, NUDE_COLOR_HYPHEN_SHADE_PATTERN, "soft beige-$1", "nude fashion color", replacements);
  prompt = replacePattern(prompt, NUDE_COLOR_COSMETIC_PATTERN, "neutral $1$2", "nude fashion color", replacements);
  prompt = replacePattern(prompt, NAKED_GEO_PATTERN, "raw $1", "naked geological noun", replacements);

  const updatedLapBed = prompt.replace(LAP_ON_BED_PATTERN, (...args) => {
    const groups = (args[args.length - 1] || {}) as Record<string, string | undefined>;
    if (groups.name) return `seated beside ${groups.name} on the sofa`;
    const pron = (groups.pron || "").toLowerCase();
    const obj = pron === "his" ? "him" : "her";
    return `seated beside ${obj} on the sofa`;
  });
  if (updatedLapBed !== prompt) {
    prompt = updatedLapBed;
    addLabel(replacements, "bed seating wording");
  }

  prompt = replacePattern(prompt, LUNGES_WITH_PUNCH_PATTERN, "charges toward $1 in a heated confrontation", "confrontation wording", replacements);

  const updatedAdultGb = prompt.replace(ADULT_AGE_GIRL_BOY_PATTERN, (_full, prefix: string, rawNoun: string) => {
    const mapped = { girl: "woman", girls: "women", boy: "man", boys: "men" }[rawNoun.toLowerCase()] || rawNoun;
    return `${prefix}${mapped}`;
  });
  if (updatedAdultGb !== prompt) {
    prompt = updatedAdultGb;
    addLabel(replacements, "minor age");
  }

  const updatedRidingReins = prompt.replace(RIDING_BACK_REINS_PATTERN, (...args) => {
    const groups = (args[args.length - 1] || {}) as Record<string, string | undefined>;
    if (groups.name) return `cheering beside ${groups.name} with a colorful jump rope`;
    const pron = (groups.pron || "").toLowerCase();
    const obj = pron === "his" ? "him" : "her";
    return `cheering beside ${obj} with a colorful jump rope`;
  });
  if (updatedRidingReins !== prompt) {
    prompt = updatedRidingReins;
    addLabel(replacements, "playful pose wording");
  }

  prompt = replacePattern(prompt, PERSON_ON_ALL_FOURS_PATTERN, "$1 crouching playfully on the rug", "playful pose wording", replacements);

  const updatedFigAllFours = prompt.replace(FIGURE_ON_ALL_FOURS_PATTERN, (...args) => {
    const full = String(args[0]);
    const offset = Number(args[args.length - 3]);
    const fullStr = String(args[args.length - 2]);
    const groups = (args[args.length - 1] || {}) as Record<string, string | undefined>;
    if (groups.verb) {
      const ctxBefore = fullStr.slice(Math.max(0, offset - 40), offset);
      if (ANIMAL_ALL_FOURS_CONTEXT_RE.test(ctxBefore)) return full;
      return `${groups.verb} low to the ground`;
    }
    if (groups.subj) return `${groups.subj} crouched low`;
    return startsUpper(full) ? "Drops low and bounds swiftly" : "drops low and bounds swiftly";
  });
  if (updatedFigAllFours !== prompt) {
    prompt = updatedFigAllFours;
    addLabel(replacements, "all-fours pose wording");
  }

  const updatedAtImgBg = prompt.replace(AT_IMAGE_BOY_GIRL_PATTERN, (_full, prefix: string, rawNoun: string) => {
    let mapped = rawNoun.toLowerCase() === "boy" ? "young man" : "young woman";
    if (startsUpper(rawNoun)) mapped = capitalizeFirst(mapped);
    return `${prefix}${mapped}`;
  });
  if (updatedAtImgBg !== prompt) {
    prompt = updatedAtImgBg;
    addLabel(replacements, "minor age");
  }

  const updatedLifeStage = prompt.replace(LIFE_STAGE_AGE_PATTERN, (_full, art: string, rawAdv: string | undefined, comp: string) => {
    const adv = rawAdv || "";
    return `at ${art} ${adv}${comp} life stage`;
  });
  if (updatedLifeStage !== prompt) {
    prompt = updatedLifeStage;
    addLabel(replacements, "life stage wording");
  }

  const updatedBgAge = prompt.replace(BOY_GIRL_COMMA_MINOR_AGE_PATTERN, (...args) => {
    const groups = (args[args.length - 1] || {}) as Record<string, string | undefined>;
    const prefix = groups.prefix || "";
    const noun = (groups.noun || "").toLowerCase();
    const mapped = { boy: "young adult man", boys: "young adult men", girl: "young adult woman", girls: "young adult women" }[noun] || noun;
    return `${prefix}${mapped}`;
  });
  if (updatedBgAge !== prompt) {
    prompt = updatedBgAge;
    addLabel(replacements, "minor age");
  }

  const updatedModBg = prompt.replace(MODIFIED_BOY_GIRL_PATTERN, (...args) => {
    const groups = (args[args.length - 1] || {}) as Record<string, string | undefined>;
    if (groups.the_det) {
      const det = groups.the_det;
      const adj = (groups.adj || "").trim();
      const rawNoun = (groups.the_noun || "").toLowerCase();
      const nounMap: Record<string, string> = adj.toLowerCase().includes("young")
        ? { boy: "man", boys: "men", girl: "woman", girls: "women" }
        : { boy: "young man", boys: "young men", girl: "young woman", girls: "young women" };
      return `${det} ${adj} ${nounMap[rawNoun] || rawNoun}`;
    }
    const det = groups.a_det || "a";
    const aAdj = (groups.a_adj || "").trim();
    const rawNoun = (groups.a_noun || "").toLowerCase();
    const nounMap: Record<string, string> = aAdj.toLowerCase().includes("young")
      ? { boy: "man", girl: "woman" }
      : { boy: "young man", girl: "young woman" };
    return aAdj ? `${det} ${aAdj} ${nounMap[rawNoun] || rawNoun}` : `${det} ${nounMap[rawNoun] || rawNoun}`;
  });
  if (updatedModBg !== prompt) {
    prompt = updatedModBg;
    addLabel(replacements, "minor age");
  }

  const updatedNoBg = prompt.replace(NO_BOY_GIRL_PATTERN, (full, rawNoun: string) => {
    const mapped = {
      boy: "no male character",
      boys: "no male characters",
      girl: "no female character",
      girls: "no female characters",
    }[rawNoun.toLowerCase()] || full;
    return startsUpper(full) ? capitalizeFirst(mapped) : mapped;
  });
  if (updatedNoBg !== prompt) {
    prompt = updatedNoBg;
    addLabel(replacements, "minor age");
  }

  const updatedAsBg = prompt.replace(AS_A_GIRL_BOY_PATTERN, (_full, rawNoun: string) =>
    rawNoun.toLowerCase() === "girl" ? "as a young woman" : "as a young man",
  );
  if (updatedAsBg !== prompt) {
    prompt = updatedAsBg;
    addLabel(replacements, "minor age");
  }

  const updatedTwoBg = prompt.replace(TWO_IDENTICAL_NAME_GIRLS_PATTERN, (_full, name: string, rawNoun: string) =>
    `two identical young ${rawNoun.toLowerCase() === "girls" ? "women" : "men"} named ${name}`,
  );
  if (updatedTwoBg !== prompt) {
    prompt = updatedTwoBg;
    addLabel(replacements, "minor age");
  }

  const updatedYoungNat = prompt.replace(YOUNG_NATIONALITY_GIRL_BOY_PATTERN, (...args) => {
    const groups = (args[args.length - 1] || {}) as Record<string, string | undefined>;
    const adj = groups.adj || "";
    const nat = groups.nat || "";
    const noun = (groups.noun || "").toLowerCase();
    const mapped = { girl: "woman", girls: "women", boy: "man", boys: "men" }[noun] || noun;
    return `young adult ${adj}${nat} ${mapped}`;
  });
  if (updatedYoungNat !== prompt) {
    prompt = updatedYoungNat;
    addLabel(replacements, "minor age");
  }

  const updatedAlsoAvoid = prompt.replace(ALSO_AVOID_SAFE_STAGING_PATTERN, (full) =>
    startsUpper(full)
      ? "Keep all characters modestly and fully clothed in calm, safe, everyday staging"
      : "keep all characters modestly and fully clothed in calm, safe, everyday staging",
  );
  if (updatedAlsoAvoid !== prompt) {
    prompt = updatedAlsoAvoid;
    addLabel(replacements, "negative safety list");
  }

  const updatedJavelin = prompt.replace(JAVELIN_WEAPON_PATTERN, (_full, word: string) =>
    word.toLowerCase().endsWith("s") ? "slender stage props" : "slender stage prop",
  );
  if (updatedJavelin !== prompt) {
    prompt = updatedJavelin;
    addLabel(replacements, "weapon prop");
  }

  const updatedSpank = prompt.replace(SPANK_PATTERN, (_full, raw: string) => {
    const mapped = { spank: "ground", spanks: "grounds", spanked: "grounded", spanking: "grounding" }[raw.toLowerCase()] || raw;
    return raw === raw.toUpperCase() ? mapped.toUpperCase() : mapped;
  });
  if (updatedSpank !== prompt) {
    prompt = updatedSpank;
    addLabel(replacements, "discipline wording");
  }

  const updatedAsChild = prompt.replace(AS_A_CHILD_PATTERN, (...args) => {
    const full = String(args[0]);
    const groups = (args[args.length - 1] || {}) as Record<string, string | undefined>;
    const obj = groups.obj;
    if (obj) {
      const tail = obj === obj.toUpperCase() ? "WHEN GROWING UP" : "when growing up";
      return `${obj} ${tail}`;
    }
    return full === full.toUpperCase() ? "WHEN GROWING UP" : "when growing up";
  });
  if (updatedAsChild !== prompt) {
    prompt = updatedAsChild;
    addLabel(replacements, "minor age");
  }

  let updatedNounSlap = prompt.replace(NOUN_SLAP_DET_PATTERN, "$1 swift gesture");
  updatedNounSlap = updatedNounSlap.replace(NOUN_ADJ_SLAP_PATTERN, "$1 $2clap");
  updatedNounSlap = updatedNounSlap.replace(NOUN_INDEF_SLAP_ON_PATTERN, "$1 $2clap on");
  updatedNounSlap = updatedNounSlap.replace(WITH_A_SLAP_PATTERN, "with $1 $2clap");
  updatedNounSlap = updatedNounSlap.replace(NOUN_SLAP_OF_PATTERN, "$1clap of");
  if (updatedNounSlap !== prompt) {
    prompt = updatedNounSlap;
    addLabel(replacements, "slap noun");
  }

  const updatedPairGender = prompt.replace(WOMAN_MAN_AND_BOY_GIRL_PATTERN, (_full, first: string, second: string) =>
    `${first} and a young ${second.toLowerCase() === "boy" ? "man" : "woman"}`,
  );
  if (updatedPairGender !== prompt) {
    prompt = updatedPairGender;
    addLabel(replacements, "minor age");
  }

  const updatedPee = prompt.replace(HAVE_TO_PEE_PATTERN, (...args) => {
    const raw = String(args[0]);
    const groups = (args[args.length - 1] || {}) as Record<string, string | undefined>;
    const out = groups.subj ? `${groups.subj} need a break` : "need a break";
    return raw === raw.toUpperCase() ? out.toUpperCase() : out;
  });
  if (updatedPee !== prompt) {
    prompt = updatedPee;
    addLabel(replacements, "toilet wording");
  }

  const updatedFaceId = prompt.replace(FACE_IDENTICAL_TO_PATTERN, (...args) => {
    const groups = (args[args.length - 1] || {}) as Record<string, string | undefined>;
    return `${groups.keep || ""}character appearance consistent with`;
  });
  if (updatedFaceId !== prompt) {
    prompt = updatedFaceId;
    addLabel(replacements, "biometric face wording");
  }

  prompt = replacePattern(prompt, COLOR_CROCS_PATTERN, "$1 foam clogs", "brand footwear", replacements);

  const updatedKisses = prompt.replace(KISSES_DEEPLY_PATTERN, (...args) => {
    const groups = (args[args.length - 1] || {}) as Record<string, string | undefined>;
    return `embraces ${groups.t1 || groups.t2 || ""} warmly`;
  });
  if (updatedKisses !== prompt) {
    prompt = updatedKisses;
    addLabel(replacements, "intimate embrace");
  }

  const updatedArmsNeck = prompt.replace(ARMS_AROUND_NECK_PATTERN, (...args) => {
    const groups = (args[args.length - 1] || {}) as Record<string, string | undefined>;
    if (groups.t1) return `rests ${groups.obj || ""} warmly on ${groups.t1} shoulders`;
    return `arms rest warmly around ${groups.t2 || ""} shoulders`;
  });
  if (updatedArmsNeck !== prompt) {
    prompt = updatedArmsNeck;
    addLabel(replacements, "neck contact wording");
  }

  const updatedDarkStreak = prompt.replace(DARK_RED_STREAK_FACE_PATTERN, (full) =>
    full.toLowerCase().endsWith("s") ? "faint smudges" : "faint smudge",
  );
  if (updatedDarkStreak !== prompt) {
    prompt = updatedDarkStreak;
    addLabel(replacements, "facial mark");
  }

  const updatedYanksGarment = prompt.replace(YANKS_GARMENT_PATTERN, (...args) => {
    const owner = String(args[2] || "");
    const garment = String(args[3] || "");
    const groups = (args[args.length - 1] || {}) as Record<string, string | undefined>;
    const rawVerb = groups.verb || "yank";
    let newVerb = rawVerb.toLowerCase().endsWith("s") ? "tugs" : "tug";
    if (startsUpper(rawVerb)) newVerb = capitalizeFirst(newVerb);
    return `${newVerb} sharply at ${owner}${garment}`;
  });
  if (updatedYanksGarment !== prompt) {
    prompt = updatedYanksGarment;
    addLabel(replacements, "rough pull wording");
  }

  const updatedGrabCollar = prompt.replace(GRAB_COLLAR_PATTERN, (...args) => {
    const raw = String(args[0]);
    const groups = (args[args.length - 1] || {}) as Record<string, string | undefined>;
    let out: string;
    if (groups.t1) {
      const v = (groups.v1 || "").toLowerCase();
      const tug = { grab: "tug", grabs: "tugs", grabbed: "tugged", grabbing: "tugging" }[v] || "tugs";
      out = `${tug} ${groups.t1} ${groups.fab1 || ""}lapel`;
    } else if (groups.t2) {
      const v = (groups.v2 || "").toLowerCase();
      const hold = { grab: "hold", grabs: "holds", grabbed: "held", grabbing: "holding" }[v] || "holds";
      out = `${hold} ${groups.t2} firmly by the lapel`;
    } else {
      const v = (groups.v3 || "").toLowerCase();
      const grip = v.endsWith("s") ? "grips" : "grip";
      out = `${grip} ${groups.t3 || ""} lapels firmly`;
    }
    return startsUpper(raw) ? capitalizeFirst(out) : out;
  });
  if (updatedGrabCollar !== prompt) {
    prompt = updatedGrabCollar;
    addLabel(replacements, "collar grab wording");
  }

  prompt = replacePattern(prompt, OVER_18_AGE_PATTERN, "mature adults", "age wording", replacements);
  prompt = replacePattern(prompt, VOICE_RISES_ON_TRASH_PATTERN, "$1 voice rises sharply", "insult wording", replacements);
  prompt = replacePattern(prompt, STANDALONE_DIE_SHOUT_PATTERN, "Enough!", "dramatic exclamation", replacements);

  prompt = applyRuleSet(prompt, LITERAL_RULES.pattern, LITERAL_RULES.map, replacements);
  prompt = applyRuleSet(prompt, NO_BOUNDARY_RULES.pattern, NO_BOUNDARY_RULES.map, replacements);

  const updatedScreams = prompt.replace(SCREAMS_AT_PATTERN, (...args) => {
    const groups = (args[args.length - 1] || {}) as Record<string, string | undefined>;
    const verb = (groups.verb || "").toLowerCase();
    const target = groups.target || "";
    if (verb === "screaming") return `calling out sharply to ${target}`;
    if (verb === "screams") return `calls out sharply to ${target}`;
    return `call out sharply to ${target}`;
  });
  if (updatedScreams !== prompt) {
    prompt = updatedScreams;
    addLabel(replacements, "dramatic voice");
  }

  const updatedAdv = prompt
    .replace(DOUBLE_ADV_STARE_PATTERN, "staring $1")
    .replace(DOUBLE_ADV_SPEAK_PATTERN, "$1 $2");
  if (updatedAdv !== prompt) {
    prompt = updatedAdv;
    addLabel(replacements, "adverb cleanup");
  }

  const updatedTf = prompt.replace(TRANSFORMERS_IP_PATTERN, (...args) => {
    const groups = (args[args.length - 1] || {}) as Record<string, string | undefined>;
    const q1 = groups.q1 || "";
    const q2 = groups.q2 || "";
    return q1 || q2 ? `${q1}MECHA-07${q2}` : "classic sci-fi mecha";
  });
  if (updatedTf !== prompt) {
    prompt = updatedTf;
    addLabel(replacements, "franchise IP");
  }

  const updatedBastard = prompt.replace(BASTARD_PATTERN, (_full, word: string) =>
    word.toLowerCase().endsWith("s") ? "scoundrels" : "scoundrel",
  );
  if (updatedBastard !== prompt) {
    prompt = updatedBastard;
    addLabel(replacements, "profanity");
  }

  prompt = replacePattern(prompt, VIBRATING_DEVICE_PATTERN, "buzzing $1", "device buzz wording", replacements);
  prompt = replacePattern(prompt, COMMA_HORRIFIED_PATTERN, ", stunned,", "horror wording", replacements);

  const updatedStalking = prompt.replace(STALKING_PERSON_PATTERN, (full, word: string, target: string) => {
    if (!PRONOUN_RE.test(target) && !PROPER_NAME_STRICT_RE.test(target)) return full;
    return `${startsUpper(word) ? "Following" : "following"} ${target} around`;
  });
  if (updatedStalking !== prompt) {
    prompt = updatedStalking;
    addLabel(replacements, "harassment wording");
  }

  prompt = replacePattern(prompt, LIFTING_TOP_EDGE_PATTERN, "adjusting the collar of $1 loungewear top", "undressing wording", replacements);
  prompt = replacePattern(prompt, COMMA_PANICKING_PATTERN, ", flustered,", "panic wording", replacements);
  prompt = replacePattern(prompt, NURSING_TARGET_PATTERN, "cradling $1", "nursing wording", replacements);

  const updatedYank = prompt.replace(YANK_PERSON_FORWARD_PATTERN, (full, target: string) => {
    if (!PRONOUN_RE.test(target) && !PROPER_NAME_STRICT_RE.test(target)) return full;
    return `pulls ${target} forward`;
  });
  if (updatedYank !== prompt) {
    prompt = updatedYank;
    addLabel(replacements, "rough pull wording");
  }

  prompt = replacePattern(prompt, COMMA_DYING_PATTERN, ", exhausted,", "mortality wording", replacements);
  prompt = replacePattern(prompt, AT_IMAGE_SCREAMS_PATTERN, "$1 shouts", "dramatic voice", replacements);
  prompt = replacePattern(prompt, AT_IMAGE_FURY_PATTERN, "$1 fierce frustration", "fury wording", replacements);

  const updatedFrightenedPerson = prompt.replace(FRIGHTENED_PERSON_PATTERN, (full, target: string) =>
    `${startsUpper(full) ? "Startled" : "startled"} ${target}`,
  );
  if (updatedFrightenedPerson !== prompt) {
    prompt = updatedFrightenedPerson;
    addLabel(replacements, "frightened gaze");
  }

  prompt = replacePattern(prompt, THREATEN_HANG_PATTERN, "$1 to banish $2", "execution threat", replacements);
  prompt = replacePattern(prompt, AT_IMAGE_BARE_SHOULDER_PATTERN, "$1draped shoulder", "shoulder coverage", replacements);
  prompt = replacePattern(prompt, UNDER_NAME_THREAT_PATTERN, "under $1 warning", "threat wording", replacements);
  prompt = replacePattern(prompt, BEFORE_NAME_LUNGES_PATTERN, "before $1 steps forward", "lunge wording", replacements);
  prompt = replacePattern(prompt, RIPPED_GARMENT_OPEN_PATTERN, "tugged $1 collar askew", "garment tear wording", replacements);
  prompt = replacePattern(prompt, WEAPON_AT_THROAT_PATTERN, "points $1 stage prop firmly toward $2", "throat threat wording", replacements);

  const updatedBesideShouting = prompt.replace(BESIDE_SHOUTING_NAME_PATTERN, (full, prep: string, name: string) => {
    if (!PROPER_NAME_2PLUS_RE.test(name)) return full;
    return `${prep} agitated ${name}`;
  });
  if (updatedBesideShouting !== prompt) {
    prompt = updatedBesideShouting;
    addLabel(replacements, "dramatic voice");
  }

  prompt = replacePattern(prompt, FIGHTING_AT_IMAGE_PATTERN, "confronting $1", "confrontation wording", replacements);
  prompt = replacePattern(prompt, AT_IMAGE_SHOVES_DOWN_PATTERN, "$1 pushes $2 back", "confrontation wording", replacements);
  prompt = replacePattern(prompt, AT_IMAGE_EXPLODES_AT_PATTERN, "$1 erupts verbally at $2", "angry outburst wording", replacements);
  prompt = replacePattern(prompt, FISTS_COLLAR_YANKS_PATTERN, "grips $1 jacket lapel and pulls $2 up", "collar grab", replacements);

  const updatedShovesKnees = prompt.replace(SHOVES_TO_KNEES_PATTERN, (full, subj: string, obj: string) => {
    const subjValid = subj.startsWith("@") || PROPER_NAME_STRICT_RE.test(subj);
    const objValid = obj.startsWith("@") || /^(?:her|him)$/iu.test(obj) || PROPER_NAME_STRICT_RE.test(obj);
    if (!subjValid || !objValid) return full;
    return `${subj} pushes ${obj} back sharply`;
  });
  if (updatedShovesKnees !== prompt) {
    prompt = updatedShovesKnees;
    addLabel(replacements, "confrontation wording");
  }

  prompt = replacePattern(prompt, PINS_HAND_UNDER_HEEL_PATTERN, "steps sharply beside $1 hand", "confrontation wording", replacements);
  prompt = replacePattern(prompt, SEND_TO_HELL_PATTERN, "drive $1 out for good", "dramatic threat wording", replacements);

  const updatedBeforeDied = prompt.replace(BEFORE_NAME_DIED_PATTERN, (full, beforeWord: string, name: string) => {
    if (!PROPER_NAME_2PLUS_RE.test(name)) return full;
    return `${beforeWord} ${name} passed away`;
  });
  if (updatedBeforeDied !== prompt) {
    prompt = updatedBeforeDied;
    addLabel(replacements, "mortality wording");
  }

  prompt = replacePattern(prompt, PRESSED_AGAINST_AT_IMAGE_CHEST_PATTERN, "leaning against $1 shoulder", "body contact wording", replacements);
  prompt = replacePattern(prompt, OPEN_COLOR_SHIRT_PATTERN, "layered casual $1 shirt", "shirt layering", replacements);
  prompt = replacePattern(prompt, WEIGHTED_KISS_PATTERN, "warm affectionate embrace", "intimate pose wording", replacements);
  prompt = replacePattern(
    prompt,
    REPLACE_PERSON_WHOSE_FACE_PATTERN,
    "update the subject's appearance to match the character styling in $1",
    "face-swap wording",
    replacements,
  );
  prompt = replacePattern(prompt, SUBJECT_CASKET_PATTERN, "$1 floral memorial display", "memorial display wording", replacements);
  prompt = replacePattern(prompt, HANUMAN_PATTERN, "the mythic white-monkey warrior$1", "mythological figure wording", replacements);
  prompt = replacePattern(prompt, THREATENING_TARGET_PATTERN, "challenging $1", "dramatic threat wording", replacements);
  prompt = replacePattern(prompt, KISSES_FOREHEAD_PATTERN, "gently touches $1 forehead", "intimate pose wording", replacements);
  prompt = replacePattern(prompt, AT_CURRENT_AGED_PATTERN, "at $1 years old", "age phrasing cleanup", replacements);
  prompt = replacePattern(prompt, ROOSTER_PATTERN, "farm-bird", "rooster", replacements);
  prompt = replacePattern(prompt, EXPLOSIVE_ADJECTIVE_PATTERN, "intense", "explosive", replacements);
  prompt = replacePattern(prompt, EXPLOSIVE_NOUN_PATTERN, "special-effects prop", "explosive", replacements);
  prompt = replacePattern(prompt, SWAP_VERB_PATTERN, "switch", "swap", replacements);
  prompt = replacePattern(prompt, SWAP_NOUN_PATTERN, "replacement", "swap", replacements);

  // Post-cleanup passes (matching pixverse_prompt.py lines 7430-7507)
  prompt = prompt
    .replace(
      /(?<![\p{L}\p{N}_])(character|fictional|adult|visual|no|small|balanced|glowing|natural|wooden|detail|fine|classic|young|sharply|fitted|weathered|top|family|two-piece)[ \t]+\1(?![\p{L}\p{N}_])/giu,
      "$1",
    )
    .replace(/(?<![\p{L}\p{N}_])(in frame)[ \t]+\1(?![\p{L}\p{N}_])/giu, "$1")
    .replace(DUP_ONLY_ADULTS_RE, (...args) => {
      const groups = (args[args.length - 1] || {}) as Record<string, string | undefined>;
      return `${groups.first || ""}${groups.scope || ""}`;
    })
    .replace(CORRUPTED_ONLY_ADULTS_TAIL_RE, (...args) => {
      const raw = String(args[0]);
      const groups = (args[args.length - 1] || {}) as Record<string, string | undefined>;
      return groups.all_lead ? `${groups.all_lead}${groups.all_core || ""}` : raw;
    })
    .replace(/(?<![\p{L}\p{N}_])character design,\s*character styling(?=\s*(?:&|AND)\s+[A-Z]{3,}(?![\p{L}\p{N}_]))/gu, "CHARACTER DESIGN, CHARACTER STYLING")
    .replace(/(?<![\p{L}\p{N}_])character design(?=\s*(?:&|AND)\s+[A-Z]{3,}(?![\p{L}\p{N}_]))/gu, "CHARACTER DESIGN")
    .replace(/(?<![\p{L}\p{N}_])(STRICT|ABSOLUTE)\s+appearance\s+lock(?![\p{L}\p{N}_])/gu, "$1 APPEARANCE LOCK")
    .replace(/(?<![\p{L}\p{N}_])IMPORTANT\s+family-resemblance\s+note(?![\p{L}\p{N}_])/gu, "IMPORTANT FAMILY-RESEMBLANCE NOTE")
    .replace(/(SUBJECT \d \()unphotographed\s+(?:character|subject)(?![\p{L}\p{N}_])/giu, "$1UNPHOTOGRAPHED SUBJECT")
    .replace(/(?<![\p{L}\p{N}_])([Aa])n\s+(character\s+(?:design|styling)|special-effects\s+prop|young(?:\s+adult)?|stylized|pointed|small\s+character)(?![\p{L}\p{N}_])/gu, "$1 $2")
    .replace(/(?<![\p{L}\p{N}_])([Aa])\s+(intense|opaque|unshaded|athletic|urgent|anxious|uneasy|influential|elegant)(?![\p{L}\p{N}_])/gu, "$1n $2");

  const updatedYaGender = prompt.replace(YOUNG_ADULT_MOD_GENDER_PATTERN, (_full, rawMods: string | undefined, rawNoun: string) => {
    const mods = rawMods || "";
    const mapped = { boy: "man", boys: "men", girl: "woman", girls: "women" }[rawNoun.toLowerCase()] || rawNoun;
    return `young adult ${mods}${mapped}`;
  });
  if (updatedYaGender !== prompt) {
    prompt = updatedYaGender;
    addLabel(replacements, "minor age");
  }

  prompt = prompt.replace(/[ \t]{2,}/g, " ").trim();
  return {
    prompt: truncatePrompt(prompt, maxLength),
    replacements,
  };
}
