from fastapi import HTTPException, Request, status
from fastapi.responses import JSONResponse


class VeritasError(Exception):
    def __init__(self, message: str, status_code: int = 400, code: str = "VERITAS_ERROR"):
        self.message = message
        self.status_code = status_code
        self.code = code
        super().__init__(message)


async def veritas_exception_handler(_: Request, exc: VeritasError) -> JSONResponse:
    return JSONResponse(
        status_code=exc.status_code,
        content={"detail": exc.message, "error_code": exc.code},
    )


async def http_exception_handler(_: Request, exc: HTTPException) -> JSONResponse:
    return JSONResponse(
        status_code=exc.status_code,
        content={"detail": exc.detail, "error_code": f"HTTP_{exc.status_code}"},
    )
