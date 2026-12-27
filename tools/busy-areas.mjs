// tools/busy-areas.mjs
//
// City centres and other places that far more people pass through than live in.
// Their pages say so beside the score: until 27 December 2026 an empty place
// got an explanation (sparseAreas in render-pages.mjs) and a crowded one, such
// as the Loop or London's West End, was just called "High risk".
//
// A NAMED LIST, like sparseAreas, not a high-count threshold: a count cannot
// tell a shopping district from a neighborhood with a great deal of crime and
// few visitors, and the sentence would be untrue of the second. By page slug.
export const BUSY = {
  'new-york': ['midtown-times-square', 'midtown-south-flatiron-union-square', 'hells-kitchen', 'soho-little-italy-hudson-square', 'greenwich-village', 'financial-district-battery-park-city'],
  london: ['west-end', 'st-jamess', 'marylebone', 'bloomsbury', 'borough-bankside', 'hoxton-east-shoreditch', 'spitalfields-banglatown'],
  chicago: ['the-loop', 'near-north-side'],
  la: ['downtown-los-angeles', 'arts-district-little-tokyo', 'central-hollywood', 'venice'],
  sf: ['south-of-market', 'financial-district-south-beach', 'chinatown', 'north-beach'],
  seattle: ['pike-market', 'central-business-district', 'denny-triangle', 'belltown', 'pioneer-square', 'south-lake-union'],
  detroit: ['downtown', 'greektown'],
  minneapolis: ['downtown-west'],
  cleveland: ['downtown'],
  kansascity: ['cbd-downtown', 'crossroads', 'old-westport', 'plaza-westport'],
  dallas: ['downtown', 'deep-ellum'],
  dc: ['downtown', 'dupont-circle', 'georgetown', 'adams-morgan'],
  boston: ['downtown', 'back-bay', 'chinatown'],
  baltimore: ['downtown-seton-hill', 'harbor-east-little-italy', 'fells-point'],
  denver: ['cbd', 'union-station', 'civic-center'],
  longbeach: ['downtown', 'shoreline'],
  neworleans: ['french-quarter', 'central-business-district', 'marigny'],
  sandiego: ['downtown', 'old-town-san-diego', 'mission-valley'],
  philly: ['center-city-east', 'rittenhouse', 'old-city', 'chinatown'],
  toronto: ['downtown-yonge-east', 'yonge-bay-corridor', 'kensington-chinatown'],
  vancouver: ['downtown'],
  birmingham: ['ladywood'],
  liverpool: ['city-centre-north', 'city-centre-south', 'waterfront-south'],
  bristol: ['central', 'hotwells-and-harbourside'],
  cardiff: ['cathays'],
  leeds: ['little-london-and-woodhouse'],
};
export const isBusy = (city, slug) => Boolean(BUSY[city]?.includes(slug));
