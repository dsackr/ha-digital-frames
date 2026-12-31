# Test ledger

Append-only, durable record of test-suite runs against `main`. CI appends
one row per suite per push (see the "Record result in the test ledger"
step in `.github/workflows/python-tests.yaml` and `panel-tests.yaml`);
rows are committed back to this file with `[skip ci]`, so recording never
triggers more CI. Failures are recorded too — a red row is the point of
having a ledger.

Notes on reading it:
- Both test workflows are path-filtered, so a push that touches neither
  the backend nor the frontend (docs, CI) legitimately has no row.
- `Coverage` is the backend suite's overall `custom_components.digital_frames`
  percentage; the Playwright suite doesn't measure coverage.
- Rows marked `local` were recorded by hand before CI recording existed
  (or for suites run outside CI); everything after 2026-07-12 should come
  from CI.

| Date (UTC) | Commit | Suite | Result | Detail | Coverage | Source |
|---|---|---|---|---|---|---|
| 2026-07-12 | 7f34f0e | backend-pytest | pass | 253 passed | 64% | CI + local |
| 2026-07-12 | 7f34f0e | panel-playwright | pass | 132 passed | — | CI + local |
| 2026-07-12 | 4489da6 | panel-playwright | pass | 133 passed | — | CI + local |
| 2026-07-13 | 9520461 | panel-playwright | success | 133 passed | — | CI |
| 2026-07-13 | 9520461 | backend-pytest | success | 253 passed in 66.99s (0:01:06) | 64% | CI |
| 2026-07-13 | 9520461 | smoke-hapi | pass | 8/8 KPF checks vs hapi.dalesackrider.com (v0.12.87, real 13.3" frame at .117; card fields verified live) | — | local |
| 2026-07-13 | 7b545ea | panel-playwright | success | 133 passed | — | CI |
| 2026-07-13 | 6d9040b | panel-playwright | success | 134 passed | — | CI |
| 2026-07-14 | a468e13 | backend-pytest | success | 258 passed in 67.22s (0:01:07) | 64% | CI |
| 2026-07-14 | b49a3ca | panel-playwright | success | 135 passed | — | CI |
| 2026-07-14 | ed47648 | backend-pytest | success | 258 passed in 67.06s (0:01:07) | 64% | CI |
| 2026-07-14 | 4c7dbb4 | panel-playwright | success | 136 passed | — | CI |
| 2026-07-14 | 4c7dbb4 | backend-pytest | success | 260 passed in 68.79s (0:01:08) | 64% | CI |
| 2026-07-17 | 08b8c29 | backend-pytest | success | 261 passed in 68.88s (0:01:08) | 64% | CI |
| 2026-07-17 | 2ffe2f0 | backend-pytest | success | 263 passed in 68.86s (0:01:08) | 64% | CI |
| 2026-07-17 | 7c13c1a | panel-playwright | success | 136 passed | — | CI |
| 2026-07-17 | 7c13c1a | backend-pytest | success | 266 passed in 67.31s (0:01:07) | 64% | CI |
| 2026-07-17 | 51fb400 | backend-pytest | success | 266 passed in 66.81s (0:01:06) | 64% | CI |
| 2026-07-18 | aea1257 | backend-pytest | success | 267 passed in 68.54s (0:01:08) | 64% | CI |
| 2026-07-18 | 057393b | backend-pytest | success | 267 passed in 68.07s (0:01:08) | 64% | CI |
| 2026-07-19 | ddef7f0 | backend-pytest | success | 282 passed in 47.52s | 64% | CI |
| 2026-07-19 | 71ceb67 | backend-pytest | success | 285 passed in 67.80s (0:01:07) | 64% | CI |
| 2026-07-19 | aa7f2e0 | backend-pytest | success | 292 passed in 67.46s (0:01:07) | 64% | CI |
| 2026-07-19 | d32cbda | panel-playwright | success | 136 passed | — | CI |
| 2026-07-19 | 14b227a | panel-playwright | success | 136 passed | — | CI |
| 2026-07-19 | 14b227a | backend-pytest | success | 295 passed in 72.67s (0:01:12) | 62% | CI |
| 2026-07-19 | 02a3799 | panel-playwright | success | 137 passed | — | CI |
| 2026-07-19 | 22c6011 | backend-pytest | success | 298 passed in 72.10s (0:01:12) | 62% | CI |
| 2026-07-19 | 65dd95f | backend-pytest | success | 302 passed in 70.97s (0:01:10) | 61% | CI |
| 2026-07-19 | 2836ca7 | backend-pytest | success | 308 passed in 57.51s | 62% | CI |
| 2026-07-19 | 59e5ef0 | backend-pytest | success | 309 passed in 48.15s | 62% | CI |
| 2026-07-19 | 50db356 | backend-pytest | success | 311 passed in 71.31s (0:01:11) | 62% | CI |
| 2026-07-19 | 5ffd32d | backend-pytest | failure | 3 failed, 311 passed in 71.86s (0:01:11) | 62% | CI |
| 2026-07-19 | 595c090 | panel-playwright | success | 137 passed | — | CI |
| 2026-07-19 | 595c090 | backend-pytest | failure | 3 failed, 313 passed in 73.64s (0:01:13) | 61% | CI |
| 2026-07-19 | 7fb9599 | backend-pytest | failure | 3 failed, 317 passed in 71.69s (0:01:11) | 62% | CI |
| 2026-07-19 | 8a6d09d | backend-pytest | success | 320 passed in 72.38s (0:01:12) | 62% | CI |
| 2026-07-19 | 5641d60 | backend-pytest | success | 326 passed in 70.75s (0:01:10) | 61% | CI |
| 2026-07-19 | cc4909d | panel-playwright | success | 137 passed | — | CI |
| 2026-07-19 | cc4909d | backend-pytest | success | 328 passed in 72.53s (0:01:12) | 61% | CI |
| 2026-07-19 | 2ac25ab | backend-pytest | success | 329 passed in 73.20s (0:01:13) | 62% | CI |
| 2026-07-19 | b85803b | panel-playwright | success | 141 passed | — | CI |
| 2026-07-19 | b85803b | backend-pytest | success | 339 passed in 72.02s (0:01:12) | 62% | CI |
| 2026-07-19 | 0907f9d | panel-playwright | success | 141 passed | — | CI |
| 2026-07-19 | 0907f9d | backend-pytest | success | 342 passed in 71.85s (0:01:11) | 62% | CI |
| 2026-07-19 | 5d49b3d | panel-playwright | success | 141 passed | — | CI |
| 2026-07-19 | 5d49b3d | backend-pytest | success | 344 passed in 74.25s (0:01:14) | 62% | CI |
| 2026-07-19 | 3686ab2 | backend-pytest | success | 345 passed in 59.60s | 62% | CI |
| 2026-07-19 | 72ee985 | backend-pytest | success | 348 passed in 74.94s (0:01:14) | 62% | CI |
| 2026-07-19 | e2edd47 | panel-playwright | success | 141 passed | — | CI |
| 2026-07-19 | e2edd47 | backend-pytest | success | 348 passed in 72.98s (0:01:12) | 62% | CI |
| 2026-07-20 | b7aad44 | panel-playwright | success | 141 passed | — | CI |
| 2026-07-20 | b7aad44 | backend-pytest | success | 363 passed in 74.03s (0:01:14) | 63% | CI |
| 2026-07-20 | b3c9daf | panel-playwright | success | 141 passed | — | CI |
| 2026-07-20 | b3c9daf | backend-pytest | success | 366 passed in 77.58s (0:01:17) | 62% | CI |
| 2026-07-20 | 136d13e | panel-playwright | success | 132 passed | — | CI |
| 2026-07-20 | 136d13e | backend-pytest | success | 366 passed in 74.00s (0:01:13) | 64% | CI |
| 2026-07-20 | 6318eb0 | panel-playwright | success | 132 passed | — | CI |
| 2026-07-20 | 6318eb0 | backend-pytest | success | 369 passed in 75.60s (0:01:15) | 64% | CI |
| 2026-07-20 | 172e104 | backend-pytest | success | 370 passed in 77.45s (0:01:17) | 64% | CI |
| 2026-07-20 | 63948d0 | panel-playwright | success | 132 passed | — | CI |
| 2026-07-20 | b97e382 | panel-playwright | success | 132 passed | — | CI |
| 2026-07-20 | 63948d0 | backend-pytest | success | 371 passed in 75.97s (0:01:15) | 64% | CI |
| 2026-07-21 | 4a58d08 | panel-playwright | success | 140 passed | — | CI |
| 2026-07-21 | 4a58d08 | backend-pytest | success | 403 passed in 78.05s (0:01:18) | 64% | CI |
| 2026-07-24 | b7ed014 | panel-playwright | success | 151 passed | — | CI |
| 2026-07-24 | b7ed014 | backend-pytest | success | 471 passed in 80.30s (0:01:20) | 66% | CI |
| 2026-07-25 | 6521e0a | panel-playwright | success | 151 passed | — | CI |
| 2026-07-25 | 6521e0a | backend-pytest | success | 472 passed in 81.86s (0:01:21) | 66% | CI |
| 2026-07-25 | e8d8a71 | panel-playwright | failure | 7 failed 150 passed | — | CI |
| 2026-07-25 | e8d8a71 | backend-pytest | success | 476 passed in 81.88s (0:01:21) | 66% | CI |
| 2026-07-25 | a75323d | panel-playwright | success | 157 passed | — | CI |
| 2026-07-26 | 5790bea | panel-playwright | success | 158 passed | — | CI |
| 2026-07-26 | 9a6417c | panel-playwright | success | 158 passed | — | CI |
| 2026-07-26 | 9a6417c | backend-pytest | success | 475 passed in 64.09s (0:01:04) | 66% | CI |
| 2026-07-26 | 56e89ab | panel-playwright | success | 158 passed | — | CI |
| 2026-07-26 | 56e89ab | backend-pytest | success | 475 passed in 83.31s (0:01:23) | 66% | CI |
| 2026-07-27 | b464fc4 | panel-playwright | failure | 2 failed 156 passed | — | CI |
| 2026-07-27 | 60f6213 | panel-playwright | failure | 2 failed 156 passed | — | CI |
| 2026-07-27 | 60f6213 | backend-pytest | success | 475 passed in 82.47s (0:01:22) | 66% | CI |
| 2026-07-28 | 19f86b4 | panel-playwright | failure | 2 failed 156 passed | — | CI |
| 2026-07-28 | 19f86b4 | backend-pytest | success | 475 passed in 85.21s (0:01:25) | 66% | CI |
| 2026-07-28 | a00f183 | backend-pytest | failure | 476 passed, 29 errors in 85.44s (0:01:25) | 66% | CI |
| 2026-07-28 | 28123b7 | backend-pytest | failure | 476 passed, 29 errors in 66.22s (0:01:06) | 66% | CI |
| 2026-07-28 | 0a40eac | backend-pytest | failure | 1 failed, 479 passed, 29 errors in 88.24s (0:01:28) | 66% | CI |
| 2026-07-28 | e995822 | backend-pytest | failure | 1 failed, 479 passed, 29 errors in 87.85s (0:01:27) | 66% | CI |
| 2026-07-28 | 47ffe3b | backend-pytest | failure | 1 failed, 479 passed, 29 errors in 87.27s (0:01:27) | 66% | CI |
| 2026-07-28 | d4b4c46 | panel-playwright | failure | 2 failed 156 passed | — | CI |
| 2026-07-28 | d4b4c46 | backend-pytest | success | 488 passed in 85.62s (0:01:25) | 64% | CI |
| 2026-07-28 | 917e26b | panel-playwright | failure | 2 failed 156 passed | — | CI |
| 2026-07-28 | 60c587f | backend-pytest | success | 489 passed in 81.84s (0:01:21) | 65% | CI |
| 2026-07-28 | a746068 | panel-playwright | failure | 2 failed 156 passed | — | CI |
| 2026-07-28 | 4ee8d77 | backend-pytest | success | 495 passed in 82.80s (0:01:22) | 66% | CI |
| 2026-07-28 | 8f6ac18 | panel-playwright | failure | 2 failed 157 passed | — | CI |
| 2026-07-28 | 8f6ac18 | backend-pytest | success | 498 passed in 68.11s (0:01:08) | 66% | CI |
| 2026-07-28 | 3d68b69 | backend-pytest | success | 499 passed in 78.27s (0:01:18) | 66% | CI |
| 2026-07-28 | 2ee40b0 | panel-playwright | failure | 2 failed 159 passed | — | CI |
| 2026-07-28 | 2ee40b0 | backend-pytest | success | 503 passed in 84.36s (0:01:24) | 66% | CI |
| 2026-07-29 | df139a4 | panel-playwright | failure | 2 failed 160 passed | — | CI |
| 2026-07-29 | df139a4 | backend-pytest | success | 504 passed in 82.40s (0:01:22) | 66% | CI |
| 2026-07-29 | 02a7cbd | panel-playwright | failure | 2 failed 163 passed | — | CI |
| 2026-07-29 | 02a7cbd | backend-pytest | success | 508 passed in 85.62s (0:01:25) | 66% | CI |
| 2026-07-29 | 22c732f | backend-pytest | success | 508 passed in 86.63s (0:01:26) | 66% | CI |
| 2026-07-29 | 0b8ea5b | backend-pytest | success | 508 passed in 85.81s (0:01:25) | 66% | CI |
| 2026-07-29 | d22821a | backend-pytest | success | 508 passed in 84.20s (0:01:24) | 66% | CI |
| 2026-07-29 | 38940d1 | panel-playwright | failure | 2 failed 163 passed | — | CI |
| 2026-07-29 | 38940d1 | backend-pytest | success | 517 passed in 84.32s (0:01:24) | 67% | CI |
| 2026-07-30 | 994e1a0 | panel-playwright | failure | 2 failed 165 passed | — | CI |
| 2026-07-30 | 994e1a0 | backend-pytest | success | 517 passed in 87.10s (0:01:27) | 67% | CI |
| 2026-07-30 | 8faffb1 | backend-pytest | failure | 518 passed, 2 errors in 88.63s (0:01:28) | 67% | CI |
| 2026-07-30 | 6d44f47 | panel-playwright | failure | 2 failed 165 passed | — | CI |
| 2026-07-30 | 6d44f47 | backend-pytest | failure | 518 passed, 2 errors in 88.36s (0:01:28) | 67% | CI |
| 2026-07-30 | dce693c | panel-playwright | failure | 2 failed 165 passed | — | CI |
| 2026-07-30 | dce693c | backend-pytest | failure | 520 passed, 2 errors in 88.08s (0:01:28) | 67% | CI |
| 2026-07-30 | 2a4904e | panel-playwright | failure | 2 failed 165 passed | — | CI |
| 2026-07-30 | 2a4904e | backend-pytest | failure | 521 passed, 2 errors in 87.24s (0:01:27) | 67% | CI |
| 2026-07-30 | fb65c98 | panel-playwright | failure | 2 failed 166 passed | — | CI |
| 2026-07-30 | fb65c98 | backend-pytest | failure | 522 passed, 2 errors in 86.65s (0:01:26) | 67% | CI |
| 2026-07-30 | 9679ec5 | backend-pytest | failure | 1 failed, 523 passed, 2 errors in 97.67s (0:01:37) | 67% | CI |
| 2026-07-30 | 24367e1 | backend-pytest | failure | 1 failed, 526 passed, 2 errors in 3660.68s (1:01:00) | 67% | CI |
| 2026-07-30 | 825cb1d | backend-pytest | failure | 1 failed, 527 passed, 2 errors in 1373.27s (0:22:53) | 67% | CI |
| 2026-07-30 | 83c905d | backend-pytest | failure | 2 failed, 527 passed, 2 errors in 1767.16s (0:29:27) | 67% | CI |
| 2026-07-30 | 6d17f95 | backend-pytest | failure | 2 failed, 531 passed, 3 errors in 1810.38s (0:30:10) | 67% | CI |
| 2026-07-30 | 185c654 | backend-pytest | failure | 527 passed, 3 errors in 90.04s (0:01:30) | 67% | CI |
| 2026-08-01 | 5b7b1da | panel-playwright | failure | 2 failed 170 passed | — | CI |
| 2026-08-01 | 5b7b1da | backend-pytest | failure | 532 passed, 3 errors in 90.45s (0:01:30) | 67% | CI |
| 2026-08-03 | 8b8e873 | panel-playwright | success | 172 passed | — | CI |
| 2026-08-03 | 8b8e873 | backend-pytest | failure | 532 passed, 1 error in 88.59s (0:01:28) | 67% | CI |
| 2026-08-03 | 964d47e | panel-playwright | success | 172 passed | — | CI |
| 2026-08-03 | 964d47e | backend-pytest | failure | 539 passed, 1 error in 88.98s (0:01:28) | 63% | CI |
| 2026-08-03 | f0d04c1 | panel-playwright | success | 172 passed | — | CI |
| 2026-08-03 | f0d04c1 | backend-pytest | failure | 539 passed, 1 error in 79.64s (0:01:19) | 63% | CI |
| 2026-08-04 | b545745 | backend-pytest | failure | 541 passed, 1 error in 92.03s (0:01:32) | 63% | CI |
| 2026-08-04 | f1d6328 | backend-pytest | failure | 542 passed, 1 error in 95.41s (0:01:35) | 63% | CI |
| 2026-08-04 | eb5ca32 | backend-pytest | failure | 543 passed, 1 error in 93.28s (0:01:33) | 63% | CI |
| 2026-08-04 | e86c10d | backend-pytest | failure | 543 passed, 1 error in 92.81s (0:01:32) | 63% | CI |
| 2026-08-04 | c65148e | backend-pytest | failure | 543 passed, 1 error in 86.81s (0:01:26) | 63% | CI |
| 2026-08-04 | 11ff2b1 | backend-pytest | failure | 543 passed, 1 error in 93.17s (0:01:33) | 63% | CI |
| 2026-08-04 | d63ed25 | backend-pytest | failure | 543 passed, 1 error in 94.58s (0:01:34) | 64% | CI |
| 2026-08-04 | 07beb8e | backend-pytest | failure | 543 passed, 1 error in 92.94s (0:01:32) | 64% | CI |
| 2026-08-04 | 7662457 | backend-pytest | failure | 543 passed, 1 error in 95.58s (0:01:35) | 63% | CI |
| 2026-08-04 | 2c3c42e | backend-pytest | success | 549 passed in 27.52s | local | local |
| 2026-08-04 | 2c3c42e | verify-packing | success | 33 checks, 0 failures (incl. 31.5 banded layout); on-glass photo verified on physical 31.5 panel | n/a | local |
| 2026-08-05 | 9a17f78 | panel-playwright | success | 172 passed | — | CI |
| 2026-08-05 | 9a17f78 | backend-pytest | failure | 2 failed, 547 passed, 1 error in 150.51s (0:02:30) | 63% | CI |
| 2026-08-05 | 100ac8c | panel-playwright | success | 172 passed | — | CI |
| 2026-08-05 | 100ac8c | backend-pytest | failure | 2 failed, 547 passed, 1 error in 154.45s (0:02:34) | 63% | CI |
| 2026-08-05 | 9745e60 | backend-pytest | failure | 2 failed, 548 passed, 1 error in 152.36s (0:02:32) | 63% | CI |
| 2026-08-05 | ab06d8f | backend-pytest | failure | 2 failed, 548 passed, 1 error in 93.90s (0:01:33) | 63% | CI |
| 2026-08-06 | b9055e9 | backend-pytest | failure | 2 failed, 548 passed, 1 error in 152.18s (0:02:32) | 63% | CI |
| 2026-08-06 | e1f705c | panel-playwright | success | 172 passed | — | CI |
| 2026-08-06 | e1f705c | backend-pytest | failure | 2 failed, 548 passed, 1 error in 155.92s (0:02:35) | 63% | CI |
| 2026-08-08 | fdb49ab | panel-playwright | failure | 1 failed 174 passed | — | CI |
| 2026-08-08 | fdb49ab | backend-pytest | failure | 557 passed, 1 error in 156.41s (0:02:36) | 64% | CI |
| 2026-08-08 | 1e431df | panel-playwright | success | 177 passed | — | CI |
| 2026-08-08 | 1e431df | backend-pytest | failure | 560 passed, 1 error in 151.44s (0:02:31) | 64% | CI |
| 2026-08-10 | ad1d283 | panel-playwright | success | 174 passed | — | CI |
| 2026-08-10 | ad1d283 | backend-pytest | failure | 567 passed, 1 error in 137.51s (0:02:17) | 64% | CI |
| 2026-08-10 | e53853d | panel-playwright | success | 174 passed | — | CI |
| 2026-08-10 | e53853d | backend-pytest | failure | 585 passed, 1 error in 232.19s (0:03:52) | 64% | CI |
| 2026-08-10 | 4cb2c84 | panel-playwright | success | 179 passed | — | CI |
| 2026-08-10 | 4cb2c84 | backend-pytest | failure | 1 failed, 593 passed, 1 error in 230.65s (0:03:50) | 64% | CI |
| 2026-08-10 | ea05344 | panel-playwright | success | 179 passed | — | CI |
| 2026-08-10 | ea05344 | backend-pytest | failure | 596 passed, 1 error in 229.82s (0:03:49) | 64% | CI |
| 2026-08-10 | ad1d3ff | panel-playwright | success | 179 passed | — | CI |
| 2026-08-10 | ad1d3ff | backend-pytest | failure | 596 passed, 1 error in 148.96s (0:02:28) | 64% | CI |
| 2026-08-10 | 5e8b683 | panel-playwright | success | 182 passed | — | CI |
| 2026-08-10 | 5e8b683 | backend-pytest | failure | 1 failed, 597 passed, 1 error in 235.80s (0:03:55) | 64% | CI |
| 2026-08-10 | c970985 | panel-playwright | success | 183 passed | — | CI |
| 2026-08-10 | 359aa84 | panel-playwright | success | 183 passed | — | CI |
| 2026-08-10 | 359aa84 | backend-pytest | failure | 599 passed, 1 error in 231.29s (0:03:51) | 64% | CI |
| 2026-08-10 | b1ac37c | panel-playwright | success | 180 passed | — | CI |
| 2026-08-10 | b1ac37c | backend-pytest | failure | 598 passed, 1 error in 235.18s (0:03:55) | 64% | CI |
| 2026-08-10 | 1dd7f8b | panel-playwright | success | 181 passed | — | CI |
| 2026-08-10 | 1dd7f8b | backend-pytest | failure | 604 passed, 1 error in 236.38s (0:03:56) | 64% | CI |
| 2026-08-11 | 23a69af | panel-playwright | success | 182 passed | — | CI |
| 2026-08-11 | fa4f13a | panel-playwright | success | 183 passed | — | CI |
| 2026-08-11 | fa4f13a | backend-pytest | failure | 1 failed, 610 passed, 1 error in 178.81s (0:02:58) | 65% | CI |
| 2026-08-11 | b9559d6 | panel-playwright | success | 184 passed | — | CI |
| 2026-08-12 | 9de6046 | backend-pytest | success | 611 passed in 237.55s (0:03:57) | 65% | CI |
| 2026-08-12 | 8629012 | backend-pytest | success | 613 passed in 239.37s (0:03:59) | 65% | CI |
| 2026-08-13 | c38b6ff | panel-playwright | success | 191 passed | — | CI |
| 2026-08-13 | c38b6ff | backend-pytest | success | 616 passed in 680.56s (0:11:20) | 65% | CI |
| 2026-08-14 | 87dc6af | panel-playwright | success | 192 passed | — | CI |
| 2026-08-15 | 9dd5cd1 | panel-playwright | success | 192 passed | — | CI |
| 2026-08-15 | 32d9f96 | panel-playwright | success | 192 passed | — | CI |
| 2026-08-17 | 29ac096 | panel-playwright | success | 192 passed | — | CI |
| 2026-08-17 | 29ac096 | backend-pytest | success | 633 passed in 538.23s (0:08:58) | 65% | CI |
| 2026-10-10 | 70b3785 | backend-pytest | success | 639 passed in 380.84s (0:06:20) | 65% | CI |
| 2026-10-10 | 48d6d25 | backend-pytest | failure | 1 failed, 643 passed in 671.53s (0:11:11) | 65% | CI |
| 2026-10-10 | e3d70a5 | backend-pytest | failure | 2 failed, 644 passed in 658.74s (0:10:58) | 65% | CI |
| 2026-10-10 | 729dea9 | backend-pytest | failure | 1 failed, 645 passed in 675.22s (0:11:15) | 65% | CI |
| 2026-10-10 | 0574130 | backend-pytest | success | 647 passed, 1 warning in 541.45s (0:09:01) | 65% | CI |
| 2026-10-11 | be8c1a4 | backend-pytest | success | 647 passed, 1 warning in 694.00s (0:11:33) | 65% | CI |
| 2026-10-11 | 31a2803 | backend-pytest | success | 647 passed, 1 warning in 674.65s (0:11:14) | 65% | CI |
| 2026-10-11 | 2c54c94 | backend-pytest | failure | 2 failed, 647 passed in 593.07s (0:09:53) | 65% | CI |
| 2026-10-11 | bc8bec9 | backend-pytest | failure | 1 failed, 648 passed, 1 warning in 366.63s (0:06:06) | 65% | CI |
| 2026-10-11 | e8c803a | backend-pytest | failure | 1 failed, 648 passed, 1 warning in 651.90s (0:10:51) | 65% | CI |
| 2026-10-11 | 515cd3f | backend-pytest | success | 649 passed, 1 warning in 690.76s (0:11:30) | 65% | CI |
| 2026-10-24 | cf2a7bf | backend-pytest | success | 651 passed, 2 warnings in 678.34s (0:11:18) | 65% | CI |
| 2026-10-24 | 3a9471a | backend-pytest | success | 655 passed, 2 warnings in 589.17s (0:09:49) | 65% | CI |
| 2026-10-24 | 9d18bab | backend-pytest | success | 656 passed, 2 warnings in 399.17s (0:06:39) | 65% | CI |
| 2026-10-25 | ab46ade | backend-pytest | success | 658 passed, 2 warnings in 689.84s (0:11:29) | 65% | CI |
| 2026-11-26 | 9102d15 | panel-playwright | success | 199 passed | — | CI |
| 2026-11-26 | 9102d15 | backend-pytest | success | 671 passed, 2 warnings in 389.97s (0:06:29) | 66% | CI |
| 2026-12-14 | 1caa955 | panel-playwright | success | 203 passed | — | CI |
| 2026-12-14 | 1caa955 | backend-pytest | success | 709 passed, 2 warnings in 119.81s (0:01:59) | 67% | CI |
| 2026-12-14 | e129571 | panel-playwright | success | 203 passed | — | CI |
| 2026-12-14 | e129571 | backend-pytest | success | 746 passed, 2 warnings in 209.41s (0:03:29) | 67% | CI |
| 2026-12-19 | f0b52e6 | backend-pytest | success | 748 passed, 2 warnings in 174.57s (0:02:54) | 67% | CI |
| 2026-12-21 | 791579f | panel-playwright | success | 203 passed | — | CI |
| 2026-12-21 | 791579f | backend-pytest | success | 753 passed, 2 warnings in 119.70s (0:01:59) | 68% | CI |
| 2026-12-21 | 9995d57 | backend-pytest | success | 753 passed, 2 warnings in 162.80s (0:02:42) | 68% | CI |
| 2026-12-21 | 3f822a0 | backend-pytest | success | 753 passed, 2 warnings in 134.14s (0:02:14) | 68% | CI |
| 2026-12-21 | dadd1cd | backend-pytest | success | 753 passed, 2 warnings in 161.39s (0:02:41) | 68% | CI |
| 2026-12-21 | 12c53b3 | panel-playwright | success | 203 passed | — | CI |
| 2026-12-21 | 12c53b3 | backend-pytest | success | 768 passed, 2 warnings in 165.32s (0:02:45) | 68% | CI |
| 2026-12-21 | 5911a27 | backend-pytest | success | 769 passed, 2 warnings in 212.71s (0:03:32) | 68% | CI |
| 2026-12-21 | b047077 | backend-pytest | success | 769 passed, 2 warnings in 163.12s (0:02:43) | 68% | CI |
| 2026-12-22 | d7bc065 | backend-pytest | success | 769 passed, 2 warnings in 163.66s (0:02:43) | 68% | CI |
| 2026-12-27 | edcfe13 | panel-playwright | success | 203 passed | — | CI |
| 2026-12-27 | edcfe13 | backend-pytest | success | 794 passed, 2 warnings in 188.53s (0:03:08) | 68% | CI |
