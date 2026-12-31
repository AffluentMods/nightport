"""Offline checks for the published weekly recurrence example."""
import json
import unittest
from pathlib import Path
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

def readings(local, zone):
    if local.tzinfo is not None:
        raise ValueError("expected a local clock reading")
    candidates = {local.replace(tzinfo=zone, fold=f).astimezone(timezone.utc)
                  for f in (0, 1)}
    return sorted(t for t in candidates
                  if t.astimezone(zone).replace(tzinfo=None) == local)

def weekly(start, tzid, count, excluded=()):
    if not 1 <= count <= 52:
        raise ValueError("expected 1 to 52 starts")
    zone = ZoneInfo(tzid)
    remaining = count
    for week in range(104):
        key = start + timedelta(weeks=week)
        options = readings(key, zone)
        if not options:
            if week == 0:
                raise ValueError("choose a valid first start")
            continue
        remaining -= 1
        if key not in excluded:
            yield key, options[0]
        if remaining == 0:
            return
    raise ValueError("expansion limit reached")


class Meetings(unittest.TestCase):
    def test_published_logic_matches(self):
        pack = Path(__file__).resolve().parents[4] / "electron/knowledge/packs/recurring-meetings.json"
        body = json.loads(pack.read_text(encoding="utf8"))[0]["body"]
        source = Path(__file__).read_text(encoding="utf8")
        example = body.split(chr(96)*3+"python\n")[1].split("for key, instant")[0]
        self.assertIn(example.strip(), source)

    def test_guest_clocks(self):
        times = list(weekly(datetime(2026, 3, 2, 9), "America/New_York", 5))
        self.assertEqual([k.day for k, _ in times], [2, 9, 16, 23, 30])
        for tzid, expected in [
            ("UTC", ["14:00"] + ["13:00"]*4),
            ("Europe/London", ["14:00"] + ["13:00"]*3 + ["14:00"]),
            ("Asia/Kathmandu", ["19:45"] + ["18:45"]*4),
        ]:
            self.assertEqual([t.astimezone(ZoneInfo(tzid)).strftime("%H:%M")
                              for _, t in times], expected)

    def test_gap_and_exclusion(self):
        start = datetime(2026, 3, 1, 2, 30)
        zone = "America/New_York"
        with self.assertRaises(ValueError):
            list(weekly(start.replace(day=8), zone, 3))
        self.assertEqual([k.day for k, _ in weekly(start, zone, 3)], [1, 15, 22])
        self.assertEqual([k.day for k, _ in weekly(start, zone, 3, [start.replace(day=15)])], [1, 22])

    def test_fold(self):
        key = datetime(2026, 11, 1, 1, 30)
        zone = "America/New_York"
        choices = readings(key, ZoneInfo(zone))
        self.assertEqual(choices, [datetime(2026, 11, 1, h, 30, tzinfo=timezone.utc) for h in (5, 6)])
        self.assertEqual(list(weekly(key, zone, 1)), [(key, choices[0])])

    def test_partial_hour(self):
        zone = ZoneInfo("Australia/Lord_Howe")
        first, last = readings(datetime(2026, 4, 5, 1, 45), zone)
        self.assertEqual(last-first, timedelta(minutes=30))
        self.assertEqual(readings(datetime(2026, 10, 4, 2, 15), zone), [])


if __name__ == "__main__":
    unittest.main()
