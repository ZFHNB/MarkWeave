/// <reference lib="webworker" />

import { env, pipeline, type FeatureExtractionPipeline } from "@huggingface/transformers";

const worker = self as DedicatedWorkerGlobalScope;
let extractor: Promise<FeatureExtractionPipeline> | undefined;
let queue = Promise.resolve();
const queued = new Set<number>();

function loadModel(root: string, model: string, downloadable: boolean): Promise<FeatureExtractionPipeline> {
  env.allowLocalModels = true;
  env.allowRemoteModels = false;
  env.localModelPath = downloadable ? "app://markweave/__embedding/" : new URL("models/", root).href;
  env.useBrowserCache = false;
  const wasm = env.backends.onnx.wasm!;
  wasm.wasmPaths = new URL("ort/", root).href;
  wasm.numThreads = 1;
  wasm.proxy = false;
  return pipeline<"feature-extraction">("feature-extraction", model, {
    device: "wasm",
    dtype: "q8",
    local_files_only: true,
  });
}

worker.onmessage = ({ data }: MessageEvent<{ id: number; root: string; texts: string[]; model: string; downloadable: boolean } | { id: number; cancel: true }>) => {
  if ("cancel" in data) {
    queued.delete(data.id);
    return;
  }
  const { id, root, texts, model: modelId, downloadable } = data;
  queued.add(id);
  queue = queue.then(async () => {
    if (!queued.delete(id)) return;
    try {
      const model = await (extractor ??= loadModel(root, modelId, downloadable));
      // BGE uses the first token as the sentence embedding.
      const tensor = await model(texts, { pooling: "cls", normalize: true });
      const vectors = (tensor.tolist() as number[][]).map((values) => Float32Array.from(values));
      worker.postMessage({ id, vectors }, vectors.map((vector) => vector.buffer));
    } catch (error) {
      worker.postMessage({ id, error: error instanceof Error ? error.message : String(error) });
    }
  });
};
