import { readFileSync, writeFileSync } from "node:fs";

const file = process.argv[2];
const report = readFileSync(file, "utf8");
writeFileSync(file, report.replace(/^SF:src\//gm, "SF:frontend/src/"));
