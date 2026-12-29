"use strict";
// Only a trusted press in the visible local bar may start this operation.
// No focus dispatch, input emulation, provider, browser extension or retry.
const { select, protectedTitle, same } = require("../browser");
const { observe } = require("./index");
const { open, identify } = require("./channel");
function eligible(target) {
  return !!(
    target &&
    target.browser === true &&
    target.chrome === true &&
    target.app === false &&
    typeof target.title === "string" &&
    target.title.trim() &&
    !protectedTitle(target.title)
  );
}
async function candidate(desktop, signal, review = false) {
  signal.throwIfAborted();
  const clients = await desktop.query("clients", signal);
  const target = select(clients);
  if (!eligible(target) || !(await desktop.verify(target))) return null;
  signal.throwIfAborted();
  if (!review) return target;
  const reviewedPage = await identify(target, signal);
  if (!reviewedPage || signal.aborted) return null;
  const current = select(await desktop.query("clients", signal));
  if (!eligible(current) || !same(current, target) || signal.aborted)
    return null;
  return { ...target, reviewedPage };
}
function direction(text) {
  if (typeof text !== "string" || text.length > 32 || /[^\x20-\x7e]/.test(text))
    return;
  return /^scroll (up|down)[.!]?$/i.exec(text.trim())?.[1].toLowerCase();
}

async function begin(desktop, target, parent, present) {
  if (!eligible(target) || parent.aborted || present() !== true) return;
  const owner = new AbortController();
  const { signal } = owner;
  const expires = performance.now() + 12000;
  const timer = setTimeout(close, 12000);
  let page,
    guard,
    watch,
    checking,
    moving = false;
  function close() {
    if (signal.aborted) return;
    clearTimeout(timer);
    clearTimeout(watch);
    parent.removeEventListener("abort", close);
    guard?.signal.removeEventListener("abort", close);
    owner.abort();
    page?.close();
    void guard?.close();
  }
  function ready() {
    return (
      !signal.aborted &&
      !parent.aborted &&
      !guard?.signal.aborted &&
      performance.now() < expires &&
      present() === true
    );
  }
  async function focus() {
    const current = await desktop.check(target, signal);
    return ready() && eligible(current) && same(current, target);
  }
  async function verified() {
    if (!ready()) return false;
    const [matched, idle] = await Promise.all([focus(), guard.check()]);
    return matched && idle === true && ready();
  }
  async function inspect() {
    const [ok, unchanged] = await Promise.all([focus(), page.valid()]);
    return ok && unchanged === true && ready();
  }
  // A changed tab or a programmatic focus change may involve no user input.
  // Drop the grant then, even between utterances. Never rebind automatically.
  function schedule() {
    clearTimeout(watch);
    watch = setTimeout(async () => {
      if (moving || signal.aborted) return;
      checking = inspect().catch(() => false);
      const ok = await checking;
      checking = null;
      if (!ok) close();
      else if (!moving && !signal.aborted) schedule();
    }, 350);
  }
  async function prepare(dir, turn) {
    if (
      checking ||
      moving ||
      !ready() ||
      turn?.aborted !== false ||
      !["down", "up"].includes(dir)
    )
      return;
    clearTimeout(watch);
    // Reuse the between-turn check slot. The callback can only query
    // geometry, even if the transcript changes while the query is running.
    const read = async () => {
      if (!(await focus())) return false;
      if (turn.aborted) return true;
      return (await page.prepare(dir)) === true && ready();
    };
    checking = read().catch(() => false);
    const ok = await checking;
    checking = null;
    if (!ok) close();
    else if (!moving && !signal.aborted) schedule();
  }
  async function move(dir, turn, valid) {
    if (
      moving ||
      !["up", "down"].includes(dir) ||
      turn?.aborted !== false ||
      !ready() ||
      typeof valid !== "function"
    ) {
      close();
      return false;
    }
    moving = true;
    clearTimeout(watch);
    turn.addEventListener("abort", close, { once: true });
    let changed = false;
    try {
      const current = () => ready() && !turn.aborted && valid() === true;
      if (checking && !(await checking)) return false;
      if (!current() || !(await verified()) || !current()) return false;
      const confirmed = await page.move(
        dir,
        async () => current() && (await verified()) && current(),
        () => {
          if (!current()) return false;
          // From the one-byte handoff onward a spoken correction cannot
          // unsend this scroll. A second utterance may start while Chrome
          // verifies it. Bar close, idle, tab and focus still veto the grant.
          turn.removeEventListener("abort", close);
          return true;
        },
      );
      changed = confirmed === true && (await verified()) && ready();
      return changed;
    } catch {
      return false;
    } finally {
      turn.removeEventListener("abort", close);
      moving = false;
      if (changed && !signal.aborted) schedule();
      else close();
    }
  }
  parent.addEventListener("abort", close, { once: true });
  try {
    if (!(await focus())) {
      close();
      return;
    }
    // Bind the exact visible document while the full idle period elapses.
    [guard, page] = await Promise.all([
      observe(signal),
      open(target, signal, close),
    ]);
    if (!guard || !page || !ready()) {
      close();
      return;
    }
    guard.signal.addEventListener("abort", close, { once: true });
    if (!(await verified()) || !(await page.valid()) || !ready()) {
      close();
      return;
    }
    schedule();
    return Object.freeze({ signal, close, move, prepare });
  } catch {
    close();
  }
}
module.exports = { candidate, begin, direction };
