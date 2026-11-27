from fastapi import APIRouter

from app.core.config import settings

router = APIRouter(prefix="/config", tags=["config"])


@router.get("/public")
async def public_config() -> dict:
    """Non-secret runtime configuration for the browser."""
    return settings.public_config()
