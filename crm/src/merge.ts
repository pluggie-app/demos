import { readFileSync } from "node:fs";
import { parse, stringify } from "yaml";
import { overlay, parseConfigFile } from "./config.js";

/** Reads the live `pluggie config export` on stdin and prints it with this project's pluggie.yaml laid over it. */
const file = process.argv[2];
if (!file) throw new Error("usage: pluggie config export | tsx src/merge.ts pluggie.yaml");
const exported: unknown = parse(readFileSync(0, "utf8"));
process.stdout.write(stringify(overlay(exported, parseConfigFile(readFileSync(file, "utf8")))));
