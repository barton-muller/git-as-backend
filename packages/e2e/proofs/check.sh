#!/bin/sh
# Runs every scenario and compares with the results stated in its header. Needs ProVerif 2.05 on the PATH, or in $PROVERIF.
cd "$(dirname "$0")" || exit 1
status=0
for f in *.pv; do
  want=$(sed -n 's/.*Expected: \(.*\) \*).*/\1/p' "$f")
  got=$("${PROVERIF:-proverif}" -lib vault.pvl "$f" | sed -n 's/^RESULT.* \(is\|cannot be\) \([a-z]*\)\.*$/\2/p' | tr '\n' ' ' | sed 's/ $//')
  if [ -n "$got" ] && [ "$want" = "$got" ]; then echo "ok   $f: $got"; else echo "FAIL $f: expected '$want', got '$got'"; status=1; fi
done
exit $status
