import datetime as dt

from app.core.config import settings
from app.services.sweeper import cutoffs


def test_cutoffs_follow_settings(monkeypatch):
    monkeypatch.setattr(settings, "timer_grace_seconds", 15)
    monkeypatch.setattr(settings, "scoring_stale_minutes", 5)
    monkeypatch.setattr(settings, "idempotency_ttl_hours", 24)
    now = dt.datetime(2026, 11, 27, 12, 0, tzinfo=dt.timezone.utc)
    c = cutoffs(now)
    assert c.expired_before == dt.datetime(2026, 11, 27, 11, 59, 45, tzinfo=dt.timezone.utc)
    assert c.scoring_stale_before == dt.datetime(2026, 11, 27, 11, 55, tzinfo=dt.timezone.utc)
    assert c.idempotency_before == dt.datetime(2026, 11, 26, 12, 0, tzinfo=dt.timezone.utc)


def test_a_session_inside_the_grace_window_is_not_expired(monkeypatch):
    monkeypatch.setattr(settings, "timer_grace_seconds", 15)
    now = dt.datetime(2026, 11, 27, 12, 0, tzinfo=dt.timezone.utc)
    deadline = now - dt.timedelta(seconds=10)
    assert not deadline < cutoffs(now).expired_before
    assert now - dt.timedelta(seconds=16) < cutoffs(now).expired_before
