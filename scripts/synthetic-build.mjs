import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { resolve } from "node:path";

const fonts = new Map(["Geist", "GeistMono", "GochiHand", "Caveat"].map(name => [
  "/" + name + ".woff2", readFileSync("src/ds/fonts/" + name + ".woff2"),
]));
const server = createServer((request, response) => {
  const bytes = fonts.get(request.url);
  response.writeHead(bytes ? 200 : 404, { "Content-Type": "font/woff2" });
  response.end(bytes);
}).listen(8765, "127.0.0.1");
try {
  await once(server, "listening");
  const build = spawn("npm", ["run", "build"], {
    env: { ...process.env, NEXT_BUILD_SKIP_TYPECHECK: "1", NEXT_FONT_GOOGLE_MOCKED_RESPONSES: resolve("scripts/synthetic-fonts.cjs") },
    stdio: "inherit",
  });
  const [status] = await once(build, "exit");
  process.exitCode = status ?? 1;
} finally {
  server.close();
}
