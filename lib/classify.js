// Category, illustration and car makes of an item new to the catalogue (the rules the catalogue was built with).
const rules = (list) => list.map(([key, pattern]) => [key, new RegExp(pattern)]);
const CAT = rules([ // on the type; first match wins
  ['seal', '\\bSEAL|O.?RING|ORING(?!.*BEARING)'],
  ['metal', 'MAIN BRG|C/ROD BRG|TRUST BRG|THRUST|CHAMSHAFT|METAL |B/BUSH'],
  ['clutch', 'CLUTCH|KOPLING|\\bCM\\b|\\bCO\\b|FAN CLUTCH'],
  ['brake', 'BRAKE|\\bREM\\b|W/CYL|BMC|TMC|KALIPER|CALIPER|BOOSTER|\\bABS\\b|TROMOL|CAKRAM'],
  ['gear', 'CV JOINT|KOKEL|CROSS JOINT(?!.*STEER)|KOPEL|YOKE|DRIVE SHAFT|GEAR|SYNCH|GARDAN|FLANGE|SPIDER|SPLINE|PINION|TRANS|HUB & SLEEVE|MAINSHAFT|AS RODA|CROSS ROD|AXLE|VERSNELENG(?!.*LAKER)'],
  ['bearing', 'LAKER|BEARING|PILLOW|ROCES|\\bNAP\\b|WHEEL HUB|HUB BOLT|HOUSING NUT'],
  ['piston', 'PISTON|LINER|CON ROD|STANG SEKER|CRANKSHAFT|OIL PUMP|TURBO|RING SEKER|BOSH PEN'],
  ['valve', 'VALVE|KLEP|PACKING|GASKET|TIMING|TAPPET|ROCKER|PUSH ROD|CHAIN|CAMSHAFT|ENGINE MOUNT'],
  ['susp', 'TIE ROD|RACK END|BALL JOINT|STABIL|ARM\\b|ARM ASSY|DRAG LINK|STEER|IDLER|PITMAN|BUSH|SHOCK|KING PIN|SUPPORT|SPRING|KNUCKLE|SPINDLE|SECTOR|MOUNTING|BARKIT|SHAFT'],
  ['cool', 'WATER PUMP|BELT|RADIATOR|THERMOSTAT|FUEL|CARB|BENSIN|SOLAR|TENSIONER|SPUYER|FEED PUMP|NOZZLE|TANK|INJECT|PULLY|COOLING FAN|COOLANT|MOTOR FAN|VACUM(?!.*DIST)'],
  ['elec', 'STARTER|ALTERNATOR|REGULATOR(?!.*W/)|IGNIT|COIL|SWITCH|DISTRIBUTOR|DELCO|RELAY|FLASHER|FUSE|RECTIFIER|SENSOR|BUSI|PLUG|BULB|LAMP|AMPERE|ARMATURE|WIRE|KABEL BINTIK|HORN|KLAKSON|BLOWER|PLATINA|MOTOR|BRUSH|BENDIK|HOLDER|DIODE|CONDENSOR|CDI|BEAM|SOLENOID|MAGNETIC|ACTUATOR'],
  ['body', 'FILTER|SARINGAN|CABLE|KABEL|DOOR|WIPER|W/REG|HANDLE|WINDOW|LOCK|CAP|KEY|FOOT|DONGKRAK|JACK|COVER'],
]);
const ILL = rules([
  ['pillow', 'PILLOW'], ['oring', 'O.?RING|ORING KIT'], ['oilseal', '\\bSEAL'], ['thrust', 'TRUST BRG|THRUST'], ['metal', 'MAIN BRG|C/ROD BRG|CHAMSHAFT|METAL |B/BUSH'],
  ['release', 'DRIG|CLUTCH BEARING'], ['clutchdisc', 'CLUTCH DISC'], ['clutchcover', 'CLUTCH COVER|MATAHARI'], ['cm', '^CM ASSY'], ['co', '^CO ASSY'],
  ['brakepad', 'BRAKE PAD'], ['shoe', 'BRAKE SHOE|TROMOL'], ['rotor', 'DISC BRAKE|ROTOR$'], ['wcyl', 'W/CYL ASSY'], ['caliper', 'CALIPER ASSY'], ['calpiston', 'PISTON CALIPER'], ['booster', 'BOOSTER ASSY'], ['bmc', '^BMC'],
  ['cvboot', 'CV JOINT BOOT'], ['cvouter', 'CV JOINT OUTER'], ['cvinner', 'CV JOINT INNER'], ['driveshaft', 'DRIVE SHAFT'], ['ujoint', 'CROSS JOINT(?!.*STEER)'], ['tripod', 'TRIPOD'],
  ['hub', '\\bNAP\\b'], ['taper', 'CONES|KANCINGAN|LAKER RODA DEPAN (LUAR|DALAM)|LAKER RODA BELAKANG (LUAR|DALAM)|GARDAN|PINION(?=.*LAKER)|LAKER PINION'], ['tensioner', 'TENSIONER|IDLER.*PULL|PULLY.*IDLER|ROCKER PULL'], ['needle', 'NEEDLE BEAR'], ['ball', 'LAKER|BEARING'],
  ['pistonring', 'PISTON RING'], ['piston', 'PISTON ASSY'], ['liner', '^LINER'], ['conrod', 'CON ROD|STANG SEKER'],
  ['waterpump', 'WATER PUMP'], ['belt', '^TIMING BELT|^V.?BELT'], ['fuelpump', 'FUEL PUMP'], ['gasket', 'PACKING|GASKET'],
  ['lowerarm', '(LOWER|UPPER) ARM(?!.*BALL)|^UPPER ARM'], ['balljoint', 'BALL JOINT'], ['rackend', 'RACK END'], ['tierod', 'TIE ROD'], ['stablink', 'STABILIZER LINK'], ['draglink', 'DRAG LINK|CROSS ROD'], ['steerboot', 'STEERING BOOT'], ['bushing', '^BUSH|BUSHING'],
  ['starter', 'STARTER ASSY'], ['alternator', '^ALTERNATOR ASSY'], ['coil', 'IGNITION COIL'], ['regulator', '^IC REG'], ['rectifier', 'RECTIFIER'], ['stator', 'STATOR'], ['brush', '^KUL |HOLDER STARTER|HOLDER\\+'],
  ['element', 'FILTER FUEL|FUEL FILTER'], ['oilfilter', 'FILTER OLI|OIL FILTER'],
]);
const MK = rules([['Toyota', '\\b(TYT|TOYOTA)'], ['Mitsubishi', '\\bMIT\\b|MITSUBISHI'], ['Suzuki', '\\bSZK|SUZUKI'], ['Honda', '\\bHON(DA)?\\b'], ['Daihatsu', '\\bDHS'], ['Isuzu', '\\bISZ|ISUZU'], ['Nissan', '\\bNISN|NISSAN|DATSUN|\\bDAT\\b'], ['Hyundai', '\\bHYU'], ['Hino', '\\bHINO'], ['Mazda', '\\bMZD|MAZDA'], ['Ford', '\\bFORD'], ['Kia', '\\bKIA'], ['Chevrolet', '\\bCHEV|OPEL'], ['Wuling', 'WULING'], ['Yamaha', 'YAMAHA|YAHAMA']]);
const first = (list, text) => list.find(([, re]) => re.test(text))?.[0];

/** Text on one line, without control characters. */
export const clean = (value) => String(value ?? '').replace(/[\s\x00-\x1f\x7f-\x9f]+/g, ' ').trim();

export const cat = (type) =>
  /^(LAKER|NEEDLE BEARING|TRIPOD|CENTER BEARING|CONES)/.test(type) && !type.includes('KOPLING') ? 'bearing' : first(CAT, type) ?? 'body';
export const ill = (type) => first(ILL, type) ?? '';
/** One letter per car make named in the ERP text. */
export const makes = (app) => {
  const text = app.toUpperCase();
  return MK.map(([, re], n) => (re.test(text) ? String.fromCharCode(65 + n) : '')).join('');
};
