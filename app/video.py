"""Where the session happens: Navid's own video room, or Google Meet (a link the psychologist pastes, or one Google
creates for each session once the psychologist connects their Google account). And the WhatsApp messages the
psychologist sends from their own phone, with the link and a suggested text."""

from fastapi import APIRouter

router = APIRouter(prefix="/api")
