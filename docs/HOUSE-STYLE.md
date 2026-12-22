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
- **Wording (the finished books' practice, settled 2026-11-16 on the CTS Grade 3 LB):**
  no serial comma — "Swimming and Entrepreneurship", not "Swimming, and …" (a comma
  that ends a clause, "loud or soft, and describe its rhythm", stays); the curriculum is
  the **Competency-Based Curriculum**; the Foreword, Preface and Acknowledgement make
  one pass (welcome → subject → topics by their own names → closing hope) with no
  paragraph restating another. These are manuscript text: fix them in the book, not
  in the engine.

## 4. Conventions baked into the engine (don't re-solve these)

- **Boxes are breakable** by default (long ones flow across pages); a box title is
  **sticky** so it never sits alone at the foot of a page.
- **A TOPIC always opens a new page; a SUB-TOPIC does not.** A sub-topic follows its
  topic's introduction on the same page when that introduction is short, and takes a
  fresh page only when there is no room left — which is what ordinary flow does once
  the heading is sticky. Never decide this by reading `here().position().y`: measuring
  how far down the page the layout has reached and breaking on the answer is circular,
  Typst stops converging, and the damage shows up as wrong page numbers in the footer
  rather than as a bad break. A syllabus is unaffected — its YEAR banners still open
  their own page.
- **Every heading is sticky, and the sticky belongs on the outermost block.** A heading
  wrapped in `layout(…)` or in the reservation block that guards against a heading with
  only a line or two beneath it hides its own stickiness from the flow: the flow sees
  the wrapper, so the heading can still end a page alone.
- **A numbered list reserves the same marker column for all of its items**, wide enough
  for two digits, so "1." and "10." start their text at the same place and a long list
  keeps a clean left edge. Bullets keep their own narrow column.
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
- **The imprint page is centred throughout** — the copyright statement, every credit
  label (ISBN, Edited by, Illustrated by, Cover and Book Layout, First Published by,
  Printed by) and every name under one. A label is bold with a gap above it however
  the manuscript styled it, including where the weight came from a Word Heading
  style; a label the manuscript styled as a Heading does **not** end the imprint, and
  a next label typed onto the tail of the ISBN's dotted placeholder is given its own
  line. The **Cover and Book Layout** credit always starts with ours. A name the
  manuscript already gives there (a book laid out by hand before it reached us, most
  often a PDF from a manual typesetter) is **kept on the line below ours**, not removed
  (user, 2026-12-22) — unless it is one of the book's own authors (sidecar `authors`,
  cover byline or AUTHORS section, matched by surname) or a dot-leader placeholder.
- **Hand signatures on the front matter.** A Foreword / Preface / Acknowledgement
  signatory who is Noriana Muneku (PS), Dr Beatrice Chirwa (ZEPH Board Chairperson) or
  Agness Mumba Wilkins (ZEPH MD) prints their signature above the name, in every book
  (user, 2026-12-22). The files are `src/typeset/assets/sig-*.png`, all re-inked the
  same near-black and sized per signer so the letters match; the `SIGNERS` table in
  typeset-docx.js matches them by surname. Anyone else keeps the blank signing space.
- **A table the author split in Word** (two `<w:tbl>` elements with a blank paragraph
  between) is glued back into one, so the header band repeats on every page the grid
  continues onto instead of the second half running on unlabelled.
- **Uniform by the book's own majority.** The Teacher's Guide section labels
  (Teaching and Learning Materials, Teacher Facilitation Procedure, …) are bold
  sub-heads everywhere, inside activity boxes included. Where a manuscript sets the
  same words sometimes as a field label and sometimes as a sub-head, whichever form
  that book uses more often wins and the stragglers are brought over to it. A bold
  line ending in a colon is a field label only if it reads like a field *name* (at
  most six words, no comma) — an instruction that happens to end in a colon is an
  ordinary sub-head.
- **A box title gets the same space-normalising every other text path gets**, so an
  author's stray run of spaces cannot survive into the largest type on the page
  ("LEARNING ACTIVITY 1:   Listening to …" beside forty headings with one space).
- **An answer that the manuscript split across two paragraphs is set in one face.** The
  tail arrives as an indented lead part after the question, which used to print roman
  under its own italic first half; an indented lead already means "this continues the
  part above", so when that part carries an answer the lead takes the answer's italic.
- **The last glossary definition never stands alone on a page.** The second-to-last
  entry is bound to the last, the same one-item-deep sticky `qaparts()` uses on a run
  of sibling answers.
- **A sticky wrapper changes where an item may break, never how it sits.** Zeroing a
  sticky block's `above`/`below` strips the spacing its unwrapped siblings keep, and
  one bullet list then prints with two different leadings.
- **A heading never capitalises a function word in the middle of itself** — "Applying
  Voice Leading Rules in Harmony", not "… In Harmony". Runs on every book, because this
  is orthography rather than a house preference: a proofreading round on the Musical
  Arts Form 5 Teacher's Guide marked about forty-five of them, and the same fault was
  then found in thirteen of the books already typeset here. Deliberately narrow — only
  articles, coordinating conjunctions and short prepositions, never a participle like
  "Using"; a heading that shouts throughout is left alone; the first and last word keep
  their capital; and only a word written "Xxx" is touched, so an acronym or an all-caps
  span inside a mixed heading survives.
- **One space after a box title's label colon.** The general space-collapsing leaves a
  double space alone, since some authors still double-space after a full stop in prose;
  right after "LEARNING ACTIVITY 3:" it is a slip, and it showed on 24 titles across ten
  books beside hundreds of siblings setting one.
- **A question is never hyphenated, and its answer is always italic.** `doc()` tunes
  `costs.hyphenation` for body prose; an exercise or assessment question is not prose
  but a short numbered instruction, so `qaparts` refuses hyphenation outright and a
  word is never split across two lines inside a box. The expected answer beneath it is
  marked by italic and by nothing else — no highlight, no "Possible answer:" label — so
  `answer()` italicises the runs themselves rather than merely asking for italic around
  them, which a manuscript's own roman runs used to override.
- **A box heading that is only a label ends without punctuation.** "EXERCISE 4.",
  "EXERCISE 2:" and "EXERCISE 3 (PROJECT)." lose the trailing mark, because nothing
  follows it and the same element would otherwise print three ways through one book. A
  heading where the colon actually introduces something ("EXERCISE 2: Match the
  columns") keeps it.
- **Exercise boxes hold their whole exercise**: the word bank of a "complete the
  sentences using the words in the box" exercise ("Paper – Collage – Glue") is box
  content, not a heading that ends the box. A multiple-choice line missing the space
  before an option letter ("Sleeping(b) Reading") is spaced out.
- **A digit typed inside a box label is ignored when the label is classified**, so
  "EXER1CISE 1" still becomes an exercise box — the same tolerance "EXRCISE" and
  "ACTIVTY" already had. It matters more than it sounds: an unrecognised label means the
  whole text box is walked past and **nothing is emitted for it**, which is how the Food
  and Nutrition Form 2 Learner's Book silently lost four exercises and thirteen
  questions. The heading still prints as the author typed it, so correct the visible text
  with `fixExercise`. The engine now also **warns when it discards a text box** that
  carried more than one paragraph, naming its title, because a dropped box leaves no
  trace on the page and is otherwise invisible.
- **A GLOSSARY is put in alphabetical order.** Authors add terms as they think of them,
  and a glossary a reader cannot look a word up in is not doing its job. Sorting is by
  term, case- and accent-insensitive, ignoring a leading article, with a hyphen read as a
  space ("Ready-to-eat food" files under R, before "Recipe"). Two guards: a glossary that
  groups its entries under single-letter dividers (A, B, C …) is left alone, since moving
  entries without regrouping them would file words under the wrong letter; and the
  entries must form one unbroken run of blocks, so nothing the author put between two of
  them is stepped over. Already-ordered glossaries come out untouched.
- **A table caption drops the same page marker a figure caption does**, so every LIST OF
  TABLES line resolves to a live page number. `loentry()` finds a caption by the label it
  left behind; figure captions got one through `figcaption()`, table captions — ordinary
  sticky paragraphs with a bold "Table N:" label — did not, so their lookups all missed
  and fell back to the page number typed in the manuscript. Authors type none, so the
  Food and Nutrition Form 2 Learner's Book printed ten table entries with no page numbers
  facing thirty-two figure entries that all had one.
- **A hand-typed List of Figures / List of Tables is reconciled against the real
  captions**: an entry that names nothing in the book is dropped and the rest take the
  numbers their captions actually bear, because `loentry()` resolves a page number by
  that number. The **wording is left as the author wrote it** — only the number is
  load-bearing — and if more than a third of the entries would have to go, the list is
  left alone and the mismatch reported instead.

## 5. Per-book revisions — the override sidecar

Editorial fixes live in `<book>.overrides.json` next to the `.docx` (manuscript
stays pristine, fixes are version-controlled). All keys are optional and default
off, so a change only touches the books that opt in. Keys:

**Cover / metadata / images**

| Key | What it does |
|---|---|
| `isbn` | ISBN on the imprint + back cover (no barcode) |
| `anonymous` | `true`: the **Dummy** — the copy printed for CDC/tender evaluation, which is judged blind (books have been disqualified for carrying ZEPH marks). The preliminary pages that identify the book go (title page, copyright/imprint, author bio, editors, foreword, preface, acknowledgement); the contents page, Introduction, competences and other front matter stay (user, 2026-11-22). The cover keeps its title but loses the logo and the author byline; the spine loses its logo; the back cover is the bare colour field (no logo, "Published by" or ISBN box); the template prints no publisher name anywhere; `isbn` is ignored. Normally not set in the sidecar: `node src/typeset/typeset-docx.js --dummy <book>.docx` turns it on for one build and writes `<book> - Dummy - typeset.pdf` / `- Dummy - with cover spread.pdf` beside the named build, so one sidecar makes both. **House rule (2026-11-22): every final book is delivered twice** — `<Book> - Ready for Printing.pdf` (named, kept for the sale print run) and `<Book> - Dummy Ready for Printing.pdf`; proofreading stages get the named book only. Body text that names the publisher is not touched by `anonymous`; take it out of the Dummy only with `dummyOverrides`. Pictures in the manuscript itself are not touched: a mock-up cover with a logo or author name baked in must be cropped to a word-free part (`images`). Economics Form 5 LB |
| `dummyOverrides` | `{ <any key>: … }` applied to the **Dummy only** (`--dummy` / `anonymous`), never the named book: e.g. `{"remove": ["Mwila, J. (2025)"]}` drops a reference to one of ZEPH's own titles from the evaluation copy while the book sold keeps it. List keys are appended to the sidecar's own; other keys replace it. Integrated Science Grade 6 LB (2026-11-23) |
| `backCover` | `true`: the house back cover (logo, "Published by", ISBN box) for a portrait layout outside the series/science family — the literary, panel and classic layouts never make one, so a long book had no cover spread and no spine. Back and spine take the front's own field colour with light lettering. Literature in English Form 1 TG (2026-10-29) |
| `coverBooktypeSize` | the book-type line on the series front cover ("LEARNER'S BOOK"), e.g. `"24pt"` (default 18pt) — CDC's "increase font size" there (Geography Form 1 LB, Nov 2026) |
| `coverImage` | inject a cover photo (book with no hero image); path relative to the `.docx` |
| `coverArt` | `"faith"`: on the science-family cover, gold eight-point rosettes flank the form badge (a pale twin on the left, faint halo rings in the corner, a large quiet echo bottom-left) instead of the orbit/earth rings; the picture sits in an arched, round-topped window with a gold keyline and an apex diamond; the title rule carries a centre diamond. Opt-in; Religious Studies Form 5 TG |
| `coverColor` | pin this book's cover field colour (hex, with or without `#`), overriding the theme's own. A Teacher's Guide otherwise takes a shifted version of its subject's colour automatically, so its cover is distinguishable from the Learner's Book it shares a theme with — see `tgCoverSignature()` in `themes.js`. Only the cover changes; the interior is unaffected |
| `spineWidth` | spine width in mm for the printer's cover spread, when the printer gives the figure. **House rule (2026-10-19): a book of more than 112 interior pages (the two cover pages not counted) gets a spine**: typeset-docx.js then also writes `<book> - cover spread.pdf` (back | spine | front, B5 books; see `src/typeset/cover-spread.js`). Without this key the width is ceil(interior pages / 2) × 0.10 mm (80 gsm). The spine reads top to bottom: subject, form/grade, book type, with the ZEPH logo at the foot. **House rule (2026-10-22): this spine format is fixed** — capitals; the form/grade in the cover's darker colour; no author and no level line on the spine. **The back cover (amended 2026-10-22) carries the ZEPH logo, "Published by / Zambia Educational Publishing House" and the ISBN box — nothing else**: no title, subject, level ("Secondary Education Ordinary Level"), form/grade or book type ("Teacher's Guide"), no blurb. Check both the spread's back panel and the book's last page. **Delivery (2026-10-22): the book goes out as ONE file** — `<book> - with cover spread.pdf`: the spread as page 1, then the interior from the title page, plus a blank last page when the interior is odd — never the book and the spread as two separate files |
| `finishedCover` | the manuscript's own cover page image is already a complete, publication-ready cover (title, book type, authors, publisher/logo all baked into the graphic) rather than a plain hero photo — render it full-bleed and skip every template overlay (title text, byline, logo, motif), which would otherwise duplicate what the image already shows. Explicit opt-in only (a full-bleed image doesn't by itself say whether it's "finished" or just a big photo); the title page and back cover still get their normal templated text, synthesised from the theme's subject as usual |
| `authors` | override the author list (e.g. split "A and B" into two so the cover reads "AUTHORS"); an empty array (`[]`) hides the author byline on the cover entirely — when omitted, the engine already falls back to the names it finds in the manuscript's own front-matter "AUTHORS" bio section (each bio's opening bold name run) if the cover page itself carried no byline, so this override is only needed to fix names the fallback got wrong or to hide the byline |
| `images` | swap a source image by media filename (`{ "image12.png": { src, w } }`). `side: false` takes a picture the author floated beside the text out of the two-column layout so it prints as an ordinary full-width figure — the side column caps a picture at half the measure, so this is the answer to a reviewer's "enlarge this diagram" on a side picture (Physics Form 2 LB, CDC return Oct 2026) |
| | To lift a whole book to print resolution, don't hand-write these: `node tools/upscale-images.js "<book.docx>" "<typeset.pdf>"` measures every picture's *effective* DPI in the built PDF (the template decides the printed size, so the PDF is the only honest measure), runs Real-ESRGAN on the ones under 300, resamples each back down to exactly what 300 DPI needs, and writes the `images` entries itself. `--dry-run` reports the plan first. A picture Word cropped can't be matched by size and must be named with `--map pN=imageN.png`, which upscales the already-cropped bitmap so the author's crop survives. |
| `watermark` | **Off-switch only — removal is already automatic.** Pictures made by an image generator often arrive with the generator's badge burnt into a corner ("AI-Generated", "Made with AI" — a flat off-white pill with dark lettering). The engine finds these and paints them out on every book, rebuilding the pixels the badge covered from the picture around it, so nothing is cropped away and the rest of the picture is untouched (`src/typeset/dewatermark.js`). Detection is narrow by design — a flat neutral plate, neutral lettering, rounded ends, label-sized, tucked into a corner — so a coloured lozenge or a numbered step header that the artwork itself contains is left alone. Set `"watermark": false` at the top level to switch it off for a whole book. To excuse one picture, or to point at a badge the detector can't see, use that picture's entry in `images`: `{ "image3.png": { "watermark": false } }`, or `{ "image3.png": { "watermark": { "x": 1285, "y": 14, "w": 236, "h": 62 } } }` (a box, or a list of them; pixels, or `0..1` fractions of the picture so the same box still fits its upscaled twin). The build log names every picture it cleaned. |
| `embedJpeg` | **Off-switch only — the re-encode is already automatic.** Print artwork is STORED as PNG (CLAUDE.md: never JPEG, because an upscale re-encoded at every step accumulates artefacts in the file later work is done from). Embedding it in the PDF is a separate question, and the engine answers it differently: on its way into the compiler`s workspace each staged copy of a photograph is re-encoded to JPEG at quality 92 with chroma subsampling OFF (4:4:4, so coloured edges and lettering stay sharp). Nothing on disk is touched — only the copy that goes into the PDF. It matters because a 300 DPI photograph costs roughly fifteen times as much embedded losslessly: the Grade 1 CTS Learner`s Book went from 9 MB to 277 MB the moment its 81 pictures reached print resolution. Two guards decide what is converted: a picture with ANY transparency is refused (JPEG has no alpha channel, so a cut-out would come back on black), and so is a picture that does not actually shrink — which is what keeps line art, flat-colour diagrams and screenshots as PNG, since those are both the pictures PNG already codes well and the ones JPEG would ring on. Set `"embedJpeg": false` for a book that must stay lossless end to end, or `"embedJpegQuality": 96` to raise the quality. The build log names the count and the saving. |
| `britishEnglish` / `proseCheck` | **Off-switches only — both run automatically.** These books are written in British English and nothing enforced it, so a manuscript spelling "colour" on one page and "color" on the next printed both. `britishEnglish` converts every word that has ONE British counterpart — the -our and -ise families, centre/fibre/litre/theatre, defence/offence, travelled/modelled/labelled, grey, plough, mould, aluminium, jewellery, skilful, catalogue, aeroplane, maths — preserving each word`s own case, and with a stoplist so `size`, `prize`, `maize` and `seize` are never touched (`src/typeset/british-english.js`, applied in import-docx.js so every later pass that matches on wording sees the spelling that will print). The genuinely AMBIGUOUS pairs are deliberately absent and left to a human: program/programme (a computer program keeps the short form in British English too), the BARE practice/practise, licence/license and meter/metre, tire/tyre, draft/draught. Only the bare word of such a pair is ambiguous, so the unambiguous members of its family ARE converted: `practicing`/`practiced` are always the verb (a noun has no -ing or -ed form) and become practising/practised, and millimeter/centimeter/kilometer are always the length and become -metre, while the bare `practice` and `meter` stay for a human to judge. `proseCheck` REPORTS — it never edits — on a short list of slips with an obvious reading: a missing "to" ("tools we use make things"), an extra one ("makes them to feel welcome"), a word typed twice, a space before a full stop, a/an against the following sound, and a line that reads as a question but carries no question mark. A missing word cannot be restored by rule, so the build log quotes the line and the correction goes in through `subtext`, where it is reviewable and version-controlled. Set either to `false` to switch it off. |
| `keepUnmarked` | `["exact line"]`: lines the question-mark fixer must leave alone — a line of verse that only reads like a question ("Is full of peppers and, with the last", Literature in English Form 5 LB) |
| `imageToText` | replace a pasted equation-editor screenshot with plain typeset text, by media filename (`{ "image20.png": "15° × 111 km = 1665 km" }`) — for manuscripts where the working is a raster image instead of typed text (the screenshot's baked-in ClearType fringing shows as a visible colour halo once enlarged for print) |
| `imageToTable` | replace a pasted screenshot of a **table** with a real typeset table, by media filename (`{ "image23.png": [["Broad Topic", "Example"], ["Farming", "…"]] }`, or `{ "image25.png": { "rows": [...], "noHeader": true } }`). The first row becomes the house header band unless `noHeader` is set; a cell may carry `**bold**` / `*italic*` / `$math$`. Use it wherever an author pasted a Word table as a picture: as a picture it cannot pick up the header band, its rules and type clash with the real tables around it, and it is stuck at screenshot resolution. The Geography Form 2 Learner's Book had one on printed p75 sitting directly beneath a real table of the same columns, which is the uniformity rule's plainest failure. Add `"sheet": true` (`{ "image3.png": { "sheet": true, "rows": [...] } }`) for a screenshot of a SPREADSHEET: it is drawn as the engine's spreadsheet grid (column letters, row numbers), matching the grids the book already draws — the ICT Form 2 TG's two ~100 DPI Excel screenshots (Exercises 8 and 12). Inside an exercise the picture is replaced by the exercise's own table form. |
| `setCaption` | set an image's caption, matched by `near` (existing caption) or `file` (media name). Reaches a picture set beside the text (a `sidefig`) too |
| `boldCaptions` | `true` sets every figure caption in bold (still italic) — a reviewer's "captions under illustrations should be put in bold, for all" |
| `glossaryTitle` | the glossary's heading (default `GLOSSARY OF TERMS`), for a book whose contents list names it otherwise (RE Form 2 LB: `GLOSSARY`) |
| `theme` | force a theme by name, bypassing `autoTheme()`'s file-name guess (a TG whose title doesn't match its sibling LB's pattern, say) |
| `synthesiseCover` | force the engine to build a fresh cover from title/subject/booktype/author even when a cover-ish page was detected (its line shapes didn't match what the theme expects) |
| `blackWhite` | render the whole interior in black/grey (CDC's Teacher's Guide requirement) while the **cover stays full colour** — every themed colour, box fill, and table zebra-stripe is forced to black/grey/light-grey. This is now the **default for any TG** (filename carries "TG" or "teacher"), so most books never need to set it; use `blackWhite: false` for the rare TG that must stay in colour, or `blackWhite: true` to force it on a Learner's Book (which otherwise keeps its colour) |
| `mathBodyFont` | `true`: set equations in the body face — words, digits, operators and single-letter variables (in the surrounding run's italic or roman) — keeping the math font only for fraction bars, roots and symbols the body face lacks. For a CDC "maintain the same font" on a fraction of words or `v = d/t` printing serif beside Arial. Opt-in per book (Physics Form 2 TG, 2026-10-29): math-heavy books keep the math face until someone has looked at them |
| `orIndividually` | `false` switches off the standing rule that writes "or individually" into an activity body offering only group or pair work. Use it when a reviewer strikes that phrase out — it switches the whole book rather than the instances they happened to mark, so the book does not then say it two ways |
| `orIndividuallyKeep` | `["…"]`: leave a run containing that wording out of the "or individually" rule, for one activity whose exact words a reviewer dictated, while the rule stays on for the rest of the book |
| `activityQuestionsLead` | Teacher's Guide: a bold line (e.g. `"Guiding questions (oral) – ask after the task:"`) set in every activity box in front of its first numbered question, so teachers do not look for those questions in the Learner's Book (Commerce Form 2 TG) |
| `activityNotesHead` | Teacher's Guide: a heading (e.g. `"Teacher’s Background Notes"`) over the paragraph of notes that follows every activity box |
| `activityGuide` | `[{ title, retitle?, mode?, guidance?, ref? }]` per activity (matched by the start of its title, in book order): a new title, a new mode label, new guidance paragraphs (`**Label:** text`) replacing everything between the mode label and the first numbered question, and the activity's "❖ (Refer to the Learner's Book, …)" line, replaced or added after its notes |
| `exerciseLeads` | `{ "EXERCISE 3#2": "…" }`: the lead-in (differentiation note) of the 2nd "EXERCISE 3" in the book, for a reviewer who wants each exercise's note to speak to its own questions |
| `boxAllRows` | `true`: keep every row of an activity or exercise box typed as a one-column table. Word splits such a table at a page break, and without this only the first row prints |
| `listKeepMarker` | `true`: keep the bullets on a list that leaves its activity box under a "Possible Responses" label; off by default because other books were reviewed with those lists bare |
| `answerLabels` | `{ exercise: "Possible answer:", activity: "Possible response:" }`: put the manuscript's answer labels back, bold and upright, against the house rule that italic alone marks an answer — before every exercise/assessment answer, and before each answer to a learning activity's questions, which are then numbered 1, 2, 3 per box in the exercise list column. Opt-in, for a reviewer who asks for them (Commerce Form 1 TG, round 1) |
| `asBullet` | `["start of line", …]`: make a plain top-level paragraph a bullet, for a line typed without one or split off by `splitBefore` |

**Text (whole-block)**

| Key | What it does |
|---|---|
| `fill` | write a value into a dotted placeholder after a label (Edited by…) |
| `replace` | swap a paragraph containing a substring (flattens formatting); `with` may be an ARRAY of lines — the first rewrites the block, the rest follow it in the same body (`- x` a bullet, `1. x` a numbered item, else a paragraph) — for a reviewer rewrite of an activity's "Expected findings" that turns one sentence into a list (Physics Form 2 TG, CDC 2026-10-29) |
| `replaceExact` | like `replace` but the block's **whole trimmed text** must equal `find` |
| `remove` | delete any block containing a substring (trim a section to fit) |
| `removeRange` | delete blocks from `from` up to (not incl.) `to` — for anchors sharing text. Tree-aware: when `from` is not a top-level block the search continues into activity/exercise bodies, so a run of lines the importer absorbed into a box can be taken out without disturbing the box. `to` may then be omitted, meaning "through the last block of the list `from` is in" — trailing matter inside a box has no following sibling to anchor against. Omitting `to` on a top-level match is refused, since it would delete the rest of the book. Optional `after` starts the search only past the block containing that text, and narrows the nested scan as well as the top-level one — which is how a run duplicated *inside* a box is reached, since it is by definition identical to the copy standing before it |
| `removeWhereNext` | delete a block matching `find` only when the block right after it matches `next` (disambiguates a repeated heading) |
| `moveBefore` | lift the block containing `find` and re-insert it before the block containing `before` |
| `moveSectionBefore` | like `moveBefore` but moves a whole section (heading through to the next heading), not just one block |
| `tocBefore` | `"AUTHORS"`: put the generated contents page directly before that heading (exact text) — for a manuscript whose Authors/Preface were Heading 2, so the contents landed after them; moveSectionBefore cannot move it, since the contents travels inside the section above it (Literature in English Form 5 LB) |
| `bareActivityBox` | `"activity"`: a bare "ACTIVITY N" title builds the activity box instead of the numbered exercise box (the default, the Literature in English Form 1 LB convention) — for a book that also heads activities "LEARNER ACTIVITY N", so both read as one element (Literature in English Form 5 LB) |
| `cellListsOnce` | `true`: a Word list inside a table cell keeps its own numbers (1-4) however many times the importer reads that cell; without it a cell read twice can run on to 5-8. Off by default because five books already reviewed (Geography Form 2 LB and Form 4 TG, Musical Arts Form 4 TG, Agriculture Science Form 5 LB, Silozi Grade 4 LB) print different list numbers with it. Religious Studies Form 5 TG |
| `learnerActivityBox` | `true`: a "LEARNER ACTIVITY N" / "Learners' Activity N" title builds an activity box at import, each label its own box (Literature in English Form 5 LB). Off by default: the Form 5 TG uses the words for answer sections it sets unboxed |
| `activityLabel` | with `renumberActivities`: rewrite every activity label to this one word form (`"Learner Activity"`) whatever the manuscript typed ("LEARNER ACTIVITY", "Activity") (Literature in English Form 5 LB) |
| `replaceBlocks` | replace a run of blocks between two anchors with freshly built ones — blockspecs: `para`/`head`/`h1`/`listitem`/`label`/`vspace`/`raw`/`numbond`/`exercise`; `raw` inserts a pre-built block object verbatim (e.g. grafting a table or list from elsewhere in the same book); `exercise` builds a whole boxed exercise from compact parts — `{ exercise: "EXERCISE 8", italic: true, parts: [{ q, marker, depth }, { lead }, { table: [[...], ...] }] }` — for exercises a reviewer sends as a separate document (row 0 of a table is its header band; a question that introduces a table or a scenario, and the one before the last question, are kept with what follows). `next: "text"` picks, among blocks whose text is identical ("Example", "[2]"), only the one followed by a block containing that text; `with: []` deletes the matched block (one line out of several identical ones). It reaches inside boxes and exercise parts, so the Physics Form 2 LB's CDC return was applied as `raw` copies generated from the imported block tree (see C:/z/phys-work/s/gen.js for the pattern) |
| `insertText` | insert a new paragraph/heading before an anchor (lighter-weight than `replaceBlocks` when you're only adding, not replacing); `blocks: [blockspec, …]` inserts `replaceBlocks`-style blocks instead (an `exercise`, a `raw` paragraph) |
| `insertBlocks` | add reviewer content too rich for `insertText` — whole activities with their pictures, exercises, assessments — at a top-level anchor: `[{ before \| after, near?, exact?, drop?, blocks: [...] }]`, specs `{head}`, `{para, keep?}`, `{listitem, marker}`, `{img: "path.png", w?}`, `{move: "text or imp_imageN", near?}`, `{raw: {…}}` (a block exactly as the importer builds it - e.g. a box rebuilt with corrected list markers, generated from the import; ICT Form 3 LB round 1). Runs straight after import, so the new blocks are boxed, numbered and text-fixed like native content; added questions continue the exercise's own list. `drop: n` replaces n blocks at the anchor; `exact` matches the whole block text; `keep: true` never splits that paragraph over a page. Worked example: Grade 1 CTS LB (CDC return, Oct 2026) |
| `mergePara` | glue a paragraph to the one before/after it (`glue: true`) — a sentence Word split across two paragraphs |
| `splitBefore` | force a paragraph break right before a matched substring (the inverse of `mergePara`); the substring may sit mid-run, and `in` limits the split to the paragraph that also contains that text |
| `boldFind` | bold every run whose exact text matches `find` (e.g. math symbols like `∈`, `≠` that the importer left plain) |

**Text (in-place, preserves run formatting)**

| Key | What it does |
|---|---|
| `edit` / `editAll` | replace/delete a substring **inside** the first / every matching block |
| `editAnswer` | like `editAll`, but rewrites a qa part's own **answer** text (`.a`/`.aseg`) instead of its question — for a stray leftover option letter the manuscript's answer itself carries (e.g. "C use of basso continuo" on a question that isn't even multiple-choice) |
| `subtext` | replace a substring in **every run** containing it, keeping its bold/italic/colour |
| `retext` | change a run whose trimmed text equals `from` to `to`, keeping bold/italic/colour |
| `unbold` / `unitalic` | drop bold / italics from a run whose trimmed text matches |
| `unboldBlock` | drop bold from EVERY run of any block containing the substring — "this paragraph should carry no bold at all", for a manuscript that bolds a whole cross-cutting-issue sentence inside a facilitation paragraph. It takes the punctuation fragments Word split off the bolded stretch too, which `unbold`, matching a run by its exact text, cannot |
| `unitalicBlock` | the mirror of `unboldBlock` for italics — drop italics from every run of any block containing the substring. For a manuscript that sets one Teaching Step in italic among ten roman siblings |
| `boldToItalic` | drop bold **and** set italic on a matching run |
| `recolor` | recolour runs by existing colour and/or exact text (`{ from?, to, text?, bold? }`) |
| `italiciseFrom` | italicise the value after a label prefix (GENERAL/SPECIFIC COMPETENCE…), label stays roman |

**Headings & structure**

| Key | What it does |
|---|---|
| `asHead` | reclassify a coloured section heading (h1/h2) to plain **bold-black** `head` |
| `asSection` | inverse of `asHead`: promote an inline heading to a **styled section head** (own page, accent title + rule, listed in TOC) — for back-matter GLOSSARY/REFERENCES |
| `insertHead` | insert a heading before an anchor; `as:"h2"` makes it a sub-topic (flows into TOC), `near` disambiguates a repeated anchor |
| `centre` | centre a heading matched by exact text (passage / picture / story titles) |
| `recolorHead` | give a heading (by prefix) a specific fill colour |
| `activityHeadsBlack` | render every Activity/Exercise heading bold black instead of the accent colour |
| `keepRunColours` | `true` switches OFF the uniform-run-colour pass. By default a near-black author colour (paste residue: 0A0A0A, 181818, 222222, 0F1115) gives way to the body colour, and whatever real colour is left in the book collapses onto the one it uses most — so one kind of thing cannot print blue on one page and green on another. Set this only for a manuscript whose several colours genuinely carry meaning |
| `pageBreakBefore` | insert a page break before the first block containing the text |
| `fmSpacing` | the gap between front-matter paragraphs (Preface, Introduction, How to Use …), e.g. `"1.5em"`; the default is 1.9em (1.3em for the boxed-activity primary themes). For one book whose front-matter section runs a line or two over its page |
| `imprintSpacing` | the gap between the copyright page's lines, e.g. `"0.5em"` — that page comes before `fmSpacing` takes effect, so it sits at the document default. For one book whose imprint runs onto a second page (Grade 3 CTS LB: two layout names at a primary Learner's Book's large type sent ISBN and Printed by over). The group gaps (5 mm / 8 mm) are unchanged |
| `backmatterSpacing` | `{ "leading": "0.6em", "spacing": "0.7em" }` — one tighter paragraph setting for the back matter, applied to the GLOSSARY and the REFERENCES together (never one without the other, so the two read alike), for a book whose glossary or reference list runs one or two entries over its page at the body spacing (0.66em / 0.86em). Opt-in, one book at a time (ICT Form 2 TG) |
| `keepExercisesWhole` | a length (e.g. `"185mm"`): every EXERCISE / ASSESSMENT box shorter than it moves whole to the next page instead of splitting, and a taller one never opens in the last 70mm of a page. Opt-in per book (activity boxes, which open with a tall picture, are unaffected). For a reviewer's "push this exercise down" — the Grade 1 CTS LB's CDC asked three times |
| `keepWithNext` | name a block or exercise part (by substring) that must not end a page apart from the line after it — a question stem whose answer is set as indented lines below it. Opt-in, one book at a time: binding every such stem pushes whole answers over and empties pages. An entry may be `{ find, after }` to take the first match after a block containing `after` (a line the box repeats). Reaches un-numbered working lines (`lead` parts) too |
| `replaceSection` | swap a whole section body (heading → next section) for supplied `items` (markdown-ish: `**bold**`, `*italic*`, `$math$`, `## sub-head`); optional `rename`/`until` |
| `recase` | change a block's case (`{ startsWith, to: "sentence" \| "title" \| "upper" }`, default `"title"`) — e.g. an ALL-CAPS label the house style wants in sentence case, or a Learning Activity/Exercise/Assessment box title a manuscript left inconsistently cased (`to: "upper"`) next to sibling boxes that are ALL-CAPS |
| `headingCase` | settle a whole book's heading case in one key: `{ to: "sentence" \| "title", apply: ["boxTitle", "head"], keep: [...], skip: [...] }`. By default the engine brings a book's odd headings over to whatever case that book already uses most; reach for this when a reviewer asks for a specific one instead (the Musical Arts Form 5 Teacher's Guide came back with about forty-five separate marks lowering a word in a title). `boxTitle` touches only the description AFTER the colon, so `EXERCISE 4` and `END OF TOPIC 6 ASSESSMENT` are left alone; `head` recases a sub-topic head, or only the part after its colon when it has one. `keep` lists this book's proper nouns; `skip` lists whole heads to leave alone (`Teaching Steps`, `Specific competence`). An ALL-CAPS word inside a heading that is not itself all-caps is read as an acronym (MIDI, HIV) and kept |
| `splitBoxTitle` | `[{ find, at }]` — take the tail off a box title and make it the box's first body line, for an author who typed a box's title and its instruction as one Word paragraph. The tail takes the body's own styling (italic in every theme that boxes activities), so the box matches its siblings |
| `setHeading` | force a block to render as a specific heading kind (`as: "label"`, etc.) — for a heading the importer classified wrong |
| `centrePara` | centre a paragraph (and, inside an exercise, its "lead" part) rather than justify/left-align it — matches a manuscript's own centred diagram or ASCII layout |
| `monoLines` | render a block as monospace, preserving every literal space — for an ASCII-art diagram or aligned columns the author built with spaces in Word |
| `fixExercise` | repair a mis-parsed exercise/assessment heading: `renumber: true` renumbers it in place, `heading: "EXERCISE 9"` overwrites a wrong/missing title (matched via `match` + `near`), `parentBefore` fixes a lettered sub-part that lost its parent number; `markers` sets markers by position (`"lead"` turns a scenario numbered as question 1 into the plain lead-in line; `italic: true|false` sets the whole box italic or roman; an END OF TOPIC ASSESSMENT is matched by its title too), `addParts: [{ text, marker?, depth?, at?, keep? }]` adds answer lines a reviewer wrote out (`keep: true` binds a line to the next) |
| `tocDepth` | how many heading levels the table of contents lists (default 2: top-level + one sub-level) |
| `tocSubSize` | text size of the sub-level contents entries, e.g. `"10.5pt"` (default: body size) — when a long sub-topic title leaves only ". . ." for its leader, or wraps (Commerce Form 2 LB) |
| `tocTitle` | the contents page's own title, e.g. `"Table of Content"` when a reviewer dictates other wording (default "Table of Contents") |
| `headingLevels` | `{ h1: "regex", h2: "regex", rest?: "h3" }`: re-level a manuscript that put Word Heading 1/2 on everything (lesson titles, PART labels, competence heads) — matching headings become unit titles (h1) / sub-topics (h2), every other h1/h2 drops to `rest`; Heading 3 untouched; runs before `setHeading` (Literature in English Form 5 TG) |
| `tidyPunctSpace` | `true`: no space before , . ; : ? ! anywhere, doubled spaces squeezed, and a book's runs tidied first (a one-space run folded into the run before it, neighbouring runs with the same formatting joined, a lone punctuation run taking the formatting of the word it closes), so a `subtext` can match wording that crossed a converted PDF's old line ends |
| `endStop` | `["…end of a sentence", …]`: adds the missing full stop to every paragraph, list item or question that ENDS with that wording and has no closing punctuation; safe where `subtext` is not (a recurring "Present your work to the class" that is sometimes already closed) |
| `splitSubParts` | `true`: a question carrying its own lettered sub-questions on one paragraph ("How would you…? b) Explain… c) Identify…", "…affect: a) the guest; and b) …") becomes one part per letter; only letters in order count |
| `sigGap` | a taller signing space above every Foreword/Preface/Acknowledgement signatory (e.g. `"22mm"`) than the template's 12 mm, for a reviewer who asks for more room to sign |
| `hyphenate` | `false`: no word is broken across two lines with a hyphen anywhere in the book (a reviewer marked every "profes-sional" break); `true` turns hyphenation back on for a theme that switches it off |
| `tocUnitsOnly` | `false` also lists front/back matter (Authors, Foreword, References, …) in the TOC, not just units/topics |

**Lists / questions / tables**

| Key | What it does |
|---|---|
| `setMarker` | force the list marker of a question/answer part (when a diagram throws numbering off); `after` takes the first match after the block containing it, for a line the book repeats |
| `keepListNumbers` | `true`: in an exercise whose answers are numbered by Word, a list restarting at 1 under an answer (Word's or typed by hand) stays that answer's sub-list with its own numbers, instead of joining the answer count |
| `listAnswers` | with `keepListNumbers`: `["start of item", …]` — items that open a new answer though Word keeps them in the same list as the steps above them |
| `subListMarker` | with `keepListNumbers`: `"bullet"` or `"roman"` — a kept sub-list prints "•" or "i)" instead of its own "1." (a reviewer's "points numbered 3.–7.; use bullets", Agricultural Science Form 5 TG) |
| `subListRoman` | with `subListMarker`: `["start of first item", …]` — those runs print i), ii)… (ordered stages) while the rest follow `subListMarker` |
| `boldLabels` | `["Key lesson", …]`: a line opening with the label prints the label (and its colon) bold in the style of the text after it, and those words not bold; reaches exercise parts |
| `plainParts` | `["text in the set"]`: an exercise or assessment set bold throughout loses the bold; table headers keep theirs, and `boldLabels` still apply |
| `dropParts` | `["exact line"]`: remove a line of an exercise or assessment, which `remove` does not reach |
| `italicAssessments` | `true`: assessments carrying answers only print italic, as every answer does |
| `boxTitleNoStop` | `true`: activity titles lose a trailing full stop |
| `activityTitleSize` | e.g. `"12pt"`: LEARNING ACTIVITY box titles at that size (default 13pt); other boxes keep theirs. CDC "reduce font size to 12", Geography Form 4 TG |
| `competenceLeadIn` | the line under Specific Competence(s) in a Teacher's Guide, e.g. `"In this sub-topic, learners will:"` (default "In this section, learners will:") |
| `fieldLabels` | `["Teacher Reflection", …]`: a label on its own line joins the paragraph under it, for a book that mostly runs it in |
| `compactLen` | longest cell (default 10 letters) a table column may hold and still size to its words |
| `boxTailOut` | `[{ find, with }]`: a closing line typed inside a box leaves it and prints under it as the plain paragraph `with` |
| `plainTableBody` | `[{ cell, headerRows }]`: the table holding `cell` keeps bold on its header rows only |
| `unlist` | convert a paragraph the importer mis-parsed as a list item back to a plain paragraph |
| `dropMath` | delete a stray math segment by exact Typst source |
| `tables` | rebuild a badly-built table as an explicit grid |
| `tableWidths` | `[{ match, widths: [2, 5, 4] }]`: relative column widths for the one table holding a cell that contains `match`, where the automatic widths get it wrong (a header word wider than its column, two headers running together, a phone number over two lines). Reaches tables in boxes, box rows and exercise parts. ICT Form 3 TG, proofreading round 1 |
| `tableNoHeader` | name a cell (`["ROCE"]`) to say the table holding it has **no header row**, so its first row is drawn as data instead of the black header band. `dtable` promotes row 0 whenever every cell in it is short, single-line and non-empty — right for nearly every table, wrong for one that is a pure two-column LIST, where row 0 is the first entry: the Accounting Form 2 Teacher's Guide's ACRONYMS table opens "CN | Credit Note", and that entry printed as the heading of the list it belongs to, so the book's acronym list lost CN. Word records the difference (a real header row carries `tblHeader`, bold or shading; none of the ACRONYMS rows carry any) but it is NOT read automatically — re-deciding the header of every table in every book is not a change to make underneath books already proofread — so the manuscript's answer is applied one table at a time. |
| `uniformRubrics` | `true` gives every assessment rubric in the book (header row Criterion | Excellent | Good | Developing | Beginning | Not demonstrated) ONE column split — criterion and top band a little wider, the other bands equal — instead of content-sized columns that differ table to table, so the same header breaks the same way everywhere ("Devel-", "Begin-" in one rubric and whole in the next was the ICT Form 2 TG's 68 rubrics). Opt-in so proofread books keep their tables |

**Images:** generate with **gpt-image-2, `quality: "high"`** (raised from the
old `"low"` cost-saving default — print sharpness now wins over the small
per-image cost difference). Prompt for Zambian context, gender balance,
disability inclusion, and youth where relevant; keep the replacement's own
file extension and a like-for-like aspect ratio.

- **Don't hand-roll the generation.** `node tools/genimage.js "<book.docx>"`
  reads a `<book>.artprompts.json` sidecar (one prompt per figure, plus an
  optional `cover` entry), calls the model, takes each result through
  Real-ESRGAN to print resolution, and writes the `images` / `coverImage`
  entries into the book's overrides itself. It appends the standing
  requirements below to every prompt, so a spec file carries only what its
  picture must *depict*. `--dry-run` prints the plan and the full prompts
  without calling anything; `--only`, `--force` and `--no-upscale` narrow it.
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
  now checks the spec against the .docx and refuses to run on a name the
  manuscript has not got.
- **Every picture is semi-realistic.** This is the house register for all
  books: believable human proportions, anatomy, lighting and perspective,
  rendered rather than photographic. It rules out the cartoon/comic end —
  flat colour, outlined figures, exaggerated features, saturated
  poster-paint shading — and it does not ask for photorealism either. Say it
  in the prompt every time, next to the context/balance/inclusion asks
  above; an unqualified prompt drifts cartoonish. A manuscript's own
  photographs already sit at or past the realistic end and are left alone.
  Because a book whose figures are half comic and half semi-realistic is
  inconsistent in exactly the way §5's uniformity rule objects to, when one
  figure is redrawn, check whether its siblings now look out of place.

- **Generate through the gpt-image-2 API directly, never the ChatGPT
  consumer app.** The ChatGPT app bakes a small visible watermark into
  every image it generates; the raw API output carries none. For a picture
  *we* are making, using the API is the fix — a clean image beats a repaired
  one, so don't generate a badged image and lean on the repair below.
- **A watermark that arrives inside a manuscript is taken off
  automatically.** Authors paste generated pictures into their manuscripts
  badge and all — a flat off-white pill reading "AI-Generated" or "Made with
  AI" stamped into a corner — and that artwork is theirs, not something we
  can regenerate. The engine detects those badges and paints them out on
  every book, rebuilding what the badge covered from the surrounding picture
  so the frame is never cropped and nothing outside the badge changes
  (`src/typeset/dewatermark.js`; the build log names each picture cleaned).
  Never crop a badge off instead — that throws away artwork and changes the
  picture's aspect. If a badge ever survives, point at it with the
  `watermark` override rather than editing the manuscript.
- **Replace any picture or illustration that isn't clear** with a sharper one
  of the same subject (via the `images` override) — don't leave a blurry
  scan, a low-res clip-art, or a muddy photo in a finished book. The same
  goes for a picture that earns no place on its page: swap it for an ideal
  one that still depicts what the original depicted, so the surrounding text
  and its caption still hold. Replace, never simply delete.
- **Every picture with people in it must include a learner with a visible
  disability** — a wheelchair user, an albino learner, a hearing aid, or a
  white cane. This holds for the **cover** as much as for a page figure, and
  a cover built as a mosaic of several pictures must carry that
  representation somewhere in the mosaic. Name the marker explicitly when
  prompting for a replacement; "inclusive" on its own does not produce it.
- **Keep male and female representation equal.** Count the people actually
  shown when assembling a cover or swapping a figure, rather than assuming a
  prompt delivered the balance it asked for.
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
> `ov.<key>` read in `applyOverrides()` in `src/typeset/typeset-docx.js`
> (`grep -oE "ov\.[a-zA-Z]+" src/typeset/typeset-docx.js | sort -u`). If a
> problem you're hitting sounds oddly specific, search there before adding a
> new primitive — there's a decent chance it already exists.


### Rulings from proofreading rounds — what generalises and what does not

A reviewer's mark is evidence, not yet a rule. Before promoting one to the engine,
measure how many of the books already built here it would touch and look at what it
would touch — `output/*/_source.typ` is the honest corpus for that. The Musical Arts
Form 5 round is the worked example:

| The ask | Books affected | Where it went |
|---|---|---|
| A word in a question must not split across two lines | every Teacher's Guide | **engine** — `qaparts` refuses hyphenation |
| An expected answer must read as an answer | every Teacher's Guide | **engine** — `answer()` italicises its own runs |
| Headings must be consistent about small words | 13 of 27 | **engine** — `lowercaseHeadingFunctionWords` |
| One space after a box title's label colon | 10 of 27 | **engine** — `afterLabelColon` |
| A box label ends without punctuation | several | **engine** — `stripBoxLabelPunct` |
| The last glossary entry must not stand alone | any book with a glossary | **engine** — `formatGlossary` |
| Set the whole book in sentence case | this reviewer's call, not a house rule | **override** — `headingCase` |
| Un-bold the cross-cutting-issue sentences | 0 — the bold runs in other books' activity bodies are legitimate emphasis ("In this lesson, learners will…", quoted questions, role lists) | **override** — `unboldBlock` |
| Delete the unfilled "refer to … page …." placeholder | 0 — no other book carries one | **override** — `textFix`/`subtext` |
| Drop "or individually" | contested: an earlier reviewer asked for it to be ADDED | **override** — `orIndividually: false` |

The two columns that matter are the middle one and the reason behind it. A rule that
would restyle a heading somebody would defend belongs in a sidecar however often it is
asked for; a rule that only ever corrects a fault belongs in the engine even when one
book asked for it.

## 6. Workflow for scaling (many books)

1. **Shared first** — theme + glossary labels + conventions live in the engine, so
   every book benefits at once. Do engine work once, not per book.
2. **Batch** — typeset every queued book to a first draft in one pass.
3. **Proofread + revise** — the user proofreads each book; fixes go in that book's
   overrides sidecar. Because the foundation is solid, expect only a few per book.

Old binary `.doc` files won't parse — convert with LibreOffice first:
`soffice --headless -env:UserInstallation=file:///C:/temp/loconv --convert-to docx --outdir <dir> "<file>.doc"`.
