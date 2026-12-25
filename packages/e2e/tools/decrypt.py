#!/usr/bin/env python3
"""Decrypt a clone of a git-as-backend-e2e vault without any of the JavaScript.

Written from docs/SPEC.md, so it is both the escape hatch if the app disappears and a second implementation of the format.

    pip install cryptography
    python decrypt.py path/to/clone/finance out/        # asks for the code or passphrase
"""
import argparse
import base64
import getpass
import hashlib
import hmac
import json
import re
import struct
import sys
import unicodedata
from pathlib import Path

from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives.asymmetric.utils import encode_dss_signature
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.argon2 import Argon2id
from cryptography.hazmat.primitives.kdf.hkdf import HKDF

ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"


class VaultError(Exception):
    pass


def unb64(s: str) -> bytes:
    if not re.fullmatch(r"[A-Za-z0-9_-]*", s):
        raise VaultError("not base64url")
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


def digest(text: str) -> str:
    return base64.urlsafe_b64encode(hashlib.sha256(text.encode()).digest()).rstrip(b"=").decode()


def encode_list(*items) -> bytes:
    out = b""
    for item in ("gabe1", *items):
        body = str(item).encode()
        out += struct.pack(">I", len(body)) + body
    return out


def open_box(master: bytes, context: tuple, box: str) -> bytes:
    if not box.startswith("gabe1."):
        raise VaultError(f"{context[0]}: not a box")
    raw = unb64(box[6:])
    info = encode_list(*context)
    okm = HKDF(hashes.SHA256(), 76, raw[:32], info).derive(master)
    if not hmac.compare_digest(okm[44:], raw[32:64]):
        raise VaultError(f"{context[0]}: wrong key, or changed")
    return AESGCM(okm[:32]).decrypt(okm[32:44], raw[64:], info)


def check_signature(public_key: str, items: tuple, sig: str) -> None:
    raw = unb64(sig)
    der = encode_dss_signature(int.from_bytes(raw[:32]), int.from_bytes(raw[32:]))
    key = ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), unb64(public_key))
    key.verify(der, encode_list(*items), ec.ECDSA(hashes.SHA256()))


def unpad(data: bytes) -> bytes:
    body = data.rstrip(b"\0")
    if not body.endswith(b"\x80"):
        raise VaultError("bad padding")
    return body[:-1]


def parse_code(secret: str) -> bytes | None:
    clean = re.sub(r"[\s-]", "", secret.upper()).translate(str.maketrans("OIL", "011"))
    if len(clean) != 32 or any(c not in ALPHABET for c in clean):
        return None
    return int("".join(f"{ALPHABET.index(c):05b}" for c in clean), 2).to_bytes(20)


def unlock(body: dict, secret: str) -> dict:
    code = parse_code(secret)
    for u in body["unlock"]:
        if u["kind"] == "code" and code:
            key = code
        elif u["kind"] == "passphrase":
            k = u["kdf"]
            kdf = Argon2id(salt=unb64(k["salt"]), length=32, iterations=k["t"], lanes=k["p"], memory_cost=k["m"])
            key = kdf.derive(unicodedata.normalize("NFKC", secret).encode())
        else:
            continue
        try:
            identity = json.loads(open_box(key, ("unlock", u["id"], u["kind"]), u["box"]))
        except VaultError:
            continue
        if identity["vault"] != body["vault"]:
            raise VaultError("vault.json was replaced: it is not the vault this secret belongs to")
        return identity
    raise VaultError("wrong code or passphrase")


def decrypt(read, secret: str) -> dict[str, str]:
    """`read(path)` returns the text of a file of the vault folder. Returns {path: text}."""
    keyring_text = read("vault.json")
    envelope = json.loads(keyring_text)
    body = json.loads(envelope["body"])
    owner = next(m for m in body["members"] if m["role"] == "owner")
    vault, epoch = body["vault"], body["epoch"]
    if base64.urlsafe_b64encode(hashlib.sha256(unb64(owner["publicKey"])).digest()).rstrip(b"=").decode() != vault:
        raise VaultError("the vault id does not match its owner")
    check_signature(owner["publicKey"], ("keyring", envelope["body"]), envelope["sig"])

    me = unlock(body, secret)
    wrap = next(m["wrap"] for m in body["members"] if m["id"] == me["member"])
    master = open_box(unb64(me["key"]), ("epoch", vault, epoch, me["member"]), wrap)

    m = json.loads(read("manifest"))
    author = next(x for x in body["members"] if x["id"] == m["by"])
    if author["role"] not in ("owner", "writer"):
        raise VaultError("the manifest was not written by a writer")
    check_signature(author["publicKey"], ("manifest", vault, epoch, m["by"], m["box"]), m["sig"])
    manifest = json.loads(unpad(open_box(master, ("manifest", vault, epoch, m["by"]), m["box"])))
    if manifest["keyring"] != digest(keyring_text):
        raise VaultError("the manifest belongs to another vault.json")

    out = {}
    for path, f in manifest["files"].items():
        box = read(f"d/{f['name']}")
        if digest(box) != f["sha"]:
            raise VaultError(f"{path}: not the content that was written")
        raw = unpad(open_box(master, ("file", vault, epoch, f["name"]), box))
        (n,) = struct.unpack(">I", raw[:4])
        if raw[4 : 4 + n].decode() != path:
            raise VaultError(f"{path}: content of another file")
        out[path] = raw[4 + n :].decode()
    return out


def main() -> None:
    parser = argparse.ArgumentParser(description="Decrypt a clone of a vault.")
    parser.add_argument("vault", type=Path, help="folder that holds vault.json")
    parser.add_argument("out", type=Path, help="new or empty folder for the readable files")
    args = parser.parse_args()
    if args.out.exists() and any(args.out.iterdir()):
        sys.exit(f"{args.out} is not empty")
    # bytes, not text mode: the digests cover the exact line ends
    read = lambda p: (args.vault / p).read_bytes().decode()  # noqa: E731
    try:
        files = decrypt(read, getpass.getpass("Code or passphrase: "))
    except VaultError as e:
        sys.exit(str(e))
    root = args.out.resolve()
    for path, text in files.items():
        target = (root / path).resolve()
        if not target.is_relative_to(root):
            sys.exit(f"refusing to write outside {root}: {path}")
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(text.encode())
    print(f"{len(files)} files written to {root}")


if __name__ == "__main__":
    main()
