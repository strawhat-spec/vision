# On-device semantic search

Search runs on request in a dedicated Web Worker. The initial model and runtime download is about 34 MB per app origin. Search text stays in this browser. This feature ranks similarity and cannot verify facts or change stored records.

The quantized [Xenova ONNX conversion](https://huggingface.co/Xenova/all-MiniLM-L6-v2) of [all-MiniLM-L6-v2](https://huggingface.co/sentence-transformers/all-MiniLM-L6-v2) works best in English. Each request ranks at most 100 candidates with up to 400 characters per input, truncated to 256 tokens including special tokens. Scores are cosine similarities, not probabilities.

The build extracts pinned npm assets without installation scripts, verifies SHA-256 against smart-build.mjs, and includes licenses. For offline builds MINILM_ASSETS can point to a directory of the identical assets. No inference credential is required.
