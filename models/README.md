# Local model files

This folder holds the GGUF model used by **embedded mode** (`LLM_PROVIDER=embedded`).
The Next.js server loads it directly through `node-llama-cpp`, so neither Ollama nor a
cloud API is required.

The weights are **not committed to Git**:

- GitHub rejects files larger than 100 MB.
- The default `qwen3.5-4b.gguf` is about 2.5 GB.
- Render's free tier cannot fit the model in memory.

## Default file

```
models/qwen3.5-4b.gguf
```

`scripts/setup-embedded-model.ps1` creates this file by copying the GGUF out of the
local Ollama model store. You can also place a compatible GGUF here manually and point
`EMBEDDED_MODEL_PATH` at it.

The embedded engine is configured for Qwen3.5's ChatML/`<tool_call>` format. If you
switch to a different model family, update the chat wrapper in
`web/lib/embedded-agent.ts`.
