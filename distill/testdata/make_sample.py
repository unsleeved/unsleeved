#!/usr/bin/env python3
"""Writes sample-releases.xml.gz, a tiny stand-in for the Discogs monthly releases dump.

The records are invented (ids from 9000001 up, made-up artists and labels) but use the dump's XML shape and
note wording like the real ones. Released under CC0 so it can sit in the repo. Run it again to regenerate.
"""
import gzip
import pathlib
from xml.sax.saxutils import escape, quoteattr

# id, artist, title, label id, label, year, format name, format text, notes
RELEASES = [
    (9000001, "Example Band", "First Light", 9100, "Sample Records", 2014, "Vinyl", "",
     "Gatefold sleeve. Includes download card with code for the full album."),
    (9000002, "Example Band", "Second Wind", 9100, "Sample Records", 2014, "Vinyl", "",
     "Includes a download code for a digital copy of the album.\nRedeem the download code at https://www.example.com/redeem."),
    (9000003, "Test Pilot", "Low Orbit", 9101, "Fixture Audio", 2019, "Vinyl", "",
     "Includes MP3 download coupon. Codes can be redeemed at [url=http://www.example.com/download]example.com/download[/url] until 31/12/2020."),
    (9000004, "Test Pilot", "High Orbit", 9101, "Fixture Audio", 2019, "Vinyl", "",
     "Hype sticker on shrinkwrap. Bandcamp download code included on the sticker."),
    (9000005, "The Samples", "Plain Pressing", 9100, "Sample Records", 2014, "Vinyl", "",
     "Pressed at a plant in the Netherlands. Printed inner sleeve."),
    (9000006, "The Samples", "Mentions It, Has None", 9102, "Dummy Discs", 2016, "Vinyl", "",
     "This version does not include a download code."),
    (9000007, "Mock Choir", "Quiet Room", 9102, "Dummy Discs", 2010, "Vinyl", "",
     "Barcode printed on back. Comes with a postcard."),
    (9000008, "Mock Choir", "Loud Room", 9102, "Dummy Discs", 2010, "CD", "",
     "Includes download card with code."),  # not vinyl: stage 1 must skip it
    (9000009, "Stand-In", "Free With Purchase", 9103, "Placeholder Music", 2021, "Vinyl", "Black vinyl, digital download included", ""),
]


def release(r):
    rid, artist, title, lid, label, year, fmt, ftext, notes = r
    return f"""  <release id="{rid}" status="Accepted">
    <artists><artist><id>{rid}</id><name>{escape(artist)}</name></artist></artists>
    <title>{escape(title)}</title>
    <labels><label name={quoteattr(label)} catno="CAT-{rid % 1000}" id="{lid}"/></labels>
    <formats><format name={quoteattr(fmt)} qty="1" text={quoteattr(ftext)}><descriptions><description>LP</description></descriptions></format></formats>
    <country>Netherlands</country>
    <released>{year}-05-01</released>
    <notes>{escape(notes)}</notes>
    <master_id is_main_release="true">{rid + 1000000}</master_id>
  </release>"""


xml = '<?xml version="1.0" encoding="UTF-8"?>\n<releases>\n' + "\n".join(release(r) for r in RELEASES) + "\n</releases>\n"
out = pathlib.Path(__file__).with_name("sample-releases.xml.gz")
with open(out, "wb") as f, gzip.GzipFile(fileobj=f, mode="wb", mtime=0) as z:  # mtime 0: same bytes every run
    z.write(xml.encode())
print("wrote", out, out.stat().st_size, "bytes")
