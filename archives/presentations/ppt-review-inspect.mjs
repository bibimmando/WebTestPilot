import fs from "node:fs/promises";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const [pptxPath, outDir] = process.argv.slice(2);
if (!pptxPath || !outDir) throw new Error("usage: node ppt-review-inspect.mjs <pptx> <out-dir>");

const nodeModules = process.env.RUNTIME_NODE_MODULES;
if (!nodeModules) throw new Error("RUNTIME_NODE_MODULES is required");
const requireFromRuntime = createRequire(path.join(nodeModules, "__runtime__.cjs"));
const entrypoint = requireFromRuntime.resolve("@oai/artifact-tool");
const { FileBlob, PresentationFile } = await import(pathToFileURL(entrypoint).href);

await fs.mkdir(outDir, { recursive: true });
const presentation = await PresentationFile.importPptx(await FileBlob.load(pptxPath));
const slides = Array.isArray(presentation.slides?.items)
  ? presentation.slides.items
  : Array.from({ length: presentation.slides.count }, (_, i) => presentation.slides.getItem(i));

for (let i = 0; i < slides.length; i += 1) {
  const png = await presentation.export({ slide: slides[i], format: "png", scale: 1.5 });
  await fs.writeFile(path.join(outDir, `slide-${String(i + 1).padStart(2, "0")}.png`), Buffer.from(await png.arrayBuffer()));
}

const inspected = await presentation.inspect({
  kind: "slide,textbox,shape,image,table,chart",
  max_chars: 300000,
});
await fs.writeFile(path.join(outDir, "inspect.ndjson"), inspected.ndjson || "", "utf8");
await fs.writeFile(path.join(outDir, "summary.json"), JSON.stringify({ slideCount: slides.length, metadata: inspected.metadata || {} }, null, 2));
console.log(JSON.stringify({ slideCount: slides.length, outDir }));
