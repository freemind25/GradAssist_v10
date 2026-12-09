import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = resolve(process.cwd());

function walk(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) out.push(...walk(p));
    else out.push(p);
  }
  return out;
}

function readText(p: string): string {
  return readFileSync(p, "utf8");
}

// --- Check 1 (specific regression guard) ---
// The Genkit skill was removed because Genkit is not used by this app.
// This guard fails if anyone re-adds agent-facing text mentioning Genkit.
describe("agent-facing text audit", () => {
  it("contains no references to the unused Genkit stack (regression guard)", () => {
    const files = walk(join(ROOT, ".agents"));
    const offenders = files.filter((f) => /genkit/i.test(readText(f)));
    expect(offenders).toEqual([]);
  });

  // --- Check 2 (stronger, general) ---
  // Any package named in agent-facing text must be imported in a LIVE src/ file
  // (a file reachable from an entry point), not just in an orphan/dead module.
  // This prevents adding skills for technologies that are only wired into dead code.
  it("only references packages that are imported in live src/ code", () => {
    const agentsDir = join(ROOT, ".agents");
    const agentsFiles = walk(agentsDir);
    if (agentsFiles.length === 0) return; // nothing to check

    const pkg = JSON.parse(readText(join(ROOT, "package.json"))) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
      scripts?: Record<string, string>;
    };
    const depNames = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies });

    // Collect src files
    const srcDir = join(ROOT, "src");
    const srcFiles = walk(srcDir).filter((f) => /\.(ts|tsx|js|jsx|mjs)$/.test(f));

    // Internal import graph: file -> set of src files it imports
    const importsOf = new Map<string, Set<string>>();
    const importedBy = new Map<string, Set<string>>();
    for (const f of srcFiles) {
      importsOf.set(f, new Set());
      importedBy.set(f, new Set());
    }

    // regex for import ... from '...'
    const importRe = /(?:import|require)\s*\(?[^)]*?['"]([^'"]+)['"]/g;
    for (const f of srcFiles) {
      const text = readText(f);
      let m: RegExpExecArray | null;
      importRe.lastIndex = 0;
      while ((m = importRe.exec(text)) !== null) {
        const spec = m[1];
        if (spec.startsWith("@/") || spec.startsWith("./") || spec.startsWith("../")) {
          // internal: resolve to src file
          let resolved: string | null = null;
          if (spec.startsWith("@/")) {
            resolved = resolve(srcDir, spec.slice(2));
          } else {
            resolved = resolve(f, "..", spec);
          }
          // try with extensions
          const candidates = [resolved, resolved + ".ts", resolved + ".tsx", resolved + ".js", resolved + "/index.ts", resolved + "/index.tsx"];
          for (const c of candidates) {
            if (srcFiles.includes(c)) {
              importsOf.get(f)!.add(c);
              importedBy.get(c)!.add(f);
              break;
            }
          }
        }
      }
    }

    // Entry points: Next.js conventions + package.json scripts referencing src/
    const entryPoints = new Set<string>();
    for (const f of srcFiles) {
      const base = f.split("/").pop() ?? "";
      if (base === "page.tsx" || base === "route.ts" || base === "layout.tsx" || base === "middleware.ts" || base === "middleware.js") {
        entryPoints.add(f);
      }
    }
    for (const script of Object.values(pkg.scripts ?? {})) {
      const m = script.match(/src\/[^\s'"]+/);
      if (m) {
        const candidate = resolve(ROOT, m[0]);
        const candidates = [candidate, candidate + ".ts", candidate + ".tsx", candidate + ".js"];
        for (const c of candidates) {
          if (srcFiles.includes(c)) entryPoints.add(c);
        }
      }
    }

    // Live set: entry points + reverse reachability
    const live = new Set<string>(entryPoints);
    let changed = true;
    while (changed) {
      changed = false;
      for (const f of srcFiles) {
        if (live.has(f)) continue;
        // if any importer is live, then f is live
        for (const importer of importedBy.get(f) ?? []) {
          if (live.has(importer)) {
            live.add(f);
            changed = true;
            break;
          }
        }
      }
    }

    // For each agents file, find mentioned dep packages
    const failures: string[] = [];
    for (const af of agentsFiles) {
      const text = readText(af);
      const rel = relative(ROOT, af);
      for (const dep of depNames) {
        // only consider deps explicitly named (word boundary)
        const re = new RegExp(`\\b${dep.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`);
        if (!re.test(text)) continue;
        // check the dep is imported in at least one live src file
        let liveImport = false;
        for (const f of srcFiles) {
          if (!live.has(f)) continue;
          const t = readText(f);
          // match import from 'dep' or 'dep/...'
          const impRe = new RegExp(`from\\s+['"]${dep.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:/[^'"]*)?['"]`);
          if (impRe.test(t)) {
            liveImport = true;
            break;
          }
        }
        if (!liveImport) {
          failures.push(`${rel}: references '${dep}' but it is not imported in any live src/ file`);
        }
      }
    }

    expect(failures).toEqual([]);
  });
});
