"""python test/vectors.test.py: the Python decoder reads what the JavaScript wrote, and refuses changes."""
import json
import sys
from pathlib import Path

here = Path(__file__).parent
sys.path.insert(0, str(here.parent / "tools"))
from decrypt import decrypt, unpad, unb64  # noqa: E402
from seal import SUITE, encode_list, seal  # noqa: E402

from cryptography.hazmat.primitives.asymmetric import ec  # noqa: E402

v = json.loads((here / "vectors.json").read_text())
if "--add-inbox-item" in sys.argv:
    v["pythonItem"] = seal(v["inbox"]["publicKey"], v["inbox"]["value"], "item-2")
    (here / "vectors.json").write_text(json.dumps(v, ensure_ascii=False, indent=1) + "\n")
for name in ("recoveryCode", "passphrase", "readerCode"):
    assert decrypt(v["files"].__getitem__, v[name]) == v["expected"], name
    print("ok  ", name)
for path, text in v["files"].items():
    i = len(text) // 2
    bad = {**v["files"], path: text[:i] + ("A" if text[i] != "A" else "B") + text[i + 1 :]}
    try:
        decrypt(bad.__getitem__, v["recoveryCode"])
    except Exception as e:  # noqa: BLE001
        print("ok   refused a change in", path, f"({type(e).__name__})")
    else:
        sys.exit(f"accepted a changed {path}")

item = v["inbox"]["item"]
key = ec.derive_private_key(int.from_bytes(unb64(v["inbox"]["privateKey"])), ec.SECP256R1())
opened = SUITE.decrypt(unb64(item["sealed"][6:]), key, encode_list("gabe1", "inbox", item["id"]))
assert json.loads(unpad(opened)) == v["inbox"]["value"]
print("ok   inbox item")
