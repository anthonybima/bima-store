// Turns the ERP "fits" text of every item into a car list: public-shop/data/cars.json.
// Run: npm run cars (after a new catalog.json). Years come only from the text; nothing is guessed.
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const MAKE = { TYT: 'Toyota', TOYOTA: 'Toyota', MIT: 'Mitsubishi', MITSUBISHI: 'Mitsubishi', SZK: 'Suzuki', SUZUKI: 'Suzuki', DHS: 'Daihatsu', DAIHATSU: 'Daihatsu', HON: 'Honda', HONDA: 'Honda', ISZ: 'Isuzu', ISUZU: 'Isuzu', NISN: 'Nissan', NISSAN: 'Nissan', HYU: 'Hyundai', HYUNDAI: 'Hyundai', MZD: 'Mazda', MAZDA: 'Mazda', HINO: 'Hino', FORD: 'Ford', KIA: 'Kia', CHEV: 'Chevrolet', CHEVROLET: 'Chevrolet', DAT: 'Datsun', DATSUN: 'Datsun', TIMOR: 'Timor', DWO: 'Daewoo', DAEWOO: 'Daewoo', WULING: 'Wuling', BMW: 'BMW', MERCY: 'Mercedes-Benz', YAMAHA: 'Yamaha', YAHAMA: 'Yamaha', PROTON: 'Proton', PEUGEOT: 'Peugeot', SUBARU: 'Subaru', OPEL: 'Opel', HOLDEN: 'Holden', LEXUS: 'Lexus', DFSK: 'DFSK' };

// [make, kind (c car, t truck or bus, m motorcycle), {model: pattern}, only under this make?]. First match at a position wins, longest first.
const LIST = [
  ['Toyota', 'c', { Avanza: 'AVANZA', Veloz: 'VELOZ', Calya: 'CALYA', Agya: 'AGYA', Rush: 'RUSH', Fortuner: 'FORTUNER', Hilux: 'HI-?LUX', Hiace: 'HI-?ACE', Yaris: 'YARIS', Vios: 'VIOS|LIMO(?: TAXI)?', Soluna: 'SOLUNA', Starlet: '(?:COROLLA |CRLLA )?STARLET', 'Corolla Altis': '(?:COROLLA |CRLLA )?ALTIS', Corolla: 'COROLLA|CRLLA|KE-?[2-7]0', Corona: 'CORONA|CRNA', Camry: 'CAMRY', Harrier: 'HARRIER', Alphard: 'ALPHARD', Vellfire: 'VELLFIRE', Voxy: 'VOXY', Noah: 'NOAH', Sienta: 'SIENTA', Wish: 'WISH', Previa: 'PREVIA', Estima: 'ESTIMA', Kluger: 'KLUGG?ER', Etios: 'ETIOS(?: VALCO)?', Raize: 'RAIZE', RAV4: 'RAV[ -]?4', 'Land Cruiser Prado': '(?:LAND ?CRUISER )?PRADO', 'Land Cruiser': 'LAND ?CRUISER|JEEP(?= (?:[12]F|FJ|HARDTOP|BJ|LAND))|FJ-?[4-6][05]', Crown: 'CROWN', Cressida: 'CRESSIDA', Celica: 'CELICA', NAV1: 'NAV-?1', 'Kijang Innova': '(?:KIJANG )?INNOVA', Kijang: 'KIJANG|KF-?[1-8]0' }],
  ['Toyota', 'c', { Kijang: '[3457]K|KF ?[1-8]0', 'Land Cruiser': '[12]F|BJ-?\\d\\d|LAND(?: TURBO)?(?: VX)?' }, 1],
  ['Toyota', 't', { Dynasaurus: 'DYNASAURUS|DYNASOURUS', 'Dyna Rino': '(?:DYNA )?R[IY]NO', Dyna: 'DYNA|BU-?\\d\\d' }],
  ['Daihatsu', 'c', { Xenia: 'XENIA', Sigra: 'SIGRA', Ayla: 'AYLA', Terios: 'TERIOS', 'Gran Max': 'GRAND? ?MAX', Luxio: 'LUXIO', Sirion: 'SIRION', Taruna: 'TARUNA', Feroza: 'FERO[ZS]A', Espass: 'ESPASS', Ceria: 'CERIA', Taft: 'TAFT(?: ROCKY)?|F-?[567][0135](?= (?:GT|INDEP))', Rocky: 'ROCKY', Charade: 'CHARADE|CLASSY', 'Zebra / Hijet': 'HIJ(?:ET)?(?= |$|-)|ZEBRA' }],
  ['Daihatsu', 'c', { Espass: 'S-?9[12]', 'Zebra / Hijet': 'S-?(?:88|89|75|38|10P)', Taft: 'F-?[567][0135]' }, 1],
  ['Daihatsu', 't', { Delta: 'DELTA(?: V-?\\d\\d\\w?)?|V-?(?:22|58|83|99|116|119)H?' }],
  ['Mitsubishi', 'c', { 'Pajero Sport': 'PAJERO SPORT', Pajero: 'PAJERO', Xpander: 'E?XPANDER', Triton: '(?:L-?200 |STRADA )?TRITON', 'L-200 Strada': 'L-?200(?: STRADA)?|STRADA', 'L-300': 'L-?300', 'T-120 SS': 'T-?120 ?SS', 'T-120': 'T-?120', 'L-100': '(?:MINICAB )?L-?100', Kuda: 'KUDA', Lancer: 'LANCER(?: DANGAN)?|CEDIA|(?:LI-)?DANGAN', Galant: 'GALANT', Eterna: 'ETERNA', Outlander: 'OUTLANDER', Grandis: 'GRANDIS', Mirage: 'MIRAGE', Delica: 'DELICA', Jetstar: 'JETSTAR' }],
  ['Mitsubishi', 't', { 'Colt T-200': 'T-?200', 'Colt T-210': 'T-?210', 'Fuso PS-190': '(?:FUSO )?PS-?190', 'Fuso Ganjo PS-220': '(?:FUSO )?(?:GAN[JZ]O )?PS-?220(?: GAN[JZ]O)?', 'Colt Diesel PS-100': '(?:CAN(?:TER)? )?PS-?100', 'Colt Diesel PS-110': '(?:CAN(?:TER)? )?PS-?110', 'Colt Diesel PS-120': '(?:CAN(?:TER)? )?PS-?120', 'Colt Diesel PS-125': '(?:CAN(?:TER)? )?PS-?125', 'Colt Diesel PS-135': '(?:CAN(?:TER)? )?PS-?135', 'Colt Diesel PS-136': '(?:CAN(?:TER)? )?PS-?136', 'Canter FE': '(?:CAN(?:TER)? )?FE-?(?=\\d{2,3})|FE(?= |$)|CANTER', 'Fuso Fighter': '(?:FUSO )?FIGH(?:TER)?', Fuso: 'FUSO|FM-?(?:215|51[67])|FN-?62|T-?653|6D1[4-7]|6D22|8DC\\d' }],
  ['Suzuki', 'c', { 'Karimun Wagon R': '(?:KARIMUN )?WAGON ?R', 'Karimun Estilo': 'KARIMUN ESTILL?O', Karimun: 'KARIMUN', 'Grand Escudo XL-7': 'GRAND ESCUDO(?: XL-?7)?|ESCUDO XL-?7', 'XL-7': 'XL-?7(?: XL-?7)?', 'Grand Vitara': 'GRAND VITARA', Vitara: 'VITARA', Escudo: 'ESCUDO|SIDEKICK', APV: 'APV', Ertiga: 'ERTIGA', Esteem: 'ESTEEM|AMENITY', Baleno: 'BALENO', Swift: 'SWIFT', Aerio: 'AERIO', Splash: 'SPLASH', Ignis: 'IGNIS', SX4: 'SX-?4', Forsa: 'FORSA', 'Jimny / Katana': 'JIMN?Y?(?= (?:KATANA|LJ|SJ|CARIB))|JIMNY|KATANA|LJ-?80|SJ-?41[03]', 'S-Presso': 'S-?PRESSO', Every: 'EVERY', 'Mega Carry': 'MEGA CARRY', 'New Carry 2019': 'NEW CARRY(?: AEV-?415)?|AEV-?415', 'Carry Futura': '(?:CARRY )?FUTURA', 'Carry ST-100 / Extra': 'ST-?100(?: CARRY)?(?: EXTRA)?|CARRY EXTRA', 'Carry ST-20': 'ST-?20', Carry: 'CARRY' }],
  ['Honda', 'c', { 'CR-V': 'CR-?V', 'HR-V': 'HR-?V', 'BR-V': 'BR-?V', 'WR-V': 'WR-?V', Jazz: 'JAZZ|FIT(?= |$)', Brio: 'BRIO', Mobilio: 'MOBILIO', Freed: 'FREED', Stream: 'STREAM', Odyssey: 'ODYSS?EY', 'City Z': 'CITY[ -]?Z', City: 'CITY(?! 201\\d-ON\\w)', 'Grand Civic': 'GRAND CIVIC', 'Civic Wonder': '(?:CIVIC )?WONDER', 'Civic Genio': '(?:CIVIC )?GENIO', 'Civic Ferio': '(?:CIVIC )?FERIO', 'Civic Estilo': '(?:CIVIC )?ESTILL?O', 'Civic Nouva': '(?:CIVIC )?NOUVA', 'Civic Excellent': '(?:CIVIC )?EXCELL?ENT', Civic: 'CIVIC', 'Accord Maestro': '(?:ACCORD )?MAESTRO', 'Accord Prestige': '(?:ACCORD )?PRESTIGE', 'Accord Cielo': '(?:ACCORD )?CIELO', Accord: 'ACCORD|ACC(?= )' }],
  ['Isuzu', 'c', { Panther: 'PANTHER|PTH(?= )', 'D-Max': 'D-?MAX', 'MU-X': 'MU-?X', Traga: 'TRAGA', Trooper: 'TROO?PP?ER', Bighorn: 'BIGHORN', 'Pick Up KBD': '(?:CHEV\\.? )?(?:LUV )?KBD(?:-?\\d\\d)?', 'Pick Up KAD': 'KAD(?:-?\\d\\d)?' }],
  ['Isuzu', 't', { 'Elf NKR': '(?:ELF )?NKR', 'Elf NHR': '(?:ELF )?NHR', 'Elf NMR': '(?:ELF )?NMR', 'Elf NLR': '(?:ELF )?NLR', 'Elf NQR': '(?:ELF )?NQR', Elf: 'ELF', TLD: 'TLD', Giga: 'GIGA', Bison: 'BISON' }],
  ['Nissan', 'c', { 'Grand Livina': 'GRAND LIVINA', Livina: 'LIVINA', March: 'MARCH', Terano: 'TERRANO|TERANO', 'X-Trail': 'X-?TRAIL', Evalia: 'EVALIA', Serena: 'SERENA', Juke: 'JUKE', Latio: 'LATIO', 'Navara / Frontier': 'NAVARA|FRONTIER', Murano: 'MURANO', Teana: 'TEANA', Elgrand: 'ELGRAND', Terra: 'TERRA', Sunny: 'SUNNY', Almera: 'ALMERA', Altima: 'ALTIMA', Magnite: 'MAGNITE', Kicks: 'KICKS' }],
  ['Nissan', 't', { 'UD Truck': '(?:UD )?C(?:K|W)A?-?(?:\\d\\d|[AB])(?: UD)?|UD(?= |$)|R[DF]-?(?:8|10)|PE-?6|FE-?6(?=$| )' }],
  ['Hyundai', 'c', { Atoz: 'ATOZ', Accent: 'ACCENT', Getz: 'GETZ', Verna: 'VERNA', Trajet: 'TRAJET', 'Grand Avega': 'GRAND AVEGA', Avega: 'AVEGA', Elantra: 'ELANTRA', Matrix: 'MATRIX', 'H-1 / Starex': 'H-?1(?: GRAND)?(?: STAREX)?(?= |$)|STAREX', 'Grace H-100': 'GRACE(?: H-?100)?|H-?100', 'Santa Fe': 'SANTA ?FE', Sonata: 'SONATA', Cakra: 'CAKRA', i10: '(?:GRAND )?I-?10(?= |$)', i20: '(?:GRAND )?I-?20(?= |$)', Excel: 'EXCEL(?!L)', Creta: 'CRETA', Stargazer: 'STARGAZER', Tucson: 'TUCSON|TUSCON', Palisade: 'PALISADE' }],
  ['Kia', 'c', { Picanto: 'PICANTO', Visto: 'VISTO', Pregio: 'PREGIO', Travello: 'TRAVELL?O', 'Carnival / Sedona': 'CARNIVAL|SEDONA', Carens: 'CARENS', Rio: 'RIO(?: PRIDE)?(?= |$)', Sportage: 'SPORTAGE', Shuma: 'SHUMA', Cerato: 'CERATO', Optima: 'OPTIMA', 'Big Up': 'BIG UP', 'K-2700': 'K-?2700', Sephia: 'SEPHIA', Sonet: 'SONET', Seltos: 'SELTOS' }],
  ['Mazda', 'c', { 'CX-3': 'CX-?3(?!0)', 'CX-30': 'CX-?30', 'CX-5': 'CX-?5', 'CX-7': 'CX-?7', 'CX-8': 'CX-?8', 'CX-9': 'CX-?9', 'BT-50': 'BT-?50', Biante: 'BIANTE', Tribute: 'TRIBUTE', Interplay: 'INTERPLAY', 'VX-1': 'VX-?1', Lantis: 'LANTIS', Astina: 'ASTINA', Cronos: 'CRONOS', Familia: 'FAMILIA', 'MR-90 / Vantrend': 'MR-?90(?: VANTREND)?|VANTREND', '626 / Capella': '626(?: CAPELLA)?|CAPELLA(?: 616)?', 323: '323' }],
  ['Mazda', 'c', { 'Mazda 2': '2(?= |$)', 'Mazda 3': '3(?= |$)', 'Mazda 5': '5(?= |$)', 'Mazda 6': '6(?= |$)', 'Mazda 8': '8(?= |$)', 808: '808', 'E2000': 'E-?2000|E(?=$)' }, 2],
  ['Hino', 't', { Dutro: 'DUTRO', Lohan: 'LOU? ?HAN', Jumbo: 'JUMBO' }],
  ['Hino', 't', { Ranger: 'RANGER', 'FM / FL / FG / SG': '(?:FM|FLE?|FG|SG|FF|FC|FB)(?:-?\\d{3})', 'Bus RK / AK / RG': '(?:RKZ?|AK|RG)(?=-| |$)', 'Mesin EH / EM / H07 / J08': 'E[HMK]-?\\d00|H[O0]7\\w?|J08\\w?' }, 1],
  ['Ford', 'c', { Laser: 'LASER', Everest: 'EVEREST', Fiesta: 'FIESTA', Escape: 'ESCAPE', EcoSport: 'ECO-?SPORT', Focus: 'FOCUS', Telstar: 'TELSTAR' }],
  ['Ford', 'c', { Ranger: 'RANGER(?: TDCI)?' }, 1],
  ['Chevrolet', 'c', { Spin: 'SPIN', Spark: 'SPARK', Aveo: 'AVEO', Captiva: 'CAPTIVA', Optra: 'OPTRA', Colorado: 'COLORADO', Lova: 'LOVA', Kalos: 'KALOS', Trax: 'TRAX', Cruze: 'CRUZE', Trailblazer: 'TRAIL ?BLAZER', Orlando: 'ORLANDO', Blazer: '(?:OPEL )?BLAZER', Zafira: 'ZAFIRA' }],
  ['Datsun', 'c', { 'Go / Go+': 'GO(?:\\+| PANCA)?(?= |$)', 620: '620', '160J / 160Y': '160[JY]', '120Y': '120Y', '520 / 521': '52[01]' }, 1],
  ['Timor', 'c', { 'S515 DOHC': '(?:S515 )?DOHC', 'S515 SOHC': '(?:S515 )?SOHC' }, 1],
  ['Daewoo', 'c', { Matiz: 'MATIZ', Nexia: 'NEXIA', Espero: 'ESPERO', Lanos: 'LANOS' }],
  ['Wuling', 'c', { Cortez: 'CORTEZ', Confero: 'CONFERO', Almaz: 'ALMAZ', Formo: 'FORMO', 'Air EV': 'AIR ?EV', Alvez: 'ALVEZ' }],
  ['Proton', 'c', { Exora: 'EXORA', Saga: '(?<=PROTON )SAGA', Savvy: 'SAVVY', Persona: 'PERSONA' }],
  ['Subaru', 'c', { Forester: 'FORESTER', XV: '(?<=SUBARU )XV' }], ['Holden', 'c', { Gemini: 'GEMINI' }],
  ['Yamaha', 'm', { Mio: 'MIO', NMAX: 'N-?MAX', Aerox: 'AEROX', Lexi: 'LEXI', Jupiter: 'JUPITER', Vixion: 'VIXION' }],
  ['Honda', 'm', { PCX: 'PCX', Beat: 'BEAT', Vario: 'VARIO', 'GL / Mega Pro': 'GL[ -]?PRO|MEGA ?PRO' }],
  ['Kawasaki', 'm', { Ninja: 'NINJA' }], ['Suzuki', 'm', { Shogun: 'SHOGUN', Satria: 'SATRIA', Smash: 'SMASH' }],
];
export const MODELS = [], RULES = [];
for (const [make, kind, set, only] of LIST) for (const [name, pattern] of Object.entries(set)) {
  let m = MODELS.findIndex(x => x[0] === make && x[1] === name); if (m < 0) m = MODELS.push([make, name, kind]) - 1;
  RULES.push({ m, make, only, re: new RegExp(`(?<![A-Z0-9])(?:${pattern})(?![A-Z])`, 'g') });
}

const full = y => y > 99 ? y : y > 50 ? 1900 + y : 2000 + y, NOW = 2027, OPEN = 9999;
const YEARS = [
  [/(?<!\d)((?:19[5-9]|20[0-2])\d)\s*[-–]?\s*(?:ON|UP|NOW|SEKARANG)(?![A-Z]{2} )/g, m => [+m[1], OPEN]],
  [/(?<!\d)((?:19[5-9]|20[0-2])\d)\s*[-–]\s*((?:19[5-9]|20[0-2])\d|\d\d)(?!\d)/g, m => [+m[1], full(+m[2])]],
  [/(?<![\w.-])(\d\d)\s*[-–]?\s*ON(?![A-Z])/g, m => [full(+m[1]), OPEN]],
  [/(?<![\w.-])(\d\d)\s*[-–]\s*(\d\d)(?![\w.])/g, m => [full(+m[1]), full(+m[2])]],
  [/(?<!\d)((?:19[5-9]|20[0-2])\d)(?!\d)/g, m => [+m[1], +m[1]]],
];
/** Takes the years out of a text: {ranges: [[from, to]], rest}. */
export function years(text, bare) {
  const ranges = []; let rest = text;
  for (const [re, read] of bare ? [...YEARS, [/(?<![\w.-])([7-9]\d|0\d)$/g, m => [full(+m[1]), full(+m[1])]]] : YEARS) rest = rest.replace(re, (...a) => {
    const [from, to] = read(a); if (from > NOW || to < from || (to > NOW && to !== OPEN)) return a[0]; ranges.push([from, to]); return ' ' });
  return { ranges, rest: rest.replace(/\s+/g, ' ').trim() };
}

const LEAD = /(?:^|\s)((?:ALL|GRAND|NEW|OLD|NEO|ALLNEW)(?:\s(?:NEW|OLD))?)$/;
/** ERP text -> [[model, from, to, note]]; from 0 = no year stated. */
export function parse(app) {
  const out = []; let make = '', last = [];
  const text = app.toUpperCase().replace(/\bRH\/LH\b|\bLH\/RH\b|\bR\/L\b/g, 'RH-LH').replace(/\s+/g, ' ');
  for (let seg of text.split(/[/,+](?![^(]*\))/)) {
    seg = seg.trim(); const w = seg.split(' ')[0]; if (MAKE[w]) { make = MAKE[w] }
    const body = MAKE[w] && !/^(PROTON|SUBARU)$/.test(w) ? seg.slice(w.length).trim() : seg, hits = [];
    for (const r of RULES) { if (r.only && r.make !== make) continue; r.re.lastIndex = 0;
      for (let h; (h = r.re.exec(body));) { if (r.only === 2 && h.index > 0) break; hits.push({ m: r.m, a: h.index, b: h.index + h[0].length }) } }
    hits.sort((x, y) => x.a - y.a || y.b - x.b); const best = []; for (const h of hits) if (!best.length || h.a >= best.at(-1).b) best.push(h);
    // "TAFT F-73": two names of one model side by side are one mention
    for (let k = best.length - 1; k > 0; k--) if (best[k].m === best[k - 1].m && !body.slice(best[k - 1].b, best[k].a).trim()) { best[k - 1].b = best[k].b; best[k - 1].code = body.slice(best[k].a, best[k].b); best.splice(k, 1) }
    if (!best.length) { // "CRV 2003-2007/2010": a bare year belongs to the model before it
      const y = years(body); if (y.ranges.length && !y.rest && last.length) for (const [from, to] of y.ranges) out.push([last[0], from, to, last[3]]); continue }
    best.forEach((h, k) => {
      const before = body.slice(k ? best[k - 1].b : 0, h.a).trim(), lead = LEAD.exec(before)?.[1] || '', tail = body.slice(h.b, best[k + 1]?.a).replace(k + 1 < best.length ? LEAD : /$^/, '');
      const kind = MODELS[h.m][2], own = h.code || body.slice(h.a, h.b);
      const y = years(tail.trim(), kind === 'c'), note = [lead, /^(KF|KE|FJ|BJ|S|F|V|BU|ST|SJ|LJ|C[KW]|R[DF]|KBD|KAD|FM|FL|FG|SG|6D|8D|RD|TX)-?\d/.test(own) && !MODELS[h.m][1].toUpperCase().endsWith(own) ? own : /^[3457]K$|^[12]F$/.test(own) ? own : '', y.rest].filter(Boolean).join(' ').replace(/[()]/g, ' ').replace(/^[-. ]+|[-. ]+$/g, '').replace(/\s+/g, ' ').slice(0, 40);
      for (const [from, to] of y.ranges.length ? y.ranges : [[0, 0]]) { last = [h.m, from, to, note]; out.push(last) } });
  }
  const seen = new Set(); return out.filter(f => { const k = f.join('|'); return seen.has(k) ? false : seen.add(k) });
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const at = f => new URL('../public-shop/data/' + f, import.meta.url), items = JSON.parse(readFileSync(at('catalog.json'), 'utf8'));
  const notes = [''], ix = new Map([['', 0]]), fits = {}, used = new Map(); let all = 0;
  for (const r of items) { const F = parse(r[5] || ''); if (!F.length) continue; all++;
    fits[r[0]] = F.flatMap(([m, a, b, n]) => { if (!ix.has(n)) ix.set(n, notes.push(n) - 1); used.set(m, (used.get(m) || 0) + 1); return [m, a, b, ix.get(n)] }) }
  writeFileSync(at('cars.json'), JSON.stringify({ models: MODELS, notes, fits }));
  console.log(`${all} of ${items.length} items have a car list, ${used.size} of ${MODELS.length} models used, ${notes.length} notes`);
}
