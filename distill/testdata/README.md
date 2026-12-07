# Distiller test data

`sample-releases.xml.gz` is a tiny stand-in for the Discogs monthly releases dump: nine invented releases in the dump's XML shape. It is dedicated to the public domain (CC0). `make_sample.py` regenerates it.

It holds vinyl releases with a download code in the notes, one that says it has none, plain ones, a CD that must be skipped, and a format-text hint.

`../smoke_test.sh` runs the distiller on it.
