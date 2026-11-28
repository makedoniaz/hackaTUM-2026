"""Holidays, profile birthdays, and start-of-session date notifications."""
from __future__ import annotations

import re
from datetime import date

NOTIFICATION_TTL_MS = 10_000

# Fixed calendar holidays: (month, day, slug, name, message)
_FIXED_HOLIDAYS: tuple[tuple[int, int, str, str, str], ...] = (
    (1, 1, "new-year", "New Year's Day", "Today is New Year's Day! Happy New Year!"),
    (2, 14, "valentines-day", "Valentine's Day", "Today is Valentine's Day!"),
    (3, 8, "womens-day", "International Women's Day", "Today is International Women's Day!"),
    (5, 1, "may-day", "May Day", "Today is May Day!"),
    (10, 3, "german-unity-day", "German Unity Day", "Today is German Unity Day!"),
    (10, 31, "halloween", "Halloween", "Today is Halloween!"),
    (12, 6, "st-nicholas", "St. Nicholas Day", "Today is St. Nicholas Day!"),
    (12, 24, "christmas-eve", "Christmas Eve", "Today is Christmas Eve!"),
    (12, 25, "christmas", "Christmas", "Today is Christmas!"),
    (12, 26, "second-christmas", "Second Day of Christmas", "Today is the Second Day of Christmas!"),
    (12, 31, "new-years-eve", "New Year's Eve", "Today is New Year's Eve!"),
)

_MALE_REL = frozenset({
    "son", "grandson", "brother", "father", "dad", "husband", "uncle", "nephew",
    "boyfriend", "grandfather", "grandpa", "brother-in-law", "son-in-law",
})
_FEMALE_REL = frozenset({
    "daughter", "granddaughter", "sister", "mother", "mom", "mum", "wife", "aunt",
    "niece", "girlfriend", "grandmother", "grandma", "sister-in-law", "daughter-in-law",
})

_YYYY_MM_DD = re.compile(r"^(\d{4})-(\d{2})-(\d{2})$")
_MM_DD = re.compile(r"^(\d{2})-(\d{2})$")


def _easter_sunday(year: int) -> date:
    """Anonymous Gregorian algorithm for Easter Sunday."""
    a = year % 19
    b, c = divmod(year, 100)
    d, e = divmod(b, 4)
    f = (b + 8) // 25
    g = (b - f + 1) // 3
    h = (19 * a + b - d - g + 15) % 30
    i, k = divmod(c, 4)
    l = (32 + 2 * e + 2 * i - h - k) % 7
    m = (a + 11 * h + 22 * l) // 451
    month, day = divmod(h + l - 7 * m + 114, 31)
    return date(year, month, day + 1)


def holidays_for_year(year: int) -> list[dict]:
    items = [
        {
            "slug": slug,
            "name": name,
            "date": f"{year:04d}-{month:02d}-{day:02d}",
            "month": month,
            "day": day,
            "message": message,
        }
        for month, day, slug, name, message in _FIXED_HOLIDAYS
    ]
    easter = _easter_sunday(year)
    items.append({
        "slug": "easter",
        "name": "Easter Sunday",
        "date": easter.isoformat(),
        "month": easter.month,
        "day": easter.day,
        "message": "Today is Easter Sunday! Happy Easter!",
    })
    items.sort(key=lambda h: (h["month"], h["day"], h["slug"]))
    return items


def normalize_birthday(raw: str | None) -> str | None:
    """Validate and normalize YYYY-MM-DD or MM-DD. Empty/None -> None."""
    if raw is None:
        return None
    s = raw.strip()
    if not s:
        return None
    m = _YYYY_MM_DD.match(s)
    if m:
        y, mo, d = int(m.group(1)), int(m.group(2)), int(m.group(3))
        date(y, mo, d)  # raises ValueError if invalid
        return f"{y:04d}-{mo:02d}-{d:02d}"
    m = _MM_DD.match(s)
    if m:
        mo, d = int(m.group(1)), int(m.group(2))
        date(2000, mo, d)  # leap year 2000 allows 02-29
        return f"{mo:02d}-{d:02d}"
    raise ValueError("birthday must be YYYY-MM-DD or MM-DD")


def parse_month_day(birthday: str | None) -> tuple[int, int] | None:
    if not birthday:
        return None
    m = _YYYY_MM_DD.match(birthday)
    if m:
        return int(m.group(2)), int(m.group(3))
    m = _MM_DD.match(birthday)
    if m:
        return int(m.group(1)), int(m.group(2))
    return None


def _pronoun_for(relationship: str | None) -> str:
    tokens = set(re.findall(r"[a-z-]+", (relationship or "").lower()))
    if tokens & _MALE_REL:
        return "him"
    if tokens & _FEMALE_REL:
        return "her"
    return "them"


def birthday_message(name: str, relationship: str | None = None) -> str:
    return f"{name} has a birthday! Don't forget to congratulate {_pronoun_for(relationship)}"


def birthday_notifications_by_profile(conn, today: date) -> dict[str, dict]:
    """Return {profile_id: notification} for non-SELF profiles whose birthday is `today`."""
    out: dict[str, dict] = {}
    rows = conn.execute(
        "SELECT id, name, relationship, birthday FROM profiles"
        " WHERE is_self = 0 AND birthday IS NOT NULL ORDER BY name, id"
    ).fetchall()
    for row in rows:
        md = parse_month_day(row["birthday"])
        if md == (today.month, today.day):
            out[row["id"]] = {
                "id": f"birthday:{row['id']}",
                "kind": "birthday",
                "title": f"{row['name']}'s Birthday",
                "message": birthday_message(row["name"], row["relationship"]),
                "expires_in_ms": NOTIFICATION_TTL_MS,
            }
    return out


def holiday_notifications_for_date(today: date) -> list[dict]:
    """Return holiday notifications matching `today`."""
    return [
        {
            "id": f"holiday:{h['slug']}",
            "kind": "holiday",
            "title": h["name"],
            "message": h["message"],
            "expires_in_ms": NOTIFICATION_TTL_MS,
        }
        for h in holidays_for_year(today.year)
        if (h["month"], h["day"]) == (today.month, today.day)
    ]


def notifications_for_date(conn, today: date) -> list[dict]:
    """Return all notifications (birthdays + holidays) for `today`."""
    out = list(birthday_notifications_by_profile(conn, today).values())
    out.extend(holiday_notifications_for_date(today))
    return out[:5]


def calendar_payload(conn, today: date) -> dict:
    """Full calendar view payload for GET /api/calendar."""
    rows = conn.execute(
        "SELECT id, name, relationship, birthday, is_self FROM profiles"
        " WHERE birthday IS NOT NULL ORDER BY name, id"
    ).fetchall()
    birthdays = []
    for row in rows:
        md = parse_month_day(row["birthday"])
        if not md:
            continue
        birthdays.append({
            "profile_id": row["id"],
            "name": row["name"],
            "relationship": row["relationship"],
            "is_self": bool(row["is_self"]),
            "birthday": row["birthday"],
            "month": md[0],
            "day": md[1],
            "message": birthday_message(row["name"], row["relationship"]),
        })
    birthdays.sort(key=lambda b: (b["month"], b["day"], b["name"].lower()))
    return {
        "today": today.isoformat(),
        "holidays": holidays_for_year(today.year),
        "birthdays": birthdays,
        "today_notifications": notifications_for_date(conn, today),
    }
