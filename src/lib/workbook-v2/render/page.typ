// Draws the page model and nothing more. Every position and size comes from the model, in points. Each text has the
// font, weight, size, grey and line spacing of its role in the type tokens (design/tokens.json, here tokens.json); nothing
// here sets a style of its own. The run that reports what came out has the input "report"; it draws the same pages, with
// marks of no size.
#let model = json("pages.json")
#let tokens = json("tokens.json")
// The style of a role: the family and weight of its font file, its size and grey, and the room between two line boxes.
#let style-of(name) = {
  let role = tokens.roles.at(name)
  let font = tokens.fonts.at(role.font)
  (family: font.family, weight: font.weight, size: role.size, grey: tokens.inks.at(role.ink), leading: role.lineHeight - tokens.lineBoxEms * role.size, tracking: role.tracking)
}
#assert(str(sys.version) == model.typst, message: "expected Typst " + model.typst + " and this is " + str(sys.version))

#let points(n) = n * 1pt
// Black is the ink of text and rules. Each other grey comes from the model, from 0 (black) to 255 (paper).
#let colors = (black: black) + model.greys.pairs().filter(((name, _)) => name != "black").map(((name, grey)) => (name, luma(grey))).to-dict()
#let sides = (left: left, center: center, right: right)
#let origin = top + left
#let reports = "report" in sys.inputs

// Puts a rectangle of the page inside another one that starts at `from`.
#let corner = (x: 0, y: 0)
#let put(rect, from, body) = place(
  origin,
  dx: points(rect.x - from.x),
  dy: points(rect.y - from.y),
  block(width: points(rect.w), height: points(rect.h), body),
)

// Says where a region came out, measured on the finished page.
#let report(id) = layout(size => context {
  let at = here().position()
  place(origin)[#metadata((
    id: id,
    sheet: at.page,
    x: at.x / 1pt,
    y: at.y / 1pt,
    w: size.width / 1pt,
    h: size.height / 1pt,
  )) <position>]
})

// Says where a text starts or ends on its line. A box is part of the line, so this is the place after the alignment.
#let end-of(label) = box(context {
  let at = here().position()
  [#metadata((x: at.x / 1pt, y: at.y / 1pt)) #label]
})

// Says which text came out, where, how large it is, and how large it would be with all the room it wants. It reads the
// finished text, so it also sees text that is not in the model.
#let report-text(it) = {
  context {
    let at = here().position()
    let size(top, bottom) = measure({ set text(top-edge: top, bottom-edge: bottom); it })
    let line = size("cap-height", "baseline")
    [#metadata((
      text: it.text,
      font: if type(text.font) == array { text.font.first() } else { text.font },
      sheet: at.page,
      x: at.x / 1pt,
      y: at.y / 1pt,
      size: text.size / 1pt,
      weight: text.weight,
      appliedTracking: text.tracking.to-absolute() / 1pt,
      width: line.width / 1pt,
      capitals: line.height / 1pt,
      above: size("bounds", "baseline").height / 1pt,
      below: (size("cap-height", "bounds").height - line.height) / 1pt,
      flow: if text.top-edge == "ascender" {
        let whole = size("ascender", "descender").height
        let rise = size("ascender", "baseline").height
        (space: measure({ box(); [ ]; box() }).width / 1pt, rise: rise / 1pt, fall: (whole - rise) / 1pt)
      },
    )) <drawn>]
  }
  end-of(<start>)
  it
  end-of(<end>)
}

// Notation: each kind of node has one fixed drawing, and nothing in the model is read as markup.
#let math-font = "STIX Two Math"
#let signs = (
  "+": sym.plus, "−": sym.minus, "×": sym.times, "÷": sym.div, "·": sym.dot.op, "±": sym.plus.minus,
  "=": sym.eq, "≠": sym.eq.not, "<": sym.lt, ">": sym.gt, "≤": sym.lt.eq, "≥": sym.gt.eq,
)
#let named-functions = ("sin", "cos", "tan", "log", "ln", "exp")
#let bracketed(body) = math.lr([#sym.paren.l] + body + [#sym.paren.r])
#let note(n) = {
  let k = n.kind
  if k == "num" { math.upright(n.text) }
  else if k == "var" { math.italic(n.name) }
  else if k == "sign" { [#signs.at(n.sign)] }
  else if k == "row" { n.items.map(note).join() }
  else if k == "group" { bracketed(note(n.body)) }
  else if k == "frac" { math.frac(note(n.num), note(n.den), style: if n.form == "inline" { "horizontal" } else { "vertical" }) }
  else if k == "mixed" { note(n.whole) + math.frac(note(n.num), note(n.den)) }
  else if k == "power" { math.attach(note(n.base), t: note(n.exponent)) }
  else if k == "root" { if n.index == none { math.sqrt(note(n.radicand)) } else { math.root(note(n.index), note(n.radicand)) } }
  else if k == "abs" { math.abs(note(n.body)) }
  else if k == "apply" {
    let name = if n.name in named-functions { math.op(n.name) } else { math.italic(n.name) }
    name + bracketed(n.args.map(note).join([#sym.comma]))
  }
  else if k == "limit" { math.attach(math.op("lim", limits: true), b: note(n.variable) + [#sym.arrow.r] + note(n.to)) + note(n.body) }
  else if k == "integral" {
    let sign = if n.lower == none { [#sym.integral] } else { math.attach([#sym.integral], b: note(n.lower), t: note(n.upper)) }
    sign + note(n.body) + math.thin + math.upright("d") + note(n.variable)
  }
  else { panic("the notation has no kind " + k) }
}
#let equation(n, display) = math.equation(block: false, if display { math.display(note(n)) } else { math.inline(note(n)) })

// The height of a line of text: a box of no width that goes as far above and below the line as the text of a flow. With
// it, a line of a flow that holds only notation is as high as a line of its text, as the fit check measures it.
#let strut = context {
  let line(top, bottom) = measure({ set text(top-edge: top, bottom-edge: bottom); [x] }).height
  box(width: 0pt, height: line("ascender", "descender"), baseline: line("ascender", "descender") - line("ascender", "baseline"))
}

// Draws notation in one box on the line. For the report it says which notation came out, where its box starts, how large
// it is, and for a piece of a flow the line that it stands in, measured with the text of the flow.
#let drawn-math(n, display, in-flow) = {
  // The box of notation is the ink it draws, so that nothing of it is outside the size that the checks measure.
  let eq = { set text(top-edge: "bounds", bottom-edge: "bounds"); equation(n, display) }
  // In a flow, the box of notation is inside a box with the strut, so that the box itself still starts at the top of the ink.
  let line-of(body) = if in-flow { box(strut + body) } else { body }
  if not reports { return line-of(box(eq)) }
  // The marks of the start and the end are in the box with the notation, so a line never breaks between them and it.
  box(end-of(<start>) + line-of(box(context {
    let at = here().position()
    let size = measure(eq)
    let line(top, bottom) = measure({ set text(top-edge: top, bottom-edge: bottom); [x] }).height / 1pt
    [#metadata((
      notation: n,
      sheet: at.page,
      x: at.x / 1pt,
      y: at.y / 1pt,
      font: if type(text.font) == array { text.font.first() } else { text.font },
      size: text.size / 1pt,
      weight: text.weight,
      appliedTracking: text.tracking.to-absolute() / 1pt,
      width: size.width / 1pt,
      height: size.height / 1pt,
      flow: if in-flow {
        let rise = line("ascender", "baseline")
        (space: measure({ box(); [ ]; box() }).width / 1pt, rise: rise, fall: line("ascender", "descender") - rise)
      },
    )) <drawn>]
  } + eq)) + end-of(<end>))
}

// A rectangle is square, but for the round corners of the panel of a note and the box of a worked example (`radius`).
#let radius-of(ink) = points(ink.at("radius", default: 0))
#let drawers = (
  fill: ink => rect(width: points(ink.rect.w), height: points(ink.rect.h), fill: colors.at(ink.color), stroke: none, radius: radius-of(ink)),
  outline: ink => rect(
    width: points(ink.rect.w),
    height: points(ink.rect.h),
    fill: none,
    // A dashed outline (a carry box) has the length of each dash and of each gap.
    stroke: if "dash" in ink { (paint: colors.at(ink.color), thickness: points(ink.width), dash: ink.dash.map(points)) } else { points(ink.width) + colors.at(ink.color) },
    radius: radius-of(ink),
  ),
  text: ink => {
    let style = style-of(ink.role)
    align(
      sides.at(ink.align) + horizon,
      text(font: style.family, size: points(style.size), weight: style.weight, tracking: points(style.tracking), fill: luma(style.grey), ink.text),
    )
  },
  // Each piece is a box, which is never broken, so a line ends only between two pieces or two tokens. A token with a role
  // of its own prints in that role; a flow with `middle` stands in the middle of the height of its rectangle.
  flow: ink => {
    let style = style-of(ink.role)
    set par(leading: points(style.leading), justify: false, linebreaks: "simple")
    set text(font: style.family, size: points(style.size), weight: style.weight, tracking: points(style.tracking), fill: luma(style.grey), top-edge: "ascender", bottom-edge: "descender", hyphenate: false)
    let temperature-unit = (number, unit) => (
      number.kind == "math" and number.at("notation", default: none) == none
        and unit != none and unit.kind == "word"
        and unit.pieces.join().match(regex("^°[CF][.,;!?]?$")) != none
    )
    let body = for (i, token) in ink.tokens.enumerate() {
      let next = ink.tokens.at(i + 1, default: none)
      if i > 0 and temperature-unit(ink.tokens.at(i - 1), token) { continue }
      if i > 0 [ ]
      if temperature-unit(token, next) { box([#box(token.pieces.join())#h(0.25em)#box(next.pieces.join())]) }
      else if token.at("notation", default: none) != none { drawn-math(token.notation, false, true) }
      else if token.at("role", default: none) != none {
        let own = style-of(token.role)
        set text(font: own.family, size: points(own.size), weight: own.weight, tracking: points(own.tracking), fill: luma(own.grey))
        for piece in token.pieces { box(piece) }
      }
      else { for piece in token.pieces { box(piece) } }
    }
    if ink.at("middle", default: false) { align(left + horizon, block(body)) } else { body }
  },
  // Notation is drawn in the math font, at the size and grey of its role.
  math: ink => align(sides.at(ink.align) + horizon, {
    let style = style-of(ink.role)
    set text(size: points(style.size), fill: luma(style.grey))
    drawn-math(ink.notation, true, false)
  }),
)

#set document(date: none)
#set text(fallback: false, lang: "en", overhang: false, top-edge: "cap-height", bottom-edge: "baseline")
#show math.equation: set text(font: math-font)
// Notation reports itself as a whole, so the letters inside it are not texts of their own. Each text is in a context in
// both runs: in notation a context changes how Typst sets a text (the size of a bracket, the height of an exponent), so the
// run that reports must set notation as the run that prints does.
#show text: it => context if text.font == lower(math-font) { it } else if reports { report-text(it) } else { it }

#for (i, sheet) in model.pages.enumerate() {
  set page(width: points(sheet.size.w), height: points(sheet.size.h), margin: 0pt, fill: white)
  if i > 0 { pagebreak() }
  for region in sheet.regions {
    put(region.rect, corner, {
      if reports { report(region.id) }
      for ink in region.ink { put(ink.rect, region.rect, drawers.at(ink.kind)(ink)) }
    })
  }
}
