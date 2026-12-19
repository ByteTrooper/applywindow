"""Copy demo.json into index.html so the page ships with its recording. Run after re-recording."""
import json, pathlib, re
root = pathlib.Path(__file__).resolve().parent.parent
data = json.dumps(json.loads((root / 'demo.json').read_text()), ensure_ascii=False, separators=(',', ':')).replace('</', '<\\/')
page = (root / 'index.html').read_text()
block = f'<script type="application/json" id="demo">{data}</script>'
if 'id="demo"' in page:
    page = re.sub(r'<script type="application/json" id="demo">.*?</script>', lambda _: block, page, flags=re.S)
else:
    page = page.replace('<script type="module" src="app.js"></script>', block + '\n<script type="module" src="app.js"></script>')
(root / 'index.html').write_text(page)
