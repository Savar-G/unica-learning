// Draws the 4 pages of the cover of a v2 book (UNI-252): the front cover (FigJam "C5-final"), the inside front with the
// plan of the days (FigJam "Plan-final"), and the inside back and the back, which are white unless the plan needs them:
// the layout of the plan (`layout`, chosen by planLayout in cover.ts) can put How each day works on the inside back, and the
// table of a very long book goes on to the inside back and the back. Every text has the font,
// weight, size, grey and line spacing of its role in the type tokens (tokens.json); the model (pages.json) names the role
// of each text and gives every word, so nothing here writes a word or sets a style of its own. Places and sizes are the px
// of the 816 by 1056 frames, where 1 px is 0.75 pt. A text box of a frame starts at its top: its first line stands in the
// middle of the line height of its role. The run with the input "report" draws the same pages and says how much room each
// text took and how much it has (<fit>), so a cover with a text that does not fit is refused before it prints.
#let model = json("pages.json")
#let tokens = json("tokens.json")
#assert(str(sys.version) == model.typst, message: "expected Typst " + model.typst + " and this is " + str(sys.version))
#let reports = "report" in sys.inputs

#let px(n) = n * 0.75pt
#let points(n) = n * 1pt
#let ink = rgb("#0C0C0E")
#let yellow = rgb("#FFD23F")
#let orange = rgb("#FF6A3D")
#let panel = rgb("#F4F4F5")
#let rule = rgb("#D4D4D8")

// The style of a role: the family and weight of its font file, its size and grey, its line height, and the room between
// two line boxes.
#let style-of(name) = {
  let role = tokens.roles.at(name)
  let font = tokens.fonts.at(role.font)
  (family: font.family, weight: font.weight, size: role.size, grey: tokens.inks.at(role.ink), pitch: role.lineHeight, leading: role.lineHeight - tokens.lineBoxEms * role.size, tracking: role.tracking)
}
#let role(key) = style-of(model.roles.at(key))
#let pitch(key) = points(role(key).pitch)

// A text in the role of `key`: each line box is the ascender and descender of the font, and the room between two of them
// makes the line height of the role.
#let inline(key, body) = {
  let style = role(key)
  set text(font: style.family, size: points(style.size), weight: style.weight, tracking: points(style.tracking), fill: luma(style.grey), top-edge: "ascender", bottom-edge: "descender", hyphenate: false)
  body
}
#let styled(key, body) = {
  set par(leading: points(role(key).leading), justify: false, spacing: 0pt)
  inline(key, body)
}

#let at(x, y, body) = place(top + left, dx: x, dy: y, body)
#let box-fill(x, y, w, h, color) = at(x, y, rect(width: w, height: h, fill: color, stroke: none))
// A rectangle with its line inside its size, as the frames draw it.
#let outlined(x, y, w, h, color, line, corner) = at(x + line / 2, y + line / 2, rect(width: w - line, height: h - line, fill: color, stroke: line + ink, radius: corner))

// A text box of a frame whose top is at `y`, `width` wide (or as wide as its text).
#let put(key, x, y, body, width: auto, side: left) = {
  let style = role(key)
  at(x, y + (points(style.pitch) - points(tokens.lineBoxEms * style.size)) / 2, block(width: width, align(side, styled(key, body))))
}
#let natural(key, body) = measure(styled(key, body)).width
// The lines of a text set `width` wide: n lines are n line heights less the room after the last.
#let lines-of(key, body, width) = calc.round((measure(block(width: width, styled(key, body))).height + points(role(key).leading)) / pitch(key))
// The parts of a text that a line cannot break: Typst breaks a line at a space and after a hyphen or a dash ("Mary-" and
// "Kate", "41–" and "48"). The same breaks as BREAK_AFTER in cover.ts.
#let unbroken(words) = words.split(" ").map(word => word.matches(regex("[^-–—]*[-–—]|[^-–—]+$")).map(m => m.text)).flatten().filter(part => part != "")
// The widest of them: it must fit the width of its box.
#let widest(key, words) = unbroken(words).map(word => natural(key, word)).fold(0pt, (a, b) => if b > a { b } else { a })

#let fit(name, used, room) = if reports {
  let plain(n) = if type(n) == length { n / 1pt } else { n }
  [#metadata((name: name, used: plain(used), room: plain(room))) <fit>]
}
#let words-fit(name, key, texts, width) = for words in texts { fit(name, widest(key, words), width) }

#set document(date: none)
#set text(fallback: false, lang: "en", overhang: false)
#set page(width: px(816), height: px(1056), margin: 0pt, fill: white)

// Page 1: the front cover.
#context {
  let front = model.front
  [#metadata(1) <cover-page>]
  box-fill(0pt, px(600), px(816), px(456), yellow)
  box-fill(0pt, px(600), px(816), px(2.67), ink)

  put("brand", px(120), px(50.67), front.brand)
  box-fill(px(120) + natural("brand", front.brand) + px(1.65), px(68), px(6.67), px(6.67), orange)

  // The yellow line is under the ink of the digits: it starts at the ink of the first digit and is as wide as their ink.
  let mark = box(context {
    let rise = measure(text(top-edge: "ascender", bottom-edge: "baseline", front.headline.mark)).height
    place(top + left, dx: points(model.mark.left), dy: rise + px(10.4), rect(width: points(model.mark.width), height: px(14), fill: yellow, stroke: none))
    front.headline.mark
  })
  put("headline", px(114), px(136), { front.headline.lead; mark })
  fit("headline", natural("headline", front.headline.lead + front.headline.mark), px(816 - 114 - 48))
  put("book", px(120), px(268), front.book)
  fit("book", natural("book", front.book), px(560))
  put("topic", px(120), px(344), front.topic, width: px(560))
  fit("topic-lines", lines-of("topic", front.topic, px(560)), 2)
  words-fit("topic-word", "topic", (front.topic,), px(560))

  // The Unica mark: 3 by 3 cells.
  let cells = ("#FFD23F", "#FFFFFF", "#3366F0", "#FFFFFF", "#FF6A3D", "#FFFFFF", "#16A06A", "#FFFFFF", "#B8B3AA")
  for (i, color) in cells.enumerate() {
    outlined(px(120 + 40 * calc.rem(i, 3)), px(654.67 + 40 * calc.quo(i, 3)), px(40), px(40), rgb(color), px(1.6), 0pt)
  }

  // The white box of the child: the label, the paragraph, then a bullet for each topic. It grows down with its lines.
  let (left-x, top-y, wide) = (px(282.67), px(569.33), px(485.33))
  let (text-x, bullet-x) = (px(313.33), px(333.33))
  let (para-width, bullet-width) = (px(405), px(385))
  let line = pitch("body")
  // The label wraps inside the box, and the paragraph and the bullets start below its last line.
  let label-width = wide - 2 * (text-x - left-x)
  let para-y = px(625.5) + (lines-of("label", front.label, label-width) - 1) * pitch("label")
  let y = para-y + (lines-of("body", front.paragraph, para-width) - 1) * line + px(34.42)
  let bullets = ()
  for words in front.bullets {
    let count = lines-of("body", words, bullet-width)
    bullets.push((y: y, words: words))
    y = y + (count - 1) * line + px(31.7)
  }
  let bottom = y - px(31.7) + line + px(30.67)
  let tall = calc.max(px(304.59), bottom - top-y)
  at(left-x + px(8), top-y + px(8), rect(width: wide, height: tall, fill: ink, stroke: none, radius: px(12)))
  outlined(left-x, top-y, wide, tall, white, px(1.33), px(12))
  put("label", text-x, px(597), front.label, width: label-width)
  words-fit("label-word", "label", (front.label,), label-width)
  put("body", text-x, para-y, front.paragraph, width: para-width)
  words-fit("paragraph-word", "body", (front.paragraph,), para-width)
  // A bullet square stands in the middle of the small letters of its first line.
  let style = role("body")
  let baseline = (line - points(tokens.lineBoxEms * style.size)) / 2 + measure(styled("body", text(top-edge: "ascender", bottom-edge: "baseline", "x"))).height
  let small = measure(styled("body", text(top-edge: "x-height", bottom-edge: "baseline", "x"))).height
  for bullet in bullets {
    box-fill(text-x, bullet.y + baseline - small / 2 - px(4), px(8), px(8), ink)
    put("body", bullet-x, bullet.y, bullet.words, width: bullet-width)
  }
  words-fit("bullet-word", "body", front.bullets, bullet-width)
  fit("box", top-y + tall, px(1000))
}

// Pages 2 to 4: the plan of the days. The inside front has the plan title and the table, and How each day works with the
// note below it when they fit. A longer plan takes the inside back, and the back for the longest books (`layout`).
#let plan = model.plan
#let plan-layout = model.layout
#let room = model.planBox
#let (table-x, table-w) = (px(48.7), px(646.7))
#let (day-x, topic-x, pages-x) = (px(60), px(142), px(600))
#let (topic-width, pages-width) = (px(room.topicWidth), px(room.pagesWidth))
#let pad = px(plan-layout.pad)
// The words of a row stand a little below the middle of its room, as approved: 10.7 px above them for 9.335 px of room.
#let text-pad = px(plan-layout.pad * 10.7 / room.approvedPad)
#let row-topic(row) = if plan-layout.short { row.short } else { row.topic }
// A row is as tall as the most lines of its topic and its pages, with its room above and below.
#let row-height(row) = calc.max(lines-of("cell", row-topic(row), topic-width), lines-of("pages", row.pages, pages-width)) * pitch("cell") + 2 * pad
#let table-bottom(rows) = px(room.table) + px(room.head) + rows.map(row-height).sum(default: 0pt)

#let plan-table(title, rows) = {
  put("planTitle", px(48), px(room.top), title)
  fit("plan-title", natural("planTitle", title), px(816 - 96))
  let (table-y, head-h) = (px(room.table), px(room.head))
  box-fill(table-x, table-y, table-w, head-h, panel)
  box-fill(table-x, table-y, table-w, px(1.3), ink)
  box-fill(table-x, table-y + head-h - px(1.3), table-w, px(1.3), ink)
  put("head", day-x, table-y + px(8.4), plan.head.day)
  put("head", topic-x, table-y + px(8.4), plan.head.topic)
  put("head", pages-x, table-y + px(8.4), plan.head.pages, width: pages-width, side: right)
  let y = table-y + head-h
  for row in rows {
    let tall = row-height(row)
    put("day", day-x, y + text-pad, row.day)
    put("cell", topic-x, y + text-pad, row-topic(row), width: topic-width)
    put("pages", pages-x, y + text-pad, row.pages, width: pages-width, side: right)
    box-fill(table-x, y + tall - px(1.3), table-w, px(1.3), rule)
    fit("day", natural("day", row.day), topic-x - day-x - px(8))
    y = y + tall
  }
  words-fit("row-word", "cell", rows.map(row-topic), topic-width)
  words-fit("pages-word", "pages", rows.map(row => row.pages), pages-width)
  outlined(table-x, table-y, table-w, y - table-y, none, px(1.33), 0pt)
}

// How each day works and the note, from the top of its heading at `how-y`.
#let step-width = px(room.stepWidth)
#let note-width = px(room.noteWidth)
#let note-words = { inline("noteLead", plan.note.lead); inline("note", " " + plan.note.body) }
#let note-top(how-y) = how-y + px(room.stepBodies) + calc.max(..plan.steps.map(step => lines-of("step", step.body, step-width))) * pitch("step") + px(room.noteGap)
#let steps-bottom(how-y) = note-top(how-y) + lines-of("note", note-words, note-width) * pitch("note") + px(room.notePad)
#let plan-steps(how-y) = {
  put("stepTitle", px(48), how-y, plan.howTitle)
  for (i, step) in plan.steps.enumerate() {
    let x = px(48 + 221.3 * i)
    put("stepTitle", x, how-y + px(room.stepTitles), step.title)
    put("step", x, how-y + px(room.stepBodies), step.body, width: step-width)
    fit("step-title", natural("stepTitle", step.title), step-width)
  }
  words-fit("step-word", "step", plan.steps.map(step => step.body), step-width)
  // The note: its lead in bold, then its words, in a grey panel that is as tall as its lines.
  let note-y = note-top(how-y)
  at(table-x, note-y, rect(width: table-w, height: steps-bottom(how-y) - note-y, fill: panel, stroke: none, radius: px(6)))
  put("note", table-x + px(16), note-y + px(room.notePad / 2), note-words, width: note-width)
  words-fit("note-word", "note", (plan.note.lead + " " + plan.note.body,), note-width)
}

// One page of the plan: its rows of the table, if it has any, then How each day works if it is on this page.
#let plan-page(page) = context {
  [#metadata(page) <cover-page>]
  let index = page - 2
  let first = plan-layout.tables.slice(0, calc.min(index, plan-layout.tables.len())).sum(default: 0)
  let rows = if index < plan-layout.tables.len() { plan.rows.slice(first, first + plan-layout.tables.at(index)) } else { () }
  let bottom = none
  if rows.len() > 0 {
    plan-table(if page == 2 { plan.title } else { plan.continued }, rows)
    bottom = table-bottom(rows)
  }
  if plan-layout.steps == page {
    let how-y = if bottom == none { px(room.top) } else { bottom + px(room.howGap) }
    plan-steps(how-y)
    bottom = steps-bottom(how-y)
  }
  if bottom != none { fit(if page == 2 { "plan" } else { "plan-more" }, bottom, px(room.bottom)) }
}

#pagebreak()
#plan-page(2)
#pagebreak()
#plan-page(3)
#pagebreak()
#plan-page(4)
