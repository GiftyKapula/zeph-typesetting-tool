// Generic "drop a .docx, get a typeset PDF" runner.
//
//   node src/typeset/typeset-docx.js "path/to/file.docx"          # one file
//   node src/typeset/typeset-docx.js                              # scan folders
//   node src/typeset/typeset-docx.js "file.docx" --theme tech     # pick a palette
//
// It reads any (non-typeset) Word document with import-docx.js, emits Typst
// markup against generic-template.typ (styled by a theme from themes.js), and
// compiles a clean, professionally laid-out PDF into output/.
const fs = require("fs");
const path = require("path");
const os = require("os");
const { NodeCompiler } = require("@myriaddreamin/typst-ts-node-compiler");
const { importDocx, fixBoxTitleSpelling, isProseSentence } = require("./import-docx.js");
const { THEMES, autoTheme, themeTypst, tgCoverSignature, tgCoverPrimary } = require("./themes.js");
const { enhanceLineArt, cropImage, rotateImage, emfToPng, toPrintJpeg } = require("./image-enhance.js");
const { stripWatermark } = require("./dewatermark.js");
const { proseIssues, fixQuestionMark } = require("./british-english.js");
const { writeManuscriptMarkdown } = require("./docx-to-markdown.js");

const ROOT = path.join(__dirname, "..", "..");
const INPUT_DIRS = [path.join(ROOT, "input"), path.join(ROOT, "books-to-typeset")];
const OUTPUT_DIR = path.join(ROOT, "output");

// Escape a JS string for a Typst double-quoted string literal.
const S = (s) => '"' + String(s ?? "").replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '"';

// Typst array literal: a trailing-comma list, but EMPTY must be "()" not "(,)"
// (a lone comma is a syntax error). `el` formats each element.
const arr = (xs, el) => (xs.length ? "(" + xs.map(el).join(", ") + ",)" : "()");

// A fill-in blank is a run of underscores the author typed for the learner to write
// on. Underscores carry NO break opportunity in Typst, so a run of ordinary length
// is a single atomic token: it either stays put or, if it doesn't fit, moves whole
// to the next line — never splits (reviewers want the blank on one line, not spread
// across two). Only a pathologically long run needs help: past SAFE_ATOMIC_MAX it
// could be wider than the whole column and shoot off the page margin with nowhere to
// wrap to, so beyond that length we fall back to a zero-width space (U+200B, no
// width) after every underscore, letting it wrap internally rather than overflow.
const zwspBlanks = (t) => t.replace(/_+/g, (run) => {
  const SAFE_ATOMIC_MAX = 50;
  return run.length <= SAFE_ATOMIC_MAX ? run : Array.from(run).join("\u200B");
});

// A cross-reference is one unit: "Table 4", "Fig. 12", "Exercise 3" take a no-break
// space, or a line ending on "Table" starts the next with "4." and reads as a
// numbered item (Commerce Form 2 LB, Learning Activity 23). Applied only here, as
// the text is written out, so every JS-side pattern still sees an ordinary space.
// The same goes for a document reference and a number range: Typst may break after a
// slash or an en dash, so "MS/LPO/027" ended a line on "MS/" and "(1–4)" on "(1–"
// (Commerce Form 1 TG, round 1, five marks). A word joiner after the slash in a
// capital-letter code, and after the dash between two numbers, keeps each one whole.
const glueRefs = (t) => glueXRefs(t)
  .replace(/\b[A-Z]{1,5}(?:\/[A-Z0-9]{1,8})+\b/g, (m) => m.replace(/\//g, "/⁠"))
  .replace(/(\d)([–-])(?=\d)/g, "$1$2⁠");
const glueXRefs = (t) => t.replace(/\b(Table|Tables|Fig\.|Figure|Figures|Exercise|Activity|Topic|Sub-topic|Unit|Chapter|Question|page)[ \t]+(?=\d)/g, "$1 ");

// segments [{t,b,it,c}] -> Typst array of dicts. A math segment carries Typst
// math source (m: true) rendered via eval(mode: "math"); display: true is a
// block equation.
const segArr = (segs) => arr(segs, (s) =>
  s.fr ? `(fr: true)`
  : s.brk ? `(brk: true)`
  : s.m ? `(m: true, display: ${s.display ? "true" : "false"}, t: ${S(s.t)})`
      : `(t: ${S(zwspBlanks(glueRefs(s.t)))}, b: ${s.b ? "true" : "false"}, it: ${s.it ? "true" : "false"}, c: ${s.c ? S(s.c) : "none"}${s.u ? ", u: true" : ""}${s.hw ? ", hw: true" : ""}${s.mono ? ", mono: true" : ""}${s.lab ? ", lab: true" : ""})`);

const strArr = (a) => arr(a, S);
// A box title/heading is USUALLY plain text (-> a Typst string literal via S()).
// But when the title paragraph carried a real embedded equation, import-docx.js
// hands through the paragraph's original formatted segs (`*Segs`) instead of the
// flattened plain mirror — render those with the template's `segs()` (the same
// math-aware per-segment renderer a normal paragraph body uses) so the equation
// typesets instead of its raw Typst math source leaking onto the page as text.
const titleContent = (text, segs) => (segs && segs.length) ? `segs(${segArr(segs)})` : S(text);
// A multi-column word-list grid built from space-separated columns (see columnizeLists).
// rows: [{ marker, cells:[...], style }]. Emits marker + cells for the Typst colgrid.
const colgridArg = (b) => `rows: ${arr(b.rows, (r) => `(marker: ${S(r.marker || "")}, cells: ${strArr(r.cells)})`)}, ncol: ${b.ncol}, hasMarker: ${b.hasMarker ? "true" : "false"}${b.header ? `, header: ${strArr(b.header)}` : ""}`;
const EMPTY_CELL = { text: "", imgs: [] };
const cellImgs = (imgs) => arr(imgs || [], (im) => `(file: ${S("_media/" + im.file)}, w: ${im.w || 0})`);
// Rich table cell: text plus any images it contains (and rich segments with
// math when the cell holds an equation).
const cellArr = (c) => `(text: ${S(glueRefs(c.text || ""))}, imgs: ${cellImgs(c.imgs)}${c.segs ? `, seg: ${segArr(c.segs)}` : ""}${c.colsum ? `, colsum: (rows: ${strArr(c.colsum.rows)}, answer: ${strArr(c.colsum.answer)})` : ""}${c.subs && c.subs.length ? `, subs: (${c.subs.map(rowArr).join(", ")},)` : ""}${Array.isArray(c.colw) ? `, colw: (${c.colw.map(Number).join(", ")},)` : ""})`;
const normRows = (rows) => { const n = Math.max(0, ...rows.map((r) => r.length)); return rows.map((r) => r.concat(Array(n - r.length).fill(EMPTY_CELL))); };
const rowArr = (rows) => arr(normRows(rows), (r) => arr(r, cellArr));
const imgArr = (imgs) => arr(imgs, (im) => `(file: ${S("_media/" + im.file)}, w: ${im.w || 0}, tall: ${im.tall ? "true" : "false"}, cap: ${im.caption ? S(im.caption) : "none"}, hmm: ${im.hmm || 0})`);
// Ordered questions + lead-ins + reference tables + diagrams (preserves position).
const partsArr = (parts) => arr(parts, (p) =>
  p.kind === "colsum" ? `(kind: "colsum", rows: ${strArr(p.rows || [])}, answer: ${strArr(p.answerRows || [])}, marker: ${S(p.marker || "")})`
  : p.kind === "table" ? `(kind: "table", r: ${rowArr(p.rows)}, marker: ${S(p.marker || "")}${p.sheet ? ", sheet: true" : ""}${p.header ? ", hdr: true" : ""})`
  : p.kind === "image" ? `(kind: "image", images: ${imgArr(p.images)}, marker: ${S(p.marker || "")})`
  : p.kind === "lead" ? `(kind: "lead", q: ${S(p.q)}, qseg: ${segArr(p.qseg || [])}, indent: ${p.indent ? "true" : "false"}${p.align ? `, align: ${S(p.align)}` : ""}${p.whole ? ", whole: true" : ""}${p.keepNext ? ", keep: true" : ""}${p.small ? ", small: true" : ""})`
  // a run of space-separated columns inside an exercise (e.g. a place-value chart:
  // "352 ___ ___ ___") that columnizeLists turned into a grid — emit it as a colgrid
  // part so qaparts renders the aligned columns instead of dropping to an empty q.
  : (p.k === "colgrid" || p.kind === "colgrid") ? `(kind: "colgrid", ${colgridArg(p)})`
  : `(kind: "q", q: ${S(p.q)}, qseg: ${segArr(p.qseg || [])}, a: ${S(p.a)}, aseg: ${segArr(p.aseg || [])}, marker: ${S(p.marker || "")}, depth: ${p.depth || 0}${p.keepNext ? ", keep: true" : ""})`);
// A question's ANSWER SURFACE: the row of lettered choices a learner picks from
// ("a) Ladder  b) Slide  c) Rope"), or the sentence with a blank to fill in ("We
// should take ______ when using playground equipment."). A manuscript types it either
// glued onto the question's own paragraph or as a paragraph of its own; only the glued
// form used to end up in the question's text column, the loose form dropping back to
// the left margin as though it answered no question at all. Recognised in one place so
// the box path (markSubLists) and the top-level path (emit) agree on what one is.
const OPTROW_RE = /^\s*\(?[a-z]\)\s+\S/i;
const BLANK_RE = /_{3,}/;
const isAnswerSurface = (b) => {
  if (!b || b.t !== "para" || !Array.isArray(b.segs)) return false;
  const t = b.segs.map((s) => s.t || "").join("");
  return !!t.trim() && (OPTROW_RE.test(t) || BLANK_RE.test(t));
};

// Mixed box body: paragraphs, sub-headings, list items, images and nested
// tables, in order. (Sub-headings/list items appear when a flowing section — a
// primary Teacher's Guide activity — is boxed after import.)
// Mark sub-lists inside a box body. Authors write a question ("2. Copy the following
// words…") and then answer options as a SEPARATE Word list, which restarts at 1. Word
// keeps both at outline level 0 (only the numId differs), so nothing in the manuscript
// says "nested" — but a numbered list that restarts at 1 directly under an earlier
// numbered item is, in reading terms, that item's sub-list. Indent it one step so it
// sits under its question instead of looking like a sibling.
function markSubLists(blks) {
  // classify a list marker: a number ("1.", "(2)"), a letter ("a)", "b.") or bullet.
  const parse = (b) => {
    const mk = ((b && b.marker) || "").trim();
    let m;
    if ((m = mk.match(/^\(?(\d+)[.)]?$/))) return { kind: "num", n: +m[1] };
    if ((m = mk.match(/^\(?([A-Za-z])[.)]?$/))) return { kind: "alpha", n: m[1].toLowerCase().charCodeAt(0) - 96 };
    return null;
  };
  const isList = (b) => b && (b.t === "listitem" || (b.t === "para" && b.marker && b.isList));
  // ---- the first option Word's autoformat ate ---------------------------------
  // A two-choice question is typed as one line — "(a) Stove (b) Hummer" — inside a
  // Word list item. Word's autoformat reads that leading "(a)" as a list marker,
  // swallows it, and makes the paragraph the FIRST item of its own level; only the
  // "(b)" the author typed survives in the text. What the page then shows depends on
  // nothing but which numbering definition the author's list happened to use. The
  // Grade 1 CTS Learner's Book has nine of these: five sit in lists whose sub-level
  // is lowerLetter and print "(a) Stove (b) Hummer", the other four sit in decimal
  // ones and print "1. Reeds (b) clay" — the same element, two looks, in one book,
  // and in the decimal form the learner is offered a choice whose first option has
  // no letter to name it by.
  //
  // Restore the letter the author typed. Deliberately narrow, like the importer's
  // other glued-option passes: the item's own text must carry a bare "(b)" followed
  // by real words and no "(a)" of its own (so prose that merely mentions "(b)" is
  // left alone), and the item must be the first at its level — which is exactly what
  // a swallowed "(a)" makes it, and what every genuine case is.
  const OPT_B = /\(b\)\s*\S/i;
  for (const b of blks) {
    if (!isList(b)) continue;
    const mk = ((b && b.marker) || "").trim();
    if (!/^\(?1[.)]?$/.test(mk)) continue;                  // not the first item at its level
    const t = (b.segs || []).map((s) => (s && !s.m && s.t) || "").join("")
      || (typeof b.plain === "string" ? b.plain : "") || (typeof b.text === "string" ? b.text : "");
    const at = t.search(/\(b\)/i);
    if (at < 1 || !OPT_B.test(t) || /\(a\)/i.test(t)) continue;
    if (!t.slice(0, at).trim()) continue;                   // nothing for option (a) to name
    b.marker = "(a)";
  }
  // only a heading or a fresh box resets the grouping; a plain paragraph, image or
  // table can sit between a question and its options ("Look at the picture" + image
  // + a/b/c) without ending the question.
  // A short, fully-BOLD paragraph is a run-in sub-heading — "Individual Work",
  // "Group Work", "Task 2: Extracting a Compressed Folder" — even though it never
  // became a real heading block, and it ends the list above it exactly as a heading
  // would. Without this, an activity's second list was read as a sub-list of its
  // first and indented one level, leaving two sibling lists in one box at different
  // left edges. This catches what the numId/depth test below cannot: the ICT Form 2
  // Teacher's Guide writes one activity's "Individual Work" list at Word ilvl 0 and
  // its "Group Work" list at ilvl 1, so by depth alone the second looks nested.
  // Requires EVERY run to be bold, so a bold lead-in on ordinary prose
  // ("Teacher's Role: Provide each learner with…") is not mistaken for a heading.
  const boldHead = (b) => {
    if (!b || b.t !== "para" || !Array.isArray(b.segs) || !b.segs.length) return false;
    const txt = b.segs.map((s) => s.t || "").join("").trim();
    if (!txt || txt.length > 60) return false;
    return b.segs.every((s) => !(s.t || "").trim() || s.b);
  };
  const breaks = (b) => b && (b.t === "head" || b.t === "label" || /^h[123]$/.test(b.t)
    || b.t === "framedsection" || b.t === "activity" || b.t === "box"|| boldHead(b));
  // A "1." arriving while a top-level list is still open is USUALLY a sub-list
  // restarting underneath it ("1. … a) … 1. 2."). It is NOT when Word says the item
  // belongs to a different numbered list (its own numId) and that list is not
  // NESTED under the open one. A Teacher's Guide activity does this constantly: an
  // "Individual Work" run of 1., 2., 3., a bold lead-in, then a "Group Work" run
  // that starts again at 1. Treating the second run as a sub-list indented it one
  // level, so two top-level lists in the same box marched down the page at
  // different left edges.
  //
  // Depth is compared RELATIVELY (`lvl <= topLvl`), never against zero. Word's ilvl
  // is not a reliable absolute in hand-built manuscripts: the ICT Form 2 Teacher's
  // Guide writes one activity's two lists at ilvl 0 and the next activity's two at
  // ilvl 1, both meaning "top level here". What does hold either way is that a
  // genuinely nested list sits DEEPER than the list it hangs off, so an item no
  // deeper than the open top-level run is a sibling list, not a child of it.
  const newList = (b, topId, topLvl) => b.numId != null && topId != null
    && b.numId !== topId && (b.lvl == null || topLvl == null || b.lvl <= topLvl);
  let top = 0;   // last TOP-level number seen (0 = none / reset)
  let sub = 0;   // last sub-level index (numeric value or letter position); 0 = not in a sub-list
  let topId = null, topLvl = null;   // Word numId/ilvl of the open top-level list
  for (const b of blks) {
    if (!b || typeof b !== "object") continue;
    if (!isList(b)) { if (breaks(b)) { top = 0; sub = 0; topId = null; topLvl = null; } continue; }
    const p = parse(b);
    if (!p) { if (top > 0) b._sub = 1; continue; }                 // a bullet under a numbered parent is a sub-item
    if (p.kind === "alpha") {                                       // letters are always the sub level
      if (top > 0 || sub > 0) { b._sub = 1; sub = p.n; }
      continue;
    }
    // Continues a numeric sub-list — UNLESS Word itself says this item belongs to the
    // open TOP-level list, at that list's own level. A question set interleaves the two
    // constantly: "1. ‘Thank you’ … are words that are ____" (the top list), its options
    // "(a) Polite (b) harsh" (a sub-list of its own), then "2. Being kind to ____ makes
    // them feel welcome" — which is the SAME numId and ilvl as question 1 and plainly its
    // sibling, but whose number happens to be one past the option list's count, so it was
    // read as more of the options and indented under them. Three exercises in the Grade 1
    // CTS Learner's Book lost their second question that way, each landing a step to the
    // right of the first with the options stacked above it. A genuine restarting sub-list
    // ("1. … a) … 1. 2.") carries a different numId, or a deeper ilvl, so it still matches.
    const ownTopList = b.numId != null && topId != null && b.numId === topId
      && (b.lvl == null || topLvl == null || b.lvl === topLvl);
    if (sub > 0 && p.n === sub + 1 && !ownTopList) { b._sub = 1; sub = p.n; continue; }
    if (top > 0 && p.n === 1 && !newList(b, topId, topLvl)) { b._sub = 1; sub = 1; continue; }   // numeric sub-list restarting at 1
    top = p.n; sub = 0;                                                    // a top-level item
    if (b.numId != null) { topId = b.numId; topLvl = b.lvl != null ? b.lvl : null; }
  }
  // ---- a list introduced by an item ending ":" sits one level under it ------------
  // "iii. Learners classify the utensils into:" followed by "1. Serving utensils, 2. …",
  // or "ii. Categorise each … into one of the following:" followed by "a. … b. … c.":
  // the run that follows is that item's own sub-list, whatever level the passes above
  // gave it. Both came out at the same indent as their lead item in the Food and
  // Nutrition Form 2 Teacher's Guide (four lists), reading as siblings of it. The run is
  // the items of the NEW numbering style straight after the lead; it ends at the first
  // item in any other style or at anything that is not a list item.
  {
    const styleOf = (b) => {
      const mk = ((b && b.marker) || "").trim();
      if (!mk || mk === "•") return "bullet";
      if (/^\(?\d+[.)]?$/.test(mk)) return "num";
      if (/^\(?(i|ii|iii|iv|v|vi|vii|viii|ix|x)[.)]?$/i.test(mk)) return "roman";
      if (/^\(?[a-z][.)]?$/i.test(mk)) return "alpha";
      return "other";
    };
    const textOf = (b) => (b.segs || []).map((s) => (s && !s.m && s.t) || "").join("").trim();
    for (let i = 0; i + 1 < blks.length; i++) {
      const lead = blks[i];
      if (!isList(lead) || !/:$/.test(textOf(lead))) continue;
      const st = styleOf(lead), next = blks[i + 1];
      if (!isList(next) || styleOf(next) === st || styleOf(next) === "bullet") continue;
      const subSt = styleOf(next), lvl = (lead._sub || 0) + 1;
      for (let j = i + 1; j < blks.length && isList(blks[j]) && styleOf(blks[j]) === subSt; j++) {
        if ((blks[j]._sub || 0) < lvl) blks[j]._sub = lvl;
      }
    }
  }
  // ---- a question's answer surface belongs in the question's own text column ----
  // An EXERCISE question is followed by the surface the learner answers on: a row of
  // lettered choices ("a) Ladder  b) Slide  c) Rope") or a sentence with a blank to fill
  // in ("We should take ______ when using playground equipment."). A manuscript types
  // that surface either glued onto the question's own paragraph or as a paragraph of
  // its own, and the two used to render completely differently: glued, it stayed inside
  // the numbered item and lined up under the question's text; loose, it fell back to the
  // box's left margin, out of the column, reading as though it answered no question at
  // all. One EXERCISE in the Grade 1 CTS Learner's Book showed both forms three lines
  // apart — thirteen loose choice rows and five loose fill-in lines across the book. The
  // writer's typing is not a layout decision, so mark the loose form here and let it be
  // set in the same column as the item it answers.
  //
  // Only a surface that follows its item IMMEDIATELY (or follows another such surface)
  // is attached. Anything else in between ends the question: a closing remark sitting
  // after the last item of a box ("People buy and sell goods every day.") answers
  // nothing and must keep the box's own left margin.
  {
    let host = null;                              // indent level of the open list item
    for (const b of blks) {
      if (!b || typeof b !== "object") continue;
      if (isList(b)) { host = b._sub ? b._sub : 0; continue; }
      if (host !== null && isAnswerSurface(b)) { b._cont = host; continue; }
      // A picture, a table or a caption may stand BETWEEN a question and the choices it
      // offers — "1. Identify the following materials:", the four photographs, then
      // "(a) Leather (b) Reeds (c) Wood (d) Clay" — and does not end the question; the
      // same allowance the sub-list grouping above already makes. Anything else does.
      if (b.t === "img" || b.t === "image" || b.t === "imagerow" || b.t === "table" || b.t === "figcaption") continue;
      host = null;
    }
  }
  return blks;
}
// A picture set beside the text (`sidefig`) has no form inside a box, and fell through
// to the empty-paragraph case below: the picture AND every line beside it vanished
// (Literature in English Form 5 LB, Unit 8 "Learner Activity 12": the tree picture, the
// saying, the instruction and three of its five questions). Inside a box it is set as
// the picture, then its text.
const unSidefig = (blks) => blks.flatMap((b) => (b && b.t === "sidefig")
  ? [{ t: "img", images: (b.images || []).map((im) => ({ ...im, side: undefined })) }, ...unSidefig(b.body || [])]
  : [b]);
const bodyArr = (blks) => arr(markSubLists(unSidefig(blks)), (b) =>
  b.t === "table" ? `(k: "table", r: ${rowArr(b.rows)}${b.noHeader ? ", nohdr: true" : ""}${b.sheet ? ", sheet: true" : ""})`
  : (b.t === "img" || b.t === "imagerow") ? `(k: "img", images: ${imgArr(b.images)})`
  : b.t === "image" ? `(k: "img", images: ${imgArr([{ file: b.file, w: b.w, tall: b.tall, caption: b.caption, hmm: b.hmm }])})`
  : (b.t === "head" || b.t === "label" || b.t === "h3") ? `(k: "head", t: ${S(b.text || "")}${b.align === "center" ? ", center: true" : ""})`
  : b.t === "figcaption" ? `(k: "para", s: ${segArr([{ t: b.text || "", b: false, it: false, c: null }])})`
  : b.t === "listitem" ? `(k: "list", marker: ${S(b.marker || "•")}, s: ${segArr(b.segs)}${b._sub ? `, indent: ${b._sub}` : ""})`
  // a paragraph the writer made a real Word list item (a numbered activity question
  // or a bullet) keeps its marker instead of flattening to a plain line.
  : (b.t === "para" && b.marker && b.isList) ? `(k: "list", marker: ${S(b.marker)}, s: ${segArr(b.segs)}${b._sub ? `, indent: ${b._sub}` : ""})`
  : (b.k === "colgrid" || b.t === "colgrid") ? `(k: "colgrid", ${colgridArg(b)})`
  : b.t === "colsum" ? `(k: "colsum", rows: ${strArr(b.rows || [])}, answer: ${strArr(b.answerRows || [])})`
  : `(k: "para", s: ${segArr(b.segs || [])}${b._cont != null ? `, cont: ${b._cont}` : ""})`);
// Tolerates the colon landing on either side of the number ("TOPIC 1.4: Title" —
// the house form — as well as a manuscript that instead types "TOPIC: 1.4 Title").
const TOPIC_RE = /^TOPIC\s*:?\s*([\d.]+)\s*:?\s*(.+)$/i;

// A paragraph that is PURELY worked math (every segment is an equation) — the
// continuation lines of a numbered solution step, which should indent under it.
const isPureMath = (b) => (b.t === "para") && Array.isArray(b.segs) && b.segs.length > 0
  && b.segs.every((s) => s && s.m) && !b.align;

// How a list item is written out. There are two places that emit one — here for an
// ordinary item, and the sticky-grouping branch that braces a heading to the first
// items of its run — and they must agree: the grouped copy used to be built by its own
// one-line helper, which knew nothing of the item's nesting level, so a sub-list lost
// its indent precisely when it happened to fall at the top or bottom of a run. Build
// the call in one place so the two cannot drift.
const listitemCall = (x) => `#listitem(${segArr(x.segs)}, ${S(x.marker || "•")}${x._sub ? `, indent: ${x._sub}` : ""})\n`;

function emit(blocks) {
  // A nested list needs marking OUTSIDE a box as much as inside one. markSubLists has
  // always run over a box's body (see bodyArr) but never over the blocks between the
  // boxes, and listitem() had no indent to give them anyway — so a sub-list typed under
  // a plain numbered question was set flat, at the same left edge and in its own
  // numbering: the Grade 1 CTS Learner's Book asks "2. How are the learners in the
  // pictures" and follows it with Standing / Sitting / Kneeling / Walking / Lifting,
  // which printed as 1, 2, 1, 2, 3, 4, 5, 3 down one column with nothing to say which
  // 1 belonged to which question. Same pass, same 18pt step as inside a box, so a
  // nested list reads the same wherever it sits.
  blocks = markSubLists(blocks);
  let out = "";
  // Tracks whether the current run still belongs under a numbered list item, so a
  // following stand-alone equation is indented under that step rather than reset to
  // the left margin. A numeric/lettered marker opens the run; a pure-math paragraph
  // continues it; anything else closes it.
  let underStep = false;
  for (let bi = 0; bi < blocks.length; bi++) {
    const b = blocks[bi];
    const nextB = blocks[bi + 1];
    // A figure directly follows this block? Used to keep a short label with its
    // picture. Restricted to genuine figure LABELS — "(a) Histogram", "Fig 2:",
    // "Diagram B" — because a lesson/section heading stuck to a tall illustration
    // drags the whole group to the next page and leaves a near-empty page behind
    // the unit banner (the heading is already `sticky` in its own right).
    const FIGLABEL = /^(\(?[a-z]\)|fig(ure)?\.?\s*\d+|diagram\s*\w?|table\s*\d+|picture\s*\d+)\b/i;
    const nextIsImg = nextB && (nextB.t === "image" || nextB.t === "imagerow");
    // A "Table N: …" caption belongs to the table under it exactly as a figure label
    // belongs to its picture. dtable keeps a short table unbreakable, so a table that
    // did not fit in the rest of the page moved to the next one and left its caption
    // stranded at the foot of the previous page above half a page of white — printed
    // p100 of the Geography Form 2 Learner's Book did precisely that. The allowance is
    // wider than a figure label's because a table caption routinely names its columns
    // ("Table 17: Relationship between Agriculture and Agro-Ecological Regions in
    // Zambia") and would otherwise fall straight back through the 60-character gate.
    const nextIsTable = nextB && nextB.t === "table";
    // also a prefixed / lettered number: "Table TG 3.1.1", "Table TG A.8" (ICT Form 3 TG)
    const TBLCAP = /^(?:table|TABLE|Table)\s*(?:[A-Z]{2,3}\s+)?(?:\d|[A-Z]{1,4}\.\d)/;
    const capOfTable = (t) => nextIsTable && TBLCAP.test(t) && t.length > 0 && t.length <= 120;
    // A table caption is often written on TWO lines — the business that owns the
    // statement on the first, the statement and its date on the second:
    //   Mubita Traders’
    //   Trial Balance as at 31 December 20X6
    //   [the table]
    // The second line is a heading and so is sticky already, and it duly travelled to
    // the next page with its table — but the first line is an ordinary short paragraph,
    // so it stayed behind alone at the foot of the previous page, reading as a stray
    // fragment under the preceding section. Keep the owner line with the caption it
    // opens. Deliberately narrow: the line must be short, carry no sentence-ending
    // punctuation (so a real sentence that merely happens to precede a captioned table
    // is left alone), and the thing it sits above must itself be the heading of a table.
    const nextIsTableCap = nextB && (nextB.t === "head" || nextB.t === "label"
      || nextB.t === "h2" || nextB.t === "h3")
      && blocks[bi + 2] && blocks[bi + 2].t === "table";
    const capOpener = (t) => nextIsTableCap && t.length > 0 && t.length <= 80 && !/[.!?:;]$/.test(t);
    const stickyWrap = (s) => `#block(sticky: true)[${s.trim()}]\n`;
    // Indent a pure-math continuation under the numbered step it belongs to.
    if (underStep && isPureMath(b)) { out += `#contmath(${segArr(b.segs)})\n`; continue; }
    // …and the same for the answer surface of a numbered question — the exact situation
    // contmath() already handles for maths: it belongs under the step it answers, not back
    // at the left margin. Left outside this gate, a LET'S DO step's lettered choices stood
    // at the margin while the very same choices set inside an EXERCISE box lined up right.
    if (underStep && isAnswerSurface(b)) { out += `#contline(${segArr(b.segs)})\n`; continue; }
    if (b.t === "listitem" && b.marker && b.marker !== "•") underStep = true;
    // A picture, a table or a caption between the step and what continues it does not
    // close the step: "1. Identify the following materials:" is followed by the four
    // photographs and only then by "(a) Leather (b) Reeds (c) Wood (d) Clay", which
    // belongs to that step as much as if the figure were not there. Same allowance the
    // box path makes; a vspace or a page break never closed a step either.
    else if (b.t !== "vspace" && b.t !== "pagebreak"
      && b.t !== "img" && b.t !== "image" && b.t !== "imagerow"
      && b.t !== "table" && b.t !== "figcaption") underStep = false;
    switch (b.t) {
      case "cover": {
        const logo = b.logo ? `(file: ${S(b.logo.file)})` : "none";
        const hero = b.hero ? `(file: ${S(b.hero.file)}, w: ${b.hero.w || 0}, h: ${b.hero.h || 0})` : "none";
        out += `#cover(${strArr(b.lines)}, ${strArr(b.byline || [])}, ${hero}, ${logo}, ${b.isbn ? S(b.isbn) : "none"}, finished: ${b.finished ? "true" : "false"})\n`; break;
      }
      case "toc": out += `#tableofcontents()\n`; break;
      case "titlepage": {
        const hero = b.hero ? `(file: ${S(b.hero.file)})` : "none";
        const logo = b.logo ? `(file: ${S(b.logo.file)})` : "none";
        out += `#titlepage(${strArr(b.lines || [])}, ${strArr(b.byline || [])}, hero: ${hero}, logo: ${logo})\n`; break;
      }
      case "imprint": out += `#imprint(${S(String(b.year || ""))}, ${b.isbn ? S(b.isbn) : "none"})\n`; break;
      case "divider": out += `#divider(${S(b.text || "")})\n`; break;
      // pagebreak FIRST so the counter/numbering reset lands on the NEW page, not
      // the trailing previous one. Roman counting begins (silently) on the title
      // page = i; it becomes VISIBLE at the first prose front-matter page (so the
      // title/copyright/contents pages count as i, ii, iii… but print no number,
      // and e.g. The Authors lands on v); the body restarts arabic at 1 on Unit 1.
      case "titlestart": out += `#pagebreak(weak: true)\n#counter(page).update(1)\n#set page(numbering: "i")\n`; break;
      // the prose front matter (Authors onward) gets a clear gap between
      // paragraphs; applied here (not on the title page, whose designed title
      // block must keep its own spacing) and reset to normal at the first unit.
      case "showpage": out += `#pagebreak(weak: true)\n#pgvisible.update(true)\n#set par(spacing: ${b.spacing || "1.9em"})\n`; break;
      case "bodystart": out += `#pagebreak(weak: true)\n#counter(page).update(1)\n#set page(numbering: "1")\n#set par(spacing: 0.86em)\n`; break;
      case "sigspace": out += b.h ? `#v(${b.h}, weak: true)\n` : `#sigspace()\n`; break;
      case "signature": out += `#signature(${arr(b.lines, (l) => `(text: ${S(l.text)}, bold: ${l.bold ? "true" : "false"})`)}${b.img ? `, img: ${S("_media/" + b.img.file)}, imgh: ${b.img.h}` : ""})\n`; break;
      case "backcover": out += `#backcover(${strArr(b.lines || [])}, ${b.logo ? `(file: ${S(b.logo.file)})` : "none"}, ${b.isbn ? S(b.isbn) : "none"})\n`; break;
      case "h1": {
        const m = b.text.match(TOPIC_RE);
        // The contents list prints this banner's FULL title, so it must be spelled the
        // house way rather than however the writer happened to type it. Manuscripts are
        // not consistent about the colon after the topic number: the Grade 1 CTS
        // Learner's Book types seventeen of its twenty topics "TOPIC 4: MATERIALS" and
        // the other three "TOPIC 2 DRAWING AND COLOURING", "TOPIC 3 TOOLS AND EQUIPMENT"
        // and "TOPIC 14 NEEDLEWORK" — and the contents page showed exactly that, three
        // lines out of step with the seventeen around them. The banner itself is
        // unaffected (it sets the number and the title in separate cells), so this is
        // purely about the contents entry; rebuild it from the parts the regex has
        // already split out, so every topic in every book reads the same.
        const topicfull = m ? `TOPIC ${m[1].replace(/[.:]+$/, "")}: ${m[2].trim()}` : "";
        if (m) out += `#topicbanner(${S(m[1].replace(/\.+$/, ""))}, ${S(m[2].trim())}, ${S(topicfull)}${b.nobreak ? ", nobrk: true" : ""})\n`;
        else out += `#sectionhead(${S(b.text)})\n`;
        // `backmatterSpacing` (set as bmSpacing by its override pass): the glossary and the
        // references take one tighter line/entry spacing, so a section running a line or two
        // past its page fits without either section looking different from the other.
        if (b.bmSpacing) out += `#set par(leading: ${b.bmSpacing.leading || "0.6em"}, spacing: ${b.bmSpacing.spacing || "0.7em"})\n`;
        break;
      }
      // The punctuation a writer leaves after a sub-topic's number is dropped so every
      // sub-topic in a book reads the same. It used to strip only a full stop, which is
      // what most manuscripts type — but Geography Form 2 writes "Sub-Topic: 2.1.4:
      // Relief" for one of its twenty-one sub-topics, and that lone colon survived into
      // the heading and the contents ("SUB-TOPIC 2.1.4: RELIEF" standing among
      // "SUB-TOPIC 2.1.5 DRAINAGE FEATURES" and the rest). A colon there is the same
      // slip as a full stop, so both go — and so does the pair: Geography Form 1 TG
      // (Nov 2026) types "Subtopic 1.1.1.: Geography", which a one-character strip left
      // as "SUB-TOPIC 1.1.1.:" in the heading and the contents. The gap after the number
      // is closed to one space as well: Geography Form 4 TG types two after "4.5.2:",
      // which printed "SUB-TOPIC 4.5.2  SUSTAINABLE TOURISM" in the heading and contents.
      case "h2": out += `#subhead(${S(b.text.replace(/^Sub[-\s‐-―]*Topic\s*:?\s*/i, "Sub-Topic ").replace(/^(Sub-?Topic\s+\d+(?:\.\d+)*)[.:]*\s+/i, "$1 "))}${b.nobreak ? ", nobrk: true" : ""})\n`; break;
      case "h3": case "head": {
        // A head marked as a styled (but page-break-free, un-outlined) section — e.g. a
        // front-matter ACRONYMS / COMPETENCES heading that must share the page below the
        // table it follows — renders with the section-heading look, not a plain sub-head.
        if (b.styleSection) { out += `#sectionhead(${S(b.text)}, brk: false, outlined: false)\n`; break; }
        const h = `#head(${S(b.text)}${b.align === "center" ? `, al: "center"` : ""}${b.black ? `, black: true` : ""}${b.headColor ? `, col: ${S(b.headColor)}` : ""})\n`;
        // ---- keep a body HEADING with the LIST it introduces ----
        // The same rule renderbody applies inside a box, which a body list never reaches:
        // "Teacher's Brief Notes" and its bullets are emitted here as a flat run of
        // #head + #listitem calls, so a page break fell wherever the page ran out and cut
        // a single bullet off from the rest of its list ("• Refer to the Grade 1 Learner's
        // Book, pages 18-19 …" opening a page on its own, above the next heading). Making
        // the heading sticky did not reach this: sticky stops a heading from ENDING a page
        // and says nothing about where the list beneath it may then break.
        //
        // The run is not forced whole — that cost this book nine pages of white space when
        // tried, because a run that did not fit jumped off the page entire. Brace the two
        // ENDS instead and leave the middle free: the heading with its first two items, and
        // the last two items with each other, so a break can still fall inside the run but
        // never immediately after the first item or immediately before the last. Below four
        // items the braces would overlap, and the run is a few lines deep anyway, so it is
        // simply kept whole.
        const runEnd = (() => { let k = bi + 1; while (k < blocks.length && blocks[k].t === "listitem") k++; return k; })();
        const nItems = runEnd - (bi + 1);
        if (nItems >= 1 && !(nextIsImg && FIGLABEL.test((b.text || "").trim()) && (b.text || "").trim().length <= 60)) {
          const li = listitemCall;
          const items = blocks.slice(bi + 1, runEnd);
          const keep = (s) => `#block(breakable: false, width: 100%)[${s.trim()}]\n`;
          // Inside the wrapper the heading's own weak space above it is swallowed at the
          // block's top, so a heading kept with its list sat ~3pt closer to the text above
          // than every other heading ("Benefits of Technological Communication",
          // Hospitality Management Form 3 LB p. 105). With the book's `headListSpacing`
          // the same space is set OUTSIDE the wrapper. Opt-in: proofread books keep their
          // page breaks.
          if (HEAD_LIST_SPACING) out += `#if serieslike { v(13pt, weak: true) }\n`;
          if (nItems < 4) out += keep(h + items.map(li).join(""));
          else {
            out += keep(h + items.slice(0, 2).map(li).join(""));
            out += items.slice(2, nItems - 2).map(li).join("");
            out += keep(items.slice(nItems - 2).map(li).join(""));
          }
          // The loop tracks, per item, whether we are under a NUMBERED step, so a pure-math
          // continuation line can be indented beneath it. Consuming the run here skips that
          // bookkeeping, so carry it over from the run's last item by hand.
          const lastLi = items[items.length - 1];
          underStep = !!(lastLi.marker && lastLi.marker !== "•");
          bi = runEnd - 1;
          break;
        }
        // A short figure label ("(a) Histogram", "Figure 1") right before its picture
        // must not be orphaned at a page break — stick it to the image that follows.
        out += (nextIsImg && FIGLABEL.test((b.text || "").trim()) && (b.text || "").trim().length <= 60) ? stickyWrap(h) : h;
        break;
      }
      case "pagebreak": out += `#pagebreak(weak: true)\n`; break;
      case "label": {
        const l = `#lbl(${S(b.text)}${b.labelColor ? `, col: ${S(b.labelColor)}` : ""})\n`;
        // A label sitting directly above a picture is that picture's heading, so it
        // must travel with it. Unlike the head/para cases above, this is NOT limited to
        // figure labels: a label IS a heading here, and the ones that strand are the
        // ordinary section labels ("Songs", "Proverbs", "PRAISES"). When the picture
        // below was too tall for the rest of the page it jumped alone to the next one,
        // leaving the label as the last thing on a half-empty page and opening the
        // picture's page with no idea what it was showing.
        out += (nextIsImg && (b.text || "").trim().length <= 60) ? stickyWrap(l) : l;
        break;
      }
      case "para": {
        const p = `#para(${segArr(b.segs)}${b.align ? `, align: ${S(b.align)}` : ""}${b.drop ? `, drop: true` : ""}${b.hyphenate === false ? `, hyphenate: false` : ""})\n`;
        // Same for a short label paragraph (e.g. "(b) Frequency Polygon") sitting just
        // above its diagram — keep the two on the same page.
        const plain = (b.segs || []).map((s) => s.t || "").join("").trim();
        // A TABLE caption has to drop the same invisible page marker a figure caption does.
        // loentry() resolves each List-of-Figures / List-of-Tables line to a live page number
        // by querying the label its caption left behind (capmark(), see generic-template.typ),
        // and a figure caption gets one because it renders through figcaption(). A table
        // caption is an ordinary sticky paragraph with a bold "Table N:" label - the house
        // form - so it left no marker, every lookup missed, and each entry fell back to the
        // page number typed in the manuscript. Authors type none, so the Food and Nutrition
        // Form 2 Learner's Book printed its LIST OF TABLES with ten entries and not one page
        // number against them, facing a LIST OF FIGURES whose thirty-two all had one: the same
        // element set two ways, and half of it useless to a reader. The marker is metadata plus
        // a label, which occupies no space (measured: the caption and the table around it sit
        // at identical offsets with and without it), so this only ever adds the lookup.
        // A table the author pasted as a PICTURE carries the same "Table N:" caption, and its
        // List of Tables line needs the same marker (ICT Form 3 LB: Table 3.3.1.1 fell back to
        // the manuscript's page 67 while it printed on 71).
        const tblcap = capOfTable(plain) || (nextIsImg && /^table\s*\d+(?:\.\d+)*\s*:/i.test(plain) && plain.length <= 120);
        const pm0 = tblcap ? `#capmark(${S(plain)})` + p : p;
        // a short note that must not be split over a page turn (insertBlocks `keep`)
        const pm = b.keepWhole ? `#block(breakable: false)[${pm0.trim()}]\n` : pm0;
        // …but a "Table N:" line straight AFTER a table is that table's caption set below
        // it, and sticking it to a picture that happens to follow carried it away from its
        // table onto the next page (Civic Education Form 4 LB, Table 8).
        const capBelowTable = /^table\s*\d/i.test(plain) && blocks[bi - 1] && blocks[bi - 1].t === "table";
        out += (b.stickyNext || tblcap || capOpener(plain) || (nextIsImg && !capBelowTable && FIGLABEL.test(plain) && plain.length > 0 && plain.length <= 60)) ? stickyWrap(pm) : pm;
        break;
      }
      case "colsum": out += `#colsum(${strArr(b.rows || [])}, ${strArr(b.answerRows || [])})\n`; break;
      case "numbond": out += `#numbond(${S(b.whole)}, ${S(b.a)}, ${S(b.b)})\n`; break;
      case "vspace": out += `#v(${b.h || "6mm"})\n`; break;
      case "parspacing": out += `#set par(spacing: ${b.v})\n`; break;
      case "listitem": out += listitemCall(b); break;
      case "figcaption": {
        const fc = `#figcaption(${S(b.text)})\n`;
        out += capOfTable((b.text || "").trim()) ? stickyWrap(fc) : fc;
        break;
      }
      case "loentry": out += `#loentry(${S(b.num)}, ${S(b.title)}, ${S(b.page)})\n`; break;
      case "image": {
        // Keep a picture with the heading that titles it. Only a SUB-heading (h3/head)
        // counts: sticking an image to the next lesson/unit heading (h1/h2) dragged the
        // image and that heading onto the following page together, leaving the unit
        // banner alone on a near-empty page. A picture belongs with the heading ABOVE
        // it; the heading below starts new material and can break freely.
        // A LARGE picture is never made sticky: the heading below it is itself sticky
        // to its own content, so the chain (image + heading + body) grows taller than
        // a page and migrates as a unit, stranding the unit banner on a near-empty
        // page. Only a small picture — one that plausibly shares a page with the
        // heading it titles — is pinned.
        const nb = nextB;
        const big = (b.w || 0) >= 400 || b.tall;
        // A CAPTIONED picture is titled by its own caption, so the heading after it is new
        // material: pinned to it, the picture, the heading and an unbreakable table under
        // that heading moved as one and left half a page empty (ICT Form 3 TG, the model
        // answer above each "Marking guide: Section B").
        const sticky = !big && !b.caption && nb && (nb.t === "head" || nb.t === "h3" || nb.t === "para");
        out += `#figimg(${S("_media/" + b.file)}, ${b.w || 0}, ${b.tall ? "true" : "false"}, ${b.caption ? S(b.caption.replace(/ {2,}/g, " ")) : "none"}, sticky: ${sticky ? "true" : "false"}, hmm: ${b.hmm || 0})\n`; break;
      }
      case "imagerow": out += `#imagerow(${imgArr(b.images)})\n`; break;
      case "sidefig": out += `#sidefig(${S(b.side)}, ${b.frac || 0.4}, ${imgArr(b.images)}, ${bodyArr(b.body)})\n`; break;
      case "activity": out += `#activity(${titleContent(b.title, b.titleSegs)}, ${bodyArr(b.body)}, force: ${b.forceFreshPage ? "true" : "false"})\n`; break;
      case "fact": out += `#fact(${bodyArr(b.body)})\n`; break;
      case "keypoints": out += `#keypoints(${b.title ? titleContent(b.title, b.titleSegs) : "none"}, ${strArr(b.points)})\n`; break;
      case "exercise": out += `#exercise(${titleContent(b.heading, b.headingSegs)}, ${partsArr(b.parts || [])}, force: ${b.forceFreshPage ? "true" : "false"})\n`; break;
      case "assessment": out += `#assessment(${titleContent(b.title, b.titleSegs)}, ${strArr(b.intro || [])}, ${partsArr(b.parts || [])}, ${strArr(b.extra || [])}, force: ${b.forceFreshPage ? "true" : "false"})\n`; break;
      case "box": out += `#genericbox(${bodyArr(b.body)})\n`; break;
      case "framedsection": out += `#framedsection(${S(b.kind)}, ${S(b.title)}, ${bodyArr(b.body)})\n`; break;
      case "lessonmeta": out += `#lessonmeta(${S(b.title)}, ${bodyArr(b.body)})\n`; break;
      case "table": out += `#dtable(${rowArr(b.rows)}${b.noHeader ? ", noHeader: true" : ""}${b.sheet ? ", sheet: true" : ""})\n`; break;
      case "colgrid": out += `#colgrid(${colgridArg(b)})\n`; break;
      default: break;
    }
  }
  return out;
}

// A clean running-header title. Prefer the cover's subject line(s); otherwise
// clean the file name (drop anything after " - " and trailing codes/dates).
function deriveTitle(blocks, fallback) {
  const cover = blocks.find((b) => b.t === "cover");
  if (cover && cover.lines && cover.lines.length) {
    // e.g. ["TECHNOLOGY STUDIES", "GRADE 4", "LEARNER'S BOOK"] -> "Grade 4 Technology Studies"
    const subject = cover.lines[0];
    const grade = cover.lines.find((l) => /\bgrade\s+\d/i.test(l));
    const t = grade ? `${grade} ${subject}` : subject;
    return titleCase(t);
  }
  return titleCase(fallback.split(/\s+-\s+/)[0].replace(/[_\d]+\s*(LB|TB)?\s*$/i, "").trim());
}
function titleCase(s) {
  const small = new Set(["and", "of", "the", "in", "to", "for", "a"]);
  return s.toLowerCase().split(/\s+/).map((w, i) =>
    (i > 0 && small.has(w)) ? w : w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
}
// Title-case a "form|grade \d+"-shaped match, but first make sure the word and
// the digit are actually separated. The matching regexes deliberately tolerate
// a missing space (`\s*`, not `\s+`) so a filename like "PHYSICS.FORM2.ZEPH…"
// still gets recognised as Form 2 — but titleCase() alone doesn't insert one,
// so the un-spaced match rode straight through to the synthesised cover ("Form2")
// and the output folder name ("output/Form2/…"). Worse, downstream code that
// reads the grade back OFF the cover (the running-header "Form N …" pill) matches
// with `\s+` and requires the space, so a spaceless "Form2" failed that match
// silently and fell back to the theme's hardcoded "Form 4" placeholder — wrong for
// every Form 1-3 book sharing that theme. Normalising the space in HERE, once, at
// the source keeps every reader of the grade string correct.
function titleCaseGrade(s) {
  return titleCase(s.replace(/^(form|grade)(\d)/i, "$1 $2"));
}

// For the ZEPH "series" layout, restructure the front matter to match the house
// style: a repeated title page after the cover (where silent roman counting
// begins at i), then the Table of Contents, then the prose front matter where
// the roman number becomes visible (so The Authors lands on ~v), then the body
// restarting at arabic page 1 on the first unit. Also leaves room for a hand
// signature above the signatory's name on Foreword/Preface/Acknowledgements.
// Wrap each Learning Activity / Exercise / End-of-Topic Assessment (and its
// following content) in a bordered box. Used for primary Teacher's Guides whose
// writers left these as plain flowing text. A box starts at an activity/exercise/
// assessment heading and runs until the next such heading, the next topic/
// sub-topic, or a fresh content heading — internal labels (Teaching and Learning
// Materials, Teacher Facilitation Procedure, Teacher Notes, …) stay inside it.
// A manuscript's OWN framed box that ran on past the end of its activity.
//
// Where a writer draws the Learning Activity boxes by hand — a Word text box or a
// shaded single-cell table — the box's extent is whatever they happened to drag, and
// one box in a book usually swallows the sections that follow it. The Grade 1 CTS
// Teacher's Guide draws all 61, and in 60 of them the box closes after the facilitation
// procedure, leaving "Teacher's Brief Notes" and everything under it on white; in the
// 61st (Learning Activity 4, road safety) the text box was dragged further, so the
// brief notes printed inside the grey panel — the same element set two ways.
//
// Which headings belong OUTSIDE is not guessed from a word list: it is read off the
// book itself. Any heading the document sets at top level, outside every box, is one
// that escaped its box when it turns up bolded inside one — so the box is cut there and
// the remainder lifted back out to sit beside it. A book that genuinely keeps its notes
// inside its boxes never puts those headings at top level, so nothing matches and
// nothing moves.
const BOXKINDS = new Set(["activity", "exercise", "assessment"]);
function liftRunOnBoxSections(blocks) {
  const norm = (s) => String(s || "").replace(/\s+/g, " ").trim().toLowerCase();
  // The headings this document sets outside any box.
  const outside = new Set();
  for (const b of blocks) {
    if (!b || typeof b !== "object") continue;
    if (b.t === "head" || b.t === "label" || b.t === "h3") {
      const t = norm(b.text);
      if (t) outside.add(t);
    }
  }
  if (!outside.size) return;
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    if (!b || !BOXKINDS.has(b.t) || !Array.isArray(b.body)) continue;
    // Start at 1: a box whose FIRST body block is such a heading is a box the writer
    // opened on the heading itself, not one that ran on, and cutting it would empty it.
    const cut = b.body.findIndex((x, j) => j > 0 && x && x.t === "para"
      && Array.isArray(x.segs) && x.segs.length
      && x.segs.every((s) => s.m || !(s.t || "").trim() || s.b)
      && outside.has(norm(blockPlain(x))));
    if (cut < 1) continue;
    // Not inside the box's own answers. Under a "Possible answers" line, a bold line is
    // how the answer key is laid out, and it can echo a section heading of the same
    // name: Learning Activity 2 of the RE Form 3 Teacher's Guide answers "Possible
    // answers / Causes of Suffering / • …", directly below the section "Causes of
    // Suffering" — cut there, every answer and the box's closing "Competences to be
    // developed" line printed loose on the page.
    const ANSWERS = /^(possible|expected|suggested|sample)\s+(answers?|responses?)\s*:?$/i;
    if (b.body.slice(0, cut).some((x) => x && x.t === "para" && ANSWERS.test(blockPlain(x).trim()))) continue;
    // Nor when the box's own closing checklist still follows: the bold line is one of the
    // activity's own categories. ICT Form 2 LB Learning Activity 2 sorts software into
    // "File Compression Tools" / "Other Software Applications", and the section of that
    // name above it cut half the activity and its checklist out of the box.
    if (b.body.slice(cut).some((x) => x && x.t === "para" && /CHECKLISTs*$/.test(blockPlain(x)))) continue;
    const tail = b.body.splice(cut);
    // The heading arrived as a bold paragraph because everything inside a hand-drawn
    // box does; out here it is a heading again, and must be one so it prints like the
    // sixty others and so the passes that end a box at a heading can see it.
    tail[0] = { t: "head", text: blockPlain(tail[0]).replace(/\s+/g, " ").trim() };
    blocks.splice(i + 1, 0, ...tail);
  }
}
function boxifyActivities(blocks, opts = {}) {
  // `looseStarts` (per-book): also treat a `para`/`listitem`/`h2` block as an
  // activity/exercise/assessment box START (not just a real head/label) and absorb a
  // single content sub-heading the manuscript placed right under the title. For books
  // whose author left activities as plain paragraphs or coloured sub-heads.
  // `mergeColon` (per-book): a bare "ACTIVITY N" title pulls the box's first short
  // instruction line up into the title as "ACTIVITY N: <instruction>".
  // `boxHeads` (per-book): [{find, kind}] — extra heading texts that START a box even
  // though they are not the usual ACTIVITY/EXERCISE/ASSESSMENT words (e.g. a Grade-2
  // "Dictation (Spelling)" strand that should box its following blanks). Default kind
  // is "ex". Matched on exact trimmed plain text.
  const { looseStarts = false, mergeColon = false, boxHeads = [] } = opts;
  const boxHeadMap = new Map(boxHeads.map((h) => [String(h.find).replace(/\s+/g, " ").trim(), h.kind || "ex"]));
  // Real section headings are ALL-CAPS and either numbered ("EXERCISE 1",
  // "LEARNING ACTIVITY 2") or the whole line is the assessment title
  // ("END-OF-TOPIC ASSESSMENT"). This must NOT match glossary entries like
  // "Exercise – Physical activity…" or "Assessment – A method…" (Title-case, a
  // dash, then a definition).
  // English plus local-language "learning activity" labels (Lunda: Zhakwila,
  // Bemba: Ifyakucita, Nyanja: Nchito, Silozi: Musebezi, Luvale: Vyakulinga,
  // Tonga: Cakucita, Kaonde: Mwingilo wakuuba) — a numbered activity heading the
  // manuscript left un-boxed, so it becomes a titled activity box (T.act colour).
  // `\s*\d`, not `\s+\d`: the number may be GLUED to the label. Authors type
  // "LEARNING ACTIVITY1:" often enough that import-docx.js's boxKindFromTitle() says so
  // in as many words and repairs the spacing — but this recogniser required the space,
  // so Topic 9 of the Grade 1 CTS Learner's Book was the one activity in the book that
  // never became a box: its title printed as an ordinary black heading with the picture
  // and questions loose beneath it, while the other fifty-eight sat in the teal box.
  // The two recognisers have to agree about what an activity heading looks like.
  // "LEARNER ACTIVITY 3" is the same box under another name: the Literature in English
  // Form 5 Learner's Book heads its sixty activities that way, and unrecognised they
  // printed as ordinary headings, filling the contents with "LEARNER ACTIVITY 1",
  // "LEARNER ACTIVITY 2" ... and leaving every question unboxed.
  const ACT = /^((?:LEARNING|LEARNERS?['’]?)\s+(ACT(?:IVIT|IVT|VIT)Y?|MODELS?)|LEARNING|ACT(?:IVIT|IVT|VIT)Y?|MODELS?|Zhakwila(\s+atudizi)?|Ifyakucita|Nchito|Musebezi|Vyakulinga|Cakucita|Mwingilo\s+wakuuba)\s*\d/i;
  // "EXERCISE 1" or a bare "Exercise" (many Learner's Books number neither), or a
  // plural range heading ("EXERCISES 1 - 4") some books use instead — the isDefn
  // guard below still excludes a glossary line like "Exercise – Physical…". No \b
  // after "EXERCISE" alone: it would also require a boundary before a literal "S",
  // and "E"/"S" are both word characters, so "EXERCISES" would never match.
  // `(?:\b|(?=\d))` for the same reason as ACT above: "EXERCISE9" has no word boundary
  // between the E and the 9, so a bare `\b` rejected the glued form that makeBox()'s own
  // GLUE pattern names explicitly. The `\b` arm still refuses "Exercised".
  const EX = /^EXERCISES?(?:\b|(?=\d))/i;
  // "END-OF-TOPIC ASSESSMENT", "TOPIC ASSESSMENT", "ASSESSMENT [N]" — nothing
  // (except an optional number/colon) may follow, so a "Assessment – …" glossary
  // line is excluded. Also accepts "(END OF) TOPIC EXERCISE" — a whole-topic wrap-up
  // some books title "Exercise" instead of "Assessment"; it must box to the topic end
  // exactly like an assessment (a BARE "EXERCISE" is still a normal lesson exercise,
  // caught earlier by EX, since the TOPIC prefix is required for the exercise variant).
  // Also accepts UNIT as well as TOPIC ("End of Unit Assessment", the wording used
  // in the primary Learner's Books) and a plural "Assessments" — without those the
  // heading was not recognised and the whole end-of-unit section stayed un-boxed.
  // "ASSESS?MENT" (not "ASSESSMENT") because "ASSESMENT" with one S is a very common
  // manuscript typo — spelt that way it was not recognised as a heading at all and the
  // whole end-of-topic answer key stayed un-boxed, flush against the body text. The
  // misspelling is corrected in the PRINTED title by fixBoxTitleSpelling (import-docx.js).
  // "END-OF-TOPIC 5 ASSESSMENT": the topic number may sit before the word too, as the
  // importer's own assessment test (import-docx.js) already allows.
  const ASMT = /^(((END[\s-]*OF[\s-]*)?(TOPIC|UNIT)[\s-]*(\d+[\s-]*)?)?ASSESS?MENTS?|(END[\s-]*OF[\s-]*)?(TOPIC|UNIT)[\s-]*EXERCISE)(\s+\d+)?\s*:?\s*$/i;
  // a glossary definition line ("Term – meaning") is never a box heading
  const isDefn = (t) => /\s[–-]\s/.test(t);
  // A Teacher's Guide answer section ("Exercise – Expected Answers", "Assessment –
  // Expected Responses") reads like a "Term – meaning" glossary line to isDefn, but is
  // really an exercise box that should frame the answers below it. Recognise it FIRST,
  // tolerating the dash type, plural/typo forms ("Exercises", "EXERCSE"), case and a
  // trailing period, so every answer key is boxed like the other exercises.
  const EXPECT = /^(EXERC\w*|ASSESS?MENTS?)\s*[–—-]\s*EXPECTED\s+(ANSWER|RESPONSE)/i;
  const kindOf = (t) => (EXPECT.test(t) ? "ex" : isDefn(t) ? null : ACT.test(t) ? "act" : EX.test(t) ? "ex" : ASMT.test(t) ? "asmt" : null);
  const INTERNAL = /^(teaching and learning materials|teacher.?s?\s*facilitation procedure|facilitation procedure|teacher.?s?\s*notes?|take note of responses|expected responses?|possible answers?|materials?|answers?|procedure)\b/i;
  // A Learner's Book activity's own inner labels: the "What to Do" over its steps and
  // the "SAFETY FIRST" / "Safety note" over its precautions, the "EXAMPLES:" / "Examples
  // from the syllabus include:" over its examples. They are set as bold lines
  // of their own, so they read as a fresh content heading and closed the box above them
  // — twenty activities of the Grade 3 CTS Learner's Book printed their title and
  // lead-in in the teal panel and every step, safety rule and picture loose beneath it.
  // Whole-line matches only, and only inside an ACTIVITY: an exercise or assessment
  // never takes them in, so a SAFETY FIRST section after an exercise still stands alone.
  const ACT_INTERNAL = /^(what\s+to\s+do|safety\s+(first|notes?|rules|tips|precautions)|examples?(\s+from\s+the\s+syllabus)?(\s+includes?)?)\s*:?\s*$/i;
  // The recurring teaching PHASES inside a single activity (the 3Ps / lesson-cycle
  // structure: Introduction, Presentation/Present, Practice, Production/Produce,
  // Conclusion, plus common variants). They are sub-steps of ONE activity, not a new
  // section, so an "act" box must ABSORB them and keep running to the next real
  // activity/topic/lesson — otherwise the box ends at the first phase heading and the
  // rest of the activity spills out unboxed.
  const ACTPHASE = /^(introduction|presentation|present|practi[sc]e|production|produce|conclusion|development|application|reflection|closure|warm[\s-]?up|starter|plenary|main\s+activity|lesson\s+development)\s*:?\s*$/i;
  // An "ALTERNATIVE (LEARNING) ACTIVITY: …" heading (e.g. "…: INDIVIDUAL WORK") is an
  // extension of the SAME activity for learners working alone — it must stay inside the
  // box above it, not end it and float out as a stray heading.
  const ALTACT = /^ALTERNATIVE\s+(LEARNING\s+)?ACTIVIT/i;
  const BACKMATTER = /^(GLOSSARY|REFERENCES?|BIBLIOGRAPHY|APPENDI(X|CES)|INDEX|ACRONYMS)\b/i;
  const isHead = (b) => b && (b.t === "head" || b.t === "label");
  const ht = (b) => (b.text || "").trim();
  // A pre-built box / already-framed block (from the importer or an earlier pass): its
  // presence always ENDS an open box — the orphan content before it belongs to the box,
  // but the box itself is a sibling, never absorbed.
  const BOXBLOCK = new Set(["exercise", "activity", "assessment", "framedsection", "keypoints", "fact", "box"]);
  // The text used to test whether a block STARTS a box. Real heads/labels use their
  // .text; with looseStarts a paragraph/list-item/sub-head uses its plain text so an
  // activity the author typed as body text ("Activity 1: …") or a coloured sub-head
  // ("ACTIVITY", an h2) is still recognised.
  const startText = (b) => {
    if (b.t === "head" || b.t === "label") return (b.text || "").trim();
    // h3 too: the Literature in English Form 5 LB sets about half its activity labels
    // as Word Heading 3 ("Learner Activity 2"), the rest as Heading 2 or a plain line.
    if (looseStarts && (b.t === "h2" || b.t === "h3" || b.t === "para" || b.t === "listitem")) return blockPlain(b).trim();
    return null;
  };
  // A bold "header" the manuscript styled INLINE (a bold paragraph, not a real
  // heading) — a local-language topic/sub-topic ("MUTU WANSAÑU: 1.2.4") or a
  // numbered section opener ("1.2 KUTAÑA"). It begins a new section, so it must
  // end an activity box rather than be swallowed as activity content.
  // Match the local-language sub-topic keyword ("MUTU WANSAÑU …") or a numbered
  // section opener whose number is followed by an UPPER-CASE title ("1.2 KUTAÑA") —
  // case-sensitive so an English numbered list item ("2.1 apples") never matches.
  const HEADPARA = /^(MUTU\s+WANSAÑU|MUTU\s+WAUNG['’]ONO|\d+\.\d+\.?\s+[A-ZÑ])/;
  const isHeaderPara = (b) => (b.t === "para" || b.t === "listitem")
    && (b.segs || []).some((s) => s.b) && HEADPARA.test((b.segs || []).map((s) => s.t).join("").trim());
  // A lesson/strand banner ("READING AND WRITING: LESSON 2", "LISTENING AND
  // SPEAKING: LESSON 1") always begins a NEW lesson section, so it must close an
  // open activity/exercise box even when the manuscript styled it as a bold
  // paragraph rather than a real heading. Without this the next lesson's banner
  // is swallowed into the previous exercise's box and reads as "missing".
  const LESSONBANNER = /^.+?:\s*LESSON\s+\d+\s*$/i;
  const isLessonBanner = (b) => LESSONBANNER.test(blockPlain(b).trim());
  // An activity/exercise/assessment box is teaching furniture: it belongs to a topic.
  // The FRONT MATTER of a Teacher's Guide, though, explains the very words the box
  // headings are made of — "HOW TO USE THIS TEACHER'S GUIDE" walks through SPECIFIC
  // COMPETENCE, LEARNING ACTIVITY, EXPECTED PERFORMANCE and EXERCISE one heading at a
  // time — and one of its own sections is a bare "ASSESSMENT". In the Grade 1 CTS
  // Teacher's Guide that heading boxed, and because nothing that follows a front-matter
  // section reads as a box end, the box ran on and swallowed the two sections after it
  // (INCLUSIVE TEACHING, ENJOY TEACHING AND LEARNING), which lost their heading style
  // and printed as bold lines inside a grey panel two pages long. So no box may start
  // before the book's first topic/unit. Guarded on actually FINDING one, so a book
  // whose sections are titled some other way still boxes from the top as before.
  const firstUnitIdx = blocks.findIndex((x) => x && x.t === "h1"
    && /^(UNIT|TOPIC|CHAPTER|CHIBALU|CIPATI)\b/i.test((x.text || "").trim()));
  const out = [];
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    if (firstUnitIdx > 0 && i < firstUnitIdx) { out.push(b); continue; }
    // A boxHead (per-book) starts a box regardless of the usual keyword patterns.
    const bhKey = (b.t === "head" || b.t === "label" || b.t === "h2" || b.t === "h3" || b.t === "para")
      ? blockPlain(b).replace(/\s+/g, " ").trim() : null;
    const bhKind = bhKey && boxHeadMap.has(bhKey) ? boxHeadMap.get(bhKey) : null;
    const st = bhKind ? blockPlain(b).trim() : startText(b);
    let k = bhKind || (st ? kindOf(st) : null);
    // The length guard stops a long prose paragraph being mistaken for a bare-word
    // box start ("Exercise …", "Assessment …"). An "ACTIVITY N:" prefix is
    // distinctive enough that a long activity title (a full instruction sentence,
    // e.g. "Activity 1: Stating different religious groups that use …") is still a
    // genuine box start, so the cap is waived for the "act" kind only. A boxHead is
    // an explicit per-book opt-in, so it is never length-capped.
    if (k && !bhKind && k !== "act" && st.length > 90) k = null;
    // A SHORT sentence that merely opens with the word is not a heading either, and the
    // cap above cannot see it. "Exercise helps us stay healthy and active." — the
    // lead-in line of Topic 11 in the Grade 1 CTS Learner's Book — is 42 characters,
    // matched the bare-word EXERCISE form, and framed an exercise box with nothing at
    // all inside it: an empty panel titled with the sentence, and the sentence itself
    // gone from the prose that needed it. isProseSentence() is the shared test (see
    // import-docx.js), used by classifyPara's bare-word arm too so the importer and
    // this pass cannot disagree about the same line. Only the UNNUMBERED exercise form
    // is tested — "EXERCISE 3." is numbered and stays a heading whatever punctuation
    // trails it, an answer-key heading ("Exercise – Expected Answers.") is explicitly
    // spared, and the assessment pattern is anchored at both ends already, so no
    // sentence ever reaches it.
    if (k === "ex" && !bhKind && !EXPECT.test(st) && isProseSentence(st)) k = null;
    if (!k) { out.push(b); continue; }
    const body = [];
    let j = i + 1;
    // A "Read the story/passage/poem…" activity is followed by the passage itself —
    // a story TITLE heading plus its paragraphs. Once the box's instruction says to
    // read a passage, a following NON-box content heading (the story title) is part
    // of the passage, not the start of a new section, so the box absorbs it instead
    // of ending. Only for act/ex boxes, and never past a real topic (h1), a lesson
    // banner, a header-para, back matter, or the next box.
    let readmode = false;
    // Set once the "ALTERNATIVE …ACTIVITY" heading has been absorbed and its single
    // instruction line pushed — general reinforcement prose that follows (no heading of
    // its own) is regular body text, not part of the alternative activity, so the box
    // must stop there rather than swallowing it indefinitely.
    let altActDone = false;
    let altActPending = false;
    // …except the activity's own safety block, which a Learner's Book prints AFTER the
    // alternative activity: a "SAFETY FIRST" label with its rules (a list or one
    // sentence), or a "SAFETY NOTE: …" line, then the activity's picture. It belongs to
    // the activity as much as the steps do (Grade 3 CTS LB: five activities printed
    // their safety rules and picture under the box instead of in it). 1 = the label is
    // in and its rules are due, 2 = the rules are in; only pictures/list items follow.
    let safetyTail = 0;
    const SAFETY_HEAD = /^safety\s+(first|notes?|rules|tips|precautions)\s*:?\s*$/i;
    const SAFETY_LEAD = /^safety\s+(first|notes?)\s*:/i;
    while (j < blocks.length) {
      const y = blocks[j];
      if (altActDone) {
        if (k === "act" && !safetyTail && isHead(y) && SAFETY_HEAD.test(ht(y))) { altActDone = false; safetyTail = 1; body.push(y); j++; continue; }
        // the activity's picture, printed straight after the alternative activity
        if (k === "act" && !safetyTail && y.t === "image") { body.push(y); j++; continue; }
        if (k === "act" && !safetyTail && y.t === "para" && (y.segs || [])[0]?.b && SAFETY_LEAD.test(blockPlain(y).trim())) { altActDone = false; safetyTail = 2; body.push(y); j++; continue; }
        break;
      }
      if (safetyTail) {
        if (y.t === "listitem" || y.t === "image" || (safetyTail === 1 && y.t === "para")) { body.push(y); j++; safetyTail = 2; continue; }
        break;
      }
      if (BOXBLOCK.has(y.t)) break;                                  // a pre-built box (exercise/activity/…) always ends this one
      if (y.t === "pagebreak") break;                                // a `pageBreakBefore` for the NEXT box: swallowed, it was lost
      if (isLessonBanner(y)) break;                                  // "<STRAND>: LESSON N" always starts a new lesson
      if (isHeaderPara(y)) break;                                    // a bold inline section header
      if (isHead(y) && BACKMATTER.test(ht(y))) break;               // never absorb back matter (GLOSSARY/
      //   REFERENCES/…) into a box — even an "End of Topic Assessment" that otherwise runs to the topic
      //   end. Left inside the box these headings escape the primary-LB scaffold strip (which only scans
      //   TOP-LEVEL blocks); broken out here, they become top-level headings the strip can remove.
      // leadAbsorb: when a loose para/h2 activity/exercise title is immediately
      // followed by ITS content sub-heading ("Read and blend the words",
      // "Recite the poem", …) and the box is still empty, pull that heading in as
      // the box's first line instead of letting it terminate the box before it starts.
      const contentHead = (y.t === "h2" || y.t === "h3" || (isHead(y) && !kindOf(ht(y))));
      const leadAbsorb = body.length === 0 && (k === "act" || k === "ex") && contentHead;
      const passageHead = readmode && (k === "act" || k === "ex")
        && (y.t === "h2" || y.t === "h3" || (isHead(y) && !kindOf(ht(y))));
      // a teaching-phase sub-heading (Introduction / Present / Practice / Produce /
      // Conclusion …) is part of THIS activity — absorb it, don't end the box.
      const phaseHead = k === "act"
        && ACTPHASE.test((y.text || blockPlain(y) || "").trim())
        && (y.t === "h2" || y.t === "h3" || isHead(y)
          || ((y.t === "para" || y.t === "listitem") && (y.segs || []).some((s) => s.b)));
      const altActHead = (k === "act" || k === "ex")
        && ALTACT.test((y.text || blockPlain(y) || "").trim())
        && (y.t === "h2" || y.t === "h3" || isHead(y)
          || ((y.t === "para" || y.t === "listitem") && (y.segs || []).some((s) => s.b)));
      // A box's OWN question-and-answer lines, which a manuscript often types as bold
      // paragraphs rather than as a list, must not be read as the heading that ends
      // the box. The Grade 1 CTS Teacher's Guide writes every exercise that way —
      //   EXERCISE 2 / "1. Complete the sentence." / the sentence /
      //   "Expected Answer: turn" / "2. Following safety rules helps prevent ___." /
      //   "Expected Answer: accidents"
      // — so the box closed after the first question and the rest of the exercise
      // printed outside it, the answers set as full-size bold headings. Two shapes
      // are box content wherever they appear: an expected-answer line (any box kind
      // — an activity's guidance carries them too), and, inside an exercise or
      // assessment, a line opening with a plain question marker ("2.", "(3)", "b)").
      // The marker test deliberately refuses a multi-level code, so a competence line
      // like "1.1.1.1 Apply safety…" is still a heading and still ends the box.
      const answerLine = isHead(y) && ANSWER_LABEL_RE.test(ht(y));
      const questionLine = (k === "ex" || k === "asmt") && isHead(y)
        && /^\(?(?:\d{1,2}|[a-z])[.)]\s+\S/i.test(ht(y));
      // A "complete the sentences using the words in the box" exercise prints its WORD
      // BANK on a line of its own between the instruction and the questions — "Paper –
      // Collage – Glue". The manuscript styles it as a heading, so it read as a fresh
      // content heading and closed the box before a single question was in it: both
      // such exercises in the Grade 1 CTS Teacher's Guide printed as an EXERCISE box
      // holding nothing but its lead-in, with the word bank and every question set
      // outside it at heading size. The bank is box content. Recognised by shape —
      // three or more short items divided by dashes and no sentence punctuation — which
      // a glossary "Term – meaning" line (one dash, a sentence after it) never has.
      const wordBankLine = (k === "ex" || k === "asmt") && isHead(y) && (() => {
        const t = ht(y);
        if (t.length > 70 || /[.?!:;]/.test(t)) return false;
        const items = t.split(/\s+[–—-]\s+/);
        return items.length >= 3 && items.every((w) => w.trim() && w.trim().split(/\s+/).length <= 3);
      })();
      // A lone "SUMMARY" heading is the lesson's own closing section, never box content:
      // the Literature in English Form 1 TG had a dozen of them swallowed by the
      // assessment or answer box above, their points numbered on from its questions.
      if (isHead(y) && /^SUMMARY:?$/.test(((y.text || blockPlain(y)) || "").trim())) break;
      // `continue`, not `break`: the top of the loop ends the box, after letting an
      // activity's safety block (above) stay in it
      if (altActPending && !isHead(y)) { body.push(y); j++; altActDone = true; altActPending = false; continue; }
      if (!passageHead && !leadAbsorb && !phaseHead && !altActHead && !answerLine && !questionLine && !wordBankLine) {
        if (y.t === "h1" || y.t === "h2" || y.t === "h3") break;     // topic / sub-topic / sub-sub-heading
        if (isHead(y)) {
          const yt = ht(y);
          if (kindOf(yt)) break;                                     // the next box starts
          // Activities/exercises end at a fresh content heading. An "End of Topic
          // Assessment" runs to the END of the topic, though — its interior SECTION
          // labels and little matching-table headers ("Organ Work", "Disease Symptom")
          // are part of the assessment, so only a real topic/sub-topic (h1/h2/h3), the
          // next box, or a header-paragraph ends it — never an inner sub-heading.
          if (k !== "asmt" && !INTERNAL.test(yt) && !(k === "act" && ACT_INTERNAL.test(yt))) break;
        }
      }
      body.push(y);
      if (altActHead) altActPending = true;
      if (!readmode && (k === "act" || k === "ex") && READINSTR.test(blockPlain(y))) readmode = true;
      j++;
    }
    // The lead-in prose of the NEXT activity is not part of this exercise. Primary
    // Learner's Books open each activity with two or three plain sentences ("Every game
    // has rules. / Rules help us to play safely and fairly.") typed straight after the
    // previous exercise's last question, with no heading between them — so the exercise
    // box ran on and printed them inside its panel. The CDC marked one (Grade 1 CTS
    // LB, printed p89: "THIS PART SHOULD BE PUSHED DOWN, IT IS NOT PART OF THE
    // EXERCISE"); the same book had it after at least four other exercises. Only when
    // the box ends at an activity, only after a real question, and only finished
    // sentences — never an option row, a fill-in blank or a lead-in ending in a colon.
    if (k === "ex" && j < blocks.length && isHead(blocks[j]) && kindOf(ht(blocks[j])) === "act") {
      const blankish = (x) => isAnswerSurface(x) || /_{3,}|…|\.{3,}/.test(blockPlain(x));
      // an instruction is the exercise's own question, typed without a number
      // ("Draw one straight, one zigzag and one wavy line in your exercise book.")
      const instr = (x) => /^(Draw|Write|Name|Colou?r|Make|Match|Fill|Complete|Choose|Circle|Tick|Label|List|Tell|Show|Use|Copy|Trace|Identify|Answer|Sketch|Paint|Cut|Paste|Arrange|Sort|Point|Say|Find|Read|Explain|Describe|Mention|State|Give|Put|Look)\b/.test(blockPlain(x).trim());
      let n = 0;
      while (n < body.length - 1) {
        const x = body[body.length - 1 - n];
        if (x.t !== "para" || blankish(x) || instr(x) || !/[.!]$/.test(blockPlain(x).trim())) break;
        n++;
      }
      // …and only when what stands before them is plainly a question: a list item, a
      // picture or table, an instruction, or a line with an answer surface (options, a
      // blank to fill)
      const prev = body[body.length - 1 - n];
      const isQuestion = prev && (prev.t === "listitem" || prev.t === "image" || prev.t === "table" || blankish(prev) || instr(prev));
      if (n && isQuestion) { body.splice(body.length - n, n); j -= n; }
    }
    // The mirror case: an ACTIVITY with no alternative activity runs to the next exercise,
    // and so takes in the closing sentences the book prints after the activity's picture
    // ("Different materials produce different patterns. Printing patterns helps …", Grade
    // 3 CTS LB, Topic 3.5). They sum up the lesson for the exercise below; they are not
    // the activity's. Only finished, plain sentences, and only straight after a picture
    // — the picture is what closes such an activity.
    if (k === "act" && !altActDone && j < blocks.length && isHead(blocks[j]) && kindOf(ht(blocks[j])) === "ex") {
      let n = 0;
      while (n < body.length - 1) {
        const x = body[body.length - 1 - n];
        if (x.t !== "para" || (x.segs || []).some((s) => s.b) || !/[.!]$/.test(blockPlain(x).trim())) break;
        n++;
      }
      const prev = body[body.length - 1 - n];
      if (n && prev && prev.t === "image") { body.splice(body.length - n, n); j -= n; }
    }
    // mergeColon: fold a bare "ACTIVITY N" title's first short instruction line
    // up into the title as "ACTIVITY N: <instruction>".
    let title = st;
    if (mergeColon && /^(LEARNING\s+ACTIVITY|ACTIVITY|Activity)\s+\d+$/.test(title.trim()) && body.length) {
      // An instruction line the manuscript split off from "Activity 1" folds up: a
      // HEADING-styled sub-head, OR a short paragraph that reads as an imperative
      // instruction ("Read the words", "Blend the sounds…"). A plain paragraph that
      // is NOT an instruction is real content (a chant, an example) and stays in the
      // box body — so p32's "Story time, story time." is never pulled into the title.
      const INSTR = /^(Read|Write|Blend|Make|Recite|Tell|Say|Sort|Interpret|Work out|Match|Fill|Complete|Draw|Colou?r|Circle|Underline|Copy|Look|Listen|Sing|Answer|Choose|Name|Mention|Describe|Discuss|Act|Point|Count|Arrange|Spell|Trace|Join|Identify|Group|Practi[sc]e|Repeat|Study|Use|Find)\b/i;
      const f = body[0];
      const ft = blockPlain(f).trim();
      const headish = f.t === "h2" || f.t === "head" || f.t === "h3";
      const instrPara = (f.t === "para" || f.t === "listitem") && INSTR.test(ft);
      if ((headish || instrPara) && ft && ft.length <= 70 && !/^\d+[.)]/.test(ft)) {
        title = `${title.trim()}: ${ft}`;
        body.shift();
      }
    }
    // ---- a title the writer let RUN ON to a second paragraph ----------------
    // The same repair makeBox() makes for a box built from a TABLE, for a box built
    // here out of a loose heading. A long title typed in Word often ends up as two
    // paragraphs — the author reached the end of the line, pressed Enter and carried
    // on — and the tail then arrives as the box's FIRST BODY BLOCK, printing as a
    // stray bold sub-heading under a title cut off mid-phrase. Six of the Grade 1 CTS
    // Learner's Book's activity boxes read that way against fifty-three that do not:
    // "…Identifying Different Types of Field and Track" over a lone "Events",
    // "…Storing Small Needlework Tools in Suitable" over "Places", "…Using Free" over
    // "Hand".
    //
    // The signal is the author's own: the trailing space they typed before pressing
    // Enter, carried here as `openEnded` by classifyPara (`plain` is trimmed, so the
    // flag has to travel with the block). Everything else is a guard — the tail must
    // be short, unpunctuated, not itself a box label, and not ALL-CAPS, which is what
    // keeps the house section heads ("LET'S LOOK", "LET'S DO") that normally open a
    // box body from being swallowed into the title above them.
    if (b.openEnded && body.length) {
      const f = body[0];
      const ft = blockPlain(f).trim();
      if ((f.t === "head" || f.t === "h2" || f.t === "h3") && ft
          && ft.split(/\s+/).length <= 5 && !/[.!?:]$/.test(ft)
          && ft !== ft.toUpperCase() && !kindOf(ft)) {
        title = `${title.trim()} ${ft}`;
        body.shift();
      }
    }
    // Every box title printed from the IMPORT side goes through normaliseBoxTitles(),
    // which repairs the manuscript's misspelt labels ("EXERCSE 3", "ASSESMENT") and the
    // number glued onto them ("LEARNING ACTIVITY1"). A box built HERE, out of a heading
    // the manuscript left loose, never passed that way, so the one activity in a book
    // that happens to be typed without its table printed its title raw while its
    // fifty-eight boxed siblings printed theirs corrected.
    out.push({ t: "framedsection", kind: k, title: fixBoxTitleSpelling(title), body });
    i = j - 1;
  }
  return out;
}

// A manuscript sometimes repeats a short bold sub-heading on two consecutive
// paragraphs by mistake (a copy-paste slip, e.g. "First Aid" / "First Aid" back to
// back before the real intro sentence). Drop the immediate duplicate — same
// trimmed text (case-insensitively), both a heading-ish block (head/label/h2/h3) —
// keeping the first (it usually carries the more distinctive styling: colour/size).
function dedupeAdjacentHeadings(blocks) {
  const HEADISH = new Set(["head", "label", "h2", "h3"]);
  // When a manuscript types the same sub-topic name twice back-to-back at two
  // different styles (a plain bold line, then a properly styled Heading2/3), keep
  // the STRUCTURALLY STRONGER one — h2/h3, which get the sub-topic's real styling
  // AND count toward sequential numbering — not just whichever came first. Keeping
  // the weaker `head`/`label` copy left a sub-topic silently unstyled AND (since it
  // no longer counted) skewed every later sub-topic's number by one.
  const RANK = { h2: 2, h3: 2, head: 1, label: 1 };
  // The repeat is just as often ENUMERATED on one of the two lines and bare on the
  // other — a worked set of ledger accounts heads each member "7. Drawings Account"
  // and then repeats "Drawings Account" as the caption over its table, nine times in
  // a row. Comparing the raw text missed every one of those, so the book showed the
  // same account name twice, stacked. Strip a leading "7. " / "7) " / "(7) " item
  // number before comparing so the two forms match. Only the ENUMERATION goes — the
  // heading text itself must still be identical, so "7. Drawings Account" beside a
  // genuinely different "8. Rent Account" is untouched.
  const bare = (s) => String(s || "").trim().toLowerCase()
    .replace(/^\(?\d+\)[\s.]+|^\d+[.)]\s+/, "").trim();
  const out = [];
  for (const b of blocks) {
    const prev = out[out.length - 1];
    if (prev && HEADISH.has(prev.t) && HEADISH.has(b.t)) {
      const a = (prev.text || "").trim().toLowerCase();
      const c = (b.text || "").trim().toLowerCase();
      // Equal outright, or equal once each side's item number is stripped.
      const same = (a && a === c) || (bare(a) && bare(a) === bare(c));
      if (same) {
        // Prefer the structurally stronger block as before; when they rank equally
        // keep whichever still CARRIES the item number, so the set stays enumerated
        // (dropping "7." would leave the reader with nine identical-looking captions).
        const strongerB = (RANK[b.t] || 0) > (RANK[prev.t] || 0);
        const sameRank = (RANK[b.t] || 0) === (RANK[prev.t] || 0);
        if (strongerB || (sameRank && bare(c) !== c && bare(a) === a)) out[out.length - 1] = b;
        continue; // skip the duplicate
      }
    }
    out.push(b);
  }
  return out;
}

// A back-matter REFERENCES heading, as manuscripts actually spell it. The bare word
// is only the commonest form: the RE Form 2 Teacher's Guide heads its list
// "SUGGESTED REFERENCES", and "FURTHER READING" / "RECOMMENDED READING" are just as
// common. An anchored /^references\b/ matched none of them, so such a section was
// demoted to h2 by fixStrayBodyH1s (losing its own page, and with it its TOC entry)
// and skipped by reorderBackmatter (never normalised to the house heading, never
// re-ordered after the glossary) - while the sibling Learner's Book, which writes a
// plain "REFERENCES", listed its own correctly. The same section must read the same
// in both books, so match the qualified spellings too. READING needs one of the
// qualifiers ("Further Reading", never a bare "Reading", which is an ordinary topic
// title in a language book). SUGGES+TED tolerates the "SUGGESSTED" typo, the same
// tolerance the front-matter FM regex above already gives it.
const REF_QUALIFIER = "(?:SUGGES+TED|RECOMMENDED|FURTHER|SELECTED|USEFUL|ADDITIONAL)";
const REF_HEADING = new RegExp(
  "^(?:" + REF_QUALIFIER + "\\s+)?REFERENCES?\\b" + "|" +
  "^" + REF_QUALIFIER + "\\s+READINGS?\\b",
  "i"
);

// Some manuscripts style a craft/skill GROUP name ("Plaiting", "Weaving",
// "Educational Gymnastics (Tumbling and Stunts)") with Word's Heading1 — the same
// style as the real "TOPIC N: …" opener — even though it is really a sub-topic-level
// label, not a new unit. Left as h1 it wrongly (a) gets its own contents-page entry,
// bloating the TOC with dozens of non-topic names, and (b) forces an unwanted page
// break as if it were a fresh front-matter section. Two authoring patterns show up:
//  - the group h1 is immediately followed by an h2/h3 sub-topic heading with the
//    EXACT same text (the author typed the name twice, once as each level) — the h1
//    is a pure duplicate, so remove it outright.
//  - the group h1's exact text recurs LATER as its own heading again (repeated
//    before each of several sub-topics it covers, e.g. gymnastics before both
//    "Tumbling Activities" and "Simple Stunts Activities") — keep only the first
//    occurrence and remove the repeats.
// Anything else (no exact match either way) is demoted to h2 rather than removed, so
// its text is kept but it stops polluting the TOC / forcing a page break.
function fixStrayBodyH1s(blocks) {
  const UNIT = /^(TOPIC|UNIT|CHAPTER|CHIBALU|CIPATI)\b/i;
  // "AUTHOR'S BIOGRAPHY" / "ABOUT THE AUTHOR" are the same section as "AUTHORS" under
  // another name (Hospitality Management Form 3 LB); unlisted, the heading was demoted
  // to h2 and the biography was carried along with whichever section stood before it.
  const FRONTBACK = /^((THE\s+)?AUTHOR(S|[’']S|S[’'])?(\s+BIOGRAPH(Y|IES))?|ABOUT\s+THE\s+AUTHORS?|EDITORS?|FOREW(O|A)RD|PREFACE|ACKNOWLEDGEMENTS?|INTRODUCTION|HOW\s+TO\s+USE(\s+THIS\s+(BOOK|GUIDE))?|ABBREVIATIONS?|SUGGES+TED\s+TEACHING\s+METHODOLOGY|KEY\s+COMPETEN\w*(\s+TO\s+BE\s+DEVELOPED)?|ACRONYMS|LIST\s+OF\s+(TABLES|FIGURES)|GLOSSARY(\s+OF\s+TERMS)?|REFERENCES?|BIBLIOGRAPHY|APPENDI(X|CES)|INDEX|TABLE\s+OF\s+CONTENTS)$/i;
  // FRONTBACK requires an EXACT match end-to-end, which is right for most of its
  // entries (a stray body h1 could otherwise dodge demotion by coincidentally
  // starting with "Introduction" or "Preface"). But ACRONYMS and (KEY/GENERAL)
  // COMPETENCES sections are routinely titled with the manuscript's own trailing
  // words ("ACRONYMS AND ABBREVIATIONS", "GENERAL COMPETENCES TO BE DEVELOPED"
  // — as this Physics book does) rather than the bare "ACRONYMS"/"KEY COMPETENCES"
  // FRONTBACK expects, so the exact-match check demoted a genuine front-matter
  // section to h2 (losing its own page) purely because of the extra words. These
  // two are safe to match leniently by their lead phrase — the same tolerance the
  // FM/FM_SECTION front-matter regexes elsewhere already give ACRONYMS.
  const FRONTBACK_LEAD = /^(LIST OF )?ACRONYMS\b|^(GENERAL|KEY)\s+COMPETEN\w*\b/i;
  // A back-matter "Scheme of Work" appendix (a term/week-by-week teaching-plan table,
  // standard in CDC-aligned Teacher's Guides) is routinely titled with the book's own
  // name prefixed ("FORM 1 FOOD AND NUTRITION – SAMPLE SCHEME OF WORK"), so — like
  // ACRONYMS/COMPETENCES above — match it by its trailing phrase rather than requiring
  // an exact whole-string match.
  const FRONTBACK_TRAIL = /SCHEME\s+OF\s+WORK$/i;
  const isStray = (b) => b.t === "h1" && !UNIT.test((b.text || "").trim()) && !FRONTBACK.test((b.text || "").trim()) && !FRONTBACK_LEAD.test((b.text || "").trim()) && !REF_HEADING.test((b.text || "").trim()) && !FRONTBACK_TRAIL.test((b.text || "").trim());
  const seen = new Set();
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    if (!isStray(b)) continue;
    const t = (b.text || "").trim().toLowerCase();
    let nextH = null;
    for (let j = i + 1; j < blocks.length; j++) {
      if (blocks[j].t === "h1" || blocks[j].t === "h2" || blocks[j].t === "h3") { nextH = blocks[j]; break; }
    }
    const dupOfNext = nextH && (nextH.t === "h2" || nextH.t === "h3") && (nextH.text || "").trim().toLowerCase() === t;
    const dupOfEarlier = seen.has(t);
    if (dupOfNext || dupOfEarlier) { blocks.splice(i, 1); i--; continue; }
    seen.add(t);
    b.t = "h2";
  }
}

// A reviewer/editor sometimes leaves an instruction-to-self IN the manuscript instead
// of actually deleting the content ("FROM LEARNING ACTIVITY 1-3 DELETE COMPLETELY",
// "ACTIVITY 3 IS COMPLETELY REMOVED") — always red text, never meant for the printed
// book. Left in, its wording ("ACTIVITY 3…") can even fool the ACT/EX/ASMT box
// detector into treating the note itself as a new activity heading, swallowing real
// content that follows as its "body". Strip these notes out before boxing runs.
function stripEditorialComments(blocks) {
  const COMMENT = /\b(DELETE(D)?\s+COMPLETELY|COMPLETELY\s+(DELETE(D)?|REMOVE(D)?)|REMOVE(D)?\s+COMPLETELY|CHANGED?\s+THIS\s+PICTURE)\b/i;
  const isComment = (b) => {
    const t = (b.text || (b.segs ? b.segs.map((s) => s.t || "").join("") : "") || "").trim();
    return t.length > 0 && t.length < 100 && COMMENT.test(t);
  };
  const filterArr = (arr) => {
    if (!Array.isArray(arr)) return;
    for (let i = arr.length - 1; i >= 0; i--) {
      const b = arr[i];
      if (!b || typeof b !== "object") continue;
      if (isComment(b)) { arr.splice(i, 1); continue; }
      if (Array.isArray(b.body)) filterArr(b.body);
      if (Array.isArray(b.parts)) filterArr(b.parts);
    }
  };
  filterArr(blocks);
}

// An author occasionally leaves a whole passage in red text — leftover reviewer/draft
// formatting, never an intentional house style (the book has no other use of red for
// student-facing content). Reset it to the normal ink colour everywhere: top-level
// paragraphs/list items, box bodies/parts (exercise & assessment questions use
// qseg/aseg, not segs), and table cells.
function clearStrayRed(blocks) {
  const RED = /^FF0000$/i;
  const fixSegs = (segs) => { if (Array.isArray(segs)) for (const s of segs) if (s && RED.test(s.c || "")) s.c = null; };
  const walk = (arr) => {
    if (!Array.isArray(arr)) return;
    for (const b of arr) {
      if (!b || typeof b !== "object") continue;
      fixSegs(b.segs);
      fixSegs(b.qseg);
      fixSegs(b.aseg);
      if (Array.isArray(b.rows)) {
        for (const row of b.rows) {
          if (!Array.isArray(row)) continue;
          for (const cell of row) if (cell && Array.isArray(cell.segs)) fixSegs(cell.segs);
        }
      }
      if (Array.isArray(b.body)) walk(b.body);
      if (Array.isArray(b.parts)) walk(b.parts);
    }
  };
  walk(blocks);
}

// blackWhite: true (see the override handling below) greys every colour the THEME
// itself draws — banners, boxes, rules, headings — but has no visibility into colour an
// author set directly on a run in the manuscript (a heading or key term hand-highlighted
// blue, a hyperlink-styled phrase). Left alone those runs print in colour on an otherwise
// black/grey page, defeating the whole point of the override. Same walk as
// clearStrayRed, but unconditional: every explicit run colour is cleared, not just red.
function clearAllInlineColor(blocks) {
  const fixSegs = (segs) => { if (Array.isArray(segs)) for (const s of segs) if (s) s.c = null; };
  const walk = (arr) => {
    if (!Array.isArray(arr)) return;
    for (const b of arr) {
      if (!b || typeof b !== "object") continue;
      fixSegs(b.segs);
      fixSegs(b.qseg);
      fixSegs(b.aseg);
      if (Array.isArray(b.rows)) {
        for (const row of b.rows) {
          if (!Array.isArray(row)) continue;
          for (const cell of row) if (cell && Array.isArray(cell.segs)) fixSegs(cell.segs);
        }
      }
      if (Array.isArray(b.body)) walk(b.body);
      if (Array.isArray(b.parts)) walk(b.parts);
    }
  };
  walk(blocks);
}

// Inside an activity/exercise box, an author frequently leaves the "SAFETY FIRST"
// notice and each "Step N:" instruction line un-bolded even though they read as
// mini sub-headers within the box — inconsistent with the boxes where the SAME
// phrases WERE bolded. Force them bold everywhere so every box reads consistently,
// scanning top-level blocks and recursing into box bodies/parts.
function boldSafetyAndSteps(blocks) {
  const SAFETY = /^SAFETY\s+FIRST$/i;
  const STEP = /^(Step\s+\d+\s*:)(\s*)/i;
  const ALTACTLINE = /^ALTERNATIVE\s+(LEARNING\s+)?ACTIVIT/i;
  const WHATTODO = /^WHAT\s+TO\s+DO$/i;
  const walk = (arr) => {
    if (!Array.isArray(arr)) return;
    for (const b of arr) {
      if (!b || typeof b !== "object") continue;
      if ((b.t === "para" || b.t === "listitem") && Array.isArray(b.segs)) {
        const plain = b.segs.map((s) => s.t || "").join("").trim();
        if (SAFETY.test(plain) || ALTACTLINE.test(plain) || WHATTODO.test(plain)) {
          for (const s of b.segs) s.b = true;
        } else if (STEP.test(plain)) {
          // bold only the "Step N:" marker, not the rest of the instruction —
          // split the first segment that carries it.
          const first = b.segs.find((s) => (s.t || "").trim());
          if (first && !first.b) {
            const m = first.t.match(STEP);
            if (m) {
              const idx = b.segs.indexOf(first);
              const markerSeg = { ...first, t: m[1], b: true };
              const restSeg = { ...first, t: first.t.slice(m[1].length) };
              b.segs.splice(idx, 1, markerSeg, restSeg);
            }
          }
        }
      }
      if (Array.isArray(b.body)) walk(b.body);
      if (Array.isArray(b.parts)) walk(b.parts);
    }
  };
  walk(blocks);
}

// Some manuscripts style a lesson banner ("LISTENING AND SPEAKING: LESSON 2") as
// a centred bold PARAGRAPH instead of a heading like its siblings. Left as a para
// it renders centred and — unlike a head — is not sticky, so it orphans at the
// foot of a page while its lesson content flows to the next. Convert any bold
// block whose whole text is a "<STRAND>: LESSON N" banner into a proper head so it
// matches the other lesson headings (left-aligned, sticky, ink-coloured).
function normaliseLessonBanners(blocks) {
  const RE = /^.+?:\s*LESSON\s+\d+\s*$/i;
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    if (b.t !== "para" && b.t !== "listitem") continue;
    const t = blockPlain(b).trim();
    if (t.length > 60 || !RE.test(t)) continue;
    if (!(b.segs || []).some((s) => s.b)) continue;   // only a bold banner, never plain body text
    blocks[i] = { t: "head", text: t };
  }
}

// Primary Teacher's Guides mark each unit inconsistently: some as a bare "UNIT N"
// banner with the theme split onto the next line ("THEME: Gender") or a following
// paragraph, some already combined ("UNIT 10: SPECIAL AND INCLUSIVE EDUCATION"), one
// as a mis-levelled sub-heading carrying a stray list number ("1. UNIT 11: DRUG…").
// Normalise every unit opener to ONE banner "UNIT N: Theme" — matching the Learner's
// Book — by pulling the theme up from the next block when it was split off and
// dropping the redundant "THEME:" word. Also promotes a mis-levelled unit banner to a
// real unit (h1) and demotes any OTHER stray body sub-heading (h2) to a plain lesson
// head, so the table of contents lists units only (no sub-topics), like the LB.
// Returns the numbers of units whose theme the manuscript never supplied (to flag).
function normaliseUnitHeads(blocks) {
  const UNITRE = /^\s*(?:\d+\.\s*)?UNIT\s+(\d+)\b\s*(.*)$/i;
  const isHeadish = (b) => b && (b.t === "h1" || b.t === "h2" || b.t === "h3" || b.t === "head" || b.t === "label");
  const missing = [];
  let seenUnit = false;
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    if (!isHeadish(b) || typeof b.text !== "string") continue;
    const m = b.text.match(UNITRE);
    if (m) {
      const num = m[1];
      let theme = (m[2] || "").trim().replace(/^[:\-–—]\s*/, "").replace(/^THEME\s*:\s*/i, "").trim();
      if (!theme) {
        // The theme was split onto a following block ("THEME: X" head/para). It is
        // usually the very next block, but some units slot a "WEEK 1" head between the
        // banner and the theme — so scan the next few blocks, skipping such heads, and
        // stop at real body content or the next unit so we never borrow another unit's.
        for (let j = i + 1; j <= i + 4 && j < blocks.length; j++) {
          const nb = blocks[j];
          const plain = blockPlain(nb).trim();
          if (UNITRE.test(plain)) break;                       // reached the next unit
          const tm = plain.match(/^THEME\s*:?\s*(.+)$/i);
          if (tm) { theme = tm[1].trim(); blocks.splice(j, 1); break; }
          if (!/^WEEK\s+\d+\b/i.test(plain)) break;            // real content — stop looking
        }
      }
      b.t = "h1";
      b.text = theme ? `UNIT ${num}: ${theme}` : `UNIT ${num}`;
      delete b.segs; delete b.marker; delete b.isList; delete b.numId; delete b.lvl; delete b.noPromote;
      if (!theme) missing.push(num);
      seenUnit = true;
      continue;
    }
    // any OTHER body sub-heading (h2) → a plain lesson head, so it stays off the
    // units-only contents page and matches the LB lesson styling. Also strip a stray
    // list "N." prefix and repair a colon-less strand banner ("STRAND LESSON 1").
    if (seenUnit && b.t === "h2") {
      let t = (b.text || "").replace(/^\s*\d+\.\s*/, "").trim();
      t = t.replace(/^(.+?)\s+(LESSON\s+\d+)\s*$/i, "$1: $2");
      b.t = "head"; b.text = t; delete b.segs; delete b.marker;
    }
  }
  return missing;
}

// Force each unit banner to a supplied theme (a map { "8": "HIV/AIDS", … }), overriding
// whatever the manuscript did. Used to SYNC a Teacher's Guide's unit themes to its Learner's
// Book when the TG manuscript formats themes inconsistently — a bare heading with no "THEME:"
// prefix, or no theme line at all. Runs AFTER normaliseUnitHeads. Also drops a stray duplicate
// theme heading the manuscript left right under the banner (e.g. a "DRUG AND SUBSTANCE ABUSE"
// Heading2 that had no "THEME:" prefix, so it would otherwise repeat as a body head).
function forceUnitThemes(blocks, map) {
  const UNITRE = /^\s*(?:\d+\.\s*)?UNIT\s+(\d+)\b\s*:?\s*(.*)$/i;
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    if (b.t !== "h1" || typeof b.text !== "string") continue;
    const m = b.text.match(UNITRE);
    if (!m) continue;
    const theme = map[m[1]];
    if (!theme) continue;
    b.text = `UNIT ${m[1]}: ${theme}`;
    const nb = blocks[i + 1];
    if (nb && (nb.t === "head" || nb.t === "h2") && typeof nb.text === "string"
        && nb.text.trim().toUpperCase() === String(theme).trim().toUpperCase()) {
      blocks.splice(i + 1, 1);
    }
  }
}

// A reading-lesson activity ("Activity 2: Read the story") is followed in the
// manuscript by the passage itself — a story TITLE (a `head`/h2/h3) plus its
// paragraphs. boxifyActivities normally ends an activity box at the next content
// heading, so only the "Read the story" instruction stays in the box while the
// story orphans as top-level text (often onto the next page). When a box's
// instruction matches this, its box is allowed to absorb the following passage
// title + body (see boxifyActivities).
const READINSTR = /\bread\b[^.]*\b(stor(y|ies)|passage|text|poem|paragraph|dialogue|conversation|letter|note|sentences?)\b/i;

function formatGrade3EngFrontMatter(blocks, detectName) {
  if (!/grade\s*3.*eng/i.test(detectName) && !/eng.*grade\s*3/i.test(detectName)) return;

  const covIdx = blocks.findIndex((b) => b && b.t === "cover");
  if (covIdx < 0) return;

  const imprintBlocks = [
    { t: "showpage" },
    { t: "para", segs: [{ t: "© Zambia Educational Publishing House, 2026.", b: false, it: false }], align: "center" },
    { t: "vspace", h: "4mm" },
    {
      t: "para",
      segs: [{
        t: "All rights reserved. No part of this publication may be reproduced, stored in a retrieval system or transmitted in any form or any means, electronic, mechanical, photocopying, recording, or otherwise, without the prior written permission of the copyright owner or publisher.",
        b: false,
        it: false
      }],
      align: "center"
    },
    { t: "vspace", h: "3mm" },
    { t: "para", segs: [{ t: "ISBN ........", b: false, it: false }], align: "center" },
    { t: "vspace", h: "5mm" },
    { t: "para", segs: [{ t: "Edited by:", b: true, it: false }], align: "center" },
    { t: "para", segs: [{ t: "Bridget Moya and Agness Mumba Wilkins", b: false, it: false }], align: "center" },
    { t: "vspace", h: "4mm" },
    { t: "para", segs: [{ t: "Illustrated by:", b: true, it: false }], align: "center" },
    { t: "para", segs: [{ t: "Njekwa Njekwa", b: false, it: false }], align: "center" },
    { t: "vspace", h: "4mm" },
    { t: "para", segs: [{ t: "Cover and book layout by:", b: true, it: false }], align: "center" },
    { t: "para", segs: [{ t: "Gift Kapula", b: false, it: false }], align: "center" },
    { t: "vspace", h: "5mm" },
    { t: "para", segs: [{ t: "First Published 2026 by:", b: true, it: false }], align: "center" },
    { t: "para", segs: [{ t: "Zambia Educational Publishing House\nP. O. Box 32664\nLusaka, Zambia", b: false, it: false }], align: "center" },
    { t: "vspace", h: "4mm" },
    { t: "para", segs: [{ t: "Printed by:", b: true, it: false }], align: "center" },
    { t: "para", segs: [{ t: "Zambia Educational Publishing House\nLusaka, Zambia", b: false, it: false }], align: "center" },
    { t: "showpage" }
  ];

  const authorHeadIdx = blocks.findIndex((b) => b && (b.t === "h1" || b.t === "head") && /THE\s+AUTHOR/i.test(b.text || ""));

  if (authorHeadIdx > covIdx) {
    blocks.splice(covIdx + 1, authorHeadIdx - (covIdx + 1), ...imprintBlocks);
  }

  const newAuthorHeadIdx = blocks.findIndex((b) => b && (b.t === "h1" || b.t === "head") && /THE\s+AUTHOR/i.test(b.text || ""));
  if (newAuthorHeadIdx >= 0 && newAuthorHeadIdx + 1 < blocks.length) {
    const bioBlk = blocks[newAuthorHeadIdx + 1];
    let bioText = "";
    if (typeof bioBlk === "string") bioText = bioBlk;
    else if (bioBlk.text) bioText = bioBlk.text;
    else if (Array.isArray(bioBlk.segs)) bioText = bioBlk.segs.map((s) => s.t || "").join("");

    if (/Njekwa Njekwa/i.test(bioText)) {
      const colIdx = bioText.indexOf(":");
      const prefix = colIdx >= 0 ? bioText.slice(0, colIdx + 1) : "Njekwa Njekwa:";
      const restText = colIdx >= 0 ? bioText.slice(colIdx + 1) : bioText.replace(/Njekwa Njekwa:?/i, "");
      blocks[newAuthorHeadIdx + 1] = {
        t: "para",
        noPromote: true,
        segs: [
          { t: prefix, b: true, it: false, c: null },
          { t: restText, b: false, it: false, c: null }
        ]
      };
    }
  }
}

// The Foreword / Preface / Acknowledgement signatory: room for a hand signature, then
// the name bold and the title plain, kept as one block (HOUSE-STYLE §3). Lifted out of
// applySeriesFront so the literary layout gets it too — the Literature in English Form 1
// TG printed every signatory line bold italic, two of them alone on the next page.
function groupSignatories(b) {
  // leave signature room before the signatory's name on Foreword/Preface/Ack.
  // The name can arrive as a plain paragraph OR (when bold in the source) as a
  // `head` block, so accept both.
  // Section headings that carry a signatory — English plus local-language
  // equivalents (Lunda: MAZU ATACHI=Foreword, KULEMA…WUNU=Preface,
  // KUSAKILILA=Acknowledgement) so every book's signatory groups identically.
  const SIGSEC = /FOREW|PREFACE|ACKNOWLEDG|MAZU ATACHI|KULEMA\b.*\bWUNU|KUSAKILILA/i;
  // a signatory's name: a trailing honorific "… (Dr)" / "… (Ms.)", OR a leading
  // one "Dr. Name" / "Prof. Name" / "Dr Name" (the period is optional).
  // Trailing parenthetical honorific — allow internal dots/spaces so "(Ph.D.)",
  // "(Ed.D.)", "(M.Ed.)" match as well as "(Dr)" / "(PhD)" — OR a leading title.
  const SIGNAME = /\(\s*(?:dr|ms|mr|mrs|prof|hon|ph\.?\s?d|ed\.?\s?d|m\.?\s?ed|phd)\.?\s*\)\s*$|^(?:dr|prof|mr|mrs|ms|hon)\.?\s+[A-Z]/i;
  // An honorific appearing ANYWHERE (used to catch a run-on signatory that the
  // source glued into one paragraph, e.g. "Noriana Muneku (Ms.)Permanent
  // Secretary…MINISTRY OF EDUCATION").
  const SIGINLINE = /\(\s*(?:dr|ms|mr|mrs|prof|hon|ph\.?\s?d|ed\.?\s?d|m\.?\s?ed|phd)\.?\s*\)/i;
  // A bold signatory line can also arrive as an h2/h3 (a manuscript that styled the name and
  // the organisation as Word headings: Hospitality Form 3 LB), so those count as text lines too.
  const SIGHEAD = new Set(["head", "label", "h2", "h3"]);
  const plainOfBlk = (x) => (SIGHEAD.has(x.t) ? (x.text || "") : (x.segs || []).map((s) => s.t).join("")).trim();
  // An organisation line in a signatory block (e.g. "Ministry of Education",
  // "Zambia Educational Publishing House") is set BOLD and UPPERCASE — the house
  // style the all-caps orgs already follow. Build one signature line, marking the
  // name (bold), all-caps lines (bold), and organisation lines (bold + uppercased).
  const SIGORG = /\b(ministr(y|ies)|publishing house|educational publishing|examinations? council|curriculum development)\b/i;
  const sigLine = (txt, isName) => {
    const isAllCaps = /[A-Z]/.test(txt) && !/[a-z]/.test(txt);
    const isOrg = SIGORG.test(txt);
    return { text: isOrg ? txt.toUpperCase() : txt, bold: isName || isAllCaps || isOrg };
  };
  const isText = (x) => x && (x.t === "para" || SIGHEAD.has(x.t));
  const isBold = (x) => SIGHEAD.has(x.t) || (x.segs ? x.segs.some((s) => s.b) : false);
  {
    let section = "", done = false, withSig = [];
    for (let i = 0; i < b.length; i++) {
      const x = b[i];
      if (x.t === "h1") { section = x.text || ""; done = false; withSig.push(x); continue; }
      const plain = plainOfBlk(x);
      // A run-on signatory: one paragraph that carries the honorific inline and
      // has SEVERAL runs (bold name / plain role / bold organisation) glued with no
      // separating space — the manuscript typed name+title+org as one paragraph
      // whose ONLY formatting break is the run boundary. Multiple non-empty runs is
      // the real signal (a clean single-run name-only line, handled by the next
      // branch below, never has more than one); a trailing "(PhD)" honorific OR a
      // leading "Dr./Prof./…" prefix both count — SIGNAME alone would wrongly
      // exclude the leading-honorific style ("Dr. Beatrice Chirwa…") since it reads
      // as a plausible standalone name line even though it is not one here.
      // Capped in length: a name + title + organisation is short, and a prose paragraph
      // that merely mentions "Dr Lucy Kamboni (PhD)" and has an italic book title in it
      // (two runs) otherwise passed, and the whole Acknowledgement printed as one bold
      // capitalised signatory block (Civic Education Form 4 LB).
      const runonSig = !done && SIGSEC.test(section) && x.t === "para" && Array.isArray(x.segs)
        && plain.length <= 160
        && (SIGINLINE.test(plain) || /^(?:dr|prof|mr|mrs|ms|hon)\.?\s+[A-Z]/i.test(plain))
        && x.segs.filter((s) => s.t.trim()).length >= 2;
      if (runonSig) {
        withSig.push({ t: "sigspace" });
        // a run may hold several lines joined by Word line breaks: judge each on its own, or
        // the organisation word on one line uppercases and bolds the title line too
        const lines = x.segs.flatMap((s) => s.t.split("\n")).map((l) => l.trim()).filter(Boolean)
          .map((l, k) => sigLine(l, k === 0));
        withSig.push({ t: "signature", lines });
        done = true;
        continue;
      }
      // The same signatory typed as ONE paragraph with Word line breaks but NO bold
      // name: with no formatting change the importer keeps it as a single run
      // ("Noriana Muneku (Ms.)\nPermanent Secretary (Administration)\nMINISTRY OF
      // EDUCATION"), so the run test above never fires and the block printed as plain
      // body text while the Preface and Acknowledgement signatories beside it were bold
      // (ICT Form 2 TG). Split on the breaks; the first line must read as a short name.
      const brLines = !done && SIGSEC.test(section) && x.t === "para" && plain.includes("\n")
        ? plain.split("\n").map((l) => l.trim()).filter(Boolean) : null;
      if (brLines && brLines.length >= 2 && brLines.length <= 5 && brLines[0].length <= 60
          && SIGNAME.test(brLines[0])) {
        withSig.push({ t: "sigspace" });
        withSig.push({ t: "signature", lines: brLines.map((l, k) => sigLine(l, k === 0)) });
        done = true;
        continue;
      }
      // A signatory NAME line is short ("Agness Mumba Wilkins (PhD)"); a prose sentence that
      // merely starts with an honorific ("Mr. Eustace Panga Museka wrote the book…") is not a
      // signature, so cap the length or it steals the block from the real signatory below it.
      if (!done && SIGSEC.test(section) && isText(x) && SIGNAME.test(plain) && plain.length <= 60) {
        // Leave room for a hand signature, then render the signatory block (name,
        // title, organisation) as a dedicated block whose lines are EVENLY spaced
        // — consistent across every book (the template controls the gap).
        withSig.push({ t: "sigspace" });
        let j = i;
        const lines = [];
        while (j < b.length && isText(b[j])) {
          // The signatory's name (the first line) is always bold; an all-caps
          // organisation line (e.g. "ZAMBIA EDUCATIONAL PUBLISHING HOUSE") is bold
          // too; the title line (e.g. "Board Chairperson") is always regular weight.
          // A block may hold several lines joined by Word line breaks ("Permanent
          // Secretary (Administration)\nMINISTRY OF EDUCATION"): judge each on its own,
          // or the organisation word on one line uppercases and bolds the title line too.
          plainOfBlk(b[j]).split("\n").map((l) => l.trim()).filter(Boolean)
            .forEach((l, k) => lines.push(sigLine(l, j === i && k === 0)));
          j++;
        }
        withSig.push({ t: "signature", lines });
        done = true;
        i = j - 1;
        continue;
      }
      withSig.push(x);
    }
    b = withSig;
  }
  return b;
}

function applySeriesFront(blocks, { numberLessons = true, fmSpacing = "1.9em", imprintSpacing = null } = {}, detectName = "") {
  formatGrade3EngFrontMatter(blocks, detectName);
  const isUnit = (x) => x.t === "h1" && /^(UNIT|TOPIC|CHAPTER|CHIBALU|CIPATI)\b/i.test(x.text || "");
  // Front-matter section names — English plus local-language equivalents
  // (e.g. Lunda: ANSONEKI=Authors, MAZU ATACHI=Foreword, KULEMA …WUNU=Preface,
  // KUSAKILILA=Acknowledgement, KULUMBULULA=Introduction). "HOW TO USE THIS
  // GUIDE/BOOK", "ABBREVIATIONS" and a "SUGGESTED TEACHING METHODOLOGY" list
  // are common Teacher's-Guide front-matter sections too, often typed with
  // direct bold/size formatting instead of a named Word Heading style (a
  // manuscript that styles most of its front matter properly can still slip
  // into hand-formatting for one or two sections) — without recognising them
  // here they fall through as a plain bold `head` block that looks like a
  // heading but never gets its own page or a Table of Contents entry.
  // "SUGGES+TED" tolerates the manuscript typo "SUGGESSTED" (a doubled S).
  // "(GENERAL|KEY) COMPETEN…" matches by its lead words (the heading often carries a
  // tail, "… TO BE DEVELOPED"), but NOT a "Term – meaning" line that merely starts with
  // them: the Grade 3 CTS TG's HOW TO USE list has the bullet "General competences –
  // broad competences developed through learning activities.", which was promoted to a
  // full-page section with its own contents entry.
  const FM = /^(THE\s+)?AUTHOR(S|[’']S|S[’'])?(\s+BIOGRAPH(Y|IES))?$|^ABOUT\s+THE\s+AUTHORS?$|^EDITORS?$|^FOREW(O|A)RD$|^PREFACE$|^ACKNOWLEDG|^INTRODUCTION$|^(GENERAL|KEY)\s+COMPETEN\w*\b(?!\s*[–—-]\s+[a-z])|^(LIST OF )?ACRONYMS\b|^HOW\s+TO\s+USE(\s+THIS\s+(BOOK|GUIDE))?$|^ABBREVIATIONS?$|^SUGGES+TED\s+TEACHING\s+METHODOLOGY$|^ANSONEKI$|^MAZU ATACHI$|^KULEMA\b.*\bWUNU$|^KUSAKILILA$|^KULUMBULULA$/i;
  // promote a stray front-matter section name (e.g. an un-styled "INTRODUCTION",
  // or one the source put in a bulleted list) to a real heading so it gets its
  // own page. Accept label/head AND listitem/para blocks, AND h2/h3 — a manuscript
  // sometimes styles a front-matter section as a Word "Heading2" (inconsistent with
  // its own Heading1 use elsewhere for Authors/Foreword/etc.), which the importer
  // takes at face value and emits as an h2/h3 sub-head block. Left unpromoted, that
  // heading renders as a plain in-flow sub-head with no page break before it — so it
  // silently lands wherever the preceding section's text happens to end, stranded at
  // the foot of that page instead of starting its own.
  const fmText = (x) => (x.segs ? x.segs.map((s) => s.t).join("") : (x.text || "")).trim();
  const firstUnit0 = blocks.findIndex(isUnit);
  let b = blocks.map((x, i) =>
    (firstUnit0 < 0 || i < firstUnit0) && !x.noPromote &&
    (x.t === "label" || x.t === "head" || x.t === "listitem" || x.t === "para" || x.t === "h2" || x.t === "h3") &&
    FM.test(fmText(x))
      ? { t: "h1", text: fmText(x) } : x);
  // we place our own table of contents, so drop any auto/imported one
  b = b.filter((x) => x.t !== "toc");

  b = groupSignatories(b);

  // number the lessons (h2) within each body unit (1, 2, 3…), restarting per
  // unit, by baking the number into the heading text — so it shows in BOTH the
  // body and the generated table of contents. (Skipped when the manuscript's
  // sub-topics are already numbered, e.g. Physics "Sub-Topic 4.1.1: …".)
  if (numberLessons) {
    // A back-matter section (APPENDICES, GLOSSARY, REFERENCES…) after the last unit
    // is not itself a unit and its own h2 sub-headings are not lesson components —
    // stop numbering there, or a heading like "STANDARD PERFORMANCE LEVELS (CBC)"
    // wrongly inherits the LAST unit's running count ("4." tacked onto the first
    // back-matter h2, continuing from that unit's own 1/2/3).
    const BACKMATTER = /^(GLOSSARY|REFERENCES?|BIBLIOGRAPHY|APPENDI(X|CES)|INDEX|ACRONYMS)\b/i;
    let n = 0, inUnit = false;
    for (const x of b) {
      if (isUnit(x)) { inUnit = true; n = 0; }
      else if (inUnit && (x.t === "h1" || x.t === "head" || x.t === "label") && BACKMATTER.test((x.text || "").trim())) { inUnit = false; }
      // Skip sub-topics the manuscript already numbers ("SUB-TOPIC 3.1.1: …" or a
      // bare "3.1.1 …") — only auto-number named lessons (the English gospel).
      // No \b after TOPIC here: a manuscript sometimes glues the number straight onto the
      // word ("Sub- Topic1.1.2"), and \b never fires between a letter and a following
      // digit (both are "word" characters, so there is no boundary to match).
      // "Introduction" and "Tumbling Activities" are excluded book-wide: an author
      // round explicitly asked for these two to carry NO number (CTS Grade 3 LB —
      // "remove this number" on both), while every other numbered h2 in this book
      // was left alone/wanted renumbered, not stripped. Excluded from the COUNT too
      // (not just unlabelled), so a later sibling doesn't skip a number.
      else if (inUnit && x.t === "h2" && /^(introduction|tumbling activities)$/i.test((x.text || "").trim())) {
        // no-op: leave unnumbered, don't advance n
      } else if (inUnit && x.t === "h2" && !/^(SUB[-\s‐-―]*TOPIC|TOPIC)\s*:?\s*[\d.]/i.test(x.text) && !/^\d+(\.\d+)+\b/.test(x.text)) {
        n += 1; x.text = `${n}. ${x.text}`;
      }
    }
  }

  const coverIdx = b.findIndex((x) => x.t === "cover");
  const unitIdx = b.findIndex(isUnit);
  // first front-matter heading = first h1 before the body units (else the units)
  const frontI = b.findIndex((x, i) => x.t === "h1" && (unitIdx < 0 || i < unitIdx));
  const out = [];
  for (let i = 0; i < b.length; i++) {
    if (coverIdx >= 0 && i === coverIdx + 1) {
      out.push({ t: "titlestart" }); out.push({ t: "titlepage", lines: b[coverIdx].lines, byline: b[coverIdx].byline });
      if (imprintSpacing) out.push({ t: "parspacing", v: imprintSpacing });   // the copyright page follows
    }
    if (frontI >= 0 && i === frontI) { out.push({ t: "toc" }); out.push({ t: "showpage", spacing: fmSpacing }); }
    if (unitIdx >= 0 && i === unitIdx) out.push({ t: "bodystart" });
    out.push(b[i]);
  }
  // a back cover as the very last page (echoes the front; barcode/ISBN reserved)
  if (coverIdx >= 0) out.push({ t: "backcover", lines: b[coverIdx].lines, logo: b[coverIdx].logo });
  return out;
}

// A block's runs live under `segs` (paragraphs) or `qseg` (exercise/assessment
// question parts); plain-text blocks (headings/labels) carry `text`.
const segKey = (b) => (b.segs ? "segs" : b.qseg ? "qseg" : null);
// Plain text of a block. Figure/table captions live on an image block's `caption`
// (or, for side-by-side rows, on each `images[].caption`), so surface those too —
// otherwise an override can never reach a caption's text (e.g. a mis-numbered "Fig. N:").
// A Learning Activity/Exercise/Assessment BOX's own title lives on `.title`
// (activity/assessment) or `.heading` (exercise) — a plain string field the box
// itself carries, separate from the `.body`/`.parts` content nested inside it.
// `recase` already had to special-case this (see its own comment); surfacing it
// here too lets every other text-editing override (`edit`, `editAll`, …) reach a
// typo in a box's own title instead of silently no-op'ing on it.
const titleKey = (b) => (b.t === "exercise" ? "heading" : (b.t === "activity" || b.t === "assessment") ? "title" : null);
const blockPlain = (b) => {
  const k = segKey(b);
  if (k) return b[k].map((s) => s.t).join("");
  if (typeof b.text === "string" && b.text) return b.text;
  if (typeof b.caption === "string") return b.caption;
  if (b.t === "imagerow" && Array.isArray(b.images)) return b.images.map((im) => im.caption || "").join(" ");
  const tk = titleKey(b);
  if (tk && typeof b[tk] === "string") return b[tk];
  return "";
};
function setBlockText(b, text) {
  const k = segKey(b);
  if (k) b[k] = [{ t: text, b: false, it: false, c: null }];
  else if (typeof b.text !== "string" && typeof b.caption === "string") b.caption = text;
  else b.text = text;
}
// Like setBlockText, but the replacement carries lightweight markup (**bold**,
// *italic*, $math$) parsed into runs — used where a rewrite must KEEP formatting
// (e.g. a bold label with an inserted colon). Falls back to plain for text-only
// blocks (headings/captions) that have no run array.
function setBlockSegs(b, segs) {
  const k = segKey(b);
  if (k) b[k] = segs;
  else setBlockText(b, segs.map((s) => s.t).join(""));
}
// Replace a substring WITHIN a block, preserving the formatting of every run
// that lies outside the edited span (unlike setBlockText, which flattens the
// whole block). `repl` may be "" to delete the span.
function editBlockText(b, find, repl) {
  const k = segKey(b);
  if (!k) {
    if (typeof b.text === "string" && b.text.includes(find)) { b.text = b.text.replace(find, repl); return; }
    if (typeof b.caption === "string" && b.caption.includes(find)) { b.caption = b.caption.replace(find, repl); return; }
    if (b.t === "imagerow" && Array.isArray(b.images)) {
      for (const im of b.images) if (typeof im.caption === "string" && im.caption.includes(find)) { im.caption = im.caption.replace(find, repl); return; }
    }
    const tk = titleKey(b);
    if (tk && typeof b[tk] === "string" && b[tk].includes(find)) { b[tk] = b[tk].replace(find, repl); return; }
    return;
  }
  const r = replaceSegSpan(b[k], find, repl);
  if (r) b[k] = r.segs;
}
// Replace ONE occurrence of `find` in a run list, even where it straddles several runs
// — which is the normal case, since Word splits a sentence into a run per styling
// change and the importer adds a run of its own for every line break inside a cell.
// Returns the rewritten runs and the offset just past the replacement (so a caller
// can walk on to the next occurrence), or null when the text isn't there.
function replaceSegSpan(segs, find, repl, from) {
  if (!Array.isArray(segs) || !find) return null;
  const full = segs.map((s) => s.t).join("");
  const start = full.indexOf(find, from || 0);
  if (start < 0) return null;
  const end = start + find.length;
  // A span wholly inside one run is rewritten in that run. Split into pieces, an equation
  // run broke its own Typst source ("unclosed string"): the Agricultural Science Form 5 TG's
  // "quantiy" typo sits inside a PED formula's fraction.
  let at = 0;
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i], segEnd = at + s.t.length;
    if (start >= at && end <= segEnd) {
      const t = s.t.slice(0, start - at) + repl + s.t.slice(end - at);
      const out = segs.slice(); out[i] = { ...s, t };
      return { segs: out.filter((x) => x.t !== ""), next: start + repl.length };
    }
    at = segEnd;
  }
  const out = [];
  let pos = 0, inserted = false;
  for (const s of segs) {
    const segStart = pos, segEnd = pos + s.t.length; pos = segEnd;
    if (segEnd <= start || segStart >= end) { out.push(s); continue; }   // outside the span
    const pre = s.t.slice(0, Math.max(0, start - segStart));
    const post = s.t.slice(Math.max(0, end - segStart));
    if (pre) out.push({ ...s, t: pre });
    // Keep THIS run's own styling (bold/italic/colour) on the replacement text
    // instead of resetting it to plain — a substring replaced inside an
    // italicised (or bold/coloured) run must stay italic, not revert to plain.
    if (!inserted && repl) { out.push({ ...s, t: repl }); inserted = true; }
    if (post) out.push({ ...s, t: post });
  }
  return { segs: out.filter((s) => s.t !== ""), next: start + repl.length };
}
// Like editBlockText, but targets a qa PART'S OWN ANSWER (`.a`/`.aseg`) instead of its
// question (`.qseg`/`.text`) — `segKey()`/`blockPlain()` never look at the answer side,
// so `edit`/`editAll` can't reach it. Needed for a stray leftover option letter the
// manuscript's own answer text carries (e.g. "C use of basso continuo" on a question
// that isn't even a lettered multiple-choice), which lives only in this field.
function editBlockAnswerText(b, find, repl) {
  if (Array.isArray(b.aseg) && b.aseg.length) {
    const full = b.aseg.map((s) => s.t).join("");
    const start = full.indexOf(find);
    if (start < 0) return false;
    const end = start + find.length;
    const out = [];
    let pos = 0, inserted = false;
    for (const s of b.aseg) {
      const segStart = pos, segEnd = pos + s.t.length; pos = segEnd;
      if (segEnd <= start || segStart >= end) { out.push(s); continue; }
      const pre = s.t.slice(0, Math.max(0, start - segStart));
      const post = s.t.slice(Math.max(0, end - segStart));
      if (pre) out.push({ ...s, t: pre });
      // Keep this run's own styling on the replacement (see editBlockText).
      if (!inserted && repl) { out.push({ ...s, t: repl }); inserted = true; }
      if (post) out.push({ ...s, t: post });
    }
    b.aseg = out.filter((s) => s.t !== "");
    return true;
  }
  if (typeof b.a === "string" && b.a.includes(find)) { b.a = b.a.replace(find, repl); return true; }
  return false;
}
// Per-book editorial overrides, kept in a sidecar `<book>.overrides.json` so the
// manuscript itself stays pristine:
//   fill:    [{ after: "Edited by", text: "…" }]  — write a value into the dotted
//            placeholder line that follows a label.
//   replace: [{ find: "substring", with: "…" }]   — swap a paragraph that contains
//            the given text for new text.
// Every block that carries editable text, INCLUDING those nested inside an
// activity/box `body` or an exercise/assessment `parts`/`intro`/`extra`. Returned
// as live references, so mutating one edits the document in place. `edit`/`replace`
// use this so a fix reaches text the writer buried inside a boxed activity.
// One look for what recurs. `boldLabels`: a label prints bold in the style of the text it
// heads, the words after it are not bold; matched at the start of a run list, so it reaches
// exercise parts too. `boxTailOut`: a closing line typed inside a box goes under it as a
// plain paragraph. `plainTableBody`: a table's body rows lose the bold its header keeps.
// `plainParts`: an exercise or assessment set bold throughout loses it (table headers stay).
function standardiseRuns(blocks, ov) {
  const labels = [...(ov.boldLabels || [])].sort((a, b) => b.length - a.length);
  const isRuns = (v) => Array.isArray(v) && v.length > 0 && v.every((x) => x && typeof x.t === "string" && "c" in x);
  const applyLabel = (runs) => {
    const text = runs.map((r) => r.t).join("");
    const lead = text.length - text.trimStart().length;
    const label = labels.find((l) => text.startsWith(l, lead) && /^(:|\.|\s*$)/.test(text.slice(lead + l.length)));
    if (!label) return;
    let end = lead + label.length;
    if (text[end] === ":") end += 1;
    const inked = runs.filter((r) => r.t.trim());
    const it = ov.italicAssessments ? true : inked[inked.length - 1].it;
    const out = [];
    let pos = 0;
    for (const r of runs) {
      const cut = Math.min(Math.max(end - pos, 0), r.t.length);
      if (cut > 0) out.push({ ...r, t: r.t.slice(0, cut), b: true, it });
      if (cut < r.t.length) out.push({ ...r, t: r.t.slice(cut), b: false });
      pos += r.t.length;
    }
    runs.splice(0, runs.length, ...out);
  };
  const unbold = (v) => {
    if (!v || typeof v !== "object") return;
    if (isRuns(v)) { v.forEach((r) => { r.b = false; }); return; }
    if (Array.isArray(v.rows)) { v.rows.slice(1).forEach(unbold); return; }
    Object.values(v).forEach(unbold);
  };
  // dropParts: a line of an exercise or assessment that repeats its heading, by exact text.
  // Compared with zero-width characters removed and spaces collapsed: a line typed as
  // "kidded​ ×100" or "died                x 100%" (Agricultural Science Form 5 TG) looks
  // like the text the override names but never equalled it.
  const partKey = (s) => String(s || "").replace(/[​-‍﻿]/g, "").replace(/\s+/g, " ").trim();
  // A rubric line typed twice — once as the assessment's lead and again as numbered
  // question 1 (the Commerce Form 2 LB's Topic 2.1 assessment: "Instructions: Answer all
  // the questions. 1. Instructions: Answer all the questions. 1. Using an example…").
  // The repeat goes, and the questions after it move up a number so they start at 1.
  for (const b of blocks) if (Array.isArray(b.parts)) {
    const at = b.parts.findIndex((p, k) => k > 0 && p.kind === "q" && b.parts[k - 1].kind === "lead"
      && partKey(p.q) && partKey(p.q) === partKey(b.parts[k - 1].q));
    if (at < 0) continue;
    const depth = b.parts[at].depth;
    b.parts.splice(at, 1);
    for (const p of b.parts.slice(at)) {
      const m = p.kind === "q" && p.depth === depth && String(p.marker || "").match(/^(\d+)(\D*)$/);
      if (m) p.marker = `${+m[1] - 1}${m[2]}`;
    }
  }
  for (const find of ov.dropParts || []) {
    let n = 0;
    for (const b of blocks) if (Array.isArray(b.parts)) {
      const kept = b.parts.filter((p) => partKey(p.q) !== partKey(find));
      n += b.parts.length - kept.length;
      b.parts = kept;
    }
    if (!n) console.warn("!  dropParts not matched:", find);
  }
  for (const find of ov.plainParts || []) {
    const b = blocks.find((x) => Array.isArray(x.parts) && JSON.stringify(x.parts).includes(find));
    if (b) unbold(b.parts); else console.warn("!  plainParts not matched:", find);
  }
  // italicAssessments: a book whose assessments carry answers only. House rule: an answer is
  // italic; these arrive as question parts, so answer() never reached them.
  if (ov.italicAssessments) {
    const slant = (v) => {
      if (!v || typeof v !== "object") return;
      if (isRuns(v)) { v.forEach((r) => { r.it = true; }); return; }
      Object.values(v).forEach(slant);
    };
    blocks.filter((b) => b.t === "assessment").forEach((b) => slant(b.parts));
  }
  // boxTitleNoStop: box titles end the way most of them do, without a full stop
  if (ov.boxTitleNoStop) for (const b of blocks) {
    if (b.t !== "activity" || typeof b.title !== "string") continue;
    b.title = b.title.replace(/\.\s*$/, "");
    const last = (b.titleSegs || []).filter((s) => (s.t || "").trim()).pop();
    if (last) last.t = last.t.replace(/\.\s*$/, "");
  }
  // fieldLabels: the majority form wins. A label on its own line that the book mostly runs
  // into its text ("Teacher Reflection: Record …") joins the paragraph under it.
  const fieldLabels = ov.fieldLabels || [];
  const joinFields = (list) => {
    for (let i = list.length - 2; i >= 0; i--) {
      const a = list[i], n = list[i + 1];
      if (!a || !n) continue;
      const own = (a.q != null ? a.q : (a.text != null ? a.text : blockPlain(a)) || "").trim().replace(/:$/, "");
      if (!fieldLabels.includes(own)) continue;
      const key = Array.isArray(n.segs) ? "segs" : Array.isArray(n.qseg) ? "qseg" : null;
      if (!key || !n[key].length || n.kind === "table" || n.t === "table" || n.marker) continue;
      const it = n[key][n[key].length - 1].it;
      n[key].unshift({ t: own + ": ", b: true, it, c: null });
      if (typeof n.q === "string") n.q = own + ": " + n.q;
      list.splice(i, 1);
    }
  };
  const walkLists = (v) => {
    if (!v || typeof v !== "object") return;
    if (Array.isArray(v)) { if (v.some((x) => x && typeof x === "object" && (x.t || x.kind))) joinFields(v); v.forEach(walkLists); return; }
    Object.values(v).forEach(walkLists);
  };
  if (fieldLabels.length) walkLists(blocks);
  const seen = new Set();
  const visit = (v) => {
    if (!v || typeof v !== "object" || seen.has(v)) return;
    seen.add(v);
    if (isRuns(v)) { if (labels.length) applyLabel(v); return; }
    if (Array.isArray(v)) { v.forEach(visit); return; }
    if (Array.isArray(v.rows)) for (const t of ov.plainTableBody || []) {
      if (!v.rows.some((row) => Array.isArray(row) && row.some((c) => c && (c.text || "").trim() === t.cell))) continue;
      v.rows.slice(t.headerRows == null ? 1 : t.headerRows).forEach((row) => row.forEach((c) => (c.segs || []).forEach((s) => { s.b = false; })));
    }
    Object.values(v).forEach(visit);
  };
  visit(blocks);
  for (const o of ov.boxTailOut || []) {
    let n = 0;
    for (let i = 0; i < blocks.length; i++) {
      const body = blocks[i].body;
      if (!Array.isArray(body)) continue;
      const k = body.findIndex((x) => blockPlain(x).includes(o.find));
      if (k < 0) continue;
      body.splice(k, 1);
      blocks.splice(i + 1, 0, { t: "para", segs: [{ t: o.with, b: false, it: false, c: null }] });
      n++;
    }
    if (!n) console.warn("!  boxTailOut not matched:", o.find);
  }
}

// Uniform run colour. The same kind of thing must not print in a different colour on a
// different page, and manuscripts routinely break that: the Religious Education Form 2
// Learner's Book coloured its scripture references bright blue 143 times, navy 56
// times, green 4 times and blue-violet once, so "Bhagavad Gita 5:18" stood out green on
// printed page 14 among blue references everywhere else in the book.
//
// Two passes, in order:
//
//  1. A near-black run colour is DROPPED rather than normalised. Pasting from a browser
//     or another document leaves body text at 0A0A0A, 181818, 222222, 0F1115 — shades a
//     reader cannot name but which leave one paragraph sitting slightly off its
//     neighbours. That is paste residue, never a decision, so it gives way to the body
//     colour. It is also the bulk of what manuscripts carry: the two Geography Learner's
//     Books hold 249 and 117 such runs between them and not one real colour among them.
//
//  2. Whatever real colour survives collapses onto the one the book uses MOST. A book
//     that colours one kind of thing settles on one colour for it. A book that never had
//     more than one real shade is left exactly as it was — which, once the near-blacks
//     are gone, is every other book currently in output/.
//
// `keepRunColours: true` in a book's overrides turns the pass off whole, for a
// manuscript whose several colours are genuinely carrying meaning.
function normaliseRunColours(blocks, keep) {
  if (keep) return;
  const segs = [];
  const visit = (v) => {
    if (!v || typeof v !== "object") return;
    if (Array.isArray(v)) { for (const x of v) visit(x); return; }
    // A run is the only thing carrying both its own text and a colour slot; a block's
    // `t` is its type name and has no `c` beside it.
    if (typeof v.t === "string" && "c" in v) segs.push(v);
    for (const k of Object.keys(v)) if (v[k] && typeof v[k] === "object") visit(v[k]);
  };
  visit(blocks);
  const hex = (c) => (typeof c === "string" && /^#?[0-9A-Fa-f]{6}$/.test(c) ? c.replace("#", "").toUpperCase() : null);
  const nearBlack = (h) => {
    const r = parseInt(h.slice(0, 2), 16), g = parseInt(h.slice(2, 4), 16), b = parseInt(h.slice(4, 6), 16);
    return Math.max(r, g, b) <= 0x40 && Math.max(r, g, b) - Math.min(r, g, b) <= 0x18;
  };
  let dropped = 0;
  for (const s of segs) { const h = hex(s.c); if (h && nearBlack(h)) { s.c = null; dropped++; } }
  const tally = new Map();
  for (const s of segs) { const h = hex(s.c); if (h) tally.set(h, (tally.get(h) || 0) + 1); }
  let snapped = 0, win = null;
  if (tally.size > 1) {
    win = [...tally.entries()].sort((a, b) => b[1] - a[1])[0][0];
    for (const s of segs) { const h = hex(s.c); if (h && h !== win) { s.c = win; snapped++; } }
  }
  if (dropped || snapped) {
    const bits = [];
    if (dropped) bits.push(`${dropped} near-black run(s) returned to the body colour`);
    if (snapped) bits.push(`${snapped} run(s) snapped to #${win}`);
    console.log("   uniform run colour: " + bits.join("; "));
  }
}

function allTextBlocks(blocks) {
  const out = [];
  const visit = (arr) => {
    for (const b of arr) {
      if (!b || typeof b !== "object") continue;
      const tk = titleKey(b);
      if (b.segs || b.qseg || typeof b.text === "string" || typeof b.caption === "string" || b.t === "imagerow" || b.t === "image" || (tk && typeof b[tk] === "string")) out.push(b);
      for (const k of Object.keys(b)) {
        if (Array.isArray(b[k]) && b[k].some((x) => x && typeof x === "object" &&
            (x.segs || x.qseg || typeof x.text === "string" || x.body || x.parts))) visit(b[k]);
      }
    }
  };
  visit(blocks);
  return out;
}
// Parse a lightweight markup string into runs: **bold**, *italic*, and $typst math$.
// Everything else is a plain run. Used by `replaceSection` so author-supplied
// replacement content (e.g. references with italic titles) keeps its formatting.
function mkSegs(str) {
  const segs = [];
  const re = /\*\*([^*]+)\*\*|\*([^*]+)\*|\$([^$]+)\$|([^*$]+)/g;
  let m;
  while ((m = re.exec(str))) {
    if (m[1] != null) segs.push({ t: m[1], b: true, it: false, c: null });
    else if (m[2] != null) segs.push({ t: m[2], b: false, it: true, c: null });
    else if (m[3] != null) segs.push({ t: m[3], m: true, display: false, b: false, it: false, c: null });
    else segs.push({ t: m[4], b: false, it: false, c: null });
  }
  return segs.length ? segs : [{ t: str, b: false, it: false, c: null }];
}

function applyOverrides(blocks, ov) {
  const flat = allTextBlocks(blocks);
  // textFix: [{ find, with }] — a blunt, whole-tree literal replacement applied to
  // EVERY text string anywhere in the block tree: segment runs, plain-text mirrors
  // (an exercise part's `q` alongside its `qseg`), headings, captions and table
  // cells. `editAll` only reaches blocks that `blockPlain` can see and rewrites one
  // span per block, so a recurring typo can survive inside boxed activity bodies and
  // in the plain mirrors. Use this for spelling repairs ("reallife" -> "real-life")
  // where every occurrence must change; use `edit`/`editAll` when the surrounding
  // run formatting matters or only one occurrence should change.
  for (const tf of ov.textFix || []) {
    if (!tf || typeof tf.find !== "string" || !tf.find) continue;
    const repl = tf.with != null ? String(tf.with) : "";
    let n = 0;
    const walk = (o) => {
      if (o == null || typeof o !== "object") return;
      if (Array.isArray(o)) { for (const x of o) walk(x); return; }
      const segList = Array.isArray(o.segs) ? o.segs : Array.isArray(o.qseg) ? o.qseg : null;
      if (segList && segList.length > 0) {
        const combined = segList.map(s => (s && typeof s.t === "string") ? s.t : "").join("");
        if (combined.includes(tf.find)) {
          const newCombined = combined.split(tf.find).join(repl);
          const firstSeg = segList[0] || {};
          if (Array.isArray(o.segs)) o.segs = [{ ...firstSeg, t: newCombined }];
          if (Array.isArray(o.qseg)) o.qseg = [{ ...firstSeg, t: newCombined }];
          if (typeof o.plain === "string") o.plain = o.plain.split(tf.find).join(repl);
          if (typeof o.q === "string") o.q = o.q.split(tf.find).join(repl);
          n++;
        }
      }
      for (const k of Object.keys(o)) {
        if (k === "segs" || k === "qseg") continue;
        const v = o[k];
        if (typeof v === "string") { if (v.includes(tf.find)) { o[k] = v.split(tf.find).join(repl); n++; } }
        else walk(v);
      }
    };
    walk(blocks);
    if (!n) console.warn("!  textFix not matched:", tf.find);
  }
  // A blank Word paragraph imports as a `vspace` block (no text field at all), not an
  // empty paragraph, and the line right after ours can be ANOTHER label — one containing
  // a colon ANYWHERE, not just at the end (some manuscripts glue a dot-leader straight
  // onto the label, e.g. "Cover and Book layout by:................." — the colon sits
  // mid-string, not at the end) — or one ending in a bare "by" with no colon at all
  // ("Illustrated by"). Never a value to fill, so it must not be mistaken for our
  // placeholder just because ours was blank.
  const FILL_LABELISH = /:|\bby\s*$/i;
  for (const f of ov.fill || []) {
    const i = blocks.findIndex((b) => blockPlain(b).trim().toLowerCase().startsWith(f.after.toLowerCase()));
    if (i < 0) continue;
    let target = -1;
    for (let j = i + 1; j < Math.min(i + 3, blocks.length); j++) {
      const b = blocks[j];
      if (b && b.t === "vspace") continue;
      const txt = blockPlain(b).trim();
      if (txt === "") continue;
      if (FILL_LABELISH.test(txt)) break;   // another label — nothing safe to reuse here
      target = j;
      break;
    }
    if (target >= 0) { setBlockText(blocks[target], f.text); continue; }
    // Nothing safe to reuse (only a blank line, or the very next real content is
    // another label) — insert a fresh line for the value right after the label,
    // rather than writing into a non-text `vspace` block (silently renders nothing)
    // or overwriting an unrelated section.
    blocks.splice(i + 1, 0, { t: "para", segs: [{ t: f.text, b: false, it: false, c: null }], align: "center" });
  }
  for (const r of ov.replace || []) {
    // `after`: take the first match AFTER the block containing `after` — for a paragraph
    // the manuscript repeats word for word in several activities (the Physics Form 2 TG
    // gives three thermometer activities one identical Procedure), where the first match
    // is the wrong one.
    const from = r.after ? flat.findIndex((x) => blockPlain(x).includes(r.after)) : -1;
    if (r.after && from < 0) { console.warn("!  replace 'after' not matched:", r.after); continue; }
    const b = flat.find((x, i) => i > from && blockPlain(x).includes(r.find));
    // Warn when nothing matched, the way edit/editAll/setMarker/fixExercise already do.
    // This was silent, so an override whose `find` drifted from the manuscript by one
    // space or a changed word simply did nothing and the book built clean — the edit
    // looked applied until someone read the page. Silence is the wrong default for a
    // primitive whose whole job is to change text that is meant to be there.
    if (!b) { console.warn("!  replace not matched:", r.find); continue; }
    // Honour the same lightweight markup every other author-facing primitive takes
    // (**bold**, *italic*, $math$) instead of flattening to one plain run. Activity
    // bodies are styled "bold label: italic body", so a flattened rewrite of a
    // Procedure or Teacher tips paragraph came out roman and unlabelled next to its
    // untouched siblings. Reviewers write their replacements as "**Procedure:** ..."
    // already, so this renders what they actually asked for. Text with no markers
    // parses to a single plain run, exactly as before.
    // `with` may also be an ARRAY of lines: the first rewrites the block, the rest are
    // set straight after it in the SAME body (an activity's, a box's, or the page) —
    // "- text" as a bullet, "1. text" as a numbered item, anything else a paragraph.
    // A reviewer's rewrite of an activity's "Expected findings/observations:" often
    // turns one sentence into a short list, which a one-block replace cannot hold.
    const lines = Array.isArray(r.with) ? r.with : [r.with];
    setBlockSegs(b, mkSegs(lines[0]));
    if (lines.length > 1) {
      let host = null;
      const walk = (arr) => {
        if (host) return;
        if (arr.includes(b)) { host = arr; return; }
        for (const x of arr) if (x && typeof x === "object")
          for (const k of Object.keys(x)) if (Array.isArray(x[k]) && x[k].some((y) => y && typeof y === "object")) walk(x[k]);
      };
      walk(blocks);
      if (!host) { console.warn("!  replace: no body found for extra lines of", r.find); continue; }
      const listId = `rep_${r.find.slice(0, 12)}`;
      const extra = lines.slice(1).map((ln) => {
        const m = /^(?:(-)|(\d+\.))\s+(.*)$/s.exec(ln);
        if (!m) return { t: "para", segs: mkSegs(ln) };
        return { t: "para", segs: mkSegs(m[3]), isList: true, numId: listId, lvl: 0, marker: m[1] ? "•" : m[2] };
      });
      host.splice(host.indexOf(b) + 1, 0, ...extra);
    }
  }
  // setCaption: [{ near|file, index, text }] — set the caption of an image. Match by
  // `near` (an existing caption's text, on a lone image or any image in a row) or by
  // `file` (a substring of the image's file path — handy for a swapped-in image that
  // has NO caption, e.g. a figure whose number was baked into the picture and has been
  // cropped out). `index` picks which image in a row (default 0); `text` is written.
  for (const sc of ov.setCaption || []) {
    // A picture set beside the text sits inside a `sidefig`, whose `images` the flat
    // block list does not reach — so neither `file` nor `near` could find it, and a
    // side picture's caption could not be corrected at all. The same holds for a picture
    // inside an activity box (`img`) or an exercise answer (an `image` part): the
    // Agricultural Science Form 5 TG's six answer diagrams could not be captioned.
    const sideIm = (function find(arr) {
      for (const x of arr || []) {
        if (!x || typeof x !== "object") continue;
        if (x.t === "sidefig" || x.t === "img" || x.kind === "image") {
          const im = (x.images || []).find((m) => sc.file ? (m.file || "").includes(sc.file) : (m.caption || "").includes(sc.near));
          if (im) return im;
        }
        for (const k of Object.keys(x)) if (k !== "images" && Array.isArray(x[k])) { const r = find(x[k]); if (r) return r; }
      }
      return null;
    })(blocks);
    if (sideIm) { sideIm.caption = sc.text; continue; }
    let b = flat.find((x) => sc.file
      ? ((x.t === "image" && (x.file || "").includes(sc.file)) || (x.t === "imagerow" && (x.images || []).some((im) => (im.file || "").includes(sc.file))))
      : ((x.t === "imagerow" && (x.images || []).some((im) => (im.caption || "").includes(sc.near))) || (typeof x.caption === "string" && x.caption.includes(sc.near))));
    if (!b && sc.near) {
      const idx = flat.findIndex(x => blockPlain(x).includes(sc.near));
      if (idx >= 0) {
        const adjImg = flat.slice(Math.max(0, idx - 2), idx + 3).find(x => x.t === "image" || x.t === "imagerow");
        if (adjImg) {
          b = adjImg;
        }
      }
    }
    if (!b) { console.warn("!  setCaption not matched:", sc.near || sc.file); continue; }
    if (b.t === "imagerow") {
      let idx = sc.index || 0;
      if (sc.file) { const j = b.images.findIndex((im) => (im.file || "").includes(sc.file)); if (j >= 0) idx = j; }
      const im = b.images[idx]; if (im) im.caption = sc.text;
    }
    else b.caption = sc.text;

    // Clear any standalone paragraph block that repeats this caption text.
    // Gated on `near` alone, this never ran for a caption matched by `file`, so
    // attaching a caption that way left the writer's loose copy of it still sitting
    // in the running text — which is the whole defect being fixed (the RE Form 2
    // Learner's Book types its Fig. 4 caption two paragraphs below the picture, so
    // the picture printed captionless and the caption printed as a stray centred
    // line mid-page). `text` identifies the duplicate just as well, and is matched
    // whole rather than as a substring, so it can only remove an exact repeat.
    if (sc.near || sc.text) {
      for (const p of flat) {
        if (p && p !== b && (p.t === "para" || p.t === "figcaption")) {
          const plain = blockPlain(p).trim();
          if ((sc.near && plain.includes(sc.near)) || (sc.text && plain === sc.text)) {
            p.t = "none";
            p.segs = [];
          }
        }
      }
    }
  }
  // dropDupImages: true — within each image row, drop any image whose file already
  // appeared earlier in the SAME row (a manuscript that pasted the identical picture
  // twice, e.g. Grade 2 p107 feelings comic laid out as image31,image32,image31). Keeps
  // the first occurrence; a row left with one image collapses to a lone centred image.
  if (ov.dropDupImages) {
    let n = 0;
    for (const b of flat) {
      if (b.t !== "imagerow" || !Array.isArray(b.images)) continue;
      const seen = new Set();
      const kept = [];
      for (const im of b.images) {
        const k = im.file || JSON.stringify(im);
        if (seen.has(k)) { n++; continue; }
        seen.add(k); kept.push(im);
      }
      if (kept.length === b.images.length) continue;
      if (kept.length === 1) { b.t = "image"; Object.assign(b, kept[0]); delete b.images; }
      else b.images = kept;
    }
    if (!n) console.warn("!  dropDupImages matched nothing");
  }
  // stripCaptionLabels: true — remove a leading "Figure N:" / "Table N:" numbering prefix from
  // every figure/table caption, leaving only the description ("Figure 2: Squares in real objects"
  // -> "Squares in real objects"). For an author who numbered figures/tables in the manuscript but
  // wants the printed book to show descriptions only. Opt-in per book (most books keep their numbers).
  if (ov.stripCaptionLabels) {
    const LBL = /^\s*(figure|fig\.?|table|tbl\.?)\s*\d+\s*[:.\-–]?\s*/i;
    let n = 0;
    const strip = (s) => s.replace(LBL, "").replace(/^\s+/, "");
    for (const b of flat) {
      if (b.t === "figcaption" && typeof b.text === "string" && LBL.test(b.text)) { b.text = strip(b.text); n++; }
      if (b.t === "image" && typeof b.caption === "string" && LBL.test(b.caption)) { b.caption = strip(b.caption); n++; }
      if (b.t === "imagerow" && Array.isArray(b.images)) for (const im of b.images) if (im.caption && LBL.test(im.caption)) { im.caption = strip(im.caption); n++; }
    }
    if (!n) console.warn("!  stripCaptionLabels matched nothing");
  }
  // replaceExact: [{ find, with }] — like replace, but the block's WHOLE trimmed text
  // must equal `find`. Use when the target text is a substring of another block that
  // must NOT change (e.g. a stray duplicate "able 2 below…" whose correct twin reads
  // "Table 2 below…", which contains the typo text and would be matched by `replace`).
  for (const r of ov.replaceExact || []) {
    // `all: true` rewrites EVERY block whose whole trimmed text equals `find` — used to
    // clear a redundant line the manuscript repeated on several pages (e.g. a stray
    // duplicate "READING AND WRITING." under the real lesson heading).
    const matches = flat.filter((x) => blockPlain(x).trim() === r.find);
    if (!matches.length) { console.warn("!  replaceExact not matched:", r.find); continue; }
    for (const b of (r.all ? matches : matches.slice(0, 1))) setBlockText(b, r.with);
  }
  // mdReplaceExact: [{ find, with }] — like replaceExact, but `with` is parsed as
  // lightweight markup (**bold**, *italic*, $math$) so the replacement keeps its
  // formatting. Use for a whole-block rewrite that must retain a bold label (e.g.
  // the author's "put a colon" on a bold weather-type heading -> "**Rain:** Rain
  // is water…"). Plain replaceExact flattens; this one does not.
  for (const r of ov.mdReplaceExact || []) {
    const matches = flat.filter((x) => blockPlain(x).trim() === r.find);
    if (!matches.length) { console.warn("!  mdReplaceExact not matched:", r.find); continue; }
    for (const b of (r.all ? matches : matches.slice(0, 1))) setBlockSegs(b, mkSegs(r.with));
  }
  // replaceBlocks: [{ find, with: [ blockspec, … ] }] — replace the FIRST block (at any
  // depth) whose whole trimmed text === `find` with one or MORE freshly-built blocks.
  // Each blockspec names a block type and its content:
  //   { para: "text" }                   -> paragraph (md-parsed: **bold** *italic* $math$)
  //   { head: "text", col: "8A5A2B" }    -> lesson heading (optional colour)
  //   { listitem: "text", marker: "1." } -> numbered/bulleted item (md-parsed)
  //   { label: "text", col: "…" }        -> coloured label
  // Use when a reviewer wants ONE run-on manuscript block SPLIT into several — e.g.
  // "Solutions: 6 + 4 = ___" separated into a "Solutions:" heading followed by a
  // numbered "6 + 4 = ___" item — or a single block retyped/renumbered (give one
  // blockspec with the new marker). Operates on the block tree so it can splice in place.
  const mkBlock = (spec) => {
    if (!spec || typeof spec !== "object") return null;
    // optional alignment for a rebuilt paragraph — `center: true` (or align: "center"/
    // "right") keeps a fresh imprint/front-matter line centred like its neighbours (the
    // imprint region auto-centres only at import, so post-import blocks need it set).
    const al = spec.center ? "center" : spec.align || null;
    if (spec.para != null) return { t: "para", segs: mkSegs(spec.para), ...(al ? { align: al } : {}) };
    if (spec.head != null) return { t: "head", text: spec.head, ...(spec.col ? { headColor: spec.col } : {}) };
    // { h1: "text" } — a top-level section/unit banner: its own page, styled title, and a
    // table-of-contents entry. Use to graft a whole section (e.g. one borrowed verbatim
    // from a sibling book via a `raw` table/paragraph list) into a book that lacks it.
    if (spec.h1 != null) return { t: "h1", text: spec.h1 };
    if (spec.listitem != null) return { t: "listitem", segs: mkSegs(spec.listitem), marker: spec.marker || "•" };
    if (spec.label != null) return { t: "label", text: spec.label, ...(spec.col ? { labelColor: spec.col } : {}) };
    // { vspace: "6mm" } (or `vspace: true` for the default gap) — a blank vertical gap,
    // for rebuilding an imprint/front-matter run whose airy spacing came from the
    // manuscript's own blank-paragraph rhythm rather than anything replaceBlocks touches.
    if (spec.vspace != null) return { t: "vspace", ...(typeof spec.vspace === "string" ? { h: spec.vspace } : {}) };
    // { raw: {...} } — a fully-formed block object, inserted verbatim (no interpretation).
    // Escape hatch for content no other blockspec covers — e.g. a table extracted from a
    // sibling book's manuscript (a Teacher's Guide borrowing its Learner's Book's "Key
    // Competences" table or Glossary entries) — so it can be pasted in exactly as
    // `importDocx` would have produced it, instead of being retyped as markup and risking
    // a transcription slip.
    if (spec.raw != null && typeof spec.raw === "object") return spec.raw;
    // { exercise: "EXERCISE 8", italic: true, parts: [ part, … ] } -> a boxed exercise built
    // from compact parts, for an exercise an author or CDC sends as a separate document
    // (a combined "EXERCISES 8 & 9" split into two, each placed after its own activity).
    // A part is { q, marker, depth } (a question; depth 1 for a lettered sub-part),
    // { lead } (an indented passage such as a scenario) or { table: [[cell, …], …] }
    // (row 0 is the header band unless `header: false`; "" leaves an answer cell blank;
    // **bold** works in a cell). Text is md-parsed;
    // `italic` sets the questions in italic, matching a book whose exercises are italic.
    if (spec.exercise != null) {
      const seg = (tx) => mkSegs(String(tx)).map((s) => (spec.italic ? { ...s, it: true } : s));
      const parts = (spec.parts || []).map((p) => {
        if (Array.isArray(p.table)) return { kind: "table", header: p.header !== false, rows: p.table.map((r) => r.map((c) => {
          const s = String(c);
          return /\*/.test(s) ? { text: s.replace(/\*/g, ""), imgs: [], segs: mkSegs(s) } : { text: s, imgs: [] };
        })) };
        if (p.lead != null) return { kind: "lead", q: String(p.lead).replace(/\*\*/g, ""), qseg: seg(p.lead), indent: p.indent !== false, whole: true };
        return { kind: "q", q: String(p.q).replace(/\*\*/g, ""), qseg: seg(p.q), a: "", aseg: [], marker: p.marker || "", depth: p.depth || 0 };
      });
      // a question that introduces a table ("Match each … Column A …", "Copy and complete
      // the table below.") must not end a page without it
      // — nor end one without the scenario passage it introduces ("Read the situation below …")
      parts.forEach((p, i) => { if (p.kind === "q" && parts[i + 1] && (parts[i + 1].kind === "table" || parts[i + 1].kind === "lead")) p.keepNext = true; });
      // — and the last question does not cross a page on its own: the part before it holds on
      const lastTop = parts.map((p) => p.kind === "q" && !p.depth).lastIndexOf(true);
      if (lastTop > 0 && parts[lastTop - 1].kind === "q") parts[lastTop - 1].keepNext = true;
      return { t: "exercise", heading: spec.exercise, parts };
    }
    // { numbond: ["15","8","7"] } -> a number-bond diagram (whole 15, parts 8 and 7).
    // Primary-maths books draw these with spaces in Word, which collapse when typeset;
    // this renders a proper centred whole-over-two-parts bond with connecting strokes.
    if (Array.isArray(spec.numbond) && spec.numbond.length >= 3) {
      const [whole, a, b] = spec.numbond;
      return { t: "numbond", whole: String(whole), a: String(a), b: String(b) };
    }
    return null;
  };
  const wsNorm = (s) => s.replace(/\s+/g, " ").trim();
  for (const rb of ov.replaceBlocks || []) {
    const news = (rb.with || []).map(mkBlock).filter(Boolean);
    // `with: []` deletes the matched block — the one way to strike a line whose words
    // recur elsewhere ("and" between two formulas), which `remove`/`deleteExact` would
    // take out everywhere.
    const del = Array.isArray(rb.with) && rb.with.length === 0;
    if (!news.length && !del) { console.warn("!  replaceBlocks empty/unknown spec:", rb.find); continue; }
    const want = wsNorm(rb.find);
    // `next`: only the copy whose following sibling contains this text — for a line that
    // recurs word for word ("Example", "Solution", "[2]") where only one is meant.
    const nextOk = (arr, i) => rb.next == null || (arr[i + 1] && wsNorm(blockPlain(arr[i + 1])).includes(wsNorm(rb.next)));
    let done = false;
    const walk = (arr) => {
      for (let i = 0; i < arr.length && !done; i++) {
        const b = arr[i];
        if (!b || typeof b !== "object") continue;
        if (wsNorm(blockPlain(b)) === want && nextOk(arr, i)) { arr.splice(i, 1, ...news); done = true; return; }
        for (const key of Object.keys(b)) if (Array.isArray(b[key]) && !done) walk(b[key]);
      }
    };
    walk(blocks);
    if (!done) console.warn("!  replaceBlocks not matched:", rb.find);
  }
  // `flat` was taken before the blocks above were swapped, so every later `edit`/`editAll`/
  // `unbold`… on a replaced block edited the discarded original and still reported a match
  // (Physics Form 2 LB: Exercise 3's "The School uses…" survived an editAll). Re-take it.
  if ((ov.replaceBlocks || []).length) { flat.length = 0; flat.push(...allTextBlocks(blocks)); }
  // deleteRun: [{ from, to }] — delete a CONTIGUOUS run of sibling blocks, from the
  // first block whose trimmed text === `from` through the first block at/after it whose
  // trimmed text === `to` (inclusive). Use to remove a multi-paragraph teaching block a
  // reviewer struck out as one unit (e.g. a whole "STEPS:" method — the label plus its
  // three step paragraphs), where the label text repeats elsewhere so `deleteExact`
  // can't single it out. Whitespace-tolerant; operates on the block tree; first run only.
  for (const dr of ov.deleteRun || []) {
    const from = wsNorm(dr.from), to = wsNorm(dr.to), maxSpan = dr.maxSpan || 12;
    let done = false;
    const walk = (arr) => {
      for (let i = 0; i < arr.length && !done; i++) {
        const b = arr[i];
        if (!b || typeof b !== "object") continue;
        // `from` may repeat (e.g. a "Steps:" label used by several methods); accept a run
        // only when the matching `to` sits within maxSpan blocks — otherwise keep looking.
        if (wsNorm(blockPlain(b)) === from) {
          let j = i;
          while (j < arr.length && j - i <= maxSpan && wsNorm(blockPlain(arr[j])) !== to) j++;
          if (j < arr.length && j - i <= maxSpan) { arr.splice(i, j - i + 1); done = true; return; }
        }
        for (const key of Object.keys(b)) if (Array.isArray(b[key]) && !done) walk(b[key]);
      }
    };
    walk(blocks);
    if (!done) console.warn("!  deleteRun not matched:", dr.from, "..", dr.to);
  }
  // editCell: [{ find, with }] — rewrite TABLE CELLS whose whole trimmed text === find,
  // or (falling back) a substring found inside a cell's text. Table cells live in a
  // block's `rows` (array of rows, each an array of {text,imgs[,segs]}) and are NOT
  // reached by the paragraph/heading overrides (allTextBlocks skips them), so a header
  // typo inside a table — e.g. a stray capital in a fill-in header ("O"->"o", "Oe"->"oe")
  // — needs this. Rewrites every matching cell at any depth. Preserves imgs.
  // A cell with mixed formatting (e.g. a bold title over italic answer lines, all in one
  // cell — some manuscripts wrap a whole callout box in a 1-cell table) carries that
  // styling in `cell.segs`, which rendering prefers over the plain `cell.text`; a `find`
  // that isn't the cell's WHOLE text also gets rewritten there, run-by-run, so the fix
  // actually shows up in the PDF instead of silently no-op'ing on the still-styled cell.
  // tableWidths: [{ match, widths: [2, 5, 4] }] — set the relative column widths of the
  // table holding a cell that contains `match`, where the content-proportional widths get
  // one table wrong: a header word wider than its column ("ComprehensionExplains"), two
  // headers run together ("Cod-ing needed?Tem-plates"), a phone number broken over two
  // lines (ICT Form 3 TG, proofreading round 1). Reaches tables in boxes, box rows
  // (`subs`) and exercise parts.
  for (const tw of ov.tableWidths || []) {
    let n = 0;
    const seen = new Set();
    const visit = (o) => {
      if (!o || typeof o !== "object" || seen.has(o)) return;
      seen.add(o);
      if (Array.isArray(o)) { o.forEach(visit); return; }
      const rows = o.rows || o.r;
      if (Array.isArray(rows) && Array.isArray(rows[0]) && rows[0][0] && typeof rows[0][0] === "object"
          && rows.some((r) => Array.isArray(r) && r.some((c) => c && typeof c.text === "string" && c.text.includes(tw.match)))) {
        rows[0][0].colw = tw.widths;
        n++;
      }
      for (const k of Object.keys(o)) if (o[k] && typeof o[k] === "object") visit(o[k]);
    };
    visit(blocks);
    if (!n) console.warn("!  tableWidths not matched:", tw.match);
  }
  for (const ec of ov.editCell || []) {
    let n = 0;
    const walkT = (arr) => {
      for (const b of arr) {
        if (!b || typeof b !== "object") continue;
        if (Array.isArray(b.rows) && (b.t === "table" || b.kind === "table")) {
          for (const row of b.rows) if (Array.isArray(row)) for (const cell of row) {
            if (!cell || typeof cell.text !== "string") continue;
            // A cell whose runs are kept (bold header, a run with math) prints from `segs`,
            // so a whole-cell match must rewrite them too, or the PDF keeps the old text
            // while the override counts as applied (Physics Form 2 LB: "Ideal Gas Equation").
            if (cell.text.trim() === ec.find) {
              cell.text = ec.with;
              if (Array.isArray(cell.segs) && cell.segs.length) cell.segs = [{ ...cell.segs.find((s) => !s.m) || cell.segs[0], t: ec.with, m: false }];
              n++; continue;
            }
            if (cell.text.includes(ec.find)) {
              cell.text = cell.text.split(ec.find).join(ec.with);
              // The cell's RUNS are what gets drawn, and an edit rarely sits inside one
              // of them: a cell holds a run per styling change and another per line
              // break, so anything spanning a line ("…patterns and" + newline + "• " +
              // "make connections.") crossed three. Matching run by run left `text`
              // corrected and the runs untouched, and the page came back unchanged
              // while the build log said the override had applied.
              if (Array.isArray(cell.segs)) {
                let at = 0, r;
                while ((r = replaceSegSpan(cell.segs, ec.find, ec.with, at))) { cell.segs = r.segs; at = r.next; }
              }
              n++;
            }
          }
        }
        for (const k of Object.keys(b)) if (Array.isArray(b[k]) && k !== "rows") walkT(b[k]);
      }
    };
    walkT(blocks);
    if (!n) console.warn("!  editCell not matched:", ec.find);
  }
  // tableNoHeader: ["cell text", …] — tell the renderer that the table holding this
  // cell has NO header row, so its first row is drawn as ordinary data instead of the
  // black header band.
  //
  // `dtable` promotes row 0 whenever every cell in it is short, single-line and
  // non-empty, which is the right guess for the great majority of tables and must
  // stay. It is wrong for a table that is a pure two-column LIST, where row 0 is the
  // first entry and nothing more: the Accounting Form 2 Teacher's Guide's ACRONYMS
  // table opens "CN | Credit Note", and that entry was painted as the column heading
  // of the list it belongs to — so the printed book's acronym list silently lost its
  // first acronym. Word knows the difference and the manuscript records it: the
  // KEY COMPETENCES table three pages earlier bolds its header row, while every row
  // of the ACRONYMS table is plain, unshaded and carries no `tblHeader`. That signal
  // is not read automatically here on purpose — re-deciding the header of every table
  // in every book is not something to change underneath books already proofread — so
  // the manuscript's own answer is applied per table, by naming a cell in it.
  //
  // `noHeader` already exists on table blocks (`toTable`/`imageToTable` set it); this
  // only lets an override reach a table the manuscript itself supplied.
  for (const needle of ov.tableNoHeader || []) {
    let n = 0;
    (function walkNH(arr) {
      for (const b of arr) {
        if (!b || typeof b !== "object") continue;
        if (Array.isArray(b.rows) && (b.t === "table" || b.kind === "table")
            && b.rows.some((r) => Array.isArray(r) && r.some((c) => c && typeof c.text === "string" && c.text.trim() === needle))) {
          b.noHeader = true; n++;
        }
        for (const k of Object.keys(b)) if (Array.isArray(b[k]) && k !== "rows") walkNH(b[k]);
      }
    })(blocks);
    if (!n) console.warn("!  tableNoHeader not matched:", needle);
  }
  // deleteExact: ["exact trimmed text", …] — remove EVERY block (at any depth) whose
  // whole trimmed plain text equals the string, splicing it out of the tree entirely
  // (no empty paragraph left behind). Use for a redundant line the manuscript repeated
  // — e.g. a stray duplicate "READING AND WRITING." under the real lesson heading —
  // where blanking it would leave an unwanted vertical gap.
  // Compare with internal whitespace collapsed: the manuscript often aligns a line by
  // hand with runs of spaces/tabs ("4     +   3   =   7"), which `normaliseSpacing`
  // squeezes to single spaces only AFTER overrides run — so a plain-equality delete of
  // "4 + 3 = 7" would miss the still-spaced block. Whole-block equality is preserved.
  const wsEq = (a, b) => a.replace(/\s+/g, " ").trim() === b.replace(/\s+/g, " ").trim();
  for (const del of ov.deleteExact || []) {
    let n = 0;
    const prune = (arr) => {
      for (let i = arr.length - 1; i >= 0; i--) {
        const b = arr[i];
        if (!b || typeof b !== "object") continue;
        for (const key of Object.keys(b)) if (Array.isArray(b[key])) prune(b[key]);
        if (wsEq(blockPlain(b), del)) { arr.splice(i, 1); n++; }
      }
    };
    prune(blocks);
    if (!n) console.warn("!  deleteExact not matched:", del);
  }
  // setHeading: [{ find, text, as?, mergeNext?, all? }] — repair a mangled unit/topic
  // heading. Find top-level block(s) whose trimmed text === `find`; set the block's
  // text to `text` and (if `as`) its type — "h1" renders a unit/topic banner (e.g. a
  // "CHIBALU N: Title" chapter), "head" a plain lesson heading. With `mergeNext`, also
  // drop the immediately following heading block (a title line the manuscript split off
  // from the number). `all` applies to every match (default: first only). Runs on
  // top-level `blocks` so it can splice out the merged title.
  const HEADISH = (b) => b && (b.t === "head" || b.t === "label" || /^h[123]$/.test(b.t));
  // headingLevels: { h1: "regex", h2: "regex", rest?: "h3" } — re-level a manuscript
  // that used Word's Heading 1/2 for everything (lesson titles, PART I/II labels,
  // competence lists) so the contents page carries only the real structure: a heading
  // whose text matches `h1` becomes a unit title, one matching `h2` a sub-topic, and
  // any other h1/h2 drops to `rest` (default h3); a Heading 3 is left alone. Runs
  // before setHeading, which can still fix a single heading afterwards. (Literature in
  // English Form 5 TG: 104 Heading 1 and 463 Heading 2 for about 30 units/sub-topics.)
  if (ov.headingLevels) {
    const hl = ov.headingLevels;
    const r1 = hl.h1 ? new RegExp(hl.h1) : null, r2 = hl.h2 ? new RegExp(hl.h2) : null;
    for (const b of blocks) {
      if (b.t !== "h1" && b.t !== "h2") continue;
      const t = blockPlain(b).trim();
      b.t = r1 && r1.test(t) ? "h1" : r2 && r2.test(t) ? "h2" : (hl.rest || "h3");
    }
  }
  for (const sh of ov.setHeading || []) {
    let n = 0;
    // `near` disambiguates a common short heading (e.g. "Health") that also occurs
    // as ordinary body/list text elsewhere in the book — only match within a small
    // window around the block containing `near` (mirrors renameNear's scoping).
    let lo = 0, hi = blocks.length;
    if (sh.near) {
      const na = blocks.findIndex((b) => blockPlain(b).includes(sh.near));
      if (na < 0) { console.warn("!  setHeading `near` not matched:", sh.near); continue; }
      lo = Math.max(0, na - 15); hi = Math.min(blocks.length, na + 15);
    }
    for (let i = lo; i < hi; i++) {
      if (blockPlain(blocks[i]).trim() !== sh.find) continue;
      if (sh.mergeNext && HEADISH(blocks[i + 1])) blocks.splice(i + 1, 1);
      // mutate in place (keep the object identity) so a later primitive scanning the
      // pre-built `flat` list — e.g. recolorHead — still sees this now-heading block.
      const blk = blocks[i];
      blk.text = sh.text != null ? sh.text : blockPlain(blk).trim();
      blk.t = sh.as || blk.t;
      delete blk.segs; delete blk.marker; delete blk.isList; delete blk.numId; delete blk.lvl;
      n++;
      if (!sh.all) break;
    }
    if (!n) console.warn("!  setHeading not matched:", sh.find);
  }
  // renumberLessons: true — repair scrambled lesson numbering. Grade-2 units repeat the
  // same strand headings ("LISTENING AND SPEAKING: LESSON N", "READING AND WRITING:
  // LESSON N"); some manuscripts mis-number them (a strand restarting at 2, or two
  // "LESSON 1"s in a row). Walk top-level blocks in document order: reset counters at
  // every "UNIT N …" banner, then for each "<strand>: LESSON <n>" heading bump a
  // per-strand counter and rewrite just the number (editBlockText preserves the run's
  // bold/colour and normalises stray double spaces). So each strand numbers 1,2,3,… from
  // the top of its unit. Idempotent — units already sequential are left unchanged.
  if (ov.renumberLessons) {
    const LESSON = /^(.+?):\s*LESSON\s+\d+\s*$/i;
    let counters = {};
    for (const b of blocks) {
      const t = blockPlain(b).trim();
      if (/^UNIT\s+\d+\b/i.test(t)) { counters = {}; continue; }
      const m = t.match(LESSON);
      if (!m) continue;
      // Key the strand on its name with the word "AND" removed, so a manuscript that
      // drops it ("READING WRITING" for "READING AND WRITING") still counts as the same
      // strand and its lessons stay in one sequence rather than restarting at 1. (A later
      // editAll restores the visible "AND"; this only affects the counter key.)
      const key = m[1].replace(/\bAND\b/gi, " ").replace(/\s+/g, " ").trim().toUpperCase();
      const n = (counters[key] = (counters[key] || 0) + 1);
      const cur = t.match(/LESSON\s+\d+/i)[0];
      if (cur !== `LESSON ${n}`) editBlockText(b, cur, `LESSON ${n}`);
    }
  }
  // renumberActivities: true — repair scrambled ACTIVITY numbering the same way. Many
  // manuscripts label every activity in a lesson "ACTIVITY 1" (or "Activity 1"). Walk
  // top-level blocks; reset the counter at each "UNIT N …" banner and at every
  // "… LESSON N" heading (each lesson is a fresh 1,2,3,… activity sequence), then for any
  // heading that STARTS with an activity label bump the counter and rewrite just the
  // number — the trailing ": title" (if any) and the run's bold/colour are preserved.
  // Runs before boxifyActivities, so the boxes pick up the corrected numbers. Idempotent.
  if (ov.renumberActivities) {
    // Renumber ACTIVITY headings 1..N per unit+lesson AND normalise their
    // punctuation: the manuscript is inconsistent — "ACTIVITY 1 Tell me a story"
    // (no colon), "Activity1: …" (no space), "ACTIVITY 1: …" (correct). House
    // style is "ACTIVITY N: Title", so whenever a title follows the number we
    // force a single ": " separator (and a single space after the word).
    // Capture and DISCARD an optional lowercase letter suffix on the number
    // ("Activity 1a"): the manuscript occasionally typos a stray letter after the
    // digit. Absorbing it here both prevents the letter being mistaken for the title
    // (which produced the malformed "Activity 1: a: …") and drops it, so the heading
    // renumbers cleanly as a normal sequential activity.
    const ACTNUM = /^(LEARNING\s+ACTIVITY|LEARNER\s+ACTIVITY|Learner\s+Activity|ACTIVITY|Activity)\s*(\d+)[a-z]?\s*:?\s*(.*)$/;
    // A bare, unnumbered "ACTIVITY" (no digit) — the manuscript occasionally drops
    // the number entirely (e.g. Grade 2 p32). Treat the whole line being just the
    // word (plus an optional colon) as an activity heading and assign it the next n.
    // "LEARNER ACTIVITY" / "Learner Activity" too (Literature in English Form 5 LB).
    const ACTBARE = /^(LEARNING\s+ACTIVITY|LEARNER\s+ACTIVITY|Learner\s+Activity|ACTIVITY|Activity)\s*:?\s*$/;
    // `activityLabel` (per book): one label for every activity, whichever the manuscript
    // typed — the Literature in English Form 5 LB heads them "Learner Activity",
    // "LEARNER ACTIVITY" and plain "Activity" in different units.
    const LABEL = typeof ov.activityLabel === "string" ? ov.activityLabel : null;
    let n = 0;
    for (const b of blocks) {
      const t = blockPlain(b).trim();
      if (/^UNIT\s+\d+\b/i.test(t)) { n = 0; continue; }
      if (/\bLESSON\s+\d+/i.test(t)) { n = 0; continue; }
      const bare = t.match(ACTBARE);
      if (bare) { n += 1; editBlockText(b, t, `${LABEL || bare[1]} ${n}`); continue; }
      const m = t.match(ACTNUM);
      if (!m) continue;
      n += 1;
      const title = m[3].trim();
      // everything from the start up to (not including) the title — i.e. the
      // "PREFIX <num>[letter] <sep>" run we will rewrite to the canonical form.
      const cur = title ? t.slice(0, t.length - title.length) : t;
      const next = `${LABEL || m[1]} ${n}${title ? ": " : ""}`;
      if (cur !== next) editBlockText(b, cur, next);
    }
  }
  // renumberTopics: true — force every "TOPIC N[.M]: Title" heading to a clean
  // sequential "TOPIC <major>.<n>" in document order. Some manuscripts number most
  // topics under a shared strand ("TOPIC 3.4", "TOPIC 3.5", …) but drop the strand
  // number on a few ("TOPIC 8", "TOPIC 15") — inconsistent and confusing in the
  // contents page. `topicPrefix` sets the major number explicitly; otherwise it is
  // taken from the first topic heading that already has a "major.minor" number.
  if (ov.renumberTopics) {
    let major = ov.topicPrefix != null ? String(ov.topicPrefix) : null;
    if (!major) {
      for (const b of blocks) {
        if (b.t !== "h1") continue;
        const m = (b.text || "").trim().match(/^TOPIC\s*:?\s*(\d+)\.\d+\b/i);
        if (m) { major = m[1]; break; }
      }
      major = major || "1";
    }
    let n = 0;
    for (const b of blocks) {
      if (b.t !== "h1") continue;
      const t = (b.text || "").trim();
      const m = t.match(/^TOPIC\s*:?\s*([\d.]+)\s*:?\s*(.*)$/i);
      if (!m) continue;
      n += 1;
      const title = m[2].trim();
      const cur = title ? t.slice(0, t.length - title.length) : t;
      const next = `TOPIC ${major}.${n}${title ? ": " : ""}`;
      if (cur !== next) editBlockText(b, cur, next);
    }
  }
  // dedupLessonSubheads: true — Word manuscripts often repeat the strand name as a
  // Title-Case line ("Reading and Writing") directly beneath the all-caps lesson
  // banner ("READING AND WRITING: LESSON 3") — pure duplication. Drop a block whose
  // whole text equals the strand of the IMMEDIATELY-PRECEDING "<STRAND>: LESSON N"
  // banner (blank blocks ignored). The banner guard is essential: the same
  // Title-Case sub-heading ("Reading and Writing" / "Listening and Speaking") is
  // used LEGITIMATELY inside an "End of Unit Assessment" (which is NOT preceded by a
  // LESSON banner), so those survive untouched.
  if (ov.dedupLessonSubheads) {
    const STRANDS = new Set(["reading and writing", "listening and speaking"]);
    let banner = null; // lowercased strand of the last "<STRAND>: LESSON N" seen
    const kept = [];
    for (const b of blocks) {
      const t = blockPlain(b).trim();
      if (!t) { kept.push(b); continue; }              // blank — stay in the window
      const bm = t.match(/^(.+?):\s*LESSON\s+\d+\s*$/i);
      if (bm) { banner = bm[1].replace(/\s+/g, " ").trim().toLowerCase(); kept.push(b); continue; }
      if (banner && STRANDS.has(t.toLowerCase()) && t.toLowerCase() === banner) { banner = null; continue; }
      banner = null;                                    // window closes at any other block
      kept.push(b);
    }
    blocks.length = 0; blocks.push(...kept);
  }
  // recase: [{ startsWith, to }] — for every heading (head/label/h1–h3) whose text
  // starts with `startsWith` (case-insensitive), recase the WHOLE text to Title Case
  // (`to: "title"`, default) or sentence case (`to: "sentence"`). For structural labels
  // the manuscript left inconsistently in ALL-CAPS (e.g. a Lunda "Specific Competences"
  // heading), matched by their fixed opening words so every trailing variant is caught.
  // Title case keeps the small words small unless they open the title or follow its
  // colon: "Learner Activity 10: Hamartia or Hubris?", not "Hamartia Or Hubris?"
  // (Literature in English Form 5 LB).
  const TITLE_SMALL = /^(a|an|and|as|at|but|by|for|in|nor|of|on|or|the|to|with)$/;
  const toTitle = (s) => s.toLowerCase().split(/(\s+)/).map((w, i, all) => {
    if (!w || /^\s+$/.test(w)) return w;
    const prev = all.slice(0, i).join("").trim();
    if (i > 0 && TITLE_SMALL.test(w) && !/:$/.test(prev)) return w;
    return w.charAt(0).toUpperCase() + w.slice(1);
  }).join("");
  const toSentence = (s) => { const t = s.toLowerCase(); return t.charAt(0).toUpperCase() + t.slice(1); };
  const recased = (s, to) => to === "sentence" ? toSentence(s) : to === "upper" ? s.toUpperCase() : toTitle(s);
  // House style capitalises the standing structural labels that open every sub-topic:
  // "General Competences", "Specific Competence", "Key Competences". Manuscripts type
  // them inconsistently ("General competences", "Specific competence") and a reviewer
  // then flags EVERY occurrence by hand — 26 of them in one Form 2 Teacher's Guide, one
  // per sub-topic. They are fixed series-wide labels, not this book's wording, so recase
  // them by default; a book that genuinely wants something else can still override via
  // `recase` below, which runs after this and wins.
  // Capitalise ONLY the word itself, and only on a heading that is not already
  // ALL-CAPS. Title-casing the whole heading was wrong twice over: it rewrote
  // "GENERAL COMPETENCES TO BE DEVELOPED" (a legitimate all-caps house heading, used
  // by the Form 4 Geography TG among others) into title case, which both changed a
  // heading nobody asked to change and broke that book's `pageBreakBefore` anchor,
  // since the override matches the heading text.
  const HOUSE_LABELS = /^(general|specific|key)\s+competences?\b/i;
  const isAllCaps = (s) => s === s.toUpperCase() && /[A-Z]/.test(s);
  for (const b of flat) {
    if (!(b.t === "head" || b.t === "label" || /^h[123]$/.test(b.t)) || typeof b.text !== "string") continue;
    const t = b.text.trim();
    if (!HOUSE_LABELS.test(t) || isAllCaps(t)) continue;
    b.text = t.replace(/\bcompetences?\b/gi, (w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase());
  }
  for (const rc of ov.recase || []) {
    let n = 0;
    for (const b of flat) {
      if (!(b.t === "head" || b.t === "label" || /^h[123]$/.test(b.t)) || typeof b.text !== "string") continue;
      if (!b.text.trim().toUpperCase().startsWith(rc.startsWith.toUpperCase())) continue;
      b.text = recased(b.text.trim(), rc.to);
      n++;
    }
    // Learning Activity / Exercise / Assessment BOX titles live on `.title`/`.heading`,
    // a field allTextBlocks() never surfaces into `flat` (see its own comment) — a
    // manuscript can leave some boxes ALL-CAPS and others in Title Case in the very
    // same book (e.g. "LEARNING ACTIVITY 1" next to "Learning Activity 2:"), so recase
    // needs to reach these too, not just plain headings.
    for (const b of blocks) {
      const key = b.t === "exercise" ? "heading" : (b.t === "activity" || b.t === "assessment") ? "title" : null;
      if (!key || typeof b[key] !== "string") continue;
      if (!b[key].trim().toUpperCase().startsWith(rc.startsWith.toUpperCase())) continue;
      b[key] = recased(b[key].trim(), rc.to);
      n++;
    }
    if (!n) console.warn("!  recase not matched:", rc.startsWith);
  }
  // asPara: ["exact trimmed text", …] — demote a head/label block to a plain paragraph,
  // keeping its (already-recased) text. Use for a manuscript line the importer classified
  // as a structural label (ALL-CAPS bold) that is really an instruction sentence — a
  // "label" is force-uppercased by the series theme's lbl(), so recasing it to sentence
  // case is not enough on its own; it must stop being a label. Runs after recase so it
  // carries the corrected casing. Matches on the current (post-recase) trimmed text.
  for (const ap of ov.asPara || []) {
    let n = 0;
    for (const b of flat) {
      if (!(b.t === "head" || b.t === "label" || /^h[123]$/.test(b.t)) || typeof b.text !== "string") continue;
      if (b.text.trim() !== ap) continue;
      const t = b.text.trim();
      b.t = "para"; delete b.text; delete b.marker;
      b.segs = [{ t, b: false, it: false, c: null }];
      n++;
    }
    if (!n) console.warn("!  asPara not matched:", ap);
  }
  // edit: [{ find, with }] — replace/delete a substring INSIDE a block while
  // keeping the formatting of the surrounding runs (e.g. trim one sentence from a
  // paragraph without flattening the bold names elsewhere in it).
  for (const e of ov.edit || []) {
    if (!e.find) { console.warn("!  edit with an empty find skipped"); continue; }
    // `after` as in `replace`: the first match after the block containing it
    const from = e.after ? flat.findIndex((x) => blockPlain(x).includes(e.after)) : -1;
    const b = e.after && from < 0 ? null : flat.find((x, i) => i > from && blockPlain(x).includes(e.find));
    if (b) editBlockText(b, e.find, e.with || "");
    else console.warn("!  edit not matched:", e.find);
  }
  // editAll: [{ find, with }] — like edit, but applied to EVERY block that contains the
  // substring (not just the first). For a recurring phrase the same across the whole
  // book, e.g. relabelling every "TIPS FOR THE TEACHER" -> "TIPS TO THE TEACHER".
  for (const e of ov.editAll || []) {
    let n = 0;
    for (const b of flat) if (blockPlain(b).includes(e.find)) { editBlockText(b, e.find, e.with || ""); n++; }
    if (!n) console.warn("!  editAll not matched:", e.find);
  }
  // editAnswer: [{ find, with }] — like editAll, but rewrites every qa part's ANSWER
  // text (`.a`/`.aseg`) rather than its question — see editBlockAnswerText().
  for (const e of ov.editAnswer || []) {
    let n = 0;
    for (const b of flat) if (editBlockAnswerText(b, e.find, e.with || "")) n++;
    if (!n) console.warn("!  editAnswer not matched:", e.find);
  }
  // unbold: ["exact run text", …] — drop bold from any run whose trimmed text equals the
  // entry (mirror of `unitalic`). Used where the author flagged "REMOVE BOLD" on a word/
  // phrase that should read in normal weight.
  for (const u of ov.unbold || []) {
    let n = 0;
    for (const b of flat) for (const s of b.segs || []) {
      if (s.b && (s.t || "").trim() === u) { s.b = false; n++; }
    }
    if (!n) console.warn("!  unbold not matched:", JSON.stringify(u).slice(0, 50));
  }
  // unboldBlock: ["substring", …] — drop bold from EVERY run of any block whose text
  // contains the substring, rather than from one run matched exactly. Where `unbold`
  // answers "this phrase should not be bold", this answers "this paragraph should carry
  // no bold at all", which is what a reviewer usually means. Manuscripts bold the
  // cross-cutting-issue sentence inside a teacher-facilitation paragraph ("Guide
  // learners to discuss how cultural music can promote good governance …"), and Word
  // splits that stretch of bold across several runs — a trailing comma or full stop of
  // its own, a stray letter where a spell-check edit landed — so listing runs by their
  // exact text leaves the punctuation between them still bold and needs an entry whose
  // text is "," or ".", which would match half the book. Naming the paragraph once
  // takes the whole stretch, fragments included.
  for (const u of ov.unboldBlock || []) {
    let n = 0;
    for (const b of flat) {
      const segs = b.segs || b.qseg || null;
      if (!segs || !segs.length) continue;
      if (!segs.map((s) => s.t || "").join("").includes(u)) continue;
      for (const s of segs) if (s.b) s.b = false;
      n++;
    }
    if (!n) console.warn("!  unboldBlock not matched:", JSON.stringify(u).slice(0, 60));
  }
  // unitalicBlock: ["substring", …] — the mirror of `unboldBlock` for italics. A manuscript
  // that sets one Teaching Step in italic among ten roman siblings prints the same element
  // two ways down one list, and the italic stretch is split across runs the same way a
  // bolded one is, so naming the paragraph takes all of it.
  for (const u of ov.unitalicBlock || []) {
    let n = 0;
    for (const b of flat) {
      const segs = b.segs || b.qseg || null;
      if (!segs || !segs.length) continue;
      if (!segs.map((s) => s.t || "").join("").includes(u)) continue;
      for (const s of segs) if (s.it) s.it = false;
      n++;
    }
    if (!n) console.warn("!  unitalicBlock not matched:", JSON.stringify(u).slice(0, 60));
  }
  // boldToItalic: ["exact run text", …] — drop bold AND set italic on a matching run
  // (the author's "REMOVE BOLD, THEN ITALICISE"). Trimmed-equality match like unbold.
  for (const u of ov.boldToItalic || []) {
    let n = 0;
    for (const b of flat) for (const s of b.segs || []) {
      if ((s.t || "").trim() === u) { s.b = false; s.it = true; n++; }
    }
    if (!n) console.warn("!  boldToItalic not matched:", JSON.stringify(u).slice(0, 50));
  }
  // unitalic: ["exact seg text", …] — drop italics from any run whose trimmed text
  // exactly equals the entry. Used when the author wants a word/phrase set roman
  // (e.g. a defined term the manuscript italicised) without touching its siblings.
  for (const u of ov.unitalic || []) {
    for (const b of flat) for (const s of b.segs || []) {
      if (s.it && (s.t || "").trim() === u) s.it = false;
    }
  }
  // asHead: ["exact heading text", …] — reclassify a coloured section heading (h1/h2)
  // to a plain bold-black `head`. Use when the author wants a specific heading in bold
  // black rather than the theme's accent colour (e.g. "INTRODUCTION" set to match the
  // adjacent "HOW TO USE THIS BOOK" black heading).
  // Also matches a plain PARAGRAPH the author mistyped where a bold sub-heading was
  // meant (a lone "Sounds" / "Conversations" line the manuscript left as body text,
  // inconsistent with its bold siblings elsewhere). Converts EVERY block whose whole
  // trimmed text equals the entry, so a heading that appears once as a real head and
  // once as a stray paragraph both end up as the same bold-black `head`.
  for (const h of ov.asHead || []) {
    let n = 0;
    for (const b of flat) {
      const isHeadType = b.t === "h1" || b.t === "h2" || b.t === "h3" || b.t === "head" || b.t === "label";
      const isTextBlock = b.t === "para" || b.t === "listitem";
      if (!isHeadType && !isTextBlock) continue;
      if (blockPlain(b).trim() !== h) continue;
      // set it to a plain bold-black `head` and flag it so the front-matter builder
      // (which would otherwise re-promote a front-matter section name like INTRODUCTION
      // back to a coloured sectionhead) leaves it alone.
      b.t = "head"; b.text = h; b.noPromote = true; delete b.segs; delete b.marker;
      n++;
    }
    if (!n) console.warn("!  asHead not matched:", h);
  }
  // asSection: ["exact heading text", …] — the inverse of `asHead`: promote a plain
  // inline heading (head/label/h2/h3) to a top-level section heading (h1) so it renders
  // as a styled section head — its own page, accent-coloured title and rule, like the
  // ACRONYMS front-matter sections — and is listed in the table of contents. Use for
  // back-matter sections (GLOSSARY OF TERMS, REFERENCES) the manuscript left as small
  // bold inline headings.
  for (const h of ov.asSection || []) {
    const b = flat.find((x) => (x.t === "head" || x.t === "label" || x.t === "h2" || x.t === "h3") && (x.text || "").trim() === h);
    if (b) b.t = "h1"; else console.warn("!  asSection not matched:", h);
  }
  // styleSection: [{ find, rename? } | "text", …] — give a plain inline heading the styled
  // SECTION-heading look (accent title + rule) WITHOUT a page break and WITHOUT a contents
  // entry, so it can share a page with what precedes it (e.g. an ACRONYMS list sitting
  // directly below the Competences table). `rename` also updates the heading text. Kept a
  // `head` and marked noPromote so applySeriesFront never lifts it to its own page.
  for (const s of ov.styleSection || []) {
    const find = typeof s === "string" ? s : s.find;
    const b = flat.find((x) => (x.t === "head" || x.t === "label" || x.t === "h2" || x.t === "h3") && (x.text || "").includes(find));
    if (!b) { console.warn("!  styleSection not matched:", find); continue; }
    if (s.rename) b.text = s.rename;
    b.t = "head"; b.styleSection = true; b.noPromote = true;
    delete b.segs; delete b.marker;
  }
  // numberedTopics: true — for a manuscript that opens its topics with a BARE number
  // ("2.1. SAFETY") instead of the house form ("TOPIC 2.1: SAFETY"), as the Grade 2 CTS
  // book does while its Grade 3 sibling uses TOPIC. Rewrite those headings into the house
  // form and make them h1. Everything downstream then keys off the normal TOPIC shape:
  // the topic banner, the front-matter/body split (roman → arabic numbering), the table
  // of contents, and the scaffold-strip boundary — with no special-casing anywhere else.
  // Opt-in per book, never automatic: some manuscripts (e.g. the Luvale Form 1 LB) number
  // dozens of ordinary sub-headings this way and must NOT become topics.
  if (ov.numberedTopics) {
    const NUM = /^(\d+\.\d+)\.?\s+(\S.*)$/;
    let n = 0;
    for (const b of flat) {
      const isHeadish = b.t === "head" || b.t === "h1" || b.t === "h2" || b.t === "h3";
      // Accept a bare `para` too: an author who hand-formats topic openers often leaves
      // one un-styled (the Grade 2 CTS "2.5. PATTERNS " is only colour-marked). Guard it
      // hard — short, and the WHOLE line must be the numbered title — so an ordinary
      // sentence that happens to start "2.5. " can never be promoted.
      const isBarePara = b.t === "para" && blockPlain(b).trim().length <= 60;
      if (!isHeadish && !isBarePara) continue;
      const m = (isHeadish ? b.text || "" : blockPlain(b)).trim().match(NUM);
      if (!m) continue;
      b.t = "h1";
      b.text = `TOPIC ${m[1]}: ${m[2].trim()}`;
      delete b.segs; delete b.marker; delete b.isList; delete b.numId; delete b.lvl;
      n++;
    }
    if (!n) console.warn("!  numberedTopics matched nothing");
    // Inside a topic, the opener is "Introduction" + an objective sentence ("You will learn
    // about …"). Some units mis-style the objective, or "Introduction" itself, as a Heading —
    // which then pollutes the units-only contents page. So, ONCE past the first TOPIC banner
    // (leaving the book's own front-matter INTRODUCTION section untouched): demote an objective
    // heading to a plain paragraph, and normalise a topic's "Introduction" heading to a plain
    // sub-head (never a TOC-listed h1/h2).
    const OBJ = /\byou will learn\b/i;
    let pastTopic = false;
    for (const b of flat) {
      const ht = (b.t === "h1" || b.t === "h2" || b.t === "h3" || b.t === "head") ? (b.text || "").trim() : "";
      if (b.t === "h1" && /^TOPIC\s+\d/i.test(ht)) { pastTopic = true; continue; }
      if (!pastTopic) continue;
      // A real Grade-2 sub-heading is short ("MAKING ITEMS", "2.4.1: FIRST AID"); an objective
      // or an instruction sentence mis-styled as a heading is long (or an explicit "You will
      // learn …"). Demote either to body text so it never enters the contents.
      if ((b.t === "head" || b.t === "h2" || b.t === "h3") && typeof b.text === "string" && (OBJ.test(b.text) || b.text.trim().length > 55)) {
        b.segs = [{ t: b.text, b: false, it: false, c: null }]; b.t = "para"; delete b.text; delete b.marker;
      } else if ((b.t === "h1" || b.t === "h2" || b.t === "h3") && /^introduction$/i.test(ht)) {
        b.t = "head"; b.text = "Introduction"; delete b.segs; delete b.marker;
      }
    }
  }
  // topicNumFirst: true — the author writes the lesson-header CODE before the label, either
  // dash-joined ("2.1 - Topic: Conversations", "2.1.1- Sub-Topic: Family") or space-separated
  // in caps ("2.2 TOPIC: Stories", "2.2.1 SUBTOPIC: Simple Stories", "2.2.1.1 SPECIFIC
  // COMPETENCE: Analyse simple stories"), instead of the house form ("Topic 2.1: …"). A
  // number-first line often imports as a bold HEADING, so it also renders oversized (16pt)
  // next to its sibling fields. Reorder each into the intermediate "Label: N value" form as a
  // plain PARAGRAPH; the Teacher's-Guide lesson-meta polish (proofPolish 1c/1d/1e/3) then moves
  // the number inside the label, bolds it, italicises a competence value, and groups it — so it
  // reads exactly like every properly-formatted lesson. Opt-in per book.
  if (ov.topicNumFirst) {
    // Allow a trailing dot after the code ("2.17. TOPIC:") and any of the number-first forms.
    const RE = /^\s*(\d+(?:\.\d+)*)\.?\s*[-–—]?\s*(sub-?topic|topic|specific\s+competences?)\s*:\s*([\s\S]*)$/i;
    let n = 0;
    for (const b of flat) {
      const isHeadish = b.t === "head" || b.t === "h1" || b.t === "h2" || b.t === "h3" || b.t === "label";
      const isPara = b.t === "para" || b.t === "listitem";
      if (!isHeadish && !isPara) continue;
      const src = (isHeadish && b.text != null ? b.text : blockPlain(b)).trim();
      const m = src.match(RE);
      if (!m) continue;
      const raw = m[2].toLowerCase();
      // Trust the CODE DEPTH, not the manuscript's (sometimes wrong) word: a 2-part code
      // (2.17) is a TOPIC, a 3-part code (2.17.5) is a SUB-TOPIC — so a "TOPIC" line whose
      // number is really a sub-topic code, or vice versa, is arranged correctly. Specific
      // competences keep their label (their code is 4-part, e.g. 2.17.5.1).
      const label = /specific/.test(raw)
        ? "Specific competence"
        : (m[1].split(".").length >= 3 ? "Sub-Topic" : "Topic");
      const rest = m[3].trim();
      b.t = "para";
      b.segs = [{ t: `${label}: ${m[1]}${rest ? " " + rest : ""}`, b: false, it: false, c: null }];
      delete b.text; delete b.marker; delete b.isList; delete b.numId; delete b.lvl; delete b.labelColor;
      n++;
    }
    if (!n) console.warn("!  topicNumFirst matched nothing");
  }
  // insertText: [{ after|before, text, as? }] — insert a new block (default a paragraph; `as`
  // may be "head" for a plain bold sub-heading, or "section" for the styled front-matter
  // section look — accent title + rule, no page break, not in the contents — matching
  // styleSection's output) immediately AFTER the first top-level block containing `after`,
  // or BEFORE the first block containing `before`. Used to add author-requested lines (e.g.
  // extra acronym rows, or a heading the manuscript never supplied, like a missing "LIST OF
  // TABLES" separating a Figures list from a headerless run of table captions).
  for (const it of ov.insertText || []) {
    const needle = it.after != null ? it.after : it.before;
    const hay = (b) => `${blockPlain(b)} ${b.heading || ""} ${b.title || ""}`;
    const texts = Array.isArray(it.text) ? it.text : [it.text];
    // list/para runs go through mkSegs so **bold**/*italic*/$math$ markdown works inside
    // an inserted block the same way it already does for replaceBlocks's para/listitem —
    // `it.bold`/`it.italic` (the whole-block flags this took before markdown support was
    // added) still force every seg, so existing plain-string callers render unchanged.
    const segsFor = (tx) => mkSegs(tx).map((s) => ({ ...s, ...(it.bold ? { b: true } : {}), ...(it.italic ? { it: true } : {}) }));
    // `blocks: [blockspec, …]` inserts replaceBlocks-style blocks (an exercise, say) instead of text.
    const mkBlks = () => Array.isArray(it.blocks) ? it.blocks.map(mkBlock).filter(Boolean) : texts.map((tx, idx) => it.as === "section"
      ? { t: "head", text: tx, styleSection: true, noPromote: true }
      : it.as === "head"
      ? { t: "head", text: tx, black: true, noPromote: true }
      : it.as === "list"
      ? { t: "listitem", isList: true, marker: it.startNum != null ? `${it.startNum + idx}.` : "•", segs: segsFor(tx) }
      : { t: "para", segs: segsFor(tx), ...(it.align ? { align: it.align } : {}) });
    if (it.all) {
      let n = 0;
      for (let i = 0; i < blocks.length; i++) {
        if (hay(blocks[i]).includes(needle)) {
          const blks = mkBlks();
          blocks.splice(it.after != null ? i + 1 : i, 0, ...blks);
          i += blks.length; n++;
        }
      }
      if (!n) console.warn("!  insertText not matched:", needle);
    } else {
      // `near`: disambiguate a needle that recurs (e.g. a sentence repeated verbatim
      // earlier in the same lesson as a "jumbled lines" prompt before its own answer
      // key restates it) — locate the UNIQUE `near` text first, then scan backward (up
      // to 10 blocks) for the nearest needle match.
      let at;
      if (it.near) {
        const na = blocks.findIndex((b) => hay(b).includes(it.near));
        at = -1;
        if (na >= 0) for (let k = na; k >= 0 && k >= na - 30; k--) if (hay(blocks[k]).includes(needle)) { at = k; break; }
      } else {
        at = blocks.findIndex((b) => hay(b).includes(needle));
      }
      if (at < 0) { console.warn("!  insertText not matched:", it.near ? `${needle} near ${it.near}` : needle); continue; }
      blocks.splice(it.after != null ? at + 1 : at, 0, ...mkBlks());
    }
  }
  // toTable: [{ find, cols }] — convert a paragraph whose text matches `find` into a 1×N
  // word-bank table (splitting the text on whitespace). Used when the author writes a
  // "choose from these words" list as a plain sentence and wants it shown as a table row.
  for (const tt of ov.toTable || []) {
    const norm = (s) => s.replace(/\s+/g, " ").trim();
    let i;
    if (Array.isArray(tt.find)) {
      const needles = tt.find.map(norm);
      i = -1;
      for (let k = 0; k <= blocks.length - needles.length; k++) {
        if (needles.every((n, o) => norm(blockPlain(blocks[k + o])) === n)) { i = k; break; }
      }
    } else {
      i = blocks.findIndex((b) => norm(blockPlain(b)) === norm(tt.find));
    }
    if (i < 0) { console.warn("!  toTable not matched:", tt.find); continue; }
    // `underline: true` gives each cell an underlined segment (a word bank the
    // author wants underlined). Because a cell with segs is never styled as a
    // coloured header, the row renders as plain underlined words rather than an
    // amber header strip — the underline decoration the underline() override
    // cannot reach inside table cells.
    const mkCell = (w) => tt.underline
      ? { text: String(w), imgs: [], segs: [{ t: String(w), b: false, it: false, c: null, u: true }] }
      : { text: String(w), imgs: [] };
    let rows;
    if (tt.rows) {
      rows = tt.rows.map((r) => r.map(mkCell));
    } else {
      const words = tt.find.trim().split(/\s+/);
      const cols = tt.cols || words.length;
      rows = [];
      for (let k = 0; k < words.length; k += cols) {
        rows.push(words.slice(k, k + cols).map(mkCell));
      }
    }
    const consume = tt.count || (Array.isArray(tt.find) ? tt.find.length : 1);
    blocks.splice(i, consume, { t: "table", rows, noHeader: !!tt.noHeader });
  }
  // learnStatement: [{ after, text }] — insert a two-line "What you will learn" block right
  // after a lesson heading (top-level head/hN whose trimmed text === `after`). Primary-LB
  // Specific Competences are stripped; where one was, the author asks for two plain statements:
  // a bold "What you will learn in this lesson:" line and a sentence describing the outcome.
  for (const ls of ov.learnStatement || []) {
    const i = blocks.findIndex((b) => (b.t === "head" || /^h[123]$/.test(b.t)) && (b.text || "").trim() === ls.after);
    if (i < 0) { console.warn("!  learnStatement not matched:", ls.after); continue; }
    blocks.splice(i + 1, 0,
      { t: "head", text: "What you will learn in this lesson:", black: true, noPromote: true },
      { t: "para", segs: [{ t: ls.text, b: false, it: true, c: null }] });
  }
  // recolor: [{ from?, to, text?, bold? }] — recolour text runs. Matches runs by their
  // existing colour (`from`, hex without #) and/or exact trimmed `text`; sets colour to
  // `to` (empty/omitted = default ink/black) and, if `bold` given, that weight. For a
  // manuscript that hard-coded a colour (e.g. bright-blue "00B0F0" topic headings the
  // author now wants in a blend colour, plus one run set back to black).
  for (const rc of ov.recolor || []) {
    for (const b of flat) for (const s of b.segs || []) {
      if (s.m) continue;
      const colOk = !rc.from || (s.c || "").toUpperCase() === rc.from.toUpperCase();
      const txtOk = rc.text == null || (s.t || "").trim() === rc.text.trim();
      if (colOk && txtOk) { s.c = rc.to ? rc.to.toUpperCase() : null; if (rc.bold != null) s.b = rc.bold; }
    }
  }
  // recolorHead: [{ startsWith, to, bold? }] — give a heading (head/h block whose text
  // starts with the prefix) a specific fill colour, so `#head` TOPIC/SUB-TOPIC lines match
  // the recoloured paragraph-rendered ones.
  for (const rh of ov.recolorHead || []) {
    for (const b of flat) if ((b.t === "head" || b.t === "h1" || b.t === "h2" || b.t === "h3") && (b.text || "").trimStart().startsWith(rh.startsWith)) b.headColor = (rh.to || "").toUpperCase();
  }
  // recolorLabel: [{ startsWith, to }] — recolour a `lbl` block (a small caps/coloured label
  // like "Example:", "Solution:") whose text starts with `startsWith`, to hex `to`. The label
  // colour is otherwise the theme accent; some authors want e.g. all Example/Solution labels
  // in a specific colour for consistency.
  for (const rl of ov.recolorLabel || []) {
    let n = 0;
    for (const b of flat) if (b.t === "label" && (b.text || "").trimStart().startsWith(rl.startsWith)) { b.labelColor = (rl.to || "").toUpperCase(); n++; }
    if (!n) console.warn("!  recolorLabel not matched:", rl.startsWith);
  }
  // italiciseFrom: ["prefix", …] — for any paragraph whose text starts with the prefix
  // (e.g. GENERAL/SPECIFIC COMPETENCE, EXPECTED STANDARD), italicise the CONTENT that
  // follows the label but leave the leading label run itself upright (the label word
  // stays roman; only the value after it is italicised).
  for (const pre of ov.italiciseFrom || []) {
    for (const b of flat) {
      if (b.t !== "para" || !b.segs || !b.segs.length) continue;
      if (b.segs.map((s) => s.t).join("").trimStart().startsWith(pre)) {
        for (let k = 1; k < b.segs.length; k++) if (!b.segs[k].m) b.segs[k].it = true;
      }
    }
  }
  // retext: [{ from, to }] — change a run whose trimmed text equals `from` to `to`, in
  // place, PRESERVING its bold/italic/colour (unlike `edit`, which flattens formatting).
  // e.g. de-shout a label from ALL CAPS to Title Case ("GENERAL COMPETENCES:"→"General
  // Competences:") while keeping it bold. Runs after any italiciseFrom pass.
  for (const rt of ov.retext || []) {
    // (a question's or answer's runs too: a stray one-letter run "G" + "uest arrives…"
    // sat in an exercise question, where walking `.segs` alone never reached it)
    for (const b of flat) for (const s of [...(b.segs || []), ...(b.qseg || []), ...(b.aseg || [])]) {
      if (!s.m && (s.t || "").trim() === rt.from) s.t = s.t.replace(rt.from, rt.to);
    }
  }
  // subtext: [{ from, to }] — replace the substring `from` with `to` inside EVERY run
  // that contains it, PRESERVING that run's bold/italic/colour. Unlike editAll (which
  // flattens the replacement to roman) this keeps formatting, so it is safe on text
  // that may fall inside italic/bold runs — e.g. a manuscript typo like "fourfigure"
  // that must become "four figure" both in body prose and inside an italic activity.
  // It reaches EVERY place a book prints words, not just body paragraphs: a heading's
  // own `.text`, an exercise question's `.qseg`/`.q` and its answer's `.aseg`/`.a`, and
  // an image caption. Walking `.segs` alone made a correction land in some of a book's
  // voices and not others — fixing the American "practicing" in the prose while two
  // headings, "Ways of Practicing Unity and Love in Daily Living" and "Practicing Steps
  // Needed for Forgiveness", kept it, and "organizations" survived inside an assessment
  // question. A spelling correction that reaches half a book is worse than none, because
  // the book then disagrees with itself in print.
  // tidyPunctSpace: true — no space before , . ; : ? ! ("health and safety , which",
  // "include :"). The slip usually sits on a run boundary (a bold term keeps its trailing
  // space and the comma starts the next run), where no `subtext` can reach it, so walk
  // every run array in the book, table cells included. Math runs are left alone.
  // Opt-in per book (Hospitality Form 3 LB had some thirty of them).
  if (ov.tidyPunctSpace) {
    const P = /^[,.;:?!]/;
    // A whole-space run between two runs (a book converted from a PDF breaks a sentence
    // at every old line end: "…monotonous" + " " + "meals") is folded into the run
    // before it, and neighbouring runs with the same formatting are joined, so that a
    // later `subtext` can match wording that crossed one of those old line ends.
    const same = (a, b) => {
      const ka = Object.keys(a).filter((k) => k !== "t"), kb = Object.keys(b).filter((k) => k !== "t");
      return ka.length === kb.length && ka.every((k) => JSON.stringify(a[k]) === JSON.stringify(b[k]));
    };
    const join = (segs) => {
      for (let i = 1; i < segs.length; i++) {
        const a = segs[i - 1], b = segs[i];
        if (!a || !b || typeof a.t !== "string" || typeof b.t !== "string" || a.m || b.m) continue;
        // (a run of closing punctuation alone takes the formatting of the word it
        // closes: "…when it is broken" + a bold "." printed a bold full stop)
        if ((/^\s+$/.test(b.t) && !b.u) || /^[,.;:?!]+\s*$/.test(b.t) || same(a, b)) { a.t += b.t; segs.splice(i, 1); i--; }
      }
    };
    const tidy = (segs) => {
      join(segs);
      let prev = null;
      for (const s of segs) {
        if (!s || typeof s.t !== "string" || s.m) { prev = null; continue; }
        // (doubled spaces too: "In small  groups", "research on  the")
        s.t = s.t.replace(/ {2,}/g, " ").replace(/[  ]+(?=[,.;:?!](?!\.\.))/g, "");
        if (prev && P.test(s.t)) prev.t = prev.t.replace(/[  ]+$/, "");
        if (s.t) prev = s;
      }
    };
    const walk = (o) => {
      if (Array.isArray(o)) { o.forEach(walk); return; }
      if (!o || typeof o !== "object") return;
      for (const k of ["segs", "qseg", "aseg", "seg"]) if (Array.isArray(o[k])) tidy(o[k]);
      for (const k of ["text", "q", "a", "plain", "title", "caption"]) if (typeof o[k] === "string") o[k] = o[k].replace(/[  ]+(?=[,.;:?!](?!\.\.))/g, "");
      for (const v of Object.values(o)) if (v && typeof v === "object") walk(v);
    };
    walk(blocks);
  }
  // endStop: ["…end of a sentence", …] — add the missing full stop to every paragraph,
  // list item or question whose text ENDS with that wording and carries no closing
  // punctuation. Matching the end of the block (not a substring) is what makes it safe
  // where `subtext` is not: "Present your work to the class" recurs in many activities,
  // some already closed with a full stop, and a substring swap would double those.
  for (const want of ov.endStop || []) {
    let n = 0;
    const visit = (o) => {
      if (Array.isArray(o)) { o.forEach(visit); return; }
      if (!o || typeof o !== "object") return;
      for (const k of ["segs", "qseg"]) {
        const segs = o[k];
        if (!Array.isArray(segs) || !segs.length) continue;
        const plain = segs.map((s) => (typeof s.t === "string" ? s.t : "")).join("").replace(/\s+$/, "");
        if (!plain.endsWith(want) || /[.?!:;]["”’)]*$/.test(plain)) continue;
        const last = [...segs].reverse().find((s) => typeof s.t === "string" && s.t.trim() && !s.m);
        if (!last) continue;
        last.t = last.t.replace(/\s+$/, "") + ".";
        if (k === "qseg" && typeof o.q === "string") o.q = o.q.replace(/\s+$/, "") + ".";
        n++;
      }
      for (const v of Object.values(o)) if (v && typeof v === "object") visit(v);
    };
    visit(blocks);
    if (!n) console.warn("!  endStop not matched:", want);
  }
  for (const st of ov.subtext || []) {
    let n = 0;
    const inSegs = (segs) => { for (const s of segs || []) {
      if (!s.m && s.t && s.t.includes(st.from)) { s.t = s.t.split(st.from).join(st.to); n++; }
    } };
    const inStr = (o, k) => {
      if (o && typeof o[k] === "string" && o[k].includes(st.from)) { o[k] = o[k].split(st.from).join(st.to); n++; }
    };
    // `in`: only inside a block whose text contains it - for a run as short as a full
    // stop and a soft line break (after an italic title, before a "(2 marks)" the
    // Literature in English Form 5 LB set on a line of its own), which would otherwise
    // hit every soft break after a full stop in the book.
    for (const b of flat) {
      if (st.in && !blockPlain(b).includes(st.in)) continue;
      inSegs(b.segs); inSegs(b.qseg); inSegs(b.aseg);
      // the plain-text mirrors beside those runs, so later passes that match on them
      // (and the corrections log, which reads `.q`) see the corrected wording too
      for (const k of ["text", "caption", "q", "a", "plain", "title"]) inStr(b, k);
      if (b.t === "imagerow") for (const im of b.images || []) inStr(im, "caption");
    }
    // …and a TABLE's cells, which are as much "a place the book prints words" as any
    // paragraph. `flat` cannot carry them: allTextBlocks() collects blocks that have
    // `.segs`/`.text` and descends only into arrays of such objects, and a table has
    // neither — its words live in `rows`, an array of arrays of cells. So a correction
    // applied to the prose and silently skipped every table: the Accounting Form 2
    // Learner's Book spells its competence column header "DESCRIPTERS" and names the
    // competence "Problem Saving", both only inside the KEY COMPETENCES table, and
    // `subtext` logged "not matched" while the typos printed. Walk tables separately
    // (the same shape `editCell` and the table passes below already walk). A cell
    // carries its own `.text` beside the runs actually drawn, so correct both.
    (function cells(arr) {
      for (const b of arr) {
        if (!b || typeof b !== "object") continue;
        if (Array.isArray(b.rows) && (b.t === "table" || b.kind === "table")) {
          for (const row of b.rows) {
            if (!Array.isArray(row)) continue;
            for (const cell of row) {
              if (!cell || typeof cell !== "object") continue;
              inStr(cell, "text");
              inSegs(cell.segs);
            }
          }
        }
        for (const k of Object.keys(b)) if (Array.isArray(b[k])) cells(b[k]);
      }
    })(blocks);
    if (!n) console.warn("!  subtext not matched:", st.from);
  }
  // centre: ["exact heading text", …] — centre a heading (a `head`/h1/h2/h3 block whose
  // trimmed text equals the entry). Used for reading-passage / picture / story titles the
  // author wants centred while structural sub-heads stay left. Matches ALL such blocks.
  // An entry may also be an object {find, after} to scope to ONE instance among several
  // identical headings: only the occurrence whose text === find AND is followed (within a
  // few blocks, before the next heading) by a block containing `after` is centred.
  const isHeadC = (b) => b.t === "head" || b.t === "h1" || b.t === "h2" || b.t === "h3";
  for (const entry of ov.centre || []) {
    const cText = typeof entry === "string" ? entry : entry.find;
    const after = typeof entry === "string" ? null : entry.after;
    let n = 0;
    for (let i = 0; i < flat.length; i++) {
      const b = flat[i];
      if (!(isHeadC(b) && (b.text || "").trim() === cText)) continue;
      if (after) {
        let ok = false;
        for (let j = i + 1; j < flat.length && j <= i + 8; j++) {
          const nb = flat[j];
          if (isHeadC(nb) && (nb.text || "").trim() !== cText) break; // next heading ends the window
          if (blockPlain(nb).includes(after)) { ok = true; break; }
        }
        if (!ok) continue;
      }
      b.align = "center";
      n++;
    }
    if (!n) console.warn("!  centre not matched:", cText);
  }
  // centrePara: ["exact paragraph text", …] — centre a PARAGRAPH block (song lyrics, a
  // quoted verse) whose whole trimmed text equals the entry — `centre` only matches
  // heading-like blocks, this is its `para`/`listitem` counterpart. Matches by
  // blockPlain so multi-run (bold/italic) paragraphs still match on their plain text.
  for (const cp of ov.centrePara || []) {
    let n = 0;
    for (const b of flat) {
      if (blockPlain(b).trim() !== cp.trim()) continue;
      // a plain paragraph/list item centres via its own `align` field; an exercise
      // "lead" part (no top-level `t`, lives in a parts array) centres the same way
      // via qaparts' own `align` field — everything else (q/colsum/table/image rows,
      // which already carry their own marker-gutter layout) isn't a meaningful target.
      if (b.t === "para" || b.t === "listitem") { b.align = "center"; n++; }
      else if (b.kind === "lead") { b.align = "center"; n++; }
    }
    if (!n) console.warn("!  centrePara not matched:", cp);
  }
  // monoLines: ["exact line text", …] — render a block/exercise-part whose whole trimmed
  // text equals one of these entries in a monospace font with every space preserved
  // exactly (via Typst's raw()), instead of the body's proportional font. Use for an
  // ASCII-art diagram the manuscript laid out with literal spaces for alignment (a boxed
  // arrow-and-triangle diagram, a hand-drawn table) — a proportional font can't hold the
  // columns the author relied on, however evenly the source spaces are counted.
  for (const ml of ov.monoLines || []) {
    let n = 0;
    for (const b of flat) {
      if (blockPlain(b).trim() !== ml.trim()) continue;
      const k = segKey(b);
      if (!k) continue;
      for (const s of b[k]) s.mono = true;
      n++;
    }
    if (!n) console.warn("!  monoLines not matched:", ml);
  }
  // activityHeadsBlack: true — render every activity/exercise heading in bold BLACK
  // instead of the theme accent colour (a book whose author wants them black). Marks
  // `head`/h blocks whose text starts with Activity/Exercise/Task/Project/Discussion.
  if (ov.activityHeadsBlack) {
    const RE = /^(Activity|Exercise|Task|Project|Discussion)\b/i;
    for (const b of flat) if ((b.t === "head" || b.t === "h1" || b.t === "h2" || b.t === "h3") && RE.test((b.text || "").trim())) b.black = true;
  }
  // insertHead: [{ before, head, as?, near?, editAnchor?, unlist? }] — insert a heading
  // block immediately before the block containing `before`. By default the heading is a
  // bold-black `head`; set `as` to another block type (e.g. "h2") to insert a structural
  // heading — an "h2" renders as a styled sub-topic AND is registered in the outline, so
  // it flows into the table of contents (use the mixed-case text you want shown in the
  // TOC; the body uppercases it). `near` disambiguates a repeated anchor: when `before`
  // occurs many times (e.g. "Specific Competence" under every sub-topic), give a UNIQUE
  // downstream text and the insert lands before the nearest `before` block that precedes
  // it. Optionally edit that anchor block (editAnchor: {find, with}) and/or `unlist` it
  // (drop its list marker so the freed content sits under the new heading).
  for (const ih of ov.insertHead || []) {
    let i;
    if (ih.near) {
      const na = blocks.findIndex((b) => blockPlain(b).includes(ih.near));
      i = -1;
      if (na >= 0) for (let k = na; k >= 0 && k >= na - 10; k--) {
        if (blockPlain(blocks[k]).trim().startsWith(ih.before)) { i = k; break; }
      }
    } else {
      i = blocks.findIndex((b) => blockPlain(b).includes(ih.before));
    }
    if (i < 0) { console.warn("!  insertHead not matched:", ih.near ? `${ih.before} near ${ih.near}` : ih.before); continue; }
    if (ih.editAnchor) editBlockText(blocks[i], ih.editAnchor.find, ih.editAnchor.with || "");
    if (ih.unlist) { blocks[i].t = "para"; delete blocks[i].marker; delete blocks[i].isList; delete blocks[i].numId; delete blocks[i].lvl; }
    blocks.splice(i, 0, ih.as ? { t: ih.as, text: ih.head } : { t: "head", text: ih.head, black: true });
  }
  // renameNear: [{ find, near, to, orEmpty? }] — rename ONE specific occurrence of a
  // heading among several IDENTICAL ones (e.g. a manuscript with a dozen bare
  // "Activity 1:" headings each missing its name) by disambiguating with nearby
  // downstream content, same `near` search as insertHead: find the first block
  // containing `near`, then scan backward (up to 10 blocks) for one whose trimmed
  // text starts with `find` — that occurrence's whole text becomes `to` (empty string
  // removes the heading's text, leaving it blank rather than deleting the block, so
  // reading-passage content that was wrongly given an activity label can be unlabelled
  // without disturbing surrounding blocks).
  for (const rn of ov.renameNear || []) {
    const na = blocks.findIndex((b) => blockPlain(b).includes(rn.near));
    let i = -1;
    if (na >= 0) for (let k = na; k >= 0 && k >= na - 10; k--) {
      if (blockPlain(blocks[k]).trim().startsWith(rn.find)) { i = k; break; }
    }
    if (i < 0) { console.warn("!  renameNear not matched:", `${rn.find} near ${rn.near}`); continue; }
    // Write back through the same field blockPlain just matched on. A Learning Activity
    // or Exercise BOX keeps its heading in its own title key, not in `.text`; setting
    // `.text` on one adds a field the template never reads, so the rename would report
    // success while the old title went on printing — which is exactly how a duplicated
    // activity heading survived a renameNear that had matched it (Grade 1 CTS Teacher’s
    // Guide, Topic 1.1).
    const rnTk = titleKey(blocks[i]);
    if (!segKey(blocks[i]) && typeof blocks[i].text !== "string" && rnTk && typeof blocks[i][rnTk] === "string") {
      // $math$ in `to` becomes the title's formatted runs (a title carrying a formula);
      // without it any old formula runs go, or the old title would keep printing
      blocks[i][rnTk] = rn.to.replace(/\$([^$]*)\$/g, "$1");
      const segsKey = blocks[i].headingSegs ? "headingSegs" : "titleSegs";
      if (rn.to.includes("$")) blocks[i][segsKey] = mkSegs(rn.to); else delete blocks[i][segsKey];
    } else {
      blocks[i].text = rn.to;
      delete blocks[i].segs;
    }
  }
  // pageBreakBefore: ["text", …] — insert a page break before the first TOP-LEVEL
  // block containing the text, so a section that fell at a page foot starts on a fresh
  // page (e.g. "HOW TO USE THIS BOOK" pushed onto its own page after the figure list).
  // An entry may also be `{find, near}` to disambiguate a heading that repeats book-wide
  // (e.g. "END-OF-TOPIC ASSESSMENT" appears once per topic) — only the occurrence within
  // 15 blocks of the block containing `near` is broken.
  for (const t of ov.pageBreakBefore || []) {
    const find = typeof t === "string" ? t : t.find;
    let i;
    if (typeof t === "object" && t.near) {
      const na = blocks.findIndex((b) => blockPlain(b).includes(t.near));
      i = na < 0 ? -1 : blocks.findIndex((b, idx) => Math.abs(idx - na) <= 15 && blockPlain(b).includes(find));
    } else {
      i = blocks.findIndex((b) => blockPlain(b).includes(find));
    }
    if (i >= 0) blocks.splice(i, 0, { t: "pagebreak" }); else console.warn("!  pageBreakBefore not matched:", find);
  }
  // forceFreshPage: [{find, near}] — force a specific activity/exercise/assessment BOX
  // (one too tall to ever fit one page whole — see `keepwhole force:` in
  // generic-template.typ) to always start on a fresh page, instead of starting
  // wherever there happens to be a little room and leaving just its title + a line or
  // two behind as a widow before the natural break. `find` matches the box's
  // title/heading (substring); `near` disambiguates a title that repeats book-wide
  // (e.g. "END-OF-TOPIC ASSESSMENT", once per topic) by requiring a block within 15
  // indices whose full NESTED text (title/heading + every body/parts descendant, not
  // just the top-level blockPlain) includes it.
  for (const fp of ov.forceFreshPage || []) {
    const deepText = (b) => {
      if (!b || typeof b !== "object") return "";
      let s = blockPlain(b);
      if (typeof b.title === "string") s += " " + b.title;
      if (typeof b.heading === "string") s += " " + b.heading;
      for (const k of Object.keys(b)) if (Array.isArray(b[k])) for (const x of b[k]) s += " " + deepText(x);
      return s;
    };
    const isBox = (b) => b && (b.t === "activity" || b.t === "exercise" || b.t === "assessment");
    const boxTitle = (b) => (b.t === "exercise" ? b.heading : b.title) || "";
    let lo = 0, hi = blocks.length, na = -1;
    if (fp.near) {
      na = blocks.findIndex((b) => deepText(b).includes(fp.near));
      if (na < 0) { console.warn("!  forceFreshPage `near` not matched:", fp.near); continue; }
      lo = Math.max(0, na - 15); hi = Math.min(blocks.length, na + 15);
    }
    // with `near`, the matching box NEAREST it (the box holding the text itself when it
    // matches): a generic `find` like "EXERCISE" used to take the first exercise in the
    // window, an earlier one (Physics Form 2 TG: Exercise 10 forced instead of 12)
    let best = -1;
    for (let i = lo; i < hi; i++) {
      if (!isBox(blocks[i]) || !boxTitle(blocks[i]).includes(fp.find)) continue;
      if (na < 0) { best = i; break; }
      if (best < 0 || Math.abs(i - na) < Math.abs(best - na)) best = i;
    }
    if (best >= 0) blocks[best].forceFreshPage = true;
    else console.warn("!  forceFreshPage not matched:", fp.find, fp.near ? `near ${fp.near}` : "");
  }
  // dropMath: ["exact math source", …] — delete any MATH segment whose trimmed Typst
  // source exactly equals the entry. For excising a stray equation the manuscript
  // typed by mistake (e.g. a floating "15 x = 8" jammed onto a working) that a plain
  // `remove` can't target because it shares a paragraph with legitimate inline math.
  for (const dm of ov.dropMath || []) {
    for (const b of flat) {
      if (!b.segs) continue;
      b.segs = b.segs.filter((s) => !(s.m && (s.t || "").trim() === dm));
      if (b.plain != null) b.plain = b.segs.map((s) => s.t).join("").replace(/\n/g, " ").trim();
    }
  }
  // setMarker: [{ find, marker }] — force the list marker of the (question/answer)
  // part whose text contains `find`. The engine numbers answer sub-parts a, b, c…
  // from the source, but when a diagram or a merged line throws the sequence off,
  // the author tells us the exact label a specific line should carry.
  // every table block/part, reachable so a marker can be pinned to a comparison
  // table answer (tables carry `rows`, not text, so they're outside `flat`).
  const tableText = (t) => (t.rows || []).map((r) => r.map((c) => c.text || "").join(" ")).join(" ");
  const allTables = [];
  (function tv(arr) { for (const b of arr) { if (!b || typeof b !== "object") continue; if (b.rows && (b.t === "table" || b.kind === "table")) allTables.push(b); for (const k of Object.keys(b)) if (Array.isArray(b[k])) tv(b[k]); } })(blocks);
  // keepWithNext: ["substring", …] — an exercise/assessment part (or any block) that
  // must not end a page apart from the line after it: a question stem whose answer is
  // set as indented lines below it, so the engine has no rule binding the two. Book-
  // by-book on purpose: binding every such stem pushes whole answers over and empties
  // pages (tried on the Hospitality Management Form 3 TG, Exercise 3 of 3.5.2).
  for (const k of ov.keepWithNext || []) {
    // { find, after }: the first match AFTER a block containing `after` — for a line the
    // book repeats ("Pressure = Force ÷ Area" opens two questions of one assessment)
    const find = typeof k === "string" ? k : k.find;
    const from = typeof k === "object" && k.after ? flat.findIndex((x) => blockPlain(x).includes(k.after)) : -1;
    const b = typeof k === "object" && k.after && from < 0 ? null : flat.find((x, i) => i > from && blockPlain(x).includes(find));
    if (b) b.keepNext = true; else console.warn("!  keepWithNext not matched:", find);
  }
  for (const sm of ov.setMarker || []) {
    // `after` as in `edit`: the first match after the block containing it, for a line the
    // book repeats ("[Total: 6 marks]" opens most answers of the Agricultural Science Form 5 TG)
    const from = sm.after ? flat.findIndex((x) => blockPlain(x).includes(sm.after)) : -1;
    const b = sm.after && from < 0 ? null : flat.find((x, i) => i > from && blockPlain(x).includes(sm.find)) || (sm.after ? null : allTables.find((t) => tableText(t).includes(sm.find)));
    if (!b) { console.warn("!  setMarker not matched:", sm.find); continue; }
    b.marker = sm.marker;
    // Promote an unlabelled lead line to a real answer so the marker renders, and
    // honour an explicit depth (default: a sub-answer, depth 1).
    if (b.kind === "lead") { b.kind = "q"; if (b.a == null) b.a = ""; if (b.aseg == null) b.aseg = []; }
    if (b.kind === "q") b.depth = sm.depth != null ? sm.depth : 1;
  }
  // unlist: ["substring", …] — convert a paragraph the importer wrongly parsed as a
  // list item (its marker mis-extracted — e.g. a competence code "c.1.1.3" mistaken for
  // a "c." letter-list marker) back into a plain paragraph: drop the stray list marker
  // so the line sits flush like its sibling paragraphs. Pair with `subtext` to fold a
  // corrected number into the text run (keeping its italic/bold).
  for (const sub of ov.unlist || []) {
    const b = flat.find((x) => x.t === "listitem" && blockPlain(x).includes(sub));
    if (!b) { console.warn("!  unlist not matched:", sub); continue; }
    b.t = "para"; delete b.marker; delete b.isList; delete b.numId; delete b.lvl;
  }
  // mergePara: [{ find, glue? }] — merge the paragraph that FOLLOWS the one matching
  // `find` into it (the manuscript split one sentence — or even one word — across two
  // paragraphs). With `glue: true` the two run lists are concatenated with NO separator
  // (rejoining a word broken mid-way, "helpin" + "g" -> "helping"); otherwise a single
  // space is inserted between them.
  for (const mp of ov.mergePara || []) {
    const i = blocks.findIndex((b) => (b.t === "para" || b.t === "listitem") && blockPlain(b).includes(mp.find));
    if (i < 0) { console.warn("!  mergePara not matched:", mp.find); continue; }
    // count: how many FOLLOWING paragraphs to fold into this one (default 1). Used to
    // re-flow a story/passage that the manuscript hard-broke into one line per sentence.
    // Trailing whitespace/tabs at each seam are stripped so the join reads as prose.
    const n = mp.count || 1;
    for (let c = 0; c < n; c++) {
      if (i + 1 >= blocks.length) { console.warn("!  mergePara ran past end:", mp.find); break; }
      const next = blocks[i + 1];
      if (!(next.t === "para" || next.t === "listitem")) { console.warn("!  mergePara next not a para:", mp.find); break; }
      const a = (blocks[i].segs || [{ t: blocks[i].text || "", b: false, it: false, c: null }]).slice();
      const b2 = (next.segs || [{ t: next.text || "", b: false, it: false, c: null }]).slice();
      if (a.length && typeof a[a.length - 1].t === "string") a[a.length - 1] = { ...a[a.length - 1], t: a[a.length - 1].t.replace(/\s+$/, "") };
      if (b2.length && typeof b2[0].t === "string") b2[0] = { ...b2[0], t: b2[0].t.replace(/^\s+/, "") };
      blocks[i].segs = mp.glue ? [...a, ...b2] : [...a, { t: " ", b: false, it: false, c: null }, ...b2];
      delete blocks[i].text;
      blocks.splice(i + 1, 1);
    }
  }
  // underline: [{ find, all?, scope? }] — underline an exact substring IN PLACE,
  // splitting the run it sits in so ONLY `find` is underlined. Default first match;
  // `all: true` underlines every occurrence across the book (e.g. the target words in
  // a "underline these words" exercise). Tree-aware (reaches box/activity/exercise
  // bodies). Optional `scope: [txt, …]` restricts matching to paragraphs whose
  // trimmed lowercased plain text equals one of the scope entries — used to
  // underline single letters inside phonics word lists without hitting the whole
  // book (e.g. underline "g" only in the words "go", "good", "girl").
  for (const uf of ov.underline || []) {
    let hits = 0;
    const mk = (t, base) => ({ ...base, t, u: true });
    const scopeSet = uf.scope ? new Set(uf.scope.map((s) => s.toLowerCase().trim())) : null;
    const walk = (arr, inScope) => {
      for (const b of arr) {
        if (!b || typeof b !== "object") continue;
        let localScope = inScope;
        if (scopeSet) {
          for (const key of ["segs", "s", "qseg"]) {
            const segs = b[key];
            if (!Array.isArray(segs)) continue;
            const plain = segs.map((s) => (s && !s.m ? (s.t || "") : "")).join("").trim().toLowerCase();
            if (plain && scopeSet.has(plain)) { localScope = true; break; }
          }
        }
        const eligible = scopeSet ? localScope : true;
        if (eligible && (uf.all || !hits)) for (const key of ["segs", "s", "qseg"]) {
          const segs = b[key]; if (!Array.isArray(segs)) continue;
          for (let k = 0; k < segs.length; k++) {
            if (!uf.all && hits && !scopeSet) break;
            const s = segs[k]; if (s.m || typeof s.t !== "string") continue;
            const idx = s.t.indexOf(uf.find); if (idx < 0) continue;
            const before = s.t.slice(0, idx), after = s.t.slice(idx + uf.find.length);
            const repl = [];
            if (before) repl.push({ ...s, t: before });
            repl.push(mk(uf.find, s));
            if (after) repl.push({ ...s, t: after });
            segs.splice(k, 1, ...repl); k += repl.length - 1; hits++;
            if (process.env.DEBUG_UL) console.error(`   underline HIT: find=${uf.find} in b.t=${b.t} key=${key} segs=${JSON.stringify(segs.map(x=>x.t))}`);
            if (!uf.all) break;
          }
        }
        for (const key of Object.keys(b)) if (Array.isArray(b[key])) walk(b[key], localScope);
      }
    };
    walk(blocks, false);
    if (!hits) console.warn("!  underline not matched:", uf.find, uf.scope ? `(scope ${uf.scope.join("/")})` : "");
  }
  // handwriting: [{ find, all? }] — render an exact substring in the theme
  // handwriting font (T.handFont, defaults to Bradley Hand ITC) IN PLACE, by
  // splitting the run and marking the middle piece with `hw: true`. Used for
  // Grade-2 phonics tracing / handwriting activities where the author wants the
  // sample letters shown in a script face. Same walker as `underline`.
  for (const hf of ov.handwriting || []) {
    let hits = 0;
    const mk = (t, base) => ({ ...base, t, hw: true });
    // Fuzzy whitespace: authors often pad tracing letters with multiple spaces or tabs
    // ("b    d    f    h    k    l    t") so match any run of whitespace as one.
    const pat = new RegExp(hf.find.split(/\s+/).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+"));
    const walk = (arr) => {
      for (const b of arr) {
        if (!b || typeof b !== "object") continue;
        if ((hf.all || !hits)) for (const key of ["segs", "s", "qseg"]) {
          const segs = b[key]; if (!Array.isArray(segs)) continue;
          for (let k = 0; k < segs.length; k++) {
            if (!hf.all && hits) break;
            const s = segs[k]; if (s.m || typeof s.t !== "string") continue;
            const m = s.t.match(pat); if (!m) continue;
            const idx = m.index, hit = m[0];
            const before = s.t.slice(0, idx), after = s.t.slice(idx + hit.length);
            const repl = [];
            if (before) repl.push({ ...s, t: before });
            repl.push(mk(hit, s));
            if (after) repl.push({ ...s, t: after });
            segs.splice(k, 1, ...repl); k += repl.length - 1; hits++;
            if (!hf.all) break;
          }
        }
        for (const key of Object.keys(b)) if (Array.isArray(b[key])) walk(b[key]);
      }
    };
    walk(blocks);
    if (!hits) console.warn("!  handwriting not matched:", hf.find);
  }
  // dropCap: ["opening phrase", …] — mark the paragraph that STARTS with the
  // phrase to render with a dropped initial capital. Used for the opening of
  // reading passages ("One day, a little boy…") the author asked to decorate.
  // Tree-aware so a passage inside an activity box still gets its drop-cap.
  for (const dc of ov.dropCap || []) {
    let done = false;
    const walk = (arr) => {
      for (const b of arr) {
        if (done) return;
        if (!b || typeof b !== "object") continue;
        if (b.t === "para" && Array.isArray(b.segs)) {
          const plain = b.segs.map((s) => (s.m ? "" : s.t || "")).join("").trimStart();
          if (plain.startsWith(dc)) { b.drop = true; done = true; return; }
        }
        for (const key of Object.keys(b)) if (Array.isArray(b[key])) walk(b[key]);
      }
    };
    walk(blocks);
    if (!done) console.warn("!  dropCap not matched:", dc);
  }
  // boldFind: [{ find, scope? }] — make an exact substring bold IN PLACE, splitting the
  // run it sits in so ONLY `find` gets weight (e.g. bolding a lone set-notation symbol the
  // manuscript left in normal weight). First match only. Optional `scope: [txt, …]`
  // restricts matching to blocks whose trimmed plain text equals one of the scope
  // entries — used to bold a grapheme ("oa") only inside its own phonics line without
  // hitting every "oa" in the book.
  for (const bf of ov.boldFind || []) {
    let done = false;
    const scopeSet = bf.scope ? new Set(bf.scope.map((s) => s.replace(/\s+/g, " ").trim())) : null;
    for (const b of flat) {
      if (done) break;
      const segs = b.segs; if (!segs) continue;
      if (scopeSet && !scopeSet.has(blockPlain(b).replace(/\s+/g, " ").trim())) continue;
      for (let k = 0; k < segs.length && !done; k++) {
        const s = segs[k]; if (s.m || typeof s.t !== "string") continue;
        const idx = s.t.indexOf(bf.find); if (idx < 0) continue;
        const before = s.t.slice(0, idx), after = s.t.slice(idx + bf.find.length);
        const mk = (t, bold) => ({ t, b: bold, it: s.it, c: s.c });
        const repl = [];
        if (before) repl.push(mk(before, s.b));
        repl.push(mk(bf.find, true));
        if (after) repl.push(mk(after, s.b));
        segs.splice(k, 1, ...repl); done = true;
      }
    }
    if (!done) console.warn("!  boldFind not matched:", bf.find);
  }
  // stripUnderline: ["exact block text", …] — remove the underline decoration from every
  // run of any block whose trimmed plain text equals the entry. Tree-aware (reaches box/
  // activity/exercise bodies). Use where the manuscript underlined a line that should not
  // be underlined (e.g. an alphabet row "Yy Zz" the author accidentally underlined).
  for (const su of ov.stripUnderline || []) {
    let hits = 0;
    const target = su.replace(/\s+/g, " ").trim();
    const walk = (arr) => {
      for (const b of arr) {
        if (!b || typeof b !== "object") continue;
        if (Array.isArray(b.segs) && blockPlain(b).replace(/\s+/g, " ").trim() === target) {
          for (const s of b.segs) if (s.u) { s.u = false; hits++; }
        }
        for (const key of Object.keys(b)) if (Array.isArray(b[key])) walk(b[key]);
      }
    };
    walk(blocks);
    if (!hits) console.warn("!  stripUnderline not matched:", su);
  }
  // splitBefore: [{ find }] — split a paragraph into two where a RUN begins with `find`.
  // The manuscript glued a following line onto a bold label ("Expected Responses" +
  // "U = {…}"); this drops that run (and everything after it) into a NEW paragraph so
  // the second part sits on its own line under the first. First match only; tree-aware
  // (works inside activity/exercise bodies), and only splits when the label run stays.
  for (const sp of ov.splitBefore || []) {
    let done = false;
    const walk = (arr) => {
      for (let i = 0; i < arr.length && !done; i++) {
        const b = arr[i];
        if (!b || typeof b !== "object") continue;
        // `in`: only the paragraph whose text also contains this (the split point,
        // e.g. "Present your work to the class", recurs all over a book)
        if (sp.in && !blockPlain(b).includes(sp.in)) {
          for (const key of Object.keys(b)) {
            if (Array.isArray(b[key]) && b[key].some((x) => x && typeof x === "object" && (x.segs || x.body || x.parts || x.qseg))) { walk(b[key]); if (done) return; }
          }
          continue;
        }
        if ((b.t === "para" || b.t === "listitem") && b.segs) {
          // the wording may also sit MID-run ("…shower room gets flooded work in groups
          // and:"), two sentences the manuscript typed into one paragraph: cut that run in
          // two at the match first, so the split below finds it at a run start
          const mid = b.segs.findIndex((s) => typeof s.t === "string" && s.t.indexOf(sp.find) > 0);
          if (mid >= 0 && !b.segs.some((s) => typeof s.t === "string" && s.t.trimStart().startsWith(sp.find))) {
            const s = b.segs[mid], at = s.t.indexOf(sp.find);
            b.segs.splice(mid, 1, { ...s, t: s.t.slice(0, at).replace(/\s+$/, "") }, { ...s, t: s.t.slice(at) });
          }
          const k = b.segs.findIndex((s) => typeof s.t === "string" && s.t.trimStart().startsWith(sp.find));
          // carry the source paragraph's alignment onto the new one, so splitting a
          // centred imprint line ("Cover and Page Design by X") leaves both halves
          // centred instead of flushing the tail left
          if (k > 0) { const tail = b.segs.splice(k); arr.splice(i + 1, 0, { t: "para", segs: tail, ...(b.align ? { align: b.align } : {}) }); done = true; return; }
        }
        // An exercise/assessment QUESTION part (kind "q"/"lead") carries its text in
        // `.qseg`, not `.segs` — the manuscript typed a whole new section divider
        // ("Section B: Application and Analysis") as the tail of the previous item's
        // own paragraph, with no paragraph break, so it imported glued onto that
        // item's question text instead of starting its own line. Split it the same
        // way, inserting the tail as a fresh unnumbered "lead" part right after.
        if ((b.kind === "q" || b.kind === "lead") && Array.isArray(b.qseg)) {
          const k = b.qseg.findIndex((s) => typeof s.t === "string" && s.t.trimStart().startsWith(sp.find));
          if (k > 0) {
            const tail = b.qseg.splice(k);
            b.q = b.qseg.map((s) => s.t || "").join("");
            arr.splice(i + 1, 0, { kind: "lead", q: tail.map((s) => s.t || "").join(""), qseg: tail, indent: false });
            done = true; return;
          }
        }
        for (const key of Object.keys(b)) {
          if (Array.isArray(b[key]) && b[key].some((x) => x && typeof x === "object" && (x.segs || x.body || x.parts || x.qseg))) { walk(b[key]); if (done) return; }
        }
      }
    };
    walk(blocks);
    if (!done) console.warn("!  splitBefore not matched:", sp.find);
  }
  // fixExercise: [{ match, near?, heading?, renumber?, parentBefore? }] — repair a
  // specific exercise box's answer numbering. `match` is its heading text; `near`
  // disambiguates repeated headings by a substring of any answer/part. `heading` renames
  // it (restoring a number the author dropped). `renumber: true` numbers every answer
  // part — QUESTIONS AND IMAGES — 1,2,3… in order (skipping the "Answers" divider),
  // overwriting existing markers and flattening to depth 0, so an image answer that was
  // left out of the count is included. `parentBefore: "a."` inserts an empty depth-0 "1."
  // parent immediately before the part with that marker (a sub-list a,b,c… whose parent
  // "1." was lost). Tree-aware; first matching exercise only.
  // splitSubParts: true — a question that carries its own lettered sub-questions typed on
  // (or broken onto) the same paragraph — "How would you help…? b) Explain… c) Identify…",
  // "…could affect: a) the guest; and b) the establishment" — is split into one part per
  // letter, each with its own marker. Only a run of letters in order counts (b, c… after an
  // "a)" part; a, b… after a numbered question), so "(e.g. a) …" never splits. Run
  // formatting is kept. Opt-in (Hospitality Form 3 LB: twenty such questions).
  if (ov.splitSubParts) {
    const sliceSegs = (segs, from, to) => {
      const out = []; let pos = 0;
      for (const s of segs) {
        const t = typeof s.t === "string" ? s.t : "";
        const a = Math.max(from, pos), b = Math.min(to, pos + t.length);
        if (b > a) out.push({ ...s, t: t.slice(a - pos, b - pos) });
        pos += t.length;
      }
      if (out.length) { out[0].t = out[0].t.replace(/^\s+/, ""); out[out.length - 1].t = out[out.length - 1].t.replace(/\s+$/, ""); }
      return out.filter((s) => s.t !== "");
    };
    const visit = (o) => {
      if (Array.isArray(o)) { o.forEach(visit); return; }
      if (!o || typeof o !== "object") return;
      if (Array.isArray(o.parts)) {
        for (let i = 0; i < o.parts.length; i++) {
          const p = o.parts[i];
          if (p.kind !== "q" || !Array.isArray(p.qseg)) continue;
          const text = p.qseg.map((s) => (typeof s.t === "string" ? s.t : "")).join("");
          const own = /^([a-z])\)$/.exec(p.marker || "");
          let want = own ? String.fromCharCode(own[1].charCodeAt(0) + 1) : "a";
          const cuts = [];
          const re = /(^|[.?;:,]\s*|\n\s*|\band\s+)([a-z])\)\s+/g;
          let m;
          while ((m = re.exec(text))) {
            if (m[2] !== want) continue;
            cuts.push({ at: m.index + m[1].length, body: m.index + m[0].length, letter: m[2] });
            want = String.fromCharCode(want.charCodeAt(0) + 1);
          }
          if (!cuts.length || (!own && cuts.length < 2)) continue;
          const depth = own ? (p.depth || 0) : (p.depth || 0) + 1;
          const head = sliceSegs(p.qseg, 0, cuts[0].at);
          const subs = cuts.map((c, k) => {
            const segs = sliceSegs(p.qseg, c.body, k + 1 < cuts.length ? cuts[k + 1].at : text.length);
            // the item ends with "; and" / ";" in a run-on list: keep its own wording
            return { kind: "q", q: segs.map((s) => s.t).join(""), qseg: segs, a: "", aseg: [], marker: c.letter + ")", depth };
          });
          if (!head.length && !own) continue;
          p.qseg = head; p.q = head.map((s) => s.t).join("");
          o.parts.splice(i + 1, 0, ...subs);
          i += subs.length;
        }
      }
      for (const v of Object.values(o)) if (v && typeof v === "object") visit(v);
    };
    visit(blocks);
  }
  for (const fx of ov.fixExercise || []) {
    let target = null;
    const walk = (arr) => {
      for (const b of arr) {
        if (!b || typeof b !== "object") continue;
        if (!target && (b.t === "exercise" || b.t === "assessment") && (b.heading || b.title || "").trim().replace(/\s+/g, " ") === fx.match
            && (!fx.near || JSON.stringify(b.parts || []).includes(fx.near))) { target = b; return; }
        for (const k of Object.keys(b)) if (Array.isArray(b[k])) { walk(b[k]); if (target) return; }
      }
    };
    walk(blocks);
    if (!target) { console.warn("!  fixExercise not matched:", fx.match, fx.near || ""); continue; }
    if (fx.heading) target.heading = fx.heading;
    const parts = target.parts || [];
    if (fx.parentBefore) {
      const idx = parts.findIndex((p) => (p.marker || "") === fx.parentBefore);
      if (idx >= 0) parts.splice(idx, 0, { kind: "q", q: "", qseg: [], a: "", aseg: [], marker: "1.", depth: 0 });
      else console.warn("!  fixExercise parentBefore not found:", fx.parentBefore);
    }
    if (fx.renumber) {
      let n = 0;
      for (const p of parts) {
        if (p.kind === "lead" && p.divider) continue;              // keep the "Answers" divider
        if (p.kind === "image" || p.kind === "q" || p.kind === "lead") {
          n++; p.marker = n + "."; p.depth = 0; if (p.kind === "lead") p.kind = "q";
        }
      }
    }
    // markers: ["1.", "", "2.", …] — set each part's marker EXPLICITLY by position, for a box
    // whose items should not all be numbered. An empty string un-numbers that part (a plain
    // instruction line); a value like "1." numbers it. Used where an author numbers only a
    // sub-list inside the box (e.g. Activity 3's four grouping blanks numbered 1–4, with the
    // surrounding "Imagine…"/"Present…" instructions left as plain sentences).
    // italic: true — set the whole box in italics like the book's other exercises (a box
    // whose scenario or questions arrived in roman, wholly or in patches)
    // (`italic: false` sets a box roman, like the book's assessments)
    if (fx.italic !== undefined) for (const p of parts) for (const s of p.qseg || []) if (!s.m && typeof s.t === "string") s.it = !!fx.italic;
    // romanToLetters: true — sub-parts numbered i. ii. iii. take the book's a) b) c)
    // instead (same depth), for a box the writer numbered differently from the rest
    if (fx.romanToLetters) {
      const R = { "i.": "a)", "ii.": "b)", "iii.": "c)", "iv.": "d)", "v.": "e)", "vi.": "f)" };
      for (const p of parts) if (R[p.marker]) p.marker = R[p.marker];
    }
    if (Array.isArray(fx.markers)) {
      parts.forEach((p, idx) => {
        if (idx >= fx.markers.length) return;
        const mk = fx.markers[idx];
        if (mk === null) return;      // null leaves this part exactly as-is (skip it)
        // "lead": the part is the exercise's scenario, numbered as question 1 by mistake —
        // make it the plain lead-in line every other exercise opens with (flush, unnumbered)
        if (mk === "lead") { p.kind = "lead"; p.marker = ""; p.depth = 0; return; }
        p.marker = mk; p.depth = 0;
        // a non-empty marker must render as a numbered item: promote a bare "lead" line
        // (e.g. an answer sequence the import left un-numbered) to a proper question part.
        if (mk && p.kind === "lead") { p.kind = "q"; p.a = p.a || ""; p.aseg = p.aseg || []; }
      });
    }
    // addParts: [{ text, marker?, depth?, at?, keep? }] — insert answer lines the manuscript
    // never carried. A proofreader who finds a question whose answer key is simply
    // missing writes the answer out in their note; until now there was no way to get it
    // into the box, because every other primitive can only rewrite parts that already
    // exist. Appended at the end of the box by default, or spliced in at index `at`.
    // Runs AFTER `markers`, whose indices refer to the original part list. `text` takes
    // the usual **bold**/*italic*/$math$ markup, and a trailing mark ("[2]") is
    // right-aligned by the normal mark handling, so write it with ordinary spaces.
    for (const ap of fx.addParts || []) {
      const part = {
        kind: "q", marker: ap.marker || "", depth: ap.depth != null ? ap.depth : 0,
        q: String(ap.text || ""), qseg: mkSegs(String(ap.text || "")),
        a: "", aseg: [],
        // keep: true binds this line to the next (keepWithNext runs before addParts)
        ...(ap.keep ? { keepNext: true } : {}),
      };
      if (ap.at != null && ap.at >= 0 && ap.at <= parts.length) parts.splice(ap.at, 0, part);
      else parts.push(part);
    }
  }
  // imageToText: { "image20.png": "15° × 111 km = 1665 km" } — replace a single
  // embedded picture with plain typeset text, matched by the ORIGINAL media filename
  // (as it was in the .docx, e.g. "image20.png" — not the "imp_"-prefixed name blocks
  // carry internally after import). For manuscripts that pasted a screenshot of an
  // equation editor instead of typing the equation: the screenshot bakes in ClearType
  // subpixel fringing that reads fine on screen but shows a visible red/cyan halo once
  // enlarged for print, and the source pixels are usually far too small (a single
  // text-line's worth) to enlarge without visible blur. Handles both a standalone
  // image block and one image "part" inside an exercise's answer.
  // Both imageToText and imageToTable find the picture the same way, so they share one
  // walk: the media file appears either as a standalone image block or as an image
  // "part" inside an exercise's answer, and `make` says what to put in its place.
  // EVERY placement of the picture is replaced, not just the first: a manuscript that
  // uses one equation screenshot twice means the same equation both times, and leaving
  // the second as a picture is exactly the "same element looking different" defect.
  //
  // A picture may also be one of SEVERAL in an image row (the importer pairs pictures
  // that sat side by side into a single `imagerow`). Replacing the whole row would throw
  // away the sibling — on the Geography Form 2 Learner's Book that would have deleted the
  // grid-squares diagram along with the formula beside it. So the row is split instead:
  // the replacement goes where the picture was, and the row keeps whatever is left. A
  // caption belongs to the row as a whole, so if the replaced picture was carrying it, it
  // passes to a surviving picture rather than vanishing and renumbering every later figure.
  const replaceImageBlock = (mediaName, make, what) => {
    const want = "imp_" + mediaName;
    let hits = 0;
    const walk = (arr) => {
      for (let i = 0; i < arr.length; i++) {
        const b = arr[i];
        if (!b || typeof b !== "object") continue;
        if (b.t === "image" && b.file === want) { arr[i] = make("block"); hits++; continue; }
        if (b.kind === "image" && Array.isArray(b.images) && b.images.some((im) => im.file === want)) {
          arr[i] = make("part"); hits++; continue;
        }
        if ((b.t === "img" || b.t === "imagerow") && Array.isArray(b.images)) {
          const k = b.images.findIndex((im) => im.file === want);
          if (k >= 0) {
            if (b.images.length === 1) { arr[i] = make("block"); hits++; continue; }
            const [gone] = b.images.splice(k, 1);
            if (gone && gone.caption) {
              const keep = b.images.find((im) => !im.caption);
              if (keep) keep.caption = gone.caption;
            }
            // Before the row if it led, after it otherwise — the reading order the
            // side-by-side row had is the order the page should keep.
            const at = k === 0 ? i : i + 1;
            arr.splice(at, 0, make("block"));
            hits++;
            if (at <= i) i++;               // the row moved down by one
            continue;
          }
        }
        for (const key of Object.keys(b)) if (Array.isArray(b[key])) walk(b[key]);
      }
    };
    walk(blocks);
    if (!hits) console.warn(`!  ${what} not matched:`, mediaName);
  };
  for (const [mediaName, text] of Object.entries(ov.imageToText || {})) {
    replaceImageBlock(mediaName, (where) => (where === "part"
      ? { kind: "lead", q: text, qseg: mkSegs(text), indent: true }
      : { t: "para", segs: mkSegs(text) }), "imageToText");
  }
  // imageToTable: { "image23.png": [["Broad Topic", "Example"], ["Farming", "…"]] } —
  // the same idea for a picture that is really a TABLE. Authors paste a screenshot of a
  // Word table often enough that it is worth a key of its own: as a picture it can never
  // pick up the house header band, its rules and type do not match the real tables on the
  // pages around it, and it is frozen at whatever resolution the screenshot had (the
  // Geography Form 2 Learner's Book carried two at 115 and 120 DPI). Typeset as a real
  // table it is vector-sharp, matches its siblings, and reflows like any other table.
  // Pass the rows directly, or `{ rows, noHeader }` where the picture had no header row.
  for (const [mediaName, spec] of Object.entries(ov.imageToTable || {})) {
    const src = Array.isArray(spec) ? spec : (spec && spec.rows) || [];
    if (!src.length) { console.warn("!  imageToTable has no rows:", mediaName); continue; }
    // Only a cell that actually carries markup gets `segs` — a cell with segs is never
    // styled as a coloured header (see toTable), so giving every cell one would quietly
    // cost the table its header band.
    const mkCell = (c) => {
      const text = String(c);
      const cell = { text, imgs: [] };
      if (/\*\*[^*]+\*\*|\*[^*]+\*|\$[^$]+\$/.test(text)) cell.segs = mkSegs(text);
      return cell;
    };
    const noHeader = !Array.isArray(spec) && !!spec.noHeader;
    // `sheet: true` draws the table as a spreadsheet (column letters, row numbers;
    // template sheetgrid()) — for a pasted SCREENSHOT of a spreadsheet, so it matches the
    // spreadsheet grids the engine already draws in the same book instead of printing as
    // a blurred 100 DPI picture beside them (ICT Form 2 TG, Exercises 8 and 12).
    const sheet = !Array.isArray(spec) && !!spec.sheet;
    // Built fresh per placement: the same picture can appear more than once, and two
    // blocks sharing one rows array would have later passes edit both at once. Inside an
    // exercise the picture is a PART, which takes the part form of a table.
    replaceImageBlock(mediaName, (where) => (where === "part"
      ? { kind: "table", rows: src.map((r) => r.map(mkCell)), ...(sheet ? { sheet } : {}) }
      : { t: "table", rows: src.map((r) => r.map(mkCell)), noHeader, ...(sheet ? { sheet } : {}) }), "imageToTable");
  }
  // remove: ["substring", …] — delete any block whose text contains the substring
  // (e.g. trimming a paragraph so a front-matter section fits on one page).
  for (const sub of ov.remove || []) {
    for (let i = blocks.length - 1; i >= 0; i--) {
      if (blockPlain(blocks[i]).includes(sub)) blocks.splice(i, 1);
    }
  }
  // removeWhereNext: [{ find, next }] — delete the FIRST block containing `find`, but
  // only when the block immediately after it contains `next`. Disambiguates one of
  // several identical lines by its following context (e.g. a redundant "Learners should
  // be able to:" that sits right before a specific answer, leaving the legitimate twins
  // elsewhere untouched). Tree-aware (matches inside activity/exercise bodies).
  for (const rw of ov.removeWhereNext || []) {
    let done = false;
    const walk = (arr) => {
      for (let i = 0; i < arr.length && !done; i++) {
        const b = arr[i]; if (!b || typeof b !== "object") continue;
        if (blockPlain(b).includes(rw.find) && arr[i + 1] && blockPlain(arr[i + 1]).includes(rw.next)) {
          arr.splice(i, 1); done = true; return;
        }
        for (const key of Object.keys(b)) {
          if (Array.isArray(b[key]) && b[key].some((x) => x && typeof x === "object" && (x.segs || x.qseg || x.body || x.parts || typeof x.text === "string"))) { walk(b[key]); if (done) return; }
        }
      }
    };
    walk(blocks);
    if (!done) console.warn("!  removeWhereNext not matched:", rw.find);
  }
  // A block list nested inside another block — an activity's or exercise's body.
  // removeRange falls back to these when its `from` anchor is not a top-level block,
  // so a run of lines the importer absorbed INTO a box can be taken out without
  // disturbing the box. What counts as a body is the same test removeWhereNext uses:
  // an array whose members are themselves blocks.
  const nestedFind = (arr, needle) => {
    for (const b of arr) {
      if (!b || typeof b !== "object") continue;
      for (const key of Object.keys(b)) {
        const kid = b[key];
        if (!Array.isArray(kid) || !kid.some((x) => x && typeof x === "object" && (x.segs || x.body || x.parts || typeof x.text === "string"))) continue;
        const i = kid.findIndex((x) => blockPlain(x).includes(needle));
        if (i >= 0) return { arr: kid, i };
        const deeper = nestedFind(kid, needle);
        if (deeper) return deeper;
      }
    }
    return null;
  };
  // removeRange: [{ from, to?, after? }] — delete a contiguous run of blocks, from the
  // first block containing `from` up to (but NOT including) the next block containing
  // `to`. Use when the two anchors share text a plain `remove` can't tell apart (e.g. a
  // duplicated/mislabelled sub-topic heading that must go while its twin stays).
  // Optional `after`: only start searching for `from` AFTER the block containing this
  // text — needed when `from` itself repeats book-wide (e.g. a duplicated lesson whose
  // heading "LISTENING AND SPEAKING: LESSON 1" is not unique) so the removal targets
  // the intended occurrence rather than the first one in the book. `after` narrows the
  // nested scan too, which is what a run duplicated INSIDE a box needs: an activity
  // whose prologue repeats the previous activity verbatim cannot be reached otherwise,
  // because nestedFind returns the first match in the book and the duplicate is by
  // definition identical to the copy standing before it (Grade 1 CTS Teacher’s Guide,
  // Topic 1.1, where the playground activity was pasted in under a second copy of the
  // specialised-rooms heading and its whole sixteen-line prologue).
  //
  // `to` may be omitted, which means "through the last block of the list `from` is in".
  // That is the shape trailing matter inside a box has: there is no following sibling
  // to anchor against. Omitting `to` on a TOP-LEVEL match would delete the rest of the
  // book, so it is refused rather than obeyed.
  //
  // The Religious Education Form 2 Learner's Book needed both halves at once. LEARNING
  // ACTIVITY 18 is the one activity its writer drew no border around, so the box ran on
  // past the instruction and swallowed his planning scaffold — bare scripture
  // references, a Discussion Task repeating the instruction six lines above it, and the
  // unfinished note "Also add appropriate proverbs …" — twenty-one lines the finished
  // prose underneath already says in full.
  for (const rr of ov.removeRange || []) {
    let base = 0;
    if (rr.after) {
      const a = blocks.findIndex((b) => blockPlain(b).includes(rr.after));
      if (a < 0) { console.warn("!  removeRange 'after' not matched:", rr.after); continue; }
      base = a + 1;
    }
    let arr = blocks;
    let nested = false;
    let start = blocks.findIndex((b, i) => i >= base && blockPlain(b).includes(rr.from));
    if (start < 0) {
      // Slicing keeps the same block OBJECTS, so the nested array nestedFind returns is
      // still the real one in the tree and splicing it below edits the document.
      const found = nestedFind(base ? blocks.slice(base) : blocks, rr.from);
      if (found) { arr = found.arr; start = found.i; nested = true; }
    }
    if (start < 0) { console.warn("!  removeRange start not matched:", rr.from); continue; }
    let end;
    if (rr.to == null) {
      if (!nested) { console.warn("!  removeRange without a 'to' would delete the rest of the book:", rr.from); continue; }
      end = arr.length;
    } else {
      end = arr.findIndex((b, i) => i > start && blockPlain(b).includes(rr.to));
      if (end < 0) { console.warn("!  removeRange end not matched:", rr.to); continue; }
    }
    arr.splice(start, end - start);
  }
  // moveBefore: [{ find, before }] — lift the block whose text contains `find` and
  // re-insert it immediately before the block whose text contains `before`. Used to
  // reorder items the author wants resequenced (e.g. putting the AUTHORS bios into
  // alphabetical order) without retyping the paragraph and risking a transcription
  // error. `find`/`before` also match an IMAGE block by its filename (e.g. "imp_image4"),
  // so a floating image the importer anchored out of reading order — placed before its
  // activity instead of after it, next to its caption — can be moved back to the
  // manuscript's visual order. Anchors are matched against the CURRENT order, so list
  // moves front-to-back.
  // (an exercise box is also found by the wording of its scenario/questions: its own
  // plain text is only its heading, "EXERCISE 1", which every topic repeats)
  const mbMatch = (b, needle) => blockPlain(b).includes(needle) || (b.t === "image" && (b.file || "").includes(needle))
    || (Array.isArray(b.parts) && b.parts.some((p) => typeof p.q === "string" && p.q.includes(needle)));
  for (const mv of ov.moveBefore || []) {
    // `near`: disambiguate a `find` that recurs throughout the book (e.g. a generic
    // "Reading Passage" heading repeated every lesson) — locate the UNIQUE `near` text
    // first, then scan backward from it (up to 10 blocks) for the nearest `find` match.
    let from;
    if (mv.near) {
      const na = blocks.findIndex((b) => mbMatch(b, mv.near));
      from = -1;
      if (na >= 0) for (let k = na; k >= 0 && k >= na - 10; k--) if (mbMatch(blocks[k], mv.find)) { from = k; break; }
    } else {
      from = blocks.findIndex((b) => mbMatch(b, mv.find));
    }
    if (from < 0) { console.warn("!  moveBefore source not matched:", mv.near ? `${mv.find} near ${mv.near}` : mv.find); continue; }
    const [blk] = blocks.splice(from, 1);
    let to = blocks.findIndex((b) => mbMatch(b, mv.before));
    if (to < 0) { console.warn("!  moveBefore target not matched:", mv.before); blocks.splice(from, 0, blk); continue; }
    blocks.splice(to, 0, blk);
  }
  // moveSectionBefore: [{ find, before, until? }] — like moveBefore, but lifts a WHOLE
  // SECTION (the heading whose text contains `find`, plus every block after it up to —
  // but not including — the NEXT heading) and re-inserts the whole span immediately
  // before the block whose text contains `before`. Use to reorder a front/back-matter
  // SECTION (e.g. "LIST OF FIGURES" plus its loentry list) rather than just its heading
  // line. `until` overrides the automatic "next heading" end boundary with an explicit
  // one — needed when the section swallows a SUB-heading (e.g. an insertText-added "LIST
  // OF TABLES" sub-list) that must move together with it rather than ending the span.
  const isHeadingLike = (b) => /^h[123]$/.test(b.t) || b.t === "head" || b.t === "label";
  // A manuscript sometimes bolds a WHOLE acronym/glossary entry line by mistake ("ABCD:
  // Anthropometric, …"), which imports as its own heading-like block — reformatAcronyms
  // fixes that later, but at THIS point (applyOverrides runs first) it still looks like a
  // heading and would wrongly end the section scan one line early. Recognise the same
  // "SHORT-TOKEN: meaning" shape here so such an entry is treated as section CONTENT.
  const ENTRY_RE = /^[A-Za-z][A-Za-z0-9./]{0,9}:\s*\S/;
  const isBoundary = (b) => isHeadingLike(b) && !ENTRY_RE.test(blockPlain(b).trim());
  for (const mv of ov.moveSectionBefore || []) {
    const start = blocks.findIndex((b) => isHeadingLike(b) && blockPlain(b).includes(mv.find));
    if (start < 0) { console.warn("!  moveSectionBefore source not matched:", mv.find); continue; }
    let end = mv.until
      ? blocks.findIndex((b, i) => i > start && isHeadingLike(b) && blockPlain(b).includes(mv.until))
      : blocks.findIndex((b, i) => i > start && isBoundary(b));
    if (end < 0) end = blocks.length;
    const span = blocks.splice(start, end - start);
    let to = blocks.findIndex((b) => isHeadingLike(b) && blockPlain(b).includes(mv.before));
    if (to < 0) { console.warn("!  moveSectionBefore target not matched:", mv.before); blocks.splice(start, 0, ...span); continue; }
    blocks.splice(to, 0, ...span);
  }
  // tocBefore: "HEADING" — put the contents page directly before that heading. The
  // generated contents goes where the manuscript had its own, or before the first
  // Heading 1 the importer saw; a book whose Authors and Preface were Heading 2 got it
  // after them, and moveSectionBefore cannot fix that, because the contents is not a
  // heading and travels inside the section above it. House order is imprint -> contents
  // -> Authors -> Foreword -> Preface (Literature in English Form 5 LB: "AUTHORS").
  if (ov.tocBefore) {
    const ti = blocks.findIndex((b) => b.t === "toc");
    const hi = blocks.findIndex((b) => isHeadingLike(b) && blockPlain(b).trim() === ov.tocBefore);
    if (ti < 0 || hi < 0) console.warn("!  tocBefore not matched:", ov.tocBefore);
    else { const [toc] = blocks.splice(ti, 1); blocks.splice(hi > ti ? hi - 1 : hi, 0, toc); }
  }
  // tables: [{ match, columns?, rows: [[c, c], …] }] — replace a table the writer
  // built badly (e.g. a matching table with every term lumped in one cell) with a
  // clean grid. Searches top-level blocks AND box/activity bodies and exercise/
  // assessment parts (where reference tables live).
  for (const t of ov.tables || []) {
    const richRows = [];
    // A cell is plain text, or `{ text, segs }` to keep bold/italic runs.
    const cell = (c) => (c && typeof c === "object" ? { imgs: [], ...c } : { text: c, imgs: [] });
    if (t.columns) richRows.push(t.columns.map(cell));
    for (const row of t.rows) richRows.push(row.map(cell));
    if (!replaceTableRows(blocks, t.match, richRows)) console.warn("!  table override not matched:", t.match);
  }
  // replaceSection: [{ heading, until?, rename?, items: [...] }] — swap the whole body
  // of a section (from the heading down to, but NOT including, the next section) for
  // author-supplied replacement content. `heading`/`until` match a heading-like block by
  // case-insensitive prefix; omit `until` for the LAST section (runs to end of document).
  // `rename` retitles the heading in place. Each `items` entry is a markup string
  // (**bold**, *italic*, $math$) rendered as a body paragraph, or "## text" for a bold
  // sub-heading. `gap` (a length, e.g. "0.9em") adds vertical space BETWEEN items — for
  // a reference list where each entry should be separated by a blank line. Runs BEFORE
  // reformatAcronyms/formatGlossary, so plain "Term – meaning" lines dropped into an
  // ACRONYMS/GLOSSARY section are auto-formatted to house style; give References their
  // italics explicitly (nothing reformats them).
  const isHeadBlk = (b) => /^h[123]$/.test(b.t) || b.t === "head" || b.t === "label"
    || (b.t === "h1" && /^(UNIT|TOPIC|CHAPTER|CHIBALU|CIPATI)\b/i.test(b.text || ""));
  for (const rs of ov.replaceSection || []) {
    const pref = (s) => (s || "").trim().toUpperCase();
    const h = blocks.findIndex((b) => isHeadBlk(b) && pref(blockPlain(b)).startsWith(pref(rs.heading)));
    if (h < 0) { console.warn("!  replaceSection heading not matched:", rs.heading); continue; }
    let e;
    if (rs.until) {
      e = blocks.findIndex((b, i) => i > h && pref(blockPlain(b)).startsWith(pref(rs.until)));
      if (e < 0) { console.warn("!  replaceSection 'until' not matched, skipping:", rs.until); continue; }
    } else {
      e = blocks.findIndex((b, i) => i > h && isHeadBlk(b));
      if (e < 0) e = blocks.length;
    }
    if (rs.rename) setBlockText(blocks[h], rs.rename);
    const nb = [];
    (rs.items || []).forEach((it, idx) => {
      if (rs.gap && idx > 0) nb.push({ t: "vspace", h: rs.gap });
      nb.push(typeof it === "string" && it.startsWith("## ")
        ? { t: "head", text: it.slice(3), black: true }
        : { t: "para", segs: mkSegs(String(it)) });
    });
    blocks.splice(h + 1, e - (h + 1), ...nb);
  }
}
// Find a table (top-level, inside a box/activity body, or as an exercise/
// assessment part) whose current content contains `match`, and replace its rows.
function replaceTableRows(blocks, match, rows) {
  const hit = (tb) => tb && JSON.stringify(tb.rows || tb).includes(match);
  for (const b of blocks) {
    if (b.t === "table" && hit(b)) { b.rows = rows; return true; }
    for (const sub of b.body || []) if (sub.t === "table" && hit(sub)) { sub.rows = rows; return true; }
    for (const p of b.parts || []) if (p.kind === "table" && JSON.stringify(p.rows).includes(match)) { p.rows = rows; return true; }
  }
  return false;
}

// "Phd" for the academic title is a recurring manuscript typo (the author capitalises
// only the first letter, as if it were an ordinary word) seen across unrelated books,
// not a one-off — normalise it everywhere, in every run of every text-bearing block,
// rather than patching it per book via an override. Word-bounded so it can't touch a
// legitimate word that merely contains "phd" as a substring (there isn't one, but the
// boundary costs nothing and documents the intent).
function fixPhdCapitalisation(blocks) {
  for (const b of allTextBlocks(blocks)) {
    const k = segKey(b);
    if (k) { for (const s of b[k]) if (typeof s.t === "string" && /\bPhd\b/.test(s.t)) s.t = s.t.replace(/\bPhd\b/g, "PhD"); }
    else if (typeof b.text === "string" && /\bPhd\b/.test(b.text)) b.text = b.text.replace(/\bPhd\b/g, "PhD");
  }
}
// A superscript run inside a HEADING ("mid-20th Century" with a raised "th") is
// imported, like any super/subscript, as an inline math script `""^("th")`. Headings
// are set from their plain text, so that markup printed literally — the Literature in
// English Form 5 LB titled Unit 9 'AFRICAN LITERATURE ... (mid to 20""^("th") Century)'
// on the page, in the contents and in every running header. A heading cannot carry a
// raised mark anyway, so the script goes back to its own letters ("20th"). Body text
// keeps its true super/subscripts (exponents, chemical formulas).
const SCRIPT_MARKUP = /""[\^_]\("((?:[^"\\]|\\.)*)"\)/g;
function plainHeadingScripts(blocks) {
  const unq = (s) => s.replace(SCRIPT_MARKUP, (_, x) => x.replace(/\\(.)/g, "$1"));
  for (const b of blocks) {
    if (!b || !/^(h[123]|head|label)$/.test(b.t)) continue;
    if (typeof b.text === "string" && b.text.includes('""')) b.text = unq(b.text);
    for (const k of ["segs", "s"]) {
      if (!Array.isArray(b[k])) continue;
      for (const s of b[k]) if (s && s.m && typeof s.t === "string" && SCRIPT_MARKUP.test(s.t)) {
        SCRIPT_MARKUP.lastIndex = 0;
        s.t = unq(s.t); delete s.m; delete s.display;
      }
      SCRIPT_MARKUP.lastIndex = 0;
    }
  }
}
// "Acappella"/"acappella" (run together as one word) is a recurring spelling slip for
// "a cappella" — a genuine two-word term, not book-specific vocabulary — so normalise
// it everywhere the same way as the PhD fix above, rather than as a per-book override.
function fixACappellaSpacing(blocks) {
  const fix = (t) => t.replace(/\bAcappella\b/g, "A cappella").replace(/\bacappella\b/g, "a cappella");
  // A run that IS an MCQ option letter on its own ("A. ", "B) ", …) sitting right
  // before "Acappella" means the word itself is one lettered option in a list
  // whose siblings (Choir, Duet, Trio, …) are each a single word — splitting only
  // this one into two breaks that parallelism and reads as a doubled "A. A
  // cappella". Leave the option text alone in that one case; every other
  // occurrence (prose, glossary) still gets the correct two-word spelling.
  const isOptionMarker = (s) => typeof s === "string" && /^\n?\(?[A-Da-d][.)]\s*$/.test(s);
  for (const b of allTextBlocks(blocks)) {
    const k = segKey(b);
    if (k) {
      b[k].forEach((s, i) => {
        if (typeof s.t !== "string" || !/acappella/i.test(s.t)) return;
        if (isOptionMarker(i > 0 ? b[k][i - 1].t : null)) return;
        s.t = fix(s.t);
      });
    }
    else if (typeof b.text === "string" && /acappella/i.test(b.text)) b.text = fix(b.text);
  }
}
// In an ACRONYMS section, manuscripts align "ABBR    Full Word" with spaces/tabs.
// Render them as "ABBR: Full Word" (bold abbreviation, colon, then the full form).
// A figure caption's LABEL ("Fig. 4:", "Fig 2:", "Fig.9:", "Figure 1:") is the same
// element on every picture in a book, and manuscripts type it several ways in one
// book — the RE Form 2 Learner's Book uses five shapes across its sixteen figures
// ("Fig 1.", "Fig 2:", "Fig. 4:", "Fig. 6.", "Fig.9:"), and the Grade 6 Science books
// four across eighty-three. House style is that the same element looks the same
// everywhere, so every label is rewritten to the shape that book already uses most.
//
// The DOMINANT shape is used rather than one fixed house form because books differ
// legitimately and deliberately: ICT and Technology Studies write "Figure 1:", the
// Geography and Science books write "Fig 1:". Both are correct; what is wrong is a
// book disagreeing with itself. Only the label is touched — never the description,
// the number, or a caption that carries no label at all.
const CAP_LABEL = /^(\s*)(figure|fig|table|tbl)(\.?)(\s*)(\d+)(\s*)([:.–—-]?)(\s*)/i;
function normaliseCaptionLabels(blocks) {
  const caps = [];            // every caption that carries a label, with a setter
  const walk = (arr) => {
    for (const b of arr || []) {
      if (!b || typeof b !== "object") continue;
      if (b.t === "figcaption" && typeof b.text === "string") caps.push([b.text, (v) => { b.text = v; }]);
      if ((b.t === "image" || b.t === "img") && typeof b.caption === "string") caps.push([b.caption, (v) => { b.caption = v; }]);
      if (b.t === "imagerow") for (const im of b.images || []) {
        if (typeof im.caption === "string") caps.push([im.caption, (v) => { im.caption = v; }]);
      }
      for (const k of ["body", "parts", "items", "blocks"]) if (Array.isArray(b[k])) walk(b[k]);
    }
  };
  walk(blocks);

  // Tally the shapes actually in use. A shape is the label's spelling and spacing with
  // the number itself removed, so "Fig. 4:" and "Fig. 11:" count as one shape.
  const seen = new Map();     // shape -> { n, first, parts }
  for (const [text] of caps) {
    const m = text.match(CAP_LABEL);
    if (!m) continue;
    const shape = [m[2].toLowerCase(), m[3], m[4] ? " " : "", m[6] ? " " : "", m[7]].join("|");
    const rec = seen.get(shape) || { n: 0, first: caps.length, parts: m };
    rec.n++;
    if (!seen.has(shape)) rec.first = seen.size;
    seen.set(shape, rec);
  }
  if (seen.size < 2) { normaliseCaptionText(caps); return; }  // one shape, or no labels — the text still needs reconciling

  // Most used wins; a tie goes to whichever appeared first, so the result is stable.
  const [, best] = [...seen.entries()].sort((a, b) => (b[1].n - a[1].n) || (a[1].first - b[1].first))[0];
  const w = best.parts;
  const word = w[2], dot = w[3], gap = w[4] ? " " : "", pad = w[6] ? " " : "", sep = w[7];
  // Keep each caption's own capitalisation of the word ("Fig"/"fig") rather than
  // forcing the winner's, so a lower-case caption is not shouted mid-sentence.
  let changed = 0;
  for (const [text, set] of caps) {
    const m = text.match(CAP_LABEL);
    if (!m) continue;
    const keepCase = /^[A-Z]/.test(m[2]) ? word.charAt(0).toUpperCase() + word.slice(1) : word;
    const rebuilt = m[1] + keepCase + dot + gap + m[5] + pad + sep + (m[8] || " ");
    const next = rebuilt + text.slice(m[0].length);
    if (next !== text) { set(next); changed++; }
  }
  if (changed) console.log(`   caption labels: ${changed} normalised to "${word}${dot}${gap}N${pad}${sep}"`);
  normaliseCaptionText(caps);
}
// The DESCRIPTION after the label is the same element on every picture too, and the
// same argument applies to it as to the label itself: what is wrong is a book
// disagreeing with itself. The Food and Nutrition Form 2 Learner's Book begins eight of
// its thirty-two figure captions with a lower-case word ("Figure 25: picture
// illustration of sauces") and the other twenty-four with a capital, and ends two of
// them with a full stop and thirty without — so the reader meets the same line styled
// four different ways, in the body and again in the LIST OF FIGURES.
//
// Two rules, and only these two. The opening letter is simply capitalised: a caption
// begins a line of its own, so a lower-case opening is never a deliberate choice. The
// terminator follows the book's OWN majority the way the label shape does, and only
// when that majority is decisive (at least two-thirds), so a book that genuinely writes
// sentence captions keeps its full stops and one that writes fragments keeps them off.
// A stop after an abbreviation ("… etc.", "… Ltd.") is left alone, and so is a caption
// whose description holds a "." anywhere but the end — that one is prose, not a label.
function normaliseCaptionText(caps) {
  const split = (text) => {
    const m = text.match(CAP_LABEL);
    return m ? [m[0], text.slice(m[0].length)] : ["", text];
  };
  let withStop = 0, withoutStop = 0;
  for (const [text] of caps) {
    const d = split(text)[1].trim();
    if (!d || /\.\s*$/.test(d) === false) { if (d) withoutStop++; continue; }
    if (/\b([A-Z][a-z]{0,3}|etc|no|vol|ed)\.\s*$/.test(d)) continue;   // an abbreviation, not a terminator
    withStop++;
  }
  const total = withStop + withoutStop;
  const dropStops = total >= 6 && withoutStop / total >= 2 / 3;
  const addStops = total >= 6 && withStop / total >= 2 / 3;
  let capped = 0, stopped = 0;
  for (const [text, set] of caps) {
    const [label, rest] = split(text);
    let d = rest;
    const lead = (d.match(/^\s*/) || [""])[0];
    let body = d.slice(lead.length);
    if (/^[a-z]/.test(body)) { body = body.charAt(0).toUpperCase() + body.slice(1); capped++; }
    const isAbbrev = /\b([A-Z][a-z]{0,3}|etc|no|vol|ed)\.\s*$/.test(body.trim());
    if (dropStops && !isAbbrev && /[^.]\.\s*$/.test(body) && (body.match(/\./g) || []).length === 1) {
      body = body.replace(/\.(\s*)$/, "$1"); stopped++;
    } else if (addStops && !isAbbrev && body.trim() && !/[.!?]\s*$/.test(body)) {
      body = body.replace(/(\s*)$/, ".$1"); stopped++;
    }
    const next = label + lead + body;
    if (next !== text) set(next);
  }
  if (capped || stopped) {
    const bits = [];
    if (capped) bits.push(`${capped} given a capital opening`);
    if (stopped) bits.push(`${stopped} brought to the book's own ${dropStops ? "no-full-stop" : "full-stop"} ending`);
    console.log(`   caption text: ${bits.join(", ")}`);
  }
}
function reformatAcronyms(blocks) {
  // The ACRONYMS heading can arrive as any heading-like block (h1/h2/head/label)
  // depending on how the manuscript styled it — and it may only be promoted to
  // h1 later — so toggle on ANY heading whose text is "ACRONYMS" or "LIST OF
  // ACRONYMS", and off at the next (non-entry) heading. (Order-independent: works
  // whenever this runs.)
  const isHeadingBlk = (b) => /^h[123]$/.test(b.t) || b.t === "head" || b.t === "label";
  const cleanMeaning = (s) => String(s || "").replace(/^[\s:–—-]+/, "").trim();
  // A manuscript sometimes bolds an ENTIRE acronym line by mistake ("ABCD: Anthropometric,
  // Biochemical, Clinical and Dietary Assessment") instead of just the abbreviation — that
  // imports as its own `head`/`label` block (all-bold text reads as a heading), not the
  // `para` every correctly-typed sibling entry becomes. Recognise a heading-like block
  // whose text is "SHORT-TOKEN: meaning" as an acronym ENTRY while inside the list — not a
  // new section — so it still gets split into a bold abbreviation + plain meaning below.
  const ENTRY_RE = /^[A-Za-z][A-Za-z0-9./]{0,9}:\s*\S/;
  // A manuscript often types the whole list as ONE paragraph with manual line breaks
  // (Shift+Enter) between the entries instead of a paragraph each. The formatter below
  // works a paragraph at a time, so only the FIRST entry of such a paragraph was ever
  // reformatted: the RE Form 2 Learner's Book printed "BALIS: Bachelor's in Library and
  // Information Science…" in house format and then "CBC – Competence-Based Curriculum",
  // "CSHZ – Cheshire Homes Society of Zambia" and nine more keeping the writer's dash —
  // the same element set two ways down one page. Split on those breaks first so every
  // entry is its own paragraph and the formatter reaches all of them.
  const splitOnBreaks = (segs) => {
    const groups = [[]];
    for (const s of segs) {
      if (typeof s.t !== "string" || !s.t.includes("\n")) { groups[groups.length - 1].push(s); continue; }
      s.t.split("\n").forEach((piece, i) => {
        if (i > 0) groups.push([]);
        if (piece !== "") groups[groups.length - 1].push({ ...s, t: piece });
      });
    }
    return groups.filter((g) => g.map((s) => s.t).join("").trim());
  };
  {
    let inList = false;
    for (let i = 0; i < blocks.length; i++) {
      const b = blocks[i];
      const entryish = inList && isHeadingBlk(b) && ENTRY_RE.test((b.text || "").trim());
      if (isHeadingBlk(b) && !entryish) { inList = /^(LIST OF )?ACRONYMS\b/i.test((b.text || "").trim()); continue; }
      if (!inList || b.t !== "para" || !(b.segs && b.segs.length)) continue;
      if (!b.segs.some((s) => typeof s.t === "string" && s.t.includes("\n"))) continue;
      const groups = splitOnBreaks(b.segs);
      if (groups.length < 2) continue;
      blocks.splice(i, 1, ...groups.map((g) => ({ t: "para", segs: g })));
      i += groups.length - 1;
    }
  }
  let inAcronyms = false;
  for (const b of blocks) {
    const asEntry = inAcronyms && isHeadingBlk(b) && ENTRY_RE.test((b.text || "").trim());
    if (isHeadingBlk(b) && !asEntry) { inAcronyms = /^(LIST OF )?ACRONYMS\b/i.test((b.text || "").trim()); continue; }
    if (asEntry) {
      // fold the whole-bold heading down to a plain paragraph so the split logic below
      // can re-bold just the abbreviation, matching its correctly-typed siblings.
      b.t = "para"; b.segs = [{ t: (b.text || "").trim(), b: false, it: false, c: null }];
      delete b.text; delete b.marker;
    }
    if (!inAcronyms || b.t !== "para" || !(b.segs && b.segs.length)) continue;
    const segs = b.segs;
    // House format "ABBR- Full form" / "ABBR-Full form" (a hyphen between the
    // abbreviation and its meaning) — split on the FIRST hyphen and render
    // "ABBR: Full form". The abbreviation is a short token (letters/dots) with no
    // spaces, e.g. BA, GIS, H.E., PhD, V.I., ZEPH.
    const full = segs.map((s) => s.t).join("").trim();
    // …but only when the hyphen really IS the separator. An abbreviation may contain a
    // hyphen of its own ("BA-Primary – Bachelor of Arts – Primary Education"), and this
    // rule then split it at that internal hyphen and printed "BA: Primary – Bachelor of
    // Arts – Primary Education". A spaced EN/EM dash in the line is the separator the
    // writer actually used, so leave those to the run-based path below, which takes the
    // whole leading run as the abbreviation and lets cleanMeaning() drop the dash.
    const dashSeparated = /\s[–—]\s/.test(full);
    const hy = dashSeparated ? null : full.match(/^([A-Za-z][A-Za-z.]{0,7})\s*-\s*(\S.*)$/);
    if (hy && !/\s/.test(hy[1])) {
      b.segs = [
        { t: hy[1].replace(/:+$/, ""), b: true, it: false, c: null },
        { t: ": ", b: false, it: false, c: null },
        { t: cleanMeaning(hy[2]), b: false, it: false, c: null },
      ];
      continue;
    }
    // The abbreviation is the leading run; the meaning follows after a whitespace
    // gap (often its own padding runs). Keep the meaning's original runs so the
    // writer's bold capitals (e.g. **A**ntidiuretic **H**ormone) are preserved.
    // A writer who bolds the dash with the abbreviation ("**HCCI –** Homogeneous…") left it
    // in the leading run, and the house colon was added after it: "HCCI –: …" (Physics
    // Form 2 LB). Strip a trailing dash as well as a colon.
    let abbr = (segs[0].t || "").trim().replace(/[\s:–—-]+$/, "");
    if (!abbr) continue;
    let k = 1;
    while (k < segs.length && segs[k].t.trim() === "") k++;   // skip padding spaces
    let rest = segs.slice(k);
    if (rest.length) rest = [{ ...rest[0], t: cleanMeaning(rest[0].t) }, ...rest.slice(1)];
    // Fallback: abbreviation and meaning shared one run ("ABBR  Full Word").
    if (!rest.length || !rest.map((s) => s.t).join("").trim()) {
      const m = segs.map((s) => s.t).join("").match(/^(\S+)\s+(.+)$/);
      if (!m) continue;
      abbr = m[1].replace(/:+$/, "");
      rest = [{ t: m[2].trim(), b: false, it: false, c: null }];
    }
    b.segs = [
      { t: abbr, b: true, it: false, c: null },
      { t: ": ", b: false, it: false, c: null },
      ...rest,
    ];
  }
}

// Some books close EVERY topic with its own glossary and reading list instead of
// collecting them at the back: the RE Form 3 Teacher's Guide ends each of its six
// topics "End-of-Topic Assessment -> Glossary of Terms -> Suggested References". The
// back-matter passes below were written for one glossary and one reference list at the
// end of the book, so they turned the first topic's glossary into a full GLOSSARY OF
// TERMS section with its own page and contents line, and lifted the first reading list
// out of Topic 1 to plant it after that glossary. Told apart by a glossary heading
// standing BEFORE a later topic opener — book-end back matter never has a topic after it.
const TOPIC_OPENER = /^(TOPIC|UNIT|CHAPTER)\b/i;
function backmatterPerTopic(blocks) {
  const txt = (b) => (b.segs ? b.segs.map((s) => s.t).join("") : b.text || "").trim();
  const isH = (b) => /^h[123]$/.test(b.t) || b.t === "head" || b.t === "label";
  let seenGloss = false;
  for (const b of blocks) {
    if (!b) continue;
    if (isH(b) && /^GLOSSARY\b/i.test(txt(b))) seenGloss = true;
    else if (seenGloss && b.t === "h1" && TOPIC_OPENER.test(txt(b))) return true;
  }
  return false;
}

// Within a GLOSSARY section, render each entry as "term" (bold) + ": " +
// meaning (regular) — dropping the manuscript's "Term – meaning" dash and any
// stray bold on the whole line. The separator must be a dash SURROUNDED by
// spaces so hyphenated terms ("Well-being") and definitions ("non-living") stay
// intact.
function formatGlossary(blocks, glossTitle = "GLOSSARY OF TERMS") {
  // One glossary per topic: each stays where the author put it, as a bold sub-head
  // closing its topic, and each is sorted on its own (see backmatterPerTopic).
  const perTopic = backmatterPerTopic(blocks);
  if (perTopic) {
    const groups = [];
    let cur = null;
    const flushTo = () => { cur = { at: [], entries: [], hasDividers: false }; groups.push(cur); };
    const isH = (b) => /^h[123]$/.test(b.t) || b.t === "head" || b.t === "label";
    for (let gi = 0; gi < blocks.length; gi++) {
      const b = blocks[gi];
      const full = (b.segs ? b.segs.map((s) => s.t).join("") : b.text || "").trim();
      if (isH(b) && /^GLOSSARY\b/i.test(full)) { flushTo(); b.t = "head"; b.text = "Glossary of Terms"; b.noPromote = true; delete b.segs; continue; }
      if (!cur) continue;
      if (isH(b) || !(b.t === "para" || b.t === "listitem")) {
        if (isH(b) && /^[A-Z]$/.test(full)) { cur.hasDividers = true; continue; }
        cur = null; continue;
      }
      const m = full.match(/^(.{1,40}?)(?:\s+[–—-]\s+|:\s+)(.+)$/s);
      if (!m) { cur = null; continue; }
      b.t = "para"; delete b.text; delete b.marker;
      b.segs = [
        { t: m[1].trim(), b: true, it: false, c: null },
        { t: ": ", b: false, it: false, c: null },
        { t: m[2].trim().replace(/\s+/g, " "), b: false, it: false, c: null },
      ];
      cur.entries.push(b); cur.at.push(gi);
    }
    for (const g of groups) sortGlossaryRun(blocks, g.entries, g.at, g.hasDividers);
    if (groups.length) console.log(`   glossary: ${groups.length} per-topic glossaries kept with their topics`);
    return;
  }
  const isHead = (b) => /^h[123]$/.test(b.t) || b.t === "head" || b.t === "label";
  const ENTRY = /^(.{1,40}?)(?:\s+[–—-]\s+|:\s+)(.+)$/s;   // "Term – meaning" or "Term: meaning"
  // Render one entry as: term (bold) + ": " + meaning (regular).
  const toEntry = (b, m) => {
    b.t = "para"; delete b.text; delete b.marker;
    b.segs = [
      { t: m[1].trim(), b: true, it: false, c: null },
      { t: ": ", b: false, it: false, c: null },
      { t: m[2].trim().replace(/\s+/g, " "), b: false, it: false, c: null },
    ];
  };
  let inGloss = false;
  const entries = [];
  // Where each entry sits in `blocks`, and whether the glossary groups itself under
  // single-letter dividers — both needed by the alphabetising pass at the end.
  const at = [];
  let hasDividers = false;
  for (let gi = 0; gi < blocks.length; gi++) {
    const b = blocks[gi];
    const full = (b.segs ? b.segs.map((s) => s.t).join("") : b.text || "").trim();
    if (isHead(b)) {
      // The GLOSSARY section can open as any heading style (h1/h2/head/label),
      // depending on how the manuscript styled it and the import variant.
      if (/^GLOSSARY\b/i.test(full)) { inGloss = true; b.t = "h1"; b.text = glossTitle; continue; }
      // A single-letter alphabetical divider ("A", "B", "C"…) inside the glossary
      // is just a section marker — keep it, but don't let it end the glossary.
      if (inGloss && /^[A-Z]$/.test(full)) { hasDividers = true; continue; }
      // Inside the glossary, a heading-styled line that is really an entry
      // ("Activity – A task…") — the manuscript bolded some terms so the importer
      // read them as heads — is converted to a normal entry and the glossary
      // continues. Any OTHER heading (a genuine new section) ends the glossary.
      // A misread bolded term lands as h2/head/label (the "small bold line reads as
      // a heading" heuristic), never a real h1 — so exclude h1 from this coincidental-
      // shape fallback: a genuine top-level section (e.g. a back-matter "… – SAMPLE
      // SCHEME OF WORK" appendix) can easily match the "Term – meaning" shape by pure
      // accident of wording and must never be swallowed as a glossary entry.
      if (inGloss && b.t !== "h1" && ENTRY.test(full) && full.length <= 200) { toEntry(b, full.match(ENTRY)); entries.push(b); at.push(gi); continue; }
      inGloss = false;
      continue;
    }
    if (!inGloss) continue;
    const m = full.match(ENTRY);
    if (m) { toEntry(b, m); entries.push(b); at.push(gi); }
  }
  sortGlossaryRun(blocks, entries, at, hasDividers);
}

function sortGlossaryRun(blocks, entries, at, hasDividers) {
  // A glossary nobody can look a word up in is not a glossary. Authors add terms as they
  // write and the list comes out in the order they thought of them: the Food and Nutrition
  // Form 2 Learner's Book runs Accompaniment, Additive, Baking, Budget … Stock in good
  // alphabetical order for sixteen entries, drops "Contamination" after Stock, and then
  // runs twelve more (Ready-to-eat, Practical planning, Labelling, Garnish, Consistency …)
  // in no order at all. A reader looking for "Garnish" has to read all twenty-nine lines.
  // So the entries are sorted here, by term, case- and accent-insensitively, ignoring a
  // leading article and treating a hyphen as a space so "Ready-to-eat" files under R
  // between "Recipe" and "Sauce" rather than by its punctuation.
  //
  // Two guards, because a wrongly reordered glossary is worse than an unsorted one:
  //  - a glossary that groups its entries under single-letter dividers (A, B, C …) is left
  //    alone. It is already sorted, and moving entries without regrouping them under the
  //    right letter would put words beneath the wrong heading.
  //  - the entries must form ONE unbroken run of blocks. Anything sitting between two of
  //    them (a picture, a note, a table) belongs where the author put it, and sorting
  //    around it would carry entries across it.
  // Already-sorted glossaries come out of this untouched, so it is a no-op for every book
  // whose author kept the list in order.
  if (entries.length >= 3 && !hasDividers
      && at.every((v, k) => k === 0 || v === at[k - 1] + 1)) {
    const termOf = (b) => String((b.segs && b.segs[0] && b.segs[0].t) || "")
      .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
      .toLowerCase().replace(/^(a|an|the)\s+/, "")
      .replace(/[-\u2010-\u2015_/]+/g, " ").replace(/[^a-z0-9 ]+/g, "").replace(/\s+/g, " ").trim();
    const sorted = entries.slice().sort((x, y) => termOf(x).localeCompare(termOf(y), "en"));
    const moved = sorted.some((b, k) => b !== entries[k]);
    if (moved) {
      for (let k = 0; k < sorted.length; k++) blocks[at[k]] = sorted[k];
      entries.length = 0; entries.push(...sorted);
      console.log(`   glossary: ${sorted.length} entries put in alphabetical order`);
    }
  }
  // The LAST definition must never stand alone on a page. A glossary is one long run of
  // short paragraphs, so only its final entry can be orphaned — and it was: the Musical
  // Arts Form 5 Teacher’s Guide put "Part: The written music intended for a specific
  // instrument…" by itself on printed page 154, under a running head and above nothing.
  // Binding the SECOND-TO-LAST entry to the last one moves the pair together when the
  // break falls there, which is the same one-bullet-deep sticky qaparts() uses on a run
  // of sibling answers, and for the same reason: anything wider would push a healthy
  // chunk of the glossary onto a fresh page to avoid a fault that only ever affects the
  // tail. Runs for every book, and AFTER the sort above, so it binds the pair that
  // actually ends up last rather than the pair the manuscript happened to end with.
  if (entries.length >= 2) entries[entries.length - 2].stickyNext = true;
}

// HOUSE STYLE (docs/HOUSE-STYLE.md s.3): the front matter runs cover -> title page
// -> imprint -> TOC -> Authors -> Foreword -> Preface -> Acknowledgement ->
// Introduction -> (Key Competences / Acronyms) -> body. Manuscripts routinely file
// the acronyms list early instead, among the Author/Foreword/Preface pages: both ICT
// Form 2 books put it straight after AUTHOR, and both Food & Nutrition Teacher's
// Guides open the front matter with it. That is 4 of the 17 books currently built,
// across three subjects, so it is a recurring manuscript habit rather than one
// book's slip -- engine, not an override.
//
// Deliberately NARROW: it only moves an acronyms section that sits BEFORE the
// Acknowledgement, which is the unambiguous violation. A book that already has it
// after the Acknowledgement is left alone even where the order is not strictly
// house-perfect (the two Geography books run Acknowledgement -> Acronyms ->
// Introduction, with the acronyms one slot early), because those have been through
// review and re-flowing settled books to satisfy a stricter reading buys nothing.
function reorderFrontmatter(blocks) {
  const txt = (b) => {
    if (!b) return "";
    if (b.text) return b.text;
    if (b.plain) return b.plain;
    if (Array.isArray(b.segs)) return b.segs.map((s) => s.t || "").join("");
    return "";
  };
  // A front-matter section heading is `h1` OR `head`: the importer gives the
  // acronyms list a plain `head` in three of the four affected books (it is meant to
  // share a page rather than open its own), and only the Food & Nutrition Form 4
  // Teacher's Guide makes it an `h1`. Matching h1 alone silently missed the other
  // three. The block's own type is preserved -- this pass changes ORDER, not styling.
  const isSec = (b) => b && (b.t === "h1" || b.t === "head");
  const BODY  = /^(TOPIC|UNIT|CHAPTER)\s*:?\s*[\d.]/i;
  const ACRO  = /^(LIST\s+OF\s+)?ACRONYMS?\b/i;
  const ACK   = /^ACKNOWLEDGE?MENTS?\b/i;
  const INTRO = /^INTRODUCTION\b/i;

  // Front matter ends at the first numbered TOPIC/UNIT heading.
  let bodyAt = blocks.findIndex((b) => b && b.t === "h1" && BODY.test(txt(b).trim()));
  if (bodyAt < 0) bodyAt = blocks.length;
  const at = (re) => blocks.findIndex((b, i) => i < bodyAt && isSec(b) && re.test(txt(b).trim()));
  // A section runs from its own heading to the next h1 (or the body).
  const endOf = (i) => { let j = i + 1; while (j < bodyAt && !isSec(blocks[j])) j++; return j; };

  const acroAt = at(ACRO);
  const ackAt  = at(ACK);
  if (acroAt < 0 || ackAt < 0 || acroAt > ackAt) return;   // absent, or already in place

  // Land it after the LAST of Acknowledgement / Introduction, which is where the
  // house order puts it: the final front-matter section before the body.
  const introAt = at(INTRO);
  const anchor = Math.max(ackAt, introAt);
  const acroEnd = endOf(acroAt);
  const anchorEnd = endOf(anchor);
  const cut = blocks.splice(acroAt, acroEnd - acroAt);
  // Everything after the removed slice shifted left by its length.
  blocks.splice(anchorEnd - cut.length, 0, ...cut);
  console.log(`reorderFrontmatter: moved "${txt(cut[0]).trim()}" (${cut.length} blocks) to after ${txt(blocks[anchor - cut.length] || {}).trim() || "the acknowledgement"}`);
}

function reorderBackmatter(blocks, glossTitle = "GLOSSARY OF TERMS") {
  const getText = (b) => {
    if (!b) return "";
    if (typeof b === "string") return b;
    if (b.text) return b.text;
    if (b.plain) return b.plain;
    if (Array.isArray(b.segs)) return b.segs.map((s) => s.t || "").join("");
    return "";
  };

  let refHeader = null;
  let refItems = [];

  // Case 1: Standalone References heading block.
  //
  // A references section opens with a line that is NOTHING BUT its name. REF_HEADING
  // asks only that the text START with "References", which is right for a block the
  // importer already called a heading ("SUGGESTED REFERENCES", "FURTHER READING") but
  // badly wrong for an unstyled body paragraph. Geography Form 2 teaches how to write
  // up a field report, and one of the steps reads "References: Cite your sources (e.g.,
  // using APA style) to show your research is grounded in evidence." That sentence was
  // taken for the book's reference list, so the 18 blocks behind it — the rest of
  // sub-topic 2.2.5, Table 10, Exercise 18 and the whole END OF TOPIC ASSESSMENT for
  // topic 2.2 — were lifted out of the middle of the book and re-planted after the
  // glossary under a REFERENCES heading of the engine's own making, with the real
  // bibliography left behind it as a second REFERENCES. Any book that so much as
  // mentions how to cite sources is exposed to this, so a para or a label (a label
  // introduces the text under it by definition) now counts only when the whole line is
  // the section's name.
  const REF_ONLY = new RegExp(
    "^(?:" + REF_QUALIFIER + "\\s+)?REFERENCES?\\s*[:.]?\\s*$" + "|" +
    "^" + REF_QUALIFIER + "\\s+READINGS?\\s*[:.]?\\s*$",
    "i"
  );
  const isRefOpener = (b) => {
    const t = getText(b).trim();
    if (b.t === "h1" || b.t === "h2" || b.t === "head") return REF_HEADING.test(t);
    if (b.t === "label" || b.t === "para") return REF_ONLY.test(t);
    return false;
  };
  // Each topic carries its own reading list (see backmatterPerTopic): leave every list
  // where the author put it, closing its topic under a bold sub-head, and move nothing.
  if (backmatterPerTopic(blocks)) {
    let n = 0, joined = 0;
    for (let i = 0; i < blocks.length; i++) {
      const b = blocks[i];
      if (!b || !(b.t === "h1" || b.t === "h2" || b.t === "head" || b.t === "label" || b.t === "para")) continue;
      const t = getText(b).trim();
      if (!REF_ONLY.test(t)) continue;
      b.t = "head"; b.text = t.replace(/[:.]\s*$/, "").toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase());
      b.noPromote = true; delete b.segs; n++;
      // The lists arrive hard-broken mid-entry, the way text pasted from a PDF does
      // ("…Grades 8- 9. Lusaka:" / "Curriculum" / "Development Centre."), so one
      // reference printed as three. Every entry here carries its date as "(2013)", so
      // a line WITHOUT one carries on the entry above it — unless it opens with a
      // corporate author whose date was itself broken onto the next line ("Ministry of
      // Education, …" / "(2013). Religious …"); a line opening on "(" is that date.
      const YEAR = /\((?:19|20)\d{2}\)/;
      const NEW_ENTRY = /^(Ministry|Government|Republic)\s+of\b/;
      let j = i + 1;
      while (j < blocks.length && blocks[j] && blocks[j].t === "para") {
        const prev = blocks[j - 1], cur = blocks[j];
        const ct = getText(cur).trim();
        const cont = prev.t === "para" && (/^\(/.test(ct) || (!YEAR.test(ct) && !NEW_ENTRY.test(ct)));
        if (!cont) { j++; continue; }
        const a = (prev.segs || [{ t: prev.text || "", b: false, it: false, c: null }]).slice();
        const c2 = (cur.segs || [{ t: cur.text || "", b: false, it: false, c: null }]).slice();
        if (a.length) a[a.length - 1] = { ...a[a.length - 1], t: String(a[a.length - 1].t || "").replace(/\s+$/, "") };
        if (c2.length) c2[0] = { ...c2[0], t: String(c2[0].t || "").replace(/^\s+/, "") };
        prev.segs = [...a, { t: " ", b: false, it: false, c: null }, ...c2]; delete prev.text;
        blocks.splice(j, 1); joined++;
      }
    }
    if (n) console.log(`reorderBackmatter: ${n} per-topic reference lists kept with their topics (${joined} broken lines rejoined)`);
    return;
  }
  // A run that holds a learning activity, exercise or assessment is topic content, not a
  // reference list. Agricultural Science Form 5 teaches the parts of a research report
  // under bold sub-heads ("Results", "Discussion", "Conclusion", "References"), and that
  // last sub-head was taken for the book's list: its paragraph, Exercise 2 and the End
  // of Topic Assessment were moved behind the glossary, ahead of the real REFERENCES.
  // So skip such an opener and take the next one.
  const runEnd = (i) => {
    let j = i + 1;
    while (j < blocks.length && blocks[j].t !== "h1" && !/^GLOSSARY\b/i.test(getText(blocks[j]).trim())) j++;
    return j;
  };
  const holdsTopicContent = (i) => blocks.slice(i + 1, runEnd(i)).some((b) => b && /^(activity|exercise|assessment)$/.test(b.t));
  // The importer makes any bare "References" line a section heading (h1), so the skipped
  // sub-head is put back to the bold sub-head it was in the manuscript.
  blocks.forEach((b, i) => {
    if (b && isRefOpener(b) && holdsTopicContent(i) && (b.t === "h1" || b.t === "h2")) {
      b.t = "head"; b.noPromote = true;
    }
  });
  let refIdx = blocks.findIndex((b, i) => b && isRefOpener(b) && !holdsTopicContent(i));
  if (refIdx >= 0) {
    refHeader = { t: "h1", text: "REFERENCES" };
    let j = refIdx + 1;
    while (j < blocks.length && blocks[j].t !== "h1" && !/^GLOSSARY\b/i.test(getText(blocks[j]).trim())) {
      refItems.push(blocks[j]);
      j++;
    }
    blocks.splice(refIdx, j - refIdx);
  } else {
    // Case 2: Embedded inside exercise block
    for (let i = 0; i < blocks.length; i++) {
      const b = blocks[i];
      if (b && (b.t === "exercise" || b.kind === "exercise") && Array.isArray(b.parts)) {
        // …but a line that carries on in lower case after the word is a sentence ABOUT
        // a reference, never a list's heading: the marking guide of the Literature in
        // English Form 5 TG's last test reads "Reference to African experiences or
        // contemporary issues — 1 mark", and everything after it (81 answers, the rest
        // of the test) was lifted out to the back of the book as REFERENCES. Case-
        // sensitive on purpose: "REFERENCES", "References:" and "SUGGESTED REFERENCES"
        // still open a list.
        const refOpens = (t) => REF_HEADING.test(t) && !/^(?:\S+\s+)?[Rr]eferences?\s+[a-z]/.test(t);
        const pIdx = b.parts.findIndex(p => p && (p.q || p.text) && refOpens((p.q || p.text).trim()));
        if (pIdx >= 0) {
          const extracted = b.parts.splice(pIdx);
          refHeader = { t: "h1", text: "REFERENCES" };
          for (let k = 1; k < extracted.length; k++) {
            const item = extracted[k];
            const segs = item.qseg || [{ t: item.q || item.text || "", b: false, it: false }];
            refItems.push({
              t: "listitem",
              segs: segs,
              isList: true,
              marker: "•"
            });
          }
          break;
        }
      }
    }
  }

  // Format Glossary Header
  let glossIdx = -1;
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    const text = getText(b).trim();
    if (b && (b.t === "h2" || b.t === "h1" || b.t === "head" || b.t === "label" || b.t === "para") && /^GLOSSARY\b/i.test(text)) {
      b.t = "h1";
      b.text = glossTitle;
      glossIdx = i;
    }
  }

  // Re-order: Place References AFTER Glossary
  if (refHeader && refItems.length > 0) {
    let insertIdx = blocks.length;
    if (glossIdx >= 0) {
      let j = glossIdx + 1;
      while (j < blocks.length && blocks[j].t !== "h1") j++;
      insertIdx = j;
    }
    blocks.splice(insertIdx, 0, refHeader, ...refItems);
    console.log(`reorderBackmatter: Successfully moved ${refItems.length} reference items to after Glossary at index ${insertIdx}`);
  }
}

// HOUSE STYLE: a book's structural box LABELS -- "LEARNING ACTIVITY 3", "EXERCISE 7",
// "END OF TOPIC ASSESSMENT" -- all read in the same case throughout the book.
// Manuscripts are not consistent about this: the ICT Form 2 Teacher's Guide types
// every activity and exercise in caps but three of its four end-of-topic assessments
// in Title Case, so the same structural divider appeared in two different registers
// depending which topic you were reading.
//
// fixBoxTitleSpelling() in import-docx.js deliberately PRESERVES the manuscript's
// case (it corrects spelling, not style), so this normalisation belongs here instead.
// Only the LABEL is touched: an activity's descriptive tail after the colon
// ("LEARNING ACTIVITY 9: Creating a budget using spreadsheet") is the author's own
// sentence and keeps its case.
//
// The target is whichever case the book itself already uses most across ALL its box
// labels, so a caps-dominant book has its stragglers raised and a Title-Case-dominant
// book has its shouting ones lowered -- neither gets a house case imposed on it from
// outside. An exact tie changes nothing, there being no majority to conform to.
const BOX_LABEL_WORD = /^(END|OF|TOPIC|UNIT|LEARNING|ACTIVITY|ACTIVITIES|EXERCISE|EXERCISES|ASSESSMENT|ASSESSMENTS)$/i;
const BOX_LABEL_SMALL = /^(of|the|and|to|in|for)$/i;
// The label is everything before the first colon. A title with NO colon qualifies only
// when it is nothing but label words and numbers ("End of Topic Assessment"), so a
// colon-less descriptive title is left alone rather than half-recased.
function boxLabelOf(title) {
  const t = (title || "").trim();
  if (!t) return null;
  const ci = t.indexOf(":");
  const label = ci >= 0 ? t.slice(0, ci) : t;
  if (!/[A-Za-z]/.test(label)) return null;
  const toks = label.replace(/[-\u2013\u2014().]/g, " ").split(/\s+/).filter(Boolean);
  if (!toks.length || !toks.every((w) => /^\d+$/.test(w) || BOX_LABEL_WORD.test(w))) return null;
  return label;
}
const isAllCapsLabel = (s) => /[A-Za-z]/.test(s) && s === s.toUpperCase();
const toTitleCaseLabel = (s) => s.replace(/[A-Za-z]+/g, (w, off) =>
  off > 0 && BOX_LABEL_SMALL.test(w) ? w.toLowerCase() : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase());

// A box heading that is nothing BUT its label — "EXERCISE 4", "END OF TOPIC 6
// ASSESSMENT", "EXERCISE 3 (PROJECT)" — carries no sentence and therefore no closing
// punctuation. Authors type one anyway, inconsistently: the Musical Arts Form 5
// Teacher's Guide prints 14 boxes headed "EXERCISE 1" and one headed "EXERCISE 1.",
// seven "EXERCISE 2" against three "EXERCISE 2." and two "EXERCISE 2:". Nothing follows
// the mark, so it is punctuating nothing; it just makes the same element print three
// ways through one book. Trimmed on every book, and only when the label really is the
// whole heading — "EXERCISE 2: Match the columns" keeps its colon, because there the
// colon introduces something.
function stripBoxLabelPunct(blocks) {
  (function walk(arr) {
    for (const b of arr || []) {
      if (!b || typeof b !== "object") continue;
      const k = b.t === "exercise" ? "heading" : (b.t === "activity" || b.t === "assessment") ? "title" : null;
      if (k && typeof b[k] === "string") {
        const s = b[k].trim();
        const bare = s.replace(/[.:;,]+$/, "");
        // A trailing "(Project)" / "(Assignment)" qualifier is part of the label, so it
        // is set aside before asking whether what remains is nothing but label words.
        const core = bare.replace(/\s*\([^)]*\)\s*$/, "").trim();
        if (bare !== s && core && boxLabelOf(core) === core) {
          b[k] = bare;
          const sk = b.t === "exercise" ? "headingSegs" : "titleSegs";
          if (Array.isArray(b[sk]) && b[sk].length) {
            let left = bare.length;
            for (const seg of b[sk]) {
              const t = seg.t || "";
              if (left <= 0) { seg.t = ""; continue; }
              if (t.length > left) { seg.t = t.slice(0, left); left = 0; } else left -= t.length;
            }
          }
        }
      }
      for (const key of Object.keys(b)) if (Array.isArray(b[key])) walk(b[key]);
    }
  })(blocks);
}

function uniformBoxLabelCase(blocks) {
  const boxes = [];
  (function walk(arr) {
    for (const b of arr || []) {
      if (!b || typeof b !== "object") continue;
      if (b.t === "activity" || b.t === "assessment") boxes.push({ b, k: "title", s: "titleSegs" });
      else if (b.t === "exercise") boxes.push({ b, k: "heading", s: "headingSegs" });
      if (Array.isArray(b.body)) walk(b.body);
      if (Array.isArray(b.blocks)) walk(b.blocks);
    }
  })(blocks);
  let caps = 0, mixed = 0;
  for (const { b, k } of boxes) {
    const lab = boxLabelOf(b[k]);
    if (lab) (isAllCapsLabel(lab) ? caps++ : mixed++);
  }
  if (caps === mixed) return;
  const recase = caps > mixed ? ((s) => s.toUpperCase()) : toTitleCaseLabel;
  for (const { b, k, s } of boxes) {
    const lab = boxLabelOf(b[k]);
    if (!lab) continue;
    const fixed = recase(lab);
    if (fixed === lab) continue;
    b[k] = fixed + (b[k] || "").trim().slice(lab.length);
    // The rich segments win over the plain string at emit time (see titleContent), so
    // recase them in step. Only letter case changes, so `fixed` is the same length as
    // the label and can be written back across however many runs the manuscript split
    // it into, character for character.
    if (Array.isArray(b[s]) && b[s].length) {
      let pos = 0;
      for (const seg of b[s]) {
        if (pos >= fixed.length) break;
        const txt = seg.t || "";
        const take = Math.min(txt.length, fixed.length - pos);
        seg.t = fixed.slice(pos, pos + take) + txt.slice(take);
        pos += take;
      }
    }
  }
  uniformBoxTitleCase(boxes);
}
// ---- and the DESCRIPTION after the colon ----
// The pass above deliberately stops at the colon, because what follows it is the
// writer's own prose rather than a label made of fixed words. But a box title is still
// one recurring element, and a manuscript that shouts six of its titles and Title-Cases
// the other fifty-eight prints that element two ways: the Grade 1 CTS Teacher's Guide
// sets "LEARNING ACTIVITY 1: IDENTIFYING DIFFERENT CULTURES" on printed page 91 and
// "LEARNING ACTIVITY 1: Sketching Simple Objects" on page 14.
//
// Only the ALL-CAPS outliers are touched, and only when they are outnumbered — a book
// that shouts every title is making a house choice and is left alone, as is one split
// evenly, there being no majority to conform to. The case they are brought to is
// whichever the majority actually writes, Title or sentence, counted rather than
// assumed: forcing Title Case on a sentence-case book would trade one inconsistency
// for another. Nothing but letter case changes, so the title keeps its length and the
// rich segments can be rewritten across it character for character, as above.
const TITLE_SMALL = /^(a|an|and|as|at|but|by|for|from|in|into|nor|of|on|or|the|to|up|with|using)$/i;
function uniformBoxTitleCase(boxes) {
  const descOf = (title) => {
    const t = (title || "").trim();
    const ci = t.indexOf(":");
    if (ci < 0) return null;
    const d = t.slice(ci + 1);
    return /[A-Za-z]/.test(d) ? { d, at: ci + 1 } : null;
  };
  const words = (d) => d.match(/[A-Za-z][A-Za-z'’-]*/g) || [];
  const shouts = (d) => d === d.toUpperCase();
  // Title case is judged on the words a sentence would NOT capitalise: a description
  // whose every such word opens with a capital is Title Case, one where they are lower
  // is sentence case. The first word tells nothing either way, so it is skipped.
  const isTitleCase = (d) => {
    const w = words(d).slice(1).filter((x) => x.length > 3 && !TITLE_SMALL.test(x));
    return w.length > 0 && w.filter((x) => /^[A-Z]/.test(x)).length * 2 > w.length;
  };
  let caps = 0, title = 0, sentence = 0;
  const found = [];
  for (const box of boxes) {
    const info = descOf(box.b[box.k]);
    if (!info) continue;
    found.push({ ...box, ...info });
    if (shouts(info.d)) caps++;
    else if (isTitleCase(info.d)) title++;
    else sentence++;
  }
  if (!caps || caps >= title + sentence) return;
  const toTitle = (d) => d.replace(/[A-Za-z][A-Za-z'’-]*/g, (w, off) =>
    (off > 0 && TITLE_SMALL.test(w)) ? w.toLowerCase()
      : w.charAt(0).toUpperCase() + w.slice(1).toLowerCase());
  const toSentence = (d) => {
    let first = true;
    return d.replace(/[A-Za-z][A-Za-z'’-]*/g, (w) => {
      if (first) { first = false; return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase(); }
      return w.toLowerCase();
    });
  };
  const recase = title >= sentence ? toTitle : toSentence;
  for (const { b, k, s, d, at } of found) {
    if (!shouts(d)) continue;
    const fixedD = recase(d);
    if (fixedD === d) continue;
    const whole = (b[k] || "").trim();
    const fixed = whole.slice(0, at) + fixedD + whole.slice(at + d.length);
    b[k] = fixed;
    if (Array.isArray(b[s]) && b[s].length) {
      let pos = 0;
      for (const seg of b[s]) {
        if (pos >= fixed.length) break;
        const txt = seg.t || "";
        const take = Math.min(txt.length, fixed.length - pos);
        seg.t = fixed.slice(pos, pos + take) + txt.slice(take);
        pos += take;
      }
    }
  }
}

function applySplitBoxTitle(blocks, list) {
  // splitBoxTitle: [{ find, at }] — take the tail off a box title and make it the box's
  // first body line. An author who types a box's title and its instruction as ONE Word
  // paragraph hands the importer a title that runs on into a whole sentence, and it
  // prints as four lines of bold heading where every other box on the page prints one
  // bold line and an italic instruction: "LEARNING ACTIVITY 3: Creating and Managing
  // Events Budgets. Working in groups, prepare a budget for a school musical arts
  // concert. Include the expected sources of income …". `find` picks the box by a
  // substring of its title, `at` is where the title should stop; everything from `at`
  // onwards moves into the body (an activity) or becomes a lead line (an exercise or
  // assessment), where the box's own styling sets it in italic like its siblings. The
  // remaining title collapses to one run — a title the author typed in one go carries
  // one format anyway, and the tail must not take the heading's weight with it.
  for (const sp of list || []) {
    let n = 0;
    (function walk(arr) {
      for (const b of arr || []) {
        if (!b || typeof b !== "object") continue;
        const isBox = b.t === "activity" || b.t === "assessment" || b.t === "exercise";
        const k = b.t === "exercise" ? "heading" : "title";
        const sk = b.t === "exercise" ? "headingSegs" : "titleSegs";
        if (isBox && typeof b[k] === "string" && b[k].includes(sp.find)) {
          const idx = b[k].indexOf(sp.at);
          if (idx > 0) {
            const head = b[k].slice(0, idx).trim();
            const tail = b[k].slice(idx).trim();
            b[k] = head;
            // Only rewrite rich title segments that already exist. A box the importer
            // built from a one-cell Word table carries none, and the emitter then reads
            // the plain string and gives it the heading's own weight — inventing a
            // segment here would hand it that segment's formatting instead and print
            // the title in body weight next to its bold siblings.
            if (Array.isArray(b[sk]) && b[sk].length) b[sk] = [{ ...b[sk][0], t: head }];
            // A tail shaped like one of the box's OWN SUB-LABELS is formatted like them,
            // not like the box's body text. An activity box is a stack of label/paragraph
            // pairs — "Teaching and Learning Resources", "Procedure", "Teacher Tips",
            // "Conclusion" — each a short bold line over its prose, and the label the
            // author glued onto the title is one of those, not a sentence of body. Taking
            // the body's formatting put it on the page in body weight, so four of the
            // Accounting Form 2 Teacher's Guide's twenty-six boxes printed "Teaching and
            // Learning Resources" unbolded while the other twenty-two printed it bold —
            // trading a title that was too big for a label that was too light, when the
            // whole point of the split is that every box should look the same.
            //
            // "Shaped like a label" is read off the box itself rather than from a list of
            // known words: short, no sentence punctuation, and matching a paragraph the
            // box already draws that way. A box with no such paragraph (an exercise, an
            // assessment, an activity whose tail really is a sentence) falls through to
            // the body model exactly as before.
            const labelShaped = (s) => s.length <= 60 && !/[.!?;,:]$/.test(s);
            const labelModel = b.t === "activity" && labelShaped(tail)
              ? (b.body || []).find((x) => Array.isArray(x.segs) && x.segs.length
                  && x.segs.every((s) => s.b)
                  && labelShaped(x.segs.map((s) => s.t || "").join("").trim()))?.segs[0]
              : null;
            // Otherwise the tail takes the formatting the box's own body already uses
            // (italic, in every theme that boxes activities), not a fresh roman run.
            const model = labelModel || (b.t === "activity"
              ? (b.body || []).find((x) => Array.isArray(x.segs) && x.segs.length)?.segs[0]
              : (b.parts || []).find((p) => Array.isArray(p.qseg) && p.qseg.length)?.qseg[0])
              || { b: false, it: b.t === "activity", c: null };
            const seg = { ...model, t: tail };
            if (b.t === "activity") {
              // A box whose whole instruction had been swallowed by the title has an
              // EMPTY body paragraph left behind; keeping it prints as a blank line of
              // padding under the box, so the box sits taller than its siblings.
              const rest = (b.body || []).filter((x) => !(x && x.t === "para"
                && !(x.segs || []).map((s) => s.t || "").join("").trim()));
              b.body = [{ t: "para", segs: [seg] }, ...rest];
            } else b.parts = [{ kind: "lead", q: tail, qseg: [seg] }, ...(b.parts || [])];
            n++;
          }
        }
        for (const key of Object.keys(b)) if (Array.isArray(b[key])) walk(b[key]);
      }
    })(blocks);
    if (!n) console.warn("!  splitBoxTitle not matched:", sp.find);
  }
}

// ---- a heading never capitalises a function word in the middle of itself ----
// This is orthography, not a house preference, so it runs on EVERY book rather than
// waiting for a reviewer to ask. The Musical Arts Form 5 Teacher's Guide came back with
// roughly forty-five marks lowering one — "Applying Voice Leading Rules In Harmony",
// "Developing Themes From Motifs", "Creating A Promotional Plan" — and it is not that
// book's problem: the same fault is in thirteen of the books already typeset here, from
// "Describing The Effects of Invasive Plant Species" in the Geography Form 4 Teacher's
// Guide to "Families And Communities' Engagement in Farming".
//
// Deliberately narrower than TITLE_SMALL, which `headingCase` uses when a whole book is
// being recased on purpose. Here only articles, coordinating conjunctions and short
// prepositions are lowered — never "Using", a participle that title case capitalises —
// because this fires unasked on books that are already in print and must not restyle a
// heading anyone would defend. Three further guards keep it off everything else:
//
//   - a heading that shouts THROUGHOUT is a house choice and is left entirely alone;
//   - the FIRST and LAST word of a heading keep their capital, as title case requires
//     ("Themes to Work From" ends correctly);
//   - only a word written "Xxx" is touched, so an acronym or an all-caps span inside an
//     otherwise mixed heading survives ("factors that influence LOCATION OF SETTLEMENT").
const HEAD_FUNCTION_WORD = /^(a|an|and|as|at|but|by|for|from|in|into|nor|of|on|or|the|to|up|with)$/i;
function lowercaseHeadingFunctionWords(blocks) {
  const fix = (s) => {
    const ci = s.indexOf(":");
    const at = ci >= 0 ? ci + 1 : 0;
    const d = s.slice(at);
    if (!/[a-z]/.test(d)) return s;                       // shouts throughout: leave it
    const hits = [...d.matchAll(/[A-Za-z][A-Za-z'’-]*/g)];
    if (hits.length < 3) return s;                        // no "middle" to speak of
    let out = d, delta = 0;
    hits.forEach((m, i) => {
      if (i === 0 || i === hits.length - 1) return;       // first and last keep theirs
      const w = m[0];
      if (!/^[A-Z][a-z]+$/.test(w) || !HEAD_FUNCTION_WORD.test(w)) return;
      const p = m.index + delta;
      out = out.slice(0, p) + w.toLowerCase() + out.slice(p + w.length);
    });
    return out === d ? s : s.slice(0, at) + out;
  };
  // Only letter case changes, so the string keeps its length and the rich segments can be
  // rewritten across it character for character — the same write-back the case passes
  // above use, and necessary for the same reason: the segments win at emit time.
  const push = (b, k, s, fixed) => {
    b[k] = fixed;
    if (!Array.isArray(b[s]) || !b[s].length) return;
    let pos = 0;
    for (const seg of b[s]) {
      if (pos >= fixed.length) break;
      const txt = seg.t || "";
      const take = Math.min(txt.length, fixed.length - pos);
      seg.t = fixed.slice(pos, pos + take) + txt.slice(take);
      pos += take;
    }
  };
  (function walk(arr) {
    for (const b of arr || []) {
      if (!b || typeof b !== "object") continue;
      const spec = (b.t === "activity" || b.t === "assessment") ? ["title", "titleSegs"]
        : b.t === "exercise" ? ["heading", "headingSegs"]
        : b.t === "head" ? ["text", "__none"] : null;
      if (spec && typeof b[spec[0]] === "string") {
        const cur = b[spec[0]].trim();
        const fixed = fix(cur);
        if (fixed !== cur) push(b, spec[0], spec[1], fixed);
      }
      for (const k of Object.keys(b)) if (Array.isArray(b[k])) walk(b[k]);
    }
  })(blocks);
}

// ---- headingCase: one decision about a whole book's heading case ----
// The two passes above bring a book's stragglers over to whatever case that book
// already writes most often, which is the right DEFAULT: no house case is imposed from
// outside. But a reviewer can ask for a specific one, and then it is one decision about
// the book rather than a note per heading. The Musical Arts Form 5 Teacher's Guide came
// back with about forty-five separate marks lowering a word in a box title or sub-topic
// head — the small words ("in", "of", "and", "the") throughout, and in the software unit
// the ordinary words too ("Salient", "Available", "Tracks", "Using") — under the summary
// note "there is need for consistence[,] some headings are in upper cases while others
// in lower and upper cases". Forty-five overrides would each be a fact about one page;
// this is a fact about the book:
//
//   "headingCase": { "to": "sentence", "apply": ["boxTitle", "head"],
//                    "keep": ["African", "Latin"], "skip": ["Teaching Steps"] }
//
// `to` is "sentence" (only the opening word capitalised) or "title" (every word but the
// small ones). `apply` chooses what it reaches: "boxTitle" recases the DESCRIPTION after
// the colon of every activity/exercise/assessment title, leaving the label itself to
// uniformBoxLabelCase above; "head" recases a plain bold sub-topic head, again only
// after a colon when one is present, so "Teaching Steps: Classification …" keeps its
// label. `keep` names the words that are proper nouns in this book and survive whatever
// their position; `skip` names whole heads to leave alone — the structural labels a
// Teacher's Guide repeats on every lesson ("Teaching Steps", "Specific competence").
// An ALL-CAPS word inside a heading that is NOT itself all-caps is read as an acronym
// (MIDI, HIV, SATB) and kept; a heading that shouts throughout is recased entire, which
// is the whole point of asking for this.
function applyHeadingCase(blocks, cfg) {
  if (!cfg || typeof cfg !== "object") return;
  const to = cfg.to === "title" ? "title" : "sentence";
  const keep = new Map((cfg.keep || []).map((w) => [String(w).toLowerCase(), String(w)]));
  const skip = new Set((cfg.skip || []).map((s) => String(s).trim().toLowerCase()));
  const apply = new Set(cfg.apply || ["boxTitle", "head"]);
  const recase = (d) => {
    const shouts = d === d.toUpperCase();
    let first = true;
    return d.replace(/[A-Za-z][A-Za-z'’-]*/g, (w) => {
      const kept = keep.get(w.toLowerCase());
      const cap = () => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
      if (kept) { first = false; return kept; }
      if (!shouts && w.length >= 2 && w === w.toUpperCase()) { first = false; return w; }
      if (first) { first = false; return cap(); }
      return (to === "title" && !TITLE_SMALL.test(w)) ? cap() : w.toLowerCase();
    });
  };
  // Rewrite `whole` from `at` onwards and push the result back across the rich segments
  // character for character — only letter case changes, so the string keeps its length
  // and the segments keep their own bold/italic/colour (the same write-back the two
  // passes above use, and for the same reason: the segments win at emit time).
  const writeBack = (b, k, s, at, d) => {
    const fixedD = recase(d);
    if (fixedD === d) return;
    const whole = (b[k] || "").trim();
    const fixed = whole.slice(0, at) + fixedD + whole.slice(at + d.length);
    b[k] = fixed;
    if (!Array.isArray(b[s]) || !b[s].length) return;
    let pos = 0;
    for (const seg of b[s]) {
      if (pos >= fixed.length) break;
      const txt = seg.t || "";
      const take = Math.min(txt.length, fixed.length - pos);
      seg.t = fixed.slice(pos, pos + take) + txt.slice(take);
      pos += take;
    }
  };
  // The part this pass may touch: everything after the first colon, or the whole string
  // when there is none. `skip` is consulted only in the second case — a label followed
  // by a colon is preserved anyway, so "Teaching Steps: Classification of Various
  // African Music Genres" still has its description recased while the 58 bare "Teaching
  // Steps" heads the same guide repeats are left exactly as they are.
  // `needColon` is set for box titles: a title with no colon is nothing but its label
  // ("EXERCISE 4", "END OF TOPIC 6 ASSESSMENT"), which uniformBoxLabelCase owns and this
  // pass must never touch — recasing it would print "Exercise 4" under a book whose
  // every other box shouts its label.
  // A signatory's name arrives as a bold `head` block and is only grouped into a
  // `signature` later, so this pass sees it as an ordinary heading and would sentence-case
  // a real person: the Foreword's "Dr Beatrice Chirwa" came out "Dr beatrice chirwa", and
  // "Agness Mumba Wilkins (PhD)" lost both her capitals and her doctorate. A head that
  // opens with an honorific, or closes with one in brackets, is a person and never a
  // section heading — the same two shapes applySeriesFront's SIGNAME uses to find them.
  const HONORIFIC = /^(?:dr|prof|mr|mrs|ms|hon|rev|fr|sr)\.?\s+\S|\(\s*(?:dr|ms|mr|mrs|prof|hon|ph\.?\s?d|ed\.?\s?d|m\.?\s?ed|phd)\.?\s*\)\s*$/i;
  const target = (t, needColon) => {
    const s = (t || "").trim();
    if (!s) return null;
    if (HONORIFIC.test(s)) return null;
    const ci = s.indexOf(":");
    if (ci < 0 && (needColon || skip.has(s.toLowerCase()))) return null;
    const at = ci >= 0 ? ci + 1 : 0;
    const d = s.slice(at);
    return /[A-Za-z]/.test(d) ? { at, d } : null;
  };
  (function walk(arr) {
    for (const b of arr || []) {
      if (!b || typeof b !== "object") continue;
      if (apply.has("boxTitle") && (b.t === "activity" || b.t === "assessment")) {
        const info = target(b.title, true);
        if (info) writeBack(b, "title", "titleSegs", info.at, info.d);
      } else if (apply.has("boxTitle") && b.t === "exercise") {
        const info = target(b.heading, true);
        if (info) writeBack(b, "heading", "headingSegs", info.at, info.d);
      } else if (apply.has("head") && b.t === "head" && typeof b.text === "string") {
        const info = target(b.text, false);
        if (info) writeBack(b, "text", "__none", info.at, info.d);
      }
      for (const k of Object.keys(b)) if (Array.isArray(b[k])) walk(b[k]);
    }
  })(blocks);
}

// NOTE: a prior round asked for the bullet dropped from "General Competences" /
// "Specific Competences" / "Expected Standards" outcome lines, and a
// debulletStandards() pass here used to strip it on every book accordingly. A
// later editor pass on Form 4 Geography TG (round 3, Sept 2026) asked for those
// same bullets back — the manuscript's own numPr already marks each outcome line
// as a Word bullet list item (see import-docx.js's numPr handling), so the
// engine now leaves that marker alone and just renders what the manuscript says.
// Authors indent lines in Word by typing runs of spaces (or a tab) rather than using
// a paragraph indent. Typeset into a justified column those become ragged, random
// gaps — a passage reads as if every other line is pushed inwards, and mid-sentence
// runs open holes in the text ("them to   celebrate"). Normalise every text run:
// drop whitespace-only runs at the START of a block, trim the leading whitespace off
// its first run, collapse any run of 3+ spaces to one, and trim the trailing edge.
// Deliberately conservative: single and double spaces are untouched (so "a + b = c"
// blend lines and fill-in underscores are unaffected), and structural indentation
// (numbered markers, worked-solution continuation, boxed leads) is layout, not
// spaces, so it is unaffected too. Runs for EVERY book.
// Authors lay out word lists in two or three columns by typing a big run of spaces
// The imprint page credits the typesetter on a "Cover and Book Layout:" line. We do
// the typesetting, so fill that credit with our name on every book — but manuscripts
// disagree on where the name goes: some leave the label bare with the name (or a
// dot-leader placeholder, or someone's self-credit) on its OWN following line
// ("Cover and Book Layout:" / "Njira Mtonga"); others glue a dot-leader straight onto
// the SAME line as the label ("Cover and Book layout by:................."), leaving
// no separate line for a name at all — the very next paragraph there is unrelated
// real content (e.g. "First Published 2026 by:"), so blindly overwriting "the next
// non-empty block" would destroy that section instead of crediting anyone.
// A book can carry a different name with the sidecar key `layoutCredit` — the Food and
// Nutrition Form 2 Teacher's Guide credits Chikondi Robinson Ng`ambi (user, 2026-10-22:
// "the change of the name is changed just for this one"); every other book keeps this.
// A list (["Gift Kapula", "Teddy Ng`ambi"]) credits a shared layout, one name a line.
const LAYOUT_CREDIT = "Teddy Ng`ambi";
function fillLayoutCredit(blocks, credit = LAYOUT_CREDIT, authors = []) {
  // `layoutCredit` may also be a list of names when the layout is shared — each name
  // then gets its own line under the label, like every other imprint credit.
  const names = (Array.isArray(credit) ? credit : [credit]).filter((n) => n && String(n).trim());
  if (!names.length) names.push(LAYOUT_CREDIT);
  credit = names[0];
  const extraLines = (align) => names.slice(1).map((n) => ({ t: "para", segs: [{ t: n, b: false, it: false, c: null }], align }));
  // A book laid out by hand before it reached us (most often a PDF from a manual
  // typesetter) names that person on this line. User, 2026-12-22: "add my first and his
  // or hers second instead of removing it completely … as long as book and cover layout
  // is not the author". So the name already there is KEPT, on the line below ours —
  // unless it is ours (any apostrophe), a placeholder, or one of the book's authors
  // (an author naming themselves here did not lay the book out). Authors are the
  // sidecar's `authors`, the cover byline and the AUTHORS section, matched by surname.
  const norm = (s) => String(s || "").toLowerCase().replace(/[’'`´ʼ]/g, "'").replace(/\s+/g, " ").trim();
  const authorText = norm([
    ...authors,
    ...blocks.filter((b) => b && b.t === "cover").flatMap((b) => b.byline || []),
    ...(() => {   // the AUTHORS / ABOUT THE AUTHORS section's text
      const at = blocks.findIndex((b) => b && b.t === "h1" && /^(about\s+the\s+)?authors?$/i.test((b.text || "").trim()));
      if (at < 0) return [];
      const out = [];
      for (let j = at + 1; j < blocks.length && !(blocks[j] && blocks[j].t === "h1"); j++) out.push(blockPlain(blocks[j]));
      return out;
    })(),
  ].join(" | "));
  const surnameOf = (n) => norm(n).replace(/\([^)]*\)/g, "").replace(/\b(dr|prof|mr|mrs|ms|miss|hon)\.?\s+/g, "").trim().split(" ").pop() || "";
  const keepTheirs = (raw) => {
    const n = String(raw || "").replace(/[.•․…·_]{3,}/g, "").trim();
    if (!n || n.length > 60 || !/[A-Za-z]{2}/.test(n) || /:\s*$/.test(n)) return;
    if (names.some((x) => norm(x) === norm(n))) return;                   // ours, or already listed
    const sn = surnameOf(n);
    if (sn.length >= 3 && new RegExp(`\\b${sn.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(authorText)) return;   // an author
    names.push(n);
    console.log(`   layout credit: kept the manuscript's "${n}" after ours`);
  };
  // Manuscripts word this credit several ways — "Cover and Book Layout:", "Cover
  // designed by:", "Book layout by:", "Design and layout:" — and matching only the
  // first spelling left the credit unfilled on any book using another. The ICT Form 2
  // Teacher's Guide says "Cover designed by:" and printed a bare row of dots.
  // Capped at a short line so the phrase can't match inside body prose.
  const LABEL = /(cover|book)\s+(and\s+book\s+)?(layout|design)|(layout|design)\s+and\s+(design|layout)/i;
  const LABEL_MAXLEN = 60;
  // Another front-matter label (ends with a colon, or a known "…by:" line) — never a
  // placeholder to overwrite, even when it directly follows ours with no gap.
  const LABELISH = /:\s*$|^(edited|illustrated|printed|published|first published)\b/i;
  const DOTLEADER = /[.•․…·]{3,}\s*$/;   // a run of dot/bullet/ellipsis chars trailing the label
  const isBlankish = (b) => !b || typeof b !== "object" || b.t === "vspace" || b.t === "showpage" || blockPlain(b).trim() === "";
  const walk = (arr) => {
    for (let i = 0; i < arr.length; i++) {
      const b = arr[i];
      if (!b || typeof b !== "object") continue;
      for (const k of ["body", "parts", "items", "blocks"]) if (Array.isArray(b[k])) walk(b[k]);
      const plain = blockPlain(b);
      if (!LABEL.test(plain) || plain.trim().length > LABEL_MAXLEN) continue;
      // Word very often ends the bold run one character early, leaving the colon out of
      // it: the Grade 1 CTS Teacher's Guide printed "Cover and Book Layout:" with a
      // light colon directly beneath "Edited by:" and above "First Published by:",
      // whose colons are both bold. Make the label line agree with ITSELF — this does
      // not decide whether the credit is bold, so a label the book sets plain stays
      // plain; it only stops one line being set two ways across its own length.
      if (Array.isArray(b.segs) && b.segs.some((s) => s && !s.m && s.b && (s.t || "").trim())) {
        for (const s of b.segs) if (s && !s.m && (s.t || "").trim()) s.b = true;
      }
      // Strip a dot-leader baked onto the label's own line so it never prints raw
      // dots — this also means there is no separate placeholder line to reuse, so
      // the name gets inserted as a brand new line below.
      const dotMatch = plain.match(DOTLEADER);
      if (dotMatch) editBlockText(b, dotMatch[0], "");
      // A third wording: the name sits on the label's OWN line after the colon
      // ("Cover and Book Layout: Gift Kapula"), usually whoever laid the manuscript
      // out before us. There is no placeholder line below to fill, so the insert
      // branch printed OUR name underneath THEIRS and the finished page credited two
      // different people for the same work. Take their name off the label line; the
      // insert branch below then gives ours its own line, which is also how every
      // other credit on the imprint page is set (label line, then name line).
      const inlineName = dotMatch ? null : plain.match(/:\s*(\S.*?)\s*$/);
      if (inlineName) { keepTheirs(inlineName[1]); editBlockText(b, inlineName[1], ""); }
      let nameIdx = -1;
      if (!dotMatch && !inlineName) {
        // The name (or a dot-leader placeholder, or someone's self-credit) sits on its
        // own line within the next few blocks — skip past any OTHER label line (e.g.
        // "First Published by:") so it's never mistaken for our placeholder.
        for (let j = i + 1; j < Math.min(i + 4, arr.length); j++) {
          const txt = blockPlain(arr[j]).trim();
          if (txt === "") continue;
          // Hitting another label means OUR label has no placeholder/name line of its
          // own — stop here (nameIdx stays -1) rather than skipping past it, which
          // would land on that OTHER label's own value (e.g. the publisher's name
          // under "First Published 2026 by:") and overwrite it with our credit.
          if (LABELISH.test(txt)) break;
          nameIdx = j;
          break;
        }
      }
      if (nameIdx >= 0) {
        // the line may hold two names ("A and B", "A, B") — judge each
        for (const n of blockPlain(arr[nameIdx]).split(/\s*(?:,|&|\band\b|\n)\s*/)) keepTheirs(n);
        if (blockPlain(arr[nameIdx]).trim() !== credit) {
          setBlockSegs(arr[nameIdx], [{ t: credit, b: false, it: false, c: null }]);
        }
        const more = extraLines(arr[nameIdx].align || b.align || "center");
        arr.splice(nameIdx + 1, 0, ...more);
        nameIdx += more.length;
        // Space the credit from whatever ZEPH statement (publisher block, "First
        // Published by:", …) follows it, unless a blank line already does the job.
        if (!isBlankish(arr[nameIdx + 1])) arr.splice(nameIdx + 1, 0, { t: "vspace", h: "4mm" });
      } else {
        // No existing line was safe to reuse — insert a fresh one right after the
        // (now dot-free) label, then a gap so the name never runs straight into
        // whatever follows.
        arr.splice(i + 1, 0,
          { t: "para", segs: [{ t: credit, b: false, it: false, c: null }], align: b.align || "center" },
          ...extraLines(b.align || "center"),
          { t: "vspace", h: "4mm" });
      }
      return;
    }
  };
  walk(blocks);
}

function unboldLeadProse(blocks) {
  const walk = (arr) => {
    if (!Array.isArray(arr)) return;
    for (const b of arr) {
      if (!b || typeof b !== "object") continue;
      if (b.t === "para" && Array.isArray(b.segs) && b.segs.length > 0) {
        const plain = b.segs.map((s) => s.t || "").join("");
        const m = plain.match(/^([A-Z][A-Za-z\s]{1,35}:)(.*)/);
        if (m) {
          const lead = m[1];
          const rest = m[2];
          const isLeadTopic = /^(Health|Agriculture|Environmental Protection|Food and Nutrition|Land pollution|Water pollution|Air pollution|Human health|Loss of biodiversity|Resource depletion|Decantation|Centrifugation|Filtration|Evaporation|Distillation|Chromatography):/.test(lead);
          if (isLeadTopic && rest.length > 10) {
            b.segs = [
              { t: lead, b: true, it: false },
              { t: rest, b: false, it: false }
            ];
          }
        }
      }
      for (const k of Object.keys(b)) {
        if (Array.isArray(b[k])) walk(b[k]);
      }
    }
  };
  walk(blocks);
}

// A manuscript's table sometimes outgrew one Word page, so the author manually split it
// into two separate tables — a first "LEARNING ACTIVITY N: Title" activity, then a second
// "LEARNING ACTIVITY N: Title (Continuation)" activity whose table repeats the header row
// and continues with the remaining rows. Each import as its OWN boxed activity, so the
// typeset book shows two distinct boxes (the second an orphaned header + tail of rows) where
// the author meant one continuous table. Fold the continuation's table (minus its repeated
// header row) and any trailing body blocks back into the first activity, then drop it.
// The manuscript's OWN back cover, pasted at the end of the document. The engine
// builds its own back cover as the last page of every book, so those paragraphs are
// not content — but nothing was dropping them, and they printed as body: the Grade 1
// CTS Teacher's Guide ended with "P R I M A R Y S C H O O L" swallowed into its last
// exercise box, the title and "TEACHER'S GUIDE" set as body headings, and a final
// page carrying nothing but the publisher's name, all immediately before the real
// back cover said the same thing again.
//
// Runs BEFORE the activity boxer: once a box has been built around the last exercise
// it has already swallowed the first of those stray lines, and a tail walk over the
// top-level blocks can no longer see it.
//
// Only a TRAILING run is considered, and only one that actually names this book —
// its subject, or the kind of book it is — so a volume that genuinely ends in a
// glossary, references or a last illustration keeps them: the first block that is not
// back-cover furniture stops the walk, and with no such naming line in the run nothing
// is removed at all. The test uses the THEME's subject rather than the cover block's
// lines because the cover's text is synthesised further down the pipeline, well after
// this runs; at this point that block still has no lines to compare against.
function stripManuscriptBackCover(blocks, subject) {
  const coverIdx = blocks.findIndex((x) => x.t === "cover");
  if (coverIdx < 0 || blocks.length <= 1) return;
  const norm = (s) => String(s || "").toUpperCase().replace(/[^A-Z0-9]+/g, "");
  const subj = norm(subject);
  if (subj.length < 6) return;
  const PUBLISHER = /^(ZAMBIAEDUCATIONALPUBLISHINGHOUSE|ZEPH|LUSAKA|LUSAKAZAMBIA|ISBNBARCODE|ISBN)/;
  const SCHOOLLINE = /^(PRIMARY|SECONDARY)(SCHOOL|EDUCATION)/;
  // "TEACHER'S GUIDE", "LEARNER'S BOOK" — the book-kind line of a cover, optionally
  // carrying the grade or form with it.
  const KINDLINE = /^(GRADE\d{1,2}|FORM\d)?(TEACHERS?(GUIDE|BOOK)|LEARNERS?BOOK|PUPILS?BOOK)(GRADE\d{1,2}|FORM\d)?$/;
  // Only these block types can be back-cover furniture. Anything else — a box, a
  // table, a real heading level — ends the walk immediately. Without that guard a
  // blank-looking container (a built box carries its content under `body`, so its own
  // text is empty) reads as an empty spacer and the walk eats straight through the
  // book's last exercise.
  const FURNITURE = new Set(["image", "imagerow", "para", "listitem", "head", "label"]);
  let start = blocks.length, sawCoverEcho = false;
  for (let i = blocks.length - 1; i > coverIdx && blocks.length - i <= 12; i--) {
    const x = blocks[i];
    if (!x || !FURNITURE.has(x.t)) break;
    if (x.t === "image" || x.t === "imagerow") { start = i; continue; }
    const text = x.t === "head" || x.t === "label" ? (x.text || "") : blockPlain(x);
    const n = norm(text);
    if (!n) { start = i; continue; }
    if (String(text).length > 80) break;
    const echo = n.includes(subj) || KINDLINE.test(n);
    if (echo || PUBLISHER.test(n) || SCHOOLLINE.test(n)) {
      if (echo) sawCoverEcho = true;
      start = i; continue;
    }
    break;
  }
  if (sawCoverEcho && start < blocks.length) blocks.length = start;
}

function mergeContinuationActivities(blocks) {
  const CONT = /\s*\(Continuation\)\s*$/i;
  for (let i = 1; i < blocks.length; i++) {
    const b = blocks[i];
    if (b.t !== "activity" || !CONT.test(b.title || "")) continue;
    const baseTitle = b.title.replace(CONT, "").trim();
    const prev = blocks[i - 1];
    if (!prev || prev.t !== "activity" || (prev.title || "").trim() !== baseTitle) continue;
    const contTableIdx = (b.body || []).findIndex((x) => x.t === "table");
    if (contTableIdx < 0) continue;
    let prevTableIdx = -1;
    for (let j = (prev.body || []).length - 1; j >= 0; j--) if (prev.body[j].t === "table") { prevTableIdx = j; break; }
    if (prevTableIdx < 0) continue;
    const contTable = b.body[contTableIdx];
    prev.body[prevTableIdx].rows.push(...contTable.rows.slice(1));   // drop the repeated header row
    const extras = b.body.filter((x, k) => k !== contTableIdx);
    if (extras.length) prev.body.push(...extras);
    blocks.splice(i, 1);
    i--;
  }
}

function splitActivityTables(blocks) {
  const walk = (arr) => {
    if (!Array.isArray(arr)) return;
    for (let i = 0; i < arr.length; i++) {
      const b = arr[i];
      if (!b || typeof b !== "object") continue;
      if (b.t === "table" || b.t === "dtable") {
        if (Array.isArray(b.rows) && b.rows.length >= 2) {
          const actRowIdx = b.rows.findIndex((r, rIdx) => {
            if (rIdx === 0) return false;
            const cellTxt = r.map((c) => (typeof c === "string" ? c : (c.text || c.plain || (c.segs ? c.segs.map((s) => s.t || "").join("") : "")))).join("");
            return /^(LEARNING\s+)?ACTIVIT(?:Y|IES)\s+\d+/i.test(cellTxt.trim());
          });

          if (actRowIdx > 0) {
            const table1Rows = b.rows.slice(0, actRowIdx).filter((r) => {
              const txt = r.map((c) => (typeof c === "string" ? c : (c.text || c.plain || (c.segs ? c.segs.map((s) => s.t || "").join("") : "")))).join("").trim();
              return txt.length > 0;
            });

            const table2Rows = b.rows.slice(actRowIdx).filter((r) => {
              const txt = r.map((c) => (typeof c === "string" ? c : (c.text || c.plain || (c.segs ? c.segs.map((s) => s.t || "").join("") : "")))).join("").trim();
              return txt.length > 0;
            });

            const blk1 = { ...b, rows: table1Rows };
            const blk2 = { ...b, rows: table2Rows };

            arr.splice(i, 1, blk1, blk2);
            console.log(`splitActivityTables: Successfully split table block [${i}] at row ${actRowIdx} into 2 separate blocks`);
            i++;
          }
        }
      }
      if (b.body) walk(b.body);
    }
  };
  walk(blocks);
}

function convertTableActivities(blocks) {
  const getTableText = (tBlock) => {
    if (!tBlock || !Array.isArray(tBlock.rows)) return "";
    // Rows end in a line break, not a space: the title is the first LINE, so a table
    // with the title in row 1 and the activity in row 2 used to glue row 2's opening
    // line ("Focus: …") onto the title (Economics Form 5 TG, Learning Activity 2 of 5.2.3).
    let txt = "";
    for (const row of tBlock.rows) {
      if (Array.isArray(row)) {
        for (const cell of row) {
          if (cell) {
            if (typeof cell === "string") txt += cell + " ";
            else if (cell.text) txt += cell.text + " ";
            else if (cell.plain) txt += cell.plain + " ";
            else if (Array.isArray(cell.segs)) txt += cell.segs.map((s) => s.t || "").join("") + " ";
          }
        }
        txt = txt.replace(/ $/, "") + "\n";
      }
    }
    return txt.trim();
  };

  const walk = (arr) => {
    if (!Array.isArray(arr)) return;
    for (let i = 0; i < arr.length; i++) {
      const b = arr[i];
      if (!b || typeof b !== "object") continue;
      if (b.t === "table" || b.t === "box" || b.t === "dtable") {
        const plain = (b.t === "table" || b.t === "dtable") ? getTableText(b) : blockPlain(b).trim();
        // Accept the plural "LEARNING ACTIVITIES N" (a common author slip) and the stray
        // "LEARNING MODELS N" as activity titles too — all normalised to "LEARNING ACTIVITY N".
        const m = plain.match(/^(LEARNING\s+(ACTIVIT(?:Y|IES)|MODELS?)\s+\d+:?[^\n\r]*|(ACTIVIT(?:Y|IES)|MODELS?)\s+\d+:?[^\n\r]*)/i);
        if (m) {
          let title = m[1].trim().replace(/\bLEARNING\s+(MODELS?|ACTIVITIES)\b/i, "LEARNING ACTIVITY");
          let bodyText = plain.slice(m[0].length).trim();
          if (title.includes("\n")) {
            const parts = title.split("\n");
            title = parts[0].trim().replace(/\bLEARNING\s+(MODELS?|ACTIVITIES)\b/i, "LEARNING ACTIVITY");
            bodyText = parts.slice(1).join("\n").trim() + " " + bodyText;
          }
          // One paragraph per line of the cell. A single-paragraph body keeps the italic
          // it always had; a multi-paragraph one (Focus / Method / Procedure / Model
          // Answer …) is set upright like the book's other activities, one field per
          // paragraph, instead of one italic wall of text.
          const paras = bodyText.split(/\n+/).map((s) => s.trim()).filter(Boolean);
          const it = paras.length <= 1;
          arr[i] = {
            t: "activity",
            title: title,
            body: (paras.length ? paras : [""]).map((p) => ({ t: "para", segs: [{ t: p, b: false, it }] })),
          };
          console.log("Successfully converted 1-cell activity table:", title);
        }
      }
      for (const k of Object.keys(b)) {
        if (Array.isArray(b[k])) walk(b[k]);
      }
      // A frame the manuscript drew round the activity table now holds nothing but the
      // activity, and a box does not print an activity nested inside it — the whole of
      // Learning Activity 2 (5.2.3) vanished from the Economics Form 5 TG. Lift it out.
      if (b.t === "box" && Array.isArray(b.body) && b.body.length === 1 && b.body[0] && b.body[0].t === "activity") arr[i] = b.body[0];
    }
  };
  walk(blocks);
}

// A Teacher's Guide activity, once convertTableActivities() has made it a box, reads:
// mode label, guidance, then numbered questions with their responses. A reviewer may
// ask for that box to be signposted and some of its guidance rewritten (Commerce
// Form 2 TG, round 1):
//   activityQuestionsLead: "Guiding questions (oral) – ask after the task:" — a bold
//     line set in front of the first numbered question of every activity, so a teacher
//     does not look for those questions in the Learner's Book;
//   activityNotesHead: "Teacher's Background Notes" — a heading over the paragraph
//     of notes that follows every activity box;
//   activityGuide: [{ title, retitle?, mode?, guidance?: ["**Label:** text", …] }] — for
//     the activity whose title starts with `title` (first match not already used, in
//     book order): a new title, a new mode label, and/or new guidance replacing
//     everything between the mode label and the first numbered question.
// `answerLabels` (opt-in, one book at a time): a reviewer who wants the manuscript's
// answer labels back, against the house rule that an answer is marked by its italic
// alone (Commerce Form 1 TG, round 1: 51 marks "Put the label 'Possible answer:' before
// the answer to each question", 46 "Number the questions in this learning activity 1, 2,
// 3 … Put the label 'Possible response:' before each answer"). `exercise` is the label
// for every exercise / assessment answer; `activity` the label for each question-and-
// answer pair inside a learning activity (the paragraphs splitAnswerLabels broke into
// question + italic answer), which are also numbered 1, 2, 3 per box and set in the list
// column the exercise questions use. The label run is flagged `lab` so answer() in the
// template leaves it upright while it italicises the answer beside it.
function applyAnswerLabels(blocks, opt) {
  if (!opt) return;
  const exLab = opt.exercise === undefined ? "Possible answer:" : opt.exercise;
  const actLab = opt.activity === undefined ? "Possible response:" : opt.activity;
  const lab = (t) => ({ t: t + " ", b: true, it: false, c: null, lab: true });
  const hasText = (segs) => Array.isArray(segs) && segs.some((s) => s && (s.m || (s.t || "").trim()));
  let nEx = 0, nAct = 0;
  for (const b of blocks) {
    if (!b || typeof b !== "object") continue;
    if (exLab && (b.t === "exercise" || b.t === "assessment") && Array.isArray(b.parts)) {
      for (const p of b.parts) {
        if (!p || p.kind !== "q") continue;
        if (!hasText(p.aseg)) {
          if (!(p.a || "").trim()) continue;
          p.aseg = [{ t: p.a, b: false, it: true, c: null }];
        }
        if (p.aseg.some((s) => s && s.lab)) continue;
        const k = p.aseg.findIndex((s) => s && (s.m || (s.t || "").trim()));
        p.aseg = p.aseg.slice(0, k).concat([lab(exLab)], p.aseg.slice(k));
        nEx++;
      }
    }
    if (actLab && b.t === "activity" && Array.isArray(b.body)) {
      let n = 0;
      for (const p of b.body) {
        if (!p || p.t !== "para" || !Array.isArray(p.segs) || p.isList) continue;
        // splitAnswerLabels' shape: question runs, then the answer opening "\n" in italic
        const k = p.segs.findIndex((s) => s && !s.m && s.it && /^\n/.test(s.t || ""));
        if (k <= 0 || !hasText(p.segs.slice(0, k))) continue;
        const rest = p.segs[k].t.replace(/^\n/, "");
        const ans = (rest ? [{ ...p.segs[k], t: rest }] : []).concat(p.segs.slice(k + 1));
        if (!hasText(ans)) continue;
        p.segs = p.segs.slice(0, k).concat([{ t: "\n", b: false, it: false, c: null }, lab(actLab)], ans);
        p.marker = `${++n}.`;
        p.isList = true;
        nAct++;
      }
    }
  }
  console.log(`   answerLabels: ${nEx} exercise/assessment answer(s), ${nAct} activity question(s)`);
}
function applyActivityGuide(blocks, ov) {
  const lead =ov.activityQuestionsLead, notes = ov.activityNotesHead, guide = ov.activityGuide || [];
  if (!lead && !notes && !guide.length && !ov.exerciseLeads) return;
  const txt = (p) => (p && Array.isArray(p.segs) ? p.segs.map((s) => s.t || "").join("") : "");
  const isQ1 = (p) => p && p.t === "para" && /^\s*1\.\s+\S/.test(txt(p));
  const isMode = (p) => p && p.t === "para" && /^\s*\([^)]{3,40}\)\s*$/.test(txt(p));
  const used = new Set();
  let nLead = 0, nNotes = 0, nGuide = 0;
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    if (!b || b.t !== "activity" || !Array.isArray(b.body)) continue;
    const gi = guide.findIndex((g, k) => !used.has(k) && b.title && b.title.startsWith(g.title));
    if (gi >= 0) {
      used.add(gi);
      const g = guide[gi];
      if (g.retitle) b.title = g.retitle;
      const mi = b.body.findIndex(isMode);
      if (g.mode) {
        const seg = mi >= 0 ? b.body[mi].segs[0] : { b: true, it: false, c: null };
        const modePara = { t: "para", segs: [{ ...seg, t: g.mode }] };
        if (mi >= 0) b.body[mi] = modePara; else b.body.unshift(modePara);
      }
      if (g.guidance) {
        const from = b.body.findIndex(isMode) + 1;
        let to = b.body.findIndex(isQ1);
        if (to < 0) to = b.body.length;
        b.body.splice(from, to - from, ...g.guidance.map((s) => ({ t: "para", segs: mkSegs(s) })));
      }
      nGuide++;
    }
    if (lead) {
      const q = b.body.findIndex(isQ1);
      if (q >= 0 && txt(b.body[q - 1]) !== lead) {
        b.body.splice(q, 0, { t: "para", segs: [{ t: lead, b: true, it: false, c: null }] });
        nLead++;
      }
    }
    if (notes) {
      const nx = blocks[i + 1];
      if (nx && nx.t === "para" && !/^\s*❖/.test(txt(nx))) {
        blocks.splice(i + 1, 0, { t: "head", text: notes, noPromote: true });
        nNotes++;
      }
    }
    // `ref`: the activity's "❖ (Refer to the Learner's Book, …)" line — replaced where the
    // notes after the activity already end in one, added after those notes where not.
    const g = gi >= 0 ? guide[gi] : null;
    if (g && g.ref) {
      const line = { t: "para", segs: [{ t: "❖ " + g.ref, b: true, it: false, c: null }] };
      let j = i + 1, at = -1, lastNote = i;
      while (j < blocks.length && j < i + 8) {
        const x = blocks[j];
        if (!x || x.t === "activity" || x.t === "exercise") break;
        if (x.t === "head" && x.text !== notes) break;
        if (x.t === "para" && /^\s*❖/.test(txt(x))) { at = j; break; }
        if (x.t === "para") lastNote = j;
        j++;
      }
      if (at >= 0) blocks[at] = line; else blocks.splice(lastNote + 1, 0, line);
    }
  }
  // exerciseLeads: { "EXERCISE 3#2": "…" } — the lead-in (differentiation note) of the
  // 2nd "EXERCISE 3" in the book, for a reviewer who wants each exercise's note to speak
  // to its own questions instead of a few stock sentences (Commerce Form 2 TG, round 1).
  const leads = ov.exerciseLeads || {};
  if (Object.keys(leads).length) {
    const seen = {}, hit = new Set();
    for (const b of blocks) {
      if (!b || b.t !== "exercise" || !Array.isArray(b.parts)) continue;
      const key = `${b.heading}#${(seen[b.heading] = (seen[b.heading] || 0) + 1)}`;
      if (leads[key] == null) continue;
      const lp = b.parts.find((p) => p.kind === "lead");
      const it = lp && lp.qseg && lp.qseg[0] ? !!lp.qseg[0].it : true;
      const np = { kind: "lead", q: leads[key], qseg: [{ t: leads[key], b: false, it, c: null }], indent: false };
      if (lp) Object.assign(lp, np); else b.parts.unshift(np);
      hit.add(key);
    }
    for (const k of Object.keys(leads)) if (!hit.has(k)) console.warn("!  exerciseLeads not matched:", k);
    console.log(`   exercise leads: ${hit.size} rewritten`);
  }
  guide.forEach((g, k) => { if (!used.has(k)) console.warn("!  activityGuide not matched:", g.title); });
  console.log(`   activity guide: ${nGuide} rewritten, ${nLead} question lead(s), ${nNotes} notes head(s)`);
}

function ensureOrIndividually(blocks, keep = []) {
  const walk = (arr) => {
    if (!Array.isArray(arr)) return;
    for (const b of arr) {
      if (!b || typeof b !== "object") continue;
      if (b.t === "activity") {
        const bodyArr = Array.isArray(b.body) ? b.body : [];
        // An activity that already gives learners their own individual route ("Alternatively,
        // as an individual, use…") must not also be told "in groups or individually" — the
        // Physics Form 2 LB's Learning Activity 10 then said it twice.
        const ownIndividualRoute = bodyArr.some((sub) => sub && Array.isArray(sub.segs)
          && /\bas an individual\b|\bindividually,? (?:use|carry|do|complete)\b/i.test(sub.segs.map((s) => s.t || "").join("")));
        if (ownIndividualRoute) continue;
        for (const sub of bodyArr) {
          if (sub && Array.isArray(sub.segs)) {
            for (let i = 0; i < sub.segs.length; i++) {
              const s = sub.segs[i];
              if (s && typeof s.t === "string") {
                // The guard used to be `(\s*,?\s*)(?!or\s+individually)`: a GREEDY
                // whitespace group sitting right before the negative lookahead. On
                // text that already said "...groups or individually", the regex
                // engine would first try consuming that whitespace, see the lookahead
                // fail, then BACKTRACK the greedy group down to zero characters —
                // at which point the lookahead is checked one position too early
                // (right after "groups", before the space), where the literal "or
                // individually" doesn't immediately follow, so the guard passed
                // anyway and "or individually" got appended a second time. Moving
                // the lookahead onto the phrase itself (nothing left to backtrack)
                // and letting it tolerate the optional whitespace/comma fixes that;
                // it also stops eating a comma the author had after "groups".
                //
                // That per-phrase lookahead still isn't enough when a sentence already
                // lists all three modes together up front, e.g. "Work individually, in
                // pairs or in groups using a toy car…" — "individually" there sits
                // nowhere near "in pairs" or "in groups", so each of those two triggers
                // independently passed the lookahead and both got "or individually"
                // appended, producing "in pairs or individually or in groups or
                // individually…". House style only needs ONE "individually" per
                // sentence/segment, so skip the whole segment once it already contains
                // the word anywhere, rather than checking only right after each trigger.
                if (!/\bindividually\b/i.test(s.t) && !keep.some((k) => s.t.includes(k))) {
                  // A stated group size stays with its groups: "in groups of five or
                  // individually", not "in groups or individually of five" (Commerce Form 2).
                  s.t = s.t.replace(/\b((?:in\s+(?:small\s+)?groups|working\s+in\s+groups|work\s+in\s+groups|in\s+group)(?:\s+of\s+(?:\d+(?:\s*[–-]\s*\d+)?|two|three|four|five|six|seven|eight|nine|ten)(?:\s+(?:or|to)\s+(?:\d+|three|four|five|six|seven|eight|nine|ten))?(?:\s+learners)?)?|in\s+pairs)\b(?!\s*,?\s*or\s+individually)/gi, "$1 or individually");
                }
                // A word in the next run needs the space; punctuation does not. The
                // Agricultural Science Form 5 TG types "Pupils will work in groups" with
                // its full stop as a run of its own, and the space printed as
                // "individually ." (the prose check flagged it).
                const nextT = (sub.segs[i + 1] && typeof sub.segs[i + 1].t === "string") ? sub.segs[i + 1].t : "";
                if (s.t.trimEnd().endsWith("individually")) {
                  s.t = s.t.trimEnd() + (/^[.,;:!?)]/.test(nextT) ? "" : " ");
                }
              }
            }
          }
        }
      }
      for (const k of Object.keys(b)) {
        if (Array.isArray(b[k])) walk(b[k]);
      }
    }
  };
  walk(blocks);
}
// between the columns ("bug          6. hobby"). Typst — like HTML — collapses runs
// of spaces to one, so those columns can never render from spaces; they collapse to
// "bug 6. hobby". Detect a run of consecutive list/para lines that each split on a
// 3+ space gap into the SAME number of chunks, and convert the run into a real,
// evenly-spaced grid so the columns line up. Runs BEFORE normaliseSpacing (which
// would otherwise erase the gaps). Applies to top-level blocks and box bodies.
function columnizeLists(blocks) {
  const GAP = /\s{3,}/;
  const splitCols = (b) => {
    // Plain-text runs only (no maths / images). Authors often break a line into
    // several runs — a bold "1." then the words — so JOIN all plain segments into one
    // string; only bail if any run is a math segment (columns are word lists, never math).
    const segs = b.segs || b.s || b.qseg;
    if (!Array.isArray(segs) || segs.length === 0) return null;
    if (segs.some((x) => !x || x.m || typeof x.t !== "string")) return null;
    const s = { t: segs.map((x) => x.t).join(""), b: segs[0].b, it: segs[0].it, c: segs[0].c };
    let parts = s.t.replace(/\t/g, "    ").split(GAP).map((x) => x.trim()).filter((x) => x !== "");
    // The author often puts spaces AFTER a number too ("8.     Buy pie"), so the number
    // splits off as its own chunk. Re-join a chunk that is only a marker ("8.", "9)")
    // with the chunk that follows, so "8." + "Buy pie" become one cell "8. Buy pie".
    const merged = [];
    for (let k = 0; k < parts.length; k++) {
      if (/^\(?\d+[.)]?$/.test(parts[k]) && k + 1 < parts.length) { merged.push(parts[k] + " " + parts[k + 1]); k++; }
      else merged.push(parts[k]);
    }
    parts = merged;
    if (parts.length < 2 || parts.length > 6) return null;
    // guard: a "word = ____" segmentation prompt is NOT a two-column word list — the
    // author typed a wide gap before the "=" so the learner has room to write the blend
    // ("large        ="). A cell that is just "=" (optionally trailing underscores/blank)
    // means this is a fill-in line; keep it a single list item so the "=" stays beside
    // the word instead of being flung to a second column on the far right.
    if (parts.some((p) => /^=[_\s]*$/.test(p))) return null;
    // guard: a normal sentence with one stray double-gap shouldn't columnize —
    // require every chunk to be short (a word list), not prose
    if (parts.some((p) => p.length > 22 || p.trim().split(/\s+/).length > 4)) return null;
    // guard: a cell that's NOTHING but a mark-allocation bracket ("[1]") isn't a
    // real data column — it's a manuscript's own manual spacing to shove a mark
    // over to the right (the exact pattern glueMarkTail/splitMarksToFr already
    // collapse into a proper flush-right mark elsewhere). Reading it as tabular
    // data instead dropped the row out of the exercise's own italic/indented
    // qaparts styling entirely and into a plain, unstyled, non-flush-right grid
    // cell (Physics Form 2 TG's Exercise 3: "Heat (thermal energy)     [1]" /
    // "Sound energy     [1]" rendered as a bare two-column table).
    if (parts.some((p) => MARK_BRACKET.test(p) && !p.replace(MARK_BRACKET, "").trim())) return null;
    // Derive the row marker consistently: prefer the block's own list marker; else if
    // the first cell starts with a number ("1. Bright light"), lift that number out as
    // the marker so it aligns in the marker column like the other rows.
    // For a `kind:"q"` row the block marker is an exercise-question NUMBER assigned by
    // import (and often off-by-one because an instruction line took "1."), not a label the
    // author wants down the side of a word grid — ignore it. Only surface a number the
    // author actually typed INTO the row ("1. Bright light"). Non-q rows (TG paragraph
    // lists) keep the block's own marker as before.
    const isQ = b.kind === "q";
    // A q-row's NUMERIC marker is an import-assigned question number (the fallback
    // is always `${n}.`, often off-by-one because an instruction line took "1."), not
    // a label the author wants down the side of a grid — ignore it. An ALPHA marker
    // ("a)", "b)", "c)") is never that fallback — it only comes from a real Word
    // lettered list the author typed, whether it's a depth>0 sub-item (e.g. the three
    // rows of a place-value chart) or the top-level lettering of the row itself (e.g.
    // "a) vil/lage ___", "b) of/fice ___") — keep it either way so the columns line up
    // under their letters.
    const keepQMarker = isQ && b.marker && /^\(?[A-Za-z][.)]?$/.test(b.marker.trim());
    let marker = ((!isQ || keepQMarker) && b.marker && b.marker !== "•") ? b.marker : "";
    if (!marker) {
      const fm = parts[0].match(/^(\(?\d+[.)])\s+(.*)$/);
      if (fm) { marker = fm[1]; parts = [fm[2], ...parts.slice(1)]; }
    }
    return { marker, cells: parts, style: { b: s.b, it: s.it, c: s.c } };
  };
  const walk = (arr, inBody) => {
    for (let i = 0; i < arr.length; i++) {
      const b = arr[i];
      if (!b || typeof b !== "object") continue;
      for (const k of ["body", "parts", "items"]) if (Array.isArray(b[k])) walk(b[k], true);
      const isRow = (x) => x && (x.t === "listitem" || (x.t === "para" && x.segs) || (x.k === "list") || (x.k === "para") || (x.kind === "q" && Array.isArray(x.qseg)));
      if (!isRow(b)) continue;
      const first = splitCols(b);
      if (!first) continue;
      const run = [{ i, cols: first }];
      let j = i + 1;
      while (j < arr.length && isRow(arr[j])) {
        const c = splitCols(arr[j]);
        if (!c || c.cells.length !== first.cells.length) break;
        run.push({ i: j, cols: c }); j++;
      }
      if (run.length < 2) continue;                       // a single line isn't a column block
      // A run sitting INSIDE a longer ordinary list, between siblings of that same Word
      // list which carry no wide gap at all, is the author's stray spacing rather than a
      // column block. The Grade 1 CTS Learner's Book lists the seven cultures as one
      // seven-item list — "Bemba culture", "Tonga   culture", "Lozi   culture", "Nyanja
      // culture" … — and the two items the author happened to type three spaces into
      // were lifted out as a two-column grid, so (b) and (c) printed in a different
      // marker style, at a different indent, with the word "culture" flung into a second
      // column, while their five siblings stayed ordinary list items: the same element,
      // two looks, inside one list. A genuine grid is not bracketed this way — its own
      // rows all split, so the items either side of it are a heading, a lead-in or
      // another list entirely, never ungridded siblings of the very same list.
      const sibling = (x) => x && isRow(x) && x.numId != null && b.numId != null
        && x.numId === b.numId && (x.lvl == null || b.lvl == null || x.lvl === b.lvl)
        && !splitCols(x);
      if (sibling(arr[i - 1]) && sibling(arr[i + run.length])) continue;
      const hasMarker = run.some((r) => r.cols.marker);
      const ncol = first.cells.length + (hasMarker ? 1 : 0);
      const rows = run.map((r) => ({
        marker: r.cols.marker, cells: r.cols.cells, style: r.cols.style,
      }));
      const grid = inBody
        ? { k: "colgrid", rows, ncol, hasMarker }
        : { t: "colgrid", rows, ncol, hasMarker };
      arr.splice(i, run.length, grid);
      // Fold a preceding header line ("Hundreds Tens Ones") into the grid as an aligned
      // header row when it carries exactly one short word per body column — otherwise it
      // floats above the grid, unaligned (place-value / T-O charts). Only a non-row line
      // (a lead/label/para, never another data row) is eligible.
      const prev = arr[i - 1];
      if (prev && !isRow(prev) && (prev.kind === "lead" || prev.kind === "label" || prev.t === "para" || prev.t === "label" || prev.k === "para")) {
        const ptxt = ((prev.qseg || prev.segs || prev.s || []).map((s) => (s && s.t) || "").join("") || prev.q || prev.text || "").trim();
        const words = ptxt.split(/\s+/).filter(Boolean);
        if (words.length === first.cells.length && words.every((w) => w.length <= 12 && /^[A-Za-z]/.test(w))) {
          // If every row's first cell is a given number glued to its first blank by a
          // single space ("352 _____"), split that number into its own leading column so
          // the labelled blanks form clean equal columns and each header word sits over
          // its own blank (place-value chart: 352 | __ H | __ T | __ O).
          const numBlank = /^(\S+)\s+(_+.*)$/;
          if (grid.rows.every((r) => numBlank.test(r.cells[0]))) {
            for (const r of grid.rows) {
              const m = r.cells[0].match(numBlank);
              r.cells = [m[1], m[2], ...r.cells.slice(1)];
            }
            grid.ncol += 1;
            grid.header = ["", ...words];
          } else {
            grid.header = words;
          }
          arr.splice(i - 1, 1);
          i--;
        }
      }
    }
  };
  walk(blocks, false);
}
// A mark allocation ("[2]", "[1 mark]") reads as an orphan when it wraps alone onto
// a new line with nothing visibly attaching it to the sentence it scores — which a
// plain breakable space invites the moment the line is nearly full. Glue it to
// whatever immediately precedes it with a NON-breaking space instead, so it always
// travels down together with the last word rather than isolated on its own line.
const MARK_BRACKET = /\[\s*\d+(?:\s*marks?)?\s*\]/i;
// Some manuscripts type the mark bracket with NO space at all before it ("...good
// conductor of heat.[1] It transfers...", "...gained kinetic energy,[1] moved...") -
// the old regex only fired when a space/tab was already there to collapse, so a
// directly-glued bracket like that sailed straight through untouched. Match the
// bracket with its (possibly EMPTY) run of leading whitespace and always normalise
// to exactly one non-breaking space, except right at the start of the string - a
// mark bracket opening a seg is a deliberate join point another pass glues in from
// the previous seg/paragraph, not a spot to inject a stray leading space of our own.
const glueMarkTail = (t) => t.replace(/([ \t]*)(\[\s*\d+(?:\s*marks?)?\s*\])/gi,
  (m, sp, bracket, offset) => offset === 0 ? bracket : " " + bracket);
// House style: a mark allocation sits flush against the right edge of the text
// column, not glued inline right after the sentence — see splitMarksToFr below,
// which runs last (right before the Typst source is built) and turns the single
// glued space this function leaves before each bracket into a `{fr: true}` filler
// segment the template renders as `h(1fr)`, consuming the rest of the current
// line so the bracket lands at its edge and whatever follows wraps to a new line.
// Collapse the whitespace right after a box title's first colon to a single space, in the
// plain string and across the rich segments alike. Word often splits the run there, so the
// spaces can sit in the seg holding the colon, in the seg after it, or in a whitespace-only
// seg of their own; all three are handled, and nothing before the colon is touched.
function afterLabelColon(b, k, sk) {
  if (typeof b[k] !== "string" || !b[k].includes(":")) return;
  b[k] = b[k].replace(/:[ \t]{2,}/, ": ");
  const segs = b[sk];
  if (!Array.isArray(segs) || !segs.length) return;
  let seen = false;
  for (let i = 0; i < segs.length; i++) {
    const t = segs[i].t;
    if (typeof t !== "string") continue;
    if (!seen && /:[ \t]{2,}/.test(t)) { segs[i].t = t.replace(/:[ \t]{2,}/, ": "); return; }
    if (!seen && t.includes(":")) {
      seen = true;
      if (/:[ \t]*$/.test(t)) segs[i].t = t.replace(/:[ \t]*$/, ": ");
      continue;
    }
    if (seen) { segs[i].t = t.replace(/^[ \t]+/, ""); return; }
  }
}

function normaliseSpacing(blocks) {
  const fix = (segs) => {
    if (!Array.isArray(segs) || !segs.length) return;
    // drop leading whitespace-only runs
    while (segs.length && typeof segs[0].t === "string" && /^\s+$/.test(segs[0].t) && segs.length > 1) segs.shift();
    for (const s of segs) {
      if (!s || typeof s.t !== "string") continue;
      s.t = glueMarkTail(s.t.replace(/[ \t]{3,}/g, " ").replace(/\t/g, " "));
    }
    if (typeof segs[0].t === "string") segs[0].t = segs[0].t.replace(/^[ \t]+/, "");
    const last = segs[segs.length - 1];
    if (last && typeof last.t === "string") last.t = last.t.replace(/[ \t]+$/, "");
    // A mark can also land in its OWN seg right after a formatting boundary (e.g. the
    // sentence in one run, "[2]" in the next) — glueMarkTail only sees inside one seg,
    // so also glue across a seg boundary when one seg ends in a bare space and the
    // next begins with the mark bracket.
    for (let k = 0; k < segs.length - 1; k++) {
      const cur = segs[k], nxt = segs[k + 1];
      if (!cur || !nxt || typeof cur.t !== "string" || typeof nxt.t !== "string") continue;
      if (/ $/.test(cur.t) && MARK_BRACKET.test(nxt.t.replace(/^[ \t]+/, "").slice(0, 20)) && /^[ \t]*\[/.test(nxt.t)) {
        cur.t = cur.t.replace(/ $/, " ");
      }
    }
  };
  const walk = (arr) => {
    for (const b of arr) {
      if (!b || typeof b !== "object") continue;
      if (Array.isArray(b.segs)) fix(b.segs);
      if (Array.isArray(b.qseg)) fix(b.qseg);
      if (Array.isArray(b.s)) fix(b.s);
      // An exercise/assessment answer (`aseg`/`a`) is rendered inside `highlight()` (the
      // "Possible answer" callout) — an author who padded the answer with a long run of
      // literal spaces to hand-align a trailing mark ("...m/s²)          [2]") gets that
      // run highlighted right along with the text, rendering as a bare colour bar with
      // nothing in it, often bleeding well past the box into the margin. `segs`/`qseg`/`s`
      // already get this same space-collapsing; `aseg`/`a` need it too.
      if (Array.isArray(b.aseg)) fix(b.aseg);
      // A BOX TITLE was the one text path this pass never reached, so an author's stray
      // run of spaces survived into the largest type on the page: the Musical Arts Form 5
      // Teacher's Guide set "LEARNING ACTIVITY 1:   Listening to various European folk
      // music genres" with a three-space gap after the colon, beside forty identical
      // headings with one. The rich segments are fixed alongside the plain string, since
      // they are what the emitter prints.
      if (Array.isArray(b.titleSegs)) fix(b.titleSegs);
      if (Array.isArray(b.headingSegs)) fix(b.headingSegs);
      // …and the gap after a box title's LABEL COLON is exactly one space. `fix` above
      // collapses runs of three or more, deliberately leaving two alone because a double
      // space after a full stop is a convention some authors still keep in prose. Right
      // after "LEARNING ACTIVITY 3:" it is not a convention, it is a slip, and it shows:
      // 24 box titles across ten of the books typeset here set two spaces there beside
      // hundreds of siblings setting one.
      afterLabelColon(b, "title", "titleSegs");
      afterLabelColon(b, "heading", "headingSegs");
      if (typeof b.title === "string") b.title = glueMarkTail(b.title.replace(/[ \t]{3,}/g, " ").replace(/^[ \t]+|[ \t]+$/g, ""));
      if (typeof b.heading === "string") b.heading = glueMarkTail(b.heading.replace(/[ \t]{3,}/g, " ").replace(/^[ \t]+|[ \t]+$/g, ""));
      if (typeof b.q === "string") b.q = glueMarkTail(b.q.replace(/[ \t]{3,}/g, " ").replace(/^[ \t]+|[ \t]+$/g, ""));
      if (typeof b.text === "string") b.text = glueMarkTail(b.text.replace(/[ \t]{3,}/g, " ").replace(/^[ \t]+|[ \t]+$/g, ""));
      if (typeof b.a === "string") b.a = glueMarkTail(b.a.replace(/[ \t]{3,}/g, " ").replace(/^[ \t]+|[ \t]+$/g, ""));
      for (const k of Object.keys(b)) if (Array.isArray(b[k])) walk(b[k]);
    }
  };
  walk(blocks);
}
// Split every segment carrying a mark-allocation bracket into pieces around that
// bracket, with a `{fr: true}` filler segment (seg() in generic-template.typ
// renders it as `h(1fr)`) inserted right before it — consuming whatever room is
// left on the CURRENT line so the bracket lands flush against the column's right
// edge and whatever text follows it wraps onto a fresh line, exam-paper style.
// normaliseSpacing() above already guaranteed exactly one glued space (or none,
// at a segment's own start) immediately before every bracket; that leading space
// is dropped here since the fractional space replaces it visually. Must run LAST,
// once no further pass needs every segment to carry a plain `.t` string — several
// earlier passes (splitAnswerLabels, normaliseQuestionMarkBold, box detection…)
// read `.t` on every segment in a run.
const MARK_BRACKET_G = /[ \t]?\[\s*\d+(?:\s*marks?)?\s*\]/gi;
function splitMarksToFr(segs) {
  if (!Array.isArray(segs)) return segs;
  // A mark-scheme summary line ("Suggested marks: a) [3 marks], b) [3 marks]") lists the
  // allocation for each part in one sentence. Its brackets are not the line's own mark, so
  // they stay inline: flushing each one right broke the line after every bracket and left
  // "a), [3 marks]" with the comma moved in front (Agricultural Science Form 5 TG, round 2).
  const plain = segs.map((s) => (s && typeof s.t === "string" && !s.m ? s.t : "")).join("");
  if (/^\s*(?:suggested\s+)?marks?\s*:/i.test(plain)) return segs;
  // First pass: flatten into a linear stream of {mark:false, seg} text pieces and
  // {mark:true, seg} bracket pieces, in order, across every original segment —
  // needed so the second pass can tell whether a bracket has any REAL text still
  // to come anywhere later in the run, not just later within its own segment.
  const pieces = [];
  for (const s of segs) {
    if (!s || typeof s.t !== "string" || s.m || !MARK_BRACKET.test(s.t)) { pieces.push({ mark: false, seg: s }); continue; }
    let last = 0, m;
    MARK_BRACKET_G.lastIndex = 0;
    while ((m = MARK_BRACKET_G.exec(s.t))) {
      const before = s.t.slice(last, m.index);
      if (before) pieces.push({ mark: false, seg: { ...s, t: before } });
      // The bracket is one unit: its inner space is a no-break space, or a sub-part
      // whose words fill the line wraps "[1" and "mark]" onto two lines (Commerce
      // Form 2 LB, round 1, Topic 2.1 assessment Q15 (ii)).
      pieces.push({ mark: true, seg: { ...s, t: m[0].replace(/^[ \t]+/, "").replace(/\s+/g, " ") } });
      last = m.index + m[0].length;
    }
    const rest = s.t.slice(last);
    if (rest) pieces.push({ mark: false, seg: { ...s, t: rest } });
  }
  // Second pass: a mark with more real (non-whitespace) text still coming later in
  // the run forces a line break right after it — so it always lands at the column's
  // edge with whatever follows starting fresh below it, even mid-sentence — while a
  // mark that's the last real content just gets the flush-right treatment with no
  // break (no trailing blank line under the final mark of an answer).
  const out = [];
  for (let i = 0; i < pieces.length; i++) {
    const p = pieces[i];
    if (!p.mark) { out.push(p.seg); continue; }
    // Punctuation the manuscript typed straight after the bracket ("Explanation [4 marks]:
    // Traits must…", "…over generations [2 marks].") belongs to the words before it. Left
    // where it was, it counted as text still to come, so the forced break stranded a lone
    // ":" or "." on a line of its own (Agricultural Science Form 5 TG, Topics 5.2-5.3).
    // Move it in front of the bracket, onto the last text seg already emitted.
    const nx = pieces[i + 1];
    const punct = nx && !nx.mark && typeof nx.seg.t === "string" ? /^[ \t]*([:;,.]+)(?!\.)/.exec(nx.seg.t) : null;
    const prevIdx = out.length - 1;
    if (punct && prevIdx >= 0 && out[prevIdx] && typeof out[prevIdx].t === "string") {
      out[prevIdx] = { ...out[prevIdx], t: out[prevIdx].t.replace(/[ \t ]+$/, "") + punct[1] };
      nx.seg = { ...nx.seg, t: nx.seg.t.slice(punct[0].length) };
    }
    out.push({ fr: true });
    out.push(p.seg);
    const hasMoreText = pieces.slice(i + 1).some((q) => !q.mark && (q.seg.t || "").trim());
    if (hasMoreText) {
      out.push({ brk: true });
      // Drop the leading space the manuscript had between the bracket and the next
      // word (it belonged to the old inline layout) — the forced break already
      // starts a fresh line, so that space would otherwise indent the line's start.
      const nxt = pieces[i + 1];
      if (nxt && !nxt.mark && typeof nxt.seg.t === "string") nxt.seg = { ...nxt.seg, t: nxt.seg.t.replace(/^[ \t]+/, "") };
    }
  }
  return out;
}
function applyMarkFlushRight(blocks) {
  const walk = (arr) => {
    for (const b of arr) {
      if (!b || typeof b !== "object") continue;
      if (Array.isArray(b.segs)) b.segs = splitMarksToFr(b.segs);
      if (Array.isArray(b.qseg)) b.qseg = splitMarksToFr(b.qseg);
      if (Array.isArray(b.s)) b.s = splitMarksToFr(b.s);
      if (Array.isArray(b.aseg)) b.aseg = splitMarksToFr(b.aseg);
      for (const k of Object.keys(b)) if (Array.isArray(b[k])) walk(b[k]);
    }
  };
  walk(blocks);
}
// Inside an End-of-Unit Assessment the paper is split into skill sections
// ("Listening and speaking", "Reading and writing"). Authors type these as ordinary
// sentences, so they render at body weight and the learner cannot see where one
// section ends and the next begins. Bold them wherever they stand alone as a line
// inside an assessment box. Runs for EVERY book.
// Teacher's Guides write each exercise/assessment answer INLINE after the question,
// tagged with a bold "Possible Answer:" / "Expected Answer:" / "Answer:" label — so the
// question, label and answer glue into one run of prose that a teacher can't scan. Split
// each question's runs at that label: the question stays in `qseg`, and everything after
// the label moves to `aseg` (the label itself is dropped — the answer renderer re-adds a
// "Possible answer:" tag and sets the answer on its own highlighted line). Runs for every
// exercise/assessment question (and answer-bearing lead-in, promoted to a question).
// An answer label opening a LINE — "Possible Answer:", "Expected Response:". Shared by
// the exercise path below and by stripStrayAnswerLabels(), because house style is that no
// expected answer anywhere in these books prints a label of its own; the answer is set
// in italic and that is what marks it. Matching only at a line start leaves a genuine
// mention in running prose ("accept any possible answer: see the syllabus") alone.
// "performance" belongs in the noun list because a practical subject words its model
// answer that way: a Teacher's Guide exercise that asks the learner to DO something
// ("Draw children in a relay race.") answers with "Expected Performance: Learner draws
// children appropriately…". That is the same element as the "Expected Answer:" line
// sitting beside it — the Grade 1 CTS Teacher's Guide printed both inside one exercise
// box, the answer bare and italic and the performance bold-labelled and roman.
const ANSWER_LABEL_RE = /^\s*(possible|expected|sample|suggested|model)\s*(answers?|responses?|performances?)\s*:\s*/i;
// The same label with NOTHING after it on the line is a different animal: some
// manuscripts head a lesson-spec FIELD with "Expected Performance:" and set the
// descriptor beneath it, and that heading has to survive. So the pass that drops a
// lone label and italicises the run below it keeps to the answer nouns only.
const ANSWER_LABEL_ALONE_RE = /^\s*(possible|expected|sample|suggested|model)\s*(answers?|responses?)\s*:\s*/i;
// Strip every such label from a run of segments. `atStart` says whether the run's FIRST
// segment already counts as the beginning of a line: true for a standalone paragraph,
// false inside an exercise answer whose opening label was another pass's job.
function stripAnswerLabelRuns(segs, atStart) {
  if (!Array.isArray(segs) || !segs.length) return segs;
  let lineStart = atStart;   // is the next character the start of a line?
  let eating = false;        // a label was just removed — swallow the blanks left behind
  let changed = false;
  const out = [];
  for (const s of segs) {
    if (!s || s.m || typeof s.t !== "string") { out.push(s); lineStart = false; eating = false; continue; }
    // Walk the run LINE BY LINE. A Word soft break and the label it introduces usually
    // land in the same run ("…carrying out duties.\nPossible Answer: Responsibility"),
    // so a test that only looks at the run's first character never sees the label at all.
    const parts = s.t.split("\n");
    for (let i = 0; i < parts.length; i++) {
      if (i > 0) { lineStart = true; eating = false; }
      let p = parts[i];
      if (lineStart && ANSWER_LABEL_RE.test(p)) {
        p = p.replace(ANSWER_LABEL_RE, "");
        changed = true;
        eating = true;   // the label is often its own bold run, leaving "" behind
      } else if (eating) {
        // a lone space run after the label would otherwise indent the line it now opens
        const q = p.replace(/^[ \t]+/, "");
        if (q !== p) { changed = true; p = q; }
      }
      if (p !== "") { eating = false; lineStart = false; }
      parts[i] = p;
    }
    const t = parts.join("\n");
    out.push(t === s.t ? s : { ...s, t });
  }
  return changed ? out : segs;
}
function splitAnswerLabels(blocks) {
  // a run that is ENTIRELY the answer label (its own bold run, e.g. "Possible Answer:")
  const LABEL_FULL = /^\s*(possible|expected|sample|suggested|model)?\s*(answers?|responses?)\s*:?\s*$/i;
  // the label appearing INLINE inside a run ("…life? Possible Answer: Art is…"). The
  // prefix word is REQUIRED here so a bare "answer:" inside a question never trips it.
  const LABEL_INLINE = /\b(possible|expected|sample|suggested|model)\s*(answers?|responses?)\s*:\s*/i;
  const plainOf = (segs) => segs.map((s) => s.t).join("");
  // Split a run array at the answer label into [questionSegs, answerSegs] (label dropped),
  // or null when the runs carry no answer to peel off.
  const cut = (segs, colonIsLabel = false) => {
    let qSegs = null, aSegs = null;
    const idx = segs.findIndex((s) => s && !s.m && LABEL_FULL.test(s.t || ""));
    if (idx >= 0) {
      qSegs = segs.slice(0, idx);
      aSegs = segs.slice(idx + 1);
    } else {
      for (let i = 0; i < segs.length; i++) {
        const s = segs[i]; if (!s || s.m) continue;
        const m = (s.t || "").match(LABEL_INLINE);
        if (!m) continue;
        const before = s.t.slice(0, m.index);
        // The label only marks a real inline Q&A split when it follows an actual
        // question/prompt (ending ., ?, or !) or nothing at all — not when it's mid-
        // phrase inside the manuscript's own prose. E.g. a "How to Use This Guide" step
        // labelled "Use possible answers:" (the whole phrase is the manuscript's OWN
        // bold list-item label) matched here, splitting the sentence-fragment "Use" off
        // as a bogus question and mangling the plural "answers" to look like an
        // answer-key tag. Require terminal punctuation right before the match.
        const priorTrim = (segs.slice(0, i).map((x) => x.t || "").join("") + before).trim();
        if (priorTrim && !/[.?!]$/.test(priorTrim)) continue;
        const after = s.t.slice(m.index + m[0].length);
        qSegs = segs.slice(0, i).concat(before.trim() ? [{ ...s, t: before }] : []);
        aSegs = (after.trim() ? [{ ...s, b: false, t: after }] : []).concat(segs.slice(i + 1));
        break;
      }
    }
    // A label whose only "remainder" is trailing whitespace (a manuscript's stray
    // spaces after a bold heading run, e.g. "Expected Responses  " typed as its own
    // box subheading with two trailing spaces as a separate, non-bold run) is not a
    // real inline answer — treating a non-empty-but-blank aSegs as one promoted this
    // heading to its own "q" with a visibly empty "Possible answer:" line floating
    // under it (Physics Form 2 TG's four-stroke-cycle exercise). Require actual text.
    // On the plain-paragraph path (colonIsLabel), a remainder that is only the label's own
    // colon, typed as a run of its own (bold "Possible responses" then plain ": "), is not
    // an answer: the colon belongs to the label, and cutting there emptied the line — five
    // answer headings in the activity boxes of the RE Form 3 Teacher's Guide printed as
    // blank gaps. Paragraphs only: the exercise path is left exactly as it was, since books
    // already reviewed (Geography Form 1 TG) are laid out on its behaviour.
    if (!aSegs || !aSegs.map((s) => s.t || "").join("").replace(colonIsLabel ? /^\s*:\s*/ : /^$/, "").trim()) return null;
    if (qSegs.length) qSegs[qSegs.length - 1] = { ...qSegs[qSegs.length - 1], t: qSegs[qSegs.length - 1].t.replace(/\s+$/, "") };
    // The label's colon is sometimes typed as the START of the NEXT run instead of
    // the end of the label run itself (a formatting-boundary quirk: bold "Answer",
    // then non-bold ": Angola shows..."). idx-branch only strips the label RUN, so
    // that leading colon survives onto aSegs[0] and leaks through as "Possible
    // answer: : Angola shows...". Strip it along with any leading whitespace.
    aSegs[0] = { ...aSegs[0], t: aSegs[0].t.replace(/^\s*:?\s*/, "") };
    return [qSegs, aSegs];
  };
  // An exercise/assessment question part: move the answer runs to `aseg` (the template
  // then sets them on their own highlighted "Possible answer:" line).
  // A question whose runs END with the answer label and nothing after it — the answer
  // is the list that FOLLOWS, not text on the same line ("State two advantages of using
  // this technique before sending the report.Expected answer:" with the two advantages
  // as the next list items). cut() rightly refuses that (its remainder is empty), but
  // the label was then left in the question and printed, so one exercise showed answers
  // unlabelled for most of its items and a stray "Expected answer:" on the one item
  // whose answer was a list. Trim the label off; the answer below still reads as the
  // answer. Deliberately narrow: only when real question text ending in terminal
  // punctuation precedes the label, which is what keeps a manuscript's own standalone
  // "Expected Responses" box heading (Physics Form 2 TG) out of scope.
  const trimTrailingLabel = (segs) => {
    if (!Array.isArray(segs) || !segs.length) return null;
    for (let i = segs.length - 1; i >= 0; i--) {
      const s = segs[i]; if (!s || s.m || typeof s.t !== "string") continue;
      const m = s.t.match(LABEL_INLINE);
      if (!m) { if (s.t.trim()) return null; continue; }   // label must be in the LAST text run
      if (s.t.slice(m.index + m[0].length).trim()) return null;      // text after it → cut() handles
      if (segs.slice(i + 1).some((x) => (x && x.t || "").trim())) return null;
      const before = s.t.slice(0, m.index);
      const prior = (segs.slice(0, i).map((x) => x.t || "").join("") + before).trim();
      if (!prior || !/[.?!]$/.test(prior)) return null;
      const out = segs.slice(0, i);
      if (before.trim()) out.push({ ...s, t: before.replace(/\s+$/, "") });
      return out.length ? out : null;
    }
    return null;
  };
  // An answer label the manuscript typed INSIDE an already-multi-line answer
  // ("Honesty\nii. ____ means carrying out duties…\nPossible Answer: Responsibility")
  // never reaches cut(): by then the part already has its `aseg`, so the label just
  // rides along as literal text and prints. The book then shows the same element two
  // ways inside one exercise — the first sub-answer bare, the next two tagged. On the
  // RE Form 2 Teacher's Guide that was Exercises 13 & 14 and both End-of-Topic
  // assessments, where "a) Justice" answered plainly and "b) Injustice" carried a
  // "Possible Answer:" tag on the very next line. No answer prints a label anywhere
  // else in these books (the answer-key box's own heading already says these are the
  // answers — see `answer()` in generic-template.typ), so strip it here too. The answer's
  // own FIRST line was cut()'s job, not ours, so start mid-line.
  const stripInnerLabels = (segs) => stripAnswerLabelRuns(segs, false);
  const splitPart = (p) => {
    if (!Array.isArray(p.qseg) || !p.qseg.length) return;
    if (Array.isArray(p.aseg) && p.aseg.length) return;             // already split
    const c = cut(p.qseg);
    if (!c) {
      const trimmed = trimTrailingLabel(p.qseg);
      if (trimmed) { p.qseg = trimmed; p.q = plainOf(trimmed); }
      return;
    }
    p.qseg = c[0]; p.q = plainOf(c[0]);
    p.aseg = c[1]; p.a = plainOf(c[1]);
    // a lead-in that turned out to carry its own answer is really a question — promote it
    // so the answer path (which only runs for "q" parts) actually renders it.
    if (p.kind === "lead") { p.kind = "q"; if (p.marker == null) p.marker = ""; }
  };
  // A plain paragraph / list item that reads "Question? Possible Answer: text" (an
  // assessment the manuscript left un-boxed, as flowing numbered paragraphs): keep it one
  // block, but break the answer onto its own line, set in italic, so it reads like the
  // boxed exercises instead of one glued sentence.
  // NO LABEL. House style is that an expected answer is marked by the italic and by
  // nothing else — no highlight, and no tag in front of it, anywhere in a book. This
  // pass used to drop the manuscript's own label and write a bold "Possible answer: "
  // back in its place, which is the one thing the rule forbids. Worse, when the
  // manuscript puts the answer in its OWN paragraph (the Grade 1 CTS Teacher's Guide
  // writes "Expected Answer: …" as the line after each question), the re-added tag
  // opened the paragraph — exactly the position stripStrayAnswerLabels deliberately
  // leaves alone, since a label out in prose there is the writer addressing the
  // teacher — so the engine's own tag was immune to the pass that removes labels.
  const splitPara = (b) => {
    const segs = b.segs;
    if (!Array.isArray(segs) || !segs.length) return;
    const c = cut(segs, true);
    if (!c) return;
    const [qSegs, aSegs] = c;
    // The leading newline breaks the answer off the question that precedes it ON THE
    // SAME LINE. When the manuscript instead puts the answer in its OWN paragraph
    // ("What is division?" as one paragraph, "Possible Response: Division is…" as the
    // next), cut() returns an EMPTY qSegs — there is no question here to break away
    // from — and that newline lands at the very start of the paragraph, printing a
    // blank line above every single answer in the book. On the Religious Education
    // Form 2 Teacher's Guide that is 221 answers, each one floating a line below its
    // question instead of sitting under it.
    // This is the same defect the `hasQ` guard in generic-template.typ's qaparts
    // already prevents on the exercise/assessment path ("must not force a blank first
    // line before the answer"); it simply was never applied on this one.
    const leadIn = plainOf(qSegs).trim() ? "\n" : "";
    const ans = aSegs.map((s) => (s.m ? s : { ...s, it: true }));
    if (leadIn) {
      const k = ans.findIndex((s) => s && !s.m && typeof s.t === "string");
      if (k >= 0) ans[k] = { ...ans[k], t: leadIn + ans[k].t };
      else ans.unshift({ t: leadIn, b: false, it: false, c: null });
    } else {
      // No question of its own in this block — it is nothing but the answer, so the
      // question is the block above it. Flag it for uniformQuestionLines(), which
      // needs to find those questions once the label that identified them is gone.
      b.ansline = true;
    }
    b.segs = qSegs.concat(ans);
  };
  const walk = (arr) => {
    for (const b of arr) {
      if (!b || typeof b !== "object") continue;
      if ((b.t === "exercise" || b.t === "assessment") && Array.isArray(b.parts)) {
        for (let i = 0; i < b.parts.length; i++) {
          const p = b.parts[i];
          if (!p || (p.kind !== "q" && p.kind !== "lead")) continue;
          const wasLead = p.kind === "lead";
          splitPart(p);
          if (Array.isArray(p.aseg) && p.aseg.length) {
            const cleaned = stripInnerLabels(p.aseg);
            if (cleaned !== p.aseg) { p.aseg = cleaned; p.a = plainOf(cleaned); }
          }
          // A "lead" whose ENTIRE content was just the bare label ("Answer:" as its
          // own run, nothing of its own before it) has no real question text —
          // splitPart still promotes it to "kind: q" so the answer path renders it,
          // which left a phantom row: an EMPTY question line (its own marker gutter
          // and v(qgap) gap) sitting between the real question above and its answer,
          // the "big gap" a manuscript that writes the label as its own paragraph
          // (rather than gluing it onto the question) triggers. Glue the answer onto
          // the immediately preceding un-answered question instead, and drop this
          // now-redundant phantom part, so the gap matches every other question.
          if (wasLead && p.kind === "q" && !(p.q || "").trim() && Array.isArray(p.aseg) && p.aseg.length) {
            const prev = b.parts[i - 1];
            if (prev && prev.kind === "q" && !prev.a && !(prev.aseg && prev.aseg.length)) {
              prev.a = p.a;
              prev.aseg = p.aseg;
              b.parts.splice(i, 1);
              i--;
            }
          }
        }
        // A manuscript sometimes tucks a SECOND, unnumbered question into an already-
        // answered exercise item (e.g. item 3's box also asks "How can communities
        // encourage...?" right after item 3's own Q&A) — with the label "Answer:"
        // typed as its OWN paragraph rather than glued onto that second question. The
        // question survives the loop above as a bare `lead` (nothing in its own runs
        // to cut), while its answer paragraph — label and all — becomes its own blank-
        // marker `q` (the label-cut above promotes any lead-that-turns-out-to-carry-an-
        // answer to kind "q"). The earlier merge only reattaches such a blank answer to
        // an UNANSWERED preceding question, so when the preceding one is already
        // answered (our case) the two sit as separate rows with a `lead`-sized gap
        // between them meant for a genuine section intro, not a tight Q&A pair. Glue a
        // real-text, still-unanswered lead directly to the very next blank-question
        // answer instead, so it reads as one question/answer pair like its siblings.
        for (let i = 0; i < b.parts.length - 1; i++) {
          const lead = b.parts[i], next = b.parts[i + 1];
          if (lead.kind !== "lead" || lead.divider || !(lead.q || "").trim()) continue;
          if (next.kind !== "q" || (next.q || "").trim() || !(next.aseg && next.aseg.length)) continue;
          b.parts[i] = { kind: "q", q: lead.q, qseg: lead.qseg, a: next.a, aseg: next.aseg, marker: "", depth: 0 };
          b.parts.splice(i + 1, 1);
        }
      } else if ((b.t === "para" || b.t === "listitem") && Array.isArray(b.segs)) {
        splitPara(b);
      }
      for (const k of Object.keys(b)) if (Array.isArray(b[k])) walk(b[k]);
    }
  };
  walk(blocks);
}
// Split a run of segments into one array per line, breaking at the "\n" a Word soft
// line break (<w:br/>) becomes. Math segments are opaque and never split.
function segsToLines(segs) {
  const lines = [[]];
  for (const s of segs || []) {
    if (!s) continue;
    if (s.m || typeof s.t !== "string") { lines[lines.length - 1].push(s); continue; }
    const parts = s.t.split("\n");
    for (let i = 0; i < parts.length; i++) {
      if (i > 0) lines.push([]);
      if (parts[i] !== "") lines[lines.length - 1].push({ ...s, t: parts[i] });
    }
  }
  return lines.filter((l) => l.some((x) => x.m || (x.t || "").trim()));
}
const ROMAN_SEQ = ["i", "ii", "iii", "iv", "v", "vi", "vii", "viii", "ix", "x", "xi", "xii"];
// Some Teacher's Guides type a multi-part question as ONE Word paragraph, its parts
// separated by soft line breaks rather than by real list items:
//
//   "Define the following terms:⏎a) Justice"     ← the whole thing is question `1.`
//   "Justice is fairness…⏎b) Injustice⏎Injustice occurs…"   ← and this the answer
//
// Nothing here is malformed to Word, but the importer sees one question with one long
// answer, so the parts print flush against the lead-in while the very same construct
// typed as separate paragraphs elsewhere in the same book renders as proper indented
// a)/b) rows with their answers hanging under them. The RE Form 2 Teacher's Guide has
// it both ways within a few pages (Exercise 10 correct, End-of-Topic 5 Assessment and
// Exercises 13 & 14 folded). Unfold it: the lead-in keeps the question's own number,
// and each lettered/roman/numbered part becomes a real depth-1 part carrying the lines
// that follow it as its answer — the shape the rest of the book already uses.
//
// Deliberately narrow. The fold is only recognised when the question's LAST line opens
// with a part marker and the answer carries the markers that CONTINUE that sequence
// (a→b→c, i→ii→iii, 1→2→3) in the same punctuation style, which ordinary prose that
// happens to begin "I. " or "A." cannot satisfy.
// A numbered run the writer typed inside ONE paragraph, its items separated by soft
// line breaks rather than by real list items:
//
//   "TIPS TO THE TEACHER:⏎1. Start by asking learners…⏎2. Explain the meaning…"
//
// Word is perfectly happy with that, but the importer sees a single paragraph, so the
// run printed as ordinary prose: every item wrapped flush to the left margin and its
// second line ran back underneath its own number, while the very same list typed as
// real Word list items a few lines earlier hung correctly in a marker column. One
// element, two appearances — and house style is that a numbered sentence never lets
// its next line start where the number is. Unfold the run into real `listitem`s and
// the existing marker/text grid gives every one of them the hanging indent.
//
// Deliberately narrow, and narrow in the same way splitFoldedSubParts() is: the run is
// only recognised when TWO OR MORE markers CONTINUE a sequence (1→2→3, a→b→c, i→ii→iii)
// in one punctuation style. Ordinary prose that happens to open a line with "I. " or a
// single stray "1." cannot satisfy that, so nothing is unfolded on the strength of one
// marker alone. Any text before the first marker stays behind as its own paragraph —
// that is the lead-in ("TIPS TO THE TEACHER:"), which is not part of the list.
function splitNumberedRuns(blocks) {
  const MARK = /^\s*(\(?)([A-Za-z]|[ivxIVX]{1,4}|\d{1,2})([.)])\s+/;
  const follows = (a, b) => {
    if (a.open !== b.open || a.close !== b.close) return false;
    const x = a.core, y = b.core;
    if (/^\d+$/.test(x) && /^\d+$/.test(y)) return Number(y) === Number(x) + 1;
    if (/^\d+$/.test(x) || /^\d+$/.test(y)) return false;
    const sameCase = (x === x.toLowerCase()) === (y === y.toLowerCase());
    if (!sameCase) return false;
    const ri = ROMAN_SEQ.indexOf(x.toLowerCase());
    if (ri >= 0 && ROMAN_SEQ[ri + 1] === y.toLowerCase()) return true;
    return x.length === 1 && y.length === 1 && y.charCodeAt(0) === x.charCodeAt(0) + 1;
  };
  // Split a run of segments into lines at every soft break, keeping each line's own runs
  // (and their bold/italic) intact, so an unfolded item keeps the formatting it had.
  const toLines = (segs) => {
    const lines = [[]];
    for (const s of segs) {
      if (!s || s.m || typeof s.t !== "string") { lines[lines.length - 1].push(s); continue; }
      const parts = s.t.split("\n");
      parts.forEach((p, i) => {
        if (i > 0) lines.push([]);
        if (p !== "") lines[lines.length - 1].push({ ...s, t: p });
      });
    }
    return lines;
  };
  const markOf = (line) => {
    const first = line.find((s) => s && !s.m && typeof s.t === "string" && s.t.trim());
    if (!first || first !== line[0]) return null;
    const m = first.t.match(MARK);
    return m ? { open: m[1], core: m[2], close: m[3], len: m[0].length, text: m[0].trim() } : null;
  };
  const walk = (arr) => {
    for (let i = 0; i < arr.length; i++) {
      const b = arr[i];
      if (!b || typeof b !== "object") continue;
      for (const k of Object.keys(b)) if (Array.isArray(b[k]) && k !== "segs") walk(b[k]);
      // A Word list item whose own marker opens the run ("a)" from Word's numbering, then
      // "b)"…"e)" typed after soft breaks inside the same item) is the same fold: the typed
      // items printed as loose lines under the hanging "a)" (Civic Education Form 4 LB, p90).
      if (b.t === "listitem" && typeof b.marker === "string" && Array.isArray(b.segs)
          && b.segs.some((s) => s && !s.m && typeof s.t === "string" && s.t.includes("\n"))) {
        const own = (b.marker + " ").match(MARK);
        const lines = toLines(b.segs).filter((l) => l.some((s) => s && (s.m || (s.t || "").trim())));
        const marks = lines.map(markOf);
        const first = own ? { open: own[1], core: own[2], close: own[3] } : null;
        let n = 1;
        while (first && n < marks.length && marks[n] && follows(n === 1 ? first : marks[n - 1], marks[n])) n++;
        if (n >= 2 && !marks[0]) {
          const { marker, segs, ...rest } = b;
          const out = [{ ...b, segs: lines[0] }];
          for (let j = 1; j < n; j++) {
            const body = lines[j].slice();
            body[0] = { ...body[0], t: body[0].t.slice(marks[j].len) };
            out.push({ ...rest, marker: marks[j].text, segs: body.filter((s) => s.m || (s.t || "") !== "") });
          }
          const tail = lines.slice(n);
          if (tail.length) out[out.length - 1].segs.push(...tail.flatMap((l) => [{ t: "\n", b: false, it: false, c: null }, ...l]));
          arr.splice(i, 1, ...out);
          i += out.length - 1;
          continue;
        }
      }
      if (b.t !== "para" || !Array.isArray(b.segs)) continue;
      if (!b.segs.some((s) => s && !s.m && typeof s.t === "string" && s.t.includes("\n"))) continue;
      const lines = toLines(b.segs).filter((l) => l.some((s) => s && (s.m || (s.t || "").trim())));
      const marks = lines.map(markOf);
      // the run has to be a real sequence, not one stray marker
      let best = 0, runAt = -1;
      for (let a = 0; a < marks.length; a++) {
        if (!marks[a]) continue;
        let n = 1;
        while (a + n < marks.length && marks[a + n] && follows(marks[a + n - 1], marks[a + n])) n++;
        if (n > best) { best = n; runAt = a; }
      }
      if (best < 2) continue;
      const out = [];
      const lead = lines.slice(0, runAt);
      if (lead.length) out.push({ ...b, segs: lead.flatMap((l, j) => (j ? [{ t: "\n", b: false, it: false, c: null }, ...l] : l)) });
      for (let j = runAt; j < runAt + best; j++) {
        const mk = marks[j];
        const body = lines[j].slice();
        body[0] = { ...body[0], t: body[0].t.slice(mk.len) };
        out.push({ t: "listitem", marker: mk.text, isList: true, segs: body.filter((s) => s.m || (s.t || "") !== "") });
      }
      const tail = lines.slice(runAt + best);
      if (tail.length) out.push({ ...b, segs: tail.flatMap((l, j) => (j ? [{ t: "\n", b: false, it: false, c: null }, ...l] : l)) });
      arr.splice(i, 1, ...out);
      i += out.length - 1;
    }
  };
  walk(blocks);
}
function splitFoldedSubParts(blocks) {
  const MARK = /^\s*(\(?)([A-Za-z]|[ivxIVX]{1,4}|\d{1,2})([.)])\s+/;
  const markOf = (line) => {
    const first = line.find((s) => s && !s.m && typeof s.t === "string" && s.t.trim());
    if (!first || first !== line[0]) return null;
    const m = first.t.match(MARK);
    return m ? { open: m[1], core: m[2], close: m[3], len: m[0].length } : null;
  };
  // does `b` directly follow `a` in one of the three marker sequences?
  const follows = (a, b) => {
    if (a.open !== b.open || a.close !== b.close) return false;
    const x = a.core, y = b.core;
    if (/^\d+$/.test(x) && /^\d+$/.test(y)) return Number(y) === Number(x) + 1;
    if (/^\d+$/.test(x) || /^\d+$/.test(y)) return false;
    const sameCase = (x === x.toLowerCase()) === (y === y.toLowerCase());
    if (!sameCase) return false;
    const ri = ROMAN_SEQ.indexOf(x.toLowerCase());
    if (ri >= 0 && ROMAN_SEQ[ri + 1] === y.toLowerCase()) return true;
    return x.length === 1 && y.length === 1 && y.charCodeAt(0) === x.charCodeAt(0) + 1;
  };
  const peel = (line, mk) => {
    const out = line.slice();
    out[0] = { ...out[0], t: out[0].t.slice(mk.len) };
    return out.filter((s) => s.m || (s.t || "") !== "");
  };
  const joinLines = (ls) => {
    const out = [];
    ls.forEach((l, i) => { if (i > 0) out.push({ t: "\n", b: false, it: false, c: null }); out.push(...l); });
    return out;
  };
  const plainOf = (segs) => segs.map((s) => (s.m ? "" : s.t)).join("");
  const unfold = (p) => {
    if (p.kind !== "q" || (p.depth || 0) !== 0) return null;
    const qLines = segsToLines(p.qseg);
    const aLines = segsToLines(p.aseg);
    if (qLines.length < 2 || !aLines.length) return null;
    const firstMk = markOf(qLines[qLines.length - 1]);
    if (!firstMk) return null;
    // the lead-in must NOT itself be a marker line, or this is a plain list, not a fold
    if (markOf(qLines[qLines.length - 2])) return null;
    // walk the answer, opening a new sub-part at each marker that continues the sequence
    const subs = [{ mk: firstMk, q: peel(qLines[qLines.length - 1], firstMk), a: [] }];
    for (const line of aLines) {
      const mk = markOf(line);
      if (mk && follows(subs[subs.length - 1].mk, mk)) subs.push({ mk, q: peel(line, mk), a: [] });
      else subs[subs.length - 1].a.push(line);
    }
    if (subs.length < 2) return null;
    const lead = { ...p, qseg: joinLines(qLines.slice(0, -1)), aseg: [], a: "" };
    lead.q = plainOf(lead.qseg);
    const out = [lead];
    for (const s of subs) {
      const qseg = s.q, aseg = s.a.length ? joinLines(s.a) : [];
      out.push({ kind: "q", depth: (p.depth || 0) + 1, marker: s.mk.open + s.mk.core + s.mk.close,
        qseg, q: plainOf(qseg), aseg, a: plainOf(aseg) });
    }
    return out;
  };
  const walk = (arr) => {
    for (const b of arr) {
      if (!b || typeof b !== "object") continue;
      if ((b.t === "exercise" || b.t === "assessment") && Array.isArray(b.parts)) {
        for (let i = 0; i < b.parts.length; i++) {
          const rep = unfold(b.parts[i]);
          if (!rep) continue;
          b.parts.splice(i, 1, ...rep);
          i += rep.length - 1;
        }
      }
      for (const k of Object.keys(b)) if (Array.isArray(b[k])) walk(b[k]);
    }
  };
  walk(blocks);
}
// The same answer label, but outside an exercise question's own `aseg` — sitting in a
// flat run of paragraphs or list items instead. splitAnswerLabels() therefore never saw
// these, and the RE Form 2 Teacher's Guide printed the element two ways on a single
// page: the activity box at the top of printed page 91 tagged its answer, while
// EXERCISE 13 directly beneath it set the very same thing as bare italic. House style is
// that no expected answer prints a label anywhere — the italic is what marks it — so the
// label comes off here too and every answer in a book reads alike.
// WHERE the label may sit depends on where the block is:
//   - inside a box's own `body`, a label OPENING the block is stripped, because an
//     activity's guidance is a flat run of paragraphs whose answers arrive as ordinary
//     blocks led by a bold "Possible answer:" run;
//   - in ordinary running prose, only a label opening a LINE INSIDE the block is. That
//     is the shape a Word soft break leaves when a writer types the answer beneath its
//     own question ("What has keys but cannot open a door?\nPossible answer: A piano.").
//     A paragraph that OPENS with the label out here is still left alone: there it is
//     the writer addressing the teacher, not a tagged answer.
// List items count as well as paragraphs. The Literature in English Form 1 Learner's
// Book sets its two worked riddles as numbered `listitem`s with the answer on a second
// line, and the Home Economics Grade 6 Teacher's Guide writes its end-of-topic answers
// the same way inside an assessment box — a para-only pass missed both.
// Only a block where something survives the label is touched, so a lead-in that is
// nothing but the word "Answer:" is left for the existing passes to deal with rather
// than being emptied to a blank line.
function stripStrayAnswerLabels(blocks) {
  // `inBody` is true only for the blocks nested inside a box's own `body`, and doubles as
  // the `atStart` flag above: in a box the block's first character already counts as the
  // start of a line, out in prose it does not.
  // Set a block's runs in italic — what marks an answer once its label is gone.
  const italicise = (b) => {
    if (Array.isArray(b.segs)) b.segs = b.segs.map((s) => (s && !s.m ? { ...s, it: true } : s));
  };
  const walk = (arr, inBody) => {
    for (let bi = 0; bi < arr.length; bi++) {
      const b = arr[bi];
      if (!b || typeof b !== "object") continue;
      // A whole heading that IS an answer. A manuscript that types its exercises as
      // bold paragraphs rather than as a list leaves each answer as its own bold
      // line ("Expected Answer: turn"), which arrives here as a `head` — so it
      // printed at heading weight with its label intact, while the identical thing
      // written as a paragraph elsewhere in the same book printed as bare italic.
      // Turn it into the italic answer paragraph it is; the label comes off with it.
      if ((b.t === "head" || b.t === "label") && typeof b.text === "string"
          && ANSWER_LABEL_RE.test(b.text)) {
        const rest = b.text.replace(ANSWER_LABEL_RE, "").trim();
        if (rest) {
          b.t = "para";
          b.segs = [{ t: rest, b: false, it: true, c: null }];
          b.plain = rest;
          // Remember that this paragraph is an answer. Nothing in the finished block
          // says so any more once the label is gone — the italic is a style, not a
          // fact — and uniformQuestionLines() needs to know in order to find the
          // question sitting immediately above it.
          b.ansline = true;
          delete b.text;
          continue;
        }
        // The label ALONE, with the answer on the lines below it — the shape an
        // ordering exercise takes ("Expected Answer:" then the steps in order).
        // Dropping the label on its own would leave those lines looking like more of
        // the question's own list, so the run that follows takes the italic instead:
        // the label goes, and the answer is still marked as the answer. Only inside a
        // box, where the run belongs to one exercise and the next heading ends it.
        if (inBody && ANSWER_LABEL_ALONE_RE.test(b.text)) {
          let k = bi + 1;
          while (k < arr.length && (arr[k].t === "para" || arr[k].t === "listitem")) {
            italicise(arr[k]); k++;
          }
          if (k > bi + 1) { arr.splice(bi, 1); bi--; continue; }
        }
      }
      if ((b.t === "para" || b.t === "listitem") && Array.isArray(b.segs)) {
        const cleaned = stripAnswerLabelRuns(b.segs, inBody);
        if (cleaned !== b.segs) {
          const kept = cleaned.filter((s) => s.m || (s.t || "") !== "");
          if (kept.some((s) => s.m || (s.t || "").trim())) {
            b.segs = kept;
            b.plain = kept.map((s) => (s.m ? "" : s.t)).join("");
          }
        }
      }
      for (const k of Object.keys(b)) if (Array.isArray(b[k])) walk(b[k], k === "body");
    }
  };
  walk(blocks, false);
}
// Every discussion question in a book set the same way.
//
// A question that carries an expected answer ("1. What are the learners doing?" with
// the answer on the line beneath) is one recurring element, so it must print one way
// throughout — but a manuscript rarely types it one way. The Grade 1 CTS Teacher's
// Guide bolds the question line in 196 places and leaves it plain in 64, and three of
// its fifty-nine "Let's Talk and Learn" sections do BOTH on a single page: some
// questions standing out as headings, the next sitting in body text, with identical
// italic answers under each. The engine was faithfully reproducing that, which is the
// inconsistency rather than a rendering of it.
//
// So decide once for the whole document and apply it everywhere. A question is found
// by the answer beneath it (flagged by stripStrayAnswerLabels above) rather than by
// any label wording, which keeps this free of one book's vocabulary: whatever a book
// calls its discussion sections, the pairs look the same. The majority treatment
// wins, so a book whose questions are mostly plain stays plain and one whose
// questions are mostly headings — as here — sets them all as headings.
// An answer that runs to a second line arrives as an INDENTED lead part sitting right
// after the question it answers — the manuscript typed it as its own paragraph, so the
// importer could only hang the first half off the question as its `aseg`. The two halves
// then print differently: `answer()` italicises what it holds, while the lead renders as
// ordinary roman, so one answer reads in two faces ("Concert Pitch: C – D – E – G" in
// italic, "English Horn Part (written a perfect fifth higher): G – A – B – D" in roman,
// directly beneath it; and "(Other acceptable examples may be given)." roman under an
// italic answer). An indented lead already MEANS "this continues the part above" — the
// template pads it to the question's own column for exactly that reason — so when the
// part above carries an answer, this is the rest of that answer and takes its italic.
// Narrow by construction: a lead that is a fresh instruction is not indented, and a
// question with no answer key leaves its followers alone.
function italiciseAnswerTails(blocks) {
  const walk = (arr) => {
    for (const b of arr || []) {
      if (!b || typeof b !== "object") continue;
      const parts = Array.isArray(b.parts) ? b.parts : null;
      if (parts) {
        for (let i = 1; i < parts.length; i++) {
          const p = parts[i], prev = parts[i - 1];
          if (!p || p.kind !== "lead" || !p.indent) continue;
          if (!prev || prev.kind !== "q") continue;
          const hasAnswer = (prev.a || "").trim() || (prev.aseg || []).some((s) => (s.t || "").trim());
          if (!hasAnswer) continue;
          for (const s of p.qseg || []) if (!s.m) s.it = true;
        }
      }
      for (const k of Object.keys(b)) if (Array.isArray(b[k])) walk(b[k]);
    }
  };
  walk(blocks);
}

function uniformQuestionLines(blocks) {
  const QMARK = /^\(?\d{1,2}[.)]\s+\S/;
  const found = [];                     // [{arr, i}] — every question with an answer under it
  const walk = (arr) => {
    for (let i = 1; i < arr.length; i++) {
      const b = arr[i], q = arr[i - 1];
      if (b && b.ansline && q && typeof q === "object") {
        const text = q.t === "head" || q.t === "label" ? (q.text || "") : blockPlain(q);
        if (QMARK.test(String(text).trim())) found.push({ arr, i: i - 1 });
      }
    }
    for (const b of arr) {
      if (!b || typeof b !== "object") continue;
      for (const k of Object.keys(b)) if (Array.isArray(b[k])) walk(b[k]);
    }
  };
  walk(blocks);
  if (found.length < 4) return;         // too few to call a house pattern
  let heads = 0;
  for (const f of found) { const t = f.arr[f.i].t; if (t === "head" || t === "label") heads++; }
  const wantHead = heads * 2 >= found.length;
  for (const f of found) {
    const b = f.arr[f.i];
    const isHead = b.t === "head" || b.t === "label";
    if (isHead === wantHead) continue;
    if (wantHead) {
      const text = blockPlain(b).trim();
      if (!text) continue;
      f.arr[f.i] = { t: "head", text };
    } else {
      const text = (b.text || "").trim();
      if (!text) continue;
      f.arr[f.i] = { t: "para", segs: [{ t: text, b: false, it: false, c: null }], plain: text };
    }
  }
}
// A sub-heading that only repeats the unit heading directly above it. Writers produce
// this whenever they type the unit's subject twice — once on the unit line and again as
// the first sub-topic — and it also appears the moment a unit that was left untitled
// ("UNIT THREE") is given the subject its first sub-topic already carried. Either way
// the opener reads "UNIT THREE: WRITTEN LITERATURE" with "WRITTEN LITERATURE" set
// immediately beneath it, and the contents lists the same words twice, indented under
// themselves. Drop the echo: the unit heading already says it.
// Deliberately narrow. The echo must sit IMMEDIATELY under its unit heading with nothing
// in between, and must match either the whole unit heading or the subject after its
// "UNIT THREE:" / "TOPIC 2 –" style prefix. A sub-topic that merely starts with the same
// words ("WRITTEN LITERATURE IN ZAMBIA") is a real heading and is left alone.
function dropUnitTitleEcho(blocks) {
  const norm = (s) => String(s || "").replace(/\s+/g, " ").replace(/^[\s:–—-]+/, "").replace(/[\s.:–—-]+$/, "").toUpperCase();
  // the part after "UNIT THREE:" / "TOPIC 2 –" — "" when the heading carries no subject
  const subjectOf = (t) => {
    const m = String(t || "").match(/^\s*(?:UNIT|TOPIC|CHAPTER)\b[^:–—-]*[:–—-]\s*(.+)$/i);
    return m ? m[1] : "";
  };
  const walk = (arr) => {
    for (let i = 0; i < arr.length - 1; i++) {
      const a = arr[i], b = arr[i + 1];
      if (!a || !b || typeof a !== "object" || typeof b !== "object") continue;
      if (a.t !== "h1" || (b.t !== "h2" && b.t !== "h3" && b.t !== "head")) continue;
      const bt = norm(b.text);
      if (!bt) continue;
      if (bt === norm(a.text) || bt === norm(subjectOf(a.text))) { arr.splice(i + 1, 1); i--; }
    }
    for (const b of arr) {
      if (!b || typeof b !== "object") continue;
      for (const k of Object.keys(b)) if (Array.isArray(b[k])) walk(b[k]);
    }
  };
  walk(blocks);
}
function boldAssessmentSections(blocks) {
  const SEC = /^(listening\s+and\s+speaking|reading\s+and\s+writing|listening\s*&\s*speaking|reading\s*&\s*writing)\s*[:.]?$/i;
  const walk = (arr) => {
    for (const b of arr) {
      if (!b || typeof b !== "object") continue;
      if (b.t === "framedsection" && b.kind === "asmt" && Array.isArray(b.body)) {
        for (const it of b.body) {
          if (!it || !Array.isArray(it.segs)) continue;
          const txt = it.segs.map((s) => s.t).join("").trim();
          // These strand sub-headings are made bold here; the manuscript often ALSO
          // underlines them, which is redundant once they are bold — drop the underline.
          if (SEC.test(txt)) for (const s of it.segs) { s.b = true; s.u = false; }
        }
      }
      for (const k of Object.keys(b)) if (Array.isArray(b[k])) walk(b[k]);
    }
  };
  walk(blocks);
}
// Every topic opens with an "Introduction" sub-head. Most manuscripts style it
// bold so it is detected as a label, but occasionally the author leaves it as
// plain body text and it renders un-bolded, inconsistent with its sibling topics.
// Promote a lone "Introduction" paragraph to a bold label so every topic matches.
function labelIntroductions(blocks) {
  for (const b of blocks) {
    if (b.t !== "para" || !b.segs) continue;
    const txt = b.segs.map((s) => s.t).join("").trim();
    if (/^introduction$/i.test(txt)) { b.t = "head"; b.text = txt; delete b.segs; }
  }
}
// A competence line already carries its own number — the curriculum code it opens
// with ("2.2.1.1 Prepare the Trial Balance"). When the author ALSO typed it as a
// Word numbered list, it renders with an ordinal in front of that code, reading
// "1. 2.2.1.1 Prepare the Trial Balance"; when they didn't, the same line renders
// clean. Manuscripts are inconsistent about this within a single book — the
// Accounting Form 2 Learner's Book numbers five of its six Specific Competences
// blocks and leaves the sixth plain — so the identical element looked different
// from sub-topic to sub-topic. Drop the redundant ordinal and let every competence
// line render the same way: as its code plus its text.
// Narrow by design. Only a MULTI-LEVEL code counts (three or more components, the
// shape a competence code always has), so an ordinary numbered list that happens to
// begin "1.5 million people…" keeps its marker, and so does a two-part section
// number. A bulleted competence keeps its bullet — only ordinals are redundant.
function unnumberCompetenceCodes(blocks) {
  const CODE = /^\s*\d+(?:\.\d+){2,}\b/;
  const walk = (arr) => {
    for (const b of arr) {
      if (!b || typeof b !== "object") continue;
      if (b.t === "listitem" && b.marker && b.marker !== "•") {
        const txt = (b.segs || []).map((s) => s.t).join("");
        // Rendered as a plain paragraph, which is exactly what the un-numbered
        // instances of the same element already produce — so the two match.
        if (CODE.test(txt)) { b.t = "para"; delete b.marker; delete b._sub; delete b.isList; }
      }
      for (const k of Object.keys(b)) if (Array.isArray(b[k])) walk(b[k]);
    }
  };
  walk(blocks);
}
// Primary Learner's Books: strip the teacher/curriculum scaffolding young readers do
// not need — Sub-Topic headings, the "Specific Competence" blocks (label + "In this
// section you will learn to:" + the numbered competence codes), and the ACRONYMS /
// GLOSSARY / LIST OF FIGURES / REFERENCES sections (each an h1 running to the next h1).
// The main TOPIC headings and all real teaching content are kept. Returns a new list;
// a no-op for anything not present. Author-facing content in TEACHER'S guides is left
// untouched (the caller only invokes this for Learner's Books).
// Vertical column arithmetic. The author stacks the sum in a matrix over a fraction
// bar — `frac(mat(delim: #none, H T O; 1 1; 3 6 7; 1 3 5), 4 0 2)` — which renders as
// tiny italic INLINE math (a fraction shrinks its numerator/denominator), hard for a
// young learner to read or align. Detect that shape and convert it to a `colsum` block
// that lays the numbers out right-aligned, at full size, with a rule above the answer.
function displayifyColumnMath(blocks) {
  const parse = (t) => {
    const m = (t || "").match(/^\s*frac\(mat\(delim:\s*#none,\s*([\s\S]*)$/);
    if (!m) return null;
    const rest = m[1];
    let depth = 1, i = 0;
    for (; i < rest.length; i++) { if (rest[i] === "(") depth++; else if (rest[i] === ")") { depth--; if (!depth) break; } }
    if (depth) return null;
    const rows = rest.slice(0, i).split(";").map((s) => s.trim().replace(/^""$/, "")).filter(Boolean);
    const answer = rest.slice(i + 1).replace(/^\s*,\s*/, "").replace(/\)\s*$/, "").trim().replace(/^""$/, "");
    // The denominator can itself be a bare matrix — expanded-notation addition stacks
    // the sum over the total, e.g. frac(mat(…addends…), mat(delim:#none, 50+ 9; =59)).
    // Flatten it into several answer lines that all sit right-aligned below the rule.
    let answerRows = [answer].filter(Boolean);
    const am = answer.match(/^mat\(delim:\s*#none,\s*([\s\S]*)\)$/);
    if (am) answerRows = am[1].split(";").map((s) => s.trim().replace(/^""$/, "")).filter(Boolean);
    return rows.length ? { rows, answerRows } : null;
  };
  const walk = (arr) => {
    for (const b of arr) {
      // rows of a table are themselves arrays (of cells) — descend so column math
      // living in a table cell is reached too.
      if (Array.isArray(b)) { walk(b); continue; }
      if (!b || typeof b !== "object") continue;
      // a standalone column-arithmetic equation as its own paragraph/list item
      if ((b.t === "para" || b.t === "listitem") && b.segs && b.segs.length === 1 && b.segs[0].m) {
        const p = parse(b.segs[0].t);
        if (p) { b.t = "colsum"; b.rows = p.rows; b.answerRows = p.answerRows; delete b.segs; delete b.marker; delete b.isList; delete b.numId; delete b.lvl; }
      }
      // column arithmetic sitting in a TABLE CELL (a regrouping worksheet stacks the
      // problem — "T O / 4 2 / -1 8" — in one cell). A cell has no `t`/`kind`; give it a
      // `colsum` so it renders as aligned column arithmetic instead of tiny inline math.
      if (!b.t && !b.kind && Array.isArray(b.imgs) && b.segs && b.segs.length === 1 && b.segs[0].m) {
        const p = parse(b.segs[0].t);
        if (p) { b.colsum = { rows: p.rows, answer: p.answerRows }; delete b.segs; b.text = ""; }
      }
      // the same equation living INSIDE an exercise/assessment part (its qseg is a single
      // math run) — e.g. an answer key's vertical subtraction. Convert the part to a
      // colsum kind so it renders as a right-aligned column sum with a rule, KEEPING the
      // part's marker ("1.", "3.") so the answer stays numbered.
      if (b.kind && b.qseg && b.qseg.length === 1 && b.qseg[0].m) {
        const p = parse(b.qseg[0].t);
        if (p) { b.kind = "colsum"; b.rows = p.rows; b.answerRows = p.answerRows; delete b.qseg; delete b.q; }
      }
      for (const k of Object.keys(b)) if (Array.isArray(b[k])) walk(b[k]);
    }
  };
  walk(blocks);
}
function stripPrimaryScaffold(blocks) {
  const textOf = (b) => ((b.text) || (b.segs ? b.segs.map((s) => s.t).join("") : "")).trim();
  const SECTION = /^(ACRONYMS|GLOSSARY|LIST OF FIGURES|REFERENCES|BIBLIOGRAPHY)\b/i;
  // the label may be preceded by its competence code ("2.1.3 SUBTOPIC:") or followed
  // by it ("Sub-Topic: 2.5.1") — allow an optional leading number either way.
  const SUBTOPIC = /^(?:[\d.]+\s+)?sub[-\s‐-―]*topic\b/i;
  const SPECIFIC = /^(?:[\d.]+\s+)?specific competences?\b/i;
  const INTRO = /^in this (section|sub-?topic|topic|unit),? you will\b/i;
  const CODE = /^\d+\.\d+(?:\.\d+)*\b/;                 // competence code, e.g. "2.1.1.1"
  const isHeadish = (b) => /^h[123]$/.test(b.t) || b.t === "head" || b.t === "label";
  // some manuscripts leave these headings as bold PARAGRAPHS; treat a paragraph that
  // carries a competence code as a scaffold heading too (so an explanatory bullet like
  // "specific competence – the competences to be acquired", which has no code, stays).
  const isScaffoldHead = (b, t) => isHeadish(b) || (b.t === "para" && /\d+\.\d+/.test(t));
  // a section's body ends at the next MAJOR heading — a TOPIC (h1, or a head still
  // awaiting promotion), or another named section. (Its own entry labels/paras don't
  // count, so the whole section is swept.)
  const isBoundary = (x) => x.t === "h1" || (isHeadish(x) && (SECTION.test(textOf(x)) || TOPIC_RE.test(textOf(x))));
  const out = [];
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i], t = textOf(b);
    // a whole named front/back-matter section: from its heading to the next major heading
    if (isHeadish(b) && SECTION.test(t)) {
      let j = i + 1;
      while (j < blocks.length && !isBoundary(blocks[j])) j++;
      i = j - 1;
      continue;
    }
    // a Sub-Topic heading (kept: the parent TOPIC heading)
    if (isScaffoldHead(b, t) && SUBTOPIC.test(t)) continue;
    // a Specific Competence block: its label, the "you will learn to:" intro, and the
    // numbered competence-code paragraphs that immediately follow it
    if (isScaffoldHead(b, t) && SPECIFIC.test(t)) {
      let j = i + 1;
      while (j < blocks.length && blocks[j].t === "para") {
        const jt = textOf(blocks[j]);
        if (INTRO.test(jt) || CODE.test(jt)) { j++; continue; }
        break;
      }
      i = j - 1;
      continue;
    }
    out.push(b);
  }
  return out;
}
// A lesson-spec field name prints as a label — small, letter-spaced, in the accent
// colour — and a bold sub-head prints as a bold sub-head. A manuscript that types the
// SAME words both ways gets both treatments in the same book, and a reader meets one
// line set two different ways: the Grade 1 CTS Teacher's Guide writes "Expected
// Performance" sixty-odd times as a bold sub-head and once, a colon after it, as a
// field name; the Literature in English Form 1 Teacher's Guide does the reverse with
// "TEACHING PROCEDURE" and "TIPS TO THE TEACHER", mostly labels with a couple of heads
// among them. Neither form is right in the abstract — what is wrong is the book
// disagreeing with itself — so the book's own majority decides, and the stragglers are
// brought over to it. Nothing fires unless a text really is set both ways.
function unifyStrayLabels(blocks) {
  // Case-sensitive: only the very same words, spelt the very same way, are the same
  // element. A book that writes a field name in capitals ("EXPECTED STANDARD") and a
  // sub-head in sentence case ("Expected standard") is distinguishing them on purpose.
  // A trailing colon is not such a distinction, so it is not part of the key.
  const key = (t) => String(t || "").trim().replace(/\s*:\s*$/, "");
  const seen = new Map();   // key -> { head: [], label: [] }
  const walk = (arr) => {
    if (!Array.isArray(arr)) return;
    for (const b of arr) {
      if (!b || typeof b !== "object") continue;
      if ((b.t === "head" || b.t === "label") && b.text) {
        const k = key(b.text);
        if (k) {
          if (!seen.has(k)) seen.set(k, { head: [], label: [] });
          seen.get(k)[b.t].push(b);
        }
      }
      for (const k of Object.keys(b)) if (Array.isArray(b[k]) && k !== "segs" && k !== "rows") walk(b[k]);
    }
  };
  walk(blocks);
  for (const { head, label } of seen.values()) {
    if (!head.length || !label.length || head.length === label.length) continue;  // a tie decides nothing
    if (head.length > label.length) {
      // The colon belongs to the field-name form; a sub-head does not carry one.
      for (const b of label) { b.t = "head"; b.text = key(b.text); }
    } else {
      for (const b of head) b.t = "label";
    }
  }
}

// A multiple-choice line typed with the space missing before the next option letter —
// "(a) Sleeping(b) Reading (c) Balancing on one foot" — which prints the option and the
// one before it as a single word. Authors type it this way constantly (nine lines of the
// Grade 1 CTS Teacher's Guide alone), so it is worth knowing about here rather than
// listing every instance in a sidecar. Only a line that is ALREADY an options list is
// touched: it must carry both an "(a)" and a "(b)" marker, which ordinary prose with a
// bracketed letter — or a "learner(s)" plural — never does.
function spaceOptionMarkers(blocks) {
  // A marker can be glued on EITHER side, and the two faults turn up in the same list.
  // The Food and Nutrition Form 2 Learner's Book's EXERCISE 2 on printed page 34 runs
  // "… served as a dessert. (f)Identify four advantages …": the space before "(f)" is
  // there, the one after it is not. Only the left-hand fault was repaired here, and the
  // lookahead that drove it (`[a-e]\)\s`) demanded a space AFTER the marker to fire at
  // all — so a marker glued on the right was not merely left alone, it also suppressed
  // the repair on its left. Both sides are now handled independently.
  //
  // The letter range runs to j rather than e because option lists do: this book's own
  // exercise reaches (f). A roman "(i)" falls inside that range too, which is harmless —
  // the repair only ever inserts a space, and a roman marker glued to its text wants
  // exactly the same spacing a lettered one does.
  const GLUED = /([^\s(])\((?=[a-j]\))/g;                 // "…dessert.(e)" -> "…dessert. (e)"
  const GLUED_AFTER = /\(([a-j])\)(?=[A-Za-z0-9])/g;      // "(e)Give"      -> "(e) Give"
  const walk = (arr) => {
    if (!Array.isArray(arr)) return;
    for (const b of arr) {
      if (!b || typeof b !== "object") continue;
      const full = (b.text || "") + (Array.isArray(b.segs) ? b.segs.map((s) => s.t).join("") : "");
      // The guard still demands a real option RUN in this block — an "(a)" and a "(b)" —
      // so an isolated "(s)" in "food(s)" is never touched. It no longer demands a space
      // after the "(a)", because a list whose very first marker is glued is precisely one
      // of the cases needing repair.
      if (/\(a\)/.test(full) && /\(b\)/.test(full)) {
        const fix = (s) => s.replace(GLUED, "$1 (").replace(GLUED_AFTER, "($1) ");
        if (typeof b.text === "string") b.text = fix(b.text);
        if (Array.isArray(b.segs)) for (const s of b.segs) if (typeof s.t === "string") s.t = fix(s.t);
      }
      for (const k of Object.keys(b)) if (Array.isArray(b[k]) && k !== "segs" && k !== "rows") walk(b[k]);
    }
  };
  walk(blocks);
}

// The recurring sub-topic labels a Teacher's Guide is built out of — the fixed list its
// own Introduction numbers off. They are bold sub-heads wherever they stand.
const GUIDE_LABEL = /^(Introduction|General\s+Competences?|Specific\s+Competences?|Expected\s+Standards?|Teaching and Learning Materials|Teacher.?s?\s*Facilitation Procedure|Facilitation Procedure|Teacher.?s?\s*Notes?|Take note of responses.*)$/i;
// …except where the guide LISTS those labels. The Introduction of a Teacher's Guide
// enumerates what each topic holds ("Each topic in the guide includes: • General and
// specific competences • Expected standards • Teaching and learning materials • Tips for
// teachers …"), and promoting the two items that happen to spell a label turned them
// into bold sub-heads in the middle of their own bulleted list (Hospitality Management
// Form 3 TG; the Musical Arts Form 4 and Form 5 and Expressive Arts Grade 6 TGs carry
// the same list). An item with ordinary list items on BOTH sides of it, in one unbroken
// run of list items, is an entry in an enumeration, not a heading over what follows.
function isEnumeratedLabel(arr, i) {
  const text = (b) => (b.text || (b.segs ? b.segs.map((s) => s.t).join("") : "")).trim();
  const plain = (b) => b && b.t === "listitem" && !GUIDE_LABEL.test(text(b));
  let before = false, after = false;
  for (let j = i - 1; j >= 0 && arr[j] && arr[j].t === "listitem"; j--) if (plain(arr[j])) { before = true; break; }
  for (let j = i + 1; j < arr.length && arr[j] && arr[j].t === "listitem"; j++) if (plain(arr[j])) { after = true; break; }
  return before && after;
}

// proofPolish() below normalises those labels, but only across TOP-LEVEL blocks, and by
// the time it runs an activity the manuscript wrapped in a TABLE is already a box, its
// labels nested inside it and out of that pass's reach. The Grade 1 CTS Teacher's Guide
// shows what that costs: the five topics whose author styled them with Word headings
// (1.16-1.20) are exactly the ones built that way, so nine of the book's sixty-one
// activity boxes set "Teaching and Learning Materials" and "Teacher Facilitation
// Procedure" at body weight while the other fifty-two set them bold — the same label,
// in the same kind of box, printed two ways. Reach inside the boxes and settle it.
function boldGuideLabels(blocks) {
  const walk = (arr) => {
    if (!Array.isArray(arr)) return;
    for (const [i, b] of arr.entries()) {
      if (!b || typeof b !== "object") continue;
      if ((b.t === "para" || b.t === "listitem") && Array.isArray(b.segs)) {
        const t = b.segs.map((s) => s.t).join("").trim();
        if (t && GUIDE_LABEL.test(t) && !(b.t === "listitem" && isEnumeratedLabel(arr, i))) { b.t = "head"; b.text = t; delete b.segs; delete b.marker; continue; }
      }
      for (const k of Object.keys(b)) if (Array.isArray(b[k]) && k !== "segs" && k !== "rows") walk(b[k]);
    }
  };
  walk(blocks);
}

function proofPolish(blocks) {
  const textOf = (b) => (b.text || (b.segs ? b.segs.map((s) => s.t).join("") : "")).trim();
  const isHead = (b) => b.t === "head" || b.t === "label";
  // recurring sub-topic labels that must be bold black sub-heads everywhere
  const LABEL = GUIDE_LABEL;
  // labels whose VALUE lines are set in italics (competences, competence codes,
  // expected-standard outcomes) — matching each other across the whole book.
  const VALSEC = /^(General\s+Competences?|Specific\s+Competences?|Expected\s+Standards?)\b/i;
  // the recurring lead-in sentences stay regular body text (never a heading)
  const LEADIN = /^(In this sub-?topic|By the end of this sub-?topic)\b/i;
  // "General/Specific Competence(s)" is a fixed structural label, not manuscript prose —
  // its display case is a house-style rule, so normalise it to title case ("General
  // Competences", "Specific Competence") no matter how a given author typed it (some
  // manuscripts use ALL-CAPS, e.g. a Lunda book needed a one-off `recase` override for
  // this exact heading; a Physics Form 2 LB proofread round asked for "Specific
  // competence" — sentence case, the engine's older default — to read "Specific
  // Competence" instead). Only the "General/Specific Competence(s)" words themselves are
  // touched; a trailing code, colon or value is left exactly as written.
  const fixCompetenceCase = (t) => t.replace(/^(General|Specific)\s+(Competences?)\b/i,
    (_, w1, w2) => `${w1.charAt(0).toUpperCase()}${w1.slice(1).toLowerCase()} ${w2.charAt(0).toUpperCase()}${w2.slice(1).toLowerCase()}`);
  // 0) force the lead-in sentences to plain regular paragraphs
  for (const b of blocks) {
    if (LEADIN.test(textOf(b))) {
      const t = textOf(b);
      delete b.text; delete b.marker;
      b.t = "para";
      b.segs = [{ t, b: false, it: false, c: null }];
    }
  }
  // 1) normalise the known labels to bold sub-heads (regardless of source style)
  for (const [i, b] of blocks.entries()) {
    if (b.t === "listitem" && isEnumeratedLabel(blocks, i)) continue;
    if ((b.t === "para" || b.t === "listitem") && LABEL.test(textOf(b))) {
      b.text = fixCompetenceCase(textOf(b)); b.t = "head"; delete b.segs; delete b.marker;
    }
  }
  // 1f) The language-skill COMPONENT strand that opens a lesson ("LISTENING AND SPEAKING",
  // "READING AND WRITING") and a phonics "REVISION: /x/ - …" line must read as bold
  // component sub-heads. The manuscript bolds them inconsistently — a non-bold one imports
  // as a plain paragraph and renders at body weight, unlike its bold siblings (e.g. the /z/
  // revision on the G2 English TG p121 was plain while the /ee/ one on p41 was bold). Promote
  // any standalone strand or REVISION paragraph to a head so every lesson opener matches.
  // (A strand line carrying "LESSON N" is a full lesson banner handled by normaliseLessonBanners.)
  const STRAND = /^(LISTENING\s+AND\s+SPEAKING|READING\s+AND\s+WRITING)\s*\.?$/i;
  const REVISION = /^REVISION\s*[:.]/i;
  for (const b of blocks) {
    if (!(b.t === "para" || b.t === "listitem")) continue;
    const t = textOf(b);
    if (STRAND.test(t) || REVISION.test(t)) { b.text = t; b.t = "head"; delete b.segs; delete b.marker; }
  }
  // 1b) A lesson-spec field the author left EMPTY ("VOCABULARY:", "SUGGESTED TEACHING
  // AND LEARNING RESOURCES:") is imported as a value-less `label` — rendered in teal
  // small-caps, jarringly unlike its valued siblings ("COMPONENT: Listening and
  // Speaking") which stay bold-black inline paragraphs. Recognise the recurring
  // lesson-plan field names and render an empty one as the SAME bold-black label
  // paragraph, so a Teacher's Guide lesson header reads uniformly whether or not the
  // author filled every field in.
  const SPEC = /^(Component|Topic|Sub[-\s]?Topic|General\s+Competences?|Specific\s+Competences?|Expected\s+Standards?|Vocabulary|Structure|Teaching\s+Methodology|Suggested\s+Teaching\s+and\s+Learning\s+(?:Resources?|Materials?)|Teaching\s+and\s+Learning\s+(?:Resources?|Materials?)|Key\s*words?|Learning\s+Outcomes?)\s*:?\s*$/i;
  for (const b of blocks) {
    if (b.t === "label" && SPEC.test((b.text || "").trim())) {
      const t = (b.text || "").trim().replace(/\s*:?\s*$/, ":");
      b.t = "para"; b.segs = [{ t, b: true, it: false, c: null }];
      delete b.text; delete b.labelColor;
    }
  }
  // 1a) A lesson-spec field that carries its value inline ("COMPONENT: Listening and
  // Speaking") but was imported as a coloured head/label reads inconsistently beside its
  // bold-black paragraph siblings. Convert any spec field that HAS a value after the
  // colon to a uniform bold-label + regular-value paragraph. (The value-LESS ones are
  // handled by steps 1/1b; the two are disjoint.)
  const SPECV = /^(Component|Topic|Sub[-\s]?Topic|General\s+Competences?|Specific\s+Competences?|Expected\s+Standards?|Vocabulary|Structure|Teaching\s+Methodology|Suggested\s+Teaching\s+and\s+Learning\s+(?:Resources?|Materials?)|Teaching\s+and\s+Learning\s+(?:Resources?|Materials?)|Key\s*words?|Learning\s+Outcomes?)\s*:\s*\S/i;
  for (const b of blocks) {
    if (!(b.t === "head" || b.t === "label")) continue;
    const t = (b.text || "").trim();
    if (!SPECV.test(t)) continue;
    const ci = t.indexOf(":");
    const label = t.slice(0, ci).trim();
    const val = t.slice(ci + 1).trim();
    b.t = "para";
    b.segs = [{ t: `${label}:`, b: true, it: false, c: null }, { t: ` ${val}`, b: false, it: false, c: null }];
    delete b.text; delete b.labelColor;
  }
  // 1c) The code goes INSIDE the label, before the colon — "TOPIC 2.11: Comprehension"
  // (not "TOPIC: 2.11 Comprehension"), matching the Learner's Book and how a curriculum
  // states a topic. Applies to the numbered lesson-header fields (Topic / Sub-Topic and
  // any competence/standard carrying a code). Operates on the inline bold-label para.
  const NUMFIELD = /^(Component|Topic|Sub[-\s]?Topic|General\s+Competences?|Specific\s+Competences?|Expected\s+Standards?)\s*:/i;
  for (const b of blocks) {
    if (!(b.t === "para" || b.t === "listitem") || !b.segs || !b.segs.length) continue;
    const full = b.segs.map((s) => s.t).join("");
    if (!NUMFIELD.test(full.trim())) continue;
    const ci = full.indexOf(":");
    if (ci < 0) continue;
    const label = full.slice(0, ci).trim();
    const value = full.slice(ci + 1).trim();
    const m = value.match(/^(\d+(?:\.\d+)*[a-z]?)\b[\s.:–—-]*([\s\S]*)$/i);
    if (!m || !m[1]) continue;                       // no leading code — leave as-is
    const rest = m[2].trim();
    b.segs = [
      { t: `${label} ${m[1]}:`, b: true, it: false, c: null },
      ...(rest ? [{ t: ` ${rest}`, b: false, it: false, c: null }] : []),
    ];
  }
  // 1d) The lesson-header field labels read in SENTENCE case, never uppercase
  // ("Expected standard:", "Teaching methodology:", "Suggested teaching and learning
  // resources:", "Vocabulary:", "Structure:", "Component:"), whatever the manuscript's
  // (inconsistent) casing. Only the label part up to the colon is recased — the numeric
  // code and the value stay untouched. (Topic / Sub-Topic are proper identifiers kept in
  // Title Case by step 1e, so excluded; General/Specific Competence(s) is title-cased by
  // fixCompetenceCase below instead of sentence-cased here.)
  const CASEFIELD = /^(expected\s+standards?|teaching\s+methodology|suggested\s+teaching\s+and\s+learning\s+(?:resources?|materials?)|teaching\s+and\s+learning\s+(?:resources?|materials?)|vocabulary|structure|component|key\s*words?|learning\s+outcomes?)\b/i;
  const COMPFIELD = /^(General|Specific)\s+Competences?\b/i;
  const sentenceLabel = (t) => {
    const ci = t.indexOf(":");
    const head = ci >= 0 ? t.slice(0, ci) : t;
    const tail = ci >= 0 ? t.slice(ci) : "";
    return head.charAt(0).toUpperCase() + head.slice(1).toLowerCase() + tail;
  };
  for (const b of blocks) {
    if ((b.t === "head" || b.t === "label") && CASEFIELD.test((b.text || "").trim())) {
      b.text = sentenceLabel(b.text);
    } else if ((b.t === "head" || b.t === "label") && COMPFIELD.test((b.text || "").trim())) {
      b.text = fixCompetenceCase(b.text);
    } else if ((b.t === "para" || b.t === "listitem") && b.segs && b.segs.length) {
      const lead = b.segs.find((s) => s.t.trim());
      if (lead && CASEFIELD.test(lead.t.trim())) lead.t = sentenceLabel(lead.t);
      else if (lead && COMPFIELD.test(lead.t.trim())) lead.t = fixCompetenceCase(lead.t);
    }
  }
  // 1e) The three structural identifiers (Component / Topic / Sub-Topic) name the lesson
  // itself, so the author wants the WHOLE line bold — label AND value — reading like a
  // sub-heading, stronger than the label-only bold used for competences/vocabulary/etc.
  const BOLDFIELD = /^(Component|Topic|Sub[-\s]?Topic)\b/i;
  for (const b of blocks) {
    if (!(b.t === "para" || b.t === "listitem") || !b.segs || !b.segs.length) continue;
    const lead = b.segs.find((s) => s.t.trim());
    if (lead && BOLDFIELD.test(lead.t.trim())) b.segs = b.segs.map((s) => ({ ...s, b: true }));
  }
  // 2) italicise the value lines under those labels (but keep a lead-in sentence
  // ending in a colon — e.g. "In this sub-topic, learners will learn to:" —
  // regular), and bold the author's name.
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    if (isHead(b) && VALSEC.test(textOf(b))) {
      for (let j = i + 1; j < blocks.length; j++) {
        const y = blocks[j];
        if (isHead(y) || /^h[123]$/.test(y.t)) break;
        // A new inline field label (a bold lead segment with a colon — e.g. "Teaching
        // methodology:", "Vocabulary:") starts the NEXT field, so the expected-standard
        // value italics must stop here; those fields' values stay regular.
        const lead = y.segs && y.segs.find((s) => s.t.trim());
        if (lead && lead.b && /:/.test(lead.t)) break;
        if (/:\s*$/.test(textOf(y))) continue;   // a lead-in sentence stays regular
        if (y.segs) y.segs = y.segs.map((s) => ({ ...s, it: true }));
      }
    }
    if (isHead(b) && /^(THE\s+)?AUTHORS?$/i.test(textOf(b))) {
      const y = blocks[i + 1];
      if (y && y.t === "para" && y.segs && y.segs.length && !y.segs[0].b) {
        const full = y.segs.map((s) => s.t).join("");
        const m = full.match(/^([A-Z][a-z]+(?:\s+[A-Z][a-z.'’-]+){1,3})\b([\s\S]*)$/);
        if (m) y.segs = [{ t: m[1], b: true, it: false, c: null }, { t: m[2], b: false, it: false, c: null }];
      }
    }
  }
  // 3) A Teacher's Guide states each lesson's General/Specific Competence and Expected
  // Standard as an INLINE bold-label paragraph ("SPECIFIC COMPETENCE: 2.1.8.1 Use
  // appropriate language…"), which step 2 (scanning blocks FOLLOWING a head-type label) never
  // reaches. Italicise the VALUE after the colon while leaving the bold label upright,
  // and carry the italics onto any continuation lines (extra competence codes the
  // author put on their own paragraph) up to the next label/head.
  const VALLABEL = /^(General\s+Competences?|Specific\s+Competences?|Expected\s+Standards?)\b[\s\d.]*:/i;
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    if (!(b.t === "para" || b.t === "listitem") || !b.segs || !b.segs.length) continue;
    if (!VALLABEL.test(b.segs.map((s) => s.t).join("").trim())) continue;
    // recase the leading "General/Specific Competence(s)" label in place — the fix only
    // ever changes letter case, so it's length-preserving and safe to redistribute back
    // across the original segments (keeping each run's own bold/italic intact).
    {
      const full = b.segs.map((s) => s.t).join("");
      const fixedFull = fixCompetenceCase(full);
      if (fixedFull !== full) {
        let pos = 0;
        b.segs = b.segs.map((s) => { const t = fixedFull.slice(pos, pos + s.t.length); pos += s.t.length; return { ...s, t }; });
      }
    }
    let passed = false;
    const out = [];
    for (const s of b.segs) {
      if (passed) { out.push({ ...s, it: true }); continue; }
      const ci = s.t.indexOf(":");
      if (ci < 0) { out.push(s); continue; }
      passed = true;
      out.push({ ...s, t: s.t.slice(0, ci + 1) });
      const after = s.t.slice(ci + 1);
      if (after) out.push({ ...s, t: after, it: true });
    }
    b.segs = out;
    for (let j = i + 1; j < blocks.length; j++) {
      const y = blocks[j];
      if (isHead(y) || /^h[123]$/.test(y.t) || !(y.t === "para" || y.t === "listitem") || !y.segs) break;
      const lead = y.segs.find((s) => s.t.trim());
      if (lead && lead.b && /:/.test(lead.t)) break;                       // a new inline label
      if (/:\s*$/.test(y.segs.map((s) => s.t).join(""))) break;           // a lead-in / other label
      y.segs = y.segs.map((s) => ({ ...s, it: true }));
    }
  }
}

// "General/Specific Competence(s)" is a fixed structural label, not manuscript prose, so
// its display case is a house-style rule ("General Competences", "Specific Competence")
// regardless of how a given author typed it — see fixCompetenceCase in proofPolish() above
// for the original version of this fix. That version only fires inside proofPolish(), which
// itself only runs for the handful of themes/books opted into `boxActivities`; every other
// book's manuscript case leaks straight through. Worse, a manuscript that bolds these lines
// (most do) imports them as `label` blocks up front, which render through `lbl()` — and
// `lbl()` force-uppercases its text for every "series"/"science" themed book (i.e. nearly
// every subject), so even fixing the block's stored case would have no visible effect: the
// block must be promoted to a `head` block instead, since `head()` always honours the case
// it's given. Runs unconditionally, for every book, independent of `boxActivities`.
function normaliseCompetenceLabels(blocks) {
  const fixCase = (t) => t.replace(/^(General|Specific)\s+(Competences?)\b/i,
    (_, w1, w2) => `${w1.charAt(0).toUpperCase()}${w1.slice(1).toLowerCase()} ${w2.charAt(0).toUpperCase()}${w2.slice(1).toLowerCase()}`);
  const STANDALONE = /^(General|Specific)\s+Competences?\s*:?\s*$/i;   // "General Competences" / "…:" alone, value on the next block(s)
  const INLINE = /^(General|Specific)\s+Competences?\s*:\s*\S/i;       // "General Competences: Analytical Thinking…" on one line
  // The one sentence that introduces a sub-topic's competence codes gets typed several
  // different ways inside a SINGLE manuscript: the Food and Nutrition Form 2 Learner's
  // Book ends "In this subtopic, you will learn to" with a colon five times, a
  // semicolon fourteen times, and nothing at all twice — so a reader meets the same
  // line, in the same position under the same heading, set three different ways in one
  // book. The line introduces the numbered competence codes printed directly beneath
  // it, so the colon is the terminator that is actually right; the stragglers are
  // brought over to it. Only this exact sentence is touched, and only its final
  // punctuation.
  const LEARN_INTRO = /^in this (?:section|sub-?topic|topic|unit),?\s+(?:you|learners?)\s+will\s+learn\s+to\s*[;:.,]?\s*$/i;
  const endColon = (s) => s.replace(/\s*[;:.,]?\s*$/, ":");
  for (const b of blocks) {
    const t = (b.text || (b.segs ? b.segs.map((s) => s.t).join("") : "") || "").trim();
    if (!t) continue;
    if ((b.t === "para" || b.t === "listitem") && LEARN_INTRO.test(t)) {
      // Only the LAST non-empty run is rewritten, so the rest of the line keeps the
      // formatting the manuscript gave it.
      let done = false;
      for (let k = (b.segs || []).length - 1; k >= 0; k--) {
        const s = b.segs[k];
        if (s.m || !s.t || !s.t.trim()) continue;
        s.t = endColon(s.t); done = true; break;
      }
      if (!done && typeof b.text === "string") b.text = endColon(b.text);
      continue;
    }
    if ((b.t === "label" || b.t === "head") && STANDALONE.test(t)) {
      b.t = "head"; b.text = fixCase(t); delete b.segs; delete b.marker; delete b.labelColor;
    } else if ((b.t === "label" || b.t === "head") && INLINE.test(t)) {
      const ci = t.indexOf(":");
      b.t = "para";
      b.segs = [{ t: `${fixCase(t.slice(0, ci))}:`, b: true, it: false, c: null }, { t: ` ${t.slice(ci + 1).trim()}`, b: false, it: false, c: null }];
      delete b.text; delete b.labelColor;
    } else if ((b.t === "para" || b.t === "listitem") && b.segs && b.segs.length) {
      const full = b.segs.map((s) => s.t).join("");
      const fixed = fixCase(full);
      if (fixed !== full) {
        let pos = 0;
        b.segs = b.segs.map((s) => { const nt = fixed.slice(pos, pos + s.t.length); pos += s.t.length; return { ...s, t: nt }; });
      }
    }
  }
}

// Group each lesson's header metadata — the "LESSON N" opener plus its Component /
// Topic / Sub-Topic / competences / Expected Standard / methodology / vocabulary
// fields — into ONE distinct panel block, set larger than body text so the lesson plan
// reads as a self-contained header, visually separate from the lesson prose. The run
// ends at the lesson's "LEARNING ACTIVITIES" heading, its first boxed activity, the next
// lesson, or the next unit — whichever comes first. Runs AFTER boxifyActivities so the
// boxes exist as boundaries.
function groupLessonMeta(blocks) {
  const textOf = (b) => (b.text || (b.segs ? b.segs.map((s) => s.t).join("") : "")).trim();
  const isHeadType = (b) => b.t === "head" || b.t === "label" || /^h[123]$/.test(b.t);
  const isOpener = (b) => {
    const t = textOf(b);
    if (!/\bLESSON\s+\d+\b/i.test(t)) return false;
    if (isHeadType(b)) return true;
    // a bold standalone "LESSON N" / "COMPONENT: LESSON N" paragraph
    return b.t === "para" && t.length <= 60 && !!b.segs && b.segs.every((s) => s.b || !s.t.trim());
  };
  const isUnit = (b) => b.t === "h1" || (isHeadType(b) && /^UNIT\b/i.test(textOf(b)));
  const isActivities = (b) => isHeadType(b) && /^LEARNING\s+ACTIVIT/i.test(textOf(b));
  const isBox = (b) => ["framedsection", "activity", "exercise", "assessment", "box"].includes(b.t);
  const out = [];
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    if (!isOpener(b)) { out.push(b); continue; }
    const title = textOf(b);
    const body = [];
    let j = i + 1;
    for (; j < blocks.length; j++) {
      const y = blocks[j];
      if (isActivities(y) || isBox(y) || isUnit(y) || isOpener(y)) break;
      body.push(y);
    }
    out.push({ t: "lessonmeta", title, body });
    i = j - 1;
  }
  return out;
}

// Bold the leading name of EACH author bio in the AUTHORS section (many
// manuscripts bold only the first few names). Runs for every book, not just
// CTS. A bio starts with a person's name followed by a verb ("holds a
// Bachelor's…", "is a…", "has taught…"), which anchors the name span.
function boldAuthorNames(blocks) {
  const textOf = (b) => (b.text || (b.segs ? b.segs.map((s) => s.t).join("") : "")).trim();
  const isHead = (b) => b.t === "head" || b.t === "label" || /^h[123]$/.test(b.t);
  const NAME = /^([A-Z][A-Za-z.'’-]+(?:\s+[A-Z][A-Za-z.'’-]+){1,4})\s+(holds?|is\b|has\b|obtained|received|earned|graduated|studied|teaches|taught|possess|acquired|attained|completed|did\b|works?\b|serves?\b)/;
  for (let i = 0; i < blocks.length; i++) {
    if (!(isHead(blocks[i]) && /^(THE\s+)?AUTHORS?$/i.test(textOf(blocks[i])))) continue;
    for (let j = i + 1; j < blocks.length; j++) {
      const y = blocks[j];
      if (isHead(y)) break;
      if (y.t !== "para" || !y.segs || !y.segs.length) continue;
      const full = y.segs.map((s) => s.t).join("");
      const m = full.match(NAME);
      if (!m) continue;
      const nameLen = m[1].length;
      // already fully bold at the front? leave it.
      if (y.segs[0].b && full.indexOf(m[1]) === 0) continue;
      y.segs = boldPrefix(y.segs, nameLen);
    }
    break;
  }
}

// Return a copy of `segs` with the first `n` characters bolded (splitting the
// seg that straddles the boundary), leaving formatting/colour otherwise intact.
function boldPrefix(segs, n) {
  const out = [];
  let remaining = n;
  for (const s of segs) {
    if (remaining <= 0) { out.push(s); continue; }
    if (s.t.length <= remaining) { out.push({ ...s, b: true }); remaining -= s.t.length; continue; }
    out.push({ ...s, t: s.t.slice(0, remaining), b: true });
    out.push({ ...s, t: s.t.slice(remaining) });
    remaining = 0;
  }
  return out;
}

// Education level (cover eyebrow + running header) inferred from the grade/form in
// the file name, so ONE local-language theme serves a subject across levels: Grade
// 1-7 -> Primary, Form 1-4 -> Ordinary, Form 5-6 -> Advanced. Returns null when the
// name carries no grade/form, leaving the theme's own `level` in force.
// True when the file name marks a Teacher's Guide. Matches "TG" as a standalone token
// — bounded by any non-letter, so "_TG_", " TG ", "(TG)" all count (a plain `\bTG\b`
// misses "_TG" because the underscore is a word char) — or the word "teacher".
function isTeacherBookName(base) { return /(?:^|[^a-z])TG(?:[^a-z]|$)|teacher/i.test(base); }
function eduLevelFor(base) {
  // allow an underscore before the word ("Chitonga_Grade 2") — `_` is a word char,
  // so a plain `\bgrade` would miss it.
  const g = base.match(/(?:^|[^a-z])grade\s*(\d+)/i);
  if (g && +g[1] >= 1 && +g[1] <= 7) return "Primary Education Level";
  const f = base.match(/(?:^|[^a-z])form\s*(\d+)/i);
  if (f) return +f[1] >= 5 ? "Secondary Education Advanced Level" : "Secondary Education Ordinary Level";
  return null;
}

// A CDC syllabus has NO callout boxes — its interior is front-matter prose + the 5-column
// matrix. Flatten any callout the box-detector produced (ASSESSMENT / CBA come through as
// `assessment` boxes) back to a plain h2 heading + its content as ordinary paragraphs.
function flattenSyllabusBoxes(blocks) {
  const para = (text, seg, isList) => ({ t: "para", plain: text,
    segs: (seg && seg.length) ? seg : [{ t: text, b: false, it: false, c: null }], isList: !!isList });
  const out = [];
  const isEnum = (t) => /^\s*(\d+|[a-z])[.)]\s/i.test(t || "");
  const pushTitle = (title) => {
    if (!title) return;
    if (isEnum(title)) out.push(para(title, [{ t: title, b: true, it: false, c: null }]));
    else out.push({ t: "h2", text: title });
  };
  for (const b of blocks) {
    if (b.t === "assessment" || b.t === "exercise") {
      pushTitle((b.title || b.heading || "").trim());
      for (const s of b.intro || []) out.push(para(s));
      for (const p of b.parts || []) {
        const mk = p.marker ? p.marker + " " : "";
        const seg = (p.qseg && p.qseg.length)
          ? [{ t: mk, b: false, it: false, c: null }, ...p.qseg]
          : [{ t: mk + (p.q || ""), b: false, it: false, c: null }];
        out.push(para(mk + (p.q || ""), seg, true));
        if (p.a) out.push(para(p.a, p.aseg));
      }
      for (const s of b.extra || []) out.push(para(s));
    } else if (b.t === "activity" || b.t === "framedsection") {
      pushTitle((b.title || "").trim());
      for (const bb of b.body || []) out.push(bb);
    } else if (b.t === "keypoints" || b.t === "fact") {
      pushTitle((b.title || "").trim());
      for (const pt of b.points || []) out.push(para(pt, null, true));
      for (const bb of b.body || []) out.push(bb);
    } else if (b.t === "box") {
      const body = b.body || [];
      if (body.length && body[0].t === "para") {
        pushTitle((body[0].plain || "").trim());
        for (const bb of body.slice(1)) out.push(bb);
      } else for (const bb of body) out.push(bb);
    } else {
      out.push(b);
    }
  }
  return out;
}

// A syllabus signatory reads: NAME / office / MINISTRY OF EDUCATION. The manuscript styles
// the org line as a heading (left accent bar) and leaves name/office plain. House style: a
// clear space ABOVE, the NAME and ORGANISATION bold, the office line NOT bold, no bar.
function fixSyllabusSignatures(blocks) {
  const txtOf = (b) => (b ? (blockPlain(b) || "").trim() : "");
  const prevNonEmpty = (from) => { let j = from; while (j >= 0 && txtOf(blocks[j]) === "") j--; return j; };
  const bold = (t) => ({ t: "para", plain: t, segs: [{ t, b: true, it: false, c: null }] });
  const plain = (t) => ({ t: "para", plain: t, segs: [{ t, b: false, it: false, c: null }] });
  for (let i = 0; i < blocks.length; i++) {
    if (!/^ministry of education$/i.test(txtOf(blocks[i]))) continue;
    blocks[i] = bold(txtOf(blocks[i]).toUpperCase());
    const ti = prevNonEmpty(i - 1);
    if (ti < 0) continue;
    blocks[ti] = plain(txtOf(blocks[ti]));
    const ni = prevNonEmpty(ti - 1);
    if (ni < 0) continue;
    blocks[ni] = bold(txtOf(blocks[ni]));
    blocks.splice(ni, 0, { t: "sigspace" });
    i++;
  }
  return blocks;
}

// Arrange the syllabus front matter: cover (unnumbered) → title page (B&W echo, unnumbered)
// → [roman i] copyright + imprint → TOC → [roman visible] Vision … front matter → level
// divider page → [arabic 1] Competences & Descriptors → body → back cover. The counter
// resets/visibility ride on the marker blocks (titlestart/showpage/bodystart).
function applySyllabusFront(blocks, { year = "", level = "", isbn = null } = {}) {
  const coverIdx = blocks.findIndex((b) => b.t === "cover");
  const cov = coverIdx >= 0 ? blocks[coverIdx] : null;
  const visionIdx = blocks.findIndex((b) => b.t === "h1");
  const compIdx = blocks.findIndex((b) => /^h[12]$/.test(b.t) && /^competen[ct]es?\s+and\s+descriptors/i.test((b.text || "").trim()));
  const crIdx = blocks.findIndex((b) => b.t === "para" && /all rights reserved/i.test(blockPlain(b) || ""));
  const out = [];
  for (let i = 0; i < blocks.length; i++) {
    if (cov && i === coverIdx + 1) {
      // Roman counting begins (silently) on the TITLE PAGE — the cover spread is page 1
      // of the sheet but is NOT counted, so the title page is roman i, Vision ≈ v.
      out.push({ t: "titlestart" });
      out.push({ t: "titlepage", lines: cov.lines || [], byline: cov.byline || [], hero: cov.heroGrey || cov.hero || null, logo: cov.logoGrey || cov.logo || null });
    }
    if (i === visionIdx && visionIdx >= 0) out.push({ t: "showpage", spacing: "0.95em" });
    // Arabic 1 begins on the LEVEL DIVIDER page (the "Secondary Teacher's Diploma" page).
    if (i === compIdx && compIdx >= 0) { out.push({ t: "bodystart" }); out.push({ t: "divider", text: level }); }
    out.push(blocks[i]);
    if (i === crIdx && crIdx >= 0) out.push({ t: "imprint", year, isbn });
  }
  // No separate back cover — the front + back covers are combined on the cover SPREAD.
  return out;
}

async function typesetOne(docxPath, themeName) {
  const base = path.basename(docxPath).replace(/\.docx$/i, "");
  // House rule: convert the manuscript to plain text BEFORE typesetting it, so that
  // checking what the manuscript actually says is reading a markdown file rather
  // than slicing raw OOXML. Written beside the .docx as a `.manuscript.md` sidecar
  // (the drop folders are git-ignored, so it can't clutter a commit) and never read
  // back by the pipeline — the engine still typesets from the .docx itself.
  const mdPath = docxPath.replace(/\.docx$/i, ".manuscript.md");
  const md = await writeManuscriptMarkdown(docxPath, mdPath);
  if (md.ok) console.log(`   plain text (${md.how}): ${path.basename(mdPath)}`);
  else console.warn(`!  manuscript not converted to plain text: ${md.error}`);
  // Expand a standalone "G 2"/"G2" abbreviation to "Grade 2" for all grade/level/theme
  // detection (kept separate from `base` so the output file keeps its original name).
  // Expand the abbreviations a manuscript filename uses for its level, so every
  // grade/form test below sees the long form: "G3" -> "Grade 3" (already), and
  // "F1" -> "Form 1", which arrives spelled that way often enough ("LIT in ENG F1 LB")
  // and otherwise leaves the book with no level at all — no FORM tag on the cover, and
  // nothing for the running header. Both are word-bounded: a bare F or G would fire on
  // any filename with a letter-and-digit token in it.
  const detectName = base
    .replace(/(^|[^A-Za-z])[Gg]\s*([1-7])(?![0-9])/g, "$1Grade $2")
    .replace(/(^|[^A-Za-z])[Ff]\s*([1-6])(?![0-9])/g, "$1Form $2");
  // per-book editorial overrides (sidecar JSON next to the .docx). Loaded before theme
  // detection so `ov.theme` can override autoTheme's filename guess — needed when a
  // sibling book's title doesn't match the same pattern (e.g. a Teacher's Guide titled
  // "PE & Sport Teachers Guide" doesn't match the "Physical Education...Sport" regex its
  // Learner's Book title does, and would otherwise fall back to the generic theme).
  let ov = {};
  const ovPath = docxPath.replace(/\.docx$/i, ".overrides.json");
  if (fs.existsSync(ovPath)) {
    try { ov = JSON.parse(fs.readFileSync(ovPath, "utf8")); }
    catch (e) { console.warn("!  overrides skipped:", e.message); }
  }
  // `--dummy`: the CDC/tender evaluation copy of the same book — `anonymous` on top of
  // the book's own sidecar, written beside the named version as "<book> - Dummy …".
  if (WANT_DUMMY) ov.anonymous = true;
  // dummyOverrides: { <any sidecar key>: … } — applied to the Dummy only, never to the
  // named book: body text that names the publisher (a reference to one of its own
  // titles) comes out of the evaluation copy but stays in the book sold. List keys are
  // appended to the book's own; any other key replaces it (Integrated Science Grade 6 LB).
  if (ov.anonymous && ov.dummyOverrides) {
    for (const [k, v] of Object.entries(ov.dummyOverrides)) {
      ov[k] = Array.isArray(v) && Array.isArray(ov[k]) ? [...ov[k], ...v] : v;
    }
  }
  const theme = themeName || ov.theme || autoTheme(detectName);
  const variant = (THEMES[theme] || {}).variant;
  const eduLevel = eduLevelFor(detectName);
  // The ZEPH B5 house style is shared by the "series" (flat, English) and
  // "science" (boxed, Physics) layouts.
  const seriesLike = variant === "series" || variant === "science";
  // Resolve image-override paths relative to the .docx so the sidecar can name
  // them simply (e.g. "media/eng-debate.png").
  // An image override is either a bare path ("media/x.png") or an object
  // { src, w } where `w` forces the on-page width in px (so a hero image that
  // replaces a small manuscript picture isn't shrunk to the original's size).
  const imgOverrides = {};
  for (const [k, v] of Object.entries(ov.images || {})) {
    if (typeof v === "string") {
      const resolved = path.isAbsolute(v) ? v : path.resolve(path.dirname(docxPath), v);
      imgOverrides[k] = { src: resolved };
    } else if (v.src) {
      // replace the image AND (optionally) force its on-page width
      const resolved = path.isAbsolute(v.src) ? v.src : path.resolve(path.dirname(docxPath), v.src);
      imgOverrides[k] = { ...v, src: resolved };
    } else {
      // width-only override: keep the author's image but resize it on the page
      // (e.g. shrink one over-tall opener so it fits under its unit banner)
      imgOverrides[k] = { ...v };
    }
  }

  const importOpts = variant === "series" ? { series: true }
    : variant === "science" ? { styled: true, flat: false, textCover: true }
    : variant === "syllabus" ? { textCover: true }
    : {};
  importOpts.imgOverrides = imgOverrides;
  importOpts.removeImages = ov.removeImages || [];
  HEAD_LIST_SPACING = !!ov.headListSpacing;
  importOpts.romanSubParts = !!ov.romanSubParts;
  importOpts.boxAllRows = !!ov.boxAllRows;
  importOpts.keepListNumbers = !!ov.keepListNumbers;
  importOpts.listAnswers = ov.listAnswers || [];
  importOpts.subListMarker = ov.subListMarker;
  importOpts.subListRoman = ov.subListRoman || [];
  importOpts.boxLabelBlankRuns = !!ov.boxLabelBlankRuns;
  importOpts.bareActivityBox = ov.bareActivityBox;
  importOpts.learnerActivityBox = !!ov.learnerActivityBox;
  importOpts.activityListMarkers = !!ov.activityListMarkers;
  importOpts.cellListsOnce = !!ov.cellListsOnce;
  importOpts.textboxCaptions = ov.textboxCaptions;
  let { blocks, media, tmp, proseFixes, droppedBoxes } = await importDocx(docxPath, importOpts);
  if (!blocks.length) {
    console.warn("!  No content extracted from", docxPath);
    return;
  }
  // Name what the prose pass corrected while reading the runs. It edits the author's
  // own words, so it does not get to do that quietly — the same reason the watermark,
  // crop and JPEG passes each print what they touched.
  // DISTINCT corrections, never a running count: paraSegs() re-reads a paragraph from
  // the XML each time a pass asks for its runs, so one "used used" in the manuscript
  // raises the same hit seven times over a build. The correction is idempotent — every
  // call starts from the original runs — but the tally is not, and printing "8 slips"
  // for the two this book actually has would be a worse report than none.
  if (proseFixes && proseFixes.length) {
    const shown = [...new Set(proseFixes)];
    console.log(`   prose: corrected ${shown.length} slip(s): ${shown.slice(0, 8).join("; ")}${shown.length > 8 ? `; …and ${shown.length - 8} more` : ""}`);
  }
  // A text box the importer could not name, and so emitted nothing for. Almost always a
  // typo in the box's label ("EXER1CISE 1") or a box that is genuinely not a box at all
  // (the Food and Nutrition Form 2 Learner's Book has an "END OF TOPIC EXERCISE" pasted
  // into its PREFACE, draft residue that is right to drop). Either way the decision
  // belongs to a human looking at the list, not to a silent `continue` - a dropped box
  // leaves no trace on the page, which is exactly why it goes unnoticed.
  if (droppedBoxes && droppedBoxes.length) {
    const shown = [...new Set(droppedBoxes)];
    console.warn(`!  ${shown.length} text box(es) carried text under a label this engine does not`
      + ` recognise, so nothing was emitted for them: ${shown.map((t) => JSON.stringify(t)).join(", ")}`
      + ` — check each is really not a box (a typo'd EXERCISE/ACTIVITY label loses the whole box)`);
  }

  // replaceUnitDocx: [{ heading, until?, docx, rename? }] — swap a whole unit/
  // section for author-supplied replacement content shipped as a SEPARATE .docx
  // (a full rewrite too rich — images, tables, activities — to express as
  // replaceSection markup items). The named heading's section (from the heading
  // down to, but NOT including, `until`/the next unit) is removed and the
  // replacement docx's body blocks are spliced in. Runs BEFORE applyOverrides so
  // the new content flows through renumbering, boxing and text fixes exactly like
  // native content. The replacement is imported with the same layout options but
  // with textCover OFF and a per-unit media prefix, so it contributes no cover and
  // its images never collide with the main document's.
  {
    const isHead = (b) => /^h[123]$/.test(b.t) || b.t === "head" || b.t === "label"
      || (b.t === "h1" && /^(UNIT|TOPIC|CHAPTER|CHIBALU|CIPATI)\b/i.test(b.text || ""));
    const pref = (s) => (s || "").trim().toUpperCase();
    let ru = 0;
    for (const rs of ov.replaceUnitDocx || []) {
      const h = blocks.findIndex((b) => isHead(b) && pref(blockPlain(b)).startsWith(pref(rs.heading)));
      if (h < 0) { console.warn("!  replaceUnitDocx heading not matched:", rs.heading); continue; }
      let e;
      if (rs.until) {
        e = blocks.findIndex((b, i) => i > h && pref(blockPlain(b)).startsWith(pref(rs.until)));
        if (e < 0) { console.warn("!  replaceUnitDocx 'until' not matched, skipping:", rs.until); continue; }
      } else {
        e = blocks.findIndex((b, i) => i > h && isHead(b) && /^(UNIT|TOPIC|CHAPTER|CHIBALU|CIPATI)\b/i.test(blockPlain(b)));
        if (e < 0) e = blocks.length;
      }
      const repPath = path.isAbsolute(rs.docx) ? rs.docx : path.resolve(path.dirname(docxPath), rs.docx);
      if (!fs.existsSync(repPath)) { console.warn("!  replaceUnitDocx docx not found:", rs.docx); continue; }
      const prefix = "ru" + (ru + 1) + "_";
      const repOpts = { ...importOpts, textCover: false, imgPrefix: prefix };
      const rep = await importDocx(repPath, repOpts);
      let nb = rep.blocks.filter((b) => b.t !== "cover" && b.t !== "toc");
      if (rs.rename && nb.length) setBlockText(nb[0], rs.rename);
      for (const m of rep.media) media.push(m);
      blocks.splice(h, e - h, ...nb);
      ru += 1;
      console.log(`   replaceUnitDocx: "${rs.heading}" <- ${path.basename(repPath)} (${nb.length} blocks, ${rep.media.length} images)`);
    }
  }

  // insertBlocks: [{ before | after, near?, exact?, drop?, blocks: [spec, …] }] — add new content,
  // pictures included, at a top-level anchor (the first block whose text contains
  // `before`/`after`; `near` first finds a block and searches from there on).
  // For a reviewer's ADDITIONS too rich for insertText — a whole new learning activity
  // with its picture, an exercise, an end-of-topic assessment — that are still small
  // enough to keep in the sidecar rather than in a second .docx (replaceUnitDocx).
  // Specs mirror what the importer produces, so the new blocks are boxed, numbered and
  // text-fixed by the passes that follow exactly like native content:
  //   { head: "LET’S DO" }                  -> heading (box titles, LET'S LOOK, …)
  //   { para: "**Safety Note:** …", keep? } -> paragraph (md-parsed: **bold** *italic*);
  //                                            keep: true = never split over a page
  //   { listitem: "text", marker: "1." }    -> numbered item; a run of items is one list
  //   { img: "media/x.png", w: 590 }        -> picture (PNG), path relative to the .docx
  //   { move: "imp_image74", near? }        -> lift an EXISTING block (by text, or a
  //                                            picture by file name) to this spot
  // Anchors match a picture by its file name too. Runs BEFORE applyOverrides, so
  // `removeRange`/`subtext`/renumbering also see the new blocks.
  {
    const norm = (s) => (s || "").replace(/\s+/g, " ").trim();
    const txt = (b) => norm(blockPlain(b)) + (b.t === "image" ? ` ${b.file || ""}` : "");
    const pngSize = (p) => {
      const b = fs.readFileSync(p);
      return b.length > 24 && b.readUInt32BE(12) === 0x49484452 ? { w: b.readUInt32BE(16), h: b.readUInt32BE(20) } : null;
    };
    let nIns = 0;
    for (const ins of ov.insertBlocks || []) {
      nIns += 1;
      const needle = norm(ins.before != null ? ins.before : ins.after);
      let from = 0;
      if (ins.near) {
        from = blocks.findIndex((b) => txt(b).includes(norm(ins.near)));
        if (from < 0) { console.warn("!  insertBlocks 'near' not matched:", ins.near); continue; }
      }
      // moved blocks are lifted first, so the anchor is found in the order that remains
      const moved = [];
      for (const sp of ins.blocks || []) {
        if (sp.move == null) continue;
        const f0 = sp.near ? blocks.findIndex((b) => txt(b).includes(norm(sp.near))) : 0;
        const k = blocks.findIndex((b, i) => i >= Math.max(f0, 0) && txt(b).includes(norm(sp.move)));
        if (k < 0) { console.warn("!  insertBlocks 'move' not matched:", sp.move); continue; }
        if (k < from) from -= 1;
        moved.push(blocks.splice(k, 1)[0]);
      }
      // `exact`: the anchor is the block's whole text (a heading whose words also open longer ones)
      const at = blocks.findIndex((b, i) => i >= from && (ins.exact ? norm(blockPlain(b)) === needle : txt(b).includes(needle)));
      if (at < 0) { console.warn("!  insertBlocks not matched:", needle); continue; }
      // Questions added to an existing exercise continue ITS list: until the insert opens
      // a heading of its own, items take the Word list id of the nearest list item above
      // the insertion point within the same section, so they number on as siblings
      // rather than reading as a new (sub-)list.
      const pos = ins.after != null ? at + 1 : at;
      let prevNum = null;
      for (let k = pos - 1; k >= 0; k--) {
        const b = blocks[k];
        if (b.t === "head" || /^h[123]$/.test(b.t)) break;
        if (b.t === "listitem" && b.numId != null) { prevNum = b.numId; break; }
      }
      const out = [];
      let list = 0, inList = false, headSeen = false;
      for (const sp of ins.blocks || []) {
        if (sp.listitem == null) inList = false;
        if (sp.move != null) { if (moved.length) out.push(moved.shift()); }
        else if (sp.head != null) { headSeen = true; out.push({ t: "head", text: sp.head }); }
        else if (sp.para != null) out.push({ t: "para", segs: mkSegs(sp.para), ...(sp.keep ? { keepWhole: true } : {}) });
        // { raw: {...} } — a block exactly as importDocx builds it (a box rebuilt with corrected
        // list markers, a picture already in the book's own media), as replaceBlocks takes it
        else if (sp.raw != null && typeof sp.raw === "object") out.push(sp.raw);
        else if (sp.listitem != null) {
          if (!inList) { list += 1; inList = true; }
          const numId = !headSeen && prevNum != null ? prevNum : `ins${nIns}_${list}`;
          out.push({ t: "listitem", segs: mkSegs(sp.listitem), marker: sp.marker || "•", numId, lvl: 0 });
        } else if (sp.img != null) {
          const src = path.isAbsolute(sp.img) ? sp.img : path.resolve(path.dirname(docxPath), sp.img);
          const dim = fs.existsSync(src) && pngSize(src);
          if (!dim) { console.warn("!  insertBlocks picture missing or not a PNG:", sp.img); continue; }
          const name = `ins${nIns}_${path.basename(src)}`;
          media.push({ src, name, orig: name, crop: null, rot: 0, emf: false });
          const w = Math.min(sp.w || 590, 590), h = (w * dim.h) / dim.w;
          out.push({ t: "image", file: name, w, h, tall: h / w > 1.05, caption: sp.caption || "", hmm: 0, floatingBelowText: false, side: null, voff: 0 });
        }
      }
      // `drop: n` REPLACES: the n blocks from the anchor on are taken out first (an
      // `after` anchor itself is kept, so the n blocks after it go).
      blocks.splice(ins.after != null ? at + 1 : at, ins.drop || 0, ...out);
    }
    if (nIns) console.log(`   insertBlocks: ${nIns} insertion(s)`);
  }

  // Merge each unit's theme into its banner ("UNIT N: Theme") and demote stray body
  // sub-headings, so units read like the Learner's Book and the contents lists units
  // only. Runs BEFORE applyOverrides so renumberLessons/Activities see settled heads.
  if (ov.mergeUnitThemes) {
    // insertUnitHeads: [{ before, unit }] — the manuscript dropped a "UNIT N" heading, so its
    // content folds into the previous unit. Insert the heading before the anchor block (usually
    // that unit's orphaned "THEME: X" line) BEFORE normalise, so the theme merges into it.
    for (const ins of ov.insertUnitHeads || []) {
      const at = blocks.findIndex((b) => blockPlain(b).trim().startsWith(ins.before));
      if (at >= 0) blocks.splice(at, 0, { t: "h1", text: `UNIT ${ins.unit}` });
      else console.warn("!  insertUnitHeads not matched:", ins.before);
    }
    const missingThemes = normaliseUnitHeads(blocks);
    // unitThemes: { "8": "HIV/AIDS", … } — force banners to match (e.g. sync a TG to its LB).
    if (ov.unitThemes) forceUnitThemes(blocks, ov.unitThemes);
    const stillMissing = missingThemes.filter((n) => !(ov.unitThemes && ov.unitThemes[n]));
    if (stillMissing.length) console.warn("!  unit(s) missing a theme in the manuscript (left bare):", stillMissing.join(", "));
  }

  // Generic book-agnostic auto-fixes run BEFORE the book's own overrides, not
  // after, so a book's explicit `edit` always has the final word — a reviewer
  // who deliberately asks for "acappella" as one word (or any other spelling a
  // generic fix would otherwise "correct") must not have that override silently
  // clobbered by the very next pipeline step.
  fixPhdCapitalisation(blocks);
  fixACappellaSpacing(blocks);
  plainHeadingScripts(blocks);
  if (ov.fill || ov.textFix || ov.replace || ov.replaceExact || ov.editCell || ov.tableWidths || ov.tableNoHeader || ov.remove || ov.removeRange || ov.tables || ov.edit || ov.editAnswer || ov.setMarker || ov.keepWithNext || ov.moveBefore || ov.moveSectionBefore || ov.unitalic || ov.dropMath || ov.setCaption || ov.asHead || ov.pageBreakBefore || ov.forceFreshPage || ov.centre || ov.editAll || ov.unbold || ov.boldToItalic || ov.activityHeadsBlack || ov.insertHead || ov.recolor || ov.recolorHead || ov.italiciseFrom || ov.retext || ov.subtext || ov.replaceSection || ov.unlist || ov.asSection || ov.styleSection || ov.setHeading || ov.recase || ov.asPara || ov.mergePara || ov.renumberLessons || ov.renumberActivities || ov.renumberTopics || ov.renameNear || ov.centrePara || ov.boldFind || ov.underline || ov.splitBefore || ov.removeWhereNext || ov.fixExercise || ov.numberedTopics || ov.topicNumFirst || ov.stripCaptionLabels || ov.learnStatement || ov.recolorLabel || ov.insertText || ov.toTable || ov.stripUnderline || ov.replaceBlocks || ov.deleteRun || ov.monoLines || ov.imageToText || ov.imageToTable || ov.unboldBlock || ov.unitalicBlock || ov.splitBoxTitle || ov.tidyPunctSpace || ov.endStop || ov.splitSubParts || ov.headingLevels || ov.tocBefore) { applyOverrides(blocks, ov); }
  if (fs.existsSync(ovPath)) console.log("   applied overrides:", path.basename(ovPath));
  dropEmptyParts(blocks);
  competenceLeadIn(blocks, isTeacherBookName(base), ov.competenceLeadIn);
  mergeSplitTables(blocks);  // a grid the author split in Word is one table again
  markSpreadsheetTables(blocks);
  reformatAcronyms(blocks);
  normaliseCaptionLabels(blocks);
  standardiseRuns(blocks, ov);
  normaliseRunColours(blocks, ov.keepRunColours);
  uniformLetterMarkers(blocks, ov.keepMarkerStyles);
  dashBullets(blocks);
  spaceAnswerSigns(blocks);
  formatGlossary(blocks, ov.glossaryTitle);
  displayifyColumnMath(blocks);
  columnizeLists(blocks);   // BEFORE normaliseSpacing, which would erase the column gaps
  normaliseSpacing(blocks);
  unboldLeadProse(blocks);
// An exercise/assessment part with no words at all — an empty numbered paragraph Word
// left at the end of a list, or one holding a lone full stop — printed as a bare marker
// ("a." / "I. .") closing the box (Civic Education Form 4 LB: three exercises). The
// stray-artifact rule already drops these in running text; this reaches the parts.
// A part with an answer, a picture or a table is kept whatever its question says.
function dropEmptyParts(blocks) {
  const bare = (p) => p && p.kind === "q" && !/[\p{L}\p{N}]/u.test(p.q || "")
    && !/[\p{L}\p{N}]/u.test(p.a || "") && !(p.imgs || []).length && !p.table && !p.image && !p.math
    && !(p.qseg || []).some((s) => s.m) && !(p.aseg || []).some((s) => s.m);
  (function walk(arr) {
    for (const x of arr || []) {
      if (!x || typeof x !== "object") continue;
      if (Array.isArray(x.parts)) x.parts = x.parts.filter((p) => !bare(p));
      for (const k of ["body", "parts"]) if (Array.isArray(x[k])) walk(x[k]);
    }
  })(blocks);
}

// The line that introduces a section's Specific Competences, in one wording per book
// kind. Manuscripts word it three ways in the SAME book — the ICT Form 2 Teacher's
// Guide typed "In this section, you will:" five times and "In this section, you will
// learn to:" twice — and a Teacher's Guide addressing "you" is wrong besides: it is the
// LEARNERS who will do these things, not the teacher reading the guide. The proofreader
// went through and rewrote every one of them by hand, which is the kind of thing the
// engine should be doing once for every book. So the lead-in is set here: "In this
// section, learners will:" in a Teacher's Guide, "In this section, you will:" in a
// Learner's Book, inserted when a section has no lead-in at all (one ICT section
// didn't), and left alone where the manuscript put something that is not a lead-in.
function competenceLeadIn(blocks, isTeacherGuide, leadText) {
  // Teacher's Guides only. A Learner's Book says "In this sub-topic, you will:" and
  // means it — the learner IS the reader, and the book's own unit of organisation is
  // the sub-topic, not the section — so rewriting those would be a downgrade, not a
  // normalisation. The fault being fixed is specific to a guide: it addresses "you",
  // the teacher, and then lists what the learners will be able to do.
  if (!isTeacherGuide) return;
  // A book may set its own wording (`competenceLeadIn` override): CDC marked every
  // "In this section" of the Geography Form 4 Teacher's Guide "delete section and add
  // sub-topic" — the TG's own unit is the sub-topic.
  const LEAD = leadText || "In this section, learners will:";
  const LABEL = /^specific\s+competenc(e|es|ies)\s*:?\s*$/i;
  // what a lead-in looks like however the writer worded it — "In this section/sub-topic,
  // you will (learn to)?:", "learners will:", "you are expected to:" …
  // "sub topic" is written as TWO WORDS at least as often as it is hyphenated or
  // closed up — the Accounting Form 2 Teacher's Guide heads all eleven of its
  // sub-topics "SUB TOPIC 2.1.1:" and leads them in with "In this sub topic, you
  // will learn to:". `sub-?topic` matched neither of those, so the manuscript's own
  // lead-in was not recognised as one and this function spliced a second lead-in in
  // above it, printing both lines back to back under every Specific Competences
  // heading in the book.
  // …and a lead-in may end in a COMMA rather than a colon ("In this sub-topic, learners
  // will," — Geography Form 4 Teacher's Guide, 4.9.1). Unrecognised, it got a second
  // lead-in spliced in above it and CDC marked the doubled line for deletion.
  const ISLEAD = /^in\s+this\s+(section|sub[-\s]?topic|topic|unit|lesson)\b[^.!?]*[:,]\s*$/i;
  // Flatten runs locally: the `plainOf` this used to call is scoped inside
  // splitAnswerLabels(), so it is not visible here and every book reaching this line
  // died with "plainOf is not defined". It only bites once a manuscript actually has a
  // "Specific Competence" head followed by a paragraph — which the RE Form 2 Teacher's
  // Guide is the first to have.
  const flat = (segs) => (segs || []).map((s) => s.t).join("");
  const plain = (b) => (b.t === "para" || b.t === "listitem"
    ? (b.segs ? flat(b.segs) : (b.text || ""))
    : (b.text || "")).trim();
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    if (!b || !(b.t === "head" || b.t === "label") || !LABEL.test(plain(b))) continue;
    const nxt = blocks[i + 1];
    if (nxt && nxt.t === "para" && ISLEAD.test(plain(nxt))) {
      blocks[i + 1] = { t: "para", segs: [{ t: LEAD, b: false, it: false, c: null }] };
    } else {
      blocks.splice(i + 1, 0, { t: "para", segs: [{ t: LEAD, b: false, it: false, c: null }] });
      i++;
    }
  }
}

// An author who wants a long grid to break where THEY choose splits it in Word
// (Ctrl+Shift+Enter), which writes TWO <w:tbl> elements with an empty paragraph
// wedged between them rather than one table left to flow. The importer drops that
// blank paragraph, so the halves reach us as two adjacent table blocks and the book
// prints one grid as two: the second half carries no header band, so its rows lose
// the column labels they are read by, its zebra striping restarts out of step, and a
// closing rule is drawn across the join. The Grade 1 CTS Teacher's Guide splits its
// GENERAL COMPETENCES grid this way, mid-row. Glue the halves back into the single
// table the author was describing, and let it break wherever it needs to — Typst
// repeats a table.header on every page it continues onto.
//
// Deliberately narrow: the first table must carry a header of its own and the second
// must NOT (a continuation never repeats one — it opens either with the empty cells of
// a row cut in half, or simply with more data), and the two must be the same width. Two
// genuinely separate grids sitting back to back each carry their own header, so they
// are left alone.
function mergeSplitTables(blocks) {
  // The same shape test the template uses to decide whether to draw a header band
  // (`hdr` in dtable): every cell short, single-line, non-empty and picture-free.
  const headerRow = (row) => Array.isArray(row) && row.length > 0 && row.every((c) =>
    c && (!c.imgs || c.imgs.length === 0) && typeof c.text === "string" &&
    c.text !== "" && !c.text.includes("\n") && c.text.length <= 40);
  const isTable = (b) => b && typeof b === "object" && b.t === "table" && Array.isArray(b.rows) && b.rows.length > 0;
  const walk = (arr) => {
    if (!Array.isArray(arr)) return;
    for (let i = 0; i < arr.length - 1; i++) {
      const a = arr[i], b = arr[i + 1];
      if (!isTable(a) || !isTable(b)) continue;
      if (a.rows[0].length !== b.rows[0].length) continue;
      if (!headerRow(a.rows[0]) || headerRow(b.rows[0])) continue;
      a.rows.push(...b.rows);
      arr.splice(i + 1, 1);
      i--;   // the next table may be a third slice of the same grid
    }
    for (const b of arr) {
      if (!b || typeof b !== "object") continue;
      for (const k of Object.keys(b)) if (Array.isArray(b[k]) && k !== "rows" && k !== "segs") walk(b[k]);
    }
  };
  walk(blocks);
}

// A table that belongs to a SPREADSHEET exercise is drawn as a spreadsheet — lettered
// columns across the top, numbered rows down the side — because that is what the
// questions around it are about: "draw the table as it would appear in a spreadsheet",
// then "write the formula that would calculate the Total". Without the headers there is
// no B7 and no =SUM(B2:B6) to point at, so the grid furniture IS the content. Detected
// from the exercise's own words rather than configured per book, so any ICT manuscript
// teaching spreadsheets gets it without a sidecar entry.
function markSpreadsheetTables(blocks) {
  // The trigger is the INSTRUCTION to show the table as a spreadsheet, not the mere
  // mention of one. A marking rubric for this very exercise quotes "=SUM(B2:B7)" in
  // its criteria, and a looser test turned that six-column wall of prose into a
  // spreadsheet grid — so match only a sentence that asks for the spreadsheet FORM.
  const SHEET = /\b(appears?|appear|shown|set\s+out|laid\s+out|drawn?|write|type|enter)\b[^.!?]{0,40}\bin\s+(a|the|your)\s+spread\s?sheet\b/i;
  // …and only a table SHAPED like one: a data grid of short cells, never a prose table.
  const gridlike = (rows) => Array.isArray(rows) && rows.length >= 2 && rows[0].length <= 6
    && rows.every((r) => r.every((c) => ((c && c.text) || "").trim().length <= 40));
  // A table the author already typed AS a spreadsheet carries its own letter row and
  // number column; sheetgrid() draws those itself, so left in they print twice (A, B
  // inside A, B, C). Only an exact A, B, C… over 1, 2, 3… counts, so data is never lost.
  const dropOwnFurniture = (rows) => {
    const t = (c) => ((c && c.text) || "").trim();
    const lettered = t(rows[0][0]) === "" && rows[0].length > 1
      && rows[0].slice(1).every((c, i) => t(c) === String.fromCharCode(65 + i));
    const numbered = rows.slice(1).every((r, i) => t(r[0]) === String(i + 1));
    if (!lettered || !numbered) return;
    rows.shift();
    for (const r of rows) r.shift();
  };
  const markSheet = (x) => { dropOwnFurniture(x.rows); x.sheet = true; };
  const words = (b) => {
    const bits = [b.heading, b.title, ...(b.intro || [])];
    for (const p of b.parts || []) bits.push(p.q, p.a);
    for (const x of b.body || []) bits.push(x.plain || x.text || "");
    return bits.filter(Boolean).join(" ");
  };
  const walk = (arr) => {
    for (const b of arr || []) {
      if (!b || typeof b !== "object") continue;
      if ((b.parts || b.body) && SHEET.test(words(b))) {
        for (const p of b.parts || []) if (p.kind === "table" && gridlike(p.rows)) markSheet(p);
        for (const x of b.body || []) if (x.t === "table" && gridlike(x.rows)) markSheet(x);
      }
      for (const k of Object.keys(b)) if (Array.isArray(b[k])) walk(b[k]);
    }
  };
  walk(blocks);
}

// A hand-typed LIST OF FIGURES / LIST OF TABLES drifts away from the captions it names.
// Authors type these lists by hand, and when a figure or table is added or dropped during
// editing the list is rarely renumbered to match: the Food and Nutrition Form 2 Learner's
// Book lists ELEVEN tables for the ten its body actually carries, so from the second entry
// on every number was one too high — the list called "Differences between Herbs and
// Spices" Table 6 while its own caption printed Table 5.
//
// That is not cosmetic. loentry() resolves each entry's PAGE NUMBER by querying the label
// of the table or figure it names (see generic-template.typ), so a number that is one out
// sends the reader to a DIFFERENT table's page, and an entry that names nothing in the
// book at all falls back to the typed page number — which is usually empty, printing a
// contents line with no page against it.
//
// The body is authoritative: its captions carry the labels and are what the reader sees.
// Both sequences are written in the same order, so walk them together and give each
// surviving entry the number its caption actually bears, dropping an entry that matches no
// caption anywhere in the book. TITLES are left exactly as the author wrote them — the
// wording of a contents line is the author's to choose, and only the number is
// load-bearing. If the two cannot be aligned with confidence (more than a third of the
// entries would have to be dropped) the list is left untouched and the mismatch reported,
// because a wrongly pruned contents page is worse than a stale one.
function reconcileCaptionLists(blocks) {
  const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();
  const toks = (s) => new Set(norm(s).split(" ").filter(Boolean));
  const similar = (a, b) => {
    const na = norm(a), nb = norm(b);
    if (!na || !nb) return false;
    if (na === nb || na.includes(nb) || nb.includes(na)) return true;
    const ta = toks(a), tb = toks(b);
    let inter = 0;
    for (const t of ta) if (tb.has(t)) inter++;
    const union = ta.size + tb.size - inter;
    return union > 0 && inter / union >= 0.5;
  };
  // The runs of loentry blocks that make up each list section, so the caption sweep below
  // can skip them — an entry reads exactly like the caption it names, and counting it as
  // one would have the list reconciled against itself.
  const runs = [];
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    const m = b && typeof b.text === "string" && b.text.match(/^\s*LIST OF\s+(FIGURE|TABLE)S?\s*$/i);
    if (!m) continue;
    let j = i + 1;
    const from = j;
    while (j < blocks.length && blocks[j] && blocks[j].t === "loentry") j++;
    if (j > from) runs.push({ kind: m[1].toUpperCase(), from, to: j });
    i = j - 1;
  }
  if (!runs.length) return;
  const inRun = (idx) => runs.some((r) => idx >= r.from && idx < r.to);
  // The real captions, in document order. The colon is required: it is what separates a
  // caption ("Table 5: Differences…") from ordinary prose that merely mentions a table
  // ("Table 2 below shows…"), which must never be mistaken for one.
  const caps = { FIGURE: [], TABLE: [] };
  for (let i = 0; i < blocks.length; i++) {
    if (inRun(i)) continue;
    const plain = blockPlain(blocks[i]);
    if (!plain) continue;
    // "Fig 3:" is the same caption as "Figure 3:" — the Geography Form 1 LB labels every
    // figure that way, and its list was left with the manuscript's stale numbers.
    const cm = plain.trim().match(/^(Figure|Fig\.?|Table)\s+(\d+)\s*:\s*(.+)$/i);
    if (!cm) continue;
    caps[/^fig/i.test(cm[1]) ? "FIGURE" : "TABLE"].push({ num: cm[2], title: cm[3].trim() });
  }
  for (const r of runs) {
    const list = caps[r.kind];
    if (!list || !list.length) continue;
    const entries = blocks.slice(r.from, r.to);
    const keep = [];
    const changed = [];
    let dropped = 0, ci = 0;
    for (const e of entries) {
      let found = -1;
      for (let k = ci; k < list.length; k++) if (similar(e.title, list[k].title)) { found = k; break; }
      if (found < 0) { dropped++; continue; }
      const want = list[found].num;
      // Compare the NUMBER itself rather than matching it inside the label: "Table 1" and
      // "Table 11" both contain "1", so a substring test would call a wrong number right.
      const cur = typeof e.num === "string" ? (e.num.match(/[0-9]+/) || [])[0] : undefined;
      if (cur !== undefined && cur !== want) {
        changed.push(`${e.num} -> ${e.num.replace(/\d+/, want)}`);
        e.num = e.num.replace(/\d+/, want);
      }
      ci = found + 1;
      keep.push(e);
    }
    if (dropped > Math.max(1, Math.floor(entries.length / 3))) {
      console.warn(`!  LIST OF ${r.kind}S does not line up with the book's ${r.kind.toLowerCase()} captions `
        + `(${entries.length} entries, ${list.length} captions) — left as the author typed it`);
      continue;
    }
    if (!dropped && !changed.length) continue;
    blocks.splice(r.from, r.to - r.from, ...keep);
    const shift = keep.length - (r.to - r.from);
    for (const o of runs) if (o.from > r.from) { o.from += shift; o.to += shift; }
    console.log(`   LIST OF ${r.kind}S: ${dropped ? `dropped ${dropped} entry/entries naming no ${r.kind.toLowerCase()} in the book; ` : ""}`
      + `${changed.length ? `renumbered ${changed.length} to match the captions (${changed.slice(0, 3).join(", ")}${changed.length > 3 ? ", …" : ""})` : "numbers already matched"}`);
  }
}

function normaliseQuestionMarkBold(blocks) {
  const fixSegs = (segs) => {
    if (!Array.isArray(segs) || segs.length === 0) return;
    for (let i = 0; i < segs.length; i++) {
      const s = segs[i];
      if (!s || !s.t) continue;
      if (s.b) {
        if (/^\s*\?+\s*$/.test(s.t) || /^\s*\?+[\s"”']*$/.test(s.t)) {
          const prevNonSpace = segs.slice(0, i).reverse().find((p) => p && p.t && p.t.trim().length > 0);
          if (prevNonSpace && !prevNonSpace.b) {
            s.b = false;
          }
        }
      }
    }
  };

  const walk = (arr) => {
    if (!Array.isArray(arr)) return;
    for (const b of arr) {
      if (!b || typeof b !== "object") continue;
      if (Array.isArray(b.segs)) fixSegs(b.segs);
      if (Array.isArray(b.qseg)) fixSegs(b.qseg);
      if (Array.isArray(b.parts)) {
        for (const p of b.parts) {
          if (p && Array.isArray(p.qseg)) fixSegs(p.qseg);
          if (p && Array.isArray(p.segs)) fixSegs(p.segs);
        }
      }
      for (const k of Object.keys(b)) {
        if (Array.isArray(b[k])) walk(b[k]);
      }
    }
  };
  walk(blocks);
}

  // `orIndividually: false` switches the pass above off for one book. It was added
  // because a reviewer wanted every activity to admit solo work, and it writes "or
  // individually" into a body that only offered group or pair work. The Musical Arts
  // Form 5 Teacher's Guide came back with the opposite instruction — "delete so that
  // in pairs remains" — marked on three of the thirteen activities the pass had
  // touched. Honouring only those three would leave the same book saying it two ways,
  // which is the fault its reviewer objected to most often, so this is a per-book
  // switch rather than three surgical edits: off, the activities read exactly as the
  // manuscript wrote them, and every other book keeps the rule.
  // `orIndividuallyKeep: ["…"]` leaves a run containing that wording alone, for a reviewer
  // who has dictated one activity's exact words ("Ask learners to work in pairs") while
  // the rule stays on for the rest of the book.
  if (ov.orIndividually !== false) ensureOrIndividually(blocks, ov.orIndividuallyKeep || []);
  normaliseQuestionMarkBold(blocks);
  fillLayoutCredit(blocks, ov.layoutCredit || LAYOUT_CREDIT, Array.isArray(ov.authors) ? ov.authors : []);  // credit the typesetter on the "Cover and Book Layout:" line
  labelIntroductions(blocks);
  unnumberCompetenceCodes(blocks);
  boldAuthorNames(blocks);

  // Primary Teacher's Guides: house-style polish + box each Learning Activity /
  // Exercise / Assessment (the manuscript leaves them as plain flowing text). The
  // theme flag turns on both polish + boxing; a per-book `boxActivities` override
  // turns on JUST the boxing (e.g. a local-language TG whose activities the author
  // left as bold headings, to match its Learner's Book).
  stripManuscriptBackCover(blocks, (THEMES[theme] || {}).subject);
  mergeContinuationActivities(blocks);
  splitActivityTables(blocks);
  convertTableActivities(blocks);
  liftRunOnBoxSections(blocks);   // a hand-drawn box that swallowed the sections after it
  normaliseLessonBanners(blocks);
  blocks = dedupeAdjacentHeadings(blocks);
  fixStrayBodyH1s(blocks);
  stripEditorialComments(blocks);
  clearStrayRed(blocks);
  // Every Teacher's Guide is black-and-white inside by default (see the fuller note
  // by the theme-colour greying below); `blackWhite: false` opts a rare TG back out.
  const wantsBlackWhite = ov.blackWhite === false ? false : (ov.blackWhite === true || isTeacherBookName(base));
  if (wantsBlackWhite) clearAllInlineColor(blocks);
  const boxOpts = { looseStarts: !!ov.boxifyLoose, mergeColon: !!ov.mergeActivityColon, boxHeads: ov.boxHeads || [] };
  // Unlike the rest of proofPolish()'s lesson-field normalisation, "General/Specific
  // Competence(s)" case is a house-style rule for every book, not just the boxActivities
  // ones — see normaliseCompetenceLabels() above.
  normaliseCompetenceLabels(blocks);
  if ((THEMES[theme] || {}).boxActivities) { proofPolish(blocks); blocks = boxifyActivities(blocks, boxOpts); }
  else if (ov.boxActivities) { if (ov.polish) proofPolish(blocks); blocks = boxifyActivities(blocks, boxOpts); }
  // after boxing, so the assessment bodies exist to scan
  boldGuideLabels(blocks);   // and so do the activity bodies proofPolish couldn't reach
  unifyStrayLabels(blocks);  // a field name the book also uses as a sub-head IS that sub-head
  spaceOptionMarkers(blocks); // "(a) Sleeping(b) Reading" -> "(a) Sleeping (b) Reading"
  boldAssessmentSections(blocks);
  boldSafetyAndSteps(blocks);
  // Teacher's Guide: peel each inline "Possible Answer:" off its question onto its own line.
  splitAnswerLabels(blocks);
  // …and unfold a multi-part question the manuscript typed as ONE paragraph of soft
  // line breaks, so its a)/b) parts sit in the same indented rows as everywhere else.
  splitFoldedSubParts(blocks);
  // …and unfold a numbered run the writer typed as ONE paragraph of soft line breaks,
  // so each item hangs in the marker column like every other numbered line in the book.
  splitNumberedRuns(blocks);
  // …and drop the same answer label wherever else it survives - opening a paragraph or
  // list item inside a box body, or opening a line inside one out in running prose - so
  // that every expected answer in the book is marked by its italic and nothing else.
  stripStrayAnswerLabels(blocks);
  // …and the second half of an answer the manuscript split into its own paragraph is set
  // the same way as the first.
  italiciseAnswerTails(blocks);
  uniformQuestionLines(blocks);
  // Runs here, not in applyOverrides(): a box the author drew as a one-cell Word table
  // only becomes an `activity` block at convertTableActivities() above, so an override
  // naming its title cannot see it any earlier.
  applySplitBoxTitle(blocks, ov.splitBoxTitle);
  // House style: a heading that is only a box label ends without punctuation…
  stripBoxLabelPunct(blocks);
  applyActivityGuide(blocks, ov);
  applyAnswerLabels(blocks, ov.answerLabels);
  // …and every structural box label reads in one case across the book.
  uniformBoxLabelCase(blocks);
  // …no heading capitalises a function word in the middle of itself, asked for or not…
  lowercaseHeadingFunctionWords(blocks);
  // …and, where a book has been asked for a specific heading case rather than its own
  // majority, settle that for every box title and sub-topic head at once.
  applyHeadingCase(blocks, ov.headingCase);
  // `listKeepMarker: true`: a bulleted list the manuscript typed under "Possible Responses"
  // leaves its activity box with the label as paragraphs that still carry `marker`, and
  // #para prints no marker, so the bullets vanished (RE Form 3 TG, printed page 9). Opt-in:
  // other books were reviewed with these lists bare.
  if (ov.listKeepMarker) {
    for (const b of blocks) {
      if (b && b.t === "para" && b.isList && b.marker === "•" && Array.isArray(b.segs)) b.t = "listitem";
    }
  }
  // `asBullet: ["start of line", …]`: a line that should be a bullet but was typed, or split
  // off by `splitBefore`, as a plain paragraph.
  for (const k of ov.asBullet || []) {
    const b = blocks.find((x) => x && x.t === "para" && blockPlain(x).trim().startsWith(k));
    if (b) { b.t = "listitem"; b.marker = "•"; } else console.warn("!  asBullet not matched:", k);
  }
  // Runs after applyOverrides() above, so a unit heading corrected by an override is the
  // one compared against the sub-heading below it.
  dropUnitTitleEcho(blocks);
  // Group each lesson's header metadata into one distinct 14pt panel (Teacher's Guide).
  if (ov.polish) blocks = groupLessonMeta(blocks);
  reorderFrontmatter(blocks);   // house-style front-matter order (see the function)
  reorderBackmatter(blocks, ov.glossaryTitle);
  // The author's hand-typed LIST OF FIGURES/TABLES, reconciled against the captions the
  // book actually carries. Runs here, after reorderBackmatter has put the back matter into
  // its final order, so the entries are matched against the finished block list.
  reconcileCaptionLists(blocks);

  // Primary Learner's Books drop the teacher/curriculum scaffolding (Sub-Topics,
  // Specific Competences, Acronyms, Glossary, List of Figures, References). Gated on the
  // grade-derived level + "not a Teacher's Guide"; a per-book `keepScaffold: true`
  // override opts a specific Learner's Book back out.
  const isPrimaryLB = eduLevel === "Primary Education Level" && !isTeacherBookName(base);
  if (isPrimaryLB && !ov.keepScaffold) blocks = stripPrimaryScaffold(blocks);

  // ZEPH house style: put the OFFICIAL ZEPH logo (zeph-logo/image.png — a clean
  // transparent-background mark) on the front + back covers of EVERY book,
  // regardless of theme/variant. This unconditionally overwrites whatever
  // `cov.logo` the cover-detection pass in import-docx.js may have picked up
  // (it grabs any small image sitting on the manuscript's own title page as a
  // "publisher logo" — for classic/modern/literary/panel books that was never
  // replaced, so a manuscript's own flattened, white-background copy of the
  // logo ended up on the cover, showing as a visible white box/container
  // around the mark instead of our clean cut-out). Every book published
  // through this pipeline is a ZEPH book, so the logo should always be ours.
  //
  // synthesiseCover on a manuscript where the importer found no cover at all (it
  // looks for one only in front of a copyright line, and some manuscripts open on a
  // bare title with no copyright page): start an empty cover so the synthesis below
  // builds it, rather than the key silently doing nothing and the book going out
  // coverless, with no back cover or spread either. (Literature in English Form 5
  // TG: a mock-up cover picture, three title lines, then straight into the contents.)
  if (ov.synthesiseCover && !blocks.some((b) => b.t === "cover")) {
    blocks.unshift({ t: "cover", lines: [], byline: [], hero: null, logo: null });
  }
  {
    const zeph = path.join(ROOT, "zeph-logo", "image.png");
    if (fs.existsSync(zeph) && !ov.anonymous) {
      media.push({ src: zeph, name: "zeph_logo.png" });
      const cov = blocks.find((b) => b.t === "cover");
      if (cov) cov.logo = { file: "zeph_logo.png" };
    }
  }
  // A per-book cover photo, for a book whose manuscript ships no cover image
  // (e.g. Physics). Resolved relative to the .docx; injected as the cover hero.
  if (ov.coverImage) {
    const p = path.isAbsolute(ov.coverImage) ? ov.coverImage : path.resolve(path.dirname(docxPath), ov.coverImage);
    if (fs.existsSync(p)) {
      const nm = "cover_hero" + path.extname(p);
      media.push({ src: p, name: nm });
      const cov = blocks.find((b) => b.t === "cover");
      if (cov) cov.hero = { file: nm, w: 0, tall: false };
    } else console.warn("!  coverImage not found:", p);
  }

  // A manuscript can ship its OWN fully-designed cover graphic — title, book
  // type, authors, and publisher/logo already baked into the image, rather
  // than a plain hero photo for the template to frame and caption. Drawing
  // the template's own title/byline/logo on top of one of these duplicates
  // everything the image already carries. This is an explicit opt-in (not
  // auto-detected — a full-bleed image doesn't by itself say whether it's a
  // finished cover or just a big photo) once a book's cover page has been
  // confirmed pre-designed like this; see cover()'s `finished` branch in
  // generic-template.typ, which renders the hero full-bleed and skips every
  // other overlay.
  if (ov.finishedCover) {
    const cov = blocks.find((b) => b.t === "cover");
    if (cov && cov.hero) cov.finished = true;
    else console.warn("!  finishedCover set but no cover hero image was detected on the manuscript's cover page");
  }

  // Cover fallback: some Teacher's Guides have no detectable big-font title on
  // their cover page, leaving the cover (and title page) with no title. Synthesise
  // a clean, consistent cover from the theme's subject + the grade/book-type
  // parsed from the file name — so every book gets a proper cover regardless of
  // how messy the source cover page is.
  {
    const cov = blocks.find((b) => b.t === "cover");
    const linesArr = (cov && cov.lines) || [];
    const t0 = (linesArr[0] || "").trim();
    // An "eyebrow" is any line that states the EDUCATION LEVEL rather than the subject.
    // Manuscripts write it a dozen ways — the full house string ("Secondary Education
    // Ordinary Level"), but just as often a bare "SECONDARY LEVEL", "PRIMARY LEVEL" or
    // "SECONDARY SCHOOL". Matching only the house string made the short forms look like a
    // subject, so the cover printed "SECONDARY LEVEL" as its title with the real subject
    // (the next line) dropped, and the template's own eyebrow repeated above it. No real
    // subject is called "Secondary"/"Primary", so matching the whole line is safe.
    const isEyebrow = /^(junior\s+|senior\s+)?(secondary|primary|basic)(\s+(education|school))?(\s+(ordinary|advanced|higher))?(\s+level)?$/i.test(t0);
    const hasForm = linesArr.some((l) => /\b(form|grade)\s*\d/i.test(l));
    // Good detection = a real subject on line 0 (short, not the eyebrow) OR a
    // "… Form N" subject line somewhere. Otherwise the manuscript cover is junk
    // (eyebrow-only, empty, or a stray sentence) — synthesise a clean cover.
    // The two cover layouts expect different line shapes, so judge "good" per
    // variant: the SCIENCE cover takes the subject from line 0 (good if line 0 is
    // a real short subject, or a "… Form N" line exists); the SERIES cover takes
    // the eyebrow from line 0 (good only if line 0 IS the standard eyebrow AND a
    // subject+form line follows, like English). Otherwise synthesise a clean cover.
    // Only the SERIES cover is eyebrow-first. Every other layout — science, literary,
    // panel, classic — prints line 0 AS the title, so an eyebrow sitting there is never
    // a good title however many "Form N" lines follow it, and `hasForm` must not rescue
    // it. Judging them all by the series rule is what put "SECONDARY EDUCATION" across
    // the front of the Literature in English Form 1 Learner's Book, with the subject
    // nowhere on the cover and "FORM 1 · FORM 1" where the grade and book type belong.
    const goodTitle = variant === "series"
      ? (isEyebrow && hasForm)
      : (!isEyebrow && ((t0.length > 0 && t0.length <= 34) || hasForm));
    // Local-language covers are extra-inconsistent — always synthesise (keeping any
    // hero photo + real author names).
    const LANG_THEMES = new Set(["nyanja", "tonga", "lunda", "luvale", "bemba", "silozi"]);
    // synthesiseCover: true — force synthesis even when goodTitle passes. A manuscript
    // can pass the (loose) goodTitle heuristic — eyebrow on line 0, SOME line mentioning
    // "Form N" — while still not matching this variant's actual 3-line shape (e.g. the
    // subject and "Form N" split onto two separate lines instead of one combined line,
    // which the "series" cover template doesn't expect), leaving the rendered cover
    // broken (blank subject, a duplicated "Form N"). Opt in per book once spotted.
    if (cov && (!goodTitle || LANG_THEMES.has(theme) || ov.synthesiseCover)) {
      const T = THEMES[theme] || {};
      const subj = (ov.subject || T.subject || (T.hdrleft || base)
        .replace(/^(Secondary Education Ordinary Level|Primary School)\s*/i, "").trim() || base).toUpperCase();
      // the grade/form in the file name wins over the theme's default level
      const eyebrow = eduLevel ? eduLevel.toUpperCase() : (T.eyebrow || "SECONDARY EDUCATION ORDINARY LEVEL");
      const gm = detectName.match(/(form|grade)\s*\d+/i);           // no \b: "_Form 1_" too
      // The manuscript file is occasionally saved without the form/grade digit in its own
      // name ("…Form Learners Book…" — missing the "1"). Fall back to the manuscript's OWN
      // (messy) cover lines for a "Form N"/"Grade N" mention before giving up — otherwise an
      // empty `grade` here starves the series-cover template of ANY form/grade line to find,
      // and it falls back to showing the EYEBROW as the title (see cover() in the template:
      // with no form/grade line, `name` defaults to `subject` = lines[0] = the eyebrow).
      const gm2 = gm || linesArr.map((l) => l.match(/(form|grade)\s*\d+/i)).find(Boolean);
      const grade = gm2 ? titleCaseGrade(gm2[0]) : "";
      const booktype = isTeacherBookName(base) ? "Teacher’s Guide" : "Learner’s Book";
      // The two cover layouts read `lines` differently: the science cover takes
      // the subject from line 0; the series cover takes the eyebrow from line 0
      // and the subject (+form) from the next line.
      cov.lines = variant === "series"
        ? [eyebrow, (subj + (grade ? " " + grade.toUpperCase() : "")).trim(), booktype]
        : [subj, grade, booktype].filter(Boolean);
      // keep only plausible author names from the (often messy) detected byline,
      // dropping book-type / publisher / title / topic fragments.
      const isAuthor = (t) => {
        const s = (t || "").trim();
        if (s.length < 3 || s.length > 40) return false;
        return !/publish|lusaka|p\.?o\.? box|industrial|\broad\b|mukanda|buku|icitabo|fomu|\bform\b|\bgrade\b|ordinary level|teacher|learner|musambi|walongi|wakadizi/i.test(s);
      };
      cov.byline = (cov.byline || []).filter(isAuthor);
      console.log("   synthesised cover:", cov.lines.join(" / "), "| authors:", cov.byline.length);
    }
    // Fallback: the manuscript's own cover page sometimes carries no author
    // byline at all (no names before the copyright block for the detection
    // above to find), even though the book has a full "AUTHORS" bio section
    // further into the front matter — each bio paragraph opens with the
    // author's name as its own bold run (e.g. "**Adrian Mudenda** holds a
    // Bachelor's Degree…"), a convention shared across these Teacher's Guides.
    // Pull those names in so the cover isn't left byline-less just because the
    // source cover page itself never had one; an explicit `authors` override
    // (including `[]` to hide the byline) still wins below.
    if (cov && (!cov.byline || !cov.byline.length) && !Array.isArray(ov.authors)) {
      const isHeadType = (b) => b && (b.t === "h1" || b.t === "h2" || b.t === "h3" || b.t === "head");
      const authHeadIdx = blocks.findIndex((b) => isHeadType(b) && /^(THE\s+)?AUTHORS?$/i.test((b.text || "").trim()));
      if (authHeadIdx >= 0) {
        const names = [];
        for (let i = authHeadIdx + 1; i < blocks.length; i++) {
          const b = blocks[i];
          if (isHeadType(b)) break;                                  // next section ends the bios
          const seg0 = Array.isArray(b.segs) && b.segs[0];
          if (!seg0 || !seg0.b) continue;                            // bio opens with a bold name
          const name = (seg0.t || "").trim();
          if (name.length >= 3 && name.length <= 40 && /^[A-Z][A-Za-z'`.\- ]+$/.test(name)) names.push(name);
        }
        if (names.length) {
          cov.byline = names;
          console.log("   authors pulled from manuscript's AUTHORS section:", names.join(", "));
        }
      }
    }
    // Explicit author list from overrides wins (restores names the manuscript
    // buried in a long bio line, which the name-filter drops). An empty array is a
    // deliberate "hide the author byline" — the client didn't want names credited
    // on the cover — as distinct from omitting the key (leave the detected byline
    // alone).
    if (cov && Array.isArray(ov.authors)) cov.byline = ov.authors.slice();
    // A localised book-type label (e.g. Lunda "MUKANDA WAKADIZI" = Learner's
    // Book) replaces the synthesised English booktype on the cover.
    if (cov && ov.booktype && cov.lines && cov.lines.length) cov.lines[cov.lines.length - 1] = ov.booktype;
  }

  // ---- CDC SYLLABUS post-processing (landscape matrix book) ----------------------
  if (variant === "syllabus") {
    blocks = flattenSyllabusBoxes(blocks);
    // The importer may KEEP the manuscript's list bullets inside matrix cells; the matrix
    // renders its own bullets, so strip the source ones (from cell text + segs) to avoid
    // a doubled "• •" in the activities column and a stray bullet on numbered topics.
    for (const b of blocks) {
      if (!Array.isArray(b.rows)) continue;
      for (const row of b.rows) for (const c of row) {
        if (!c) continue;
        if (typeof c.text === "string") c.text = c.text.replace(/[•▪◦●·‣∙]\s?/g, "");
        if (Array.isArray(c.segs)) for (const s of c.segs) if (typeof s.t === "string") s.t = s.t.replace(/[•▪◦●·‣∙]\s?/g, "");
      }
    }
    // The manuscript's own "TABLE OF CONTENT" heading is left over after its TOC1 lines
    // became the generated outline; relabel it VISION (the section that follows it) so the
    // duplicate banner disappears and the outline shows VISION, not a self-referential TOC.
    for (const b of blocks) {
      if (/^h[12]$/.test(b.t) && /^table of contents?$/i.test((b.text || "").trim())) {
        b.t = "h1"; b.text = "VISION"; break;
      }
    }
    blocks = fixSyllabusSignatures(blocks);
    // Appendix "YEAR 1" is a heading but "YEAR 2" a plain para — promote bare "YEAR N".
    for (const b of blocks) {
      if (b.t === "para" && /^year\s+\d+$/i.test((blockPlain(b) || "").trim())) {
        b.t = "head"; b.text = (blockPlain(b) || "").trim().toUpperCase(); delete b.segs;
      }
    }
    // COMPETENCES AND DESCRIPTORS table: first column (competence names) in UPPERCASE.
    for (const b of blocks) {
      if (!Array.isArray(b.rows)) continue;
      const hi = b.rows.findIndex((r) => r.length >= 2
        && /^competen/i.test((r[0].text || "").trim()) && /descriptor/i.test((r[1].text || "").trim()));
      if (hi < 0) continue;
      for (let ri = hi + 1; ri < b.rows.length; ri++) {
        const c = b.rows[ri][0];
        if (!c) continue;
        if (c.text) c.text = c.text.toUpperCase();
        if (Array.isArray(c.segs)) for (const s of c.segs) if (s.t) s.t = s.t.toUpperCase();
      }
    }
    const cov = blocks.find((b) => b.t === "cover");
    if (cov) {
      // Cover images: the Zambia coat of arms at the TOP (bundled asset — the engine may
      // force the ZEPH logo onto a manuscript cover, so don't rely on the manuscript's own
      // logo), and the CDC roundel below the band (the manuscript ships it as unreadable WMF).
      const crest = path.join(__dirname, "assets", "zambia-crest.png");
      if (fs.existsSync(crest)) { media.push({ name: "syl_crest.png", src: crest }); cov.hero = { file: "syl_crest.png" }; }
      else if (cov.logo && cov.logo.file) cov.hero = cov.logo;
      const cdc = path.join(__dirname, "assets", "cdc-badge.png");
      if (fs.existsSync(cdc)) { media.push({ name: "syl_cdc.png", src: cdc }); cov.logo = { file: "syl_cdc.png" }; }
      else cov.logo = null;
      // Greyscale crest + badge for the B&W title page (the cover keeps colour ones).
      const crestG = path.join(__dirname, "assets", "crest-grey.png");
      const cdcG = path.join(__dirname, "assets", "cdc-badge-grey.png");
      if (fs.existsSync(crestG)) { media.push({ name: "syl_crest_grey.png", src: crestG }); cov.heroGrey = { file: "syl_crest_grey.png" }; }
      if (fs.existsSync(cdcG)) { media.push({ name: "syl_cdc_grey.png", src: cdcG }); cov.logoGrey = { file: "syl_cdc_grey.png" }; }
    }
    const Tsyl = THEMES[theme] || {};
    blocks = applySyllabusFront(blocks, { year: Tsyl.year || "", level: Tsyl.eyebrow || "", isbn: ov.isbn || null });
  }

  // Keep a Topic banner (h1) and its FIRST Sub-Topic (h2) together when the
  // manuscript gave that Topic no introduction of its own — subhead() otherwise
  // force-page-breaks before every Sub-Topic unconditionally (house style: a
  // Sub-Topic always starts a fresh page), which is fine when the Topic banner's
  // page is already filled by an intro paragraph, but strands the banner alone
  // on a near-empty page when there's nothing between it and the first Sub-Topic
  // (e.g. Form 4 Food and Nutrition TG's "TOPIC 4.2: FOOD SERVICE", which the
  // manuscript runs straight into "Sub-Topic 4.2.1" with no Topic-level intro).
  // Applies to every book variant, not just the syllabus matrix layout.
  // Widened twice since, both for the same reason the rule was written: the test is
  // whether the page left behind would be near-empty, and "nothing at all between the
  // two headings" turned out to be only the most extreme way for that to happen.
  //
  // First, a SHORT intro counts as near-empty. The Literature in English Form 1
  // Teacher's Guide gives each Topic a two-sentence overview, so the walk below hit a
  // non-blank paragraph, declined to set nobreak, and the Topic banner got a page of
  // its own carrying three lines and about 80% white before the first Sub-Topic
  // started the next one. A Topic page is worth spending only when there is enough
  // text to fill it; TOPIC_INTRO_FILL is the measured floor, in characters, below
  // which the intro plainly will not.
  //
  // Second, the same treatment for a Topic banner under its UNIT heading. A unit page
  // carries the unit title and nothing else whatever, so a Topic breaking again
  // straight afterwards spends a second page before any teaching begins — three
  // near-empty pages in a row at the head of every unit (printed 8 and 9, 18 and 19,
  // 62 and 63 in that Teacher's Guide). topicbanner() takes nobrk for this.
  const TOPIC_INTRO_FILL = 600;
  const runLen = (from, to) => {
    let n = 0;
    for (let k = from; k < to; k++) {
      const b = blocks[k];
      if (!b) continue;
      if (b.t === "table" || b.t === "img") return TOPIC_INTRO_FILL;  // a table or picture fills a page
      n += ((blockPlain(b) || "").trim()).length;
    }
    return n;
  };
  for (let i = 1; i < blocks.length; i++) {
    const kind = blocks[i].t;
    if (kind !== "h2" && kind !== "h1") continue;
    // walk back over whatever sits between this heading and the one above it
    let j = i - 1;
    while (j >= 0 && (blocks[j].t === "para" || blocks[j].t === "listitem")) j--;
    if (j < 0) continue;
    // A Unit heading and a Topic banner are both h1; what separates them is that only a
    // Topic's text matches TOPIC_RE (the emitter routes on exactly that, sending one to
    // topicbanner() and the other to sectionhead()).
    const isTopic = (b) => b.t === "h1" && TOPIC_RE.test(b.text || "");
    const isUnit = (b) => b.t === "h1" && !TOPIC_RE.test(b.text || "");
    // an h2 hangs under its Topic; a Topic hangs under its Unit heading
    const pairs = (kind === "h2" && blocks[j].t === "h1") || (isTopic(blocks[i]) && isUnit(blocks[j]));
    if (!pairs) continue;
    if (runLen(j + 1, i) < TOPIC_INTRO_FILL) blocks[i].nobreak = true;
  }

  // Restructure the front matter (title page, roman/arabic numbering, etc.).
  // Auto-number the lessons only for "series" (English) — the Physics sub-topics
  // are already numbered ("Sub-Topic 4.1.1: …") in the manuscript.
  // Airy spacing between front-matter paragraphs (clear separation matters more
  // than fitting a section on one page).
  if (seriesLike) blocks = applySeriesFront(blocks, {
    numberLessons: variant === "series",
    // Primary Teacher's Guides have longer front-matter sections; a tighter gap
    // keeps each (e.g. the Acknowledgement + its signatory) on a single page.
    // `fmSpacing` (override, e.g. "1.5em") sets it for one book whose front-matter section
    // runs a line or two over its page at the default.
    fmSpacing: ov.fmSpacing || ((THEMES[theme] || {}).boxActivities ? "1.3em" : "1.9em"),
    // `imprintSpacing` (override, e.g. "0.9em"): the copyright page sits before the
    // front-matter spacing is set, at the document's default gap — at a primary
    // Learner's Book's large type its last group (ISBN, Printed by) ran onto a page of
    // its own when the layout credit took two names. Opt-in, one book at a time.
    imprintSpacing: ov.imprintSpacing,
  }, detectName);
  else if (variant === "literary") {
    blocks = groupSignatories(blocks);
    // The house front-matter paragraph gap (the series books' 1.9em) from the first
    // front-matter section to the first unit, then back to the body spacing (0.86em).
    const unitAt = blocks.findIndex((b) => b.t === "h1" && /^(UNIT|TOPIC|CHAPTER)\b/i.test(b.text || ""));
    const fmAt = blocks.findIndex((b, i) => b.t === "h1" && (unitAt < 0 || i < unitAt));
    if (fmAt >= 0 && unitAt > fmAt) {
      blocks.splice(unitAt, 0, { t: "parspacing", v: "0.86em" });
      blocks.splice(fmAt + 1, 0, { t: "parspacing", v: ov.fmSpacing || "1.9em" });
    }
    // The rule under a unit title sits ~14.5pt above whatever follows, as under every
    // other heading rule (user, 2026-10-29: "make the spacing uniform everywhere"). The
    // template's own trailing space suits a following heading, which brings its own
    // room above it; a topic banner or plain text brings less, so top them up here.
    // Measured at 3x on the Literature in English Form 1 TG (Units 2, 3) and LB.
    for (let i = 0; i < blocks.length; i++) {
      const u = blocks[i];
      if (!(u.t === "h1" && /^UNIT\b/i.test(u.text || "") && !TOPIC_RE.test(u.text || ""))) continue;
      let j = i + 1;
      while (j < blocks.length && blocks[j].t === "parspacing") j++;
      const nx = blocks[j];
      if (!nx) continue;
      const gap = nx.t === "h1" && TOPIC_RE.test(nx.text || "") ? "2.8pt"
        : (nx.t === "para" || nx.t === "listitem") ? "5.5pt"
        // a sub-topic head (h2) brings only ~6pt of its own (LB Units One and Two)
        : nx.t === "h2" ? "8.5pt" : null;
      if (gap) blocks.splice(j, 0, { t: "vspace", h: gap });
    }
  }
  // `sigGap` (e.g. "20mm"): a taller signing space above every Foreword/Preface/
  // Acknowledgement signatory than the template's 12 mm, for a reviewer who asked for
  // more room to sign (Hospitality Form 3 LB, round 1). Opt-in per book.
  if (ov.sigGap) for (const b of blocks) if (b.t === "sigspace") b.h = ov.sigGap;

  // Hand signatures (user, 2026-12-22: "apply to the respective people on the front
  // matter … from today onwards those should apply to any book"). A Foreword / Preface /
  // Acknowledgement signatory whose name carries one of these SURNAMES prints that
  // person's signature in the signing space above the name. The files are transparent
  // PNGs in assets/, all re-inked the same near-black (#101010); `h` is each one's
  // printed height, set per signer so the LETTERS come out the same size (the PS's long
  // tail makes hers taller overall). Matched by surname so "Dr. Beatrice Chirwa" and
  // "Beatrice Chirwa (Dr.)" both find it; a signatory not listed keeps the blank space.
  const SIGNERS = [
    { re: /\bMuneku\b/i, file: "sig-muneku.png", h: "19mm" },   // Permanent Secretary (Administration), MoE
    { re: /\bChirwa\b/i, file: "sig-chirwa.png", h: "8.5mm" },  // ZEPH Board Chairperson
    { re: /\bWilkins\b/i, file: "sig-wilkins.png", h: "11mm" }, // ZEPH Managing Director (Agness Mumba Wilkins)
  ];
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    if (b.t !== "signature" || !b.lines || !b.lines.length) continue;
    const who = SIGNERS.find((s) => s.re.test(b.lines[0].text || ""));
    const src = who && path.join(__dirname, "assets", who.file);
    if (!src || !fs.existsSync(src)) continue;
    if (!media.some((m) => m.name === "sig_" + who.file)) media.push({ name: "sig_" + who.file, src });
    b.img = { file: "sig_" + who.file, h: who.h };
    // the signature fills the signing space: drop the blank gap above it
    if (blocks[i - 1] && blocks[i - 1].t === "sigspace") blocks[i - 1] = { t: "vspace", h: "5mm" };
  }

  // `backCover: true` — the house back cover (logo, "Published by", ISBN box) for a
  // portrait layout outside the series/science family, which never gets one from
  // applySeriesFront. Having it is also what lets the printer's cover spread (and its
  // spine) be written for a long book. Opt-in: the Literature in English Form 1 TG
  // reached 125 pages with no back cover and so no spine.
  if (ov.backCover && !seriesLike && variant !== "syllabus" && !blocks.some((b) => b.t === "backcover")) {
    const cov = blocks.find((b) => b.t === "cover");
    if (cov) blocks.push({ t: "backcover", lines: cov.lines, logo: cov.logo });
    else console.warn("!  backCover: the book has no cover to pair it with");
  }

  // `backmatterSpacing` ({ leading, spacing }, e.g. { "leading": "0.6em", "spacing": "0.7em" }):
  // one tighter paragraph setting for the back matter — GLOSSARY and REFERENCES alike, never
  // one without the other — for a book whose glossary or reference list runs one or two
  // entries over its page at the body spacing (0.66em / 0.86em). Opt-in per book.
  if (ov.backmatterSpacing) for (const b of blocks)
    if (b.t === "h1" && /^(GLOSSARY|REFERENCES|BIBLIOGRAPHY)\b/i.test(b.text || "")) b.bmSpacing = ov.backmatterSpacing;

  // `anonymous: true` — a tender copy, judged blind: nothing may identify the book as
  // ZEPH's (books have been disqualified for it). The preliminary pages that identify
  // the book go: everything between the cover and the contents (title page, copyright /
  // imprint with its ISBN, editors, layout credit, Published/Printed by) and, after the
  // contents, the Author(s) bio, Editors, Foreword, Preface and Acknowledgement(s) —
  // their signatories and thanks name the publisher, its staff and the reviewers. The
  // contents page, Introduction, competences and the rest of the front matter STAY:
  // they describe the book, not who made it (user, 2026-11-22: "Table of contents is
  // missing and introduction page" on the first Economics Form 5 Dummy). The
  // cover keeps its title but loses the logo and the author byline; the back cover is
  // the bare colour field (the template's `anon` drops "Published by", the ISBN box
  // and every printed publisher name); the spine loses its logo. Pictures the
  // manuscript itself carries (a mock-up cover with a logo baked in) are not touched
  // here — crop or replace those per book.
  if (ov.anonymous) {
    const covI = blocks.findIndex((b) => b.t === "cover");
    const UNIT_START = /^(TOPIC|UNIT|CHAPTER|MODULE|THEME)\s*:?\s*[\dIVX]/i;
    const firstI = blocks.findIndex((b, i) => i > covI && b.t === "h1" && UNIT_START.test(String(b.text || "").trim()));
    if (firstI < 0) console.warn("!  anonymous: no first unit/topic heading found — preliminary pages left in");
    else {
      const MARKER = new Set(["titlestart", "showpage", "bodystart"]);
      const PRELIM = /^(THE\s+)?AUTHOR(S|[’']S|S[’'])?(\s+BIOGRAPH(Y|IES))?$|^ABOUT\s+THE\s+AUTHORS?$|^EDITORS?$|^FOREW(O|A)RD$|^PREFACE$|^ACKNOWLEDG/i;
      const tocI = blocks.findIndex((b, i) => i > covI && i < firstI && b.t === "toc");
      if (tocI < 0) console.warn("!  anonymous: no contents page found — only the named prelim sections are removed");
      const dropped = [];
      let inPrelim = false;
      const front = blocks.slice(covI + 1, firstI).filter((b, k) => {
        const i = covI + 1 + k;
        if (b.t === "titlepage" || b.t === "imprint") { dropped.push("title/imprint"); return false; }
        if (MARKER.has(b.t) || b.t === "toc") return true;
        if (tocI > covI && i < tocI) return false;            // copyright, ISBN, credits
        if (b.t === "h1") {
          inPrelim = PRELIM.test(String(b.text || "").trim());
          if (inPrelim) dropped.push(String(b.text).trim());
        }
        return !inPrelim;
      });
      blocks.splice(covI + 1, firstI - covI - 1, ...front);
      console.log(`   anonymous: removed the title page, imprint${dropped.length ? " and " + [...new Set(dropped.filter((d) => d !== "title/imprint"))].join(", ") : ""}; contents and the rest of the front matter kept`);
      // Every Dummy opens contents -> Introduction (user, 2026-11-23: "all the dummies
      // should look the same for table of contents and introduction in that order"). A
      // book that puts Acronyms, competences or a List of Figures first gets its whole
      // INTRODUCTION section (sub-headings included, up to the next h1) lifted to straight
      // after the contents; the rest keeps its order. The named book is not touched.
      const end = covI + 1 + front.length;
      const tI = blocks.findIndex((b, i) => i > covI && i < end && b.t === "toc");
      if (tI >= 0) {
        const nextH1 = blocks.findIndex((b, i) => i > tI && i < end && b.t === "h1");
        const inI = blocks.findIndex((b, i) => i > tI && i < end && b.t === "h1" && /^INTRODUCTION$/i.test(String(b.text || "").trim()));
        if (inI > nextH1 && nextH1 >= 0) {
          let stop = blocks.findIndex((b, i) => i > inI && (b.t === "h1" || MARKER.has(b.t)));
          if (stop < 0 || stop > end) stop = end;
          const span = blocks.splice(inI, stop - inI);
          blocks.splice(nextH1, 0, ...span);
          console.log(`   anonymous: INTRODUCTION moved up to follow the contents (was after ${String(blocks[nextH1 + span.length].text).trim()})`);
        }
      }
    }
    for (const b of blocks) {
      if (b.t === "cover") { b.logo = null; b.byline = []; }
      if (b.t === "backcover") b.logo = null;
      if (b.t === "titlepage" || b.t === "imprint") { b.t = "vspace"; b.h = "0pt"; }
    }
    // A list of abbreviations often spells ZEPH out — a paragraph ("ZEPH: Zambia
    // Educational Publishing House") or a two-column table row. In the Dummy that entry
    // goes, wherever the sidecar or manuscript put it (CS, ICT, Hospitality Form 3).
    const ZEPH_ABBR = /^\s*ZEPH\s*[:\-–—]?\s*Zambia Educational Publishing House\s*\.?\s*$/i;
    const rowText = (r) => JSON.stringify(r).replace(/"[a-z]+":/gi, " ").replace(/[{}\[\]",]/g, " ");
    let abbr = 0;
    const scrubAbbr = (arr) => {
      for (let i = arr.length - 1; i >= 0; i--) {
        const b = arr[i]; if (!b || typeof b !== "object") continue;
        if (Array.isArray(b.rows)) {
          const n = b.rows.length;
          b.rows = b.rows.filter((r) => !(Array.isArray(r) && r.length <= 3 && /\bZEPH\b/.test(rowText(r)) && /Zambia Educational Publishing House/.test(rowText(r))));
          abbr += n - b.rows.length;
        } else if (ZEPH_ABBR.test(blockPlain(b))) { arr.splice(i, 1); abbr++; continue; }
        for (const k of ["body", "items", "parts", "children"]) if (Array.isArray(b[k])) scrubAbbr(b[k]);
      }
    };
    scrubAbbr(blocks);
    if (abbr) console.log(`   anonymous: removed ${abbr} "ZEPH" abbreviation entr${abbr === 1 ? "y" : "ies"}`);
  }

  // An ISBN supplied in the overrides is shown on the covers (no barcode).
  if (ov.isbn && !ov.anonymous) for (const b of blocks) if (b.t === "cover" || b.t === "backcover") b.isbn = ov.isbn;

  // Workspace for the compiler: a temp dir holding a _media/ subfolder so the
  // imported images resolve. The template is inlined, so no other files needed.
  const ws = fs.mkdtempSync(path.join(os.tmpdir(), "typeset-"));
  const mediaDir = path.join(ws, "_media");
  fs.mkdirSync(mediaDir, { recursive: true });
  // Generator-watermark removal is on by default for every book, because a stamped
  // "AI-Generated"/"Made with AI" badge is never wanted in print and the detector is
  // narrow enough to leave everything else alone. A book can switch it off wholesale
  // with `"watermark": false`, and a single picture can be excused — or have its badge
  // pointed at by hand, when the detector cannot see one — through that picture's entry
  // in `images` (`"watermark": false`, or a box / list of boxes {x, y, w, h}, in pixels
  // or as 0..1 fractions of the picture). See docs/HOUSE-STYLE.md §5.
  const wmOff = ov.watermark === false;
  const wmPer = (orig) => (orig && imgOverrides[orig] ? imgOverrides[orig].watermark : undefined);
  const wmBoxes = (per) => (Array.isArray(per) ? per : per && typeof per === "object" ? [per] : null);
  const wmNames = [];

  // Copy each imported image into the workspace — first applying the author's Word
  // crop (so a cropped screenshot shows only the kept region, not the whole window),
  // then deepening faint line-art diagrams (photos/crisp diagrams/cut-outs unchanged).
  // Falls back to a plain copy when neither applies or `canvas` isn't available.
  let enhanced = 0, cropped = 0, rotated = 0, emfConv = 0, dewatermarked = 0;
  for (const m of media) {
    const dest = path.join(mediaDir, m.name);
    try {
      let wrote = false;
      // An EMF that wraps a raster: extract the bitmap to PNG so the picture appears
      // instead of being dropped (Typst can't read EMF). If it's genuine vector art
      // with no embedded bitmap, emfToPng returns null and the image is skipped.
      if (m.emf) {
        const png = emfToPng(fs.readFileSync(m.src));
        if (png) { fs.writeFileSync(dest, png); emfConv++; wrote = true; }
      // A picture the author turned in Word (a sideways phone photo of a poster, say):
      // bake the turn in, since the stored bytes are still in the original orientation.
      // rotateImage does the crop itself, in the right order.
      } else if (m.rot && rotateImage(m.src, dest, m.rot, m.crop, fs)) { rotated++; wrote = true; }
      else if (m.crop && cropImage(m.src, dest, m.crop, fs)) { cropped++; wrote = true; }
      else if (enhanceLineArt(m.src, dest, fs)) { enhanced++; wrote = true; }
      else { fs.copyFileSync(m.src, dest); wrote = true; }
      // Take off any generator badge burnt into the picture ("AI-Generated", "Made
      // with AI" and the like, stamped into a corner). Authors paste these pictures in
      // badge and all, and a stamped label has no place in a printed book. The badge's
      // footprint is rebuilt from the picture around it, so nothing else changes and
      // the picture keeps its full frame — see src/typeset/dewatermark.js. Runs LAST,
      // after any crop/rotation, so the badge is hunted in the orientation that prints.
      if (wrote && !wmOff) {
        const per = wmPer(m.orig);
        if (per !== false) {
          const hit = stripWatermark(dest, dest, fs, wmBoxes(per));
          if (hit) { dewatermarked++; wmNames.push(`${m.orig || m.name} (${hit.length})`); }
        }
      }
    } catch (e) { /* skip missing */ }
  }
  // ---- re-encode the staged copies for embedding ----------------------------
  // The pictures the book is BUILT from stay exactly as they are on disk: print
  // artwork is stored as PNG and nothing here touches it. What changes is the copy
  // that goes into the PDF. A 300 DPI photograph costs about fifteen times as much
  // embedded losslessly as it does at high-quality JPEG, and that is the whole
  // difference between a book anyone can send to a proofreader and one nobody can:
  // the Grade 1 CTS Learner's Book went from 9 MB to 277 MB the moment its 81
  // pictures reached print resolution, with nothing visible to show for it.
  //
  // toPrintJpeg() refuses any picture with transparency, and refuses any picture
  // that does not actually shrink — which is what keeps line art, flat-colour
  // diagrams and screenshots as PNG, since those are both the ones PNG already
  // codes well and the ones JPEG would ring on. See src/typeset/image-enhance.js.
  //
  // A book that must stay lossless end to end sets `"embedJpeg": false`.
  const jpegRename = new Map();
  let reJpeg = 0, savedBytes = 0;
  if (ov.embedJpeg !== false) {
    for (const m of media) {
      if (!/\.png$/i.test(m.name) || m.name === "zeph_logo.png") continue;
      const dest = path.join(mediaDir, m.name);
      if (!fs.existsSync(dest)) continue;
      const jname = m.name.replace(/\.png$/i, ".jpg");
      const jdest = path.join(mediaDir, jname);
      const before = fs.statSync(dest).size;
      const after = toPrintJpeg(dest, jdest, fs, ov.embedJpegQuality || 92);
      if (!after) continue;
      try { fs.unlinkSync(dest); } catch (_) { /* leave it; only the name is referenced */ }
      jpegRename.set(m.name, jname);
      m.name = jname;
      reJpeg++; savedBytes += before - after;
    }
  }
  // The blocks still name the pictures by their .png filenames, and Typst resolves an
  // image's format from its extension — a JPEG served as ".png" fails the whole build
  // — so every reference has to follow the rename. Image names reach the template on a
  // `file` property, whatever block carries it (a figure, a row of figures, the cover
  // hero, the logo), so rewrite them wherever they occur rather than enumerating the
  // shapes.
  if (jpegRename.size) {
    const seen = new Set();
    (function renameRefs(x) {
      if (!x || typeof x !== "object" || seen.has(x)) return;
      seen.add(x);
      if (Array.isArray(x)) { for (const v of x) renameRefs(v); return; }
      if (typeof x.file === "string" && jpegRename.has(x.file)) x.file = jpegRename.get(x.file);
      for (const k of Object.keys(x)) if (x[k] && typeof x[k] === "object") renameRefs(x[k]);
    })(blocks);
  }
  if (reJpeg) console.log(`   embedded ${reJpeg} picture(s) as JPEG (${(savedBytes / 1048576).toFixed(0)} MB smaller; stored artwork unchanged)`);
  if (emfConv) console.log(`   recovered ${emfConv} EMF image(s) to PNG`);
  if (cropped) console.log(`   applied Word crop to ${cropped} image(s)`);
  if (rotated) console.log(`   applied Word rotation to ${rotated} image(s)`);
  if (enhanced) console.log(`   enhanced ${enhanced} faint line-art image(s)`);
  if (dewatermarked) console.log(`   removed a generator watermark from ${dewatermarked} image(s): ${wmNames.join(", ")}`);

  const title = deriveTitle(blocks, base);
  // Running-header pill reflects the actual book (e.g. "Form 4 Teacher's Book"
  // vs "Learner's Book"), derived from the cover lines.
  const themeOverrides = {};
  // A per-book subject name (e.g. the CDC name "English Literacy and Language"
  // rather than the theme's short "English") feeds the cover title, eyebrow,
  // title page and running-header pill alike.
  if (ov.subject) themeOverrides.subject = ov.subject;
  // Align the running-header left text with the grade/form-derived education level
  // (the cover eyebrow already uses it), overriding the theme's fixed default so the
  // same local-language theme reads correctly at primary vs secondary level.
  if (eduLevel) {
    const subj = ov.subject || (THEMES[theme] || {}).subject;
    if (subj) { themeOverrides.hdrleft = eduLevel + " " + subj; themeOverrides.eyebrow = eduLevel.toUpperCase(); }
  }
  // Grade 2 primary books get their OWN cover style, visually distinct from Grade 3 —
  // applied to every Grade 2 primary Learner's/Teacher's book regardless of theme
  // (mathsci/cts share the "grade3" cover; primaryeng/local-language use the default).
  const gnum = (detectName.match(/(?:^|[^a-z])grade\s*(\d+)/i) || [])[1];
  if (gnum === "2" && eduLevel === "Primary Education Level") themeOverrides.coverStyle = "grade2";
  // a book may pin a specific cover style (e.g. to A/B-test a Grade 2 cover variant)
  if (ov.coverStyle) themeOverrides.coverStyle = ov.coverStyle;
  // mathBodyFont: true — set equations in the body face (words, digits, operators and
  // single-letter variables), keeping the math font only for fraction bars, roots and
  // other symbols the body face lacks. Without it a fraction of words ("Power Output
  // over Power input") or "v = d/t" prints in a serif beside Arial text; CDC marked it
  // "maintain the same font" (Physics Form 2 TG). Opt-in: math-heavy books keep the
  // math face until someone has looked at them.
  if (ov.mathBodyFont) themeOverrides.mathBodyFont = true;
  if (ov.anonymous) themeOverrides.anon = true;   // tender copy: no publisher name in the template
  const coverB = blocks.find((b) => b.t === "cover");
  if (coverB && coverB.lines && coverB.lines.length) {
    // The book type reads LEARNER'S BOOK in the house style; manuscripts type it
    // "LEARNERS' BOOK" or "LEARNERS BOOK" on their cover page (Agricultural Science
    // Form 5 LB), which went onto the cover, title page and every running head.
    const houseKind = (l) => (/^LEARNERS[’']?\s+BOOK$/i.test(String(l).trim()) ? "LEARNER’S BOOK" : l);
    for (const b of blocks) if (/^(cover|titlepage|backcover)$/.test(b.t) && Array.isArray(b.lines)) b.lines = b.lines.map(houseKind);
    const gl =coverB.lines.find((l) => /\b(form|grade)\s+\d/i.test(l));
    const grade = gl ? (gl.match(/(?:form|grade)\s+\d+/i) || [""])[0] : "";
    const booktype = coverB.lines[coverB.lines.length - 1] || "";
    if (grade && booktype) themeOverrides.hdrtab = titleCase(`${grade} ${booktype}`);
  }
  // Primary-school (Grade 3) books: the LEARNER'S books are set in Century Gothic —
  // a friendlier, rounded face for young readers — while the TEACHER'S guides keep
  // the house default (Arial body / Times New Roman header / Segoe UI display). The
  // LB and TG of a subject share one theme, so the distinction is made per-book by
  // filename (a TG is named "… TG …" or "… Teacher's …").
  const primaryTheme = theme === "primaryeng" || theme === "cts" || theme === "mathsci";
  const isTeacherBook = isTeacherBookName(base);
  if (primaryTheme && !isTeacherBook) {
    themeOverrides.font = "Century Gothic";
    themeOverrides.bodyFont = "Century Gothic";
    themeOverrides.displayFont = "Century Gothic";
  }
  // CDC 2025 body-text size for LEARNER'S Books — young readers need larger text:
  //   Grade 1 → 18pt, Grade 2-3 → 16pt, Grade 4-6 → 14pt (Avant Garde / Century Gothic).
  // Teacher's Guides and secondary (Form) books keep the 12pt default (Arial/Times New
  // Roman), which is already CDC-compliant. The whole content hierarchy scales with it.
  if (!isTeacherBook && gnum) {
    const g = parseInt(gnum, 10);
    const bodyPt = g === 1 ? 18 : g <= 3 ? 16 : g <= 6 ? 14 : 0;
    if (bodyPt) {
      // Body + a fixed two-step heading hierarchy: sub-headings body+2, main headings
      // body+4 (Grade 2 → 16 / 18 / 20pt). Keeps a clean, evaluable set of sizes.
      themeOverrides.bodySize = `${bodyPt}pt`;
      themeOverrides.hSub = `${bodyPt + 2}pt`;
      themeOverrides.hMain = `${bodyPt + 4}pt`;
      // Tables must read at the same body size as the surrounding prose — otherwise
      // cell text looks shrunken next to 16/18pt body (reviewers flagged tables on
      // pp. xii/17/18 as "smaller than 16pt"). dtable() steps genuinely wide/heavy
      // grids down from this, so we can safely anchor it to the body size.
      if (!themeOverrides.tableSize) themeOverrides.tableSize = `${bodyPt}pt`;
    }
  }
  // A Teacher's Guide reads at the 12pt default, so its tables must too. The learner
  // theme may carry a large tableSize sized for pupils (primaryeng's 16pt) — inherited
  // by the shared TG, it makes TG cell text overshoot the surrounding 12pt prose (a
  // phonics table on the G2 English TG, p41, rendered at 16pt). Anchor TG tables to the
  // TG body size so cells match the prose around them.
  if (isTeacherBook && (THEMES[theme] || {}).tableSize) {
    themeOverrides.tableSize = themeOverrides.bodySize || "12pt";
  }
  // A book may override the theme's `tocUnitsOnly` (whether the contents page lists
  // only units/chapters, or also the front-matter + back-matter sections). Setting it
  // false on a units-only theme (e.g. a local-language book) makes the front matter
  // (Authors/Foreword/…) and back matter (References) appear in the table of contents.
  if (ov.tocUnitsOnly !== undefined) themeOverrides.tocUnitsOnly = ov.tocUnitsOnly;
  // A book may also override the TOC depth directly. Depth 1 keeps top-level
  // sections only (front matter + units/topics) and excludes sub-topics.
  if (ov.tocDepth !== undefined) themeOverrides.tocDepth = ov.tocDepth;
  // …and the gap above each topic's contents entry (default 10pt), so a contents page
  // that runs a line or two onto a second page can be drawn back onto one.
  if (ov.tocGap) themeOverrides.tocGap = ov.tocGap;
  // …and the text size of the sub-level entries (e.g. "10.5pt"), so a long sub-topic title
  // still leaves a real dot leader and does not wrap (Commerce Form 2 LB).
  if (ov.tocSubSize) themeOverrides.tocSubSize = ov.tocSubSize;
  // …and the contents page's own title, where a reviewer asks for other wording
  // (CDC: "Table of Content", Geography Form 4 Teacher's Guide).
  if (ov.tocTitle) themeOverrides.toctitle = ov.tocTitle;
  // A larger book-type line on the front cover ("LEARNER'S BOOK"), e.g. "24pt" — a
  // reviewer's "increase font size" there (Geography Form 1 LB, CDC 2026-11). Opt-in.
  if (ov.coverBooktypeSize) themeOverrides.covBooktypeSize = ov.coverBooktypeSize;
  // `coverArt: "faith"`: the science-family cover's rosette ornament, arched picture
  // window and diamond title rule (Religious Studies Form 5 TG). Opt-in.
  if (ov.coverArt) themeOverrides.covArt = ov.coverArt;
  // Activity box titles at a set size, e.g. "12pt" (CDC "reduce font size to 12" on the
  // Geography Form 4 TG's LEARNING ACTIVITY titles). Opt-in; other boxes keep theirs.
  if (ov.activityTitleSize) themeOverrides.activityTitleSize = ov.activityTitleSize;
  // "hyphenate": false — no word broken across two lines (a reviewer marked every
  // "profes-sional" break); otherwise the theme's own setting
  if (ov.hyphenate !== undefined) themeOverrides.hyphenate = !!ov.hyphenate;
  // Figure captions in bold (still italic, same size) — a reviewer's "captions under
  // illustrations should be put in bold, for all". Opt-in per book.
  if (ov.boldCaptions) themeOverrides.capBold = true;
  // Keep an exercise/assessment question with its sub-parts across a page break
  // (template qaparts(); opt-in so proofread books keep their page breaks).
  if (ov.keepQuestionParts) themeOverrides.keepQuestionParts = true;
  // Keep a SHORT exercise/assessment box whole (template framedsection(); opt-in, a
  // length such as "120mm"): the box moves to the next page instead of splitting. CDC
  // asked for it three times on the Grade 1 CTS Learner's Book ("let this part be
  // pushed down"); activity boxes, which open with a tall picture, stay breakable.
  if (ov.keepExercisesWhole) themeOverrides.keepExercisesWhole = ov.keepExercisesWhole;
  // Give a table column left empty for the learner to write in some width (dtable()).
  if (ov.writingColumns) themeOverrides.writingColumns = true;
  if (ov.compactLen) themeOverrides.compactLen = ov.compactLen;
  // Give every assessment rubric in the book one column split (dtable(); opt-in so
  // proofread books keep their tables as they are).
  if (ov.uniformRubrics) themeOverrides.uniformRubrics = true;
  // Every Teacher's Guide prints black-and-white inside (CDC's requirement) with the
  // cover the one exception that stays full colour — so this is now the DEFAULT for
  // any book whose filename marks it a TG, not something each book's overrides.json
  // has to opt into. `blackWhite: false` in overrides.json is the escape hatch for the
  // rare TG that must stay in colour; `blackWhite: true` still works to force it on a
  // Learner's Book (which otherwise keeps its colour for young readers).
  const useBlackWhite = ov.blackWhite === false ? false : (ov.blackWhite === true || isTeacherBook);
  // Force every themed colour to black/grey and every callout box to a light grey panel
  // with a black title, so headings, banners, rules, bullets, tables and boxes all print
  // in black and white while their structure (bold titles, borders, bands) stays clear.
  if (useBlackWhite) {
    const K = "000000", GREY = "595959", RULE = "808080", FILL = "f2f2f2", ZEB = "ededed";
    const monobox = { fill: FILL, border: GREY, title: K };
    const orig = THEMES[theme] || {};
    Object.assign(themeOverrides, {
      mono: true,
      ink: K, primary: K, primary2: GREY, accent: K, cyan: K, signature: K,
      rulec: RULE, zebra: ZEB, yellow: "d9d9d9",
      act: monobox, ex: monobox, kp: monobox, fact: monobox, asmt: monobox,
      // The cover (front + back) stays in FULL COLOUR — only the interior is greyscale — so
      // preserve the original palette for the cover-only colour fields (cover() shadows T
      // with these, so every colour it draws comes from here, not the greyed body colours).
      covPrimary: orig.primary, covPrimary2: orig.primary2, covAccent: orig.accent,
      covSignature: orig.signature || orig.primary, covCyan: orig.cyan || orig.primary2,
      covInk: orig.ink, covRulec: orig.rulec,
    });
  }
  // A Teacher's Guide takes a shifted version of its subject's cover colour, so it
  // is distinguishable at a glance from the Learner's Book it shares a theme with
  // (they were identical apart from the "TEACHER'S GUIDE"/"LEARNER'S BOOK" tag).
  // See tgShift() for how the shift is derived. This runs AFTER the
  // black-and-white block above, which sets covSignature back to the full-colour
  // signature — the cover is the one part of a TG that stays in colour, and this is
  // the colour it should stay in. A book can still pin its own with `coverColor`.
  //
  // BOTH cover fields move, because which one IS the field depends on the cover's
  // shape. The landscape syllabus spread fills its page with covSignature; every
  // PORTRAIT cover — literary, panel, classic, modern, science — paints its masthead,
  // its bottom band and its grade/book-type line from covPrimary and never reads
  // covSignature at all. Moving the signature alone is what used to happen, so the
  // rule worked for the syllabuses and did nothing whatever for the portrait family:
  // the Literature in English Form 1 Teacher's Guide and its Learner's Book both came
  // out #6b2737, identical but for the book-type line, which is exactly what this
  // rule exists to prevent.
  //
  // They move in OPPOSITE directions, and tgCoverPrimary() explains why: a portrait
  // cover carries the accent colour ON the field (the tracked tagline, the AUTHORS
  // label), and every theme's accent is a mid-lightness gold, so lightening that
  // field walks it into the accent and the accent vanishes. The syllabus field
  // carries no such accent. They are also derived from different colours, since 16
  // of the 31 themes give `signature` a colour of its own.
  if (isTeacherBook && !ov.coverColor) {
    themeOverrides.covSignature = tgCoverSignature(theme);
    themeOverrides.covPrimary = tgCoverPrimary(theme);
  }
  // A pinned `coverColor` is the book saying what its field should be, so it pins
  // whichever of the two its own cover shape actually uses — set both.
  // `bylineRows`: lay the cover and title-page byline out two names to a line when the
  // names do not fit on one (see bylineText in generic-template.typ). Opt-in.
  if (ov.bylineRows) themeOverrides.bylineRows = true;
  // `subtopicRuleClear`: keep the line under a WRAPPED sub-topic title clear of the
  // banner's rule (see the series sub-topic banner in generic-template.typ). Opt-in.
  if (ov.subtopicRuleClear) themeOverrides.subtopicRuleClear = true;
  if (ov.coverColor) {
    const pinned = String(ov.coverColor).replace(/^#/, "");
    themeOverrides.covSignature = pinned;
    themeOverrides.covPrimary = pinned;
  }
  // `coverPrimary`: pin the colour the cover draws ON its field — the title lettering
  // (darkened by the template), the grade badge, the rule, the corner triangles and the
  // byline badge — separately from the field itself. `coverColor` alone sets both to one
  // value, which on a light field washes every one of those out. The Food and Nutrition
  // Form 2 Teacher's Guide had to keep the cover it was proofread with: a tan D9A46A
  // field carrying the theme's own 8A4A2E. Opt-in; applied after coverColor.
  if (ov.coverPrimary) themeOverrides.covPrimary = String(ov.coverPrimary).replace(/^#/, "");
  // A `backCover` portrait book: the back and spine read covSignature, but a portrait
  // front paints its field from covPrimary (see above), so the two came out different
  // colours — a pink back and spine beside the Literature in English TG's maroon front.
  // Give them the front's own field, lettered light as the front is.
  if (ov.backCover && !seriesLike && variant !== "syllabus") {
    themeOverrides.covSignature = themeOverrides.covPrimary || (THEMES[theme] || {}).primary;
    themeOverrides.backInk = "ffffff";
  }
  // ---- British English, and a report on the prose ---------------------------
  // These books are written in British English and nothing enforced it, so a
  // manuscript that spelt "colour" on one page and "color" on the next printed both.
  // The spelling pass settles every word that has ONE right answer and names what it
  // changed; the genuinely ambiguous pairs (program/programme, practice/practise,
  // meter/metre …) are deliberately outside its table and left to a human.
  //
  // The prose check never edits. A missing word cannot be restored by rule — "tools we
  // use make different things" could want "use to make" or just "make" — and a regex
  // that guessed would rewrite an author's sentence silently, which is worse than
  // printing it as typed. So it reports, quoting the line, and the correction goes in
  // through `subtext` where it is reviewable and version-controlled.
  // See src/typeset/british-english.js.
  // The SPELLING half of this is not here: it runs inside import-docx.js, on the runs
  // as they are read, so that every later pass which matches on wording sees the
  // spelling that will print. Only the REPORT belongs this late, because it has to read
  // the book as it finally stands — after the overrides a book applies to its own text.
  // A direct question the author left without its question mark. Unlike a missing word
  // this has one reading and one correction — the mark — so it is supplied rather than
  // listed, the same standard the spelling pass is held to. Detection is deliberately
  // narrow (inversion only: "what IS a herb", "how DOES the package protect"), so a
  // subordinate clause, an indirect question or an imperative never reaches here.
  // It runs over whole blocks, not runs, because a sentence crosses several Word runs;
  // only the last non-empty run is touched, so the rest of the line keeps its
  // formatting.
  if (ov.proseCheck !== false) {
    const qFixed = [];
    for (const b of allTextBlocks(blocks)) {
      const line = blockPlain(b).trim();
      // `keepUnmarked`: lines that only look like questions (a line of verse opening
      // "Is full of peppers and, with the last") are left as the author typed them.
      if ((ov.keepUnmarked || []).includes(line)) continue;
      if (!fixQuestionMark(line)) continue;
      // Only a full stop gives way to the question mark — never an exclamation. An
      // author who typed "!" chose it, and overwriting that changes what the sentence
      // says. fixQuestionMark() refuses an exclamation outright, so this would only
      // ever bite where the block's last run ends in "!" while the line as a whole does
      // not; the two must not disagree about the same decision.
      const mark = (s) => (/\.[ \t]*$/.test(s) ? s.replace(/\.([ \t]*)$/, "?$1") : s.replace(/[ \t]*$/, "?$&"));
      const k = segKey(b);
      let done = false;
      if (k && Array.isArray(b[k])) {
        for (let i = b[k].length - 1; i >= 0; i--) {
          const s = b[k][i];
          if (s.m || !s.t || !s.t.trim()) continue;
          s.t = mark(s.t); done = true; break;
        }
      }
      if (!done && typeof b.text === "string" && b.text.trim()) { b.text = mark(b.text); done = true; }
      if (done) qFixed.push(line.length > 88 ? line.slice(0, 85) + "…" : line);
    }
    if (qFixed.length) {
      console.log(`   prose: supplied a missing question mark on ${qFixed.length} line(s):`);
      for (const l of qFixed.slice(0, 10)) console.log(`      ${l}`);
      if (qFixed.length > 10) console.log(`      …and ${qFixed.length - 10} more`);
    }
  }
  if (ov.proseCheck !== false) {
    const proseHits = [];
    const seenProse = new Set();
    for (const b of allTextBlocks(blocks)) {
      const line = blockPlain(b).trim();
      if (!line || seenProse.has(line)) continue;
      seenProse.add(line);
      for (const issue of proseIssues(line)) {
        proseHits.push(`      ${issue.say}: ${line.length > 96 ? line.slice(0, 93) + "…" : line}`);
      }
    }
    if (proseHits.length) {
      console.log(`   prose check — ${proseHits.length} line(s) to look at (nothing was changed; correct with \`subtext\`):`);
      for (const h of proseHits.slice(0, 40)) console.log(h);
      if (proseHits.length > 40) console.log(`      …and ${proseHits.length - 40} more`);
    }
  }
  // Last content pass: push every mark allocation flush against the text column's
  // right edge (house style — see splitMarksToFr). Must run after every pass that
  // still expects a plain `.t` string on each segment in a run.
  applyMarkFlushRight(blocks);
  const tmpl = fs.readFileSync(path.join(__dirname, "generic-template.typ"), "utf8");
  // Inject the theme dict ABOVE the template so its functions capture it.
  const doc = `${themeTypst(theme, themeOverrides)}${tmpl}\n#show: doc.with(title: ${S(title)})\n\n${emit(blocks)}\n`;

  // Include OS system fonts so specialty faces like Bradley Hand ITC (used for
  // Grade-2 handwriting exercises) resolve without being bundled in the repo.
  // Silently ignored when a path doesn't exist.
  const sysFontPaths = [
    "C:/Windows/Fonts",
    "/Library/Fonts", "/System/Library/Fonts", "/System/Library/Fonts/Supplemental",
    "/usr/share/fonts", "/usr/local/share/fonts",
    path.join(process.env.HOME || process.env.USERPROFILE || "", ".fonts"),
    path.join(process.env.LOCALAPPDATA || "", "Microsoft/Windows/Fonts"),
  ].filter((p) => { try { return p && fs.existsSync(p); } catch (_) { return false; } });
  const compiler = NodeCompiler.create({ workspace: ws, fontArgs: [{ fontPaths: sysFontPaths }] });
  let pdf;
  try { pdf = compiler.pdf({ mainFileContent: doc }); }
  catch (e) {
    // surface the real Typst diagnostics (the raw napi error is opaque)
    try { const r = compiler.compile({ mainFileContent: doc }); const d = compiler.fetchDiagnostics(r.takeDiagnostics()); if (d && d.length) console.error("TYPST:", d.map((x) => x.message).join(" | ")); } catch (_) {}
    throw e;
  }

  // Organise output by grade: output/<Grade>/<book>/…  (e.g. "Form 4", "Grade 6"). The file
  // name usually carries the form/grade, but occasionally omits the digit ("…Form Learners
  // Book…") — fall back to the manuscript's own (already-synthesised) cover lines.
  const gm = detectName.match(/(form|grade)\s*\d+/i)
    || ((blocks.find((b) => b.t === "cover") || {}).lines || []).map((l) => l.match(/(form|grade)\s*\d+/i)).find(Boolean);
  const gradeFolder = gm ? titleCaseGrade(gm[0]) : "Other";
  const bookDir = path.join(OUTPUT_DIR, gradeFolder, base);
  fs.mkdirSync(bookDir, { recursive: true });
  const outBase = WANT_DUMMY ? `${base} - Dummy` : base;   // --dummy never overwrites the named version
  const outPath = path.join(bookDir, `${outBase} - typeset.pdf`);
  fs.writeFileSync(outPath, Buffer.from(pdf));
  // keep the generated .typ alongside the PDF (and by the runner) for inspection
  fs.writeFileSync(path.join(bookDir, "_source.typ"), doc);
  fs.writeFileSync(path.join(__dirname, "_last-docx.typ"), doc);

  const n = blocks.length;
  console.log(`Typeset: ${base}  [theme: ${theme}]  (${n} blocks, ${media.length} images) -> ${outPath} [${fs.statSync(outPath).size} bytes]`);

  // House rule: over 112 interior pages, a spine — written as the printer's cover
  // spread (back | spine | front) beside the book. B5 books only: the landscape
  // syllabus builds its own spread inside the book. Needs the workspace (the logo),
  // so it runs before the temp cleanup below.
  const coverBlk = blocks.find((b) => b.t === "cover");
  const backBlk = blocks.find((b) => b.t === "backcover");
  if (variant !== "syllabus" && coverBlk && backBlk) {
    const spreadPath = path.join(bookDir, `${outBase} - cover spread.pdf`);
    // …and the book in ONE file with that spread as its first page — what is delivered.
    const withCoverPath = path.join(bookDir, `${outBase} - with cover spread.pdf`);
    try {
      const r = await require("./cover-spread.js").writeCoverSpread({
        pdf: Buffer.from(pdf), compiler, prefix: `${themeTypst(theme, themeOverrides)}${tmpl}`,
        lines: backBlk.lines || coverBlk.lines || [], logo: backBlk.logo || null,
        spineWidth: ov.spineWidth, outPath: spreadPath, bookOutPath: withCoverPath,
        // `spineStyle: "badge"` — the proofread-copy spine (see spine() in the template),
        // which also carries the cover's author byline.
        spineStyle: ov.spineStyle || null, author: ov.spineStyle ? (coverBlk.byline || []).join(", ") : null,
        fieldHex: String(themeOverrides.covSignature || (THEMES[theme] || {}).signature || (THEMES[theme] || {}).primary || "").replace(/^#/, ""),
      });
      if (r) console.log(`   cover spread: ${r.interior} interior pages -> ${r.width} mm spine${ov.spineWidth ? " (spineWidth override)" : ""} -> ${spreadPath}\n   book with cover spread (one file): ${withCoverPath}`);
      else for (const p of [spreadPath, withCoverPath]) if (fs.existsSync(p)) fs.rmSync(p);   // the book has thinned below the spine threshold
    } catch (e) {
      console.error(`!  cover spread not written: ${e.message}`);
    }
  }

  // `--epub`: also write a reflowable EPUB 3 from the SAME final blocks the PDF was just
  // printed from, so the e-book carries every override and engine fix by construction.
  // Opt-in; without the flag nothing here runs. Must come before the temp cleanup below,
  // because the pictures are read from the workspace's staged (cropped/enhanced) copies.
  if (WANT_EPUB) {
    const epubPath = path.join(bookDir, `${base}.epub`);
    if (process.env.EPUB_DUMP) fs.writeFileSync(process.env.EPUB_DUMP, JSON.stringify({ blocks, files: fs.readdirSync(ws, { recursive: true }) }, null, 1));
    await require("./emit-epub.js").writeEpub({ blocks, workspace: ws, outPath: epubPath, pdfPath: outPath });
    console.log(`EPUB:    ${epubPath} [${fs.statSync(epubPath).size} bytes]`);
  }

  // best-effort cleanup of temp extraction dirs
  try { fs.rmSync(ws, { recursive: true, force: true }); } catch (e) {}
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {}
}

// Set by `--epub` on the command line (see the end of typesetOne).
let WANT_EPUB = false;
// Set by `--dummy`: build the anonymous evaluation copy (see typesetOne).
let WANT_DUMMY = false;
// Set per book from the `headListSpacing` override (read by emit()).
let HEAD_LIST_SPACING = false;

async function main() {
  // Parse args: positional .docx paths + an optional `--theme NAME` and `--epub`.
  const argv = process.argv.slice(2);
  let themeName = null;
  const paths = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--theme") { themeName = argv[++i]; continue; }
    if (argv[i] === "--epub") { WANT_EPUB = true; continue; }
    if (argv[i] === "--dummy") { WANT_DUMMY = true; continue; }
    paths.push(argv[i]);
  }
  if (themeName && !THEMES[themeName]) {
    console.error(`Unknown theme "${themeName}". Available: ${Object.keys(THEMES).join(", ")}`);
    process.exit(1);
  }

  let files = [];
  if (paths.length) {
    files = paths.map((p) => path.resolve(p));
  } else {
    for (const dir of INPUT_DIRS) {
      if (!fs.existsSync(dir)) continue;
      for (const f of fs.readdirSync(dir)) {
        if (/\.docx$/i.test(f) && !f.startsWith("~$")) files.push(path.join(dir, f));
      }
    }
  }
  if (!files.length) {
    console.error(`No .docx files to typeset. Drop one in input/ or books-to-typeset/, or pass a path.`);
    process.exit(1);
  }
  // Track whether every file actually produced a PDF. A failure here (a bad
  // .docx, a Typst compile error, a missing file) was being logged and then
  // silently swallowed — the loop moved on to the next file and `main()`
  // returned normally, so the process exited 0 ("success") even though NO
  // PDF was written. `npm run zeph -- build` just forwards this same exit
  // code, so a build that actually failed still reported as done, with the
  // only sign being an easy-to-miss "Failed on <file>" line in the log. Exit
  // non-zero whenever any file failed, so a failed typeset is never mistaken
  // for a finished one.
  let failed = false;
  for (const f of files) {
    if (!fs.existsSync(f)) { console.error("Not found:", f); failed = true; continue; }
    try { await typesetOne(f, themeName); } catch (e) { console.error("Failed on", f, "\n", e.message); failed = true; }
  }
  if (failed) process.exit(1);
}

if (require.main === module) main();

module.exports = { emit, importDocx };

// HOUSE STYLE: one letter-marker style per book. An answer key lettered "a) b) c)"
// in most boxes and "(a) (b) (c)" in a few — or both in ONE box, where a reviewer
// added parts in their own style — reads as two different elements. Every lettered
// marker (a–h only, so a roman "(i)" is never mistaken for a letter) takes the style
// the book uses most; "2. (a)" becomes "2. a)", "(c) (i)" becomes "c) (i)".
// Physics Form 2 TG (2026-10-29): four boxes mixed the two. Off with keepMarkerStyles.
function uniformLetterMarkers(blocks, off) {
  if (off) return;
  const PAREN = /\(([a-h])\)/g, BARE = /(^|[\s.])([a-h])\)/g;
  const parts = [];
  // A letter typed as a line's whole TEXT ("(b)" over its bullets, "2." + "(a)") is that
  // line's marker, so it numbers and aligns like every other lettered answer.
  const LONE = /^\s*(\(?[a-h]\))\s*$/;
  (function walk(arr) {
    for (const b of arr) {
      if (!b || typeof b !== "object") continue;
      if (Array.isArray(b.parts)) for (const p of b.parts) {
        if (!p || (p.kind !== "lead" && p.kind !== "q")) continue;
        const m = LONE.exec(p.q || "");
        if (!m || (p.qseg || []).some((s) => s.m)) continue;
        const mk = p.marker || "";
        if (mk && !/^\d+\.$/.test(mk)) continue;
        p.marker = mk ? `${mk} ${m[1]}` : m[1];
        p.kind = "q"; p.q = ""; p.qseg = []; p.a = p.a || ""; p.aseg = p.aseg || [];
        p.depth = mk ? 0 : 1;
      }
      for (const k of Object.keys(b)) if (Array.isArray(b[k])) walk(b[k]);
    }
  })(blocks);
  (function walk(arr) {
    for (const b of arr) {
      if (!b || typeof b !== "object") continue;
      if (Array.isArray(b.parts)) for (const p of b.parts) if (p && typeof p.marker === "string") parts.push(p);
      // an assessment set as a plain list (no box) letters its sub-questions through the
      // list items' own markers: Word's "(a)" numbering there beside "a)" everywhere else
      // in the book (Civic Education Form 4 LB, three end-of-topic assessments)
      if (b.t === "listitem" && typeof b.marker === "string") parts.push(b);
      for (const k of Object.keys(b)) if (Array.isArray(b[k])) walk(b[k]);
    }
  })(blocks);
  let paren = 0, bare = 0;
  for (const p of parts) { paren += (p.marker.match(PAREN) || []).length; bare += (p.marker.match(BARE) || []).length; }
  if (!paren || !bare) return;
  for (const p of parts) {
    p.marker = bare >= paren
      ? p.marker.replace(PAREN, "$1)")
      : p.marker.replace(BARE, (m, pre, l) => pre + "(" + l + ")");
  }
}
// An answer line the writer bulleted by hand with a hyphen glued to its first word
// ("-Conduction is the transfer…") prints the hyphen as text, beside real "•" bullets
// in the same box. Such a line becomes a bulleted sub-part. A minus sign (−), a
// negative number ("-2") or a spaced dash is left alone.
function dashBullets(blocks) {
  (function walk(arr) {
    for (const b of arr) {
      if (!b || typeof b !== "object") continue;
      if (Array.isArray(b.parts)) for (const p of b.parts) {
        if (!p || (p.kind !== "lead" && p.kind !== "q")) continue;
        // test the line's whole text: the hyphen is often a run of its own (bold "-" then
        // "Convection is…"), so the first run alone reads just "-"
        const first = (p.qseg || []).find((x) => !x.m && (x.t || "").trim());
        if (!first || !/^\s*-/.test(first.t) || !/^\s*-(?=[A-Za-z])/.test(p.q || "")) continue;
        // after a marker of its own ("a) -During…") the dash is simply dropped
        if ((p.marker || "") !== "") { first.t = first.t.replace(/^\s*-/, ""); p.q = (p.q || "").replace(/^\s*-/, ""); continue; }
        first.t = first.t.replace(/^\s*-/, "");
        p.q = (p.q || "").replace(/^\s*-/, "");
        p.kind = "q"; p.marker = "•"; p.depth = 1; p.a = p.a || ""; p.aseg = p.aseg || [];
      }
      for (const k of Object.keys(b)) if (Array.isArray(b[k])) walk(b[k]);
    }
  })(blocks);
}
// Answer-key working lines typed with the signs glued on ("=3", "W =20×5",
// "=5000−4000") print beside neatly spaced ones ("= 1.8 ÷ 0.6") in the same box.
// In exercise/assessment parts (text runs only, never math) every "=" gets one space
// either side, and "×", "÷" and "−" between two numbers do too.
function spaceAnswerSigns(blocks) {
  const fix = (t) => t
    .replace(/([^\s=<>≤≥≠!])=/g, "$1 =").replace(/=(?=[^\s=])/g, "= ")
    .replace(/(\d)\s*([×÷−])\s*(?=\d)/g, "$1 $2 ");
  (function walk(arr) {
    for (const b of arr) {
      if (!b || typeof b !== "object") continue;
      if (Array.isArray(b.parts)) for (const p of b.parts) {
        if (!p) continue;
        for (const s of p.qseg || []) if (!s.m && typeof s.t === "string" && /[=×÷−]/.test(s.t)) s.t = fix(s.t);
        if (typeof p.q === "string") p.q = fix(p.q);
      }
      for (const k of Object.keys(b)) if (Array.isArray(b[k])) walk(b[k]);
    }
  })(blocks);
}
