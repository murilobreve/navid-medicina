"""The consultório's look, made with Claude from what the psychologist already has: prints of the old site, the logo,
photos of the space and the team's names and photos. The model proposes; the structure of Navid decides what a proposal
can change, and nothing reaches the patients before the psychologist applies it."""

from fastapi import APIRouter

router = APIRouter(prefix="/api")
