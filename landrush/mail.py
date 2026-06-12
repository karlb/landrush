import os
import logging
from email.utils import parseaddr
from email.message import EmailMessage
import smtplib

from flask import current_app as app, request


sender_domain = "karl.berlin"
sender = "Land Rush <no-reply@%s>" % sender_domain


def send_mails(mails):
    messages = []
    for (player, subject, body) in mails:
        if not "@" in parseaddr(player.email)[1]:
            # email address invalid or not set
            continue

        msg = EmailMessage()
        msg["Subject"] = subject
        msg["From"] = sender
        msg["To"] = player.email
        msg.set_content(body)
        messages.append(msg)

    if not messages:
        return

    try:
        server = os.environ["SMTP_SERVER"]
        user = os.environ["SMTP_USER"]
        password = os.environ["SMTP_PASSWORD"]
    except KeyError:
        app.logger.warning("No SMTP credentials: not sending emails")
        for msg in messages:
            app.logger.debug("Mail would be:\n%s", msg)
        return

    # A mail outage must not abort the turn resolution, so log send failures
    # instead of raising, like push.py does for failed pushes.
    try:
        # smtplib's default timeout is unbounded; a hanging SMTP server
        # would block the notification thread forever
        port = int(os.environ.get("SMTP_PORT", 2525))
        with smtplib.SMTP(server, port=port, timeout=10) as smtp:
            smtp.login(user, password)
            for msg in messages:
                smtp.send_message(msg)
    except OSError:  # smtplib.SMTPException is an OSError subclass
        app.logger.exception("Sending turn mails failed")


def turn_finished(game):
    mails = []
    for p in game.players:
        if p.notify == "turn":
            subject = 'Turn %d completed in game "%s"' % (game.turn, game.name)
            body = """
Hey %s,

an auction has been settled. See the results and place your next bids at
%s

Regards,
the Land Rush auctioneer
""" % (
                p.name,
                game.url(p.secret),
            )
            mails.append((p, subject, body))

    send_mails(mails)
