FROM postgres:17.12-bookworm@sha256:1eff563f6c868b9b433566e9f3cf6e5c79fbd3b95bf70ec7277d376cdbfc50d7 AS postgres
FROM node:22.23.2-bookworm@sha256:dd5847a04b0deee391fa145f1f4c6d214196668b6bcc7988ebed67249f226844 AS build
WORKDIR /home/node/app
RUN chown node:node .
USER node
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --no-audit --no-fund && npm cache clean --force
COPY src/lib/workbook-v2/render/pins.ts /tmp/pins.ts
# Only the deployment and native Typst archives are needed. No application scripts run during install.
# Evaluate the pin declarations offline. The downloader only reads data.
RUN --network=none node --experimental-strip-types --input-type=module -e 'import { PINS } from "/tmp/pins.ts"; console.log(JSON.stringify(PINS))' > /tmp/pins.json
RUN node --input-type=module <<'JS'
import { readFileSync, mkdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
const PINS = JSON.parse(readFileSync("/tmp/pins.json", "utf8"));
for (const arch of new Set(["x86_64", process.arch === "arm64" ? "aarch64" : "x86_64"])) {
  const target = arch + "-unknown-linux-musl";
  const dir = "/home/node/.cache/unica-learning/typst/" + PINS.version + "/" + target;
  const pin = PINS.targets[target];
  const url = "https://github.com/typst/typst/releases/download/v" + PINS.version + "/typst-" + target + ".tar.xz";
  const file = Buffer.from(await (await fetch(url, {signal: AbortSignal.timeout(120000)})).arrayBuffer());
  const hash = data => createHash("sha256").update(data).digest("hex");
  if (hash(file) !== pin.archiveSha256) throw Error("Invalid Typst archive");
  mkdirSync(dir, {recursive:true});
  execFileSync("tar", ["-xJ", "--strip-components=1", "typst-" + target + "/typst"], {cwd:dir, input:file});
  if (hash(readFileSync(dir + "/typst")) !== pin.programSha256) throw Error("Invalid Typst binary");
}
JS

# Keep the server out of production build checks. Fixtures create their own Unix-socket cluster.
FROM build AS sandbox
COPY --from=postgres /usr/lib/postgresql/17 /usr/lib/postgresql/17
COPY --from=postgres /usr/share/postgresql /usr/share/postgresql
