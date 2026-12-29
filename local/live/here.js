"use strict";
// The workspace that the person asked to work on. "Switch to workspace five and open a browser"
// means a browser on that one, not the window that stands on another. See workspaces.js.
const LAST = 15 * 60000;
let place = null, only = false;
const set = (id) => ((place = Number.isInteger(id) && id > 0 ? { id, until: Date.now() + LAST } : null), id);
// Its number while the person is still there, else nothing.
function at(clientsOrId) {
  if (!place || Date.now() > place.until) return null;
  if (clientsOrId !== undefined && clientsOrId !== place.id) return (place = null);
  return place.id;
}
// While the rest of the same request is done, only what stands on that workspace counts.
async function within(id, work) {
  set(id);
  const was = only;
  only = true;
  try {
    return await work();
  } finally {
    only = was;
  }
}
// The workspace on the screen: our own bar is pinned, so it is always on that one.
const now = (clients) => clients?.find((c) => c.pid === process.pid && c.pinned && c.workspace?.id > 0)?.workspace.id;
// The open windows, as a request is to see them. The keyboard may have been last in a window of
// another workspace, and that one isn't in front: those on the screen come first.
function seen(clients) {
  if (!Array.isArray(clients)) return clients;
  if (only && place) return clients.filter((c) => c.workspace?.id === place.id || c.pid === process.pid || c.pinned);
  const id = now(clients);
  if (!id) return clients;
  return clients.map((c) => (c.pid === process.pid || c.pinned || c.workspace?.id === id ? c : { ...c, focusHistoryID: c.focusHistoryID + 1000 }));
}
// Only those on the screen, for what is begun before it is known which window is meant.
const near = (clients) => (now(clients) ? seen(clients).filter((c) => c.focusHistoryID < 1000) : seen(clients));
module.exports = { now, set, at, within, seen, near, strict: () => only, clear: () => (place = null) };
