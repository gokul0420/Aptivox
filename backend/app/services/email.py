from __future__ import annotations

from email.message import EmailMessage
from email.utils import formataddr, parseaddr
from pathlib import Path

import aiosmtplib
from jinja2 import Environment, FileSystemLoader, select_autoescape

from app.core.config import settings
from app.core.logging import log

_env = Environment(
    loader=FileSystemLoader(str(Path(__file__).resolve().parent.parent / "templates")),
    autoescape=select_autoescape(["html"]),
)


def render(template: str, *, app_url: str | None = None, **ctx) -> str:
    return _env.get_template(template).render(app_url=(app_url or settings.app_url).rstrip("/"), **ctx)


def smtp_configured() -> bool:
    return bool(settings.smtp_host and settings.smtp_user and settings.smtp_pass)


async def send_email(to: str, subject: str, html: str, text: str, *, console_only: bool = False) -> bool:
    """Sends through the configured SMTP server. Returns False when the message was only logged."""
    if console_only or not smtp_configured():
        log.warning("EMAIL (not sent, %s) to=%s subject=%s\n%s", "dev bypass" if console_only else "SMTP not configured", to, subject, text)
        return False
    name, addr = parseaddr(settings.smtp_from)
    msg = EmailMessage()
    msg["From"] = formataddr((name, addr)) if name else addr
    msg["To"] = to
    msg["Subject"] = subject
    msg.set_content(text)
    msg.add_alternative(html, subtype="html")
    await aiosmtplib.send(
        msg,
        hostname=settings.smtp_host,
        port=settings.smtp_port,
        username=settings.smtp_user,
        password=settings.smtp_pass,
        start_tls=settings.smtp_security == "starttls",
        use_tls=settings.smtp_security == "ssl",
        timeout=20,
    )
    return True


async def send_otp(to: str, code: str) -> None:
    if settings.dev_otp_bypass:
        log.warning("DEV_OTP_BYPASS: sign-in code for %s is %s", to, code)
        return
    html = render("otp.html", code=code, minutes=60)
    text = f"Your sign-in code is {code}. It expires in 60 minutes. If you did not request it, ignore this email."
    await send_email(to, f"Your sign-in code: {code}", html, text)


async def send_verification(
    to: str, first_name: str, link: str, invited_by_admin: bool = False, *, app_url: str | None = None
) -> None:
    if settings.dev_otp_bypass:
        log.warning("DEV_OTP_BYPASS: verification link for %s is %s", to, link)
        return
    base = (app_url or settings.app_url).rstrip("/")
    html = render("verify.html", app_url=base, first_name=first_name, link=link, reviewer=invited_by_admin)
    intro = "An administrator created a reviewer account for you." if invited_by_admin else "Thanks for registering."
    text = f"Hi {first_name},\n\n{intro} Confirm your email to activate it:\n{link}\n\nThen sign in at {base}/login with a one-time code."
    await send_email(to, "Confirm your email", html, text)


async def send_assignment(
    to: str, first_name: str, title: str, minutes: int, budget: int, due: str | None, *, app_url: str | None = None
) -> bool:
    base = (app_url or settings.app_url).rstrip("/")
    link = f"{base}/candidate"
    budget_text = f"{budget:,} tokens"
    html = render("assigned.html", app_url=base, first_name=first_name, title=title, minutes=minutes, budget=budget_text, due=due, link=link)
    text = (
        f"Hi {first_name},\n\n{title} has been assigned to you.\n"
        f"Duration: {minutes} minutes\nAI token budget: {budget_text}\nDue: {due or 'No due date'}\n\n"
        f"Open your dashboard: {link}"
    )
    return await send_email(to, f"New assessment: {title}", html, text)
