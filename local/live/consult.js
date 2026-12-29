"use strict";
const { randomUUID } = require("node:crypto");
const { ask, model, maxChars } = require("./cloud");

function validDraft(text) {
  return (
    typeof text === "string" && text.length <= maxChars && !text.includes("\0")
  );
}

// A review is independent of the local Session. In particular, no answer can
// become a Live instruction, a transcript, a bar command or a later prompt.
class Consult {
  constructor({ publish, focused, request = ask, provider }) {
    this.provider = provider;
    this.publish = publish;
    this.focused = focused;
    this.request = request;
    this.state = null;
    this.job = null;
  }
  open(text = "") {
    if (!validDraft(text)) return false;
    this.job?.abort();
    this.job = null;
    const connection = this.provider?.describe();
    this.expected = connection?.fingerprint;
    const notice = this.provider
      ? require("./providers").unavailable(connection)
      : "";
    this.info = this.provider
      ? {
          model: connection?.model || "Unavailable",
          notice: connection?.notice || "No request can be sent.",
        }
      : { model };
    this.state = { id: randomUUID(), text, ...this.info };
    // Availability can change before Send. Keep it on the initial preview
    // only, leaving the reviewed provider details intact through retries.
    if (notice) this.state.notice = notice + " " + this.info.notice;
    this.publish();
    return true;
  }
  cancel() {
    if (!this.state) return;
    const job = this.job;
    this.job = null;
    this.state = null;
    job?.abort();
    this.publish();
  }
  async send(id, text) {
    if (!this.state || this.state.id !== id || this.state.answer || this.job)
      return;
    if (!validDraft(text) || !text.trim() || !this.focused()) {
      this.state = {
        ...this.info,
        id: randomUUID(),
        text: validDraft(text) ? text : this.state.text,
        error: "Focus this panel and review your question before sending.",
      };
      this.publish();
      return;
    }
    const job = (this.job = new AbortController());
    this.state = { ...this.info, id, text, pending: true };
    this.publish();
    try {
      if (this.provider && !this.expected)
        throw Object.assign(Error(), { code: "INVALID_PROFILE" });
      const answer = this.provider
        ? await this.provider.ask(text, {
            signal: job.signal,
            expected: this.expected,
          })
        : await this.request(text, { signal: job.signal });
      if (this.job !== job) return;
      this.state = { ...this.info, id, text, answer };
    } catch (error) {
      if (this.job !== job) return;
      const setup = error?.code === "SIGN_IN_REQUIRED";
      const message = setup
        ? "Sign in to Codex with ChatGPT to use your subscription."
        : {
            TIMEOUT: "Timed out. A sent question can still count toward usage.",
            OFFLINE:
              "You’re offline. No request sent. Close this panel to continue locally.",
            RATE_LIMIT: "The model reached its usage limit. Try again later.",
            LIMIT:
              this.provider?.describe?.()?.cap === 0
                ? "Provider requests are off. Choose No daily limit or set a positive limit in Models to enable them."
                : "Daily request limit reached. Check Models or wait until 00:00 UTC.",
            AUTH: "The provider needs its own key. See Models.",
            BUSY: "Another request is in progress.",
            INVALID_PROFILE: "The connection changed. Review Models first.",
            NO_ANSWER: "No complete answer. Try a shorter question.",
          }[error?.code] ||
          "Model unavailable. Check the connection in Models.";
      this.state = {
        ...this.info,
        id: randomUUID(),
        text,
        error: message,
        setup,
      };
    }
    if (this.job === job) {
      this.job = null;
      this.publish();
    }
  }
}
module.exports = { Consult, validDraft };
