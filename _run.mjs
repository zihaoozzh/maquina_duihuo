import { build } from "esbuild";
import { writeFileSync } from "node:fs";
const out = await build({ entryPoints: ["supabase/functions/leer-albaran/index.ts"], bundle: true, format: "esm", write: false, external: ["npm:*"], platform: "node" });
writeFileSync("/tmp/fn.mjs", out.outputFiles[0].text.replace(/"npm:@supabase\/supabase-js@2"/, '"/tmp/stub.mjs"'));
