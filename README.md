# VISION — Computer vision

Standalone browser demo by Muhammad Taimoor. Move the threshold to detect edges on the sample, or try a non-person image you own. Processing stays in your browser. No object recognition or OCR.

## Run
Open index.html, or run `python -m http.server 8080 --bind 127.0.0.1` here and visit http://127.0.0.1:8080. Use sample data. Inputs are in memory and reset on reload.

## Architecture and tests
The form, browser logic and presentation live in index.html. No external dependencies, database, accounts or server API. Run `node test.mjs` with Node 24 for core checks. Browser UI testing is separate.

## Next milestone
Evaluate licensed models and OCR on labelled non-person samples.

## Publishing
Use this folder alone as the root of the vision repository. Optional static hosting can serve index.html. Review visibility and license before publishing. No hosting enabled by this package.
