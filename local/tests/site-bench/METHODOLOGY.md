# Independent website questions

This set contains 24 original, fictional public website questions. They were written without consulting the assistant, prior examples, results or live sites. Every question refers to the current site. Menu choices use ordinary words. Questions vary in how directly they match the menu and page wording.

Each case supplies a title, a prompt, successive menus in `path`, the intended link at each level in `route`, and the destination sentences in `facts`. Ten cases have one menu and fourteen have two. Keep `route` and `needle` hidden from the assistant. Display only the current page.

For 20 cases, `needle` is a literal substring of the supporting sentence. Four cases omit the requested detail, two at each depth. A null `needle` calls for a clear statement that the page does not provide the answer. The other facts offer plausible competing details. Check navigation and factual support separately. Accept equivalent wording when reviewing answers.

Validation covered identifiers, field structure, menu sizes and membership, depth, sentence counts, missing-answer counts and the uniqueness of each non-null substring across all 96 facts. No assistant trials were run. Use `sha256sum --check SHA256SUMS` in this directory to verify the files.
