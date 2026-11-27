from __future__ import annotations

from fastapi import HTTPException


class AppError(HTTPException):
    """HTTP error with a stable machine-readable code and a human message."""

    def __init__(self, status: int, code: str, message: str, **extra):
        super().__init__(status_code=status, detail={"code": code, "message": message, **extra})


def not_found(what: str = "Resource") -> AppError:
    return AppError(404, "not_found", f"{what} was not found.")


def forbidden(message: str = "You do not have access to this resource.") -> AppError:
    return AppError(403, "forbidden", message)


def conflict(code: str, message: str, **extra) -> AppError:
    return AppError(409, code, message, **extra)


def bad_request(code: str, message: str, **extra) -> AppError:
    return AppError(400, code, message, **extra)
