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
        let whole = size(text.top-edge, text.bottom-edge).height
        let rise = size(text.top-edge, "baseline").height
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

// External (Typst): zero-width strut matches text ascender/descender so notation-only lines keep text line height.
#let strut = context {
  let line(top, bottom) = measure({ set text(top-edge: top, bottom-edge: bottom); [x] }).height
  let top = text.top-edge
  let bottom = text.bottom-edge
  box(width: 0pt, height: line(top, bottom), baseline: line(top, bottom) - line(top, "baseline"))
}

#let drawn-math(n, display, in-flow) = {
  let eq = { set text(top-edge: "bounds", bottom-edge: "bounds"); equation(n, display) }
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
        let rise = line(text.top-edge, "baseline")
        (space: measure({ box(); [ ]; box() }).width / 1pt, rise: rise, fall: line(text.top-edge, text.bottom-edge) - rise)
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
    if "displayRole" not in ink and "displayText" not in ink and "displayAlign" not in ink {
      return align(
        sides.at(ink.align) + horizon,
        text(font: style.family, size: points(style.size), weight: style.weight, tracking: points(style.tracking), fill: luma(style.grey), ink.text),
      )
    }
    align(sides.at(ink.at("displayAlign", default: ink.align)) + horizon, {
      let style = style-of(ink.at("displayRole", default: ink.role))
      let value = ink.at("displayText", default: ink.text)
      set text(font: style.family, size: points(style.size), weight: style.weight, tracking: points(style.tracking), fill: luma(style.grey))
      set text(features: (kern: 0))
      if reports and style.family == math-font { report-text(text(value)) } else { text(value) }
    })
  },
  flow: ink => {
    let style = style-of(ink.role)
    set par(leading: points(style.leading), justify: false, linebreaks: "simple")
    set text(font: style.family, size: points(style.size), weight: style.weight, tracking: points(style.tracking), fill: luma(style.grey), top-edge: "ascender", bottom-edge: "descender", hyphenate: false)
    let edges = ink.at("mathLineEdges", default: none)
    set text(top-edge: points(edges.rise), bottom-edge: -points(edges.fall)) if edges != none
    let draw-token(token) = {
      let notation = token.at("displayNotation", default: token.at("notation", default: none))
      if notation != none { drawn-math(notation, false, true) }
      else if token.at("displayRole", default: token.at("role", default: none)) != none {
        let own = style-of(token.at("displayRole", default: token.at("role", default: none)))
        set text(font: own.family, size: points(own.size), weight: own.weight, tracking: points(own.tracking), fill: luma(own.grey))
        for piece in token.at("displayPieces", default: token.pieces) {
          if reports and own.family == math-font { box(report-text(text(piece))) } else { box(piece) }
        }
      }
      else { for piece in token.at("displayPieces", default: token.pieces) { box(piece) } }
    }
    let groups = ()
    let joins = ink.at("keepWithPrevious", default: ())
    for (i, token) in ink.tokens.enumerate() {
      if i in joins and groups.len() > 0 {
        let previous = groups.pop()
        groups.push(previous + (token,))
      } else { groups.push((token,)) }
    }
    let body = groups.map(group => if group.len() == 1 { draw-token(group.first()) } else { box(group.map(draw-token).join([ ])) }).join([ ])
    if ink.at("middle", default: false) { align(left + horizon, block(body)) } else { body }
  },
  math: ink => align(sides.at(ink.at("displayAlign", default: ink.align)) + horizon, {
    let style = style-of(ink.role)
    set text(size: points(style.size), fill: luma(style.grey))
    drawn-math(ink.notation, true, false)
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
      for ink in region.ink {
        let inset = ink.at("displayInset", default: 0)
        let printed = ink.rect + (x: ink.rect.x + inset, w: ink.rect.w - inset)
        if ink.kind == "text" and "displayNotation" in ink {
          let display = ink + (notation: ink.displayNotation, role: ink.displayRole, align: ink.at("displayAlign", default: ink.align))
          put(printed, region.rect, (drawers.math)(display))
        } else if "displayLines" in ink {
          for (index, line) in ink.displayLines.enumerate() {
            let height = ink.rect.h / ink.displayLines.len()
            let line-rect = printed + (y: ink.rect.y + index * height, h: height)
            put(line-rect, region.rect, (drawers.text)(ink + (rect: line-rect, displayText: line)))
          }
        } else { put(printed, region.rect, drawers.at(ink.kind)(ink)) }
      }
    })
  }
}

