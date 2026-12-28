/** Hands on what the microphone hears, in pieces of a size worth a message. On the sound's own thread. */
declare const registerProcessor: (name: string, p: unknown) => void;
declare const AudioWorkletProcessor: { new (): { readonly port: MessagePort } };

const PIECE = 2048;

registerProcessor(
  'ordo-microphone',
  class extends AudioWorkletProcessor {
    private piece = new Float32Array(PIECE);
    private n = 0;
    process(inputs: Float32Array[][]): boolean {
      const heard = inputs[0]?.[0];
      if (!heard) return true;
      for (const x of heard) {
        this.piece[this.n++] = x;
        if (this.n < PIECE) continue;
        this.port.postMessage(this.piece, [this.piece.buffer]);
        this.piece = new Float32Array(PIECE);
        this.n = 0;
      }
      return true;
    }
  },
);
