"use strict";

// Paid credits per million tokens. Source checked 2026-12-20.
// https://help.openai.com/en/articles/12642688-chatgpt-rate-card-for-plus-pro-and-business
// These are comparison rates only. Weekly plan consumption is not reported
// by the CLI. Never infer a model from an account default or endpoint name.
const rates = new Map([
  ["gpt-6-luna", [2.5, 0.25, 12.5]],
  ["gpt-6.1-terra", [25, 1.25, 125]],
  ["gpt-6.1-sol", [50, 2.5, 250]],
  ["gpt-6.2-sol", [50, 2.5, 250]],
  ["gpt-6.3-astra", [200, 10, 1000]],
  ["gpt-6.2-astra", [200, 10, 1000]],
  ["gpt-6-astra", [250, 25, 1250]],
  ["gpt-6-sol", [50, 5, 250]],
  ["gpt-5.6-sol", [125, 12.5, 750]],
]);
const skydiveDefaultPerMinute = 50;
const rateFor = (p) => (p?.kind === "codex" ? rates.get(p.model) : undefined);

function priceNote(p) {
  const rate = rateFor(p);
  if (rate)
    return (
      " Paid credits per million tokens · " +
      rate[0] +
      " input, " +
      rate[1] +
      " cached, " +
      rate[2] +
      " output."
    );
  return p?.kind === "codex" && !p.model
    ? " Select a specific Codex model with published rates for cost estimates."
    : "";
}

// One private accumulator per app process. It never writes to the daily
// settings file. Pin the rates when a request leaves, even if the active
// model later changes. Return plain numbers only to the local renderer.
class SessionUsage {
  #pending = 0;
  #missing = 0;
  #unpriced = 0;
  #priced = 0;
  #units = 0n;

  dispatch(profile) {
    const rate = rateFor(profile);
    this.#pending++;
    let open = true;
    // The router validates receipts and supplies the final one just once.
    return (usage) => {
      if (!open) return;
      open = false;
      this.#pending--;
      if (!usage || (!usage.input && !usage.output)) {
        this.#missing++;
      } else if (!rate) {
        this.#unpriced++;
      } else {
        const { input, cached, output } = usage;
        // Each validated count is at most 100 million. Use integer quarter
        // microcredits so rounding never accumulates across requests.
        this.#units += BigInt(
          (input - cached) * (4 * rate[0]) +
            cached * (4 * rate[1]) +
            output * (4 * rate[2]),
        );
        this.#priced++;
      }
    };
  }

  snapshot() {
    const credits = this.#priced ? Number(this.#units) / 4000000 : null;
    const average = this.#priced ? credits / this.#priced : null;
    return {
      pending: this.#pending,
      missing: this.#missing,
      unpriced: this.#unpriced,
      priced: this.#priced,
      credits,
      average,
      seconds: this.#priced ? (average * 60) / skydiveDefaultPerMinute : null,
    };
  }
}

module.exports = { priceNote, SessionUsage };
