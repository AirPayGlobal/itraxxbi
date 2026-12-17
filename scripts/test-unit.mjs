// Runs the TypeScript unit tests in tests/unit with node:test, loading TS through jiti.
// Usage: npm run test:unit
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { createJiti } from "jiti";

const root = process.cwd();
const jiti = createJiti(join(root, "/"), { alias: { "@": join(root, "src") } });
const dir = join(root, "tests", "unit");
const files = readdirSync(dir).filter((f) => f.endsWith(".test.ts")).sort();
for (const f of files) await jiti.import(join(dir, f));
