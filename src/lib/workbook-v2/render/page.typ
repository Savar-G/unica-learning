#let model = json("pages.json")
#let tokens = json("tokens.json")
#let style-of(name) = {
  let role = tokens.roles.at(name)
  let font = tokens.fonts.at(role.font)
  (family: font.family, weight: font.weight, size: role.size, grey: tokens.inks.at(role.ink), leading: role.lineHeight - tokens.lineBoxEms * role.size, tracking: role.tracking)
}
#assert(str(sys.version) == model.typst, message: "expected Typst " + model.typst + " and this is " + str(sys.version))

#let points(n) = n * 1pt
#let colors = (black: black) + model.greys.pairs().filter(((name, _)) => name != "black").map(((name, grey)) => (name, luma(grey))).to-dict()
#let sides = (left: left, center: center, right: right)
#let origin = top + left
#let reports = "report" in sys.inputs

#let corner = (x: 0, y: 0)
#let put(rect, from, body) = place(
  origin,
  dx: points(rect.x - from.x),
  dy: points(rect.y - from.y),
  block(width: points(rect.w), height: points(rect.h), body),
)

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

// External (Typst): wrapping here().position() in an inline box resolves aligned line position rather than container origin.
#let end-of(label) = box(context {
  let at = here().position()
  [#metadata((x: at.x / 1pt, y: at.y / 1pt)) #label]
})

#let flow-edges() = {
  if type(text.top-edge) == length { (text.top-edge, text.bottom-edge) } else { ("ascender", "descender") }
}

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
      flow: if text.top-edge == "ascender" or type(text.top-edge) == length {
        let (top, bottom) = flow-edges()
        let whole = size(top, bottom).height
        let rise = size(top, "baseline").height
        (space: measure({ box(); [ ]; box() }).width / 1pt, rise: rise / 1pt, fall: (whole - rise) / 1pt)
      },
    )) <drawn>]
  }
  end-of(<start>)
  it
  end-of(<end>)
}

#let math-font = "STIX Two Math"
#let signs = (
  "(": sym.paren.l, ")": sym.paren.r,
  "+": sym.plus, "−": sym.minus, "×": sym.times, "÷": sym.div, "·": sym.dot.op, "±": sym.plus.minus,
  "=": sym.eq, "≠": sym.eq.not, "<": sym.lt, ">": sym.gt, "≤": sym.lt.eq, "≥": sym.gt.eq,
)
#let named-functions = ("sin", "cos", "tan", "log", "ln", "exp")
#let standard-delimiter-scale = 100%
#let compact-delimiter-scale = 90%
#let bracketed(body, delimiter-scale) = math.lr(size: delimiter-scale, [#sym.paren.l] + body + [#sym.paren.r])
#let notation(n, delimiter-scale) = {
  let note(child) = notation(child, delimiter-scale)
  let k = n.kind
  if k == "num" { math.upright(n.text) }
  else if k == "var" { math.italic(n.name) }
  else if k == "sign" { [#signs.at(n.sign)] }
  else if k == "row" { n.items.map(note).join() }
  else if k == "group" { bracketed(note(n.body), delimiter-scale) }
  else if k == "frac" { math.frac(note(n.num), note(n.den), style: if n.form == "inline" { "horizontal" } else { "vertical" }) }
  else if k == "mixed" {
    if n.at("form", default: none) == "inline" {
      note(n.whole) + math.thin + math.frac(note(n.num), note(n.den), style: "horizontal")
    } else { note(n.whole) + math.frac(note(n.num), note(n.den)) }
  }
  else if k == "power" { math.attach(note(n.base), t: note(n.exponent)) }
  else if k == "root" { if n.index == none { math.sqrt(note(n.radicand)) } else { math.root(note(n.index), note(n.radicand)) } }
  else if k == "abs" { math.abs(note(n.body)) }
  else if k == "apply" {
    let name = if n.name in named-functions { math.op(n.name) } else { math.italic(n.name) }
    name + bracketed(n.args.map(note).join([#sym.comma]), delimiter-scale)
  }
  else if k == "limit" { math.attach(math.op("lim", limits: true), b: note(n.variable) + [#sym.arrow.r] + note(n.to)) + note(n.body) }
  else if k == "integral" {
    let sign = if n.lower == none { [#sym.integral] } else { math.attach([#sym.integral], b: note(n.lower), t: note(n.upper)) }
    sign + note(n.body) + math.thin + math.upright("d") + note(n.variable)
  }
  else { panic("the notation has no kind " + k) }
}
#let equation(n, display, delimiter-scale) = math.equation(block: false, if display { math.display(notation(n, delimiter-scale)) } else { math.inline(notation(n, delimiter-scale)) })

// External (Typst): zero-width strut matches text ascender/descender so notation-only lines keep text line height.
#let strut = context {
  let line(top, bottom) = measure({ set text(top-edge: top, bottom-edge: bottom); [x] }).height
  let (top, bottom) = flow-edges()
  let height = line(top, bottom)
  box(width: 0pt, height: height, baseline: height - line(top, "baseline"))
}

#let drawn-math(n, display, in-flow, delimiter-scale: standard-delimiter-scale) = {
  let eq = { set text(top-edge: "bounds", bottom-edge: "bounds"); equation(n, display, delimiter-scale) }
  let line-of(body) = if in-flow { box(strut + body) } else { body }
  if not reports { return line-of(box(eq)) }
  // External (Typst): keep <start>/<end> marks inside the same box so Typst cannot break a line between them and notation.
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
        let (top, bottom) = flow-edges()
        let rise = line(top, "baseline")
        (space: measure({ box(); [ ]; box() }).width / 1pt, rise: rise, fall: line(top, bottom) - rise)
      },
    )) <drawn>]
  } + eq)) + end-of(<end>))
}

#let radius-of(ink) = points(ink.at("radius", default: 0))
#let drawers = (
  fill: ink => rect(width: points(ink.rect.w), height: points(ink.rect.h), fill: colors.at(ink.color), stroke: none, radius: radius-of(ink)),
  outline: ink => rect(
    width: points(ink.rect.w),
    height: points(ink.rect.h),
    fill: none,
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
  flow: ink => {
    let style = style-of(ink.role)
    set par(leading: points(style.leading), justify: false, linebreaks: "simple")
    set text(font: style.family, size: points(style.size), weight: style.weight, tracking: points(style.tracking), fill: luma(style.grey), top-edge: "ascender", bottom-edge: "descender", hyphenate: false)
    let edges = ink.at("mathLineEdges", default: none)
    set text(top-edge: points(edges.rise), bottom-edge: -points(edges.fall)) if edges != none
    let draw-token(token) = {
      if token.at("notation", default: none) != none {
        drawn-math(token.notation, false, true)
        if token.at("punctuation", default: none) != none { box(token.punctuation) }
      }
      else if token.at("role", default: none) != none {
        let own = style-of(token.role)
        set text(font: own.family, size: points(own.size), weight: own.weight, tracking: points(own.tracking), fill: luma(own.grey))
        for piece in token.pieces { box(piece) }
      }
      else { for piece in token.pieces { box(piece) } }
    }
    let body = for (i, token) in ink.tokens.enumerate() {
      if token.at("noBreakBefore", default: false) { continue }
      if i > 0 [ ]
      let unit = ink.tokens.at(i + 1, default: none)
      if unit != none and unit.at("noBreakBefore", default: false) {
        box(draw-token(token) + box(sym.space.nobreak) + draw-token(unit))
      } else { draw-token(token) }
    }
    if ink.at("middle", default: false) { align(left + horizon, block(body)) } else { body }
  },
  math: ink => align(sides.at(ink.align) + horizon, {
    let style = style-of(ink.role)
    set text(size: points(style.size), fill: luma(style.grey))
    drawn-math(ink.notation, true, false, delimiter-scale: if ink.at("compactDelimiters", default: false) { compact-delimiter-scale } else { standard-delimiter-scale })
  }),
)

#set document(date: none)
#set text(fallback: false, lang: "en", overhang: false, top-edge: "cap-height", bottom-edge: "baseline")
#show math.equation: set text(font: math-font)
// External (Typst): wrapping text in context alters math layout (bracket sizing, exponent height), so print and report runs must wrap text identically.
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

