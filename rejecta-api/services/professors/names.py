"""Does the name the user typed belong to the researcher behind an ORCID or Scholar record?

The same rules as the upload page (rejecta-frontend/src/authors/nameMatch.ts), so both say the same thing.
Only a warning, never a block: names are written many ways ("J. Priem", "Priem, Jason", "José" / "Jose"),
and the order differs between languages. So the order is ignored and initials count.
"""

from __future__ import annotations

import re
import unicodedata
from typing import Literal

NameCheck = Literal["match", "mismatch", "unknown"]

_TITLES = {"dr", "prof", "professor", "mr", "mrs", "ms", "md", "phd", "mph", "msc", "jr", "sr"}
_LETTERS = re.compile(r"[^\W\d_]+")


def _tokens(name: str) -> list[str]:
    plain = "".join(c for c in unicodedata.normalize("NFD", name) if not unicodedata.combining(c)).lower()
    return [token for token in _LETTERS.findall(plain) if token not in _TITLES]


def _same_word(a: str, b: str) -> bool:
    """Equal words, or an initial against a word that starts with it ("j" and "jason")."""
    if a == b:
        return True
    if len(a) == 1:
        return b.startswith(a)
    if len(b) == 1:
        return a.startswith(b)
    return False


def compare_names(typed: str, official: str | None) -> NameCheck:
    mine, theirs = _tokens(typed), _tokens(official or "")
    if not mine or not theirs:
        return "unknown"
    matched = sum(1 for word in mine if any(_same_word(word, other) for other in theirs))
    full_word = any(len(word) > 1 and word in theirs for word in mine)
    # Two words must agree (one if only one was typed); extra middle names are tolerated.
    return "match" if matched >= min(2, len(mine)) and full_word else "mismatch"
