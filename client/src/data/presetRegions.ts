export interface PresetRegion {
  id: string;
  name: string;
  category: 'mountains' | 'region';
  description: string;
  bbox: [number, number, number, number]; // [west, south, east, north] WGS84
  recommendedMaxZoom: 12 | 13 | 14;
}

export const PRESET_REGIONS: PresetRegion[] = [
  // Pasma górskie
  {
    id: 'tatry',
    name: 'Tatry (PL + SK)',
    category: 'mountains',
    description: 'Tatry Wysokie, Zachodnie i Bielskie, Zakopane, Popradzkie i Szczyrbskie Jezioro',
    bbox: [19.55, 49.08, 20.38, 49.33],
    recommendedMaxZoom: 14,
  },
  {
    id: 'beskid-slaski',
    name: 'Beskid Śląski',
    category: 'mountains',
    description: 'Skrzyczne, Barania Góra, Klimczok, Czantoria, Wisła, Szczyrk, Ustroń',
    bbox: [18.78, 49.49, 19.16, 49.83],
    recommendedMaxZoom: 14,
  },
  {
    id: 'beskid-zywiecki',
    name: 'Beskid Żywiecki',
    category: 'mountains',
    description: 'Babia Góra, Pilsko, Wielka Racza, Rycerzowa, Polica, Zawoja, Korbielów',
    bbox: [18.92, 49.37, 19.78, 49.72],
    recommendedMaxZoom: 14,
  },
  {
    id: 'beskid-maly',
    name: 'Beskid Mały',
    category: 'mountains',
    description: 'Czupel, Magurka Wilkowicka, Leskowiec, Żar, Międzybrodzie, Andrychów',
    bbox: [19.03, 49.7, 19.58, 49.89],
    recommendedMaxZoom: 14,
  },
  {
    id: 'beskid-wyspowy',
    name: 'Beskid Wyspowy',
    category: 'mountains',
    description: 'Mogielica, Ćwilin, Śnieżnica, Luboń Wielki, Mszana Dolna, Limanowa',
    bbox: [19.9, 49.56, 20.66, 49.83],
    recommendedMaxZoom: 13,
  },
  {
    id: 'gorce',
    name: 'Gorce',
    category: 'mountains',
    description: 'Turbacz, Lubań, Gorc, Kudłoń, Nowy Targ, Rabka-Zdrój, Ochotnica',
    bbox: [19.92, 49.43, 20.45, 49.64],
    recommendedMaxZoom: 14,
  },
  {
    id: 'pieniny',
    name: 'Pieniny',
    category: 'mountains',
    description: 'Trzy Korony, Sokolica, Wysoka, Przełom Dunajca, Szczawnica, Czorsztyn',
    bbox: [20.12, 49.36, 20.62, 49.47],
    recommendedMaxZoom: 14,
  },
  {
    id: 'beskid-sadecki',
    name: 'Beskid Sądecki',
    category: 'mountains',
    description: 'Radziejowa, Jaworzyna Krynicka, Przehyba, Rytro, Piwniczna, Krynica-Zdrój',
    bbox: [20.44, 49.29, 21.04, 49.6],
    recommendedMaxZoom: 14,
  },
  {
    id: 'bieszczady',
    name: 'Bieszczady',
    category: 'mountains',
    description: 'Tarnica, Halicz, Połoniny Wetlińska i Caryńska, Cisna, Wetlina, Solina',
    bbox: [22.1, 49.0, 22.9, 49.48],
    recommendedMaxZoom: 13,
  },
  {
    id: 'karkonosze',
    name: 'Karkonosze',
    category: 'mountains',
    description: 'Śnieżka, Szrenica, Wielki Szyszak, Karpacz, Szklarska Poręba, pasmo czeskie',
    bbox: [15.4, 50.66, 15.9, 50.87],
    recommendedMaxZoom: 14,
  },
  {
    id: 'gory-izerskie',
    name: 'Góry Izerskie',
    category: 'mountains',
    description: 'Wysoka Kopa, Stóg Izerski, Smrk, Hala Izerska, Jakuszyce, Świeradów-Zdrój',
    bbox: [15.08, 50.74, 15.54, 50.96],
    recommendedMaxZoom: 14,
  },
  {
    id: 'gory-stolowe',
    name: 'Góry Stołowe',
    category: 'mountains',
    description: 'Szczeliniec Wielki, Błędne Skały, Karłów, Kudowa-Zdrój, Radków',
    bbox: [16.16, 50.39, 16.56, 50.56],
    recommendedMaxZoom: 14,
  },
  {
    id: 'masyw-snieznika',
    name: 'Masyw Śnieżnika',
    category: 'mountains',
    description: 'Śnieżnik, Czarna Góra, Trójmorski Wierch, Międzygórze, Stronie Śląskie',
    bbox: [16.65, 50.1, 17.02, 50.34],
    recommendedMaxZoom: 14,
  },
  {
    id: 'gory-swietokrzyskie',
    name: 'Góry Świętokrzyskie',
    category: 'mountains',
    description: 'Łysica, Łysa Góra (Święty Krzyż), Święta Katarzyna, Nowa Słupia, Kielce',
    bbox: [20.42, 50.72, 21.3, 51.0],
    recommendedMaxZoom: 13,
  },

  // Województwa / regiony
  {
    id: 'woj-malopolskie',
    name: 'Małopolskie',
    category: 'region',
    description: 'Całe województwo małopolskie (Kraków, Tatry, Podhale, Beskidy, Pieniny)',
    bbox: [19.08, 49.16, 21.43, 50.53],
    recommendedMaxZoom: 12,
  },
  {
    id: 'woj-slaskie',
    name: 'Śląskie',
    category: 'region',
    description: 'Całe województwo śląskie (Beskid Śląski, Żywiecki, Jura, GOP)',
    bbox: [18.03, 49.39, 19.97, 51.1],
    recommendedMaxZoom: 12,
  },
  {
    id: 'woj-podkarpackie',
    name: 'Podkarpackie',
    category: 'region',
    description: 'Całe województwo podkarpackie (Bieszczady, Beskid Niski, Rzeszów)',
    bbox: [21.14, 49.0, 23.55, 50.82],
    recommendedMaxZoom: 12,
  },
  {
    id: 'woj-dolnoslaskie',
    name: 'Dolnośląskie',
    category: 'region',
    description: 'Całe województwo dolnośląskie (Sudety, Karkonosze, Kotlina Kłodzka, Wrocław)',
    bbox: [14.81, 50.09, 17.8, 51.81],
    recommendedMaxZoom: 12,
  },
  {
    id: 'woj-opolskie',
    name: 'Opolskie',
    category: 'region',
    description: 'Całe województwo opolskie (Góry Opawskie, Góra Św. Anny, Opole)',
    bbox: [16.9, 49.97, 18.7, 51.2],
    recommendedMaxZoom: 12,
  },
  {
    id: 'woj-swietokrzyskie',
    name: 'Świętokrzyskie',
    category: 'region',
    description: 'Całe województwo świętokrzyskie (Góry Świętokrzyskie, Ponidzie, Sandomierz)',
    bbox: [19.7, 50.18, 21.87, 51.34],
    recommendedMaxZoom: 12,
  },
];
