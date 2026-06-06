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
    event.waitUntil(self.registration.showNotification(title, options));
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
