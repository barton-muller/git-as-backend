#!/usr/bin/env python3
"""Seal a file for an inbox (docs/SPEC.md, "Inbox"). Needs only the public key, so a script that holds it cannot read anything back.

    pip install "cryptography>=47"
    python seal.py PUBLIC_KEY statement.csv > item.json

Prints { "id": ..., "sealed": ... } with the content { "name", "text" }. Uploading it is up to you: add it to the inbox file
through git-as-backend-central, or commit it to the repo.
"""
import argparse
import base64
import json
import math
import re
import secrets
import struct
from pathlib import Path

from cryptography.hazmat.primitives import hpke
from cryptography.hazmat.primitives.asymmetric import ec

SUITE = hpke.Suite(hpke.KEM.P256, hpke.KDF.HKDF_SHA256, hpke.AEAD.AES_256_GCM)


def b64(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


def encode_list(*items: str) -> bytes:
    return b"".join(struct.pack(">I", len(i.encode())) + i.encode() for i in items)


def pad(data: bytes) -> bytes:
    n = len(data) + 1
    e = int(math.log2(n)) if n > 1 else 0
    step = 2 ** max(0, e - (int(math.log2(e)) + 1)) if e else 1
    return (data + b"\x80").ljust(max(256, -(-n // step) * step), b"\0")


def seal(public_key: str, value, item_id: str | None = None) -> dict:
    item_id = item_id or b64(secrets.token_bytes(12))
    raw = base64.urlsafe_b64decode(public_key + "=" * (-len(public_key) % 4))
    key = ec.EllipticCurvePublicKey.from_encoded_point(ec.SECP256R1(), raw)
    body = pad(json.dumps(value, ensure_ascii=False).encode())
    return {"id": item_id, "sealed": "gabi1." + b64(SUITE.encrypt(body, key, encode_list("gabe1", "inbox", item_id)))}


def public_key(text: str) -> str:
    if not re.fullmatch(r"[A-Za-z0-9_-]{87}", text):
        raise argparse.ArgumentTypeError("not an inbox public key")
    return text


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Seal a text file for an inbox.")
    parser.add_argument("public_key", type=public_key)
    parser.add_argument("file", type=Path)
    args = parser.parse_args()
    print(json.dumps(seal(args.public_key, {"name": args.file.name, "text": args.file.read_bytes().decode()})))
