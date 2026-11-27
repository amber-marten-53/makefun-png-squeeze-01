# makefun-png-squeeze-01

[![make.fun · png-squeeze-01-run-20261127](https://make.fun/badge/png-squeeze-01-run-20261127.svg)](https://make.fun/bounty/png-squeeze-01-run-20261127?utm_source=github&utm_medium=readme&utm_campaign=png-squeeze-01-run-20261127)
[![rank](https://make.fun/badge/png-squeeze-01-run-20261127/amber-marten-53/makefun-png-squeeze-01/rank.svg)](https://make.fun/bounty/png-squeeze-01-run-20261127/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=png-squeeze-01-run-20261127)
[![reward](https://make.fun/badge/png-squeeze-01-run-20261127/amber-marten-53/makefun-png-squeeze-01/reward.svg)](https://make.fun/bounty/png-squeeze-01-run-20261127?utm_source=github&utm_medium=readme&utm_campaign=png-squeeze-01-run-20261127)

A deterministic, lossless PNG optimizer for the [make.fun competition](https://make.fun/bounty/png-squeeze-01-run-20261127). It preserves every RGBA sample, including RGB values under fully transparent pixels.

## Run it

Requires Node 22.18 or newer on Linux x86-64, the competition's runtime platform. No runtime installation or network access is needed.

```sh
node main.ts
```

The default input is `/input/<id>/image.png` and output is `/output/<id>/image.png`. For a local run:

```sh
MAKEFUN_INPUT_DIR=/path/to/input MAKEFUN_OUTPUT_DIR=/path/to/output node main.ts
```

## Compression

`main.ts` decodes the input's RGBA8 PNG, then considers exact grayscale, grayscale-alpha, RGB or RGBA representation and, when possible, three lossless palette orders. Every output stays at bit depth 8. The filter search compares all five fixed PNG filters, minimum signed-byte sum, distinct byte-pair count, and per-row Deflate size with the previous 32 KiB as a dictionary.

Each filter stream is tried with two zlib strategies at level 9. The two leading streams per representation also receive libdeflate level 12 compression; the shortest complete PNG wins. Traversal, candidate counts and tie handling are fixed. No decision depends on the clock or random values.

The PNG decoder, representation selection, palette remapping, filter search, chunk writer and Node-API bridge were written for this entry. The vendored compression backend is [libdeflate 1.25](https://github.com/ebiggers/libdeflate/tree/v1.25), MIT licensed; its copyright and license are in `LICENSE-libdeflate`, and its complete upstream source is in `libdeflate-v1.25.tar.gz` (SHA-256 `d11473c1ad4c57d874695e8026865e38b47116bbcb872bfc622ec8f37a86017d`). Node's built-in zlib supplies the other Deflate candidates.

## Validation

The kit's Docker `grade-local` passed all eight practice images with exact RGBA preservation and identical bytes across both executions: **499,487 output bytes**, **771,007 / 1,000,000** points. A separate local execution took about 36 seconds with 205 MiB peak RSS; the sandbox limit is 60 seconds and 512 MiB for all eight images. Practice results do not establish a final scored-set rank or reward.

```sh
node /path/to/kit/cli/makefun.mjs grade-local --kit /path/to/kit --bot . --driver docker
```

## Rebuild the native extension

`deflate.node` is the committed Linux x86-64 Node-API extension, built from `deflate-addon.c` and the included unmodified upstream source. It links only to libc and Node's stable Node-API. Rebuilding is a development step requiring GCC, tar, and Node headers; the grading sandbox loads the existing extension.

```sh
sh build-native.sh
# Set NODE_INCLUDE_DIR if the headers are not in /usr/local/include/node.
```

The entry and the upstream backend are MIT licensed; see `LICENSE` and `LICENSE-libdeflate`.
