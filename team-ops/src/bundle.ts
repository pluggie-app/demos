import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

const LIB_IMPORT = /^import (?:type )?\{[^}]*\} from "\.\/_lib\.ts";\n/gm;

/** A deployed function is one module with no imports: inline the shared lib and drop the import lines. */
export function bundleFunction(source: string, lib: string): string {
  const body = source.replace(LIB_IMPORT, "");
  return `${lib}\n${body}`;
}

export function bundleFile(root: string, sourcePath: string): string {
  const path = resolve(root, sourcePath);
  return bundleFunction(
    readFileSync(path, "utf8"),
    readFileSync(resolve(dirname(path), "_lib.ts"), "utf8"),
  );
}
