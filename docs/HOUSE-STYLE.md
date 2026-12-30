# ZEPH Typesetting House Style — the authoritative guide

This is the **gospel** for typesetting every book with the engine. It is derived
strictly from how we actually typeset the reference books (English, Physics,
Biology). The **English Form 4 Learner's Book is the reference standard**: when in
doubt, match English. New books should need only a few per-book revisions because
everything below is handled by the shared engine.

See also: `TYPESETTING.md` (themes table + variants), `SERIES-GUIDELINES.md`
(ZEPH B5 front-matter detail), `LOCAL-LANGUAGE-GLOSSARY.md` (label translations).

---

## 1. One engine, per-book theme

`node src/typeset/typeset-docx.js "<book>.docx"` typesets one book. The theme is
auto-picked from the file name (`autoTheme` in `themes.js`); override with
`--theme <name>`. A theme sets colours, fonts, and a **variant** (the layout).

Build a ZEPH house-style theme with the `zeph({...})` factory in `themes.js`
(English/Physics/Biology family): pass a subject, a palette, and a variant; box
colours are derived from the palette automatically.

## 2. Variants — pick by content, not by subject

| Variant | Boxes? | Use for |
|---|---|---|
| `series` | flat (activities → headings) **but table-wrapped boxes are kept** | English; **all local-language books**; prose-heavy subjects |
| `science` | boxed (Learning Activities / Exercises in coloured boxes) | activity-heavy subjects (Physics, Biology, Maths, Computer Science, Grade 6 Science) |
| `classic` / `modern` / `literary` / `panel` | boxed, distinct identities | older standalone books (PE, Tech, earlier Lunda/Cinyanja) |

**Local languages follow English (`series`).** `series` gives the English flat
house style *and still renders a box for any activity/exercise the manuscript
puts in a table* — so we never force-flatten a real box, and never force a box
where the writer used flowing text.

## 3. ZEPH house style (shared by `series` + `science`)

- **B5** (176×250 mm); margins top 19 / bottom 16 / x 17 mm.
- **Fonts:** body + interior headings **Arial**; cover/title-page **Segoe UI**;
  running header **Times New Roman** italic. (Body text is **12 pt**.)
- **Front matter order:** cover → repeated title page → copyright/imprint → TOC →
  Authors → Foreword → Preface → Acknowledgement → Introduction → (Key
  Competences / Acronyms) → body.
- **Numbering:** silent roman from the title page, visible from ~Authors;
  arabic restarts at the first TOPIC/UNIT. Footer tilde `~ n ~`.
- **Cover by grade:** same grade = same cover **layout**, differing only by the
  theme's signature colour (centred masthead: eyebrow → big subject → accent rule
  → FORM tag → book type → hero photo → AUTHORS → logo).
- **Signatory** name is **bold**; title/org normal, kept as one tight block with
  ~16 mm signature space above.

## 4. Conventions baked into the engine (don't re-solve these)

- **Boxes are breakable** by default (long ones flow across pages); a box title is
  **sticky** so it never sits alone at the foot of a page.
- **Question numbering** (exercises/assessments): top items renumber 1..N (always
  start at 1); sub-parts a/b/c reset under each parent; literal "(a)" the writer
  typed is honoured and nests; a bare number above its figure is moved above it.
- **Tables**: text at body size (12 pt; ≥5-col tables step to 10 pt). A figure
  caption "Fig N:" / "Figure N:" attaches to its image.
- **Illustrations** are kept large for accessibility (small source diagrams are
  scaled up; CDC flags tiny pictures).
- **Acronyms** render "ABBR: full" (colon), preserving the writer's bold capitals.
- **Lists** keep the writer's real markers (a/b/c, 1/2/3, i/ii), not forced bullets.
- Stray artifacts (lone punctuation / single letters) are dropped.

## 5. Per-book revisions — the override sidecar

Editorial fixes live in `<book>.overrides.json` next to the `.docx` (manuscript
stays pristine, fixes are version-controlled). All keys are optional and default
off, so a change only touches the books that opt in. Keys:

**Cover / metadata / images**

| Key | What it does |
|---|---|
| `isbn` | ISBN on the imprint + back cover (no barcode) |
| `coverImage` | inject a cover photo (book with no hero image); path relative to the `.docx` |
| `coverColor` | pin this book's cover field colour (hex, with or without `#`), overriding the theme's own. A Teacher's Guide otherwise takes a shifted version of its subject's colour automatically, so its cover is distinguishable from the Learner's Book it shares a theme with — see `tgCoverSignature()` in `themes.js`. Only the cover changes; the interior is unaffected |
| `coverPalette` | the cover's own trim to go with a `coverColor` the theme's trim clashes with: `{ primary, primary2, accent, cyan, title }` — `primary` = level pill, corner wedges, picture backing, author box; `accent` = the rule under the title; `title` = the masthead, spine and back-cover lettering (otherwise the trim colour darkened, which only reads on a light field). Cover only; the interior keeps the theme's colours. Icibemba Form 3 LB/TG (silver) |
| `finishedCover` | the manuscript's own cover page image is already a complete, publication-ready cover (title, book type, authors, publisher/logo all baked into the graphic) rather than a plain hero photo — render it full-bleed and skip every template overlay (title text, byline, logo, motif), which would otherwise duplicate what the image already shows. Explicit opt-in only (a full-bleed image doesn't by itself say whether it's "finished" or just a big photo); the title page and back cover still get their normal templated text, synthesised from the theme's subject as usual |
| `authors` | override the author list (e.g. split "A and B" into two so the cover reads "AUTHORS"); an empty array (`[]`) hides the author byline on the cover entirely — when omitted, the engine already falls back to the names it finds in the manuscript's own front-matter "AUTHORS" bio section (each bio's opening bold name run) if the cover page itself carried no byline, so this override is only needed to fix names the fallback got wrong or to hide the byline |
| `images` | swap a source image by media filename (`{ "image12.png": { src, w } }`). A replacement is never cropped; add `crop: true` when it is an upscaled copy of the WHOLE picture, so the author's Word crop still applies at each use (one strip of three scenes cropped a different way in three places — Cinyanja G1 LB image31) |
| | To lift a whole book to print resolution, don't hand-write these: `node tools/upscale-images.js "<book.docx>" "<typeset.pdf>"` measures every picture's *effective* DPI in the built PDF (the template decides the printed size, so the PDF is the only honest measure), runs Real-ESRGAN on the ones under 300, resamples each back down to exactly what 300 DPI needs, and writes the `images` entries itself. `--dry-run` reports the plan first. A picture Word cropped can't be matched by size and must be named with `--map pN=imageN.png`, which upscales the already-cropped bitmap so the author's crop survives. |
| `imageToText` | replace a pasted equation-editor screenshot with plain typeset text, by media filename (`{ "image20.png": "15° × 111 km = 1665 km" }`) — for manuscripts where the working is a raster image instead of typed text (the screenshot's baked-in ClearType fringing shows as a visible colour halo once enlarged for print) |
| `setCaption` | set an image's caption, matched by `near` (existing caption) or `file` (media name) |
| `font` | set one book's whole typeface (body, headings, display) by name, e.g. `"Century Gothic"` for a local-language primary Learner's Book a reviewer wants in the CDC face (the engine already does this for the primary/ECE themes) |
| `theme` | force a theme by name, bypassing `autoTheme()`'s file-name guess (a TG whose title doesn't match its sibling LB's pattern, say) |
| `synthesiseCover` | force the engine to build a fresh cover from title/subject/booktype/author even when a cover-ish page was detected (its line shapes didn't match what the theme expects) |
| `coverTech` | `true` — on a computing (circuit-motif) cover, extra computer-science texture in the open field: faint syntax-coloured code lines top-left and a wireframe globe bottom-right. Front cover only (back stays bare). Computer Science Form 3 LB |
| `blackWhite` | render the whole interior in black/grey (CDC's Teacher's Guide requirement) while the **cover stays full colour** — every themed colour, box fill, and table zebra-stripe is forced to black/grey/light-grey. This is now the **default for any TG** (filename carries "TG" or "teacher"), so most books never need to set it; use `blackWhite: false` for the rare TG that must stay in colour, or `blackWhite: true` to force it on a Learner's Book (which otherwise keeps its colour) |
| `hyphenate` | `false`: no word is broken across two lines with a hyphen anywhere in the book (a reviewer marked every "repro-duced" break); `true` turns hyphenation back on for a theme that switches it off. A compound that must not split at its own hyphen ("semi-transparent") takes a word joiner after the hyphen via `editAll` (`"semi-\u2060transparent"`) |
| `raggedRight` | `true`: body text set flush left (ragged right) instead of justified — for an ECE book whose 18pt lines inside narrow activity boxes hold only three or four words, so justifying them opens wide gaps. Chitonga ECE Level 1 LB |
| `jpegQuality` | `90`: store the pictures in the finished PDF (and the cover spread) as JPEG at that quality, same pixels, instead of lossless — a picture book of Real-ESRGAN photographs drops from hundreds of MB to a few tens with no visible change (Cinyanja G1 LB: 425 MB to 61 MB). Masks and text are untouched. Any PDF: `node src/typeset/compress-pdf.js "<in>.pdf" ["<out>.pdf"] [--q 90]` |
| `tocTitle` | the contents page heading in the book's own words (a local-language book's own contents heading, e.g. Kiikaonde "Biji mu Kachi") instead of the theme's "Table of Contents" |
| `titleAgeLine` | an age line set under the book type on the **title page only** (an ECE reviewer's "YAAKA 4-5"); the cover and spine are untouched |
| `palette` | a book's own colours in place of its theme's: `{ primary, primary2, accent, cyan, signature }` re-derive the rules, table stripes and box colours the theme derives from them; `act` / `ex` / `alt` (`{ fill, border, title }`) set one box kind outright. Keys left out keep the theme's own. Computer Science Form 3 LB (CDC: match the green of its Teacher's Guide) |

**Text (whole-block)**

| Key | What it does |
|---|---|
| `fill` | write a value into a dotted placeholder after a label (Edited by…) |
| `replace` | swap a paragraph containing a substring (flattens formatting) |
| `replaceExact` | like `replace` but the block's **whole trimmed text** must equal `find` |
| `remove` | delete any block containing a substring (trim a section to fit) |
| `removeRange` | delete blocks from `from` up to (not incl.) `to` — for anchors sharing text |
| `removeWhereNext` | delete a block matching `find` only when the block right after it matches `next` (disambiguates a repeated heading) |
| `moveBefore` | lift the block containing `find` and re-insert it before the block containing `before` |
| `moveSectionBefore` | like `moveBefore` but moves a whole section (heading through to the next heading), not just one block |
| `moveToSectionEnd` | `[{ find, label? }]` — move every lesson summary that starts with the word `find` ("Kusufazo"), with the paragraphs/list items under it, to the end of its section (just before the next h1/h2/h3); `label` splits a run-in "Kusufazo Makande…" into a heading + paragraph so all summaries look alike |
| `splitBox` | `[{ at }]` — split an activity box that swallowed the next activity: the body line whose whole text is `at` ("MUSEBEZI 3: …") becomes the title of a new box holding everything after it |
| `oneActivityPerBox` | `true` or `{ keepLabels: ["Icilangililo"] }` — every activity in a box of its own, titled "WORD N" (WORD from `activityTitles`): run-in words leave the title for the body, a bold "WORD N" line inside a box starts a new box, and a loose "WORD N" heading/bold line becomes a box holding the paragraphs, lists, tables and pictures after it (up to the next heading, label or activity; `keepLabels` names labels that stay inside — an activity's worked example). Without a number only the word in capitals counts ("Ifyakucita: …" is a glossary entry). Icibemba G4 LB |
| `extendBox` | `[{ title, count }]` — the inverse: move the `count` blocks after a box (first box whose title contains `title`) into its body. With `near` instead of `title` (when every box has the same title), the box right before the block containing `near` is the one extended |
| `tableToBox` | `[{ findTable, into?, titleFromPrev?, title?, lead? }]` — an activity typed into a one-cell table (grey frame) instead of the activity box, matched by the cell's opening words: its lines become box content (short all-bold line → box sub-head, "1." / "a)" → list item, else paragraph; pictures last). `into: "prev"` continues the box just before the table; otherwise a new box titled by the cell's first line when it is "WORD N", or by the heading just before (`titleFromPrev`), or `title`; `lead: n` puts the first n lines above the box |
| `replaceBlocks` | replace a run of blocks between two anchors with freshly built ones — blockspecs: `para`/`head`/`h1`/`listitem`/`label`/`vspace`/`raw`/`numbond`; `raw` inserts a pre-built block object verbatim (e.g. grafting a table or list from elsewhere in the same book); `findTable` (instead of `find`) matches a table by the opening words of its first cell — e.g. a one-cell table holding a run of activities, swapped for a `raw` activity box |
| `insertText` | insert a new paragraph/heading before an anchor (lighter-weight than `replaceBlocks` when you're only adding, not replacing); an `items` entry `{ image: "<path relative to the .docx>", w }` adds a picture with the new text (an end-of-unit exercise's picture); `{ images: [{ image, w, cap }, …] }` adds a row of pictures side by side, each captioned (`cap`, e.g. "1)") |
| `mergePara` | glue a paragraph to the one before/after it (`glue: true`) — a sentence Word split across two paragraphs |
| `splitBefore` | force a paragraph break right before a matched substring (the inverse of `mergePara`) |
| `boldFind` | bold every run whose exact text matches `find` (e.g. math symbols like `∈`, `≠` that the importer left plain) |

**Text (in-place, preserves run formatting)**

| Key | What it does |
|---|---|
| `edit` / `editAll` | replace/delete a substring **inside** the first / every matching block; `edit` falls back to table cells when no block matches, and `editAll` takes in every cell too (a converted book can carry the end of a box as a one-cell table); a phrase split across formatting runs is still found; an `edit` with `late: true` (plus `after`) runs after the boxing passes, for a line that only exists once a box's one-column table is opened (it also reaches an end-of-topic assessment question; with `title: true` it edits the title of the first box after `after`, e.g. a duplicated EXERCISE number) |
| `editAnswer` | like `editAll`, but rewrites a qa part's own **answer** text (`.a`/`.aseg`) instead of its question — for a stray leftover option letter the manuscript's answer itself carries (e.g. "C use of basso continuo" on a question that isn't even multiple-choice) |
| `subtext` | replace a substring in **every run** containing it, keeping its bold/italic/colour |
| `wordFix` | `{ "wrong": "right" }`: repair whole words everywhere (text, table cells, cover lines), keeping formatting |
| `engineSpelling` | `false` opts a book out of its language's engine spelling list. By default every local-language book gets the lexicon's `spellings` (`{ wrong: right }`) and `spellingRules` (`[{ find, replace }]` inside any word, e.g. Icibemba `leemb` -> `lemb`) in lower case, Capitalised and ALL CAPS; the book's own `wordFix` wins on a clash, and the search text of its other edits is respelled to match. Add words to `src/typeset/lexicon/<lang>.json` only once a reviewer/CDC has confirmed them; collect candidates in `tools/lexicon/manual/<lang>-spelling-pending.json` |
| `retext` | change a run whose trimmed text equals `from` to `to`, keeping bold/italic/colour |
| `unbold` / `unitalic` | drop bold / italics from a run whose trimmed text matches |
| `boldToItalic` | drop bold **and** set italic on a matching run |
| `recolor` | recolour runs by existing colour and/or exact text (`{ from?, to, text?, bold? }`) |
| `italiciseFrom` | italicise the value after a label prefix (GENERAL/SPECIFIC COMPETENCE…), label stays roman |

**Headings & structure**

| Key | What it does |
|---|---|
| `asHead` | reclassify a coloured section heading (h1/h2) to plain **bold-black** `head` |
| `asSection` | inverse of `asHead`: promote an inline heading to a **styled section head** (own page, accent title + rule, listed in TOC) — for back-matter GLOSSARY/REFERENCES, or a local-language front-matter heading the lexicon does not know (Icibemba "BA KALEMBA BA ICI CITABO"), which would otherwise be demoted to a sub-heading |
| `insertHead` | insert a heading before an anchor; `as:"h2"` makes it a sub-topic (flows into TOC), `near` disambiguates a repeated anchor |
| `centre` | centre a heading matched by exact text (passage / picture / story titles) |
| `recolorHead` | give a heading (by prefix) a specific fill colour |
| `activityHeadsBlack` | render every Activity/Exercise heading bold black instead of the accent colour |
| `pageBreakBefore` | insert a page break before the first block containing the text |
| `midSentenceLower` | `["Mau", "Mvekelo", …]` — lowercase the listed words where a find-and-replace left them capitalised inside sentences ("kuwelenga Mau ndi ziganizo"): body text only, after a lowercase word or comma; headings and bold labels keep their title case. Cinyanja G1 LB |
| `stickyBetweenHeads` | `true` — a line that opens with a bold label ("Luso Lapadela: …") and sits between two headings (under the topic stack, over "Nchito 1") stays on the page with the heading below it, so the stack above is never stranded at a page foot. Cinyanja G1 LB |
| `keepBoxesWhole` | `true` — an activity box shorter than `keepBoxMm` (default 180 mm) moves to the next page whole instead of breaking. Off by default (whole boxes leave white space); for picture books (ECE), where a break puts the instruction on one page and its picture on the next |
| `boxAlternatives` | `true` or `{ also: ["^Learner['’]s Activity"] }` — every "Alternative Activity" in a box of its own, one style (theme box `alt`), whatever shape a PDF-converted manuscript left it in: a grey box opening "Alternative Activity", a loose heading with its paragraphs (up to its "Expected Competences" line), or run on inside the Learning Activity box above. "Expected Competences:" goes bold; plain boxes that are later pages of an activity box are joined back to it. `also` adds the book's other names for the same thing. Computer Science Form 3 LB |
| `liftCrossCutting` | `true` — each topic's CROSS-CUTTING ISSUES table lifted out of the exercise box that swallowed it, all one shape: the heading on its own, then issue (bold) and description two columns wide, rows the PDF split in two joined back; an exercise drawn in the same table goes back in front as its own box. Computer Science Form 3 LB |
| `boxRange` | **runs after the boxing passes** (passes/reshape.js), like every key down to `mergeTables`: `[{ from, to?, count?, near?, toNear?, kind: "act" \| "alt" \| "ex", title?, titleFromFirst?, into?, rest? }]` — the blocks from the one containing `from` through the one containing `to` become a box of their own, splitting any box they start or end in (what follows goes back into the flow, or `rest: "box"` keeps it boxed). `titleFromFirst` uses the first line as the title; `into: "prev"` appends them to the box just before instead. Computer Science Form 3 LB |
| `unboxRange` | `[{ from, to?, count?, near? } \| { title, near?, keepTitle? }]` — text that landed inside a box (to the end of that box without `to`) goes back to plain body text; `{ title }` opens up the whole box |
| `boxHead` | `[{ find, near? }]` — a line inside a box shown at the box-title size and colour ("Part A" inside an activity whose "Part B" is a box of its own) without the gap a box of its own adds. Computer Science Form 3 LB |
| `keepNext` | `[{ find, near? }]` — a line inside a box kept on the same page as the line after it (a 2-line "Expected Competences:" otherwise left alone over the page); it runs last, so it can name a retyped code line, and it extends a group the line already closes (a bold lead-in kept with its paragraph) |
| `splitTable` / `dropTable` | `["text"]` — a (one-cell) table holding an activity: its lines back as paragraphs, list items kept / the table deleted (its content rebuilt elsewhere) |
| `keepWhole` / `newPage` | `[{ find, near? }]` — that box moves to the next page whole when it does not fit / a page break before that block |
| `runOn` | `["Sub-Topic 3.11.1"]` — that sub-topic runs on after the text above instead of opening a fresh page; `{ find, near }` takes the first such heading after the block containing `near`, for a book whose units repeat the same sub-topic titles (Icibemba F3 LB: "ICIPANDE CALENGA BUTATU: UKULEMBA") |
| `boldLead` | `["What You Should Learn:" \| { lead, near }]` — the label bold wherever it opens a paragraph (or only the first after `near`) |
| `codeConsole` / `codeSql` | `true` — every Python console session (`>>>` / `...` lines and their output) / every SQL statement line in the code font |
| `mergeTables` | `[{ first, second }]` — one table the PDF's page break cut in two joined back (a heading between them goes first) |
| (engine, `joinBrokenLines` books) | `unwrapBoxTables` opens one-column tables inside activity boxes (a box page from the old PDF); `joinCompetenceTails` joins "Expected Competences:" lines and lower-case sentence tails cut by the PDF's line ends (never code, a bold label, or across bold → plain). With `reboxExercises`, `exerciseBarBack` puts an EXERCISE bar stranded over the next section back over the scenario + lettered questions above it |
| `replaceSection` | swap a whole section body (heading → next section) for supplied `items` (markdown-ish: `**bold**`, `*italic*`, `$math$`, `## sub-head`); optional `rename`/`until` |
| `recase` | change a block's case (`{ startsWith, to: "sentence" \| "title" \| "upper" }`, default `"title"`) — e.g. an ALL-CAPS label the house style wants in sentence case, or a Learning Activity/Exercise/Assessment box title a manuscript left inconsistently cased (`to: "upper"`) next to sibling boxes that are ALL-CAPS |
| `setHeading` | force a block to render as a specific heading kind (`as: "label"`, etc.) — for a heading the importer classified wrong — `unit: true` also marks an h1 as a unit (body start, contents level 1) when its wording is not a recognised Unit word; `near` limits the match to 15 blocks either side of an anchor, and `closest: true` then takes the copy nearest the anchor (a label like "Zocita" repeated under every activity) |
| `uniformLabel` | `[{ prefix, text }]` — one look for a recurring section label typed several ways (bold heading, run-in bold lead, orange label, with or without a stray topic code like "4.1.4.1.1"): every top-level block opening with `prefix` (any case) becomes a label reading `text`, and words run in after it move to a paragraph just below. Icibemba G4 LB: "Ifilekabilwa ukwishiba", "Icilangililo", "Imibombele ileenekelwa" |
| `styleLists` | `true` — honour lists set by the paragraph style alone (Word List Bullet / List Number, with the `numPr` in styles.xml); without it those lines import as plain paragraphs. The numbers of a List Number style run on through the book, so restart them with `setMarker`. Icibemba ECE TG |
| `termInFront` | `true` — the first `termPages` page stays the last front-matter page (roman folio) instead of opening the body, so a book with an odd count of front pages starts unit 1 on a right-hand page with no blank page. Icibemba ECE TG |
| `afterListGap` | the room above a heading that follows a list (house `28pt`), to pull a stranded end-of-unit section back without forcing page breaks. Icibemba ECE TG |
| `centrePara` | centre a paragraph (and, inside an exercise, its "lead" part) rather than justify/left-align it — matches a manuscript's own centred diagram or ASCII layout |
| `justifySection` | undo the imprint's auto-centring for one front-matter section (its title up to the next section) — for a section whose title the importer could not see (typed in a floating text box), so its justified text was swept into the centred imprint |
| `monoLines` | render a block as monospace, preserving every literal space — for an ASCII-art diagram or aligned columns the author built with spaces in Word |
| `codeBlocks` | `["text" \| { from, to?, until?, near?, late?, with? }]` — program code in the coding font (theme `codeFont`, default Cascadia Code — install it in the user fonts folder), upright, flush left, no ligatures; `late: true` for lines a `splitTable` gives back, `with: [lines]` retypes them (leading spaces kept). A `replaceBlocks` blockspec `{ code: "    print(x)" }` adds one code line; `with: []` deletes the lines from..to. A code line too long for the measure wraps under its own indent plus two characters |
| `fixExercise` | repair a mis-parsed exercise/assessment heading: `renumber: true` renumbers it in place, `heading: "EXERCISE 9"` overwrites a wrong/missing title (matched via `match` + `near`), `parentBefore` fixes a lettered sub-part that lost its parent number |
| `tocDepth` | how many heading levels the table of contents lists (default 2: top-level + one sub-level) |
| `tocUnitsOnly` | `false` also lists front/back matter (Authors, Foreword, References, …) in the TOC, not just units/topics |

**Lists / questions / tables**

| Key | What it does |
|---|---|
| `setMarker` | force the list marker of a question/answer part (when a diagram throws numbering off); `all: true` sets it on every matching line |
| `unlist` | convert a paragraph the importer mis-parsed as a list item back to a plain paragraph. `{ find, renumber: true }`: the line was item 1 of its list (an instruction numbered with the items under it) — the numbered items after it count again from 1 (Cinyanja G1 LB) |
| `dropMath` | delete a stray math segment by exact Typst source |
| `tables` | rebuild a badly-built table as an explicit grid |

**Images:** generate with **gpt-image-2, `quality: "high"`** (raised from the
old `"low"` cost-saving default — print sharpness now wins over the small
per-image cost difference). Prompt for Zambian context, gender balance,
disability inclusion, and youth where relevant; keep the replacement's own
file extension and a like-for-like aspect ratio.

- **Generate through the gpt-image-2 API directly, never the ChatGPT
  consumer app.** The ChatGPT app bakes a small visible watermark into
  every image it generates; the raw API output carries none. Using the API
  is the fix — not a crop or an edit pass afterward. If a supplied image
  ever does carry a ChatGPT (or any other) watermark, don't ship it:
  regenerate it cleanly rather than trying to paint over or crop out the
  mark.
- **Don't hand-roll the generation.** `npm run art:gen -- "<book.docx>"`
  (`node tools/genimage.js`) reads a `<book>.artprompts.json` sidecar (one
  prompt per figure, plus an optional `cover` entry), calls the model, takes
  each result through Real-ESRGAN to print resolution, and writes the
  `images` / `coverImage` entries into the book's overrides itself. It
  appends the standing requirements below to every prompt, so a spec file
  carries only what its picture must *depict*. Needs `OPENAI_API_KEY` in the
  environment. `--dry-run` prints the plan and the full prompts without
  calling anything; `--only`, `--force` and `--no-upscale` narrow it.
  Budget the time: Real-ESRGAN splits each frame into pieces on this hardware
  and takes minutes per picture, not seconds — a 1536x1024 frame taken to
  1800px wide measured **893s (~15 min)** at the default `--tile 128`, in six
  pieces, with no tile-grid or seam artefacts in the result. `--tile` sets the
  per-pass working set; 256 and above will not allocate here. Note that tile
  size does NOT change how many pieces a frame is cut into — that is
  `MAX_PIECE_PX` in `tools/lib/esrgan.js` — so it makes each piece's passes
  cheaper, not fewer.
- **Name each figure the way the manuscript spells it in `word/media/`** —
  `image8.jpeg`, not `image8.png`. The spec key becomes the key of the
  book's `images` override, and an override keyed to a picture the manuscript
  does not contain is read by nothing: the book re-typesets with its old
  artwork while the log says every figure was generated. The generated file
  itself is always written as PNG whatever the original was. `genimage.js`
  checks the spec against the .docx and refuses to run on a name the
  manuscript has not got.
- **Replace any picture or illustration that isn't clear** with a sharper one
  of the same subject (via the `images` override) — don't leave a blurry
  scan, a low-res clip-art, or a muddy photo in a finished book.
- **The people shown must be the age the book's own grade/level actually
  serves** — not older, not younger. This is a house-style rule for *every*
  book, checked at every image swap, not a one-off:
  | Level | Depicted age |
  |---|---|
  | ECE 3-4 | 3-4 years old — mostly cartoon/very young children |
  | ECE 5-6 | 5-6 years old |
  | Grade 4 | ~10 years old |
  | Form 4 | 16-17 years old (youths) |
  | Form 5-6 | 18-19 years old (youths) |

  Grades outside this table aren't pinned to an exact age yet — treat each
  primary grade as roughly one year older than the last (Grade 1 the
  youngest, climbing toward the Grade 4 anchor above and beyond), but
  confirm with the team before treating a specific untabled grade's age as
  settled. The one exception to "match the learner's own age": an image
  illustrating a mother, father, or family scene may show adults (and
  younger siblings) — but if the image is meant to depict *the learner*
  practising the skill the page teaches (cooking, laundry, bed-making, …),
  it needs to show someone the book's own age, not a parent or a much
  younger child standing in for them.

> This table covers the overrides you'll reach for most often. The engine
> recognises many more (each is a niche, one-off fix added for a specific
> manuscript problem) — the definitive, always-current list is every
> `ov.<key>` read in `applyOverrides()` in `src/typeset/overrides.js` (plus a few
> read directly by `typesetOne` in `typeset-docx.js`):
> `grep -ohE "ov\.[a-zA-Z]+" src/typeset/overrides.js src/typeset/typeset-docx.js | sort -u`. If a
> problem you're hitting sounds oddly specific, search there before adding a
> new primitive — there's a decent chance it already exists.

## 6. Workflow for scaling (many books)

1. **Shared first** — theme + glossary labels + conventions live in the engine, so
   every book benefits at once. Do engine work once, not per book.
2. **Batch** — typeset every queued book to a first draft in one pass.
3. **Proofread + revise** — the user proofreads each book; fixes go in that book's
   overrides sidecar. Because the foundation is solid, expect only a few per book.

Old binary `.doc` files won't parse — convert with LibreOffice first:
`soffice --headless -env:UserInstallation=file:///C:/temp/loconv --convert-to docx --outdir <dir> "<file>.doc"`.

## Covers: back cover and spine (publisher rule, October 2026)

- **Back cover** is plain: the cover colour, a white box for the ISBN and barcode,
  and at the foot the ZEPH logo over "Printed by Zambia Educational Publishing House".
  It never repeats the front cover's level / title / book type.
- **Spine**: a book of more than 112 pages gets a spine. The engine writes a second
  PDF next to the book, `<book> - cover spread.pdf` (back cover | spine | front cover
  on one sheet, for the printer). The spine shows the book name and the level, the
  book type when the spine is long enough, and the ZEPH logo at the foot. Its width is
  pages × 0.055 mm + 1 mm (80 gsm paper); set `"spineMmPerPage"` in a book's
  overrides for other paper. Landscape syllabus books are not included.
- **Trim allowance**: the printer trims covers by 2 mm on every side, so the cover spread is 2 mm larger
  all round: each cover is scaled up evenly (about 1.6%) from its spine edge so its own artwork fills the margin (no spliced strips, so no joins inside a cover). Change
  with `"coverTrimMm"` per book.
- **Covers inside the book** (`"coversInBook": true`, on trial with the Kiikaonde Form 1
  TG): the spread (back | spine | front, with the trim allowance) becomes page 1 of the
  book PDF, as with the syllabuses, instead of a separate front page, back page and
  "cover spread" file.
