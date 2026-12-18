const LINE_TRIPLE_SLASH_RE = /^\/\s*<(?:reference|amd-module|amd-dependency)\b/i;

const DIRECTIVE_RE =
  /^\s*(?:@ts-(?:expect-error|ignore|nocheck|check)\b|eslint-(?:disable(?:-next-line|-line)?|enable|env)\b|oxlint-(?:disable(?:-next-line|-line)?|enable)\b|istanbul\s+ignore\b|c8\s+ignore\b|v8\s+ignore\b|prettier-ignore\b|biome-ignore\b|vite-ignore\b|webpack[A-Za-z]+:|@jsx(?:Frag|ImportSource|Runtime)?\b|@vitest-environment\b|@jest-environment\b|@__PURE__\b|@__NO_SIDE_EFFECTS__\b)/i;

const LICENSE_RE =
  /\b(?:SPDX-License-Identifier:\s*\S|Copyright\s+(?:\(c\)|©|\d{4})|MIT\s+License\b|Apache\s+License\b|SIL\s+Open\s+Font\s+License\b|Licensed\s+under\b)/i;

const EXTERNAL_RE = /^\s*External\s*\(([^()]{2,80})\):\s*(\S.{7,})$/is;

const FORBIDDEN_MARKERS_RE = /\b(?:TODO|FIXME|HACK|XXX)\b/i;

export function classifyComment({ kind, value }) {
  if (kind === "Shebang") return { allowed: true, category: "shebang" };

  const isJsdoc = kind === "Block" && value.startsWith("*");
  const normalized = isJsdoc ? value.replace(/^\*+\s*/, "") : value;

  if (kind === "Line" && LINE_TRIPLE_SLASH_RE.test(value)) {
    return { allowed: true, category: "directive" };
  }
  if (DIRECTIVE_RE.test(normalized)) {
    return { allowed: true, category: "directive" };
  }
  if (LICENSE_RE.test(normalized)) {
    return { allowed: true, category: "license" };
  }
  if (isJsdoc) {
    return { allowed: false, reason: "jsdoc" };
  }

  const trimmed = value.trim();
  const extMatch = EXTERNAL_RE.exec(trimmed);
  if (extMatch && extMatch[1].trim().length >= 2 && extMatch[2].trim().length >= 8) {
    if (FORBIDDEN_MARKERS_RE.test(trimmed)) {
      return { allowed: false, reason: "forbidden-marker" };
    }
    return { allowed: true, category: "external" };
  }
  if (/^External\b/i.test(trimmed)) {
    return { allowed: false, reason: "malformed-external" };
  }
  return { allowed: false, reason: "unnecessary" };
}

export function formatViolationMessage(reason) {
  if (reason === "jsdoc") {
    return "Delete unnecessary JSDoc comment. Use expressive types and names instead; keep only lint/type directives, license headers, or `External (<source>): <reason>` for constraints outside our control.";
  }
  if (reason === "malformed-external") {
    return "Malformed External comment. Use `External (<source>): <reason>` with a concrete external source and at least 8 characters explaining the external constraint.";
  }
  if (reason === "forbidden-marker") {
    return "Do not put TODO/FIXME/HACK/XXX markers in comments. Fix the code, types, or lint config instead.";
  }
  return "Delete unnecessary comment. If it explains a hack or internal rule, fix the code, types, or lint config instead; keep only lint/type directives, license headers, or `External (<source>): <reason>` for constraints outside our control.";
}

const plugin = {
  meta: {
    name: "unica-comments",
  },
  rules: {
    "no-unnecessary-comments": {
      meta: {
        type: "problem",
        docs: {
          description: "Disallow comments other than lint/type directives, license headers, and `External (<source>): <reason>` constraints.",
        },
        schema: [],
      },
      create(context) {
        return {
          Program() {
            const comments = context.sourceCode.getAllComments();
            for (const comment of comments) {
              const result = classifyComment({ kind: comment.type, value: comment.value });
              if (!result.allowed) {
                context.report({
                  loc: comment.loc,
                  message: formatViolationMessage(result.reason),
                });
              }
            }
          },
        };
      },
    },
  },
};

export default plugin;
