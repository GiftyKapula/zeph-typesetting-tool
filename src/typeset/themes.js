// Colour/typography/layout themes for the typesetter. Each book can use a
// different theme while sharing one engine. A theme becomes a Typst `#let T =
// (…)` dict that generic-template.typ reads for every colour, the font, and the
// `variant` (which switches the LAYOUT — classic vs modern — so books look
// genuinely different, not just recoloured).
//
// Add a new theme by copying one of these and changing the values — or, for a
// ZEPH house-style book (the English/Physics/Biology family), use zeph() below.

// Lighten a 6-hex colour toward white by `amt` (0..1) — used to derive soft box
// fills from a theme's palette so each book's boxes match its identity.
function tint(hex, amt) {
  const n = parseInt(hex, 16), r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
  const m = (v) => Math.round(v + (255 - v) * amt).toString(16).padStart(2, "0");
  return m(r) + m(g) + m(b);
}
// Factory for a ZEPH house-style theme (B5, serif header + sans body, graphic
// centred cover, roman→arabic front matter). `variant`: "series" = flat (English
// gospel — activities become headings, but table-wrapped boxes are kept);
// "science" = boxed. Box colours are derived from the palette so they're cohesive.
// EDUCATION-LEVEL RULE — the eyebrow at the top of every cover (and title page,
// and the secondary running header) is the school level, chosen by the book's
// grade/form. Always use exactly one of:
//   • "Secondary Education Advanced Level"  — Form 5-6
//   • "Secondary Education Ordinary Level"  — Form 1-4   (the default below)
//   • "Primary Education Level"             — Grade 1-6
// When adding a theme, pass the matching `level` (primary/A-level books must set it).
function zeph({ subject, variant = "series", motif = "atom",
               signature, primary, primary2, accent, cyan,
               level = "Secondary Education Ordinary Level",
               toctitle = "Table of Contents", tocUnitsOnly = false, coverStyle = "" }) {
  cyan = cyan || primary2;
  return {
    font: "Times New Roman", displayFont: "Segoe UI", bodyFont: "Arial",
    variant, paper: "iso-b5", ink: "1a1a1a", motif,
    tagline: "", tab: "Learner’s Book", toctitle,
    tocUnitsOnly, coverStyle,
    // `subject` feeds cover-synthesis; `eyebrow` is ALSO emitted to Typst (see
    // themeTypst()) so the science/title-page/back-cover renderers show the
    // right education level instead of assuming secondary.
    subject, eyebrow: level.toUpperCase(),
    hdrleft: level + " " + subject,
    hdrtab: "Learner’s Book",
    signature, primary, primary2, accent, cyan,
    rulec: tint(primary, 0.78), zebra: tint(primary, 0.93), yellow: "fff39a",
    act:  { fill: tint(primary, 0.9),  border: primary2, title: primary },
    ex:   { fill: tint(cyan, 0.9),     border: cyan,      title: primary },
    kp:   { fill: "fff3d9",            border: "d99a2e",  title: "8a5a12" },
    fact: { fill: "ece9f5",            border: "7a5fb0",  title: "493585" },
    asmt: { fill: "f6ece2",            border: "b6743c",  title: "7d4a1c" },
  };
}

// Factory for a CDC CURRICULUM SYLLABUS theme — a genuinely different book family
// from the B5 learner's books above: LANDSCAPE (A4), whose interior is one bordered
// 5-column matrix (TOPIC · SUB-TOPIC · SPECIFIC COMPETENCE · LEARNING/SUGGESTED
// ACTIVITIES · EXPECTED STANDARD) with a grey header row REPEATED on every page, and
// a two-panel spread cover (subject-colour field + a contrasting title band, ministry
// crest + CDC logo). Reverse-engineered from the 2024 CDC O-level syllabuses. The
// interior is BLACK & WHITE (`mono`) — only the covers carry `signature`.
function syllabus({ subject, level = "Secondary Education Ordinary Level", year = 2024,
                    signature, band = "ffffff", covText = "ffffff",
                    title = "16302f", ink = "1a1a1a", matHeader = "d9d9d9" }) {
  return {
    font: "Times New Roman", bodyFont: "Times New Roman", displayFont: "Arial",
    variant: "syllabus", paper: "a4", landscape: true, ink, motif: "",
    subject, year, level, eyebrow: level.toUpperCase(),
    tagline: "", tab: "Syllabus", toctitle: "Table of Contents",
    hdrleft: subject + " Syllabus " + year, hdrtab: "",
    mono: true,
    primary: "232323", primary2: "232323", accent: "8c8c8c", cyan: "232323", signature,
    covSignature: signature, covPrimary: signature, covPrimary2: signature, covAccent: signature,
    covBand: band, covText, covTitle: title, covInk: ink, matHeader,
    coverStyle: "syllabus", tocDepth: 3,
    rulec: "111111", zebra: "efefef", yellow: "fff39a",
    act:  { fill: "eeeeee", border: "999999", title: "333333" },
    ex:   { fill: "eeeeee", border: "999999", title: "333333" },
    kp:   { fill: "eeeeee", border: "999999", title: "333333" },
    fact: { fill: "eeeeee", border: "999999", title: "333333" },
    asmt: { fill: "eeeeee", border: "999999", title: "333333" },
  };
}

const THEMES = {
  // Navy + gold, serif, classic layout — the Form 5 Physical Education look.
  navy: {
    font: "Times New Roman", variant: "classic", ink: "1a1a1a",
    tagline: "MOVEMENT · HEALTH · PERFORMANCE", tab: "", toctitle: "Table of Contents",
    primary: "1f3864", primary2: "2e5496", accent: "c79a3b",
    rulec: "c9d3e4", zebra: "eef3fa", yellow: "fff39a",
    act:  { fill: "e7effb", border: "2e5496", title: "1f3864" },
    ex:   { fill: "f1f8ea", border: "548235", title: "375623" },
    kp:   { fill: "fff6da", border: "bf8f00", title: "7f6000" },
    fact: { fill: "e4f3f5", border: "2e8b9a", title: "1f6b77" },
    asmt: { fill: "fbeae3", border: "c0703f", title: "8a3d18" },
  },
  // Blue + orange, Century Gothic, modern layout — friendly but professional;
  // used for Technology Studies learner's/teacher's books across grades
  // (originally built for Grade 4, also picked up by Grade 6 etc. via
  // autoTheme()'s "technolog" match).
  tech: {
    font: "Century Gothic", variant: "modern", ink: "232a30",
    subject: "Technology Studies",  // read by cover synthesis when the manuscript's own cover is unusable (see chemistry's `subject` for the same reason) — without this the fallback used the raw filename as the title
    motif: "circuit",  // swaps the default cover's corner "orbit" rings (which read as planets, not tech) for PCB-trace line art — see generic-template.typ's default cover() branch. Every OTHER theme still gets the plain rings; this is deliberately tech-only.
    tagline: "TECHNOLOGY · INNOVATION · DESIGN", tab: "ICT · D&T", toctitle: "Table of Contents",
    primary: "13579f", primary2: "2f7ac9", accent: "f29230",
    rulec: "cdd9e8", zebra: "eaf1fa", yellow: "fff39a",
    act:  { fill: "eaf1fb", border: "2f7ac9", title: "13497f" },  // Learning Activity (blue)
    ex:   { fill: "e7f3ee", border: "3f9d77", title: "246149" },  // Exercise (green)
    kp:   { fill: "fff3d9", border: "e0982e", title: "8a5a12" },  // Key Points (amber)
    fact: { fill: "f0e9f7", border: "8a6fb0", title: "5d4385" },  // Did You Know (violet)
    asmt: { fill: "fde9de", border: "e3743a", title: "b04c1c" },  // Assessment (orange)
  },
  // Burgundy + warm gold, Times New Roman, classic layout — an elegant literary
  // look for Literature / language books (e.g. Literature in Lunda).
  lit: {
    font: "Times New Roman", variant: "literary", ink: "211a1c",
    tagline: "LITERATURE · LANGUAGE · CULTURE", tab: "", toctitle: "Nyitanchi Yayibalu",
    primary: "6b2737", primary2: "8e3b4f", accent: "b68a3e",
    rulec: "e0cdd2", zebra: "f6eef0", yellow: "fff39a",
    act:  { fill: "f3e9ec", border: "8e3b4f", title: "6b2737" },  // Learning Activity (rose)
    ex:   { fill: "f1ecdf", border: "9a7d34", title: "6d5316" },  // Exercise (gold)
    kp:   { fill: "eef0e8", border: "6f7e4e", title: "47532c" },  // Key Points (olive)
    fact: { fill: "ece9f0", border: "6f5a93", title: "473767" },  // Did You Know (plum)
    asmt: { fill: "f6e7e3", border: "b25a3f", title: "7d3320" },  // Assessment (terracotta)
  },
  // Literature in English (Form 1-4) — the same burgundy-and-gold literary look as
  // `lit`, which was built for Literature in a Zambian language and still carries that
  // book's Lunda contents title. This one is the English-medium sibling: an English
  // contents page, and a `subject` of its own so the cover and the running header name
  // the book instead of falling back to whatever the manuscript's first cover line
  // happened to say (a filename like "LIT in ENG F1 LB" tells the engine nothing).
  literature: {
    subject: "Literature in English",
    font: "Times New Roman", variant: "literary", ink: "211a1c",
    tagline: "LITERATURE · LANGUAGE · CULTURE", tab: "", toctitle: "Table of Contents",
    primary: "6b2737", primary2: "8e3b4f", accent: "b68a3e",
    rulec: "e0cdd2", zebra: "f6eef0", yellow: "fff39a",
    act:  { fill: "f3e9ec", border: "8e3b4f", title: "6b2737" },  // Learning Activity (rose)
    ex:   { fill: "f1ecdf", border: "9a7d34", title: "6d5316" },  // Exercise (gold)
    kp:   { fill: "eef0e8", border: "6f7e4e", title: "47532c" },  // Key Points (olive)
    fact: { fill: "ece9f0", border: "6f5a93", title: "473767" },  // Did You Know (plum)
    asmt: { fill: "f6e7e3", border: "b25a3f", title: "7d3320" },  // Assessment (terracotta)
  },
  // Teal + amber + cyan, serif display over a sans body, "series" layout —
  // the Zambia Educational Publishing House secondary-school house style
  // (e.g. English Language Form 4). Printed at B5 (176x250mm), with a graphic
  // cover, a repeated title page, roman front matter and arabic body. Content
  // flows (activities/exercises become teal headings, not coloured boxes).
  english: {
    font: "Times New Roman",      // running header (refined serif italic)
    displayFont: "Segoe UI",      // cover + title page (modern sans)
    bodyFont: "Arial",            // body text + interior headings (sans)
    variant: "series", paper: "iso-b5", ink: "1a1a1a",
    tagline: "", tab: "Form 4 Learner’s Book", toctitle: "Table of Contents",
    hdrleft: "Secondary Education Ordinary Level English Language",
    hdrtab: "Form 4 Learner’s Book",
    // English's signature cover colour is YELLOW (used for the cover bands/shapes,
    // with teal as the readable text/structure colour).
    signature: "f6c324",
    primary: "2f9e8c", primary2: "1f8472", accent: "e0922f", cyan: "00a0e0",
    rulec: "bfe3da", zebra: "e9f7f3", yellow: "fff39a",
    act:  { fill: "e6f5f1", border: "2f9e8c", title: "1f6b5f" },  // teal
    ex:   { fill: "fcefdc", border: "d98b2b", title: "8a5413" },  // amber
    kp:   { fill: "eef0e3", border: "7d8a3e", title: "4d551f" },  // olive
    fact: { fill: "e6f1f6", border: "3f8fb8", title: "1f5d77" },  // cyan
    asmt: { fill: "f7e8e2", border: "b65a3c", title: "7d331c" },  // clay
  },
  // Deep indigo + energetic amber, "science" layout — a precise, technical feel
  // for the Physics Form 4 book. Shares the ZEPH B5 house mechanics (front matter,
  // numbering, covers) with `series`, but KEEPS the callout boxes (it's a hands-on
  // lab book: Learning Activities + Exercises are boxed) and adds a physics
  // identity (indigo cover with orbit motifs, numbered TOPIC banners).
  physics: {
    font: "Times New Roman",      // running header
    displayFont: "Segoe UI",      // cover + title page (clean technical sans)
    bodyFont: "Arial",            // body + interior headings (sans)
    variant: "science", paper: "iso-b5", ink: "1a1a1a", motif: "atom",
    tagline: "", tab: "Form 4 Learner’s Book", toctitle: "Table of Contents",
    hdrleft: "Secondary Education Ordinary Level Physics",
    hdrtab: "Form 4 Learner’s Book",
    signature: "26346b",          // deep indigo (cover signature)
    primary: "26346b", primary2: "3a4a8c", accent: "f0a32e", cyan: "1fb6d6",
    rulec: "cfd6ea", zebra: "eef1f8", yellow: "fff39a",
    act:  { fill: "e9edf8", border: "3a4a8c", title: "26346b" },  // Learning Activity (indigo)
    ex:   { fill: "e2f2f5", border: "1f8fa6", title: "176070" },  // Exercise (teal/cyan)
    kp:   { fill: "eaedf7", border: "5566a8", title: "30407e" },  // Key Points (blue)
    fact: { fill: "efeaf7", border: "7a5fb0", title: "493585" },  // Did You Know (violet)
    asmt: { fill: "e6ecf6", border: "2a3a6b", title: "1c2750" },  // Assessment (deep indigo)
  },
  // Deep emerald + warm amber + teal, "science" layout — a living, organic feel
  // for the Biology Form 4 book. Shares the ZEPH B5 science mechanics with the
  // Physics theme (boxed Learning Activities + Exercises, numbered TOPIC banners,
  // graphic cover) but in a green life-sciences palette, and swaps the cover's
  // physics atom for a biological CELL motif (membrane, nucleus, organelles).
  biology: {
    font: "Times New Roman",      // running header
    displayFont: "Segoe UI",      // cover + title page
    bodyFont: "Arial",            // body + interior headings (sans)
    variant: "science", paper: "iso-b5", ink: "1a1a1a", motif: "cell",
    tagline: "", tab: "Form 4 Learner’s Book", toctitle: "Table of Contents",
    hdrleft: "Secondary Education Ordinary Level Biology",
    hdrtab: "Form 4 Learner’s Book",
    signature: "17633a",          // deep emerald (cover signature)
    primary: "17633a", primary2: "2f8f5b", accent: "e8a020", cyan: "16a085",
    rulec: "cfe3d6", zebra: "edf6f0", yellow: "fff39a",
    act:  { fill: "e7f3ec", border: "2f8f5b", title: "17633a" },  // Learning Activity (emerald)
    ex:   { fill: "e2f3f0", border: "1aa088", title: "176b5e" },  // Exercise (teal)
    kp:   { fill: "fff3d9", border: "d99a2e", title: "8a5a12" },  // Key Points (amber)
    fact: { fill: "e8f0f6", border: "4a86b0", title: "245d77" },  // Did You Know (water blue)
    asmt: { fill: "f6ece2", border: "b6743c", title: "7d4a1c" },  // Assessment (earth clay)
  },
  // Amethyst purple + teal + amber, "science" layout — a fresh, distinct identity
  // for the Chemistry Form 1 book. Shares the ZEPH B5 science mechanics with the
  // Physics/Biology themes (numbered TOPIC banners, graphic cover, boxed Learning
  // Activities + Exercises) but deliberately breaks from them in two ways the other
  // science books share: (1) a NEW callout look — `boxStyle: "labcard"` — a tinted
  // rounded CARD with a solid title chip and a hexagon (benzene-ring) motif, NOT
  // the thick left-stripe every other book uses; (2) a chemistry cover motif
  // (`flask`) — a conical flask + hexagon instead of the physics electron orbits.
  // Purple reads as chemistry (litmus / permanganate / iodine) and is clearly
  // apart from physics indigo, biology emerald and maths plum.
  chemistry: {
    font: "Times New Roman",      // running header
    displayFont: "Segoe UI",      // cover + title page
    bodyFont: "Arial",            // body + interior headings (sans)
    variant: "science", paper: "iso-b5", ink: "1a1a1a", motif: "flask",
    subject: "Chemistry",         // read by cover synthesis + running-header pill
    boxStyle: "labcard",          // unique chemistry callout (no left stripe)
    tocDepth: 1,                  // contents lists TOPICS only (no sub-topics)
    tagline: "", tab: "Form 1 Learner’s Book", toctitle: "Table of Contents",
    hdrleft: "Secondary Education Ordinary Level Chemistry",
    hdrtab: "Form 1 Learner’s Book",
    signature: "6a2c8f",          // amethyst purple (cover signature)
    primary: "6a2c8f", primary2: "8a4aad", accent: "e79a2b", cyan: "17a2b8",
    rulec: "e0d3ec", zebra: "f4eef9", yellow: "fff39a",
    act:  { fill: "f1e9f7", border: "6a2c8f", title: "4a1d66" },  // Learning Activity (amethyst)
    ex:   { fill: "e2f3f6", border: "17a2b8", title: "0d6575" },  // Exercise (teal)
    kp:   { fill: "fbeed6", border: "d98b2b", title: "8a5413" },  // Key Points (amber)
    fact: { fill: "f7e8f1", border: "a83b7a", title: "6e214e" },  // Did You Know (magenta)
    asmt: { fill: "ece7f3", border: "5a2680", title: "3c1a56" },  // Assessment (deep purple)
  },
  // Forest green + warm amber, Times New Roman, "panel" layout — an earthy,
  // distinct look for the Cinyanja Form 1 language book.
  cinyanja: {
    font: "Times New Roman", variant: "panel", ink: "1f241f",
    tagline: "CINENERO · CIKHALIDWE · MAPHUNZIRO", tab: "", toctitle: "Zam'kati",
    primary: "1f5c45", primary2: "2f7d5e", accent: "d98b2b",
    rulec: "cfe0d6", zebra: "ecf4ee", yellow: "fff39a",
    act:  { fill: "e9f3ec", border: "2f7d5e", title: "1c5640" },  // Nchito = Learning Activity (green)
    ex:   { fill: "fbeedd", border: "cf8327", title: "8a5413" },  // Zocita = Exercise (amber)
    kp:   { fill: "eef0e3", border: "7d8a3e", title: "4d551f" },  // Mau ofunika kudziwa (olive)
    fact: { fill: "e7f1f2", border: "3f8f93", title: "1f5d61" },  // Did You Know (teal)
    asmt: { fill: "f7e8e2", border: "b65a3c", title: "7d331c" },  // Mayeso = Assessment (clay)
  },

  // ---- ZEPH house-style family (English is the reference standard). Each book
  // its own colour; same layout per grade. Local languages use "series" (flat,
  // but table-wrapped boxes are kept); activity-heavy subjects use "science". ----
  // Local languages — BRIGHT, cheerful cover (signature = vivid fill) with a
  // complementary medium colour for the title/accents (the English yellow+teal
  // recipe), each distinct. Translations of English, but with their own identity.
  nyanja:  zeph({ subject: "Chinyanja",  signature: "7ac74f", primary: "1f7a44", primary2: "2f9e5e", accent: "ef8b2c", cyan: "1aa6a0" }),  // leaf green
  tonga:   zeph({ subject: "Chitonga",   signature: "f5a04e", primary: "1f6b6b", primary2: "2f9090", accent: "c4452d", cyan: "2f9e8c" }),  // warm amber
  lunda:   zeph({ subject: "Lunda",      signature: "ef96ae", primary: "6a2342", primary2: "9e3a5e", accent: "c79a3b", cyan: "4a86b0", toctitle: "NYITACHI YAYIBALU", tocUnitsOnly: true, coverStyle: "form1" }),  // rose; Form 1 cover, units-only contents
  luvale:  zeph({ subject: "Luvale",     signature: "9d8be0", primary: "3a2a73", primary2: "6a5bb0", accent: "ef7a59", cyan: "2f9e8c" }),  // lavender
  bemba:   zeph({ subject: "Ichibemba",  signature: "62bfe8", primary: "1b5773", primary2: "2f7fa0", accent: "edab3a", cyan: "2f9e8c" }),  // sky blue
  silozi:  zeph({ subject: "Silozi",     signature: "bfe3c8", primary: "2e7d46", primary2: "45a066", accent: "e0a52e", cyan: "2f9e8c" }),  // forest green
  // Subject books (Form 4 / Grade 6): activity-heavy -> "science" (boxed)
  // Computing/IT (ICT, Computer Science): the "circuit" motif swaps the science
  // cover's electron-orbit rings for chip/gadget outlines and connection traces —
  // orbits read as astronomy, which is the wrong signal for a computing book. See
  // generic-template.typ's science cover() branch; it varies the art slightly per
  // subject so IT titles are one family without being one picture.
  compsci: zeph({ subject: "Computer Science", variant: "science", motif: "circuit", signature: "1f3a5f", primary: "1f3a5f", primary2: "2f6aa0", accent: "f0a32e", cyan: "1fb6d6" }),
  // ICT shares Computer Science's palette, layout and cover motif but is a DIFFERENT
  // SUBJECT, and the subject name is printed: a manuscript whose own title page reads
  // "INFORMATION AND COMMUNICATION TECHNOLOGY" must not be relabelled "Computer
  // Science" on its cover, title page and running header. Both used to route to
  // `compsci`, whose `subject` then won over the manuscript during cover synthesis, so
  // every ICT book needed a per-book `subject` override to undo the theme's own name
  // (the ICT Form 2 Teacher's Guide's overrides.json documents exactly that, and the
  // Learner's Book printed "COMPUTER SCIENCE" on its cover until this split). Same
  // palette, right name, no override needed.
  ict: zeph({ subject: "Information and Communication Technology", variant: "science", motif: "circuit", signature: "1f3a5f", primary: "1f3a5f", primary2: "2f6aa0", accent: "f0a32e", cyan: "1fb6d6" }),
  maths:   zeph({ subject: "Mathematics",      variant: "science", signature: "5e2b5e", primary: "5e2b5e", primary2: "8a4a8a", accent: "e0a32e", cyan: "3f9e8c" }),
  // Grade 6 (Primary) Integrated Science — the only "science"-variant theme below
  // Form level, so it must set `level` explicitly (the zeph() default is secondary);
  // that `level` also drives the cover/title-page/back-cover eyebrow (see themeTypst()).
  // A hands-on "earth science" identity, GREEN-led rather than blue-led: the
  // cover field itself is earth-green (no `signature` override — it falls
  // back to `primary` below), moss/olive rather than Biology's brighter
  // emerald "cell" green so the two stay distinct. Ocean-blue is kept as a
  // deliberate SMALL touch rather than the dominant colour — one cover corner
  // ring (see generic-template.typ's `motif: "earth"` cover() branch) and the
  // Exercise box. Energetic-orange remains the accent (Key Points-style pop +
  // cover sunburst).
  grade6sci: zeph({ subject: "Science", level: "Primary Education Level", variant: "science", primary: "3f6b2e", primary2: "6d8f4a", accent: "f07f1a", cyan: "1f8fae", motif: "earth" }),
  // Prose-heavy subjects -> "series" (flat; boxes kept where the source boxes them)
  travel:    zeph({ subject: "Travel and Tourism", signature: "147a78", primary: "147a78", primary2: "2f9e8c", accent: "e0922f", cyan: "1fb6d6" }),
  // Art and Design (Form 1) — a warm, creative "artist's palette": terracotta/burnt-
  // orange primary with a teal accent, distinct from the purple/red family (maths plum,
  // lit rose, chemistry amethyst). Prose- and image-heavy, so the flat "series" layout.
  art:       zeph({ subject: "Art and Design",     signature: "e08a2f", primary: "b5451f", primary2: "d97b3f", accent: "2f9e8c", cyan: "2f9e8c", tocUnitsOnly: true }),
  // Geography — an "atlas" palette: deep map-green land, ochre contour-line
  // accent, and map-water blue. Form 2 gets its own cartographic cover + header.
  geography: zeph({ subject: "Geography",          signature: "18704a", primary: "18704a", primary2: "2a9668", accent: "d98a2b", cyan: "2b7fb8", coverStyle: "form2" }),
  // Civic Education (Form 4) — a deep "civic" bottle green with a warm orange accent,
  // the two colours of the band along the foot of the Form 4 LB's own cover art. Darker
  // than Geography's map green so the two stay apart. The cover field is a mid sage
  // so the dark green title reads on it (a dark field made the title vanish). Before
  // this theme a Civic book fell through to the `navy` fallback and printed PE's
  // "MOVEMENT · HEALTH · PERFORMANCE" eyebrow on its cover.
  civic:     zeph({ subject: "Civic Education",    signature: "8fcb9b", primary: "1c4f3a", primary2: "2f7556", accent: "e07a1f", cyan: "2b7fb8" }),
  // Food and Nutrition (Form 1) — a warm "spice and herb" palette: toasted-cinnamon
  // brown primary with a fresh basil-green accent, distinct from art's orange-terracotta
  // and biology's emerald. Boxed activities/exercises (author uses real Learning
  // Activity / Exercise boxes), so the flat "series" layout keeps them as-is.
  // tocDepth 1 keeps the contents to front/back matter + topics, dropping sub-topics —
  // tocUnitsOnly would ALSO drop the front/back matter sections, which this book keeps.
  foodnutrition: { ...zeph({ subject: "Food and Nutrition", signature: "c68a52", primary: "8a4a2e", primary2: "b06b45", accent: "4a8f5b", cyan: "2f8f8a", motif: "food" }), tocDepth: 1 },
  // Musical Arts (Form 4) — a lively "performance" palette: a royal-blue primary
  // (echoing the manuscript's own pre-designed cover art) with a warm terracotta/
  // orange accent, distinct from PE's navy+gold and art's terracotta+teal. Boxed
  // Learning Activities/Exercises/Assessments (the manuscript uses all three
  // heavily), so the "science" variant.
  musicalarts: { ...zeph({ subject: "Musical Arts", variant: "science", signature: "1f5fa8", primary: "1f5fa8", primary2: "3a7ec9", accent: "d9722e", cyan: "2f9e8c", motif: "notes" }), tocDepth: 1 },
  // Physical Education and Sport (Form 1) — its OWN athletic identity, distinct from the
  // Form 5 PE book's navy+gold "navy" theme: a vivid cobalt/royal blue primary with a
  // whistle-orange accent (a track-and-field palette), teal for exercises.
  // Religious Education (Form 1-4) — a "liturgical" palette that is deliberately not
  // a science blue: a deep indigo-violet primary with a warm votive-gold accent, teal
  // for exercises. Distinct from navy+gold (PE Form 5), musicalarts royal-blue+terracotta
  // and pesport cobalt+orange. The RE syllabus is built around community, society and the
  // four religions of Zambia rather than a lab subject, so it takes the "earth" motif
  // (globe + ring) rather than the default atom. The manuscript carries 47 boxed
  // EXERCISE blocks, so the "science" (boxed) variant, and tocDepth 1 keeps the contents
  // to front/back matter + topics rather than listing every sub-topic.
  religious: { ...zeph({ subject: "Religious Education", variant: "science", signature: "6f5aa8", primary: "4a3582", primary2: "6b53a8", accent: "d9a22b", cyan: "2f8f8a", motif: "earth" }), tocDepth: 1 },
  pesport: { ...zeph({ subject: "Physical Education and Sport", signature: "3f7fc4", primary: "1a4d8f", primary2: "2f6bb0", accent: "e8622e", cyan: "1fa39e" }), tocDepth: 1 },
  // Accounting (Form 1-4) — a deep violet taken from the books' own cover artwork,
  // with a brass accent and teal for exercises.
  //
  // The colour is SAMPLED, not chosen: the dark end of the hero photograph's
  // dominant hue, which fills 38% of that frame (the stacked ledgers, the pen, the
  // calculator keys, the charts — the picture is deliberately colour-themed). A
  // cover field is read together with the picture sitting on it, so deriving one
  // from the other is what makes the two halves a single design instead of two.
  // The warm desk wood that makes up the next 12% of the frame is why the brass
  // accent earns its place beside it.
  //
  // Two earlier palettes were tried and rejected, and the reasons are worth
  // keeping. Ledger green is the obvious commerce colour, but this library's green
  // family is full (cinyanja 1f5c45, biology 17633a, geography 18704a, silozi,
  // nyanja, grade6sci) and a bottle green landed within ΔE 3.4 of cinyanja — the
  // same colour. Graphite slate separated beautifully (~20 ΔE from compsci's navy)
  // but had nothing to do with the artwork, and the cover read as two colour
  // stories. This violet sits 12.3 ΔE from its nearest neighbour (luvale 3a2a73,
  // then religious 4a3582), which is the ordinary spacing between themes in this
  // file rather than the luxury graphite had — the right trade when the gain is a
  // cover that agrees with itself.
  //
  // Before this theme existed Accounting fell through autoTheme() to the generic
  // `navy` fallback, which carries no `subject` — so cover synthesis had nothing to
  // use as a title but the raw filename (the same trap `tech` and `chemistry` note
  // on their own `subject` keys). The manuscripts wrap all 26 Learning Activities
  // in Word tables, so the "science" (boxed) variant renders them as real callouts;
  // the contents keeps the default depth 2 because the books carry only five topics
  // and the authors' own table of contents lists the sub-topics.
  accounting: zeph({ subject: "Accounting", variant: "science", signature: "372157", primary: "372157", primary2: "6a4a9c", accent: "c79a3b", cyan: "2f8f8a" }),
  // Economics (A-Level Form 5-6): a deep teal house theme, boxed activities/exercises
  // ("science" variant). Without it the books fell to `navy`, titled by their file name.
  economics: zeph({ subject: "Economics", variant: "science", signature: "0f5c6b", primary: "0f5c6b", primary2: "2f8a96", accent: "e0a32e", cyan: "2f9e8c" }),
  // Commerce (Form 1-4): the royal blue of the books' own cover art (a blue-and-gold
  // collage) with a gold accent, boxed Learning Activities and Exercises ("science"
  // variant; the manuscripts put them in Word tables). The blue family is crowded, so
  // the shade sits 15 dE from its nearest neighbours (pesport 1a4d8f, ict/compsci
  // 13579f). Without it the books fell to `navy` and were titled by their file name.
  commerce: zeph({ subject: "Commerce", variant: "science", signature: "0d47a1", primary: "0d47a1", primary2: "3a6fc4", accent: "e8a91c", cyan: "2f8fb0" }),
  // Agricultural Science (Form 5-6): an olive field-green with a harvest-gold accent,
  // boxed Learning Activities ("science" variant) and the plant-cell cover motif. The
  // green family is crowded, so the olive leans yellow: 13.5 dE from its nearest
  // neighbour (grade6sci 3f6b2e). Without it the books fell to `navy` and were titled by
  // their file name.
  agriculture: zeph({ subject: "Agricultural Science", variant: "science", motif: "cell", signature: "5a6e1f", primary: "5a6e1f", primary2: "7f9234", accent: "d9952b", cyan: "3f8f6a" }),
  // Hospitality Management (Form 1-4) — the palette of the books' own earlier layout:
  // a deep teal-navy for headings and exercise bars, a warm terracotta-orange for the
  // Learning Activity bars over a peach fill, and a muted blue-grey for exercises.
  // The cover field is the bottle green of the books' own green-and-gold cover art.
  // Boxed Learning Activities, Exercises and End of Topic Assessments throughout, so
  // the "science" (boxed) variant; the contents lists sub-topics (depth 2), as the
  // authors' own contents page does.
  hospitality: {
    ...zeph({ subject: "Hospitality Management", variant: "science", motif: "earth", signature: "0a542f", primary: "0f4761", primary2: "467886", accent: "e97132", cyan: "467886" }),
    act: { fill: "fceae0", border: "e97132", title: "0f4761" },
    ex:  { fill: "e8eef0", border: "467886", title: "0f4761" },
  },
  // Primary school (Grade 1-6) — same ZEPH house style, but a cheerful palette and
  // a "Primary Education Level" eyebrow/header (see the education-level rule on `level`).
  // sunny yellow-gold + teal; big lower-primary tables. Hyphenation OFF (as on the
  // other primary themes): an early reader cannot decode a word split across lines
  // ("ba-nanas", "ground-nuts"), and it is worst in the English book itself.
  primaryeng: { ...zeph({ subject: "English", level: "Primary Education Level", signature: "ffd23d", primary: "cf8d00", primary2: "eab029", accent: "17867a", cyan: "2a9e8f" }), tableSize: "16pt", hyphenate: false },
  // Grade 3 Creative and Technology Studies — a cheerful primary-school ZEPH
  // theme in a bright turquoise with a sunny tangerine accent, and its own
  // playful "grade3" cover + header layout (distinct from every other book).
  cts: { ...zeph({ subject: "Creative and Technology Studies", level: "Primary Education Level", signature: "d3f0f0", primary: "0f9ea3", primary2: "23bfc4", accent: "ff9e2c", cyan: "23bfc4", coverStyle: "grade3" }), boxActivities: true, hyphenate: false, qgap: "1.5pt", tocDepth: 1, tocGap: "6pt" },
  // Grade 3 Mathematics and Science — a cheerful primary-school ZEPH theme in a
  // bright, friendly BLUE with a sunny amber accent (distinct from English's orange
  // and CTS's turquoise), sharing the playful "grade3" cover + header layout.
  mathsci: { ...zeph({ subject: "Mathematics and Science", level: "Primary Education Level", signature: "d5e8f7", primary: "1f6fb5", primary2: "3f92d0", accent: "ff9e2c", cyan: "2bb3c0", coverStyle: "grade3" }), boxActivities: true, hyphenate: false, qgap: "1.5pt" },
  // Grade 6 Home Economics — a cheerful primary-school ZEPH theme in a warm
  // terracotta with a fresh sage-green accent (a kitchen/textiles palette,
  // distinct from CTS's turquoise and Maths & Science's blue), sharing the
  // same playful "grade3" cover + header layout as the other Grade 3 primary
  // books so it reads as part of the same friendly, age-appropriate family.
  homeecon: { ...zeph({ subject: "Home Economics", level: "Primary Education Level", signature: "f6dcc9", primary: "c1592f", primary2: "e08a53", accent: "4f9b6e", cyan: "3f8fa0", coverStyle: "grade3" }), boxActivities: true, hyphenate: false, qgap: "1.5pt" },
  // Primary Expressive Arts (art, music and PE in one book) — a lively magenta-plum
  // with a sunny marigold accent and a teal Exercise box, distinct from Home
  // Economics' terracotta, CTS's turquoise and Maths & Science's blue, on the same
  // playful "grade3" primary cover + header layout. Before this the subject had no
  // theme and fell through to `navy` (Times, classic layout) — not the house style.
  expressivearts: { ...zeph({ subject: "Expressive Arts", level: "Primary Education Level", signature: "f5dcea", primary: "a3306f", primary2: "c75a95", accent: "f2a51c", cyan: "2a9d8f", coverStyle: "grade3" }), boxActivities: true, hyphenate: false, qgap: "1.5pt" },

  // ---- CDC SYLLABUSES (landscape; see syllabus() above) ------------------------
  // Travel & Tourism Teacher's Diploma (2026) — a warm tourism teal cover field with
  // a white title band; the first landscape syllabus typeset from the CDC references.
  travelsyl: { ...syllabus({ subject: "Travel and Tourism", level: "Secondary Teacher's Diploma",
    year: 2026, signature: "e35b1a", band: "ffffff", covText: "ffffff", title: "1c1c1c" }), hyphenate: false },
};

// Pick a sensible theme from the file name when none is given.
function autoTheme(name) {
  // order matters: more specific names first (e.g. "Computer Science" before
  // a bare "Science"; subjects before the generic "literature/language").
  // CDC SYLLABUSES are landscape and must take a syllabus() theme, NOT the B5 subject
  // theme of the same name. Match "syllabus" FIRST and route by subject.
  if (/syllabus/i.test(name)) {
    if (/travel|tourism/i.test(name)) return "travelsyl";
    // other subjects fall through to their B5 theme until a syllabus() theme exists
  }
  // ICT before Computer Science: they share a palette but not a name (see the `ict`
  // theme above). A filename saying ICT must not land on the Computer Science theme.
  if (/\bict\b|information\s+and\s+communication/i.test(name)) return "ict";
  if (/computer\s*science|computing/i.test(name)) return "compsci";
  // CTS = Creative and Technology Studies (primary school). Match before the
  // generic "technolog" route so it gets the cheerful primary-school theme.
  if (/\bCTS\b|creative and technolog/i.test(name)) return "cts";
  // Primary-school combined Mathematics & Science (Grade 1-7) — match before the
  // secondary physics/biology/maths subject routes grab it on the bare "maths".
  if (/grade\s*[1-7](?![0-9])/i.test(name) && /math/i.test(name) && /science/i.test(name)) return "mathsci";
  // Primary-school Home Economics (Grade 1-7) — guarded by grade like mathsci above,
  // so a possible future SECONDARY Home Economics book (none exists yet; "Food and
  // Nutrition" covers that niche at Form level) wouldn't be mis-themed as primary.
  if (/grade\s*[1-7](?![0-9])/i.test(name) && /home\s*econom/i.test(name)) return "homeecon";
  // Primary Expressive Arts — grade-guarded ("Grade 4" or "G4") so the CDC teacher-
  // education syllabus of the same subject never lands on the B5 primary theme.
  if (/(grade\s*|\bg)[1-7](?![0-9])/i.test(name) && /expressive\s*arts?/i.test(name)) return "expressivearts";
  if (/technolog|design studies|spreadsheet/i.test(name)) return "tech";
  if (/chemistr/i.test(name)) return "chemistry";
  if (/physics|physical science/i.test(name)) return "physics";
  if (/biology|life science/i.test(name)) return "biology";
  // Order-independent: manuscripts name the subject before the grade at least
  // as often as after it (e.g. "Integrated Science_Grade 6_LB..." — subject
  // first), so this can't require "grade 6" to precede "science" in the string.
  // `(?!\d)` not `\b` after the digit — same reasoning as the maths regex above:
  // an underscore is a word char, so "Grade 6_LB" wouldn't otherwise match.
  if ((/grade\s*6(?!\d)/i.test(name) && /science/i.test(name)) || /primary science/i.test(name)) return "grade6sci";
  // `maths?(?=\b|_)` so "Maths_ Form 1" matches too — an underscore is a word char, so
  // a plain `\bmaths?\b` misses "Maths_..." (no boundary between the "s" and the "_").
  if (/mathematic|\bmaths?(?=\b|_)/i.test(name)) return "maths";
  if (/travel|tourism/i.test(name)) return "travel";
  if (/art\s*(and|&|,)?\s*(design|crafts?)|art\s+and\s+design/i.test(name)) return "art";
  // Religious Education — match on the subject words themselves, and on the common
  // abbreviation "RE" only when it stands alone as a word (a bare /re/ would match
  // almost every filename). Kept above the generic literature/language route, which
  // would otherwise not catch it at all and drop RE onto the fallback navy theme.
  if (/religious\s*(education|studies)|\bR\.?\s?E\.?(?=\b|_)/i.test(name)) return "religious";
  if (/geograph/i.test(name)) return "geography";
  if (/civic/i.test(name)) return "civic";
  if (/musical\s*arts?/i.test(name)) return "musicalarts";
  if (/food\s*(and|&)?\s*nutrition|nutrition/i.test(name)) return "foodnutrition";
  // Physical Education and Sport at Ordinary Level (Form 1-4) gets its OWN "pesport"
  // theme; the existing Form 5/6 (Advanced Level) PE book keeps its established "navy"
  // look — matched by grade so the two books, which share almost the same title, don't
  // collide.
  if (/physical\s*education.*sport|\bPES\b/i.test(name) && /form\s*[1-4]\b/i.test(name)) return "pesport";
  // Accounting, however the manuscript titles it — "Accounting", "Accounts",
  // "Principles of Accounts", "Accountancy". A suffix is required so a bare
  // "Account" in some other filename can't claim the theme, and the boundaries
  // are written `(?:^|[^a-z])` / `(?=\b|_)` rather than `\b` because these
  // filenames separate fields with underscores, which are word characters — the
  // same trap the maths and "Grade 6_LB" routes above document.
  if (/(?:^|[^a-z])account(?:ing|ancy|s)(?=\b|_)/i.test(name)) return "accounting";
  // Economics, but never Home Economics (its own primary theme, routed above).
  if (/(?<!home[\s_]*)economics/i.test(name)) return "economics";
  // Commerce, but not the "E-commerce"/"Electronic Commerce" of some other subject's title.
  if (/(?<![a-z-])commerce(?=\b|_)/i.test(name)) return "commerce";
  // Agricultural Science, spelled out or abbreviated ("Agric Science", "Agric").
  if (/agricultur|\bagric(?=\b|_)/i.test(name)) return "agriculture";
  if (/hospitality/i.test(name)) return "hospitality";
  // Literature in English, however the filename writes it. Manuscripts arrive
  // abbreviated at least as often as spelled out ("LIT in ENG F1 LB"), and the
  // abbreviation must be word-bounded — a bare /lit/ matches "quality", "political",
  // "facility". Above the English routes on purpose: "LIT in ENG" is a literature
  // book, not an English-language one. A Literature book in a Zambian language keeps
  // the older `lit` theme, whose contents page is titled in that language.
  if (/\blit(?:erature)?\b/i.test(name) && /\beng(?:lish)?\b/i.test(name)) return "literature";
  // Primary-school English (Grade 1-7) — "Eng"/"English" + a primary grade.
  if (/grade\s*[1-7]\b/i.test(name) && /\beng(lish)?\b/i.test(name)) return "primaryeng";
  if (/english/i.test(name)) return "english";
  if (/chinyanja|cinyanja|nyanja/i.test(name)) return "nyanja";
  if (/chitonga|tonga/i.test(name)) return "tonga";
  if (/ichibemba|bemba/i.test(name)) return "bemba";
  if (/luvale/i.test(name)) return "luvale";
  if (/lunda/i.test(name)) return "lunda";
  if (/silozi|\blozi\b/i.test(name)) return "silozi";
  if (/literature|language/i.test(name)) return "lit";
  return "navy";
}

// Emit the Typst `#let T = (…)` block for a theme.
function themeTypst(theme, overrides = {}) {
  const t = { ...(THEMES[theme] || THEMES.navy), ...overrides };
  const c = (h) => `rgb("#${h}")`;
  const box = (b) => `(fill: ${c(b.fill)}, border: ${c(b.border)}, title: ${c(b.title)})`;
  // PAPER DEFAULT — the portrait book family prints at B5 (176x250mm), so that is the
  // fallback here. Themes built through zeph() set `paper` themselves; the hand-written
  // literal themes (navy, tech, lit, literature, cinyanja) never did, and so came out A4 —
  // a whole book at the wrong trim size, with nothing in the build log to say so. Only a
  // theme that genuinely wants another size (the A4 landscape syllabus) sets it.
  const q = (s) => '"' + String(s || "").replace(/"/g, '\\"') + '"';
  // House rule (user, 2026-12-26): the contents page is headed "Table of Content", on every
  // book. The themes still say "Table of Contents", so the English title is mapped here;
  // a local-language title (Nyitanchi Yayibalu, Zam'kati …) and a sidecar `tocTitle` pass
  // through unchanged.
  const tocTitle = (s) => (!s || /^table of contents$/i.test(String(s).trim()) ? "Table of Content" : s);
  return `#let T = (
  font: "${t.font}", bodyFont: "${t.bodyFont || t.font}", displayFont: "${t.displayFont || t.font}", handFont: "${t.handFont || "Bradley Hand ITC"}", variant: "${t.variant}",
  paper: "${t.paper || "iso-b5"}", landscape: ${t.landscape ? "true" : "false"}, bodySize: ${t.bodySize || "12pt"}, hMain: ${t.hMain || "none"}, hSub: ${t.hSub || "none"}, ink: ${c(t.ink)}, motif: ${q(t.motif || "atom")},
  year: ${q(t.year || "")}, covBand: ${c(t.covBand || t.signature || t.primary)}, covText: ${c(t.covText || "ffffff")}, covTitle: ${c(t.covTitle || t.primary)}, matHeader: ${c(t.matHeader || "d9d9d9")},
  subject: ${q(t.subject)}, eyebrow: ${q(t.eyebrow || "Secondary Education Ordinary Level")}, tagline: ${q(t.tagline)}, tab: ${q(t.tab)}, toctitle: ${q(tocTitle(t.toctitle))}, hyphenate: ${t.hyphenate === false ? "false" : "true"},
  hdrleft: ${q(t.hdrleft)}, hdrtab: ${q(t.hdrtab || t.tab)},
  primary: ${c(t.primary)}, primary2: ${c(t.primary2)}, accent: ${c(t.accent)}, cyan: ${c(t.cyan || t.primary2)}, signature: ${c(t.signature || t.primary)},
  covPrimary: ${c(t.covPrimary || t.primary)}, covPrimary2: ${c(t.covPrimary2 || t.primary2)}, covAccent: ${c(t.covAccent || t.accent)}, covSignature: ${c(t.covSignature || t.signature || t.primary)}, covCyan: ${c(t.covCyan || t.cyan || t.primary2)}, covInk: ${c(t.covInk || t.ink)}, covRulec: ${c(t.covRulec || t.rulec)},
  rulec: ${c(t.rulec)}, zebra: ${c(t.zebra)}, yellow: ${c(t.yellow)},
  tocUnitsOnly: ${t.tocUnitsOnly ? "true" : "false"}, coverStyle: ${q(t.coverStyle || "")}, boxStyle: ${q(t.boxStyle || "")}, tocDepth: ${t.tocDepth || 2}, mono: ${t.mono ? "true" : "false"},${t.capBold ? " capBold: true," : ""}
  ${t.tableSize ? `tableSize: ${t.tableSize},\n  ` : ""}
  ${t.backInk ? `backInk: ${c(t.backInk)},\n  ` : ""}${t.covArt ? `covArt: ${q(t.covArt)},\n  ` : ""}${t.bylineRows ? `bylineRows: true,\n  ` : ""}${t.subtopicRuleClear ? `subtopicRuleClear: true,\n  ` : ""}${t.qgap ? `qgap: ${t.qgap},\n  ` : ""}${t.tocGap ? `tocGap: ${t.tocGap},\n  ` : ""}${t.activityTitleSize ? `activityTitleSize: ${t.activityTitleSize},\n  ` : ""}${t.keepQuestionParts ? `keepQuestionParts: true,\n  ` : ""}${t.keepExercisesWhole ? `keepExercisesWhole: ${t.keepExercisesWhole},\n  ` : ""}${t.writingColumns ? `writingColumns: true,\n  ` : ""}${t.uniformRubrics ? `uniformRubrics: true,\n  ` : ""}${t.mathBodyFont ? `mathBodyFont: true,\n  ` : ""}${t.anon ? `anon: true,\n  ` : ""}act: ${box(t.act)}, ex: ${box(t.ex)}, kp: ${box(t.kp)}, fact: ${box(t.fact)}, asmt: ${box(t.asmt)},
)\n`;
}

// A Teacher's Guide and its Learner's Book are the same subject, so they share a
// theme — and their covers came out identical apart from one line of tag text
// ("TEACHER'S GUIDE" / "LEARNER'S BOOK"). On a shelf, or in a pile on a desk, that
// is not enough to tell them apart.
//
// So a TG's cover field is the subject's signature colour shifted halfway toward
// the theme's OWN second tone. Deriving it from the theme rather than hard-coding a
// colour is what keeps this a rule instead of a one-off: every subject stays
// recognisably itself (ICT's navy moves to a brighter blue, not to some unrelated
// hue) while its two books are clearly different at a glance, and a subject added
// later gets the same treatment for free.
//
// Only the COVER changes. The interior is untouched — and for a TG it is greyscale
// anyway (see the blackWhite default in typeset-docx.js).
function hexToHsl(h) {
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  const l = (mx + mn) / 2;
  if (!d) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  let hu;
  if (mx === r) hu = ((g - b) / d) % 6;
  else if (mx === g) hu = (b - r) / d + 2;
  else hu = (r - g) / d + 4;
  return [((hu * 60) + 360) % 360, s, l];
}

function hslToHex(hu, s, l) {
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((hu / 60) % 2) - 1));
  const m = l - c / 2;
  const seg = Math.floor(hu / 60) % 6;
  const [r, g, b] = [[c, x, 0], [x, c, 0], [0, c, x], [0, x, c], [x, 0, c], [c, 0, x]][seg];
  return [r, g, b].map((v) => Math.round((v + m) * 255).toString(16).padStart(2, "0")).join("");
}

// The shift itself, applied to ONE colour. Moves the LIGHTNESS and leaves hue and
// saturation alone. Keeping the hue is what makes this a family rule rather than a
// repaint: ICT's navy becomes a lighter ICT blue, Geography's green a lighter
// Geography green. The two books read as one series, told apart by weight rather
// than by colour.
//
// A dark colour (nearly all of them) goes lighter; a light one (English's yellow)
// goes darker instead, so the shift is always visible rather than running into the
// end of the scale. The lighter cap keeps large white cover type readable — at the
// ICT end this lands around 3.9:1, fine for display type but not somewhere to push
// further.
function tgShift(hex) {
  if (!hex) return hex;
  const [hu, s, l] = hexToHsl(hex);
  const target = l > 0.5 ? Math.max(0.16, l - 0.28) : Math.min(0.56, l + 0.28);
  return hslToHex(hu, s, target);
}
// The shifted SIGNATURE — the field colour of the landscape syllabus cover spread.
function tgCoverSignature(theme) {
  const t = THEMES[theme] || {};
  return tgShift(t.signature || t.primary);
}
// The DEEPENED primary — the field colour of every PORTRAIT cover. The literary,
// panel, classic, modern and science covers all paint their masthead, their bottom
// band and their grade/book-type line from `primary`; only the syllabus spread uses
// `signature` as its field. So a portrait Teacher's Guide needs this one to be told
// apart from the Learner's Book it shares a theme with, and shifting the signature
// alone (which is all that used to happen) left the two covers identical.
//
// It goes DOWN in lightness where tgShift goes up, and that direction is the whole
// point. A portrait cover carries the accent colour on the field — the tracked
// smallcaps tagline across the masthead and the AUTHORS label in the bottom band —
// and every theme's accent is a mid-lightness gold or orange. Lightening the field
// walks it straight into that accent: on Literature, the gold fell from 3.40:1 to
// 1.32:1 and simply disappeared. Deepening moves the other way, so the accent and
// the white title both gain contrast rather than lose it (gold 3.40 to 5.13, white
// 10.66 to 16.08 on Literature), and no theme's accent has to be repainted to keep
// up. The syllabus spread has no such accent on its field, which is why tgShift can
// afford to lighten and this cannot.
//
// The step is smaller than tgShift's for the same reason it is safe: it is measured
// against a floor rather than a cap, and a dark subject colour has less room below it
// than above. 0.13 is enough to read as a different book at a glance while leaving
// every theme clear of black.
//
// Deliberately a second function rather than a widening of the first: 16 of the 31
// themes give `signature` a colour of its own — English's cover is teal while its
// signature is yellow — so the two are not interchangeable, and shifting whichever
// one happens to be at hand would repaint the wrong thing.
function tgCoverPrimary(theme) {
  const t = THEMES[theme] || {};
  if (!t.primary) return t.primary;
  const [hu, s, l] = hexToHsl(t.primary);
  // A light primary has room to go much darker; a dark one only has a little.
  return hslToHex(hu, s, l > 0.5 ? Math.max(0.16, l - 0.30) : Math.max(0.10, l - 0.13));
}

module.exports = { THEMES, autoTheme, themeTypst, tgCoverSignature, tgCoverPrimary };
