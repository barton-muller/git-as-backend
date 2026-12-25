# Format, version 1

Enough to write another implementation. `tools/decrypt.py` was written this way and shares no code with the JavaScript. Test data: `test/vectors.json`.

## Notation

- `b64`: base64url without padding. `digest(s)`: `b64(SHA-256(UTF-8(s)))`.
- `list(a, b, ...)`: for each item, its UTF-8 byte length as u32 big endian, then the bytes. Numbers are written in decimal. Every list below starts with `"gabe1"`.
- `pad(x)`: `x | 0x80 | 0x00...` up to the [Padmé](https://petsymposium.org/popets/2019/popets-2019-0056.php) length of `len(x) + 1`, at least 256 bytes (64 for record fields).
- Secrets: a **code** is 20 random bytes in Crockford base32 (`O`=`0`, `I`=`L`=`1`, dashes and case ignored). A **passphrase** is NFKC-normalised UTF-8.

## Box

The only symmetric construction. `K` is a master key, `ctx` a list of strings.

```
info               = list("gabe1", ...ctx)
salt               = 32 random bytes
key | nonce | chk  = HKDF-SHA256(ikm = K, salt, info, length = 32 + 12 + 32)
box(K, ctx, m)     = "gabe1." b64(salt | chk | AES-256-GCM(key, nonce, m, aad = info))
```

A reader checks `chk` in constant time before decrypting. Each box has its own key, so a nonce is never reused under one, and `chk` commits to the key.

## Signature

ECDSA P-256 with SHA-256, raw `r | s`, `b64`, over `list("gabe1", ...)`. Public keys are uncompressed points (65 bytes), `b64`.

## Vault

| Path | Content |
|---|---|
| `vault.json` | `{"body": <JSON as a string>, "sig"}`, `sig` by the owner over `("keyring", body)` |
| `manifest` | `{"by", "box", "sig"}`, `sig` by member `by` over `("manifest", vault, epoch, by, box)` |
| `d/<32 hex>` | one box per file, random name |

`body`:

```
v        1
vault    b64(SHA-256(owner's public key bytes))
epoch    integer, grows with every key change
members  [{ id, role: owner|writer|reader, publicKey, wrap, escrow }]
           wrap   = box(member key, ("epoch", vault, epoch, id), epoch key)
           escrow = box(owner's member key, ("escrow", vault, id), {"key", "name"})
unlock   [{ id, member, kind: code|passphrase|raw, kdf?: { m, t, p, salt }, box }]
           box    = box(S, ("unlock", id, kind), {"vault", "member", "key", "signer"})
           S      = the code's bytes | Argon2id(passphrase, salt, m KiB, t, p, 32 bytes) | the raw bytes
```

`key` is the member key (32 bytes), `signer` the PKCS#8 signing key, both `b64`.

Manifest: `box(epoch key, ("manifest", vault, epoch, by), pad(JSON))` with

```
v        1
seq      1, 2, 3, ... one more than the version it replaces
chain    digests of the manifest files of versions seq-64 .. seq-1, oldest first
keyring  digest(vault.json)
files    { path: { name, sha: digest(content of d/name) } }
```

File: `box(epoch key, ("file", vault, epoch, name), pad(u32 length of path | path | text))`.

## Opening

Any failure stops. Order matters.

1. `vault.json`: known version; `vault` is the hash of the owner's public key; owner's signature.
2. Open an unlock box with the secret. The `vault` inside must equal the one in `body`. A device with a session compares with the id it stored.
3. Own member entry exists; open `wrap`.
4. `manifest`: `by` is an owner or writer; signature; open the box; `keyring` matches `vault.json`.
5. Freshness against the stored anchor `{ seq, fingerprint: digest(manifest) }`: `seq` not lower; at the same `seq` the same fingerprint; at a higher one, `chain` holds the anchor's fingerprint at its place. Further than 64 versions: accepted, reported as `gap`.
6. Every file in `files` exists. On reading one: `sha`, then the box, then the path inside.

Files that no manifest names are ignored.

## Writing

One commit with the changed `d/` files, a new `manifest` and, if membership changed, `vault.json`, on top of the revision that was verified. The host's conflict check turns a lost race into `Conflict`. The commit message is always `Update`.

A key change (`revoke`, `rotate`) makes a new epoch key, wraps it for every remaining member with the keys in escrow, and writes every file again under new names, in one commit. Old epoch keys are not kept in the new `vault.json`; they are in the repo's history.

## Record field

`box(record key, ("field", path, record id, field name), pad64(JSON value))`, in place of the value.

## Inbox

HPKE ([RFC 9180](https://www.rfc-editor.org/rfc/rfc9180)) base mode, DHKEM(P-256, HKDF-SHA256), HKDF-SHA256, AES-256-GCM, `info = list("gabe1", "inbox", id)`, empty AAD:

`{ "id", "sealed": "gabi1." b64(enc (65 bytes) | ciphertext of pad(JSON value)) }`

## Git notes

Clone with `core.autocrlf=false`: digests cover exact bytes.
