import { lstatSync, readlinkSync } from "node:fs";
import { dirname, isAbsolute, join, parse, relative, resolve, sep } from "node:path";

const MAX_LINKS = 40;

export function resolvedPath(path: string, links = 0): string {
  const splitParts = (p: string): string[] => p.split(/[\\/]+/).filter((seg) => seg !== "" && seg !== ".");
  let current = isAbsolute(path) ? parse(path).root : resolvedPath(process.cwd(), links);
  const queue = splitParts(isAbsolute(path) ? path.slice(current.length) : path);
  let linkCount = links;
  for (let i = 0; i < queue.length; i++) {
    const part = queue[i];
    if (part === "..") {
      current = dirname(current);
      continue;
    }
    const next = join(current, part);
    let link: boolean;
    try {
      link = lstatSync(next).isSymbolicLink();
    } catch {
      const tail = queue.slice(i + 1);
      if (tail.includes("..")) {
        throw new Error(`Refused: path ${path} traverses ".." through non-existent component ${next}.`);
      }
      return tail.length > 0 ? join(next, ...tail) : next;
    }
    if (link) {
      linkCount++;
      if (linkCount > MAX_LINKS) throw new Error(`${path} has too many symbolic links.`);
      const target = readlinkSync(next);
      const rest = queue.slice(i + 1);
      if (isAbsolute(target)) {
        const root = parse(target).root;
        current = root;
        queue.splice(0, queue.length, ...splitParts(target.slice(root.length)), ...rest);
      } else {
        queue.splice(0, queue.length, ...splitParts(target), ...rest);
      }
      i = -1;
      continue;
    }
    current = next;
  }
  return current;
}

const hasGit = (folder: string): boolean => {
  try {
    lstatSync(join(folder, ".git"));
    return true;
  } catch {
    return false;
  }
};

function repoAbove(path: string): string | null {
  for (let folder = path; ; folder = dirname(folder)) {
    if (hasGit(folder)) return folder;
    if (dirname(folder) === folder) return null;
  }
}

export function gitRepoOf(path: string): string | null {
  return repoAbove(resolve(path)) ?? repoAbove(resolvedPath(path));
}

export function refuseInsideGit(path: string, what: string): string {
  const safe = resolvedPath(path);
  const repo = repoAbove(resolve(path)) ?? repoAbove(safe);
  if (repo !== null) throw new Error(`Refused: ${what} ${path} is inside the git repository ${repo}. Use a folder outside every git repository.`);
  return safe;
}

export function pathsOverlap(a: string, b: string): boolean {
  const [ra, rb] = [resolvedPath(a), resolvedPath(b)];
  if (ra === rb) return true;
  const inside = (parent: string, child: string) => {
    const rel = relative(parent, child);
    return rel !== "" && rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
  };
  return inside(ra, rb) || inside(rb, ra);
}
