"""Bringing a consultório's data from somewhere else: spreadsheets, exports, pages, photos. Files are read here,
the AI only maps columns to Navid's fields from headers and a masked sample, and the import is applied by code, all
at once, with a way to undo it."""

from fastapi import APIRouter

router = APIRouter(prefix="/api")
