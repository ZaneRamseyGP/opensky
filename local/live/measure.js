"use strict";
// A size describes a question, never an allocation or a file operation.
// Use the user's available blocks and MemAvailable, not total capacity.
const fs = require("node:fs");
const os = require("node:os");
const unknown = "I couldn’t verify the available space on this Mac.";
const small =
  "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(
    " ",
  );
const tens =
  "zero ten twenty thirty forty fifty sixty seventy eighty ninety".split(" ");
function number(text) {
  if (/^(?:0|[1-9][0-9]{0,4})(?:\.[0-9]{1,3})?$/.test(text))
    return Number(text);
  if (text === "one hundred") return 100;
  if (small.includes(text)) return small.indexOf(text);
  const parts = text.split(/[ -]/);
  const n = tens.indexOf(parts[0]);
  if (n < 2 || parts.length > 2) return;
  if (parts.length === 1) return 10 * n;
  const last = small.indexOf(parts[1]);
  if (last > 0 && last < 10) return 10 * n + last;
}
const units = new Map([
  ["mb", ["MB", 1e6]],
  ["megabyte", ["MB", 1e6]],
  ["megabytes", ["MB", 1e6]],
  ["mib", ["MiB", 2 ** 20]],
  ["gb", ["GB", 1e9]],
  ["gigabyte", ["GB", 1e9]],
  ["gigabytes", ["GB", 1e9]],
  ["gib", ["GiB", 2 ** 30]],
  ["gig", ["gigs", 1e9]],
  ["gigs", ["gigs", 1e9]],
]);
function capacity(input) {
  if (
    typeof input !== "string" ||
    input.length > 155 ||
    !/^[a-zA-Z][a-zA-Z0-9'’ ?,.-]*$/.test(input) ||
    /[\n\r]/.test(input)
  )
    return;
  const s = input
    .toLowerCase()
    .replace(/’/g, "'")
    .replace(/ +/g, " ")
    .replace(/[?.]$/, "")
    .replace(/ (?:right )?now$/, "");
  const matches = [
    ...s.matchAll(
      /\b(\d+(?:\.\d+)?|[a-z]+(?:[ -][a-z]+)?) ?(megabytes?|mib|mb|gigabytes?|gigs?|gib|gb)\b/g,
    ),
  ];
  if (matches.length !== 1) return;
  const [match] = matches;
  // Recover a one-word number when a preceding determiner also matched.
  let n = number(match[1]),
    prefix = 0;
  if (n === undefined && match[1].includes(" ")) {
    prefix = match[1].indexOf(" ") + 1;
    n = number(match[1].slice(prefix));
  }
  if (!(n > 0)) return;
  const base =
    s.slice(0, match.index + prefix) +
    "#" +
    s.slice(match.index + match[0].length);
  const q = base.replace(
    /^((?:(?:could|can|would|will) you )?(?:please )?(?:check|tell me|see) (?:whether|if) )/,
    "",
  );
  let resource;
  if (
    /^(?:(?:do i have|have i got|is there|i have) (?:at least )?# (?:of )?(?:available |free )?(?:ram|memory)(?: available| free| left| to spare)?|(?:is )?# (?:of )?(?:ram|memory) (?:free|available)|(?:is there|do i have) enough (?:ram|memory) (?:available |free )?for (?:an? )?# (?:vm|model|virtual machine|process|app)|(?:this|my|the|a) (?:vm|virtual machine|app|model|program) (?:needs|requires|uses) #(?: (?:of )?(?:memory|ram))?\. (?:do i have|have i got|is there) (?:that much|enough) (?:ram|memory)(?: to spare| free| left| available)?)$/.test(
      q,
    )
  )
    resource = "ram";
  if (
    /^(?:(?:do i have|have i got|is there|i have) (?:at least )?# (?:of )?(?:free |available )?(?:storage|disk space|storage space|drive space)(?: available| free| left| to spare)?|(?:do i have|have i got|is there) (?:at least )?# (?:free|available|left) on (?:my |the |this )?(?:internal |hard )?(?:drive|disk|ssd)|(?:is there|do i have|have i got) (?:enough )?(?:disk space|drive space|storage|space|room) (?:available |free )?for (?:an? )?# (?:file|folder|download|archive|export|backup|model|video)|(?:i want to copy|i have|i've got|i need to save) (?:a |an )?# (?:folder|file|archive|export|video)(?: (?:onto|on|to) (?:the|this|my) (?:laptop|mac|computer|drive))?\. (?:is there|do i have) (?:enough )?(?:room|space)(?: on (?:the |my )?(?:drive|disk|ssd))?)$/.test(
      q,
    )
  )
    resource = "disk";
  // A bare assertion ("I have 4 GB") is not a question.
  if (!resource || (q.startsWith("i have") && !q.includes(". ") && base === q))
    return;
  return { kind: "capacity", resource, count: n, unit: match[2] };
}
function measure(
  { resource, count, unit },
  {
    memory = () => fs.readFileSync("/proc/meminfo", "utf8"),
    disk = () => fs.statfsSync(os.homedir(), { bigint: true }),
  } = {},
) {
  const u = units.get(unit);
  if (
    !u ||
    !["ram", "disk"].includes(resource) ||
    !Number.isFinite(count) ||
    count <= 0 ||
    count !== Math.round(count * 1000) / 1000 ||
    count > 99999.999
  )
    return unknown;
  try {
    let bytes;
    if (resource === "ram") {
      const info = memory();
      const available = /^MemAvailable:\s+(\d{1,13}) kB$/m.exec(info);
      const total = /^MemTotal:\s+(\d{1,13}) kB$/m.exec(info);
      if (
        !available ||
        !total ||
        BigInt(total[1]) <= 0n ||
        BigInt(available[1]) > BigInt(total[1])
      )
        return unknown;
      bytes = 1024n * BigInt(available[1]);
    } else {
      const { bavail, bsize, blocks } = disk();
      if (
        ![bavail, bsize, blocks].every((n) => typeof n === "bigint") ||
        bsize <= 0n ||
        blocks <= 0n ||
        bavail < 0n ||
        bavail > blocks
      )
        return unknown;
      bytes = bavail * bsize;
    }
    if (bytes < 0n || bytes > 2n ** 63n) return unknown;
    const [symbol, scale] = u;
    const size = (scale) =>
      (BigInt(Math.round(count * 1000)) * BigInt(scale) + 999n) / 1000n;
    const ambiguous = symbol === "gigs",
      low = size(scale),
      high = ambiguous ? size(2 ** 30) : low;
    const figure = (denom) =>
      (Number((bytes * 100n) / BigInt(denom)) / 100).toLocaleString("en-US", {
        maximumFractionDigits: 2,
      });
    const title =
      resource === "ram" ? "RAM available" : "Available on the home drive";
    const detail = ambiguous
      ? figure(1e9) + " GB (" + figure(2 ** 30) + " GiB)"
      : figure(scale) + " " + symbol;
    const ask = count + " " + symbol;
    const answer =
      bytes < low
        ? "No. There’s less than " + ask + " available."
        : bytes < high
          ? "There’s room for " +
            count +
            " GB, but less than " +
            count +
            " GiB."
          : "Yes. You have room for " + ask + " right now.";
    return (
      answer +
      " " +
      title +
      " · " +
      detail +
      "." +
      (bytes >= low
        ? resource === "ram"
          ? " A running app may need additional memory."
          : " Allow extra space for temporary files."
        : "")
    );
  } catch {
    return unknown;
  }
}
module.exports = { capacity, measure, number };
