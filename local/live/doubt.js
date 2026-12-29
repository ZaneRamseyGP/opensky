"use strict";
// Whether the person said, in plain words, that a request is to stay on this
// computer. Nothing is guessed: what isn't said plainly may go.
const { flat, stayLocal } = require("./cloud-text");
// "clear" or "stay".
const stand = (words) => (stayLocal.test(words) ? "stay" : "clear");
module.exports = { stand, flat, rest: flat };
