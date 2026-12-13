import { describe, expect, it } from "vitest";
import { convergenceRuns, runConvergence } from "../convergence.fixture.js";
import { richTextEdits } from "./tiptap_edits.fixture.js";

describe("rich text converges", () => {
  const runs = convergenceRuns(40);
  it(`for people and agents editing at once, out of order and offline (${runs} seeds)`, async () => {
    for (let seed = 1; seed <= runs; seed += 1) {
      const result = await runConvergence({ generator: richTextEdits, seed, peers: 3, steps: 150 });
      expect(result.delivered).toBeGreaterThan(0);
    }
  }, 120_000);

  it("with two peers over a long session", async () => {
    await runConvergence({ generator: richTextEdits, seed: 9001, peers: 2, steps: 600 });
  }, 60_000);
});
