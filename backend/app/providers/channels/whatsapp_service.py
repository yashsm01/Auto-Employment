"""Talks to the WhatsApp Web service (whatsapp-service/): send updates, show the QR, log out."""

import base64
from typing import Any
from urllib.parse import urlsplit

import httpx

from app.core.errors import ProviderError

NAME = "whatsapp"
# The employer send carries a PDF and two messages, so it may take longer than other calls.
EMPLOYER_TIMEOUT_SECONDS = 90


class ServiceError(ProviderError):
    """A failed call to the WhatsApp service, with what the failure says about the send.

    `status` is the HTTP status the service answered with, or None when no answer came. `detail`
    is the service's own reason. `reached` is False only when the request never left, because the
    connection failed or the pool was full, so the service cannot have sent anything.
    """

    def __init__(self, message: str, *, status: int | None = None, detail: str = "",
                 reached: bool = True) -> None:
        super().__init__(NAME, message)
        self.status = status
        self.detail = detail
        self.reached = reached


# The errors that mean the request never left this machine.
_NEVER_SENT = (httpx.ConnectError, httpx.ConnectTimeout, httpx.PoolTimeout)


class WhatsAppService:
    def __init__(self, client: httpx.Client, url: str, token: str = "",
                 to_field: str = "to", text_field: str = "message") -> None:
        self._client = client
        self._url = url
        parts = urlsplit(url)
        self._base = f"{parts.scheme}://{parts.netloc}"
        self._token = token
        self._to_field = to_field
        self._text_field = text_field

    def _request(self, method: str, url: str, body: dict | None = None,
                 timeout: float | None = None) -> dict[str, Any]:
        headers = {"Authorization": f"Bearer {self._token}"} if self._token else {}
        # Passing timeout=None to httpx would turn the timeout off, so it is only set when given.
        options = {} if timeout is None else {"timeout": timeout}
        try:
            response = self._client.request(method, url, json=body, headers=headers, **options)
        except httpx.HTTPError as error:
            reason = type(error).__name__
            raise ServiceError(
                f"the WhatsApp service did not answer ({reason})",
                reached=not isinstance(error, _NEVER_SENT),
            ) from None
        try:
            data = response.json()
        except ValueError:
            data = {}
        if response.status_code >= 400:
            detail = str(data.get("error") or "")[:200] if isinstance(data, dict) else ""
            suffix = f": {detail}" if detail else ""
            raise ServiceError(
                f"the WhatsApp service returned HTTP {response.status_code}{suffix}",
                status=response.status_code, detail=detail,
            )
        return data if isinstance(data, dict) else {}

    def send(self, to: str, text: str) -> None:
        self._request("POST", self._url, {self._to_field: to, self._text_field: text})

    def send_employer(self, to: str, text: str, file_name: str, pdf: bytes) -> None:
        # Only the service's /send-employer path reaches numbers other than the linked
        # account's own; it is off unless the service was started with WA_EMPLOYER_SEND=on.
        self._request("POST", f"{self._base}/send-employer", {
            "to": to,
            "message": text,
            "document": {
                "base64": base64.b64encode(pdf).decode("ascii"),
                "fileName": file_name,
                "mimetype": "application/pdf",
            },
        }, timeout=EMPLOYER_TIMEOUT_SECONDS)

    def status(self) -> dict[str, Any]:
        return self._request("GET", f"{self._base}/status")

    def logout(self) -> None:
        self._request("POST", f"{self._base}/logout")
