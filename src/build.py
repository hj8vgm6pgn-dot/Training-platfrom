"""Build the single-file app from src/. Run from anywhere:  python3 src/build.py
Writes index.html at the repo root (the live site) and app/www/index.html (the phone app shell)."""
import pathlib
src = pathlib.Path(__file__).resolve().parent
root = src.parent
engine = (src / 'engine.js').read_text().replace("if (typeof module !== 'undefined') module.exports = Engine;", '')
html = (src / 'template.html').read_text().replace('/*ENGINE*/', engine).replace('/*APP*/', (src / 'app.js').read_text())
for out in (root / 'index.html', root / 'app' / 'www' / 'index.html'):
    out.write_text(html)
    print('wrote', out.relative_to(root), len(html))
