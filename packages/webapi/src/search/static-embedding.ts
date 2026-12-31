/**
 * A static embedding model (Model2Vec format): one vector per word piece, averaged and
 * normalised. No neural network runs, so this file is the whole of inference.
 *
 * The tokenizer is BERT's uncased WordPiece, which these models are distilled with.
 * Word order is ignored, by design of the model rather than of this code.
 */

interface TokenizerFile {
  model: { type: string; vocab: Record<string, number>; max_input_chars_per_word?: number };
}

/** BERT treats all ASCII symbols as punctuation, beyond what Unicode calls punctuation. */
const WORDS =
  /[\p{P}$+<=>^`|~]|[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]|[^\s\p{P}$+<=>^`|~\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]+/gu;

export class StaticEmbedding {
  private constructor(
    private readonly vocab: Map<string, number>,
    private readonly table: Float32Array,
    readonly dimensions: number,
    private readonly maxWord: number,
    private readonly maxPiece: number,
  ) {}

  /** From the two files a Model2Vec model is published as. */
  static load(tokenizerJson: string, safetensors: Uint8Array): StaticEmbedding {
    const { model } = JSON.parse(tokenizerJson) as TokenizerFile;
    if (model.type !== "WordPiece") throw new Error(`unsupported tokenizer: ${model.type}`);
    const view = new DataView(safetensors.buffer, safetensors.byteOffset, safetensors.byteLength);
    const headerSize = Number(view.getBigUint64(0, true));
    const header = JSON.parse(new TextDecoder().decode(safetensors.subarray(8, 8 + headerSize)));
    const { dtype, shape, data_offsets: at } = header.embeddings;
    if (dtype !== "F32") throw new Error(`unsupported embedding type: ${dtype}`);
    // Copied out, because a Float32Array can't start at an unaligned offset.
    const table = new Float32Array(
      safetensors.slice(8 + headerSize + at[0], 8 + headerSize + at[1]).buffer,
    );
    const vocab = new Map(Object.entries(model.vocab));
    return new StaticEmbedding(
      vocab,
      table,
      shape[1],
      model.max_input_chars_per_word ?? 100,
      [...vocab.keys()].reduce((n, piece) => Math.max(n, piece.length), 0),
    );
  }

  /** Word-piece ids. A word with no complete split is dropped, as the model expects. */
  tokenize(text: string): number[] {
    const ids: number[] = [];
    const clean = text
      .replace(/[^\P{C}\t\n\r]/gu, "")
      .toLowerCase()
      .normalize("NFD")
      .replace(/\p{Mn}/gu, "");
    for (const [word] of clean.matchAll(WORDS)) {
      if (word.length > this.maxWord) continue;
      const before = ids.length;
      for (let from = 0; from < word.length; ) {
        let to = Math.min(word.length, from + this.maxPiece);
        let id: number | undefined;
        for (; to > from; to--) {
          id = this.vocab.get((from ? "##" : "") + word.slice(from, to));
          if (id !== undefined) break;
        }
        if (id === undefined) {
          ids.length = before;
          break;
        }
        ids.push(id);
        from = to;
      }
    }
    return ids;
  }

  /** A unit vector, or all zeros when nothing in the text is in the vocabulary. */
  embed(text: string): Float32Array {
    const out = new Float32Array(this.dimensions);
    for (const id of this.tokenize(text)) {
      const row = id * this.dimensions;
      for (let k = 0; k < this.dimensions; k++) out[k]! += this.table[row + k]!;
    }
    let norm = 0;
    for (const x of out) norm += x * x;
    norm = Math.sqrt(norm);
    if (norm > 0) for (let k = 0; k < this.dimensions; k++) out[k]! /= norm;
    return out;
  }
}

/** Cosine similarity of two unit vectors. */
export function similarity(a: Float32Array, b: Float32Array): number {
  let sum = 0;
  for (let k = 0; k < a.length; k++) sum += a[k]! * b[k]!;
  return sum;
}
