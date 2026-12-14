import fs from "node:fs/promises";
import type { Llama, LlamaModel } from "node-llama-cpp";
import { EMBEDDED_MODEL_NAME, EMBEDDED_MODEL_PATH } from "./config";
import type { ModelInfo } from "./types";

let llamaPromise: Promise<Llama> | null = null;
let modelPromise: Promise<LlamaModel> | null = null;

/**
 * Load the embedded llama.cpp engine and the GGUF model once per server
 * process. The model is shared by all requests; each chat creates its own
 * context so conversations cannot leak into one another.
 */
export async function getEmbeddedEngine(): Promise<{ model: LlamaModel }> {
  if (!llamaPromise) {
    llamaPromise = import("node-llama-cpp")
      .then(({ getLlama }) => getLlama({ gpu: false }))
      .catch((error) => {
        llamaPromise = null;
        throw error;
      });
  }
  const llama = await llamaPromise;

  if (!modelPromise) {
    modelPromise = llama
      .loadModel({ modelPath: EMBEDDED_MODEL_PATH })
      .catch((error) => {
        modelPromise = null;
        throw error;
      });
  }

  return { model: await modelPromise };
}

export async function checkEmbeddedModel(): Promise<{ ok: boolean; detail: string }> {
  try {
    const stat = await fs.stat(EMBEDDED_MODEL_PATH);
    if (!stat.isFile() || stat.size < 1024 * 1024) {
      return {
        ok: false,
        detail: `Model file is missing or too small: ${EMBEDDED_MODEL_PATH}`,
      };
    }
    return {
      ok: true,
      detail: `${EMBEDDED_MODEL_NAME} · ${Math.round(stat.size / 1024 / 1024)} MB`,
    };
  } catch {
    return {
      ok: false,
      detail: `Model file not found: ${EMBEDDED_MODEL_PATH}`,
    };
  }
}

export async function getEmbeddedModelInfo(): Promise<ModelInfo> {
  let size: number | undefined;
  try {
    size = (await fs.stat(EMBEDDED_MODEL_PATH)).size;
  } catch {
    size = undefined;
  }
  return {
    name: EMBEDDED_MODEL_NAME,
    parameterSize: EMBEDDED_MODEL_NAME.includes("4b") ? "4B" : undefined,
    size,
    supportsTools: true,
  };
}
