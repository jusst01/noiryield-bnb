declare module 'snarkjs' {
  export interface SnarkJsGroth16Proof {
    pi_a: [string, string, string];
    pi_b: [[string, string], [string, string], [string, string]];
    pi_c: [string, string, string];
    protocol?: string;
    curve?: string;
  }

  export const groth16: {
    fullProve(
      input: Record<string, string | string[]>,
      wasmFile: string | Uint8Array,
      zkeyFile: string | Uint8Array,
    ): Promise<{
      proof: SnarkJsGroth16Proof;
      publicSignals: string[];
    }>;
    verify(
      vkey: Record<string, unknown>,
      publicSignals: string[],
      proof: SnarkJsGroth16Proof,
    ): Promise<boolean>;
  };
}
