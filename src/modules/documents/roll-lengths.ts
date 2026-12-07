import type { RollLengths } from "./order-proposal.js";

/**
 * Metres per roll, keyed by the start of the normalized product description
 * (meeting of 2026-12-02, F19 #18). The client's written confirmation changes
 * only these values.
 */
export const ROLL_LENGTHS: RollLengths = {
  "cabo flexivel": 100,
  "eletroduto corrugado": 50,
  "fita de led": 5,
};
