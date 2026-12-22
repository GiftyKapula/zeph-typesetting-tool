// =====================================================================
//  Generic, structure-aware book design for imported .docx files (Typst).
//  All colours/fonts come from the injected theme dict `T` (see themes.js),
//  and `T.variant` ("classic" or "modern") switches the LAYOUT so different
//  books look genuinely different, not just recoloured.
//  Hidden, outlined headings drive a real table of contents.
// =====================================================================

#let curtopic = state("curtopic", "")
// RUNNING-HEADER TIMING — the header is laid out at the TOP of a page, before that
// page's own body has run, so `curtopic.get()` there still holds the PREVIOUS
// section: the page that opens "UNIT ONE" was headed "Acknowledgements", and every
// unit opener in the book carried the name of the section before it. `settopic`
// therefore drops an invisible, queryable marker beside the state update, so the
// header can ask "what is the last topic marked on or before this page?" instead of
// reading a state that has not been updated yet. The marker carries the same string
// the state does — topicbanner marks its FULL title for the contents but stores the
// short one for the header, and those must not be allowed to drift apart.
#let settopic(t) = { curtopic.update(t); [#metadata(t)<zephtopic>] }
// The topic in force on the page being laid out, header-safe (see settopic).
#let topicnow() = {
  let ms = query(selector(<zephtopic>)).filter(m => m.location().page() <= here().page())
  if ms.len() > 0 { ms.last().value } else { curtopic.get() }
}
#let modern = T.variant == "modern"
#let literary = T.variant == "literary"
#let panel = T.variant == "panel"
#let series = T.variant == "series"
#let science = T.variant == "science"
// "syllabus" = the CDC landscape curriculum-syllabus family (A4 landscape, a grey-
// header 5-column matrix interior, a spread cover). Its own page furniture below.
#let syllabus = T.variant == "syllabus"
// `anonymous: true` (a tender copy, judged blind): the template prints no publisher
// name anywhere -- cover, title page, back cover -- so nothing marks the book as ZEPH's.
#let anon = T.at("anon", default: false)
#let pubname = if anon { "" } else { "Zambia Educational Publishing House" }
// "series" (English, flat) and "science" (Physics, boxed) share the ZEPH B5
// house mechanics: page size/margins, running header, tilde footer, roman/arabic
// numbering, designed cover + title page + back cover.
#let serieslike = series or science
// Opt-in callout look. "labcard" (Chemistry) replaces the shared left-stripe box
// with a rounded tinted CARD: a solid title chip + a hexagon (benzene-ring) motif
// and a full hairline border, no side stripe. Empty = the theme's default box.
#let boxstyle = T.at("boxStyle", default: "")
// The x-inset a BOX's content sits at. titledbox picks this per theme (see its
// branches); genericbox mirrors it here rather than hard-coding its own, so an
// untitled box's text and list markers line up down the page with the titled
// boxes around it. They differed by 1pt before — invisible on its own, but it put
// two list families in one book at two different left edges, which is exactly the
// unevenness the numbering rules elsewhere work to avoid.
// Figure-caption weight: regular unless the book sets `boldCaptions` (captions stay italic).
#let capw = if T.at("capBold", default: false) { "bold" } else { "regular" }
#let boxinx = if boxstyle == "labcard" { 14pt } else if serieslike or panel or literary or modern { 11pt } else { 10pt }
// A small hexagon (benzene ring) used as the chemistry callout motif.
#let hexmark(c, sz: 5.2mm, w: 0.9pt) = polygon.regular(vertices: 6, size: sz,
  fill: none, stroke: w + c)
// Interior accents: Physics ("science") stays blue inside the book (amber is
// reserved for the cover). `iaccent` is the strong accent (header pill, TOC,
// labels, section heads) = indigo; `iaccent2` is the thin "pop" (sub-head rule,
// topic chip, bullets) = electric cyan. Every other theme uses its amber/gold.
#let iaccent = if T.variant == "science" { T.primary } else { T.accent }
#let iaccent2 = if T.variant == "science" { T.cyan } else { T.accent }
// "series" page numbering is driven by the page's NATIVE numbering pattern (set
// to roman for the front matter, arabic for the body, none on cover/title/
// copyright) so the generated outline formats its page numbers to match. This
// bool just gates whether the (tilde-wrapped) number is drawn in the footer.
#let pgvisible = state("pgvisible", false)
// True once we are past the full-bleed cover (so the running header appears on
// the title page and everything after it, but never on the cover).
#let pastcover = state("pastcover", false)
// "series": lessons under each UNIT are numbered "1. …", "2. …" — the numbers
// are baked into the heading text at build time (so they appear in the body AND
// the generated table of contents), not via a render-time counter here.
// vertical room left above a signatory's name (for a hand signature) on the
// Foreword / Preface / Acknowledgements pages.
#let sigspace() = v(12mm, weak: true)
// A supplied hand signature in place of the signing space (the `signatures` override),
// kept on the page with the name block below it.
#let sigimg(f, w) = { v(4mm, weak: true); block(breakable: false, sticky: true, below: 2mm)[#image(f, width: w)] }
// A signatory block (name / title / organisation) with EVEN spacing between the
// lines — identical in every book. Kept together so it never splits across a page.
#let signature(lines) = {
  block(breakable: false, width: 100%)[
    #set par(spacing: 0pt)
    #for (i, l) in lines.enumerate() {
      // gap scales with the body size (em) so the lines breathe in a large-type primary
      // book (16pt) as well as a 12pt secondary one — a fixed 7pt looked cramped at 16pt.
      block(above: if i > 0 { 0.75em } else { 0pt }, below: 0pt)[
        #text(weight: if l.bold { "bold" } else { "regular" })[#l.text]]
    }
  ]
}

// Register a heading so the real outline (TOC) can find it, but render nothing
// itself — the visible heading is drawn by the functions below.
#show heading: none
#let mark(lvl, body) = heading(level: lvl, outlined: true, numbering: none)[#body]
// Register a heading so the real outline (TOC) finds it at THIS page, but render nothing
// on the page — used to list the matrix TOPICS (which live inside table cells) in the
// contents with their true page numbers, nested under the YEAR heading.
#let tocentry(lvl, body) = place(hide(heading(level: lvl, outlined: true, numbering: none, bookmarked: false)[#body]))

// Does this cover line name a form/grade? FORM, GRADE and FOMU must match as WORDS,
// never as substrings. "INFORMATION" contains "FORM": a plain `"FORM" in upper(line)`
// took the subject line of "Information and Communication Technology" for the form
// line, found no "FORM <digit>" in it, and silently dropped the FORM 2 tag from that
// book's cover. The same trap is waiting in PERFORMING ARTS, TRANSFORMATION, REFORM.
#let hasGradeWord(s) = upper(s).match(regex("\\b(FORM|GRADE|FOMU)\\b")) != none

// An "eyebrow" line states the EDUCATION LEVEL rather than the subject. Manuscripts
// write it a dozen ways — the full house string ("Secondary Education Ordinary Level")
// but just as often "SECONDARY EDUCATION LEVEL", a bare "SECONDARY LEVEL", "PRIMARY
// LEVEL" or "SECONDARY SCHOOL". Matching the one literal house string (which is what
// `titlepage` and `backcover` used to do) let every other spelling pass for a subject,
// so the title page of the Food and Nutrition Form 2 Learner's Book — whose first cover
// line is "SECONDARY EDUCATION LEVEL", without the "ORDINARY" — printed that level
// across the page where "FOOD AND NUTRITION" belongs. Whole-line match: no real subject
// is called "Secondary" or "Primary", so this can never swallow a subject.
// The same shapes `typeset-docx.js` tests when it decides whether a cover needs
// synthesising — the two must agree or a cover passes one check and fails the other.
#let isEyebrowLine(s) = upper(s).trim().match(
  regex("^(JUNIOR\\s+|SENIOR\\s+)?(SECONDARY|PRIMARY|BASIC)(\\s+(EDUCATION|SCHOOL))?(\\s+(ORDINARY|ADVANCED|HIGHER))?(\\s+LEVEL)?$")) != none

// The subject title for a cover, title page or back cover, from the manuscript's own
// cover lines. Normally the subject and the form sit on ONE line ("GEOGRAPHY FORM 2"),
// so stripping the form/grade token off the grade line leaves the title. But a
// manuscript just as often types the subject on its OWN line beneath the level eyebrow
// — "SECONDARY EDUCATION LEVEL" / "FOOD AND NUTRITION" / "FORM 2" / "LEARNER'S BOOK",
// which is how both the Food and Nutrition and the Accounting Form 2 manuscripts are
// written. Stripping then leaves an EMPTY string, and the cover printed no title at all:
// a bare FORM 2 tag over the photo with the subject nowhere on the front of the book.
// So fall back to the first line that is none of the three things a title is not — a
// grade line, a level eyebrow, or the book type.
#let subjectName(lines, grade, booktype) = {
  let stripped = if grade != none { grade.replace(regex("(?i)\\s*(form|grade)\\s+\\d+"), "").trim() } else { "" }
  if stripped != "" { stripped } else {
    let cand = lines.filter(l => l.trim() != "" and not hasGradeWord(l) and not isEyebrowLine(l)
      and upper(l).trim() != upper(booktype).trim())
    cand.at(0, default: lines.at(0, default: ""))
  }
}

// CDC 2025 sets a larger body size for young readers (Grade 1 → 18pt, Grade 2-3 →
// 16pt, Grade 4-6 → 14pt; Teacher's Guides and secondary stay 12pt). `fs()` scales a
// pt value that was tuned around a 12pt body so the whole content hierarchy (headings,
// box titles, captions, worked arithmetic) grows in proportion. It is the IDENTITY
// when the body is 12pt, so every non-primary book is byte-for-byte unchanged.
#let bodySize = T.at("bodySize", default: 12pt)
#let fs(x) = x * (bodySize / 12pt)
// Primary books use a fixed, stepped heading hierarchy set by CDC-driven overrides
// (e.g. Grade 2: body 16pt, sub-headings `hSub` 18pt, main headings `hMain` 20pt).
// When unset (Teacher's Guides, secondary), headings fall back to the proportional
// `fs()` size, so those books are unchanged. `hm()` = main heading, `hs()` = sub.
#let hMainO = T.at("hMain", default: none)
#let hSubO = T.at("hSub", default: none)
#let hm(x) = if hMainO != none { hMainO } else { fs(x) }
#let hs(x) = if hSubO != none { hSubO } else { fs(x) }

#let doc(title: "", body) = {
  set document(title: title)
  // HYPHENATION. `costs.hyphenation` raises the price the line-breaker pays for a
  // hyphen, so it still breaks a word where the alternative is an overfull line —
  // a ~26mm rubric column cannot hold "demonstrated" whole — but stops breaking
  // words merely to tidy a body line that would have set perfectly well.
  //
  // 300% was picked by measuring, not taste. Across the 284-page ICT Form 2
  // Teacher's Guide: 1237 hyphenated line-breaks at the default 100%, 981 at 200%,
  // 807 at 300%, 738 at 500% — and the runs of consecutive hyphenated lines that
  // Hart's Rules calls a "ladder" fell 118 -> 47 between 100% and 300%, then barely
  // moved. Past 300% the gain is marginal and the justification pays for it.
  //
  // `region: "gb"` is language TAGGING, for a Zambian book following British
  // spelling and for the PDF's own language metadata. It does NOT change the
  // breaks: this Typst builds identical hyphenation with and without it (measured
  // — all four counts unchanged), because it ships one English pattern set rather
  // than separate en-GB/en-US ones.
  //
  // What this cannot do is enforce the 3-letters-before / 3-after minimum the print
  // standards ask for; Typst exposes no such control. ~70 breaks still fall short
  // of it, nearly all inside the narrow rubric columns where the measure leaves no
  // other option. Body prose is where the win landed.
  set text(font: T.bodyFont, size: bodySize, fill: T.ink, costs: (hyphenation: 300%), lang: "en", region: "gb", hyphenate: T.at("hyphenate", default: true))
  set par(justify: true, leading: 0.66em, first-line-indent: 0pt, spacing: 0.86em, linebreaks: "optimized")
  // The authors set every stand-alone equation flush to the LEFT text margin (not
  // centred) so a reader can scan a working straight down the page. Typst centres
  // block equations by default, so force them left; dispmath then handles the width.
  show math.equation.where(block: true): set align(left)
  // mathBodyFont (opt-in, per book): equations in the body face. Words, digits and
  // operators take it from the font list; a single-letter variable is set as plain
  // body text in the surrounding style (Typst would otherwise draw it as a math-italic
  // serif glyph the body face lacks). Fraction bars, roots etc. keep the math font.
  show math.equation: it => if T.at("mathBodyFont", default: false) {
    set text(font: (T.bodyFont, "New Computer Modern Math"))
    show regex("^[A-Za-z]$"): l => context math.upright(text(font: T.bodyFont, style: text.style, l))
    it
  } else { it }
  // Fractions must READ at body size. Typst renders an inline fraction in "text"
  // style, shrinking the numerator/denominator to script size (~70%) — so "0.2/12"
  // came out visibly smaller than the 12pt prose around it. Force every fraction
  // into DISPLAY style so its numerator and denominator stay full-size and legible
  // for a young reader, whether the fraction sits inline or in a block equation.
  show math.frac: it => math.display(it)
  // Form 2 / Grade 3 carry a taller running header (a tab/pill + a two-line rule),
  // so they need a little more top margin to keep the same breathing room above
  // the header that the other series books have with their single-line header.
  // Chemistry (labcard) intentionally reuses the Grade 2 book's top/bottom page
  // furniture (pill header + tilde footer + tallhdr margins) rather than a custom
  // style, so it matches the other books.
  let tallhdr = serieslike and (T.at("coverStyle", default: "") == "form2" or T.at("coverStyle", default: "") == "grade3" or T.at("coverStyle", default: "") == "grade2" or boxstyle == "labcard")
  set page(
    paper: T.paper,
    flipped: T.at("landscape", default: false),
    margin: if syllabus { (top: 20mm, bottom: 20mm, x: 20mm) } else if tallhdr { (top: 24mm, bottom: 16mm, x: 17mm) } else if serieslike { (top: 19mm, bottom: 16mm, x: 17mm) } else { (top: 23mm, bottom: 20mm, x: 21mm) },
    header-ascent: if tallhdr { 8mm } else { 30% },
    footer-descent: if syllabus { 40% } else { 30% },
    header: context {
      // A Dummy (`anon`) has no title page to switch the header on, so it starts with the
      // visible numbering (contents page) instead; otherwise the book printed bare pages.
      let visible = if serieslike { pastcover.get() or (anon and pgvisible.get()) } else { counter(page).get().first() > 1 }
      if syllabus {
        // No running header on the matrix pages (the wide matrix uses the full width).
      } else if visible {
        if serieslike and (T.at("coverStyle", default: "") == "grade3" or T.at("coverStyle", default: "") == "grade2" or boxstyle == "labcard") {
          // GRADE 2/3 playful header: subject in a rounded pill, book tag on the
          // right, over a two-tone rule (a short thick accent segment then a thin
          // primary line) — unique to this book.
          set text(font: T.font, size: 8pt)
          // Pin the internal spacing so the header→rule gap is identical on every
          // page: without this the header inherits the ambient block spacing, which
          // is airier in the front matter than the body and floats the pill higher
          // on the roman pages than on the arabic ones.
          set block(spacing: 0pt)
          set par(spacing: 0pt)
          grid(columns: (auto, 1fr, auto), align: (left + horizon, center, right + horizon),
            box(fill: T.primary, inset: (x: 8pt, y: 2.5pt), radius: 9pt)[
              #text(fill: white, weight: "bold", size: 7.5pt, tracking: 0.5pt)[#upper(T.subject)]],
            [],
            text(style: "italic", weight: "bold", fill: T.primary, size: 8.5pt)[#T.hdrtab])
          v(5pt)
          grid(columns: (16mm, 1fr), rows: 2pt, align: (left + horizon, left + horizon),
            line(length: 100%, stroke: 2.4pt + T.accent),
            line(length: 100%, stroke: 1pt + T.primary))
        } else if serieslike and T.at("coverStyle", default: "") == "form2" {
          // FORM 2 cartographic header: subject in a solid map-tab on the left,
          // the Form tag on the right, capped by a map-border double rule
          // (a thick green line over a thin ochre line) — unique to this book.
          set text(font: T.font, size: 8pt)
          // Pin the internal spacing so the header→rule gap is identical on every
          // page: without this the header inherits the ambient block spacing, which
          // is airier in the front matter than the body and floats the map-tab
          // higher (widening the gap between the two rules) on the roman pages
          // than on the arabic ones. (Same fix as the GRADE 2/3 header above.)
          set block(spacing: 0pt)
          set par(spacing: 0pt)
          grid(columns: (auto, 1fr, auto), align: (left + horizon, center, right + horizon),
            box(fill: T.primary, inset: (x: 7pt, y: 2.5pt), radius: 2pt)[
              #text(fill: white, weight: "bold", size: 7.5pt, tracking: 0.5pt)[#upper(T.subject)]],
            [],
            text(style: "italic", weight: "bold", fill: T.primary, size: 8.5pt)[#T.hdrtab])
          v(4pt)
          // A single grid with fixed row heights (like the GRADE 2/3 rule above),
          // not two v()-trimmed line() blocks: a trim only works by shaving down an
          // ambient block-spacing gap, which no longer exists now that it's pinned
          // to 0 above — trimming a zero gap goes negative and inverts the rules.
          grid(columns: (100%,), rows: (3.2pt, 3.2pt), align: left + horizon,
            line(length: 100%, stroke: 1.5pt + T.primary),
            line(length: 100%, stroke: 0.7pt + T.accent))
        } else if serieslike {
          // serif italic masthead (subject) + a short teal rule + amber Form pill
          set text(font: T.font, size: 8.5pt)
          // Pin the internal spacing so the header→rule gap is identical on every
          // page: without this the header inherits the ambient block spacing,
          // which is airier in the front matter than the body and floats the
          // masthead higher on the roman pages than on the arabic ones (the
          // same fix already applied to the GRADE 2/3 and FORM 2 map headers
          // above — this is the one remaining "serieslike" header shape that
          // hadn't gotten it, used by every subject without its own coverStyle).
          set block(spacing: 0pt)
          set par(spacing: 0pt)
          grid(columns: (1fr, auto), align: (left + horizon, right + horizon),
            text(style: "italic", weight: "bold", fill: T.primary)[#T.hdrleft],
            box(fill: iaccent, inset: (x: 6pt, y: 2.5pt), radius: 3pt)[
              #text(fill: white, style: "italic", weight: "bold", size: 7.5pt)[#T.hdrtab]])
          v(3pt); line(length: 100%, stroke: 1.1pt + T.primary)
        } else {
          set text(size: 8.5pt, fill: T.primary)
          // literary: the header text stands on its baseline a fixed distance above the rule
          // on every page - the same ~8.5pt gap the front-matter titles and sub-topic heads
          // keep above their rules, so text-to-rule spacing is uniform throughout. The grid's
          // own depth used to vary (front-matter pages ~7pt above the rule, body ~3.5pt).
          // (auto, 1fr), not (1fr, auto): the book title keeps its one line and a long
          // unit title wraps in the space left beside it. With the unit title `auto` it
          // took the width first and squeezed "Literature in / English" onto two lines
          // (Literature in English Form 5 LB, Unit 11). A header that fits is unchanged.
          // A unit title too long for the line beside the book title drops its trailing
          // bracketed period - "UNIT 7: AFRICAN LITERATURE OF THE COLONIAL PERIOD (19TH TO
          // 20TH CENTURY)" printed as a two-line header on every page of the unit
          // (Literature in English Form 5 LB). The page heading keeps the full title.
          let hgrid = layout(sz => {
            let tp = topicnow()
            let room = sz.width - measure(smallcaps[#title]).width - 12pt
            if type(tp) == str and measure(smallcaps[#tp]).width > room {
              tp = tp.replace(regex("\s*\([^()]*\)\s*$"), "")
            }
            grid(columns: (auto, 1fr), column-gutter: 12pt,
              align(left)[#smallcaps[#title]],
              align(right)[#smallcaps[#tp]])
          })
          let hline = line(length: 100%, stroke: 0.6pt + if modern { T.accent } else { T.primary })
          if literary {
            block(width: 100%, height: 14pt, {
              set text(bottom-edge: "baseline")
              place(bottom + left, dy: -5.1pt, hgrid)
              place(bottom + left, hline)
            })
          } else { hgrid; v(-3pt); hline }
        }
      }
    },
    footer: context {
      if syllabus {
        // CDC syllabus footer: a double black rule + the italic "‹Subject› Syllabus
        // ‹year›" masthead on the left, from the copyright page onward (pastcover). The
        // page number sits in a black chip centred on the rule, but only once numbering
        // is VISIBLE (pgvisible) — i.e. from the Vision page (roman) through the body.
        if pastcover.get() {
          set text(font: T.bodyFont, size: 9pt, fill: T.ink)
          place(top, line(length: 100%, stroke: 1.6pt + T.ink))
          place(top, dy: 3pt, line(length: 100%, stroke: 0.6pt + T.ink))
          v(5pt)
          grid(columns: (1fr, auto, 1fr), align: (left + horizon, center + horizon, right),
            text(style: "italic", weight: "bold")[#T.hdrleft],
            if pgvisible.get() {
              box(fill: T.ink, inset: (x: 8pt, y: 2.5pt))[
                #text(fill: white, weight: "bold")[#counter(page).display()]]
            } else { [] },
            [])
        }
      } else if serieslike {
        if pgvisible.get() {
          // counter(page).display() honours the page's native numbering pattern
          // (roman in front matter, arabic in the body)
          align(center)[#text(font: T.bodyFont, size: 9.5pt, fill: T.ink)[#("~")#h(5pt)#counter(page).display()#h(5pt)#("~")]]
        }
      } else {
        set text(size: 8.5pt, fill: T.primary)
        line(length: 100%, stroke: 0.6pt + T.rulec)
        v(-2pt)
        if modern {
          align(center)[#text(weight: "bold")[#counter(page).display()]]
        } else {
          align(center)[#box(fill: T.primary, inset: (x: 8pt, y: 2.5pt), radius: 7pt)[
            #text(fill: white, weight: "bold")[#counter(page).display()]]]
        }
      }
    },
  )
  body
}

// Byline layout. By default a byline is the names joined by bullets and left to wrap,
// as every book before the RE Form 3 Teacher's Guide was laid out and reviewed. A book
// that sets `bylineRows` instead keeps one line when the names fit and otherwise sets
// two names to a line: free wrapping split a name in two on that book's title page
// ("… • Maybin" / "Simuchenje Yamba • …") or, with names kept whole, ended a line on a
// dangling bullet. Opt-in so no other book's cover or title page moves.
#let bylineRows = T.at("bylineRows", default: false)
// A long author list set as balanced rows: names kept whole, no bullet opening a row,
// and the row width lowered step by step while the row count holds, so the last row
// is not left with a lone name (Civic Education Form 4 LB, thirteen authors).
#let bylineBalanced(byline, sep) = layout(sz => {
  let pack(maxw) = {
    let rows = ()
    let cur = ()
    for n in byline {
      if cur.len() > 0 and measure((cur + (n,)).join(sep)).width > maxw { rows.push(cur); cur = (n,) }
      else { cur.push(n) }
    }
    if cur.len() > 0 { rows.push(cur) }
    rows
  }
  let rows = pack(sz.width)
  let w = sz.width
  while w > sz.width * 0.5 {
    let tryRows = pack(w * 0.96)
    if tryRows.len() > rows.len() { break }
    rows = tryRows
    w = w * 0.96
  }
  rows.map(r => r.join(sep)).join(linebreak())
})
#let bylineText(byline, sep) = if not bylineRows { byline.join(sep) } else { layout(sz => {
  let one = byline.map(n => box(n)).join(sep)
  if measure(one).width <= sz.width { one }
  else { byline.chunks(2).map(c => c.map(n => box(n)).join(sep)).join(linebreak()) }
}) }

// ---- title page (series): the book name repeated, modern sans, with a small
// geometric accent that echoes the cover ----
#let titlepage(lines, byline, hero: none, logo: none) = {
  // SYLLABUS title page: a black-and-white echo of the cover — crest + ministry, the
  // title between two grey rules, the level line, the CDC badge and the developed-by
  // block. Unnumbered (its own footer:none page). Mirrors the reference second page.
  if syllabus {
    let subject = lines.at(0, default: "")
    let name = if subject != "" and not ("SYLLABUS" in upper(subject)) { subject } else { T.subject }
    let year = T.at("year", default: "")
    let grey = rgb("#c8c8c8")
    return {
      pagebreak(weak: true)
      page(paper: "a4", flipped: true, margin: (x: 26mm, y: 16mm), header: none, footer: none)[
        #set align(center)
        #if hero != none and hero.file != "" { image("_media/" + hero.file, height: 40mm); v(3mm) }
        #text(font: T.bodyFont, size: 15pt, weight: "bold", fill: T.ink)[Republic of Zambia] #linebreak()
        #text(font: T.bodyFont, size: 18pt, weight: "bold", fill: T.ink)[MINISTRY OF EDUCATION]
        #v(9mm)
        #line(length: 100%, stroke: 3pt + grey)
        #v(7mm)
        #text(font: T.displayFont, size: 33pt, weight: "black", fill: T.ink, tracking: 0.5pt)[#upper(name) SYLLABUS] #linebreak()
        #v(4mm)
        #text(font: T.bodyFont, size: 19pt, weight: "bold", fill: T.ink)[#upper(T.eyebrow)]
        #v(7mm)
        #line(length: 100%, stroke: 3pt + grey)
        #v(11mm)
        #if logo != none and logo.file != "" { image("_media/" + logo.file, height: 26mm); v(4mm) }
        #text(font: T.bodyFont, size: 13pt, weight: "bold", fill: T.ink)[Developed by the Curriculum Development Centre] #linebreak()
        #text(font: T.bodyFont, size: 13pt, weight: "bold", fill: T.ink)[#year]
      ]
      pastcover.update(true)
      pagebreak(weak: true)
    }
  }
  pagebreak(weak: true)
  set text(font: T.displayFont)
  let grade = lines.find(l => hasGradeWord(l))
  let booktype = lines.at(lines.len() - 1, default: "Learner’s Book")
  let formtxt = if grade != none { let m = grade.match(regex("(?i)(form|grade)\\s+\\d+")); if m != none { m.text } else { "" } } else { "" }
  // The subject title: if the grade line is "SUBJECT FORM N" use the stripped
  // subject ("PHYSICS"); if the grade line is just "FORM N", the subject sits on
  // its OWN line ("BIOLOGY") — take the first non-eyebrow, non-grade line.
  let name = subjectName(lines, grade, booktype)
  // the eyebrow is the lead line, unless that line is itself the title (carries
  // FORM/GRADE, or equals the subject) — then fall back to the standard descriptor.
  let rawlead = lines.at(0, default: "")
  let lead = if hasGradeWord(rawlead) or (rawlead == name) { T.eyebrow } else { rawlead }
  let deepteal = T.primary.darken(30%)
  // corner accents tying back to the cover. For a LIGHT signature (yellow) the
  // form tag uses the signature fill with deep text; for a DARK signature
  // (indigo) it uses the brand fill with white text.
  let triangle = if science { T.primary } else { T.signature }
  let slice = if science { T.accent } else { T.primary }
  let brightcov = T.at("coverStyle", default: "") == "form2" or T.at("coverStyle", default: "") == "grade3" or T.at("coverStyle", default: "") == "grade2"
  let formfill = if science { T.primary } else if brightcov { T.accent } else { T.signature }
  let formtext = if T.at("mono", default: false) { white } else if science { white } else if brightcov { T.primary.darken(12%) } else { deepteal }
  if T.at("coverStyle", default: "") == "grade2" {
    // echo of the Grade 2 "Hero Wave" cover: a slim colour bar topped by an accent
    // stripe (the wave crest), plus a couple of playful dots. Width 184mm (not 176)
    // so the bar full-bleeds to BOTH page edges: at dx -21mm the series 17mm margin
    // would otherwise leave a ~4mm gap on the right (the bars were sized for the
    // classic 21mm margin).
    place(top + left, dx: -21mm, dy: -23mm, rect(width: 184mm, height: 15mm, fill: T.primary))
    place(top + left, dx: -21mm, dy: -23mm + 15mm, rect(width: 184mm, height: 1.8mm, fill: T.accent))
    place(top + right, dx: 20mm, dy: 28mm, circle(radius: 6mm, fill: T.accent.transparentize(30%)))
    place(top + left, dx: 14mm, dy: 42mm, circle(radius: 4mm, fill: T.primary.transparentize(55%)))
  } else if T.at("coverStyle", default: "") == "grade3" {
    // playful echo of the cover: a slim colour bar with a SCALLOPED bottom edge
    // across the top, plus a couple of accent dots.
    place(top + left, dx: -21mm, dy: -23mm, rect(width: 184mm, height: 16mm, fill: T.primary))
    for i in range(0, 13) {
      place(top + left, dx: -21mm + float(i) * 16mm, dy: -23mm + 12mm, circle(radius: 4mm, fill: white))
    }
    place(top + right, dx: 20mm, dy: 26mm, circle(radius: 6mm, fill: T.accent.transparentize(30%)))
    place(top + left, dx: 14mm, dy: 40mm, circle(radius: 4mm, fill: T.primary.transparentize(55%)))
  } else if T.at("coverStyle", default: "") == "form2" {
    // cartographic echo: a slim angled green bar + ochre seam across the top,
    // and a faint contour ring, matching the Form 2 cover.
    place(top + left, dx: -21mm, dy: -23mm, polygon(fill: T.primary, (0mm, 0mm), (184mm, 0mm), (184mm, 15mm), (0mm, 19mm)))
    place(top + left, dx: -21mm, dy: -23mm, polygon(fill: T.accent, (0mm, 19mm), (184mm, 15mm), (184mm, 17mm), (0mm, 21mm)))
    place(top + right, dx: 26mm, dy: 30mm, circle(radius: 30mm, fill: none, stroke: 1pt + T.accent.transparentize(72%)))
    place(top + right, dx: 26mm, dy: 30mm, circle(radius: 20mm, fill: none, stroke: 1pt + T.primary.transparentize(78%)))
  } else {
    place(top + left, dx: -6mm, dy: 8mm, polygon(fill: triangle, (0mm, 0mm), (34mm, 0mm), (0mm, 22mm)))
    place(top + left, dx: -6mm, dy: 8mm, polygon(fill: slice, (0mm, 22mm), (0mm, 30mm), (12mm, 22mm)))
  }
  v(if name.len() > 22 { 30mm } else { 36mm })
  align(center)[
    #set par(justify: false)
    #text(size: 16pt, weight: "bold", fill: T.primary, tracking: 1pt)[#upper(lead)]
    #v(if name.len() > 22 { 16mm } else { 22mm })
    #text(size: if name.len() > 22 { 30pt } else if name.len() > 13 { 38pt } else { 44pt }, weight: "bold", fill: deepteal, hyphenate: false)[#name]
    #if formtxt != "" [ #v(9mm)
      #box(fill: formfill, inset: (x: 13pt, y: 6pt), radius: 4pt)[
        #text(size: 22pt, weight: "bold", fill: formtext, tracking: 1pt)[#upper(formtxt)]] ]
    #v(7mm)
    #text(size: 20pt, weight: "bold", fill: T.primary)[#upper(booktype)]
  ]
  // The author byline flows a FIXED gap below the booktype line rather than sitting at
  // an absolute page offset — a long subject name (e.g. "Food and Nutrition") wraps the
  // title to two lines, which pushes the in-flow booktype text down; an absolutely
  // positioned byline stayed put at its old fixed offset and collided with it. Flowing
  // it keeps the same visual gap regardless of how many lines the title wrapped to.
  // One line per author reads best for the usual 1-2 author byline, but a book
  // credited to several authors (e.g. a Teacher's Guide with a whole writing
  // panel) stacks past the publisher block below, which sits at a FIXED offset
  // and doesn't know how far the in-flow byline pushed things down — the two
  // silently overlapped. Past 2 names, wrap them into one centred paragraph
  // instead (matching how the cover's own byline already handles a long list).
  if byline.len() > 0 {
    // With bylineRows, a byline that takes two lines gives that line back here, or a
    // two-line title (RELIGIOUS / EDUCATION) pushes "Lusaka", the title page's last
    // line, over onto a page of its own.
    if bylineRows and byline.len() > 2 { v(9mm) } else { v(16mm) }
    align(center)[
      #text(size: 9pt, weight: "bold", fill: T.primary, tracking: 3pt)[#if byline.len() == 1 { "AUTHOR" } else { "AUTHORS" }]
      #v(3mm)
      // Every author on ONE line, separated by bullets — the same shape the cover's
      // byline uses. Stacking one name per line cost a line and a 3.5mm gap each, and
      // on a title that wraps to two lines (Religious Education, Food and Nutrition…)
      // that was enough to push the publisher imprint off the foot of the page
      // altogether. One line keeps the whole title page on one page, unsqueezed.
      #text(size: 13pt, weight: "medium", fill: T.ink)[#bylineText(byline, "   •   ")]
    ]
  }
  // The publisher imprint used to sit at a FIXED 199mm from the top of the page while
  // the byline above it FLOWS. A subject that wraps the title to two lines (Religious
  // Education, Food and Nutrition, Information and Communication Technology …) pushes
  // the byline that much further down, and at two authors it reached the imprint: the
  // little purple rule printed straight across the last author's name. Flow the imprint
  // to the foot of the page instead — `1fr` takes up whatever is left — so the rule
  // always clears the byline by the same margin however far down the byline ended.
  v(10mm)
  v(1fr)
  align(center)[
    #box(fill: T.primary, width: 28mm, height: 2.5pt, radius: 1pt)
    #v(4mm)
    #text(size: 12pt, weight: "bold", fill: T.ink)[#pubname]
    #v(1mm)
    #text(size: 11pt, fill: T.ink)[Lusaka]]
  v(6mm)
  // Turn the running header on only AFTER the title page, so the title page itself
  // (which already carries the big CHEMISTRY / FORM 1 / LEARNER'S BOOK) shows no
  // redundant masthead. The imprint page onward gets the header.
  pastcover.update(true)
  pagebreak(weak: true)
}

// ---- cover page (a designed, layered cover, drawn in Typst) ---------------
// A small decorative "circuit node": a ring with a filled centre + short wires.
#let cnode(x, y, c, r: 2.4mm) = place(top + left, dx: x, dy: y, {
  circle(radius: r, fill: none, stroke: 0.8pt + c)
  place(center + horizon, circle(radius: r * 0.34, fill: c))
})
#let cdot(x, y, c, r: 1.1mm) = place(top + left, dx: x, dy: y, circle(radius: r, fill: c))
// A small flat "berry cluster" food accent for the series cover's
// `T.motif == "food"` themes: three overlapping circles in warm harvest
// colours, built from the same circle primitive as cnode/cdot above (no
// rotated-ellipse "leaf" shapes — those read as illegible slivers at this
// size), gated to those themes so no other "series" cover picks it up.
#let berrycluster(x, y, c1, c2, c3, r: 3.2mm) = place(top + left, dx: x, dy: y, {
  circle(radius: r, fill: c1)
  place(dx: r * 1.5, dy: r * 0.3, circle(radius: r * 0.8, fill: c2))
  place(dx: r * 0.5, dy: r * 1.7, circle(radius: r * 0.65, fill: c3))
})

#let cover(lines, byline, hero, logo, isbn, finished: false) = {
  // The cover keeps its OWN palette even when the interior is printed black-and-white:
  // shadow T with the cover colours so every T.primary/accent/… below draws in colour.
  // (For normal books the cover colours default to the body colours, so this is a no-op.)
  let T = (..T, primary: T.covPrimary, primary2: T.covPrimary2, accent: T.covAccent, signature: T.covSignature, cyan: T.covCyan, ink: T.covInk, rulec: T.covRulec)
  let subject = lines.at(0, default: "")
  let grade = if lines.len() > 1 { lines.slice(1).find(l => hasGradeWord(l)) } else { none }
  let booktype = lines.at(lines.len() - 1, default: "Learner’s Book")

  // ---------- FINISHED cover: the manuscript ships a complete, already-designed
  // cover graphic (title, book type, authors, publisher/logo all baked into the
  // image itself) rather than a plain hero photo for the template to dress up.
  // Render it full-bleed and skip every template overlay (title text, byline,
  // logo, motif) — drawing any of that on top would duplicate what the image
  // already carries. Opt in per book via the `finishedCover` override once a
  // manuscript's cover page is confirmed to be pre-designed like this. ----------
  if syllabus {
    // ---------- SYLLABUS cover SPREAD (CDC camera-ready): ONE double-wide sheet — the
    // BACK cover on the left panel, the FRONT cover on the right panel, on a solid subject
    // field with a full-width title band. Then the interior continues as normal A4 pages. --
    let field = T.covSignature
    let band = T.at("covBand", default: white)
    let ftext = T.at("covText", default: white)
    let title = T.at("covTitle", default: T.ink)
    let name = if subject != "" and not ("SYLLABUS" in upper(subject)) { subject } else { T.subject }
    let year = T.at("year", default: "")
    let fdx = 297mm   // left edge of the FRONT (right) panel
    page(width: 594mm, height: 210mm, flipped: false, margin: 0pt, header: none, footer: none, fill: field)[
      // full-width title band across the whole spread
      #place(top + left, dy: 82mm, rect(width: 100%, height: 40mm, fill: band, stroke: none))
      // ---- FRONT cover (right panel) ----
      #place(top + left, dx: fdx, dy: 9mm, box(width: 297mm)[
        #set align(center)
        #if hero != none and hero.file != "" { image("_media/" + hero.file, height: 40mm); v(2.5mm) }
        #text(font: T.bodyFont, size: 19pt, weight: "bold", fill: ftext)[Republic of Zambia] #linebreak()
        #text(font: T.bodyFont, size: 27pt, weight: "bold", fill: ftext)[Ministry of Education]
      ])
      #place(top + left, dx: fdx, dy: 82mm, box(width: 297mm, height: 40mm)[
        #set align(center + horizon)
        #stack(spacing: 4mm,
          text(font: T.displayFont, size: 31pt, weight: "black", fill: title, tracking: 0.5pt)[#upper(name) SYLLABUS],
          text(font: T.bodyFont, size: 18pt, weight: "bold", fill: title)[#upper(T.eyebrow)])
      ])
      #place(top + left, dx: fdx, dy: 128mm, box(width: 297mm)[
        #set align(center)
        #if logo != none and logo.file != "" { image("_media/" + logo.file, height: 30mm) }
      ])
      #place(top + left, dx: fdx, dy: 176mm, box(width: 297mm)[
        #set align(center)
        #text(font: T.bodyFont, size: 13pt, weight: "bold", fill: ftext)[DEVELOPED BY THE CURRICULUM DEVELOPMENT CENTRE] #linebreak()
        #text(font: T.bodyFont, size: 13pt, weight: "bold", fill: ftext)[LUSAKA] #linebreak()
        #text(font: T.bodyFont, size: 13pt, weight: "bold", fill: ftext)[#year]
      ])
      // ---- BACK cover (left panel): ISBN/barcode reserve + printer imprint ----
      #place(top + left, dx: 0mm, dy: 58mm, box(width: 297mm)[
        #set align(center)
        #box(width: 120mm, height: 34mm, fill: white, stroke: 0.75pt + rgb("#cccccc"))[
          #set align(center + horizon)
          #{
            if isbn != none { text(font: T.bodyFont, size: 13pt, fill: black)[ISBN #isbn] }
            else { text(font: T.bodyFont, size: 10pt, fill: rgb("#999999"))[ISBN / barcode] }
          }
        ]
      ])
      #place(top + left, dx: 0mm, dy: 150mm, box(width: 297mm)[
        #set align(center)
        #text(font: T.bodyFont, size: 13pt, weight: "bold", fill: ftext)[Printed by] #linebreak()
        #text(font: T.bodyFont, size: 13pt, weight: "bold", fill: ftext)[#pubname]
      ])
    ]
    pastcover.update(true)
    pagebreak(weak: true)
  } else if finished and hero != none {
    page(margin: 0pt, header: none, footer: none, width: 176mm, height: 250mm)[
      #image("_media/" + hero.file, width: 100%, height: 100%, fit: "cover")
    ]
  } else if science {
    // ---------- SCIENCE cover (Physics): deep-indigo signature field with
    // concentric "electron orbit" rings, white title, amber FORM tag ----------
    let gl = if hasGradeWord(subject) { subject } else { grade }
    let formtxt = if gl != none { let m = gl.match(regex("(?i)(form|grade)\\s+\\d+")); if m != none { m.text } else { "" } } else { "" }
    // The subject title comes from the subject line with any form/grade token
    // stripped (e.g. "PHYSICS FORM 4" -> "PHYSICS"). When the subject and form
    // sit on SEPARATE lines (e.g. "BIOLOGY" + "FORM 4"), stripping leaves the
    // subject intact; fall back to the raw subject if stripping empties it.
    let nm = subject.replace(regex("(?i)\\s*(form|grade)\\s+\\d+"), "").trim()
    let name = if nm != "" { nm } else { subject }
    let amber = T.accent
    page(margin: 0pt, header: none, footer: none, fill: T.signature, width: 176mm, height: 250mm)[
      #set text(font: T.displayFont)
      // top-right motif: chemistry (flask) keeps the field clean — a single slim
      // amber accent bar under the masthead is drawn later; Grade 6 Science
      // (earth) gets its own pebble/sunburst design below; physics (and every
      // other science theme) keeps the concentric electron orbits.
      #if T.motif != "flask" and T.motif != "earth" and T.motif != "circuit" [
        #place(top + right, dx: 32mm, dy: -30mm, circle(radius: 50mm, fill: none, stroke: 1pt + white.transparentize(72%)))
        #place(top + right, dx: 32mm, dy: -30mm, circle(radius: 37mm, fill: none, stroke: 1pt + white.transparentize(80%)))
        #place(top + right, dx: 32mm, dy: -30mm, circle(radius: 24mm, fill: none, stroke: 1.4pt + amber.transparentize(25%)))
        #place(top + right, dx: 28mm, dy: -34mm, circle(radius: 2.6mm, fill: amber))
        #place(bottom + left, dx: -36mm, dy: 40mm, circle(radius: 44mm, fill: none, stroke: 1pt + white.transparentize(82%)))
      ]
      // GRADE 6 SCIENCE (earth): a warm, hands-on identity distinct from every
      // other science book's orbits/flask/cell — the same proven ring anchor
      // point as the electron-orbit design above (so the rings still peek out
      // from behind the masthead the same way). The field itself is earth-
      // green (T.signature falls back to T.primary — see themes.js); ocean-
      // blue on that green field read poorly (too low-contrast/muddy), so
      // both rings stay in the white/orange family instead — the second ring
      // is tinted energetic-orange (T.accent), echoing the GRADE 6 badge.
      // Plus a small energetic-orange sunburst (light/energy — this book's
      // own Materials and Energy topic) sitting just inside the rings where
      // it's actually on-page (the orbit dot's own dx/dy, reused as-is,
      // places a small shape almost entirely off the top edge).
      // `coverArt: "faith"` (opt-in, Religious Studies Form 5 TG): an eight-point
      // rosette of two interlaced squares, a figure shared by many traditions rather
      // than the emblem of one: a gold one and a pale twin either side of the form
      // badge, faint halo rings in the corner the orbit rings use, and a large quiet
      // echo bottom-left. Replaces the earth rings and sunburst.
      #let faith = T.at("covArt", default: "") == "faith"
      #let rosette(r, col, w) = box(width: 2 * r, height: 2 * r)[
        #place(center + horizon, circle(radius: r, fill: none, stroke: w + col))
        #place(center + horizon, rect(width: 1.3 * r, height: 1.3 * r, fill: none, stroke: w + col))
        #place(center + horizon, rotate(45deg, rect(width: 1.3 * r, height: 1.3 * r, fill: none, stroke: w + col)))
        #place(center + horizon, circle(radius: 0.42 * r, fill: none, stroke: w + col))
        #place(center + horizon, circle(radius: 0.08 * r, fill: col))]
      #if faith [
        #place(top + right, dx: 32mm, dy: -30mm, circle(radius: 50mm, fill: none, stroke: 1pt + white.transparentize(80%)))
        #place(top + right, dx: 32mm, dy: -30mm, circle(radius: 58mm, fill: none, stroke: 0.6pt + white.transparentize(86%)))
        #place(top + left, dx: 136mm, dy: 47mm, rosette(15mm, amber.transparentize(20%), 1pt))
        #place(top + left, dx: 10mm, dy: 47mm, rosette(15mm, white.transparentize(70%), 1pt))
        #place(bottom + left, dx: -30mm, dy: 30mm, rosette(40mm, white.transparentize(86%), 1pt))
      ]
      #if T.motif == "earth" and not faith [
        #place(top + right, dx: 32mm, dy: -30mm, circle(radius: 50mm, fill: none, stroke: 1pt + white.transparentize(72%)))
        #place(top + right, dx: 32mm, dy: -30mm, circle(radius: 37mm, fill: none, stroke: 1pt + T.accent.transparentize(35%)))
        #place(top + right, dx: 6mm, dy: 10mm, circle(radius: 2.8mm, fill: amber))
        #place(top + right, dx: 6mm, dy: 10mm, line(start: (0mm, 0mm), end: (-7mm, -3mm), stroke: 1.4pt + amber.transparentize(15%)))
        #place(top + right, dx: 6mm, dy: 10mm, line(start: (0mm, 0mm), end: (-8mm, 3mm), stroke: 1.4pt + amber.transparentize(15%)))
        #place(top + right, dx: 6mm, dy: 10mm, line(start: (0mm, 0mm), end: (-2mm, 9mm), stroke: 1.4pt + amber.transparentize(15%)))
        #place(bottom + left, dx: -36mm, dy: 40mm, circle(radius: 44mm, fill: none, stroke: 1pt + white.transparentize(82%)))
      ]
      // COMPUTING / IT books (circuit): faint gadget outlines and connection
      // traces instead of the concentric orbit rings above. The rings read as
      // planets — fine for physics, wrong for a computing book — so an ICT or
      // Computer Science cover gets a chip package with pin ticks, a few via
      // pads, and trace lines running off toward the page edges and down the
      // side margin. Everything stays in the same faint white/accent family and
      // the same corners the rings occupied (top-right, bottom-left), so the
      // masthead and hero card sit on top of it exactly as before.
      //
      // `v` varies the art a little from book to book, so ICT, Computer Science
      // and any future computing title are recognisably the same family without
      // being the same picture. It is derived from the subject name rather than
      // randomised, so a given book's cover is stable across rebuilds and a
      // Learner's Book matches its own Teacher's Guide (both carry the same
      // subject; only `booktype` differs).
      #if T.motif == "circuit" [
        #let v = calc.rem(subject.len(), 3)
        #let trace = stroke(paint: white.transparentize(72%), thickness: 1pt, cap: "round", join: "round")
        #let faint = stroke(paint: white.transparentize(84%), thickness: 0.8pt, cap: "round", join: "round")
        #let trail = stroke(paint: white.transparentize(80%), thickness: 1pt, cap: "round", dash: "dotted")
        // pads are placed by their CENTRE, unlike Typst's top-left default for
        // `place` + `circle`, so the geometry below reads as coordinates on the
        // trace rather than as corner offsets.
        #let pad(x, y, r, c) = place(top + left, dx: x - r, dy: y - r, circle(radius: r, fill: c))
        #let ring(x, y, r, c) = place(top + left, dx: x - r, dy: y - r, circle(radius: r, fill: none, stroke: 1.1pt + c))
        #let seg(x1, y1, x2, y2, s) = place(top + left, line(start: (x1, y1), end: (x2, y2), stroke: s))

        // ---- top-right: the chip package ----
        // Sized/nudged per book; the pin ticks always run down its left edge and
        // along its bottom, which is what makes it read as a chip rather than a
        // plain rectangle.
        // The masthead is placed at dy: 22mm, so the chip AND the pin ticks under it
        // stop by ~19mm. A chip reaching 32mm sat across the eyebrow line and its
        // outline ran through "LEVEL" of "SECONDARY EDUCATION ORDINARY LEVEL" on
        // every computing cover (ICT Form 3, Computer Science Form 3).
        #let cx = if v == 1 { 128mm } else { 133mm }
        #let cy = if v == 2 { 4mm } else { 3mm }
        #let cw2 = if v == 1 { 32mm } else { 27mm }
        #let chh = if v == 2 { 11mm } else { 12mm }
        #place(top + left, dx: cx, dy: cy, rect(width: cw2, height: chh, radius: 1.5mm, fill: none, stroke: trace))
        #for i in range(0, 4) {
          seg(cx - 5mm, cy + 2.5mm + i * (chh - 5mm) / 3, cx, cy + 2.5mm + i * (chh - 5mm) / 3, faint)
        }
        #for i in range(0, 3) {
          seg(cx + 6mm + i * 7mm, cy + chh, cx + 6mm + i * 7mm, cy + chh + 4mm, faint)
        }
        // traces off the chip to the page edges
        #seg(cx + cw2, cy + 3mm, 176mm, cy + 3mm, trace)
        #seg(cx + 9mm, cy, cx + 9mm, 0mm, faint)
        // The elbow leaves the chip on its RIGHT side and drops down the right
        // MARGIN, not back across the page. Routed inward (an earlier version ran
        // it down x = cx - 18mm) it crossed the centred masthead, and the dotted
        // trail read as a line ruled through "COMMUNICATION" / "TECHNOLOGY". The
        // masthead block is 158mm wide on a 176mm page, so only the outer ~9mm is
        // reliably clear of title glyphs -- hence x: 171mm, and a stop well above
        // the hero card.
        #let ey = cy + chh - 2.5mm
        #seg(cx + cw2, ey, 171mm, ey, trace)
        #pad(171mm, ey, 1.5mm, T.accent.transparentize(35%))
        #seg(171mm, ey, 171mm, if v == 0 { 96mm } else { 84mm }, trail)
        #ring(cx + cw2 - 4mm, cy + chh / 2, 1.6mm, amber.transparentize(30%))

        // ---- bottom-left: a smaller gadget (a screen/tablet outline) ----
        // Mirrors the corner the old lower ring sat in, so the cover keeps its
        // diagonal balance. v picks whether it reads as a tablet or a small
        // hand-held, which is the most visible of the per-book differences.
        #let gx = 12mm
        // v2 sits its gadget LANDSCAPE, so it needs a little more headroom than the
        // portrait variants to clear the hero card, whose bottom edge is ~196mm.
        #let gy = if v == 2 { 201mm } else { 202mm }
        #let gw = if v == 2 { 30mm } else { 22mm }
        #let gh = if v == 2 { 20mm } else { 30mm }
        #place(top + left, dx: gx, dy: gy, rect(width: gw, height: gh, radius: 2mm, fill: none, stroke: trace))
        #place(top + left, dx: gx + 2.5mm, dy: gy + 3mm, rect(width: gw - 5mm, height: gh - 8mm, radius: 0.8mm, fill: white.transparentize(93%), stroke: faint))
        #pad(gx + gw / 2, gy + gh - 2.5mm, 1.1mm, white.transparentize(55%))
        // traces leaving the gadget toward the page edges
        #seg(gx, gy + 8mm, 0mm, gy + 8mm, faint)
        // The trace turns down 6mm out from the gadget: at 12mm its node sat at ~54mm
        // with the landscape gadget, touching the first letter of a centred author
        // byline (ICT Form 3 TG, "Dr Clement Mulenga Sinyangwe (PhD)").
        #let tx = gx + gw + 6mm
        #seg(gx + gw, gy + gh - 6mm, tx, gy + gh - 6mm, trace)
        #pad(tx, gy + gh - 6mm, 1.5mm, T.accent.transparentize(45%))
        #seg(tx, gy + gh - 6mm, tx, 250mm, trail)
        // a couple of loose vias in the open field, so the two corners read as
        // parts of one board rather than two isolated drawings
        #pad(26mm, gy - 14mm, 1.3mm, white.transparentize(62%))
        #pad(if v == 1 { 40mm } else { 34mm }, gy - 26mm, 1mm, white.transparentize(70%))
      ]
      // MUSICAL ARTS (notes): a scatter of small colourful eighth/beamed notes in the
      // open blue field around the masthead and hero photo — echoes the manuscript's
      // own note-and-staff illustration without drawing on top of the photo itself.
      #if T.motif == "notes" [
        #place(top + left, dx: 14mm, dy: 14mm, rotate(-12deg, text(size: 26pt, fill: white.transparentize(25%))[♪]))
        #place(top + right, dx: -14mm, dy: 46mm, rotate(10deg, text(size: 22pt, fill: amber.transparentize(10%))[♬]))
        #place(bottom + left, dx: 12mm, dy: -96mm, rotate(8deg, text(size: 24pt, fill: T.cyan.transparentize(10%))[♫]))
        #place(bottom + right, dx: -16mm, dy: -30mm, rotate(-8deg, text(size: 22pt, fill: white.transparentize(30%))[♪]))
      ]
      // masthead — CENTRED with the SAME rhythm as the English cover (eyebrow,
      // title, an accent rule, the form tag, then the book type). par spacing is
      // zeroed so the explicit #v values fully control the layout.
      // justify: false — a cover title that wraps must stay ragged-centred. Justified,
      // a two-word first line is stretched to the full 158mm ("INFORMATION      AND"),
      // which reads as broken. Only bites once a subject is long enough to wrap, so it
      // went unnoticed until a book with a long name ("Information and Communication
      // Technology") came through.
      #let mastheadBlock = block(width: 158mm)[#set par(spacing: 0pt, justify: false); #align(center)[
        #text(size: 14pt, weight: "bold", fill: amber, tracking: 3pt)[#upper(T.eyebrow)]
        #v(6mm)
        // shrink a long subject so it never hyphenates / overflows
        #text(size: if name.len() > 13 { 40pt } else { 54pt }, weight: "bold", fill: white, hyphenate: false)[#name]
        #v(4mm)
        #if faith {
          // the title rule with a diamond at its centre
          box(width: 60mm, height: 7pt)[
            #place(left + horizon, box(fill: amber, width: 26mm, height: 2pt, radius: 1pt))
            #place(right + horizon, box(fill: amber, width: 26mm, height: 2pt, radius: 1pt))
            #place(center + horizon, rotate(45deg, rect(width: 5pt, height: 5pt, fill: amber)))]
        } else { box(fill: amber, width: 46mm, height: 3pt, radius: 1.5pt) }
        #if formtxt != "" [ #v(7mm)
          #box(fill: amber, inset: (x: 13pt, y: 6pt), radius: 4pt)[
            #text(size: 28pt, weight: "bold", fill: T.primary.darken(8%), tracking: 1pt)[#upper(formtxt)]] ]
        #v(5mm)
        #text(size: T.at("covBooktypeSize", default: 18pt), weight: "bold", fill: white)[#upper(booktype)]
      ]]
      #place(top + center, dy: 22mm, mastheadBlock)
      // hero photo (straight, white frame) when present; otherwise a central
      // "atom" motif (nucleus + elliptical orbits + electrons) fills the field.
      // The hero photo and the masthead above used to sit at INDEPENDENT fixed
      // offsets, which worked as long as the title was a short single word
      // (Physics, Chemistry) — but an Advanced Level cover's big title is the
      // long generic "Advanced Secondary Education Level" phrase (verbatim
      // from the manuscript's own title page, not the subject name), which
      // wraps to 3 lines and pushed past the fixed hero offset, so the photo
      // landed on top of the "Teacher's Guide" line below it. Measuring the
      // masthead's actual rendered height and only pushing the hero (and the
      // byline below it) down when it would otherwise collide keeps every
      // existing short-title cover pixel-identical while fixing the
      // long-title case.
      #let heroBaseDy = if T.motif == "flask" { 104mm } else { 110mm }
      #let earthCard = T.motif == "earth" and byline.len() > 0
      #context {
        let mastheadH = measure(mastheadBlock).height
        let heroDy = calc.max(heroBaseDy, 22mm + mastheadH + 8mm)
        if hero != none and T.motif == "flask" {
          // CHEMISTRY hero: a clean 3:2 landscape plate in a simple white frame, with a
          // slim amber accent bar sitting just above it. No motif.
          place(top + center, dy: heroDy, box(width: 148mm, height: 78mm, clip: true, radius: 3pt, stroke: 4pt + white)[
            #image("_media/" + hero.file, width: 100%, height: 78mm, fit: "cover")])
          place(top + center, dy: heroDy - 6mm, box(fill: amber, width: 148mm, height: 3pt, radius: 1.5pt))
        } else if hero != none and faith {
          // the picture in an arched window: round-topped, a white frame, a fine gold
          // keyline 2.5mm outside it, and a small gold diamond at the apex
          let arch = (top-left: 24mm, top-right: 24mm, bottom-left: 2pt, bottom-right: 2pt)
          let archOut = (top-left: 26.5mm, top-right: 26.5mm, bottom-left: 3pt, bottom-right: 3pt)
          place(top + center, dy: heroDy - 2.5mm, box(width: 149mm, height: 83mm, radius: archOut, stroke: 0.8pt + amber))
          place(top + center, dy: heroDy, box(width: 144mm, height: 78mm, clip: true, radius: arch, stroke: 3pt + white)[
            #image("_media/" + hero.file, width: 100%, height: 78mm, fit: "cover")])
          place(top + center, dy: heroDy - 5.3mm, rotate(45deg, rect(width: 4mm, height: 4mm, fill: amber, stroke: 1.2pt + T.signature)))
        } else if hero != none {
          place(top + center, dy: heroDy, box(width: 144mm, height: 78mm, clip: true, radius: 2pt, stroke: 3pt + white)[
            #image("_media/" + hero.file, width: 100%, height: 78mm, fit: "cover")])
        } else if T.motif == "cell" {
          // biology: a stylised CELL — membrane, nucleus + nucleolus, and a few
          // organelles (mitochondria-like ellipses) and free dots.
          place(top + center, dy: 104mm, box(width: 96mm, height: 72mm)[
            #place(center + horizon, circle(radius: 33mm, fill: white.transparentize(94%), stroke: 1.4pt + white.transparentize(45%)))
            #place(center + horizon, dx: 5mm, dy: -3mm, circle(radius: 12mm, fill: T.cyan.transparentize(55%), stroke: 1.2pt + T.cyan.transparentize(15%)))
            #place(center + horizon, dx: 8mm, dy: -5mm, circle(radius: 3.2mm, fill: white.transparentize(20%)))
            #place(center + horizon, dx: -16mm, dy: 9mm, rotate(25deg, ellipse(width: 13mm, height: 5mm, fill: none, stroke: 1pt + white.transparentize(50%))))
            #place(center + horizon, dx: -11mm, dy: -14mm, rotate(-30deg, ellipse(width: 10mm, height: 4mm, fill: none, stroke: 1pt + white.transparentize(58%))))
            #place(center + horizon, dx: 17mm, dy: 14mm, circle(radius: 2.2mm, fill: amber))
            #place(center + horizon, dx: 19mm, dy: -13mm, circle(radius: 1.6mm, fill: white.transparentize(40%)))
            #place(center + horizon, dx: -21mm, dy: -4mm, circle(radius: 1.4mm, fill: amber.lighten(15%)))
          ])
        } else if T.motif == "flask" {
          // chemistry: a conical (Erlenmeyer) flask with a rising bubble stream — a
          // clean laboratory identity distinct from the physics orbits and the biology
          // cell. No benzene-ring hexagon (the locked chemistry design drops hexagons
          // everywhere); the flask is centred on the page on its own.
          place(top + center, dy: 104mm, box(width: 100mm, height: 74mm)[
            // flask body (triangle) + neck, drawn from white strokes
            #place(center + horizon, dx: -9mm, dy: 8mm, polygon(fill: white.transparentize(88%), stroke: 1.6pt + white,
              (0mm, 0mm), (30mm, 0mm), (19mm, -34mm), (11mm, -34mm)))
            // neck walls
            #place(center + horizon, dx: -9mm, dy: 8mm, line(start: (11mm, -34mm), end: (11mm, -44mm), stroke: 1.6pt + white))
            #place(center + horizon, dx: -9mm, dy: 8mm, line(start: (19mm, -34mm), end: (19mm, -44mm), stroke: 1.6pt + white))
            // mouth lip
            #place(center + horizon, dx: -9mm, dy: 8mm, box(width: 12mm, height: 2.4pt, fill: amber, radius: 1pt))
            // liquid line inside the flask
            #place(center + horizon, dx: -9mm, dy: 8mm, line(start: (4mm, -8mm), end: (26mm, -8mm), stroke: 1pt + amber.transparentize(20%)))
            // bubbles rising from the neck
            #place(center + horizon, dx: 6mm, dy: -34mm, circle(radius: 1.8mm, fill: amber))
            #place(center + horizon, dx: 10mm, dy: -42mm, circle(radius: 1.2mm, fill: white.transparentize(20%)))
            #place(center + horizon, dx: 4mm, dy: -48mm, circle(radius: 1mm, fill: amber.lighten(15%)))
          ])
        } else {
          place(top + center, dy: 108mm, box(width: 90mm, height: 64mm)[
            #place(center + horizon, ellipse(width: 86mm, height: 30mm, fill: none, stroke: 1.2pt + white.transparentize(40%)))
            #place(center + horizon, rotate(60deg, ellipse(width: 86mm, height: 30mm, fill: none, stroke: 1.2pt + white.transparentize(40%))))
            #place(center + horizon, rotate(-60deg, ellipse(width: 86mm, height: 30mm, fill: none, stroke: 1.2pt + amber.transparentize(20%))))
            #place(center + horizon, circle(radius: 5mm, fill: amber))
            #place(center + horizon, dx: 43mm, circle(radius: 2mm, fill: white))
            #place(center + horizon, dx: -21mm, dy: -23mm, circle(radius: 2mm, fill: white))
            #place(center + horizon, dx: -22mm, dy: 24mm, circle(radius: 2mm, fill: amber.lighten(15%)))
          ])
        }
        // authors (small, wraps if long), then publisher + logo. Full-opacity,
        // semibold text — a lightly transparentized white read fine on the
        // original deep indigo/purple/navy science covers but washes out to a
        // pale, hard-to-read grey-green on a lighter/more saturated field like
        // Grade 6 Science's green, so this is no longer transparentized at all.
        let bylineBlock = block(width: 152mm)[#align(center)[
          #text(size: 9pt, weight: "bold", fill: amber, tracking: 3pt)[#if byline.len() == 1 { "AUTHOR" } else { "AUTHORS" }]
          #v(2mm)
          #text(size: 10.5pt, weight: "semibold", fill: white)[#bylineText(byline, "    •    ")]]]
        if earthCard {
          // GRADE 6 SCIENCE (earth): a soft, rounded, barely-there card behind the
          // author credit — the cover otherwise being one flat colour field reads
          // a bit plain/severe for a primary-school audience, and this lifts the
          // (often long) author list off the green rather than leaving it to
          // float directly on the field. The card used to sit at a fixed dy
          // flush against the photo's bottom edge (no gap) with a fixed 42mm
          // height that a long author list (this format regularly lists a dozen
          // contributors) overflowed — spilling text past the card into the
          // logo/publisher line below it. Both are now measured/derived: a real
          // gap under the photo, and a height that actually fits the byline, with
          // the logo+publisher line placed below the card's own bottom edge
          // instead of pinned to the page bottom, so it never overlaps.
          // The cover page is only 250mm tall (not A4) and this sits below a
          // 78mm-tall photo already 110mm+ down the page, so every gap here is
          // kept deliberately tight — a generous padding budget (that reads fine
          // on a full A4 page) pushed the logo/publisher line off the bottom
          // edge of this shorter page entirely.
          let bylineH = measure(bylineBlock).height
          let cardTop = heroDy + 78mm + 5mm
          let cardH = bylineH + 8mm
          place(top + center, dy: cardTop, box(width: 164mm, height: cardH, radius: 6mm, fill: white.transparentize(88%), stroke: 1pt + white.transparentize(75%)))
          place(top + center, dy: cardTop + 4mm, bylineBlock)
          place(top + center, dy: cardTop + cardH + 5mm, align(center)[
            #if logo != none [ #image("_media/" + logo.file, height: 11mm) #v(2mm) ]
            #text(size: 10.5pt, weight: "bold", fill: white)[#pubname]
          ])
        } else if byline.len() > 0 {
          let bylineDy = if hero != none { calc.max(196mm, heroDy + 78mm + 10mm) } else { 196mm }
          place(top + center, dy: bylineDy, bylineBlock)
        }
      }
      #if not earthCard [
        #place(bottom + center, dy: -12mm, align(center)[
          #if logo != none [ #image("_media/" + logo.file, height: 11mm) #v(2mm) ]
          #text(size: 10.5pt, weight: "bold", fill: white)[#pubname]
        ])
      ]
    ]
  } else if series and T.at("coverStyle", default: "") == "form1" {
    // ---------- FORM 1 cover: a younger, friendlier look that is clearly distinct
    // from the Form 4 series cover (rounded colour header band + a straight,
    // thick-framed hero), but keeps the SAME word order: eyebrow -> subject ->
    // FORM tag -> book type -> photo -> authors -> publisher. ----------
    let gl = grade
    let formtxt = if gl != none { let m = gl.match(regex("(?i)(form|grade)\\s+\\d+")); if m != none { m.text } else { "" } } else { "" }
    let name = subjectName(lines, gl, booktype)
    let deep = T.primary.darken(12%)
    page(margin: 0pt, header: none, footer: none, fill: T.signature, width: 176mm, height: 250mm)[
      #set text(font: T.displayFont)
      // playful accent dots scattered on the signature field
      #place(top + left, dx: 14mm, dy: 150mm, circle(radius: 4mm, fill: T.accent.transparentize(35%)))
      #place(top + right, dx: -12mm, dy: 162mm, circle(radius: 6mm, fill: T.primary.transparentize(55%)))
      #place(top + right, dx: -16mm, dy: 232mm, circle(radius: 3mm, fill: T.accent.transparentize(45%)))
      // rounded colour header band carrying the masthead
      #place(top + center, block(width: 176mm, height: 96mm, fill: T.primary,
        radius: (bottom-left: 30mm, bottom-right: 30mm))[
        #set par(spacing: 0pt, justify: false)
        #place(top + center, dy: 17mm, block(width: 150mm)[#align(center)[
          #text(size: 13pt, weight: "bold", fill: white.transparentize(12%), tracking: 3pt)[#upper(subject)]
          #v(6mm)
          #text(size: if name.len() > 13 { 38pt } else { 50pt }, weight: "bold", fill: white, hyphenate: false)[#name]
          #v(4mm)
          #box(fill: T.accent, width: 42mm, height: 3pt, radius: 1.5pt)
          #if formtxt != "" [ #v(6mm)
            #box(fill: T.accent, inset: (x: 14pt, y: 6pt), radius: 20pt)[
              #text(size: 24pt, weight: "bold", fill: white, tracking: 1pt)[#upper(formtxt)]] ]
          #v(4mm)
          #text(size: 16pt, weight: "bold", fill: white.transparentize(8%))[#upper(booktype)]
        ]])
      ])
      // straight, thick-framed hero (soft drop plate behind for depth)
      #if hero != none [
        #place(top + center, dy: 109mm, box(width: 132mm, height: 78mm, radius: 5mm, fill: deep))
        #place(top + center, dy: 106mm, box(width: 132mm, height: 78mm, radius: 5mm, clip: true, stroke: 5pt + white)[
          #image("_media/" + hero.file, width: 100%, height: 78mm, fit: "cover")])
      ] else [
        #place(top + center, dy: 106mm, box(width: 132mm, height: 78mm, radius: 5mm, fill: T.primary, stroke: 5pt + white)[
          #place(center + horizon, circle(radius: 22mm, fill: white.transparentize(88%)))
          #place(center + horizon, dx: 36mm, dy: -18mm, circle(radius: 9mm, fill: T.accent.transparentize(45%)))])
      ]
      // authors
      #if byline.len() > 0 [
        #place(top + center, dy: 197mm, block(width: 160mm)[#align(center)[
          #text(size: 9pt, weight: "bold", fill: T.primary, tracking: 3pt)[#if byline.len() == 1 { "AUTHOR" } else { "AUTHORS" }]
          #v(2mm)
          #text(size: 9.5pt, weight: "bold", fill: deep)[#bylineText(byline, "  •  ")]]])
      ]
      // publisher + logo
      #place(bottom + center, dy: -13mm, align(center)[
        #if logo != none [ #image("_media/" + logo.file, height: 12mm) #v(2mm) ]
        #text(size: 10.5pt, weight: "bold", fill: T.primary)[#pubname]
      ])
    ]
  } else if series and T.at("coverStyle", default: "") == "form2" {
    // ---------- FORM 2 cover: a cartographic "atlas" look, clearly distinct from
    // both the Form 1 (rounded band) and the default series (corner wedges) covers.
    // Map-paper ground, an ANGLED colour header carrying the masthead, faint
    // topographic contour rings, and a straight, double-framed hero. Keeps the
    // SAME word order: eyebrow -> subject -> FORM tag -> book type -> photo ->
    // authors -> publisher. ----------
    let gl = grade
    let formtxt = if gl != none { let m = gl.match(regex("(?i)(form|grade)\\s+\\d+")); if m != none { m.text } else { "" } } else { "" }
    let name = subjectName(lines, gl, booktype)
    let paper = rgb("#f4f1e6")
    let deep = T.primary.darken(12%)
    page(margin: 0pt, header: none, footer: none, fill: paper, width: 176mm, height: 250mm)[
      #set text(font: T.displayFont)
      // faint topographic contour rings, bottom-right (map-elevation motif)
      #place(bottom + right, dx: 34mm, dy: 30mm, circle(radius: 64mm, fill: none, stroke: 1pt + T.accent.transparentize(74%)))
      #place(bottom + right, dx: 34mm, dy: 30mm, circle(radius: 50mm, fill: none, stroke: 1pt + T.accent.transparentize(78%)))
      #place(bottom + right, dx: 34mm, dy: 30mm, circle(radius: 37mm, fill: none, stroke: 1pt + T.primary.transparentize(80%)))
      #place(bottom + right, dx: 34mm, dy: 30mm, circle(radius: 25mm, fill: none, stroke: 1pt + T.primary.transparentize(84%)))
      // angled colour header (diagonal bottom edge) with a thin ochre seam
      #place(top + left, polygon(fill: T.primary, (0mm, 0mm), (176mm, 0mm), (176mm, 86mm), (0mm, 100mm)))
      #place(top + left, polygon(fill: T.accent, (0mm, 100mm), (176mm, 86mm), (176mm, 90.5mm), (0mm, 104.5mm)))
      // masthead, centred within the header band
      #place(top + center, dy: 15mm, block(width: 152mm)[#set par(spacing: 0pt, justify: false); #align(center)[
        #text(size: 13pt, weight: "bold", fill: T.accent, tracking: 3.5pt)[#upper(subject)]
        #v(6mm)
        #text(size: if name.len() > 13 { 38pt } else { 50pt }, weight: "bold", fill: white, hyphenate: false)[#name]
        #v(4mm)
        #box(fill: T.accent, width: 44mm, height: 3pt, radius: 1.5pt)
        #if formtxt != "" [ #v(6mm)
          #box(fill: T.accent, inset: (x: 14pt, y: 6pt), radius: 4pt)[
            #text(size: 24pt, weight: "bold", fill: deep, tracking: 1pt)[#upper(formtxt)]] ]
        #v(4mm)
        #text(size: 16pt, weight: "bold", fill: white.transparentize(6%))[#upper(booktype)]
      ]])
      // straight, double-framed hero (ochre plate behind + white inner frame)
      #if hero != none [
        #place(top + center, dy: 119mm, box(width: 134mm, height: 80mm, radius: 2mm, fill: T.accent))
        #place(top + center, dy: 116mm, box(width: 134mm, height: 80mm, radius: 2mm, clip: true, stroke: 3.5pt + white)[
          #image("_media/" + hero.file, width: 100%, height: 80mm, fit: "cover")])
      ] else [
        #place(top + center, dy: 116mm, box(width: 134mm, height: 80mm, radius: 2mm, fill: T.primary, stroke: 3.5pt + white)[
          #place(center + horizon, circle(radius: 24mm, fill: white.transparentize(90%)))
          #place(center + horizon, dx: 36mm, dy: -20mm, circle(radius: 9mm, fill: T.accent.transparentize(40%)))])
      ]
      // authors
      #if byline.len() > 0 [
        #place(top + center, dy: 202mm, block(width: 160mm)[#align(center)[
          #text(size: 9pt, weight: "bold", fill: T.accent.darken(8%), tracking: 3pt)[#if byline.len() == 1 { "AUTHOR" } else { "AUTHORS" }]
          #v(2mm)
          #text(size: 9.5pt, weight: "bold", fill: deep)[#bylineText(byline, "  •  ")]]])
      ]
      // publisher + logo
      #place(bottom + center, dy: -12mm, align(center)[
        #if logo != none [ #image("_media/" + logo.file, height: 12mm) #v(2mm) ]
        #text(size: 10.5pt, weight: "bold", fill: T.primary)[#pubname]
      ])
    ]
  } else if series and T.at("coverStyle", default: "") == "grade2" {
    // ---------- GRADE 2 cover — "HERO WAVE": photo-FORWARD, a full-bleed hero photo
    // an image BELOW it. A wave sweeps down from the colour title panel into a full-
    // bleed photo band, with authors + publisher on the colour footer. A clear break
    // from Grade 3's title-band + framed-photo-card look (no scallop/zigzag). ---------
    let gl = grade
    let formtxt = if gl != none { let m = gl.match(regex("(?i)(form|grade)\\s+\\d+")); if m != none { m.text } else { "" } } else { "" }
    let name = subjectName(lines, gl, booktype)
    // The cover stays in FULL COLOUR even when the interior is greyscale (blackWhite/mono),
    // so use the cover-only colour fields (they equal the theme colours for normal books).
    let primary = T.at("covPrimary", default: T.primary)
    let accent = T.at("covAccent", default: T.accent)
    let deep = primary.darken(12%)
    let wavey(i, n) = 88mm - 8mm * calc.sin((i / n) * 4 * calc.pi * 1rad)
    page(margin: 0pt, header: none, footer: none, fill: primary, width: 176mm, height: 250mm)[
      #set text(font: T.displayFont)
      // full-bleed photo BAND below the title (soft tinted field when absent)
      #if hero != none [
        #place(top + left, dy: 72mm, box(width: 176mm, height: 132mm, clip: true)[
          #image("_media/" + hero.file, width: 100%, height: 132mm, fit: "cover")])
      ] else [
        #place(top + left, dy: 72mm, rect(width: 176mm, height: 132mm, fill: primary.lighten(14%)))
        #place(top + center, dy: 128mm, circle(radius: 26mm, fill: white.transparentize(86%)))
      ]
      // colour title panel with a WAVE bottom edge, sweeping down over the photo top
      #{
        let n = 60
        let pts = ()
        for i in range(0, n + 1) { pts.push((176mm * (i / n), wavey(i, n))) }
        pts.push((176mm, 0mm)); pts.push((0mm, 0mm))
        place(top + left, polygon(fill: primary, ..pts))
      }
      // a slim accent crest riding the wave (on the photo side)
      #{
        let n = 60
        for i in range(0, n) {
          place(top + left, line(start: (176mm * (i / n), wavey(i, n) + 1.6mm), end: (176mm * ((i + 1) / n), wavey(i + 1, n) + 1.6mm), stroke: 2pt + accent))
        }
      }
      // masthead ABOVE the photo (title size steps down as the subject gets longer)
      #place(top + center, dy: 14mm, block(width: 158mm)[#set par(spacing: 0pt, justify: false); #align(center)[
        #text(size: 12pt, weight: "bold", fill: white.transparentize(14%), tracking: 3pt)[#upper(subject)]
        #v(4mm)
        #text(size: if name.len() > 26 { 24pt } else if name.len() > 15 { 30pt } else { 42pt }, weight: "bold", fill: white, hyphenate: false)[#name]
        #v(3mm)
        #box(fill: accent, width: 44mm, height: 3pt, radius: 1.5pt)
        #if formtxt != "" [ #v(5mm)
          #box(fill: accent, inset: (x: 15pt, y: 6pt), radius: 40pt)[
            #text(size: 21pt, weight: "bold", fill: deep, tracking: 1pt)[#upper(formtxt)]] ]
        #v(4mm)
        #text(size: 14pt, weight: "bold", fill: white.transparentize(8%))[#upper(booktype)]
      ]])
      // authors + publisher are BOTTOM-anchored so they never collide with a tall masthead
      #if byline.len() > 0 [
        #place(bottom + center, dy: -33mm, block(width: 162mm)[#align(center)[
          #text(size: 8.5pt, weight: "bold", fill: white.transparentize(45%), tracking: 3pt)[#if byline.len() == 1 { "AUTHOR" } else { "AUTHORS" }]
          #v(1.5mm)
          #text(size: 10pt, weight: "bold", fill: white.transparentize(24%))[#bylineText(byline, "   •   ")]]])
      ]
      #place(bottom + center, dy: -9mm, align(center)[
        #if logo != none [ #image("_media/" + logo.file, height: 11mm) #v(1.5mm) ]
        #text(size: 10pt, weight: "bold", fill: white)[#pubname]
      ])
    ]
  } else if series and T.at("coverStyle", default: "") == "grade2card" {
    // ---------- GRADE 2 cover — "FRAMED CARD": a solid colour field with a single
    // floating rounded CREAM card holding the photo AND the masthead, like a storybook
    // plate, with confetti on the field. Contained and warm — distinct from both Grade
    // 3 and the Hero Wave. ----------
    let gl = grade
    let formtxt = if gl != none { let m = gl.match(regex("(?i)(form|grade)\\s+\\d+")); if m != none { m.text } else { "" } } else { "" }
    let name = subjectName(lines, gl, booktype)
    let paper = rgb("#fffaf1")
    let deep = T.primary.darken(12%)
    page(margin: 0pt, header: none, footer: none, fill: T.primary, width: 176mm, height: 250mm)[
      #set text(font: T.displayFont)
      // confetti on the colour field
      #place(top + left, dx: 12mm, dy: 15mm, circle(radius: 5mm, fill: T.accent.transparentize(18%)))
      #place(top + right, dx: -14mm, dy: 22mm, circle(radius: 3.5mm, fill: white.transparentize(55%)))
      #place(bottom + left, dx: 13mm, dy: -20mm, circle(radius: 6mm, fill: T.accent.transparentize(30%)))
      #place(bottom + right, dx: -16mm, dy: -26mm, circle(radius: 4mm, fill: white.transparentize(50%)))
      // eyebrow above the card
      #place(top + center, dy: 15mm, text(size: 12pt, weight: "bold", fill: white.transparentize(8%), tracking: 3pt)[#upper(subject)])
      // the floating cream card: photo on top, title below
      #place(top + center, dy: 29mm, box(width: 150mm, height: 178mm, radius: 12mm, fill: paper, clip: true)[
        #box(width: 150mm, height: 106mm, clip: true)[
          #if hero != none { image("_media/" + hero.file, width: 100%, height: 106mm, fit: "cover") } else { rect(width: 100%, height: 106mm, fill: T.primary.lighten(10%)) }]
        #block(width: 150mm, inset: (x: 10mm, top: 8mm))[#set par(spacing: 0pt, justify: false); #align(center)[
          #text(size: if name.len() > 15 { 25pt } else { 35pt }, weight: "bold", fill: T.primary, hyphenate: false)[#name]
          #v(3mm)
          #box(fill: T.accent, width: 40mm, height: 3pt, radius: 1.5pt)
          #if formtxt != "" [ #v(4mm)
            #box(fill: T.accent, inset: (x: 13pt, y: 5pt), radius: 40pt)[
              #text(size: 19pt, weight: "bold", fill: deep, tracking: 1pt)[#upper(formtxt)]] ]
          #v(3mm)
          #text(size: 13pt, weight: "bold", fill: T.primary)[#upper(booktype)]
        ]]
      ])
      #if byline.len() > 0 [
        #place(top + center, dy: 211mm, block(width: 160mm)[#align(center)[
          #text(size: 8pt, weight: "bold", fill: white.transparentize(35%), tracking: 3pt)[#if byline.len() == 1 { "AUTHOR" } else { "AUTHORS" }]
          #v(1mm)
          #text(size: 9.5pt, weight: "bold", fill: white)[#bylineText(byline, "   •   ")]]])
      ]
      #place(bottom + center, dy: -8mm, align(center)[
        #if logo != none [ #image("_media/" + logo.file, height: 10mm) #v(1mm) ]
        #text(size: 9.5pt, weight: "bold", fill: white)[#pubname]
      ])
    ]
  } else if series and T.at("coverStyle", default: "") == "grade3" {
    // ---------- GRADE 3 cover: a bright, playful primary-school look, clearly
    // distinct from the Form 1/2 and default covers — a colour header band with a
    // SCALLOPED bottom edge, scattered accent dots, and a chunky rounded photo
    // card. Same word order as every cover: eyebrow -> subject -> GRADE tag ->
    // book type -> photo -> authors -> publisher. ----------
    let gl = grade
    let formtxt = if gl != none { let m = gl.match(regex("(?i)(form|grade)\\s+\\d+")); if m != none { m.text } else { "" } } else { "" }
    let name = subjectName(lines, gl, booktype)
    let paper = rgb("#eafafa")
    let deep = T.primary.darken(10%)
    page(margin: 0pt, header: none, footer: none, fill: paper, width: 176mm, height: 250mm)[
      #set text(font: T.displayFont)
      // scattered playful dots on the lower field
      #place(top + left, dx: 13mm, dy: 118mm, circle(radius: 5mm, fill: T.accent.transparentize(28%)))
      #place(top + right, dx: -11mm, dy: 130mm, circle(radius: 7mm, fill: T.primary.transparentize(58%)))
      #place(top + right, dx: -19mm, dy: 214mm, circle(radius: 4mm, fill: T.accent.transparentize(32%)))
      #place(top + left, dx: 19mm, dy: 206mm, circle(radius: 3.2mm, fill: T.primary.transparentize(52%)))
      // colour header band with a SCALLOPED bottom edge (page-colour half-circles)
      #place(top + left, rect(width: 176mm, height: 92mm, fill: T.primary))
      #for i in range(0, 12) {
        place(top + left, dx: (float(i) * 16mm), dy: 84mm, circle(radius: 8mm, fill: paper))
      }
      // masthead within the band
      #place(top + center, dy: 13mm, block(width: 152mm)[#set par(spacing: 0pt, justify: false); #align(center)[
        #text(size: 12.5pt, weight: "bold", fill: white.transparentize(10%), tracking: 3pt)[#upper(subject)]
        #v(5mm)
        #text(size: if name.len() > 13 { 34pt } else { 46pt }, weight: "bold", fill: white, hyphenate: false)[#name]
        #v(3mm)
        #box(fill: T.accent, width: 40mm, height: 3pt, radius: 1.5pt)
        #if formtxt != "" [ #v(5mm)
          #box(fill: T.accent, inset: (x: 14pt, y: 6pt), radius: 20pt)[
            #text(size: 22pt, weight: "bold", fill: deep, tracking: 1pt)[#upper(formtxt)]] ]
        #v(4mm)
        #text(size: 15pt, weight: "bold", fill: white.transparentize(6%))[#upper(booktype)]
      ]])
      // chunky rounded photo card (accent drop-plate behind, thick white frame)
      #if hero != none [
        #place(top + center, dy: 116mm, box(width: 138mm, height: 82mm, radius: 8mm, fill: T.accent))
        #place(top + center, dy: 112mm, box(width: 138mm, height: 82mm, radius: 8mm, clip: true, stroke: 4pt + white)[
          #image("_media/" + hero.file, width: 100%, height: 82mm, fit: "cover")])
      ] else [
        #place(top + center, dy: 112mm, box(width: 138mm, height: 82mm, radius: 8mm, fill: T.primary, stroke: 4pt + white)[
          #place(center + horizon, circle(radius: 24mm, fill: white.transparentize(88%)))
          #place(center + horizon, dx: 38mm, dy: -20mm, circle(radius: 10mm, fill: T.accent.transparentize(35%)))])
      ]
      // authors ("AUTHOR" when there is only one)
      #if byline.len() > 0 [
        #place(top + center, dy: 203mm, block(width: 160mm)[#align(center)[
          #text(size: 9pt, weight: "bold", fill: T.primary, tracking: 3pt)[#if byline.len() == 1 { "AUTHOR" } else { "AUTHORS" }]
          #v(2mm)
          #text(size: 10pt, weight: "bold", fill: deep)[#bylineText(byline, "   •   ")]]])
      ]
      // publisher + logo
      #place(bottom + center, dy: -12mm, align(center)[
        #if logo != none [ #image("_media/" + logo.file, height: 12mm) #v(2mm) ]
        #text(size: 10.5pt, weight: "bold", fill: T.primary)[#pubname]
      ])
    ]
  } else if series {
    let gl = grade
    let formtxt = if gl != none { let m = gl.match(regex("(?i)(form|grade)\\s+\\d+")); if m != none { m.text } else { "" } } else { "" }
    let name = subjectName(lines, gl, booktype)
    let deepteal = T.primary.darken(30%)
    page(margin: 0pt, header: none, footer: none, fill: T.signature, width: 176mm, height: 250mm)[
      #set text(font: T.displayFont)
      // teal corner wedges (one cohesive teal)
      #place(top + left, polygon(fill: T.primary, (176mm, 250mm), (176mm, 197mm), (117mm, 250mm)))
      #place(top + left, polygon(fill: T.primary, (0mm, 250mm), (0mm, 215mm), (41mm, 250mm)))
      // --- masthead, centred (eyebrow enlarged), with the form tag + book type.
      // par spacing is zeroed so the explicit #v values fully control the layout
      // (otherwise inter-paragraph spacing stacks and pushes the book type down).
      #place(top + center, dy: 19mm, block(width: 158mm)[#set par(spacing: 0pt, justify: false); #align(center)[
        #text(size: 14pt, weight: "bold", fill: deepteal, tracking: 3pt)[#upper(subject)]
        #v(6mm)
        // shrink a long subject so it doesn't spread/hyphenate across the cover
        #text(size: if name.len() > 13 { 40pt } else { 54pt }, weight: "bold", fill: deepteal, hyphenate: false)[#name]
        #v(4mm)
        #box(fill: T.primary, width: 46mm, height: 3pt, radius: 1.5pt)
        #if formtxt != "" [ #v(7mm)
          #box(fill: T.primary, inset: (x: 13pt, y: 6pt), radius: 4pt)[
            #text(size: 28pt, weight: "bold", fill: white, tracking: 1pt)[#upper(formtxt)]] ]
        #v(5mm)
        #text(size: 18pt, weight: "bold", fill: deepteal)[#upper(booktype)]
      ]])
      // --- tilted photo panel (a teal plate behind for depth) ---
      // a long author list needs a taller names tag: lift the photo and the tag into the
      // free space under the book type so the tag clears the logo
      #let lift = if byline.len() > 5 { 8mm } else { 0mm }
      #if hero != none [
        #place(top + center, dy: 113mm - lift, rotate(5deg, reflow: false, box(width: 122mm, height: 78mm, radius: 3pt, fill: T.primary)))
        #place(top + center, dy: 113mm - lift, rotate(-4deg, reflow: false, box(width: 122mm, height: 78mm, clip: true, radius: 3pt, stroke: 5pt + white)[
          #image("_media/" + hero.file, width: 100%, height: 78mm, fit: "cover")]))
        #if T.motif == "food" [
          #berrycluster(18mm, 96mm, T.accent, T.primary2, T.cyan)
          #berrycluster(148mm, 96mm, T.primary2, T.accent, T.cyan)
        ]
      ] else [
        // no cover photo: a tasteful decorative plate (not an empty white box)
        #place(top + center, dy: 113mm, rotate(-4deg, reflow: false, box(width: 122mm, height: 78mm, radius: 4pt, fill: T.primary, stroke: 5pt + white)[
          #place(center + horizon, circle(radius: 24mm, fill: white.transparentize(90%)))
          #place(center + horizon, dx: 34mm, dy: -20mm, circle(radius: 10mm, fill: T.accent.transparentize(45%)))
          #place(center + horizon, dx: -32mm, dy: 22mm, circle(radius: 7mm, fill: white.transparentize(85%)))]))
      ]
      // --- authors: an "AUTHORS" label tab sitting on the names tag (tilted) ---
      #if byline.len() > 0 [
        #place(top + center, dy: 196mm - lift, align(center)[
          #text(size: 9pt, weight: "bold", fill: deepteal, tracking: 3pt)[#if byline.len() == 1 { "AUTHOR" } else { "AUTHORS" }]])
        // a long author list (Civic Education Form 4 LB: thirteen names) wrapped to four
        // lines at 12pt and ran into the logo below; step the size down and hold the
        // tag to a fixed width so it wraps into tidy centred lines above the logo
        #let many = byline.len() > 5
        #place(top + center, dy: 201mm - lift, rotate(-2deg, reflow: false, box(fill: T.primary, inset: (x: 15pt, y: 8pt), radius: 4pt,
            width: if many { 156mm } else { auto })[
          #set par(leading: 0.5em, justify: false)
          #align(center, text(fill: white, weight: "bold", size: if byline.len() > 8 { 9pt } else if many { 11pt } else { 12pt }, tracking: 0.3pt)[#if many and not bylineRows {
            bylineBalanced(byline, "  •  ")
          } else { bylineText(byline, "   •   ") }])]))
      ]
      // --- publisher + logo, bottom centre ---
      #place(bottom + center, dy: -13mm, align(center)[
        #if logo != none [ #image("_media/" + logo.file, height: 12mm) #v(2mm) ]
        #text(size: 10.5pt, weight: "bold", fill: deepteal)[#pubname]
      ])
    ]
  } else if literary {
    page(margin: 0pt, header: none, footer: none, fill: rgb("#f5efe6"))[
      #set text(font: T.font)
      // burgundy masthead with tagline + title
      #place(top + left, block(width: 100%, height: 58mm, fill: T.primary, inset: (x: 18mm))[
        #align(center + horizon)[
          #if T.tagline != "" [ #text(fill: T.accent, size: 10pt, tracking: 5pt)[#smallcaps[#T.tagline]] #v(3.5mm) ]
          #text(fill: white, size: 27pt, weight: "bold")[#subject]
        ]
      ])
      #place(top + left, dy: 58mm, rect(width: 100%, height: 1.6mm, fill: T.accent))
      // framed hero, capped by HEIGHT so its bottom is deterministic and it can
      // never cover the title or the line below it
      #place(top + center, dy: 70mm, box(stroke: 1.2pt + T.accent, inset: 5pt, fill: white)[
        #image("_media/" + hero.file, height: 98mm)])
      // grade + book type, below where the hero ends
      #place(top + center, dy: 182mm, align(center)[
        #box(stroke: (top: 0.6pt + T.accent, bottom: 0.6pt + T.accent), inset: (x: 10pt, y: 5pt))[
          #text(fill: T.primary, size: 15pt, weight: "bold", tracking: 1pt)[
            #if grade != none [#upper(grade)#h(5pt)·#h(5pt)]#upper(booktype)]]
      ])
      // authors + publisher anchored in a bottom burgundy band
      #place(bottom + left, block(width: 100%, fill: T.primary, inset: (x: 16mm, y: 8mm))[
        #set text(fill: white)
        #align(center)[
          #if byline.len() > 0 [
            #text(fill: T.accent, size: 10pt, tracking: 3pt)[#smallcaps[#if byline.len() == 1 { "AUTHOR" } else { "AUTHORS" }]]
            \ #v(1pt) #text(size: 12.5pt, weight: "bold")[#bylineText(byline, ", ")]
          ]
          #if logo != none [ #v(4mm) #image("_media/" + logo.file, height: 11mm) ]
          #v(3mm)
          #text(size: 9pt, fill: white.transparentize(15%))[#pubname]
        ]
      ])
    ]
  } else if panel {
    // ---------- PANEL cover: full-bleed hero across the top, title panel below ----------
    page(margin: 0pt, header: none, footer: none, fill: rgb("#f5f1e8"))[
      #set text(font: T.font)
      #place(top + left, box(width: 100%, height: 148mm, clip: true, fill: T.primary)[
        #image("_media/" + hero.file, width: 100%, height: 148mm, fit: "cover")])
      #place(top + left, dy: 148mm, rect(width: 100%, height: 2.4mm, fill: T.accent))
      #place(top + center, dy: 162mm, block(width: 84%)[
        #align(center)[
          #if T.tagline != "" [ #text(fill: T.accent, size: 10pt, tracking: 4pt)[#smallcaps[#T.tagline]] #v(3mm) ]
          #text(fill: T.primary, size: 30pt, weight: "bold")[#subject]
          #if grade != none [ #v(4mm)
            #box(fill: T.primary, inset: (x: 15pt, y: 6pt), radius: 20pt)[
              #text(fill: white, weight: "bold", size: 13pt, tracking: 1pt)[#upper(grade)#h(5pt)·#h(5pt)#upper(booktype)]] ]
        ]
      ])
      #place(bottom + center, dy: -15mm, align(center)[
        #if byline.len() > 0 [
          #block(width: 170mm)[#align(center)[
            #text(fill: T.accent, size: 10pt, tracking: 3pt)[#smallcaps[#if byline.len() == 1 { "AUTHOR" } else { "AUTHORS" }]] \ #v(1pt)
            #text(fill: T.primary, size: 12.5pt, weight: "bold")[#bylineText(byline, ", ")]]]
        ]
        #if logo != none [ #v(4mm) #image("_media/" + logo.file, height: 11mm) ]
        #v(2mm)
        #text(fill: T.primary2, size: 9pt)[#pubname]
      ])
    ]
  } else {
  let deep = T.primary.darken(34%)
  let glass = white.transparentize(88%)
  page(margin: 0pt, header: none, footer: none,
    fill: gradient.linear(deep, T.primary, T.primary2, angle: 150deg))[
    #set text(fill: white, font: T.font)

    #if T.motif == "circuit" [
      // TECHNOLOGY STUDIES ONLY: a faint perfboard-style dot grid across the
      // WHOLE cover, drawn FIRST — before the wash/circles/corner traces/
      // title — so every later element simply layers on top of it and needs
      // no manual avoidance. Without this, the wide plain-colour field
      // between the title and the photo card (the same empty band noted in
      // pcbcorner's comment below) read as generic "light blue" rather than
      // anything tech-specific. A subtle dot grid is the standard shorthand
      // for a circuit board / graph-paper look without going dark or busy —
      // this is a Grade 6 cover, so it stays barely-there (93% transparent).
      #let dotgrid(step, r, op) = {
        for gx in range(0, 16) {
          for gy in range(0, 22) {
            place(top + left, dx: gx * step, dy: gy * step, circle(radius: r, fill: white.transparentize(op)))
          }
        }
      }
      #dotgrid(14mm, 0.4mm, 93%)
    ]

    // ---------- background geometry ----------
    // A symmetric chevron wash (peaks at centre) echoes the centred title below it,
    // instead of the old one-sided ramp that was shaped for a left-aligned title.
    #place(top + left, dx: 0pt, dy: 0pt, polygon(fill: white.transparentize(93%),
      (0mm, 0mm), (210mm, 0mm), (210mm, 90mm), (105mm, 112mm), (0mm, 90mm)))
    #place(bottom + right, dx: 40mm, dy: 40mm, circle(radius: 70mm, fill: white.transparentize(95%)))
    #place(bottom + left, dx: -38mm, dy: 30mm, circle(radius: 48mm, fill: T.accent.transparentize(86%)))
    #if T.motif != "circuit" [
      // concentric "orbit" rings, mirrored on both top corners so they bracket the
      // centred tagline/title symmetrically instead of sitting only on one side.
      #place(top + right, dx: 26mm, dy: -30mm, circle(radius: 50mm, fill: none, stroke: 1pt + white.transparentize(72%)))
      #place(top + right, dx: 26mm, dy: -30mm, circle(radius: 37mm, fill: none, stroke: 1pt + white.transparentize(80%)))
      #place(top + right, dx: 26mm, dy: -30mm, circle(radius: 24mm, fill: none, stroke: 1.4pt + T.accent.transparentize(45%)))
      #place(top + left, dx: -26mm, dy: -30mm, circle(radius: 50mm, fill: none, stroke: 1pt + white.transparentize(72%)))
      #place(top + left, dx: -26mm, dy: -30mm, circle(radius: 37mm, fill: none, stroke: 1pt + white.transparentize(80%)))
      #place(top + left, dx: -26mm, dy: -30mm, circle(radius: 24mm, fill: none, stroke: 1.4pt + T.accent.transparentize(45%)))
    ] else [
      // TECHNOLOGY STUDIES ONLY: right-angle PCB-trace lines with via pads, in
      // all FOUR corners, in place of the generic "orbit" rings above (which
      // read as planets/astronomy, not computing — the whole point of this
      // theme's corner decoration). Every other theme keeps the plain rings.
      //
      // This branch's page has NO explicit width/height (unlike most of the
      // other cover branches, which pin 176mm×250mm) — it inherits T.paper,
      // which for `tech` defaults to plain A4 (210mm×297mm; confirmed via
      // `pdfinfo` on an actual typeset PDF), not the 176×250 assumed by an
      // earlier version of this code, which made the "mirrored" corners
      // literally asymmetric and put the bottom pair on top of the footer
      // text. `pcbcorner` mirrors ONE base shape (defined in insets from the
      // top-left) across the true page box. The corner elbow itself stays
      // within 12mm of its corner (clear of the tagline, which starts
      // y: 24mm); a second, dotted trace then runs on down the SIDE margin
      // (x: 13mm / 197mm) to flank the hero photo card, which this cover
      // centres at roughly x: 30mm–180mm, y: 111mm–196mm — the trace stops
      // ~15mm short of the card on every side, so it reads as "leading
      // toward" the photo without ever touching it or the footer block
      // (bottom edge y: 297mm − 16mm = 281mm).
      //
      // Rounded caps/joins + a dotted (not solid) run + higher transparency
      // throughout is deliberate: solid sharp-cornered traces read as an
      // adult PCB schematic, and this cover is for a Grade 6 kids' book —
      // softened into a faint, friendly "dot-trail" instead.
      #let cw = 210mm
      #let ch = 297mm
      #let softline = stroke(paint: white.transparentize(72%), thickness: 1pt, cap: "round", join: "round")
      #let dotline = stroke(paint: white.transparentize(78%), thickness: 1.1pt, cap: "round", dash: "dotted")
      #let pcbcorner(flipx, flipy) = {
        let mx(v) = if flipx { cw - v } else { v }
        let my(v) = if flipy { ch - v } else { v }
        let pt(x, y) = (mx(x), my(y))
        place(top + left, line(start: pt(24mm, 3mm), end: pt(24mm, 9mm), stroke: softline))
        place(top + left, line(start: pt(24mm, 9mm), end: pt(13mm, 9mm), stroke: softline))
        place(top + left, line(start: pt(13mm, 9mm), end: pt(13mm, 12mm), stroke: softline))
        // extension toward the hero photo's side, drawn as a soft dotted trail
        place(top + left, line(start: pt(13mm, 12mm), end: pt(13mm, 95mm), stroke: dotline))
        place(top + left, dx: mx(24mm), dy: my(3mm), circle(radius: 1.4mm, fill: none, stroke: 1pt + T.accent.transparentize(45%)))
        place(top + left, dx: mx(24mm), dy: my(9mm), circle(radius: 1.3mm, fill: white.transparentize(55%)))
        place(top + left, dx: mx(13mm), dy: my(9mm), circle(radius: 1.3mm, fill: white.transparentize(55%)))
        place(top + left, dx: mx(13mm), dy: my(12mm), circle(radius: 1.4mm, fill: T.accent.transparentize(40%)))
        place(top + left, dx: mx(13mm), dy: my(95mm), circle(radius: 1.8mm, fill: T.accent.transparentize(55%)))
        place(top + left, line(start: pt(5mm, 6mm), end: pt(16mm, 6mm), stroke: (paint: white.transparentize(80%), thickness: 0.8pt, cap: "round")))
        place(top + left, dx: mx(5mm), dy: my(6mm), circle(radius: 0.9mm, fill: white.transparentize(60%)))
      }
      #pcbcorner(false, false)
      #pcbcorner(true, false)
      #pcbcorner(false, true)
      #pcbcorner(true, true)
    ]
    // circuit nodes + dots, mirrored left/right so they balance around the centreline
    #cnode(20mm, 18mm, T.accent)
    #cnode(190mm, 18mm, T.accent)
    #cnode(60mm, 60mm, white.transparentize(35%), r: 1.9mm)
    #cnode(150mm, 60mm, white.transparentize(35%), r: 1.9mm)
    #cdot(40mm, 30mm, white.transparentize(40%))
    #cdot(170mm, 30mm, white.transparentize(40%))
    #cdot(28mm, 52mm, white.transparentize(55%))
    #cdot(182mm, 52mm, white.transparentize(55%))
    #if T.motif == "circuit" [
      // TECHNOLOGY STUDIES ONLY: connect the nodes/dots above into an actual
      // wandering circuit path (they otherwise float unconnected) and carry
      // it on down into the open band toward the photo card, mirroring the
      // side trails pcbcorner already runs from the corners — together they
      // fill what used to be a plain empty stretch of blue with a proper
      // "this is a circuit board" read, at the same faint opacity as the rest
      // of the motif so it stays in the background, not competing with text.
      #let ctrace = stroke(paint: white.transparentize(82%), thickness: 0.8pt, cap: "round", join: "round")
      #place(top + left, line(start: (20mm, 18mm), end: (40mm, 30mm), stroke: ctrace))
      #place(top + left, line(start: (40mm, 30mm), end: (28mm, 52mm), stroke: ctrace))
      #place(top + left, line(start: (28mm, 52mm), end: (60mm, 60mm), stroke: ctrace))
      #place(top + left, line(start: (60mm, 60mm), end: (60mm, 98mm), stroke: ctrace))
      #place(top + left, dx: 60mm, dy: 98mm, circle(radius: 1.4mm, fill: T.accent.transparentize(60%)))
      #place(top + left, line(start: (190mm, 18mm), end: (170mm, 30mm), stroke: ctrace))
      #place(top + left, line(start: (170mm, 30mm), end: (182mm, 52mm), stroke: ctrace))
      #place(top + left, line(start: (182mm, 52mm), end: (150mm, 60mm), stroke: ctrace))
      #place(top + left, line(start: (150mm, 60mm), end: (150mm, 98mm), stroke: ctrace))
      #place(top + left, dx: 150mm, dy: 98mm, circle(radius: 1.4mm, fill: T.accent.transparentize(60%)))
    ]

    // ---------- title block (centred, matching the rest of the cover) ----------
    #place(top + center, dy: 24mm, block(width: 160mm)[#align(center)[
      #if T.tagline != "" [ #text(size: 11pt, weight: "bold", tracking: 6pt, fill: T.accent)[#T.tagline] #v(5mm) ]
      #text(size: 40pt, weight: "bold")[#upper(subject)]
      #v(3mm)
      #box(fill: T.accent, width: 56mm, height: 3.5pt, radius: 2pt)
    ]])

    // ---------- hero image in a framed card ----------
    #place(center + horizon, dy: 6mm, block[
      #box(radius: 12pt, clip: true, stroke: 6pt + white, fill: white)[
        #image("_media/" + hero.file, width: 150mm)]
      // small accent tab on the card (theme-specific subject tag)
      #if T.tab != "" [
        #place(top + left, dx: -5mm, dy: -6mm, box(fill: T.accent, inset: (x: 11pt, y: 5pt), radius: 5pt)[
          #text(size: 10pt, weight: "bold", fill: white)[#T.tab]])
      ]
    ])

    // ---------- grade badge ----------
    #if grade != none [
      #place(center + horizon, dx: 58mm, dy: 52mm, {
        circle(radius: 16mm, fill: T.accent, stroke: 3pt + white)
        place(center + horizon, align(center)[
          #text(size: 9pt, weight: "bold", fill: white, tracking: 2pt)[#upper(grade.split(" ").at(0))]
          #v(-3pt)
          #text(size: 26pt, weight: "bold", fill: white)[#grade.split(" ").at(1, default: "")]
        ])
      })
    ]

    // ---------- footer: book type, author, logo, publisher ----------
    #place(bottom + center, dy: -16mm, align(center)[
      #box(fill: white, inset: (x: 20pt, y: 7pt), radius: 22pt)[
        #text(size: 13pt, weight: "bold", fill: T.primary, tracking: 1pt)[#upper(booktype)]]
      #v(6mm)
      #if byline.len() > 0 [
        #block(width: 170mm)[#align(center)[
          #text(size: 10pt, tracking: 4pt, fill: T.accent, weight: "bold")[#if byline.len() == 1 { "AUTHOR" } else { "AUTHORS" }]
          \ #v(1pt) #text(size: 14pt, weight: "bold")[#bylineText(byline, ", ")]]]
      ]
      #if logo != none [ #v(4mm) #image("_media/" + logo.file, height: 12mm) ]
      #v(3mm)
      #text(size: 9pt, fill: white.transparentize(20%))[#pubname]
    ])
  ]
  }
}

// ---- back cover (series): the last page, echoing the front cover's geometry.
// The ISBN/barcode are added by the press later, so we only RESERVE a clean
// box for them and otherwise carry the book identity + publisher branding. ----
// a field dark enough that lettering darkened from it would vanish into it (the Geography
// Form 1 LB back cover printed "Published by" dark green on its dark green field)
#let darkfield(c) = { let k = rgb(c).components(); (k.at(0) * 0.299 + k.at(1) * 0.587 + k.at(2) * 0.114) < 45% }
#let backcover(lines, logo, isbn) = {
  // keep the cover palette even in a black-and-white interior (see cover()).
  let T = (..T, primary: T.covPrimary, primary2: T.covPrimary2, accent: T.covAccent, signature: T.covSignature, cyan: T.covCyan, ink: T.covInk, rulec: T.covRulec)
  // ---------- SYLLABUS back cover: solid subject field + a RESERVED white ISBN/barcode
  // box + the "Printed by / Zambia Educational Publishing House" imprint. A4 landscape. --
  if syllabus {
    let field = T.covSignature
    let ftext = T.at("covText", default: white)
    return {
      page(paper: "a4", flipped: true, margin: 0pt, header: none, footer: none, fill: field)[
        #place(top + center, dy: 40mm, box(width: 120mm, height: 34mm, fill: white, stroke: 0.75pt + rgb("#cccccc"))[
          #set align(center + horizon)
          #{
            if isbn != none { text(font: T.bodyFont, size: 13pt, fill: black)[ISBN #isbn] }
            else { text(font: T.bodyFont, size: 10pt, fill: rgb("#999999"))[ISBN / barcode] }
          }
        ])
        #place(bottom + center, dy: -30mm, box(width: 160mm)[
          #set align(center)
          #text(font: T.bodyFont, size: 13pt, weight: "bold", fill: ftext)[Printed by] #linebreak()
          #text(font: T.bodyFont, size: 13pt, weight: "bold", fill: ftext)[#pubname]
        ])
      ]
    }
  }
  // HOUSE RULE (publisher, 2026-10-19, amended 2026-10-22): the back cover carries the
  // ISBN, the ZEPH logo and "Published by / Zambia Educational Publishing House" — and
  // nothing else: no title, no subject, no level, no form/grade, no book type, no
  // corner wedges, no motif. It keeps the cover's own colour field so front, spine and
  // back still print as one sheet. `lines` stays in the signature so every existing call
  // site keeps working.
  let signature = T.at("covSignature", default: T.signature)
  // `backInk`: a backCover book on a DARK portrait field gets light lettering, as on its front.
  let onfield = if T.at("backInk", default: none) != none { T.backInk } else if science or darkfield(signature) { white } else { T.at("covPrimary", default: T.primary).darken(30%) }
  page(margin: 0pt, header: none, footer: none, fill: signature, width: 176mm, height: 250mm)[
    #set text(font: T.displayFont)
    // Publisher block: the logo over "Published by / Zambia Educational Publishing
    // House", centred a little below the middle of the page, clear above the ISBN.
    // A tender copy (`anon`) gets the bare colour field: no logo, publisher or ISBN box.
    #if not anon [
    #place(horizon + center, dy: 18mm, box(width: 140mm)[
      #set align(center)
      #if logo != none [#image("_media/" + logo.file, height: 20mm) #v(4mm)]
      #text(size: 9.5pt, fill: onfield)[Published by] #linebreak()
      #text(size: 12pt, weight: "bold", fill: onfield)[#pubname]
    ])
    // ISBN: if known, print it (no barcode); otherwise reserve a clean box for the
    // press to add the ISBN + barcode at print time. Centred, low on the page.
    #if isbn != none [
      #place(bottom + center, dy: -43mm, text(size: 11pt, weight: "bold", fill: onfield)[ISBN #isbn])
    ] else [
      #place(bottom + center, dy: -45mm, box(width: 52mm, height: 26mm, fill: white, stroke: 0.7pt + luma(60%), radius: 1pt)[
        #align(center + horizon)[#text(size: 8pt, fill: luma(55%))[ISBN & barcode]]])
    ]
    ]
  ]
}

// ---- spine (series/science B5 books over 112 interior pages) -------------------
// One page the width of the spine, in the cover's colour field. The book's name,
// form/grade and book type read TOP-TO-BOTTOM (the text runs down the spine, as on
// the syllabus spine), shrunk to fit the height; the ZEPH logo sits upright at the
// foot when the spine is wide enough to carry it. typeset-docx.js composes this page
// between the back and front covers into the printer's cover spread.
#let spine(lines, logo, width, style: "standard", author: none) = {
  let T = (..T, primary: T.covPrimary, primary2: T.covPrimary2, accent: T.covAccent, signature: T.covSignature, cyan: T.covCyan, ink: T.covInk, rulec: T.covRulec)
  let grade = lines.find(l => hasGradeWord(l))
  let booktype = lines.at(lines.len() - 1, default: "Learner’s Book")
  let name = subjectName(lines, grade, booktype)
  let formtxt = if grade != none { let m = grade.match(regex("(?i)(form|grade)\s+\d+")); if m != none { m.text } else { "" } } else { "" }
  let onfield = if T.at("backInk", default: none) != none { T.backInk } else if science or darkfield(T.signature) { white } else { T.primary.darken(30%) }
  let accentc = if science or T.at("backInk", default: none) != none or darkfield(T.signature) { T.accent } else { T.primary }
  let w = width * 1mm
  // `spineStyle: "badge"` (opt-in, per book): the spine the Food and Nutrition Form 2
  // Teacher's Guide had on its proofread copy — the subject large, the form/grade white
  // on a rounded badge in the cover colour, the book type, the author in plain type, the
  // logo near the foot and a band of the cover colour across the bottom that runs on
  // into the front cover's corner wedge.
  if style == "badge" {
    let s1 = calc.min(width * 1.0, 14) * 1pt
    let s2 = s1 * 0.65
    let s3 = s1 * 0.58
    let badge = box(fill: T.primary, radius: 2pt, inset: (x: 0.55em, y: 0.35em),
      text(size: s2, weight: "bold", fill: white)[#upper(formtxt)])
    let row = box[
      #set text(font: T.displayFont)
      #text(size: s1, weight: "bold", fill: onfield)[#upper(name)]
      #if formtxt != "" [#h(2.2em) #badge]
      #h(2.2em) #text(size: s2, weight: "bold", fill: onfield)[#upper(booktype)]
      #if author != none and author != "" [#h(2.6em) #text(size: s3, fill: onfield)[#author]]
    ]
    let bandTop = 216mm
    let logoH = if logo != none and width >= 6 { calc.min(width - 3, 9) * 1mm } else { 0mm }
    return page(margin: 0pt, header: none, footer: none, fill: T.signature, width: w, height: 250mm)[
      #context {
        let avail = 200mm - 38mm
        let m = measure(row)
        let f = if m.width > avail { avail / m.width } else { 1.0 }
        place(top + center, dy: 38mm, rotate(90deg, reflow: true, scale(x: f * 100%, y: f * 100%, reflow: true, row)))
      }
      #if logoH > 0mm [
        #place(top + center, dy: bandTop - logoH - 8mm, image("_media/" + logo.file, height: logoH))
      ]
      #place(top + left, dy: bandTop, rect(width: w, height: 250mm - bandTop, fill: T.primary, stroke: none))
    ]
  }
  let logoH = if logo != none and width >= 6 { calc.min(width - 1.5, 12) * 1mm } else { 0mm }
  // type size from the spine's WIDTH (in mm): capitals about half the spine across, so
  // a 7.6 mm spine sets near 11 pt; capped for very thick books
  let fsz = calc.min(width * 0.5, 5.5) * 1mm
  page(margin: 0pt, header: none, footer: none, fill: T.signature, width: w, height: 250mm)[
    #set text(font: T.displayFont)
    // the line of text, laid out horizontally and then turned to run down the spine
    #let avail = 250mm - 30mm - logoH
    #let line = box(text(size: fsz, weight: "bold", fill: onfield)[#upper(name)#if formtxt != "" [#h(1.2em)#text(fill: accentc)[#upper(formtxt)]]#h(1.2em)#upper(booktype)])
    #context {
      let m = measure(line)
      let f = if m.width > avail { avail / m.width } else { 1.0 }
      let set_ = scale(x: f * 100%, y: f * 100%, reflow: true, line)
      place(top + center, dy: 14mm, rotate(90deg, reflow: true, set_))
    }
    #if logoH > 0mm [
      #place(bottom + center, dy: -6mm, image("_media/" + logo.file, height: logoH))
    ]
  ]
}

// ---- table of contents (real outline; correct page numbers + leaders) ----
#let tableofcontents() = {
  pagebreak(weak: true)
  // The contents page must name ITSELF in the running header. Every other page in the
  // book is headed by the section it belongs to, but the contents set no topic at all,
  // so it inherited whatever front-matter section happened to be typed last before it
  // — "Acknowledgements" in every book whose contents sits after the acknowledgements,
  // which is all of them. Two pages of the book therefore claimed to be part of a
  // section that had already ended, the same defect settopic() was introduced to cure
  // for the unit openers.
  settopic(T.toctitle)
  block(breakable: false)[
    #text(fill: T.primary, size: 20pt, weight: "bold")[#T.toctitle]
    #v(3pt)
    #box(fill: iaccent, width: 60pt, height: 3pt, radius: 1.5pt)]
  v(8pt)
  set par(leading: 0.9em)
  // Never hyphenate a contents entry — the same rule sectionhead() states for a
  // section heading, and for the same reason. A long entry broken mid-word leaves
  // the fragment and the whole dot leader stranded on a second line ("… WRITTEN
  // LITERA-" / "TURE …………… 106"), so that one entry reads completely unlike the
  // single-line entries above and below it. Without hyphenation the entry wraps at
  // a word boundary instead, and the leader stays with its page number.
  set text(hyphenate: false)
  // An entry too long for one line wraps at a word boundary (above), and its second
  // line must hang under the entry's TEXT rather than fall back to the entry's own left
  // edge. Without this, "SUB-TOPIC 2.2.2 PLANNING AND PREPARATION FOR FIELD / WORK"
  // put WORK hard against the margin, where it reads as a new entry of its own rather
  // than as the tail of the one above — the same hanging-indent rule a wrapped numbered
  // item already follows in the body.
  // …and that hanging indent has to be applied to a paragraph WE build, not set from
  // out here. An outer `set par(hanging-indent: …)` does not reach an outline entry at
  // all: Typst's own `outline.entry` show rule assembles the entry's paragraph in its
  // own scope, so our setting never touches it — raising the value to 6em changes
  // nothing, which is how this was finally pinned down after the rule had sat here
  // looking correct while "TOPIC 11: HEALTH AND FITNESS / MANAGEMENT" still dropped
  // MANAGEMENT hard against the left margin in the Grade 1 CTS Learner's Book.
  // Setting it inside the show rule, before rendering `it`, fails for the same reason.
  // So render the entry's own inner content from HERE instead, which puts its
  // paragraph in this scope where the hanging indent does apply. 1.2em matches the
  // outline's own indent step, so a continuation line sits exactly one level in from
  // where its entry began.
  // Entries are set off from one another by egap. A wrapped entry's own lines must sit
  // CLOSER than that, so the two halves of one entry read as one entry — they were doing
  // the opposite: an entry's second line fell a good deal further from its first than two
  // separate entries do, so "TOPIC 11: HEALTH AND FITNESS / MANAGEMENT" read as two
  // contents lines with a blank between them. Typst measures a wrapped line from the
  // previous line's descender, so the entry's own leading is what governs that gap (block
  // and paragraph spacing do not touch it); setting it to egap makes a continuation line
  // sit exactly as far below its first line as the next entry does, and a level-1 entry,
  // which is set off by the larger tocGap, then reads as one unit against its neighbours.
  let egap = 5pt
  let tocline(it) = {
    set par(hanging-indent: 1.2em, leading: egap)
    // it.inner() is the entry's OWN body + leader + page number, so the line breaks
    // exactly where Typst would have broken it — the title wraps at a word boundary
    // and the leader stays with the tail. Rebuilding those three parts by hand instead
    // moved the break: the full title then fitted line one and only the leader and the
    // page number dropped to line two, stranding a bare "77" under TOPIC 11. What we
    // must NOT reuse is it.indented(), which lays the entry out in a block of its own
    // and so takes the paragraph back out of this scope, losing the hanging indent
    // again. That block is also what applied outline()'s own `indent`, so the per-level
    // step is applied here instead, at the same 1.2em.
    let line = upper(it.inner())
    // tocSubSize sets the sub-level entries a step smaller where a long sub-topic title
    // would otherwise leave only ". . ." for its leader, or wrap.
    if it.level > 1 { pad(left: 1.2em * (it.level - 1), text(size: T.at("tocSubSize", default: 1em), line)) } else { line }
  }
  let tgap = T.at("tocGap", default: 10pt)
  show outline.entry: it => { v(egap, weak: true); tocline(it) }
  let tdepth = T.at("tocDepth", default: 2)
  if serieslike {
    show outline.entry.where(level: 1): it => { v(tgap, weak: true); text(fill: iaccent, weight: "bold")[#tocline(it)] }
    outline(title: none, depth: tdepth)
  } else {
    show outline.entry.where(level: 1): it => { v(tgap, weak: true); strong(tocline(it)) }
    outline(title: none, depth: tdepth)
  }
}

// ---- inline runs ---------------------------------------------------------
// A LEFT-ALIGNED display equation that SHRINKS to fit the text column when it would
// otherwise run past the page margins (long worked lines, big definite-integral
// expansions). The authors lay every stand-alone equation flush to the left text
// margin (not centred) so a reader can scan the working straight down the page, so
// we align left here too. `layout` gives the available width; if the formula is wider
// we scale it down uniformly (keeping aspect ratio) so nothing bleeds into the
// margin. Formulas that already fit are left at full size. A little left inset keeps
// the equation from jamming against the very edge while still reading as left-aligned.
#let dispmath(t) = layout(size => {
  let body = [$ #eval(t, mode: "math") $]
  let m = measure(body)
  if m.width > size.width and m.width > 0pt {
    let f = size.width / m.width
    align(left)[#scale(x: f * 100%, y: f * 100%, reflow: true, origin: left + horizon)[#body]]
  } else {
    align(left)[#body]
  }
})
// Vertical column arithmetic (H T O headers, the addends, a rule, then the answer),
// laid out RIGHT-ALIGNED at full size with tabular figures so the ones/tens/hundreds
// line up — clear for a young learner (replaces the tiny italic fraction-hack math).
// A multi-column word list (e.g. "bug | 6. hobby") the author laid out with spaces.
// Rendered as an aligned grid so the columns line up, which spaces cannot do (Typst
// collapses them). An optional row marker ("1.", "2."…) is a bold left column.
#let colgrid(rows: (), ncol: 2, hasMarker: false, header: none) = {
  let bodycols = if rows.len() > 0 { rows.at(0).cells.len() } else { ncol }
  let cols = if hasMarker { (auto,) + range(bodycols).map(_ => 1fr) } else { range(bodycols).map(_ => 1fr) }
  // A cell often begins with its own number ("6. hobby"). Colour that leading number
  // the SAME primary/bold as the row marker so every number in the grid matches —
  // the rest of the cell stays in body ink.
  let cell(c) = {
    let m = c.match(regex("^(\\(?\\d+[.)])\\s+(.*)$"))
    if m != none [#text(fill: T.primary, weight: "bold")[#m.captures.at(0)] #m.captures.at(1)] else [#c]
  }
  // An optional header row (e.g. "Hundreds Tens Ones" over a place-value chart): one
  // bold label per body column, sitting over the marker-column with a blank so each
  // label lines up with the answers below it.
  let headRow = if header != none {
    let mk = if hasMarker { ([],) } else { () }
    (mk + header.map(h => text(weight: "bold")[#h])).flatten()
  } else { () }
  block(above: 6pt, below: 6pt, width: 100%)[
    #grid(columns: cols, column-gutter: 10pt, row-gutter: 6pt, align: left + top,
      ..headRow,
      ..rows.map(r => {
        // A bullet takes `iaccent2` and a number `T.primary`, the same as every other
        // route draws them; and the weight follows the row's own text rather than being
        // forced bold, which is the rule `listitem`, `para` and the box list branch all
        // already keep. Forced bold here made a grid row's marker sit heavier than the
        // identical marker on the plain list items either side of it.
        let isbullet = r.marker == "•"
        let rowBold = r.cells.len() > 0 and r.at("style", default: (:)).at("b", default: false)
        let mk = if hasMarker { (text(fill: if isbullet { iaccent2 } else { T.primary },
          weight: if rowBold { "bold" } else { "regular" })[#r.marker],) } else { () }
        mk + r.cells.map(c => cell(c))
      }).flatten())
  ]
}
#let colsum(rows, answer, size: fs(15pt)) = block(above: 10pt, below: 10pt, breakable: false)[
  #set text(font: T.bodyFont, size: size, weight: "medium", features: ("tnum",))
  #box(inset: (left: 4pt))[
    // `answer` may be one line (a plain total) or several (expanded-notation addition
    // stacks the expanded sum over the collapsed total) — render each below the rule.
    #let ans = if type(answer) == array { answer } else { (answer,) }
    #table(columns: 1, align: right, stroke: none, inset: (x: 2pt, y: 2.5pt),
      ..rows.map(r => box[#r]),
      table.hline(stroke: 1pt + T.ink),
      ..ans.map(a => box[#a]))
  ]
]
// numbond: a primary-maths "number bond" — a whole number over two parts, joined by
// two strokes (e.g. 15 over 8 and 7). Authors draw these with spaces in Word, which
// collapse when typeset; this renders a clean centred diagram instead.
#let numbond(whole, a, b, size: fs(16pt)) = block(above: 10pt, below: 10pt, breakable: false)[
  #set text(font: T.bodyFont, size: size, weight: "medium", features: ("tnum",))
  #let node(x) = box(width: 28pt, height: 28pt, radius: 14pt, stroke: 1pt + T.ink,
    inset: 0pt, align(center + horizon)[#x])
  #align(center)[
    #stack(dir: ttb, spacing: 2pt,
      node(whole),
      // both branches as ONE symmetric V (path), so place() centres the apex under
      // the whole instead of offsetting each line's bounding box.
      box(width: 44pt, height: 16pt, path(stroke: 1pt + T.ink,
        (0pt, 16pt), (22pt, 0pt), (44pt, 16pt))),
      grid(columns: (auto, auto), column-gutter: 16pt, align: center, node(a), node(b)))
  ]
]
// A word carrying an INTERNAL capital is a product or brand name — WinRAR, PowerISO,
// PeaZip, JavaScript, iPhone — and print convention does not break those: "Win-RAR"
// and "Pow-erISO" read as two words or a typo, not as the product. (Both appeared in
// the ICT Form 2 Learner's Book's narrow "Tool" column.) Turn hyphenation off for just
// those words, so the whole name moves to the next line instead.
//
// `text(hyphenate: false)` rather than `box()`: it still allows a normal break at the
// spaces either side, so such a name can only overflow where the measure is narrower
// than the name itself. Body text is never that narrow; a table column can be, so
// cells use nohyphcell() below instead of this.
//
// Ordinary words are untouched (they carry no internal capital) and the split only
// runs on a string that actually contains one, so the common path is unchanged. An
// acronym ("ICT", "ZIP") has no lower-to-upper step and never matches.
#let camelRe = regex("[a-z][A-Z]")
#let nohyph(p) = if p.find(camelRe) == none { [#p] } else {
  p.split(" ").map(t => if t.find(camelRe) == none { [#t] } else {
    text(hyphenate: false)[#t]
  }).join(" ")
}

// The TABLE-CELL flavour. A table column is a far narrower measure than the body
// text, and simply refusing to hyphenate can leave a name wider than its column, so
// it overruns the neighbouring cell ("WinRARCompress and extract...") — which is
// worse than the hyphen it replaced. So in a cell the name also gets a zero-width
// space at each internal capital: a real break opportunity that prints NOTHING.
// dtable's camel floor below is what normally keeps such a name whole; this is the
// fallback for when even that is not enough, and it degrades to "Power" / "ISO"
// rather than to "Pow-" / "erISO" or to an overflow across the cell border.
#let camelBreak(t) = t.replace(regex("([a-z])([A-Z])"), m => m.captures.at(0) + "\u{200B}" + m.captures.at(1))
#let nohyphcell(p) = if p.find(camelRe) == none { [#p] } else {
  // A short name (ten letters or fewer: WhatsApp, OneDrive, PowerPoint) fits any column the
  // camel floor gives it, so it gets no break point at all. Given one, the line breaker
  // used it even with room to carry the whole word down: "Whats" / "App" with no hyphen
  // (ICT Form 3 TG, proofreading round 1).
  p.split(" ").map(t => if t.find(camelRe) == none { [#t] } else if t.len() <= 10 {
    text(hyphenate: false)[#t]
  } else {
    text(hyphenate: false)[#camelBreak(t)]
  }).join(" ")
}
#let seg(s) = {
  // A zero-content "fill to the edge" marker (see splitMarksToFr in typeset-docx.js):
  // inserted right before every mark-allocation bracket ("[1]", "[2 marks]") so the
  // bracket sits flush against the right edge of the text column instead of glued
  // right after the sentence — the fractional space consumes whatever room is left
  // on the current line, pushing the bracket to the end of it and wrapping whatever
  // comes after onto a fresh line, exam-paper style.
  // A word joiner either side ties the filler to the last word before it and to the
  // bracket after it: when the bracket does not fit on the question's last line, that
  // word now drops with it, instead of "[4 marks]" falling to a line of its own
  // (Commerce Form 1 TG, round 1: "Align it to the right on the last line").
  if s.at("fr", default: false) { return [#sym.wj#h(1fr)#sym.wj] }
  // Forces the text after a MID-sentence mark bracket onto a fresh line (see
  // splitMarksToFr) — a plain fr-space alone only visibly pushes to the edge when
  // it's already the last thing on the line; with more real text still to come on
  // the SAME line, Typst just collapses it to near-zero instead of breaking.
  if s.at("brk", default: false) { return linebreak() }
  // A math segment carries Typst math source (converted from Word's equations);
  // render it as a real formula. display = a LEFT-aligned block equation, with roomy
  // spacing above/below so consecutive equations have breathing space between them.
  if s.at("m", default: false) {
    if s.at("display", default: false) {
      block(width: 100%, above: 9pt, below: 9pt, breakable: false)[#dispmath(s.t)]
    } else {
      eval(s.t, mode: "math")
    }
  } else {
    let w = if s.b { "bold" } else { "regular" }
    let st = if s.it { "italic" } else { "normal" }
    // A fill-in blank is a long run of underscores the author typed for the learner to
    // write on. Underscores carry no break opportunity, so a long run shoots past the
    // text column and off the page margin (reviewers flagged this on many pages), while a
    // full stop or lone underscore left dangling at the end of the run could also land
    // alone on the next line. Both are fixed on the JS side (see zwspBlanks in
    // typeset-docx.js), which inserts U+200B *between* underscores only — never right
    // before the run's last character — so s.t already carries the right break points.
    let src = s.t
    // honour soft line breaks (encoded as "\n")
    let body = src.split("\n").map(p => nohyph(p)).join(linebreak())
    // a run marked monospace (ASCII-art diagrams the author laid out with literal spaces
    // in Word — a proportional font can't hold the columns the manuscript relied on)
    // renders through raw() so every space keeps its exact fixed-width position.
    if s.at("mono", default: false) {
      return if s.c == none { raw(src) } else { text(fill: rgb("#" + s.c))[#raw(src)] }
    }
    // a run rendered in the theme handwriting font (e.g. tracing exercises)
    let hand = s.at("hw", default: false)
    let styled = if hand {
      let sz = fs(20pt)
      if s.c == none { text(weight: w, style: st, font: T.handFont, size: sz)[#body] }
      else { text(weight: w, style: st, fill: rgb("#" + s.c), font: T.handFont, size: sz)[#body] }
    } else {
      if s.c == none { text(weight: w, style: st)[#body] }
      else { text(weight: w, style: st, fill: rgb("#" + s.c))[#body] }
    }
    // a run the author (or an override) marked to underline — apply LAST so the
    // decoration wraps the styled text (Typst's underline() must sit outside text()
    // or the decoration is dropped)
    // evade:false + a small offset so the line ALWAYS draws below descenders —
    // Typst's default (evade:true) lifts the rule to dodge tails, which erased the
    // underline under a lone "g"/"gg" in the phonics word lists (author flagged this).
    if s.at("u", default: false) { underline(evade: false, offset: 0.12em)[#styled] } else { styled }
  }
}
// A dedicated "\n"-only seg (no other content) marks a fold-in line break between
// two originally-separate paragraphs (e.g. each step of a worked answer joined into
// one highlighted "Possible answer:" run). A bare linebreak() there uses the
// document's fixed par leading (0.66em, tuned for plain text) with no allowance for
// a TALL inline formula — a stacked fraction ("Ek = 1/2 × 4 × 12²") on either side of
// the break then collides with the adjacent line's glyphs instead of sitting cleanly
// below/above it (seen on the Physics Form 2 TG's Exercise 2, item 2(b): the fraction
// bar of one line overlapped the numerator "1" of the next). Widen just that one
// break with a little extra vertical space whenever either neighbouring seg carries
// inline (non-display) math, since a plain-text-only run already fits the fixed
// leading and doesn't need it.
#let segs(ss) = {
  let inlineMath(s) = s != none and s.at("m", default: false) and not s.at("display", default: false)
  ss.enumerate().map(((i, s)) => {
    if s.at("t", default: none) == "\n" and not s.at("m", default: false) {
      let prev = if i > 0 { ss.at(i - 1) } else { none }
      let next = if i + 1 < ss.len() { ss.at(i + 1) } else { none }
      if inlineMath(prev) or inlineMath(next) { v(4pt, weak: true); linebreak() } else { seg(s) }
    } else if T.at("mathBodyFont", default: false) and inlineMath(s) {
      // an inline equation inside an italic run (an answer key's "P = W/t") takes the
      // run's italic, so its body-face letters match the words around them
      let prevText = ss.slice(0, i).rev().find(x => not x.at("m", default: false) and x.at("t", default: "").trim() != "")
      if prevText != none and prevText.at("it", default: false) { text(style: "italic", seg(s)) } else { seg(s) }
    } else { seg(s) }
  }).join()
}
// Render a run of segments where any DISPLAY-math segment becomes its own centred
// block instead of being wrapped in a paragraph — a bare block swallowed inside
// par[...] renders empty, which is why equations sitting on their own line came out
// blank. Contiguous inline segments stay in a paragraph. Shared by every text path
// (body paragraphs, box bodies, exercise/assessment questions).
#let flowsegs(ss) = {
  let isdisp(s) = s.at("m", default: false) and s.at("display", default: false)
  if ss.any(isdisp) {
    let buf = ()
    for s in ss {
      if isdisp(s) {
        if buf.len() > 0 { par[#segs(buf)] }
        buf = ()
        seg(s)
      } else { buf.push(s) }
    }
    if buf.len() > 0 { par[#segs(buf)] }
  } else { par[#segs(ss)] }
}
// hyphenate: false skips Typst's hyphenation dictionary for this paragraph. Used for
// the imprint/credits page, where a short centred line of proper names ("Precious
// Sapanoi") has no justification to gain from hyphenating and a dictionary match on
// an ordinary-word name (Precious -> "Pre-cious") reads as a typo, not a line break.
// The marker opening a paragraph the writer numbered by hand: "1." / "12)" / "iv." /
// "a)". Deliberately narrow — at most two digits, at most four roman letters, or a
// single letter, and a real space after it — so that an ordinary sentence is never
// mistaken for a numbered item. See the use in para() below for why it matters.
// Leading whitespace is allowed because a Word paragraph often opens with the soft
// break that ended the line before it ("⏎8. Use pair work…"); anchoring hard at the
// number would miss every item that arrived that way, and they are exactly the ones
// that look wrong next to their neighbours.
// The BRACKETED form — "(a)", "(i)", "(3)" — counts too. It is how manuscripts write a
// sub-part more often than the bare "a)" these patterns used to allow, and leaving it
// out cost it everything the bare form gets: no marker column (so its second line ran
// back under its own bracket), and no marker colour (so it printed plain black beside
// the teal "1." of the Word-numbered list directly above it). The Grade 1 CTS Learner's
// Book shows both forms three lines apart on printed page 10 — "1. 2. 3." hanging and
// teal under LET'S TALK AND LEARN, then "(a) … (e) Listen for cars and cross if there
// no cars / coming." flush, black, and wrapped back under its own "(e)".
#let PARA_NUM = regex("^[ \t\r\n]*(\\(?[0-9]{1,2}[.)]|\\(?[ivxIVX]{1,4}[.)]|\\(?[a-zA-Z][.)])[ \t]+")
// The same marker, but occupying a run entirely on its own.
#let PARA_NUM_ONLY = regex("^[ \t\r\n]*(\\(?[0-9]{1,2}[.)]|\\(?[ivxIVX]{1,4}[.)]|\\(?[a-zA-Z][.)])[ \t]*$")
// A fill-in blank ("________") carries no break opportunity, so a long one is a single
// atomic token: it moves WHOLE to the next line rather than splitting across two. That
// is deliberate and wanted (see zwspBlanks in typeset-docx.js). What is NOT wanted is
// what it leaves behind: the line it vacated is still justified, so Typst stretches the
// few remaining words across the whole measure. The Geography Form 2 Learner's Book
// Exercise 5 printed "Feature   A:   A   solid   red   line   running   across   the"
// with the rule sitting alone underneath, while the short blanks in Part 1 of the very
// same exercise looked fine — one element, two appearances.
//
// So a paragraph carrying a long blank sets ragged right. The words keep their natural
// spacing and the rule still drops whole to the next line. Short blanks are deliberately
// left justified: they seldom fail to fit, and a paragraph's last line is never
// stretched anyway, so they never produced the defect.
//
// This is the SAME decision the exercise/assessment renderer already makes for its own
// text (it sets justify: false outright, for exactly this reason — see the note there
// about "Natural Resources = ____"). That guard covers anything inside an exercise or
// assessment BOX; this one covers the body-prose case it cannot reach. Geography Form 2
// Exercise 5 is that case: it imported as plain headings and paragraphs rather than a
// boxed exercise, so it fell outside the existing rule and was the one place the defect
// still showed.
#let FILLBLANK = regex("_{12,}")
#let hasFillBlank(ss) = ss.any(s => s.at("m", default: false) == false
  and s.at("t", default: "").find(FILLBLANK) != none)
// A line that ends in a colon INTRODUCES what follows it ("Hospitality staff can:",
// "a) Effects on the guest may include:", "For Client A:") and is stranded when a page
// ends on it with its list over the leaf. Such a line is set `sticky`, which acts only
// where it would otherwise be the last thing on a page, so no other break moves. Capped
// at a few lines' worth of text: an unbreakable long paragraph would be pushed whole.
// (Hospitality Management Form 3 TG: ten pages ended on such a lead-in.)
#let endsColon(ss) = {
  let t = ss.fold("", (acc, s) => acc + if s.at("m", default: false) { "" } else { s.at("t", default: "") }).trim()
  t.ends-with(":") and t.len() <= 240
}
#let para0(ss, align: none, drop: false, hyphenate: auto) = {
  // auto = keep the book's own setting (doc() sets it from the theme). A default of
  // true here switched hyphenation back ON for every body paragraph of a theme that
  // turns it off (cts, mathsci, homeecon, primaryeng): Grade 1 CTS printed "pa-per"
  // across a line end, and the CDC asked for words written in full.
  set text(hyphenate: hyphenate) if hyphenate != auto
  set par(justify: false) if hasFillBlank(ss)
  if drop and ss.len() > 0 and ss.at(0).at("m", default: false) == false and ss.at(0).t.len() > 0 {
    // Drop capital: lift the first letter of the first run to ~3-line height in the
    // theme primary colour, then flow the rest of the paragraph. Used for the
    // opening of reading passages ("O nce upon a time…") the author asked us to
    // decorate. Only touches the visual first character — semantics unchanged.
    let head = ss.at(0)
    let ch = head.t.slice(0, 1)
    let rest = head.t.slice(1)
    let tail = if ss.len() > 1 { ss.slice(1) } else { () }
    let restSegs = (((:) + head) + (t: rest),) + tail
    block(width: 100%, above: 6pt, below: 6pt)[
      #box(height: fs(30pt), baseline: fs(18pt))[#text(size: fs(38pt), weight: "bold", fill: T.primary, font: T.displayFont)[#ch]]
      #h(2pt)
      #segs(restSegs)
    ]
  }
  else if align == "center" { block(width: 100%)[#std.align(center, par[#segs(ss)])] }
  else if align == "right" { block(width: 100%)[#std.align(right, par[#segs(ss)])] }
  else {
    // A paragraph the MANUSCRIPT numbered by TYPING "1. " into its text rather than by
    // using Word's own list numbering. It imports as an ordinary paragraph, so it wrapped
    // flush to the left margin and its second line ran back underneath its own number,
    // while a real list item — drawn as a marker column beside a text column — hung
    // correctly. That is one element with two appearances, and the numbered paragraph was
    // the wrong one: house style is that a numbered sentence never lets its next line
    // start where the number is. Draw it in the identical grid listitem() uses, so every
    // numbered line in a book aligns the same way whichever route it arrived by.
    let first = if ss.len() > 0 { ss.at(0) } else { none }
    let plain = if first != none and first.at("m", default: false) == false { first.t } else { "" }
    let m = if plain.len() > 0 { plain.match(PARA_NUM) } else { none }
    // The writer often sets the marker in a run of its OWN — usually bold — with the
    // sentence following in the next run, so nothing but "1." is in the first run and
    // the space that PARA_NUM looks for sits at the head of the run after it.
    let mOnly = if plain.len() > 0 and m == none { plain.match(PARA_NUM_ONLY) } else { none }
    let row(marker, restSegs, bold) = grid(
      columns: (auto, 1fr), column-gutter: 7pt, align: (left + top, left + top),
      text(fill: T.primary, weight: if bold { "bold" } else { "regular" })[#marker],
      par[#segs(restSegs)])
    if m != none and plain.len() > m.end {
      let tail = if ss.len() > 1 { ss.slice(1) } else { () }
      let restSegs = (((:) + first) + (t: plain.slice(m.end)),) + tail
      // Match the marker's weight to the item's own text, exactly as listitem() does, so
      // a bold-typed marker on plain text does not sit heavier than the sentence it numbers.
      let body = restSegs.find(s => s.at("m", default: false) == false and s.t.trim() != "")
      row(m.captures.at(0), restSegs, body != none and body.at("b", default: false))
    } else if mOnly != none and ss.len() > 1 {
      let tail = ss.slice(1)
      let head2 = tail.at(0)
      let restSegs = if head2.at("m", default: false) == false {
        (((:) + head2) + (t: head2.t.trim(at: start)),) + tail.slice(1)
      } else { tail }
      let body = restSegs.find(s => s.at("m", default: false) == false and s.t.trim() != "")
      row(mOnly.captures.at(0), restSegs, body != none and body.at("b", default: false))
    } else { flowsegs(ss) }
  }
}
#let para(ss, ..args) = {
  let out = para0(ss, ..args)
  if endsColon(ss) { block(sticky: true, breakable: false, width: 100%)[#out] } else { out }
}
// A list item rendered with the writer's real marker (a) / 1. / i. / •).
#let listitem0(ss, marker, indent: 0) = {
  let isbullet = marker == "•"
  // A numbered/lettered marker used to be bold unconditionally — right for the
  // common case (a bold numbered step), but it left the marker visibly bolder
  // than its OWN item text wherever the manuscript's list content is plain/italic
  // (e.g. an activity's instruction steps), a mismatch a reviewer flagged as
  // stray bold to remove. Match the marker's weight to the item's own first run
  // instead of forcing bold, so it always agrees with its text.
  let firstseg = ss.find(s => s.t.trim() != "")
  let contentBold = firstseg != none and firstseg.at("b", default: false)
  let wt = if isbullet { "regular" } else if contentBold { "bold" } else { "regular" }
  let mk = text(fill: if isbullet { iaccent2 } else { T.primary }, weight: wt)[#marker]
  // A NUMBERED list reserves the same marker column for every one of its items, sized
  // to a two-digit number rather than to each item's own marker. With an `auto` column
  // each item is its own grid, so "1." and "10." size differently and an item's text
  // starts about a millimetre further right once the list reaches ten: a thirteen-step
  // facilitation procedure develops a ragged left edge halfway down, and the same list
  // indents two different amounts on the same page. A marker that needs more room than
  // two digits — "(iii)", "(a)" — still gets it; a bullet keeps its own narrow column,
  // since every bullet is the same width anyway.
  context {
    let mw = measure(mk).width
    let colw = if isbullet { mw } else { calc.max(mw, measure(text(weight: wt)[88.]).width) }
    // A sub-list (one that restarts its numbering under a numbered parent) is stepped in
    // so it reads as belonging to that question rather than as a sibling of it — the same
    // 18pt step, and for the same reason, as the list branch inside a box.
    grid(columns: (indent * 18pt, colw, 1fr), column-gutter: (0pt, 7pt), align: (left + top, left + top, left + top),
      [], mk, par[#segs(ss)])
  }
}
#let listitem(ss, marker, indent: 0) = {
  let out = listitem0(ss, marker, indent: indent)
  if endsColon(ss) { block(sticky: true, breakable: false, width: 100%)[#out] } else { out }
}
// ---- a marker-led line INSIDE A TABLE CELL -------------------------------
// House style: a line that opens with a marker never lets its next line start where
// the marker is. A real Word list item gets that from listitem() and a hand-numbered
// paragraph from para(), but a table CELL took neither route. A cell lists its items
// by typing "• " at the head of each line and parting them with soft breaks, and the
// whole cell rendered as ONE paragraph, so any item too long for the column wrapped
// back under its own bullet — "• Organise things according to their / attributes" in
// the GENERAL COMPETENCES grid, whose items are the same list element the body sets
// correctly a few pages later. That is one element with two appearances in a single
// book. A cell now draws each marker-led line in the same marker-column grid the
// other two routes use.
//
// Deliberately narrow, for the reason PARA_NUM is: a bullet glyph, or the same one-
// or two-character numbering shapes, and then a real space or the end of the run. A
// cell holding ordinary data ("1", "No.", "2.5 kg") is never mistaken for a list.
// The trailing alternative matters because the importer very often gives the bullet
// a run of its OWN ("• ") with the item's text in the run after it.
#let CELL_MARK = regex("^[ \t]*(•|●|▪|◦|‣|[0-9]{1,2}[.)]|[ivxIVX]{1,4}[.)]|[a-zA-Z][.)])([ \t]+|[ \t]*$)")

// Split a run of segments into LINES, breaking on "\n" wherever it appears: as a
// segment of its own (how the importer parts two separately-styled runs) and inside a
// run's own text (how it emits several lines typed into one run). Each line keeps its
// segments and their styling, so a bold item stays bold.
#let seglines(ss) = {
  let lines = ()
  let cur = ()
  for s in ss {
    let t = if s.at("m", default: false) { "" } else { s.at("t", default: "") }
    if not t.contains("\n") { cur.push(s); continue }
    for (i, p) in t.split("\n").enumerate() {
      if i > 0 { lines.push(cur); cur = () }
      if p != "" { cur.push(((:) + s) + (t: p)) }
    }
  }
  lines.push(cur)
  lines.filter(l => l.len() > 0)
}

// The marker opening a line, if it has one: the matched marker and the segments left
// after it, or none. The marker may fill its whole first run, in which case the item's
// text begins in the run after it.
#let linemarker(l) = {
  let first = if l.len() > 0 { l.at(0) } else { none }
  if first == none or first.at("m", default: false) { return none }
  let plain = first.at("t", default: "")
  let m = if plain.len() > 0 { plain.match(CELL_MARK) } else { none }
  if m == none { return none }
  let rest = if plain.len() > m.end {
    (((:) + first) + (t: plain.slice(m.end)),) + l.slice(1)
  } else { l.slice(1) }
  // Nothing after the marker is not a list item — it is a cell that happens to hold
  // "1." or a lone bullet, and it must render exactly as it did before.
  if rest.len() == 0 or rest.all(s => s.at("m", default: false) == false and s.t.trim() == "") { return none }
  (marker: m.captures.at(0), rest: rest)
}

#let cellmarked(ss) = seglines(ss).any(l => linemarker(l) != none)

// Render a cell's segments with every marker-led line hung under its own text. A line
// with no marker is set as an ordinary paragraph, so a lead-in sentence sitting above
// a list inside the same cell is untouched.
#let cellsegs(ss) = {
  // The gutter is 4pt, not the 7pt listitem() uses in the body: a table column is a
  // far narrower measure (a six-column grid hands a cell ~26mm), and spending the
  // body's gutter there would take a whole word off every line of the item.
  // Every gap in the list is one line: the space BETWEEN two items matches the leading
  // WITHIN a wrapped one, which is what the cell looked like when it was a single
  // paragraph of soft-broken lines and is the only rhythm that reads as one list. Left
  // at the default, a wrapped item sat closer to the item below it than to its own
  // second line, so its tail read as the head of the next item — the defect this
  // change exists to cure, reintroduced one line down. 0.66em is the body leading
  // loentry() also matches.
  set par(leading: 0.66em, spacing: 0.66em)
  set block(spacing: 0.66em)
  for l in seglines(ss) {
    let lm = linemarker(l)
    if lm == none { par[#segs(l)] } else {
      let isbullet = lm.marker.match(regex("^[0-9a-zA-Z]")) == none
      let body = lm.rest.find(s => s.at("m", default: false) == false and s.t.trim() != "")
      let wt = if isbullet { "regular" } else if body != none and body.at("b", default: false) { "bold" } else { "regular" }
      let mk = text(fill: if isbullet { iaccent2 } else { T.primary }, weight: wt)[#lm.marker]
      // Reserve one marker column for the whole list, sized to a two-digit number, for
      // the reason listitem() states: with an `auto` column "1." and "10." size
      // differently and the item text steps right once the list reaches ten.
      context {
        let mw = measure(mk).width
        let colw = if isbullet { mw } else { calc.max(mw, measure(text(weight: wt)[88.]).width) }
        grid(columns: (colw, 1fr), column-gutter: 4pt, align: (left + top, left + top),
          mk, par[#segs(lm.rest)])
      }
    }
  }
}
// A worked-solution CONTINUATION line: a stand-alone equation that carries on the
// numbered step above it (e.g. under "1. 2A = …" the next line "2A + D = …"). The
// emitter pads it under the step's marker gutter so the whole working reads as one
// indented block a learner can scan straight down, instead of every line hugging
// the left margin. The left inset also narrows the width dispmath fits into.
#let contmath(ss) = pad(left: 18pt, flowsegs(ss))
// The answer surface for the numbered question above it — a row of lettered choices,
// or a sentence with a blank to fill in — which the writer typed as a paragraph of its
// own instead of gluing it onto the question. It belongs in the question's TEXT column,
// not back at the left margin. Laid out through the SAME measured grid listitem() uses,
// with the marker cell left empty, so the two line up exactly; contmath() above pads by
// a fixed 18pt instead, which only approximates the column and drifts the moment the
// marker column is sized by something wider than "88.".
#let contline(ss) = context {
  let colw = measure(text(weight: "regular")[88.]).width
  grid(columns: (colw, 1fr), column-gutter: 7pt, align: (left + top, left + top),
    [], par[#segs(ss)])
}

// ---- headings ------------------------------------------------------------
// `nobrk` suppresses the fresh page, for the one case the emitter detects: a Topic
// that opens immediately under its UNIT heading. The unit page carries nothing but
// the unit title, so breaking again here spends a second page to put the banner on,
// and the reader gets two near-empty pages in a row before any teaching starts.
#let topicbanner(no, title, full, nobrk: false) = {
  if not nobrk { pagebreak(weak: true) }
  mark(1, full)
  settopic(title)
  // Black-and-white interior: the banner band is near-black, so its accent/cyan eyebrow
  // and number chip (which turn black in mono) would be invisible on it. Lift accent/cyan
  // to a light grey WITHIN the banner so they read on the dark band (the title is already
  // white). No effect in colour — the banner keeps its full palette.
  let T = if T.at("mono", default: false) { (..T, accent: rgb("#dcdcdc"), cyan: rgb("#dcdcdc")) } else { T }
  // A topic title is a TITLE, so it is never hyphenated and never justified. Both rules
  // were already here but only on two of the six theme branches (cell and flask), so the
  // same element behaved differently depending on the book: the Geography Form 2
  // Learner’s Book broke “ZAMBIA” as “ZAM-” / “BIA” across the banner, and with the
  // hyphen removed it then stretched “AGRO-ECOLOGICAL   REGIONS   IN” across the full
  // measure to justify a two-line title. Set once here, for every branch, rather than
  // per-theme — a banner is one element and must look the same in every book.
  set par(justify: false)
  set text(hyphenate: false)
  if science and T.motif == "cell" {
    // BIOLOGY: an emerald card with a circular amber-ringed number badge, a soft
    // "cell" motif in the corner, and an amber baseline — organic and distinct.
    v(2pt)
    block(width: 100%, breakable: false, radius: 9pt, clip: true, fill: T.primary, inset: 0pt)[
      // translucent cell circles, top-right
      #place(top + right, dx: 12mm, dy: -12mm, circle(radius: 16mm, fill: white.transparentize(92%)))
      #place(top + right, dx: 6mm, dy: -4mm, circle(radius: 7mm, fill: white.transparentize(88%)))
      #block(inset: (x: 14pt, y: 12pt), width: 100%)[
        #set par(justify: false)
        #grid(columns: (auto, 1fr), column-gutter: 14pt, align: (horizon, horizon),
          box(width: 46pt, height: 46pt)[
            #place(center + horizon, circle(radius: 22pt, fill: T.primary2, stroke: 2.2pt + T.accent))
            #place(center + horizon, text(fill: white, size: fs(19pt), weight: "bold")[#no])],
          [#text(fill: T.accent, size: fs(8.5pt), weight: "bold", tracking: 5pt)[TOPIC]
           #v(-2pt)
           #text(fill: white, size: hm(17pt), weight: "bold", hyphenate: false)[#title]])
        #v(9pt)
        #line(length: 100%, stroke: 1.5pt + T.accent)
      ]]
    v(9pt)
  } else if science and T.motif == "flask" {
    // CHEMISTRY: a clean amethyst plate — the topic number in an amber chip on the
    // left, an amber "TOPIC" eyebrow over a large white title. No motif.
    v(2pt)
    block(width: 100%, breakable: false, radius: 6pt, fill: T.primary, inset: (x: 14pt, y: 13pt))[
      #set par(justify: false)
      #grid(columns: (auto, 1fr), column-gutter: 14pt, align: (horizon, horizon),
        box(fill: T.accent, inset: (x: 11pt, y: 7pt), radius: 5pt)[
          #text(fill: T.primary.darken(10%), size: fs(22pt), weight: "bold")[#no]],
        [#text(fill: T.accent, size: fs(8.5pt), weight: "bold", tracking: 5pt)[TOPIC]
         #v(-3pt)
         #text(fill: white, size: hm(17pt), weight: "bold", hyphenate: false)[#title]])]
    v(9pt)
  } else if science and T.motif == "earth" {
    // GRADE 6 SCIENCE: earth-green banner — the topic number in an energetic-
    // orange chip, an orange "TOPIC" eyebrow, white title. The generic
    // fallback below (physics' look) uses T.cyan for the chip/eyebrow, which
    // reads as a dull blue-on-green here rather than the crisp cyan-on-indigo
    // it was designed for — orange (already this theme's accent) instead.
    v(2pt)
    block(width: 100%, breakable: false, radius: 6pt, fill: T.primary, inset: (x: 14pt, y: 12pt))[
      #grid(columns: (auto, 1fr), column-gutter: 14pt, align: (horizon, horizon),
        box(fill: T.accent, inset: (x: 11pt, y: 7pt), radius: 5pt)[
          #text(fill: T.primary.darken(10%), size: fs(22pt), weight: "bold")[#no]],
        [#text(fill: T.accent, size: fs(8pt), weight: "bold", tracking: 5pt)[TOPIC]
         #v(-3pt)
         #text(fill: white, size: hm(16pt), weight: "bold", hyphenate: false)[#title]])]
    v(9pt)
  } else if science {
    // PHYSICS: indigo banner, the topic number in an electric-cyan chip, white title
    v(2pt)
    block(width: 100%, breakable: false, radius: 6pt, fill: T.primary, inset: (x: 14pt, y: 12pt))[
      #grid(columns: (auto, 1fr), column-gutter: 14pt, align: (horizon, horizon),
        box(fill: T.cyan, inset: (x: 11pt, y: 7pt), radius: 5pt)[
          #text(fill: T.primary.darken(10%), size: fs(22pt), weight: "bold")[#no]],
        [#text(fill: T.cyan, size: fs(8pt), weight: "bold", tracking: 5pt)[TOPIC]
         #v(-3pt)
         #text(fill: white, size: hm(16pt), weight: "bold", hyphenate: false)[#title]])]
    v(9pt)
  } else if modern {
    // full-width banner: outlined number + title, accent base rule
    v(2pt)
    block(width: 100%, breakable: false, radius: 6pt, fill: T.primary, inset: (x: 14pt, y: 11pt))[
      #grid(columns: (auto, 1fr), column-gutter: 14pt, align: (horizon, horizon),
        text(fill: T.accent, size: fs(30pt), weight: "bold")[#no],
        [#text(fill: white.transparentize(20%), size: fs(8pt), weight: "bold", tracking: 5pt)[TOPIC]
         #v(-3pt)
         #text(fill: white, size: hm(16pt), weight: "bold", hyphenate: false)[#title]])]
    v(9pt)
  } else {
    v(2pt)
    block(width: 100%, breakable: false)[
      #grid(columns: (auto, 1fr), column-gutter: 16pt, align: (horizon, horizon),
        box(fill: T.primary, inset: (x: 15pt, y: 11pt), radius: 5pt)[
          #align(center)[#text(fill: T.accent, size: fs(8pt), weight: "bold", tracking: 4pt)[TOPIC]
            #v(-4pt) #text(fill: white, size: fs(24pt), weight: "bold")[#no]]],
        [#text(fill: T.primary, size: hm(16pt), weight: "bold", hyphenate: false)[#title]
         #v(5pt) #box(fill: T.accent, width: 60pt, height: 3pt, radius: 1.5pt)])]
    v(8pt)
  }
}
// A topic / chapter / front-matter heading: starts its own page. (Sub-topic
// headings below — subhead — flow with the text so short sections don't leave
// near-empty pages.)
#let tocUnitsOnly = T.at("tocUnitsOnly", default: false)
#let isUnitTitle(t) = {
  let u = upper(t)
  u.starts-with("UNIT") or u.starts-with("TOPIC") or u.starts-with("CHAPTER") or u.starts-with("CHIBALU") or u.starts-with("CIPATI")
}
// `brk` (default true) starts the section on a fresh page. Pass brk: false for a
// section that must SHARE a page with what precedes it (e.g. an ACRONYMS list that
// sits directly under the Competences table), so it gets the styled section heading
// but no page break. `outlined` (default true) lists it in the contents.
// SYLLABUS imprint block — the ISBN + publisher/address + printer, centred, under the
// copyright paragraph on the copyright page (mirrors the reference imprint page).
#let imprint(year, isbn) = {
  let isbnText = if isbn != none { isbn } else { "...................." }
  v(40pt)
  align(center, {
    set text(font: T.bodyFont, size: 12pt, fill: T.ink)
    [*ISBN:* #isbnText]
    v(20pt)
    [First Published #year by \
     Zambia Educational Publishing House \
     Light Industrial Area \
     Chishango Road \
     P.O. BOX 32708 \
     Lusaka Zambia]
    v(20pt)
    [Printed by: \
     *Zambia Educational Publishing House (ZEPH)*]
  })
}

// SYLLABUS section divider — a page carrying only the education level, where the arabic
// body numbering BEGINS (so it prints "1"). Styled as a centred band framed by a double
// rule top AND bottom (echoing the footer's double-rule motif) — a distinct treatment.
// It keeps the document footer (so the page number shows), only dropping the header.
#let divider(txt) = {
  page(paper: "a4", flipped: true, header: none)[
    #place(center + horizon, block(width: 205mm)[
      #set align(center)
      #line(length: 100%, stroke: 2.4pt + T.ink)
      #v(2.5pt)
      #line(length: 100%, stroke: 0.8pt + T.ink)
      #v(13mm)
      #text(font: T.displayFont, size: 30pt, weight: "bold", fill: T.ink, tracking: 2.5pt)[#upper(txt)]
      #v(13mm)
      #line(length: 100%, stroke: 0.8pt + T.ink)
      #v(2.5pt)
      #line(length: 100%, stroke: 2.4pt + T.ink)
    ])
  ]
}

#let sectionhead(t, brk: true, outlined: true) = {
  if brk { pagebreak(weak: true) }
  // Outline units always; outline front-matter sections only when the TOC is not
  // restricted to units (some books want a units-only contents page).
  if outlined and (isUnitTitle(t) or not tocUnitsOnly) { mark(1, t) }
  settopic(t)
  // Never hyphenate a section heading — the rule subhead()'s banner already states for
  // sub-topics: a heading broken mid-word reads as broken even where the break is a
  // legal one, and at display size it is unmissable ("GENERAL COMPETENCES TO BE
  // DEVEL-OPED", the Religious Education Form 2 Teacher's Guide's competences page).
  //
  // Deliberately NOT paired with `set par(justify: false)` the way subhead() is. A
  // section heading does not stretch when it wraps, so there is nothing to switch off —
  // but switching it off costs: justification lets Typst tighten inter-word space a
  // little, and at this size "GENERAL COMPETENCES TO BE DEVELOPED" needs that tightening
  // to hold one line. Forcing ragged wrapped it onto two and pushed a row of the
  // competences table to the next page in BOTH Religious Education Form 2 books, which
  // were right as they were. Ragged belongs in subhead(), where the stretching is real.
  set text(hyphenate: false)
  if boxstyle == "labcard" {
    let u = upper(t)
    let isunit = isUnitTitle(t)
    if isunit {
      // CHEMISTRY topic banner: a clean amethyst plate — an amber label+number
      // eyebrow over a large white title. No motif. Split on the first colon so
      // "TOPIC 1.4: ATOMIC STRUCTURE" becomes eyebrow + title.
      let ci = u.position(":")
      let eyebrow = if ci != none { u.slice(0, ci).trim() } else { "" }
      let name = if ci != none { u.slice(ci + 1).trim() } else { u }
      v(2pt)
      block(width: 100%, breakable: false, radius: 6pt, fill: T.primary, inset: (x: 15pt, y: 13pt))[
        #if eyebrow != "" [ #text(fill: T.accent, size: hs(10.5pt), weight: "bold", tracking: 1.5pt)[#eyebrow] #v(4pt) ]
        #text(fill: white, size: hm(19pt), weight: "bold")[#name]]
      v(10pt)
    } else {
      // front matter (Authors / Foreword / ...): amethyst heading + thin rule
      v(8pt)
      block(breakable: false, width: 100%)[
        #set par(spacing: 0pt)
        #text(fill: T.primary, size: hm(18pt), weight: "bold")[#upper(t)]
        #v(9pt)
        #line(length: 100%, stroke: 0.7pt + T.rulec)]
      v(12pt)
    }
  } else if serieslike {
    let u = upper(t)
    let isunit = isUnitTitle(t)
    if isunit {
      // body unit: a solid teal banner with white caps
      v(2pt)
      block(width: 100%, breakable: false, radius: 6pt, fill: T.primary, inset: (x: 13pt, y: 11pt))[
        #text(fill: white, size: hm(16pt), weight: "bold")[#upper(t)]]
      v(9pt)
    } else {
      // front matter (Authors / Foreword / ...): accent heading + thin rule
      v(6pt)
      block(breakable: false, width: 100%)[
        // zero the paragraph spacing INSIDE the block so the roomy front-matter par
        // spacing (1.9em) can't leak between the title and its rule — otherwise the
        // line floats far below the heading. The v(3pt) alone sets the gap.
        #set par(spacing: 0pt)
        #text(fill: iaccent, size: hm(18pt), weight: "bold")[#upper(t)]
        #v(8pt)
        #line(length: 100%, stroke: 0.6pt + T.rulec)]
      v(7pt)
    }
  } else if literary and not isUnitTitle(t) {
    // Front matter (Authors / Preface / Foreword / ...) in the HOUSE look the series books
    // use — left-aligned capitals in the cover colour over a thin rule — not the centred
    // literary title: the user checked the Literature in English Form 1 TG against the
    // Physics Form 2 LB and wanted its front matter to read the same.
    v(6pt)
    block(breakable: false, width: 100%)[
      #set par(spacing: 0pt)
      #text(fill: T.primary, size: hm(18pt), weight: "bold")[#upper(t)]
      #v(5.7pt)
      // drawn like the running header's rule (0.6pt in the primary colour), not the pale
      // table rule colour — the user marked the header line as the one to match
      #line(length: 100%, stroke: 0.6pt + T.primary)]
    // spaced like the book's own sub-topic heads: ~8.5pt from the title to its rule and
    // ~14pt from the rule to the first line of text (the front-matter paragraph spacing
    // supplies that gap, so nothing is added here)
  } else if literary {
    // centred chapter title flanked by thin gold rules — a literary look
    v(12pt, weak: true)
    align(center, block(breakable: false, width: 100%)[
      // One spacing for every heading rule in the book (user, 2026-10-29: "make the
      // spacing uniform everywhere"): the running header's text-to-rule gap above and
      // below the title, and the sub-topics' rule-to-text gap after it.
      // Centred, not justified, when it wraps: "UNIT 6: AFRICAN PRE-COLONIAL LITERATURE
      // (BEFORE THE 19TH CENTURY)" set its first line stretched edge to edge
      // (Literature in English Form 5 LB). A one-line title is unchanged.
      #set par(justify: false)
      #line(length: 22%, stroke: 0.6pt + T.accent)
      #v(-8.3pt)
      #text(fill: T.primary, size: hm(16pt), weight: "bold", tracking: 0.5pt)[#t]
      #v(-8.3pt)
      #line(length: 22%, stroke: 0.6pt + T.accent)
    ])
    v(-0.3pt)
  } else if panel {
    // editorial banner: thin top rule, title, thick accent rule beneath
    v(10pt, weak: true)
    block(breakable: false, width: 100%)[
      #line(length: 100%, stroke: 0.6pt + T.rulec)
      #v(5pt)
      #text(fill: T.primary, size: hm(16pt), weight: "bold")[#t]
      #v(5pt)
      #box(fill: T.accent, width: 100%, height: 3pt)]
    v(7pt)
  } else {
    v(9pt, weak: true)
    block(breakable: false)[
      #text(fill: T.primary, size: hm(16pt), weight: "bold")[#t]
      #v(3pt)
      #box(fill: T.accent, width: 50pt, height: 2.5pt, radius: 1.5pt)]
    v(6pt)
  }
}
#let subhead(t, nobrk: false) = {
  // A Sub-Topic takes a fresh page only when there is no room left for it on this one.
  //
  // It used to take one unconditionally, the same house-style rule as Topics, to keep a
  // Sub-Topic heading off the foot of the page its parent Topic's overview happened to
  // fill. That bought the guarantee at a steep price in blank paper, at both ends: a
  // Topic whose introduction runs four lines spent the rest of that page on nothing, and
  // a Sub-Topic breaking away from the line or two that had just spilled onto a page left
  // that page almost empty too (the Literature in English Form 1 Learner's Book had eight
  // such pages; the Grade 1 CTS Teacher's Guide, twenty topic openers). The rule the user
  // set instead is about how much stands above the heading: "if the introduction very
  // short put the subtopic on the same page but if it is long to almost the whole page
  // then the subtopic should start on new page."
  //
  // That is what ordinary flow does, once the heading itself is `sticky` — every branch
  // below sets it — so Typst carries the heading to the next page rather than stranding
  // it whenever what follows will not fit beside it. Nothing here reads the position it
  // is about to change, which is the one way this must NOT be done: measuring
  // `here().position().y` and breaking on the answer is circular, Typst stops
  // converging, and the damage surfaces not as a bad break but as WRONG PAGE NUMBERS —
  // tried once, the Learner's Book printed "18" in the footer of page 40 and "1" on
  // every page from 64 to the end while the pages themselves looked right.
  //
  // A SYLLABUS is unchanged: its YEAR banners still open a page of their own, and its
  // front-matter sub-sections (Methodologies, Assessment, CBA, Time Allocation…) still
  // flow as ordinary headings under their parent section.
  let isyear = syllabus and t.trim().match(regex("(?i)^year\\s+\\d+$")) != none
  if not nobrk and isyear { pagebreak(weak: true) }
  // Sub-topics are omitted from a units-only contents page. In a syllabus the YEAR
  // banners are TOP-LEVEL contents entries (level 1), with the topics nested under them.
  if not tocUnitsOnly {
    if isyear { mark(1, t) } else { mark(2, t) }
  }
  // A HEADING IS NEVER JUSTIFIED. Body text is justified, and a heading that wraps
  // inherits that: Typst then stretches its first line to the full column, so
  // "SUB-TOPIC 2.1.4: SIN, FORGIVENESS AND RECONCILIATION" printed as
  // "SUB-TOPIC    2.1.4:    SIN,    FORGIVENESS    AND" over "RECONCILIATION" —
  // rivers of white space through the biggest heading on the page, and the same
  // element set differently from every sub-topic whose title happens to fit on one
  // line. Set ragged here, for every branch below, exactly as topicbanner() and the
  // cover title already do ("a cover title that wraps must stay ragged-centred").
  set par(justify: false)
  // Never hyphenated either — the serieslike banner below already sets this on its own
  // text; hoisting it here gives every other sub-topic style the same rule.
  set text(hyphenate: false)
  v(7pt, weak: true)
  if boxstyle == "labcard" {
    // CHEMISTRY sub-topic: a small amber label+number eyebrow, the name below in
    // amethyst bold, over a single thin rule. Split on the first colon.
    v(20pt, weak: true)
    let ci = t.position(":")
    let eyebrow = if ci != none { upper(t.slice(0, ci).trim()) } else { "" }
    let name = if ci != none { t.slice(ci + 1).trim() } else { t }
    block(width: 100%, breakable: false, sticky: true)[
      #set par(spacing: 0pt)
      #set block(spacing: 0pt)
      #if eyebrow != "" [ #text(fill: T.accent.darken(8%), size: hs(9pt), weight: "bold", tracking: 1.2pt)[#eyebrow] ]
      #if eyebrow != "" { v(8pt) }
      #text(fill: T.primary, size: hs(15pt), weight: "bold")[#name]
      #v(6pt)
      #line(length: 100%, stroke: 0.8pt + T.rulec)]
  } else if serieslike {
    // a lesson heading (already numbered "1. …" at build time) — generous space
    // before it, and `sticky` so a heading never strands at the foot of a page
    v(22pt, weak: true)
    // The banner is ALWAYS as tall as a two-line title, so what follows it sits the same
    // distance below on every sub-topic, whether the title wrapped or not. When
    // sub-topics each opened their own page this also lined up the first body line
    // across pages; it still keeps the element itself one fixed height. A title that
    // wraps ("SUB-TOPIC 2.1.4: SIN, FORGIVENESS AND RECONCILIATION",
    // "…: THE TEACHINGS OF THE FOUR RELIGIONS IN ZAMBIA ON FREEDOM…") pushed everything
    // under it down by a line: measured across this book, ten sub-topic pages started
    // their body at one height and seven at another, a 9.5mm step for a heading that
    // is otherwise the same element on every page. Padding the short ones out costs a
    // line of white space that the wrapped ones spend on the title anyway.
    let bannerBody = [
      // never hyphenated: house style everywhere else already refuses to break a
      // heading's words ("…RECONCILIA-TION" reads as broken even though the break is
      // a legal one), and a sub-topic banner is the biggest heading on its page.
      #text(fill: T.primary, size: hs(14pt), weight: "bold", hyphenate: false)[#upper(t)]
      #v(2pt)
      #box(fill: iaccent2, width: 34pt, height: 2.5pt, radius: 1pt)]
    // Measured through `layout`, so both heights are worked out at the REAL column
    // width: measuring a `width: 100%` block in an unbounded context instead returns a
    // nonsense height, which padded every banner out by a third of the page.
    // The sticky lives on the OUTER block, not on the one inside `layout`. Typst's flow
    // sees the `layout` call as the element here, so a sticky set inside it never reached
    // the flow and two sub-topic banners still printed as the last thing on their page
    // (printed 16 and 86) once sub-topics stopped taking a page of their own.
    block(width: 100%, breakable: false, sticky: true)[
      #layout(size => context {
        let twoLine = measure(block(width: size.width)[
          #text(fill: T.primary, size: hs(14pt), weight: "bold")[X \ X]
          #v(2pt)
          #box(fill: iaccent2, width: 34pt, height: 2.5pt, radius: 1pt)]).height
        let own = measure(block(width: size.width, bannerBody)).height
        // The v(-14pt) below is taken out of a one-line title's padding. A title that
        // WRAPPED has no padding to give, so the pull-up lands on the banner itself, and
        // where a plain paragraph follows (not a heading with room of its own above it)
        // that line prints over the rule: "General Competence: …" under every wrapped
        // sub-topic of the Hospitality Management Form 3 TG. `subtopicRuleClear` lends a
        // wrapped banner the 14pt back. Opt-in, as it moves wrapped titles in books
        // already proofread, where a heading follows and nothing overlaps.
        let clear = if T.at("subtopicRuleClear", default: false) and own + 2pt >= twoLine { 14pt } else { 0pt }
        block(width: 100%, height: calc.max(own + clear, twoLine), breakable: false, bannerBody)
      })]
    // Close the gap between the banner's rule and the first line under it. The
    // proofreader marked one sub-topic page "the space is too much", and measured
    // across this book the rule sat 14.4mm above the first line of text on every
    // sub-topic page, with a one-line title adding 6.7mm of uniformity padding on top
    // of that — about three blank body lines before the section starts.
    // Taken off the SHARED gap rather than off the padding, so every sub-topic page
    // still begins its body at exactly the same height: reducing the padding instead
    // would buy the same white space back by re-opening the 9.5mm step between pages
    // whose title wraps and pages whose title does not, which is the defect that
    // padding exists to close.
    v(-14pt)
  } else if literary {
    // small diamond + italic serif title, with a thin gold rule under it
    block(width: 100%, breakable: false, sticky: true)[
      #grid(columns: (auto, 1fr), column-gutter: 7pt, align: (horizon, horizon),
        rotate(45deg, rect(fill: T.accent, width: 4pt, height: 4pt)),
        text(fill: T.primary, size: hs(14pt), weight: "bold", style: "italic")[#t])
      #v(-5.6pt) // title-to-rule as the running header
      #line(length: 100%, stroke: 0.5pt + T.accent.lighten(12%))]
  } else if panel {
    // a solid colour "chip", sized to the text
    block(breakable: false, sticky: true)[
      #box(fill: T.primary, inset: (x: 10pt, y: 5pt), radius: 4pt)[
        #text(fill: white, size: hs(14pt), weight: "bold")[#t]]]
  } else if modern {
    block(width: 100%, breakable: false, sticky: true, radius: 4pt, fill: T.act.fill, stroke: (left: 5pt + T.accent), inset: (x: 11pt, y: 8pt))[
      #text(fill: T.primary, size: hs(14pt), weight: "bold")[#t]]
  } else if syllabus {
    // clean solid banner — no left accent stripe
    block(width: 100%, breakable: false, sticky: true, radius: 3pt, fill: T.primary, inset: (x: 12pt, y: 8pt))[
      #text(fill: white, size: hs(14pt), weight: "bold")[#t]]
  } else {
    block(width: 100%, breakable: false, sticky: true, clip: true, radius: 3pt, stroke: (left: 5pt + T.accent), fill: T.primary, inset: (x: 11pt, y: 8pt))[
      #text(fill: white, size: hs(14pt), weight: "bold")[#t]]
  }
  v(5pt)
}
#let head(t, al: none, black: false, col: none) = {
  if serieslike { v(13pt, weak: true) } else { v(5pt) }
  let body = if serieslike {
    // activities/exercises in teal, other bold sub-subheads in ink (like the ref);
    // sticky so the heading stays with the content that follows it. `black` forces the
    // accent-coloured activity/exercise heads to ink; `col` overrides the fill outright
    // (used to give TOPIC/SUB-TOPIC heads a specific blend colour per book).
    let u = upper(t)
    let isact = (u.starts-with("ACTIVITY") or u.starts-with("EXERCISE") or u.starts-with("TASK") or u.starts-with("PROJECT") or u.starts-with("DISCUSSION")) and not black
    block(breakable: false, sticky: true)[#text(fill: if col != none { rgb("#" + col) } else if isact { T.primary } else { T.ink }, size: hs(14pt), weight: "bold")[#t]]
  } else if literary {
    block(breakable: false)[#text(fill: T.primary, size: hs(13pt), weight: "bold", style: "italic")[#t]]
  } else if panel {
    block(breakable: false)[
      #grid(columns: (7pt, auto), column-gutter: 7pt, align: (horizon, horizon),
        rect(fill: T.accent, width: 7pt, height: 7pt, radius: 1pt),
        text(fill: T.primary, size: hs(13pt), weight: "bold")[#t])]
  } else if modern {
    block(breakable: false)[
      #text(fill: T.primary, size: hs(13pt), weight: "bold")[#t]
      #v(1pt)
      #line(length: 38pt, stroke: 2pt + T.accent)]
  } else if syllabus {
    // plain bold heading — NO vertical accent bar (the reference has none)
    block(breakable: false)[#text(fill: T.ink, size: hs(13pt), weight: "bold")[#t]]
  } else {
    block(breakable: false)[
      #grid(columns: (4pt, auto), column-gutter: 7pt,
        rect(fill: T.primary2, width: 4pt, height: 14pt, radius: 1pt),
        text(fill: T.primary, size: hs(13pt), weight: "bold")[#t])]
  }
  // A heading must never strand at the foot of a page with a line or two of its
  // section beneath it — "Exploring Muslim Teachings on Division and Hatred" opened
  // three lines from the bottom of a page, which reads as a heading belonging to
  // nothing. `sticky` alone does not catch that: it only stops a heading being the
  // very LAST thing on a page, and three lines of the section did fit. Typst has no
  // orphan control, so the heading RESERVES the height of about four body lines
  // inside its own unbreakable block — when that much room is not left, the whole
  // heading moves to the next page and opens its section there — and the reservation
  // is handed straight back below, so a heading with room to spare sits exactly where
  // it always did and no existing page changes.
  let keep = 27mm
  // `sticky` belongs on THIS block, not on the one inside `body`: the flow sees `kept`,
  // so a sticky set further in never reached it and headings still ended pages alone —
  // fifteen of them in the Grade 1 CTS Teacher's Guide, "LET'S TALK AND LEARN" as the
  // last line of printed page 122 among them. The reservation below does not catch that
  // case on its own: this heading fits, and it is the NEXT heading — reserving its own
  // 27mm — that cannot, so it leaves and this one stays behind.
  let kept = block(breakable: false, sticky: true)[#body #v(keep)]
  // a heading the author asked to centre (e.g. a reading passage / picture title)
  if al == "center" { std.align(center)[#kept] } else { kept }
  v(2pt - keep)
}
// A label heads what follows it, so it is `sticky` like every heading: "END OF TOPIC
// ASSESSMENT" ended a page of the Hospitality Management Form 3 TG with its
// "SUGGESTED RESPONSES" and answers overleaf.
#let lbl(t, col: none) = { v(2pt); let c = if col != none { rgb("#" + col) } else { none }; block(sticky: true, breakable: false)[#if serieslike { text(weight: "bold", size: fs(10pt), fill: if c != none { c } else { iaccent }, tracking: 0.5pt)[#upper(t)] } else { text(weight: "bold", size: fs(12pt), fill: if c != none { c } else { T.primary2 })[#t] }]; v(1pt) }

// ---- boxes ---------------------------------------------------------------
// modern:   light fill + thick accent LEFT stripe.
// classic:  full thin border, title inline.
// literary: a coloured HEADER BAR with the title, body on a light tint.
// Callout boxes are BREAKABLE by default: a long box (a Learning Activity, an
// end-of-topic assessment, an exercise…) flows across a page boundary instead of
// overflowing the bottom margin (which clips/jumbles the text). Pass
// `breakable: false` only for a short box that must stay whole.
// `tsize`: an explicit title size for this one box (activityTitleSize below); none keeps
// each style's own size.
#let titledbox(title, kind, content, breakable: true, tsize: none) = {
  let ts(x) = if tsize != none { tsize } else { hs(x) }
  // Headings/box titles are conventionally never hyphenated in print — a long
  // word wrapping mid-title (e.g. "ACAP-PELLA") reads as broken even though the
  // break itself is a valid hyphenation point, since a reader expects a title's
  // words to stay whole. Disable it here once rather than per style branch below.
  // Titles are also never JUSTIFIED: the document body defaults to justify:true,
  // but a short, wrapped, all-caps title (e.g. "LEARNING ACTIVITY 1: WRITING
  // MUSIC.  REFER TO FORM 4 LEARNER'S BOOK PAGE 70.") has so few spaces per line
  // that justification stretches them into visibly uneven gaps — worst on the
  // line with the fewest words. Headings are conventionally left-ragged in print.
  let title = { set par(justify: false); text(hyphenate: false)[#title] }
  if boxstyle == "labcard" {
    // Chemistry callout: a clean rounded card. A solid full-width title band in the
    // kind colour caps the card (white title); the body sits on a light tint below.
    // No side stripe, no motif — quiet and professional.
    block(width: 100%, breakable: breakable, radius: 6pt, clip: true,
          stroke: 0.8pt + kind.border.transparentize(35%))[
      #block(width: 100%, sticky: true, fill: kind.border, inset: (x: 14pt, y: 8pt), below: 0pt)[
        #text(fill: white, weight: "bold", size: ts(12.5pt), tracking: 0.3pt)[#title]]
      #block(width: 100%, breakable: breakable, fill: kind.fill, inset: (x: 14pt, y: 12pt))[#content]]
  } else if serieslike {
    // a light tinted panel with a coloured left stripe (used for any residual
    // boxed content / key points / reference tables in the flowing series layout)
    block(width: 100%, breakable: breakable, radius: 4pt, fill: kind.fill, stroke: (left: 4pt + kind.border), inset: (x: 11pt, y: 9pt))[
      #block(width: 100%, sticky: true, below: 7pt)[#text(fill: kind.title, weight: "bold", size: ts(14pt))[#title]]
      #content]
  } else if panel {
    // filled panel (no border) with a thick accent rule under the title
    block(width: 100%, breakable: breakable, radius: 4pt, fill: kind.fill, inset: (x: 11pt, y: 9pt))[
      #text(fill: kind.title, weight: "bold", size: ts(13pt))[#title]
      #v(4pt)
      #line(length: 100%, stroke: 2pt + kind.border)
      #v(5pt)
      #content]
  } else if literary {
    block(width: 100%, breakable: breakable, radius: 2pt, clip: true, stroke: 0.7pt + kind.border)[
      // sticky: the title band must never be the last thing on a page. Without it the
      // band broke away from its own body — "ACTIVITY 1: Discussing different functions
      // of Literature" sat alone at the foot of one page of the Literature in English
      // Form 1 Learner's Book while the box opened headless on the next, so that one
      // activity read quite unlike every other activity in the book. The labcard and
      // serieslike variants above already mark their title band this way; the literary
      // variant was simply missing it.
      #block(width: 100%, sticky: true, fill: kind.border, inset: (x: 11pt, y: 5pt))[
        #text(fill: white, weight: "bold", size: ts(13pt))[#title]]
      #block(width: 100%, breakable: breakable, fill: kind.fill, inset: (x: 11pt, y: 9pt))[#content]]
  } else if modern {
    block(width: 100%, breakable: breakable, radius: 4pt, fill: kind.fill, stroke: (left: 4pt + kind.border), inset: (x: 11pt, y: 9pt))[
      #text(fill: kind.title, weight: "bold", size: ts(13pt))[#title]
      #v(3pt)
      #content]
  } else {
    block(width: 100%, breakable: breakable, radius: 3pt, stroke: 0.9pt + kind.border, fill: kind.fill, inset: (x: 10pt, y: 8pt))[
      #text(fill: kind.title, weight: "bold", size: ts(13pt))[#title]
      #v(3pt)
      #content]
  }
  v(4pt)
}
// ---- figures (defined early; the boxes reuse them) -----------------------
// Single image. Landscape: width scaled from natural px (small stay small).
// Tall/portrait (detected from the real image aspect): capped by HEIGHT so one
// picture can't fill the whole page.
// ---- figure/table markers, so a List of Figures can report the REAL page ----
// A manuscript's List of Figures carries the page numbers the author's Word document
// happened to have, and those are never the typeset book's: the Geography Form 2
// Learner's Book listed Figure 5 on 19 when it prints on 21, and every entry after it
// was out by a similar drift. A list of figures that sends a reader to the wrong page
// is worse than no list, so the numbers are derived rather than copied. Every caption
// that names itself "Figure N" / "Table N" drops an invisible, addressable marker on
// the page it lands on, and each list entry looks its own number up. The manuscript's
// number survives only as the fallback for a figure that has no caption to find.
#let capnum(t) = {
  // "Fig 3" / "Fig. 3" is the same label as "Figure 3" (Geography Form 1 LB)
  // A Teacher's Guide numbers its own figures with a prefix and may use a letter or roman
  // part — "Figure TG 3.1.1", "Figure TG I.1", "Table TG A.8" (ICT Form 3 TG): without
  // them no caption left a label and every List of Figures line printed the Word page.
  let m = str(t).matches(regex("^\\s*(Figure|Fig\\.?|Table)\\s+((?:[A-Z]{2,3}\\s+)?(?:[0-9]+(?:\\.[0-9]+)*|[A-Z]{1,4}(?:\\.[0-9]+)+))"))
  if m.len() > 0 {
    let kind = if lower(m.first().captures.at(0)).starts-with("fig") { "figure" } else { "table" }
    (kind, m.first().captures.at(1).replace(" ", "-"))
  } else { none }
}
#let capmark(t) = {
  let k = capnum(t)
  if k != none [#metadata(none)#label(k.at(0) + "-" + k.at(1))]
}
// capmark for a TABLE caption met as a box paragraph or an exercise lead-in: only a real
// caption — "Table N:" with its colon straight after the number — never prose that
// merely mentions a table ("Table 3 shows…"), which would claim the label first.
#let tblmark(t) = {
  // An empty paragraph inside a box arrives as `none` (Typst's `().join("")`), and
  // str(none) stopped the whole compile (Literature in English Form 5 LB).
  if t == none { return }
  let s = str(t).trim()
  if s.match(regex("^Table\\s+(?:[A-Z]{2,3}\\s+)?(?:[0-9]+(?:\\.[0-9]+)*|[A-Z]{1,4}(?:\\.[0-9]+)+)\\s*:")) != none { capmark(s) }
}
#let figimg(pathstr, wpx, tall, cap, sticky: false, hmm: 0) = {
  v(2pt)
  let img = if hmm > 0 {
    // author asked to enlarge/fit: force an explicit on-page height (mm)
    image(pathstr, height: hmm * 1mm)
  } else if tall {
    image(pathstr, height: 95mm)
  } else {
    // Keep illustrations large enough to read (accessibility): a generous floor
    // so small source diagrams aren't shrunk, and reach full width sooner.
    let f = if wpx <= 0 { 0.85 } else { calc.max(0.55, calc.min(1.0, wpx / 480)) }
    image(pathstr, width: f * 100%)
  }
  // `sticky` keeps the picture on the same page as the heading/title that follows it.
  align(center)[#block(breakable: false, sticky: sticky)[
    #img
    #if cap != none [ #v(2pt) #capmark(cap)#text(size: fs(8.5pt), style: "italic", weight: capw, fill: rgb("#444"))[#cap] ]
  ]]
  v(3pt)
}
// Side-by-side images, aspect preserved (no stretching), one caption each.
// 2-3 images: a UNIFORM height so they line up and their labels align.
// More than that (a gallery): proportional widths that always fit the page.
#let imagerow(imgs) = {
  v(3pt)
  if imgs.len() <= 3 {
    // an author "enlarge to fit" request sets hmm on the row's images; the largest
    // wins as the uniform row height so the pictures still line up.
    let hmax = imgs.fold(0, (a, im) => calc.max(a, im.at("hmm", default: 0)))
    let h = if hmax > 0 { hmax * 1mm } else if imgs.len() == 2 { 41mm } else if imgs.len() == 3 { 32mm } else { 44mm }
    let row = block(breakable: false)[
      #grid(columns: imgs.map(_ => auto), column-gutter: 10pt, align: top + center,
        ..imgs.map(im => block(width: auto)[
          #image(im.at("file"), height: h)
          #if im.at("cap") != none [ #v(2pt) #capmark(im.at("cap"))#text(size: fs(8pt), style: "italic", weight: capw, fill: rgb("#444"))[#im.at("cap")] ]
        ]))]
    // At a uniform height, two landscape images (e.g. side-by-side formula
    // images) can be wider than the text block and bleed off the margins. If the
    // natural row is too wide, scale it down uniformly so it always fits.
    layout(size => {
      let m = measure(row)
      if m.width > size.width and m.width > 0pt {
        let f = size.width / m.width
        align(center)[#scale(x: f * 100%, y: f * 100%, reflow: true, origin: top + center)[#row]]
      } else {
        align(center)[#row]
      }
    })
  } else {
    let total = imgs.fold(0.0, (a, im) => a + im.at("w")); if total <= 0 { total = imgs.len() }
    block(width: 100%, breakable: false)[
      #grid(columns: imgs.map(im => (im.at("w") / total) * 1fr), column-gutter: 6pt, align: top + center,
        ..imgs.map(im => [
          #image(im.at("file"), width: 100%)
          #if im.at("cap") != none [ #v(2pt) #capmark(im.at("cap"))#text(size: fs(7.5pt), style: "italic", weight: capw, fill: rgb("#444"))[#im.at("cap")] ]
        ]))]
  }
  v(5pt)
}
#let figcaption(t) = { align(center)[#capmark(t)#text(size: fs(8.5pt), style: "italic", weight: capw, fill: rgb("#444"))[#t]]; v(5pt) }

// ---- a List of Figures / List of Tables entry: a bold "Figure N"/"Table N"
// label + caption on the left, a dotted leader, and a right-aligned page number
// — styled like the table of contents, not like a centred caption. ----
// `pgno`, not `page` — the parameter would shadow Typst's own `page` element and break
// the `counter(page)` lookup below.
#let loentry(num, title, pgno) = block(above: 0.86em, below: 0pt, width: 100%)[
  // match the book's body: 12pt text, the same leading and inter-paragraph gap
  #set text(size: fs(12pt))
  #set par(leading: 0.66em)
  #grid(columns: (1fr, auto), gutter: 6pt, align: (left + top, right + top),
    [#if num != "" [#text(weight: "bold", fill: T.primary)[#num]#if title != "" [: ]]#title],
    [#context {
      let k = capnum(num)
      let hits = if k != none { query(label(k.at(0) + "-" + k.at(1))) } else { () }
      // In the page's own numbering: a figure in the front matter is on page "xvii", and
      // its bare counter value printed "19" (ICT Form 3 TG, Figure TG I.1).
      if hits.len() > 0 {
        let loc = hits.first().location()
        let pat = loc.page-numbering()
        if pat != none [#numbering(pat, ..counter(page).at(loc))] else [#counter(page).at(loc).first()]
      } else [#pgno]
    }])
]

// ---- data table (rich cells: each cell is (text, img)) -------------------
// A table drawn AS A SPREADSHEET: lettered columns across the top, numbered rows down
// the side, the way the same cells look in Excel or Calc. An ICT exercise that tells a
// learner to "draw the table as it would appear in a spreadsheet" and then asks for
// "the formula that would calculate the Total Estimated Expenditure" is asking about
// cell references — B7, =SUM(B2:B6) — so without the row and column headers the
// question cannot be answered from the page. The headers are the content here, not
// decoration. Which tables get this is decided from the exercise's own words (see
// markSpreadsheetTables in typeset-docx.js), never per book.
#let sheetgrid(rows) = if rows.len() > 0 and rows.at(0).len() > 0 {
  let ncol = rows.at(0).len()
  let letters = ("A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "K", "L")
  let headfill = luma(226)
  // a spreadsheet right-aligns a number and left-aligns text; keeping that makes the
  // money column read as a money column, exactly as it would on screen
  let isnum(s) = { let t = s.trim().replace(",", ""); t != "" and t.matches(regex("^[0-9]+(\.[0-9]+)?$")).len() > 0 }
  v(4pt)
  set text(size: 11pt)
  set par(justify: false)
  // A spreadsheet of a screenful or less is one picture: left breakable, the ICT Form 2
  // TG's budget sheet put its A | B letter row alone at a page foot and the cells overleaf.
  block(breakable: rows.len() > 15, width: 100%, align(center, table(
    columns: (9mm,) + (auto,) * ncol,
    stroke: 0.5pt + luma(150),
    inset: (x: 7pt, y: 5pt),
    table.cell(fill: headfill)[],
    ..letters.slice(0, ncol).map(l => table.cell(fill: headfill, align: center)[
      #text(weight: "bold", fill: luma(60))[#l]]),
    ..rows.enumerate().map(((i, r)) => (
      table.cell(fill: headfill, align: center)[#text(weight: "bold", fill: luma(60))[#(i + 1)]],
      ..r.map(c => table.cell(align: if isnum(c.text) { right } else { left })[#c.text]),
    )).flatten(),
  )))
  v(4pt)
}
#let dtable(rows, noHeader: false, sheet: false, forceHeader: false) = if sheet { sheetgrid(rows) } else if rows.len() > 0 and rows.at(0).len() > 0 {
  v(2pt)
  // table text matches the body size (12pt) for readability; very wide tables
  // (5+ columns) step down so they still fit the page width. A theme may set a larger
  // `tableSize` (e.g. big, easy-to-read tables in a lower-primary book).
  // A theme-set `tableSize` (lower-primary books read at 16pt, per CDC) applies to
  // every table, stepping down a little on wide grids so the columns stay usable.
  // Without one, keep the historical default so other books are unchanged.
  set text(size: {
    let ncol = rows.at(0).len()
    let ts = T.at("tableSize", default: none)
    if ts != none {
      // Step down only when the CONTENT is actually wide. Column count alone is a
      // poor signal in a lower-primary book: letter strips ("s | ss | se | c | ce")
      // and word-search grids have many columns but one or two characters per cell,
      // and shrinking those made them smaller than the body text around them. Use
      // the widest cell instead, so only genuinely text-heavy grids step down.
      let widest = 0
      for r in rows { for c in r { let l = c.text.len(); if l > widest { widest = l } } }
      if ncol >= 6 and widest >= 6 { ts * 0.66 }
      else if widest >= 24 and ncol >= 5 { ts * 0.78 }
      else if widest >= 12 and ncol >= 5 { ts * 0.85 }
      else { ts }
    } else if ncol >= 6 { 9.5pt } else if ncol >= 5 { 10pt } else { 12pt }
  })
  // Table cells are NEVER justified — they are set ragged-right at every width, so
  // there is no column-count threshold here any more. A table column is a narrow
  // measure: roughly 47mm split three ways, 35mm four ways, 26mm six ways, and even a
  // 2-column grid can hand a column ~55mm, because dtable sizes columns to their
  // CONTENT rather than splitting the measure evenly. Justifying a column that narrow
  // forces a hyphen into almost every line just to reach the measure — "Transac-tion
  // steps", "Recipi-ent", "demon-strated" down a whole assessment rubric;
  // "Traditional out-door cooking" across a comparison grid; "cont-/amination" in a
  // two-column one — and stretches whatever word gaps survive. That is what made the
  // ICT Form 2 rubrics and the Food & Nutrition tables read as a wall of broken
  // words. Ragged-right keeps whole words on most lines at every one of those
  // widths, which is why the rule is unconditional: the syllabus matrix (ragged from
  // the start) and every other book now follow the same one.
  //
  // A cell whose text never wraps is unaffected either way — justification only ever
  // stretches a line that is not the last of its paragraph — so short data grids
  // ("Chanda | 101 | 14 | 977000001") render identically.
  //
  // Hyphenation STAYS ON: turning it off overflowed the cells outright — "Not
  // demonstrated 0" clipped to "Not demo" and the last column's text ran over its
  // neighbour's, because a ~22mm column cannot hold "demonstrated" or
  // "understanding" whole. Dropping the justification is what actually helps.
  set par(justify: false)
  // …but hyphenation being ON is not the same as it being CHEAP. doc() prices a
  // hyphen at 300%, a figure measured against BODY prose, where a break costs the
  // reader little. A table cell is a different measure: the column is a few
  // centimetres wide, so the line-breaker reaches for a hyphen constantly, and what
  // it breaks is mostly proper nouns and column headings — "Bwem-bya", "Mweemba
  // Wholesal-ers", "Classifica-tion", "Credit Ac-count" in the Accounting Form 2
  // Teacher's Guide, whose ledger tables are columns of Zambian trader names. A
  // broken name reads as a different name, and print convention does not break
  // proper nouns at all.
  //
  // Raising the price rather than forbidding the break keeps the escape hatch the
  // comment above was written for: a word still breaks where the alternative is an
  // overfull line, so "demonstrated" in a ~22mm rubric column behaves exactly as
  // before, but nothing breaks merely to tidy a line that would have wrapped
  // perfectly well. Set here, inside dtable(), so body prose keeps its own measured
  // 300% untouched.
  //
  // The figure is deliberately an order of magnitude past "expensive" — at 2000% the
  // breaker still bought "Capital re-ceipt" and "in-troduced" in a 30mm column, and
  // only at this price does a cell break a word solely when leaving it whole would
  // overflow. The one survivor on that page is "Classifi-cation" in a ~22mm heading,
  // which is the escape hatch doing its job, not a failure of it.
  set text(costs: (hyphenation: 100000%))
  // Is a cell completely empty? Such cells appear in "Complete the table" / "Fill
  // in the table" grids the learner writes into. When many body cells are empty
  // the table is a FILL-IN table — give every empty cell a minimum writing height
  // so it isn't a thin collapsed line dwarfed by the text-filled tables.
  let isempty(c) = c.imgs.len() == 0 and c.at("seg", default: ()).len() == 0 and c.text == ""
  let bodycells = rows.slice(calc.min(1, rows.len())).map(r => r).flatten()
  let emptyn = bodycells.filter(isempty).len()
  let fillin = emptyn >= 2 and emptyn * 2 >= bodycells.len()
  // A cell may hold text AND image(s) — render both (text first, then images),
  // so nothing is dropped.
  let cell(c) = {
    let cs = c.at("colsum", default: none)
    let sg = c.at("seg", default: ())
    let subs = c.at("subs", default: ())
    if cs != none {
      // column arithmetic stacked inside this cell (e.g. a regrouping worksheet)
      colsum(cs.rows, cs.answer, size: fs(13pt))
    } else if sg.len() > 0 {
      // rich cell (holds an equation): render the segments (with real math)
      // A cell that LISTS its items — a bullet or a number typed at the head of each
      // line — hangs every line under its own text instead of letting it wrap back
      // under the marker. See cellsegs(); the rule is the one listitem() and para()
      // already follow, so a list reads the same inside a table as outside one.
      if cellmarked(sg) { cellsegs(sg) } else { segs(sg) }
    } else if c.text != "" {
      // honour line breaks: a cell may list several items on separate lines
      // A plain cell that lists its items takes the same hanging marker column as a
      // rich one; it forgoes nohyphcell()'s brand-name guard, which only ever matters
      // for a camel-cased product name and never for a list of short descriptors.
      let lns = c.text.split("\n")
      if lns.any(ln => ln.match(CELL_MARK) != none) {
        let ss = ()
        for (i, ln) in lns.enumerate() {
          if i > 0 { ss.push((t: "\n", b: false, it: false, c: none)) }
          ss.push((t: ln, b: false, it: false, c: none))
        }
        cellsegs(ss)
      } else {
        for (i, ln) in lns.enumerate() { if i > 0 { linebreak() }; nohyphcell(ln) }
      }
    } else if fillin and subs.len() == 0 {
      // reserve room for the learner to write into an empty fill-in cell
      box(width: 100%, height: 12pt)[]
    }
    for (i, im) in c.imgs.enumerate() {
      if c.text != "" or i > 0 { v(2pt) }
      align(center)[#image(im.file, width: 100%, height: 22mm, fit: "contain")]
    }
    // a nested table (table-inside-a-table): render it as a real sub-table grid
    // rather than flattening it to text
    for (i, sub) in subs.enumerate() {
      if c.text != "" or c.imgs.len() > 0 or i > 0 { v(3pt) }
      dtable(sub)
    }
  }
  let iy = if fillin { 8pt } else { 4pt }
  let ix = if rows.at(0).len() >= 6 { 3.5pt } else { 6pt }
  // A first row is only treated as a coloured HEADER when it looks like one:
  // every cell is short, single-line, imageless label text. A table whose first
  // row already carries data (long descriptors, line breaks, images) has NO
  // header and is rendered entirely as body rows (no purple banner).
  // A cell that carries a `seg` is normally excluded (its formatting would be
  // lost if flattened to the plain `c.text` the header band renders with) —
  // but almost every header cell in a real manuscript is simply BOLD, and the
  // importer now attaches a `seg` to any styled cell (not just genuinely rich
  // ones like equations), so this used to reject nearly every bold header row
  // outright. A cell whose `seg` is a single non-math run carries no styling
  // beyond what the forced-bold header band already applies, so it's still a
  // plain label for this purpose.
  let plainHeaderCell(c) = {
    let sg = c.at("seg", default: ())
    sg.len() == 0 or (sg.len() == 1 and not sg.at(0).at("m", default: false))
  }
  // A table of ONE row has no body for that row to head, so it is not a header: it is a
  // strip of content in its own right. Both tables in the Grade 1 CTS Learner's Book are
  // word banks — a single row holding the words that fill the blanks in the exercise
  // underneath ("Accidents | Turn") — and each was painted as a full-width header band,
  // reading as the title of a table that never arrived and burying the fact that those
  // two words were the answers on offer. Require a second row before treating the first
  // as a header.
  // `forceHeader`: the table's source says row 0 is its header (an override-built exercise table)
  let hdr = (forceHeader and rows.len() > 1) or rows.len() > 1 and (not noHeader) and rows.at(0).all(c =>
    c.imgs.len() == 0 and plainHeaderCell(c)
    and not c.text.contains("\n") and c.text.len() <= 40 and c.text != "")
  let hasimg = rows.any(r => r.any(c => c.imgs.len() > 0))
  // Content-proportional column widths (all `fr`, so a table that breaks across pages
  // keeps consistent columns). Each column's weight is its fullest cell's length,
  // capped at 45 (so an ordinary all-text table stays ~equal), but floored so the
  // column is always wide enough for the LONGEST WORD in its header — otherwise a short
  // single-word header ("Stage") can't wrap and overflows into the next column, while a
  // paragraph column still gets the room it needs. Fill-in write-in grids keep their
  // empty columns roomy.
  let ncols = rows.at(0).len()
  let colsumlen(c) = { let cs = c.at("colsum", default: none); if cs == none { 0 } else { let m = 0; for r in cs.rows { if r.len() > m { m = r.len() } }; for a in cs.answer { if a.len() > m { m = a.len() } }; m * 3 + 12 } }
  // Only MATH segments get an extra width bonus: their Typst source length is a
  // poor proxy for rendered width, unlike plain bold/italic text where c.text's
  // own length already tracks the rendered width closely enough. Counting every
  // seg (the old behaviour) inflated any merely-bold cell — including a short
  // "Week"/"Topic" header label — enough to defeat narrowNum's auto-width test
  // below, squeezing a numbering column so far that its header word overflowed
  // into its neighbour.
  let celllen(c) = c.text.len() + c.at("seg", default: ()).filter(s => s.at("m", default: false)).len() * 6 + c.imgs.len() * 30 + colsumlen(c)
  let bigcontent = rows.any(r => r.any(c => celllen(c) >= 100))
  let collen(ci) = { let m = 0; for r in rows { let l = celllen(r.at(ci)); if l > m { m = l } }; m }
  // The longest UNBREAKABLE word anywhere in a column (header OR body). A column
  // must be at least wide enough for this word or it overflows into its neighbour
  // (e.g. a short "Class" header whose body holds "Amphibians"/"Mammals"). Relative
  // `fr` weight alone can't guarantee that, so we raise the column's floor to it.
  let longword(s) = s.split(regex("\s+")).fold(0, (a, w) => calc.max(a, w.len()))
  let colword(ci) = { let m = 0; for r in rows { let l = longword(r.at(ci).text); if l > m { m = l } }; m }
  // The longest word in a column that nohyphcell() renders UNHYPHENATABLE (a brand
  // name like PowerISO). For every other word the floor above is only a preference —
  // hyphenation can always rescue a column that ends up a little too narrow — but
  // one of these has to fit whole or it breaks at its capital (or, before the
  // zero-width space, spilled into the next cell). The `* 2` proxy is calibrated for
  // a word that may hyphenate and is about a third short of the real rendered width,
  // so these get a bigger multiplier, capped so one long name cannot starve the rest
  // of the table. Columns with no such word are untouched, which keeps every table
  // in every other book laid out exactly as before.
  let camelword(ci) = { let m = 0; for r in rows { for w in r.at(ci).text.split(regex("\s+")) { if w.find(camelRe) != none and w.len() > m { m = w.len() } } }; m }
  let colweight(ci) = {
    let floor = calc.max(6, colword(ci) * 2)   // fit the column's longest (unbreakable) word
    let cwl = camelword(ci)
    let floor = if cwl > 0 { calc.max(floor, calc.min(30, cwl * 3.2)) } else { floor }
    let bodyEmpty = rows.slice(calc.min(1, rows.len())).all(r => celllen(r.at(ci)) == 0)
    if fillin and not bigcontent {
      if bodyEmpty { calc.max(20, floor) } else { calc.max(floor, calc.min(collen(ci), 45)) }
    } else if bodyEmpty and rows.len() >= 2 and T.at("writingColumns", default: false) {
      // a column left EMPTY for the learner to write in ("Response") inside a table
      // that is otherwise filled: by content it is sized to its header word alone and
      // squeezed until even that breaks ("Re-sponse", Hospitality Management Form 3 LB
      // p. 41). Give it writing room. Opt-in (`writingColumns`) so proofread books keep
      // their tables as they are.
      calc.max(24, floor)
    } else { calc.max(floor, calc.min(collen(ci), 45)) }
  }
  // A genuine numbering/serial column ("S/N", "No.", "#") has a short header AND
  // trivially short body cells (a digit or two). Given proportional `fr` weight it
  // gets starved next to a content-heavy column and its header wraps ("S/" over "N").
  // Size such a column to its content with `auto` instead — it stays narrow and
  // consistent across page breaks (unlike content columns, where auto misbehaves).
  // Requires real BODY rows: a serial column only exists in a data table. Without
  // this guard a single-row label strip ("Tree | lady | coin | meat | monkey | boy")
  // had every short cell sized `auto`, leaving the one longer cell as the only `1fr`
  // column — so it soaked up all the remaining width and the strip looked lopsided.
  // A serial column's body is genuinely NUMERIC (1, 2, 3 …). Requiring numeric body
  // stops this from misfiring on a peer word-list column that merely happens to hold
  // short words (e.g. the "ay | a-e" columns of a phonics "ai | a | ay | a-e" grid,
  // whose 4-letter words are one letter shorter than the neighbouring columns' — that
  // is not a serial column and must not collapse to `auto`).
  let isnum(s) = { let t = s.trim(); t != "" and t.matches(regex("^[0-9]+$")).len() > 0 }
  // The ≤4 length test is on the BODY cells: counting the header too threw out a
  // five-letter "Marks" over 1-2 digit marks, which then got a share of the width too
  // thin for the bold word and printed over the next column's header (ICT Form 3 TG's
  // marking guides). The header has its own ≤5 limit.
  let bodylen(ci) = { let m = 0; for r in rows.slice(1) { let l = celllen(r.at(ci)); if l > m { m = l } }; m }
  // The header may be one word of up to ten letters: `auto` always fits its header, and a
  // column of years headed "Adopted" otherwise fell back to a thin `fr` share and its
  // header word ran out of the cell (Civic Education Form 4 LB, Table 4).
  let hdr1(ci) = { let h = rows.at(0).at(ci).text.trim(); h.len() <= 5 or (h.len() <= 10 and not h.contains(" ")) }
  let narrowNum(ci) = rows.len() >= 2 and not fillin and hdr1(ci) and bodylen(ci) <= 4 and rows.slice(1).all(r => { let t = r.at(ci).text.trim(); t == "" or isnum(t) }) and rows.slice(1).any(r => isnum(r.at(ci).text))
  // A "word grid" — every cell a single short token (phonics spelling-choice tables
  // like "ai | a | ay | a-e" with one word per cell) — reads as lopsided under content-
  // proportional widths when one column's longest word is a letter longer than another's.
  // The author wants these uniform ("make them even/uniform"), so give every column
  // equal width. Excludes fill-in grids (empty cells), image tables, and any multi-word
  // cell (a real data table keeps its proportional widths).
  let uniformgrid = not fillin and not hasimg and ncols >= 2 and rows.all(r => r.all(c =>
    c.text != "" and not c.text.contains(" ") and c.text.len() <= 10
    and c.at("seg", default: ()).len() == 0 and c.imgs.len() == 0))
  // A COMPACT VALUE column: every body cell a short two-or-three-word value that is
  // meant to be read as one token — a date ("Nov 2", "Dec 10"), a code, a short
  // amount. `narrowNum` already rescues the digits-only case; this is the same defect
  // one step along, where the value carries a space and so CAN be broken, and gets
  // broken as soon as the column sits next to a paragraph column.
  //
  // Content-proportional `fr` weights are relative, so the same date column is wide
  // enough beside two columns and too narrow beside three: in the Accounting Form 2
  // Teacher's Guide, EXERCISE 1's source-document table printed "Dec 1"…"Dec 15" each
  // on one line while the books-of-prime-entry table directly above it — same dates,
  // one more column — broke every one of them over two lines, doubling the height of
  // every row. The same element must not look different on two halves of one page, so
  // such a column is sized to its content instead of to a share of the width.
  //
  // Guarded tightly: real body rows, every body cell short, non-empty and single-line,
  // at least one of them actually breakable (a one-word column cannot wrap, so it has
  // nothing to fix and is left alone), and at least one column NOT compact — without
  // that last guard a table made only of short cells would have every column `auto`
  // and collapse to the left of the page instead of filling the measure.
  let compactCol(ci) = (rows.len() >= 2 and not fillin and not hasimg
    and rows.at(0).at(ci).text.len() <= 12
    and rows.slice(1).all(r => { let t = r.at(ci).text.trim()
      t != "" and t.len() <= T.at("compactLen", default: 10) and not t.contains("\n") and r.at(ci).imgs.len() == 0 })
    and rows.slice(1).any(r => r.at(ci).text.trim().contains(" ")))
  let anyWide = range(ncols).any(ci => not compactCol(ci) and not narrowNum(ci))
  // An ASSESSMENT RUBRIC (header: Criterion | Excellent | Good | Developing | Beginning |
  // Not demonstrated) recurs dozens of times in a Teacher's Guide, and content-sized
  // columns gave each copy its own widths — so the same header broke "Devel-", "Begin-",
  // "Not demon-" in one table and whole in the next (ICT Form 2 TG: 68 rubrics, five
  // header layouts). Opt-in `uniformRubrics` gives every rubric one column split: criterion and top band a
  // little wider (their cells hold the longest descriptors), the other bands equal.
  let isrubric = T.at("uniformRubrics", default: false) and ncols >= 4 and rows.len() >= 2 and (
    lower(rows.at(0).at(0).text.trim()).starts-with("criteri") and
    rows.at(0).slice(1).all(c => lower(c.text.trim()).find(regex("^(excellent|very good|good|fair|satisfactory|developing|beginning|emerging|not|poor|needs)")) != none))
  // Column weights a book's sidecar set for this one table (`tableWidths`), carried on
  // its first cell so every route into dtable (body, box row, exercise part) has them.
  let given = rows.at(0).at(0).at("colw", default: none)
  let cols = if given != none and given.len() == ncols { given.map(w => w * 1fr) } else if isrubric { (1.1fr, 1.2fr) + range(ncols - 2).map(_ => 1fr) } else if uniformgrid { range(ncols).map(_ => 1fr) } else { range(ncols).map(ci => if narrowNum(ci) or (anyWide and compactCol(ci)) { auto } else { colweight(ci) * 1fr }) }
  // ---- CDC SYLLABUS matrix look: a GREY header row that REPEATS on every page, a black
  // inner grid + thicker outer frame, no zebra, the TOPIC column bold, the activities
  // column bulleted, and the TOPIC/SUB-TOPIC row-span merge (empty left cells continue the
  // one above, so no line between them). Each non-empty topic also drops a hidden TOC entry.
  let syl = T.variant == "syllabus"
  let plainlabel(c) = {
    let t = c.at("text", default: "")
    if t == none { t = "" }
    if t != "" { t } else {
      let j = c.at("seg", default: ()).map(s => { let x = s.at("t", default: ""); if x == none { "" } else { x } }).join()
      if j == none { "" } else { j }
    }
  }
  // Strip a leading bullet/marker — the importer may KEEP the manuscript's list bullet in
  // a cell, and the matrix adds its own, so drop the source one to avoid a double bullet.
  let stripLead(s) = if s == none { "" } else { s.replace(regex("^\\s*[•▪◦●·‣∙\\-]+\\s*"), "") }
  let sylhdr = syl and (not noHeader) and rows.at(0).all(c =>
    c.imgs.len() == 0 and not plainlabel(c).contains("\n")
    and plainlabel(c).len() <= 44 and plainlabel(c).trim() != "")
  // The SUGGESTED/LEARNING ACTIVITIES column (ACT…VIT — tolerates the "ACTVITIES" typo).
  let actCol = if sylhdr { rows.at(0).position(c => upper(plainlabel(c)).contains(regex("ACT.?VIT"))) } else { none }
  let sylbullets(c) = {
    let sg = c.at("seg", default: ())
    let lines = ()
    if sg.len() > 0 {
      let cur = ()
      for s in sg {
        let parts = s.t.split("\n")
        for (i, p) in parts.enumerate() {
          if i > 0 { lines.push(cur); cur = () }
          if p != "" { cur.push((..s, t: p)) }
        }
      }
      lines.push(cur)
      lines = lines.filter(l => l.len() > 0)
    } else {
      lines = c.text.split("\n").filter(t => t.trim() != "")
    }
    let clean(l) = if type(l) == array { let m = l; if m.len() > 0 { m.at(0) = (..m.at(0), t: stripLead(m.at(0).t)) }; m } else { stripLead(l) }
    if lines.len() == 0 { cell(c) } else {
      grid(columns: (8pt, 1fr), column-gutter: 2pt, row-gutter: 4pt, align: (left + top, left + top),
        ..lines.map(l => { let cl = clean(l); (text[•], if type(cl) == array { segs(cl) } else { cl }) }).flatten())
    }
  }
  let isEmptyCell(x, y) = {
    if y < 1 or y >= rows.len() or x >= rows.at(y).len() { false }
    else {
      let c = rows.at(y).at(x)
      c.text.trim() == "" and c.at("seg", default: ()).len() == 0 and c.imgs.len() == 0
    }
  }
  let mergeTop(x, y) = x <= 1 and y >= 1 and isEmptyCell(x, y)
  let sylStroke = (x, y) => {
    let lastr = rows.len() - 1
    let lastc = rows.at(0).len() - 1
    (
      left: (if x == 0 { 1.3pt } else { 0.5pt }) + T.ink,
      right: (if x == lastc { 1.3pt } else { 0.5pt }) + T.ink,
      top: if y == 0 { 1.3pt + T.ink } else if mergeTop(x, y) { none } else { 0.5pt + T.ink },
      bottom: if y == lastr { 1.3pt + T.ink } else if mergeTop(x, y + 1) { none } else { 0.5pt + T.ink },
    )
  }
  let topicNum(row) = {
    let st = if row.len() > 1 { let x = row.at(1).at("text", default: ""); if x == none { "" } else { x } } else { "" }
    let m = st.match(regex("^\\s*(\\d+)\\.(\\d+)"))
    if m != none { m.captures.at(0) + "." + m.captures.at(1) } else { "" }
  }
  // Render a cell that STARTS with a number ("1.1.4.1 …", "1. …") as a HANGING item: the
  // number in its own column, the wrapped text ALIGNED under itself (not under the number),
  // with a clear gap after the number. Preserves the cell's rich formatting (segs).
  let numcell(c) = {
    let ct = plainlabel(c)
    let m = ct.match(regex("^(\\d+(?:\\.\\d+)*\\.?)\\s+"))
    if m == none { cell(c) } else {
      let num = m.captures.at(0)
      let cut = m.text.len()
      let sg = c.at("seg", default: ())
      let firstBold = sg.len() > 0 and sg.at(0).at("b", default: false)
      let restContent = if sg.len() > 0 {
        let removed = 0
        let out = ()
        for s in sg {
          let t = s.at("t", default: "")
          if t == none { t = "" }
          if removed >= cut { out.push(s) }
          else if removed + t.len() <= cut { removed += t.len() }
          else { out.push((..s, t: t.slice(cut - removed))); removed = cut }
        }
        segs(out)
      } else { c.text.slice(cut) }
      grid(columns: (auto, 1fr), column-gutter: 6pt, align: (left + top, left + top),
        if firstBold { text(weight: "bold")[#num] } else { num }, restContent)
    }
  }
  let sylbody(ci, c, row) = if actCol != none and ci == actCol {
    sylbullets(c)
  } else if ci == 0 {
    let tt = stripLead(plainlabel(c)).trim()
    let body = text(weight: "bold")[#tt]
    if tt != "" and sylhdr and actCol != none {
      let num = topicNum(row)
      let label = if num == "" or tt.match(regex("^\\d+\\.\\d")) != none { tt } else { num + "  " + tt }
      [#tocentry(2, label)#body]
    } else { body }
  } else { numcell(c) }
  // A table row that SPLITS across a page break strands a fragment of one cell under
  // the repeated header on the next page (a two-word tail sitting alone above a blank
  // page). Keep each row whole so it moves to the next page intact instead. Applied
  // only to rows short enough that they cannot plausibly be taller than a page — a very
  // tall row (a nested sub-table, a stack of images) must stay breakable or it could
  // not be placed at all. The syllabus matrix keeps its own behaviour: its rows are
  // long by design and routinely exceed a page.
  let rowlen(r) = r.fold(0, (a, c) => a + celllen(c))
  let rowcell(r, c) = if rowlen(r) <= 600 { table.cell(breakable: false)[#cell(c)] } else { cell(c) }
  let tbl = if syl and sylhdr {
    table(columns: cols, stroke: sylStroke, inset: (x: ix + 2pt, y: iy + 1.5pt),
      fill: (col, row) => if row == 0 { T.at("matHeader", default: rgb("#d9d9d9")) } else { white },
      table.header(..rows.at(0).map(c => align(center)[#text(fill: T.ink, weight: "bold")[#plainlabel(c)]])),
      ..rows.slice(1).map(r => r.enumerate().map(((ci, c)) => sylbody(ci, c, r))).flatten())
  } else if syl {
    table(columns: cols, stroke: sylStroke, inset: (x: ix + 2pt, y: iy + 1.5pt), fill: white,
      ..rows.map(r => r.enumerate().map(((ci, c)) => sylbody(ci, c, r))).flatten())
  } else if hdr {
    table(columns: cols, stroke: 0.5pt + T.rulec,
      fill: (col, row) => if row == 0 { T.primary } else if calc.odd(row) { T.zebra } else { white },
      inset: (x: ix, y: iy),
      table.header(..rows.at(0).map(c => text(fill: white, weight: "bold")[#c.text])),
      ..rows.slice(1).map(r => r.map(c => rowcell(r, c))).flatten())
  } else {
    table(columns: cols, stroke: 0.5pt + T.rulec,
      fill: (col, row) => if calc.even(row) { T.zebra } else { white },
      inset: (x: ix, y: iy),
      ..rows.map(r => r.map(c => rowcell(r, c))).flatten())
  }
  // Keep a table whole on one page so its coloured header never orphans at the
  // foot of a page (author's "table must be on one page") — but ONLY when it
  // actually fits: measure the table at the real column width and keep it
  // unbreakable only if it's short enough to sit on a page. A tall table (e.g. the
  // Key Competences grid) stays breakable so it flows instead of being pushed to
  // the next page whole and leaving a near-empty page behind it.
  layout(size => {
    let h = measure(box(width: size.width)[#tbl]).height
    if not hasimg and h < 400pt { block(breakable: false, width: 100%)[#tbl] } else { tbl }
  })
  v(4pt)
}

// Mixed box body: paragraphs, sub-headings, list items, images and nested
// tables, in order.
#let renderbody(body, hsize: none) = {
  // Render ONE body item. Factored out of the loop below so a run of items that must
  // stay together (see the checklist grouping) can be rendered inside a single block.
  let one(it) = {
      // A "Table N: …" caption typed as a paragraph inside a box leaves the same page
      // marker a top-level one does, or its List of Tables line prints the Word page.
      if it.k == "para" and it.at("s", default: none) != none { tblmark(it.s.map(s => s.at("t", default: "")).join("")) }
      if it.k == "table" { dtable(it.r, noHeader: it.at("nohdr", default: false), sheet: it.at("sheet", default: false)) }
      else if it.k == "img" {
        if it.images.len() == 1 { figimg(it.images.at(0).file, it.images.at(0).w, it.images.at(0).tall, it.images.at(0).cap, hmm: it.images.at(0).at("hmm", default: 0)) }
        else { imagerow(it.images) }
      }
      else if it.k == "head" {
        v(3pt)
        let hd = text(weight: "bold", fill: T.primary, size: if hsize != none { hsize } else { hs(12pt) })[#it.t]
        // sticky, like every other heading: a box's own sub-heading must not be the last
        // thing on a page with its list beginning on the next one ("Teacher Facilitation
        // Procedure" ended seven pages of the Grade 1 CTS Teacher's Guide that way).
        block(breakable: false, sticky: true, width: 100%)[#if it.at("center", default: false) { align(center)[#hd] } else { hd }]
        v(2pt)
      }
      else if it.k == "para" and it.at("cont", default: none) != none {
        // The answer surface for the numbered question above (a row of lettered choices,
        // or a sentence with a blank to fill in), which the writer typed as a paragraph
        // of its own rather than glued onto the question. It belongs in the question's
        // TEXT column, not at the box's left margin — see the pass that marks it in
        // typeset-docx.js. Laid out through the same three-column grid the list branch
        // below uses, with the marker cell left empty, so the two line up exactly
        // instead of being nudged into approximate agreement by a hand-tuned pad.
        let pad = it.cont * 18pt
        context {
          let colw = measure(text(weight: "regular")[88.]).width
          grid(columns: (pad, colw, 1fr), column-gutter: (0pt, 7pt), align: (left + top, left + top, left + top),
            [], [], par[#segs(it.s)])
        }
        v(1.5pt)
      }
      else if it.k == "list" {
        // A sub-list (one that restarts its numbering under a numbered parent) is
        // indented so it reads as belonging to that question rather than as a sibling.
        let pad = it.at("indent", default: 0) * 18pt
        // Match the marker's weight to the item's own first run rather than forcing
        // bold — a numbered step whose manuscript text is plain/italic (not bold)
        // otherwise ends up with a visibly bolder marker than its own text (see the
        // matching fix on `listitem`, used outside a box, just above).
        let firstseg = it.s.find(s => s.t.trim() != "")
        let contentBold = firstseg != none and firstseg.at("b", default: false)
        let isbullet = it.marker == "•"
        let wt = if isbullet { "regular" } else if contentBold { "bold" } else { "regular" }
        // `iaccent2`, exactly as `listitem` uses outside a box. This branch used to colour
        // a bullet `T.primary2` instead, so the same bullet printed orange in the body and
        // turquoise inside an activity or exercise — the only thing deciding which was
        // whether the list happened to fall inside a box. Worse, `T.primary2` is a near
        // neighbour of the `T.primary` used for a NUMBERED marker, so inside a box the
        // engine's own bullet/number distinction all but disappeared, while outside it
        // was plain. The Grade 1 CTS Learner's Book has it both ways: orange bullets in
        // the foreword, turquoise ones in EXERCISE 3 on printed page 10.
        let mk = text(fill: if isbullet { iaccent2 } else { T.primary }, weight: wt)[#it.marker]
        // Same fixed marker column as `listitem` above, and for the same reason: with an
        // `auto` column "1." and "10." size differently, so a facilitation procedure's
        // steps start indenting a millimetre further right the moment the list reaches
        // ten. Reserve two digits for every numbered item.
        let row = context {
          let mw = measure(mk).width
          let colw = if isbullet { mw } else { calc.max(mw, measure(text(weight: wt)[88.]).width) }
          grid(columns: (pad, colw, 1fr), column-gutter: (0pt, 7pt), align: (left + top, left + top, left + top),
            [], mk, par[#segs(it.s)])
        }
        // an item that introduces the lines below it ("d) Expired food served:") keeps
        // with them — see endsColon()
        if endsColon(it.s) { block(sticky: true, breakable: false, width: 100%)[#row] } else { row }
        v(1.5pt)
      }
      else if it.k == "colgrid" { colgrid(rows: it.rows, ncol: it.ncol, hasMarker: it.hasMarker) }
      else if it.k == "colsum" { colsum(it.rows, it.answer) }
      else if (it.k == "para" and it.at("s", default: none) != none and (endsColon(it.s) or (it.s.len() == 1
          and it.s.at(0).at("b", default: false) == true
          and it.s.at(0).at("t", default: "").trim().len() <= 40
          and it.s.at(0).at("t", default: "").trim().match(regex("[.?!;,]$")) == none))) {
        // A box sub-head the manuscript typed as a bold paragraph rather than a heading
        // ("Key Teaching Points", "TIPS", "Note"): sticky like the `head` branch above, so
        // it cannot be the last line on a page with its list starting on the next. The
        // Hospitality Management Form 3 TG ended a page on "Note" that way. Sticky only
        // acts where the label would otherwise end a page, so no other break moves.
        block(breakable: false, sticky: true, width: 100%)[#flowsegs(it.s)]
        v(2pt)
      }
      else { flowsegs(it.s); v(2pt) }
  }
  // ---- keep an ACTIVITY CHECKLIST with the table it introduces ----
  // A closing checklist ("ACTIVITY CHECKLIST" / "Before you finish, check that you
  // have completed the following:" / the Done|Checklist item table / its "Table N:"
  // caption) is ONE thing to a reader, but it reaches renderbody as four separate
  // items. dtable already keeps a short table unbreakable, so when the table did not
  // fit in what was left of the page it jumped to the next one ON ITS OWN — stranding
  // the heading and the "Before you finish" line at the foot of the previous page,
  // with the table then opening a fresh box fragment that reads as a second, unrelated
  // callout. Group the run and keep it whole, so the whole checklist travels together
  // and stays attached to the activity that owns it.
  // `fold`, not `join`: Typst's array.join() returns NONE for an EMPTY array, so a
  // block carrying `s: ()` (a paragraph with no runs at all — a blank line the writer
  // left inside a box) made txt() return none and the `.trim()` in isHead() below fail
  // the whole compile. fold with a "" seed returns "" for that case and is otherwise
  // identical.
  let txt(it) = if it.at("s", default: none) == none { "" } else {
    it.s.fold("", (acc, g) => { let x = g.at("t", default: ""); acc + if x == none { "" } else { x } })
  }
  let isHead(it) = it.k != "table" and it.k != "img" and it.k != "colgrid" and it.k != "colsum" and {
    let t = upper(txt(it).trim())
    t.len() > 0 and t.len() <= 44 and t.ends-with("CHECKLIST")
  }
  let n = body.len()
  // mark: -1 render normally, -2 already consumed by a group, >= 0 group start (end index)
  let mark = range(n).map(_ => -1)
  // Which KIND of group starts here: two different runs are collected below and they
  // are kept whole on different terms — "checklist" (a heading and the table it
  // introduces) and "list" (a heading and the list it introduces).
  let gkind = range(n).map(_ => "")
  let i = 0
  while i < n {
    if isHead(body.at(i)) {
      // the table should follow within a line or two (the "Before you finish" lead-in)
      let j = i + 1
      let tbl = -1
      while j < n and j <= i + 3 and tbl < 0 {
        let k = body.at(j).k
        if k == "table" { tbl = j } else if k == "para" { j = j + 1 } else { j = n + 1 }
      }
      if tbl < 0 { i = i + 1 } else {
        let stop = tbl + 1
        // pull in the table caption ("Table 2: Alternative Activity Checklist") too
        if stop < n and body.at(stop).k == "para" and lower(txt(body.at(stop)).trim()).starts-with("table") {
          stop = stop + 1
        }
        mark.at(i) = stop
        gkind.at(i) = "checklist"
        for x in range(i + 1, stop) { mark.at(x) = -2 }
        i = stop
      }
    } else if body.at(i).k == "head" and i + 1 < n and body.at(i + 1).k == "list" {
      // ---- keep a HEADING with the LIST it introduces ----
      // "Teaching and Learning Materials" and its four or five bullets are one thing to
      // a reader, but they arrive as separate items and broke wherever the page ran out.
      // Fourteen pages of the Grade 1 CTS Teacher's Guide opened on a single bullet cut
      // off from the list on the page before — a lone "Learner's Book" sitting above the
      // next heading — while the same list elsewhere in the book rendered whole. One
      // element with two appearances, and the reason making the heading sticky only half
      // cured it: sticky stops a heading from ENDING a page and says nothing about where
      // the list beneath it may then break.
      let j = i + 1
      while j < n and body.at(j).k == "list" { j = j + 1 }
      mark.at(i) = j
      gkind.at(i) = "list"
      for x in range(i + 1, j) { mark.at(x) = -2 }
      i = j
    } else if (body.at(i).k == "para" and i + 1 < n and body.at(i + 1).k == "list"
        and txt(body.at(i)).trim().ends-with(":")) {
      // ---- keep a LEAD-IN PARAGRAPH with the SHORT list it introduces ----
      // The same element as a heading + list, written as a run-in paragraph
      // ("Expected findings/observations: Learners should obtain:"). Physics Form 2 TG
      // page 74 ended on the lead-in and "1. Boyle's law: 200 cm³", the other three
      // results overleaf. Braced at its two ends like the heading case, so a long list
      // still breaks in its middle.
      let j = i + 1
      while j < n and body.at(j).k == "list" { j = j + 1 }
      mark.at(i) = j
      gkind.at(i) = "list"
      for x in range(i + 1, j) { mark.at(x) = -2 }
      i = j
    } else if (body.at(i).k == "head" and i + 1 < n and body.at(i + 1).k == "para"
        and body.at(i).at("t", default: "").trim().match(regex("^\\(?(?:[0-9]{1,2}|[a-zA-Z])[.)]\\s+\\S")) != none) {
      // ---- keep a QUESTION with its options and its ANSWER ----
      // An exercise whose questions the writer typed as bold paragraphs rather than as
      // a Word list reaches the page as a flat run of items — the question a `head`, its
      // options and its expected answer ordinary `para`s — so none of qaparts()' pairing
      // applies and a break could fall between a question and the answer that belongs to
      // it. In the Grade 1 CTS Teacher's Guide printed page 47 ended on "1. A mat is made
      // using ___ / (a) Reeds (b) Clay" and page 48 opened on the bare answer "(a) Reeds.",
      // alone above a blank page, while every other question in the book sat with its
      // answer. The question is recognised by its own marker ("1.", "(a)", "b)"), which
      // needs no vocabulary and cannot fire on a section heading.
      let j = i + 1
      while j < n and body.at(j).k == "para" { j = j + 1 }
      mark.at(i) = j
      gkind.at(i) = "qa"
      for x in range(i + 1, j) { mark.at(x) = -2 }
      i = j
    } else { i = i + 1 }
  }
  let nbody = body.len()
  // ---- a box body with nothing to group it ----------------------------------
  // An EXERCISE is usually a flat run of questions: no heading, so none of the grouping
  // above claims any of it, and every item is left to break on its own. Two kinds of
  // widow come out of that, and a short box needs the stronger of the two remedies.
  // Braced only at the tail, a THREE-item exercise keeps its first question on one page
  // and sends the other two to the next, which is the same lone-box-on-a-blank-page the
  // brace exists to prevent — just with two lines instead of one. So when the whole body
  // is short enough that moving it costs little, move it whole; that is the `nb < 5` rule
  // the grouped branch below already applies, decided by measurement rather than by a
  // count because these items are a mix of lines, option rows and pictures.
  //
  // Both caps are the same 240pt the "qa" branch uses, and bounded for the reason
  // recorded there: past it, content that is forced whole is pushed to the next page
  // entire and wastes whatever was left of this one.
  let loose = mark.all(v => v == -1)
  if loose and nbody >= 2 {
    let whole = body.map(g => one(g)).join()
    let head = body.slice(0, nbody - 2).map(g => one(g)).join()
    let pair = body.slice(nbody - 2).map(g => one(g)).join()
    layout(size => {
      let h = measure(box(width: size.width)[#whole]).height
      if h < 240pt { block(breakable: false, width: 100%)[#whole] }
      else {
        head
        let hp = measure(box(width: size.width)[#pair]).height
        if hp < 240pt { block(breakable: false, width: 100%)[#pair] } else { pair }
      }
    })
  } else {
  let skipnext = false
  for (idx, it) in body.enumerate() {
    if skipnext { skipnext = false; continue }
    let m = mark.at(idx)
    if m >= 0 {
      let items = body.slice(idx, m)
      let grp = items.map(g => one(g)).join()
      if gkind.at(idx) == "checklist" {
        // Keep it whole only when it actually FITS on a page — the same guard dtable
        // uses. A checklist longer than a page must stay breakable or it would be
        // pushed off whole and leave a near-empty page behind it.
        layout(size => {
          let h = measure(box(width: size.width)[#grp]).height
          if h < 460pt { block(breakable: false, width: 100%)[#grp] } else { grp }
        })
      } else if gkind.at(idx) == "qa" {
        // Bounded exactly as qaparts() bounds its own pairs, and for the reason recorded
        // there: a pair that is unconditionally atomic is pushed to the next page whole
        // when it does not fit, wasting whatever was left of this one. Past the cap the
        // run stays breakable, so a long question breaks inside itself rather than
        // leaving its answer stranded.
        layout(size => {
          let h = measure(box(width: size.width)[#grp]).height
          if h < 240pt { block(breakable: false, width: 100%)[#grp] } else { grp }
        })
      } else {
        // A heading and its list. The run is NOT forced whole: doing that cost the
        // Grade 1 CTS Teacher's Guide nine extra pages, because every run that did not
        // fit in what was left of a page jumped off it entire and left the white space
        // behind. What actually has to be prevented is narrower than that — ONE item
        // alone, cut off from the rest of its list.
        //
        // So brace the two ends instead and leave the middle free: the heading with its
        // first two items, and the last two items with each other. A break can then
        // still fall anywhere inside the run, where an item always has neighbours on
        // its own page, but never immediately after the first item or immediately
        // before the last. The braces are only applied when they cannot overlap
        // (heading plus four items or more); a shorter run is a few lines deep, so it
        // is kept whole outright and costs almost nothing when it moves.
        let nb = items.len()
        // "A few lines deep" is measured, not assumed: three long answers under an
        // "Expected response:" lead-in run to twenty lines, and kept whole they left more
        // than half of a page blank (Agricultural Science Form 5 TG, Activity 6 on AMR).
        // Past the same 240pt cap the other groups use, only the lead-in and its first
        // item are held together.
        if nb < 5 {
          layout(size => {
            let h = measure(box(width: size.width)[#grp]).height
            if h < 240pt { block(breakable: false, width: 100%)[#grp] }
            else {
              block(breakable: false, width: 100%)[#items.slice(0, 2).map(g => one(g)).join()]
              items.slice(2).map(g => one(g)).join()
            }
          })
        }
        else {
          block(breakable: false, width: 100%)[#items.slice(0, 3).map(g => one(g)).join()]
          items.slice(3, nb - 2).map(g => one(g)).join()
          block(breakable: false, width: 100%)[#items.slice(nb - 2).map(g => one(g)).join()]
        }
      }
    } else if m == -1 and idx == nbody - 2 and mark.at(nbody - 1) == -1 {
      // The SAME widow brace the grouped branch above puts on the last two items of a
      // heading-and-list run, applied to the end of a box body that was never grouped at
      // all. An EXERCISE is usually a flat run of questions with no heading to group them
      // on, so nothing braced its tail: the box broke one item from the end and left that
      // one question alone at the top of the next page, reading as a box of its own. Two
      // pages of the Grade 1 CTS Learner's Book ended that way — "2. Draw your favourite
      // ICT device." and "2. You can use a computer to learn how to ____ / (a) fight
      // (b) count numbers" — each the sole line on an otherwise blank page.
      //
      // Bounded by measurement, exactly as the "qa" branch above is bounded and for the
      // same reason: a tall pair forced whole is pushed to the next page entire and
      // wastes whatever was left of this one, which is the waste a reviewer has already
      // objected to. Past the cap the pair stays breakable and may still widow — rare,
      // and cheaper than the alternative.
      let pair = body.slice(nbody - 2).map(g => one(g)).join()
      layout(size => {
        let h = measure(box(width: size.width)[#pair]).height
        if h < 240pt { block(breakable: false, width: 100%)[#pair] } else { pair }
      })
      skipnext = true
    } else if m == -1 { one(it) }
  }
  }
}
// A framed Learning Activity / Exercise / Assessment (primary Teacher's Guide):
// a titled, coloured box whose colour follows the section kind (act/ex/asmt).
// A box that carries a picture (e.g. "Activity 1: What can you see in the picture?"
// — a heading over one illustration) is kept UNBREAKABLE so its title and image can
// never split across a page break (which orphaned the heading at the foot of one page
// and pushed the picture to the next). Text-only boxes stay breakable so a long list
// can still flow across pages.
// A box holding a picture is kept whole so its title and image never split across a
// page — but only when it can actually FIT on one. A tall picture box forced whole
// jumps to the next page and strands the unit banner on a near-empty page, so measure
// it first and let an over-tall box break normally.
// A figure placed BESIDE the text, as in the manuscript: the picture(s) in a narrow
// column on the given side (L/R) at `frac` of the text width, the body text flowing in
// the wider column next to them. `images` are the imagerow dict form (file/w/cap/…),
// stacked vertically with their captions; `body` is the renderbody block list. Defined
// after renderbody because it renders the paired text with it.
#let sidefig(side, frac, images, body) = {
  let f = calc.max(0.24, calc.min(0.52, frac))
  let imgcol = block(breakable: false, width: 100%)[
    #for (i, im) in images.enumerate() {
      if i > 0 { v(6pt) }
      image(im.at("file"), width: 100%)
      if im.at("cap", default: none) != none [
        #v(2pt)
        #align(center)[#capmark(im.at("cap"))#text(size: fs(8pt), style: "italic", weight: capw, fill: rgb("#444"))[#im.at("cap")]]
      ]
    }
  ]
  let txt = { set par(justify: true); renderbody(body) }
  v(3pt)
  block(width: 100%, breakable: false)[
    #if side == "L" {
      grid(columns: (f * 100%, 1fr), column-gutter: 13pt, align: (top, top), imgcol, txt)
    } else {
      grid(columns: (1fr, f * 100%), column-gutter: 13pt, align: (top, top), txt, imgcol)
    }
  ]
  v(4pt)
}
#let exfits = state("exfits", true)
#let framedsection(kind, title, body) = {
  let content = renderbody(body)
  // Always breakable (mirrors titledbox's own default). A prior version kept any box
  // under 180mm tall fully atomic so it could never split and orphan a stray last item
  // — but Typst then moves the WHOLE box to the next page whenever it doesn't fit
  // what's left of the current one, regardless of how much of the current page that
  // wastes (observed leaving up to ~85% of a page blank, flagged by a reviewer across
  // several books). The title stays `sticky` inside titledbox either way, so it still
  // can't be stranded alone at the foot of a page; letting the body break normally
  // trades a rare small widow for guaranteed no more multi-page blank gaps.
  // NO opening reservation here, deliberately — keepwhole's 32mm guard was tried on this
  // path and measured worse. Nearly every framedsection in an imported book opens with a
  // full-width picture, which is unbreakable and tall; reserving ahead of it tipped box
  // after box wholesale onto the next page and left the one before it mostly empty. On
  // the Grade 1 CTS Learner's Book it cost seven pages and took the count of near-empty
  // pages from 22 to 30 — Topic 3's opener, which had carried its title, its lead-in and
  // its activity picture on one page, kept four lines and pushed the rest. That is the
  // same waste the comment above records a reviewer flagging. The widow this would have
  // guarded against is handled where it actually occurs instead: at the box's END, by
  // renderbody binding the last item to the one before it.
  //
  // The one exception is opt-in, per book (`keepExercisesWhole`, a length): an EXERCISE
  // or ASSESSMENT box shorter than it is kept whole and moves to the next page rather
  // than split. Those boxes carry no opening picture, so the cost above does not apply,
  // and a learner's exercise split across a page turn is what the CDC objected to on
  // the Grade 1 CTS Learner's Book ("let this part be pushed down", three times).
  // Measured into a state and read back at the top level, as keepwhole() does.
  let lim = T.at("keepExercisesWhole", default: none)
  if lim != none and (kind == "ex" or kind == "asmt") {
    layout(sz => exfits.update(measure(box(width: sz.width, content)).height < lim))
    // A box too tall to keep whole still must not OPEN at a page foot with its title
    // and one question (the CDC's "push it down" again) — keepwhole()'s opening guard.
    let openkeep = 70mm
    block(breakable: false, sticky: true)[#v(openkeep)]
    v(-openkeep)
    context titledbox(text(size: hs(14pt))[#title], T.at(kind), content, breakable: not exfits.get())
  } else {
    titledbox(text(size: hs(14pt))[#title], T.at(kind), content, breakable: true)
  }
}
// The lesson-header metadata (LESSON N + Component / Topic / Sub-Topic / competences /
// Expected Standard / methodology / vocabulary) grouped and STYLED — NOT boxed. The
// author asked for the header set larger (14pt vs the 12pt body) and visually distinct,
// but flowing, not enclosed in a panel/table. So: a larger coloured "LESSON N" title
// over a thin heading rule, then the fields at 14pt — set apart by type, not a frame.
#let lessonmeta(title, body) = {
  v(6pt)
  block(sticky: true, below: 4pt)[#text(fill: T.primary, weight: "bold", size: 16pt)[#title]]
  line(length: 100%, stroke: 0.6pt + T.primary.lighten(45%))
  v(7pt)
  text(size: 14pt)[#renderbody(body, hsize: 14pt)]
  v(6pt)
}
// Activity/Exercise/Assessment boxes: keep WHOLE (unbreakable) whenever short enough
// to sit on a page by itself (< 180mm — mirrors framedsection's rule), so a box that
// doesn't fit the remainder of the current page moves wholesale to the next page
// instead of splitting and leaving just its title + a line or two behind as a widow.
// Genuinely tall boxes (>= 180mm) stay breakable so they never overflow a page.
// A `force` flag (per-box, set from a `pageBreakBefore`-style override — see
// typeset-docx.js) unconditionally starts this box on a fresh page even when it is
// too tall to ever fit one page whole: without it, an oversized box left to start
// wherever there happens to be room can begin two lines from the page foot and leave
// almost nothing before the break (a widowed title). `weak: true` is a no-op when
// already at the top of a page. NOT applied to every oversized box by default — that
// wastes a lot of trailing whitespace on the page before each one book-wide; only used
// where an author flagged a specific widow. `pagebreak()` can't be called from inside
// `layout()` (a measurement container), so the forced case is split into three steps:
// measure into a scratch state, read it back at the TOP LEVEL to emit the weak
// pagebreak, then render.
#let boxfits = state("boxfits", true)
// Activity box titles may take a book-set size (`activityTitleSize` override — CDC asked
// "reduce font size to 12" on every LEARNING ACTIVITY title of the Geography Form 4 TG).
#let actTitleSize = T.at("activityTitleSize", default: none)
#let keepwhole(kind, title, content, force: false) = {
  let tsize = if kind == "act" { actTitleSize } else { none }
  if force {
    layout(sz => boxfits.update(measure(box(width: sz.width, content)).height < 180mm))
    context (if not boxfits.get() { pagebreak(weak: true) })
    context titledbox(title, T.at(kind), content, breakable: not boxfits.get(), tsize: tsize)
  } else {
    // Always breakable — see framedsection for why the old "atomic if short" rule was
    // dropped from the default (non-`force`) path: it could strand the whole box on a
    // fresh page while leaving most of the current one blank. `force` (from a book's
    // `forceFreshPage` override, opted into per-widow) keeps its own measured behaviour
    // unchanged, since that's an author-curated exception, not the common case.
    //
    // Breakable must not mean "may OPEN anywhere", though. A box that begins in the last
    // line or two of a page shows its title and a single question, then breaks — which
    // reads as a stray fragment, not as the start of a box. The RE Form 2 proofreader
    // marked two of them: "EXERCISES 3 & 4 — put to next page", "EXERCISE 18 — push it
    // to the other page". So the OPENING reserves the height of about five body lines,
    // the same idiom head() uses for a heading: an unbreakable block carries the
    // reservation, and when that much room is not left the block — and with it the box
    // it is glued to — starts on the next page instead. The reservation is handed
    // straight back on the line below, so a box with room to spare sits exactly where it
    // always did and no existing page changes. Only the box's START is guarded; once
    // open it still breaks and flows as before, so a long box is unaffected.
    //
    // A book's `keepExercisesWhole` holds here too, exactly as in framedsection: the
    // boxed ("science") themes set their exercises through this path, so the key did
    // nothing for them, and the Commerce Form 2 LB still split Exercise 50 to leave its
    // last question alone at the top of a page.
    let lim = T.at("keepExercisesWhole", default: none)
    if lim != none and (kind == "ex" or kind == "asmt") {
      layout(sz => exfits.update(measure(box(width: sz.width, content)).height < lim))
      let openkeep = 70mm
      block(breakable: false, sticky: true)[#v(openkeep)]
      v(-openkeep)
      context titledbox(title, T.at(kind), content, breakable: not exfits.get())
    } else {
      let openkeep = 32mm
      block(breakable: false, sticky: true)[#v(openkeep)]
      v(-openkeep)
      titledbox(title, T.at(kind), content, breakable: true)
    }
  }
}
#let activity(title, body, force: false) = keepwhole("act", title, renderbody(body), force: force)
#let fact(body) = titledbox("Did You Know?", T.fact, renderbody(body))
#let keypoints(title, items) = titledbox(if title == none { "Key Points to Remember" } else { title }, T.kp,
  { for it in items [#grid(columns: (10pt, 1fr), text(fill: T.kp.border)[•], par[#it]); #v(1.5pt)] })
#let genericbox(body) = { block(width: 100%, breakable: true, radius: 3pt,
  stroke: 0.9pt + T.rulec, fill: rgb("#f7f9fc"), inset: (x: boxinx, y: 8pt))[#renderbody(body)]; v(3pt) }

// ---- exercises & assessment (ordered q/table parts, manual numbering) -----
#let show-answers = state("show-answers", true)
// render the rich (segments, incl. math) version if present, else the plain text
#let rich(seg, plain) = if seg != none and seg.len() > 0 { segs(seg) } else { [#plain] }
// Like `rich`, but emits each DISPLAY-math segment as its own centred block rather
// than inside a paragraph — a bare block swallowed by par[...] renders empty, which
// is why equations that sit on their own line inside an exercise/assessment (the
// author's "math boxes") came out blank. Inline runs stay in a paragraph. Mirrors
// `para`. (Parameter is `ss`, not `seg`, so it doesn't shadow the seg() function.)
#let richflow(ss, plain) = if ss == none or ss.len() == 0 { par[#plain] } else { flowsegs(ss) }
// No highlighted background — the "Possible answer" callout used to sit inside a
// yellow/amber highlight() band, which a manuscript's own literal-space padding could
// stretch into a bare colour bar bleeding past the box (see the space-collapsing fix
// in normaliseSpacing). Dropped for every book: plain italic accent-coloured text reads
// as a distinct answer key without depending on a background fill at all.
// No label either. The box's own heading ("Expected Responses", printed directly under
// the EXERCISE/ASSESSMENT title of every Teacher's Guide answer key) already says these
// are the answers, so a second "Possible answer:" tag on each one is pure repetition —
// the same reasoning import-docx.js already applies to the label it used to synthesise
// for unlabelled lettered answers, now extended to the label a manuscript typed itself.
// A reviewer struck out all seventeen of them in one Form 2 Teacher's Guide, every
// occurrence in the book. The answer stays visually distinct without it: italic, in the
// box's accent colour, against the roman body of the question above it.
// Split a segment run into one list per line, breaking at the "\n" the importer folds
// separate manuscript paragraphs into. Math segments are opaque and never split.
#let seglines(ss) = {
  let lines = ()
  let cur = ()
  for s in ss {
    if s.at("m", default: false) { cur.push(s) }
    else {
      let t = s.at("t", default: "")
      if t.contains("\n") {
        let parts = t.split("\n")
        for i in range(parts.len()) {
          if i > 0 { lines.push(cur); cur = () }
          let p = parts.at(i)
          if p != "" { let c = s; c.insert("t", p); cur.push(c) }
        }
      } else { cur.push(s) }
    }
  }
  lines.push(cur)
  lines.filter(l => l.len() > 0)
}
// Peel an enumeration marker ("i.", "a)", "(3)") off the front of one such line,
// returning (marker, remaining-segments) — or none when the line doesn't start with one.
#let peelmark(line) = {
  if line.len() == 0 { return none }
  let f = line.at(0)
  if f.at("m", default: false) { return none }
  let t = f.at("t", default: "")
  let m = t.match(regex("^\\s*(\\(?(?:[ivxIVX]+|[A-Za-z]|[0-9]{1,2})[.)])\\s+"))
  if m == none { return none }
  let rest = t.slice(m.end)
  let out = ()
  if rest != "" { let c = f; c.insert("t", rest); out.push(c) }
  for i in range(1, line.len()) { out.push(line.at(i)) }
  if out.len() == 0 { return none }
  (m.captures.at(0), out)
}
// An answer the manuscript typed as an enumerated list — "i. …", "a) …", "1. …", one
// item per line inside a SINGLE answer run. Rendered flat it came out as a block of
// prose: every wrapped line ran back under its own marker, so nothing hung, while the
// a)/b) sub-part answers immediately above it sat properly in the 22pt marker gutter —
// the same element set two different ways on one page. Give the list the same gutter
// the question markers and the references list use, so every answer list in every book
// hangs alike. Returns none when the run isn't a list, and the flat rendering stands.
#let answerlist(aseg, a) = {
  let ss = if aseg != none and aseg.len() > 0 { aseg } else { ((t: a, b: false, it: true, c: none),) }
  let lines = seglines(ss)
  if lines.len() < 2 { return none }
  let rows = ()
  for l in lines {
    let e = peelmark(l)
    // every line must carry a marker — one bare line means this is prose with a
    // stray "A." in it, not an author's list
    if e == none { return none }
    rows.push(e)
  }
  // distinct markers: prose whose lines happen to open "I. " twice isn't an enumeration
  let marks = rows.map(r => r.at(0))
  if marks.dedup().len() != marks.len() { return none }
  let lst = text(style: "italic", fill: T.ex.title)[#grid(
    // A grid row is only as tall as its own glyphs — it carries none of the paragraph
    // leading that separates two lines INSIDE an item — so a small row-gutter puts the
    // items closer together than the lines within them and the list reads as one mass.
    // 6pt restores a gap a little wider than the leading, matching the v(3pt) that
    // separates the a)/b) parts above.
    columns: (22pt, 1fr), column-gutter: 6pt, row-gutter: 6pt,
    align: (right + top, left + top),
    ..rows.map(r => ([#segs(((t: r.at(0), b: false, it: false, c: none),))], [#segs(r.at(1))])).flatten())]
  // …and it must READ as one mass across a page break too. An assessment box is
  // deliberately breakable (see framedsection), so Typst was free to break INSIDE
  // this grid, and at the end of a topic it did: the RE Form 2 Teacher's Guide broke
  // the answer to its last question two lines from the end, leaving item v. and the
  // "(Other relevant…)" note alone on the topic's final page — about 85% of that page
  // blank, twice in the same book, because the next topic opens on a fresh page and
  // nothing could flow up behind them. Keep the list whole so the break falls BEFORE
  // it and the answer travels in one piece, the way every other answer list reads.
  //
  // Bounded, for the reason framedsection records: anything made unconditionally
  // atomic gets moved wholesale to the next page when it doesn't fit, wasting
  // whatever was left of the current one. A list past the cap stays breakable, so
  // this rule can never cost more than the ~200pt it measures — well inside the
  // 460pt guard dtable and the activity checklists already use for the same trade.
  layout(size => {
    let h = measure(box(width: size.width)[#lst]).height
    if h < 200pt { block(breakable: false, width: 100%)[#lst] } else { lst }
  })
}
// An expected answer is marked by ONE thing: it is set in italic. That was already what
// this function asked for, but it could not deliver it — seg() writes each run's own
// style explicitly (`style: if s.it { "italic" } else { "normal" }`), so a manuscript
// that typed its answer in roman overrode the italic set here and the answer printed in
// the same face as the question above it. That went unnoticed while every answer still
// carried a bold "Possible answer:" tag doing the signalling; once the tag came off (see
// the note above), nothing was left to tell answer from question — in a black-and-white
// Teacher's Guide the accent colour says nothing either. So italicise the runs
// themselves before rendering, leaving math segments alone (a formula is not prose and
// must not be slanted).
#let answer(aseg, a) = context if show-answers.get() and (a != "" or aseg.len() > 0) {
  // A run flagged `lab` is a book's own answer label (the `answerLabels` override): it
  // stays upright and bold, and heads a list answer on a line of its own.
  let isLab(s) = s.at("lab", default: false)
  let ital(ss) = ss.map(s => if s.at("m", default: false) or isLab(s) { s } else { s + (it: true) })
  let labs = aseg.filter(isLab)
  let ai = ital(aseg.filter(s => not isLab(s)))
  let lst = answerlist(ai, a)
  if lst != none {
    if labs.len() > 0 { block(sticky: true, below: 4pt)[#segs(labs)] }
    lst
  } else { [#text(style: "italic", fill: T.ex.title)[#rich(ital(aseg), a)]] }
}
#let qaparts(parts) = {
  // exercise/assessment text is left-aligned (not justified): fill-in-the-blank lines
  // ("Natural Resources = ____") end in a long unbreakable underscore run that wraps to
  // the next line, and justification would stretch the orphaned label across the column.
  set par(justify: false)
  // …and NEVER hyphenated. doc() tunes `costs.hyphenation` for body prose, where a
  // measured 300% is the right trade; a question is not body prose. It is a short,
  // numbered instruction a teacher reads out and a learner copies, so a word split
  // across two lines ("distribute mu- sic", "two fac- tors", "recording meth- ods") is
  // read as a defect rather than as tidy justification — the Musical Arts Form 5
  // Teacher's Guide came back with nine separate notes saying "write as one word" and
  // "move to next line to avoid word dividing", every one of them inside an exercise or
  // assessment and not one in the prose around it. Nothing is lost by refusing here:
  // these lines are already unjustified, so the slack goes to the ragged right edge
  // instead of between the words.
  set text(hyphenate: false)
  // A run of sibling BULLET answers under one question is a list like any other, and
  // the last of them must never be cut off alone onto the next page. Each pair below is
  // already kept whole on its own, which is what let the pair SPLIT: two bullets under
  // question 6 of the ICT Form 2 Teacher's Guide sat one on each side of a break, so a
  // page opened with a single bullet and then the box ended. Marking the second-to-last
  // bullet of a run `sticky` binds it to the last one, so the two always travel
  // together — and only those two, so a long run still breaks freely further up rather
  // than being pushed off the page entire.
  let mk(i) = if i >= 0 and i < parts.len() { parts.at(i).at("marker", default: "") } else { "" }
  // With the book's `keepQuestionParts` override the same binding holds a question's
  // lettered/roman PARTS: the stem stays with its first part, and the last two parts
  // travel together. Without it, question 6 of the Hospitality Management Form 3 LB's
  // Topic 1 assessment ended one page and its parts a) and b) opened the next, alone on
  // an otherwise empty page. Opt-in so books already proofread keep their page breaks.
  let kq = T.at("keepQuestionParts", default: false)
  let dp(i) = if i >= 0 and i < parts.len() and parts.at(i).kind == "q" { parts.at(i).at("depth", default: 0) } else { -1 }
  let bindNext = range(parts.len()).map(i => (mk(i) == "•" and mk(i + 1) == "•" and mk(i + 2) != "•")
    or (kq and dp(i) == 0 and dp(i + 1) == 1)
    or (kq and dp(i) == 1 and dp(i + 1) == 1 and dp(i + 2) != 1))
  for (pi, it) in parts.enumerate() {
    if it.kind == "colsum" {
      // a vertical column sum/subtraction answer (converted from an unaligned fraction),
      // optionally numbered by the part's marker.
      let cm = it.at("marker", default: "")
      if cm != "" { grid(columns: (22pt, 1fr), column-gutter: 6pt, align: (right + top, left + top), text(fill: T.primary, weight: "bold")[#cm], colsum(it.rows, it.answer, size: fs(12pt))) }
      else { colsum(it.rows, it.answer, size: fs(12pt)) }
    }
    else if it.kind == "table" {
      // an answer that is a comparison table may carry a part marker (e.g. "c)")
      let tm = it.at("marker", default: "")
      let sh = it.at("sheet", default: false)
      if tm != "" { grid(columns: (22pt, 1fr), column-gutter: 6pt, align: (right + top, left + top), text(fill: T.primary, weight: "bold")[#tm], dtable(it.r, sheet: sh, forceHeader: it.at("hdr", default: false))) }
      else { dtable(it.r, sheet: sh, forceHeader: it.at("hdr", default: false)) }
    }
    else if it.kind == "image" {
      let mk = it.at("marker", default: "")
      let body = if it.images.len() == 1 { figimg(it.images.at(0).file, it.images.at(0).w, it.images.at(0).tall, it.images.at(0).cap, hmm: it.images.at(0).at("hmm", default: 0)) } else { imagerow(it.images) }
      // an image that is itself a numbered answer (e.g. a tally chart) carries a marker
      if mk != "" { grid(columns: (22pt, 1fr), column-gutter: 6pt, align: (right + top, left + top), text(fill: T.primary, weight: "bold")[#mk], body) }
      else { body }
    }
    else if it.kind == "colgrid" {
      // a place-value chart or word grid the author laid out with space columns
      // inside an exercise; render the aligned columns.
      colgrid(rows: it.rows, ncol: it.ncol, hasMarker: it.at("hasMarker", default: false), header: it.at("header", default: none))
      v(2pt)
    }
    else if it.kind == "lead" {
      // an unnumbered lead-in line (e.g. "Calculate:") or a standalone equation the
      // author dropped between questions (their "math boxes") — render display math
      // as its own centred block so it doesn't vanish inside a paragraph. A lead that
      // CONTINUES a question (flagged `indent`) is padded to align under the question
      // text (the 22pt marker gutter) instead of hugging the box's left edge.
      tblmark(it.q)
      let leadbody = richflow(it.at("qseg", default: ()), it.q)
      // `small`: a note set a step down under its answer, such as a Teacher's Guide
      // "✓ Marking guide: …" line (Commerce Form 2 TG, round 1).
      if it.at("small", default: false) { leadbody = text(size: 0.88em)[#leadbody] }
      let al = it.at("align", default: none)
      let leadrow = if it.at("indent", default: false) {
        grid(columns: (22pt, 1fr), column-gutter: 6pt, align: (left + top, left + top),
          [], if al == "center" { std.align(center)[#leadbody] } else { leadbody })
      } else { if al == "center" { std.align(center)[#leadbody] } else { leadbody } }
      // A lead-in that ends in a colon ("For Client A:", "Possible responses include:")
      // introduces the lines after it and must not be the last thing on a page. The
      // Hospitality Management Form 3 TG ended pages on both. Sticky moves nothing else.
      // `whole` (a short scenario passage an override set) keeps the passage on one page.
      // `keep` (keepWithNext) binds a working line to the next, like a colon lead-in.
      if it.q.trim().ends-with(":") or it.at("keep", default: false) { block(sticky: true, breakable: false, width: 100%)[#leadrow] }
      else if it.at("whole", default: false) { block(breakable: false, width: 100%)[#leadrow] } else { leadrow }
      v(2pt)
    }
    else {
      // a question / sub-question rendered with the WRITER'S OWN marker, indented
      // by depth so follow-up parts (a, b, c…) sit under their parent question.
      let pad = it.depth * 16pt
      let aseg = it.at("aseg", default: ())
      let qseg = it.at("qseg", default: ())
      // A top-level marker with NO question text of its own — the manuscript wrote
      // "1. (a) <answer text>" with nothing between the number and its first
      // sub-part, so the fold in import-docx.js hangs the whole lettered answer
      // off the empty top as its `a`/`aseg` — must not force a blank first line
      // before the answer: the old unconditional leading `\` left "1." stranded
      // alone with an empty gap above "Possible answer:" on the next line.
      let hasQ = it.q != "" or qseg.len() > 0
      // richflow() closes the question inside its own `par`, so the `\` below opened a
      // NEW paragraph and the answer picked up full paragraph spacing — a blank line
      // between every question and its answer, while the very same Q&A pair inside an
      // ACTIVITY box sits tight (splitAnswerLabels emits both in one paragraph). The
      // same element, set two different ways depending on which box it landed in.
      // When the question carries no DISPLAY math there is nothing needing a block-level
      // paragraph, so set it inline and let the `\` be an ordinary line break — question
      // and answer stay in one paragraph, matching the activity boxes. A question that
      // DOES carry display math keeps richflow: its equations must stay block-level or
      // they render empty (see richflow's own note).
      let qdisp = qseg.any(s => s.at("m", default: false) and s.at("display", default: false))
      let body = if hasQ {
        if qdisp {
          [#richflow(qseg, it.q) #context if show-answers.get() and (it.a != "" or aseg.len() > 0) [ \ #answer(aseg, it.a) ]]
        } else {
          [#rich(qseg, it.q)#context if show-answers.get() and (it.a != "" or aseg.len() > 0) [ \ #answer(aseg, it.a) ]]
        }
      } else {
        [#context if show-answers.get() and (it.a != "" or aseg.len() > 0) [#answer(aseg, it.a)]]
      }
      // A combined top+sub marker ("1. a)", the manuscript's own "1. (a) …" glued
      // onto one line — see the tmSub case in import-docx.js) is too wide for the
      // fixed 22pt gutter every plain "a)"/"1." marker fits in — a bare `text(...)`
      // that doesn't fit its grid cell WRAPS inside that narrow cell instead of
      // overflowing, so "1." and "a)" landed on two separate lines with nothing in
      // the body column beside the second one. Widen the gutter for just this row
      // when the marker is longer than a plain single marker ever is.
      // Tested on the SPACE a combined marker always carries (markerFor(top) + " " +
      // markerFor(sub) in import-docx.js), not on length: a plain roman "iii." is four
      // characters too, and widening its gutter shifted that one item's question and
      // answer right while its "i."/"ii." siblings stayed put — the same list set two
      // ways down one column (RE Form 2 TG, Exercises 13 & 14).
      let mkw = if it.marker.contains(" ") { 36pt } else { 22pt }
      // A question and its answer are ONE unit and must not be split by a page break.
      // The assessment box around them is deliberately breakable (see framedsection),
      // so Typst was free to break anywhere in this grid — and at the end of a topic,
      // where nothing can flow up behind the remainder because the next topic opens on
      // a fresh page, that left four pages of the RE Form 2 Teacher's Guide (printed
      // 53, 69, 82 and 93) holding two or three lines above ~85% white: the tail of a
      // question stem, or the last item of its answer, plus the "(Other relevant…)"
      // note. Keeping the pair whole moves the break to the gap BEFORE the question,
      // so the reader always meets a question and its full answer together.
      //
      // Bounded, for the reason framedsection records: anything unconditionally atomic
      // is pushed wholesale to the next page when it doesn't fit, wasting whatever was
      // left of the current one. A pair past the cap stays breakable — and answerlist
      // still keeps ITS grid whole underneath, so a long pair breaks between question
      // and answer rather than inside the answer. 240pt is about a third of the text
      // block, well inside the 460pt guard dtable and the checklists already use.
      // The `sticky` that binds this bullet to the next one must sit on the block the
      // FLOW sees, which is this one — not on anything inside the `layout` call below.
      // Typst treats the layout call itself as the element here, so a sticky set within
      // it never reaches the flow: the same trap subhead() records a few hundred lines
      // up, and setting it inside left the bullet stranded exactly as before.
      let qablock = layout(size => {
        let qa = grid(columns: (pad, mkw, 1fr), column-gutter: (0pt, 6pt), align: (left + top, right + top, left + top),
          [], [#it.marker], body)
        let h = measure(box(width: size.width)[#qa]).height
        if h < 240pt and not it.at("brk", default: false) { block(breakable: false, width: 100%, above: 0pt, below: 0pt)[#qa] } else { qa }
      })
      // The sticky wrapper must not change how the item SITS, only where it may break.
      // `above: 0pt, below: 0pt` did both: it stripped the block spacing every other
      // item in the run keeps, so the second-to-last bullet of a run closed up against
      // its neighbours on both sides and one list printed with two different leadings —
      // six bullets at ~30pt apart and the last three at ~17pt, plainly visible on the
      // Musical Arts Form 5 Teacher's Guide's assessment rubrics. Let the wrapper take
      // the same default spacing as its unwrapped siblings; the `sticky` is what this
      // block is for, and it is unaffected.
      // So is a question with no answer of its own whose text ends in a colon ("a) Effects
      // on the guest may include:"): it heads the parts below it, as a colon lead-in does.
      // (Only the colon: binding every answerless stem to the indented answer under it
      // pushed whole answers over and left near-empty pages in the same book.)
      // A number with no text of its own ("2." over a table) heads what follows it too.
      let bare = it.q.trim() == "" and qseg.len() == 0 and it.a == "" and aseg.len() == 0
      let heads = (it.q.trim().ends-with(":") and it.a == "" and aseg.len() == 0) or bare or it.at("keep", default: false)
      if bindNext.at(pi) or heads { block(sticky: true, width: 100%)[#qablock] } else { qablock }
      v(T.at("qgap", default: 3pt))
    }
  }
}
#let exercise(title, parts, force: false) = keepwhole("ex", text(size: hs(14pt))[#title], qaparts(parts), force: force)
#let assessment(title, intro, parts, extra, force: false) = keepwhole("asmt", text(size: hs(14pt))[#title], {
  for line in intro [#par[#text(style: "italic")[#line]]; #v(2pt)]
  qaparts(parts)
  if extra.len() > 0 { v(2pt); for e in extra [#grid(columns: (10pt, 1fr), text(fill: T.asmt.border)[•], par[#e]); #v(1pt)] }
}, force: force)
