"use strict";
// What Claude is told when a request was spoken: the words were written down by a machine.
const HEARD = "The request was spoken, and a machine wrote it down. A word that makes no sense here stands for one that sounds like it and fits what the windows show, such as males for mails or impact for inbox. Take it that way without asking, and use the right word in what you write. Names are spelled the way the windows spell them.";
module.exports = (voice) => (voice ? { "how it was given": HEARD } : {});
