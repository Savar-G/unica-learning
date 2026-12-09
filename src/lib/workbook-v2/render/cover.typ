// Draws the 4 pages of the cover of a v2 book (UNI-252): the front cover (FigJam "C5-final"), the inside front with the
// plan of the days (FigJam "Plan-final"), and the inside back and the back, which are white. Every text has the font,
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
// The widest word of a text: a word does not break, so it must fit the width of its box.
#let widest(key, words) = words.split(" ").map(word => natural(key, word)).fold(0pt, (a, b) => if b > a { b } else { a })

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
  let y = px(625.5) + (lines-of("body", front.paragraph, para-width) - 1) * line + px(34.42)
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
  put("label", text-x, px(597), front.label)
  fit("label", natural("label", front.label), wide - 2 * (text-x - left-x))
  put("body", text-x, px(625.5), front.paragraph, width: para-width)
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

#pagebreak()

// Page 2: the inside front, the plan of the days.
#context {
  let plan = model.plan
  [#metadata(2) <cover-page>]
  put("planTitle", px(48), px(56), plan.title)
  fit("plan-title", natural("planTitle", plan.title), px(816 - 96))

  let (table-x, table-w, table-y, head-h) = (px(48.7), px(646.7), px(135.3), px(34.7))
  let (day-x, topic-x, pages-x, pages-end) = (px(60), px(142), px(600), px(685))
  let topic-width = px(455)
  let pad = px(10.7)
  box-fill(table-x, table-y, table-w, head-h, panel)
  box-fill(table-x, table-y, table-w, px(1.3), ink)
  box-fill(table-x, table-y + head-h - px(1.3), table-w, px(1.3), ink)
  put("head", day-x, px(143.7), plan.head.day)
  put("head", topic-x, px(143.7), plan.head.topic)
  put("head", pages-x, px(143.7), plan.head.pages, width: pages-end - pages-x, side: right)

  let y = table-y + head-h
  for row in plan.rows {
    let tall = px(42.67) + (lines-of("cell", row.topic, topic-width) - 1) * pitch("cell")
    put("day", day-x, y + pad, row.day)
    put("cell", topic-x, y + pad, row.topic, width: topic-width)
    put("pages", pages-x, y + pad, row.pages, width: pages-end - pages-x, side: right)
    box-fill(table-x, y + tall - px(1.3), table-w, px(1.3), rule)
    fit("day", natural("day", row.day), topic-x - day-x - px(8))
    fit("pages", natural("pages", row.pages), pages-end - pages-x)
    y = y + tall
  }
  words-fit("row-word", "cell", plan.rows.map(row => row.topic), topic-width)
  outlined(table-x, table-y, table-w, y - table-y, none, px(1.33), 0pt)

  let how-y = y + px(56)
  put("stepTitle", px(48), how-y, plan.howTitle)
  let (step-y, body-y, step-width) = (how-y + px(36), how-y + px(64), px(205.3))
  let lowest = body-y
  for (i, step) in plan.steps.enumerate() {
    let x = px(48 + 221.3 * i)
    put("stepTitle", x, step-y, step.title)
    put("step", x, body-y, step.body, width: step-width)
    fit("step-title", natural("stepTitle", step.title), step-width)
    lowest = calc.max(lowest, body-y + lines-of("step", step.body, step-width) * pitch("step"))
  }
  words-fit("step-word", "step", plan.steps.map(step => step.body), step-width)

  // The note: its lead in bold, then its words, in a grey panel that is as tall as its lines.
  let note-y = lowest + px(27)
  let note-pad = px(16)
  let words = { inline("noteLead", plan.note.lead); inline("note", " " + plan.note.body) }
  let note-lines = lines-of("note", words, table-w - 2 * note-pad)
  let note-h = note-lines * pitch("note") + px(10.7)
  at(table-x, note-y, rect(width: table-w, height: note-h, fill: panel, stroke: none, radius: px(6)))
  put("note", table-x + note-pad, note-y + px(5.35), words, width: table-w - 2 * note-pad)
  words-fit("note-word", "note", (plan.note.lead + " " + plan.note.body,), table-w - 2 * note-pad)
  fit("plan", note-y + note-h, px(1008))
}

// Pages 3 and 4: the inside back and the back, white until a design for them is approved.
#pagebreak()
#[#metadata(3) <cover-page>]
#pagebreak()
#[#metadata(4) <cover-page>]
