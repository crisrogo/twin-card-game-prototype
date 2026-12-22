"""Give every file of the prototype a new version number, so browsers load the new copies.

GitHub Pages lets browsers keep files for up to 10 minutes. Every address the page loads
(index.html -> style.css and js/ui.js; each import between the js files) carries ?v=N, and the
lobby shows "version N". Run this after changing any file, then commit and push:

    python bump_version.py
"""
import os
import re

HERE = os.path.dirname(os.path.abspath(__file__))
FILES = ["index.html", "js/ui.js", "js/engine.js", "js/bots.js", "js/sim.js", "js/cards.js", "js/net.js", "js/i18n.js"]
PATTERN = re.compile(r"\?v=(\d+)")


def main():
    texts = {f: open(os.path.join(HERE, f), encoding="utf-8").read() for f in FILES}
    found = [int(n) for t in texts.values() for n in PATTERN.findall(t)]
    new = (max(found) if found else 0) + 1
    for f, t in texts.items():
        t2 = PATTERN.sub(f"?v={new}", t)
        t2 = re.sub(r'const VERSION = "\d+";', f'const VERSION = "{new}";', t2)
        if t2 != t:
            open(os.path.join(HERE, f), "w", encoding="utf-8", newline="\n").write(t2)
    print(f"version {new}")


if __name__ == "__main__":
    main()
