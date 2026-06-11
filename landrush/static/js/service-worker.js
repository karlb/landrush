// Service worker for Land Rush web push notifications.

self.addEventListener('push', function (event) {
    var data = {};
    try {
        data = event.data.json();
    } catch (e) {
        // ignore malformed payloads
    }
    var title = data.title || 'Land Rush';
    var options = {
        body: data.body || '',
        data: {url: data.url || '/'},
    };
    event.waitUntil(
        clients.matchAll({type: 'window', includeUncontrolled: true}).then(function (tabs) {
            // Tell open tabs of this game to reload (instant refresh, faster
            // than their polling), and skip the OS notification when one of
            // them is focused: the player is already looking at the game.
            // data.url is the player link /game/<id>/<secret>; strip the
            // secret so spectator tabs (/game/<id>/) match too.
            var gamePath = data.url && new URL(data.url).pathname.replace(/[^/]*$/, '');
            var focused = false;
            tabs.forEach(function (tab) {
                if (!gamePath || new URL(tab.url).pathname.indexOf(gamePath) !== 0) {
                    return;
                }
                tab.postMessage({type: 'turn-finished'});
                focused = focused || tab.focused;
            });
            if (!focused) {
                return self.registration.showNotification(title, options);
            }
        })
    );
});

self.addEventListener('notificationclick', function (event) {
    event.notification.close();
    var url = (event.notification.data && event.notification.data.url) || '/';
    event.waitUntil(
        clients.matchAll({type: 'window', includeUncontrolled: true}).then(function (clientList) {
            for (var i = 0; i < clientList.length; i++) {
                var client = clientList[i];
                if (client.url === url && 'focus' in client) {
                    return client.focus();
                }
            }
            if (clients.openWindow) {
                return clients.openWindow(url);
            }
        })
    );
});
