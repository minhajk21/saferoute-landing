// /walk-preview/words.js: every word the walk preview says, in English and in
// Spanish. walk.js and the page's script hold the decisions and take their words
// from here, so the two pages can't come to differ in what they show. What is
// written in the HTML itself is in tools/render-es.mjs.
//
// A new line goes in both; tools/test/walk-preview-es.test.mjs says so when one
// is missing. The Spanish uses the app's own terms (tú; "registrado", "figura sin
// alumbrado", "sin registro").

const lower1 = s => s[0].toLowerCase() + s.slice(1);
const upper1 = s => s[0].toUpperCase() + s.slice(1);

const en = {
  // ── places ──
  handover: { location: 'Your location', search: 'The place you checked', centre: 'The area you checked' },
  city: {
    baltimore: 'Baltimore', boston: 'Boston', charlotte: 'Charlotte', chicago: 'Chicago', cleveland: 'Cleveland', dallas: 'Dallas',
    dc: 'Washington, DC', denver: 'Denver', detroit: 'Detroit', fortworth: 'Fort Worth', hartford: 'Hartford', houston: 'Houston',
    kansascity: 'Kansas City', la: 'Los Angeles', lasvegas: 'Las Vegas', longbeach: 'Long Beach', memphis: 'Memphis',
    mexicocity: 'Mexico City', minneapolis: 'Minneapolis', nashville: 'Nashville', neworleans: 'New Orleans', nyc: 'New York City',
    philly: 'Philadelphia', sandiego: 'San Diego', seattle: 'Seattle', sf: 'San Francisco', toronto: 'Toronto', tucson: 'Tucson',
    uk: 'the UK', vancouver: 'Vancouver',
  },
  thisArea: 'this area',
  agency: {
    charlotte: 'The Charlotte-Mecklenburg Police Department',
    sandiego: 'The San Diego Police Department',
    lasvegas: 'The Las Vegas Metropolitan Police Department',
    longbeach: 'The Long Beach Police Department',
  },
  thisCity: 'This city',
  // What a feed leaves out, so a low count here is not read as good news.
  missing: {
    seattle: 'Seattle withholds the location of about 16% of its reports.',
    memphis: 'Memphis leaves out sex crimes.',
    dc: 'Washington, DC publishes only the most serious categories of offence (Part I).',
    toronto: 'Toronto publishes five categories only.',
    mexicocity: 'Mexico City’s figures cover high-impact crimes only.',
  },
  // ── times ──
  when: { now: ['Now'], evening: ['Evening', 'to 10 p.m.'], late: ['Late', 'after 10 p.m.'] },
  month: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
  monthOf: (m, y) => `${['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][m]} ${y}`,
  dates: (from, to) => `${from} to ${to}`,
  sunset: t => `Sunset today: <b>${t}</b>`,
  noSunset: 'Couldn’t work out today’s sunset.',
  zone: city => `Times are ${city ? `local to ${city}` : 'local to the walk'}, not yours.`,
  noZone: 'Times are your device’s: the walk’s time zone couldn’t be read.',
  // ── units ──
  feet: n => `${n} feet`, miles: n => `${n} miles`, ft: n => `(${n} ft)`,
  // ── when there is no walk ──
  notCovered: (from, to) => `Can’t preview this walk: both ends must be in the same area SafeRoute covers.${from ? ` You chose “${from}” to “${to}”.` : ''}`,
  chooseWithin: (min, max) => `Choose two places ${min} to ${max} apart.`,
  tooClose: min => `Less than ${min} apart: too close for a preview.`,
  tooFar: (far, max) => `These places are ${far} apart in a straight line. Previews cover up to ${max}. Taking a train or bus? Preview each walk to or from the stop.`,
  noRoute: 'No walking route found between these places.',
  badRequest: 'Couldn’t read those places. Choose them again.',
  forbidden: 'Walk previews only work on safe-route.app.',
  busyClient: 'That’s a lot of walks at once. Try again in a minute.',
  busyDay: 'Walk previews have reached today’s limit. Try again tomorrow.',
  busy: 'Walk previews are busy. Try again in a minute.',
  off: 'Walk previews are switched off right now.',
  unavailable: 'Couldn’t work out the walk. Try again in a moment.',
  failed: 'Couldn’t load the walk. Check your connection and try again.',
  // ── the walks ──
  walk: n => `Walk ${n}`,
  walks: n => (n === 1 ? 'One walk' : `${n} walks`),
  notRanked: 'Not scored or ranked.',
  ends: (from, to) => `From ${from}<br>to ${to}`,
  openInMaps: 'Open in Maps', mapsRoute: 'It picks its own route.',
  sayWalk: (i, n, min, dist) => `Walk ${i} of ${n}: ${min}, ${dist}.`,
  // ── lighting ──
  lightsHead: 'Street lights',
  kindLabel: { lit: 'Lights on record', unlit: 'Mapped as unlit', noRecord: 'No record' },
  under1: 'Under 1%', over99: 'Over 99%',
  noLighting: 'Couldn’t load street lights.',
  shortOnly: 'short stretches only', none: 'none',
  barName: kinds => `The walk from start to end. ${kinds}.`,
  stretch: (length, start) => `${length}, ${start ? `starting ${start} in` : 'from the start'}`,
  inWords: { lit: 'on record', unlit: 'mapped as unlit', noRecord: 'no record' },
  onStreet: (length, street) => `${length} on ${street}`,
  onPath: length => `${length} on a path`,
  byStreet: 'Street by street',
  paths: (length, atLeast) => `${atLeast ? 'At least ' : ''}${length} on paths.`,
  noLightsHere: 'SafeRoute has no street light records here.',
  noLightsWalk: 'No street light record for this walk.',
  notDark: 'No record doesn’t mean dark.',
  recorded: (p, under) => `${under ? p : `Only ${p}`} of this walk is recorded.`,
  longestUnlit: where => `Longest mapped as unlit: ${where}.`,
  longestGap: where => `Longest stretch with no record: ${where}.`,
  lamps: uk => `Lamps on record can be ${uk ? 'dim, out or switched off late' : 'dim or out tonight'}.`,
  onRecordMeans: '“On record” means OpenStreetMap records street lighting there. “No record” means nobody has mapped it.',
  // ── reports ──
  reportsHead: 'Reported crime',
  noun: {
    reports: ['report', 'reports'],
    majorCrimeReports: ['major-crime report', 'major-crime reports'],
    prosecutorReports: ['report to the city prosecutor (FGJ)', 'reports to the city prosecutor (FGJ)'],
  },
  noReports: 'Couldn’t load reports.',
  near: feet => `within 150 m${feet ? ' (500 ft)' : ''}`,
  noSupply: (who, all) => `${all ? '' : 'Part of this walk has almost no police figures. '}${who || 'The police force there'} publishes almost no street-level reports, so there’s no late-night count. That doesn’t mean nothing happens here.`,
  hidden: {
    monthOnly: () => 'Police here publish only the month of each report, so there’s no late-night count.',
    dateOnly: o => `${o.agency} publishes dates, not times, so there’s no late-night count.`,
    filedTime: o => `${o.agency} publishes when a report was filed, not when it happened, so there’s no late-night count.`,
    withheld: () => 'Vancouver Police withhold the time of offences against a person. A late-night count would leave out assaults, so there isn’t one.',
    callTime: o => `${upper1(o.city)} publishes 911 calls, not confirmed reports, so there’s no late-night count.`,
    notUsed: () => 'SafeRoute doesn’t use this city’s incident times yet, so there’s no late-night count.',
    // Why it is short isn't known here: a new year's set, or a feed that lost rows.
    shortWindow: ({ weeks, city }) => `SafeRoute has ${weeks == null ? 'less than three months' : weeks < 1 ? 'less than a week' : `only ${weeks} week${weeks === 1 ? '' : 's'}`} of ${city} reports so far, so there’s no late-night count yet.`,
  },
  hiddenOther: 'There’s no late-night count here.',
  // The UK's one number: b(n) sets the figure.
  month1: (n, count, near, month) => `${n ? `${count} report${n === 1 ? '' : 's'} ${near} in ${month}.` : `No reports ${near} in ${month}. That doesn’t mean it’s safe.`} Police publish no times.`,
  // Reports the police publish without a place, so no count has them: /check/'s words.
  noPosition: 'Some reports here have no position and aren’t counted.',
  noneNear: (noun, near, dates) => `No ${noun[1]} ${near}, ${dates}. That doesn’t mean it’s safe.`,
  allUntimed: (of, noun, near, dates, evening) => `${of} ${near}, ${dates}. ${/^1 /.test(of) ? 'It has no' : 'None has a'} recorded time, so there’s no ${evening ? 'evening' : 'late-night'} count.`,
  // One sentence for each count: how many of how many, and in which hours.
  counted: ({ n, count, of, near, dates, evening, sent }) => {
    const span = evening ? 'between sunset and 10 p.m.' : 'between 10 p.m. and 5 a.m.';
    const at = sent ? `had police dispatched ${span}` : `${n === 1 ? 'is' : 'are'} timed ${span}`;
    return n === 0 ? `None of ${of} ${near} ${at}, ${dates}. That doesn’t mean nothing happens here.` : `${count} of ${of} ${near} ${at}, ${dates}.`;
  },
  notThisHour: time => `This isn’t a count for ${time}`,          // "p.m." ends the sentence
  untimed: (n, count) => `${count} ${n === 1 ? 'has' : 'have'} no recorded time.`,
  notRisk: 'This counts reports, not risk. Busy streets report more, and a low count isn’t reassurance.',
  tooFew: (city, name) => `These hours are ${city} across ${name}. Too few reports near this walk to compare.`,
  cityShare: (here, city, name, verdict) => `These hours are ${here.toLowerCase()} of timed reports here and ${city} across ${name}: ${verdict}.`,
  verdict: { near: 'about the same', same: 'within the usual range for the city', larger: 'a larger part than usual', smaller: 'a smaller part than usual' },
  smallerNote: 'A smaller part doesn’t mean fewer reports, or less risk.',
  shareOfTimed: (p, timed, noun) => `${p} of the ${timed} ${noun[1]} with a recorded time.`,
  sentTimes: 'Philadelphia publishes when police were sent, not when it happened.',
  sunsetEach: 'Sunset means sunset on the day of each report.',
  startOfWindow: 'Where the exact time isn’t known, this city gives the start of the period it could have happened in, so some may have happened later than counted here.',
  kind: {
    'violent-crime': 'Violent crime', 'sexual-offences': 'Sexual offences', 'robbery': 'Robbery', 'possession-of-weapons': 'Weapons', 'burglary': 'Burglary',
    'criminal-damage-arson': 'Damage and arson', 'public-order': 'Public order', 'theft-from-the-person': 'Theft from a person', 'drugs': 'Drugs',
    'anti-social-behaviour': 'Anti-social behaviour', 'vehicle-crime': 'Vehicle crime', 'other-theft': 'Other theft', 'other-crime': 'Other', 'shoplifting': 'Shoplifting',
    'bicycle-theft': 'Bicycle theft', 'miscellaneous-incidents': 'Miscellaneous',
  },
  kindUS: { 'sexual-offences': 'Sexual offenses' },
  kindUK: { 'violent-crime': 'Violence and sexual offences' },
  kindsHead: 'Kinds of report, all hours:',
  kindsNote: 'A kind not listed may still happen here.',
  // ── the rest ──
  details: 'Details',
  footnote: 'Information, not a guarantee. The way itself can differ from the map.',
  lightingCredit: (osm, odbl) => `Lighting: © ${osm('OpenStreetMap contributors')} (${odbl})`,
  source: s => `Reports: ${s}`, licence: 'licence', // "…, licence X" and "…. Licence: X"
  help: (call, n) => `<b>In danger now?</b> ${n ? `Call ${call(n)}` : `Call ${call('911')} in the US, Canada and Mexico, or ${call('999')} in the UK`}. `
    + '<b>Someone following you?</b> Go where there are people, like an open shop, and stay there. Don’t lead them home.',
  // ── the page's own script ──
  from: 'From', to: 'To',
  mapLoading: 'Loading the street map…', mapPart: 'Some of the street map didn’t load.',
  mapPlain: 'This walk, street lights not shown', mapOthers: 'Other walks',
  searchDown: 'Search isn’t working. Try again in a moment.',
  noPlaces: q => `No places found for “${q}”. Try a street, postcode or neighborhood.`,
  results: (n, first, keys) => `${n} result${n === 1 ? '' : 's'}. The first is ${first}.${keys ? ' Up and down arrows choose; Enter picks.' : ''}`,
  yourEnd: 'where you’re going', yourStart: 'your start',
  noLocation: 'Couldn’t get your location. Allow it in your browser, or search instead.',
  fromLocation: 'From is your location.',
  swappedAsk: 'Swapped. Press Preview for the walk back.', swapped: 'From and To swapped.',
  pickFor: end => `Choose a place from the list for ${end}.`, addFor: end => `Add a place for ${end}.`,
  shown: 'That’s the walk shown.',
  working: 'Working out the walk…',
  found: (n, first) => `${n === 1 ? 'One walk' : `${n} walks`} found. ${first}`,
  stale: time => `Couldn’t refresh. This is the walk from ${time || 'earlier.'}`,   // "p.m." ends the sentence
  // assets/places.js's own words are English already.
  places: undefined,
};

// "la 1:05 p.m.", "las 2:15 p.m."
const las = t => `${/^1\b/.test(t) ? 'la' : 'las'} ${t}`;
// "el 23%", "menos del 1%"
const el = p => (/^\d/.test(p) ? `el ${p}` : lower1(p));
const de = name => `de ${name}`.replace(/^de el /, 'del ');
const NO_COUNT = 'así que no hay cifra nocturna.';
const NOT_NOTHING = 'Eso no significa que aquí no pase nada.';
const she = noun => /^denuncia/.test(noun[0]);

const es = {
  handover: { location: 'Tu ubicación', search: 'El lugar que consultaste', centre: 'La zona que consultaste' },
  city: { ...en.city, la: 'Los Ángeles', mexicocity: 'la Ciudad de México', neworleans: 'Nueva Orleans', nyc: 'Nueva York', philly: 'Filadelfia', uk: 'el Reino Unido' },
  thisArea: 'esta zona',
  agency: {
    charlotte: 'El Departamento de Policía de Charlotte-Mecklenburg',
    sandiego: 'El Departamento de Policía de San Diego',
    lasvegas: 'La Policía Metropolitana de Las Vegas',
    longbeach: 'El Departamento de Policía de Long Beach',
  },
  thisCity: 'Esta ciudad',
  missing: {
    seattle: 'Seattle no publica la ubicación de cerca del 16% de sus reportes.',
    memphis: 'Memphis no incluye los delitos sexuales.',
    dc: 'Washington, DC publica solo las categorías de delitos más graves (Part I).',
    toronto: 'Toronto publica solo cinco categorías.',
    mexicocity: 'Las cifras de la Ciudad de México incluyen solo delitos de alto impacto.',
  },
  when: { now: ['Ahora'], evening: ['Anochecer', 'hasta 10 p.m.'], late: ['Noche', 'desde 10 p.m.'] },
  month: ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'],
  monthOf: (m, y) => `${['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'][m]} de ${y}`,
  dates: (from, to) => `del ${from} al ${to}`,
  sunset: t => `Puesta del sol hoy: <b>${t}</b>`,
  noSunset: 'No se pudo calcular la puesta del sol de hoy.',
  zone: city => `Es la hora local ${city ? de(city) : 'de la caminata'}, no la tuya.`,
  noZone: 'Es la hora de tu dispositivo: no se pudo leer la zona horaria de la caminata.',
  feet: n => `${n} pies`, miles: n => `${n} millas`, ft: n => `(${n} pies)`,
  notCovered: (from, to) => `No podemos mostrar esta caminata: el inicio y el final deben estar en una misma zona cubierta por SafeRoute.${from ? ` Elegiste “${from}” y “${to}”.` : ''}`,
  chooseWithin: (min, max) => `Elige dos lugares a una distancia de entre ${min} y ${max}.`,
  tooClose: min => `Hay menos de ${min} entre estos lugares: están demasiado cerca.`,
  tooFar: (far, max) => `Hay ${far} en línea recta entre estos lugares. El máximo es ${max}. ¿Vas en tren o autobús? Mira por separado cada tramo a pie.`,
  noRoute: 'No encontramos una ruta a pie entre estos lugares.',
  badRequest: 'No se pudieron leer esos lugares. Elígelos de nuevo.',
  forbidden: 'Las caminatas solo se pueden ver en safe-route.app.',
  busyClient: 'Son muchas caminatas seguidas. Inténtalo en un minuto.',
  busyDay: 'Llegamos al límite de caminatas de hoy. Inténtalo mañana.',
  busy: 'Hay mucha demanda. Inténtalo en un minuto.',
  off: 'Esta función está desactivada por ahora.',
  unavailable: 'No se pudo calcular la caminata. Inténtalo en un momento.',
  failed: 'No se pudo cargar la caminata. Revisa tu conexión e inténtalo de nuevo.',
  walk: n => `Caminata ${n}`,
  walks: n => (n === 1 ? 'Una caminata' : `${n} caminatas`),
  notRanked: 'Sin puntuación ni clasificación.',
  ends: (from, to) => `De ${from}<br>a ${to}`,
  openInMaps: 'Abrir en Mapas', mapsRoute: 'Mapas elige su propia ruta.',
  sayWalk: (i, n, min, dist) => `Caminata ${i} de ${n}: ${min}, ${dist}.`,
  lightsHead: 'Alumbrado',
  kindLabel: { lit: 'Alumbrado registrado', unlit: 'Figura sin alumbrado', noRecord: 'Sin registro' },
  under1: 'Menos del 1%', over99: 'Más del 99%',
  noLighting: 'No se pudo cargar el alumbrado.',
  shortOnly: 'solo tramos cortos', none: 'nada',
  barName: kinds => `La caminata de principio a fin. ${kinds}.`,
  stretch: (length, start) => `${length}, ${start ? `a ${start} del inicio` : 'desde el inicio'}`,
  inWords: { lit: 'con alumbrado registrado', unlit: 'figura sin alumbrado', noRecord: 'sin registro' },
  onStreet: (length, street) => `${length} en ${street}`,
  onPath: length => `${length} por un sendero`,
  byStreet: 'Calle por calle',
  paths: (length, atLeast) => `${atLeast ? 'Al menos ' : ''}${length} por senderos.`,
  noLightsHere: 'SafeRoute no tiene registros de alumbrado aquí.',
  noLightsWalk: 'No hay registro de alumbrado para esta caminata.',
  notDark: 'Sin registro no quiere decir oscuro.',
  recorded: (p, under) => `${under ? p : `Solo ${el(p)}`} de esta caminata tiene registro de alumbrado.`,
  longestUnlit: where => `Tramo más largo que figura sin alumbrado: ${where}.`,
  longestGap: where => `Tramo más largo sin registro: ${where}.`,
  lamps: uk => `Las luces registradas pueden estar tenues o apagadas${uk ? ', o apagarse de madrugada' : ' esta noche'}.`,
  onRecordMeans: '“Registrado” significa que, según OpenStreetMap, ahí hay alumbrado. “Sin registro” significa que nadie ha anotado si lo hay.',
  reportsHead: 'Delitos reportados',
  noun: {
    reports: ['reporte', 'reportes'],
    majorCrimeReports: ['reporte de delito grave', 'reportes de delitos graves'],
    prosecutorReports: ['denuncia ante la fiscalía (FGJ)', 'denuncias ante la fiscalía (FGJ)'],
  },
  noReports: 'No se pudieron cargar los reportes.',
  near: feet => `a menos de 150 m${feet ? ' (500 pies)' : ''}`,
  noSupply: (who, all) => `${all ? '' : 'Parte de esta caminata casi no tiene cifras de la policía. '}${who || 'La policía de ahí'} casi no publica reportes por calle, ${NO_COUNT} ${NOT_NOTHING}`,
  hidden: {
    monthOnly: () => `Aquí la policía publica solo el mes de cada reporte, ${NO_COUNT}`,
    dateOnly: o => `${o.agency} publica fechas, no horas, ${NO_COUNT}`,
    filedTime: o => `${o.agency} publica cuándo se presentó el reporte, no cuándo ocurrió, ${NO_COUNT}`,
    withheld: () => 'La policía de Vancouver no publica la hora de los delitos contra personas. Una cifra nocturna dejaría fuera las agresiones, así que no la hay.',
    callTime: o => `${upper1(o.city)} publica llamadas al 911, no reportes confirmados, ${NO_COUNT}`,
    notUsed: () => `SafeRoute aún no usa las horas de esta ciudad, ${NO_COUNT}`,
    shortWindow: ({ weeks, city }) => `SafeRoute tiene ${weeks == null ? 'menos de tres meses' : weeks < 1 ? 'menos de una semana' : `solo ${weeks} semana${weeks === 1 ? '' : 's'}`} de reportes ${de(city)}, así que aún no hay cifra nocturna.`,
  },
  hiddenOther: 'Aquí no hay cifra nocturna.',
  month1: (n, count, near, month) => `${n ? `${count} reporte${n === 1 ? '' : 's'} ${near} en ${month}.` : `Sin reportes ${near} en ${month}. Eso no significa que sea seguro.`} La policía no publica las horas.`,
  noPosition: 'Algunos reportes de aquí no tienen ubicación y no se cuentan.',
  noneNear: (noun, near, dates) => `Sin ${noun[1]} ${near}, ${dates}. Eso no significa que sea seguro.`,
  allUntimed: (of, noun, near, dates, evening) => `${of} ${near}, ${dates}. ${/^1 /.test(of) ? 'No' : she(noun) ? 'Ninguna' : 'Ninguno'} tiene hora registrada, así que no hay cifra ${evening ? 'del anochecer' : 'nocturna'}.`,
  counted: ({ n, count, of, noun, near, dates, evening, sent }) => {
    const span = evening ? 'entre la puesta del sol y las 10 p.m.' : 'entre las 10 p.m. y las 5 a.m.', none = she(noun) ? 'inguna' : 'inguno';
    if (sent) return n === 0 ? `No se envió a la policía a n${none} de ${of} ${near} ${span}, ${dates}. ${NOT_NOTHING}` : `Se envió a la policía a ${count} de ${of} ${near} ${span}, ${dates}.`;
    return n === 0 ? `N${none} de ${of} ${near} tiene hora ${span}, ${dates}. ${NOT_NOTHING}` : `${count} de ${of} ${near} ${n === 1 ? 'tiene' : 'tienen'} hora ${span}, ${dates}.`;
  },
  notThisHour: time => `No es una cifra para ${las(time)}`,
  untimed: (n, count) => `${count} sin hora registrada.`,
  notRisk: 'Cuenta reportes, no riesgo. En las calles concurridas se reporta más, y una cifra baja no garantiza nada.',
  tooFew: (city, name) => `Estas horas son ${el(city)} de los reportes con hora en ${name}. Hay muy pocos reportes cerca de esta caminata para comparar.`,
  cityShare: (here, city, name, verdict) => `Estas horas son ${el(here)} de los reportes con hora aquí y ${el(city)} en ${name}: ${verdict}.`,
  verdict: { near: 'más o menos lo mismo', same: 'dentro de lo habitual en la ciudad', larger: 'una proporción mayor de lo habitual', smaller: 'una proporción menor de lo habitual' },
  smallerNote: 'Una proporción menor no significa menos reportes ni menos riesgo.',
  shareOfTimed: (p, timed, noun) => `${upper1(el(p))} de ${she(noun) ? 'las' : 'los'} ${timed} ${noun[1]} con hora registrada.`,
  sentTimes: 'Filadelfia publica cuándo se envió a la policía, no cuándo ocurrió.',
  sunsetEach: 'La puesta del sol es la del día de cada reporte.',
  startOfWindow: 'Si no se sabe la hora exacta, esta ciudad da el inicio del periodo en que pudo ocurrir, así que algunos pudieron ocurrir más tarde de lo que se cuenta aquí.',
  kind: {
    'violent-crime': 'Violencia', 'sexual-offences': 'Delitos sexuales', 'robbery': 'Robo con violencia', 'possession-of-weapons': 'Armas', 'burglary': 'Robo a casa o negocio',
    'criminal-damage-arson': 'Daños e incendio provocado', 'public-order': 'Orden público', 'theft-from-the-person': 'Hurto a personas', 'drugs': 'Drogas',
    'anti-social-behaviour': 'Conducta antisocial', 'vehicle-crime': 'Delitos contra vehículos', 'other-theft': 'Otros robos', 'other-crime': 'Otros', 'shoplifting': 'Hurto en tiendas',
    'bicycle-theft': 'Robo de bicicletas', 'miscellaneous-incidents': 'Varios',
  },
  kindUS: {},
  kindUK: { 'violent-crime': 'Violencia y delitos sexuales' },
  kindsHead: 'Tipos de reporte, a cualquier hora:',
  kindsNote: 'Un tipo que no aparece también puede ocurrir aquí.',
  details: 'Detalles',
  footnote: 'Es información, no una garantía. El camino real puede ser distinto del mapa.',
  lightingCredit: (osm, odbl) => `Alumbrado: © ${osm('colaboradores de OpenStreetMap')} (${odbl})`,
  source: s => `Reportes: ${s}`, licence: 'licencia',
  help: (call, n) => `<b>¿Estás en peligro?</b> ${n ? `Llama al ${call(n)}` : `Llama al ${call('911')} en EE. UU., Canadá y México, o al ${call('999')} en el Reino Unido`}. `
    + '<b>¿Alguien te sigue?</b> Ve a donde haya gente, como una tienda abierta, y quédate ahí. No vayas a tu casa.',
  from: 'De', to: 'A',
  mapLoading: 'Cargando el mapa…', mapPart: 'Parte del mapa no se cargó.',
  mapPlain: 'Esta caminata, sin mostrar el alumbrado', mapOthers: 'Otras caminatas',
  searchDown: 'La búsqueda no funciona. Inténtalo en un momento.',
  noPlaces: q => `No encontramos “${q}”. Prueba con una calle, un código postal o un barrio.`,
  results: (n, first, keys) => `${n} resultado${n === 1 ? '' : 's'}. El primero es ${first}.${keys ? ' Elige con las flechas arriba y abajo, y pulsa Enter.' : ''}`,
  yourEnd: 'tu destino', yourStart: 'tu inicio',
  noLocation: 'No se pudo obtener tu ubicación. Permítela en tu navegador o busca un lugar.',
  fromLocation: 'Sales de tu ubicación.',
  swappedAsk: 'Invertido. Pulsa Ver caminata para la vuelta.', swapped: 'Inicio y final invertidos.',
  pickFor: end => `Elige de la lista un lugar para “${end}”.`, addFor: end => `Pon un lugar en “${end}”.`,
  shown: 'Ya estás viendo esta caminata.',
  working: 'Calculando la caminata…',
  found: (n, first) => `${n === 1 ? 'Una caminata' : `${n} caminatas`}. ${first}`,
  stale: time => `No se pudo actualizar. Esta caminata es ${time ? `de ${las(time)}` : 'de antes.'}`,
  places: {
    kind: { transit: 'Transporte', shop: 'Tienda', restaurant: 'Comida y bebida' },
    ft: 'pies',
    ways: ['norte', 'noreste', 'este', 'sureste', 'sur', 'suroeste', 'oeste', 'noroeste'],
    away: (dist, way, label) => `A ${dist} al ${way} ${de(label)}`,
    first: n => `El primero de ${n} con este nombre`, firstOne: 'el primero',
  },
};

export const WORDS = { en, es };
