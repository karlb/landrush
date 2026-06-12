import os
import json

from flask import current_app as app

from pywebpush import webpush, WebPushException  # type: ignore


def _vapid_private_key():
    """The VAPID private key (base64url) used to sign push messages.

    Returns None when push is not configured, mirroring how mail.py treats
    missing SMTP credentials: log and skip rather than fail.
    """
    return os.environ.get("VAPID_PRIVATE_KEY")


def turn_finished(game):
    private_key = _vapid_private_key()
    if not private_key:
        app.logger.warning("No VAPID key: not sending push notifications")
        return

    contact = os.environ.get("VAPID_CONTACT", "mailto:karl@karl.berlin")

    for p in game.players:
        # Push is gated only by the presence of a subscription, independently of
        # the email switch (p.notify); a user who enabled push gets it regardless.
        subscriptions = getattr(p, "push_subscriptions", [])
        if not subscriptions:
            continue

        payload = json.dumps(
            {
                "title": 'Turn %d completed in "%s"' % (game.turn, game.name),
                "body": "An auction has been settled. Place your next bids!",
                "url": game.url(p.secret),
            }
        )

        # Keep only the subscriptions that are still valid; drop the ones the
        # push service reports as gone (404/410). Callers notify after the
        # game was saved, so the pruning is in-memory only: an expired
        # subscription is retried (and dropped again) each turn, which is
        # harmless.
        live = []
        for sub in subscriptions:
            try:
                webpush(
                    subscription_info=sub,
                    data=payload,
                    vapid_private_key=private_key,
                    vapid_claims={"sub": contact},
                    timeout=10,
                )
                live.append(sub)
            except WebPushException as e:
                status = e.response.status_code if e.response is not None else None
                if status in (404, 410):
                    app.logger.info("Dropping expired push subscription")
                else:
                    # Transient failure: keep the subscription for next time.
                    app.logger.warning("Push failed: %s", e)
                    live.append(sub)
        p.push_subscriptions = live
