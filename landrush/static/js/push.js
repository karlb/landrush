// Notification settings UI for the game page: collapse/nudge logic plus the
// web push subscribe/unsubscribe toggle.
(function () {
    var root = document.getElementById('notify');
    if (!root) {
        return;
    }

    var title = document.getElementById('notify-title');
    var summary = document.getElementById('notify-summary');
    var summaryText = document.getElementById('notify-summary-text');
    var controls = document.getElementById('notify-controls');
    var changeLink = document.getElementById('notify-change');
    var pushRow = document.getElementById('push-row');
    var checkbox = document.getElementById('push-toggle');

    // Email-on is known server-side; push-on is settled once we read the
    // subscription for this browser (false until then, and forever if push
    // is unsupported).
    var pushOn = false;

    function refreshSummary() {
        var channels = [];
        if (root.dataset.emailOn) {
            channels.push('email');
        }
        if (pushOn) {
            channels.push('browser push');
        }
        if (channels.length) {
            // Collapse to just a summary in the panel heading, no body.
            summaryText.textContent = channels.join(' and ');
            summary.hidden = false;
            title.hidden = true;
            controls.hidden = true;
        } else {
            summary.hidden = true;
            title.hidden = false;
            controls.hidden = false;
        }
    }

    if (changeLink) {
        changeLink.addEventListener('click', function (e) {
            e.preventDefault();
            summary.hidden = true;
            title.hidden = false;
            controls.hidden = false;
        });
    }

    // Auto-save the email settings (no Save button): on toggling the checkbox
    // and on leaving the address field, like the push toggle below.
    var emailForm = document.getElementById('email-form');
    var emailEnabled = document.getElementById('email-enabled');
    var emailInput = document.getElementById('email-input');

    function saveEmail() {
        var body = new URLSearchParams();
        body.append('email', emailInput.value);
        if (emailEnabled.checked) {
            body.append('email_enabled', 'on');
        }
        return fetch(emailForm.action, {method: 'POST', body: body})
            .then(function () {
                root.dataset.emailOn = (emailEnabled.checked && emailInput.value) ? '1' : '';
                refreshSummary();
            });
    }

    if (emailForm) {
        emailForm.addEventListener('submit', function (e) { e.preventDefault(); saveEmail(); });
        emailEnabled.addEventListener('change', saveEmail);
        emailInput.addEventListener('blur', saveEmail);
    }

    // Collapse immediately if email alone already covers it; push state (below)
    // refines this once known.
    refreshSummary();

    // Stop here when the browser can't do push or push isn't configured; the
    // push row stays hidden and email alone drives the summary.
    if (!checkbox || !('serviceWorker' in navigator) || !('PushManager' in window) || !window.VAPID_PUBLIC_KEY) {
        return;
    }
    pushRow.style.display = '';

    function urlBase64ToUint8Array(base64String) {
        var padding = '='.repeat((4 - (base64String.length % 4)) % 4);
        var base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
        var raw = atob(base64);
        var out = new Uint8Array(raw.length);
        for (var i = 0; i < raw.length; i++) {
            out[i] = raw.charCodeAt(i);
        }
        return out;
    }

    function setState(subscribed) {
        pushOn = subscribed;
        checkbox.checked = subscribed;
        refreshSummary();
    }

    var swReady = navigator.serviceWorker.register('/service-worker.js').then(function () {
        return navigator.serviceWorker.ready;
    });

    swReady
        .then(function (reg) { return reg.pushManager.getSubscription(); })
        .then(function (sub) {
            if (!sub) {
                setState(false);
                return;
            }
            // The browser is already subscribed (e.g. from another game), but
            // this player record isn't. Register it so push is on by default for
            // new games; the endpoint dedupes by endpoint, so this is idempotent.
            return fetch(checkbox.dataset.subscribeUrl, {
                method: 'POST',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify(sub),
            }).then(function () { setState(true); });
        });

    function subscribe() {
        return Notification.requestPermission()
            .then(function (perm) {
                if (perm !== 'granted') {
                    throw new Error('notification permission ' + perm);
                }
                return swReady;
            })
            .then(function (reg) {
                return reg.pushManager.subscribe({
                    userVisibleOnly: true,
                    applicationServerKey: urlBase64ToUint8Array(window.VAPID_PUBLIC_KEY),
                });
            })
            .then(function (sub) {
                return fetch(checkbox.dataset.subscribeUrl, {
                    method: 'POST',
                    headers: {'Content-Type': 'application/json'},
                    body: JSON.stringify(sub),
                });
            })
            .then(function () { setState(true); });
    }

    function unsubscribe() {
        return swReady
            .then(function (reg) { return reg.pushManager.getSubscription(); })
            .then(function (sub) {
                var endpoint = sub && sub.endpoint;
                var done = sub ? sub.unsubscribe() : Promise.resolve();
                return done.then(function () {
                    return fetch(checkbox.dataset.unsubscribeUrl, {
                        method: 'POST',
                        headers: {'Content-Type': 'application/json'},
                        body: JSON.stringify({endpoint: endpoint}),
                    });
                });
            })
            .then(function () { setState(false); });
    }

    checkbox.addEventListener('change', function () {
        checkbox.disabled = true;
        var action = checkbox.checked ? subscribe() : unsubscribe();
        action
            .catch(function (e) {
                alert('Push notifications failed: ' + e.message);
                // Revert the box to the last known-good state.
                checkbox.checked = pushOn;
            })
            .then(function () { checkbox.disabled = false; });
    });
})();
