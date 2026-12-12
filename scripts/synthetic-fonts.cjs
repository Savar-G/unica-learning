// Next's offline Google CSS responses use the same Latin files shipped with the design system.
const responses = {};
for (const [family, weight, file] of [
  ["Caveat", "600", "Caveat"], ["Gochi Hand", "400", "GochiHand"],
  ["Geist", "100..900", "Geist"], ["Geist Mono", "100..900", "GeistMono"],
]) {
  const url = "https://fonts.googleapis.com/css2?family=" + family.replace(" ", "+") + ":wght@" + weight + "&display=swap";
  responses[url] = "/* latin */\n@font-face {\n  font-family: '" + family + "';\n  font-style: normal;\n  font-weight: "
    + weight.replace("..", " ") + ";\n  font-display: swap;\n  src: url(" + "http://127.0.0.1:8765/" + file + ".woff2) format('woff2');\n}";
}
module.exports = responses;
