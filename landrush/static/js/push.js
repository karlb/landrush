// Web push subscribe/unsubscribe toggle for the game page.
(function () {
    var btn = document.getElementById('push-toggle');
    if (!btn) {
        return;
    }
    // Hide the toggle when the browser can't do push or push isn't configured.
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !window.VAPID_PUBLIC_KEY) {
        return;
    }
    btn.style.display = '';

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
        btn.dataset.subscribed = subscribed ? '1' : '';
        btn.textContent = subscribed ? 'Disable browser push' : 'Enable browser push';
    }

    var swReady = navigator.serviceWorker.register('/service-worker.js').then(function () {
        return navigator.serviceWorker.ready;
    });

    swReady
        .then(function (reg) { return reg.pushManager.getSubscription(); })
        .then(function (sub) { setState(!!sub); });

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
                return fetch(btn.dataset.subscribeUrl, {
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
                    return fetch(btn.dataset.unsubscribeUrl, {
                        method: 'POST',
                        headers: {'Content-Type': 'application/json'},
                        body: JSON.stringify({endpoint: endpoint}),
                    });
                });
            })
            .then(function () { setState(false); });
    }

    btn.addEventListener('click', function () {
        btn.disabled = true;
        var action = btn.dataset.subscribed ? unsubscribe() : subscribe();
        action
            .catch(function (e) { alert('Push notifications failed: ' + e.message); })
            .then(function () { btn.disabled = false; });
    });
})();
