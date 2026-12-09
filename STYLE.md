# Kiln styles

Kiln has no house style. Every new request picks one: an existing batch (its style is reused), a new batch, or a style for that item alone.

- Style files are in `styles/`. The first heading is the name shown in the app, the first paragraph describes it, and `## In brief` is what small local models get.
- To add a style to the picker, add a file there. A one-time style can also be typed in as plain text.
- Batches and each item's style are kept in `library.json`.
